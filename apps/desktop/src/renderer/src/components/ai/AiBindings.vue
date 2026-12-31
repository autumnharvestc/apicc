<script setup lang="ts">
import { reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AiPurposeSchema } from "@apitern/core/schema";
import type { AiPurpose } from "@apitern/core";
import type { AiSourceRef } from "../../../../shared/ai/contract.js";
import type { AiStore } from "../../stores/ai.js";

import { hasCredential, modelLabel } from "../../ai/settings.js";
const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiPurpose; modelOrigin?: string; projectSource?: AiSourceRef; projectName?: string; projectKey?: string }>();
const emit = defineEmits<{ model: [id?: string]; unbind: [purpose: AiPurpose]; back: []; connection: [id: string]; budget: [id: string, purpose: AiPurpose] }>();
const connection = (purpose: AiPurpose) => {
  const model = props.ai.settings?.models.find(item => item.id === selected[purpose]);
  return props.ai.settings?.connections.find(item => item.id === model?.connectionId);
};
function missingKey(purpose: AiPurpose) {
  const c = connection(purpose);
  return !!c && !hasCredential(c);
}
const { t } = useI18n();
const selected = reactive<Partial<Record<AiPurpose, string>>>({});
const changed = reactive(new Set<AiPurpose>());
const purposes = AiPurposeSchema.options;
const bound = (purpose: AiPurpose) => props.ai.settings?.bindings.find(row => row.purpose === purpose);
function reset(purpose: AiPurpose) {
  const models = props.ai.settings!.models;
  selected[purpose] = bound(purpose)?.modelProfileId ?? (models.length === 1 ? models[0]!.id : "");
  changed.delete(purpose);
}
function choose(purpose: AiPurpose, value: string) {
  selected[purpose] = value;
  if (selected[purpose] === bound(purpose)?.modelProfileId) changed.delete(purpose);
  else changed.add(purpose);
}
watch(() => props.ai.settings, settings => {
  for (const purpose of purposes) {
    if (settings && (!changed.has(purpose) || !settings.models.some(item => item.id === selected[purpose])
      || selected[purpose] === bound(purpose)?.modelProfileId)) reset(purpose);
  }
}, { immediate: true });
async function save(purpose: AiPurpose) {
  const settings = props.ai.settings, modelProfileId = selected[purpose];
  if (!settings || !modelProfileId) return;
  const bindings = settings.bindings.filter(row => row.purpose !== purpose);
  bindings.push({ purpose, modelProfileId, budgets: bound(purpose)?.budgets ?? {} });
  if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, bindings }) && selected[purpose] === modelProfileId) {
    reset(purpose);
    if (props.modelOrigin) emit("back");
  }
}
const projectDraft = reactive<Partial<Record<AiPurpose, string>>>({});
const projectRow = (purpose: AiPurpose) => props.ai.settings?.projectOverrides.find(o => o.projectKey === props.projectKey && o.purpose === purpose);
const projectValue = (purpose: AiPurpose) => projectDraft[purpose] ?? projectRow(purpose)?.modelProfileId ?? "";
const projectDirty = (purpose: AiPurpose) => projectValue(purpose) !== (projectRow(purpose)?.modelProfileId ?? "");
const modelLabelFor = (id?: string) => {
  const model = props.ai.settings?.models.find(m => m.id === id);
  return model ? modelLabel(props.ai.settings!, model) : t("aiReview.unbound");
};
watch(() => props.projectKey, () => { for (const purpose of purposes) delete projectDraft[purpose]; });
async function saveProject(purpose: AiPurpose) {
  const settings = props.ai.settings, projectKey = props.projectKey, modelProfileId = projectValue(purpose);
  if (!settings || !projectKey || !projectDirty(purpose)) return;
  const row = projectRow(purpose), budgets = row?.budgets ?? {};
  const projectOverrides = settings.projectOverrides.filter(item => item !== row);
  if (modelProfileId || Object.keys(budgets).length) projectOverrides.push({ projectKey, purpose, ...(modelProfileId ? { modelProfileId } : {}), budgets });
  if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, projectOverrides }) &&
    props.projectKey === projectKey && projectValue(purpose) === modelProfileId) delete projectDraft[purpose];
}
async function saveDrafts() {
  for (const purpose of purposes) {
    if (changed.has(purpose)) await save(purpose);
    if (changed.has(purpose)) return;
    if (projectDirty(purpose)) await saveProject(purpose);
    if (projectDirty(purpose)) return;
  }
}
const hasDraft = () => !!changed.size || purposes.some(projectDirty);
function discard() { for (const p of purposes) { reset(p); delete projectDraft[p]; } }
defineExpose({ hasDraft, discard, saveDrafts });
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-bindings-title">
    <div class="ai-section-head">
      <button v-if="modelOrigin" type="button" class="ai-btn-ghost" data-testid="ai-bindings-return" @click="emit('back')">{{ t('aiLibrary.returnModels') }}</button>
      <h3 id="ai-bindings-title" tabindex="-1">{{ t('aiSetup.nav.bindings') }}</h3>
      <span class="ai-head-spacer"></span>
      <button type="button" class="ai-btn-accent" data-testid="ai-bindings-models" @click="emit('model')">{{ t(ai.settings?.connections.length ? 'aiSetup.nav.models' : 'aiSetup.nav.connections') }}</button>
    </div>
    <div v-if="!ai.settings?.models.length" class="ai-blank">
      <p>{{ t(ai.settings?.connections.length ? 'aiSetup.needModel' : 'aiSetup.needConnection') }}</p>
      <button type="button" class="ai-btn-primary" @click="emit('model')">{{ t(ai.settings?.connections.length ? 'aiSettings.newModel' : 'aiSettings.newConnection') }}</button>
    </div>
    <template v-else>
      <p v-if="modelOrigin" class="ai-note is-info">{{ t('aiLibrary.assign') }} · {{ modelLabelFor(modelOrigin) }}</p>
      <p v-if="projectSource?.kind === 'online'" class="ai-note">{{ t('aiLibrary.policy') }}</p>
      <p v-if="projectSource && !projectKey" class="ai-note is-warn">{{ t('aiLibrary.projectUnavailable') }}</p>
      <div v-for="purpose in purposes" :key="purpose" class="ai-card ai-binding" :class="{ 'is-target': purpose === suggestedPurpose }">
        <div class="ai-card-head">
          <h4>{{ t('aiSettings.purposes.' + purpose) }}</h4>
          <span v-if="changed.has(purpose)" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
          <span v-else-if="!bound(purpose)" class="ai-capsule is-muted">{{ t('aiReview.unbound') }}</span>
          <span v-else-if="!missingKey(purpose)" class="ai-capsule is-pass">{{ t('aiReview.bound') }}</span>
          <span v-if="missingKey(purpose)" class="ai-capsule is-warn">{{ t('aiSettings.credential.' + connection(purpose)?.credentialState) }}</span>
          <small v-else-if="connection(purpose)?.auth.kind !== 'none' && connection(purpose)" class="ai-muted">{{ t('aiSettings.credential.' + connection(purpose)?.credentialState) }}</small>
          <span class="ai-head-spacer"></span>
          <button v-if="missingKey(purpose)" type="button" class="ai-btn-ghost" :data-testid="'ai-key-' + purpose" @click="emit('connection', connection(purpose)!.id)">{{ t('aiSetup.editConnection') }}</button>
          <button v-if="selected[purpose]" type="button" class="ai-btn-ghost" :data-testid="'ai-go-model-' + purpose" @click="emit('model', selected[purpose])">{{ t('aiSetup.viewModel') }}</button>
          <button v-if="bound(purpose) && !changed.has(purpose)" type="button" class="ai-btn-ghost" :data-testid="'ai-budget-' + purpose" @click="emit('budget', bound(purpose)!.modelProfileId, purpose)">{{ t('aiSetup.nav.budgets') }}</button>
        </div>
        <div class="ai-inline">
          <select :aria-label="t('aiSettings.purposes.' + purpose)" :value="selected[purpose]" :data-testid="'ai-binding-' + purpose" :disabled="ai.savingConfig" @change="choose(purpose, ($event.target as HTMLSelectElement).value)">
            <option disabled value="">{{ t('aiReview.selectModel') }}</option>
            <option v-for="model in ai.settings.models" :key="model.id" :value="model.id">{{ modelLabel(ai.settings, model) }}</option>
          </select>
          <button v-if="modelOrigin && selected[purpose] !== modelOrigin" type="button" :data-testid="'ai-assign-' + purpose" @click="choose(purpose, modelOrigin)">{{ t('aiLibrary.assign') }}</button>
          <button v-if="bound(purpose) && !changed.has(purpose)" type="button" class="ai-btn-ghost" :data-testid="'ai-unbind-' + purpose" @click="emit('unbind', purpose)">{{ t("aiMaintenance.unbound") }}</button>
          <button v-if="changed.has(purpose)" type="button" @click="reset(purpose); if (modelOrigin) emit('back')">{{ t("common.cancel") }}</button>
          <button type="button" :aria-label="t('aiReview.savePurpose', { purpose: t('aiSettings.purposes.' + purpose) })"
            :class="{ 'ai-btn-primary': changed.has(purpose) || !bound(purpose) && selected[purpose] }"
            :data-testid="'ai-bind-' + purpose" :disabled="ai.savingConfig || !selected[purpose] || selected[purpose] === bound(purpose)?.modelProfileId"
            @click="save(purpose)">{{ t("aiSettings.saveModel") }}</button>
        </div>
        <div v-if="projectKey" class="ai-project-binding">
          <label>{{ t("aiLibrary.project") }} · {{ t("aiLibrary.projectScope", { name: projectName }) }}
            <select :value="projectValue(purpose)" :data-testid="'ai-project-' + purpose" @change="projectDraft[purpose] = ($event.target as HTMLSelectElement).value">
              <option value="">{{ t("aiLibrary.inheritProject") }}</option>
              <option v-for="model in ai.settings.models" :key="model.id" :value="model.id">{{ modelLabel(ai.settings, model) }}</option>
            </select>
          </label>
          <span v-if="projectDirty(purpose)" class="ai-btn-row">
            <button type="button" @click="delete projectDraft[purpose]">{{ t("common.cancel") }}</button>
            <button type="button" class="ai-btn-primary" :aria-label="t('aiLibrary.project') + ' · ' + t('aiSettings.purposes.' + purpose)" :data-testid="'ai-project-save-' + purpose" @click="saveProject(purpose)">{{ t("aiSettings.saveModel") }}</button>
          </span>
          <small>{{ t('aiLibrary.projectSource') }} · {{ t(projectRow(purpose)?.modelProfileId ? 'aiLibrary.project' : 'aiLibrary.device') }} · {{ modelLabelFor(projectRow(purpose)?.modelProfileId ?? bound(purpose)?.modelProfileId) }}</small>
        </div>
      </div>
    </template>
  </section>
</template>
