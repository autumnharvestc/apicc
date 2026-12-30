import type { ContractCollection, ContractFolder, ContractProject, DebugInvocation, DebugResult } from "@apitern/core";
import { z } from "zod";
import type { FullOnlineJob, OnlineLocalResult, OnlineProjectView, OnlineReport } from "../../../shared/online/execution.js";
import { matchesStressTrial } from "../../../shared/stressTrial.js";
import { apiLocatorKey, sameProjectLocator } from "../wf/wfBindings.js";

type Output = OnlineLocalResult["output"];
type Target = FullOnlineJob["task"]["target"];
const recordedTimestamp = z.iso.datetime();

// Persisted workflow entries carry a message, not the structured cancellation cause.
// Translate only exact engine messages. Keep the original row for technical details.
const workflowMessages = new Map([
  ["This operation was aborted", "wf.checks.cancel"],
  ["Invocation cancelled", "wf.checks.cancel"],
  ["Invocation cancelled before execution", "wf.checks.cancel"],
  ["Workflow user abort", "wf.checks.cancel"],
  ["Workflow root timeout", "wf.cause.root-timeout"],
  ["Workflow node-timeout", "wf.cause.node-timeout"],
  ["Workflow invocation-timeout", "wf.cause.invocation-timeout"],
  ["Workflow handler-timeout", "wf.cause.handler-timeout"],
  ["Workflow cleanup-timeout", "wf.cause.cleanup-timeout"],
  ["Workflow OR branch superseded", "wf.cause.or-superseded"],
  ["Workflow node visit limit exceeded", "wf.cause.limit"],
]);

export function workflowFailure(
  row: { error?: string; label?: string; nodeKind?: string; failureKind?: string } | undefined,
  t: (key: string) => string,
) {
  if (!row?.error) return undefined;
  const key = row.error === "Workflow assertion failed" && (row.nodeKind === "assert" || row.failureKind === "assertion")
    ? "runRecords.workflowAssertion" : workflowMessages.get(row.error);
  const reason = key ? t(key) : row.error;
  return row.label ? `${row.label} · ${reason}` : reason;
}

export function shortRecordId(value: string) {
  return value.length > 14 ? value.slice(0, 6) + "…" + value.slice(-4) : value;
}

function targetFacts(task: FullOnlineJob["task"], project?: ContractProject, output?: Output, trial = false) {
  const target = task.target;
  if (target.kind === "workflow") {
    const name = output?.kind === "workflow" && output.result.workflowId === target.workflowId ? output.result.workflowName : undefined;
    return { id: target.workflowId, name: name || project?.workflows.find(w => w.id === target.workflowId)?.name };
  }
  if (target.kind === "suite") {
    const name = output?.kind === "suite" && output.result.collectionId === target.suiteId ? output.result.collectionName : undefined;
    return { id: target.suiteId, name: name || project?.suites?.find(s => s.id === target.suiteId)?.name };
  }
  if (target.kind === "stress") {
    const submitted = JSON.stringify(target.plan);
    const plans = project?.stressPlans?.filter(item => trial ? matchesStressTrial(target.plan, item.plan) : JSON.stringify(item.plan) === submitted);
    return { name: plans?.length === 1 ? plans[0]?.name : undefined };
  }
  return debugTargetFacts(target.invocation, task.scope, project, output);
}

export function debugTargetFacts(invocation: DebugInvocation, scope: FullOnlineJob["task"]["scope"], project?: ContractProject, output?: Output) {
  if (invocation.mode === "free") {
    if (!invocation.copyLabel) return {};
    return {name: output?.kind==="debug" ? output.result.outcomes[0]?.apiName : invocation.copyLabel};
  }
  const locator = invocation.locator;
  if (invocation.mode === "case" && apiLocatorKey(locator) !== apiLocatorKey(invocation.case)) return {};
  let container: ContractCollection | ContractFolder | undefined;
  if (project?.id === locator.projectId && scope.workspaceId === locator.workspaceId && scope.groupId === locator.groupId) {
    container = project.collections.find(item => item.id === locator.collectionId);
    for (const folderId of locator.folderIds) container = container?.folders.find(folder => folder.id === folderId);
  }
  const api = container?.apis.find(item => item.contract.id === locator.apiId);
  const outcome = output?.kind === "debug" ? output.result.outcomes.find(item => item.identityAvailable !== false && item.apiId === locator.apiId && (invocation.mode !== "case" || item.caseId === invocation.case.caseId)) : undefined;
  return invocation.mode === "case"
    ? { id: invocation.case.caseId, name: [outcome?.apiName || api?.contract.metadata.name, outcome?.caseName || api?.cases.find(item => item.id === invocation.case.caseId && item.scope === invocation.case.scope)?.name].filter(Boolean).join(" / ") || undefined }
    : { id: locator.apiId, name: outcome?.apiName || api?.contract.metadata.name };
}

