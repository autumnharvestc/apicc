<script setup lang="ts">
import { computed, ref, nextTick, shallowRef, useSlots, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DeleteOutlined, SlidersOutlined, DownOutlined } from "@ant-design/icons-vue";
import { constraintSamples } from "@apitern/core/schema";
import { isCredentialFieldName } from "@apitern/core/import/schema-mapping";
import { changeType, cloneNode, fieldType, fieldTypes, losesRules, within, type FieldType } from "./schemaTree.js";
import { fieldRules, fieldWarning, candidateLabel, typeLabel } from "./fieldConstraints.js";
import ConstraintRules from "./ConstraintRules.vue";
import SchemaEditor from "./SchemaEditor.vue";
import type { SchemaNode, ConstraintOptions, ModelAsset } from "@apitern/core/schema";
import type { Drafts } from "./schemaTree.js";

const props = withDefaults(defineProps<{
  location: NonNullable<ConstraintOptions["location"]>;
  index: number;
  name: string;
  value?: string;
  enabled?: boolean;
  description?: string;
  schema?: SchemaNode;
  required?: boolean;
  models?: ModelAsset[];
  readOnly?: boolean;
  file?: boolean;
  sharedCount?: number;
  reference?: string;
  designKey?: string;
  draftScope?: string;
  drafts?: Drafts;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
}>(), { models: () => [], readOnly: false });
const emit = defineEmits<{
  "update:schema": [value: SchemaNode | undefined];
  "update:value": [value: string];
  "update:name": [value: string];
  "update:enabled": [value: boolean];
  "update:required": [value: boolean];
  "update:description": [value: string];
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
  remove: [];
  "select-empty": [];
}>();
const { t, locale } = useI18n();
const slots = useSlots();
const zh = computed(() => locale.value.startsWith("zh"));
const base = computed<SchemaNode>(() => props.schema ?? { kind: "scalar", type: "string" });
const locked = computed(() => props.readOnly || props.reference !== undefined);
const sensitive = computed(() => isCredentialFieldName(props.name) || (props.location === "cookie" && /session|auth|token|sid/i.test(props.name)));
const options = computed(() => ({ location: props.location, required: props.required, resources: { models: props.models } }));
const issues = computed(() => Object.entries(props.drafts ?? {}).filter(([key, draft]) => props.draftScope && within(key, props.draftScope) && draft.error));
const resolved = computed(() => {
  const visited = new Set<string>();
  let node = base.value;
  while (node.kind === "modelRef" && !visited.has(node.modelId)) {
    const id = node.modelId;
    const model = props.models.find(model => model.id === id);
    if (!model) break;
    visited.add(id);
    node = model.schema;
  }
  return node;
});
const summary = computed(() => {
  if (props.file) return "";
  const rules = fieldRules(resolved.value, zh.value);
  const text = rules || (locked.value ? (zh.value ? "查看规则" : "View rules") : (zh.value ? "＋ 添加约束" : "+ Add rules"));
  return slots.type ? typeLabel(fieldType(base.value), zh.value) + " · " + text : text;
});
const warning = computed(() => {
  if (props.file || props.enabled === false || sensitive.value || (props.reference !== undefined && !props.schema)) return "";
  return fieldWarning(base.value, props.value, options.value, zh.value);
});
const candidates = computed(() => props.file || sensitive.value || props.readOnly ? []
  : constraintSamples(base.value, options.value).filter(c => c.value !== undefined));
