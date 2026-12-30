<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { SchemaNode } from "@apitern/core/schema";
import { constraintSummary, fieldType, schemaRows } from "./schemaTree.js";

const props = defineProps<{ result: { schema?: SchemaNode; issues: string[] }; replacing: boolean; disabled?: boolean }>();
const emit = defineEmits<{ apply: []; cancel: [] }>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const rows = computed(() => schemaRows(props.result.schema).slice(1));
const descriptions: Record<string, [string, string]> = {
  operation: ["请检查查询和操作名", "Check the query and operation name"],
  variables: ["变量必须是有效的 JSON 对象", "Variables must be a JSON object"],
  custom: ["自定义类型仅从样例推断，请核对", "Review the custom type inferred from sample values"],
  duplicate: ["重复定义", "Duplicate definition"],
  protected: ["已跳过敏感或无法安全复用的默认值", "Skipped a sensitive or unsafe default"],
  limit: ["超出结构预览上限", "Schema preview limit exceeded"],
  syntax: ["请检查 XML 格式、长度和文档类型声明", "Check XML syntax, size and document type declarations"],
  unsupported: ["未导入不支持的规则", "Skipped unsupported rule"],
  reference: ["未解析引用", "Unresolved reference"],
};
function message(issue: string) {
  const [kind, ...rest] = issue.split(" · ");
  return [descriptions[kind!]?.[zh.value ? 0 : 1] ?? kind, ...rest].join(" · ");
}
const labels: Record<string, string> = { string: "字符串", number: "数值", integer: "整数", boolean: "布尔",
  object: "对象", array: "数组", null: "空值", anyOf: "任一类型" };
</script>

<template>
  <section class="preview" data-testid="rules-preview">
    <strong>{{ zh ? '结构预览' : 'Schema preview' }}</strong>
    <div v-for="issue in new Set(result.issues)" :key="issue" role="alert">{{ message(issue) }}</div>
    <ul v-if="rows.length">
      <li v-for="row in rows" :key="row.key">
        <code>{{ row.path }}</code>
        <span>{{ zh ? labels[fieldType(row.node)] ?? fieldType(row.node) : fieldType(row.node) }}</span>
        <b v-if="row.name && row.parent?.node.kind === 'object' && row.parent.node.required.includes(row.name)">{{ zh ? '必填' : 'Required' }}</b>
        <span>{{ constraintSummary(row.node, zh) }}</span>
      </li>
    </ul>
    <span v-else-if="result.schema">{{ zh ? '没有可推断的字段' : 'No fields to infer' }}</span>
    <footer>
      <button type="button" data-testid="rules-cancel" @click="emit('cancel')">{{ zh ? '取消' : 'Cancel' }}</button>
      <button v-if="rows.length" type="button" :disabled="disabled" data-testid="rules-apply" @click="emit('apply')">
        {{ replacing ? (zh ? '替换已有结构' : 'Replace current schema') : (zh ? '应用结构' : 'Apply schema') }}
      </button>
    </footer>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.preview { display: grid; gap: 6px; padding: 8px; background: var(--subtle); border: 1px solid var(--border); min-width: 0; overflow-wrap: anywhere; }
ul { margin: 0; padding: 0; max-height: 240px; overflow: auto; }
li, footer { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
li { padding-block: 3px; border-bottom: 1px solid var(--border); }
footer { justify-content: flex-end; }
code { font-family: var(--font-mono); }
[role="alert"] { color: var(--fail); }
</style>
