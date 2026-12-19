<script setup lang="ts">
import {useDraftRevision} from '../composables/draftRevision.js';
import RevisionNotice from '../components/RevisionNotice.vue';
import AccessGuard from '../components/AccessGuard.vue';
/**
 * 项目 ACL 管理视图（M4-A 任务 5，裁定 A/B/C/D6）：顶部项目选择（来自 tree.projects 清单，
 * 选项显式展示 name+path+myRole——契约修订 2026-09-03 path 必显；无读权限项目天然不在清单，
 * 服务端已滤）；ACL 行表（userId/role + 操作：改角色 a-select 即改含 NONE、删行 popconfirm）。
 * **NONE 与删行语义显式区分（裁定 B/i18n 审校点）**：NONE=明确拒绝（行仍在、显示「拒绝访问
 * （NONE）」）；删行=恢复工作区角色继承（独立按钮 + popconfirm 文案说明，DELETE ?userId=）。
 * 添加行：用户名搜索下拉（规格 2026-09-09，任务 6 同款 userPicker：成员+非成员候选合并、候选
 * 远搜 debounce，内部 id 不许手输——先例级教训），选中 username 提交时解析为 userId
 * （§3.3 ACL 可预设，D5 语义；未命中置错不发请求）；角色域 NONE/VIEWER/EDITOR/ADMIN
 * （无 OWNER——ACL 角色域即如此）。
 * ACL 面失败 → aclError 顶部 alert；候选搜索失败经 candidatesError 在添加行下方就地上屏
 * （双通道口径，与 MembersView members-candidates-error 同构——终审 Important 1）。
 * 组件内零工厂调用：workspaces 经子路由 props 注入。
 */
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { ReloadOutlined, SafetyCertificateOutlined } from "@ant-design/icons-vue";
import { Alert as AAlert, AutoComplete as AAutoComplete, Button as AButton, Input as AInput, Popconfirm as APopconfirm, Select as ASelect, Table as ATable, Tag as ATag } from "ant-design-vue";
import type { AdminAclRole } from "../api/contract.js";
import { createUserPicker } from "../composables/userPicker.js";
import type { WorkspacesStore } from "../stores/workspaces.js";
import CollaborationAccessTable from '../components/CollaborationAccessTable.vue';
import type {CapabilityMode,AccessMember} from '../api/collaboration.js';

const props = defineProps<{ workspaces: WorkspacesStore }>();
const { t, te } = useI18n();
const overrideLabel = (value: string) => te(`collaboration.overrideStates.${value}`) ? t(`collaboration.overrideStates.${value}`) : value;
const route = useRoute();

/** 路由参数工作区 id（ACL 页数据寻址）。 */
const workspaceId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));

const projects = computed(() => props.workspaces.managementProjects);
const selectedProjectId = ref<string | null>(null);
const selectedProject = computed(() => projects.value.find((p) => p.id === selectedProjectId.value) ?? null);

