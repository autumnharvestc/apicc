<script setup lang="ts">
import { useReportGuard } from "../ai/reportGuard.js";
import { recordTime } from "../execution/recordMessages.js";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Table as ATable } from "ant-design-vue";
import { AlertOutlined, CheckCircleOutlined, InfoCircleOutlined, MinusCircleOutlined } from "@ant-design/icons-vue";
import type { DesktopStressReport } from "../../../shared/types.js";
import type { StressTarget, StressReportV2, StressLatencyMetric, StressNumericMetric, StressExecutionSummary } from "@apitern/core";
import { stressArrivalWindowNotices } from "@apitern/core/schema";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";
import ExecutionConsole from "./ExecutionConsole.vue";
import StressScenarioReport from "./StressScenarioReport.vue";
import StressTrendView from "./StressTrendView.vue";
import StressDataAllocation from "./StressDataAllocation.vue";
import { stressScenarioMessages } from "./stressScenarioMessages.js";
import StressEndpointView from "./StressEndpointView.vue";
import StressExecutionSummaryView from './StressExecutionSummaryView.vue';
import { stressSafetyCodeText } from '@apitern/core/stress/html';
import { focusReportTarget, stressRows, stressSection } from "../ai/evidenceNavigation.js";
import type { AiEvidence } from "@apitern/core";

/**
 * 压测报告纯展示组件（front-rebuild 表现层重做）：先给「结论摘要」——是否达标（胶囊徽标）、
 * 关键指标卡（吞吐 / P50·P95·P99 / 错误率 / 并发）与关键瓶颈，再给可扫读的明细表；
 * 统计精度、生成器、完整指纹等原始/高级信息收进默认折叠入口。
 * 报告为 null/undefined 时整块不渲染；数字格式化 helper 内联（毫秒取整、rps 两位小数），
 * 任何数值路径不产 NaN；面板与运行历史详情复用本组件。
 */
const props = defineProps<{ report: DesktopStressReport | StressReportV2 | null; execution?: StressExecutionSummary;
  ai?: import('../stores/ai.js').AiStore; source?: import('../../../shared/ai/contract.js').AiSourceRef;
  reportRef?: import('../../../shared/ai/contract.js').AiReportRef; baselineRef?: import('../../../shared/ai/contract.js').AiReportRef;
  running?: boolean }>();
const reportRoot = ref<HTMLElement>();
function evidenceTarget(evidence: AiEvidence,index?:number) {
  if(evidence.kind==="stress-scenario" || evidence.kind==="stress-endpoint") {
    if(evidence.purpose!=="report-analysis" || evidence.state!=="collected" || index!==undefined)return;
    const detail=evidence.value as {index?:number;started?:number;failed?:number;requests?:{eligibleCompleted?:number;failed?:number}} | null;
    const i=detail?.index;
    if(!detail || typeof i!=="number" || !Number.isSafeInteger(i) || i<0)return;
    const scenario=evidence.kind==="stress-scenario";
    if(evidence.location!==(scenario?"scenarios[":"endpoints[")+i+"]")return;
    if(scenario) {
      const row=v2.value?.scenarios?.[i];
      if(!row || row.started!==detail.started || row.failed!==detail.failed)return;
    } else {
      const row=props.report?.endpoints?.[i];
      if(!row || row.requests.eligibleCompleted!==detail.requests?.eligibleCompleted || row.requests.failed!==detail.requests.failed)return;
    }
    return reportRoot.value?.querySelector<HTMLElement>('[data-ai-'+(scenario?'scenario':'endpoint')+'="'+i+'"]');
  }
  if(index!==undefined) {
    const entry=stressRows(evidence).find(item=>item.index===index);
    if(!entry || !v2.value)return;
    const row=entry.value;
    if(entry.kind==="scenario"){
      if(v2.value.scenarios?.[index]?.name!==row.name)return;
    }else{
      const actual=entry.kind==="phase"?v2.value.phases[index]:v2.value.timeline.buckets[index];
      if(!actual || actual.startOffsetMs!==row.startOffsetMs || actual.endOffsetMs!==row.endOffsetMs)return;
      if(entry.kind==="phase" && (v2.value.phases[index]?.stageId!==row.stageId || v2.value.phases[index]?.phase!==row.phase))return;
    }
    return reportRoot.value?.querySelector<HTMLElement|SVGElement>('[data-ai-'+entry.kind+'="'+index+'"]');
  }
  const section = stressSection(evidence);
  const selector = section === "stress-scenario-results" ? '[data-testid="stress-scene-results"],[data-testid="stress-scenario-results"]'
    : '[data-testid="' + section + '"]';
  return section ? reportRoot.value?.querySelector<HTMLElement>(selector) : undefined;
}
function revealEvidence(evidence: AiEvidence,index?:number) {
  const target = evidenceTarget(evidence,index);
  if (!target) return false;
  for (let node=target.parentElement;node && node!==reportRoot.value;node=node.parentElement) {
    if(node instanceof HTMLDetailsElement)node.open=true;
  }
  if (target instanceof HTMLButtonElement && target.hasAttribute("data-ai-scenario")) target.click();
  focusReportTarget(target);
  return true;
}
defineExpose({ evidenceTarget, revealEvidence });
const guardReport = useReportGuard([() => props.report, () => JSON.stringify([props.source, props.reportRef, props.baselineRef])]);
function analyzeReport() {
  const displayed = props.report, source = props.source, report = props.reportRef, baseline = props.baselineRef;
  if (!displayed || !source || !report || !props.ai) return;
  const key = JSON.stringify([source, report, baseline]);
  void props.ai.prepareReportAnalysis({ source, report, baseline, displayed,
    canLocateEvidence: (evidence,_,index) => !!evidenceTarget(evidence,index),
    locateEvidence: (evidence,_,index) => { if (revealEvidence(evidence,index) && props.ai) props.ai.drawerOpen = false; },
    isCurrent: guardReport(() => props.report === displayed && JSON.stringify([props.source, props.reportRef, props.baselineRef]) === key) });
}
const { t, te, locale } = useI18n();
const scenarioTarget = (target: StressTarget) => target.kind === "workflow" ? target.workflowId : target.caseId;
const { t: scenarioText } = useI18n({ useScope: "local", messages: stressScenarioMessages });
const code=(value:string|undefined)=>value===undefined?t('stressPresentation.notCollected'):te(`stressFinal.codes.${value}`)?t(`stressFinal.codes.${value}`):te(`stressPresentation.codes.${value}`)?t(`stressPresentation.codes.${value}`):te(`stressPresentation.states.${value}`)?t(`stressPresentation.states.${value}`):te(`stressTrust.${value}`)?t(`stressTrust.${value}`):te(`stress.failure.${value}`)?t(`stress.failure.${value}`):value;
function time(value: number) { return recordTime(value, locale.value) ?? t('stressPresentation.timeOutOfRange'); }
const v2 = computed(() => props.report && 'formatVersion' in props.report ? props.report : null);
const recordedLimits = computed(() => {
  const plan = v2.value?.plan;
  if (!plan) return [];
  const rows = plan.scenarios?.[0]?.schedule
    ? plan.scenarios.map(row => ({ name: row.name, load: row.schedule!.load, termination: row.schedule!.termination }))
    : [{ name: "", load: plan.load, termination: plan.termination }];
  return rows.map(({ name, load, termination }) => ({ name, iterations: termination.maxIterations,
    duration: load.kind === "stages" ? load.stages.reduce((sum, stage) => sum + stage.durationMs, 0) : termination.durationMs }));
});
const nodeLabels = computed(() => new Map(v2.value?.nodeLabels?.map(row => [row.key, row])));
function nodePath(node: StressReportV2["nodes"][number]) {
  const report = v2.value, label = nodeLabels.value.get(node.key);
  const root = report && !report.scenarios && report.target.kind === "workflow" && report.target.workflowId === node.workflowId;
  return [label?.workflow || (root && report?.targetLabel), label?.node ||
    (label ? t("stressRecorded.nodeStep", { n: label.step }) : t("stressRecorded.missingName"))].filter(Boolean).join(" / ");
}
const copyState = ref<"copied" | "manual">();
watch(() => v2.value?.runId, () => { copyState.value = undefined; });
async function copyRunId() {
  const id = v2.value?.runId;
  if (!id) return;
  try {
    await navigator.clipboard.writeText(id);
    if (id === v2.value?.runId) copyState.value = "copied";
  } catch {
    if (id === v2.value?.runId) copyState.value = "manual";
  }
}
const earlyLimit = computed(() => {
  const load = v2.value?.load;
  return load && (load.launchStopReason ?? load.stopReason) === 'iteration-budget'
    && load.plannedDurationMs != null && load.measurementDurationMs < load.plannedDurationMs;
});
const report = computed(() => props.report && !('formatVersion' in props.report) ? props.report : null);
const metric = (v: StressNumericMetric | undefined) => v?.availability === 'available' ? fmtRps(v.value) : v?.availability === 'unavailable' ? code(v.reason) : t('stress.workbench.notCollected');
const arrivalApplicable=computed(()=>v2.value?.plan.load.kind==='constant-arrival'||v2.value?.plan.load.kind==='stages'&&v2.value.plan.load.executor==='arrival');
const arrivalMetric=(value:StressNumericMetric|undefined)=>arrivalApplicable.value?metric(value):t('stressPresentation.notApplicable');
const latencyMetric = (v: StressLatencyMetric) => v.availability === 'available' ? `${fmtRps(v.value.p95)} ms` : code(v.reason);
const metricName=(name:string)=>te(`stress.metric.${name}`)?t(`stress.metric.${name}`):te(`stressFinal.codes.${name}`)?t(`stressFinal.codes.${name}`):te(`stressPresentation.codes.${name}`)?t(`stressPresentation.codes.${name}`):name;
const thresholdValue=(name:string,value:number)=>name==='errorRate'||name==='assertionFailureRate'?`${fmtRps(value*100)}%`:name==='p95'?`${fmtRps(value)} ms`:name==='rps'?`${fmtRps(value)} ${t('stressPresentation.rpsUnit')}`:String(value);
const evidenceItems = computed(() => props.report?.failureEvidence);
// Preserve the two legacy safety aliases without interpreting arbitrary business
// decisions as lifecycle, failure, or execution status codes.
const safetyDecision = (value: string) => value === 'confirmed' || value === 'allowed'
  ? t(`stressFinal.codes.${value}`) : stressSafetyCodeText(value, locale.value);
