<script setup lang="ts">
import { bodyFilePickerKey, boundFileSizeKey } from "./components/bodyRuleDrafts.js";
import { provideReviewExitGuard } from "./ai/reviewExit.js";
import { reviewSourceUnchanged } from "./ai/reviewSource.js";
import { nextDatasetName } from "./ai/adoption.js";
import { privateRevision } from "./execution/privateRevision.js";
// 组合根（装配约定）：store 工厂每调用一次即新建独立 Pinia 实例、得到互不相通的
// 状态副本——因此全部 store 只能在此一次性创建，再经 props 向下传递；
// SideTree/RequestEditor/TopBar 等组件内部禁止重复调用工厂。
// M8 布局层级改造：九平铺视图收敛为「图标导航栏（ModuleRail）→ 树面板（带模块标题
// 与搜索）→ 内容区」；接口模块（api）内含子视图页签（调试/设计/用例），调试子视图
// 保持 main-split 上下结构（editor-pane / 可拖拽分割条 / viewer-pane）。
import { ref, shallowRef, shallowReactive, reactive, computed, toRaw, provide, watch, onMounted, onBeforeUnmount, nextTick, type ComponentPublicInstance } from "vue";
import WorkbenchNavigation from "./components/WorkbenchNavigation.vue";
import ContainerSettingsPanel from "./components/ContainerSettingsPanel.vue";
import { createContainerTabs, dirty as settingsDirty, plain as copySettings, useContainerSettings } from "./stores/containerSettings.js";
import { applyContainerValue } from "../../shared/containerSettings.js";
import WorkbenchDrafts from "./components/WorkbenchDrafts.vue";
import { sameProjectSaveValue, findProjectSaveApi } from "@apitern/core/collaboration/project-save";
import { suiteUsageIndex } from "../../shared/workflowUsages.js";
import { hasOnlinePlanEdits, planEdits } from "./stores/onlinePlanDrafts.js";
import { useLayerFocus } from "./stores/layerFocus.js";
import { placeKey, useNavigation, type Place, type DraftLink } from "./stores/navigation.js";
import { watchOnlineReportAccess, restoreWorkflowReport, reportForWorkflow } from "./stores/navigationReports.js";
import { evidenceRow, evidenceRowKey } from "./execution/evidenceRows.js";
import { newWorkbenchPosition, workbenchPositionKey, type PendingLocalLaunch, type WorkbenchPosition } from "./stores/workbenchPosition.js";
import { BlockOutlined } from "@ant-design/icons-vue";
import RailIcon from "./components/RailIcon.vue";
import { useI18n } from "vue-i18n";
import {
  ConfigProvider,
  Tag as ATag,
  Layout as ALayout,
  Alert as AAlert,
  Radio as ARadio,
  Input as AInput,
  Button as AButton,
  Modal as AModal,
} from "ant-design-vue";
import zhCN from "ant-design-vue/es/locale/zh_CN";
import enUS from "ant-design-vue/es/locale/en_US";
import { apicc } from "./api";
import { stressCaseChoices } from "./execution/stressTargets.js";
import SyncPanel from './components/sync/SyncPanel.vue';
import { createSynchronizationStore } from './stores/synchronization.js';
import { SyncSourceSchema } from '@apitern/core/sync/shared';
import type { SyncScope } from '../../shared/synchronization.js';
import type { ApiAsset, ApiRequest, DebugFieldState, ContractProject } from "@apitern/core";
import { formatRequestAddress as copyAddress } from "@apitern/core/request/address";
import { applyDirectoryChange, duplicateAsset, detachedCopy, locateContainer } from "../../shared/directoryChange.js";
import { OnlineProjectViewSchema as DirectoryViewSchema } from "../../shared/online/execution.js";
import { checkMoveSources, directoryFocus, requireCopySource } from "./directoryPreview.js";
import { directoryEntries, type DirectoryBridge } from "./directoryTools.js";
import { distinguishDestinations } from "./directoryLabels.js";
import type { OnlineTreeNodeDTO, TreeNodeDTO } from "../../shared/tree-dto.js";
import type { LocalTreeNodeDTO } from "../../shared/tree-dto.js";
import type { NodeCreatedDTO } from "../../shared/types.js";
import { LocalWorkspaceError, LocalWorkspaceFailureSchema, localWorkspaceError, type LocalWorkspaceFailure,
  type LocalWorkspaceFailureReason, type WorkspaceObservationResult } from "../../shared/workspace-refresh.js";
import { guardLocalDiskWrites, removalErrorMessage } from "./diskRefreshPresentation.js";
import { diskApi, diskProject, isRefreshableFailure, type DiskDraftConflict } from "./stores/diskDrafts.js";
import { caseUnit, type EditorUnit } from "./stores/editorDiskRefresh.js";
import DraftConflictReview from "./components/DraftConflictReview.vue";
import type { ApiLocator, ApiParentLocator, CollectionLocator, ProjectLocator, WorkflowLocator } from "../../shared/locations.js";
import type { OnlineWorkspaceSummary } from "../../shared/online/contract.js";
import TopBar from "./components/TopBar.vue";
import { createHomeNavigation } from "./stores/homeNavigation.js";
import HomeView from "./components/HomeView.vue";
import TestView from "./components/TestView.vue";
import TestWorkbench from "./components/TestWorkbench.vue";
import TestSidebar from "./components/TestSidebar.vue";
import ModuleRail from "./components/ModuleRail.vue";
import ProjectStatusBar from "./components/ProjectStatusBar.vue";
import ActionMenu from "./components/ActionMenu.vue";
import { debugEnvironmentSelection } from "./debugEnvironment.js";
import { environmentIdForLegacyName, legacyEnvironmentName } from "./projectEnvironment.js";
import SideTree from "./components/SideTree.vue";
import ConnectionImpact from "./components/ConnectionImpact.vue";
import TabProjectActions from "./components/TabProjectActions.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import MemberTarget from "./components/online/MemberTarget.vue";
import ProjectRevisions from "./components/ProjectRevisions.vue";
import AutomationProposals from "./components/AutomationProposals.vue";
import OnlineLoginDialog from "./components/OnlineLoginDialog.vue";
import OnlineApiEditor from "./components/OnlineApiEditor.vue";
import OnlineProjectAssets from "./components/online/OnlineProjectAssets.vue";
import OnlineExecutionDetails from "./components/online/OnlineExecutionDetails.vue";
import OnlineProjectUpdates from "./components/online/OnlineProjectUpdates.vue";
import PendingApiSave from "./components/PendingApiSave.vue";
import WorkspaceDiskUpdates from "./components/WorkspaceDiskUpdates.vue";
import CollaborationTargetPicker from './components/online/CollaborationTargetPicker.vue';
import CollaborationPanel from './components/online/CollaborationPanel.vue';
import { createCollaborationStore } from './stores/collaboration.js';
import type { CollaborationLocalSource, CollaborationResultSource } from '../../shared/online/collaboration.js';
import type { OnlineExecutionContext } from '../../shared/online/execution.js';
import { useLaunchMessages } from "./execution/launchMessages.js";
import { createOnlineProjectAdapter } from "./stores/onlineProjectAdapter.js";
import OnlineConflictDialog from "./components/OnlineConflictDialog.vue";
import OnlineMigrateDialog from "./components/OnlineMigrateDialog.vue";
import { responseSummary } from "../../shared/responseSummary.js";
import ResponseEditor from "./components/ResponseEditor.vue";
import RequestEditor from "./components/RequestEditor.vue";
import { createAssetSessions, projectAssetLinks, projectAssetPlace, selectAssetLink } from "./stores/projectAssetSessions.js";
import ProjectAssetsPanel from "./components/ProjectAssetsPanel.vue";
import MockPanel from "./components/MockPanel.vue";
import type { ProjectAssetTarget } from "./projectAssetTarget.js";
import { requestVersion, invocationSettings } from "./lib/requestVersion.js";
import { assetBodyRevision, requestRevision } from "./lib/requestBody.js";
import RequestCapture from "./components/RequestCapture.vue";
import { saveNewRequestCase, type RequestSource } from "./stores/requestCapture.js";
import ResponseViewer from "./components/ResponseViewer.vue";
import ProjectConsole from "./components/ProjectConsole.vue";
import CommandPalette from "./components/CommandPalette.vue";
import type { PaletteCommand } from "./components/commandPalette.js";
import RequestTabs from "./components/RequestTabs.vue";
import OnlineRequestTabs from "./components/OnlineRequestTabs.vue";
import { hasOnlineEditorDrafts, inactiveBodyRevision } from './stores/assetDrafts.js';
import DebugHistory from "./components/DebugHistory.vue";
import CasePanel from "./components/CasePanel.vue";
import EnvPanel from "./components/EnvPanel.vue";
import { environmentDraftsFor, unsavedEnvironments, evictEnvironmentDrafts, hasEnvironmentDrafts, reconcileEnvironmentDrafts } from "./stores/environmentDrafts.js";
import RunView from "./components/RunView.vue";
import ImportWizard from "./components/ImportWizard.vue";
import DesignPanel from "./components/DesignPanel.vue";
import ContractImpactReview from "./components/ContractImpactReview.vue";
import WfDesigner from "./components/WfDesigner.vue";
import StressPanel from "./components/StressPanel.vue";
import AiSuggestionsDrawer from "./components/AiSuggestionsDrawer.vue";
import PluginsView from "./components/PluginsView.vue";
import { useWorkspaceStore } from "./stores/workspace.js";
import { useTreeStore } from "./stores/tree.js";
import { hasLocalEditorDrafts, useEditorStore } from "./stores/editor.js";
import { requestTabDraftInputs, useDebugStore } from "./stores/debug.js";
import { useDebugHistoryStore } from "./stores/debugHistory.js";
import { useAssetsStore } from "./stores/assets.js";
import { useCasesStore } from "./stores/cases.js";
import { createTestingStore } from "./stores/testing.js";
import type { EvidenceDraftGuard, TestingPane } from "../../shared/testing.js";
import { hasCaseDraft } from "./execution/savedCaseGuard.js";
import { useEnvsStore } from "./stores/envs.js";
import { useRunStore } from "./stores/run.js";
import { useImportWizardStore } from "./stores/importW.js";
import { invalidRequestDraft, useDesignStore } from "./stores/design.js";
import { useWfListStore } from "./stores/wfList.js";
import { useWorkflowDesignStore, WORKFLOW_STOP_DECLINED } from "./stores/workflowDesign.js";
import { createStressStore } from "./stores/stress.js";
import { createOnlineStore, locateOnlineApi, movedApiPath, type OnlineSession } from "./stores/online.js";
import { rebaseDraftFields } from "./stores/onlineAssetBaseline.js";
import { normalizeOnlineBaseUrl, type OnlineWorkspaceAction, type OnlineWorkspaceActionTarget } from "./onlineWorkspaceActions.js";
import { createAiStore } from "./stores/ai.js";
import { createPluginsStore } from "./stores/plugins.js";
import { createRequestTabsStore, type RequestTab, type RequestCloseState } from "./stores/requestTabs.js";
import {
  createTabsStore,
  createEvictProjectSessions,
  findProjectNode,
  readPersistedTabs,
  sameWorkspaceRef,
  type OnlineWorkspaceRef,
  type ProjectTab,
} from "./stores/tabs.js";
import { useModuleMemoryStore } from "./stores/moduleMemory.js";
import { apiSessionKey, projectSessionKey } from "./stores/localIdentity.js";
import type { LocalRunRecordTarget } from "./execution/localLaunch.js";
import { createBindIndexLoader, type WfBindIndex } from "./wf/wfBindings.js";
import {
  isViewDisabled,
  isApiSubViewDisabled,
  API_SUB_VIEWS,
  SWITCH_VIEWS,
  type SwitchView,
  type ApiSubView,
} from "./viewSwitch.js";
import { currentLocale, useLocale } from "./i18n/bridge.js";
import { onlineSessionErrorKey } from "./i18n/index.js";
import { themePreference, resolveTheme, applyTheme, createAntdTheme, savePreference, type Theme } from "./theme.js";
import { localTreeNodeKey, type LocalTreeIdentity } from "../../shared/tree-dto.js";
import { displayCollections } from "../../shared/directoryOrder.js";
import { isOnlineDirectoryBlank, labelOnlineProjectTree, onlineContainerTarget, onlineApiTitlePath, onlineProjectTree, onlineSaveTargets } from "./onlineDirectory.js";
import { useOnlineDirectory } from "./stores/onlineDirectory.js";

const ARadioGroup = ARadio.Group;
const ARadioButton = ARadio.Button;

// —— antd ConfigProvider 联动（i18n / 主题算法）——
// locale 源 = bridge 单例当前语言；algorithm 源 = theme.ts 响应式偏好 + 系统偏好解析。
const antdLocale = computed(() => (currentLocale() === "zh-CN" ? zhCN : enUS));
const systemColorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const highContrast = window.matchMedia("(forced-colors: active)");
const systemDark = ref(systemColorScheme.matches);
const resolvedTheme = computed(() => resolveTheme(themePreference.value, systemDark.value));
function syncWindowChrome() {
  void window.apicc?.setWindowChromeTheme?.(resolvedTheme.value).catch(reportError);
}
function onSystemThemeChange(event: MediaQueryListEvent) {
  systemDark.value = event.matches;
}
watch(resolvedTheme, () => {
  applyTheme(themePreference.value, systemDark.value);
  syncWindowChrome();
}, { immediate: true });
onMounted(() => {
  systemColorScheme.addEventListener?.("change", onSystemThemeChange);
  highContrast.addEventListener?.("change", syncWindowChrome);
});
onBeforeUnmount(() => {
  systemColorScheme.removeEventListener?.("change", onSystemThemeChange);
  highContrast.removeEventListener?.("change", syncWindowChrome);
});
const antdThemeConfig = computed(() => createAntdTheme(resolvedTheme.value));

import { observeDeviceActivity, type SessionNotice } from "@apitern/execution/client/sessionActivity";
const { t, locale: sessionLocale } = useI18n();
const sessionNotice=ref<SessionNotice>(null);
let deviceActivity: ReturnType<typeof observeDeviceActivity> | undefined;
const workspace = useWorkspaceStore(apicc);
const diskSubmission = guardLocalDiskWrites(apicc, () => workspace.hasPendingDiskRefresh(), () => workspace.observeAfterWrite(), async method => {
  workflowDesign.invalidateResult();
  // In-place edits also advance the directory revision. Creation and structural
  // writes already refresh their trees. Keep any open preview on its old stamp.
  if (!["apiSave", "apiRequestDraftSave", "caseSave", "caseDraftSave", "caseDelete",
    "globalsSave", "envVarsSave", "envBaseUrlsSave", "modelSave", "componentSave", "modelCreate", "componentCreate",
    "wfSave", "wfSetStatus", "saveDataset", "saveSuite", "deleteTestingAsset"].includes(method)) return;
  const root = workspace.root;
  if (root && !workspace.hasPendingOpen()) {
    await workspace.refresh().catch(error => { if (workspace.root === root) reportError(error); });
  }
});
const localApi = diskSubmission.api;
const tree = useTreeStore(localApi, workspace);
const projectTransitionCount = ref(0);
const projectTransitionPending = computed(() => projectTransitionCount.value > 0 || workspace.hasPendingOpen());
const localContext = () => ({ root: workspace.root, readOnly: workspace.readOnly || projectTransitionPending.value });
const editor = useEditorStore(localApi, localContext);
const design = useDesignStore(apicc, editor);
const assets = useAssetsStore(localApi, () => ({ root: workspace.root, readOnly: workspace.readOnly }));
const networkDrafts=shallowReactive(new Map<string,{dirty:boolean;busy:boolean}>());
const topBar = ref<InstanceType<typeof TopBar>>();
const mockSaves = shallowReactive(new Map<string, symbol>());
function beginMockSave(key: string) {
  const token = Symbol();
  mockSaves.set(key, token);
  return () => { if (mockSaves.get(key) === token) mockSaves.delete(key); };
}
function trackNetwork(key:string,dirty:boolean,busy:boolean){
  if(dirty||busy)networkDrafts.set(key,{dirty,busy});else networkDrafts.delete(key);
}
const mockRuntimes = shallowReactive(new Map<string, { port?:number }>());
function updateMockRuntime(key: string, status: import("../../shared/mock.js").MockStatus) {
  if (key !== localProjectToolsKey.value) return;
  if (status.address && status.status !== "stopped") mockRuntimes.set(key, {port: status.address.port});
  else if (status.simulated && status.status === "running") mockRuntimes.set(key, {});
  else mockRuntimes.delete(key);
}
const mockDrafts = shallowReactive(new Map<string, { changed?:boolean; text: string; revision: string; port: number }>());
let debugInstance: ReturnType<typeof useDebugStore> | null = null;
let requestTabsRef: ReturnType<typeof createRequestTabsStore> | null = null;
let requestContextRoot = "";
let requestProjectContext: ProjectLocator | null = null;
function requestHasDrafts(tabId: string) {
  const tab = requestTabsRef?.tabs[tabId];
  const session = tab?.source.kind === "asset" ? editor.sessions[apiSessionKey(tab.root, tab.source.locator)] : undefined;
  return !!tab && (editor.isRequestDirty(tab) || debugInstance?.isRequestTabDirty(tabId) === true
    || (session && tab.source.kind === "asset"
      ? design.hasControlDrafts(session) || design.hasDocumentDraft(apiSessionKey(tab.root, tab.source.locator))
        || cases.diskDraftUnits(apiSessionKey(tab.root, tab.source.locator), session.generation).length > 0
      : false));
}
const requestCloseConfirmOpen = ref(false);
let requestCloseResolve: ((accepted: boolean) => void) | null = null;
const requestCloseItems = ref<Array<{name:string;dirty:boolean;running:boolean}>>([]);
function requestCloseItem(tab: RequestTab) {
  const name = tab.source.kind === "asset"
    ? editor.sessions[apiSessionKey(tab.root, tab.source.locator)]?.api.contract.metadata.name
    : editor.freeSessions[tab.tabId]?.copy?.contract.metadata.name;
  return { name: name || t("requestTabs.freeName"), dirty:requestHasDrafts(tab.tabId),
    running:!!debugInstance?.isRequestTabRunning(tab.tabId) };
}
function confirmRequestTabClose(source: string | RequestTab[], _state: RequestCloseState): Promise<boolean> {
  if (requestCloseResolve) return Promise.resolve(false);
  const selected = typeof source === "string" ? [requestTabsRef?.tabs[source]] : source;
  requestCloseItems.value = selected.flatMap(tab => tab ? [requestCloseItem(tab)] : []);
  requestCloseConfirmOpen.value = true;
  return new Promise<boolean>((resolve) => { requestCloseResolve = resolve; });
}
function finishRequestTabClose(accepted: boolean) {
  requestCloseConfirmOpen.value = false;
  requestCloseResolve?.(accepted);
  requestCloseResolve = null;
}
const requestTabs = createRequestTabsStore({
  getContext: () => ({ root: workspace.root, project: requestContextRoot === workspace.root ? requestProjectContext : null }),
  isDirty: requestHasDrafts,
  isRunning: (tabId) => debugInstance?.isRequestTabRunning(tabId) ?? false,
  confirmClose: confirmRequestTabClose,
  confirmCloseMany: confirmRequestTabClose,
  cancelRun: async tabId => (await debugInstance?.cancelRequestTab(tabId))?.status === "cancelled",
  runningId: id => debugInstance?.requestTabs[id]?.activeRunId ?? null,
  draftStamp: id => {
    const tab = requestTabsRef?.tabs[id], state = debugInstance?.requestTabs[id];
    const key = tab?.source.kind === "asset" ? apiSessionKey(tab.root, tab.source.locator) : undefined;
    const session = key ? editor.sessions[key] : editor.freeSessions[id];
    // A tab can stay dirty throughout confirmation and cancellation. Include its
    // own field buffers and alternate body revisions, independent of the active tab.
    return JSON.stringify([
      session,
      session && ("api" in session ? assetBodyRevision(session.api) : requestRevision(session.request)),
      session && inactiveBodyRevision(session.protocolDrafts),
      key && design.sessionDraftInputs(key),
      key && cases.sessionDraftInputs(key),
      state && [requestTabDraftInputs(state), state.selectedCase, state.restoreEditorGeneration,
        state.originalValues, state.projectEnvironmentAdopted],
    ]);
  },
  closeBlocked: (id, reason) => {
    const tab=requestTabsRef?.tabs[id];
    reportError(new Error(t(reason==="cancel" ? "requestTabs.cancelDeclined" : "requestTabs.closeChanged",
      { name:tab ? requestCloseItem(tab).name : t("requestTabs.title") })));
  },
  evict: (tabId) => {
    const tab = requestTabsRef?.tabs[tabId];
    if (tab) {
      const key = tab.source.kind === "asset" ? apiSessionKey(tab.root, tab.source.locator) : undefined;
      const session = key ? editor.sessions[key] : undefined;
      if (key && session) cases.resolveDiskDraft(key, "asset");
      editor.evictRequestTab(tab);
      // Let the design panel reload from the remaining editor, never the discarded session.
      if (key && session) design.discardSessionDrafts(key, session);
    }
    debugInstance?.evictRequestTab(tabId);
  },
});
requestTabsRef = requestTabs;
const debug = debugInstance = useDebugStore(apicc, editor, localContext, requestTabs);
const debugHistory = useDebugHistoryStore(apicc);
const historyOpen = ref(false);
const debugReader = ref<InstanceType<typeof DebugHistory>>();
let historyTrigger: HTMLElement | undefined;
// —— 视图面板 store（任务 8 装配）：与既有 store 同一组合根一次性创建 ——
const cases = useCasesStore(apicc, editor);
const envs = useEnvsStore(localApi, localContext);
const guardEvidence: EvidenceDraftGuard = ({ context: { root, project }, identity }, target) => {
  const selected = selectedProjectContext.value;
  if (!target.available || onlineMode.value || !selected || selected.root !== root || !sameProjectLocator(selected.locator, project)
    || !target.caseTargets || !target.workflowIds) {
    throw new Error(t(target.rowUnavailable ? "caseEvidence.rowUnavailable" : "caseEvidence.unavailable"));
  }
  const changedCase = target.caseTargets.some(item => hasCaseDraft(editor, cases, root,
    { ...project, collectionId: item.collectionId, folderIds: [...item.folderIds], apiId: item.apiId },
    { caseId: item.caseId, scope: item.scope }));
  if (changedCase || target.workflowIds.some(workflowId => workflowDesign.hasWorkflowDraft(root, { ...project, workflowId }))
    || (identity.workflowId && !target.workflowIds.includes(identity.workflowId))) throw new Error(t("caseEvidence.draftBlocked"));
};
const run = useRunStore(apicc, guardEvidence);
const importW = useImportWizardStore(localApi, workspace);
const moduleImportW = useImportWizardStore(localApi, {
  get root() { return workspace.root; },
  get readOnly() { return workspace.readOnly; },
  get tree() { return workspace.tree; },
  refresh: () => refreshLocalProject(),
});
// —— 工作流设计器 store（M2-B 任务 4 装配）：同一组合根一次性创建 ——
const wfList = useWfListStore(localApi, localContext);
const workflowDesign = useWorkflowDesignStore(localApi, localContext, { editor, cases });
// 压测由项目持有。切换视图只改变显示的会话，后台完成的任务仍回到原项目。
const localAssetSessions = createAssetSessions();
const stressSessions = shallowReactive(new Map<string, ReturnType<typeof createStressStore>>());
function makeStress(scope: ProjectLocator | null, key = "") {
  return createStressStore({
    api: apicc,
    getContext: () => ({ root: workspace.root, locator: editor.locator, projectLocator: scope }),
    projectEnvironment: () => localEnvironmentByProject.get(key) ?? null,
    trustOrigin: (locator, origin) => workspace.trustStressOrigin(locator, origin).then(() => undefined),
  });
}
const idleStress = makeStress(null);
const stress = shallowRef(idleStress);
const backgroundStress = computed(() => [...stressSessions.values()].find(item => item.running && item.planOwner));
const stressSource=shallowRef<{id:string;source:object;target:string;owner:object;anchor:()=>number}>();
async function showBackgroundStress() {
  const task = backgroundStress.value, owner = task?.planOwner;
  if (!owner) return;
  const tab = localTabForProject(owner.root, owner.scope);
  if (!tab) return;
  const id=tabs.activeTabId, source=position.value;
  await tabs.activateTab(tab.tabId);
  if (tabs.activeTab?.tabId !== tab.tabId || stress.value !== task) return;
  selectModule('test');
  await onTestPane('stress');
  await nextTick();
  if (id && id!==tab.tabId && tabs.activeTabId===tab.tabId && currentPlace.value?.pane==="stress")
    stressSource.value={id,source,target:tab.tabId,owner:position.value,anchor:travel.value.anchor()};
}
// —— 在线 store（M3-B 任务 2 装配）：同一组合根一次性创建；挂载后对上次激活的服务器
// 尝试恢复登录态（裁定 A resume 链路，init 全程不抛）。对话框本体在组合根渲染，
// 连接管理和服务器行共用在线 store 的账户入口。 ——
const launchLabel = useLaunchMessages();
function residentOnlineProjects(session: OnlineSession): string[] {
  const baseUrl = normalizeOnlineBaseUrl(session.baseUrl);
  return tabs.tabs.flatMap(tab => "projectId" in tab && tab.workspaceRef.workspaceId === session.workspace.id &&
    tab.workspaceRef.baseUrl === baseUrl && (!tab.workspaceRef.ownerId || tab.workspaceRef.ownerId===session.ownerId) ? [tab.projectId] : []);
}
const online = createOnlineStore({ api: apicc, residentProjects: residentOnlineProjects,
  confirmNewSubmission: id => window.confirm(launchLabel("confirmAnother", { id })) });
const connectionImpact=ref<InstanceType<typeof ConnectionImpact>>();
provide("connectionGuard", (baseUrl:string,reason:"remove"|"address") => connectionImpact.value?.ask(baseUrl,reason) ?? Promise.resolve(false));
function beforeLogout():Promise<boolean> {
  return online.activeBaseUrl && connectionImpact.value ? connectionImpact.value.ask(online.activeBaseUrl,"logout") : Promise.resolve(false);
}
const homeView = ref<InstanceType<typeof HomeView> | null>(null);
async function manageConnections() {
  online.dialogOpen = false;
  await tabs.activateHome();
  await nextTick();
  homeView.value?.selectConnections();
}
const collaboration = createCollaborationStore(apicc);
const sharingDrawer = ref<HTMLElement>();
const memberTarget = ref<InstanceType<typeof MemberTarget>>();
let sharingTrigger: HTMLElement | null = null;
watch(() => collaboration.visible, opened => {
  if (!opened) return;
  const active = document.activeElement;
  sharingTrigger = active instanceof HTMLElement && active !== document.body ? active : null;
  void nextTick(() => sharingDrawer.value?.querySelector<HTMLElement>('.collaboration-panel')?.focus({ preventScroll: true }));
});
function closeSharing(event?: KeyboardEvent) {
  if (event?.isComposing || event?.defaultPrevented) return;
  event?.preventDefault();
  event?.stopPropagation();
  void collaboration.close().catch(reportError);
  void nextTick(() => {
    if (collaboration.visible) return;
    (sharingTrigger?.isConnected && sharingTrigger.getClientRects().length ? sharingTrigger : projectToolFocus())?.focus({ preventScroll: true });
    sharingTrigger = null;
  });
}
const initialSharingScope = ref("");
const savedSharingProject = computed(() => collaboration.context
  && JSON.stringify(collaboration.context) === JSON.stringify(online.execution.context)
  ? online.execution.editorProject(true) : null);
function openDocumentSharing(scope = "") {
  if (!online.execution.context) return;
  initialSharingScope.value = scope;
  void collaboration.activate(online.execution.context).catch(reportError);
}
function shareDirectory(node: OnlineTreeNodeDTO) {
  const projectId = online.execution.context?.scope.projectId;
  if (!projectId || node.id.split("/")[0] !== projectId) return;
  const target = onlineContainerTarget(node, projectId);
  if (target) openDocumentSharing("folder:" + [target.collectionId, ...target.folderIds].join("/"));
  else if (node.kind === "api" && node.id.endsWith("/api.yaml")) openDocumentSharing("api:" + node.id.split("/").at(-2));
}
const pendingCollaborationSource = ref<CollaborationLocalSource | null>(null);
function chooseCollaborationTarget(source: CollaborationLocalSource) { pendingCollaborationSource.value = source; }
async function prepareLocalCollaboration(context: OnlineExecutionContext, access: NonNullable<typeof collaboration.access>) {
  const source = pendingCollaborationSource.value;
  if (!source || JSON.stringify(context) !== JSON.stringify(online.executionContext(context.scope.projectId))) return;
  pendingCollaborationSource.value = null;
  initialSharingScope.value = "";
  await collaboration.selectLocal(context, source, t('collaboration.localReport'), access).catch(reportError);
}
function connectCollaborationTarget() {
  pendingCollaborationSource.value = null;
  void manageConnections().catch(reportError);
}
async function shareOnlineResult(value: { context: OnlineExecutionContext; source: CollaborationResultSource }) {
  if (JSON.stringify(value.context) !== JSON.stringify(online.execution.context)) return;
  initialSharingScope.value = "";
  if (value.source.kind === 'server-report') {
    await collaboration.selectArchive(value.context, value.source.jobId, t('collaboration.historyReport'));
  } else {
    await collaboration.selectLocal(value.context, value.source, t('collaboration.localReport'));
  }
}
const onlineAssetsView = ref<InstanceType<typeof OnlineProjectAssets>>();
const onlineProjectAdapter = createOnlineProjectAdapter(online.execution, apicc, () => !online.execution.context || !online.canEdit(`${online.execution.context.scope.projectId}/project.yaml`),
  () => window.confirm(t('testing.discardConfirm')), () => onlineAssetsView.value?.stressState);
// —— AI store（M6-C 任务 1 装配）：同一组合根一次性创建；挂载后读持久化配置与 key
// 状态（init 全程不抛）。对话框/抽屉本体在组合根渲染，接口头部入口按钮只置显隐/拉取。 ——
const ai = createAiStore({ api: apicc, editor,
  beforeReviewWrite: async target => {
    if (isHome.value || navigation.busy.value || projectTransitionPending.value) return false;
    if (!onlineMode.value) {
      // Compare only this API. An unrelated project write must not invalidate
      // the user's proposal, nor may a refresh overwrite the editor's draft.
      if (target.source.kind !== "local" || !workspace.root) return false;
      try {
        const root = workspace.root;
        const disk = await apicc.wsObserve({root, workspaceId:target.locator.workspaceId});
        if (disk.root !== root || !reviewSourceUnchanged(target.locator, disk, target.datasetId)) return false;
        const current = await apicc.apiGet(target.locator);
        return (target.apiRevision === undefined || current.sourceApiRevision === target.apiRevision) &&
          root === workspace.root && !isHome.value && !onlineMode.value && !projectTransitionPending.value;
      } catch { return false; }
    }
    if (target.source.kind !== "online") return false;
    const context = online.execution.context;
    return !!context && online.canWriteDirectory(context) && await online.execution.verifyReviewSource()
      && !online.sessionLocked && !onlineProjectAccessLost.value && online.canWriteDirectory(context);
  },
  beforeAdoptCases: async () => {
    if (isHome.value || navigation.busy.value || projectTransitionPending.value) return false;
    if (onlineMode.value) {
      return !!onlineAssetsView.value && !onlineProjectAccessLost.value && !online.sessionLocked &&
        !onlineProjectAdapter.testing.transitioning;
    }
    return moduleMemory.test.pane === "api-cases" || await testing.leave();
  },
  onAdoptCases: item => { void revealAdoptedCase(item).catch(reportError); },
  getEditor: () => onlineMode.value ? onlineProjectAdapter.editor : editor,
  getContext: () => onlineMode.value ? { root: onlineProjectAdapter.editorRoot(), readOnly: onlineProjectAdapter.workspace.readOnly } : localContext(),
  getSource: () => {
    if (onlineMode.value) return online.execution.context ? { kind: 'online', context: online.execution.context } : null;
    const locator = editor.locator;
    return locator ? { kind: 'local', project: { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId } } : null;
  },
  getSourceVersion: () => onlineMode.value ? online.execution.view?.assets.version ?? null : null,
});
onBeforeUnmount(() => ai.dispose());
// —— 插件 store（M7-B 任务 1 装配）：同一组合根一次性创建；挂载后拉取 plugins:list
// （fixture 桩）——插件视图清单 + 导入向导的导入格式动态枚举共用此份状态。 ——
const plugins = createPluginsStore({ api: apicc });
// —— 项目页签 store（计划 C 任务 5 装配）：签注册表 + 激活编排 + 关签驱逐真实实现 ——
// 关签驱逐按 createEvictProjectSessions 组装（不变量 3：关签=项目关闭）；onProjectActivated
// 钩子 = lastApi 记忆按活跃签项目过滤恢复（restoreLastApiForTab，编排第③步 editor 上下文）；
// 项目之间暂存各自的编辑位置，关闭时统一确认并驱逐草稿。
const testing = createTestingStore(localApi, {
  guardEvidence,
  retainDrafts: true,
  confirmDiscard: () => window.confirm(t('testing.discardConfirm')),
  getActive: () => !isHome.value && !onlineMode.value && selectedProjectContext.value ? { root: selectedProjectContext.value.root, project: selectedProjectContext.value.locator, readOnly: localContext().readOnly } : null,
});
const evictSessions = createEvictProjectSessions({
  editor, online, workflowDesign,
  canEvictLocal: (root, project) => !requestTabs.projectTabIds(root, project).length,
  mockProjectClose: (root, locator) => apicc.mockProjectClose({ root, locator }),
});
const containerTabs = createContainerTabs();
const synchronization = createSynchronizationStore(apicc, async () => {
  if (syncScope.value?.kind === 'online') { await online.execution.load(); if (online.execution.error) throw Error(online.execution.error); }
  else await refreshCommittedProject();
});
const tabs = createTabsStore({
  workspace,
  tree,
  online,
  editor,
  workflowDesign,
  requestTabs,
  evictProjectSessions: async (tab) => {
    const keepProject = () => {
      reportError(new Error(t("requestTabs.keepProject", { name: tab.projectName })));
      return false as const;
    };
    if (isLocalProjectTab(tab)) {
      const key = projectSessionKey(tab.workspaceRef.dir, tab.projectLocator);
      const session = stressSessions.get(key);
      if (session?.running || session?.planSaving || session?.planDeleting) throw new Error(t('localStressDraft.closingBusy'));
      if (!await requestTabs.closeProject(tab.workspaceRef.dir, tab.projectLocator, true)
        || requestTabs.projectTabIds(tab.workspaceRef.dir, tab.projectLocator).length) return keepProject();
      if (await evictSessions(tab) === false) return keepProject();
      if (session && !session.evict(tab.workspaceRef.dir, tab.projectLocator, true)) throw new Error(t('localStressDraft.closingBusy'));
      session?.$dispose();
      stressSessions.delete(key);
      localAssetSessions.evict(key);
      synchronization.discardLocalProjectDrafts(tab.workspaceRef.dir,tab.projectLocator);
      networkDrafts.delete(key);
      mockDrafts.delete(key);
      mockRuntimes.delete(key);
    }
    containerTabs.clear(positions.get(tab.tabId)?.owner);
    positions.delete(tab.tabId);
    if ('projectId' in tab) {
      const owner = { ...tab.workspaceRef, projectId: tab.projectId, ownerId: tab.workspaceRef.ownerId ?? online.sessionFor(tab.workspaceRef)?.ownerId };
      onlineDirectory.discardTab(owner);
      online.schedules.evictProjectDrafts(owner);
      await onlineProjectAdapter.evictTab(owner);
      await evictSessions(tab);
    }
    if (tab.workspaceRef.kind === 'local' && 'projectLocator' in tab) {
      evictEnvironmentDrafts(envs, tab.workspaceRef.dir, tab.projectLocator);
      moduleMemory.closeProject(tab.workspaceRef.dir, tab.projectLocator);
      debug.evictConsole(tab.workspaceRef.dir, tab.projectLocator);
      workflowDesign.evictPosition(tab.workspaceRef.dir, tab.projectLocator);
      await testing.evict(tab.workspaceRef.dir, tab.projectLocator);
    }
  },
  onProjectActivated: restoreLastApiForTab,
  confirmTestingDraft: () => onlineAssetsView.value?.confirmLeave() ?? true,
  onlineProjectSaving: tab => {
    if (containerTabs.saving(positions.get(tab.tabId)?.owner)) return true;
    const owner = { ...tab.workspaceRef, projectId: tab.projectId, ownerId: tab.workspaceRef.ownerId ?? online.sessionFor(tab.workspaceRef)?.ownerId };
    const target=online.savingTarget;
    const saving=online.saving && (!target || (target.baseUrl===owner.baseUrl && target.ownerId===owner.ownerId &&
      target.workspaceId===owner.workspaceId && target.projectId===owner.projectId));
    return saving || onlineProjectAdapter.assetSaving(owner) || online.execution.hasUnresolvedAssetWrite(owner) || onlineDirectory.tabHasUnresolvedWrite(owner) || !!onlineProjectAdapter.stressEditor(owner)?.saving;
  },
  beginProjectTransition: () => {
    projectTransitionCount.value += 1;
    return () => { projectTransitionCount.value -= 1; };
  },
  localProjectSaving: (root,project) => {
    const key = projectSessionKey(root, project);
    const activity=synchronization.localProjectState(root,project);
    if (activity.saving || activity.running || mockSaves.has(key) || networkDrafts.get(key)?.busy) return true;
    if (containerTabs.saving(projectSessionKey(root,project)) || localAssetSessions.saving(projectSessionKey(root,project))) return true;
    // Recheck the owning session even on Home or with another tab in front.
    const plans = stressSessions.get(projectSessionKey(root,project));
    if (plans?.planDeleting || plans?.projectDrafts(root,project).some(draft=>draft.saving)) return true;
    const matches=(dir:string,scope:ProjectLocator)=>root===dir && sameProjectLocator(project,scope);
    const asset=testing.view?.context;
    if (testing.busy && testing.dirty && asset && matches(asset.root,asset.project)) return true;
    if (workflowDesign.saving && workflowDesign.locator && workflowDesign.root===root &&
        sameProjectLocator(workflowDesign.locator,project)) return true;
    if (cases.savingKeys.some(key=>{
      const session=editor.sessions[key];
      return !!session && matches(session.root,session.locator);
    })) return true;
    return unsavedEnvironments(envs,root,project).some(row=>row.feedback.pending);
  },
  testingHasDrafts: (root, project) => {
    const key = projectSessionKey(root, project);
    return synchronization.localProjectState(root,project).dirty || [...positions.values()].some(slot=>slot.owner===key && !!slot.position.revisionCandidate) || !!mockDrafts.get(key)?.changed || !!networkDrafts.get(key)?.dirty || localAssetSessions.hasDrafts(key)
      || testing.hasDraft(root, project) || workflowDesign.hasParkedDraft(root, project) || !!stressSessions.get(key)?.hasDraft(root, project);
  },
  environmentHasDrafts: (root, project, deletedOnly) => hasEnvironmentDrafts(envs, root, project, deletedOnly)
    || (!deletedOnly && containerTabs.dirty(projectSessionKey(root, project))),
  onlineDirectoryHasDraft: (tab) => {
    if (positions.get(tab.tabId)?.position.revisionCandidate || containerTabs.dirty(positions.get(tab.tabId)?.owner)) return true;
    const owner = { ...tab.workspaceRef, projectId: tab.projectId, ownerId: tab.workspaceRef.ownerId ?? online.sessionFor(tab.workspaceRef)?.ownerId };
    return hasOnlinePlanEdits(positions.get(tab.tabId)?.position) || onlineDirectory.tabHasDraft(owner) || onlineProjectAdapter.hasDrafts(owner) || online.schedules.hasProjectDrafts(owner);
  },
});

// 启动恢复由签表驱动；模块选择与树状态由按 root+ProjectLocator 分区的 moduleMemory 持久化。

function findLocalNodeByKey(key: string): LocalTreeNodeDTO | null {
  let result: LocalTreeNodeDTO | null = null;
  const visit = (node: LocalTreeNodeDTO): void => {
    if (node.key === key) { result = node; return; }
    for (const child of node.children ?? []) visit(child);
  };
  if (workspace.tree) visit(workspace.tree);
  return result;
}

function sameProjectLocator(left: ProjectLocator, right: ProjectLocator): boolean {
  return left.workspaceId === right.workspaceId && left.groupId === right.groupId && left.projectId === right.projectId;
}

function projectOfLocator(locator: ProjectLocator | ApiLocator | WorkflowLocator | CollectionLocator): ProjectLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
}

/** One local API activation path keeps editor, project assets, and design drafts on the same locator. */
async function activateRequestTab(tabId: string, showRequestEditor = true, navigationIsCurrent: () => boolean = () => true, selectDirectory = true): Promise<void> {
  const tab = requestTabs.tabs[tabId];
  if (!tab || tab.root !== workspace.root || !navigationIsCurrent()) return;
  requestTabs.activate(tabId);
  if ((view.value === "api" || showRequestEditor) && activeLocalProjectTab.value
    && projectSessionKey(tab.root, tab.project) === projectSessionKey(activeLocalProjectTab.value.workspaceRef.dir, activeLocalProjectTab.value.projectLocator))
    position.value.apiRequestId = tabId;
  if (showRequestEditor) {
    position.value.containerPath = "";
    view.value = "api";
    apiSubView.value = "debug";
  }
  const isCurrent = () => navigationIsCurrent() && requestTabs.activeId === tabId && requestTabs.isCurrent(tabId, tab.generation, tab.root);
  debug.requestTabState(tab);
  if (tab.source.kind === "free") {
    const session = await editor.loadFreeRequestTab(tab, isCurrent);
    if (!session || !isCurrent()) return;
    editor.activateFree(tabId);
    void ensureProjectAssets(tab.root, tab.project).catch((error) => { if (isCurrent()) reportError(error); });
    return;
  }
  const nodeKey = localTreeNodeKey({ source: "local", kind: "api", locator: tab.source.locator });
  const node = findLocalNodeByKey(nodeKey);
  if (node?.kind === "api" && selectDirectory) selectDirectoryNode(node);
  await loadApiIntoEditor(tab.source.locator, isCurrent, false);
}

function openFreeRequestTab(saveParent?: ApiParentLocator | null, copy?:ApiAsset,copySourceId?:string,includeCopiedCases=false,copyFromDraft=false): void {
  const context = selectedProjectContext.value;
  if (!context || isHome.value || onlineMode.value || context.root !== workspace.root
    || (saveParent && !sameProjectLocator(saveParent, context.locator))) return;
  requestContextRoot = context.root;
  requestProjectContext = { ...context.locator };
  try {
    const tabId = requestTabs.open({ kind: "free", project: { ...context.locator }, draftId: crypto.randomUUID(), saveParent });
    debug.requestTabState(requestTabs.tabs[tabId]!).projectEnvironmentAdopted = true;
    void activateRequestTab(tabId).then(() => {
      const free=editor.freeSessions[tabId];
      if(copy && free && free.root===context.root && sameProjectLocator(free.project,context.locator)) {
        free.copy=copy;free.copySourceId=copySourceId;free.copyFromDraft=copyFromDraft;free.includeCopiedCases=includeCopiedCases; free.request=copy.contract.request;free.urlDraft=copyAddress(free.request);
      }
      if (saveParent === undefined || requestTabs.activeId !== tabId || localProjectToolsKey.value !== projectSessionKey(context.root, context.locator)) return;
      if (directoryOverlay.value) directoryOpen.value = false;
      void nextTick(() => document.querySelector<HTMLElement>('[data-testid="editor-full-url"]')?.focus({ preventScroll: true }));
    }).catch(reportError);
  } catch (error) {
    reportError(error);
  }
}

async function loadApiIntoEditor(locator: ApiLocator, isCurrent: () => boolean = () => true, openRequestTab = true, onRequestActivated?: (tab: RequestTab) => void): Promise<void> {
  const root = workspace.root;
  const expected = { ...locator, folderIds: [...locator.folderIds] };
  if (!isCurrent()) return;
  if (openRequestTab) {
    const project = projectOfLocator(expected);
    requestContextRoot = root;
    requestProjectContext = project;
    const generationBeforeOpen = requestTabs.generation;
    const tabId = requestTabs.open({ kind: "asset", locator: expected });
    if (requestTabs.generation !== generationBeforeOpen) debug.requestTabState(requestTabs.tabs[tabId]!).projectEnvironmentAdopted = true;
    onRequestActivated?.(requestTabs.tabs[tabId]!);
    await activateRequestTab(tabId, false, isCurrent);
    return;
  }
  await editor.load(locator, isCurrent);
  if (!isCurrent() || workspace.root !== root || !editor.locator || JSON.stringify(editor.locator) !== JSON.stringify(expected)) return;
  const project = workspace.projectLocatorForApi(expected);
  if (!project) throw new Error("接口 locator 在当前本地树中不存在");
  await ensureProjectAssets(root, project);
  if (!isCurrent() || workspace.root !== root || !editor.locator || JSON.stringify(editor.locator) !== JSON.stringify(expected)) return;
  design.load();
}

/**
 * 活跃签项目驱动编辑器上下文（tabs.onProjectActivated 钩子）：apicc.lastApi 记忆仅当属于
 * 活跃签项目时恢复（按当前树反查接口归属项目过滤，findProjectIdByApiId）——跨项目/跨
 * 工作区的旧记忆不再串扰。在线签不消费（该键仅本地侧树写入，见 SideTree selectNode）。
 * 任务 7 冒烟修复：切到的项目没有可恢复的接口记忆时，编辑器上下文清空回空白
 * （editor.deactivate，会话槽驻留不动）——否则上一项目的活跃会话串显到当前签下。
 */
async function restoreLastApiForTab(tab: ProjectTab, isCurrent: () => boolean = () => true): Promise<void> {
  if (!isCurrent() || !("projectLocator" in tab) || workspace.root !== tab.workspaceRef.dir) return;
  moduleMemory.activateProject(tab.workspaceRef.dir, tab.projectLocator);
  const remembered = moduleMemory.apiTree.selection;
  const project = workspace.findProject(tab.projectLocator);
  const workflow = remembered?.kind === "workflow" ? project?.workflows.find((item) => item.id === remembered.locator.workflowId) : undefined;
  const restoredNode = workflow ? { ...workflow, kind: "workflow" as const, label: workflow.name }
    : remembered ? findLocalNodeByKey(localTreeNodeKey({ source: "local", ...remembered })) : null;
  if (restoredNode) tree.select(restoredNode);
  requestContextRoot = tab.workspaceRef.dir;
  requestProjectContext = { ...tab.projectLocator };
  const retained = requestTabs.activateProject(tab.workspaceRef.dir, tab.projectLocator);
  const apiRequest = requestTabs.tabs[position.value.apiRequestId];
  const caseApi = moduleMemory.test.apiLocator;
  const caseTab = view.value === "test" && caseApi && Object.values(requestTabs.tabs).find(item =>
    item.root === tab.workspaceRef.dir && item.source.kind === "asset" && apiSessionKey(item.root, item.source.locator) === apiSessionKey(item.root, caseApi));
  const retainedRequestTabId = caseTab ? caseTab.tabId
    : view.value === "api" && apiRequest?.root === tab.workspaceRef.dir && sameProjectLocator(apiRequest.project, tab.projectLocator) ? apiRequest.tabId : retained;
  if (retainedRequestTabId) {
    await activateRequestTab(retainedRequestTabId, false, isCurrent, !restoredNode);
    return;
  }
  try {
    const last = moduleMemory.test.apiLocator ?? moduleMemory.apiTree.lastApiLocator;
    if (last && sameProjectLocator(projectOfLocator(last), tab.projectLocator)) {
      const key = localTreeNodeKey({ source: "local", kind: "api", locator: last });
      const node = findLocalNodeByKey(key);
      if (node?.kind === "api") {
        if (!isCurrent() || workspace.root !== tab.workspaceRef.dir) return;
        const requestId = requestTabs.open({ kind: "asset", locator: node.locator });
        await activateRequestTab(requestId, false, isCurrent, !restoredNode);
        if (!isCurrent() || workspace.root !== tab.workspaceRef.dir) return;
        return;
      }
    }
  } catch {
    // 恢复失败静默（无碍主流程）
  }
  if (isCurrent() && workspace.root === tab.workspaceRef.dir) editor.deactivate();
}

/**
 * 在线签重建前置（重启后 main/渲染层在线会话表为空）：按持久化签引用重开驻留在线工作区
 * （登录态已由 online.init/resume 验活；重开失败由 tabs.restore 标记离线，可再激活）。
 * 已驻留的工作区跳过；refreshWorkspaces/openWorkspace 内部消化错误，全程不抛。
 */
onMounted(async () => {
  ai.init().catch(() => undefined);
  plugins.init().catch(() => undefined);
  // 在线静默恢复（token 续登）优先——登录态是在线签重建的前置
  try {
    const saved = readPersistedTabs(localStorage);
    const selected = saved.activeIndex === null ? undefined : saved.tabs[saved.activeIndex]?.workspaceRef;
    await online.init(selected?.kind === "online" && selected.ownerId ? selected.baseUrl : undefined);
  } catch {
    // init 内部已消化错误
  }
  // 启动按签恢复（不变量 5）：本地签重开目录、活跃签走完整激活编排（含 lastApi 按项目
  // 过滤恢复）；失败签标记离线（可再激活），活跃落空 → 停留主页
  await tabs.restore();
});

const SUB_VIEWS: ApiSubView[] = API_SUB_VIEWS;
// 项目模块保持原状态；主页/项目页面选择只由 tabs.selectedPage 控制。
const positions = new Map<string, { owner: string; position: ReturnType<typeof newWorkbenchPosition> }>();
// The invocation belongs to the project, not its disposable tab or editor drafts.
type LocalTask = { root: string; project: ProjectLocator; name: string; launch: PendingLocalLaunch };
const localTasks = reactive(new Map<string, LocalTask>());
function taskSlot(root: string, project: ProjectLocator, name: string) {
  const key = projectSessionKey(root, project);
  return computed<PendingLocalLaunch | null>({
    get: () => localTasks.get(key)?.launch ?? null,
    set(launch) {
      if (launch) localTasks.set(key, { root, project: { ...project }, name, launch });
      else localTasks.delete(key);
    },
  });
}
const homePosition = newWorkbenchPosition();
const position = computed(() => {
  const tab = tabs.activeTab;
  if (!tab) return homePosition;
  const owner = isLocalProjectTab(tab) ? projectSessionKey(tab.workspaceRef.dir, tab.projectLocator)
    : JSON.stringify([tab.workspaceRef.baseUrl, tab.workspaceRef.ownerId ?? online.sessionFor(tab.workspaceRef)?.ownerId,
      tab.workspaceRef.workspaceId, online.sessionFor(tab.workspaceRef)?.projects.find(row => row.id === tab.projectId)?.groupId, tab.projectId]);
  const existing = positions.get(tab.tabId);
  if (existing?.owner === owner) return existing.position;
  const position = newWorkbenchPosition(isLocalProjectTab(tab)
    ? taskSlot(tab.workspaceRef.dir, tab.projectLocator, tab.projectName) : undefined);
  if (position.pendingLocalLaunch) position.runPane = "records";
  positions.set(tab.tabId, { owner, position });
  return position;
});
provide(bodyFilePickerKey, apicc);
provide(workbenchPositionKey, position);
// Keep a non-sensitive marker only. Positions are already scoped by
// workspace, connection, account and project, and dropped on tab close.
const endedAi = shallowReactive(new WeakMap<WorkbenchPosition, symbol>());
const pendingAi = new WeakMap<WorkbenchPosition, symbol>();
watch(position, (_, previous) => {
  if (!ai.businessOperationId && !ai.stoppedReview) return;
  const ticket=Symbol();
  pendingAi.set(previous,ticket);
  ai.leaveRunningSource(()=>{
    if (pendingAi.get(previous) === ticket) endedAi.set(previous,ticket);
  });
}, {flush:"sync"});
watch(()=>ai.businessOperationId, current=>{
  if (current) { endedAi.delete(position.value); pendingAi.delete(position.value); }
}, {flush:"sync"});
useLayerFocus(()=>position.value);
const view = computed<SwitchView>({ get: () => position.value.view, set: value => { position.value.view = value; } });
const responseOwner = computed(()=>onlineMode.value ? position.value.apiPath : position.value.apiRequestId);
const responseFocus = computed(()=>{
  const focus=position.value.contractFocus;
  return focus && focus.owner===responseOwner.value && (onlineMode.value ? !onlineDirectory.showingDraft.value : !!editor.api && !editor.activeFreeId) ? focus : undefined;
});
const responseViewer=ref<InstanceType<typeof ResponseViewer>>();
const savingContract=ref(false);
const responseImpacts=ref<InstanceType<typeof ContractImpactReview>>();
async function saveContract(){
  if(savingContract.value||!responseFocus.value||workspace.readOnly||design.hasInvalidControls)return;
  savingContract.value=true;
  try {
    await responseImpacts.value?.beforeSave(ids => ids.length ? design.save(ids) : design.save());
  } catch(error){reportError(error)} finally {savingContract.value=false}
}
function responseRows(node:TreeNodeDTO) {
  if(node.kind!=="api")return;
  const current=node.source==="online" ? online.sessions[online.activeWorkspaceId??""]?.buffers[node.id]?.api
    : editor.sessions[apiSessionKey(workspace.root,node.locator)]?.api;
  if(!current)return node.responseSummaries;
  const components=node.source==="online"?online.execution.project?.components:assets.components;
  return current.contract.responses.map(r=>responseSummary(r,components??[]));
}
function selectContract(id?:string) {
  const owner=responseOwner.value, p=position.value;
  const asset=onlineMode.value ? online.editorApi : editor.api;
  if(!owner||!asset)return false;
  const items=asset.contract.responses;
  const selected=id??p.responseSelection.get(owner);
  if(id && !items.some(r=>r.id===id))return false;
  const response=items.find(r=>r.id===selected)?.id??items[0]?.id??"";
  p.responseSelection.set(owner,response);
  p.contractFocus={owner,response};
  return true;
}
const responseVersions = new WeakMap<object, number>();
let nextResponseVersion = 0;
function responseVersion(owner:string, id?:string) {
  const tab = requestTabs.tabs[owner];
  const asset = onlineMode.value ? online.sessions[online.activeWorkspaceId??""]?.buffers[owner]?.api :
    tab?.source.kind === "asset" ? editor.sessions[apiSessionKey(tab.root,tab.source.locator)]?.api : undefined;
  const binding = id ? asset?.contract.responses.find(r=>r.id===id) : asset;
  if (!binding) return;
  if (!responseVersions.has(binding)) responseVersions.set(binding, ++nextResponseVersion);
  return responseVersions.get(binding);
}
function responseAvailable(place:Place) {
  return !!place.id && place.responseVersion !== undefined && responseVersion(place.id,place.responseId)===place.responseVersion;
}
let responseVisit=0;
async function selectDirectoryResponse(node:TreeNodeDTO,id:string){
  if(node.kind!=="api"||!responseRows(node)?.some(row=>row.key===id))return;
  const seq=++responseVisit,p=position.value;
  if(directoryOverlay.value)directoryOpen.value=false;
  await navigation.visit(async valid=>{
    await onSelect(node);
    if(!valid() || seq!==responseVisit || position.value!==p || view.value!=="api")return false;
    const same=node.source==="online" ? online.editorPath===node.id : editor.activeKey===apiSessionKey(workspace.root,node.locator);
    return same && selectContract(id);
  });
}
async function selectDirectoryEntry(node:TreeNodeDTO|NodeCreatedDTO){
  responseVisit++;
  if(node.kind==="api")navigation.interrupt();
  const p=position.value,seq=responseVisit;
  await onSelect(node);
  if(node.kind==="api" && p===position.value && seq===responseVisit &&
    (node.source==="online" ? online.editorPath===node.id : editor.activeKey===apiSessionKey(workspace.root,node.locator)))p.contractFocus=null;
}
const apiSubView = computed<ApiSubView>({ get: () => position.value.apiSubView, set: value => { position.value.contractFocus=null; position.value.apiSubView = value; } });
const workbenchBody = ref<HTMLElement>();
const workbenchWidth = ref(window.innerWidth);
const directoryOpen = ref(false);
const apiDirectory = computed(() => !isHome.value && view.value === "api");
const onlineMaterialsOpen = ref(false);
const onlineAssetsOpen = ref(false);
const onlineExecutionDetailsOpen = ref(false);
const compactDirectory = computed(() => workbenchWidth.value < 1024);
const directoryOverlay = computed(() => apiDirectory.value && (workbenchWidth.value - 48 - (compactDirectory.value ? 220 : 264) < 600));
const directoryVisible = computed(() => apiDirectory.value && (!directoryOverlay.value || directoryOpen.value));
const treeSearch = ref<{ focus(): void }>();
const sideTree = ref<InstanceType<typeof SideTree>>();
const projectToolsMenu = ref<InstanceType<typeof ActionMenu>>();
function setWorkbenchBody(component: Element | ComponentPublicInstance | null) {
  workbenchBody.value = component instanceof HTMLElement ? component : undefined;
}
let workbenchResize: ResizeObserver | undefined;
function updateWorkbenchSize() {
  workbenchWidth.value = workbenchBody.value?.clientWidth || window.innerWidth;
}
onMounted(() => {
  updateWorkbenchSize();
  window.addEventListener("resize", updateWorkbenchSize);
  if (typeof ResizeObserver === "function" && workbenchBody.value) {
    workbenchResize = new ResizeObserver(updateWorkbenchSize);
    workbenchResize.observe(workbenchBody.value);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", updateWorkbenchSize);
  workbenchResize?.disconnect();
});
function toggleDirectory() {
  directoryOpen.value = !directoryOpen.value;
  void nextTick(() => {
    if (directoryOpen.value) treeSearch.value?.focus();
    else document.querySelector<HTMLElement>('[data-testid="rail-directory"]')?.focus({ preventScroll: true });
  });
}
// —— 内容上下文由活跃签驱动（计划 C 任务 5）：活跃签是本地签 → 本地内容；活跃签是在线签
// （或无签但有活跃在线工作区——主页打开在线工作区尚未成签的过渡态）→ 在线内容。切到本地
// 签不退在线会话（驻留，不变量 4：工作区级关闭唯一入口=退出在线工作区按钮）。
function isLocalProjectTab(tab: ProjectTab | null): tab is Extract<ProjectTab, { projectLocator: ProjectLocator }> {
  return tab !== null && "projectLocator" in tab;
}

const activeLocalProjectTab = computed(() => isLocalProjectTab(tabs.activeTab) ? tabs.activeTab : null);
watch(activeLocalProjectTab, tab => {
  const key = tab && projectSessionKey(tab.workspaceRef.dir, tab.projectLocator);
  if (key && tab && !stressSessions.has(key)) stressSessions.set(key, makeStress({ ...tab.projectLocator }, key));
  const next = key ? stressSessions.get(key)! : idleStress;
  if (next !== stress.value) {
    stress.value.denyPlanTarget();
    stress.value = next;
  }
}, { immediate: true, flush: "sync" });
const retainedLocalProjectTab = computed(() => isLocalProjectTab(tabs.contextTab) ? tabs.contextTab : null);
const isHome = computed(() => tabs.selectedPage.kind === "home");
const activeWorkflowTask = computed(() => {
  const active = workflowDesign.activeRun;
  if (!workflowDesign.running || !active?.launchToken) return;
  const task = localTasks.get(projectSessionKey(active.root, active.locator));
  if (task?.launch.kind === "workflow" && task.launch.token === active.launchToken && task.launch.id === active.locator.workflowId) return task;
});
watch([activeWorkflowTask, () => workflowDesign.stopping], ([task, stopping]) => {
  if (task) task.launch.stopping = stopping;
}, { flush: "sync" });
// The local designer has its own stop both in the editor and in its background run strip.
const designerShowsStop = computed(() => !isHome.value && !onlineMode.value && view.value === "wf");
const backgroundTasks = computed(() => [...localTasks.values()].filter(task => {
  if (task.launch.kind === "stress") return false;
  if (isHome.value || view.value !== "run" || task.launch.token !== position.value.pendingLocalLaunch?.token) return true;
  return task === activeWorkflowTask.value && (!workspace.tree || !selectedProjectLocator.value ||
    workspace.root !== task.root || !sameProjectLocator(selectedProjectLocator.value, task.project));
}));
function cancelBackgroundWorkflow(task: LocalTask) {
  if (task === activeWorkflowTask.value) void workflowDesign.cancel().catch(reportError);
}
async function showBackgroundTask(task: LocalTask) {
  await tabs.openProjectTab({ kind: "local", dir: task.root }, { locator: task.project, name: task.name });
  if (position.value.pendingLocalLaunch?.token !== task.launch.token) return;
  position.value.runPane = "records";
  selectModule("run");
}
async function cancelBackgroundModule(task: LocalTask) {
  const { launch } = task;
  if (launch.stopping || launch.kind !== "module" || localTasks.get(projectSessionKey(task.root, task.project)) !== task) return;
  launch.stopping = true;
  try {
    if (!await run.cancelCollection(task.root, launch.token)) throw new Error(launchLabel("stopDeclined"));
  } catch (error) {
    launch.stopping = false;
    if (localTasks.get(projectSessionKey(task.root, task.project)) === task) reportError(error);
  }
}
const activeOnlineProjectTab = computed(() => {
  const tab = tabs.activeTab;
  return tab && "projectId" in tab ? tab : null;
});
const onlineMode = computed(() => activeLocalProjectTab.value === null
  && (activeOnlineProjectTab.value !== null || online.activeWorkspace !== null));
watch(directoryOverlay, (overlay) => { if (!overlay) directoryOpen.value = false; });
watch(directoryVisible, (visible) => {
  const focused = document.activeElement;
  if (visible || !(focused instanceof HTMLElement)
      || !focused.closest('#workbench-directory, [data-menu-owner="directory-create"], [data-menu-owner="tree-more"]')) return;
  void nextTick(() => {
    if (document.activeElement !== focused && document.activeElement !== document.body) return;
    const target = document.querySelector<HTMLElement>('[data-testid="rail-directory"]')
      ?? document.querySelector<HTMLElement>('[data-testid="rail-api"]:not(:disabled)')
      ?? document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]');
    target?.focus({ preventScroll: true });
  });
}, { flush: "sync" });
const onlineRecoveryIssue = computed(() => {
  const tab = activeOnlineProjectTab.value;
  if (!tab || online.sessionLocked) return;
  const session = online.sessionFor(tab.workspaceRef);
  if (!session || session.ownerId !== online.user?.id || session.baseUrl !== online.activeBaseUrl) return;
  return session.recovery?.find(row => row.previous.id === tab.projectId)?.reason
    ?? (session.workspaceUnverified ? "unverified" :
      session.projects.some(project => project.id === tab.projectId && project.myRole !== "NONE") ? undefined : "access");
});
const onlineProjectContextAvailable = computed(() => {
  const workspace = online.activeWorkspace;
  const tab = activeOnlineProjectTab.value;
  return !onlineRecoveryIssue.value && !!workspace && (!tab || (tab.workspaceRef.workspaceId === workspace.id
    && (!tab.workspaceRef.ownerId || tab.workspaceRef.ownerId===online.user?.id)
    && (!tab.workspaceRef.baseUrl || tab.workspaceRef.baseUrl === normalizeOnlineBaseUrl(online.activeBaseUrl))));
});
const activeOnlineWorkspaceTarget = computed<OnlineWorkspaceActionTarget | null>(() => {
  const { activeWorkspaceId: workspaceId, activeBaseUrl: baseUrl } = online;
  if (!online.loggedIn || !online.user?.id || (workspaceId&&online.sessions[workspaceId]?.ownerId!==online.user.id) || onlineSessionErrorKey(online.error) === "online.sessionErrors.online-not-signed-in"
      || !workspaceId || !baseUrl || online.sessions[workspaceId]?.baseUrl !== baseUrl) return null;
  return { baseUrl, workspaceId, ownerId:online.user.id };
});
const retainedOnlineWorkspaceTarget = computed<OnlineWorkspaceActionTarget | null>(() => {
  const workspaceId = online.activeWorkspaceId;
  const resident=workspaceId?online.sessions[workspaceId]:undefined;
  if(online.user?.id && resident?.ownerId!==online.user.id)return null;
  const baseUrl = resident?.baseUrl;
  return workspaceId && baseUrl ? { baseUrl, workspaceId, ownerId:resident?.ownerId } : null;
});

interface WorkspaceExitImpact {
  tabId: string;
  projectName: string;
  hasDrafts: boolean;
}
interface WorkspaceActionSelection {
  target: OnlineWorkspaceActionTarget;
  session: OnlineSession;
}
const exitWorkspace = ref<(WorkspaceActionSelection & { impact: WorkspaceExitImpact[] }) | null>(null);
const migrateWorkspace = ref<WorkspaceActionSelection | null>(null);
const workspaceActionError = ref<"online.workspaceActionChanged" | "online.workspaceExitImpactChanged" | null>(null);
const workspaceExitBusy = ref(false);
let workspaceActionOrigin: HTMLElement | null = null;

function isCurrentWorkspaceAction(selection: WorkspaceActionSelection, action: OnlineWorkspaceAction) {
  const active = action === "migrate" ? activeOnlineWorkspaceTarget.value : retainedOnlineWorkspaceTarget.value;
  const { baseUrl, workspaceId } = selection.target;
  return active?.baseUrl === baseUrl && active.ownerId===selection.target.ownerId && active.workspaceId === workspaceId && online.sessions[workspaceId] === selection.session;
}

function affectedWorkspaceTabs(ref: OnlineWorkspaceRef): WorkspaceExitImpact[] {
  return tabs.tabs.filter((tab) => sameWorkspaceRef(tab.workspaceRef, ref))
    .map((tab) => ({ tabId:tab.tabId, projectName:tabs.isProtected(tab) ? t("tabs.protected") : tab.projectName, hasDrafts:tabs.projectHasDrafts(tab.tabId) }));
}

function requestOnlineWorkspaceAction(action: OnlineWorkspaceAction, target: OnlineWorkspaceActionTarget) {
  const session = online.sessionFor(target);
  if (!session || !isCurrentWorkspaceAction({ target, session }, action) || workspaceExitBusy.value || online.migrating) return;
  workspaceActionOrigin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  workspaceActionError.value = null;
  if (action === "migrate") {
    migrateWorkspace.value = { target, session };
    online.migrateDialogOpen = true;
  } else {
    exitWorkspace.value = { target, session, impact: affectedWorkspaceTabs({ kind: "online", ...target, ownerId:session.ownerId, name: session.workspace.name }) };
  }
}

function restoreWorkspaceActionFocus() {
  const origin = workspaceActionOrigin;
  workspaceActionOrigin = null;
  void nextTick(() => {
    const focus = origin?.isConnected ? origin : document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]');
    focus?.focus({ preventScroll: true });
  });
}

function cancelWorkspaceExit() {
  exitWorkspace.value = null;
  restoreWorkspaceActionFocus();
}

async function confirmWorkspaceExit() {
  const pending = exitWorkspace.value;
  if (!pending || workspaceExitBusy.value) return;
  if (workspaceActionError.value === "online.workspaceActionChanged" || !isCurrentWorkspaceAction(pending, "exit")) {
    cancelWorkspaceExit();
    return;
  }
  const ref = { kind: "online", ...pending.target, ownerId:pending.session.ownerId, name: pending.session.workspace.name } as const;
  const impact = affectedWorkspaceTabs(ref);
  if (JSON.stringify(impact) !== JSON.stringify(pending.impact)) {
    pending.impact = impact;
    workspaceActionError.value = "online.workspaceExitImpactChanged";
    return;
  }
  workspaceExitBusy.value = true;
  exitWorkspace.value = null;
  try {
    if (await tabs.closeWorkspaceTabs(ref) === false) return;
    if (online.sessions[ref.workspaceId] === pending.session) await online.closeWorkspace(ref.workspaceId);
  } catch (error) {
    reportError(error);
  } finally {
    workspaceExitBusy.value = false;
    restoreWorkspaceActionFocus();
  }
}

watch([retainedOnlineWorkspaceTarget, activeOnlineWorkspaceTarget], () => {
  if (exitWorkspace.value && !isCurrentWorkspaceAction(exitWorkspace.value, "exit")) workspaceActionError.value = "online.workspaceActionChanged";
  if (migrateWorkspace.value && !isCurrentWorkspaceAction(migrateWorkspace.value, "migrate")) online.migrateDialogOpen = false;
}, { flush: "sync" });
watch(() => online.migrateDialogOpen, (open) => {
  if (!open && migrateWorkspace.value) {
    migrateWorkspace.value = null;
    restoreWorkspaceActionFocus();
  }
});

function canMigrateWorkspace() {
  return !!migrateWorkspace.value && isCurrentWorkspaceAction(migrateWorkspace.value, "migrate");
}
const railGate = computed(() => ({
  workspaceOpened: workspace.opened,
  onlineActive: onlineMode.value,
  onlineProjectAvailable: !!online.execution.project && onlineProjectContextAvailable.value && !online.execution.projectAccessLost,
  apiSelected: !!editor.apiId || !!editor.activeFreeSession,
}));
let relatedRunTarget: OnlineExecutionContext | null = null;
function openingRelatedRunTab() {
  const tab = activeOnlineProjectTab.value;
  return !!relatedRunTarget && !!tab
    && tab.projectId === relatedRunTarget.scope.projectId && tab.workspaceRef.workspaceId === relatedRunTarget.scope.workspaceId
    && JSON.stringify(online.executionContext(tab.projectId)) === JSON.stringify(relatedRunTarget);
}
watch(() => activeOnlineProjectTab.value?.tabId, (tab, previous) => {
  if (tab !== previous && openingRelatedRunTab()) view.value = "run";
  else relatedRunTarget = null;
}, { flush: "sync" });
// A tab switch can expose the destination's old pane before its run pane is selected.
watch([view,position], ([module,owner],[,previous]) => {
  if (owner === previous && module !== "run") relatedRunTarget = null;
}, { flush: "sync" });
watch(railGate, gate => {
  if (gate.onlineActive && online.execution.view && !online.execution.busy
    && JSON.stringify(online.execution.context) === JSON.stringify(onlineDirectoryContext.value)
    && isViewDisabled(view.value, gate) && !openingRelatedRunTab()) view.value = "api";
});
const subGate = computed(() => ({ onlineActive: onlineMode.value, apiSelected: !!editor.apiId || !!editor.activeFreeSession }));
const homeNavigation=createHomeNavigation();
const homeReturnServer=computed(()=>{
  const tab=tabs.contextTab;
  if(tab&&!isLocalProjectTab(tab)){
    const url=tab.workspaceRef.baseUrl;
    const preferred=online.sessionFor(tab.workspaceRef)?.baseUrl;
    if(preferred&&normalizeOnlineBaseUrl(preferred)===url)return preferred;
    return online.profiles.find(p=>normalizeOnlineBaseUrl(p.baseUrl)===url)?.baseUrl??url;
  }
  if(!tab&&!workspace.opened)return retainedOnlineWorkspaceTarget.value?.baseUrl;
  return undefined;
});
const homeOnlineKeys=computed(()=>{
  const target=activeOnlineWorkspaceTarget.value;
  return new Set(tabs.tabs.flatMap(tab=>!isLocalProjectTab(tab)&&target&&tab.workspaceRef.workspaceId===target.workspaceId&&
    (tab.workspaceRef.baseUrl===normalizeOnlineBaseUrl(target.baseUrl))&&tab.workspaceRef.ownerId===target.ownerId?[tab.projectId]:[]));
});
watch(()=>tabs.activeTab,tab=>{
  if(!tab)return;
  if(isLocalProjectTab(tab)){
    const p=tab.projectLocator;
    homeNavigation.update(JSON.stringify(["local",tab.workspaceRef.dir,p.workspaceId]),"open",projectSessionKey(tab.workspaceRef.dir,p));
  }else{
    const session=online.sessionFor(tab.workspaceRef);
    if(!session?.baseUrl||!session.ownerId||session.ownerId!==online.user?.id||normalizeOnlineBaseUrl(session.baseUrl)!==tab.workspaceRef.baseUrl)return;
    homeNavigation.update(JSON.stringify(["online",session.baseUrl,session.ownerId,tab.workspaceRef.workspaceId]),"open",tab.projectId);
  }
});
function homeTab(root:string,locator:ProjectLocator){
  return tabs.tabs.find(tab=>isLocalProjectTab(tab)&&tab.workspaceRef.dir===root&&sameProjectLocator(tab.projectLocator,locator));
}
function projectImpact(locator:ProjectLocator){
  const root=workspace.root,tab=homeTab(root,locator);
  const matches=(dir:string,project:ProjectLocator)=>dir===root && sameProjectLocator(locator,project);
  const workflow=workflowDesign.activeRun;
  const plans=stressSessions.get(projectSessionKey(root,locator));
  const sync=synchronization.localProjectState(root,locator);
  const running=!!(sync.running || plans?.running || (workflow&&matches(workflow.root,workflow.locator)) ||
    (run.running&&run.owner&&matches(run.owner.root,run.owner.project))||
    (run.caseRunning&&run.caseOwner&&matches(run.caseOwner.root,run.caseOwner.project))||
    testing.runningFor(root,locator)||
    (tab&&positions.get(tab.tabId)?.position.pendingLocalLaunch)||
    Object.values(requestTabs.tabs).some(request=>matches(request.root,request.project)&&debug.isRequestTabRunning(request.tabId)));
  const dirty=!!((tab&&tabs.projectHasDrafts(tab.tabId)) || testing.hasDraft(root,locator) ||
    workflowDesign.hasParkedDraft(root,locator)||plans?.hasDraft(root,locator)||hasEnvironmentDrafts(envs,root,locator));
  const names=tab?draftLabels.get(tab.tabId):undefined;
  const drafts=dirty?(names?.length?[...names]:[t("tabs.draft")]):[];
  const key=projectSessionKey(root,locator);
  if(mockDrafts.get(key)?.changed && !drafts.includes(t("mockPanel.title"))) drafts.push(t("mockPanel.title"));
  if(sync.dirty && !drafts.some(name=>name.startsWith(t('sync.title')))) drafts.push(t('sync.title'));
  const network=networkDrafts.get(key);
  if(network?.dirty && !drafts.includes(t("quality.tabs.network"))) drafts.push(t("quality.tabs.network"));
  return {running,saving:!!(sync.saving||network?.busy||mockSaves.has(key)||tab&&tabs.projectSaving(tab.tabId)),drafts};
}
async function afterProjectDeleted(root:string,locator:ProjectLocator){
  const tab=homeTab(root,locator);
  if(tab&&!tabs.projectHasDrafts(tab.tabId)&&!tabs.projectSaving(tab.tabId))await tabs.closeTab(tab.tabId);
}
const homeOpenLocalProjectKeys = computed(() => new Set(
  tabs.tabs.filter(isLocalProjectTab).map((tab) => projectSessionKey(tab.workspaceRef.dir, tab.projectLocator)),
));
// 主页在线项目卡片高亮（终审 Important 1 ②）：活跃签为在线签时的 projectId
const homeActiveOnlineProjectId = computed(() => {
  const tab = tabs.activeTab;
  return tab && !isLocalProjectTab(tab) && onlineProjectContextAvailable.value ? tab.projectId : null;
});
const onlineDirectoryContext = computed(() => !isHome.value && onlineMode.value ? online.executionContext(homeActiveOnlineProjectId.value) : null);
provide(boundFileSizeKey, (path: string) => {
  const store = online.execution;
  if (!path || !store.context || online.sessionLocked || store.projectAccessLost
    || JSON.stringify(store.context) !== JSON.stringify(onlineDirectoryContext.value)
    || !store.materialMetadata?.capabilities?.includes("material.read")) return;
  const file = store.materials.attachmentPaths[path];
  return file && store.materialMetadata.attachments.find(item => item.refId === file.refId
    && file.version === item.version && file.hash === item.hash)?.size;
});
const lockOnlineProject = computed(() => online.sessionLocked && !isHome.value && onlineMode.value &&
  activeOnlineProjectTab.value?.workspaceRef.baseUrl===online.activeBaseUrl);
const aiPolicyLink = computed(() => {
  const ctx=onlineDirectoryContext.value, actor=online.activeWorkspace;
  const role=online.projects.find(row=>row.id===ctx?.scope.projectId)?.myRole;
  const manages=(r?:string)=>r==="ADMIN" || r==="OWNER";
  const baseUrl=online.activeBaseUrl;
  if (!baseUrl || !ctx || !actor || !online.loggedIn || (!manages(role) && !manages(actor.myRole))) return;
  return async (source?:"workspace"|"project"|"both") => {
    if (onlineDirectoryContext.value!==ctx || online.activeBaseUrl!==baseUrl || online.user?.id!==ctx.ownerId) return;
    try {
      await apicc.onlineIdentity({action:"policy",baseUrl,userId:ctx.ownerId,workspaceId:ctx.scope.workspaceId,
        ...(manages(role) && !(source==="workspace" && manages(actor.myRole)) ? {projectId:ctx.scope.projectId} : {})});
    } catch { reportError(t("connectionExit.policyDenied")); }
  };
});
provide("projectSessionLocked", lockOnlineProject);
const stopSessionEvents = apicc.onOnlineExpired?.(event => online.expireSession(event));
onBeforeUnmount(() => stopSessionEvents?.());
watch(() => online.dialogOpen, (open) => {
  if (!open && lockOnlineProject.value) tabs.activateHome();
});
watch(lockOnlineProject, locked => { if (locked) online.dialogOpen = true; });
const onlineProjectAccessLost = computed(() => !!onlineDirectoryContext.value && online.execution.projectAccessLost);
const recheckingProject = ref(false);
async function recheckBlockedProject() {
  const tab = activeOnlineProjectTab.value;
  if (!tab || recheckingProject.value || online.sessionLocked ||
    online.activeWorkspaceId !== tab.workspaceRef.workspaceId || online.sessionFor(tab.workspaceRef) !== online.sessions[tab.workspaceRef.workspaceId]) return;
  recheckingProject.value = true;
  try {
    // A recovered role unblocks executionContext and the ordinary tab loader.
    // A project-only read denial can leave the same tab and role in place.
    const scope = online.execution.context;
    const visit = onlineActivation;
    const isCurrent = () => visit === onlineActivation && tab === activeOnlineProjectTab.value && !online.sessionLocked;
    if (await online.refreshTreeView(true, isCurrent) && isCurrent() && scope &&
      scope === online.execution.context && onlineProjectAccessLost.value && !onlineRecoveryIssue.value) {
      await online.execution.load();
    }
  } finally { recheckingProject.value = false; }
}
async function returnToProjectList() {
  const server = homeReturnServer.value ?? online.activeBaseUrl;
  tabs.activateHome();
  await nextTick();
  if (isHome.value && server) homeView.value?.selectServer(server);
}
function checkActiveOnlineProject() {
  if (!online.sessionLocked && onlineDirectoryContext.value) void online.execution.checkForUpdates().catch(reportError);
}
function checkForegroundUpdates() {
  checkActiveOnlineProject();
  if (isHome.value || !onlineMode.value) void workspace.observeDisk();
}
onMounted(() => {
  window.addEventListener("focus", checkForegroundUpdates);
  window.addEventListener("online", checkActiveOnlineProject);
});
onBeforeUnmount(() => {
  window.removeEventListener("focus", checkForegroundUpdates);
  window.removeEventListener("online", checkActiveOnlineProject);
});
watch(() => online.execution.appliedUpdate, () => online.refreshAppliedProjectTree());
watch(() => onlineMode.value && (onlineProjectAccessLost.value || !!onlineRecoveryIssue.value), blocked => {
  if (!blocked) return;
  ai.forgetTaskSettings();
  void ai.cancelAssistance();
});
watch(onlineProjectAccessLost, (lost, _, onCleanup) => {
  const context = onlineDirectoryContext.value;
  if (!lost || !context) return;
  online.parkUnavailableProject();
  // Leave the alert and unsaved buffers intact until the user actually leaves the tab.
  const { workspaceId, projectId } = context.scope;
  const session = online.sessions[workspaceId];
  if (!session) return;
  const stop = watch([() => tabs.activeTabId, () => online.activeWorkspaceId], () => {
    if (online.sessions[workspaceId] !== session) return;
    online.removeUnavailableProject(workspaceId, projectId);
    if (activeOnlineWorkspaceTarget.value?.workspaceId === workspaceId) void online.refreshTreeView(true);
  }, { once: true, flush: "sync" });
  onCleanup(stop);
});
const onlineDirectoryRoot = computed(() => {
  const context = onlineDirectoryContext.value;
  if (!context || onlineProjectAccessLost.value) return null;
  const root = online.appliedProjectTree(context) ?? onlineProjectTree(online.onlineTree, context.scope.projectId);
  if (!root) return null;
  const project = JSON.stringify(online.execution.context) === JSON.stringify(context) ? online.execution.project : null;
  return labelOnlineProjectTree(root, project);
});
function findOnlineDirectoryNode(node: OnlineTreeNodeDTO | null, match: (node: OnlineTreeNodeDTO) => boolean): OnlineTreeNodeDTO | undefined {
  if (!node) return;
  if (match(node)) return node;
  for (const child of node.children ?? []) {
    const found = findOnlineDirectoryNode(child, match);
    if (found) return found;
  }
}
function showOnlineDirectoryPath(path: string) {
  if (online.editorRemoved) { clearOnlineRequests(onlineDirectory.key.value); return; }
  const node = findOnlineDirectoryNode(onlineDirectoryRoot.value, item => item.id === path);
  if (!node) return;
  position.value.apiPath = node.kind === "api" ? node.id : "";
  if (node.kind === 'api') position.value.apiExplicitlyEmpty = false;
  onlineDirectory.updateTree({ selected: node.key });
  void nextTick(() => sideTree.value?.revealOnline(path));
}
const onlineDirectory = useOnlineDirectory(online, onlineDirectoryContext, onlineDirectoryRoot, showOnlineDirectoryPath);
watch(view, onlineDirectory.dismissReferences, { flush: "sync" });
function visitDirectoryReference(reference: typeof onlineDirectory.references.value[number]) {
  if (!onlineMode.value || !apiDirectory.value || !onlineDirectory.references.value.includes(reference)
    || onlineProjectAccessLost.value || online.sessionLocked || projectTransitionPending.value || navigation.busy.value) return;
  const { kind, name: title, id } = reference;
  void navigation.go(-1, kind === "workflow" ? { view: "wf", title, id }
    : { view: "test", pane: kind === "suite" ? "suites" : "stress", title, id });
}
function requireCopyDraft(expected: ApiAsset, current: ReturnType<DirectoryBridge["draft"]>) {
  if (current === null) throw Error("directory-incomplete");
  if (!current || !sameProjectSaveValue(current, expected)) throw Error("directory-target-changed");
}
function invalidCaseCopyDraft(store: typeof cases, key: string, generation: number) {
  const inputs = store.sessionDraftInputs(key);
  return !!inputs?.json.length || inputs?.overrides.some(([, draft]) => !!draft.error)
    || store.hasUnresolvedRestoreInput(key, generation);
}
const directoryTools = computed<DirectoryBridge | undefined>(() => {
  const context=onlineDirectoryContext.value;
  if (context) {
    const project=online.execution.confirmedProject();
    const key=onlineDirectory.key.value;
    if (!project || !onlineDirectoryRoot.value || !online.execution.view || !key) return;
    const copyDraft: DirectoryBridge["draft"] = node => {
      if (node.source !== "online" || node.kind !== "api" || key !== onlineDirectory.key.value
        || !node.id.startsWith(context.scope.projectId + "/")) return;
      const source = locateOnlineApi(project, node.id.slice(context.scope.projectId.length + 1));
      if (!source) return;
      const draft = online.directoryCopyDraft(node.id);
      const adapter = onlineProjectAdapter;
      const sessionKey = apiSessionKey(adapter.editorRoot(), { ...context.scope, projectId: project.id, ...source.target });
      const session = adapter.editor.sessions[sessionKey];
      if (!session || draft === null) return draft;
      if (invalidCaseCopyDraft(adapter.cases, sessionKey, session.generation)) return null;
      // Only the case editor owns these changes. Preserve cases independently saved since it opened.
      const baseline = JSON.parse(session.snapshot) as ApiAsset;
      if (sameProjectSaveValue(baseline.cases, session.api.cases)) return draft;
      const asset = draft ?? source.asset;
      return { ...asset, ...rebaseDraftFields({ cases:baseline.cases }, { cases:session.api.cases }, { cases:asset.cases }) };
    };
    const moveBlockers: NonNullable<DirectoryBridge["moveBlockers"]> = (type, ids, parents, target) => {
      const scope = { ...context.scope, ownerId: context.ownerId, baseUrl: online.activeBaseUrl ?? undefined };
      const buffers = online.sessions[scope.workspaceId]?.buffers ?? {};
      const rows = directoryEntries(onlineDirectoryRoot.value, project.id);
      const selected = rows.filter(row => row.type === type && ids.some((id, index) =>
        id === row.id && (!parents || parents[index] === row.parent)));
      const within = (path: string, ancestor: string) => path === ancestor || path.startsWith(ancestor + "/");
      const inSelection = (path: string) => selected.some(row => within(path, row.path));
      const affected = rows.filter(row => row.type === "api" && inSelection(row.path));
      const names = new Set<string>();
      for (const row of affected) {
        const buffer = buffers[row.node.id];
        const running = online.execution.submissions.some(record => {
          const where = record.target.debugRequestLocator ?? record.target.debugCaseLocator;
          return (record.pending || !!record.job && record.job.state !== "ended") && where?.apiId === row.id
            && [where.collectionId, ...where.folderIds].join("/") === row.parent;
        });
        if (running || online.execution.hasUnresolvedAssetWrite(scope, row.node.id)
          || buffer && (buffer.loading || hasOnlineEditorDrafts(buffer))) names.add(row.title);
      }
      // The Test editor is independent of the saved request buffer, including on inactive tabs.
      const adapter = onlineProjectAdapter;
      for (const [sessionKey, session] of Object.entries(adapter.editor.sessions)) {
        if (session.root !== adapter.editorRoot()) continue;
        const { collectionId, folderIds, apiId } = session.locator;
        if (inSelection([collectionId, ...folderIds, apiId].join("/")) && (hasLocalEditorDrafts(session)
          || adapter.cases.diskDraftUnits(sessionKey, session.generation).length || adapter.cases.savingKeys.includes(sessionKey)))
          names.add(session.api.contract.metadata.name);
      }
      for (const draft of onlineDirectory.draftsForScope.value) {
        const destination = draft.target;
        if (draft.dirty && (affected.some(row => row.id === draft.copySourceId) || type === "folder"
          && destination?.kind === "container" && inSelection([destination.collectionId, ...destination.folderIds].join("/"))))
          names.add(draft.name || t("nav.request"));
      }
      const tab = activeOnlineProjectTab.value;
      for (const settings of containerTabs.list(tab ? positions.get(tab.tabId)?.owner : undefined)) {
        if ((settings.saving || settingsDirty(settings)) && (!selected.length || inSelection(settings.path)
          || selected.some(row => within(row.parent, settings.path)) || target && within(target, settings.path))) names.add(settings.label);
      }
      // A move rewrites explicit suite entries and case targets in load plans.
      const test = adapter.testing;
      const suites = [...test.otherDrafts().map(row => row.asset), ...(test.dirty && test.suite ? [test.suite] : [])];
      for (const suite of suites) {
        if ("selection" in suite && suite.selection.kind === "explicit" && suite.selection.entries.some(entry =>
          entry.kind === "case" && inSelection([entry.collectionId, ...entry.folderIds, entry.apiId].join("/")))) names.add(suite.name);
      }
      const activePlan = onlineAssetsView.value?.stressDraft;
      const plans = [...planEdits(position.value).values()].filter(edit => !edit.autoFill);
      for (const edit of [...plans, activePlan]) {
        if (edit?.plan && [edit.plan, ...(edit.plan.scenarios ?? [])].some(({ target }) => target.kind === "case"
          && affected.some(row => row.id === target.apiId && row.parent.split("/")[0] === target.collectionId))) names.add(edit.name || t("nav.stress"));
      }
      if (online.execution.dirty || online.execution.directoryDraftConflict || onlineDirectory.tabHasUnresolvedWrite(scope)
        || onlineDirectory.structurePending.value) names.add(project.name);
      return [...names];
    };
    return {
      id:project.id, scope:key, revision:online.execution.view.assets.version, moveBlockers,
      projects:online.projects.flatMap(row=>{
        const other=online.executionContext(row.id);
        return other && row.id!==context.scope.projectId && online.canWriteDirectory(other)
          ? [{id:row.id,label:row.name+" · "+row.id}] : [];
      }),
      async inspect(id){
        if(!id)return {project,revision:this.revision};
        const destination=online.executionContext(id);
        if(!destination||!online.canWriteDirectory(destination)||key!==onlineDirectory.key.value)throw Error("directory-target-changed");
        const view=DirectoryViewSchema.parse(await apicc.onlineExecution({operation:"assets",context:destination}));
        if(!view.project||view.problems.length)throw Error("directory-dependency");
        return {project:view.project,revision:view.assets.version};
      },
      async seed(entry,name,draft,withCases,path){
        const parent=directoryEntries(onlineDirectoryRoot.value,project.id).find(e=>e.path===path)?.node;
        if (draft) requireCopyDraft(draft, copyDraft(entry.node));
        const asset=draft??locateContainer(project,entry.parent).apis.find(a=>a.contract.id===entry.id);
        if(!asset||asset.contract.id!==entry.id||parent?.source!=="online"||!onlineDirectory.writable.value||key!==onlineDirectory.key.value) throw Error("directory-target-changed");
        const copy=duplicateAsset(asset,true);
        copy.contract.metadata.name=name;
        startOnlineDirectoryAction("api",parent,copy,entry.id,withCases,!!draft);
      },
      draft: copyDraft,
      async apply(change,revision,target,view) {
        if (!onlineDirectory.writable.value || key!==onlineDirectory.key.value || revision!==online.execution.view?.assets.version
          || onlineDirectory.structurePending.value || online.execution.directoryDraftConflict) throw Error("directory-target-changed");
        if (change.kind === "move") {
          await checkMoveSources(change.parents ?? [change.parent], async () =>
            SyncSourceSchema.array().parse(await apicc.synchronization({
              scope: JSON.parse(JSON.stringify({ kind: "online", context })), operation: "sources",
            })), () => {
              if (!onlineDirectory.writable.value || key !== onlineDirectory.key.value || revision !== online.execution.view?.assets.version
                || onlineDirectory.structurePending.value || online.execution.directoryDraftConflict) throw Error("directory-target-changed");
              if (moveBlockers(change.type, change.ids, change.parents ?? change.ids.map(() => change.parent), change.target).length) {
                throw Error("directory-draft");
              }
            });
        }
        const checkCopySource = () => {
          if (change.kind !== "copy" || !change.draft) return;
          const entry = directoryEntries(onlineDirectoryRoot.value, project.id)
            .find(row => row.type === "api" && row.id === change.ids[0] && row.parent === change.parent);
          requireCopyDraft(change.draft, entry && copyDraft(entry.node));
        };
        checkCopySource();
        if(target) {
          const destination=online.executionContext(target);
          if(change.kind!=="copy"||!view||!destination||!online.canWriteDirectory(destination)||target===context.scope.projectId)throw Error("directory-target-changed");
          const source=DirectoryViewSchema.parse(await apicc.onlineExecution({operation:"assets",context}));
          if (!source.project || source.problems.length || key!==onlineDirectory.key.value ||
              revision!==online.execution.view?.assets.version || !online.canWriteDirectory(destination)) {
            throw Error("directory-target-changed");
          }
          const latest=requireCopySource(project.id,revision,{project:source.project,revision:source.assets.version});
          checkCopySource();
          const candidate=JSON.parse(JSON.stringify(view.project));
          const result=applyDirectoryChange(candidate,JSON.parse(JSON.stringify(change)),latest);
          DirectoryViewSchema.parse(await apicc.onlineExecution({operation:"saveProject",context:destination,project:candidate,expectedVersion:view.revision,directoryOnly:true}));
          return result;
        }
        const candidate=JSON.parse(JSON.stringify(project));
        const result=applyDirectoryChange(candidate,JSON.parse(JSON.stringify(change)));
        await online.execution.saveProject(candidate,"directory");
        if (key===onlineDirectory.key.value) {
          if (change.kind === "move") {
            const receipt = online.execution.confirmedProject();
            if (!receipt || receipt.id !== project.id || online.execution.view?.assets.version === revision
              || online.execution.view?.problems.length) throw Error("version_conflict");
            const destination = locateContainer(receipt, change.target);
            for (const [index, id] of change.ids.entries()) {
              const source = locateContainer(receipt, change.parents?.[index] ?? change.parent);
              const includes = (folder: typeof destination) => change.type === "api"
                ? folder.apis.some(api => api.contract.id === id) : folder.folders.some(child => child.id === id);
              if (includes(source) || !includes(destination)) throw Error("version_conflict");
            }
          }
          online.refreshAppliedProjectTree(change.kind === "move" ? change : undefined);
          const rows = directoryEntries(onlineDirectoryRoot.value, project.id);
          if (change.kind === "move") {
            const prefix = context.scope.projectId + "/";
            const paths = new Set(rows.filter(row => row.type === "api").map(row => row.node.id));
            navigation.active.value.relocateApis(path => {
              if (!path.startsWith(prefix)) return;
              const moved = movedApiPath(path.slice(prefix.length), change);
              return moved && paths.has(prefix + moved) ? prefix + moved : undefined;
            });
          }
          const active = change.kind === "move" ? rows.find(row => row.type === "api" && row.node.id === online.editorPath) : undefined;
          const entry = directoryFocus(rows, change.type, result, active?.id);
          if (entry && change.kind!=="order") {
            showOnlineDirectoryPath(entry.node.id);
            if (entry.type==="api") await onSelect(entry.node);
          }
        }
        return result;
      },
    };
  }
  const locator=activeProjectLocator.value;
  if (!locator || onlineMode.value || !workspace.tree || !workspace.findProject(locator)) return;
  const root=workspace.root,scope=localProjectToolsKey.value;
  const copyDraft: DirectoryBridge["draft"] = node => {
    if (node.source !== "local" || node.kind !== "api") return;
    const key=apiSessionKey(root,node.locator);
    const session=editor.sessions[key];
    if (!session) return;
    const inputs = design.sessionDraftInputs(key);
    if (Object.values(inputs?.controls ?? {}).some(draft => !!draft.error)
      || invalidCaseCopyDraft(cases, key, session.generation) || debug.hasUnresolvedRestoreInput(key,session.generation)) return null;
    // The design editor owns document text until save, including on an inactive request tab.
    const draft = inputs?.document ? { ...session.api, documentation: inputs.document.content } : session.api;
    return JSON.stringify(draft) !== session.snapshot ? draft : undefined;
  };
  const projects=workspace.tree.children.flatMap(group=>group.kind==="group" ? group.children.flatMap(item=>
    item.kind==="project" && !sameProjectLocator(item.locator,locator) ? [{
      id:projectSessionKey(root,item.locator),label:group.label+" / "+item.label,locator:item.locator,
      locations:directoryEntries(item,item.id).filter(row=>row.type!=="api").map(row=>({value:row.path,label:row.title})),
    }]:[]) : []);
  const moveBlockers = (type: string, ids: string[]) => {
    const names = new Set<string>();
    const affected = (api: ApiLocator) => type === "api" ? ids.includes(api.apiId)
      : type === "collection" ? ids.includes(api.collectionId)
      : type === "folder" && api.folderIds.some(id=>ids.includes(id));
    for (const tab of Object.values(requestTabs.tabs)) {
      if (tab.root !== root || !sameProjectLocator(tab.project,locator) || tab.source.kind !== "asset") continue;
      if (affected(tab.source.locator) && (requestHasDrafts(tab.tabId) || debug.isRequestTabRunning(tab.tabId)))
        names.add(requestCloseItem(tab).name);
    }
    for (const session of Object.values(editor.sessions)) {
      if (session.root !== root || !sameProjectLocator(session.locator,locator) || !affected(session.locator)) continue;
      const key = apiSessionKey(root,session.locator);
      if (hasLocalEditorDrafts(session) || design.hasControlDrafts(session) || design.hasDocumentDraft(key)
        || cases.diskDraftUnits(key,session.generation).length || cases.savingKeys.includes(key))
        names.add(session.api.contract.metadata.name);
    }
    // Changes to container settings can change inheritance for every descendant.
    if (containerTabs.saving(scope) || containerTabs.dirty(scope)) names.add(t("nav.request"));
    return [...names];
  };
  return {
    id:locator.projectId, scope, revision:workspace.revision, moveBlockers, projects:distinguishDestinations(projects,item=>item.id),
    async reconcileDeletion() {
      if (root===workspace.root) await loadLocalWorkspaceFromDisk(undefined,true);
    },
    async inspect(id) {
      const where=id?projects.find(p=>p.id===id)?.locator:locator;
      if(!where)throw Error("directory-target-changed");
      return apicc.directoryInspect({root,locator:JSON.parse(JSON.stringify(where))});
    },
    async seed(entry,name,draft,withCases,path){
      const parent=directoryEntries(workspace.findProject(locator),locator.projectId).find(e=>e.path===path)?.node;
      if(entry.node.source!=="local"||entry.node.kind!=="api"||parent?.source!=="local"||(parent.kind!=="collection"&&parent.kind!=="folder"))throw Error("directory-target-changed");
      if (draft) requireCopyDraft(draft, copyDraft(entry.node));
      const asset=draft??(await apicc.apiGet(JSON.parse(JSON.stringify(entry.node.locator)))).api;
      if(asset.contract.id!==entry.id||localProjectToolsKey.value!==scope||workspace.readOnly||this.revision!==workspace.revision)throw Error("directory-target-changed");
      const copy=duplicateAsset(asset,true);
      copy.contract.metadata.name=name;
      openFreeRequestTab(JSON.parse(JSON.stringify(parent.locator)),copy,entry.id,withCases,!!draft);
    },
    draft: copyDraft,
    async apply(change,revision,project) {
      if (scope!==localProjectToolsKey.value || root!==workspace.root || workspace.readOnly || revision!==workspace.revision) throw Error("directory-target-changed");
      const destination=project?projects.find(item=>item.id===project)?.locator:locator;
      if(!destination)throw Error("directory-target-changed");
      if (change.kind==="move" && moveBlockers(change.type,change.ids).length) throw Error("directory-draft");
      if (change.kind==="copy" && change.draft) {
        const entry = directoryEntries(workspace.findProject(locator),locator.projectId)
          .find(e=>e.type==="api"&&e.id===change.ids[0]&&e.parent===change.parent);
        requireCopyDraft(change.draft, entry && copyDraft(entry.node));
      }
      const result=await apicc.directoryApply(JSON.parse(JSON.stringify({
        locator:destination,root,revision,change,...(project?{source:locator}:{}),
      })));
      if(workspace.root!==root)return result;
      await refreshLocalProject();
      if(change.kind==="move"&&root===workspace.root) {
        const rows=directoryEntries(workspace.findProject(locator),locator.projectId);
        for(const tab of Object.values(requestTabs.tabs)){
          if(tab.root!==root||tab.source.kind!=="asset"||!sameProjectLocator(tab.project,locator))continue;
          const old=tab.source.locator;
          const found=rows.find(e=>e.type==="api"&&e.id===old.apiId)?.node;
          if(found?.source!=="local"||found.kind!=="api"||apiSessionKey(root,old)===apiSessionKey(root,found.locator))continue;
          const oldKey=apiSessionKey(root,old);
          const session=editor.sessions[oldKey];
          const next=JSON.parse(JSON.stringify(found.locator));
          if (!debug.relocateRequestTab(tab, next)) continue;
          if(session){
            const nextKey=apiSessionKey(root,next);
            session.locator=next;
            editor.sessions[nextKey]=session;
            delete editor.sessions[oldKey];
            if(editor.activeKey===oldKey)editor.activeKey=nextKey;
          }
        }
      }
      if (!project && scope===localProjectToolsKey.value && change.kind!=="order") {
        const tab = activeRequestTab.value;
        const activeId = change.kind === "move" && tab?.source.kind === "asset" ? tab.source.locator.apiId : undefined;
        const entry = directoryFocus(directoryEntries(workspace.findProject(locator), locator.projectId), change.type, result, activeId);
        if (entry?.node.source === "local" && (entry.node.kind === "api" || entry.node.kind === "folder")) {
          selectDirectoryNode(entry.node);
          if (entry.node.kind === "api") await onSelect(entry.node);
          if (scope === localProjectToolsKey.value) sideTree.value?.reveal(entry.node.locator);
        }
      }
      return result;
    },
  };
});
provide("copyDirectory",directoryTools);
const onlineDirectoryTargets = computed(() => onlineSaveTargets(online.execution.confirmedProject(), t("projectDirectory.defaultCollectionName"),
  name => t("projectDirectory.defaultTarget", { name })));
const onlineSavedApiPath = computed(() => onlineApiTitlePath(onlineDirectoryRoot.value, online.editorPath));
async function activateOnlineRequest(path: string) {
  position.value.containerPath = "";
  const scope = onlineDirectory.key.value;
  onlineDirectory.hideDraft();
  await online.selectNode('api', path);
  if (scope === onlineDirectory.key.value && online.editorPath === path) showOnlineDirectoryPath(path);
}
function clearOnlineRequests(scope: string) {
  if (scope !== onlineDirectory.key.value) return;
  position.value.apiPath = '';
  position.value.apiExplicitlyEmpty = true;
  onlineDirectory.updateTree({ selected: '' });
}
function closeOnlineRequestDraft(id: string, scope: string) {
  onlineDirectory.closeDraft(id, scope);
  if (scope === onlineDirectory.key.value && !onlineDirectory.draftsForScope.value.length && !online.editorPath) clearOnlineRequests(scope);
}
let onlineDirectoryOrigin: HTMLElement | null = null;
let onlineDirectoryOriginScope = '';
function startOnlineDirectoryAction(action: string, node: OnlineTreeNodeDTO, copy?:ApiAsset,copySourceId?:string,includeCopiedCases=false,copyFromDraft=false) {
  const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const previous = onlineDirectory.draft.value;
  onlineDirectory.start(action, node,copy,copySourceId,includeCopiedCases,copyFromDraft);
  if (!onlineDirectory.dialog.value && (!onlineDirectory.draft.value || onlineDirectory.draft.value === previous)) return;
  onlineDirectoryOrigin = origin;
  onlineDirectoryOriginScope = onlineDirectory.key.value;
  if (action === 'api') {
    position.value.containerPath = "";
    if (directoryOverlay.value) directoryOpen.value = false;
    void nextTick(() => {
      if (onlineDirectoryOriginScope !== onlineDirectory.key.value) return;
      document.querySelector<HTMLElement>('[data-testid="online-draft"] [data-testid="online-editor-name"]')?.focus({ preventScroll: true });
    });
  }
}
function rememberOnlineHistory(id:string) {
  const origin=currentPlace.value;
  if (onlineMode.value && origin?.view==="api" && origin.id)
    travel.value.observe({...origin,title:t("debugLoop.historyTitle"),debugReading:{id,exchange:0,scroll:0}});
}
function restoreOnlineDraft(source: RequestSource) {
  const root = onlineDirectoryRoot.value, before = onlineDirectory.draft.value;
  if (!root || !onlineDirectory.writable.value) return;
  startOnlineDirectoryAction("api", root);
  const tab = onlineDirectory.draft.value;
  if (!tab || tab === before) return;
  Object.assign(tab, JSON.parse(JSON.stringify(source)));
}
function restoreOnlineDirectoryFocus() {
  const origin = onlineDirectoryOrigin;
  const scope = onlineDirectoryOriginScope;
  onlineDirectoryOrigin = null;
  onlineDirectoryOriginScope = '';
  void nextTick(() => {
    if (scope !== onlineDirectory.key.value) return;
    const target = directoryVisible.value && origin?.isConnected ? origin
      : document.querySelector<HTMLElement>('[data-testid="rail-directory"], [data-testid="directory-create"]');
    target?.focus({ preventScroll: true });
  });
}
function cancelOnlineDirectoryDialog() {
  onlineDirectory.dialog.value = undefined;
  restoreOnlineDirectoryFocus();
}
function confirmOnlineDirectoryDialog(name: string | null) {
  void onlineDirectory.confirmName(name);
  if (!onlineDirectory.dialog.value) restoreOnlineDirectoryFocus();
}
const onlineRequestTabs = ref<InstanceType<typeof OnlineRequestTabs>>();
function cancelOnlineDirectoryDraft() {
  onlineRequestTabs.value?.requestActiveDraftClose(restoreOnlineDirectoryFocus);
}
let onlineActivation = 0;
let activeOnlineLoad: Promise<void> = Promise.resolve();
const onlineRequestActivating = ref(false);
watch(() => JSON.stringify([isHome.value, onlineMode.value, homeActiveOnlineProjectId.value, online.activeBaseUrl, online.user?.id,
  tabs.activeTabId, online.activeWorkspaceId, onlineDirectoryContext.value?.scope.projectId, onlineDirectoryContext.value?.scope.groupId]), async () => {
  const activation = ++onlineActivation;
  const context = online.executionContext(homeActiveOnlineProjectId.value);
  online.execution.activate(context);
  online.execution.setVisible(!isHome.value && onlineMode.value && context !== null);
  onlineRequestActivating.value = !!context && online.execution.visible;
  if (context && online.execution.visible) {
    try {
      // Restore only this project's retained visual pointer; activation remains inert until validated.
      const retainedPath = position.value.apiPath;
      const retained = retainedPath && online.sessions[context.scope.workspaceId]?.buffers[retainedPath];
      if (retained && retained.path === retainedPath && retained.kind === 'api'
          && findOnlineDirectoryNode(onlineDirectoryRoot.value, node => node.kind === 'api' && node.id === retainedPath)) {
        void online.selectNode('api', retainedPath);
      }
      activeOnlineLoad = online.execution.load();
      await activeOnlineLoad;
      if (activation !== onlineActivation || JSON.stringify(onlineDirectoryContext.value) !== JSON.stringify(context)) return;
      const selected = findOnlineDirectoryNode(onlineDirectoryRoot.value, node => node.key === onlineDirectory.tree.value.selected);
      const path = position.value.apiPath || (selected?.kind === "api" ? selected.id : "")
        || (!selected && !position.value.apiExplicitlyEmpty && !onlineDirectory.showingDraft.value ? findOnlineDirectoryNode(onlineDirectoryRoot.value, node => node.kind === 'api')?.id ?? '' : '');
      const visible = path && findOnlineDirectoryNode(onlineDirectoryRoot.value, node => node.kind === "api" && node.id === path);
      const latest = online.execution.latestView;
      if (latest?.project) onlineProjectAdapter.validatePosition(latest.project);
      const available = !!visible && (!latest?.project || !!locateOnlineApi(latest.project, path.slice(context.scope.projectId.length + 1)));
      if (available && !online.execution.projectAccessLost) {
        const buffer = online.sessions[context.scope.workspaceId]?.buffers[path];
        const dirty = !!buffer && hasOnlineEditorDrafts(buffer);
        await online.selectNode("api", path, { force: !dirty });
        if (activation === onlineActivation && online.editorPath === path) showOnlineDirectoryPath(path);
      } else {
        if (online.editorPath) await online.selectNode("project", context.scope.projectId);
        if (!selected || selected.kind === "api" && !available) onlineDirectory.updateTree({ selected: "" });
        if (path && !available) { position.value.apiPath = ""; reportError(t("workbenchPosition.unavailable")); }
      }
    } finally {
      if (activation === onlineActivation) onlineRequestActivating.value = false;
    }
  }
}, { immediate: true });
const onlinePublishProjects = computed(() => workspace.workspace?.groups.flatMap(group => group.projects.map(project => ({ label: `${group.name} / ${project.name}`, project }))) ?? []);

// 激活失败文案（离线标记等）上屏到既有错误通道（tabs store 契约：error 组件上屏）
watch(
  () => tabs.error,
  (message) => {
    if (message) reportError(new Error(message));
  },
  // 重试会在同一 tick 清空再写回同一个原因；同步观察保留这次新失败，
  // 使用户关闭提示后再次点击离线签仍能看到错误。
  { flush: "sync" },
);

// —— 树面板头（M8）：模块标题 + 前端搜索（SideTree 按 label 过滤）——
// 模块侧栏记忆（M11）：接口树过滤、测试页签/选中接口——重启保留
const moduleMemory = useModuleMemoryStore();
function selectDirectoryNode(node: LocalTreeNodeDTO) {
  tree.select(node);
  moduleMemory.rememberDirectorySelection(workspace.root, node);
}
const treeFilter = computed({
  get: () => onlineDirectoryContext.value ? onlineDirectory.tree.value.filter : moduleMemory.apiTree.filter,
  set: (v: string) => {
    if (onlineDirectoryContext.value) { onlineDirectory.updateTree({ filter: v }); return; }
    moduleMemory.apiTree.filter = v;
    moduleMemory.touch();
  },
});
// 导入向导（M10 归接口模块）：显隐状态

watch(() => envs.envs, (environments) => {
  const root = envs.root;
  const locator = envs.projectLocator;
  if (!root || root !== workspace.root || !locator || workspace.hasPendingOpen()) return;
  editor.refreshProjectEnvironments(root, locator,
    environments.map(({ id, name, locator: environmentLocator }) => ({ id, name, locator: environmentLocator })));
  const project = workspace.findProject(locator);
  const known = new Map(project?.envs.map(({ id, name }) => [id, name]));
  if (project && (known.size !== environments.length || environments.some(({ id, name }) => known.get(id) !== name))) {
    void workspace.refresh().catch((error) => { if (workspace.root === root) reportError(error); });
  }
});

// —— 最小错误反馈通道（宽审查 I1）——
// SideTree/TopBar/各面板链路的 Promise 拒绝统一转报到这里，集中展示、可手动关闭，
// 不再作为未处理的 rejection 被静默吞没。
// antd 4 落地：错误展示条为 a-alert type="error"；关闭钮（a-alert closeText slot）
// 保留 data-testid="app-error-close"，点击冒泡到 a-alert 关闭处理器 → @close →
// 走原 reportError 通道反向清空（errorMessage 置空后 v-if 卸载整条 alert）。
const errorMessage = ref("");
const diskError = ref<LocalWorkspaceFailure | null>(null);
const diskNotice = ref("");
const diskRefreshEpoch = ref(0);
const diskUpdatePreview = shallowRef<WorkspaceObservationResult | null>(null);
const diskUpdatePreviewStale = ref(false);
const diskUpdateApplying = ref(false);
const diskUpdateApplyIssue = ref<LocalWorkspaceFailureReason | null>(null);
const showLocalDiskUpdates = computed(() => workspace.opened && (isHome.value || !onlineMode.value));
watch([() => workspace.root, () => workspace.workspace?.id, showLocalDiskUpdates], () => {
  diskUpdatePreview.value = null;
  diskUpdatePreviewStale.value = false;
});
watch(() => workspace.diskObservationIssue, (issue) => {
  if (issue === "directory-changed" || issue === "directory-unavailable" || issue === "workspace-replaced") diskUpdatePreview.value = null;
});

function openDiskUpdatePreview() {
  diskUpdateApplyIssue.value = null;
  diskUpdatePreviewStale.value = false;
  diskUpdatePreview.value = workspace.diskObservation;
}

async function applyDiskUpdatePreview() {
  const pending = diskUpdatePreview.value;
  if (!pending || diskUpdateApplying.value || pending.root !== workspace.root || pending.workspaceId !== workspace.workspace?.id) return;
  diskUpdateApplyIssue.value = null;
  diskUpdateApplying.value = true;
  try {
    await loadLocalWorkspaceFromDisk(pending.revision);
  } catch (error) {
    if (pending !== diskUpdatePreview.value) return;
    if (error instanceof LocalWorkspaceError && error.failure.reason === "revision-conflict") {
      const observation = await workspace.observeDisk();
      if (pending !== diskUpdatePreview.value) return;
      if (observation) {
        dismissError();
        diskUpdatePreview.value = observation;
        diskUpdatePreviewStale.value = true;
        return;
      }
    }
    diskUpdateApplyIssue.value = error instanceof LocalWorkspaceError ? error.failure.reason : "failed";
  } finally {
    diskUpdateApplying.value = false;
  }
}
const resolvingDiskConflict = ref<DiskDraftConflict | null>(null);
let diskConflictTrigger: HTMLElement | null = null;
const presentedError = computed(() => {
  if (diskError.value) return t(`diskRefresh.error.${diskError.value.reason}`);
  const known = LocalWorkspaceFailureSchema.shape.reason.safeParse(errorMessage.value);
  if (known.success) return t(`diskRefresh.error.${known.data}`);
  if (errorMessage.value === "design-invalid-json") return t("design.fixInvalidJson");
  if (errorMessage.value === WORKFLOW_STOP_DECLINED) return launchLabel("stopDeclined");
  if (errorMessage.value === "disk-draft-blocked") return t("diskRefresh.blocked");
  if (errorMessage.value === "online-workspace-session-missing") return t("online.sessionErrors.online-workspace-session-missing");
  const removal = removalErrorMessage(errorMessage.value, t);
  if (removal) return removal;
  const onlineError = onlineSessionErrorKey(errorMessage.value);
  return onlineError ? t(onlineError) : errorMessage.value;
});

function reportError(e: unknown) {
  if (e instanceof LocalWorkspaceError && e.failure.root && e.failure.root !== workspace.root
    && !["directory-unavailable", "directory-changed", "workspace-unreadable", "workspace-config-conflict", "project-missing"].includes(e.failure.reason)) return;
  diskError.value = e instanceof LocalWorkspaceError ? e.failure : null;
  errorMessage.value = e instanceof Error ? e.message : String(e);
}

function dismissError() {
  errorMessage.value = "";
  diskError.value = null;
}

async function refreshLocalWorkspaceFromDisk(): Promise<void> {
  const root = workspace.root;
  try { await loadLocalWorkspaceFromDisk(); }
  catch (error) { if (workspace.root === root) reportError(error); }
}

async function loadLocalWorkspaceFromDisk(observedRevision?: string, committed = false): Promise<void> {
  const root = workspace.root;
  if (workspace.hasPendingDiskRefresh()) return;
  diskNotice.value = "";
  if (diskSubmission.writing) throw localWorkspaceError("busy", "A workspace write is in progress.", root);
  const result = await workspace.refreshFromDisk(async (receipt, isCurrent) => {
    reconcileEnvironmentDrafts(envs, receipt);
    workflowDesign.reconcileDiskRefresh(receipt);
    const workflowProject = wfList.root === root ? wfList.projectLocator : null;
    const currentEnvironmentProject = envs.requestedProject(root);
    await Promise.all([
      workflowProject && findProjectNode(receipt.tree, workflowProject) ? wfList.load(root, workflowProject) : undefined,
      editor.reconcileDiskRefresh(receipt, isCurrent, (entry, key) => ({
        request: design.hasControlDrafts(entry, "contract.request"),
        asset: design.hasDocumentDraft(key) || design.hasControlDrafts(entry),
        cases: cases.diskDraftUnits(key, entry.generation),
      })).then(() => { if (isCurrent()) design.reconcileDiskDrafts(root); }),
      testing.reconcileDiskRefresh(receipt, isCurrent),
      currentEnvironmentProject && findProjectNode(receipt.tree, currentEnvironmentProject) ? envs.load(currentEnvironmentProject) : undefined,
    ]);
    if (!isCurrent()) return;
    const removedRequests = Object.values(requestTabs.tabs).filter((tab) =>
      tab.source.kind === "asset" && tab.root === root
      && !diskApi(diskProject(receipt.workspace, tab.project), tab.source.locator)
      && !requestHasDrafts(tab.tabId) && !debug.isRequestTabRunning(tab.tabId)
      && (committed || (!debug.requestTabs[tab.tabId]?.result
        && !Object.values(debug.caseRuns).some((run) => run.tabId === tab.tabId && (run.result || run.error)))));
    if (removedRequests.length) {
      const previousActive = requestTabs.activeId;
      await requestTabs.closeMany(removedRequests.map((tab) => tab.tabId), true);
      if (!isHome.value && !onlineMode.value && previousActive !== requestTabs.activeId && requestTabs.activeId) {
        await activateRequestTab(requestTabs.activeId, true, isCurrent);
      }
    }
    const active = tabs.activeTab;
    for (const tab of tabs.tabs) {
      if ("projectLocator" in tab && tab.workspaceRef.dir === root && !findProjectNode(receipt.tree, tab.projectLocator)) {
        tabs.markOffline(tab.tabId, "project-missing");
        if (active?.tabId === tab.tabId && !tabs.projectHasDrafts(tab.tabId)) tabs.activateHome();
      }
    }
    if (tree.selected && !findLocalNodeByKey(tree.selected.key)) {
      const context = selectedProjectContext.value;
      const fallback = context?.root === root ? findProjectNode(receipt.tree, context.locator) : null;
      if (fallback) tree.select(fallback); else tree.selected = null;
    }
  }, observedRevision);
  if (!result || workspace.root !== root) return;
  dismissError();
  diskNotice.value = committed ? "" : root;
  diskRefreshEpoch.value++;
  diskUpdatePreview.value = null;
}

function requestDiskConflictResolution(conflict: DiskDraftConflict, event: Event) {
  resolvingDiskConflict.value = conflict;
  diskConflictTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
}

function finishDiskConflictResolution(accepted: boolean) {
  const conflict = resolvingDiskConflict.value;
  const origin = diskConflictTrigger;
  resolvingDiskConflict.value = null;
  diskConflictTrigger = null;
  if (accepted) {
    const reviewed = reviewingMissingEnvironmentProject.value;
    conflict?.restore?.();
    if (reviewed && !reviewingMissingEnvironmentProject.value) tabs.activateHome();
  }
  void nextTick(() => {
    const fallback = document.querySelector<HTMLElement>('[data-testid="env-tab-globals-vars"][aria-current="page"]')
      ?? document.querySelector<HTMLElement>('[data-testid="save-btn"]:not(:disabled), [data-testid="wf-save"]:not(:disabled), [data-testid="dataset-save"]:not(:disabled), [data-testid="suite-save"]:not(:disabled), [data-testid="home-workspace-more"]')
      ?? document.querySelector<HTMLElement>('[data-testid="topbar-home"]');
    (origin?.isConnected ? origin : fallback)?.focus();
  });
}

const pendingApiOwner = computed(() => {
  const casesOpen = view.value === "test" && moduleMemory.test.pane === "api-cases" && !position.value.localStressOpen;
  if (isHome.value || projectTransitionPending.value || (!casesOpen && view.value !== "api")) return;
  const group = currentEditor.value, key = group.activeKey;
  const entry = key && group.sessions[key];
  if (onlineMode.value) {
    const context = onlineDirectoryContext.value;
    if (!context || online.sessionLocked || onlineProjectAccessLost.value || !online.canWriteDirectory(context)
      || JSON.stringify(context) !== JSON.stringify(online.execution.context)) return;
    const project = online.execution.confirmedProject();
    if (!project) return;
    if (casesOpen) {
      if (!entry || entry.root !== onlineProjectAdapter.editorRoot() || entry.locator.projectId !== project.id) return;
      const { collectionId, folderIds, apiId } = entry.locator;
      return { scope: { kind: "online" as const, context, projectId: project.id, target: { collectionId, folderIds, apiId } },
        editor: entry, cases: true, dirty: () => hasLocalEditorDrafts(entry) || !!currentCases.value.diskDraftUnits(key!, entry.generation).length };
    }
    const path = online.editorPath;
    if (!path?.startsWith(context.scope.projectId + "/") || onlineDirectory.showingDraft.value) return;
    const buffer = online.sessions[context.scope.workspaceId]?.buffers[path];
    const source = locateOnlineApi(project, path.slice(context.scope.projectId.length + 1));
    if (!buffer?.api || buffer.loading || !source || source.target.apiId !== buffer.api.contract.id) return;
    return { scope: { kind: "online" as const, context, projectId: project.id, target: source.target },
      editor: buffer, cases: false, dirty: () => hasOnlineEditorDrafts(buffer) };
  }
  if (!entry || group.activeFreeId || workspace.readOnly || entry.root !== workspace.root) return;
  return { scope: { kind: "local" as const, root: entry.root, locator: entry.locator }, editor: entry, cases: casesOpen,
    dirty: () => hasLocalEditorDrafts(entry) || design.hasControlDrafts(entry) || design.hasDocumentDraft(key!)
      || !!cases.diskDraftUnits(key!, entry.generation).length };
});

const activeDiskConflict = computed<DiskDraftConflict | null>(() => {
  if (isHome.value || onlineMode.value) return null;
  if (view.value === "wf" && workflowDesign.root === workspace.root) return workflowDesign.diskConflict;
  if (view.value === "test" && position.value.localStressOpen) return null;
  if (view.value === "test" && (moduleMemory.test.pane === "datasets" || moduleMemory.test.pane === "suites")) return testing.diskConflict;
  if (!editor.activeKey) return null;
  const key = editor.activeKey;
  const item = editor.sessions[key];
  if (!item || item.root !== workspace.root) return null;
  let unit: EditorUnit;
  if (view.value === "api") unit = item.diskConflicts?.request && apiSubView.value === "debug" ? "request" : "asset";
  else if (view.value === "test" && moduleMemory.test.pane === "api-cases") {
    const exact = cases.selectedCase ? caseUnit(cases.selectedCase) : undefined;
    unit = exact && item.diskConflicts?.[exact] ? exact
      : (Object.keys(item.diskConflicts ?? {}).find((key) => key.startsWith("case:")) as EditorUnit | undefined) ?? "asset";
  } else return null;
  const conflict = item.diskConflicts?.[unit];
  if (!conflict) return null;
  const match = unit.startsWith("case:") ? (JSON.parse(unit.slice(5)) as [string, string]) : null;
  const caseName = match && (item.api.cases.find((entry) => entry.id === match[0] && entry.scope === match[1])
    ?? conflict.disk?.api.cases.find((entry) => entry.id === match[0] && entry.scope === match[1]));
  return {
    reason: conflict.reason, name: match ? `${caseName?.name ?? match[0]} (${match[1]})` : item.api.contract.metadata.name,
    review: conflict.reason === "unverified" ? undefined : () => editor.reviewDiskUnit(key, unit),
    ...(conflict.disk ? { restore: () => {
      if (editor.activeKey !== key || item.root !== workspace.root || item.diskConflicts?.[unit] !== conflict) return;
      if (!editor.restoreDiskUnit(key, unit)) return;
      if (unit === "asset") design.abandonDiskDraft(key);
      if (unit === "request") design.evictControlDrafts(item, "contract.request");
      if (unit !== "request") cases.resolveDiskDraft(key, unit);
    } } : {}),
  };
});

let suggestionEntry: { isCurrent: () => boolean; trigger: HTMLElement } | undefined;
const aiSettingsForSuggestion = ref(false);
const suggestionPurpose = ref<typeof ai.businessPurpose>();
let suggestionEntryGeneration = 0;
watch([view, apiSubView], () => { suggestionEntryGeneration += 1; }, { flush: "sync" });

function restoreSuggestionFocus() {
  const entry = suggestionEntry;
  suggestionEntry = undefined;
  if (!entry) return;
  void nextTick(() => {
    if (ai.drawerOpen || ai.configDialogOpen) return;
    const target = entry.isCurrent()
      ? entry.trigger.isConnected ? entry.trigger
        : document.querySelector<HTMLElement>('[data-testid="main-split"] [data-testid="ai-suggest-btn"]')
          ?? document.querySelector<HTMLElement>('[data-testid="request-more"]')
      : document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]');
    target?.focus({ preventScroll: true });
  });
}

// 抽屉尚未接管焦点时，记录断言、在线用例和报告的实际入口。
watch(() => ai.drawerOpen, open => {
  if (!open || suggestionEntry || !(document.activeElement instanceof HTMLElement)) return;
  const trigger = document.activeElement;
  if (trigger===document.body || trigger.closest(".ant-drawer") || trigger.dataset.analysisId) return;
  const tab = tabs.activeTabId, generation = suggestionEntryGeneration;
  const navigation = historyNavigationGeneration.value;
  suggestionEntry={ trigger, isCurrent: () => tabs.activeTabId===tab &&
    generation===suggestionEntryGeneration && navigation===historyNavigationGeneration.value };
}, {flush:"sync"});
watch(() => ai.drawerOpen, (open) => { if (!open && !aiSettingsForSuggestion.value) restoreSuggestionFocus(); });
watch(() => ai.configDialogOpen, (open) => {
  if (open) return;
  if (ai.taskSettings) ai.finishTaskSettings();
  if (!aiSettingsForSuggestion.value) return;
  aiSettingsForSuggestion.value = false;
  suggestionPurpose.value=undefined;
  if (!ai.drawerOpen) restoreSuggestionFocus();
});

function openSuggestionSettings() {
  if (suggestionEntry && !suggestionEntry.isCurrent() || !ai.drawerOpen) return;
  aiSettingsForSuggestion.value = true;
  suggestionPurpose.value=ai.businessPurpose;
  const origin = suggestionEntry;
  ai.suspendForSettings(() => !origin || origin.isCurrent());
}

function invalidateSuggestionEntry() {
  if (suggestionEntry && !suggestionEntry.isCurrent() && ai.drawerOpen) ai.dismissSuggestions();
}
watch([view, apiSubView], invalidateSuggestionEntry, { flush: "post" });

async function onAiSuggest(trigger: HTMLElement) {
  const navigation = historyNavigationGeneration.value;
  const entryGeneration = suggestionEntryGeneration;
  const subView = apiSubView.value;
  const owner = editor.activeKey;
  if (!owner || workspace.readOnly || ai.suggestLoading) return;
  const isCurrent = () => historyNavigationGeneration.value === navigation && suggestionEntryGeneration === entryGeneration && editor.activeKey === owner
    && view.value === "api" && apiSubView.value === subView && !isHome.value && !onlineMode.value;
  suggestionEntry = { isCurrent, trigger };
  try {
    await ai.fetchSuggestions(undefined, undefined, isCurrent);
  } catch (e) {
    if (isCurrent()) reportError(e);
  }
}

/**
 * 侧树选中回调：在线工作区激活时路由到在线编辑链路（api → 取内容进在线编辑缓冲；
 * file → 只读原文；其余仅记录选中，裁定 B）；本地模式保持原行为——接口节点加载进编辑器
 * （不强制切模块：创建接口的 select 事件同样走此通道，保持所在模块不被踹走，
 * 行为与 M8 前对等；工作流节点除外——加载进工作流设计器并切到工作流模块，先例保留），
 * 工作流按完整身份保留编辑状态，成功打开新目标后再切换，
 * 不再静默覆盖未保存编辑。其余节点仅记录选中态。
 */
async function onSelect(node: TreeNodeDTO | NodeCreatedDTO) {
  if (node.kind === "api") position.value.containerPath = "";
  if (node.source === "online") {
    if (node.kind === "file") return;
    if (node.kind === "project") openProjectTabFor(node);
    else {
      if (node.kind === "api") onlineDirectory.hideDraft();
      position.value.apiPath = node.kind === "api" ? node.id : "";
      onlineDirectory.updateTree({ selected: node.key });
      try { await online.selectNode(node.kind, node.id); }
      catch (e) { reportError(e); }
    }
    return;
  }
  if (node.kind === "project") {
    openProjectTabFor(node);
    return;
  }
  if (node.kind === "api") {
    await loadApiIntoEditor(node.locator);
  }
  if (node.kind === "workflow") {
    await requestWorkflowNavigation(node.locator, workspace.root);
  }
}
let evidenceNavigation = 0;
async function locateWorkflowEvidence(identity: import('@apitern/core').EvidenceIdentity, project: ProjectLocator, root: string, done?: (ok:boolean)=>void) {
  if (workspace.root !== root || !selectedProjectLocator.value || !sameProjectLocator(selectedProjectLocator.value, project)) { done?.(false); reportError(new Error('运行证据不属于当前工作区/项目')); return; }
  // A real case locator takes precedence over workflowId; use the existing dirty-aware case navigation.
  const ok = await locateExecutionEvidence({ ...identity, workflowId: undefined });
  done?.(ok===true);
}
async function locateExecutionEvidence(identity: import("@apitern/core").EvidenceIdentity) {
  const project = selectedProjectLocator.value;
  if (!project || project.projectId !== identity.projectId) { reportError(new Error("历史证据不属于当前项目")); return; }
  if (identity.workflowId && identity.nodeId && !identity.locator) {
    const page = position.value, source = view.value;
    const valid = () => page === position.value && source === view.value;
    try {
      if (!await workflowDesign.visit(workspace.root,{ ...project, workflowId:identity.workflowId },valid,identity.nodeId)) {
        if (valid()) reportError(t("wf.report.missing"));
        return;
      }
      if (!valid()) return;
      workflowDesign.selectedNode = identity.nodeId; workflowDesign.selectedEdge = null; view.value = "wf";
      return true;
    } catch (e) { if (valid()) reportError(e); return; }
  }
  if (identity.workflowId && !identity.locator) { await requestWorkflowNavigation({ ...project, workflowId: identity.workflowId }, workspace.root); return; }
  if (!identity.locator) { reportError(new Error("旧记录未采集精确定位")); return; }
  const root = workspace.root;
  const token = ++evidenceNavigation;
  const navigation = historyNavigationGeneration.value;
  const locator: ApiLocator = { ...project, collectionId: identity.locator.collectionId, folderIds: [...identity.locator.folderIds], apiId: identity.locator.apiId };
  const nodeKey = localTreeNodeKey({ source: "local", kind: "api", locator });
  const node = findLocalNodeByKey(nodeKey);
  if (node?.kind !== "api") { reportError(new Error("当前资源已不存在，不能定位历史用例")); return; }
  let activated: { tabId: string; generation: number; navigation: number } | null = null;
  const isCurrent = () => token === evidenceNavigation && workspace.root === root
    && !!selectedProjectLocator.value && sameProjectLocator(selectedProjectLocator.value, project)
    && (!activated || (historyNavigationGeneration.value === activated.navigation
      && requestTabs.activeId === activated.tabId && requestTabs.isCurrent(activated.tabId, activated.generation, root)));
  try {
    const target = identity.locator;
    const session = editor.sessions[apiSessionKey(root, locator)];
    const api = session?.api ?? (await apicc.apiGet(locator)).api;
    if (!isCurrent() || historyNavigationGeneration.value !== navigation) return;
    if (!api.cases.some(item => item.id === target.caseId && item.scope === target.scope)) {
      reportError(new Error(t("wf.checks.missing"))); return;
    }
    if (moduleMemory.test.pane !== "api-cases" && !(await testing.leave())) return;
    if (!isCurrent() || historyNavigationGeneration.value !== navigation) return;
    // Existing request/editor sessions retain their live dirty buffer; never reload to reveal it.
    await loadApiIntoEditor(locator, isCurrent, true, tab => {
      // Capture after our own synchronous open/activation, before any loading await.
      activated = { tabId: tab.tabId, generation: tab.generation, navigation: historyNavigationGeneration.value };
    });
    if (!isCurrent() || !editor.locator || localTreeNodeKey({ source: "local", kind: "api", locator: editor.locator }) !== nodeKey) return;
    const selected = editor.api?.cases.find(item => item.id === identity.locator!.caseId && item.scope === identity.locator!.scope);
    if (!selected) { reportError(new Error("当前用例已变化或删除，不能定位到其它同名用例")); return; }
    const caseIdentity = { caseId: selected.id, scope: selected.scope };
    const rowKey = evidenceRowKey(locator, caseIdentity), row = evidenceRow(identity);
    if (row) position.value.evidenceRows[rowKey] = row; else delete position.value.evidenceRows[rowKey];
    cases.selectedCase = caseIdentity;
    const requestTab = editor.activeKey ? debug.requestTabForSession(editor.activeKey) : null;
    if (requestTab) debug.requestTabState(requestTab).selectedCase = { ...caseIdentity };
    selectDirectoryNode(node);
    moduleMemory.test.apiLocator = { ...locator, folderIds: [...locator.folderIds] };
    moduleMemory.apiTree.lastApiLocator = { ...locator, folderIds: [...locator.folderIds] };
    moduleMemory.test.pane = "api-cases"; moduleMemory.touch();
    testStressOpen.value = false;
    position.value.testReveal++;
    view.value = "test";
    return true;
  } catch (error) { reportError(error); }
}

// Reuse a live editing session for tree, report and scenario navigation.
async function visitWorkflow(locator: WorkflowLocator) {
  const page = position.value, from = view.value;
  const valid = () => page === position.value && from === view.value && !isHome.value;
  try {
    if (await workflowDesign.visit(workspace.root, locator, valid) && valid()) view.value = "wf";
  } catch (e) {
    if (valid()) reportError(String(e).includes("Workflow not found at complete locator:")
      ? (sessionLocale.value.startsWith("zh") ? "当前项目中找不到该工作流。" : "This workflow no longer exists in the current project.")
      : e);
  }
}

async function requestWorkflowNavigation(locator: WorkflowLocator, root: string) {
  if (root === workspace.root) await visitWorkflow(locator);
}

// M2-C 跟进：树摘要/wfList/设计器三方同步协议 + dirty 确认（侧树切换的确认放行已随
// 审查 I1 补齐；跨视图选中态/摘要一致性仍随协议收口）。

function onRequestTabCloseConfirm() { finishRequestTabClose(true); }
function onRequestTabCloseCancel() { finishRequestTabClose(false); }

// —— 退出程序 dirty 拦截（计划 C 任务 6，不变量 6）——
// main 关窗询问（app:dirty-check）的渲染层应答器：聚合全部草稿源——本地 editor 任一会话
// 槽 dirty + workflowDesign 单会话 + online 各驻留会话任一缓冲槽 dirty（遍历全表，任务 4
// 移交口径；判定先例同 editorDirty/projectHasDrafts 的快照比对）。
const planReviewEdited = provideReviewExitGuard();
const reviewEdited = computed(() => ai.userEdited || planReviewEdited.value);
function aggregateHasDrafts(): boolean {
  if (reviewEdited.value) return true;
  if (topBar.value?.settingsDirty()) return true;
  if ([...positions.values()].some(slot => slot.position.revisionCandidate)) return true;
  if (localTasks.size) return true;
  const stressState = onlineAssetsView.value?.stressState;
  if (stressState?.dirty || stressState?.saving) return true;
  if (tabs.tabs.some(tab => tabs.projectHasDrafts(tab.tabId) || tabs.projectSaving(tab.tabId))) return true;
  if (onlineDirectory.dirty.value) return true;
  if (testing.dirty) return true;
  for (const session of Object.values(editor.sessions)) {
    if (hasLocalEditorDrafts(session) || design.hasControlDrafts(session)) return true;
  }
  for (const session of Object.values(editor.freeSessions)) {
    const tab = requestTabs.tabs[session.tabId];
    if (tab && editor.isRequestDirty(tab)) return true;
  }
  for (const tabId of requestTabs.order) {
    if (debug.isRequestTabDirty(tabId) || debug.isRequestTabRunning(tabId)) return true;
  }
  if (workflowDesign.dirty) return true;
  for (const session of [...Object.values(online.sessions), ...online.parked.values()]) {
    for (const buffer of Object.values(session.buffers)) {
      if (hasOnlineEditorDrafts(buffer)) return true;
    }
  }
  return false;
}
const closeReview = ref<{tabId?:string}>();
let continuingExit = false;
apicc.onDirtyCheck(aggregateHasDrafts, dirty => {
  if (localTasks.size) {
    continuingExit = false;
    reportError(new Error(launchLabel("finishTask")));
    return "still-reviewing";
  }
  if (continuingExit) {
    continuingExit=false;
    if (!tabs.tabs.some(tab=>tabs.projectSaving(tab.tabId))) return "continue-review";
  }
  if (!dirty) return false;
  if (closeReview.value && !closeReview.value.tabId) return "still-reviewing";
  closeReview.value = {};
  return true;
});
provide("reviewProject",(tabId:string) => {
  closeReview.value = {tabId};
  return true;
});

function collectionOfLocalNode(node: LocalTreeIdentity): CollectionLocator | null {
  switch (node.kind) {
    case "collection": return { ...node.locator };
    case "folder":
    case "api": return {
      workspaceId: node.locator.workspaceId,
      groupId: node.locator.groupId,
      projectId: node.locator.projectId,
      collectionId: node.locator.collectionId,
    };
    default: return null;
  }
}

// 本地面板都消费树 DTO 已携带的完整 locator，在线节点不进入本地合同。
const selectedProjectContext = computed(() => {
  // Home 不选中任何签，但保留上下文仍归原本地项目所有。用签自身的 root，避免
  // 后台工作区切换/修复期间把环境记忆与调试选择临时挂到别的目录。
  if (isHome.value) {
    const retained = retainedLocalProjectTab.value;
    return retained ? { root: retained.workspaceRef.dir, locator: { ...retained.projectLocator } } : null;
  }
  const tab = activeLocalProjectTab.value;
  if (onlineMode.value || !tab || tab.workspaceRef.dir !== workspace.root) return null;
  return workspace.findProject(tab.projectLocator) || hasEnvironmentDrafts(envs, workspace.root, tab.projectLocator, true)
    ? { root: workspace.root, locator: { ...tab.projectLocator } } : null;
});
const selectedProjectLocator = computed(() => selectedProjectContext.value?.locator ?? null);
const reviewingMissingEnvironmentProject = computed(() => {
  const tab = activeLocalProjectTab.value;
  return !!tab && tab.workspaceRef.dir === workspace.root && !workspace.findProject(tab.projectLocator)
    && hasEnvironmentDrafts(envs, workspace.root, tab.projectLocator, true);
});
watch(reviewingMissingEnvironmentProject, (reviewing) => { if (reviewing) view.value = "envs"; });
const localProjectTools = computed(() => {
  const tab = activeLocalProjectTab.value;
  if (isHome.value || onlineMode.value || !tab || !workspace.opened || tab.workspaceRef.dir !== workspace.root) return null;
  const project = workspace.findProject(tab.projectLocator);
  return project ? { root: workspace.root, project, key: projectSessionKey(workspace.root, project.locator) } : null;
});
const localProjectToolsKey = computed(() => localProjectTools.value?.key ?? "");
function localTabForProject(root: string, locator: ProjectLocator) {
  return tabs.tabs.find((tab) => isLocalProjectTab(tab) && tab.workspaceRef.dir === root && sameProjectLocator(tab.projectLocator, locator));
}

const tabProjectActions = ref<InstanceType<typeof TabProjectActions>>();
provide("localProjectMenu", (tab:ProjectTab, event:MouseEvent | KeyboardEvent) => {
  if (!projectTransitionPending.value) tabProjectActions.value?.show(tab, event);
});

function onDirectoryProjectRenamed(root: string, locator: ProjectLocator, name: string) {
  const tab = localTabForProject(root, locator);
  const project = workspace.root === root ? workspace.findProject(locator) : null;
  if (project) project.label = name;
  if (tab) { tab.projectName = name; tabs.persist(); }
}

async function onDirectoryProjectDeleted(root: string, locator: ProjectLocator) {
  homeNavigation.update(JSON.stringify(["local",root,locator.workspaceId]), "delete", projectSessionKey(root,locator));
  if (workspace.root === root && workspace.tree?.id === locator.workspaceId) {
    const group = workspace.tree.children.find((node) => node.kind === "group" && node.id === locator.groupId);
    if (group?.kind === "group") group.children = group.children.filter((node) => node.id !== locator.projectId);
  }
  const tab = localTabForProject(root, locator);
  if (!tab) return;
  const active = tabs.activeTabId === tab.tabId;
  await tabs.closeTab(tab.tabId);
  if (active) await nextTick(() => {
    if (document.activeElement === document.body) {
      document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]')?.focus({ preventScroll: true });
    }
  });
}
const localTool = ref<"assets" | "mock" | null>(null);
const lastLocalTool = ref<"assets" | "mock">("assets");
const mockPanelMounted = ref(false);
const assetsPanelMounted = ref(false);
const localToolTitle = computed(() => lastLocalTool.value === "assets" ? t("contract.projectAssets") : t("mockPanel.title"));
const assetTarget = ref<ProjectAssetTarget | null>(null);
const sharedCredentialStatusRevision = ref(0);
const assetLoadError = ref("");
const assetReadyKey = ref("");
let assetRequest: { key: string; pending: Promise<void> } | undefined;
let localToolTrigger: HTMLElement | undefined;

function refreshSharedCredentialStatus(owner: string | undefined) {
  if (owner && owner === localProjectToolsKey.value) sharedCredentialStatusRevision.value += 1;
}

function ensureProjectAssets(root: string, project: ProjectLocator, refresh = false): Promise<void> {
  const key = projectSessionKey(root, project);
  if (root !== workspace.root || key !== localProjectToolsKey.value) return Promise.resolve();
  if (!refresh && assetReadyKey.value === key) return Promise.resolve();
  if (!refresh && assetRequest?.key === key) return assetRequest.pending;
  const pending = assets.load(project).then(() => {
    if (assetRequest?.pending === pending && localProjectToolsKey.value === key) assetReadyKey.value = key;
  }).finally(() => {
    if (assetRequest?.pending === pending) assetRequest = undefined;
  });
  assetRequest = { key, pending };
  return pending;
}

async function refreshLocalProject() {
  const scope = localProjectTools.value;
  await workspace.refresh();
  if (!scope || localProjectToolsKey.value !== scope.key || (!assetReadyKey.value && !assetRequest)) return;
  await ensureProjectAssets(scope.root, scope.project.locator, true);
}

const toolHeading = ref<HTMLElement>();
function enterTool() {
  const heading=toolHeading.value;
  if (!localTool.value || !heading?.isConnected || heading.closest('[role="dialog"]')?.contains(document.activeElement)) return;
  heading.focus({preventScroll:true});
}
watch([localTool,toolHeading],()=>{void nextTick(enterTool);},{flush:"post"});
function projectToolFocus() {
  return document.querySelector<HTMLElement>('[data-testid="project-tools"]');
}

function closeLocalTool(restoreToProject = false) {
  if (!localTool.value) return;
  if (localTool.value === "assets" && !restoreToProject) refreshSharedCredentialStatus(localProjectToolsKey.value);
  const trigger = localToolTrigger;
  localToolTrigger = undefined;
  localTool.value = null;
  void nextTick(() => {
    if (localTool.value) return;
    const selected = document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]');
    if (restoreToProject) {
      if (document.activeElement === document.body) selected?.focus({ preventScroll: true });
      return;
    }
    const visibleTrigger = trigger?.isConnected && !trigger.closest('[style*="display: none"]');
    (visibleTrigger ? trigger : projectToolFocus() ?? selected)?.focus({ preventScroll: true });
  });
}

async function openLocalTool(tool: "assets" | "mock", target: ProjectAssetTarget | null = null, trigger?: HTMLElement) {
  const scope = localProjectTools.value;
  if (!scope) return;
  if (syncOpen.value) {
    syncOpen.value = false;
    synchronization.setVisible(false);
  }
  localToolTrigger = trigger;
  assetTarget.value = target;
  assetLoadError.value = "";
  lastLocalTool.value = tool;
  localTool.value = tool;
  if (tool === "mock") mockPanelMounted.value = true;
  if (tool === "assets") {
    assetsPanelMounted.value = true;
    try { await ensureProjectAssets(scope.root, scope.project.locator); }
    catch (error) {
      if (localProjectToolsKey.value === scope.key && localTool.value === "assets") {
        assetLoadError.value = error instanceof Error ? error.message : String(error);
      }
    }
  }
}

function locateProjectAsset(target: ProjectAssetTarget, trigger: HTMLElement) {
  const scope = localProjectTools.value;
  const tab = activeRequestTab.value;
  const owner = tab?.project ?? editor.locator;
  if (!scope || !owner || (tab && tab.root !== scope.root)
    || !sameProjectLocator(owner, scope.project.locator)) return;
  void openLocalTool("assets", target, trigger);
}

function rememberMockDraft(value: { text: string; revision: string; port: number } | null, key: string) {
  if (!mockPanelMounted.value || localProjectToolsKey.value !== key) return;
  if (value) mockDrafts.set(key, value);
  else mockDrafts.delete(key);
}

function viewProjectModel(id: string, trigger: HTMLElement) {
  locateProjectAsset({ kind: "model", id }, trigger);
}

watch(localProjectToolsKey, () => {
  closeLocalTool(true);
  mockPanelMounted.value = false;
  assetsPanelMounted.value = false;
  assetTarget.value = null;
  assetRequest = undefined;
  assetReadyKey.value = "";
  assets.deactivate();
}, { flush: "sync" });
watch(localProjectToolsKey, () => {
  const scope = localProjectTools.value;
  const owner = activeRequestTab.value?.project ?? editor.locator;
  if (!scope || !owner || !sameProjectLocator(scope.project.locator, owner)) return;
  void ensureProjectAssets(scope.root, scope.project.locator).catch((error) => {
    if (localProjectToolsKey.value === scope.key) reportError(error);
  });
});

const syncOpen = ref(false);
const syncScope = computed<SyncScope | null>(() => {
  if (isHome.value) return null;
  if (onlineMode.value) return online.execution.context ? { kind: 'online', context: online.execution.context } : null;
  const project = selectedProjectContext.value; return project?.root ? { kind: 'local', root: project.root, locator: project.locator } : null;
});
watch(() => online.sessionLocked, locked => {
  if (!locked) return;
  synchronization.invalidateSessionConfirmations();
  collaboration.invalidateSessionConfirmations();
}, { flush: "sync" });
watch(() => online.loggedIn, loggedIn => {
  if (loggedIn && !online.sessionLocked && synchronization.visible && synchronization.scope?.kind === "online") {
    void synchronization.load();
  }
});
watch(() => online.loggedIn && !online.sessionLocked && !onlineProjectAccessLost.value &&
  onlineDirectoryContext.value && online.execution.interruptedSelection()?.runId, runId=>{
  if (runId) void online.execution.recheckInterrupted();
}, {flush:"post"});
const browsingServer = ref<string|null>(null);
provide("serverActivity",(baseUrl:string|null)=> { browsingServer.value=baseUrl; });
const foregroundServer = computed(() => online.dialogOpen || (isHome.value ? !!browsingServer.value && browsingServer.value===online.activeBaseUrl :
  !!activeOnlineProjectTab.value && activeOnlineProjectTab.value.workspaceRef.baseUrl===online.activeBaseUrl &&
  activeOnlineProjectTab.value.workspaceRef.ownerId===online.user?.id));
watch(() => [online.loggedIn,online.activeBaseUrl,online.user?.id,foregroundServer.value] as const, ([loggedIn,baseUrl,userId,activeProject],_,cleanup) => {
  sessionNotice.value=null;
  if (!loggedIn || !baseUrl || !userId || !activeProject || !window.apicc) return;
  const tracker = observeDeviceActivity(async active => {
    const result=await apicc.onlineIdentity({action:active?"activity":"devices",baseUrl,userId});
    return Array.isArray(result) ? result.find(row=>row.current) : undefined;
  }, notice => { sessionNotice.value=notice; }, event => {
    if (!foregroundServer.value || !online.loggedIn || baseUrl!==online.activeBaseUrl || online.user?.id!==userId) return false;
    const target = event.target;
    return target instanceof Element && !target.closest('[data-testid="application-settings"],[data-testid="project-tabs"],[data-testid="topbar"],[data-testid^="home-side-server-"]');
  });
  deviceActivity=tracker;
  cleanup(()=>{tracker.dispose();deviceActivity=undefined;});
}, {immediate:true});
const syncModules = computed(() => syncScope.value?.kind === 'online' ? (online.execution.project ? displayCollections(online.execution.project) : []).map(collection => ({ id: collection.id, name: collection.name })) : syncScope.value?.kind === 'local' ? (workspace.findProject(syncScope.value.locator)?.children ?? []).flatMap(node => node.kind === 'collection' ? [{ id: node.locator.collectionId, name: node.label }] : []) : []);
const syncScopeKey = computed(() => JSON.stringify(syncScope.value));
const projectOnlineTarget = computed(() => {
  const tab = activeOnlineProjectTab.value;
  const target = retainedOnlineWorkspaceTarget.value;
  if (!tab || !target || tab.workspaceRef.workspaceId !== target.workspaceId
      || normalizeOnlineBaseUrl(tab.workspaceRef.baseUrl) !== normalizeOnlineBaseUrl(target.baseUrl)) return null;
  return target;
});
const projectToolsKey = computed(() => JSON.stringify([tabs.activeTabId, syncScopeKey.value, projectOnlineTarget.value, localProjectToolsKey.value]));
type RevisionFocus={library?:true;version?:string;digest?:string;sourceRef?:string;apiIds?:string[];key?:string;hash?:string};
const revisionFocus=shallowRef<RevisionFocus|null>(null);
const reviewingProposals=ref(false);
const historyBlocked = computed(() => onlineMode.value && (online.sessionLocked || online.execution.projectAccessLost));
let revisionInvoker: HTMLElement|null=null;
function showRevisions(event?:Event, library=false) {
  if (!syncScope.value || historyBlocked.value || (onlineMode.value && !online.execution.project)) return;
  revisionInvoker=document.activeElement instanceof HTMLElement ? document.activeElement : projectToolFocus();
  const pending=position.value.revisionCandidate;
  revisionFocus.value=pending ? (pending.library ? {library:true} : {}) : library ? {library:true} : event instanceof CustomEvent ? {...event.detail} : {};
}
function closeRevisions() {
  revisionFocus.value=null;
  void nextTick(()=> (revisionInvoker?.isConnected?revisionInvoker:projectToolFocus())?.focus({preventScroll:true}));
}
async function openRevisionApi(id: string, baseline: ContractProject, candidate: ContractProject) {
  const here = position.value, ctx = navContext.value, onlineHere = onlineMode.value;
  const valid = () => position.value === here && onlineMode.value === onlineHere && !projectTransitionPending.value &&
    !unsaved.value.some(item => item.key !== "revision-candidate") && !!revisionFocus.value &&
    (onlineHere ? onlineDirectory.writable.value && !online.sessionLocked : !workspace.readOnly);
  if (!valid() || !ctx || baseline.id !== ctx.project.projectId || candidate.id !== baseline.id) throw Error("revision-conflict");
  const tree = onlineHere ? onlineDirectoryRoot.value : workspace.findProject(ctx.project);
  const node = directoryEntries(tree,ctx.project.projectId).find(row => row.type === "api" && row.id === id)?.node;
  if (node?.kind !== "api") throw Error("revision-unavailable");
  const loc = node.source === "online" ? onlineProjectAdapter.apiEntries().find(item => item.locator.apiId === id)?.locator : node.locator;
  if (!loc) throw Error("revision-unavailable");
  const original = findProjectSaveApi(baseline,loc), proposed = findProjectSaveApi(candidate,loc);
  if (!original || !proposed) throw Error("revision-unavailable");
  if (node.source === "online") await onSelect(node); else await loadApiIntoEditor(node.locator,valid);
  if (!valid()) throw Error("revision-conflict");
  const live = onlineHere ? online.editorApi : editor.api;
  if (!live || (onlineHere ? online.editorDirty : editor.dirty) || !sameProjectSaveValue(live.contract,original.contract) ||
    live.documentation !== original.documentation) throw Error("revision-conflict");
  // Preserve the current cases and optimistic save baseline. This is a private edit only.
  live.contract = JSON.parse(JSON.stringify(proposed.contract));
  live.documentation = proposed.documentation;
  if (!onlineHere) design.load();
  here.contractFocus = null;
  here.apiSubView = "design";
  view.value = "api";
}
async function revisionSync(id:string){
  closeRevisions();
  openSyncPanel();
  await nextTick();
  window.dispatchEvent(new CustomEvent("apicc:sync-history",{detail:{intentId:id}}));
}
function revisionAccessDenied() {
  closeRevisions();
  if (syncScope.value?.kind === "online" && !historyBlocked.value) void online.execution.checkForUpdates();
}
async function applyRevisionReceipt(scope:import("../../shared/revisions.js").RevisionInput["scope"], saved:import("../../shared/revisions.js").RevisionResult) {
  if (scope.kind === "online") {
    const view=saved.restoredView;
    if (historyBlocked.value || !revisionFocus.value || syncScope.value?.kind !== "online" ||
        !view || view.assets.version!==saved.version || !online.execution.acceptDirectoryView(scope.context,view)) throw Error("revision-refresh");
    online.execution.closeUpdatePreview();
    online.refreshAppliedProjectTree();
    if (!await online.refreshTreeView(true)) throw Error("revision-refresh");
    return;
  }
  if (scope.root!==workspace.root || !localProjectTools.value || !sameProjectLocator(scope.locator,localProjectTools.value.project.locator)) return;
  if (scope.library || revisionFocus.value?.key?.startsWith('["stress",')) {
    await stress.value.loadPlans();
    return;
  }
  await refreshCommittedProject();
}
async function refreshCommittedProject(){
  const scope=localProjectTools.value;
  if (!scope || workspace.hasPendingDiskRefresh()) throw Error("revision-refresh");
  await loadLocalWorkspaceFromDisk(undefined,true);
  if (localProjectToolsKey.value===scope.key && (assetReadyKey.value||assetRequest))
    await ensureProjectAssets(scope.root,scope.project.locator,true);
}
async function afterHistoryRestore(){
  if(onlineMode.value) await online.execution.load();
  else if(revisionFocus.value?.library||revisionFocus.value?.key?.startsWith('["stress",'))await stress.value.loadPlans();
  else await refreshCommittedProject();
}
onMounted(()=>window.addEventListener("apicc:revision",showRevisions));
onBeforeUnmount(()=>window.removeEventListener("apicc:revision",showRevisions));
watch([projectToolsKey,historyBlocked],()=>{revisionFocus.value=null;reviewingProposals.value=false;},{flush:"sync"});
const projectToolItems = computed(() => {
  const items: { key: string; label: string; testId: string; divider?: boolean }[] = [];
  const local = !!localProjectTools.value;
  const remote = syncScope.value?.kind === "online" && !historyBlocked.value;
  if (local || (remote && online.execution.project)) {
    items.push({ key: "assets", label: t("contract.projectAssets"), testId: "project-assets-entry" });
    if (local) items.push(
      { key: "mock", label: t("mockPanel.title"), testId: "project-mock-entry" },
      { key: "network", label: t("workbench.projectNetwork"), testId: "project-network-entry" },
    );
    else items.push({ key: "materials", label: t("onlineExecution.panes.materials"), testId: "project-materials-entry" });
  }
  if (syncScope.value && (local || remote)) {
    items.push({ key: "sync", label: t("sync.title"), testId: "sync-entry", divider: !!items.length });
    if (local || online.execution.project) items.push(
      { key: "revisions", label: sessionLocale.value.startsWith("zh") ? "版本历史" : "Version history", testId: "project-revisions-entry" },
      { key: "proposals", label: sessionLocale.value.startsWith("zh") ? "自动化提案" : "Automation proposals", testId: "project-proposals-entry" },
    );
    if (remote) items.push({ key: "collaboration", label: t("collaboration.title"), testId: "collaboration-entry", divider: true });
  }
  return items;
});
const canOpenAssets = computed(() => projectToolItems.value.some(item => item.key === "assets"));
function openDirectoryAssets(event: MouseEvent) {
  if (!canOpenAssets.value || !directoryVisible.value || projectTransitionPending.value) return;
  if (onlineMode.value) onlineAssetsOpen.value = true;
  else void openLocalTool("assets", null, event.currentTarget as HTMLElement);
}
provide("manageLocalNetwork", (id:string) => {
  if (syncOpen.value && syncScope.value?.kind === "local" && localProjectTools.value) topBar.value?.openNetwork(id);
});
function openSyncPanel() {
  if (!syncScope.value) return;
  closeLocalTool(true);
  syncOpen.value = true;
  void nextTick(() => document.querySelector<HTMLElement>('[data-testid="sync-panel"]')?.focus({ preventScroll: true }));
}
const openedProjectToolsKey = ref<string | null>(null);
function selectProjectTool(action: string) {
  if (openedProjectToolsKey.value !== projectToolsKey.value || !projectToolItems.value.some((item) => item.key === action)) return;
  if (action === "assets" || action === "mock") {
    if (action === "assets" && onlineMode.value) { onlineAssetsOpen.value = true; return; }
    void openLocalTool(action, null, projectToolFocus() ?? undefined);
    return;
  }
  if (action === "revisions") { showRevisions(); return; }
  if (action === "proposals") { reviewingProposals.value=true; return; }
  if (action === "network") { topBar.value?.openNetwork(); return; }
  if (action === "sync") openSyncPanel();
  if (action === "materials") onlineMaterialsOpen.value = true;
  if (action === "collaboration") openDocumentSharing();
  const target = projectOnlineTarget.value;
  if (!target) return;
  if (action === "account") online.openConnectionAccount(target.baseUrl);
  if (action === "migrate" || action === "exit") requestOnlineWorkspaceAction(action, target);
}
function closeSyncPanel(restoreToProject = false) {
  if (!syncOpen.value) return;
  syncOpen.value = false;
  synchronization.setVisible(false);
  void nextTick(() => {
    const trigger = restoreToProject ? null : projectToolFocus();
    const selected = document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]');
    (trigger ?? selected)?.focus({ preventScroll: true });
  });
}
watch(syncScopeKey, () => {
  closeSyncPanel(true);
  onlineMaterialsOpen.value = false;
  onlineAssetsOpen.value = false;
  onlineExecutionDetailsOpen.value = false;
  synchronization.activate(syncScope.value);
}, { immediate: true, flush: "sync" });
watch(projectToolsKey, () => {
  openedProjectToolsKey.value = null;
  const restoreFocus = projectToolsMenu.value?.hasFocus();
  projectToolsMenu.value?.close(false);
  directoryOpen.value = false;
  if (restoreFocus) void nextTick(() => document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]')?.focus());
});
watch(() => projectToolItems.value.map(item => item.key).join(","), () => {
  openedProjectToolsKey.value = null;
  const restoreFocus = projectToolsMenu.value?.hasFocus();
  projectToolsMenu.value?.close(false);
  if (restoreFocus) void nextTick(() => projectToolFocus()?.focus());
});
watch(() => online.execution.view?.assets.version, version => { synchronization.assetVersion = version ?? '0'; }, { immediate: true });
onBeforeUnmount(() => { synchronization.setVisible(false); synchronization.activate(null); });

watch([() => online.activeBaseUrl, () => online.user, () => online.loggedIn, () => isHome.value, () => workspace.root, () => JSON.stringify(selectedProjectLocator.value), () => JSON.stringify(online.execution.context)], () => {
  pendingCollaborationSource.value = null;
  if (collaboration.visible) void collaboration.close().catch(reportError);
  else collaboration.cancelReopen();
}, { flush: 'sync' });
const activeProjectLocator = computed(() => selectedProjectLocator.value ? { ...selectedProjectLocator.value } : null);
watch(() => JSON.stringify([projectTransitionPending.value, workspace.hasPendingDiskRefresh(), isHome.value, onlineMode.value, selectedProjectContext.value]), () => {
  const context = selectedProjectContext.value;
  if (isHome.value || projectTransitionPending.value || workspace.hasPendingDiskRefresh() || reviewingMissingEnvironmentProject.value
    || (!context && !!testing.diskConflict)) return;
  void testing.activate(context?.root ?? '', !onlineMode.value ? context?.locator ?? null : null, workspace.readOnly, true).catch(reportError);
});
watch(() => workspace.tree, () => {
  const context = selectedProjectContext.value;
  if (!onlineMode.value && context && testing.current && testing.view?.context.root === context.root
    && testing.view.context.project.projectId === context.locator.projectId && !workspace.hasPendingDiskRefresh())
    void testing.refreshCases().catch(reportError);
});
async function onTestPane(pane: TestingPane | "stress") {
  const owner = position.value;
  if (pane === "stress" && testStressOpen.value) return;
  const intent = ++testStressIntent;
  if (pane !== moduleMemory.test.pane && !testStressOpen.value && !(await testing.leave())) return;
  if (owner !== position.value || intent !== testStressIntent || view.value !== "test") return;
  if (pane === "stress") {
    const project = selectedProjectLocator.value;
    if (!project || onlineMode.value) return;
    testStressOpen.value = true;
    await openStressLibrary(project);
    return;
  }
  testStressOpen.value = false;
  moduleMemory.test.pane = pane; moduleMemory.touch();
  if ((pane === 'datasets' || pane === 'suites') && testing.current) {
    if (!testing.dirty) await testing.refresh().catch(reportError);
    if(owner===position.value && moduleMemory.test.pane===pane) await testing.restorePane(pane==="datasets"?"dataset":"suite").catch(reportError);
  }
}
const activeRequestTab = computed(() => {
  const tab = requestTabs.activeTab;
  const context = selectedProjectContext.value;
  return tab && context && tab.root === context.root && sameProjectLocator(tab.project, context.locator) ? tab : null;
});
const requestPath = computed(() => {
  const tab = activeRequestTab.value;
  if (tab?.source.kind === "free") {
    if (tab.source.saveParent === undefined) return "";
    if (!tab.source.saveParent) return t("projectDirectory.noSavePosition");
    return apiParentPath(tab.source.saveParent) || t("projectDirectory.noSavePosition");
  }
  const locator = tab?.source.kind === "asset" ? tab.source.locator : !tab ? editor.locator : null;
  return locator ? apiParentPath(locator) : "";
});
function apiParentPath(locator: ApiParentLocator): string {
  const project = workspace.findProject(locator);
  if (!project) return "";
  const module = project.children.find((node) => node.kind === "collection" && node.locator.collectionId === locator.collectionId);
  if (!module) return "";
  const path = [module.label];
  let parent: LocalTreeNodeDTO | undefined = module;
  for (const folderId of "folderIds" in locator ? locator.folderIds : []) {
    parent = parent?.children?.find((node) => node.kind === "folder" && node.id === folderId);
    if (!parent) return "";
    path.push(parent.label);
  }
  return path.join(" / ");
}
const localEnvironmentByProject = reactive(new Map<string, string | null>());
const localEnvironmentOptions = computed(() => (localProjectTools.value?.project.envs ?? []).map(env => ({ key: env.id, name: env.name })));
const oldEnvironmentId = computed(() => {
  const tab = activeRequestTab.value;
  if (!tab || localProjectToolsKey.value !== projectSessionKey(tab.root, tab.project) || !debugEnvironmentSelection(editor, debug, tab)) return undefined;
  const state = debug.requestTabState(tab);
  const id = state.selectedEnvironmentId;
  return !state.projectEnvironmentAdopted && id && localEnvironmentOptions.value.some(option => option.key === id) ? id : undefined;
});
watch([localProjectToolsKey, oldEnvironmentId, localEnvironmentOptions], ([key, legacyId, options]) => {
  if (!key || localEnvironmentByProject.has(key)) return;
  const legacyName = debug.envByProject[key];
  const id = legacyId ?? environmentIdForLegacyName(options, legacyName ?? null);
  if (id) localEnvironmentByProject.set(key, id);
  else if (legacyName) localEnvironmentByProject.set(key, `unresolved-name:${legacyName}`);
  else if (activeRequestTab.value && debugEnvironmentSelection(editor, debug, activeRequestTab.value)) localEnvironmentByProject.set(key, null);
}, { immediate: true });
const projectEnvironmentId = computed(() => localEnvironmentByProject.get(localProjectToolsKey.value) ?? null);
const projectEnvironmentName = computed(() => projectEnvironmentId.value === null ? null : legacyEnvironmentName(localEnvironmentOptions.value, projectEnvironmentId.value));
const projectEnvironment = computed(() => {
  const owner = localProjectToolsKey.value;
  if (!owner) return undefined;
  return {
    owner, value: projectEnvironmentId.value, options: localEnvironmentOptions.value,
    select(value: string | null) {
      if (owner !== localProjectToolsKey.value || projectTransitionPending.value) return;
      if (value !== null && !localEnvironmentOptions.value.some(option => option.key === value)) return;
      localEnvironmentByProject.set(owner, value);
    },
  };
});
const onlineProjectEnvironment = computed(() => {
  const context = onlineDirectoryContext.value;
  if (!context || JSON.stringify(context) !== JSON.stringify(online.execution.context) || !online.execution.project || onlineProjectAccessLost.value) return undefined;
  const owner = JSON.stringify(context);
  const options = online.execution.project.environments.map(env => ({ key: env.id, name: env.name }));
  return {
    owner, value: online.execution.environmentId ?? null, options,
    select(value: string | null) {
      if (owner !== JSON.stringify(onlineDirectoryContext.value) || owner !== JSON.stringify(online.execution.context) || projectTransitionPending.value) return;
      if (value !== null && !online.execution.project?.environments.some(env => env.id === value)) return;
      online.execution.environmentId = value ?? undefined;
      online.execution.invalidateStressConfirmation();
    },
  };
});
const footerEnvironment = computed(() => onlineMode.value ? onlineProjectEnvironment.value : projectEnvironment.value);
const historyNavigationGeneration = ref(0);
watch(
  () => JSON.stringify([
    workspace.root,
    tabs.selectedPage,
    tabs.contextTabId,
    selectedProjectContext.value
      ? [selectedProjectContext.value.root, selectedProjectContext.value.locator.workspaceId,
        selectedProjectContext.value.locator.groupId, selectedProjectContext.value.locator.projectId]
      : null,
    requestTabs.activeId,
    requestTabs.activeTab?.generation ?? null,
  ]),
  () => { historyNavigationGeneration.value += 1; },
  { flush: "sync" },
);
watch(historyNavigationGeneration, invalidateSuggestionEntry, { flush: "post" });

async function createFreeRequestModule(tab: RequestTab, name: string): Promise<ApiParentLocator> {
  if (tab.source.kind !== "free" || workspace.readOnly || workspace.root !== tab.root
    || !requestTabs.isCurrent(tab.tabId, tab.generation, tab.root)
    || !sameProjectLocator(requestTabs.tabs[tab.tabId]?.project ?? tab.project, tab.source.project)) {
    throw new Error("Free 请求来源已变化，不能在其他工作区或项目创建模块。");
  }
  const created = await apicc.nodeCreate({ kind: "collection", parent: { ...tab.source.project }, name });
  if (created.kind !== "collection") throw new Error("创建接口模块失败。");
  if (workspace.root === tab.root) await workspace.refresh();
  if (workspace.root !== tab.root || !requestTabs.isCurrent(tab.tabId, tab.generation, tab.root)) {
    throw new Error("模块已创建，但请求签上下文已变化；请切回来源项目后继续。");
  }
  const free = editor.freeSessions[tab.tabId];
  if (!free || free.root !== tab.root || free.draftId !== tab.source.draftId || !sameProjectLocator(free.project, tab.source.project)) {
    throw new Error("模块已创建，但 Free 请求草稿上下文已变化；请重新打开请求签。");
  }
  const context = await apicc.debugProjectContext({ ...tab.source.project });
  if (workspace.root !== tab.root || !requestTabs.isCurrent(tab.tabId, tab.generation, tab.root)
    || editor.freeSessions[tab.tabId] !== free || !sameProjectLocator(context.project, tab.source.project)) {
    throw new Error("模块已创建，但请求签上下文已变化；请切回来源项目后继续。");
  }
  free.sourceProjectRevision = context.sourceProjectRevision;
  free.envs = context.envs.map((environment) => ({ ...environment, locator: { ...environment.locator } }));
  return { ...created.locator };
}

async function reloadDirectorySaveTargets(tab: RequestTab): Promise<void> {
  const free = editor.freeSessions[tab.tabId];
  const navigation = historyNavigationGeneration.value;
  const isCurrent = () => !!free && workspace.root === tab.root && !workspace.readOnly
    && requestTabs.activeId === tab.tabId && requestTabs.isCurrent(tab.tabId, tab.generation, tab.root)
    && editor.freeSessions[tab.tabId] === free && historyNavigationGeneration.value === navigation
    && localProjectToolsKey.value === projectSessionKey(tab.root, tab.project);
  if (!isCurrent() || !free || tab.source.kind !== "free" || tab.source.saveParent === undefined) return;
  const context = await apicc.debugProjectContext(tab.project);
  if (!isCurrent() || !sameProjectLocator(context.project, tab.project)) throw new Error(t("projectDirectory.targetMissing"));
  await workspace.refresh();
  if (!isCurrent()) throw new Error(t("projectDirectory.targetMissing"));
  free.sourceProjectRevision = context.sourceProjectRevision;
  free.envs = context.envs.map((environment) => ({ ...environment, locator: { ...environment.locator } }));
  await ensureProjectAssets(tab.root, tab.project, true);
}

async function saveFreeRequestAsApi(
  tab: RequestTab,
  targetParent: import("../../shared/locations.js").RequestSaveTarget,
  name: string,
  request: ApiRequest,
  fields: DebugFieldState[],
): Promise<{ tabId: string; generation: number } | undefined> {
  if (tab.source.kind !== "free") throw new Error("当前请求签不是 Free 请求。");
  const root = tab.root;
  const sourceProject = { ...tab.source.project };
  const free = editor.freeSessions[tab.tabId];
  if (!free || free.root !== root || free.draftId !== tab.source.draftId
    || !sameProjectLocator(free.project, sourceProject)
    || JSON.stringify(free.request) !== JSON.stringify(request)) throw new Error("Free 请求草稿已变化，请重试保存。");
  if (free.urlDraftInvalid) throw new Error("完整 URL 草稿无效，请修正后再保存为正式接口。");
  if (invalidRequestDraft(free.controlDrafts)) throw new Error(t("design.fixInvalidContract"));
  const submittedUrlDraft = {
    urlDraft: free.urlDraft,
    urlDraftInvalid: free.urlDraftInvalid,
    draftRevision: free.draftRevision,
  };
  if (workspace.readOnly || workspace.root !== root || !requestTabs.isCurrent(tab.tabId, tab.generation, root)
    || !sameProjectLocator(selectedProjectContext.value?.locator ?? sourceProject, sourceProject)
    || selectedProjectContext.value?.root !== root) throw new Error("项目上下文已变化或处于只读模式，拒绝保存 Free 请求。");
  if (!("kind" in targetParent) && !sameProjectLocator(targetParent, sourceProject)) throw new Error("保存目标必须属于 Free 请求的来源项目。");
  if (debug.isRequestTabRunning(tab.tabId)) throw new Error("请求运行期间不能保存为正式接口。");
  if (fields.some((field) => field.needsInput)) throw new Error("请先补齐调试恢复字段，再保存为正式接口。");

  const submitted = JSON.parse(JSON.stringify(request)) as ApiRequest;
  const submittedFields = fields.map((field) => ({ ...field }));
  const freeGeneration = free.generation;
  const expected = { root, generation: tab.generation, project: sourceProject, draftId: tab.source.draftId };
  const wasActive = requestTabs.activeId === tab.tabId;
  const created = await localApi.apiCreateFromRequestDraft({
    project: sourceProject,
    targetParent: "folderIds" in targetParent
      ? { ...targetParent, folderIds: [...targetParent.folderIds] }
      : { ...targetParent },
    name,
    request: submitted,
    ...(free.copy ? {copy:JSON.parse(JSON.stringify(free.includeCopiedCases?free.copy:detachedCopy(free.copy))),copySourceId:free.copySourceId} : {}),
    sourceProjectRevision: free.sourceProjectRevision,
    fields: submittedFields,
  });

  const current = requestTabs.tabs[tab.tabId];
  const currentFree = editor.freeSessions[tab.tabId];
  const currentProjectContext = selectedProjectContext.value;
  if (!current || current.root !== root || current.generation !== expected.generation || current.source.kind !== "free"
    || current.source.draftId !== expected.draftId || !sameProjectLocator(current.source.project, sourceProject)
    || !currentFree || currentFree.generation !== freeGeneration || JSON.stringify(currentFree.request) !== JSON.stringify(submitted)
    || currentFree.urlDraft !== submittedUrlDraft.urlDraft || currentFree.urlDraftInvalid !== submittedUrlDraft.urlDraftInvalid
    || currentFree.draftRevision !== submittedUrlDraft.draftRevision
    || workspace.root !== root || !currentProjectContext || currentProjectContext.root !== root
    || !sameProjectLocator(currentProjectContext.locator, sourceProject)) {
    throw new Error("接口已在来源项目创建，但源请求签已变化；草稿保持原样，请切回来源项目刷新后查看新接口。");
  }
  if (!requestTabs.canConvertFreeToAsset(tab.tabId, expected, created.locator)) {
    throw new Error("接口已创建，但请求签上下文已变化；原 Free 请求仍保留，请从项目树打开新接口。");
  }
  if (!editor.canAdoptCreatedApiForFreeTab(current, freeGeneration, submitted, created.detail, submittedUrlDraft)) {
    throw new Error("接口已创建，但源草稿未能安全转换；原 Free 请求仍保留，请从项目树打开新接口。");
  }
  if (!debug.canConvertRequestTab(tab.tabId, expected)) {
    throw new Error("接口已创建，但调试会话上下文已变化；原 Free 请求仍保留，请从项目树打开新接口。");
  }
  // All fallible guards run before the first mutation. Keep these three store commits
  // in one synchronous turn: no async callback can invalidate the preflight between them.
  const sourceDebugState = debug.requestTabs[tab.tabId]!;
  const adopted = editor.adoptCreatedApiForFreeTab(current, freeGeneration, submitted, created.detail, submittedUrlDraft);
  if (!adopted) throw new Error("接口已创建，但请求签状态未能安全转换；请从项目树打开新接口。");
  const converted = requestTabs.commitFreeToAsset(tab.tabId, created.locator);
  debug.commitRequestTabConversion(converted, adopted.generation, sourceDebugState);

  let refreshFailed = false;
  try {
    await workspace.refresh();
  } catch {
    refreshFailed = true;
    if (workspace.root === root && localProjectToolsKey.value === projectSessionKey(root, sourceProject)) {
      reportError(t("projectDirectory.savedRefreshFailed"));
    }
  }
  if (!wasActive || requestTabs.activeId !== tab.tabId || workspace.root !== root
    || !requestTabs.isCurrent(tab.tabId, converted.generation, root)) return;
  const node = findLocalNodeByKey(localTreeNodeKey({ source: "local", kind: "api", locator: created.locator }));
  if (node?.kind === "api") {
    selectDirectoryNode(node);
    sideTree.value?.reveal(node.locator);
  }
  view.value = "api";
  apiSubView.value = "debug";
  if (!refreshFailed) await activateRequestTab(tab.tabId, true);
  return { tabId: tab.tabId, generation: converted.generation };
}

function historyProjectIsCurrent(root: string, project: ProjectLocator): boolean {
  const context = selectedProjectContext.value;
  return workspace.root === root && !!context && context.root === root && sameProjectLocator(context.locator, project);
}

async function openFreeHistoryRequest(input: { expected?:ApiLocator; scroll?:number; returnToHistory?:boolean; historyId: string; exchangeOrder: number; project: ProjectLocator }): Promise<{
  sourceChanged: boolean;
  sourceAvailable: boolean;
  invocation: Extract<import("@apitern/core").DebugInvocation, { mode: "free" }> | null;
  tab: RequestTab | null;
  isCurrent: () => boolean;
} | null> {
  const root = workspace.root;
  const originatingTabId = requestTabs.activeId;
  const originatingTabGeneration = originatingTabId ? requestTabs.tabs[originatingTabId]?.generation ?? null : null;
  const originatingNavigationGeneration = historyNavigationGeneration.value;
  const sourceProject = { ...input.project };
  const originIsCurrent = () => historyNavigationGeneration.value === originatingNavigationGeneration
    && workspace.root === root
    && requestTabs.activeId === originatingTabId
    && (originatingTabId === null || (originatingTabGeneration !== null
      && requestTabs.isCurrent(originatingTabId, originatingTabGeneration, root ?? "")))
    && !!root && historyProjectIsCurrent(root, sourceProject);
  if (!root || !historyProjectIsCurrent(root, input.project)) throw new Error("请先切换到 Free 请求的来源项目。");
  const restored = await apicc.debugHistoryRestore({ historyId: input.historyId, exchangeOrder: input.exchangeOrder,
    ...(input.expected ? {} : {project:sourceProject}) });
  if (!originIsCurrent() || input.returnToHistory && (!historyOpen.value || !debugReader.value?.reading(input.historyId,input.exchangeOrder))) return null;
  const source = restored.invocation;
  if (source.mode==="case" || (source.mode==="free"
      ? !!input.expected || !sameProjectLocator(source.project,sourceProject)
      : !input.expected || apiSessionKey(root,source.locator)!==apiSessionKey(root,input.expected) || !sameProjectLocator(source.locator,sourceProject)))
    throw new Error(t("workbenchPosition.unavailable"));
  const invocation = source.mode==="free" ? source : {
    mode:"free" as const, draftId:crypto.randomUUID(), project:sourceProject, request:source.request,
    fields:source.fields,parameters:source.parameters,environmentId:source.environmentId,
    settings:source.settings,parentHistoryId:input.historyId
  };
  debug.freeRestoredPreview = !restored.sourceAvailable && source.mode==="free" ? JSON.parse(JSON.stringify(source)) : null;
  debug.restoredPreview = !restored.sourceAvailable && source.mode==="request" ? JSON.parse(JSON.stringify(source)) : null;
  debug.restoredSourceAvailable = restored.sourceAvailable;
  if (!restored.sourceAvailable) return {
    sourceChanged: restored.sourceChanged, sourceAvailable: false, invocation, tab: null, isCurrent: originIsCurrent,
  };
  const origin = currentPlace.value;
  if (input.returnToHistory && origin && historyOpen.value) {
    travel.value.observe({...origin,title:t("debugLoop.historyTitle"),debugReading:{
      id:input.historyId,exchange:input.exchangeOrder,scroll:input.scroll ?? 0
    }});
  }
  const tabId = requestTabs.open({ kind: "free", project: sourceProject, draftId: crypto.randomUUID() });
  const tab = requestTabs.tabs[tabId];
  if (!tab || tab.source.kind !== "free") throw new Error("无法创建 Free 历史请求签。");
  const restoredNavigationGeneration = historyNavigationGeneration.value;
  const isCurrent = () => historyNavigationGeneration.value === restoredNavigationGeneration
    && requestTabs.activeId === tabId && requestTabs.isCurrent(tabId, tab.generation, root)
    && historyProjectIsCurrent(root, sourceProject);
  try {
    await activateRequestTab(tabId, true);
    if (!isCurrent()) throw new Error("恢复期间请求签或项目已切换，未应用迟到的历史请求。");
    const free = await editor.applyFreeHistoryRequest(tab, invocation, isCurrent);
    if (!free || !isCurrent()) throw new Error("Free 历史请求未能安全恢复到新请求签。");
    if (!debug.applyFreeHistoryRestore(tab, invocation, free.generation, editor)) {
      throw new Error("Free 历史调试状态未能安全恢复到新请求签。");
    }
    if (!isCurrent()) throw new Error("恢复期间请求签或项目已切换，未应用迟到的历史请求。");
    debug.freeRestoredPreview = null;
    return { sourceChanged: restored.sourceChanged, sourceAvailable: true, invocation, tab, isCurrent };
  } catch (error) {
    if (requestTabs.tabs[tabId]) await requestTabs.closeMany([tabId], false);
    throw error;
  }
}

async function restoreFreeHistory(input: { expected?:ApiLocator; scroll?:number; historyId: string; exchangeOrder: number; project: ProjectLocator }) {
  const restored = await openFreeHistoryRequest({...input,returnToHistory:true});
  if (!restored) return null;
  if (restored.sourceAvailable && restored.tab && restored.isCurrent()) {
    view.value="api";
    closeDebugHistory();
  }
  return { sourceChanged: restored.sourceChanged, sourceAvailable: restored.sourceAvailable };
}

async function replayFreeHistory(input: { historyId: string; exchangeOrder: number; project: ProjectLocator; draftId: string }): Promise<void> {
  const restored = await openFreeHistoryRequest(input);
  if (!restored || !restored.sourceAvailable || !restored.invocation || !restored.tab || !restored.isCurrent()) return;
  if (restored.invocation.fields.some((field) => field.needsInput)) throw new Error("请先补齐历史请求中的必填字段，或先恢复为新请求签后再重放。");
  await debug.replayFreeHistory(input.historyId, input.project, input.draftId, restored.tab, editor);
}

watch(
  () => selectedProjectContext.value ? JSON.stringify([selectedProjectContext.value.root, selectedProjectContext.value.locator]) : null,
  () => {
    const context = selectedProjectContext.value;
    moduleMemory.activateProject(context?.root ?? workspace.root, context?.locator ?? null);
    workflowDesign.activatePosition(context?.root ?? "", context?.locator ?? null, null, workspace.readOnly);
    requestContextRoot = context?.root ?? "";
    requestProjectContext = context ? { ...context.locator } : null;
  },
  { immediate: true },
);

// M9-C 的「打开工作区后自动选中首个项目」随签表化退役（计划 C 任务 5）：项目上下文一律
// 由活跃签承载（不变量 1：不存在「选中项目但不入签」的状态——自动选中恰会制造该状态，
// 且会在打开目录后把用户从主页踹进项目）。打开目录后停留主页，经项目卡片/侧树点选成签。

// 不变量 1（项目选中即成签）兜底：任何本地树的项目选中（侧树点击、新建项目的内部选中）
// 统一转换成 openProjectTab（已存在仅激活）。在线上下文不走本地树（onSelect 已显式分流）；
// 启动恢复期避让。openProjectTab 去重保证激活编排内的 tree.select 不产生回路。
watch(
  () => tree.selected,
  (selected) => {
    if (!selected || selected.source !== "local" || selected.kind !== "project" || isHome.value || tabs.restoring || onlineMode.value) return;
    const project = findLocalNodeByKey(selected.key);
    if (project?.kind === "project") openProjectTabFor(project);
  },
);

/**
 * 项目选中即成签（不变量 1）：按当前内容上下文解析 workspaceRef（在线=活跃驻留会话 /
 * 本地=单例目录）与项目名后入签；同签已存在则仅激活（openProjectTab 去重）。
 */
type LocalProjectNode = Extract<TreeNodeDTO, { source: "local"; kind: "project" }> | Extract<NodeCreatedDTO, { kind: "project" }>;

function isLocalProjectNode(node: TreeNodeDTO | NodeCreatedDTO): node is LocalProjectNode {
  return node.source === "local" && node.kind === "project";
}

function isOnlineProjectNode(node: TreeNodeDTO | NodeCreatedDTO): node is OnlineTreeNodeDTO & { kind: "project" } {
  return node.source === "online" && node.kind === "project";
}

function openProjectTabFor(node: TreeNodeDTO | NodeCreatedDTO): void {
  if (isOnlineProjectNode(node) && onlineMode.value && online.activeWorkspace) {
    void tabs.openProjectTab(
      { kind: "online", workspaceId: online.activeWorkspace.id, name: online.activeWorkspace.name },
      { id: node.id, name: node.label },
    );
    return;
  }
  if (isLocalProjectNode(node)) {
    void tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: node.locator, name: node.label });
  }
}

/** 主页「打开项目」：本地项目成签并激活，页面选择由 tabs store 统一承接。 */
function openProjectFromHome(locator: ProjectLocator) {
  const node = findProjectNode(workspace.tree, locator);
  if (node) void tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: node.locator, name: node.label });
}

/**
 * 主页「打开在线工作区」：打开驻留会话后仍留在主页，让主页项目卡片承接成签；失败
 * （openWorkspace 不抛但活跃指针未随动）上屏错误通道并停留主页。
 */
async function openOnlineWorkspaceFromHome(ws: OnlineWorkspaceSummary) {
  await online.openWorkspace(ws);
  if (online.error) reportError(new Error(online.error));
}

/**
 * 主页在线项目卡片成签（终审 Important 1 ②）：直连 tabs.openProjectTab（online 分支
 * workspaceRef，项目名取活跃会话 projects 清单）——纯在线用户在主页即可点项目成签；
 * 激活编排完成后统一切到该项目页。
 */
function openOnlineProjectFromHome(projectId: string) {
  const ws = online.activeWorkspace;
  if (!ws||activeOnlineWorkspaceTarget.value?.workspaceId!==ws.id||!online.workspaces.some(row=>row.id===ws.id))return;
  const project = online.projects.find((p) => p.id === projectId);
  if (!project||project.myRole==="NONE")return;
  void tabs.openProjectTab(
    { kind: "online", workspaceId: ws.id, name: ws.name },
    { id: project.id, name: project.name },
  );
}

async function openRelatedOnlineProject(workspaceId: string, projectId: string): Promise<boolean> {
  const source = onlineDirectoryContext.value;
  const session = online.sessions[workspaceId];
  const project = session?.projects.find(item => item.id === projectId);
  if (!source || session?.workspace.id !== source.scope.workspaceId || !project || project.myRole === "NONE") return false;
  const expected = online.executionContext(projectId);
  if (!expected || expected.serverId !== source.serverId || expected.ownerId !== source.ownerId) return false;
  const originTab = activeOnlineProjectTab.value?.tabId;
  const intent = online.schedules.navigationIntent;
  let target = expected;
  relatedRunTarget = target;
  try {
    await tabs.openProjectTab({ kind: "online", workspaceId, name: session.workspace.name, baseUrl: session.baseUrl }, { id: projectId, name: project.name });
    await nextTick();
    await activeOnlineLoad;
    if (relatedRunTarget !== target || intent !== online.schedules.navigationIntent
        || JSON.stringify(onlineDirectoryContext.value) !== JSON.stringify(expected)) return false;
    if (online.execution.project && !online.execution.projectAccessLost) return true;
    if (originTab) {
      target = source;
      relatedRunTarget = target;
      await tabs.activateTab(originTab);
      await nextTick();
      await activeOnlineLoad;
    }
    return false;
  } finally {
    if (relatedRunTarget === target) {
      relatedRunTarget = null;
      if (railGate.value.onlineActive && isViewDisabled(view.value, railGate.value)) view.value = "api";
    }
  }
}

// —— 测试模块（M11）：压测上下文 + 场景清单 + 侧栏选接口载入编辑器 ——
const testStressOpen = computed({
  get: () => position.value.localStressOpen,
  set: open => { position.value.localStressOpen = open; },
});
const localStressTargets = computed<import("./execution/stressTargets.js").StressChoice[]>(() => {
  const project = selectedProjectLocator.value && workspace.findProject(selectedProjectLocator.value);
  if (!project || !testing.current || !testing.view) return [];
  return [
    ...project.workflows.map(row => ({ label: (currentLocale() === "zh-CN" ? "工作流" : "Workflow") + " · " + row.name,
      target: { kind: "workflow" as const, workflowId: row.id } })),
    ...stressCaseChoices(testing.view.cases),
  ];
});
async function openStressLibrary(project: ProjectLocator) {
  const owner = position.value;
  try {
    await Promise.all([stress.value.openLibrary(project, owner.localStressDraft), testing.refresh()]);
  } catch (error) { if (owner === position.value) reportError(error); }
}
watch(() => stress.value.planDraftKey, key => {
  if (stress.value.planCurrent() && !onlineMode.value && !isHome.value) position.value.localStressDraft = key;
}, { flush: "sync" });
watch(projectEnvironmentId, () => {
  if (!stress.value.plan?.environmentId && !stress.value.planConfirmation?.saved) stress.value.denyPlanTarget();
});

let testStressIntent = 0;
const testApiLoad = ref<{ key: string; loading: boolean; error: string }>();
const testApiTarget = computed(() => {
  const context = selectedProjectContext.value;
  if (!context || context.root !== workspace.root || workspace.hasPendingOpen()) return null;
  const remembered = moduleMemory.test.apiLocator;
  if (remembered && sameProjectLocator(remembered, context.locator)) return remembered;
  const tab = activeRequestTab.value;
  if (tab) return tab.source.kind === "asset" ? tab.source.locator : null;
  const locator = editor.locator;
  return locator && sameProjectLocator(locator, context.locator) ? locator : null;
});
const testApiReady = computed(() => {
  const locator = testApiTarget.value;
  return !!locator && editor.activeKey === apiSessionKey(workspace.root, locator) && editor.activeFreeId === null;
});
const canOperateTestCase = () => testApiReady.value;
async function revealAdoptedCase(item: { caseId: string; scope: string }) {
  const owner = position.value;
  // This visit replaces trigger focus. Moving back through the project history
  // must never execute the adoption command a second time.
  suggestionEntry = undefined;
  const focusAdopted = async () => {
    await nextTick();
    if (position.value !== owner || view.value !== "test" || ai.drawerOpen) return;
    const input = document.querySelector<HTMLInputElement>('[data-testid="case-name"]');
    input?.focus({preventScroll:true});
    document.querySelector<HTMLElement>('[data-testid="ai-adoption"]')?.scrollIntoView?.({block:"nearest"});
  };
  if (onlineMode.value) {
    const target = onlineProjectAdapter.editor;
    const key = target.activeKey, where = target.locator;
    if (!where || !key) return;
    onlineProjectAdapter.cases.select(item.caseId, item.scope);
    if (await onlineAssetsView.value?.restoreCase(where, item, () => position.value === owner && target.activeKey === key)) await focusAdopted();
    return;
  }
  const key = editor.activeKey, where = editor.locator;
  if (!where || !key) return;
  cases.select(item.caseId, item.scope);
  const tab = debug.requestTabForSession(key);
  if (tab) debug.requestTabState(tab).selectedCase = { ...item };
  if (position.value !== owner || editor.activeKey !== key) return;
  moduleMemory.test.apiLocator = { ...where, folderIds: [...where.folderIds] };
  moduleMemory.test.pane = "api-cases";
  moduleMemory.touch();
  testStressOpen.value = false;
  position.value.testReveal++;
  view.value = "test";
  await focusAdopted();
}
watch([testApiTarget, view, () => moduleMemory.test.pane], () => {
  testStressIntent++;
  const target = testApiTarget.value;
  if (!target || apiSessionKey(workspace.root, target) !== testApiLoad.value?.key) testApiLoad.value = undefined;
}, { flush: "sync" });
watch(() => JSON.stringify([workspace.root, isHome.value, onlineMode.value, selectedProjectLocator.value]), () => {
  if (testStressOpen.value && !onlineMode.value && !isHome.value && selectedProjectLocator.value) {
    void openStressLibrary(selectedProjectLocator.value);
  }
});

async function onTestStress(caseId: string) {
  const locator = testApiTarget.value;
  const project = selectedProjectContext.value;
  if (stress.value.running || !testApiReady.value || !locator || !project) return;
  const intent = ++testStressIntent;
  const targetKey = apiSessionKey(project.root, locator);
  const environment = projectEnvironmentId.value;
  if (environment && !localEnvironmentOptions.value.some(option => option.key === environment)) { reportError(new Error(t("environmentShortcut.unavailable"))); return; }
  stress.value.form.caseId = caseId;
  stress.value.form.envName = projectEnvironmentName.value ?? null;
  try {
    await Promise.all([
      stress.value.openWorkbench(project.locator, { kind: 'case', collectionId: locator.collectionId, apiId: locator.apiId, caseId }, environment),
      testing.refresh(),
    ]);
    const plan = stress.value.plan;
    const planned = plan?.target;
    if (!plan || intent !== testStressIntent || view.value !== "test" || !testApiReady.value || targetKey !== editor.activeKey
      || planned?.kind !== "case" || planned.collectionId !== locator.collectionId || planned.apiId !== locator.apiId || planned.caseId !== caseId) return;
    testStressOpen.value = !!stress.value.planOwner;
  } catch (e) { reportError(e); }
}
async function onTestWorkflowStress(locator: WorkflowLocator) {
  const scope = selectedProjectLocator.value;
  if (stress.value.running || !scope || !sameProjectLocator(scope, locator)) return;
  const owner = position.value, from = view.value, intent = ++testStressIntent;
  try {
    await stress.value.openWorkbench(scope, { kind: 'workflow', workflowId: locator.workflowId });
    if (position.value !== owner || view.value !== from || testStressIntent !== intent || !stress.value.planOwner || !stress.value.planCurrent()) return;
    view.value = 'test'; testStressOpen.value = true;
  } catch (e) { reportError(e); }
}

const localCaptureOwner = computed(() => {
  const tab = activeRequestTab.value;
  if (tab?.source.kind !== "asset" || editor.activeFreeId !== null) return;
  const key = apiSessionKey(tab.root, tab.source.locator);
  const session = editor.sessions[key];
  if (editor.activeKey === key && session) return JSON.stringify([tab.tabId, key, session.generation]);
});
async function captureLocalCase(name: string, source: RequestSource) {
  const tab = activeRequestTab.value, locator = editor.locator, owner = position.value, key = editor.activeKey;
  const captureOwner = localCaptureOwner.value;
  if (!captureOwner || !locator || !key || tab?.source.kind !== "asset" || editor.readOnly) throw new Error("case-capture-unavailable");
  const current = () => owner === position.value && tab === activeRequestTab.value && view.value === "api" && localCaptureOwner.value === captureOwner;
  if (moduleMemory.test.pane !== "api-cases" && !(await testing.leave())) throw new Error("case-capture-cancelled");
  if (!current()) return;
  const saved = await saveNewRequestCase(editor, name, source);
  if (!current()) return;
  cases.selectedCase = { caseId: saved.id, scope: saved.scope };
  debug.requestTabState(tab).selectedCase = { ...cases.selectedCase };
  moduleMemory.test.apiLocator = { ...locator, folderIds: [...locator.folderIds] };
  moduleMemory.test.pane = "api-cases";
  moduleMemory.touch();
  testStressOpen.value = false;
  view.value = "test";
}

function prepareScenario(locator: WorkflowLocator) {
  const project = selectedProjectLocator.value;
  if (!project || !sameProjectLocator(project, locator) || !testScenarios.value.some(w => w.id === locator.workflowId)) {
    reportError(new Error(t("workbenchPosition.unavailable")));
    return;
  }
  position.value.runPane = "launch";
  position.value.launchSearch = "";
  position.value.launchTarget = { kind: "workflow", id: locator.workflowId };
  selectModule("run");
}

function onTestPickApi(locator: ApiLocator,hit?:{caseId:string;scope:string}) {
  testStressOpen.value = false;
  moduleMemory.test.apiLocator = { ...locator, folderIds: [...locator.folderIds] };
  moduleMemory.apiTree.lastApiLocator = { ...locator, folderIds: [...locator.folderIds] };
  moduleMemory.touch();
  const node = findLocalNodeByKey(localTreeNodeKey({ source: "local", kind: "api", locator }));
  if (!node || node.kind !== "api") return;
  const key = apiSessionKey(workspace.root, locator);
  testApiLoad.value = { key, loading: true, error: "" };
  const owner = testApiLoad.value;
  const isCurrent = () => testApiLoad.value === owner && view.value === "test" && historyProjectIsCurrent(workspace.root, locator);
  void loadApiIntoEditor(locator, isCurrent).then(()=>{
    if(!hit || !isCurrent() || editor.activeKey!==key || !editor.api?.cases.some(row=>row.id===hit.caseId && row.scope===hit.scope))return;
    cases.selectedCase={...hit};
    const tab=debug.requestTabForSession(key);
    if(tab) debug.requestTabState(tab).selectedCase={...hit};
  }).catch((error: unknown) => {
    if (testApiLoad.value === owner) owner.error = error instanceof Error ? error.message : String(error);
  }).finally(() => { if (testApiLoad.value === owner) owner.loading = false; });
}

function selectModule(next: SwitchView) {
  navigation.interrupt();
  view.value = next;
  const context = selectedProjectContext.value;
  if (!context || onlineMode.value) return;
  const isCurrent = () => next === view.value && historyProjectIsCurrent(context.root, context.locator);
  if (next === "api") {
    const tab = requestTabs.tabs[position.value.apiRequestId];
    if (tab?.root === context.root && sameProjectLocator(tab.project, context.locator)) void activateRequestTab(tab.tabId, false, isCurrent).catch(reportError);
  } else if (next === "test" && !testStressOpen.value && moduleMemory.test.pane === "api-cases" && moduleMemory.test.apiLocator && !testApiReady.value) {
    onTestPickApi(moduleMemory.test.apiLocator);
  }
}

/** 场景清单（活动项目工作流摘要）：测试侧栏数据源。 */
const testScenarios = computed(() => {
  return selectedProjectLocator.value ? workspace.findProject(selectedProjectLocator.value)?.workflows ?? [] : [];
});
const stressEnvs = computed(() => testing.current && testing.view ? testing.view.environments : []);

const selectedProjectStressPolicy = computed(() => {
  return selectedProjectLocator.value ? workspace.findProject(selectedProjectLocator.value)?.stressPolicy : undefined;
});

const saveSelectedProjectPolicy = async (policy: Parameters<typeof workspace.saveStressPolicy>[1]): Promise<void> => {
  const locator = selectedProjectLocator.value;
  if (locator) await workspace.saveStressPolicy(locator, policy);
};

// 环境选中态项目记忆（M10）：项目切换即换挡（恢复该项目记忆值或「无环境」）；
// 调试与压测共享同一状态源（StressPanel 传 debug）。
watch(
  () => selectedProjectContext.value ? JSON.stringify([selectedProjectContext.value.root, selectedProjectContext.value.locator]) : null,
  () => {
    debug.setProject(selectedProjectLocator.value);
  },
  { immediate: true },
);

/** 树选中节点所属集合 id：运行视图的默认选中集合（文件夹/接口向上归属）。 */
const selectedCollectionLocator = computed<CollectionLocator | null>(() => {
  const selected = tree.selected;
  return selected?.source === "local" ? collectionOfLocalNode(selected) : null;
});

const directoryImportTarget = computed(() => {
  const scope = localProjectTools.value;
  if (!scope || workspace.readOnly || !directoryVisible.value) return null;
  const selected = selectedCollectionLocator.value;
  const collection = selected && sameProjectLocator(selected, scope.project.locator)
    ? scope.project.children.find((node) => node.kind === "collection" && node.locator.collectionId === selected.collectionId)
    : undefined;
  return {
    key: JSON.stringify([scope.key, collection?.id ?? null]),
    scopeKey: scope.key,
    project: { ...scope.project.locator },
    projectName: scope.project.label,
    collection: collection?.kind === "collection" ? { ...collection.locator } : null,
    collectionName: collection?.label,
  };
});
const moduleImportTarget = ref<NonNullable<typeof directoryImportTarget.value> | null>(null);
const moduleImportTargetCurrent = computed(() => {
  const target = moduleImportTarget.value;
  const scope = localProjectTools.value;
  return !!target && !!scope && target.scopeKey === scope.key && !workspace.readOnly
    && (!target.collection || scope.project.children.some((node) =>
      node.kind === "collection" && node.locator.collectionId === target.collection?.collectionId));
});

function openDirectoryImport(targetKey: string) {
  const target = directoryImportTarget.value;
  if (!target || target.key !== targetKey) return;
  moduleImportW.reset();
  moduleImportTarget.value = target;
}

function closeDirectoryImport(restoreFocus = true) {
  if (!moduleImportTarget.value) return;
  moduleImportW.reset();
  moduleImportTarget.value = null;
  if (restoreFocus) void nextTick(() => {
    if (moduleImportTarget.value) return;
    document.querySelector<HTMLElement>('[data-testid="directory-create"], [data-testid="rail-directory"]')?.focus({ preventScroll: true });
  });
}
watch(moduleImportTargetCurrent, (current) => {
  if (!current) closeDirectoryImport(false);
}, { flush: "sync" });

// —— 工作流设计器的绑定级联索引（M2-B 任务 4 / 审查修复竞态）——
// 树 DTO 不含用例目录：按当前项目逐接口 apiGet 补齐（wfBindings 注入式取数），
// 产出 a-cascader options + 画布名称预注入 + missing 检测集合。随选中项目变化重建；
// 装载器以递增序号守护竞态：快速切换项目时先发起的后完成结果被丢弃，不覆盖新索引。
// 审查 I2：watch 源追加 workspace.tree——项目内经侧树新增/删除接口后 refresh 换新
// tree 引用即触发重建，避免改绑级联/画布预注入/missing 检测基于陈旧索引。
const bindIndexLoader = createBindIndexLoader(
  () => workspace.tree,
  (locator) => apicc.apiGet(locator),
);
const wfBindIndex = ref<WfBindIndex | null>(null);
watch(
  [() => workspace.root, () => selectedProjectLocator.value ? JSON.stringify(selectedProjectLocator.value) : null, () => workspace.opened, () => workspace.tree, () => view.value==="wf" ? Object.values(editor.sessions).map(s=>s.sourceApiRevision).join(",") : null],
  async ([root, projectKey]) => {
    if(view.value!=="wf")return;
    wfBindIndex.value = null;
    try {
      const locator = projectKey && selectedProjectLocator.value ? { ...selectedProjectLocator.value } : null;
      const index = await bindIndexLoader.load(locator);
      if (index && workspace.root === root && sameProjectLocator(selectedProjectLocator.value ?? locator!, locator!)) wfBindIndex.value = index;
    } catch (e) {
      if (workspace.root === root) reportError(e);
    }
  },
  { immediate: true },
);

// —— 工作流列表 → 侧树摘要同步（M2-B 收口）——
// 设计器列表是工作流唯一创建/删除入口，而树 DTO 的 project.workflows 摘要只在
// treeGet 时构建：不随刷新，设计器里新建的流在侧树永远不可见（「发现」落空）。
// 同一项目刷新引用时不清空列表，用身份和名称同步创建、删除及改名。
watch(
  () => JSON.stringify(wfList.items.map(({ id, name }) => [id, name])),
  async () => {
    if (!workspace.opened) return;
    try {
      await workspace.refresh();
    } catch (e) {
      reportError(e);
    }
  },
);

// —— 生命周期迁移 → 侧树状态色点同步（审查修复：色点陈旧）——
// 发布/启用（wf:set-status）不改列表长度，上面的 watcher 感知不到；单独监听设计器
// 缓冲的 status 变化刷新树摘要，侧树色点才不滞留旧状态。unload（workflow=null）跳过，
// 避免「返回列表」触发无谓 treeGet；启用校验未过时缓冲 status 不变，watcher 不触发。
watch(
  () => workflowDesign.workflow?.status,
  async (status) => {
    if (!workspace.opened || status === undefined) return;
    try {
      await workspace.refresh();
    } catch (e) {
      reportError(e);
    }
  },
);

const viewerPreference = ref<number | null>(null);
const debugSplit = ref<HTMLElement>();
const debugHeight = ref(0);
const debugWidth = ref(window.innerWidth);
const shortDebug = computed(() => debugHeight.value > 0 && debugHeight.value < 400);
const splitHeight = computed(() => Math.max(0, debugHeight.value - 10));
const defaultResponsePercent = computed(() => debugHeight.value > 0 && debugHeight.value < 550 ? 50 : 54);
const minResponsePercent = computed(() => splitHeight.value ? Math.max(20, 192 / splitHeight.value * 100) : 20);
const maxResponsePercent = computed(() => splitHeight.value ? Math.min(70, 100 - 184 / splitHeight.value * 100) : 70);
const clampResponsePercent = (value: number) => Math.min(maxResponsePercent.value, Math.max(minResponsePercent.value, value));
const viewerPct = computed(() => clampResponsePercent(viewerPreference.value ?? defaultResponsePercent.value));
const responseHeight = computed(() => splitHeight.value ? `${splitHeight.value * viewerPct.value / 100}px` : `${viewerPct.value}%`);
const compactApiTools = computed(() => debugWidth.value < 680);
const apiHead = ref<HTMLElement>();
const requestSection = ref<HTMLElement>();
const responseSection = ref<HTMLElement>();
const responseToggle = ref<HTMLButtonElement>();
const legacyResponseExpanded = ref(false);
const responseState = computed(() => activeRequestTab.value ? debug.requestTabState(activeRequestTab.value) : null);
const localExampleTarget = computed(() => localCaptureOwner.value && editor.api && !editor.readOnly ? {
  subject: localCaptureOwner.value, api: editor.api, components: assets.components,
  disabled: responseState.value?.sending || workspace.hasPendingDiskRefresh(),
} : undefined);
const responseStale = computed(() => {
  const state = responseState.value, tab = activeRequestTab.value;
  if (!state?.result || !tab || state.sentVersion === undefined) return false;
  const free = tab.source.kind === "free" ? editor.freeSessions[tab.tabId] : undefined;
  const request = free ? free.request : editor.api?.contract.request;
  const environmentId = projectEnvironment.value ? projectEnvironment.value.value : state.selectedEnvironmentId;
  return !!free?.urlDraftInvalid || state.sentVersion !== requestVersion(request, state.parameters, state.settings, environmentId, privateRevision({root:tab.root,locator:tab.project}));
});
const responseExpanded = computed({
  get: () => responseState.value?.responseExpanded ?? legacyResponseExpanded.value,
  set: (value: boolean) => {
    if (responseState.value) responseState.value.responseExpanded = value;
    else legacyResponseExpanded.value = value;
  },
});
const splitDrag = ref<{ id: number; y: number; percent: number; divider: HTMLElement }>();
let responseNavigation = 0;
watch([view, apiSubView, historyNavigationGeneration], () => { responseNavigation += 1; }, { flush: "sync" });
watch(() => editor.activeKey, () => { if (!activeRequestTab.value) legacyResponseExpanded.value = false; });

function captureResponseExpansion() {
  const navigation = responseNavigation;
  const state = responseState.value;
  const owner = editor.activeKey;
  return () => {
    if (responseNavigation === navigation && view.value === "api" && apiSubView.value === "debug" && !isHome.value
      && responseState.value === state && (state !== null || owner === editor.activeKey)) responseExpanded.value = true;
  };
}

function openDebugHistory(trigger?: HTMLElement) {
  historyTrigger = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
  historyOpen.value = true;
}

function openProjectDebugRecord(historyId: string) {
  const navigation = historyNavigationGeneration.value;
  openDebugHistory();
  void debugHistory.openRecord(historyId, () => historyOpen.value && historyNavigationGeneration.value === navigation);
}

const runView = ref<InstanceType<typeof RunView>>();
async function openLocalRunRecord(target: LocalRunRecordTarget) {
  const current = () => !onlineMode.value && !isHome.value && workspace.root === target.root &&
    !!selectedProjectLocator.value && sameProjectLocator(selectedProjectLocator.value, target.project);
  if (!current()) return;
  if (target.kind === "debug") { openProjectDebugRecord(target.id); return; }
  view.value = "run";
  await nextTick();
  if (view.value === "run" && current()) runView.value?.openRecord(target.id);
}

function closeDebugHistory() {
  historyOpen.value = false;
}

function restoreHistoryFocus() {
  const trigger = historyTrigger;
  if (historyOpen.value) return;
  historyTrigger = undefined;
  if (trigger?.isConnected && !trigger.closest('[style*="display: none"]')) trigger.focus({ preventScroll: true });
  else (document.querySelector<HTMLElement>('[data-testid="debug-history-open"]')
    ?? document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]'))?.focus({ preventScroll: true });
}

function toggleResponse() {
  responseExpanded.value = !responseExpanded.value;
  if (!responseExpanded.value && shortDebug.value) void nextTick(() => responseToggle.value?.focus({ preventScroll: true }));
}
function measureDebugLayout() {
  const split = debugSplit.value;
  const padding = split ? Number.parseFloat(getComputedStyle(split).paddingBottom) || 0 : 0;
  debugHeight.value = Math.max(0, (split?.clientHeight ?? 0) - padding);
  debugWidth.value = apiHead.value?.clientWidth || window.innerWidth;
}
let debugResize: ResizeObserver | undefined;
watch([debugSplit, apiHead], ([split, head]) => {
  debugResize?.disconnect();
  measureDebugLayout();
  if (typeof ResizeObserver !== "function") return;
  debugResize = new ResizeObserver(measureDebugLayout);
  if (split) debugResize.observe(split);
  if (head) debugResize.observe(head);
}, { flush: "post" });
onMounted(() => {
  window.addEventListener("resize", measureDebugLayout);
  window.addEventListener("blur", endSplitDrag);
});
onBeforeUnmount(() => {
  debugResize?.disconnect();
  window.removeEventListener("resize", measureDebugLayout);
  window.removeEventListener("blur", endSplitDrag);
  endSplitDrag();
});
watch([debugSplit, shortDebug, responseExpanded, () => activeRequestTab.value?.tabId], endSplitDrag);

function onDividerDown(event: PointerEvent) {
  if (event.button !== 0 || shortDebug.value || !splitHeight.value) return;
  const divider = event.currentTarget as HTMLElement;
  splitDrag.value = { id: event.pointerId, y: event.clientY, percent: viewerPct.value, divider };
  divider.setPointerCapture?.(event.pointerId);
}
function onDividerMove(event: PointerEvent) {
  const drag = splitDrag.value;
  if (drag?.id !== event.pointerId || !splitHeight.value) return;
  viewerPreference.value = clampResponsePercent(drag.percent + (drag.y - event.clientY) / splitHeight.value * 100);
}
function endSplitDrag() {
  const drag = splitDrag.value;
  splitDrag.value = undefined;
  if (drag?.divider.hasPointerCapture?.(drag.id)) drag.divider.releasePointerCapture(drag.id);
}
function onDividerKey(event: KeyboardEvent) {
  const values: Record<string, number> = { ArrowUp: viewerPct.value + 5, ArrowDown: viewerPct.value - 5,
    Home: minResponsePercent.value, End: maxResponsePercent.value, Enter: defaultResponsePercent.value };
  if (!(event.key in values)) return;
  event.preventDefault();
  viewerPreference.value = event.key === "Enter" ? null : clampResponsePercent(values[event.key]!);
}
function focusDebugSection(section: HTMLElement | undefined) {
  section?.scrollIntoView?.({ block: "start" });
  section?.focus({ preventScroll: true });
}
// —— 命令面板与全局快捷键（front-rebuild）——
// 面板只负责过滤/键盘导航/执行；命令清单由组合根按当前上下文生成（操作、模块、项目、接口、外观）。
const paletteOpen = ref(false);
function openPalette() { paletteOpen.value = true; }
function closePalette() { paletteOpen.value = false; }
const { locale: paletteLocale, setLocale: setPaletteLocale } = useLocale();

type PaletteApiEntry = { key: string; label: string; hint: string; keywords: string }
  & ({ locator: ApiLocator } | { path: string });
const paletteApis = computed<PaletteApiEntry[]>(() => {
  if (isHome.value || isViewDisabled("api", railGate.value)) return [];
  const entries: PaletteApiEntry[] = [];
  if (onlineMode.value) {
    const visit = (node: OnlineTreeNodeDTO, trail: string[]) => {
      if (node.kind === "api") {
        entries.push({ key: node.key, label: node.label, hint: node.method ?? "", path: node.id,
          keywords: [node.method, ...trail].join(" ").trim() });
      } else {
        for (const child of node.children ?? []) visit(child, [...trail, node.label]);
      }
    };
    if (onlineDirectoryRoot.value && !onlineRequestActivating.value) visit(onlineDirectoryRoot.value, []);
    return entries;
  }
  const project = selectedProjectLocator.value ? workspace.findProject(selectedProjectLocator.value) : null;
  if (!project || workspace.hasPendingOpen()) return [];
  const walk = (nodes: LocalTreeNodeDTO[], trail: string[]): void => {
    for (const node of nodes) {
      if (node.kind === "api") {
        const method = node.method ?? "";
        entries.push({
          key: node.key,
          label: node.label,
          hint: method || node.protocol,
          keywords: `${method} ${node.protocol} ${trail.join(" ")}`.trim(),
          locator: { ...node.locator, folderIds: [...node.locator.folderIds] },
        });
      } else if (node.kind === "collection" || node.kind === "folder") {
        walk(node.children, [...trail, node.label]);
      }
    }
  };
  walk(project.children, []);
  return entries;
});

const paletteCommands = computed<PaletteCommand[]>(() => {
  const items: PaletteCommand[] = [];
  const inProject = !isHome.value;
  const local = inProject && !onlineMode.value;
  const debugging = local && view.value === "api" && apiSubView.value === "debug";
  // 操作
  if (local && selectedProjectContext.value) {
    items.push({ id: "new-request", label: t("palette.newRequest"), group: t("palette.group.actions") });
  }
  if (inProject && apiDirectory.value && directoryOverlay.value) {
    items.push({ id: "toggle-directory", label: t("palette.toggleDirectory"), group: t("palette.group.actions"), shortcut: "Ctrl B" });
  }
  if (debugging) {
    items.push({ id: "toggle-response", label: t("palette.toggleResponse"), group: t("palette.group.actions"), shortcut: "Ctrl \\" });
    items.push({ id: "history", label: t("debugLoop.historyTitle"), group: t("palette.group.actions") });
  }
  if (inProject && view.value === "api" && !isApiSubViewDisabled(subGate.value)) {
    items.push({ id: "sub:debug", label: t("palette.subDebug"), group: t("palette.group.actions"), disabled: apiSubView.value === "debug" });
    items.push({ id: "sub:design", label: t("palette.subDesign"), group: t("palette.group.actions"), disabled: apiSubView.value === "design" });
  }
  items.push({ id: "connections", label: t("palette.connections"), group: t("palette.group.actions") });
  items.push({ id: "member-link", label: t("memberLink.open"), group: t("palette.group.actions"), keywords: "apitern apicc member" });
  if (workspace.opened && !onlineMode.value) {
    items.push({ id: "refresh-disk", label: t("diskRefresh.action"), group: t("palette.group.actions") });
  }
  // 模块
  if (inProject) {
    for (const module of SWITCH_VIEWS) {
      items.push({ id: `module:${module}`, label: t(`nav.${module}`), group: t("palette.group.modules"), keywords: module, disabled: isViewDisabled(module, railGate.value) });
    }
  }
  // 项目
  items.push({ id: "home", label: t("palette.home"), group: t("palette.group.projects"), disabled: isHome.value });
  for (const tab of tabs.tabs) {
    items.push({
      id: `tab:${tab.tabId}`,
      label: tabs.isProtected(tab) ? t("tabs.protected") : tab.projectName,
      group: t("palette.group.projects"),
      hint: tab.workspaceRef.kind === "online" ? t("palette.online") : tab.workspaceRef.dir,
      disabled: tabs.isTabOffline(tab.tabId),
    });
  }
  // 接口
  for (const api of paletteApis.value) {
    items.push({ id: `api:${api.key}`, label: api.label, group: t("palette.group.apis"), hint: api.hint, keywords: api.keywords });
  }
  // 外观
  const themes: [Theme, string][] = [["light", "app.themeLight"], ["dark", "app.themeDark"], ["system", "app.themeAuto"]];
  for (const [value, key] of themes) {
    items.push({ id: `theme:${value}`, label: `${t("app.theme")} · ${t(key)}`, group: t("palette.group.appearance"), disabled: themePreference.value === value });
  }
  items.push({ id: "lang:zh-CN", label: `${t("app.language")} · 中文`, group: t("palette.group.appearance"), disabled: paletteLocale.value === "zh-CN" });
  items.push({ id: "lang:en", label: `${t("app.language")} · English`, group: t("palette.group.appearance"), disabled: paletteLocale.value === "en" });
  return items;
});

function runPaletteCommand(id: string) {
  paletteOpen.value = false;
  if (id === "member-link") { memberTarget.value?.pasteLink(); return; }
  if (id.startsWith("module:")) {
    const module = id.slice("module:".length) as SwitchView;
    if (SWITCH_VIEWS.includes(module) && !isViewDisabled(module, railGate.value)) selectModule(module);
    return;
  }
  if (id.startsWith("tab:")) { void tabs.activateTab(id.slice("tab:".length)).catch(reportError); return; }
  if (id.startsWith("api:")) {
    position.value.containerPath = "";
    const api = paletteApis.value.find((entry) => entry.key === id.slice("api:".length));
    if (!api) return;
    if ("path" in api) {
      view.value = "api";
      apiSubView.value = "debug";
      void activateOnlineRequest(api.path).catch(reportError);
      return;
    }
    const root = workspace.root, locator = api.locator;
    if (!historyProjectIsCurrent(root, locator)) return;
    const current = () => view.value === "api" && historyProjectIsCurrent(root, locator);
    view.value = "api";
    apiSubView.value = "debug";
    // Use the existing request session, including its in-memory draft and response.
    void loadApiIntoEditor(locator, current).catch(error => { if (current()) reportError(error); });
    void nextTick(() => { if (current()) sideTree.value?.reveal(locator); });
    return;
  }
  if (id.startsWith("theme:")) {
    const value = id.slice("theme:".length);
    if (value === "light" || value === "dark" || value === "system") savePreference(value);
    return;
  }
  if (id.startsWith("lang:")) {
    const value = id.slice("lang:".length);
    if (value === "zh-CN" || value === "en") setPaletteLocale(value);
    return;
  }
  if (id === "home") { tabs.activateHome(); return; }
  if (id === "new-request") { openFreeRequestTab(); return; }
  if (id === "toggle-directory") { toggleDirectory(); return; }
  if (id === "toggle-response") { toggleResponse(); return; }
  if (id === "history") { openDebugHistory(); return; }
  if (id === "connections") { void manageConnections(); return; }
  if (id === "refresh-disk") { void refreshLocalWorkspaceFromDisk(); return; }
  if (id === "sub:debug" || id === "sub:design") { if (!isApiSubViewDisabled(subGate.value)) apiSubView.value = id.slice("sub:".length) as ApiSubView; }
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey) return;
  if (event.key === "Escape" && onlineDirectory.references.value.length && !document.querySelector('[role="dialog"]:not([aria-hidden="true"])')) {
    event.preventDefault();
    onlineDirectory.dismissReferences();
    return;
  }
  if (!event.ctrlKey && !event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "k" && !event.shiftKey) { event.preventDefault(); paletteOpen.value = !paletteOpen.value; return; }
  if (event.shiftKey) return;
  if (key === "b") {
    if (!isHome.value && apiDirectory.value && directoryOverlay.value) { event.preventDefault(); toggleDirectory(); }
    return;
  }
  if (key === "\\") {
    if (!isHome.value && !onlineMode.value && view.value === "api" && apiSubView.value === "debug") { event.preventDefault(); toggleResponse(); }
  }
}
onMounted(() => window.addEventListener("keydown", onGlobalKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onGlobalKeydown));


// Project-local navigation. Only the identity of an editor travels through the history.
watchOnlineReportAccess(online.execution, positions);
const currentDesign = computed(() => onlineMode.value ? onlineProjectAdapter.workflowDesign : workflowDesign);
const currentTesting = computed(() => onlineMode.value ? onlineProjectAdapter.testing : testing);
const currentEditor = computed(() => onlineMode.value ? onlineProjectAdapter.editor : editor);
const currentCases = computed(() => onlineMode.value ? onlineProjectAdapter.cases : cases);
const navContext = computed(() => onlineMode.value ? online.execution.project && online.execution.context
  ? { root: onlineProjectAdapter.editorRoot(), project: onlineProjectAdapter.locator() } : null
  : selectedProjectLocator.value ? { root: workspace.root, project: selectedProjectLocator.value } : null);
const settings = useContainerSettings(containerTabs, position, computed(() => {
  const ctx = navContext.value;
  const page = position.value;
  const owner = positions.get(tabs.activeTabId ?? "")?.owner;
  if (!ctx || !owner || isHome.value || onlineProjectAccessLost.value || projectTransitionPending.value) return null;
  const remote = onlineMode.value;
  const { root, project: locator } = ctx;
  const store = remote ? onlineProjectAdapter.envs : envs;
  const environmentDraft = () => environmentDraftsFor(store).get(projectSessionKey(root, locator));
  const current = () => position.value === page && !isHome.value && !projectTransitionPending.value;
  return {
    owner, revision: remote ? online.execution.view?.assets.version ?? "" : workspace.revision,
    writable: remote ? onlineDirectory.writable.value && !onlineDirectory.structurePending.value && !online.execution.directoryDraftConflict
      : !workspace.readOnly && !workspace.hasPendingDiskRefresh(),
    environmentId: footerEnvironment.value?.value ?? undefined,
    async read() {
      if (!current()) throw Error("container-conflict");
      if (!remote) return apicc.directoryInspect(copySettings({ root, locator }));
      const project = online.execution.confirmedProject();
      if (!project || !online.execution.view || project.id !== locator.projectId || onlineDirectory.key.value !== JSON.stringify(online.execution.context)) throw Error("container-conflict");
      return { project, revision: online.execution.view.assets.version };
    },
    async write(path, value, snapshot) {
      if (!current()) throw Error("container-conflict");
      const draft = environmentDraft();
      const sentCells = new Map<string, string | undefined>();
      if (value.baseUrls) {
        for (const env of snapshot.project.environments) {
          if (env.baseUrls[path] === value.baseUrls[env.id]) continue;
          const open = draft?.environments.get(env.id);
          if (open && (open.feedback.pending || open.feedback.conflict || open.baseUrls[path] !== open.confirmedBaseUrls[path])) throw Error("container-env-draft");
          sentCells.set(env.id, open ? open.baseUrls[path] : env.baseUrls[path]);
        }
      }
      if (remote) {
        if (!onlineDirectory.writable.value || online.execution.view?.assets.version !== snapshot.revision || online.execution.hasProjectUpdates) throw Error("container-conflict");
        const candidate = copySettings(snapshot.project);
        applyContainerValue(candidate, path, value);
        await online.execution.saveProject(candidate, "directory");
        const receipt = online.execution.view?.assets.version;
        if (!current() || !receipt || BigInt(receipt) < BigInt(snapshot.revision) ||
            (receipt === snapshot.revision && !sameProjectSaveValue(candidate, snapshot.project))) throw Error("version_conflict");
        if (current()) online.refreshAppliedProjectTree();
      } else {
        await apicc.containerSettingsSave(copySettings({ root, locator, path, value, revision: snapshot.revision }));
        if (workspace.root === root) await refreshLocalProject();
      }
      // The environment editor may have opened or changed while the write was in flight.
      if (value.baseUrls) {
        const latest = environmentDraft();
        for (const [id, sent] of sentCells) {
          const open = latest?.environments.get(id);
          if (!open || open.feedback.conflict) continue;
          const url = value.baseUrls[id];
          const applyCell = (cells: Record<string, string>) => {
            if (url === undefined) delete cells[path];
            else cells[path] = url;
          };
          if (!open.feedback.pending) applyCell(open.confirmedBaseUrls);
          if (open.baseUrls[path] !== sent && open.baseUrls[path] !== url) {
            open.conflictFields = { variables: false, baseUrls: true };
            open.feedback.conflict = {
              reason: "changed", name: open.name, moduleUrlName: value.name,
              restore: () => {
                applyCell(open.confirmedBaseUrls);
                applyCell(open.baseUrls);
                open.conflictFields = undefined;
                open.feedback.conflict = undefined;
              },
            };
          } else if (!open.feedback.pending) {
            applyCell(open.baseUrls);
          }
        }
      }
    },
    environment(id, header) {
      if (!current()) return;
      page.environmentPane = id;
      page.environmentHeader = header ?? null;
      const draft = environmentDraft();
      if (draft) draft.pane = id;
      view.value = "envs";
    },
  };
}), () => reportError(t("workbenchPosition.unavailable")));
const assetDirectory = computed(() => directoryEntries(onlineMode.value ? onlineDirectoryRoot.value :
  selectedProjectLocator.value && workspace.findProject(selectedProjectLocator.value), navContext.value?.project.projectId ?? ""));
async function visitMemberApi(id:string) {
  const entry=assetDirectory.value.find(item=>item.type==="api"&&item.id===id);
  if(!entry||!onlineMode.value||projectTransitionPending.value||!navContext.value)
    return reportError(t("workbenchPosition.unavailable"));
  const origin=currentPlace.value;
  if(origin)travel.value.observe(origin);
  onlineAssetsOpen.value=false;
  view.value="api";
  await onSelect(entry.node);
}
async function visitAssetOwner(key:string) {
  const entry = assetDirectory.value.find(e=>e.key===key);
  if (!entry || !navContext.value || projectTransitionPending.value) return reportError(t("workbenchPosition.unavailable"));
  const owner = onlineMode.value ? onlineProjectAdapter.assetDrafts : localAssetSessions.forKey(localProjectToolsKey.value);
  travel.value.observe(projectAssetPlace(owner,t));
  if (onlineMode.value) onlineAssetsOpen.value=false;
  else closeLocalTool();
  view.value="api";
  if(entry.type==="api") await onSelect(entry.node);
  else openContainerSettings(entry.node);
}
function openContainerSettings(node: TreeNodeDTO) {
  const root = onlineMode.value ? onlineDirectoryRoot.value : selectedProjectLocator.value && workspace.findProject(selectedProjectLocator.value);
  const target = directoryEntries(root, navContext.value?.project.projectId ?? "").find(entry => entry.key === node.key);
  if (!target || target.type === "api") return reportError(t("workbenchPosition.unavailable"));
  if (directoryOverlay.value) directoryOpen.value = false;
  settings.visit(target.path);
}
function casePlace(locator: ApiLocator, item?: { caseId: string; scope: string }): Place {
  const ctx = navContext.value!;
  const api = currentEditor.value.sessions[apiSessionKey(ctx.root,locator)]?.api;
  const name = item && api?.cases.find(c => c.id === item.caseId && c.scope === item.scope)?.name;
  return { view: "test", pane: "api-cases", title: [api?.contract.metadata.name || t("nav.cases"), name].filter(Boolean).join(" · "),
    locator, item, evidenceRow: item && position.value.evidenceRows[evidenceRowKey(locator, item)], search: position.value.testSearch["api-cases"] };
}
const currentPlace = computed<Place | null>(() => {
  const p = position.value, ctx = navContext.value, onlineHere = onlineMode.value;
  if (isHome.value || !ctx || projectTransitionPending.value) return null;
  const view = p.view, title = t("nav." + view);
  const design = currentDesign.value, tests = currentTesting.value;
  switch (view) {
    case "wf": {
      if (!design.locator || !design.workflow) {
        const { workflowSearch, workflowUsages, workflowListScroll } = p;
        return { view, title, workflowList: { workflowSearch, workflowUsages, workflowListScroll } };
      }
      if (design.root !== ctx.root || !sameProjectLocator(ctx.project,design.locator)) return null;
      const report = p.workflowReport || undefined;
      if (report && !reportForWorkflow(p,report,design.locator.workflowId)) return null;
      return { view, id: design.locator.workflowId, title: (report ? t("nav.result") + " · " : "") + design.workflow.name,
        node: design.selectedNode, edge: design.selectedEdge, viewport: { ...design.viewport }, report, jumped:p.reportJump };
    }
    case "api": {
      if (settings.active.value) return settings.place(settings.active.value);
      const draft=onlineHere && onlineDirectory.showingDraft.value && onlineDirectory.draft.value;
      if (draft) return {view,pane:"draft",id:draft.id,title:draft.name||t("nav.request"),apiSubView:p.apiSubView,section:p.requestSection};
      const tab = requestTabs.tabs[p.apiRequestId];
      const id = onlineHere ? p.apiPath : tab?.tabId;
      const api = onlineHere ? findOnlineDirectoryNode(onlineDirectoryRoot.value, n => n.kind === "api" && n.id === id)?.label :
        tab?.source.kind === "asset" ? editor.sessions[apiSessionKey(ctx.root, tab.source.locator)]?.api.contract.metadata.name : tab ? t("nav.request") : "";
      const focus=responseFocus.value;
      return { view, title: focus ? (api||title)+" · "+t("requestWorkbench.responseContract") : api || title, id: id || undefined,
        ...(focus?{pane:"responses",responseId:focus.response,responseVersion:responseVersion(focus.owner,focus.response)}:{}), apiSubView: p.apiSubView, section: p.requestSection };
    }
    case "test": {
      const pane = onlineHere ? p.onlineTestPane === "cases" ? "api-cases" : p.onlineTestPane : p.localStressOpen ? "stress" : moduleMemory.test.pane;
      if (pane === "api-cases") {
        const loc = onlineHere ? p.onlineCaseApi && JSON.parse(p.onlineCaseApi) as ApiLocator : testApiTarget.value;
        if (loc && sameProjectLocator(loc,ctx.project)) {
          if (currentEditor.value.activeKey !== apiSessionKey(ctx.root,loc)) return null;
          const current = currentEditor.value;
          const tab = !onlineHere && current.activeKey ? debug.requestTabForSession(current.activeKey) : null;
          const selection = tab ? debug.requestTabState(tab).selectedCase : currentCases.value.selectedCase;
          const rows = current.api?.cases;
          const row = rows?.find(c => c.id === selection?.caseId && c.scope === selection.scope) ?? rows?.[0];
          return casePlace(loc,row && { caseId:row.id,scope:row.scope });
        }
      }
      const asset = pane === "datasets" ? tests.dataset : pane === "suites" ? tests.suite : null;
      const id = pane === "stress" ? onlineHere ? p.onlineStressPlanId : p.localStressDraft : asset?.id;
      return { view, pane, title: asset?.name || t("nav." + pane), id: id || undefined, search: pane === "stress" ? undefined : p.testSearch[pane] };
    }
    case "envs": return { view, title: p.environmentTitle || t("nav.gvars"), id: p.environmentPane || "gvars" };
    case "run": {
      const { localRecord, onlineRecord, launchTarget, launchSearch, recordQuery,recordFilter,recordKind,recordLocation,recordFrom,recordTo,recordScrollTop, scheduleId, scheduleSearch, scheduleFilter,
        scheduleListScroll, scheduleDetailScroll, scheduleHistory, notification, runPane: pane } = p;
      const id = pane === "records" ? JSON.stringify(onlineHere ? onlineRecord : localRecord)
        : pane === "notifications" ? notification?.eventId : pane === "schedules" ? scheduleId : launchTarget?.id;
      const plan = onlineHere && pane === "schedules" && online.schedules.selected?.id === scheduleId ? online.schedules.selected : undefined;
      return { view, pane, id, title: [t("nav." + pane), plan?.name].filter(Boolean).join(" · "), run: { localRecord, onlineRecord, launchTarget, launchSearch, recordQuery,recordFilter,recordKind,recordLocation,recordFrom,recordTo,recordScrollTop,
        scheduleId, scheduleSearch, scheduleFilter, scheduleListScroll, scheduleDetailScroll, scheduleHistory, notification } };
    }
  }
});
async function startWorkflow() {
  const owner=position.value;
  await navigation.go(-1,{view:"wf",title:t("nav.wf")});
  if (position.value!==owner || view.value!=="wf") return;
  await nextTick();
  document.querySelector<HTMLButtonElement>('[data-testid="wf-open-create"]')?.click();
}
provide<import("./execution/launch.js").OpenLaunchTarget>("openLaunchTarget",async(kind,id,choice)=>{
  if(!navContext.value || !id || navigation.busy.value || (view.value!=="run" && !(view.value==="wf" && kind==="case"))) return;
  if(kind==="case" && choice) {
    if(!sameProjectLocator(navContext.value.project,choice.locator)) return;
    const item={caseId:choice.caseId,scope:choice.scope};
    await navigation.go(-1,{...casePlace(choice.locator,item),search:""});
  } else if(kind==="workflow") await navigation.go(-1,{view:"wf",id,title:t("nav.wf")});
  else if(kind==="stress" || kind==="suite") await openUsage(kind,id,"launch");
});
provide("aiDatasetSource", {
  choices() {
    const locator = onlineMode.value ? onlineProjectAdapter.locator() : selectedProjectLocator.value;
    const host = onlineMode.value ? onlineProjectAdapter.workspace : workspace;
    const project = locator && host.findProject(locator);
    const list: Array<{label:string; locator:ApiLocator}>=[];
    const collect=(rows: LocalTreeNodeDTO[], trail:string[])=>{
      for(const row of rows) {
        if(row.kind==="api") {
          if (row.protocol==="http") list.push({label:[...trail, [row.method,row.label].filter(Boolean).join(" ")].join(" / "),locator:row.locator});
        } else if(row.children?.length)collect(row.children,[...trail,row.label]);
      }
    };
    if(project)collect(project.children??[],[]);
    return list;
  },
  async start(locator:ApiLocator){
    const tests=currentTesting.value, owner=position.value, origin=tests.view;
    const context=navContext.value;
    if(!context || !sameProjectLocator(context.project,locator))return;
    const source=onlineMode.value ? online.execution.context && {kind:"online" as const,context:online.execution.context}
      : {kind:"local" as const, project:context.project};
    const valid=()=>position.value===owner && !isHome.value && currentTesting.value===tests && tests.current &&
      tests.view===origin && view.value==="test" && !tests.busy && !tests.readOnly && !tests.transitioning &&
      (onlineMode.value ? position.value.onlineTestPane : moduleMemory.test.pane)==="datasets";
    if(source && valid())await ai.prepareDataset(locator,source,valid);
  }
});
provide("aiDatasetDraft",async(data:ReturnType<typeof import("../../shared/ai/generation.js").materialize>)=>{
  const tests=currentTesting.value, owner=position.value;
  if(!navContext.value||navigation.busy.value||view.value!=="test"||tests.busy||tests.readOnly||tests.transitioning)return false;
  const samePane=(onlineMode.value ? position.value.onlineTestPane : moduleMemory.test.pane)==="datasets";
  let created=false;
  // The picker and the new dataset are one visit, even if opening the
  // dataset pane temporarily selects its last item.
  await navigation.visit(async valid=>{
    if (!samePane && !await restorePlace({view:"test",pane:"datasets",title:t("testing.datasets")},valid)) return false;
    const activePane=onlineMode.value ? position.value.onlineTestPane : moduleMemory.test.pane;
    if(!valid()||position.value!==owner||currentTesting.value!==tests||view.value!=="test"||activePane!=="datasets"||tests.busy||tests.readOnly||tests.transitioning)return false;
    const names = [...(tests.view?.datasets ?? []).map(item=>item.name),
      ...tests.otherDrafts().filter(item=>item.kind==="dataset").map(item=>item.asset.name)];
    if (tests.dataset) names.push(tests.dataset.name);
    if(!await tests.newDataset(nextDatasetName(t("generation.newDataset"),names))||!valid()||position.value!==owner||!tests.dataset)return false;
    Object.assign(tests.dataset,data);
    created=true;
    return true;
  });
  return created;
});
provide("importTestDataset",async()=>{
  if(!navContext.value || view.value!=="test" || navigation.busy.value)return;
  const owner=position.value;
  try{
    await navigation.go(-1,{view:"test",pane:"datasets",title:t("testing.datasets")});
    if(position.value!==owner || view.value!=="test")return;
    const tests=currentTesting.value;
    if(tests.dirty || tests.busy || tests.readOnly || !await tests.newDataset(t("testing.newDataset")) || position.value!==owner)return;
    await nextTick();
    const exchange=document.querySelector<HTMLDetailsElement>('[data-testid=dataset-panel] details.exchange');
    if(exchange){exchange.open=true;exchange.querySelector<HTMLInputElement>('input[type=file]')?.focus()}
  }catch(e){reportError(e)}
});
provide<import("../../shared/testing.js").OpenTestUsage>("openTestUsage",async (kind,id,item)=>{
  if(!navContext.value || !id || view.value!=="test" || navigation.busy.value)return;
  if(kind==="case"){
    if(item && sameProjectLocator(navContext.value.project,item.locator))await navigation.go(-1,{...casePlace(item.locator,item),search:""});
  }else await openUsage(kind,id,"dataset");
});
async function openUsage(kind:"suite"|"stress", id:string, source:string, index?:number|string, phase?:string) {
  const ctx = navContext.value, owner = position.value;
  if (!ctx || !id || navigation.busy.value) return;
  const request=++testStressIntent;
  const active=()=>request===testStressIntent && position.value===owner && (source==="dataset" ? view.value==="test" : source==="launch" ? view.value==="run" && owner.launchTarget?.id===id : view.value==="wf" && !currentDesign.value.workflow);
  let target = id;
  try {
    if (kind==="suite" && typeof index==="string") {
      const tests=currentTesting.value;
      const saved=tests.view?.suites.find(suite=>suite.id===id);
      const parked=tests.otherDrafts().find(row=>row.kind==="suite" && row.asset.id===id)?.asset;
      const suite=tests.suite?.id===id ? tests.suite : parked ?? saved;
      if (!suite || !("selection" in suite) || suite.selection.kind!=="explicit")
        return reportError(t("workbenchPosition.unavailable"));
      index=suiteUsageIndex(suite.selection.entries,index,source);
      if (index<0) return reportError(t("workbenchPosition.unavailable"));
    }
    if (kind==="stress" && !onlineMode.value) {
      const store = stress.value;
      await openStressLibrary(ctx.project);
      if (!active() || store!==stress.value) return;
      await store.openPlan(id);
      if (!active() || store!==stress.value) return;
      if (store.savedPlanId!==id) return reportError(t("workbenchPosition.unavailable"));
      target = store.planDraftKey;
    }
    const pane = kind==="suite" ? "suites" : "stress";
    await navigation.go(-1,{view:"test",pane,id:target,title:t("nav."+pane)});
    if (position.value!==owner || view.value!=="test") return;
    await nextTick();
    const site = phase ?? index;
    if (kind==="stress") {
      position.value.stressSection=phase?"settings":"configuration";
      await nextTick();
    }
    if (site===undefined) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>("[data-usage]")).find(el=>
      el.dataset.usage===String(site) && el.dataset.source===source && !el.closest('[style*="display: none"]'));
    if (!row) return reportError(t("workbenchPosition.unavailable"));
    const fold=row.closest("details");
    if (fold) fold.open=true;
    row?.focus({preventScroll:true});
    row?.scrollIntoView?.({block:"center"});
  } catch(error) { if (owner===position.value) reportError(error); }
}
async function restorePlace(target: Place, valid: () => boolean) {
  const ctx = navContext.value, p = position.value;
  if (!ctx || !valid() || projectTransitionPending.value) return false;
  const { view: dest, pane, id } = target;
  if(pane==="revision-candidate"){
    if (!p.revisionCandidate) return false;
    showRevisions();
    return !!revisionFocus.value;
  }
  if(pane==="responses" && !responseAvailable(target))return false;
  if(pane!=="assets") {
    if (localTool.value==="assets") closeLocalTool();
    onlineAssetsOpen.value=false;
  }
  if (dest === "wf") {
    p.reportJump = false;
    const design = currentDesign.value;
    if (target.report && (!id || !await restoreWorkflowReport(p,target.report,id,apicc,ctx.project,
      onlineMode.value ? online.execution : null, valid) || !valid())) return false;
    if (id) {
      if (!await design.visit(ctx.root, { ...ctx.project, workflowId: id }, valid, target.node ?? undefined) || !valid()) return false;
      design.selectedNode = target.node ?? null;
      design.selectedEdge = target.edge ?? null;
      if (target.viewport) design.viewport = { ...target.viewport };
    } else if (!design.shelve()) return false;
    if (!id && target.workflowList) Object.assign(p, target.workflowList);
    p.workflowReport = target.report ?? "";
    view.value = dest;
  } else if (dest === "api") {
    if (!onlineMode.value && pane === "mock") {
      if (id !== localProjectToolsKey.value || !mockDrafts.get(id)?.changed) return false;
      await openLocalTool("mock");
      return valid();
    }
    if (!onlineMode.value && pane === "sync-source" && id) {
      await nextTick();
      if (!valid() || !synchronization.revealLocalDraft(ctx.root,ctx.project,id)) return false;
      openSyncPanel();
      return true;
    }
    if (!onlineMode.value && pane === "network") {
      return id === localProjectToolsKey.value && !!networkDrafts.get(id)?.dirty && !!topBar.value?.openNetwork();
    }
    if (pane === "assets") {
      const owner = onlineMode.value ? onlineProjectAdapter.assetDrafts : localAssetSessions.forKey(localProjectToolsKey.value);
      if (!selectAssetLink(owner, id)) return false;
      if (onlineMode.value) onlineAssetsOpen.value = true;
      else await openLocalTool("assets");
      return valid();
    }
    if (pane === "container") return !!id && await settings.open(id, target.settingsSection, undefined, valid);
    if (target.debugReading && !onlineMode.value) {
      const reading=target.debugReading;
      await debugHistory.openRecord(reading.id,valid);
      const record=debugHistory.selected?.record;
      if (!valid() || record?.historyId!==reading.id ||
          !record.result.exchanges.some(exchange=>exchange.order===reading.exchange)) return false;
    }
    if (onlineMode.value && pane==="draft") {
      if (!id || !onlineDirectory.activateDraft(id)) return false;
    } else if (onlineMode.value && id) {
      const token = id.match(/\/apis\/([^/]+)\/api\.yaml$/)?.[1];
      const candidates = directoryEntries(onlineDirectoryRoot.value, ctx.project.projectId).filter(e=>e.type==="api" && e.id===token);
      const node = findOnlineDirectoryNode(onlineDirectoryRoot.value, n => n.kind === "api" && n.id === id) ??
        (candidates.length===1 ? candidates[0]?.node : undefined);
      if (node?.source !== "online" || node.kind !== "api") return false;
      await onSelect(node);
      if (!valid() || position.value.apiPath !== node.id) return false;
    } else if (id) {
      const tab = requestTabs.tabs[id];
      if (!tab || ctx.root !== tab.root || !sameProjectLocator(ctx.project,tab.project)) return false;
      await activateRequestTab(id, false, valid);
      if (!valid() || requestTabs.activeId !== id) return false;
      p.apiRequestId = id;
    }
    view.value = dest;
    p.containerPath = "";
    if(pane==="responses"){
      if(!responseAvailable(target)||!selectContract(target.responseId))return false;
    }else p.contractFocus=null;
    p.apiSubView = target.apiSubView ?? "debug";
    p.requestSection = target.section ?? "params";
  } else if (dest === "test") {
    const previous=target.locator;
    if(previous && sameProjectLocator(ctx.project,previous)){
      const tree=onlineMode.value ? onlineDirectoryRoot.value : workspace.findProject(ctx.project);
      const candidates=directoryEntries(tree,ctx.project.projectId).filter(e=>e.type==="api" && e.id===previous.apiId);
      if(candidates.length===1){
        const [collectionId,...folderIds]=candidates[0]!.parent.split("/");
        if(collectionId)target={...target,locator:{...previous,collectionId,folderIds}};
      }
    }
    if (target.locator && !target.item) {
      if (!sameProjectLocator(ctx.project,target.locator)) return false;
      if (onlineMode.value) {
        if (!await onlineAssetsView.value?.restoreCase(target.locator,undefined,valid)) return false;
      } else {
        if (!findLocalNodeByKey(localTreeNodeKey({source:"local",kind:"api",locator:target.locator}))) return false;
        await loadApiIntoEditor(target.locator,valid);
        if (!valid()) return false;
        moduleMemory.test.apiLocator = target.locator;
        moduleMemory.test.pane = "api-cases"; moduleMemory.touch(); p.localStressOpen = false;
        view.value = "test";
      }
    } else if (target.locator && target.item) {
      if (!sameProjectLocator(ctx.project,target.locator)) return false;
      if (onlineMode.value) {
        if (!await onlineAssetsView.value?.restoreCase(target.locator, target.item, valid)) return false;
      } else {
        const { collectionId, apiId, folderIds } = target.locator;
        if (!await locateExecutionEvidence({ projectId:ctx.project.projectId, definitionRevision:"", locator:{ collectionId, apiId, folderIds, ...target.item } })) return false;
      }
      const key = evidenceRowKey(target.locator, target.item);
      if (target.evidenceRow) p.evidenceRows[key] = { ...target.evidenceRow }; else delete p.evidenceRows[key];
    } else {
      if ((pane === "suites" || pane === "datasets") && id && !await currentTesting.value.select(pane === "suites" ? "suite" : "dataset", id)) return false;
      if (!valid()) return false;
      if (onlineMode.value) {
        if (pane === "stress" && (!await onlineAssetsView.value?.restoreStress(id ?? "") || !valid())) return false;
        p.onlineTestPane = pane === "scenario" || pane === "stress" || pane === "datasets" || pane === "suites" ? pane : "cases";
      } else {
        if (pane === "stress") {
          if (!stress.value.planCurrent()) await openStressLibrary(ctx.project);
          if (!valid() || !stress.value.restoreDraft(id ?? "")) return false;
          p.localStressDraft = id ?? "";
          p.localStressOpen = true;
        }
        else { p.localStressOpen=false; moduleMemory.test.pane = pane === "suites" || pane === "datasets" || pane === "scenario" ? pane : "api-cases"; moduleMemory.touch(); }
      }
      view.value = dest;
    }
    if (pane === "api-cases" || pane === "scenario" || pane === "datasets" || pane === "suites") {
      p.testSearch[pane] = target.search ?? "";
    }
  } else if (dest === "run" && target.run) {
    if (onlineMode.value && pane === "notifications" && onlineAssetsView.value?.canReturn &&
        target.run.notification?.eventId === online.schedules.returnTo?.position.eventId) {
      await onlineAssetsView.value.backToNotification();
      return valid() && p.runPane === "notifications";
    }
    if (onlineMode.value) {
      online.schedules.navigationIntent++;
      if (pane==="notifications" || !online.schedules.returnTo ||
          online.schedules.returnTo.context.scope.projectId===ctx.project.projectId)
        online.schedules.returnTo = null;
      online.schedules.paneRequest = null;
      if (pane === "notifications") online.schedules.restorePosition = target.run.notification;
    }
    Object.assign(p, JSON.parse(JSON.stringify(target.run)));
    p.recordListOnly = !p.onlineRecord; p.revealingRecord = false;
    p.runPane = pane === "schedules" || pane === "notifications" || pane === "records" ? pane : "launch";
    if (view.value === "run" && pane === "records") p.recordRestore++;
    if (onlineMode.value && pane === "schedules") p.scheduleRestore++;
    view.value = dest;
  } else {
    if (id) {
      const store = onlineMode.value ? onlineProjectAdapter.envs : envs;
      const draft = environmentDraftsFor(store).get(projectSessionKey(ctx.root, ctx.project));
      if (!draft || (id !== "gvars" && id !== "gparams" && !draft.environments.has(id))) return false;
      draft.pane = id;
      p.environmentPane = id;
    }
    view.value = dest;
  }
  await nextTick();
  if (target.debugReading && valid() && onlineMode.value)
    return !!await onlineAssetsView.value?.reopenHistory(target.debugReading.id) && valid();
  if (target.debugReading && valid() && !onlineMode.value) {
    const reading=target.debugReading;
    openDebugHistory();
    await debugReader.value?.returnToRecord(reading);
  }
  return valid() && dest === view.value;
}
const navigation = useNavigation(position, currentPlace, restorePlace, place => reportError(t(place?.report ? "wf.report.unavailableVisit" : "workbenchPosition.unavailable")));
const travel = navigation.active;
// Retain the approved navigation only, never the report or a new request.
const analysisOrigin = shallowRef<{
  key: string; result: typeof ai.businessResult; mode: "locating" | "embedded" | "departed";
  destination?: string;
  anchor: () => number;
  access: () => boolean; depart: () => boolean;
}>();
function rememberAnalysis(id: string, index?: number) {
  const here = currentPlace.value, owner = position.value;
  if (!here) return;
  const visit = ai.rememberAnalysisReturn(id, (source, reports) => {
    const access = source.kind === "online" ? reports.map(report =>
      online.execution.captureHistoryAccess(report.kind === "online" ? report.runId : undefined)) : [];
    return () => position.value === owner && !isHome.value && (source.kind === "online"
      ? onlineMode.value && access.every(check => check())
      : !!selectedProjectLocator.value && sameProjectLocator(selectedProjectLocator.value, source.project) && !localContext().readOnly);
  }, index);
  if (visit) analysisOrigin.value = { ...visit, key: placeKey(here), anchor: travel.value.anchor(), result: ai.businessResult, mode: "locating" };
}
watch(() => currentPlace.value && placeKey(currentPlace.value), () => ai.interruptAnalysisReturn(), { flush: "sync" });
watch(() => analysisOrigin.value?.access(), allowed => {
  const source = analysisOrigin.value;
  if (allowed !== false || !source) return;
  analysisOrigin.value = undefined;
  if (ai.businessResult === source.result) ai.dismissSuggestions();
}, { flush: "sync" });
watch([currentPlace, () => ai.businessResult, () => ai.drawerOpen, navigation.busy], ([here, result, open, moving]) => {
  const source = analysisOrigin.value;
  if (!source) return;
  if (result !== source.result || !result) {
    analysisOrigin.value = undefined;
    return;
  }
  // A return belongs only to the visit we opened. An unrelated tab or
  // resource must not inherit the old report, even within the same project.
  if (moving) return;
  const key = here && placeKey(here);
  const atOrigin = key === source.key && source.anchor() >= 0 && source.anchor() === travel.value.index.value;
  if ((source.mode === "embedded" && !open && key !== source.key) ||
      (source.mode === "departed" && key !== source.destination && !atOrigin)) {
    analysisOrigin.value = undefined;
    ai.dismissSuggestions();
    return;
  }
  if (source.mode !== "locating") return;
  // An embedded control closes the drawer itself. Retain both the report
  // guard and the permission watcher on this same-page visit.
  if (!open) source.mode = "embedded";
  else if (here && placeKey(here) !== source.key) {
    if (!source.depart()) { ai.staleReport(); return; }
    source.mode = "departed";
    source.destination = placeKey(here);
    ai.drawerOpen = false;
  }
}, { flush: "post" });
watch(navigation.busy, busy => {
  const source = analysisOrigin.value;
  if (busy || !source || source.mode !== "departed" || ai.drawerOpen || source.result !== ai.businessResult) return;
  const atOrigin = () => analysisOrigin.value === source && source.anchor() >= 0 &&
    source.anchor() === travel.value.index.value && !!currentPlace.value && placeKey(currentPlace.value) === source.key;
  if (atOrigin()) void ai.returnToAnalysis(atOrigin);
}, { flush: "post" });

const backProject=computed(()=>{
  const ref=stressSource.value;
  if (!ref || tabs.activeTabId!==ref.target || position.value!==ref.owner || !currentPlace.value ||
      ref.anchor()<0 || ref.anchor()>travel.value.index.value || positions.get(ref.id)?.position!==ref.source) return;
  return tabs.tabs.find(item=>item.tabId===ref.id);
});
watch(()=>tabs.activeTabId,id=>{ if (id!==stressSource.value?.target) stressSource.value=undefined; });
// Explicit cross-project notification jumps carry one checked origin. Ordinary tab changes never join trails.

const notificationVisits = new WeakMap<object,()=>number>();
const originIndex = computed(() => {
  if (backProject.value) return stressSource.value!.anchor();
  if (!onlineMode.value || view.value !== "run" || !onlineAssetsView.value?.canReturn) return -1;
  const source = online.schedules.returnTo;
  if (!source || position.value.runPane === "notifications") return -1;
  if (source.context.scope.projectId === online.execution.context?.scope.projectId) return -1;
  // The target project may show its old pane and an empty record while loading.
  // Anchor the source directly before the requested job or schedule, never those transient panes.
  const anchored = notificationVisits.get(source);
  if (anchored) {
    const index = anchored();
    return index <= travel.value.index.value ? index : -1;
  }
  const target = source.destination;
  const entries = travel.value.entries;
  for (let i = travel.value.index.value; i >= 0; i--) {
    const entry = entries[i]!;
    const record = entry.run?.onlineRecord;
    if (entry.view !== "run") continue;
    if (!target || ("scheduleId" in target
      ? entry.pane === "schedules" && entry.run?.scheduleId === target.scheduleId
      : entry.pane === "records" && record && "jobId" in record && record.jobId === target.jobId && record.executionId === target.executionId)) {
      notificationVisits.set(source,travel.value.anchor(i));
      return i;
    }
  }
  return -1;
});
const navEntries = computed(() => {
  if (originIndex.value < 0) return travel.value.entries;
  const items = travel.value.entries.slice();
  items.splice(originIndex.value,0,backProject.value ? {view:"test",title:backProject.value.projectName} : {view:"run",pane:"notifications",title:t("nav.notifications")});
  return items;
});
function historyGo(index:number) {
  const origin = originIndex.value;
  if (origin>=0 && index===origin && backProject.value) return tabs.activateTab(backProject.value.tabId).catch(reportError);
  if (origin >= 0 && index === origin) return onlineAssetsView.value?.backToNotification();
  return navigation.go(origin >= 0 && index > origin ? index - 1 : index);
}

// The tray is a projection of the live stores. It never owns a second copy of the edits.
const unsaved = computed<DraftLink[]>(() => {
  const ctx = navContext.value;
  if (!ctx || isHome.value) return [];
  const { project, root } = ctx, result: DraftLink[] = [];
  const page = position.value;
  if (page.revisionCandidate) result.push({
    key: "revision-candidate", place: {view:"api",pane:"revision-candidate",title:t("nav.revisionCandidate")},
    status:t("tabs.draft"), discardState:()=>page.revisionCandidate, discard:()=>{page.revisionCandidate=null;},
  });
  result.push(...projectAssetLinks(onlineMode.value ? onlineProjectAdapter.assetDrafts : localAssetSessions.forKey(projectSessionKey(root,project)), t));
  const design = currentDesign.value;
  const status = (saving: boolean, conflict: unknown, failure?: unknown) =>
    saving ? t("nav.saving") : conflict ? t("nav.conflict") : failure ? t("nav.failure") : undefined;
  for (const tab of settings.list.value) if (settingsDirty(tab)) result.push({
    key: "container:" + tab.path, place: settings.place(tab), status: status(tab.saving, tab.conflict, tab.error) || t("tabs.draft"),
    blocked: tab.saving, discardState: () => tab, discard: () => settings.close(tab, true),
  });
  if (design.dirty && design.workflow && design.locator && design.root === root && sameProjectLocator(project,design.locator)) {
    const id = design.locator.workflowId;
    result.push({ key:"wf:"+id, place:{ view:"wf", title:design.workflow.name, id, node: design.selectedNode, viewport:design.viewport },
      status:status(design.saving,design.diskConflict), blocked:design.saving || !!design.diskConflict,
      discardState: () => [design.loadEpoch, design.snapshot, design.workflow, design.propertyDrafts],
      discard: () => {
        if (design.workflowId !== id || design.saving || design.diskConflict) return;
        design.propertyDrafts = {};
        design.workflow = JSON.parse(design.snapshot);
        design.past = []; design.future = []; design.validationErrors = []; design.warnings = [];
        if (!design.workflow?.nodes.some(node => node.id === design.selectedNode)) design.selectedNode = null;
        if (!design.workflow?.edges.some(edge => edge.id === design.selectedEdge)) design.selectedEdge = null;
      } });
  }
  for (const saved of design.shelved(root, project)) {
    const id = saved.locator.workflowId;
    result.push({ key:"wf:"+id, place:{ view:"wf", title:saved.workflow.name, id, node:saved.node, viewport:saved.viewport },
      blocked: saved.conflict, status: status(false, saved.conflict),
      discardState: () => saved, discard: () => design.discardShelved(root, saved.locator) });
  }
  const environmentStore = onlineMode.value ? onlineProjectAdapter.envs : envs;
  for (const row of unsavedEnvironments(environmentStore,root,project)) {
    const { pending, conflict, error } = row.feedback;
    result.push({ key:"env:"+row.id, place:{ view:"envs", id:row.id, title:row.name ?? t("nav."+row.id) },
      blocked:pending || !!conflict, status:status(pending,conflict,error), discardState:row.discardState, discard:() => {
        row.discard(); row.feedback.saved = false; row.feedback.error = null; row.feedback.failure = undefined;
      } });
  }
  if (onlineMode.value) {
    // Saved API editors live in per-path online buffers, independently of the
    // adapter's case editor and the new-request drafts. Include inactive tabs.
    const context = onlineDirectoryContext.value;
    const session = context && online.sessions[context.scope.workspaceId];
    if (context && session && context.ownerId === session.ownerId && !online.execution.projectAccessLost && !online.sessionLocked) {
      for (const [path, buffer] of Object.entries(session.buffers)) {
        if (!path.startsWith(context.scope.projectId + "/") || buffer.path !== path || buffer.kind !== "api"
          || !buffer.api || !hasOnlineEditorDrafts(buffer)) continue;
        result.push({ key:"online-api:" + path, place:{ view:"api", id:path, title:buffer.api.contract.metadata.name || t("nav.request") },
          status:status(buffer.loading || online.saving && online.editorPath === path, buffer.conflict) });
      }
    }
    for (const draft of onlineDirectory.draftsForScope.value) if (draft.dirty) {
      result.push({key:"online-request:"+draft.id,place:{view:"api",pane:"draft",id:draft.id,title:draft.name||t("nav.request")},
        status:status(draft.busy,draft.pending,draft.error),blocked:draft.busy||!!draft.pending});
    }
    const edits=planEdits(position.value);
    const confirmed=online.execution.confirmedProject() ?? online.execution.project;
    for (const item of edits.values()) {
      if (item.autoFill) continue;
      const saved=confirmed?.stressPlans?.find(plan=>plan.id===item.id);
      const conflict=!sameProjectSaveValue(saved,item.baseline);
      result.push({key:"stress:"+item.id, place:{view:"test",pane:"stress",id:item.id,title:item.name || t("nav.stress")},
        status:status(false,conflict,item.error), blocked:conflict || online.execution.running, discardState:()=>item, discard:()=>edits.delete(item.id)});
    }
    const selected = onlineAssetsView.value?.stressDraft;
    if (selected) result.push({key:"stress:"+selected.id,
      place:{view:"test", pane:"stress", id:selected.id, title:selected.name || t("nav.stress")},
      status:status(selected.saving,selected.conflict,selected.error), blocked:selected.saving || selected.conflict || online.execution.running,
      discardState:selected.discardState, discard:() => onlineAssetsView.value?.discardStress() });
  } else {
    const owner = projectSessionKey(root, project);
    const activity=synchronization.localProjectState(root,project);
    if (activity.dirty && syncScope.value?.kind==="local" && owner===localProjectToolsKey.value) {
      for (const [id, draft] of synchronization.sourceDrafts) {
        const name = draft.alias || (id==="new" ? t("sync.newSource")
          : syncModules.value.find(module=>module.id===draft.moduleId)?.name || id.slice(0,8));
        result.push({key:"sync-source:"+id,
          place:{view:"api",pane:"sync-source",id,title:t("sync.title")+" · "+name},
          blocked:activity.saving || activity.running, status:status(activity.saving,false) ?? t("workbench.projectTools"),
          discardState:()=>synchronization.sourceDrafts.get(id),
          discard:()=>{ synchronization.discardLocalProjectDrafts(root,project,id); },
        });
      }
    }
    const network = networkDrafts.get(owner);
    if (network?.dirty) result.push({ key:"network:" + owner, place:{view:"api", pane:"network", id:owner, title:t("quality.tabs.network")},
      discardState:()=>networkDrafts.get(owner), blocked:network.busy, status:status(network.busy, false) ?? t("settings.title"), discard:() => {
        networkDrafts.delete(owner);
        topBar.value?.discardNetwork();
      } });
    if (mockDrafts.get(owner)?.changed) result.push({ key:"mock:" + owner, place:{view:"api", pane:"mock", id:owner, title:t("mockPanel.title")},
      discardState:()=>mockDrafts.get(owner), blocked:mockSaves.has(owner), status:status(mockSaves.has(owner), false) ?? t("workbench.projectTools"), discard:() => {
        if (localTool.value === "mock") closeLocalTool();
        mockPanelMounted.value = false;
        mockDrafts.delete(owner);
      } });
    for (const draft of stress.value.projectDrafts(root, project)) {
      const store = stress.value;
      result.push({ key:"stress:"+draft.key, place:{ view:"test", pane:"stress", id:draft.key,title:draft.name || t("nav.stress") },
        blocked:draft.saving || store.running || store.planSaving || store.planDeleting || draft.conflict,
        discardState:()=>[store.planDrafts[draft.key], draft.key===store.planDraftKey && store.plan], status:status(draft.saving,draft.conflict), discard:() => store.discardDraft(draft.key) });
    }
  }
  const tests = currentTesting.value, asset = tests.dataset ?? tests.suite;
  if (tests.current && asset && tests.dirty) {
    const pane = tests.dataset ? "datasets" : "suites";
    const conflict = tests.diskConflict || tests.onlineConflict || tests.detached;
    result.push({ key:pane+":"+asset.id, place:{ view:"test", pane, id:asset.id, title:asset.name || t("nav."+pane) },
      discardState:()=>[asset, tests.snapshot, tests.invalidCells, tests.pendingDatasetColumns, tests.importText, tests.importFormat], status:status(tests.busy, conflict, tests.saveFailure), blocked:tests.busy || !!conflict || tests.projectReadOnly, discard:() => tests.discard() });
  }
  if (tests.current) for (const other of tests.otherDrafts()) {
    const pane = other.kind === "dataset" ? "datasets" : "suites";
    result.push({ key:pane+":"+other.asset.id, place:{ view:"test", pane, id:other.asset.id, title:other.asset.name || t("nav."+pane) },
      status:status(false, other.detached), blocked:other.detached || tests.projectReadOnly,
      discardState:()=>other.asset, discard:() => tests.discardDraft(other.key) });
  }
  const edit = currentEditor.value, group = currentCases.value;
  for (const [key, session] of Object.entries(edit.sessions)) {
    if (session.root !== root || !sameProjectLocator(project,session.locator)) continue;
    const base = JSON.parse(session.snapshot) as typeof session.api;
    const live = session.api.cases, pending = group.pendingDeletes[key] ?? [];
    const units = group.diskDraftUnits(key, session.generation);
    for (const row of [...live, ...base.cases.filter(old => !live.some(c => c.id === old.id && c.scope === old.scope))]) {
      const identity = { caseId: row.id, scope:row.scope };
      const unit = caseUnit(identity);
      const moves = pending.filter(item => item.kind === "scope-migration" && item.caseId === row.id && item.generation === session.generation);
      if (moves.some(move => move.scope === row.scope)) continue;
      const migration = moves.find(move => move.replacementScope === row.scope);
      const original = base.cases.find(old => old.id === row.id && old.scope === (migration?.scope ?? row.scope));
      const removed = !live.includes(row);
      if (!removed && !units.includes(unit) && JSON.stringify(original) === JSON.stringify(row)) continue;
      const link = casePlace(session.locator, removed && live[0] ? {caseId:live[0].id,scope:live[0].scope} : identity);
      const unresolved = onlineMode.value && online.execution.caseWritePending(session.locator, identity);
      const blocked = !!session.diskConflicts?.[unit] || group.savingKeys.includes(key) || unresolved;
      result.push({ key: JSON.stringify([key,unit]), place: { ...link, title:session.api.contract.metadata.name + " · " + row.name },
        status: unresolved ? t("nav.unconfirmed") : status(group.savingKeys.includes(key),session.diskConflicts?.[unit]) ?? (removed ? t("nav.removed") : undefined),
        discardState: () => [session.generation, session.snapshot, row, group.pendingDeletes[key],
          group.pendingRestoreFields[key], session.caseJsonDrafts?.get(unit), group.overrideDrafts],
        blocked, discard: () => {
          const i = live.findIndex(c => c.id === row.id && c.scope === row.scope);
          if (original) {
            const restored = JSON.parse(JSON.stringify(original));
            if (i < 0) live.splice(base.cases.indexOf(original),0,restored);
            else live.splice(i,1,restored);
          } else if (i >= 0) live.splice(i,1);
          group.resolveDiskDraft(key,unit);
          if (migration) group.resolveDiskDraft(key,caseUnit(migration));
          if (edit.activeKey === key && group.selectedCase && caseUnit(group.selectedCase) === unit) {
            const next = original ?? live[0];
            group.selectedCase = next ? { caseId:next.id,scope:next.scope } : null;
          }
        } });
    }
    if (JSON.stringify({ ...session.api,cases:[] }) !== JSON.stringify({ ...base,cases:[] })) {
      const tab = Object.values(requestTabs.tabs).find(tab => tab.root === root && tab.source.kind === "asset" && apiSessionKey(root,tab.source.locator) === key);
      if (tab) result.push({ key, place:{ view:"api", id:tab.tabId, title:session.api.contract.metadata.name }, status:status(false,session.diskConflicts?.asset) });
    }
  }
  for (const free of Object.values(edit.freeSessions)) {
    if (free.root === root && sameProjectLocator(free.project,project) && hasLocalEditorDrafts(free))
      result.push({ key:free.tabId, place:{view:"api",id:free.tabId,title:t("nav.request")} });
  }
  return result;
});
// Never retain live closures for an inactive owner. Re-resolve its editors after activation.
const draftLabels = shallowReactive(new Map<string,string[]>());
watch([()=>tabs.activeTabId,unsaved,projectTransitionPending],([id,items,pending])=>{
  if (id && !pending && !isHome.value) draftLabels.set(id,items.map(item=>item.place.title));
},{flush:"post",immediate:true});
watch(()=>tabs.tabs.map(tab=>tab.tabId),ids=>{
  for (const id of draftLabels.keys()) if (!ids.includes(id)) draftLabels.delete(id);
});
const reviewTabs = computed(()=>tabs.tabs.filter(tab=>closeReview.value?.tabId
  ? tab.tabId===closeReview.value.tabId
  : tabs.projectHasDrafts(tab.tabId) || tabs.projectSaving(tab.tabId) || (tab.tabId===tabs.activeTabId && unsaved.value.length)));
function otherDrafts(tab:ProjectTab) {
  if (tabs.isProtected(tab)) return [];
  if (isLocalProjectTab(tab)) return Object.values(requestTabs.tabs)
    .filter(item=>item.root===tab.workspaceRef.dir && sameProjectLocator(item.project,tab.projectLocator) && debug.isRequestTabRunning(item.tabId))
    .map(item=>requestCloseItem(item).name+" · "+t("requestTabs.stopOnClose"));
  const owner={...tab.workspaceRef,projectId:tab.projectId,ownerId:tab.workspaceRef.ownerId ?? online.sessionFor(tab.workspaceRef)?.ownerId};
  const names=online.schedules.draftNames(owner).map(name=>[t("nav.schedules"),name].filter(Boolean).join(" · "));
  if (onlineDirectory.tabHasDraft(owner)) names.push(t("nav.request"));
  const buffers=online.sessionFor(owner)?.buffers ?? {};
  if (!unsaved.value.some(item => item.key.startsWith("online-api:") && tab.tabId === tabs.activeTabId)
    && Object.entries(buffers).some(([path,buffer])=>path.startsWith(tab.projectId+"/") && hasOnlineEditorDrafts(buffer))) names.push(t("nav.api"));
  return names;
}
const reviewBusy = computed(()=>reviewTabs.value.some(tab=>tabs.projectSaving(tab.tabId)) ||
  (!!unsaved.value.some(item=>item.status===t("nav.saving")) && (!closeReview.value?.tabId || closeReview.value.tabId===tabs.activeTabId)));
async function reviewItem(tabId:string,item?:DraftLink,save=false) {
  if (reviewEdited.value) return;
  closeReview.value=undefined;
  try {
    if (tabs.activeTabId!==tabId || isHome.value) await tabs.activateTab(tabId);
    if (!item || tabs.activeTabId!==tabId) return;
    await navigation.go(-1,item.place);
    const live = unsaved.value.find(row=>row.key===item.key);
    if (!save || tabs.activeTabId!==tabId || !live || live.blocked || !currentPlace.value || placeKey(item.place)!==placeKey(currentPlace.value)) return;
    if (item.place.view==="wf") await currentDesign.value.save();
    else if (item.place.pane === "container" && settings.active.value) await settings.save(settings.active.value);
    else if (item.place.pane==="datasets" || item.place.pane==="suites") await currentTesting.value.save();
  } catch(error) { reportError(error); }
}
function confirmReviewDiscard(row: DraftLink) {
  if (reviewEdited.value) return;
  if (window.confirm(t("nav.discard",{name:row.place.title}))) discardItem(row);
}
function finishReview() {
  if (reviewBusy.value || !closeReview.value) return;
  const id=closeReview.value.tabId;
  closeReview.value=undefined;
  if (id) void tabs.closeTab(id).catch(reportError);
  else {
    // Ask main to check running work and any remaining edits again. No stale discard authorization.
    continuingExit=true;
    if (!apicc.requestWindowClose) {
      continuingExit = false;
      return;
    }
    void apicc.requestWindowClose().catch(error => {
      continuingExit = false;
      reportError(error);
    });
    window.setTimeout(()=>{continuingExit=false;},1000);
  }
}
watch([view,position], ([next,owner],[last,previous])=>{
  if (last==="test" && (next!==last || owner!==previous)) {
    if (previous.localStressOpen) stress.value.denyPlanTarget();
    if (previous.onlineTestPane==="stress") online.execution.invalidateStressConfirmation();
  }
});
function dirtyPlace(place:Place) { return unsaved.value.some(item => placeKey(item.place) === placeKey(place)); }
function discardItem(item:DraftLink) {
  const current = unsaved.value.find(entry => entry.key === item.key);
  if (!current || current.blocked || toRaw(current) !== toRaw(item) || current.place.title !== item.place.title) return;
  current.discard?.();
}
watch(view, next => { if (next !== "wf") position.value.workflowReport = ""; }, { flush:"post" });
</script>

<template>
  <!-- autoInsertSpaceInButton=false：两个汉字的按钮不再被 antd 插空格（「登录」而不是「登 录」），与密集型工具的排版一致 -->
  <ConfigProvider :locale="antdLocale" :theme="antdThemeConfig" :auto-insert-space-in-button="false">
    <a-layout class="app" data-testid="app-root" :inert="lockOnlineProject" :style="lockOnlineProject ? { visibility: 'hidden' } : undefined">
      <TopBar ref="topBar" :for-suggestion="aiSettingsForSuggestion || !!ai.taskSettings" :suggestion-purpose="suggestionPurpose" @network-state="trackNetwork" :workspace="workspace" :api="apicc" :online="online" :plugins="plugins" :tabs="tabs" :ai="ai" :report-error="reportError" @open-palette="openPalette">
        <template #navigation>
          <WorkbenchNavigation :active="!isHome && !projectTransitionPending" :entries="navEntries"
            :index="travel.index.value + (originIndex >= 0 ? 1 : 0)" :dirty="dirtyPlace" @go="historyGo" />
        </template>
      </TopBar>
      <TabProjectActions ref="tabProjectActions" :api="localApi" :workspace="workspace" :tabs="tabs"
        :impact="projectImpact" :report-error="reportError"
        @renamed="onDirectoryProjectRenamed" @deleted="onDirectoryProjectDeleted" />
      <div v-if="!isHome && !projectTransitionPending && !onlineProjectAccessLost && !ai.drawerOpen && endedAi.has(position)"
        role="status" class="background-task" data-testid="ai-ended-in-source">
        <span>{{ t("aiReview.sourceEnded") }}</span>
        <button type="button" @click="endedAi.delete(position)">{{ t("common.close") }}</button>
      </div>
      <div v-for="task in backgroundTasks" :key="task.launch.token" role="status" class="background-task" data-testid="background-run">
        <span :title="[task.name, task.launch.name].join(' · ')">{{ task.name }} · {{ launchLabel(task.launch.kind) }} · {{ task.launch.name }}</span>
        <strong>{{ t(task.launch.stopping ? "runImprovements.stopping" : "runImprovements.active") }}</strong>
        <button type="button" data-testid="background-run-open" @click="showBackgroundTask(task).catch(reportError)">{{ launchLabel("inspect") }}</button>
        <button v-if="task.launch.kind === 'module'" type="button" data-testid="background-run-cancel" :disabled="task.launch.stopping || !run.running" @click="cancelBackgroundModule(task)">{{ launchLabel("cancel") }}</button>
        <button v-else-if="task === activeWorkflowTask && !designerShowsStop" type="button" data-testid="background-run-cancel"
          :disabled="workflowDesign.stopping" @click="cancelBackgroundWorkflow(task)">{{ t("wf.control.stop") }}</button>
      </div>
      <div v-if="workflowDesign.running && workflowDesign.activeRun && !activeWorkflowTask && !designerShowsStop"
        class="background-task" role="status" data-testid="background-workflow">
        <span>{{ workflowDesign.activeRun.name }} · {{ t('onlineExecution.local') }}</span>
        <strong>{{ t(workflowDesign.stopping ? "runImprovements.stopping" : "runImprovements.active") }}</strong>
        <button type="button" :disabled="workflowDesign.stopping" @click="workflowDesign.cancel().catch(reportError)">{{ t("wf.control.stop") }}</button>
      </div>
      <button v-if="backgroundStress && (backgroundStress !== stress || view !== 'test' || !testStressOpen)"
        data-testid="background-stress" class="background-stress" @click="showBackgroundStress().catch(reportError)">
        {{ t('stressTrust.background', { project: workspace.findProject(backgroundStress.planOwner!.scope)?.label }) }}
      </button>
      <WorkspaceDiskUpdates v-if="showLocalDiskUpdates" :observation="workspace.diskObservation" :preview="diskUpdatePreview"
        :issue="workspace.diskObservationIssue" :apply-issue="diskUpdateApplyIssue" :applying="diskUpdateApplying" :preview-stale="diskUpdatePreviewStale"
        @review="openDiskUpdatePreview" @apply="applyDiskUpdatePreview" @close="diskUpdatePreview = null" />
      <a-alert v-if="errorMessage" class="app-error" type="error" show-icon data-testid="app-error" @close="dismissError">
        <template #message>{{ t("app.error") }}: {{ presentedError }}</template>
        <template v-if="diskError && (!diskError.root || diskError.root === workspace.root) && isRefreshableFailure(diskError)" #action>
          <a-button size="small" :disabled="workspace.hasPendingDiskRefresh()" @click="refreshLocalWorkspaceFromDisk">{{ t("diskRefresh.action") }}</a-button>
        </template>
        <template #closeText><span data-testid="app-error-close">{{ t("common.close") }}</span></template>
      </a-alert>
      <div v-if="syncOpen && syncScope" class="sync-workbench" @keydown.esc.stop="closeSyncPanel()">
        <SyncPanel :store="synchronization" :modules="syncModules" :api="apicc" :contract-project-id="syncScope.kind === 'online' ? online.execution.project?.id : syncScope.locator.projectId" :read-only="syncScope.kind === 'local' && workspace.readOnly" @close="closeSyncPanel()" />
      </div>
      <a-modal v-if="(localTool || mockPanelMounted || assetsPanelMounted) && localProjectTools" :open="!!localTool" :footer="null" :mask-closable="false"
        :focus-trigger-after-close="false" :width="920" class="local-project-tool" @cancel="closeLocalTool()">
        <template #title><span ref="toolHeading" tabindex="-1" data-testid="project-tool-title">{{ localToolTitle }} · {{ localProjectTools.project.label }}</span></template>
        <div class="project-tool-content" data-testid="local-project-tool">
          <div v-if="assetsPanelMounted" v-show="lastLocalTool === 'assets'">
            <ProjectAssetsPanel v-if="assetReadyKey === localProjectToolsKey" :key="localProjectToolsKey" direct :target="assetTarget"
              :drafts="localAssetSessions.forKey(localProjectToolsKey)" :asset-directory="assetDirectory" @locate-owner="visitAssetOwner"
              :assets="assets" :api="apicc" :read-only="workspace.readOnly" :credential-context-key="localProjectToolsKey"
              :refresh-from-disk="async () => { const where = assets.projectLocator; await loadLocalWorkspaceFromDisk(); if (where && assets.projectLocator && JSON.stringify(where) === JSON.stringify(assets.projectLocator)) await assets.load(where); }"
              @credential-changed="refreshSharedCredentialStatus" />
            <div v-else-if="assetLoadError" role="alert">
              <p>{{ assetLoadError }}</p>
              <a-button @click="openLocalTool('assets', assetTarget, localToolTrigger)">{{ t('projectTools.retry') }}</a-button>
            </div>
            <p v-else role="status">{{ t("projectTools.loadingAssets") }}</p>
          </div>
          <MockPanel v-if="mockPanelMounted" v-show="lastLocalTool === 'mock'" embedded :active="localTool === 'mock'"
            :key="localProjectToolsKey" :api="apicc" :root="localProjectTools.root"
            :locator="localProjectTools.project.locator" :read-only="workspace.readOnly" :draft-memory="mockDrafts.get(localProjectToolsKey)"
            @runtime="updateMockRuntime" @draft="rememberMockDraft" :begin-save="beginMockSave"
            @new-free-request="openFreeRequestTab(); closeLocalTool()" />
        </div>
      </a-modal>
      <div :ref="setWorkbenchBody" class="body" :inert="projectTransitionPending" :class="{ 'form-workbench': (view === 'envs' || view === 'test') && !isHome && !onlineMode }">
        <!-- 两种项目共用模块导航。旧格式在线项目仍可浏览目录。 -->
        <ModuleRail
          v-if="!isHome"
          :view="view"
          :gate="railGate"
          :directory-overlay="directoryOverlay"
          :directory-open="directoryOpen"
          @update:view="selectModule"
          @toggle-directory="toggleDirectory"
        >
          <template v-if="projectToolItems.length" #tools>
            <ActionMenu ref="projectToolsMenu" class="rail-project-tools" placement="rail" test-id="project-tools"
              :label="t('workbench.projectTools')" :items="projectToolItems"
              @opened="openedProjectToolsKey = projectToolsKey" @select="selectProjectTool">
              <RailIcon name="tools" />
            </ActionMenu>
          </template>
        </ModuleRail>
        <!-- 目录绑定活动项目。本地和在线共用展开、隐藏与窄窗入口。 -->
        <div
          v-show="directoryVisible"
          id="workbench-directory"
          class="sider-col-wrap"
          :class="{ 'directory-overlay': directoryOverlay }"
          data-testid="sidebar-api"
          @keydown.esc.stop="directoryOverlay && directoryOpen && toggleDirectory()"
        >
          <!-- workflow-design 注入（审查 I2）：侧树重命名命中设计器正开的流时强制卸载会话。
               在线上下文（任务 5：内容上下文由活跃签驱动）：treeRoot 切在线树视图、readonly
               只读装饰、空态文案覆写 -->
          <SideTree
            ref="sideTree"
            :tools="directoryTools"
            class="side-col"
            :api="apicc"
            :workspace="workspace"
            :tree="tree"
            :workflow-design="workflowDesign"
            :report-error="reportError"
            :module-memory="moduleMemory"
            :filter="treeFilter"
            show-create-in-header
            :import-target-key="directoryImportTarget?.key"
            :compact="compactDirectory"
            :hidden="!directoryVisible"
            :active-project-locator="activeProjectLocator"
            :scope-key="onlineMode ? onlineDirectory.key.value || undefined : localProjectToolsKey"
            :online-project="onlineDirectoryRoot"
            :online-writable="onlineDirectory.writable.value"
            :online-expanded="onlineDirectoryContext ? onlineDirectory.tree.value.expanded : undefined"
            :online-selected-key="onlineDirectory.tree.value.selected"
            :project-drafts="!!activeLocalProjectTab && tabs.projectHasDrafts(activeLocalProjectTab.tabId)"
            :tree-root="onlineMode ? (onlineProjectContextAvailable && !onlineProjectAccessLost ? online.onlineTree : null) : undefined"
            :readonly="onlineMode"
            :empty-text="onlineMode ? t(online.execution.busy ? 'onlineExecution.loading' : 'online.treeEmpty') : undefined"
            :response-rows="responseRows" :active-response="responseFocus?.response"
            @response="selectDirectoryResponse" @select="selectDirectoryEntry"
            @container-settings="openContainerSettings"
            @import-interfaces="openDirectoryImport"
            @new-interface="openFreeRequestTab"
            @project-renamed="onDirectoryProjectRenamed"
            @project-deleted="onDirectoryProjectDeleted"
            @online-directory-action="startOnlineDirectoryAction"
            @share-document="shareDirectory"
            @online-expanded="keys => onlineDirectory.updateTree({ expanded: keys })"
          >
            <template #search>
              <a-input ref="treeSearch" v-model:value="treeFilter" size="small" allow-clear data-testid="tree-search"
                :aria-label="t('tree.search')" :placeholder="t('tree.search')" />
            </template>
          </SideTree>
          <div v-if="canOpenAssets" class="directory-project-tools">
            <button type="button" data-testid="directory-assets" @click="openDirectoryAssets">
              <BlockOutlined aria-hidden="true" /> {{ t("contract.projectAssets") }}
            </button>
          </div>
        </div>
        <div class="right-col-wrap">
          <RequestTabs
            v-show="!isHome && !onlineMode && view === 'api' && selectedProjectContext"
            :tabs="requestTabs"
            :editor="editor"
            :root="workspace.root"
            :project="selectedProjectLocator"
            :has-drafts="requestHasDrafts"
            @new-free="openFreeRequestTab"
            @activate="(tabId) => { void activateRequestTab(tabId).catch(reportError); }"
          />
          <OnlineRequestTabs v-if="!isHome && onlineMode && view === 'api' && onlineProjectContextAvailable && !onlineProjectAccessLost && !online.sessionLocked" ref="onlineRequestTabs"
            :online="online" :draft="onlineDirectory.draft.value" :showing-draft="onlineDirectory.showingDraft.value" :writable="onlineDirectory.writable.value"
            :drafts="onlineDirectory.draftsForScope.value" :draft-scope="onlineDirectory.key.value"
            @select="path => activateOnlineRequest(path).catch(reportError)" @show-draft="(id, scope) => { if (onlineDirectory.activateDraft(id, scope)) position.containerPath = '' }"
            @close-draft="closeOnlineRequestDraft" @empty="clearOnlineRequests" @new-request="onlineDirectoryRoot && startOnlineDirectoryAction('api', onlineDirectoryRoot)" />
        <div class="right-col" data-testid="main-split">
          <div v-if="(!onlineMode || isHome) && workspace.hasPendingDiskRefresh()" class="disk-refresh-notice" role="status">{{ t("diskRefresh.reading", { name: workspace.name }) }}</div>
          <div v-else-if="isHome && diskNotice && diskNotice === workspace.root" class="disk-refresh-notice" role="status" data-testid="disk-refresh-success">{{ t("diskRefresh.success", { name: workspace.name }) }}</div>
          <div v-if="apiDirectory && onlineDirectoryContext && !onlineProjectAccessLost && !online.sessionLocked && onlineDirectory.error.value === 'referenced'"
            role="alert" class="directory-references" data-testid="online-directory-references" @keydown.esc.stop="onlineDirectory.dismissReferences()">
            <span>{{ t("onlineDirectory.errors.referenced") }}</span>
            <button type="button" @click="onlineDirectory.dismissReferences()">{{ t('common.close') }}</button>
            <ul>
              <li v-for="reference in onlineDirectory.references.value" :key="reference.kind + reference.id">
                <button type="button" :disabled="navigation.busy.value" @click="visitDirectoryReference(reference)">
                  {{ t('onlineDirectory.referenceKinds.' + reference.kind) }} · {{ reference.name }}
                </button>
              </li>
            </ul>
          </div>
          <PendingApiSave v-if="pendingApiOwner" :key="JSON.stringify(pendingApiOwner.scope)" :api="apicc" v-bind="pendingApiOwner" />
          <div v-if="activeDiskConflict" class="disk-refresh-notice" role="alert" data-testid="disk-refresh-conflict">
            <span>{{ t(`diskRefresh.draft.${activeDiskConflict.reason}`, { name: activeDiskConflict.name }) }}</span>
            <DraftConflictReview v-if="activeDiskConflict.review" :review="activeDiskConflict.review" />
            <a-button v-if="activeDiskConflict.restore" size="small" data-testid="disk-refresh-restore" @click="requestDiskConflictResolution(activeDiskConflict, $event)">
              {{ t(activeDiskConflict.reason === "deleted" ? "diskRefresh.discardRemoved" : "diskRefresh.restore") }}
            </a-button>
            <a-button v-else-if="activeDiskConflict.reason === 'unverified'" size="small" :disabled="workspace.hasPendingDiskRefresh()"
              @click="refreshLocalWorkspaceFromDisk">{{ t("diskRefresh.action") }}</a-button>
          </div>
          <div v-if="!isHome && !onlineMode && view === 'test' && (moduleMemory.test.pane === 'datasets' || moduleMemory.test.pane === 'suites')
            && testing.saveFailure && isRefreshableFailure(testing.saveFailure)" class="disk-refresh-notice" role="alert">
            <span>{{ t(`diskRefresh.error.${testing.saveFailure.reason}`) }}</span>
            <a-button size="small" data-testid="testing-refresh-disk" :disabled="workspace.hasPendingDiskRefresh()"
              @click="refreshLocalWorkspaceFromDisk">{{ t("diskRefresh.action") }}</a-button>
          </div>
          <OnlineProjectUpdates v-if="onlineDirectoryContext && !onlineProjectAccessLost" :execution="online.execution" :subject="JSON.stringify([view,online.editorPath,onlineDirectory.showingDraft.value && onlineDirectory.draft.value?.id])" />
          <!-- 主页（M9-C；轨三左右栏）：落点选择/项目卡片/连接管理，恒可用 -->
          <HomeView
            v-if="isHome"
            ref="homeView"
            class="panel-view"
            :api="apicc"
            :workspace="workspace"
            :tree="tree"
            :online="online"
            :import-w="importW"
            :plugins="plugins"
            :report-error="reportError"
            :open-project="openProjectFromHome"
            :open-local-workspace="tabs.openLocalWorkspace"
            :refresh-local-workspace="refreshLocalWorkspaceFromDisk"
            :open-local-project-keys="homeOpenLocalProjectKeys"
            :navigation="homeNavigation" :return-server="homeReturnServer" :open-online-keys="homeOnlineKeys"
            :project-impact="projectImpact" :after-deletion="afterProjectDeleted" @project-renamed="onDirectoryProjectRenamed"
            :open-online-workspace="openOnlineWorkspaceFromHome"
            :open-online-project="openOnlineProjectFromHome"
            :active-online-project-id="homeActiveOnlineProjectId"
            :active-online-workspace-target="activeOnlineWorkspaceTarget"
            :retained-online-workspace-target="retainedOnlineWorkspaceTarget"
            @online-workspace-action="requestOnlineWorkspaceAction"
          />
          <!-- 在线工作区上下文（任务 5：活跃签在线或无签但有活跃在线工作区）：只提供浏览/编辑面板 -->
          <div v-else-if="onlineRecoveryIssue" class="panel-view online-context-unavailable" role="alert" data-testid="online-project-recovery">
            <p>{{ t(onlineRecoveryIssue === "moved" ? "onlineProjectUpdate.recoveryMoved" : onlineRecoveryIssue === "access"
              ? "onlineProjectUpdate.recoveryAccess" : "onlineProjectUpdate.recoveryUnverified") }}</p>
            <a-button type="primary" data-testid="recheck-online-project" :loading="recheckingProject" @click="recheckBlockedProject">{{ t('onlineProjectUpdate.recheckAccess') }}</a-button>
            <a-button data-testid="return-to-project-list" @click="returnToProjectList">{{ t("workbenchPosition.projectList") }}</a-button>
          </div>
          <div v-else-if="onlineProjectAccessLost" class="panel-view online-context-unavailable" role="alert" data-testid="online-project-access-lost">
            <p v-if="online.execution.projectReadIssue === 'online-project-gone'">{{ sessionLocale.startsWith('zh') ? '该项目已移除或不再可用。' : 'The project was removed or is no longer available.' }}</p>
            <p v-else>{{ t(online.execution.projectReadIssue === 'online-project-identity-changed' ? 'onlineProjectUpdate.identityChanged' : 'onlineProjectUpdate.accessLost') }}</p>
            <a-button type="primary" data-testid="recheck-online-project" :loading="recheckingProject" @click="recheckBlockedProject">{{ t('onlineProjectUpdate.recheckAccess') }}</a-button>
            <a-button data-testid="return-to-project-list" @click="returnToProjectList">{{ t("workbenchPosition.projectList") }}</a-button>
          </div>
          <ContainerSettingsPanel v-else-if="view === 'api' && settings.active.value && !(onlineMode && (onlineAssetsOpen || onlineMaterialsOpen))" :key="settings.active.value.path"
            :tab="settings.active.value" :online="onlineMode" class="panel-view" />
          <OnlineProjectAssets :asset-directory="assetDirectory" @locate-owner="visitAssetOwner" ref="onlineAssetsView" v-else-if="onlineMode && onlineProjectContextAvailable && online.execution.context" class="panel-view" :ai="ai" :online="online" :adapter="onlineProjectAdapter" :local-projects="onlinePublishProjects"
            :view="view" :api-activating="onlineRequestActivating" :materials-open="onlineMaterialsOpen" :assets-open="onlineAssetsOpen" :open-project="openRelatedOnlineProject"
            @close-materials="onlineMaterialsOpen = false" @open-assets="onlineAssetsOpen = true" @close-assets="onlineAssetsOpen = false" @update:view="view = $event"
            @create-api="onlineDirectoryRoot && startOnlineDirectoryAction('api', onlineDirectoryRoot)"
            @select-api="path => activateOnlineRequest(path).catch(reportError)"
            :title-path="onlineSavedApiPath"
            :blank="isOnlineDirectoryBlank(online.execution.view)" :directory-writable="onlineDirectory.writable.value" :directory-draft="onlineDirectory.showingDraft.value"
            :request-draft="onlineDirectory.showingDraft.value ? onlineDirectory.draft.value : undefined" :draft-targets="onlineDirectoryTargets"
            @save-draft="onlineDirectory.save()" @verify-draft="onlineDirectory.save(true)" @cancel-draft="cancelOnlineDirectoryDraft"
            :active-environment="onlineProjectEnvironment" @history-origin="rememberOnlineHistory" @new-workflow="startWorkflow" @usage="openUsage" @restore-request="restoreOnlineDraft"
            @share-document="id => openDocumentSharing('api:' + id)"
            @collaboration-result="value => shareOnlineResult(value).catch(reportError)" @published="openOnlineProjectFromHome">
            <template #draft>
              <OnlineApiEditor :online="online" :api="onlineProjectAdapter.bridge" :draft="onlineDirectory.draft.value" :targets="onlineDirectoryTargets" :draft-writable="onlineDirectory.writable.value"
                @save-draft="onlineDirectory.save()" @verify-draft="onlineDirectory.save(true)" @cancel-draft="cancelOnlineDirectoryDraft" />
            </template>
          </OnlineProjectAssets>
          <OnlineApiEditor v-else-if="onlineMode && onlineProjectContextAvailable" class="panel-view" :online="online" />
          <div v-else-if="onlineMode" class="panel-view online-context-unavailable">
            <p>{{ t("online.sessionErrors.online-workspace-session-missing") }}</p>
            <a-button data-testid="return-to-project-list" @click="returnToProjectList">{{ t("workbenchPosition.projectList") }}</a-button>
          </div>
          <!-- 接口模块（M8）：头部（子视图页签 + AI 入口）+ 调试/设计/用例子视图 -->
          <template v-else-if="view === 'api'">
            <div ref="apiHead" class="api-head" data-testid="api-head">
              <a-radio-group :value="responseFocus?'responses':apiSubView" @update:value="v=>v==='responses'?selectContract():apiSubView=v as ApiSubView" size="small" class="sub-tabs" data-testid="api-sub-tabs">
                <a-radio-button
                  v-for="s in SUB_VIEWS"
                  :key="s"
                  :value="s"
                  :data-testid="`view-${s}`"
                  :disabled="isApiSubViewDisabled(subGate)"
                >
                  {{ t(`nav.${s}`) }}
                </a-radio-button>
                <a-radio-button value="responses" data-testid="view-responses" :disabled="isApiSubViewDisabled(subGate) || !editor.api || !!editor.activeFreeId">
                  {{ t('requestWorkbench.responseContract') }} · {{ editor.api?.contract.responses.length??0 }}
                </a-radio-button>
              </a-radio-group>
              <span class="head-spacer"></span>
              <ContractImpactReview v-if="responseFocus" ref="responseImpacts" :session="() => editor.sessions[editor.activeKey ?? '']"
                :context="() => [responseFocus, design.content, design.activeControlDrafts]" :models="assets.models" :components="assets.components"
                :disabled="() => !responseFocus || workspace.readOnly || design.hasInvalidControls" />
              <a-button v-if="responseFocus" type="primary" size="small" data-testid="contract-save" :loading="savingContract" :disabled="workspace.readOnly||design.hasInvalidControls" @click="saveContract">{{t('common.save')}}</a-button>
              <a-button v-else-if="apiSubView === 'design'" size="small" data-testid="debug-history-open"
                @click="openDebugHistory($event.currentTarget as HTMLElement)">{{ t("debugLoop.historyTitle") }}</a-button>
            </div>
            <a-modal v-if="moduleImportTarget && moduleImportTargetCurrent" :open="true" :footer="null"
              :title="t('projectTools.importInterfaces')" :mask-closable="false" :focus-trigger-after-close="false"
              :width="860" @cancel="closeDirectoryImport()">
              <ImportWizard mode="module" :target-project-locator="moduleImportTarget.project"
                :target-project-name="moduleImportTarget.projectName" :target-collection-locator="moduleImportTarget.collection"
                :target-collection-name="moduleImportTarget.collectionName" :import-w="moduleImportW"
                :plugins="plugins" :report-error="reportError" @close="closeDirectoryImport()" />
            </a-modal>
            <div v-if="apiSubView === 'debug'||responseFocus" v-show="!responseFocus" ref="debugSplit" class="debug-split" data-testid="debug-split"
              :class="{ 'short-debug': shortDebug && responseExpanded, 'response-collapsed': !responseExpanded }">
              <div ref="requestSection" class="editor-pane" data-testid="editor-pane" tabindex="-1">
                <button v-if="shortDebug && responseExpanded" type="button" class="debug-jump" @click="focusDebugSection(responseSection)">{{ t("responseWorkbench.goToResponse") }}</button>
                <RequestEditor
                  :cases="cases"
                  @clear-parameter-draft="design.clearControlDrafts" :design-controls="design"
                  :refresh-disk="refreshLocalWorkspaceFromDisk"
                  :refreshing-disk="workspace.hasPendingDiskRefresh()"
                  :disk-refresh-epoch="diskRefreshEpoch"
                  :editor="editor"
                  :debug="debug"
                  :api="apicc"
                  :assets="activeRequestTab?.source.kind === 'asset' ? assets : undefined"
                  :models="assets.models"
                  :project-locator="activeRequestTab?.project ?? null"
                  :request-tab="activeRequestTab"
                  :project-environment="projectEnvironment"
                  :request-path="requestPath"
                  :view-model="localProjectTools ? viewProjectModel : undefined"
                  :view-project-asset="localProjectTools ? locateProjectAsset : undefined"
                  :shared-credential-status-revision="sharedCredentialStatusRevision"
                  :suggest-cases="onAiSuggest"
                  :suggesting-cases="ai.suggestLoading"
                  :compact-suggest="compactApiTools"
                  :capture-response-expansion="captureResponseExpansion"
                  project-tools
                  @open-mock="trigger=>openLocalTool('mock', null, trigger)"
                  :has-drafts="activeRequestTab ? requestHasDrafts(activeRequestTab.tabId) : editor.dirty"
                  :project-node="activeRequestTab ? workspace.findProject(activeRequestTab.project) : null"
                  :create-free-module="createFreeRequestModule"
                  :save-free-request="saveFreeRequestAsApi"
                  :reload-save-targets="reloadDirectorySaveTargets"
                  @new-free-request="openFreeRequestTab"
                  @collaboration-history="openDebugHistory"
                />
              </div>
              <div
                v-if="!shortDebug && responseExpanded"
                class="split-divider"
                data-testid="split-divider"
                role="separator"
                aria-orientation="horizontal"
                :aria-label="t('responseWorkbench.splitter')"
                :aria-valuemin="Math.round(minResponsePercent)"
                :aria-valuemax="Math.round(maxResponsePercent)"
                :aria-valuenow="Math.round(viewerPct)"
                :aria-valuetext="t('responseWorkbench.responsePercent', { percent: Math.round(viewerPct) })"
                tabindex="0"
                @pointerdown="onDividerDown"
                @pointermove="onDividerMove"
                @pointerup="endSplitDrag"
                @pointercancel="endSplitDrag"
                @lostpointercapture="endSplitDrag"
                @keydown="onDividerKey"
                @dblclick="viewerPreference = null"
              ></div>
              <div ref="responseSection" class="viewer-pane" data-testid="viewer-pane" tabindex="-1"
                :style="responseExpanded && !shortDebug ? { height: responseHeight } : undefined">
                <button v-if="shortDebug && responseExpanded" type="button" class="debug-jump" @click="focusDebugSection(requestSection)">{{ t("responseWorkbench.backToRequest") }}</button>
                <ResponseViewer ref="responseViewer"
                  :result="responseState ? responseState.result : debug.result"
                  :sending="responseState ? responseState.sending : debug.sending"
                  :error="responseState ? responseState.error : debug.error"
                  :tab-state="responseState" :stale="responseStale"
                  :example-target="localExampleTarget"
                  :expanded="responseExpanded"
                  :api="apicc"
                >
                  <template #actions>
                    <RequestCapture v-if="localCaptureOwner && editor.api && !editor.readOnly && responseState" :subject="localCaptureOwner"
                      :name="editor.api.contract.metadata.name" :result="responseState.error ? null : responseState.result" :save="captureLocalCase"
                      :disabled="responseState.sending || responseState.fields.some(field => field.needsInput) || workspace.hasPendingDiskRefresh()"
                      :current="{ request: editor.api.contract.request, parameters: responseState.parameters, ...invocationSettings(editor.api.contract.request,responseState.settings) }" />
                    <ProjectConsole v-if="localProjectTools" :key="localProjectTools.key"
                      :project="localProjectTools.project.label" :runs="debug.consoleRuns(localProjectTools.root, localProjectTools.project.locator)" />
                    <button type="button" class="response-header-action" data-testid="debug-history-open"
                      :aria-label="t('debugLoop.historyTitle')" :title="t('debugLoop.historyTitle')"
                      @click="openDebugHistory($event.currentTarget as HTMLElement)">{{ t(compactApiTools ? "responseWorkbench.history" : "debugLoop.historyTitle") }}</button>
                    <button ref="responseToggle" type="button" class="response-header-action response-toggle" data-testid="response-expand-toggle"
                      :aria-label="t(responseExpanded ? 'responseWorkbench.collapseResponse' : 'responseWorkbench.expandResponse')"
                      :aria-expanded="responseExpanded" @click="toggleResponse">{{ t(responseExpanded ? "responseWorkbench.collapse" : "responseWorkbench.expand") }}</button>
                  </template>
                </ResponseViewer>
              </div>
            </div>
            <section v-if="responseFocus && editor.api" class="panel-view response-contract" data-testid="response-contract-page">
              <p role="alert" v-if="design.hasInvalidControls">{{t("design.fixInvalidContract")}}</p>
              <ResponseEditor :key="responseFocus.owner" :selected-response-id="responseFocus.response" @select-response="selectContract"
                :responses="editor.api.contract.responses" :assets="assets" :read-only="workspace.readOnly || savingContract"
                :context-key="responseFocus.owner" :actual-response="responseViewer?.actualResponse"
                :view-model="localProjectTools ? viewProjectModel : undefined"
                draft-scope="contract.responses" :drafts="design.activeControlDrafts"
                @update:control-draft="design.setControlDraft" @clear:control-drafts="design.clearControlDrafts" @move:control-drafts="design.moveControlDrafts" />
            </section>
            <DesignPanel :api="apicc" v-else-if="apiSubView==='design'" separate-responses class="panel-view" :editor="editor" :design="design" :workspace="workspace" :assets="assets"
              :view-model="localProjectTools ? viewProjectModel : undefined" :suggest-cases="onAiSuggest"
              :suggesting-cases="ai.suggestLoading" :report-error="reportError" :read-only="workspace.readOnly" />
          </template>
          <EnvPanel :private-api="localApi" :active-environment="projectEnvironment"
            :refresh-disk="refreshLocalWorkspaceFromDisk"
            :resolve-disk-conflict="requestDiskConflictResolution"
            :review-missing-project="reviewingMissingEnvironmentProject"
            v-else-if="view === 'envs'"
            class="panel-view"
            :envs="envs"
            :workspace="workspace"
            :project-locator="selectedProjectLocator"
            :report-error="reportError"
          />
          <RunView
            ref="runView"
            :ai="ai"
            v-else-if="view === 'run'"
            class="panel-view"
            :run="run"
            :api="localApi"
            :project-locator="selectedProjectLocator"
            :environment-id="projectEnvironmentId"
            :editor="editor" :debug="debug" :cases="cases" :testing="testing"
            :workflow-design="workflowDesign" :stress="stress" :read-only="localContext().readOnly"
            :workspace="workspace"
            :selected-collection-locator="selectedCollectionLocator"
            @open-debug-record="openProjectDebugRecord"
            :report-error="reportError"
            @locate-evidence="locateExecutionEvidence"
            @collaboration="chooseCollaborationTarget"
          />
          <!-- 测试模块（M11）：侧栏导航 + 主区用例面板/压测上下文 -->
          <TestWorkbench v-else-if="view === 'test'" :pane="testStressOpen ? 'stress' : moduleMemory.test.pane" :read-only="workspace.readOnly || !!testing.view?.readOnly" @update:pane="onTestPane">
            <template v-if="!testStressOpen" #navigation>
          <TestSidebar :reveal="position.testReveal"
            :workspace="workspace"
            :active-project-locator="selectedProjectLocator"
            :active-api-locator="testApiTarget"
            :pane="moduleMemory.test.pane"
            :scenarios="testScenarios"
            :testing="testing"
            :report-error="reportError"
            @pick-api="onTestPickApi"
            @open-workflow="visitWorkflow"
            @run-workflow="prepareScenario"
            @stress-workflow="onTestWorkflowStress"
          />
            </template>
            <template v-if="testStressOpen">
              <StressPanel v-if="stress.planOwner && stress.planCurrent()" :key="activeLocalProjectTab?.tabId"
                :other-running="!!backgroundStress && backgroundStress !== stress"
                :project-name="workspace.findProject(stress.planOwner.scope)?.label"
                :targets="localStressTargets" :project-environment-id="projectEnvironmentId"
                :catalog-ready="testing.current" :back-pane="moduleMemory.test.pane"
                @back="testStressOpen = false" @cases="onTestPane('api-cases')" @workflow="startWorkflow"
                @open-run-record="openLocalRunRecord"
                :ai="ai"
                class="panel-view"
                :stress="stress"
                :api-locator="editor.locator"
                :project-locator="selectedProjectLocator"
                :workflows="testScenarios"
                :cases="editor.api?.cases ?? []"
                :envs="stressEnvs"
                :debug="debug"
                :report-error="reportError"
                :policy="selectedProjectStressPolicy"
                :save-policy="saveSelectedProjectPolicy"
                :read-only="workspace.readOnly"
              />
            </template>
            <TestView
              @open-run-record="openLocalRunRecord"
              :refresh-disk="refreshLocalWorkspaceFromDisk"
              :refreshing-disk="workspace.hasPendingDiskRefresh()"
              :ai="ai"
              v-else
              class="panel-view"
              :editor="editor"
              :interface-ready="testApiReady"
              :project-environment="projectEnvironment"
              :can-operate="canOperateTestCase"
              :suggest-cases="() => ai.fetchSuggestions()"
              :interface-loading="!!testApiTarget && testApiLoad?.key === apiSessionKey(workspace.root, testApiTarget) && testApiLoad.loading"
              :interface-error="testApiTarget && testApiLoad?.key === apiSessionKey(workspace.root, testApiTarget) ? testApiLoad.error : ''"
              :interface-path="testApiTarget ? apiParentPath(testApiTarget) : undefined"
              :debug="debug"
              :cases="cases"
              :envs="envs"
              :stress="stress"
              :pane="moduleMemory.test.pane"
              :testing="testing"
              :report-error="reportError"
              :read-only="workspace.readOnly"
              @stress="onTestStress"
              @locate-evidence="locateExecutionEvidence"
            />
          </TestWorkbench>
          <WfDesigner
            @open-run-record="openLocalRunRecord"
            :ai="ai"
            v-else
            class="wf-view"
            :project-environment="projectEnvironment"
            :workflow-design="workflowDesign"
            :wf-list="wfList"
            :workspace="workspace"
            :project-locator="selectedProjectLocator"
            :bind-index="wfBindIndex" :environment-chains="stressEnvs"
            :report-error="reportError"
            @usage="openUsage" @locate-evidence="locateWorkflowEvidence"
            @stress-workflow="onTestWorkflowStress"
          />
        </div>
        </div>
      </div>
      <ProjectStatusBar v-if="!isHome && footerEnvironment" :owner="footerEnvironment.owner"
        :environment="footerEnvironment" :disabled="projectTransitionPending" :execution="onlineMode ? online.execution : undefined"
        @details="onlineExecutionDetailsOpen = true">
        <button v-if="localProjectTools && mockRuntimes.has(localProjectToolsKey)" type="button" class="mock-runtime" data-testid="status-mock"
          :title="t('mockPanel.title')" @click="openLocalTool('mock', null, $event.currentTarget as HTMLElement)">
          <span aria-hidden="true">●</span> Mock{{ mockRuntimes.get(localProjectToolsKey)?.port ? ' :' + mockRuntimes.get(localProjectToolsKey)?.port : '' }}
        </button>
        <WorkbenchDrafts v-if="unsaved.length" :owner="position" :items="unsaved"
          @visit="item => navigation.go(-1, item.place)" @discard="discardItem" />
      </ProjectStatusBar>
      <OnlineExecutionDetails v-if="onlineExecutionDetailsOpen && onlineProjectEnvironment" :execution="online.execution"
        :open="onlineExecutionDetailsOpen" @close="onlineExecutionDetailsOpen = false" />
    <ConfirmDialog :open="!!resolvingDiskConflict"
      danger :confirm-text="t(resolvingDiskConflict?.reason === 'deleted' ? 'common.discardDraft' : 'common.reloadDiscard')" :title="t(resolvingDiskConflict?.reason === 'deleted' ? 'diskRefresh.discardRemoved' : 'diskRefresh.restore')" @confirm="finishDiskConflictResolution(true)" @cancel="finishDiskConflictResolution(false)">
      <p>{{ t(resolvingDiskConflict?.reason === "deleted" ? "diskRefresh.confirmDiscardRemoved" : "diskRefresh.confirmRestore", { name: resolvingDiskConflict?.name }) }}</p>
    </ConfirmDialog>
    <ConfirmDialog
      :open="requestCloseConfirmOpen"
      danger :confirm-text="requestCloseItems.some(item=>item.dirty) ? t('common.discardClose') : t('requestTabs.stopAndClose')"
      :title="t('requestTabs.closeCount', { count:requestCloseItems.length })"
      @confirm="onRequestTabCloseConfirm"
      @cancel="onRequestTabCloseCancel"
    >
      <div data-testid="request-close-items" class="request-close-items">
        <p v-for="(item,index) in requestCloseItems" :key="index">
          <strong>{{ item.name }}</strong>
          <span v-if="item.dirty"> · {{t('tabs.draft')}}</span>
          <span v-if="item.running"> · {{t('requestTabs.stopOnClose')}}</span>
        </p>
      </div>
    </ConfirmDialog>
    <!-- 在线登录与服务器配置对话框（M3-B 任务 2）：a-modal 传送门渲染于 body；
         显隐由 online store 的 dialogOpen 驱动（TopBar 入口 / 对话框关闭双向读写）。
         计划 C 任务 2：打开在线工作区不再关本地（并存驻留），无需 workspace 注入。
         终审 Important 2：登出前草稿确认需要签表（受影响签聚合 + 逐工作区关签），注入 tabs -->
    <div v-if="sessionNotice && online.loggedIn" class="device-notice" role="status" data-testid="device-notice">
      <span>{{ sessionLocale.startsWith("zh") ? ({ idle:"即将因闲置退出登录", absolute:"登录即将到期，请保存修改", unavailable:"暂时无法核对登录期限" })[sessionNotice]
        : ({ idle:"Session idle timeout approaching", absolute:"Sign-in expires soon. Save your changes.", unavailable:"Session status unavailable" })[sessionNotice] }}</span>
      <a-button v-if="sessionNotice!=='absolute'" size="small" @click="deviceActivity?.continueSession()">{{ sessionNotice==="idle" ? (sessionLocale.startsWith("zh")?"继续使用":"Stay signed in") : (sessionLocale.startsWith("zh")?"重试":"Retry") }}</a-button>
    </div>
    <MemberTarget ref="memberTarget" :api="apicc" :context="onlineMode && !isHome && online.loggedIn ? online.execution.context : null"
      :version="online.execution.view?.assets.version" :blocked="!!lockOnlineProject || projectTransitionPending" @locate="visitMemberApi" />
    <AutomationProposals v-if="reviewingProposals && syncScope && !historyBlocked" :key="projectToolsKey" :api="apicc" :scope="syncScope"
      :writable="onlineMode ? onlineDirectory.writable.value : !workspace.readOnly" :dirty="!!unsaved.length || projectTransitionPending"
      @close="reviewingProposals=false" @applied="afterHistoryRestore" />
    <ProjectRevisions :collaboration="collaboration" v-if="revisionFocus && syncScope && !historyBlocked" :key="projectToolsKey + ':' + !!revisionFocus.library" :api="apicc" :scope="syncScope" :initial="revisionFocus"
      @scope="library => { if(syncScope?.kind === 'local' && !position.revisionCandidate) revisionFocus = library ? {library:true} : {}; }"
      :writable="onlineMode ? onlineDirectory.writable.value : !workspace.readOnly" :dirty="unsaved.some(item=>item.key!=='revision-candidate') || projectTransitionPending"
      :open-api-draft="openRevisionApi" @close="closeRevisions" @denied="revisionAccessDenied" :apply-receipt="applyRevisionReceipt" @sync="revisionSync" />
    <ConnectionImpact ref="connectionImpact" :api="apicc" :online="online" :tabs="tabs" :report-error="reportError" />
    <OnlineLoginDialog :before-logout="beforeLogout" :online="online" :apicc="apicc" :tabs="tabs" @manage-connections="manageConnections" />
    <!-- 在线推送冲突对话框（任务 3 裁定 C）：online.conflict 驱动 -->
    <OnlineConflictDialog :online="online" />
    <OnlineMigrateDialog :online="online" :api="apicc" :report-error="reportError" :can-migrate="canMigrateWorkspace" />
    <ConfirmDialog
      :open="exitWorkspace !== null"
      :busy="!!exitWorkspace?.impact.some(tab => tabs.projectSaving(tab.tabId))" :busy-message="t('localStressDraft.saving')"
      danger :confirm-text="t('online.exitOnline')"
      :title="t('online.exitOnline')"
      :error="workspaceActionError ? t(workspaceActionError) : undefined"
      @confirm="confirmWorkspaceExit"
      @cancel="cancelWorkspaceExit"
    >
      <div v-if="exitWorkspace" class="exit-impact" data-testid="online-exit-impact">
        <p><strong>{{ online.loggedIn && online.user?.id===exitWorkspace.target.ownerId ? exitWorkspace.session.workspace.name : t("tabs.protectedWorkspace") }}</strong> · {{ exitWorkspace.target.baseUrl }}</p>
        <p>{{ t("online.exitConfirmDesc", { count: exitWorkspace.impact.length }) }}</p>
        <ul v-if="exitWorkspace.impact.length">
          <li v-for="(tab, index) in exitWorkspace.impact" :key="tab.tabId" :data-testid="`online-exit-tab-${index}`">
            {{ tab.projectName }}
            <span v-if="tab.hasDrafts" data-testid="online-exit-draft">（{{ t("online.exitHasDraft") }}）</span>
          </li>
        </ul>
        <p v-else>{{ t("online.exitNoTabs") }}</p>
      </div>
    </ConfirmDialog>
    <!-- AI 配置对话框与建议抽屉（M6-C 任务 1）：接口头部入口按钮置显隐/拉取 -->
    <AiSuggestionsDrawer :close-review-open="!!closeReview" :open-ai-policy="aiPolicyLink" @evidence="rememberAnalysis" :ai="ai" :open-case-settings="openSuggestionSettings" />
    <ConfirmDialog v-if="settings.pendingClose.value" open danger
      :title="t('common.close') + ' · ' + settings.title(settings.pendingClose.value.tab)"
      :confirm-text="t('common.discardClose')" @cancel="settings.finishClose(false)" @confirm="settings.finishClose(true)">
      {{ t('nav.discard', { name: settings.title(settings.pendingClose.value.tab) }) }}
    </ConfirmDialog>
    <ConfirmDialog :open="!!closeReview" :z-index="1500" :title="t('nav.unsaved')" :busy="reviewBusy"
      :busy-message="t('nav.saving')" :danger="!!closeReview?.tabId" @cancel="closeReview=undefined" @confirm="finishReview"
      :confirm-text="closeReview?.tabId ? t('common.discardClose') : (currentLocale()==='zh-CN'?'继续退出':'Continue quitting')">
      <div class="close-review" data-testid="close-review">
        <section v-if="!closeReview?.tabId && reviewEdited" data-testid="quit-ai-review">
          <button type="button" @click="closeReview=undefined">{{ t('aiReview.resumeEdits') }}</button>
          <span>{{ t('aiReview.unapplied') }}</span>
        </section>
        <fieldset v-if="reviewTabs.length" class="quit-projects" :disabled="reviewEdited">
        <section v-for="tab in reviewTabs" :key="tab.tabId">
          <button v-if="tabs.isProtected(tab)" @click="reviewItem(tab.tabId)">{{ t("tabs.protected") }}</button>
          <template v-else>
          <strong>{{tab.projectName}}</strong>
          <span v-if="draftLabels.get(tab.tabId)?.length"> · {{ draftLabels.get(tab.tabId)?.length }} {{currentLocale()==='zh-CN'?'项未保存':'unsaved'}}</span>
          <template v-if="tab.tabId===tabs.activeTabId && unsaved.length">
            <div v-for="row in unsaved" :key="row.key">
              <button @click="reviewItem(tab.tabId,row)">{{row.place.title}}</button>
              <span v-if="row.status">{{row.status}}</span>
              <button v-if="row.place.view==='wf'||row.place.pane==='datasets'||row.place.pane==='suites'||row.place.pane==='container'" :disabled="row.blocked || (row.place.pane==='container' && !settings.writable.value)" @click="reviewItem(tab.tabId,row,true)">{{t('common.save')}}</button>
              <button v-if="row.discard" :disabled="row.blocked" @click="confirmReviewDiscard(row)">{{t('common.discardChanges')}}</button>
            </div>
          </template>
          <div v-else><button @click="reviewItem(tab.tabId)">{{draftLabels.get(tab.tabId)?.join(' · ')||t('tabs.draft')}}</button></div>
          <div v-for="(name,i) in otherDrafts(tab)" :key="i">{{name}}</div>
          </template>
        </section>
        </fieldset>
        <p v-if="!closeReview?.tabId">{{currentLocale()==='zh-CN'?'放弃并退出将清除以上项目的所有未保存修改。':'Discarding and quitting clears all unsaved changes in these projects.'}}</p>
        <p v-else>{{currentLocale()==='zh-CN'?'放弃并关闭会清除本项目的全部未保存修改。':'Discard and close removes all unsaved changes in this project.'}}</p>
        <p v-if="!reviewTabs.length && !reviewEdited">{{t("tabs.closeConfirm")}}</p>
      </div>
    </ConfirmDialog>
    <DebugHistory ref="debugReader" :ai="ai" :open="historyOpen" :api="apicc" :history="debugHistory" :debug="debug" :editor="editor" :project-locator="selectedProjectLocator" :restore-free="restoreFreeHistory" :replay-free="replayFreeHistory" @collaboration="chooseCollaborationTarget" @close="closeDebugHistory" @after-close="restoreHistoryFocus" />
    <ConfirmDialog :open="!!onlineDirectory.dialog.value"
      :danger="onlineDirectory.dialog.value?.action === 'delete'" :confirm-text="t(onlineDirectory.dialog.value?.action === 'delete' ? 'common.delete' : onlineDirectory.dialog.value?.action === 'rename' ? 'common.save' : 'common.create')" :title="t(onlineDirectory.dialog.value?.action === 'delete' ? 'tree.delete' : onlineDirectory.dialog.value?.action === 'rename' ? 'tree.rename' : onlineDirectory.dialog.value?.action === 'folder' ? 'tree.newFolder' : 'tree.newCollection')"
      :input-placeholder="onlineDirectory.dialog.value?.action === 'delete' ? undefined : t('tree.namePlaceholder')" :initial-value="onlineDirectory.dialog.value?.action === 'rename' ? onlineDirectory.dialog.value.node.label : undefined"
      @confirm="confirmOnlineDirectoryDialog" @cancel="cancelOnlineDirectoryDialog">
      <template v-if="onlineDirectory.dialog.value?.action === 'delete'"><p>{{ t('tree.deleteConfirm', { name: onlineDirectory.dialog.value.node.label }) }}</p><p>{{ t('onlineDirectory.deleteImpact') }}</p></template>
    </ConfirmDialog>
    <div v-if="onlineDirectory.error.value && onlineDirectory.error.value !== 'referenced'" role="alert" class="online-directory-feedback">
      {{ t(`onlineDirectory.errors.${onlineDirectory.error.value}`) }}
      <a-button v-if="onlineDirectory.error.value === 'refresh-failed'" size="small" @click="onlineDirectory.refreshSaved()">{{ t('onlineDirectory.refresh') }}</a-button>
      <a-button v-if="onlineDirectory.structurePending.value" size="small" @click="onlineDirectory.reconcileStructure()">{{ t('onlineDirectory.verify') }}</a-button>
      <a-button v-if="onlineDirectory.structureReadyToRetry.value" size="small" @click="onlineDirectory.reconcileStructure(true)">{{ t('onlineDirectory.retry') }}</a-button>
    </div>
    <CollaborationTargetPicker v-if="pendingCollaborationSource" :api="apicc" :online="online"
      @cancel="pendingCollaborationSource = null" @connect="connectCollaborationTarget" @prepare="prepareLocalCollaboration" />
    <aside v-if="collaboration.visible" ref="sharingDrawer" class="collaboration-drawer project-sharing" role="dialog"
      :aria-label="t('collaboration.title')" @keydown.esc="closeSharing">
      <button @click="closeSharing()">{{ t(collaboration.publishing ? 'publicationWrite.hide' : 'collaboration.close') }}</button>
      <div class="sharing-scroll">
        <CollaborationPanel tabindex="-1" :collaboration="collaboration" :initial-scope="initialSharingScope"
        :workspace-name="online.activeWorkspace?.name" :project-name="online.projects.find(p => p.id === collaboration.context?.scope.projectId)?.name"
        :project="savedSharingProject?.project"
        :saved="savedSharingProject ? { revision: savedSharingProject.view.assets.version, manifestHash: savedSharingProject.view.assets.manifestHash } : undefined" :dirty="online.editorDirty || onlineProjectAdapter.editor.dirty || onlineProjectAdapter.testing.dirty || onlineProjectAdapter.workflowDesign.dirty" />
      </div>
    </aside>
    <!-- 命令面板（front-rebuild）：Ctrl+K / 顶栏搜索入口；命令清单按当前上下文生成 -->
    <CommandPalette :open="paletteOpen" :commands="paletteOpen ? paletteCommands : []" @close="closePalette" @run="runPaletteCommand" />
  </a-layout>
  </ConfigProvider>
</template>

<style>
/* Project dialogs are teleported outside the inert workbench. Only authentication and its discard confirmation stay visible. */
[data-testid="app-root"][inert],
body:has([data-testid="app-root"][inert]) :is(.ant-drawer, .ant-dropdown, .ant-popover, .ant-tooltip, .ant-notification, .action-menu),
body:has([data-testid="app-root"][inert]) .ant-modal-root:not(:has([data-testid="online-body"], [data-testid="online-logout-impact"], [data-testid="connection-impact"])) {
  display: none !important;
}
.background-task { display: flex; align-items: center; justify-content: center; gap: 10px; background: var(--accent-weak); padding: 5px 12px; font-size: 13px; }
.background-task span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.background-task strong, .background-task button { flex: none; }
.background-task button { color: var(--accent); background: var(--control-bg); border: 1px solid var(--accent-border); border-radius: var(--radius-sm, 6px); padding: 3px 9px; cursor: pointer; }
.background-task button:disabled { opacity: .55; cursor: default; }
.request-close-items { max-height: 40vh; overflow: auto; overflow-wrap: anywhere; }
.background-stress { color: var(--ant-color-primary, #2857d7); background: var(--ant-color-primary-bg, #edf4ff); cursor: pointer; border: none; padding: 5px 12px; }
.exit-impact { max-height: min(240px, 48vh); overflow: auto; overflow-wrap: anywhere; }
.online-context-unavailable { padding: 16px; }
.quit-projects { min-width: 0; padding: 0; margin: 0; border: 0; }
.quit-projects:disabled button { cursor: not-allowed; opacity: .65; }
.online-context-unavailable button + button { margin-inline-start: 8px; }
.online-directory-feedback { position: fixed; z-index: 12; inset: auto 16px 12px auto; max-width: min(440px, calc(100vw - 28px)); padding: 10px 14px; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md, 8px); box-shadow: var(--shadow-md); }
.directory-references { display:grid; grid-template-columns:minmax(0,1fr) auto; flex:none; gap:4px 12px; padding:8px 12px; max-height:25vh; overflow:auto; border-bottom:1px solid var(--border); color:var(--warn); }
.directory-references ul { grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:4px 12px; list-style:none; margin:0; padding:0; }
.directory-references button { color:var(--text); overflow-wrap:anywhere; text-align:left; text-decoration:underline; cursor:pointer; }
.sync-workbench{position:fixed;inset:56px 12px 12px max(12px,9vw);z-index:1040;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-lg,12px);box-shadow:var(--shadow-lg);min-width:0;overflow:hidden}
.project-tool-content { max-height: min(70vh, 720px); overflow: auto; min-width: 0; }
.collaboration-drawer{position:fixed;inset:24px 24px 24px max(24px,20vw);z-index:1050;background:var(--panel);border:1px solid var(--border);border-radius:var(--radius-lg,12px);box-shadow:var(--shadow-lg);padding:16px;overflow:auto;min-width:0}
.collaboration-drawer > button{height:28px;padding:0 12px;margin:0 0 12px;border:1px solid var(--border-strong);border-radius:var(--radius-sm,6px);background:var(--raised);color:var(--text-secondary);font-size:12px;cursor:pointer}
.collaboration-drawer.project-sharing { display:grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); overflow:hidden; }
.project-sharing > button { justify-self:start; }
.sharing-scroll { min-height:0; min-width:0; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; }
.collaboration-drawer > button:hover{background:var(--hover);color:var(--text)}
.collaboration-drawer > button[data-testid="collaboration-prepare-local"]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
html, body, #app { height: 100%; margin: 0; }
.app { height: 100%; min-height: 0; overflow: hidden; background: var(--workbench-background); color: var(--text); }
.app > .app-error { margin: 8px 10px 0; border-radius: var(--radius-md, 8px); }
.body { --project-rail-width: 48px; position: relative; flex: 1; display: flex; min-height: 0; overflow: hidden; background: var(--workbench-background); }
.disk-refresh-notice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0; margin: 8px 10px 0; padding: 8px 12px; background: var(--info-weak); border: 1px solid var(--info-border); border-radius: var(--radius-md, 8px); color: var(--text); font-size: 12.5px; overflow-wrap: anywhere; }
.disk-refresh-notice[role="alert"] { background: var(--fail-weak); border-color: var(--fail-border); }
.form-workbench { --workbench-rail: var(--workbench-form-rail); }
.sider-col-wrap {
  width: 264px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid var(--border);
  background: var(--workbench-directory);
}
.side-col { flex: 1; min-height: 0; }
.directory-project-tools { padding: 8px 10px; border-top: 1px solid var(--border); }
.directory-project-tools > button { display: flex; align-items: center; gap: 8px; padding: 7px 8px; width: 100%; font: inherit; border: none; background: transparent; color: var(--text); border-radius: var(--radius-sm); cursor:pointer; }
.directory-project-tools > button:hover { background: var(--hover); }
.mock-runtime { font: inherit; padding: 2px 8px; color: var(--text); border: none; border-radius: 4px; background: transparent; cursor: pointer; white-space: nowrap; }
.mock-runtime > span { color: var(--success, #169660); }
.mock-runtime:hover { background: var(--hover); }
.rail-project-tools.menu-trigger { width: 38px; height:38px; padding: 0; }
.directory-overlay { position: absolute; z-index: 12; left: var(--project-rail-width); inset-block: 0; width: min(264px, calc(100% - var(--project-rail-width))); box-shadow: var(--shadow-lg); }
@media (max-width: 1023px) {
  .sider-col-wrap:not(.directory-overlay) { width: 220px; }

}
.right-col-wrap { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; flex: 1; }
.right-col { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; flex: 1; }
.debug-split { display: flex; flex: 1; flex-direction: column; min-height: 0; padding: 0 10px 10px; overflow: hidden; }
.editor-pane, .viewer-pane {
  display: flex; flex-direction: column; min-height: 0; overflow: hidden;
  border: 1px solid var(--border); border-radius: var(--radius-lg, 12px);
  background: var(--bg); box-shadow: var(--shadow-xs);
}
.editor-pane { flex: 1; }
.split-divider {
  flex: none;
  position: relative;
  height: 12px;
  cursor: row-resize;
  background: transparent;
  touch-action: none;
}
.split-divider::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; border-top: 1px solid transparent; transition: border-color var(--dur-fast, 110ms) var(--ease-std, ease); }
.split-divider::after { content: ""; position: absolute; left: 50%; top: 50%; width: 36px; height: 4px; border-radius: 4px; background: var(--border-strong); opacity: 0; transform: translate(-50%, -50%); transition: opacity var(--dur-fast, 110ms) var(--ease-std, ease), background var(--dur-fast, 110ms) var(--ease-std, ease); }
.split-divider:hover::before, .split-divider:focus-visible::before { border-top-color: var(--border); }
.split-divider:hover::after, .split-divider:focus-visible::after { opacity: 1; background: var(--accent); }
.split-divider:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: var(--radius-xs, 4px); }
.viewer-pane { flex: none; box-sizing: border-box; }
.viewer-pane > .viewer { flex: 1; }
.response-contract { overflow:auto; padding:12px 16px; background:var(--panel) }
.response-collapsed .viewer-pane { height: 40px; }
.response-header-action {
  min-height: 26px; flex: none; padding: 0 9px;
  border: 1px solid var(--border); border-radius: var(--radius-sm, 6px);
  background: var(--bg); color: var(--text-muted); font: inherit; font-size: 12px; cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease), border-color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.response-header-action:hover { background: var(--hover); color: var(--text); border-color: var(--border-strong); }
.response-toggle { min-width: 56px; }
.debug-split.short-debug { display: block; overflow-y: auto; }
.short-debug .editor-pane { min-height: 225px; max-height: min(540px, 100vh); }
.short-debug .viewer-pane { height: max(270px, 60vh); margin-top: 8px; }
.debug-jump { flex: none; align-self: flex-start; margin: 5px 8px 0; padding: 3px 6px; border: 0; border-radius: var(--radius-xs, 4px); background: var(--subtle); color: var(--accent); font: inherit; cursor: pointer; }
.api-head { display: flex; flex: none; align-items: center; min-height: 40px; gap: 8px; padding: 6px 10px; }
.api-head .head-spacer { flex: 1; }
/* 调试/设计子视图：分段控件观感（首尾圆角、选中加粗） */
.api-head .sub-tabs .ant-radio-button-wrapper { height: 28px; line-height: 26px; padding-inline: 14px; font-weight: 500; }
.api-head .sub-tabs .ant-radio-button-wrapper:first-child { border-start-start-radius: var(--radius-sm, 6px); border-end-start-radius: var(--radius-sm, 6px); }
.api-head .sub-tabs .ant-radio-button-wrapper:last-child { border-start-end-radius: var(--radius-sm, 6px); border-end-end-radius: var(--radius-sm, 6px); }
.api-head .sub-tabs .ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled) { font-weight: 600; }
.panel-view { flex: 1; min-height: 0; overflow: auto; }
/* 设计器视图：三区布局占满内容区（画布需要确定高度的容器，否则 Vue Flow 视口失真） */
.wf-view { flex: 1; min-height: 0; overflow: hidden; }
</style>

<style scoped>
.close-review { max-height:50vh;overflow:auto }
.close-review section { padding:8px 0 }
.close-review section>div { display:flex; gap:10px; align-items:center; margin-top:6px }
.close-review button { border:none; background:none; padding:4px; cursor:pointer; color:var(--primary,#245eda) }
.close-review button:first-child { flex:1;text-align:left;overflow-wrap:anywhere }
.close-review button:disabled { opacity:.5;cursor:default }
</style>

<style scoped>
.device-notice {
  position: fixed; right: 18px; bottom: 38px; z-index: 2000;
  display: flex; align-items: center; gap: 12px; padding: 10px 14px;
  max-width: calc(100vw - 36px); border-radius: 8px; border: 1px solid var(--border, #ccd5e6);
  background: var(--surface, #fff); color: var(--text,#172642); box-shadow: 0 4px 16px #18273e1a;
}
</style>
