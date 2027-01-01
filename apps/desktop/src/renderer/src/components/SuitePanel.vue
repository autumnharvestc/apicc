<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import OnlineTestingDraftNotice from "./OnlineTestingDraftNotice.vue";
import { useReportGuard } from "../ai/reportGuard.js";
import { EllipsisOutlined, FileOutlined, LoadingOutlined, PlusOutlined, PlayCircleOutlined } from "@ant-design/icons-vue";
import ActionMenu from "./ActionMenu.vue";
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import type { SuiteEntry } from "@apitern/core";
import type { TestingStore } from "../stores/testing.js";
import type { useEditorStore } from "../stores/editor.js";
import type { useCasesStore } from "../stores/cases.js";
import { hasCaseDraft, useCaseDrafts } from "../execution/savedCaseGuard.js";
import SuiteSavedVersion from "./SuiteSavedVersion.vue";
import OnlineSuiteFiles from "./online/OnlineSuiteFiles.vue";
import { useOnlineSuiteFiles } from "../execution/onlineSuiteFiles.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { LocalWorkspaceError } from "../../../shared/workspace-refresh.js";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";
import type { EvidenceIdentity } from "@apitern/core";
import { reportEntryEvidence } from "@apitern/core/report/units";
import { focusReportTarget, reportCaseIndex } from '../ai/evidenceNavigation.js';
import type { LocalRunRecordTarget } from "../execution/localLaunch.js";
import { launchError, useLaunchMessages } from "../execution/launchMessages.js";
function runOverrides() {
  const id = props.projectEnvironment?.value;
  if (id && !props.projectEnvironment?.options.some(option => option.key === id)) throw new Error(t('environmentShortcut.unavailable'));
  return { allowDraft: allowDraft.value, ...(id ? { environmentId: id } : {}) };
}
const emit = defineEmits<{ (event: "external-record", id: string): void; (event: "locate-evidence", identity: EvidenceIdentity): void; (event: "open-run-record", target: LocalRunRecordTarget): void }>();
const props = defineProps<{
  editor?: ReturnType<typeof useEditorStore>; caseStore?: ReturnType<typeof useCasesStore>; executionLocation?: unknown;
  suiteExecution?: import("../stores/onlineExecution.js").OnlineExecutionStore;
  externalStatus?: {runId: string; state: string; previous?: boolean}; testing: TestingStore; projectEnvironment?: import("../debugEnvironment.js").DebugEnvironmentSelection; externalPreview?: (allowDraft: boolean) => import("../execution/launch.js").SuitePlanPreview; environmentId?: string; externalRunIssue?: string; externalRun?: (allowDraft: boolean) => Promise<void>; ai?: import('../stores/ai.js').AiStore; refreshingDisk?: boolean }>();
const { t, te } = useI18n();
function previewSize(entries: number, rounds: number, planned: number) {
  return t('testing.scale', {
    entries: t('quality.entries', entries),
    rows: t('quality.previewRounds', rounds),
    executions: Number.isFinite(planned) ? t('quality.plannedCases', planned) : t('quality.plannedCases', { n: '—' }, 0),
  });
}
const allowDraft = ref(false); const error = ref("");
const confirmDelete = (name: string) => window.confirm(t('editorActions.confirmDelete', { name }));
const launchLabel = useLaunchMessages();
const suiteError = computed(() => {
  const message = error.value || props.testing.error;
  if (message === "workbenchPosition.unavailable" || message === "onlineTesting.saveBlocked") return t(message);
  return /run-launch-(preview-changed|preview-required|source-unavailable|environment-unavailable)/.test(message)
    ? launchError(message, launchLabel) : message;
});
let previewOwner = 0;
onBeforeUnmount(() => { previewOwner++; props.testing.invalidatePreview(); });
const onlinePreview = ref<ReturnType<NonNullable<typeof props.externalPreview>>>();
function cancelPreview() {
  previewOwner++;
  if (fileScope.value) files.cancel();
  onlinePreview.value = undefined;
  props.testing.invalidatePreview();
  if (error.value.includes("run-launch-preview-")) error.value = "";
}
async function preview() {
  if (props.testing.dirty || !props.testing.current) return;
  if (props.externalPreview) {
    onlinePreview.value = props.externalPreview(allowDraft.value);
    files.review();
  }
  else await props.testing.previewSuite(runOverrides());
}
const record = computed<LocalRunRecordTarget | undefined>(() => {
  const result = props.testing.result;
  if (!props.externalRun && props.testing.current && result?.archiveFile) {
    return { ...result.context, kind: "archive", id: result.archiveFile };
  }
});
const errorIsTyped = ref(false);
function stateLabel(code: string | undefined) { if (!code) return '—'; const key = `executionLabels.${code}`; return te(key) ? t(key) : code; }
function workflowStatus(code: string) { return ['draft','published','enabled'].includes(code) ? t(`testingUi.workflowStates.${code}`) : code; }
const showChoices = ref(false);
const suite = computed(() => props.testing.suite);
const runState = computed(() => props.externalRun ? props.externalStatus?.state :
  !props.testing.result?.rerun && (props.testing.currentSuiteRunning ?? props.testing.running) ? "running" : props.testing.result?.result.suite?.verdict);
