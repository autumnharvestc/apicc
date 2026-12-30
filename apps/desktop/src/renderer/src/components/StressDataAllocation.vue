<script setup lang="ts">
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressReportV2 } from "@apitern/core";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";

const props = defineProps<{ plan: StressPlan; targets?: StressChoice[]; disabled?: boolean; prefix?: string;
  usage?: StressReportV2["load"]["dataAllocation"] }>();
const emit = defineEmits<{ invalid: [boolean] }>();
const { t } = useI18n({ useScope: "local", messages: {
  "zh-CN": {
    title: "用例数据分配", legacy: "每个 VU 从首行轮转（默认）", global: "跨 VU 逐次分配", "per-vu": "每个 VU 固定一行",
    warmup: "预热阶段耗尽", measurement: "正式测量阶段耗尽",
    exhaustion: "数据耗尽时", stop: "停止发压", cycle: "循环复用",
    boundary: "预热和正式测量共用行号，试跑从头分配。工作流按节点选择，需使用独立数据源。",
    collision: "循环后多个 VU 可能使用同一行。", rows: "可用 {n} 行", file: "文件行数在执行前核对",
    missing: "请先在用例中绑定非空数据集或数据文件。", reset: "当前只有工作流目标，请恢复默认分配，按节点选择数据。",
    unbound: "缺少数据或数据为空的用例", counts: "已用 {used} / {total} 行 · 预热分配 {warmup} 次 · 正式分配 {measured} 次",
  },
  en: {
    title: "Case data allocation", legacy: "Each VU cycles from the first row (default)", global: "Sequential across VUs", "per-vu": "Fixed row per VU",
    warmup: "Exhausted during warmup", measurement: "Exhausted during measurement",
    exhaustion: "On exhaustion", stop: "Stop launching", cycle: "Cycle rows",
    boundary: "Warmup and measurement share rows. Trials start over. Workflow nodes use their own selection and need separate sources.",
    collision: "Cycling can assign the same row to multiple VUs.", rows: "{n} rows available", file: "File rows checked before execution",
    missing: "Bind a nonempty dataset or file to the case first.", reset: "Only workflows remain. Restore default allocation to use node selection.",
    unbound: "Cases with missing or empty data", counts: "{used} / {total} rows used · {warmup} warmup assignments · {measured} measurement assignments",
  },
} });
const cases = computed(() => (props.plan.scenarios ?? [props.plan]).filter(s => s.target.kind === "case"));
const choices = computed(() => cases.value.map(({ target }) => {
  const matches = props.targets?.filter(c => stressKey(c.target) === stressKey(target)) ?? [];
  return matches.length && matches.every(m => m.dataRows === matches[0]?.dataRows) ? matches[0] : undefined;
}));
const missing = computed(() => choices.value.filter(c => c?.dataRows === 0).map(c => c!.label));
const rows = computed(() => choices.value.length === 1 ? choices.value[0]?.dataRows : undefined);
const policy = computed(() => props.plan.dataAllocation);
let hadLegacyPolicy = false;
watch(() => props.plan, () => { hadLegacyPolicy = false; });
watch(() => !props.usage && !!policy.value && (!cases.value.length || !!missing.value.length), v => emit("invalid", v), { immediate: true });
function changeMode(event: Event) {
  if (props.disabled || props.usage) return;
  const mode = (event.target as HTMLSelectElement).value;
  if (mode === "legacy") {
    delete props.plan.dataAllocation;
    if (hadLegacyPolicy && !props.plan.scenarios && props.plan.target.kind === "case") props.plan.dataPolicy = "vu-round-robin";
    return;
  }
  if (mode !== "global" && mode !== "per-vu") return;
  if (!policy.value) hadLegacyPolicy = props.plan.dataPolicy === "vu-round-robin";
  delete props.plan.dataPolicy;
  props.plan.dataAllocation = { mode, exhaustion: policy.value?.exhaustion ?? "stop" };
}
</script>
<template>
  <div v-if="usage && policy" class="usage" data-testid="stress-allocation-summary">
    <strong>{{ t("title") }}</strong>
    <span>{{ t(policy.mode) }} · {{ t(policy.exhaustion) }}</span>
    <span>{{ t("counts", { used: usage.distinctRows, total: usage.availableRows, warmup: usage.warmupAssignments, measured: usage.measurementAssignments }) }}</span>
    <strong v-if="usage.exhaustedAt">{{ t(usage.exhaustedAt.phase) }}
      <template v-if="usage.exhaustedAt.scenario !== undefined"> · {{ plan.scenarios?.[usage.exhaustedAt.scenario]?.name }}</template>
    </strong>
  </div>
  <div v-else-if="cases.length || policy" class="allocation">
    <label>{{ t("title") }}
      <select :disabled="disabled" :data-testid="prefix + 'allocation'" :value="policy?.mode ?? 'legacy'" @change="changeMode">
        <option value="legacy">{{ t("legacy") }}</option>
        <option v-for="mode in ['global', 'per-vu']" :key="mode" :value="mode" :disabled="!cases.length">{{ t(mode) }}</option>
      </select>
    </label>
    <label v-if="policy && cases.length">{{ t("exhaustion") }}
      <select :disabled="disabled" v-model="policy.exhaustion" :data-testid="prefix + 'exhaustion'">
        <option value="stop">{{ t("stop") }}</option>
        <option value="cycle">{{ t("cycle") }}</option>
      </select>
    </label>
    <span v-if="rows">{{ rows === "file" ? t("file") : t("rows", { n: rows }) }}</span>
    <p v-if="policy && !cases.length" role="alert">{{ t("reset") }}</p>
    <p v-else-if="policy && missing.length" role="alert">{{ t("missing") }} {{ t("unbound") }} · {{ missing.join(" / ") }}</p>
    <p v-else-if="policy">{{ t("boundary") }} <strong v-if="policy.exhaustion === 'cycle'">{{ t("collision") }}</strong></p>
  </div>
</template>
<style scoped>
.allocation, .usage { display: flex; align-items: end; gap: 6px 14px; flex-wrap: wrap; font-size: var(--font-size-sm); color: var(--text-muted); }
.usage { align-items: center; margin-block: 8px; overflow-wrap: anywhere; }
label { display: grid; min-width: 0; flex: 1 1 200px; gap: 4px; }
label:first-child { flex-basis: 260px; }
select { min-width: 0; width: 100%; height: 30px; background: var(--control-bg); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 0 8px; }
p { margin: 0; flex: 1 1 100%; overflow-wrap: anywhere; }
[role=alert] { color: var(--fail); }
</style>