const rules = shallowRef<{ initial: SchemaNode; destructive: boolean }>();
const showValues = ref(false);
const advanced = ref(false);
const trigger = ref<HTMLButtonElement>();
const picker = ref<HTMLButtonElement>();
function closeValues() {
  showValues.value = false;
  void nextTick(() => picker.value?.focus());
}
function dismissValues(event: KeyboardEvent) {
  if (!showValues.value) return;
  event.stopPropagation();
  closeValues();
}
function close() {
  showValues.value = false;
  rules.value = undefined;
  void nextTick(() => trigger.value?.focus());
}
watch(() => [props.draftScope, props.schema, props.readOnly, props.reference, props.file, props.location], () => {
  rules.value = undefined;
  showValues.value = false;
});
function open(type = fieldType(base.value)) {
  if (props.file) return;
  if (issues.value.length || type === "modelRef" || type === "object" || type.endsWith("Of")) {
    advanced.value = true;
    if (type === fieldType(base.value)) return;
  }
  showValues.value = false;
  advanced.value = false;
  const original = cloneNode(base.value);
  const initial = changeType(original, type, props.models[0]?.id);
  const changed = type !== fieldType(original);
  const destructive = changed && (losesRules(original, initial) || original.default !== undefined || !!original.enum || !!original.examples || !!original.parameterExamples);
  if (changed) {
    delete initial.default;
    delete initial.enum;
    delete initial.examples;
    delete initial.parameterExamples;
  }
  rules.value = { initial, destructive };
}
function chooseType(input: HTMLSelectElement) {
  const type = input.value as FieldType;
  input.value = fieldType(base.value);
  if (locked.value || !fieldTypes.includes(type)) return;
  open(type);
}
function apply(node: SchemaNode | undefined) {
  if (locked.value || !rules.value || issues.value.length) return;
  if (!node) {
    node = cloneNode(base.value);
    for (const key of ["minimum","maximum","exclusiveMinimum","exclusiveMaximum","multipleOf","minLength","maxLength",
      "minItems","maxItems","uniqueItems","pattern","enum","default","examples","parameterExamples","nullable"]) {
      Reflect.deleteProperty(node, key);
    }
  }
  emit("update:schema", node);
  close();
}
function pick(value: string) {
  if (sensitive.value || props.readOnly) return;
  emit("update:value", value);
  // Typing an empty value can restore a missing field. An explicit choice means to send it.
  if (value === "") emit("select-empty");
  closeValues();
}
function testId(key: string, fallback: string) {
  return props.designKey ? "design-parameter-" + key + "-" + props.designKey + "-" + props.index : fallback;
}
function toggleAdvanced() {
  advanced.value = !advanced.value;
  showValues.value = false;
  rules.value = undefined;
}
</script>

