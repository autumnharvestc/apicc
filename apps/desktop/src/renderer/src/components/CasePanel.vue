<script lang="ts">
import RevisionLink from "./RevisionLink.vue";
type SavedOverride = {
  request?:TestCase["requestOverride"]; settings?:TestCase["requestSettingsOverride"];
  parameters:TestCase["parameters"]; raw:string; error:string;
  fields:import("@apitern/core").DebugFieldState[]; values:Record<string,string>;
};

</script>
<script setup lang="ts">
import CaseRequestFields from "./CaseRequestFields.vue";
import AiAdoptionDetail from "./ai/AiAdoptionDetail.vue";
import { privateRevision } from "../execution/privateRevision.js";
import { caseVersion } from "../execution/resultVersion.js";
import { canRunOnlineSavedCase } from "../execution/savedCaseGuard.js";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Button as AButton, Input as AInput, Select as ASelect, Tooltip as ATooltip } from "ant-design-vue";
import { DashboardOutlined, EllipsisOutlined, PlayCircleOutlined, PlusOutlined, ThunderboltOutlined } from "@ant-design/icons-vue";
import { evidenceRange, evidenceRowKey } from "../execution/evidenceRows.js";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import type { DatasetAsset, TestCase } from "@apitern/core";
import ContractTestPlan from "./ContractTestPlan.vue";
import { ApiRequestSchema, hasValidCaseBindings } from "@apitern/core/schema";
import type { useCasesStore } from "../stores/cases.js";
import type { CaseIdentity } from "../stores/cases.js";
import { isPersistedCase, type useDebugStore } from "../stores/debug.js";
import { debugEnvironmentSelection, type DebugEnvironmentSelection } from "../debugEnvironment.js";
import type { useEditorStore } from "../stores/editor.js";
import EmptyState from "./EmptyState.vue";
import AssertionEditor from "./AssertionEditor.vue";
import ExtractionEditor from "./ExtractionEditor.vue";
import ActionMenu from "./ActionMenu.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import type { AssertionOperatorDTO } from "../../../shared/testing.js";
import type { ApiLocator } from "../../../shared/locations.js";
import type { AiStore } from '../stores/ai.js';
import { LocalWorkspaceError, type LocalWorkspaceFailure } from "../../../shared/workspace-refresh.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { caseUnit } from "../stores/editorDiskRefresh.js";
import { isRefreshableFailure } from "../stores/diskDrafts.js";

const ATextarea = AInput.TextArea;

const props = defineProps<{
  editor: ReturnType<typeof useEditorStore>;
  cases: ReturnType<typeof useCasesStore>;
  /** 调试 store（M9-D 测试模块）：单条用例「运行」复用既有发送管线，结果共享上屏。 */
  debug?: ReturnType<typeof useDebugStore>;
  reportError?: (e: unknown) => void;
  readOnly?: boolean;
  operators?: AssertionOperatorDTO[];
  datasets?: DatasetAsset[];
  definitionRevision?: string;
  refreshRows?: () => Promise<void>;
  ai?: AiStore;
  workbench?: boolean;
  projectEnvironment?: DebugEnvironmentSelection;
  interfacePath?: string;
  runContext?: unknown;
  externalCaseRun?: import("../stores/debug.js").CaseRunRecord;
  externalStop?: () => Promise<void>;
  refreshCases?:()=>Promise<void>;
  importDataset?:()=>Promise<void>;
  onlineDraft?: import("../stores/requestCapture.js").RequestSource;
  externalRun?: (identity: CaseIdentity, version?: string, rowIndex?: number, definitionRevision?: string) => Promise<void>;
  externalRunIssue?: string;
  stressDisabled?: boolean;
  suggestCases?: () => void;
  caseAvailable?: (identity: CaseIdentity) => boolean;
  caseUnavailable?: boolean;
  canOperate?: () => boolean;
  refreshDisk?: () => Promise<void>;
  refreshingDisk?: boolean;
}>();
const emit = defineEmits<{ (e: "stress", caseId: string): void; (e: "show-result"): void }>();
const { t,locale } = useI18n();
const overrideJson = ref("");
const overrideError = ref("");
const overrideExpanded = ref(false);
const bindingErrorCode = "case-binding-invalid";
const assertionError = ref("");
const assertionBasis = ref<'contract' | 'observation'>('contract');
const overrideBuffers = props.cases.overrideDrafts;
const observedBasis = computed(() => {
  const observation = props.ai?.assertionObservation, locator = props.editor.locator, testCase = selected.value;
  if (!observation || !locator || !testCase || !observation.isCurrent()) return undefined;
  const target = observation.target;
  return target.caseId === testCase.id && target.scope === testCase.scope
    && target.workspaceId === locator.workspaceId && target.groupId === locator.groupId && target.projectId === locator.projectId
    && target.collectionId === locator.collectionId && target.apiId === locator.apiId
    && target.folderIds.length === locator.folderIds.length && target.folderIds.every((id, index) => id === locator.folderIds[index]) ? observation.basis : undefined;
});
const extractionError = ref("");
const requestTab = computed(() => props.debug && props.editor.activeKey
  ? props.debug.requestTabForSession(props.editor.activeKey) : null);
const requestTabState = computed(() => requestTab.value && props.debug
  ? props.debug.requestTabState(requestTab.value) : null);
const environment = computed(() => props.projectEnvironment ?? (props.workbench && props.debug
  ? debugEnvironmentSelection(props.editor, props.debug, requestTab.value) : null));
const session = computed(() => props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined);
const overrideMessage = computed(() => {
  if (!overrideError.value) return "";
  if (overrideError.value === bindingErrorCode) return t("testing.invalidBinding");
  if (!overrideJson.value.trim()) return t("testWorkbench.emptyOverride");
  try { JSON.parse(overrideJson.value); } catch { return t("quality.overrideInvalid"); }
  return t("quality.overrideFields");
});
const validationError = computed(() => overrideMessage.value || assertionError.value || extractionError.value
  || (invalidJson.value ? t("testing.invalidField") : ""));
const saving = ref(new Set<string>());
const saveError = ref("");
const diskFailure = ref<LocalWorkspaceFailure | null>(null);
const contextKey = computed(() => JSON.stringify([props.editor.activeKey, session.value?.generation]));
const savingCurrent = computed(() => saving.value.has(contextKey.value) || !!props.ai?.savingAdoption);
function overrideKey(identity: CaseIdentity) {
  return JSON.stringify([contextKey.value, identity.caseId, identity.scope]);
}

// scope 可选项 = base + 当前接口所属项目的环境名列表（editor.envs，取 name）。
const scopeOptions = computed(() => [
  { label: t("testWorkbench.baseCase"), value: "base" },
  ...props.editor.envs.map((e) => ({ label: e.name, value: e.name })),
]);

// 选中用例：store 未选中/悬空（如刚切换接口）时回退第一个，保证面板始终有编辑目标。
const visibleCases = computed(() => (props.editor.api?.cases ?? []).filter(item => props.caseAvailable?.(identityOf(item)) !== false));
const selected = computed(() => {
  if (props.caseUnavailable) return null;
  const list = visibleCases.value;
  const identity = requestTabState.value ? requestTabState.value.selectedCase : props.cases.selectedCase;
  return list.find((c) => c.id === identity?.caseId && c.scope === identity.scope) ?? list[0] ?? null;
});
const jsonOwner = computed(() => selected.value && session.value
  ? { session: session.value, unit: caseUnit(identityOf(selected.value)) } : undefined);
const invalidJson = computed(() => !!jsonOwner.value?.session.caseJsonDrafts?.has(jsonOwner.value.unit));
const diskCaseBlocked = computed(() => invalidJson.value || !!selected.value && !!session.value?.diskConflicts?.[caseUnit(identityOf(selected.value))]);
watch(observedBasis, basis=>{ assertionBasis.value=basis?"observation":"contract"; },{immediate:true});
const generationDataset=ref("");
let generationMounted=true;
onBeforeUnmount(()=>{generationMounted=false});
const generationBlocked=computed(()=>!!(props.readOnly||props.refreshingDisk||savingCurrent.value||diskCaseBlocked.value||
  validationError.value||props.canOperate?.()===false||selected.value&&overrideBuffers.has(overrideKey(identityOf(selected.value)))));
const bindings=computed(()=>{
  const driver=selected.value?.dataDriver;
  return driver&&'kind' in driver ? driver.bindings??[] : [];
});
const bindingError = computed(() => selected.value && !hasValidCaseBindings(selected.value)
  ? t("testing.invalidBinding") : "");
