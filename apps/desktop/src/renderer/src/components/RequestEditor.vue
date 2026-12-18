<script setup lang="ts">
import { directoryModuleLabel, distinguishDestinations, destinationPath } from "../directoryLabels.js";
import { formatRequestAddress as requestUrl, parseRequestAddress } from "@apicc/core/request/address";
import { addressError, applyAddress, splitPath, protocolBaseUrl } from "../lib/requestAddress.js";
import RequestAddressIssue from "./RequestAddressIssue.vue";
import ParameterBatchEditor from "./ParameterBatchEditor.vue";
import { applyParameterBatch, type ParameterBatch } from "../lib/parameterBatch.js";
import { switchProtocolDraft } from "../stores/assetDrafts.js";
import { computed, inject, nextTick, ref, toRaw, watch } from "vue";
import CopyTargetImpact from "./CopyTargetImpact.vue";
import EffectiveSettings from "./EffectiveSettings.vue";
import { authSelection, commonOverrides, settingsKey } from "../stores/containerSettings.js";
import { useI18n } from "vue-i18n";
import { DeleteOutlined, DownOutlined, EllipsisOutlined, PlusOutlined, SlidersOutlined } from "@ant-design/icons-vue";
import { Alert as AAlert, Button as AButton, Checkbox as ACheckbox, Input as AInput, Modal as AModal, RadioButton as ARadioButton, RadioGroup as ARadioGroup, Select as ASelect, TabPane as ATabPane, Tabs as ATabs, Textarea as ATextarea, Tooltip as ATooltip } from "ant-design-vue";
import { InfoCircleOutlined } from "@ant-design/icons-vue";
import type { ApiRequest, ComponentAsset, DebugFieldState, ModelAsset, MultipartEntry, ParameterBinding, RequestBody } from "@apicc/core";
import { CollectionLocatorSchema, FolderLocatorSchema } from "../../../shared/locations.js";
import type { SchemaNode } from "@apicc/core/schema";
import type { ApiccApi, CreateComponentInput, CreateModelInput } from "../../../shared/types.js";
import type { ApiParentLocator, ComponentLocator, ModelLocator, ProjectLocator, RequestSaveTarget } from "../../../shared/locations.js";
import type { LocalProjectTreeNodeDTO } from "../../../shared/tree-dto.js";
import type { ParameterListKey, useEditorStore } from "../stores/editor.js";
import type { useDebugStore } from "../stores/debug.js";
import type { useCasesStore } from "../stores/cases.js";
import { debugVerdict } from "../execution/debugVerdict.js";
import type { RequestTab } from "../stores/requestTabs.js";
import { apiSessionKey } from "../stores/localIdentity.js";
import type { DeleteAssetResult } from "../stores/assets.js";
import type { ProjectAssetTarget } from "../projectAssetTarget.js";
import EmptyState from "./EmptyState.vue";
import SchemaEditor from "./SchemaEditor.vue";
import ResponseEditor from "./ResponseEditor.vue";
import RequestLinkedCases from "./RequestLinkedCases.vue";
import CredentialEditor from "./CredentialEditor.vue";
import OAuthManager from "./OAuthManager.vue";
import ProjectAssetsPanel from "./ProjectAssetsPanel.vue";
import MockPanel from "./MockPanel.vue";
import RequestPreview from "./RequestPreview.vue";
import DebugSettings from "./DebugSettings.vue";
import DebugEnvironmentMenu from "./DebugEnvironmentMenu.vue";
import ActionMenu from "./ActionMenu.vue";
import { debugEnvironmentSelection, type DebugEnvironmentSelection } from "../debugEnvironment.js";
import { LocalWorkspaceError, type LocalWorkspaceFailure } from "../../../shared/workspace-refresh.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { isRefreshableFailure } from "../stores/diskDrafts.js";

const emit = defineEmits<{ "new-free-request": []; "collaboration-history": [trigger: HTMLElement | undefined]; "clear-parameter-draft": [prefix: string] }>();

const props = defineProps<{
  editor: ReturnType<typeof useEditorStore>;
  debug: ReturnType<typeof useDebugStore>;
  cases?: ReturnType<typeof useCasesStore>;
  api?: ApiccApi;
  assets?: {
    projectLocator: ProjectLocator | null;
    models: ModelAsset[];
    components: ComponentAsset[];
    createModel(input: CreateModelInput): Promise<ModelAsset>;
    saveModel(locator: ModelLocator, model: ModelAsset): Promise<ModelAsset>;
    createComponent(input: CreateComponentInput): Promise<ComponentAsset>;
    saveComponent(locator: ComponentLocator, component: ComponentAsset): Promise<ComponentAsset>;
    deleteAsset(input: { kind: "model"; locator: ModelLocator } | { kind: "component"; locator: ComponentLocator }): Promise<DeleteAssetResult>;
  };
  projectLocator?: ProjectLocator | null;
  requestTab?: RequestTab | null;
  environmentSelection?: DebugEnvironmentSelection | null;
  environmentLoading?: boolean;
  projectEnvironment?: DebugEnvironmentSelection;
  requestPath?: string;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
  viewProjectAsset?: (target: ProjectAssetTarget, trigger: HTMLElement) => void;
  sharedCredentialStatusRevision?: number;
  suggestCases?: (trigger: HTMLElement) => void;
  compactSuggest?: boolean;
  suggestingCases?: boolean;
  captureResponseExpansion?: () => (() => void);
  models?: ModelAsset[];
  projectTools?: boolean;
  hasDrafts?: boolean;
  projectNode?: LocalProjectTreeNodeDTO | null;
  createFreeModule?: (tab: RequestTab, name: string) => Promise<ApiParentLocator>;
  saveFreeRequest?: (tab: RequestTab, targetParent: RequestSaveTarget, name: string, request: ApiRequest, fields: DebugFieldState[]) => Promise<{ tabId: string; generation: number } | undefined>;
  reloadSaveTargets?: (tab: RequestTab) => Promise<void>;
  refreshDisk?: () => Promise<void>;
  refreshingDisk?: boolean;
  diskRefreshEpoch?: number;
}>();
const { t, locale } = useI18n();
const isFreeRequest = computed(() => props.requestTab?.source.kind === "free");
const containerSettings = inject(settingsKey, undefined);
const inherits = computed(() => !!containerSettings && !isFreeRequest.value && !!props.editor.api);
const freeSession = computed(() => {
  const tab = props.requestTab;
  if (!tab || tab.source.kind !== "free" || props.editor.activeFreeId !== tab.tabId) return null;
  const session = props.editor.freeSessions[tab.tabId];
  return session?.root === tab.root && session.draftId === tab.source.draftId
    && session.project.workspaceId === tab.source.project.workspaceId
    && session.project.groupId === tab.source.project.groupId
    && session.project.projectId === tab.source.project.projectId ? session : null;
});
const request = computed<ApiRequest | null>(() => {
  const tab = props.requestTab;
  if (!tab) return props.editor.api?.contract.request ?? null;
  if (tab.source.kind === "free") return freeSession.value?.request ?? null;
  const key = apiSessionKey(tab.root, tab.source.locator);
  if (!key || props.editor.activeKey !== key) return null;
  const session = props.editor.sessions[key];
  return session?.root === tab.root ? session.api.contract.request : null;
});
const tabDebugState = computed(() => props.requestTab ? props.debug.requestTabState(props.requestTab) : null);
const currentRestoreMatches = computed(() => {
  if (tabDebugState.value && props.requestTab) {
    return tabDebugState.value.root === props.requestTab.root && tabDebugState.value.generation === props.requestTab.generation;
  }
  const activeKey = props.editor.activeKey;
  const session = activeKey ? props.editor.sessions[activeKey] : undefined;
  return !!session && props.debug.restoredTargetKey === activeKey
    && props.debug.restoredTargetGeneration === session.generation;
});
const pendingRestoreFields = computed(() => currentRestoreMatches.value
  ? (tabDebugState.value?.fields ?? props.debug.restoredFields).filter((field) => field.needsInput) : []);
