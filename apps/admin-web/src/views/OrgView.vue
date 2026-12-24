<script setup lang="ts">
import { useOrgLocations } from "../stores/orgLocations.js";
/**
 * 组织管理视图（front-rebuild 表现层重做）：页面骨架 = 标题 + 描述 + 主动作（新建分组；新建项目为次要）
 * → 筛选条（当前分组内按项目名搜索，无筛选时清除按钮禁用）→ 左分组清单（默认标记、项目数、改名/删除
 * 悬停或聚焦才出现且默认组禁用）+ 右项目卡片网格（按选中分组与搜索词过滤）→ 空态区分「无数据」与
 * 「筛选无结果」。业务行为与请求契约不变：清单随路由参数重拉；操作全部走既有受控 a-modal；权限面仍是
 * 页面所有成员可读、新建/改名/移动/删除按 myRole ∈ {OWNER, ADMIN} 显隐。组件内零工厂调用：org/workspaces
 * 经路由 props 注入。
 */
import {projectRights, type Access} from "../composables/projectRights.js";
import { computed, ref, watch, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import { Alert as AAlert, Button as AButton, Input as AInput, Modal as AModal, Select as ASelect } from "ant-design-vue";
import { CloseCircleOutlined, DeleteOutlined, EditOutlined, InboxOutlined, LockOutlined, PlusOutlined, SearchOutlined, SwapOutlined } from "@ant-design/icons-vue";
import type { AdminGroup, AdminProject } from "../api/contract.js";
import type { OrgStore } from "../stores/org.js";
import type { WorkspacesStore } from "../stores/workspaces.js";
import type { AgentsStore } from "../stores/agents.js";
import ProjectAgentsView from "./ProjectAgentsView.vue";
import type {SchedulingStore} from '../stores/scheduling.js';

const props = defineProps<{ org: OrgStore; workspaces: WorkspacesStore; agents?: AgentsStore;scheduling?:SchedulingStore }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const executionProject=computed(()=>route.query.section==='execution'&&typeof route.query.projectId==='string'?route.query.projectId:'');
const executionAgent=computed(()=>typeof route.query.agentId==='string'?route.query.agentId:undefined);
function openExecution(projectId: string) {
  void router.push({ query: { section: "execution", projectId } });
}

/** 路由参数工作区 id（组织页数据寻址，MembersView 同款口径）。 */
const workspaceId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));

/** 清单随路由参数变化重拉（MembersView 终审 Important 1 同款：immediate watch 兼顾首载）。 */
watch(
  workspaceId,
  (id) => {
    if (id) void props.org.refresh(id);
  },
  { immediate: true },
);

/** 操作可见性：选中工作区详情 myRole ∈ {OWNER, ADMIN}（详情未拉取时隐藏防闪烁，LayoutView 裁定 A 同口径）。 */
const canManage = computed(() => {
  const role = props.workspaces.current?.myRole;
  return role === "OWNER" || role === "ADMIN";
});

// —— 选中分组（右侧项目网格过滤键）：清单变化后失选则回选默认分组（无则首个）——
const page = ref<HTMLElement>();
const locations = useOrgLocations(router);
const entry = () => JSON.stringify([history.state?.position, route.fullPath]);
let position = entry();
let remembered = locations.get(position);
const expandedSettings=ref<string|undefined>(remembered?.expanded);
const projectAccess = ref<Record<string, Access>>({});
const restoringFocus=ref<string>();
const selectedGroupId = ref<string | null>(remembered?.group ?? null);
function remember() {
  const focus = document.activeElement;
  locations.set(position, { group: selectedGroupId.value, search: keyword.value, expanded:expandedSettings.value, y: window.scrollY,
    focus: focus instanceof HTMLElement && page.value?.contains(focus) ? focus.dataset.testid : undefined });
  if (locations.size > 40) locations.delete(locations.keys().next().value!);
}
onBeforeRouteLeave(remember);
onBeforeRouteUpdate(remember);
watch(
  () => props.org.groups,
  (groups) => {
    if (!groups.length) return;
    if (!groups.some((g) => g.id === selectedGroupId.value)) {
      selectedGroupId.value = groups.find((g) => g.isDefault)?.id ?? groups[0]?.id ?? null;
    }
  },
  { immediate: true },
);

