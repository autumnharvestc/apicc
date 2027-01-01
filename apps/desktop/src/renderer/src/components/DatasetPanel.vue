<script setup lang="ts">
import AiDatasetSource from "./ai/AiDatasetSource.vue";
import RevisionLink from "./RevisionLink.vue";
import OnlineTestingDraftNotice from "./OnlineTestingDraftNotice.vue";
import { FileOutlined, EllipsisOutlined, PlusOutlined } from "@ant-design/icons-vue";
import ActionMenu from "./ActionMenu.vue";
import { computed, ref, watch, inject, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import type { DatasetAsset, JsonValue } from "@apitern/core";
import type { TestingStore } from "../stores/testing.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { LocalWorkspaceError } from "../../../shared/workspace-refresh.js";
const props = defineProps<{ testing: TestingStore; refreshingDisk?: boolean }>();
const { t } = useI18n();
const confirmDelete = (name: string) => window.confirm(t('editorActions.confirmDelete', { name }));
const page = ref(0); const format = computed({get: () => props.testing.importFormat, set: value => { props.testing.importFormat = value; }});
const content = computed({get: () => props.testing.importText, set: value => { props.testing.importText = value; }}); const error = ref(""); const exported = ref<{ format: "json" | "csv"; text: string } | null>(null);
const errorIsTyped = ref(false);
let actionSequence = 0;
const manageColumns = ref(false);
const dataset = computed(() => props.testing.dataset);
const columns = computed({
  get: () => props.testing.pendingDatasetColumns ?? "",
  set: (value: string) => { props.testing.pendingDatasetColumns = value || null; },
});
const resourceKey = computed(() => JSON.stringify([props.testing.view?.context.root, props.testing.view?.context.project, dataset.value?.id]));
const filter=ref(""), renaming=ref<string>(), newName=ref("");
const indexes=computed(()=>{
  const term=filter.value.trim().toLocaleLowerCase();
  return (dataset.value?.rows??[]).flatMap((row,i)=>!term||Object.values(row).some(v=>String(typeof v==="object"?JSON.stringify(v):v).toLocaleLowerCase().includes(term))?[i]:[]);
});
const pages=computed(()=>Math.max(1,Math.ceil(indexes.value.length/100)));
const rows=computed(()=>indexes.value.slice(page.value*100,page.value*100+100).map(index=>({index,row:dataset.value!.rows[index]!})));
watch(filter,()=>page.value=0,{flush:"sync"});
watch(pages,n=>page.value=Math.min(page.value,n-1));
const openUsage=inject<import("../../../shared/testing.js").OpenTestUsage|undefined>("openTestUsage",undefined);
const usages=computed(()=>{
  const view=props.testing.view, id=dataset.value?.id;
  if(!view || !id)return [];
  const bound=view.cases.flatMap(item=>(item.variants??[]).filter(v=>v.datasetId===id).map(v=>({
      title:item.name+" · "+(v.scope==="base"?t("testWorkbench.baseCase"):v.scope),caseId:item.caseId,locator:item.locator,scope:v.scope})));
  const plans=new Map((view.stressLinks??[]).filter(p=>bound.some(c=>p.apiId===c.locator.apiId&&p.collectionId===c.locator.collectionId&&p.caseId===c.caseId)).map(p=>[p.id,p.name]));
  return [...bound.map(c=>({title:c.title,go:()=>openUsage?.("case",c.caseId,c)})),
    ...view.suites.filter(s=>s.datasetId===id).map(s=>({title:t('testing.suites')+" / "+s.name,go:()=>openUsage?.("suite",s.id)})),
    ...Array.from(plans,([key,label])=>({title:t("nav.stress")+" / "+label,go:()=>openUsage?.("stress",key)}))];
});
function preventDelete(){if(usages.value.length){showUsage.value=true;return true;}return false}
const showUsage=ref(false);
watch(resourceKey, () => { page.value = 0; manageColumns.value = false; error.value = ""; errorIsTyped.value = false; exported.value = null; }, { immediate: true });
watch(() => dataset.value?.rows.length, () => { page.value = Math.min(page.value, pages.value - 1); });
watch(() => props.testing.saveFailure, (failure) => { if (!failure && errorIsTyped.value) { error.value = ""; errorIsTyped.value = false; } });
let exportGeneration = 0, importGeneration = 0;
const importMode = ref("replace");
const sourceError = ref("");
const sourceFile = ref<HTMLInputElement>();
type Checkpoint=Pick<DatasetAsset,"columns"|"rows"> & {errors?:Record<string,string>};
const undo = ref<Checkpoint>();
const snapshot=():Checkpoint=>JSON.parse(JSON.stringify({rows:dataset.value?.rows,columns:dataset.value?.columns,errors:props.testing.invalidCells}));
const defaults=ref(new Map<string,ValueKind>());
function setDefault(name:string,kind:string){ if(kind)defaults.value.set(name,kind as ValueKind);else defaults.value.delete(name); }
const renameInput=ref<HTMLInputElement>();
let renameOrigin:HTMLElement|null=null;
async function startRename(event:MouseEvent,column:string){
  renameOrigin=event.currentTarget as HTMLElement;
  renaming.value=newName.value=column;
  showUsage.value=true;
  await nextTick();
  renameInput.value?.select();
  renameInput.value?.focus();
}
function rename(){
  const from=renaming.value,to=newName.value.trim(),d=dataset.value;
  if(!d||props.testing.readOnly||from===undefined||!d.columns.includes(from))return;
  if(!to || (from!==to && (d.columns.includes(to)||d.rows.some(r=>Object.hasOwn(r,to))))){error.value=t('testing.columnInvalid'); return;}
  const prev=snapshot();
  d.rows=d.rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k===from?to:k,v])));
  d.columns=d.columns.map(k=>k===from?to:k);
  const kind=defaults.value.get(from);
  if(kind){defaults.value.delete(from);defaults.value.set(to,kind)}
  props.testing.pendingDatasetColumns=null;
  undo.value=prev;cancelRename();
}
function cancelRename(){
  renaming.value=undefined;error.value="";
  const origin=renameOrigin;
  renameOrigin=null;
  void nextTick(()=>{ if(origin?.isConnected)origin.focus(); });
}
function dropColumn(name:string){
  const d=dataset.value;
  if(!d||props.testing.readOnly||!d.columns.includes(name))return;
  if(d.rows.some(r=>Object.hasOwn(r,name)) && !window.confirm(t("testAssets.removeColumns",{names:name})))return;
  const prev=snapshot();
  d.rows=d.rows.map(r=>Object.fromEntries(Object.entries(r).filter(([k])=>k!==name)));
  d.columns=d.columns.filter(k=>k!==name);
  defaults.value.delete(name);undo.value=prev;
}
async function firstError(){
  const key=Object.keys(props.testing.invalidCells)[0];if(!key)return;
  filter.value="";page.value=Math.floor(JSON.parse(key)[0]/100);
  await nextTick();document.querySelector<HTMLInputElement>('[data-testid=dataset-panel] input[aria-invalid=true]')?.focus();
}