export function outputEnvironment(output?: Output) {
  if (output?.kind === "debug") return { id: output.result.environmentId, name: output.result.run.envName };
  if (output?.kind === "stress") return { id: output.result.environmentId ?? undefined };
  const report = output?.kind === "workflow" ? output.result.report : output?.kind === "suite" || output?.kind === "failure" ? output.result : undefined;
  return { id: report?.suite?.environmentId ?? report?.executionIdentity?.environmentId, name: report?.envName };
}

function matchesDebug(invocation: DebugInvocation, result: DebugResult) {
  const { source, replay } = result;
  if (result.identityAvailable === false || result.mode !== invocation.mode || replay.mode !== invocation.mode) return false;
  if (invocation.mode === "free") {
    return source.sourceKind === "free" && source.draftId === invocation.draftId && sameProjectLocator(source.project, invocation.project)
      && replay.mode === "free" && (!replay.draftId || replay.draftId === invocation.draftId) && (!replay.project || sameProjectLocator(replay.project,invocation.project));
  }
  if (source.sourceKind !== "asset" || apiLocatorKey(source.locator) !== apiLocatorKey(invocation.locator)) return false;
  if (invocation.mode === "request") return replay.mode === "request" && (!replay.locator || apiLocatorKey(replay.locator) === apiLocatorKey(invocation.locator));
  return replay.mode === "case" && invocation.rowIndex === replay.rowIndex && replay.identityAvailable !== false && !!replay.case
    && replay.case.caseId === invocation.case.caseId && replay.case.scope === invocation.case.scope
    && apiLocatorKey(replay.case) === apiLocatorKey(invocation.case) && apiLocatorKey(invocation.case) === apiLocatorKey(invocation.locator);
}

function matchesTarget(target: Target, output: Output) {
  if (output.kind === "failure") return target.kind !== "debug" && output.targetKind === target.kind;
  if (output.kind === "stress-failure") return target.kind === "stress";
  if (output.kind === "workflow") return target.kind === "workflow" && output.result.workflowId === target.workflowId;
  if (output.kind === "suite") return target.kind === "suite" && output.result.collectionId === target.suiteId;
  if (output.kind === "debug") return target.kind === "debug" && matchesDebug(target.invocation,output.result);
  return target.kind === output.kind;
}

export function isAgentStressTrial(job: FullOnlineJob): boolean {
  return job.task.target.kind === "stress" && !!(job.stressTrial || job.stressMetadata?.trial);
}

export function jobRecordFacts(job: FullOnlineJob, view: OnlineProjectView | null, report?: OnlineReport | null) {
  const { task } = job, assets = view?.assets;
  const project = assets?.manifestHash === task.manifestHash && assets.contractProjectId === task.contractProjectId
    && assets.workspaceId === task.scope.workspaceId && assets.groupId === task.scope.groupId && assets.projectId === task.scope.projectId
    && view?.project?.id === task.contractProjectId ? view.project : undefined;
  const archived = report?.executionId === job.executionId && job.reportState === "archived" ? report.output : undefined;
  const output = archived && matchesTarget(task.target,archived) ? archived : undefined;
  const trial = isAgentStressTrial(job) || (output?.kind === "stress" && output.result.load.trial);
  const target = targetFacts(task, project, output, trial);
  const environment = outputEnvironment(output);
  const environmentId = environment.id ?? (task.target.kind === "stress" ? task.target.plan.environmentId : undefined) ?? task.environmentId;
  const summary = job.summary;
  const finished = job.state === "ended" && (summary?.jobId === undefined || summary.jobId === job.jobId)
    && (summary?.executionId === undefined || summary.executionId === job.executionId) ? recordedTimestamp.safeParse(summary?.finishedAt) : undefined;
  return { targetId: target.id, targetName: target.name, trial, environmentId, environmentName: environment.name || project?.environments.find(e => e.id === environmentId)?.name,
    agentName: job.stressMetadata?.executor.id === job.agentId ? job.stressMetadata.executor.name : undefined,
    startedAt: output && output.kind !== "stress-failure" ? output.result.startedAt : undefined,
    finishedAt: finished?.success ? finished.data : undefined };
}