const selectedGroup = computed(() => props.org.groups.find((g) => g.id === selectedGroupId.value) ?? null);
const groupProjects = computed(() => props.org.projects.filter((p) => p.groupId === selectedGroupId.value));

// —— 筛选（纯展示层：不发请求、不改 store；空值时清除按钮禁用）——
const keyword = ref(remembered?.search ?? "");
watch(() => route.fullPath, () => {
  position = entry();
  remembered = locations.get(position);
  expandedSettings.value=remembered?.expanded;
  restoringFocus.value=undefined;
  if (remembered) {
    selectedGroupId.value = remembered.group;
    keyword.value = remembered.search;
  }
});
watch([() => props.org.loading, () => props.org.projects, () => route.fullPath, page], async () => {
  if (!page.value || props.org.loading) return;
  const target = props.org.projects.find(row => row.id === route.query.projectId);
  const saved = remembered;
  const origin = position;
  if (target && !saved) selectedGroupId.value = target.groupId;
  await nextTick();
  if (!page.value || origin !== position) return;
  if (saved) {
    remembered = undefined;
    const active=props.org.projects.find(row=>saved.focus?.includes('-'+row.id+'-')||saved.focus?.endsWith('-'+row.id));
    if(active){
      expandedSettings.value=active.id;
      await nextTick();
      if(!page.value||origin!==position)return;
    }
    if (saved.y !== window.scrollY) window.scrollTo?.(0, saved.y);
    restoringFocus.value=saved.focus;
  } else if (executionProject.value) {
    page.value.querySelector<HTMLElement>('[data-testid="project-agents-view"]')?.scrollIntoView?.({ block: "start" });
  } else if (target) {
    Array.from(page.value.querySelectorAll<HTMLElement>(".project-card"))
      .find(el => el.dataset.testid === "org-project-card-" + target.id)?.scrollIntoView?.({ block: "center" });
  }
}, { flush: "post" });
const filtering = computed(() => keyword.value.trim() !== "");
const filteredProjects = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (q === "") return groupProjects.value;
  return groupProjects.value.filter((p) => p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
});
// The button can appear only after the per-project access check finishes.
watch([restoringFocus,()=>Object.keys(projectAccess.value).length],()=>{
  if(!restoringFocus.value || !page.value)return;
  const element=Array.from(page.value.querySelectorAll<HTMLElement>("[data-testid]"))
    .find(el=>el.dataset.testid===restoringFocus.value);
  if(element){
    if(!document.activeElement||document.activeElement===document.body)element.focus({preventScroll:true});
    restoringFocus.value=undefined;
  }
},{flush:'post'});
const rights = (id:string) => projectRights(projectAccess.value[id]);
watch([workspaceId,()=>props.org.projects],async ([ws,projects],_,onCleanup)=>{
  projectAccess.value={};
  let active=true, next=0;
  onCleanup(()=>{active=false});
  // Bound concurrency, even in workspaces containing hundreds of projects.
  await Promise.all(Array.from({length:Math.min(4,projects.length)},async()=>{
    while(active && next<projects.length){
      const id=projects[next++]!.id;
      try{const access=await props.org.access(ws,id);if(active)projectAccess.value[id]=access}
      catch { /* Unknown rights never expose privileged links. */ }
    }
  }));
},{immediate:true,flush:'sync'});
function clearFilters(): void {
  keyword.value = "";
}

/** 每分组项目数（纯展示；分组行尾计数）。 */
const projectCountByGroup = computed(() => {
  const counts = new Map<string, number>();
  for (const p of props.org.projects) counts.set(p.groupId, (counts.get(p.groupId) ?? 0) + 1);
  return counts;
});

/** 分组下拉选项（建项目/移动项目共用）。 */
const groupOptions = computed(() => props.org.groups.map((g) => ({ value: g.id, label: g.name })));

/** 本地名称校验（服务端 @NotBlank @Size(max=64) 同口径）：非空白 + ≤64 字符。 */
function nameValidationError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return t("org.nameRequired");
  if (trimmed.length > 64) return t("org.nameLength");
  return null;
}

