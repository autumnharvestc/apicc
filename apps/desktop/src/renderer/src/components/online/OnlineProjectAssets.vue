<script setup lang="ts">
import OnlineSuiteExport from "./OnlineSuiteExport.vue";
import { suiteExportSource } from "./suiteExportSource.js";
import { useReportGuard } from "../../ai/reportGuard.js";
import { privateRevision } from "../../execution/privateRevision.js";
import { debugVerdict } from "../../execution/debugVerdict.js";
import { useHistoryReadMessage, useRecordMessages } from "../../execution/recordMessages.js";
import { debugEvidence } from "../../ai/evidenceNavigation.js";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { computed, watchEffect, nextTick, onBeforeUnmount, provide, reactive, ref, shallowReactive, shallowRef, watch } from "vue";
import { evidenceRow, evidenceRowKey } from "../../execution/evidenceRows.js";
import { revisionCheck } from "../../execution/resultVersion.js";
import { useI18n } from "vue-i18n";
import { hasOnlinePlanEdits } from "../../stores/onlinePlanDrafts.js";
import { useWorkbenchPosition, workbenchPositionKey } from "../../stores/workbenchPosition.js";
import type { createOnlineStore } from "../../stores/online.js";
import type { createOnlineProjectAdapter } from "../../stores/onlineProjectAdapter.js";
import type { ApiRequest, ContractProject, JsonValue, Workflow, StressTarget, DebugHistoryPage, DebugHistoryRecord, DebugHistorySummary, DebugResult } from "@apitern/core";
import { DebugHistoryPageSchema, DebugHistoryReadResultSchema } from "@apitern/core/schema";
import { findProjectSaveApi } from "@apitern/core/collaboration/project-save";
import { buildBindIndex, type WfBindIndex } from "../../wf/wfBindings.js";
import EnvPanel from "../EnvPanel.vue";
import TestWorkbench from "../TestWorkbench.vue";
import TestSidebar from "../TestSidebar.vue";
import TestView from "../TestView.vue";
import type { TestingPane } from "../../../../shared/testing.js";
import type { ApiLocator } from "../../../../shared/locations.js";
import type { CaseIdentity } from "../../stores/cases.js";
import { apiSessionKey } from "../../stores/localIdentity.js";
import { caseUnit } from "../../stores/editorDiskRefresh.js";
import { resolveExecutionEnvironment, selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import WfDesigner from "../WfDesigner.vue";
import CredentialEditor from "../CredentialEditor.vue";
import OnlineMaterials from "./OnlineMaterials.vue";
import { credentialUsage } from "./materialUsage.js";
import OnlineApiEditor from "../OnlineApiEditor.vue";
import LinkedCaseDialog from "../LinkedCaseDialog.vue";
import { jsonCopy, sameDiskValue } from "../../stores/diskDrafts.js";
import ProjectAssetsPanel from "../ProjectAssetsPanel.vue";
import ActionMenu from "../ActionMenu.vue";
import { addressError } from "../../lib/requestAddress.js";
import { hasAlternateBody, requestRevision } from "../../lib/requestBody.js";
import RequestPreview from "../RequestPreview.vue";
import DebugSettings from "../DebugSettings.vue";
import { requestVersion, invocationSettings } from "../../lib/requestVersion.js";
import { copyLabel } from "../../execution/copyLabel.js";
import { canRunOnlineSavedCase, type WorkflowRunChoice } from "../../execution/savedCaseGuard.js";
import type { RequestSettingsOverride } from "@apitern/core";
import RequestCapture from "../RequestCapture.vue";
import { saveNewRequestCase, type RequestSource } from "../../stores/requestCapture.js";
import ResponseViewer from "../ResponseViewer.vue";
import ProjectConsole from "../ProjectConsole.vue";
import { Modal as AModal, Button as AButton, Drawer as ADrawer, message } from "ant-design-vue";
import OnlineRunRecordsHost from "./OnlineRunRecordsHost.vue";
import OnlineStressPanel from "./OnlineStressPanel.vue";
import { onlineExecutionLocationIssue } from "../../onlineExecutionLocation.js";
import { onlineSessionErrorKey } from "../../i18n/index.js";
import { previewOnlineSuite, runOnlineCase, runOnlineSuite, runOnlineWorkflow } from "../../execution/launch.js";
import type { SwitchView } from "../../viewSwitch.js";
import { isFullOnlineJob, type OnlineReport } from "../../../../shared/online/execution.js";
import { debugSubmissionLink, onlineConsoleRuns } from "../../stores/onlineDebugHistory.js";
import { prepareHistoryRestore, type HistoryRestore } from "../../stores/onlineHistoryRestore.js";
import OnlineHistoryRepair from "./OnlineHistoryRepair.vue";
import { locateOnlineApi } from "../../stores/online.js";
import { collaborationTime } from "./collaborationPresentation.js";
import { hasAssetControlDrafts, hasInactiveProtocolEdits } from "../../stores/assetDrafts.js";
const props = defineProps<{
  assetDirectory?: InstanceType<typeof ProjectAssetsPanel>["$props"]["assetDirectory"];
  activeEnvironment?:import("../../debugEnvironment.js").DebugEnvironmentSelection; online: ReturnType<typeof createOnlineStore>; adapter: ReturnType<typeof createOnlineProjectAdapter>; localProjects: Array<{ label: string; project: ContractProject }>; ai?: import('../../stores/ai.js').AiStore;
  view?: SwitchView; apiActivating?: boolean; materialsOpen?: boolean; assetsOpen?: boolean; titlePath?: string;
  openProject?: (workspaceId: string, projectId: string) => Promise<boolean>;
  requestDraft?: NonNullable<InstanceType<typeof OnlineApiEditor>["$props"]["draft"]> & { id: string; settings?: RequestSettingsOverride; parameters?: Record<string,string> };
  draftTargets?: InstanceType<typeof OnlineApiEditor>["$props"]["targets"];
  blank?: boolean; directoryWritable?: boolean; directoryDraft?: boolean }>();
const { t, te, locale } = useI18n();
const moduleView = computed(() => props.view ?? "api");
const position = useWorkbenchPosition(() => JSON.stringify(props.online.execution.context));
provide(workbenchPositionKey, position);
const pane = computed({ get: () => position.value.onlineTestPane, set: value => { position.value.onlineTestPane = value; } });
const runPane = computed({ get: () => position.value.runPane, set: value => { position.value.runPane = value; } });
const runVisited = ref(false);
watch(moduleView, view => { if (view === "run") runVisited.value = true; }, { immediate: true });
const publishSource = ref("");
const testPage = computed(() => pane.value === "cases" ? "api-cases" : pane.value);
async function changeTestPage(page: TestingPane | "stress") {
  if (page === testPage.value) return;
  const owner = position.value;
  if ((pane.value === "datasets" || pane.value === "suites") && !await props.adapter.testing.leave()) return;
  if (owner !== position.value) return;
  pane.value = page === "api-cases" ? "cases" : page;
  if(page==="suites"||page==="datasets")await props.adapter.testing.restorePane(page==="datasets"?"dataset":"suite");
}
const selectedApi = computed({ get: () => position.value.onlineCaseApi, set: value => { position.value.onlineCaseApi = value; } });
const stressVisited = ref(pane.value === "stress" || !!position.value.onlineStressPlanId);
const stressShortcut = ref<StressTarget>();
const stressPanel = ref<InstanceType<typeof OnlineStressPanel>>();
const stressState = computed(() => ({ dirty: !!stressPanel.value?.dirtyStressPlanId || hasOnlinePlanEdits(position.value), saving: !!stressPanel.value?.saving }));
const recordsHost = ref<InstanceType<typeof OnlineRunRecordsHost>>();
defineExpose({ reopenHistory, stressDraft:computed(() => stressPanel.value?.stressDraft),discardStress:() => stressPanel.value?.cancelPlan(), canReturn:computed(() => !!recordsHost.value?.canReturn), backToNotification: () => recordsHost.value?.backToNotification(), restoreCase, restoreStress: async (id:string) => {
  const owner = position.value;
  stressVisited.value = true;
  await nextTick();
  return position.value === owner && stressPanel.value?.restorePlan(id);
}, confirmLeave: () => stressPanel.value?.confirmLeave() ?? true, stressState });
function closeAssets() {
  emit('close-assets');
}
watch(pane, tab => { if (tab === "stress") stressVisited.value = true; });
const execution = computed(() => props.online.execution);
function apiAvailable(where: ApiLocator) {
  const latest = execution.value.latestView?.project;
  return !latest || !!findProjectSaveApi(latest, where);
}
const entries = computed(() => execution.value.project ? props.adapter.apiEntries().filter(entry => apiAvailable(entry.locator)) : []);
const bindIndex = ref<WfBindIndex | null>(null);
const readOnly = computed(() => !execution.value.context || !props.online.canEdit(`${execution.value.context.scope.projectId}/project.yaml`));
function reportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message !== "online-save-feedback") execution.value.error = message === "run-record-unavailable" ? recordMessage("unavailable") : message;
}
async function action(operation: () => unknown | Promise<unknown>) { const scope = JSON.stringify(execution.value.context); try { await operation(); } catch (error) { if (scope === JSON.stringify(execution.value.context) && execution.value.visible) reportError(error); } }
watch(() => [execution.value.context, execution.value.project], async (_, __, onCleanup) => {
  bindIndex.value = null;
  if (!execution.value.project) return;
  let active = true;
  onCleanup(() => { active = false; });
  const index = await buildBindIndex(props.adapter.workspace.tree, props.adapter.locator(), props.adapter.readBindingApi);
  if (active) bindIndex.value = index;
}, { immediate: true });
const contextKey = computed(() => JSON.stringify(execution.value.context));
// The designer may still display the previous props until the next render.
const workflowScope = ref(0);
watch([contextKey, () => JSON.stringify(execution.value.location), () => execution.value.environmentId,
  () => execution.value.view?.assets.version, () => execution.value.hasProjectUpdates],
  () => { workflowScope.value++; }, { flush: "sync" });
