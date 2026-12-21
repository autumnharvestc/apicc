<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { AiBusinessResultDto } from "../../../../shared/ai/contract.js";
import { stressRows } from "../../ai/evidenceNavigation.js";

const props = defineProps<{ result: Extract<AiBusinessResultDto, { purpose: "report-analysis" }>;
  limitation?: string;
  canLocate?: (id: string, index?: number) => boolean; location?: "local" | "agent" }>();
defineEmits<{ locate: [id: string,index?: number] }>();
const { t, te, locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
const obj = (item: unknown): Record<string, unknown> =>
  item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {};
const items = (input: unknown) => Array.isArray(input) ? input.map(obj) : [];
const label = (input: unknown) => typeof input === "number" ? Number(input.toFixed(2))
  : typeof input === "string" && input.length ? input : t("ai.notCollected");
const collected = computed(() => props.result.evidence.filter(f => f.state === "collected" && f.value != null));
const fact = (kind: string) => collected.value.find(item => item.kind === kind);
const data = (kind: string) => obj(fact(kind)?.value);
const traces = computed(() => collected.value.filter(item=>item.kind==="trace-event"));
const sameVisit=(row:Record<string,unknown>,target:Record<string,unknown>)=>
  !!row.nodeVisitId && row.nodeVisitId===target.nodeVisitId && row.invocationId===target.invocationId;
const recovered=(row:Record<string,unknown>)=>row.visitRecovered === true || traces.value.some(f=>{
  const event=obj(f.value);
  return sameVisit(event,row) && (event.type==="recovered" || event.type==="node-end" && event.state==="passed");
});
const primary = computed(() => collected.value.find(f => ["case-outcome", "debug-outcome"].includes(f.kind)
  && obj(f.value).passed === false && !obj(f.value).skipped && !recovered(obj(f.value))) ?? fact("debug-failure") ??
  traces.value.find(f => obj(f.value).type==="node-failure" && !recovered(obj(f.value))) ??
  traces.value.find(f => obj(f.value).state==="failed" && !recovered(obj(f.value))) ??
  fact("stress-verdict") ?? fact("debug-exchange") ?? fact("logical-summary") ?? collected.value.find(f=>!recovered(obj(f.value))));
const focus = computed(() => obj(primary.value?.value));
const broken = computed(() => obj(focus.value.failedExtraction));
const assertion = computed(() => items(focus.value.assertions).find(a => a.pass === false));
const visits = computed(()=>traces.value.filter(f=>sameVisit(obj(f.value),focus.value)));
const failureTrace = computed(()=>visits.value.find(f=>obj(f.value).type==="node-failure")
  ?? visits.value.find(f=>obj(f.value).state==="failed" && obj(f.value).attempt===focus.value.attempt)
  ?? (primary.value?.kind==="trace-event"?primary.value:undefined));
const event = computed(()=>failureTrace.value ? obj(failureTrace.value.value) : focus.value.nodeVisitId ? focus.value : undefined);
const retries = computed(()=>visits.value.filter(f=>obj(f.value).type==="retry-wait").length);
const skipped = computed(()=>event.value?.invocationId ? traces.value.filter(f=>{
  const row=obj(f.value);
  return row.type==="node-skipped" && row.invocationId===event.value?.invocationId;
}).length : undefined);
const branch = computed(()=>event.value?.branchId ?? items(event.value?.invocationPath).reverse().find(row=>row.branchId)?.branchId
  ?? items(focus.value.invocationPath).reverse().find(row=>row.branchId)?.branchId);
const stress = computed(() => collected.value.some(item => item.kind.startsWith("stress-")));
const buckets = computed(() => items(data("stress-timeline").buckets));
const destinations = computed(()=>collected.value.flatMap(f=>stressRows(f)
  .filter(row=>props.canLocate?.(f.id,row.index)).map(row=>({...row,id:f.id}))));
function rowText(row:(typeof destinations.value)[number]){
  const d=row.value;
  if(row.kind==="scenario")return tr("场景","Scenario")+" · "+row.label+" · "+
    (d.schedule ? tr("独立负载","Independent load") : tr("权重","Weight")+" "+label(d.weight));
  const phase=typeof d.phase==="string" && te("stressFinal.codes."+d.phase) ? t("stressFinal.codes."+d.phase)
    : typeof d.phase==="string" && te("stressPresentation.codes."+d.phase) ? t("stressPresentation.codes."+d.phase) : tr("阶段","Phase");
  const title=row.kind==="phase"?phase+(d.stageId?" / "+label(d.stageId):""):tr("时间段","Interval");
  const requests=obj(d.requests);
  const metrics=[title,row.label];
  if(typeof requests.eligibleCompleted==="number")metrics.push(tr("请求样本","Requests")+" "+requests.eligibleCompleted);
  if(typeof requests.failed==="number")metrics.push(tr("失败","Failed")+" "+requests.failed);
  const p95=obj(obj(d.latency).value).p95, rps=obj(d.rps).value;
  if(typeof p95==="number")metrics.push("P95 "+label(p95)+" ms");
  if(typeof rps==="number")metrics.push(label(rps)+" req/s");
  return metrics.join(" · ");
}
const compared = computed(() => !!props.result.source.comparison && data("comparison").directlyComparable === true);
const samples = computed(() => data("stress-requests"));
const metrics = computed(() => data("stress-metrics"));
const percentiles = computed(() => obj(obj(metrics.value.latency).value));
const summary = computed(() => data("logical-summary"));
const failureText = computed(() => {
  const observed=assertion.value?.message ?? focus.value.error ?? focus.value.message;
  if(observed)return observed;
  const code=focus.value.failureKind ?? focus.value.status;
  if(typeof code==="string"){
    for(const prefix of ["stress.failure.","stress.workbench.verdict.","stressPresentation.states.","stressPresentation.codes."]){
      if(te(prefix+code))return t(prefix+code);
    }
  }
  return code;
});
const unavailable = computed(() => props.result.evidence.filter(item => item.state !== "collected" || item.truncated).length);
</script>
<template>
  <div class="ai-card ai-findings" data-testid="ai-findings">
    <h3>{{ tr("首要证据", "Primary evidence") }}</h3>
    <p v-if="primary">
      <strong v-if="focus.apiName || focus.caseName">{{ [focus.apiName, focus.caseName].filter(Boolean).join(" / ") }}</strong>
      <strong v-else>{{ t("ai.observedFacts") }}</strong>
      <span v-if="assertion"> · {{ tr("断言失败", "Failed assertion") }}</span>
      <span v-if="failureText && !(assertion && ['断言失败', 'Failed assertion'].includes(String(failureText)))"> · {{ label(failureText) }}</span>
      <button v-if="canLocate?.(primary.id)" type="button" class="ai-btn-ghost" @click="$emit('locate',primary.id)">{{ tr("查看原始位置", "Show in report") }}</button>
    </p>
    <p v-else>{{ t("ai.notCollected") }}</p>
    <p v-if="!stress">{{ tr("逻辑失败 / 总计", "Logical failures / total") }} {{ label(summary.failed) }} / {{ label(summary.total) }}
      · {{ tr("实际发起请求", "Requests started") }} {{ label(data("request-summary").requestStarted) }}</p>
    <p v-if="broken.index" data-testid="ai-first-extraction">
      {{tr("首个提取失败项", "First failed extraction")}} #{{broken.index}}<template v-if="broken.name"> · {{broken.name}}</template>
      <template v-if="broken.code==='EXTRACTION_MISSING'"> · {{tr("未找到必填值","Required value missing")}}</template>
      <template v-else-if="broken.code==='EXTRACTION_TYPE'"> · {{tr("值类型不符","Unexpected value type")}}</template>
    </p>
    <p v-else-if="event?.failureKind==='extraction' || focus.failureKind==='extraction'">{{tr("响应提取失败，先检查响应内容与提取路径，再核对下游变量引用。","Extraction failed. Check the response and extraction path, then inspect downstream variable references.")}}</p>
    <template v-if="event">
      <p>{{ tr("分支", "Branch") }} {{ label(branch) }}
        · {{ tr("尝试", "Attempt") }} {{ label(focus.attempt ?? event.attempt) }} · {{ tr("本次节点访问的重试等待记录", "Recorded retry waits for this node visit") }} {{ visits.length ? retries : t("ai.notCollected") }}</p>
      <p v-if="skipped">{{tr("同次工作流调用跳过的节点","Skipped nodes in this workflow invocation")}} {{skipped}}</p>
      <p v-if="!broken.index && event.type==='node-failure' && !event.failureKind && !focus.failureKind">{{ tr("缺少赋值记录，无法确认响应提取或下游变量是否异常。", "Assignment records are missing. Extraction and downstream values cannot be verified.") }}</p>
      <button v-if="failureTrace && failureTrace.id!==primary?.id && canLocate?.(failureTrace.id)" class="ai-btn-ghost" type="button" @click="$emit('locate',failureTrace.id)">{{tr("查看失败节点","Show failed node")}}</button>
    </template>
    <template v-if="stress">
      <p>{{ tr("场景", "Scenarios") }} {{ items(data("stress-plan").scenarios).length || t("ai.notCollected") }} ·
        {{ tr("阶段", "Phases") }} {{ items(fact("stress-phases")?.value).length || t("ai.notCollected") }} ·
        {{ tr("位置", "Location") }} {{ location ? t("onlineExecution." + location) : t("ai.notCollected") }}</p>
      <p v-if="buckets.length">{{ tr("相对开始时间", "Time from start") }} {{ label(buckets[0]?.startOffsetMs) }} – {{ label(buckets.at(-1)?.endOffsetMs) }} ms</p>
      <p>{{ tr("请求样本 / 失败", "Eligible requests / failures") }} {{ label(samples.eligibleCompleted) }} / {{ label(samples.failed) }}
        · P95 {{ label(percentiles.p95) }} ms · P99 {{ label(percentiles.p99) }} ms · {{ label(obj(metrics.rps).value) }} req/s</p>
      <p>{{ tr("并发上限", "Concurrency cap") }} {{ label(data("stress-load").maxRequestConcurrency) }}
        · {{ tr("有效限速", "Rate limit") }} {{ data("stress-load").effectiveMaxRps === null ? t("stressPresentation.noRpsLimit") : label(data("stress-load").effectiveMaxRps) + " req/s" }}</p>
      <p>{{ compared && result.source.kind==='local' ? tr("基线指标口径一致。执行进程的运行环境和资源预留未采集，不能据此判断性能趋势。", "Baseline metrics align. Missing runtime and resource reservations prevent inferring a performance trend.") :
        compared ? tr("已有同口径基线，差异见对比明细。", "Comparable baseline available. See the metric deltas below.") :
        tr("缺少可比基线，无法判断趋势。", "A comparable baseline is required for trend analysis.") }}
        {{ tr("缺少服务端观测时，瓶颈仅为假设。","Bottlenecks remain hypotheses without server observations.") }}</p>
      <details v-if="destinations.length">
        <summary>{{tr("定位场景、阶段或时间段","Locate a scenario, phase or interval")}}</summary>
        <div class="destinations">
          <button v-for="row in destinations" :key="row.id+'-'+row.index" type="button" class="ai-btn-ghost"
            :data-testid="'ai-locate-'+row.kind+'-'+row.index" @click="$emit('locate',row.id,row.index)">{{ rowText(row) }}</button>
        </div>
      </details>
    </template>
    <p>{{ tr("下一步", "Next check") }} · {{ result.analysis.checks[0]?.text ?? tr("核对原始报告和断言。","Check the original report and assertions.") }}</p>
    <p class="ai-hint">{{ t("ai.limitations") }} · {{ limitation ?? tr("仅使用所选证据。","Only selected evidence is used.") }}
      <span v-if="unavailable"> · {{ tr("未完整采集", "Incomplete facts") }} {{ unavailable }}</span></p>
  </div>
</template>
<style scoped>
.ai-findings { overflow-wrap: anywhere; }
.ai-findings p { margin: .25rem 0; }
.ai-findings summary { cursor:pointer; }
.destinations { max-height:16rem; overflow:auto; display:grid; gap:4px; }
.destinations button { min-height:32px; height:auto; white-space:normal; text-align:start; justify-content:start; }
</style>