const importPreviewLimit = 100;
const projection = computed(() => {
  const preview = props.testing.importPreview;
  if (!preview || !dataset.value) return null;
  const append = importMode.value === "append";
  const columns = new Set([...preview.columns,...(append ? dataset.value.columns : [])]).size;
  const after = preview.rows.length + (append ? dataset.value.rows.length : 0);
  return {before:dataset.value.rows.length, after, columns, oversized:columns>256 || after>10000};
});
function invalidateExport() { exportGeneration++; exported.value = null; }
function invalidateSource() {
  importGeneration++;
  sourceError.value = "";
  props.testing.invalidateImport();
}
function cancelImport() {
  invalidateSource();
  content.value = "";
  importMode.value = "replace";
  if (sourceFile.value) sourceFile.value.value = "";
}

function restore() {
  if (props.testing.readOnly || !dataset.value || !undo.value) return;
  const {errors,...data}=undo.value;Object.assign(dataset.value,data);props.testing.invalidCells=errors??{};defaults.value.clear();filter.value="";
  undo.value = undefined;
}
function applyImport() {
  if (!projection.value || projection.value.oversized || props.testing.readOnly) return;
  const previous = dataset.value && JSON.parse(JSON.stringify({columns:dataset.value.columns, rows:dataset.value.rows}));
  props.testing.applyImport(importMode.value === "append");
  undo.value = previous;
  cancelImport(); page.value = 0;
}
async function loadSource(load: () => Promise<void>) {
  const ticket = ++importGeneration;
  sourceError.value = "";
  try { await load(); }
  catch (failure) {
    if (ticket !== importGeneration) return;
    const message = diskErrorMessage(failure,t).replace(/^.*?Error invoking remote method ['"][^'"]+['"]:\s*/i,"").replace(/^Error:\s*/,"");
    sourceError.value = message.split("\n")[0] || t("quality.invalid");
  }
}
watch([format, content], invalidateSource, {flush:"sync"});
watch([dataset, resourceKey, () => props.testing.view?.context.revision], () => {
  defaults.value.clear();showUsage.value=false;filter.value="";renaming.value=undefined;undo.value = undefined; invalidateSource(); importMode.value = "replace";
  if (sourceFile.value) sourceFile.value.value = "";
}, {flush:"sync"});
watch([format,resourceKey, () => props.testing.view?.context.revision, () => props.testing.current, content], invalidateExport, {flush:"sync"});
watch(() => [dataset.value, props.testing.invalidCells, props.testing.pendingDatasetColumns], () => { undo.value = undefined; invalidateSource(); invalidateExport(); }, { deep: true, flush: 'sync' });

