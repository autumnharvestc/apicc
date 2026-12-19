<script setup lang="ts">
/**
 * 工作区管理视图（front-rebuild 表现层重做）：页面骨架 = 标题 + 描述 + 主动作（新建工作区）
 * → 筛选条（名称/ID 搜索 + 我的角色筛选，无筛选时清除按钮禁用）→ 清单表格（名称可点选、角色胶囊、
 * 创建时间等宽完整值、删除仅 OWNER 行且悬停/聚焦才出现）→ 计数底栏。业务行为与请求契约不变：
 * 挂载拉清单；行点选 = 选中工作区；创建 a-modal（本地校验 1-64）；删除走既有受控二次输入名确认。
 * 组件内零工厂调用：workspaces 经路由 props 注入。
 */
import {identityTime} from "../api/identity.js";
import { useRouter } from "vue-router";
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Input as AInput, Modal as AModal, Table as ATable } from "ant-design-vue";
import { CloseCircleOutlined, InboxOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { AdminRole, AdminWorkspaceSummary } from "../api/contract.js";
import type { WorkspacesStore } from "../stores/workspaces.js";

const props = defineProps<{ workspaces: WorkspacesStore; userId?:string }>();
const { t, te, locale } = useI18n();
const roleLabel = (role: string) => te(`adminRoles.${role}`) ? t(`adminRoles.${role}`) : role;

const router=useRouter();
const allowCreate=ref(false);
onMounted(async()=>{
  void props.workspaces.canCreate().then(value=>allowCreate.value=value);
  await props.workspaces.refresh();
  if(!props.userId||props.workspaces.current||props.workspaces.currentLoading||props.workspaces.error)return;
  const key='apicc.admin.workspace.'+props.userId;
  const list=props.workspaces.list;
  const last=localStorage.getItem(key);
  const choice=list.find(w=>w.id===last)??(list.length===1?list[0]:undefined);
  if(choice && router.currentRoute.value.name==='workspaces')await props.workspaces.select(choice.id);
  else if(last&&!choice)localStorage.removeItem(key);
});

const columns = computed(() => [
  { title: t("ws.colName"), dataIndex: "name", key: "name" },
  { title: t("ws.colMyRole"), dataIndex: "myRole", key: "myRole", width: 180 },
  { title: t("ws.colCreatedAt"), dataIndex: "createdAt", key: "createdAt", width: 220 },
  { title: t("ws.colActions"), key: "actions", width: 200, align: "right" as const },
]);

// —— 筛选（纯展示层：不发请求、不改 store；空值时清除按钮禁用）——
const keyword = ref("");
const roleFilter = ref<"" | AdminRole>("");
const ROLE_FILTERS: AdminRole[] = ["OWNER", "ADMIN", "EDITOR", "VIEWER"];
const filtering = computed(() => keyword.value.trim() !== "" || roleFilter.value !== "");
const filteredList = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return props.workspaces.list.filter((row) => {
    if (roleFilter.value !== "" && row.myRole !== roleFilter.value) return false;
    if (q !== "" && !row.name.toLowerCase().includes(q) && !row.id.toLowerCase().includes(q)) return false;
    return true;
  });
});
function clearFilters(): void {
  keyword.value = "";
  roleFilter.value = "";
}

/** 角色胶囊配色（纯展示；提交值与判定仍用原枚举）。 */
const ROLE_PILL: Record<string, string> = { OWNER: "pill-accent", ADMIN: "pill-info", EDITOR: "pill-pass", VIEWER: "" };

/** 选中行高亮：与 Layout 顶栏的当前工作区同源（store.current），不新增任何请求。 */
const rowClassName = (record: AdminWorkspaceSummary): string =>
  record.id === props.workspaces.current?.id ? "row-selected" : "";

async function selectWorkspace(workspaceId: string): Promise<void> {
  // 行点选 = 选中工作区（详情拉取，侧栏管理入口随角色出现；不换页）
  await props.workspaces.select(workspaceId);
}

// —— 创建（a-modal）——
const createOpen = ref(false);
const createName = ref("");
const createError = ref("");

function openCreate(): void {
  createName.value = "";
  createError.value = "";
  props.workspaces.actionError = null; // 弹窗内错误通道复位（任务 3 审查次要 2 顺修）
  createOpen.value = true;
}

