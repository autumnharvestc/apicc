
<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Input as AInput, Modal as AModal } from "ant-design-vue";
import { CloudServerOutlined, CopyOutlined, PlusOutlined, RightOutlined, UserOutlined } from "@ant-design/icons-vue";
import { OnlineBaseUrlSchema } from "../../../shared/online/contract.js";
import type { OnlineConnectionStatus } from "../../../shared/online/identity.js";
import type { createOnlineStore } from "../stores/online.js";
import { onlineSessionErrorKey } from "../i18n/index.js";
import { connectionMessages } from "../i18n/connectionMessages.js";
import ConfirmDialog from "./ConfirmDialog.vue";

const props=defineProps<{
  online:ReturnType<typeof createOnlineStore>;
  openAccount?:(baseUrl:string)=>void;
}>();
const emit=defineEmits<{browse:[baseUrl:string]}>();
const guard=inject<(url:string,reason:"remove"|"address")=>Promise<boolean>>("connectionGuard");
const {t}=useI18n();
const {t:label}=useI18n({useScope:"local",messages:connectionMessages});
const apiError=computed(()=>{
  const key=onlineSessionErrorKey(props.online.error);
  return key?t(key):props.online.error;
});
type Profile={baseUrl:string;name:string};
const panel=ref<HTMLElement>();
const localStatus=ref(new Map<string,OnlineConnectionStatus|null>());
let statusVersion=0,attempt=0,alive=true;
onBeforeUnmount(()=>{alive=false;statusVersion++;attempt++;});
watch(()=>[props.online.profiles.map(row=>row.baseUrl),props.online.activeBaseUrl,props.online.loggedIn,
  props.online.user?.id,props.online.dialogOpen],()=>{
  // Local status does not contact any server. Only an explicit entry verifies a saved grant.
  const version=++statusVersion;
  localStatus.value=new Map();
  for(const {baseUrl} of props.online.profiles){
    void (async()=>{
      let status:OnlineConnectionStatus|null=null;
      try{status=await props.online.connectionStatus(baseUrl);}catch{ /* Unknown is not a sign-out. */ }
      if(version===statusVersion)localStatus.value.set(baseUrl,status);
    })();
  }
},{immediate:true});

function identity(url:string){
  if(props.online.activeBaseUrl===url)return props.online.loggedIn?props.online.user:null;
  const status=localStatus.value.get(url);
  return status?.hasSession?status.user:null;
}
function state(url:string){
  const active=props.online.activeBaseUrl===url;
  if(props.online.lockedOwners[url])return "reconnect";
  if(active && props.online.restoring)return "checking";
  // An execution error belongs to the signed-in session. It may outlive logout.
  if(active && (props.online.resumeRetry || (props.online.loggedIn && props.online.execution?.connection==="disconnected")))return "unavailable";
  if(active && (props.online.sessionLocked || onlineSessionErrorKey(props.online.error)==="online.sessionErrors.online-not-signed-in"))return "reconnect";
  if(identity(url))return active?"connected":"signedIn";
  if(active)return "signedOut";
  const snapshot=localStatus.value.get(url);
  if(!snapshot)return "unknown";
  return snapshot.hasSession?"pending":"signedOut";
}
function statusLabel(url:string){
  const current=state(url);
  return current==="connected"?t("home.active"):current==="signedOut"?t("home.notLoggedIn"):label(current);
}
function accountName(url:string){
  const user=identity(url);
  return user && state(url)!=="reconnect" ? user.displayName || user.username : "";
}
function openAccount(url:string){
  if(props.openAccount)props.openAccount(url);
  else props.online.openConnectionAccount(url);
}

