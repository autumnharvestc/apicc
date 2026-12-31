<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { Button, InputPassword } from "ant-design-vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import ConfirmChange from "../components/ConfirmChange.vue";
import SessionPolicyForm from "../components/SessionPolicyForm.vue";
import GovernanceInbox from "../components/GovernanceInbox.vue";
import FactorPanel from "../components/FactorPanel.vue";
import {z} from "zod";
import PasswordForm from "../components/PasswordForm.vue";
import type { SessionStore } from "../stores/session.js";
import type { AdminClient } from "../api/client.js";
import { identityRedirect, identityTime, devicesSchema, mappingsSchema, type Devices, type Mappings } from "../api/identity.js";

const props=defineProps<{client:AdminClient;session:SessionStore}>();
const {t,te,locale}=useI18n();
const router=useRouter();
const devices=ref<Devices>([]);
const mappings=ref<Mappings>([]);
const providers=ref<Array<{id:string;label:string}>>([]);
const provider=ref("default");
const oidc=ref(false);
const logoutProvider=ref(false);
const busy=ref(false);
const failure=ref("");
const otpEnabled=ref(false),otp=ref("");
const bindingSchema=z.object({
  status:z.enum(["allowed","none","privileged","required","directory","unavailable"]),
  provider:z.string(),label:z.string()
});
const binding=ref<z.infer<typeof bindingSchema>>();
const unlinkRequest=ref<{provider:string;owner:string|undefined}>();
const panel=ref<"change"|"link"|"factor"|"unlink"|null>(null);
const password=ref("");
const current=computed(()=>devices.value.find(item=>item.current));
type DeviceAction="revoke"|"all"|"others"|"provider";
const pending=ref<{action:DeviceAction;id:string;target:string;owner:string|undefined}|null>(null);
const others=computed(()=>devices.value.filter(row=>!row.current && row.active));
const deviceTag=(device:Devices[number])=>device.sessionId.replaceAll("-","").slice(0,12);
const deviceName=(device:string)=>t(device==="web"?"identity.browser":"identity.desktop");
const date=(value:string)=>identityTime(value,locale.value);
const duration=(minutes:number)=>minutes%1440===0?t("identity.days",{count:minutes/1440}):
  minutes%60===0?t("identity.hours",{count:minutes/60}):t("identity.minutes",{count:minutes});
const idleExpiry=(device:Devices[number])=>new Date(Math.min(Date.parse(device.expiresAt),
   Date.parse(device.lastUsedAt)+device.idleMinutes!*60000)).toISOString();
