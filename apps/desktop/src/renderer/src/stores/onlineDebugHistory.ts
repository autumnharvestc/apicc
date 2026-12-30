import type { DebugHistorySummary, DebugResult } from "@apitern/core";
import { isFullOnlineJob, OnlineReportSchema, type OnlineExecutionContext, type OnlineExecutionPort, type OnlineJob } from "../../../shared/online/execution.js";
import { consoleRun, consoleRunLimit, type ConsoleRun } from "../execution/consoleRun.js";
import { apiLocatorKey } from "../wf/wfBindings.js";
import type { RunRecord } from "./onlineExecution.js";

export type DebugRunLink = Pick<DebugHistorySummary, "runId" | "result"> & { consoleRun?: ConsoleRun };

function sameContext(left: OnlineExecutionContext, right: OnlineExecutionContext) {
  return left.serverId === right.serverId && left.ownerId === right.ownerId && left.scope.workspaceId === right.scope.workspaceId
    && left.scope.groupId === right.scope.groupId && left.scope.projectId === right.scope.projectId;
}

export function onlineConsoleRuns(context: OnlineExecutionContext, contractProjectId: string, submissions: RunRecord[]): ConsoleRun[] {
  const project = { ...context.scope, projectId: contractProjectId };
  const runs: ConsoleRun[] = [];
  for (const item of submissions) {
    if (item.target.kind !== "debug" || !sameContext(item.context, context)) continue;
    const agent = item.location.kind === "agent";
    const output = item.result?.output ?? item.localReport?.output;
    // A receipt can survive a permission downgrade. Never reuse its logs after
    // the job is reduced to a status-only record or the archive expires.
    const run = agent
      ? item.job && isFullOnlineJob(item.job) && item.job.reportState === "archived" && item.job.task.contractProjectId === contractProjectId
        ? item.agentDebugLink?.consoleRun : undefined
      : output?.kind === "debug" ? consoleRun(output.result, project) : undefined;
    if (!run) continue;
    runs.push({ ...run, name: run.name || item.targetName, location: item.locationName, agent });
    if (runs.length === consoleRunLimit) break;
  }
  return runs;
}

function debugLink(result: DebugResult): DebugRunLink {
  const aborted = result.failureKind === "aborted" || result.outcomes.some(row => row.failureKind === "aborted");
  const failed = result.failureKind || result.run.failed || result.outcomes.some(row => !row.passed && !row.skipped);
  return { runId: result.runId, result: aborted ? "aborted" : failed ? "failed" : "passed" };
}

export function debugSubmissionLink(run: RunRecord) {
  const output = run.result?.output ?? run.localReport?.output;
  return output?.kind === "debug" ? debugLink(output.result) : run.agentDebugLink;
}

// Capture the original receipt before the read. Navigation can supersede the
// viewer while the host still records this exact result in its history.
export async function readAgentReport(api: OnlineExecutionPort, context: OnlineExecutionContext, job: OnlineJob, submissions: RunRecord[], canRemember: () => boolean) {
  const receipt = submissions.find(run => {
    const ref = run.agentRef ?? run.job;
    return run.target.kind === "debug" && run.location.kind === "agent" && run.location.agentId === job.agentId
      && ref?.agentId === job.agentId && ref.jobId === job.jobId && ref.executionId === job.executionId
      && sameContext(run.context, context);
  });
  const raw = await api.onlineExecution({ operation: "report", context, runId: job.jobId, location: { kind: "agent", agentId: job.agentId } });
  const parsed = OnlineReportSchema.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues.some(issue => issue.path.includes("output")) ? "invalid-core-output" : "invalid-online-report");
  const report = parsed.data;
  if (report.executionId !== job.executionId) throw new Error("fixed-input-mismatch");
  if (canRemember() && receipt && report.output?.kind === "debug") {
    const { source } = report.output.result;
    if (receipt.target.debugRequestLocator && source.sourceKind === "asset"
      && apiLocatorKey(receipt.target.debugRequestLocator) !== apiLocatorKey(source.locator)) throw new Error("fixed-input-mismatch");
    receipt.agentDebugLink = { ...debugLink(report.output.result), consoleRun: isFullOnlineJob(job)
      ? consoleRun(report.output.result, { ...context.scope, projectId: job.task.contractProjectId }) : undefined };
  }
  return report;
}