function suggestFields(kind:import("../../../shared/ai/generation.js").GenerationTask["kind"]) {
  const current=selected.value, owner=contextKey.value;
  if(!current||!props.ai||generationBlocked.value)return;
  const datasetId=generationDataset.value||props.datasets?.[0]?.id;
  const getDataset=()=>props.datasets?.find(d=>d.id===datasetId);
  const snapshot=kind==="bind"?JSON.stringify(getDataset()):undefined;
  const valid=()=>generationMounted && selected.value===current && owner===contextKey.value&&!generationBlocked.value
    && (kind!=="bind" || !!snapshot && generationDataset.value===datasetId && snapshot===JSON.stringify(getDataset()));
  if(!valid())return;
  const original=session.value;
  if(!original)return;
  // The test case inherits the saved request. Copying a debug tab's live
  // request would also persist unrelated path, credential or body edits.
  const contract=JSON.parse(original.snapshot).contract;
  if(current.requestOverride)contract.request=JSON.parse(JSON.stringify(current.requestOverride));
  void props.ai.fetchSuggestions(undefined,undefined,valid,undefined,{
    sourceApiRevision:original.sourceApiRevision,contract,
    requestCase:{...identityOf(current),override:!!current.requestOverride},
  },{
    identity:identityOf(current),task:kind==="bind"?{kind,datasetId:datasetId!}:{kind},getDataset,
  });
}
const selectedDatasetId = computed(() => {
  const driver = selected.value?.dataDriver;
  return driver && 'kind' in driver ? driver.datasetId : null;
});
watch(()=>[contextKey.value,selected.value?.id,selected.value?.scope,selectedDatasetId.value,props.datasets?.map(d=>d.id).join(",")],()=>{
  generationDataset.value=selectedDatasetId.value??props.datasets?.[0]?.id??"";
},{immediate:true});
function detachBindings(){
  if(!selected.value||!bindings.value.length||props.readOnly||savingCurrent.value||props.refreshingDisk||diskCaseBlocked.value)return;
  if(!window.confirm(t("generation.detachConfirm")))return;
  delete selected.value.dataDriver;
  inheritDefaultRequest();
  // A parked template would reference the dataset the user just detached.
  overrideBuffers.delete(overrideKey(identityOf(selected.value)));
}
const selectedRun = computed(() => selected.value && (props.externalCaseRun ?? props.debug?.caseRunFor(props.editor, identityOf(selected.value))));
function versionOf(item:TestCase, saved=false) {
  const data=item.dataDriver;
  const dataset=data && "datasetId" in data ? props.datasets?.find(row=>row.id===data.datasetId) : undefined;
  const request = saved && session.value ? JSON.parse(session.value.snapshot).contract.request : props.editor.api?.contract.request;
  return caseVersion(item,request,[props.runContext,privateRevision(session.value),environment.value?.value,requestTabState.value?.settings ?? props.debug?.settings,dataset?.columns,dataset?.rows]);
}
const previous = computed(()=>!!selectedRun.value?.result && !!selected.value && (!selectedRun.value.version || selectedRun.value.version !== versionOf(selected.value)));
const busy = computed(() => !!(requestTabState.value ? requestTabState.value.sending || requestTabState.value.starting
  : props.debug?.sending || props.debug?.starting));
const runReason = computed(() => selected.value ? unavailableRunReason(selected.value) : "");
// 保存状态徽标：未保存 / 保存中，直接呈现在标题行。
const saveState = computed(() => {
  if (savingCurrent.value) return { tone: "busy", text: t("localStressDraft.saving") };
  if (invalidJson.value) return { tone: "warn", text: t("testing.unsaved") };
  if (!props.editor.dirty) return null;
  if (props.workbench && selected.value && session.value && isPersistedCase(session.value, identityOf(selected.value))) {
    return { tone: "warn", text: locale.value === "zh-CN" ? "其他更改未保存" : "Other changes are unsaved" };
  }
  return { tone: "warn", text: t("testing.unsaved") };
});
// A missing run is distinct from an executed case with incomplete per-assertion evidence.
const assertionResults = computed(() => {
  const record = selectedRun.value, result = record?.result, current = selected.value, api = props.editor.locator;
  if (!current || !api || !record || !result || previous.value || record.pending || record.cancelled || result.failureKind === "aborted") return;
  const outcomes = result.outcomes ?? [], samples = result.run?.total ?? 0;
  if (outcomes.some(outcome => outcome.failureKind === "aborted")
    || outcomes.length === result.run?.total && outcomes.every(outcome => outcome.skipped)) return;
  const rows: { code?: string; row?: number; sample: number; id: string; pass: boolean; message?: string; actual?: string; expected?: string; differencePath?: string }[] = [];
  const summary = { rows, samples };
  const samePath = (target: { collectionId: string; apiId: string; folderIds: readonly string[] }) =>
    !!target && target.collectionId === api.collectionId && target.apiId === api.apiId
    && Array.isArray(target.folderIds) && target.folderIds.length === api.folderIds.length
    && target.folderIds.every((folder, index) => folder === api.folderIds[index]);
  const sameApi = (target: ApiLocator) => samePath(target) && target.workspaceId === api.workspaceId
    && target.groupId === api.groupId && target.projectId === api.projectId;
  const source = result.source, replay = result.replay;
  if (result.mode !== "case" || result.identityAvailable === false || source?.sourceKind !== "asset" || !sameApi(source.locator)
    || result.run?.collectionId !== undefined && result.run.collectionId !== api.collectionId
    || replay?.mode !== "case" || replay.identityAvailable === false
    || replay.case && (!sameApi(replay.case) || replay.case.caseId !== current.id || replay.case.scope !== current.scope)
    || replay.rowIndex !== record.rowIndex) return summary;

  const driver = current.dataDriver, selectedRow = record.rowIndex;
  const datasetSize = driver && "kind" in driver ? props.datasets?.find(d => d.id === driver.datasetId)?.rows.length : undefined;
  const expected = selectedRow !== undefined || !driver ? 1 : datasetSize ?? samples;
  const rowLimit = datasetSize ?? (selectedRow === undefined ? result.run?.total : undefined);
  const completeRange = !record.uncertain && samples === expected && outcomes.length === samples;
  for (const [index, outcome] of outcomes.entries()) {
    const { evidence, row } = outcome;
    if (outcome.skipped || outcome.identityAvailable === false || outcome.caseId !== current.id || outcome.apiId !== api.apiId
      || evidence?.state !== "collected") continue;
    if (selectedRow !== undefined && (row !== selectedRow || !driver || !("kind" in driver))) continue;
    if (driver ? row === undefined || !Number.isSafeInteger(row) || row < 0 || rowLimit !== undefined && row >= rowLimit : row !== undefined) continue;
    const identity = evidence.identity, locator = identity?.locator;
    // Online manifest hashes are not Core definition revisions. Compare the two Core snapshots.
    if (!identity || !result.sourceProjectRevision || identity.projectId !== api.projectId || identity.definitionRevision !== result.sourceProjectRevision
      || !locator && !replay.case
      || identity.rowIndex !== undefined && identity.rowIndex !== row
      || locator && (!samePath(locator) || locator.caseId !== current.id || locator.scope !== current.scope)) continue;
    for (const item of evidence.assertions ?? []) {
      // A shortened ID may be the exact name of a different assertion. A clipped body alone is harmless.
      if (!item.id?.text || item.id.truncated !== false || item.id.omitted || typeof item.pass !== "boolean") continue;
      if (item.pass && !completeRange) continue;
      rows.push({ code: item.code?.text, row, sample: index + 1, id: item.id.text, pass: item.pass,
        message: item.message?.text, actual: item.actual?.text, expected: item.expected?.text, differencePath: item.differencePath?.text });
    }
  }
  return summary;
});

function identityOf(testCase: TestCase): CaseIdentity {
  return { caseId: testCase.id, scope: testCase.scope };
}

function unavailableRunReason(testCase: TestCase): string {
  if (selectionFor(testCase)) {
    const range = rangeFor(testCase);
    if (!range) return t("caseEvidence.rowUnavailable");
    if (range.row === undefined) return t("caseEvidence.selectRange");
  }
  if (!hasValidCaseBindings(testCase)) return t("testing.invalidBinding");
  if (props.externalRun && props.externalRunIssue) return props.externalRunIssue;
  if (savingCurrent.value) return t("testWorkbench.saving");
  if (props.debug?.caseRunFor(props.editor, identityOf(testCase))?.pending) return t("testWorkbench.running");
  if (busy.value) return t("testWorkbench.otherRun");
  if ((testCase === selected.value && validationError.value) || overrideBuffers.get(overrideKey(identityOf(testCase)))?.error
    || session.value?.caseJsonDrafts?.has(caseUnit(identityOf(testCase)))) {
    return t("testWorkbench.fixValidation");
  }
  if (!session.value || !isPersistedCase(session.value, identityOf(testCase))
    || (props.externalRun && !canRunOnlineSavedCase(props.editor, props.cases, identityOf(testCase)))) return t("testWorkbench.saveToRun");
  if (environment.value?.value && !environment.value.options.some((option) => option.key === environment.value!.value)) {
    return t("environmentShortcut.unavailable");
  }
  if (environment.value && !environment.value.value && testCase.scope !== "base") return t("testWorkbench.scopeUnavailable");
  return "";
}

function scopeLabel(scope: string) {
  return scope === "base" ? t("testWorkbench.baseCase") : scope;
}

function selectCase(caseId: string, scope: string) {
  props.cases.select(caseId, scope);
  if (requestTabState.value) requestTabState.value.selectedCase = { caseId, scope };
}

