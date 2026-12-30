<script lang="ts">
const alternateSchemas = new WeakMap<object, SchemaNode>();
</script>
<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { SchemaNode, ModelAsset, MultipartEntry } from "@apitern/core";
import { formDefinitionIssues, reconcileFormBody, type FormBody } from "@apitern/core/schema";
import type { ApiccApi } from "../../../shared/types.js";
import { changePartKind } from "../lib/requestBody.js";
import ConstraintField from "./ConstraintField.vue";
import UploadRules from "./UploadRules.vue";
import SchemaEditor from "./SchemaEditor.vue";
import BodyFileField from "./BodyFileField.vue";

type Row=MultipartEntry | Extract<FormBody,{kind:"urlencoded"}>["fields"][number];
type Struct=Extract<SchemaNode,{kind:"object"}>;
const props=defineProps<{body:FormBody;viewModel?:(id:string, trigger:HTMLElement)=>void;readOnly:boolean;copyable?:boolean;models:ModelAsset[];scope:string;online?:boolean;design?:boolean;
  api?:Pick<ApiccApi,"debugPickFile">;drafts?:Record<string,{value:string;error:string}>;contextKey?:string}>();
const emit=defineEmits<{
  "update:controlDraft":[path:string,value:string,error:string|null];
  "clear:control-drafts":[prefix:string];
  "move:control-drafts":[from:string,to:string];
}>();
const {t,locale}=useI18n();
const zh=computed(()=>locale.value==="zh-CN");
const rows=computed<Row[]>(()=>props.body.kind==="urlencoded"?props.body.fields:props.body.entries);
const issue=ref("");
const conflicts=computed(()=>formDefinitionIssues(props.body));
const schema=computed(()=>props.body.schema?.kind==="object"?props.body.schema:undefined);
const repairs=computed(()=>rowRepairs(rows.value));
const treeLocked=computed(()=>props.readOnly||conflicts.value.length>0||repairs.value.length>0);
const repairSnapshot=ref<string>();
const pending=shallowRef<{row:MultipartEntry,kind:"file"|"text",before:string}>();
const undo=shallowRef<{before:FormBody,after:string}>();
watch(()=>props.body,()=>{pending.value=undefined;undo.value=undefined;issue.value=""},{flush:"sync"});
watch(()=>[props.body,props.readOnly,props.scope,props.contextKey],()=>{repairSnapshot.value=undefined},{flush:"sync"});
// A legacy duplicate ID cannot be repaired in the schema. A mixed text/file name
// also has to be split before either independent definition can be edited.
function rowRepairs(items:Row[]){
  const usedIds=new Set<string>();
  const textNames=new Set(items.filter(item=>"value" in item).map(item=>item.name));
  const names=new Set([...items.map(item=>item.name),...Object.keys(schema.value?.properties??{}),...(schema.value?.required??[])]);
  const groups=new Map<string,Map<string,string>>();
  const signatures=new Map<string,string>();
  const signature=(file:Extract<MultipartEntry,{kind:"file"}>)=>
    JSON.stringify(Object.entries(file.upload??{}).sort(([a],[b])=>a.localeCompare(b)));
  for(const item of items){
    if("file" in item && item.upload && !signatures.has(item.name))signatures.set(item.name,signature(item));
  }
  const steps:{index:number;rekey:boolean;name:string;original:string}[]=[];
  items.forEach((item,index)=>{
    const rekey=usedIds.has(item.id);
    usedIds.add(item.id);
    let name=item.name;
    if("file" in item){
      const group=groups.get(name)??new Map<string,string>();
      groups.set(name,group);
      // A row without rules inherits those of its first configured sibling.
      const rule=item.upload?signature(item):signatures.get(name)??"[]";
      if(!group.has(rule)){
        let next=name;
        if(textNames.has(name)||group.size){
          const base=(name||"part")+"_file";
          next=base;
          for(let n=2;names.has(next);n++)next=base+"_"+n;
          names.add(next);
        }
        group.set(rule,next);
      }
      name=group.get(rule)!;
    }
    if(rekey||name!==item.name)steps.push({index,rekey,name,original:item.name});
  });
  return steps;
}
function applyRepairs(){
  const stamp=repairSnapshot.value;
  repairSnapshot.value=undefined;
  if(props.readOnly||!stamp||stamp!==JSON.stringify(props.body))return;
  const entries=[...rows.value];
  const properties={...schema.value?.properties};
  for(const step of repairs.value){
    const row=entries[step.index]!;
    if(step.rekey)row.id=crypto.randomUUID();
    if(step.name===step.original)continue;
    row.name=step.name;
    // Preserve the existing schema and its required names exactly.
    if(schema.value)Object.defineProperty(properties,step.name,{value:{kind:"scalar",type:"string"},enumerable:true,writable:true,configurable:true});
  }
  const next=withRows(entries);
  if(schema.value)next.schema={...schema.value,properties};
  Object.assign(props.body,next);
  issue.value="";
}
function scopeOf(row:Row){return props.scope+".fields."+row.id}
function fieldSchema(name:string){
  const fields=schema.value?.properties;
  return fields && Object.hasOwn(fields,name) ? fields[name] : undefined;
}
function define(row:Row,value?:SchemaNode,required=schema.value?.required.includes(row.name)){
  if(treeLocked.value||!rows.value.includes(row))return;
  if(!row.name){issue.value=zh.value?"请先填写字段名":"Enter a field name first";return}
  const base:Struct=schema.value??{kind:"object",required:[],properties:{},additionalProperties:true};
  const properties={...base.properties};
  for(const item of rows.value)if(!Object.hasOwn(properties,item.name))Object.defineProperty(properties,item.name,{value:{kind:"scalar",type:"string"},enumerable:true,writable:true,configurable:true});
  const names=base.required.filter(n=>n!==row.name);
  if(required)names.push(row.name);
  props.body.schema={...base,required:names,properties:{...properties,[row.name]:value??{kind:"scalar",type:"string"}}};
  issue.value="";
}
function pick(row:Row,value:string){
  if(!props.readOnly && "value" in row && rows.value.includes(row))row.value=value;
}
function describe(row:Row,text:string){
  const next:SchemaNode={...fieldSchema(row.name)??{kind:"scalar",type:"string"},description:text};
  if(!text)delete next.description;
  define(row,next);
}
function withRows(next:Row[]):FormBody{
  const body=props.body;
  return body.kind==="multipart"?{...body,entries:next as MultipartEntry[]}:{...body,fields:next as typeof body.fields};
}
function apply(next:Row[],allowKind=false){
  if(treeLocked.value)return false;
  const split=rowRepairs(next).find(step=>step.name!==step.original);
  if(split){
    issue.value=(zh.value?"同名分段的类型或文件约束不一致，原定义已保留 · ":"Part type or file rules conflict. Definition kept · ")+split.original;
    return false;
  }
  const result=reconcileFormBody(props.body,withRows(next));
  const problem=result.issues.find(item=>!allowKind||item.code!=="kindChange");
  if(problem){issue.value=(zh.value?"字段冲突，原定义已保留 · ":"Conflicting rules, definition kept · ")+problem.name;return false}
  issue.value="";
  if(!props.body.schema)delete result.body.schema;
  Object.assign(props.body,result.body);
  return true;
}
function repair(schema?:SchemaNode){
  if(props.readOnly)return;
  if(schema)props.body.schema=schema;
  else delete props.body.schema;
  if(!schema || !conflicts.value.length)emit("clear:control-drafts",props.scope+".repair");
}
function rename(row:Row,event:Event){
  const input=event.target as HTMLInputElement;
  const name=input.value;
  const index=rows.value.indexOf(row);
  if(index<0||!apply(rows.value.map(item=>item===row?{...row,name}:item)))input.value=row.name;
  else {
    // Keep inactive part drafts attached to the same row after a validated rename.
    row.name=name;
    rows.value[index]=row;
  }
}
function setKind(row:Row,event:Event){
  if(!("kind" in row)||treeLocked.value)return;
  const select=event.target as HTMLSelectElement;
  const kind=select.value==="file"?"file":"text";
  if(row.kind===kind)return;
  select.value=row.kind;
  if(Object.keys(props.drafts??{}).some(p=>p===scopeOf(row)||p.startsWith(scopeOf(row)+"."))){
    issue.value=zh.value?"请先修正当前字段的错误":"Correct this field before switching its kind";return;
  }
  const node=fieldSchema(row.name);
  pending.value={row,kind,before:JSON.stringify(props.body)};
  if(!node || node.kind==="scalar" && node.type==="string" && Object.keys(node).every(k=>["kind","type","description"].includes(k)))confirmKind();
}
function confirmKind(){
  const update=pending.value;
  pending.value=undefined;
  if(!update||treeLocked.value||update.before!==JSON.stringify(props.body)||!rows.value.includes(update.row))return;
  if(rows.value.some(item=>item!==update.row&&item.name===update.row.name)){
    issue.value=zh.value?"同名分段须使用相同类型":"Matching parts need the same type";return;
  }
  const previous=fieldSchema(update.row.name);
  const restoreSchema=alternateSchemas.get(toRaw(update.row));
  const next=changePartKind(update.row,update.kind);
  if(apply(rows.value.map(item=>item===update.row?next:item),true)){
    if(previous)alternateSchemas.set(toRaw(next),previous);
    if(restoreSchema && schema.value)schema.value.properties[next.name]=restoreSchema;
  }
}
function remove(row:Row){
  const before=withRows([...rows.value]);
  if(!rows.value.includes(row)||!apply(rows.value.filter(item=>item!==row)))return;
  undo.value={before,after:JSON.stringify(props.body)};
  emit("clear:control-drafts",scopeOf(row));
}
function restore(){
  const entry=undo.value;
  if(entry&&!props.readOnly&&entry.after===JSON.stringify(props.body))Object.assign(props.body,entry.before);
  undo.value=undefined;
}
function add(){
  const base={id:crypto.randomUUID(),enabled:true,name:"",value:""};
  apply([...rows.value,props.body.kind==="urlencoded"?base:{...base,kind:"text"}]);
}
function test(key:string,index:number){
  if(props.design)return "design-body-"+(props.body.kind==="multipart"?"entry":"urlencoded")+"-"+key+"-"+index;
  if(props.online&&key!=="kind")return "kv-"+(key==="name"?"key":key);
  return "body-field-"+key+(key==="kind"?"-"+index:"");
}
</script>
<template>
  <div class="form-body">
    <div v-if="repairs.length" class="repair">
      <span role="alert">{{zh?'字段标识重复，或同名分段的类型或文件约束不一致':'Duplicate field IDs or conflicting part types or file rules'}}</span>
      <button v-if="!readOnly && !repairSnapshot" type="button" data-testid="form-repair-preview" @click="repairSnapshot=JSON.stringify(body)">{{zh?'预览修正':'Preview repair'}}</button>
      <template v-if="repairSnapshot">
        <ul data-testid="form-repair-changes">
          <li v-for="step in repairs" :key="step.index">
            {{ zh?'第 '+(step.index+1)+' 行':'Row '+(step.index+1) }} · {{step.original}}
            <span v-if="step.rekey"> · {{zh?'分配独立标识':'Assign a unique ID'}}</span>
            <span v-if="step.name!==step.original"> → {{step.name}} · {{zh?'另设为可选文件':'Separate optional file field'}}</span>
          </li>
        </ul>
        <span>{{zh?'保留原字段规则、顺序、值和文件。':'Existing field rules, order, values and files will be kept.'}}</span>
        <button type="button" data-testid="form-repair-cancel" @click="repairSnapshot=undefined">{{t('common.cancel')}}</button>
        <button type="button" data-testid="form-repair-apply" :disabled="readOnly || repairSnapshot!==JSON.stringify(body)" @click="applyRepairs">{{zh?'应用修正':'Apply repair'}}</button>
      </template>
    </div>
    <div v-else-if="conflicts.length" class="issue" role="alert">{{zh?'表单与结构不一致，请先检查定义':'Check form fields against the schema'}} · {{conflicts.map(p=>p.name).join(', ')}}</div>
    <details v-if="!repairs.length && conflicts.length && body.schema">
      <summary>{{zh?'检查字段结构':'Review field schema'}}</summary>
      <SchemaEditor :view-model="viewModel" :model-value="body.schema" :models="models" :read-only="readOnly" removable :drafts="drafts" :draft-scope="scope+'.repair'"
        @update:model-value="repair" @update:control-draft="(p,v,e)=>emit('update:controlDraft',p,v,e)"
        @clear:control-drafts="emit('clear:control-drafts',$event)" @move:control-drafts="(a,b)=>emit('move:control-drafts',a,b)"/>
    </details>
    <div v-if="issue" class="issue" role="alert" data-testid="form-issue">{{issue}}</div>
    <div v-if="pending" role="alert" class="actions">
      {{zh?'更改类型会移除不适用的字段规则':'Changing type removes incompatible rules'}}
      <button type="button" @click="pending=undefined">{{t('common.cancel')}}</button>
      <button type="button" :disabled="treeLocked" @click="confirmKind">{{zh?'更改类型':'Change type'}}</button>
    </div>
    <ConstraintField :view-model="viewModel" v-for="(row,i) in rows" :key="repairs.length?i:row.id" location="form" :index="i" :name="row.name"
      :value="'value' in row?row.value:''" :schema="fieldSchema(row.name)" :models="models" :read-only="treeLocked"
      :description="fieldSchema(row.name)?.description" :required="schema?.required.includes(row.name)??false" :enabled="row.enabled"
      :shared-count="rows.filter(x=>x.name===row.name).length" :file="'kind' in row && row.kind==='file'" :drafts="drafts" :draft-scope="scopeOf(row)"
      @update:value="pick(row,$event)" @update:schema="define(row,$event)" @update:required="define(row,fieldSchema(row.name),$event)"
      @update:description="describe(row,$event)" @remove="remove(row)"
      @update:control-draft="(p,v,e)=>emit('update:controlDraft',p,v,e)"
      @clear:control-drafts="emit('clear:control-drafts',$event)"
      @move:control-drafts="(a,b)=>emit('move:control-drafts',a,b)">
      <template #enabled><input type="checkbox" :aria-label="t('design.enabled')" v-model="row.enabled" :data-testid="test('enabled',i)" :disabled="readOnly"></template>
      <template #name><input :value="row.name" :data-testid="test('name',i)" :aria-label="t('design.parameter.name')" :readonly="copyable" :disabled="treeLocked && !copyable" @change="rename(row,$event)"></template>
      <template v-if="'kind' in row" #type>
        <select :value="row.kind" :disabled="treeLocked" :data-testid="test('kind',i)" :aria-label="t('editor.bodyKind')" @change="setKind(row,$event)">
          <option value="text">{{zh?'文本':'Text'}}</option><option value="file">{{zh?'文件':'File'}}</option>
        </select>
      </template>
      <template #value>
        <input v-if="'value' in row" v-model="row.value" :data-testid="test('value',i)" :aria-label="t('design.parameter.value')" :readonly="copyable" :disabled="readOnly && !copyable">
        <div v-else class="file-part">
          <BodyFileField :target="row" :index="i" :design="design" :api="api" :read-only="readOnly" :context-key="contextKey" :online="online" :copyable="copyable" />
          <details><summary>{{zh?'文件约束':'File rules'}}{{row.upload?' ✓':''}}</summary>
            <UploadRules :target="row" :entries="body.kind==='multipart'?body.entries:undefined" :read-only="treeLocked" :models="models"
              :drafts="drafts" :draft-scope="scopeOf(row)" @update:control-draft="(p,v,e)=>emit('update:controlDraft',p,v,e)"
              @clear:control-drafts="emit('clear:control-drafts',$event)" @move:control-drafts="(a,b)=>emit('move:control-drafts',a,b)"/>
          </details>
        </div>
      </template>
      <template #remove><button type="button" :aria-label="t('tree.delete')" :disabled="treeLocked" :data-testid="online?'kv-remove':'body-remove-field-'+i" @click="remove(row)">×</button></template>
    </ConstraintField>
    <div class="actions">
      <button type="button" :data-testid="design?'design-body-add-entry':online?'add-form-row':'body-add-field'" :disabled="treeLocked" @click="add">＋ {{t('editor.addRow')}}</button>
      <button type="button" v-if="undo && undo.after===JSON.stringify(body)" data-testid="body-undo-remove" :disabled="readOnly" @click="restore">{{zh?'撤回删除':'Undo removal'}}</button>
    </div>
  </div>
</template>
<style scoped>
.form-body{display:grid;gap:5px;min-width:0}
.file-part{min-width:0;flex:1}summary{cursor:pointer;font-size:12px;color:var(--accent)}
.issue{color:var(--fail)}
.repair{display:flex;align-items:center;gap:6px;flex-wrap:wrap;overflow-wrap:anywhere}
.repair [role=alert]{color:var(--fail)}.repair ul{flex-basis:100%;margin:0}
.actions{display:flex;align-items:center;gap:8px}
input:not([type=checkbox]),select,button{box-sizing:border-box;min-width:0;background:var(--panel);border:1px solid var(--border);border-radius:5px;color:inherit;padding:5px 7px}
input:not([type=checkbox]),select{width:100%}
button{cursor:pointer;color:var(--accent)}
button:disabled{opacity:.55}
</style>
