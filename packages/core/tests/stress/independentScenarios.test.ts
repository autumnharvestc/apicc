import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { compileStressPlan, type StressClock, type StressProgress } from "../../src/stress/execution.js";
import { runStressSchedule } from "../../src/stress/loadScheduler.js";
import { createStressAccumulator } from "../../src/stress/metrics.js";
import { createStressRequestGate } from "../../src/stress/requestGate.js";
import { arrivalPolicyA, type ArrivalPolicy } from "../../src/stress/arrivalPolicy.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { compareStressReports } from "../../src/stress/compare.js";
import { WorkflowSchema } from "../../src/workflow/model.js";
import { createContractExecutionProject, contractExecutionIds as ids } from "../helpers/contractExecutionFixtures.js";
import { SavedStressPlanSchema, StressPlanSchema } from "../../src/stress/plan.js";
import { StressReportV2Schema } from "../../src/stress/reportV2.js";
import { stressReportFixture } from "../helpers/stressReport.js";

const target = { kind: "workflow", workflowId: "a" } as const;
const single = { name: "支付", target, weight: 1, schedule: { load: { kind: "constant-vus", vus: 1 }, delayMs: 0,
  maxVus: 1, termination: { maxIterations: 1 } } } as const;
const arrival = { name: "订单", target: { kind: "workflow", workflowId: "b" }, weight: 1, schedule: {
  load: { kind: "constant-arrival", rate: 10 }, delayMs: 100, maxVus: 2, termination: { durationMs: 1000 } } } as const;
const ramp = { name: "退款", target: { kind: "workflow", workflowId: "c" }, weight: 1, schedule: {
  load: { kind: "stages", executor: "vus", startTarget: 1, stages: [{ id: "1", durationMs: 600, target: 2 }, { id: "2", durationMs: 600, target: 2 }] },
  delayMs: 400, maxVus: 2, termination: {} } } as const;
const plan = { formatVersion: 1, target, maxVus: 5, load: { kind: "constant-vus", vus: 5 }, termination: {},
  scenarios: [single, arrival, ramp] };
const one = { ...plan, maxVus: 1, load: single.schedule.load, scenarios: [single] };

