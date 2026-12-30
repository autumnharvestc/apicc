<script setup lang="ts">
import { computed } from "vue";
import { Select as ASelect } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { ModelAsset, ParameterBinding, ParameterComponentAsset, ParameterLocation } from "@apitern/core/schema";
import type { Drafts } from "./schemaTree.js";
import ConstraintField from "./ConstraintField.vue";

const props = defineProps<{
  location: ParameterLocation;
  index: number;
  binding: ParameterBinding;
  models: ModelAsset[];
  components: ParameterComponentAsset[];
  readOnly: boolean;
  designKey?: string;
  draftScope: string;
  drafts?: Drafts;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
}>();
const emit = defineEmits<{
  bind: [id: string];
  remove: [];
  "update:value": [value: string];
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
}>();
const { t } = useI18n();
const inline = computed(() => props.binding.kind === "inline" ? props.binding : undefined);
const componentId = computed(() => props.binding.kind === "componentRef" ? props.binding.componentId : "");
const component = computed(() => props.components.find(item => item.id === componentId.value));
const definition = computed(() => inline.value ?? component.value?.definition);
const options = computed(() => [
  { value: "", label: t("contract.inlineParameter") },
  ...props.components.map(item => ({ label: item.name, value: item.id })),
  ...(componentId.value && !component.value ? [{ value: componentId.value, label: t("contract.missingComponent") }] : []),
]);
</script>

<template>
  <ConstraintField :location="location" :index="index" :name="definition?.name ?? ''" :value="binding.value" :enabled="binding.enabled !== false"
    :schema="definition?.schema" :required="definition?.required" :description="definition?.description"
    :reference="inline ? undefined : (component?.name ?? t('contract.missingComponent'))"
    :design-key="designKey" :read-only="readOnly" :models="models" :view-model="viewModel"
    :drafts="drafts" :draft-scope="draftScope" @remove="!readOnly && emit('remove')"
    @update:enabled="v => { if (!readOnly) binding.enabled = v; }"
    @update:value="v => { if (!readOnly) emit('update:value',v); }"
    @select-empty="() => { if (!readOnly) binding.value = ''; }"
    @update:name="v => { if (!readOnly && inline) inline.name = v; }"
    @update:required="v => { if (!readOnly && inline) inline.required = v; }"
    @update:description="v => { if (!readOnly && inline) inline.description = v; }"
    @update:schema="v => { if (!readOnly && inline && v) inline.schema = v; }"
    @update:control-draft="(p,v,e) => emit('update:controlDraft',p,v,e)"
    @clear:control-drafts="p => emit('clear:control-drafts',p)"
    @move:control-drafts="(a,b) => emit('move:control-drafts',a,b)">
    <template #reference>
      <label v-if="components.length || componentId || designKey">
        {{ t("requestWorkbench.componentReference") }}
        <select v-if="designKey" :data-testid="'design-parameter-component-' + designKey + '-' + index" :value="componentId" :disabled="readOnly"
          @change="emit('bind', ($event.target as HTMLSelectElement).value)">
          <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
        <a-select v-else :data-testid="'parameter-component-' + location + '-' + index" :value="componentId" :options="options" :disabled="readOnly"
          @update:value="id => emit('bind', id as string)" />
      </label>
    </template>
  </ConstraintField>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
label :deep(.ant-select), select { min-width: min(180px,100%); max-width: 100%; }
</style>
