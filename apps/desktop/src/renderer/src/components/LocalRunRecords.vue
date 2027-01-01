<script setup lang="ts">
import { useReportGuard } from "../ai/reportGuard.js";
import RunRevisionLink from "./RunRevisionLink.vue";
import ModuleStopSummary from "./ModuleStopSummary.vue";
import { observationLocator, observationReady } from "../ai/observationLocator.js";
import { archiveReadFailure, archiveReadFailureCode } from "../execution/archiveReadFailure.js";
import { useLaunchMessages } from "../execution/launchMessages.js";
import RecordFilters from "./RecordFilters.vue";
import { matchesRecord, clearRecordFilters, timestamp } from "../execution/recordFilters.js";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { FileSearchOutlined, HistoryOutlined } from "@ant-design/icons-vue";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import type { EvidenceIdentity, RunResult, StressComparison } from "@apitern/core";
import { reportingUnits, reportEntryEvidence } from "@apitern/core/report/units";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { RunSummary, StressReportDTO, CaseRunRecord } from "../../../shared/types.js";
import type { CollaborationLocalSource } from "../../../shared/online/collaboration.js";
import type { useRunStore } from "../stores/run.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import type { AiStore } from "../stores/ai.js";
import { focusReportTarget, reportCaseIndex } from "../ai/evidenceNavigation.js";
import { useReportReading } from "../stores/reportReading.js";
import WfResultDrawer from "./WfResultDrawer.vue";
import { workflowReason } from "../wf/workflowReport.js";
import { shortRecordId, workflowFailure } from "../execution/recordFacts.js";
import { recordTime, useRecordMessages } from "../execution/recordMessages.js";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";
import RunSummaryView from "./RunSummaryView.vue";
import StressReportView from "./StressReportView.vue";
import StressComparisonSources from "./StressComparisonSources.vue";
import ReportPluginExport from "./ReportPluginExport.vue";

const props = defineProps<{ run: ReturnType<typeof useRunStore>; workspace: ReturnType<typeof useWorkspaceStore>;
  project: ProjectLocator; file?: string | null; ai?: AiStore; reportError: (e: unknown) => void }>();
const emit = defineEmits<{ "open-debug-record":[id:string]; opened: []; launch: []; collaboration: [source: CollaborationLocalSource]; "locate-evidence": [identity: EvidenceIdentity] }>();
const { t, te, locale } = useI18n();
const msg = useRecordMessages();
const duration = (value: number) => value.toLocaleString(locale.value, { maximumFractionDigits: 2 });
const source = computed(() => ({ kind: "local" as const, project: props.project }));
const context = computed(() => JSON.stringify([props.workspace.root, props.project.workspaceId, props.project.groupId, props.project.projectId]));
const position = useWorkbenchPosition(() => context.value);
const rerunArchive = ref("");
const ownRerun = computed(() => {
  const owner = props.run.owner;
  return props.run.evidenceRunning && owner && owner.root === props.workspace.root &&
    owner.project.workspaceId === props.project.workspaceId && owner.project.groupId === props.project.groupId &&
    owner.project.projectId === props.project.projectId;
});
watch(context, () => { rerunArchive.value = ""; });
const rows = shallowRef<RunSummary[]>([]), selected = shallowRef<RunSummary | null>(null);
const report = shallowRef<RunResult | StressReportDTO | null>(null);
const runReport = computed(() => report.value?.kind === "stress" ? null : report.value);
const stress = computed(() => report.value?.kind === "stress" ? report.value.report : null);
const selectedFile = ref(""), baseline = ref(""), comparison = shallowRef<StressComparison | null>(null);
const rerunTarget = shallowRef<{identity:EvidenceIdentity;previewDigest?:string} | null>(null), issue = ref(""), loading = ref(false);
const legacyOpen = ref(false), list = ref<HTMLElement>(), showReport = ref(false);
const root = ref<HTMLElement>();
const workflowView=ref<InstanceType<typeof WfResultDrawer>>();
/** 列表筛选：即时过滤，不改 store 数据。 */
const savedCases = shallowRef<CaseRunRecord[]>([]);
const archiveIssue = ref(""), caseIssue = ref(false);
const archiveMessage = computed(() => archiveReadFailure(archiveIssue.value, locale.value) ?? msg("readFailed"));
const inspectingPending = ref(false);
type CaseRow = {kind:"case"; file:string; startedAt:string; task:CaseRunRecord};
type Item = RunSummary | CaseRow;
function chooseRecord(row:Item) {
  if(row.kind!=="case") return open(row);
  requestedFile = "";
  if(row.task.historyId) emit("open-debug-record",row.task.historyId);
}
const {container,rememberFocus} = useReportReading(position,computed(() =>
  selected.value && report.value ? JSON.stringify([selectedFile.value,selected.value.archiveDigest]) : ""),showReport);