/** 确定性头像色调（桌面端 ProjectCard 同思路：按 id 哈希取色；只消费语义令牌，不写死颜色）。 */
const AVATAR_TONES = ["accent", "pass", "warn", "info", "fail"];
function avatarTone(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length]!;
}

// —— 建分组（受控 a-modal）——
const groupCreateOpen = ref(false);
const groupCreateName = ref("");
const groupCreateError = ref("");

function openGroupCreate(): void {
  groupCreateName.value = "";
  groupCreateError.value = "";
  props.org.actionError = null; // 弹窗内错误通道复位（users/workspaces 先例）
  groupCreateOpen.value = true;
}

async function onGroupCreate(): Promise<void> {
  const name = groupCreateName.value.trim();
  const invalid = nameValidationError(name);
  if (invalid !== null) {
    groupCreateError.value = invalid;
    return;
  }
  const ok = await props.org.createGroup(workspaceId.value, name);
  if (ok) groupCreateOpen.value = false; // store 已自动刷新清单
}

// —— 分组改名（受控 a-modal，预填现名）——
const renameGroupTarget = ref<AdminGroup | null>(null);
const groupRenameName = ref("");
const groupRenameError = ref("");

function openGroupRename(group: AdminGroup): void {
  renameGroupTarget.value = group;
  groupRenameName.value = group.name;
  groupRenameError.value = "";
  props.org.actionError = null;
}

function cancelGroupRename(): void {
  renameGroupTarget.value = null;
}

async function onGroupRename(): Promise<void> {
  if (renameGroupTarget.value === null) return;
  const name = groupRenameName.value.trim();
  const invalid = nameValidationError(name);
  if (invalid !== null) {
    groupRenameError.value = invalid;
    return;
  }
  const ok = await props.org.renameGroup(workspaceId.value, renameGroupTarget.value.id, name);
  if (ok) cancelGroupRename(); // 失败保留窗体便于重试/看到错误
}

// —— 删分组（受控确认 a-modal；默认组按钮已禁用，此处为非默认组确认）——
const deleteGroupTarget = ref<AdminGroup | null>(null);

function openGroupDelete(group: AdminGroup): void {
  deleteGroupTarget.value = group;
  props.org.actionError = null;
}

function cancelGroupDelete(): void {
  deleteGroupTarget.value = null;
}

async function onGroupDelete(): Promise<void> {
  if (deleteGroupTarget.value === null) return;
  const ok = await props.org.deleteGroup(workspaceId.value, deleteGroupTarget.value.id);
  if (ok) cancelGroupDelete();
}

// —— 建项目（受控 a-modal；groupId 预选当前选中分组）——
const projectCreateOpen = ref(false);
const projectCreateGroupId = ref<string | undefined>(undefined);
const projectCreateName = ref("");
const projectCreateError = ref("");

function openProjectCreate(): void {
  projectCreateGroupId.value = selectedGroupId.value ?? props.org.groups[0]?.id;
  projectCreateName.value = "";
  projectCreateError.value = "";
  props.org.actionError = null;
  projectCreateOpen.value = true;
}

async function onProjectCreate(): Promise<void> {
  const name = projectCreateName.value.trim();
  const invalid = nameValidationError(name);
  if (invalid !== null) {
    projectCreateError.value = invalid;
    return;
  }
  if (!projectCreateGroupId.value) {
    projectCreateError.value = t("org.groupRequired");
    return;
  }
  const ok = await props.org.createProject(workspaceId.value, { groupId: projectCreateGroupId.value, name });
  if (ok) projectCreateOpen.value = false;
}

// —— 项目改名（受控 a-modal，预填现名）——
const renameProjectTarget = ref<AdminProject | null>(null);
const projectRenameName = ref("");
const projectRenameError = ref("");

function openProjectRename(project: AdminProject): void {
  renameProjectTarget.value = project;
  projectRenameName.value = project.name;
  projectRenameError.value = "";
  props.org.actionError = null;
}

function cancelProjectRename(): void {
  renameProjectTarget.value = null;
}

