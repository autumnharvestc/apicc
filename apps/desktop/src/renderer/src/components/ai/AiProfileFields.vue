<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { AiModelCapabilitiesSchema, AiModelProfileSchema, AiProtocolSchema } from "@apitern/core/schema";
import type { AiModelProfile } from "@apitern/core";
import type { PublicConnection } from "../../ai/settings.js";
const props = defineProps<{ draft: AiModelProfile; connection?: PublicConnection; copying?: boolean; creating?: boolean }>();
const emit = defineEmits<{ protocol: [] }>();
const initializeReasoning = defineModel<boolean>("initializeReasoning", { default: false });
const { t, locale } = useI18n();
const capabilitySource = computed(() => {
  const source = props.draft.capabilities.source;
  if (source === "manual") return locale.value.startsWith("en") ? "Manual" : "手动设置";
  if (source === "provider-directory") return locale.value.startsWith("en") ? "Provider directory" : "供应商目录";
  return source;
});
const numericCaps = ["contextWindowTokens", "maxInputTokens", "maxOutputTokens"] as const;
const formats = computed(() => AiModelProfileSchema.shape.structuredOutput.options.filter(format =>
  props.draft.protocol !== "anthropic-messages" || format !== "json-object"));
const validFormat = computed(() => formats.value.includes(props.draft.structuredOutput));
const supported = computed(() => !!props.connection?.protocols.includes(props.draft.protocol));
function changeProtocol() {
  if (props.draft.protocol !== "openai-chat-completions") delete props.draft.chatCompletionTokenParameter;
  if (!validFormat.value) props.draft.structuredOutput = "prompt-json";
  emit("protocol");
}
function cap(event: Event, key: typeof numericCaps[number]) {
  const raw = (event.target as HTMLInputElement).value;
  if (raw === "") delete props.draft.capabilities[key];
  else props.draft.capabilities[key] = Number(raw);
}
</script>
<template>
  <div class="ai-grid">
    <label>{{ t('aiSettings.protocol') }}<select v-model="draft.protocol" :disabled="!!copying" data-testid="model-protocol" @change="changeProtocol">
      <option v-for="protocol in AiProtocolSchema.options" :key="protocol" :value="protocol" :disabled="!connection?.protocols.includes(protocol)">{{ t('aiOptions.protocol.' + protocol) }}</option>
    </select></label>
    <label>{{ t('aiSettings.structuredOutput') }}<select v-model="draft.structuredOutput" data-testid="model-format">
      <option v-for="format in formats" :key="format" :value="format">{{ t('aiOptions.output.' + format) }}</option>
    </select></label>
  </div>
  <p v-if="!validFormat" role="alert" class="ai-note is-warn">{{ t('aiSetup.badFormat') }}</p>
  <p v-if="!supported" role="alert" class="ai-note is-warn">{{ t('aiSetup.unsupported') }}</p>
    <div class="ai-grid">
      <label v-if="draft.protocol === 'openai-chat-completions'">{{ t('aiSettings.tokenParameter') }}<select v-model="draft.chatCompletionTokenParameter"><option :value="undefined">{{ t('aiSettings.inherit') }}</option><option value="max_completion_tokens">max_completion_tokens</option><option value="max_tokens">max_tokens</option></select></label>
      <div class="ai-check-row">
        <label>{{ t('aiSettings.streaming') }}<input data-testid="model-streaming" v-model="draft.streaming" type="checkbox"></label>
        <label v-for="parameter in ['temperature', 'reasoning'] as const" :key="parameter">{{ t('aiSettings.' + parameter) }}<input :data-testid="'model-parameter-' + parameter" v-model="draft.supportedParameters" type="checkbox" :value="parameter"></label>
      </div>
    </div>
    <fieldset class="ai-fieldset">
      <legend>{{ t('aiSettings.capabilities') }}</legend>
      <div class="ai-grid">
        <label>{{ t('aiSettings.capabilities') }}<select v-model="draft.capabilities.status" data-testid="capability-status"><option value="unconfirmed">{{ t('aiSettings.confirmation.unconfirmed') }}</option><option value="confirmed">{{ t('aiSettings.confirmation.confirmed') }}</option></select></label>
        <label>{{ t('aiSettings.capabilitySource') }}<input :value="capabilitySource"
          @input="draft.capabilities.source=($event.target as HTMLInputElement).value" data-testid="capability-source"></label>
        <label v-for="key in numericCaps" :key="key">{{ t(key === 'contextWindowTokens' ? `aiSettings.fields.${key}` : `aiSettings.capabilityLabels.${key}`) }} (Token)<input :value="draft.capabilities[key]" type="number" :min="AiModelCapabilitiesSchema.shape[key].unwrap().minValue ?? undefined" :max="AiModelCapabilitiesSchema.shape[key].unwrap().maxValue ?? undefined" :data-testid="`capability-${key}`" @input="cap($event, key)"></label>
        <label v-for="key in ['sharedContextWindow', 'outputIncludesReasoning'] as const" :key="key">{{ t(`aiSettings.fields.${key}`) }}<select v-model="draft.capabilities[key]" :data-testid="`capability-${key}`"><option :value="undefined">{{ t('aiSettings.unknown') }}</option><option :value="true">{{ t('aiSettings.yes') }}</option><option :value="false">{{ t('aiSettings.no') }}</option></select></label>
      </div>
      <label v-if="creating" class="ai-check-row">{{ t('aiSettings.createReasoning') }}<input v-model="initializeReasoning" type="checkbox" data-testid="model-init-reasoning"></label>
    </fieldset>

</template>