const editing=ref(false),original=ref<Profile>(),name=ref(""),address=ref("");
const failure=ref(""),duplicate=ref<Profile>(),notice=ref(""),probing=ref(false),probeResult=ref("");
const busy=ref(false);
let trigger:HTMLElement|null=null;
type Pending={action:"discard";next?:Profile|null;source?:HTMLElement}|{action:"remove"|"address";target:Profile};
const pending=ref<Pending>();
const dirty=computed(()=>name.value!==(original.value?.name??"") || address.value!==(original.value?.baseUrl??""));
const error=computed(()=>failure.value==="duplicate"?t("online.serverAlreadyExists"):failure.value?label(failure.value):"");
function clearProbe(){
  attempt++;probing.value=false;probeResult.value="";failure.value="";duplicate.value=undefined;
}
watch(address,clearProbe,{flush:"sync"});
function show(next:Profile|null,source?:HTMLElement){
  trigger=source??trigger;
  original.value=next?{...next}:undefined;
  name.value=next?.name??"";
  address.value=next?.baseUrl??"";
  clearProbe();notice.value="";editing.value=true;
  void nextTick(()=>document.querySelector<HTMLInputElement>('[data-testid="connections-name"]')?.focus());
}
function start(next:Profile|null,event:MouseEvent){
  if(busy.value || pending.value)return;
  const source=event.currentTarget as HTMLElement;
  if(editing.value && dirty.value)pending.value={action:"discard",next,source};
  else show(next,source);
}
function restoreFocus(){
  const source=trigger;
  trigger=null;
  void nextTick(()=>{
    if(source?.isConnected)source.focus({preventScroll:true});
    else panel.value?.querySelector<HTMLElement>('[data-testid="connections-add"]')?.focus();
  });
}
function close(){
  clearProbe();editing.value=false;address.value=name.value="";original.value=undefined;restoreFocus();
}
function cancel(){
  if(busy.value || pending.value)return;
  if(dirty.value)pending.value={action:"discard"};
  else close();
}
function validate(){
  const parsed=OnlineBaseUrlSchema.safeParse(address.value.trim());
  if(parsed.success)return parsed.data;
  failure.value="invalid";
}
async function test(){
  if(busy.value || probing.value)return;
  clearProbe();
  const url=validate();
  if(!url)return;
  const generation=++attempt;
  probing.value=true;
  try{
    await props.online.testConnection(url);
    if(attempt===generation)probeResult.value="testSuccess";
  }catch{
    if(attempt===generation)probeResult.value="testFailure";
  }finally{if(attempt===generation)probing.value=false;}
}
function stillPresent(row:Profile){
  return alive && props.online.profiles.some(item=>item.baseUrl===row.baseUrl && item.name===row.name);
}
async function save(confirmed=false){
  if(busy.value || pending.value)return;
  clearProbe();
  const url=validate();
  if(!url)return;
  const source=original.value;
  const match=props.online.profiles.find(row=>row.baseUrl!==source?.baseUrl && OnlineBaseUrlSchema.safeParse(row.baseUrl).data===url);
  if(match){failure.value="duplicate";duplicate.value=match;return;}
  const changed=source && OnlineBaseUrlSchema.safeParse(source.baseUrl).data!==url;
  if(changed && !guard && !confirmed){pending.value={action:"address",target:source};return;}
  busy.value=true;
  try{
    if(changed && guard && !await guard(source.baseUrl,"address"))return;
    if(!alive || !editing.value || source!==original.value)return;
    if(source){
      if(!stillPresent(source)){failure.value="failed";return;}
      const result=props.online.updateProfile(source.baseUrl,url,name.value);
      if(result!=="updated"){failure.value=result==="duplicate"?"duplicate":"invalid";return;}
    }else if(!props.online.addProfile(url,name.value)){
      failure.value="invalid";return;
    }
    close();
  }catch{failure.value="failed";}
  finally{busy.value=false;}
}
async function remove(row:Profile,event?:MouseEvent){
  if(busy.value || pending.value)return;
  if(event)trigger=event.currentTarget as HTMLElement;
  if(!guard && event){pending.value={action:"remove",target:{...row}};return;}
  busy.value=true;
  try{
    if(guard && !await guard(row.baseUrl,"remove"))return;
    if(stillPresent(row))props.online.removeProfile(row.baseUrl,!!guard);
  }catch{notice.value="failed";}
  finally{busy.value=false;restoreFocus();}
}
function confirm(){
  const choice=pending.value;
  pending.value=undefined;
  if(!choice)return;
  if(choice.action==="discard"){
    if(choice.next===undefined)close();
    else show(choice.next,choice.source);
  }else if(choice.action==="remove")void remove(choice.target);
  else void save(true);
}
function decline(){
  if(pending.value?.action==="remove")restoreFocus();
  pending.value=undefined;
}
async function copy(url:string,event:MouseEvent){
  const field=(event.currentTarget as HTMLElement).previousElementSibling;
  try{await navigator.clipboard.writeText(url);notice.value="copied";}
  catch{
    if(!field?.isConnected)return;
    const range=document.createRange();
    range.selectNodeContents(field);
    const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);notice.value="select";
  }
}
</script>

