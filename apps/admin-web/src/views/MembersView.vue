<script setup lang="ts">
import {useDraftRevision} from '../composables/draftRevision.js';
import RevisionNotice from '../components/RevisionNotice.vue';
import AccessGuard from '../components/AccessGuard.vue';
/**
 * 成员管理视图（front-rebuild 表现层重做）：页面骨架 = 标题 + 描述 → 添加成员区（用户名搜索下拉 + 角色 +
 * 主按钮，候选权限范围就地可读）→ 筛选条（显示名称/用户名搜索，无筛选时清除按钮禁用）→ 成员表格
 * （角色胶囊、权限修订与当前角色单独成列、行内动作悬停/聚焦才出现）→ 协作权限编辑区 → OWNER 转让受控
 * 确认。业务行为与请求契约不变：清单随路由参数重拉；改角色 a-select 即改（OWNER 行禁用）；移除走既有
 * popconfirm；添加成员解析 username 为 userId 并带 CAS 修订；403 直达弹回列表。组件内零工厂调用：
 * workspaces 经路由 props 注入。
 */
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { Alert as AAlert, AutoComplete as AAutoComplete, Button as AButton, Input as AInput, Modal as AModal, Popconfirm as APopconfirm, Select as ASelect, Table as ATable } from "ant-design-vue";
import { CloseCircleOutlined, DeleteOutlined, InboxOutlined, ReloadOutlined, SafetyCertificateOutlined, SearchOutlined, UserAddOutlined } from "@ant-design/icons-vue";
import type { AdminMember, AdminRole } from "../api/contract.js";
import { createUserPicker } from "../composables/userPicker.js";
import type { WorkspacesStore } from "../stores/workspaces.js";
import MemberExecutionAccess from '../components/MemberExecutionAccess.vue';
import CollaborationAccessTable from '../components/CollaborationAccessTable.vue';
import type {CapabilityMode,AccessMember} from '../api/collaboration.js';

const props = defineProps<{ workspaces: WorkspacesStore }>();
const { t, te } = useI18n();
const roleLabel = (role: string) => te(`adminRoles.${role}`) ? t(`adminRoles.${role}`) : role;
const overrideLabel = (value: string) => te(`collaboration.overrideStates.${value}`) ? t(`collaboration.overrideStates.${value}`) : value;
const route = useRoute();
const router = useRouter();
const capabilityTarget=ref<string|null>(null);const capabilityDraft=ref<Record<string,CapabilityMode>>({});
let capabilityEditGeneration=0;watch(capabilityDraft,()=>{capabilityEditGeneration++;},{deep:true,flush:'sync'});
const pendingCapabilitySaves = ref(new Set<string>());
const capabilityKey = computed(() => JSON.stringify([workspaceId.value, capabilityTarget.value]));
const savingCapabilities = computed(() => pendingCapabilitySaves.value.has(capabilityKey.value));
const {outdated,rebase}=useDraftRevision(capabilityDraft,()=>capabilityTarget.value?props.workspaces.accessMembers[`${workspaceId.value}//${capabilityTarget.value}`]?.revision:undefined);
const accessGuard = ref<InstanceType<typeof AccessGuard>>();
let subjectRead=0;
const subject=computed(()=>props.workspaces.members.find(row=>row.userId===capabilityTarget.value));
const pending=ref<{id:string;name:string;revision:number}[]>([]);
const template=ref('viewer');
const projectFilter=ref('');
const preview=ref<Awaited<ReturnType<WorkspacesStore['previewTeam']>>>(null);
const assigned=ref<{id:string;username:string}[]>([]);
const preparing=ref(false);
let proposal=0;
watch([template,pending],()=>{proposal++;preview.value=null;preparing.value=false},{deep:true,flush:'sync'});
const recipients=()=>pending.value.map(({id,revision})=>({id,revision}));
const capabilityLabel=(code:string)=>t('collaboration.accessCodes.'+code.replaceAll('.','_'));
const capabilityList=(codes:string[])=>codes.length?codes.map(capabilityLabel).join(' · '):t('team.noExtra');
const sameCodes=(a:string[],b:string[])=>a.length===b.length && a.every(code=>b.includes(code));
const nonMemberLabel=(revision?:number)=>t(revision===0?'team.notYetMember':'collaboration.noMembership');
const queuedRevision=(id:string)=>pending.value.find(person=>person.id===id)?.revision;
const canQueue=(id:string)=>id!==props.workspaces.teamPage?.actorId && pending.value.length<50
  && !props.workspaces.teamPage?.items.some(item=>item.userId===id && item.managed)
  && queuedRevision(id)===undefined && !props.workspaces.memberSubmitting;