// —— 添加行状态（声明先于 immediate watch：watch 回调首航即复位这些输入）——
// userPicker（任务 6，同 MembersView 任务 5 先例）：成员+候选合并选项，username 作键，
// 提交时 resolveId 解析为内部 id——id 全程不进输入框；解构出的 refs 保持响应式，模板自动解包。
const { username: addUserName, options: userOptions, onSearch: onSearchUser, resolveId, reset: resetPicker } = createUserPicker(props.workspaces, workspaceId);
const addRole = ref<AdminAclRole>("VIEWER");
const addError = ref("");
const addSubject=ref<AccessMember|null>(null);const addReading=ref(false);let addReadSequence=0;
async function readAddSubject(){const sequence=++addReadSequence,userId=resolveId(),id=workspaceId.value,projectId=selectedProjectId.value;addSubject.value=null;addReading.value=!!userId&&!!projectId;if(!userId||!projectId)return;try{const value=await props.workspaces.readAccessMember({workspaceId:id,projectId},userId,true);if(sequence===addReadSequence)addSubject.value=value;}catch(e){if(sequence===addReadSequence)addError.value=e instanceof Error?e.message:String(e);}finally{if(sequence===addReadSequence)addReading.value=false;}}
watch(()=>`${workspaceId.value}/${selectedProjectId.value??''}/${resolveId()??''}`,()=>{void readAddSubject();},{flush:'sync'});
const confirmationRoles=ref<Record<string,AdminAclRole>>({});
const capabilityTarget=ref<string|null>(null);const capabilityDraft=ref<Record<string,CapabilityMode>>({});
let capabilityEditGeneration=0;watch(capabilityDraft,()=>{capabilityEditGeneration++;},{deep:true,flush:'sync'});
const pendingCapabilitySaves = ref(new Set<string>());
const capabilityKey = computed(() => JSON.stringify([workspaceId.value, selectedProjectId.value, capabilityTarget.value]));
const savingCapabilities = computed(() => pendingCapabilitySaves.value.has(capabilityKey.value));
const {outdated,rebase}=useDraftRevision(capabilityDraft,()=>capabilityTarget.value?accessMember(capabilityTarget.value)?.revision:undefined);
const accessGuard = ref<InstanceType<typeof AccessGuard>>();
function resetChanges(){ capabilityDraft.value={}; }
const filter=ref('');
let request=0;
const person=(id:string)=>props.workspaces.overridePage?.items.find(row=>row.userId===id);
async function filterOverrides(offset:number){
  if(!selectedProjectId.value||!await accessGuard.value?.check())return;
  request++;capabilityTarget.value=null;
  await props.workspaces.loadAcl(workspaceId.value,selectedProjectId.value,{offset,search:filter.value});
}
async function chooseSubject(id:string|null){
  if (id===capabilityTarget.value || !await accessGuard.value?.check())return;
  const ticket=++request, edits=capabilityEditGeneration;
  const workspace=workspaceId.value, project=selectedProjectId.value;
  if(id && project && props.workspaces.overridePage){
    const current=()=>ticket===request&&edits===capabilityEditGeneration&&workspace===workspaceId.value&&project===selectedProjectId.value;
    try{await props.workspaces.readAccessMember({workspaceId:workspace,projectId:project},id,true)}
    catch(e){if(current())props.workspaces.aclError=e instanceof Error?e.message:t('governance.loadError');return}
    if(!current())return;
  }
  capabilityTarget.value=id;
  resetChanges();
}
async function chooseProject(id:string) {
  if (id!==selectedProjectId.value && await accessGuard.value?.check()) selectedProjectId.value=id;
}
async function saveCapabilities() {
  const user = capabilityTarget.value;
  if (outdated.value || !user || savingCapabilities.value) return;
  const key = capabilityKey.value, generation = capabilityEditGeneration;
  pendingCapabilitySaves.value.add(key);
  try {
    const saved = await props.workspaces.changeCapabilities({ workspaceId: workspaceId.value, projectId: selectedProjectId.value! }, user, { ...capabilityDraft.value });
    if (saved && key === capabilityKey.value && generation === capabilityEditGeneration) capabilityDraft.value = {};
  } finally {
    pendingCapabilitySaves.value.delete(key);
  }
}

// 路由参数驱动：进页/切工作区 → 拉树（项目清单）+ 拉成员清单（添加行下拉选项源，任务 4 审查
// 备案 4 口径：依赖选中工作区的数据随路由参数变化重拉）；添加行输入随切换复位（终审顺手⑦，
// 连带清空在途候选搜索——picker 复位 + clearCandidates，双 watch 同口径）。
watch(
  workspaceId,
  (id) => {
    if (!id) return;
    selectedProjectId.value = null;
    resetPicker();
    props.workspaces.clearCandidates();
    addRole.value = "VIEWER";
    addError.value = "";
    void props.workspaces.loadTree(id);
    void props.workspaces.loadManagementProjects(id);
    // Seed the account picker with the first page. Search retrieves subsequent candidates.
    void props.workspaces.loadMembers(id,{offset:0,search:''});
  },
  { immediate: true },
);

// 树到达后默认选第一个项目；已选项目不在树中（被滤/工作区切换）→ 回退第一个。
watch(
  () => props.workspaces.managementProjects,
  (items) => {
    if (!selectedProjectId.value || !items.some((p) => p.id === selectedProjectId.value)) {
      selectedProjectId.value = items[0]?.id ?? null;
    }
  },
);