// A successful background poll says nothing about the user's attempt to open a restored report.
const recordMessage = useRecordMessages();
const listMessage = useHistoryReadMessage();
const stressRecordUnavailable = ref(false);
let recordVisit = 0;
watch([contextKey, moduleView, testPage, () => position.value.onlineStressPlanId], () => {
  recordVisit++;
  stressRecordUnavailable.value = false;
}, { flush: "sync" });
const projectConsole = computed(() => {
  const { context, project, submissions, projectAccessLost } = execution.value;
  return context && project && !projectAccessLost ? onlineConsoleRuns(context, project.id, submissions) : null;
});
const assetModelTarget = shallowRef<{ kind: "model"; id: string }>();
let requestedModel: { id: string; context: string } | undefined;
function viewModel(id: string) {
  if (!execution.value.project) return;
  requestedModel = { id, context: contextKey.value };
  emit("open-assets");
}
watch(() => [props.assetsOpen, contextKey.value], async (_, __, onCleanup) => {
  assetModelTarget.value = undefined;
  const requested = requestedModel;
  requestedModel = undefined;
  if (!props.assetsOpen || !execution.value.project) return;
  let active = true;
  onCleanup(() => { active = false; });
  await action(async () => {
    await props.adapter.assets.load(props.adapter.locator());
    if (active && requested?.context === contextKey.value) {
      assetModelTarget.value = { kind: "model", id: requested.id };
    }
  });
}, { immediate: true });
const businessRunIssue = computed(() => {
  if (readOnly.value) return t("projectWorkbench.readOnlyRun");
  const env = execution.value.environmentId;
  if (env && !execution.value.project?.environments.some(item => item.id === env)) return t("environmentShortcut.unavailable");
  const issue = onlineExecutionLocationIssue(execution.value);
  if (issue) return te(issue) ? t(issue) : issue.split(".").at(-1);
  return execution.value.running ? t("onlineExecution.runInProgress") : "";
});
function localCancelled(code?: string) { return /(?:^|:\s*)local-run-cancelled$/.test(code ?? ''); }
function issueText(code: string) {
  if (code === "workbenchPosition.unavailable") return t(code);
  const session = onlineSessionErrorKey(code);
  if (session) return t(session);
  const reason = code.split("Error: ").at(-1)?.trim() ?? code;
  if (reason === "local-run-cancelled") return t("runRecords.cancelledLocal");
  const [key, ...context] = reason.split(/[:\s]+/);
  const translation = key === "invalid-core-output" ? "onlineExecution.invalidOutput" : `onlineExecution.reasons.${key}`;
  return te(translation) ? [t(translation), ...context].join(" ") : code;
}
const pendingApi = ref("");
let caseRead = 0;
async function locateRun(identity: import("@apitern/core").EvidenceIdentity) {
  if (moduleView.value !== "run" || identity.projectId !== props.adapter.locator().projectId) return;
  if (identity.locator) return visitWorkflowCase(identity);
  const { workflowId, nodeId } = identity;
  const owner = position.value, design = props.adapter.workflowDesign;
  const current = execution.value.latestView?.project ?? execution.value.project;
  if (workflowId && !current?.workflows.some(item => item.id === workflowId)) throw new Error(locale.value.startsWith("zh")
    ? "当前项目中找不到该工作流。" : "This workflow no longer exists in the current project.");
  if (!workflowId || !await design.visit(props.adapter.editorRoot(), { ...props.adapter.locator(), workflowId },
    () => owner === position.value && moduleView.value === "run", nodeId)) throw new Error(t("wf.report.missing"));
  if (owner !== position.value || moduleView.value !== "run") return;
  if (nodeId) { design.selectedNode = nodeId; design.selectedEdge = null; }
  emit("update:view","wf");
}
async function restoreCase(where: ApiLocator, item: { caseId:string; scope:string } | undefined, valid: () => boolean,
  prepareVisit?: () => void) {
  if (!valid()) return false;
  const found = entries.value.find(entry => apiSessionKey("",entry.locator) === apiSessionKey("",where));
  if (!found) return false;
  const session = props.adapter.editor.sessions[apiSessionKey(props.adapter.editorRoot(), found.locator)];
  if (item && !(session?.api ?? found.asset).cases.some(row => row.id === item.caseId && row.scope === item.scope)) return false;
  const key = JSON.stringify(found.locator);
  await pickApi(key);
  if (!valid() || selectedApi.value !== key || JSON.stringify(props.adapter.editor.locator) !== key) return false;
  if (item) {
    props.adapter.cases.select(item.caseId,item.scope);
    position.value.onlineCase = { api:key, caseId:item.caseId, scope:item.scope };
  }
  // Navigation records the selected case and the evidence row as one visit.
  prepareVisit?.();
  position.value.testReveal++;
  pane.value = "cases";
  emit("update:view","test");
  return true;
}
async function visitWorkflowCase(identity:import("@apitern/core").EvidenceIdentity) {
  const source = moduleView.value;
  const target=identity.locator, owner=contextKey.value;
  if(!target|| (source !== "wf" && source !== "run") || identity.projectId!==props.adapter.locator().projectId)return;
  const found=entries.value.find(row=>row.locator.collectionId===target.collectionId && row.locator.apiId===target.apiId &&
    JSON.stringify(row.locator.folderIds)===JSON.stringify(target.folderIds));
  const session = found && props.adapter.editor.sessions[apiSessionKey(props.adapter.editorRoot(), found.locator)];
  if(!found || !(session?.api ?? found.asset).cases.some(item => item.id === target.caseId && item.scope === target.scope)
    || !findProjectSaveApi(execution.value.latestView?.project ?? execution.value.project!, found.locator)?.cases.some(item => item.id === target.caseId && item.scope === target.scope))
    throw new Error(t("wf.checks.missing"));
  const view = execution.value.latestView ?? execution.value.view;
  const check = await revisionCheck(view?.project)(identity.definitionRevision);
  const revision = !check.changed && check.definitionRevision ? view?.assets.manifestHash ?? "" : "";
  // A first editor load refreshes the project. The same snapshot can arrive as a new object.
  const valid = () => {
    const current = execution.value.latestView ?? execution.value.view;
    return contextKey.value === owner && moduleView.value === source && !execution.value.projectAccessLost
      && !!view?.project && !!current?.project && current.project.id === view.project.id
      && current.assets.version === view.assets.version && current.assets.manifestHash === view.assets.manifestHash;
  };
  const key = evidenceRowKey(found.locator, target), row = evidenceRow(identity, revision);
  return restoreCase(found.locator, target, valid, () => {
    if (row) position.value.evidenceRows[key] = row; else delete position.value.evidenceRows[key];
  });
}
function pickTestingApi(where: ApiLocator, hit?:{caseId:string;scope:string}) {
  const key = apiSessionKey("", where);
  const entry = entries.value.find(item => apiSessionKey("", item.locator) === key);
  if (entry) void action(async () => {
    const owner=contextKey.value, key=JSON.stringify(entry.locator);
    await pickApi(key);
    if(hit && owner===contextKey.value && selectedApi.value===key && props.adapter.editor.api?.cases.some(row=>row.id===hit.caseId && row.scope===hit.scope))
      props.adapter.cases.select(hit.caseId,hit.scope);
  });
}
async function pickApi(key: string) {
  const entry = entries.value.find(item => JSON.stringify(item.locator) === key);
  if (!entry) return;
  const owner = contextKey.value, memory = position.value, intent = ++caseRead;
  const current = () => intent === caseRead && contextKey.value === owner && memory === position.value && key === selectedApi.value;
  pendingApi.value = key;
  selectedApi.value = key;
  try {
    await props.adapter.editor.load(entry.locator, current);
    if (!current() || JSON.stringify(props.adapter.editor.locator) !== key) return;
    const saved = memory.onlineCase;
    const list = props.adapter.editor.api?.cases ?? [];
    const first = list[0];
    props.adapter.cases.selectedCase = saved?.api === key ? { caseId: saved.caseId, scope: saved.scope }
      : first ? { caseId: first.id, scope: first.scope } : null;
  } finally { if (intent === caseRead) pendingApi.value = ""; }
}
watch(() => props.adapter.cases.selectedCase, selected => {
  const api = JSON.stringify(props.adapter.editor.locator);
  if (selected && selectedApi.value === api && props.adapter.editor.api?.cases.some(item => item.id === selected.caseId && item.scope === selected.scope))
    position.value.onlineCase = { api, ...selected };
}, { flush: "sync" });
const caseVisibility = computed(() => {
  const editor = props.adapter.editor, latest = execution.value.latestView?.project;
  const session = editor.activeKey && editor.sessions[editor.activeKey];
  if (!session || !latest || !editor.locator) return null;
  const identity = (item: { id: string; scope: string }) => JSON.stringify([item.id, item.scope]);
  const original = (JSON.parse(session.snapshot) as NonNullable<typeof editor.api>).cases;
  const readable = findProjectSaveApi(latest, editor.locator)?.cases ?? [];
  return { saved: new Set(original.map(identity)), readable: new Set(readable.map(identity)) };
});
function caseAvailable(target: CaseIdentity) {
  const visibility = caseVisibility.value, key = JSON.stringify([target.caseId, target.scope]);
  return !visibility || !visibility.saved.has(key) || visibility.readable.has(key);
}
function savedCaseIssue(target: CaseIdentity) {
  if (businessRunIssue.value) return businessRunIssue.value;
  const editor = props.adapter.editor, locator = editor.locator;
  const session = editor.activeKey && editor.sessions[editor.activeKey];
  const project = execution.value.confirmedProject();
  const api = locator && project && findProjectSaveApi(project, locator);
  if (!session || !api) return t("workbenchPosition.unavailable");
  const baseline = JSON.parse(session.snapshot) as typeof session.api;
  const match = (item: { id:string; scope:string }) => item.id === target.caseId && item.scope === target.scope;
  if (!sameProjectSaveValue(api.contract, baseline.contract) ||
      !sameProjectSaveValue(api.cases.find(match), baseline.cases.find(match))) return t("testing.staleCase");
  return "";
}
const selectedCaseIssue = computed(() => {
  if (pane.value !== "cases") return businessRunIssue.value;
  const target = props.adapter.cases.selectedCase;
  return target ? savedCaseIssue(target) : businessRunIssue.value;
});
const caseUnavailable = computed(() => {
  const selected = props.adapter.cases.selectedCase;
  if (!selected) return false;
  return !caseAvailable(selected) || !props.adapter.editor.api?.cases.some(c => c.id === selected.caseId && c.scope === selected.scope);
});
const selectedEntry = computed(() => {
  if (props.directoryDraft || props.online.editorRemoved) return;
  const project = execution.value.project, scope = execution.value.context?.scope.projectId;
  const path = props.online.editorPath;
  if (!project || !scope || !path?.startsWith(scope + "/")) return;
  const entry = locateOnlineApi(project, path.slice(scope.length + 1));
  if (entry && entry.asset.contract.id === props.online.editorApi?.contract.id) return { ...props.adapter.locator(), ...entry.target };
});

watch([() => moduleView.value === "test" && pane.value === "cases", selectedApi, entries], async ([active, key]) => {
  if (!active || !key || !execution.value.project) return;
  if (!entries.value.some(entry => JSON.stringify(entry.locator) === key)) {
    selectedApi.value = ""; props.adapter.editor.deactivate(); props.adapter.cases.selectedCase = null; execution.value.error = "workbenchPosition.unavailable"; return;
  }
  if (pendingApi.value !== key && key !== JSON.stringify(props.adapter.editor.locator)) await action(() => pickApi(key));
}, { immediate: true });
watch(contextKey, () => {
  stressVisited.value = pane.value === "stress" || !!position.value.onlineStressPlanId; stressShortcut.value = undefined;
  publishSource.value = "";
  // Each key includes the workspace, account, project and asset. Keep live receipts when switching tabs.
});
const checkingPosition = ref(false);
watch([moduleView, contextKey], async (_, __, cleanup) => {
  if (!execution.value.context || !execution.value.visible || !execution.value.project) return;
  const view = moduleView.value;
  if (view === "run" || view === "wf" && !props.adapter.workflowDesign.locator
    || view === "test" && !selectedApi.value && !props.adapter.testing.dataset && !props.adapter.testing.suite
    || view === "api" && !props.online.editorPath || view === "envs" && !props.adapter.envs.selectedEnvironment) return;
  let current = true;
  cleanup(() => { current = false; checkingPosition.value = false; });
  checkingPosition.value = true;
  try {
    if (!await execution.value.checkForUpdates() || !current) return;
    const latest = execution.value.latestView?.project;
    if (!latest) return;
    props.adapter.validatePosition(latest);
    const path = props.online.editorPath, context = execution.value.context;
    if (moduleView.value === "api" && context && path && !locateOnlineApi(latest, path.slice(context.scope.projectId.length + 1))) {
      await props.online.selectNode("project", context.scope.projectId);
      if (current) { position.value.apiPath = ""; execution.value.error = "workbenchPosition.unavailable"; }
    }
  } finally { if (current) checkingPosition.value = false; }
}, { immediate: true });
const draft = computed(() => props.directoryDraft ? props.requestDraft : undefined);
const request = computed(() => draft.value?.request ?? props.online.editorApi?.contract.request);
const requestKey = computed(() => draft.value ? 'draft/' + draft.value.id : props.online.editorPath);
const debugPathKey = computed(() => JSON.stringify([contextKey.value, requestKey.value]));
const debugSettingsOpen = ref(false), previewOpen = ref(false);
const linkedCasesOpen = ref(false), linkedCase = ref<CaseIdentity>();
const linkedTitle = computed(() => locale.value.startsWith("zh") ? "关联用例" : "Linked cases");
const apiPane=ref<HTMLElement>();
const compactSuggestions=ref(false);
watch(apiPane,(pane,_,cleanup)=>{
  if (!pane) return;
  const measure=()=>{compactSuggestions.value=(pane.clientWidth || window.innerWidth)<680;};
  const observer=typeof ResizeObserver==="undefined"?undefined:new ResizeObserver(measure);
  observer?.observe(pane);
  window.addEventListener("resize",measure);
  measure();
  cleanup(()=>{observer?.disconnect();window.removeEventListener("resize",measure);});
});
function debugMenu(key: string) {
  if (key==="suggest-cases" && !pendingApi.value && !draft.value && selectedEntry.value) {
    const trigger=apiPane.value?.querySelector<HTMLElement>('[data-testid="online-debug-more"]');
    void action(()=>suggestOnlineCases(trigger??null));
    return;
  }
  if (key === "settings") debugSettingsOpen.value = true;
  else if (key === "cases" && selectedEntry.value && !draft.value) {
    linkedCase.value = undefined;
    linkedCasesOpen.value = true;
  }
  else if (key === "preview") previewOpen.value = true;
  else if (key === "session") newDebugSession();
}
const requestBuffer = computed(() => {
  const id = props.online.activeWorkspaceId, path = props.online.editorPath;
  return !draft.value && id && path ? props.online.sessions[id]?.buffers[path] : undefined;
});
const debugParameters = computed(() => draft.value?.parameters ?? requestBuffer.value?.debugParameters ?? {});
// The API buffer contains api.yaml only. Case files belong to the accepted project snapshot.
const savedEntry = computed(() => {
  if (!linkedCasesOpen.value || !selectedEntry.value || execution.value.projectAccessLost) return;
  const snapshot = execution.value.confirmedProject();
  return snapshot && findProjectSaveApi(snapshot, selectedEntry.value);
});
const selectedCase = computed(() => {
  const items = savedEntry.value?.cases, selected = linkedCase.value;
  return selected ? items?.find(item => item.id === selected.caseId && item.scope === selected.scope) : items?.[0];
});
const linkedSource = computed(() => selectedCase.value?.requestOverride ?? savedEntry.value?.contract.request);
function alternateBodyStamp(current?: ApiRequest) {
  return hasAlternateBody(current) ? String(requestRevision(current)) : undefined;
}
const replacingInputs = ref<string>();
watchEffect(() => {
  replacingInputs.value = linkedCasesOpen.value ? alternateBodyStamp(request.value) : undefined;
});
const loadBlocked = computed(() => {
  const slot = requestBuffer.value;
  if (!slot?.api || !savedEntry.value || !selectedCase.value) return t("testPresentation.noCases");
  const key = apiSessionKey(props.adapter.editorRoot(), selectedEntry.value!);
  const session = props.adapter.editor.sessions[key];
  const { id, scope } = selectedCase.value;
  if (session) {
    const draft = session.api.cases.find(item => item.id === id && item.scope === scope);
    const invalid = props.adapter.cases.diskDraftUnits(key, session.generation).includes(caseUnit({ caseId: id, scope }));
    if (invalid || props.adapter.cases.hasUnresolvedRestoreInput(key, session.generation,{caseId:id,scope}) || !sameDiskValue(draft, selectedCase.value)) {
      return locale.value.startsWith("zh") ? "请先在「测试」中核对并保存此用例。" : "Review and save this case in Tests first.";
    }
  }
  const latest = execution.value.latestView?.project;
  if (slot.conflict || slot.loading || execution.value.saveFeedback?.status === "unknown"
    || (latest && !sameDiskValue(findProjectSaveApi(latest, selectedEntry.value!), savedEntry.value))) {
    return locale.value.startsWith("zh") ? "请先核对项目更新和用例版本。" : "Review project updates and the saved case first.";
  }
  return "";
});
const loadOnlyIssue = computed(() => {
  const slot = requestBuffer.value;
  if (slot && (hasAssetControlDrafts(slot, "request") || hasInactiveProtocolEdits(slot))) {
    return locale.value.startsWith("zh") ? "请先处理未完成的请求字段或其他协议草稿。" : "Resolve unfinished request fields or other protocol drafts first.";
  }
  return "";
});
const loadReadOnly = computed(() => {
  const context = execution.value.context;
  if (!context || props.online.activeWorkspaceId !== context.scope.workspaceId) return true;
  const session = props.online.sessions[context.scope.workspaceId];
  return !session || session.workspace.myRole === "VIEWER" || !!session.ownerId && session.ownerId !== context.ownerId
    || !session.projects.some(row => row.id === context.scope.projectId)
    || readOnly.value || !props.online.canEdit(props.online.editorPath);
});
const linkedRunBusy = ref(false);
const linkedRunIssue = computed(() => {
  const item = selectedCase.value, locator = selectedEntry.value, project = execution.value.project;
  if (!item || !locator || !project || !savedEntry.value) return t("testPresentation.noCases");
  if (loadReadOnly.value) return t("projectWorkbench.readOnlyRun");
  if (linkedRunBusy.value || props.online.saving) return t("testWorkbench.otherRun");
  if (businessRunIssue.value) return businessRunIssue.value;
  if (execution.value.hasProjectUpdates) return t("onlineTesting.saveBlocked");
  try {
    const {chain} = resolveExecutionEnvironment(project,locator.collectionId,execution.value.environmentId);
    if (selectEffectiveCases(savedEntry.value.cases,chain,item.id)[0]?.scope !== item.scope) return t("testWorkbench.scopeUnavailable");
  } catch { return t("environmentShortcut.unavailable"); }
  return "";
});
const linkedRunOwners = reactive(new Map<string,string>());
async function runLinkedCase() {
  const locator = selectedEntry.value, item = selectedCase.value, address = debugPathKey.value;
  if (!linkedCasesOpen.value || !locator || !item || loadBlocked.value || linkedRunIssue.value) return;
  linkedRunBusy.value = true;
  try {
    const previous = execution.value.resultSelection;
    const pending = runOnlineCase(execution.value,locator,{caseId:item.id,scope:item.scope});
    const selection = execution.value.resultSelection;
    if (selection && selection !== previous && "runId" in selection) {
      // Only submissions made by this API dialog belong in its response viewer.
      for (const id of linkedRunOwners.keys()) if (!execution.value.submissions.some(row=>row.runId===id)) linkedRunOwners.delete(id);
      linkedRunOwners.set(selection.runId,address);
      debugHistorySelection.set(address,selection.runId);
      responseOpen.value = true;
      linkedCasesOpen.value = false;
    }
    await pending;
  } finally { linkedRunBusy.value = false; }
}
function loadLinkedCase() {
  const slot = requestBuffer.value, template = linkedSource.value;
  if (!linkedCasesOpen.value || !slot?.api || !template || loadBlocked.value || loadOnlyIssue.value || loadReadOnly.value
    || props.online.saving || execution.value.running) return;
  // A round trip to the same body object can change its WeakMap drafts without
  // triggering a render. Refresh the preview and require a new confirmation.
  const current = alternateBodyStamp(slot.api.contract.request);
  if (current !== replacingInputs.value) {
    replacingInputs.value = current;
    return;
  }
  slot.api.contract.request = jsonCopy(template);
  delete slot.inactiveProtocols;
  delete slot.protocolBaseline;
  slot.debugParameters = {};
  linkedCasesOpen.value = false;
}
watch([debugPathKey, moduleView, requestBuffer], () => { linkedCasesOpen.value = false; }, { flush: "sync" });
function resetParameters() {
  if (draft.value) draft.value.parameters = {};
  else if (requestBuffer.value) requestBuffer.value.debugParameters = {};
}
const debugSettings = computed({
  get: (): RequestSettingsOverride => draft.value?.settings ?? requestBuffer.value?.debugSettings ?? {},
  set: value => {
    if (draft.value) draft.value.settings = value;
    else if (requestBuffer.value) requestBuffer.value.debugSettings = value;
  }
});
watch([debugPathKey, moduleView], () => { debugSettingsOpen.value = previewOpen.value = false; });
const debugHistoryOpen = ref(false);
let restoringEntry = false;
async function reopenHistory(id:string) {
  if (moduleView.value!=="api" || !selectedEntry.value) return false;
  const path=debugPathKey.value;
  restoringEntry=true; debugHistoryOpen.value=true; restoringEntry=false;
  if (!debugHistory.value.some(row=>row.runId===id)) await loadDebugHistory();
  await nextTick();
  if (!debugHistoryOpen.value || debugPathKey.value!==path) return false;
  const button=Array.from(document.querySelectorAll<HTMLElement>(".ant-drawer-open .debug-history-list [data-run-id]"))
    .find(node=>node.dataset.runId===id);
  if (!button) { historyReadError.value=t("onlineDebugHistory.unavailable"); return true; }
  button.scrollIntoView?.({block:"center"});button.focus({preventScroll:true});
  return true;
}
const debugHistorySelection = reactive(new Map<string, string>());
const historyPages = shallowReactive(new Map<string, DebugHistoryPage>());
const historyRecords = shallowReactive(new Map<string, DebugHistoryRecord>());
const historyListLoading = ref(false), historyReadLoading = ref(false);
const historyListError = ref(""), historyReadError = ref(""), historyRetryId = ref("");
const retryRestore = ref(false);
const historyRepair = shallowRef<{ runId: string; plan?: HistoryRestore }>();
const restoreDisabled = computed(() => readOnly.value || props.online.saving || execution.value.projectAccessLost
  || !!props.directoryDraft || !selectedEntry.value || execution.value.saveFeedback?.status === "unknown");
