<script setup lang="ts">
import ModuleStopSummary from "./ModuleStopSummary.vue";
import { computed, nextTick, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { RunResult } from '@apitern/core';
import { reportingUnits } from '@apitern/core/report/units';
import { useRecordMessages } from '../execution/recordMessages.js';

const props = defineProps<{ result: RunResult; embedded?:boolean }>();
const emit = defineEmits<{ locate: [index: number] }>();
const { t, te } = useI18n();
const msg = useRecordMessages();
const root = ref<HTMLElement>();
const units = computed(() => reportingUnits(props.result).summary);
const stopped = computed(() => props.result.moduleStopped
  ? props.result.cases.filter(row => !row.passed && !row.skipped && row.failureKind === "aborted").length : 0);
const counts = (value: { total: number; passed: number; failed: number; skipped?: number }) => t('run.summary', { ...value, skipped: value.skipped ?? 0 });
function label(code?: string, group = 'executionLabels') {
  if (!code) return '—';
  const key = `${group}.${code}`;
  return te(key) ? t(key) : code;
}

// —— 顶部指标：总耗时来自报告起止时间，缺失时如实标注未记录 ——
const duration = computed(() => {
  const start = Date.parse(props.result.startedAt);
  const end = Date.parse(props.result.finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return end - start;
});
const durationText = computed(() => {
  const value = duration.value;
  return value === null ? msg('notRecorded') : `${value} ms`;
});

// —— 失败项：紧贴摘要展示，点击定位到对应明细（工作流/套件条目在本组件内定位，用例行交给宿主） ——
type SummaryEntry=NonNullable<NonNullable<typeof props.result.suite>["entries"]>[number];
function entryName(entry: SummaryEntry,index:number) {
  const match = props.result.cases.find(row=>row.entryId===entry.entryId && row.suiteRow===entry.suiteRow);
  const name = match && [match.apiName,match.caseName].filter(Boolean).join(" / ");
  if (!entry.workflowId && name) return name;
  return t(entry.workflowId ? "reportPresentation.workflowKind" : "run.case")+" "+(index+1);
}
type Failure = { key: string; scope: 'workflow' | 'suite' | 'case'; index: number; title: string; kind: string; reason: string };
const failures = computed<Failure[]>(() => {
  const result = props.result;
  const out: Failure[] = [];
  (result.workflow?.entries ?? []).forEach((entry, index) => {
    if (entry.status !== 'failed' && !entry.error) return;
    out.push({ key: 'w' + index, scope: 'workflow', index, title: entry.label || entry.entryId,
      kind: label(entry.nodeKind, 'wf.control.kinds'),
      reason: entry.error || (entry.failureKind ? label(entry.failureKind) : t('response.failed')) });
  });
  (result.suite?.entries ?? []).forEach((entry, index) => {
    if (entry.status !== 'failed' && entry.status !== 'aborted') return;
    out.push({ key: 's' + index, scope: 'suite', index, title: entryName(entry,index),
      kind: t(entry.kind === 'workflow' ? 'reportPresentation.workflowKind' : 'run.case'),
      reason: entry.error || (entry.skipReason ? label(entry.skipReason) : t('response.failed')) });
  });
  result.cases.forEach((row, index) => {
    if (row.passed || row.skipped || (result.moduleStopped && row.failureKind === "aborted")) return;
    const assertion = row.assertions?.find(item => !item.pass)?.message;
    out.push({ key: 'c' + index, scope: 'case', index, title: `${row.apiName} / ${row.caseName}`, kind: t('run.case'),
      reason: row.error || assertion || (row.failureKind ? label(row.failureKind) : t('response.failed')) });
  });
  return out;
});
const located = ref('');
function stepFailure(step:number){
  const count=failures.value.length;
  const current=failures.value.findIndex(item=>item.key===located.value);
  const next=failures.value[!step ? 0 : ((current<0? (step>0?-1:0) : current)+count+step)%count];
  if(next)locate(next);
}
function locate(item: Failure) {
  located.value = item.key;
  if (item.scope === 'case') { emit('locate', item.index); return; }
  void nextTick(() => {
    const target = root.value?.querySelector<HTMLElement>(`[data-entry-key="${item.key}"]`);
    if (!target) return;
    for (let parent = target.parentElement; parent && parent !== root.value; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    }
    target.scrollIntoView?.({ block: 'center' });
    target.focus?.({ preventScroll: true });
  });
}
</script>

<template>
  <div ref="root" class="run-overview">
    <header v-if="!embedded" class="overview-heading">
      <h3>{{ t('reportPresentation.overview') }}</h3><span class="metric metric-inline"><span class="metric-value">{{ durationText }}</span><span class="metric-label">{{ t('run.duration') }}</span></span>
      <span v-if="result.reportingMode" class="mode">{{ label(result.reportingMode) }}</span>
    </header>
    <ModuleStopSummary v-if="!embedded && result.moduleScope" :scope="result.moduleScope" />
    <div class="population-cards">
      <section class="population-card" data-testid="run-logical-summary">
        <header class="population-head"><h4>{{ t(result.moduleStopped ? 'runImprovements.rowResults' : 'reportPresentation.logical') }}</h4></header>
        <p class="population-line">{{ counts({...units, failed: Math.max(0, units.failed - stopped)}) }}<template v-if="stopped"> · {{ t("runImprovements.stoppedRows",{n:stopped}) }}</template></p>
        <span class="muted">{{ t('reportPresentation.diagnostics', { count: units.entryDiagnostics }) }}</span>
      </section>
      <section v-if="result.suite || result.workflow || result.reportingMode || result.total!==units.total || result.failed!==units.failed || result.passed!==units.passed" class="population-card" data-testid="run-raw-summary">
        <header class="population-head">
          <h4>{{ t('reportPresentation.raw') }}</h4>
        </header>
        <p class="population-line">{{ counts(result) }}</p>
        <span class="muted">{{ t('reportPresentation.populationHint') }}</span>
      </section>
    </div>
    <p v-if="result.requestFacts" class="muted request-facts">{{ t('reportPresentation.requestFacts', { ...result.requestFacts }) }}</p>
    <p v-if="result.reportFailure || result.evidenceOmitted" class="notice" data-testid="run-report-limit">{{ t('reportPresentation.incomplete') }}</p>
    <section v-if="failures.length" class="failure-panel" data-testid="run-failures">
      <header class="failure-head"><h4>{{ t('runReports.failures') }}</h4><span class="muted">{{ failures.length }}</span><button v-for="step in [0,-1,1]" :key="step" type="button" @click="stepFailure(step)">{{t('quality.'+(step===0?'first':step<0?'prev':'next'))}}</button></header>
      <ul class="failure-list">
        <li v-for="item in failures" :key="item.key">
          <button type="button" class="failure-item" :class="{ located: located === item.key }" :data-testid="'run-failure-' + item.key" @click="locate(item)">
            <span class="failure-title">{{ item.title }}</span>
            <span class="failure-kind">{{ item.kind }}</span>
            <span class="failure-reason">{{ item.reason }}</span>
          </button>
        </li>
      </ul>
    </section>
    <details v-if="result.workflow" open class="entry-section">
      <summary>{{ t('reportPresentation.workflow') }} <span class="muted">{{ counts(result.workflow) }}</span></summary>
      <p v-if="result.workflow.verdict">{{ t('run.result') }}: {{ label(result.workflow.verdict) }}</p>
      <div v-if="result.workflow.entries.length" class="table-scroll" tabindex="0" :aria-label="t('reportPresentation.workflow')">
        <table data-testid="run-workflow-entries">
          <thead><tr><th>{{ t('caseEvidence.node') }}</th><th>{{ t('reportPresentation.kind') }}</th><th>{{ t('run.row') }}</th><th>{{ t('run.result') }}</th><th>{{ t('reportPresentation.reason') }}</th></tr></thead>
          <tbody><tr v-for="(entry, index) in result.workflow.entries" :key="index" tabindex="-1"
            :data-entry-key="'w' + index" :class="{ located: located === 'w' + index }">
            <td><strong>{{ entry.label || entry.entryId }}</strong><span v-if="entry.label" class="identifier">{{ entry.entryId }}</span><span class="identifier">{{ entry.workflowId }}</span></td>
            <td>{{ label(entry.nodeKind, 'wf.control.kinds') }}</td><td>{{ entry.suiteRow === undefined ? '—' : entry.suiteRow + 1 }}</td>
            <td><span class="status" :class="{ failed: entry.status === 'failed' }">{{ label(entry.state ?? entry.status) }}</span></td>
            <td><p v-if="entry.error" class="business-text">{{ entry.error }}</p><p v-if="entry.skipReason">{{ label(entry.skipReason) }}</p><p v-if="entry.failureKind">{{ label(entry.failureKind) }}</p><span v-if="!entry.error && !entry.skipReason && !entry.failureKind">—</span></td>
          </tr></tbody>
        </table>
      </div>
      <p v-else class="muted">{{ t('reportPresentation.noDetails') }}</p>
    </details>
    <details v-if="result.suite" open class="entry-section">
      <summary>{{ t('reportPresentation.suite') }} <span class="muted">{{ counts(result.suite) }} · {{ label(result.suite.verdict) }}</span></summary>
      <div v-if="result.suite.entries?.length" class="table-scroll" tabindex="0" :aria-label="t('reportPresentation.suite')">
        <table data-testid="run-suite-entries">
          <thead><tr><th>{{ t('caseEvidence.entry') }}</th><th>{{ t('run.row') }}</th><th>{{ t('reportPresentation.kind') }}</th><th>{{ t('run.result') }}</th><th>{{ t('reportPresentation.reason') }}</th></tr></thead>
          <tbody><tr v-for="(entry, index) in result.suite.entries" :key="index" tabindex="-1"
            :data-entry-key="'s' + index" :class="{ located: located === 's' + index }">
            <td>{{ entryName(entry,index) }}<details><summary>{{ t('quality.identifiers') }}</summary><span class="identifier">{{ entry.entryId }}</span><span v-if="entry.workflowId" class="identifier">{{ entry.workflowId }}</span></details></td><td>{{ entry.suiteRow === undefined ? '—' : entry.suiteRow + 1 }}</td>
            <td>{{ t(entry.kind === 'workflow' ? 'reportPresentation.workflowKind' : 'run.case') }}</td><td><span class="status" :class="{ failed: entry.status === 'failed' || entry.status === 'aborted' }">{{ label(entry.status) }}</span></td>
            <td><p v-if="entry.error" class="business-text">{{ entry.error }}</p><p v-if="entry.skipReason">{{ label(entry.skipReason) }}</p><span v-if="!entry.error && !entry.skipReason">—</span></td>
          </tr></tbody>
        </table>
      </div>
      <p v-else class="muted">{{ t('reportPresentation.noDetails') }}</p>
    </details>
    <ul v-if="result.warnings?.length" class="notices"><li v-for="(warning, index) in result.warnings" :key="index">{{ warning }}</li></ul>
  </div>
</template>

<style scoped>
.run-overview { color: var(--text); min-width: 0; }
.overview-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin: 2px 0 10px; }
h3,h4,p { margin: 0; }
h3 { font-size: 15px; font-weight: 600; }
h4 { font-size: 12.5px; font-weight: 600; color: var(--text-secondary); }
.mode,.muted,.identifier { color: var(--text-muted); font-size: 12px; }
.mode { background: var(--subtle); border: 1px solid var(--border); border-radius: var(--radius-full, 999px); padding: 2px 9px; }
/* 指标卡：总数 / 通过 / 失败 / 跳过 + 耗时 */
.population-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 12px; }
.population-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.population-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.metric-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.metric { display: flex; flex-direction: column; gap: 1px; padding: 6px 9px; border-radius: var(--radius-md, 8px); background: var(--subtle); }
.metric-value { font-size: 19px; font-weight: 650; font-variant-numeric: tabular-nums; line-height: 1.25; }
.metric-label { font-size: 11px; color: var(--text-muted); }
.metric.pass .metric-value { color: var(--pass); }
.metric.fail .metric-value { color: var(--fail); }
.metric.fail.zero .metric-value { color: var(--text-muted); }
.metric-inline { flex-direction: row; align-items: baseline; gap: 6px; padding: 0; background: transparent; }
.metric-inline .metric-value { font-size: 13px; font-weight: 600; }
.population-line { font-size: 12.5px; color: var(--text-secondary); }
.request-facts { margin-top: 10px; }
.notice,.notices { padding: 9px 12px; border: 1px solid var(--warn-border); border-left-width: 3px; border-radius: var(--radius-sm, 6px); background: var(--warn-weak); color: var(--text); font-size: 12.5px; margin: 12px 0; overflow-wrap: anywhere; }
.notices { padding-left: 28px; }
/* 失败项：紧贴摘要，逐条可点击定位 */
.failure-panel { margin-top: 12px; padding: 10px 12px; border: 1px solid var(--fail-border); border-radius: var(--radius-lg, 12px); background: var(--fail-weak); }
.failure-head { display: flex; align-items: baseline; gap: 8px; }
.failure-head h4 { color: var(--fail); }
.failure-list { list-style: none; display: grid; gap: 6px; margin: 8px 0 0; padding: 0; }
.failure-item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 3px 8px;
  width: 100%;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 12.5px;
  text-align: start;
  cursor: pointer;
  transition: background-color var(--dur-fast, 110ms) var(--ease-std, ease), border-color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.failure-item:hover { border-color: var(--accent-border); background: var(--hover); }
