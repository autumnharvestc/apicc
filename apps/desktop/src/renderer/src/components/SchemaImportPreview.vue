<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { useI18n } from "vue-i18n";
import { JsonValueSchema, SchemaNodeSchema, type ModelAsset, type SchemaNode } from "@apitern/core/schema";
import { schemaDiagnosticText } from "../schemaDiagnostic.js";
import { inferSchema, importSchema, schemaDiff } from "./schemaImport.js";
import { constraintSummary, fieldType, type FieldType, type SchemaRow } from "./schemaTree.js";

const props = defineProps<{ existing?: SchemaNode; example?: string; models: ModelAsset[]; typeLabel: (type: FieldType) => string }>();
const emit = defineEmits<{ adopt: [node: SchemaNode]; cancel: [] }>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const source = ref("");
const error = ref("");
const imported = shallowRef<ReturnType<typeof importSchema>>();
const diff = computed(() => imported.value ? schemaDiff(props.existing, imported.value.node) : []);
const unresolved = computed(() => imported.value?.diagnostics.some(d => d.code.includes("REFERENCE")));
function preview() {
  imported.value = undefined;
  error.value = "";
  try {
    const data = JsonValueSchema.parse(JSON.parse(props.example ?? source.value));
    if (props.example === undefined && (!data || typeof data !== "object" || Array.isArray(data))) throw new Error();
    const result = props.example === undefined ? importSchema(data, props.models) : { node: inferSchema(data), diagnostics: [] };
    SchemaNodeSchema.parse(result.node);
    imported.value = result;
  } catch {
    error.value = props.example !== undefined
      ? (zh.value ? "示例需要完整有效的 JSON" : "Provide a complete JSON example")
      : (zh.value ? "请检查 JSON Schema 的格式与类型" : "Check the JSON Schema syntax and types");
  }
}
if (props.example !== undefined) preview();
async function loadFile(input: HTMLInputElement) {
  const file = input.files?.[0];
  if (!file) return;
  try {
    source.value = await file.text();
    preview();
  } catch {
    imported.value = undefined;
    error.value = zh.value ? "无法读取文件" : "File could not be read";
  }
}
function label(row?: SchemaRow) {
  if (!row) return "—";
  const { node, parent, name } = row;
  const required = name !== undefined && parent?.node.kind === "object" && parent.node.required.includes(name);
  return [props.typeLabel(fieldType(node)), required && (zh.value ? "必填" : "Required"),
    node.kind === "modelRef" && (props.models.find(m => m.id === node.modelId)?.name ?? node.modelId),
    constraintSummary(node, zh.value),
    node.unsupported?.includes("items") && (zh.value ? "空数组，元素暂用字符串占位" : "Empty array, string placeholder for items"),
  ].filter(Boolean).join(" · ");
}
</script>

<template>
  <section>
    <template v-if="example === undefined">
      <label>JSON Schema <input type="file" accept=".json,application/json" @change="loadFile($event.target as HTMLInputElement)" /></label>
      <textarea v-model="source" rows="4" data-testid="schema-source" aria-label="JSON Schema" @input="imported = undefined" />
      <button type="button" data-testid="schema-preview-import" @click="preview">{{ zh ? '预览差异' : 'Preview changes' }}</button>
    </template>
    <span v-if="error" role="alert">{{ error }}</span>
    <div v-if="imported" data-testid="schema-preview" class="diff">
      <strong v-if="example !== undefined">{{ zh ? '从示例推断的结构' : 'Structure inferred from example' }}</strong>
      <p v-for="(d, i) in imported.diagnostics" :key="i" role="alert">
        {{ d.path }} · {{ schemaDiagnosticText({ code: d.code, message: d.reason }, locale) ?? (zh ? '无法完整导入此项' : d.reason) }}
      </p>
      <table>
        <thead><tr><th>{{ zh ? '字段' : 'Field' }}</th><th>{{ zh ? '当前' : 'Current' }}</th><th>{{ zh ? '采用后' : 'Proposed' }}</th></tr></thead>
        <tbody>
          <tr v-for="item in diff" :key="item.key" :class="{ changed: item.changed }">
            <th>{{ item.row?.path ?? item.prior?.path }}</th>
            <td>{{ label(item.prior) }}</td>
            <td>{{ item.row ? label(item.row) : (zh ? '移除' : 'Remove') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <footer>
      <button type="button" data-testid="schema-cancel" @click="emit('cancel')">{{ zh ? '取消' : 'Cancel' }}</button>
      <button v-if="imported" type="button" data-testid="schema-adopt" :disabled="unresolved" @click="emit('adopt', imported.node)">
        {{ existing ? (zh ? '采用并替换现有结构' : 'Adopt and replace schema') : (zh ? '采用结构' : 'Adopt schema') }}
      </button>
    </footer>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
section { display: grid; gap: 8px; min-width: 0; padding: 10px; }
textarea { font-family: var(--font-mono); }
section > button { justify-self: start; }
.diff { max-height: 40vh; overflow: auto; }
table { width: 100%; table-layout: fixed; border-collapse: collapse; }
th,td { padding: 6px; text-align: left; overflow-wrap: anywhere; border-bottom: 1px solid var(--border); }
thead { position: sticky; top: 0; background: var(--subtle); }
.changed td:last-child { background: var(--accent-weak); }
footer { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
[role=alert] { color: var(--fail); }
</style>