const historyReadDiagnostics = ref<DebugHistoryPage["diagnostics"]>([]);
let historyListIntent = 0, historyReadIntent = 0, historyMounted = true;
const historyRecordKey = (runId: string, path = debugPathKey.value) => JSON.stringify([path, runId]);
const historyPage = computed(() => historyPages.get(debugPathKey.value));
const historyDiagnostics = computed(() => [...new Map([...(historyPage.value?.diagnostics ?? []), ...historyReadDiagnostics.value]
  .map(item => [`${item.code}:${item.historyId ?? ""}`, item])).values()]);
function historyFailure(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  const session = onlineSessionErrorKey(text);
  if (session) return t(session);
  const key = /^[a-z][a-z-]+$/.test(text) ? `onlineExecution.reasons.${text}` : "";
  return key && te(key) ? t(key) : t("onlineDebugHistory.loadFailed");
}
watch([debugPathKey, moduleView], () => {
  historyListIntent++; historyReadIntent++;
  historyListLoading.value = false; historyReadLoading.value = false;
  historyListError.value = ""; historyReadError.value = ""; historyRetryId.value = ""; historyReadDiagnostics.value = [];
  debugHistoryOpen.value = false;
}, { flush: "sync" });
watch(()=>execution.value.historyRestriction,restriction=>{
  if (!restriction || restriction.job || restriction.missing) return;
  // A project-wide denial must also invalidate pages held outside the run store.
  const current=contextKey.value;
  const belongs=(path:string)=>JSON.parse(path)[0]===current;
  for (const path of historyPages.keys()) if (belongs(path)) historyPages.delete(path);
  for (const path of debugHistorySelection.keys()) if (belongs(path)) debugHistorySelection.delete(path);
  for (const key of historyRecords.keys()) if (belongs(JSON.parse(key)[0])) historyRecords.delete(key);
  historyListIntent++; historyReadIntent++;
  historyRepair.value=undefined;
  historyListLoading.value=historyReadLoading.value=false;
  historyReadDiagnostics.value=[];
  debugHistoryOpen.value=false;
},{flush:"sync"});
watch(debugHistoryOpen, open => {
  historyRepair.value = undefined;
  if (open) { historyReadError.value = ""; historyRetryId.value = ""; historyReadDiagnostics.value = []; if (!restoringEntry) void loadDebugHistory(); }
  else { historyListIntent++; historyReadIntent++; historyListLoading.value = false; historyReadLoading.value = false; }
}, { flush: "sync" });
onBeforeUnmount(() => { historyMounted = false; historyListIntent++; historyReadIntent++; });
async function loadDebugHistory(append = false) {
  const context = execution.value.context, locator = selectedEntry.value, path = debugPathKey.value;
  const offset = append ? historyPage.value?.nextOffset : 0;
  if (!context || !locator || offset === undefined || historyListLoading.value) return;
  const intent = ++historyListIntent;
  const current = () => historyMounted && intent === historyListIntent && path === debugPathKey.value && moduleView.value === "api" && debugHistoryOpen.value;
  historyListLoading.value = true; historyListError.value = "";
  try {
    const page = DebugHistoryPageSchema.parse(await props.adapter.bridge.onlineExecution({ operation: "debugHistoryList", context, locator, offset }));
    if (!current()) return;
    const items = [...new Map([...(append ? historyPages.get(path)?.items ?? [] : []), ...page.items].map(item => [item.runId, item])).values()];
    historyPages.set(path, { ...page, items, ...(page.nextOffset !== undefined && page.nextOffset <= offset ? { nextOffset: undefined } : {}) });
  } catch (error) { if (current()) historyListError.value = historyFailure(error); }
  finally { if (current()) historyListLoading.value = false; }
}
const sessionDebugHistory = computed(() => {
  if (draft.value) return execution.value.submissions.filter(item => item.target.debugDraftId === draft.value!.id);
  const where = selectedEntry.value;
  if (!where) return [];
  return execution.value.submissions.filter(item => {
    if (item.target.debugDraftId && item.target.debugDraftId === requestBuffer.value?.debugDraftId) return true;
    if (linkedRunOwners.get(item.runId) === debugPathKey.value) return true;
    const saved = item.target.debugRequestLocator;
    return saved && saved.workspaceId === where.workspaceId && saved.groupId === where.groupId
      && saved.projectId === where.projectId && saved.apiId === where.apiId;
  });
});
const debugHistory = computed(() => {
  const byResult = new Map((historyPage.value?.items ?? []).map(item => [item.runId, item]));
  const sessions = sessionDebugHistory.value.map(item => {
    const link = debugSubmissionLink(item);
    const saved = link && byResult.get(link.runId);
    if (saved) byResult.delete(saved.runId);
    const output = item.result?.output ?? item.localReport?.output;
    const error = item.error || (output?.kind === "failure" ? output.error : item.localReport?.reasonCode);
    const result: DebugHistorySummary["result"] | undefined = saved?.result ?? link?.result
      ?? (item.job?.cancelState === "confirmed" || localCancelled(error) ? "aborted" : error ? "failed" : undefined);
    return { runId: item.runId, submissionId: item.runId, resultId: link?.runId, targetName: item.targetName, submittedAt: item.submittedAt,
      locationName: item.locationName || t(item.location.kind === "local" ? "onlineExecution.local" : "onlineExecution.agent"),
      error, pending: item.pending, result, historyId: saved?.historyId };
  });
  const saved = [...byResult.values()].map(item => ({ runId: item.runId, resultId: item.runId, submissionId: undefined, targetName: item.apiName,
    submittedAt: item.createdAt, locationName: t("onlineDebugHistory.saved"), error: "", pending: false, result: item.result, historyId: item.historyId }));
  return [...sessions, ...saved].sort((left, right) => Date.parse(right.submittedAt) - Date.parse(left.submittedAt));
});
const debugSubmission = computed(() => {
  const selected = debugHistorySelection.get(debugPathKey.value);
  return selected ? sessionDebugHistory.value.find(item => item.runId === selected || debugSubmissionLink(item)?.runId === selected) : sessionDebugHistory.value[0];
});
const selectedHistoryRecord = computed(() => {
  const selected = debugHistorySelection.get(debugPathKey.value);
  return selected ? historyRecords.get(historyRecordKey(selected)) : undefined;
});
function finishHistorySelection(runId: string) {
  debugHistorySelection.set(debugPathKey.value, runId);
  responseOpen.value = true;
  debugHistoryOpen.value = false;
}
function restoreHistoryRequest(source: RequestSource,runId=historyRepair.value?.runId) {
  if (restoreDisabled.value || !debugHistoryOpen.value || moduleView.value !== "api") return;
  if (runId) emit("history-origin",runId);
  debugHistoryOpen.value = false;
  emit("restore-request", source);
}
function analysisRef(row: typeof debugHistory.value[number]): import("../../../../shared/ai/contract.js").AiReportRef | null {
  if (row.pending) return null;
  const locator = selectedEntry.value;
  if (row.historyId && locator) return { kind: "debug", historyId: row.historyId, owner: { sourceKind: "asset", mode: "request", locator } };
  const item = sessionDebugHistory.value.find(entry => entry.runId === row.submissionId);
  if (item?.location.kind === "agent" && item.job && isFullOnlineJob(item.job) && item.job.reportState === "archived") {
    return { kind: "online", runId: item.job.jobId, location: { kind: "agent", agentId: item.job.agentId } };
  }
  if (item?.location.kind === "local" && (item.result?.output?.kind === "debug" || item.localReport?.output?.kind === "debug")) {
    return { kind: "online", runId: item.runId, location: { kind: "local" } };
  }
  return null;
}
const guardReport = useReportGuard([debugPathKey, moduleView]);
const historyPanel = ref<HTMLElement>();
const analysisReturn = shallowRef<{ path:typeof debugPathKey.value; runId:string }>();
watch([debugPathKey,moduleView,debugHistoryOpen],()=>{ analysisReturn.value=undefined; },{flush:"sync"});
watch([()=>props.ai?.drawerOpen,()=>props.ai?.configDialogOpen,historyPanel],([drawer,settings,panel])=>{
  if (!drawer && !settings && panel && analysisReturn.value) {
    // A re-mounted, already open drawer has no enter transition to signal.
    void nextTick(()=>restoreAnalysisButton(true));
  }
},{flush:"post"});
function restoreAnalysisButton(open:boolean) {
  const target=analysisReturn.value;
  if (!open || !target || props.ai?.drawerOpen || props.ai?.configDialogOpen || !debugHistoryOpen.value) return;
  if (target.path!==debugPathKey.value || !historyPanel.value?.isConnected) return;
  analysisReturn.value=undefined;
  const row=Array.from(historyPanel.value?.querySelectorAll<HTMLElement>("[data-analysis-id]") ?? [])
    .find(button=>button.dataset.analysisId===target.runId);
  const button=row ?? historyPanel.value?.querySelector<HTMLElement>('[data-testid="online-debug-history-refresh"]');
  if (!button) return;
  button.focus();
  // Ant's initial autofocus may subsequently move focus to the drawer shell.
  requestAnimationFrame(()=>{
    if (button.isConnected && historyPanel.value && debugHistoryOpen.value && target.path===debugPathKey.value &&
        (document.activeElement===document.body || document.activeElement===button.closest(".ant-drawer"))) button.focus();
  });
}
function analyzeHistory(row: typeof debugHistory.value[number]) {
  const context = execution.value.context, report = analysisRef(row), path = debugPathKey.value;
  if (!props.ai || !context || !report) return;
  analysisReturn.value={path,runId:row.runId};
  const selection = JSON.stringify(report);
  const selected = () => debugSelection.value === row.runId && !!debugOutput.value;
  let readingEvidence = false;
  const location=sessionDebugHistory.value.find(item=>item.runId===row.submissionId)?.location.kind;
  void props.ai.prepareReportAnalysis({ source: { kind: 'online', context }, report, displayed: row, location,
    canLocateEvidence: evidence => selected() && !!debugEvidence(evidence, debugOutput.value!),
    locateEvidence: async evidence => {
      if (!selected()) return;
      const displayed = debugOutput.value, target = displayed && debugEvidence(evidence, displayed);
      if (!target || !props.ai) return;
      readingEvidence = true;
      responseOpen.value = true;
      debugHistoryOpen.value = false;
      props.ai.drawerOpen = false;
      await nextTick();
      if (selected() && path === debugPathKey.value && displayed === debugOutput.value) responseViewer.value?.revealEvidence(target);
    },
    isCurrent: guardReport(() => historyMounted && (debugHistoryOpen.value || readingEvidence && selected()) && moduleView.value === "api" && path === debugPathKey.value
      && debugHistory.value.some(item => item.runId === row.runId && JSON.stringify(analysisRef(item)) === selection)) });
}
async function selectDebugHistory(runId: string, restore = false) {
  const row = debugHistory.value.find(item => item.runId === runId);
  if (!row || restore && restoreDisabled.value) return;
  historyRepair.value = undefined;
  const submission = sessionDebugHistory.value.find(item => item.runId === runId);
  if (submission && !restore) { finishHistorySelection(runId); return; }
  const context = execution.value.context, locator = selectedEntry.value, path = debugPathKey.value;
  if (!context || !locator) return;
  const intent = ++historyReadIntent;
  const current = () => historyMounted && intent === historyReadIntent && path === debugPathKey.value && moduleView.value === "api" && debugHistoryOpen.value;
  const finish = (result?: DebugResult) => {
    if (!current()) return;
    if (!restore) { finishHistorySelection(runId); return; }
    if (restoreDisabled.value) return;
    const plan = result && prepareHistoryRestore(result, locator);
    const source = plan?.complete([]);
    if (source) restoreHistoryRequest(source,runId);
    else historyRepair.value = { runId, plan };
  };
  historyReadLoading.value = true; historyReadError.value = ""; historyRetryId.value = runId; retryRestore.value = restore; historyReadDiagnostics.value = [];
  try {
    const output = submission?.result?.output ?? submission?.localReport?.output ?? (submission && debugSelection.value === runId ? agentReport.value?.output : undefined);
    if (output?.kind === "debug") return finish(output.result);
    const cached = row.resultId && historyRecords.get(historyRecordKey(row.resultId));
    if (cached && cached.historyId === row.historyId) return finish(historicalResult(cached));
    if (!row.historyId || !row.resultId) {
      const job = submission?.job;
      if (!job || !isFullOnlineJob(job) || job.reportState !== "archived") return finish();
      const report = await execution.value.readAgentArchive(job);
      if (!report) return;
      return finish(report.output?.kind === "debug" ? report.output.result : undefined);
    }
    const read = DebugHistoryReadResultSchema.parse(await props.adapter.bridge.onlineExecution({ operation: "debugHistoryGet", context, locator, historyId: row.historyId }));
    if (!current()) return;
    historyReadDiagnostics.value = read.diagnostics;
    if (!read.record) { historyReadError.value = t("onlineDebugHistory.unavailable"); return; }
    if (read.record.historyId !== row.historyId || read.record.result.runId !== row.resultId) throw new Error("fixed-input-mismatch");
    historyRecords.set(historyRecordKey(row.resultId, path), read.record);
    finish(historicalResult(read.record));
  } catch (error) { if (current()) historyReadError.value = historyFailure(error); }
  finally { if (current()) historyReadLoading.value = false; }
}
function historicalResult(record: DebugHistoryRecord): DebugResult {
  if (record.formatVersion === 2) return record.result;
  // The viewer uses the common safe exchange shape. Supply v1 source fields only
  // for this read-only projection; keep the original record and replay untouched.
  const { locator, sourceApiRevision, ...result } = record.result;
  return { ...result, source: locator ? { sourceKind: "asset", locator, sourceApiRevision } : { sourceKind: "unavailable" },
    exchanges: result.exchanges.map(({ case: identity, ...exchange }) => ({ ...exchange, source: identity ? { sourceKind: "asset", case: identity } : { sourceKind: "unavailable" } })),
    replay: { ...result.replay, sourceKind: "asset" },
  };
}
function newDebugSession() {
  execution.value.newDebugSession();
  message.success(t('onlineExecution.newSessionReady'));
}
const debugSelection = computed(() => debugSubmission.value?.runId ?? selectedHistoryRecord.value?.result.runId);
const debugJob = computed(() => {
  const original = debugSubmission.value?.job;
  if (!original) return;
  return execution.value.jobs.find(job => job.agentId === original.agentId && job.jobId === original.jobId && job.executionId === original.executionId) ?? original;
});
const debugPending = computed(() => !!debugSubmission.value?.pending);
const responseOpen = computed({
  get: () => position.value.responseByApi[requestKey.value ?? ""] ?? !!debugSelection.value,
  set: value => { if (requestKey.value) position.value.responseByApi[requestKey.value] = value; },
});
function useAgentResult(enabled: () => boolean, key: () => string, jobRef: typeof debugJob) {
  const archive = shallowRef<{ report: OnlineReport; authorized: () => boolean } | null>(null);
  const report = computed(() => archive.value?.authorized() ? archive.value.report : null);
  const error = ref("");
  const loading = ref(false);
  watch([enabled, key, contextKey, () => jobRef.value?.executionId,
    () => jobRef.value && isFullOnlineJob(jobRef.value) ? jobRef.value.reportState : null], async (_, __, cleanup) => {
    archive.value = null;
    error.value = "";
    loading.value = false;
    const job = jobRef.value, context = execution.value.context;
    if (!enabled() || !context || !job || !isFullOnlineJob(job) || job.reportState !== "archived") return;
    let current = true;
    cleanup(() => { current = false; });
    loading.value = true;
    try {
      const authorized = execution.value.captureHistoryAccess(job.jobId);
      const archived = await execution.value.readAgentArchive(job);
      if (!current || !archived || !authorized()) return;
      archive.value = { report: archived, authorized };
    } catch (cause) {
      if (current) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current) loading.value = false;
    }
  }, { immediate: true, flush: "sync" });
  return { report, error, loading };
}
const { report: agentReport, error: responseError } = useAgentResult(
  () => moduleView.value === "api", () => JSON.stringify([debugPathKey.value, debugSelection.value]), debugJob);
