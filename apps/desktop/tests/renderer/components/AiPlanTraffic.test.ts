import { describe, it, expect } from "vitest";
import { StressPlanSchema } from "@apitern/core/schema";
import { ceiling, convertedLoad, estimatedShares, reviewTraffic, unavailableLoad } from "../../../src/renderer/src/ai/planTraffic.js";
import { compilePlan, defaultLimits } from "../../../src/renderer/src/ai/planCompiler.js";
import type { PlanFact, StressDraft } from "../../../src/shared/ai/plan.js";

const choices = ["browse", "create"].map(apiId => ({ label: apiId,
  target: { kind: "case" as const, apiId, collectionId: "module", caseId: "base" } }));
const facts: PlanFact[] = choices.map(({ label }, i) => ({ ref: "T" + (i + 1), name: label, method: "GET",
  calls: 1, inputs: [], outputs: [] }));
const plan = StressPlanSchema.parse({ formatVersion: 1, target: choices[0]!.target, load: { kind: "constant-vus", vus: 10 },
  maxVus: 10, maxRps: 80, termination: { durationMs: 360000, maxIterations: 24000 }, environmentId: "test",
  thresholds: { maxP95Ms: 500 }, warmupMs: 1000, dataAllocation: { mode: "global", exhaustion: "cycle" } });