const rerun = computed(() => {
  const attempt = props.testing.result?.rerun;
  if (!attempt || props.externalRun) return;
  const { input, result } = attempt;
  const id = input.identity;
  const row = id.workflowId ? id.suiteRow : id.rowIndex ?? id.suiteRow;
  const target = id.workflowId ? props.testing.view?.workflows.find(item => item.id === id.workflowId)?.name ?? id.workflowId
    : id.locator ? resolvedCaseName(id.locator) : undefined;
  const environment = result?.envName || props.testing.view?.environments.find(e => e.id === id.environmentId)?.name
    || id.environmentId || t('testWorkbench.defaultEnvironment');
  const verdict = result?.moduleStopped || result?.workflow?.verdict === "aborted" ? t("wf.report.stopped")
    : attempt.failed ? stateLabel("failed") : !result ? t("testingUi.running")
    : stateLabel(result.workflow?.verdict ?? (result.failed ? "failed" : result.passed ? "passed" : "skipped"));
  return { target, row, environment, verdict, result, context: input.context };
});
watch(()=>props.externalStatus?.state,state=>{
  if(suite.value && state && ["passed","failed","aborted","cancelled","timed-out","skipped"].includes(state))
    props.testing.recordVerdict(suite.value.id,state);
},{immediate:true});
const runTone = computed(() => {
  const state = runState.value;
  if (!state || state === "unknown") return "idle";
  if (["running", "queued", "preparing", "submitting"].includes(state)) return "info";
  return state === "passed" ? "pass" : "fail";
});
const runStatusLabel = computed(() => {
  const state = runState.value;
  if (!state) return t("testingUi.notRun");
  const label = state === "running" ? t("testingUi.running")
    : state === "submitting" ? t("testingUi.submitting")
    : te("executionLabels." + state) ? stateLabel(state)
    : state !== "unknown" && te("onlineExecution.states." + state) ? t("onlineExecution.states." + state) : t("testingUi.unavailable");
  const previous = props.externalStatus?.previous || (!props.externalRun && props.testing.result && props.testing.resultBasis &&
    props.testing.resultBasis !== JSON.stringify([suite.value,props.testing.view?.context.revision,allowDraft.value,props.projectEnvironment?.value ?? ""]));
  return previous ? t("testingUi.priorRun", { status: label }) : label;
});
const previewEnvironment = computed(() => {
  const id = onlinePreview.value?.environmentId ?? props.testing.preview?.plan.environmentId;
  return props.testing.view?.environments.find(e=>e.id===id)?.name ?? t('testWorkbench.defaultEnvironment');
});
const resultCount = computed(() => props.testing.result?.result.suite?.total ?? props.testing.result?.result.total ?? 0);
const resourceKey = computed(() => JSON.stringify([props.testing.view?.context.root, props.testing.view?.context.project, suite.value?.id]));
watch(resourceKey, () => { showChoices.value = false; allowDraft.value = false; error.value = ""; errorIsTyped.value = false; });
watch([resourceKey, allowDraft, () => props.testing.evidenceMode, () => props.testing.dirty, () => props.testing.view?.context.revision,
  () => props.projectEnvironment?.value, () => props.environmentId, () => JSON.stringify(suite.value)], () => {
  previewOwner++;
  onlinePreview.value = undefined;
  props.testing.invalidatePreview();
}, {flush:"sync"});
watch(() => props.testing.saveFailure, (failure) => { if (!failure && errorIsTyped.value) { error.value = ""; errorIsTyped.value = false; } });
async function attempt(operation: () => unknown | Promise<unknown>) {
  const key = resourceKey.value;
  try { await operation(); if (key === resourceKey.value) { error.value = ""; errorIsTyped.value = false; } }
  catch (failure) {
    if (key !== resourceKey.value) return;
    if (fileScope.value && /attachment-unavailable|preparation-failed/.test(String(failure))) {
      files.cancel();
      error.value = t("quality.filesUnavailable");
      return;
    }
    error.value = String(failure).includes("version_conflict")
      ? props.testing.error === "onlineTesting.saveBlocked" ? "" : t("onlineTesting.changed")
      : String(failure).includes("suite-execution-limit") ? t("quality.suiteLimit")
      : String(failure).includes("suite-data-unavailable") ? t("quality.emptySource") : diskErrorMessage(failure, t);
    errorIsTyped.value = failure instanceof LocalWorkspaceError;
  }
}
function field(key: string, value: unknown) { if (!props.testing.readOnly && suite.value) Object.assign(suite.value, { [key]: value }); }
function mode(value: string) { props.testing.switchSelection(value === "query" ? "query" : "explicit"); }
function checked(entry: Omit<Extract<SuiteEntry, { kind: "case" }>, "id"> | Omit<Extract<SuiteEntry, { kind: "workflow" }>, "id">) {
  return suite.value?.selection.kind === "explicit" && suite.value.selection.entries.some(item => same(item, entry));
}
function same(left: SuiteEntry, right: Parameters<typeof checked>[0]) {
  return left.kind === "workflow" ? right.kind === "workflow" && left.workflowId === right.workflowId : right.kind === "case" && left.collectionId === right.collectionId && left.apiId === right.apiId && left.caseId === right.caseId && JSON.stringify(left.folderIds) === JSON.stringify(right.folderIds);
}
function toggle(entry: Parameters<typeof checked>[0], value: boolean) {
  if (props.testing.readOnly || suite.value?.selection.kind !== "explicit") return;
  const entries = suite.value.selection.entries; const index = entries.findIndex(item => same(item, entry));
  if (value && index < 0) entries.push({ ...entry, id: crypto.randomUUID() }); else if (!value && index >= 0) entries.splice(index, 1);
}
const search=ref(""), filter=ref("all"), marked=ref<string[]>([]);
watch(resourceKey,()=>{ search.value="";filter.value="all";marked.value=[];showChoices.value=false; });
function matches(...fields: unknown[]){return fields.join(" ").toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())}
const cases=computed(()=>props.testing.view?.cases.filter(c=>filter.value!=="workflow" && matches(c.name,c.modulePath,...c.tags) &&
  (filter.value!=="selected" || checked({kind:"case",...c.locator,caseId:c.caseId}))));
const flows=computed(()=>props.testing.view?.workflows.filter(w=>filter.value!=="case" && matches(w.name) &&
  (filter.value!=="selected" || checked({kind:"workflow",workflowId:w.id}))));
const openUsage=inject<import("../../../shared/testing.js").OpenTestUsage|undefined>("openTestUsage",undefined);
const selectionDetails=computed(()=>{
  const s=suite.value?.selection;
  if(!s || !suite.value || !props.testing.view)return [];
  if(s.kind==="explicit"&&!suite.value.datasetId)return [];
  const id=props.projectEnvironment?.value || props.environmentId || suite.value.environmentId;
  const explicit=new Set<string>(),workflows=new Set<string>(),indirect=new Set<string>();
  const key=(c:{collectionId:string;folderIds:readonly string[];apiId:string},caseId:string)=>JSON.stringify([c.collectionId,c.folderIds,c.apiId,caseId]);
  if(s.kind==="explicit"){
    for(const entry of s.entries){
      if(entry.kind==="case")explicit.add(key(entry,entry.caseId));
      else workflows.add(entry.workflowId);
    }
    const index=new Map(props.testing.view.workflows.map(item=>[item.id,item]));
    for(const flow of workflows){
      for(const call of index.get(flow)?.calls??[])workflows.add(call);
      for(const req of index.get(flow)?.requests??[])indirect.add(JSON.stringify([req.apiId,req.caseId]));
    }
  }
  const view=props.testing.view;
  const chain=id ? view.environments.find(e=>e.id===id)?.chain : [];
  return view.cases.map(c=>{
    const v=chain && selectEffectiveCases((c.variants??[]).map(variant=>({...variant,id:c.caseId})),chain)[0];
    const reason=s.kind==="explicit" ? (explicit.has(key(c.locator,c.caseId)) || indirect.has(JSON.stringify([c.locator.apiId,c.caseId])) ? "" : "explicit")
      : s.collectionIds?.length && !s.collectionIds.includes(c.locator.collectionId) ? "outsideCollection"
      : !v ? "outsideScope"
      : s.caseTags?.length && !s.caseTags.some(tag=>v.tags?.includes(tag)) ? "outsideTags" : "";
    return {c,v,reason,name:v ? [c.apiName,v.name].filter(Boolean).join(" / ") : c.name};
  });
});
const excluded=computed(()=>selectionDetails.value.filter(item=>item.reason && item.reason!=="explicit"));
const conflicts=computed(()=>suite.value?.datasetId ? selectionDetails.value.filter(item=>
  !item.reason && (item.v?.datasetId || item.v?.dataRows==="file")) : []);