const debugError = computed(() => {
  const output = debugSubmission.value?.result?.output ?? debugSubmission.value?.localReport?.output ?? agentReport.value?.output;
  return responseError.value || debugSubmission.value?.error || (output?.kind === "failure" ? output.error : debugSubmission.value?.localReport?.reasonCode ?? "");
});
const liveDebugOutput = computed(() => {
  const output = debugSubmission.value?.result?.output ?? debugSubmission.value?.localReport?.output ?? agentReport.value?.output;
  return output?.kind === "debug" ? output.result : null;
});
// The parent reads the viewer's computed exchange. A new target on each parent
// render would invalidate that exchange and immediately schedule another render.
const onlineExampleTarget = computed(() => liveDebugOutput.value && !draft.value && selectedEntry.value &&
  props.online.editorApi && !readOnly.value ? {
    subject:debugPathKey.value, api:props.online.editorApi, components:execution.value.project?.components,
    disabled:debugPending.value || props.online.saving || execution.value.saveFeedback?.status === "unknown",
  } : undefined);
const debugOutput = computed(() => liveDebugOutput.value ?? (selectedHistoryRecord.value ? historicalResult(selectedHistoryRecord.value) : null));
const staleResult = computed(() => {
  const record = debugSubmission.value;
  if (!record || record.target.sentVersion === undefined) return false;
  const location = execution.value.location;
  return record.location.kind !== location.kind ||
    (record.location.kind === "agent" && location.kind === "agent" && record.location.agentId !== location.agentId) ||
    record.target.sentVersion !== requestVersion(request.value, debugParameters.value, debugSettings.value, execution.value.environmentId, location.kind==="local" ? privateRevision({root:props.adapter.editorRoot(),locator:props.adapter.locator()}) : 0);
});
const canCancelDebug = computed(() => {
  const job = debugJob.value;
  return !!debugSubmission.value && !!debugSelection.value && (execution.value.activeLocalRunId === debugSelection.value ||
    !!job?.canCancel && job.state !== "ended" && job.cancelState !== "requested");
});
async function cancelDebug() {
  if (!canCancelDebug.value) return;
  if (debugJob.value) await execution.value.cancel(debugJob.value);
  else if (debugSelection.value === execution.value.activeLocalRunId) await execution.value.cancelLocal();
}
async function showDebugRecord() {
  const id = debugSelection.value, owner = debugPathKey.value;
  if (!id) return;
  await execution.value.selectSubmission(id);
  if (owner === debugPathKey.value && moduleView.value === "api" && debugSelection.value === id) openRecords();
}
let suggestionFocus: { button: HTMLElement; current: () => boolean } | undefined;
watch([debugPathKey, moduleView, () => props.ai], () => { suggestionFocus = undefined; }, { flush: "sync" });
watch([() => props.ai?.drawerOpen, () => props.ai?.configDialogOpen], ([drawer, configuring]) => {
  // Opening settings dismisses the suggestion drawer in the same turn. Wait for both to close.
  if (drawer || configuring || !suggestionFocus) return;
  const entry = suggestionFocus;
  suggestionFocus = undefined;
  void nextTick(() => {
    if (!props.ai?.drawerOpen && !props.ai?.configDialogOpen && entry.current()) {
      const trigger = entry.button.isConnected ? entry.button : apiPane.value?.querySelector<HTMLElement>(
        compactSuggestions.value ? '[data-testid="online-debug-more"]' : '[data-testid="ai-suggest-btn"]');
      trigger?.focus({ preventScroll: true });
    }
  });
}, { flush: "post" });
function openOnlineSuggestions(event: MouseEvent) {
  const button = event.currentTarget;
  void action(() => suggestOnlineCases(button));
}
async function suggestOnlineCases(button: EventTarget | null) {
  const where = selectedEntry.value, api = props.online.editorApi, owner = debugPathKey.value;
  const entry = where && entries.value.find(item => apiSessionKey("", item.locator) === apiSessionKey("", where));
  const version = execution.value.view?.assets.manifestHash;
  if (!entry || !api || !props.ai || props.ai.suggestLoading || readOnly.value || !version) return;
  const key = JSON.stringify(entry.locator);
  const draft = JSON.stringify({ contract: api.contract, documentation: api.documentation });
  const current = () => moduleView.value === "api" && owner === debugPathKey.value && !props.directoryDraft
    && props.online.editorApi === api && !readOnly.value && version === execution.value.view?.assets.manifestHash
    && JSON.stringify({ contract: api.contract, documentation: api.documentation }) === draft;
  await pickApi(key);
  if (!current() || selectedApi.value !== key || JSON.stringify(props.adapter.editor.locator) !== key) return;
  if (button instanceof HTMLElement) suggestionFocus = { button, current };
  await props.ai.fetchSuggestions(undefined, undefined, current, undefined, { ...JSON.parse(draft), sourceApiRevision: version });
}
async function captureOnlineCase(name: string, source: RequestSource) {
  const where = selectedEntry.value, owner = debugPathKey.value;
  if (!where || readOnly.value) throw new Error("case-capture-unavailable");
  const entry = entries.value.find(row => apiSessionKey("", row.locator) === apiSessionKey("", where));
  if (!entry) throw new Error("case-capture-unavailable");
  const key = JSON.stringify(entry.locator);
  const current = () => moduleView.value === "api" && owner === debugPathKey.value && !props.directoryDraft;
  if (pane.value !== "cases") await changeTestPage("api-cases");
  if (!current() || pane.value !== "cases") throw new Error("case-capture-cancelled");
  await pickApi(key);
  const editor = props.adapter.editor;
  if (!current() || selectedApi.value !== key || JSON.stringify(editor.locator) !== key) throw new Error("case-capture-unavailable");
  const saved = await saveNewRequestCase(editor, name, source).catch(error => {
    // The global verification action owns uncertain writes. A retry here would mint another ID.
    if (execution.value.saveFeedback?.status !== 'unknown') throw error;
  });
  if (!saved) return;
  if (!current() || selectedApi.value !== key) return;
  const identity = { caseId: saved.id, scope: saved.scope };
  props.adapter.cases.selectedCase = identity;
  position.value.onlineCase = { api:key, ...identity };
  emit("update:view", "test");
}

