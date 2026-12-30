<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { compileRegex } from "@apitern/core/assert/regex";
import { SchemaNodeSchema, type SchemaNode, type ModelAsset } from "@apitern/core/schema";
import { bounds, applicableBounds, cloneNode, type Drafts, type SchemaRow } from "./schemaTree.js";

const props = defineProps<{ row: SchemaRow; drafts: Drafts; models: ModelAsset[]; readOnly: boolean }>();
const emit = defineEmits<{
  stage: [key: string, value: string, message: string];
  apply: [value: SchemaNode];
  cancel: [];
  back: [];
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const heading = ref<HTMLElement>();
onMounted(() => heading.value?.focus({ preventScroll: true }));
const node = computed(() => {
  if (source.value !== undefined) {
    const result = parseField("source", source.value);
    if (result.value) return result.value as SchemaNode;
  }
  return props.row.node;
});
const fields = ["default", "examples", "enum"] as const;
const draft = (key: string) => props.drafts[props.row.key + "." + key]?.value;
const source = computed(() => draft("source"));
const sourceText = ref(source.value);
const advanced = ref(source.value !== undefined && (!!parseField("source", source.value).error || !Object.keys(props.drafts).some(key =>
  key.slice(0, key.lastIndexOf(".")) === props.row.key && !/\.(source|sourceBase)$/.test(key))));
const descendantDraft = computed(() => Object.keys(props.drafts).some(key => key.startsWith(props.row.key + ".")
  && (key.slice(0, key.lastIndexOf(".")) !== props.row.key || /\.(name|example)$/.test(key))));
const stale = computed(() => draft("sourceBase") !== undefined && draft("sourceBase") !== JSON.stringify(props.row.node));

function edit(key: string, value: string) {
  if (props.readOnly) return;
  emit("stage", key, value, parseField(key, value).error || (zh.value ? "请应用或取消字段修改" : "Apply or cancel field edits"));
}
function parseField(key: string, input: string): { value?: unknown; error?: string } {
  if (key === "description" || key === "modelId" || key === "additionalMode") return { value: input || undefined };
  if (key === "pattern") {
    if (input) {
      try { compileRegex(input); }
      catch { return { error: zh.value ? "正则模式无效或不受 RE2 支持" : "Invalid or unsupported RE2 pattern" }; }
    }
    return { value: input || undefined };
  }
  if (!input.trim() && key !== "source") return {};
  try {
    const value: unknown = JSON.parse(input);
    if (key === "source") {
      if (!SchemaNodeSchema.safeParse(value).success) return { error: zh.value ? "请检查契约节点的结构和类型" : "Check the contract node shape and types" };
    } else if (key in bounds) {
      if (typeof value !== "number" || !Number.isFinite(value)
        || (/Length|Items/.test(key) && (!Number.isSafeInteger(value) || value < 0))
        || (key === "multipleOf" && value <= 0)) return { error: zh.value ? "请检查数值范围" : "Check the numeric range" };
    } else if ((key === "examples" || key === "enum") && !Array.isArray(value)) return { error: t("design.jsonArrayRequired") };
    return { value };
  } catch { return { error: t("design.invalidJson") }; }
}

const parsed = computed(() => {
  const value = cloneNode(node.value);
  const errors: Record<string, string> = {};
  if (source.value !== undefined) {
    const result = parseField("source", source.value);
    if (result.error) errors.source = result.error;
  }
  for (const key of [...fields, ...applicableBounds(value), "nullable", "pattern", "uniqueItems", "description", "additionalMode", "modelId"]) {
    const input = draft(key);
    if (input === undefined) continue;
    const result = parseField(key, input);
    if (result.error) errors[key] = result.error;
    else if (key === "additionalMode" && value.kind === "object") {
      if (result.value === "schema") {
        if (typeof value.additionalProperties === "boolean") value.additionalProperties = { kind: "scalar", type: "string" };
      } else value.additionalProperties = result.value === "true";
    } else if (result.value === undefined) Reflect.deleteProperty(value, key);
    else Object.assign(value, { [key]: result.value });
  }
  const min = Math.max(value.minimum ?? -Infinity, value.exclusiveMinimum ?? -Infinity);
  const max = Math.min(value.maximum ?? Infinity, value.exclusiveMaximum ?? Infinity);
  if (min > max || (min === max && (value.exclusiveMinimum === min || value.exclusiveMaximum === max))
    || (value.minLength ?? 0) > (value.maxLength ?? Infinity) || (value.minItems ?? 0) > (value.maxItems ?? Infinity))
    errors.range = zh.value ? "上下界之间没有可用值" : "Bounds exclude all values";
  return { value, errors };
});
const errors = computed(() => parsed.value.errors);
const invalid = computed(() => Object.keys(errors.value).length !== 0 || stale.value || (source.value !== undefined && descendantDraft.value));
const additional = computed(() => {
  const v = node.value;
  return v.kind === "object" && typeof v.additionalProperties === "boolean" ? String(v.additionalProperties) : "schema";
});
function switchMode() {
  if (!advanced.value) sourceText.value = JSON.stringify(parsed.value.value, null, 2);
  advanced.value = !advanced.value;
}
</script>

<template>
  <aside class="field-details" data-testid="schema-field-details" :aria-label="row.path" @keydown.esc.stop="emit('back')">
    <header>
      <strong ref="heading" tabindex="-1" :title="row.path">{{ row.path }}</strong>
      <button type="button" data-testid="schema-back" @click="emit('back')">{{ zh ? '返回' : 'Back' }}</button>
    </header>
    <section>
      <button type="button" data-testid="schema-advanced" :disabled="invalid || descendantDraft" @click="switchMode">
        {{ advanced ? (zh ? '字段规则' : 'Field rules') : (zh ? '高级编辑' : 'Advanced') }}
      </button>
      <span v-if="stale" role="alert">{{ zh ? '结构已变化，请取消后重新编辑' : 'Schema changed. Cancel and reopen before editing.' }}</span>
      <span v-if="descendantDraft" role="alert">{{ zh ? '请先处理行内或子字段草稿，再替换结构' : 'Resolve inline and child drafts before replacing this schema.' }}</span>
      <label v-if="advanced">
        {{ zh ? '契约节点（JSON）' : 'Contract node (JSON)' }}
        <textarea rows="13" data-testid="schema-node-source" :disabled="readOnly" v-model="sourceText"
          @input="edit('source', ($event.target as HTMLTextAreaElement).value)" />
        <span v-if="errors.source" role="alert">{{ errors.source }}</span>
      </label>
      <template v-else>
        <label v-if="node.kind === 'modelRef'">{{ t('contract.modelRef') }}
          <select data-testid="schema-model-ref" :disabled="readOnly" :value="draft('modelId') ?? node.modelId" @change="edit('modelId', ($event.target as HTMLSelectElement).value)">
            <option v-for="model in models" :key="model.id" :value="model.id">{{ model.name }}</option>
          </select>
        </label>
        <label>{{ t('contract.description') }}
          <input data-testid="schema-description" :disabled="readOnly" :value="draft('description') ?? node.description ?? ''" @input="edit('description', ($event.target as HTMLInputElement).value)" />
        </label>
        <div class="checks">
          <label v-if="node.kind === 'scalar' || node.kind === 'object' || node.kind === 'array'">
            <input data-testid="schema-nullable" type="checkbox" :disabled="readOnly" :checked="parsed.value.nullable" @change="edit('nullable', String(($event.target as HTMLInputElement).checked))" />
            {{ zh ? '允许空值 null' : 'Allow null' }}
          </label>
          <label v-if="node.kind === 'array'">
            <input data-testid="schema-uniqueItems" type="checkbox" :disabled="readOnly" :checked="parsed.value.uniqueItems" @change="edit('uniqueItems', String(($event.target as HTMLInputElement).checked))" />
            {{ zh ? '元素不可重复' : 'Unique items' }}
          </label>
        </div>
        <label v-if="node.kind === 'object'">{{ t('contract.additionalProperties') }}
          <select data-testid="schema-additional-mode" :disabled="readOnly" :value="draft('additionalMode') ?? additional" @change="edit('additionalMode', ($event.target as HTMLSelectElement).value)">
            <option value="false">{{ zh ? '禁止' : 'Disallow' }}</option><option value="true">{{ zh ? '允许' : 'Allow' }}</option>
            <option value="schema">{{ zh ? '限定结构' : 'Use schema' }}</option>
          </select>
          <span v-if="additional === 'schema' && draft('additionalMode') && draft('additionalMode') !== 'schema'" role="alert">
            {{ zh ? '应用后将移除额外属性的结构' : 'Applying removes the additional property schema' }}
          </span>
        </label>
        <div class="bounds">
          <label v-for="key in applicableBounds(node)" :key="key">
            {{ bounds[key][zh ? 0 : 1] }}
            <input inputmode="decimal" :data-testid="'schema-' + key" :disabled="readOnly" :value="draft(key) ?? node[key] ?? ''" @input="edit(key, ($event.target as HTMLInputElement).value)" />
            <span v-if="errors[key]" role="alert">{{ errors[key] }}</span>
          </label>
        </div>
        <span v-if="errors.range" role="alert">{{ errors.range }}</span>
        <label v-if="node.kind === 'scalar' && node.type === 'string'">{{ zh ? '正则模式' : 'Pattern' }}
          <input data-testid="schema-pattern" :value="draft('pattern') ?? node.pattern ?? ''" :disabled="readOnly" @input="edit('pattern', ($event.target as HTMLInputElement).value)" />
          <span v-if="errors.pattern" role="alert">{{ errors.pattern }}</span>
        </label>
        <label v-for="key in fields" :key="key">{{ t(key === 'default' ? 'contract.schemaDefault' : key === 'enum' ? 'contract.schemaEnum' : 'contract.schemaExamples') }}
          <textarea :data-testid="'schema-' + key" rows="2" :disabled="readOnly" :aria-invalid="errors[key] ? 'true' : undefined"
            :value="draft(key) ?? JSON.stringify(node[key], null, 2) ?? ''" @input="edit(key, ($event.target as HTMLTextAreaElement).value)" />
          <span v-if="errors[key]" :data-testid="'schema-annotation-error-' + key" role="alert">{{ errors[key] }}</span>
        </label>
      </template>
    </section>
    <footer v-if="!readOnly">
      <button type="button" data-testid="schema-cancel" @click="emit('cancel')">{{ zh ? '取消' : 'Cancel' }}</button>
      <button type="button" data-testid="schema-apply" :disabled="invalid" @click="emit('apply', parsed.value)">{{ source !== undefined ? (zh ? '应用并替换结构' : 'Apply and replace schema') : (zh ? '应用' : 'Apply') }}</button>
    </footer>
  </aside>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.field-details { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-width: 0; max-height: min(65vh, 580px); background: var(--bg); border-left: 1px solid var(--border); }
header, footer, .checks { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
header, footer { padding: 6px 10px; background: var(--subtle); justify-content: flex-end; }
strong { flex: 1; min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; font-family: var(--font-mono); }
section, label { display: grid; min-width: 0; gap: 4px; }
section { padding: 10px; overflow: auto; gap: 10px; }
section > button { justify-self: start; }
.bounds { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(120px,100%),1fr)); gap: 6px; }
.checks label { display: flex; gap: 4px; }
[role=alert] { color: var(--fail); overflow-wrap: anywhere; }
textarea:not(.ant-input) { font-family: var(--font-mono); }
footer button:last-child { color: var(--accent); border-color: var(--accent-border); }
</style>
