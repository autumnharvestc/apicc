<script setup lang="ts">
import { addressError, protocolBaseUrl, splitPath } from "../lib/requestAddress.js";
import RequestAddressIssue from "./RequestAddressIssue.vue";
import { inject } from "vue";
import CopyTargetImpact from "./CopyTargetImpact.vue";
import EffectiveSettings from "./EffectiveSettings.vue";
import { authSelection, commonOverrides, settingsKey } from "../stores/containerSettings.js";
import ParameterBatchEditor from "./ParameterBatchEditor.vue";
import { applyParameterBatch, type ParameterBatch } from "../lib/parameterBatch.js";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import { computed, onBeforeUnmount, ref, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DownOutlined, FolderOutlined, SlidersOutlined } from "@ant-design/icons-vue";
import { Alert as AAlert, Button as AButton, Input as AInput, Select as ASelect, Tabs as ATabs, Checkbox as ACheckbox, Tag as ATag, Typography as ATypography } from "ant-design-vue";
import type { ApiRequest, ComponentAsset, HttpMethod, ParameterBinding, RequestBody, ResponseBinding } from "@apicc/core";
import type { SchemaNode } from "@apicc/core/schema";
import type { createOnlineStore } from "../stores/online.js";
import EmptyState from "./EmptyState.vue";
import ActionMenu from "./ActionMenu.vue";
import SchemaEditor from "./SchemaEditor.vue";
import ResponseEditor from "./ResponseEditor.vue";
import OnlineApiDesign from "./OnlineApiDesign.vue";
import type { OnlineDirectoryTarget } from "../../../shared/online/execution.js";
import type { ApiccApi } from "../../../shared/types.js";
import { clearAssetControlDrafts, invalidApiControlDrafts, moveAssetControlDrafts, setAssetControlDraft, switchProtocolDraft, type AssetControlDraft, type ProtocolDraftOwner } from "../stores/assetDrafts.js";

const ATabPane = ATabs.TabPane;
const ATextarea = AInput.TextArea;
const ATypographyText = ATypography.Text;

/** Shared online request/contract editing for saved assets and new directory drafts.
 * Existing assets save through online.saveApi; draft ownership remains with the parent.
 * Credential material is supplied by the auth slot and never written into the contract.
 */
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
  api?: Pick<ApiccApi, "debugPickFile"> & Partial<Pick<ApiccApi, "debugSaveProjected">>;
  titlePath?: string;
  draft?: ProtocolDraftOwner & { copy?:import("@apicc/core").ApiAsset;copySourceId?:string;includeCopiedCases?:boolean;name: string; request: ApiRequest; responses?: ResponseBinding[]; controlDrafts?: Record<string, AssetControlDraft>; target: OnlineDirectoryTarget | null; busy: boolean; error: string; pending: unknown; needsTarget: boolean };
  draftWritable?: boolean;
  targets?: Array<{ target: OnlineDirectoryTarget; label: string }>;
}>();
const emit = defineEmits<{ "save-draft": []; "verify-draft": []; "cancel-draft": [] }>();
const { t, locale } = useI18n();
const containerSettings = inject(settingsKey, undefined);
const inherits = computed(() => !!containerSettings && !props.draft && !!props.online.editorApi);
// A directory draft has no committed owner yet. Its authentication choice must survive the first save.
const canInheritAuth = computed(() => !!props.draft || inherits.value);

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const METHOD_OPTIONS = METHODS.map((m) => ({ label: m, value: m }));
const BODY_KIND_OPTIONS: RequestBody["kind"][] = ["none", "json", "xml", "text", "graphql", "urlencoded", "multipart", "binary"];
const BODY_OPTIONS = computed(() => BODY_KIND_OPTIONS.map(value => ({ label: t(`contract.body.${value}`), value })));
const parameterLocations = ["path", "query", "header", "cookie"] as const;
type ParameterLocation = (typeof parameterLocations)[number];
const parameterKeys = { path: "pathParams", query: "query", header: "headers", cookie: "cookies" } as const;
type Tab = ParameterLocation | "auth" | "body" | "effective";
const position = useWorkbenchPosition();
const extraTab = ref<ParameterLocation | null>(null);
const activeTab = computed<Tab>({
  get: () => extraTab.value ?? (position.value.requestSection === "params" || (!inherits.value && position.value.requestSection === "effective")
    ? "query" : position.value.requestSection === "headers" ? "header" : position.value.requestSection),
  set: value => {
    extraTab.value = value === "path" || value === "cookie" ? value : null;
    if (value === "query") position.value.requestSection = "params";
    else if (value === "header") position.value.requestSection = "headers";
    else if (value === "auth" || value === "body" || value === "effective") position.value.requestSection = value;
  },
});

