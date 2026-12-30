<script setup lang="ts">
import { contractFailure, inconclusive, responseSelection } from "../contractAssertionText.js";
import { computed, reactive } from "vue";
import { useI18n } from "vue-i18n";
import { Input as AInput, Select as ASelect, Button as AButton } from "ant-design-vue";
import { DeleteOutlined, EllipsisOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { builtinAssertDescriptors } from "@apitern/core/schema";
import { compileRegex } from "@apitern/core/assert/regex";
import type { Assertion } from "@apitern/core";
import type { AssertionOperatorDTO } from "../../../shared/testing.js";
import { useCaseJsonDrafts, type CaseJsonOwner } from "../stores/caseJsonDrafts.js";

type AssertionResult = { code?: string; row?: number; sample?: number; id: string; pass: boolean; message?: string; actual?: string; expected?: string; differencePath?: string };

const props = defineProps<{ assertions: Assertion[]; jsonOwner?: CaseJsonOwner; readOnly?: boolean; operators?: AssertionOperatorDTO[]; workbench?: boolean; results?: AssertionResult[]; resultCount?: number; canAdd?: boolean }>();
const emit = defineEmits<{ (e: "validity", message: string): void; (e: "add"): void }>();
const { t, te, locale } = useI18n();
const errors = reactive<Record<string, string>>({});
const invalid = useCaseJsonDrafts(() => props.jsonOwner, "assertion");
const operators = computed(() => props.operators ?? Object.entries(builtinAssertDescriptors).map(([op, descriptor]) => ({ op, descriptor })));
const targets = ["status", "responseTime", "header", "bodyText", "bodyJson", "bodyXml", "cookie"];
const descriptor = (row: Assertion) => operators.value.find((item) => item.op === row.op)?.descriptor;
const known = (row: Assertion) => operators.value.some((item) => item.op === row.op);
const duplicateIds = computed(() => {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const { id } of props.assertions) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return duplicates;
});
const resultMap = computed(() => {
  const map = new Map<string, AssertionResult[]>();
  for (const item of props.results ?? []) {
    if (duplicateIds.value.has(item.id)) continue;
    const group = map.get(item.id) ?? [];
    group.push(item);
    map.set(item.id, group);
  }
  const verified = new Map<string, { pass: boolean; failures: AssertionResult[]; total: number }>();
  for (const [id, rows] of map) {
    const failures = rows.filter(item => !item.pass);
    // A failure is conclusive even if other rows are missing. A pass needs one result per distinct row.
    if (!failures.length && props.resultCount !== undefined
      && (rows.length !== props.resultCount || new Set(rows.map(item => item.row)).size !== props.resultCount)) continue;
    verified.set(id, { pass: failures.length === 0, failures, total: rows.length });
  }
  return verified;
});
const resultOf = (row: Assertion) => resultMap.value.get(row.id);
const canAdd = computed(() => props.canAdd !== false);
const hasQualifier = (row: Assertion) => row.target === "header" || row.target === "cookie" || ["bodyJson", "bodyXml"].includes(row.target);
function operatorLabel(op: string): string {
  const key = `testAssertionOperators.${op}`;
  return props.workbench && te(key) ? t(key) : op;
}
function validate() {
  for (const row of props.assertions) {
    try {
      const format = descriptor(row)?.expectedFormat;
      const expected = row.expected ?? "";
      if (!expected.includes("{{")) {
        if (format === "json" || format === "jsonArray") {
          const value: unknown = JSON.parse(expected);
          if (format === "jsonArray" && !Array.isArray(value)) throw new Error(t("testing.arrayRequired"));
        }
        if (format === "integer" && (!/^(0|[1-9]\d*)$/.test(expected) || !Number.isSafeInteger(Number(expected)))) throw new Error(t("testing.integerRequired"));
        if (row.op === "regex") compileRegex(expected, typeof row.options?.flags === "string" ? row.options.flags : undefined);
      }
      if (row.op === "schema" && (!!row.options?.schema === !!row.options?.useContractResponse)) throw new Error(t("testing.schemaChoice"));
      delete errors[row.id];
    } catch (error) { errors[row.id] = error instanceof Error ? error.message : String(error); }
  }
  emit("validity", invalid.hasLocalErrors() ? t("testing.invalidField") : Object.values(errors).join("; "));
}
function set(row: Assertion, field: keyof Assertion, value: unknown) {
  if (props.readOnly) return;
  Object.assign(row, { [field]: value });
  validate();
}
function target(row: Assertion, value: Assertion["target"]) {
  if (props.readOnly) return;
  row.target = value;
  if (value !== "header") delete row.headerName; else row.headerName ??= "";
  if (value !== "cookie") delete row.cookieName; else row.cookieName ??= "";
  if (!["bodyJson", "bodyXml"].includes(value)) delete row.path; else row.path ??= value === "bodyJson" ? "$" : "/";
  if (value !== "bodyXml") { delete row.namespaces; invalid.set(row.id, "namespaces"); }
  validate();
}
function json(row: Assertion, field: "options" | "namespaces", value: string) {
  if (props.readOnly) return;
  try {
    if (!value.trim()) delete row[field];
    else {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || Array.isArray(parsed) || typeof parsed !== "object" || (field === "namespaces" && Object.values(parsed).some((item) => typeof item !== "string"))) throw new Error(t("testing.objectRequired"));
      Object.assign(row, { [field]: parsed });
    }
    invalid.set(row.id, field);
  } catch { invalid.set(row.id, field, value); }
  validate();
}
function remove(index: number) {
  if (props.readOnly) return;
  const id = props.assertions[index]!.id;
  delete errors[id]; invalid.set(id, "options"); invalid.set(id, "namespaces"); props.assertions.splice(index, 1); validate();
}
</script>
<template>
  <div class="assertion-editor" :class="{ 'workbench-assertions': workbench }" data-testid="assert-table">
    <div class="assertion-head">
      <span class="cell-op">{{ t('case.op') }}</span>
      <span class="cell-target">{{ t('case.target') }}</span>
      <span class="cell-expected">{{ t('case.expected') }}</span>
      <span class="cell-result">{{ t('run.result') }}</span>
      <span class="cell-actions"></span>
    </div>
    <div v-for="(row, index) in assertions" :key="duplicateIds.has(row.id) ? index : row.id" class="assertion-row">
      <label class="cell-op">
        <span class="field-label">{{ t('case.op') }}</span>
        <a-select :value="row.op" :disabled="readOnly" :options="[...operators, ...(!known(row) ? [{ op: row.op }] : [])].map(item => ({ label: operatorLabel(item.op), value: item.op }))" data-testid="assert-op" @update:value="value => set(row, 'op', value)" />
      </label>
      <label class="cell-target">
        <span class="field-label">{{ t('case.target') }}</span>
        <a-select :value="row.target" :disabled="readOnly" :options="[...new Set([...(descriptor(row)?.targets ?? targets),row.target])].map(value => ({ label: targets.includes(value) ? t(`testPresentation.targets.${value}`) : value, value }))" data-testid="assert-target" @update:value="value => target(row, value as Assertion['target'])" />
      </label>
      <label v-if="descriptor(row)?.expectedFormat !== 'none'" class="cell-expected">
        <span class="field-label">{{ t('case.expected') }}</span>
        <a-input :value="row.expected" :disabled="readOnly" :placeholder="descriptor(row)?.expectedFormat ?? 'text'" data-testid="assert-expected" @update:value="value => set(row, 'expected', value)" />
      </label>
      <div class="cell-result">
        <span v-if="resultOf(row)" class="result-badge" :class="resultOf(row)!.pass ? 'is-pass' : 'is-fail'">{{ resultOf(row)!.failures.length && resultOf(row)!.failures.every(f => inconclusive(f.code)) ? (locale === "zh-CN" ? "无法判断" : "Inconclusive") : t(resultOf(row)!.pass ? 'response.passed' : 'response.failed') }}</span>
        <span v-else-if="resultCount !== undefined" class="result-badge is-missing" :title="t('caseResults.missingAssertionHint')">{{ t('caseResults.missingAssertion') }}</span>
        <span v-else class="result-badge is-idle">{{ workbench ? t("testingUi.notRun") : "—" }}</span>
      </div>
      <div class="cell-actions">
        <a-button class="delete-assertion" size="small" danger type="text" data-testid="assert-delete" :title="t('testPresentation.assertionDelete', { index: index + 1 })" :aria-label="t('testPresentation.assertionDelete', { index: index + 1 })" :disabled="readOnly" @click="remove(index)"><DeleteOutlined /></a-button>
      </div>
      <p v-if="responseSelection(row, locale)" class="row-error">{{ locale === "zh-CN" ? "允许的响应" : "Allowed responses" }} · {{ responseSelection(row, locale) }}</p>
      <div v-if="hasQualifier(row)" class="assertion-extra">
        <label class="qualifier" v-if="row.target === 'header'">{{ t('case.headerName') }}<a-input :value="row.headerName" :disabled="readOnly" data-testid="assert-header-name" @update:value="value => set(row, 'headerName', value)" /></label>
        <label class="qualifier" v-if="row.target === 'cookie'">{{ t('testing.cookieName') }}<a-input :value="row.cookieName" :disabled="readOnly" @update:value="value => set(row, 'cookieName', value)" /></label>
        <label class="qualifier" v-if="['bodyJson','bodyXml'].includes(row.target)">{{ t('case.path') }}<a-input :value="row.path" :disabled="readOnly" data-testid="assert-path" @update:value="value => set(row, 'path', value)" /></label>
      </div>
      <p v-if="!known(row)" role="alert" class="row-error" data-testid="assertion-unknown">{{ t('testing.unknownOperator', { op: row.op }) }}</p>
      <p v-else-if="!descriptor(row)" class="hint">{{ t('testing.manualOperator') }}</p>
      <p v-if="descriptor(row)?.targets && !descriptor(row)!.targets!.includes(row.target)" role="alert" class="row-error">{{ t('testing.targetUnsupported') }}</p>
      <p v-if="row.op === 'regex'" class="hint">{{ t('testing.regexHint') }}</p>
      <details v-if="resultOf(row)?.failures.length" class="failed-rows" :open="resultOf(row)!.failures.length === 1">
        <summary>{{ t("caseResults.failures", { failed: resultOf(row)!.failures.length }) }}</summary>
        <div v-for="(failure, sample) in resultOf(row)!.failures" :key="sample" class="assertion-diff">
          <strong v-if="failure.row != null">{{ t('caseResults.row', { row: failure.row + 1 }) }}</strong>
          <strong v-else-if="failure.sample != null && resultOf(row)!.total > 1">{{ t('caseResults.sample', { row: failure.sample }) }}</strong>
          <div class="diff-cell"><span class="diff-label">{{ t('caseEvidence.actual') }}</span><code>{{ failure.actual ?? '—' }}</code></div>
          <div class="diff-cell"><span class="diff-label">{{ t('caseEvidence.expected') }}</span><code>{{ failure.expected ?? '—' }}</code></div>
          <div v-if="failure.differencePath" class="diff-cell"><span class="diff-label">{{ t('caseEvidence.differencePath') }}</span><code>{{ failure.differencePath }}</code></div>
          <span v-if="failure.message">{{ contractFailure(failure.code, failure.message, locale) }}</span>
        </div>
      </details>
      <details class="advanced-options" :open="!!invalid.get(row.id,'options') || !!invalid.get(row.id,'namespaces')"><summary :title="t('testPresentation.advanced')" :aria-label="t('testPresentation.advanced')"><EllipsisOutlined v-if="workbench" /><span v-else>{{ t('testPresentation.advanced') }}</span></summary>
      <label>{{ t('testing.match') }}<select :value="row.match ?? 'first'" :disabled="readOnly" @change="set(row, 'match', ($event.target as HTMLSelectElement).value)"><option value="first">{{ t('testPresentation.first') }}</option><option value="all">{{ t('testPresentation.all') }}</option></select></label>
      <template v-for="field of (['options','namespaces'] as const)" :key="field">
        <template v-if="field === 'options' || row.target === 'bodyXml'">
          <label :class="{qualifier:field==='namespaces'}">{{ t('testing.' + field) }}
            <a-input :value="invalid.get(row.id,field) ?? (field==='options' ? JSON.stringify(row.options) ?? '' : JSON.stringify(row.namespaces ?? {}))"
              :disabled="readOnly" :aria-invalid="!!invalid.get(row.id,field)" :data-testid="'assert-'+field"
              @update:value="value => json(row, field, value ?? '')" />
          </label>
          <p v-if="invalid.get(row.id,field)" role="alert" class="row-error">{{ t("testing.invalidField") }}
            <button type="button" :disabled="readOnly" :data-testid="'assert-reset-'+field" @click="invalid.set(row.id, field); validate()">{{ t("testing.resetField") }}</button>
          </p>
        </template>
      </template>
      </details>
      <p v-if="errors[row.id]" role="alert" class="row-error">{{ errors[row.id] }}</p>
    </div>
    <button type="button" class="add-assertion" data-testid="assert-add" :disabled="readOnly || !canAdd" @click="emit('add')"><PlusOutlined /> {{ t('case.addAssert') }}</button>
  </div>