describe("independent scenario definitions", () => {
  it("round trips one to sixteen independent schedules without adding a shared iteration cap", () => {
    for (const candidate of [one, plan, { ...plan, target: arrival.target, maxVus: 4, load: { kind: "constant-vus", vus: 4 },
      scenarios: [arrival, ramp], termination: { durationMs: 1600 } }]) {
      const saved = SavedStressPlanSchema.parse({ formatVersion: 1, id: "s", name: "s", updatedAt: 0, plan: candidate });
      expect(SavedStressPlanSchema.parse(JSON.parse(JSON.stringify(saved))).plan).toMatchObject(candidate);
    }
    const many = (n: number) => ({ ...plan, maxVus: n, load: { kind: "constant-vus", vus: n },
      scenarios: Array.from({ length: n }, (_, i) => i ? { ...single, name: String(i), target: { ...target, workflowId: String(i) } } : single) });
    expect(StressPlanSchema.parse(many(16)).scenarios).toHaveLength(16);
    expect(StressPlanSchema.safeParse(many(17)).success).toBe(false);
    const stopPolicy = { maxDropRate: 0, windowSeconds: 1, consecutiveWindows: 1, minSamples: 1 };
    expect(StressPlanSchema.safeParse({ ...plan, stopPolicy }).success).toBe(true);
    expect(StressPlanSchema.safeParse({ ...one, stopPolicy }).success).toBe(false);
  });

  it("rejects mixed routing, inconsistent capacity, ambiguous end times and partitions", () => {
    const changeFirst = (fields: object) => ({ scenarios: [{ ...single, ...fields }, arrival, ramp] });
    for (const patch of [changeFirst({ schedule: undefined }), changeFirst({ weight: 2 }),
      { maxVus: 4 }, { load: { kind: "constant-vus", vus: 4 } }, { termination: { maxIterations: 1 } },
      { termination: { durationMs: 1600 } }, { partition: { id: "00000000-0000-4000-8000-000000000001", count: 2, index: 0 } },
      ...[{ delayMs: -1 }, { termination: {} }, { load: { kind: "constant-vus", vus: 2 } },
        { load: arrival.schedule.load }, { load: ramp.schedule.load, termination: { durationMs: 1200 } },
        { delayMs: 604800000, termination: { durationMs: 1 } }].map(fields => changeFirst({ schedule: { ...single.schedule, ...fields } }))])
      expect(StressPlanSchema.safeParse({ ...plan, ...patch }).success).toBe(false);
  });

  it("binds observed load to the same scenario and conserves requests, starts and drops", () => {
    const report = stressReportFixture();
    const observation = { requests: report.requests, dropped: 0, peakActiveVus: 1, startOffsetMs: 0, endOffsetMs: 1000,
      actualStartRate: { availability: "available", value: 1 }, stopReason: "iteration-budget",
      trend: [{ startOffsetMs: 0, endOffsetMs: 1000, peakActiveVus: 1, started: 1 }] };
    const row = { name: single.name, started: 1, passed: 1, failed: 0, aborted: 0, latency: report.iterationLatency };
    const candidate = { ...report, plan: one, target, scenarios: [{ ...row, observation }] };
    expect(StressReportV2Schema.parse(candidate).scenarios).toEqual(candidate.scenarios);
    for (const patch of [{ requests: { ...report.requests, started: 2 } }, { dropped: 1 }, { peakActiveVus: 2 },
      { stopReason: "duration" }, { stopReason: "user" }, { actualStartRate: { availability: "available", value: 2 } },
      { trend: [{ ...observation.trend[0], startOffsetMs: 150 }] },
      { trend: [] }, { trend: [...observation.trend, ...observation.trend] }, { endOffsetMs: null }])
      expect(StressReportV2Schema.safeParse({ ...candidate, scenarios: [{ ...row, observation: { ...observation, ...patch } }] }).success).toBe(false);
    expect(StressReportV2Schema.safeParse({ ...candidate, scenarios: [row] }).success).toBe(false);
    const parsed = StressReportV2Schema.parse(candidate);
    const changed = structuredClone(parsed);
    changed.plan.scenarios![0]!.schedule!.termination.maxIterations = 2;
    expect(compareStressReports(parsed, { ...changed, runId: "candidate" }).mismatches).toEqual(["load"]);
    const html = renderStressHtml(parsed);
    for (const label of ["独立负载", "Independent load", "计划负载", "实际负载", "请求数", "停止原因", "达到迭代上限", "1 VU"])
      expect(html).toContain(label);
    const section = html.slice(html.indexOf('<section id="scenarios"'), html.indexOf('<section id="activity"'));
    const overview = section.split("<details>")[0]!;
    expect(overview).toContain("发压时间与请求");
    expect(overview).toContain("失败请求");
    expect(overview).toContain("发压窗口");
    expect(overview).not.toContain("<pre");
    expect(html).not.toContain("实际启动占比");
  });

  it("rejects impossible direct-case request counts and windows outside the real launch period", () => {
    const report = stressReportFixture();
    const direct = { kind: "case", collectionId: ids.collection, apiId: ids.contract, caseId: ids.case };
    const directPlan = { ...one, target: direct, scenarios: [{ ...single, target: direct }] };
    const requests = { started: 0, completed: 0, eligibleCompleted: 0, failed: 0 };
    const observation = { requests: report.requests, dropped: 0, peakActiveVus: 1, startOffsetMs: 0, endOffsetMs: 1000,
      stopReason: "iteration-budget", actualStartRate: { availability: "available", value: 1 },
      trend: [{ startOffsetMs: 0, endOffsetMs: 1000, peakActiveVus: 1, started: 1 }] };
    const row = { name: single.name, started: 1, passed: 1, failed: 0, aborted: 0, latency: report.iterationLatency, observation };
    const candidate = { ...report, plan: directPlan, target: direct, scenarios: [row] };
    expect(StressReportV2Schema.safeParse(candidate).success).toBe(true);
    const extra = { ...report.requests, started: 2 };
    expect(StressReportV2Schema.safeParse({ ...candidate, requests: extra,
      scenarios: [{ ...row, observation: { ...observation, requests: extra } }] }).success).toBe(false);
    expect(StressReportV2Schema.safeParse({ ...candidate, load: { ...report.load, measurementDurationMs: 10 } }).success).toBe(false);
    expect(StressReportV2Schema.safeParse({ ...candidate, load: { ...report.load, measurementDurationMs: 999.9999 } }).success).toBe(true);
    // A workflow can contribute every protocol request in a mixed report, except those required by successful direct cases.
    const mixed = { ...candidate, plan: { ...directPlan, maxVus: 2, load: { kind: "constant-vus", vus: 2 },
      scenarios: [...directPlan.scenarios, { ...single, name: "workflow" }] },
      iterations: { ...report.iterations, started: 2, planned: 2, passed: 2, completed: 2 },
      scenarios: [{ ...row, observation: { ...observation, requests } }, { ...row, name: "workflow" }] };
    expect(StressReportV2Schema.safeParse(mixed).success).toBe(false);
    for (const state of ["failed", "aborted"] as const) {
      const cancelled = state === "aborted";
      expect(StressReportV2Schema.safeParse({ ...mixed,
        iterations: { ...mixed.iterations, passed: 1, completed: cancelled ? 1 : 2, [state]: 1 },
        scenarios: [{ ...mixed.scenarios[0], passed: 0, [state]: 1 }, mixed.scenarios[1]],
        verdict: { status: cancelled ? "aborted" : "failed", passed: false, violations: [] },
        completeness: cancelled ? { ...report.completeness, execution: { complete: false, reasons: ["cancelled"] } } : report.completeness,
      }).success).toBe(true);
    }
  });
});

