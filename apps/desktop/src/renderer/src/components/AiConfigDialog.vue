<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { CheckCircleOutlined, ExclamationCircleOutlined, InfoCircleOutlined, LoadingOutlined, ReloadOutlined, ApiOutlined, ExperimentOutlined, PartitionOutlined, SlidersOutlined, SafetyOutlined, ToolOutlined } from "@ant-design/icons-vue";
import type { AiPurpose } from "@apitern/core";
import { hasCredential } from "../ai/settings.js";
import type { AiStore } from "../stores/ai.js";
import AiConnections from "./ai/AiConnections.vue";
import AiModels from "./ai/AiModels.vue";
import AiBudgets from "./ai/AiBudgets.vue";
import AiBindings from "./ai/AiBindings.vue";
import AiMaintenance from "./ai/AiMaintenance.vue";
import '../styles/ai-presentation.css';
import '../styles/ai-settings.css';
const props = defineProps<{ ai: AiStore; forSuggestion?: boolean }>();
const { t, te } = useI18n();
const formEpoch = ref(0);
const connectionsForm = ref<InstanceType<typeof AiConnections>>();
const modelsForm = ref<InstanceType<typeof AiModels>>();
const bindingsForm = ref<InstanceType<typeof AiBindings>>();
const budgetsForm = ref<InstanceType<typeof AiBudgets>>();
const maintenance = ref<InstanceType<typeof AiMaintenance>>();
const fromProviders = ref(false);
function removeProvider(id: string) {
  jumpTo("maintenance");
  fromProviders.value = true;
  maintenance.value?.reviewProvider(id);
}
function returnToProviders() {
  if (!fromProviders.value) return;
  jumpTo("connections");
  void nextTick(() => connectionsForm.value?.list());
}
function afterMaintenance() {
  formEpoch.value++;
  returnToProviders();
}
const forms = () => [connectionsForm.value, modelsForm.value, bindingsForm.value, budgetsForm.value];
const icons = { connections: ApiOutlined, models: ExperimentOutlined, bindings: PartitionOutlined, budgets: SlidersOutlined, protection: SafetyOutlined, maintenance: ToolOutlined };
const sections = Object.keys(icons) as (keyof typeof icons)[];
type Section = keyof typeof icons;
const active = ref<Section>("connections");
function dirty(section: Section) {
  switch (section) {
    case "connections": return connectionsForm.value?.hasDraft();
    case "models": return modelsForm.value?.hasDraft();
    case "bindings": return bindingsForm.value?.hasDraft();
    case "budgets": return budgetsForm.value?.budgetDirty;
    case "protection": return budgetsForm.value?.protectionDirty;
    default: return false;
  }
}
const busy = computed(() => Boolean(props.ai.activeOperationId || props.ai.businessOperationId));
function canLeave() { return !props.ai.savingConfig && !props.ai.configLoading && (!forms().some(form => form?.hasDraft()) || window.confirm(t('aiDraft.confirmDiscard'))); }
function close() { if (!canLeave()) return; props.ai.configDialogOpen = false; }
const settingsBody = ref<HTMLElement | null>(null);
function jumpTo(section: Section) {
  if (active.value !== section) {
    fromProviders.value = false;
    props.ai.savedNotice = false;
    if (settingsReady.value && !props.ai.configLoading) {
      props.ai.settingsIssue = null;
      props.ai.error = null;
    }
    if (active.value === 'models') {
      void props.ai.cancelAuxiliary();
      props.ai.testResult = null;
      props.ai.discovery = null;
    }
  }
  active.value = section;
  void nextTick(() => {
    const heading = settingsBody.value?.querySelector<HTMLElement>(`#ai-${section}-title`);
    heading?.scrollIntoView?.({ block: 'start' });
    heading?.focus({ preventScroll: true });
  });
}
function showConnection(id?: string) {
  if (!id || connectionsForm.value?.open(id)) jumpTo("connections");
}
function showModels(connectionId?: string, modelId?: string) {
  if (!props.ai.settings?.connections.length) return jumpTo("connections");
  if (modelsForm.value?.open(connectionId, modelId)) jumpTo("models");
}
function showBudget(id: string, purpose?: AiPurpose) {
  if (budgetsForm.value?.open(id, purpose)) jumpTo("budgets");
}
function startSection() {
  const settings = props.ai.settings;
  if (!settings?.connections.length) return "connections";
  if (!settings.models.length) return hasCredential(settings.connections[0]!) ? "models" : "connections";
  return "bindings";
}
async function migrate() {
  if (!canLeave()) return;
  if (await props.ai.writeSettings({ operation: 'migrate-legacy' })) {
    active.value = startSection();
    formEpoch.value++;
  }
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
  active.value = startSection();
  ai.discovery = null;
  ai.testResult = null;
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
  fromProviders.value = false;
  if (open) {
    ai.savedNotice = false;
    ai.testResult = null;
    void refreshSettings();
  } else void ai.cancelAuxiliary();
}, { immediate: true });
</script>
<template>
  <a-modal v-if="ai.configDialogOpen" :open="true" :z-index="1250" :width="1000" centered
    class="ai-settings-dialog" :footer="null" :body-style="{ padding: '0' }" @cancel="close">
    <template #title>
      <span class="ai-dialog-title">{{ t('aiSettings.title') }}</span>
    </template>
    <div data-testid="ai-config-body">
    <div ref="settingsBody" class="ai-settings" @input="ai.savedNotice = false">
      <nav v-if="settingsReady && ai.settings" class="ai-section-nav" :aria-label="t('aiUi.settingsSections')">
        <template v-for="(section, index) in sections" :key="section">
          <div v-if="index === 0 || index === 3" class="ai-nav-caption">{{ t(index === 0 ? 'aiSetup.setup' : 'aiSetup.advanced') }}</div>
          <button type="button" :data-testid="`ai-jump-${section}`" :aria-controls="`ai-${section}-title`"
            :aria-current="active === section ? 'page' : undefined" :disabled="ai.configLoading || ai.savingConfig" @click="jumpTo(section)">
            <component :is="icons[section]" aria-hidden="true" />
            <span>{{ t('aiSetup.nav.' + section) }}</span>
            <span v-if="dirty(section)" class="ai-nav-dirty" :title="t('ai.unsavedDraft')" :aria-label="t('ai.unsavedDraft')">●</span>
            <small v-else-if="index < 3">{{ section === 'bindings' ? ai.settings.bindings.length + '/3' : ai.settings[section === 'connections' ? 'connections' : 'models'].length }}</small>
          </button>
        </template>
        <span class="ai-head-spacer"></span>
        <small class="ai-owner">{{ t("aiSettings.owner") }}</small>
      </nav>
      <div class="ai-main-panel">
        <div class="ai-status-stack">
          <p v-if="forSuggestion" role="status" data-testid="ai-settings-for-suggestion" class="ai-note is-info"><InfoCircleOutlined />{{ t("aiReview.configure", { purpose: t('aiSettings.purposes.' + ai.businessPurpose) }) }}</p>
          <p v-if="ai.migrationStatus" role="status" class="ai-note is-info"><InfoCircleOutlined />{{ te(`aiSettings.migration.${ai.migrationStatus}`) ? t(`aiSettings.migration.${ai.migrationStatus}`) : ai.migrationStatus }}</p>
          <p v-if="ai.configLoading" role="status" class="ai-note"><LoadingOutlined />{{ t('aiSettings.loading') }}</p>
          <div v-if="issue" class="ai-alert is-fail"><ExclamationCircleOutlined /><p role="alert" data-testid="ai-save-error">{{ issue }}</p></div>
          <p v-else-if="ai.savedNotice && !ai.testing && !ai.testResult && !ai.discovery" role="status" data-testid="ai-saved" class="ai-note is-pass"><CheckCircleOutlined />{{ t('ai.saved') }}</p>
          <p v-if="ai.businessOperationId" role="status" class="ai-note">{{ t('aiMaintenance.busy') }}</p>
          <div v-if="ai.activeOperationId" class="ai-btn-row ai-operation">
            <span role="status"><LoadingOutlined /> {{ t(ai.testing ? 'ai.testing' : 'aiMaintenance.busy') }}</span>
            <button type="button" data-testid="ai-operation-cancel" @click="ai.cancelAuxiliary()">{{ t('aiSettings.cancel') }}</button>
          </div>
        </div>
        <fieldset v-if="settingsReady && ai.settings" :key="formEpoch" :disabled="ai.configLoading || ai.savingConfig || busy" class="ai-config-sections">
          <AiConnections v-show="active === 'connections'" ref="connectionsForm" :ai="ai" @models="showModels" @remove="removeProvider" />
          <AiModels v-show="active === 'models'" ref="modelsForm" :ai="ai" :pending-connection="connectionsForm?.blockedId" :suggested-purpose="forSuggestion ? ai.businessPurpose : undefined"
            @connection="showConnection" @bindings="jumpTo('bindings')" @budget="showBudget" />
          <AiBindings v-show="active === 'bindings'" ref="bindingsForm" :ai="ai" :suggested-purpose="forSuggestion ? ai.businessPurpose : undefined"
            @model="id => showModels(undefined, id)" @connection="showConnection" @budget="showBudget" />
          <AiBudgets v-show="active === 'budgets' || active === 'protection'" ref="budgetsForm" :ai="ai"
            :protection-only="active === 'protection'" :case-binding="forSuggestion && !!ai.settings.models.length" />
          <AiMaintenance ref="maintenance" v-show="active === 'maintenance'" :active="active === 'maintenance'" :ai="ai" :can-leave="canLeave" @changed="afterMaintenance" @back="returnToProviders" @manage="fromProviders = false" />
        </fieldset>
      </div>
    </div>
      <div class="ai-dialog-footer">
        <a-button data-testid="ai-settings-reload" :disabled="ai.configLoading || ai.savingConfig || busy" @click="reload"><ReloadOutlined />{{ t('aiSettings.reload') }}</a-button>
        <a-button v-if="settingsReady && ai.settings?.legacyAvailable" data-testid="ai-legacy-migrate" :disabled="ai.savingConfig || ai.configLoading || busy" @click="migrate">{{ t('aiSettings.migrate') }}</a-button>
        <span class="ai-head-spacer"></span>
        <a-button data-testid="ai-config-close" :disabled="ai.savingConfig || ai.configLoading" @click="close">{{ t(forSuggestion ? 'aiSettings.back' : 'common.close') }}</a-button>
      </div>
    </div>
  </a-modal>
</template>
