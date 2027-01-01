<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CheckCircleOutlined, CloseOutlined } from "@ant-design/icons-vue";
import { AiModelProfileSchema } from "@apitern/core/schema";
import { type AiTask, modelImpact, impactLabel } from "../../ai/routing.js";
import { supportsModelDiscovery } from "../../../../shared/ai/discovery.js";
import AiProfileFields from "./AiProfileFields.vue";
import type { AiModelProfile, AiPurpose } from "@apitern/core";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { sameTarget, modelName } from "../../../../shared/ai/modelChanges.js";
import { connectionLabel, hasCredential, modelDefaults } from "../../ai/settings.js";
import type { AiStore } from "../../stores/ai.js";
import AiModelList from "./AiModelList.vue";
import AiModelBatch from "./AiModelBatch.vue";
import AiModelLimits from "./AiModelLimits.vue";

const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiPurpose; suggestionTask?: AiTask; pendingConnection?: string; projectKey?: string; projectName?: string; returnBindings?: boolean }>();
const emit = defineEmits<{ connection: [id?: string]; bindings: [id: string]; budget: [id: string]; back: []; resumeBindings: []; remove: [action: "model" | "connection" | "credential", id: string] }>();
const { t, locale } = useI18n();
const list = ref<InstanceType<typeof AiModelList>>();
const batch = ref<InstanceType<typeof AiModelBatch>>();
const limits = ref<InstanceType<typeof AiModelLimits>>();
const panel = ref<HTMLElement>();
const advanced = ref<HTMLDetailsElement>();
const adding = ref(false);
const addingTo = ref("");
const returningToBatch = ref(false);
const scope = ref("");
const editing = ref(false);
const copying = ref("");
const selected = ref("");
const customContext = ref(false);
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
const canDiscover = computed(() => connection.value && supportsModelDiscovery(connection.value));
const modelDirty = computed(() => !sameProjectSaveValue(draft.value, baseline.value));
const hasDraft = () => modelDirty.value || !!batch.value?.hasDraft();
const reviewed = ref<number>();
const stale = ref(false);
const failed = ref(false);
const tested = ref("");
const batchVersion = ref(0);
const change = computed(() => !!selected.value && !sameTarget(draft.value, baseline.value));
const assigned = computed(() => props.ai.settings?.bindings.filter(b => b.modelProfileId === selected.value) ?? []);
const affectedProjects = computed(() => props.ai.settings?.projectOverrides.filter(row => row.modelProfileId
  ? row.modelProfileId === selected.value : assigned.value.some(b => b.purpose === row.purpose)) ?? []);