watch(selectedProjectId, (projectId) => {
  request++;filter.value='';removeRowUserId.value=null;
  confirmationRoles.value={};capabilityTarget.value=null;capabilityDraft.value={};
  resetPicker();
  props.workspaces.clearCandidates();
  addRole.value = "VIEWER";
  addError.value = ""; // 添加行输入随项目切换复位（终审顺手⑦）
  if (projectId && workspaceId.value) void props.workspaces.loadAcl(workspaceId.value, projectId,{search:'',offset:0});
});

const projectOptions = computed(() =>
  // path 实体化后服务端不再回目录路径——回退展示内容前缀 `<projectId>/`（定位口径同步）
  projects.value.map((p) => ({ value: p.id, label: `${p.name} · ${t(p.contentReadable?'collaboration.contentReadable':'collaboration.contentUnreadable')}` })),
);
function accessMember(userId:string){return props.workspaces.accessMembers[`${workspaceId.value}/${selectedProjectId.value}/${userId}`];}

/** ACL 角色域（§3.3）：NONE 标签文案显式（裁定 B）；域内无 OWNER。 */
const ACL_ROLE_OPTIONS = computed(() => [
  { value: "NONE", label: t("acl.roleNone") },
  { value: "VIEWER", label: roleLabel("VIEWER") },
  { value: "EDITOR", label: roleLabel("EDITOR") },
  { value: "ADMIN", label: roleLabel("ADMIN") },
]);

/** a-tag 色分（NONE 显式红色以区别继承态，裁定 B）。 */
const ROLE_COLORS: Record<AdminAclRole, string> = { NONE: "red", VIEWER: "default", EDITOR: "green", ADMIN: "geekblue" };

function roleLabel(role: string): string {
  return role === "NONE" ? t("acl.roleNone") : te(`adminRoles.${role}`) ? t(`adminRoles.${role}`) : role;
}

/** NONE 行整体弱化（纯展示）：明确拒绝与继承态在视觉上分开。 */
const rowClassName = (record: { role: string }) => (record.role === "NONE" ? "acl-row-denied" : "");

const columns = computed(() => [
  { title: t("acl.colUserId"), dataIndex: "userId", key: "userId" },
  { title: t("acl.colRole"), dataIndex: "role", key: "role" },
  { title: t("acl.colActions"), key: "actions",width:900 },
]);

async function beforeMembershipWrite(userId:string){
  const key=capabilityKey.value;
  if(capabilityTarget.value===userId){
    if(!await accessGuard.value?.check()||key!==capabilityKey.value)return false;
    capabilityTarget.value=null;
    resetChanges();
  }
  request++;
  return true;
}

async function onRoleChange(userId: string, role: AdminAclRole): Promise<void> {
  if (!workspaceId.value || !selectedProjectId.value) return;
  const current = props.workspaces.aclEntries.find((e) => e.userId === userId);
  if (current?.role === role) return; // 未变化不发请求
  if(!await beforeMembershipWrite(userId))return;
  await props.workspaces.setAclEntry(workspaceId.value, selectedProjectId.value, { userId, role });
}

// —— 删行（受控 popconfirm，同 MembersView 先例；文案说明恢复继承，裁定 B）——
const removeRowUserId = ref<string | null>(null);

// data-* 为 HTML 透传属性，antd 按钮 props 类型未建模（desktop ConfirmDialog 同款断言口径）。
const deleteOkButtonProps: Record<string, any> = { "data-testid": "acl-delete-confirm" };

async function onRemoveRow(userId: string): Promise<void> {
  if (!workspaceId.value || !selectedProjectId.value) return;
  if(!await beforeMembershipWrite(userId)){removeRowUserId.value=null;return;}
  await props.workspaces.removeAclEntry(workspaceId.value, selectedProjectId.value, userId);
  removeRowUserId.value = null;
}