const batchPending = computed(() => props.ai?.adoption.filter(row => !row.previous && ["pending", "failed"].includes(row.state)) ?? []);
function batchAvailable() {
  return !props.readOnly && !props.refreshingDisk && !saving.value.has(contextKey.value)
    && props.canOperate?.() !== false && !props.cases.savingKeys.includes(props.editor.activeKey ?? "")
    && !batchPending.value.some(item => overrideBuffers.has(overrideKey(item)) || !!session.value?.diskConflicts?.[caseUnit(item)]
      || session.value?.caseJsonDrafts?.has(caseUnit(item)));
}
async function saveAdoption() {
  const owner = contextKey.value;
  await props.ai?.saveAdoption(() => owner === contextKey.value && batchAvailable());
  if (owner === contextKey.value) await props.refreshCases?.().catch(props.reportError);
}
function undoAdoption() {
  if (!props.ai?.canUndo || !batchAvailable()) return;
  const current = selected.value;
  if (!window.confirm(t("aiReview.undoConfirm", { names: props.ai.adoption.map(row => row.name).join(", ") }))) return;
  if (!props.ai.undoAdoption() || !current || visibleCases.value.some(row=>row.id===current.id&&row.scope===current.scope)) return;
  const first = visibleCases.value[0];
  if (first) selectCase(first.id, first.scope);
  else {
    props.cases.selectedCase = null;
    if (requestTabState.value) requestTabState.value.selectedCase = null;
  }
}

watch(() => [contextKey.value, selected.value?.id, selected.value?.scope, session.value?.diskEpoch], () => {
  const buffer = selected.value ? overrideBuffers.get(overrideKey(identityOf(selected.value))) : undefined;
  overrideJson.value = buffer?.text ?? (selected.value?.requestOverride ? JSON.stringify(selected.value.requestOverride, null, 2) : "");
  overrideError.value = buffer?.error ?? "";
  overrideExpanded.value = !!overrideError.value;
  assertionError.value = "";
  extractionError.value = "";
  saveError.value = "";
}, { immediate: true });

const editorRoot = ref<HTMLElement>();
function addCase() {
  if (props.readOnly) return;
  const created = props.cases.addCase({ name: t("case.new"), scope: "base" });
  selectCase(created.id, created.scope);
  if (props.workbench) void nextTick(() => editorRoot.value?.querySelector<HTMLInputElement>('[data-testid="case-name"]')?.focus());
}

function setCaseName(testCase: TestCase, name: string) {
  if (!props.readOnly) testCase.name = name;
}

/** 单条用例运行（M9-D）：存编辑缓冲后按该用例发送（结果经共享 debug store 上屏）。 */
const dataRows = computed(()=>props.datasets?.find(item=>item.id===selectedDatasetId.value)?.rows.length ?? 0);
const position = useWorkbenchPosition();
function selectionFor(item: TestCase) {
  const loc = props.editor.locator;
  return loc ? position.value.evidenceRows[evidenceRowKey(loc,identityOf(item))] : undefined;
}
function rangeFor(item: TestCase) {
  const selection = selectionFor(item), state = session.value;
  if (!state) return;
  const saved = selection?.index === undefined ? undefined
    : (JSON.parse(state.snapshot) as { cases: TestCase[] }).cases.find(row => row.id === item.id && row.scope === item.scope);
  const driver = item.dataDriver;
  const count = driver && "kind" in driver ? props.datasets?.find(row => row.id === driver.datasetId)?.rows.length ?? 0 : 0;
  return evidenceRange(selection, item, props.definitionRevision, count, saved?.dataDriver, contextKey.value);
}
const rowSelection = computed(() => selected.value && selectionFor(selected.value));
const rowVisit = computed(() => rowSelection.value?.index !== undefined ? rowSelection.value : undefined);
const selectedRange = computed(() => selected.value && rangeFor(selected.value));
const rowValue = computed(() => {
  if (!rowSelection.value) return "";
  const row = selectedRange.value?.row;
  return row === undefined ? "pending" : row === null ? "" : String(row);
});
function chooseRange(event: Event) {
  const select = event.target as HTMLSelectElement;
  const visit = rowVisit.value, range = selectedRange.value, locator = props.editor.locator, item = selected.value;
  if (!locator || !item || !range || select.value === "pending" || selectedRun.value?.pending) { select.value = rowValue.value; return; }
  if (visit && !select.value && !window.confirm(t(item.dataDriver ? "caseEvidence.expandRange" : "caseEvidence.confirmOrdinary",
    { n: visit.index + 1 }))) { select.value = rowValue.value; return; }
  // Changing panes unmounts this panel. Keep the choice with the exact case
  // so an invalidated single row can never silently become an all-row run.
  const choice = { key: range.key, row: select.value ? Number(select.value) : null };
  position.value.evidenceRows[evidenceRowKey(locator, identityOf(item))] = visit ? { ...visit, choice } : { choice };
}
const canStop = computed(()=> {
  const run=selectedRun.value;
  return run?.pending && !run.stopping && (props.externalRun ? run.canStop : !!run.acceptedId);
});
async function stopCase(){
  const record=selectedRun.value;
  if(!record || !canStop.value) return;
  try {
    if(props.externalRun) await props.externalStop?.();
    else await props.debug?.stopCase(record);
  } catch(error){ props.reportError?.(error); }
}
async function runCase(identity: CaseIdentity) {
  if (props.canOperate?.() === false) return;
  const active = props.editor.api?.cases.find((item) => item.id === identity.caseId && item.scope === identity.scope);
  const selection = active && selectionFor(active);
  const range = active && selection ? rangeFor(active) : undefined;
  if (selection && range?.row === undefined) return;
  const rowIndex = range?.row ?? undefined;
  if (active && (!hasValidCaseBindings(active) || overrideBuffers.get(overrideKey(identity))?.error)) return;
  if (props.workbench && (!active || unavailableRunReason(active))) return;
  try {
    // debug.send captures the complete editor/root identity before its own save await.
    const version = active && versionOf(active,!props.externalRun);
    if (props.externalRun) await props.externalRun(identity, version, rowIndex, range?.revision);
    else {
      const invalidateRange = () => {
        // Another editor can save without updating this panel. Do not clear a
        // later selection or refresh a different project's testing assets.
        if (!selection || !active || !range || selectionFor(active) !== selection || rangeFor(active)?.key !== range.key) return;
        selection.choice = null;
        void props.refreshRows?.().catch(error => props.reportError?.(error));
      };
      const pending = range
        ? props.debug?.runCase(props.editor, identity, undefined, props.projectEnvironment?.value, rowIndex, range.revision, invalidateRange)
        : props.projectEnvironment
        ? props.debug?.runCase(props.editor, identity, undefined, props.projectEnvironment.value)
        : props.debug?.runCase(props.editor, identity);
      const record = props.debug?.caseRunFor(props.editor, identity);
      if(record?.pending) Object.assign(record,{version,startedAt:new Date().toISOString()});
      await pending;
    }
  } catch (e) {
    props.reportError?.(e);
  }
}

// 保存链路收口（任务 8 补课）：拒绝经可选 reportError 转报，不再作为未处理 rejection 静默吞没。
function commitDeletions() {
  const names = props.cases.pendingNames();
  if (names.length && selected.value && window.confirm(t("nav.applyDeletions", { name:selected.value.name, cases:names.join("、") }))) void saveCases(true);
}
async function saveCases(includeDeletions = false) {
  if (props.readOnly || props.refreshingDisk || diskCaseBlocked.value || !selected.value || savingCurrent.value || props.canOperate?.() === false) return;
  if (validationError.value || bindingError.value) {
    props.reportError?.(new Error(validationError.value || bindingError.value));
    return;
  }
  const key = contextKey.value;
  const identity = identityOf(selected.value);
  props.cases.select(identity.caseId, identity.scope);
  saving.value.add(key);
  saveError.value = "";
  diskFailure.value = null;
  try {
    const id=overrideKey(identity),before=overrideBuffers.get(id);
    await props.cases.save(includeDeletions);
    if(before?.parked && overrideBuffers.get(id)===before)overrideBuffers.delete(id);
    if(contextKey.value===key)await props.refreshCases?.().catch(props.reportError);
  } catch (e) {
    // The online collaboration notice describes expected conflicts and unknown results for this draft.
    if (e instanceof Error && e.message === "online-save-feedback") return;
    if (key === contextKey.value && selected.value?.id === identity.caseId && selected.value.scope === identity.scope) {
      if (String(e).includes("case-binding-invalid")) {
        saveError.value = t("testing.invalidBinding");
        return;
      }
      saveError.value = diskErrorMessage(e, t);
      if (e instanceof LocalWorkspaceError) diskFailure.value = e.failure;
      else props.reportError?.(e);
    }
  } finally {
    saving.value.delete(key);
  }
}

