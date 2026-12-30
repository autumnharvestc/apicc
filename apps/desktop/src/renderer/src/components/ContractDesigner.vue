<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import HttpBodyEditor from "./HttpBodyEditor.vue";
import { computed, toRaw } from "vue";
import { useI18n } from "vue-i18n";
import { PlusOutlined } from "@ant-design/icons-vue";
import { Input as AInput } from "ant-design-vue";
import type { ApiRequest, ComponentAsset, ModelAsset, MultipartEntry, ParameterBinding } from "@apitern/core";
import type { ParameterListKey, useEditorStore } from "../stores/editor.js";
import { invalidRequestDraft, type DesignControlDraft } from "../stores/design.js";
import { switchProtocolDraft } from "../stores/assetDrafts.js";
import { protocolBaseUrl } from "../lib/requestAddress.js";
import { commonOverrides } from "../stores/containerSettings.js";
import ParameterField from "./ParameterField.vue";
import ResponseEditor from "./ResponseEditor.vue";

const props = withDefaults(defineProps<{
  separateResponses?:boolean;
  editor: ReturnType<typeof useEditorStore>;
  assets?: { models: ModelAsset[]; components: ComponentAsset[] };
  draftScope: string;
  drafts: Record<string, DesignControlDraft>;
  readOnly?: boolean;
  api?: Pick<import("../../../shared/types.js").ApiccApi, "debugPickFile">;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
}>(), { assets: () => ({ models: [], components: [] }), readOnly: false });
const emit = defineEmits<{
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
}>();
const { t, locale } = useI18n();
const asset = computed(() => props.editor.api);
const request = computed(() => asset.value?.contract.request ?? null);
const parameterGroups = [
  { key: "pathParams", name: "path", location: "path" }, { key: "query", name: "query", location: "query" },
  { key: "headers", name: "header", location: "header" }, { key: "cookies", name: "cookie", location: "cookie" },
] as const;
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
const protocols = ["http", "websocket", "soap"] as const;
function forwardControlDraft(path: string, value: string, error: string | null) {
  emit("update:controlDraft", path, value, error);
}

function clearControlDrafts(prefix: string) {
  if (prefix) emit("clear:control-drafts", prefix);
}

function forwardMoveControlDrafts(fromPrefix: string, toPrefix: string) {
  emit("move:control-drafts", fromPrefix, toPrefix);
}

function parameterDraftScope(key: (typeof parameterGroups)[number]["key"], binding: ParameterBinding): string {
  return `${props.draftScope}.request.${key}.${binding.id}`;
}

function parameterComponents(location: (typeof parameterGroups)[number]["location"]): Extract<ComponentAsset, { kind: "parameter" }>[] {
  return props.assets.components.filter((item): item is Extract<ComponentAsset, { kind: "parameter" }> =>
    item.kind === "parameter" && item.definition.location === location);
}

const invalidRequest = computed(() => invalidRequestDraft(props.drafts, props.draftScope + ".request"));
function setProtocol(protocol: string) {
  if (props.readOnly || !asset.value || !request.value || !protocols.includes(protocol as (typeof protocols)[number]) || request.value.protocol === protocol) return;
  if (invalidRequest.value) return;
  const key=props.editor.activeKey;
  const session=key ? props.editor.sessions[key] : undefined;
  const prior = JSON.parse(JSON.stringify(request.value)) as ApiRequest;
  const common = {
    ...commonOverrides(prior),
    baseUrl: protocolBaseUrl(prior.baseUrl,protocol as ApiRequest["protocol"]), path: prior.path,
    pathParams: prior.pathParams, query: prior.query, headers: prior.headers, cookies: prior.cookies, auth: prior.auth,
  };
  let next: ApiRequest;
  if (protocol === "http") next = { protocol: "http", ...common, method: "GET", body: { kind: "none" } };
  else if (protocol === "websocket") next = { protocol: "websocket", ...common };
  else next = { protocol: "soap", ...common, method: "POST", envelope: "", soapAction: "" };
  asset.value.contract.request = session ? switchProtocolDraft(session.protocolDrafts, request.value, JSON.parse(session.snapshot).contract.request, next) : next;
}

function setName(value: string) {
  if (!props.readOnly && asset.value) asset.value.contract.metadata.name = value;
}

function groupBindings(key: (typeof parameterGroups)[number]["key"]): ParameterBinding[] {
  const current = request.value;
  return current ? current[key] : [];
}

function editParameterValue(key: ParameterListKey, binding: ParameterBinding, value: string) {
  if (request.value) props.editor.setParameterValue(request.value, key, binding, value);
}