async function prepareAssignment(){
 const ws=workspaceId.value, sequence=++proposal;
 if(!await accessGuard.value?.check() || sequence!==proposal || ws!==workspaceId.value)return;
 subjectRead++;capabilityTarget.value=null;
 preparing.value=true;
 try{
   const rows=await props.workspaces.previewTeam(ws,template.value,recipients());
   if(sequence!==proposal || ws!==workspaceId.value || !rows)return;
   if(rows.length!==pending.value.length || !pending.value.every(person=>rows.some(row=>row.id===person.id))){
     props.workspaces.membersError=t('team.reselect');
     return;
   }
   preview.value=rows;
 }finally{if(sequence===proposal)preparing.value=false}
}
function queue(id:string,name:string,revision:number) {
  if(!canQueue(id))return;
  assigned.value=[];
  pending.value.push({id,name,revision});
}
async function assign(){
 const ws=workspaceId.value;
 const checked=preview.value;
 if(!checked || !await accessGuard.value?.check() || preview.value!==checked || ws!==workspaceId.value)return;
 subjectRead++;capabilityTarget.value=null;
 const people=recipients().map(person=>({...person,review:checked.find(row=>row.id===person.id)!.review}));
 const ok=await props.workspaces.assignTeam(ws,template.value,people);
 if(ws!==workspaceId.value || preview.value!==checked)return;
 preview.value=null;
 if(ok){
   assigned.value=checked.map(({id,username})=>({id,username}));
   pending.value=[];resetPicker();
   if(assigned.value[0])await locateAssigned(assigned.value[0]);
 }
}
async function locateAssigned(person:{id:string;username:string}){
  const ws=workspaceId.value;
  if(!await accessGuard.value?.check() || ws!==workspaceId.value)return;
  capabilityTarget.value=null;subjectRead++;
  keyword.value=person.username;
  const result=await props.workspaces.loadMembers(ws,{offset:0,search:person.username,project:projectFilter.value});
  if(!result.ok || ws!==workspaceId.value)return;
  await nextTick();
  document.querySelector<HTMLElement>('[data-testid="members-capabilities-'+person.id+'"]')?.focus();
}
async function changePage(offset:number, project=projectFilter.value){
  if(!await accessGuard.value?.check())return;
  capabilityTarget.value=null;subjectRead++;
  const result=await props.workspaces.loadMembers(workspaceId.value,{offset,search:keyword.value,project});
  if(result.ok)projectFilter.value=project;
}
function resetChanges(){ capabilityDraft.value={}; }
async function chooseSubject(id:string|null){
  if (id===capabilityTarget.value || !await accessGuard.value?.check())return;
  const ticket=++subjectRead, edits=capabilityEditGeneration;
  if(id && props.workspaces.teamPage){
    const ws=workspaceId.value;
    try{await props.workspaces.readAccessMember({workspaceId:ws},id,true)}
    catch(e){if(ticket===subjectRead&&workspaceId.value===ws)props.workspaces.membersError=e instanceof Error?e.message:t('governance.loadError');return}
    if(ticket!==subjectRead||workspaceId.value!==ws||edits!==capabilityEditGeneration)return;
  }
  capabilityTarget.value=id;
  resetChanges();
}

async function saveCapabilities() {
  const user = capabilityTarget.value;
  if (outdated.value || !user || savingCapabilities.value) return;
  const key = capabilityKey.value, generation = capabilityEditGeneration;
  pendingCapabilitySaves.value.add(key);
  try {
    const saved = await props.workspaces.changeCapabilities({ workspaceId: workspaceId.value }, user, { ...capabilityDraft.value });
    if (saved && key === capabilityKey.value && generation === capabilityEditGeneration) capabilityDraft.value = {};
  } finally {
    pendingCapabilitySaves.value.delete(key);
  }
}

/** 路由参数工作区 id（成员页数据寻址）。 */
const workspaceId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));

// —— 添加成员（规格 2026-09-09：用户名搜索下拉，id 不再手输——先例级教训）——
// composable 返回的 refs 在 script 顶层解构后保持响应式，template 自动解包（v-model 可直接绑定）。
// 声明先于 immediate watch：watch 回调首航即复位这些输入（ProjectAclView 同款先例）。
const { username: addUserName, options: candidateOptions, onSearch: onSearchUser, resolveId, reset: resetPicker } = createUserPicker(props.workspaces, workspaceId);

