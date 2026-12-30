import type { RunResult, WorkflowRunResult } from "@apitern/core";

/** Attach projected execution metadata only. Rows and trace stay on the canonical report. */
export function workflowArchive(result: WorkflowRunResult): RunResult {
  function metadata(flow:WorkflowRunResult): WorkflowRunResult {
    const { report, trace, nodeResults, ...header } = flow;
    return { ...header, nodeResults:nodeResults.map(({ outcome, outcomes, childInvocations, policyInvocations, ...node }) => ({
      ...node,
      childInvocations: childInvocations?.map(metadata),
      policyInvocations: policyInvocations?.map(call=>({ role:call.role, result:metadata(call.result) })),
    })) };
  }
  if (!result.report) throw Error("Missing projected workflow report");
  return { ...result.report, workflowDetail:metadata(result) };
}

/** The desktop IPC contract carries rows on visits, never a second copy of the archive. */
export function workflowDisplay(result: WorkflowRunResult): WorkflowRunResult {
  const { report, ...display } = result;
  // The collector can drop all aliases as a last resort to stay within its byte budget.
  if (!report?.cases.length || display.nodeResults.some(node => node.outcomes !== undefined)) return display;
  const group = (value: { invocationId?: string; nodeVisitId?: string; nodeId?: string }) =>
    JSON.stringify([value.invocationId, value.nodeVisitId, value.nodeId]);
  const rows = new Map<string, RunResult["cases"]>();
  for (const row of report.cases) {
    const key = group(row);
    const batch = rows.get(key) ?? [];
    batch.push(row);
    rows.set(key, batch);
  }
  function restore(flow: WorkflowRunResult): WorkflowRunResult {
    return { ...flow, nodeResults: flow.nodeResults.map(node => ({
      ...node,
      outcomes: rows.get(group(node)),
      childInvocations: node.childInvocations?.map(restore),
      policyInvocations: node.policyInvocations?.map(call => ({ role:call.role, result:restore(call.result) })),
    })) };
  }
  return restore(display);
}
