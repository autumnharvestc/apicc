<script setup lang="ts">
import OnlineSuiteExport from "./OnlineSuiteExport.vue";
import { suiteExportSource } from "./suiteExportSource.js";
import { indexSuiteRows } from "../../../../shared/online/suiteIdentity.js";
import RunRevisionLink from "../RunRevisionLink.vue";
import { useReportGuard } from "../../ai/reportGuard.js";
import { revisionCheck } from "../../execution/resultVersion.js";
import { findProjectSaveApi } from "@apitern/core/collaboration/project-save";
import StressOverlay from "../StressOverlay.vue";
import { debugVerdict } from "../../execution/debugVerdict.js";
import { computed, nextTick, ref, shallowRef, useId, watch } from "vue";
import { LoadingOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import type { OnlineJob } from "../../../../shared/online/execution.js";
import { isFullOnlineJob } from '../../../../shared/online/execution.js';
import { reportingUnits } from "@apitern/core/report/units";
import { onlineSessionErrorKey } from '../../i18n/index.js';
import { useHistoryReadMessage, useRecordMessages } from '../../execution/recordMessages.js';
import { jobRecordFacts, outputEnvironment, shortRecordId } from '../../execution/recordFacts.js';
import ResponseViewer from "../ResponseViewer.vue";
import { debugFailureText, debugHeaderFailure, recordedAssertions } from "../../contractAssertionText.js";
import HistoryAssertions from "../HistoryAssertions.vue";
import { workflowReason } from "../../wf/workflowReport.js";
import { useReportReading } from "../../stores/reportReading.js";
import { useWorkbenchPosition } from "../../stores/workbenchPosition.js";
import WfResultDrawer from "../WfResultDrawer.vue";
import CaseEvidencePanel from "../CaseEvidencePanel.vue";
import StressReportView from '../StressReportView.vue';
import StressComparisonSources from '../StressComparisonSources.vue';
import { debugEvidence, focusReportTarget, reportCaseIndex } from "../../ai/evidenceNavigation.js";
import type { AiEvidence, CaseOutcome } from "@apitern/core";
import { observationLocator } from "../../ai/observationLocator.js";
import { summarizeStressExecution,compareStressExecutions } from '@apitern/execution/client/stressComparison';
import {renderStressHtml,stressProcessObservationText} from '@apitern/core/stress/html';
import type {StressReportV2,StressExecutionSummary} from '@apitern/core';
import { suiteReplayTarget, type SuiteRowTarget } from "../../execution/onlineSuiteReplay.js";
import StressExecutionSummaryView from '../StressExecutionSummaryView.vue';
const props = withDefaults(defineProps<{ suiteReplay?: (target: SuiteRowTarget, id: import("@apitern/core").EvidenceIdentity) => Promise<void>;
  reportVisible?: boolean; projectLocator?: import("../../../../shared/locations.js").ProjectLocator; execution: OnlineExecutionStore; reportOnly?: boolean; ai?: import('../../stores/ai.js').AiStore }>(),{ reportVisible:true });
const emit = defineEmits<{ locate: [identity: import("@apitern/core").EvidenceIdentity]; collaboration: [value: { context: import('../../../../shared/online/execution.js').OnlineExecutionContext; source: import('../../../../shared/online/collaboration.js').CollaborationResultSource }] }>();
const { t, te, locale } = useI18n();
const msg = useRecordMessages();
const duration = (value: number) => value.toLocaleString(locale.value, { maximumFractionDigits: 2 });
const selected = computed(() => { const selection = props.execution.resultSelection; return selection?.kind === 'agent' && 'job' in selection ? selection.job : props.execution.jobs.find(job => job.jobId === props.execution.selectedJobId); });
const fullSelected = computed(() => selected.value && isFullOnlineJob(selected.value) ? selected.value : undefined);
const local = computed(() => { const selection = props.execution.resultSelection; return selection?.kind === 'agent' ? null : selection?.kind === 'local' && selection.runId !== props.execution.localResult?.runId ? null : props.execution.localResult; });
const agentPaths = shallowRef<NonNullable<import("../../../../shared/online/execution.js").OnlineLocalResult["attachmentPaths"]>>({});
const mayReadMaterials = computed(() => props.execution.materialMetadata?.capabilities?.includes("material.read"));
watch([() => fullSelected.value?.jobId, () => props.execution.context, mayReadMaterials], async ([jobId, , readable], _, onCleanup) => {
  let live = true; onCleanup(() => { live=false; }); agentPaths.value={};
  if (!jobId || !readable) return;
  try {
    const paths = await props.execution.jobAttachmentPaths(jobId);
    if (live) agentPaths.value=paths;
  } catch { /* No metadata is displayed after a permission change. */ }
}, {immediate:true});
const fixedPaths = computed(() => mayReadMaterials.value ? local.value?.attachmentPaths ?? agentPaths.value : {});
const inspectEvidence = computed(() => {
  const view = props.execution.latestView ?? props.execution.view;
  const project = view?.project, id = props.projectLocator?.projectId;
  const revision = revisionCheck(project);
  const lost = props.execution.projectAccessLost;
  return async (identity: import("@apitern/core").EvidenceIdentity) => {
    const loc = identity.locator;
    const available = !lost && !!id && identity.projectId === id && !!loc && !!project &&
      !!findProjectSaveApi(project,{...loc,folderIds:[...loc.folderIds]})?.cases.some(
        row => row.id === loc.caseId && row.scope === loc.scope);
    return { available, ...await revision(identity.definitionRevision) };
  };
});
const report = computed(() => {
  const selection = props.execution.resultSelection, retained = props.execution.report;
  if (selection?.kind === 'local') return retained?.executionId === selection.runId ? retained : null;
  if (selected.value && (!isFullOnlineJob(selected.value) || selected.value.reportState !== 'archived')) return null;
  return selection?.kind === 'agent' && !('job' in selection) || selected.value && selected.value.executionId !== retained?.executionId ? null : retained;
});
const output = computed(() => report.value?.output ?? local.value?.output);
const replayIndex = computed(() => output.value?.kind === "suite" ? indexSuiteRows(output.value.result) : undefined);
const suiteExport = computed(() => props.execution.projectAccessLost ? undefined :
  suiteExportSource(props.projectLocator?.projectId,local.value,fullSelected.value,report.value,replayIndex.value));
const shareSource = computed<import('../../../../shared/online/collaboration.js').CollaborationResultSource | null>(() => {
  if (!props.execution.context || props.execution.projectAccessLost) return null;
  const selection = props.execution.resultSelection;
  if (selection?.kind === 'agent') {
    const job = fullSelected.value;
    return job && 'job' in selection && job.reportState === 'archived' && report.value?.executionId === job.executionId
      ? {kind:'server-report',jobId:job.jobId} : null;
  }
  return local.value && local.value.output.kind !== 'stress-failure' ? {kind:'online-local',runId:local.value.runId} : null;
});
const recordedSnapshot = computed(() => {
  const context = props.execution.context, projectId = props.projectLocator?.projectId;
  const task = local.value || props.execution.resultSelection?.kind === "local" ? undefined : fullSelected.value?.task;
  const source = local.value ?? task;
  if (!context || !projectId || !source || (task && task.contractProjectId !== projectId)) return;
  if (task && (task.scope.workspaceId !== context.scope.workspaceId || task.scope.groupId !== context.scope.groupId || task.scope.projectId !== context.scope.projectId)) return;
  return {context, contractProjectId:projectId, snapshotId:source.snapshotId, manifestHash:source.manifestHash};
});
const runIdentity = computed<import("@apitern/core").EvidenceIdentity | undefined>(() => {
  const snapshot = recordedSnapshot.value, value = output.value;
  if (!snapshot || !value || value.kind === "debug" || value.kind === "stress" || value.kind === "stress-failure") return;
  const projectId = snapshot.contractProjectId;
  if (value.kind === "workflow") return {projectId, definitionRevision:value.result.definitionRevision ?? snapshot.manifestHash, workflowId:value.result.workflowId};
  const single = value.result.cases.length === 1 ? value.result.cases[0] : undefined;
  const locator = single?.locator ?? single?.evidence?.identity?.locator;
  if (locator) return {projectId, definitionRevision:single?.evidence?.identity?.definitionRevision ?? snapshot.manifestHash, locator,
    rowIndex:single?.evidence?.identity?.rowIndex ?? single?.row, suiteRow:single?.suiteRow ?? single?.evidence?.identity?.suiteRow,
    datasetId:single?.evidence?.identity?.datasetId};
});
const stressReport=computed(()=>output.value?.kind==='stress'?output.value.result:undefined);
const stressSummary=computed(()=>summarizeStressExecution({report:stressReport.value,agent:!local.value && props.execution.resultSelection?.kind!=='local'?fullSelected.value?.stressMetadata:undefined,local:local.value?.localStress}));
type JobIdentity = Pick<OnlineJob, 'agentId' | 'jobId' | 'executionId'>;
type ReportRef = Extract<import("../../../../shared/ai/contract.js").AiReportRef,{kind:"online"}>;
// A pin is an immutable snapshot. Keep its references plain for the desktop IPC boundary.
const baseline=shallowRef<{report:StressReportV2;execution?:StressExecutionSummary;job?:JobIdentity;ref?:ReportRef}|null>(null);
function replayControls(row: CaseOutcome) {
  const displayed = output.value;
  const id = row.evidence?.identity;
  if (!props.suiteReplay || displayed?.kind !== "suite" || !id?.locator || id.workflowId || id.nodeId) return {};
  const target = suiteReplayTarget(displayed.result, row, replayIndex.value);
  const source = reportIdentity(), current = props.execution.location;
  const auth = source && props.execution.captureHistoryAccess(source.runId);
  const en = locale.value.startsWith("en");
  const unavailable = en ? "Cannot verify this row. Run the suite again." : "无法核对原数据行，请重新运行套件";
  if (!target || !source || !auth || !suiteExport.value || suiteExport.value.runId !== source.runId) return { rerunIssue: unavailable };
  const locationMatches = source.location.kind === "local" ? current.kind === "local"
    : current.kind === "agent" && source.location.agentId === current.agentId;
  const expected = target.rerun.environmentId;
  const project = props.execution.view?.project;
  const suite = project?.suites?.find(s => s.id === target.suiteId);
  const env = project?.environments.find(item => item.id === expected)?.name;
  const positionLabel = current.kind === "local" ? t("onlineExecution.local")
    : props.execution.agents?.agents.find(item => item.id === current.agentId)?.name ?? "#" + current.agentId;
  const mismatch = !locationMatches || !suite || (props.execution.environmentId ?? suite.environmentId) !== expected;
  return {
    rerunIssue: mismatch ? (en ? "Select the original location and environment first" : "请先切回原执行位置和环境")
      : props.execution.running ? t("onlineExecution.runInProgress") : undefined,
    rerunRow: row.suiteRow ?? row.row ?? null,
    rerunScope: [displayed.result.collectionName, row.apiName, row.caseName, env, positionLabel].filter(Boolean).join(" · "),
    rerun: async (identity: import("@apitern/core").EvidenceIdentity) => {
      if (!props.suiteReplay || !props.reportVisible || output.value !== displayed || !auth() || mismatch || suiteExport.value?.runId !== source.runId
          || JSON.stringify(source) !== JSON.stringify(reportIdentity()) || identity !== id
          || JSON.stringify(current) !== JSON.stringify(props.execution.location)) throw new Error(unavailable);
      await props.suiteReplay(target, identity);
    },
  };
}

function reportIdentity():ReportRef|undefined {
  const selection=props.execution.resultSelection;
  const localId=local.value?.runId ?? (selection?.kind==="local" && report.value?.executionId===selection.runId ? selection.runId : undefined);
  if(localId)return {kind:"online",runId:localId,location:{kind:"local"}};
  const job=selected.value;
  if(selection?.kind!=="local" && job && report.value?.executionId===job.executionId)
    return {kind:"online",runId:job.jobId,location:{kind:"agent",agentId:job.agentId}};
}
watch(()=>JSON.stringify(props.execution.context),()=>{baseline.value=null;},{flush:'sync'});
watch(()=>props.execution.historyRestriction, restriction=>{
  const pinned = baseline.value?.job;
  if (restriction && pinned && (!restriction.missing || pinned.jobId === restriction.missing)) baseline.value=null;
},{flush:'sync'});
function pinBaseline() {
  if (!stressReport.value) return;
  const ref=reportIdentity();
  const job = ref?.location.kind==="agent" && selected.value;
  baseline.value=JSON.parse(JSON.stringify({report:stressReport.value,execution:stressSummary.value,ref,job:job ? {agentId:job.agentId,jobId:job.jobId,executionId:job.executionId} : undefined}));
}
function exportStressHtml() {
  const safeReport=stressReport.value;if(!safeReport)return;
  const html=renderStressHtml(safeReport,comparison.value?.core,{execution:stressSummary.value,comparison:comparison.value});
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=`stress-${safeReport.runId}.html`;document.body.append(link);
  try{link.click();}finally{link.remove();URL.revokeObjectURL(url);}
}
const sameStressRun=computed(()=>!!baseline.value && baseline.value.report.runId===stressReport.value?.runId);
const comparison=computed<ReturnType<typeof compareStressExecutions> | undefined>(()=>{
  const pinned=baseline.value;
  if(!pinned)return;
  const from=pinned.ref?.location, to=reportIdentity()?.location;
  if(sameStressRun.value){
    // Conflicting origins must be visible, but one Core run ID cannot prove two measurements.
    if(from && to && from.kind!==to.kind)return {directlyComparable:false,reasons:["location"]};
    if(from?.kind==="agent" && to?.kind==="agent" && from.agentId!==to.agentId)
      return {directlyComparable:false,reasons:["executor"]};
    return;
  }
  return compareStressExecutions({ ...pinned, location: from },
    { report: stressReport.value, execution: stressSummary.value, location: to });
});
const coreComparisonReasons=computed(()=>[...(comparison.value?.core?.mismatches??[]),...(comparison.value?.core?.notices??[])]);
const coreComparisonReason=(code:string)=>code==='environment-definition-not-compared'?t('stressPresentation.environmentNotice'):te(`stressPresentation.coreReasons.${code}`)?t(`stressPresentation.coreReasons.${code}`):code;
const stressSelected=computed(()=>!local.value && props.execution.resultSelection?.kind!=='local' && fullSelected.value?.task.target.kind==='stress'||output.value?.kind==='stress'||output.value?.kind==='stress-failure');
const metricName=(key:string)=>t(`stressPresentation.metrics.${key}`);
const metricValue=(key:string,value:number|null)=>value===null?t('stress.workbench.notComputable'):key==='rps'?`${value.toFixed(2)} ${t('stressPresentation.rpsUnit')}`:key.endsWith('Ms')?`${value.toFixed(2)} ms`:key==='errorRate'?`${(value*100).toFixed(2)}%`:String(value);
const units = computed(() => output.value?.kind === 'suite' || output.value?.kind === 'failure' ? reportingUnits(output.value.result) : null);
const recordedScriptTimeout = computed(() => local.value?.scriptTimeoutMs ?? fullSelected.value?.scriptTimeoutMs);
const recordedRuntime = computed(() => stressSelected.value ? stressSummary.value?.runtime.runtimeCompatibilityId : fullSelected.value?.task.runtimeCompatibilityId ?? local.value?.runtimeCompatibilityId);
function shortIdentity(value: string) { return value.length > 64 ? `${value.slice(0, 48)}…${value.slice(-8)}` : value; }
const agent = computed(() => props.execution.location.kind === "agent" ? props.execution.agents?.agents.find(agent => agent.id === (props.execution.location as { agentId: string }).agentId) : undefined);
const toneOf = (value: string | undefined) => {
  if (!value) return "";
  if (["connected","available","applied","passed","released","archived"].includes(value)) return "pass";
  if (["disconnected","revoked","rejected","failed"].includes(value)) return "fail";
  if (["stale","not-accepting","runtime-missing","restart-required","cancel-requested","cancel-confirmed","retained","pending","uncertain","timed-out","interrupted","aborted","cancelled","no-data","incomplete","not-started"].includes(value)) return "warn";
  if (["running","preparing","queued","started","awaiting"].includes(value)) return "accent";
  return "";
};
const pillToneClass = (value: string | undefined) => { const tone = toneOf(value); return tone ? "pill-" + tone : ""; };
const agentRuntime = computed(() => agent.value?.runtime ? "Node " + agent.value.runtime.nodeVersion + " / V8 " + agent.value.runtime.v8Version : t("onlineExecution.runtimeCheckedAtStart"));
const raw = ref(false), reportExpanded = ref(false);
const selectionKey = computed(() => {
  const item=props.execution.resultSelection;
  return JSON.stringify(item && "job" in item ? [item.job.agentId,item.job.jobId,item.job.executionId] :
    item && "runId" in item ? [item.kind,item.runId] : [props.execution.selectedJobId,local.value?.runId,report.value?.executionId]);
});
const stressView = ref<InstanceType<typeof StressReportView>>();
const workflowView = ref<InstanceType<typeof WfResultDrawer>>();
const debugView = ref<InstanceType<typeof ResponseViewer>>();
const rawCases = ref<HTMLElement>();
function evidenceAction(evidence: AiEvidence, allowed: readonly AiEvidence[],index?:number) {
  const value = output.value;
  if (!value || value.kind === "stress-failure") return;
  if (value.kind === "stress") {
    if (stressView.value?.evidenceTarget(evidence,index)) return () => stressView.value?.revealEvidence(evidence,index);
    return;
  }
  if (value.kind === "debug") {
    const target = debugEvidence(evidence, value.result);
    if (target && debugView.value) return () => debugView.value?.revealEvidence(target);
    return;
  }
  if (value.kind === "workflow") {
    if(workflowView.value?.evidenceStep(evidence,allowed))return () => workflowView.value?.revealEvidence(evidence,allowed);
    return;
  }
  const position=reportCaseIndex(evidence,allowed,value.result.cases);
  if(position===undefined)return;
  const target=rawCases.value?.querySelector<HTMLElement>('[data-result-row="'+position+'"]');
  if(target)return ()=>{
    void nextTick(()=>{if(target.isConnected && output.value===value)focusReportTarget(target);});
    return true;
  };
}
const guardReport = useReportGuard([selectionKey, () => local.value ?? report.value, () => props.reportVisible, () => !props.reportOnly || reportExpanded.value, () => stressReport.value ? baseline.value : null]);
const analysisReasonId=useId();
const analysisReason=computed(()=>{
  const value=output.value;
  if(!value || value.kind==="stress-failure" || (value.kind==="workflow" && !value.result.report))
    return t("ai.errors.ai-online-report-unavailable");
  if(!props.execution.context)return t("ai.errors.online-ai-source-unavailable");
  return reportIdentity() ? "" : t("ai.errors.ai-report-unattributable");
});
function observationAvailable(row:CaseOutcome){
  return !!props.projectLocator && !!props.execution.context && !!reportIdentity() && !!observationLocator(row)
    && row.evidence?.state==="collected" && !!row.evidence.response;
}
function chooseObservation(row:CaseOutcome,index:number){
  const project=props.projectLocator,report=reportIdentity(),locator=observationLocator(row);
  if(!props.ai || !project || !report || !locator || !observationAvailable(row))return;
  props.ai.selectAssertionObservation({target:{...project,...locator,folderIds:[...locator.folderIds]},
    basis:{kind:"observation",report,caseIndex:index},
    isCurrent:props.execution.captureHistoryAccess(report.runId)});
  if(row.evidence?.identity)emit("locate",{...row.evidence.identity,locator});
}
function analyzeReport() {
  if(analysisReason.value || props.ai?.suggestLoading)return;
  const context = props.execution.context, displayed = local.value ?? report.value, key = selectionKey.value;
  const current=reportIdentity();
  if (!context || !displayed || !current || !props.ai) return;
  const pinned=stressReport.value ? baseline.value : null;
  // Comparison includes the executor, runtime, and resource limits in addition to Core's report checks.
  const comparable=pinned?.ref && pinned.ref.runId!==current.runId && comparison.value?.directlyComparable ? pinned.ref : undefined;
  const sourceKey = JSON.stringify(context);
  void props.ai.prepareReportAnalysis({ source: { kind: 'online', context }, report: current, displayed,
    ...(props.reportOnly && stressReport.value ? { nativeReportOwner: analysisReasonId } : {}),
    ...(comparable?{baseline:comparable}:{}),
    canLocateEvidence: (evidence, allowed,index) => !!evidenceAction(evidence, allowed,index),
    locateEvidence: (evidence, allowed,index) => {
      const reveal=evidenceAction(evidence,allowed,index);
      if(!reveal || !props.ai)return;
      if(props.reportOnly && stressReport.value && reportExpanded.value){
        // Native dialogs make the rest of the document inert. Restore the dialog before moving focus.
        props.ai.drawerOpen=false;
        void nextTick(()=>{ if(selectionKey.value===key && (local.value ?? report.value)===displayed && reportExpanded.value)reveal(); });
      }else if(reveal())props.ai.drawerOpen=false;
    },
    isCurrent: guardReport(() => props.reportVisible && (!props.reportOnly || reportExpanded.value) && selectionKey.value === key && (local.value ?? report.value) === displayed && JSON.stringify(props.execution.context) === sourceKey
      && (!stressReport.value || baseline.value===pinned && (!comparable || comparison.value?.directlyComparable===true))) });
}
const position = useWorkbenchPosition();
const {container,rememberFocus} = useReportReading(position,computed(() =>
  output.value && output.value.kind !== "stress" ? selectionKey.value : ""),reportExpanded,computed(()=>props.reportVisible));
watch(selectionKey, () => { raw.value = false; if (output.value?.kind==="stress") reportExpanded.value = false; });
function label(code: string | undefined) { if (code==="aborted" || code==="cancelled") return t("wf.report.stopped"); if (!code) return t('onlineExecution.notCollected'); if(code==='local-run-cancelled')return t('runRecords.cancelledLocal'); if (te('caseResults.'+code)) return t('caseResults.'+code); if(code==='stress')return t('run.kindStress'); if(te(`stress.workbench.verdict.${code}`))return t(`stress.workbench.verdict.${code}`);if (code === 'expired') return t('onlineExecution.expiredArchive'); const key = `onlineExecution.states.${code}`; const reason = `onlineExecution.reasons.${code}`; const refusal = `startRejectionLabels.${code}`; return te(key) ? t(key) : te(reason) ? t(reason) : te(refusal) ? t(refusal) : te(`stressFinal.codes.${code}`)?t(`stressFinal.codes.${code}`):code; }
function capacityReason(reason:string){const key=`stressPresentation.waiting.${reason.startsWith('stress.')?reason.slice(7):''}`;return te(key)?t(key):te(`stressFinal.codes.${reason}`)?t(`stressFinal.codes.${reason}`):reason;}
function capacityValue(dimension:string,value:number){return dimension==='maxRps'?`${value} ${t('stressPresentation.rpsUnit')}`:dimension==='metricMemoryBytes'?`${Number((value/1048576).toFixed(2))} MiB`:`${value} ${dimension==='processes'?t('stressPresentation.processUnit'):dimension==='requestConcurrency'?t('stressPresentation.requestUnit'):dimension==='jobs'?t('stressPresentation.jobs'):'VU'}`;}
const logicalVerdict = computed(() => {
  if (report.value) return label(report.value.verdict);
  const value = output.value; if (!value) return label(undefined);
  if (value.kind === 'debug') return label(debugVerdict(value.result));
  if (value.kind === 'workflow') return label(value.result.verdict ?? (value.result.failed > 0 ? 'failed' : 'passed'));
  if (value.kind === 'stress') return label(value.result.verdict.status);
  if (value.kind === 'stress-failure') return label('failed');
  return label(value.kind === 'failure' || value.result.reportFailure ? 'failed' : value.result.suite?.verdict ?? (units.value!.summary.failed > 0 ? 'failed' : 'passed'));
});
function location(event: Event) { const value = (event.target as HTMLSelectElement).value; props.execution.selectLocation(value === "local" ? { kind: "local" } : { kind: "agent", agentId: value }); }
function date(value: unknown) { const epoch=typeof value==='number'?value:typeof value==='string'?Date.parse(value):NaN;if(!Number.isFinite(epoch)||!Number.isFinite(new Date(epoch).getTime()))return t('onlineExecution.notCollected');return new Intl.DateTimeFormat(locale.value, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, timeZoneName: 'longOffset' }).format(new Date(epoch)); }
async function action(operation: () => Promise<unknown>) { const scope = JSON.stringify(props.execution.context); try { await operation(); } catch (error) { if (scope === JSON.stringify(props.execution.context) && props.execution.visible) props.execution.error = error instanceof Error ? error.message : String(error); } }
const listMessage = useHistoryReadMessage();
const reason = computed(() => {
  if (props.execution.listError && props.execution.error === props.execution.listError) return listMessage(props.execution.listError, props.execution.historyReadKind);
  const reportCode = props.execution.error.match(/(?:^|Error: )(invalid-core-output|report_expired)(?:['"])?$/)?.[1];
  if (reportCode) return t(reportCode === 'invalid-core-output' ? 'onlineExecution.invalidOutput' : 'onlineExecution.expiredArchive');
  const text = props.execution.error; const code = text.split(/[:\s]/, 1)[0]!; const key = code === 'online-run-in-progress' ? 'onlineExecution.runInProgress' : code === 'invalid-core-output' ? 'onlineExecution.invalidOutput' : `onlineExecution.reasons.${code}`;
  const sessionKey = onlineSessionErrorKey(text);
  return sessionKey ? t(sessionKey) : te(key) ? `${t(key)}${text.length > code.length ? ` ${text.slice(code.length + 1)}` : ''}` : text;
});
function verdict(job: OnlineJob) { return isFullOnlineJob(job) ? label(typeof job.summary?.verdict === 'string' ? job.summary.verdict : undefined) : '—'; }
const receipt = computed(() => {
  const selection = props.execution.resultSelection;
  return props.execution.submissions?.find(item => selection && ('runId' in selection ? selection.runId === item.runId : item.job?.jobId === selection.job.jobId && item.job.executionId === selection.job.executionId && item.job.agentId === selection.job.agentId));
});
const selectedState = computed(() => {
  const job = selected.value;
  if (job) return { code: job.state, text: label(job.state) };
  const verdict = report.value ? report.value.verdict : undefined;
  if (local.value || (verdict !== undefined && ["passed","failed","cancelled","timed-out","aborted","no-data","incomplete"].includes(verdict))) return { code: "ended", text: label("ended") };
  if (receipt.value?.pending) return { code: "awaiting", text: msg("awaiting") };
  return { code: "", text: msg("notRecorded") };
});
function jobVerdictCode(job: OnlineJob) { return isFullOnlineJob(job) && typeof job.summary?.verdict === "string" ? job.summary.verdict : undefined; }
const verdictCode = (job: OnlineJob | undefined) => job && isFullOnlineJob(job) && typeof job.summary?.verdict === "string" ? job.summary.verdict : undefined;
const logicalVerdictCode = computed(() => {
  if (report.value) return report.value.verdict;
  const value = output.value; if (!value) return undefined;
  if (value.kind === "debug") return debugVerdict(value.result);
  if (value.kind === "workflow") return value.result.verdict ?? (value.result.failed > 0 ? "failed" : "passed");
  if (value.kind === "stress") return value.result.verdict.status;
  if (value.kind === "stress-failure") return "failed";
  return value.kind === "failure" || value.result.reportFailure ? "failed" : value.result.suite?.verdict ?? (units.value!.summary.failed > 0 ? "failed" : "passed");
});
const jobFacts = computed(() => fullSelected.value ? jobRecordFacts(fullSelected.value,props.execution.view,report.value) : undefined);
const recordedAgent = computed(() => {
  const job = fullSelected.value;
  if (!job) return undefined;
  const current = props.execution.agents?.agents.find(item => item.id === job.agentId);
  return jobFacts.value?.agentName || receipt.value?.locationName || (current && t("runRecords.currentName",{name:current.name}));
});
const requestFact = computed(() => {
  if (output.value?.kind === "workflow") {
    const facts = output.value.result.requestFacts ?? output.value.result.report?.requestFacts;
    return facts ? t("wf.control.requestFacts",{started:facts.requestStarted,completed:facts.requestCompleted,http:facts.httpExchanges}) : msg("notRecorded");
  }
  if (report.value?.executionFact) return label(report.value.executionFact);
  if (!report.value && fullSelected.value?.reportState === "archived" && fullSelected.value.task.target.kind === "stress")
    return locale.value.startsWith("en") ? "Open report for details" : "查看报告了解详情";
  const value = output.value;
  if (!value) return msg("notRecorded");
  if (value.kind === "stress-failure") return label(value.started ? "started" : "not-started");
  if (value.kind === "debug") return value.result.exchangeTotal > 0 ? label("started") : msg("notRecorded");
  if (value.kind === "stress") return value.result.requests.started > 0 ? label("started") : msg("notRecorded");
  return value.result.requestFacts ? label(value.result.requestFacts.requestStarted > 0 ? "started" : "not-started") : msg("notRecorded");
});
const failureText = computed(() => {
  const value = output.value;
  let detail: string | undefined;
  if (value?.kind === "failure" || value?.kind === "stress-failure") detail = value.error;
  if (value?.kind === "debug") {
    const header = debugHeaderFailure(value.result, locale.value);
    if (header) return header;
    const first = (value.result.outcomes ?? []).flatMap(row => recordedAssertions(row, locale.value)).find(a => !a.pass);
    // The assertion section below already shows these details with the original verdict.
    if (first && /^(SCHEMA|RESPONSE)_/.test(first.code) && !value.result.error) return "";
    detail = debugFailureText(value.result.error || first?.message || "", locale.value);
  }
  if (value?.kind === "suite") detail = value.result.cases.flatMap(row => row.assertions).find(a => !a.pass)?.message
    ?? value.result.cases.find(row => row.error)?.error ?? value.result.suite?.entries?.find(row => row.error)?.error;
  if (value?.kind === "workflow") {
    detail = workflowReason(value.result,t);
    if (value.result.verdict === "passed") return "";
  }
  const code = report.value?.reasonCode ?? fullSelected.value?.summary?.reasonCode;
  return detail || (typeof code === "string" ? label(code) : "");
});
const environmentFacts = computed(() => jobFacts.value
  ? { id:jobFacts.value.environmentId, name:jobFacts.value.environmentName } : outputEnvironment(output.value));
const recordedEnvironment = computed(() => {
  const task = fullSelected.value?.task;
  const value = output.value;
  const id = environmentFacts.value.id ?? receipt.value?.environmentId, name = environmentFacts.value.name;
  if (name) return name;
  if (id) return receipt.value?.environmentId === id && receipt.value.environmentName ? receipt.value.environmentName : shortRecordId(id);
  if (task?.target.kind === 'suite' && !receipt.value && value?.kind !== 'suite') return msg('notRecorded');
  if (task || receipt.value || local.value) return t('onlineExecution.baseEnvironment');
  return msg('notRecorded');
});
</script>
<template>
  <section class="execution online-surface" :class="{'record-mode': reportOnly}" data-testid="online-execution-panel">
    <button v-if="!reportOnly && shareSource" class="exec-button exec-button-quiet" data-testid="collaboration-publish-result" @click="emit('collaboration', {context: execution.context!, source:shareSource})">{{ t('collaboration.previewPublication') }}</button>

    <div v-if="!reportOnly" class="toolbar">
      <div class="toolbar-fields">
        <label class="field"><span class="field-label">{{ t('onlineExecution.location') }}</span><select class="control" :value="execution.location.kind === 'local' ? 'local' : execution.location.agentId" :disabled="execution.running" data-testid="online-execution-location" @change="location"><option value="local">{{ t('onlineExecution.local') }}</option><option v-for="item in execution.agents?.agents" :key="item.id" :value="item.id" :disabled="item.availability !== 'available' || item.configuration.status !== 'applied'">{{ item.name }} · {{ label(item.availability) }} · {{ t("quality.sharedOnly") }}</option></select></label>
        <label class="field"><span class="field-label">{{ t('onlineExecution.environment') }}</span><select class="control" v-model="execution.environmentId" :disabled="execution.running" data-testid="online-execution-environment"><option :value="undefined">{{ t('onlineExecution.baseEnvironment') }}</option><option v-for="env in execution.project?.environments" :key="env.id" :value="env.id">{{ env.name }}</option></select></label>
        <label class="field"><span class="field-label">{{ t('onlineExecution.refresh') }}</span><span class="refresh-value"><input class="control num" type="number" min="1" max="2147483647" :value="execution.statusRefreshMs" data-testid="online-refresh-ms" @change="action(async () => execution.setRefreshMs(Number(($event.target as HTMLInputElement).value)))" /><span class="unit">ms</span></span></label>
      </div>
      <div class="toolbar-actions">
        <button class="exec-button" @click="action(() => execution.refresh())">{{ t('onlineExecution.refreshNow') }}</button>
        <button class="exec-button" :disabled="execution.running" @click="execution.newDebugSession()">{{ t('onlineExecution.newSession') }}</button>
        <button v-if="execution.activeLocalRunId" class="exec-button exec-button-danger" @click="action(() => execution.cancelLocal())">{{ t('onlineExecution.cancel') }}</button>
      </div>
    </div>

    <p v-if="reason" role="alert" class="exec-alert" data-testid="online-execution-error">{{ reason }}</p>
    <p v-if="execution.busy" class="exec-loading" role="status"><LoadingOutlined class="spin" aria-hidden="true" />{{ t('onlineExecution.loading') }}</p>

    <template v-if="!reportOnly">
      <section class="exec-section">
        <h4 class="section-title">{{ t('onlineExecution.nextRunSettings') }}</h4>
        <dl class="current-summary">
          <div><dt>{{ t('onlineExecution.connection') }}</dt><dd><span class="pill" :class="pillToneClass(execution.connection)">{{ label(execution.connection) }}</span></dd></div>
          <div><dt>{{ t('onlineExecution.scriptTimeout') }}</dt><dd class="num">{{ agent?.policy.scriptTimeoutMs ?? execution.agents?.policy.scriptTimeoutMs ?? '—' }} ms</dd></div>
          <div><dt>{{ t('onlineExecution.runtime') }}</dt><dd>{{ agentRuntime }}</dd></div>
          <div v-if="agent"><dt>{{ t('onlineExecution.configuration') }}</dt><dd>{{ label(agent.configuration.status) }} · {{ agent.configuration.appliedConfigVersion }} / {{ agent.configuration.configVersion }}</dd></div>
        </dl>
      </section>
      <p v-if="agent?.scriptGrant.scope === 'project'" class="exec-warning">{{ t('onlineExecution.projectTrustRisk') }}</p>
      <details v-if="agent" class="exec-details" data-testid="agent-script-approval"><summary>{{ t('onlineExecution.scripts') }}</summary><p>{{ t('onlineExecution.scriptRisk') }}</p><a v-if="execution.agents?.canManageScripts && execution.context" :href="execution.context.serverId.replace(/\/api\/v1$/, '') + '/workspaces/' + execution.context.scope.workspaceId + '/org?projectId=' + execution.context.scope.projectId + (agent ? '&agentId=' + agent.id : '') + '&section=execution'" target="_blank" rel="noopener noreferrer">{{ t('onlineExecution.approvalEntry') }}</a><p v-else>{{ t('onlineExecution.askAdmin') }}</p></details>
      <ul v-if="execution.location.kind === 'local' && execution.localPlugins" class="plugin-list"><li v-for="plugin in execution.localPlugins.plugins" :key="plugin.key"><span class="plugin-name">{{ plugin.name }}</span><span class="muted">{{ plugin.version ?? '—' }}</span><span class="pill" :class="plugin.kind === 'loaded' ? 'pill-pass' : 'pill-warn'">{{ plugin.kind === 'loaded' ? t('onlineExecution.pluginLoaded') : plugin.error ?? plugin.kind }}</span></li></ul>
      <section class="exec-section">
        <h4 class="section-title">{{ t('onlineExecution.task') }}</h4>
        <div class="task-scroll">
          <table v-if="execution.jobs.length" class="job-table" data-testid="online-jobs">
            <thead><tr><th>{{ t('onlineExecution.task') }}</th><th>{{ t('onlineExecution.state') }}</th><th>{{ t('onlineExecution.verdict') }}</th><th>{{ t('onlineExecution.release') }}</th><th>{{ t('onlineExecution.archive') }}</th><th>{{ t('onlineExecution.actions') }}</th></tr></thead>
            <tbody><tr v-for="job in execution.jobs" :key="job.jobId" :class="{ 'is-selected': selected?.jobId === job.jobId }">
              <td class="job-target"><button class="job-link mono" @click="action(() => execution.inspect(job))">{{ job.jobId }}</button><span class="job-kind muted">{{ isFullOnlineJob(job) ? label(job.task.target.kind) : t('onlineExecution.statusOnly') }}</span></td>
              <td class="job-state"><span class="pill" :class="pillToneClass(job.state)">{{ label(job.state) }}</span><span v-if="job.cancelState !== 'none'" class="muted job-note"> · {{ label('cancel-' + job.cancelState) }}</span><template v-if="isFullOnlineJob(job)"><p v-if="job.capacityWaitReason" class="wait-reason">{{ capacityReason(job.capacityWaitReason) }}</p><p v-if="job.capacityWait" class="wait-detail num">{{ t('stressCapacity.used') }} {{ capacityValue(job.capacityWait.dimension,job.capacityWait.used) }} · {{ t('stressCapacity.requested') }} {{ capacityValue(job.capacityWait.dimension,job.capacityWait.requested) }} · {{ t('stressCapacity.limit') }} {{ capacityValue(job.capacityWait.dimension,job.capacityWait.limit) }}</p><p v-if="job.capacityWait?.draining" class="wait-detail">{{ t('stressCapacity.draining') }}</p></template></td>
              <td class="job-verdict"><span v-if="isFullOnlineJob(job)" class="pill" :class="pillToneClass(jobVerdictCode(job))">{{ verdict(job) }}</span><span v-else class="muted">—</span><p v-if="isFullOnlineJob(job) && job.summary?.reasonCode" class="job-reason">{{ label(String(job.summary.reasonCode)) }}</p></td>
              <td><span class="pill" :class="pillToneClass(job.executionReleased ? 'released' : 'retained')">{{ label(job.executionReleased ? 'released' : 'retained') }}</span></td>
              <td><span v-if="isFullOnlineJob(job)" class="pill" :class="pillToneClass(job.reportState)">{{ label(job.reportState) }}</span><span v-else class="muted">—</span></td>
              <td class="job-actions"><button v-if="job.canCancel" class="exec-button exec-button-danger" :disabled="job.state === 'ended' || job.cancelState === 'requested'" @click="action(() => execution.cancel(job))">{{ t('onlineExecution.cancel') }}</button></td>
            </tr></tbody>
          </table>
          <div v-else class="empty-state"><p>{{ t('onlineExecution.noTasks') }}</p><button class="exec-button" @click="action(() => execution.refresh())">{{ t('onlineExecution.refreshNow') }}</button></div>
        </div>
      </section>
    </template>

    <section v-if="execution.resultSelection || selected || local || report" class="exec-section" data-testid="online-selected-run">
      <h4 v-if="!reportOnly" class="section-title">{{ t('onlineExecution.recordedRun') }}</h4>
      <RunRevisionLink v-if="reportVisible" :snapshot="recordedSnapshot" :denied="!!execution.projectAccessLost || !!selected && !fullSelected && !local" :identity="runIdentity" @locate="emit('locate',$event)" />
      <p v-if="selected && !fullSelected" class="hint">{{ t('onlineExecution.statusOnly') }}</p>
      <section v-if="Object.keys(fixedPaths).length" data-testid="record-fixed-attachments" class="exec-details">
        <strong>{{ t("onlineMaterials.fixed") }}</strong>
        <div v-for="(file,path) in fixedPaths" :key="path" class="mono" style="overflow-wrap:anywhere">
          {{ path }} → {{ file.refId }} · {{ t("onlineExecution.version") }} {{ file.version }} · SHA-256 {{ file.hash }}
        </div>
      </section>
      <p v-if="failureText" class="record-failure" role="alert">{{ failureText }}</p>
      <dl class="summary" data-testid="selected-execution-facts">
        <div v-if="selected && !fullSelected"><dt>{{ msg("recordId") }}</dt><dd class="mono">{{ selected.executionId }}</dd></div>
        <div v-if="!selected || fullSelected"><dt>{{ t('onlineExecution.environment') }}</dt><dd :title="environmentFacts.id ?? receipt?.environmentId">{{ recordedEnvironment }}</dd></div>
        <div v-if="!selected || fullSelected"><dt>{{ t('onlineExecution.location') }}</dt><dd :title="selected?.agentId">{{ selected ? t('onlineExecution.agent') + ' · ' + (recordedAgent || '#' + shortRecordId(selected.agentId)) : local || execution.resultSelection?.kind === 'local' ? t('onlineExecution.local') : t('onlineExecution.notCollected') }}</dd></div>
        <div><dt>{{ t("onlineExecution.state") }}</dt><dd><span class="pill" :class="pillToneClass(selectedState.code)">{{ selectedState.text }}</span></dd></div>
        <div v-if="!selected || fullSelected"><dt>{{ msg("receipt") }}</dt><dd>{{ selected || local || report ? msg("accepted") : receipt?.pending ? msg("submitting") : msg("uncertain") }}</dd></div>
        <div v-if="!selected || fullSelected"><dt>{{ t("onlineExecution.verdict") }}</dt><dd><span class="pill" :class="pillToneClass(report || local ? logicalVerdictCode : verdictCode(selected))">{{ report || local ? logicalVerdict : selected ? verdict(selected) : msg("notRecorded") }}</span></dd></div>
        <div v-if="!selected || fullSelected"><dt>{{ msg("requests") }}</dt><dd>{{ requestFact }}</dd></div>
        <div v-if="selected"><dt>{{ t("onlineExecution.release") }}</dt><dd><span class="pill" :class="pillToneClass(selected.executionReleased ? 'released' : 'retained')">{{ label(selected.executionReleased ? 'released' : 'retained') }}</span></dd></div>
        <div v-if="fullSelected || local || report"><dt>{{ t("onlineExecution.archive") }}</dt><dd>{{ execution.resultSelection?.kind === 'local' || local ? msg("sessionReport") : label(fullSelected?.reportState) }}</dd></div>
      </dl>
      <p v-if="selected && selected.cancelState !== 'none'" class="hint">{{ label('cancel-' + selected.cancelState) }}</p>
      <p v-if="fullSelected?.capacityWaitReason" class="wait-reason">{{ capacityReason(fullSelected.capacityWaitReason) }}</p>
      <p v-if="fullSelected?.capacityWait" class="wait-detail num">{{ t('stressCapacity.used') }} {{ capacityValue(fullSelected.capacityWait.dimension,fullSelected.capacityWait.used) }} · {{ t('stressCapacity.requested') }} {{ capacityValue(fullSelected.capacityWait.dimension,fullSelected.capacityWait.requested) }} · {{ t('stressCapacity.limit') }} {{ capacityValue(fullSelected.capacityWait.dimension,fullSelected.capacityWait.limit) }} <span v-if="fullSelected.capacityWait.draining">{{ t('stressCapacity.draining') }}</span></p>
      <div class="exec-actions">
        <button v-if="selected?.canCancel && selected.state !== 'ended'" class="exec-button exec-button-danger" :disabled="selected.cancelState === 'requested'" @click="action(() => execution.cancel(selected!))">{{ t("onlineExecution.cancel") }}</button>
        <button v-if="receipt?.location.kind === 'local' && receipt.runId === execution.activeLocalRunId" class="exec-button exec-button-danger" @click="action(() => execution.cancelLocal())">{{ t("onlineExecution.cancel") }}</button>
      </div>
      <p v-if="stressSelected && !stressSummary" class="hint">{{ t('stressPresentation.metadataNotCollected') }}</p>
      <StressExecutionSummaryView v-if="stressSelected && stressSummary && !report && !local" :execution="stressSummary" />
      <details v-if="!selected || fullSelected" class="exec-details raw-data" :key="selected?.executionId ?? receipt?.runId"><summary>{{ msg("technical") }}</summary><dl class="summary">
        <div><dt>{{ msg("recordId") }}</dt><dd class="mono">{{ selected?.executionId ?? receipt?.runId ?? local?.runId ?? msg("notRecorded") }}</dd></div>
        <div v-if="output?.kind === 'workflow' && output.result.nodeResults.some(row => row.error)"><dt>{{ t('onlineExecution.failureReason') }}</dt><dd class="record-failure-text">{{ output.result.nodeResults.find(row => row.error)?.error }}</dd></div>
        <div v-if="fullSelected"><dt>{{ msg('jobId') }}</dt><dd class="mono">{{ fullSelected.jobId }}</dd></div>
        <div v-if="jobFacts?.startedAt !== undefined || receipt?.submittedAt"><dt>{{ jobFacts?.startedAt !== undefined ? t('onlineExecution.startedAt') : msg('submitted') }}</dt><dd><time :title="String(jobFacts?.startedAt ?? receipt?.submittedAt)">{{ date(jobFacts?.startedAt ?? receipt?.submittedAt) }}</time></dd></div>
        <div v-if="report?.reasonCode"><dt>{{ t('onlineExecution.failureReason') }}</dt><dd class="record-failure-text">{{ report.reasonCode }}</dd></div>
        <div v-if="jobFacts?.targetId"><dt>{{ msg('target') }}</dt><dd class="mono">{{ jobFacts.targetId }}</dd></div>
        <div><dt>{{ t('onlineExecution.snapshot') }}</dt><dd class="mono" :title="fullSelected?.task.manifestHash ?? local?.manifestHash">{{ fullSelected?.task.snapshotId ?? local?.snapshotId ?? t('onlineExecution.notPrepared') }} · {{ (fullSelected?.task.manifestHash ?? local?.manifestHash)?.slice(0, 12) }}</dd></div>
        <div><dt>{{ t('onlineExecution.dispatch') }}</dt><dd>{{ label(fullSelected?.task.dispatchKind) }}</dd></div>
        <div><dt>{{ t('onlineExecution.scriptTimeout') }}</dt><dd class="num">{{ recordedScriptTimeout ? recordedScriptTimeout + ' ms' : t('onlineExecution.notCollected') }}</dd></div>
        <div><dt>{{ t('onlineExecution.runtime') }}</dt><dd class="mono" :title="recordedRuntime">{{ recordedRuntime ? shortIdentity(recordedRuntime) : t('onlineExecution.notCollected') }}</dd></div>
        <div><dt>{{ t('onlineExecution.recordedPolicy') }}</dt><dd class="mono">{{ fullSelected?.task.policyVersion ?? t('onlineExecution.notCollected') }}</dd></div>
      </dl></details>
    </section>

    <section v-if="(report || local) && !(report?.reasonCode === 'local-run-cancelled' && !output)" class="exec-section" data-testid="online-execution-report">
      <header class="report-heading"><h4>{{ t(stressSelected ? "stressProtection.report" : output?.kind === "workflow" ? "wf.report.timeline" : "runRecords.caseResults") }}</h4><button v-if="reportOnly" class="exec-button exec-button-quiet" :aria-expanded="reportExpanded" data-testid="record-open-report" @click="reportExpanded = !reportExpanded">{{ t(reportExpanded ? "runImprovements.hideReport" : "runRecords.openReport") }}</button></header>
      <component :is="reportOnly && stressReport && reportExpanded ? StressOverlay : 'div'"
        v-bind="reportOnly && stressReport && reportExpanded ? { title: t('stressProtection.report'), wide: true, visible: !ai?.configDialogOpen && !(ai?.drawerOpen && ai.businessPurpose==='report-analysis') } : {}"
        @close="reportExpanded=false">
      <div ref="container" @click.capture="rememberFocus" v-show="!reportOnly || reportExpanded" class="report-body">
        <div class="exec-actions">
          <OnlineSuiteExport v-if="suiteExport" :execution="execution" :source="suiteExport" :active="reportVisible && (!reportOnly || reportExpanded)" />
          <button v-if="stressReport" class="exec-button" data-testid="online-stress-baseline-pin" @click="pinBaseline">{{ t('stressPresentation.pin') }}</button>
          <button v-if="reportOnly && reportExpanded && reportVisible && stressReport && !ai?.drawerOpen && !ai?.configDialogOpen
            && ai?.businessResult?.purpose==='report-analysis' && ai.reportReturnHost==='native' && ai.nativeReportOwner===analysisReasonId && ai.canReturnAnalysis()" class="exec-button" type="button"
            data-testid="ai-return-analysis" @click="ai.returnToAnalysis()">{{ locale.startsWith('en') ? 'Return to analysis' : '返回 AI 分析' }}</button>
          <button v-if="stressReport" class="exec-button" data-testid="online-stress-export" @click="exportStressHtml">{{ t('stressPresentation.export') }}</button>
          <template v-if="ai">
            <button class="exec-button" data-testid="ai-analyze-report" :disabled="ai.suggestLoading || !!analysisReason"
              :aria-describedby="analysisReason ? analysisReasonId : undefined" @click="analyzeReport">{{ t('ai.analyzeReport') }}</button>
            <span v-if="analysisReason" :id="analysisReasonId" class="hint" data-testid="ai-report-unavailable">{{ analysisReason }}</span>
          </template>
          <button v-if="reportOnly && shareSource" class="exec-button exec-button-quiet" data-testid="collaboration-publish-result" @click="emit('collaboration', {context: execution.context!, source:shareSource})">{{ t('collaboration.previewPublication') }}</button>
        </div>
        <section v-if="!stressReport || report?.reasonCode || (report?.processObservation && !stressSummary)" class="report-block">
          <h5 v-if="!stressReport && output?.kind!=='workflow'" class="section-title">{{ t('stressPresentation.conclusion') }}</h5>
          <p v-if="!stressReport && output?.kind!=='workflow'" class="verdict-line">{{ t('onlineExecution.verdict') }}: {{ logicalVerdict }} · {{ t('onlineExecution.requestFact') }}: {{ requestFact }}</p>
          <p v-if="report?.reasonCode" role="alert">{{ label(report.reasonCode) }}</p>
          <template v-if="output?.kind === 'failure'"><p role="alert">{{ t('onlineExecution.failureReason') }}: {{ output.error }}</p><ul v-if="output.result.warnings?.length" class="warning-list" :aria-label="t('onlineExecution.evidenceWarnings')"><li v-for="(warning, index) in output.result.warnings" :key="index">{{ warning }}</li></ul></template>
          <p v-if="!output">{{ t(stressSelected?'stressPresentation.reportIntegrityUnknown':'onlineExecution.incompleteReport') }}</p>
          <p v-if="stressSelected && !stressReport">{{ t('stressPresentation.unavailable') }} · {{ t('stressPresentation.partialFailure') }}</p>
          <StressExecutionSummaryView v-if="stressSummary && !stressReport" :execution="stressSummary" />
          <p v-if="report?.processObservation && !stressSummary" class="hint">{{ stressProcessObservationText(report.processObservation,locale) }}</p>
          <template v-if="output?.kind === 'stress-failure'"><p role="alert">{{ t('onlineExecution.failureReason') }}: {{ output.error }} · {{ t('onlineExecution.requestTotals', { started: output.requests.started, completed: output.requests.completed, exchanges: '—' }) }}</p><p class="hint">{{ t('stressPresentation.measurementPopulation') }} · {{ t('stressPresentation.lifecyclePopulation') }}</p></template>
        </section>
        <template v-if="output && output.kind !== 'stress-failure'">
          <section class="report-block">
            <template v-if="output.kind === 'debug'">
              <HistoryAssertions v-if="output.result.outcomes?.length" :outcomes="output.result.outcomes" failures-only />
              <ResponseViewer ref="debugView" :result="output.result" contract-failures-shown />
            </template>
            <WfResultDrawer ref="workflowView" :view-scope="position" v-else-if="output.kind === 'workflow'" :project-locator="projectLocator" @locate="emit('locate',$event)" :open="true" :result="output.result" :location="local || receipt?.location.kind === 'local' ? t('onlineExecution.local') : jobFacts?.agentName || receipt?.locationName || t('onlineExecution.agent')" embedded />
            <StressReportView v-else-if="output.kind === 'stress'" ref="stressView" :report="output.result" :execution="stressSummary" />
            <template v-else>
              <CaseEvidencePanel v-for="(attachment, i) in output.result?.containerEvidence" :key="'container-' + i" :evidence="attachment" />
              <h5 class="section-title">{{ t('runRecords.caseResults') }}</h5>
              <p>{{ t('onlineExecution.logicalTotals', units!.summary) }}</p>
              <p>{{ t('onlineExecution.requestTotals', { started: output.result.requestFacts?.requestStarted ?? '—', completed: output.result.requestFacts?.requestCompleted ?? '—', exchanges: output.result.requestFacts?.httpExchanges ?? '—' }) }}</p>
              <ul class="unit-list"><li v-for="(unit, index) in units!.invocations" :key="'invocation-' + index" class="unit-row" :data-tone="toneOf(unit.verdict)"><span :title="unit.workflowId">{{ t("reportPresentation.workflowKind") }} {{ index+1 }}</span> · {{ label(unit.verdict) }} <span v-if="unit.error" class="unit-error">{{ unit.error }}</span></li>
                <li v-for="(entry, index) in units!.diagnostics" :key="'diagnostic-' + index" class="unit-row" :data-tone="toneOf(entry.status)"><span :title="entry.entryId">{{ t("reportPresentation.suite") }} {{ index+1 }}</span> · {{ label(entry.status) }} <span v-if="entry.error" class="unit-error">{{ entry.error }}</span></li></ul>
              <ul ref="rawCases" class="unit-list"><li v-for="(row, index) in output.result.cases" :key="index" :data-result-row="index" class="unit-row" :data-tone="row.passed ? 'pass' : 'fail'">{{ row.apiName }} / {{ row.caseName }} · {{ label(row.passed ? 'passed' : 'failed') }} · <b class="num">{{ duration(row.durationMs) }} ms</b>
                <span v-if="row.enterpriseProtocol">{{row.enterpriseProtocol.id}} · {{row.enterpriseProtocol.version}} · {{row.enterpriseProtocol.operation}}</span>
                <span v-if="row.error" class="unit-error">{{ row.error }}</span><CaseEvidencePanel v-if="row.evidence" :api-name="row.apiName" :case-name="row.caseName" :evidence="row.evidence" v-bind="replayControls(row)" :inspect="inspectEvidence" @locate="emit('locate',$event)" />
                <button v-else disabled class="exec-button" :title="msg('notRecorded')">{{t('caseEvidence.locate')}} · {{msg("notRecorded")}}</button>
                <button type="button" v-if="ai" class="exec-button" data-testid="ai-select-observation"
                  :disabled="!observationAvailable(row)" @click="chooseObservation(row,index)">{{t('ai.selectObservation')}}</button>
                <small v-if="ai && !observationAvailable(row)">{{t(observationLocator(row) ? 'ai.errors.evidence-unavailable' : 'ai.observationLocatorMissing')}}</small>
              </li></ul>
            </template>
          </section>
          <section v-if="output.kind !== 'stress'" class="report-block">
            <h5 class="section-title">{{ t('stressReportUi.duration') }}</h5>
            <p class="num">{{ t('onlineExecution.startedAt') }}: {{ date(output.result.startedAt) }} · {{ t('onlineExecution.finishedAt') }}: {{ date(output.result.finishedAt) }}</p>
          </section>
        </template>
        <section v-if="baseline" class="report-block" data-testid="online-stress-comparison">
          <header class="section-head"><h5 class="section-title">{{ t('stressPresentation.baseline') }}</h5><button class="exec-button exec-button-quiet" @click="baseline=null">{{ t('stressPresentation.clear') }}</button></header>
          <p v-if="sameStressRun && !comparison" data-testid="stress-baseline-pinned">{{ t('stressPair.pinned') }}</p>
          <StressComparisonSources :sources="comparison?.core?.sources" />
          <p v-if="comparison && !comparison.directlyComparable">{{ t('stressPresentation.notComparable') }}</p>
          <ul class="reason-list"><li v-for="reason in comparison?.reasons" :key="reason">{{ t('stressPresentation.reasons.' + reason) }}</li></ul>
          <ul class="reason-list"><li v-for="reason in coreComparisonReasons" :key="reason">{{ coreComparisonReason(reason) }}</li></ul>
          <div v-if="comparison?.metrics" class="task-scroll"><table class="metric-table"><thead><tr><th>{{ t('stress.metricName') }}</th><th>{{ t('stress.workbench.baseline') }}</th><th>{{ t('stress.workbench.report') }}</th><th>{{ t('stressPair.absolute') }}</th><th>{{ t('stressPair.relative') }} (%)</th></tr></thead><tbody><tr v-for="(metric,key) in comparison.metrics" :key="key"><th>{{ metricName(key) }}</th><td>{{ metricValue(key,metric.base) }}</td><td>{{ metricValue(key,metric.candidate) }}</td><td>{{ key==='errorRate' && metric.absolute!==null?(metric.absolute*100).toFixed(2)+' '+t('stressPair.points'):metricValue(key,metric.absolute) }}</td><td>{{ metric.relative===null?t('stress.workbench.notComputable'):(metric.relative*100).toFixed(2)+'%' }}</td></tr></tbody></table></div>
        </section>
        <details class="raw-data" :key="selectionKey" @toggle="raw = ($event.target as HTMLDetailsElement).open"><summary>{{ t('onlineExecution.raw') }}</summary><textarea v-if="raw" class="raw-json" readonly :value="JSON.stringify(report ?? local, null, 2)" /></details>
      </div>
      </component>
    </section>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
/* —— 在线执行面板：灰画布上的白卡片 + 靛蓝强调 —— */
.execution{min-width:0;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-lg);box-shadow:var(--shadow-xs);padding:16px}
.record-mode{padding:0;border:0;border-radius:0;background:transparent;box-shadow:none}
h5{margin:0;font-size:var(--font-size-xs);font-weight:600;letter-spacing:.02em;color:var(--text-muted)}
.exec-section{margin-top:16px;padding-top:12px;border-top:1px solid var(--divider)}
.exec-section:first-of-type{border-top:0;padding-top:0;margin-top:12px}
.section-title{margin:0 0 8px}
.hint{margin:6px 0;color:var(--text-muted);font-size:var(--font-size-sm)}
.exec-warning{margin:8px 0;padding:8px 11px;border:1px solid var(--warn-border);border-left:3px solid var(--warn);border-radius:var(--radius-sm);background:var(--warn-weak);color:var(--warn);font-size:var(--font-size-sm)}
.exec-loading{display:flex;align-items:center;gap:6px;margin:8px 0;color:var(--text-muted);font-size:var(--font-size-sm)}
.spin{animation:panel-spin 1s linear infinite}
@keyframes panel-spin{to{transform:rotate(360deg)}}
.exec-details{margin:8px 0;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--subtle);padding:8px 10px}
.exec-details>summary{cursor:pointer;color:var(--text-muted);font-size:var(--font-size-sm);font-weight:600}
.exec-details>summary:hover{color:var(--text)}
.exec-details p{margin:6px 0;font-size:var(--font-size-sm);color:var(--text-secondary)}
.exec-details a{color:var(--accent);font-size:var(--font-size-sm)}
.plugin-list{list-style:none;margin:8px 0;padding:0;border:1px solid var(--border);border-radius:var(--radius-md);overflow:hidden}
.plugin-list li{display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--divider);font-size:var(--font-size-sm)}
.plugin-list li:last-child{border-bottom:0}
.plugin-name{font-weight:600}