const api = computed(() => props.online.editorApi);
const buffer = computed(() => {
  const workspaceId = props.online.activeWorkspaceId, path = props.online.editorPath;
  return workspaceId && path ? props.online.sessions[workspaceId]?.buffers[path] : undefined;
});
const request = computed<ApiRequest | null>(() => props.draft?.request ?? api.value?.contract.request ?? null);
const controlOwner = computed(() => props.draft ?? buffer.value);
const controlDrafts = computed(() => controlOwner.value?.controlDrafts ?? {});
const invalidControlDrafts = computed(() => !!controlOwner.value && !!request.value && invalidApiControlDrafts(controlOwner.value, request.value.protocol));
const writable = computed(() => props.draft ? !!props.draftWritable && !props.draft.busy && !props.draft.pending : props.online.canEdit(props.online.editorPath));
const assets = computed(() => ({ models: props.online.execution?.project?.models ?? [], components: props.online.execution?.project?.components ?? [] }));
const responses = computed(() => props.draft ? props.draft.responses : api.value?.contract.responses);
const draftKeys = new WeakMap<object, string>();
function draftKey(value: object) { if (!draftKeys.has(value)) draftKeys.set(value, crypto.randomUUID()); return draftKeys.get(value)!; }
const contextKey = computed(() => JSON.stringify([props.online.activeBaseUrl, props.online.user?.id, props.online.activeWorkspaceId, props.draft ? draftKey(props.draft) : props.online.editorPath]));
const designing = ref(false);
const designProject = computed(() => !props.draft && api.value ? props.online.execution?.project : null);
watch(contextKey, () => { designing.value = false; }, { flush: "sync" });
watch(designProject, project => { if (!project) designing.value = false; });
const protocolItems = computed(() => (["http", "websocket", "soap"] as const).map(key => ({ key, label: t(`protocol.${key}`), checked: request.value?.protocol === key, testId: `request-protocol-${key}` })));
const parameterDetails = ref<string[]>([]);
const fileError = ref("");
const authKinds = ["none", "bearer", "basic", "apikey"];
const authOptions = computed(() => {
  const options = [
    ...(canInheritAuth.value ? [{ label: props.draft
      ? (locale.value === "zh-CN" ? "保存后继承上级" : "Inherit after saving")
      : (locale.value === "zh-CN" ? "继承上级" : "Inherit"), value: "inherit" }] : []),
    ...authKinds.map(value => ({ label: t(`contract.auth.${value}`), value })),
    ...assets.value.components.filter(item => item.kind === "auth").map(item => ({ label: item.name, value: `component:${item.id}` })),
  ];
  const auth = request.value?.auth;
  if (auth?.kind === "componentRef" && !assets.value.components.some(item => item.kind === "auth" && item.id === auth.componentId)) {
    options.push({ label: t("contract.missingComponent"), value: `component:${auth.componentId}` });
  }
  return options;
});
const authComponentName = computed(() => {
  const auth = request.value?.auth;
  return auth?.kind === "componentRef" ? assets.value.components.find(item => item.kind === "auth" && item.id === auth.componentId)?.name ?? t("contract.missingComponent") : "";
});
const credentialRef = computed(() => {
  const auth = request.value?.auth;
  return auth?.kind === "bearer" ? auth.token : auth?.kind === "basic" ? auth.password : auth?.kind === "apikey" ? auth.value : null;
});
const apiName = computed({
  get: () => props.draft?.name ?? api.value?.contract.metadata.name ?? "",
  set: (name: string) => { if (!writable.value) return; if (props.draft) props.draft.name = name; else if (api.value) api.value.contract.metadata.name = name; },
});
const targetKey = computed(() => props.draft?.target ? JSON.stringify(props.draft.target) : undefined);
const activeTarget = computed(() => props.targets?.find(row => JSON.stringify(row.target) === targetKey.value));
const displayPath = computed(() => props.draft ? activeTarget.value?.label ?? t("projectDirectory.noSavePosition") : props.titlePath || props.online.editorPath);
function selectTarget(key: unknown) {
  if (!props.draft || !writable.value) return;
  props.draft.target = props.targets?.find(row => JSON.stringify(row.target) === key)?.target ?? null;
  props.draft.needsTarget = !props.draft.target;
  props.draft.error = "";
}
const requestPath = computed({
  get: () => request.value?.path ?? "",
  set: (path: string) => { if (writable.value && request.value) request.value.path = path; },
});
const baseUrl = computed({
  get: () => request.value?.baseUrl ?? "",
  set: (value: string) => { if (writable.value && request.value) request.value.baseUrl = value; },
});
const httpMethod = computed({
  get: () => request.value && request.value.protocol !== "websocket" ? request.value.method : "GET",
  set: (method: HttpMethod) => {
    if (writable.value && request.value?.protocol === "http") request.value.method = method;
  },
});

/** 方法色徽标：按当前方法映射语义令牌（GET 绿 / POST 琥珀 / PUT 蓝 / PATCH 紫 / DELETE 红）。 */
const METHOD_TONES: Record<string, string> = {
  GET: "tone-get", POST: "tone-post", PUT: "tone-put", PATCH: "tone-patch", DELETE: "tone-delete",
};
/** 实际展示的方法（SOAP 固定 POST；WebSocket 无方法）。 */
const shownMethod = computed(() => {
  const current = request.value;
  if (!current) return "";
  if (current.protocol === "http") return current.method;
  if (current.protocol === "soap") return "POST";
  return "";
});
const methodTone = computed(() => METHOD_TONES[shownMethod.value] ?? "tone-other");
const bodyKind = computed<RequestBody["kind"]>({
  get: () => request.value?.protocol === "http" ? request.value.body.kind : "none",
  set: (kind) => {
    if (!writable.value || request.value?.protocol !== "http") return;
    const previous = request.value.body;
    if (previous.kind !== kind) clearControlDrafts("request.http.body");
    if (kind === "none") request.value.body = { kind };
    else if (kind === "json" || kind === "xml" || kind === "text") {
      request.value.body = previous.kind === kind ? previous : { kind, content: "" };
    } else if (kind === "graphql") {
      request.value.body = previous.kind === kind ? previous : { kind, query: "", variables: "" };
    } else if (kind === "urlencoded") {
      request.value.body = previous.kind === kind ? previous : { kind, fields: [] };
    } else if (kind === "multipart") {
      request.value.body = previous.kind === kind ? previous : { kind, entries: [] };
    } else {
      request.value.body = previous.kind === kind ? previous : { kind, file: { path: "" }, contentType: "application/octet-stream" };
    }
  },
});

/** 保存成功提示（推送成功短暂上屏；冲突/失败不提示——分别走冲突对话框与错误通道）。 */
const savedTip = ref(false);
let savedTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(savedTimer));
watch(() => [contextKey.value, props.draft], () => { parameterDetails.value = []; savedTip.value = false; fileError.value = ""; clearTimeout(savedTimer); });

async function onSave() {
  if (!writable.value || invalidControlDrafts.value || addressError(request.value)) return;
  if (props.draft) { emit("save-draft"); return; }
  const { online } = props;
  const address = () => [online.activeBaseUrl, online.user?.id, online.activeWorkspaceId, online.editorPath].join("\u0000");
  const captured = address();
  const formal = online.execution?.view?.assets.format === "contract-files-v1";
  await online.saveApi();
  if (!formal && captured === address() && online.conflict === null && online.error === null && online.editorDirty === false) {
    savedTip.value = true;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => {
      savedTip.value = false;
    }, 2000);
  }
}

function addParameter(list: ParameterBinding[]) {
  if (!writable.value) return;
  list.push({
    kind: "inline",
    id: crypto.randomUUID(),
    name: "",
    schema: { kind: "scalar", type: "string" },
    required: false,
    enabled: true,
    description: "",
    value: "",
  });
}

