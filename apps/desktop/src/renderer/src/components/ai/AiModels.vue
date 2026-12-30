<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { EditOutlined, InboxOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { AiModelCapabilitiesSchema, AiModelProfileSchema, AiProtocolSchema } from "@apitern/core/schema";
import { createInitialAiModelBudgets } from "@apitern/core/ai/config";
import type { AiModelProfile } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
const props = defineProps<{ ai: AiStore }>();
const { t } = useI18n();
const selected = ref("");
const draft = ref<AiModelProfile>(blank());
const initializeReasoning = ref(false);
const numericCaps = ["contextWindowTokens", "maxInputTokens", "maxOutputTokens"] as const;
function blank(): AiModelProfile { return { id: crypto.randomUUID(), revision: 1, connectionId: props.ai.settings?.connections[0]?.id ?? "", modelId: "", protocol: "openai-chat-completions", structuredOutput: "json-schema", streaming: true, supportedParameters: [], capabilities: { status: "unconfirmed", source: "manual" }, budgets: {}, purposeBudgets: {} }; }
const editable = (model: AiModelProfile) => { const { revision: _revision, budgets: _budgets, purposeBudgets: _purposeBudgets, ...value } = model; return value; };
const baseline = ref<unknown>(editable(draft.value));
let initialized = false;
const modelDirty = computed(() => !sameProjectSaveValue(editable(draft.value), baseline.value) || initializeReasoning.value);
const hasDraft = () => modelDirty.value;
function load(id: string) { selected.value = id; initializeReasoning.value = false; draft.value = id ? JSON.parse(JSON.stringify(props.ai.settings?.models.find(m => m.id === id))) : blank(); baseline.value = JSON.parse(JSON.stringify(editable(draft.value))); }
function edit(id: string) { if (props.ai.savingConfig || (id && id === selected.value) || hasDraft() && !window.confirm(t('aiDraft.confirmDiscard'))) return; load(id); }
function discard() { if (!props.ai.savingConfig) load(selected.value); }
defineExpose({ hasDraft, discard });
watch(() => props.ai.settings, settings => { if (!settings || initialized) return; initialized = true; load(settings.models[0]?.id ?? ''); }, { immediate: true });
watch(() => props.ai.settings?.connections, connections => {
  if (!selected.value && !draft.value.connectionId && connections?.length === 1) {
    const pristine = !modelDirty.value;
    draft.value.connectionId = connections[0]!.id;
    if (pristine) baseline.value = editable(draft.value);
  }
});
const connection = computed(() => props.ai.settings?.connections.find(c => c.id === draft.value.connectionId));
const audienceDirty = computed(() => props.ai.pendingConnectionAudienceId === draft.value.connectionId);
watch([selected, modelDirty, audienceDirty], () => { void props.ai.cancelAuxiliary(); props.ai.testResult = null; props.ai.discovery = null; });
const route = (protocol: AiModelProfile['protocol']) => protocol === "openai-chat-completions" ? "chat/completions" : protocol === "openai-responses" ? "responses" : "messages";
function cap(event: Event, key: typeof numericCaps[number]) { const raw = (event.target as HTMLInputElement).value; if (raw === "") delete draft.value.capabilities[key]; else draft.value.capabilities[key] = Number(raw); }
const capabilityValue = (model: AiModelProfile, key: typeof numericCaps[number]) => model.capabilities[key] === undefined ? t('aiSettings.unknown') : `${model.capabilities[key]} Token`;
const modelUrl = (model: AiModelProfile) => `${props.ai.settings?.connections.find(c => c.id === model.connectionId)?.baseUrl ?? ''}/${route(model.protocol)}`;
async function save() {
  if (!props.ai.settings || props.ai.savingConfig) return;
  const id = draft.value.id;
  const submitted = JSON.parse(JSON.stringify(editable(draft.value))), submittedReasoning = initializeReasoning.value;
  const model = JSON.parse(JSON.stringify(draft.value)) as AiModelProfile;
  const current = props.ai.settings.models.find(value => value.id === id);
  if (current) { model.budgets = JSON.parse(JSON.stringify(current.budgets)); model.purposeBudgets = JSON.parse(JSON.stringify(current.purposeBudgets)); }
  if (!selected.value && initializeReasoning.value) model.budgets = createInitialAiModelBudgets({ ...model.capabilities, outputIncludesReasoning: true });
  const models = props.ai.settings.models.some(m => m.id === id) ? props.ai.settings.models.map(m => m.id === id ? model : m) : [...props.ai.settings.models, model];
  if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: props.ai.settings.revision, models }) && draft.value.id === id) {
    const saved = props.ai.settings?.models.find(m => m.id === id); if (!saved) return;
    const unchanged = sameProjectSaveValue(editable(draft.value), submitted) && initializeReasoning.value === submittedReasoning;
    baseline.value = JSON.parse(JSON.stringify(editable(saved))); selected.value = id;
    if (unchanged) { draft.value = JSON.parse(JSON.stringify(saved)); initializeReasoning.value = false; }
    else draft.value.revision = saved.revision;
  }
}
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-models-title">
    <div class="ai-section-head">
      <h3 id="ai-models-title" tabindex="-1">{{ t('aiSettings.models') }}</h3>
      <span class="ai-card-count">{{ ai.settings?.models.length ?? 0 }}</span>
      <span class="ai-head-spacer"></span>
      <button type="button" class="ai-btn-accent" data-testid="model-new" @click="edit('')"><PlusOutlined />{{ t('aiSettings.newModel') }}</button>
    </div>
    <div class="ai-table-wrap">
      <table>
        <thead><tr>
          <th>{{ t('ai.model') }}</th>
          <th>{{ t('aiSettings.protocol') }}</th>
          <th>{{ t('aiSettings.capabilities') }}</th>
          <th>{{ t('aiSettings.fields.contextWindowTokens') }}</th>
          <th>{{ t('aiSettings.capabilityLabels.maxInputTokens') }}</th>
          <th>{{ t('aiSettings.capabilityLabels.maxOutputTokens') }}</th>
          <th>{{ t('aiSettings.finalUrl') }}</th>
          <th class="ai-col-action">{{ t('aiSettings.action') }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="model in ai.settings?.models" :key="model.id" :class="{ 'is-selected': model.id === selected }">
            <td>
              <span class="ai-strong ai-mono ai-long">{{ model.modelId }}</span>
              <span class="ai-sub ai-num">{{ t('ai.revision') }} {{ model.revision }}</span>
            </td>
            <td><span class="ai-capsule is-muted">{{ t(`aiOptions.protocol.${model.protocol}`) }}</span></td>
            <td><span class="ai-capsule" :class="model.capabilities.status === 'confirmed' ? 'is-pass' : 'is-warn'">{{ t(`aiSettings.confirmation.${model.capabilities.status}`) }}</span></td>
            <td v-for="key in numericCaps" :key="key" class="ai-col-num ai-mono">{{ capabilityValue(model, key) }}</td>
            <td><span class="ai-mono ai-truncate ai-cell-url" :title="modelUrl(model)">{{ modelUrl(model) }}</span></td>
            <td class="ai-col-action"><button type="button" class="ai-btn-ghost ai-row-action" :data-testid="`model-edit-${model.id}`" @click="edit(model.id)"><EditOutlined />{{ t('aiSettings.edit') }}</button></td>
          </tr>
          <tr v-if="!ai.settings?.models.length"><td colspan="8" class="ai-empty-cell"><InboxOutlined class="ai-empty-icon" /> {{ t('ai.none') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="ai-card">
      <div class="ai-card-head">
        <h4>{{ selected ? t('aiSettings.edit') : t('aiSettings.newModel') }}</h4>
        <span class="ai-head-spacer"></span>
        <span v-if="modelDirty" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
      </div>
      <fieldset class="ai-fieldset">
        <legend>{{ t('aiSettings.groups.basics') }}</legend>
        <div class="ai-grid">
          <label>{{ t('aiSettings.modelId') }}<input v-model="draft.modelId" data-testid="model-id"></label>
          <label>{{ t('aiSettings.connection') }}<select v-model="draft.connectionId" data-testid="model-connection"><option v-for="c in ai.settings?.connections" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
          <label>{{ t('aiSettings.protocol') }}<select v-model="draft.protocol" data-testid="model-protocol"><option v-for="protocol in AiProtocolSchema.options" :key="protocol" :value="protocol" :title="protocol">{{ t(`aiOptions.protocol.${protocol}`) }}</option></select></label>
          <label>{{ t('aiSettings.structuredOutput') }}<select v-model="draft.structuredOutput"><option v-for="format in AiModelProfileSchema.shape.structuredOutput.options" :key="format" :value="format" :title="format">{{ t(`aiOptions.output.${format}`) }}</option></select></label>
          <label>{{ t('aiSettings.stableId') }}<input :value="draft.id" readonly></label>
        </div>
      </fieldset>
      <fieldset class="ai-fieldset">
        <legend>{{ t('ai.parameters') }}</legend>
        <div class="ai-grid">
          <label>{{ t('aiSettings.tokenParameter') }}<select v-model="draft.chatCompletionTokenParameter"><option :value="undefined">{{ t('aiSettings.inherit') }}</option><option value="max_completion_tokens">max_completion_tokens</option><option value="max_tokens">max_tokens</option></select></label>
          <div class="ai-check-row">
            <label>{{ t('aiSettings.streaming') }}<input v-model="draft.streaming" type="checkbox"></label>
            <label v-for="parameter in ['temperature', 'reasoning'] as const" :key="parameter">{{ t(`aiSettings.${parameter}`) }}<input v-model="draft.supportedParameters" type="checkbox" :value="parameter"></label>
          </div>
        </div>
      </fieldset>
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
      <div class="ai-note">
        <p class="ai-long ai-mono" data-testid="model-final-url">{{ t('aiSettings.finalUrl') }}: {{ connection?.baseUrl }}/{{ route(draft.protocol) }}</p>
        <p class="ai-long ai-mono ai-muted">{{ t('aiSettings.discoverUrl') }}: {{ connection?.baseUrl }}/models</p>
      </div>
      <div class="ai-btn-row">
        <button type="button" class="ai-btn-primary" data-testid="model-save" :disabled="ai.savingConfig" @click="save">{{ t('aiSettings.saveModel') }}</button>
        <button type="button" data-testid="model-cancel" :disabled="ai.savingConfig" @click="discard">{{ t('common.cancel') }}</button>
      </div>
      <div id="ai-probe-title" tabindex="-1" class="ai-note is-warn">
        <p class="ai-hint">{{ t('aiSettings.networkWarning') }}</p>
        <div class="ai-btn-row">
          <button type="button" data-testid="model-probe" :disabled="ai.testing || !selected || modelDirty || audienceDirty" @click="ai.testConnection(selected)">{{ t('aiSettings.probe') }}</button>
          <button type="button" data-testid="model-discover" :disabled="ai.testing || !draft.connectionId || modelDirty || audienceDirty" @click="ai.runAuxiliary('discover', draft.connectionId)">{{ t('aiSettings.discover') }}</button>
        </div>
      </div>
    </div>
  </section>
</template>