const savedOnly = ref(false), submitting = ref(false);
const resolved = computed(() => {
  if (!props.externalRun) return { plan: props.testing.preview?.plan };
  if (!suite.value || props.testing.dirty || !props.externalPreview) return;
  try { return { plan: props.externalPreview(allowDraft.value) }; }
  catch (error) { return { error }; }
});
const files = useOnlineSuiteFiles(() => props.externalRun ? resolved.value?.plan : undefined,
  () => props.suiteExecution, () => { onlinePreview.value = undefined; savedOnly.value = false; });
const { scope: fileScope, reviewed: filesReviewed, checking: checkingFiles } = files;
const suiteDrafts = useCaseDrafts(savedOnly, () => {
  const { editor, caseStore, testing } = props;
  const plan = resolved.value?.plan, context = testing.view?.context;
  if (editor && caseStore && plan && context) return { editor, cases: caseStore, context, targets: plan.selections.map(row => row.locator) };
});
watch([resourceKey, allowDraft, () => props.testing.view?.context.revision, () => JSON.stringify(props.executionLocation),
  () => props.externalRunIssue, () => props.environmentId], () => { savedOnly.value = false; }, { flush: "sync" });
const blocked = computed(() => files.blocked.value || !!conflicts.value.length || !!props.externalRunIssue || props.testing.dirty
  || props.testing.running || props.testing.previewing || !props.testing.current || (!!suiteDrafts.value.length && !savedOnly.value));
async function runSuite() {
  if (submitting.value || blocked.value) return;
  const { testing, editor, caseStore, externalRun } = props;
  submitting.value = true;
  try {
    if (externalRun) {
      if (fileScope.value && (!await files.verify() || blocked.value || !onlinePreview.value)) return;
      if (editor && caseStore) {
        const result = resolved.value;
        if (result && "error" in result) throw result.error;
        if (!result?.plan || result.plan.definitionRevision !== testing.view?.context.revision
          || result.plan.suiteId !== suite.value?.id) throw new Error("version_conflict");
      }
      savedOnly.value = false;
      await externalRun(allowDraft.value);
      return;
    }
    const overrides = runOverrides(), view = testing.view;
    if (!testing.preview && view && editor && caseStore && view.cases.some(row => row.scopes.some(scope =>
      hasCaseDraft(editor, caseStore, view.context.root, row.locator, { caseId: row.caseId, scope })))) {
      // The first click can resolve a query or nested workflow without authorising a saved case.
      const owner = previewOwner;
      await testing.previewSuite(overrides);
      if (owner !== previewOwner || !testing.preview || blocked.value || props.testing !== testing) return;
      // A scope check must never grant approval for unseen external file data.
      testing.invalidatePreview();
    }
    savedOnly.value = false;
    await testing.run(overrides);
  } finally { submitting.value = false; }
}
function removeAt(index:number){
  const s=suite.value?.selection;
  if(!props.testing.readOnly && s?.kind==="explicit" && s.entries[index]){
    marked.value=marked.value.filter(id=>id!==s.entries[index]!.id);
    s.entries.splice(index,1);
  }
}
function moveGroup(up:boolean){
  const s=suite.value?.selection;
  if(!s || s.kind!=="explicit" || props.testing.readOnly)return;
  const ids=new Set(marked.value);
  const order=s.entries.map((_,i)=>i);
  for(const i of up ? order : order.reverse()){
    const to=i+(up?-1:1);
    if(ids.has(s.entries[i]!.id) && s.entries[to] && !ids.has(s.entries[to].id))move(i,to-i);
  }
}
function move(index: number, delta: number) { if (!props.testing.readOnly && suite.value?.selection.kind === "explicit") { const entries = suite.value.selection.entries; if (index + delta >= 0 && index + delta < entries.length) entries.splice(index + delta, 0, ...entries.splice(index, 1)); } }
function query(key: "collectionIds" | "caseTags", value: string[]) { if (!props.testing.readOnly && suite.value?.selection.kind === "query") { if (value.length) suite.value.selection[key] = value; else delete suite.value.selection[key]; } }
function optional(key: "environmentId" | "datasetId", value: string) { if (props.testing.readOnly || !suite.value) return; if (value) suite.value[key] = value; else delete suite.value[key]; }
function caseSummary(entry: { collectionId: string; folderIds: readonly string[]; apiId: string; caseId: string }) {
  return props.testing.view?.cases.find(item => item.locator.apiId === entry.apiId && item.locator.collectionId === entry.collectionId &&
    JSON.stringify(item.locator.folderIds) === JSON.stringify(entry.folderIds) && item.caseId === entry.caseId);
}
function resolvedCaseName(locator: Parameters<typeof caseSummary>[0] & { scope: string }) {
  const item = caseSummary(locator);
  const variant = item?.variants?.find(row => row.scope === locator.scope);
  return variant ? [item?.apiName, variant.name].filter(Boolean).join(" / ") : item?.name ?? locator.caseId;
}
const label = (entry: SuiteEntry) => entry.kind === "workflow" ? props.testing.view?.workflows.find(item => item.id === entry.workflowId)?.name ?? entry.workflowId
  : caseSummary(entry)?.caseName ?? caseSummary(entry)?.name ?? entry.caseId;
