<script setup lang="ts">
import HttpBodyEditor from "./HttpBodyEditor.vue";
import ProtocolEditor from "./ProtocolEditor.vue";
import { addressError, protocolBaseUrl, splitPath } from "../lib/requestAddress.js";
import RequestAddressIssue from "./RequestAddressIssue.vue";
import { inject } from "vue";
import CopyTargetImpact from "./CopyTargetImpact.vue";
import ContractImpactReview from "./ContractImpactReview.vue";
import EffectiveSettings from "./EffectiveSettings.vue";
import { authSelection, commonOverrides, settingsKey } from "../stores/containerSettings.js";
import ParameterBatchEditor from "./ParameterBatchEditor.vue";
import { applyParameterBatch, type ParameterBatch } from "../lib/parameterBatch.js";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import { computed, onBeforeUnmount, ref, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DownOutlined, FolderOutlined } from "@ant-design/icons-vue";
import { Alert as AAlert, Button as AButton, Input as AInput, Select as ASelect, Tabs as ATabs, Checkbox as ACheckbox, Tag as ATag, Typography as ATypography } from "ant-design-vue";
import type { ApiRequest, ComponentAsset, HttpMethod, ParameterBinding, ResponseBinding } from "@apitern/core";
import type { SchemaNode } from "@apitern/core/schema";
import type { createOnlineStore } from "../stores/online.js";
import EmptyState from "./EmptyState.vue";
import ActionMenu from "./ActionMenu.vue";
import ParameterField from "./ParameterField.vue";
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
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
  actualResponse?: import("./responseContract.js").ActualResponse;
  online: ReturnType<typeof createOnlineStore>;
  api?: Pick<ApiccApi, "debugPickFile"> & Partial<Pick<ApiccApi, "debugSaveProjected"|"protocolMarket">>;
  titlePath?: string;
  draft?: ProtocolDraftOwner & { copy?:import("@apitern/core").ApiAsset;copySourceId?:string;copyFromDraft?:boolean;includeCopiedCases?:boolean;name: string; request: ApiRequest; responses?: ResponseBinding[]; controlDrafts?: Record<string, AssetControlDraft>; target: OnlineDirectoryTarget | null; busy: boolean; error: string; pending: unknown; needsTarget: boolean };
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
const removed = computed(() => !props.draft && !!props.online.editorRemoved);
const removedUnavailable = computed(() => {
  if (!removed.value) return false;
  const online = props.online;
  const owner = online.activeWorkspaceId ? online.sessions[online.activeWorkspaceId] : undefined;
  return !online.loggedIn || online.sessionLocked || !online.user || !owner || owner.ownerId !== online.user.id
    || owner.baseUrl !== online.activeBaseUrl || online.execution.projectAccessLost;
});
const controlDrafts = computed(() => controlOwner.value?.controlDrafts ?? {});
const invalidControlDrafts = computed(() => !!controlOwner.value && !!request.value && invalidApiControlDrafts(controlOwner.value, request.value.protocol));
const writable = computed(() => props.draft ? !!props.draftWritable && !props.draft.busy && !props.draft.pending : props.online.canEdit(props.online.editorPath));
const assets = computed(() => ({ models: props.online.execution?.project?.models ?? [], components: props.online.execution?.project?.components ?? [] }));
const responses = computed(() => props.draft ? props.draft.responses : api.value?.contract.responses);
const draftKeys = new WeakMap<object, string>();
function draftKey(value: object) { if (!draftKeys.has(value)) draftKeys.set(value, crypto.randomUUID()); return draftKeys.get(value)!; }
const contextKey = computed(() => JSON.stringify([props.online.activeBaseUrl, props.online.user?.id, props.online.activeWorkspaceId, props.draft ? draftKey(props.draft) : props.online.editorPath]));
const place=position;
const contractVisible=computed(()=>!props.draft && !!api.value && place.value.contractFocus?.owner===props.online.editorPath);
const designing=computed({
  get:()=>!props.draft && !contractVisible.value && place.value.apiSubView==="design" && !!designProject.value,
  set:(design:boolean)=>{place.value.apiSubView=design?"design":"debug";place.value.contractFocus=null;},
});
function openContract(id?:string) {
  const owner=props.online.editorPath;
  if(!owner || props.draft || !responses.value)return;
  const list=responses.value;
  const choice=id??place.value.responseSelection.get(owner);
  const response=list.find(r=>r.id===choice)?.id??list[0]?.id??"";
  place.value.contractFocus={owner,response};
  place.value.responseSelection.set(owner,response);
}
const designProject = computed(() => !props.draft && api.value ? props.online.execution?.project : null);
const namedProtocol=computed(()=>request.value?.protocol==="http"?request.value.enterprise:undefined);
const enterpriseOpen=ref(false);
const protocolTarget=computed(()=>props.online.execution?.context?{mode:"online" as const,context:props.online.execution.context}:undefined);
watch([contextKey,protocolTarget],()=>{enterpriseOpen.value=false;});
const protocolItems=computed(()=>[
  ...(["http","websocket","soap"] as const).map(key=>({key,label:t(`protocol.${key}`),checked:!namedProtocol.value&&request.value?.protocol===key,
    disabled:!!namedProtocol.value||!writable.value,testId:`request-protocol-${key}`})),
  ...(request.value?.protocol==="http"&&protocolTarget.value&&props.api?.protocolMarket?
    [{key:"enterprise",label:locale.value==="zh-CN"?"企业协议与市场":"Enterprise protocols",checked:!!namedProtocol.value,testId:"request-protocol-enterprise"}]:[]),
]);
function applyEnterprise(value?:import("@apitern/core").EnterpriseProtocol){
  const current=request.value;
  if(!current||current.protocol!=="http"||!writable.value)return;
  if(value)current.enterprise=value;else delete current.enterprise;
  enterpriseOpen.value=false;
}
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

