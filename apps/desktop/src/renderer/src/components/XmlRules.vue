<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { inferXmlSchema, previewXsd, type RequestBody, type SchemaNode } from "@apitern/core/schema";
import { constraintSummary, fieldType, propertyKey } from "./schemaTree.js";
import { useRuleDrafts, type RuleControls, type RuleEvents } from "./bodyRuleDrafts.js";
import BodyRulesPreview from "./BodyRulesPreview.vue";
import SchemaEditor from "./SchemaEditor.vue";

const props = defineProps<RuleControls & { body: RequestBody }>();
const emit = defineEmits<RuleEvents>();
const { raw, scope, stage, clear, pending, forward } = useRuleDrafts(props, emit);
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const body = computed(() => props.body.kind === "xml" ? props.body : undefined);
const schema = computed(() => body.value?.schema);
const preview = shallowRef<ReturnType<typeof inferXmlSchema>>();
const xsd = ref<string>();
const selected = ref("");
const fields = computed(() => {
  if (schema.value?.kind !== "object") return [];
  const object = schema.value;
  return Object.entries(object.properties).map(([path, node]) => {
    const attribute = /\/@(?:\{[^}]*\})?[^/]+$/.test(path);
    const key = propertyKey(scope.value, path);
    return { path, node, key, attribute, required: object.required.includes(path),
      value: node.kind === "array" ? node.items : node, valueKey: node.kind === "array" ? key + ".items" : key };
  });
});
type Field = (typeof fields.value)[number];
const structured = computed(() => fields.value.length > 0 && fields.value.every(({ path, attribute, node, value }) =>
  path.startsWith("/") && attribute !== (node.kind === "array") && (value.kind === "scalar" || value.kind === "modelRef")));
const current = computed(() => fields.value.find(row => row.path === selected.value));
const labels: Record<string, string> = { string: "字符串", number: "数值", integer: "整数", boolean: "布尔", modelRef: "模型", null: "空值" };
function cancel() { preview.value = undefined; xsd.value = undefined; }
watch([body, scope, () => props.readOnly], () => { cancel(); selected.value = ""; }, { flush: "sync" });
watch([schema, () => body.value?.content], () => { preview.value = undefined; }, { flush: "sync" });
function update(value?: SchemaNode) {
  if (props.readOnly || !body.value) return;
  if (value) body.value.schema = value;
  else delete body.value.schema;
}
function apply() {
  if (props.readOnly || !preview.value?.schema || pending(scope.value)) return;
  clear(scope.value);
  update(preview.value.schema);
  selected.value = "";
  cancel();
}
function updateValue(field: Field, value?: SchemaNode) {
  if (props.readOnly || !value || schema.value?.kind !== "object") return;
  if (field.node.kind === "array") field.node.items = value;
  else schema.value.properties[field.path] = value;
}
function required(field: Field, checked: boolean) {
  if (props.readOnly || schema.value?.kind !== "object") return;
  const object = schema.value;
  if (checked && !field.required) object.required.push(field.path);
  if (!checked && field.required) object.required = object.required.filter(path => path !== field.path);
  if (field.node.kind === "array") {
    field.node.minItems = checked ? Math.max(1, field.node.minItems ?? 0) : 0;
    if (checked && field.node.maxItems === 0) field.node.maxItems = 1;
  }
}
type Bound = "minItems" | "maxItems";
const countKey = (field: Field, bound: Bound) => field.key + "." + bound;
function count(field: Field, bound: Bound) {
  return raw.value[countKey(field, bound)]?.value ?? String(field.node[bound] ?? (bound === "minItems" ? Number(field.required) : ""));
}
function setCount(field: Field, bound: Bound, value: string) {
  if (props.readOnly || field.node.kind !== "array") return;
  const min = bound === "minItems" ? value : count(field, "minItems");
  const max = bound === "maxItems" ? value : count(field, "maxItems");
  if (![min, max].every(v => !v || /^\d+$/.test(v) && Number.isSafeInteger(+v)) || max && +min > +max) {
    stage(countKey(field, bound), value, zh.value ? "出现次数应为非负整数，最少次数不能超过最多次数" : "Use non-negative whole counts with minimum at most maximum");
    return;
  }
  for (const key of ["minItems", "maxItems"] as const) clear(countKey(field, key));
  field.node.minItems = +min;
  if (max) field.node.maxItems = +max;
  else delete field.node.maxItems;
  required(field, +min > 0);
}
function error(field: Field) {
  return raw.value[countKey(field, "minItems")]?.error || raw.value[countKey(field, "maxItems")]?.error;
}
</script>

