import type { StressPlan } from "./plan.js";
import type { StressLoadSummary } from "./reportV2.js";

type Stop = NonNullable<StressLoadSummary["protection"]>;
function processCpuMs() {
  const cpu = process.cpuUsage();
  return (cpu.user + cpu.system) / 1000;
}

/** One coordinator, constant space. Windows close on a monotonic deadline, never during warmup or drain. */
export function createStopMonitor(policy: NonNullable<StressPlan["stopPolicy"]>, start: number, readCpuMs = processCpuMs) {
  const interval = policy.windowSeconds * 1000;
  let began = start, lastCpu = policy.maxCpuPercent === undefined ? 0 : readCpuMs();
  let completed = 0, failed = 0, slow = 0, previousPlanned = 0, previousDropped = 0;
  const streak = new Map<Stop["reason"], number>();
  return {
    get deadline() { return began + interval; },
    complete(failure: boolean, latency: number) {
      completed++;
      if (failure) failed++;
      if (policy.maxP95Ms !== undefined && latency > policy.maxP95Ms) slow++;
    },
    check(at: number, planned: number, dropped: number): Stop | undefined {
      if (at < began + interval) return;
      const elapsedMs = at - began;
      // A stalled event loop supplies one observation, never several consecutive windows.
      if (elapsedMs >= 2 * interval) streak.clear();
      let hit: Stop | undefined;
      function test(reason: Stop["reason"], limit: number | undefined, observed: number, samples: number, violated = observed > (limit ?? Infinity)) {
        if (limit === undefined || hit) return;
        const valid = reason === "coordinator-cpu" || samples >= policy.minSamples;
        const n = valid && violated ? (streak.get(reason) ?? 0) + 1 : 0;
        streak.set(reason, n);
        if (n >= policy.consecutiveWindows) hit = { reason, limit, observed, samples, consecutiveWindows: n, elapsedMs };
      }
      const slots = planned - previousPlanned;
      test("iteration-failure", policy.maxFailureRate, failed / Math.max(1, completed), completed);
      // Nearest-rank P95 exceeds L iff more than 5% of observations exceed L.
      test("iteration-p95", policy.maxP95Ms, slow / Math.max(1, completed), completed, slow * 20 > completed);
      test("dropped", policy.maxDropRate, (dropped - previousDropped) / Math.max(1, slots), slots);
      if (policy.maxCpuPercent !== undefined) {
        const current = readCpuMs();
        test("coordinator-cpu", policy.maxCpuPercent, Math.max(0, current - lastCpu) * 100 / elapsedMs, 0);
        lastCpu = current;
      }
      began = at;
      completed = failed = slow = 0;
      previousPlanned = planned;
      previousDropped = dropped;
      return hit;
    },
  };
}