<template>
  <div ref="panel" class="conn-panel" data-testid="connections-panel">
    <div class="panel-head">
      <h2>{{t("home.connectionsTitle")}} <span class="panel-count">{{online.profiles.length}}</span></h2>
      <a-button type="primary" :disabled="busy" data-testid="connections-add" @click="start(null,$event)">
        <PlusOutlined /> {{t("home.connectionAdd")}}
      </a-button>
    </div>
    <div v-if="!online.profiles.length" class="conn-empty" data-testid="connections-empty">
      <CloudServerOutlined aria-hidden="true"/>
      <p>{{t("home.connectionEmpty")}}</p>
      <a-button type="primary" data-testid="connections-empty-add" @click="start(null,$event)">{{t("home.connectionAdd")}}</a-button>
    </div>
    <ul v-else class="conn-list">
      <li v-for="profile in online.profiles" :key="profile.baseUrl" class="conn-row" :data-testid="'connection-'+profile.baseUrl">
        <div class="conn-info">
          <button type="button" class="conn-primary" :disabled="busy" :aria-label="label('browse',{name:profile.name||profile.baseUrl})"
            data-testid="connection-browse" @click="emit('browse',profile.baseUrl)">
            <span class="avatar" aria-hidden="true"><CloudServerOutlined/></span>
            <strong :title="profile.name || profile.baseUrl">{{profile.name || profile.baseUrl}}</strong>
            <span class="conn-status" :data-state="state(profile.baseUrl)">{{statusLabel(profile.baseUrl)}}</span>
            <RightOutlined class="chevron" aria-hidden="true"/>
          </button>
          <div class="conn-address">
            <span class="conn-url" tabindex="0" :title="profile.baseUrl">{{profile.baseUrl}}</span>
            <button type="button" class="copy" :aria-label="label('copy')" :title="label('copy')" data-testid="connection-copy"
              @click="copy(profile.baseUrl,$event)"><CopyOutlined/></button>
          </div>
        </div>
        <div class="conn-actions">
          <button type="button" class="conn-login" :disabled="busy" data-testid="connection-login"
            :aria-label="accountName(profile.baseUrl)?label('account',{name:accountName(profile.baseUrl)}):label('login')"
            @click="openAccount(profile.baseUrl)">
            <template v-if="accountName(profile.baseUrl)"><UserOutlined/><span data-testid="connection-logged-in">{{accountName(profile.baseUrl)}}</span></template>
            <template v-else>{{label("login")}}</template>
          </button>
          <i aria-hidden="true"/>
          <button type="button" data-testid="connection-edit" :disabled="busy" @click="start(profile,$event)">{{t("common.edit")}}</button>
          <button type="button" data-testid="connection-delete" class="remove" :disabled="busy" @click="remove(profile,$event)">{{label("remove")}}</button>
        </div>
      </li>
    </ul>
    <div v-if="notice" role="status" class="notice">{{label(notice)}}</div>
    <a-alert v-if="apiError" type="error" show-icon data-testid="connections-error" :message="apiError"/>
    <a-modal v-if="editing" open :title="original?t('home.connectionEdit'):t('home.connectionAdd')" :footer="null"
      :closable="!busy" :mask-closable="!busy" :keyboard="!busy && !pending" :width="480" @cancel="cancel">
      <form class="conn-form" data-testid="connections-form" @submit.prevent="save()">
        <label>{{label("name")}}
          <a-input v-model:value="name" data-testid="connections-name" :disabled="busy" :placeholder="t('online.serverNamePlaceholder')"/>
        </label>
        <label>{{label("address")}}
          <a-input v-model:value="address" data-testid="connections-url" :disabled="busy" :placeholder="t('online.serverUrlPlaceholder')"/>
        </label>
        <div v-if="error" role="alert" class="error" data-testid="connections-form-error">
          {{error}}
          <a-button v-if="duplicate" type="link" data-testid="connections-duplicate" @click="pending={action:'discard',next:duplicate}">
            {{label("editExisting")}}
          </a-button>
        </div>
        <p v-if="probeResult" role="status" data-testid="connections-test-result" :class="{error:probeResult==='testFailure'}">{{label(probeResult)}}</p>
        <div class="form-actions">
          <a-button data-testid="connections-test" :loading="probing" :disabled="busy" @click="test">
            {{label(probing?"testing":"test")}}
          </a-button>
          <a-button data-testid="connections-cancel" :disabled="busy" @click="cancel">{{t("common.cancel")}}</a-button>
          <a-button type="primary" html-type="submit" data-testid="connections-save" :loading="busy">{{label("save")}}</a-button>
        </div>
      </form>
    </a-modal>
    <ConfirmDialog v-if="pending" open danger
      :title="label(pending.action==='discard'?'discard':pending.action==='remove'?'removeTitle':'changeTitle')"
      :confirm-text="label(pending.action==='discard'?'discard':pending.action==='remove'?'remove':'changeTitle')"
      @confirm="confirm" @cancel="decline">
      <p v-if="pending.action==='discard'">{{label("discardHelp")}}</p>
      <template v-else>
        <p>{{label(pending.action==="remove"?"removeHelp":"changeHelp",{name:pending.target.name||pending.target.baseUrl})}}</p>
        <p class="target">{{pending.target.baseUrl}}</p>
      </template>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.conn-panel{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;container-type:inline-size;min-width:0}
