<script setup lang="ts">
import { reactive } from "vue";
import { useI18n } from "vue-i18n";
import { ExtractionListSchema, type ExtractionDefinition } from "@apitern/core/schema";
import { compileRegex } from "@apitern/core/assert/regex";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { useCaseJsonDrafts, type CaseJsonOwner } from "../stores/caseJsonDrafts.js";
const props = defineProps<{ items: ExtractionDefinition[]; jsonOwner?: CaseJsonOwner; readOnly?: boolean }>();
const invalid = useCaseJsonDrafts(() => props.jsonOwner, "extraction");
const emit = defineEmits<{ (e: "validity", message: string): void }>();
const { t } = useI18n();
const errors = reactive<Record<string, Record<string, string>>>({});
const targets = ["status", "responseTime", "header", "bodyText", "bodyJson", "bodyXml", "cookie"];
const fieldKeys = ["regex", "defaultValue", "namespaces"];
function validate() {
  for (const row of props.items) {
    if (row.method !== "regex") delete errors[row.id]?.regex;
    else {
      try { compileRegex(row.pattern, row.flags); delete errors[row.id]?.regex; }
      catch (error) { (errors[row.id] ??= {}).regex = error instanceof Error ? error.message : String(error); }
    }
  }
  const parsed = ExtractionListSchema.safeParse(props.items);
  emit("validity", invalid.hasLocalErrors() ? t("testing.invalidField")
    : [...Object.values(errors).flatMap(Object.values), ...(parsed.success ? [] : parsed.error.issues.map(item => item.message))].join("; "));
}
const fieldError = (row: ExtractionDefinition, key: string) => errors[row.id]?.[key] ?? "";
const residualError = (row: ExtractionDefinition) => Object.entries(errors[row.id] ?? {}).filter(([key]) => !fieldKeys.includes(key)).map(([, value]) => value).join("; ");
function change(row: ExtractionDefinition, key: string, value: unknown) { if (!props.readOnly) { Object.assign(row, { [key]: value }); validate(); } }
function selector(row: ExtractionDefinition, key: string, value: unknown) {
  if (props.readOnly) return;
  Object.assign(row.selector, { [key]: value });
  if(key==="target" || key==="match")delete row.expectedType;
  if (key === "target") {
    if (value !== "header") delete row.selector.headerName;
    if (value !== "cookie") delete row.selector.cookieName;
    if (value !== "bodyXml") { delete row.selector.namespaces; invalid.set(row.id, "namespaces"); }
    if (value !== "bodyXml" && value !== "bodyJson") delete row.selector.path;
  }
  validate();
}
function method(row: ExtractionDefinition, value: string) {
  if (props.readOnly) return;
  if (value === "regex") { delete row.expectedType; Object.assign(row, { method: "regex", pattern: "", group: 0, regexMatch: "first" }); row.selector.match = "first"; }
  else { for (const key of ["pattern", "flags", "group", "regexMatch"]) delete (row as unknown as Record<string, unknown>)[key]; Object.assign(row, { method: "value" }); }
  validate();
}
function json(row: ExtractionDefinition, field: "defaultValue" | "namespaces", value: string) {
  if (props.readOnly) return;
  try {
    const owner = field === "namespaces" ? row.selector : row;
    if (!value.trim()) delete (owner as Record<string, unknown>)[field];
    else {
      const parsed: unknown = JSON.parse(value);
      if (field === "namespaces" && (!parsed || Array.isArray(parsed) || typeof parsed !== "object" || Object.values(parsed).some(item => typeof item !== "string"))) throw Error();
      Object.assign(owner, { [field]: parsed });
    }
    invalid.set(row.id, field);
  } catch { invalid.set(row.id, field, value); }
  validate();
}
function regex(row: ExtractionDefinition, field: string, value: unknown) {
  change(row, field, value);
}
function add() { if (!props.readOnly) { props.items.push({ id: crypto.randomUUID(), name: "value", selector: { target: "bodyJson", path: "$", match: "first" }, method: "value", required: true, sensitive: false }); validate(); } }
function remove(index: number) {
  if (props.readOnly) return;
  const id = props.items[index]!.id;
  delete errors[id]; invalid.set(id, "namespaces"); invalid.set(id, "defaultValue");
  props.items.splice(index, 1); validate();
}
</script>
<template>
  <div class="extraction-editor" :class="{ 'is-readonly': readOnly }">
    <h4>{{ t('testing.extractions') }}</h4>
    <p v-if="!items.length" class="empty-note">{{ t('desktopPresentation.empty') }}</p>
    <div v-for="(row,index) in items" :key="row.id" class="extraction-row">
      <label class="field"><span class="field-label">{{ t('testing.variableName') }}</span><input :value="row.name" :disabled="readOnly" data-testid="extraction-name" @input="change(row, 'name', ($event.target as HTMLInputElement).value)" /></label>
      <label class="field"><span class="field-label">{{ t('case.target') }}</span><select data-testid="extraction-target" :value="row.selector.target" :disabled="readOnly" @change="selector(row,'target',($event.target as HTMLSelectElement).value)"><option v-for="value in targets" :key="value" :value="value">{{ t(`testPresentation.targets.${value}`) }}</option></select></label>
      <label v-if="row.selector.target === 'header'" class="field"><span class="field-label">{{ t('case.headerName') }}</span><input :value="row.selector.headerName" :disabled="readOnly" @input="selector(row,'headerName',($event.target as HTMLInputElement).value)" /></label>
      <label v-if="row.selector.target === 'cookie'" class="field"><span class="field-label">{{ t('testing.cookieName') }}</span><input :value="row.selector.cookieName" :disabled="readOnly" @input="selector(row,'cookieName',($event.target as HTMLInputElement).value)" /></label>
      <label v-if="['bodyJson','bodyXml'].includes(row.selector.target)" class="field"><span class="field-label">{{ t('case.path') }}</span><input :value="row.selector.path" :disabled="readOnly" @input="selector(row,'path',($event.target as HTMLInputElement).value)" /></label>
      <label v-if="row.method==='value' && row.selector.target==='bodyJson' && row.selector.match!=='all'" class="field"><span class="field-label">{{ t("generation.expectedType") }}</span>
        <select data-testid="extraction-type" :disabled="readOnly" v-model="row.expectedType" @change="validate"><option :value="undefined">{{t("generation.anyType")}}</option>
          <option v-for="typ in ['string','integer','number','boolean']" :key="typ" :value="typ">{{typ}}</option>
        </select>
      </label>
      <label class="field"><span class="field-label">{{ t('testing.match') }}</span><select data-testid="extraction-match" :value="row.selector.match ?? 'first'" :disabled="readOnly || row.method === 'regex'" @change="selector(row,'match',($event.target as HTMLSelectElement).value)"><option value="first">{{ t('testPresentation.first') }}</option><option value="all">{{ t('testPresentation.all') }}</option></select></label>
      <label class="field"><span class="field-head"><span class="field-label">{{ t('testing.method') }}</span><span class="type-badge">{{ row.method }}</span></span><select data-testid="extraction-method" :value="row.method" :disabled="readOnly" @change="method(row,($event.target as HTMLSelectElement).value)"><option value="value">{{ t('testPresentation.value') }}</option><option value="regex">{{ t('testPresentation.regex') }}</option></select></label>
      <template v-if="row.method === 'regex'">
        <label class="field"><span class="field-label">{{ t('testing.pattern') }}</span><input :value="row.pattern" :disabled="readOnly" @input="regex(row,'pattern',($event.target as HTMLInputElement).value)" /><span v-if="fieldError(row, 'regex')" class="field-error" role="alert">{{ fieldError(row, 'regex') }}</span></label>
        <label class="field"><span class="field-label">{{ t('testing.flags') }}</span><input :value="row.flags" :disabled="readOnly" @input="regex(row,'flags',($event.target as HTMLInputElement).value)" /></label>
        <label class="field"><span class="field-label">{{ t('testing.group') }}</span><input type="number" min="0" :value="row.group ?? 0" :disabled="readOnly" @input="change(row,'group',Number(($event.target as HTMLInputElement).value))" /></label>
        <label class="field"><span class="field-label">{{ t('testing.regexMatch') }}</span><select :value="row.regexMatch ?? 'first'" :disabled="readOnly" @change="change(row,'regexMatch',($event.target as HTMLSelectElement).value)"><option value="first">{{ t('testPresentation.first') }}</option><option value="all">{{ t('testPresentation.all') }}</option></select></label>
        <p class="hint">{{ t('testing.regexHint') }}</p>
      </template>
      <div v-if="row.selector.target === 'bodyXml'" class="field">
        <label><span class="field-label">{{ t('testing.namespaces') }}</span>
          <input :value="invalid.get(row.id, 'namespaces') ?? JSON.stringify(row.selector.namespaces ?? {})" :aria-invalid="!!invalid.get(row.id, 'namespaces')"
            data-testid="extraction-namespaces" :disabled="readOnly" @input="json(row,'namespaces',($event.target as HTMLInputElement).value)" />
        </label>
        <span v-if="invalid.get(row.id, 'namespaces')" role="alert" class="field-error">{{ t("testing.invalidField") }}
          <button type="button" :disabled="readOnly" @click="invalid.set(row.id, 'namespaces'); validate()">{{ t("testing.resetField") }}</button>
        </span>
      </div>
      <label class="field field-check"><input type="checkbox" :checked="row.required ?? true" :disabled="readOnly" @change="change(row,'required',($event.target as HTMLInputElement).checked)" /><span>{{ t('testing.required') }}</span></label>
      <label class="field field-check"><input type="checkbox" :checked="row.sensitive ?? false" :disabled="readOnly" data-testid="extraction-sensitive" @change="change(row,'sensitive',($event.target as HTMLInputElement).checked)" /><span>{{ t('testing.sensitive') }}</span></label>
      <div class="field">
        <label><span class="field-label">{{ t('testing.defaultValue') }}</span>
          <input :value="invalid.get(row.id, 'defaultValue') ?? JSON.stringify(row.defaultValue) ?? ''" :aria-invalid="!!invalid.get(row.id, 'defaultValue')"
            data-testid="extraction-default" :disabled="readOnly" @input="json(row,'defaultValue',($event.target as HTMLInputElement).value)" />
        </label>
        <span v-if="invalid.get(row.id, 'defaultValue')" role="alert" class="field-error">{{ t("testing.invalidField") }}
          <button type="button" data-testid="extraction-reset-default" :disabled="readOnly" @click="invalid.set(row.id, 'defaultValue'); validate()">{{ t("testing.resetField") }}</button>
        </span>
      </div>
      <div class="field field-action"><button type="button" class="remove-extraction" :disabled="readOnly" :title="t('testing.remove')" :aria-label="t('testing.remove')" @click="remove(index)"><DeleteOutlined /></button></div>
      <p v-if="residualError(row)" class="row-error" role="alert">{{ residualError(row) }}</p>
    </div>
    <button type="button" class="add-extraction" data-testid="extraction-add" :disabled="readOnly || items.length >= 64" @click="add"><PlusOutlined /> {{ t('testing.addExtraction') }}</button>
  </div>