// —— 添加行（任务 6：userPicker 搜索下拉，§3.3 ACL 可预设；id 不许手输——先例级教训）——
async function onAdd(): Promise<void> {
  const userId = resolveId(); // username → 内部 id；未命中（手输任意文本）返回 null
  if (!userId) {
    addError.value = t("acl.selectUserRequired");
    return;
  }
  if (!workspaceId.value || !selectedProjectId.value) return;
  if(addReading.value||addSubject.value?.userId!==userId)return;
  if(!await beforeMembershipWrite(userId)||resolveId()!==userId||addSubject.value?.userId!==userId)return;
  const ok = await props.workspaces.addAclEntry(workspaceId.value, selectedProjectId.value, { userId, role: addRole.value,expectedRevision:addSubject.value.revision });
  if (ok) {
    resetPicker();
    props.workspaces.clearCandidates();
    addRole.value = "VIEWER";
    addError.value = "";
  }
}
</script>

<template>
  <AccessGuard ref="accessGuard" :subject="[workspaces.current?.name, selectedProject?.name, capabilityTarget?person(capabilityTarget)?.displayName:null,capabilityTarget].filter(Boolean).join(' / ')" :dirty="Object.keys(capabilityDraft).length>0" :busy="savingCapabilities" :save="saveCapabilities" :discard="resetChanges"/>
  <div class="admin-page acl-view" data-testid="acl-view">
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{ t("acl.title") }}</h2>
        <p class="page-sub" data-testid="acl-none-hint">{{ t("acl.noneHint") }}</p>
      </div>
      <div class="page-actions">
        <span
          v-if="selectedProject"
          class="pill"
          :class="selectedProject.contentReadable ? 'pill-pass' : 'pill-warn'"
          data-testid="acl-project-myrole"
        >{{ t(selectedProject.contentReadable?'collaboration.contentReadable':'collaboration.contentUnreadable') }}</span>
      </div>
    </header>

    <a-alert
      v-if="workspaces.aclError"
      class="acl-api-error"
      type="error"
      show-icon
      :message="t('acl.error')"
      :description="workspaces.aclError"
      data-testid="acl-error"
    />

    <!-- 项目选择（tree.projects；name+内容前缀+myRole 显式——path 实体化后回退 `<projectId>/`） -->
    <div class="filter-bar">
      <span class="project-label">{{ t("acl.projectLabel") }}</span>
      <a-select
        class="project-select"
        :value="selectedProjectId ?? undefined"
        :options="projectOptions"
        data-testid="acl-project-select"
        @update:value="(v) => chooseProject(v as string)"
      />
    </div>

    <form v-if="workspaces.overridePage" class="acl-filter" @submit.prevent="filterOverrides(0)">
      <input type="search" v-model="filter" maxlength="128" :aria-label="t('members.colUsername')" :placeholder="t('members.colDisplayName')+' / '+t('members.colUsername')">
      <a-button html-type="submit">{{t('governance.query')}}</a-button>
      <button type="button" :disabled="!workspaces.overridePage.offset" @click="filterOverrides(workspaces.overridePage.offset-50)">{{t('team.previous')}}</button>
      {{workspaces.overridePage.items.length?workspaces.overridePage.offset+1:0}}–{{workspaces.overridePage.offset+workspaces.aclEntries.length}} / {{workspaces.overridePage.total}}
      <button type="button" :disabled="workspaces.overridePage.offset+50>=workspaces.overridePage.total" @click="filterOverrides(workspaces.overridePage.offset+50)">{{t('team.next')}}</button>
    </form>
    <a-table
      :scroll="{x:1300}"
      :columns="columns"
      :data-source="workspaces.aclEntries"
      row-key="userId"
      :row-class-name="rowClassName"
      :pagination="false"
      :loading="workspaces.aclLoading || workspaces.treeLoading"
      data-testid="acl-table"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'userId'">
          <strong v-if="record.displayName">{{record.displayName}}</strong>
          <div>{{record.username}} #{{record.userId}}</div>
        </template>
        <template v-else-if="column.key === 'role'">
          <div class="role-cell">
            <a-tag :color="ROLE_COLORS[record.role as AdminAclRole]">{{ roleLabel(record.role as AdminAclRole) }}</a-tag>
            <span v-if="(record.overrideState??accessMember(record.userId)?.overrideState)==='pending-confirmation'" class="pill pill-warn">{{t('collaboration.pending')}}</span>
          </div>
        </template>
        <template v-else-if="column.key === 'actions'">
          <div class="row-actions">
            <div class="role-controls">
              <template v-if="(record.overrideState??accessMember(record.userId)?.overrideState)==='pending-confirmation'">
                <select v-model="confirmationRoles[record.userId]" :data-testid="`acl-new-role-${record.userId}`" :aria-label="t('collaboration.confirmOverride')"><option disabled value="">—</option><option v-for="role in ACL_ROLE_OPTIONS" :key="role.value" :value="role.value">{{role.label}}</option></select>
                <button :disabled="!confirmationRoles[record.userId]" :data-testid="`acl-confirm-override-${record.userId}`" @click="workspaces.confirmAccess(workspaceId,selectedProjectId!,record.userId,'confirm-override',confirmationRoles[record.userId])">{{t('collaboration.confirmOverride')}}</button>
                <button :data-testid="`acl-confirm-inheritance-${record.userId}`" @click="workspaces.confirmAccess(workspaceId,selectedProjectId!,record.userId,'confirm-inheritance')">{{t('collaboration.confirmInheritance')}}</button>
              </template>
              <a-select
                v-else
                :value="workspaces.aclDrafts[`${workspaceId}/${selectedProjectId}/${record.userId}`]??record.role"
                :loading="workspaces.aclBusyUserId === record.userId"
                size="small"
                class="role-select"
                :data-testid="`acl-role-${record.userId}`"
                :options="ACL_ROLE_OPTIONS"
                @change="(value) => onRoleChange(record.userId, value as AdminAclRole)"
              />
              <a-popconfirm
                :title="t('acl.deleteRowTitle')"
                :ok-text="t('acl.deleteRowOk')"
                :cancel-text="t('common.cancel')"
                :open="removeRowUserId === record.userId"
                :ok-button-props="deleteOkButtonProps"
                @confirm="onRemoveRow(record.userId)"
                @cancel="removeRowUserId = null"
                @open-change="(open: boolean) => { if (!open) removeRowUserId = null; }"
              >
                <a-button danger size="small" :data-testid="`acl-delete-${record.userId}`" @click="removeRowUserId = record.userId">
                  {{ t("acl.deleteRow") }}
                </a-button>
              </a-popconfirm>
            </div>
            <div class="access-controls">
              <button class="row-action" :data-testid="`acl-capabilities-${record.userId}`" @click="chooseSubject(record.userId)"><SafetyCertificateOutlined /> {{t('collaboration.capability')}}</button>
              <button class="row-action" :data-testid="`acl-reload-${record.userId}`" :disabled="savingCapabilities" @click="workspaces.refreshAccessMember({workspaceId,projectId:selectedProjectId!},record.userId)"><ReloadOutlined /> {{t('collaboration.reload')}}</button>
              <span v-if="record.revision" class="access-meta">{{t('collaboration.currentRevision')}}: {{record.revision}}</span>
              <span v-else-if="accessMember(record.userId)" class="access-meta">{{t('collaboration.currentRevision')}}: {{accessMember(record.userId)?.revision}} · {{t('collaboration.currentRole')}}: {{roleLabel(accessMember(record.userId)?.projectOverride??t('collaboration.inherit'))}}</span>
            </div>
          </div>
        </template>
      </template>
    </a-table>

    <section v-if="capabilityTarget&&accessMember(capabilityTarget)" class="capability-editor team-side" data-testid="acl-capability-editor">
      <div class="section-head">
        <h3 class="section-title">{{t('collaboration.capability')}} · {{person(capabilityTarget)?.displayName}} · {{person(capabilityTarget)?.username}} <span class="mono">#{{capabilityTarget}}</span></h3>
        <span class="pill">{{t('collaboration.currentRevision')}}: {{accessMember(capabilityTarget)?.revision}}</span>
      </div>
      <button type="button" class="row-action" data-testid="close-capabilities" @click="chooseSubject(null)">{{ t('common.cancel') }}</button>
      <button type="button" :disabled="!Object.keys(capabilityDraft).length" @click="capabilityDraft={}">{{t('team.revert')}}</button>
      <RevisionNotice v-if="outdated" kind="member" @rebase="rebase" @discard="resetChanges"/>
      <CollaborationAccessTable :rows="accessMember(capabilityTarget)!.capabilities" :draft="capabilityDraft" :saving="savingCapabilities" @save="saveCapabilities"/>
      <div class="action-bar">
        <button @click="workspaces.refreshAccessMember({workspaceId,projectId:selectedProjectId!},capabilityTarget)">{{t('collaboration.reload')}}</button>
      </div>
    </section>

    <!-- 添加 ACL 行（userPicker 用户名搜索下拉——成员+候选合并，选中解析为内部 id） -->
    <section class="add-section">
      <div class="add-row" data-testid="acl-add">
        <a-auto-complete
          v-model:value="addUserName"
          class="add-userid"
          data-testid="acl-add-userid"
          :options="userOptions"
          :placeholder="t('acl.searchPlaceholder')"
          @search="onSearchUser"
        />
        <a-select
          v-model:value="addRole"
          class="add-role"
          data-testid="acl-add-role"
          :options="ACL_ROLE_OPTIONS"
        />
        <a-button type="primary" :disabled="!!resolveId()&&!addSubject||addReading" :loading="workspaces.aclSubmitting" data-testid="acl-add-submit" @click="onAdd">
          {{ t("acl.addSubmit") }}
        </a-button>
        <button v-if="resolveId()" data-testid="acl-add-reload" @click="readAddSubject">{{t('collaboration.refreshMember')}}</button>
      </div>
      <p v-if="addSubject" class="add-scope" data-testid="acl-add-scope">{{t('collaboration.currentRevision')}}: {{addSubject.revision}} · {{addSubject.member?roleLabel(addSubject.workspaceRole??t('collaboration.noMembership')):t('collaboration.noMembership')}} · {{roleLabel(addSubject.projectOverride??t('collaboration.inherit'))}} · {{overrideLabel(addSubject.overrideState)}}</p>
      <div v-if="addError" class="form-error" data-testid="acl-add-error">{{ addError }}</div>
      <!-- 候选搜索失败就地上屏（双通道：与顶部 aclError 分通道，MembersView members-candidates-error 同构——终审 Important 1） -->
      <div v-if="workspaces.candidatesError" class="form-error" data-testid="acl-candidates-error">{{ workspaces.candidatesError }}</div>
    </section>
  </div>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.acl-view { min-width: 0; max-width: 100%; }