const undoRequest=ref<SavedOverride>();
watch(selected,()=>{undoRequest.value=undefined});
function rememberRequest(item:TestCase) {
  const pending = props.cases.pendingRestoreFields[props.editor.activeKey ?? ""]?.find(row=>row.caseId===item.id && row.scope===item.scope && row.generation===session.value?.generation);
  return JSON.parse(JSON.stringify({request:item.requestOverride,settings:item.requestSettingsOverride,parameters:item.parameters,
    raw:overrideJson.value,error:overrideError.value,fields:pending?.fields??[],values:pending?.originalValues??{}})) as SavedOverride;
}
function restoreRequest(previous:SavedOverride|undefined) {
  const item=selected.value;
  if(!item || !previous || props.readOnly) return;
  if(previous.request) item.requestOverride=previous.request; else delete item.requestOverride;
  if(previous.settings) item.requestSettingsOverride=previous.settings; else delete item.requestSettingsOverride;
  item.parameters=previous.parameters;
  const id=identityOf(item);
  props.cases.setPendingRestoreFields(id,previous.fields,previous.values);
  overrideJson.value=previous.raw;overrideError.value=previous.error;
  if(previous.error)overrideBuffers.set(overrideKey(id),{text:previous.raw,error:previous.error});
  else overrideBuffers.delete(overrideKey(id));
  undoRequest.value=undefined;
}
function customize(){
  const current=selected.value;
  if(!current || props.readOnly || current.requestOverride) return;
  const parked=overrideBuffers.get(overrideKey(identityOf(current)))?.parked as SavedOverride|undefined;
  if(parked)restoreRequest(parked);
  else copyDefaultRequest();
}
watch(()=>JSON.stringify(selected.value?.requestOverride),value=>{
  if(!overrideError.value && value) overrideJson.value=JSON.stringify(JSON.parse(value),null,2);
});
function inheritDefaultRequest() {
  if (props.readOnly || !selected.value) return;
  overrideBuffers.delete(overrideKey(identityOf(selected.value)));
  if(selected.value.requestOverride) overrideBuffers.set(overrideKey(identityOf(selected.value)),{text:"",error:"",parked:rememberRequest(selected.value)});
  undoRequest.value=undefined;
  delete selected.value.requestOverride;
  delete selected.value.requestSettingsOverride;
  props.cases.clearRequestRestoreFields({ caseId: selected.value.id, scope: selected.value.scope });
  overrideJson.value = "";
  overrideError.value = "";
}

function copyDefaultRequest() {
  if (props.readOnly || !selected.value || !props.editor.api) return;
  overrideBuffers.delete(overrideKey(identityOf(selected.value)));
  if(selected.value.requestOverride) undoRequest.value=rememberRequest(selected.value);
  const source=session.value ? JSON.parse(session.value.snapshot).contract.request : props.editor.api.contract.request;
  selected.value.requestOverride = JSON.parse(JSON.stringify(source));
  delete selected.value.requestSettingsOverride;props.cases.clearRequestRestoreFields(identityOf(selected.value));
  overrideJson.value = JSON.stringify(selected.value.requestOverride, null, 2);
  overrideError.value = "";
}

function applyCurrentDebugDraft() {
  if (props.readOnly || !selected.value || !props.editor.api || (!props.debug && !props.onlineDraft)) return;
  const sessionKey = props.editor.activeKey;
  if (!sessionKey) return;
  const session = props.editor.sessions[sessionKey];
  if (!session) return;
  const identity = { caseId: selected.value.id, scope: selected.value.scope };
  const persisted = (JSON.parse(session.snapshot) as typeof props.editor.api).cases.some((testCase) =>
    testCase.id === identity.caseId && testCase.scope === identity.scope);
  if (persisted && !window.confirm(t("debugLoop.applyDraftConfirm", { name: selected.value.name, scope: selected.value.scope }))) return;
  undoRequest.value=rememberRequest(selected.value);
  overrideBuffers.delete(overrideKey(identity));
  const restore = props.debug?.restoreForSession(sessionKey, session.generation);
  const request = JSON.parse(JSON.stringify(props.onlineDraft?.request ?? props.editor.api.contract.request)) as typeof props.editor.api.contract.request;
  const fields = restore?.fields.map((field) => ({ ...field })) ?? [];
  const originalValues = restore ? { ...restore.originalValues } : {};
  selected.value.requestOverride = request;
  selected.value.parameters = {...(restore?.parameters??props.onlineDraft?.parameters??{})};
  const settings = requestTabState.value?.settings ?? props.debug?.settings ?? props.onlineDraft?.settings ?? {};
  if (Object.keys(settings).length > 0) selected.value.requestSettingsOverride = { ...settings };
  else delete selected.value.requestSettingsOverride;
  props.cases.setPendingRestoreFields(identity, fields, originalValues);
  overrideJson.value = JSON.stringify(request, null, 2);
  overrideError.value = "";
}

function updateRequestOverride(value: string) {
  overrideJson.value = value;
  if (!selected.value) return;
  const key = overrideKey(identityOf(selected.value));
  try {
    if (!value.trim()) throw new Error(t("testWorkbench.emptyOverride"));
    const parsed = ApiRequestSchema.parse(JSON.parse(value));
    if (parsed.protocol !== props.editor.api?.contract.request.protocol) throw new Error("用例请求覆盖必须与接口协议一致");
    if (!hasValidCaseBindings({ dataDriver: selected.value.dataDriver, requestOverride: parsed })) throw new Error(bindingErrorCode);
    selected.value.requestOverride = parsed;
    overrideError.value = "";
    overrideBuffers.delete(key);
  } catch (error) {
    overrideError.value = error instanceof Error ? error.message : String(error);
    overrideExpanded.value = true;
    overrideBuffers.set(key, { text: value, error: overrideError.value });
  }
}

function removeSelected() {
  if (!props.readOnly && selected.value) props.cases.removeCase(selected.value.id, selected.value.scope);
}

function updateScope(testCase: TestCase, scope: string) {
  if (props.readOnly) return;
  try {
    const previous = overrideKey(identityOf(testCase));
    if (props.cases.changeScope(testCase.id, testCase.scope, scope)) {
      const buffer = overrideBuffers.get(previous);
      if (buffer) {
        overrideBuffers.delete(previous);
        overrideBuffers.set(overrideKey({ caseId: testCase.id, scope }), buffer);
      }
      selectCase(testCase.id, scope);
    }
  } catch (error) {
    props.reportError?.(error);
  }
}

const deleteTarget = ref<{ key: string; identity: CaseIdentity; name: string } | null>(null);
const copyTarget=ref<{key:string;identity:CaseIdentity}>();
function copyCurrentCase(version:"saved"|"draft"){
  const target=copyTarget.value;
  copyTarget.value=undefined;
  if(!target||target.key!==contextKey.value||props.readOnly)return;
  const newItem=props.cases.copyCase(target.identity,version,locale.value==="zh-CN"?" - 副本":" - Copy");
  selectCase(newItem.id,newItem.scope);
  void nextTick(()=>editorRoot.value?.querySelector<HTMLInputElement>('[data-testid="case-name"]')?.select());
}
function caseActions(testCase: TestCase) {
  const reason = unavailableRunReason(testCase);
  const row = selectionFor(testCase) && rangeFor(testCase)?.row;
  return [
    { key: "run", label: reason ? t("testWorkbench.unavailableRun", { reason }) : row != null ? t("quality.oneRow",{n:row+1}) : t("case.run"), testId: "case-menu-run", disabled: !!reason },
    { key: "stress", label: t("case.stress"), testId: "case-menu-stress", disabled: props.stressDisabled },
    { key: "copy", label: locale.value==="zh-CN"?"复制":"Duplicate", testId:"case-menu-copy", disabled: props.readOnly },
    { key: "edit", label: t("tree.rename"), disabled: props.readOnly },
    { key: "delete", label: t("case.remove"), testId: "case-menu-delete", disabled: props.readOnly || visibleCases.value.length <= 1, danger: true },
  ];
}

function onCaseAction(action: string, testCase: TestCase) {
  const identity = identityOf(testCase);
  if (action==="copy" && !props.readOnly) {
    const saved=session.value?.snapshot ? (JSON.parse(session.value.snapshot) as {cases:TestCase[]}).cases.find(c=>c.id===testCase.id&&c.scope===testCase.scope) : undefined;
    copyTarget.value={key:contextKey.value,identity};
    if(!saved||JSON.stringify(saved)===JSON.stringify(testCase))copyCurrentCase("draft");
    return;
  }
  if (action === "run") {
    if (unavailableRunReason(testCase)) return;
    selectCase(identity.caseId, identity.scope);
    void runCase(identity);
  } else if (action === "stress" && !props.stressDisabled) { selectCase(identity.caseId, identity.scope); emit("stress", identity.caseId); }
  else if (action === "suggest" && !props.readOnly) props.suggestCases?.();
  else if (!props.readOnly && action === "edit") {
    selectCase(identity.caseId, identity.scope);
    void nextTick(() => editorRoot.value?.querySelector<HTMLInputElement>('[data-testid="case-name"]')?.focus());
  } else if (!props.readOnly && action === "delete") {
    deleteTarget.value = { key: contextKey.value, identity, name: testCase.name };
  }
}

function finishDelete(confirmed: boolean) {
  const target = deleteTarget.value;
  deleteTarget.value = null;
  if (!target || target.key !== contextKey.value) return;
  if (confirmed && !props.readOnly) {
    props.cases.removeCase(target.identity.caseId, target.identity.scope);
    overrideBuffers.delete(overrideKey(target.identity));
    if (selected.value) selectCase(selected.value.id, selected.value.scope);
  }
  void nextTick(() => {
    const element = editorRoot.value?.querySelector<HTMLElement>(confirmed
      ? ".case-choice[aria-current='true']"
      : `[data-testid="${caseMenuId(target.identity)}"]`);
    element?.focus({ preventScroll: true });
  });
}

function caseMenuId(identity: CaseIdentity) {
  return `case-more-${encodeURIComponent(JSON.stringify([identity.caseId, identity.scope]))}`;
}