const optionalRps = (value: number | null | undefined) => value === undefined ? t('stressPresentation.notCollected') : value === null ? t('stressPresentation.noRpsLimit') : `${fmtRps(value)} ${t('stressPresentation.rpsUnit')}`;

// —— 数字格式化（内联 helper，禁 NaN：所有输入来自 StressReportSchema 校验过的数值） ——
function fmtInt(v: number): string {
  return String(Math.round(v));
}
function fmtMs(v: number): string {
  return `${Math.round(v)} ms`;
}
function fmtRps(v: number): string {
  return String(Math.round(v * 100) / 100);
}
function fmtValue(v: number): string {
  return String(Math.round(v * 100) / 100);
}

const summary = computed(() => {
  const r = report.value;
  if (!r) return "";
  return t("stress.summary", {
    total: fmtInt(r.totalRequests),
    ok: fmtInt(r.ok),
    failed: fmtInt(r.failed),
    rps: fmtRps(r.rps),
    duration: fmtMs(r.durationMs),
  });
});

// —— 分位表：单行 7 列（列名 min/avg/p50/p90/p95/p99/max 为技术 token，不入 i18n） ——
const LATENCY_KEYS = ["min", "avg", "p50", "p90", "p95", "p99", "max"] as const;
const latencyColumns = computed(() => LATENCY_KEYS.map((k) => ({ key: k, title: k, dataIndex: k })));
const latencyRows = computed(() => {
  const l = report.value?.latency;
  if (!l) return [];
  const row: Record<string, string> = { key: "latency" };
  for (const k of LATENCY_KEYS) row[k] = fmtMs(l[k]);
  return [row];
});

// —— 分布两列小表（状态码 / 错误类型 → 次数） ——
function distRows(dist: Record<string, number>): Array<{ label: string; count: number }> {
  return Object.entries(dist).map(([label, count]) => ({ label, count }));
}
const statusRows = computed(() => distRows(report.value?.statusDist ?? {}));
const errorRows = computed(() => distRows(report.value?.errorKinds ?? {}));
const statusColumns = computed(() => [
  { key: "label", title: t("stress.statusCol"), dataIndex: "label" },
  { key: "count", title: t("stress.count"), dataIndex: "count" },
]);
const errorColumns = computed(() => [
  { key: "label", title: t("stress.errorCol"), dataIndex: "label" },
  { key: "count", title: t("stress.count"), dataIndex: "count" },
]);
const verdict = computed(() => {
  if (!report.value?.verdict) return "unassessed";
  return report.value.verdict.passed ? "passed" : "failed";
});
const verdictStatus = computed(() => v2.value ? v2.value.verdict.status : verdict.value);
const verdictLabel = computed(() => {
  const status = verdictStatus.value;
  if (status === "unassessed") return t("stress.verdictUnassessed");
  return te(`stress.workbench.verdict.${status}`) ? t(`stress.workbench.verdict.${status}`) : status;
});
const violationRows = computed(() => (report.value?.verdict?.violations ?? []).map((violation) => ({
  metric: metricName(violation.metric), actual: thresholdValue(violation.metric, violation.actual), expected: thresholdValue(violation.metric, violation.expected), message: violation.message,
})));
const failureRows = computed(() => Object.entries(report.value?.failures ?? {}).filter(([, count]) => count > 0).map(([kind, count]) => ({ kind: t(`stress.failure.${kind}`), count })));
const safetyRows = computed(() => report.value?.safety?.targetOrigins ?? []);
const rejectedTarget = computed(() => props.report?.safety?.targetOrigins.find(row => row.confirmation === "rejected"));
const sentBeforeBlock = computed(() => v2.value?.phases.reduce((count, phase) => count + phase.httpExchanges.started, 0));
const startedRequests = computed(() => report.value?.endpoints?.reduce((count, row) => count + row.requests.started, 0));
const safetyRun = computed(() => report.value?.safety?.run);
const generator = computed(() => report.value?.generator);
const eligibleCompletedAttempts = computed(() => report.value?.eligibleCompletedAttempts ?? report.value?.measurementWindow?.eligibleCompletedAttempts ?? report.value?.totalRequests ?? 0);
const shortRevision = (value: string) => value.length > 12 ? value.slice(0, 8) + "…" + value.slice(-4) : value;

// —— 结论摘要：指标卡（正常态中性、异常态着色并附文字说明，不只靠颜色区分） ——
type MetricTone = "ok" | "warn" | "fail" | "muted";
interface MetricCard { key: string; label: string; value: string; unit?: string; tone: MetricTone; note?: string }
interface BottleneckItem { tone: MetricTone; text: string }