.failure-item:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.failure-item.located { border-color: var(--accent); background: var(--accent-weak); }
.failure-title { font-weight: 600; overflow-wrap: anywhere; }
.failure-kind { color: var(--text-muted); font-size: 11.5px; }
.failure-reason { flex-basis: 100%; color: var(--fail); overflow-wrap: anywhere; }
.entry-section { margin-top: 12px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); overflow: hidden; background: var(--bg); box-shadow: var(--shadow-xs); }
summary { padding: 9px 12px; cursor: pointer; font-weight: 600; font-size: 12.5px; background: var(--subtle); }
summary .muted { font-weight: 400; margin-left: 8px; }
.entry-section > p { padding: 8px 12px; }
.table-scroll { overflow: auto; max-height: 360px; }
table { width: 100%; border-collapse: collapse; min-width: 640px; text-align: left; }
th,td { padding: 7px 12px; border-bottom: 1px solid var(--divider); vertical-align: top; }
th { white-space: nowrap; position: sticky; top: 0; background: var(--workbench-form-table-head); z-index: 1; font-weight: 600; font-size: 12px; color: var(--text-muted); }
td { max-width: 360px; font-size: 12.5px; overflow-wrap: anywhere; }
tbody tr:last-child > * { border-bottom: 0; }
tbody tr:hover > td { background: var(--hover); }
tbody tr.located > td { background: var(--accent-weak); }
tbody tr:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
td p + p { margin-top: 4px; }
.identifier { display: block; margin-top: 4px; font-family: var(--font-mono); font-size: 11px; }
.business-text { white-space: pre-wrap; }
.status { display: inline-flex; align-items: center; padding: 1px 9px; border-radius: var(--radius-full, 999px); border: 1px solid var(--border); background: var(--subtle); color: var(--text-secondary); font-size: 11.5px; white-space: nowrap; }
.status.failed { color: var(--fail); background: var(--fail-weak); border-color: var(--fail-border); }
</style>