/**
 * 成员清单随路由参数变化重拉（终审 Important 1）：同路由记录参数变化复用组件实例、不重跑
 * onMounted——immediate watch 兼顾首载；403 弹回逻辑复用（ProjectAclView 同款姊妹口径）。
 * 切换工作区即复位添加行（终审 Important 2）：输入与在途候选一并清空——旧工作区候选若残留，
 * 会并入新工作区下拉并可能被 resolveId 误命中、提交错误 id（ProjectAclView 双 watch 同口径）。
 */
watch(
  workspaceId,
  async (id,previous) => {
    if(previous){cancelTransfer();removeTargetUserId.value=null;keyword.value="";addRole.value="VIEWER";}
    projectFilter.value='';
    if (!id) return;
    capabilityTarget.value=null;capabilityDraft.value={};
    resetPicker();
    props.workspaces.clearCandidates();
    pending.value=[];preview.value=null;assigned.value=[];subjectRead++;
    const res = await props.workspaces.loadMembers(id,{offset:0,search:''});
    if(workspaceId.value!==id)return;
    if(res.ok&&props.workspaces.teamPage)void props.workspaces.loadManagementProjects(id);
    if (!res.ok && res.forbidden) {
      // 403 直达（非 ADMIN）：原因入 membersError（仅成员面通道呈现，不外溢列表页），弹回 /workspaces（裁定 C）
      await router.push({ name: "workspaces" });
    }
  },
  { immediate: true },
);

const columns = computed(() => [
  { title: t("members.colDisplayName") + ' / ' + t('members.colUsername'), dataIndex: "displayName", key: "displayName" },
  { title: t("members.colRole"), dataIndex: "role", key: "role", width: 184 },
  { title: projectFilter.value?t("team.effective"):t("members.colAccess"), key: "access", width: 185 },
  { title: t("members.colActions"), key: "actions", width: 330 },
]);

// —— 筛选（纯展示层：不发请求、不改 store；空值时清除按钮禁用）——
const keyword = ref("");
const filtering = computed(() => keyword.value.trim() !== "");
const filteredMembers = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (q === "" || props.workspaces.teamPage) return props.workspaces.members;
  return props.workspaces.members.filter((m) => m.displayName.toLowerCase().includes(q) || m.username.toLowerCase().includes(q));
});
function clearFilter(): void {
  keyword.value = "";
  if(props.workspaces.teamPage)void changePage(0);
}

/** 角色胶囊配色（纯展示；提交值与判定仍用原枚举）。 */

const ROLE_OPTIONS: AdminRole[] = ["OWNER", "ADMIN", "EDITOR", "VIEWER"];
/** 添加成员角色下拉排除 OWNER（任务 5 审查顺修·重要）：非成员直接授 OWNER 走不到转让确认；
 * 授 OWNER 唯一路径 = 行内改角色触发的受控确认（裁定 B）。 */
const ADD_ROLE_OPTIONS: AdminRole[] = ["ADMIN", "EDITOR", "VIEWER"];

function isOwnerRow(member: AdminMember): boolean {
  return member.role === "OWNER" || Boolean("managed" in member && member.managed) || Boolean("disabled" in member && member.disabled);
}

async function beforeMembershipWrite(userId:string){
  const key=capabilityKey.value;
  if(capabilityTarget.value===userId){
    if(!await accessGuard.value?.check()||key!==capabilityKey.value)return false;
    capabilityTarget.value=null;
    resetChanges();
  }
  subjectRead++;
  return true;
}

async function onRoleChange(member: AdminMember, role: AdminRole): Promise<void> {
  if (role === member.role) return; // 未变化不发请求
  if(!await beforeMembershipWrite(member.userId))return;
  if (role === "OWNER") {
    // OWNER 转让：受控确认（裁定 B），确认后才 PUT
    transferTarget.value = member;
    transferName.value = "";
    return;
  }
  await props.workspaces.changeRole(workspaceId.value, member.userId, role);
}

// —— OWNER 转让受控确认（裁定 B）——
const transferTarget = ref<AdminMember | null>(null);
const transferName = ref("");

function cancelTransfer(): void {
  transferTarget.value = null;
  transferName.value = "";
}

const transferConfirmed = computed(() => transferTarget.value !== null && transferName.value === props.workspaces.current?.name);