const v2MetricCards = computed<MetricCard[]>(() => {
  const r = v2.value;
  if (!r) return [];
  const cards: MetricCard[] = [];
  const thresholds = r.plan.thresholds ?? {};
  const violation = (metric: string) => r.verdict.violations.find(item => item.metric === metric);
  if (r.rps.availability === "available") {
    const vio = violation("rps");
    const min = thresholds.minRps;
    cards.push({
      key: "rps", label: t("stressPresentation.metrics.rps"), value: fmtValue(r.rps.value), unit: t("stressPresentation.rpsUnit"),
      tone: vio ? "fail" : min !== undefined && r.rps.value < min ? "fail" : "ok",
      note: vio ? t("stressPresentation.thresholdExceeded", { expected: thresholdValue("rps", vio.expected) })
        : min !== undefined ? t("stressPresentation.withinThreshold", { expected: thresholdValue("rps", min) }) : undefined,
    });
  } else {
    cards.push({ key: "rps", label: t("stressPresentation.metrics.rps"), value: t("stress.workbench.notCollected"), tone: "muted", note: code(r.rps.reason) });
  }
  const latency = r.latency;
  if (latency.availability === "available") {
    const values = latency.value;
    const p95Violation = violation("p95");
    const maxP95 = thresholds.maxP95Ms;
    cards.push({ key: "p50", label: "P50", value: fmtValue(values.p50), unit: "ms", tone: "ok" });
    cards.push({
      key: "p95", label: "P95", value: fmtValue(values.p95), unit: "ms",
      tone: p95Violation ? "fail" : maxP95 !== undefined && values.p95 > maxP95 ? "fail" : "ok",
      note: p95Violation ? t("stressPresentation.thresholdExceeded", { expected: thresholdValue("p95", p95Violation.expected) })
        : maxP95 !== undefined ? t("stressPresentation.withinThreshold", { expected: thresholdValue("p95", maxP95) }) : undefined,
    });
    cards.push({ key: "p99", label: "P99", value: fmtValue(values.p99), unit: "ms", tone: "ok" });
  } else {
    const note = code(latency.reason);
    for (const key of ["p50", "p95", "p99"]) cards.push({ key, label: key.toUpperCase(), value: t("stress.workbench.notCollected"), tone: "muted", note });
  }
  const eligible = r.requests.eligibleCompleted;
  const failed = r.requests.failed;
  if (eligible > 0) {
    const rate = failed / eligible;
    const vio = violation("errorRate");
    const max = thresholds.maxErrorRate;
    cards.push({
      key: "errorRate", label: t("stress.metric.errorRate"), value: fmtValue(rate * 100), unit: "%",
      tone: vio ? "fail" : max !== undefined && rate > max ? "fail" : failed > 0 ? "warn" : "ok",
      note: vio ? t("stressPresentation.thresholdExceeded", { expected: thresholdValue("errorRate", vio.expected) })
        : max !== undefined ? t("stressPresentation.withinThreshold", { expected: thresholdValue("errorRate", max) })
        : failed > 0 ? t("stressReportUi.failedRequests") + " " + failed : undefined,
    });
  } else {
    cards.push({ key: "errorRate", label: t("stress.metric.errorRate"), value: t("stress.workbench.notComputable"), tone: "muted" });
  }
  cards.push({
    key: "concurrency", label: t("stressTrust.peakActiveVus"),
    value: r.load.peakActiveVus === undefined ? t("stress.workbench.notCollected") : String(r.load.peakActiveVus),
    unit: r.load.peakActiveVus === undefined ? "" : "VU", tone: "ok",
    note: t("stressTrust.peakInFlightRequests") + " " + (r.load.peakInFlightRequests ?? t("stress.workbench.notCollected")),
  });
  return cards;
});

const legacyMetricCards = computed<MetricCard[]>(() => {
  const r = report.value;
  if (!r) return [];
  const cards: MetricCard[] = [];
  const violation = (metric: string) => r.verdict?.violations?.find(item => item.metric === metric);
  cards.push({ key: "rps", label: t("stressPresentation.metrics.rps"), value: fmtValue(r.rps), unit: t("stressPresentation.rpsUnit"), tone: "ok" });
  const p95Violation = violation("p95");
  cards.push({ key: "p50", label: "P50", value: fmtValue(r.latency.p50), unit: "ms", tone: "ok" });
  cards.push({
    key: "p95", label: "P95", value: fmtValue(r.latency.p95), unit: "ms",
    tone: p95Violation ? "fail" : "ok",
    note: p95Violation ? t("stressPresentation.thresholdExceeded", { expected: thresholdValue("p95", p95Violation.expected) }) : undefined,
  });
  cards.push({ key: "p99", label: "P99", value: fmtValue(r.latency.p99), unit: "ms", tone: "ok" });
  const total = r.totalRequests;
  const rate = total > 0 ? r.failed / total : null;
  cards.push({
    key: "errorRate", label: t("stress.metric.errorRate"),
    value: rate === null ? t("stress.workbench.notComputable") : fmtValue(rate * 100), unit: rate === null ? undefined : "%",
    tone: rate !== null && rate > 0 ? "fail" : "ok",
  });
  cards.push({ key: "concurrency", label: t("stressPresentation.concurrency"), value: String(r.concurrency), unit: "VU", tone: "ok" });
  return cards;
});

const metricCards = computed<MetricCard[]>(() => v2.value ? v2MetricCards.value : legacyMetricCards.value);

const bottlenecks = computed<BottleneckItem[]>(() => {
  const items: BottleneckItem[] = [];
  const r = v2.value;
  if (r) {
    const hit = r.load.protection;
    if (hit) {
      const cpu = hit.reason === "coordinator-cpu", slow = hit.reason === "iteration-p95";
      const limit = slow ? fmtValue(hit.limit) + " ms" : fmtValue(cpu ? hit.limit : hit.limit * 100) + "%";
      const actual = fmtValue(cpu ? hit.observed : hit.observed * 100) + "%";
      const rule = t(cpu ? "stressProtection.cpu" : hit.reason === "dropped" ? "stressProtection.drop" : "stressProtection.fail");
      const trigger = t(slow ? "stressProtection.p95" : "stressProtection.trigger", { rule, actual, limit, n: hit.consecutiveWindows });
      items.push({ tone: "warn", text: hit.samples ? trigger + " · " + t("stressProtection.sample", { n: hit.samples }) : trigger });
    }
    const generator = r.generator;
    if (generator?.saturated) {
      for (const reason of generator.reasons ?? []) {
        const cpu = reason === "cpu", loop = reason === "event-loop-delay";
        const unit = cpu ? "%" : loop ? " ms" : "";
        const value = cpu ? generator.cpuPercent : loop ? generator.eventLoopDelayP95Ms : generator.schedulerBacklogMax;
        const limit = cpu ? generator.limits?.cpuPercent : loop ? generator.limits?.eventLoopDelayP95Ms : generator.limits?.schedulerBacklog;
        const label = cpu ? "CPU" : t(loop ? "stressProtection.loop" : "stressProtection.queue");
        const detail = label + (value === undefined ? "" : " " + fmtValue(value) + unit)
          + (limit === undefined ? "" : " / " + fmtValue(limit) + unit);
        items.push({ tone: "warn", text: t("stressProtection.risk", { reason: detail }) });
      }
      if (!generator.reasons?.length) items.push({ tone: "warn", text: t("stress.generatorSaturated") });
    } else if (r.load.saturated) items.push({ tone: "warn", text: t("stress.generatorSaturated") });
    for (const violation of r.verdict.violations) {
      items.push({ tone: "fail", text: `${metricName(violation.metric)} ${thresholdValue(violation.metric, violation.actual)} · ${t("stressPresentation.thresholdExceeded", { expected: thresholdValue(violation.metric, violation.expected) })}` });
    }
    if (r.requests.failed > 0 && !r.verdict.violations.some(item => item.metric === "errorRate")) {
      items.push({ tone: "warn", text: t("stressReportUi.failedRequests") + " " + r.requests.failed });
    }
    if (!items.length && r.verdict.status !== "passed")
      items.push({ tone: "warn", text: t(r.verdict.status === "no-data" ? "stressProtection.bypass" : "stressProtection.incomplete") });
    if (r.iterations.dropped > 0) items.push({ tone: "warn", text: `${t("stressPresentation.dropped")} ${r.iterations.dropped}` });
  } else {
    const legacy = report.value;
    if (!legacy) return [];
    for (const violation of legacy.verdict?.violations ?? []) {
      items.push({ tone: "fail", text: `${metricName(violation.metric)} ${thresholdValue(violation.metric, violation.actual)} · ${t("stressPresentation.thresholdExceeded", { expected: thresholdValue(violation.metric, violation.expected) })}` });
    }
    if (legacy.failed > 0) items.push({ tone: "warn", text: t("stressReportUi.failedRequests") + " " + legacy.failed });
  }
  if (!items.length) items.push({ tone: "ok", text: t("stressPresentation.noBottleneck") });
  return items;
});
</script>