const limits = ceiling(plan, 40);
function schedule(rate: number, maxVus: number, iterations: number, delaySeconds: number) {
  return { startRate: 0, maxVus, iterations, delaySeconds, stages: [
    { seconds: 60, rate }, { seconds: 180 - delaySeconds, rate }, { seconds: 60, rate: 0 },
  ] };
}
function traffic(): StressDraft {
  return { mode: "independent", maxRps: 80, certainty: "supported", assumption: "orders",
    targets: facts.map(f => ({ target: f.ref, weight: 1 })), schedules: [schedule(40, 14, 12000, 0), schedule(20, 8, 6000, 30)] };
}
describe("AI stress proposal and compiled plan", () => {
  it("QA4 preserves the requested 4 HTTP requests/s independently of the 2 iter/s peak and 5 requests/s limit", () => {
    const authorized = { maxRps: 5, maxVus: 2, iterations: 10, seconds: 6 };
    const draft: StressDraft = { ...traffic(), maxRps: 4, schedules: [0, 1].map(delaySeconds => ({
      startRate: 1, maxVus: 1, iterations: 4, delaySeconds, stages: [{ rate: 1, seconds: 2 }, { rate: 1, seconds: 2 }],
    })) };
    const preview = reviewTraffic(draft, authorized);
    expect(preview.issues).toEqual([]);
    expect(preview.metrics).toMatchObject({ conservativePeak: 2, concurrentPeak: 2, iterations: 8, seconds: 5 });
    const compiled = compilePlan({ facts, draft }, choices, { plan, limits: authorized });
    expect(compiled.stress?.maxRps).toBe(4);
    expect(compiled.stress?.scenarios?.map(row => row.schedule?.delayMs)).toEqual([0, 1000]);
    expect(compiled.requests).toBe(8);
    expect(() => compilePlan({ facts, draft: { ...draft, maxRps: 6 } }, choices, { plan, limits: authorized })).toThrow("traffic");
  });
  it("F1/F4 preserves original protections while computing independent schedules from the edited stages", () => {
    expect(defaultLimits(plan, 40)).toEqual({ maxRps: 5, maxVus: 10, seconds: 60, iterations: 100 });
    const draft = traffic();
    const report = reviewTraffic(draft, limits);
    expect(report.issues).toEqual([]);
    expect(report.metrics).toMatchObject({ seconds: 300, iterations: 13800, cap: 18000, vus: 22, concurrentPeak: 60, conservativePeak: 60 });
    expect(report.metrics!.lanes.map(l => l.iterations)).toEqual([9600, 4200]);
    expect(report.metrics!.line).toEqual([[0, 0], [30, 20], [60, 50], [90, 60], [240, 60], [300, 0]]);
    const proposal = compilePlan({ facts, draft }, choices, { plan, limits, vuLimit: 40 });
    expect(proposal.requests).toBe(13800);
    expect(compilePlan({ facts, draft }, choices.map(c => ({ ...c, dataRows: 0 })), { plan, limits }).requests).toBe(13800);
    expect(proposal.stress).toMatchObject({ maxVus: 22, maxRps: 80, warmupMs: 1000, thresholds: plan.thresholds,
      dataAllocation: plan.dataAllocation, environmentId: "test", termination: { durationMs: 300000 } });
    expect(ceiling(proposal.stress!, 40).iterations).toBe(18000);
    expect(plan.maxVus).toBe(10);
    expect(plan.scenarios).toBeUndefined();
  });
  it("F2 uses shared capacity once and produces editable independent schedules without mutating shared data", () => {
    expect(estimatedShares(14400, [{ weight: 3 }, { weight: 1 }])).toEqual([10800, 3600]);
    expect(estimatedShares(1, [{ weight: 1 }, { weight: 1 }])).toEqual([1, 0]);
    const draft = convertedLoad(traffic());
    draft.targets[0]!.weight = 3;
    draft.schedules = [schedule(60, 24, 18000, 0)];
    expect(reviewTraffic(draft, limits).metrics).toMatchObject({ iterations: 14400, vus: 24, cap: 18000 });
    expect(compilePlan({ facts, draft }, choices, { plan, limits }).stress!.scenarios!.map(t => t.weight)).toEqual([3, 1]);
    const other = convertedLoad(draft);
    expect(other.schedules.map(s => s.stages[0]?.rate)).toEqual([45, 15]);
    expect(reviewTraffic(other, limits).metrics).toMatchObject({ iterations: 14400, vus: 24, cap: 18000 });
    expect(draft.targets[0]?.weight).toBe(3);
    draft.targets[0]!.weight = 101;
    expect(reviewTraffic(draft, limits).issues[0]).toMatchObject({ field: "weight", lane: 0 });
  });
  it("F3 shows the capped estimate and blocks both preview and compilation for a 95/s proposal", () => {
    const draft = traffic();
    draft.schedules[1]!.stages[0]!.rate = 55;
    const review = reviewTraffic(draft, limits);
    expect(review.metrics).toMatchObject({ iterations: 15600, conservativePeak: 95, concurrentPeak: 95 });
    expect(review.metrics!.lanes[1]!.capped).toBe(true);
    expect(review.issues).toEqual([{ field: "peak", actual: 95, allowed: 80 }]);
    expect(() => compilePlan({ facts, draft }, choices, { plan, limits })).toThrow("traffic");
  });
  it("uses a conservative preflight even when starts and ends are adjacent", () => {
    const draft = traffic();
    draft.schedules.forEach((s, i) => Object.assign(s, { startRate: 50, delaySeconds: i * 30, stages: [{ seconds: 30, rate: 50 }] }));
    const review = reviewTraffic(draft, limits);
    expect(review.metrics).toMatchObject({ conservativePeak: 100, concurrentPeak: 50, seconds: 60 });
    expect(review.issues[0]?.field).toBe("peak");
  });
  it("excludes slots due exactly at window end but counts those reached before a final zero-rate plateau", () => {
    const draft = traffic(), [a, b] = draft.schedules;
    Object.assign(a!, { startRate: 1.5, iterations: 1, stages: [{ seconds: 1, rate: 1.5 }] });
    Object.assign(b!, { startRate: 3, iterations: 5, stages: [{ seconds: 1, rate: 0 }, { seconds: 1, rate: 0 }] });
    const lanes = reviewTraffic(draft, limits).metrics!.lanes;
    expect(lanes[0]).toMatchObject({ slots: 1.5, iterations: 1, capped: false });
    expect(lanes[1]).toMatchObject({ slots: 1.5, iterations: 2, capped: false });
    b!.stages.pop();
    expect(reviewTraffic(draft, limits).metrics!.lanes[1]!.iterations).toBe(1);
    a!.startRate = a!.stages[0]!.rate = .8;
    expect(reviewTraffic(draft, limits).issues[0]?.field).toBe("empty");
  });
  it("includes delay, peak VUs, all caps and nonzero starting rates in preflight", () => {
    const draft = traffic();
    Object.assign(draft.schedules[1]!, { startRate: 80, delaySeconds: 130, iterations: 18000, maxVus: 31 });
    expect(reviewTraffic(draft, limits).issues.map(i => i.field)).toEqual(["seconds", "peak", "maxVus", "iterations"]);
    draft.schedules[1]!.stages[0]!.seconds = 0;
    expect(reviewTraffic(draft, limits)).toEqual({ issues: [{ field: "invalid", lane: 1, stage: 0 }] });
    draft.schedules[1]!.stages = [{ seconds: 1, rate: 0 }];
    draft.schedules[1]!.startRate = 0;
    expect(reviewTraffic(draft, limits).issues.some(i => i.field === "empty")).toBe(true);
  });
  it("F5 never guesses HTTP counts for workflows or data-driven cases and preserves existing inputs", () => {
    const flow = { kind: "workflow" as const, workflowId: "flow", inputs: { tag: "local" } };
    const existing = { ...plan, scenarios: [{ name: "browse", target: choices[0]!.target, weight: 1 },
      { name: "order", target: flow, weight: 1 }] };
    const draft = traffic();
    const mixed = compilePlan({ facts, draft }, [choices[0]!, { target: { kind: "workflow", workflowId: "flow" }, label: "workflow" }],
      { plan: existing, limits });
    expect(mixed.requests).toBeUndefined();
    expect(mixed.stress?.scenarios?.[1]).toMatchObject({ name: "order", target: flow });
    expect(compilePlan({ facts, draft }, [choices[0]!, { ...choices[1]!, dataRows: 2 }], { plan, limits }).requests).toBeUndefined();
  });
  it("explains and refuses incompatible plans without simplifying them", () => {
    const cases = [{ dataPolicy: "vu-round-robin" }, { partition: { count: 2 } }, { scenarios: [{ keyFlow: {} }] },
      { lifecycle: { setup: { outputs: { foo: "var" } } } }, { lifecycle: { vuSetup: { outputs: { foo: "var" } } } }];
    for (const patch of cases) {
      const source = Object.assign({}, plan, patch) as typeof plan;
      expect(unavailableLoad(source)).toBeDefined();
      expect(() => compilePlan({ facts, draft: traffic() }, choices, { plan: source, limits })).toThrow("incompatible");
    }
  });
  it("does not reorder, replace, drop or duplicate existing targets, even when every load figure is valid", () => {
    const original = { ...plan, scenarios: choices.map(choice => ({ name: choice.label, target: choice.target, weight: 1 })) };
    const run = (draft: StressDraft, allowed = choices) => compilePlan({ facts, draft }, allowed, {plan: original, limits});
    for (const refs of [["T2","T1"], ["T1","T1"], ["T1","T3"], ["T1","T2","T3"]]) {
      const draft = traffic();
      draft.targets = refs.map(target => ({target,weight:1}));
      expect(() => run(draft)).toThrow("reference");
    }
    expect(() => run(traffic(), [...choices].reverse())).toThrow("reference");
    expect(() => run(traffic(), [choices[0]!, { ...choices[1]!, target: {...choices[1]!.target, apiId:"other"} }])).toThrow("reference");
    expect(() => run({ ...traffic(), certainty: "uncertain" })).toThrow("uncertain");
    expect(original.scenarios.map(s=>s.name)).toEqual(["browse","create"]);
  });
  it("does not weaken per-document caps or per-location VU limits through edited permissions", () => {
    const source = { ...plan, termination: { durationMs: 300000, maxIterations: 18000 } };
    for (const excess of [{ maxRps:81 },{ iterations:18001 },{ seconds:301 },{maxVus:23}]) {
      const review = {...ceiling(source,22),...excess};
      expect(() => compilePlan({facts,draft:traffic()},choices,{plan:source,limits:review,vuLimit:22})).toThrow("traffic");
    }
  });
});