async function onTransferConfirm(): Promise<void> {
  if (!transferConfirmed.value || transferTarget.value === null) return;
  const target=transferTarget.value;
  if(!await beforeMembershipWrite(target.userId)||transferTarget.value!==target||!transferConfirmed.value)return;
  const ok = await props.workspaces.changeRole(workspaceId.value, target.userId, "OWNER");
  if (ok) cancelTransfer(); // 成功后 current 已重选（自身降为 ADMIN），Layout 显隐随响应式联动
}

async function onRemove(userId: string): Promise<void> {
  if(!await beforeMembershipWrite(userId)){removeTargetUserId.value=null;return;}
  await props.workspaces.removeMember(workspaceId.value, userId);
  removeTargetUserId.value = null; // 确认后收起气泡（受控 open）
}

const addRole = ref<AdminRole>("VIEWER");
const addError = ref("");
const addSubject=ref<AccessMember|null>(null);const addReading=ref(false);let addReadSequence=0;
async function readAddSubject(){const sequence=++addReadSequence,userId=resolveId(),id=workspaceId.value;addSubject.value=null;addReading.value=!!userId;if(!userId)return;try{const value=await props.workspaces.readAccessMember({workspaceId:id},userId,true);if(sequence===addReadSequence)addSubject.value=value;}catch(e){if(sequence===addReadSequence)addError.value=e instanceof Error?e.message:String(e);}finally{if(sequence===addReadSequence)addReading.value=false;}}
watch(()=>`${workspaceId.value}/${resolveId()??''}`,()=>{void readAddSubject();},{flush:'sync'});

/** 移除气泡受控 open（antd-vue 气泡在 jsdom 惰性渲染不展开，受控模式可测且交互确定）。 */
const removeTargetUserId = ref<string | null>(null);

// data-* 为 HTML 透传属性，antd 按钮 props 类型未建模（desktop ConfirmDialog 同款断言口径）。
const removeOkButtonProps: Record<string, any> = { "data-testid": "members-remove-confirm" };

async function onAdd(): Promise<void> {
  const userId = resolveId();
  if (!userId) {
    addError.value = t("members.selectUserRequired");
    return;
  }
  if(addReading.value||addSubject.value?.userId!==userId)return;
  if(!await beforeMembershipWrite(userId)||resolveId()!==userId||addSubject.value?.userId!==userId)return;
  const ok = await props.workspaces.addMember(workspaceId.value, userId, addRole.value,addSubject.value.revision);
  if (ok) {
    resetPicker();
    props.workspaces.clearCandidates();
    addRole.value = "VIEWER";
    addError.value = ""; // 成功后复位本地校验错误（任务 4 审查顺修）
  }
}
</script>