.head-text { min-width: 0; }
.acl-api-error { margin-bottom: 12px; }
.filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}
.project-label { font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.project-select { width: 380px; max-width: 100%; }
.acl-view :deep(.ant-table-wrapper) { max-width: 100%; min-width: 0; }
.acl-view :deep(th) { white-space: nowrap; }
.acl-view :deep(.ant-table-tbody > tr > td) { padding: 8px 14px; }
.acl-view :deep(.acl-row-denied > td) { background: var(--fail-weak); }
.acl-view :deep(.acl-row-denied > td:first-child) { box-shadow: inset 3px 0 0 var(--fail); }
.role-cell { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.row-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; min-width: 560px; max-width: 880px; }
.role-controls,
.access-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.role-select { width: 200px; }
.row-action { height: 26px; min-height: 26px; padding: 0 8px; font-size: var(--font-size-sm); color: var(--text-secondary); }
.access-meta { font-size: var(--font-size-sm); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.capability-editor {
  margin-top: 16px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.section-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.section-title { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.action-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.add-section { margin-top: 16px; }
.add-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.add-userid { width: 240px; max-width: 100%; }
.add-role { width: 220px; max-width: 100%; }
.add-scope { margin: 8px 0 0; font-size: var(--font-size-sm); color: var(--text-secondary); }
.form-error { margin-top: 8px; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }
.team-tools{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:10px 0;border:0}
.acl-filter{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}
.team-side.capability-editor{position:fixed;z-index:850;top:0;right:0;width:min(90vw,880px);height:100dvh;margin:0;overflow:auto;background:var(--bg);padding:20px;box-shadow:-6px 0 24px #14213425}
.team-side .section-head{position:sticky;top:-20px;z-index:2;background:var(--bg);padding:12px 0;flex-wrap:wrap}
.team-side :deep(.access-table){overflow-x:auto}
</style>
