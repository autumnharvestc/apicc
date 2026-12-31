<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CheckCircleOutlined, CloseOutlined } from "@ant-design/icons-vue";
import { AiModelCapabilitiesSchema, AiModelProfileSchema, AiProtocolSchema, AiPurposeSchema } from "@apitern/core/schema";
import { createInitialAiModelBudgets } from "@apitern/core/ai/config";
import type { AiModelProfile, AiPurpose } from "@apitern/core";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { sameTarget, modelName } from "../../../../shared/ai/modelChanges.js";
import { connectionLabel, hasCredential, modelDefaults } from "../../ai/settings.js";
import type { AiStore } from "../../stores/ai.js";
import AiModelList from "./AiModelList.vue";
import AiModelBatch from "./AiModelBatch.vue";
import AiModelLimits from "./AiModelLimits.vue";

const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiPurpose; pendingConnection?: string; projectKey?: string; projectName?: string }>();
const emit = defineEmits<{ connection: [id?: string]; bindings: [id: string]; budget: [id: string]; back: []; remove: [action: "model" | "connection" | "credential", id: string] }>();
const { t } = useI18n();
const list = ref<InstanceType<typeof AiModelList>>();
const batch = ref<InstanceType<typeof AiModelBatch>>();
const limits = ref<InstanceType<typeof AiModelLimits>>();
const panel = ref<HTMLElement>();
const advanced = ref<HTMLDetailsElement>();
const numericCaps = ["contextWindowTokens", "maxInputTokens", "maxOutputTokens"] as const;
const scope = ref("");
const editing = ref(false);
const copying = ref("");
const selected = ref("");
const customContext = ref(false);
const initializeReasoning = ref(false);
const unbound = computed(() => AiPurposeSchema.options.filter(p => !props.ai.settings?.bindings.some(b => b.purpose === p)));
const purposes = ref<AiPurpose[]>([]);
const initialPurposes = ref<AiPurpose[]>([]);
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const service = (id: string) => props.ai.settings?.connections.find(c => c.id === id);
const defaults = (id: string) => modelDefaults(service(id), props.ai.catalog?.catalog);
function blank(connectionId = props.ai.settings?.connections[0]?.id ?? ""): AiModelProfile {
  return { id: crypto.randomUUID(), revision: 1, connectionId, ...defaults(connectionId), streaming: true,
    supportedParameters: [], capabilities: { status: "unconfirmed", source: "manual" }, budgets: {}, purposeBudgets: {} };
}
const draft = ref<AiModelProfile>(blank());
const baseline = ref<AiModelProfile>(clone(draft.value));
const connection = computed(() => service(draft.value.connectionId));
const ready = computed(() => !!connection.value && hasCredential(connection.value) && props.ai.pendingConnectionAudienceId !== draft.value.connectionId &&
  props.pendingConnection !== draft.value.connectionId);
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
const modelDirty = computed(() => !sameProjectSaveValue(draft.value, baseline.value) || initializeReasoning.value || !!batch.value?.hasDraft() ||
  !sameProjectSaveValue(purposes.value, initialPurposes.value));
const hasDraft = () => modelDirty.value;
const reviewed = ref<number>();
const stale = ref(false);
const failed = ref(false);
const tested = ref("");
const batchVersion = ref(0);
const change = computed(() => !!selected.value && !sameTarget(draft.value, baseline.value));
const assigned = computed(() => props.ai.settings?.bindings.filter(b => b.modelProfileId === selected.value) ?? []);
const affectedProjects = computed(() => props.ai.settings?.projectOverrides.filter(row => row.modelProfileId
  ? row.modelProfileId === selected.value : assigned.value.some(b => b.purpose === row.purpose)) ?? []);
const single = computed(() => !!selected.value || !!copying.value || batch.value?.single);
const duplicate = computed(() => props.ai.settings?.models.find(m => m.id !== selected.value && sameTarget(m, draft.value) &&
  (copying.value ? modelName(m) === modelName(draft.value) : change.value)));