async function debugRequest() {
  const locator = selectedEntry.value, requestValue = request.value;
  if (!requestValue || addressError(requestValue) || businessRunIssue.value || !execution.value.project) return;
  if (draft.value ? (!props.directoryWritable || draft.value.busy || draft.value.pending) : (!locator || !props.online.canEdit(props.online.editorPath))) return;
  const address = debugPathKey.value, before = execution.value.resultSelection;
  debugHistorySelection.delete(address);
  responseError.value = "";
  const pending = execution.value.run({ kind: "debug", invocation: {
    ...(draft.value ? { mode: "free" as const, draftId: draft.value.id, project: props.adapter.locator(),
        ...(draft.value.copy ? {copyLabel:copyLabel(draft.value.name,!!draft.value.copyFromDraft,locale.value)} : {}) }
      : { mode: "request" as const, locator: locator! }),
    request: JSON.parse(JSON.stringify(requestValue)), parameters: { ...debugParameters.value }, fields: [],
    ...invocationSettings(requestValue, debugSettings.value),
    ...(execution.value.environmentId ? { environmentId: execution.value.environmentId } : {}),
  } });
  const selected = execution.value.resultSelection;
  if (selected && selected !== before && "runId" in selected) {
    responseOpen.value = true;
  }
  try { await pending; } catch (error) {
    if (debugPathKey.value !== address) return;
    const message=error instanceof Error ? error.message : String(error);
    // An admitted request owns its own error. Its authorized report can replace
    // that error after sign-in, so do not retain a second translated copy.
    if (selected && "runId" in selected && selected.runId===debugSubmission.value?.runId && onlineSessionErrorKey(message)) {
      responseError.value="";
    } else responseError.value=issueText(message);
  }
}
const caseVersions = reactive(new Map<string,{version:string;rowIndex?:number;fullVerdict?:string}>());
const stoppingCases = reactive(new Set<string>());
async function stopCase(){
  const receipt=caseReceipt.value;
  if(!receipt || !externalCaseRun.value?.canStop || stoppingCases.has(receipt.runId)) return;
  stoppingCases.add(receipt.runId);
  try {
    if(caseJob.value) await execution.value.cancel(caseJob.value);
    else if(receipt.runId===execution.value.activeLocalRunId) await execution.value.cancelLocal();
  } catch(error) { stoppingCases.delete(receipt.runId);throw error; }
}
const businessReceipts = reactive(new Map<string, string>());
const businessKey = computed(() => {
  const adapter = props.adapter;
  const target = moduleView.value === "wf" ? adapter.workflowDesign.locator
    : pane.value === "suites" ? adapter.testing.suite?.id
    : pane.value === "cases" && adapter.cases.selectedCase ? [adapter.editor.locator, adapter.cases.selectedCase] : null;
  return target ? JSON.stringify([contextKey.value, moduleView.value === "wf" ? "workflow" : pane.value, target]) : "";
});
const businessSubmission = computed(() => {
  const id = businessReceipts.get(businessKey.value);
  return id ? execution.value.submissions.find(item => item.runId === id) : undefined;
});
const workflowSnapshots=reactive(new Map<string,{id:string;version:unknown;executionKey:string;workflow:Workflow}>());
const workflowReceipt=computed(()=>moduleView.value==="wf"?businessSubmission.value:undefined);
const workflowJob=computed(()=>{
  const original=workflowReceipt.value?.job;
  if(!original)return;
  return execution.value.jobs.find(job=>job.jobId===original.jobId && job.executionId===original.executionId)??original;
});
const workflowArchive=useAgentResult(()=>!!workflowReceipt.value,()=>JSON.stringify([businessKey.value,workflowReceipt.value?.runId]),workflowJob);
const workflowRunView=computed(()=>{
  const receipt=workflowReceipt.value;
  if(!receipt)return;
  const snapshot=workflowSnapshots.get(businessKey.value);
  const design=props.adapter.workflowDesign;
  const archive = receipt.localReport ?? workflowArchive.report.value;
  const output=receipt.result?.output??archive?.output;
  const error=receipt.error||workflowArchive.error.value||(!output && archive?.verdict!=="cancelled" && archive?.reasonCode)||(output?.kind==="failure"?output.error:"");
  const job=workflowJob.value;
  const pending=!error && (receipt.pending||workflowArchive.loading.value||!!job && !output && (job.state!=="ended" || (isFullOnlineJob(job)&&job.reportState==="pending")));
  const canStop=job ? !!job.canCancel && job.state!=="ended" && job.cancelState!=="requested" : receipt.runId===execution.value.activeLocalRunId;
  const current=snapshot?.id===receipt.runId && snapshot.version===execution.value.view?.assets.version && !design.diskConflict && !design.dirty &&
    sameProjectSaveValue(snapshot.workflow,design.workflow);
  const result=current && output?.kind==="workflow" && output.result.workflowId===design.workflowId?output.result:null;
  const stopped = archive?.verdict === "cancelled";
  const stopStatus = stopped ? "stopped" : receipt.stopRequested && !archive && !output ? pending ? "stopping" : !result ? "stopUnknown" : undefined : undefined;
  const location = receipt.location.kind === "local" ? t("onlineExecution.local") : receipt.locationName || t("onlineExecution.agent");
  const context = execution.value.context;
  const archiveId = receipt.location.kind === "local" ? receipt.runId
    : job && job.executionId === archive?.executionId && job.agentId === receipt.location.agentId ? job.jobId : undefined;
  const analysis = result && archiveId && context ? {
    executionId: receipt.location.kind === "local" ? receipt.runId : job?.executionId,
    source: { kind: "online" as const, context },
    report: { kind: "online" as const, runId: archiveId, location: receipt.location }
  } : undefined;
  return {runId: receipt.runId, analysis, matchesContext:snapshot?.executionKey===JSON.stringify([execution.value.location,execution.value.environmentId]), pending, canStop:canStop && !stopStatus, error:error && !stopStatus ? issueText(error) : "", result,
    location, stopStatus, uncertain:stopped && archive?.executionFact === "uncertain" };
});
async function stopWorkflow() {
  const record=workflowReceipt.value;
  if (!record||!workflowRunView.value?.canStop)return;
  if(workflowJob.value)await execution.value.cancel(workflowJob.value);
  else if(record.runId===execution.value.activeLocalRunId)await execution.value.cancelLocal();
}
// A group can finish after the designer is gone. Match only its original
// submission and its agent execution, never the currently selected report.
const groupReceipts = computed(() => {
  const rows = Object.values(props.adapter.workflowDesign.inputSets).flat().filter(row => row.record);
  return rows.flatMap(row => {
    const receipt = execution.value.submissions.find(item => item.runId === row.record && item.target.kind === "workflow"
      && JSON.stringify(item.context) === contextKey.value);
    if (!receipt) return [];
    const original = receipt.job;
    const job = original && (execution.value.jobs.find(item => item.jobId === original.jobId && item.executionId === original.executionId &&
      item.agentId === original.agentId) ?? original);
    const output = receipt.result?.output ?? receipt.localReport?.output;
    const verdict = output?.kind === "workflow" ? output.result.verdict : receipt.localReport?.verdict ??
      (job?.state === "ended" && "summary" in job ? job.summary?.verdict : undefined);
    const canStop = job ? job.state !== "ended" && job.canCancel && job.cancelState !== "requested"
      : receipt.runId === execution.value.activeLocalRunId && !receipt.stopRequested;
    return [{ row, receipt, job, verdict, canStop }];
  });
});
watchEffect(() => {
  for (const { row, receipt, job, verdict } of groupReceipts.value) {
    if (verdict === "passed" || verdict === "failed" || verdict === "aborted") row.status = verdict;
    else if (verdict === "cancelled") row.status = "aborted";
    else if (row.status === "running" && (receipt.error || !receipt.pending && (!job || job.state === "ended"))) row.status = "incomplete";
  }
});
const backgroundGroups = computed(() => groupReceipts.value.filter(entry =>
  entry.canStop && entry.receipt.runId !== workflowReceipt.value?.runId));
async function stopGroup(id: string) {
  const entry = backgroundGroups.value.find(item => item.receipt.runId === id);
  if (entry?.job) await execution.value.cancel(entry.job);
  else if (entry && entry.receipt.runId === execution.value.activeLocalRunId) await execution.value.cancelLocal();
}
const suiteReceipt = computed(() => {
  const id = props.adapter.testing.suite?.id;
  if (!id || !props.adapter.testing.current || moduleView.value !== "test" || pane.value !== "suites") return;
  return execution.value.submissions.find(row => JSON.stringify(row.context) === contextKey.value && row.target.kind === "suite" && row.target.suiteId === id && !row.target.suiteSourceRunId);
});
const suiteJob = computed(() => {
  const original = suiteReceipt.value?.job;
  if (!original) return;
  return execution.value.jobs.find(job => job.agentId === original.agentId && job.jobId === original.jobId && job.executionId === original.executionId) ?? original;
});
const suiteArchive = useAgentResult(() => !!suiteReceipt.value, () => JSON.stringify([contextKey.value, suiteReceipt.value?.runId]), suiteJob);
const suiteExport = computed(() => {
  const receipt=suiteReceipt.value;
  if (!receipt || execution.value.projectAccessLost || receipt.pending) return;
  const source=suiteExportSource(execution.value.project?.id,receipt.result,suiteJob.value,receipt.localReport ?? suiteArchive.report.value);
  if (source?.suiteId===receipt.target.suiteId) return source;
});
const suiteStatus = computed(() => {
  const receipt = suiteReceipt.value;
  if (!receipt) return;
  const job = suiteJob.value;
  const report = receipt.localReport ?? suiteArchive.report.value;
  const output = receipt.result?.output ?? report?.output;
  const summary = job?.state === "ended" && "summary" in job && typeof job.summary?.verdict === "string" ? job.summary.verdict : undefined;
  const verdict = report?.verdict ?? summary ?? (output?.kind === "suite"
    ? (output.result.reportFailure ? "failed" : output.result.suite?.verdict)
    : output?.kind === "failure" ? "failed" : undefined);
  const state = verdict ?? (receipt.error || suiteArchive.error.value ? "unknown"
    : job ? job.state === "ended" ? "unknown" : job.state : receipt.pending ? receipt.location.kind === "local" ? "running" : "submitting" : "unknown");
  return { runId: receipt.runId, state, previous: props.adapter.testing.dirty || (receipt.environmentId || "") !== ((execution.value.environmentId ?? props.adapter.testing.suite?.environmentId) || "") || receipt.location.kind !== execution.value.location.kind || (receipt.location.kind==="agent" && execution.value.location.kind==="agent" && receipt.location.agentId!==execution.value.location.agentId) || receipt.target.suiteVersion !== execution.value.view?.assets.version };
});
const caseReceipt = computed(() => moduleView.value === "test" && pane.value === "cases" && !caseUnavailable.value
  ? businessSubmission.value : undefined);