<template>
  <AccessGuard ref="accessGuard" :subject="[workspaces.current?.name, workspaces.members.find(m=>m.userId===capabilityTarget)?.displayName,capabilityTarget].filter(Boolean).join(' / ')" :dirty="Object.keys(capabilityDraft).length>0" :busy="savingCapabilities" :save="saveCapabilities" :discard="resetChanges"/>
  <div class="admin-page members-view" data-testid="members-view">
    <div class="page-head">
      <div class="page-head-text">
        <h2 class="page-title">{{ t("members.title") }}</h2>
        <p class="page-sub">{{ t("members.subtitle") }}</p>
      </div>
    </div>

    <!-- 成员面错误通道（顶部 alert；owner_immutable 等，裁定 C） -->
    <a-alert
      v-if="workspaces.membersError"
      class="page-alert"
      type="error"
      show-icon
      :message="t('members.error')"
      :description="workspaces.membersError"
      data-testid="members-error"
    />

    <!-- 添加成员：用户名搜索下拉（userPicker 合并成员+候选；提交解析为 userId）+ 角色（§3.2 PUT 对非成员即创建行） -->
    <section class="section add-panel">
      <div class="section-head">
        <UserAddOutlined class="section-icon" aria-hidden="true" />
        <h3 class="section-title">{{ t("members.add") }}</h3>
      </div>
      <div class="add-row" data-testid="members-add">
        <!-- Enter 直提（终审 Important 3）：a-auto-complete 无 press-enter 事件，经原生 keyup.enter——
             keyup 自内层 input 冒泡至 BaseSelect 根元素后统一转发 props.onKeyup -->
        <a-auto-complete
          v-model:value="addUserName"
          class="add-userid"
          data-testid="members-add-user"
          :options="candidateOptions"
          :placeholder="t('members.searchPlaceholder')"
          @search="onSearchUser"
          @keyup.enter="onAdd"
        />
        <a-select
          v-model:value="addRole"
          class="add-role"
          data-testid="members-add-role"
          :options="ADD_ROLE_OPTIONS.map((r) => ({ value: r, label: roleLabel(r) }))"
        />
        <a-button v-if="workspaces.teamPage" data-testid="invite-queue"
          :disabled="!addSubject || addReading || !addSubject.accountEnabled || addSubject.workspaceRole==='OWNER' || !canQueue(addSubject.userId)"
          @click="addSubject && queue(addSubject.userId,addUserName,addSubject.revision)">{{t("team.queue")}}</a-button>
        <a-button type="primary" :disabled="!!resolveId()&&!addSubject||addReading" :loading="workspaces.memberSubmitting" data-testid="members-add-submit" @click="onAdd">
          {{ t("members.addSubmit") }}
        </a-button>
        <button v-if="resolveId()" type="button" class="add-reload" data-testid="members-add-reload" @click="readAddSubject">
          <ReloadOutlined />
          <span>{{ t('collaboration.refreshMember') }}</span>
        </button>
      </div>
      <p v-if="addSubject" class="scope-line" data-testid="members-add-scope">{{t('collaboration.currentRevision')}}: {{addSubject.revision}} · {{addSubject.member&&addSubject.workspaceRole?roleLabel(addSubject.workspaceRole):nonMemberLabel(addSubject.revision)}} · {{addSubject.projectOverride??t('collaboration.inherit')}} · {{overrideLabel(addSubject.overrideState)}}</p>
      <p v-if="workspaces.teamPage" class="scope-line">{{t('team.inviteHelp')}}</p>
      <div v-if="addError" class="form-error" data-testid="members-add-error">{{ addError }}</div>
      <!-- 候选搜索失败就地上屏（与顶部 membersError 分通道，互不覆盖） -->
      <div v-if="workspaces.candidatesError" class="form-error" data-testid="members-candidates-error">{{ workspaces.candidatesError }}</div>
    </section>

    <div class="filter-bar">
      <a-input
        v-model:value="keyword"
        class="filter-search"
        :placeholder="t('members.filterPlaceholder')"
        :aria-label="t('members.filterPlaceholder')"
        data-testid="members-filter"
      >
        <template #prefix><SearchOutlined class="filter-icon" /></template>
      </a-input>
      <button type="button" class="filter-clear" :disabled="!filtering" data-testid="members-filter-clear" @click="clearFilter">
        <CloseCircleOutlined />
        <span>{{ t("members.clearFilter") }}</span>
      </button>
      <span class="filter-count num">{{ t("members.resultCount", { shown: filteredMembers.length, total: workspaces.members.length }) }}</span>
    </div>

    <div v-if="workspaces.teamPage" class="team-tools">
      <select v-if="workspaces.managementWorkspaceId===workspaceId&&workspaces.managementProjects.length" :aria-label="t('team.effective')" data-testid="team-project" :value="projectFilter"
        @change="changePage(0,($event.target as HTMLSelectElement).value);($event.target as HTMLSelectElement).value=projectFilter">
        <option value="">{{t('team.all')}}</option>
        <option v-for="project in workspaces.managementProjects" :key="project.id" :value="project.id">{{project.name}}</option>
      </select>
      <a-button @click="changePage(0)" :loading="workspaces.membersLoading">{{ t('governance.query') }}</a-button>
      <button :disabled="!workspaces.teamPage.offset" @click="changePage(workspaces.teamPage.offset-50)">‹ {{t('team.previous')}}</button>
      {{workspaces.members.length?workspaces.teamPage.offset+1:0}}–{{workspaces.teamPage.offset+workspaces.members.length}} / {{workspaces.teamPage.total}}
      <button :disabled="workspaces.teamPage.offset+50>=workspaces.teamPage.total" @click="changePage(workspaces.teamPage.offset+50)">{{t('team.next')}} ›</button>
    </div>
    <section v-if="assigned.length" class="team-tools" data-testid="assignment-result">
      <strong role="status">{{t('team.confirmed',{count:assigned.length})}}</strong>
      <button type="button" v-for="person in assigned" :key="person.id" @click="locateAssigned(person)">{{person.username}}</button>
    </section>
    <section v-if="pending.length" class="section" data-testid="team-preview">
      <fieldset :disabled="workspaces.memberSubmitting" class="team-tools">
        <legend>{{t('team.template')}} · {{pending.length}} / 50</legend>
        <select v-model="template" :aria-label="t('team.template')">
          <option v-for="key in ['viewer','editor','runner']" :key="key" :value="key">{{t('team.'+key)}}</option>
        </select>
        <button v-for="person in pending" :key="person.id" @click="pending=pending.filter(x=>x!==person)">{{person.name}} ×</button>
        <button @click="pending=[]">{{t('common.cancel')}}</button>
        <div class="team-scope">{{t('team.effects')}} {{t('team.'+template+'Help')}}</div>
        <a-button v-if="!preview" :loading="preparing" data-testid="preview-team" @click="prepareAssignment">{{t('team.preview')}}</a-button>
        <template v-else>
          <strong>{{ workspaces.current?.name }} · {{ pending.length }} · {{ t('team.'+template) }}</strong>
          <div class="team-scope">{{t('team.visible')}}</div>
          <ul class="team-review" data-testid="assignment-review">
            <li v-for="entry in preview" :key="entry.id">
              <b>{{entry.displayName}} · {{entry.username}}</b>
              {{entry.role?roleLabel(entry.role):nonMemberLabel(queuedRevision(entry.id))}} → {{roleLabel(template==='viewer'?'VIEWER':'EDITOR')}}
              <div>{{t('team.wsAllowed')}} · {{capabilityList(entry.allowed)}}</div>
              <div v-if="entry.removed.length && sameCodes(entry.removed,entry.denied)" class="team-loss">{{t('team.wsLoss')}} · {{capabilityList(entry.removed)}}</div>
              <template v-else>
                <div>{{t('team.wsDenied')}} · {{capabilityList(entry.denied)}}</div>
                <div v-if="entry.removed.length" class="team-loss">{{t('team.loss')}} · {{capabilityList(entry.removed)}}</div>
              </template>
              <strong v-if="entry.restrictions.length">{{t('team.retained')}} · {{capabilityList(entry.restrictions)}}</strong>
              <details v-if="entry.projects.length" :open="preview.length===1">
                <summary>{{t('team.projects',{count:entry.projects.length})}} · {{t('team.exceptions',{count:entry.overrides})}}</summary>
                <ul>
                  <li v-for="project in entry.projects" :key="project.id">
                    <b>{{project.name}}</b> #{{project.id}} · {{overrideLabel(project.state)}} · {{project.role?roleLabel(project.role):t('team.denied')}}
                    <div v-if="project.role">{{t('team.'+project.role)}} · {{capabilityList(project.allowed)}}</div>
                    <div v-if="project.removed.length" class="team-loss">{{t('team.loss')}} · {{sameCodes(entry.removed,project.removed)?t('team.sameLoss'):capabilityList(project.removed)}}</div>
                  </li>
                </ul>
              </details>
              <div v-else>{{t('team.noProjects')}}</div>
            </li>
          </ul>
          <a-button type="primary" :loading="workspaces.memberSubmitting" data-testid="assign-team" @click="assign">{{t('team.confirm',{count:pending.length})}}</a-button>
        </template>
      </fieldset>
    </section>
    <a-table
      :scroll="{x:920}"
      :columns="columns"
      :data-source="filteredMembers"
      row-key="userId"
      :pagination="false"
      :loading="workspaces.membersLoading || workspaces.currentLoading"
      data-testid="members-table"
    >
      <template #emptyText>
        <div class="empty-state">
          <InboxOutlined class="empty-icon" aria-hidden="true" />
          <div class="empty-title">{{ filtering ? t("members.noResults") : t("members.empty") }}</div>
          <div class="empty-desc">{{ filtering ? t("members.noResultsHint") : t("members.emptyHint") }}</div>
          <a-button v-if="filtering" @click="clearFilter">{{ t("members.clearFilter") }}</a-button>
        </div>
      </template>
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'displayName'">
          <span class="cell-text" :title="record.displayName">{{ record.displayName }}</span>
          <span v-if="record.username!==record.displayName" class="mono cell-text access-line" :title="record.username">{{ record.username }}</span>
        </template>
        <template v-else-if="column.key === 'role'">
            <a-select
              :value="workspaces.memberDrafts[`${workspaceId}//${record.userId}`]??record.role"
              :disabled="isOwnerRow(record as AdminMember)"
              :loading="workspaces.memberBusyId === record.userId"
              size="small"
              class="role-select"
              :data-testid="`members-role-${record.userId}`"
              :options="ROLE_OPTIONS.map((r) => ({ value: r, label: roleLabel(r) }))"
              @change="(value) => onRoleChange(record as AdminMember, value as AdminRole)"
            />
        </template>
        <template v-else-if="column.key === 'access'">
          <span v-if="projectFilter">{{record.effectiveRole?roleLabel(record.effectiveRole):t('team.denied')}}</span>
          <span v-else-if="workspaces.accessMembers[`${workspaceId}//${record.userId}`]" class="access-line num">{{t('collaboration.currentRevision')}}: {{workspaces.accessMembers[`${workspaceId}//${record.userId}`]?.revision}} · {{t('collaboration.currentRole')}}: {{roleLabel(workspaces.accessMembers[`${workspaceId}//${record.userId}`]?.workspaceRole??t('collaboration.noMembership'))}}</span>
          <span v-else-if="workspaces.teamPage">{{ t('collaboration.currentRevision') }} {{record.revision}} {{record.disabled?t('team.disabled'):''}} {{record.managed?t('team.managed'):''}}</span>
          <span v-else class="muted">—</span>
        </template>
        <template v-else-if="column.key === 'actions'">
          <div class="row-actions">

            <div class="row-actions--reveal">
              <a-button v-if="workspaces.teamPage && !record.managed && !record.disabled && record.role!=='OWNER' && record.userId!==workspaces.teamPage.actorId" size="small" :data-testid="`queue-${record.userId}`" :disabled="!canQueue(record.userId)" @click="queue(record.userId,record.username,record.revision)">{{t('team.queue')}}</a-button>
              <a-button size="small" :data-testid="`members-capabilities-${record.userId}`" @click="chooseSubject(record.userId)">
                <template #icon><SafetyCertificateOutlined /></template>
                {{t('collaboration.capability')}}
              </a-button>
              <a-button :title="t('collaboration.reload')" :aria-label="t('collaboration.reload')" size="small" :data-testid="`members-reload-${record.userId}`" :disabled="savingCapabilities" @click="workspaces.refreshAccessMember({workspaceId},record.userId)">
                <template #icon><ReloadOutlined /></template>
              </a-button>
              <a-popconfirm
                :title="t('members.removeTitle')"
                :ok-text="t('members.removeOk')"
                :cancel-text="t('common.cancel')"
                :open="removeTargetUserId === record.userId"
                :ok-button-props="removeOkButtonProps"
                @confirm="onRemove(record.userId)"
                @cancel="removeTargetUserId = null"
                @open-change="(open: boolean) => { if (!open) removeTargetUserId = null; }"
              >
                <a-button
                  danger
                  size="small"
                  :disabled="isOwnerRow(record as AdminMember)"
                  :data-testid="`members-remove-${record.userId}`"
                  @click="removeTargetUserId = record.userId"
                >
                  <template #icon><DeleteOutlined /></template>
                  {{ t("members.remove") }}
                </a-button>
              </a-popconfirm>
            </div>
          </div>
        </template>
      </template>
    </a-table>

    <section v-if="capabilityTarget&&workspaces.accessMembers[`${workspaceId}//${capabilityTarget}`]" class="section capability-editor team-side" data-testid="member-capability-editor">
      <div class="section-head">
        <span class="member-initial" aria-hidden="true">{{Array.from(subject?.displayName?.trim() || subject?.username || capabilityTarget)[0]?.toUpperCase()}}</span>
        <h3 class="section-title member-name">{{subject?.displayName}} · {{subject?.username}} · {{capabilityTarget}} · {{subject?roleLabel(subject.role):''}}</h3>
        <span class="pane-count num">{{t('collaboration.currentRevision')}}: {{workspaces.accessMembers[`${workspaceId}//${capabilityTarget}`]?.revision}}</span>
        <button type="button" class="add-reload" @click="workspaces.refreshAccessMember({workspaceId},capabilityTarget)">
          <ReloadOutlined />
          <span>{{t('collaboration.reload')}}</span>
        </button>
      </div>
      <div class="row-actions">
        <button type="button" class="row-action" data-testid="close-capabilities" @click="chooseSubject(null)">{{ t('common.cancel') }}</button>
        <button type="button" data-testid="member-revert" :disabled="!Object.keys(capabilityDraft).length" @click="resetChanges">{{ t('team.revert') }}</button>
      </div>
      <RevisionNotice v-if="outdated" kind="member" @rebase="rebase" @discard="resetChanges"/>
      <MemberExecutionAccess v-if="workspaces.managementWorkspaceId===workspaceId && workspaces.managementProjects.length"
        :key="capabilityKey" :workspace-id="workspaceId" :user-id="capabilityTarget" :project-id="projectFilter"
        :revision="workspaces.accessMembers[`${workspaceId}//${capabilityTarget}`]?.revision"
        :projects="workspaces.managementProjects" :read="workspaces.memberExecutionAccess" />
      <CollaborationAccessTable :rows="workspaces.accessMembers[`${workspaceId}//${capabilityTarget}`]!.capabilities" :draft="capabilityDraft" :saving="savingCapabilities" @save="saveCapabilities"/>
    </section>

    <!-- OWNER 转让受控确认（裁定 B）：输入工作区名，明示自身降为 ADMIN 且不可逆 -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="transferTarget !== null" :open="true" :title="t('members.transferTitle')" @cancel="cancelTransfer">
      <div class="form-stack">
        <p class="transfer-hint" data-testid="members-transfer-hint">
          {{ t("members.transferHint", { user: transferTarget.displayName, name: workspaces.current?.name ?? "" }) }}
        </p>
        <label class="form-field">
          <span class="form-label">{{ t("ws.deleteNamePlaceholder") }}</span>
          <a-input v-model:value="transferName" data-testid="members-transfer-name" :placeholder="t('ws.deleteNamePlaceholder')" />
        </label>
        <!-- 转让失败错误就近呈现（任务 4 审查备案顺手项：Modal 遮罩会挡住页面级 alert） -->
        <div v-if="workspaces.membersError" class="form-error" data-testid="members-transfer-error">{{ workspaces.membersError }}</div>
      </div>
      <template #footer>
        <a-button data-testid="members-transfer-cancel" @click="cancelTransfer">{{ t("common.cancel") }}</a-button>
        <a-button
          danger
          type="primary"
          :disabled="!transferConfirmed"
          :loading="workspaces.memberBusyId !== null"
          data-testid="members-transfer-confirm"
          @click="onTransferConfirm"
        >
          {{ t("members.transferConfirm") }}
        </a-button>
      </template>
    </a-modal>
  </div>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.page-head-text {
  min-width: 0;
}