/* —— 工具栏：标签在上、控件在下 —— */
.toolbar{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;justify-content:space-between}
.toolbar-fields{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end}
.toolbar-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.field{display:flex;flex-direction:column;gap:6px;min-width:0}
.field-label{color:var(--text-muted);font-size:var(--font-size-xs);font-weight:600}
.control{width:100%;min-width:0}
.toolbar .control{width:auto}
.toolbar select{max-width:320px}
.toolbar input[type=number]{width:112px}
.refresh-value{display:flex;align-items:center;gap:6px}
.unit{color:var(--text-muted);font-size:var(--font-size-xs)}

/* —— 按钮：主/次/危险三态 —— */
.exec-button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:28px;padding:4px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--control-bg);color:var(--text);font:inherit;font-size:var(--font-size-sm);font-weight:500;cursor:pointer;box-shadow:var(--shadow-xs);transition:background-color var(--dur-fast) var(--ease-std),border-color var(--dur-fast) var(--ease-std),color var(--dur-fast) var(--ease-std)}
.exec-button:hover:not(:disabled){border-color:var(--accent-border);background:var(--accent-weak);color:var(--accent)}
.exec-button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.exec-button:disabled{cursor:not-allowed;opacity:.5;box-shadow:none}
.exec-button-quiet{border-color:transparent;background:transparent;box-shadow:none;color:var(--accent)}
.exec-button-quiet:hover:not(:disabled){border-color:var(--accent-border);background:var(--accent-weak)}
.exec-button-danger{color:var(--fail);border-color:var(--fail-border);background:var(--fail-weak);box-shadow:none}
.exec-button-danger:hover:not(:disabled){border-color:var(--fail);background:var(--fail-weak);color:var(--fail)}
.exec-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}

