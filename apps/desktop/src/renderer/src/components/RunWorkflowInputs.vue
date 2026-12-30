<script lang="ts">
// Launch form values stay outside navigation history, scoped to the current tab and input definition.
const launchDrafts=new WeakMap<object,Map<string,Record<string,string>>>();
</script>
<script setup lang="ts">
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import { computed, reactive, watch, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import type { JsonValue, Workflow } from "@apitern/core";
import { JsonValueSchema } from "@apitern/core/schema";
import WfInput from "./WfInput.vue";
import { useLaunchMessages } from "../execution/launchMessages.js";

const props = defineProps<{ workflow: Workflow; launch?:boolean; initialInputs?: Readonly<Record<string, JsonValue>>; initialDraft?: Readonly<Record<string, string>>; fixedInputs?: boolean }>();
const emit = defineEmits<{ change: [inputs: Record<string, JsonValue> | undefined, valid: boolean]; draftChange: [draft: Record<string, string>]; edit: [] }>();
const { t } = useI18n();
const label = useLaunchMessages();
const entered = reactive<Record<string, string>>(Object.create(null));
const definitions = computed(() => {
  const declared: Array<[string, { required: boolean; default?: JsonValue; removed?: boolean }]> = !props.fixedInputs ? Object.entries(props.workflow.inputs) : [];
  const names = new Set(declared.map(([name]) => name));
  // Saved scheduling inputs remain visible when the current definition has removed a name.
  return [...declared, ...[...new Set([...Object.keys(props.initialInputs ?? {}), ...Object.keys(props.initialDraft ?? {})])].filter(name => !names.has(name)).map(name => [name, { required: false, removed: !props.fixedInputs }] as [string, { required: boolean; default?: JsonValue; removed?: boolean }])];
});
const owner=useWorkbenchPosition();
const draftKey=computed(()=>JSON.stringify([props.workflow.id,props.workflow.inputs]));
watch(() => [draftKey.value,owner.value,props.initialInputs, props.initialDraft] as const, () => {
  for (const name of Object.keys(entered)) delete entered[name];
  if (props.launch) Object.assign(entered,launchDrafts.get(owner.value)?.get(draftKey.value));
  for (const [name, value] of Object.entries(props.initialInputs ?? {})) entered[name] = JSON.stringify(value);
  for (const [name, value] of Object.entries(props.initialDraft ?? {})) entered[name] = value;
}, { immediate: true });
watch(entered, () => {
  if (props.launch) {
    const entries=launchDrafts.get(owner.value) ?? new Map<string,Record<string,string>>();
    entries.set(draftKey.value,{...entered});
    launchDrafts.set(owner.value,entries);
  }
  emit('draftChange', { ...entered });
}, { deep: true, immediate: true });
const checked = computed(() => {
  const values: Array<[string, JsonValue]> = [];
  const errors = new Map<string, string>();
  for (const [name, definition] of definitions.value) {
    const text = entered[name];
    if (!text?.trim()) {
      if (definition.required && definition.default === undefined) errors.set(name, label("missingInput", { name }));
      continue;
    }
    if (definition.removed) { errors.set(name, t('scheduleEditor.removedInput', { name })); continue; }
    try { values.push([name, JsonValueSchema.parse(JSON.parse(text))]); }
    catch { errors.set(name, t("wf.control.invalidJson")); }
  }
  return { inputs: Object.fromEntries(values), errors };
});
watchEffect(() => emit("change", checked.value.inputs, checked.value.errors.size === 0));
</script>

<template>
  <fieldset v-if="definitions.length" class="run-inputs">
    <legend>{{ label("inputs") }}</legend>
    <label v-for="[name, definition] in definitions" :key="name">
      <span>{{ name }}<small v-if="definition.required && definition.default === undefined"> · {{ label('required') }}</small></span>
      <WfInput :name="name" :raw="entered[name]" :placeholder="definition.default===undefined ? name : JSON.stringify(definition.default)" :invalid="checked.errors.has(name)" @change="entered[name]=$event;emit('edit')" />
      <small v-if="checked.errors.has(name)" class="input-error">{{ checked.errors.get(name) }}</small>
    </label>
  </fieldset>
</template>

<style scoped>
/* 运行输入：标签在上、控件在下，错误紧贴字段 */
.run-inputs {
  display: grid;
  gap: 10px;
  min-width: 0;
  margin: 0;
  padding: 10px 12px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  background: var(--subtle);
}
.run-inputs legend { padding: 0 4px; font-size: 11px; font-weight: 600; color: var(--text-muted); }
.run-inputs label { display: grid; gap: 4px; overflow-wrap: anywhere; }
.run-inputs label > span { font-size: 12px; font-weight: 600; color: var(--text-secondary); font-family: var(--font-mono); }
.run-inputs label > span small { font-family: var(--font-sans); font-weight: 400; color: var(--text-muted); }
.run-inputs input {
  min-width: 0;
  min-height: 30px;
  color: inherit;
  background: var(--control-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  padding: 4px 8px;
  font: inherit;
  font-size: 12.5px;
  transition: border-color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-fast, 110ms) var(--ease-std, ease);
}
.run-inputs input:hover { border-color: var(--border-strong); }
.run-inputs input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus-ring); }
.run-inputs input[aria-invalid=true] { border-color: var(--fail); }
.input-error {
  justify-self: start;
  padding: 2px 7px;
  border-radius: var(--radius-xs, 4px);
  background: var(--fail-weak);
  color: var(--fail);
  font-size: 11.5px;
}
</style>