const caseJob = computed(() => {
  const original = caseReceipt.value?.job;
  if (!original) return;
  return execution.value.jobs.find(job => job.jobId === original.jobId && job.executionId === original.executionId) ?? original;
});
const caseArchive = useAgentResult(() => !!caseReceipt.value, () => JSON.stringify([businessKey.value, caseReceipt.value?.runId]), caseJob);
const externalCaseRun = computed<import("../../stores/debug.js").CaseRunRecord | undefined>(() => {
  const receipt = caseReceipt.value;
  if (!receipt) return;
  const report = receipt.localReport ?? caseArchive.report.value;
  const output = receipt.result?.output ?? report?.output;
  const error = receipt.error || caseArchive.error.value || (output?.kind === "failure" ? output.error : !output && report?.verdict!=="cancelled" ? report?.reasonCode : "");
  return {
    ...caseVersions.get(receipt.runId),
    uncertain:report?.executionFact==="uncertain",
    cancelled:report?.verdict==="cancelled" || caseJob.value?.cancelState==="confirmed" || localCancelled(error||""),
    stopping:stoppingCases.has(receipt.runId) || caseJob.value?.cancelState==="requested",
    canStop:caseJob.value ? !!caseJob.value.canCancel && caseJob.value.state!=="ended" && caseJob.value.cancelState!=="requested" : receipt.runId===execution.value.activeLocalRunId,
    startedAt:receipt.submittedAt,
    locationName: receipt.location.kind === "local" ? t("onlineExecution.local") : receipt.locationName || t("onlineExecution.agent"),
    environmentName: receipt.environmentName ?? null,
    pending: !error && (receipt.pending || caseArchive.loading.value || (!!caseJob.value && caseJob.value.state !== "ended" && !output)),
    result: output?.kind === "debug" ? output.result : null,
    error: error ? issueText(error) : null,
  };
});
function openCaseRecord() {
  const receipt = caseReceipt.value;
  if (receipt) void action(() => showBusinessRecord(receipt.runId));
}
async function submitBusiness(start: () => Promise<void>) {
  const owner = businessKey.value, previous = execution.value.resultSelection;
  const pending = start(), selected = execution.value.resultSelection;
  if (owner && selected && selected !== previous && "runId" in selected) businessReceipts.set(owner, selected.runId);
  await pending;
}
async function showBusinessRecord(id: string) {
  const owner = contextKey.value, view = moduleView.value, key = businessKey.value;
  const visit = ++recordVisit;
  try { await execution.value.selectSubmission(id); }
  catch (error) {
    if (visit !== recordVisit) return;
    if (view !== "test" || testPage.value !== "stress" || !(error instanceof Error) || error.message !== "run-record-unavailable") throw error;
    stressRecordUnavailable.value = true;
    return;
  }
  if (visit !== recordVisit) return;
  const selected = execution.value.resultSelection;
  const receipt = execution.value.submissions.find(item => item.runId === id);
  const matches = selected && ("runId" in selected ? selected.runId === id :
    !!receipt?.job && selected.job.jobId === receipt.job.jobId && selected.job.agentId === receipt.job.agentId && selected.job.executionId === receipt.job.executionId);
  if (matches && contextKey.value === owner && moduleView.value === view && key === businessKey.value) {
    stressRecordUnavailable.value = false;
    openRecords();
  }
}
// A parked editor may still describe an earlier manifest. Only bind a row
// when the test assets and the version submitted to execution agree.
const onlineCaseRevision = computed(() => {
  const current = execution.value, assets = current.view?.assets, testing = props.adapter.testing;
  if (!assets || !testing.current || current.hasProjectUpdates || current.projectAccessLost
      || testing.view?.context.revision !== assets.version) return;
  return assets.manifestHash;
});
async function runCase(selected: CaseIdentity, version?: string, rowIndex?: number, definitionRevision?: string) {
  const locator = props.adapter.editor.locator;
  if (!caseAvailable(selected) || !props.adapter.editor.api?.cases.some(c => c.id === selected.caseId && c.scope === selected.scope) || selectedApi.value !== JSON.stringify(locator)) return;
  props.adapter.cases.select(selected.caseId, selected.scope);
  if (!locator || !selected || !canRunOnlineSavedCase(props.adapter.editor, props.adapter.cases, selected) || savedCaseIssue(selected)) return;
  if ((rowIndex !== undefined || definitionRevision !== undefined)
      && (!definitionRevision || onlineCaseRevision.value !== definitionRevision)) {
    reportError(new Error(t("caseEvidence.rowUnavailable")));
    return;
  }
  const seen=new Set(execution.value.submissions.map(item=>item.runId));
  const prior=externalCaseRun.value;
  const fullVerdict=prior?.rowIndex===undefined && prior?.result ? debugVerdict(prior.result) : prior?.fullVerdict;
  const pending = submitBusiness(() => runOnlineCase(execution.value, locator, selected,rowIndex));
  const next = businessSubmission.value;
  if(next && !seen.has(next.runId) && !caseVersions.has(next.runId) && version) caseVersions.set(next.runId,{version,rowIndex,fullVerdict:rowIndex===undefined?undefined:fullVerdict});
  while(businessReceipts.size>500)businessReceipts.delete(businessReceipts.keys().next().value!);
  while(caseVersions.size>500)caseVersions.delete(caseVersions.keys().next().value!);
  await pending;
}
const scenarioRows=computed(()=>(props.adapter.testing.view?.workflows??[]).map(item=>({
  ...item,locator:{...props.adapter.locator(),workflowId:item.id}
})));
async function visitScenario(locator:import("../../../../shared/locations.js").WorkflowLocator){
  const page=position.value, source=moduleView.value;
  const current=()=>page===position.value && moduleView.value===source;
  if(await props.adapter.workflowDesign.visit(props.adapter.editorRoot(),locator,current)&&current())emit("update:view","wf");
}
function launchScenario(id:string){
  position.value.runPane="launch";
  position.value.launchSearch="";
  position.value.launchTarget={kind:"workflow",id};
  emit("update:view","run");
}
function stressCase(caseId: string) {
  const locator = props.adapter.editor.locator;
  if (!locator || selectedApi.value !== JSON.stringify(locator) || props.adapter.editor.dirty || !props.adapter.editor.api?.cases.some(c => c.id === caseId)) return;
  openStress({ kind: "case", collectionId: locator.collectionId, apiId: locator.apiId, caseId });
}
async function workflowRun(workflow: Workflow, inputs?: Readonly<Record<string, JsonValue>>, captured?: (id:string) => void,
  choice?: WorkflowRunChoice) {
  if (savedRunIssue.value) throw new Error(savedRunIssue.value);
  if (!choice || choice.catalog !== props.adapter.testing.view || choice.externalScope !== String(workflowScope.value))
    throw new Error(t("wf.manage.changed"));
  const current=execution.value.confirmedProject()?.workflows.find(item=>item.id===workflow.id);
  if (props.adapter.workflowDesign.diskConflict || !current || !sameProjectSaveValue(current,workflow)) throw new Error(t('wf.manage.changed'));
  if (props.adapter.workflowDesign.dirty) throw new Error(t("wf.unsaved"));
  const owner=businessKey.value;
  const version=execution.value.view?.assets.version;
  const executionKey=JSON.stringify([execution.value.location,execution.value.environmentId]);
  const before=businessReceipts.get(owner);
  const pending=submitBusiness(() => runOnlineWorkflow(execution.value, workflow, inputs, props.adapter, choice));
  const id=businessReceipts.get(owner);
  if (id && before!==id) {
    workflowSnapshots.set(owner,{id,version,executionKey,workflow:JSON.parse(JSON.stringify(workflow))});
    captured?.(id);
  }
  await pending;
}
function suitePreview(allowDraft: boolean) {
  const project = execution.value.project, suite = props.adapter.testing.suite, version = execution.value.view?.assets.version;
  if (!suite || !project || !version) throw Error(t("workbenchPosition.unavailable"));
  return previewOnlineSuite(project, props.adapter.apiEntries().map(item => item.asset), version, suite.id, allowDraft, execution.value.environmentId);
}
const savedRunIssue = computed(() => {
  if (businessRunIssue.value) return businessRunIssue.value;
  const current = execution.value, context = props.adapter.testing.view?.context;
  if (!context || context.root !== props.adapter.editorRoot() || context.project.projectId !== current.project?.id
    || current.projectAccessLost || !current.visible) return t("workbenchPosition.unavailable");
  if (current.hasProjectUpdates || context.revision !== current.view?.assets.version) return t("onlineTesting.saveBlocked");
  return current.dirty ? t("wf.unsaved") : "";
});
async function suiteRun(allowDraft: boolean) {
  if (savedRunIssue.value) throw new Error(savedRunIssue.value);
  if (!props.adapter.testing.suite || props.adapter.testing.dirty) throw new Error(t("wf.unsaved"));
  const suite = props.adapter.testing.suite;
  await submitBusiness(() => runOnlineSuite(execution.value, suite, allowDraft));
}
function openStress(target: StressTarget) {
  if (readOnly.value || execution.value.running) return;
  stressShortcut.value = target;
  pane.value = "stress";
  emit("update:view", "test");
}
async function returnToStress(id: string, runId: string) {
  const context = contextKey.value;
  await changeTestPage("stress");
  await nextTick();
  if (context === contextKey.value && moduleView.value === "run" && pane.value === "stress"
    && stressPanel.value?.reveal(id, runId)) emit("update:view", "test");
}
function openRecordList() {
  position.value.recordListOnly = true; position.value.revealingRecord = false; position.value.onlineRecord = null;
  runPane.value = "records";
  emit("update:view", "run");
}
function openRecords() {
  const record = execution.value.resultSelection;
  position.value.recordListOnly = false; position.value.revealingRecord = !!record;
  position.value.onlineRecord = !record ? null : "runId" in record ? { runId: record.runId }
    : { jobId: record.job.jobId, executionId: record.job.executionId, agentId: record.job.agentId };
  runPane.value = "records";
  emit("update:view", "run");
}
const auth = computed(() => {
  const binding = request.value?.auth;
  if (binding?.kind !== "componentRef") return binding;
  const component = execution.value.project?.components.find(item => item.kind === "auth" && item.id === binding.componentId);
  return component?.kind === "auth" ? component.definition : undefined;
});
const credentialRef = computed(() => auth.value?.kind === "bearer" ? auth.value.token : auth.value?.kind === "basic" ? auth.value.password : auth.value?.kind === "apikey" ? auth.value.value : null);
function localOnly(checked: boolean) { const id = credentialRef.value?.id; if (!id) return; execution.value.localOnlyRefIds = checked ? [...new Set([...execution.value.localOnlyRefIds, id])] : execution.value.localOnlyRefIds.filter(ref => ref !== id); }
import { useWorkbenchPosition as currentProjectPosition } from "../../stores/workbenchPosition.js";
const projectPosition=currentProjectPosition();
const contractOwner=computed(()=>projectPosition.value.contractFocus?.owner);
const responseViewer = ref<InstanceType<typeof ResponseViewer>>();
const viewingContract = computed(()=>!!props.online.editorPath && !draft.value && contractOwner.value===props.online.editorPath);
const emit = defineEmits<{ "locate-owner": [key: string]; "history-origin":[id:string]; "new-workflow":[]; usage:[kind:"suite"|"stress",id:string,source:string,index?:number|string,phase?:string]; 'save-draft': []; 'verify-draft': []; 'cancel-draft': []; 'restore-request': [source: RequestSource]; published: [projectId: string]; 'update:view': [view: SwitchView]; 'close-materials': []; 'open-assets': []; 'close-assets': []; 'create-api': []; 'select-api': [path: string]; 'share-document': [id: string]; 'collaboration-result': [value: { context: import('../../../../shared/online/execution.js').OnlineExecutionContext; source: import('../../../../shared/online/collaboration.js').CollaborationResultSource }] }>();
async function publish() { const item = props.localProjects.find(item => item.project.id === publishSource.value); const context = execution.value.context; if (!item || !context) return; const captured = JSON.stringify(context); const result = await props.adapter.bridge.onlineExecution({ operation: "publishNew", context, name: item.project.name, project: item.project }); if (captured !== JSON.stringify(execution.value.context)) return; if (typeof result === 'object' && result !== null && 'scope' in result && 'view' in result) { await props.online.refreshTreeView(); if (captured === contextKey.value) emit('published', result.scope.projectId); } }