/* —— 事实网格 —— */
.summary,.current-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:8px;margin:0}
.summary>div,.current-summary>div{min-width:0;background:var(--subtle);border:1px solid var(--border);border-radius:var(--radius-md);padding:8px 10px}
.summary dt,.current-summary dt{color:var(--text-muted);font-size:var(--font-size-xs)}
.summary dd,.current-summary dd{margin:4px 0 0;overflow-wrap:anywhere;font-weight:500}
.record-failure-text{color:var(--fail)}

/* —— 任务表 —— */
.task-scroll{overflow:auto;max-height:280px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--bg)}
.job-table{white-space:nowrap;font-size:var(--font-size-sm)}
.job-table th,.job-table td{padding:5px 10px;vertical-align:top}
.job-table thead th{position:sticky;top:0;z-index:1;background:var(--workbench-form-table-head)}
.job-table tbody tr:hover>td{background:var(--hover)}
.job-table tbody tr.is-selected>td{background:var(--accent-weak)}
.job-table tbody tr.is-selected>td:first-child{box-shadow:inset 3px 0 var(--accent)}
.job-table .job-target{min-width:180px}
.job-link{border:0;background:transparent;box-shadow:none;padding:0;min-height:0;color:var(--text);font-size:var(--font-size-sm);text-align:start}
.job-link:hover:not(:disabled){background:transparent;color:var(--accent)}
.job-kind{display:block;margin-top:2px;font-size:var(--font-size-xs)}
.job-note{font-size:var(--font-size-xs)}
.job-reason{margin:4px 0 0;color:var(--fail);font-size:var(--font-size-xs);white-space:normal}
.wait-reason{margin:4px 0 0;color:var(--warn);font-size:var(--font-size-xs);white-space:normal}
.wait-detail{margin:2px 0 0;color:var(--text-muted);font-size:var(--font-size-xs);white-space:normal}
.job-actions{text-align:end}

