<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CloseOutlined } from "@ant-design/icons-vue";
import { Alert as AAlert, Button as AButton, Input as AInput, Modal as AModal, Tabs as ATabs } from "ant-design-vue";
import type { OnlineConnectionStatus, OnlineDevices } from "../../../shared/online/identity.js";
import { OnlineNewPasswordSchema, type OnlineAuthConfig } from "../../../shared/online/contract.js";
import type { ApiccApi } from "../../../shared/types.js";
import type { createOnlineStore } from "../stores/online.js";
import type { createTabsStore, ProjectTab, WorkspaceRef } from "../stores/tabs.js";
import { onlineSessionErrorKey } from "../i18n/index.js";
import { accountText } from "./online/accountText.js";
import ConfirmDialog from "./ConfirmDialog.vue";
import FactorPanel from "./FactorPanel.vue";

const ATabPane = ATabs.TabPane;
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
  apicc: ApiccApi;
  tabs: ReturnType<typeof createTabsStore>;
  beforeLogout?: () => Promise<boolean>;
}>();
const emit = defineEmits<{ (event:"manage-connections"):void }>();
const { t, locale } = useI18n();
const copy = computed(()=>accountText[locale.value.startsWith("zh")?"zh":"en"]);
const apiError = computed(()=>{
  const error=props.online.error ?? "";
  const key=onlineSessionErrorKey(error);
  if (key) return t(key);
  if (error.includes("remember_disabled")) return copy.value.denied;
  if (error.includes("invalid_credentials")) return copy.value.incorrect;
  if (error.includes("network_error")) return copy.value.failedNetwork;
  if (error.includes("secure-storage-unavailable")) return copy.value.storageChanged;
  if (error.includes("identity-operation-failed")) return copy.value.failed;
  return error;
});

