<script setup lang="ts">
import PlatformDirectory from "../components/PlatformDirectory.vue";
import AccountTransition from "../components/AccountTransition.vue";
import {transitionMessages} from "../i18n/transition.js";
const directoryAccount=ref<{id:string;username:string}>();
import ConfirmChange from "../components/ConfirmChange.vue";
import {activationSchema,identityTime,type Activation} from "../api/identity.js";
import type { SessionStore } from "../stores/session.js";
import type { AdminClient } from "../api/client.js";
/**
 * 用户管理视图（front-rebuild 表现层重做，超管专属）：页面骨架 = 标题 + 描述 + 主动作（新建账号）
 * → 筛选条（用户名/显示名称搜索 + 平台角色 + 状态筛选，无筛选时清除按钮禁用）→ 清单表格（用户名等宽、
 * 角色与状态胶囊、创建时间完整值、常显行内操作）→ 计数。业务行为与请求契约不变：挂载拉清单；
 * 创建 a-modal（本地校验同注册口径）；重置密码受控 a-modal；停用需确认，启用为行内动作。错误通道按呈现面
 * 拆分：error=清单/行内动作、actionError=弹窗内。组件内零工厂调用：users 经路由 props 注入。
 */
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Input as AInput, InputPassword as AInputPassword, Modal as AModal, Table as ATable } from "ant-design-vue";
import { CloseCircleOutlined, InboxOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { AdminAccount } from "../api/contract.js";
import type { UsersStore } from "../stores/users.js";
import { validNewPassword } from '../api/password.js';

const props = defineProps<{ users: UsersStore; session?: SessionStore; client?: AdminClient }>();
const { t, te, locale } = useI18n({useScope:"global"});
const {t:handoff}=useI18n({messages:transitionMessages});
const transitionTarget=ref<AdminAccount>();
const activationTarget=ref<AdminAccount|null>(null);
const activationResult=ref<(Activation&{username:string})|null>(null);
const mailAvailable=ref(false),otpAvailable=ref(false),mailSent=ref(false);
const mailAction=ref<"activation"|"reset">("activation");
const mailTarget=ref<AdminAccount>();
const address=ref(""),passwordCheck=ref(""),otpCheck=ref(""),deliveryError=ref("");
onMounted(async()=>{
  try{
    const options=await props.client?.authConfig();
    mailAvailable.value=!!options?.recoveryEnabled;
    otpAvailable.value=!!options?.otpEnabled;
  }catch{mailAvailable.value=false;}
});
function clearDelivery(){
  mailTarget.value=undefined;
  address.value=passwordCheck.value=otpCheck.value=deliveryError.value="";
}
function delivery(record:AdminAccount){
  clearDelivery();
  mailSent.value=false;mailAction.value="activation";mailTarget.value=record;
}
async function sendMail(){
  const target=mailTarget.value;
  if(!props.client || !target || issuing.value)return;
  const current=props.users.items.find(item=>item.id===target.id);
  if(!current || current.disabled || current.revision!==target.revision){deliveryError.value=handoff("failed");return;}
  issuing.value=true;
  deliveryError.value="";
  try{
    const reset=mailAction.value==="reset";
    await props.client.request({method:"POST",path:"/admin/users/"+encodeURIComponent(target.id)+(reset?"/mfa/recover":"/activation/email"),
      body:reset?{username:props.session?.user?.username,password:passwordCheck.value,otp:otpCheck.value||undefined}:{email:address.value.trim()}});
    mailSent.value=true;clearDelivery();
  }catch(error){
    const code=(error as {code?:string}).code;
    deliveryError.value=code==="approval_required"?handoff("requested"):code==="factor_unavailable"?
      (locale.value.startsWith("zh")?"需要已核验的邮箱、本地账号和已绑定的验证器。":"Requires a verified email and an enrolled local account."):
      (locale.value.startsWith("zh")?"邮件未发送，请检查凭据或邮件服务。":"Email not sent. Check credentials and mail service.");
  }finally{issuing.value=false;passwordCheck.value=otpCheck.value="";}
}
const issuing=ref(false);
const issueError=ref("");
async function issue() {
  const target=activationTarget.value;
  activationTarget.value=null;
  if(!target || !props.client || issuing.value)return;
  const current=props.users.items.find(item=>item.id===target.id);
  if(!current || current.disabled || current.revision!==target.revision)return;
  issuing.value=true;
  issueError.value="";
  try{
    const result=await props.client.request({method:"POST",path:"/admin/users/"+encodeURIComponent(target.id)+"/activation",schema:activationSchema}) as Activation;
    activationResult.value={...result,username:target.username};
  }catch(error){issueError.value=(error as {code?:string}).code==="approval_required"?handoff("requested"):t("identity.failed");}
  finally{issuing.value=false;}
}
const roleLabel = (role: string) => te(`adminRoles.${role}`) ? t(`adminRoles.${role}`) : role;
function actionLabel(username: string, full: string, short?: string) {
  return [short && !full.includes(short) ? short : "", full, username].filter(Boolean).join(" · ");
}

const columns = computed(() => [
  { title: t("users.colUsername"), dataIndex: "username", key: "username", width: 108 },
  { title: t("users.colDisplayName"), dataIndex: "displayName", key: "displayName", width: 114 },
  { title: t("users.colRole"), dataIndex: "role", key: "role", width: 188 },
  { title: t("users.colStatus"), key: "status", width: 86 },
  { title: t("users.colCreatedAt"), dataIndex: "createdAt", key: "createdAt", width: 160 },
  { title: t("users.colActions"), key: "actions", align: "right" as const },
]);

// Filter the complete directory, not the current page. Only typing needs a delay.
const keyword = ref("");
const roleFilter = ref<"" | "SUPERADMIN" | "USER">("");
const statusFilter = ref<"" | "active" | "disabled">("");
const ROLE_FILTERS: Array<"SUPERADMIN" | "USER"> = ["SUPERADMIN", "USER"];
const filtering = computed(() => keyword.value.trim() !== "" || roleFilter.value !== "" || statusFilter.value !== "");
const pendingSearch = ref(false);
function selectPage(offset: number) {
  pendingSearch.value = false;
  void props.users.refresh({offset, search:keyword.value.trim(), role:roleFilter.value, status:statusFilter.value});
}
onMounted(() => selectPage(0));
watch([keyword,roleFilter,statusFilter], ([text], [previous], cleanup) => {
  if (text === previous || !text.trim()) { selectPage(0); return; }
  pendingSearch.value = true;
  const timer = window.setTimeout(() => selectPage(0), 200);
  cleanup(() => window.clearTimeout(timer));
});
function clearFilters(): void {
  keyword.value = "";
  roleFilter.value = "";
  statusFilter.value = "";
}

/** 平台角色胶囊配色（纯展示；提交值与判定仍用原枚举）。 */
const ROLE_PILL: Record<string, string> = { SUPERADMIN: "pill-accent", USER: "" };

// —— 创建账号（a-modal，本地校验同注册口径）——
const createOpen = ref(false);
const createUsername = ref("");
const createPassword = ref("");
const createDisplayName = ref("");
const createError = ref("");

/** 注册用户名规则（契约 §3.1：3-32 字符 [a-zA-Z0-9_-]，LoginView 同款）。 */
const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;

const disableTarget = ref<AdminAccount | null>(null);
function confirmDisable() {
  const target = disableTarget.value;
  disableTarget.value = null;
  if (!target || target.id===props.session?.user?.id || props.users.busyId !== null) return;
  const current = props.users.items.find(item => item.id === target.id);
  if (!current || current.disabled || current.revision !== target.revision) return;
  void props.users.setDisabled(target.id, true);
}
function cancelCreate() {
  createPassword.value = "";
  createOpen.value = false;
}

function openCreate(): void {
  createUsername.value = "";
  createPassword.value = "";
  createDisplayName.value = "";
  createError.value = "";
  props.users.actionError = null; // 弹窗内错误通道复位（workspaces 先例）
  createOpen.value = true;
}

async function onCreate(): Promise<void> {
  const username = createUsername.value.trim();
  if (!USERNAME_PATTERN.test(username)) {
    createError.value = t(username ? "login.usernameInvalid" : "login.usernameRequired");
    return;
  }
  if (createPassword.value.length < 8) {
    createError.value = t("login.passwordMin");
    return;
  }
  if (!validNewPassword(createPassword.value)) { createError.value = t('login.passwordBytes'); return; }
  const display = createDisplayName.value.trim();
  if (display.length < 1 || display.length > 32) {
    createError.value = t("login.displayNameInvalid");
    return;
  }
  const ok = await props.users.create({ username, password: createPassword.value, displayName: display });
  if (ok) cancelCreate(); // store 已自动刷新清单
}

// —— 重置密码（受控 a-modal）——
const resetTarget = ref<AdminAccount | null>(null);
const resetPassword = ref("");
const resetError = ref("");

function openReset(record: AdminAccount): void {
  resetTarget.value = record;
  resetPassword.value = "";
  resetError.value = "";
  props.users.actionError = null; // 弹窗内错误通道复位
}

function cancelReset(): void {
  resetPassword.value = "";
  resetTarget.value = null;
}

async function onReset(): Promise<void> {
  if (resetTarget.value === null) return;
  if (resetPassword.value.length < 8) {
    resetError.value = t("login.passwordMin");
    return;
  }
  if (!validNewPassword(resetPassword.value)) { resetError.value = t('login.passwordBytes'); return; }
  const ok = await props.users.resetPassword(resetTarget.value.id, resetPassword.value);
  if (ok) cancelReset(); // 失败保留窗体便于重试/看到错误
}
</script>

<template>
  <PlatformDirectory v-if="client && directoryAccount" :client="client" :user="directoryAccount" @close="directoryAccount=undefined"/>
  <AccountTransition v-if="client && transitionTarget && session?.user" :client="client" :user="transitionTarget"
    :actor="session.user.id" @close="transitionTarget=undefined" @changed="users.refresh()" />
  <div class="admin-page users-view" data-testid="users-view">
    <div class="page-head">
      <div class="page-head-text">
        <h2 class="page-title">{{ t("users.title") }}</h2>
        <p class="page-sub">{{ t("users.subtitle") }}</p>
      </div>
      <div class="page-actions">
        <a-button type="primary" data-testid="users-create" @click="openCreate">
          <template #icon><PlusOutlined /></template>
          {{ t("users.create") }}
        </a-button>
      </div>
    </div>

    <!-- api 错误通道（清单/行内动作共享 store.error；弹窗内另有就近呈现） -->
    <a-alert
      v-if="users.error"
      class="page-alert"
      type="error"
      show-icon
      :message="t('users.error')"
      :description="users.error"
      data-testid="users-error"
    />

    <div class="filter-bar">
      <a-input
        v-model:value="keyword"
        :maxlength="128"
        class="filter-search"
        :placeholder="t('users.searchPlaceholder')"
        :aria-label="t('users.searchPlaceholder')"
        data-testid="users-search"
      >
        <template #prefix><SearchOutlined class="filter-icon" /></template>
      </a-input>
      <label class="filter-select">
        <span class="filter-label">{{ t("users.colRole") }}</span>
        <select v-model="roleFilter" :aria-label="t('users.colRole')" data-testid="users-role-filter">
          <option value="">{{ t("users.roleAll") }}</option>
          <option v-for="role in ROLE_FILTERS" :key="role" :value="role">{{ roleLabel(role) }}</option>
        </select>
      </label>
      <label class="filter-select">
        <span class="filter-label">{{ t("users.colStatus") }}</span>
        <select v-model="statusFilter" :aria-label="t('users.colStatus')" data-testid="users-status-filter">
          <option value="">{{ t("users.statusAll") }}</option>
          <option value="active">{{ t("users.statusActive") }}</option>
          <option value="disabled">{{ t("users.statusDisabled") }}</option>
        </select>
      </label>
      <button type="button" class="filter-clear" :disabled="!filtering" data-testid="users-filter-clear" @click="clearFilters">
        <CloseCircleOutlined />
        <span>{{ t("users.clearSearch") }}</span>
      </button>
      <nav class="filter-count num" :aria-label="t('users.title')">
        <button type="button" data-testid="users-previous" :disabled="pendingSearch || users.loading || !users.offset"
          @click="selectPage(users.offset-users.pageSize)">‹ {{t("team.previous")}}</button>
        <span role="status" data-testid="users-range">{{t("users.pageRange", {
          first: users.items.length ? users.offset+1 : 0, last: users.offset+users.items.length,
          matched:users.matched, total:users.total
        })}}</span>
        <button type="button" data-testid="users-next" :disabled="pendingSearch || users.loading || users.offset+users.pageSize>=users.matched"
          @click="selectPage(users.offset+users.pageSize)">{{t("team.next")}} ›</button>
      </nav>
    </div>

    <a-table
      :columns="columns"
      :data-source="users.items"
      row-key="id"
      :pagination="false"
      :scroll="{ x: 940 }"
      :loading="users.loading || pendingSearch"
      data-testid="users-table"
    >
      <template #emptyText>
        <div class="empty-state">
          <InboxOutlined class="empty-icon" aria-hidden="true" />
          <div class="empty-title">{{ filtering ? t("users.noResults") : t("users.empty") }}</div>
          <div class="empty-desc">{{ filtering ? t("users.noResultsHint") : t("users.emptyHint") }}</div>
          <a-button v-if="filtering" @click="clearFilters">{{ t("users.clearSearch") }}</a-button>
          <a-button v-else @click="openCreate">{{ t("users.create") }}</a-button>
        </div>
      </template>
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'username'">
          <span class="mono" :title="record.username">{{ record.username }}</span>
        </template>
        <template v-else-if="column.key === 'displayName'">
          <span class="cell-text" :title="record.displayName">{{ record.displayName }}</span>
        </template>
        <template v-else-if="column.key === 'role'">
          <span class="pill" :class="ROLE_PILL[record.role as string]">{{ roleLabel(record.role) }}</span>
        </template>
        <template v-else-if="column.key === 'status'">
          <span class="pill" :class="record.disabled ? 'pill-fail' : 'pill-pass'">
            {{ record.disabled ? t("users.statusDisabled") : t("users.statusActive") }}
          </span>
        </template>
        <template v-else-if="column.key === 'createdAt'">
          <span class="mobile-created">{{t("users.colCreatedAt")}}</span>
          <time class="mono num" :title="record.createdAt">{{ identityTime(record.createdAt,locale) }}</time>
        </template>
        <template v-else-if="column.key === 'actions'">
          <div class="row-actions account-actions">
            <a-button v-if="client && session?.user" size="small" :data-testid="'user-handoff-'+record.id"
              :title="handoff('title')" :aria-label="actionLabel(record.username,handoff('title'),t('users.quick.handoff'))"
              @click="transitionTarget={...record} as AdminAccount">{{ t("users.quick.handoff") }}</a-button>
            <a-button v-if="client" size="small" :data-testid="'user-assign-'+record.id"
              :title="t('governance.assign')" :aria-label="actionLabel(record.username,t('governance.assign'),t('users.quick.roles'))"
              @click="directoryAccount={id:record.id,username:record.username}">{{ t("users.quick.roles") }}</a-button>
            <a-button v-if="client && !record.disabled" size="small" :disabled="issuing" :data-testid="'user-activate-'+record.id"
              :title="handoff('activation')" :aria-label="actionLabel(record.username,handoff('activation'),t('users.quick.issue'))"
              @click="activationTarget={...record} as AdminAccount">{{t("users.quick.issue")}}</a-button>
            <a-button v-if="mailAvailable && !record.disabled && record.role==='USER'" size="small" :disabled="issuing"
              :data-testid="'user-mail-'+record.id" @click="delivery({...record} as AdminAccount)">{{locale.startsWith('zh')?'邮件':'Email'}}</a-button>
            <a-button
              size="small"
              :title="t('users.resetPassword')" :aria-label="actionLabel(record.username,t('users.resetPassword'),t('users.quick.reset'))"
              :loading="users.busyId === record.id"
              :data-testid="`user-reset-${record.id}`"
              @click="openReset(record as AdminAccount)"
            >
              {{ t("users.quick.reset") }}
            </a-button>
            <a-button
              v-if="!record.disabled"
              danger
              size="small"
              :loading="users.busyId === record.id"
              :data-testid="`user-disable-${record.id}`"
              :title="record.id===session?.user?.id?t('identity.self'):undefined"
              :aria-label="actionLabel(record.username,t('users.disable'))"
              :disabled="users.busyId !== null || record.id===session?.user?.id" @click="disableTarget = { ...record } as AdminAccount"
            >
              {{ t("users.disable") }}
            </a-button>
            <a-button
              v-else
              size="small"
              :loading="users.busyId === record.id"
              :data-testid="`user-enable-${record.id}`"
              :aria-label="actionLabel(record.username,t('users.enable'))"
              @click="props.users.setDisabled(record.id, false)"
            >
              {{ t("users.enable") }}
            </a-button>
          </div>
        </template>
      </template>
    </a-table>

    <p v-if="mailSent" role="status">{{locale.startsWith('zh')?'邮件已发送':'Email sent'}}</p>
    <a-modal v-if="mailTarget" open :title="mailTarget.username" :footer="null" :closable="!issuing"
      :keyboard="!issuing" :mask-closable="!issuing" @cancel="clearDelivery">
      <form style="display:grid;gap:12px" @submit.prevent="sendMail">
        <select v-if="otpAvailable" v-model="mailAction" :disabled="issuing" style="height:32px" @change="deliveryError=''">
          <option value="activation">{{locale.startsWith('zh')?'发送激活邮件':'Send activation email'}}</option>
          <option value="reset">{{handoff('mfa-reset')}}</option>
        </select>
        <label v-if="mailAction==='activation'">{{locale.startsWith('zh')?'收件邮箱（激活后用于找回密码）':'Recipient (used for recovery after activation)'}}
          <a-input v-model:value="address" type="email" required :maxlength="254" :disabled="issuing" data-testid="activation-email"/>
        </label>
        <template v-else>
          <label>{{locale.startsWith('zh')?'管理员当前密码':'Current administrator password'}}
            <a-input-password v-model:value="passwordCheck" autocomplete="current-password" required :disabled="issuing"/>
          </label>
          <label>{{locale.startsWith('zh')?'管理员动态验证码（已绑定时填写）':'Administrator code (if enabled)'}}
            <a-input v-model:value="otpCheck" :disabled="issuing" autocomplete="one-time-code" :maxlength="6" />
          </label>
        </template>
        <p v-if="deliveryError" role="alert">{{deliveryError}}</p>
        <div><a-button @click="clearDelivery" :disabled="issuing">{{t('common.cancel')}}</a-button>
          <a-button type="primary" html-type="submit" data-testid="mail-send" :loading="issuing">{{locale.startsWith('zh')?'发送':'Send'}}</a-button></div>
      </form>
    </a-modal>
    <p v-if="issueError" role="alert">{{issueError}}</p>
    <ConfirmChange v-if="activationTarget" test-id="activation-code" :action="t('identity.issue')"
      :prompt="t('identity.issueHelp',{user:activationTarget.username})" @cancel="activationTarget=null" @confirm="issue" />
    <a-modal v-if="activationResult" open :title="t('identity.code')" :footer="null" @cancel="activationResult=null">
      <p>{{activationResult.username}} · {{t("identity.expires")}} {{identityTime(activationResult.expiresAt,locale)}}</p>
      <code style="overflow-wrap:anywhere" data-testid="activation-result">{{activationResult.code}}</code>
      <p>{{t("identity.delivery")}}</p>
    </a-modal>
    <ConfirmChange v-if="disableTarget" test-id="user-disable" :action="t('users.disable')"
      :prompt="t('confirmChange.disable', { user: disableTarget.username })"
      @cancel="disableTarget = null" @confirm="confirmDisable" />
    <!-- 创建账号 -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="createOpen" :open="createOpen" :title="t('users.createTitle')" data-testid="users-create-modal" @cancel="cancelCreate">
      <div class="form-stack">
        <label class="form-field">
          <span class="form-label">{{ t("login.username") }}</span>
          <a-input
            v-model:value="createUsername"
            data-testid="users-form-username"
            :placeholder="t('login.username')"
            @press-enter="onCreate"
          />
        </label>
        <label class="form-field">
          <span class="form-label">{{ t("login.password") }}</span>
          <a-input-password autocomplete="new-password"
            v-model:value="createPassword"
            data-testid="users-form-password"
            :placeholder="t('login.password')"
            @press-enter="onCreate"
          />
        </label>
        <label class="form-field">
          <span class="form-label">{{ t("login.displayName") }}</span>
          <a-input
            v-model:value="createDisplayName"
            data-testid="users-form-display"
            :placeholder="t('login.displayName')"
            @press-enter="onCreate"
          />
        </label>
        <div v-if="createError" class="form-error" data-testid="users-form-error">{{ createError }}</div>
        <a-alert
          v-if="users.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('users.error')"
          :description="users.actionError"
          data-testid="users-form-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="users-form-cancel" @click="cancelCreate">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" :loading="users.submitting" data-testid="users-form-save" @click="onCreate">
          {{ t("users.submitCreate") }}
        </a-button>
      </template>
    </a-modal>

    <!-- 重置密码（受控） -->
    <a-modal centered :style="{maxWidth: 'calc(100vw - 24px)'}" :body-style="{maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto'}" v-if="resetTarget !== null" :open="true" :title="t('users.resetTitle', { user: resetTarget.displayName })" data-testid="users-reset-modal" @cancel="cancelReset">
      <div class="form-stack">
        <p class="reset-hint" data-testid="users-reset-hint">{{ t("users.resetHint", { user: resetTarget.username }) }}</p>
        <label class="form-field">
          <span class="form-label">{{ t("users.newPassword") }}</span>
          <a-input-password autocomplete="new-password"
            v-model:value="resetPassword"
            data-testid="users-reset-password"
            :placeholder="t('users.newPassword')"
            @press-enter="onReset"
          />
        </label>
        <div v-if="resetError" class="form-error" data-testid="users-reset-error">{{ resetError }}</div>
        <a-alert
          v-if="users.actionError"
          class="modal-api-error"
          type="error"
          show-icon
          :message="t('users.error')"
          :description="users.resetApprovalRequired?handoff('requested'):users.actionError"
          data-testid="users-reset-api-error"
        />
      </div>
      <template #footer>
        <a-button data-testid="users-reset-cancel" @click="cancelReset">{{ t("common.cancel") }}</a-button>
        <a-button
          type="primary"
          :loading="users.busyId === resetTarget.id"
          data-testid="users-reset-save"
          @click="onReset"
        >
          {{ t("users.submitReset") }}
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
  width: min(280px, 100%);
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
  min-width: 150px;
}

