<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

const props = defineProps<{ parameters: Record<string, string>; scripts: string[] }>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
// Only highlight literal names. Comments may resemble writes and dynamic code is never evaluated.
const writes = computed(() => [...new Set(props.scripts.flatMap(code =>
  [...code.matchAll(/\bpm\s*\.\s*variables\s*\.\s*set\s*\(\s*(['"])([\w.-]{1,80})\1\s*,/g)].map(hit => hit[2])))]);
</script>
<template>
  <div class="ai-hint impact" data-testid="ai-case-impact">
    <p v-if="Object.keys(parameters).length">
      {{ tr("用例参数", "Case parameters") }} · {{ Object.keys(parameters).join(" · ") }}
      {{ tr("（仅在请求中引用时生效）", "(only applied where referenced)") }}
    </p>
    <p v-if="writes.length">{{ tr("脚本可能写入运行时变量", "Potential script writes to run variables") }} · {{ writes.join(" · ") }}</p>
    <p>{{ scripts.length ? tr("未采集脚本运行时的请求变化及完整写入范围。", "Runtime request changes and the full scope of script writes were not collected.")
      : tr("无新增脚本或变量提取规则。", "No new scripts or variable extraction rules.") }}</p>
  </div>
</template>
<style scoped>
.impact { overflow-wrap: anywhere; }
.impact p { margin: .25em 0; }
</style>
