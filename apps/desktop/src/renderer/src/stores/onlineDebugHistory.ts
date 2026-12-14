import type { DebugHistorySummary, DebugResult } from "@apicc/core";
import { OnlineReportSchema, type OnlineExecutionContext, type OnlineExecutionPort, type OnlineJob } from "../../../shared/online/execution.js";
import { apiLocatorKey } from "../wf/wfBindings.js";
import type { RunRecord } from "./onlineExecution.js";

export type DebugRunLink = Pick<DebugHistorySummary, "runId" | "result">;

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
export async function readAgentReport(api: OnlineExecutionPort, context: OnlineExecutionContext, job: OnlineJob, submissions: RunRecord[]) {
  const receipt = submissions.find(run => {
    const ref = run.agentRef ?? run.job;
    return run.target.kind === "debug" && run.location.kind === "agent" && run.location.agentId === job.agentId
      && ref?.agentId === job.agentId && ref.jobId === job.jobId && ref.executionId === job.executionId
      && run.context.serverId === context.serverId && run.context.ownerId === context.ownerId
      && run.context.scope.workspaceId === context.scope.workspaceId && run.context.scope.groupId === context.scope.groupId
      && run.context.scope.projectId === context.scope.projectId;
  });
  const raw = await api.onlineExecution({ operation: "report", context, runId: job.jobId, location: { kind: "agent", agentId: job.agentId } });
  const parsed = OnlineReportSchema.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues.some(issue => issue.path.includes("output")) ? "invalid-core-output" : "invalid-online-report");
  const report = parsed.data;
  if (report.executionId !== job.executionId) throw new Error("fixed-input-mismatch");
  if (receipt && report.output?.kind === "debug") {
    const { source } = report.output.result;
    if (receipt.target.debugRequestLocator && source.sourceKind === "asset"
      && apiLocatorKey(receipt.target.debugRequestLocator) !== apiLocatorKey(source.locator)) throw new Error("fixed-input-mismatch");
    receipt.agentDebugLink = debugLink(report.output.result);
  }
  return report;
}
