<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan } from "@apicc/core";
import { endLabel, independent } from "../execution/scenarioLoad.js";
const props = defineProps<{ plan: StressPlan; location: string; name: string }>();
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const label = computed(() => {
  const p = props.plan;
  const weight = p.scenarios && !independent(p) ? p.scenarios.map((s) => s.weight).join("∶") : "";
  return [
    (p.scenarios?.length ?? 1) + (en.value ? " scenarios" : " 个场景"),
    weight,
    p.scenarios?.at(-1)?.keyFlow ? p.scenarios.at(-1)!.keyFlow!.phase + (en.value?" phases":" 个阶段") :
    (p.termination.durationMs && !p.termination.maxIterations ? (en.value ? "Est. " : "预计 ") : "") +
      endLabel(p, en.value) || (en.value ? "By count" : "按次数结束"),
    props.location,
  ]
    .filter(Boolean)
    .join("　·　");
});
</script>
<template>
  <span class="summary-line" :title="[name, label].join(' · ')">{{ label }}</span>
</template>
<style scoped>
.summary-line {
  font-size: 13px;
  min-width: 80px;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
