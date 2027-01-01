<script lang="ts">
import type { WorkflowRunResult } from "@apitern/core";
import type { OnlineWorkflowAnalysis } from "../stores/navigationReports.js";
export type { OnlineWorkflowAnalysis };
type ReportFocus = { test?: string; step?: string; index: number };
type ReportPosition = { expanded: Set<string>; scroll:number; advanced:boolean; limit:number; focus?:ReportFocus };
const positions = new WeakMap<object, Map<string,ReportPosition>>();
</script>
<script setup lang="ts">
import { useReportGuard } from "../ai/reportGuard.js";
import { computed, nextTick, onBeforeUnmount, ref, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Drawer as ADrawer } from "ant-design-vue";
import { CheckOutlined, ClockCircleOutlined, CloseOutlined, DesktopOutlined, DownOutlined, GlobalOutlined, RightOutlined, UpOutlined, MinusOutlined } from "@ant-design/icons-vue";
import type { CaseOutcome, EvidenceIdentity, WorkflowTraceEvent } from "@apitern/core";
import type { AiEvidence } from "@apitern/core";
import { focusReportTarget, reportCaseIndex } from "../ai/evidenceNavigation.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { EvidenceTarget } from "../../../shared/testing.js";
import { workflowCaseRows, workflowToRunResult } from "@apitern/core/workflow/adapter";
import { assertionFailure, failureReason, terminalRow, workflowReport, type Step } from "../wf/workflowReport.js";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";
import WfReportSteps from "./WfReportSteps.vue";
import "../styles/workflow-report.css";

const props = defineProps<{
  open: boolean;
  result: (WorkflowRunResult & { archiveFile?: string; archiveDigest?: string }) | null;
  projectLocator?: ProjectLocator | null;
  onlineAnalysis?: OnlineWorkflowAnalysis;
  embedded?: boolean;
  viewScope?: object;
  location?: string;
  issue?: string;
  ai?: import("../stores/ai.js").AiStore;
  inspect?: (identity: EvidenceIdentity) => Promise<EvidenceTarget>;
  rerun?: (identity: EvidenceIdentity, previewDigest?:string) => Promise<unknown>;
  disabled?: boolean;
}>();
const emit = defineEmits<{ "after-open":[open:boolean]; close: []; locate: [identity: EvidenceIdentity] }>();
const { t, te } = useI18n();
const guardReport = useReportGuard([() => props.result, () => props.open, () => JSON.stringify([props.projectLocator, props.onlineAnalysis])]);
function analyzeReport() {
  const displayed = props.result, project = props.projectLocator;
  const target = props.onlineAnalysis ?? (project ? {
    source: { kind: 'local' as const, project },
    ...(displayed?.archiveFile ? { report: { kind: 'run' as const, file: displayed.archiveFile,
      archiveDigest: displayed.archiveDigest, workflowId: displayed.workflowId, invocationId: displayed.invocationId } } : {}),
  } : null);
  if (!displayed || !target || !props.ai || !props.open) return;
  const key = JSON.stringify([project, props.onlineAnalysis]);
  const current = guardReport(() => props.result === displayed && props.open && JSON.stringify([props.projectLocator, props.onlineAnalysis]) === key);
  void props.ai.prepareReportAnalysis({ ...target, displayed, isCurrent: current,
    canLocateEvidence: (evidence, authorised) => !!evidenceStep(evidence,authorised),
    locateEvidence: (evidence, authorised) => {
      if (!current()) return;
      if (revealEvidence(evidence,authorised) && props.ai) props.ai.drawerOpen = false;
    } });
}

const root = ref<HTMLElement>();
const expanded = ref(new Set<string>());
const advanced = ref(false);
const report = computed(() => props.result && workflowReport(props.result));
const blocker = computed(() => report.value?.blocker);
const assertion = computed(() => blocker.value && !blocker.value.node.recoveredError && blocker.value.node.failureKind === "assertion"
  ? assertionFailure(terminalRow(blocker.value)) : undefined);
