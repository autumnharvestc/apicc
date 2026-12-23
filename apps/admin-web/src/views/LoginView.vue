<script setup lang="ts">
import SessionNotice from '../components/SessionNotice.vue';
import PasswordForm from "../components/PasswordForm.vue";
import { rememberMemberTarget, consumeMemberTarget } from '../router/memberPublication.js';
import { identityRedirect } from "../api/identity.js";
import { validNewPassword } from '../api/password.js';
/**
 * 登录/注册视图（front-rebuild 重做表现层）：品牌头 + 登录/注册 a-tabs。
 * 本地校验先行（裁定 D：登录=必填；注册=用户名 3-32 [a-zA-Z0-9_-]、密码 ≥8、显示名称
 * 1-32 非空白——对齐契约 AdminRegisterInputSchema，client 校验为第二道防线），本地校验
 * 错误走 formError 直呈表单、不经 store.error 通道；api 失败经 session.error 上屏（a-alert）。
 * 登录成功清密码输入并回跳 redirect 原目标或 /（裁定 C）；注册成功不建立登录态（契约语义，
 * desktop 同）：提示后回登录页签，用户名保留可直接登录。组件内零工厂调用：session 经路由
 * props 注入。沿用 desktop OnlineLoginDialog 的触发钩子与 data-testid 约定。
 */
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { Alert as AAlert, Button as AButton, Card as ACard, Input as AInput, Tabs as ATabs } from "ant-design-vue";
import { ApiOutlined } from "@ant-design/icons-vue";
import type { SessionStore } from "../stores/session.js";

const ATabPane = ATabs.TabPane;

const props = defineProps<{ session: SessionStore; client: import("../api/client.js").AdminClient }>();
const { t, locale } = useI18n();
const providers=ref<Array<{id:string;label:string}>>([]);
const provider=ref("default");
const route = useRoute();
const router = useRouter();

const mode = ref<"login" | "register">("login");
// 注册开关（服务端 auth/config）：关闭时隐藏注册页签（独立部署/非注册模式不显示不可用的功能）
const allowRegistration = ref(false);
const recovery=ref(false),otpEnabled=ref(false),challenge=ref(false),otp=ref(""),requesting=ref(false);
const enterprise=ref(false);
const enforced=ref(false);
const redirecting=ref(false);
const editPassword=ref<"activate"|"change"|null>(null);
const changed=ref(false);
void fetchAllowRegistration();
async function fetchAllowRegistration() {
  try {
    const config=await props.client.authConfig();
    allowRegistration.value=config.allowRegistration;
    enterprise.value=!!config.oidcEnabled;
    providers.value=config.oidcProviders??[];
    enforced.value=!!config.oidcRequired;
    recovery.value=!!config.recoveryEnabled;
    otpEnabled.value=!!config.otpEnabled;
  } catch {
    allowRegistration.value = false; // 探测失败按关闭处理：不显示可能不可用的注册入口
  }
}
const username = ref("");
const password = ref("");
const displayName = ref("");
const formError = ref("");
const registerOk = ref(false);
if(route.query.identity==="denied" || route.query.identity==="conflict"){
  consumeMemberTarget();
  sessionStorage.removeItem("apicc.oidc.pending");
  formError.value=t(route.query.identity==="conflict"?"identity.conflict":"identity.denied");
}
const fragment=new URLSearchParams(window.location.hash.slice(1)).get("activate");
if(fragment && /^[A-Za-z0-9_-]{32,128}$/.test(fragment)){
  history.replaceState(history.state,"",window.location.pathname+window.location.search);
  editPassword.value="activate";password.value=fragment;
}
function cancelChallenge(){
  challenge.value=false;otp.value=password.value=formError.value="";props.session.error=null;
}
async function forgot(){
  if(requesting.value)return;
  if(!username.value.trim()){formError.value=t("login.usernameRequired");return;}
  requesting.value=true;cancelChallenge();
  try{
    await props.client.request({method:"POST",path:"/auth/forgot",anonymous:true,body:{username:username.value.trim()}});
    editPassword.value="activate";changed.value=false;
  }catch{formError.value=t("identity.failed");}
  finally{requesting.value=false;}
}
async function federate() {
  if(redirecting.value)return;
  redirecting.value=true;
  password.value="";
  try {
    rememberMemberTarget(redirectTarget());
    window.location.assign(await identityRedirect(props.client,"start",undefined,providers.value.length>1?provider.value:undefined)); }
  catch { consumeMemberTarget(); redirecting.value=false; formError.value=t("identity.denied"); }
}
function finishPassword() {
  password.value="";
  props.session.error=null;
  editPassword.value=null;
  changed.value=true;
}

