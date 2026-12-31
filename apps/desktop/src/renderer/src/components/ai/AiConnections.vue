<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ArrowLeftOutlined, DeleteOutlined, ExclamationCircleOutlined, PlusOutlined, ReloadOutlined, WarningOutlined } from "@ant-design/icons-vue";
import type { AiProviderTemplate } from "@apitern/core/schema";
import { hasCredential } from "../../ai/settings.js";
import type { AiStore } from "../../stores/ai.js";
import { AiPublicConnectionSchema } from "../../../../shared/ai/contract.js";
import { AiProtocolSchema } from "@apitern/core/schema";
import { createAiConnectionFromTemplate } from "@apitern/core/ai/catalog";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
const props = defineProps<{ ai: AiStore }>();
const { t } = useI18n();
const selected = ref("");
const draft = ref(AiPublicConnectionSchema.parse({ id: crypto.randomUUID(), revision: 1, name: "new", owner: { kind: "personal" }, baseUrl: "https://example.test", auth: { kind: "bearer" }, protocols: ["openai-chat-completions"], headers: {} }));
const key = ref("");
const mode = ref<"persistent" | "session-only">("persistent");
const templateId = ref("");
const confirmConflicts = ref(false);
const headerRows = ref<{ name: string; value: string }[]>([]);
const changedAudience = ref(false);
const baseline = ref<unknown>(null);
let initialized = false;
const currentValue = () => ({ ...draft.value, headers: Object.fromEntries(headerRows.value.map(row => [row.name, row.value])) });
const configDirty = computed(() => !sameProjectSaveValue(currentValue(), baseline.value));
const hasDraft = () => configDirty.value || key.value.length > 0;
function leave() { return !props.ai.savingConfig && (!hasDraft() || window.confirm(t('aiDraft.confirmDiscard'))); }
const audienceDirty = computed(() => { const old = props.ai.settings?.connections.find(c => c.id === selected.value); return old && (draft.value.baseUrl !== old.baseUrl || JSON.stringify(draft.value.auth) !== JSON.stringify(old.auth)); });
watch(audienceDirty, dirty => { props.ai.pendingConnectionAudienceId = dirty ? selected.value : null; }, { immediate: true });
watch(() => JSON.stringify([draft.value.id, draft.value.baseUrl.replace(/\/+$/, ""), draft.value.auth]), () => {
  key.value = "";
}, { flush: "sync" });
onBeforeUnmount(() => {
  props.ai.pendingConnectionAudienceId = null;
  props.ai.beginCatalogImport();
});
const updateTemplate = computed(() => props.ai.catalog?.catalog.find(template => template.id === draft.value.templateSource?.id && template.revision !== draft.value.templateSource.revision));
const selectedName = computed(() => props.ai.settings?.connections.find(c => c.id === selected.value)?.name);
const credentialState = computed(() => props.ai.settings?.connections.find(c => c.id === draft.value.id)?.credentialState);
const credentialClass = (state: string | undefined) => state === "available" ? "is-pass" : state === "missing" ? "is-warn" : state === "unavailable" ? "is-fail" : "is-info";
const authLabel = (kind: string) => kind === "api-key" ? "API Key" : kind === "none" ? t('aiSettings.noAuthentication') : "Bearer";
function load(id: string) {
  if (extra.value) extra.value.open = false;
  selected.value = id; key.value = ""; selectedPreset.value = ""; changedAudience.value = false; retrySetup.value = false; validation.value = null;
  const connection = props.ai.settings?.connections.find(c => c.id === id);
  mode.value = connection?.credentialState === "session-only" ? "session-only" : "persistent";
  if (connection) { const { credentialState: _state, ...safe } = connection; draft.value = JSON.parse(JSON.stringify(safe)); headerRows.value = Object.entries(connection.headers).map(([name, value]) => ({ name, value })); baseline.value = JSON.parse(JSON.stringify(currentValue())); }
}
function resetNew() {
  if (extra.value) extra.value.open = false;
  mode.value = "persistent";
  selected.value = ""; key.value = ""; selectedPreset.value = ""; suggested.value = null; retrySetup.value = false; validation.value = null; changedAudience.value = false; headerRows.value = [];
  draft.value = { id: crypto.randomUUID(), revision: 1, name: "", owner: { kind: "personal" }, baseUrl: "", auth: { kind: "bearer" }, protocols: ["openai-chat-completions"], headers: {} };
  baseline.value = JSON.parse(JSON.stringify(currentValue()));
}
const editing = ref(false);
const catalogOpen = ref(false);
const filter = ref("");
const matches = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return props.ai.settings?.connections.filter(c => !q || c.name.toLowerCase().includes(q) || c.baseUrl.toLowerCase().includes(q)) ?? [];
});
const modelCount = (id: string) => props.ai.settings?.models.filter(m => m.connectionId === id).length ?? 0;
function closeCatalog() {
  catalogOpen.value = false;
  props.ai.beginCatalogImport();
  confirmConflicts.value = false;
}
function newConnection() {
  if (!leave()) return false;
  editing.value = true;
  resetNew();
  cleanFeedback();
  return true;
}
function backToList() { if (leave()) cancel(); }
function cancel() { discard(); emit("cancel"); }
function list() { editing.value = false; closeCatalog(); }
function fromTemplate() {
  const template = props.ai.catalog?.catalog.find(value => value.id === templateId.value);
  if (!template || !leave()) return;
  resetNew();
  cleanFeedback();
  fillTemplate(template);
  editing.value = true;
  closeCatalog();
}
function auth(event: Event) {
  const kind = (event.target as HTMLSelectElement).value;
  if (kind === 'none') key.value = '';
  draft.value.auth = kind === "api-key" ? { kind, header: "x-api-key" } : kind === "none" ? { kind } : { kind: "bearer" };
}
function adoptTemplate() {
  const template = updateTemplate.value; if (!template || !leave()) return;
  load(selected.value);
  cleanFeedback();
  const { credentialRef: _ref, ...connection } = createAiConnectionFromTemplate(template, { id: draft.value.id, name: draft.value.name });
  draft.value = { ...connection, revision: draft.value.revision, ...(draft.value.networkProfileId ? { networkProfileId: draft.value.networkProfileId } : {}) };
  headerRows.value = Object.entries(connection.headers).map(([name, value]) => ({ name, value }));
}
async function importFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0]; if (!file) return;
  input.value = "";
  confirmConflicts.value = false;
  const generation = props.ai.beginCatalogImport();
  try {
    const text = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsText(file); });
    if (generation !== props.ai.catalogImportGeneration) return;
    await props.ai.previewCatalog({ file: file.name, document: JSON.parse(text) }, generation);
  } catch (error) {
    if (generation === props.ai.catalogImportGeneration) { props.ai.settingsFailure(error); if (props.ai.settingsIssue) props.ai.settingsIssue.file = file.name; }
  }
}
const emit = defineEmits<{ models: [connectionId: string, creating?: boolean]; remove: [connectionId: string]; cancel: [] }>();
const presets = computed(() => props.ai.catalog?.catalog ?? []);
const selectedPreset = ref("");
const retrySetup = ref(false);
const validation = ref<"name" | "baseUrl" | "protocols" | "headers" | "auth" | "value" | null>(null);
const extra = ref<HTMLDetailsElement>();
const authRequired = computed(() => draft.value.auth.kind !== "none");
const ready = computed(() => {
  const c = props.ai.settings?.connections.find(c => c.id === selected.value);
  return !!c && hasCredential(c);
});
const keyBlocked = computed(() => mode.value === "persistent" && props.ai.settings?.backend !== "available");
const linked = computed(() => props.ai.settings?.models.filter(m => m.connectionId === selected.value) ?? []);
const invalidProtocols = computed(() => linked.value.filter(m => !draft.value.protocols.includes(m.protocol)));
const disallowedHeaderRows = computed(() => {
  const names = headerRows.value.map(row => row.name.trim().toLowerCase());
  return new Set(names).size !== names.length;
});
function cleanFeedback() {
  validation.value = null;
  props.ai.savedNotice = false;
  props.ai.testResult = null;
  props.ai.discovery = null;
  if (!props.ai.configLoading) { props.ai.settingsIssue = null; props.ai.error = null; }
}
function open(id: string) {
  if (!props.ai.settings?.connections.some(c => c.id === id)) return false;
  if (id !== selected.value) {
    if (!leave()) return false;
    load(id);
    cleanFeedback();
  }
  editing.value = true;
  catalogOpen.value = false;
  return true;
}
function choosePreset(id: string) {
  const template = presets.value.find(item => item.id === id);
  if (id === selectedPreset.value || props.ai.savingConfig) return;
  // A preset is a draft too. Only a pristine suggestion can be replaced without prompting.
  if (hasDraft() && (key.value || !sameProjectSaveValue(currentValue(), suggested.value)) && !leave()) return;
  resetNew();
  cleanFeedback();
  if (!template) return;
  fillTemplate(template);
  suggested.value = JSON.parse(JSON.stringify(currentValue()));
}
const suggested = ref<unknown>();
function fillTemplate(template: AiProviderTemplate) {
  const { credentialRef: _ref, ...connection } = createAiConnectionFromTemplate(template, { id: draft.value.id, name: template.name });
  draft.value = connection;
  setProtocol(template.defaultProtocol);
  selectedPreset.value = template.id;
  headerRows.value = Object.entries(connection.headers).map(([name, value]) => ({ name, value }));
}
function setProtocol(protocol: typeof draft.value.protocols[number]) {
  draft.value.protocols = [protocol, ...draft.value.protocols.filter(p => p !== protocol)];
}
function invalid(field: NonNullable<typeof validation.value>) {
  validation.value = field;
  props.ai.savedNotice = false;
  props.ai.settingsIssue = { code: "invalid-configuration", field };
  if (extra.value && ["protocols", "headers", "auth"].includes(field)) extra.value.open = true;
}
async function save() {
  const ai = props.ai;
  if (!ai.settings || ai.savingConfig) return;
  const id = draft.value.id;
  const creating = !selected.value;
  const rebind = audienceDirty.value;
  const submitted = JSON.parse(JSON.stringify(currentValue()));
  const secret = key.value;
  const storage = mode.value;
  const parsed = AiPublicConnectionSchema.safeParse(submitted);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(e => e.path[0]);
    return invalid(fields.includes("baseUrl") ? "baseUrl" : fields.includes("headers") ? "headers" :
      fields.includes("auth") ? "auth" : fields.includes("protocols") ? "protocols" : "name");
  }
  if (disallowedHeaderRows.value) return invalid('headers');
  if (invalidProtocols.value.length) return invalid('protocols');
  if (creating && authRequired.value && secret && (!secret.trim() || secret.length > 16384 || keyBlocked.value)) return invalid("value");
  validation.value = null;
  if (!await ai.writeSettings({ operation: "connection", expectedRevision: ai.settings.revision, connection: submitted }) || draft.value.id !== id) return;
  const saved = ai.settings.connections.find(c => c.id === id);
  // The host returns a fresh read. Never carry a secret across an intervening destination change.
  if (!saved || saved.baseUrl !== parsed.data.baseUrl || !sameProjectSaveValue(saved.auth, parsed.data.auth)) {
    key.value = "";
    ai.savedNotice = false;
    ai.settingsIssue = { code: "revision-conflict" };
    if (saved) load(saved.id);
    else resetNew();
    return;
  }
  const { credentialState: _state, ...safe } = saved;
  const unchanged = sameProjectSaveValue(currentValue(), submitted);
  selected.value = id;
  baseline.value = JSON.parse(JSON.stringify(safe));
  changedAudience.value = Boolean(rebind);
  if (!unchanged) { draft.value.revision = safe.revision; return; }
  draft.value = JSON.parse(JSON.stringify(safe));
  headerRows.value = Object.entries(safe.headers).map(([name, value]) => ({ name, value }));
  if (!creating || key.value !== secret || mode.value !== storage) return;
  if (!authRequired.value) { editing.value = false; emit("models", id, true); return; }
  retrySetup.value = true;
  if (secret) await bind();
}
async function bind() {
  const ai = props.ai;
  if (ai.savingConfig || !ai.settings || !selected.value || !authRequired.value) return;
  if (audienceDirty.value) { ai.settingsIssue = { code: "credential-audience-mismatch" }; return; }
  if (!key.value.trim() || key.value.length > 16384 || keyBlocked.value) return invalid("value");
  const submitted = key.value, id = selected.value;
  validation.value = null;
  if (!await ai.writeSettings({ operation: "credential", expectedRevision: ai.settings.revision, connectionId: id, value: submitted, mode: mode.value })) return;
  if (draft.value.id !== id || key.value !== submitted) return;
  key.value = "";
  changedAudience.value = false;
  if (retrySetup.value && !configDirty.value) {
    retrySetup.value = false;
    editing.value = false;
    emit("models", id, true);
  }
}
const blockedId = computed(() => hasDraft() ? selected.value : undefined);
async function saveDrafts() {
  if (configDirty.value) await save();
  if (key.value && !configDirty.value && !props.ai.settingsIssue) await bind();
  return !hasDraft() && !props.ai.settingsIssue;
}
defineExpose({ hasDraft, discard, open, blockedId, list, newConnection, saveDrafts });
function discard() {
  if (props.ai.savingConfig) return;
  if (selected.value) load(selected.value);
  else if (props.ai.settings?.connections.length) load(props.ai.settings.connections[0]!.id);
  else resetNew();
  cleanFeedback();
  list();
}
watch(() => props.ai.settings, settings => {
  if (!settings || initialized) return;
  initialized = true;
  if (settings.connections[0]) load(settings.connections[0].id);
  else { resetNew(); editing.value = true; }
}, { immediate: true });
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-connections-title">
    <div class="ai-section-head">
      <button v-if="catalogOpen" type="button" class="ai-btn-ghost" data-testid="ai-templates-back" @click="closeCatalog"><ArrowLeftOutlined />{{ t('aiSetup.back') }}</button>
      <button v-else-if="editing" type="button" class="ai-btn-ghost" data-testid="ai-providers-back" @click="backToList"><ArrowLeftOutlined />{{ t('aiSetup.list') }}</button>
      <h3 id="ai-connections-title" tabindex="-1">{{ t(catalogOpen ? 'aiSettings.templates' : editing ? selected ? 'aiSetup.editProvider' : 'aiSetup.newProvider' : 'aiSetup.list') }}</h3>
      <span class="ai-head-spacer"></span>
      <button v-show="!catalogOpen" type="button" class="ai-btn-ghost" data-testid="ai-provider-templates" @click="catalogOpen = true">{{ t('aiSettings.templates') }}</button>
      <button v-show="!editing && !catalogOpen" type="button" class="ai-btn-primary" data-testid="connection-new" @click="newConnection"><PlusOutlined />{{ t('aiSetup.newProvider') }}</button>
    </div>
    <div v-show="!editing && !catalogOpen" data-testid="ai-provider-list" class="ai-provider-list">
      <div v-if="ai.settings?.connections.length" class="ai-inline">
        <input v-model="filter" data-testid="ai-provider-filter" type="search" :aria-label="t('aiSetup.search')" :placeholder="t('aiSetup.search')">
        <button v-if="filter" type="button" class="ai-btn-ghost" data-testid="ai-provider-clear" @click="filter = ''">{{ t('aiSetup.clear') }}</button>
      </div>
      <div v-if="matches.length" class="ai-table-wrap">
        <table>
          <thead><tr><th>{{ t('aiSetup.providerTitle') }}</th><th>{{ t('aiSetup.keyStatus') }}</th><th>{{ t('ai.model') }}</th><th class="ai-col-action">{{ t('aiSettings.action') }}</th></tr></thead>
          <tbody>
            <tr v-for="c in matches" :key="c.id">
              <td>
                <button type="button" class="ai-provider-name" :title="c.name" @click="emit('models', c.id)">{{ c.name }}</button>
                <span class="ai-sub ai-mono" :title="c.baseUrl">{{ c.baseUrl }}</span>
              </td>
              <td><span class="ai-capsule" :class="c.auth.kind === 'none' ? 'is-muted' : credentialClass(c.credentialState)">{{ c.auth.kind === 'none' ? authLabel('none') : t('aiSettings.credential.' + c.credentialState) }}</span></td>
              <td><button type="button" class="ai-btn-ghost" :data-testid="'ai-provider-models-' + c.id" @click="emit('models', c.id, !modelCount(c.id))">
                {{ modelCount(c.id) ? t('aiSetup.seeModels', {count: modelCount(c.id)}) : t('aiSetup.addModel') }}
              </button></td>
              <td class="ai-col-action">
                <button type="button" class="ai-btn-ghost" :data-testid="'connection-edit-' + c.id" @click="open(c.id)">{{ t('aiSettings.edit') }}</button>
                <button type="button" class="ai-btn-ghost ai-btn-danger" :data-testid="'ai-provider-remove-' + c.id" @click="emit('remove', c.id)">{{ t('aiSettings.remove') }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="ai-blank">{{ t(filter ? 'aiSetup.noMatch' : 'aiSetup.emptyProviders') }}</p>
    </div>
    <div v-show="editing && !catalogOpen" data-testid="ai-provider-editor" class="ai-card ai-provider-editor">
      <div v-if="!selected" class="ai-presets">
        <h4>{{ t('aiSetup.provider') }}</h4>
        <div class="ai-choices">
          <button v-for="preset in presets" :key="preset.id" type="button" :data-testid="'ai-preset-' + preset.id"
            :aria-pressed="selectedPreset === preset.id" :title="preset.baseUrl" @click="choosePreset(preset.id)">{{ preset.name }}</button>
          <button type="button" data-testid="ai-preset-custom" :aria-pressed="!selectedPreset" @click="choosePreset('')">{{ t('aiSetup.custom') }}</button>
        </div>
      </div>
      <div v-else class="ai-card-head">
        <h4>{{ selectedName }}</h4>
        <span class="ai-capsule" :class="credentialClass(credentialState)">{{ authRequired ? t('aiSettings.credential.' + credentialState) : authLabel('none') }}</span>
        <span class="ai-head-spacer"></span>
        <button v-if="ready" type="button" class="ai-btn-accent" data-testid="connection-models" :disabled="configDirty || !!key" @click="emit('models', selected)">{{ linked.length ? t('aiSetup.seeModels', { count: linked.length }) : t('aiSetup.addModel') }}</button>
      </div>
      <div class="ai-grid ai-connection-grid">
        <label>{{ t('aiSetup.connectionTitle') }}
          <input v-model="draft.name" :placeholder="t('aiSetup.nameExample')" :aria-invalid="validation === 'name'" data-testid="connection-name">
        </label>
        <label>{{ t('ai.baseUrl') }}
          <input v-model.trim="draft.baseUrl" data-testid="connection-url" :placeholder="t('ai.baseUrlPlaceholder')" :aria-invalid="validation === 'baseUrl'" spellcheck="false">
          <span v-if="validation === 'baseUrl'" class="ai-field-error">{{ t('aiSetup.urlHelp') }}</span>
        </label>
      </div>
      <div v-if="changedAudience || audienceDirty" class="ai-alert is-warn"><WarningOutlined /><p role="alert">{{ t('aiSettings.rebind') }}</p></div>
      <div v-if="authRequired" class="ai-grid ai-key-grid">
        <label id="ai-credential-title">{{ t('ai.apiKey') }}
          <input v-model="key" type="password" autocomplete="new-password" data-testid="connection-key" :aria-invalid="validation === 'value'"
            :placeholder="ready && !audienceDirty ? t('ai.keySavedPlaceholder') : t('aiSetup.enterKey')">
        </label>
        <label>{{ t('aiSettings.credentialMode') }}
          <select v-model="mode" data-testid="credential-mode">
            <option value="persistent" :disabled="ai.settings?.backend === 'unavailable'">{{ t('aiSettings.persistent') }}</option>
            <option value="session-only">{{ t('aiSettings.sessionOnly') }}</option>
          </select>
        </label>
        <button v-if="selected" type="button" :class="!ready ? 'ai-btn-primary' : 'ai-btn-accent'" data-testid="credential-save"
          :disabled="ai.savingConfig || Boolean(audienceDirty) || !key.trim() || keyBlocked" @click="bind">{{ t(ready ? 'aiSetup.replaceKey' : 'aiSetup.bindKey') }}</button>
      </div>
      <p v-if="authRequired && keyBlocked" role="alert" class="ai-note is-warn">{{ t('aiSettings.secureUnavailable') }}</p>
      <p v-if="authRequired && retrySetup && !ready" class="ai-note is-warn">{{ t('aiSetup.keyMissing') }}</p>
      <details ref="extra" class="ai-extra">
        <summary>{{ t('aiSetup.connectionAdvanced') }}<small>{{ authLabel(draft.auth.kind) }} · {{ draft.protocols.map(p => t('aiOptions.protocol.' + p)).join(' / ') }}</small></summary>
      <fieldset class="ai-fieldset">
        <legend>{{ t('aiSettings.auth') }}</legend>
        <div class="ai-grid">
          <label>{{ t('aiLibrary.protocol') }}<select :value="draft.protocols[0]" data-testid="connection-default-protocol" @change="setProtocol(($event.target as HTMLSelectElement).value as typeof draft.protocols[number])"><option v-for="p in AiProtocolSchema.options" :key="p" :value="p">{{ t('aiOptions.protocol.' + p) }}</option></select></label>
          <label>{{ t('aiSettings.auth') }}<select :value="draft.auth.kind" data-testid="connection-auth" @change="auth"><option value="bearer">Bearer</option><option value="api-key">API Key</option><option value="none">{{ t('aiSettings.noAuthentication') }}</option></select></label>
          <label v-if="draft.auth.kind === 'api-key'">{{ t('aiSettings.authHeader') }}<input v-model="draft.auth.header" data-testid="connection-auth-header"></label>
        </div>
        <div class="ai-check-row">
          <label v-for="protocol in AiProtocolSchema.options" :key="protocol">{{ t(`aiOptions.protocol.${protocol}`) }}<input v-model="draft.protocols" type="checkbox" :value="protocol" :data-testid="`connection-protocol-${protocol}`"></label>
        </div>
        <div class="ai-check-row">
          <label>{{ t('aiSettings.insecureLocal') }}<input v-model="draft.insecureLocalTest" type="checkbox" data-testid="connection-insecure-local"></label>
        </div>
      </fieldset>
      <p v-if="invalidProtocols.length" class="ai-note is-fail">{{ t('aiSetup.protocolInUse', { models: invalidProtocols.map(m => m.modelId).join(', ') }) }}</p>
      <fieldset class="ai-fieldset">
        <legend>{{ t('aiSettings.headers') }}</legend>
        <div v-for="(row, index) in headerRows" :key="index" class="ai-kv-row">
          <label class="ai-kv-cell">{{ t('aiSettings.name') }}<input v-model="row.name" :data-testid="`connection-header-name-${index}`"></label>
          <label class="ai-kv-cell">{{ t('aiSettings.headerValue') }}<input v-model="row.value" :data-testid="`connection-header-value-${index}`"></label>
          <button type="button" class="ai-btn-ghost ai-btn-danger ai-btn-icon ai-row-action" :aria-label="t('aiSettings.remove')" :title="t('aiSettings.remove')" @click="headerRows.splice(index, 1)"><DeleteOutlined /></button>
        </div>
        <button type="button" class="ai-btn-dashed" data-testid="connection-header-add" @click="headerRows.push({ name: '', value: '' })"><PlusOutlined />{{ t('aiSettings.addHeader') }}</button>
      </fieldset>

        <label>{{ t('aiSettings.stableId') }}<input :value="draft.id" readonly></label>
      </details>
      <div class="ai-btn-row ai-submit">
        <span v-if="configDirty" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
        <span class="ai-head-spacer"></span>
        <button v-if="updateTemplate" type="button" class="ai-btn-accent" data-testid="connection-template-update" @click="adoptTemplate">{{ t('aiSettings.templateUpdate') }}</button>
        <button type="button" data-testid="connection-cancel" :disabled="ai.savingConfig" @click="cancel">{{ t('common.cancel') }}</button>
        <button type="button" class="ai-btn-primary" data-testid="connection-save"
          :disabled="ai.savingConfig || (!selected && authRequired && !!key && keyBlocked) || (!!selected && !configDirty)" @click="save">
          {{ !selected && (!authRequired || key) ? t('aiLibrary.saveAndAdd') : t('aiSettings.saveConnection') }}
        </button>
      </div>
    </div>
    <div v-show="catalogOpen" class="ai-card ai-templates">
      <div class="ai-card-head">
        <h4>{{ t('aiSetup.catalog') }}</h4>
        <span class="ai-head-spacer"></span>
        <button type="button" class="ai-btn-ghost" data-testid="catalog-reload" @click="ai.reloadCatalog()"><ReloadOutlined />{{ t('aiSettings.reloadCatalog') }}</button>
      </div>
      <div class="ai-grid">
        <label>{{ t('aiSettings.templates') }}<select v-model="templateId" data-testid="connection-template"><option value="">{{ t('aiSettings.manual') }}</option><option v-for="template in ai.catalog?.catalog" :key="template.id" :value="template.id">{{ template.name }}</option></select></label>
        <label>{{ t('aiSettings.importFile') }}<input type="file" accept=".json,application/json" data-testid="catalog-import-file" @change="importFile"><span v-if="ai.catalogImportInput" class="ai-long">{{ ai.catalogImportInput.file }}</span></label>
      </div>
      <div class="ai-btn-row">
        <button type="button" data-testid="connection-from-template" :disabled="!templateId" @click="fromTemplate">{{ t('aiSettings.fromTemplate') }}</button>
      </div>
      <div v-if="ai.catalogPreview || ai.catalog?.errors.length || ai.catalog?.diff.updated.length || ai.catalog?.diff.removed.length" class="ai-catalog">
        <h4>{{ t('aiSettings.catalogDiff') }}</h4>
        <div class="ai-catalog-diff"><dl v-for="kind in ['added', 'updated', 'removed'] as const" :key="kind"><dt>{{ t(`aiSettings.${kind}`) }}</dt><dd><span v-if="!(ai.catalogPreview ?? ai.catalog)?.diff[kind].length">{{ t('aiSettings.noDiff') }}</span><ul v-else><li v-for="id in (ai.catalogPreview ?? ai.catalog)?.diff[kind]" :key="id">{{ id }}</li></ul></dd></dl></div>
        <div v-if="(ai.catalogPreview ?? ai.catalog)?.errors.length" class="ai-alert is-fail"><ExclamationCircleOutlined /><ul class="ai-list-plain"><li v-for="(error, index) in (ai.catalogPreview ?? ai.catalog)?.errors" :key="index">{{ error.file }} · {{ error.field }} · {{ t('aiSettings.errorCodes.invalid-catalog') }}</li></ul></div>
        <div v-if="ai.catalogImportInput" class="ai-btn-row">
          <label>{{ t('aiSettings.confirmConflicts') }}<input v-model="confirmConflicts" type="checkbox" data-testid="catalog-confirm-conflicts"></label>
          <button type="button" class="ai-btn-accent" data-testid="catalog-import-apply" @click="ai.applyCatalog(confirmConflicts)">{{ t('aiSettings.applyImport') }}</button>
        </div>
      </div>
      <button v-if="ai.catalogPreview" type="button" data-testid="catalog-cancel" @click="ai.beginCatalogImport()">{{ t('common.cancel') }}</button>
    </div>
  </section>
</template>
