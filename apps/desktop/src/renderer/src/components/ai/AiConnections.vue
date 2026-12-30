<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DeleteOutlined, EditOutlined, ExclamationCircleOutlined, InboxOutlined, PlusOutlined, ReloadOutlined, WarningOutlined } from "@ant-design/icons-vue";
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
onBeforeUnmount(() => { props.ai.pendingConnectionAudienceId = null; });
const updateTemplate = computed(() => props.ai.catalog?.catalog.find(template => template.id === draft.value.templateSource?.id && template.revision !== draft.value.templateSource.revision));
const credentialState = computed(() => props.ai.settings?.connections.find(c => c.id === draft.value.id)?.credentialState);
const credentialClass = (state: string | undefined) => state === "available" ? "is-pass" : state === "missing" ? "is-warn" : state === "unavailable" ? "is-fail" : "is-info";
const authLabel = (kind: string) => kind === "api-key" ? "API Key" : kind === "none" ? t('aiSettings.noAuthentication') : "Bearer";
function load(id: string) {
  selected.value = id; key.value = "";
  const connection = props.ai.settings?.connections.find(c => c.id === id);
  if (connection) { const { credentialState: _state, ...safe } = connection; draft.value = JSON.parse(JSON.stringify(safe)); headerRows.value = Object.entries(connection.headers).map(([name, value]) => ({ name, value })); baseline.value = JSON.parse(JSON.stringify(currentValue())); }
}
function select(id: string) { if (id === selected.value || !leave()) return; load(id); }
function resetNew() {
  selected.value = ""; key.value = ""; changedAudience.value = false; headerRows.value = [];
  draft.value = { id: crypto.randomUUID(), revision: 1, name: "", owner: { kind: "personal" }, baseUrl: "", auth: { kind: "bearer" }, protocols: ["openai-chat-completions"], headers: {} };
  baseline.value = JSON.parse(JSON.stringify(currentValue()));
}
function newConnection() { if (leave()) resetNew(); }
function fromTemplate() {
  const template = props.ai.catalog?.catalog.find(value => value.id === templateId.value);
  if (!template || !leave()) return;
  resetNew();
  const { credentialRef: _ref, ...connection } = createAiConnectionFromTemplate(template, { id: draft.value.id, name: template.name });
  draft.value = connection; headerRows.value = Object.entries(connection.headers).map(([name, value]) => ({ name, value }));
}
function auth(event: Event) {
  const kind = (event.target as HTMLSelectElement).value;
  draft.value.auth = kind === "api-key" ? { kind, header: "x-api-key" } : kind === "none" ? { kind } : { kind: "bearer" };
}
function adoptTemplate() {
  const template = updateTemplate.value; if (!template || !leave()) return;
  const { credentialRef: _ref, ...connection } = createAiConnectionFromTemplate(template, { id: draft.value.id, name: draft.value.name });
  draft.value = { ...connection, revision: draft.value.revision, ...(draft.value.networkProfileId ? { networkProfileId: draft.value.networkProfileId } : {}) };
  headerRows.value = Object.entries(connection.headers).map(([name, value]) => ({ name, value }));
}
async function importFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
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
watch(() => props.ai.settings, settings => {
  if (!settings || initialized) return;
  initialized = true;
  if (settings.connections[0]) load(settings.connections[0].id); else resetNew();
}, { immediate: true });
function discard() { if (props.ai.savingConfig) return; if (selected.value) load(selected.value); else resetNew(); changedAudience.value = false; }
defineExpose({ hasDraft, discard });
async function save() {
  if (!props.ai.settings || props.ai.savingConfig) return;
  const id = draft.value.id;
  const submitted = JSON.parse(JSON.stringify(currentValue()));
  const rebind = audienceDirty.value;
  if (await props.ai.writeSettings({ operation: "connection", expectedRevision: props.ai.settings.revision, connection: submitted }) && draft.value.id === id) {
    const saved = props.ai.settings?.connections.find(c => c.id === id);
    if (!saved) return;
    const { credentialState: _state, ...safe } = saved;
    const unchanged = sameProjectSaveValue(currentValue(), submitted);
    selected.value = id; baseline.value = JSON.parse(JSON.stringify(safe)); changedAudience.value = Boolean(rebind);
    if (unchanged) { draft.value = JSON.parse(JSON.stringify(safe)); headerRows.value = Object.entries(safe.headers).map(([name, value]) => ({ name, value })); }
    else draft.value.revision = safe.revision;
  }
}
async function bind() {
  if (props.ai.savingConfig) return;
  if (!props.ai.settings || audienceDirty.value) { props.ai.settingsIssue = { code: "credential-audience-mismatch" }; return; }
  const submitted = key.value, id = draft.value.id;
  if (await props.ai.writeSettings({ operation: "credential", expectedRevision: props.ai.settings.revision, connectionId: id, value: submitted, mode: mode.value }) && draft.value.id === id && key.value === submitted) key.value = "";
}
</script>
<template>
  <section class="ai-section" aria-labelledby="ai-connections-title">
    <div class="ai-section-head">
      <h3 id="ai-connections-title" tabindex="-1">{{ t('aiSettings.connections') }}</h3>
      <span class="ai-card-count">{{ ai.settings?.connections.length ?? 0 }}</span>
      <span class="ai-head-spacer"></span>
      <button type="button" class="ai-btn-accent" data-testid="connection-new" @click="newConnection"><PlusOutlined />{{ t('aiSettings.newConnection') }}</button>
    </div>
    <div class="ai-card">
      <div class="ai-card-head">
        <h4>{{ t('aiSettings.templates') }}</h4>
        <span class="ai-head-spacer"></span>
        <button type="button" class="ai-btn-ghost" data-testid="catalog-reload" @click="ai.reloadCatalog()"><ReloadOutlined />{{ t('aiSettings.reloadCatalog') }}</button>
      </div>
      <div class="ai-grid">
        <label>{{ t('aiSettings.templates') }}<select v-model="templateId" data-testid="connection-template"><option value="">{{ t('aiSettings.manual') }}</option><option v-for="template in ai.catalog?.catalog" :key="template.id" :value="template.id">{{ template.name }}</option></select></label>
        <label>{{ t('aiSettings.importFile') }}<input type="file" accept=".json,application/json" data-testid="catalog-import-file" @change="importFile"></label>
      </div>
      <div class="ai-btn-row">
        <button type="button" data-testid="connection-from-template" @click="fromTemplate">{{ t('aiSettings.fromTemplate') }}</button>
      </div>
      <div v-if="ai.catalogPreview || ai.catalog" class="ai-catalog">
        <h4>{{ t('aiSettings.catalogDiff') }}</h4>
        <div class="ai-catalog-diff"><dl v-for="kind in ['added', 'updated', 'removed'] as const" :key="kind"><dt>{{ t(`aiSettings.${kind}`) }}</dt><dd><span v-if="!(ai.catalogPreview ?? ai.catalog)?.diff[kind].length">{{ t('aiSettings.noDiff') }}</span><ul v-else><li v-for="id in (ai.catalogPreview ?? ai.catalog)?.diff[kind]" :key="id">{{ id }}</li></ul></dd></dl></div>
        <div v-if="(ai.catalogPreview ?? ai.catalog)?.errors.length" class="ai-alert is-fail"><ExclamationCircleOutlined /><ul class="ai-list-plain"><li v-for="(error, index) in (ai.catalogPreview ?? ai.catalog)?.errors" :key="index">{{ error.file }} · {{ error.field }} · {{ t('aiSettings.errorCodes.invalid-catalog') }}</li></ul></div>
        <div v-if="ai.catalogImportInput" class="ai-btn-row">
          <label>{{ t('aiSettings.confirmConflicts') }}<input v-model="confirmConflicts" type="checkbox" data-testid="catalog-confirm-conflicts"></label>
          <button type="button" class="ai-btn-accent" data-testid="catalog-import-apply" @click="ai.applyCatalog(confirmConflicts)">{{ t('aiSettings.applyImport') }}</button>
        </div>
      </div>
    </div>
    <div class="ai-table-wrap">
      <table>
        <thead><tr>
          <th>{{ t('aiSettings.name') }}</th>
          <th>{{ t('ai.baseUrl') }}</th>
          <th>{{ t('aiSettings.auth') }}</th>
          <th>{{ t('aiSettings.protocol') }}</th>
          <th>{{ t('ai.apiKey') }}</th>
          <th class="ai-col-action">{{ t('aiSettings.action') }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="connection in ai.settings?.connections" :key="connection.id" :class="{ 'is-selected': connection.id === selected }">
            <td>
              <span class="ai-strong ai-long">{{ connection.name }}</span>
              <span class="ai-sub ai-num">{{ t('ai.revision') }} {{ connection.revision }}</span>
            </td>
            <td><span class="ai-mono ai-truncate ai-cell-url" :title="connection.baseUrl">{{ connection.baseUrl }}</span></td>
            <td><span class="ai-capsule is-muted">{{ authLabel(connection.auth.kind) }}</span></td>
            <td><span class="ai-chip-list"><span v-for="protocol in connection.protocols" :key="protocol" class="ai-chip" :title="protocol">{{ t(`aiOptions.protocol.${protocol}`) }}</span></span></td>
            <td><span class="ai-capsule" :class="credentialClass(connection.credentialState)">{{ t(`aiSettings.credential.${connection.credentialState}`) }}</span></td>
            <td class="ai-col-action"><button type="button" class="ai-btn-ghost ai-row-action" :data-testid="`connection-edit-${connection.id}`" @click="select(connection.id)"><EditOutlined />{{ t('aiSettings.edit') }}</button></td>
          </tr>
          <tr v-if="!ai.settings?.connections.length"><td colspan="6" class="ai-empty-cell"><InboxOutlined class="ai-empty-icon" /> {{ t('ai.none') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="ai-card">
      <div class="ai-card-head">
        <h4>{{ selected ? t('aiSettings.edit') : t('aiSettings.newConnection') }}</h4>
        <span class="ai-head-spacer"></span>
        <span v-if="configDirty" class="ai-capsule is-warn">{{ t('ai.unsavedDraft') }}</span>
      </div>
      <fieldset class="ai-fieldset">
        <legend>{{ t('aiSettings.groups.basics') }}</legend>
        <div class="ai-grid">
          <label>{{ t('aiSettings.name') }}<input v-model="draft.name" data-testid="connection-name"></label>
          <label>{{ t('ai.baseUrl') }}<input v-model="draft.baseUrl" data-testid="connection-url"></label>
          <label>{{ t('aiSettings.stableId') }}<input :value="draft.id" readonly></label>
        </div>
      </fieldset>
      <fieldset class="ai-fieldset">
        <legend>{{ t('aiSettings.auth') }}</legend>
        <div class="ai-grid">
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
      <fieldset class="ai-fieldset">
        <legend>{{ t('aiSettings.headers') }}</legend>
        <div v-for="(row, index) in headerRows" :key="index" class="ai-kv-row">
          <label class="ai-kv-cell">{{ t('aiSettings.name') }}<input v-model="row.name" :data-testid="`connection-header-name-${index}`"></label>
          <label class="ai-kv-cell">{{ t('aiSettings.headerValue') }}<input v-model="row.value" :data-testid="`connection-header-value-${index}`"></label>
          <button type="button" class="ai-btn-ghost ai-btn-danger ai-btn-icon ai-row-action" :aria-label="t('aiSettings.remove')" :title="t('aiSettings.remove')" @click="headerRows.splice(index, 1)"><DeleteOutlined /></button>
        </div>
        <button type="button" class="ai-btn-dashed" data-testid="connection-header-add" @click="headerRows.push({ name: '', value: '' })"><PlusOutlined />{{ t('aiSettings.addHeader') }}</button>
      </fieldset>
      <div v-if="changedAudience || audienceDirty" class="ai-alert is-warn"><WarningOutlined /><p role="alert">{{ t('aiSettings.rebind') }}</p></div>
      <div class="ai-btn-row">
        <button v-if="updateTemplate" type="button" class="ai-btn-accent" data-testid="connection-template-update" @click="adoptTemplate">{{ t('aiSettings.templateUpdate') }}</button>
        <button type="button" class="ai-btn-primary" data-testid="connection-save" :disabled="ai.savingConfig" @click="save">{{ t('aiSettings.saveConnection') }}</button>
        <button type="button" data-testid="connection-cancel" :disabled="ai.savingConfig" @click="discard">{{ t('common.cancel') }}</button>
      </div>
    </div>
    <div class="ai-card">
      <div class="ai-card-head">
        <h4 id="ai-credential-title" tabindex="-1">{{ t('aiSettings.groups.credential') }}</h4>
        <span class="ai-head-spacer"></span>
        <span v-if="credentialState" class="ai-capsule" :class="credentialClass(credentialState)">{{ t(`aiSettings.credential.${credentialState}`) }}</span>
      </div>
      <div class="ai-grid">
        <label>{{ t('ai.apiKey') }}<input v-model="key" type="password" autocomplete="new-password" data-testid="connection-key" :placeholder="t('ai.keySavedPlaceholder')"></label>
        <label>{{ t('aiSettings.credentialMode') }}<select v-model="mode" data-testid="credential-mode"><option value="persistent" :disabled="ai.settings?.backend === 'unavailable'">{{ t('aiSettings.persistent') }}</option><option value="session-only">{{ t('aiSettings.sessionOnly') }}</option></select></label>
      </div>
      <div v-if="ai.settings?.backend === 'unavailable'" class="ai-alert is-fail"><ExclamationCircleOutlined /><p role="alert">{{ t('aiSettings.secureUnavailable') }}</p></div>
      <div class="ai-btn-row">
        <button type="button" class="ai-btn-accent" data-testid="credential-save" :disabled="ai.savingConfig || Boolean(audienceDirty)" @click="bind">{{ t('aiSettings.bindCredential') }}</button>
      </div>
    </div>
  </section>
</template>