const expandable = computed(() => report.value?.all.filter(item=>item.expandable) ?? []);
const allOpen = computed(() => expandable.value.every(item => expanded.value.has(item.key)));
const protocol = computed(() => props.result?.requestFacts ?? props.result?.report?.requestFacts);
const trace = computed(() => props.result?.trace ?? props.result?.report?.trace);
const traceLimit = ref(100);
const started = computed(() => {
  const date = new Date(props.result?.startedAt ?? "");
  if (!Number.isFinite(date.valueOf())) return "";
  const offset = new Intl.DateTimeFormat("en", { timeZoneName:"shortOffset" }).formatToParts(date)
    .find(part=>part.type==="timeZoneName")?.value.replace("GMT","UTC");
  const local = new Date(date.getTime() - date.getTimezoneOffset()*60000);
  return local.toISOString().slice(0,-1).replace("T"," ") + " " + offset;
});
function label(code?: string) {
  if (!code) return "";
  if (["user-abort","aborted","cancelled"].includes(code)) return t("wf.report.stopped");
  return te("executionLabels."+code) ? t("executionLabels."+code) : code;
}
function toggle(key:string) {
  if (expanded.value.has(key)) expanded.value.delete(key);
  else expanded.value.add(key);
}
function toggleAll() {
  const opening = !allOpen.value;
  for (const item of expandable.value) {
    if (opening) expanded.value.add(item.key);
    else expanded.value.delete(item.key);
  }
}
function positionKey(result:WorkflowRunResult) {
  return toRaw(result.invocationId && props.viewScope ? props.viewScope : result);
}
function identity(result:WorkflowRunResult) {
  const project = props.projectLocator;
  return JSON.stringify([project?.workspaceId, project?.groupId, project?.projectId, result.workflowId, result.invocationId]);
}
let focusIndex: ReportFocus | undefined;
function candidates(test?: string, step?: string) {
  return Array.from(root.value?.querySelectorAll("button") ?? []).filter(button =>
    button.dataset.testid === test && button.closest<HTMLElement>("[data-step]")?.dataset.step === step);
}
function rememberFocus(event:Event) {
  const button = (event.target as Element).closest("button");
  if (!button || !root.value) return;
  const test = button.dataset.testid, step = button.closest<HTMLElement>("[data-step]")?.dataset.step;
  focusIndex = { test, step, index: candidates(test,step).indexOf(button) };
}
function position(result:WorkflowRunResult) {
  return positions.get(positionKey(result))?.get(identity(result));
}
function remember(result = props.result) {
  const body = props.embedded ? root.value?.closest(".record-detail,.report-body") : root.value?.closest(".ant-drawer-body");
  if (!result || !root.value || (props.embedded && !props.viewScope)) return;
  if (!props.embedded && !body?.getClientRects().length && position(result) && !body?.scrollTop) return;
  const scope = positionKey(result), index = positions.get(scope) ?? new Map<string,ReportPosition>();
  index.delete(identity(result));
  index.set(identity(result), {expanded:new Set(expanded.value),scroll:body?.scrollTop ?? 0,
    advanced:advanced.value,limit:traceLimit.value,focus:focusIndex});
  if (index.size>60) index.delete(index.keys().next().value!);
  positions.set(scope,index);
}
function restore() {
  if (!props.open || !props.result) return;
  const previous = position(props.result);
  focusIndex = previous?.focus;
  expanded.value = previous?.expanded ?? new Set(expandable.value.filter(item=>item.blocking).map(item=>item.key));
  advanced.value = previous?.advanced ?? false;
  traceLimit.value = previous?.limit ?? 100;
  void nextTick(restoreScroll);
}
function restoreScroll() {
  const body = root.value?.closest(".ant-drawer-body");
  if (focusIndex !== undefined && props.open) {
    const focus = candidates(focusIndex.test, focusIndex.step)[focusIndex.index];
    for (let el = focus?.parentElement; el && el !== root.value; el = el.parentElement) {
      if (el instanceof HTMLDetailsElement) el.open = true;
    }
    focus?.focus({preventScroll:true});
  }
  if (body && props.open && props.result && !props.embedded) {
    body.scrollTop = position(props.result)?.scroll ?? 0;
  }
}
watch(root, restoreScroll, {flush:"post"});
function afterOpen(open:boolean) {
  // At mount the portal may still be hidden and its scroll range zero.
  if (open && (focusIndex !== undefined || !root.value?.closest(".ant-drawer-body")?.scrollTop)) restoreScroll();
  // The portal can return focus to the navigation trigger after its transition.
  // Repeat only if no one has moved on to another control.
  const result = props.result, target = focusIndex;
  if (open && target && !props.embedded) void nextTick(() => window.requestAnimationFrame?.(() => {
    const current = document.activeElement;
    if (props.open && props.result === result && target === focusIndex && (!current || current === document.body ||
      current.closest(".travel") || current.matches(".ant-drawer-content-wrapper, .ant-drawer"))) restoreScroll();
  }));
  emit("after-open",open);
}
watch(() => [props.result,props.open] as const, (_,last) => {
  if (last?.[1]) remember(last[0]);
  restore();
},{immediate:true,flush:"pre"});
onBeforeUnmount(()=>{ if(props.open) remember(); });
function revealFailure() {
  for (const step of expandable.value) if (step.blocking) expanded.value.add(step.key);
  void nextTick(() => {
    const target = root.value?.querySelector<HTMLElement>('[data-step="'+blocker.value?.key+'"]');
    target?.scrollIntoView?.({block:"center"});
    target?.querySelector<HTMLElement>("button")?.focus({preventScroll:true});
  });
}
function locate(step:Step, row?:CaseOutcome) {
  if (!props.projectLocator) return;
  const {node,flow} = step;
  const identity = row?.evidence?.identity;
  remember();
  emit("locate", { ...identity, projectId:props.projectLocator.projectId,
    definitionRevision:identity?.definitionRevision ?? props.result?.definitionRevision ?? "",
    invocationId:node.invocationId ?? flow.invocationId ?? row?.invocationId ?? identity?.invocationId,
    parentInvocationId:flow.parentInvocationId ?? identity?.parentInvocationId,
    invocationPath:flow.invocationPath ?? identity?.invocationPath,
    nodeVisitId:node.nodeVisitId ?? row?.nodeVisitId ?? identity?.nodeVisitId,
    attempt:row?.attempt ?? identity?.attempt ?? node.attempt, workflowId:flow.workflowId, nodeId:node.nodeId,
    locator:row?.locator ?? identity?.locator, rowIndex:row?.row ?? identity?.rowIndex });
}
function eventStep(event:WorkflowTraceEvent) {
  return event.nodeVisitId && report.value?.visits.get(event.nodeVisitId) ||
    report.value?.all.find(s=>s.node.nodeId===event.nodeId && s.flow.invocationId===event.invocationId);
}
const actualRows=computed(()=>props.result?.report?.cases??(props.result?workflowCaseRows(props.result):[]));
// The Core adapter assigns entryId from nodeId on native outcomes. Compare
// against that projection but keep the original row object for step ownership.
const projectedRows=computed(()=>props.result?.report?.cases??(props.result?workflowToRunResult(props.result).cases:[]));
function evidenceStep(evidence: AiEvidence,authorised:readonly AiEvidence[] = []) {
  if (evidence.purpose!=="report-analysis" || evidence.state !== "collected") return;
  if(evidence.kind!=="trace-event"){
    const index=reportCaseIndex(evidence,authorised,projectedRows.value);
    if(index===undefined)return;
    const row=actualRows.value[index];
    if(!row?.nodeVisitId)return;
    // Core de-duplicates equivalent rows and fills missing node IDs by
    // shallow copy. Count logical owners before checking the original row.
    const id=row.evidence?.identity;
    const attempt=row.attempt??1;
    const matches=report.value?.all.flatMap(step=>step.rows.filter(r=>
      r.nodeVisitId===row.nodeVisitId && (r.attempt??1)===attempt &&
      r.apiId===row.apiId && r.caseId===row.caseId && r.scope===row.scope &&
      r.row===row.row && r.suiteRow===row.suiteRow
    ).map(source=>({step,source})));
    if(matches?.length!==1)return;
    const {step,source}=matches[0]!;
    if(source!==row && (source.nodeId!==undefined || source.assertions!==row.assertions || source.evidence!==row.evidence))return;
    const conflict=(...ids:(string|undefined)[])=>new Set(ids.filter(v=>v!==undefined)).size>1;
    if(conflict(step.node.nodeId,row.nodeId,id?.nodeId)
      ||conflict(step.node.nodeVisitId,row.nodeVisitId,id?.nodeVisitId)
      ||conflict(step.node.invocationId,step.flow.invocationId,row.invocationId,id?.invocationId)
      ||(id?.attempt!==undefined && id.attempt!==attempt))return;
    const ordinal=step.rows.filter(r=>(r.attempt??1)===attempt).indexOf(source);
    return {step,attempt,ordinal};
  }
  const approved=authorised.find(item=>item.id===evidence.id && item.kind===evidence.kind &&
    item.purpose===evidence.purpose && item.state==="collected" && item.location===evidence.location);
  if (!approved?.value || typeof approved.value !== "object") return;
  const match = /^trace\.events\[(\d+)\]$/.exec(evidence.location);
  const row = match && trace.value?.events[Number(match[1])];
  if (!row || !row.nodeVisitId) return;
  const projected=approved.value as Partial<WorkflowTraceEvent>;
  if(projected.nodeVisitId!==row.nodeVisitId || projected.nodeId!==row.nodeId ||
    projected.invocationId!==row.invocationId || projected.attempt!==row.attempt || projected.type!==row.type)return;
  const owners=report.value?.all.filter(item=>item.node.nodeVisitId===row.nodeVisitId &&
    (row.nodeId===undefined || row.nodeId===item.node.nodeId) &&
    (item.node.invocationId??item.flow.invocationId)===row.invocationId);
  if(owners?.length===1)return {step:owners[0]!,attempt:row.attempt,ordinal:undefined};
}
function revealEvidence(evidence: AiEvidence,authorised:readonly AiEvidence[] = []) {
  const selected=evidenceStep(evidence,authorised);
  if (!selected) return false;
  const {step,attempt,ordinal}=selected;
  const source = props.result;
  expandable.value.forEach(parent => {
    if(step===parent || step.key.startsWith(parent.key+"c") || step.key.startsWith(parent.key+"p"))expanded.value.add(parent.key);
  });
  if(attempt!==undefined && ordinal!==undefined)expanded.value.add(step.key+"-"+attempt+"-"+ordinal);
  void nextTick(() => {
    if (!props.open || source !== props.result) return;
    const target = Array.from(root.value?.querySelectorAll<HTMLElement>("[data-step]") ?? []).find(item => item.dataset.step === step.key);
    const attemptRow=attempt!==undefined?Array.from(target?.querySelectorAll<HTMLElement>("[data-ai-attempt]")??[])
      .find(node=>node.closest("[data-step]")===target && node.dataset.aiAttempt===String(attempt)
        && (ordinal===undefined||node.dataset.aiOrdinal===String(ordinal))):undefined;
    if (target) focusReportTarget(attemptRow??target);
  });
  return true;
}
defineExpose({ evidenceStep, revealEvidence });
function eventText(event:WorkflowTraceEvent) {
  const step = eventStep(event), path = event.invocationPath?.at(-1);
  const iteration = event.iteration ?? path?.iteration;
  return [step?.node.label || (step ? t("wf.control.kinds."+step.node.kind) : ""),
    (event.branchId || path?.branchId) && t("wf.report.branch",{n:event.branchId || path?.branchId}),
    iteration !== undefined && t("wf.control.iteration",{n:iteration+1}),
    event.attempt && (step?.attempts ?? 0)>1 && t("wf.control.attempt",{n:event.attempt}),
    label(event.type),event.delayMs !== undefined && event.delayMs+" ms",label(event.state),label(event.cause),event.message].filter(Boolean).join(" · ");
}
</script>