const mode=ref<"login"|"register">("login");
const config=ref<OnlineAuthConfig>();
const status=ref<OnlineConnectionStatus>();
const loadingConfig=ref(false);
const failedConfig=ref(false);
const provider=ref("");
const providers=computed(()=>config.value?.oidcProviders ?? []);
const username=ref(""), password=ref(""), displayName=ref("");
const replacement=ref(""), code=ref(""), otp=ref("");
const remember=ref(false), challenge=ref(false), waiting=ref(false);
const formError=ref(""), resultMessage=ref(""), registerOk=ref(false);
const secretAction=ref<"change"|"activate"|null>(null);
const securityBusy=ref(false), showFactor=ref(false), closing=ref(false);
const devices=ref<OnlineDevices|null>(null), devicesUnavailable=ref(false);
const currentDevice=computed(()=>devices.value?.find(item=>item.current && item.active));
const otherDevices=computed(()=>devices.value?.filter(item=>item.active && !item.current) ?? []);
const deviceAction=ref<{kind:"all"|"provider"|"revoke"|"others"|"forget";id?:string;label:string;sessionId?:string}|null>(null);
const logoutConfirmOpen=ref(false);
const logoutDraftTabs=ref<ProjectTab[]>([]);
const canRemember=computed(()=>!!config.value?.sessionPolicy?.allowRemember && !!status.value?.secureStorage);
const rememberNote=computed(()=>{
  if (loadingConfig.value) return copy.value.checking;
  if (failedConfig.value) return copy.value.unavailable;
  if (!config.value?.sessionPolicy) return copy.value.legacy;
  if (!config.value.sessionPolicy.allowRemember) return copy.value.denied;
  if (!status.value?.secureStorage) return copy.value.unsafe;
  return remember.value ? "" : copy.value.unchecked;
});
const title=computed(()=>{
  if (props.online.loggedIn) return copy.value.account;
  const prefix=props.online.sessionLocked ? t("online.reauthenticate") : copy.value.signIn;
  return props.online.hasActiveProfile ? prefix+" "+props.online.activeName : t("online.login");
});
const signInBusy=computed(()=>props.online.submitting || waiting.value || securityBusy.value);
const time=(value:string)=>{
  if (!Number.isFinite(Date.parse(value))) return copy.value.invalidTime;
  return new Intl.DateTimeFormat(locale.value,{year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",second:"2-digit",fractionalSecondDigits:3,timeZoneName:"short",hourCycle:"h23"}).format(new Date(value));
};
function duration(minutes:number) {
  if (minutes%1440===0) return minutes/1440+" "+copy.value.days;
  if (minutes%60===0) return minutes/60+" "+copy.value.hours;
  return minutes+" "+copy.value.minutes;
}
type Device=OnlineDevices[number];
function expires(item:Device) {
  const idle=Date.parse(item.lastUsedAt)+(item.idleMinutes ?? 0)*60000;
  return item.idleMinutes && idle<Date.parse(item.expiresAt) ? new Date(idle).toISOString() : item.expiresAt;
}
const deviceName=(item:Device)=>t(item.device==="web"?"identity.browser":"identity.desktop");
const deviceLabel=(item:Device)=>deviceName(item)+" · "+item.sessionId.slice(0,8)+" · "+time(item.createdAt);
const securityMethod=(item:Device)=>item.method==="emergency" ? copy.value.emergency : t("identity."+item.method);
const actionName=(kind:NonNullable<typeof deviceAction.value>["kind"])=>kind==="others"||kind==="forget"?copy.value[kind]:t("identity."+kind);

let formGeneration=0;
let configGeneration=0;
let returnFocus:HTMLElement|null=null;
function clearSecrets() {
  password.value=otp.value=code.value=replacement.value="";
  challenge.value=false;
}
function cancelLogin() {
  if (!waiting.value && !props.online.submitting) return;
  waiting.value=false;
  void props.apicc.onlineIdentity({action:"cancel"}).catch(()=>undefined);
}
function close() { props.online.dialogOpen=false; }
function resetSecretAction(action:"change"|"activate"|null=null) {
  clearSecrets();
  secretAction.value=action;
  showFactor.value=false;
  deviceAction.value=null;
  if (action==="change" && props.online.user) username.value=props.online.user.username;
  props.online.error=null;
  formError.value=resultMessage.value="";
}

async function configure() {
  const baseUrl=props.online.activeBaseUrl;
  if (!baseUrl || !props.online.hasActiveProfile) return;
  const attempt=++configGeneration;
  const active=()=>attempt===configGeneration && props.online.dialogOpen && props.online.activeBaseUrl===baseUrl;
  loadingConfig.value=true;
  failedConfig.value=false;
  const loadStatus=async()=>{
    try { return await props.apicc.onlineConnection({action:"status",baseUrl}); }
    catch { return undefined; }
  };
  const hint=loadStatus().then(value=>{
    if (!active()) return;
    status.value=value;
    if (!props.online.loggedIn && !username.value && mode.value==="login" && !secretAction.value) username.value=value?.username ?? "";
  });
  try {
    const settings=await props.apicc.authConfig(baseUrl);
    if (!active()) return;
    config.value=settings;
    provider.value=settings.oidcProviders?.[0]?.id ?? "";
  } catch { if (active()) failedConfig.value=true; }
  finally {
    await hint;
    if (active()) {
      loadingConfig.value=false;
      remember.value=canRemember.value && status.value?.preferredRemember===true;
    }
  }
}
watch(()=>[props.online.dialogOpen,props.online.activeBaseUrl] as const,([open],previous)=>{
  formGeneration++;
  configGeneration++;
  if (previous?.[0] && !props.online.loggedIn) cancelLogin();
  clearSecrets();
  securityBusy.value=waiting.value=closing.value=loadingConfig.value=failedConfig.value=remember.value=false;
  showFactor.value=registerOk.value=logoutConfirmOpen.value=devicesUnavailable.value=false;
  devices.value=deviceAction.value=secretAction.value=null;
  config.value=status.value=undefined;
  mode.value="login";
  username.value=displayName.value=formError.value=resultMessage.value="";
  logoutDraftTabs.value=[];
  props.online.error=null;
  if (!open) {
    if (previous?.[0]) props.online.dismissAuthentication();
    const focus=returnFocus;
    returnFocus=null;
    void nextTick(()=>{if (!props.online.dialogOpen && focus?.isConnected) focus.focus({preventScroll:true});});
    return;
  }
  if (!previous?.[0]) returnFocus=document.activeElement instanceof HTMLElement ? document.activeElement : null;
}, {immediate:true,flush:"sync"});

// The initiating store already validated the selected server. Opening the
// dialog reads capabilities and hints without starting another recovery.
watch(()=>[props.online.dialogOpen,props.online.activeBaseUrl] as const,([open,baseUrl])=>{
  if (!open || !baseUrl || !props.online.hasActiveProfile) return;
  void configure();
},{immediate:true});
watch(()=>[props.online.dialogOpen,props.online.activeBaseUrl,props.online.user?.id,props.online.loggedIn] as const,
  ([open,base,id,loggedIn])=>{
    deviceAction.value=null;
    devices.value=null;
    showFactor.value=false;
    secretAction.value=null;
    clearSecrets();
    if (open && base && id && loggedIn) void loadDevices();
  },{immediate:true});
watch(mode,()=>{
  clearSecrets();
  formError.value=resultMessage.value="";
  props.online.error=null;
});
onBeforeUnmount(()=>{
  ++formGeneration;
  ++configGeneration;
  cancelLogin();
  clearSecrets();
});

async function onLogin() {
  if (signInBusy.value) return;
  formError.value=resultMessage.value="";
  registerOk.value=false;
  if (!props.online.activeBaseUrl) { formError.value=t("online.serverRequired"); return; }
  if (!username.value.trim()) { formError.value=t("online.usernameRequired"); return; }
  if (!password.value) { formError.value=t("online.passwordRequired"); return; }
  if (challenge.value && !/^\d{6}$/.test(otp.value)) { formError.value=copy.value.verify; return; }
  const stamp=formGeneration;
  await props.online.login(username.value.trim(),password.value,false,undefined,otp.value||undefined,canRemember.value && remember.value);
  if (stamp!==formGeneration) return;
  otp.value="";
  if (props.online.error?.includes("otp_required")) {
    challenge.value=true;
    props.online.error=null;
  } else if (props.online.error?.includes("password_change_required")) {
    props.online.error=null;
    secretAction.value="change";
  } else if (props.online.error?.includes("remember_disabled")) {
    remember.value=false;
  } else if (props.online.loggedIn) clearSecrets();
}
async function federate() {
  if (signInBusy.value) return;
  const stamp=formGeneration;
  waiting.value=true;
  clearSecrets();
  formError.value="";
  try {
    await props.online.login("","",true,providers.value.length>1?provider.value:undefined,undefined,canRemember.value && remember.value);
    if (stamp===formGeneration && !props.online.loggedIn) {
      props.online.error=null;
      if (waiting.value) formError.value=t("identity.denied");
    }
  } finally { if (stamp===formGeneration) waiting.value=false; }
}
async function onRegister() {
  if (signInBusy.value) return;
  formError.value="";
  registerOk.value=false;
  const name=username.value.trim();
  if (!props.online.activeBaseUrl) { formError.value=t("online.serverRequired"); return; }
  if (!name) { formError.value=t("online.usernameRequired"); return; }
  if (!OnlineNewPasswordSchema.safeParse(password.value).success) { formError.value=t("online.passwordMin"); return; }
  if (!displayName.value.trim()) { formError.value=t("online.displayNameRequired"); return; }
  const stamp=formGeneration;
  const ok=await props.online.register({username:name,password:password.value,displayName:displayName.value.trim()});
  if (ok && stamp===formGeneration) {
    clearSecrets();
    registerOk.value=true;
    mode.value="login";
  }
}
async function forgot() {
  const baseUrl=props.online.activeBaseUrl;
  if (!baseUrl || signInBusy.value) return;
  if (!username.value.trim()) { formError.value=t("online.usernameRequired"); return; }
  const stamp=formGeneration;
  securityBusy.value=true;
  resetSecretAction();
  try {
    await props.apicc.onlineIdentity({action:"forgot",baseUrl,username:username.value.trim()});
    if (stamp===formGeneration) secretAction.value="activate";
  } catch { if (stamp===formGeneration) formError.value=t("identity.failed"); }
  finally { if (stamp===formGeneration) securityBusy.value=false; }
}

function targetTabs() {
  const base=props.online.activeBaseUrl;
  const actor=props.online.user?.id ?? (base?props.online.lockedOwners[base]:undefined);
  return props.tabs.tabs.filter(tab=>{
    const target=tab.workspaceRef;
    if (target.kind!=="online" || target.baseUrl!==base) return false;
    return !!actor && target.ownerId===actor;
  });
}
const savingOnline=computed(()=>targetTabs().some(tab=>props.tabs.projectSaving(tab.tabId)));
function changedDrafts() { return targetTabs().filter(tab=>props.tabs.projectHasDrafts(tab.tabId)); }
async function approveExit() {
  if (closing.value || savingOnline.value) return false;
  const stamp=formGeneration;
  const actor=props.online.user;
  closing.value=true;
  try {
    if (props.beforeLogout) {
      const ok=await props.beforeLogout();
      return ok && stamp===formGeneration && actor===props.online.user && !savingOnline.value;
    }
    if (changedDrafts().length) { formError.value=copy.value.drafts; return false; }
    return true;
  } catch {
    if (stamp===formGeneration) formError.value=t("identity.failed");
    return false;
  } finally { if (stamp===formGeneration) closing.value=false; }
}
async function doLogout() {
  if (savingOnline.value || closing.value) return;
  const stamp=formGeneration;
  const actor=props.online.user;
  logoutConfirmOpen.value=false;
  closing.value=true;
  try {
    if (!props.beforeLogout) {
      const refs=new Map<string,WorkspaceRef>();
      for (const {workspaceRef} of targetTabs()) {
        if (workspaceRef.kind==="online") refs.set(workspaceRef.workspaceId,workspaceRef);
      }
      for (const target of refs.values()) {
        if (await props.tabs.closeWorkspaceTabs(target)===false) return;
        if (stamp!==formGeneration || actor!==props.online.user) return;
      }
    }
    await props.online.logout();
    if (stamp===formGeneration) clearSecrets();
  } finally { if (stamp===formGeneration) closing.value=false; }
}
async function requestLogout() {
  if (savingOnline.value || signInBusy.value || closing.value) return;
  if (!props.beforeLogout && changedDrafts().length) {
    logoutDraftTabs.value=changedDrafts();
    logoutConfirmOpen.value=true;
    return;
  }
  if (await approveExit()) await doLogout();
}
async function confirmLogout() {
  if (changedDrafts().some(tab=>!logoutDraftTabs.value.some(previous=>previous.tabId===tab.tabId))) {
    logoutDraftTabs.value=changedDrafts();
    return;
  }
  await doLogout();
}

function factorOwner(){
  const baseUrl=props.online.activeBaseUrl,user=props.online.user;
  if (!baseUrl || !user) throw Error("online-session-changed");
  return {baseUrl,userId:user.id};
}
async function startFactor(password:string,otp?:string) {
  const response=await props.apicc.onlineIdentity({...factorOwner(),action:"enroll",username:props.online.user!.username,password,otp});
  if (Array.isArray(response) || !response.secret) throw Error("identity-operation-failed");
  return {secret:response.secret,attemptId:response.attemptId};
}
async function pendingFactor(){
  const response=await props.apicc.onlineIdentity({...factorOwner(),action:"pending"});
  if (Array.isArray(response)) throw Error("identity-operation-failed");
  return response.attemptId;
}
async function confirmFactor(code:string,attemptId:string) {
  const stamp=formGeneration,owner=props.online.user;
  if (!await approveExit()) throw Error("online-session-changed");
  await props.apicc.onlineIdentity({...factorOwner(),action:"confirm",code,attemptId});
  if (stamp===formGeneration && props.online.user===owner) await doLogout();
}
async function cancelFactor(attemptId:string) {
  if (props.online.user) await props.apicc.onlineIdentity({...factorOwner(),action:"abandon",attemptId});
}

async function updatePassword() {
  const action=secretAction.value;
  const baseUrl=props.online.activeBaseUrl;
  if (!baseUrl || !action || securityBusy.value) return;
  if (action==="change" && (!username.value.trim() || !password.value)) { formError.value=t("identity.required"); return; }
  if (!OnlineNewPasswordSchema.safeParse(replacement.value).success) { formError.value=t("identity.passwordPolicy"); return; }
  const stamp=formGeneration,actor=props.online.user;
  formError.value="";
  props.online.error=null;
  securityBusy.value=true;
  try {
    if (actor && !await approveExit()) return;
    await props.apicc.onlineIdentity(action==="change"
      ?{action,baseUrl,username:actor?.username ?? username.value.trim(),password:password.value,newPassword:replacement.value,...(otp.value?{otp:otp.value}:{})}
      :{action,baseUrl,code:code.value.trim(),newPassword:replacement.value});
    if (stamp!==formGeneration || props.online.user!==actor) return;
    clearSecrets();
    secretAction.value=null;
    if (actor) await doLogout();
    if (stamp===formGeneration) resultMessage.value=t("identity.updated");
  } catch {
    if (stamp===formGeneration) formError.value=t(action==="change"?"identity.changeFailed":"identity.codeFailed");
  } finally { if (stamp===formGeneration) securityBusy.value=false; }
}
async function deviceFailure(error:unknown,stamp:number,owner:typeof props.online.user) {
  if (stamp!==formGeneration || props.online.user!==owner) return;
  const message=error instanceof Error?error.message:String(error);
  if (message.includes("identity-session-expired")) {
    if (owner && props.online.activeBaseUrl) props.online.expireSession({baseUrl:props.online.activeBaseUrl,userId:owner.id});
    formError.value=t("identity.expired");
  } else if (message.includes("identity-provider-open-failed")) {
    await doLogout();
    if (stamp===formGeneration && !props.online.loggedIn) formError.value=t("identity.providerOpenFailed");
  } else if (!message.includes("online-session-changed")) formError.value=t("identity.failed");
}
async function loadDevices() {
  const owner=props.online.user;
  if (!props.online.activeBaseUrl || !owner || securityBusy.value) return;
  const stamp=formGeneration;
  formError.value="";
  deviceAction.value=null;
  devicesUnavailable.value=false;
  securityBusy.value=true;
  try {
    const rows=await props.apicc.onlineIdentity({action:"devices",...factorOwner()});
    if (stamp===formGeneration && props.online.user===owner && Array.isArray(rows)) {
      devices.value=[...rows].sort((a,b)=>Number(b.current)-Number(a.current) || Number(b.active)-Number(a.active));
    }
  } catch (error) {
    if (stamp!==formGeneration || props.online.user!==owner) return;
    devices.value=null;
    if (String(error).includes("identity-session-expired")) await deviceFailure(error,stamp,owner);
    else devicesUnavailable.value=true;
  } finally { if (stamp===formGeneration) securityBusy.value=false; }
}
function selectAction(kind:NonNullable<typeof deviceAction.value>["kind"],item?:Device) {
  if (securityBusy.value || closing.value) return;
  resultMessage.value=formError.value="";
  deviceAction.value={kind,sessionId:currentDevice.value?.sessionId,id:item?.sessionId,label:item?deviceLabel(item):""};
  void nextTick(()=>document.querySelector<HTMLElement>('[data-testid="online-device-cancel"]')?.focus());
}
async function confirmDevice() {
  const actor=props.online.user,requested=deviceAction.value;
  if (!props.online.activeBaseUrl || !actor || !requested || securityBusy.value || savingOnline.value) return;
  const stamp=formGeneration;
  const {kind}=requested;
  securityBusy.value=true;
  try {
    if (!requested.sessionId || requested.sessionId!==currentDevice.value?.sessionId) { formError.value=copy.value.changed; return; }
    const owner=factorOwner();
    if (kind==="all" || kind==="provider") {
      if (!await approveExit()) return;
      await props.apicc.onlineIdentity({action:kind,...owner});
      if (stamp===formGeneration && props.online.user===actor) await doLogout();
      return;
    }
    if (kind==="revoke") {
      if (!requested.id || !otherDevices.value.some(d=>d.sessionId===requested.id)) { formError.value=copy.value.changed; return; }
      await props.apicc.onlineIdentity({action:"revoke",sessionId:requested.id,...owner});
    } else {
      if (kind==="forget") {
        const temporary=config.value?.sessionPolicy?.temporary,device=currentDevice.value;
        const now=Date.parse(device?.serverTime ?? "");
        if (temporary && device && (now>=Date.parse(device.createdAt)+temporary.maxMinutes*60000 ||
            now>=Date.parse(device.lastUsedAt)+temporary.idleMinutes*60000) && !await approveExit()) return;
      }
      await props.apicc.onlineIdentity({action:kind,...owner});
    }
    if (stamp!==formGeneration || props.online.user!==actor) return;
    if (kind==="forget") { remember.value=false; resultMessage.value=copy.value.forgotten; }
    securityBusy.value=false;
    await loadDevices();
  } catch (error) { await deviceFailure(error,stamp,actor); }
  finally {
    if (stamp===formGeneration) { deviceAction.value=null; securityBusy.value=false; }
  }
}
</script>

<template>
  <a-modal v-if="online.dialogOpen" :open="online.dialogOpen" :footer="null" :closable="false"
    :z-index="online.sessionLocked ? 5000 : undefined" :width="online.loggedIn ? 600 : 484" :centered="true"
    data-testid="online-dialog" @cancel="close">
    <template #title>
      <div class="title-bar">
        <strong>{{ title }}</strong>
        <button type="button" class="close" :aria-label="t('common.close')" data-testid="online-close" @click="close"><CloseOutlined /></button>
      </div>
    </template>
    <div class="online-body" data-testid="online-body">
      <div v-if="online.hasActiveProfile" class="target" data-testid="online-target">
        <strong v-if="online.loggedIn">{{ online.activeName }}</strong>
        <span v-else class="sr-only">{{ online.activeName }}</span>
        <span class="address">{{ online.activeBaseUrl }}</span>
      </div>
      <p v-if="online.activeBaseUrl?.startsWith('http://')" class="note" data-testid="online-http-limits">
        {{ t('onlineProjectUpdate.httpLimits') }}
      </p>

      <div v-if="!online.hasActiveProfile" class="section" data-testid="online-no-target">
        <p>{{ t("online.chooseConnection") }}</p>
        <a-button type="primary" data-testid="online-manage-connections" @click="emit('manage-connections')">{{ t("home.connections") }}</a-button>
      </div>
      <template v-else>
        <p v-if="online.sessionLocked" role="status" class="notice" data-testid="session-expired">{{ t("online.resumeOwner") }}</p>
        <div v-if="online.resumeRetry && !secretAction" role="status" class="row">
          <span>{{ t("online.resumeUnavailable") }}</span>
          <a-button data-testid="online-reconnect" :loading="online.restoring" :disabled="online.submitting"
            @click="online.resume(online.activeBaseUrl!)">{{ t("online.retrySession") }}</a-button>
        </div>

        <form v-if="secretAction" class="auth-form" data-testid="online-recovery" @submit.prevent="updatePassword">
          <strong>{{ t(secretAction==="activate"?"identity.activate":"identity.change") }}</strong>
          <p class="note">{{t(secretAction==="activate"?"identity.recoveryHelp":"identity.changeHelp")}}</p>
          <label v-if="secretAction==='activate'">{{t("identity.code")}}<a-input v-model:value="code" type="password" autocomplete="one-time-code" /></label>
          <template v-else>
            <label>{{t("online.username")}}<a-input v-model:value="username" :disabled="!!online.user" autocomplete="username" /></label>
            <label>{{t("identity.currentPassword")}}<a-input v-model:value="password" data-testid="online-current-password" type="password" autocomplete="off" /></label>
          </template>
          <label v-if="secretAction==='change' && config?.otpEnabled">{{copy.ifEnabled}}<a-input v-model:value="otp" autocomplete="one-time-code" :maxlength="6"/></label>
          <label>{{t("identity.newPassword")}}<a-input v-model:value="replacement" data-testid="online-new-password" type="password" autocomplete="new-password" /></label>
          <div class="actions end">
            <a-button :disabled="securityBusy" data-testid="online-password-cancel" @click="resetSecretAction()">{{t("common.cancel")}}</a-button>
            <a-button type="primary" html-type="submit" :loading="securityBusy">{{t(secretAction==="activate"?"identity.activate":"identity.change")}}</a-button>
          </div>
        </form>

        <div v-else-if="online.loggedIn" class="section" data-testid="online-signed-in">
          <section class="account-card">
            <div class="row">
              <div class="name" data-testid="online-user">
                <strong>{{ online.user?.displayName || online.user?.username }}</strong>
                <span v-if="online.user?.username!==online.user?.displayName">{{ online.user?.username }}</span>
                <span class="sr-only">{{ online.activeName }}</span>
              </div>
              <a-button danger :disabled="savingOnline || securityBusy || closing" data-testid="online-logout" @click="requestLogout">{{ t("online.logout") }}</a-button>
            </div>
            <template v-if="currentDevice && currentDevice.method!=='oidc'">
              <div class="actions">
                <a-button data-testid="online-change-password" :disabled="securityBusy" @click="resetSecretAction('change')">{{t("identity.change")}}</a-button>
                <a-button v-if="config?.otpEnabled && currentDevice.method==='password'" data-testid="factor-open"
                  :disabled="securityBusy" @click="showFactor=true;deviceAction=null">{{copy.setup}}</a-button>
              </div>
              <p v-if="config && !config.otpEnabled" class="note">{{copy.factorUnavailable}}</p>
            </template>
            <p v-else-if="currentDevice?.method==='oidc'" class="note">{{copy.managed}}</p>
          </section>
          <FactorPanel v-if="showFactor" :start="startFactor" :confirm="confirmFactor" :cancel="cancelFactor" :pending="pendingFactor" @close="showFactor=false"/>
          <template v-else>
            <div class="row">
              <strong>{{copy.devices}}</strong>
              <a-button size="small" :loading="securityBusy" data-testid="online-devices" @click="loadDevices">{{t("identity.refresh")}}</a-button>
            </div>
            <p v-if="devicesUnavailable" class="error" role="alert">{{copy.deviceFailed}}</p>
            <p v-else-if="devices?.length===0" class="note" role="status">{{copy.empty}}</p>
            <div v-else-if="devices" class="device-list">
              <section v-for="item in devices" :key="item.sessionId" class="device" :class="{inactive:!item.active}" data-testid="online-device">
                <div class="row">
                  <strong>{{deviceName(item)}} · {{securityMethod(item)}}</strong>
                  <span v-if="item.current" class="tag">{{t("identity.current")}}</span>
                  <span v-else-if="!item.active">{{t("identity.inactive")}}</span>
                  <a-button v-else danger size="small" :disabled="securityBusy" data-testid="online-device-revoke"
                    @click="selectAction('revoke',item)">{{t("identity.revoke")}}</a-button>
                </div>
                <p class="note" :title="item.sessionId">{{copy.deviceId}} {{item.sessionId.slice(0,8)}}
                  <template v-if="item.device==='desktop' && item.remember!==undefined"> · {{item.remember?copy.persistent:copy.temporary}}</template>
                </p>
                <dl>
                  <div><dt>{{t("identity.last")}}</dt><dd><time :datetime="item.lastUsedAt" :title="item.lastUsedAt">{{time(item.lastUsedAt)}}</time></dd></div>
                  <div v-if="item.idleMinutes"><dt>{{copy.idle}}</dt><dd>{{duration(item.idleMinutes)}}</dd></div>
                  <div v-if="item.accessExpiresAt"><dt>{{copy.access}}</dt><dd><time :datetime="item.accessExpiresAt" :title="item.accessExpiresAt">{{time(item.accessExpiresAt)}}</time></dd></div>
                  <div v-if="item.idleMinutes && item.active"><dt>{{copy.actual}}</dt><dd><time :datetime="expires(item)" :title="expires(item)">{{time(expires(item))}}</time></dd></div>
                  <div><dt>{{copy.hard}}</dt><dd><time :datetime="item.expiresAt" :title="item.expiresAt">{{time(item.expiresAt)}}</time></dd></div>
                </dl>
              </section>
            </div>
            <div v-if="currentDevice" class="actions identity-actions">
              <a-button v-if="currentDevice.remember" :disabled="securityBusy" data-testid="online-device-forget" @click="selectAction('forget')">{{copy.forget}}</a-button>
              <a-button v-if="config?.sessionPolicy" :disabled="securityBusy || otherDevices.length===0" data-testid="online-device-others" @click="selectAction('others')">{{copy.others}}</a-button>
              <a-button danger :disabled="securityBusy" data-testid="online-device-all" @click="selectAction('all')">{{t("identity.all")}}</a-button>
              <a-button v-if="currentDevice.method==='oidc' && (currentDevice.providerLogout??config?.oidcLogout)" :disabled="securityBusy"
                data-testid="online-device-provider" @click="selectAction('provider')">{{t("identity.provider")}}</a-button>
            </div>
            <section v-if="deviceAction" class="notice" role="alert">
              <p>{{deviceAction.kind==="others"?copy.othersHelp:deviceAction.kind==="forget"?copy.forgetHelp:t('identity.'+deviceAction.kind+'Help',{target:deviceAction.label})}}</p>
              <div class="actions end">
                <a-button data-testid="online-device-cancel" :disabled="securityBusy" @click="deviceAction=null">{{t('common.cancel')}}</a-button>
                <a-button danger data-testid="online-device-confirm" :disabled="savingOnline || securityBusy" @click="confirmDevice">{{actionName(deviceAction.kind)}}</a-button>
              </div>
            </section>
          </template>
        </div>

        <a-tabs v-else v-model:active-key="mode" :class="{single:!config?.allowRegistration || online.sessionLocked}">
          <a-tab-pane key="login" :disabled="signInBusy">
            <template #tab><span data-testid="online-tab-login">{{ t("online.loginTab") }}</span></template>
            <form class="auth-form" data-testid="online-login-form" autocomplete="off" @submit.prevent="onLogin">
              <label v-if="providers.length>1">{{copy.provider}}
                <select v-model="provider" :disabled="signInBusy" data-testid="identity-source">
                  <option v-for="entry in providers" :key="entry.id" :value="entry.id">{{entry.label}}</option>
                </select>
              </label>
              <a-button v-if="config?.oidcEnabled" :loading="waiting" :disabled="online.submitting" data-testid="online-oidc" @click="federate">{{t("identity.login")}}</a-button>
              <a-button v-if="waiting" @click="cancelLogin">{{t("common.cancel")}}</a-button>
              <p v-if="config?.oidcRequired" class="note">{{t("identity.emergency")}}</p>
              <label>
                <span>{{ t("online.username") }}</span>
                <a-input v-model:value="username" data-testid="online-username" :disabled="signInBusy" autocomplete="username" :aria-label="t('online.username')" />
              </label>
              <p v-if="status?.method && status.username===username" class="note">{{status.method==="oidc"?copy.lastEnterprise:copy.lastPassword}}</p>
              <label>
                <span>{{ t("online.password") }}</span>
                <a-input v-model:value="password" data-testid="online-password" type="password" autocomplete="off"
                  :disabled="signInBusy" :aria-label="t('online.password')" />
              </label>
              <label v-if="challenge">
                <span>{{copy.verify}}</span>
                <a-input v-model:value="otp" inputmode="numeric" :maxlength="6" autocomplete="one-time-code" data-testid="online-otp"/>
              </label>
              <a-button v-if="challenge" @click="resetSecretAction()">{{t("common.cancel")}}</a-button>
              <div>
                <label class="remember">
                  <input v-model="remember" type="checkbox" data-testid="online-remember" :disabled="!canRemember || signInBusy"/>
                  {{copy.remember}}
                </label>
                <p v-if="rememberNote" class="note" role="status" data-testid="online-remember-note">
                  {{rememberNote}}
                  <a-button v-if="failedConfig" type="link" size="small" :disabled="signInBusy" @click="configure">{{t("online.retrySession")}}</a-button>
                </p>
                <p v-else-if="config?.sessionPolicy" class="note" data-testid="online-remember-note">
                  {{copy.idle}} {{duration(config.sessionPolicy.remembered.idleMinutes)}} · {{copy.hard}} {{duration(config.sessionPolicy.remembered.maxMinutes)}}
                </p>
              </div>
              <a-button type="primary" block html-type="submit" :loading="online.submitting && !waiting" :disabled="waiting || online.restoring" data-testid="online-login-submit">{{ t("online.login") }}</a-button>
              <div class="actions links">
                <a-button type="link" :disabled="signInBusy" @click="resetSecretAction('change')">{{t("identity.change")}}</a-button>
                <a-button v-if="config?.recoveryEnabled" type="link" :disabled="signInBusy" data-testid="online-forgot" @click="forgot">{{copy.forgot}}</a-button>
                <a-button type="link" :disabled="signInBusy" data-testid="online-recover" @click="resetSecretAction('activate')">{{t("identity.recovery")}}</a-button>
              </div>
            </form>
          </a-tab-pane>
          <a-tab-pane v-if="config?.allowRegistration && !online.sessionLocked" key="register" :disabled="signInBusy">
            <template #tab><span data-testid="online-tab-register">{{ t("online.registerTab") }}</span></template>
            <form class="auth-form" data-testid="online-register-form" @submit.prevent="onRegister">
              <label>{{ t("online.username") }}<a-input v-model:value="username" data-testid="online-reg-username" autocomplete="username" :aria-label="t('online.username')"/></label>
              <label>{{ t("online.password") }}<a-input v-model:value="password" data-testid="online-reg-password" type="password" autocomplete="new-password" :aria-label="t('online.password')"/></label>
              <label>{{ t("online.displayName") }}<a-input v-model:value="displayName" data-testid="online-display-name" :aria-label="t('online.displayName')"/></label>
              <a-button type="primary" block html-type="submit" :loading="online.submitting" data-testid="online-register-submit">{{t("online.register")}}</a-button>
            </form>
          </a-tab-pane>
        </a-tabs>
      </template>

      <p v-if="registerOk" class="notice" role="status" data-testid="online-register-ok">{{ t("online.registerOk") }}</p>
      <p v-if="resultMessage" class="notice" role="status">{{resultMessage}}</p>
      <div v-if="formError" class="error" role="alert" data-testid="online-form-error">{{formError}}</div>
      <a-alert v-if="online.error" type="error" show-icon :message="apiError" data-testid="online-error"/>
      <div v-if="online.sessionLocked" class="actions end">
        <a-button danger :disabled="signInBusy || closing || savingOnline" data-testid="online-logout" @click="requestLogout">{{t("online.logout")}}</a-button>
        <a-button data-testid="online-back-home" @click="close">{{t("online.backHome")}}</a-button>
      </div>
    </div>
  </a-modal>
  <ConfirmDialog :open="logoutConfirmOpen" :z-index="online.sessionLocked ? 5010 : undefined"
    :busy="savingOnline" :busy-message="t('localStressDraft.saving')" danger :confirm-text="t('online.logout')"
    :title="t('online.logout')" @confirm="confirmLogout" @cancel="logoutConfirmOpen=false">
    <div data-testid="online-logout-impact">
      <p>{{ copy.impact }}</p>
      <ul>
        <li v-for="(tab,index) in logoutDraftTabs" :key="tab.tabId" :data-testid="'online-logout-tab-'+index">
          {{tab.workspaceRef.kind==="online"?tab.workspaceRef.name:""}} / {{tab.projectName}}
        </li>
      </ul>
    </div>
  </ConfirmDialog>
</template>

<style scoped>
.title-bar,.row,.actions,.name,.auth-form .remember{display:flex;align-items:center;gap:8px}
.title-bar,.row{justify-content:space-between}
.title-bar strong,.name,.target,.device{min-width:0;overflow-wrap:anywhere}
.title-bar strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.close{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:var(--radius-sm);background:transparent;cursor:pointer;color:var(--text-muted);flex:none}
.close:hover{background:var(--hover);color:var(--text)}
.close:focus-visible,.remember input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.online-body,.section,.auth-form,.account-card,.notice,.target,.auth-form label{display:flex;flex-direction:column;gap:12px;min-width:0}
.online-body{max-height:calc(100dvh - 132px);overflow:auto;overscroll-behavior:contain;padding:2px 4px 4px}
.online-body p,.device dl,.device dd{margin:0}
.target,.auth-form label{gap:4px}
.address,.note,.device dl,.name span{color:var(--text-muted);font-size:var(--font-size-sm);line-height:1.6}
.address{user-select:text}
.actions,.row,.name{flex-wrap:wrap}
.actions.end{justify-content:flex-end}
.actions.links{justify-content:space-between;gap:4px}
.actions.links :deep(button){padding-inline:2px}
.auth-form select{color:inherit;background:var(--bg);border:1px solid var(--border-strong);border-radius:var(--radius-sm);padding:6px}
.auth-form .remember{align-items:center;gap:8px;flex-direction:row;cursor:pointer;width:fit-content}
.remember input{accent-color:var(--accent);width:15px;height:15px;margin:0}
.single :deep(.ant-tabs-nav){display:none}
.account-card{padding:14px;border:1px solid var(--border);background:var(--subtle);border-radius:var(--radius-md)}
.device-list{max-height:clamp(182px,38vh,380px);overflow:auto;border:1px solid var(--border);border-radius:var(--radius-md)}
.device{padding:12px 14px}
.device+.device{border-top:1px solid var(--border)}
.device.inactive{color:var(--text-muted)}
.tag{font-size:var(--font-size-sm);padding:2px 8px;color:var(--accent);background:var(--accent-weak);border-radius:var(--radius-full)}
.device dl{display:grid;gap:6px 12px;margin-top:8px;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr))}
.device dd{color:var(--text);font-variant-numeric:tabular-nums}
.notice,.error{padding:10px 12px;border-radius:var(--radius-sm);background:var(--subtle);overflow-wrap:anywhere}
.error{border-inline-start:3px solid var(--fail);background:var(--fail-weak)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
</style>
