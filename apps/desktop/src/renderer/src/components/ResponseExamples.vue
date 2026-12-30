<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import type { ComponentAsset, ExampleBinding, JsonValue, ModelAsset, ResponseBinding, ResponseContent } from "@apitern/core";
import { JsonValueSchema, validateSchemaValue, type SchemaNode } from "@apitern/core/schema";
import { contractFailure } from "../contractAssertionText.js";
import { within, type Drafts, type FieldType } from "./schemaTree.js";
import { exampleSource, previewExample } from "./responseExamples.js";
import { exampleRange, type ActualResponse } from "./responseContract.js";
import SchemaImportPreview from "./SchemaImportPreview.vue";
import ConfirmDialog from "./ConfirmDialog.vue";

const props = defineProps<{
  content: ResponseContent;
  media: string;
  status: string;
  binding: ResponseBinding;
  responseIndex: number;
  scope: string;
  drafts: Drafts;
  assets: { components: ComponentAsset[]; models: ModelAsset[] };
  active: boolean;
  readOnly: boolean;
  selectedId?: string;
  actual?: ActualResponse;
}>();
const emit = defineEmits<{
  select: [id: string];
  stage: [path: string, raw: string, error: string | null];
  clear: [path: string];
  schema: [value: SchemaNode];
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const examples = computed(() => props.content.examples);
const components = computed(() => props.assets.components.filter(c => c.kind === "example"));
const selected = computed(() => examples.value.find(e => e.id === props.selectedId) ?? examples.value[0]);
const index = computed(() => examples.value.findIndex(item => item.id === selected.value?.id));
const path = (item: ExampleBinding) => props.scope + ".example." + item.id;
const addKey = computed(() => "response-example-add-" + props.responseIndex + "-" + props.media.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
function shared(binding: ExampleBinding) {
  return binding.kind === "componentRef" ? components.value.find(c => c.id === binding.componentId) : undefined;
}
// The OpenAPI examples object uses the binding name (or the shared definition
// name), not the ID or the project component's display title, as its key.
const exportName = (item: ExampleBinding) => item.name ?? shared(item)?.definition.name ?? "";
const duplicateName = computed(() => {
  const item = selected.value;
  return item && examples.value.some(other => other.id !== item.id && exportName(item) === exportName(other));
});
function uniqueName(base: string, omit?: string) {
  const used = new Set(examples.value.filter(item => item.id !== omit).map(exportName));
  let name = base;
  for (let i = 2; used.has(name); i++) name = base + " " + i;
  return name;
}
const blankNames = new WeakMap<ExampleBinding, string>();
function displayName(item: ExampleBinding, i: number) {
  const fallback = (zh.value ? "示例 " : "Example ") + (i+1);
  if (item.kind === "inline") return item.name || fallback;
  return item.name || shared(item)?.name || t("contract.missingComponent");
}
const current = computed(() => {
  const item = selected.value;
  if (!item) return;
  if (item.kind === "componentRef") return shared(item)?.definition;
  const draft = props.drafts[path(item)];
  if (!draft) return item;
  try { return { name: item.name, value: JsonValueSchema.parse(JSON.parse(draft.value)) }; }
  catch { return undefined; }
});
const text = computed(() => {
  const item = selected.value;
  if (item?.kind === "inline" && props.drafts[path(item)]) return props.drafts[path(item)]!.value;
  return current.value ? JSON.stringify(current.value.value, null, 2) : "";
});
const error = computed(() => {
  const item = selected.value;
  if (item?.kind === "inline") return props.drafts[path(item)]?.error;
  return item && !shared(item) ? t("contract.missingComponent") : "";
});
const hasSchemaDraft = computed(() => Object.keys(props.drafts).some(key => within(key, props.scope + ".schema")));
const inferring = ref(false);
const editor = ref<HTMLTextAreaElement>();
function locate() {
  if (!editor.value || !result.value?.field || !current.value) return;
  const input = editor.value;
  const { start, end } = exampleRange(input.value, result.value.field);
  input.focus();
  input.setSelectionRange(start, end);
  const line = input.value.slice(0,start).split("\n").length;
  input.scrollTop = line * (parseFloat(getComputedStyle(input).lineHeight) || 18) - input.clientHeight / 2;
}
const result = ref<{ good: boolean; message: string; field?: string }>();
const source = computed(() => {
  const data = props.actual;
  if (props.readOnly || !data || data.target.disabled || !data.target.subject
    || !data.target.api.contract.responses.some(r => toRaw(r) === toRaw(props.binding))
    || !data.result.exchanges.some(e => toRaw(e) === toRaw(data.exchange))) return;
  return exampleSource(data.target, data.result, data.exchange);
});
const capture = shallowRef<ReturnType<typeof previewExample>>();
const prompt = shallowRef<{label: string; message: string; valid: () => boolean; run: () => void}>();
function ask(label: string, message: string, run: () => void) {
  const item = selected.value;
  const data = () => JSON.stringify([props.status, props.scope, props.readOnly, props.active, examples.value, props.drafts, components.value]);
  const version = data();
  prompt.value = {label, message, run, valid: () => selected.value === item && data() === version};
}
watchEffect(() => { if (prompt.value && !prompt.value.valid()) prompt.value = undefined; });
function confirm() {
  const action = prompt.value;
  prompt.value = undefined;
  if (!props.readOnly && action?.valid()) action.run();
}
watch([() => props.active, () => props.readOnly, () => props.binding, () => props.content, () => props.status, () => props.media, source,
  () => props.actual?.target.subject, () => props.actual?.result.runId, () => props.actual?.stale], () => { capture.value = undefined; inferring.value = false; });
watch([selected, text, () => props.content.schema, hasSchemaDraft, () => props.assets.models], () => {
  result.value = undefined;
  inferring.value = false;
}, { deep: true });
function append(base: string, value: JsonValue) {
  if (props.readOnly) return;
  const id = crypto.randomUUID();
  const name = uniqueName(base || (zh.value ? "示例 " : "Example ") + (examples.value.length + 1));
  const item: ExampleBinding = { kind:"inline", id, name, value };
  if (!base) blankNames.set(item, name);
  examples.value.push(item);
  emit("select", id);
}
function copy() {
  if (!current.value || !selected.value) return;
  const name = displayName(selected.value,index.value) + (zh.value ? " 副本" : " copy");
  append(name, structuredClone(toRaw(current.value.value)));
}
function remove() {
  const item = selected.value;
  if (props.readOnly || !item) return;
  const position = index.value;
  const action = item.kind === "inline" ? (zh.value ? "删除示例" : "Delete example") : (zh.value ? "移除引用" : "Remove reference");
  const message = [props.status, props.media, displayName(item,position),
    zh.value ? "仅移除这一项，保留其他示例、结构及公共资产。" : "Other examples, schema and shared assets will be kept."].join(" · ");
  ask(action,message,() => {
    emit("clear", path(item));
    examples.value.splice(position,1);
    emit("select",(examples.value[position] ?? examples.value[position-1])?.id ?? "");
  });
}
function changeReference(input: HTMLSelectElement) {
  const item = selected.value;
  if (props.readOnly || !item) return;
  const id = input.value;
  input.value = item.kind === "componentRef" ? item.componentId : "";
  if (id === input.value) return;
  const position = index.value;
  if (!id) {
    if (item.kind !== "componentRef" || !current.value) return;
    examples.value.splice(position,1,{ kind:"inline", id:item.id, name:uniqueName(displayName(item,position),item.id), value:structuredClone(toRaw(current.value.value)) });
    return;
  }
  const asset = components.value.find(c => c.id === id);
  if (!asset) return;
  const replace = () => {
    emit("clear", path(item));
    const name = uniqueName(asset.definition.name || asset.name, item.id);
    examples.value.splice(position,1,{kind:"componentRef", id:item.id, componentId:id, expectedKind:"example",
      ...(name === asset.definition.name ? {} : {name})});
  };
  if (item.kind === "inline" && blankNames.get(toRaw(item)) === item.name && JSON.stringify(item.value) === "{}" && !props.drafts[path(item)]) replace();
  else ask(zh.value ? "替换示例" : "Replace example", displayName(item,position) + " → " + asset.name +
    (zh.value ? " · 将以公共引用替换当前示例和草稿。" : " · This shared reference replaces the example and its drafts."),replace);
}
function edit(raw: string, commit = false) {
  const item = selected.value;
  if (props.readOnly || item?.kind !== "inline") return;
  try {
    item.value = JsonValueSchema.parse(JSON.parse(raw));
    emit("stage", path(item), commit ? "" : raw, null);
  } catch { emit("stage", path(item), raw, t("design.invalidJson")); }
}
function validate() {
  if (!current.value || hasSchemaDraft.value) return;
  if (!props.content.schema) {
    result.value = { good:false, message:zh.value ? "当前媒体未定义结构。" : "No schema defined for this media." };
    return;
  }
  try {
    const checked = validateSchemaValue(current.value.value, props.content.schema, {getModel: id => props.assets.models.find(m => m.id === id)});
    result.value = checked.pass ? {good:true, message:zh.value ? "示例校验通过。" : "Example matches this schema."}
      : {good:false, field:checked.differencePath, message:contractFailure(checked.code,checked.message,locale.value)};
  } catch {
    result.value = {good:false, message:zh.value ? "无法校验，请检查不支持的规则、结构深度及模型引用。" : "Cannot validate. Check unsupported rules, schema depth and model references."};
  }
}
function typeLabel(type: FieldType) {
  if (["integer","number","boolean","string","null"].includes(type)) return type;
  return t("contract.schemaKindValue." + type);
}
function adopt(value: SchemaNode) {
  if (!inferring.value || props.readOnly || !current.value || hasSchemaDraft.value) return;
  inferring.value = false;
  emit("schema",value);
}
function preview() {
  if (!source.value || !props.actual) return;
  capture.value = previewExample(props.actual.target, source.value);
}
function addCaptured() {
  if (props.readOnly || !capture.value || !source.value || !props.actual) return;
  const example = capture.value;
  capture.value = undefined;
  append((zh.value ? "调试响应 " : "Debug response ") + example.status + " · " + props.actual.exchange.order, example.value);
}
</script>

<template>
  <section class="examples">
    <header>
      <select v-if="examples.length" class="grow" data-testid="response-example-select" :aria-label="t('design.example')" :value="selected?.id" @change="emit('select', ($event.target as HTMLSelectElement).value)">
        <option v-for="(item,i) in examples" :key="item.id" :value="item.id">{{ i + 1 }} · {{ displayName(item,i) }}{{ drafts[path(item)]?.error ? ' · !' : '' }}</option>
      </select>
      <button type="button" :data-testid="addKey" :disabled="readOnly" @click="append('',{})">{{ t('contract.exampleAdd') }}</button>
      <button v-if="actual" type="button" data-testid="response-example-from-debug" :disabled="!source" @click="preview">{{ zh ? '从调试响应创建' : 'From debug response' }}</button>
      <button v-if="selected" type="button" data-testid="response-example-copy" :disabled="readOnly || !current" @click="copy">{{ zh ? '复制' : 'Copy' }}</button>
      <button v-if="selected" type="button" class="danger" data-testid="response-example-remove" :disabled="readOnly" @click="remove">
        {{ selected.kind === 'componentRef' ? (zh ? '移除引用' : 'Remove reference') : (zh ? '删除示例' : 'Delete example') }}
      </button>
    </header>
    <p v-if="!selected" class="muted">{{ zh ? '此媒体暂无示例。' : 'No examples for this media.' }}</p>
    <div v-if="selected" class="example" :key="selected.id">
      <div class="bar">
        <input v-if="selected.kind === 'inline'" v-model="selected.name" data-testid="response-example-name" class="grow" :disabled="readOnly" :aria-label="t('contract.exampleName')" :placeholder="t('contract.exampleName')" />
        <span v-else class="grow">{{ displayName(selected,index) }}</span>
        <select v-if="components.length || selected.kind === 'componentRef'" data-testid="response-example-reference"
          :value="selected.kind === 'componentRef' ? selected.componentId : ''" :aria-label="zh ? '引用公共示例' : 'Reference shared example'" :disabled="readOnly" @change="changeReference($event.target as HTMLSelectElement)">
          <option value="" :disabled="selected.kind === 'componentRef' && !current">{{ selected.kind === 'inline' ? t('contract.inlineExample') : (zh ? '解除引用并保留内容' : 'Unlink and keep content') }}</option>
          <option v-if="selected.kind === 'componentRef' && !current" disabled :value="selected.componentId">{{ t('contract.missingComponent') }}</option>
          <option v-for="asset in components" :key="asset.id" :value="asset.id">{{ asset.name }}</option>
        </select>
      </div>
      <span v-if="duplicateName" role="alert" data-testid="response-example-duplicate">
        {{ zh ? '该媒体已有同名示例，请在导出 OpenAPI 前修改名称。' : 'Duplicate example name for this media. Rename before exporting OpenAPI.' }}
      </span>
      <textarea ref="editor" rows="6" :value="text" :disabled="readOnly || selected.kind === 'componentRef'" :aria-label="t('design.example')" :aria-invalid="!!error"
        :data-testid="'response-example-' + responseIndex + '-' + index" @input="edit(($event.target as HTMLTextAreaElement).value)" @change="edit(($event.target as HTMLTextAreaElement).value,true)" />
      <span v-if="error" role="alert" data-testid="response-example-error">{{ error }}</span>
      <div class="bar">
        <button type="button" data-testid="response-example-validate" :disabled="!current || hasSchemaDraft" @click="validate">{{ zh ? '按结构校验' : 'Validate example' }}</button>
        <button v-if="!readOnly" type="button" data-testid="response-example-infer" :disabled="!current || hasSchemaDraft" @click="inferring = true">{{ zh ? '从示例推断结构' : 'Infer schema' }}</button>
        <span v-if="hasSchemaDraft" class="muted">{{ zh ? '请先处理响应体中的字段草稿。' : 'Resolve pending edits in the body first.' }}</span>
      </div>
      <span v-if="result" :role="result.good ? 'status' : 'alert'" data-testid="response-example-result">
        <button v-if="result.field && !readOnly && selected.kind === 'inline'" type="button" data-testid="response-example-locate" @click="locate">{{ zh ? '定位' : 'Locate' }} · {{ result.field }}</button>
        <strong v-else-if="result.field">{{ result.field }} · </strong>
        {{ result.message }}
      </span>
      <SchemaImportPreview v-if="inferring && current" :example="text" :existing="content.schema" :models="assets.models" :type-label="typeLabel" @adopt="adopt" @cancel="inferring = false" />
    </div>
    <ConfirmDialog :open="!!prompt" danger :title="prompt?.label ?? ''" :confirm-text="prompt?.label" @cancel="prompt = undefined" @confirm="confirm">{{ prompt?.message }}</ConfirmDialog>
    <ConfirmDialog :open="capture !== undefined" :title="zh ? '从调试响应创建示例' : 'Example from debug response'" :confirm-text="zh ? '添加到草稿' : 'Add to draft'"
      :confirm-disabled="!capture || !source" @cancel="capture = undefined" @confirm="addCaptured">
      <div v-if="capture && actual" class="preview">
        <strong>{{ actual.target.api.contract.metadata.name }} · {{ actual.stale ? (zh ? '上次结果' : 'Previous result') : (zh ? '调试响应' : 'Debug response') }} #{{ actual.exchange.order }}</strong>
        <span>{{ zh ? '执行标识' : 'Run ID' }} · {{ actual.result.runId }}</span>
        <span>{{ zh ? '来源' : 'Source' }} · {{ capture.status }} · {{ capture.media }}</span>
        <span>{{ zh ? '写入' : 'Destination' }} · {{ status }} · {{ media }}</span>
        <span v-if="status !== capture.status || media !== capture.media" role="alert">{{ zh ? '目标状态或媒体不同，请核对。' : 'Status or media differs. Check the destination.' }}</span>
        <textarea rows="6" readonly data-testid="response-example-debug-preview" :aria-label="t('design.example')" :value="JSON.stringify(capture.value,null,2)" />
        <span>{{ zh ? '常见凭据已遮盖，请核对剩余敏感信息。仅追加正文示例。' : 'Common credentials are masked. Check remaining sensitive data. Only the body example is added.' }}</span>
      </div>
      <p v-else role="alert">{{ zh ? '该响应无法生成有效示例。' : 'Cannot create a valid example from this response.' }}</p>
    </ConfirmDialog>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.examples, .example, .preview { display: grid; gap: 8px; min-width: 0; grid-template-columns: minmax(0,1fr); overflow-wrap: anywhere; }
header, .bar { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; }
.grow { flex: 1 1 140px; min-width: 0; }
.examples :is(button,input,select) { min-height: 28px; padding: 3px 8px; }
.examples button.danger, [role=alert] { color: var(--fail); }
.muted { color: var(--text-secondary); margin: 0; }
textarea { width: 100%; min-height: 90px; max-height: 42vh; font-family: var(--font-mono); resize: vertical; }
</style>