<template>
  <component :is="embedded ? 'section' : ADrawer" class="wf-result" :open="open" :title="t('wf.resultTitle')"
    width="min(920px, 95vw)" :body-style="embedded ? undefined : {padding:0}" :data-testid="embedded ? 'wf-invocation-'+result?.invocationId : 'wf-result-drawer'"
    :autofocus="focusIndex === undefined" @after-open-change="afterOpen" @close="emit('close')">
    <div v-if="result && report" ref="root" class="wf-report" @click.capture="rememberFocus" :class="{ 'wf-embedded': embedded }">
      <div class="aw-main">
        <div class="aw-title">
          <h1>{{ result.workflowName }}</h1>
          <span class="aw-status" :class="{'aw-fail':report.verdict==='failed','aw-stopped':report.verdict==='aborted'}" data-testid="wf-logical-verdict">
            <CheckOutlined v-if="report.verdict==='passed'"/><CloseOutlined v-else-if="report.verdict==='failed'"/><MinusOutlined v-else/>{{ label(report.verdict) }}
          </span>
          <button v-if="ai && (onlineAnalysis || projectLocator)" class="aw-link aw-case" data-testid="ai-analyze-report" :disabled="ai.suggestLoading" @click="analyzeReport">{{ t('ai.analyzeReport') }}</button>
        </div>
        <div class="aw-meta">
          <span v-if="started" class="aw-row"><ClockCircleOutlined/>{{ started }}</span>
          <template v-if="result.environmentName!==undefined"><i v-if="started"/><span class="aw-row"><GlobalOutlined/>{{ result.environmentName || t('wf.envNone') }}</span></template>
          <template v-if="location"><i v-if="started || result.environmentName!==undefined"/><span class="aw-row"><DesktopOutlined/>{{ location }}</span></template>
        </div>
        <dl class="aw-metrics" data-testid="wf-stats">
          <div class="aw-metric"><dt>{{ t("wf.report.duration") }}</dt><dd><b>{{ report.elapsed ?? "—" }}</b><template v-if="report.elapsed!==undefined">ms</template></dd></div>
          <div class="aw-metric"><dt>{{ t("wf.report.nodes") }}</dt><dd><b>{{ report.steps.length }}</b>
            <span v-for="item in report.counts" :key="item.state" class="aw-tally" :class="{'aw-wrong':item.state==='failed' && report.verdict!=='aborted','aw-off':item.state==='noop'||item.state==='skipped'||item.state==='failed'&&report.verdict==='aborted'}">{{ item.n }} {{ item.state==="failed" && report.verdict==="aborted" ? t("wf.report.stopped") : label(item.state) }}</span>
          </dd></div>
          <div class="aw-metric"><dt>{{ t(protocol && protocol.httpExchanges!==protocol.requestStarted ? "wf.report.exchanges" : "wf.report.http") }}</dt><dd><b>{{ report.http ?? t("wf.report.notKnown") }}</b><template v-if="report.http!==undefined">{{ t("wf.report.times") }}</template></dd></div>
          <div class="aw-metric"><dt>{{ t("wf.report.retries") }}</dt><dd><b>{{ report.retries }}</b>{{ t("wf.report.times") }}</dd></div>
        </dl>
        <div class="aw-counts">
          <span>{{ t("wf.report.rows") }} {{ report.rowCount }}</span>
          <span v-if="protocol">{{ t("wf.report.requestCounts",{ started:protocol.requestStarted, completed:protocol.requestCompleted }) }}</span>
        </div>
        <div v-if="blocker" class="aw-warning" data-testid="wf-failure">
          <span class="aw-icon aw-error"><CloseOutlined/></span>
          <div>
            <strong><template v-if="report.steps.length>1">{{ t("wf.report.step",{n:blocker.rootStep}) }} · </template>{{ blocker.node.label || t("wf.control.kinds."+blocker.node.kind) }} · {{ failureReason(blocker,t) }}</strong>
            <span v-if="assertion && assertion.expected!==undefined">{{ t("wf.report.expected") }} <b>{{ assertion.expected }}</b></span>
            <span v-if="assertion && assertion.actual!==undefined">{{ t("wf.report.actual") }} <b class="aw-badtext">{{ assertion.actual }}</b></span>
          </div>
          <button v-if="report.steps.length>1 || blocker.flow!==result" class="aw-link aw-case" @click="revealFailure">{{ t('wf.report.view') }}</button>
        </div>
        <a-alert v-if="issue" type="warning" :message="issue" class="aw-alert" role="alert"/>
        <a-alert v-if="result.warnings.length" type="warning" class="aw-alert" data-testid="wf-result-warnings" :message="result.warnings.join(' · ')"/>
        <div class="aw-list-title">
          <h2>{{ t("wf.report.steps") }}</h2>
          <button v-if="expandable.length" class="aw-small" data-testid="wf-expand-all" @click="toggleAll">
            <span class="aw-fold"><UpOutlined/><DownOutlined/></span>{{ t(allOpen?"wf.report.collapse":"wf.report.expand") }}
          </button>
        </div>
        <WfReportSteps :steps="report.steps" :expanded="expanded" :can-locate="!!projectLocator" :mode="result.reportingMode"
          :inspect="inspect" :rerun="rerun" :disabled="disabled" @target="emit('locate',$event)" @toggle="toggle" @locate="locate"/>
        <details v-for="(attachment,i) in result.report?.containerEvidence" :key="i">
          <summary>{{ t("wf.report.container") }} · {{ i+1 }}</summary>
          <CaseEvidencePanel :evidence="attachment"/>
        </details>
        <section class="aw-advanced">
          <button class="aw-toggle" :aria-expanded="advanced" @click="advanced=!advanced"><RightOutlined class="aw-i"/>{{ t("wf.report.advanced") }}</button>
          <div v-if="advanced" class="aw-details">
            <dl class="aw-detailgrid">
              <template v-if="result.reportingMode"><dt>{{ t('wf.control.mode') }}</dt><dd>{{ label(result.reportingMode) }}</dd></template>
              <template v-if="result.invocationId"><dt>{{ t("wf.control.invocation") }}</dt><dd>{{ result.invocationId }}</dd></template>
            </dl>
            <p v-if="result.report?.evidenceOmitted">{{ t("wf.report.omitted") }}</p>
            <div v-if="trace" class="aw-trace">
              <h3>{{ t("wf.control.trace") }} · {{ trace.totalEvents }}</h3>
              <p v-if="trace.truncated">{{ t('wf.control.truncated',{shown:trace.events.length,total:trace.totalEvents}) }}</p>
              <ol>
                <li v-for="(event,i) in trace.events.slice(0,traceLimit)" :key="i">
                  <span>{{ i+1 }}</span>
                  <button v-if="projectLocator && eventStep(event)" class="aw-link" @click="locate(eventStep(event)!)">{{ eventText(event) }}</button>
                  <span v-else>{{ eventText(event) }}</span>
                </li>
              </ol>
              <button v-if="traceLimit<trace.events.length" class="aw-link" @click="traceLimit+=100">{{ t('wf.report.more') }}</button>
            </div>
            <details>
              <summary>{{ t("wf.control.visit") }}</summary>
              <p v-for="step in report.all" :key="step.key">{{ [step.flow.workflowName,step.node.label || t('wf.control.kinds.'+step.node.kind),step.node.nodeId,step.flow.invocationId,step.node.nodeVisitId,step.node.primaryError?.code,step.node.error].filter(Boolean).join(" · ") }}</p>
            </details>
          </div>
        </section>
      </div>
    </div>
  </component>
</template>
