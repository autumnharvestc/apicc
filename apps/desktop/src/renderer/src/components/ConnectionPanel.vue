<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Input as AInput } from "ant-design-vue";
import { CloudServerOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { OnlineBaseUrlSchema } from "../../../shared/online/contract.js";
import type { createOnlineStore } from "../stores/online.js";
import { onlineSessionErrorKey } from '../i18n/index.js';
import ConfirmDialog from "./ConfirmDialog.vue";

/**
 * 连接管理面板（主页右栏形态；轨三收口）：服务器档案的增删改+登录唯一管理入口——
 * - 连接列表行：字母头像 + 昵称 + 地址（等宽）+ 连接状态胶囊（已连接/连接中/连接异常/未连接）；
 *   行内操作：登录（激活档案并打开登录对话框）/ 浏览（激活并切服务器视图）/ 编辑 / 删除。
 * - 新增/编辑表单：地址（OnlineBaseUrlSchema 校验）+ 昵称；编辑保留原条目身份，不自动合并。
 * - 删除为破坏性动作，经既有 ConfirmDialog 二次确认（确认前不动档案）。
 * **档案管理唯一入口**：登录对话框（OnlineLoginDialog）不再提供档案增删改（轨三收口裁定）。
 */
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
}>();
const { t } = useI18n();
const apiError = computed(() => { const key = onlineSessionErrorKey(props.online.error); return key ? t(key) : props.online.error; });

const emit = defineEmits<{ (e: "browse", baseUrl: string): void }>();

const editing = ref(false);
const originalBaseUrl = ref<string | null>(null);
const editUrl = ref("");
const editName = ref("");
const editError = ref("");

/** 连接状态：只依据 store 既有事实（激活档案 / 验活在途 / 登录态 / 错误通道）判定。 */
type ConnectionStatus = "connected" | "connecting" | "error" | "disconnected";
const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connected: "home.active",
  connecting: "home.connectionStatusConnecting",
  error: "home.connectionStatusError",
  disconnected: "home.connectionStatusDisconnected",
};
function statusOf(baseUrl: string): ConnectionStatus {
  const online = props.online;
  if (online.activeBaseUrl !== baseUrl) return "disconnected";
  if (online.restoring) return "connecting";
  if (online.loggedIn && online.execution?.connection === "disconnected") return "error";
  return online.loggedIn ? "connected" : "disconnected";
}
function statusLabel(baseUrl: string): string {
  return t(STATUS_LABEL[statusOf(baseUrl)]);
}
function loginLabel(baseUrl: string): string {
  return props.online.loggedIn && props.online.activeBaseUrl === baseUrl
    ? t("home.connectionAccount")
    : t("home.connectionLogin");
}

function startAdd() {
  editing.value = true;
  originalBaseUrl.value = null;
  editUrl.value = "";
  editName.value = "";
  editError.value = "";
}

function startEdit(baseUrl: string, name: string) {
  editing.value = true;
  originalBaseUrl.value = baseUrl;
  editUrl.value = baseUrl;
  editName.value = name;
  editError.value = "";
}

function cancelEdit() {
  editing.value = false;
  editError.value = "";
}

function saveConnection() {
  editError.value = "";
  const url = editUrl.value.trim();
  if (!url) {
    editError.value = t("online.serverRequired");
    return;
  }
  if (!OnlineBaseUrlSchema.safeParse(url).success) {
    editError.value = t("online.serverUrlInvalid");
    return;
  }
  if (originalBaseUrl.value !== null) {
    const result = props.online.updateProfile(originalBaseUrl.value, url, editName.value);
    if (result !== "updated") {
      editError.value = t(result === "duplicate" ? "online.serverAlreadyExists" : "online.serverUrlInvalid");
      return;
    }
  } else if (!props.online.addProfile(url, editName.value)) {
    editError.value = t("online.serverUrlInvalid");
    return;
  }
  editing.value = false;
}

// —— 删除：破坏性动作，先经既有确认对话框二次确认，确认后才落档案 —— 
const deleteTarget = ref<{ baseUrl: string; name: string } | null>(null);
const deleteTrigger = ref<HTMLElement | null>(null);

