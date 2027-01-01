import { PrivateKeysSchema } from "../shared/privateVariables.js";
import { SynchronizationInputSchema, parseSynchronizationResult } from '../shared/synchronization.js';
import { contextBridge, ipcRenderer } from "electron";
import { OnlineExecutionResultSchema } from "../shared/online/execution.js";
import { OnlineConnectionStatusSchema } from "../shared/online/identity.js";
import { CollaborationInputSchema, CollaborationResultSchema } from '../shared/online/collaboration.js';
import { OnlineSchedulingInputSchema, parseOnlineSchedulingResult } from '../shared/online/scheduling.js';
import { IpcChannel, IpcEvent } from "../shared/channels.js";
import type { AppDirtyReply, IpcChannelName } from "../shared/channels.js";
import type { ApiccBridge, IpcInputArgsMap, IpcTransportResultMap } from "../shared/ipc-contract.js";
import { CredentialMutationResultSchema, CredentialStatusResultSchema } from "../shared/credentials.js";
import { createStressPreloadApi } from "./stressBridge.js";
import { EvidenceInvocationSchema } from "../shared/testing.js";
import { AiProgressDtoSchema } from '../shared/ai/contract.js';
import { WindowChromeChannel } from "../shared/window-chrome.js";

function invoke<Channel extends IpcChannelName>(channel: Channel, ...args: IpcInputArgsMap[Channel]): Promise<IpcTransportResultMap[Channel]> {
  return ipcRenderer.invoke(channel, ...args).then((result: unknown) => result as IpcTransportResultMap[Channel]);
}

const stressApi = createStressPreloadApi(ipcRenderer);

// Install once, before the renderer registers its callbacks. A missing or failed
// check must never grant permission to discard drafts.
let readDirty: () => AppDirtyReply = () => "unknown";
ipcRenderer.on(IpcEvent.AppDirtyCheck, (_event, requestId: unknown) => {
  if (typeof requestId !== "number" || !Number.isSafeInteger(requestId) || requestId < 1) return;
  let response: AppDirtyReply;
  try {
    response = readDirty();
  } catch {
    response = "unknown";
  }
  ipcRenderer.send(IpcEvent.AppDirtyCheckReply, requestId, response);
});

