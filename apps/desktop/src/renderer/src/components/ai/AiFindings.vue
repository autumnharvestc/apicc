<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { AiBusinessResultDto } from "../../../../shared/ai/contract.js";

const props = defineProps<{ result: Extract<AiBusinessResultDto, { purpose: "report-analysis" }>;
  canLocate?: (id: string) => boolean; location?: "local" | "agent" }>();
defineEmits<{ locate: [id: string] }>();
const { t, locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
const obj = (item: unknown): Record<string, unknown> =>
  item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {};
const items = (input: unknown) => Array.isArray(input) ? input.map(obj) : [];
const label = (input: unknown) => typeof input === "number" || typeof input === "string" && input.length ? input : t("ai.notCollected");
const collected = computed(() => props.result.evidence.filter(f => f.state === "collected" && f.value != null));
const fact = (kind: string) => collected.value.find(item => item.kind === kind);
const data = (kind: string) => obj(fact(kind)?.value);
const primary = computed(() => collected.value.find(f => ["case-outcome", "debug-outcome"].includes(f.kind)
  && obj(f.value).passed === false && !obj(f.value).skipped) ?? fact("debug-failure") ??
  collected.value.find(f => f.kind === "trace-event" && obj(f.value).state === "failed") ??
  fact("stress-verdict") ?? fact("debug-exchange") ?? fact("logical-summary") ?? collected.value[0]);
const focus = computed(() => obj(primary.value?.value));
const assertion = computed(() => items(focus.value.assertions).find(a => a.pass === false));
const events = computed(() => collected.value.filter(item => item.kind === "trace-event").map(item => obj(item.value)));
const event = computed(() => events.value.find(item => item.state === "failed" || item.type === "node-failure") ?? events.value[0]);
const retries = computed(() => events.value.filter(row => row.type === "retry-wait").length);
const stress = computed(() => collected.value.some(item => item.kind.startsWith("stress-")));
const buckets = computed(() => items(data("stress-timeline").buckets));
const compared = computed(() => !!props.result.source.comparison && data("comparison").directlyComparable === true);
const samples = computed(() => data("stress-requests"));
const metrics = computed(() => data("stress-metrics"));
const percentiles = computed(() => obj(obj(metrics.value.latency).value));
const summary = computed(() => data("logical-summary"));
const failureText = computed(() => assertion.value?.message ?? focus.value.error ?? focus.value.message ?? focus.value.failureKind ?? focus.value.status);
const unavailable = computed(() => props.result.evidence.filter(item => item.state !== "collected" || item.truncated).length);
</script>
<template>
  <div class="ai-card ai-findings" data-testid="ai-findings">
    <h3>{{ tr("首要证据", "Primary evidence") }}</h3>
    <p v-if="primary">
      <strong v-if="focus.apiName || focus.caseName">{{ [focus.apiName, focus.caseName].filter(Boolean).join(" / ") }}</strong>
      <strong v-else>{{ t("ai.observedFacts") }}</strong>
      <span v-if="assertion"> · {{ tr("断言失败", "Failed assertion") }}</span>
      <span v-if="failureText"> · {{ label(failureText) }}</span>
      <button v-if="canLocate?.(primary.id)" type="button" class="ai-btn-ghost" @click="$emit('locate',primary.id)">{{ tr("查看原始位置", "Show in report") }}</button>
    </p>
    <p v-else>{{ t("ai.notCollected") }}</p>
    <p v-if="!stress">{{ tr("逻辑失败 / 总计", "Logical failures / total") }} {{ label(summary.failed) }} / {{ label(summary.total) }}
      · {{ tr("实际发起请求", "Requests started") }} {{ label(data("request-summary").requestStarted) }}</p>
    <template v-if="event">
      <p>{{ tr("分支", "Branch") }} {{ label(event.branchId ?? items(event.invocationPath).at(-1)?.branchId) }}
        · {{ tr("尝试", "Attempt") }} {{ label(event.attempt) }} · {{ tr("所选证据中等待重试", "Retry waits in selected evidence") }} {{ retries }}</p>
      <p>{{ tr("请回到节点核对分支条件、响应提取及下游变量。缺少赋值记录时无法判定变量在哪一步中断。", "Inspect the node’s condition, response extraction and downstream variables. Missing assignment records prevent tracing a break in the value chain.") }}</p>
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
      <p>{{ compared ? tr("已有同口径基线，差异见对比明细。", "Comparable baseline available. See the metric deltas below.") :
        tr("缺少可比基线，无法判断趋势。", "A comparable baseline is required for trend analysis.") }}
        {{ tr("缺少服务端观测时，瓶颈仅为假设。","Bottlenecks remain hypotheses without server observations.") }}</p>
    </template>
    <p>{{ tr("下一步", "Next check") }} · {{ result.analysis.checks[0]?.text ?? tr("核对原始报告和断言。","Check the original report and assertions.") }}</p>
    <p class="ai-hint">{{ t("ai.limitations") }} · {{ result.analysis.limitations[0] ?? tr("仅使用所选证据。","Only selected evidence is used.") }}
      <span v-if="unavailable"> · {{ tr("未完整采集", "Incomplete facts") }} {{ unavailable }}</span></p>
  </div>
</template>
<style scoped>
.ai-findings { overflow-wrap: anywhere; }
.ai-findings p { margin: .25rem 0; }
</style>