<template>
  <div class="parameter-entry" :class="{ file }" data-testid="constraint-field">
    <div v-if="!index" class="grid labels" aria-hidden="true">
      <span>{{ zh ? '启用' : 'On' }}</span><span>{{ t('requestWorkbench.field') }}</span><span>{{ zh ? '类型' : 'Type' }}</span>
      <span>{{ t('contract.required') }}</span><span>{{ t('requestWorkbench.value') }}</span>
      <span>{{ zh ? '约束' : 'Rules' }}</span><span>{{ t('contract.description') }}</span><span>{{ t('requestWorkbench.actions') }}</span>
    </div>
    <div class="grid line">
      <div class="check">
        <slot name="enabled"><input type="checkbox" :data-testid="testId('enabled', 'kv-enabled')" :checked="enabled !== false" :aria-label="t('requestWorkbench.enabled')" :disabled="readOnly"
          @change="emit('update:enabled', ($event.target as HTMLInputElement).checked)" /></slot>
      </div>
      <div class="name">
        <slot name="name">
          <input v-if="reference === undefined" class="kv-key" :data-testid="testId('name', 'kv-key')" :value="name" :disabled="readOnly"
            :aria-label="t('requestWorkbench.field')" :placeholder="t('requestWorkbench.field')" @input="emit('update:name', ($event.target as HTMLInputElement).value)" />
          <span v-else class="reference" data-testid="online-parameter-reference" :title="reference">
            {{ name }} <small>{{ zh ? '引用' : 'From' }} · {{ reference }}</small>
          </span>
        </slot>
      </div>
      <div class="type">
        <slot name="type">
          <span v-if="file">{{ zh ? '文件' : 'File' }}</span>
          <select v-else data-testid="field-type" :aria-label="zh ? '类型' : 'Type'" :disabled="locked || !!issues.length" :value="fieldType(base)" @change="chooseType($event.target as HTMLSelectElement)">
            <option v-for="type in fieldTypes" :key="type" :value="type" :disabled="type === 'modelRef' && !models.length">{{ typeLabel(type, zh) }}</option>
          </select>
        </slot>
      </div>
      <div class="check">
        <input type="checkbox" :data-testid="testId('required','parameter-required-' + location + '-' + index)" :aria-label="t('contract.required')" :checked="required" :disabled="locked"
          @change="emit('update:required', ($event.target as HTMLInputElement).checked)" />
      </div>
      <div class="value">
        <slot name="value"><input class="kv-value" :data-testid="testId('value','kv-value')" :value="value ?? ''" :disabled="readOnly" :aria-label="t('requestWorkbench.value')"
          :placeholder="t('requestWorkbench.value')" @input="emit('update:value', ($event.target as HTMLInputElement).value)" /></slot>
        <button v-if="!file && !sensitive && !readOnly && (!reference || schema)" ref="picker" type="button" data-testid="field-values"
          :aria-label="zh ? '快捷值' : 'Quick values'" :title="zh ? '快捷值' : 'Quick values'" :aria-expanded="showValues" @keydown.esc="dismissValues" @click="showValues = !showValues"><DownOutlined /></button>
      </div>
      <div v-if="!file" class="summary">
        <button ref="trigger" type="button" data-testid="field-constraints" :title="summary" :aria-expanded="!!rules"
          @click="rules ? close() : open()">{{ summary }}<span v-if="sharedCount && sharedCount>1"> · {{zh?"共享":"Shared"}} ×{{sharedCount}}</span></button>
      </div>
      <div class="description">
        <slot name="description"><input class="kv-description" :data-testid="testId('description','parameter-description')" :value="description ?? ''" :disabled="locked"
          :aria-label="t('contract.description')" :placeholder="t('contract.description')" @input="emit('update:description', ($event.target as HTMLInputElement).value)" /></slot>
      </div>
      <div class="actions">
        <button v-if="!file" type="button" :data-testid="'parameter-details-' + location + '-' + index" :aria-expanded="advanced"
          :title="t('requestWorkbench.parameterDetails')" :aria-label="t('requestWorkbench.parameterDetails')" @click="toggleAdvanced"><SlidersOutlined /></button>
        <slot name="remove"><button type="button" class="danger" data-testid="kv-remove" :disabled="readOnly" :aria-label="t('tree.delete')" @click="emit('remove')"><DeleteOutlined /></button></slot>
      </div>
    </div>
    <div v-if="warning" class="warning" role="status" data-testid="field-warning">{{ warning }}</div>
    <div v-if="showValues && !file && !sensitive && !readOnly" class="candidates" @keydown.esc="dismissValues">
      <button v-for="(sample,i) in candidates" :key="i" type="button" :data-testid="'sample-' + sample.rule" @click="pick(String(sample.value))">
        {{ candidateLabel(sample.rule, zh) }} · <code>{{ sample.value === "" ? '""' : sample.value }}</code>
      </button>
      <span v-if="!candidates.length">{{ zh ? '没有可直接填入的值' : 'No values can be filled directly' }}</span>
      <button type="button" data-testid="sample-cancel" @click="closeValues">{{ zh ? '取消' : 'Cancel' }}</button>
    </div>
    <template v-if="rules && !file">
      <label class="rule-title">{{ name }} · {{ zh ? '类型' : 'Type' }}
        <select data-testid="rule-type" :value="fieldType(rules.initial)" :disabled="locked" @change="open(($event.target as HTMLSelectElement).value as FieldType)">
          <option v-for="type in fieldTypes" :key="type" :value="type" :disabled="type === 'modelRef' && !models.length">{{ typeLabel(type, zh) }}</option>
        </select>
      </label>
      <span v-if="sharedCount && sharedCount>1" role="status">{{zh?'共用此约束的同名字段':'Fields sharing this rule'}} · {{sharedCount}}</span>
      <ConstraintRules :key="fieldType(rules.initial)" :initial="rules.initial" :destructive="rules.destructive" :read-only="locked" :removable="location === 'form'" @apply="apply" @cancel="close" />
    </template>
    <div v-if="advanced && !file" class="advanced" :data-testid="'parameter-schema-' + location + '-' + index">
      <slot name="reference" />
      <SchemaEditor v-if="schema || !locked" :model-value="schema" :models="models" :read-only="locked" :view-model="viewModel"
        :draft-scope="draftScope" :drafts="drafts" @update:model-value="value => !locked && emit('update:schema', value)"
        @update:control-draft="(path, text, error) => emit('update:controlDraft', path, text, error)"
        @clear:control-drafts="prefix => emit('clear:control-drafts', prefix)"
        @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
    </div>
    <p v-else-if="issues.length" role="alert">{{ issues[0]![1].error }}</p>
  </div>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.parameter-entry { container-type: inline-size; display: grid; grid-template-columns: minmax(0,1fr); min-width: 0; border-bottom: 1px solid var(--divider); font-size: 12px; }
