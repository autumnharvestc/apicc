<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressReportV2 } from "@apicc/core";
import { arrival, color, loadLabel, type Lane } from "../execution/scenarioLoad.js";
import StressTimeline from "./StressTimeline.vue";

const props = defineProps<{ report: StressReportV2 }>();
const { t, locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const selected = ref(0);
watch(
  () => props.report,
  () => {
    selected.value = 0;
  },
);
const number = (n: number) => n.toLocaleString(locale.value, { maximumFractionDigits: 2 });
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
    ? ["Scenario", "Planned", "Observed", "Iterations", "Requests", "Failed", "Dropped", "Iteration P95", "Stop reason"]
    : ["场景名称", "计划负载", "实际负载", "迭代数", "请求数", "失败迭代", "丢弃迭代", "迭代 P95", "停止原因"],
);
const rows = computed(() =>
  (props.report.scenarios ?? []).flatMap((result, i) => {
    const lane = props.report.plan.scenarios?.[i] as Lane | undefined;
    const obs = result.observation;
    if (!lane?.schedule || !obs) return [];
    const { load } = lane.schedule;
    const rate = obs.actualStartRate;
    const actual = arrival(load)
      ? rate.availability === "available"
        ? number(rate.value) + (en.value ? " iter/s" : " 次迭代/秒")
        : "—"
      : (en.value ? "Peak " : "峰值 ") + number(obs.peakActiveVus) + " VU";
    return [{ lane, obs, result, actual, planned: loadLabel(load, en.value), index: i }];
  }),
);
const chosen = computed(() => rows.value[selected.value]);
</script>
<template>
  <section class="scenarios" data-testid="stress-scene-results">
    <div class="totals">
      <div v-for="[label, value] in metrics" :key="label">
        {{ label }}<strong>{{ value }}</strong>
      </div>
    </div>
    <h3>{{ en ? "Scenario results" : "场景明细" }}</h3>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th v-for="title in headers" :key="title">{{ title }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="({ result: r, planned, actual, obs, index }, i) in rows"
            :key="index"
            :class="{ active: selected === i }"
            @click="selected = i"
          >
            <td>
              <button :title="r.name" :aria-pressed="selected === i" @click="selected = i">
                <i :style="{ background: color(index) }"></i>{{ r.name }}
              </button>
            </td>
            <td>{{ planned }}</td>
            <td>{{ actual }}</td>
            <td>{{ number(r.started) }}</td>
            <td>{{ number(obs.requests.started) }}</td>
            <td>{{ number(r.failed) }}</td>
            <td>{{ number(obs.dropped) }}</td>
            <td>{{ r.latency.availability === "available" ? number(r.latency.value.p95) + " ms" : "—" }}</td>
            <td>{{ t("stressTrust." + obs.stopReason) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="chosen" class="trend">
      <select v-model="selected" :aria-label="headers[0]" data-testid="scene-trend-picker">
        <option v-for="({ result }, i) in rows" :key="i" :value="i">{{ result.name }}</option>
      </select>
      <StressTimeline
        v-if="chosen.obs.trend.length"
        :detail="chosen.index"
        :rows="[chosen.lane]"
        :actual="chosen.obs.trend"
      />
      <p v-else>{{ t("stress.workbench.notCollected") }}</p>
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