type ResultEntry = NonNullable<NonNullable<import("@apitern/core").RunResult["suite"]>["entries"]>[number];
function resultEntryName(entry: ResultEntry) {
  if (entry.workflowId) return props.testing.view?.workflows.find(item => item.id === entry.workflowId)?.name ?? entry.workflowId;
  const row = props.testing.result?.result.cases.find(item => item.entryId === entry.entryId && item.suiteRow === entry.suiteRow);
  if (row) return [row.apiName, row.caseName].filter(Boolean).join(" / ");
  if (entry.caseLocator) return caseSummary(entry.caseLocator)?.name ?? entry.caseLocator.caseId;
  const definition = suite.value?.selection.kind === "explicit" && suite.value.selection.entries.find(item => item.id === entry.entryId);
  return definition ? label(definition) : entry.entryId;
}
function sourceName(label: string) {
  const match = /^(dataset|file):(\d+)$/.exec(label);
  return match ? t(match[1] === "dataset" ? "testAssets.datasetSource" : "testAssets.fileSource", { number: match[2] }) : label;
}
function entryEvidence(entry: ResultEntry): import("@apitern/core").SafeExecutionEvidence {
  return reportEntryEvidence(props.testing.result!.result, entry);
}
const guardReport = useReportGuard([() => props.testing.result, resourceKey]);
const resultRegion=ref<HTMLElement>();
function analyzeReport() {
  const displayed = props.testing.result, context = props.testing.view?.context, key = resourceKey.value;
  if (!displayed || !context || !props.ai) return;
  void props.ai.prepareReportAnalysis({ source: { kind: 'local', project: context.project }, displayed,
    isCurrent: guardReport(() => props.testing.result === displayed && resourceKey.value === key),
    canLocateEvidence: (evidence, authorised) => reportCaseIndex(evidence, authorised, displayed.result.cases)!==undefined,
    locateEvidence: (evidence, authorised) => {
      const index=reportCaseIndex(evidence,authorised,displayed.result.cases);
      if(index===undefined || !props.ai)return;
      const detail=resultRegion.value?.querySelector<HTMLDetailsElement>('[data-result-row="'+index+'"]');
      if(!detail)return;
      props.ai.drawerOpen=false;
      detail.open=true;
      void nextTick(()=>{
        if(props.testing.result===displayed && detail.isConnected)focusReportTarget(detail.querySelector<HTMLElement>('summary')??detail);
      });
    } });
}
</script>
<template>
  <section class="suite-panel asset-detail" data-testid="suite-panel">
    <header v-if="suite" class="asset-heading">
      <h2>{{ suite.name }}</h2>
      <span class="saved-state" :data-tone="testing.dirty ? 'dirty' : 'saved'">{{ t(testing.dirty ? 'testing.unsaved' : 'testAssets.saved') }}</span>
      <span class="status-pill" :data-tone="runTone" data-testid="suite-run-status">{{ runStatusLabel }}</span>
      <button v-if="externalStatus" class="ghost-action" type="button" data-testid="suite-open-record"
        @click="emit('external-record', externalStatus.runId)">{{ t("projectWorkbench.viewRun") }}</button>
      <slot v-if="externalStatus" name="suite-export" />
      <div class="asset-actions">
        <button v-if="!externalRun || externalPreview" data-testid="suite-preview" :disabled="checkingFiles || !!conflicts.length || testing.dirty || testing.running || testing.previewing || !testing.current" @click="attempt(preview)">{{ t('quality.scope') }}</button>
        <button class="run-suite primary" data-testid="suite-run" :disabled="blocked || submitting" @click="attempt(runSuite)">
          <LoadingOutlined v-if="testing.currentSuiteRunning ?? testing.running" class="spin" /><PlayCircleOutlined v-else /> {{ t('testing.run') }}
        </button>
        <button v-if="!externalRun && (testing.currentSuiteRunning ?? testing.running)" class="cancel-run" data-testid="suite-cancel" :disabled="!testing.running" @click="attempt(() => testing.cancel(testing.suite?.id))">{{ t('testing.cancel') }}</button>
        <RevisionLink kind="suite" :asset-id="suite.id" />
        <button class="save-asset" :class="{ dirty: testing.dirty }" data-testid="suite-save" :disabled="testing.readOnly || refreshingDisk || testing.busy || !!testing.diskConflict" @click="attempt(() => testing.save())">{{ t(testing.detached ? 'onlineTesting.saveSuite' : 'testAssets.saveSuite') }}</button>
        <ActionMenu test-id="suite-more" :label="t('requestWorkbench.more')" :items="[{key:'clear',label:t('testAssets.clear')},
          {key:'delete',label:t('testing.remove'),disabled:testing.readOnly || refreshingDisk || testing.creating || testing.running || !!testing.diskConflict,danger:true}]"
          @select="key => attempt(() => key === 'clear' ? testing.select('suite','') : testing.remove(confirmDelete))"><EllipsisOutlined /></ActionMenu>
      </div>
    </header>
    <SuiteSavedVersion v-if="suiteDrafts.length && testing.view" v-model="savedOnly" :affected="suiteDrafts"
      :revision="testing.view.context.revision" :disabled="submitting || testing.running || testing.previewing || !!externalRunIssue" source="test" />
    <OnlineTestingDraftNotice v-if="testing.online" :testing="testing" kind="suite" />
    <p v-if="error || testing.error" role="alert" class="error">{{ testing.saveFailure ? t(`diskRefresh.error.${testing.saveFailure.reason}`) : suiteError }}</p>
    <div v-if="!suite" class="empty-state">
      <FileOutlined />
      <h2>{{ t('testAssets.pickSuite') }}</h2>
      <p>{{ t('testAssets.chooseSuite') }}</p>
      <button v-if="!testing.readOnly" class="primary empty-action" data-testid="suite-create" @click="attempt(() => testing.newSuite(t('testing.newSuite')))"><PlusOutlined /> {{ t('testing.newSuite') }}</button>
    </div>
    <template v-else>
      <div class="editor-scroll">
        <div class="form-card"><label>{{ t('testing.name') }}<input :value="suite.name" :disabled="testing.readOnly" @input="field('name', ($event.target as HTMLInputElement).value)" /></label>
        <label>{{ t('testAssets.dataset') }}<select :value="suite.datasetId ?? ''" :disabled="testing.readOnly" @change="optional('datasetId',($event.target as HTMLSelectElement).value)"><option value="">{{ t('testing.none') }}</option><option v-for="item in testing.view?.datasets" :key="item.id" :value="item.id">{{ item.name }} · {{ t('quality.rows', item.rows.length) }}</option></select></label>
        <label>{{ t('testing.selection') }}<select :value="suite.selection.kind" :disabled="testing.readOnly" @change="mode(($event.target as HTMLSelectElement).value)"><option value="explicit">{{ t('testAssets.explicit') }}</option><option value="query">{{ t('testing.query') }}</option></select></label>
        <template v-if="suite.selection.kind === 'explicit'">
          <div class="section-heading"><h3>{{ t('testAssets.order') }}</h3><button :disabled="testing.readOnly" @click="showChoices = !showChoices"><PlusOutlined /> {{ t('testAssets.addCases') }}</button></div>
          <div v-show="showChoices" class="choices">
            <div class="filters"><input type="search" v-model="search" :aria-label="t('quality.find')" :placeholder="t('quality.find')" data-testid="suite-search">
              <select v-model="filter" :aria-label="t('testing.selection')"><option v-for="kind in ['all','case','workflow','selected']" :key="kind" :value="kind">{{t('quality.filter.'+kind)}}</option></select></div>
            <span v-if="!cases?.length && !flows?.length">{{t("quality.noMatch")}}</span>
            <label v-for="item in cases" :key="JSON.stringify([item.locator,item.caseId])"><input type="checkbox" data-testid="suite-case-choice" :checked="checked({kind:'case', collectionId:item.locator.collectionId, folderIds:item.locator.folderIds, apiId:item.locator.apiId, caseId:item.caseId})" :disabled="testing.readOnly" @change="toggle({kind:'case',collectionId:item.locator.collectionId,folderIds:item.locator.folderIds,apiId:item.locator.apiId,caseId:item.caseId},($event.target as HTMLInputElement).checked)" />{{ [item.modulePath, item.name].filter(Boolean).join(" / ") }} · {{ item.scopes.map(scope => scope === "base" ? t("testWorkbench.baseCase") : scope).join(", ") }}</label>
            <label v-for="item in flows" :key="item.id"><input type="checkbox" :checked="checked({kind:'workflow',workflowId:item.id})" :disabled="testing.readOnly" @change="toggle({kind:'workflow',workflowId:item.id},($event.target as HTMLInputElement).checked)" />{{t("testingUi.workflow")}} / {{ item.name }} · {{ workflowStatus(item.status) }}</label>
          </div>
          <div v-if="marked.length" class="filters"><span>{{t('quality.marked',{n:marked.length})}}</span><button :disabled="testing.readOnly" @click="moveGroup(true)">{{ t('quality.up') }}</button><button :disabled="testing.readOnly" @click="moveGroup(false)">{{ t('quality.down') }}</button></div>
          <div class="table-scroll"><table class="selected-entries"><thead><tr><th>{{ t('testAssets.sequence') }}</th><th>{{ t('nav.api') }}</th><th>{{ t('testingUi.case') }}</th><th>{{ t('testingUi.actions') }}</th></tr></thead>
            <tbody><tr v-for="(entry,index) in suite.selection.entries" :key="entry.id" tabindex="0" @keydown.alt.up.prevent="move(index,-1)" @keydown.alt.down.prevent="move(index,1)" :data-source="entry.kind==='workflow'?entry.workflowId:undefined" :data-usage="index"><th><input type="checkbox" :aria-label="label(entry)" :disabled="testing.readOnly" v-model="marked" :value="entry.id"> {{ index + 1 }}</th><td>{{ entry.kind === 'workflow' ? t('testingUi.workflow') : caseSummary(entry)?.apiName ?? entry.apiId }}</td><td>{{ label(entry) }}</td><td class="order-controls"><button :aria-label="t('testingUi.moveUp', {name:label(entry)})" :title="t('testingUi.moveUp', {name:label(entry)})" :disabled="testing.readOnly || index === 0" @click="move(index,-1)">↑</button><button :aria-label="t('testingUi.moveDown', {name:label(entry)})" :title="t('testingUi.moveDown', {name:label(entry)})" :disabled="testing.readOnly || index === suite.selection.entries.length - 1" @click="move(index,1)">↓</button><button :disabled="testing.readOnly" data-testid="suite-remove" @click="removeAt(index)">{{t("quality.remove")}}</button></td></tr></tbody></table></div>
        </template>
        <template v-else>
          <p v-if="!suite.selection.caseTags?.length && !suite.selection.collectionIds?.length" role="status">{{ t('quality.all') }}</p>
          <label>{{ t('testing.collections') }}<select multiple :value="suite.selection.collectionIds" :disabled="testing.readOnly" @change="query('collectionIds',Array.from(($event.target as HTMLSelectElement).selectedOptions).map(item => item.value))"><option v-for="item in testing.view?.collections" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
          <label>{{ t('testing.caseTags') }}<input data-testid="suite-query-tags" :value="suite.selection.caseTags?.join(', ')" :disabled="testing.readOnly" @change="query('caseTags',($event.target as HTMLInputElement).value.split(',').map(value=>value.trim()).filter(Boolean))" /></label>
          <p class="hint">{{ t('testing.queryHint') }}</p>
        </template>
        <details v-if="excluded.length" data-testid="suite-exclusions" class="excluded">
          <summary>{{t('quality.excluded',{count:excluded.length})}}</summary>
          <div v-for="{c,v,reason,name} in excluded" :key="JSON.stringify([c.locator,c.caseId])">
            <span>{{ c.modulePath }} / {{ name }}</span><span>{{ t('quality.'+reason) }}<small v-if="reason==='outsideTags' && v?.tags?.length"> · {{v.tags.join(', ')}}</small></span>
          </div>
        </details>
        <div v-if="conflicts.length" role="alert" class="error">{{ t('quality.conflict',{names:conflicts.map(item=>item.name).join('、')}) }}
          <template v-if="openUsage">
            <button v-for="{c,v,name} in conflicts" :key="JSON.stringify([c.locator,c.caseId])" type="button" data-testid="conflict-case"
              @click="attempt(()=>openUsage?.('case',c.caseId,{locator:c.locator,caseId:c.caseId,scope:v!.scope}))">{{ t('quality.openConflict') }} · {{c.modulePath}} / {{name}} · {{v!.scope==='base'?t('testWorkbench.baseCase'):v!.scope}}</button>
          </template>
          <button :disabled="testing.readOnly" @click="optional('datasetId','')">{{ t("quality.detach") }}</button></div>
        <label><input type="checkbox" :checked="suite.failFast" :disabled="testing.readOnly" @change="field('failFast',($event.target as HTMLInputElement).checked)" />{{ t('testing.failFast') }}</label>
        </div><details class="form-card fold"><summary>{{ t('testingUi.runSettings') }}</summary>        <label>{{ t('testing.description') }}<input :value="suite.description" :disabled="testing.readOnly" @input="field('description', ($event.target as HTMLInputElement).value)" /></label>
        <label>{{ t('testing.tags') }}<input :value="suite.tags.join(', ')" :disabled="testing.readOnly" @change="field('tags', ($event.target as HTMLInputElement).value.split(',').map(value => value.trim()).filter(Boolean))" /></label>