async function onProjectRename(): Promise<void> {
  if (renameProjectTarget.value === null) return;
  const name = projectRenameName.value.trim();
  const invalid = nameValidationError(name);
  if (invalid !== null) {
    projectRenameError.value = invalid;
    return;
  }
  const ok = await props.org.renameProject(workspaceId.value, renameProjectTarget.value.id, name);
  if (ok) cancelProjectRename();
}

// —— 移动项目（受控 a-modal；预选项目现分组，改选目标分组后 POST move）——
const moveProjectTarget = ref<AdminProject | null>(null);
const projectMoveGroupId = ref<string | undefined>(undefined);

function openProjectMove(project: AdminProject): void {
  moveProjectTarget.value = project;
  projectMoveGroupId.value = project.groupId;
  props.org.actionError = null;
}

function cancelProjectMove(): void {
  moveProjectTarget.value = null;
}

async function onProjectMove(): Promise<void> {
  if (moveProjectTarget.value === null || !projectMoveGroupId.value) return;
  const ok = await props.org.moveProject(workspaceId.value, moveProjectTarget.value.id, projectMoveGroupId.value);
  if (ok) cancelProjectMove();
}

// —— 删项目（受控确认 a-modal）——
const deleteProjectTarget = ref<AdminProject | null>(null);

function openProjectDelete(project: AdminProject): void {
  deleteProjectTarget.value = project;
  props.org.actionError = null;
}

function cancelProjectDelete(): void {
  deleteProjectTarget.value = null;
}

async function onProjectDelete(): Promise<void> {
  if (deleteProjectTarget.value === null) return;
  const ok = await props.org.deleteProject(workspaceId.value, deleteProjectTarget.value.id);
  if (ok) cancelProjectDelete();
}
</script>

