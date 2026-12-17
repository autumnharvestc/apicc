<script setup lang="ts">
import { FileOutlined, EllipsisOutlined, PlusOutlined } from "@ant-design/icons-vue";
import ActionMenu from "./ActionMenu.vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { DatasetAsset, JsonValue } from "@apicc/core";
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
  get: () => props.testing.pendingDatasetColumns ?? dataset.value?.columns.join("\n") ?? "",
  set: (value: string) => { props.testing.pendingDatasetColumns = value === dataset.value?.columns.join("\n") ? null : value; },
});
const resourceKey = computed(() => JSON.stringify([props.testing.view?.context.root, props.testing.view?.context.project, dataset.value?.id]));
const pages = computed(() => Math.max(1, Math.ceil((dataset.value?.rows.length ?? 0) / 100)));
const rows = computed(() => dataset.value?.rows.slice(page.value * 100, page.value * 100 + 100) ?? []);
watch(resourceKey, () => { page.value = 0; manageColumns.value = false; error.value = ""; errorIsTyped.value = false; exported.value = null; }, { immediate: true });
watch(() => dataset.value?.rows.length, () => { page.value = Math.min(page.value, pages.value - 1); });
watch(() => props.testing.saveFailure, (failure) => { if (!failure && errorIsTyped.value) { error.value = ""; errorIsTyped.value = false; } });
let exportGeneration = 0, importGeneration = 0;
const importMode = ref("replace");
const sourceError = ref("");
const sourceFile = ref<HTMLInputElement>();
const undo = ref<Pick<DatasetAsset,"columns"|"rows">>();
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
  Object.assign(dataset.value, undo.value);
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
  undo.value = undefined; invalidateSource(); importMode.value = "replace";
  if (sourceFile.value) sourceFile.value.value = "";
}, {flush:"sync"});
watch([format,resourceKey, () => props.testing.view?.context.revision, () => props.testing.current, content], invalidateExport, {flush:"sync"});
watch(() => [dataset.value, props.testing.invalidCells, props.testing.pendingDatasetColumns], () => { undo.value = undefined; invalidateSource(); invalidateExport(); }, { deep: true, flush: 'sync' });