function addUrlEncodedField() {
  if (writable.value && request.value?.protocol === "http" && request.value.body.kind === "urlencoded") {
    request.value.body.fields.push({ id: crypto.randomUUID(), name: "", value: "", enabled: true });
  }
}

function addMultipartText() {
  if (writable.value && request.value?.protocol === "http" && request.value.body.kind === "multipart") {
    request.value.body.entries.push({ kind: "text", id: crypto.randomUUID(), name: "", value: "", enabled: true });
  }
}

function parameterList(location: ParameterLocation) { return request.value?.[parameterKeys[location]] ?? []; }
function applyParameters(location: ParameterLocation, batch: ParameterBatch) {
  if (!writable.value || !request.value || batch.source !== parameterList(location)) return;
  for (const item of batch.removed) clearControlDrafts(parameterScope(location, item.id));
  request.value[parameterKeys[location]] = applyParameterBatch(batch,
    (binding, value) => { binding.value = value; });
}
function parameterScope(location: ParameterLocation, id: string) { return `request.${request.value?.protocol}.parameters.${location}.${id}.schema`; }
/** 控件草稿中的字段级错误（按作用域前缀归并；详情展开时由 SchemaEditor 就地呈现）。 */
function scopeErrors(scope: string): string[] {
  const prefix = scope + ".";
  const errors: string[] = [];
  for (const [path, draft] of Object.entries(controlDrafts.value)) {
    if (path.startsWith(prefix) && draft.error) errors.push(draft.error);
  }
  return errors;
}
function updateControlDraft(path: string, value: string, error: string | null) {
  if (writable.value && controlOwner.value) setAssetControlDraft(controlOwner.value, path, value, error);
}
function clearControlDrafts(prefix: string) { if (controlOwner.value) clearAssetControlDrafts(controlOwner.value, prefix); }
function moveControlDrafts(from: string, to: string) { if (controlOwner.value) moveAssetControlDrafts(controlOwner.value, from, to); }
function removeParameter(location: ParameterLocation, index: number) {
  const list = parameterList(location), binding = list[index];
  if (!writable.value || !binding) return;
  clearControlDrafts(parameterScope(location, binding.id));
  list.splice(index, 1);
}
function parameterComponents(location: ParameterLocation) {
  return assets.value.components.filter((component): component is Extract<ComponentAsset, { kind: "parameter" }> => component.kind === "parameter" && component.definition.location === location);
}
function parameterOptions(location: ParameterLocation, binding: ParameterBinding) {
  return [
    { label: t("contract.inlineParameter"), value: "" },
    ...parameterComponents(location).map(item => ({ label: item.name, value: item.id })),
    ...(binding.kind === "componentRef" && !parameterComponents(location).some(item => item.id === binding.componentId) ? [{ label: t("contract.missingComponent"), value: binding.componentId }] : []),
  ];
}
function bindParameter(location: ParameterLocation, index: number, componentId: string) {
  if (!writable.value) return;
  const list = parameterList(location), previous = list[index];
  if (!previous) return;
  if (!componentId && previous.kind === "componentRef") {
    const definition = parameterComponents(location).find(item => item.id === previous.componentId)?.definition;
    list.splice(index, 1, { kind: "inline", id: previous.id, name: definition?.name ?? "", schema: clone(definition?.schema ?? { kind: "scalar", type: "string" }), required: definition?.required ?? false, description: definition?.description ?? "", enabled: previous.enabled !== false, value: previous.value ?? "" });
  } else if (parameterComponents(location).some(item => item.id === componentId)) {
    clearControlDrafts(parameterScope(location, previous.id));
    list.splice(index, 1, { kind: "componentRef", id: previous.id, componentId, expectedKind: "parameter", enabled: previous.enabled !== false, value: previous.value ?? "" });
  }
}
function toggleParameterDetails(id: string) {
  parameterDetails.value = parameterDetails.value.includes(id) ? parameterDetails.value.filter(key => key !== id) : [...parameterDetails.value, id];
}
function setAuthKind(kind: string) {
  const current = request.value;
  if (!writable.value || !current) return;
  if (authSelection(current, canInheritAuth.value) === kind) return;
  if (kind === "none" && canInheritAuth.value) current.disableInheritedAuth = true;
  else delete current.disableInheritedAuth;
  const secretRef = () => ({ id: crypto.randomUUID(), policy: "test-auto" });
  if (kind === "none" || kind === "inherit") current.auth = { kind: "none" };
  else if (kind === "bearer") current.auth = { kind, token: secretRef() };
  else if (kind === "basic") current.auth = { kind, username: "", password: secretRef() };
  else if (kind === "apikey") current.auth = { kind, name: "", placement: "header", value: secretRef() };
  else if (kind.startsWith("component:") && assets.value.components.some(item => item.kind === "auth" && item.id === kind.slice(10))) current.auth = { kind: "componentRef", componentId: kind.slice(10), expectedKind: "auth" };
}
function clone<T>(value: T): T { return structuredClone(toRaw(value)); }
function switchProtocol(protocol: string) {
  const current = request.value;
  if (!writable.value || !current || current.protocol === protocol || !["http", "websocket", "soap"].includes(protocol)) return;
  const owner = controlOwner.value;
  if (!owner) return;
  const persisted: ApiRequest | undefined = !props.draft && buffer.value?.snapshot
    ? JSON.parse(buffer.value.snapshot).contract.request : undefined;
  const next = protocol as ApiRequest["protocol"];
  // Reordered parameter lists can contain nested Vue proxies.
  const { path, pathParams, query, headers, cookies, auth } = JSON.parse(JSON.stringify(current)) as ApiRequest;
  const common = { ...commonOverrides(current), baseUrl: protocolBaseUrl(current.baseUrl, next), path, pathParams, query, headers, cookies, auth };
  const value = switchProtocolDraft(owner, current, persisted, next === "http" ? { ...common, protocol: "http", method: "GET", body: { kind: "none" } }
    : next === "soap" ? { ...common, protocol: "soap", method: "POST", envelope: "" } : { ...common, protocol: "websocket", message: "" });
  if (props.draft) props.draft.request = value;
  else if (api.value) api.value.contract.request = value;
}
const bodySchema = computed(() => {
  const body = request.value?.protocol === "http" ? request.value.body : null;
  return body && (body.kind === "json" || body.kind === "xml" || body.kind === "text") ? body.schema : undefined;
});
function updateBodySchema(value: SchemaNode | undefined) {
  const body = request.value?.protocol === "http" ? request.value.body : null;
  if (!writable.value || !body || !(body.kind === "json" || body.kind === "xml" || body.kind === "text")) return;
  if (value) body.schema = value;
  else delete body.schema;
}
function setMultipartKind(index: number, kind: string) {
  const body = request.value?.protocol === "http" ? request.value.body : null;
  const previous = body?.kind === "multipart" ? body.entries[index] : null;
  if (!writable.value || body?.kind !== "multipart" || !previous || previous.kind === kind) return;
  const common = { id: previous.id, name: previous.name, enabled: previous.enabled };
  body.entries.splice(index, 1, kind === "file" ? { ...common, kind: "file", file: { path: "" } } : { ...common, kind: "text", value: "" });
}
async function chooseFile(target: { file: { path: string } }) {
  if (!writable.value || !props.api) return;
  const captured = contextKey.value;
  const currentRequest = request.value;
  const ownsTarget = () => {
    const body = request.value?.protocol === "http" ? request.value.body : null;
    return body?.kind === "binary" ? body === target : body?.kind === "multipart" && body.entries.includes(target as (typeof body.entries)[number]);
  };
  fileError.value = "";
  try {
    const selected = await props.api.debugPickFile();
    if (selected && writable.value && captured === contextKey.value && currentRequest === request.value && ownsTarget()) target.file.path = selected.path;
  } catch (error) {
    if (captured === contextKey.value && currentRequest === request.value) fileError.value = error instanceof Error ? error.message : String(error);
  }
}
</script>

