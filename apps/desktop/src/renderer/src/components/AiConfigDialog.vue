<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { CheckCircleOutlined, ExclamationCircleOutlined, InfoCircleOutlined, LoadingOutlined, ReloadOutlined, WarningOutlined } from "@ant-design/icons-vue";
import type { AiStore } from "../stores/ai.js";
import AiConnections from "./ai/AiConnections.vue";
import AiModels from "./ai/AiModels.vue";
import AiBudgets from "./ai/AiBudgets.vue";
import AiBindings from "./ai/AiBindings.vue";
import AiMaintenance from "./ai/AiMaintenance.vue";
import '../styles/ai-presentation.css';
const props = defineProps<{ ai: AiStore; forSuggestion?: boolean }>();
const { t, te } = useI18n();
const formEpoch = ref(0);
type ConfigForm = { hasDraft: () => boolean; discard: () => void };
const connectionsForm = ref<ConfigForm | null>(null), modelsForm = ref<ConfigForm | null>(null), budgetsForm = ref<ConfigForm | null>(null);
const bindingsForm = ref<ConfigForm | null>(null);
const forms = () => [connectionsForm.value, modelsForm.value, bindingsForm.value, budgetsForm.value];
const sections = ["connections", "credential", "models", "probe", "bindings", "budgets", "maintenance"] as const;
const busy = computed(() => Boolean(props.ai.activeOperationId || props.ai.businessOperationId));
function canLeave() { return !props.ai.savingConfig && !props.ai.configLoading && (!forms().some(form => form?.hasDraft()) || window.confirm(t('aiDraft.confirmDiscard'))); }
function close() { if (!canLeave()) return; props.ai.configDialogOpen = false; }
const settingsBody = ref<HTMLElement | null>(null);
function jumpTo(section: typeof sections[number]) {
  const heading = settingsBody.value?.querySelector<HTMLElement>(`#ai-${section}-title`);
  heading?.scrollIntoView?.({ block: 'start' });
  heading?.focus({ preventScroll: true });
}
const settingsReady = ref(false);
let refreshGeneration = 0;
async function refreshSettings() {
  const ai = props.ai, generation = ++refreshGeneration;
  const previous = ai.settings;
  await ai.init();
  if (generation !== refreshGeneration || ai !== props.ai || !ai.configDialogOpen) return;
  // A failed settings read leaves the old snapshot in the store. A catalog
  // error after a successful read still allows manual connection editing.
  settingsReady.value = !ai.settingsIssue || ai.settings !== previous;
  formEpoch.value++;
}
function reload() { if (canLeave()) void refreshSettings(); }
const issue = computed(() => {
  const value = props.ai.settingsIssue;
  if (!value) return props.ai.error;
  const reason = te(`aiSettings.errorCodes.${value.code}`) ? t(`aiSettings.errorCodes.${value.code}`) : `${t('aiSettings.invalid')} (${value.code})`;
  const field = value.field === "baseUrl" ? t('ai.baseUrl') : !value.field ? "" : te(`aiSettings.fields.${value.field}`) ? t(`aiSettings.fields.${value.field}`) : te(`aiSettings.${value.field}`) ? t(`aiSettings.${value.field}`) : value.field;
  const unit = value.field?.endsWith('Tokens') ? 'Token' : value.field?.endsWith('Bytes') ? t('aiSettings.units.bytes') : value.field?.endsWith('Ms') ? t('aiSettings.units.ms') : '';
  const allowed = value.allowed === undefined ? '' : typeof value.allowed === 'number' || /^[\d≤≥–. -]+$/.test(value.allowed) ? `${value.allowed} ${unit}` : '';
  return [reason, field, value.file, value.source ? `${t('aiSettings.source')}: ${t(`aiSettings.sourceLabels.${value.source}`)}` : "", allowed].filter(Boolean).join(' · ');
});
watch([() => props.ai, () => props.ai.configDialogOpen], ([ai, open]) => {
  settingsReady.value = false;
  if (open) {
    ai.savedNotice = false;
    ai.testResult = null;
    void refreshSettings();
  } else void ai.cancelAuxiliary();
}, { immediate: true });
watch(() => [props.ai.configDialogOpen, props.forSuggestion, settingsReady.value && !!props.ai.settings] as const, ([open, suggestion, ready]) => {
  if (open && suggestion && ready) jumpTo(!props.ai.settings?.connections.length ? "connections" : props.ai.settings.models.length ? "bindings" : "models");
}, { flush: "post" });
</script>
<template>
  <a-modal v-if="ai.configDialogOpen" :open="true" :z-index="1250" :title="t('aiSettings.title')" :width="1000" centered @cancel="close">
    <div ref="settingsBody" class="ai-settings" data-testid="ai-config-body">
      <div class="ai-intro"><strong>{{ t('aiSettings.owner') }}</strong><p>{{ t('aiSettings.offline') }}</p></div>
      <div class="ai-toolbar">
        <nav v-if="settingsReady && ai.settings" class="ai-section-nav" :aria-label="t('aiUi.settingsSections')">
          <button v-for="(section,index) in sections" :key="section" :data-testid="`ai-jump-${section}`" :aria-controls="`ai-${section}-title`" @click="jumpTo(section)">
            {{ index < 5 ? (index + 1) + ' · ' : '' }}{{ t(section === 'credential' ? 'aiSettings.groups.credential' : section === 'bindings' || section === 'budgets' ? 'aiReview.' + section : 'aiSettings.' + section) }}
          </button>
        </nav>
        <span class="ai-head-spacer"></span>
        <button type="button" class="ai-btn-ghost" data-testid="ai-settings-reload" :disabled="ai.configLoading || ai.savingConfig" @click="reload"><ReloadOutlined />{{ t('aiSettings.reload') }}</button>
        <button v-if="settingsReady && ai.settings?.legacyAvailable" type="button" data-testid="ai-legacy-migrate" :disabled="ai.savingConfig || ai.configLoading" @click="ai.writeSettings({ operation: 'migrate-legacy' })">{{ t('aiSettings.migrate') }}</button>
      </div>
      <div class="ai-status-stack">
        <p v-if="forSuggestion" role="status" data-testid="ai-settings-for-suggestion" class="ai-note is-info"><InfoCircleOutlined />{{ t("aiReview.configure", { purpose: t('aiSettings.purposes.' + ai.businessPurpose) }) }}</p>
        <p v-if="ai.migrationStatus" role="status" class="ai-note is-info"><InfoCircleOutlined />{{ te(`aiSettings.migration.${ai.migrationStatus}`) ? t(`aiSettings.migration.${ai.migrationStatus}`) : ai.migrationStatus }}</p>
        <p v-if="ai.configLoading" role="status" class="ai-note"><LoadingOutlined />{{ t('aiSettings.loading') }}</p>
        <div v-if="issue" class="ai-alert is-fail"><ExclamationCircleOutlined /><p role="alert" data-testid="ai-save-error">{{ issue }}</p></div>
        <p v-if="ai.savedNotice" role="status" data-testid="ai-saved" class="ai-note is-pass"><CheckCircleOutlined />{{ t('ai.saved') }}</p>
        <p v-if="ai.testResult === 'success'" role="status" data-testid="ai-test-ok" class="ai-note is-pass"><CheckCircleOutlined />{{ t('ai.testOk') }}</p>
        <p v-if="ai.testing" role="status" class="ai-note"><LoadingOutlined />{{ t('ai.testing') }}</p>
        <div v-if="ai.activeOperationId" class="ai-btn-row"><button type="button" data-testid="ai-operation-cancel" @click="ai.cancelAuxiliary()">{{ t('aiSettings.cancel') }}</button></div>
        <p v-if="ai.discovery?.status === 'unsupported'" class="ai-note is-warn"><WarningOutlined />{{ t('aiSettings.discoveryUnsupported') }}</p>
        <div v-if="ai.discovery?.status === 'available'" class="ai-card"><h4>{{ t('aiSettings.discovered') }}</h4><ul class="ai-chip-list"><li v-for="model in ai.discovery.models" :key="model.id"><span class="ai-chip">{{ model.id }}</span></li></ul></div>
      </div>
      <p v-if="busy" role="status" class="ai-note">{{ t('aiMaintenance.busy') }}</p>
      <fieldset v-if="settingsReady && ai.settings" :key="formEpoch" :disabled="ai.configLoading || busy" class="ai-config-sections">
        <AiConnections ref="connectionsForm" :ai="ai" />
        <AiModels ref="modelsForm" :ai="ai" />
        <AiBindings ref="bindingsForm" :ai="ai" />
        <AiBudgets ref="budgetsForm" :ai="ai" :case-binding="forSuggestion && !!ai.settings.models.length" />
        <AiMaintenance :ai="ai" :can-leave="canLeave" @changed="formEpoch++" />
      </fieldset>
    </div>
    <template #footer><a-button data-testid="ai-config-close" :disabled="ai.savingConfig || ai.configLoading" @click="close">{{ t('common.close') }}</a-button></template>
  </a-modal>
</template>
