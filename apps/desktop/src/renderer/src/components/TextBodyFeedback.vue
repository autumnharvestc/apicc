<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ModelAsset, SchemaNode } from "@apitern/core/schema";
import { fieldWarning } from "./fieldConstraints.js";

const props = defineProps<{ schema: SchemaNode; value: string; models?: ModelAsset[] }>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const feedback = computed(() => {
  const { schema, value, models } = props;
  const warning = fieldWarning(schema, value, { wireText: true, resources: { models } }, zh.value);
  if (value.includes("{{")) return { warnings: [warning] };
  const length = [...value].length, bytes = new TextEncoder().encode(value).byteLength;
  const warnings: string[] = [];
  if (schema.kind === "scalar" && schema.type === "string") {
    if (schema.minLength !== undefined && length < schema.minLength)
      warnings.push(zh.value ? `短于最短长度 ${schema.minLength} 字符` : `Below the minimum of ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && length > schema.maxLength)
      warnings.push(zh.value ? `超出最长长度 ${schema.maxLength} 字符` : `Above the maximum of ${schema.maxLength} characters`);
    if (schema.enum && !schema.enum.includes(value)) warnings.push(zh.value ? "不在枚举范围内" : "Outside the allowed values");
  }
  if (!warnings.length && warning) warnings.push(warning);
  return { warnings, size: zh.value ? `${length} 字符 · ${bytes} B` : `${length} characters · ${bytes} B` };
});
</script>
<template>
  <div role="status" class="text-feedback" data-testid="text-body-feedback">
    <span v-if="feedback.size">{{ feedback.size }}</span>
    <span v-if="feedback.warnings.length" class="warning">{{ feedback.warnings.join(' · ') }}</span>
  </div>
</template>
<style scoped>
.text-feedback { display:flex; flex-wrap:wrap; gap:4px 12px; color:var(--text-muted); font-size:12px; overflow-wrap:anywhere; }
.warning { color:var(--warn); }
</style>