const bodyText = computed(() => {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  return body && (body.kind === "json" || body.kind === "xml" || body.kind === "text") ? body : null;
});
const urlencodedFields = computed(() => {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  return body?.kind === "urlencoded" ? body.fields : [];
});
const multipartEntries = computed(() => {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  return body?.kind === "multipart" ? body.entries : [];
});
const metadata = computed(() => isFreeRequest.value ? null : props.editor.api?.contract.metadata ?? null);
const credentialContextKey = computed(() => {
  const tab = props.requestTab;
  if (tab) return JSON.stringify({
    root: tab.root,
    project: tab.project,
    tabId: tab.tabId,
    source: tab.source.kind === "asset" ? { kind: tab.source.kind, locator: tab.source.locator } : { kind: tab.source.kind, draftId: tab.source.draftId },
    generation: tab.generation,
  });
  const activeKey = props.editor.activeKey;
  const session = activeKey ? props.editor.sessions[activeKey] : undefined;
  if (!session) return "";
  return JSON.stringify({
    root: session.root,
    project: props.projectLocator,
    locator: session.locator,
    generation: session.generation,
  });
});
const saveFeedback = ref<"" | "debugLoop.freeSavedInherited" | "debugLoop.requestSaved" | "editor.saved">("");
const saveError = ref("");
const saveDiskFailure = ref<LocalWorkspaceFailure | null>(null);
const diskConflict = computed(() => props.editor.activeKey ? props.editor.sessions[props.editor.activeKey]?.diskConflicts : undefined);
const blockedAssetSave = computed(() => Object.values(diskConflict.value ?? {}).some(Boolean));
watch(() => props.diskRefreshEpoch, () => {
  if (saveDiskFailure.value) { saveDiskFailure.value = null; saveError.value = ""; }
});
const freeSaveOpen = ref(false);
const freeModuleOpen = ref(false);
const freeSaveBusy = ref(false);
const freeSaveNeedsReload = ref(false);
const freeSaveName = ref("");
const freeSaveParentKey = ref("");
const freeModuleName = ref("");
let freeSaveOperation = 0;
const settingsOpen = ref(false);
const previewOpen = ref(false);
const metadataOpen = ref(false);
const linkedCasesOpen = ref(false);
const parameterDetails = ref<string[]>([]);
const cancelError = ref("");
let saveOperation = 0;
const savingKeys = ref(new Set<string>());
const savingCurrent = computed(() => savingKeys.value.has(credentialContextKey.value));
const invalidAddress = computed(() => !!addressError(request.value));
const chosenFileInfo = ref<Record<string, { name: string; size: number }>>({});
const editorElement = ref<HTMLElement | null>(null);
let renderedRequestScroll: { element: HTMLElement; owner: string } | undefined;
const localRequestPanel = ref("path");
const requestPanel = computed({
  get: () => tabDebugState.value?.requestPanel ?? localRequestPanel.value,
  set: (value: string) => {
    localRequestPanel.value = value;
    if (tabDebugState.value) tabDebugState.value.requestPanel = value;
  },
});
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const authKinds = ["none", "bearer", "basic", "apikey"];
import { bodyKinds, editBodyKind } from "../lib/requestBody.js";
const parameterLocations = ["path", "query", "header", "cookie"] as const;
type ParameterLocation = (typeof parameterLocations)[number];
const parameterKeys: Record<ParameterLocation, ParameterListKey> = {
  path: "pathParams", query: "query", header: "headers", cookie: "cookies",
};
const credentialProjectLocator = computed(() => props.requestTab?.project ?? props.projectLocator ?? null);
const oauthManagedState = ref<"managed" | "unmanaged" | "unknown">("unmanaged");
const credentialManagementOpen = ref(false);
const oauthManagementOpen = ref(false);
const sharedAuth = computed(() => {
  const auth = request.value?.auth;
  if (auth?.kind !== "componentRef") return null;
  const asset = props.assets?.components.find((item): item is Extract<ComponentAsset, { kind: "auth" }> => item.kind === "auth" && item.id === auth.componentId);
  return { id: auth.componentId, asset };
});
const effectiveAuth = computed(() => sharedAuth.value ? sharedAuth.value.asset?.definition : request.value?.auth);
const authReference = computed(() => {
  const auth = effectiveAuth.value;
  if (auth?.kind === "bearer") return auth.token.id;
  if (auth?.kind === "basic") return auth.password.id;
  if (auth?.kind === "apikey") return auth.value.id;
  return null;
});
const editorTitle = computed(() => isFreeRequest.value ? t("requestTabs.freeName") : metadata.value?.name || t("requestWorkbench.title"));
const methodTone = computed(() => {
  const current = request.value;
  const method = (current && "method" in current ? current.method : "GET").toLowerCase();
  if (method === "get" || method === "head") return "method-get";
  if (method === "post") return "method-post";
  if (method === "put") return "method-put";
  if (method === "patch") return "method-patch";
  if (method === "delete") return "method-delete";
  return "method-other";
});
const authKindLabel = computed(() => {
  const auth = effectiveAuth.value;
  if (!auth) return "";
  return t(`contract.auth.${auth.kind === "componentRef" ? "componentRef" : auth.kind}`);
});
const bodyKindLabel = computed(() => {
  const current = request.value;
  if (!current || current.protocol !== "http") return "";
  return t(`contract.body.${current.body.kind}`);
});
const protocolItems = computed(() => (["http", "websocket", "soap"] as const).map((key) => ({
  key, label: t(`protocol.${key}`), checked: request.value?.protocol === key, testId: `request-protocol-${key}`,
})));
const moreItems = computed(() => [
  ...(props.suggestCases && props.compactSuggest && !isFreeRequest.value ? [{ key: "suggest-cases", label: t("ai.suggestBtn"),
    disabled: props.editor.readOnly || props.suggestingCases, testId: "ai-suggest-btn" }] : []),
  ...(!isFreeRequest.value ? [{ key: "save-request", label: t("requestWorkbench.saveRequestOnly"),
    disabled: savingCurrent.value || invalidAddress.value || props.editor.readOnly || props.refreshingDisk || !!diskConflict.value?.request || pendingRestoreFields.value.length > 0, testId: "save-request-btn" }] : []),
  { key: "preview", label: t("requestPreview.title"), disabled: !props.api || !props.projectNode || !props.projectLocator || !!freeSession.value?.urlDraftInvalid, testId:"request-preview-open" },
  { key: "settings", label: t("debugLoop.settings"), disabled: !props.api, testId: "debug-settings-open" },
  { key: "history", label: t("collaboration.chooseDebugHistory"), testId: "collaboration-open-history" },
]);
const requestMore = ref<InstanceType<typeof ActionMenu>>();
watch(() => props.compactSuggest, (compact) => {
  const focused = document.activeElement;
  if (compact && focused instanceof HTMLElement && focused.matches('.request-heading [data-testid="ai-suggest-btn"]')) {
    void nextTick(() => editorElement.value?.closest(".editor")?.querySelector<HTMLElement>('[data-testid="request-more"]')?.focus({ preventScroll: true }));
  } else if (!compact && focused instanceof HTMLElement && focused.matches('[data-menu-owner="request-more"] [data-testid="ai-suggest-btn"]')) {
    requestMore.value?.close(false);
    void nextTick(() => editorElement.value?.closest(".editor")?.querySelector<HTMLElement>('.request-heading [data-testid="ai-suggest-btn"]')?.focus({ preventScroll: true }));
  }
});
const sending = computed(() => tabDebugState.value?.sending ?? props.debug.sending);
const runId = computed(() => tabDebugState.value ? tabDebugState.value.activeRunId : props.debug.activeRunId);
const cancellingRun = computed(() => tabDebugState.value ? tabDebugState.value.cancelRunId : props.debug.cancelRunId);
const sendAction = computed(() => sending.value && runId.value ? "cancel" : sending.value ? "busy" : "send");
const sendDisabled = computed(() => sendAction.value === "cancel"
  ? runId.value === cancellingRun.value
  : sendAction.value === "busy" || invalidAddress.value || diskConflict.value?.asset?.reason === "deleted"
    || pendingRestoreFields.value.length > 0 || (environmentUnavailable.value && !legacyEnvironmentDifference.value)
    || !!freeSession.value?.urlDraftInvalid);

function selectProtocol(key: string) {
  if (key === "http" || key === "websocket" || key === "soap") switchProtocol(key);
}

