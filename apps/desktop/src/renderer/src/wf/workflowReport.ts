import type { CaseOutcome, NodeResult, WorkflowRunResult } from "@apitern/core";

type Translate = (key: string) => string;
export type Step = {
  key: string;
  rootStep: number;
  flow: WorkflowRunResult;
  node: NodeResult;
  rows: CaseOutcome[];
  attempts: number;
  references: string[];
  children: Array<{ flow: WorkflowRunResult; steps: Step[]; role?: "onError" | "finally" }>;
  next?: NodeResult;
  expandable: boolean;
  blocking: boolean;
};

export function hasEvidence(row: CaseOutcome) {
  const e = row.evidence;
  return !!(e && (e.state === "collected" || e.console?.length));
}
export function assertionFailure(row?: CaseOutcome) {
  const a = row?.evidence?.assertions?.find(value => !value.pass);
  if (!a) return;
  let status = false;
  try { status = ["status", "statusCode"].includes(JSON.parse(a.selector.text).target); }
  catch { /* A redacted or truncated selector is not reliable. */ }
  return { status, actual:a.actual?.text, expected:a.expected?.text, message:a.message?.text };
}
export function terminalRow(step: Step) {
  const { rows, node } = step;
  const attempt = node.attempts?.at(-1)?.attempt ?? rows.at(-1)?.attempt ?? 1;
  return rows.find(row => !row.skipped && !row.passed && (row.attempt ?? 1) === attempt);
}
export function failureReason(step: Step, t: Translate): string {
  const { node } = step;
  const cause = node.primaryError?.cause;
  if (cause === "user-abort") return t("wf.report.stopped");
  if (cause && cause !== "failure") return t("wf.cause." + cause);
  if (node.kind === "assert" && (node.error === "Workflow assertion failed" || node.facts?.matched === false)) return t("wf.checks.assertion");
  const row = node.recoveredError ? undefined : terminalRow(step);
  const failed = assertionFailure(row);
  if (failed?.status) return t("wf.report.statusFailure");
  const reason = row?.assertions?.find(a => !a.pass)?.message || failed?.message || row?.error || node.error || node.primaryError?.message;
  const classification = node.failureKind ?? row?.failureKind;
  if (!classification || reason && /^HTTP (响应失败|response)/i.test(reason)) return reason || t("executionLabels.failed");
  return [...new Set([t("executionLabels." + classification),reason].filter(Boolean))].join(" · ");
}
export function workflowReason(result: WorkflowRunResult, t: Translate) {
  const { blocker } = workflowReport(result);
  if (!blocker) return "";
  const a = blocker.node.failureKind === "assertion" && !blocker.node.recoveredError ? assertionFailure(terminalRow(blocker)) : undefined;
  return [blocker.node.label, failureReason(blocker,t),
    a?.expected !== undefined && t("wf.report.expected") + " " + a.expected,
    a?.actual !== undefined && t("wf.report.actual") + " " + a.actual].filter(Boolean).join(" · ");
}

export function workflowReport(result: WorkflowRunResult) {
  const groups = new Map<string, CaseOutcome[]>();
  function identity(value: { invocationId?: string; nodeId?: string; nodeVisitId?: string }) {
    return JSON.stringify([value.invocationId, value.nodeVisitId, value.nodeId]);
  }
  for (const row of result.report?.cases ?? []) {
    const key = identity(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const all: Step[] = [];
  const visits = new Map<string, Step>();
  let retries = 0, rowCount = 0;
  function visit(flow: WorkflowRunResult, prefix: string, parent?: number): Step[] {
    const published = new Set<string>();
    const nodes = new Map(flow.nodeResults.map(node => [node.nodeId, node]));
    return flow.nodeResults.map((node, index) => {
      const key = prefix + "." + index;
      const rootStep = parent ?? index+1;
      // Composite nodes also carry aliases of every descendant's rows.
      const direct = node.outcomes?.length ? node.outcomes : node.outcome ? [node.outcome] : [];
      const rows = node.kind !== "request" ? [] : groups.get(identity(node)) ??
        direct.filter(row => !row.nodeVisitId || !node.nodeVisitId || row.nodeVisitId === node.nodeVisitId);
      const attempts = Math.max(node.attempts?.length ?? 0, rows.reduce((max, row) => Math.max(max, row.attempt ?? 1), 0));
      retries += Math.max(0, attempts - 1);
      rowCount += rows.length;
      // Highlight names also published in this invocation. The full template
      // references remain visible with evidence, including environment defaults.
      const references = node.facts?.references?.filter(name=>published.has(name)) ?? [];
      for (const row of rows) for (const item of row.evidence?.extractions ?? []) if (item.published) published.add(item.name.text);
      for (const item of node.facts?.assignments ?? []) published.add(item.name);
      const step: Step = { key, rootStep, node, flow, rows, attempts, references, next: nodes.get(node.facts?.nextId ?? ""),
        expandable: false, children: [], blocking: false };
      all.push(step);
      if (node.nodeVisitId) visits.set(node.nodeVisitId, step);
      step.children = [...(node.childInvocations ?? []).map((child, i) => ({flow: child, steps: visit(child, key+"c"+i,rootStep)})),
        ...(node.policyInvocations ?? []).map(({role,result:child},i) => ({flow: child, role, steps:visit(child,key+"p"+i,rootStep)}))];
      step.expandable = node.state !== "skipped" && !!(step.children.length || node.branches?.length || node.secondaryErrors?.length ||
        node.recoveredError || node.facts?.left !== undefined && (node.kind === "condition" || !!node.facts.field) || rows.length > 1 || attempts > 1 || rows.some(hasEvidence));
      return step;
    });
  }
  const steps = visit(result, "wf");
  const verdict = result.verdict ?? (steps.some(step => step.node.primaryError?.cause === "user-abort") ? "aborted" : result.failed ? "failed" : "passed");
  let blocker: Step | undefined;
  if (verdict === "failed") {
    // Follow only the failing path. Recovered attempts, OR losers and secondary
    // cleanup failures must never override the root verdict or its primary cause.
    blocker = steps.find(s => s.node.state === "failed");
    while (blocker) {
      blocker.blocking = true;
      const {node,children} = blocker;
      const code = node.primaryError?.code;
      if (code === "session-cleanup-failed") break;
      const failedChild = children.find(c => c.flow.verdict === "failed" &&
        (code === "cleanup-failed" ? c.role === "finally" : code === "handler-failed" ? c.role === "onError" : !c.role && !node.recoveredError) &&
        !node.branches?.some(b => b.winner && b.invocationId !== c.flow.invocationId));
      const leaf = failedChild?.steps.find(s => s.node.state === "failed");
      if (!leaf || node.primaryError && node.primaryError.cause !== "failure") break;
      blocker = leaf;
    }
  }
  const elapsed = Date.parse(result.finishedAt) - Date.parse(result.startedAt);
  const counts = (["passed", "failed", "skipped", "noop"] as const).map(state => ({
    state, n: steps.filter(s => s.node.state === state).length,
  })).filter(c => c.n);
  return { steps, all, visits, retries, rowCount, blocker, counts, verdict,
    http: (result.requestFacts ?? result.report?.requestFacts)?.httpExchanges,
    elapsed: Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : undefined };
}
