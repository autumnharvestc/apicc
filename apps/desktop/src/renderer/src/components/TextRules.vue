<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import SchemaEditor from "./SchemaEditor.vue";
import ConstraintRules from "./ConstraintRules.vue";
import { fieldRules } from "./fieldConstraints.js";
import { within } from "./schemaTree.js";
import type { SchemaNode, ModelAsset } from "@apitern/core/schema";
import type { Drafts } from "./schemaTree.js";

const props = withDefaults(defineProps<{
  modelValue?: SchemaNode;
  models?: ModelAsset[];
  readOnly?: boolean;
  removable?: boolean;
  exampleJson?: string;
  viewModel?: (id: string, trigger: HTMLElement) => void;
  draftScope?: string;
  drafts?: Drafts;
}>(), { readOnly: false, models: () => [] });
const emit = defineEmits<{
  "update:modelValue": [value: SchemaNode | undefined];
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
}>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const editing = ref(false);
const simple = computed(() => !props.modelValue || props.modelValue.kind === "scalar" && props.modelValue.type === "string");
const hasDrafts = computed(() => !!props.draftScope && Object.keys(props.drafts ?? {}).some(key => within(key, props.draftScope!)));
const label = computed(() => props.modelValue && fieldRules(props.modelValue, zh.value) || (zh.value ? "添加文本约束" : "Add text rules"));
watch([() => props.modelValue, () => props.draftScope, () => props.readOnly, hasDrafts], () => { editing.value = false; });
function apply(schema: SchemaNode | undefined) {
  if (!props.readOnly && editing.value && schema) emit("update:modelValue", schema);
  editing.value = false;
}
</script>

<template>
  <div class="text-rules">
    <button v-if="simple" type="button" data-testid="text-rules" :aria-expanded="editing" :disabled="hasDrafts" @click="editing = !editing">
      {{ label }}
    </button>
    <ConstraintRules v-if="editing" :initial="modelValue ?? { kind: 'scalar', type: 'string' }" :destructive="false" :read-only="readOnly" :removable="false"
      @apply="apply" @cancel="editing = false" />
    <SchemaEditor v-show="!editing" v-bind="props" @update:model-value="value => emit('update:modelValue', value)"
      @update:control-draft="(p,v,e) => emit('update:controlDraft',p,v,e)" @clear:control-drafts="p => emit('clear:control-drafts',p)"
      @move:control-drafts="(a,b) => emit('move:control-drafts',a,b)" />
  </div>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.text-rules { display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; font-size: 12px; }
.text-rules > button:not(.ant-btn) { justify-self: start; color: var(--accent); overflow-wrap: anywhere; }
</style>