/* —— 报告区块：结论 → 请求/响应 → 断言/提取 → 耗时 —— */
.report-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}
.report-heading h4{margin:0;font-size:var(--font-size-lg);font-weight:600}
.report-body{display:flex;flex-direction:column;gap:12px;margin-top:10px}
.report-block{min-width:0}
.report-block>p{margin:4px 0}
.verdict-line{font-weight:600}
.section-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.warning-list{margin:6px 0;padding-left:18px;color:var(--text-secondary);font-size:var(--font-size-sm)}
.unit-list{list-style:none;margin:8px 0;padding:0;border:1px solid var(--border);border-radius:var(--radius-md);overflow:hidden}
.unit-row{padding:5px 10px;border-bottom:1px solid var(--divider);font-size:var(--font-size-sm);white-space:normal;overflow-wrap:anywhere}
.unit-row:last-child{border-bottom:0}
.unit-row:hover{background:var(--hover)}
.unit-row[data-tone=fail]{box-shadow:inset 2px 0 var(--fail)}
.unit-row[data-tone=pass]{box-shadow:inset 2px 0 var(--pass)}
.unit-row[data-tone=warn]{box-shadow:inset 2px 0 var(--warn)}
.unit-row[data-tone=accent]{box-shadow:inset 2px 0 var(--accent)}
.unit-error{color:var(--fail)}
.reason-list{margin:6px 0;padding-left:18px;color:var(--text-secondary);font-size:var(--font-size-sm)}
.metric-table{white-space:nowrap;font-size:var(--font-size-sm)}
.metric-table th,.metric-table td{padding:5px 10px}
.metric-table thead th{position:sticky;top:0;background:var(--workbench-form-table-head)}
.metric-table tbody th{text-align:start;font-weight:500;color:var(--text)}
.raw-json{width:100%;height:220px;resize:vertical;font-family:var(--font-mono);font-size:var(--font-size-sm);line-height:1.6;background:var(--workbench-code);border:1px solid var(--border);border-radius:var(--radius-xs);padding:10px 12px}

/* —— 记录模式：面板嵌在记录详情卡片内，不再套卡片 —— */
.record-mode .summary{display:block;margin:10px 0}
.record-mode .summary>div{display:grid;grid-template-columns:minmax(max-content,34%) minmax(0,1fr);align-items:baseline;gap:10px;border:0;border-bottom:1px solid var(--divider);border-radius:0;padding:5px 4px;background:transparent}
.record-mode .summary dt{color:var(--text-muted)}
.record-mode .summary dd{margin:0}
.record-mode .record-failure{margin:10px 0;font-size:14px;color:var(--fail);font-weight:600}
.record-mode .exec-section{margin-top:12px;padding-top:10px}
.record-mode .current-summary{display:grid}
</style>