function selectRequestAction(key: string) {
  if (key === "suggest-cases") {
    const trigger = document.activeElement;
    if (props.compactSuggest && !props.editor.readOnly && !props.suggestingCases && trigger instanceof HTMLElement) props.suggestCases?.(trigger);
  } else if (key === "save-request") void saveRequest(true);
  else if (key === "preview") previewOpen.value = true;
  else if (key === "settings") settingsOpen.value = true;
  else if (key === "history") emit("collaboration-history", document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
}

function toggleParameterDetails(id: string) {
  parameterDetails.value = parameterDetails.value.includes(id)
    ? parameterDetails.value.filter((key) => key !== id) : [...parameterDetails.value, id];
}

const freeSaveParents = computed(() => {
  const project = props.projectNode;
  const tab = props.requestTab;
  const result: Array<{ key: string; label: string; target: RequestSaveTarget; disabled?: boolean }> = [];
  if (project && tab && tab.source.kind === "free"
    && project.locator.workspaceId === tab.project.workspaceId
    && project.locator.groupId === tab.project.groupId
    && project.locator.projectId === tab.project.projectId) {
    const modules = project.children.flatMap(c => c.kind === "collection" ? [c.label] : []);
    const defaults = project.children.filter((child) => child.kind === "collection" && child.isDefault);
    const defaultCollection = defaults.length === 1 ? defaults[0] : undefined;
    const target: RequestSaveTarget = { kind: "project-default", expectedCollectionId: defaultCollection?.id ?? null };
    result.push({ key: JSON.stringify(target), target, disabled: defaults.length > 1,
      label: t("projectDirectory.defaultTarget", { name: defaultCollection?.label ?? t("projectDirectory.defaultCollectionName") }) });
    for (const child of project.children) {
      if (child.kind !== "collection") continue;
      const collectionLocator = CollectionLocatorSchema.parse(child.locator);
      if (child.id !== defaultCollection?.id) result.push({ key: JSON.stringify(collectionLocator), label: child.label, target: collectionLocator });
      const visitFolders = (nodes: typeof child.children, prefix: string): void => {
        for (const node of nodes ?? []) {
          if (node.kind !== "folder") continue;
          const folderLocator = FolderLocatorSchema.parse(node.locator);
          const label = `${prefix} / ${node.label}`;
          result.push({ key: JSON.stringify(folderLocator), label, target: folderLocator });
          visitFolders(node.children ?? [], label);
        }
      };
      visitFolders(child.children ?? [], directoryModuleLabel(child.label, child === defaultCollection, modules,
        name => t("projectDirectory.defaultTarget", { name })));
    }
  }
  return distinguishDestinations(result, item => destinationPath(item.target));
});
const freeSaveTarget = computed(() => freeSaveParents.value.find((item) => item.key === freeSaveParentKey.value && !item.disabled));
const freeSaveAmbiguous = computed(() => freeSaveParents.value.some((item) => item.disabled));
const freeSaveTargetMissing = computed(() => !!freeSaveParentKey.value && !freeSaveParents.value.some((item) => item.key === freeSaveParentKey.value));

watch(credentialContextKey, () => {
  saveOperation += 1;
  saveFeedback.value = "";
  saveError.value = "";
  freeSaveOperation += 1;
  freeSaveOpen.value = false;
  freeSaveBusy.value = false;
  freeSaveNeedsReload.value = false;
  freeSaveParentKey.value = "";
  freeSaveName.value = "";
  freeModuleName.value = "";
  metadataOpen.value = false;
  linkedCasesOpen.value = false;
  parameterDetails.value = [];
  previewOpen.value = false;
  settingsOpen.value = false;
  cancelError.value = "";
}, { flush: "sync" });
watch(runId, () => { cancelError.value = ""; });

function openFreeSaveDialog() {
  saveError.value = "";
  saveFeedback.value = "";
  const source = props.requestTab?.source;
  const parent = source?.kind === "free" ? source.saveParent : undefined;
  if (freeSession.value?.copy && !freeSaveName.value) freeSaveName.value=freeSession.value.copy.contract.metadata.name;
  const currentDefault = freeSaveParents.value.find((item) => "kind" in item.target);
  freeSaveParentKey.value = parent === null ? currentDefault?.key ?? "" : parent ?
    freeSaveParents.value.find((item) => "kind" in item.target && !("folderIds" in parent)
      && item.target.expectedCollectionId === parent.collectionId)?.key ?? JSON.stringify("folderIds" in parent ? FolderLocatorSchema.parse(parent) : CollectionLocatorSchema.parse(parent)) : "";
  freeModuleOpen.value = !!freeModuleName.value || !props.projectNode?.children.length;
  freeSaveOpen.value = true;
}

function closeFreeSaveDialog() {
  if (!freeSaveBusy.value) freeSaveOpen.value = false;
}

async function reloadSaveTargets() {
  const tab = props.requestTab;
  if (!tab || tab.source.kind !== "free" || tab.source.saveParent === undefined || !props.reloadSaveTargets || freeSaveBusy.value) return;
  const operation = ++freeSaveOperation;
  freeSaveBusy.value = true;
  try {
    await props.reloadSaveTargets(tab);
    if (operation !== freeSaveOperation) return;
    freeSaveParentKey.value = "";
    freeSaveNeedsReload.value = false;
    saveError.value = "";
  } catch (error) {
    if (operation === freeSaveOperation) saveError.value = error instanceof Error ? error.message : String(error);
  } finally {
    if (operation === freeSaveOperation) freeSaveBusy.value = false;
  }
}

async function onCreateFreeModule() {
  const tab = props.requestTab;
  const name = freeModuleName.value.trim();
  if (!tab || tab.source.kind !== "free" || !props.createFreeModule || !name) return;
  const operation = ++freeSaveOperation;
  freeSaveBusy.value = true;
  saveError.value = "";
  try {
    const locator = await props.createFreeModule(tab, name);
    if (operation !== freeSaveOperation || props.requestTab?.tabId !== tab.tabId
      || props.requestTab.generation !== tab.generation || props.requestTab.source.kind !== "free") return;
    const key = JSON.stringify("folderIds" in locator ? FolderLocatorSchema.parse(locator) : CollectionLocatorSchema.parse(locator));
    freeSaveParentKey.value = key;
    freeModuleName.value = "";
    freeModuleOpen.value = false;
  } catch (error) {
    if (operation === freeSaveOperation) saveError.value = error instanceof Error ? error.message : String(error);
  } finally {
    if (operation === freeSaveOperation) freeSaveBusy.value = false;
  }
}

async function submitFreeSave() {
  const tab = props.requestTab;
  const current = request.value;
  const target = freeSaveTarget.value?.target;
  if (!tab || tab.source.kind !== "free" || !current || !target || !props.saveFreeRequest || !freeSaveName.value.trim()
    || freeSaveBusy.value || freeSaveNeedsReload.value) return;
  if (freeSession.value?.urlDraftInvalid) {
    saveError.value = t("editor.invalidFullUrl");
    return;
  }
  if (tabDebugState.value?.fields.some((field) => field.needsInput)) {
    saveError.value = t("debugLoop.restoreFieldsRequired");
    return;
  }
  const operation = ++freeSaveOperation;
  freeSaveBusy.value = true;
  saveError.value = "";
  try {
    const receipt = await props.saveFreeRequest(tab, target, freeSaveName.value.trim(), cloneContract(current),
      (tabDebugState.value?.fields ?? []).map((field) => ({ ...field })));
    const active = props.requestTab;
    if (!receipt || !active || active.source.kind !== "asset" || active.tabId !== receipt.tabId
      || active.generation !== receipt.generation) return;
    saveFeedback.value = "debugLoop.freeSavedInherited";
    freeSaveOpen.value = false;
  } catch (error) {
    if (operation === freeSaveOperation) {
      const message = error instanceof Error ? error.message : String(error);
      const targetMissing = message.includes("REQUEST_SAVE_TARGET_MISSING");
      const revisionConflict = error instanceof LocalWorkspaceError
        ? error.failure.reason === "revision-conflict"
        : /project source revision conflict/i.test(message);
      if (tab.source.saveParent !== undefined && (targetMissing || revisionConflict)) freeSaveNeedsReload.value = true;
      saveError.value = targetMissing ? t("projectDirectory.targetMissing")
        : message.includes("directory-name-conflict") ? t("onlineDirectory.errors.name-conflict")
        : message.endsWith("Workspace write failed; no success was recorded.") ? t("projectDirectory.writeFailed")
        : message.includes("REQUEST_SAVE_DEFAULT_AMBIGUOUS") ? t("projectDirectory.defaultAmbiguous")
        : revisionConflict ? t(tab.source.saveParent === undefined ? "projectDirectory.revisionConflictFree" : "projectDirectory.revisionConflict")
        : diskErrorMessage(error, t);
    }
  } finally {
    if (operation === freeSaveOperation) freeSaveBusy.value = false;
  }
}

watch(() => request.value, (value) => {
  const session = freeSession.value;
  if (!session || !value) return;
  session.draftRevision += 1;
  if (!session.urlDraftInvalid) session.urlDraft = requestUrl(value);
}, { deep: true, flush: "sync" });

watch(() => request.value, () => {
  if (props.requestTab && tabDebugState.value) props.debug.refreshRequestTabRestoreFields(props.requestTab, props.editor);
  else props.debug.refreshRestoredFields(props.editor);
}, { deep: true, flush: "post" });

watch([credentialContextKey, editorElement], ([owner, element]) => {
  renderedRequestScroll = undefined;
  if (!element) return;
  element.scrollTop = tabDebugState.value?.requestScrollTop ?? 0;
  renderedRequestScroll = { element, owner };
}, { immediate: true, flush: "post" });

function captureRequestScroll(event: Event) {
  if (tabDebugState.value && renderedRequestScroll?.owner === credentialContextKey.value
    && renderedRequestScroll.element === event.currentTarget) {
    tabDebugState.value.requestScrollTop = renderedRequestScroll.element.scrollTop;
  }
}

function cloneContract<T>(value: T): T {
  return JSON.parse(JSON.stringify(toRaw(value))) as T;
}

function secretRef() {
  return { id: crypto.randomUUID(), policy: "test-auto" };
}

function switchProtocol(next: ApiRequest["protocol"]) {
  const current = request.value;
  const session = freeSession.value ?? (props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined);
  if (!session || !current || current.protocol === next || props.editor.readOnly || freeSession.value?.urlDraftInvalid) return;
  const saved = JSON.parse(session.snapshot);
  const common = {
    ...commonOverrides(current),
    baseUrl: protocolBaseUrl(current.baseUrl, next),
    path: current.path,
    pathParams: cloneContract(current.pathParams),
    query: cloneContract(current.query),
    headers: cloneContract(current.headers),
    cookies: cloneContract(current.cookies),
    auth: cloneContract(current.auth),
  };
  setRequest(switchProtocolDraft(session.protocolDrafts, current, freeSession.value ? saved : saved.contract.request,
    next === "http" ? { ...common, protocol: "http", method: "GET", body: { kind: "none" } }
      : next === "websocket" ? { ...common, protocol: "websocket" } : { ...common, protocol: "soap", method: "POST", envelope: "" }));
  if (freeSession.value && request.value) {
    freeSession.value.urlDraft = requestUrl(request.value);
    freeSession.value.urlDraftInvalid = false;
  }
}

function setRequest(value: ApiRequest) {
  if (freeSession.value) freeSession.value.request = value;
  else if (props.editor.api) props.editor.api.contract.request = value;
}

const environment = computed(() => props.projectEnvironment ?? (props.environmentSelection === undefined
  ? debugEnvironmentSelection(props.editor, props.debug, props.requestTab) : props.environmentSelection));
const selectedEnvironmentId = computed(() => environment.value?.value ?? "");
const environmentUnavailable = computed(() => {
  const selection = environment.value;
  return !!selection?.value && !selection.options.some((option) => option.key === selection.value);
});
const legacyEnvironmentDifference = computed(() => {
  const project = props.projectEnvironment;
  const state = tabDebugState.value;
  return !!project && !!state && !state.projectEnvironmentAdopted && state.selectedEnvironmentId !== project.value;
});
const previousEnvironmentId = computed(() => tabDebugState.value?.selectedEnvironmentId ?? null);
const previousEnvironmentUnavailable = computed(() => !!previousEnvironmentId.value
  && !environment.value?.options.some(option => option.key === previousEnvironmentId.value));
const environmentLabel = (id: string | null) => id === null ? t("editor.noEnv")
  : environment.value?.options.find(option => option.key === id)?.name ?? t("environmentShortcut.unavailable");
const environmentChoiceOpen = ref(false);
watch(() => [props.projectEnvironment?.owner, props.projectEnvironment?.value, tabDebugState.value, previousEnvironmentId.value], () => {
  environmentChoiceOpen.value = false;
}, { flush: "sync" });

const oauthContextKey = computed(() => JSON.stringify({
  root: props.requestTab?.root ?? null,
  project: credentialProjectLocator.value,
  tabId: props.requestTab?.tabId ?? null,
  source: props.requestTab?.source.kind === "asset"
    ? { kind: "asset", locator: props.requestTab.source.locator }
    : props.requestTab?.source.kind === "free"
      ? { kind: "free", draftId: props.requestTab.source.draftId }
      : null,
  generation: props.requestTab?.generation ?? null,
  environmentId: selectedEnvironmentId.value || null,
  sharedComponentId: sharedAuth.value?.id ?? null,
  bearerRef: effectiveAuth.value?.kind === "bearer" ? effectiveAuth.value.token : null,
}));

watch(credentialContextKey, () => {
  oauthManagedState.value = props.requestTab ? "unknown" : "unmanaged";
  credentialManagementOpen.value = false;
  oauthManagementOpen.value = false;
}, { flush: "sync" });

function updateRequestAuth(auth: ApiRequest["auth"]): void {
  const current = request.value;
  if (!current || props.editor.readOnly) return;
  current.auth = auth;
}

function onSend() {
  if (legacyEnvironmentDifference.value) {
    environmentChoiceOpen.value = true;
    return;
  }
  if (!environmentUnavailable.value) sendRequest(props.projectEnvironment?.value);
}

function sendRequest(environmentOverride?: string | null) {
  const onAccepted = props.captureResponseExpansion?.();
  const state = tabDebugState.value;
  const originalEnvironment = state?.selectedEnvironmentId;
  if (props.requestTab) {
    void props.debug.sendRequestTab(props.requestTab, props.editor, undefined, () => {
      if (state && environmentOverride !== undefined && state.selectedEnvironmentId === originalEnvironment) state.projectEnvironmentAdopted = true;
      onAccepted?.();
    }, environmentOverride);
  }
  else void props.debug.send(props.editor, undefined, onAccepted);
}

function chooseEnvironment(usePrevious: boolean) {
  if (!legacyEnvironmentDifference.value || sendDisabled.value
      || (usePrevious ? previousEnvironmentUnavailable.value : environmentUnavailable.value)) return;
  environmentChoiceOpen.value = false;
  sendRequest(usePrevious ? previousEnvironmentId.value : props.projectEnvironment?.value);
}

async function onCancel() {
  const current = runId.value;
  if (!current || sendDisabled.value) return;
  const tab = props.requestTab;
  cancelError.value = "";
  try {
    const result = tab ? await props.debug.cancelRequestTab(tab.tabId) : await props.debug.cancel();
    if (runId.value === current && props.requestTab === tab) {
      if (result.status !== "cancelled") cancelError.value = t("requestWorkbench.cancelUnconfirmed");
    }
  } catch (error) {
    if (runId.value === current && props.requestTab === tab) cancelError.value = error instanceof Error ? error.message : String(error);
  }
}

function runCommand() {
  if (sendDisabled.value) return;
  if (sendAction.value === "cancel") void onCancel();
  else onSend();
}

function updateFullUrl(value: string) {
  const session = freeSession.value;
  if (!session) return;
  session.draftRevision += 1;
  session.urlDraft = value;
  session.urlDraftInvalid = true;
  const current = request.value;
  if (!current || current.protocol !== "http") return;
  const parsed = parseRequestAddress(value, current.protocol, "full");
  if (!parsed.ok) return;
  applyAddress(current, { ...parsed, hasQuery:true }, false);
  session.urlDraft = value;
  session.urlDraftInvalid = false;
}

function parameterList(location: ParameterLocation): ParameterBinding[] {
  return request.value?.[parameterKeys[location]] ?? [];
}

function editParameterValue(location: ParameterLocation, binding: ParameterBinding, value: string) {
  if (request.value) props.editor.setParameterValue(request.value, parameterKeys[location], binding, value);
}

function clearParameterDraft(location: ParameterLocation, id: string) {
  if (!isFreeRequest.value && request.value && request.value === props.editor.api?.contract.request) {
    emit("clear-parameter-draft", `contract.request.${parameterKeys[location]}.${id}`);
  }
}

function applyParameters(location: ParameterLocation, batch: ParameterBatch) {
  if (props.editor.readOnly || !request.value || batch.source !== parameterList(location)) return;
  request.value[parameterKeys[location]] = applyParameterBatch(batch,
    (binding, value) => editParameterValue(location, binding, value));
  for (const item of batch.removed) clearParameterDraft(location, item.id);
}

function addParameter(location: ParameterLocation) {
  const id = crypto.randomUUID();
  const item: ParameterBinding = {
    kind: "inline", id, name: "", schema: { kind: "scalar", type: "string" },
    required: false, enabled: true, description: "", value: "",
  };
  parameterList(location).push(item);
}

function removeParameter(location: ParameterLocation, index: number) {
  if (props.editor.readOnly) return;
  const [removed] = parameterList(location).splice(index, 1);
  if (removed) clearParameterDraft(location, removed.id);
}

function parameterComponents(location: ParameterLocation): Extract<ComponentAsset, { kind: "parameter" }>[] {
  const components = props.assets?.components ?? [];
  return components.filter((component): component is Extract<ComponentAsset, { kind: "parameter" }> =>
    component.kind === "parameter" && component.definition.location === location);
}

function bindParameter(location: ParameterLocation, index: number, componentId: string) {
  const list = parameterList(location);
  const previous = list[index];
  if (props.editor.readOnly || !previous || !componentId) return;
  const component = parameterComponents(location).find((entry) => entry.id === componentId);
  if (!component) return;
  list.splice(index, 1, {
    kind: "componentRef", id: previous.id, componentId: component.id, expectedKind: "parameter",
    ...(previous.value === undefined ? {} : { value: previous.value }), enabled: previous.enabled,
  });
  if (previous.kind === "inline") clearParameterDraft(location, previous.id);
}

function setAuthKind(kind: string) {
  const current = request.value;
  if (!current || props.editor.readOnly) return;
  if (kind === "none" && inherits.value) current.disableInheritedAuth = true;
  else delete current.disableInheritedAuth;
  if (kind === "none" || kind === "inherit") current.auth = { kind: "none" };
  else if (kind === "bearer") current.auth = { kind: "bearer", token: secretRef() };
  else if (kind === "basic") current.auth = { kind: "basic", username: "", password: secretRef() };
  else if (kind === "apikey") current.auth = { kind: "apikey", name: "", placement: "header", value: secretRef() };
  else if (kind.startsWith("component:")) current.auth = { kind: "componentRef", componentId: kind.slice("component:".length), expectedKind: "auth" };
}

function setBodyKind(kind: string) {
  const current = request.value;
  if (!current || current.protocol !== "http") return;
  current.body = editBodyKind(current.body,kind);
}

function setBodyText(value: string) {
  if (bodyText.value) bodyText.value.content = value;
}

function bodySchema(): SchemaNode | undefined {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  return body && (body.kind === "json" || body.kind === "xml" || body.kind === "text") ? body.schema : undefined;
}

function updateBodySchema(schema: SchemaNode | undefined) {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  if (!body || (body.kind !== "json" && body.kind !== "xml" && body.kind !== "text")) return;
  if (schema === undefined) delete body.schema;
  else body.schema = schema;
}

function bodyExamples(): unknown[] {
  const schema = bodySchema();
  return schema?.examples ?? [];
}

function useBodyExample(index: number) {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  const example = bodyExamples()[index];
  if (!body || (body.kind !== "json" && body.kind !== "xml" && body.kind !== "text") || example === undefined) return;
  body.content = JSON.stringify(example, null, 2);
}

function addBodyEntry(body: Extract<RequestBody, { kind: "multipart" | "urlencoded" }>) {
  if (body.kind === "urlencoded") body.fields.push({ id: crypto.randomUUID(), name: "", value: "", enabled: true });
  else body.entries.push({ kind: "text", id: crypto.randomUUID(), name: "", value: "", enabled: true });
}

function removeBodyEntry(body: Extract<RequestBody, { kind: "multipart" | "urlencoded" }>, index: number) {
  if (body.kind === "urlencoded") body.fields.splice(index, 1);
  else body.entries.splice(index, 1);
}

function setMultipartEntryKind(index: number, kind: "text" | "file") {
  const body = request.value?.protocol === "http" ? request.value.body : undefined;
  const previous = body?.kind === "multipart" ? body.entries[index] : undefined;
  if (body?.kind !== "multipart" || !previous || previous.kind === kind) return;
  const next: MultipartEntry = kind === "file"
    ? { kind, id: previous.id, name: previous.name, file: { path: "" }, enabled: previous.enabled }
    : { kind, id: previous.id, name: previous.name, value: "", enabled: previous.enabled };
  body.entries.splice(index, 1, next);
}

async function chooseBinaryFile(target: { file: { path: string } }, key: string) {
  if (!props.api || props.editor.readOnly) return;
  try {
    const selected = await props.api.debugPickFile();
    if (!selected) return;
    target.file.path = selected.path;
    chosenFileInfo.value[key] = { name: selected.name, size: selected.size };
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : String(error);
  }
}

function localFileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

const linkedCasesTitle = computed(() => locale.value === "en" ? "Linked cases" : "关联用例");
const linkedCasesTrigger = ref<HTMLButtonElement>();
function closeLinkedCases(loaded: boolean) {
  linkedCasesOpen.value = false;
  if (loaded) {
    chosenFileInfo.value = {};
    saveFeedback.value = "";
    parameterDetails.value = [];
  }
  void nextTick(() => linkedCasesTrigger.value?.focus({ preventScroll: true }));
}

// 结果归属取自实际执行记录，不能跟随之后的用例选择或重命名。
const caseResult = computed(() => {
  const state = tabDebugState.value ?? props.debug;
  const result = state.result;
  if (isFreeRequest.value || state.sending || state.error || result?.mode !== "case") return null;
  const verdict = debugVerdict(result);
  const assertions = result.outcomes.flatMap(row => row.assertions);
  const failures = assertions.filter(row => !row.pass);
  return {
    name: result.outcomes[0]?.caseName ?? (result.replay.mode === "case" ? result.replay.case?.caseId : undefined),
    label: t(verdict === "skipped" || verdict === "incomplete" ? `caseResults.${verdict}` : `debugLoop.${verdict}`),
    verdict, passed: assertions.length - failures.length, failed: failures.length, message: failures[0]?.message,
  };
});

function metadataTags(value: string) {
  if (metadata.value) metadata.value.tags = value.split(",").map((tag) => tag.trim()).filter(Boolean);
}

async function saveRequest(requestOnly: boolean) {
  if (savingCurrent.value || invalidAddress.value || props.editor.readOnly || props.refreshingDisk || (requestOnly ? diskConflict.value?.request : blockedAssetSave.value) || !request.value || pendingRestoreFields.value.length) return;
  const operation = ++saveOperation;
  const key = credentialContextKey.value;
  savingKeys.value.add(key);
  const before = JSON.stringify(request.value);
  saveFeedback.value = "";
  saveError.value = "";
  saveDiskFailure.value = null;
  try {
    if (requestOnly) {
      await props.editor.saveRequestDraft(currentRestoreMatches.value ? tabDebugState.value?.fields ?? props.debug.restoredFields : []);
    } else await props.editor.save();
    if (operation === saveOperation && (before === JSON.stringify(request.value) || !props.editor.dirty)) saveFeedback.value = requestOnly ? "debugLoop.requestSaved" : "editor.saved";
  } catch (error) {
    if (operation === saveOperation) {
      saveDiskFailure.value = error instanceof LocalWorkspaceError ? error.failure : null;
      saveError.value = diskErrorMessage(error, t);
    }
  } finally {
    savingKeys.value.delete(key);
  }
}
</script>

<template>
  <section v-if="request" class="editor" data-testid="request-editor" :data-source-kind="isFreeRequest ? 'free' : 'asset'">
    <header class="editor-header">
      <div class="request-heading">
        <div class="request-heading-text">
          <div v-if="requestPath" class="request-path" :title="requestPath" tabindex="0">{{ requestPath }}</div>
          <h2 :title="editorTitle">{{ editorTitle }}</h2>
        </div>
        <span v-if="hasDrafts || editor.dirty" class="dirty-pill" data-testid="request-dirty">{{ t("editor.unsaved") }}</span>
        <button v-if="metadata" type="button" class="editor-detail-button" data-testid="asset-metadata-toggle"
          :aria-expanded="metadataOpen" @click="metadataOpen = !metadataOpen">{{ t("requestWorkbench.details") }}</button>
        <button v-if="metadata" ref="linkedCasesTrigger" type="button" class="editor-detail-button" data-testid="linked-cases-open"
          aria-haspopup="dialog" @click="linkedCasesOpen = true">{{ linkedCasesTitle }}</button>
        <RequestLinkedCases v-if="metadata && linkedCasesOpen" :title="linkedCasesTitle" :editor="editor" :debug="debug" :cases="cases"
          :tab-state="tabDebugState" :environment="environment" :project-environment-id="projectEnvironment?.value"
          :refreshing-disk="refreshingDisk" :capture-response-expansion="captureResponseExpansion" @close="closeLinkedCases" />
        <a-button v-if="metadata && suggestCases && !compactSuggest" size="small" data-testid="ai-suggest-btn"
          :aria-disabled="editor.readOnly || suggestingCases" :disabled="editor.readOnly"
          @click="!suggestingCases && suggestCases($event.currentTarget as HTMLElement)">{{ t("ai.suggestBtn") }}</a-button>
      </div>
      <div class="request-command" data-testid="request-command">
        <div class="request-address">
          <ActionMenu :key="credentialContextKey" class="protocol-trigger" test-id="editor-protocol" :label="t('requestWorkbench.protocol') + ' · ' + t(`protocol.${request.protocol}`)"
            :disabled="editor.readOnly || !!freeSession?.urlDraftInvalid" :items="protocolItems" @select="selectProtocol">
            {{ t(`protocol.${request.protocol}`) }} <DownOutlined />
          </ActionMenu>
          <a-select v-if="request.protocol === 'http'" v-model:value="request.method" class="method-select" :class="methodTone" data-testid="editor-method" :aria-label="t('requestWorkbench.method')" :disabled="editor.readOnly" :options="methods.map((value) => ({ label: value, value }))" />
          <span v-else-if="request.protocol === 'soap'" class="method-fixed method-post" data-testid="editor-method">POST</span>
          <a-input v-if="isFreeRequest && freeSession && request.protocol === 'http'" :value="freeSession.urlDraft" class="url full-url" data-testid="editor-full-url" :disabled="editor.readOnly" :aria-label="t('editor.fullUrl')" :placeholder="t('editor.fullUrl')" @update:value="updateFullUrl" />
          <template v-else>
            <a-input v-model:value="request.baseUrl" class="url base-url" data-testid="editor-base-url" :disabled="editor.readOnly" :aria-label="t('editor.baseUrl')" :placeholder="t('editor.baseUrl')" />
            <a-input v-model:value="request.path" @blur="!editor.readOnly && splitPath(request)" class="url url-path" data-testid="editor-path" :disabled="editor.readOnly" :aria-label="t('editor.path')" :placeholder="t('editor.path')" />
          </template>
        </div>
        <div class="request-actions">
          <DebugEnvironmentMenu v-if="!projectEnvironment" :selection="environment" :loading="environmentLoading" test-id="debug-env-select" />
          <button type="button" class="send-slot" :class="{ 'send-cancel': sendAction === 'cancel' }" data-testid="request-send-slot" :aria-busy="sending" :aria-disabled="sendDisabled" @click="runCommand">
            <span v-if="sending && sendAction !== 'cancel'" class="send-spinner" aria-hidden="true"></span>
            <span :data-testid="sendAction === 'cancel' ? 'debug-cancel' : 'send-btn'">{{ sendAction === "cancel" ? t('debugLoop.cancelRun') : sending ? t('editor.sending') : t('editor.send') }}</span>
          </button>
          <a-button v-if="!isFreeRequest" data-testid="save-btn" :loading="savingCurrent" :disabled="invalidAddress || savingCurrent || editor.readOnly || refreshingDisk || blockedAssetSave || pendingRestoreFields.length > 0" @click="saveRequest(false)">{{ t('editor.save') }}</a-button>
          <a-button v-else data-testid="save-free-btn" :disabled="invalidAddress || editor.readOnly || refreshingDisk || freeSession?.urlDraftInvalid || pendingRestoreFields.length > 0 || !props.saveFreeRequest" @click="openFreeSaveDialog">{{ freeSession?.copy?t("common.save"):t('debugLoop.freeSaveAsApi') }}</a-button>
          <ActionMenu ref="requestMore" :key="credentialContextKey" test-id="request-more" :label="t('requestWorkbench.more')" :items="moreItems" @select="selectRequestAction"><EllipsisOutlined /></ActionMenu>
        </div>
      </div>
      <RequestAddressIssue v-if="invalidAddress && !freeSession?.urlDraftInvalid" :request="request" :disabled="editor.readOnly"
        @remove-query="id => clearParameterDraft('query', id)" />
      <p v-if="caseResult" class="request-feedback case-result" role="status" data-testid="linked-case-result" :data-verdict="caseResult.verdict">
        <span :title="caseResult.name">{{ t("testWorkbench.result") }} · {{ caseResult.name }}</span>
        <strong>{{ caseResult.label }}</strong>
        <span v-if="caseResult.passed || caseResult.failed">{{ t("response.assertions") }} · {{ t("response.passed") }} {{ caseResult.passed }} · {{ t("response.failed") }} {{ caseResult.failed }}</span>
        <span v-else>{{ locale === "en" ? "No assertion results" : "无断言结果" }}</span>
        <span v-if="caseResult.message" class="assertion-failure" :title="caseResult.message">{{ caseResult.message }}</span>
      </p>
      <p v-if="freeSession?.urlDraftInvalid" class="request-feedback error" role="alert" data-testid="free-url-draft-error">{{ freeSession.urlDraft.includes('#') ? t('quality.removeFragment') : t('editor.invalidFullUrl') }}</p>
      <p v-if="environmentUnavailable" class="request-feedback error" role="status">{{ t("environmentShortcut.unavailable") }}</p>
      <section v-if="environmentChoiceOpen" class="migration-choice" data-testid="request-environment-migration"
        aria-labelledby="request-environment-title" @keydown.esc.stop="environmentChoiceOpen = false">
        <h3 id="request-environment-title">{{ t("projectWorkbench.environmentChangeTitle") }}</h3>
        <dl>
          <dt>{{ t("projectWorkbench.oldEnvironment") }}</dt><dd>{{ environmentLabel(previousEnvironmentId) }}</dd>
          <dt>{{ t("projectWorkbench.projectEnvironment") }}</dt><dd>{{ environmentLabel(projectEnvironment?.value ?? null) }}</dd>
        </dl>
        <p>{{ t("projectWorkbench.afterMigration") }}</p>
        <div class="migration-actions">
          <a-button :disabled="previousEnvironmentUnavailable" @click="chooseEnvironment(true)">{{ t("projectWorkbench.usePreviousEnvironment") }}</a-button>
          <a-button :disabled="environmentUnavailable" @click="chooseEnvironment(false)">{{ t("projectWorkbench.useProjectEnvironment") }}</a-button>
          <a-button @click="environmentChoiceOpen = false">{{ t("common.cancel") }}</a-button>
        </div>
      </section>
      <p v-if="cancelError" class="request-feedback error" role="alert">{{ cancelError }}</p>
      <span v-if="saveFeedback" class="request-feedback" role="status" data-testid="save-feedback">{{ saveFeedback === "debugLoop.requestSaved" && editor.dirty ? (locale.startsWith("zh") ? "请求已保存，其他修改未保存" : "Request saved. Other edits are unsaved.") : t(saveFeedback) }}</span>
      <span v-if="saveError" class="request-feedback error" role="alert" data-testid="save-error">{{ saveDiskFailure ? t(`diskRefresh.error.${saveDiskFailure.reason}`) : saveError }}</span>
      <a-button v-if="saveError && saveDiskFailure && refreshDisk && isRefreshableFailure(saveDiskFailure)" class="disk-retry" size="small" data-testid="request-refresh-disk"
        :disabled="refreshingDisk" @click="refreshDisk">{{ t("diskRefresh.action") }}</a-button>
    </header>

    <a-modal :open="freeSaveOpen" :title="freeSession?.copy ? (locale==='zh-CN'?'保存副本':'Save copy') : t('debugLoop.freeSaveTitle')" :confirm-loading="freeSaveBusy" @cancel="closeFreeSaveDialog">
      <div class="free-save-fields">
        <label for="free-save-name">{{ t("debugLoop.freeSaveName") }}</label>
        <a-input id="free-save-name" v-model:value="freeSaveName" data-testid="free-save-name" :disabled="freeSaveBusy" />
      </div>
      <template v-if="freeSaveParents.length">
        <div class="free-save-fields">
          <span class="free-save-label">{{ t('debugLoop.freeSaveLocation') }}
            <a-tooltip :title="t('debugLoop.freeSaveInheritanceNote')" :trigger="['hover', 'focus']">
              <button type="button" class="free-save-help" :aria-label="t('debugLoop.freeSaveInheritanceNote')"><InfoCircleOutlined /></button>
            </a-tooltip>
          </span>
          <a-select :disabled="freeSaveBusy" :value="freeSaveTargetMissing ? undefined : freeSaveParentKey || undefined" class="free-save-target"
            :placeholder="t('debugLoop.freeSaveTarget')" :aria-label="t('debugLoop.freeSaveTarget')"
            :options="freeSaveParents.map((item) => ({ label: item.label, value: item.key, disabled: item.disabled }))"
            data-testid="free-save-target" @update:value="(value) => { freeSaveParentKey = String(value); saveError = '' }" />
        </div>
        <CopyTargetImpact v-if="freeSession?.copy && freeSaveOpen" :source="freeSession.copySourceId" :target="freeSaveTarget?.target" />
        <a-checkbox v-if="freeSession?.copy" v-model:checked="freeSession.includeCopiedCases" :disabled="freeSaveBusy" data-testid="copy-with-cases">{{ locale==='zh-CN'?'包含测试用例':'Include test cases' }} ({{ freeSession.copy.cases.length }})</a-checkbox>
        <p v-if="freeSaveTargetMissing" role="alert" data-testid="free-save-target-missing">{{ t('projectDirectory.targetMissing') }}</p>
        <p v-if="freeSaveAmbiguous" role="status">{{ t('projectDirectory.defaultAmbiguous') }}</p>
        <a-button v-if="requestTab?.source.kind === 'free' && requestTab.source.saveParent !== undefined && (freeSaveNeedsReload || freeSaveTargetMissing)"
          data-testid="free-save-reload-targets" :loading="freeSaveBusy" @click="reloadSaveTargets">{{ t('projectDirectory.reloadTargets') }}</a-button>
      </template>
      <a-alert v-if="!projectNode?.children.length" type="info" show-icon :message="t('debugLoop.freeSaveNeedsModule')" data-testid="free-save-needs-module" />
      <a-button v-if="createFreeModule && projectNode?.children.length" type="link" class="free-save-toggle"
        data-testid="free-save-toggle-module" :disabled="freeSaveBusy" :aria-expanded="freeModuleOpen" @click="freeModuleOpen = !freeModuleOpen">
        {{ t(freeModuleOpen ? 'debugLoop.freeSaveCollapseModule' : 'debugLoop.freeSaveNewModule') }}
      </a-button>
      <div v-if="createFreeModule && (freeModuleOpen || !projectNode?.children.length)" class="free-save-new-module">
        <a-input v-model:value="freeModuleName" :aria-label="t('debugLoop.freeSaveModuleName')" :disabled="freeSaveBusy" data-testid="free-save-module-name" :placeholder="t('debugLoop.freeSaveModuleName')" />
        <a-button data-testid="free-save-create-module" :disabled="editor.readOnly || !freeModuleName.trim() || !props.createFreeModule" :loading="freeSaveBusy" @click="onCreateFreeModule">{{ t("debugLoop.freeSaveCreateModule") }}</a-button>
      </div>
      <a-alert v-if="saveError" type="error" show-icon :message="saveError" data-testid="free-save-error" />
      <template #footer>
        <a-button data-testid="free-save-cancel" :disabled="freeSaveBusy" @click="closeFreeSaveDialog">{{ t("debugLoop.freeSaveCancel") }}</a-button>
        <a-button type="primary" data-testid="free-save-submit" :disabled="editor.readOnly || freeSession?.urlDraftInvalid || !freeSaveTarget || freeSaveNeedsReload || !freeSaveName.trim() || !props.saveFreeRequest || pendingRestoreFields.length > 0 || tabDebugState?.fields.some((field) => field.needsInput)" :loading="freeSaveBusy" @click="submitFreeSave">{{ t("debugLoop.freeSaveSubmit") }}</a-button>
      </template>
    </a-modal>

    <div :key="requestTab ? credentialContextKey : undefined" ref="editorElement" class="editor-content" data-testid="request-editor-scroll" @scroll="captureRequestScroll">
    <section v-if="metadata && metadataOpen" class="metadata" :aria-label="t('requestWorkbench.details')">
      <a-input v-model:value="metadata.name" data-testid="asset-metadata-name" :disabled="editor.readOnly" :placeholder="t('contract.metadataName')" />
      <a-input v-model:value="metadata.description" data-testid="asset-metadata-description" :disabled="editor.readOnly" :placeholder="t('contract.metadataDescription')" />
      <a-input :value="metadata.tags.join(', ')" data-testid="asset-metadata-tags" :disabled="editor.readOnly" :placeholder="t('contract.metadataTags')" @update:value="metadataTags" />
      <a-input v-model:value="metadata.version" data-testid="asset-metadata-version" :disabled="editor.readOnly" :placeholder="t('contract.metadataVersion')" />
      <a-select v-model:value="metadata.status" data-testid="asset-metadata-status" :disabled="editor.readOnly" :options="['draft', 'published', 'deprecated'].map((value) => ({ label: t(`contract.status.${value}`), value }))" />
    </section>
    <a-tabs v-model:active-key="requestPanel">
      <a-tab-pane v-for="location in parameterLocations" :key="location">
        <template #tab><span :data-testid="`tab-${location}`">{{ t(`contract.location.${location}`) }}</span></template>
        <div class="panel parameter-panel">
          <div class="group-card">
            <div class="group-header">
              <h3 class="group-title">{{ t(`contract.location.${location}`) }}</h3>
              <span v-if="parameterList(location).length" class="group-count">{{ parameterList(location).length }}</span>
              <ParameterBatchEditor :location="location" :bindings="parameterList(location)" :disabled="editor.readOnly"
                @apply="batch => applyParameters(location, batch)" />
            </div>
            <div v-if="parameterList(location).length" class="parameter-grid parameter-labels" aria-hidden="true">
              <span>{{ t("requestWorkbench.enabled") }}</span><span>{{ t("requestWorkbench.field") }}</span><span>{{ t("requestWorkbench.value") }}</span><span>{{ t("contract.description") }}</span><span>{{ t("requestWorkbench.actions") }}</span>
            </div>
            <div v-for="(binding, index) in parameterList(location)" :key="binding.id" class="parameter-entry">
              <div class="parameter-grid">
                <a-checkbox v-model:checked="binding.enabled" data-testid="kv-enabled" :aria-label="t('requestWorkbench.enabled')" :disabled="editor.readOnly" />
                <a-input v-if="binding.kind === 'inline'" v-model:value="binding.name" class="kv-key" size="small" data-testid="kv-key" :aria-label="t('requestWorkbench.field')" :disabled="editor.readOnly" />
                <span v-else class="component-name" :title="parameterComponents(location).find((item) => item.id === binding.componentId)?.name ?? t('contract.missingComponent')">
                  {{ parameterComponents(location).find((item) => item.id === binding.componentId)?.name ?? t("contract.missingComponent") }}
                </span>
                <a-input :value="binding.value ?? ''" class="kv-value" size="small" data-testid="kv-value" :aria-label="t('requestWorkbench.value')" :disabled="editor.readOnly"
                  @update:value="editParameterValue(location, binding, $event)" />
                <a-input v-if="binding.kind === 'inline'" v-model:value="binding.description" class="kv-description" size="small" :aria-label="t('contract.description')" :disabled="editor.readOnly" />
                <span v-else class="component-name">{{ t("requestWorkbench.componentReference") }}</span>
                <div class="parameter-actions">
                  <button type="button" class="editor-detail-button" :data-testid="`parameter-details-${location}-${index}`"
                    :title="t('requestWorkbench.parameterDetails')" :aria-label="t('requestWorkbench.parameterDetails')"
                    :aria-expanded="parameterDetails.includes(binding.id)" @click="toggleParameterDetails(binding.id)"><SlidersOutlined /></button>
                  <a-button danger type="text" size="small" data-testid="kv-remove" :aria-label="t('tree.delete')" :disabled="editor.readOnly" @click="removeParameter(location, index)"><DeleteOutlined /></a-button>
                </div>
              </div>
              <div v-if="parameterDetails.includes(binding.id)" class="parameter-details">
                <label v-if="assets">
                  <span>{{ t("requestWorkbench.componentReference") }}</span>
                  <a-select :value="binding.kind === 'componentRef' ? binding.componentId : ''" :data-testid="`parameter-component-${location}-${index}`" :disabled="editor.readOnly" :options="[{ label: t('contract.inlineParameter'), value: '' }, ...parameterComponents(location).map((item) => ({ label: item.name, value: item.id }))]" @update:value="(value) => bindParameter(location, index, value as string)" />
                </label>
                <template v-if="binding.kind === 'inline'">
                  <a-checkbox v-model:checked="binding.required" :data-testid="`parameter-required-${location}-${index}`" :disabled="editor.readOnly">{{ t('contract.required') }}</a-checkbox>
                  <div :data-testid="`parameter-schema-${location}-${index}`">
                    <SchemaEditor :model-value="binding.schema" :models="assets?.models ?? []" :read-only="editor.readOnly" @update:model-value="(value) => { if (value) binding.schema = value; }" />
                  </div>
                </template>
              </div>
            </div>
            <button type="button" class="add-row" :class="{ 'add-row-empty': !parameterList(location).length }" :disabled="editor.readOnly" :data-testid="`add-${location}`" @click="addParameter(location)"><PlusOutlined /> {{ t('editor.addRow') }}</button>
          </div>
        </div>
      </a-tab-pane>

      <a-tab-pane key="auth" force-render>
        <template #tab><span data-testid="tab-auth">{{ t('editor.auth') }}</span></template>
        <div class="panel">
          <div class="group-card">
            <div class="group-header">
              <h3 class="group-title">{{ t('editor.auth') }}</h3>
              <span class="group-meta">{{ authKindLabel }}</span>
            </div>
            <div class="auth-controls">
              <label class="auth-kind">
                <span>{{ t("design.authKind") }}</span>
                <a-select :value="authSelection(request,inherits)" data-testid="auth-type" :aria-label="t('design.authKind')" :disabled="editor.readOnly" :options="[...(inherits ? [{ label: locale === 'zh-CN' ? '继承上级' : 'Inherit', value: 'inherit' }] : []), ...authKinds.map((value) => ({ label: t(`contract.auth.${value}`), value })), ...(assets?.components.filter((item) => item.kind === 'auth').map((item) => ({ label: item.name, value: `component:${item.id}` })) ?? [])]" @update:value="(value) => setAuthKind(value as string)" />
              </label>
              <button v-if="authReference && !sharedAuth && api && credentialProjectLocator" type="button" class="editor-detail-button"
                data-testid="auth-manage-credentials" aria-controls="request-credential-controls" :aria-expanded="credentialManagementOpen"
                @click="credentialManagementOpen = !credentialManagementOpen">{{ t("requestAuth.manageCredentials") }}</button>
              <button v-if="api && credentialProjectLocator && requestTab?.root" type="button" class="editor-detail-button"
                data-testid="auth-manage-oauth" aria-controls="request-oauth-controls" :aria-expanded="oauthManagementOpen"
                @click="oauthManagementOpen = !oauthManagementOpen">{{ t("oauth.title") }}</button>
            </div>
            <a-input v-if="request.auth.kind === 'basic'" v-model:value="request.auth.username" data-testid="auth-basic-username" :disabled="editor.readOnly" :placeholder="t('contract.username')" />
            <div v-if="request.auth.kind === 'apikey'" class="kv-row">
              <a-input v-model:value="request.auth.name" data-testid="auth-apikey-name" :disabled="editor.readOnly" :placeholder="t('contract.apiKeyName')" />
              <a-select v-model:value="request.auth.placement" data-testid="auth-apikey-placement" :disabled="editor.readOnly" :options="[{ label: t('contract.location.header'), value: 'header' }, { label: t('contract.location.query'), value: 'query' }]" />
            </div>
            <div v-if="authReference" class="auth-reference" data-testid="request-auth-reference">
              <span>{{ t("design.secretReference") }}</span> <code>{{ authReference }}</code>
            </div>
            <div v-if="sharedAuth" class="auth-reference" data-testid="request-shared-auth">
              <span>{{ t("requestAuth.sharedComponent") }}</span>
              <span>{{ sharedAuth.asset?.name ?? t("contract.missingComponent") }}</span>
              <span v-if="effectiveAuth">{{ t(`contract.auth.${effectiveAuth.kind}`) }}</span>
              <button v-if="viewProjectAsset" type="button" class="editor-detail-button" data-testid="auth-view-shared-component"
                @click="viewProjectAsset({ kind: 'auth', id: sharedAuth.id }, $event.currentTarget as HTMLElement)">{{ t("requestAuth.viewComponent") }}</button>
            </div>
            <CredentialEditor v-if="api && credentialProjectLocator && effectiveAuth" id="request-credential-controls"
              :api="api" :locator="credentialProjectLocator" :auth="effectiveAuth" :context-key="credentialContextKey"
              :managed-state="oauthManagedState" :read-only="editor.readOnly || !!sharedAuth" :manage-open="!sharedAuth && credentialManagementOpen"
              :status-only="!!sharedAuth" :status-revision="sharedCredentialStatusRevision" />
            <OAuthManager v-if="api && credentialProjectLocator && requestTab?.root" v-show="oauthManagementOpen"
              id="request-oauth-controls" :api="api" :locator="credentialProjectLocator" :context-key="oauthContextKey"
              :environment-id="selectedEnvironmentId || undefined" :auth="effectiveAuth ?? request.auth" :read-only="editor.readOnly"
              @update:auth="updateRequestAuth" @managed-state="oauthManagedState = $event" />
          </div>
        </div>
      </a-tab-pane>

      <a-tab-pane v-if="request.protocol === 'http'" key="body">
        <template #tab><span data-testid="tab-body">{{ t('editor.body') }}</span></template>
        <div class="panel">
          <div class="group-card">
            <div class="group-header">
              <h3 class="group-title">{{ t('editor.body') }}</h3>
              <span class="group-meta">{{ bodyKindLabel }}</span>
            </div>
            <a-radio-group class="body-kinds" :value="request.body.kind" data-testid="body-kind" :disabled="editor.readOnly" @update:value="(value) => setBodyKind(value as string)">
              <a-radio-button v-for="kind in bodyKinds" :key="kind" :value="kind">{{ t(`contract.body.${kind}`) }}</a-radio-button>
            </a-radio-group>
            <a-textarea v-if="bodyText" :value="bodyText.content" @update:value="setBodyText" class="body-text" data-testid="body-content" :disabled="editor.readOnly" :rows="8" />
            <template v-else-if="request.body.kind === 'graphql'">
              <a-textarea v-model:value="request.body.query" data-testid="body-graphql-query" :disabled="editor.readOnly" :rows="5" />
              <a-textarea v-model:value="request.body.variables" data-testid="body-graphql-variables" :disabled="editor.readOnly" :rows="4" />
              <a-input v-model:value="request.body.operationName" data-testid="body-graphql-operation" :disabled="editor.readOnly" />
            </template>
            <template v-else-if="request.body.kind === 'urlencoded'">
              <div v-for="(field, index) in urlencodedFields" :key="field.id" class="kv-row">
                <a-input v-model:value="field.name" data-testid="body-field-name" :disabled="editor.readOnly" />
                <a-input v-model:value="field.value" data-testid="body-field-value" :disabled="editor.readOnly" />
                <a-checkbox v-model:checked="field.enabled" :disabled="editor.readOnly" />
                <a-button :data-testid="`body-remove-field-${index}`" :disabled="editor.readOnly" @click="removeBodyEntry(request.body, index)">×</a-button>
              </div>
              <a-button data-testid="body-add-field" :disabled="editor.readOnly" @click="addBodyEntry(request.body)">{{ t('editor.addRow') }}</a-button>
            </template>
            <template v-else-if="request.body.kind === 'multipart'">
              <div v-for="(field, index) in multipartEntries" :key="field.id" class="kv-row">
                <a-input v-model:value="field.name" data-testid="body-field-name" :disabled="editor.readOnly" />
                <select :value="field.kind" :data-testid="`body-field-kind-${index}`" :disabled="editor.readOnly" @change="setMultipartEntryKind(index, ($event.target as HTMLSelectElement).value as 'text' | 'file')">
                  <option value="text">text</option>
                  <option value="file">file</option>
                </select>
                <template v-if="field.kind === 'text'">
                  <a-input v-model:value="field.value" data-testid="body-field-value" :disabled="editor.readOnly" />
                </template>
                <template v-else>
                  <span :data-testid="`body-file-path-${index}`">{{ chosenFileInfo[`multipart-${field.id}`]?.name ?? (field.file.path ? localFileName(field.file.path) : t('debugLoop.noFileSelected')) }}</span>
                  <a-button size="small" :disabled="editor.readOnly" :data-testid="`body-file-pick-${index}`" @click="chooseBinaryFile(field, `multipart-${field.id}`)">{{ t('debugLoop.chooseFile') }}</a-button>
                  <span v-if="chosenFileInfo[`multipart-${field.id}`]">{{ chosenFileInfo[`multipart-${field.id}`].size }} B</span>
                  <a-input v-model:value="field.filename" :placeholder="t('debugLoop.filename')" :disabled="editor.readOnly" />
                  <a-input v-model:value="field.contentType" :data-testid="`body-file-content-type-${index}`" :disabled="editor.readOnly" />
                </template>
                <a-checkbox v-model:checked="field.enabled" :disabled="editor.readOnly" />
                <a-button :data-testid="`body-remove-field-${index}`" :disabled="editor.readOnly" @click="removeBodyEntry(request.body, index)">×</a-button>
              </div>
              <a-button data-testid="body-add-field" :disabled="editor.readOnly" @click="addBodyEntry(request.body)">{{ t('editor.addRow') }}</a-button>
            </template>
            <template v-else-if="request.body.kind === 'binary'">
              <span data-testid="body-binary-path">{{ chosenFileInfo.binary?.name ?? (request.body.file.path ? localFileName(request.body.file.path) : t('debugLoop.noFileSelected')) }}</span>
              <a-button size="small" :disabled="editor.readOnly" data-testid="body-binary-pick" @click="chooseBinaryFile(request.body, 'binary')">{{ t('debugLoop.chooseFile') }}</a-button>
              <span v-if="chosenFileInfo.binary">{{ chosenFileInfo.binary.size }} B</span>
              <a-input v-model:value="request.body.contentType" data-testid="body-binary-content-type" :disabled="editor.readOnly" />
            </template>
            <section v-if="['json', 'xml', 'text'].includes(request.body.kind)" class="body-schema">
              <SchemaEditor :model-value="bodySchema()" :models="models ?? assets?.models ?? []" :read-only="editor.readOnly" :view-model="viewModel" @update:model-value="updateBodySchema($event as SchemaNode | undefined)" />
              <div v-if="bodyExamples().length" class="examples" data-testid="body-examples">
                <span>{{ t('contract.schemaExamples') }}</span>
                <button v-for="(example, index) in bodyExamples()" :key="index" type="button" :data-testid="`body-example-use-${index}`" :disabled="editor.readOnly" @click="useBodyExample(index)">{{ t('contract.useExample', { index: index + 1 }) }}</button>
              </div>
            </section>
          </div>
        </div>
      </a-tab-pane>

      <a-tab-pane v-if="request.protocol === 'websocket'" key="message">
        <template #tab><span data-testid="tab-message">{{ t('protocol.message') }}</span></template>
        <div class="panel">
          <div class="group-card">
            <div class="group-header">
              <h3 class="group-title">{{ t('protocol.message') }}</h3>
            </div>
            <a-textarea v-model:value="request.message" data-testid="editor-message" :disabled="editor.readOnly" :rows="8" />
          </div>
        </div>
      </a-tab-pane>
      <a-tab-pane v-if="request.protocol === 'soap'" key="envelope">
        <template #tab><span data-testid="tab-envelope">{{ t('protocol.envelope') }}</span></template>
        <div class="panel">
          <div class="group-card">
            <div class="group-header">
              <h3 class="group-title">{{ t('protocol.envelope') }}</h3>
            </div>
            <a-textarea v-model:value="request.envelope" data-testid="editor-envelope" :disabled="editor.readOnly" :rows="8" />
            <a-input v-model:value="request.soapAction" data-testid="editor-soap-action" :disabled="editor.readOnly" />
          </div>
        </div>
      </a-tab-pane>
      <a-tab-pane v-if="inherits && editor.api" key="effective">
        <template #tab><span data-testid="tab-effective">{{ locale==='zh-CN' ? '生效预览' : 'Effective settings' }}</span></template>
        <div class="panel">
          <EffectiveSettings :request="request" :api-id="editor.api.contract.id" :disabled="editor.readOnly"
            :environment-id="selectedEnvironmentId" :invocation="tabDebugState?.settings ?? debug.settings" />
        </div>
      </a-tab-pane>
    </a-tabs>
    <details v-if="assets && !isFreeRequest && metadata && editor.api" class="request-extra">
      <summary>{{ t("requestWorkbench.responseContract") }}</summary>
      <ResponseEditor :responses="editor.api.contract.responses" :assets="assets" :context-key="credentialContextKey" :read-only="editor.readOnly" :view-model="viewModel" />
    </details>
    <details v-if="!projectTools && assets && !isFreeRequest" class="request-extra">
      <summary>{{ t("requestWorkbench.projectAssets") }}</summary>
      <ProjectAssetsPanel :assets="assets" :api="api" :credential-context-key="credentialContextKey" :read-only="editor.readOnly" />
    </details>
    <details v-if="!projectTools && api && projectLocator" class="request-extra">
      <summary>{{ t("requestWorkbench.mock") }}</summary>
      <MockPanel :api="api" :root="requestTab?.root" :locator="projectLocator" :read-only="editor.readOnly" @new-free-request="emit('new-free-request')" />
    </details>
    </div>
    <RequestPreview v-if="previewOpen && request && api && projectNode && projectLocator" :request="request"
      :components="assets?.components" :local="{ api, locator:projectLocator, node:projectNode, root:requestTab?.root }" :parameters="tabDebugState?.parameters"
      :folder-ids="isFreeRequest ? undefined : editor.locator?.folderIds"
      :collection-id="isFreeRequest ? undefined : editor.locator?.collectionId" :environment-id="selectedEnvironmentId || undefined"
      @close="previewOpen = false" />
    <DebugSettings v-if="api" :protocol="request?.protocol" :open="settingsOpen" :api="api" :debug="debug" :editor="editor" :request-tab="requestTab" @close="settingsOpen = false" />
  </section>
  <EmptyState v-else :text="t('editor.empty')" />
</template>

<style scoped>
.free-save-fields { display: grid; gap: 6px; margin-top: 14px; }
.free-save-label, .free-save-new-module { display: flex; align-items: center; gap: 8px; }
.free-save-help { display: inline-flex; padding: 2px; border: 0; background: transparent; color: inherit; cursor: help; }
.free-save-toggle { margin-top: 4px; padding-inline: 0; }
.free-save-new-module { margin-top: 8px; }
.free-save-target { width: 100%; min-width: 0; }
/* ==========================================================================
   接口调试主界面：请求栏 + 参数/鉴权/请求体分区
   颜色一律取自 styles/theme.css 语义令牌（亮暗双主题通用），不写死色值。
   ========================================================================== */
.editor {
  container-type: inline-size;
  display: flex; flex: 1; flex-direction: column; gap: 8px;
  min-height: 0; padding: 10px 12px 12px; box-sizing: border-box; overflow: hidden;
  background: var(--bg);
}
.editor-header { flex: none; display: flex; flex-direction: column; gap: 8px; }

/* —— 标题行 —— */
.request-heading { display: flex; align-items: center; gap: 8px; min-width: 0; }
.request-heading-text { flex: 1 1 auto; min-width: 0; }
.request-heading-text h2 { margin: 0; color: var(--text); font-size: 15px; font-weight: 600; line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.request-path { color: var(--text-muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dirty-pill {
  flex: none; display: inline-flex; align-items: center;
  height: 20px; padding: 0 9px; border-radius: var(--radius-full);
  border: 1px solid var(--warn-border); background: var(--warn-weak); color: var(--warn);
  font-size: 11px; font-weight: 600; white-space: nowrap;
}

/* —— 请求栏 —— */
.request-command { display: flex; align-items: center; gap: 8px; min-width: 0; }
.request-address {
  flex: 1 1 420px; min-width: 0; display: flex; align-items: stretch;
  border: 1px solid var(--border); border-radius: var(--radius-sm);
  background: var(--bg); box-shadow: var(--shadow-xs); overflow: hidden;
  transition: border-color var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std);
}
.request-address:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus-ring); }
.request-address :deep(.protocol-trigger) {
  border: 0; border-inline-end: 1px solid var(--border); border-radius: 0;
  min-height: 32px; padding-inline: 8px; background: var(--subtle); color: var(--text-muted);
  font-size: 12px; font-weight: 500;
}
.request-address :deep(.protocol-trigger:hover) { background: var(--hover); color: var(--text); }
.request-address :deep(.ant-select-selector),
.request-address :deep(.ant-input) { border: 0; border-radius: 0; height: 32px; box-shadow: none; }
.request-address :deep(.ant-input) { font-family: var(--font-mono); font-size: 12.5px; }
.request-address :deep(.ant-input:focus) { outline-offset: -2px; }
.request-address .method-select { flex: 0 0 82px; min-width: 0; }
.request-address .method-select :deep(.ant-select-selector) { background: var(--subtle); border-inline-end: 1px solid var(--border); }
.request-address .method-select :deep(.ant-select-selection-item) { font-family: var(--font-mono); font-size: 12px; font-weight: 700; letter-spacing: .04em; }
.method-get :deep(.ant-select-selection-item) { color: var(--workbench-method-get); }
.method-post :deep(.ant-select-selection-item) { color: var(--workbench-method-post); }
.method-put :deep(.ant-select-selection-item) { color: var(--workbench-method-put); }
.method-patch :deep(.ant-select-selection-item) { color: var(--workbench-method-patch); }
.method-delete :deep(.ant-select-selection-item) { color: var(--workbench-method-delete); }
.method-other :deep(.ant-select-selection-item) { color: var(--text-muted); }
.method-fixed {
  flex: none; display: inline-flex; align-items: center; padding: 0 10px;
  border-inline-end: 1px solid var(--border); background: var(--subtle);
  font-family: var(--font-mono); font-size: 12px; font-weight: 700; letter-spacing: .04em;
}
.method-fixed.method-post { color: var(--workbench-method-post); }
.request-address .url { flex: 1 1 100px; min-width: 0; }
.request-address .url-path { border-inline-start: 1px solid var(--border); }
.request-actions { display: flex; align-items: center; flex: none; gap: 6px; flex-wrap: wrap; min-width: 0; }
.request-actions :deep(.menu-trigger) { border-color: var(--border); min-height: 32px; }

/* —— 主按钮：发送（每区唯一主按钮） —— */
.send-slot {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  flex: 0 0 8.6em; width: 8.6em; height: 32px; padding: 0 10px;
  border: 1px solid transparent; border-radius: var(--radius-sm);
  background: var(--accent); color: var(--on-accent);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), opacity var(--dur-fast) var(--ease-std);
}
.send-slot:hover:not([aria-disabled="true"]) { background: var(--accent-hover); }
.send-slot[aria-disabled="true"] { opacity: .5; cursor: not-allowed; }
.send-slot[aria-busy="true"] { cursor: progress; }
.send-slot.send-cancel { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.send-slot.send-cancel:hover:not([aria-disabled="true"]) { border-color: var(--fail); }
.send-spinner {
  flex: none; width: 12px; height: 12px; border-radius: 50%;
  border: 2px solid currentColor; border-top-color: transparent;
  animation: send-spin 700ms linear infinite;
}
@keyframes send-spin { to { transform: rotate(360deg); } }

/* —— 反馈与告警条 —— */
.request-feedback { margin: 0; overflow-wrap: anywhere; font-size: 12px; color: var(--text-muted); }
.request-feedback.error {
  display: flex; align-items: flex-start; gap: 6px;
  padding: 6px 10px; border-radius: var(--radius-sm);
  border: 1px solid var(--fail-border); background: var(--fail-weak);
  color: var(--fail); font-weight: 500;
}
.migration-choice { padding: 10px 12px; border: 1px solid var(--warn-border); border-radius: var(--radius-md); background: var(--warn-weak); overflow-wrap: anywhere; }
.migration-choice h3 { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--text); }
.migration-choice dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 8px; margin: 0 0 8px; }
.migration-choice dd { margin: 0; }
.migration-choice p { margin: 0 0 8px; font-size: 12px; color: var(--text-secondary); }
.migration-actions { display: flex; gap: 6px; flex-wrap: wrap; }

