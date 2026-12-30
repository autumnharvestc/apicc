<script lang="ts">
const sections = new WeakMap<object,boolean>();
</script>
<script setup lang="ts">
import { computed, ref, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RadioGroup as ARadioGroup, RadioButton as ARadioButton } from "ant-design-vue";
import type { ApiRequest, ModelAsset, SchemaNode } from "@apitern/core";
import type { ApiccApi } from "../../../shared/types.js";
import { bodyKinds, editBodyKind, reviewBodyDrafts, selectGraphqlOperation } from "../lib/requestBody.js";
import TextBodyFeedback from "./TextBodyFeedback.vue";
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
  online?:boolean; design?:boolean; contextKey?:string; reviewDrafts?:boolean;
  viewModel?:(id:string,trigger:HTMLElement)=>void;
}>();
const emit=defineEmits<{
  "update:controlDraft":[path:string,value:string,error:string|null];
  "clear:control-drafts":[prefix:string];
  "move:control-drafts":[from:string,to:string];
}>();
const {t,locale}=useI18n();
const zh=computed(()=>locale.value.startsWith("zh"));
const reviewing = computed(() => props.readOnly && props.reviewDrafts);
const retained = computed(() => reviewing.value ? reviewBodyDrafts(props.request.body, props.draftScope) : []);
const reviewKind = ref<string>();
watch([retained, () => props.contextKey], () => { reviewKind.value = undefined; }, { flush: "sync" });
const preview = computed(() => retained.value.find(item => item.body.kind === reviewKind.value) ?? retained.value[0]);
const body = computed(() => preview.value?.body ?? props.request.body);
const bodyDrafts = computed(() => preview.value && body.value.kind !== props.request.body.kind ? preview.value.drafts : props.drafts);
const visibleKinds = computed(() => reviewing.value ? retained.value.map(item => item.body.kind) : bodyKinds);
const structure=ref(false);
watch(body,current=>{structure.value=sections.get(toRaw(current))??false},{immediate:true,flush:"sync"});
function tab(value:boolean){structure.value=value;sections.set(toRaw(body.value),value)}
function update(p:string,v:string,e:string|null){if(!reviewing.value)emit("update:controlDraft",p,v,e)}
function clear(p:string){if(!reviewing.value)emit("clear:control-drafts",p)}
function move(from:string,to:string){if(!reviewing.value)emit("move:control-drafts",from,to)}
function switchTo(kind:string){
  if (reviewing.value) {
    if (retained.value.some(item => item.body.kind === kind)) reviewKind.value = kind;
    return;
  }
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
      <a-radio-group v-else class="kinds" size="small" data-testid="body-kind" :value="body.kind" :disabled="readOnly && retained.length < 2"
        :aria-label="t('editor.bodyKind')" @update:value="v=>switchTo(String(v))">
        <a-radio-button v-for="k in visibleKinds" :key="k" :value="k">
          {{ t('contract.body.' + k) }}<span v-if="reviewing && retained.length > 1 && k === request.body.kind"> · {{ zh ? '删除时' : 'At deletion' }}</span>
        </a-radio-button>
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
      <textarea v-show="!structure" :aria-label="t('design.bodyContent')" v-model="body.content" :readonly="reviewing" :disabled="readOnly && !reviewing" :data-testid="design?'design-body-content':'body-content'" rows="9"></textarea>
      <TextBodyFeedback v-if="body.kind==='text' && !structure && body.schema" :schema="body.schema" :models="models" :value="body.content"/>
      <div class="body-schema" v-show="structure" :data-testid="online?'online-body-schema':'body-schema'">
        <label class="media">{{t('design.contentType')}}<input data-testid="body-media-type" :value="body.mediaType" :readonly="reviewing" :disabled="readOnly && !reviewing"
          :placeholder="body.kind==='xml'?'application/xml':body.kind==='text'?'text/plain':'application/json'" @change="setMediaType"></label>
        <XmlRules :view-model="viewModel" v-if="body.kind==='xml'" :body="body" :drafts="bodyDrafts" :read-only="readOnly" :models="models" :draft-scope="draftScope" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
        <component v-else :is="body.kind==='text'?TextRules:SchemaEditor" :key="body.kind" :model-value="body.schema" :models="models" :read-only="readOnly" removable
          :example-json="body.kind==='json'?body.content:undefined" :view-model="viewModel"
          :draft-scope="draftScope+'.schema'" :drafts="bodyDrafts" @update:model-value="setSchema" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
      </div>
    </template>
    <FormBodyEditor :view-model="viewModel" v-else-if="body.kind==='multipart'||body.kind==='urlencoded'" :body="body" :models="models" :read-only="readOnly"
      :online="online" :design="design" :api="api" :scope="draftScope" :drafts="bodyDrafts" :context-key="contextKey" :copyable="reviewing"
      @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
    <template v-else-if="body.kind==='binary'">
      <BodyFileField :online="online" :target="body" :api="api" :read-only="readOnly" :context-key="contextKey" :copyable="reviewing"/>
      <UploadRules :target="body" :drafts="bodyDrafts" :read-only="readOnly" :models="models" :draft-scope="draftScope" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
    </template>
    <template v-else-if="body.kind==='graphql'">
      <label>{{t('design.graphqlQuery')}}<textarea v-model="body.query" :aria-label="t('design.graphqlQuery')" :readonly="reviewing" :disabled="readOnly && !reviewing" :data-testid="online?'body-query':'body-graphql-query'" rows="6"></textarea></label>
      <label>{{t('design.graphqlOperationName')}}<input :value="body.operationName" @input="!readOnly && selectGraphqlOperation(body, ($event.target as HTMLInputElement).value)" :aria-label="t('design.graphqlOperationName')" :readonly="reviewing" :disabled="readOnly && !reviewing" :data-testid="design?'design-graphql-operation-name':'body-graphql-operation'"></label>
      <label>{{t('design.graphqlVariables')}}<textarea v-model="body.variables" :aria-label="t('design.graphqlVariables')" :readonly="reviewing" :disabled="readOnly && !reviewing" :data-testid="online?'body-variables':'body-graphql-variables'" :aria-invalid="!!variablesIssue" rows="4"></textarea></label>
      <span role="alert" v-if="variablesIssue">{{variablesIssue}}</span>
      <section v-if="preview?.variables.length" class="retained-inputs" data-testid="retained-graphql-variables">
        <strong>{{ zh ? '其他操作的变量' : 'Variables for other operations' }}</strong>
        <label v-for="item in preview.variables" :key="item.name">
          {{ item.name || (zh ? '匿名操作' : 'Anonymous operation') }}
          <textarea :value="item.value" readonly rows="3"></textarea>
        </label>
      </section>
      <GraphqlRules :view-model="viewModel" :body="body" :drafts="bodyDrafts" :read-only="readOnly" :models="models" :draft-scope="draftScope" @update:control-draft="update" @clear:control-drafts="clear" @move:control-drafts="move"/>
    </template>
    <section v-if="preview?.parts.length" class="retained-inputs" data-testid="retained-multipart-parts">
      <strong>{{ zh ? '切换分段类型前的输入' : 'Inputs retained when switching part types' }}</strong>
      <fieldset v-for="part in preview.parts" :key="part.index">
        <legend>{{ zh ? '第 ' + (part.index + 1) + ' 项' : 'Part ' + (part.index + 1) }} · {{ part.name }}</legend>
        <label v-if="part.entry.kind === 'text'">
          {{ zh ? '文本' : 'Text' }}
          <textarea :value="part.entry.value" readonly rows="2"></textarea>
        </label>
        <BodyFileField v-else :target="part.entry" :index="part.index" :online="online" read-only copyable />
      </fieldset>
    </section>
  </section>
</template>
<style scoped>
.http-body{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
.retained-inputs{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;font-size:12px;overflow-wrap:anywhere}
.retained-inputs fieldset{min-width:0;margin:0;border:1px solid var(--border);border-radius:5px}
.retained-inputs legend{max-width:100%;padding:0 4px}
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
