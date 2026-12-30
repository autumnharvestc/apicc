import { stressScheduleDurationMs } from "@apitern/core/schema";
import { assertPreparedExecution, type PreparedExecution } from "./prepare.js";

/** Shared admission uses the actual compiled duration; lifecycle/iteration time remains bounded by the parent. */
export function assertStressExecutionDeadline(prepared: PreparedExecution, remainingMs: number): void {
  assertPreparedExecution(prepared);
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) throw new Error("Execution deadline expired");
  if (prepared.target.kind !== "stress") return;
  const schedule = prepared.stressPlan!.schedule;
  // Count-only lanes have no fixed end, but their start and every timed lane still have to fit.
  const spans = new Map<number, number>([[1, schedule.durationMs ?? 0]]);
  for (const [i, lane] of (schedule.scenarioSchedules ?? []).entries()) {
    const phase = schedule.keyFlows?.[i]?.phase ?? 1;
    spans.set(phase, Math.max(spans.get(phase) ?? 0, lane.delayMs + (stressScheduleDurationMs(lane) ?? 0)));
  }
  // Parallel lanes share a window. Sequential phases each need a drain allowance.
  const required = [...spans.values()].reduce((ms, span) => ms + span + schedule.gracefulStopMs, schedule.warmupMs);
  if (required > remainingMs) throw new Error("Compiled stress schedule exceeds the remaining execution deadline");
}