function requestDelete(baseUrl: string, name: string) {
  editError.value = "";
  deleteTrigger.value = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  deleteTarget.value = { baseUrl, name };
}

function closeDelete() {
  deleteTarget.value = null;
  const trigger = deleteTrigger.value;
  deleteTrigger.value = null;
  void nextTick(() => {
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  });
}

function confirmDelete() {
  const target = deleteTarget.value;
  if (!target) return;
  props.online.removeProfile(target.baseUrl);
  closeDelete();
}

/** 浏览：切到该服务器视图；仅当目标非当前激活档案才走 setActive（setActive 会清登录态，
 * 对已激活且已登录的档案重复调用反而登出）；已登录时顺带刷新工作区清单。 */
function browseConnection(baseUrl: string) {
  if (props.online.activeBaseUrl !== baseUrl) props.online.setActive(baseUrl);
  if (props.online.loggedIn) void props.online.refreshWorkspaces().catch(() => undefined);
  emit("browse", baseUrl);
}
</script>

<template>
  <div class="conn-panel" data-testid="connections-panel">
    <div class="panel-head">
      <div class="panel-head-text">
        <span class="panel-title">{{ t("home.connectionsTitle") }}</span>
        <span v-if="online.profiles.length" class="panel-count" :aria-label="t('home.connectionsTitle')">{{ online.profiles.length }}</span>
      </div>
      <a-button size="small" type="primary" data-testid="connections-add" @click="startAdd">
        <PlusOutlined /> {{ t("home.connectionAdd") }}
      </a-button>
    </div>

    <!-- 新增/编辑表单 -->
    <div v-if="editing" class="conn-form" data-testid="connections-form">
      <div class="form-title">{{ originalBaseUrl === null ? t("home.connectionAdd") : t("home.connectionEdit") }}</div>
      <label class="field">
        <span class="field-label">{{ t("home.connectionUrl") }}</span>
        <a-input v-model:value="editUrl" class="mono-input" data-testid="connections-url" :placeholder="t('online.serverUrlPlaceholder')" />
      </label>
      <label class="field">
        <span class="field-label">{{ t("home.connectionName") }}</span>
        <a-input v-model:value="editName" data-testid="connections-name" :placeholder="t('online.serverNamePlaceholder')" />
      </label>
      <div class="actions">
        <a-button type="primary" data-testid="connections-save" @click="saveConnection">{{ t("home.connectionSave") }}</a-button>
        <a-button data-testid="connections-cancel" @click="cancelEdit">{{ t("common.cancel") }}</a-button>
      </div>
      <div v-if="editError" class="error" role="alert" data-testid="connections-form-error">{{ editError }}</div>
    </div>

    <!-- 连接列表 -->
    <div v-if="online.profiles.length === 0 && !editing" class="conn-empty" data-testid="connections-empty">
      <CloudServerOutlined class="conn-empty-icon" aria-hidden="true" />
      <p class="conn-empty-text">{{ t("home.connectionEmpty") }}</p>
      <a-button size="small" type="primary" data-testid="connections-empty-add" @click="startAdd">
        {{ t("home.connectionAdd") }}
      </a-button>
    </div>
    <ul class="conn-list">
      <li v-for="p in online.profiles" :key="p.baseUrl" class="conn-row" :data-testid="`connection-${p.baseUrl}`">
        <span class="avatar" aria-hidden="true">{{ (p.name || p.baseUrl).slice(0, 1).toUpperCase() }}</span>
        <div class="conn-info">
          <div class="conn-title">
            <span class="conn-name" :title="p.name || p.baseUrl">{{ p.name || p.baseUrl }}</span>
            <span class="conn-status" :class="`is-${statusOf(p.baseUrl)}`">{{ statusLabel(p.baseUrl) }}</span>
          </div>
          <span class="conn-url">{{ p.baseUrl }}</span>
          <span
            v-if="online.loggedIn && online.activeBaseUrl === p.baseUrl"
            class="conn-tag"
            data-testid="connection-logged-in"
          >{{ t("home.loggedInAs") }}{{ online.user ? ` · ${online.user.displayName}` : "" }}</span>
        </div>
        <div class="conn-actions">
          <a-button size="small" type="text" class="conn-login" data-testid="connection-login" @click="online.openConnectionAccount(p.baseUrl)">
            {{ loginLabel(p.baseUrl) }}
          </a-button>
          <a-button size="small" type="text" data-testid="connection-browse" @click="browseConnection(p.baseUrl)">
            {{ t("home.connectionBrowse") }}
          </a-button>
          <a-button size="small" type="text" class="conn-row-action" data-testid="connection-edit" @click="startEdit(p.baseUrl, p.name)">
            {{ t("common.edit") }}
          </a-button>
          <a-button size="small" type="text" danger class="conn-row-action" data-testid="connection-delete" @click="requestDelete(p.baseUrl, p.name)">
            {{ t("home.connectionDelete") }}
          </a-button>
        </div>
      </li>
    </ul>

    <a-alert
      v-if="online.error"
      class="api-error"
      type="error"
      show-icon
      :message="apiError"
      data-testid="connections-error"
    />

    <!-- 删除连接二次确认（a-modal 传送门渲染于 body） -->
    <ConfirmDialog
      :open="deleteTarget !== null"
      danger :confirm-text="t('common.delete')"
      :title="t('home.connectionDeleteTitle')"
      @confirm="confirmDelete"
      @cancel="closeDelete"
    >
      <p class="dialog-name">{{ deleteTarget?.name || deleteTarget?.baseUrl }}</p>
      <p class="dialog-hint">{{ t("home.connectionDeleteHint", { name: deleteTarget?.name || deleteTarget?.baseUrl }) }}</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.conn-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  min-width: 0;
}
.panel-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
  justify-content: space-between;
}
.panel-head-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.panel-title {
  font-weight: 600;
  font-size: 18px;
  color: var(--text);
}
.panel-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.conn-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.form-title {
  font-weight: 600;
  font-size: 13px;
  color: var(--text);
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.field :deep(.ant-input) { width: 100%; }
.field-label {
  color: var(--text-muted);
  font-size: 12px;
}
.mono-input :deep(.ant-input) { font-family: var(--font-mono, monospace); }
.actions {
  display: flex;
  gap: 8px;
}
.error {
  color: var(--fail);
  font-size: 12px;
}
.conn-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.conn-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  transition: border-color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-base, 180ms) var(--ease-std, ease);
}
.conn-row:hover {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-sm);
}
.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--accent-border);
  border-radius: var(--radius-md, 8px);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 13px;
  font-weight: 600;
}
.conn-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  flex: 1 1 220px;
  min-width: 0;
}
.conn-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}
.conn-name {
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
/* 连接状态胶囊：语义令牌着色，亮暗双主题成立 */
.conn-status {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}
.conn-status.is-connected {
  border-color: var(--pass-border);
  background: var(--pass-weak);
  color: var(--pass);
}
.conn-status.is-connecting {
  border-color: var(--info-border);
  background: var(--info-weak);
  color: var(--info);
}
.conn-status.is-error {
  border-color: var(--fail-border);
  background: var(--fail-weak);
  color: var(--fail);
}
.conn-url {
  color: var(--text-muted);
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.conn-tag {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 8px;
  border: 1px solid var(--accent-border);
  border-radius: var(--radius-full, 999px);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 11px;
  line-height: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.conn-actions {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  gap: 4px;
  margin-left: auto;
}
/* 行内主操作：强调色文字按钮（与浏览/编辑/删除拉开层级） */
.conn-login {
  color: var(--accent);
  font-weight: 600;
  padding-inline: 8px;
}
.conn-login:hover {
  background: var(--accent-weak);
  color: var(--accent-hover);
}
/* 次级行内动作：悬停或键盘聚焦才出现 */
.conn-row-action {
  opacity: 0;
  transition: opacity var(--dur-fast, 110ms) var(--ease-std, ease);
}
.conn-row:hover .conn-row-action,
.conn-row:focus-within .conn-row-action {
  opacity: 1;
}
@media (hover: none) {
  .conn-row-action { opacity: 1; }
}
.conn-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 16px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  text-align: center;
}
.conn-empty-icon {
  font-size: 26px;
  color: var(--text-subtle);
}
.conn-empty-text {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
}
.api-error {
  font-size: 12px;
}
.dialog-name {
  margin: 0;
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
}
.dialog-hint {
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}
</style>