.page-alert {
  margin-bottom: 12px;
}

.add-panel {
  margin-bottom: 12px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}

.section-icon {
  color: var(--text-muted);
}

.add-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.add-userid {
  width: 240px;
  max-width: 100%;
}

.add-role {
  width: 200px;
  max-width: 100%;
}

.add-reload {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.scope-line {
  margin: 8px 0 0;
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.form-error {
  margin-top: 8px;
}

.filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.filter-search {
  width: min(280px, 100%);
}

.filter-icon {
  color: var(--text-subtle);
}

.filter-clear {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.filter-count {
  margin-left: auto;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.members-view :deep(.ant-table-wrapper) {
  min-width: 0;
}

.members-view :deep(.ant-table-thead > tr > th) {
  white-space: nowrap;
}

.members-view :deep(.ant-table-tbody > tr > td) {
  padding: 9px 10px;
}

.cell-text {
  display: block;
  max-width: 182px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.access-line {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.row-actions {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 8px;
}

.role-select {
  width: 152px;
  flex: none;
}

.row-actions--reveal {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  opacity: 1;
}

.capability-editor {
  margin-top: 16px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
}

.pane-count {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.empty-icon {
  font-size: 22px;
  color: var(--text-subtle);
}

.transfer-hint {
  margin: 0;
  font-size: var(--font-size-md);
  color: var(--text-secondary);
}
.team-tools{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:10px 0;border:0;margin:0;min-width:0;overflow-wrap:anywhere}
.team-tools>*{min-width:0;max-width:100%}
.team-scope,.team-review{flex-basis:100%;line-height:1.6}
.team-review,.team-review ul{list-style:none;padding:0;margin:0}
.team-review li{padding:10px 0;border-top:1px solid var(--border)}
.team-review li li{margin-left:12px}
.team-review summary{cursor:pointer;font-weight:600;padding:6px 0}
.team-loss{font-weight:600}
.team-side.capability-editor{position:fixed;z-index:850;top:0;right:0;width:min(90vw,880px);height:100dvh;margin:0;overflow:auto;background:var(--bg);padding:20px;box-shadow:-6px 0 24px #14213425}
.team-side .section-head{position:sticky;top:-20px;z-index:2;background:var(--bg);padding:12px 0;flex-wrap:wrap}
.team-side :deep(.access-table){overflow-x:auto}
</style>

<style scoped>
.member-initial{display:grid;place-items:center;flex:0 0 32px;height:32px;border-radius:50%;background:var(--primary-bg,#eaf1ff);color:var(--primary,#2448a2);font-weight:600}
.member-name{min-width:0;overflow-wrap:anywhere;flex:1 1 150px}
.team-side .section-head{flex-wrap:wrap;align-items:center}
</style>