async function attempt(operation: () => unknown | Promise<unknown>) {
  const key = resourceKey.value, request = ++actionSequence;
  try { await operation(); if (request === actionSequence && key === resourceKey.value) { error.value = ""; errorIsTyped.value = false; } }
  catch (failure) { if (request === actionSequence && key === resourceKey.value) { error.value = String(failure).includes("version_conflict") ? t("quality.refresh") : diskErrorMessage(failure, t); errorIsTyped.value = failure instanceof LocalWorkspaceError; } }
}
function field(key: "name" | "description", value: string) { if (!props.testing.readOnly && dataset.value) dataset.value[key] = value; }
function applyColumns() {
  if (props.testing.readOnly || !dataset.value) return;
  const names = columns.value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  if (names.length > 256 || new Set(names).size !== names.length) { error.value = t("testing.columnInvalid"); return; }
  const removed = dataset.value.columns.filter(column => !names.includes(column));
  if (removed.some(column => dataset.value!.rows.some(row => Object.hasOwn(row, column)))) {
    if (!window.confirm(t("testAssets.removeColumns", { names: removed.join(", ") }))) return;
    dataset.value.rows = dataset.value.rows.map(row => Object.fromEntries(Object.entries(row).filter(([column]) => names.includes(column))));
  }
  props.testing.invalidCells = Object.fromEntries(Object.entries(props.testing.invalidCells).filter(([key]) => names.includes(JSON.parse(key)[1])));
  dataset.value.columns = names; props.testing.pendingDatasetColumns = null; error.value = ""; errorIsTyped.value = false;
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
function cellText(row: Record<string, JsonValue>, column: string) {
  if (!Object.hasOwn(row, column)) return "";
  return typeof row[column] === "string" ? row[column] : JSON.stringify(row[column]);
}
const cellKey = (index: number, column: string) => JSON.stringify([page.value * 100 + index, column]);
function writeCell(index: number, column: string, value: JsonValue | undefined) {
  if (props.testing.readOnly || !dataset.value) return;
  const at = page.value * 100 + index;
  const row = { ...dataset.value.rows[at], [column]: value ?? null };
  if (value === undefined) delete row[column];
  dataset.value.rows[at] = row;
  delete props.testing.invalidCells[cellKey(index,column)];
  error.value = "";
}
function cell(index: number, column: string, text: string) {
  if (props.testing.readOnly || !dataset.value) return;
  const original = kindOf(dataset.value.rows[page.value * 100 + index]!, column);
  const type = original === "missing" ? columnKinds.value.get(column) : original;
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
  const row = dataset.value?.rows[page.value * 100 + index];
  if (!row || type === kindOf(row, column)) return;
  const text = props.testing.invalidCells[cellKey(index,column)] ?? cellText(row, column) ?? "";
  if (type === "number" || type === "boolean" || type === "json") {
    writeCell(index, column, type === "number" ? 0 : type === "boolean" ? false : {});
    if (text) cell(index, column, text);
  } else writeCell(index, column, type === "string" ? text : type === "null" ? null : undefined);
}
function addRow() { if (!props.testing.readOnly && dataset.value && dataset.value.rows.length < 10000) { dataset.value.rows.push({}); page.value = pages.value - 1; } }
function removeRow(index: number) {
  if (props.testing.readOnly || !dataset.value) return;
  const at = page.value * 100 + index;
  dataset.value.rows.splice(at, 1);
  props.testing.invalidCells = Object.fromEntries(Object.entries(props.testing.invalidCells).flatMap(([key,value]) => {
    const [row,column] = JSON.parse(key) as [number,string];
    return row === at ? [] : [[JSON.stringify([row > at ? row - 1 : row,column]), value]];
  }));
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
      <span class="region-count">{{ t('testAssets.rowCount', { rows: dataset.rows.length, columns: dataset.columns.length }) }}</span>
      <div class="asset-actions"><button v-if="undo" data-testid="dataset-undo" :disabled="testing.readOnly || testing.busy || testing.pendingDatasetColumns !== null || Object.keys(testing.invalidCells).length > 0" @click="restore">{{ t('quality.undo') }}</button><button class="primary" data-testid="dataset-save" :disabled="!testing.assetDirty || testing.readOnly || refreshingDisk || testing.busy || !!testing.diskConflict || testing.pendingDatasetColumns !== null || Object.keys(testing.invalidCells).length > 0 || (!!error && !errorIsTyped)"
        @click="attempt(() => testing.save())">{{ t('testAssets.saveDataset') }}</button>
        <ActionMenu test-id="dataset-more" :label="t('requestWorkbench.more')" :items="[
          {key:'columns',label:t('testAssets.columns'),disabled:testing.readOnly}, {key:'clear',label:t('testAssets.clear')},
          {key:'delete',label:t('testing.remove'),disabled:testing.readOnly || refreshingDisk || testing.creating || testing.busy || !!testing.diskConflict,danger:true}]"
          @select="key => key === 'columns' ? manageColumns = !manageColumns : attempt(() => key === 'clear' ? testing.select('dataset', '') : testing.remove(confirmDelete))"><EllipsisOutlined /></ActionMenu>
      </div>
    </header>
    <p v-if="error || testing.error" class="error" role="alert">{{ testing.saveFailure ? t(`diskRefresh.error.${testing.saveFailure.reason}`) : error || (testing.error === "workbenchPosition.unavailable" ? t(testing.error) : testing.error) }}</p>
    <div v-if="!dataset" class="empty-state">
      <FileOutlined />
      <h2>{{ t('testAssets.pickDataset') }}</h2>
      <p>{{ t('testAssets.chooseDataset') }}</p>
      <button v-if="!testing.readOnly" class="primary empty-action" data-testid="dataset-create" @click="attempt(() => testing.newDataset(t('testing.newDataset')))"><PlusOutlined /> {{ t('testing.newDataset') }}</button>
    </div>
    <div v-else class="editor-scroll">
      <div class="form-card"><label>{{ t('testing.name') }}<input :value="dataset.name" :disabled="testing.readOnly" data-testid="dataset-name" @input="field('name', ($event.target as HTMLInputElement).value)" /></label>
      <label>{{ t('testing.description') }}<input :value="dataset.description" :disabled="testing.readOnly" @input="field('description', ($event.target as HTMLInputElement).value)" /></label>
      </div><div class="form-card data-table">
      <div class="section-heading"><div class="section-title"><h3>{{ t('testingUi.dataTable') }}</h3><span class="section-count">{{ dataset.rows.length }} {{ t('testing.rows') }}</span></div><button :disabled="testing.readOnly || dataset.rows.length >= 10000" @click="addRow"><PlusOutlined /> {{ t('testing.addRow') }}</button></div>
      <div v-if="manageColumns || !dataset.columns.length" class="column-editor"><label>{{ t('testing.columns') }}<textarea :aria-label="t('testing.columns')" v-model="columns" :disabled="testing.readOnly" rows="2" /></label><button :disabled="testing.readOnly" @click="applyColumns">{{ t('testing.applyColumns') }}</button></div>
      <div class="table-scroll"><table><thead><tr><th>{{ t('testAssets.row') }}</th><th v-for="column in dataset.columns" :key="column">{{ column }}<small>{{ t('testAssets.types.' + (columnKinds.get(column) ?? 'missing')) }}</small></th><th>{{ t('testingUi.actions') }}</th></tr></thead><tbody>
        <tr v-for="(row,index) in rows" :key="page * 100 + index" data-testid="dataset-row"><th>{{ page * 100 + index + 1 }}</th><td v-for="column in dataset.columns" :key="column"><div class="typed-cell">
        <input :aria-label="t('testingUi.cell', {row:page * 100 + index + 1, column})" :value="testing.invalidCells[cellKey(index,column)] ?? cellText(row,column)" :aria-invalid="Object.hasOwn(testing.invalidCells,cellKey(index,column)) || undefined" :placeholder="kindOf(row,column) === 'missing' ? t('testing.missing') : ''" :disabled="testing.readOnly" @input="cell(index,column,($event.target as HTMLInputElement).value)" @change="cell(index,column,($event.target as HTMLInputElement).value)" />
        <select :aria-label="t('testAssets.cellType', {row:page * 100 + index + 1, column})" :title="t('testAssets.types.' + kindOf(row,column))"
          :value="kindOf(row,column)" :disabled="testing.readOnly" @change="changeType(index,column,($event.target as HTMLSelectElement).value as ValueKind)">
          <option v-for="type in kinds" :key="type" :value="type">{{ t('testAssets.types.' + type) }}</option>
        </select></div><p class="error" v-if="Object.hasOwn(testing.invalidCells,cellKey(index,column))" role="alert">{{ t('testAssets.invalidCell', {row: page * 100 + index + 1, column, type:t('testAssets.types.' + (kindOf(row,column) === 'missing' ? columnKinds.get(column) : kindOf(row,column)))}) }}</p></td><td><button class="icon-button" :aria-label="t('testingUi.deleteRow', {row:page * 100 + index + 1})" :title="t('testingUi.deleteRow', {row:page * 100 + index + 1})" :disabled="testing.readOnly" @click="removeRow(index)">×</button></td></tr>
      </tbody></table></div>
      <div v-if="pages > 1" class="pagination"><button :aria-label="t('testingUi.previousPage')" :title="t('testingUi.previousPage')" :disabled="page === 0" @click="page--">‹</button><span>{{ page + 1 }} / {{ pages }} · {{ dataset.rows.length }} {{ t('testing.rows') }}</span><button :aria-label="t('testingUi.nextPage')" :title="t('testingUi.nextPage')" data-testid="dataset-page-next" :disabled="page + 1 >= pages" @click="page++">›</button></div>
      <p v-if="!dataset.rows.length" class="hint">{{ t('testing.emptyDraft') }}</p>
      </div><details class="exchange form-card fold" @toggle="!($event.target as HTMLDetailsElement).open && cancelImport()"><summary>{{ t('testing.importExport') }}</summary>
        <div class="exchange-controls"><label>{{ t('testingUi.format') }}<select v-model="format"><option>json</option><option>csv</option></select></label>
        <input :aria-label="t('testingUi.sourceFile')" ref="sourceFile" type="file" accept=".csv,.json" :disabled="testing.readOnly" @change="event => loadSource(() => readFile(event))" /></div>
        <textarea v-model="content" :disabled="testing.readOnly" rows="4" data-testid="dataset-import-content" :aria-label="t('testing.importContent')" />
        <button data-testid="dataset-import-preview" :disabled="testing.readOnly" @click="loadSource(() => testing.previewImport(format, content))">{{ t('testing.importPreview') }}</button>
        <button v-if="content || sourceError || testing.importPreview" data-testid="dataset-import-cancel" @click="cancelImport">{{ t('quality.cancel') }}</button>
        <p v-if="sourceError" role="alert" class="error">{{ sourceError }}</p>
        <template v-if="testing.importPreview && projection">
          <div class="exchange-controls"><select data-testid="dataset-import-mode" :aria-label="t('testing.applyImport')" v-model="importMode">
            <option value="replace">{{ t('quality.replace') }}</option><option value="append">{{ t('quality.append') }}</option>
          </select><span>{{ t('quality.changes',projection) }}</span>
          <span v-if="projection.oversized" class="error" role="alert">{{ t('quality.limit') }}</span></div><div class="table-scroll import-table"><table data-testid="dataset-import-table"><thead><tr><th>#</th><th v-for="column in testing.importPreview.columns" :key="column">{{ column }}</th></tr></thead><tbody><tr v-for="(row,index) in testing.importPreview.rows.slice(0,100)" :key="index"><th>{{ index + 1 }}</th><td v-for="column in testing.importPreview.columns" :key="column"><code v-if="Object.hasOwn(row, column)">{{ JSON.stringify(row[column]) }}</code><span v-else class="hint">{{ t('testing.missing') }}</span></td></tr></tbody></table></div><button data-testid="dataset-import-apply" :disabled="testing.readOnly || projection.oversized || testing.pendingDatasetColumns !== null || Object.keys(testing.invalidCells).length > 0" @click="applyImport">{{ t('testing.applyImport') }}</button></template>
        <button :title="t('testing.exportSaved')" :disabled="testing.dirty" @click="attempt(exportData)">{{ t('testing.exportPreview') }}</button>
        <p class="hint">{{ t('testing.csvHint') }}</p>
        <template v-if="exported"><p>{{ t('quality.download',{format:exported.format.toUpperCase(),count:dataset.rows.length}) }}</p><textarea :aria-label="t('testingUi.exportContent')" :value="exported.text" readonly rows="4" /><button @click="download">{{ t('testing.download') }}</button></template>
      </details>
    </div>
  </section>
</template>
<style scoped>

.toolbar{display:flex;align-items:center;gap:10px;flex:none;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--border)}.toolbar strong{flex:1;font-size:17px;min-width:90px}.dirty-badge{color:var(--text-muted);background:var(--subtle);border:1px solid var(--border);border-radius:20px;padding:3px 9px;font-size:12px}
.editor-scroll{flex:1;min-height:100px;overflow:auto;display:flex;flex-direction:column;gap:14px;padding:2px}.form-card{flex:none;min-width:0;padding:16px;background:var(--bg);border:1px solid var(--border);border-radius:10px;box-shadow:var(--panel-shadow)}h3{font-size:14px;margin:0 0 14px;color:var(--text)}.form-card>label{margin:10px 0}label{display:flex;gap:10px;align-items:center;font-size:13px;min-width:0}label input:not([type=checkbox]){flex:1;min-width:0}input,textarea,select{background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:var(--control-radius);padding:7px 9px;box-sizing:border-box;font:inherit;max-width:100%}textarea{width:100%;font-family:var(--font-mono);resize:vertical}select[multiple]{min-width:180px}input[type=checkbox]{accent-color:var(--accent);flex:none}button{color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:var(--control-radius);padding:7px 12px;min-height:32px;cursor:pointer;font:inherit;white-space:nowrap}button:hover:not(:disabled){border-color:var(--accent);background:var(--active-weak)}button.primary{color:var(--accent);background:var(--active-weak);border-color:var(--accent);font-weight:600}button:disabled,input:disabled,select:disabled,textarea:disabled{opacity:.55;cursor:default}summary{cursor:pointer;font-weight:600;padding:8px 0;overflow-wrap:anywhere}details[open]>summary{margin-bottom:10px}.hint{color:var(--text-muted);font-size:12px;line-height:1.6;margin:8px 0}.error{color:var(--fail);overflow-wrap:anywhere;margin:0}.empty-state{color:var(--text-muted);text-align:center;padding:40px 12px}.table-scroll{overflow:auto;max-width:100%;max-height:45vh;flex:none;border:1px solid var(--border);border-radius:var(--radius-md);margin:10px 0}table{border-collapse:separate;border-spacing:0;min-width:100%;font-size:12px}th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--border);vertical-align:top}thead th{position:sticky;top:0;background:var(--subtle);z-index:1;white-space:nowrap;color:var(--text-muted);font-weight:600}tbody tr:last-child>*{border-bottom:0}tbody tr:hover{background:var(--hover)}tbody th{font-weight:500}td{overflow-wrap:anywhere}p{line-height:1.6}
.dataset-panel{height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;padding:16px;box-sizing:border-box;gap:12px;background:var(--panel);color:var(--text)}.pagination,.exchange-controls{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pagination{font-size:12px;color:var(--text-muted)}.exchange-controls{margin:8px 0 12px}.exchange-controls input{min-width:0;flex:1}.exchange>button{margin:8px 8px 0 0}.icon-button{padding:4px 10px;font-size:18px}td input{min-width:160px;width:100%}.import-table code{display:block;min-width:110px;max-width:360px;max-height:160px;overflow:auto;white-space:pre;font:12px/1.6 var(--font-mono)}.exchange>p{font-size:12px}@media(max-width:650px){.dataset-panel{padding:10px}.form-card{padding:12px}.form-card>label{align-items:stretch;flex-direction:column}.exchange-controls{align-items:stretch;flex-direction:column}}
</style>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.dataset-panel { height:auto; min-height:100%; background:var(--bg); overflow:visible; }
.editor-scroll { flex:none; min-height:0; overflow:visible; }
.data-table { padding-top:12px; }
th small { display:block; color:var(--text-muted); font-weight:400; }
.typed-cell { display:flex; align-items:center; min-width:122px; position:relative; }
.typed-cell input { width:100%; min-width:122px; }
.typed-cell select { position:absolute; inset-inline-end:0; width:22px; opacity:0; padding-inline:0; }
.typed-cell:hover select, .typed-cell:focus-within select { opacity:1; }
.table-scroll table { width:100%; }
.typed-cell input { padding:2px 7px; height:24px; line-height:18px; }
.data-table .icon-button { min-height:0; height:24px; padding:0 6px; color:var(--text-muted); background:transparent; border-color:transparent; box-shadow:none; }
.data-table .icon-button:hover:not(:disabled) { background:var(--hover); border-color:var(--border); color:var(--fail); }
.column-editor { margin:6px 0; }
.column-editor label { display:grid; grid-template-columns:minmax(54px,auto) minmax(0,1fr); gap:12px; align-items:start; }
/* 分区标题：小号分组标签 + 行数 + 批量动作 */
.section-title { display:flex; align-items:center; gap:8px; min-width:0; }
.section-count { font-size:var(--font-size-xs); font-weight:500; font-variant-numeric:tabular-nums; color:var(--text-muted); background:var(--subtle); border:1px solid var(--border); border-radius:var(--radius-full); padding:0 7px; line-height:1.7; }
.asset-detail .section-heading button { display:inline-flex; align-items:center; gap:4px; }
/* 单元格类型选择：悬停 / 聚焦才显形，保持表格可扫读 */
.typed-cell select { transition:opacity var(--dur-fast) var(--ease-std); }
/* 导入 / 导出为次级折叠区，原始内容保持原样可查 */
.import-table code { font-family:var(--font-mono); font-size:var(--font-size-xs); color:var(--text-secondary); background:var(--subtle); border-radius:var(--radius-xs); padding:1px 4px; }
.empty-action { display:inline-flex; align-items:center; gap:4px; margin-top:14px; }
</style>