const api: ApiccBridge = {
  windowsTitleBarOverlay: process.platform === "win32",
  onlineExecution: async (input) => OnlineExecutionResultSchema.parse(await invoke(IpcChannel.OnlineExecution, input)),
  onlineCollaboration: async input => CollaborationResultSchema.parse(await invoke(IpcChannel.OnlineCollaboration, CollaborationInputSchema.parse(input))),
  synchronization: async input => parseSynchronizationResult(input, await invoke(IpcChannel.Synchronization, SynchronizationInputSchema.parse(input))),
  onlineScheduling: async input => parseOnlineSchedulingResult(input, await invoke(IpcChannel.OnlineScheduling, OnlineSchedulingInputSchema.parse(input))),
  inspectEvidence: (input) => invoke(IpcChannel.EvidenceInspect, EvidenceInvocationSchema.parse(input)),
  rerunEvidence: (input) => invoke(IpcChannel.EvidenceRerun, EvidenceInvocationSchema.parse(input)),
  cancelEvidence: (input) => invoke(IpcChannel.EvidenceCancel, EvidenceInvocationSchema.parse(input)),
  listTestingAssets: (input) => invoke(IpcChannel.TestingList, input),
  assertionOperators: () => invoke(IpcChannel.AssertionOperators),
  saveDataset: (input) => invoke(IpcChannel.DatasetSave, input),
  saveSuite: (input) => invoke(IpcChannel.SuiteSave, input),
  deleteTestingAsset: (input) => invoke(IpcChannel.TestingDelete, input),
  importDataset: (input) => invoke(IpcChannel.DatasetImport, input),
  exportDataset: (input) => invoke(IpcChannel.DatasetExport, input),
  previewSuite: (input) => invoke(IpcChannel.SuitePreview, input),
  runSuite: (input) => invoke(IpcChannel.SuiteRun, input),
  cancelSuite: (input) => invoke(IpcChannel.SuiteCancel, input),
  wsOpen: (rootPath, project) => project
    ? invoke(IpcChannel.WsOpen, rootPath, project)
    : invoke(IpcChannel.WsOpen, rootPath),
  wsResolveRoot: (rootPath) => invoke(IpcChannel.WsResolveRoot, rootPath),
  wsRefresh: (input) => invoke(IpcChannel.WsRefresh, input),
  wsObserve: (input) => invoke(IpcChannel.WsObserve, input),
  wsCreate: (rootPath, name) => invoke(IpcChannel.WsCreate, rootPath, name),
  wsPickDirectory: () => invoke(IpcChannel.WsPickDirectory),
  wsValidate: () => invoke(IpcChannel.WsValidate),
  treeGet: () => invoke(IpcChannel.TreeGet),
  nodeCreate: (input) => invoke(IpcChannel.NodeCreate, input),
  directoryInspect: input => invoke(IpcChannel.DirectoryInspect, input),
  projectRevision: input => invoke(IpcChannel.ProjectRevision, input),
  automationProposal: input => invoke(IpcChannel.AutomationProposal, input),
  containerSettingsSave: input => invoke(IpcChannel.ContainerSettingsSave, input),
  directoryApply: input => invoke(IpcChannel.DirectoryApply, input),
  nodeRename: (node, name) => invoke(IpcChannel.NodeRename, node, name),
  nodeDelete: (node) => invoke(IpcChannel.NodeDelete, node),
  envCreate: (input) => invoke(IpcChannel.EnvCreate, input),
  envVarsSave: (locator, variables) => invoke(IpcChannel.EnvVarsSave, locator, variables),
  envBaseUrlsSave: (locator, baseUrls) => invoke(IpcChannel.EnvBaseUrlsSave, locator, baseUrls),
  globalsSave: (locator, globals) => invoke(IpcChannel.GlobalsSave, locator, globals),
  stressPolicySave: (locator, policy) => invoke(IpcChannel.StressPolicySave, locator, policy),
  containerSave: (input) => invoke(IpcChannel.ContainerSave, input),
  containerGet: (target) => invoke(IpcChannel.ContainerGet, target),
  globalsGet: (locator) => invoke(IpcChannel.GlobalsGet, locator),
  apiGet: (locator) => invoke(IpcChannel.ApiGet, locator),
  apiSaveRecovery: input => invoke(IpcChannel.ApiSaveRecovery, input),
  apiCreateFromRequestDraft: (input) => invoke(IpcChannel.ApiCreateFromRequestDraft, input),
  debugProjectContext: (locator) => invoke(IpcChannel.DebugProjectContext, locator),
  apiSave: (locator, asset, expectedSourceApiRevision, preview) => preview
    ? invoke(IpcChannel.ApiSave, locator, asset, expectedSourceApiRevision, preview)
    : invoke(IpcChannel.ApiSave, locator, asset, expectedSourceApiRevision),
  apiRequestDraftSave: (locator, request, revision, fields) => invoke(IpcChannel.ApiRequestDraftSave, locator, request, revision, fields),
  caseSave: (locator, testCase, expectedSourceApiRevision, fields) => invoke(IpcChannel.CaseSave, locator, testCase, expectedSourceApiRevision, fields),
  caseDraftSave: (locator, testCase, revision, deletedCases, fields) => invoke(IpcChannel.CaseDraftSave, locator, testCase, revision, deletedCases, fields),
  caseDelete: (locator) => invoke(IpcChannel.CaseDelete, locator),
  modelList: (locator) => invoke(IpcChannel.ModelList, locator),
  modelGet: (locator) => invoke(IpcChannel.ModelGet, locator),
  modelCreate: (locator, input) => invoke(IpcChannel.ModelCreate, locator, input),
  modelSave: (locator, model) => invoke(IpcChannel.ModelSave, locator, model),
  componentList: (locator) => invoke(IpcChannel.ComponentList, locator),
  componentGet: (locator) => invoke(IpcChannel.ComponentGet, locator),
  componentCreate: (locator, input) => invoke(IpcChannel.ComponentCreate, locator, input),
  componentSave: (locator, component) => invoke(IpcChannel.ComponentSave, locator, component),
  mockGet: (locator) => invoke(IpcChannel.MockGet, locator),
  mockConfigSave: (input) => invoke(IpcChannel.MockConfigSave, input),
  mockStart: (input) => invoke(IpcChannel.MockStart, input),
  mockStop: (input) => invoke(IpcChannel.MockStop, input),
  mockReload: (input) => invoke(IpcChannel.MockReload, input),
  mockProjectClose: (input) => invoke(IpcChannel.MockProjectClose, input),
  assetReferences: (locator, assetId) => invoke(IpcChannel.AssetReferences, locator, assetId),
  debugSend: (input) => invoke(IpcChannel.DebugSend, input),
  debugStart: (input, context) => context ? invoke(IpcChannel.DebugStart, input, context) : invoke(IpcChannel.DebugStart, input),
  debugWait: (input) => invoke(IpcChannel.DebugWait, input),
  debugCancel: (input) => invoke(IpcChannel.DebugCancel, input),
  debugCookiesList: (input) => invoke(IpcChannel.DebugCookiesList, input),
  debugCookiesClear: (input) => invoke(IpcChannel.DebugCookiesClear, input),
  debugPickFile: () => invoke(IpcChannel.DebugPickFile),
  debugSaveProjected: (name, content) => invoke(IpcChannel.DebugSaveProjected, name, content),
  debugHistoryList: (filter) => invoke(IpcChannel.DebugHistoryList, filter),
  debugHistoryGet: (historyId) => invoke(IpcChannel.DebugHistoryGet, historyId),
  debugHistoryDelete: (historyId) => invoke(IpcChannel.DebugHistoryDelete, historyId),
  debugHistoryCleanup: () => invoke(IpcChannel.DebugHistoryCleanup),
  debugHistoryPreferencesGet: () => invoke(IpcChannel.DebugHistoryPreferencesGet),
  debugHistoryPreferencesUpdate: (preferences) => invoke(IpcChannel.DebugHistoryPreferencesUpdate, preferences),
  debugHistoryRestore: (input) => invoke(IpcChannel.DebugHistoryRestore, input),
  debugHistoryReplay: (input) => invoke(IpcChannel.DebugHistoryReplay, input),
  cancelCollection: (input) => invoke(IpcChannel.CancelCollection, input),
  runCollection: (input) => invoke(IpcChannel.RunCollection, input),
  previewCollection: (input) => invoke(IpcChannel.PreviewCollection, input),
  caseRunsList: input => invoke(IpcChannel.CaseRunsList, input),
  runsList: () => invoke(IpcChannel.RunsList),
  runsGet: (file, proof) => proof ? invoke(IpcChannel.RunsGet, file, proof) : invoke(IpcChannel.RunsGet, file),
  archiveReporter: input => invoke(IpcChannel.ArchiveReporter, input),
  protocolMarket: input => invoke(IpcChannel.ProtocolMarket,input),
  ...stressApi,
  privateVariables: input => ipcRenderer.invoke(IpcChannel.PrivateVariables,input).then((result:unknown)=>PrivateKeysSchema.parse(result)),
  credentialPut: (input) => ipcRenderer.invoke(IpcChannel.CredentialPut, input).then((result: unknown) => CredentialMutationResultSchema.parse(result)),
  credentialRemove: (input) => ipcRenderer.invoke(IpcChannel.CredentialRemove, input).then((result: unknown) => CredentialMutationResultSchema.parse(result)),
  credentialStatus: (input) => ipcRenderer.invoke(IpcChannel.CredentialStatus, input).then((result: unknown) => CredentialStatusResultSchema.parse(result)),
  oauthProfilesGet: (input) => invoke(IpcChannel.OAuthProfilesGet, input),
  oauthProfileSave: (input) => invoke(IpcChannel.OAuthProfileSave, input),
  oauthProfileUnlink: (input) => invoke(IpcChannel.OAuthProfileUnlink, input),
  oauthProfileAcquire: (input) => invoke(IpcChannel.OAuthProfileAcquire, input),
  oauthProfileRefresh: (input) => invoke(IpcChannel.OAuthProfileRefresh, input),
  oauthAuthorizeBegin: (input) => invoke(IpcChannel.OAuthAuthorizeBegin, input),
  oauthAuthorizeStatus: (input) => invoke(IpcChannel.OAuthAuthorizeStatus, input),
  oauthAuthorizeWait: (input) => invoke(IpcChannel.OAuthAuthorizeWait, input),
  oauthAuthorizeCancel: (input) => invoke(IpcChannel.OAuthAuthorizeCancel, input),
  networkProfilesGet: (locator) => invoke(IpcChannel.NetworkProfilesGet, locator),
  networkProfilesCheck: input => invoke(IpcChannel.NetworkProfilesCheck, input),
  networkProfilesSave: (input) => invoke(IpcChannel.NetworkProfilesSave, input),
  networkSecretImport: (input) => invoke(IpcChannel.NetworkSecretImport, input),
  importPreview: (input) => invoke(IpcChannel.ImportPreview, input),
  importPlan: (input) => invoke(IpcChannel.ImportPlan, input),
  importApply: (input) => invoke(IpcChannel.ImportApply, input),
  importUndo: (input) => invoke(IpcChannel.ImportUndo, input),
  projectClone: (locator) => invoke(IpcChannel.ProjectClone, locator),
  projectMove: (source, target) => invoke(IpcChannel.ProjectMove, source, target),
  designExport: (input) => invoke(IpcChannel.DesignExport, input),
  designPreview: (input) => invoke(IpcChannel.DesignPreview, input),
  wfList: (locator) => invoke(IpcChannel.WfList, locator),
  wfGet: (locator) => invoke(IpcChannel.WfGet, locator),
  wfCreate: (input) => invoke(IpcChannel.WfCreate, input),
  wfDelete: (locator) => invoke(IpcChannel.WfDelete, locator),
  wfRename: (locator, name) => invoke(IpcChannel.WfRename, locator, name),
  wfSave: (locator, workflow) => invoke(IpcChannel.WfSave, locator, workflow),
  wfSetStatus: (locator, next) => invoke(IpcChannel.WfSetStatus, locator, next),
  wfImpact: (input) => invoke(IpcChannel.WfImpact, input),
  wfRun: (input) => invoke(IpcChannel.WfRun, input),
  wfProgress: (input) => invoke(IpcChannel.WfProgress, input),
  wfCancel: (input) => invoke(IpcChannel.WfCancel, input),
  authConfig: (baseUrl) => invoke(IpcChannel.OnlineAuthConfig, baseUrl),
  onlineRegister: (input) => invoke(IpcChannel.OnlineRegister, input),
  onlineLogin: (input) => invoke(IpcChannel.OnlineLogin, input),
  onlineIdentity: input => invoke(IpcChannel.OnlineIdentity,input),
  onlineConnection: async input => OnlineConnectionStatusSchema.parse(await invoke(IpcChannel.OnlineConnection,input)),
  onlineLogout: owner => owner ? invoke(IpcChannel.OnlineLogout,owner) : invoke(IpcChannel.OnlineLogout),
  onMemberTarget(listener) {
    const receive=(_event:unknown,url:string)=>{if(typeof url==="string"&&url.length<=1024)listener(url);};
    ipcRenderer.on(IpcEvent.MemberTarget,receive);
    return ()=>{ipcRenderer.removeListener(IpcEvent.MemberTarget,receive);};
  },
  onOnlineExpired(listener) {
    const receive = (_event: unknown, value: {baseUrl:string;userId:string}) => {
      if (typeof value?.baseUrl === "string" && typeof value.userId === "string") listener({baseUrl:value.baseUrl,userId:value.userId});
    };
    ipcRenderer.on(IpcEvent.OnlineExpired, receive);
    return () => { ipcRenderer.removeListener(IpcEvent.OnlineExpired, receive); };
  },
  onlineResume: (input) => invoke(IpcChannel.OnlineResume, input),
  onlineMe: () => invoke(IpcChannel.OnlineMe),
  onlineWorkspaceList: owner => owner ? invoke(IpcChannel.OnlineWorkspaceList,owner) : invoke(IpcChannel.OnlineWorkspaceList),
  onlineWorkspaceCreate: (input) => invoke(IpcChannel.OnlineWorkspaceCreate, input),
  onlineTreeGet: (workspaceId,owner) => invoke(IpcChannel.OnlineTreeGet, { ...owner,workspaceId }),
  onlineFilesGet: (input) => invoke(IpcChannel.OnlineFilesGet, input),
  onlineFilePut: (input) => invoke(IpcChannel.OnlineFilePut, input),
  onlineFilesBatch: (input) => invoke(IpcChannel.OnlineFilesBatch, input),
  onlineFileDelete: (input) => invoke(IpcChannel.OnlineFileDelete, input),
  onlineWorkspaceOpen: (input) => invoke(IpcChannel.OnlineWorkspaceOpen, input),
  onlineWorkspaceActivate: (workspaceId,owner) => invoke(IpcChannel.OnlineWorkspaceActivate, { ...owner,workspaceId }),
  onlineWorkspaceClose: (input) => invoke(IpcChannel.OnlineWorkspaceClose, input),
  onlineTreeView: (workspaceId,fresh,owner) => invoke(IpcChannel.OnlineTreeView, { ...owner,workspaceId, ...(fresh?{fresh:true}:{}) }),
  onlineMigrateScan: (dir) => invoke(IpcChannel.OnlineMigrateScan, { dir }),
  onlineMigrateWrite: (input) => invoke(IpcChannel.OnlineMigrateWrite, input),
  onlineProjectMapping: (input) => invoke(IpcChannel.OnlineProjectMapping, input),
  onlineGroupsList: (workspaceId,owner) => invoke(IpcChannel.OnlineGroupsList, { ...owner,workspaceId }),
  aiSaveConfig: (input) => invoke(IpcChannel.AiSaveConfig, input),
  aiGetConfig: () => invoke(IpcChannel.AiGetConfig),
  aiSuggest: (input) => invoke(IpcChannel.AiSuggest, input),
  aiTestConfig: (input) => invoke(IpcChannel.AiTestConfig, input),
  aiSettingsRead: source => source ? invoke(IpcChannel.AiSettingsRead, source) : invoke(IpcChannel.AiSettingsRead),
  aiSettingsWrite: (input) => invoke(IpcChannel.AiSettingsWrite, input),
  aiCatalogImport: (input) => invoke(IpcChannel.AiCatalogImport, input),
  aiCatalogReload: () => invoke(IpcChannel.AiCatalogReload),
  aiConnectionTest: (input) => invoke(IpcChannel.AiConnectionTest, input),
  aiDiscover: (input) => invoke(IpcChannel.AiDiscover, input),
  aiPrepareAssistance: (input) => invoke(IpcChannel.AiPrepareAssistance, input),
  aiInspectChoices: (input) => invoke(IpcChannel.AiInspectChoices, input),
  aiReadChoicesPage: (input) => invoke(IpcChannel.AiReadChoicesPage, input),
  aiStart: (input) => invoke(IpcChannel.AiStart, input),
  aiCancel: (input) => invoke(IpcChannel.AiCancel, input),
  onAiProgress: listener => {
    const receive = (_event: unknown, value: unknown) => {
      const parsed = AiProgressDtoSchema.safeParse(value);
      if (parsed.success) listener(parsed.data);
    };
    ipcRenderer.on(IpcEvent.AiProgress, receive);
    return () => { ipcRenderer.removeListener(IpcEvent.AiProgress, receive); };
  },
  openPluginsHome: () => invoke(IpcChannel.OpenPluginsHome),
  pluginsList: () => invoke(IpcChannel.PluginsList),
  setWindowChromeTheme: (theme) => ipcRenderer.invoke(WindowChromeChannel.SetTheme, theme),
  showApplicationMenu: () => ipcRenderer.invoke(WindowChromeChannel.ShowApplicationMenu),
  requestWindowClose: () => ipcRenderer.invoke(WindowChromeChannel.RequestClose),
  onDirtyCheck: (handler, review) => {
    readDirty = () => {
      const dirty = handler();
      if (typeof dirty !== "boolean") return "unknown";
      if (review === undefined) return dirty;
      const action = review(dirty);
      if (action === "continue-review") return dirty ? "continue-review" : "resolved-review";
      if (action === false) return dirty;
      if (dirty && action === "still-reviewing") return "still-reviewing";
      if (dirty && action === true) return "reviewing";
      return "unknown";
    };
  },
};

contextBridge.exposeInMainWorld("apicc", api);
