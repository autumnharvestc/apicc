<script setup lang="ts">
import FactorPanel from "./FactorPanel.vue";
import { computed, ref, watch, onBeforeUnmount } from "vue";
import type { OnlineDevices } from "../../../shared/online/identity.js";
import { useI18n } from "vue-i18n";
import {
  Alert as AAlert,
  Button as AButton,
  Input as AInput,
  Modal as AModal,
  Select as ASelect,
  Tabs as ATabs,
  Typography as ATypography,
} from "ant-design-vue";
import { OnlineBaseUrlSchema, OnlineNewPasswordSchema } from "../../../shared/online/contract.js";
import type { createOnlineStore } from "../stores/online.js";
import { onlineSessionErrorKey } from '../i18n/index.js';
import type { createTabsStore, ProjectTab, WorkspaceRef } from "../stores/tabs.js";
import ConfirmDialog from "./ConfirmDialog.vue";

const ATabPane = ATabs.TabPane;
const ATypographyText = ATypography.Text;

/**
 * 在线登录与服务器配置对话框（M3-B 任务 2）：
 * - 服务器档案区：下拉切换既有档案（切换即经 store 触发 resume 恢复链路，裁定 A）+
 *   url/昵称输入 + 保存（新增/同 baseUrl 改昵称）/删除；持久化由 store 负责
 *   （renderer localStorage，裁定 C，与 theme/i18n 偏好同先例）。
 * - 认证区（未登录时）：登录/注册双模式 a-tabs（简报允许「tab 或链接切换」，取 tab——
 *   既有 RequestEditor/ResponseViewer 页签先例，触发钩子经 #tab slot 保留）。
 * - 已登录：当前用户 + 激活服务器 + 退出登录（登出不清档案，裁定 C）+ 工作区列表
 *   （M3-B 任务 3）：拉取「我参与的工作区」，点「打开」→ 打开在线工作区并收起对话框
 *   （计划 C 任务 2：裁定 E 互斥退役——不再先关本地工作区，本地 1 + 在线 N 并存驻留）。
 * **组件内零工厂调用**：store 实例经 props 注入（App 组合根装配）。表单校验先行
 * （url 形态按契约 OnlineBaseUrlSchema、用户名密码必填、注册密码 ≥8 对齐契约），
 * api 失败经 store.error 上屏（plan 任务 2 步骤 1⑤）；组件自身 async 动作不重抛。
 * 终审 Important 2：退出登录前过草稿确认——logout 清全部在线会话（渲染层+main 全表），
 * 指向在线工作区的签若还有编辑缓冲草稿将一次性静默丢弃；故先聚合全部在线签的草稿态
 * （tabs.projectHasDrafts），有草稿 → 确认弹窗（列出有草稿的签，复用 TopBar 退出在线
 * 确认形态）→ 确认后逐工作区 tabs.closeWorkspaceTabs（签表同步 + 逐签驱逐会话）再登出；
 * 无草稿直接登出（现状保持）。
 *
 * 表现层（front-rebuild）：目标卡片 / 账号卡片 / 工作区列表分组，表单字段标签在上，
 * 角色以胶囊展示；退出登录属危险操作，用 --fail 系。
 */
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
  apicc: import("../../../shared/types.js").ApiccApi;
  /** 签 store（终审 Important 2）：在线签草稿聚合 + 登出前逐工作区关签同步签表。 */
  tabs: ReturnType<typeof createTabsStore>;
}>();
const emit = defineEmits<{ (event: "manage-connections"): void }>();
const { t, locale } = useI18n();
const apiError = computed(() => { const key = onlineSessionErrorKey(props.online.error); return key ? t(key) : props.online.error; });