let listGeneration = 0, detailGeneration = 0;
// Keep an accepted navigation only until the latest inventory can resolve it.
// A finishing task may supersede that inventory, but never a user's new choice.
let requestedFile = "";
watch(() => {
  const p = position.value;
  return [p.recordQuery, p.recordKind, p.recordFilter, p.recordLocation, p.recordFrom, p.recordTo];
}, () => { requestedFile = ""; }, { flush: "sync" });
onBeforeUnmount(() => { listGeneration++; detailGeneration++; });
const knownScopes = computed(() => props.workspace.tree?.children.flatMap(group => group.children ?? []).filter(node => node.kind === "project").map(node => node.locator) ?? []);
function ownership(row: RunSummary) {
  const scope = row.archiveProject;
  if (scope) return scope.workspaceId === props.project.workspaceId && scope.groupId === props.project.groupId && scope.projectId === props.project.projectId ? "current" : "other";
  if (!row.projectId || knownScopes.value.filter(item => item.projectId === row.projectId).length !== 1) return "legacy";
  return row.projectId === props.project.projectId ? "current" : "other";
}
const current = computed(() => rows.value.filter(row => ownership(row) === "current"));
const legacy = computed(() => rows.value.filter(row => ownership(row) === "legacy"));
const items = computed<Item[]>(()=>{
  const indexed=new Set(savedCases.value.map(row=>row.runId).filter(Boolean));
  const cases = [...position.value.sessionCases.filter(row=>!row.runId || !indexed.has(row.runId)),...savedCases.value].map((task): CaseRow => ({
    kind:"case",task,startedAt:task.createdAt,file:"case:"+(task.historyId || task.runId || task.createdAt)
  }));
  return [...current.value,...cases].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt));
});
const facet = (row:Item) => ({kind:kind(row),location:t("onlineExecution.local"), state:"",verdict:verdict(row),time:row.startedAt});
// Reserve either prefix even for malformed digests. A title must never stand in for a verified upload.
const uploadLookup = computed(() => {
  const query = position.value.recordQuery.trim();
  const prefix = /^(?:apitern|apicc)-run:/i.exec(query);
  return prefix ? { query, digest: query.slice(prefix[0].length).toLowerCase() } : undefined;
});
const visible = computed(() => items.value.filter(row=>{
  const lookup = uploadLookup.value;
  if (lookup) {
    return row.kind !== "case" && row.kind !== "stress" && !!row.archiveProject && !!row.archiveDigest
      && !!row.claimDigest && /^[a-f0-9]{64}$/.test(row.claimDigest)
      && lookup.digest === row.claimDigest
      && matchesRecord(position.value, facet(row), [lookup.query]);
  }
  return matchesRecord(position.value,facet(row),[title(row),row.file,row.kind === "stress" ? row.targetLabel : undefined]);
}));
const trusted = computed(() => !!selected.value?.archiveProject && ownership(selected.value) === "current");
const runHash = computed(() => {
  if (!trusted.value) return;
  const run = runReport.value;
  return run?.definitionRevision ?? run?.executionIdentity?.definitionRevision ?? run?.suite?.definitionRevision
    ?? run?.workflowDetail?.definitionRevision ?? (stress.value && "definitionRevision" in stress.value ? stress.value.definitionRevision : undefined);
});
const runIdentity = computed<EvidenceIdentity | undefined>(() => {
  const run = runReport.value;
  if (!trusted.value || !run || !runHash.value || (run.projectId && run.projectId !== props.project.projectId)) return;
  const identity = run.executionIdentity;
  const scope = {projectId:props.project.projectId, definitionRevision:runHash.value};
  if (identity?.projectId === scope.projectId && (identity.locator || identity.workflowId)) return identity;
  if (run.workflowDetail?.workflowId) return {...scope, workflowId:run.workflowDetail.workflowId};
  const single = run.cases.length === 1 ? run.cases[0] : undefined;
  const locator = single?.locator ?? single?.evidence?.identity?.locator;
  if (locator) return {...scope, locator, rowIndex:single?.evidence?.identity?.rowIndex ?? single?.row,
    suiteRow:single?.suiteRow ?? single?.evidence?.identity?.suiteRow, datasetId:single?.evidence?.identity?.datasetId};
});
const workflowResult = computed(() => {
  const run = runReport.value;
  return run?.workflowDetail ? { ...run.workflowDetail, trace:run.trace, report:run } : null;
});
function label(code?: string) {
  if (code === "aborted" || code === "cancelled") return t("wf.report.stopped");
  if (!code) return msg("notRecorded");
  for (const ns of ["executionLabels","onlineExecution.states","stress.workbench.verdict","stressFinal.codes"]) if (te(ns + "." + code)) return t(ns + "." + code);
  return code;
}
const launchLabel = useLaunchMessages();
const pending = computed(() => position.value.pendingLocalLaunch);
watch(() => pending.value?.token, () => { inspectingPending.value = false; }, { flush: "sync" });
// A failed inventory cannot confirm an upload fingerprint. Keep a previously
// opened detail intact without offering an unverified row or a stale count.
const displayed = computed(() => uploadLookup.value && archiveIssue.value ? [] : visible.value);
const listOnly = computed(() => !selected.value && !pending.value &&
  !displayed.value.some(row => row.kind !== "case" || !!row.task.historyId));
const showEmpty = computed(() => !loading.value && !issue.value && !archiveIssue.value && !caseIssue.value && !selected.value &&
  !pending.value && !ownRerun.value && !visible.value.length);