async function onCreate(): Promise<void> {
  const name = createName.value.trim();
  if (!name) {
    createError.value = t("ws.nameRequired");
    return;
  }
  if (name.length > 64) {
    createError.value = t("ws.nameLength");
    return;
  }
  const ok = await props.workspaces.create({ name });
  if (ok) createOpen.value = false; // store 已自动刷新清单
}

// —— 删除（受控 a-modal：二次输入工作区名确认，不可逆操作强化）——
const deleteTarget = ref<AdminWorkspaceSummary | null>(null);
const deleteName = ref("");

function openDelete(record: AdminWorkspaceSummary): void {
  deleteTarget.value = record;
  deleteName.value = "";
  props.workspaces.actionError = null; // 弹窗内错误通道复位（任务 3 审查次要 2 顺修）
}

function cancelDelete(): void {
  deleteTarget.value = null;
}

const deleteConfirmed = computed(() => deleteTarget.value !== null && deleteName.value === deleteTarget.value.name);

async function onDelete(): Promise<void> {
  if (!deleteConfirmed.value || deleteTarget.value === null) return;
  const ok = await props.workspaces.remove(deleteTarget.value.id);
  if (ok) cancelDelete(); // store 已自动刷新清单；失败保留窗体便于重试/看到错误
}
</script>

