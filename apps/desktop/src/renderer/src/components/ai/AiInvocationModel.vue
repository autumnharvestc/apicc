<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { SettingOutlined } from "@ant-design/icons-vue";
import type { AiStore } from "../../stores/ai.js";
import { modelLabel } from "../../ai/settings.js";
import type { AiTask } from "../../ai/routing.js";
const props = defineProps<{
  ai: AiStore; task?: AiTask; modelValue?: string; resolvedId?: string;
  origin?: string; disabled?: boolean; hideSettings?: boolean;
  inactive?:boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string | undefined]; settings: [] }>();
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const labels: Record<string, [string,string]> = {
  invocation:["仅本次","This request"], project:["项目默认","Project default"],
  "project-purpose":["项目指定","Project override"], application:["应用默认","App default"],
  purpose:["应用指定","App override"], none:["选择模型","Select model"]
};
const source = computed(() => (labels[props.modelValue ? 'invocation' : props.origin ?? ''] ??
  (props.resolvedId ? ["默认模型","Default model"] : labels.none!))[en.value ? 1 : 0]);
const selected = computed(() => props.modelValue || props.resolvedId || "");
</script>
<template>
  <div class="invocation">
    <label>
      <span>{{ en ? "Model" : "本次模型" }} <small>{{ source }}</small></span>
      <select :disabled="disabled || inactive || !ai.settings?.models.length" :value="selected" data-testid="ai-invocation-model"
        @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value || undefined)">
        <option v-if="!selected || modelValue" value="" :disabled="!selected">{{ modelValue ? (en ? "Use assigned model" : "恢复用途设置") : (en ? "Select a model" : "选择模型") }}</option>
        <option v-for="model in ai.settings?.models" :key="model.id" :value="model.id">{{ modelLabel(ai.settings!,model) }}</option>
      </select>
    </label>
    <button v-if="!hideSettings" class="ai-btn-ghost" type="button" data-testid="ai-open-settings"
      :disabled="disabled" :aria-label="en ? 'Model settings' : '模型设置'" :title="en ? 'Model settings' : '模型设置'" @click="emit('settings')"><SettingOutlined /></button>
  </div>
</template>
<style scoped>
.invocation {display:flex; align-items:end; gap:8px; min-width:0}
.invocation label {display:grid;flex:1;min-width:0; gap:7px;font-weight:600}
.invocation small {color:var(--text-secondary);font-size:12px;font-weight:400;margin-inline-start:6px}
.invocation select {width:100%;min-width:0;color:var(--text);background:var(--control-bg);border:1px solid var(--border-strong);border-radius:6px;padding:0 8px;height:34px;font:inherit;font-weight:400;text-overflow:ellipsis}
.invocation button {height:34px;min-width:34px;color:var(--text-secondary);background:transparent;border:1px solid var(--border);border-radius:6px;cursor:pointer}
</style>
