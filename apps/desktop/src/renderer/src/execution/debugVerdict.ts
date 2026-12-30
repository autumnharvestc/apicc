import type { DebugResult } from "@apitern/core";

// One case may produce many data rows. Neither the first nor last row represents the run.
export function debugVerdict({ outcomes = [], run, error, failureKind }: DebugResult) {
  if (failureKind === "aborted") return "aborted";
  if (error || failureKind || run.failed || outcomes.some(row => !row.skipped && !row.passed && row.failureKind !== "aborted")) return "failed";
  if (outcomes.some(row => row.failureKind === "aborted")) return "aborted";
  if (run.total && run.skipped === run.total || outcomes.length && outcomes.length === run.total && outcomes.every(row => row.skipped)) return "skipped";
  if (!run.total || run.skipped || run.passed !== run.total || outcomes.length !== run.total || outcomes.some(row => row.skipped)) return "incomplete";
  return "passed";
}
