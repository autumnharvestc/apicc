<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AiBudgetOverridesSchema, AiApplicationProtectionSchema, AiPurposeSchema } from "@apicc/core/schema";
import { sameProjectSaveValue } from "@apicc/core/collaboration/project-save";
import type { AiPurpose, AiBudgetOverrides, AiApplicationProtection } from "@apicc/core";
import type { AiStore } from "../../stores/ai.js";
const props = defineProps<{ ai: AiStore; caseBinding?: boolean }>();
const { t } = useI18n();
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const modelId = ref(props.ai.settings?.models[0]?.id ?? "");
const purpose = ref<AiPurpose>("case-suggestion");
const layer = ref<"model" | "modelPurpose" | "application" | "binding">(props.caseBinding ? "binding" : "model");
const draft = ref<AiBudgetOverrides>({});
const protection = ref<AiApplicationProtection>(clone(props.ai.settings!.application.protection));
const baseline = ref<unknown>({}), protectionBaseline = ref<AiApplicationProtection>(clone(protection.value));
const budgetSaving = ref(false), protectionSaving = ref(false);
const fields = Object.keys(AiBudgetOverridesSchema.shape) as (keyof AiBudgetOverrides)[];
const protectionFields = Object.keys(AiApplicationProtectionSchema.shape) as (keyof AiApplicationProtection)[];
const currentBudget = () => ({ budgets: draft.value, ...(layer.value === 'binding' ? { modelId: modelId.value } : {}) });
const budgetDirty = computed(() => !sameProjectSaveValue(currentBudget(), baseline.value));
const protectionDirty = computed(() => !sameProjectSaveValue(protection.value, protectionBaseline.value));
const hasDraft = () => budgetDirty.value || protectionDirty.value;
function savedBudget() {
  const settings = props.ai.settings!, model = settings.models.find(m => m.id === modelId.value);
  const binding = settings.bindings.find(b => b.purpose === purpose.value);
  const budgets = layer.value === "application" ? settings.application.purposeDefaults[purpose.value] : layer.value === "model" ? model?.budgets : layer.value === "modelPurpose" ? model?.purposeBudgets[purpose.value] : binding?.budgets;
  return { budgets: clone(budgets ?? {}), ...(layer.value === 'binding' ? { modelId: binding?.modelProfileId ?? modelId.value } : {}) };
}
function loadBudget() { const value = savedBudget(); baseline.value = clone(value); draft.value = clone(value.budgets); }
function discardBudget() { if (props.ai.savingConfig) return; if (layer.value === 'binding') modelId.value = props.ai.settings?.bindings.find(b => b.purpose === purpose.value)?.modelProfileId ?? modelId.value; loadBudget(); }
function discardProtection() { if (props.ai.savingConfig) return; protection.value = clone(props.ai.settings!.application.protection); protectionBaseline.value = clone(protection.value); }
function discard() { discardBudget(); discardProtection(); }
defineExpose({ hasDraft, discard });
function choose(field: 'model' | 'purpose' | 'layer', event: Event) {
  const input = event.target as HTMLSelectElement, previous = field === 'model' ? modelId.value : field === 'purpose' ? purpose.value : layer.value;
  if (props.ai.savingConfig || budgetDirty.value && !window.confirm(t('aiDraft.confirmDiscard'))) { input.value = previous; return; }
  if (field === 'model') modelId.value = input.value;
  else if (field === 'purpose') purpose.value = input.value as AiPurpose;
  else layer.value = input.value as typeof layer.value;
  if (field !== 'model' && layer.value === 'binding') modelId.value = props.ai.settings?.bindings.find(b => b.purpose === purpose.value)?.modelProfileId ?? modelId.value;
  loadBudget();
}
let initialized = false;
watch(() => props.ai.settings, settings => {
  if (!settings) return;
  if (!initialized) {
    initialized = true; modelId.value ||= settings.models[0]?.id ?? '';
    if (layer.value === 'binding') modelId.value = settings.bindings.find(b => b.purpose === purpose.value)?.modelProfileId ?? modelId.value;
    loadBudget(); protection.value = clone(settings.application.protection); protectionBaseline.value = clone(protection.value); return;
  }
  if (!budgetDirty.value && !budgetSaving.value) loadBudget();
  if (!protectionDirty.value && !protectionSaving.value) { protection.value = clone(settings.application.protection); protectionBaseline.value = clone(protection.value); }
}, { immediate: true });
const resolved = computed(() => { try { return props.ai.resolveSettings(modelId.value, purpose.value); } catch { return null; } });
const itemUnits: Record<string, string> = { candidateCount: 'items', evidenceCount: 'items' };
const unit = (field: string) => t(`aiSettings.units.${itemUnits[field] ?? (field.endsWith('Ms') ? 'ms' : field.endsWith('Bytes') ? 'bytes' : field.endsWith('Tokens') ? 'tokens' : 'count')}`);
function change(event: Event, key: keyof AiBudgetOverrides) { const raw = (event.target as HTMLInputElement).value; if (raw === "") delete draft.value[key]; else draft.value[key] = Number(raw); }
async function save() {
  const settings = props.ai.settings; if (!settings || props.ai.savingConfig) return;
  const submitted = clone(currentBudget()), budgets = submitted.budgets;
  budgetSaving.value = true;
  try {
    let success = false;
    if (layer.value === "application") success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, application: { ...settings.application, purposeDefaults: { ...settings.application.purposeDefaults, [purpose.value]: budgets } } });
    else if (layer.value === "binding") {
      const binding = { purpose: purpose.value, modelProfileId: modelId.value, budgets };
      const bindings = settings.bindings.some(b => b.purpose === purpose.value) ? settings.bindings.map(b => b.purpose === purpose.value ? binding : b) : [...settings.bindings, binding];
      success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, bindings });
    } else {
      const models = settings.models.map(m => m.id !== modelId.value ? m : layer.value === "model" ? { ...m, budgets } : { ...m, purposeBudgets: { ...m.purposeBudgets, [purpose.value]: budgets } });
      success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, models });
    }
    if (success) { const saved = savedBudget(); baseline.value = clone(saved); if (sameProjectSaveValue(currentBudget(), submitted)) draft.value = clone(saved.budgets); }
  } finally { budgetSaving.value = false; }
}
async function restore(key: keyof AiBudgetOverrides) { if (props.ai.savingConfig) return; delete draft.value[key]; await save(); }
async function saveProtection() {
  const settings = props.ai.settings; if (!settings || props.ai.savingConfig) return;
  const submitted = clone(protection.value); protectionSaving.value = true;
  try {
    if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, application: { ...settings.application, protection: submitted } })) {
      protectionBaseline.value = clone(props.ai.settings!.application.protection);
      if (sameProjectSaveValue(protection.value, submitted)) protection.value = clone(protectionBaseline.value);
    }
  } finally { protectionSaving.value = false; }
}
</script>
<template>
  <section aria-labelledby="ai-budgets-title"><h3 id="ai-budgets-title" tabindex="-1">{{ t('aiSettings.budgets') }}</h3>
    <div class="ai-grid">
      <label>{{ t('ai.model') }}<select :value="modelId" data-testid="budget-model" @change="choose('model', $event)"><option v-for="model in ai.settings?.models" :key="model.id" :value="model.id">{{ model.modelId }}</option></select></label>
      <label>{{ t('aiSettings.purpose') }}<select :value="purpose" data-testid="budget-purpose" @change="choose('purpose', $event)"><option v-for="value in AiPurposeSchema.options" :key="value" :value="value">{{ t(`aiSettings.purposes.${value}`) }}</option></select></label>
      <label>{{ t('aiSettings.layer') }}<select :value="layer" data-testid="budget-layer" @change="choose('layer', $event)"><option v-for="value in ['model', 'modelPurpose', 'application', 'binding']" :key="value" :value="value">{{ t(`aiSettings.${value}`) }}</option></select></label>
    </div>
    <div class="ai-scroll"><table><thead><tr><th>{{ t('aiSettings.name') }}</th><th>{{ t('aiSettings.layer') }}</th><th>{{ t('aiSettings.effective') }}</th><th>{{ t('aiSettings.source') }}</th><th>{{ t('aiSettings.action') }}</th></tr></thead><tbody>
      <tr v-for="key in fields" :key="key"><td>{{ t(`aiSettings.fields.${key}`) }} ({{ unit(key) }})</td><td><input :value="draft[key]" type="number" :min="AiBudgetOverridesSchema.shape[key].unwrap().minValue ?? undefined" :max="AiBudgetOverridesSchema.shape[key].unwrap().maxValue ?? undefined" :placeholder="t('aiSettings.inherit')" :aria-label="t(`aiSettings.fields.${key}`)" :data-testid="`budget-${key}`" @input="change($event, key)"></td><td :data-testid="`effective-${key}`">{{ resolved?.budgets[key] ?? t('aiSettings.unknown') }} {{ unit(key) }}</td><td>{{ resolved?.sources[key] ? t(`aiSettings.sourceLabels.${resolved.sources[key]?.source}`) : t('aiSettings.unknown') }} <span v-if="resolved?.sources[key]?.limitedBy">{{ t('aiSettings.limited') }}</span></td><td><button :data-testid="`inherit-${key}`" :disabled="ai.savingConfig" @click="restore(key)">{{ t('aiSettings.restore') }}</button></td></tr>
    </tbody></table></div>
    <p v-for="warning in resolved?.warnings" :key="warning" role="note">{{ t('aiSettings.requestCostWarning') }}</p>
    <button data-testid="budget-save" :disabled="ai.savingConfig" @click="save">{{ t('aiSettings.saveBudgets') }}</button><button data-testid="budget-cancel" :disabled="ai.savingConfig" @click="discardBudget">{{ t('common.cancel') }}</button>
    <h3>{{ t('aiSettings.protection') }}</h3>
    <div class="ai-grid"><label v-for="key in protectionFields" :key="key">{{ t(`aiSettings.fields.${key}`) }} ({{ unit(key) }})<input v-model.number="protection[key]" type="number" :min="AiApplicationProtectionSchema.shape[key].minValue ?? undefined" :max="AiApplicationProtectionSchema.shape[key].maxValue ?? undefined" :data-testid="`protection-${key}`"></label></div>
    <button data-testid="protection-save" :disabled="ai.savingConfig" @click="saveProtection">{{ t('aiSettings.saveProtection') }}</button><button data-testid="protection-cancel" :disabled="ai.savingConfig" @click="discardProtection">{{ t('common.cancel') }}</button>
  </section>
</template>
