<script setup lang="ts">
import { computed, reactive } from "vue";
import { useI18n } from "vue-i18n";
import type { AiModelProfile, AiPurpose } from "@apitern/core";
import { AiPurposeSchema } from "@apitern/core/schema";
import { aiContextLimit, resolveAiInvocation, AiConfigurationError } from "@apitern/core/ai/config";
import { aiPublicDocument, type AiStore } from "../../stores/ai.js";

const props = defineProps<{ ai: AiStore; draft: AiModelProfile; purpose?: AiPurpose; projectKey?: string; customContext?: boolean }>();
const { t, locale } = useI18n();
const fields = [
  { name: "context", key: "contextWindowTokens", presets: [32, 64, 128, 256], min: 1 },
  { name: "output", key: "maxOutputTokens", presets: [4, 8, 16, 32], min: 16 },
] as const;
const custom = reactive(new Set<string>());
if (props.customContext) custom.add("contextWindowTokens");
type Key = typeof fields[number]["key"];
function setLimit(key: Key, value?: number) {
  const limits = { ...props.draft.limits };
  if (value === undefined) delete limits[key];
  else limits[key] = value;
  if (Object.keys(limits).length) props.draft.limits = limits;
  else delete props.draft.limits;
}
function choose(key: Key, value?: number) {
  custom.delete(key);
  setLimit(key, value);
}
function input(event: Event, key: Key) {
  const text = (event.target as HTMLInputElement).value;
  setLimit(key, text ? Number(text) : undefined);
}
const token = (n: number) => n.toLocaleString(locale.value) + " Token";
const visible = (field: typeof fields[number]) => custom.has(field.key) || (props.draft.limits?.[field.key] !== undefined &&
  !field.presets.some(size => size * 1024 === props.draft.limits?.[field.key]));
const capacity = (key: Key) => props.draft.capabilities.status === "confirmed" ? props.draft.capabilities[key] : undefined;
const result = computed(() => {
  const { ai, draft, projectKey } = props;
  if (!ai.settings || !draft.modelId.trim()) return;
  const document = aiPublicDocument(ai.settings);
  document.models = [...document.models.filter(m => m.id !== draft.id), draft];
  const purposes = [...new Set([props.purpose ?? "case-suggestion", ...AiPurposeSchema.options])];
  let effective;
  for (const purpose of purposes) {
    const binding = document.bindings.find(b => b.purpose === purpose);
    const project = document.projectOverrides.find(o => o.purpose === purpose && o.projectKey === projectKey);
    const active = (project?.modelProfileId ?? binding?.modelProfileId) === draft.id;
    const scoped = { ...document, bindings: document.bindings.map(b => b.modelProfileId === draft.id || active ? b : { ...b, budgets: {} }) };
    try {
      const current = resolveAiInvocation({ document: scoped, modelProfileId: draft.id, purpose, projectKey: active ? projectKey : undefined });
      effective ??= current;
    } catch (error) {
      if (error instanceof AiConfigurationError && error.field === "totalOutputTokens") {
        return { error: t("aiLibrary.totalConflict", { range: error.allowed }), purpose, total: true };
      }
      if (error instanceof AiConfigurationError && error.field === "maxOutputTokens" && aiContextLimit(draft).tokens === error.allowed) {
        return { error: t("aiLibrary.outputConflict"), purpose, total: false };
      }
    }
  }
  return effective ? { effective } : undefined;
});
const invalid = computed(() => fields.some(({ key, min }) => {
  const value = props.draft.limits?.[key];
  return value === undefined ? custom.has(key) : !Number.isSafeInteger(value) || value < min;
}));
function totalChanged(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (value) props.draft.budgets.totalOutputTokens = Number(value);
  else delete props.draft.budgets.totalOutputTokens;
}
defineExpose({ invalid: computed(() => invalid.value || !!result.value?.error) });
</script>
<template>
  <div class="ai-model-limits">
    <div v-for="field in fields" :key="field.name" class="ai-limit-group">
      <div class="ai-card-head">
        <strong>{{ t(field.name === 'context' ? 'aiLibrary.window' : 'aiLibrary.output') }}</strong>
        <span class="ai-head-spacer"></span>
        <small :data-testid="'model-' + field.name + '-value'">
          <template v-if="draft.limits?.[field.key] !== undefined">{{ t('aiLibrary.manualLimit') }} · {{ token(draft.limits[field.key]!) }} · </template>
          {{ capacity(field.key) !== undefined ? t('aiSettings.confirmation.confirmed') + ' · ' + token(capacity(field.key)!) : t('aiLibrary.unknown') }}
        </small>
      </div>
      <div class="ai-limit-options">
        <button type="button" :data-testid="'model-' + field.name + '-auto'" :aria-pressed="!visible(field) && draft.limits?.[field.key] === undefined" @click="choose(field.key)">{{ t(field.name === 'context' ? 'aiLibrary.auto' : 'aiLibrary.inherited') }}</button>
        <button v-for="size in field.presets" :key="size" type="button" :data-testid="'model-' + field.name + '-' + size * 1024" :aria-pressed="!visible(field) && draft.limits?.[field.key] === size * 1024" :title="token(size * 1024)" @click="choose(field.key, size * 1024)">{{ size }}K</button>
        <button type="button" :data-testid="'model-' + field.name + '-custom'" :aria-pressed="visible(field)" @click="custom.add(field.key)">{{ t('aiLibrary.custom') }}</button>
      </div>
      <label v-if="visible(field)">{{ t('aiLibrary.custom') }} (Token)
        <input type="number" :min="field.min" :value="draft.limits?.[field.key]" :data-testid="'model-limit-' + field.name" @input="input($event, field.key)">
      </label>
    </div>
    <p v-if="invalid" role="alert" class="ai-field-error">{{ t("aiLibrary.autoInvalid") }}</p>
    <p v-else-if="result?.error" role="alert" class="ai-field-error">{{ t("aiSettings.purposes." + result.purpose) }} · {{ result.error }}</p>
    <small v-else-if="result?.effective" class="ai-muted">
      {{ t('aiSettings.purposes.' + result.effective.purpose) }} · {{ t('aiLibrary.request') }} {{ token(result.effective.budgets.maxOutputTokens) }} · {{ t('aiLibrary.total') }} {{ token(result.effective.budgets.totalOutputTokens) }}
    </small>
    <label v-if="result?.total || draft.budgets.totalOutputTokens !== undefined">{{ t("aiLibrary.total") }} (Token)
      <input type="number" min="16" :value="draft.budgets.totalOutputTokens" data-testid="model-limit-total" @input="totalChanged">
    </label>
  </div>
</template>
