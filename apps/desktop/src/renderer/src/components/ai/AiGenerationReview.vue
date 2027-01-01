<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { Button as AButton, Input as AInput } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { AiStore } from "../../stores/ai.js";
import { extractionExamples } from "../../ai/extractionExamples.js";
import { checkRows, GenerationBindingError, type GenerationEdits, type GenerationResult, type GenerationRow, type materialize } from "../../../../shared/ai/generation.js";
const props=defineProps<{ai:AiStore;info:GenerationResult}>();
const {t,locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith('en')?en:zh;
const emit=defineEmits<{regenerate:[];checking:[active:boolean]}>();
const create=inject<(data:ReturnType<typeof materialize>)=>Promise<boolean>>("aiDatasetDraft");
const rows=ref<GenerationRow[]>(JSON.parse(JSON.stringify(props.info.rows)));
const allFields = computed(()=>rows.value[0]?.cells.map(c=>c.field) ?? []);
const included=ref(rows.value.map((_,index)=>index));
const selected=ref(allFields.value.filter(key=>!conflicts(key)));
const edits=ref<GenerationEdits>({});
const checking=ref(false),chosenIndex=ref(0);
const kind=props.info.task.kind;
const examples=computed(()=>{
  if (kind!=="extract") return;
  const target=props.ai.reviewTarget;
  return extractionExamples(props.ai.extractionContract,[...(props.ai.reviewApi?.cases ?? []),...(target ? [target] : [])]);
});
const targetName=computed(()=>props.ai.reviewTarget?.name || props.ai.lastPreview?.outbound?.resource?.api || props.ai.reviewApi?.contract.metadata.name);
const error=ref(""),busy=ref(false);
const chosen=computed(()=>rows.value.filter((_,i)=>included.value.includes(i)).map(r=>({...r,cells:r.cells.filter(c=>selected.value.includes(c.field))})));
const decisions=computed(()=>Object.fromEntries(Object.entries(edits.value).filter(([key,value])=>value&&selected.value.includes(key))) as GenerationEdits);
const onScreen=computed(()=>checking.value?chosen.value:rows.value);
const bytes=computed(()=>new TextEncoder().encode(JSON.stringify(chosen.value)).length);
const badRows=computed(()=>{
  if (kind!=="dataset" || !selected.value.length) return [];
  const seen=new Set<string>();
  return chosen.value.flatMap((row,index)=>{
    const key=JSON.stringify([...row.cells].sort((a,b)=>a.field.localeCompare(b.field)));
    const n=included.value.slice().sort((a,b)=>a-b)[index]!+1;
    if(seen.has(key))return [n];
    seen.add(key);
    try{checkRows(props.info,[row]);return [];}catch{return [n];}
  });
});
function leaveCheck() {
  if (!checking.value) return false;
  checking.value=false;
  return true;
}
// Let the drawer remember the editor before the check replaces its inputs.
watch(checking,active=>emit("checking",active));
defineExpose({leaveCheck,checking,busy});
const usedColumns=computed(()=>new Set(chosen.value[0]?.cells.map(x=>x.value)));
const previewData=computed(()=>props.ai.generationDataset?.rows[chosenIndex.value]);
function field(id:string){return props.info.fields.find(f=>f.id===id)!;}
function conflicts(id:string) {
  const name=rows.value[0]?.cells.find(c=>c.field===id)?.value;
  if(props.info.task.kind!=='extract'||!name)return false;
  const item=props.ai.reviewTarget;
  return item?.extractors?.some(x=>x.name===name)||Object.hasOwn(item?.parameters ?? {},name)||
    rows.value[0]!.cells.some(c=>c.field!==id&&c.value===name);
}
const title=(id:string)=>{
  const [type,...key]=id.split('.');
  const parts:Record<string,string>={json:"JSON",query:tr("查询","Query"),path:tr("路径","Path"),headers:tr("请求头","Header"),form:tr("表单","Form")};
  return parts[type!]?parts[type!]+" · "+key.join("."):id;
};
function cellValue(value:unknown) {
  if(value===undefined)return tr("缺失","Missing");
  if(value==="")return '""';
  if(value!==null && typeof value==="object")return tr("类型不匹配","Type mismatch");
  return String(value);
}
function effective(id:string,value:string){
  if(!selected.value.includes(id))return props.ai.priorGenerationValue(id)??"—";
  if(edits.value[id]==="omit")return tr("不发送","Omit");
  if(edits.value[id]==="null")return "null";
  return cellValue(kind==="bind"?previewData.value?.[value]:value);
}
function drop(index:number) {
  rows.value.splice(index,1);
  included.value=included.value.filter(i=>i!==index).map(i=>i>index?i-1:i);
  props.ai.userEdited=true;
}
function cycle(){error.value="";props.ai.userEdited=true;}
// Read the current selection, not the array captured by the last render.
function toggle<T extends string | number>(values:T[], key:T, event:Event) {
  const at=values.indexOf(key);
  if ((event.target as HTMLInputElement).checked) {
    if (at<0) values.push(key);
  } else if (at>=0) values.splice(at,1);
  cycle();
}
function fieldInfo(id:string) {
  const f=props.info.fields.find(f=>f.id===id)!;
  const min=f.minimum??f.minLength,max=f.maximum??f.maxLength;
  return [t('generation.types.'+f.type),f.multipleOf!==undefined?t('generation.multiple',{n:f.multipleOf}):'', min!==undefined?'≥ '+min:'',max!==undefined?'≤ '+max:'',f.exclusiveMinimum!==undefined?'> '+f.exclusiveMinimum:'',f.exclusiveMaximum!==undefined?'< '+f.exclusiveMaximum:''].filter(Boolean).join(" · ");
}

async function apply(){
  if(busy.value)return;
  busy.value=true;error.value="";
  try {
    if(!checking.value){
      props.ai.checkGeneration?.(chosen.value,decisions.value);
      checking.value=true;
    } else if(!await props.ai.adoptGeneration(chosen.value,create,decisions.value))error.value=t("generation.stale");
  }
  catch (reason) {
    if(kind==="bind" && reason instanceof GenerationBindingError){
      error.value=t("generation.binding."+reason.reason,{column:reason.column,row:reason.row});
    }else {
      const code = reason instanceof Error ? reason.message : "";
      error.value=code==="ai-generation-bound-field"?t("generation.bound"):code==="ai-generation-duplicate"?tr("变量名重复，请改名或取消选择。","Rename or deselect duplicate variables."):
        code==="ai-source-changed"?t("generation.stale"):tr("请核对所选字段的类型、范围、重复值及场景。","Check types, constraints, duplicates and scenarios.");
    }
    checking.value=false;
  }
  finally {busy.value=false}
}
</script>
<template>
  <section class="ar-check fields-review" data-testid="ai-fields-review" @input="cycle">
    <div class="ar-title">
      <strong class="ar-main-title">{{checking ? tr("核对变更","Review changes"):t("generation."+kind)}}<template v-if="targetName"> · {{ targetName }}</template></strong>
      <small v-if="kind==='bind'">{{ai.generationDataset?.name}} · {{ai.generationDataset?.rows.length}}</small>
    </div>
    <template v-if="kind==='dataset'">
      <strong>{{tr("新数据集","New dataset")}} · {{included.length}} {{tr('行','rows')}} × {{selected.length}} {{tr('列','columns')}} · {{bytes}} / 32768 B</strong>
      <span v-if="badRows.length" class="ai-note is-warn" role="alert">
        {{ tr('请核对以下行的类型、范围、场景或重复值','Check type, constraints, scenario or duplicates in rows') }} · {{badRows.join(', ')}}
      </span>
      <div class="columns" v-if="!checking">
        <label v-for="key in allFields" :key="key"><input type="checkbox" :checked="selected.includes(key)" @change="toggle(selected,key,$event)" :value="key"/> {{field(key).column}}</label>
      </div>
      <div class="wide">
        <table class="ar-table dataset-grid">
          <thead><tr><th v-if="!checking">{{tr("选用","Use")}}</th><th>{{tr("场景","Type")}}</th>
            <th v-for="id in allFields.filter(f=>selected.includes(f))" :key="id">{{field(id).column}}<small>{{fieldInfo(id)}}</small></th>
            <th v-if="!checking">{{t('generation.remove')}}</th></tr></thead>
          <tbody><tr v-for="(row,index) in onScreen" :key="index">
            <td v-if="!checking"><input type="checkbox" :checked="included.includes(index)" @change="toggle(included,index,$event)" :value="index" :aria-label="String(index+1)"/></td>
            <td><select v-if="!checking" v-model="row.kind" :aria-label="tr('场景','Type')">
              <option v-for="type in ['valid','boundary','negative']" :key="type" :value="type">{{t('generation.'+type)}}</option>
            </select><span v-else>{{t('generation.'+row.kind)}}</span></td>
            <td v-for="id in allFields.filter(f=>selected.includes(f))" :key="id">
              <template v-for="c in row.cells.filter(c=>c.field===id)" :key="c.field">
                <a-input v-if="!checking" v-model:value="c.value" :aria-label="id" :maxlength="512"/>
                <span v-else>{{cellValue(c.value)}}</span>
              </template>
            </td>
            <td v-if="!checking"><a-button size="small" :disabled="rows.length===1" @click="drop(index)">{{t('generation.remove')}}</a-button></td>
          </tr></tbody>
        </table>
      </div>
      <p class="ai-note is-warn">{{tr("示例数据尚未在实际环境核实，采用后创建独立草稿。","Sample data is unverified. Applying creates a separate draft.")}}</p>
    </template>
    <template v-else>
      <div class="wide" :class="{ 'extract-list': kind==='extract' }">
        <table class="ar-table">
          <thead><tr><th>{{kind==='extract'?tr('响应路径','Response path'):tr('请求字段','Request field')}}</th>
            <th>{{kind==='extract'?tr('响应契约','Response contract'):t('generation.current')}}</th>
            <th>{{kind==='bind'?t('generation.column'):kind==='extract'?tr('变量名','Variable'):tr('采用后','After')}}</th>
            <th>{{tr("变更","Change")}}</th></tr></thead>
          <tbody><tr v-for="cell in onScreen[0]?.cells" :key="cell.field" class="field-row">
            <td v-if="kind==='extract'">
              <label class="extract-path">
                <input v-if="!checking" type="checkbox" :checked="selected.includes(cell.field)" @change="toggle(selected,cell.field,$event)" :value="cell.field"/>
                <span>{{title(cell.field)}}<small>{{fieldInfo(cell.field)}}</small></span>
              </label>
            </td>
            <td v-else><label><input v-if="!checking" type="checkbox" :checked="selected.includes(cell.field)" @change="toggle(selected,cell.field,$event)" :value="cell.field"/>
              {{title(cell.field)}} <small>{{fieldInfo(cell.field)}}</small></label></td>
            <td v-if="kind==='extract'">
              {{field(cell.field).responses?.join(' · ')||'—'}}
              <small data-testid="extract-example">{{examples?.has(cell.field) ? tr('示例','Example')+' '+examples.get(cell.field) : tr('无安全示例','No safe example')}}</small>
            </td>
            <td v-else>{{ai.priorGenerationValue(cell.field)??'—'}}</td>
            <td>
              <span v-if="checking || (kind==='request' && (!selected.includes(cell.field) || edits[cell.field]))">{{kind==='bind'?cell.value:effective(cell.field,cell.value)}}</span>
              <select v-else-if="kind==='bind'" v-model="cell.value" :aria-label="cell.field" :disabled="!selected.includes(cell.field)">
                <option v-for="column in info.columns" :key="column">{{column}}</option>
              </select>
              <a-input v-else v-model:value="cell.value" :aria-label="cell.field" :disabled="!selected.includes(cell.field) || (kind==='request' && !!edits[cell.field])" :maxlength="512"/>
            </td>
            <td>
              <small v-if="conflicts(cell.field)" class="ai-capsule is-warn">{{tr("同名","Duplicate name")}}</small>
              <span v-if="kind==='request' && !selected.includes(cell.field)">{{tr('保留','Keep')}}</span>
              <select v-else-if="kind==='extract'" v-model="edits[cell.field]" :disabled="checking || !selected.includes(cell.field)" :aria-label="tr('未提取时','If missing')">
                <option :value="undefined">{{tr("必需","Required")}}</option><option value="optional">{{tr('可选','Optional')}}</option>
              </select>
              <select v-else-if="kind==='request' && !cell.field.startsWith('path.')" v-model="edits[cell.field]" :disabled="checking || !selected.includes(cell.field)" :aria-label="tr('变更','Change')">
                <option :value="undefined">{{tr("设置值","Set")}}</option><option value="omit">{{tr("不发送","Omit")}}</option>
                <option v-if="cell.field.startsWith('json.')" value="null">null</option>
              </select>
              <span v-else>{{selected.includes(cell.field)?tr('替换','Replace'):tr('保留','Keep')}}</span>
            </td>
          </tr></tbody>
        </table>
      </div>
      <div class="ar-title"><strong>{{ kind==='bind'?tr('代入预览','Preview row'):kind==='extract'?tr("提取预览","Extraction preview"):tr("用例请求","Case request") }}</strong>
        <select v-if="kind==='bind'" :aria-label="tr('数据行','Data row')" v-model="chosenIndex">
          <option v-for="(_,i) in ai.generationDataset?.rows" :key="i" :value="i">{{tr('第 '+(i+1)+' 行','Row '+(i+1))}}</option>
        </select>
      </div>
      <dl class="ai-kv">
        <template v-for="c in rows[0]?.cells" :key="c.field">
          <dt>{{title(c.field)}}</dt>
          <dd>{{effective(c.field,c.value)}} <small v-if="!selected.includes(c.field)">{{tr('保留原值','Unchanged')}}</small>
            <small v-else-if="kind==='extract'">{{edits[c.field] ? tr('缺失时跳过写入，仍可读取低优先级同名变量','If absent, skip this write. A variable with lower priority may still be read.') : tr('必需，缺失则失败','Required, fail if missing')}} · {{tr('后续引用','Use downstream')}} <code v-text="'{{'+c.value+'}}'"/></small>
            <small v-else-if="kind==='bind'">{{ c.value===field(c.field).column?tr('与字段同名','Matching field name'):tr('列名不同，请核对含义','Different names, check the mapping') }}</small>
          </dd>
        </template>
      </dl>
      <p v-if="kind==='bind' && info.columns.some(c=>!usedColumns.has(c))">{{tr('未用列','Unused columns')}} · {{info.columns.filter(c=>!usedColumns.has(c)).join(' · ')}}</p>
      <p v-if="kind==='extract'" class="ai-note is-info">{{t('generation.scope')}}</p>
    </template>
    <p v-if="error" role="alert" class="ai-note is-warn">{{error}}</p>
    <div class="ar-foot">
      <span>{{ t('ai.selectedCount',{count:kind==='dataset'?included.length:selected.length}) }}</span>
      <a-button v-if="checking" type="text" :disabled="busy" @click="checking=false">{{tr("继续编辑","Keep editing")}}</a-button>
      <a-button v-else type="text" @click="$emit('regenerate')">{{tr("重新生成","Regenerate")}}</a-button>
      <a-button type="primary" :data-testid="checking?'ai-fields-confirm':'ai-fields-adopt'" :disabled="busy || !selected.length || !included.length || !!badRows.length || bytes>32768" @click="apply">
        {{checking?t(kind==='dataset'?'generation.draft':'generation.adopt'):tr('核对变更 →','Review changes →')}}</a-button>
    </div>
  </section>
</template>
<style scoped>
.wide{max-width:100%;overflow:auto}
.wide table{min-width:580px}
.wide .dataset-grid{table-layout:auto}
.extract-list{container-type:inline-size}
.extract-list .extract-path{display:flex;align-items:start;gap:8px}
.extract-path input{margin-top:3px;flex-shrink:0}
.extract-path span{min-width:0;overflow-wrap:anywhere}
.extract-list small{color:var(--text-muted);margin-top:3px}
.extract-list select{width:100%}
@container (max-width:600px) {
  .extract-list .ar-table{min-width:0;display:block}
  .extract-list .ar-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .extract-list tbody{display:block}
  .extract-list .field-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px 12px;padding:12px}
  .extract-list .field-row+.field-row{border-top:1px solid var(--border)}
  .extract-list .field-row td{min-width:0;border:0;padding:0}
}
@container (max-width:310px) {
  .extract-list .field-row{grid-template-columns:minmax(0,1fr)}
}
.dataset-grid th{min-width:95px}
.dataset-grid th:first-child{min-width:48px}
.columns{display:flex;flex-wrap:wrap;gap:14px}
.fields-review small{display:block}
.fields-review .ar-foot{border-top:1px solid var(--border);padding:14px 0;position:sticky;bottom:0;background:var(--panel)}
</style>
