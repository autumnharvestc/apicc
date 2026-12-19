<script lang="ts">
const sections = new WeakMap<object,boolean>();
</script>
<script setup lang="ts">
import { computed, ref, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RadioGroup as ARadioGroup, RadioButton as ARadioButton } from "ant-design-vue";
import type { ApiRequest, ModelAsset, SchemaNode } from "@apicc/core";
import type { ApiccApi } from "../../../shared/types.js";
import { bodyKinds, editBodyKind } from "../lib/requestBody.js";
import UploadRules from "./UploadRules.vue";
import GraphqlRules from "./GraphqlRules.vue";
import XmlRules from "./XmlRules.vue";
import SchemaEditor from "./SchemaEditor.vue";
import JsonBodyValues from "./JsonBodyValues.vue";
import TextRules from "./TextRules.vue";
import BodyExamples from "./BodyExamples.vue";
import BodyFileField from "./BodyFileField.vue";
import FormBodyEditor from "./FormBodyEditor.vue";
type Drafts=Record<string,{value:string;error:string}>;
const props=defineProps<{
  request: Extract<ApiRequest,{protocol:"http"}>; readOnly:boolean; models:ModelAsset[];
  draftScope:string; drafts?:Drafts; api?:Pick<ApiccApi,"debugPickFile">;
  online?:boolean; design?:boolean; contextKey?:string;
  viewModel?:(id:string,trigger:HTMLElement)=>void;
}>();
const emit=defineEmits<{
  "update:controlDraft":[path:string,value:string,error:string|null];
  "clear:control-drafts":[prefix:string];
  "move:control-drafts":[from:string,to:string];
}>();
const {t,locale}=useI18n();
const zh=computed(()=>locale.value.startsWith("zh"));
const body=computed(()=>props.request.body);
const structure=ref(false);
watch(body,current=>{structure.value=sections.get(toRaw(current))??false},{immediate:true,flush:"sync"});
function tab(value:boolean){structure.value=value;sections.set(toRaw(body.value),value)}
function update(p:string,v:string,e:string|null){emit("update:controlDraft",p,v,e)}
function clear(p:string){emit("clear:control-drafts",p)}
function move(from:string,to:string){emit("move:control-drafts",from,to)}
function switchTo(kind:string){
  if(props.readOnly)return;
  props.request.body=editBodyKind(body.value,kind,{prefix:props.draftScope,drafts:props.drafts??{},clear,restore:update});
}
function setMediaType(event:Event){
  const b=body.value;
  if(props.readOnly||!(b.kind==="json"||b.kind==="xml"||b.kind==="text"))return;
  const value=(event.target as HTMLInputElement).value.trim();
  if(value)b.mediaType=value;
  else delete b.mediaType;
}
function setSchema(schema?:SchemaNode){
  const b=body.value;
  if(props.readOnly || (b.kind!=="json" && b.kind!=="text" && b.kind!=="xml"))return;
  if(schema)b.schema=schema;
  else {delete b.schema;clear(props.draftScope+".schema")}
}
const variablesIssue=computed(()=>{
  const b=body.value;
  if(b.kind!=="graphql"||!b.variables?.trim())return "";
  try{
    const value=JSON.parse(b.variables);
    if(value && typeof value==="object" && !Array.isArray(value))return "";
    return zh.value?"变量必须是 JSON 对象":"Variables must be a JSON object";
  }catch(err){
    const position=Number(/position (\d+)/.exec(String(err))?.[1]??b.variables.length);
    const lines=b.variables.slice(0,position).split("\n");
    return zh.value?"变量格式错误 · 第 "+lines.length+" 行，第 "+(lines.at(-1)!.length+1)+" 列":"Invalid variables · "+lines.length+":"+(lines.at(-1)!.length+1);
  }
});
</script>
<template>
  <section class="http-body">
    <div class="bar">
      <select v-if="design" data-testid="design-body-kind" :value="body.kind" :disabled="readOnly" :aria-label="t('editor.bodyKind')" @change="switchTo(($event.target as HTMLSelectElement).value)">
        <option v-for="k in bodyKinds" :key="k" :value="k">{{t('contract.body.'+k)}}</option>
      </select>
      <a-radio-group v-else class="kinds" size="small" data-testid="body-kind" :value="body.kind" :disabled="readOnly" @update:value="v=>switchTo(String(v))">
        <a-radio-button v-for="k in bodyKinds" :key="k" :value="k">{{t('contract.body.'+k)}}</a-radio-button>
      </a-radio-group>
      <label v-if="body.kind==='json'||body.kind==='xml'||body.kind==='text'||body.kind==='urlencoded'||body.kind==='multipart'" class="required">
        <input v-model="body.required" :disabled="readOnly" type="checkbox" :data-testid="design?'design-body-required':'body-required'">
        {{zh?'请求体必填':'Body required'}}
      </label>
    </div>
    <template v-if="body.kind==='json'||body.kind==='xml'||body.kind==='text'">
      <div class="bar">
        <button type="button" data-testid="body-data" :aria-pressed="!structure" @click="tab(false)">{{body.kind==='json'?(zh?'数据':'Data'):(zh?'原文':'Source')}}</button>
        <button type="button" data-testid="body-structure" :aria-pressed="structure" @click="tab(true)">{{zh?'结构':'Schema'}}<span v-if="body.schema" aria-hidden="true"> ✓</span></button>
        <BodyExamples :body="body" :read-only="readOnly"/>
      </div>
      <JsonBodyValues v-if="body.kind==='json'" v-show="!structure" :body="body" :models="models" :read-only="readOnly"/>
      <textarea v-show="!structure" :aria-label="t('design.bodyContent')" v-model="body.content" :disabled="readOnly" :data-testid="design?'design-body-content':'body-content'" rows="9"></textarea>
      <div class="body-schema" v-show="structure" :data-testid="online?'online-body-schema':'body-schema'">
        <label class="media">{{t('design.contentType')}}<input data-testid="body-media-type" :value="body.mediaType" :disabled="readOnly"
          :placeholder="body.kind==='xml'?'application/xml':body.kind==='text'?'text/plain':'application/json'" @change="setMediaType"></label>
        <XmlRules :view-model="viewModel" v-if="body.kind==='xml'" :body="body" :drafts="drafts" :read-only="readOnly" :models="models" :draft-scope="draftScope" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
        <component v-else :is="body.kind==='text'?TextRules:SchemaEditor" :key="body.kind" :model-value="body.schema" :models="models" :read-only="readOnly" removable
          :example-json="body.kind==='json'?body.content:undefined" :view-model="viewModel"
          :draft-scope="draftScope+'.schema'" :drafts="drafts" @update:model-value="setSchema" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
      </div>
    </template>
    <FormBodyEditor :view-model="viewModel" v-else-if="body.kind==='multipart'||body.kind==='urlencoded'" :body="body" :models="models" :read-only="readOnly"
      :online="online" :design="design" :api="api" :scope="draftScope" :drafts="drafts" :context-key="contextKey"
      @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
    <template v-else-if="body.kind==='binary'">
      <BodyFileField :online="online" :target="body" :api="api" :read-only="readOnly" :context-key="contextKey"/>
      <UploadRules :target="body" :drafts="drafts" :read-only="readOnly" :models="models" :draft-scope="draftScope" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
    </template>
    <template v-else-if="body.kind==='graphql'">
      <label>{{t('design.graphqlQuery')}}<textarea v-model="body.query" :aria-label="t('design.graphqlQuery')" :disabled="readOnly" :data-testid="online?'body-query':'body-graphql-query'" rows="6"></textarea></label>
      <label>{{t('design.graphqlOperationName')}}<input v-model="body.operationName" :aria-label="t('design.graphqlOperationName')" :disabled="readOnly" :data-testid="design?'design-graphql-operation-name':'body-graphql-operation'"></label>
      <label>{{t('design.graphqlVariables')}}<textarea v-model="body.variables" :aria-label="t('design.graphqlVariables')" :disabled="readOnly" :data-testid="online?'body-variables':'body-graphql-variables'" :aria-invalid="!!variablesIssue" rows="4"></textarea></label>
      <span role="alert" v-if="variablesIssue">{{variablesIssue}}</span>
      <GraphqlRules :view-model="viewModel" :body="body" :drafts="drafts" :read-only="readOnly" :models="models" :draft-scope="draftScope" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
    </template>
  </section>
</template>
<style scoped>
.http-body{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
.bar,.kinds{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.kinds :deep(.ant-radio-button-wrapper){font-size:12px;border-radius:5px;border:1px solid var(--border);background:var(--panel);color:var(--text-muted)}
.kinds :deep(.ant-radio-button-wrapper:before){display:none}
.kinds :deep(.ant-radio-button-wrapper-checked),button[aria-pressed=true]{border-color:var(--accent-border);color:var(--accent);background:var(--accent-weak);font-weight:600}
label{display:grid;gap:5px;font-size:12px}
.media{display:flex;align-items:center;flex-wrap:wrap;margin-bottom:8px}.media input{width:min(360px,100%)}
.required{display:flex;align-items:center;margin-inline-start:auto;color:var(--text-muted)}
input:not([type=checkbox]),textarea,select,button{box-sizing:border-box;min-width:0;padding:5px 9px;border:1px solid var(--border);border-radius:5px;color:inherit;background:var(--panel)}
textarea{width:100%;resize:vertical;font:12.5px/1.65 var(--font-mono)}
button{cursor:pointer}
[role=alert]{color:var(--fail)}
</style>
