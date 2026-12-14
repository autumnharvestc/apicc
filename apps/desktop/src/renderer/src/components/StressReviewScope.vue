<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan } from "@apicc/core";
import {
  color,
  durationLabel,
  endLabel,
  loadLabel,
  phased,
  phaseLabel,
  projectedPeak,
  rowsOf,
  targetName,
  type Schedule,
} from "../execution/scenarioLoad.js";
import type { StressChoice } from "../execution/stressTargets.js";
import { toStressTrial } from "../../../shared/stressTrial.js";
import StressPhaseScope from "./StressPhaseScope.vue";
const props = defineProps<{ plan: StressPlan; targets?: StressChoice[]; trial: boolean; disabled?: boolean }>();
const selected = defineModel<number[]>({ required: true });
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const phases = computed(() => phased(props.plan));
const rows = computed(() =>
  rowsOf(phases.value && props.trial ? toStressTrial(props.plan) : props.plan, props.targets),
);
const schedules = computed<Schedule[]>(() =>
  rows.value[0]?.schedule ? rows.value.map((r) => r.schedule!) : [{ ...props.plan, delayMs: 0 }],
);
const peak = computed(() => projectedPeak(schedules.value, false));
const rate = computed(() => projectedPeak(schedules.value, true));
function toggle(i: number) {
  selected.value = selected.value.includes(i)
    ? selected.value.filter((k) => k !== i)
    : [...selected.value, i].sort((a, b) => a - b);
}
</script>
<template>
  <div class="scope" data-testid="stress-review-scope">
    <StressPhaseScope v-if="phases" :rows="rows" :trial="trial" />
    <header v-else-if="trial">
      <strong>{{ en ? "Select scenarios" : "选择场景" }}</strong>
      <span>{{ en ? "Selected" : "已选" }} {{ selected.length }} / {{ rows.length }}</span>
      <button
        type="button"
        :disabled="disabled"
        @click="selected = selected.length === rows.length ? [] : rows.map((_, i) => i)"
      >
        {{ selected.length === rows.length ? (en ? "Clear" : "清空") : en ? "Select all" : "全选" }}
      </button>
    </header>
    <div v-else class="stats">
      <div>
        {{ en ? "Scenarios" : "场景" }}<b>{{ rows.length }}</b>
      </div>
      <div>
        {{ en ? "Duration / limit" : "时长或上限" }}<b>{{ endLabel(plan, en) || (en ? "By count" : "按次数结束") }}</b>
      </div>
      <div v-if="!rows[0]?.schedule">
        {{ en ? "Shared load" : "共享负载" }}<b>{{ loadLabel(plan.load, en) }}</b>
      </div>
      <div v-else-if="peak != null && peak !== 0">
        {{ en ? "VU peak" : "并发型场景峰值" }}<b>{{ peak + " VU" }}</b>
      </div>
      <div v-if="rows[0]?.schedule && rate">
        {{ en ? "Arrival rate" : "到达率" }}<b>{{ rate }} {{ en ? "iter/s" : "次迭代/秒" }}</b>
      </div>
    </div>
    <div class="scroll">
      <table :class="{ phased: phases }">
        <thead>
          <tr>
            <th v-if="phases">{{ en ? "Phase / Key" : "阶段 / Key 变量" }}</th>
            <th>{{ en ? "Scenario" : "场景名称" }}</th>
            <template v-if="trial"
              ><th>{{ en ? "Target" : "执行目标" }}</th>
              <th>{{ en ? "Iterations" : "试跑次数" }}</th></template
            >
            <template v-else-if="rows[0]?.schedule"
              ><th>{{ en ? "Target" : "执行目标" }}</th>
              <th>{{ en ? "Load" : "负载" }}</th>
              <th>{{ phases ? (en ? "Phase delay" : "阶段内延迟") : en ? "Start" : "启动时间" }}</th>
              <th>{{ phases ? (en ? "End by" : "结束条件") : en ? "End at / limit" : "结束时间或上限" }}</th></template
            >
            <template v-else
              ><th>{{ en ? "Target" : "执行目标" }}</th>
              <th>{{ en ? "Weight" : "权重" }}</th></template
            >
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in rows" :key="i" :class="{ active: trial && !phases && selected.includes(i) }">
            <td v-if="row.keyFlow">
              <strong>{{ phaseLabel(row.keyFlow, en, row.name) }}</strong
              ><br />{{ row.keyFlow.variable }}
            </td>
            <td>
              <label
                ><input
                  v-if="trial && !phases"
                  type="checkbox"
                  :checked="selected.includes(i)"
                  :data-testid="'trial-select-' + i"
                  :disabled="disabled"
                  @change="toggle(i)"
                />
                <i class="dot" :style="{ background: color(i) }"></i>{{ row.name }}</label
              >
            </td>
            <template v-if="!trial && row.schedule"
              ><td>{{ targetName(row.target, targets) }}</td>
              <td>{{ loadLabel(row.schedule.load, en) }}</td>
              <td>{{ durationLabel(row.schedule.delayMs, en) }}</td>
              <td>{{ endLabel(row.schedule, en, phases ? 0 : row.schedule.delayMs) }}</td></template
            >
            <template v-else
              ><td>
                <span class="kind">{{
                  row.target.kind === "workflow" ? (en ? "Workflow" : "工作流") : en ? "Case" : "用例"
                }}</span>
                {{ targetName(row.target, targets) }}
              </td>
              <td v-if="row.keyFlow">
                {{
                  en
                    ? "Up to " + row.schedule?.termination.maxIterations
                    : "最多 " + row.schedule?.termination.maxIterations + " 次"
                }}
              </td>
              <td v-else>{{ trial ? (selected.includes(i) ? (en ? "1" : "1 次") : "—") : row.weight }}</td></template
            >
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
<style scoped>
@import "../styles/stress-scenes.css";
.scope {
  font-size: 14px;
  margin: 12px 0;
  min-width: 0;
}
.stats,
header,
label {
  display: flex;
  align-items: center;
  gap: 12px;
}
header {
  margin-bottom: 10px;
}
header span {
  color: var(--text-muted);
}
header button {
  margin-left: auto;
  color: var(--accent);
  background: none;
  border: none;
}
.stats {
  background: var(--subtle);
  padding: 12px 4px;
  border-radius: 8px;
  margin-bottom: 12px;
  gap: 0;
}
.stats div {
  flex: auto;
  padding-inline: 16px;
  font-size: 13px;
  color: var(--text-muted);
}
.stats div + div {
  border-left: 1px solid var(--border);
}
b {
  display: block;
  font-size: 16px;
  font-weight: 600;
  margin-top: 4px;
  color: var(--text);
}
.scroll {
  border: 1px solid var(--border);
  border-radius: 8px;
  max-height: 34vh;
  overflow: auto;
}
table {
  border-collapse: collapse;
  width: 100%;
  text-align: left;
  font-size: 13px;
}
th,
td {
  padding: 7px 12px;
  text-align: left;
  overflow-wrap: anywhere;
  max-width: 250px;
  border-bottom: 1px solid var(--divider);
}
th {
  background: var(--subtle);
  position: sticky;
  top: 0;
  color: var(--text-muted);
}
.active {
  background: var(--accent-weak);
}
.phased th,
.phased strong {
  white-space: nowrap;
}
.phased th,
.phased td {
  padding: 8px;
}
.phased td:nth-child(2),
.phased td:nth-child(3) {
  min-width: 88px;
}
.phased td:nth-child(n + 4) {
  min-width: 74px;
}
label:has(input) {
  cursor: pointer;
}
input[type="checkbox"] {
  accent-color: var(--accent);
  margin: 0;
  width: 16px;
  height: 16px;
  min-height: 0;
  flex: none;
}
</style>