function addParameter(key: (typeof parameterGroups)[number]["key"]) {
  if (props.readOnly || !request.value) return;
  groupBindings(key).push({ kind: "inline", id: crypto.randomUUID(), name: "", schema: { kind: "scalar", type: "string" }, required: false, enabled: true, description: "", value: "" });
}

function removeParameter(key: (typeof parameterGroups)[number]["key"], binding: ParameterBinding) {
  if (props.readOnly || !request.value) return;
  clearControlDrafts(parameterDraftScope(key, binding));
  const list = groupBindings(key);
  const index = list.indexOf(binding);
  if (index >= 0) list.splice(index, 1);
}

function bindParameter(key: (typeof parameterGroups)[number]["key"], index: number, componentId: string) {
  if (props.readOnly || !request.value) return;
  const list = groupBindings(key);
  const previous = list[index];
  if (!previous) return;
  const group = parameterGroups.find((item) => item.key === key)!;
  if (!componentId) {
    if (previous.kind !== "componentRef") return;
    clearControlDrafts(`${parameterDraftScope(key, previous)}.schema`);
    const component = parameterComponents(group.location).find((item) => item.id === previous.componentId);
    list.splice(index, 1, {
      kind: "inline",
      id: previous.id,
      name: component?.definition.name ?? "",
      schema: component ? structuredClone(toRaw(component.definition.schema)) : { kind: "scalar", type: "string" },
      required: component?.definition.required ?? false,
      enabled: previous.enabled !== false,
      description: component?.definition.description ?? "",
      ...(previous.value === undefined ? {} : { value: previous.value }),
    });
    return;
  }
  const component = parameterComponents(group.location).find((item) => item.id === componentId);
  if (!component || (previous.kind === "componentRef" && previous.componentId === componentId)) return;
  clearControlDrafts(`${parameterDraftScope(key, previous)}.schema`);
  list.splice(index, 1, {
    kind: "componentRef", id: previous.id, componentId: component.id, expectedKind: "parameter",
    ...(previous.value === undefined ? {} : { value: previous.value }), enabled: previous.enabled !== false,
  });
}


function setAuthKind(kind: string) {
  if (props.readOnly || !request.value) return;
  if (kind === "none") request.value.disableInheritedAuth = true;
  else delete request.value.disableInheritedAuth;
  if (kind === "none" || kind === "inherit") request.value.auth = { kind: "none" };
  else if (kind === "bearer") request.value.auth = { kind, token: { id: "", policy: "" } };
  else if (kind === "basic") request.value.auth = { kind, username: "", password: { id: "", policy: "" } };
  else if (kind === "apikey") request.value.auth = { kind, name: "", placement: "header", value: { id: "", policy: "" } };
  else if (kind === "componentRef") {
    const auth = props.assets?.components.find((item) => item.kind === "auth");
    if (auth) request.value.auth = { kind, componentId: auth.id, expectedKind: "auth" };
  }
}

function authComponents() {
  return props.assets?.components.filter((component) => component.kind === "auth") ?? [];
}
</script>