function addAssertion() {
  if (props.readOnly || (selected.value?.assertions.length ?? 0) >= 256) return;
  selected.value?.assertions.push({ id: crypto.randomUUID(), target: "status", op: "eq", expected: "" });
}

function setTags(value: string) { if (!props.readOnly && selected.value) selected.value.tags = value.split(',').map(item => item.trim()).filter(Boolean); }
function dataDriver(value: string) {
  if (props.readOnly || !selected.value || bindings.value.length) return;
  if (value === 'none') delete selected.value.dataDriver;
  else if (value === 'file') selected.value.dataDriver = { sourcePath: '', format: 'csv' };
  else selected.value.dataDriver = { kind: 'dataset', datasetId: value };
}
function fileDriver(field: 'sourcePath' | 'format', value: string) {
  const driver = selected.value?.dataDriver;
  if (!props.readOnly && driver && !('kind' in driver)) Object.assign(driver, { [field]: value });
}

// —— M10 操作列表：增删/排序（数组不存在时先初始化——旧数据兼容） ——
type CaseOperation = NonNullable<TestCase["preOperations"]>[number];

function opsList(kind: "pre" | "post"): CaseOperation[] {
  const target = selected.value!;
  if (kind === "pre") {
    target.preOperations ??= [];
    return target.preOperations;
  }
  target.postOperations ??= [];
  return target.postOperations;
}

function addOp(kind: "pre" | "post") {
  if (props.readOnly) return;
  opsList(kind).push({ id: crypto.randomUUID(), type: "script", content: "" });
}

function moveOp(kind: "pre" | "post", index: number, delta: -1 | 1) {
  if (props.readOnly) return;
  const list = opsList(kind);
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item!);
}

function setOperationContent(op: CaseOperation, content: string) {
  if (!props.readOnly) op.content = content;
}

function removeOp(kind: "pre" | "post", index: number) {
  if (!props.readOnly) opsList(kind).splice(index, 1);
}
</script>