<label>{{ t('testing.environment') }}<select :value="suite.environmentId ?? ''" :disabled="testing.readOnly" @change="optional('environmentId',($event.target as HTMLSelectElement).value)"><option value="">{{ t('testingUi.baseEnvironment') }}</option><option v-for="item in testing.view?.environments" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>


        <label>{{ t('testing.reporters') }}<select multiple :value="suite.reporters" :disabled="testing.readOnly" @change="field('reporters',Array.from(($event.target as HTMLSelectElement).selectedOptions).map(item=>item.value))"><option>html</option><option>json</option><option>junit</option></select></label>
<label v-if="!externalRun" class="evidence-setting">{{ t('caseEvidence.collection') }}<select v-model="testing.evidenceMode" :disabled="testing.running || testing.transitioning"><option value="none">{{ t('caseEvidence.modeNone') }}</option><option value="failures">{{ t('caseEvidence.modeFailures') }}</option><option value="all">{{ t('caseEvidence.modeAll') }}</option></select></label>
      <div class="run-toolbar"><label><input v-model="allowDraft" type="checkbox" :disabled="testing.running" />{{ t('testing.allowDraft') }}</label></div>
        </details>
      </div>
      <p v-if="externalRunIssue" role="status">{{ externalRunIssue }}</p>
      <OnlineSuiteFiles v-if="fileScope" :rows="fileScope.rows" :issue="fileScope.issue" :reviewed="filesReviewed" :checking="checkingFiles" />

        <button v-if="(testing.preview || testing.previewing || onlinePreview) && !testing.running"
          type="button" data-testid="suite-preview-cancel" class="ghost-action" @click="cancelPreview">{{ t('testing.cancelPreview') }}</button>
        <div v-if="testing.preview" class="form-card" data-testid="suite-preview-result"><h4 class="sub-label">{{ t('testing.previewTitle') }}</h4><p>{{ t('testAssets.dataset') }} · {{ testing.view?.datasets.find(item => item.id === testing.preview!.plan.datasetId)?.name ?? t('testing.none') }}</p><p>{{ t('quality.environment') }} · {{ previewEnvironment }}</p><p v-if="testing.preview.plan.entries.some(row=>row.kind==='workflow')">{{t('quality.dynamic')}}</p><p>{{ previewSize(testing.preview.plan.entries.length, testing.preview.outerRows, testing.preview.plannedExecutions) }}</p><div class="table-scroll"><table data-testid="suite-preview-table"><thead><tr><th>#</th><th>{{ t('testingUi.kind') }}</th><th>{{ t('testingUi.executions') }}</th><th>{{ t('testingUi.resolvedCases') }}</th></tr></thead><tbody><tr v-for="(entry,index) in testing.preview.plan.entries" :key="entry.id"><th>{{ index + 1 }}</th><td>{{ entry.kind === 'case' ? t('testingUi.case') : entry.kind === 'workflow' ? t('testingUi.workflow') : entry.kind }}</td><td>{{ testing.preview.entries[index]?.plannedExecutions ?? '—' }}</td><td><p v-if="entry.workflowId"><span :title="entry.workflowId">{{ testing.view?.workflows.find(item => item.id === entry.workflowId)?.name ?? entry.workflowId }}</span></p><div v-for="item in entry.cases" :key="JSON.stringify(item.locator)" :title="[item.locator.collectionId, ...item.locator.folderIds, item.locator.apiId, item.locator.caseId, item.locator.scope].join(' / ')">{{ resolvedCaseName(item.locator) }} · {{ item.locator.scope === 'base' ? t('testWorkbench.baseCase') : item.locator.scope }}<small v-if="caseSummary(item.locator)?.modulePath"> · {{ caseSummary(item.locator)?.modulePath }}</small></div></td></tr></tbody></table></div><div v-if="testing.preview.sources.length" class="table-scroll"><table><thead><tr><th>{{ t('testingUi.source') }}</th><th>{{ t('testing.rows') }}</th><th>{{ t('testingUi.notes') }}</th></tr></thead><tbody><tr v-for="(source,index) in testing.preview.sources" :key="index"><td :title="source.label">{{ sourceName(source.label) }}</td><td>{{ source.rowCount }}</td><td>{{ source.legacyEmptyFallback ? t('testing.legacyEmpty') : '—' }}</td></tr></tbody></table></div></div>
      <section v-if="onlinePreview" class="form-card" data-testid="suite-online-preview">
        <h3>{{ t('testing.previewTitle') }}</h3><p>{{ t('testAssets.dataset') }} · {{ testing.view?.datasets.find(item => item.id === onlinePreview!.datasetId)?.name ?? t('testing.none') }}</p>
        <p>{{ t('quality.environment') }} · {{ previewEnvironment }}</p>
        <template v-if="onlinePreview.scale"><p v-if="onlinePreview.scale.needsFileRows">{{ t("quality.fileRows") }}</p>
          <p>{{ previewSize(onlinePreview.entries.length, onlinePreview.scale.outerRows, onlinePreview.scale.plannedExecutions) }}</p>
          <span v-for="([name,count],n) in onlinePreview.scale.sources" :key="n">{{ name }} · {{ t('quality.rows', count) }}　</span>
          <p v-if="onlinePreview.entries.some(row=>row.kind==='workflow')">{{ t('quality.dynamic') }}</p>
        </template>
        <table><thead><tr><th>{{ t('testAssets.sequence') }}</th><th>{{ t('testingUi.resolvedCases') }}</th></tr></thead><tbody>
          <tr v-for="(entry,index) in onlinePreview.entries" :key="entry.id"><th>{{ index + 1 }}</th><td><span v-if="onlinePreview.scale && Number.isFinite(onlinePreview.scale.counts[index])">{{t("quality.executions",{n:onlinePreview.scale.counts[index]})}} · </span>
            <span v-if="entry.workflowId">{{ testing.view?.workflows.find(item => item.id === entry.workflowId)?.name ?? entry.workflowId }}</span>
            <div v-for="item in entry.cases" :key="JSON.stringify(item.locator)" :title="[item.locator.collectionId, ...item.locator.folderIds, item.locator.apiId, item.locator.caseId, item.locator.scope].join(' / ')">{{ resolvedCaseName(item.locator) }} · {{ item.locator.scope === 'base' ? t('testWorkbench.baseCase') : item.locator.scope }}<small v-if="caseSummary(item.locator)?.modulePath"> · {{ caseSummary(item.locator)?.modulePath }}</small></div>
          </td></tr></tbody></table>
      </section>
      <section v-if="rerun" class="asset-region" data-testid="suite-rerun" aria-live="polite">
        <div class="region-head">
          <strong>{{ t('caseEvidence.rerunResult') }} · {{ rerun.verdict }}</strong>
          <button v-if="rerun.result?.archiveFile" type="button" class="ghost-action" data-testid="suite-rerun-open"
            @click="emit('open-run-record', { ...rerun.context, kind: 'archive', id: rerun.result.archiveFile })">{{ t('caseEvidence.openRerun') }}</button>
        </div>
        <p>{{ rerun.target }} · {{ rerun.row === undefined ? t('quality.entire') : t('quality.oneRow',{n:rerun.row + 1}) }} · {{ rerun.environment }}</p>
        <p v-if="testing.result?.rerun?.cancelUnconfirmed" role="alert">{{ t('caseEvidence.cancelUnconfirmed') }}</p>
        <p v-if="rerun.result">{{ t('caseEvidence.rerunCounts',{ total:rerun.result.cases.length, passed:rerun.result.passed, failed:rerun.result.failed }) }}</p>
        <p v-for="warning in rerun.result?.warnings" :key="warning">{{ warning }}</p>
      </section>
      <div v-if="testing.result" ref="resultRegion" class="asset-region result-region">
        <div class="region-head">
          <span class="region-label">{{ t('testingUi.runResult') }}</span>
          <span class="region-count">{{ resultCount }}</span>
          <div class="region-actions">
            <button v-if="ai && testing.result && !externalRun" class="ghost-action" data-testid="ai-analyze-report" :disabled="ai.suggestLoading" @click="analyzeReport">{{ t('ai.analyzeReport') }}</button>
            <button v-if="record" type="button" class="ghost-action" data-testid="suite-open-record" @click="emit('open-run-record', record)">{{ launchLabel("inspect") }}</button>
          </div>
        </div>
        <div class="result-scroll">
        <div v-if="testing.result"><p>{{ t('run.reportingUnits', { total: testing.result.result.reportingUnits?.total ?? '—', failed: testing.result.result.reportingUnits?.failed ?? '—', diagnostics: testing.result.result.reportingUnits?.entryDiagnostics ?? '—' }) }}</p><details v-for="(row,index) in testing.result.result.cases" :data-result-row="index" :key="JSON.stringify([row.locator,row.scope,row.entryId,row.suiteRow,row.row,row.nodeId,index])"><summary :title="row.entryId">{{ row.apiName }} / {{ row.caseName }} · {{ stateLabel(row.passed ? 'passed' : 'failed') }} · {{ t('run.row') }}={{ row.row === undefined ? '—' : row.row + 1 }}</summary><CaseEvidencePanel :evidence="row.evidence" :disabled="testing.running || testing.transitioning || testing.dirty" :inspect="testing.inspectEvidence" :rerun="testing.rerunEvidence" @locate="emit('locate-evidence', $event)" /></details></div>
        <div v-if="testing.result" data-testid="suite-result"><h4>{{ testing.result.result.collectionName }} · {{ stateLabel(testing.result.result.suite?.verdict) }}</h4><p>{{ t('testing.entryCounts', testing.result.result.suite ?? {}) }}</p><p>{{ t('testing.caseCounts', testing.result.result) }}</p><div class="table-scroll"><table data-testid="suite-result-table"><thead><tr><th>{{ t('caseEvidence.entry') }}</th><th>{{ t('testingUi.outerRow') }}</th><th>{{ t('testingUi.state') }}</th><th>{{ t('testingUi.reason') }}</th></tr></thead><tbody><tr v-for="(entry,index) in testing.result.result.suite?.entries" :key="index"><th :title="entry.entryId">{{ resultEntryName(entry) }}</th><td>{{ entry.suiteRow === undefined ? '—' : entry.suiteRow + 1 }}</td><td>{{ stateLabel(entry.status) }}</td><td><p v-if="entry.error" class="error">{{ entry.error }}</p><p v-if="entry.skipReason">{{ stateLabel(entry.skipReason) }}</p><span v-if="!entry.error && !entry.skipReason">—</span></td></tr></tbody></table></div><p v-for="warning in testing.result.result.warnings" :key="warning">{{ warning }}</p></div>
        <CaseEvidencePanel v-for="(attachment, i) in testing.result?.result.containerEvidence" :key="'container-' + i" :evidence="attachment" />
        <template v-for="entry in testing.result?.result.suite?.entries" :key="JSON.stringify([entry.entryId,entry.suiteRow])"><CaseEvidencePanel v-if="entry.status === 'failed' || entry.status === 'aborted'" :evidence="entryEvidence(entry)" :disabled="testing.running || testing.transitioning || testing.dirty" :inspect="testing.inspectEvidence" :rerun="testing.rerunEvidence" @locate="emit('locate-evidence', $event)" /></template>
        </div>
      </div>
    </template>
  </section>