<template>
  <section v-if="v2 || report" ref="reportRoot" class="stress-report" data-testid="stress-report">
    <div v-if="rejectedTarget" class="blocked-target" role="status" data-testid="stress-blocked-target">
      <strong>{{ safetyDecision(rejectedTarget.policy) }} · {{ rejectedTarget.origin }}</strong>
      <span v-if="sentBeforeBlock">{{ t('stressTrust.sentBeforeBlock', { count: sentBeforeBlock }) }}</span>
      <span v-else-if="startedRequests">{{ t('stressTrust.startedRequests', { count: startedRequests }) }}</span>
      <span>{{ t('stressTrust.blockedRun') }}</span>
    </div>
    <StressScenarioReport v-if="v2?.plan.scenarios?.[0]?.schedule && v2.scenarios" :report="v2" />
    <section class="conclusion" data-testid="stress-conclusion">
      <header class="conclusion-head">
        <h4><span v-if="v2?.load.trial">{{ t('stressTrust.trial') }} · </span>{{ t('stressPresentation.conclusion') }}</h4>
        <div class="verdict-wrap">
          <button v-if="ai && source && reportRef" class="analyze-button" data-testid="ai-analyze-report" :disabled="ai.suggestLoading" @click="analyzeReport">{{ t('ai.analyzeReport') }}</button>
          <span class="verdict-label">{{ t('stressPresentation.logicalVerdict') }}</span>
          <span class="verdict" :data-verdict="verdictStatus" data-testid="stress-verdict">{{ verdictLabel }}</span>
        </div>
      </header>
      <div class="metric-cards" data-testid="stress-metric-cards">
        <div v-for="card in metricCards" :key="card.key" class="metric-card" :class="'tone-' + card.tone" :data-metric="card.key">
          <span class="metric-label">{{ card.label }}</span>
          <span class="metric-value">{{ card.value }}<small v-if="card.unit" class="metric-unit">{{ card.unit }}</small></span>
          <span v-if="card.note" class="metric-note">{{ card.note }}</span>
        </div>
      </div>
      <div v-if="v2" class="load-summary" data-testid="stress-load-facts">
        <template v-if="!v2.plan.scenarios?.[0]?.schedule">
        <span v-if="v2.plan.load.kind === 'constant-vus'">{{ t("stressTrust.target") }} {{ v2.plan.load.vus }} VU</span>
        <span v-else-if="v2.plan.load.kind === 'constant-arrival'">{{ t("stressTrust.target") }} {{ v2.plan.load.rate }} {{ t("stressTrust.iterUnit") }}</span>
        <span v-else>{{ t("stressTrust.stageCount", { n: v2.plan.load.stages.length }) }}</span>
        </template>
        <span v-if="arrivalApplicable">{{ t("stressTrust.starts") }} {{ metric(v2.load.actualStartRate) }}{{ v2.load.actualStartRate?.availability === 'available' ? ' ' + t("stressTrust.iterUnit") : '' }}</span>
        <span v-if="v2.durationMs < 1000 && v2.rps.availability === 'available'">{{ t("stressProtection.short") }}</span>
        <span>{{ t("stressTrust.vuCap") }} {{ v2.load.maxVus }} VU</span>
        <span>{{ t("stressTrust.requestCap") }} {{ v2.load.maxRequestConcurrency }}</span>
      </div>
      <div v-if="v2" class="stop-summary" data-testid="stress-stop-summary">
        <span>{{ t("stressTrust.stopReason") }} · <strong>{{ v2.load.stopReason ? t("stressTrust." + v2.load.stopReason) : t("stress.workbench.notCollected") }}</strong></span>
        <span>{{ t("stress.workbench.measurement") }} {{ fmtValue(v2.load.measurementDurationMs) }} ms</span>
        <span v-if="v2.load.plannedDurationMs != null">{{ t("stressTrust.planned") }} {{ v2.load.plannedDurationMs }} ms</span>
        <strong v-if="earlyLimit" class="coverage-warning">{{ t("stressTrust.early") }}</strong>
      </div>
      <StressDataAllocation v-if="v2?.load.dataAllocation" :plan="v2.plan" :usage="v2.load.dataAllocation" />
      <div class="bottleneck" data-testid="stress-bottleneck">
        <span class="bottleneck-title">{{ t('stressPresentation.bottleneck') }}</span>
        <ul :data-testid="v2 && (v2.load.saturated || v2.generator?.saturated || v2.iterations.dropped) ? 'stress-generator-saturated' : undefined">
          <li v-for="(item,index) in bottlenecks" :key="index" :class="'tone-' + item.tone">
            <CheckCircleOutlined v-if="item.tone === 'ok'" class="bottleneck-icon" />
            <AlertOutlined v-else-if="item.tone === 'fail'" class="bottleneck-icon" />
            <InfoCircleOutlined v-else-if="item.tone === 'warn'" class="bottleneck-icon" />
            <MinusCircleOutlined v-else class="bottleneck-icon" />
            <span>{{ item.text }}</span>
          </li>
        </ul>
      </div>
    </section>

    <template v-if="v2">
      <header class="report-heading">
        <p class="identity">
          <span class="identity-label">{{ v2.scenarios ? scenarioText('title') : t(v2.target.kind==='workflow'?'stress.workbench.workflow':'stress.case') }}</span>
          <strong>{{ v2.scenarios ? scenarioText("count", { n: v2.scenarios.length }) : v2.targetLabel || (v2.target.kind === 'workflow' ? v2.target.workflowId : v2.target.caseId) }}</strong>
          <span v-if="execution || source?.kind === 'local'">{{ t(execution?.location === 'agent' ? 'onlineExecution.agent' : 'onlineExecution.local') }}</span>
          <button type="button" class="copy-run" :title="v2.runId" data-testid="copy-stress-id" @click="copyRunId">
            {{ t(copyState === 'copied' ? 'stressProtection.copied' : 'stressProtection.copyRunId') }}
          </button>
          <code v-if="copyState === 'manual'" class="run-id">{{ v2.runId }}</code>
        </p>
        <p class="times">
          <time :title="String(v2.startedAt)">{{t('stressPresentation.startedAt')}}: {{time(v2.startedAt)}}</time>
          ·
          <time :title="String(v2.finishedAt)">{{t('stressPresentation.finishedAt')}}: {{time(v2.finishedAt)}}</time>
        </p>
        <details v-if="v2.environmentFingerprint" class="times business-id" data-testid="stress-environment-fingerprint">
          <summary>{{ t('stressPresentation.environmentFingerprint') }} · {{ shortRevision(v2.environmentFingerprint) }} · {{ t('stressPresentation.full') }}</summary>
          <code>{{ v2.environmentFingerprint }}</code>
        </details>
        <p v-else class="times">{{ t('stressPresentation.environmentFingerprint') }} · {{ t('stressPresentation.notCollected') }}</p>
      </header>
      <StressExecutionSummaryView v-if="execution" :execution="execution" />
      <div class="completeness" data-testid="stress-completeness"><p v-for="(part,key) in v2.completeness" :key="key">{{ t(`stress.workbench.${key}`) }}: {{ t(key === 'load' && earlyLimit && part.complete ? 'stressTrust.capped' : part.complete ? 'stress.workbench.complete' : 'stress.workbench.incomplete') }} <span v-if="part.reasons.length">({{ part.reasons.map(code).join(', ') }})</span></p></div>
      <StressTrendView :timeline="v2.timeline" :phases="v2.phases" :running="running" />
      <div class="population-grid">
        <section class="population-card">
          <h4>{{ t('stress.workbench.iterations') }}</h4>
          <p class="population-lead"><strong>{{v2.iterations.passed}} / {{v2.iterations.completed}}</strong> {{t('stressPresentation.logicalIterations')}}</p>
          <p data-testid="stress-iteration-counts"><span v-for="key in ['planned','started','completed','passed','failed','aborted','dropped'] as const" :key="key">{{t(key === 'planned' ? 'stressRecorded.slots' : `stressPresentation.${key}`)}} {{v2.iterations[key]}} · </span> p95 {{ latencyMetric(v2.iterations.latency) }}</p>
        </section>
        <section class="population-card">
          <h4>{{t('stressPresentation.measurementPopulation')}}</h4>
          <p class="population-lead"><strong>{{v2.requests.eligibleCompleted}}</strong> {{t('stressPresentation.eligible')}} · {{ t('stress.workbench.requestFailures') }} {{v2.requests.failed}}</p>
          <p data-testid="stress-request-counts">{{ t('stress.workbench.requests') }}: {{t('stressPresentation.started')}} {{ v2.requests.started }} · {{t('stressPresentation.completed')}} {{ v2.requests.completed }} · {{t('stressPresentation.eligible')}} {{ v2.requests.eligibleCompleted }} · {{ t('stress.workbench.requestFailures') }} {{ v2.requests.failed }} · {{ t('stress.workbench.httpRps') }} {{ metric(v2.rps) }} · p95 {{ latencyMetric(v2.latency) }}</p>
          <p data-testid="stress-case-counts">{{t('stressPresentation.caseRows')}} {{ v2.caseRows.total }} ({{t('stressPresentation.failed')}} {{ v2.caseRows.failed }}) · {{t('stressPresentation.httpHops')}} {{ v2.httpExchanges.started }}/{{ v2.httpExchanges.completed }}</p>
        </section>
      </div>
      <p class="population-note">{{t('stressPresentation.lifecyclePopulation')}}</p>
      <section v-if="v2.scenarios && v2.plan.scenarios && !v2.plan.scenarios[0]?.schedule" class="fact-section">
        <h4>{{ scenarioText('title') }}</h4>
        <p>{{ scenarioText('denominator') }}</p>
        <div class="table-scroll" tabindex="0" :aria-label="scenarioText('title')">
          <table data-testid="stress-scenario-results"><thead><tr>
            <th>{{ scenarioText('name') }}</th><th>{{ scenarioText('target') }}</th><th>{{ scenarioText('weight') }}</th>
            <th>{{ scenarioText('share') }}</th>
            <th v-for="key in ['started','passed','failed','aborted']" :key="key">{{ t('stressPresentation.' + key) }}</th>
            <th>{{ scenarioText('p95') }}</th>
          </tr></thead><tbody><tr v-for="(row,i) in v2.scenarios" :key="row.name" :data-ai-scenario="i">
            <td class="business-id">{{ row.name }}</td>
            <td class="business-id">{{ t(v2.plan.scenarios[i]!.target.kind === 'workflow' ? 'stress.workbench.workflow' : 'stress.case') }} · {{ row.targetLabel || scenarioTarget(v2.plan.scenarios[i]!.target) }}</td>
            <td>{{ v2.plan.scenarios[i]!.weight }}</td>
            <td>{{ v2.iterations.started ? fmtRps(row.started * 100 / v2.iterations.started) + '%' : code('no-data') }}</td>
            <td>{{ row.started }}</td><td>{{ row.passed }}</td><td>{{ row.failed }}</td><td>{{ row.aborted }}</td><td>{{ latencyMetric(row.latency) }}</td>
          </tr></tbody></table>
        </div>
      </section>
      <section class="fact-section">
        <h4>{{t('stress.workbench.capacity')}}</h4>
        <p v-for="limit in recordedLimits" :key="limit.name" data-testid="stress-recorded-limits">
          <strong v-if="limit.name">{{ limit.name }} · </strong>{{ t("stressRecorded.limits") }} ·
          {{ t("stressRecorded.maximum") }} {{ limit.iterations ?? t("stressRecorded.unlimited") }}
          <template v-if="limit.duration != null"> · {{ t("stressTrust.planned") }} {{ limit.duration }} ms</template>
          <template v-if="limit.duration != null && limit.iterations != null"> · {{ t("stressRecorded.first") }}</template>
        </p>
        <p>{{ t('stressTrust.vuCap') }} {{ v2.load.maxVus }} · {{ t('stressTrust.requestCap') }} {{ v2.load.maxRequestConcurrency }} {{t('stressPresentation.requestUnit')}} · {{ t('stress.maxRps') }} {{ v2.load.effectiveMaxRps === undefined ? t('stressPresentation.notCollected') : v2.load.effectiveMaxRps === null ? t('stressPresentation.noRpsLimit') : v2.load.effectiveMaxRps+' '+t('stressPresentation.rpsUnit') }} · {{ t('stress.workbench.arrivalRate') }} {{ arrivalMetric(v2.load.targetArrivalRate) }} · {{ t('stress.workbench.actualStartRate') }} {{ arrivalMetric(v2.load.actualStartRate) }}</p>
        <p>{{ t('stress.workbench.measurement') }} {{ fmtValue(v2.load.measurementDurationMs) }} ms · {{t('stressPresentation.drain')}} {{ fmtValue(v2.load.drainDurationMs) }} ms · {{t('stressPresentation.policyWait')}} {{ fmtValue(v2.load.policyLimitedMs) }} ms</p>
        <p v-for="notice in stressArrivalWindowNotices(v2)" :key="notice.code" data-testid="stress-arrival-window-notice"><strong v-if="notice.scenarioNames">{{ notice.scenarioNames.join(" / ") }} · </strong>{{ t(`stress.workbench.arrivalWindow.${notice.code}`) }}</p>
      </section>
      <StressEndpointView :key="v2.runId" :rows="v2.endpoints" :code="code" />
      <details class="ai-distribution">
        <summary>{{t('ai.reportMetrics.distribution')}}</summary>
        <div data-testid="stress-measured-distribution" class="field-grid">
          <div v-for="(rows, group) in {statusDist:statusRows,errorKinds:errorRows}" :key="group">
            <h4>{{ t('ai.reportMetrics.'+group) }}</h4>
            <span v-if="!rows.length">{{ t('ai.none') }}</span>
            <dl v-else class="field-grid"><div v-for="row in rows" :key="row.label"><dt>{{code(row.label)}}</dt><dd>{{row.count}}</dd></div></dl>
          </div>
        </div>
        <div v-if="v2.thresholds || v2.plan.thresholds" data-testid="stress-measured-thresholds">
          <h4>{{t('ai.reportMetrics.thresholds')}}</h4>
          <dl class="field-grid"><template v-for="(val, key) in (v2.thresholds ?? v2.plan.thresholds)" :key="key"><div v-if="typeof val==='number'">
            <dt>{{t('ai.reportMetrics.'+key)}}</dt>
            <dd>{{thresholdValue(key==='maxP95Ms'?'p95':key==='minRps'?'rps':key==='maxAssertionFailureRate'?'assertionFailureRate':'errorRate',val)}}</dd>
          </div></template></dl>
        </div>
      </details>
      <section class="fact-section stress-console" data-testid="stress-console" :key="'console-' + v2.runId">
        <h4>{{ t(v2.load.trial ? 'stressConsole.trial' : 'stressConsole.sampled') }}</h4>
        <p v-if="!v2.consoleSamples" class="section-hint">{{ t('stressPresentation.notCollected') }}</p>
        <template v-else>
          <p v-if="v2.plan.scenarios?.[0]?.keyFlow" class="section-hint">{{ t('stressConsole.keys') }}</p>
          <p class="section-hint">
            {{ t('stressConsole.limit', { count: v2.consoleSamples.samples.length, limit: v2.consoleSamples.limit }) }}
            <span v-if="v2.consoleSamples.omitted"> · {{ t('stressConsole.omitted', { count: v2.consoleSamples.omitted }) }}</span>
          </p>
          <p v-if="!v2.consoleSamples.samples.length">{{ t('stressConsole.noSamples') }}</p>
          <details v-for="(sample, i) in v2.consoleSamples.samples" :key="i" :open="i === 0">
            <summary>
              <span v-if="sample.scenario !== undefined">{{ v2.scenarios?.[sample.scenario]?.name }} · </span>
              <span v-if="!v2.load.trial || sample.phase !== 'measurement'">{{ code(sample.phase) }} · </span>
              <span v-if="sample.vuId">VU {{ sample.vuId }} · </span>
              <span v-if="sample.iterationId">{{ t('stressConsole.iteration', { id: sample.iterationId }) }} · </span>
              <span v-if="sample.nodeId">{{ sample.workflowId }} / {{ sample.nodeId }} · </span>
              <span v-if="sample.attempt">{{ t('stressConsole.attempt', { n: sample.attempt }) }} · </span>
              <span v-if="sample.caseId">{{ t('stress.case') }} {{ sample.caseName || sample.caseId }}</span>
              <span v-else>{{ t('executionConsole.sources.script') }}</span>
              <small v-if="sample.caseName"> ({{ sample.caseId }})</small>
              · {{ t('stressConsole.entries', { n: sample.entries.length }) }}
            </summary>
            <ExecutionConsole :entries="sample.entries" :status="sample.status" :omitted="sample.omitted" />
          </details>
        </template>
      </section>
      <details v-if="v2.nodes.length" open><summary>{{ t('stress.workbench.nodes') }} ({{ v2.nodes.length }})</summary><p class="section-hint">{{ t('stress.workbench.otherHint') }}</p>
        <div class="table-scroll" tabindex="0" :aria-label="t('stress.workbench.nodes')"><table data-testid="stress-nodes"><thead><tr>
          <th>{{ t('stress.workbench.node') }}</th><th>{{t('stressReportUi.visits')}}</th><th>{{t('stressPresentation.passed')}}</th><th>{{t('stressPresentation.failed')}}</th><th>{{t('stressPresentation.aborted')}}</th><th>{{t('stressReportUi.skipped')}}</th><th>{{t('stressReportUi.eligibleRequests')}}</th><th>{{t('stressReportUi.failedRequests')}}</th><th>HTTP p95</th><th>{{ t('stress.workbench.node') }} p95</th>
        </tr></thead><tbody><tr v-for="node in v2.nodes" :key="node.key">
          <td class="business-id node-path">
            <template v-if="node.other">{{ t("stressReportUi.otherNodes") }}</template>
            <template v-else>
              <strong>{{ nodePath(node) }}</strong>
              <details><summary>{{ t("stressRecorded.ids") }}</summary><code>{{ node.workflowId }} / {{ node.nodeId }}</code></details>
            </template>
          </td><td>{{node.visits}}</td><td>{{node.passed}}</td><td>{{node.failed}}</td><td>{{node.aborted}}</td><td>{{node.skipped}}</td><td>{{node.requests.eligibleCompleted}}</td><td>{{node.requests.failed}}</td><td>{{latencyMetric(node.requestLatency)}}</td><td>{{latencyMetric(node.nodeLatency)}}</td>
        </tr></tbody></table></div>
      </details>
      <details><summary>{{ t('stress.workbench.lifecycle') }}</summary><div class="table-scroll" tabindex="0" :aria-label="t('stress.workbench.lifecycle')"><table data-testid="stress-lifecycle"><thead><tr><th>{{t('stressReportUi.role')}}</th><th>{{t('stressReportUi.vu')}}</th><th>{{t('stressReportUi.state')}}</th><th>{{t('stressReportUi.duration')}}</th><th>{{t('stressReportUi.failureKind')}}</th></tr></thead><tbody>
        <tr v-for="(step,index) in v2.lifecycle" :key="index"><td>{{code(step.role)}}</td><td class="business-id">{{step.vuId ?? t('stressPresentation.runLevel')}}</td><td>{{code(step.state)}}</td><td :title="String(step.durationMs)">{{fmtRps(step.durationMs)}} ms</td><td>{{step.failureKind ? code(step.failureKind) : t('stressPresentation.notApplicable')}}</td></tr>
      </tbody></table><p v-if="!v2.lifecycle.length" class="empty-note">{{t('stressReportUi.noRecords')}}</p></div></details>
      <details><summary>{{ t('stress.failureKinds') }} / {{ t('stress.violations') }}</summary>
        <div class="failure-counts"><span v-for="(count,kind) in v2.failures" :key="kind">{{ code(String(kind)) }}: {{ count }}</span></div>
        <p v-for="(count,kind) in v2.errorKinds" :key="kind">{{ String(kind) }}: {{ count }}</p>
        <div v-if="v2.verdict.violations.length" class="table-scroll" tabindex="0" :aria-label="t('stress.violations')"><table><thead><tr><th>{{t('stress.metricName')}}</th><th>{{t('stress.actual')}}</th><th>{{t('stress.expected')}}</th><th>{{t('stress.detail')}}</th></tr></thead><tbody><tr v-for="(violation,index) in v2.verdict.violations" :key="index"><td>{{metricName(violation.metric)}}</td><td>{{thresholdValue(violation.metric,violation.actual)}}</td><td>{{thresholdValue(violation.metric,violation.expected)}}</td><td class="business-id">{{violation.message}}</td></tr></tbody></table></div>
      </details>
      <details><summary>{{ t('stress.safety') }}</summary><p>{{ v2.safety ? code(v2.safety.availability) : t('stress.workbench.notCollected') }}</p><p v-for="row in v2.safety?.targetOrigins" :key="row.origin">{{ row.origin }} · {{ safetyDecision(row.confirmation) }} · {{ safetyDecision(row.policy) }}</p></details>
      <details data-testid="stress-evidence"><summary>{{t('stressReportUi.evidence')}}<span v-if="evidenceItems"> ({{evidenceItems.length}})</span></summary><p class="section-hint">{{t('stressReportUi.evidenceHint')}}</p><p v-if="!evidenceItems">{{t('stressPresentation.notCollected')}}</p><p v-else-if="!evidenceItems.length">{{t('stressReportUi.noEvidence')}}</p><CaseEvidencePanel v-for="(evidence,index) in evidenceItems" :key="index" :evidence="evidence" /></details>
      <details class="advanced"><summary>{{ t('stressPresentation.rawData') }}</summary>
        <section class="fact-section">
          <h4>{{t('stress.workbench.precision')}}</h4>
          <p>{{ code(v2.statistics.method) }} · {{ v2.statistics.overflow > 0 ? t('stress.workbench.overflowPrecision') : v2.statistics.exact ? t('stressPresentation.exact') : t('stress.workbench.rangePrecision', { percent: v2.statistics.relativeError * 100 }) }} <span v-if="v2.statistics.underflow > 0"> · {{ t('stress.workbench.underflowPrecision', { resolution: v2.statistics.minValueMs }) }}</span> · {{ t('stress.workbench.resolution') }} {{ v2.statistics.minValueMs }} ms · {{ t('stress.workbench.seriesBounds') }} {{ v2.statistics.underflow }}/{{ v2.statistics.overflow }}</p>
          <p>{{ t('stress.generator') }}: {{ v2.generator ? code(v2.generator.availability) : t('stress.workbench.notCollected') }} · CPU {{ v2.generator?.cpuPercent == null ? '—' : fmtValue(v2.generator.cpuPercent) }}% · RSS {{ v2.generator?.rssPeakBytes == null ? t('stressPresentation.notCollected') : fmtValue(v2.generator.rssPeakBytes/1048576)+' MiB' }} · {{t('stressPresentation.eventLoop')}} {{ v2.generator?.eventLoopDelayP95Ms == null ? '—' : fmtValue(v2.generator.eventLoopDelayP95Ms) }} ms · {{t('stressPresentation.backlog')}} {{ v2.generator?.schedulerBacklogMax ?? '—' }}</p>
        </section>
        <dl class="field-grid">
          <div><dt>{{t('stressPresentation.fingerprint')}}</dt><dd class="business-id">
            <details v-if="v2.definitionRevision.length > 12" data-testid="stress-fingerprint">
              <summary>{{ shortRevision(v2.definitionRevision) }} · {{ t('stressPresentation.full') }}</summary>
              <code>{{ v2.definitionRevision }}</code>
            </details>
            <template v-else>{{ v2.definitionRevision }}</template>
          </dd></div>
          <div><dt>{{t('stressPresentation.dataIdentity')}}</dt><dd class="business-id">{{ v2.dataIdentity.digest ?? t('stressPresentation.notCollected') }}</dd></div>
        </dl>
      </details>
    </template>

    <template v-else-if="report">
      <p class="legacy-note">{{ t("stress.workbench.legacy") }}</p>
      <StressEndpointView :rows="report.endpoints" :code="code" />
      <div v-if="report.generator?.saturated" class="saturated-warning" data-testid="stress-generator-saturated">{{ t("stress.generatorSaturated") }}</div>
      <details data-testid="stress-evidence"><summary>{{t('stressReportUi.evidence')}}<span v-if="evidenceItems"> ({{evidenceItems.length}})</span></summary><p class="section-hint">{{t('stressReportUi.evidenceHint')}}</p><p v-if="!evidenceItems">{{t('stressPresentation.notCollected')}}</p><p v-else-if="!evidenceItems.length">{{t('stressReportUi.noEvidence')}}</p><CaseEvidencePanel v-for="(evidence,index) in evidenceItems" :key="index" :evidence="evidence" /></details>
      <div v-if="violationRows.length" class="violations" data-testid="stress-violations">
        <h4 class="block-title">{{ t("stress.violations") }}</h4>
        <a-table :data-source="violationRows" :columns="[{ key: 'metric', title: t('stress.metricName'), dataIndex: 'metric' }, { key: 'actual', title: t('stress.actual'), dataIndex: 'actual' }, { key: 'expected', title: t('stress.expected'), dataIndex: 'expected' }, { key: 'message', title: t('stress.detail'), dataIndex: 'message' }]" row-key="metric" :pagination="false" size="small" />
      </div>
      <div v-if="failureRows.length" class="violations" data-testid="stress-failures">
        <h4 class="block-title">{{ t("stress.failureKinds") }}</h4>
        <a-table :data-source="failureRows" :columns="[{ key: 'kind', title: t('stress.failureKind'), dataIndex: 'kind' }, { key: 'count', title: t('stress.count'), dataIndex: 'count' }]" row-key="kind" :pagination="false" size="small" />
      </div>
      <div class="safety" data-testid="stress-safety">
        <h4 class="block-title">{{ t("stress.safety") }}</h4>
        <span v-if="report.safety?.availability === 'unavailable'">{{ t("stress.safetyUnavailable") }}</span>
        <span v-else-if="!safetyRows.length">{{ t("stress.safetyNone") }}</span>
        <ul v-else>
          <li v-for="row in safetyRows" :key="row.origin">
            <strong class="business-id">{{row.origin}}</strong><p>{{safetyDecision(row.confirmation)}} · {{safetyDecision(row.policy)}} · {{t('stressReportUi.loopback')}}: {{row.loopback === undefined ? t('stressPresentation.notCollected') : t(row.loopback ? 'stressReportUi.yes' : 'stressReportUi.no')}}</p>
            <dl v-if="row.appliedPolicy" class="field-grid">
              <div><dt>{{t('stressReportUi.trusted')}}</dt><dd>{{row.appliedPolicy.trustedOrigins === undefined ? t('stressPresentation.notCollected') : row.appliedPolicy.trustedOrigins.join(', ') || t('stressPresentation.none')}}</dd></div>
              <div><dt>{{t('stressReportUi.denied')}}</dt><dd>{{row.appliedPolicy.deniedOrigins === undefined ? t('stressPresentation.notCollected') : row.appliedPolicy.deniedOrigins.join(', ') || t('stressPresentation.none')}}</dd></div>
              <div v-if="row.appliedPolicy.maxConcurrency !== undefined"><dt>{{t('stressReportUi.policyConcurrency')}}</dt><dd>{{row.appliedPolicy.maxConcurrency}}</dd></div>
              <div v-if="row.appliedPolicy.maxRps !== undefined"><dt>{{t('stress.maxRps')}}</dt><dd>{{optionalRps(row.appliedPolicy.maxRps)}}</dd></div>
            </dl>
          </li>
        </ul>
        <div v-if="safetyRun" data-testid="stress-safety-run"><h4>{{ t("stress.safetyRun") }}</h4><dl class="field-grid">
          <div><dt>{{t('stressReportUi.requestedConcurrency')}}</dt><dd>{{safetyRun.requestedConcurrency}}</dd></div><div><dt>{{t('stressReportUi.effectiveConcurrency')}}</dt><dd>{{safetyRun.effectiveConcurrency}}</dd></div>
          <div><dt>{{t('stressReportUi.requestedRps')}}</dt><dd>{{optionalRps(safetyRun.requestedMaxRps)}}</dd></div><div><dt>{{t('stressReportUi.effectiveRps')}}</dt><dd>{{optionalRps(safetyRun.effectiveMaxRps)}}</dd></div>
          <div><dt>{{t('stressReportUi.connectionMode')}}</dt><dd>{{t(safetyRun.connectionMode === 'pooled' ? 'stressReportUi.pooled' : 'stressReportUi.fresh')}}</dd></div>
      </dl></div>
      </div>
      <div class="generator" data-testid="stress-generator">
        <h4 class="block-title">{{ t("stress.generator") }}</h4>
        <span v-if="!generator || generator.availability === 'unavailable'">{{ generator?.unavailableReason ?? t("stress.generatorUnavailable") }}</span>
        <span v-else>{{ generator.availability === 'partial' ? `${t("stress.generatorPartial")} · ` : "" }}CPU {{ generator.cpuPercent ?? '—' }}% · RSS {{generator.rssPeakBytes == null ? t('stressPresentation.notCollected') : fmtRps(generator.rssPeakBytes / 1048576) + ' MiB'}} · {{t('stressPresentation.eventLoop')}} {{ generator.eventLoopDelayP95Ms ?? '—' }} ms · {{t('stressPresentation.backlog')}} {{ generator.schedulerBacklogMax ?? '—' }}</span>
      </div>
      <div v-if="eligibleCompletedAttempts === 0" class="no-samples" data-testid="stress-no-samples">
        {{ t("stress.noSamples") }}
      </div>
      <template v-else>
        <div class="summary" data-testid="stress-summary">{{ summary }}</div>
        <h4 class="block-title">{{ t("stress.latency") }}</h4>
        <a-table
          :data-source="latencyRows"
          :columns="latencyColumns"
          row-key="key"
          :pagination="false"
          size="small"
          data-testid="stress-latency"
        />
        <div class="dist">
          <div>
            <h4 class="block-title">{{ t("stress.statusDist") }}</h4>
            <a-table
              :data-source="statusRows"
              :columns="statusColumns"
              row-key="label"
              :pagination="false"
              size="small"
              data-testid="stress-status-dist"
            />
          </div>
          <div>
            <h4 class="block-title">{{ t("stress.errorKinds") }}</h4>
            <a-table
              :data-source="errorRows"
              :columns="errorColumns"
              row-key="label"
              :pagination="false"
              size="small"
              data-testid="stress-error-kinds"
            />
          </div>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
