<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CheckCircleOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { AiModelCapabilitiesSchema, AiModelProfileSchema, AiProtocolSchema, AiPurposeSchema } from "@apitern/core/schema";
import { createInitialAiModelBudgets } from "@apitern/core/ai/config";
import type { AiModelProfile, AiPurpose } from "@apitern/core";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { connectionLabel, hasCredential, modelDefaults, modelLabel } from "../../ai/settings.js";
import type { AiStore } from "../../stores/ai.js";

const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiPurpose; pendingConnection?: string }>();
const emit = defineEmits<{ connection: [id?: string]; bindings: []; budget: [id: string] }>();
const { t } = useI18n();
const selected = ref("");
const numericCaps = ["contextWindowTokens", "maxInputTokens", "maxOutputTokens"] as const;
const unbound = computed(() => AiPurposeSchema.options.filter(p => !props.ai.settings?.bindings.some(b => b.purpose === p)));
const purposes = ref<AiPurpose[]>([]);
const initializeReasoning = ref(false);
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const defaults = (id: string) => modelDefaults(props.ai.settings?.connections.find(c => c.id === id), props.ai.catalog?.catalog);
function blank(connectionId = props.ai.settings?.connections[0]?.id ?? ""): AiModelProfile {
  return {
    id: crypto.randomUUID(), revision: 1, connectionId, ...defaults(connectionId), streaming: true,
    supportedParameters: [], capabilities: { status: "unconfirmed", source: "manual" }, budgets: {}, purposeBudgets: {},
  };
}
const draft = ref<AiModelProfile>(blank());
const editable = (model: AiModelProfile) => {
  const { revision: _revision, budgets: _budgets, purposeBudgets: _purposeBudgets, ...value } = model;
  return value;
};
const baseline = ref<unknown>(clone(editable(draft.value)));
const initialPurposes = ref<AiPurpose[]>([]);
const modelDirty = computed(() => !sameProjectSaveValue(editable(draft.value), baseline.value) || initializeReasoning.value ||
  !sameProjectSaveValue(purposes.value, initialPurposes.value));
const hasDraft = () => modelDirty.value;
const connection = computed(() => props.ai.settings?.connections.find(c => c.id === draft.value.connectionId));
const audienceDirty = computed(() => props.ai.pendingConnectionAudienceId === draft.value.connectionId ||
  props.pendingConnection === draft.value.connectionId);
const ready = computed(() => !!connection.value && hasCredential(connection.value) && !audienceDirty.value);
const supported = computed(() => connection.value?.protocols.includes(draft.value.protocol) ?? false);
const formats = computed(() => AiModelProfileSchema.shape.structuredOutput.options.filter(format =>
  draft.value.protocol !== "anthropic-messages" || format !== "json-object"));
