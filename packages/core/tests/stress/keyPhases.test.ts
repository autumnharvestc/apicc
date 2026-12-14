import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { compileStressPlan, type StressClock } from "../../src/stress/execution.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { createContractExecutionProject, contractExecutionIds as ids } from "../helpers/contractExecutionFixtures.js";
import { runStressSchedule } from "../../src/stress/loadScheduler.js";
import { createStressAccumulator } from "../../src/stress/metrics.js";
import { createStressRequestGate } from "../../src/stress/requestGate.js";
import { StressKeyValueSchema, StressPlanSchema } from "../../src/stress/plan.js";

function makePlan() {
  const scenarios = ["publish", "borrow", "consume"].map((action, i) => ({
    name: action, weight: 1, target: { kind: "workflow", workflowId: action },
    keyFlow: { phase: i + 1, action, variable: "orderId" },
    schedule: { load: { kind: "constant-vus", vus: 4 }, delayMs: i * 10, maxVus: 4, termination: { maxIterations: i === 0 ? 4 : 12 } },
  }));
  return { formatVersion: 1, scenarios, target: scenarios[0]!.target, maxVus: 12, load: { kind: "constant-vus", vus: 12 } };
}
it("bounds creation, rejects gaps, unsafe variables, mixed loads and unintended warmup traffic", () => {
  expect(StressPlanSchema.parse(makePlan()).scenarios?.[0]?.keyFlow?.action).toBe("publish");
  for (const patch of [{ warmupMs: 100 }, { termination: { durationMs: 100 } }, { dataAllocation: { mode: "global", exhaustion: "cycle" } }])
    expect(StressPlanSchema.safeParse({ ...makePlan(), ...patch }).success).toBe(false);
  for (const field of [{ phase: 3 }, { variable: "__proto__" }, { variable: " " }, { action: "borrow" }]) {
    const plan = makePlan();
    Object.assign(plan.scenarios[0]!.keyFlow, field);
    expect(StressPlanSchema.safeParse(plan).success).toBe(false);
  }
  for (const unsafe of ["r 1", "r%201", "..", "abc?x", 0.5]) expect(StressKeyValueSchema.safeParse(unsafe).success).toBe(false);
  const over = makePlan();
  over.scenarios[0]!.schedule.termination.maxIterations = 100001;
  expect(StressPlanSchema.safeParse(over).success).toBe(false);
});

beforeEach(() => vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());
async function measure(keys: Array<number | string | undefined>, fail?: number, cancel?: number, grace = 500, parallel = false) {
  const project = createContractExecutionProject("http://127.0.0.1");
  const base = compileStressPlan(createProjectSnapshot(project), StressPlanSchema.parse({
    formatVersion: 1, target: { kind: "case", collectionId: project.collections[0]!.id, apiId: ids.contract, caseId: ids.case },
    environmentId: ids.environment, maxVus: 12, load: { kind: "constant-vus", vus: 12 }, termination: { maxIterations: 1 },
  }));
  const plan = StressPlanSchema.parse(makePlan());
  const scenarios = plan.scenarios!;
  if (parallel) {
    const second = structuredClone(scenarios[1]!);
    second.name = "another update";
    second.keyFlow!.variable = "alternate";
    scenarios.splice(2, 0, second);
  }
  const metricPlan = { ...base.metricPlan, scenarios: scenarios.map(s => ({ name: s.name, weight: 1 })), scenarioVuCounts: scenarios.map(() => 4) };
  const schedule = { ...base.schedule, maxVus: scenarios.length * 4, gracefulStopMs: grace, metricPlan, maxIterations: null,
    scenarioSchedules: scenarios.map(s => s.schedule!), keyFlows: scenarios.map(s => s.keyFlow!) };
  const clock: StressClock = { now: () => performance.now(), wallNow: Date.now,
    sleep(ms, signal) { return new Promise(resolve => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    }); } };
  const active = new Set<string>(), calls: Array<[string, string, number]> = [];
  const violations: string[] = [], abort = new AbortController();
  const run = runStressSchedule(schedule, { clock, runId: "run", signal: abort.signal,
    gate: createStressRequestGate({ clock, maxConcurrency: 12, authorizeRequest() {} }),
    evidence: createExecutionEvidenceCollector({ projectId: "p", definitionRevision: "r" }, []),
    metrics: createStressAccumulator(metricPlan, "run"),
    async createVu() {
      return { async execute(ctx) {
        const { action, value } = ctx.keyBinding!;
        const key = String(value);
        if (action !== "publish" && active.has(key)) violations.push(key);
        active.add(key);
        calls.push([ctx.keyBinding?.variable === "alternate" ? "second" : action, key, clock.now()]);
        const durationMs = ctx.iterationId === "1" ? 80 : 20;
        await clock.sleep(durationMs, ctx.signal);
        active.delete(key);
        return { state: ctx.signal.aborted ? "aborted" : value === fail && action === "borrow" ? "failed" : "passed",
          ...(action === "publish" && { publishedKey: keys[Number(ctx.iterationId)-1] }), durationMs };
      }, async close() {} };
    },
  });
  if (cancel) setTimeout(() => abort.abort("user"), cancel);
  await vi.advanceTimersByTimeAsync(1500);
  abort.abort("timeout");
  const result = await run;
  expect(violations).toEqual([]);
  return { calls, result };
}
it("drains each phase and grants exclusive leases even with more workers than keys", async () => {
  const { calls, result } = await measure([1, "1", 0, undefined]);
  expect(calls.filter(([a]) => a === "borrow")).toHaveLength(12);
  expect(calls[4]![2]).toBe(90);
  expect(calls.slice(16).map(c => c[1]).sort()).toEqual(["0","1"]);
  expect(calls[16]![2]).toBe(230);
  expect(result.load.keyPool).toEqual({ published: 2, duplicates: 1, rejected: 1, quarantined: 0, consumed: 2, remaining: 0 });
  expect(result.scenarios?.map(s => s.failed)).toEqual([2,0,0]);
});
it("quarantines uncertain updates and never schedules an empty pool", async () => {
  const { calls, result } = await measure([3, 3, 3, 3], 3);
  expect(calls).toHaveLength(5);
  expect(result.load.keyPool).toMatchObject({ quarantined: 1, consumed: 0 });
  expect(result.load.stopReason).not.toBe("root-abort");
});
it("does not cross a cancelled or timed out barrier", async () => {
  for (const { calls, result } of [await measure([1,2,3,4], undefined, 25), await measure([1,2,3,4], undefined, undefined, 30)]) {
    expect(calls).toHaveLength(4);
    expect(["user","drain-timeout"]).toContain(result.load.stopReason);
  }
});
it("rotates the first chance at a single shared key between simultaneous update scenarios", async () => {
  const { calls } = await measure([1,1,1,1], undefined, undefined, 500, true);
  expect(calls.slice(4, 10).map(call => call[0])).toEqual(["borrow","second","borrow","second","borrow","second"]);
});
