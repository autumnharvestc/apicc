<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiRequest, ParameterBinding } from "@apicc/core";
import ParameterBatchEditor from "./ParameterBatchEditor.vue";
import { applyParameterBatch, type ParameterBatch } from "../lib/parameterBatch.js";
import { sameDiskValue } from "../stores/diskDrafts.js";
const props=defineProps<{request:ApiRequest;original?:ApiRequest;disabled:boolean}>();
const {t}=useI18n();
const fields={path:"pathParams", query:"query",header:"headers",cookie:"cookies"} as const;
type Location=keyof typeof fields;
const tabs=[...Object.keys(fields) as Location[],"auth","body"] as const;
const tab=ref<typeof tabs[number]>("query");
const location=computed(()=>tab.value==="auth"||tab.value==="body"?undefined:tab.value);
const list=computed(()=>location.value ? props.request[fields[location.value]]:[]);
const key=(name:typeof tabs[number])=> name==="auth"||name==="body"?name:fields[name];
function changed(name:typeof tabs[number]){
  const k=key(name);
  return !sameDiskValue(Reflect.get(props.request,k),props.original && Reflect.get(props.original,k));
}
function add() {
  const row:ParameterBinding={kind:"inline",id:crypto.randomUUID(),name:"",value:"",description:"",schema:{kind:"scalar",type:"string"},enabled:true,required:false};
  if (!props.disabled) list.value.push(row);
}
function apply(batch:ParameterBatch) {
  if (props.disabled || !location.value || list.value!==batch.source) return;
  props.request[fields[location.value]]=applyParameterBatch(batch,(item,v)=>{item.value=v});
}
const auth=computed(()=>props.request.auth);
const secret=computed(()=>auth.value.kind==="basic"?auth.value.password:auth.value.kind==="apikey"?auth.value.value:auth.value.kind==="bearer"?auth.value.token:undefined);
function setAuth(kind:string){
  if(props.disabled || kind===auth.value.kind) return;
  const ref={id:crypto.randomUUID(),policy:"test-auto"};
  if(kind==="none")props.request.auth={kind};
  if(kind==="bearer")props.request.auth={kind,token:ref};
  if(kind==="basic")props.request.auth={kind,username:"",password:ref};
  if(kind==="apikey")props.request.auth={kind,name:"",placement:"header",value:ref};
}
function setBody(kind:string){
  const request=props.request;
  if(props.disabled||request.protocol!=="http"||request.body.kind===kind)return;
  if(kind==="none") request.body={kind};
  if(kind==="json"||kind==="text"||kind==="xml") request.body={kind,content:""};
}
</script>
<template>
  <fieldset class="case-fields" :disabled="disabled" data-testid="case-request-fields">
    <div class="address">
      <select v-if="request.protocol==='http'" v-model="request.method" :aria-label="t('quality.method')">
        <option v-for="m in ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS']" :key="m">{{ m }}</option>
      </select>
      <input v-model="request.baseUrl" :placeholder="t('online.baseUrl')" :aria-label="t('online.baseUrl')" />
      <input v-model="request.path" data-testid="case-path" placeholder="/" :aria-label="t('quality.path')" />
    </div>
    <div class="row">
      <button v-for="k in tabs" :key="k" type="button" :aria-pressed="tab===k" :data-testid="'custom-'+k" @click="tab=k">{{ t('quality.req.'+k) }}<b v-if="changed(k)"> •</b></button>
    </div>
    <template v-if="location">
      <div v-for="(p,index) in list" :key="p.id" class="row">
        <input type="checkbox" :checked="p.enabled??true" @change="p.enabled=($event.target as HTMLInputElement).checked" :aria-label="t('quality.enabled')" />
        <input v-if="p.kind==='inline'" v-model="p.name" :placeholder="t('requestWorkbench.field')" :aria-label="t('requestWorkbench.field')"/>
        <span v-else>{{t('quality.referenced')}}</span>
        <input v-model="p.value" :placeholder="t('requestWorkbench.value')" :aria-label="t('requestWorkbench.value')" />
        <button type="button" :aria-label="t('tree.delete')" @click="list.splice(index,1)">×</button>
      </div>
      <div class="row">
        <button type="button" @click="add">＋ {{t("quality.add")}}</button>
        <ParameterBatchEditor :location="location" :bindings="list" :disabled="disabled" @apply="apply" />
      </div>
    </template>
    <div v-else-if="tab==='auth'" class="row">
      <select :value="auth.kind" :aria-label="t('design.authKind')" @change="setAuth(($event.target as HTMLSelectElement).value)">
        <option value="none">{{ t('testing.none') }}</option><option value="basic">Basic</option><option value="bearer">Bearer</option><option value="apikey">API Key</option>
        <option v-if="auth.kind==='componentRef'" value="componentRef" disabled>{{t('quality.referenced')}}</option>
      </select>
      <input v-if="auth.kind==='basic'" v-model="auth.username" :placeholder="t('contract.username')" :aria-label="t('contract.username')" />
      <template v-if="auth.kind==='apikey'"><input v-model="auth.name" :aria-label="t('contract.apiKeyName')" :placeholder="t('contract.apiKeyName')"/><select v-model="auth.placement" :aria-label="t('design.apiKeyPlacement')"><option value="header">Header</option><option value="query">Query</option></select></template>
      <input v-if="secret" v-model="secret.id" :aria-label="t('design.secretReference')" :title="t('design.secretReference')" />
      <input v-if="secret" v-model="secret.policy" :aria-label="t('design.secretPolicy')" :title="t('design.secretPolicy')"/>
    </div>
    <template v-else-if="request.protocol==='http'">
      <select :value="request.body.kind" :aria-label="t('quality.req.body')" @change="setBody(($event.target as HTMLSelectElement).value)">
        <option v-for="b in ['none','json','text','xml']" :value="b" :key="b">{{b==='none'?t('testing.none'):b}}</option>
        <option v-if="!['none','json','text','xml'].includes(request.body.kind)" disabled>{{request.body.kind}}</option>
      </select>
      <textarea v-if="request.body.kind==='json'||request.body.kind==='text'||request.body.kind==='xml'" v-model="request.body.content" :aria-label="t('quality.req.body')" rows="5" />
      <span v-else-if="request.body.kind!=='none'">{{t('quality.advancedBody')}}</span>
    </template>
    <span v-else>{{t('quality.advancedBody')}}</span>
  </fieldset>
</template>
<style scoped>
.case-fields{margin:0;border:0;padding:0;min-width:0;display:grid;gap:8px}
.address,.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
input:not([type=checkbox]),textarea,select{min-width:0;border:1px solid var(--border);border-radius:5px;padding:5px 8px;color:var(--text);background:var(--control-bg);font:inherit}
input:not([type=checkbox]){flex:1 1 100px}
button{font:inherit;color:var(--text-secondary);background:none;border:none;border-radius:5px;cursor:pointer;padding:4px 7px}
button:hover,button[aria-pressed=true]{color:var(--accent);background:var(--hover)}
b{color:var(--accent)}
</style>