</template>
<style scoped>

.toolbar{display:flex;align-items:center;gap:10px;flex:none;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--border)}.toolbar strong{flex:1;font-size:17px;min-width:90px}.dirty-badge{color:var(--text-muted);background:var(--subtle);border:1px solid var(--border);border-radius:20px;padding:3px 9px;font-size:12px}
.editor-scroll{flex:1;min-height:100px;overflow:auto;display:flex;flex-direction:column;gap:14px;padding:2px}.form-card{flex:none;min-width:0;padding:16px;background:var(--bg);border:1px solid var(--border);border-radius:10px;box-shadow:var(--panel-shadow)}h3{font-size:14px;margin:0 0 14px;color:var(--text)}.form-card>label{margin:10px 0}label{display:flex;gap:10px;align-items:center;font-size:13px;min-width:0}label input:not([type=checkbox]){flex:1;min-width:0}input,textarea,select{background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:var(--control-radius);padding:7px 9px;box-sizing:border-box;font:inherit;max-width:100%}textarea{width:100%;font-family:var(--font-mono);resize:vertical}select[multiple]{min-width:180px}input[type=checkbox]{accent-color:var(--accent);flex:none}button{color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:var(--control-radius);padding:7px 12px;min-height:32px;cursor:pointer;font:inherit;white-space:nowrap}button:hover:not(:disabled){border-color:var(--accent);background:var(--active-weak)}button.primary{color:var(--accent);background:var(--active-weak);border-color:var(--accent);font-weight:600}button:disabled,input:disabled,select:disabled,textarea:disabled{opacity:.55;cursor:default}summary{cursor:pointer;font-weight:600;padding:8px 0;overflow-wrap:anywhere}details[open]>summary{margin-bottom:10px}.hint{color:var(--text-muted);font-size:12px;line-height:1.6;margin:8px 0}.error{color:var(--fail);overflow-wrap:anywhere;margin:0}.empty-state{color:var(--text-muted);text-align:center;padding:40px 12px}.table-scroll{overflow:auto;max-width:100%;max-height:45vh;flex:none;border:1px solid var(--border);border-radius:var(--radius-md);margin:10px 0}table{border-collapse:separate;border-spacing:0;min-width:100%;font-size:12px}th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--border);vertical-align:top}thead th{position:sticky;top:0;background:var(--subtle);z-index:1;white-space:nowrap;color:var(--text-muted);font-weight:600}tbody tr:last-child>*{border-bottom:0}tbody tr:hover{background:var(--hover)}tbody th{font-weight:500}td{overflow-wrap:anywhere}p{line-height:1.6}
.suite-panel{height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;gap:12px;padding:16px;box-sizing:border-box;background:var(--panel);color:var(--text)}.evidence-setting{flex:none;flex-wrap:wrap}.run-toolbar{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--border)}.run-toolbar>label{margin-right:auto}.result-scroll{flex:none;min-height:100px;max-height:46vh;overflow:auto;font-size:var(--font-size-sm);border:0;border-radius:var(--radius-md);background:var(--subtle);padding:10px 12px}.result-scroll>div{margin-bottom:14px}.result-scroll p{margin:6px 0}.result-scroll details{padding:6px 0;border-bottom:1px solid var(--border)}.choices{max-height:180px;overflow:auto;border:1px solid var(--border);border-radius:8px;margin:10px 0;padding:8px}.choices label{padding:6px;overflow-wrap:anywhere}.choices label:hover{background:var(--hover)}.selected-entries{margin:0;padding-left:24px}.selected-entries li{padding:5px 0}.selected-entries li>span{display:inline-block;max-width:calc(100% - 90px);vertical-align:middle;overflow-wrap:anywhere}.selected-entries button{padding:4px 9px;margin-left:6px}td dl{display:grid;grid-template-columns:max-content minmax(180px,1fr);gap:4px 10px;margin:0 0 12px}dt{color:var(--text-muted)}dd{margin:0;overflow-wrap:anywhere}tbody th{max-width:240px;overflow-wrap:anywhere}.result-scroll .table-scroll{max-height:320px}h4{font-size:14px;margin:8px 0;overflow-wrap:anywhere}@media(max-width:650px){.suite-panel{padding:10px}.form-card{padding:12px}.form-card>label:has(input:not([type=checkbox])),.form-card>label:has(select){align-items:stretch;flex-direction:column}.run-toolbar>label{width:100%}.result-scroll{padding:8px}}
[data-testid="suite-preview-table"] td:nth-child(2),[data-testid="suite-result-table"] td:nth-child(3){white-space:nowrap}
.filters{display:flex;align-items:center;gap:8px;grid-column:1/-1;margin:6px 0}.filters input{flex:1;min-width:0}.filters select{max-width:135px}.selected-entries th{white-space:nowrap}.order-controls{white-space:nowrap}
.excluded{grid-column:1/-1;max-height:220px;overflow:auto}
.excluded summary{cursor:pointer;color:var(--text-secondary)}
.excluded div{display:grid;grid-template-columns:3fr 2fr;gap:8px;border-top:1px solid var(--border);padding:6px;overflow-wrap:anywhere}
.excluded div span:last-child{color:var(--text-secondary)}
</style>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.suite-panel { height:auto; overflow:visible; background:var(--bg); }
.editor-scroll { flex:none; min-height:0; overflow:visible; }
.asset-detail .form-card > label { grid-template-columns: minmax(68px,auto) minmax(0,1fr); }
.asset-detail .form-card > label:has(input[type=checkbox]) { display:flex; flex-direction:row-reverse; justify-content:flex-end; margin:16px 0 3px; }
.asset-detail .section-heading { margin:17px 0 7px; }
.selected-entries { width:100%; }
.selected-entries tbody th { width:44px; color:var(--text-muted); font-variant-numeric:tabular-nums; }
.order-controls { width:62px; white-space:nowrap; }
.order-controls button { padding:2px 4px; min-height:20px; font-size:12px; color:var(--text-muted); background:transparent; border-color:transparent; box-shadow:none; }
.order-controls button:hover:not(:disabled) { background:var(--hover); border-color:var(--border); color:var(--text); }
.result-scroll { flex:none; }
/* 运行区：标题行 + 浅底内容，避免卡片内再套卡片 */
.result-region { margin-top:2px; padding-top:12px; border-top:1px solid var(--divider); }
.sub-label { margin:0 0 6px; font-size:var(--font-size-sm); font-weight:600; color:var(--text); }
/* 头部动作层级：运行（唯一主按钮）· 取消 · 保存 · 更多 */
.run-suite { display:inline-flex; align-items:center; gap:5px; }
.cancel-run { display:inline-flex; align-items:center; gap:4px; color:var(--warn); border-color:var(--warn-border); background:var(--warn-weak); }
.cancel-run:hover:not(:disabled) { background:var(--warn-weak); border-color:var(--warn); color:var(--warn); }
.save-asset.dirty { color:var(--accent); border-color:var(--accent-border); }
.save-asset.dirty:hover:not(:disabled) { background:var(--accent-weak); border-color:var(--accent); color:var(--accent); }
.ghost-action {
  display:inline-flex; align-items:center; gap:4px; height:24px; min-height:24px; padding:0 9px;
  font-size:var(--font-size-sm); color:var(--text-muted);
  border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg); box-shadow:none;
  transition:background var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.ghost-action:hover:not(:disabled) { background:var(--hover); border-color:var(--border-strong); color:var(--text); }
.empty-action { display:inline-flex; align-items:center; gap:4px; margin-top:14px; }
.spin { animation:suite-spin 1s linear infinite; }
@keyframes suite-spin { to { transform:rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation:none; } }
/* 用例选择列表：紧凑可扫读 */
.choices { max-height:200px; overflow:auto; border:1px solid var(--border); border-radius:var(--radius-md); margin:10px 0; padding:4px; background:var(--subtle); }
.choices label { display:flex; align-items:center; gap:6px; padding:4px 6px; border-radius:var(--radius-xs); font-size:var(--font-size-sm); overflow-wrap:anywhere; }
.choices label:hover { background:var(--hover); }
</style>