<template>
  <!-- 空态：未选中任何文件 → 引导文案（含调试/运行边界说明） -->
  <div v-if="!draft && (!online.editorPath || online.editorKind === 'file')" class="guide-wrap">
    <EmptyState :text="t('online.editorEmpty')" />
    <p class="guide" data-testid="online-guide">{{ t("online.pullGuide") }}</p>
  </div>

  <!-- api.yaml：坏数据 → problems + 原文；好数据 → 表单（只读态禁用） -->
  <section v-else class="editor" data-testid="online-api-editor">
    <template v-if="!draft && online.editorProblems.length">
      <a-alert type="error" show-icon :message="t('online.problemsTitle')" data-testid="online-problems">
        <template #description>
          <ul class="problems">
            <li v-for="(problem, index) in online.editorProblems" :key="index">{{ problem }}</li>
          </ul>
        </template>
      </a-alert>
      <details class="raw-details"><summary>{{ t('onlineExecution.raw') }}</summary><pre class="raw" data-testid="online-raw">{{ online.editorRaw }}</pre></details>
    </template>

    <template v-else-if="(draft || api) && request">
      <header class="request-heading">
        <div class="path-line" :title="displayPath ?? undefined" :data-testid="draft ? undefined : 'online-editor-path'">
          <FolderOutlined aria-hidden="true" /><span class="mono">{{ displayPath }}</span>
        </div>
        <div class="name-row">
          <div v-if="designProject" class="mode-switch">
            <a-button size="small" data-testid="online-debug-tab" :aria-pressed="!designing" :type="designing ? 'text' : 'primary'" @click="designing = false">{{ t('nav.debug') }}</a-button>
            <a-button size="small" data-testid="online-design-tab" :aria-pressed="designing" :type="designing ? 'primary' : 'text'" @click="designing = true">{{ t('nav.design') }}</a-button>
          </div>
          <a-input
            v-model:value="apiName"
            class="name-input"
            :title="apiName"
            data-testid="online-editor-name"
            :aria-label="t('debugLoop.freeSaveName')"
            :placeholder="t('debugLoop.freeSaveName')"
            :disabled="!writable"
          />
          <span v-if="!draft && online.editorDirty" class="dirty" :title="t('wf.unsaved')">●</span>
          <a-tag v-if="draft ? !draftWritable : !writable" data-testid="online-readonly-badge">{{ t("online.readonlyBadge") }}</a-tag>
          <span v-if="savedTip" class="saved-tip" data-testid="online-saved-tip">{{ t("online.savedTip") }}</span>
        </div>
      </header>
      <div class="top-row">
        <div class="request-address" :class="methodTone">
          <ActionMenu :key="contextKey" class="protocol-trigger" test-id="online-editor-protocol" :label="t('requestWorkbench.protocol') + ' · ' + t(`protocol.${request.protocol}`)" :disabled="!writable" :items="protocolItems" @select="switchProtocol">{{ t(`protocol.${request.protocol}`) }} <DownOutlined /></ActionMenu>
          <a-select v-if="request.protocol === 'http'" v-model:value="httpMethod" class="method-select" :data-method="httpMethod" data-testid="online-editor-method" :options="METHOD_OPTIONS" :aria-label="t('requestWorkbench.method')" :disabled="!writable" /><span v-else-if="request.protocol === 'soap'" class="method-fixed" data-testid="online-editor-method">POST</span>
          <a-input
            v-model:value="baseUrl"
            class="url"
            data-testid="online-editor-base-url"
            :aria-label="t('online.baseUrl')"
            :placeholder="t('online.baseUrl')"
            :disabled="!writable"
          />
          <a-input
            v-model:value="requestPath" @blur="writable && splitPath(request)"
            class="url url-path"
            data-testid="online-editor-url"
            :aria-label="t('online.path')"
            :placeholder="t('online.path')"
            :disabled="!writable"
          />
        </div>
        <div class="request-actions">
          <slot v-if="!designing" name="send" />
          <a-button
            v-if="writable"
            :type="$slots.send && !designing ? 'default' : 'primary'"
            data-testid="online-save-btn"
            :disabled="online.saving || !!addressError(request) || invalidControlDrafts || !!(draft && (!draft.name.trim() || !activeTarget || draft.needsTarget))"
            @click="onSave"
          >
            {{ online.saving ? t("online.saving") : t("online.save") }}
          </a-button>
          <slot name="more" />
        </div>
      </div>
      <RequestAddressIssue v-if="addressError(request)" :request="request" :disabled="!writable"
        @remove-query="id => clearControlDrafts(parameterScope('query', id))" />
      <slot name="feedback" />
      <p v-if="invalidControlDrafts" class="contract-invalid" role="alert" data-testid="online-invalid-contract">{{ t('design.fixInvalidJson') }}</p>
      <div v-if="draft" class="draft-target">
        <a-select :value="activeTarget ? targetKey : undefined" :disabled="!writable" data-testid="online-draft-target"
          :aria-label="t('debugLoop.freeSaveTarget')" :placeholder="t('debugLoop.freeSaveTarget')"
          :options="targets?.map(row => ({ value: JSON.stringify(row.target), label: row.label }))" @update:value="selectTarget" />
        <CopyTargetImpact v-if="draft.copy" :source="draft.copySourceId" :target="activeTarget?.target" />
        <a-checkbox v-if="draft.copy" v-model:checked="draft.includeCopiedCases" :disabled="!writable" data-testid="copy-with-cases">{{ locale==='zh-CN'?'包含测试用例':'Include test cases' }} ({{ draft.copy.cases.length }})</a-checkbox>
        <a-button v-if="draft.pending" data-testid="online-draft-verify" :loading="draft.busy" :disabled="!draftWritable" @click="emit('verify-draft')">{{ t('onlineDirectory.verify') }}</a-button>
        <a-button data-testid="online-draft-cancel" :disabled="draft.busy || !!draft.pending" @click="emit('cancel-draft')">{{ t('common.cancel') }}</a-button>
        <p v-if="draft.error" role="alert">{{ t(`onlineDirectory.errors.${draft.error}`) }}</p>
        <p v-else-if="draft.needsTarget || (!!draft.target && !activeTarget)" role="status">{{ t('projectDirectory.targetMissing') }}</p>
      </div>
      <a-tabs v-show="!designing" v-model:active-key="activeTab">
        <a-tab-pane v-for="location in parameterLocations" :key="location">
          <template #tab><span :data-testid="`online-tab-${location}`"><span :data-testid="location === 'query' ? 'online-tab-params' : location === 'header' ? 'online-tab-headers' : undefined">{{ t(`contract.location.${location}`) }}</span></span></template>
          <div class="panel parameter-panel" :data-testid="`online-parameters-${location}`">
            <ParameterBatchEditor :location="location" :bindings="parameterList(location)" :disabled="!writable"
              @apply="batch => applyParameters(location, batch)" />
            <div v-if="parameterList(location).length" class="parameter-grid parameter-labels" aria-hidden="true">
              <span>{{ t('requestWorkbench.enabled') }}</span><span>{{ t('requestWorkbench.field') }}</span><span>{{ t('requestWorkbench.value') }}</span><span>{{ t('contract.description') }}</span><span>{{ t('requestWorkbench.actions') }}</span>
            </div>
            <div v-for="(binding, index) in parameterList(location)" :key="binding.id" class="parameter-entry">
              <div class="parameter-grid">
                <a-checkbox :checked="binding.enabled !== false" data-testid="kv-enabled" :aria-label="t('requestWorkbench.enabled')" :disabled="!writable" @update:checked="value => { if (writable) binding.enabled = value; }" />
                <a-input v-if="binding.kind === 'inline'" v-model:value="binding.name" size="small" data-testid="kv-key" :aria-label="t('requestWorkbench.field')" :disabled="!writable" />
                <span v-else class="component-name" data-testid="online-parameter-reference" :title="binding.componentId">{{ parameterComponents(location).find(item => item.id === binding.componentId)?.name ?? t('contract.missingComponent') }}</span>
                <a-input v-model:value="binding.value" size="small" data-testid="kv-value" :aria-label="t('requestWorkbench.value')" :disabled="!writable" />
                <a-input v-if="binding.kind === 'inline'" v-model:value="binding.description" size="small" data-testid="parameter-description" :aria-label="t('contract.description')" :disabled="!writable" />
                <span v-else class="component-name">{{ t('requestWorkbench.componentReference') }}</span>
                <div class="parameter-actions">
                  <button type="button" class="editor-detail-button" :data-testid="`parameter-details-${location}-${index}`" :title="t('requestWorkbench.parameterDetails')" :aria-label="t('requestWorkbench.parameterDetails')" :aria-expanded="parameterDetails.includes(binding.id)" @click="toggleParameterDetails(binding.id)"><SlidersOutlined /></button>
                  <a-button danger type="text" size="small" data-testid="kv-remove" :aria-label="t('tree.delete')" :disabled="!writable" @click="removeParameter(location, index)">×</a-button>
                </div>
              </div>
              <template v-if="!parameterDetails.includes(binding.id)">
                <p v-for="(error, errorIndex) in scopeErrors(parameterScope(location, binding.id))" :key="errorIndex" class="field-error" role="alert">{{ error }}</p>
              </template>
              <div v-if="parameterDetails.includes(binding.id)" class="parameter-details">
                <label v-if="assets.components.length || binding.kind === 'componentRef'"><span>{{ t('requestWorkbench.componentReference') }}</span><a-select :value="binding.kind === 'componentRef' ? binding.componentId : ''" :data-testid="`parameter-component-${location}-${index}`" :disabled="!writable" :options="parameterOptions(location, binding)" @update:value="value => bindParameter(location, index, value as string)" /></label>
                <template v-if="binding.kind === 'inline'">
                  <a-checkbox v-model:checked="binding.required" :data-testid="`parameter-required-${location}-${index}`" :disabled="!writable">{{ t('contract.required') }}</a-checkbox>
                  <SchemaEditor :model-value="binding.schema" :models="assets.models" :read-only="!writable"
                    :draft-scope="parameterScope(location, binding.id)" :drafts="controlDrafts" @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts"
                    @update:model-value="value => { if (writable && value) binding.schema = value; }" />
                </template>
              </div>
            </div>
            <span :data-testid="location === 'query' ? 'add-param' : undefined"><a-button class="add" type="text" size="small" :disabled="!writable" :data-testid="`add-${location}`" @click="addParameter(parameterList(location))">＋ {{ t('editor.addRow') }}</a-button></span>
          </div>
        </a-tab-pane>
        <a-tab-pane key="auth">
          <template #tab><span data-testid="online-tab-auth">{{ t('editor.auth') }}</span></template>
          <div class="panel">
              <label class="field-row"><span>{{ t('design.authKind') }}</span><a-select :value="authSelection(request,canInheritAuth)" class="field-input" data-testid="auth-type" :aria-label="t('design.authKind')" :options="authOptions" :disabled="!writable" @update:value="value => setAuthKind(value as string)" /></label>
              <label v-if="request.auth.kind === 'basic'" class="field-row"><span>{{ t('contract.username') }}</span><a-input v-model:value="request.auth.username" data-testid="auth-basic-username" :aria-label="t('contract.username')" :disabled="!writable" /></label>
              <template v-if="request.auth.kind === 'apikey'">
                <label class="field-row"><span>{{ t('contract.apiKeyName') }}</span><a-input v-model:value="request.auth.name" data-testid="auth-apikey-name" :aria-label="t('contract.apiKeyName')" :disabled="!writable" /></label>
                <label class="field-row"><span>{{ t('design.apiKeyPlacement') }}</span><a-select v-model:value="request.auth.placement" data-testid="auth-apikey-placement" :disabled="!writable" :options="[{ label: t('contract.location.header'), value: 'header' }, { label: t('contract.location.query'), value: 'query' }]" /></label>
              </template>
              <template v-if="credentialRef">
                <div class="field-group">
                  <span class="section-title">{{ t('design.secretReference') }}</span>
                  <label class="field-row"><span>{{ t('design.secretReference') }}</span><a-input v-model:value="credentialRef.id" data-testid="auth-reference-id" :aria-label="t('design.secretReference')" :disabled="!writable" /></label>
                  <label class="field-row"><span>{{ t('design.secretPolicy') }}</span><a-input v-model:value="credentialRef.policy" data-testid="auth-reference-policy" :aria-label="t('design.secretPolicy')" :disabled="!writable" /></label>
                </div>
              </template>
              <a-typography-text v-if="request.auth.kind === 'componentRef'">{{ authComponentName }}</a-typography-text>
              <a-typography-text type="secondary" data-testid="online-auth-secret-note">{{ t('online.authSecretNote') }}</a-typography-text>
              <slot name="auth" />
          </div>
        </a-tab-pane>
        <a-tab-pane key="body">
          <template #tab><span data-testid="online-tab-body">{{ t(request.protocol === 'websocket' ? 'protocol.message' : request.protocol === 'soap' ? 'protocol.envelope' : 'editor.body') }}</span></template>
          <div class="panel">
            <template v-if="request.protocol === 'http'">
              <label class="field-row"><span>{{ t('editor.bodyKind') }}</span><a-select v-model:value="bodyKind" class="field-input" data-testid="body-kind" :options="BODY_OPTIONS" :disabled="!writable" /></label>
              <a-textarea v-if="request.body.kind === 'json' || request.body.kind === 'xml' || request.body.kind === 'text'" v-model:value="request.body.content" class="body-text" data-testid="body-content" :aria-label="t('design.bodyContent')" :rows="8" :disabled="!writable" />
              <template v-else-if="request.body.kind === 'graphql'">
                <label class="body-field">{{ t('design.graphqlQuery') }}<a-textarea v-model:value="request.body.query" class="body-text" data-testid="body-query" :aria-label="t('design.graphqlQuery')" :rows="6" :disabled="!writable" /></label>
                <label class="body-field">{{ t('design.graphqlVariables') }}<a-textarea v-model:value="request.body.variables" class="body-text" data-testid="body-variables" :aria-label="t('design.graphqlVariables')" :rows="4" :disabled="!writable" /></label>
                <label class="field-row"><span>{{ t('design.graphqlOperationName') }}</span><a-input v-model:value="request.body.operationName" data-testid="body-graphql-operation" :aria-label="t('design.graphqlOperationName')" :disabled="!writable" /></label>
              </template>
              <template v-else-if="request.body.kind === 'urlencoded'">
                <div class="kv-card">
                  <div v-for="(row, index) in request.body.fields" :key="row.id" class="kv-row">
                    <a-checkbox v-model:checked="row.enabled" data-testid="kv-enabled" :aria-label="t('requestWorkbench.enabled')" :disabled="!writable" />
                    <a-input v-model:value="row.name" data-testid="kv-key" :aria-label="t('requestWorkbench.field')" :placeholder="t('requestWorkbench.field')" :disabled="!writable" />
                    <a-input v-model:value="row.value" data-testid="kv-value" :aria-label="t('requestWorkbench.value')" :placeholder="t('requestWorkbench.value')" :disabled="!writable" />
                    <a-button danger type="text" size="small" data-testid="kv-remove" :aria-label="t('tree.delete')" :disabled="!writable" @click="writable && request.body.fields.splice(index, 1)">×</a-button>
                  </div>
                  <a-button class="add" :disabled="!writable" data-testid="add-form-row" @click="addUrlEncodedField">{{ t('editor.addRow') }}</a-button>
                </div>
              </template>
              <template v-else-if="request.body.kind === 'multipart'">
                <div class="kv-card">
                  <div v-for="(entry, index) in request.body.entries" :key="entry.id" class="multipart-entry">
                    <div class="kv-row">
                      <a-checkbox v-model:checked="entry.enabled" data-testid="kv-enabled" :aria-label="t('requestWorkbench.enabled')" :disabled="!writable" />
                      <a-input v-model:value="entry.name" data-testid="kv-key" :aria-label="t('requestWorkbench.field')" :placeholder="t('requestWorkbench.field')" :disabled="!writable" />
                      <a-select :value="entry.kind" :data-testid="`body-field-kind-${index}`" :disabled="!writable" :options="[{ label: t('contract.body.text'), value: 'text' }, { label: t('debugLoop.filePart'), value: 'file' }]" @update:value="value => setMultipartKind(index, value as string)" />
                      <a-input v-if="entry.kind === 'text'" v-model:value="entry.value" data-testid="kv-value" :aria-label="t('requestWorkbench.value')" :disabled="!writable" />
                      <a-button danger type="text" size="small" data-testid="kv-remove" :aria-label="t('tree.delete')" :disabled="!writable" @click="writable && request.body.entries.splice(index, 1)">×</a-button>
                    </div>
                    <template v-if="entry.kind === 'file'">
                      <div class="field-group">
                        <label class="field-row"><span>{{ t('design.filePath') }}</span><a-input v-model:value="entry.file.path" :data-testid="`body-file-path-${index}`" :aria-label="t('design.filePath')" :disabled="!writable" /><a-button v-if="props.api" :disabled="!writable" :data-testid="`body-file-pick-${index}`" @click="chooseFile(entry)">{{ t('debugLoop.chooseFile') }}</a-button></label>
                        <label class="field-row"><span>{{ t('debugLoop.filename') }}</span><a-input v-model:value="entry.filename" :data-testid="`body-filename-${index}`" :aria-label="t('debugLoop.filename')" :disabled="!writable" /></label>
                        <label class="field-row"><span>{{ t('design.contentType') }}</span><a-input v-model:value="entry.contentType" :data-testid="`body-file-content-type-${index}`" :aria-label="t('design.contentType')" :disabled="!writable" /></label>
                      </div>
                    </template>
                  </div>
                  <a-button class="add" :disabled="!writable" data-testid="add-form-row" @click="addMultipartText">{{ t('editor.addRow') }}</a-button>
                </div>
              </template>
              <template v-else-if="request.body.kind === 'binary'">
                <div class="field-group">
                  <label class="field-row"><span>{{ t('design.filePath') }}</span><a-input v-model:value="request.body.file.path" data-testid="body-binary-path" :aria-label="t('design.filePath')" :disabled="!writable" /><a-button v-if="props.api" :disabled="!writable" data-testid="body-binary-pick" @click="chooseFile(request.body)">{{ t('debugLoop.chooseFile') }}</a-button></label>
                  <label class="field-row"><span>{{ t('design.contentType') }}</span><a-input v-model:value="request.body.contentType" data-testid="body-binary-content-type" :aria-label="t('design.contentType')" :disabled="!writable" /></label>
                </div>
              </template>
              <section v-if="request.body.kind === 'json' || request.body.kind === 'xml' || request.body.kind === 'text'" class="body-schema" data-testid="online-body-schema">
                <h3 class="section-title">{{ t('design.bodySchema') }}</h3><SchemaEditor :key="contextKey" :model-value="bodySchema" :models="assets.models" :read-only="!writable" @update:model-value="updateBodySchema"
                  draft-scope="request.http.body.schema" :drafts="controlDrafts" @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
                <div v-if="bodySchema?.examples?.length" class="body-examples"><span>{{ t('contract.schemaExamples') }}</span><a-button v-for="(example, index) in bodySchema.examples" :key="index" :disabled="!writable" :data-testid="`body-example-use-${index}`" @click="writable && (request.body.content = JSON.stringify(example, null, 2))">{{ t('contract.useExample', { index: index + 1 }) }}</a-button></div>
              </section>
              <p v-if="fileError" role="alert" class="field-error">{{ fileError }}</p>
            </template>
            <template v-else-if="request.protocol === 'websocket'"><a-textarea v-model:value="request.message" class="body-text" data-testid="body-content" :aria-label="t('protocol.message')" :placeholder="t('protocol.messagePlaceholder')" :rows="8" :disabled="!writable" /></template>
            <template v-else-if="request.protocol === 'soap'">
              <a-textarea v-model:value="request.envelope" class="body-text" data-testid="body-content" :aria-label="t('protocol.envelope')" :placeholder="t('protocol.envelopePlaceholder')" :rows="8" :disabled="!writable" />
              <label class="field-row"><span>{{ t('protocol.soapAction') }}</span><a-input v-model:value="request.soapAction" data-testid="editor-soap-action" :aria-label="t('protocol.soapAction')" :disabled="!writable" /></label>
            </template>
          </div>
        </a-tab-pane>
        <a-tab-pane v-if="inherits && api" key="effective">
          <template #tab><span data-testid="online-tab-effective">{{ locale==='zh-CN' ? '生效预览' : 'Effective settings' }}</span></template>
          <div class="panel">
            <EffectiveSettings :request="request" :api-id="api.contract.id" :invocation="buffer?.debugSettings" :disabled="!writable" />
          </div>
        </a-tab-pane>
      </a-tabs>
      <details v-if="responses" class="request-extra" data-testid="online-response-contract">
        <summary>{{ t('requestWorkbench.responseContract') }}</summary>
        <ResponseEditor :key="contextKey" :responses="responses" :assets="assets" :context-key="contextKey" :read-only="!writable"
          draft-scope="responses" :drafts="controlDrafts" @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
      </details>
      <OnlineApiDesign v-if="designing && designProject && api" :asset="api" :project="designProject"
        :revision="online.execution.view?.assets.manifestHash ?? String(buffer?.version ?? '')"
        :invalid="invalidControlDrafts || !!addressError(request)" :read-only="!writable" :save-file="props.api?.debugSaveProjected" />
    </template>
  </section>