/** 注册用户名规则（契约 §3.1：3-32 字符 [a-zA-Z0-9_-]）。 */
const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;

/** 登录成功回跳目标：仅接受站内相对路径（防开放重定向），否则回 /。 */
function redirectTarget(): string {
  const raw = route.query.redirect;
  const first = Array.isArray(raw) ? raw[0] : raw;
  return typeof first === "string" && first.startsWith("/") && !first.startsWith("//") ? first : "/";
}

async function onLogin() {
  changed.value=false;
  formError.value = "";
  registerOk.value = false;
  if (!username.value.trim()) {
    formError.value = t("login.usernameRequired");
    return;
  }
  if (!password.value) {
    formError.value = t("login.passwordRequired");
    return;
  }
  await props.session.login({ username: username.value.trim(), password: password.value,...(otp.value?{otp:otp.value}:{}) });
  otp.value="";
  if(props.session.errorCode==="otp_required"){challenge.value=true;props.session.error=null;return;}
  if(props.session.errorCode==="password_change_required") {
    props.session.error=null;
    editPassword.value="change";
    return;
  }
  if(props.session.errorCode==="auth_rate_limited") props.session.error=t("identity.throttled");
  if (props.session.isAuthenticated) {
    password.value = ""; // 登录成功清密码输入，不在表单残留凭据（desktop 同）
    consumeMemberTarget();
    await router.push(redirectTarget());
  }
}

async function onRegister() {
  formError.value = "";
  registerOk.value = false;
  const name = username.value.trim();
  if (!USERNAME_PATTERN.test(name)) {
    formError.value = t("login.usernameInvalid");
    return;
  }
  if (password.value.length < 8) {
    formError.value = t("login.passwordMin");
    return;
  }
  if (!validNewPassword(password.value)) { formError.value = t('login.passwordBytes'); return; }
  const display = displayName.value.trim();
  if (display.length < 1 || display.length > 32) {
    formError.value = t("login.displayNameInvalid");
    return;
  }
  const ok = await props.session.register({ username: name, password: password.value, displayName: display });
  if (ok) {
    // 注册不建立登录态（契约语义）：提示后回登录页签，用户名保留可直接登录（desktop 同）
    registerOk.value = true;
    mode.value = "login";
  }
}
</script>

