<script setup lang="ts">
import RecordFilters from "../RecordFilters.vue";
import { matchesRecord, clearRecordFilters, timestamp } from "../../execution/recordFilters.js";
import { debugVerdict } from "../../execution/debugVerdict.js";
import { computed, nextTick, onBeforeUnmount, provide, ref, watch } from "vue";
import { InboxOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import { isFullOnlineJob, type OnlineExecutionContext, type OnlineJob } from "../../../../shared/online/execution.js";
import type { CollaborationResultSource } from "../../../../shared/online/collaboration.js";
import type { NotificationEvent, ScheduleOccurrence } from "@apitern/execution/contract";
import type { createOnlineStore } from "../../stores/online.js";
import type { createOnlineProjectAdapter } from "../../stores/onlineProjectAdapter.js";
import type { NotificationPosition, OnlineRunPane } from "../../stores/onlineSchedules.js";
import { useWorkbenchPosition, workbenchPositionKey } from "../../stores/workbenchPosition.js";
import type { RunRecord } from "../../stores/onlineExecution.js";
import type { AiStore } from "../../stores/ai.js";
import { recordTime, useHistoryReadMessage, useRecordMessages } from "../../execution/recordMessages.js";
import { jobRecordFacts, shortRecordId } from "../../execution/recordFacts.js";
import StressFleetStatus from "./StressFleetStatus.vue";
import RunWorkbench from "../RunWorkbench.vue";
import OnlineRunLaunch from "./OnlineRunLaunch.vue";
import { onlineStressMessages } from "./onlineStressMessages.js";
import type { SuiteRowTarget } from "../../execution/onlineSuiteReplay.js";
import { hasCaseDraft } from "../../execution/savedCaseGuard.js";
import { onlineExecutionLocationIssue } from "../../onlineExecutionLocation.js";
import OnlineExecutionPanel from "./OnlineExecutionPanel.vue";
import OnlineSchedulesPanel from "./OnlineSchedulesPanel.vue";
import OnlineNotificationsPanel from "./OnlineNotificationsPanel.vue";
const props = withDefaults(defineProps<{ online: ReturnType<typeof createOnlineStore>; adapter: ReturnType<typeof createOnlineProjectAdapter>;
  ai?: AiStore; readOnly?: boolean; dirtyStressPlanId?: string | null; pane: OnlineRunPane; active?: boolean; reportError: (e: unknown) => void;
  openProject?: (workspaceId: string, projectId: string) => Promise<boolean> }>(), { active: true });
const emit = defineEmits<{ locate: [identity: import("@apitern/core").EvidenceIdentity]; "update:pane": [pane: OnlineRunPane]; "stress-plan": [id: string, runId: string]; collaboration: [v: {context: OnlineExecutionContext; source: CollaborationResultSource}] }>();
const { t: stressMessage } = useI18n({ useScope: "local", messages: onlineStressMessages });
const { t, te, locale } = useI18n();
const msg = useRecordMessages();
function unavailableRecord(error: unknown) { return error instanceof Error && error.message === "run-record-unavailable"; }
const e = computed(() => props.online.execution), schedules = computed(() => props.online.schedules);
const scopesMatch = (a?: OnlineExecutionContext | null,b?: OnlineExecutionContext | null) => !!a && !!b && a.serverId === b.serverId && a.ownerId === b.ownerId && a.scope.workspaceId === b.scope.workspaceId && a.scope.groupId === b.scope.groupId && a.scope.projectId === b.scope.projectId;
const sameMember = (a: OnlineExecutionContext,b?: OnlineExecutionContext | null) => !!b && a.serverId === b.serverId && a.ownerId === b.ownerId && a.scope.workspaceId === b.scope.workspaceId;
const position = ref<"schedules" | null>(null), issue = ref(""), list = ref<HTMLElement>();
const loading = computed(() => e.value.listLoading);
let listRead = 0;
let intent = 0;
const workbench = useWorkbenchPosition(() => JSON.stringify(e.value.context));
provide(workbenchPositionKey, workbench);
const hideDetail = computed({ get: () => workbench.value.recordListOnly, set: value => { workbench.value.recordListOnly = value; } });
const selected = computed(() => e.value.resultSelection);
const selectedJob = computed(() => selected.value?.kind === "agent" && "job" in selected.value ? selected.value.job : undefined);
const jobKey = (j: Pick<OnlineJob,"agentId"|"jobId"|"executionId">) => [j.agentId,j.jobId,j.executionId].join("/");
const selectedKey = computed(() => selectedJob.value ? jobKey(selectedJob.value) : selected.value && "runId" in selected.value ? selected.value.runId : "");
function code(value?: string) {
  if (value === "aborted" || value === "cancelled") return t("wf.report.stopped");
  if (!value) return msg("notRecorded");
  if (value === "stress") return t("run.kindStress");
  for (const ns of ["onlineExecution.states", "stress.workbench.verdict", "executionLabels", "caseResults"]) if (te(ns + "." + value)) return t(ns + "." + value);
  return value;
}
function go(pane: OnlineRunPane, revealing = false) { workbench.value.revealingRecord = revealing; issue.value = ""; intent++; emit("update:pane", pane); }
watch(() => [props.active, e.value.context, e.value.visible, props.pane, schedules.value.selected], () => { intent++; issue.value = ""; }, { flush: "sync" });
watch(() => e.value.context, () => { position.value = null; });
watch(() => props.active, active => {
  if (active) return;
  schedules.value.navigationIntent++;
  schedules.value.returnTo = null; schedules.value.restorePosition = null; schedules.value.paneRequest = null;
}, { flush: "sync" });
watch(() => schedules.value.paneRequest, request => {
  if (request && props.active && scopesMatch(e.value.context, request.context)) { hideDetail.value = false; emit("update:pane", request.pane); }
}, { immediate: true, flush: "post" });
onBeforeUnmount(() => { intent++; });
type Row = { key: string; job?: OnlineJob; run?: RunRecord; name: string; targetId?: string; position: string; kind?: string; trial?: boolean; time?: string | number; orderTime?:string|number; timeKind?: "started" | "finished" | "submitted"; state: string; tone?: string; verdict?: string; elapsedMs?: number };
function toneOf(value: string | undefined) {
  if (!value) return "";
  if (["connected","available","applied","passed","released","archived"].includes(value)) return "pass";
  if (["disconnected","revoked","rejected","failed"].includes(value)) return "fail";
  if (["stale","not-accepting","runtime-missing","restart-required","cancel-requested","cancel-confirmed","retained","pending","uncertain","timed-out","interrupted","aborted","cancelled","no-data","incomplete","not-started"].includes(value)) return "warn";
  if (["running","preparing","queued","started","awaiting"].includes(value)) return "accent";
  return "";
}
function elapsedMs(started?: unknown, finished?: unknown) {
  const from = typeof started === "number" ? started : typeof started === "string" ? Date.parse(started) : NaN;
  const to = typeof finished === "number" ? finished : typeof finished === "string" ? Date.parse(finished) : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return undefined;
  return to - from;
}
function outputElapsed(output: unknown) {
  if (!output || typeof output !== "object") return undefined;
  const kind = (output as { kind?: string }).kind;
  if (!kind || kind === "stress-failure") return undefined;
  const result = (output as { result?: { startedAt?: unknown; finishedAt?: unknown } }).result;
  return elapsedMs(result?.startedAt, result?.finishedAt);
}
function formatElapsed(value: number) { return value < 1000 ? Math.round(value) + " ms" : (value / 1000).toFixed(2) + " s"; }
const rows = computed(() => {
  const result: Row[] = [], seen = new Set<string>();
  function addJob(job: OnlineJob, receipt?: RunRecord) {
    const key = jobKey(job); if (seen.has(key)) return; seen.add(key);
    const full = isFullOnlineJob(job) ? job : undefined;
    const target = full?.task.target;
    const report = selectedKey.value === key && full?.reportState === "archived" && e.value.report?.executionId === job.executionId ? e.value.report : undefined;
    const snapshot = full && jobRecordFacts(full, e.value.view);
    const facts = full && report ? jobRecordFacts(full, e.value.view, report) : snapshot;
    const number = "#" + shortRecordId(job.jobId);
    const recordedAgent = facts?.agentName || (receipt?.agentRef?.agentId === job.agentId ? receipt?.locationName : undefined);
    const currentAgent = e.value.agents?.agents.find(agent => agent.id === job.agentId);
    const agentName = recordedAgent || (currentAgent ? t("runRecords.currentName", { name: currentAgent.name }) : "#" + shortRecordId(job.agentId));
    const part=target?.kind==="stress" && target.plan.partition;
    const row=target?.kind==="suite" && target.rerun ? target.rerun.suiteRow ?? target.rerun.rowIndex
      : target?.kind==="debug" && target.invocation.mode==="case" ? target.invocation.rowIndex : receipt?.target.rowIndex;
    const label=receipt?.restoredStress ? t("runRecords.currentName", { name: receipt.targetName })
      : target?.kind === "stress" ? receipt?.targetName || (facts?.targetName && t("stressHistory.similar", { name: facts.targetName }))
      : facts?.targetName || receipt?.targetName;
    const name=part ? [label || (locale.value.startsWith("en") ? "Multi-agent run" : "多机压测"),(part.index+1)+"/"+part.count].join(" · ") : row===undefined ? label : [label,t("quality.oneRow",{n:row+1})].filter(Boolean).join(" · ");
    result.push({ key, job, run: receipt, name: full ? name || code(full.task.target.kind) + " " + number : number,
      targetId: facts?.targetId, position: t("onlineExecution.agent") + " · " + agentName, kind: target?.kind,
      trial: receipt?.target.stressTrial || facts?.trial,
      orderTime: receipt?.submittedAt ?? snapshot?.startedAt ?? snapshot?.finishedAt,
      time: receipt?.submittedAt ?? snapshot?.startedAt ?? snapshot?.finishedAt ?? facts?.startedAt ?? facts?.finishedAt,
      timeKind: receipt?.submittedAt !== undefined ? "submitted" : snapshot?.startedAt !== undefined ? "started" : snapshot?.finishedAt !== undefined ? "finished" : facts?.startedAt !== undefined ? "started" : facts?.finishedAt !== undefined ? "finished" : undefined,
      state: code(job.state), tone: toneOf(job.state), elapsedMs: elapsedMs(facts?.startedAt, facts?.finishedAt), verdict: full && typeof full.summary?.verdict === "string" ? full.summary.verdict : report?.verdict });
  }
  for (const receipt of e.value.submissions) {
    if (receipt.agentRef && !receipt.job) continue;
    if (receipt.job) { const job = e.value.jobs.find(j => jobKey(j) === jobKey(receipt.job!)); if (job) addJob(job, receipt); continue; }
    const local = receipt.result?.output;
    const position = receipt.location.kind === "local" ? t("onlineExecution.local") : t("onlineExecution.agent") + " · " + (receipt.locationName || "#" + shortRecordId(receipt.location.agentId));
    result.push({key:receipt.runId,run:receipt,name:[receipt.targetName || code(receipt.target.kind) + " #" + shortRecordId(receipt.runId), receipt.target.rowIndex===undefined?"":t("quality.oneRow",{n:receipt.target.rowIndex+1})].filter(Boolean).join(" · "),position,kind:receipt.target.kind,time:receipt.submittedAt,timeKind:"submitted",
      trial: receipt.target.stressTrial || (local?.kind === "stress" && local.result.load.trial),
      state:local || receipt.localReport ? code("ended") : receipt.stopRequested ? t(receipt.pending ? "wf.control.stopping" : "wf.report.stopUnknown") : receipt.pending ? msg("awaiting") : msg("uncertain"),
      tone:local || receipt.localReport ? "" : receipt.pending ? "accent" : "warn",
      elapsedMs:outputElapsed(local),
      verdict:local?.kind === "failure" || local?.kind === "stress-failure" ? "failed" : local?.kind === "stress" ? local.result.verdict.status :
        local?.kind === "debug" ? debugVerdict(local.result) :
        local ? (local.kind === "suite" ? local.result.suite?.verdict : local.result.verdict) : receipt.localReport?.verdict });
  }
  const groupReceipt = (job: OnlineJob) => e.value.submissions.find(run => run.fleetJobs?.some(peer => jobKey(peer) === jobKey(job)));
  e.value.jobs.forEach(job => addJob(job, groupReceipt(job)));
  if (selectedJob.value) addJob(selectedJob.value, groupReceipt(selectedJob.value));
  return result.sort((a,b)=>timestamp(b.job ? b.orderTime : b.time)-timestamp(a.job ? a.orderTime : a.time));
});
const facet = (row:Row)=>({ kind:row.kind ? code(row.kind) : "", location:row.position, state:row.state, verdict:code(row.verdict), time:row.time });
const visible = computed(()=>rows.value.filter(row=>matchesRecord(workbench.value,facet(row),[row.name,row.key,row.targetId])));
const inspecting = computed(() => !!selected.value && !hideDetail.value);
const errorOnly = computed(() => !selected.value && !!e.value.error);
// A filtered-out report stays mounted. Only publish the list issue here if
// the execution panel is hidden or already showing a different error.
const listMessage = useHistoryReadMessage();
const hiddenListError = computed(() => {
  const error = e.value.listError;
  if (!error || ((errorOnly.value || inspecting.value) && e.value.error === error)) return "";
  return listMessage(error, e.value.historyReadKind);
});
const listOnly = computed(() => !inspecting.value && !errorOnly.value && (loading.value || !visible.value.length));
const showEmpty = computed(() => !loading.value && !inspecting.value && !issue.value && !errorOnly.value && !hiddenListError.value &&
  !e.value.busy && !visible.value.length);
async function earlier() {
  // The store retains any current failure with the list and clears it on retry.
  try { await e.value.loadEarlier(); } catch { /* keep unrelated report errors intact */ }
}
watch(visible,items=>{
  if (props.pane==="records" && selectedKey.value && !hideDetail.value && rows.value.some(row=>row.key===selectedKey.value)
    && !items.some(row=>row.key===selectedKey.value)) { workbench.value.onlineRecord=null; hideDetail.value=true; }
});
const selectedRow = computed(() => rows.value.find(row => row.key === selectedKey.value));
const stressReceipt = computed(() => selectedRow.value?.run?.target.kind === "stress" ? selectedRow.value.run : undefined);
const linkedPlan = computed(() => {
  const matches = e.value.confirmedProject()?.stressPlans?.filter(plan => plan.id === stressReceipt.value?.target.stressPlanId);
  return !e.value.projectAccessLost && matches?.length === 1 ? matches[0] : undefined;
});
const selectedLocal = computed(() => {
  const row = selectedRow.value?.run;
  return props.active && props.pane === "records" && !hideDetail.value && row?.location.kind === "local" ? row : undefined;
});
async function recoverLocal(run: RunRecord) {
  if (run.pending || run.result || !scopesMatch(run.context, e.value.context)) return;
  try { await e.value.selectSubmission(run.runId); }
  catch { if (selectedLocal.value === run) issue.value = msg("unavailable"); }
}
watch(() => [selectedLocal.value?.runId, selectedLocal.value?.pending] as const, ([id, pending], [previous, wasPending]) => {
  const run = selectedLocal.value;
  if (run && id === previous && wasPending && !pending && !run.localReport) void recoverLocal(run);
});
async function refreshRecords(recover = false) {
  const run = recover && selectedLocal.value, read = ++listRead;
  await e.value.refresh();
  if (read === listRead && run && selectedLocal.value === run) await recoverLocal(run);
}
watch(() => [props.active && props.pane === "records" && e.value.visible ? e.value.context : null, hideDetail.value] as const,
  ([owner, returned], previous) => {
    if (!owner) listRead++;
    else if (owner !== previous?.[0] || returned && !previous?.[1]) void refreshRecords();
  }, { immediate: true, flush: "post" });
async function cancelRow(row: Row) {
  const context = e.value.context;
  try {
    if (row.job?.canCancel && row.job.state !== "ended" && row.job.cancelState !== "requested") await e.value.cancel(row.job);
    else if (row.run?.location.kind === "local" && row.run.runId === e.value.activeLocalRunId) await e.value.cancelLocal();
  } catch (error) { if (scopesMatch(context,e.value.context)) props.reportError(error); }
}
watch(() => [props.pane,e.value.context,props.active,loading.value, hideDetail.value] as const, async () => {
  if (props.pane !== "records" || !props.active || loading.value) return;
  const offset=workbench.value.recordScrollTop;
  await nextTick();
  if (list.value) {
    list.value.scrollTop = offset;
    if(hideDetail.value) list.value.querySelector<HTMLElement>('[aria-current="true"] .record-link')?.focus({preventScroll:true});
  }
}, {immediate:true});
function unavailableSelection() {
  workbench.value.onlineRecord = null;
  hideDetail.value = true;
  issue.value = msg("unavailable");
}
function pinAgentJob(runId: string) {
  const saved = workbench.value.onlineRecord, job = selectedJob.value;
  if (!saved || !("runId" in saved) || saved.runId !== runId || !job || hideDetail.value
      || !props.active || props.pane !== "records" || !e.value.visible || e.value.projectAccessLost) return false;
  const run = e.value.submissions.find(item => item.runId === runId);
  if (!run?.agentRef || !scopesMatch(run.context,e.value.context) || jobKey(run.agentRef) !== jobKey(job)) return false;
  workbench.value.onlineRecord = { ...run.agentRef };
  return true;
}
async function inspectSubmission(id: string) {
  const saved = workbench.value.onlineRecord;
  await e.value.selectSubmission(id);
  if (saved === workbench.value.onlineRecord) pinAgentJob(id);
}
async function choose(row: Row) {
  schedules.value.navigationIntent++;
  workbench.value.onlineRecord = row.job ? { jobId: row.job.jobId, executionId: row.job.executionId, agentId: row.job.agentId }
    : row.run ? { runId: row.run.runId } : null;
  const n = ++intent; hideDetail.value = false; issue.value = "";
  const live = () => intent === n && props.active && e.value.visible;
  try { if (row.job) await e.value.inspect(row.job, live); else if (row.run) await inspectSubmission(row.run.runId); }
  catch (err) {
    if (!live()) return;
    if (!selected.value || unavailableRecord(err)) unavailableSelection();
    else issue.value = err instanceof Error ? err.message : String(err);
  }
}
// Explicit selections already read archived reports through inspect(). Only follow
// a submission acknowledgement or a later transition to archived for the same row.
async function followArchive(job: OnlineJob) {
  const execution = e.value, context = execution.context, saved = workbench.value.onlineRecord, n = intent;
  const key = jobKey(job);
  const current = () => n === intent && e.value === execution && execution.context === context && execution.visible
    && props.active && props.pane === "records" && !hideDetail.value && workbench.value.onlineRecord === saved;
  if (!context || !current() || execution.projectAccessLost || !saved || "runId" in saved || jobKey(saved) !== key
      || selectedKey.value !== key || !isFullOnlineJob(job) || job.reportState !== "archived" || execution.report?.executionId === job.executionId) return;
  const authorized = execution.captureHistoryAccess(job.jobId);
  const report = await execution.readAgentArchive(job).catch(() => undefined);
  if (!current()) return;
  // A denied read may already have removed this selection in the store.
  if (!selected.value && !authorized()) return unavailableSelection();
  const active = selectedJob.value;
  if (!active || jobKey(active) !== key || !isFullOnlineJob(active) || active.reportState !== "archived") return;
  if (report && authorized()) execution.report = report;
  else issue.value = msg("unavailable");
}
watch(() => {
  const selection = selected.value;
  if (selection?.kind !== "agent") return;
  if ("runId" in selection) {
    const receipt = e.value.submissions.find(run => run.runId === selection.runId);
    return receipt?.pending ? { key: selection.runId, state: "submitting" } : undefined;
  }
  const job = selection.job;
  return { key: jobKey(job), state: isFullOnlineJob(job) ? job.reportState : "status" };
}, (state, previous) => {
  const job = selectedJob.value;
  if (!state || !job) return;
  const acknowledged = previous?.state === "submitting" && pinAgentJob(previous.key);
  if (state.state === "archived" && (acknowledged || previous?.key === state.key && previous.state !== "archived"))
    void followArchive(job);
});
async function replaySuiteRow(target: SuiteRowTarget, id: import("@apitern/core").EvidenceIdentity) {
  const execution = e.value, adapter = props.adapter, loc = id.locator;
  const project = execution.view?.project;
  const original = target.rerun, suite = project?.suites?.find(item => item.id === target.suiteId);
  if (!props.active || props.pane !== "records" || !execution.visible || props.readOnly || !loc || !project || !suite
      || project.id !== original.projectId || execution.projectAccessLost || execution.hasProjectUpdates
      || (execution.environmentId ?? suite.environmentId) !== original.environmentId) throw Error(msg("unavailable"));
  const locationIssue = onlineExecutionLocationIssue(execution);
  if (locationIssue) throw Error(te(locationIssue) ? t(locationIssue) : msg("unavailable"));
  if (execution.running) throw Error(t("onlineExecution.runInProgress"));
  if (execution.dirty || adapter.testing.dirty ||
      hasCaseDraft(adapter.editor, adapter.cases, adapter.editorRoot(), { ...adapter.locator(), ...loc, folderIds: [...loc.folderIds] }, loc))
    throw Error(t("wf.unsaved"));
  const source = selectedRow.value, context = execution.context, owner = workbench.value;
  const authorized = execution.captureHistoryAccess(source?.job?.jobId ?? source?.run?.runId);
  const {onlineRecord, recordQuery, recordKind, recordLocation, recordFilter, recordFrom, recordTo} = owner;
  const previous = execution.submissions[0];
  const launched = execution.run(target);
  const fresh = execution.submissions[0];
  if (!fresh || fresh === previous || fresh.target.suiteSourceRunId !== original.sourceRunId) return launched;
  const n = ++intent;
  issue.value = "";
  clearRecordFilters(owner);
  owner.onlineRecord = { runId: fresh.runId };
  hideDetail.value = false;
  const pinned = owner.onlineRecord;
  const current = () => intent === n && props.active && props.pane === "records" && e.value === execution && execution.visible
    && context === execution.context && workbench.value === owner && !hideDetail.value;
  try { await launched; }
  catch (error) {
    // Only a preparation refusal retracts this receipt. Transport errors retain
    // an uncertain submission, which must stay selected and must not be retried.
    if (!current() || owner.onlineRecord !== pinned || selected.value || execution.submissions.includes(fresh)) throw error;
    const [reason, ...paths] = fresh.error.split(": ");
    const key = "onlineExecution.reasons." + reason;
    issue.value = [te(key) ? t(key) : t("onlineExecution.reasons.preparation-failed"), ...paths].join(" ");
    if (execution.error === fresh.error) execution.error = "";
    if (!(owner.recordQuery || owner.recordKind || owner.recordLocation || owner.recordFilter || owner.recordFrom || owner.recordTo))
      Object.assign(owner, {recordQuery, recordKind, recordLocation, recordFilter, recordFrom, recordTo});
    owner.onlineRecord = onlineRecord;
    const restoring = () => current() && owner.onlineRecord === onlineRecord && (!selected.value || selectedKey.value === source?.key);
    try {
      if (!context || !source || !authorized()) throw Error();
      if (source.job) await execution.inspectJobStatus(context,source.job,{intentCurrent:restoring,deferSelection:true});
      else if (source.run?.result || source.run?.localReport) await execution.selectSubmission(source.run.runId);
      else throw Error();
    } catch {
      if (restoring()) { owner.onlineRecord = null; hideDetail.value = true; issue.value += " " + msg("unavailable"); }
    }
    return;
  }
}
async function inspectLaunch(id?: string) {
  clearRecordFilters(workbench.value);
  workbench.value.onlineRecord = id ? { runId: id } : null;
  go("records", true); await nextTick(); hideDetail.value = false;
  const saved = workbench.value.onlineRecord;
  if (id) try { await inspectSubmission(id); } catch (err) {
    if (saved !== workbench.value.onlineRecord || !props.active || props.pane !== "records" || !e.value.visible || hideDetail.value) return;
    if (!selected.value || unavailableRecord(err)) unavailableSelection();
    else props.reportError(err);
  }
}
async function original(ctx: OnlineExecutionContext, jobId: string, executionId: string, live: () => boolean) {
  const authorized = e.value.captureHistoryAccess(jobId);
  const ref = await schedules.value.originalJob(ctx, jobId, executionId);
  if (!live()) return false;
  if (!authorized()) throw new Error("run-record-unavailable");
  if (ref.jobId !== jobId || ref.executionId !== executionId) throw new Error("fixed-input-mismatch");
  if (!await e.value.inspectJobStatus(ctx,ref,{intentCurrent:live,deferSelection:true}) || !live()) return false;
  clearRecordFilters(workbench.value);
  workbench.value.onlineRecord = { jobId, executionId, agentId:ref.agentId };
  return true;
}
async function scheduleReport(row: ScheduleOccurrence) {
  const ctx=e.value.context, plan=schedules.value.selected;
  if (!ctx || !plan || !row.jobId || !row.executionId || row.scheduleId!==plan.id || row.projectId!==ctx.scope.projectId || row.workspaceId!==ctx.scope.workspaceId) return;
  const n=++intent, live=() => n===intent && scopesMatch(ctx,e.value.context) && e.value.visible && props.active && props.pane==="schedules";
  try { if(await original(ctx,row.jobId,row.executionId,live)) { position.value="schedules"; hideDetail.value=false; go("records", true); } }
  catch(err) { if(live()) { issue.value=msg("unavailable"); if (!unavailableRecord(err)) props.reportError(err); } }
}
async function switchProject(source: OnlineExecutionContext, projectId: string) {
  if (!sameMember(source,e.value.context)) return false;
  if (e.value.context?.scope.projectId !== projectId && !await props.openProject?.(source.scope.workspaceId,projectId)) return false;
  return sameMember(source,e.value.context) && e.value.context?.scope.projectId === projectId && e.value.visible;
}
async function notification(event: NotificationEvent, dest: "schedules"|"records", pos: NotificationPosition) {
  const ctx = e.value.context, store = schedules.value;
  if (!ctx || event.workspaceId !== ctx.scope.workspaceId || (dest==="records" && (!event.jobId || !event.executionId))) return;
  const n=++store.navigationIntent;
  store.returnTo={ context:ctx, position:pos, targetProjectId:event.projectId,
    destination:dest==="schedules" ? {scheduleId:event.scheduleId} : {jobId:event.jobId!,executionId:event.executionId!} };
  try {
    if (!await switchProject(ctx,event.projectId)) throw new Error(msg("unavailable"));
    if (n !== store.navigationIntent) return;
    const target=e.value.context!, version=store.contextVersion;
    const live=() => n===store.navigationIntent && version===store.contextVersion && scopesMatch(target,e.value.context) && e.value.visible;
    if (dest==="records" && event.jobId && event.executionId) {
      if (!await original(target,event.jobId,event.executionId,live)) return;
    } else if (dest==="schedules") workbench.value.scheduleId=event.scheduleId;
    store.paneRequest={ context:target,pane:dest }; await nextTick(); await nextTick();
    if (!live()) return;
    if (dest==="schedules") { await store.inspect(event.scheduleId); if (live() && !store.selected) throw new Error(msg("unavailable")); }

  } catch(err) {
    if (n!==store.navigationIntent) return;
    if (e.value.context?.scope.projectId === event.projectId && !scopesMatch(ctx,e.value.context)) {
      try { await switchProject(ctx,ctx.scope.projectId); } catch { /* Show the issue in the remaining accessible project. */ }
    }
    if (n!==store.navigationIntent) return;
    store.error="linked-record-unavailable";
    e.value.error=err instanceof Error && !unavailableRecord(err) ? err.message : msg("unavailable");
    if (scopesMatch(ctx,e.value.context) && e.value.visible) {
      store.restorePosition={ ...pos, unavailable:true };
      store.paneRequest={context:ctx,pane:"notifications"};
      store.returnTo=null;
    }
  }
}
watch(() => props.active && props.pane === "records" && e.value.visible && !e.value.busy && !e.value.projectAccessLost
  ? JSON.stringify([e.value.context,workbench.value.recordRestore]) : "", async (identity, _, cleanup) => {
  const owner = identity && JSON.stringify(e.value.context);
  const saved = workbench.value.onlineRecord, context = e.value.context;
  if (!owner || !saved || !context || schedules.value.returnTo || schedules.value.paneRequest) return;
  if (workbench.value.revealingRecord) { workbench.value.revealingRecord = false; return; }
  let current = true;
  cleanup(() => { current = false; });
  const live = () => current && workbench.value.onlineRecord === saved && owner === JSON.stringify(e.value.context);
  try {
    if ("runId" in saved) {
      if (!e.value.submissions.some(run => run.runId === saved.runId)) throw new Error(msg("unavailable"));
      await inspectSubmission(saved.runId);
    } else {
      await e.value.inspectJobStatus(context,saved,{intentCurrent:live});
    }
  } catch {
    if (!live()) return;
    unavailableSelection();
    e.value.resultSelection = null; e.value.selectedJobId = ""; e.value.report = null; e.value.localResult = null;
  }
}, { immediate: true, flush: "post" });
const canReturn = computed(() => { const ref=schedules.value.returnTo, ctx=e.value.context; return ref && sameMember(ref.context,ctx) && (ctx?.scope.projectId===ref.targetProjectId || scopesMatch(ref.context,ctx)) && props.pane!=="notifications"; });
async function backToNotification() {
  const store=schedules.value, ref=store.returnTo;
  if (!ref) return;
  const n=++store.navigationIntent;
  try {
    const opened = await switchProject(ref.context,ref.context.scope.projectId);
    if (n!==store.navigationIntent) return;
    if (!opened) { issue.value=msg("unavailable"); return; }
    store.restorePosition=ref.position; store.paneRequest={context:ref.context,pane:"notifications"}; store.returnTo=null;
  } catch { if (n===store.navigationIntent) issue.value=msg("unavailable"); }
}
defineExpose({ canReturn, backToNotification });
function changePane(pane: OnlineRunPane) { schedules.value.navigationIntent++; schedules.value.returnTo=null; schedules.value.paneRequest=null; position.value=null; go(pane); }
function returnList() { workbench.value.onlineRecord = null; hideDetail.value=true; nextTick(() => list.value?.querySelector<HTMLElement>('[aria-current="true"] .record-link')?.focus()); }
const dirty = computed(() => props.adapter.editor.dirty || props.adapter.testing.dirty || props.adapter.workflowDesign.dirty || props.online.editorDirty);
</script>
<template>
  <RunWorkbench online :pane="pane" data-testid="online-run-host" @navigate="changePane">
    <p v-if="issue" role="alert">{{ issue }}</p>
    <OnlineRunLaunch v-if="pane==='launch'" :execution="e" :adapter="adapter" :read-only="readOnly" :dirty-stress-plan-id="dirtyStressPlanId" :report-error="reportError" @records="inspectLaunch" />
    <div v-show="pane==='records'" class="records-layout" :class="{ inspecting, 'list-only': listOnly, 'record-error-only': errorOnly }" data-testid="online-run-records"><aside ref="list" class="record-list" @scroll="!loading && (workbench.recordScrollTop = ($event.currentTarget as HTMLElement).scrollTop)">
      <header class="record-heading"><h2>{{ t('runImprovements.records') }}</h2><div class="record-tools">
        <button :aria-label="t('onlineExecution.refreshNow')" @click="refreshRecords(true)">{{ msg("refresh") }}</button>
        <details class="list-settings"><summary>{{ t('runRecords.settings') }}</summary><div><p>{{ msg("recent") }}</p><p>{{ msg("session") }}</p>
          <label>{{ t("onlineExecution.refresh") }} <input type="number" min="1" max="2147483647" :value="e.statusRefreshMs" @change="event => { try {e.setRefreshMs(Number((event.target as HTMLInputElement).value))} catch(err){reportError(err)} }" /> ms</label></div></details>
      </div></header>
      <RecordFilters :position="workbench" :items="rows.map(facet)" online />
      <p v-if="loading" class="record-loading" role="status">{{ t('onlineExecution.loading') }}</p>
      <p v-else-if="hiddenListError" class="record-issue" role="alert">{{ hiddenListError }}</p>
      <div v-else-if="showEmpty && !rows.length" class="record-empty">
        <span class="empty-icon" aria-hidden="true"><InboxOutlined /></span>
        <p>{{ msg("noRecords") }}</p>
        <button class="record-primary" @click="changePane('launch')">{{ msg("launch") }}</button>
      </div>
      <p v-else-if="showEmpty">{{ t("testPresentation.noMatches") }}</p>
      <table v-if="!loading && visible.length" class="record-table"><thead><tr><th>{{ t('onlineExecution.task') }}</th><th>{{ t('runRecords.time') }} · UTC</th><th>{{ t('stressReportUi.duration') }}</th><th>{{ t('runRecords.status') }}</th><th>{{ t('runRecords.conclusion') }}</th><th>{{ t('onlineExecution.actions') }}</th></tr></thead>
        <tbody><tr v-for="row in visible" :key="row.key" class="record-row" :aria-current="row.key===selectedKey" :data-record="row.key" @click="choose(row)">
          <th scope="row"><button class="record-link" :title="[row.name,row.job?.jobId ?? row.run?.runId,row.targetId].filter(Boolean).join(' · ')" @click.stop="choose(row)"><strong v-if="row.trial">{{ t("stressTrust.trial") }} · </strong>{{ row.name }}</button><span class="record-location" :title="row.position">{{ row.position }}</span></th>
          <td class="record-time">
            <time v-if="row.time != null && Number.isFinite(new Date(row.time).getTime())" :title="recordTime(row.time,locale)" :datetime="String(row.time)">
              <span v-if="row.timeKind" class="record-time-kind">{{ msg(row.timeKind) }}</span>{{ recordTime(row.time,locale,true) }}<span class="record-time-zone" aria-hidden="true">&nbsp;UTC</span>
            </time>
            <template v-else>{{ msg('notRecorded') }}</template>
          </td>
          <td class="record-elapsed num">{{ row.elapsedMs === undefined ? '—' : formatElapsed(row.elapsedMs) }}</td>
          <td><span class="pill" :class="row.tone ? 'pill-' + row.tone : ''">{{ row.state }}</span></td>
          <td><span v-if="row.verdict" class="verdict" :data-verdict="row.verdict">{{ code(row.verdict) }}</span><template v-else>—</template></td>
          <td class="record-row-actions"><button v-if="row.job?.canCancel && row.job.state !== 'ended'" :disabled="row.job.cancelState === 'requested'" @click.stop="cancelRow(row)">{{ isFullOnlineJob(row.job) && row.job.task.target.kind==='stress' && row.job.task.target.plan.partition ? (locale.startsWith('en') ? 'Stop group' : '停止整组') : t('onlineExecution.cancel') }}</button>
            <button v-else-if="row.run?.runId === e.activeLocalRunId && e.activeLocalRunId" @click.stop="cancelRow(row)">{{ t('onlineExecution.cancel') }}</button>
            <button v-else class="view-record" @click.stop="choose(row)">{{ t('runRecords.details') }}</button></td>
        </tr></tbody>
      </table>
      <button v-if="e.olderCursor" data-testid="records-more" :disabled="loading || e.loadingOlder" @click="earlier">{{ t("runImprovements.earlier") }}</button>
    </aside><article v-show="!listOnly" class="record-detail">
      <button v-if="selected && !selectedRow && !hideDetail" class="record-back" @click="returnList">{{msg("back")}}</button>
      <header v-if="selectedRow && !hideDetail" class="record-heading"><h2 :title="selectedRow.targetId">{{ selectedRow.name }}</h2>
        <span v-if="selectedRow.trial" class="pill pill-warn">{{ t("stressTrust.trial") }}</span>
        <span v-if="selectedRow.kind === 'stress' && !linkedPlan">{{ t("stressHistory.unbound") }}</span>
        <template v-if="stressReceipt">
          <span v-if="stressReceipt.target.stressVersion">{{ stressMessage("saved", { version: stressReceipt.target.stressVersion }) }}</span>
          <button v-if="linkedPlan" class="record-back" data-testid="online-record-back-plan" @click="emit('stress-plan', linkedPlan.id, stressReceipt.runId)">{{ stressMessage("back") }}</button>
        </template>
        <span v-if="selectedRow.verdict" class="verdict" :data-verdict="selectedRow.verdict">{{ code(selectedRow.verdict) }}</span>
        <button class="record-back" @click="returnList">{{ msg("back") }}</button></header>
      <StressFleetStatus v-if="!hideDetail && selectedJob && pane==='records'" :execution="e" :job="selectedJob" />
      <p v-if="!inspecting && !listOnly && !errorOnly">{{ msg("pick") }}</p><OnlineExecutionPanel :suite-replay="readOnly ? undefined : replaySuiteRow" :report-visible="active && pane==='records' && inspecting" :project-locator="e.project && e.context && !e.projectAccessLost ? adapter.locator() : undefined" @locate="emit('locate',$event)" v-show="inspecting || errorOnly" :execution="e" report-only :ai="ai" @collaboration="emit('collaboration',$event)" />
    </article></div>
    <OnlineSchedulesPanel v-if="pane==='schedules'" :execution="e" :schedules="schedules" :draft-dirty="dirty" @report="scheduleReport" />
    <OnlineNotificationsPanel v-if="pane==='notifications'" :schedules="schedules" :jobs="e.jobs" @navigate="notification" />
  </RunWorkbench>
</template>
<style scoped src="../../styles/run-records.css"></style>
<style scoped>
.record-detail .record-heading { flex-wrap: wrap; overflow-wrap: anywhere; }
.return{border:0;background:transparent;padding:7px 10px;cursor:pointer;font:inherit}.return{align-self:flex-start;color:var(--accent)}input[type=number]{max-width:92px}.record-detail :deep(.execution){border:0;padding:8px 2px}.record-actions{align-items:baseline}
.record-location{display:block;margin-top:3px;color:var(--text-muted);font-size:12px;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.record-time-kind{display:inline-block;margin:0 6px 0 0;color:var(--text-muted);font-size:11px;font-weight:600}
.record-time{white-space:normal;color:var(--text-secondary);font-variant-numeric:tabular-nums}
.record-elapsed{white-space:normal;color:var(--text-secondary);font-variant-numeric:tabular-nums}
.record-row-actions{text-align:end}
/* 记录表列宽：任务 / 时间 / 耗时 / 状态 / 结论 / 操作 */
.record-table thead th:nth-child(1){width:26%}
.record-table thead th:nth-child(2){width:18%}
.record-table thead th:nth-child(3){width:9%}
.record-table thead th:nth-child(4){width:13%}
.record-table thead th:nth-child(5){width:13%}
.record-table thead th:nth-child(6){width:16%}
/* 状态胶囊：语义底色 + 深字 */
.record-table .pill{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 8px;border:1px solid var(--border);border-radius:var(--radius-full);background:var(--subtle);color:var(--text-muted);font-size:11px;font-weight:600;line-height:1;white-space:nowrap}
.record-table .pill-pass{color:var(--pass);background:var(--pass-weak);border-color:var(--pass-border)}
.record-table .pill-fail{color:var(--fail);background:var(--fail-weak);border-color:var(--fail-border)}
.record-table .pill-warn{color:var(--warn);background:var(--warn-weak);border-color:var(--warn-border)}
.record-table .pill-accent{color:var(--accent);background:var(--accent-weak);border-color:var(--accent-border)}
.record-table .verdict[data-verdict=timed-out],.record-table .verdict[data-verdict=interrupted],.record-table .verdict[data-verdict=incomplete],.record-table .verdict[data-verdict=no-data],.record-table .verdict[data-verdict=cancelled]{color:var(--warn);background:var(--warn-weak);border-color:var(--warn-border)}
.record-empty .anticon{line-height:1}
</style>