function selectObservation(index:number) {
  const row = runReport.value?.cases[index], file = selected.value?.file, key = context.value;
  const proof = row && observationLocator(row);
  if (!file || !trusted.value || !proof || selected.value?.kind !== "collection" || !row?.evidence ||
    props.workspace.readOnly || !observationReady(row)) return;
  props.ai?.selectAssertionObservation({
    target: { ...props.project, ...proof, folderIds: [...proof.folderIds] },
    basis: { kind: "observation", report: { kind: "run", file }, caseIndex: index },
    isCurrent: () => context.value === key,
  });
  emit("locate-evidence",{...row.evidence.identity,locator:proof});
}
const kind = (row: Item) => row.kind === "case" ? t("runImprovements.single") : t(row.kind === "collection" ? "run.kindCollection" : row.kind === "stress" ? "run.kindStress" : "onlineExecution.states." + row.kind);
function title(row: Item) {
  if (row.kind !== "case") return row.kind === "stress" ? row.planName || row.targetLabel || kind(row) : row.collectionName;
  const name = [row.task.apiName, row.task.caseName].filter(Boolean).join(" / ") || kind(row);
  const scope = row.task.rowIndex === undefined ? t("quality.allCaseRows") : t("quality.oneRow", { n: row.task.rowIndex + 1 });
  return [name, scope].join(" · ");
}
function caseVerdict(row:RunResult["cases"][number]) {
  return row.skipped ? "skipped" : row.passed ? "passed" : runReport.value?.moduleStopped && row.failureKind === "aborted" ? "aborted" : "failed";
}
const verdictCode = (row: Item) => row.kind === "case" ? row.task.result : row.kind === "stress" ? row.verdict : row.logicalVerdict ?? ((row.reportingUnits?.failed ?? row.failed) ? "failed" : "passed");
const verdict = (row: Item) => label(verdictCode(row));
const facts = computed(() => {
  const r = runReport.value, s = stress.value;
  const id = r?.suite?.environmentId ?? r?.executionIdentity?.environmentId ?? (s && 'formatVersion' in s && s.formatVersion === 2 ? s.environmentId : undefined);
  const hasBaseEvidence = s && 'formatVersion' in s && s.formatVersion === 2 && s.environmentId === null || !!(r?.executionIdentity || r?.suite);
  const project = props.workspace.tree?.children.flatMap(group => group.children ?? []).find(node => node.kind === "project"
    && node.locator.workspaceId === props.project.workspaceId && node.locator.groupId === props.project.groupId && node.locator.projectId === props.project.projectId);
  const currentName = id && project?.kind === "project" && trusted.value && project.envs?.find(env => env.id === id)?.name;
  const failedNode = r?.workflow?.entries.find(v => v.error);
  const started = r?.startedAt ? Date.parse(r.startedAt) : NaN;
  const finished = r?.finishedAt ? Date.parse(r.finishedAt) : NaN;
  const elapsed = s && "durationMs" in s && typeof s.durationMs === "number" && Number.isFinite(s.durationMs) ? duration(s.durationMs)+" ms" : Number.isFinite(started) && Number.isFinite(finished) && finished >= started ? `${finished - started} ms` : msg("notRecorded");
  return { environment: workflowResult.value?.environmentName === "" ? t("wf.envNone") : r?.envName || (currentName ? t("runRecords.currentName",{name:currentName}) : id ? t("runRecords.environmentId",{id:shortRecordId(id)}) : hasBaseEvidence ? t("run.envNone") : msg("notRecorded")),
    id, rawReason: failedNode?.error,
    reason: r?.moduleStopped ? undefined : workflowResult.value ? workflowReason(workflowResult.value,t) : r?.workflow?.verdict === "passed" ? "" : r?.cases.flatMap(v => v.assertions ?? []).find(a => !a.pass)?.message ?? workflowFailure(failedNode, t)
      ?? r?.cases.find(v => v.error)?.error ?? r?.suite?.entries?.find(v => v.error)?.error,
    elapsed };
});
function closeDetail() { requestedFile = ""; inspectingPending.value = false; detailGeneration++; selected.value = null; report.value = null; issue.value = ""; rerunTarget.value = null; }
async function open(row: RunSummary) {
  requestedFile = "";
  inspectingPending.value = false;
  const token = ++detailGeneration;
  position.value.localRecord = { file: row.file, digest: row.archiveDigest, legacy: ownership(row) === "legacy" };
  selected.value = row; selectedFile.value = row.file; report.value = null; issue.value = ""; rerunTarget.value = null;
  try {
    const proof = row.archiveProject ? { scope: { ...props.project }, digest: row.archiveDigest } : undefined;
    const value = proof ? await props.run.readArchive(row.file, proof) : await props.run.readArchive(row.file);
    if (token !== detailGeneration) return;
    if (!value) throw new Error(proof ? msg("unavailable") : t("run.fileMissing"));
    const owner = value.kind === "stress" ? value.report.projectId : value.projectId ?? value.suite?.projectId;
    if (ownership(row) === "other" || (row.projectId && owner !== row.projectId)) throw new Error(msg("unavailable"));
    report.value = value;
  } catch (e) { if (token === detailGeneration) issue.value = e instanceof Error ? e.message : String(e); }
}
async function refresh(file?: string | null, background = false) {
  if (file) {
    clearRecordFilters(position.value);
    requestedFile = file;
  }
  const token = ++listGeneration, detail = detailGeneration, navigation = requestedFile;
  loading.value = true;
  caseIssue.value = false;
  if (!selected.value) issue.value = "";
  try {
    const [values, cases] = await Promise.all([props.run.readArchiveList(),
      props.run.readCaseRuns?.(props.workspace.root!,props.project).catch(() => {
        if (token === listGeneration) caseIssue.value = true;
        return [];
      }) ?? []]);
    if(token===listGeneration) savedCases.value=cases;
    if (token !== listGeneration) return;
    archiveIssue.value = "";
    // Keep the keyboard return marker only for the same verified archive.
    if (!selected.value && selectedFile.value) {
      const focused = rows.value.find(row => row.file === selectedFile.value);
      if (!focused?.archiveDigest || !values.some(row => row.file === focused.file &&
        row.archiveDigest === focused.archiveDigest && ownership(row) === ownership(focused))) selectedFile.value = "";
    }
    rows.value = values;
    // Validate against the unfiltered inventory before the visible-list watcher
    // can mistake a missing or replaced archive for an intentional filter change.
    const requested = detail === detailGeneration ? requestedFile : "";
    requestedFile = "";
    const restore = position.value.localRecord;
    if (requested || restore) {
      const row = requested && requested !== restore?.file ? current.value.find(item => item.file === requested)
        : (restore?.digest && (restore.legacy ? legacy.value : current.value).find(item => item.file === restore.file && item.archiveDigest === restore.digest));
      if (!row) {
        position.value.localRecord = null;
        selectedFile.value = "";
        closeDetail();
        issue.value = msg("unavailable");
      } else if (detail === detailGeneration && (!background || requested || !selected.value)) await open(row);
    } else if (selected.value && !values.some(item => item.file === selected.value!.file && ownership(item) === ownership(selected.value!))) closeDetail();
    await nextTick();
    if (token === listGeneration && list.value) list.value.scrollTop = position.value.recordScrollTop;
  } catch (e) {
    // A superseded one-shot lookup no longer owns the list. An ordinary list
    // retry still does, even when the user has since opened another detail.
    if (token === listGeneration && (!navigation || (requestedFile === navigation && detail === detailGeneration)))
      archiveIssue.value = archiveReadFailureCode(e) ?? (e instanceof Error ? e.message : String(e));
  }
  finally { if (token === listGeneration) { requestedFile = ""; loading.value = false; } }
}
watch([context, () => props.file], ([key, file], previous) => {
  if (previous?.[0] !== key) { closeDetail(); archiveIssue.value = ""; selectedFile.value = ""; rows.value = []; savedCases.value=[]; legacyOpen.value = false; baseline.value = ""; }
  // Consume the one-shot navigation before any lookup can fail or be superseded.
  // Only the digest-bound selection may be restored on a later mount.
  if (file && file !== previous?.[1]) {
    emit("opened");
    void refresh(file);
  } else if (previous?.[0] !== key) void refresh();
}, { immediate: true });
watch(()=>position.value.pendingLocalLaunch, (pending,old)=>{if (old && !pending) void refresh(undefined, true);});
watch(visible,list=>{if(selected.value && ownership(selected.value)==="current" && !list.some(r=>r.file===selected.value?.file)) { closeDetail();selectedFile.value="";position.value.localRecord=null; }});
watch(() => position.value.recordRestore, () => {
  requestedFile = "";
  if (!position.value.localRecord) { closeDetail(); selectedFile.value = ""; }
  else void refresh();
});
watch([baseline, stress, context], async (_, __, cleanup) => {
  comparison.value = null; let live = true; cleanup(() => { live = false; });
  if (!baseline.value || !stress.value || !selected.value || baseline.value === selected.value.file || !trusted.value) return;
  try { const result = await props.run.compareArchivedStress({ ...props.project }, baseline.value, selected.value.file); if (live) comparison.value = result; }
  catch (e) { if (live) props.reportError(e); }
});
const metric = (key: string, value: number | null) => value === null ? t("stress.workbench.notComputable") : key === "errorRate" ? (value*100).toFixed(2)+"%" : key.endsWith("Ms") ? value.toFixed(2)+" ms" : key === "rps" ? value.toFixed(2)+" "+t("stressPresentation.rpsUnit") : String(value);
const inspect = (identity: EvidenceIdentity) => props.run.inspectEvidence(identity, { root: props.workspace.root, project: { ...props.project } });
const askRerun = async (identity: EvidenceIdentity,previewDigest?:string) => {
  rerunTarget.value = {identity,previewDigest};
  // CaseEvidencePanel already confirmed the row, dependencies and any revision change.
  if (identity.suiteRunId || identity.entryId) await rerun();
};
async function rerun() {
  if (!rerunTarget.value || !trusted.value || props.workspace.readOnly) return;
  const {identity,previewDigest}=rerunTarget.value;
  rerunTarget.value = null; const token = detailGeneration, owner = context.value;
  rerunArchive.value = "";
  try {
    const result = await props.run.rerunEvidence(identity, { root: props.workspace.root, project: { ...props.project } }, previewDigest);
    if (token !== detailGeneration) return;
    await refresh();
    if (owner !== context.value) return;
    if (result?.archiveFile && current.value.some(row => row.file === result.archiveFile && row.archiveDigest)) rerunArchive.value = result.archiveFile;
    else if (result) issue.value = t("caseEvidence.rerunNotSaved");
  }
  catch (e) {
    if(token!==detailGeneration)return;
    if(String(e).includes("evidence-preview-changed")){
      if(selected.value)await refresh(selected.value.file);
      if(owner===context.value)issue.value=t("caseEvidence.previewChanged");
    }else props.reportError(e);
  }
}
const guardReport = useReportGuard([context, runReport, showReport, trusted]);
function analyze() {
  const displayed = runReport.value, row = selected.value, key = context.value;
  if (!trusted.value || !displayed || !row || !props.ai) return;
  void props.ai.prepareReportAnalysis({ source: source.value, report: { kind: "run", file: row.file, archiveDigest: row.archiveDigest,
      workflowId: displayed.workflowId, invocationId: displayed.executionIdentity?.invocationId }, displayed,
    isCurrent: guardReport(() => showReport.value && trusted.value && context.value === key && runReport.value === displayed),
    canLocateEvidence: (e, allowed) => workflowResult.value
      ? !!workflowView.value?.evidenceStep(e,allowed)
      : reportCaseIndex(e, allowed, displayed.cases)!==undefined,
    locateEvidence: (e, allowed) => {
      if(workflowResult.value){
        if(props.ai && workflowView.value?.revealEvidence(e,allowed))props.ai.drawerOpen=false;
        return;
      }
      const index=reportCaseIndex(e,allowed,displayed.cases);
      if(index===undefined || !props.ai)return;
      props.ai.drawerOpen=false;
      locateCase(index);
    } });
}
async function exportStress() {
  if (!selected.value || !trusted.value) return;
  const include = baseline.value && baseline.value !== selected.value.file && !comparison.value?.sameRun;
  try { await props.run.exportArchivedStress({ ...props.project }, selected.value.file, include ? baseline.value : undefined); }
  catch (e) { props.reportError(e); }
}
/** 摘要里的失败项定位到用例明细：展开对应条目并滚动到可见位置。 */
function caseDetailId(index: number) { return 'run-record-case-' + index; }
function locateCase(index: number) {
  showReport.value = true;
  void nextTick(() => {
    const target = root.value?.querySelector<HTMLDetailsElement>('#' + caseDetailId(index));
    if (!target) return;
    target.open = true;
    focusReportTarget(target.querySelector<HTMLElement>("summary")??target);
  });
}
function inspectPending() {
  if (!pending.value) return;
  selectedFile.value = "";
  position.value.localRecord = null;
  closeDetail();
  inspectingPending.value = true;
}
function returnList() {
  position.value.localRecord = null;
  closeDetail();
  nextTick(()=>list.value?.querySelector<HTMLElement>('[aria-current="true"] .record-link')?.focus({preventScroll:true}));
}
const rawTrace = computed(() => runReport.value?.trace ? JSON.stringify(runReport.value.trace, null, 2) : '');
</script>
<template>
  <section ref="root" class="records-layout" :class="{ inspecting: !!selected || inspectingPending, 'list-only': listOnly }" data-testid="local-run-records">
    <aside ref="list" class="record-list" @scroll="position.recordScrollTop = ($event.currentTarget as HTMLElement).scrollTop">
      <header class="record-heading"><h2>{{ t("runImprovements.records") }}</h2><div class="record-tools">
        <button :aria-label="msg('refresh')" :title="msg('refresh')" @click="refresh()" :disabled="loading">{{ msg("refresh") }}</button>
      </div></header>
      <div v-if="ownRerun" class="record-actions" role="status">{{ t('caseEvidence.rerunning') }}
        <span v-if="run.evidenceCancelUnconfirmed" role="alert">{{ t("caseEvidence.cancelUnconfirmed") }}</span>
        <button data-testid="record-rerun-stop" @click="run.cancelEvidence(workspace.root, project)">{{ t('testing.cancel') }}</button>
      </div>
      <button v-else-if="rerunArchive" data-testid="record-rerun-open" @click="refresh(rerunArchive)">{{ t('caseEvidence.openRerun') }}</button>
      <RecordFilters :position="position" :items="items.map(facet)" />
      <p v-if="archiveIssue" role="alert" class="record-issue">{{ archiveMessage }}</p>
      <p v-if="issue && !selected" role="alert" class="record-issue">{{ issue }}</p>
      <p v-else-if="caseIssue" role="alert" class="record-issue">{{ msg("caseReadFailed") }}</p>
      <p v-if="uploadLookup && !loading && !archiveIssue" role="status">{{ t('collaboration.uploadOrigin.matches',{count:visible.length}) }}</p>
      <p v-if="loading" class="record-loading" role="status">{{ t('runReports.loading') }}</p>
      <div v-if="showEmpty && !items.length" class="record-empty">
        <HistoryOutlined class="empty-icon" aria-hidden="true" />
        <p>{{ msg("noRecords") }}</p>
        <button class="record-primary" @click="emit('launch')">{{ msg("launch") }}</button>
      </div>
      <div v-else-if="showEmpty" class="record-empty"><FileSearchOutlined class="empty-icon" aria-hidden="true" /><p>{{ t('testPresentation.noMatches') }}</p></div>
      <table v-if="displayed.length || pending" class="record-table"><thead><tr><th>{{ t('onlineExecution.task') }}</th><th>{{ t('reportPresentation.kind') }}</th><th>{{ t('runRecords.time') }} · UTC</th><th>{{ t('runRecords.conclusion') }}</th></tr></thead>
        <tbody>
        <tr v-if="pending" class="record-row" data-testid="pending-record" :key="pending.token" @click="inspectPending" :aria-current="!selected">
          <th scope="row"><button class="record-link" @click.stop="inspectPending">{{ pending.name }}</button></th>
          <td><span class="record-kind">{{ launchLabel(pending.kind) }}</span></td>
          <td class="record-time" :title="recordTime(pending.started,locale)">
            <template v-if="Number.isFinite(new Date(pending.started).getTime())">{{ recordTime(pending.started,locale,true) }}<span class="record-time-zone" aria-hidden="true">&nbsp;UTC</span></template>
            <template v-else>{{ msg("notRecorded") }}</template>
          </td>
          <td>{{ t(pending.stopping ? 'runImprovements.stopping' : 'runImprovements.active') }}</td>
        </tr>
        <tr v-for="row in displayed" :key="row.file" class="record-row" :data-file="row.file" :aria-current="selectedFile === row.file" @click="chooseRecord(row)">
          <th scope="row"><span v-if="row.kind==='case' && !row.task.historyId">{{ title(row) }} · {{ t(row.task.historyUncertain ? 'runImprovements.uncertain' : 'runImprovements.session') }}
            <small v-if="row.task.counts">{{ t('runImprovements.counts',row.task.counts) }}</small></span>
            <button v-else class="record-link" :data-testid="row.kind==='case' ? 'case-run-record' : undefined" :title="title(row)" @click.stop="chooseRecord(row)">{{ title(row) }}</button></th>
          <td><span class="record-kind">{{ kind(row) }}</span></td>
          <td class="record-time" :title="recordTime(row.startedAt,locale)">
            <template v-if="Number.isFinite(Date.parse(row.startedAt))">{{ recordTime(row.startedAt,locale,true) }}<span class="record-time-zone" aria-hidden="true">&nbsp;UTC</span></template>
            <template v-else>{{ msg("notRecorded") }}</template>
          </td>
          <td><span class="verdict" :data-verdict="verdictCode(row)">{{ verdict(row) }}</span></td>
        </tr></tbody></table>
      <details v-if="legacy.length" :open="legacyOpen" @toggle="legacyOpen = ($event.target as HTMLDetailsElement).open">
        <summary>{{ msg("legacy") }} ({{ legacy.length }})</summary>
        <button v-for="row in legacy" :key="row.file" class="record-row legacy-row" :data-file="row.file" :aria-current="selectedFile === row.file" @click="open(row)"><strong>{{ title(row) }}</strong><small>{{ row.file }}</small><small>{{ recordTime(row.startedAt,locale) }}</small></button>
      </details>
    </aside>
    <article v-show="!listOnly" ref="container" class="record-detail" @click.capture="rememberFocus">
      <p v-if="issue && selected" role="alert" class="record-issue">{{ issue }}</p>
      <template v-if="!selected && pending">
        <header class="record-heading"><h2>{{ pending.name }}</h2>
          <button v-if="inspectingPending" class="record-back" @click="returnList">{{ msg("back") }}</button></header>
        <dl class="record-facts">
          <div><dt>{{ launchLabel("environment") }}</dt><dd>{{ pending.environment ?? t("editor.noEnv") }}</dd></div>
          <div><dt>{{ msg("position") }}</dt><dd>{{ t("onlineExecution.local") }}</dd></div>
          <div><dt>{{ t("onlineExecution.state") }}</dt><dd>{{ t(pending.stopping ? "runImprovements.stopping" : "runImprovements.active") }}</dd></div>
        </dl>
      </template>
      <div v-else-if="!selected && !listOnly" class="record-empty">
        <FileSearchOutlined class="empty-icon" aria-hidden="true" /><p>{{ msg("pick") }}</p></div>
      <template v-if="selected">
        <header class="record-heading"><h2>{{ title(selected) }}</h2><span class="verdict" :data-verdict="verdictCode(selected)">{{ verdict(selected) }}</span>
          <button class="record-back" @click="returnList">{{ msg("back") }}</button></header>
        <p v-if="ownership(selected) === 'legacy'" class="record-hint">{{ msg("legacyHint") }}</p><p v-if="facts.reason" class="record-failure" role="alert">{{ facts.reason }}</p>
        <RunRevisionLink :hash="runHash" :identity="runIdentity" @locate="emit('locate-evidence',$event)" />
        <ModuleStopSummary v-if="runReport?.moduleScope" :scope="runReport.moduleScope" />
        <dl class="record-facts"><div><dt>{{ t("runRecords.actualEnvironment") }}</dt><dd :title="facts.id ?? undefined">{{ facts.environment }}</dd></div>
          <div><dt>{{ msg("position") }}</dt><dd>{{ selected.archiveProject ? t("onlineExecution.local") : msg("notRecorded") }}</dd></div>
          <div><dt>{{ t("onlineExecution.state") }}</dt><dd>{{ label("ended") }}</dd></div>
          <div><dt>{{ t("onlineExecution.archive") }}</dt><dd>{{ report ? label("archived") : msg("notRecorded") }}</dd></div>
          <div v-if="runReport?.workflow && runReport.requestFacts"><dt>{{ t("onlineExecution.requestFact") }}</dt><dd>{{ t("wf.control.requestFacts",{started:runReport.requestFacts.requestStarted,completed:runReport.requestFacts.requestCompleted,http:runReport.requestFacts.httpExchanges}) }}</dd></div>
          <div><dt>{{ t("run.duration") }}</dt><dd class="record-elapsed">{{ facts.elapsed }}</dd></div>
        </dl>
        <p v-if="selected.kind === 'stress' && !selected.planId">{{ t("stressHistory.unbound") }}</p>
        <details><summary>{{ t('onlineExecution.raw') }}</summary><p class="record-path">{{ selected.file }}</p><p v-if="selected.kind === 'stress' && selected.runId">{{ t("stressHistory.run") }} · {{ selected.runId }}</p><p v-if="selected.kind === 'stress' && selected.planId">{{ selected.planId }} · {{ selected.planRevision }}</p><p v-if="facts.rawReason" class="record-raw-reason">{{ facts.rawReason }}</p><p>{{ t('onlineExecution.startedAt') }} · {{ recordTime(selected.startedAt,locale) }}</p></details>
        <header v-if="report" class="record-heading report-heading"><h3>{{ t(stress ? 'runImprovements.stressReport' : runReport?.suite ? 'runImprovements.suiteReport' : runReport?.workflow ? 'wf.report.timeline' : 'runRecords.caseResults') }}</h3>
          <button class="record-back" :aria-expanded="showReport" @click="showReport = !showReport">{{ t(showReport ? 'runImprovements.hideReport' : 'runRecords.openReport') }}</button></header>
        <div v-show="showReport">
        <div v-if="report && trusted" class="record-actions">
          <button data-testid="record-share" @click="emit('collaboration', {kind: stress ? 'stress' : 'run', file:selected.file, project:{...project}})">{{ t("collaboration.publishToProject") }}</button>
          <button v-if="ai && runReport" :disabled="ai.suggestLoading" @click="analyze">{{ t("ai.analyzeReport") }}</button>
          <template v-if="stress"><button @click="baseline=selected.file">{{ t("stressPresentation.pin") }}</button><button v-if="baseline" @click="baseline=''">{{ t("stressPresentation.clear") }}</button><button @click="exportStress">{{ t("stressPresentation.export") }}</button></template>
          <ReportPluginExport v-if="selected.archiveDigest && typeof run.archiveReporter==='function'"
            :input="{root:workspace.root,scope:project,file:selected.file,digest:selected.archiveDigest}" :dispatch="run.archiveReporter" />
        </div>
        <p v-if="stress && trusted && baseline && (baseline === selected.file || comparison?.sameRun)" data-testid="stress-baseline-pinned">{{ t("stressPair.pinned") }}</p>
        <StressReportView v-if="stress" :report="stress" :ai="trusted ? ai : undefined" :source="source" :report-ref="{kind:'stress',file:selected.file}" :baseline-ref="baseline && comparison?.directlyComparable ? {kind:'stress',file:baseline} : undefined" />
        <section v-if="stress && trusted && comparison && !comparison.sameRun" data-testid="record-comparison">
          <h4>{{ t("stress.workbench.comparison") }}</h4>
          <StressComparisonSources :sources="comparison.sources" />
          <p v-if="!comparison.sources">{{ t("stress.workbench.baseline") }} · {{ baseline }}</p>
          <p v-if="!comparison.directlyComparable">{{ t("stress.workbench.notComparable") }}</p>
          <p v-for="code in [...comparison.mismatches,...comparison.notices]" :key="code">{{ code==='environment-definition-not-compared' ? t('stressPresentation.environmentNotice') : te('stressPresentation.coreReasons.'+code) ? t('stressPresentation.coreReasons.'+code) : code }}</p>
          <div class="record-comparison-scroll"><table>
            <thead><tr><th>{{ t("stress.metricName") }}</th><th>{{ t("stress.workbench.baseline") }}</th><th>{{ t("stressPair.candidate") }}</th><th>{{ t("stressPair.absolute") }}</th><th>{{ t("stressPair.relative") }}</th></tr></thead>
            <tbody><tr v-for="(v,k) in comparison.metrics" :key="k" :data-metric="k">
              <th>{{ t("stressPresentation.metrics."+k) }}</th><td>{{ metric(k,v.base) }}</td><td>{{ metric(k,v.candidate) }}</td>
              <td>{{ k === "errorRate" && v.absolute !== null ? (v.absolute*100).toFixed(2)+" "+t("stressPair.points") : metric(k,v.absolute) }}</td>
              <td>{{ metric("errorRate",v.relative) }}</td>
            </tr></tbody>
          </table></div>
        </section>
        <template v-if="runReport">
          <WfResultDrawer ref="workflowView" :view-scope="position" v-if="workflowResult" :project-locator="trusted ? project : null" embedded :open="true" :result="workflowResult" :location="t('onlineExecution.local')"
            :inspect="trusted ? inspect : undefined" :rerun="trusted && !workspace.readOnly ? askRerun : undefined" :disabled="run.running"
            @locate="emit('locate-evidence',$event)" />
          <template v-else>
          <RunSummaryView embedded :result="runReport" @locate="locateCase" />
          <details v-if="runReport.trace" class="trace-section"><summary>{{ msg("trace") }} <span class="muted">{{ runReport.trace.events.length }}</span></summary>
            <div class="trace-scroll"><table class="trace-table">
              <thead><tr><th>{{ t('caseEvidence.node') }}</th><th>{{ t('reportPresentation.kind') }}</th><th>{{ t('runRecords.status') }}</th><th>{{ t('reportPresentation.reason') }}</th></tr></thead>
              <tbody><tr v-for="(event, i) in runReport.trace.events" :key="i" :class="{ 'trace-failed': event.state === 'failed' }">
                <td class="trace-node">{{ event.nodeId ?? '—' }}</td><td>{{ label(event.type) }}</td>
                <td><span class="verdict" :data-verdict="event.state">{{ label(event.state) }}</span></td>
                <td><span v-if="event.message" class="trace-message" :class="{ failed: event.state === 'failed' }">{{ event.message }}</span><span v-else>—</span></td>
              </tr></tbody>
            </table></div>
            <p v-if="runReport.trace.truncated" class="muted">{{ t('wf.control.truncated',{shown:runReport.trace.events.length,total:runReport.trace.totalEvents}) }}</p>
            <details class="trace-raw"><summary>{{ t('onlineExecution.raw') }}</summary><pre>{{ rawTrace }}</pre></details>
          </details>
          <CaseEvidencePanel v-for="(attachment, i) in runReport?.containerEvidence" :key="'container-' + i" :evidence="attachment" />
          <CaseEvidencePanel v-for="entry in reportingUnits(runReport).diagnostics" :key="JSON.stringify([entry.entryId,entry.suiteRow])" :evidence="reportEntryEvidence(runReport,entry)" :inspect="trusted ? inspect : undefined" :rerun="trusted && !workspace.readOnly ? askRerun : undefined" :disabled="run.running" @locate="emit('locate-evidence',$event)" />
          <details v-for="(row,index) in runReport.cases" :key="index" class="case-entry" :id="caseDetailId(index)">
            <summary><span class="case-name">{{ row.apiName }} / {{ row.caseName }}</span>
              <span class="verdict" :data-verdict="caseVerdict(row)">{{ label(caseVerdict(row)) }}</span>
              <span class="case-duration">{{ duration(row.durationMs) }} ms</span></summary>
            <p v-if="row.enterpriseProtocol">{{row.enterpriseProtocol.id}} · {{row.enterpriseProtocol.version}} · {{row.enterpriseProtocol.operation}}</p>
            <button v-if="ai && trusted && selected.kind === 'collection'" class="record-back" data-testid="ai-select-observation"
              :disabled="workspace.readOnly || !observationReady(row)" @click="selectObservation(index)">{{ t('ai.selectObservation') }}</button>
            <span v-if="ai && trusted && selected.kind==='collection' && !observationReady(row)">{{ t(observationLocator(row)?'ai.errors.evidence-unavailable':'ai.observationLocatorMissing') }}</span>
            <p v-if="caseVerdict(row) === 'aborted'">{{ t("runImprovements.caseStopped") }}</p>
            <p v-else-if="row.error || row.skipReason" class="case-error">{{ row.error ?? row.skipReason }}</p>
            <p v-for="(a,i) in row.assertions" :key="i" class="case-assert" :class="{ fail: !a.pass }">{{ a.message }}</p>
            <CaseEvidencePanel :evidence="row.evidence" :inspect="trusted ? inspect : undefined" :rerun="trusted && !workspace.readOnly ? askRerun : undefined" :disabled="run.running" @locate="emit('locate-evidence',$event)" />
          </details>
          </template>
          <div v-if="rerunTarget" class="record-actions"><span>{{ msg("confirmRerun") }}</span><button @click="rerun">{{ msg("rerun") }}</button><button @click="rerunTarget=null">{{ msg("cancel") }}</button></div>
        </template>
        </div>
      </template>
    </article>
  </section>
</template>
<style scoped src="../styles/run-records.css"></style>
<style scoped>
.record-comparison-scroll { overflow-x: auto; }
.record-comparison-scroll table { width: 100%; font-variant-numeric: tabular-nums; }
.record-comparison-scroll :is(th,td) { padding: 5px; text-align: right; white-space: nowrap; }
.record-comparison-scroll th:first-child { text-align: left; }
</style>
