<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { CheckCircleOutlined, ExclamationCircleOutlined, InfoCircleOutlined, LoadingOutlined, ReloadOutlined, ApiOutlined, ExperimentOutlined, PartitionOutlined, SlidersOutlined, SafetyOutlined } from "@ant-design/icons-vue";
import { effectiveModel, aiUses, usageLabel, type AiTask, type AiUse } from "../ai/routing.js";
import { usageOf } from "@apitern/core/ai/config";
import { settingsError } from "../ai/settingsErrors.js";
import type { AiPurpose } from "@apitern/core";
import type { AiSourceRef } from "../../../shared/ai/contract.js";
import type { AiStore } from "../stores/ai.js";
import AiConnections from "./ai/AiConnections.vue";
import AiModels from "./ai/AiModels.vue";
import AiBudgets from "./ai/AiBudgets.vue";
import AiBindings from "./ai/AiBindings.vue";
import AiMaintenance from "./ai/AiMaintenance.vue";
import '../styles/ai-presentation.css';
import '../styles/ai-settings.css';
import '../styles/ai-model-routing.css';
import '../styles/ai-model-batch.css';
const props = defineProps<{ ai: AiStore; forSuggestion?: boolean; suggestionPurpose?: AiPurpose; suggestionTask?: AiTask; embedded?: boolean; projectSource?: AiSourceRef; projectName?: string; projectContext?: string }>();
const emit = defineEmits<{ close: [] }>();
const suggestionTarget = computed(() => props.forSuggestion ? props.suggestionPurpose ?? props.ai.businessPurpose : undefined);
const projectKey = ref<string>();
let projectRequest = 0;
watch([() => props.ai, () => JSON.stringify(props.projectSource), () => props.ai.configDialogOpen], async () => {
  const generation = ++projectRequest;
  projectKey.value = undefined;
  if (!props.projectSource || !props.ai.configDialogOpen) return;
  const key = await props.ai.personalProject(props.projectSource);
  if (generation === projectRequest) projectKey.value = key;
}, { immediate: true });
const { t, te, locale } = useI18n();
const task = computed(() => props.forSuggestion ? props.suggestionTask ?? suggestionTarget.value : undefined);
const taskUse = computed(() => task.value ? usageOf(task.value) : undefined);
const missing = computed(() => {
  if (!task.value || !props.ai.settings) return false;
  const route = effectiveModel(props.ai.settings, task.value, projectKey.value);
  return !route.modelProfileId && !route.disabled;
});
const assigned = computed(() => props.ai.settings ? aiUses.filter(use => effectiveModel(props.ai.settings!, use, projectKey.value).modelProfileId).length : 0);
const formEpoch = ref(0);
const connectionsForm = ref<InstanceType<typeof AiConnections>>();
const modelsForm = ref<InstanceType<typeof AiModels>>();
const bindingsForm = ref<InstanceType<typeof AiBindings>>();
const budgetsForm = ref<InstanceType<typeof AiBudgets>>();
const maintenance = ref<InstanceType<typeof AiMaintenance>>();
const forms = () => [connectionsForm.value, modelsForm.value, bindingsForm.value, budgetsForm.value];
const icons = { connections: ApiOutlined, models: ExperimentOutlined, bindings: PartitionOutlined, budgets: SlidersOutlined, protection: SafetyOutlined };
const sections = Object.keys(icons) as (keyof typeof icons)[];
type Section = keyof typeof icons | "maintenance";
const active = ref<Section>("connections");
const previous = ref<Section>("connections");
const providerOrigin = ref<Section>();
const modelOrigin = ref("");
const managingBindings = ref(false);
const selectedNav = computed(() => {
  const section = active.value === "maintenance" ? previous.value : active.value;
  return section === "models" && modelsForm.value?.scope ? "connections" : section;
});
function remove(action: "connection" | "credential" | "model" | "unbound", id: string) {
  previous.value = active.value;
  jumpTo("maintenance");
  maintenance.value?.review(action, id);
}
function returnFromMaintenance() {
  if (active.value !== "maintenance") return;
  const scope = modelsForm.value?.scope;
  if (scope && !props.ai.settings?.connections.some(c => c.id === scope)) return showProviders();
  jumpTo(previous.value);
}
function allowMaintenance() {
  if (!forms().some(form => form?.hasDraft())) return true;
  if (!window.confirm(t('aiDraft.confirmDiscard'))) return false;
  discardDrafts();
  return true;
}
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
function close() {
  if (props.embedded) { emit("close"); return; }
  if (canLeave()) props.ai.configDialogOpen = false;
}
function discardDrafts() { for (const form of forms()) form?.discard(); }
const writing = computed(() => props.ai.savingConfig || props.ai.configLoading);
const savingDrafts = ref(false);
async function saveDrafts() {
  if (writing.value || savingDrafts.value || busy.value) return false;
  savingDrafts.value = true;
  try {
    for (const section of sections) {
      if (!dirty(section)) continue;
      jumpTo(section);
      if (section === "connections") await connectionsForm.value?.saveDrafts();
      if (section === "models") await modelsForm.value?.save();
      if (section === "bindings") await bindingsForm.value?.saveDrafts();
      if (section === "budgets") await budgetsForm.value?.save();
      if (section === "protection") await budgetsForm.value?.saveProtection();
      await nextTick();
      if (dirty(section) || props.ai.settingsIssue) return false;
    }
    return true;
  } finally { savingDrafts.value = false; }
}
defineExpose({ dirty: computed(() => forms().some(form => form?.hasDraft())), busy: computed(() => writing.value || savingDrafts.value), saveDrafts, discardDrafts });
onBeforeUnmount(() => { projectRequest++; refreshGeneration++; void props.ai.cancelAuxiliary(); });
const settingsBody = ref<HTMLElement | null>(null);
function jumpTo(section: Section) {
  if (active.value !== section) {
    props.ai.savedNotice = false;
    if (settingsReady.value && !props.ai.configLoading) {
      props.ai.settingsIssue = null;
      props.ai.error = null;
    }
    if (active.value === 'models') {
      void props.ai.cancelAuxiliary();
      props.ai.testResult = null;
    }
  }
  active.value = section;
  void nextTick(() => {
    const heading = settingsBody.value?.querySelector<HTMLElement>(`#ai-${section}-title`);
    heading?.scrollIntoView?.({ block: 'start' });
    heading?.focus({ preventScroll: true });
  });
}
function navigate(section: Section) {
  managingBindings.value = false;
  if (section === "models" && !modelsForm.value?.hasDraft()) {
    if (!modelsForm.value?.open()) return;
  } else if (section === "connections" && active.value === "models" && modelsForm.value?.scope) {
    return showProviders();
  }
  if (section === "bindings") modelOrigin.value = "";
  jumpTo(section);
}
function showProviders() {
  if (connectionsForm.value?.hasDraft()) return jumpTo("connections");
  providerOrigin.value = undefined;
  connectionsForm.value?.list();
  jumpTo("connections");
}
function showConnection(id?: string) {
  if (id ? !connectionsForm.value?.open(id) : !connectionsForm.value?.newConnection()) return;
  providerOrigin.value = active.value;
  jumpTo("connections");
}
function cancelConnection() {
  if (providerOrigin.value === "models" || providerOrigin.value === "bindings") jumpTo(providerOrigin.value);
  providerOrigin.value = undefined;
}
function showModels(connectionId?: string, modelId?: string, creating = false) {
  if (!props.ai.settings?.connections.length) return showConnection();
  if (modelsForm.value?.open(connectionId, modelId, creating || !modelId && !props.ai.settings.models.length)) {
    managingBindings.value = active.value === "bindings";
    jumpTo("models");
  }
}
function resumeBindings() {
  if (!managingBindings.value || active.value !== "models") return;
  managingBindings.value = false;
  jumpTo("bindings");
}
function showBindings(id: string) {
  managingBindings.value = false;
  modelOrigin.value = id;
  jumpTo("bindings");
}
function backToModels() {
  const id = modelOrigin.value;
  modelOrigin.value = "";
  jumpTo("models");
  void modelsForm.value?.locate(id);
}
function showBudget(id: string, purpose?: AiPurpose, task?: AiUse, project?: boolean) {
  if (budgetsForm.value?.open(id, purpose, task, project)) jumpTo("budgets");
}
function startSection() {
  return props.forSuggestion && props.ai.settings?.models.length ? "bindings" : "connections";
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
  if (active.value === "bindings" && suggestionTarget.value) {
    await nextTick();
    if (generation === refreshGeneration) settingsBody.value?.querySelector(".ai-binding.is-target")?.scrollIntoView?.({ block: "nearest" });
  }
}
function reload() { if (canLeave()) void refreshSettings(); }
const issue = computed(() => {
  const value = props.ai.settingsIssue;
  if (!value) return props.ai.error;
  const reason = settingsError(value.code, locale.value.startsWith("en")) ?? (te(`aiSettings.errorCodes.${value.code}`) ? t(`aiSettings.errorCodes.${value.code}`) : `${t('aiSettings.invalid')} (${value.code})`);
  const field = value.field === "baseUrl" ? t('ai.baseUrl') : !value.field ? "" : te(`aiSettings.fields.${value.field}`) ? t(`aiSettings.fields.${value.field}`) : te(`aiSettings.${value.field}`) ? t(`aiSettings.${value.field}`) : value.field;
  const unit = value.field?.endsWith('Tokens') ? 'Token' : value.field?.endsWith('Bytes') ? t('aiSettings.units.bytes') : value.field?.endsWith('Ms') ? t('aiSettings.units.ms') : '';
  const allowed = value.allowed === undefined ? '' : typeof value.allowed === 'number' || /^[\d≤≥–. -]+$/.test(value.allowed) ? `${value.allowed} ${unit}` : '';
  return [reason, field, value.file, value.source ? `${t('aiSettings.source')}: ${t(`aiSettings.sourceLabels.${value.source}`)}` : "", allowed].filter(Boolean).join(' · ');
});
watch([() => props.ai, () => props.ai.configDialogOpen], ([ai, open]) => {
  settingsReady.value = false;
  providerOrigin.value = undefined;
  modelOrigin.value = '';
  if (open) {
    ai.savedNotice = false;
    ai.testResult = null;
    void refreshSettings();
  } else void ai.cancelAuxiliary();
}, { immediate: true });
</script>
<template>
  <component :is="embedded ? 'div' : AModal" v-if="ai.configDialogOpen" class="ai-settings-dialog" :class="{ 'ai-embedded': embedded }"
    v-bind="embedded ? {} : { open: true, zIndex: 1250, width: 1024, centered: true, footer: null, bodyStyle: { padding: '0' }, title: t('aiSettings.title'), onCancel: close }">
    <div data-testid="ai-config-body">
    <div ref="settingsBody" class="ai-settings" @input="ai.savedNotice = false">
      <nav v-if="settingsReady && ai.settings" class="ai-section-nav" :aria-label="t('aiUi.settingsSections')">
        <template v-for="(section, index) in sections" :key="section">
          <div v-if="index === 0 || index === 3" class="ai-nav-caption">{{ t(index === 0 ? 'aiSetup.setup' : 'aiSetup.advanced') }}</div>
          <button type="button" :data-testid="`ai-jump-${section}`" :aria-controls="`ai-${section}-title`"
            :aria-current="selectedNav === section ? 'page' : undefined" :disabled="ai.configLoading || ai.savingConfig" @click="navigate(section)">
            <component :is="icons[section]" aria-hidden="true" />
            <span>{{ t(section === "models" ? 'aiSetup.allModels' : 'aiSetup.nav.' + section) }}</span>
            <span v-if="dirty(section)" class="ai-nav-dirty" :title="t('ai.unsavedDraft')" :aria-label="t('ai.unsavedDraft')">●</span>
            <small v-else-if="index < 3">{{ section === 'bindings' ? assigned + '/' + aiUses.length : ai.settings[section === 'connections' ? 'connections' : 'models'].length }}</small>
          </button>
        </template>
        <span class="ai-head-spacer"></span>
        <small class="ai-owner">{{ t("aiSettings.owner") }}</small>
      </nav>
      <div class="ai-main-panel">
        <div class="ai-status-stack">
          <p v-if="forSuggestion && missing" role="status" data-testid="ai-settings-for-suggestion" class="ai-note is-info"><InfoCircleOutlined />{{ t("aiReview.configure", { purpose: taskUse ? usageLabel(taskUse, locale.startsWith('en')) : '' }) }}</p>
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
          <AiConnections v-show="active === 'connections'" ref="connectionsForm" :ai="ai"
            @models="(id, creating) => showModels(id, undefined, creating)" @remove="id => remove('connection', id)" @cancel="cancelConnection" />
          <AiModels v-show="active === 'models'" ref="modelsForm" :return-bindings="managingBindings" @resume-bindings="resumeBindings" :ai="ai" :pending-connection="connectionsForm?.blockedId" :suggested-purpose="suggestionTarget" :suggestion-task="task"
            :project-key="projectKey" :project-name="projectName" @connection="showConnection" @bindings="showBindings" @back="showProviders" @budget="showBudget" @remove="remove" />
          <AiBindings v-show="active === 'bindings'" ref="bindingsForm" :ai="ai" :suggested-purpose="taskUse" :suggestion-task="task"
            :model-origin="modelOrigin" :project-key="projectKey" :project-name="projectName" :project-source="projectSource" :project-context="projectContext"
            @model="id => showModels(undefined, id)" @connection="showConnection" @budget="showBudget" @back="backToModels" @unbind="purpose => remove('unbound', purpose)" />
          <AiBudgets v-show="active === 'budgets' || active === 'protection'" ref="budgetsForm" :ai="ai"
            :project-key="projectKey" :protection-only="active === 'protection'" :suggested-purpose="ai.settings.models.length ? suggestionTarget : undefined" />
          <AiMaintenance ref="maintenance" v-show="active === 'maintenance'" :active="active === 'maintenance'" :ai="ai" :can-leave="allowMaintenance"
            :project-key="projectKey" :project-name="projectName" @changed="returnFromMaintenance" @back="returnFromMaintenance"
            @manage="id => showModels(id)" @bindings="showBindings" />
        </fieldset>
      </div>
    </div>
      <div class="ai-dialog-footer">
        <a-button data-testid="ai-settings-reload" :disabled="ai.configLoading || ai.savingConfig || busy" @click="reload"><ReloadOutlined />{{ t('aiSettings.reload') }}</a-button>
        <a-button v-if="settingsReady && ai.settings?.legacyAvailable" data-testid="ai-legacy-migrate" :disabled="ai.savingConfig || ai.configLoading || busy" @click="migrate">{{ t('aiSettings.migrate') }}</a-button>
        <span class="ai-head-spacer"></span>
        <a-button v-if="!embedded || forSuggestion" data-testid="ai-config-close" :disabled="ai.savingConfig || ai.configLoading" @click="close">{{ t(forSuggestion ? 'aiSettings.back' : 'common.close') }}</a-button>
      </div>
    </div>
  </component>
</template>