</template>

<style scoped>
.editor {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px 18px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  background: var(--workbench-background);
  box-sizing: border-box;
}
.guide-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
}
.guide {
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}
.request-heading { display: grid; gap: 2px; }
.path-line { display: flex; align-items: center; gap: 6px; min-width: 0; padding-inline: 2px; color: var(--text-muted); font-size: 12px; }
.path-line span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mode-switch { display: flex; flex: none; gap: 2px; padding: 2px; border-radius: var(--radius-sm); background: var(--subtle); }
.name-row .name-input { flex: 1; min-width: 0; padding: 2px 3px; border-color: transparent; background: transparent; box-shadow: none; color: var(--text); font-size: 20px; font-weight: 650; line-height: 1.35; text-overflow: ellipsis; }
.name-row .name-input:enabled:hover { border-color: var(--border); }
.name-row .name-input:focus { border-color: var(--accent); text-overflow: clip; }
.dirty { color: var(--accent); }
.saved-tip { color: var(--pass); font-size: 12px; }
.top-row, .request-actions, .request-address { display: flex; align-items: center; min-width: 0; }
.top-row { gap: 8px; }
.request-actions { flex: none; flex-wrap: wrap; gap: 6px; }
.request-actions :deep(.menu-trigger) { min-height: 32px; border-color: var(--border); }
.request-address { flex: 1; border: 1px solid var(--border); border-radius: var(--control-radius); background: var(--bg); box-shadow: var(--shadow-xs); overflow: hidden; }
.request-address :deep(.protocol-trigger) { flex: none; border: 0; border-radius: 0; min-height: 30px; padding-inline: 8px; border-inline-end: 1px solid var(--border); }
.request-address .method-select { flex: 0 0 84px; min-width: 0; }
.request-address :deep(.method-select .ant-select-selector) { height: 30px; border: 0; border-inline-end: 1px solid var(--border); border-radius: 0; font-family: var(--font-mono); font-size: 11px; font-weight: 600; letter-spacing: .02em; }
.request-address.tone-get :deep(.method-select .ant-select-selector) { color: var(--workbench-method-get); background: color-mix(in srgb, var(--workbench-method-get) 14%, var(--bg)); }
.request-address.tone-post :deep(.method-select .ant-select-selector) { color: var(--workbench-method-post); background: color-mix(in srgb, var(--workbench-method-post) 16%, var(--bg)); }
.request-address.tone-put :deep(.method-select .ant-select-selector) { color: var(--workbench-method-put); background: color-mix(in srgb, var(--workbench-method-put) 14%, var(--bg)); }
.request-address.tone-patch :deep(.method-select .ant-select-selector) { color: var(--workbench-method-patch); background: color-mix(in srgb, var(--workbench-method-patch) 16%, var(--bg)); }
.request-address.tone-delete :deep(.method-select .ant-select-selector) { color: var(--workbench-method-delete); background: color-mix(in srgb, var(--workbench-method-delete) 14%, var(--bg)); }
.method-fixed { flex: none; display: inline-flex; align-items: center; justify-content: center; height: 30px; padding: 0 10px; border-inline-end: 1px solid var(--border); font-family: var(--font-mono); font-size: 11px; font-weight: 600; letter-spacing: .02em; }
.request-address.tone-post .method-fixed { color: var(--workbench-method-post); background: color-mix(in srgb, var(--workbench-method-post) 16%, var(--bg)); }
.request-address .url { flex: 1 1 100px; min-width: 0; height: 30px; border: 0; border-radius: 0; box-shadow: none; font-family: var(--font-mono); font-size: 12px; }
.request-address .url-path { border-inline-start: 1px solid var(--border); }
.request-address .url:focus-visible { outline-offset: -2px; }
.editor > :deep(.ant-tabs) { flex-shrink: 0; min-width: 0; }
.editor :deep(.ant-tabs-nav) { margin-bottom: 10px; }
.editor :deep(.ant-tabs-tab) { padding-block: 7px; }
.contract-invalid { margin: 0; padding: 8px 10px; border-left: 3px solid var(--fail); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--text); font-size: var(--font-size-sm); }
.draft-target { display: flex; flex-wrap: wrap; gap: 8px; align-items: start; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.draft-target :deep(.ant-select) { flex: 1 1 230px; min-width: 160px; max-width: 100%; }
.draft-target p { flex: 1 0 100%; margin: 0; }
.panel { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); box-shadow: var(--shadow-xs); }
.parameter-panel { gap: 0; padding: 0; overflow: hidden; }
.parameter-grid { display: grid; grid-template-columns: 42px minmax(45px, 1fr) minmax(55px, 1fr) minmax(50px, 1.2fr) 64px; align-items: center; min-height: 32px; gap: 4px; }
.parameter-labels { min-height: 26px; padding: 4px 10px; background: var(--subtle); border-bottom: 1px solid var(--divider); color: var(--text-muted); font-size: 11px; font-weight: 600; }
.parameter-entry { padding: 4px 10px; border-bottom: 1px solid var(--divider); }
.parameter-entry:last-of-type { border-bottom: 0; }
.parameter-actions { display: flex; }
.parameter-grid :deep(.ant-input) { min-width: 0; }
.component-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); font-size: var(--font-size-sm); }
.parameter-details { display: grid; gap: 6px; margin: 6px 0 4px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--subtle); }
.parameter-details label { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.parameter-details :deep(.ant-select) { min-width: 150px; }
.field-error { margin: 4px 0 0; color: var(--fail); font-size: var(--font-size-xs); line-height: 1.5; }
.editor-detail-button { display: inline-flex; align-items: center; justify-content: center; min-height: 28px; padding: 2px 6px; color: var(--text-muted); background: transparent; border: 1px solid transparent; border-radius: var(--control-radius); cursor: pointer; }
.editor-detail-button:hover { background: var(--subtle); border-color: var(--border); color: var(--text); }
.field-group { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--subtle); }
.field-group .section-title { margin: 0; }
.kv-card { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--subtle); }
.multipart-entry, .body-field { display: grid; gap: 6px; }
.multipart-entry { padding-bottom: 8px; border-bottom: 1px solid var(--divider); }
.body-schema { display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid var(--divider); }
.body-schema h3 { margin: 0; }
.body-examples { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.request-extra { border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); padding: 8px 10px; }
.request-extra summary { cursor: pointer; font-size: 12px; font-weight: 600; }
.kv-row { display: flex; gap: 6px; align-items: center; }
.kv-row :deep(.ant-input) { flex: 1; min-width: 0; }
.field-row { display: flex; align-items: center; gap: 8px; }
.field-row > span { flex: 0 0 112px; color: var(--text-muted); font-size: 12px; }
.field-row > :deep(.ant-input) { flex: 1; min-width: 0; }
.field-input { flex: 1; max-width: 320px; }
button.add { align-self: flex-start; border: 1px dashed var(--border-strong); border-radius: var(--radius-sm); color: var(--text-muted); }
button.add:hover:not(:disabled) { border-style: solid; border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.raw-details { border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); padding: 8px 10px; }
.raw-details summary { cursor: pointer; font-size: 12px; font-weight: 600; }
@container (max-width: 700px) {
  .top-row { flex-direction: column; align-items: stretch; }
  .request-address { flex: auto; }
}
@container (max-width: 400px) {
  .request-address { flex-wrap: wrap; }
  .request-address .url-path { flex-basis: 100%; border: 0; border-top: 1px solid var(--border); }
  .parameter-grid { grid-template-columns: 32px minmax(38px, 1fr) minmax(45px, 1fr) minmax(50px, 1fr) 54px; gap: 2px; }
  .field-row { flex-wrap: wrap; }
}
.body-text { font-family: var(--font-mono); font-size: 12px; resize: vertical; }
.raw {
  flex: 1;
  min-height: 0;
  overflow: auto;
  margin: 8px 0 0;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--subtle);
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: pre-wrap;
}
.problems {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.7;
}
</style>