</template>
<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.extraction-editor { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.extraction-row { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,150px),1fr)); gap: 12px; align-items: start; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 12px; }
.field-head { display: flex; align-items: center; gap: 6px; }
.field-label { font-size: 11px; font-weight: 600; color: var(--text-muted); }
.type-badge { display: inline-flex; align-items: center; height: 16px; padding: 0 6px; border-radius: var(--radius-full); border: 1px solid var(--border); background: var(--subtle); color: var(--text-secondary); font-family: var(--font-mono); font-size: 10px; }
.field-check { flex-direction: row; align-items: center; gap: 6px; padding-top: 18px; }
.field-action { align-items: flex-end; justify-content: flex-end; }
input, select { width: 100%; }
input[type=checkbox] { width: auto; }
.field-error { color: var(--fail); font-size: 11px; line-height: 1.5; }
.row-error { grid-column: 1 / -1; margin: 0; color: var(--fail); font-size: 12px; line-height: 1.6; }
.hint { grid-column: 1 / -1; margin: 0; color: var(--text-muted); font-size: 12px; line-height: 1.6; }
.empty-note { margin: 0; color: var(--text-muted); font-size: 12px; }
h4 { margin: 0; font-size: 11px; font-weight: 600; color: var(--text-muted); }
.remove-extraction { display: inline-flex; align-items: center; justify-content: center; width: 28px; min-height: 28px; padding: 0; color: var(--fail); }
.remove-extraction:hover:not(:disabled) { border-color: var(--fail-border); background: var(--fail-weak); color: var(--fail); }
.add-extraction { align-self: flex-start; border-style: dashed; color: var(--accent); background: transparent; box-shadow: none; }
.add-extraction:hover:not(:disabled) { border-style: dashed; }
.extraction-editor.is-readonly .extraction-row { background: var(--subtle); }
</style>