</script>
<template>
  <section class="online-project" data-testid="online-project-assets" :aria-busy="checkingPosition || apiActivating" :inert="checkingPosition || apiActivating">
    <div class="state-note" v-for="group in backgroundGroups" :key="group.receipt.runId" data-testid="background-online-group">
      {{ group.row.name }} · {{ t("wf.setState.running") }}
      <button type="button" @click="action(() => stopGroup(group.receipt.runId))">{{ t('wf.control.stop') }}</button>
    </div>
    <p v-if="execution.error === 'workbenchPosition.unavailable' && !['test','wf'].includes(moduleView)" class="state-note" role="status">{{ t(execution.error) }}</p>
    <p v-if="execution.busy && !execution.view" class="state-note" role="status">{{ t('onlineExecution.loading') }}</p>
    <template v-else>
      <div v-if="moduleView === 'api' && directoryDraft && (!draft || blank || !execution.project)" class="asset-scroll" data-testid="online-draft">
        <slot name="draft" />
        <p v-if="draft" class="feedback" role="status">{{ locale.startsWith('zh') ? '空项目需先保存首个接口，才能在线调试。' : 'Save the first API in this project to enable online debugging.' }}</p>
      </div>
      <section v-else-if="blank || !execution.project" class="legacy" :data-testid="blank ? 'online-directory-blank' : 'online-legacy-limitation'">
        <div class="legacy-card">
          <p v-if="blank" class="legacy-lead">{{ t(directoryWritable ? 'onlineDirectory.blank' : 'onlineDirectory.blankReadOnly') }}</p>
          <p v-else class="legacy-lead">{{ t(execution.view ? 'onlineExecution.legacy' : 'onlineExecution.notCollected') }}</p>
          <button v-if="directoryWritable && blank" class="primary" @click="emit('create-api')">{{ t('tree.newApi') }}</button>
        </div>
        <OnlineApiEditor v-if="!blank && online.editorKind === 'api' && online.editorPath" :online="online" />
        <template v-if="execution.view">
          <div class="legacy-card">
            <ul v-if="execution.view.problems.length" class="issue-list"><li v-for="problem in execution.view.problems" :key="problem">{{ problem === 'legacy-format-publish-new-project' ? t('onlineExecution.legacy') : problem }}</li></ul>
            <p class="muted">{{ t('onlineExecution.publishEmpty') }}</p>
            <div class="publish-row">
              <select v-model="publishSource" :aria-label="t('onlineExecution.localProject')"><option value="">{{ t('onlineExecution.localProject') }}</option><option v-for="item in localProjects" :key="item.project.id" :value="item.project.id">{{ item.label }}</option></select>
              <button class="primary" :disabled="!publishSource || readOnly" @click="action(publish)">{{ t('onlineExecution.publish') }}</button>
            </div>
          </div>
        </template>
      </section>
      <section ref="apiPane" v-else-if="moduleView === 'api'" class="api-workbench" :data-testid="draft ? 'online-draft' : undefined">
        <p v-if="!draft && (apiActivating || online.editorLoading) && (online.editorKind !== 'api' || !online.editorPath)" class="guide guide-loading" role="status" data-testid="online-project-api-loading">{{ t('onlineExecution.loading') }}</p>
        <div v-else-if="!draft && (online.editorKind !== 'api' || !online.editorPath)" class="guide" data-testid="online-project-api-empty">
          <div class="guide-card">
            <p class="guide-title">{{ t("projectWorkbench.pickApi") }}</p>
            <a-button v-if="directoryWritable" type="primary" @click="emit('create-api')">{{ t('tree.newApi') }}</a-button>
            <ul class="api-picker" v-if="entries.length"><li v-for="entry in entries" :key="JSON.stringify(entry.locator)">
              <button type="button" @click="emit('select-api', `${execution.context!.scope.projectId}/collections/${entry.locator.collectionId}${entry.locator.folderIds.map(id => '/folders/' + id).join('')}/apis/${entry.locator.apiId}/api.yaml`)">
                <span class="method" :data-method="entry.asset.contract.request.protocol === 'websocket' ? 'WS' : entry.asset.contract.request.method">{{ entry.asset.contract.request.protocol === 'websocket' ? 'WS' : entry.asset.contract.request.method }}</span>
                <span class="name">{{ entry.asset.contract.metadata.name }}</span>
                <span class="path">{{ entry.asset.contract.request.path }}</span>
              </button>
            </li></ul>
          </div>
        </div>
        <template v-else>
          <OnlineApiEditor :view-model="viewModel" :actual-response="viewingContract ? responseViewer?.actualResponse : undefined" :key="requestKey ?? undefined" :online="online" :api="adapter.bridge" :title-path="draft ? undefined : titlePath" class="api-editor"
            :draft="draft" :draft-writable="directoryWritable" :targets="draftTargets"
            @save-draft="emit('save-draft')" @verify-draft="emit('verify-draft')" @cancel-draft="emit('cancel-draft')">
            <template #suggest>
              <a-button v-if="!draft && selectedEntry" size="small" data-testid="share-api-document"
                @click="emit('share-document', selectedEntry.apiId)">{{ t('collaboration.shareDocument') }}</a-button>
              <template v-if="ai">
              <a-button v-if="!compactSuggestions || draft || readOnly" size="small" data-testid="ai-suggest-btn" :loading="ai.suggestLoading"
                :disabled="readOnly || !!draft || !selectedEntry || !!pendingApi"
                @click="openOnlineSuggestions">{{ t('ai.suggestBtn') }}</a-button>
              <span v-if="readOnly || draft || !selectedEntry" class="feedback">{{ t(readOnly ? "aiReview.readOnly" : "aiReview.saveFirst") }}</span>
              </template>
            </template>
            <template #send>
              <button v-if="canCancelDebug" type="button" class="debug-send" data-testid="online-debug-cancel" @click="action(cancelDebug)">{{ t('onlineExecution.cancel') }}</button>
              <button v-else type="button" class="debug-send" :disabled="!!businessRunIssue || (draft ? (!directoryWritable || draft.busy || !!draft.pending) : !selectedEntry) || !!addressError(request)" data-testid="online-debug-run" @click="action(debugRequest)">{{ t('editor.send') }}</button>
            </template>
            <template #more>
              <ActionMenu :label="t('requestWorkbench.more')" test-id="online-debug-more" :disabled="(!selectedEntry && !draft) || readOnly || execution.running"
                :items="[{ key: 'preview', label:t('requestPreview.title'), testId:'request-preview-open' },
                  ...(ai && compactSuggestions && !readOnly && !draft && selectedEntry ? [{key:'suggest-cases',label:t('ai.suggestBtn'),testId:'ai-suggest-btn',disabled:!!pendingApi || ai.suggestLoading}] : []),
                  ...(selectedEntry && !draft ? [{ key: 'cases', label:linkedTitle, testId:'linked-cases-open' }] : []),
                  { key: 'settings', label: t('debugLoop.settings'), testId:'debug-settings-open' }, { key: 'session', label: t('onlineExecution.newSession') }]" @select="debugMenu">⋯</ActionMenu>
            </template>
            <template #feedback>
              <button v-if="Object.keys(debugParameters).length" class="ghost" data-testid="request-clear-parameters" @click="resetParameters">
                {{ locale.startsWith('zh') ? '清除当前页签的临时参数' : 'Clear temporary parameters in this tab' }} ({{ Object.keys(debugParameters).length }})
              </button>
              <p v-if="request && (businessRunIssue || (!draft && !selectedEntry))" class="feedback" role="status">{{ businessRunIssue || t('projectWorkbench.savedTargetRequired') }}</p></template>
            <template #auth>
              <section v-if="credentialRef && auth" class="auth">
                <label class="check"><input type="checkbox" :checked="execution.localOnlyRefIds.includes(credentialRef.id)" :disabled="readOnly" @change="localOnly(($event.target as HTMLInputElement).checked)" /><span>{{ t('onlineExecution.localOnly') }}</span></label>
                <CredentialEditor v-if="execution.localOnlyRefIds.includes(credentialRef.id) || execution.materialMetadata?.capabilities?.includes('material.read')" :api="adapter.bridge" :locator="adapter.locator()" :auth="auth" :usage="credentialUsage(execution.project, credentialRef.id)" :context-key="JSON.stringify([execution.context, execution.localOnlyRefIds])" managed-state="unmanaged" :read-only="readOnly || !execution.localOnlyRefIds.includes(credentialRef.id) && !execution.materialMetadata?.capabilities?.includes('credential.manage')" @changed="action(() => execution.reloadMaterials())" />
                <span v-else class="muted">{{ t('onlineMaterials.noAccess') }}</span>
              </section>
            </template>
          </OnlineApiEditor>
          <RequestPreview v-if="previewOpen && request && execution.project" :request="request" :project="execution.project"
            :parameters="debugParameters" :collection-id="selectedEntry?.collectionId" :folder-ids="selectedEntry?.folderIds" :environment-id="execution.environmentId || undefined"
            :location="execution.location.kind === 'agent' ? t('onlineExecution.agent') : undefined" @close="previewOpen = false" />
          <LinkedCaseDialog v-if="linkedCasesOpen && savedEntry && request" :title="linkedTitle" :items="savedEntry.cases"
            :run-issue="linkedRunIssue" @run="action(runLinkedCase)"
            :selected="selectedCase" :current="request" :source="linkedSource" :revision="requestBuffer?.version"
            :dirty="!!replacingInputs || !sameDiskValue(request, savedEntry.contract.request)" :replacing-inputs="replacingInputs"
            :restored="Object.keys(debugParameters).length ? debugParameters : null"
            :blocked="loadBlocked" :load-issue="loadOnlyIssue" :read-only="loadReadOnly" :busy="online.saving || execution.running"
            :environment-name="execution.project?.environments.find(env => env.id === execution.environmentId)?.name"
            @select="item => linkedCase = { caseId: item.id, scope: item.scope }" @load="loadLinkedCase" @close="linkedCasesOpen = false" />
          <DebugSettings v-if="debugSettingsOpen" :api="adapter.bridge" :protocol="request?.protocol" :agent="execution.location.kind === 'agent'" :open="debugSettingsOpen" v-model:overrides="debugSettings" @close="debugSettingsOpen = false" />
          <section v-if="selectedEntry || draft" v-show="!viewingContract" class="api-response" :class="{ expanded: responseOpen }" data-testid="online-debug-response">
            <ResponseViewer ref="responseViewer" :api="adapter.bridge"
              :example-target="onlineExampleTarget" :stale="staleResult" :cancelling="debugJob?.cancelState === 'requested'" :cancelled="debugJob?.cancelState === 'confirmed' || localCancelled(debugError)"
              :execution-location="debugSubmission?.locationName || (debugSubmission ? t(debugSubmission.location.kind === 'local' ? 'onlineExecution.local' : 'onlineExecution.agent') : undefined)"
              :expanded="responseOpen" :sending="debugPending" :result="debugOutput" :error="debugError && !localCancelled(debugError) ? issueText(debugError) : null">
              <template #actions>
                <RequestCapture v-if="selectedEntry && online.editorApi && !readOnly" :subject="debugPathKey"
                  :name="online.editorApi.contract.metadata.name" :result="debugError ? null : debugOutput" :disabled="debugPending || online.saving || execution.saveFeedback?.status === 'unknown'"
                  :current="{ request: online.editorApi.contract.request, parameters: debugParameters, ...invocationSettings(online.editorApi.contract.request,debugSettings) }" :save="captureOnlineCase" />
                <ProjectConsole v-if="projectConsole" :key="contextKey" :project="execution.project.name" :runs="projectConsole" />
                <button class="ghost" data-testid="online-debug-history" @click="debugHistoryOpen = true">{{ t('debugLoop.historyTitle') }}</button>
                <button v-if="debugSubmission" class="ghost" data-testid="online-debug-view-run" @click="action(showDebugRecord)">{{ t("projectWorkbench.viewRun") }}</button>
                <button type="button" class="ghost" data-testid="response-expand-toggle"
                  :aria-label="t(responseOpen ? 'responseWorkbench.collapseResponse' : 'responseWorkbench.expandResponse')"
                  :aria-expanded="responseOpen" @click="responseOpen = !responseOpen">{{ t(responseOpen ? "responseWorkbench.collapse" : "responseWorkbench.expand") }}</button>
              </template>
            </ResponseViewer>
            <p v-if="debugJob" class="job-state" role="status"><span class="dot" :data-state="debugJob.state" aria-hidden="true"></span><span>{{ t('onlineExecution.state') }} · {{ t('onlineExecution.states.' + debugJob.state) }}</span></p>
          </section>
          <!-- Keep the selected source live, while only one portalled drawer owns focus and pointer events. -->
          <a-drawer v-if="!ai?.drawerOpen && !(analysisReturn && ai?.configDialogOpen)" :open="debugHistoryOpen" @after-open-change="restoreAnalysisButton" :title="t('debugLoop.historyTitle')" :width="480" @close="debugHistoryOpen = false">
            <div ref="historyPanel" class="history">
              <div class="history-head">
                <button v-if="!draft" class="ghost" data-testid="online-debug-history-refresh" :disabled="historyListLoading" @click="loadDebugHistory()">{{ t('debugLoop.refresh') }}</button>
              </div>
              <p v-if="historyListLoading || historyReadLoading" class="state-note" role="status">{{ t('onlineDebugHistory.loading') }}</p>
              <div v-if="historyListError" role="alert" data-testid="online-debug-history-error"><p>{{ historyListError }}</p><button class="ghost" data-testid="online-debug-history-retry" :disabled="historyListLoading" @click="loadDebugHistory()">{{ t('projectTools.retry') }}</button></div>
              <div v-if="historyReadError" role="alert" data-testid="online-debug-history-read-error"><p>{{ historyReadError }}</p><button class="ghost" data-testid="online-debug-history-read-retry" :disabled="historyReadLoading" @click="selectDebugHistory(historyRetryId, retryRestore)">{{ t('projectTools.retry') }}</button></div>
              <ul v-if="historyDiagnostics.length" class="history-diagnostics" role="status"><li v-for="(diagnostic, index) in historyDiagnostics" :key="index">{{ t(`onlineDebugHistory.diagnostics.${diagnostic.code}`) }}</li></ul>
              <ul v-if="debugHistory.length" class="debug-history-list">
                <li v-for="record in debugHistory" :key="record.runId"><button type="button" :data-run-id="record.runId" :aria-current="debugSelection === record.runId ? 'true' : undefined" @click="selectDebugHistory(record.runId)">
                  <span class="row-head">
                    <strong>{{ record.targetName || (draft ? draft.name.trim() || t('requestTabs.freeName') : online.editorApi?.contract.metadata.name) }}</strong>
                    <span class="time">{{ collaborationTime(record.submittedAt, locale) }}</span>
                  </span>
                  <span class="row-meta">
                    <span class="pill">{{ record.locationName }}</span>
                    <span v-if="record.pending" class="pill pill-warn">{{ t('editor.sending') }}</span>
                    <span v-if="record.result" class="pill" :class="record.result === 'passed' ? 'pill-pass' : record.result === 'failed' ? 'pill-fail' : 'pill-warn'">{{ t(`debugLoop.${record.result}`) }}</span>
                    <span v-if="record.error && !localCancelled(record.error)" class="row-error">{{ issueText(record.error) }}</span>
                  </span>
                </button>
                  <div class="history-actions">
                    <details class="history-identity">
                      <summary>{{ t('debugLoop.sourceDetails') }}</summary>
                      <div v-if="record.submissionId">{{ t('onlineDebugHistory.submissionId') }} · {{ record.submissionId }}</div>
                      <div v-if="record.resultId">{{ t('onlineDebugHistory.resultId') }} · {{ record.resultId }}</div>
                    </details>
                    <button v-if="ai && analysisRef(record)" type="button" class="ghost" data-testid="ai-analyze-history" :data-analysis-id="record.runId"
                      :disabled="ai.suggestLoading" @click="analyzeHistory(record)">{{ t('ai.analyzeReport') }}</button>
                    <span v-else-if="ai" class="state-note">{{ t("ai.errors.ai-online-report-unavailable") }}</span>
                    <button v-if="!readOnly && selectedEntry && (record.resultId || record.historyId) && historyRepair?.runId !== record.runId" type="button" class="ghost"
                      data-testid="online-debug-history-restore" :disabled="restoreDisabled || record.pending || historyReadLoading"
                      @click="selectDebugHistory(record.runId, true)">{{ t('debugLoop.restoreFreeRequest') }}</button>
                  </div>
                  <template v-if="historyRepair?.runId === record.runId">
                    <OnlineHistoryRepair v-if="historyRepair.plan" :plan="historyRepair.plan" :disabled="restoreDisabled"
                      @cancel="historyRepair = undefined" @restore="restoreHistoryRequest" />
                    <p v-else class="state-note" role="status">{{ t('onlineDebugHistory.restoreUnavailable') }}</p>
                  </template>
                </li>
              </ul>
              <p v-else-if="!historyListLoading && !historyListError" class="empty-state">{{ t('debugLoop.noHistory') }}</p>
              <button v-if="historyPage?.nextOffset !== undefined" class="ghost" data-testid="online-debug-history-more" :disabled="historyListLoading" @click="loadDebugHistory(true)">{{ t('debugLoop.loadMore') }}</button>
            </div>
          </a-drawer>
        </template>
      </section>
      <template v-if="execution.project && !blank">
        <a-modal :open="!!assetsOpen" :mask-closable="false" :footer="null" :width="920" :title="t('contract.projectAssets')"
          @cancel="closeAssets">
          <ProjectAssetsPanel :key="contextKey" :target="assetModelTarget" direct :asset-directory="assetDirectory" @locate-owner="emit('locate-owner', $event)" :assets="adapter.assets" :drafts="adapter.assetDrafts" :api="adapter.bridge" :read-only="readOnly" :credential-context-key="contextKey" />
        </a-modal>
        <EnvPanel :private-api="adapter.bridge" :private-ids="execution.localOnlyRefIds??[]" :active-environment="activeEnvironment" v-if="moduleView === 'envs'" class="asset-scroll" :envs="adapter.envs" :workspace="adapter.workspace" :project-locator="adapter.locator()" :report-error="reportError" />
        <WfDesigner v-if="moduleView === 'wf'" class="asset-scroll" :ai="ai" :workflow-design="adapter.workflowDesign" :wf-list="adapter.wfList" :workspace="adapter.workspace" :project-locator="adapter.locator()" :bind-index="bindIndex" :project-environment="activeEnvironment" :environment-chains="adapter.testing.view?.environments" :report-error="reportError" @locate-evidence="(identity,_project,_root,done)=>action(async()=>{let ok=false;try{ok=!!(await visitWorkflowCase(identity))}finally{done?.(ok)}})"
          :external-catalog="adapter.testing.view" :external-environment-id="execution.environmentId" :external-run="workflowRun"
          :external-scope="String(workflowScope)" :external-state="workflowRunView" :external-stop="stopWorkflow" @usage="(kind,id,source,index,phase)=>emit('usage',kind,id,source,index,phase)" @online-record="id=>action(()=>showBusinessRecord(id))" :external-run-issue="savedRunIssue" @stress-workflow="loc => openStress({ kind: 'workflow', workflowId: loc.workflowId })" />
        <TestWorkbench v-if="moduleView === 'test' || stressVisited" v-show="moduleView === 'test'" :pane="testPage" online :read-only="readOnly" @update:pane="page => action(() => changeTestPage(page))">
          <template v-if="testPage !== 'stress'" #navigation>
            <TestSidebar :reveal="position.testReveal" :workspace="adapter.workspace" :active-project-locator="adapter.locator()"
              :api-available="apiAvailable" :active-api-locator="entries.find(item => JSON.stringify(item.locator) === selectedApi)?.locator ?? null"
              :pane="testPage" :scenarios="scenarioRows" @open-workflow="loc=>action(()=>visitScenario(loc))"
              @run-workflow="loc=>launchScenario(loc.workflowId)" @stress-workflow="loc=>openStress({kind:'workflow',workflowId:loc.workflowId})" :testing="adapter.testing" :report-error="reportError" @pick-api="pickTestingApi" />
          </template>
          <TestView :online-draft="!draft && request && selectedEntry && JSON.stringify(selectedEntry)===JSON.stringify(adapter.editor.locator) ? {request, parameters:debugParameters, ...invocationSettings(request,debugSettings)} : undefined" v-if="moduleView === 'test' && testPage !== 'stress'" :pane="testPage" :editor="adapter.editor" :cases="adapter.cases"
            :testing="adapter.testing" :online-case-revision="onlineCaseRevision" :ai="ai" :read-only="readOnly" :report-error="reportError"
            :interface-ready="!!selectedApi && selectedApi === JSON.stringify(adapter.editor.locator) && !pendingApi"
            :execution-location="[execution.location,execution.environmentId]" :envs="adapter.envs" :external-case-run="externalCaseRun" :open-external-record="openCaseRecord"
            :case-available="caseAvailable" :case-unavailable="caseUnavailable" :interface-loading="!!pendingApi" :external-stop="stopCase" :external-run="runCase" :external-run-issue="testPage === 'suites' ? savedRunIssue : selectedCaseIssue" :stress-disabled="readOnly || adapter.editor.dirty || execution.running"
            :external-suite-status="suiteStatus" @suite-record="id => action(() => showBusinessRecord(id))"
            :external-suite-preview="suitePreview" :external-suite-run="suiteRun" :suite-environment-id="execution.environmentId" :suite-execution="execution" :suggest-cases="ai ? () => ai!.fetchSuggestions() : undefined" @stress="stressCase">
            <template #suite-export>
              <OnlineSuiteExport v-if="suiteExport" :execution="execution" :source="suiteExport" :active="execution.visible && moduleView==='test' && testPage==='suites'" />
            </template>
          </TestView>
          <OnlineStressPanel ref="stressPanel" :ai="ai" v-if="stressVisited" v-show="testPage === 'stress'" class="asset-scroll" :execution="execution" :read-only="readOnly" :shortcut="stressShortcut" @cases="pane='cases'" @workflow="emit('new-workflow')" @records="openRecordList" @record="id => action(() => showBusinessRecord(id))" />
        </TestWorkbench>
        <p v-if="stressRecordUnavailable" class="feedback" role="alert">{{ recordMessage("unavailable") }}</p>
        <p v-if="['wf','test'].includes(moduleView) && execution.error && !(moduleView === 'test' && testPage === 'stress' && stressPanel?.displayedError === execution.error)" class="feedback" role="alert">{{ execution.listError === execution.error ? listMessage(execution.error, execution.historyReadKind) : issueText(execution.error) }}</p>

        <OnlineMaterials v-if="materialsOpen" :key="contextKey" :execution="execution" :adapter="adapter" :read-only="readOnly" @close="emit('close-materials')" />
      </template>
    </template>
        <OnlineRunRecordsHost ref="recordsHost" @locate="identity => action(() => locateRun(identity))" v-if="runVisited" v-show="moduleView === 'run' && !!execution.project" :active="moduleView === 'run'" v-model:pane="runPane" :dirty-stress-plan-id="stressPanel?.dirtyStressPlanId" :online="online" :adapter="adapter" :ai="ai" :read-only="readOnly" :report-error="reportError" :open-project="openProject" @collaboration="emit('collaboration-result', $event)" @stress-plan="returnToStress" />
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.online-project, .api-workbench { display:flex; flex-direction:column; flex:1; min-width:0; min-height:0; overflow:hidden; }
.online-project { background:var(--workbench-background); color:var(--text); font-size:var(--font-size-md); }
.asset-scroll, .legacy, .api-editor { flex:1; min-height:0; overflow:auto; }