describe("independent load on one coordinator", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] }));
  afterEach(() => vi.useRealTimers());

  async function measure(candidate: object, end: number, cancel?: number, arrivalPolicy?: ArrivalPolicy, wakeDelayMs = 0) {
    const project = createContractExecutionProject("http://127.0.0.1");
    project.workflows = ["a", "b", "c"].map(id => WorkflowSchema.parse({ id, name: id, executionVersion: 2, status: "enabled",
      nodes: [{ id: "http", kind: "request", apiId: ids.contract, caseId: ids.case }] }));
    const { schedule, metricPlan } = compileStressPlan(createProjectSnapshot(project),
      StressPlanSchema.parse({ ...candidate, environmentId: ids.environment }));
    const clock: StressClock = { now: () => performance.now(), wallNow: Date.now,
      sleep(ms, signal) { return new Promise(resolve => {
        const timer = setTimeout(resolve, ms + wakeDelayMs);
        signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      }); } };
    const starts: number[][] = [], closed: string[] = [], samples: StressProgress[] = [];
    const abort = new AbortController();
    const run = runStressSchedule(schedule, { clock, runId: "run", signal: abort.signal, arrivalPolicy,
      gate: createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} }),
      evidence: createExecutionEvidenceCollector({ projectId: "p", definitionRevision: "r" }, []),
      metrics: createStressAccumulator(metricPlan, "run"), onProgress: sample => samples.push(sample),
      async createVu(id) {
        const times: number[] = [];
        starts.push(times);
        return { async execute(ctx) {
          times.push(clock.now());
          const durationMs = Number(id) <= 3 ? 250 : 200;
          await clock.sleep(durationMs, ctx.signal);
          return { state: ctx.signal.aborted ? "aborted" : "passed", durationMs };
        }, async close() { closed.push(id); } };
      },
    });
    if (cancel !== undefined) setTimeout(() => abort.abort("user"), cancel);
    await vi.advanceTimersByTimeAsync(end);
    abort.abort("timeout");
    const result = await run;
    expect(closed).toEqual(starts.map((_, i) => String(i + 1)));
    expect(vi.getTimerCount()).toBe(0);
    return { starts, result, samples };
  }

  it("C04 snapshots every formal scenario in declaration order without leaking names or future counts", async () => {
    const { samples, result } = await measure(plan, 2000);
    expect(samples[0]?.scenarios).toEqual([0, 1, 2].map(index => ({ index, started: 0, passed: 0, failed: 0, aborted: 0 })));
    expect(samples.some(s => s.state === "running" && s.scenarios?.some(row => row.started > row.passed))).toBe(true);
    expect(samples.at(-1)?.scenarios).toEqual(result.scenarios!.map(({ started, passed, failed, aborted }, index) =>
      ({ index, started, passed, failed, aborted })));
  });

  it("overlaps delayed arrivals and VU stages while draining an earlier count-limited scenario", async () => {
    const { starts, result } = await measure(plan, 2000);
    expect(starts).toEqual([[0], [150, 450, 750, 1050], [250, 550, 850], [400, 600, 800, 1000, 1200, 1400], [1000, 1200, 1400]]);
    expect(result.scenarios).toMatchObject([
      { started: 1, observation: { peakActiveVus: 1, dropped: 0, stopReason: "iteration-budget" } },
      { started: 7, observation: { peakActiveVus: 2, dropped: 3, stopReason: "duration", startOffsetMs: 100, endOffsetMs: 1100,
        actualStartRate: { availability: "available", value: 7 } } },
      { started: 9, observation: { peakActiveVus: 2, dropped: 0, startOffsetMs: 400, endOffsetMs: 1600, stopReason: "duration" } },
    ]);
    expect(result.iterations).toMatchObject({ started: 17, completed: 17, planned: 20, dropped: 3 });
    expect(result.load).toMatchObject({ measurementDurationMs: 1600, stopReason: "duration" });
  });

  it("keeps completed launch limits, aborts active VUs and never starts pending scenarios", async () => {
    const { starts, result } = await measure(plan, 500, 320);
    expect(starts).toEqual([[0], [150], [250], [], []]);
    expect(result.scenarios).toMatchObject([
      { passed: 1, observation: { stopReason: "iteration-budget" } },
      { aborted: 2, observation: { endOffsetMs: 320, stopReason: "user" } },
      { started: 0, observation: { startOffsetMs: null, endOffsetMs: null, trend: [], stopReason: "user" } },
    ]);
    expect(result.verdict.status).toBe("aborted");
  });

  it("reports a drain timeout on the interrupted owner even after its launch limit was reached", async () => {
    const { result } = await measure({ ...one, gracefulStopMs: 10 }, 300);
    expect(result.load).toMatchObject({ launchStopReason: "iteration-budget", stopReason: "drain-timeout" });
    expect(result.scenarios).toMatchObject([{ aborted: 1, observation: { stopReason: "drain-timeout" } }]);
  });

  it("excludes delayed targets from warmup and keeps its starts outside formal totals", async () => {
    const { result, starts } = await measure({ ...plan, warmupMs: 100 }, 2250);
    expect(starts.map(s => s[0])).toEqual([0, 400, 500, 650, 1250]);
    expect(starts[0]).toEqual([0, 250]);
    expect(result.iterations.started).toBe(17);
    expect(result.scenarios![0]).toMatchObject({ started: 1, observation: { trend: [{ started: 1 }] } });
  });

  it("never launches a delayed arrival when the warmup deadline wakes 1ms late", async () => {
    const schedule = { ...arrival.schedule, maxVus: 1, delayMs: 300000, load: { kind: "constant-arrival", rate: 1000 } };
    const { starts, result } = await measure({ ...one, warmupMs: 100, termination: { durationMs: 301000 },
      scenarios: [{ ...single, schedule }] }, 500, 300, undefined, 1);
    expect(starts).toEqual([[]]);
    expect(result.scenarios).toMatchObject([{ started: 0, observation: { startOffsetMs: null, dropped: 0, stopReason: "user" } }]);
  });

  it("does not dilute arrival drop protection with VU starts and stops all pending windows", async () => {
    const termination = { durationMs: 2000 };
    const { result } = await measure({ ...plan, termination, scenarios: [
      { ...single, schedule: { ...single.schedule, termination } },
      { ...arrival, schedule: { ...arrival.schedule, maxVus: 1, delayMs: 0, termination } },
      { ...ramp, schedule: { ...ramp.schedule, delayMs: 1000, load: single.schedule.load, termination: { durationMs: 1000 } } },
    ], maxVus: 4, load: { kind: "constant-vus", vus: 4 },
    stopPolicy: { maxDropRate: .55, windowSeconds: 1, consecutiveWindows: 1, minSamples: 1 } }, 2600);
    expect(result.load).toMatchObject({ stopReason: "auto-stop", protection: { reason: "dropped", observed: .6, samples: 10 } });
    expect(result.scenarios).toMatchObject([
      { started: 4, observation: { stopReason: "auto-stop" } },
      { started: 4, observation: { stopReason: "auto-stop", dropped: 6 } },
      { started: 0, observation: { stopReason: "auto-stop", startOffsetMs: null, trend: [] } },
    ]);
  });

  it("bounds measured windows and preserves real starts after rollup", async () => {
    const schedule = { ...single.schedule, termination: { durationMs: 121000 } };
    const { result } = await measure({ ...one, termination: schedule.termination, scenarios: [{ ...single, schedule }] }, 122000);
    const trend = result.scenarios![0]!.observation!.trend;
    expect(trend.length).toBeLessThanOrEqual(120);
    expect(trend[0]).toEqual({ startOffsetMs: 0, endOffsetMs: 2000, peakActiveVus: 1, started: 8 });
    expect(trend.at(-1)).toEqual({ startOffsetMs: 120000, endOffsetMs: 121000, peakActiveVus: 1, started: 4 });
    expect(trend.reduce((sum, bucket) => sum + bucket.started, 0)).toBe(484);
  });

  it("counts a slot that expires during dispatch instead of launching late or losing the tail", async () => {
    const schedule = { ...arrival.schedule, delayMs: 0, maxVus: 1 };
    const { result, starts } = await measure({ ...one, termination: schedule.termination, scenarios: [{ ...single, schedule }] },
      1300, undefined, input => {
        const decision = arrivalPolicyA(input);
        if (decision.current) vi.advanceTimersByTime(1000);
        return decision;
      });
    expect(starts).toEqual([[]]);
    expect(result.iterations).toMatchObject({ planned: 10, started: 0, dropped: 10 });
    expect(result.scenarios).toMatchObject([{ observation: { dropped: 10, stopReason: "duration" } }]);
  });

  it("drops only the expired slot after a late arrival decision and keeps the new stage current", async () => {
    const schedule = { delayMs: 0, maxVus: 4, termination: {}, load: { kind: "stages", executor: "arrival", startTarget: 10,
      stages: [{ id: "a", durationMs: 200, target: 10 }, { id: "b", durationMs: 800, target: 10 }] } };
    let delayed = false;
    const { result, starts } = await measure({ ...one, maxVus: 4, load: { kind: "constant-vus", vus: 4 },
      termination: { durationMs: 1000 }, scenarios: [{ ...single, schedule }] }, 1500, undefined, input => {
        const decision = arrivalPolicyA(input);
        if (!delayed && decision.current) {
          delayed = true;
          vi.advanceTimersByTime(350);
        }
        return decision;
      });
    expect(starts.flat().sort((a, b) => a - b)).toEqual([401, 450, 550, 650, 750, 850, 950]);
    expect(result.iterations).toMatchObject({ started: 7, planned: 10, dropped: 3 });
    expect(result.scenarios).toMatchObject([{ started: 7, observation: { dropped: 3, stopReason: "duration" } }]);
  });
});