<template>
  <div ref="page" class="admin-page org-view" data-testid="org-view">
    <div class="page-head">
      <div class="page-head-text">
        <h2 class="page-title">{{ t("org.title") }}</h2>
        <p class="page-sub">{{ t("org.subtitle") }}</p>
      </div>
      <div v-if="canManage" class="page-actions">
        <a-button data-testid="org-project-create" @click="openProjectCreate">
          <template #icon><PlusOutlined /></template>
          {{ t("org.createProject") }}
        </a-button>
        <a-button type="primary" data-testid="org-group-create" @click="openGroupCreate">
          <template #icon><PlusOutlined /></template>
          {{ t("org.createGroup") }}
        </a-button>
      </div>
    </div>

    <!-- api 错误通道（清单拉取；弹窗动作错误另有就近呈现） -->
    <a-alert
      v-if="org.error"
      class="page-alert"
      type="error"
      show-icon
      :message="t('org.error')"
      :description="org.error"
      data-testid="org-error"
    />

    <!-- 权限面：页面所有成员可读，操作按钮按角色显隐（服务端 guard 为准） -->
    <div v-if="!canManage" class="notice-readonly" data-testid="org-readonly">
      <LockOutlined aria-hidden="true" />
      <span>{{ t("org.readOnly") }}</span>
    </div>

    <div class="filter-bar">
      <a-input
        v-model:value="keyword"
        class="filter-search"
        :placeholder="t('org.searchPlaceholder')"
        :aria-label="t('org.searchPlaceholder')"
        data-testid="org-project-search"
      >
        <template #prefix><SearchOutlined class="filter-icon" /></template>
      </a-input>
      <button type="button" class="filter-clear" :disabled="!filtering" data-testid="org-filter-clear" @click="clearFilters">
        <CloseCircleOutlined />
        <span>{{ t("org.clearSearch") }}</span>
      </button>
      <span class="filter-count num">{{ t("org.resultCount", { shown: filteredProjects.length, total: groupProjects.length }) }}</span>
    </div>

    <div class="org-panes">
      <!-- 左：分组清单 -->
      <div class="org-groups" data-testid="org-groups-panel">
        <div class="pane-head">
          <h3 class="pane-title">{{ t("org.groupsTitle") }}</h3>
          <span class="pane-count num">{{ org.groups.length }}</span>
        </div>
        <div
          v-for="g in org.groups"
          :key="g.id"
          class="group-row"
          :class="{ active: g.id === selectedGroupId }"
          :data-testid="`org-group-item-${g.id}`"
          @click="selectedGroupId = g.id"
        >
          <button class="group-name" type="button" :title="g.name" :aria-pressed="g.id === selectedGroupId" @click="selectedGroupId = g.id">{{ g.name }}</button>
          <span v-if="g.isDefault" class="pill pill-info group-default-tag" :data-testid="`org-group-default-${g.id}`">
            {{ t("org.defaultTag") }}
          </span>
          <span class="group-count num" :title="t('org.projectCount', { count: projectCountByGroup.get(g.id) ?? 0 })">{{ projectCountByGroup.get(g.id) ?? 0 }}</span>
          <span v-if="canManage" class="group-actions group-actions--reveal" @click.stop>
            <a-button size="small" :data-testid="`org-group-rename-${g.id}`" :disabled="g.isDefault" @click="openGroupRename(g)">
              <template #icon><EditOutlined /></template>
              {{ t("org.renameAction") }}
            </a-button>
            <a-button size="small" danger :data-testid="`org-group-delete-${g.id}`" :disabled="g.isDefault" @click="openGroupDelete(g)">
              <template #icon><DeleteOutlined /></template>
              {{ t("org.deleteAction") }}
            </a-button>
          </span>
        </div>
        <div v-if="org.groups.length === 0 && !org.loading" class="empty-state pane-empty" data-testid="org-groups-empty">
          <InboxOutlined class="empty-icon" aria-hidden="true" />
          <div class="empty-title">{{ t("org.emptyGroups") }}</div>
          <a-button v-if="canManage" @click="openGroupCreate">{{ t("org.createGroup") }}</a-button>
        </div>
        <p v-else-if="org.loading && !org.groups.length" class="loading-line" role="status">{{ t("org.loading") }}</p>
      </div>

      <!-- 右：项目卡片网格（按选中分组与搜索词过滤） -->
      <div class="org-projects" data-testid="org-projects-panel">
        <div class="pane-head">
          <h3 class="pane-title">{{ selectedGroup ? selectedGroup.name : t("org.projectsTitle") }}</h3>
          <span class="pane-count num">{{ filteredProjects.length }}</span>
        </div>
        <div v-if="filteredProjects.length === 0 && !org.loading" class="empty-state pane-empty" data-testid="org-projects-empty">
          <InboxOutlined class="empty-icon" aria-hidden="true" />
          <div class="empty-title">{{ filtering ? t("org.noResults") : t("org.emptyProjects") }}</div>
          <div v-if="filtering" class="empty-desc">{{ t("org.noResultsHint") }}</div>
          <a-button v-if="filtering" @click="clearFilters">{{ t("org.clearSearch") }}</a-button>
          <a-button v-else-if="canManage" @click="openProjectCreate">{{ t("org.createProject") }}</a-button>
        </div>
        <p v-else-if="org.loading && !filteredProjects.length" class="loading-line" role="status">{{ t("org.loading") }}</p>
        <div v-else class="cards">
          <div v-for="p in filteredProjects" :key="p.id" class="project-card" :data-testid="`org-project-card-${p.id}`">
            <div class="card-heading">
              <span class="avatar" :class="`tone-${avatarTone(p.id)}`" aria-hidden="true">{{ (p.name || "?").slice(0, 1) }}</span>
              <span class="card-name" :title="p.name">{{ p.name }}</span>
            </div>
            <details class="project-settings" :open="expandedSettings===p.id" @toggle="($event.target as HTMLDetailsElement).open ? expandedSettings=p.id : expandedSettings===p.id && (expandedSettings=undefined)">
              <summary :data-testid="`project-settings-${p.id}`">{{t('scope.context')}}</summary>
            <div class="card-actions">
              <a-button v-if="rights(p.id).manage && rights(p.id).content" size="small" :data-testid="`org-operations-${p.id}`" @click="router.push({name:'project-operations',params:{id:workspaceId,projectId:p.id}})">{{t('team.operations')}}</a-button>
              <a-button v-if="rights(p.id).manage" size="small" :data-testid="`org-project-ai-${p.id}`" @click="router.push({name:'project-ai-policy',params:{id:workspaceId,projectId:p.id}})">{{t('scope.ai')}}</a-button>
              <a-button v-if="rights(p.id).projectAdmin" size="small" :data-testid="`org-automation-${p.id}`" @click="router.push({name:'project-automation',params:{id:workspaceId,projectId:p.id}})">{{t('scope.automation')}}</a-button>
              <a-button v-if="rights(p.id).sync" size="small" :data-testid="`org-project-sync-${p.id}`" @click="router.push({name:'project-sync-access',params:{id:workspaceId,projectId:p.id}})">{{t('sync.accessTitle')}}</a-button>
              <a-button v-for="section in rights(p.id).sections" :key="section" size="small" :data-testid="`org-project-collaboration-${p.id}-${section}`" @click="router.push({name:'project-collaboration',params:{id:workspaceId,projectId:p.id},hash:'#'+section})">{{t('collaboration.sections.'+section)}}</a-button>
              <a-button v-if="agents && rights(p.id).content" size="small" :data-testid="`org-project-execution-${p.id}`" @click="openExecution(p.id)">{{ t('agents.projectTitle') }}</a-button>
              <a-button v-if="scheduling && rights(p.id).projectAdmin" size="small" :data-testid="`org-project-schedule-policy-${p.id}`" @click="router.push({name:'project-schedule-policy',params:{id:workspaceId,projectId:p.id}})">{{t('scheduling.projectPolicyTitle')}}</a-button>
              <a-button v-if="scheduling && rights(p.id).projectAdmin" size="small" :data-testid="`org-project-schedule-grants-${p.id}`" @click="router.push({name:'project-schedule-grants',params:{id:workspaceId,projectId:p.id}})">{{t('scheduling.grantsTitle')}}</a-button>
            </div>
            </details>
            <div v-if="canManage" class="card-actions card-actions--manage">
              <a-button size="small" :data-testid="`org-project-rename-${p.id}`" @click="openProjectRename(p)">
                <template #icon><EditOutlined /></template>
                {{ t("org.renameAction") }}
              </a-button>
              <a-button size="small" :data-testid="`org-project-move-${p.id}`" @click="openProjectMove(p)">
                <template #icon><SwapOutlined /></template>
                {{ t("org.moveAction") }}
              </a-button>
              <a-button size="small" danger :data-testid="`org-project-delete-${p.id}`" @click="openProjectDelete(p)">
                <template #icon><DeleteOutlined /></template>
                {{ t("org.deleteAction") }}
              </a-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ProjectAgentsView v-if="agents&&executionProject" :key="workspaceId+':'+executionProject" :agents="agents" :workspace-id="workspaceId" :project-id="executionProject" :agent-id="executionAgent" />
    <!-- 建分组 -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="groupCreateOpen" :open="groupCreateOpen" :title="t('org.groupCreateTitle')" data-testid="org-group-create-modal" @cancel="groupCreateOpen = false">
      <div class="form-stack">
        <label class="form-field">
          <span class="form-label">{{ t("org.namePlaceholder") }}</span>
          <a-input
            v-model:value="groupCreateName"
            data-testid="org-group-create-name"
            :placeholder="t('org.namePlaceholder')"
            @press-enter="onGroupCreate"
          />
        </label>
        <div v-if="groupCreateError" class="form-error" data-testid="org-group-create-error">{{ groupCreateError }}</div>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-group-create-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-group-create-cancel" @click="groupCreateOpen = false">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="org.submitting" data-testid="org-group-create-save" @click="onGroupCreate">
          {{ t("org.submitCreate") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 分组改名（受控） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="renameGroupTarget !== null" :open="true" :title="t('org.groupRenameTitle')" data-testid="org-group-rename-modal" @cancel="cancelGroupRename">
      <div class="form-stack">
        <label class="form-field">
          <span class="form-label">{{ t("org.namePlaceholder") }}</span>
          <a-input
            v-model:value="groupRenameName"
            data-testid="org-group-rename-name"
            :placeholder="t('org.namePlaceholder')"
            @press-enter="onGroupRename"
          />
        </label>
        <div v-if="groupRenameError" class="form-error" data-testid="org-group-rename-error">{{ groupRenameError }}</div>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-group-rename-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-group-rename-cancel" @click="cancelGroupRename">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="org.submitting" data-testid="org-group-rename-save" @click="onGroupRename">
          {{ t("org.submitRename") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 删分组（受控确认） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="deleteGroupTarget !== null" :open="true" :title="t('org.groupDeleteTitle')" data-testid="org-group-delete-modal" @cancel="cancelGroupDelete">
      <div class="form-stack">
        <p class="delete-hint" data-testid="org-group-delete-hint">{{ t("org.groupDeleteHint", { name: deleteGroupTarget.name }) }}</p>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-group-delete-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-group-delete-cancel" @click="cancelGroupDelete">{{ t("common.cancel") }}</a-button>
        <a-button danger type="primary" :loading="org.busyId === deleteGroupTarget.id" data-testid="org-group-delete-confirm" @click="onGroupDelete">
          {{ t("org.confirmDelete") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 建项目（groupId 预选当前选中分组） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="projectCreateOpen" :open="projectCreateOpen" :title="t('org.projectCreateTitle')" data-testid="org-project-create-modal" @cancel="projectCreateOpen = false">
      <div class="form-stack">
        <label class="form-field">
          <span class="form-label">{{ t("org.groupPlaceholder") }}</span>
          <a-select
            v-model:value="projectCreateGroupId"
            class="group-select"
            :options="groupOptions"
            :placeholder="t('org.groupPlaceholder')"
            data-testid="org-project-create-group"
          />
        </label>
        <label class="form-field">
          <span class="form-label">{{ t("org.namePlaceholder") }}</span>
          <a-input
            v-model:value="projectCreateName"
            data-testid="org-project-create-name"
            :placeholder="t('org.namePlaceholder')"
            @press-enter="onProjectCreate"
          />
        </label>
        <div v-if="projectCreateError" class="form-error" data-testid="org-project-create-error">{{ projectCreateError }}</div>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-project-create-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-project-create-cancel" @click="projectCreateOpen = false">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="org.submitting" data-testid="org-project-create-save" @click="onProjectCreate">
          {{ t("org.submitCreate") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 项目改名（受控） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="renameProjectTarget !== null" :open="true" :title="t('org.projectRenameTitle')" data-testid="org-project-rename-modal" @cancel="cancelProjectRename">
      <div class="form-stack">
        <label class="form-field">
          <span class="form-label">{{ t("org.namePlaceholder") }}</span>
          <a-input
            v-model:value="projectRenameName"
            data-testid="org-project-rename-name"
            :placeholder="t('org.namePlaceholder')"
            @press-enter="onProjectRename"
          />
        </label>
        <div v-if="projectRenameError" class="form-error" data-testid="org-project-rename-error">{{ projectRenameError }}</div>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-project-rename-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-project-rename-cancel" @click="cancelProjectRename">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="org.submitting" data-testid="org-project-rename-save" @click="onProjectRename">
          {{ t("org.submitRename") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 移动项目（受控；预选现分组） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="moveProjectTarget !== null" :open="true" :title="t('org.projectMoveTitle')" data-testid="org-project-move-modal" @cancel="cancelProjectMove">
      <div class="form-stack">
        <p class="delete-hint">{{ t("org.projectMoveHint", { name: moveProjectTarget.name }) }}</p>
        <label class="form-field">
          <span class="form-label">{{ t("org.groupPlaceholder") }}</span>
          <a-select
            v-model:value="projectMoveGroupId"
            class="group-select"
            :options="groupOptions"
            :placeholder="t('org.groupPlaceholder')"
            data-testid="org-project-move-group"
          />
        </label>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-project-move-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-project-move-cancel" @click="cancelProjectMove">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="org.submitting" data-testid="org-project-move-save" @click="onProjectMove">
          {{ t("org.submitMove") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 删项目（受控确认） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="deleteProjectTarget !== null" :open="true" :title="t('org.projectDeleteTitle')" data-testid="org-project-delete-modal" @cancel="cancelProjectDelete">
      <div class="form-stack">
        <p class="delete-hint" data-testid="org-project-delete-hint">{{ t("org.projectDeleteHint", { name: deleteProjectTarget.name }) }}</p>
        <a-alert
          v-if="org.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('org.error')"
          :description="org.actionError"
          data-testid="org-project-delete-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="org-project-delete-cancel" @click="cancelProjectDelete">{{ t("common.cancel") }}</a-button>
        <a-button danger type="primary" :loading="org.busyId === deleteProjectTarget.id" data-testid="org-project-delete-confirm" @click="onProjectDelete">
          {{ t("org.confirmDelete") }}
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

.notice-readonly {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.filter-search {
  width: min(300px, 100%);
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

.org-panes {
  display: grid;
  grid-template-columns: minmax(220px, 300px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.org-groups {
  box-sizing: border-box;
  min-width: 0;
  padding: 12px;
  background: var(--subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}

.org-projects {
  min-width: 0;
}

.pane-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.pane-title {
  margin: 0;
  font-size: var(--font-size-lg);
  overflow-wrap: anywhere;
}

.pane-count {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--bg);
  color: var(--text-muted);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.group-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border-left: 3px solid transparent;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std);
}

.group-row:hover {
  background: var(--hover);
}

.group-row.active {
  background: var(--accent-weak);
  border-left-color: var(--accent);
}

button.group-name {
  flex: 1;
  min-width: 100px;
  min-height: 24px;
  padding: 2px 4px;
  border-color: transparent;
  background: transparent;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

button.group-name:not(:disabled):hover {
  background: transparent;
  border-color: transparent;
  color: var(--accent);
}

.group-row.active .group-name {
  color: var(--accent);
  font-weight: 600;
}

.group-default-tag {
  flex: none;
}

.group-count {
  flex: none;
  min-width: 20px;
  text-align: right;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.group-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
}

.group-actions--reveal {
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-std);
}

.group-row:hover .group-actions--reveal,
.group-row:focus-within .group-actions--reveal {
  opacity: 1;
}

@media (hover: none) {
  .group-actions--reveal {
    opacity: 1;
  }
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: 12px;
}

.project-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  transition: box-shadow var(--dur-base) var(--ease-std), border-color var(--dur-base) var(--ease-std);
}

.project-card:hover {
  border-color: var(--border-strong);
  box-shadow: var(--shadow-sm);
}

.card-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-lg);
  font-weight: 600;
  background: var(--accent-weak);
  color: var(--accent);
}

.avatar.tone-pass {
  background: var(--pass-weak);
  color: var(--pass);
}

.avatar.tone-warn {
  background: var(--warn-weak);
  color: var(--warn);
}

.avatar.tone-info {
  background: var(--info-weak);
  color: var(--info);
}

.avatar.tone-fail {
  background: var(--fail-weak);
  color: var(--fail);
}

.card-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-md);
  font-weight: 600;
}

.card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.card-actions--manage {
  padding-top: 10px;
  border-top: 1px solid var(--divider);
}

.card-actions :deep(.ant-btn) {
  max-width: 100%;
  height: auto;
  white-space: normal;
  text-align: start;
}

.pane-empty {
  padding: 24px 16px;
}

.loading-line {
  margin: 0;
  padding: 8px 4px;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}

.empty-icon {
  font-size: 22px;
  color: var(--text-subtle);
}

.group-select {
  width: 100%;
}

.modal-api-error {
  font-size: var(--font-size-sm);
}

.delete-hint {
  margin: 0;
  font-size: var(--font-size-md);
  color: var(--text-secondary);
}

.org-view > .project-agents {
  margin-top: 24px;
}

@media (max-width: 1000px) {
  .org-panes {
    grid-template-columns: 1fr;
  }

  .org-groups {
    max-height: 260px;
    overflow: auto;
  }
}
.project-settings summary{font-size:13px;color:var(--accent);cursor:pointer;padding:6px 0}
.project-settings[open] .card-actions{display:flex;gap:8px;flex-wrap:wrap;padding:8px 0}
</style>