.panel-head,.panel-head h2,.conn-primary,.conn-actions,.conn-address,.form-actions,.conn-login{display:flex;align-items:center}
.panel-head{justify-content:space-between;gap:12px;flex-wrap:wrap}
.panel-head h2{gap:8px;margin:0;font-size:18px;font-weight:600}
.panel-count{font-size:11px;line-height:16px;border-radius:10px;padding-inline:7px;font-weight:400;background:var(--bg);border:1px solid var(--border);color:var(--text-muted)}
.conn-list{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;list-style:none;padding:0;margin:0}
.conn-row{position:relative;display:flex;align-items:center;gap:16px;min-height:71px;padding:11px 14px 10px 17px;border-radius:11px;border:1px solid var(--border);background:var(--bg);box-shadow:var(--shadow-xs)}
.conn-row:hover,.conn-row:focus-within{border-color:var(--accent-border)}
.conn-info{flex:1;min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
.conn-row button{background:none;border:0;cursor:pointer;font:inherit;color:inherit;padding:0}
.conn-row button:disabled{cursor:default;opacity:.6}
.conn-row button:focus-visible,.conn-url:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.conn-primary{text-align:start;gap:10px;min-width:0;min-height:22px}
.conn-primary::after{content:"";position:absolute;inset:0;border-radius:11px}
.conn-primary strong{font-size:14px;font-weight:600;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.conn-primary:focus-visible strong{white-space:normal;overflow-wrap:anywhere}
.avatar{width:39px;height:39px;margin:-9px 4px -28px 0;display:grid;place-items:center;flex:none;font-size:18px;border-radius:10px;color:var(--accent);background:var(--accent-weak,var(--subtle))}
.chevron{color:var(--text-muted);font-size:10px}
.conn-status{font-size:11px;line-height:17px;padding:0 6px;border:1px solid var(--border);border-radius:6px;color:var(--text-muted);background:var(--subtle);white-space:nowrap}
.conn-status:is([data-state=connected],[data-state=signedIn]){color:var(--pass);background:var(--pass-weak);border-color:var(--pass-border)}
.conn-status:is([data-state=unavailable],[data-state=reconnect]),.conn-row .remove:hover,.error{color:var(--fail)}
.conn-address{min-width:0;gap:6px;margin-inline-start:53px}
.conn-url{position:relative;max-width:100%;min-width:0;font:11px/17px var(--mono,monospace);color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;user-select:text;cursor:text}
.conn-url:focus{white-space:normal;overflow-wrap:anywhere}
.conn-row .copy{position:relative;display:grid;place-items:center;width:20px;height:20px;flex:none;color:var(--text-subtle);font-size:12px}
.conn-actions{flex-wrap:wrap;gap:6px;max-width:49%}
.conn-actions button{position:relative;padding:6px 9px;border-radius:5px;min-width:0;font-size:13px;word-break:break-word}
.conn-actions i{width:1px;height:15px;background:var(--divider);margin-inline:5px}
.conn-row .conn-login{gap:5px;color:var(--accent);max-width:min(185px,100%);overflow-wrap:anywhere}
.conn-actions button:hover,.conn-row .copy:hover{background:var(--subtle);color:var(--accent)}
.conn-actions .remove:hover{color:var(--fail);background:var(--fail-weak,var(--subtle))}
.conn-empty{padding:50px 12px;border:1px dashed var(--border);color:var(--text-muted);text-align:center;border-radius:10px}
.conn-form{display:grid;gap:16px;padding-top:8px}
.conn-form label{display:grid;gap:6px}
.form-actions{gap:10px;flex-wrap:wrap}
.form-actions>:first-child{margin-inline-end:auto}
.notice,.conn-form p{font-size:13px;margin:0}
.target{overflow-wrap:anywhere;font-family:monospace}
@container (max-width:575px){
 .conn-row{flex-direction:column;align-items:stretch;gap:8px;padding:11px}
 .conn-actions{max-width:100%;justify-content:flex-end}
}
</style>
