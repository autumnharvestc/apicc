<script setup lang="ts">
import { reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AiPurposeSchema } from "@apitern/core/schema";
import type { AiPurpose } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";

import { hasCredential, modelLabel } from "../../ai/settings.js";
const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiPurpose }>();
const emit = defineEmits<{ model: [id?: string]; connection: [id: string]; budget: [id: string, purpose: AiPurpose] }>();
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
function choose(purpose: AiPurpose, event: Event) {
  selected[purpose] = (event.target as HTMLSelectElement).value;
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
  if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, bindings }) && selected[purpose] === modelProfileId) reset(purpose);
}
defineExpose({ hasDraft: () => !!changed.size, discard: () => purposes.forEach(reset) });
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-bindings-title">
    <div class="ai-section-head">
      <h3 id="ai-bindings-title" tabindex="-1">{{ t('aiSetup.nav.bindings') }}</h3>
      <span class="ai-head-spacer"></span>
      <button type="button" class="ai-btn-accent" data-testid="ai-bindings-models" @click="emit('model')">{{ t(ai.settings?.connections.length ? 'aiSetup.nav.models' : 'aiSetup.nav.connections') }}</button>
    </div>
    <div v-if="!ai.settings?.models.length" class="ai-blank">
      <p>{{ t(ai.settings?.connections.length ? 'aiSetup.needModel' : 'aiSetup.needConnection') }}</p>
      <button type="button" class="ai-btn-primary" @click="emit('model')">{{ t(ai.settings?.connections.length ? 'aiSettings.newModel' : 'aiSettings.newConnection') }}</button>
    </div>
    <template v-else>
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
          <select :aria-label="t('aiSettings.purposes.' + purpose)" :value="selected[purpose]" :data-testid="'ai-binding-' + purpose" :disabled="ai.savingConfig" @change="choose(purpose, $event)">
            <option disabled value="">{{ t('aiReview.selectModel') }}</option>
            <option v-for="model in ai.settings.models" :key="model.id" :value="model.id">{{ modelLabel(ai.settings, model) }}</option>
          </select>
          <button v-if="changed.has(purpose)" type="button" @click="reset(purpose)">{{ t("common.cancel") }}</button>
          <button type="button" :aria-label="t('aiReview.savePurpose', { purpose: t('aiSettings.purposes.' + purpose) })"
            :class="{ 'ai-btn-primary': changed.has(purpose) || !bound(purpose) && selected[purpose] }"
            :data-testid="'ai-bind-' + purpose" :disabled="ai.savingConfig || !selected[purpose] || selected[purpose] === bound(purpose)?.modelProfileId"
            @click="save(purpose)">{{ t("aiSettings.saveModel") }}</button>
        </div>
      </div>
    </template>
  </section>
</template>
