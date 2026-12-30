<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressReportV2 } from "@apitern/core";
import {
  arrival,
  color,
  endLabel,
  planEndLabel,
  loadLabel,
  measuredOffset,
  phaseLabel,
  type Lane,
} from "../execution/scenarioLoad.js";
import StressTimeline from "./StressTimeline.vue";

const props = defineProps<{ report: StressReportV2 }>();
const { t, te, locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const selected = ref(0);
watch(
  () => props.report,
  () => {
    selected.value = 0;
  },
);
const number = (n: number) => n.toLocaleString(locale.value, { maximumFractionDigits: 2 });
const pool = computed(() => props.report.load.keyPool);
function reason(code: string) {
  for (const prefix of ["stressFinal.codes.", "stressPresentation.codes.", "stressTrust."])
    if (te(prefix + code)) return t(prefix + code);
  return code;
}
const metrics = computed(() => {
  const { iterations, requests } = props.report;
  return [
    [en.value ? "Iterations started" : "启动迭代", number(iterations.started)],
    [en.value ? "Requests started" : "请求数", number(requests.started)],
    [en.value ? "Failed requests" : "失败请求", number(requests.failed)],
    [en.value ? "Dropped iterations" : "丢弃迭代", number(iterations.dropped)],
  ];
});
const headers = computed(() =>
  en.value
    ? [
        "Scenario",
        "Planned",
        "Observed",
        "Iterations",
        "Requests",
        "Failed iterations",
        "Dropped",
        "Iteration P95",
        "Stop reason",
      ]
    : ["场景名称", "计划负载", "实际负载", "迭代数", "请求数", "失败迭代", "丢弃迭代", "迭代 P95", "停止原因"],
);
const rows = computed(() =>
  (props.report.scenarios ?? []).flatMap((result, i) => {
    const lane = props.report.plan.scenarios?.[i] as Lane | undefined;
    const obs = result.observation;
    if (!lane?.schedule || !obs) return [];
    const { load } = lane.schedule;
    const rate = obs.actualStartRate;
    const actual =
      obs.startOffsetMs === null
        ? en.value
          ? "Not started"
          : "未启动"
        : arrival(load)
          ? rate.availability === "available"
            ? number(rate.value) + (en.value ? " iter/s" : " 次迭代/秒")
            : reason(rate.reason)
          : (en.value ? "Peak " : "峰值 ") + number(obs.peakActiveVus) + " VU";
    return [{ lane, obs, result, actual, planned: loadLabel(load, en.value), index: i }];
  }),
);
const chosen = computed(() => rows.value[selected.value]);
</script>
<template>
  <section class="scenarios" data-testid="stress-scene-results">
    <strong v-if="report.plan.scenarios?.some(row=>row.schedule)">{{planEndLabel(report.plan,en)}}</strong>
    <div class="totals">
      <div v-for="[label, value] in metrics" :key="label">
        {{ label }}<strong>{{ value }}</strong>
      </div>
    </div>
    <div v-if="pool" class="pool" data-testid="stress-key-pool">
      <h3>{{ en ? "Key pool" : "Key 池" }}</h3>
      <div class="counts">
        <span>{{ en ? "Published" : "成功入池" }} {{ number(pool.published) }}</span>
        <span :class="{ warn: pool.duplicates }">{{ en ? "Duplicate" : "重复" }} {{ number(pool.duplicates) }}</span>
        <span :class="{ warn: pool.rejected }"
          >{{ en ? "Create or extraction failed" : "创建或提取失败" }} {{ number(pool.rejected) }}</span
        >
        <span>{{ en ? "Deleted" : "已删除" }} {{ number(pool.consumed) }}</span>
        <span>{{ en ? "Remaining" : "池中剩余" }} {{ number(pool.remaining) }}</span>
        <span :class="{ warn: pool.quarantined }"
          >{{ en ? "Quarantined" : "隔离" }} {{ number(pool.quarantined) }}</span
        >
        <b :class="{ warn: pool.remaining + pool.quarantined }"
          >{{ en ? "Uncleared" : "未清理" }} {{ number(pool.remaining + pool.quarantined) }}</b
        >
      </div>
      <p v-if="pool.remaining || pool.quarantined" class="warn">
        {{
          en
            ? "Check remaining and quarantined keys manually. Failed or aborted operations isolate the key and prevent reuse."
            : "请人工核查剩余和隔离数据。修改或删除失败、中止时会隔离 Key，后续不再使用。"
        }}
      </p>
      <p v-if="pool.duplicates || pool.rejected">
        {{
          en
            ? "Check the create response and key uniqueness. Only published keys are tracked for cleanup."
            : "请核查创建响应和 Key 唯一性。未清理数量仅统计成功入池的 Key。"
        }}
      </p>
    </div>
    <h3>{{ pool ? (en ? "Phase results" : "阶段明细") : en ? "Scenario results" : "场景明细" }}</h3>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th v-for="title in headers" :key="title">{{ title }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="({ result: r, planned, actual, obs, index, lane }, i) in rows"
            :key="index"
            :class="{ active: selected === i }"
            @click="selected = i"
          >
            <td>
              <b v-if="lane.keyFlow" class="phase">{{ phaseLabel(lane.keyFlow, en, r.name) }}</b>
              <button :title="r.name" :data-ai-scenario="index" :aria-pressed="selected === i" @click="selected = i">
                <i :style="{ background: color(index) }"></i>{{ r.name }}
              </button>
            </td>
            <td>{{ planned }}</td>
            <td>{{ actual }}</td>
            <td>{{ number(r.started) }}</td>
            <td>{{ number(obs.requests.started) }}</td>
            <td>{{ number(r.failed) }}</td>
            <td>{{ number(obs.dropped) }}</td>
            <td>
              {{
                r.latency.availability === "available" ? number(r.latency.value.p95) + " ms" : reason(r.latency.reason)
              }}
            </td>
            <td>{{ obs.poolEmpty ? (en ? "Key pool empty" : "Key 池已空") : t("stressTrust." + obs.stopReason) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="chosen" class="trend">
      <div v-if="chosen.lane.keyFlow" class="counts">
        <b
          >{{ phaseLabel(chosen.lane.keyFlow, en, chosen.result.targetLabel || chosen.result.name) }} ·
          {{ chosen.result.targetLabel || chosen.result.name }}</b
        >
        <span>Key · {{ chosen.lane.keyFlow.variable }}</span>
        <span>{{ en ? "End by" : "结束条件" }} {{ endLabel(chosen.lane.schedule, en) }}</span>
        <span v-if="chosen.obs.startOffsetMs !== null && chosen.obs.endOffsetMs !== null">
          {{ en ? "Launch window since measurement" : "测量开始后的发压窗口" }}
          {{ measuredOffset(chosen.obs.startOffsetMs, en) }} – {{ measuredOffset(chosen.obs.endOffsetMs, en) }}
        </span>
        <span>{{ en ? "Aborted iterations" : "中止迭代" }} {{ number(chosen.result.aborted) }}</span>
        <span>{{ en ? "Failed requests" : "失败请求" }} {{ number(chosen.obs.requests.failed) }}</span>
      </div>
      <select v-model="selected" :aria-label="headers[0]" data-testid="scene-trend-picker">
        <option v-for="({ result }, i) in rows" :key="i" :value="i">{{ result.name }}</option>
      </select>
      <StressTimeline
        v-if="chosen.obs.trend.some((point) => point.endOffsetMs > point.startOffsetMs)"
        :detail="chosen.index"
        :rows="[chosen.lane]"
        :actual="chosen.obs.trend"
      />
      <p v-else>{{ t("stress.workbench.notCollected") }}</p>
      <p v-if="chosen.lane.keyFlow && chosen.obs.trend.length === 1">
        {{ en ? "Only one window. There is no trend to compare." : "仅一个观测窗口，无法判断变化趋势。" }}
      </p>
    </div>
  </section>
</template>
<style scoped>
.scenarios {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--control-bg);
  padding: 14px 16px;
  container-type: inline-size;
}
.totals {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  padding: 12px 0;
  background: var(--accent-weak);
  border-radius: 8px;
}
.totals div {
  padding: 0 18px;
  color: var(--text-muted);
  font-size: 13px;
}
.totals div + div {
  border-left: 1px solid var(--border);
}
strong {
  display: block;
  color: var(--text);
  font-size: 22px;
  font-weight: 620;
  font-variant-numeric: tabular-nums;
}
h3 {
  font-size: 16px;
  margin: 16px 0 10px;
}
.scroll {
  overflow: auto;
  border-radius: 7px;
  border: 1px solid var(--border);
}
table {
  width: 100%;
  border-collapse: collapse;
  white-space: nowrap;
  font-size: 13px;
  text-align: left;
  font-variant-numeric: tabular-nums;
}
td,
th {
  padding: 8px 10px;
}
th {
  background: var(--bg);
  font-weight: 550;
}
tr + tr {
  border-top: 1px solid var(--divider);
}
tbody tr {
  cursor: pointer;
}
tbody tr:hover,
.active {
  background: color-mix(in srgb, var(--accent-weak) 60%, transparent);
}
button {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  padding: 0;
  cursor: pointer;
  text-align: left;
  max-width: 170px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
i {
  display: inline-block;
  height: 11px;
  width: 11px;
  border-radius: 3px;
  margin-right: 7px;
}
.trend {
  margin-top: 18px;
}
.phase {
  display: block;
  font-size: 12px;
  margin-bottom: 4px;
}
.counts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  margin-bottom: 10px;
}
.scenarios p {
  color: var(--text-muted);
  font-size: 13px;
  margin: 6px 0;
}
.scenarios .warn {
  color: var(--fail);
}
.trend :deep(header) {
  margin-right: 190px;
  min-height: 30px;
  flex-wrap: wrap;
}
select {
  float: right;
  max-width: 174px;
  padding: 4px 10px;
  font: inherit;
  color: var(--text);
  border: 1px solid var(--border);
  background: var(--control-bg);
  border-radius: 6px;
  height: 30px;
}
@container (max-width:600px) {
  .totals {
    grid-template-columns: repeat(2, 1fr);
    gap: 8px 0;
  }
  .trend :deep(header) {
    margin-right: 0;
  }
  select {
    float: none;
    margin-bottom: 8px;
  }
}
</style>