const routeImpact = computed(() => props.ai.settings ? modelImpact(props.ai.settings,selected.value).filter(item=>["default","workflow","stress","dataset","extract"].includes(item.usage)) : []);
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
  draft.value = model ? clone(model) : blank(connectionId);
  if (copy) { draft.value.id = crypto.randomUUID(); draft.value.revision = 1; delete draft.value.displayName; }
  baseline.value = clone(draft.value);
  batchVersion.value++;
  if (advanced.value) advanced.value.open = false;
}
function canSwitch() {
  return !props.ai.savingConfig && (!hasDraft() || window.confirm(t("aiDraft.confirmDiscard")));
}
function edit(id: string, custom = false, copy = false, connectionId?: string, park = false) {
  if (!park && !canSwitch()) return false;
  clearResult();
  returningToBatch.value = park;
  adding.value = !id || park;
  if (!id) addingTo.value = connectionId || props.ai.settings?.connections[0]?.id || "";
  load(id, connectionId || undefined, copy);
  customContext.value = custom;
  editing.value = !!id;
  props.ai.savedNotice = false;
  props.ai.error = null;
  props.ai.settingsIssue = null;
  if (!id) void nextTick(() => batch.value?.focus(batch.value.focusId));
  else void nextTick(() => panel.value?.querySelector<HTMLInputElement>(custom ? '[data-testid="model-limit-context"]' : copy ? '[data-testid="model-name"]' : '[data-testid="model-id"]')?.focus());
  return true;
}
function open(connectionId?: string, modelId?: string, creating = false) {
  if (scope.value === (connectionId ?? "") && !modelId && !creating) return true;
  if (modelId || creating) {
    if (!edit(modelId ?? "", false, false, connectionId)) return false;
  } else {
    if (!canSwitch()) return false;
    editing.value = false;
    adding.value = false; returningToBatch.value = false;
    load(props.ai.settings?.models.find(m => !connectionId || m.connectionId === connectionId)?.id ?? "", connectionId);
    clearResult();
  }
  scope.value = connectionId ?? "";
  return true;
}
function finish(id: string, created = false) {
  const resume = returningToBatch.value;
  adding.value = resume;
  returningToBatch.value = false;
  editing.value = false; clearResult(); load(id);
  if(resume) void nextTick(() => batch.value?.focus(batch.value.focusId));
  else if (props.returnBindings) emit("resumeBindings");
  else void list.value?.locate(id, created);
}
function discard() {
  if (props.ai.savingConfig) return;
  clearResult();
  const id = selected.value || copying.value;
  if (returningToBatch.value) { finish(id); return; }
  adding.value = false;
  editing.value = false;
  load(id || props.ai.settings?.models.find(m => !scope.value || m.connectionId === scope.value)?.id || "", scope.value || undefined);
  props.ai.settingsIssue = null;
  props.ai.error = null;
  if (props.returnBindings) emit("resumeBindings");
  else void list.value?.locate(id);
}
const probed = ref("");
async function testProvider(id: string) {
  const target = service(id);
  if (!target || !hasCredential(target) || !supportsModelDiscovery(target) || props.pendingConnection===id || props.ai.pendingConnectionAudienceId===id || hasDraft()) return;
  probed.value = id; tested.value = "";
  await props.ai.runAuxiliary("connection",id);
}
async function discover(id:string) {
  if (!edit("",false,false,id)) return;
  await nextTick();
  await batch.value?.discover();
}
async function test(id: string) {
  const target = props.ai.settings?.models.find(m => m.id === id);
  if (!target || !service(target.connectionId) || !hasCredential(service(target.connectionId)!) ||
    props.pendingConnection === target.connectionId || props.ai.pendingConnectionAudienceId === target.connectionId || hasDraft()) return;
  tested.value = id; probed.value = "";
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
  if (!hasDraft() && !props.ai.savingConfig && !editing.value && !adding.value) {
    load(settings.models.find(m => m.id === selected.value)?.id ?? settings.models[0]?.id ?? "", scope.value || undefined);
  }
}, { immediate: true });
watch([() => JSON.stringify(props.ai.catalog?.catalog), () => props.pendingConnection], () => {
  if (props.ai.discovery || props.ai.testResult || props.ai.activeOperationId) clearResult();
});
watch([() => draft.value.id, () => draft.value.connectionId, () => draft.value.modelId.trim(), () => draft.value.protocol], ([id], [previous]) => {
  if (id !== previous || !modelDirty.value) return;
  reviewed.value = undefined;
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
  if (adding.value && !editing.value) return batch.value?.save() ?? false;
  const ai = props.ai, settings = ai.settings;
  if (!settings || ai.savingConfig || !supported.value || !validFormat.value || failed.value || stale.value || limits.value?.invalid) return false;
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
  model.modelId = model.modelId.trim();
  if (model.displayName?.trim()) model.displayName = model.displayName.trim();
  else delete model.displayName;
  const additions = [model];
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
  const saved = await ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, models,
    ...(copying.value ? { copyOf: copying.value } : {}), ...(mode === "replace" ? { replaceTarget: model.id } : {}),
  });
  reviewed.value = undefined;
  if (!saved) { failed.value = ai.settingsIssue?.code === "revision-conflict"; return false; }
  const fresh = ai.settings?.models.find(m => m.id === model.id);
  if (!fresh) return false;
  if (!sameProjectSaveValue(submitted, draft.value)) {
    selected.value = fresh.id; baseline.value = clone(fresh); draft.value.revision = fresh.revision; return false;
  }
  finish(fresh.id,!replacing);
  return true;
}
defineExpose({ hasDraft, discard, open, save, scope, clearResult, locate: (id: string) => list.value?.locate(id) });
</script>
<template>
  <section v-if="ai.settings" class="ai-section ai-models" aria-labelledby="ai-models-title">
    <AiModelList v-show="!adding" :return-bindings="returnBindings" @resume-bindings="emit('resumeBindings')" ref="list" :inert="editing" :probed="probed" @probe="testProvider" @discover="discover" :ai="ai" :provider="scope" :pending-connection="pendingConnection" :project-key="projectKey" :tested="tested" :dirty="modelDirty"
      @back="emit('back')" @create="id => edit('', false, false, id)" @edit="(id, custom) => edit(id, custom)" @copy="id => edit(id,false,true)"
      @test="test" @bindings="id => emit('bindings', id)" @budget="id => emit('budget', id)" @remove="id => emit('remove', 'model', id)"
      @connection="id => emit('connection', id)" @remove-connection="id => emit('remove', 'connection', id)" @credential="id => emit('remove', 'credential', id)" />
    <AiModelBatch v-if="adding" v-show="!editing" ref="batch" :ai="ai" :suggestion-task="suggestionTask ?? suggestedPurpose"
      :provider-id="addingTo" :fixed="!!scope" :pending-connection="pendingConnection" @cancel="discard" @saved="id => finish(id,true)" @edit="id=>edit(id,false,false,undefined,true)" />
    <div v-if="ai.settings.connections.length && (!adding || editing)" v-show="editing" class="ai-model-layer" @keydown.esc.stop.prevent="!modelDirty || canSwitch() ? discard() : undefined">
      <div ref="panel" role="dialog" aria-labelledby="ai-model-editor-title" class="ai-model-panel">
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
              <ul v-if="assigned.length || affectedProjects.length || routeImpact.length">
                <li v-for="(row,n) in routeImpact" :key="'route'+n">{{ row.projectKey ? (row.projectKey===projectKey ? projectName : row.projectKey.slice(-8))+' · ':'' }}{{ impactLabel(row.usage,locale.startsWith('en'),!!row.projectKey) }}</li>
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
            <p v-if="duplicate || copying && !draft.displayName?.trim()" class="ai-field-error" role="alert">{{ t(copying ? 'aiLibrary.differentName' : 'aiLibrary.exists') }}</p>
            <AiModelLimits :key="batchVersion" ref="limits" :ai="ai" :draft="draft" :purpose="suggestedPurpose" :project-key="projectKey" :custom-context="customContext" />
            <details ref="advanced" class="ai-extra">
              <summary>{{ t('aiLibrary.advanced') }}<small>{{ t('aiOptions.protocol.' + draft.protocol) }}</small></summary>
              <AiProfileFields :draft="draft" :connection="connection" :copying="!!copying" @protocol="changeProtocol" />
          <label>{{ t('aiSettings.stableId') }} }}<input :value="draft.id" readonly></label>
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
            <small v-if="selected && !tested" class="ai-muted ai-long">{{ connection?.name }} · {{ draft.modelId }} · {{ t('aiLibrary.cost') }}</small>
            <button v-if="selected" type="button" data-testid="model-probe" :title="t('aiLibrary.cost')" :disabled="ai.testing || modelDirty || !ready || !supported || !validFormat" @click="test(selected)">{{ locale.startsWith("en") ? "Test model" : "测试模型" }}</button>
            <span v-if="tested === selected && ai.testResult === 'success'" role="status" data-testid="ai-test-ok" class="ai-capsule is-pass"><CheckCircleOutlined />{{ t('ai.testOk') }}</span>
            <span class="ai-head-spacer"></span>
            <button type="button" data-testid="model-cancel" :disabled="ai.savingConfig" @click="discard">{{ t('common.cancel') }}</button>
            <button v-if="failed && !stale" type="button" data-testid="model-recheck" @click="recheck">{{ t('aiLibrary.recheck') }}</button>
            <button type="button" class="ai-btn-primary" data-testid="model-save" :disabled="ai.savingConfig || !supported || !validFormat || !!duplicate || !!selected && (!modelDirty || !draft.modelId.trim()) || !!copying && !draft.displayName?.trim() || failed || stale || limits?.invalid" @click="save()">
              {{ t('aiSettings.saveModel') }}
            </button>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
