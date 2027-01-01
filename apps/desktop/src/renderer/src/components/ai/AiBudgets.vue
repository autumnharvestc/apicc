<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { UndoOutlined, WarningOutlined } from "@ant-design/icons-vue";
import { AiBudgetOverridesSchema, AiApplicationProtectionSchema, AiPurposeSchema } from "@apitern/core/schema";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { AiPurpose, AiBudgetOverrides, AiApplicationProtection } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";
import { wirePurpose } from "@apitern/core/ai/config";
import { aiUses, copyRoutes, editScope, effectiveModel, readAiRouting, usageLabel, type AiUse } from "../../ai/routing.js";
import { modelLabel } from "../../ai/settings.js";
const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiPurpose; protectionOnly?: boolean; projectKey?: string }>();
const { t, locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const modelId = ref(props.ai.settings?.models[0]?.id ?? "");
const purpose = ref<AiPurpose>(props.suggestedPurpose ?? "case-suggestion");
const layer = ref<"model" | "modelPurpose" | "application" | "binding" | "project" | "feature" | "projectFeature">(props.suggestedPurpose ? "binding" : "model");
const feature = ref<AiUse>(purpose.value);
const featureLayer = computed(() => layer.value === "feature" || layer.value === "projectFeature");
const scopedProject = computed(() => layer.value === "projectFeature" || layer.value === "project" ? props.projectKey : undefined);
const featureModel = computed(() => props.ai.settings && effectiveModel(props.ai.settings, feature.value, scopedProject.value).modelProfileId);
const draft = ref<AiBudgetOverrides>({});
const protection = ref<AiApplicationProtection>(clone(props.ai.settings!.application.protection));
const baseline = ref<unknown>({}), protectionBaseline = ref<AiApplicationProtection>(clone(protection.value));
const budgetSaving = ref(false), protectionSaving = ref(false);
const fields = Object.keys(AiBudgetOverridesSchema.shape) as (keyof AiBudgetOverrides)[];
const protectionFields = Object.keys(AiApplicationProtectionSchema.shape) as (keyof AiApplicationProtection)[];
const protections = [
  { title: "queue", keys: protectionFields.filter(k => k.startsWith("host")) },
  { title: "timeouts", keys: protectionFields.filter(k => k.endsWith("Ms")) },
  { title: "limits", keys: protectionFields.filter(k => !k.startsWith("host") && !k.endsWith("Ms")) },
];
const updatesBinding = computed(() => layer.value === 'binding' && modelId.value !== props.ai.settings?.bindings.find(b => b.purpose === purpose.value)?.modelProfileId);
const assignedId = computed(() => props.ai.settings?.bindings.find(b => b.purpose === purpose.value)?.modelProfileId);
const editingAssignment = ref<string>();
const staleAssignment = computed(() => layer.value === "binding" && assignedId.value !== editingAssignment.value ||
  featureLayer.value && !!modelId.value && featureModel.value !== modelId.value);
const project = computed(() => props.ai.settings?.projectOverrides.find(row => row.purpose === purpose.value && row.projectKey === props.projectKey));
const projectModel = computed(() => project.value?.modelProfileId ?? assignedId.value ?? "");
watch(() => props.projectKey, () => {
  if (layer.value === "project" || layer.value === "projectFeature") {
    layer.value = "model";
    loadBudget();
  }
});
const currentBudget = () => ({ budgets: draft.value, ...(layer.value === 'binding' ? { modelId: modelId.value } : {}) });
const budgetDirty = computed(() => !sameProjectSaveValue(currentBudget(), baseline.value));
const protectionDirty = computed(() => !sameProjectSaveValue(protection.value, protectionBaseline.value));
const hasDraft = () => budgetDirty.value || protectionDirty.value;
function savedBudget() {
  const settings = props.ai.settings!, model = settings.models.find(m => m.id === modelId.value);
  const binding = settings.bindings.find(b => b.purpose === purpose.value);
  if (featureLayer.value) {
    const routes = readAiRouting(settings);
    const scope = scopedProject.value ? routes.projects.find(row => row.projectKey === scopedProject.value) : routes.device;
    return { budgets: clone(scope?.budgets?.[feature.value] ?? {}) };
  }
  const budgets = layer.value === "application" ? settings.application.purposeDefaults[purpose.value] : layer.value === "model" ? model?.budgets : layer.value === "modelPurpose" ? model?.purposeBudgets[purpose.value] : layer.value === "project" ? project.value?.budgets : binding?.budgets ?? settings.application.routing?.retained?.[purpose.value];
  return { budgets: clone(budgets ?? {}), ...(layer.value === 'binding' ? { modelId: binding?.modelProfileId ?? modelId.value } : {}) };
}
function loadBudget() {
  const value = savedBudget();
  editingAssignment.value = assignedId.value;
  baseline.value = clone(value);
  draft.value = clone(value.budgets);
}
function discardBudget() { if (props.ai.savingConfig) return; if (layer.value === 'binding') modelId.value = props.ai.settings?.bindings.find(b => b.purpose === purpose.value)?.modelProfileId ?? modelId.value; loadBudget(); }
function discardProtection() { if (props.ai.savingConfig) return; protection.value = clone(props.ai.settings!.application.protection); protectionBaseline.value = clone(protection.value); }
function discard() { discardBudget(); discardProtection(); }
function open(id: string, targetPurpose?: AiPurpose, use?: AiUse, forProject?: boolean) {
  const target = forProject && use ? "projectFeature" : use && use !== targetPurpose ? "feature" : targetPurpose ? "binding" : "model";
  if (layer.value === target && modelId.value === id && (!use || feature.value === use) && (!targetPurpose || purpose.value === targetPurpose)) return true;
  if (props.ai.savingConfig || budgetDirty.value && !window.confirm(t("aiDraft.confirmDiscard"))) return false;
  layer.value = target;
  if (targetPurpose) purpose.value = targetPurpose;
  feature.value = use ?? purpose.value;
  modelId.value = id;
  loadBudget();
  return true;
}
defineExpose({ hasDraft, discard, open, budgetDirty, protectionDirty, save, saveProtection });
function choose(field: 'model' | 'purpose' | 'layer', event: Event) {
  const input = event.target as HTMLSelectElement, previous = field === 'model' ? modelId.value : field === 'purpose' ? featureLayer.value ? feature.value : purpose.value : layer.value;
  if (props.ai.savingConfig || budgetDirty.value && !window.confirm(t('aiDraft.confirmDiscard'))) { input.value = previous; return; }
  if (field === 'model') modelId.value = input.value;
  else if (field === 'purpose') {
    feature.value = input.value as AiUse;
    purpose.value = wirePurpose(feature.value);
  } else layer.value = input.value as typeof layer.value;
  if (featureLayer.value) modelId.value = featureModel.value ?? "";
  if (layer.value === "project") modelId.value = projectModel.value;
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
  if (!budgetDirty.value && !budgetSaving.value) {
    const binding = layer.value === 'binding' && settings.bindings.find(b => b.purpose === purpose.value);
    if (layer.value === "project") modelId.value = projectModel.value;
    else if (featureLayer.value) modelId.value = featureModel.value ?? "";
    else if (binding) modelId.value = binding.modelProfileId;
    else if (!settings.models.some(model => model.id === modelId.value)) modelId.value = settings.models.length === 1 ? settings.models[0]!.id : '';
    loadBudget();
  }
  if (!protectionDirty.value && !protectionSaving.value) { protection.value = clone(settings.application.protection); protectionBaseline.value = clone(protection.value); }
}, { immediate: true });
const resolved = computed(() => { try { return props.ai.resolveSettings(modelId.value, purpose.value, scopedProject.value, featureLayer.value ? feature.value : undefined); } catch { return null; } });
const itemUnits: Record<string, string> = { candidateCount: 'items', evidenceCount: 'items' };
const unit = (field: string) => t(`aiSettings.units.${itemUnits[field] ?? (field.endsWith('Ms') ? 'ms' : field.endsWith('Bytes') ? 'bytes' : field.endsWith('Tokens') ? 'tokens' : 'count')}`);
const sourceLabel = (key: keyof AiBudgetOverrides) => {
  const result = resolved.value;
  const source = result?.sources[key]?.source;
  if (source === "model" && result?.model.purposeBudgets[purpose.value]?.[key] !== undefined) return t("aiLibrary.modelPurpose");
  return source ? t(`aiSettings.sourceLabels.${source}`) : t("aiSettings.unknown");
};
const isLimited = (key: keyof AiBudgetOverrides) => Boolean(resolved.value?.sources[key]?.limitedBy);
const isOverridden = (key: keyof AiBudgetOverrides) => draft.value[key] !== undefined;
function change(event: Event, key: keyof AiBudgetOverrides) { const raw = (event.target as HTMLInputElement).value; if (raw === "") delete draft.value[key]; else draft.value[key] = Number(raw); }
async function save(restoreKey?: keyof AiBudgetOverrides) {
  if (staleAssignment.value) return;
  const settings = props.ai.settings; if (!settings || props.ai.savingConfig || layer.value !== "application" && !settings.models.some(m => m.id === modelId.value)) return;
  const original = clone(currentBudget());
  const submitted = restoreKey ? savedBudget() : clone(original);
  const budgets = submitted.budgets;
  if (restoreKey) {
    if (updatesBinding.value) return;
    delete budgets[restoreKey];
  }
  budgetSaving.value = true;
  try {
    let success = false;
    if (layer.value === "application") success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, application: { ...settings.application, purposeDefaults: { ...settings.application.purposeDefaults, [purpose.value]: budgets } } });
    else if (featureLayer.value) {
      if (layer.value === "projectFeature" && !scopedProject.value) return;
      const routes = copyRoutes(settings);
      const scope = editScope(routes, scopedProject.value);
      scope.budgets ??= {};
      if (Object.keys(budgets).length) scope.budgets[feature.value] = budgets;
      else delete scope.budgets[feature.value];
      if (!Object.keys(scope.budgets).length) delete scope.budgets;
      success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision,
        application: { ...settings.application, routing: routes } });
    } else if (layer.value === "project") {
      const projectKey = props.projectKey;
      if (!projectKey || projectModel.value !== modelId.value) return;
      const projectOverrides = settings.projectOverrides.filter(row => row !== project.value);
      if (project.value?.modelProfileId || Object.keys(budgets).length) projectOverrides.push({ ...project.value, projectKey, purpose: purpose.value, budgets });
      success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, projectOverrides });
    } else if (layer.value === "binding") {
      const binding = { purpose: purpose.value, modelProfileId: modelId.value, budgets };
      const bindings = settings.bindings.some(b => b.purpose === purpose.value) ? settings.bindings.map(b => b.purpose === purpose.value ? binding : b) : [...settings.bindings, binding];
      const routes = copyRoutes(settings);
      if (updatesBinding.value) {
        routes.device.assignments[purpose.value] = modelId.value;
        if (routes.retained) delete routes.retained[purpose.value];
      }
      success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, bindings,
        ...(updatesBinding.value ? {application: { ...settings.application, routing: routes }} : {}) });
    } else {
      const models = settings.models.map(m => m.id !== modelId.value ? m : layer.value === "model" ? { ...m, budgets } : { ...m, purposeBudgets: { ...m.purposeBudgets, [purpose.value]: budgets } });
      success = await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, models });
    }
    if (success) {
      const saved = savedBudget();
      editingAssignment.value = assignedId.value;
      baseline.value = clone(saved);
      if (restoreKey) {
        if (draft.value[restoreKey] === original.budgets[restoreKey]) delete draft.value[restoreKey];
      } else if (sameProjectSaveValue(currentBudget(), submitted)) draft.value = clone(saved.budgets);
    }
  } finally { budgetSaving.value = false; }
}
const range = (key: keyof AiBudgetOverrides) => {
  const field = AiBudgetOverridesSchema.shape[key].unwrap();
  return field.maxValue === Number.MAX_SAFE_INTEGER || field.maxValue == null
    ? "≥ " + field.minValue : field.minValue + " – " + field.maxValue;
};
function restore(key: keyof AiBudgetOverrides) {
  if (props.ai.savingConfig || updatesBinding.value || staleAssignment.value) return;
  if (savedBudget().budgets[key] === undefined) delete draft.value[key];
  else void save(key);
}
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
  <div class="ai-budget-pages">
  <section v-show="!protectionOnly" class="ai-section ai-budget-section" aria-labelledby="ai-budgets-title">
    <div class="ai-section-head">
      <h3 id="ai-budgets-title" tabindex="-1">{{ t('aiSettings.budgets') }}</h3>
      <span class="ai-head-spacer"></span>
      <span v-if="budgetDirty" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
    </div>
    <div class="ai-card ai-budget-card">
      <div class="ai-grid ai-filters">
        <label>{{ t('ai.model') }}<select :value="modelId" data-testid="budget-model" :disabled="layer === 'project' || featureLayer" @change="choose('model', $event)"><option v-for="model in ai.settings?.models" :key="model.id" :value="model.id">{{ modelLabel(ai.settings!, model) }}</option></select></label>
        <label>{{ t('aiSettings.purpose') }}<select :value="featureLayer ? feature : purpose" data-testid="budget-purpose" @change="choose('purpose', $event)">
          <template v-if="featureLayer"><option v-for="value in aiUses" :key="value" :value="value">{{ usageLabel(value,en) }}</option></template>
          <template v-else><option v-for="value in AiPurposeSchema.options" :key="value" :value="value">{{ t(`aiSettings.purposes.${value}`) }}</option></template></select></label>
        <label>{{ t('aiSettings.layer') }}<select :value="layer" data-testid="budget-layer" @change="choose('layer', $event)"><option value="feature">{{ en ? "App feature" : "应用用途" }}</option>
          <option v-if="projectKey" value="projectFeature">{{ en ? "Project feature" : "当前项目用途" }}</option>
          <option v-if="projectKey" value="project">{{ t("aiLibrary.project") }}</option><option v-for="value in ['model', 'modelPurpose', 'application', 'binding']" :key="value" :value="value">{{ t(`aiSettings.${value}`) }}</option></select></label>
      </div>
      <small v-if="resolved" class="ai-muted">{{ t("aiLibrary.request") }} {{ resolved.budgets.maxOutputTokens.toLocaleString() }} Token · {{ t("aiLibrary.total") }} {{ resolved.budgets.totalOutputTokens.toLocaleString() }} Token · {{ t("aiLibrary.accounting") }}</small>
      <p v-if="staleAssignment" class="ai-note is-warn" role="alert">{{ t('aiSetup.staleAssignment') }}</p>
      <p v-else-if="updatesBinding && modelId" class="ai-note is-warn">{{ t("aiSetup.reassign", { purpose: t("aiSettings.purposes." + purpose) }) }}</p>
      <div class="ai-table-wrap">
        <table>
          <thead><tr><th>{{ t('aiSettings.name') }}</th><th>{{ t('aiSetup.override') }}</th><th>{{ t('aiSettings.effective') }}</th><th>{{ t('aiSettings.source') }}</th><th class="ai-col-action">{{ t('aiSettings.action') }}</th></tr></thead>
          <tbody>
            <tr v-for="key in fields" :key="key" :class="{ 'is-overridden': isOverridden(key) }">
              <td>
                <span class="ai-strong">{{ t(`aiSettings.fields.${key}`) }}</span>
                <span class="ai-sub"> ({{ unit(key) }})</span>
                <small v-if="key === 'maxInputTokens' && (draft.maxInputTokens !== undefined || resolved?.budgets.maxInputTokens !== undefined)" class="ai-range" data-testid="budget-input-reserve">{{ t('aiSettings.inputReserve') }}</small>
              </td>
              <td><input :value="draft[key]" type="number" :min="AiBudgetOverridesSchema.shape[key].unwrap().minValue ?? undefined" :max="AiBudgetOverridesSchema.shape[key].unwrap().maxValue ?? undefined" :title="range(key) + ' ' + unit(key)" :placeholder="t('aiSettings.inherit')" :aria-label="t(`aiSettings.fields.${key}`)" :data-testid="`budget-${key}`" @input="change($event, key)"><small class="ai-range">{{ range(key) }}</small></td>
              <td class="ai-col-num ai-mono" :data-testid="`effective-${key}`">{{ resolved?.budgets[key] ?? t('aiSettings.unknown') }} {{ unit(key) }}</td>
              <td>
                <span class="ai-capsule" :class="isLimited(key) ? 'is-warn' : 'is-muted'">{{ sourceLabel(key) }}</span>
                <span v-if="isLimited(key)" class="ai-capsule is-warn">{{ t('aiSettings.limited') }}</span>
              </td>
              <td class="ai-col-action"><button type="button" class="ai-btn-ghost ai-row-action" :data-testid="`inherit-${key}`" :disabled="ai.savingConfig || updatesBinding || (!isOverridden(key) && savedBudget().budgets[key] === undefined)" @click="restore(key)"><UndoOutlined />{{ t('aiSettings.restore') }}</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-for="warning in resolved?.warnings" :key="warning" role="note" class="ai-note is-warn"><WarningOutlined />{{ t('aiSettings.requestCostWarning') }}</p>
      <div class="ai-btn-row ai-submit">
        <p v-if="!modelId && layer !== 'application'" role="alert">{{ t('aiReview.selectModel') }}</p>
        <span class="ai-head-spacer"></span>
        <button type="button" data-testid="budget-cancel" :disabled="ai.savingConfig" @click="discardBudget">{{ t('common.cancel') }}</button>
        <button type="button" class="ai-btn-primary" data-testid="budget-save" :disabled="staleAssignment || ai.savingConfig || (!modelId && layer !== 'application')" @click="save()">{{ t('aiSettings.saveBudgets') }}</button>
      </div>
    </div>
  </section>
  <section v-show="protectionOnly" class="ai-section ai-protection" aria-labelledby="ai-protection-title">
    <div class="ai-section-head">
      <h3 id="ai-protection-title" tabindex="-1">{{ t('aiSettings.protection') }}</h3>
      <span v-if="protectionDirty" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
    </div>
    <div v-for="group in protections" :key="group.title" class="ai-card">
      <h4>{{ t('aiSetup.' + group.title) }}</h4>
      <div class="ai-grid">
        <label v-for="key in group.keys" :key="key">{{ t('aiSettings.fields.' + key) }} ({{ unit(key) }})
          <input v-model.number="protection[key]" type="number" :min="AiApplicationProtectionSchema.shape[key].minValue ?? undefined" :max="AiApplicationProtectionSchema.shape[key].maxValue ?? undefined" :data-testid="'protection-' + key">
        </label>
      </div>
    </div>
    <div class="ai-btn-row ai-submit">
      <span class="ai-head-spacer"></span>
      <button type="button" data-testid="protection-cancel" :disabled="ai.savingConfig" @click="discardProtection">{{ t('common.cancel') }}</button>
      <button type="button" class="ai-btn-primary" data-testid="protection-save" :disabled="ai.savingConfig" @click="saveProtection">{{ t('aiSettings.saveProtection') }}</button>
    </div>
  </section>
  </div>
</template>
