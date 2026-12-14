import { stressScheduleDurationMs } from "@apicc/core/schema";
import { assertPreparedExecution, type PreparedExecution } from "./prepare.js";

/** Shared admission uses the actual compiled duration; lifecycle/iteration time remains bounded by the parent. */
export function assertStressExecutionDeadline(prepared: PreparedExecution, remainingMs: number): void {
  assertPreparedExecution(prepared);
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) throw new Error("Execution deadline expired");
  if (prepared.target.kind !== "stress") return;
  const schedule = prepared.stressPlan!.schedule;
  // Count-only lanes have no fixed end, but their start and every timed lane still have to fit.
  const windowMs = schedule.durationMs ?? Math.max(0, ...(schedule.scenarioSchedules ?? [])
    .map(lane => lane.delayMs + (stressScheduleDurationMs(lane) ?? 0)));
  const required = schedule.warmupMs + windowMs + schedule.gracefulStopMs;
  if (required > remainingMs) throw new Error("Compiled stress schedule exceeds the remaining execution deadline");
}