const mode = ref<"login" | "register">("login");
// 注册开关（服务端 auth/config）：关闭时隐藏注册页签（独立部署/非注册模式不显示不可用的功能）
const allowRegistration = ref(false);
const providers=ref<Array<{id:string;label:string}>>([]);
const provider=ref("default");
const enterprise=ref(false);
const enforced=ref(false);
const providerLogout=ref(false);
const waiting=ref(false);
const secretAction=ref<"change"|"activate"|null>(null);
const replacement=ref("");
const code=ref("");
const securityBusy=ref(false);
const recovery=ref(false),otpEnabled=ref(false),showFactor=ref(false),challenge=ref(false),otp=ref("");
const devices=ref<OnlineDevices|null>(null);
const deviceAction=ref<{kind:"all"|"provider"|"revoke";id?:string;label:string}|null>(null);
const resultMessage=ref("");
const time=(value:string)=>new Intl.DateTimeFormat(locale.value,{year:"numeric",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",second:"2-digit",fractionalSecondDigits:3,timeZoneName:"short",hourCycle:"h23"}).format(new Date(value));
const deviceName=(item:OnlineDevices[number])=>t(item.device==="web"?"identity.browser":"identity.desktop");
const currentDevice=computed(()=>devices.value?.find(item=>item.current));
let authConfigGeneration = 0;
watch(
  () => [props.online.dialogOpen, props.online.activeBaseUrl] as const,
  async ([open, baseUrl], _previous, onCleanup) => {
    const generation = ++authConfigGeneration;
    enterprise.value=false;
    recovery.value=otpEnabled.value=challenge.value=showFactor.value=false;
    otp.value="";
    providers.value=[];
    provider.value="default";
    enforced.value=false;
    providerLogout.value=false;
    let current = true;
    onCleanup(() => { current = false; });
    if (!open || !baseUrl || !props.online.hasActiveProfile) {
      allowRegistration.value = false;
      mode.value = "login";
      return;
    }
    allowRegistration.value = false;
    mode.value = "login";
    const isCurrent = () => current
      && generation === authConfigGeneration
      && props.online.dialogOpen
      && props.online.activeBaseUrl === baseUrl;
    try {
      const config = await props.apicc.authConfig(baseUrl);
      if (isCurrent()) {
        allowRegistration.value=config.allowRegistration;
        enterprise.value=!!config.oidcEnabled;
        recovery.value=!!config.recoveryEnabled;otpEnabled.value=!!config.otpEnabled;
        providers.value=config.oidcProviders??[];
        enforced.value=!!config.oidcRequired;
        providerLogout.value=!!config.oidcLogout;
      }
    } catch {
      if (isCurrent()) allowRegistration.value = false; // 探测失败按关闭处理
    }
  },
  { immediate: true },
);
const username = ref("");
const password = ref("");
const displayName = ref("");
const formError = ref("");
const registerOk = ref(false);
let formGeneration = 0;

// 每次打开对话框重置本地表单（store 状态保留）；目标服务器 = 当前激活档案
// （档案管理唯一入口在主页「管理连接」面板——轨三收口）。
// 已登录时顺带刷新工作区列表（打开在线工作区的入口数据）。
watch(
  () => [props.online.dialogOpen, props.online.activeBaseUrl] as const,
  ([open], previous) => {
    formGeneration++;
    cancelIdentity();
    secretAction.value=null;
    replacement.value="";
    code.value="";
    securityBusy.value=false;
    devices.value=null;
    deviceAction.value=null;
    resultMessage.value="";
    username.value = "";
    password.value = "";
    displayName.value = "";
    formError.value = "";
    registerOk.value = false;
    mode.value = "login";
    props.online.error = null;
    if (!open) {
      if (previous?.[0]) props.online.dismissAuthentication();
      return;
    }
  },
  { immediate: true, flush: "sync" },
);
// Run session reads only after store target transitions finish; the synchronous watcher clears fields only.
watch(() => [props.online.dialogOpen, props.online.loggedIn, props.online.activeBaseUrl] as const, ([open]) => {
  if (!open || !props.online.hasActiveProfile) return;
  if (props.online.loggedIn) void props.online.refreshWorkspaces();
  else if (!props.online.sessionLocked && !props.online.restoring && !props.online.resumeRetry) void props.online.resume(props.online.activeBaseUrl!);
}, { immediate: true });

/** 工作区角色 → 本地化标签；未知角色按原样保留。 */
const ROLE_KEYS: Record<string, string> = {
  OWNER: "online.roles.owner",
  ADMIN: "online.roles.admin",
  EDITOR: "online.roles.editor",
  VIEWER: "online.roles.viewer",
};
function roleText(role: string): string {
  const key = ROLE_KEYS[role];
  return key ? t(key) : role;
}

async function onLogin() {
  formError.value = "";
  registerOk.value = false;
  if (!props.online.activeBaseUrl) {
    formError.value = t("online.serverRequired");
    return;
  }
  if (!username.value.trim()) {
    formError.value = t("online.usernameRequired");
    return;
  }
  if (!password.value) {
    formError.value = t("online.passwordRequired");
    return;
  }
  const generation = formGeneration;
  if(otp.value)await props.online.login(username.value.trim(),password.value,false,undefined,otp.value);
  else await props.online.login(username.value.trim(), password.value);
  if(generation!==formGeneration)return;
  otp.value="";
  if(props.online.error?.includes("otp_required")){
    challenge.value=true;props.online.error=null;return;
  }
  if(generation===formGeneration && props.online.error?.includes("password_change_required")) {
    props.online.error=null;
    secretAction.value="change";
  }
  // 登录成功（对话框切已登录区）：清密码输入，不在表单残留凭据；失败保留便于改密重试
  if (generation === formGeneration && props.online.loggedIn) password.value = "";
}

function cancelIdentity() {
  if(!waiting.value)return;
  waiting.value=false;
  void props.apicc.onlineIdentity({action:"cancel"}).catch(()=>undefined);
}
onBeforeUnmount(cancelIdentity);
async function federate() {
  if(waiting.value || props.online.submitting)return;
  const generation=formGeneration;
  waiting.value=true;
  password.value="";
  formError.value="";
  try {
    if(providers.value.length>1)await props.online.login("","",true,provider.value);
    else await props.online.login("","",true);
    if(generation===formGeneration && !props.online.loggedIn) {
      props.online.error=null;
      if(waiting.value) formError.value=t("identity.denied");
    }
  } finally { if(generation===formGeneration)waiting.value=false; }
}
function cancelChallenge(){
  challenge.value=false;otp.value=password.value=formError.value="";props.online.error=null;
}
async function forgot(){
  const baseUrl=props.online.activeBaseUrl;
  if(!baseUrl || securityBusy.value)return;
  if(!username.value.trim()){formError.value=t("online.usernameRequired");return;}
  const generation=formGeneration;
  securityBusy.value=true;cancelChallenge();
  try{
    await props.apicc.onlineIdentity({action:"forgot",baseUrl,username:username.value.trim()});
    if(generation===formGeneration)secretAction.value="activate";
  }catch{if(generation===formGeneration)formError.value=t("identity.failed");}
  finally{if(generation===formGeneration)securityBusy.value=false;}
}
function factorOwner(){
  const baseUrl=props.online.activeBaseUrl,user=props.online.user;
  if(!baseUrl || !user)throw Error("online-session-changed");
  return {baseUrl,userId:user.id};
}
async function startFactor(password:string,otp?:string){
  const response=await props.apicc.onlineIdentity({...factorOwner(),action:"enroll",username:props.online.user!.username,password,otp});
  if(Array.isArray(response) || !response.secret)throw Error("identity-operation-failed");
  return {secret:response.secret,attemptId:response.attemptId};
}
async function pendingFactor(){
  const response=await props.apicc.onlineIdentity({...factorOwner(),action:"pending"});
  if(Array.isArray(response))throw Error("identity-operation-failed");
  return response.attemptId;
}
async function confirmFactor(code:string,attemptId:string){
  if(props.tabs.tabs.some(tab=>tab.workspaceRef.kind==="online" && props.tabs.projectHasDrafts(tab.tabId))){
    formError.value=t("identity.drafts");throw Error("drafts");
  }
  const generation=formGeneration,owner=props.online.user;
  await props.apicc.onlineIdentity({...factorOwner(),action:"confirm",code,attemptId});
  if(generation===formGeneration && props.online.user===owner)await doLogout();
}
async function cancelFactor(attemptId:string){
  if(props.online.user)await props.apicc.onlineIdentity({...factorOwner(),action:"abandon",attemptId});
}
async function updatePassword() {
  const action=secretAction.value;
  const baseUrl=props.online.activeBaseUrl;
  if(!baseUrl || !action || securityBusy.value)return;
  if(action==="change" && (!username.value.trim() || !password.value)){formError.value=t("identity.required");return;}
  if(!OnlineNewPasswordSchema.safeParse(replacement.value).success){formError.value=t("identity.passwordPolicy");return;}
  const generation=formGeneration;
  formError.value="";
  props.online.error=null;
  securityBusy.value=true;
  try {
    await props.apicc.onlineIdentity(action==="change"
      ?{action,baseUrl,username:username.value.trim(),password:password.value,newPassword:replacement.value,...(otp.value?{otp:otp.value}:{})}
      :{action,baseUrl,code:code.value.trim(),newPassword:replacement.value});
    if(generation!==formGeneration)return;
    otp.value=code.value=password.value=replacement.value="";
    secretAction.value=null;
    resultMessage.value=t("identity.updated");
  }catch{
    if(generation===formGeneration)formError.value=t(action==="change"?"identity.changeFailed":"identity.codeFailed");
  }finally{if(generation===formGeneration)securityBusy.value=false;}
}
async function deviceFailure(error:unknown,generation:number,owner:typeof props.online.user) {
  if(generation!==formGeneration || props.online.user!==owner)return;
  const message=error instanceof Error?error.message:String(error);
  if(message.includes("identity-session-expired")){
    // Keep unsaved workspace buffers available to the same account on re-authentication.
    props.online.clearLoginState();
    formError.value=t("identity.expired");
  }else if(message.includes("identity-provider-open-failed")){
    await doLogout();
    if(generation===formGeneration && !props.online.loggedIn)formError.value=t("identity.providerOpenFailed");
  }else if(!message.includes("online-session-changed"))formError.value=t("identity.failed");
}
async function loadDevices() {
  const owner=props.online.user;
  const baseUrl=props.online.activeBaseUrl,userId=props.online.user?.id;
  if(!baseUrl || !userId || securityBusy.value)return;
  const generation=formGeneration;
  formError.value="";
  securityBusy.value=true;
  try{
    const rows=await props.apicc.onlineIdentity({action:"devices",baseUrl,userId});
    if(generation===formGeneration && props.online.user===owner && Array.isArray(rows))devices.value=rows;
  }catch(error){await deviceFailure(error,generation,owner);}
  finally{if(generation===formGeneration)securityBusy.value=false;}
}
async function confirmDevice() {
  const owner=props.online.user;
  const requested=deviceAction.value;
  const baseUrl=props.online.activeBaseUrl,userId=props.online.user?.id;
  if(!baseUrl || !userId || !requested || securityBusy.value || savingOnline.value)return;
  const generation=formGeneration;
  securityBusy.value=true;
  deviceAction.value=null;
  try {
    if(requested.kind==="revoke"){
      if(!requested.id || !devices.value?.some(d=>d.sessionId===requested.id && d.active && !d.current))return;
      await props.apicc.onlineIdentity({action:"revoke",sessionId:requested.id,baseUrl,userId});
      if(generation===formGeneration){securityBusy.value=false;await loadDevices();}
    }else{
      if(props.tabs.tabs.some(tab=>tab.workspaceRef.kind==="online" && props.tabs.projectHasDrafts(tab.tabId))){
        formError.value=t("identity.drafts");return;
      }
      const kind=requested.kind;
      await props.apicc.onlineIdentity(kind==="all"?{action:"all",baseUrl,userId}:{action:"provider",baseUrl,userId});
      if(generation===formGeneration && props.online.user===owner)await doLogout();
    }
  }catch(error){await deviceFailure(error,generation,owner);}
  finally{if(generation===formGeneration)securityBusy.value=false;}
}
watch(()=>props.online.user?.id,()=>{devices.value=null;deviceAction.value=null;showFactor.value=false;challenge.value=false;otp.value='';});

async function onRegister() {
  formError.value = "";
  registerOk.value = false;
  if (!props.online.activeBaseUrl) {
    formError.value = t("online.serverRequired");
    return;
  }
  const name = username.value.trim();
  if (!name) {
    formError.value = t("online.usernameRequired");
    return;
  }
  if (!OnlineNewPasswordSchema.safeParse(password.value).success) {
    formError.value = t("online.passwordMin");
    return;
  }
  if (!displayName.value.trim()) {
    formError.value = t("online.displayNameRequired");
    return;
  }
  const generation = formGeneration;
  const ok = await props.online.register({ username: name, password: password.value, displayName: displayName.value.trim() });
  if (ok && generation === formGeneration) {
    // 注册不建立登录态（契约语义）：提示后回登录页签，用户名保留可直接登录
    registerOk.value = true;
    mode.value = "login";
  }
}

/**
 * 打开在线工作区（任务 3；计划 C 任务 2 互斥退役）：直接开在线工作区，本地工作区原样
 * 驻留（并存）；打开成功（store.activeWorkspace 命中）即收起对话框，失败错误经
 * store.error 上屏留在对话框。
 */
async function onOpenWorkspace(workspaceId: string) {
  const ws = props.online.workspaces.find((w) => w.id === workspaceId);
  if (!ws) return;
  formError.value = "";
  await props.online.openWorkspace(ws);
  if (!props.online.error && props.online.activeWorkspace?.id === ws.id) props.online.dialogOpen = false;
}

// —— 退出登录前草稿确认（终审 Important 2）——
// logout 一次清掉全部在线会话（渲染层+main 全表）：各工作区编辑缓冲草稿一次性丢弃、
// 指向在线工作区的签留在签栏呈正常态（点击才报错）。故登出前聚合在线签草稿态：
// 有草稿先确认（列出有草稿的签，TopBar 退出在线确认同形态），确认后逐工作区关签
// （closeWorkspaceTabs 逐签驱逐项目会话并同步签表）再 logout；无草稿直接登出。
const logoutConfirmOpen = ref(false);
const savingOnline = computed(() => props.tabs.tabs.some(tab => tab.workspaceRef.kind === "online" && props.tabs.projectSaving(tab.tabId)));
/** 打开确认时快照有草稿的在线签（确认期间签表变化不漂移展示）。 */
const logoutDraftTabs = ref<ProjectTab[]>([]);

/** 在线签按工作区引用去重（logout 牵连全部驻留工作区，不止有草稿的那些）。 */
function onlineWorkspaceRefs(): WorkspaceRef[] {
  const refs = new Map<string, WorkspaceRef>();
  for (const tab of props.tabs.tabs) {
    if (tab.workspaceRef.kind === "online") refs.set(JSON.stringify([tab.workspaceRef.baseUrl, tab.workspaceRef.workspaceId]), tab.workspaceRef);
  }
  return [...refs.values()];
}

function requestLogout() {
  logoutDraftTabs.value = props.tabs.tabs.filter(
    (tab) => tab.workspaceRef.kind === "online" && props.tabs.projectHasDrafts(tab.tabId),
  );
  if (logoutDraftTabs.value.length === 0) {
    void doLogout();
    return;
  }
  logoutConfirmOpen.value = true;
}

async function doLogout() {
  if (savingOnline.value) return;
  logoutConfirmOpen.value = false;
  // 逐工作区关签（签级确认不拦——登出确认已覆盖；驱逐各项目会话），再清全部在线会话
  for (const ref of onlineWorkspaceRefs()) if (await props.tabs.closeWorkspaceTabs(ref) === false) return;
  await props.online.logout();
}

function onLogoutConfirm() {
  void doLogout();
}

function onLogoutCancel() {
  logoutConfirmOpen.value = false;
}
</script>

<template>
  <a-modal
    v-if="online.dialogOpen"
    :open="online.dialogOpen"
    :title="t(online.sessionLocked ? 'online.reauthenticate' : 'online.title')"
    :z-index="online.sessionLocked ? 5000 : undefined"
    :width="520"
    data-testid="online-dialog"
    @cancel="online.dialogOpen = false"
  >
    <div class="online-body" data-testid="online-body">
      <div v-if="online.hasActiveProfile" class="target-card" data-testid="online-target">
        <span class="target-label">{{ t("online.loginTarget") }}</span>
        <strong class="target-name">{{ online.activeName }}</strong>
        <span class="target-address mono">{{ online.activeBaseUrl }}</span>
      </div>
      <p v-if="online.hasActiveProfile && online.activeBaseUrl?.startsWith('http://')" data-testid="online-http-limits" role="note">
        {{ t('onlineProjectUpdate.httpLimits') }}
      </p>
      <!-- 服务器档案区已收口至主页「管理连接」面板（轨三）：目标服务器 = 当前激活档案 -->
      <!-- 已登录：用户 + 退出登录 + 工作区列表（任务 3 打开在线工作区入口） -->
      <div v-if="online.loggedIn" class="section" data-testid="online-signed-in">
        <section class="account-card">
          <a-typography-text class="account-name" data-testid="online-user">
            {{ t("online.loggedInAs", { name: online.user?.displayName ?? "", server: online.activeName }) }}
          </a-typography-text>
          <a-button danger data-testid="online-logout" @click="requestLogout">{{ t("online.logout") }}</a-button>
        </section>
        <a-button :loading="securityBusy" data-testid="online-devices" @click="loadDevices">{{t("identity.recent")}}</a-button>
        <div v-if="devices" class="device-list">
          <section v-for="item in devices" :key="item.sessionId" class="device">
            <strong>{{deviceName(item)}} · {{t('identity.'+item.method)}}</strong>
            <span v-if="item.current">{{t("identity.current")}}</span>
            <span v-else-if="!item.active">{{t("identity.inactive")}}</span>
            <a-button v-else danger size="small" @click="deviceAction={kind:'revoke',id:item.sessionId,label:deviceName(item)+' · '+time(item.createdAt)}">{{t("identity.revoke")}}</a-button>
            <div>{{t("identity.last")}} <time :title="item.lastUsedAt">{{time(item.lastUsedAt)}}</time></div>
            <div v-if="item.idleMinutes">{{locale.startsWith('zh') ? '闲置上限' : 'Idle limit'}} · {{item.idleMinutes}} {{locale.startsWith('zh') ? '分钟' : 'min'}}</div>
        <div>{{t("identity.expires")}} <time :title="item.expiresAt">{{time(item.expiresAt)}}</time></div>
          </section>
        </div>
        <div v-if="devices" class="identity-actions">
          <a-button v-if="otpEnabled && currentDevice?.method==='password'" data-testid="factor-open" @click="showFactor=true">{{locale.startsWith('zh')?'绑定或更换验证器':'Set up or replace authenticator'}}</a-button>
          <a-button danger :disabled="securityBusy" @click="deviceAction={kind:'all',label:''}">{{t("identity.all")}}</a-button>
          <a-button v-if="currentDevice?.method==='oidc' && (currentDevice.providerLogout??providerLogout)" @click="deviceAction={kind:'provider',label:''}">{{t("identity.provider")}}</a-button>
        </div>
        <FactorPanel v-if="showFactor" :start="startFactor" :confirm="confirmFactor" :cancel="cancelFactor" :pending="pendingFactor" @close="showFactor=false"/>
        <div v-if="deviceAction">
          <p>{{t('identity.'+deviceAction.kind+'Help',{target:deviceAction.label})}}</p>
          <a-button danger :disabled="savingOnline || securityBusy" @click="confirmDevice">{{t('identity.'+deviceAction.kind)}}</a-button>
          <a-button @click="deviceAction=null">{{t('common.cancel')}}</a-button>
        </div>
        <!-- 工作区列表：刷新于对话框打开时；点「打开」→ 开在线（本地原样驻留，并存） -->
        <section class="ws-section">
          <div class="section-title">{{ t("online.wsSection") }}</div>
          <div class="ws-list" data-testid="online-ws-list">
            <div v-if="online.workspaces.length === 0" class="ws-empty">{{ t("online.wsListEmpty") }}</div>
            <div v-for="ws in online.workspaces" :key="ws.id" class="ws-row" :data-ws-id="ws.id">
              <span class="ws-name">{{ ws.name }}</span>
              <span class="pill ws-role">{{ roleText(ws.myRole) }}</span>
              <a-button
                size="small"
                class="ws-open"
                data-testid="online-ws-open"
                :disabled="online.activeWorkspace?.id === ws.id"
                @click="onOpenWorkspace(ws.id)"
              >
                {{ t("online.wsOpen") }}
              </a-button>
            </div>
          </div>
        </section>
      </div>

      <!-- 未登录：登录 / 注册双模式 -->
      <div v-else-if="online.hasActiveProfile" class="section">
        <p v-if="online.sessionLocked" role="status" data-testid="session-expired">{{ t("online.resumeOwner") }}</p>
        <div v-if="online.resumeRetry && !secretAction" role="status" class="ws-row">
          <span>{{ t("online.resumeUnavailable") }}</span>
          <a-button data-testid="online-reconnect" :loading="online.restoring" :disabled="online.submitting"
            @click="online.resume(online.activeBaseUrl!)">{{ t("online.retrySession") }}</a-button>
        </div>
        <form v-if="secretAction" class="auth-form" data-testid="online-recovery" @submit.prevent="updatePassword">
          <p>{{t(secretAction==="activate"?"identity.recoveryHelp":"identity.changeHelp")}}</p>
          <label v-if="secretAction==='activate'">{{t("identity.code")}}<a-input v-model:value="code" type="password" autocomplete="one-time-code" /></label>
          <template v-else>
            <label>{{t("online.username")}}<a-input v-model:value="username" /></label>
            <label>{{t("identity.currentPassword")}}<a-input v-model:value="password" type="password" autocomplete="current-password" /></label>
          </template>
          <label v-if="secretAction==='change' && otpEnabled">{{locale.startsWith('zh')?'动态验证码（已绑定时填写）':'Verification code (if enabled)'}}<a-input v-model:value="otp" autocomplete="one-time-code" :maxlength="6"/></label>
          <label>{{t("identity.newPassword")}}<a-input v-model:value="replacement" type="password" autocomplete="new-password" /></label>
          <a-button type="primary" html-type="submit" :loading="securityBusy">{{t(secretAction==="activate"?"identity.activate":"identity.change")}}</a-button>
          <a-button :disabled="securityBusy" @click="secretAction=null;code=password=replacement=formError=''">{{t("common.cancel")}}</a-button>
        </form>
        <a-tabs v-else v-model:active-key="mode">
          <a-tab-pane key="login">
            <template #tab><span data-testid="online-tab-login">{{ t("online.loginTab") }}</span></template>
            <div class="auth-form" data-testid="online-login-form">
              <label v-if="providers.length>1" style="display:grid;gap:4px;margin-bottom:8px">
              {{ locale.startsWith('zh')?'身份源':'Identity provider' }}
              <select v-model="provider" :disabled="waiting || online.submitting" data-testid="identity-source" style="min-width:0;height:32px;border:1px solid #c5cdd8;border-radius:6px;background:inherit;color:inherit">
                <option v-for="entry in providers" :key="entry.id" :value="entry.id">{{entry.label}}</option>
              </select>
            </label>
              <a-button v-if="enterprise" :loading="waiting" :disabled="online.submitting" data-testid="online-oidc" @click="federate">{{t("identity.login")}}</a-button>
              <a-button v-if="waiting" @click="cancelIdentity">{{t("common.cancel")}}</a-button>
              <p v-if="enforced">{{t("identity.emergency")}}</p>
              <label class="field">
                <span class="field-label">{{ t("online.username") }}</span>
                <a-input v-model:value="username" data-testid="online-username" :placeholder="t('online.username')" :aria-label="t('online.username')" />
              </label>
              <label class="field">
                <span class="field-label">{{ t("online.password") }}</span>
                <a-input
                  v-model:value="password"
                  data-testid="online-password"
                  type="password"
                  :placeholder="t('online.password')"
                  :aria-label="t('online.password')"
                />
              </label>
              <label v-if="challenge" class="field">
                <span>{{locale.startsWith('zh')?'动态验证码':'Verification code'}}</span>
                <a-input v-model:value="otp" inputmode="numeric" :maxlength="6" autocomplete="one-time-code" data-testid="online-otp"/>
              </label>
              <a-button v-if="challenge" @click="cancelChallenge">{{t("common.cancel")}}</a-button>
              <a-button
                type="primary"
                block
                :loading="online.submitting"
                data-testid="online-login-submit"
                @click="onLogin"
              >
                {{ t("online.login") }}
              </a-button>
              <div class="identity-actions">
                <a-button type="link" :disabled="online.submitting" @click="secretAction='change';formError=resultMessage=''">{{t("identity.change")}}</a-button>
                <a-button v-if="recovery" type="link" :loading="securityBusy" data-testid="online-forgot" @click="forgot">{{locale.startsWith('zh')?'忘记密码':'Forgot password'}}</a-button>
                <a-button type="link" :disabled="online.submitting" data-testid="online-recover" @click="secretAction='activate';formError=resultMessage=''">{{t("identity.recovery")}}</a-button>
              </div>
              <p v-if="resultMessage" role="status">{{resultMessage}}</p>
            </div>
          </a-tab-pane>
          <a-tab-pane v-if="allowRegistration && !online.sessionLocked" key="register">
            <template #tab><span data-testid="online-tab-register">{{ t("online.registerTab") }}</span></template>
            <div class="auth-form" data-testid="online-register-form">
              <label class="field">
                <span class="field-label">{{ t("online.username") }}</span>
                <a-input v-model:value="username" data-testid="online-reg-username" :placeholder="t('online.username')" :aria-label="t('online.username')" />
              </label>
              <label class="field">
                <span class="field-label">{{ t("online.password") }}</span>
                <a-input
                  v-model:value="password"
                  data-testid="online-reg-password"
                  type="password"
                  :placeholder="t('online.password')"
                  :aria-label="t('online.password')"
                />
              </label>
              <label class="field">
                <span class="field-label">{{ t("online.displayName") }}</span>
                <a-input
                  v-model:value="displayName"
                  data-testid="online-display-name"
                  :placeholder="t('online.displayName')"
                  :aria-label="t('online.displayName')"
                />
              </label>
              <a-button
                type="primary"
                block
                :loading="online.submitting"
                data-testid="online-register-submit"
                @click="onRegister"
              >
                {{ t("online.register") }}
              </a-button>
            </div>
          </a-tab-pane>
        </a-tabs>
        <p v-if="registerOk" class="notice notice-pass" role="status" data-testid="online-register-ok">{{ t("online.registerOk") }}</p>
      </div>
      <div v-else class="section empty-state" data-testid="online-no-target">
        <p>{{ t("online.chooseConnection") }}</p>
        <a-button type="primary" data-testid="online-manage-connections" @click="emit('manage-connections')">{{ t("home.connections") }}</a-button>
      </div>

      <!-- 错误上屏：本地表单校验（form-error）与 api 失败（store.error）分开呈现 -->
      <div v-if="formError" class="error" role="alert" data-testid="online-form-error">{{ formError }}</div>
      <a-alert
        v-if="online.error"
        class="api-error"
        type="error"
        show-icon
        :message="apiError"
        data-testid="online-error"
      />
    </div>
    <template #footer>
      <a-button v-if="online.sessionLocked" danger :disabled="online.submitting" @click="requestLogout">{{ t("online.logout") }}</a-button>
      <a-button data-testid="online-close" @click="online.dialogOpen = false">{{ t(online.sessionLocked ? "online.backHome" : "common.close") }}</a-button>
    </template>
  </a-modal>
  <!-- 退出登录草稿确认（终审 Important 2）：a-modal 传送门渲染于 body，列出有草稿的在线签 -->
  <ConfirmDialog
    :open="logoutConfirmOpen"
    :z-index="online.sessionLocked ? 5010 : undefined"
    :busy="savingOnline" :busy-message="t('localStressDraft.saving')"
      danger :confirm-text="t('online.logout')"
    :title="t('online.logout')"
    @confirm="onLogoutConfirm"
    @cancel="onLogoutCancel"
  >
    <div data-testid="online-logout-impact">
      <p>{{ t("online.logoutConfirmDesc", { count: logoutDraftTabs.length }) }}</p>
      <ul class="logout-impact-list">
        <li
          v-for="(tab, index) in logoutDraftTabs"
          :key="tab.tabId"
          :data-testid="`online-logout-tab-${index}`"
        >
          {{ tab.workspaceRef.kind === "online" ? tab.workspaceRef.name : "" }} / {{ tab.projectName }}
        </li>
      </ul>
    </div>
  </ConfirmDialog>
</template>

<style scoped>
.identity-actions{display:flex;gap:6px;flex-wrap:wrap}
.device-list{max-height:220px;overflow:auto}
.device{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-block:8px;border-bottom:1px solid var(--border)}
.device div{flex-basis:100%;font-size:12px}
.online-body { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.target-card { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.target-label { font-size: var(--font-size-xs); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.target-name { font-size: var(--font-size-lg); font-weight: 600; color: var(--text); }
.target-address { color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.section { display: flex; flex-direction: column; gap: 10px; }
.account-card { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.account-name { font-size: var(--font-size-md); color: var(--text); }
.ws-section { display: flex; flex-direction: column; gap: 6px; }
.section-title { font-size: var(--font-size-xs); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.ws-list { display: flex; flex-direction: column; gap: 4px; max-height: 200px; overflow: auto; }
.ws-empty { padding: 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-sm); text-align: center; }
.ws-row { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px; border-radius: var(--radius-sm); transition: background var(--dur-fast) var(--ease-std); }
.ws-row:hover { background: var(--hover); }
.ws-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-md); }
.ws-role { flex: none; }
.ws-open { flex: none; color: var(--accent); border-color: var(--accent-border); }
.ws-open:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); background: var(--accent-weak); }
.pill { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; line-height: 1; white-space: nowrap; }
.auth-form { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field-label { color: var(--text-secondary); font-size: var(--font-size-sm); }
.notice { margin: 0; padding: 8px 10px; border-radius: var(--radius-sm); font-size: var(--font-size-sm); line-height: 1.6; }
.notice-pass { border-left: 3px solid var(--pass); background: var(--pass-weak); color: var(--text); }
.error { padding: 8px 10px; border-left: 3px solid var(--fail); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--text); font-size: var(--font-size-sm); line-height: 1.6; }
.api-error { font-size: var(--font-size-sm); }
.empty-state { align-items: flex-start; gap: 10px; padding: 14px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); }
.empty-state p { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.6; }
/* 登出确认的受影响签清单（ConfirmDialog 默认插槽内容，形态同 TopBar 退出在线确认） */
.logout-impact-list { margin: 4px 0 0; padding-inline-start: 18px; }
</style>
