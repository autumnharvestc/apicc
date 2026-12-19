<script setup lang="ts">
import { hasAlternateBody, bodyKinds, editBodyKind, changePartKind } from "../lib/requestBody.js";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiRequest, ParameterBinding } from "@apicc/core";
import ParameterBatchEditor from "./ParameterBatchEditor.vue";
import { applyParameterBatch, type ParameterBatch } from "../lib/parameterBatch.js";
import { authSelection } from "../stores/containerSettings.js";
import { sameDiskValue } from "../stores/diskDrafts.js";
const props=defineProps<{request:ApiRequest;original?:ApiRequest;online?:boolean;disabled:boolean}>();
const {t,locale}=useI18n();
const fields={path:"pathParams", query:"query",header:"headers",cookie:"cookies"} as const;
type Location=keyof typeof fields;
const tabs=[...Object.keys(fields) as Location[],"auth","body"] as const;
const tab=ref<typeof tabs[number]>("query");
const location=computed(()=>tab.value==="auth"||tab.value==="body"?undefined:tab.value);
const list=computed(()=>location.value ? props.request[fields[location.value]]:[]);
const key=(name:typeof tabs[number])=> name==="auth"||name==="body"?name:fields[name];
function changed(name:typeof tabs[number]){
  if(name==="auth" && props.request.disableInheritedAuth!==props.original?.disableInheritedAuth) return true;
  if(name==="body" && hasAlternateBody(props.request))return true;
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
const selection=computed(()=>authSelection(props.request,true));
function setAuth(kind:string){
  if(props.disabled || kind===selection.value) return;
  if(kind==="none") props.request.disableInheritedAuth=true;
  else delete props.request.disableInheritedAuth;
  if(kind==="none" || kind==="inherit") {
    props.request.auth={kind:"none"};
    return;
  }
  const ref={id:crypto.randomUUID(),policy:"test-auto"};
  if(kind==="bearer")props.request.auth={kind,token:ref};
  if(kind==="basic")props.request.auth={kind,username:"",password:ref};
  if(kind==="apikey")props.request.auth={kind,name:"",placement:"header",value:ref};
}
const body=computed(()=>props.request.protocol==="http" ? props.request.body : undefined);
const parts=computed(()=>body.value?.kind==="urlencoded"?body.value.fields:body.value?.kind==="multipart"?body.value.entries:[]);
function setBody(kind:string){
  if(!props.disabled && props.request.protocol==="http") props.request.body=editBodyKind(props.request.body,kind);
}
function addField(){
  if(props.disabled)return;
  const field={id:crypto.randomUUID(),enabled:true,name:"",value:""};
  if(body.value?.kind==="urlencoded")body.value.fields.push(field);
  if(body.value?.kind==="multipart")body.value.entries.push({kind:"text",...field});
}
function toggleFile(i:number){
  if(props.disabled||body.value?.kind!=="multipart")return;
  const current=body.value.entries[i];
  if(!current)return;
  body.value.entries[i]=changePartKind(current,current.kind==="text"?"file":"text");
}
</script>
<template>
  <div class="case-fields" data-testid="case-request-fields">
    <fieldset class="case-fields" :disabled="disabled">
    <div class="address">
      <select v-if="request.protocol==='http'" v-model="request.method" :aria-label="t('quality.method')">
        <option v-for="m in ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS']" :key="m">{{ m }}</option>
      </select>
      <input v-model="request.baseUrl" :placeholder="t('online.baseUrl')" :aria-label="t('online.baseUrl')" />
      <input v-model="request.path" data-testid="case-path" placeholder="/" :aria-label="t('quality.path')" />
    </div>
    </fieldset>
    <div class="row">
      <button v-for="k in tabs" :key="k" type="button" :aria-pressed="tab===k" :data-testid="'custom-'+k" @click="tab=k">{{ t('quality.req.'+k) }}<b v-if="changed(k)"> •</b></button>
    </div>
    <fieldset class="case-fields" :disabled="disabled">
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
      <select :value="selection" :aria-label="t('design.authKind')" @change="setAuth(($event.target as HTMLSelectElement).value)">
        <option value="inherit">{{ locale==='zh-CN' ? '继承上级' : 'Inherit' }}</option>
        <option value="none">{{ locale==='zh-CN' ? '无需认证' : 'No authentication' }}</option><option value="basic">Basic</option><option value="bearer">Bearer</option><option value="apikey">API Key</option>
        <option v-if="auth.kind==='componentRef'" :value="'component:' + auth.componentId" disabled>{{t('quality.referenced')}}</option>
      </select>
      <input v-if="auth.kind==='basic'" v-model="auth.username" :placeholder="t('contract.username')" :aria-label="t('contract.username')" />
      <template v-if="auth.kind==='apikey'"><input v-model="auth.name" :aria-label="t('contract.apiKeyName')" :placeholder="t('contract.apiKeyName')"/><select v-model="auth.placement" :aria-label="t('design.apiKeyPlacement')"><option value="header">Header</option><option value="query">Query</option></select></template>
      <input v-if="secret" v-model="secret.id" :aria-label="t('design.secretReference')" :title="t('design.secretReference')" />
      <input v-if="secret" v-model="secret.policy" :aria-label="t('design.secretPolicy')" :title="t('design.secretPolicy')"/>
    </div>
    <template v-else-if="body">
      <select data-testid="case-body-kind" :value="body.kind" :aria-label="t('quality.req.body')" @change="setBody(($event.target as HTMLSelectElement).value)">
        <option v-for="b in bodyKinds" :value="b" :key="b">{{t('contract.body.'+b)}}</option>
      </select>
      <textarea v-if="'content' in body" v-model="body.content" :aria-label="t('quality.req.body')" rows="5" />
      <template v-else-if="body.kind==='graphql'">
        <input v-model="body.operationName" placeholder="operationName" aria-label="operationName"/>
        <textarea v-model="body.query" rows="5" placeholder="GraphQL" aria-label="GraphQL" data-testid="case-graphql-query"/>
        <label>{{t('design.graphqlOperationName')}}<input v-model="body.operationName" data-testid="case-graphql-operation"></label>
        <label>{{t('design.graphqlVariables')}}<textarea v-model="body.variables" rows="3" placeholder="variables (JSON)" aria-label="variables"/></label>
      </template>
      <div v-else-if="body.kind==='binary'" class="row">
        <span v-if="body.file.sampleBytes!==undefined">{{locale==='zh-CN'?'受控样例':'Controlled sample'}} · {{body.file.sampleBytes}} B</span>
        <input :value="body.file.path" @input="body.file={path:($event.target as HTMLInputElement).value}" data-testid="case-file-path" :placeholder="t(online?'quality.boundFile':'quality.caseMaterial')" :aria-label="t(online?'quality.boundFile':'quality.caseMaterial')" />
        <input v-model="body.contentType" placeholder="Content-Type" aria-label="Content-Type" />
      </div>
      <template v-else-if="body.kind==='urlencoded'||body.kind==='multipart'">
        <div v-for="(item,i) in parts" :key="item.id" class="row">
          <input type="checkbox" v-model="item.enabled" :aria-label="t('quality.enabled')" />
          <input v-model="item.name" data-testid="case-field-name" :placeholder="t('requestWorkbench.field')" :aria-label="t('requestWorkbench.field')" />
          <select v-if="'kind' in item" data-testid="case-part-kind" :value="item.kind" :aria-label="t('testingUi.kind')" @change="toggleFile(i)">
            <option value="text">{{t("quality.partText")}}</option><option value="file">{{t("quality.partFile")}}</option>
          </select>
          <template v-if="'file' in item">
            <span v-if="item.file.sampleBytes!==undefined">{{locale==='zh-CN'?'受控样例':'Controlled sample'}} · {{item.file.sampleBytes}} B</span>
            <input :value="item.file.path" @input="item.file={path:($event.target as HTMLInputElement).value}" data-testid="case-file-path" :placeholder="t(online?'quality.boundFile':'quality.caseMaterial')" :aria-label="t(online?'quality.boundFile':'quality.caseMaterial')" />
            <input v-model="item.filename" :placeholder="t('quality.fileName')" :aria-label="t('quality.fileName')" />
            <input v-model="item.contentType" placeholder="Content-Type" aria-label="Content-Type" />
          </template>
          <input v-else v-model="item.value" data-testid="case-field-value" :placeholder="t('requestWorkbench.value')" :aria-label="t('requestWorkbench.value')" />
          <button type="button" :aria-label="t('tree.delete')" @click="parts.splice(i,1)">×</button>
        </div>
        <button type="button" data-testid="case-add-field" @click="addField">＋ {{t("quality.add")}}</button>
      </template>
    </template>
    <textarea v-else-if="request.protocol==='websocket'" v-model="request.message" aria-label="WebSocket" rows="6" />
    <template v-else-if="request.protocol==='soap'">
      <input v-model="request.soapAction" aria-label="SOAPAction" placeholder="SOAPAction" />
      <textarea v-model="request.envelope" aria-label="SOAP" rows="6" />
    </template>
    </fieldset>
  </div>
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
