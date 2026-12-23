<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { Button, InputPassword } from "ant-design-vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import ConfirmChange from "../components/ConfirmChange.vue";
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
const panel=ref<"change"|"link"|"factor"|null>(null);
const password=ref("");
const current=computed(()=>devices.value.find(item=>item.current));
const pending=ref<{action:"revoke"|"all"|"provider";id:string;target:string;owner:string|undefined}|null>(null);
const deviceName=(device:string)=>t(device==="web"?"identity.browser":"identity.desktop");
const date=(value:string)=>identityTime(value,locale.value);
const label=(prefix:string,value:string)=>te(prefix+"."+value)?t(prefix+"."+value):value;
async function load() {
  if(busy.value)return;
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
function ask(action:"revoke"|"all"|"provider",device?:Devices[number]) {
  pending.value={action,id:device?.sessionId??"",target:device?deviceName(device.device)+" · "+date(device.createdAt):"",owner:props.session.token};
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
      if(!devices.value.some(item=>item.sessionId===change.id && item.active && !item.current))return;
      await props.client.request({method:"POST",path:"/auth/sessions/"+encodeURIComponent(change.id)+"/revoke"});
      busy.value=false;
      await load();
    }
  }catch{failure.value=t("identity.failed");}
  finally{busy.value=false;}
}
async function startFactor(password:string,otp?:string){
  const schema=z.object({secret:z.string().regex(/^[A-Z2-7]{32}$/)});
  return schema.parse(await props.client.request({method:"POST",path:"/auth/mfa/start",schema,
    body:{username:props.session.user?.username,password,otp}})).secret;
}
async function confirmFactor(code:string){
  await props.client.request({method:"POST",path:"/auth/mfa/confirm",body:{code}});
  close();
}
async function cancelFactor(){await props.client.request({method:"POST",path:"/auth/mfa/cancel"});}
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
        <Button v-if="current?.method!=='oidc'" :disabled="busy" @click="panel='change'">{{t("identity.change")}}</Button>
        <Button v-if="oidc && current?.method==='password' && session.role!=='SUPERADMIN'" :disabled="busy" @click="panel='link'">{{t("identity.link")}}</Button>
        <Button v-if="otpEnabled && current?.method==='password'" :disabled="busy" data-testid="factor-open" @click="panel='factor'">{{locale.startsWith('zh')?'绑定或更换验证器':'Set up or replace authenticator'}}</Button>
        <Button danger :disabled="busy" @click="ask('all')">{{t("identity.all")}}</Button>
        <Button v-if="current?.method==='oidc' && (current.providerLogout??logoutProvider)" :disabled="busy" @click="ask('provider')">{{t("identity.provider")}}</Button>
      </div>
      <FactorPanel v-if="panel==='factor'" :start="startFactor" :confirm="confirmFactor" :cancel="cancelFactor" @close="panel=null"/>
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
    <GovernanceInbox :client="client" @revoked="close" />
    <p v-if="failure" role="alert">{{failure}}</p>
    <div class="section-head">
      <h2>{{t("identity.recent")}}</h2><Button :loading="busy" @click="load">{{t("identity.refresh")}}</Button>
    </div>
    <article v-for="item in devices" :key="item.sessionId">
      <div><strong>{{deviceName(item.device)}}</strong> · {{label("identity",item.method)}}
        <b v-if="item.current">{{t("identity.current")}}</b>
        <b v-else-if="!item.active">{{t("identity.inactive")}}</b>
        <p>{{t("identity.created")}} <time :title="item.createdAt">{{date(item.createdAt)}}</time></p>
        <p>{{t("identity.last")}} <time :title="item.lastUsedAt">{{date(item.lastUsedAt)}}</time></p>
        <p v-if="item.idleMinutes">{{locale.startsWith('zh') ? '闲置上限' : 'Idle limit'}} · {{item.idleMinutes}} {{locale.startsWith('zh') ? '分钟' : 'min'}}</p>
        <p>{{t("identity.expires")}} <time :title="item.expiresAt">{{date(item.expiresAt)}}</time></p>
      </div>
      <Button v-if="item.active && !item.current" danger :disabled="busy" :data-testid="'revoke-'+item.sessionId" @click="ask('revoke',item)">{{t("identity.revoke")}}</Button>
    </article>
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
.security{display:grid;gap:14px;max-width:840px;overflow-wrap:anywhere}
.security h1,.security h2{font-weight:600;margin:0}
.security h2{font-size:17px}
.security p{margin:5px 0;line-height:1.6}
.security form{max-width:440px;margin-top:14px}
.security [role=alert]{color:var(--fail,#ab332e)}
.actions,.section-head,.security article{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.actions{margin-block:12px}
.section-head,.security article{justify-content:space-between}
.security article{border:1px solid var(--border,#d5d9e2);border-radius:10px;padding:14px 18px}
.security article p{font-size:13px}
.security b{margin-inline-start:8px;font-weight:500}
</style>