/** 保存成功提示（推送成功短暂上屏；冲突/失败不提示——分别走冲突对话框与错误通道）。 */
const savedTip = ref(false);
let savedTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(savedTimer));
watch([contextKey, () => props.draft, () => props.online.editorDirty, () => !!addressError(request.value)], () => {
  savedTip.value = false;
  clearTimeout(savedTimer);
});

const impacts = ref<InstanceType<typeof ContractImpactReview>>();
async function onSave() {
  if (!writable.value || invalidControlDrafts.value || addressError(request.value)) return;
  if (props.draft) { emit("save-draft"); return; }
  const { online } = props;
  if (online.saving) return;
  const address = () => [online.activeBaseUrl, online.user?.id, online.activeWorkspaceId, online.editorPath].join("\u0000");
  const captured = address();
  const formal = online.execution?.view?.assets.format === "contract-files-v1";
  const reviewed = online.editorImpactSession;
  const saved = await impacts.value?.beforeSave(ids => ids.length ? online.saveApi(ids, reviewed) : online.saveApi());
  if (saved && !formal && captured === address() && online.conflict === null && online.error === null && online.editorDirty === false) {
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

function parameterList(location: ParameterLocation) { return request.value?.[parameterKeys[location]] ?? []; }
function applyParameters(location: ParameterLocation, batch: ParameterBatch) {
  if (!writable.value || !request.value || batch.source !== parameterList(location)) return;
  for (const item of batch.removed) clearControlDrafts(parameterScope(location, item.id));
  request.value[parameterKeys[location]] = applyParameterBatch(batch,
    (binding, value) => { binding.value = value; });
}
function parameterScope(location: ParameterLocation, id: string) { return `request.${request.value?.protocol}.parameters.${location}.${id}.schema`; }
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
  if(protocol==="enterprise"){enterpriseOpen.value=true;return;}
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
</script>

<template>
  <!-- 空态：未选中任何文件 → 引导文案（含调试/运行边界说明） -->
  <div v-if="!draft && (!online.editorPath || online.editorKind === 'file' || removedUnavailable)" class="guide-wrap">
    <EmptyState :text="t('online.editorEmpty')" />
    <p class="guide" data-testid="online-guide">{{ t("online.pullGuide") }}</p>
  </div>

  <!-- api.yaml：坏数据 → problems + 原文；好数据 → 表单（只读态禁用） -->
  <section v-else class="editor" data-testid="online-api-editor">
    <ContractImpactReview v-if="!draft" ref="impacts" :session="() => online.editorImpactSession" :models="assets.models" :components="assets.components"
      :context="() => [contextKey, designing, contractVisible, controlDrafts, online.execution?.view?.assets.version]"
      :disabled="() => !writable || invalidControlDrafts || online.saving || !!addressError(request)" />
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
        <p v-if="removed" role="alert" class="contract-invalid" data-testid="online-removed-draft">
          {{ t("onlineDirectory.removedDraft") }}
        </p>
        <div v-else-if="draft?.copy" class="path-line" data-testid="copy-scope">{{t(draft.copyFromDraft?"requestTabs.draftCopy":"requestTabs.savedCopy")}} · {{t("requestTabs.independent")}}</div>
        <div v-else class="path-line" :title="displayPath ?? undefined" :data-testid="draft ? undefined : 'online-editor-path'">
          <FolderOutlined aria-hidden="true" /><span class="mono">{{ displayPath }}</span>
        </div>
        <div class="name-row">
          <div v-if="designProject" class="mode-switch">
            <a-button size="small" data-testid="online-debug-tab" :aria-pressed="!designing && !contractVisible" :type="designing || contractVisible ? 'text' : 'primary'" @click="designing = false">{{ t('nav.debug') }}</a-button>
            <a-button size="small" data-testid="online-design-tab" :aria-pressed="designing" :type="designing ? 'primary' : 'text'" @click="designing = true">{{ t('nav.design') }}</a-button>
            <a-button size="small" data-testid="online-response-tab" :aria-pressed="contractVisible" :type="contractVisible?'primary':'text'" @click="openContract()">{{t("requestWorkbench.responseContract")}} · {{responses?.length??0}}</a-button>
          </div>
          <a-input
            v-model:value="apiName"
            class="name-input"
            :title="apiName"
            data-testid="online-editor-name"
            :aria-label="t('debugLoop.freeSaveName')"
            :placeholder="t('debugLoop.freeSaveName')"
            :readonly="removed" :disabled="!writable && !removed"
          />
          <span v-if="!draft && online.editorDirty" class="dirty" :title="t('wf.unsaved')">●</span>
          <a-tag v-if="draft ? !draftWritable : !writable" data-testid="online-readonly-badge">{{ t("online.readonlyBadge") }}</a-tag>
          <span v-if="savedTip" class="saved-tip" data-testid="online-saved-tip">{{ t("online.savedTip") }}</span>
          <slot name="suggest" />
        </div>
      </header>
      <div class="top-row">
        <div v-show="!contractVisible" class="request-address" :class="methodTone">
          <ActionMenu :key="contextKey" class="protocol-trigger" test-id="online-editor-protocol" :label="t('requestWorkbench.protocol') + ' · ' + (namedProtocol?.id??t(`protocol.${request.protocol}`))" :disabled="!writable&&!namedProtocol" :items="protocolItems" @select="switchProtocol">
            <span v-if="namedProtocol" class="protocol-name" :title="namedProtocol.id">{{namedProtocol.id}}</span><template v-else>{{t(`protocol.${request.protocol}`)}}</template> <DownOutlined />
          </ActionMenu>
          <a-select v-if="request.protocol === 'http'" v-model:value="httpMethod" class="method-select" :data-method="httpMethod" data-testid="online-editor-method" :options="METHOD_OPTIONS" :aria-label="t('requestWorkbench.method')" :disabled="!writable" /><span v-else-if="request.protocol === 'soap'" class="method-fixed" data-testid="online-editor-method">POST</span>
          <a-input
            v-model:value="baseUrl"
            class="url"
            data-testid="online-editor-base-url"
            :aria-label="t('online.baseUrl')"
            :placeholder="t('online.baseUrl')"
            :readonly="removed" :disabled="!writable && !removed"
          />
          <a-input
            v-model:value="requestPath" @blur="writable && splitPath(request)"
            class="url url-path"
            data-testid="online-editor-url"
            :aria-label="t('online.path')"
            :placeholder="t('online.path')"
            :readonly="removed" :disabled="!writable && !removed"
          />
        </div>
        <div class="request-actions">
          <slot v-if="!designing && !contractVisible" name="send" />
          <a-button
            v-if="writable"
            :type="$slots.send && !designing && !contractVisible ? 'default' : 'primary'"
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
      <p v-if="invalidControlDrafts" class="contract-invalid" role="alert" data-testid="online-invalid-contract">{{ t('design.fixInvalidContract') }}</p>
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
      <a-tabs v-show="!contractVisible" v-model:active-key="activeTab">
        <a-tab-pane v-for="location in parameterLocations" :key="location">
          <template #tab><span :data-testid="`online-tab-${location}`"><span :data-testid="location === 'query' ? 'online-tab-params' : location === 'header' ? 'online-tab-headers' : undefined">{{ t(`contract.location.${location}`) }}</span></span></template>
          <div class="panel parameter-panel" :data-testid="`online-parameters-${location}`">
            <ParameterBatchEditor :location="location" :bindings="parameterList(location)" :disabled="!writable"
              @apply="batch => applyParameters(location, batch)" />
            <ParameterField v-for="(binding, index) in parameterList(location)" :key="binding.id" :binding="binding" :index="index"
              :location="location" :models="assets.models" :view-model="viewModel" :components="parameterComponents(location)" :read-only="!writable"
              :draft-scope="parameterScope(location, binding.id)" :drafts="controlDrafts"
              @update:value="value => { if (writable) binding.value = value; }"
              @bind="bindParameter(location, index, $event)" @remove="removeParameter(location, index)"
              @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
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
              <HttpBodyEditor online :view-model="viewModel" :request="request" :models="assets.models" :read-only="!writable" :review-drafts="removed" :context-key="contextKey" :api="props.api"
                draft-scope="request.http.body" :drafts="controlDrafts" @update:control-draft="updateControlDraft"
                @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts"/>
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
      <ResponseEditor :view-model="viewModel" v-if="contractVisible && responses" :key="contextKey" :responses="responses" :assets="assets" :context-key="contextKey" :read-only="!writable"
        :selected-response-id="place.contractFocus?.response" @select-response="openContract" :actual-response="actualResponse"
        draft-scope="responses" :drafts="controlDrafts" @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
      <details v-else-if="responses && !designProject" class="request-extra" data-testid="online-response-contract">
        <summary>{{ t('requestWorkbench.responseContract') }}</summary>
        <ResponseEditor :view-model="viewModel" :key="contextKey" :responses="responses" :assets="assets" :context-key="contextKey" :read-only="!writable"
          draft-scope="responses" :drafts="controlDrafts" @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
      </details>
      <ProtocolEditor v-if="enterpriseOpen&&protocolTarget&&props.api?.protocolMarket" :key="contextKey" :target="protocolTarget"
        :value="namedProtocol" :read-only="!writable" :dispatch="props.api.protocolMarket" @apply="applyEnterprise" @close="enterpriseOpen=false" />
      <OnlineApiDesign v-if="designing && designProject && api" :asset="api" :project="designProject"
        :revision="online.execution.view?.assets.manifestHash ?? String(buffer?.version ?? '')"
        :invalid="invalidControlDrafts || !!addressError(request)" :read-only="!writable" :save-file="props.api?.debugSaveProjected" />
    </template>
  </section>
</template>

<style scoped>
.protocol-name{display:inline-block;max-width:12ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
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
.field-error { margin: 4px 0 0; color: var(--fail); font-size: var(--font-size-xs); line-height: 1.5; }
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