<template>
  <section ref="editorRoot" class="case-panel" :class="{ 'case-workbench': workbench }" data-testid="case-panel">
    <EmptyState v-if="!editor.api" :text="t('case.empty')" />
    <template v-else>
      <div v-if="!workbench" class="toolbar">
        <a-button size="small" data-testid="case-add" :disabled="readOnly" @click="addCase">{{ t("case.add") }}</a-button>
        <a-button
          size="small"
          danger
          :disabled="readOnly || editor.api.cases.length <= 1"
          data-testid="case-delete"
          @click="removeSelected"
        >
          {{ t("case.remove") }}
        </a-button>
        <span v-if="saveState" class="status-chip" :class="`is-${saveState.tone}`">{{ saveState.text }}</span>
        <a-button v-if="cases.pendingNames().length" danger size="small" data-testid="case-commit-deletions"
              :disabled="readOnly || savingCurrent || !selected || diskCaseBlocked" @click="commitDeletions">
              {{ t("nav.apply", { n: cases.pendingNames().length }) }}
            </a-button>
            <a-button size="small" type="primary" data-testid="case-save" :disabled="readOnly || refreshingDisk || diskCaseBlocked || savingCurrent || !!bindingError || (!!bindings.length && !!overrideError)" @click="saveCases()">{{ t("case.save") }}</a-button>
      </div>

      <div class="case-layout">
      <aside v-if="workbench" class="case-navigation" :aria-label="t('testWorkbench.caseList')">
        <div class="case-list-head"><h2>{{ t("testPresentation.caseColumn") }}</h2>
        <a-button v-if="suggestCases && selected" type="text" size="small" data-testid="ai-suggest-cases" :disabled="readOnly || ai?.suggestLoading" @click="suggestCases">
          <ThunderboltOutlined/>{{locale.startsWith("en")?"Generate":"生成用例"}}</a-button>
        <a-button class="new-case" :title="t('testWorkbench.newCase')" :aria-label="t('testWorkbench.newCase')" type="text" size="small" data-testid="case-add" :disabled="readOnly" @click="addCase">
          <PlusOutlined />
        </a-button></div>
        <div class="case-navigation-list">
          <div v-for="c in visibleCases" :key="caseMenuId(identityOf(c))" class="case-row summary-row"
            :class="{ active: c.id === selected?.id && c.scope === selected?.scope }" data-testid="case-row">
            <a-tooltip :title="c.name" :trigger="['hover', 'focus']" placement="right">
              <button type="button" class="case-choice" :aria-current="c.id === selected?.id && c.scope === selected?.scope ? 'true' : undefined"
                @click="selectCase(c.id, c.scope)">
              <span class="case-choice-name">{{ c.name }}</span>
              </button>
            </a-tooltip>
            <ActionMenu class="case-more" :test-id="caseMenuId(identityOf(c))" :label="t('testWorkbench.caseActions', { name: c.name, scope: scopeLabel(c.scope) })"
              :items="caseActions(c)" @select="onCaseAction($event, c)"><EllipsisOutlined /></ActionMenu>
          </div>
        </div>
      </aside>
      <!-- Online and legacy consumers keep their inline case management. -->
      <div v-else class="case-list">
        <div
          v-for="c in editor.api.cases"
          :key="`${c.id}:${c.scope}`"
          class="case-row"
          :class="{ active: c.id === selected?.id && c.scope === selected?.scope }"
          data-testid="case-row"
          @click="selectCase(c.id, c.scope)"
        >
          <a-input :value="c.name" :title="c.name" :aria-label="t('tree.namePlaceholder')" :disabled="readOnly" class="case-name" data-testid="case-name" :placeholder="t('tree.namePlaceholder')" @update:value="(value) => setCaseName(c, value as string)" />
          <a-select :value="c.scope" :aria-label="t('case.scope')" :disabled="readOnly" class="scope-select" :options="scopeOptions" data-testid="case-scope" @update:value="(value) => updateScope(c, value as string)" />
          <span class="assert-count" :title="t('case.assertions')">{{ c.assertions.length }}</span>
          <a-button
            v-if="debug"
            size="small"
            type="text"
            :data-testid="`case-run-${c.id}`"
            :data-case-id="c.id"
            @click.stop="runCase({ caseId: c.id, scope: c.scope })"
          >
            {{ t("case.run") }}
          </a-button>
          <a-button
            v-if="debug"
            size="small"
            type="text"
            :data-testid="`case-stress-${c.id}`"
            :data-case-id="c.id"
            @click.stop="emit('stress', c.id)"
          >
            {{ t("case.stress") }}
          </a-button>
        </div>
      </div>

      <div class="case-editor">
      <section v-if="ai?.adoption?.length" class="ai-adoption" data-testid="ai-adoption">
        <div class="toolbar">
          <strong>{{ t(ai.adoption[0]?.beforeCase ? 'generation.model' : ai.adoption[0]?.previous ? "aiReview.assertions" : "aiReview.cases") }}</strong>
          <a-button size="small" v-if="ai.adoption.length > 1 && batchPending.length" data-testid="ai-save-adopted"
            :aria-label="t('aiReview.saveBatch', { count: batchPending.length })"
            :disabled="savingCurrent || !batchAvailable()" @click="saveAdoption">{{ t(ai.savingAdoption ? "aiReview.saving" : "case.save") }}</a-button>
          <a-button size="small" v-if="ai.canUndo" data-testid="ai-undo-adoption"
            :disabled="savingCurrent || !batchAvailable()" @click="undoAdoption">{{ t("aiReview.undo") }}</a-button>
        </div>
        <p v-if="ai.adoption.length > 1 && batchPending.length">{{ t("aiReview.saveBatch", { count: batchPending.length }) }}</p>
        <ul aria-live="polite">
          <li v-for="row in ai.adoption" :key="row.scope + '/' + row.caseId" style="flex-wrap:wrap">
            <button type="button" :disabled="row.state === 'removed' || savingCurrent" @click="selectCase(row.caseId, row.scope)">
              {{ row.name }} · {{ scopeLabel(row.scope) }}
            </button>
            {{ t("aiReview." + row.state) }}
            <AiAdoptionDetail v-if="row.detail && row.state!=='removed'" :detail="row.detail" />
          </li>
        </ul>
        <span v-if="!ai.canUndo && ai.adoption.some(row => !['pending','failed'].includes(row.state))" class="muted">
          {{locale.startsWith("en") ? "Undo unavailable. This batch contains saved, edited or removed items." : "本次有已保存、已修改或已移除的内容，不能整批撤销。"}}
        </span>
      </section>
      <ContractTestPlan v-if="editor.api.contract.request.protocol === 'http' && !caseUnavailable" :key="contextKey"
        :editor="editor" :selected="selected" :ai="ai" :read-only="readOnly || savingCurrent || refreshingDisk || diskCaseBlocked"
        :report-error="reportError" :can-operate="canOperate" @saved="item => { selectCase(item.id, item.scope); refreshCases?.().catch(reportError); }" />
      <div v-if="workbench && !selected" class="empty-cases">
        <h2>{{ editor.api.contract.metadata.name }}</h2>
        <p v-if="caseUnavailable" role="status">{{ t("workbenchPosition.unavailable") }}</p>
        <p v-else>{{ t(readOnly ? "testPresentation.noCases" : "testPresentation.createFirstCase") }}</p>
        <a-button v-if="suggestCases" data-testid="ai-suggest-cases" :disabled="readOnly || ai?.suggestLoading" @click="suggestCases">{{ t("ai.suggestBtn") }}</a-button>
      </div>
      <header v-if="workbench && selected" class="test-case-head">
        <p class="interface-path" :title="interfacePath">{{ editor.api.contract.metadata.name }}  /  {{ selected.name }}</p>
        <div class="interface-summary">
          <h2>{{ selected.name }}</h2>
          <span v-if="saveState" class="status-chip" :class="`is-${saveState.tone}`">{{ saveState.text }}</span>
          <div class="toolbar case-toolbar">
            <a-button v-if="selectedRun" size="small" data-testid="case-show-result" @click="emit('show-result')">
              {{ t("testWorkbench.showResult") }}
            </a-button>
            <span v-if="rowVisit" data-testid="case-evidence-range" role="status">
              {{ t(rowVisit.outer ? "caseEvidence.outerSource" : "caseEvidence.originalRow", {n:rowVisit.index+1}) }}
            </span>
            <select v-if="dataRows || rowSelection" data-testid="case-rows" :value="rowValue" @change="chooseRange"
              :disabled="!!selectedRun?.pending || !selectedRange" :aria-label="t('quality.range')">
              <option v-if="rowSelection" value="pending" disabled>{{ t("caseEvidence.selectRange") }}</option>
              <option value="">{{ dataRows ? t("quality.allRows",{n:dataRows}) : t(selected.dataDriver ? "quality.entire" : "caseEvidence.ordinary") }}</option>
              <option v-if="rowVisit && !rowVisit.outer && selected.dataDriver && !('kind' in selected.dataDriver)"
                :value="String(rowVisit.index)">{{ t("quality.oneRow",{n:rowVisit.index+1}) }}</option>
              <option v-for="n in dataRows" :key="n" :value="String(n-1)">{{ t("quality.oneRow",{n}) }}</option>
            </select>
            <a-button v-if="selectedRun?.pending" size="small" danger data-testid="case-stop" :disabled="!canStop" @click="stopCase">
              {{ selectedRun.stopping ? t("quality.stopping") : t("stress.stop") }}
            </a-button>
            <a-button v-else size="small" :data-testid="`case-run-${selected.id}`" :data-case-id="selected.id"
              :disabled="!!runReason" @click="runCase(identityOf(selected))"><PlayCircleOutlined /> {{ t("case.run") }}</a-button>
            <a-button size="small" :data-testid="`case-stress-${selected.id}`" :data-case-id="selected.id"
              :disabled="stressDisabled" @click="selectCase(selected.id, selected.scope); emit('stress', selected.id)"><DashboardOutlined /> {{ t("case.stress") }}</a-button>
            <a-button v-if="cases.pendingNames().length" danger size="small" data-testid="case-commit-deletions"
              :disabled="readOnly || savingCurrent || !selected || diskCaseBlocked" @click="commitDeletions">
              {{ t("nav.apply", { n: cases.pendingNames().length }) }}
            </a-button>
            <a-button size="small" type="primary" data-testid="case-save" :disabled="readOnly || refreshingDisk || diskCaseBlocked || savingCurrent || !!bindingError || (!!bindings.length && !!overrideError)"
              @click="saveCases()">{{ t("case.save") }}</a-button>
            <RevisionLink kind="case" :parent="editor.locator?.apiId" :asset-id="selected.id" :scope="selected.scope" />
            <ActionMenu test-id="case-detail-more" :label="t('requestWorkbench.more')"
              :items="caseActions(selected).filter(item => item.key === 'copy' || item.key === 'edit' || item.key === 'delete')"
              @select="onCaseAction($event, selected!)"><EllipsisOutlined /></ActionMenu>
          </div>
        </div>
        <p v-if="runReason" class="run-reason" role="status">{{ runReason }}</p>
        <div v-if="environment && !projectEnvironment" class="runtime-environment">
          <label>{{ t("testWorkbench.runEnvironment") }}
            <select :key="environment.owner" :value="environment.value ?? ''"
              data-testid="case-run-environment" @change="environment.select(($event.target as HTMLSelectElement).value || null)">
              <option value="">{{ t("testWorkbench.defaultEnvironment") }}</option>
              <option v-if="environment.value && !environment.options.some(option => option.key === environment?.value)" :value="environment.value" disabled>
                {{ t("environmentShortcut.unavailable") }}
              </option>
              <option v-for="option in environment.options" :key="option.key" :value="option.key">{{ option.name }}</option>
            </select>
          </label>
        </div>
        <p v-if="saveError" class="override-error" role="alert" data-testid="case-save-error">{{ diskFailure ? t(`diskRefresh.error.${diskFailure.reason}`) : saveError }}</p>
        <a-button v-if="saveError && diskFailure && refreshDisk && isRefreshableFailure(diskFailure)" size="small"
          data-testid="case-refresh-disk" :disabled="refreshingDisk" @click="refreshDisk">{{ t("diskRefresh.action") }}</a-button>
      </header>
      <div v-if="workbench && selected" class="case-identity-fields">
        <label>{{ t("testWorkbench.caseName") }}
          <a-input :value="selected.name" :disabled="readOnly" data-testid="case-name"
            @update:value="(value) => setCaseName(selected!, value as string)" />
        </label>
        <label>{{ t("testWorkbench.caseScope") }}
          <a-select :value="selected.scope" :disabled="readOnly" :options="scopeOptions" :aria-label="t('testWorkbench.caseScope')" data-testid="case-scope"
            @update:value="(value) => updateScope(selected!, value as string)" />
        </label>
      </div>
      <template v-if="selected">
        <section class="case-card group-card case-data">
        <div class="group-head"><h3 class="group-title">{{ t('testPresentation.caseSettings') }}</h3>
          <div v-if="ai && !readOnly && editor.api?.contract.request.protocol==='http'" class="generation-menu" data-testid="ai-field-menu">
            <div>
              <a-button data-testid="ai-field-dataset" size="small" :disabled="ai.suggestLoading || generationBlocked" @click="suggestFields('dataset')">
                <ThunderboltOutlined/>{{t('generation.dataset')}}</a-button>
              <template v-if="datasets?.length">
                <select :aria-label="t('generation.choose')" data-testid="ai-field-source" :disabled="!!bindings.length" :value="generationDataset||datasets[0]?.id" @change="generationDataset=($event.target as HTMLSelectElement).value">
                  <option v-for="dataset in datasets" :key="dataset.id" :value="dataset.id">{{ dataset.name }}</option>
                </select>
                <a-button size="small" data-testid="ai-field-bind" :disabled="ai.suggestLoading || generationBlocked" @click="suggestFields('bind')">{{t('generation.bind')}}</a-button>
              </template>
            </div>
          </div>
        </div>
        <div class="group-body case-data-body">
        <label>{{ t(workbench ? 'testPresentation.tags' : 'testing.tags') }}<a-input :title="t('testing.tags')" :value="selected.tags?.join(', ')" :disabled="readOnly" @update:value="value => setTags(value ?? '')" /></label>
        <label>{{ t('testing.caseData') }}<select :value="!selected.dataDriver ? 'none' : selectedDatasetId ?? 'file'" :disabled="readOnly || !!bindings.length" @change="dataDriver(($event.target as HTMLSelectElement).value)"><option value="none">{{ t('testing.none') }}</option><option value="file">{{ t('testing.externalFile') }}</option><option v-for="dataset in datasets" :key="dataset.id" :value="dataset.id">{{ dataset.name }}</option><option v-if="selectedDatasetId && !datasets?.some(item => item.id === selectedDatasetId)" :value="selectedDatasetId">{{ selectedDatasetId }}</option></select></label>
        <section v-if="bindings.length" class="bound-columns" data-testid="case-bindings">
          <strong>{{t('generation.bind')}}</strong>
          <span v-if="bindingError" role="alert" class="override-error" data-testid="case-binding-error">{{ bindingError }}</span>
          <span v-else>{{ t("testing.boundInput") }}</span>
          <span v-for="binding in bindings" :key="binding.field">{{binding.field}} ← {{binding.column}}</span>
          <a-button size="small" :disabled="readOnly || savingCurrent || refreshingDisk || diskCaseBlocked" @click="detachBindings">{{t('generation.detach')}}</a-button>
        </section>
        <div v-if="selected.dataDriver && !('kind' in selected.dataDriver)" class="case-data-file"><input :value="selected.dataDriver.sourcePath" :disabled="readOnly" :aria-label="t('testing.externalFile')" @input="fileDriver('sourcePath',($event.target as HTMLInputElement).value)" /><select :value="selected.dataDriver.format" :disabled="readOnly" @change="fileDriver('format',($event.target as HTMLSelectElement).value)"><option>csv</option><option>json</option></select><button type="button" v-if="importDataset" :disabled="readOnly" @click="importDataset">{{t('quality.toDataset')}}</button>
          <span>{{t('quality.fileOnHost')}}</span></div>
        </div>
        </section>
        <details :key="contextKey + selected.id" :open="!workbench || !!selected.requestOverride" class="case-card group-card case-request-override" data-testid="case-request-override">
          <summary class="group-head"><span class="group-title">{{ t("debugLoop.caseRequest") }}</span><a-button v-if="ai && !readOnly && editor.api?.contract.request.protocol==='http'" size="small" data-testid="ai-field-request"
            :disabled="ai.suggestLoading || generationBlocked" @click.stop.prevent="suggestFields('request')"><ThunderboltOutlined/>{{t("generation.request")}}</a-button>
            <span class="group-tail"><span v-if="overrideError" class="status-chip is-fail">{{ t("testWorkbench.fixValidation") }}</span><span class="mode-switch" @click.stop>
            <button type="button" data-testid="case-request-inherit" :disabled="readOnly || savingCurrent || !!bindings.length || !selected.requestOverride" :aria-pressed="!selected.requestOverride" @click="inheritDefaultRequest">{{t("quality.inherit")}}</button>
            <button type="button" data-testid="case-request-copy-default" :disabled="readOnly || savingCurrent || !!selected.requestOverride" :aria-pressed="!!selected.requestOverride" @click="customize">{{t("quality.custom")}}</button>
          </span></span></summary>
          <div class="group-body">
          <div class="override-toolbar">
            <a-button v-if="debug || onlineDraft" size="small" :disabled="readOnly || savingCurrent || !!bindings.length" data-testid="case-apply-debug-draft" @click="applyCurrentDebugDraft">{{ t("debugLoop.applyDebugDraft") }}</a-button>
            <button type="button" v-if="selected.requestOverride" :disabled="readOnly || savingCurrent || !!bindings.length" data-testid="case-copy-saved" @click="copyDefaultRequest">{{ t('quality.savedRequest') }}</button>
            <button type="button" v-if="undoRequest" :disabled="readOnly || savingCurrent || !!bindings.length" data-testid="case-undo-request" @click="restoreRequest(undoRequest)">{{t('quality.undo')}}</button>
          </div>
          <CaseRequestFields :bindings="bindings" :online="!!externalRun" v-if="selected.requestOverride" :key="overrideKey(identityOf(selected))" :request="selected.requestOverride" :original="editor.api?.contract.request" :disabled="readOnly || !!overrideError" />
          <details v-if="selected.requestOverride" :open="overrideExpanded" @toggle="overrideExpanded = ($event.target as HTMLDetailsElement).open"><summary>{{t('quality.rawRequest')}}</summary>
          <a-textarea :value="overrideJson" :disabled="readOnly" :rows="8"
            :aria-label="t('debugLoop.caseRequest')" data-testid="case-request-override-json" @update:value="updateRequestOverride" /></details>
          <span v-if="overrideError" class="override-error" role="alert" data-testid="case-request-override-error">{{ overrideMessage }}</span>
          <details v-if="overrideError && overrideError !== bindingErrorCode && overrideJson.trim() && overrideMessage!==overrideError" data-testid="case-override-details">
            <summary>{{ t('quality.parseReason') }}</summary><p class="override-error">{{ overrideError }}</p>
          </details>
          </div>
        </details>
        <section class="case-card group-card assertion-group">
        <div class="group-head">
        <h3 class="group-title">{{ t("case.assertions") }}</h3>
        <span class="group-count">{{ selected.assertions.length }}</span>
        <span v-if="assertionError" class="status-chip is-fail">{{ t("testWorkbench.fixValidation") }}</span>
        <a-button v-if="ai" size="small" :disabled="readOnly || ai.suggestLoading || (assertionBasis === 'observation' && !observedBasis)" data-testid="ai-suggest-assertions" @click="ai.prepareAssertions({ caseId: selected.id, scope: selected.scope }, assertionBasis === 'observation' ? observedBasis : { kind: 'contract' })"><ThunderboltOutlined /> {{ t('ai.suggestAssertions') }}</a-button>
        <div v-if="ai" class="basis-options">
          <label>{{ t('ai.basis') }}
            <select v-model="assertionBasis" data-testid="ai-assertion-basis">
              <option value="contract">{{ t('ai.bases.contract') }}</option>
              <option value="observation" :disabled="!observedBasis">{{ t('ai.bases.observation') }}</option>
            </select>
          </label>
        </div>
        </div>
        <p v-if="observedBasis" class="group-note">{{ t('ai.selectedObservationRow', { index: observedBasis.caseIndex + 1 }) }}</p>
        <div class="group-body">
        <AssertionEditor :key="`${contextKey}:${selected.id}:${selected.scope}:assertions`" :json-owner="jsonOwner" :workbench="workbench" :assertions="selected.assertions" :read-only="readOnly" :operators="operators" :results="assertionResults?.rows" :result-count="assertionResults?.samples" :can-add="selected.assertions.length < 256" @add="addAssertion" @validity="message => assertionError = message" />
        </div>
        </section>
        <details :open="!workbench || invalidJson" class="case-card group-card extraction-card">
        <summary class="group-head"><span class="group-title">{{ t('testing.extractions') }}</span><span class="group-count">{{ selected.extractors?.length ?? 0 }}</span>
          <a-button v-if="ai && !readOnly && editor.api?.contract.request.protocol==='http'" size="small" data-testid="ai-field-extract"
            :disabled="ai.suggestLoading || generationBlocked" @click.stop.prevent="suggestFields('extract')"><ThunderboltOutlined/>{{ t("generation.extract") }}</a-button>
        </summary>
        <div class="group-body">
        <ExtractionEditor :key="`${contextKey}:${selected.id}:${selected.scope}:extractions`" :json-owner="jsonOwner" :items="selected.extractors ?? (selected.extractors = [])" :read-only="readOnly" @validity="message => extractionError = message" />
        </div>
        </details>
        <p v-if="assertionError || extractionError" class="override-error" role="alert">{{ assertionError || extractionError }}</p>

        <!-- M10：前置/后置操作（有序脚本操作列表；legacy preScript/postScript 保留只读迁移提示） -->
        <div class="scripts">
          <details :open="workbench ? undefined : true" class="case-card group-card script-row">
            <summary class="group-head"><span class="group-title">{{ t("container.preOperations") }}</span><span class="group-count">{{ t("testWorkbench.operationCount", selected.preOperations?.length ?? 0) }}</span></summary>
            <div class="ops-list" data-testid="case-pre-ops">
              <div v-for="(op, index) in selected.preOperations ?? []" :key="op.id" class="op-row">
                <div class="op-btns">
                  <a-button size="small" type="text" :disabled="readOnly || index === 0" @click="moveOp('pre', index, -1)" :title="t('testPresentation.operationUp', { index: index + 1 })" :aria-label="t('testPresentation.operationUp', { index: index + 1 })">↑</a-button>
                  <a-button size="small" type="text" :disabled="readOnly || index === (selected!.preOperations?.length ?? 0) - 1" @click="moveOp('pre', index, 1)" :title="t('testPresentation.operationDown', { index: index + 1 })" :aria-label="t('testPresentation.operationDown', { index: index + 1 })">↓</a-button>
                  <a-button size="small" danger type="text" data-testid="case-op-delete" :disabled="readOnly" @click="removeOp('pre', index)" :title="t('testPresentation.operationDelete', { index: index + 1 })" :aria-label="t('testPresentation.operationDelete', { index: index + 1 })">×</a-button>
                </div>
                <a-textarea :value="op.content" :aria-label="t('testPresentation.operationContent', { index: index + 1 })" :disabled="readOnly" :rows="3" class="script-text" data-testid="case-op-content" @update:value="(v) => setOperationContent(op, v as string)" />
              </div>
              <a-button size="small" data-testid="case-pre-op-add" :disabled="readOnly" @click="addOp('pre')">{{ t("container.addOperation") }}</a-button>
            </div>
          </details>
          <details :open="workbench ? undefined : true" class="case-card group-card script-row">
            <summary class="group-head"><span class="group-title">{{ t("container.postOperations") }}</span><span class="group-count">{{ t("testWorkbench.operationCount", selected.postOperations?.length ?? 0) }}</span></summary>
            <div class="ops-list" data-testid="case-post-ops">
              <div v-for="(op, index) in selected.postOperations ?? []" :key="op.id" class="op-row">
                <div class="op-btns">
                  <a-button size="small" type="text" :disabled="readOnly || index === 0" @click="moveOp('post', index, -1)" :title="t('testPresentation.operationUp', { index: index + 1 })" :aria-label="t('testPresentation.operationUp', { index: index + 1 })">↑</a-button>
                  <a-button size="small" type="text" :disabled="readOnly || index === (selected!.postOperations?.length ?? 0) - 1" @click="moveOp('post', index, 1)" :title="t('testPresentation.operationDown', { index: index + 1 })" :aria-label="t('testPresentation.operationDown', { index: index + 1 })">↓</a-button>
                  <a-button size="small" danger type="text" data-testid="case-op-delete" :disabled="readOnly" @click="removeOp('post', index)" :title="t('testPresentation.operationDelete', { index: index + 1 })" :aria-label="t('testPresentation.operationDelete', { index: index + 1 })">×</a-button>
                </div>
                <a-textarea :value="op.content" :aria-label="t('testPresentation.operationContent', { index: index + 1 })" :disabled="readOnly" :rows="3" class="script-text" data-testid="case-op-content" @update:value="(v) => setOperationContent(op, v as string)" />
              </div>
              <a-button size="small" data-testid="case-post-op-add" :disabled="readOnly" @click="addOp('post')">{{ t("container.addOperation") }}</a-button>
            </div>
          </details>
        </div>
      </template>
      <slot name="after-cases" :previous="previous" />
      </div>
      </div>
      <a-modal v-if="copyTarget" open :title="locale==='zh-CN'?'选择复制来源':'Duplicate from'" @cancel="copyTarget=undefined">
        {{ visibleCases.find(c=>c.id===copyTarget!.identity.caseId&&c.scope===copyTarget!.identity.scope)?.name }}
        <template #footer>
          <a-button @click="copyTarget=undefined">{{ locale==='zh-CN'?'取消':'Cancel' }}</a-button>
          <a-button @click="copyCurrentCase('saved')">{{ locale==='zh-CN'?'已保存版本':'Saved version' }}</a-button>
          <a-button type="primary" :disabled="session?.caseJsonDrafts?.has(caseUnit(copyTarget.identity))" @click="copyCurrentCase('draft')">{{ locale==='zh-CN'?'当前草稿':'Draft' }}</a-button>
        </template>
      </a-modal>
      <ConfirmDialog v-if="workbench" :open="deleteTarget !== null"
      danger :confirm-text="t('common.delete')" :title="t('testWorkbench.deleteCase', { name: deleteTarget?.name ?? '' })"
        @cancel="finishDelete(false)" @confirm="finishDelete(true)" />
    </template>
  </section>