.filter-clear {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.filter-count {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: auto;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.users-view :deep(.ant-table-wrapper) {
  min-width: 0;
}

.users-view :deep(.ant-table-thead > tr > th) {
  white-space: nowrap;
}

.users-view :deep(.ant-table-tbody > tr > td) {
  padding: 5px 14px;
}

/* The full English role and code fit in two lines without forcing actions onto another row. */
.users-view .pill-accent {
  white-space: normal;
  max-width: 100%;
  height: auto;
  min-height: 20px;
  line-height: 1.4;
  text-align: center;
  border-radius: 8px;
}

.cell-text {
  display: block;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-actions {
  justify-content: flex-end;
  gap: 4px;
}
.users-view :deep(.account-actions button) {
  min-height: 30px;
  padding-inline: 5px;
  font-size: 12px;
}
.users-view :deep(.account-actions button:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.users-view time {
  display: block;
  line-height: 1.5;
  overflow-wrap: normal;
  word-break: normal;
}

.mobile-created { display: none; }
@media (max-width: 760px) {
  .filter-count {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2,minmax(0,1fr));
  }
  .filter-count [role="status"] { grid-area: 1 / 1 / 2 / 3; margin: 0; }
  .users-view :deep(.ant-table-content > table) { width: 100% !important; min-width: 0 !important; }
  .users-view :deep(colgroup) { display: none; }
  .users-view :deep(.ant-table-thead) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .users-view :deep(.ant-table-tbody) { display: block; }
  .users-view :deep(tr[data-row-key]) {
    display: grid;
    grid-template-columns: minmax(0,1fr) minmax(88px,36%);
    align-items: center;
    gap: 6px;
    padding-block: 12px;
    border-bottom: 1px solid var(--border);
  }
  .users-view :deep(.ant-table-tbody > tr[data-row-key] > td) { padding: 0; border: 0; min-width: 0; }
  .users-view :deep(tr[data-row-key] > td:nth-child(even)) { text-align: right; }
  .users-view :deep(tr[data-row-key] > td:nth-child(n+5)) { grid-column: 1 / -1; }
  .mobile-created { display: inline; margin-inline-end: 6px; color: var(--text-muted); }
  .users-view time { display: inline; }
  .account-actions { justify-content: flex-start; margin-top: 3px; }
  .users-view :deep(.account-actions button) { min-height: 34px; flex: 1 0 auto; }
}

.empty-icon {
  font-size: 22px;
  color: var(--text-subtle);
}

.modal-api-error {
  font-size: var(--font-size-sm);
}

.reset-hint {
  margin: 0;
  font-size: var(--font-size-md);
  color: var(--text-secondary);
}
</style>