<template>
  <div class="admin-page ws-view" data-testid="workspaces-view">
    <div class="page-head">
      <div class="page-head-text">
        <h2 class="page-title">{{ t("ws.listTitle") }}</h2>
        <p class="page-sub">{{ t("ws.subtitle") }}</p>
      </div>
      <div class="page-actions">
        <a-button type="primary" v-if="allowCreate" data-testid="ws-create-open" @click="openCreate">
          <template #icon><PlusOutlined /></template>
          {{ t("ws.create") }}
        </a-button>
      </div>
    </div>

    <!-- api 错误通道（清单/创建/删除共享 store.error；模态内另有就近呈现） -->
    <a-alert
      v-if="workspaces.error"
      class="page-alert"
      type="error"
      show-icon
      :message="t('ws.error')"
      :description="workspaces.error"
      data-testid="ws-error"
    />

    <div class="filter-bar">
      <a-input
        v-model:value="keyword"
        class="filter-search"
        :placeholder="t('ws.searchPlaceholder')"
        :aria-label="t('ws.searchPlaceholder')"
        data-testid="ws-search"
      >
        <template #prefix><SearchOutlined class="filter-icon" /></template>
      </a-input>
      <label class="filter-select">
        <span class="filter-label">{{ t("ws.colMyRole") }}</span>
        <select v-model="roleFilter" :aria-label="t('ws.colMyRole')" data-testid="ws-role-filter">
          <option value="">{{ t("ws.roleAll") }}</option>
          <option v-for="role in ROLE_FILTERS" :key="role" :value="role">{{ roleLabel(role) }}</option>
        </select>
      </label>
      <button type="button" class="filter-clear" :disabled="!filtering" data-testid="ws-filter-clear" @click="clearFilters">
        <CloseCircleOutlined />
        <span>{{ t("ws.clearSearch") }}</span>
      </button>
      <span class="filter-count num">{{ t("ws.resultCount", { shown: filteredList.length, total: workspaces.list.length }) }}</span>
    </div>

    <a-table
      :columns="columns"
      :data-source="filteredList"
      row-key="id"
      :row-class-name="rowClassName"
      :pagination="false"
      :scroll="{ x: 700 }"
      :loading="workspaces.loading"
      data-testid="ws-table"
    >
      <template #emptyText>
        <div class="empty-state">
          <InboxOutlined class="empty-icon" aria-hidden="true" />
          <div class="empty-title">{{ filtering ? t("ws.noResults") : t("ws.empty") }}</div>
          <div class="empty-desc">{{ filtering ? t("ws.noResultsHint") : t("ws.emptyHint") }}</div>
          <a-button v-if="filtering" @click="clearFilters">{{ t("ws.clearSearch") }}</a-button>
          <a-button v-else-if="allowCreate" @click="openCreate">{{ t("ws.create") }}</a-button>
        </div>
      </template>
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'name'">
          <a-button type="link" class="ws-name" :title="record.name" data-testid="ws-open" @click="selectWorkspace(record.id)">
            {{ record.name }}
          </a-button>
        </template>
        <template v-else-if="column.key === 'myRole'">
          <span class="pill" :class="ROLE_PILL[record.myRole]">{{ roleLabel(record.myRole) }}</span>
        </template>
        <template v-else-if="column.key === 'createdAt'">
          <span class="mono num" :title="record.createdAt">{{ identityTime(record.createdAt,locale) }}</span>
        </template>
        <template v-else-if="column.key === 'actions'">
          <div class="row-actions row-actions--reveal">
            <a-button size="small" :data-testid="'ws-enter-'+record.id" @click="router.push({name:'workspace-org',params:{id:record.id}})">{{t('nav.org')}}</a-button>
            <a-button
              v-if="record.myRole === 'OWNER'"
              danger
              size="small"
              data-testid="ws-delete"
              @click="openDelete(record as AdminWorkspaceSummary)"
            >
              {{ t("ws.delete") }}
            </a-button>
          </div>
        </template>
      </template>
    </a-table>

    <p class="table-foot hint">{{ t("ws.selectHint") }}</p>

    <!-- 创建工作区 -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="createOpen" :open="createOpen" :title="t('ws.createTitle')" data-testid="ws-create-modal" @cancel="createOpen = false">
      <div class="form-stack">
        <label class="form-field">
          <span class="form-label">{{ t("ws.name") }}</span>
          <a-input
            v-model:value="createName"
            data-testid="ws-create-name"
            :placeholder="t('ws.name')"
            @press-enter="onCreate"
          />
        </label>
        <div v-if="createError" class="form-error" data-testid="ws-create-error">{{ createError }}</div>
        <a-alert
          v-if="workspaces.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('ws.error')"
          :description="workspaces.actionError"
          data-testid="ws-create-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="ws-create-cancel" @click="createOpen = false">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="workspaces.submitting" data-testid="ws-create-submit" @click="onCreate">
          {{ t("ws.submitCreate") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 删除工作区（不可逆）：二次输入工作区名确认，名字不匹配禁确定 -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="deleteTarget !== null" :open="true" :title="t('ws.deleteTitle')" data-testid="ws-delete-modal" @cancel="cancelDelete">
      <div class="form-stack">
        <p class="delete-hint">{{ t("ws.deleteHint", { name: deleteTarget.name }) }}</p>
        <label class="form-field">
          <span class="form-label">{{ t("ws.deleteNamePlaceholder") }}</span>
          <a-input v-model:value="deleteName" data-testid="ws-delete-name" :placeholder="t('ws.deleteNamePlaceholder')" />
        </label>
        <a-alert
          v-if="workspaces.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('ws.error')"
          :description="workspaces.actionError"
          data-testid="ws-delete-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="ws-delete-cancel" @click="cancelDelete">{{ t("common.cancel") }}</a-button>
        <a-button
          danger
          type="primary"
          :disabled="!deleteConfirmed"
          :loading="workspaces.submitting"
          data-testid="ws-delete-confirm"
          @click="onDelete"
        >
          {{ t("ws.deleteConfirm") }}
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

.filter-select {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.filter-label {
  font-size: var(--font-size-sm);
  color: var(--text-muted);
  white-space: nowrap;
}

.filter-select select {
  min-width: 160px;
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

.ws-view :deep(.ant-table-wrapper) {
  min-width: 0;
}

.ws-view :deep(.ant-table-thead > tr > th) {
  white-space: nowrap;
}

.ws-view :deep(.ant-table-tbody > tr > td) {
  padding: 5px 14px;
}

.ws-name {
  max-width: 340px;
  height: auto;
  padding: 0;
  text-align: start;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

:deep(.ant-table-tbody > tr.row-selected > td),
:deep(.ant-table-tbody > tr.row-selected:hover > td) {
  background: var(--accent-weak);
}

.row-actions--reveal {
  justify-content: flex-end;
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-std);
}

:deep(.ant-table-tbody > tr:hover) .row-actions--reveal,
:deep(.ant-table-tbody > tr:focus-within) .row-actions--reveal {
  opacity: 1;
}

@media (hover: none) {
  .row-actions--reveal {
    opacity: 1;
  }
}

.table-foot {
  margin: 10px 0 0;
}

.empty-icon {
  font-size: 22px;
  color: var(--text-subtle);
}

.modal-api-error {
  font-size: var(--font-size-sm);
}

.delete-hint {
  margin: 0;
  font-size: var(--font-size-md);
  color: var(--text-secondary);
}
</style>
