<script setup lang="ts">
import { computed, reactive } from "vue";
import { useI18n } from "vue-i18n";
import type { SchemaNode } from "@apitern/core/schema";
import { changeType, cloneNode, fieldType, fieldTypes, losesRules, renameProperty, replaceNode, resolveRow, type FieldType, type SchemaRow } from "./schemaTree.js";

const props = defineProps<{ root: SchemaNode; rows: SchemaRow[]; firstModelId?: string; typeLabel: (type: FieldType) => string }>();
const emit = defineEmits<{ cancel: []; apply: [node: SchemaNode] }>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const edits = reactive(props.rows.map(row => ({
  name: row.name!, type: fieldType(row.node),
  required: row.parent!.node.kind === "object" && row.parent!.node.required.includes(row.name!),
})));
const errors = computed(() => edits.map(({ name, type }, index) => {
  const row = props.rows[index]!;
  const parent = row.parent!.node;
  const next = name.trim();
  if (!next || (next !== row.name && parent.kind === "object" && Object.hasOwn(parent.properties, next))
    || edits.some((e, i) => i !== index && props.rows[i]!.parent === row.parent && next === e.name.trim())) return zh.value ? "字段名为空或重名" : "Empty or duplicate field name";
  if (!fieldTypes.includes(type) || (type === "modelRef" && !props.firstModelId)) return zh.value ? "类型无效" : "Invalid type";
  if (type !== fieldType(row.node) && losesRules(row.node, changeType(row.node, type, props.firstModelId))) {
    return zh.value ? "会丢失子结构或规则，请单独修改" : "Would discard children or rules. Edit separately.";
  }
  return "";
}));
function apply() {
  if (errors.value.some(Boolean)) return;
  const result = cloneNode(props.root);
  // Apply nested edits before renaming ancestors.
  for (let index = edits.length - 1; index >= 0; index--) {
    const row = props.rows[index]!;
    const edit = edits[index]!;
    const parent = resolveRow(result, row.parent!);
    if (parent.kind !== "object") return;
    const node = parent.properties[row.name!]!;
    if (edit.type !== fieldType(node)) replaceNode(node, changeType(node, edit.type, props.firstModelId));
    const next = edit.name.trim();
    renameProperty(parent, row.name!, next);
    parent.required = edit.required ? [...new Set([...parent.required, next])] : parent.required.filter(k => k !== next);
  }
  emit("apply", result);
}
</script>

<template>
  <section>
    <div class="edits">
      <div v-for="(edit, i) in edits" :key="rows[i]!.key">
        <strong>{{ rows[i]!.path }}</strong>
        <input v-model="edit.name" data-testid="schema-batch-name" :aria-label="(zh ? '字段名 ' : 'Field ') + rows[i]!.path" />
        <select v-model="edit.type" data-testid="schema-batch-type" :aria-label="(zh ? '类型 ' : 'Type ') + rows[i]!.path">
          <option v-for="type in fieldTypes" :key="type" :value="type" :disabled="type === 'modelRef' && !firstModelId">{{ typeLabel(type) }}</option>
        </select>
        <label><input v-model="edit.required" type="checkbox" />{{ zh ? '必填' : 'Required' }}</label>
        <span v-if="errors[i]" role="alert">{{ errors[i] }}</span>
      </div>
    </div>
    <footer>
      <button type="button" data-testid="schema-cancel" @click="emit('cancel')">{{ zh ? '取消' : 'Cancel' }}</button>
      <button type="button" data-testid="schema-batch-apply" :disabled="errors.some(Boolean)" @click="apply">{{ zh ? '应用所选修改' : 'Apply to selection' }}</button>
    </footer>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
section { min-width: 0; padding: 8px; }
.edits { max-height: 48vh; overflow: auto; }
.edits > div, footer { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; padding-block: 4px; }
strong, input:not([type=checkbox]) { min-width: 0; flex: 1 1 120px; overflow-wrap: anywhere; }
footer { justify-content: flex-end; }
[role=alert] { color: var(--fail); flex-basis: 100%; }
</style>