/* —— 次级控件 —— */
.editor-detail-button {
  flex: none; min-height: 26px; padding: 2px 8px; color: var(--text-muted);
  border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent;
  font: inherit; font-size: 12px; cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.editor-detail-button:hover, .editor-detail-button[aria-expanded="true"] { border-color: var(--border); background: var(--hover); color: var(--text); }
.editor-detail-button:focus-visible, .send-slot:focus-visible, .add-row:focus-visible { outline-offset: 1px; }
.case-result { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.case-result > span:first-child, .assertion-failure { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.assertion-failure { flex: 1 1 120px; color: var(--fail); }
.case-result[data-verdict="failed"] strong { color: var(--fail); }
.case-result[data-verdict="passed"] strong { color: var(--pass); }
.disk-retry { align-self: flex-start; max-inline-size: 100%; }

/* —— 内容区与胶囊页签 —— */
.editor-content { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; }
.editor-content :deep(.ant-tabs-nav) { margin: 0 0 8px; }
.editor-content :deep(.ant-tabs-nav::before) { border-bottom: 1px solid var(--divider); }
.editor-content :deep(.ant-tabs-nav-list) { gap: 4px; }
.editor-content :deep(.ant-tabs-tab) { margin: 0; padding: 0; }
.editor-content :deep(.ant-tabs-tab-btn) {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 10px; border-radius: var(--radius-full);
  color: var(--text-muted); font-size: 12px; font-weight: 500;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.editor-content :deep(.ant-tabs-tab-btn:hover) { background: var(--hover); color: var(--text); }
.editor-content :deep(.ant-tabs-tab-active .ant-tabs-tab-btn) { background: var(--accent-weak); color: var(--accent); font-weight: 600; }
.editor-content :deep(.ant-tabs-tab:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--radius-full); }
.editor-content :deep(.ant-tabs-ink-bar) { display: none; }

/* —— 分区卡片 —— */
.panel { display: flex; flex-direction: column; gap: 10px; overflow: visible; }
.group-card {
  display: flex; flex-direction: column; gap: 12px;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--bg); box-shadow: var(--shadow-xs);
}
.group-header { display: flex; align-items: center; gap: 8px; min-width: 0; }
.group-title { margin: 0; flex: 1 1 auto; min-width: 0; color: var(--text-secondary); font-size: 11px; font-weight: 600; letter-spacing: .02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.group-count {
  flex: none; min-width: 18px; padding: 0 6px; border-radius: var(--radius-full);
  background: var(--subtle); color: var(--text-muted);
  font-size: 11px; font-weight: 600; text-align: center; font-variant-numeric: tabular-nums;
}
.group-meta { flex: none; color: var(--text-muted); font-size: 11px; font-weight: 600; }

/* —— 键值表 —— */
.parameter-panel { gap: 0; }
.parameter-grid { display: grid; grid-template-columns: 34px minmax(52px, 1fr) minmax(64px, 1.2fr) minmax(56px, 1.3fr) 58px; align-items: center; gap: 6px; min-height: 30px; }
.parameter-labels { min-height: 24px; padding-inline: 4px; border-radius: var(--radius-xs); background: var(--workbench-form-table-head); color: var(--text-muted); font-size: 12px; font-weight: 600; }
.parameter-entry { border-bottom: 1px solid var(--divider); }
.parameter-entry:last-of-type { border-bottom: 0; }
.parameter-grid :deep(.ant-input) { font-family: var(--font-mono); font-size: 12px; }
.parameter-grid :deep(.kv-description) { font-family: var(--font-sans); }
.parameter-grid :deep(.ant-checkbox-wrapper) { margin-inline-end: 0; }
.parameter-actions { display: flex; align-items: center; justify-content: flex-end; gap: 2px; opacity: 0; transition: opacity var(--dur-fast) var(--ease-std); }
.parameter-entry:hover .parameter-actions,
.parameter-entry:focus-within .parameter-actions { opacity: 1; }
@media (hover: none) { .parameter-actions { opacity: 1; } }
.parameter-actions :deep(.ant-btn) { width: 26px; height: 26px; padding: 0; color: var(--text-muted); }
.parameter-actions :deep(.ant-btn-dangerous:hover) { color: var(--fail); background: var(--fail-weak); }
.parameter-details { display: grid; gap: 8px; margin: 8px 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.parameter-details label { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 12px; }
.parameter-details :deep(.ant-select) { min-width: 140px; }
.component-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--text-muted); }

/* —— 新增行 —— */
.add-row {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  align-self: flex-start; min-height: 26px; padding: 2px 10px;
  border: 1px dashed var(--border-strong); border-radius: var(--radius-sm);
  background: transparent; color: var(--text-muted);
  font: inherit; font-size: 12px; cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.add-row:hover:not(:disabled) { border-style: solid; border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.add-row:disabled { opacity: .5; cursor: not-allowed; }
.add-row-empty { align-self: stretch; width: 100%; min-height: 32px; }

/* —— 鉴权与请求体 —— */
.auth-controls, .auth-reference, .auth-kind { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.auth-kind { font-size: 12px; color: var(--text-secondary); }
.auth-kind :deep(.ant-select) { min-width: 160px; }
.auth-reference { color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }
.auth-reference code { font-family: var(--font-mono); font-size: 11.5px; padding: 1px 5px; border-radius: var(--radius-xs); background: var(--subtle); }
.body-kinds { display: flex; flex-wrap: wrap; gap: 4px; }
.body-kinds :deep(.ant-radio-button-wrapper) { height: 26px; line-height: 24px; padding-inline: 10px; border-color: var(--border); background: var(--bg); color: var(--text-muted); font-size: 12px; }
.body-kinds :deep(.ant-radio-button-wrapper::before) { background-color: var(--border); }
.body-kinds :deep(.ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled)) { background: var(--accent-weak); border-color: var(--accent-border); color: var(--accent); font-weight: 600; box-shadow: none; }
.body-text { font-family: var(--font-mono); font-size: 12.5px; resize: vertical; }
.body-schema { display: grid; gap: 10px; }
.examples { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 12px; color: var(--text-muted); }
.metadata { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr)); gap: 8px; align-items: center; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--subtle); box-shadow: var(--shadow-xs); }

/* —— 折叠分组（响应契约 / 项目资产 / Mock） —— */
.request-extra { border-top: 1px solid var(--divider); margin-top: 4px; padding-top: 4px; }
.request-extra summary { display: flex; align-items: center; gap: 6px; padding: 6px 0; color: var(--text-muted); font-size: 12px; font-weight: 600; cursor: pointer; list-style: none; }
.request-extra summary::-webkit-details-marker { display: none; }
.request-extra summary::before { content: "\203A"; display: inline-block; transition: transform var(--dur-fast) var(--ease-std); }
.request-extra[open] summary { color: var(--text); }
.request-extra[open] summary::before { transform: rotate(90deg); }
.request-extra > *:not(summary) { padding-bottom: 8px; }

/* —— 窄容器降级 —— */
@container (max-width: 760px) {
  .request-command { flex-direction: column; align-items: stretch; gap: 6px; }
  .request-address { flex: auto; }
}
@container (max-width: 420px) {
  .request-heading { flex-wrap: wrap; }
  .request-heading-text { flex-basis: 100%; }
  .request-address { flex-wrap: wrap; }
  .request-address .url-path { flex-basis: 100%; border-inline-start: 0; border-top: 1px solid var(--border); }
  .parameter-grid { grid-template-columns: 30px minmax(44px, 1fr) minmax(52px, 1fr) minmax(56px, 1fr) 52px; gap: 4px; }
  .parameter-labels { font-size: 11px; }
}
</style>