<template>
  <section v-if="asset && request" class="contract-designer" data-testid="contract-designer">
    <fieldset :disabled="readOnly" class="group">
      <legend>{{ t('design.metadata') }}</legend>
      <div class="group-body field-grid">
        <label class="field-wide"><span>{{ t('design.apiName') }}</span><a-input :value="asset.contract.metadata.name" :disabled="readOnly" data-testid="design-api-name" @update:value="setName" /></label>
        <label class="field-wide"><span>{{ t('design.description') }}</span><textarea v-model="asset.contract.metadata.description" :disabled="readOnly" data-testid="design-api-description" /></label>
        <RevisionLink kind="api" :asset-id="asset.contract.id" />
        <label><span>{{ t('design.version') }}</span><input v-model="asset.contract.metadata.version" :disabled="readOnly" data-testid="design-api-version" /></label>
        <label><span>{{ t('design.status') }}</span><select v-model="asset.contract.metadata.status" :disabled="readOnly" data-testid="design-api-status"><option value="draft">{{ t('desktopPresentation.status.draft') }}</option><option value="published">{{ t('desktopPresentation.status.published') }}</option><option value="deprecated">{{ t('desktopPresentation.status.deprecated') }}</option></select></label>
        <label><span>{{ t('design.tags') }}</span><input :value="asset.contract.metadata.tags.join(', ')" :disabled="readOnly" data-testid="design-api-tags" @change="asset.contract.metadata.tags = ($event.target as HTMLInputElement).value.split(',').map((tag) => tag.trim()).filter(Boolean)" /></label>
      </div>
    </fieldset>

    <fieldset class="group">
      <legend>{{ t('design.request') }}</legend>
      <div class="group-body">
        <fieldset :disabled="readOnly" class="field-grid contract-controls">
          <label><span>{{ t('design.protocol') }}</span><select :value="request.protocol" data-testid="design-protocol" :disabled="invalidRequest" :title="invalidRequest ? (locale==='zh-CN'?'请先修正或取消请求参数和正文中的修改':'Resolve pending edits in the request parameters or body first') : undefined" @change="setProtocol(($event.target as HTMLSelectElement).value)"><option v-for="protocol in protocols" :key="protocol" :value="protocol">{{ t(`protocol.${protocol}`) }}</option></select></label>
          <label v-if="request.protocol !== 'websocket'"><span>{{ t('editor.method') }}</span><select v-if="request.protocol === 'http'" v-model="request.method" data-testid="design-method"><option v-for="method in methods" :key="method" :value="method">{{ method }}</option></select><input v-else value="POST" disabled data-testid="design-method" /></label>
          <label><span>{{ t('editor.baseUrl') }}</span><input v-model="request.baseUrl" data-testid="design-base-url" /></label>
          <label><span>{{ t('editor.path') }}</span><input v-model="request.path" data-testid="design-path" /></label>
        </fieldset>

        <section v-for="group in parameterGroups" :key="group.key" class="sub-group">
          <header class="sub-head">
            <h4 class="sub-title">{{ t(`design.parameter.${group.name}`) }}</h4>
            <span class="count">{{ groupBindings(group.key).length }}</span>
          </header>
          <div class="rows">
            <ParameterField v-for="(binding, index) in groupBindings(group.key)" :key="binding.id"
              :binding="binding" :index="index" :location="group.location" :design-key="group.key"
              :models="assets.models" :components="parameterComponents(group.location)" :read-only="readOnly" :view-model="viewModel"
              :draft-scope="parameterDraftScope(group.key, binding) + '.schema'" :drafts="drafts"
              @update:value="editParameterValue(group.key, binding, $event)" @bind="bindParameter(group.key, index, $event)"
              @remove="removeParameter(group.key, binding)"
              @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="forwardMoveControlDrafts" />
            <p v-if="!groupBindings(group.key).length" class="rows-empty">{{ t('desktopPresentation.empty') }}</p>
          </div>
          <button type="button" class="row-add" :disabled="readOnly" :data-testid="`design-add-parameter-${group.key}`" @click="addParameter(group.key)"><PlusOutlined /> {{ t('editor.addRow') }}</button>
        </section>

        <fieldset :disabled="readOnly" class="sub-group auth contract-controls">
          <header class="sub-head"><h4 class="sub-title">{{ t('editor.auth') }}</h4></header>
          <div class="field-grid">
            <label><span>{{ t('design.authKind') }}</span>
              <select :value="request.auth.kind === 'none' && !request.disableInheritedAuth ? 'inherit' : request.auth.kind"
                data-testid="design-auth-kind" @change="setAuthKind(($event.target as HTMLSelectElement).value)">
                <option value="inherit">{{ locale === 'zh-CN' ? '继承上级' : 'Inherit' }}</option>
                <option v-for="kind in ['none','bearer','basic','apikey','componentRef']" :key="kind" :value="kind">{{ t('desktopPresentation.auth.' + kind) }}</option>
              </select>
            </label>
            <template v-if="request.auth.kind === 'bearer'">
              <label><span>{{ t('design.secretReference') }}</span><input v-model="request.auth.token.id" data-testid="design-auth-secret-ref" /></label>
              <label><span>{{ t('design.secretPolicy') }}</span><input v-model="request.auth.token.policy" /></label>
            </template>
            <template v-else-if="request.auth.kind === 'basic'">
              <label><span>{{ t('design.username') }}</span><input v-model="request.auth.username" /></label>
              <label><span>{{ t('design.secretReference') }}</span><input v-model="request.auth.password.id" data-testid="design-auth-secret-ref" /></label>
              <label><span>{{ t('design.secretPolicy') }}</span><input v-model="request.auth.password.policy" /></label>
            </template>
            <template v-else-if="request.auth.kind === 'apikey'">
              <label><span>{{ t('design.apiKeyName') }}</span><input v-model="request.auth.name" /></label>
              <label><span>{{ t('design.apiKeyPlacement') }}</span><select v-model="request.auth.placement"><option value="header">header</option><option value="query">query</option></select></label>
              <label><span>{{ t('design.secretReference') }}</span><input v-model="request.auth.value.id" data-testid="design-auth-secret-ref" /></label>
              <label><span>{{ t('design.secretPolicy') }}</span><input v-model="request.auth.value.policy" /></label>
            </template>
            <template v-else-if="request.auth.kind === 'componentRef'">
              <label><span>{{ t('design.authComponent') }}</span><select v-model="request.auth.componentId"><option v-for="component in authComponents()" :key="component.id" :value="component.id">{{ component.name }}</option></select></label>
            </template>
          </div>
          <p v-if="request.auth.kind === 'componentRef'" class="note">{{ t('design.structuralOnly') }}</p>
        </fieldset>

        <section v-if="request.protocol === 'http'" class="sub-group body">
          <header class="sub-head">
            <h4 class="sub-title">{{ t('editor.body') }}</h4>
            <span class="chip chip-muted">{{ t(`contract.body.${request.body.kind}`) }}</span>
          </header>
          <HttpBodyEditor design :api="props.api" :request="request" :models="assets.models" :read-only="readOnly" :view-model="viewModel"
            :draft-scope="draftScope+'.request.body'" :drafts="drafts" @update:control-draft="forwardControlDraft"
            @clear:control-drafts="clearControlDrafts" @move:control-drafts="forwardMoveControlDrafts" />
        </section>

        <section v-else-if="request.protocol === 'websocket'" class="sub-group body">
          <label class="stack"><span>{{ t('protocol.message') }}</span><textarea :disabled="readOnly" v-model="request.message" class="code-area" data-testid="design-websocket-message" /></label>
        </section>

        <section v-else class="sub-group body">
          <label class="stack"><span>{{ t('protocol.envelope') }}</span><textarea :disabled="readOnly" v-model="request.envelope" class="code-area" data-testid="design-soap-envelope" /></label>
          <div class="field-grid">
            <label><span>{{ t('protocol.soapAction') }}</span><input :disabled="readOnly" v-model="request.soapAction" /></label>
          </div>
        </section>
      </div>
    </fieldset>

    <ResponseEditor v-if="!separateResponses"
      :responses="asset.contract.responses"
      :assets="assets"
      :context-key="draftScope"
      :draft-scope="`${draftScope}.responses`"
      :drafts="drafts"
      :read-only="readOnly"
      :view-model="viewModel"
      @update:control-draft="forwardControlDraft"
      @clear:control-drafts="clearControlDrafts"
      @move:control-drafts="forwardMoveControlDrafts"
    />
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
fieldset.contract-controls { border: none; margin: 0; padding: 0; }
.contract-designer { display: grid; min-width: 0; padding-bottom: 12px; font-size: var(--font-size-md); color: var(--text); }
.group { display: block; min-width: 0; margin: 0; padding: 14px 0; border: 0; border-top: 1px solid var(--divider); }
.group:first-child { border-top: 0; padding-top: 0; }
.group > legend { padding: 0; margin-bottom: 10px; font-size: var(--font-size-md); font-weight: 600; color: var(--text); }
.group-body { display: grid; gap: 12px; min-width: 0; }
.sub-group { display: grid; gap: 8px; min-width: 0; padding-top: 12px; border-top: 1px solid var(--divider); }
.sub-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 22px; }
.sub-title { margin: 0; font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.count { font-size: var(--font-size-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.field-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  gap: 10px 12px;
  min-width: 0;
}
.field-grid > label, .stack { display: grid; gap: 4px; min-width: 0; }
.field-grid > label > span, .stack > span { font-size: var(--font-size-xs); font-weight: 600; color: var(--text-muted); }
.field-wide { grid-column: 1 / -1; }
input, select, textarea { min-width: 0; max-width: 100%; box-sizing: border-box; }
.rows { display: grid; grid-template-columns: minmax(0,1fr); min-width: 0; }
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--radius-full);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}
.chip-muted { border: 1px solid var(--border); background: var(--bg); color: var(--text-muted); }
.chip-warn { background: var(--warn-weak); color: var(--warn); }
.rows-empty {
  margin: 0;
  padding: 8px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}
.code-area {
  min-height: 120px;
  max-height: 320px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}
.note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.5; }
button.row-add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  box-shadow: none;
}
button.row-add:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
button.row-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
button.row-add:disabled { opacity: .5; cursor: not-allowed; }
</style>