async function attempt(operation: () => unknown | Promise<unknown>) {
  const key = resourceKey.value, request = ++actionSequence;
  try { await operation(); if (request === actionSequence && key === resourceKey.value) { error.value = ""; errorIsTyped.value = false; } }
  catch (failure) {
    if (request !== actionSequence || key !== resourceKey.value) return;
    error.value = String(failure).includes("version_conflict")
      ? operation === exportData ? t("quality.refresh") : props.testing.error === "onlineTesting.saveBlocked" ? "" : t("onlineTesting.changed")
      : diskErrorMessage(failure, t);
    errorIsTyped.value = failure instanceof LocalWorkspaceError;
  }
}
function field(key: "name" | "description", value: string) { if (!props.testing.readOnly && dataset.value) dataset.value[key] = value; }
function applyColumns() {
  if (props.testing.readOnly || !dataset.value) return;
  const names = columns.value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  if (!names.length || dataset.value.columns.length+names.length > 256 || new Set(names).size !== names.length || names.some(name=>dataset.value!.columns.includes(name))) { error.value = t("testing.columnInvalid"); return; }
  const prev=snapshot();
  dataset.value.columns.push(...names); manageColumns.value=false; props.testing.pendingDatasetColumns = null;undo.value=prev; error.value = ""; errorIsTyped.value = false;
}
type ValueKind = "string" | "number" | "boolean" | "null" | "json" | "missing";
const kinds: ValueKind[] = ["string", "number", "boolean", "null", "json", "missing"];
function kindOf(row: Record<string, JsonValue>, column: string): ValueKind {
  if (!Object.hasOwn(row, column)) return "missing";
  const value = row[column];
  return value === null ? "null" : typeof value === "object" ? "json" : typeof value as ValueKind;
}
const columnKinds = computed(() => {
  const result = new Map<string, ValueKind | "mixed">();
  for (const row of dataset.value?.rows ?? []) {
    for (const column of Object.keys(row)) {
      const kind = kindOf(row, column), known = result.get(column);
      result.set(column, known && known !== kind ? "mixed" : kind);
    }
  }
  return result;
});
function nestedSummary(value: JsonValue | undefined) {
  return Array.isArray(value) ? t("testing.importArray", { count: value.length })
    : t("testing.importObject", { count: Object.keys(value ?? {}).length });
}
function cellText(row: Record<string, JsonValue>, column: string) {
  if (!Object.hasOwn(row, column)) return "";
  return typeof row[column] === "string" ? row[column] : JSON.stringify(row[column]);
}
const cellKey = (index: number, column: string) => JSON.stringify([index, column]);
function writeCell(index: number, column: string, value: JsonValue | undefined) {
  if (props.testing.readOnly || !dataset.value) return;
  const at = index;
  const row = { ...dataset.value.rows[at], [column]: value ?? null };
  if (value === undefined) delete row[column];
  dataset.value.rows[at] = row;
  delete props.testing.invalidCells[cellKey(index,column)];
  error.value = "";
}
function cell(index: number, column: string, text: string) {
  if (props.testing.readOnly || !dataset.value) return;
  const original = kindOf(dataset.value.rows[index]!, column);
  const type = original === "missing" ? defaults.value.get(column) ?? columnKinds.value.get(column) : original;
  try {
    let value: JsonValue;
    if (type === "string" || !type || type === "mixed") value = text;
    else {
      value = JSON.parse(text) as JsonValue;
      if (type === "number" && (typeof value !== "number" || !Number.isFinite(value))
        || type === "boolean" && typeof value !== "boolean" || type === "null" && value !== null
        || type === "json" && (value === null || typeof value !== "object")) throw Error();
    }
    writeCell(index, column, value);
  } catch { props.testing.invalidCells[cellKey(index,column)] = text; }
}
function changeType(index: number, column: string, type: ValueKind) {
  const row = dataset.value?.rows[index];
  if (!row || type === kindOf(row, column)) return;
  const text = props.testing.invalidCells[cellKey(index,column)] ?? cellText(row, column) ?? "";
  if (type === "number" || type === "boolean" || type === "json") {
    writeCell(index, column, type === "number" ? 0 : type === "boolean" ? false : {});
    if (text) cell(index, column, text);
  } else writeCell(index, column, type === "string" ? text : type === "null" ? null : undefined);
}
function paste(event:ClipboardEvent,start:number,column:string){
  const d=dataset.value,raw=event.clipboardData?.getData("text/plain");
  if(!raw || !d || props.testing.readOnly || !/[\n\t]/.test(raw))return;
  event.preventDefault();
  const records=raw.replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n").map(line=>line.split("\t"));
  const left=d.columns.indexOf(column),visible=indexes.value.slice(indexes.value.indexOf(start),indexes.value.indexOf(start)+records.length);
  if((filter.value.trim() && visible.length!==records.length)||start+records.length>10000||records.some(r=>r.length+left>d.columns.length)){
    error.value=t("quality.pasteLimit");return;
  }
  const prev=snapshot(), updates=[...d.rows];
  const invalid={...props.testing.invalidCells},types=columnKinds.value;
  records.forEach((record,y)=>{
    const index=visible[y]??start+y, row={...updates[index]};
    record.forEach((value,x)=>{
      const key=d.columns[left+x]!,kind=kindOf(row,key),type=kind==="missing"?defaults.value.get(key)??types.get(key):kind;
      try{
        const v=type && type!=="string" && type!=="mixed" ? JSON.parse(value):value;
        if(type==="null"?v!==null:type==="json"?v===null||typeof v!=="object":type==="number"?!Number.isFinite(v):type==="boolean"?typeof v!=="boolean":false)throw Error();
        Object.defineProperty(row,key,{value:v,writable:true,configurable:true,enumerable:true});
        delete invalid[cellKey(index,key)];
      }catch{invalid[cellKey(index,key)]=value;}
    });
    updates[index]=row;
  });
  d.rows=updates;props.testing.invalidCells=invalid;error.value="";undo.value=prev;
}
function addRow() { if (!props.testing.readOnly && dataset.value && dataset.value.rows.length < 10000) { filter.value="";dataset.value.rows.push({}); page.value = pages.value - 1; } }
function removeRow(index: number) {
  if (props.testing.readOnly || !dataset.value) return;
  const at = index;
  const prev=snapshot();dataset.value.rows.splice(at, 1);
  props.testing.invalidCells = Object.fromEntries(Object.entries(props.testing.invalidCells).flatMap(([key,value]) => {
    const [row,column] = JSON.parse(key) as [number,string];
    return row === at ? [] : [[JSON.stringify([row > at ? row - 1 : row,column]), value]];
  }));undo.value=prev;
}
async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]; if (!file || props.testing.readOnly) return;
  props.testing.invalidateImport();
  (event.target as HTMLInputElement).value = "";
  if (file.size > 10 * 1024 * 1024) throw new Error(t("testing.sourceLimit"));
  const id = dataset.value?.id; const context = props.testing.view?.context;
  const ticket = importGeneration;
  const bytes = await file.arrayBuffer();
  if (ticket !== importGeneration) return;
  if (id !== dataset.value?.id || context !== props.testing.view?.context) return;
  content.value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  format.value = file.name.toLowerCase().endsWith(".csv") ? "csv" : "json";
}
async function exportData() {
  const ticket = ++exportGeneration;
  const exportedFormat = format.value;
  const result = await props.testing.exportDataset(exportedFormat);
  if (result === null || ticket !== exportGeneration || props.testing.dirty) return;
  exported.value = { format: exportedFormat, text: result };
}
function download() {
  if (!exported.value || !dataset.value || props.testing.dirty || !props.testing.current) return;
  const url = URL.createObjectURL(new Blob([exported.value.text], { type: exported.value.format === "json" ? "application/json" : "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${dataset.value.name || 'dataset'}.${exported.value.format}`; anchor.click(); URL.revokeObjectURL(url);
}
</script>
<template>
  <section class="dataset-panel asset-detail" data-testid="dataset-panel">
    <header v-if="dataset" class="asset-heading">
      <h2>{{ dataset.name }}</h2>
      <span class="saved-state" :data-tone="testing.dirty ? 'dirty' : 'saved'">{{ t(testing.dirty ? 'testing.unsaved' : 'testAssets.saved') }}</span>
      <span class="region-count">{{ t('testAssets.rowCount', { rows: t('quality.datasetRows', dataset.rows.length), columns: t('quality.datasetColumns', dataset.columns.length) }) }}</span>
      <div class="asset-actions"><AiDatasetSource v-if="!testing.readOnly" :disabled="testing.busy || refreshingDisk" /><RevisionLink kind="dataset" :asset-id="dataset.id" />
<button v-if="undo" data-testid="dataset-undo" :disabled="testing.readOnly || testing.busy || testing.pendingDatasetColumns !== null" @click="restore">{{ t('quality.undo') }}</button><button class="primary" data-testid="dataset-save" :disabled="!testing.assetDirty || testing.readOnly || refreshingDisk || testing.busy || !!testing.diskConflict || testing.pendingDatasetColumns !== null || Object.keys(testing.invalidCells).length > 0 || (!!error && !errorIsTyped)"
        @click="attempt(() => testing.save())">{{ t(testing.detached ? 'onlineTesting.saveDataset' : 'testAssets.saveDataset') }}</button>
        <ActionMenu test-id="dataset-more" :label="t('requestWorkbench.more')" :items="[
          {key:'columns',label:t('testAssets.columns'),disabled:testing.readOnly}, {key:'clear',label:t('testAssets.clear')},
          {key:'delete',label:t('testing.remove'),disabled:testing.readOnly || refreshingDisk || testing.creating || testing.busy || !!testing.diskConflict,danger:true}]"
          @select="key => key === 'columns' ? manageColumns = !manageColumns : attempt(() => key === 'clear' ? testing.select('dataset', '') : preventDelete() || testing.remove(confirmDelete))"><EllipsisOutlined /></ActionMenu>
      </div>
    </header>
    <OnlineTestingDraftNotice v-if="testing.online" :testing="testing" kind="dataset" />
    <p v-if="error || testing.error" class="error" role="alert">{{ testing.saveFailure ? t(`diskRefresh.error.${testing.saveFailure.reason}`) : error || (testing.error === "workbenchPosition.unavailable" || testing.error === "onlineTesting.saveBlocked" ? t(testing.error) : testing.error) }}</p>
    <div v-if="!dataset" class="empty-state">
      <FileOutlined />
      <h2>{{ t('testAssets.pickDataset') }}</h2>
      <p>{{ t('testAssets.chooseDataset') }}</p>
      <button v-if="!testing.readOnly" class="primary empty-action" data-testid="dataset-create" @click="attempt(() => testing.newDataset(t('testing.newDataset')))"><PlusOutlined /> {{ t('testing.newDataset') }}</button>
    </div>
    <div v-else class="editor-scroll">
      <div v-if="usages.length" class="references"><button data-testid="dataset-usage" @click="showUsage=!showUsage">{{ t('quality.used',{n:usages.length}) }}</button>
        <template v-if="showUsage"><button v-for="(u,i) in usages" :key="i" @click="u.go">{{u.title}}</button></template></div>
      <div class="form-card"><label>{{ t('testing.name') }}<input :value="dataset.name" :disabled="testing.readOnly" data-testid="dataset-name" @input="field('name', ($event.target as HTMLInputElement).value)" /></label>
      <label>{{ t('testing.description') }}<input :value="dataset.description" :disabled="testing.readOnly" @input="field('description', ($event.target as HTMLInputElement).value)" /></label>
      </div><div class="form-card data-table">
      <div class="section-heading"><div class="section-title"><h3>{{ t('testingUi.dataTable') }}</h3><span class="section-count">{{ t('quality.datasetRows',dataset.rows.length) }}</span></div><button :disabled="testing.readOnly || dataset.rows.length >= 10000" @click="addRow"><PlusOutlined /> {{ t('testing.addRow') }}</button></div>
      <div class="tools"><input type="search" data-testid="dataset-filter" :aria-label="t('quality.findRow')" :placeholder="t('quality.findRow')" v-model="filter">
        <button v-if="Object.keys(testing.invalidCells).length" @click="firstError">{{t("quality.locate")}}</button>
        <button :disabled="testing.readOnly || testing.pendingDatasetColumns!==null || !!Object.keys(testing.invalidCells).length" @click="manageColumns=true">{{t('quality.columns')}}</button></div>
      <div v-if="renaming!==undefined" class="tools" @keydown.esc.stop.prevent="cancelRename"><input ref="renameInput" data-testid="dataset-column-name" :aria-label="t('quality.renameColumn')" v-model="newName" @keydown.enter.prevent="rename"/>
        <button data-testid="dataset-column-apply" @click="rename">{{t('quality.renameColumn')}}</button><button @click="cancelRename">{{t('quality.cancel')}}</button>
        <small>{{ t("quality.scripts") }}</small></div>
      <div v-if="manageColumns || !dataset.columns.length" class="column-editor"><label>{{ t('quality.columns') }}<textarea :aria-label="t('testing.columns')" v-model="columns" :disabled="testing.readOnly" rows="2" /></label><button :disabled="testing.readOnly" @click="applyColumns">{{t("quality.add")}}</button><button @click="columns='';manageColumns=false;error=''">{{t("quality.cancel")}}</button></div>
      <div class="table-scroll"><table><thead><tr><th>{{ t('testAssets.row') }}</th><th v-for="column in dataset.columns" :key="column">{{ column }}
        <select :aria-label="t('quality.defaultType',{name:column})" :disabled="testing.readOnly" :value="defaults.get(column)??''" @change="setDefault(column,($event.target as HTMLSelectElement).value)">
          <option value="">{{ t('testAssets.types.' + (columnKinds.get(column) ?? 'missing')) }}</option><option v-for="k in kinds.filter(k=>k!=='missing')" :value="k" :key="k">{{t('testAssets.types.'+k)}}</option>
        </select>
        <span v-if="!testing.readOnly && testing.pendingDatasetColumns===null && !Object.keys(testing.invalidCells).length">
          <button data-testid="dataset-rename" :aria-label="t('quality.renameColumn')+' '+column" :title="t('quality.renameColumn')" @click="startRename($event,column)">✎</button>
          <button data-testid="dataset-drop" :aria-label="t('quality.remove')+' '+column" :title="t('quality.remove')" @click="dropColumn(column)">×</button>
        </span></th><th>{{ t('testingUi.actions') }}</th></tr></thead><tbody>
        <tr v-for="{row,index} in rows" :key="index" data-testid="dataset-row"><th>{{ index + 1 }}</th><td v-for="column in dataset.columns" :key="column"><div class="typed-cell">
        <input :aria-label="t('testingUi.cell', {row:index + 1, column})" :value="testing.invalidCells[cellKey(index,column)] ?? cellText(row,column)" :aria-invalid="Object.hasOwn(testing.invalidCells,cellKey(index,column)) || undefined" :placeholder="kindOf(row,column) === 'missing' ? t('testing.missing') : ''" :disabled="testing.readOnly" @paste="paste($event,index,column)" @input="cell(index,column,($event.target as HTMLInputElement).value)" @change="cell(index,column,($event.target as HTMLInputElement).value)" />
        <select :aria-label="t('testAssets.cellType', {row:index + 1, column})" :title="t('testAssets.types.' + kindOf(row,column))"
          :value="kindOf(row,column)" :disabled="testing.readOnly" @change="changeType(index,column,($event.target as HTMLSelectElement).value as ValueKind)">
          <option v-for="type in kinds" :key="type" :value="type">{{ t('testAssets.types.' + type) }}</option>
        </select></div><p class="error" v-if="Object.hasOwn(testing.invalidCells,cellKey(index,column))" role="alert">{{ t('testAssets.invalidCell', {row: index + 1, column, type:t('testAssets.types.' + (kindOf(row,column) === 'missing' ? columnKinds.get(column) : kindOf(row,column)))}) }}</p></td><td><button class="icon-button" :aria-label="t('testingUi.deleteRow', {row:index + 1})" :title="t('testingUi.deleteRow', {row:index + 1})" :disabled="testing.readOnly" @click="removeRow(index)">×</button></td></tr>
      </tbody></table></div>
      <div v-if="pages > 1" class="pagination"><button :aria-label="t('testingUi.previousPage')" :title="t('testingUi.previousPage')" :disabled="page === 0" @click="page--">‹</button><span>{{ page + 1 }} / {{ pages }} · {{ t('quality.datasetRows',dataset.rows.length) }}</span><button :aria-label="t('testingUi.nextPage')" :title="t('testingUi.nextPage')" data-testid="dataset-page-next" :disabled="page + 1 >= pages" @click="page++">›</button></div>
      <p v-if="!dataset.rows.length" class="hint">{{ t('testing.emptyDraft') }}</p>
      </div><details class="exchange form-card fold"><summary>{{ t('testing.importExport') }}</summary>
        <div class="exchange-controls"><label>{{ t('testingUi.format') }}<select v-model="format"><option>json</option><option>csv</option></select></label>
        <input :aria-label="t('testingUi.sourceFile')" ref="sourceFile" type="file" accept=".csv,.json" :disabled="testing.readOnly" @change="event => loadSource(() => readFile(event))" /></div>
        <textarea v-model="content" :disabled="testing.readOnly" rows="4" data-testid="dataset-import-content" :aria-label="t('testing.importContent')" />
        <button data-testid="dataset-import-preview" :disabled="testing.readOnly" @click="loadSource(() => testing.previewImport(format, content))">{{ t('testing.importPreview') }}</button>
        <button v-if="content || sourceError || testing.importPreview" data-testid="dataset-import-cancel" @click="cancelImport">{{ t('quality.cancel') }}</button>
        <div v-if="sourceError" role="alert" class="error">{{ t('quality.invalid') }}
          <details v-if="sourceError!==t('quality.invalid')"><summary>{{ t('quality.parseReason') }}</summary><p>{{ sourceError }}</p></details>
        </div>
        <template v-if="testing.importPreview && projection">
          <div class="exchange-controls"><select data-testid="dataset-import-mode" :aria-label="t('testing.applyImport')" v-model="importMode">
            <option value="replace">{{ t('quality.replace') }}</option><option value="append">{{ t('quality.append') }}</option>
          </select><span>{{ t('quality.changes',{before:t('quality.datasetRows',projection.before),after:t('quality.datasetRows',projection.after),columns:t('quality.datasetColumns',projection.columns)}) }}</span>
          <span v-if="projection.oversized" class="error" role="alert">{{ t('quality.limit') }}</span></div>
          <p v-if="testing.importPreview.rows.length > importPreviewLimit" role="status" data-testid="dataset-import-limit">
            {{ t(importMode === 'append' ? 'testing.importAppendLimit' : 'testing.importReplaceLimit', { count: testing.importPreview.rows.length, limit: importPreviewLimit }) }}
          </p>
          <div class="table-scroll import-table"><table data-testid="dataset-import-table"><thead><tr><th>#</th><th v-for="column in testing.importPreview.columns" :key="column">{{ column }}</th></tr></thead><tbody><tr v-for="(row,index) in testing.importPreview.rows.slice(0,importPreviewLimit)" :key="index"><th>{{ index + 1 }}</th><td v-for="column in testing.importPreview.columns" :key="column" :title="t('testAssets.types.' + kindOf(row, column))">
            <span v-if="!Object.hasOwn(row, column)" class="hint">{{ t('testing.missing') }}</span>
            <details v-else-if="kindOf(row, column) === 'json'"><summary>{{ nestedSummary(row[column]) }}</summary><code>{{ JSON.stringify(row[column]) }}</code></details>
            <span v-else>{{ row[column] === '' ? '""' : cellText(row, column) }}</span>
          </td></tr></tbody></table></div><button data-testid="dataset-import-apply" :disabled="testing.readOnly || projection.oversized || testing.pendingDatasetColumns !== null || Object.keys(testing.invalidCells).length > 0" @click="applyImport">{{ t('testing.applyImport') }}</button></template>
        <button :title="t('testing.exportSaved')" :disabled="testing.dirty" @click="attempt(exportData)">{{ t('testing.exportPreview') }}</button>
        <p class="hint">{{ t('testing.csvHint') }}</p>
        <template v-if="exported"><p>{{ t('quality.download',{format:exported.format.toUpperCase(),rows:t('quality.datasetRows',dataset.rows.length)}) }}</p><textarea :aria-label="t('testingUi.exportContent')" :value="exported.text" readonly rows="4" /><button @click="download">{{ t('testing.download') }}</button></template>
      </details>
    </div>
  </section>
</template>
<style scoped>

.toolbar{display:flex;align-items:center;gap:10px;flex:none;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--border)}.toolbar strong{flex:1;font-size:17px;min-width:90px}.dirty-badge{color:var(--text-muted);background:var(--subtle);border:1px solid var(--border);border-radius:20px;padding:3px 9px;font-size:12px}
.editor-scroll{flex:1;min-height:100px;overflow:auto;display:flex;flex-direction:column;gap:14px;padding:2px}.form-card{flex:none;min-width:0;padding:16px;background:var(--bg);border:1px solid var(--border);border-radius:10px;box-shadow:var(--panel-shadow)}h3{font-size:14px;margin:0 0 14px;color:var(--text)}.form-card>label{margin:10px 0}label{display:flex;gap:10px;align-items:center;font-size:13px;min-width:0}label input:not([type=checkbox]){flex:1;min-width:0}input,textarea,select{background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:var(--control-radius);padding:7px 9px;box-sizing:border-box;font:inherit;max-width:100%}textarea{width:100%;font-family:var(--font-mono);resize:vertical}select[multiple]{min-width:180px}input[type=checkbox]{accent-color:var(--accent);flex:none}button{color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:var(--control-radius);padding:7px 12px;min-height:32px;cursor:pointer;font:inherit;white-space:nowrap}button:hover:not(:disabled){border-color:var(--accent);background:var(--active-weak)}button.primary{color:var(--accent);background:var(--active-weak);border-color:var(--accent);font-weight:600}button:disabled,input:disabled,select:disabled,textarea:disabled{opacity:.55;cursor:default}summary{cursor:pointer;font-weight:600;padding:8px 0;overflow-wrap:anywhere}details[open]>summary{margin-bottom:10px}.hint{color:var(--text-muted);font-size:12px;line-height:1.6;margin:8px 0}.error{color:var(--fail);overflow-wrap:anywhere;margin:0}.empty-state{color:var(--text-muted);text-align:center;padding:40px 12px}.table-scroll{overflow:auto;max-width:100%;max-height:45vh;flex:none;border:1px solid var(--border);border-radius:var(--radius-md);margin:10px 0}table{border-collapse:separate;border-spacing:0;min-width:100%;font-size:12px}th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--border);vertical-align:top}thead th{position:sticky;top:0;background:var(--subtle);z-index:1;white-space:nowrap;color:var(--text-muted);font-weight:600}tbody tr:last-child>*{border-bottom:0}tbody tr:hover{background:var(--hover)}tbody th{font-weight:500}td{overflow-wrap:anywhere}p{line-height:1.6}
.dataset-panel{height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;padding:16px;box-sizing:border-box;gap:12px;background:var(--panel);color:var(--text)}.pagination,.exchange-controls{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pagination{font-size:12px;color:var(--text-muted)}.exchange-controls{margin:8px 0 12px}.exchange-controls input{min-width:0;flex:1}.exchange>button{margin:8px 8px 0 0}.icon-button{padding:4px 10px;font-size:18px}td input{min-width:160px;width:100%}.import-table code{display:block;min-width:110px;max-width:360px;max-height:160px;overflow:auto;white-space:pre;font:12px/1.6 var(--font-mono)}.exchange>p{font-size:12px}@media(max-width:650px){.dataset-panel{padding:10px}.form-card{padding:12px}.form-card>label{align-items:stretch;flex-direction:column}.exchange-controls{align-items:stretch;flex-direction:column}}
.tools,.references{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-block:6px}.tools input{width:min(250px,100%)}.data-table th button,.data-table th select{border:0;background:transparent;padding:2px 4px;color:var(--text-muted);height:24px;width:auto}.data-table th{white-space:nowrap}
</style>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.dataset-panel { height:auto; min-height:100%; background:var(--bg); overflow:visible; }
.editor-scroll { flex:none; min-height:0; overflow:visible; }
.data-table { padding-top:12px; }
.asset-heading h2,.error { min-width:0; max-width:100%; overflow-wrap:anywhere; }
.asset-actions,.exchange-controls,.column-editor { flex-wrap:wrap; min-width:0; max-width:100%; }
.asset-actions button,.exchange-controls input,.column-editor textarea { max-width:100%; white-space:normal; overflow-wrap:anywhere; }
th small { display:block; color:var(--text-muted); font-weight:400; }
.typed-cell { display:grid; grid-template-columns:minmax(0,1fr) 22px; align-items:center; gap:4px; min-width:122px; }
.typed-cell input, .typed-cell select { width:100%; min-width:0; height:24px; }
.typed-cell input { padding:2px 7px; line-height:18px; }
.typed-cell select { opacity:.8; padding:0; transition:opacity var(--dur-fast) var(--ease-std); }
.typed-cell:hover select, .typed-cell:focus-within select { opacity:1; }
.table-scroll table { width:100%; }
.data-table .icon-button { min-height:0; height:24px; padding:0 6px; color:var(--text-muted); background:transparent; border-color:transparent; box-shadow:none; }
.data-table .icon-button:hover:not(:disabled) { background:var(--hover); border-color:var(--border); color:var(--fail); }
.column-editor { margin:6px 0; }
.column-editor label { display:grid; grid-template-columns:minmax(54px,auto) minmax(0,1fr); gap:12px; align-items:start; }
/* 分区标题：小号分组标签 + 行数 + 批量动作 */
.section-title { display:flex; align-items:center; gap:8px; min-width:0; }
.section-count { font-size:var(--font-size-xs); font-weight:500; font-variant-numeric:tabular-nums; color:var(--text-muted); background:var(--subtle); border:1px solid var(--border); border-radius:var(--radius-full); padding:0 7px; line-height:1.7; }
.asset-detail .section-heading button { display:inline-flex; align-items:center; gap:4px; }
/* 导入 / 导出为次级折叠区，原始内容保持原样可查 */
.import-table code { font-family:var(--font-mono); font-size:var(--font-size-xs); color:var(--text-secondary); background:var(--subtle); border-radius:var(--radius-xs); padding:1px 4px; }
.empty-action { display:inline-flex; align-items:center; gap:4px; margin-top:14px; }
</style>