<template>
  <section v-if="body" class="xml-rules">
    <header>
      <strong>{{ zh ? 'XML 结构' : 'XML structure' }}</strong>
      <template v-if="!readOnly && !preview && xsd === undefined">
        <button type="button" data-testid="xml-infer" :disabled="pending(scope)" @click="preview = inferXmlSchema(body.content)">{{ zh ? '从报文推断' : 'Infer from XML' }}</button>
        <button type="button" data-testid="xml-xsd" :disabled="pending(scope)" @click="xsd = ''">{{ zh ? '导入 XSD' : 'Import XSD' }}</button>
      </template>
    </header>
    <BodyRulesPreview v-if="preview && !readOnly" :result="preview" :replacing="!!schema" :disabled="pending(scope)" @apply="apply" @cancel="cancel" />
    <div v-else-if="xsd !== undefined && !readOnly" class="xsd">
      <label>{{ zh ? '粘贴 XSD，仅解析本地声明' : 'Paste XSD. Only local declarations are parsed.' }}
        <textarea v-model="xsd" rows="6" data-testid="xsd-source" spellcheck="false" />
      </label>
      <header>
        <button type="button" @click="cancel">{{ zh ? '取消' : 'Cancel' }}</button>
        <button type="button" :disabled="!xsd.trim()" data-testid="xsd-preview" @click="preview = previewXsd(xsd)">{{ zh ? '预览结构' : 'Preview schema' }}</button>
      </header>
    </div>
    <template v-else-if="structured">
      <div class="fields">
        <div v-for="field in fields" :key="field.key" class="field" :data-xml-path="field.path">
          <span class="path"><b>{{ field.attribute ? (zh ? '属性' : 'Attribute') : (zh ? '元素' : 'Element') }}</b> <code>{{ field.path }}</code></span>
          <label><input type="checkbox" data-testid="xml-required" :disabled="readOnly || !!error(field)" :checked="field.required"
            @change="required(field, ($event.target as HTMLInputElement).checked)" />{{ zh ? '必填' : 'Required' }}</label>
          <template v-if="!field.attribute">
            <label>{{ zh ? '最少次数' : 'Minimum' }}<input data-testid="xml-min" inputmode="numeric" :disabled="readOnly" :value="count(field, 'minItems')"
              @input="setCount(field, 'minItems', ($event.target as HTMLInputElement).value)" /></label>
            <label>{{ zh ? '最多次数' : 'Maximum' }}<input data-testid="xml-max" inputmode="numeric" :disabled="readOnly" :placeholder="zh ? '不限' : 'Any'" :value="count(field, 'maxItems')"
              @input="setCount(field, 'maxItems', ($event.target as HTMLInputElement).value)" /></label>
          </template>
          <button type="button" class="edit" data-testid="xml-edit" :aria-expanded="selected === field.path"
            @click="selected = selected === field.path ? '' : field.path">
            {{ zh ? '取值' : 'Value' }} · {{ zh ? labels[fieldType(field.value)] : fieldType(field.value) }}
            {{ constraintSummary(field.value, zh) }}{{ pending(field.valueKey) ? (zh ? ' · 草稿' : ' · Draft') : '' }}
          </button>
          <span v-if="error(field)" role="alert">{{ error(field) }}</span>
        </div>
      </div>
      <template v-if="current">
        <code>{{ current.path }}</code>
        <SchemaEditor :view-model="viewModel" :key="current.valueKey" :model-value="current.value" :models="models" :read-only="readOnly" :draft-scope="current.valueKey"
          :drafts="raw" @update:model-value="updateValue(current!, $event)" v-on="forward" />
      </template>
    </template>
    <template v-else-if="schema">
      <span>{{ zh ? '保留已有复杂结构，可在下方继续编辑。' : 'Existing complex schema retained. Continue editing below.' }}</span>
      <SchemaEditor :view-model="viewModel" :model-value="schema" :models="models" :read-only="readOnly" :draft-scope="scope" :drafts="raw" removable
        @update:model-value="update" v-on="forward" />
    </template>
    <details v-if="!preview && xsd===undefined && (structured || !schema)">
      <summary>{{zh?'高级结构':'Advanced schema'}}</summary>
      <SchemaEditor :view-model="viewModel" :model-value="schema" :models="models" :read-only="readOnly" :draft-scope="scope" :drafts="raw"
        removable @update:model-value="update" v-on="forward" />
    </details>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.xml-rules, .xsd { display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; min-width: 0; }
header, .field, label { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.fields { max-height: 320px; overflow: auto; }
.field { padding-block: 6px; border-bottom: 1px solid var(--border); }
.path { flex: 1 1 15rem; }
code, textarea { font-family: var(--font-mono); overflow-wrap: anywhere; }
textarea { width: 100%; }
.edit { overflow-wrap: anywhere; margin-left: auto; }
input[inputmode] { width: 5em; }
[role="alert"] { color: var(--fail); width: 100%; }
</style>