.grid { display: grid; grid-template-columns: 36px minmax(75px, 1fr) 92px 52px minmax(96px,1.25fr) minmax(76px,1.1fr) minmax(75px,1fr) 56px; gap: 5px; padding: 4px 2px; align-items: center; }
.grid > * { min-width: 0; }
.rule-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 5px 10px; font-weight: 600; overflow-wrap: anywhere; background: var(--subtle); }
.grid > div, .candidates { display: flex; gap: 4px; align-items: center; }
.grid > div :deep(input:not([type=checkbox])), .grid > div :deep(select) { font-size: 12px; height: 28px; padding-block: 3px; width: 100%; min-width: 0; text-overflow: ellipsis; }
.grid > div :deep(select) { padding-left: 5px; }
.grid .value { gap: 0; }
.grid .actions, .grid .check { justify-content: center; }
.grid button:not(.ant-btn) { min-height: 26px; border: none; color: var(--text-secondary); background: transparent; box-shadow: none; padding: 2px 5px; }
.grid .summary button:not(.ant-btn), .grid button:not(.ant-btn):hover { color: var(--accent); background: var(--accent-weak); }
.grid .summary button:not(.ant-btn), .reference { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: left; }
.grid button.danger:hover:not(:disabled) { background: var(--fail-weak); color: var(--fail); }
.reference small { display: block; color: var(--text-muted); }
.labels { min-height: 24px; background: var(--subtle); white-space: nowrap; color: var(--text-secondary); font-weight: 600; font-size: 11px; }
.labels span:is(:first-child,:nth-child(4),:last-child) { text-align: center; }
.warning, p[role=alert] { color: var(--fail); overflow-wrap: anywhere; margin: 0 6px 5px; }
.candidates { gap: 6px; flex-wrap: wrap; padding: 8px; }
.candidates button { overflow-wrap: anywhere; }
.advanced { display: grid; min-width: 0; gap: 6px; padding-block: 6px; grid-template-columns: minmax(0,1fr); }
.file .value { grid-column: 5 / 7; }
@container (max-width: 595px) {
  .labels { display: none; }
  .grid.line { grid-template-columns: 28px minmax(0,1fr) minmax(68px, .75fr) 30px 58px; }
  .actions { grid-area: 1 / 5; }
  .grid .value { grid-area: 2 / 1 / 3 / 3; }
  .summary { grid-area: 2 / 3 / 3 / 6; }
  .grid .description { grid-column: 1 / -1; }
  .file .value { grid-column: 1 / -1; }
}
</style>