[data-ai-scenario]:focus, :deep([data-ai-endpoint]:focus), [data-testid]:focus { outline: 2px solid var(--accent, #4276cf); outline-offset:-2px; }
.stress-report {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 4px;
  min-width: 0;
  color: var(--text);
  font-size: 13px;
  line-height: 1.6;
}
.stress-report p { margin: 6px 0; }
.stress-console { min-width: 0; }
.stress-console details { padding-block: 7px; border-top: 1px solid var(--divider); }
.stress-console details[open] summary { margin-bottom: 8px; }
.stress-console small { font-weight: normal; color: var(--text-muted); }
.stress-report h4 { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--text); }
.analyze-button { min-height:28px; padding:3px 10px; border:1px solid var(--border); background:var(--bg); border-radius:6px; font:inherit; color:var(--text); cursor:pointer; }
.analyze-button:hover:not(:disabled) {color:var(--accent); border-color:var(--accent)}
.analyze-button:disabled {opacity:.55; cursor:default}
.identity { overflow-wrap: anywhere; color: var(--text-muted); font-size: 12px; }
.identity-label { color: var(--text-subtle); }
.business-id summary { cursor: pointer; }
.business-id code { user-select: all; overflow-wrap: anywhere; }
.identity strong { color: var(--text); }
.copy-run { margin-left: auto; color: var(--accent); cursor: pointer; background: transparent; border: 0; font: inherit; }
.run-id { user-select: all; font-family: var(--font-mono); }
.report-heading { padding: 12px 14px; background: var(--subtle); border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); }
.report-heading .identity { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin: 0; }
.report-heading .times { margin: 4px 0 0; font-size: 12px; color: var(--text-muted); }
.report-heading time { color: var(--text-muted); font-size: 12px; }