const label=(prefix:string,value:string)=>te(prefix+"."+value)?t(prefix+"."+value):value;
async function load() {
  if(busy.value)return;
  pending.value=null;
  busy.value=true;
  failure.value="";
  try {
    devices.value=await props.client.request({method:"GET",path:"/auth/sessions",schema:devicesSchema}) as Devices;
    const config=await props.client.authConfig();
    otpEnabled.value=!!config.otpEnabled;
    oidc.value=!!config.oidcEnabled;
    providers.value=config.oidcProviders??[];
    mappings.value=[];
    logoutProvider.value=!!config.oidcLogout;
    binding.value=undefined;
    if(oidc.value && current.value)binding.value=bindingSchema.parse(await props.client.request({
      method:"GET",path:"/auth/oidc/binding",schema:bindingSchema
    }));
    if(oidc.value && props.session.role==="SUPERADMIN")
      mappings.value=await props.client.request({method:"GET",path:"/admin/identity/mappings",query:providers.value.length>1?{provider:provider.value}:undefined,schema:mappingsSchema}) as Mappings;
  }catch{failure.value=t("identity.failed");}
  finally{busy.value=false;}
}
onMounted(load);
function close() {
  props.session.handleUnauthorized();
  void router.replace("/login");
}
function ask(action:DeviceAction,device?:Devices[number]) {
  const target=device?deviceName(device.device)+" · "+deviceTag(device)+" · "+date(device.createdAt):
    action==="others" && current.value?deviceTag(current.value):"";
  pending.value={action,id:device?.sessionId??"",target,owner:props.session.token};
}
async function confirm() {
  const change=pending.value;
  pending.value=null;
  if(!change || busy.value || change.owner!==props.session.token)return;
  busy.value=true;
  failure.value="";
  try {
    if(change.action==="provider"){
      const url=await identityRedirect(props.client,"logout");
      props.session.handleUnauthorized();
      window.location.assign(url);
    }else if(change.action==="all"){
      await props.client.request({method:"POST",path:"/auth/logout-all"});
      close();
    }else{
      if(change.action==="others"){
        if(!current.value || change.target!==deviceTag(current.value) || !others.value.length)return;
        await props.client.request({method:"POST",path:"/auth/logout-others"});
      }else{
        if(!devices.value.some(item=>item.sessionId===change.id && item.active && !item.current))return;
        await props.client.request({method:"POST",path:"/auth/sessions/"+encodeURIComponent(change.id)+"/revoke"});
      }
      busy.value=false;
      await load();
    }
  }catch{failure.value=t("identity.failed");}
  finally{busy.value=false;}
}
async function startFactor(password:string,otp?:string){
  const schema=z.object({secret:z.string().regex(/^[A-Z2-7]{32}$/),attemptId:z.string().regex(/^[a-f0-9]{64}$/)});
  return schema.parse(await props.client.request({method:"POST",path:"/auth/mfa/start",schema,
    body:{username:props.session.user?.username,password,otp}}));
}
async function pendingFactor(){
  const schema=z.object({attemptId:z.string().regex(/^(?:[a-f0-9]{64})?$/)});
  return schema.parse(await props.client.request({method:"GET",path:"/auth/mfa/pending",schema})).attemptId;
}
async function confirmFactor(code:string,attemptId:string){
  await props.client.request({method:"POST",path:"/auth/mfa/confirm",body:{code,attemptId}});
  close();
}
async function cancelFactor(attemptId:string){await props.client.request({method:"POST",path:"/auth/mfa/cancel",body:{attemptId}});}
function openIdentityPanel(next:typeof panel.value){
  password.value=otp.value="";
  unlinkRequest.value=undefined;
  panel.value=next;
}
function askUnlink(){
  if(!password.value || busy.value || binding.value?.status!=="allowed" || panel.value!=="unlink")return;
  unlinkRequest.value={provider:binding.value.provider,owner:props.session.token};
}
async function unlink(){
  const request=unlinkRequest.value;
  unlinkRequest.value=undefined;
  if(!request || busy.value || request.owner!==props.session.token || !password.value
    || panel.value!=="unlink" || binding.value?.status!=="allowed" || request.provider!==binding.value.provider)return;
  busy.value=true;failure.value="";
  const credentials={username:props.session.user?.username,password:password.value,...(otp.value?{otp:otp.value}:{})};
  password.value=otp.value="";
  try{
    await props.client.request({method:"POST",path:"/auth/oidc/unlink",body:{provider:request.provider,confirmed:true,credentials}});
    close();
  }catch{failure.value=t("identity.unlinkFailed");}
  finally{busy.value=false;}
}
async function link() {
  if(!password.value || busy.value)return;
  busy.value=true;
  try {
    const url=await identityRedirect(props.client,"link",{username:props.session.user?.username,password:password.value,...(otp.value?{otp:otp.value}:{})},providers.value.length>1?provider.value:undefined);
    window.location.assign(url);
  }catch{failure.value=t("identity.linkFailed");}
  finally{otp.value=password.value="";busy.value=false;}
}
</script>