.state-note { margin:0; padding:8px 12px; color:var(--text-muted); font-size:var(--font-size-sm); }

/* —— 按钮层级：主 / 次 / 危险 —— */
button.primary { border-color:transparent; background:var(--accent); color:var(--on-accent); font-weight:600; }
button.primary:hover:not(:disabled) { border-color:transparent; background:var(--accent-hover); color:var(--on-accent); }
button.primary:disabled { border-color:var(--border); background:var(--panel); color:var(--text-subtle); }
button.ghost { border-color:transparent; background:transparent; color:var(--text-secondary); }
button.ghost:hover:not(:disabled) { border-color:transparent; background:var(--hover); color:var(--text); }
button.ghost.danger { color:var(--fail); }
button.ghost.danger:hover:not(:disabled) { background:var(--fail-weak); color:var(--fail); }
button.ghost:disabled { background:transparent; }

/* —— 空白项目 / 旧格式 —— */
.legacy { display:flex; flex-direction:column; gap:12px; padding:16px; }
.legacy-card { display:flex; flex-direction:column; gap:10px; width:min(560px, 100%); margin:0 auto; padding:18px 20px; border:1px solid var(--border); border-radius:var(--radius-lg); background:var(--bg); box-shadow:var(--shadow-xs); }
.legacy-lead { margin:0; color:var(--text-secondary); }
.issue-list { margin:0; padding-left:18px; color:var(--warn); font-size:var(--font-size-sm); }
.publish-row { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.publish-row select { flex:1 1 200px; min-width:0; }

/* —— 接口工作台 —— */
.api-workbench { container-type:inline-size; gap:8px; padding:8px; background:var(--workbench-background); }
.api-editor, .api-response { border:1px solid var(--border); border-radius:var(--radius-md); background:var(--bg); box-shadow:var(--shadow-xs); }
.api-editor .feedback { padding:0; }
.debug-send { min-width:6em; border-color:transparent; background:var(--accent); color:var(--on-accent); font-weight:600; }
.debug-send:hover:not(:disabled) { border-color:transparent; background:var(--accent-hover); color:var(--on-accent); }
.debug-send:disabled { border-color:var(--border); background:var(--panel); color:var(--text-subtle); }

.guide { display:flex; flex:1; min-height:0; padding:16px; overflow:auto; }
.guide-loading { color:var(--text-muted); }
.guide-card { display:flex; flex-direction:column; gap:12px; width:min(620px, 100%); margin:auto; padding:20px; border:1px solid var(--border); border-radius:var(--radius-lg); background:var(--bg); box-shadow:var(--shadow-xs); }
.guide-title { margin:0; font-size:var(--font-size-lg); font-weight:600; color:var(--text); }
.api-picker { display:flex; flex-direction:column; gap:4px; margin:0; padding:0; list-style:none; }
.api-picker button { display:flex; align-items:center; gap:10px; width:100%; min-height:34px; padding:6px 10px; text-align:left; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg); color:var(--text); }
.api-picker button:hover:not(:disabled) { border-color:var(--accent-border); background:var(--accent-weak); color:var(--text); }
.api-picker .method { flex:none; min-width:46px; padding:2px 6px; border-radius:var(--radius-xs); background:var(--subtle); color:var(--text-secondary); font-size:var(--font-size-xs); font-weight:700; letter-spacing:0.02em; text-align:center; }
.api-picker .method[data-method="GET"] { background:var(--pass-weak); color:var(--workbench-method-get); }
.api-picker .method[data-method="POST"] { background:var(--warn-weak); color:var(--workbench-method-post); }
.api-picker .method[data-method="PUT"] { background:var(--info-weak); color:var(--workbench-method-put); }
.api-picker .method[data-method="PATCH"] { background:var(--accent-weak); color:var(--workbench-method-patch); }
.api-picker .method[data-method="DELETE"] { background:var(--fail-weak); color:var(--workbench-method-delete); }
.api-picker .method[data-method="WS"] { background:var(--accent-weak); color:var(--accent); }
.api-picker .name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:500; }
.api-picker .path { flex:none; max-width:45%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text-muted); font-family:var(--font-mono); font-size:var(--font-size-xs); }

/* —— 鉴权（仅本机） —— */
.auth { display:flex; flex-direction:column; gap:8px; min-width:0; max-height:65vh; overflow:auto; }
.auth .check { display:flex; align-items:center; gap:8px; margin:0; color:var(--text-secondary); font-size:var(--font-size-sm); }

/* —— 响应区 —— */
.api-response { display:flex; flex:none; flex-direction:column; min-width:0; max-height:45%; overflow:auto; }
.api-response.expanded { height:45%; }
.api-response > .viewer { height:auto; flex:1; }
.api-response button { min-height:26px; padding:0 8px; font-size:var(--font-size-sm); }
.job-state { display:flex; align-items:center; gap:6px; margin:0; padding:4px 12px; border-top:1px solid var(--divider); color:var(--text-muted); font-size:var(--font-size-xs); }
.job-state .dot { flex:none; width:6px; height:6px; border-radius:var(--radius-full); background:var(--text-subtle); }
.job-state .dot[data-state="queued"], .job-state .dot[data-state="preparing"] { background:var(--warn); }
.job-state .dot[data-state="running"] { background:var(--info); }
.job-state .dot[data-state="ended"] { background:var(--pass); }
.job-state .dot[data-state="cancel-requested"], .job-state .dot[data-state="cancel-confirmed"] { background:var(--fail); }
@container (max-width: 420px) {
  .api-response :deep(.response-summary-row) { flex-wrap: wrap; }
  .api-response :deep(.response-actions) { flex-wrap: wrap; }
}

/* —— 调试历史抽屉 —— */
.history { display:flex; flex-direction:column; gap:10px; }
.history-head { display:flex; justify-content:flex-end; }
.history-diagnostics { margin:0; padding:8px 12px 8px 26px; border:1px solid var(--warn-border); border-radius:var(--radius-sm); background:var(--warn-weak); color:var(--warn); font-size:var(--font-size-sm); }
.debug-history-list { display:flex; flex-direction:column; gap:6px; margin:0; padding:0; list-style:none; }
.history-actions { display:flex; justify-content:space-between; align-items:baseline; gap:6px; flex-wrap:wrap; }
.history-identity { padding:4px 10px; color:var(--text-muted); font-size:var(--font-size-xs); overflow-wrap:anywhere; min-width:0; }
.history-identity summary { cursor:pointer; }
.debug-history-list button[data-run-id] { display:flex; flex-direction:column; gap:6px; width:100%; padding:9px 10px; text-align:left; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg); color:var(--text); }
.debug-history-list button:hover:not(:disabled) { border-color:var(--accent-border); background:var(--accent-weak); color:var(--text); }
.debug-history-list button[aria-current] { border-color:var(--accent); background:var(--active-weak); box-shadow:inset 3px 0 0 var(--accent); }
.debug-history-list .row-head { display:flex; align-items:baseline; justify-content:space-between; gap:10px; min-width:0; }
.debug-history-list .row-head strong { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600; }
.debug-history-list .time { flex:none; color:var(--text-muted); font-size:var(--font-size-xs); font-variant-numeric:tabular-nums; }
.debug-history-list .row-meta { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
.debug-history-list .row-error { color:var(--fail); font-size:var(--font-size-sm); overflow-wrap:anywhere; }

/* —— 工作流 / 测试提交回执条 —— */
.toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:6px 12px; border-top:1px solid var(--divider); background:var(--subtle); }
.feedback { margin:0; padding:8px 12px; overflow-wrap:anywhere; color:var(--text-muted); }
.feedback[role="alert"] { color:var(--fail); }

/* —— 素材（附件 / 凭据） —— */
</style>
