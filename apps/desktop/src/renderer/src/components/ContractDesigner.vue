<script setup lang="ts">
import { computed, toRaw } from "vue";
import { useI18n } from "vue-i18n";
import { DeleteOutlined, PlusOutlined, WarningOutlined } from "@ant-design/icons-vue";
import { Input as AInput } from "ant-design-vue";
import type { ApiRequest, ComponentAsset, ModelAsset, MultipartEntry, ParameterBinding } from "@apicc/core";
import type { SchemaNode } from "@apicc/core/schema";
import type { ParameterListKey, useEditorStore } from "../stores/editor.js";
import type { DesignControlDraft } from "../stores/design.js";
import { commonOverrides } from "../stores/containerSettings.js";
import SchemaEditor from "./SchemaEditor.vue";
import ResponseEditor from "./ResponseEditor.vue";

const props = withDefaults(defineProps<{
  editor: ReturnType<typeof useEditorStore>;
  assets?: { models: ModelAsset[]; components: ComponentAsset[] };
  draftScope: string;
  drafts: Record<string, DesignControlDraft>;
  readOnly?: boolean;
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
const bodyKinds = ["none", "json", "xml", "text", "graphql", "urlencoded", "multipart", "binary"] as const;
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

function parameterComponentName(location: (typeof parameterGroups)[number]["location"], componentId: string): string {
  return parameterComponents(location).find((item) => item.id === componentId)?.name ?? componentId;
}

function parameterComponentMissing(location: (typeof parameterGroups)[number]["location"], componentId: string): boolean {
  return !parameterComponents(location).some((item) => item.id === componentId);
}

/** 参数行上的类型胶囊：结构类型 + 标量类型或模型名，便于整行扫读。 */
function schemaBadge(schema: SchemaNode | undefined): string {
  if (!schema) return "";
  const kind = t(`contract.schemaKindValue.${schema.kind}`);
  if (schema.kind === "scalar") return `${kind} · ${schema.type}`;
  if (schema.kind === "modelRef") {
    const model = props.assets.models.find((item) => item.id === schema.modelId);
    return model ? `${kind} · ${model.name}` : kind;
  }
  return kind;
}

function newId(): string {
  return crypto.randomUUID();
}

function setProtocol(protocol: string) {
  if (props.readOnly || !asset.value || !request.value || !protocols.includes(protocol as (typeof protocols)[number]) || request.value.protocol === protocol) return;
  const prior = request.value;
  clearControlDrafts(`${props.draftScope}.request.body`);
  const common = {
    ...commonOverrides(prior),
    baseUrl: prior.baseUrl, path: prior.path,
    pathParams: prior.pathParams, query: prior.query, headers: prior.headers, cookies: prior.cookies, auth: prior.auth,
  };
  let next: ApiRequest;
  if (protocol === "http") next = { protocol: "http", ...common, method: "GET", body: { kind: "none" } };
  else if (protocol === "websocket") next = { protocol: "websocket", ...common };
  else next = { protocol: "soap", ...common, method: "POST", envelope: "", soapAction: "" };
  asset.value.contract.request = next;
}

function setName(value: string) {
  if (!props.readOnly && asset.value) asset.value.contract.metadata.name = value;
}

function setBodyKind(kind: string) {
  if (props.readOnly || request.value?.protocol !== "http") return;
  const bodyKind = kind as (typeof bodyKinds)[number];
  if (!bodyKinds.includes(bodyKind) || request.value.body.kind === bodyKind) return;
  clearControlDrafts(`${props.draftScope}.request.body`);
  switch (bodyKind) {
    case "none": request.value.body = { kind: bodyKind }; break;
    case "json": case "xml": case "text": request.value.body = { kind: bodyKind, content: "" }; break;
    case "graphql": request.value.body = { kind: bodyKind, query: "", variables: "" }; break;
    case "urlencoded": request.value.body = { kind: bodyKind, fields: [] }; break;
    case "multipart": request.value.body = { kind: bodyKind, entries: [] }; break;
    case "binary": request.value.body = { kind: bodyKind, file: { path: "" }, contentType: "application/octet-stream" }; break;
  }
}

function setBodySchema(value: SchemaNode | undefined) {
  if (props.readOnly || request.value?.protocol !== "http") return;
  const body = request.value.body;
  if (body.kind === "json" || body.kind === "xml" || body.kind === "text") {
    if (value) body.schema = value;
    else {
      clearControlDrafts(`${props.draftScope}.request.body.schema`);
      delete body.schema;
    }
  }
}

function groupBindings(key: (typeof parameterGroups)[number]["key"]): ParameterBinding[] {
  const current = request.value;
  return current ? current[key] : [];
}

function editParameterValue(key: ParameterListKey, binding: ParameterBinding, event: Event) {
  if (request.value) props.editor.setParameterValue(request.value, key, binding, (event.target as HTMLInputElement).value);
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

function setParameterEnabled(binding: ParameterBinding, event: Event) {
  if (props.readOnly) return;
  binding.enabled = (event.target as HTMLInputElement).checked;
}

function setMultipartEntryKind(index: number, kind: string) {
  if (props.readOnly || request.value?.protocol !== "http" || request.value.body.kind !== "multipart") return;
  if (kind !== "text" && kind !== "file") return;
  const previous = request.value.body.entries[index];
  if (!previous || previous.kind === kind) return;
  const next: MultipartEntry = kind === "file"
    ? { kind, id: previous.id, name: previous.name, file: { path: "" }, filename: "", contentType: "application/octet-stream", enabled: previous.enabled }
    : { kind, id: previous.id, name: previous.name, value: "", enabled: previous.enabled };
  request.value.body.entries.splice(index, 1, next);
}

function addBodyEntry(body: Extract<ApiRequest, { protocol: "http" }>['body']): void {
  if (props.readOnly) return;
  if (body.kind === "urlencoded") body.fields.push({ id: newId(), name: "", value: "", enabled: true });
  else if (body.kind === "multipart") body.entries.push({ kind: "text", id: newId(), name: "", value: "", enabled: true });
}

function removeBodyEntry(index: number): void {
  if (props.readOnly || request.value?.protocol !== "http") return;
  const body = request.value.body;
  if (body.kind === "urlencoded") body.fields.splice(index, 1);
  else if (body.kind === "multipart") body.entries.splice(index, 1);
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
        <label><span>{{ t('design.version') }}</span><input v-model="asset.contract.metadata.version" :disabled="readOnly" data-testid="design-api-version" /></label>
        <label><span>{{ t('design.status') }}</span><select v-model="asset.contract.metadata.status" :disabled="readOnly" data-testid="design-api-status"><option value="draft">{{ t('desktopPresentation.status.draft') }}</option><option value="published">{{ t('desktopPresentation.status.published') }}</option><option value="deprecated">{{ t('desktopPresentation.status.deprecated') }}</option></select></label>
        <label><span>{{ t('design.tags') }}</span><input :value="asset.contract.metadata.tags.join(', ')" :disabled="readOnly" data-testid="design-api-tags" @change="asset.contract.metadata.tags = ($event.target as HTMLInputElement).value.split(',').map((tag) => tag.trim()).filter(Boolean)" /></label>
      </div>
    </fieldset>

    <fieldset :disabled="readOnly" class="group">
      <legend>{{ t('design.request') }}</legend>
      <div class="group-body">
        <div class="field-grid">
          <label><span>{{ t('design.protocol') }}</span><select :value="request.protocol" data-testid="design-protocol" @change="setProtocol(($event.target as HTMLSelectElement).value)"><option v-for="protocol in protocols" :key="protocol" :value="protocol">{{ t(`protocol.${protocol}`) }}</option></select></label>
          <label v-if="request.protocol !== 'websocket'"><span>{{ t('editor.method') }}</span><select v-if="request.protocol === 'http'" v-model="request.method" data-testid="design-method"><option v-for="method in methods" :key="method" :value="method">{{ method }}</option></select><input v-else value="POST" disabled data-testid="design-method" /></label>
          <label><span>{{ t('editor.baseUrl') }}</span><input v-model="request.baseUrl" data-testid="design-base-url" /></label>
          <label><span>{{ t('editor.path') }}</span><input v-model="request.path" data-testid="design-path" /></label>
        </div>

        <section v-for="group in parameterGroups" :key="group.key" class="sub-group">
          <header class="sub-head">
            <h4 class="sub-title">{{ t(`design.parameter.${group.name}`) }}</h4>
            <span class="count">{{ groupBindings(group.key).length }}</span>
          </header>
          <div class="rows">
            <div v-for="(binding, index) in groupBindings(group.key)" :key="binding.id" class="parameter-row">
              <div class="parameter-line">
                <label class="check"><input :checked="binding.enabled !== false" type="checkbox" :data-testid="`design-parameter-enabled-${group.key}-${index}`" :aria-label="t('design.enabled')" :title="t('design.enabled')" @change="setParameterEnabled(binding, $event)" /></label>
                <select class="ref-select" :value="binding.kind === 'componentRef' ? binding.componentId : ''" :data-testid="`design-parameter-component-${group.key}-${index}`" :disabled="readOnly" :aria-label="t('design.parameter.reference')" @change="bindParameter(group.key, index, ($event.target as HTMLSelectElement).value)">
                  <option value="">{{ t('contract.inlineParameter') }}</option>
                  <option v-for="component in parameterComponents(group.location)" :key="component.id" :value="component.id">{{ component.name }}</option>
                </select>
                <template v-if="binding.kind === 'inline'">
                  <input v-model="binding.name" class="name-input" :placeholder="t('design.parameter.name')" :data-testid="`design-parameter-name-${group.key}-${index}`" />
                  <span class="type-badge">{{ schemaBadge(binding.schema) }}</span>
                  <label class="check"><input v-model="binding.required" type="checkbox" :data-testid="`design-parameter-required-${group.key}-${index}`" />{{ t('contract.required') }}</label>
                  <input v-model="binding.description" class="desc-input" :placeholder="t('design.description')" :data-testid="`design-parameter-description-${group.key}-${index}`" />
                </template>
                <template v-else>
                  <span class="ref-name">{{ parameterComponentName(group.location, binding.componentId) }}</span>
                  <span v-if="parameterComponentMissing(group.location, binding.componentId)" class="chip chip-warn"><WarningOutlined /> {{ t('contract.missingComponent') }}</span>
                </template>
                <input :value="binding.value ?? ''" class="value-input" :placeholder="t('design.parameter.value')" :data-testid="`design-parameter-value-${group.key}-${index}`"
                  @input="editParameterValue(group.key, binding, $event)" />
                <button type="button" class="icon-button" :disabled="readOnly" :aria-label="t('design.parameter.remove')" :title="t('design.parameter.remove')" @click="removeParameter(group.key, binding)"><DeleteOutlined /></button>
              </div>
              <template v-if="binding.kind === 'inline'">
                <SchemaEditor :model-value="binding.schema" :models="assets.models" :read-only="readOnly" :draft-scope="`${parameterDraftScope(group.key, binding)}.schema`" :drafts="drafts" @update:model-value="binding.schema = $event || { kind: 'scalar', type: 'string' }" @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="forwardMoveControlDrafts" />
              </template>
            </div>
            <p v-if="!groupBindings(group.key).length" class="rows-empty">{{ t('desktopPresentation.empty') }}</p>
          </div>
          <button type="button" class="row-add" :disabled="readOnly" :data-testid="`design-add-parameter-${group.key}`" @click="addParameter(group.key)"><PlusOutlined /> {{ t('editor.addRow') }}</button>
        </section>

        <section class="sub-group auth">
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
        </section>

        <section v-if="request.protocol === 'http'" class="sub-group body">
          <header class="sub-head">
            <h4 class="sub-title">{{ t('editor.body') }}</h4>
            <span class="chip chip-muted">{{ t(`contract.body.${request.body.kind}`) }}</span>
          </header>
          <div class="field-grid">
            <label><span>{{ t('editor.bodyKind') }}</span><select :value="request.body.kind" data-testid="design-body-kind" @change="setBodyKind(($event.target as HTMLSelectElement).value)"><option v-for="kind in bodyKinds" :key="kind" :value="kind">{{ t(`contract.body.${kind}`) }}</option></select></label>
          </div>
          <label v-if="request.body.kind === 'json' || request.body.kind === 'xml' || request.body.kind === 'text' || request.body.kind === 'urlencoded' || request.body.kind === 'multipart'">
            <input v-model="request.body.required" type="checkbox" :disabled="readOnly" data-testid="design-body-required" />
            {{ locale === 'zh-CN' ? '请求体必填' : 'Request body required' }}
          </label>
          <template v-if="request.body.kind === 'json' || request.body.kind === 'xml' || request.body.kind === 'text'">
            <label class="stack"><span>{{ t('design.bodyContent') }}</span><textarea v-model="request.body.content" class="code-area" data-testid="design-body-content" /></label>
            <SchemaEditor :model-value="request.body.schema" :models="assets.models" :read-only="readOnly" :view-model="viewModel" :draft-scope="`${draftScope}.request.body.schema`" :drafts="drafts" @update:model-value="setBodySchema" @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="forwardMoveControlDrafts" />
          </template>
          <template v-else-if="request.body.kind === 'graphql'">
            <div class="field-grid">
              <label class="field-wide"><span>{{ t('design.graphqlQuery') }}</span><textarea v-model="request.body.query" class="code-area" /></label>
              <label class="field-wide"><span>{{ t('design.graphqlVariables') }}</span><textarea v-model="request.body.variables" class="code-area" /></label>
              <label><span>{{ t('design.graphqlOperationName') }}</span><input v-model="request.body.operationName" data-testid="design-graphql-operation-name" /></label>
            </div>
          </template>
          <template v-else-if="request.body.kind === 'binary'">
            <div class="field-grid">
              <label><span>{{ t('design.filePath') }}</span><input v-model="request.body.file.path" /></label>
              <label><span>{{ t('design.contentType') }}</span><input v-model="request.body.contentType" /></label>
            </div>
          </template>
          <template v-else-if="request.body.kind === 'urlencoded'">
            <div class="rows">
              <div v-for="(field, index) in request.body.fields" :key="field.id" class="entry-row">
                <input v-model="field.name" class="name-input" :data-testid="`design-body-urlencoded-name-${index}`" :placeholder="t('design.parameter.name')" />
                <input v-model="field.value" class="value-input" :data-testid="`design-body-urlencoded-value-${index}`" :placeholder="t('design.parameter.value')" />
                <label class="check"><input v-model="field.enabled" type="checkbox" :data-testid="`design-body-urlencoded-enabled-${index}`" :aria-label="t('design.enabled')" :title="t('design.enabled')" /></label>
                <button type="button" class="icon-button" :aria-label="t('common.delete')" :title="t('common.delete')" @click="removeBodyEntry(index)"><DeleteOutlined /></button>
              </div>
              <p v-if="!request.body.fields.length" class="rows-empty">{{ t('desktopPresentation.empty') }}</p>
            </div>
            <button type="button" class="row-add" data-testid="design-body-add-entry" @click="addBodyEntry(request.body)"><PlusOutlined /> {{ t('editor.addRow') }}</button>
          </template>
          <template v-else-if="request.body.kind === 'multipart'">
            <div class="rows">
              <div v-for="(entry, index) in request.body.entries" :key="entry.id" class="entry-row">
                <select :value="entry.kind" :data-testid="`design-body-entry-kind-${index}`" :aria-label="t('editor.bodyKind')" @change="setMultipartEntryKind(index, ($event.target as HTMLSelectElement).value)"><option value="text">text</option><option value="file">file</option></select>
                <input v-model="entry.name" class="name-input" :data-testid="`design-body-entry-name-${index}`" :placeholder="t('design.parameter.name')" />
                <template v-if="entry.kind === 'text'">
                  <input v-model="entry.value" class="value-input" :data-testid="`design-body-entry-value-${index}`" :placeholder="t('design.parameter.value')" />
                </template>
                <template v-else>
                  <input v-model="entry.file.path" class="value-input" :data-testid="`design-body-entry-path-${index}`" :placeholder="t('design.filePath')" />
                  <input v-model="entry.filename" :data-testid="`design-body-entry-filename-${index}`" :placeholder="t('debugLoop.filename')" />
                  <input v-model="entry.contentType" :data-testid="`design-body-entry-content-type-${index}`" :placeholder="t('design.contentType')" />
                </template>
                <label class="check"><input v-model="entry.enabled" type="checkbox" :data-testid="`design-body-entry-enabled-${index}`" :aria-label="t('design.enabled')" :title="t('design.enabled')" /></label>
                <button type="button" class="icon-button" :aria-label="t('common.delete')" :title="t('common.delete')" @click="removeBodyEntry(index)"><DeleteOutlined /></button>
              </div>
              <p v-if="!request.body.entries.length" class="rows-empty">{{ t('desktopPresentation.empty') }}</p>
            </div>
            <button type="button" class="row-add" data-testid="design-body-add-entry" @click="addBodyEntry(request.body)"><PlusOutlined /> {{ t('editor.addRow') }}</button>
          </template>
        </section>

        <section v-else-if="request.protocol === 'websocket'" class="sub-group body">
          <label class="stack"><span>{{ t('protocol.message') }}</span><textarea v-model="request.message" class="code-area" data-testid="design-websocket-message" /></label>
        </section>

        <section v-else class="sub-group body">
          <label class="stack"><span>{{ t('protocol.envelope') }}</span><textarea v-model="request.envelope" class="code-area" data-testid="design-soap-envelope" /></label>
          <div class="field-grid">
            <label><span>{{ t('protocol.soapAction') }}</span><input v-model="request.soapAction" /></label>
          </div>
        </section>
      </div>
    </fieldset>

    <ResponseEditor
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
.check { display: inline-flex; align-items: center; gap: 5px; font-size: var(--font-size-xs); color: var(--text-muted); white-space: nowrap; }
.rows { display: grid; gap: 6px; min-width: 0; }
.parameter-row {
  display: grid;
  gap: 6px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}
.parameter-line, .entry-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; min-width: 0; }
.entry-row { padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.parameter-line > input, .entry-row > input { flex: 1 1 130px; }
.name-input { flex: 1 1 150px; }
.desc-input { flex: 2 1 180px; }
.value-input { flex: 1 1 130px; }
.ref-select { flex: 0 1 150px; min-width: 120px; }
.ref-name { font-family: var(--font-mono); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.type-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--bg);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}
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
button.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  min-height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  box-shadow: none;
}
button.icon-button:hover:not(:disabled) { border-color: var(--fail-border); background: var(--fail-weak); color: var(--fail); }
button.icon-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.parameter-row .icon-button, .entry-row .icon-button { opacity: 0; pointer-events: none; }
.parameter-row:hover .icon-button, .parameter-row:focus-within .icon-button,
.entry-row:hover .icon-button, .entry-row:focus-within .icon-button { opacity: 1; pointer-events: auto; }
@media (hover: none) {
  .parameter-row .icon-button, .entry-row .icon-button { opacity: 1; pointer-events: auto; }
}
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