<template>
  <div class="login-page">
    <a-card class="login-card" data-testid="login-card">
      <template #title>
        <div class="login-brand">
          <span class="login-mark" aria-hidden="true"><ApiOutlined /></span>
          <span class="login-title">{{ t("app.title") }}</span>
        </div>
      </template>
      <SessionNotice :session="session" />
      <p class="login-sub">{{ t("login.subtitle") }}</p>
      <PasswordForm v-if="editPassword" :client="client" :activation="editPassword==='activate'" :username="username"
        :old-password="password" :otp-enabled="otpEnabled" @changed="finishPassword" @cancel="editPassword=null;password=''" />
      <a-tabs v-else v-model:active-key="mode">
        <a-tab-pane key="login">
          <template #tab><span data-testid="login-tab">{{ t("login.tabLogin") }}</span></template>
          <div class="auth-form" data-testid="login-form">
            <label v-if="providers.length>1" style="display:grid;gap:4px;margin-bottom:8px">
              {{ locale.startsWith('zh')?'身份源':'Identity provider' }}
              <select v-model="provider" :disabled="redirecting" data-testid="identity-source" style="min-width:0;height:32px;border:1px solid #c5cdd8;border-radius:6px;background:inherit;color:inherit">
                <option v-for="entry in providers" :key="entry.id" :value="entry.id">{{entry.label}}</option>
              </select>
            </label>
            <a-button v-if="enterprise" block :loading="redirecting" data-testid="identity-login" @click="federate">{{t("identity.login")}}</a-button>
            <p v-if="enforced">{{t("identity.emergency")}}</p>
            <label class="auth-field">
              <span class="auth-label">{{ t("login.username") }}</span>
              <a-input
                v-model:value="username"
                data-testid="login-username"
                @press-enter="onLogin"
              />
            </label>
            <label class="auth-field">
              <span class="auth-label">{{ t("login.password") }}</span>
              <a-input
                v-model:value="password"
                data-testid="login-password"
                type="password"
                @press-enter="onLogin"
              />
            </label>
            <label v-if="challenge" class="auth-field">
              {{locale.startsWith('zh')?'动态验证码':'Verification code'}}
              <a-input v-model:value="otp" inputmode="numeric" autocomplete="one-time-code" :maxlength="6" data-testid="login-otp" @press-enter="onLogin" />
            </label>
            <a-button v-if="challenge" @click="cancelChallenge">{{t('common.cancel')}}</a-button>
            <a-button type="primary" block :loading="session.submitting" data-testid="login-submit" @click="onLogin">
              {{ t("login.submitLogin") }}
            </a-button>
            <a-button v-if="recovery" type="link" data-testid="identity-forgot" :loading="requesting" @click="forgot">{{locale.startsWith('zh')?'忘记密码':'Forgot password'}}</a-button>
            <a-button type="link" data-testid="identity-activate" @click="editPassword='activate';formError='';changed=false;password=''">{{t("identity.recovery")}}</a-button>
          </div>
        </a-tab-pane>
        <a-tab-pane v-if="allowRegistration" key="register">
          <template #tab><span data-testid="register-tab">{{ t("login.tabRegister") }}</span></template>
          <div class="auth-form" data-testid="register-form">
            <label class="auth-field">
              <span class="auth-label">{{ t("login.username") }}</span>
              <a-input v-model:value="username" data-testid="register-username" />
            </label>
            <label class="auth-field">
              <span class="auth-label">{{ t("login.displayName") }}</span>
              <a-input v-model:value="displayName" data-testid="register-display-name" />
            </label>
            <label class="auth-field">
              <span class="auth-label">{{ t("login.password") }}</span>
              <a-input
                v-model:value="password"
                data-testid="register-password"
                type="password"
                @press-enter="onRegister"
              />
            </label>
            <a-button type="primary" block :loading="session.submitting" data-testid="register-submit" @click="onRegister">
              {{ t("login.submitRegister") }}
            </a-button>
          </div>
        </a-tab-pane>
      </a-tabs>
      <div v-if="changed" class="notice" data-testid="password-result" role="status">{{t("identity.updated")}}</div>
      <div v-if="registerOk" class="notice" data-testid="register-ok">{{ t("login.registerOk") }}</div>
      <!-- 本地校验错误（表单直呈，不经 error 通道）与 api 失败（store.error）分开呈现（desktop 同） -->
      <div v-if="formError" class="form-error" data-testid="login-form-error">{{ formError }}</div>
      <a-alert
        v-if="session.error"
        class="api-error"
        type="error"
        show-icon
        :message="t('login.failed')"
        :description="session.error"
        data-testid="login-api-error"
      />
    </a-card>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  padding: 24px;
  background: linear-gradient(180deg, var(--accent-weak) 0%, var(--panel) 360px);
}

.login-card {
  width: min(400px, 100%);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-md);
}

.login-card :deep(.ant-card-head) {
  border-bottom: 0;
  padding: 24px 24px 0;
  min-height: 0;
}

.login-card :deep(.ant-card-body) {
  padding: 12px 24px 24px;
}

.login-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.login-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: var(--radius-sm);
  background: var(--accent);
  color: var(--on-accent);
  font-size: 16px;
}

.login-title {
  font-size: var(--font-size-lg);
  font-weight: 600;
}

.login-sub {
  margin: 0 0 12px;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.login-card :deep(.ant-tabs-nav::before) {
  border-bottom: 0;
}

.login-card :deep(.ant-tabs-tab) {
  padding: 6px 14px;
  border-radius: var(--radius-full);
  color: var(--text-muted);
}

.login-card :deep(.ant-tabs-tab:hover) {
  color: var(--text);
}

.login-card :deep(.ant-tabs-tab-active) {
  background: var(--accent-weak);
}

.login-card :deep(.ant-tabs-tab-active .ant-tabs-tab-btn) {
  color: var(--accent);
  font-weight: 600;
}

.login-card :deep(.ant-tabs-ink-bar) {
  display: none;
}

.login-card :deep(.ant-tabs-tab + .ant-tabs-tab) {
  margin-left: 4px;
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.auth-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.auth-label {
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--text-secondary);
}

.notice {
  margin-top: 12px;
  color: var(--pass);
  font-size: var(--font-size-sm);
}

.form-error {
  margin-top: 12px;
  color: var(--fail);
  font-size: var(--font-size-sm);
}

.api-error {
  margin-top: 12px;
  font-size: var(--font-size-sm);
}

@media (max-height: 500px) {
  .login-page {
    align-items: flex-start;
  }
}
</style>