</template>

<style scoped>
.generation-menu{margin-left:auto;max-width:100%}
.generation-menu button{max-width:100%}
.generation-menu>div{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:6px;padding:8px 0}
.bound-columns{grid-column:1/-1;display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;overflow-wrap:anywhere}
.generation-menu select{max-width:160px;height:26px}
</style>
<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.mode-switch{display:inline-flex;border:1px solid var(--border);border-radius:5px;overflow:hidden}
.mode-switch button,.override-toolbar button{padding:4px 9px;font:inherit;border:0;background:transparent;color:var(--text);cursor:pointer}
.mode-switch button[aria-pressed=true]{background:var(--hover);color:var(--accent);font-weight:600;opacity:1}
</style>
<style scoped>
.case-panel { padding: 16px; font-size: 13px; display: flex; flex-direction: column; gap: 16px; min-width: 0; box-sizing: border-box; }
.case-layout, .case-editor { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.ai-adoption { padding: 0 12px 8px; border: 1px solid var(--border); border-radius: var(--radius-md); }
.ai-adoption ul { margin: 4px 0 0; padding: 0; list-style: none; max-height: 120px; overflow: auto; }
.ai-adoption li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.ai-adoption li button { background: none; border: none; padding: 3px 0; color: var(--accent); cursor: pointer; overflow-wrap: anywhere; }
.ai-adoption p { margin: 6px 0; color: var(--text-muted); }
.toolbar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 0; background: var(--bg); border-bottom: 1px solid var(--border); }
.case-list { display: flex; flex-direction: column; gap: 6px; }
.case-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px; border: 1px solid var(--border); border-radius: 8px; cursor: pointer; }
.case-row.active { border-color: var(--accent); background: var(--active-weak); }
.case-name { flex: 1 1 180px; min-width: 0; }.scope-select { width: 140px; max-width: 100%; }.assert-count { min-width: 24px; text-align: center; color: var(--text-muted); }
.case-card { min-width: 0; padding: 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); }
h3 { font-size: 14px; font-weight: 600; margin: 0 0 12px; }
.group-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 22px; }
.group-title { font-size: 11px; font-weight: 600; color: var(--text-muted); margin: 0; }
.group-count { font-size: 11px; color: var(--text-subtle); font-variant-numeric: tabular-nums; }
.group-tail { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-inline-start: auto; }
.group-body { display: flex; flex-direction: column; gap: 12px; margin-top: 10px; min-width: 0; }
.group-note { margin: 6px 0 0; font-size: 12px; color: var(--text-muted); }
.status-chip { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: var(--radius-full); font-size: 11px; font-weight: 600; white-space: nowrap; }
.status-chip.is-warn { color: var(--warn); background: var(--warn-weak); }
.status-chip.is-busy { color: var(--info); background: var(--info-weak); }
.status-chip.is-fail { color: var(--fail); background: var(--fail-weak); }
.case-data-body { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); gap: 12px; }
.case-data-body label { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.case-data-file { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0,2fr) minmax(0,1fr); gap: 8px 12px; align-items: center; }
.case-data-file .note { grid-column: 1 / -1; }
.case-request-override { display: flex; flex-direction: column; gap: 8px; }.override-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }.override-toolbar span { flex: 1 1 180px; }.override-error { display: block; color: var(--fail); overflow-wrap: anywhere; }.note { color: var(--text-muted); font-size: 12px; line-height: 1.6; }
.scripts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 16px; }.ops-list { display: flex; flex-direction: column; gap: 12px; min-width: 0; }.op-row { display: flex; gap: 8px; align-items: flex-start; min-width: 0; }.op-btns { display: flex; flex-direction: column; flex: none; }.script-text { flex: 1; min-width: 0; font-family: ui-monospace, monospace; resize: vertical; }
summary { font-weight: 600; cursor: pointer; }
summary .group-title { margin-inline-start: 0; }
details[open] summary { margin-bottom: 12px; }

