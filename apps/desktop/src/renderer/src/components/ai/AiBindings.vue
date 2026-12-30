<script setup lang="ts">
import { reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AiPurposeSchema } from "@apitern/core/schema";
import type { AiPurpose } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";

const props = defineProps<{ ai: AiStore }>();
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
  if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, bindings })) reset(purpose);
}
defineExpose({ hasDraft: () => !!changed.size, discard: () => purposes.forEach(reset) });
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-bindings-title">
    <h3 id="ai-bindings-title" tabindex="-1">{{ t("aiReview.bindings") }}</h3>
    <div class="ai-card">
      <div v-for="purpose in purposes" :key="purpose" class="ai-btn-row">
        <label>{{ t("aiSettings.purposes." + purpose) }}
          <select :value="selected[purpose]" :data-testid="'ai-binding-' + purpose" :disabled="ai.savingConfig" @change="choose(purpose, $event)">
            <option disabled value="">{{ t("aiReview.selectModel") }}</option>
            <option v-for="model in ai.settings?.models" :key="model.id" :value="model.id">
              {{ model.modelId }} · {{ ai.settings?.connections.find(c => c.id === model.connectionId)?.name }}
            </option>
          </select>
        </label>
        <button type="button" :aria-label="t('aiReview.savePurpose', { purpose: t('aiSettings.purposes.' + purpose) })"
          :data-testid="'ai-bind-' + purpose" :disabled="ai.savingConfig || !selected[purpose] || selected[purpose] === bound(purpose)?.modelProfileId"
          @click="save(purpose)">{{ t("aiSettings.saveModel") }}</button>
        <span v-if="!bound(purpose)" class="ai-hint">{{ t("aiReview.unbound") }}</span>
        <button type="button" v-else-if="changed.has(purpose)" @click="reset(purpose)">{{ t("common.cancel") }}</button>
        <span v-else class="ai-capsule is-pass">{{ t("aiReview.bound") }}</span>
      </div>
    </div>
  </section>
</template>