const route = (protocol: AiModelProfile["protocol"]) => protocol === "openai-chat-completions" ? "chat/completions" : protocol === "openai-responses" ? "responses" : "messages";
const displayTarget = (m: AiModelProfile) => [service(m.connectionId)?.name, service(m.connectionId)?.baseUrl, t("aiOptions.protocol." + m.protocol), m.modelId].join(" · ");
const clearResult = () => {
  void props.ai.cancelAuxiliary();
  if (props.ai.testResult === "failure") { props.ai.settingsIssue = null; props.ai.error = null; }
  props.ai.testResult = null;
  props.ai.discovery = null;
  tested.value = "";
};
function load(id: string, connectionId?: string, copy = false) {
  const model = props.ai.settings?.models.find(m => m.id === id);
  selected.value = copy ? "" : model?.id ?? "";
  copying.value = copy && model ? model.id : "";
  customContext.value = false;
  reviewed.value = undefined;
  stale.value = false;
  failed.value = false;
  initializeReasoning.value = false;
  draft.value = model ? clone(model) : blank(connectionId);
  if (copy) { draft.value.id = crypto.randomUUID(); draft.value.revision = 1; delete draft.value.displayName; }
  baseline.value = clone(draft.value);
  batchVersion.value++;
  const suggested = props.suggestedPurpose;
  initialPurposes.value = model ? [] : unbound.value.filter(p => suggested ? p === suggested : !props.ai.settings?.models.length);
  purposes.value = [...initialPurposes.value];
  if (advanced.value) advanced.value.open = false;
}
function canSwitch() {
  return !props.ai.savingConfig && (!hasDraft() || window.confirm(t("aiDraft.confirmDiscard")));
}
function edit(id: string, custom = false, copy = false, connectionId?: string) {
  if (!canSwitch()) return false;
  clearResult();
  load(id, connectionId || undefined, copy);
  customContext.value = custom;
  editing.value = true;
  props.ai.savedNotice = false;
  props.ai.error = null;
  props.ai.settingsIssue = null;
  void nextTick(() => panel.value?.querySelector<HTMLInputElement>(custom ? '[data-testid="model-limit-context"]' : copy ? '[data-testid="model-name"]' : '[data-testid="model-id"]')?.focus());
  return true;
}
function open(connectionId?: string, modelId?: string, creating = false) {
  if (scope.value === (connectionId ?? "") && !modelId && !creating) return true;
  if (modelId || creating) {
    if (!edit(modelId ?? "", false, false, connectionId)) return false;
  } else {
    if (!canSwitch()) return false;
    editing.value = false;
    load(props.ai.settings?.models.find(m => !connectionId || m.connectionId === connectionId)?.id ?? "", connectionId);
    clearResult();
  }
  scope.value = connectionId ?? "";
  return true;
}
function discard() {
  if (props.ai.savingConfig) return;
  clearResult();
  const id = selected.value || copying.value;
  editing.value = false;
  load(id || props.ai.settings?.models.find(m => !scope.value || m.connectionId === scope.value)?.id || "", scope.value || undefined);
  props.ai.settingsIssue = null;
  props.ai.error = null;
  void list.value?.locate(id);
}
async function test(id: string) {
  const target = props.ai.settings?.models.find(m => m.id === id);
  if (!target || !service(target.connectionId) || !hasCredential(service(target.connectionId)!) ||
    props.pendingConnection === target.connectionId || props.ai.pendingConnectionAudienceId === target.connectionId || hasDraft()) return;
  tested.value = id;
  await props.ai.testConnection(id);
}
watch(() => props.ai.settings, (settings, previous) => {
  if (!settings) return;
  if (previous) {
    const previousService = previous.connections.find(c => c.id === draft.value.connectionId);
    const moved = previousService && !sameProjectSaveValue(previousService, connection.value);
    if (moved && editing.value) {
      if (hasDraft()) stale.value = true;
      else load(copying.value || selected.value, draft.value.connectionId, !!copying.value);
    }
    if (moved || previous.revision !== settings.revision || props.ai.testResult) clearResult();
    reviewed.value = undefined;
  }
  if (!hasDraft() && !props.ai.savingConfig && !editing.value) {
    load(settings.models.find(m => m.id === selected.value)?.id ?? settings.models[0]?.id ?? "", scope.value || undefined);
  }
}, { immediate: true });
watch([() => JSON.stringify(props.ai.catalog?.catalog), () => props.pendingConnection], () => {
  if (props.ai.discovery || props.ai.testResult || props.ai.activeOperationId) clearResult();
});
watch([() => draft.value.id, () => draft.value.connectionId, () => draft.value.modelId.trim(), () => draft.value.protocol], ([id], [previous]) => {
  if (id !== previous || !modelDirty.value) return;
  reviewed.value = undefined;
  initializeReasoning.value = false;
  draft.value.capabilities = { status: "unconfirmed", source: "manual" };
  draft.value.budgets = {};
  draft.value.purposeBudgets = {};
  delete draft.value.limits;
  clearResult();
});
watch(modelDirty, dirty => { if (dirty && props.ai.testResult) clearResult(); });
function chooseConnection(event: Event) {
  const input = event.target as HTMLSelectElement, id = input.value;
  if (id === draft.value.connectionId) return;
  if (!selected.value) {
    if (hasDraft() && !window.confirm(t("aiLibrary.confirmDiscard"))) { input.value = draft.value.connectionId; return; }
    clearResult(); load("", id);
    return;
  }
  draft.value.connectionId = id;
  Object.assign(draft.value, { ...defaults(id), modelId: draft.value.modelId });
  changeProtocol();
}
function changeProtocol() {
  if (draft.value.protocol !== "openai-chat-completions") delete draft.value.chatCompletionTokenParameter;
  if (!formats.value.includes(draft.value.structuredOutput)) draft.value.structuredOutput = "prompt-json";
  if (props.ai.discovery) clearResult();
}
function cap(event: Event, key: typeof numericCaps[number]) {
  const raw = (event.target as HTMLInputElement).value;
  if (raw === "") delete draft.value.capabilities[key];
  else draft.value.capabilities[key] = Number(raw);
}