.case-workbench { height: 100%; padding: 0; gap: 0; overflow: hidden; }
.case-workbench .case-layout { display: grid; grid-template-columns: minmax(108px,21%) minmax(0,1fr); flex: 1; min-height: 0; gap: 7px; }
.case-navigation, .case-workbench .case-editor { background: var(--bg); border: 1px solid var(--border); border-radius: 7px; }
.case-navigation { display:flex; flex-direction:column; min-width:0; min-height:0; overflow:hidden; }
.case-list-head { display:flex; align-items:center; justify-content:space-between; gap:5px; padding:11px 9px; }
.case-list-head h2 { margin:0; font-size:18px; line-height:1.5; }
.new-case { flex:none; }
.case-navigation-list { overflow:auto; }
.summary-row { flex-wrap:nowrap; gap:0; padding:0; min-width:0; margin:0 6px 2px; border:0; border-inline-start:4px solid transparent; border-radius:4px; }
.summary-row.active { border-color:var(--accent); background:var(--workbench-form-selected); }
.case-workbench .case-choice { flex:1; min-width:0; border:0; background:transparent; padding:6px 8px; min-height:32px; text-align:start; color:var(--text); }
.case-choice-name { display:block; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.case-more { opacity:0; pointer-events:none; }
.summary-row:hover .case-more, .summary-row:focus-within .case-more, .case-more[aria-expanded="true"] { opacity:1; pointer-events:auto; }
.case-workbench .case-editor { min-height:0; padding:10px; overflow:auto; gap:8px; }
.test-case-head { padding:0 3px 7px; border-bottom:1px solid var(--border); }
.empty-cases { margin:auto; text-align:center; }
.empty-cases h2 { font-size:18px; }
.empty-cases p { color:var(--text-muted); }
.interface-path { margin:0 0 6px; color:var(--text-muted); overflow-wrap:anywhere; }
.interface-summary, .case-toolbar, .override-toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:7px; }
.interface-summary h2 { flex:1; margin:0; min-width:85px; font-size:22px; line-height:1.25; overflow-wrap:anywhere; }
.case-toolbar { position:static; margin-inline-start:auto; padding:0; border:0; }
.case-toolbar :deep(.ant-btn) { min-height:29px; padding-inline:10px; }
.run-reason { color:var(--text-muted); margin:4px 0 0; font-size:12px; }
.case-identity-fields { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px 16px; padding-top:5px; }
.case-identity-fields label { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:8px; min-width:0; }
.case-workbench .case-data-body { grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px 16px; }
.case-workbench .case-data-body label { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:8px; }
.case-workbench .case-card { padding:8px 10px; box-shadow:none; }
.case-workbench .group-title { color:var(--text-muted); }
.case-workbench .case-request-override { display:block; }
.case-request-override summary { display:flex; align-items:center; justify-content:space-between; }
.case-request-override summary label { display:flex; align-items:center; gap:4px; font-weight:400; }
.case-workbench summary { cursor:pointer; font-weight:600; padding:3px 0; color:var(--text); }
.basis-options { position:relative; }
.basis-options label{display:inline-flex;align-items:center;gap:6px;color:var(--text-secondary)}
.basis-options select{font:inherit;color:var(--text);border:1px solid var(--border);background:var(--control-bg);padding:3px 7px;border-radius:5px}
.case-workbench .scripts { grid-template-columns:1fr; gap:5px; }
.case-workbench .script-row summary span { font-size:11px; }
.extraction-card :deep(h4) { display:none; }
@container (max-width: 600px) {
  .case-workbench .case-layout { grid-template-columns:minmax(88px,22%) minmax(0,1fr); gap:4px; }
  .case-identity-fields, .case-workbench .case-data-body { grid-template-columns:minmax(0,1fr); }
  .case-workbench .case-editor { padding:7px; }
}
@container (max-width: 360px) {
  .case-workbench .case-layout { display:flex; overflow:auto; }
  .case-navigation { max-height:120px; flex:none; }
  .case-workbench .case-editor { overflow:visible; }
}
</style>