/* —— 结论摘要 —— */
.conclusion { padding: 14px 16px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: var(--bg); box-shadow: var(--shadow-xs); }
.conclusion-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.conclusion-head h4 { margin: 0; font-size: 15px; font-weight: 600; }
.verdict-wrap { display: inline-flex; align-items: baseline; gap: 8px; }
.verdict { display: inline-flex; align-items: center; padding: 3px 12px; border-radius: var(--radius-full, 999px); border: 1px solid var(--border); background: var(--subtle); font-size: 15px; font-weight: 600; }
.verdict-label { font-size: 11px; color: var(--text-muted); }
.verdict[data-verdict="passed"] { background: var(--pass-weak); border-color: var(--pass-border); color: var(--pass); }
.verdict[data-verdict="failed"], .verdict[data-verdict="aborted"] { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.verdict[data-verdict="incomplete"], .verdict[data-verdict="no-data"] { background: var(--warn-weak); border-color: var(--warn-border); color: var(--warn); }
.stress-report { container-type:inline-size; }
.coverage-warning { background:var(--warn-weak); color:var(--warn); border-radius:5px; padding:2px 6px; }
.load-summary, .stop-summary { display:flex; flex-wrap:wrap; gap:6px 18px; margin:10px 0; }
.load-summary { color:var(--text-muted); }
.metric-cards { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin-top:12px; }
@container (min-width: 1000px) { .metric-cards {grid-template-columns:repeat(6,minmax(0,1fr));} }
@container (max-width: 500px) { .metric-cards {grid-template-columns:repeat(2,minmax(0,1fr));} }
.metric-card { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--bg); min-width: 0; }
.metric-label { font-size: 11px; color: var(--text-muted); }
.metric-value { font-size: 20px; font-weight: 600; line-height: 1.25; color: var(--text); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.metric-unit { margin-left: 3px; font-size: 12px; font-weight: 500; color: var(--text-muted); }
.metric-note { font-size: 11px; color: var(--text-muted); overflow-wrap: anywhere; }
.metric-card.tone-warn { border-color: var(--warn-border); background: var(--warn-weak); }
.metric-card.tone-warn .metric-value, .metric-card.tone-warn .metric-note { color: var(--warn); }
.metric-card.tone-fail { border-color: var(--fail-border); background: var(--fail-weak); }
.metric-card.tone-fail .metric-value, .metric-card.tone-fail .metric-note { color: var(--fail); }
.metric-card.tone-muted .metric-value { color: var(--text-muted); font-size: 15px; }
.bottleneck { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--divider); }
.bottleneck-title { font-size: 11px; color: var(--text-muted); }
.bottleneck ul { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.bottleneck li { display: flex; align-items: flex-start; gap: 6px; font-size: 12px; color: var(--text-secondary); overflow-wrap: anywhere; }
.bottleneck li.tone-fail { color: var(--fail); }
.bottleneck li.tone-warn { color: var(--warn); }
.bottleneck li.tone-ok { color: var(--pass); }
.bottleneck-icon { flex: none; margin-top: 2px; }

/* —— 明细 —— */
.population-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.population-card, .fact-section { padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: var(--bg); }
.population-card { border-top: 3px solid var(--accent); }
.population-card p, .fact-section p { font-size: 12px; }
.population-lead strong { display: inline-block; margin-right: 8px; font-size: 22px; line-height: 1.35; color: var(--text); font-variant-numeric: tabular-nums; }
.population-note, .legacy-note, .empty-note, .section-hint { color: var(--text-muted); font-size: 12px; }
.completeness { display: flex; flex-wrap: wrap; gap: 4px 20px; border: 1px solid var(--border); padding: 8px 14px; border-radius: var(--radius-md, 8px); background: var(--subtle); }
.completeness p { margin: 0; font-size: 12px; }
.stress-report > details { min-width: 0; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); padding: 10px 14px; background: var(--bg); }
.stress-report > details[open] > summary { margin-bottom: 10px; }
.stress-report > details.advanced { background: var(--subtle); }
.stress-report summary { cursor: pointer; font-weight: 600; overflow-wrap: anywhere; font-size: 13px; color: var(--text); }
.stress-report summary:hover { color: var(--accent); }
.table-scroll { max-height: 340px; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-sm, 6px); scrollbar-gutter: stable; }
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 12px; font-variant-numeric: tabular-nums; }
td, th { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--divider); white-space: nowrap; vertical-align: top; }
th { position: sticky; top: 0; background: var(--subtle); z-index: 1; font-weight: 600; color: var(--text-muted); }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover td { background: var(--hover); }
.business-id { min-width: 160px; max-width: 320px; white-space: normal; overflow-wrap: anywhere; }
.field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 20px; margin: 10px 0 0; }
.field-grid dt { color: var(--text-muted); font-size: 12px; }
.field-grid dd { margin: 2px 0 0; overflow-wrap: anywhere; }
.failure-counts { display: flex; flex-wrap: wrap; gap: 6px 20px; }
.failure-counts span { font-size: 12px; }
.safety ul { padding-left: 20px; }
.blocked-target { display: grid; gap: 4px; border: 1px solid var(--warn-border); border-radius: var(--radius-md, 8px); padding: 10px 12px; background: var(--warn-weak); overflow-wrap: anywhere; }
.safety li { margin: 10px 0; }
.safety, .generator, .violations { padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); min-width: 0; overflow: auto; }
.safety, .generator, .violations { font-size: 12px; }
.block-title { margin: 4px 0 0; font-size: 13px; font-weight: 600; }
.node-path { min-width: 12em; white-space: normal; overflow-wrap: anywhere; }
.node-path details { padding: 0; margin-top: 4px; }
.node-path summary { font-size: 12px; color: var(--text-muted); cursor: pointer; }
.node-path code { user-select: all; overflow-wrap: anywhere; white-space: normal; }
.no-samples { color: var(--text-muted); }
.dist { display: flex; gap: 16px; }
.dist > div { flex: 1; min-width: 0; }
.saturated-warning { border: 1px solid var(--fail-border); background: var(--fail-weak); color: var(--fail); padding: 8px 12px; border-radius: var(--radius-md, 8px); font-weight: 600; font-size: 12px; }
.summary { color: var(--text-muted); }
@media (max-width: 900px) {
  .population-grid { grid-template-columns: minmax(0, 1fr); }
  .dist { flex-direction: column; }
  .report-heading, .population-card, .fact-section, .stress-report > details, .conclusion { padding: 12px; }
}
</style>