async function recheck() {
  const before = connection.value, previous = props.ai.settings?.revision;
  const discovery = props.ai.discovery;
  await props.ai.init();
  if (props.ai.settingsIssue || !connection.value) return;
  const changed = !sameProjectSaveValue(before, connection.value);
  const original = props.ai.settings?.models.find(m => m.id === selected.value);
  stale.value = changed || !!selected.value && (!original || !sameProjectSaveValue(original, baseline.value));
  failed.value = stale.value;
  if (stale.value) { props.ai.settingsIssue = { code: "revision-conflict" }; return; }
  if (previous === props.ai.settings?.revision && discovery) props.ai.discovery = discovery;
}
async function save(mode: "normal" | "new" | "replace" = "normal") {
  const ai = props.ai, settings = ai.settings;
  if (!settings || ai.savingConfig || !supported.value || !validFormat.value || failed.value || stale.value || single.value && limits.value?.invalid) return false;
  const model = clone(draft.value), submitted = clone(model);
  const current = settings.models.find(m => m.id === selected.value);
  if (selected.value && (!current || !sameTarget(current, baseline.value))) { stale.value = true; return false; }
  if (change.value && (mode === "normal" || reviewed.value !== settings.revision)) {
    reviewed.value = settings.revision;
    return false;
  }
  if (duplicate.value || copying.value && !model.displayName?.trim()) return false;
  if (current && !change.value) {
    const totalChanged = model.budgets.totalOutputTokens !== baseline.value.budgets.totalOutputTokens;
    model.budgets = clone(current.budgets);
    model.purposeBudgets = clone(current.purposeBudgets);
    if (totalChanged) {
      if (submitted.budgets.totalOutputTokens === undefined) delete model.budgets.totalOutputTokens;
      else model.budgets.totalOutputTokens = submitted.budgets.totalOutputTokens;
    }
  }
  if (mode === "new") { model.id = crypto.randomUUID(); model.revision = 1; }
  if (!current && initializeReasoning.value) model.budgets = createInitialAiModelBudgets({ ...model.capabilities, outputIncludesReasoning: true });
  const entries = selected.value || copying.value ? [model] : batch.value?.valid ?? [];
  if (!entries.length) return false;
  const additions = entries.map((row, index) => {
    // Only the first manual row owns the advanced editor. A filtered or invalid
    // first row must never transfer its settings to the first successful item.
    const source = "useDefaults" in row && row.useDefaults ? blank(model.connectionId) : model;
    const item = { ...source, id: index ? crypto.randomUUID() : model.id, modelId: row.modelId.trim(), displayName: row.displayName?.trim() };
    if (!item.displayName) delete item.displayName;
    return item;
  });
  for (const item of additions) {
    const parsed = AiModelProfileSchema.safeParse(item);
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path;
      if (advanced.value && path?.[0] !== "modelId") advanced.value.open = true;
      ai.settingsIssue = { code: "invalid-configuration", field: String(path?.at(-1) ?? "modelId") };
      ai.savedNotice = false;
      return false;
    }
  }
  const replacing = !!current && mode !== "new";
  const models = replacing ? settings.models.map(m => m.id === model.id ? additions[0]! : m) : [...settings.models, ...additions];
  const bindings = current || copying.value || !single.value ? [] : unbound.value.filter(p => purposes.value.includes(p)).map(purpose => ({ purpose, modelProfileId: model.id, budgets: {} }));
  const saved = await ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, models,
    ...(copying.value ? { copyOf: copying.value } : {}), ...(mode === "replace" ? { replaceTarget: model.id } : {}),
    ...(bindings.length ? { bindings: [...settings.bindings, ...bindings] } : {}),
  });
  reviewed.value = undefined;
  if (!saved) { failed.value = ai.settingsIssue?.code === "revision-conflict"; return false; }
  const fresh = ai.settings?.models.find(m => m.id === model.id);
  if (!fresh) return false;
  if (!sameProjectSaveValue(submitted, draft.value)) {
    selected.value = fresh.id; baseline.value = clone(fresh); draft.value.revision = fresh.revision; return false;
  }
  editing.value = false;
  load(fresh.id);
  clearResult();
  await list.value?.locate(fresh.id, !replacing);
  return true;
}
defineExpose({ hasDraft, discard, open, save, scope, clearResult, locate: (id: string) => list.value?.locate(id) });
</script>
<template>
  <section v-if="ai.settings" class="ai-section ai-models" aria-labelledby="ai-models-title">
    <AiModelList ref="list" :inert="editing" :ai="ai" :provider="scope" :pending-connection="pendingConnection" :project-key="projectKey" :tested="tested" :dirty="modelDirty"
      @back="emit('back')" @create="id => edit('', false, false, id)" @edit="(id, custom) => edit(id, custom)" @copy="id => edit(id,false,true)"
      @test="test" @bindings="id => emit('bindings', id)" @budget="id => emit('budget', id)" @remove="id => emit('remove', 'model', id)"
      @connection="id => emit('connection', id)" @remove-connection="id => emit('remove', 'connection', id)" @credential="id => emit('remove', 'credential', id)" />
    <div v-if="ai.settings.connections.length" v-show="editing" class="ai-model-layer">
      <div ref="panel" role="dialog" aria-labelledby="ai-model-editor-title" class="ai-model-panel" :class="{ 'is-batch': !selected && !copying }">
        <div class="ai-card-head">
          <h3 id="ai-model-editor-title">{{ t(copying ? 'aiLibrary.copy' : selected ? 'aiLibrary.edit' : 'aiLibrary.add') }}</h3>
          <span v-if="connection" class="ai-muted">{{ connectionLabel(ai.settings, connection) }}</span>
          <span class="ai-head-spacer"></span>
          <button type="button" class="ai-btn-ghost ai-btn-icon" :aria-label="t('common.close')" @click="canSwitch() && discard()"><CloseOutlined /></button>
        </div>
        <div class="ai-model-scroll">
          <template v-if="reviewed !== undefined">
            <div class="ai-replacement" data-testid="model-review">
              <h4>{{ t("aiLibrary.review") }}</h4>
              <p>{{ t('aiLibrary.from') }} · {{ displayTarget(baseline) }}</p>
              <p>{{ t('aiLibrary.to') }} · {{ displayTarget(draft) }}</p>
              <p class="ai-note is-warn">{{ t('aiLibrary.reset') }}</p>
              <ul v-if="assigned.length || affectedProjects.length">
                <li v-for="b in assigned" :key="b.purpose">{{ t("aiSettings.purposes." + b.purpose) }}</li>
                <li v-for="b in affectedProjects" :key="b.projectKey + b.purpose">{{ b.projectKey === projectKey ? projectName : b.projectKey }} · {{ t("aiSettings.purposes." + b.purpose) }}</li>
              </ul>
              <p v-else>{{ t('aiMaintenance.noLinks') }}</p>
            </div>
          </template>
          <div v-show="reviewed === undefined" class="ai-model-form">
            <label v-show="!copying && (!scope || !!selected)">{{ t('aiSetup.serviceName') }}
              <select :value="draft.connectionId" data-testid="model-connection" :disabled="!!scope && !selected || !!copying" @change="chooseConnection">
                <option v-for="c in ai.settings.connections" :key="c.id" :value="c.id">{{ connectionLabel(ai.settings, c) }}</option>
              </select>
            </label>
            <p v-if="!ready" class="ai-note is-warn">{{ t(connection && hasCredential(connection) ? 'aiSetup.pendingConnection' : 'aiSetup.needKey') }}</p>
            <div v-if="selected || copying" class="ai-grid">
              <label>{{ t('aiSettings.modelId') }}<input v-model="draft.modelId" :readonly="!!copying" data-testid="model-id" maxlength="256" spellcheck="false"></label>
              <label>{{ t('aiLibrary.name') }}<input v-model="draft.displayName" data-testid="model-name" :placeholder="draft.modelId" maxlength="256"></label>
            </div>
            <AiModelBatch v-else :key="batchVersion" ref="batch" :ai="ai" :draft="draft" :default-protocol="defaults(draft.connectionId).protocol" :discoverable="canDiscover" :ready="ready" />
            <p v-if="duplicate || copying && !draft.displayName?.trim()" class="ai-field-error" role="alert">{{ t(copying ? 'aiLibrary.differentName' : 'aiLibrary.exists') }}</p>
            <template v-if="single">
              <AiModelLimits v-if="selected || copying" :key="batchVersion" ref="limits" :ai="ai" :draft="draft" :purpose="suggestedPurpose" :project-key="projectKey" :custom-context="customContext" />
              <div v-if="!selected && !copying && unbound.length" class="ai-purposes">
                <h4>{{ t('aiSetup.useFor') }}</h4>
                <div class="ai-check-row">
                  <label v-for="purpose in unbound" :key="purpose"><input v-model="purposes" type="checkbox" :value="purpose" :data-testid="'model-use-' + purpose">{{ t('aiSettings.purposes.' + purpose) }}</label>
                </div>
              </div>
            </template>
            <details v-if="!batch?.discovery" ref="advanced" class="ai-extra">
              <summary>{{ t(single ? 'aiLibrary.advanced' : 'aiLibrary.firstRow') }}<small>{{ t('aiOptions.protocol.' + draft.protocol) }}</small></summary>
              <AiModelLimits v-if="!selected && !copying" :key="batchVersion" ref="limits" :ai="ai" :draft="draft" />
        <div class="ai-grid">
          <label>{{ t('aiSettings.protocol') }}<select v-model="draft.protocol" :disabled="!!copying" data-testid="model-protocol" @change="changeProtocol">
            <option v-for="protocol in AiProtocolSchema.options" :key="protocol" :value="protocol" :disabled="!connection?.protocols.includes(protocol)">{{ t('aiOptions.protocol.' + protocol) }}</option>
          </select></label>
          <label>{{ t('aiSettings.structuredOutput') }}<select v-model="draft.structuredOutput" data-testid="model-format">
            <option v-for="format in formats" :key="format" :value="format">{{ t('aiOptions.output.' + format) }}</option>
          </select></label>
        </div>
        <p v-if="!validFormat" role="alert" class="ai-note is-warn">{{ t('aiSetup.badFormat') }}</p>
        <p v-if="!supported" role="alert" class="ai-note is-warn">{{ t('aiSetup.unsupported') }}</p>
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
            <label v-if="!selected && !copying" class="ai-check-row">{{ t('aiSettings.createReasoning') }}<input v-model="initializeReasoning" type="checkbox" data-testid="model-init-reasoning"></label>
          </fieldset>
          <label>{{ t('aiSettings.stableId') }}<input :value="draft.id" readonly></label>
          <p class="ai-long ai-mono ai-muted">{{ t('aiSettings.discoverUrl') }} · {{ connection?.baseUrl }}/models</p>
        <div class="ai-preview">
          <p class="ai-long ai-mono" data-testid="model-final-url">{{ t('aiSettings.finalUrl') }} · {{ connection?.baseUrl }}/{{ route(draft.protocol) }}</p>
          <p class="ai-hint">{{ t(canDiscover ? 'aiSettings.networkWarning' : 'aiSetup.manualWarning') }}</p>
        </div>

            </details>
            <p v-if="failed || stale" class="ai-note is-warn">{{ t(stale ? 'aiLibrary.stale' : 'aiLibrary.changed') }}</p>
          </div>
        </div>
        <div class="ai-btn-row ai-model-actions">
          <template v-if="reviewed !== undefined">
            <button type="button" data-testid="model-review-back" @click="reviewed = undefined">{{ t("aiLibrary.backEdit") }}</button>
            <span class="ai-head-spacer"></span>
            <button type="button" data-testid="model-save-new" @click="save('new')">{{ t("aiLibrary.asNew") }}</button>
            <button type="button" class="ai-btn-primary" data-testid="model-replace" @click="save('replace')">{{ t("aiLibrary.replace") }}</button>
          </template>
          <template v-else>
            <button v-if="selected" type="button" data-testid="model-probe" :title="t('aiLibrary.cost')" :disabled="ai.testing || modelDirty || !ready || !supported || !validFormat" @click="test(selected)">{{ t('aiSettings.probe') }}</button>
            <span v-if="tested === selected && ai.testResult === 'success'" role="status" data-testid="ai-test-ok" class="ai-capsule is-pass"><CheckCircleOutlined />{{ t('ai.testOk') }}</span>
            <span class="ai-head-spacer"></span>
            <button type="button" data-testid="model-cancel" :disabled="ai.savingConfig" @click="discard">{{ t('common.cancel') }}</button>
            <button v-if="failed && !stale" type="button" data-testid="model-recheck" @click="recheck">{{ t('aiLibrary.recheck') }}</button>
            <button type="button" class="ai-btn-primary" data-testid="model-save" :disabled="ai.savingConfig || !supported || !validFormat || !!duplicate || !!selected && (!modelDirty || !draft.modelId.trim()) || !!copying && !draft.displayName?.trim() || !!batch && !batch.valid.length || failed || stale || limits?.invalid" @click="save()">
              {{ selected || copying ? t('aiSettings.saveModel') : t('aiLibrary.addCount', { count: batch?.valid.length ?? 0 }) }}
            </button>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
