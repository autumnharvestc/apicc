<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiTestCase } from "@apitern/core";

type Operations = Pick<ApiTestCase, "preOperations" | "postOperations" | "assertions"> & Partial<Pick<ApiTestCase, "extractors">>;
const props = defineProps<{
  parameters: Record<string, string>;
  scripts?: string[];
  original?: Operations;
  adopted?: Operations;
}>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
const current = computed(() => props.adopted ?? props.original);
const scripts = computed(() => current.value
  ? [...current.value.preOperations, ...current.value.postOperations].map(item => item.content)
  : props.scripts ?? []);
// Case-local order from Core caseExecutor. Candidate numbers stay stable even
// when the user declines an earlier script. Ancestor hooks are outside this case.
const sequence = computed(() => {
  const row = current.value;
  if (!row) return [];
  const phase = (group: "preOperations" | "postOperations", label: string) =>
    row[group].map((operation, i) => {
      const ordinal = props.original?.[group].findIndex(op => op.id === operation.id) ?? -1;
      return label + " " + (ordinal < 0 ? i + 1 : ordinal + 1);
    });
  return [
    ...phase("preOperations", tr("前置脚本", "Pre-script")),
    tr("发送请求", "Send request"),
    ...phase("postOperations", tr("后置脚本", "Post-script")),
    ...(row.extractors?.length ? [tr("响应提取", "Extractions") + " × " + row.extractors.length] : []),
    ...(row.assertions.length ? [tr("断言", "Assertions") + " × " + row.assertions.length] : []),
  ];
});
// Only highlight literal names. Comments may resemble writes and dynamic code is never evaluated.
const writes = computed(() => [...new Set(scripts.value.flatMap(code =>
  [...code.matchAll(/\bpm\s*\.\s*variables\s*\.\s*set\s*\(\s*(['"])([\w.-]{1,80})\1\s*,/g)].map(hit => hit[2])))]);
const accesses = computed(() => [...new Set(scripts.value.flatMap(code =>
  [...code.matchAll(/\bpm\s*\.\s*(environment|request|response|variables\s*\.\s*get)\b/g)].map(hit =>
    "pm." + hit[1]!.replace(/\s/g, ""))))]);
</script>
<template>
  <div class="ai-hint impact" :data-testid="adopted ? 'ai-case-selected-impact' : 'ai-case-impact'">
    <p v-if="sequence.length" :data-testid="adopted ? 'ai-adoption-order' : 'ai-execution-order'">
      <strong>{{ adopted ? tr("采用后用例顺序", "Case order after applying") : tr("候选用例顺序", "Proposed case order") }}</strong>
      · {{ sequence.join(" → ") }}
    </p>
    <p v-if="Object.keys(parameters).length">
      {{ tr("用例参数", "Case parameters") }} · {{ Object.keys(parameters).join(" · ") }}
      {{ tr("（仅在请求中引用时生效）", "(only applied where referenced)") }}
    </p>
    <p v-if="accesses.length">{{ tr("脚本可能访问", "Potential script access") }} · {{ accesses.join(" · ") }}</p>
    <p v-if="writes.length">{{ tr("脚本可能写入运行时变量", "Potential script writes to run variables") }} · {{ writes.join(" · ") }}</p>
    <p>{{ scripts.length ? tr("未采集脚本运行时的请求变化及完整写入范围。", "Runtime request changes and the full scope of script writes were not collected.")
      : (current?.extractors?.length ? tr("无新增脚本。", "No new scripts.") : tr("无新增脚本或变量提取规则。", "No new scripts or variable extraction rules.")) }}</p>
  </div>
</template>
<style scoped>
.impact { overflow-wrap: anywhere; }
.impact p { margin: .25em 0; }
</style>