const validFormat = computed(() => formats.value.includes(draft.value.structuredOutput));
const canDiscover = computed(() => {
  const c = connection.value;
  if (!c?.templateSource) return false;
  const source = c.templateSource;
  return !!props.ai.catalog?.catalog.some(template => template.id === source.id && template.revision === source.revision
    && template.modelDiscovery && template.baseUrl === c.baseUrl && sameProjectSaveValue(template.auth, c.auth));
});
const scope = ref("");
const visibleModels = computed(() => props.ai.settings?.models.filter(m => !scope.value || m.connectionId === scope.value) ?? []);
const assigned = computed(() => props.ai.settings?.bindings.filter(row => row.modelProfileId === selected.value) ?? []);
const advanced = ref<HTMLDetailsElement>();
function load(id: string, connectionId?: string) {
  const model = props.ai.settings?.models.find(m => m.id === id);
  selected.value = model?.id ?? "";
  initializeReasoning.value = false;
  draft.value = model ? clone(model) : blank(connectionId);
  baseline.value = clone(editable(draft.value));
  const suggested = props.suggestedPurpose;
  initialPurposes.value = model ? [] : unbound.value.filter(p => suggested ? p === suggested : !props.ai.settings?.models.length);
  purposes.value = [...initialPurposes.value];
  if (advanced.value) advanced.value.open = false;
}
function edit(id: string, connectionId = draft.value.connectionId) {
  if (id && id === selected.value && connectionId === draft.value.connectionId) return true;
  if (props.ai.savingConfig || (hasDraft() && !window.confirm(t("aiDraft.confirmDiscard")))) return false;
  load(id, connectionId);
  props.ai.savedNotice = false;
  props.ai.error = null;
  props.ai.settingsIssue = null;
  return true;
}
function open(connectionId?: string, modelId?: string) {
  if (connectionId) {
    const saved = props.ai.settings?.models.find(m => m.id === selected.value);
    const target = saved?.connectionId === connectionId ? saved : props.ai.settings?.models.find(m => m.connectionId === connectionId);
    const continuing = !selected.value && !target && draft.value.connectionId === connectionId && hasDraft();
    if (!continuing && !edit(target?.id ?? "", connectionId)) return false;
  } else if (modelId && !edit(modelId)) return false;
  scope.value = connectionId ?? "";
  return true;
}
function discard() {
  if (props.ai.savingConfig) return;
  const saved = visibleModels.value;
  load(selected.value || saved.find(m => m.connectionId === draft.value.connectionId)?.id || saved[0]?.id || "", draft.value.connectionId);
  props.ai.settingsIssue = null;
  props.ai.error = null;
  props.ai.testResult = null;
  props.ai.discovery = null;
}
defineExpose({ hasDraft, discard, open });
let initialized = false;
watch(() => props.ai.settings, settings => {
  if (!settings) return;
  if (!initialized) {
    initialized = true;
    load(settings.models[0]?.id ?? "");
  } else if (!selected.value && !modelDirty.value && settings.connections.length && !settings.models.some(m => m.id === draft.value.id)) {
    const id = draft.value.connectionId;
    if (!id || !sameProjectSaveValue(defaults(id), editableDefaults())) load("", id || settings.connections[0]!.id);
  }
}, { immediate: true });
function editableDefaults() {
  const { protocol, modelId, structuredOutput, chatCompletionTokenParameter } = draft.value;
  return { protocol, modelId, structuredOutput, ...(chatCompletionTokenParameter ? {chatCompletionTokenParameter} : {}) };
}
watch([() => draft.value.id, () => draft.value.connectionId, () => draft.value.modelId, () => draft.value.protocol], ([id], [previous]) => {
  if (id === previous && draft.value.capabilities.status === "confirmed" && !sameProjectSaveValue(editable(draft.value), baseline.value)) {
    draft.value.capabilities = { status: "unconfirmed", source: "manual" };
    if (advanced.value) advanced.value.open = true;
  }
});
watch([() => draft.value.id, () => draft.value.connectionId, () => connection.value?.revision, modelDirty, ready], () => {
  if (props.ai.testResult === "failure") { props.ai.settingsIssue = null; props.ai.error = null; }
  void props.ai.cancelAuxiliary();
  props.ai.testResult = null;
  props.ai.discovery = null;
});
function chooseConnection(event: Event) {
  const id = (event.target as HTMLSelectElement).value;
  const old = defaults(draft.value.connectionId);
  const next = defaults(id);
  const follow = !selected.value && (!draft.value.modelId || draft.value.modelId === old.modelId);
  scope.value = "";
  draft.value.connectionId = id;
  if (follow) Object.assign(draft.value, next);
  if (!supported.value) draft.value.protocol = next.protocol;
  if (!formats.value.includes(draft.value.structuredOutput)) draft.value.structuredOutput = next.structuredOutput;
  if (follow || draft.value.protocol !== "openai-chat-completions") draft.value.chatCompletionTokenParameter = next.chatCompletionTokenParameter;
}
function changeProtocol() {
  if (draft.value.protocol !== "openai-chat-completions") delete draft.value.chatCompletionTokenParameter;
  if (!formats.value.includes(draft.value.structuredOutput)) draft.value.structuredOutput = "prompt-json";
}
const route = (protocol: AiModelProfile["protocol"]) => protocol === "openai-chat-completions" ? "chat/completions" : protocol === "openai-responses" ? "responses" : "messages";
function cap(event: Event, key: typeof numericCaps[number]) {
  const raw = (event.target as HTMLInputElement).value;
  if (raw === "") delete draft.value.capabilities[key];
  else draft.value.capabilities[key] = Number(raw);
}
function pick(id: string) {
  draft.value.modelId = id;
  props.ai.discovery = null;
}
async function save() {
  const ai = props.ai;
  const settings = ai.settings;
  if (!settings || ai.savingConfig || !supported.value || !validFormat.value) return;
  const model = clone(draft.value);
  const id = model.id;
  const submitted = editable(model), submittedReasoning = initializeReasoning.value;
  model.modelId = model.modelId.trim();
  const current = settings.models.find(m => m.id === id);
  if (current) { model.budgets = clone(current.budgets); model.purposeBudgets = clone(current.purposeBudgets); }
  if (!selected.value && initializeReasoning.value) model.budgets = createInitialAiModelBudgets({ ...model.capabilities, outputIncludesReasoning: true });
  const parsed = AiModelProfileSchema.safeParse(model);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path;
    if (advanced.value && path?.[0] !== "modelId") advanced.value.open = true;
    ai.settingsIssue = { code: "invalid-configuration", field: String(path?.at(-1) ?? "modelId") };
    ai.savedNotice = false;
    return;
  }
  const models = current ? settings.models.map(m => m.id === id ? model : m) : [...settings.models, model];
  const additions = current ? [] : unbound.value.filter(p => purposes.value.includes(p)).map(purpose => ({ purpose, modelProfileId: id, budgets: {} }));
  if (await ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, models,
    ...(additions.length ? { bindings: [...settings.bindings, ...additions] } : {}),
  }) && draft.value.id === id) {
    const saved = ai.settings?.models.find(m => m.id === id);
    if (!saved) return;
    const unchanged = sameProjectSaveValue(editable(draft.value), submitted) && initializeReasoning.value === submittedReasoning;
    baseline.value = clone(editable(saved));
    selected.value = id;
    purposes.value = [];
    initialPurposes.value = [];
    if (unchanged) { draft.value = clone(saved); initializeReasoning.value = false; }
    else draft.value.revision = saved.revision;
  }
}
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-models-title">
    <div class="ai-section-head">
      <h3 id="ai-models-title" tabindex="-1">{{ t('aiSettings.models') }}</h3>
      <span class="ai-head-spacer"></span>
      <button v-if="scope && ai.settings && visibleModels.length !== ai.settings.models.length" type="button" class="ai-btn-ghost" data-testid="all-models" @click="scope = ''">{{ t('aiSetup.allModels') }}</button>
      <button v-if="selected" type="button" class="ai-btn-accent" data-testid="model-new" @click="edit('')"><PlusOutlined />{{ t('aiSettings.newModel') }}</button>
    </div>
    <div v-if="!ai.settings?.connections.length" class="ai-blank">
      <p>{{ t('aiSetup.needConnection') }}</p>
      <button type="button" class="ai-btn-primary" @click="emit('connection')">{{ t('aiSetup.nav.connections') }}</button>
    </div>
    <template v-else>
      <div v-if="visibleModels.length" class="ai-choices">
        <button v-for="model in visibleModels" :key="model.id" type="button" :aria-pressed="model.id === selected"
          :data-testid="'model-edit-' + model.id" @click="edit(model.id)">
          {{ modelLabel(ai.settings, model) }}
          <small v-if="model.capabilities.contextWindowTokens">{{ model.capabilities.contextWindowTokens }} Token</small>
        </button>
      </div>
      <div class="ai-card ai-editor">
        <div class="ai-card-head">
          <h4>{{ selected ? draft.modelId : t('aiSetup.modelStep') }}</h4>
          <span class="ai-head-spacer"></span>
          <button type="button" class="ai-btn-ghost" @click="emit('connection', draft.connectionId)">{{ t('aiSetup.editConnection') }}</button>
        </div>
        <div class="ai-grid ai-model-select">
          <label>{{ t('aiSetup.serviceName') }}
            <select :value="draft.connectionId" data-testid="model-connection" @change="chooseConnection">
              <option v-for="c in ai.settings.connections" :key="c.id" :value="c.id">{{ connectionLabel(ai.settings, c) }}</option>
            </select>
          </label>
          <label>{{ t("aiSettings.modelId") }}
            <span class="ai-inline">
              <input v-model="draft.modelId" data-testid="model-id" spellcheck="false" :placeholder="t('aiSetup.modelHint')" @input="ai.discovery = null">
              <button v-if="canDiscover" type="button" data-testid="model-discover" :disabled="ai.testing || !ready" @click="ai.runAuxiliary('discover', draft.connectionId)">{{ t('aiSettings.discover') }}</button>
            </span>
          </label>
        </div>
        <p v-if="!ready" class="ai-note is-warn">{{ t(audienceDirty ? 'aiSetup.pendingConnection' : 'aiSetup.needKey') }}</p>
        <p v-if="ai.discovery?.status === 'unsupported'" role="status" class="ai-note is-warn">{{ t('aiSettings.discoveryUnsupported') }}</p>
        <div v-if="ai.discovery?.status === 'available'" class="ai-offers">
          <div class="ai-card-head">
            <strong>{{ t(ai.discovery.models.length ? 'aiSettings.discovered' : 'aiSetup.noneFound') }}</strong>
            <button type="button" class="ai-btn-ghost" @click="ai.discovery = null">{{ t('common.close') }}</button>
          </div>
          <div class="ai-choices">
            <button v-for="(model, index) in ai.discovery.models" :key="model.id" type="button" :data-testid="'model-pick-' + index" @click="pick(model.id)">{{ model.id }}</button>
          </div>
        </div>
        <div v-if="!selected && unbound.length" class="ai-purposes">
          <h4>{{ t('aiSetup.useFor') }}</h4>
          <div class="ai-check-row">
            <label v-for="purpose in unbound" :key="purpose"><input v-model="purposes" type="checkbox" :value="purpose" :data-testid="'model-use-' + purpose">{{ t('aiSettings.purposes.' + purpose) }}</label>
          </div>
        </div>
        <div v-else class="ai-btn-row">
          <strong>{{ t('aiSetup.nav.bindings') }}</strong>
          <span v-for="row in assigned" :key="row.purpose" class="ai-capsule is-info">{{ t('aiSettings.purposes.' + row.purpose) }}</span>
          <span v-if="!assigned.length" class="ai-muted">{{ t('aiReview.unbound') }}</span>
          <button type="button" class="ai-btn-ghost" @click="emit('bindings')">{{ t('aiSetup.manageBindings') }}</button>
        </div>
        <div class="ai-grid">
          <label>{{ t('aiSettings.protocol') }}<select v-model="draft.protocol" data-testid="model-protocol" @change="changeProtocol">
            <option v-for="protocol in AiProtocolSchema.options" :key="protocol" :value="protocol" :disabled="!connection?.protocols.includes(protocol)">{{ t('aiOptions.protocol.' + protocol) }}</option>
          </select></label>
          <label>{{ t('aiSettings.structuredOutput') }}<select v-model="draft.structuredOutput" data-testid="model-format">
            <option v-for="format in formats" :key="format" :value="format">{{ t('aiOptions.output.' + format) }}</option>
          </select></label>
        </div>
        <p v-if="!validFormat" role="alert" class="ai-note is-warn">{{ t('aiSetup.badFormat') }}</p>
        <p v-if="!supported" role="alert" class="ai-note is-warn">{{ t('aiSetup.unsupported') }}</p>
        <details ref="advanced" class="ai-extra">
          <summary>{{ t('aiSetup.modelAdvanced') }}</summary>
          <div class="ai-grid">
            <label v-if="draft.protocol === 'openai-chat-completions'">{{ t('aiSettings.tokenParameter') }}<select v-model="draft.chatCompletionTokenParameter"><option :value="undefined">{{ t('aiSettings.inherit') }}</option><option value="max_completion_tokens">max_completion_tokens</option><option value="max_tokens">max_tokens</option></select></label>
            <div class="ai-check-row">
              <label>{{ t('aiSettings.streaming') }}<input v-model="draft.streaming" type="checkbox"></label>
              <label v-for="parameter in ['temperature', 'reasoning'] as const" :key="parameter">{{ t('aiSettings.' + parameter) }}<input v-model="draft.supportedParameters" type="checkbox" :value="parameter"></label>
            </div>
          </div>
          <fieldset class="ai-fieldset">
            <legend>{{ t('aiSettings.capabilities') }}</legend>
            <div class="ai-grid">
              <label>{{ t('aiSettings.capabilities') }}<select v-model="draft.capabilities.status" data-testid="capability-status"><option value="unconfirmed">{{ t('aiSettings.confirmation.unconfirmed') }}</option><option value="confirmed">{{ t('aiSettings.confirmation.confirmed') }}</option></select></label>
              <label>{{ t('aiSettings.capabilitySource') }}<input v-model="draft.capabilities.source" data-testid="capability-source"></label>
              <label v-for="key in numericCaps" :key="key">{{ t(key === 'contextWindowTokens' ? `aiSettings.fields.${key}` : `aiSettings.capabilityLabels.${key}`) }} (Token)<input :value="draft.capabilities[key]" type="number" :min="AiModelCapabilitiesSchema.shape[key].unwrap().minValue ?? undefined" :max="AiModelCapabilitiesSchema.shape[key].unwrap().maxValue ?? undefined" :data-testid="`capability-${key}`" @input="cap($event, key)"></label>
              <label v-for="key in ['sharedContextWindow', 'outputIncludesReasoning'] as const" :key="key">{{ t(`aiSettings.fields.${key}`) }}<select v-model="draft.capabilities[key]" :data-testid="`capability-${key}`"><option :value="undefined">{{ t('aiSettings.unknown') }}</option><option :value="true">{{ t('aiSettings.yes') }}</option><option :value="false">{{ t('aiSettings.no') }}</option></select></label>
            </div>
            <label v-if="!selected" class="ai-check-row">{{ t('aiSettings.createReasoning') }}<input v-model="initializeReasoning" type="checkbox" data-testid="model-init-reasoning"></label>
          </fieldset>
          <label>{{ t('aiSettings.stableId') }}<input :value="draft.id" readonly></label>
          <p class="ai-long ai-mono ai-muted">{{ t('aiSettings.discoverUrl') }} · {{ connection?.baseUrl }}/models</p>
        </details>
        <div class="ai-preview">
          <p class="ai-long ai-mono" data-testid="model-final-url">{{ t('aiSettings.finalUrl') }} · {{ connection?.baseUrl }}/{{ route(draft.protocol) }}</p>
          <p class="ai-hint">{{ t(canDiscover ? 'aiSettings.networkWarning' : 'aiSetup.manualWarning') }}</p>
        </div>
        <div class="ai-btn-row ai-submit">
          <button v-if="selected" type="button" data-testid="model-probe" :disabled="ai.testing || modelDirty || !ready || !supported || !validFormat" @click="ai.testConnection(selected)">{{ t('aiSettings.probe') }}</button>
          <span v-if="ai.testResult === 'success'" role="status" data-testid="ai-test-ok" class="ai-capsule is-pass"><CheckCircleOutlined />{{ t('ai.testOk') }}</span>
          <button v-if="selected" type="button" class="ai-btn-ghost" @click="emit('budget', selected)">{{ t('aiSetup.nav.budgets') }}</button>
          <span class="ai-head-spacer"></span>
          <span v-if="modelDirty" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
          <button type="button" data-testid="model-cancel" :disabled="ai.savingConfig" @click="discard">{{ t('common.cancel') }}</button>
          <button type="button" class="ai-btn-primary" data-testid="model-save" :disabled="ai.savingConfig || !supported || !validFormat || (!!selected && !modelDirty)" @click="save">{{ t('aiSettings.saveModel') }}</button>
        </div>
      </div>
    </template>
  </section>
</template>