</template>
<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.assertion-editor { display: flex; flex-direction: column; min-width: 0; }
.assertion-head, .assertion-row { display: grid; grid-template-columns: minmax(78px,1fr) minmax(86px,1.05fr) minmax(96px,1.45fr) 66px 26px; gap: 6px 8px; align-items: center; }
.assertion-head { display: none; padding: 0 0 5px; border-bottom: 1px solid var(--border); }
.assertion-head > span { font-size: 11px; font-weight: 600; color: var(--text-muted); }
.assertion-row { padding: 9px 0; border-bottom: 1px solid var(--divider); }
.assertion-row:last-of-type { border-bottom: 0; }
.assertion-row > .cell-op { grid-column: 1; }
.assertion-row > .cell-target { grid-column: 2; }
.assertion-row > .cell-expected { grid-column: 3; }
.assertion-row > .cell-result { grid-column: 4; }
.assertion-row > .cell-actions { grid-column: 5; justify-self: end; }
.assertion-row > .assertion-extra, .assertion-row > .assertion-diff, .assertion-row > p, .assertion-row > details { grid-column: 1 / -1; }
label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
label :deep(.ant-select) { width: 100%; }
.field-label { font-size: 11px; font-weight: 600; color: var(--text-muted); }
.assertion-extra { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
.qualifier { flex-direction: row; align-items: center; font-size: 12px; color: var(--text-secondary); }
.qualifier :deep(input) { width: auto; flex: 1; min-width: 90px; }
.failed-rows { overflow-wrap: anywhere; font-size: 12px; color: var(--fail); }
.failed-rows summary { cursor: pointer; }
.result-badge { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: var(--radius-full); font-size: 11px; font-weight: 600; white-space: nowrap; }
.result-badge.is-pass { color: var(--pass); background: var(--pass-weak); }
.result-badge.is-fail { color: var(--fail); background: var(--fail-weak); }
.result-badge.is-missing { color: var(--text-secondary); background: var(--subtle); padding-inline: 5px; }
.result-badge.is-idle { color: var(--text-subtle); background: var(--subtle); }
.assertion-diff { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); gap: 8px 16px; padding: 8px 10px; border-radius: var(--radius-sm); background: var(--fail-weak); }
.diff-cell { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.diff-label { font-size: 11px; font-weight: 600; color: var(--fail); }
.diff-cell code { font-family: var(--font-mono); font-size: 12px; color: var(--text); overflow-wrap: anywhere; }
.advanced-options { margin-top: 6px; }
.advanced-options summary { list-style: none; }
.advanced-options label { margin: 6px 0; }
p { margin: 6px 0; font-size: 12px; line-height: 1.6; }
p[role=alert] { color: var(--fail); }
.row-error { grid-column: 1 / -1; }
.hint { color: var(--text-muted); }
.add-assertion { margin-top: 10px; width: 100%; border-style: dashed; color: var(--accent); background: transparent; box-shadow: none; }
.add-assertion:hover:not(:disabled) { border-style: dashed; }
.assertion-editor:not(.workbench-assertions) .assertion-row { margin-bottom: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.workbench-assertions .assertion-head { display: grid; }
.workbench-assertions .assertion-row { padding: 6px 0; }
.workbench-assertions .field-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.workbench-assertions .assertion-extra { gap: 6px 14px; }
@container (max-width: 560px) {
  .assertion-head, .assertion-row { grid-template-columns: minmax(64px,1fr) minmax(64px,1fr) minmax(64px,1.2fr) 58px 24px; gap: 4px 6px; }
}
</style>
