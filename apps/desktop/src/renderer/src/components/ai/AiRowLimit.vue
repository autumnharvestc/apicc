<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AiModelProfile } from '@apitern/core';
const props = defineProps<{ draft:AiModelProfile; field:"contextWindowTokens"|"maxOutputTokens"; index:number }>();
const emit = defineEmits<{ invalid:[value:boolean] }>();
const { t } = useI18n();
const custom = ref(false);
const context = computed(() => props.field === "contextWindowTokens");
const presets = computed(() => context.value ? [32,64,128,256] : [4,8,16,32]);
const value = computed(() => props.draft.limits?.[props.field]);
const customValue = computed(() => custom.value || value.value !== undefined && !presets.value.includes(value.value/1024));
const test = computed(() => "model-row-" + (context.value?"context":"output") + "-" + props.index);
const label = computed(() => t(context.value?'aiLibrary.context':'aiLibrary.output') + ' · ' + (props.draft.modelId || t('aiLibrary.row',{n: props.index+1})));
function set(v?:number) {
  const limits = { ...props.draft.limits, [props.field]:v };
  if (v === undefined) delete limits[props.field];
  if (Object.keys(limits).length) props.draft.limits = limits;
  else delete props.draft.limits;
}
function select(raw:string) {
  custom.value = raw === "custom";
  if (!custom.value) set(raw ? Number(raw) : undefined);
}
watch(() => [customValue.value,value.value], () => emit("invalid",customValue.value && value.value === undefined));
watch(() => [props.draft.modelId, props.draft.protocol], () => { custom.value = false; });
</script>
<template>
  <div class="ai-row-limit">
    <select :aria-label="label" :data-testid="test" :value="customValue ? 'custom' : value ?? ''" @change="select(($event.target as HTMLSelectElement).value)">
      <option value="">{{ t(context ? 'aiLibrary.auto':'aiLibrary.inherited') }}</option>
      <option v-for="n in presets" :key="n" :value="n*1024">{{n}}K</option>
      <option value="custom">{{t('aiLibrary.custom')}}</option>
    </select>
    <input v-if="customValue" type="number" :min="context?1:16" :value="value" :aria-label="label+' (Token)'" :data-testid="test+'-custom'"
      placeholder="Token" @input="set(($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : undefined)">
  </div>
</template>