<template>
  <section class="security" data-testid="account-security">
    <div>
      <h1>{{t("identity.title")}}</h1>
      <p>{{session.user?.displayName}} · {{session.user?.username}}</p>
      <div class="actions">
        <Button v-if="current?.method!=='oidc'" :disabled="busy" @click="openIdentityPanel('change')">{{t("identity.change")}}</Button>
        <Button v-if="oidc && binding?.status==='none' && current?.method==='password' && session.role!=='SUPERADMIN'" :disabled="busy" @click="openIdentityPanel('link')">{{t("identity.link")}}</Button>
        <Button v-if="otpEnabled && current?.method==='password'" :disabled="busy" data-testid="factor-open" @click="openIdentityPanel('factor')">{{locale.startsWith('zh')?'绑定或更换验证器':'Set up or replace authenticator'}}</Button>
        <Button danger v-if="binding?.status==='allowed'" data-testid="unlink-open" :disabled="busy" @click="openIdentityPanel('unlink')">{{t("identity.unlink")}}</Button>
        <Button danger :disabled="busy" @click="ask('all')">{{t("identity.all")}}</Button>
        <Button v-if="current?.method==='oidc' && (current.providerLogout??logoutProvider)" :disabled="busy" @click="ask('provider')">{{t("identity.provider")}}</Button>
      </div>
      <p v-if="binding && binding.status!=='none' && binding.status!=='allowed'">
        {{ t('identity.unlinkBlocked.'+binding.status) }}
      </p>
      <form v-if="panel==='unlink' && binding?.status==='allowed'" data-testid="unlink-form" @submit.prevent="askUnlink">
        <p>{{ t("identity.unlinkHelp",{provider:binding.label}) }}</p>
        <label>{{t("identity.currentPassword")}}<InputPassword v-model:value="password" autocomplete="current-password" :disabled="busy" /></label>
        <label v-if="otpEnabled">{{t("identity.unlinkCode")}}<InputPassword v-model:value="otp" :maxlength="6" autocomplete="one-time-code" :disabled="busy" /></label>
        <div class="actions">
          <Button type="primary" danger html-type="submit" :loading="busy" :disabled="!password">{{t("identity.unlink")}}</Button>
          <Button :disabled="busy" @click="openIdentityPanel(null)">{{t("common.cancel")}}</Button>
        </div>
        <ConfirmChange v-if="unlinkRequest" test-id="unlink" :action="t('identity.unlink')"
          :prompt="t('identity.unlinkConfirm',{provider:binding.label})" @confirm="unlink" @cancel="openIdentityPanel(null)" />
      </form>
      <FactorPanel v-if="panel==='factor'" :start="startFactor" :confirm="confirmFactor" :cancel="cancelFactor" :pending="pendingFactor" @close="panel=null"/>
      <PasswordForm :otp-enabled="otpEnabled" v-if="panel==='change'" :username="session.user?.username??''" :client="client" @cancel="panel=null" @changed="close" />
      <form v-if="panel==='link'" @submit.prevent="link">
        <p>{{t("identity.linkHelp")}}</p>
        <InputPassword v-if="otpEnabled" v-model:value="otp" :maxlength="6" :placeholder="locale.startsWith('zh')?'动态验证码（已绑定时填写）':'Verification code (if enabled)'" />
        <label v-if="providers.length>1" style="display:grid;gap:4px;margin-bottom:8px">
              {{ locale.startsWith('zh')?'身份源':'Identity provider' }}
              <select v-model="provider" :disabled="busy" data-testid="identity-source" style="min-width:0;height:32px;border:1px solid #c5cdd8;border-radius:6px;background:inherit;color:inherit">
                <option v-for="entry in providers" :key="entry.id" :value="entry.id">{{entry.label}}</option>
              </select>
            </label>
        <label>{{t("identity.currentPassword")}}<InputPassword v-model:value="password" autocomplete="current-password" /></label>
        <div class="actions">
          <Button type="primary" html-type="submit" :loading="busy" :disabled="!password">{{t("identity.link")}}</Button>
          <Button @click="panel=null;password=''">{{t("common.cancel")}}</Button>
        </div>
      </form>
    </div>
    <p v-if="failure" role="alert">{{failure}}</p>
    <div class="section-head">
      <h2>{{t("identity.recent")}}</h2>
      <div class="device-actions">
        <Button v-if="current && others.length" data-testid="logout-others" danger :disabled="busy" @click="ask('others')">{{t("identity.others")}}</Button>
        <Button :loading="busy" @click="load">{{t("identity.refresh")}}</Button>
      </div>
    </div>
    <p v-if="!devices.length && !busy && !failure">{{ t("identity.noDevices") }}</p>
    <div v-if="devices.length" class="device-list">
    <article v-for="item in devices" :key="item.sessionId">
      <div><strong>{{deviceName(item.device)}}</strong> · {{label("identity",item.method)}}
        <template v-if="item.device==='desktop' && item.remember!==undefined">
          · {{t(item.remember?'identity.remembered':'identity.temporary')}}
        </template>
        <b v-if="item.current">{{t("identity.current")}}</b>
        <b v-else-if="!item.active">{{t("identity.inactive")}}</b>
        <p :data-testid="'device-tag-'+item.sessionId">{{locale.startsWith('zh')?'设备编号':'Device ID'}} {{deviceTag(item)}}</p>
        <p>{{t("identity.created")}} <time :title="item.createdAt">{{date(item.createdAt)}}</time></p>
        <p>{{t("identity.last")}} <time :title="item.lastUsedAt">{{date(item.lastUsedAt)}}</time></p>
        <p v-if="item.idleMinutes">{{t("identity.idle")}} · {{duration(item.idleMinutes)}}</p>
        <p v-if="item.accessExpiresAt">{{t("identity.access")}} <time :title="item.accessExpiresAt">{{date(item.accessExpiresAt)}}</time></p>
        <p>{{t("identity.hard")}} <time :title="item.expiresAt">{{date(item.expiresAt)}}</time></p>
        <p v-if="item.active && item.idleMinutes">{{t("identity.until")}} <time :title="idleExpiry(item)">{{date(idleExpiry(item))}}</time></p>
      </div>
      <Button v-if="item.active && !item.current" danger :disabled="busy" :data-testid="'revoke-'+item.sessionId" @click="ask('revoke',item)">{{t("identity.revoke")}}</Button>
    </article>
    </div>
    <SessionPolicyForm v-if="session.role==='SUPERADMIN'" :key="session.token" :client="client" @applied="load" />
    <GovernanceInbox :client="client" @revoked="close" />
    <template v-if="oidc && session.role==='SUPERADMIN'">
      <h2>{{t("identity.mappings")}}</h2>
      <label v-if="providers.length>1" style="display:grid;gap:4px;margin-bottom:8px">
              {{ locale.startsWith('zh')?'身份源':'Identity provider' }}
              <select v-model="provider" @change="load" :disabled="busy" data-testid="identity-source" style="min-width:0;height:32px;border:1px solid #c5cdd8;border-radius:6px;background:inherit;color:inherit">
                <option v-for="entry in providers" :key="entry.id" :value="entry.id">{{entry.label}}</option>
              </select>
            </label>
      <p>{{t("identity.restrictions")}}</p>
      <article v-for="mapping in mappings" :key="mapping.workspace+'-'+mapping.group">
        <div><strong>{{mapping.group}}</strong> · {{label("adminRoles",mapping.role)}}
          <p>{{t("identity.workspace")}} {{mapping.workspace}} · {{t("identity.projects")}} {{mapping.projects.join(", ")}}</p>
          <p>{{t("identity.permissions")}} {{mapping.capabilities.map(code=>label("identity.capabilities",code.replaceAll(".","_"))).join(", ")||t("identity.none")}}</p>
        </div>
      </article>
    </template>
    <ConfirmChange v-if="pending" test-id="identity-confirm" :action="t('identity.'+pending.action)"
      :prompt="t('identity.'+pending.action+'Help',{target:pending.target})" @confirm="confirm" @cancel="pending=null" />
  </section>
</template>

<style scoped>
.security{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;max-width:900px;overflow-wrap:anywhere}
.device-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:12px;max-height:min(65vh,560px);overflow:auto}
.device-actions{display:flex;gap:10px;flex-wrap:wrap}
.security h1,.security h2{font-weight:600;margin:0}
.security h2{font-size:17px}
.security p{margin:5px 0;line-height:1.6}
.security form{max-width:440px;margin-top:14px}
.security [role=alert]{color:var(--fail,#ab332e)}
.actions,.section-head,.security article{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.actions{margin-block:12px}
.section-head,.security article{justify-content:space-between}
.security article{border:1px solid var(--border,#d5d9e2);border-radius:10px;padding:14px 18px;align-content:space-between}
.security article p{font-size:13px}
.security b{margin-inline-start:8px;font-weight:500}
</style>
