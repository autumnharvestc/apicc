import { describe, it, expect } from "vitest";
import { StressPlanSchema, WorkflowSchema } from "@apitern/core/schema";
import { compilePlan, defaultLimits } from "../../../src/renderer/src/ai/planCompiler.js";
import type { PlanFact, WorkflowDraft, StressDraft } from "../../../src/shared/ai/plan.js";

const choices = ["create", "read", "clean"].map(apiId => ({ label: apiId,
  target: { kind: "case" as const, apiId, collectionId: "module", caseId: "base" } }));
const facts: PlanFact[] = choices.map(({ label }, i) => ({ ref: "T" + (i + 1), name: label, method: "GET",
  calls: 1, inputs: i === 1 ? ["lookup"] : i === 2 ? ["orderId"] : [],
  outputs: i ? [] : [{ name: "orderId", required: true }] }));
const workflow = WorkflowSchema.parse({ id: "wf", name: "check", executionVersion: 2 });
const steps: WorkflowDraft["steps"] = facts.map((fact, i) => ({ target: fact.ref, source: i ? "T1" : "", output: i ? "orderId" : "",
  input: fact.inputs[0] ?? "", when: i === 1 ? "exists" : "always", equals: "", cleanup: i === 2, certainty: "supported", reason: "verify order" }));
describe("PLAN workflow proof", () => {
  it("connects checked extractor to a conditional assignment and cleanup, preserving the source", () => {
    const next = compilePlan({ facts, draft: { steps } }, choices, { workflow }).workflow!;
    expect(next.nodes.map(n => n.kind)).toEqual(["request", "condition", "assign", "request", "request"]);
    expect(next.nodes[2]).toMatchObject({ assignments: { lookup: { source: "vars", path: ["orderId"] } } });
    expect(next.edges.find(edge => edge.port === "false")?.to).toBe(next.nodes[4]!.id);
    expect(next.edges).toHaveLength(5);
    expect(workflow.nodes).toHaveLength(0);
  });
  it("refuses to wire a required input with no producer, including targets the model calls independent", () => {
    const missing = structuredClone(facts);
    missing[0]!.inputs = ["orderId"];
    expect(() => compilePlan({ facts: missing, draft: { steps } }, choices, { workflow })).toThrow("missing");
  });
  it.each([{ source: "T3" }, { target: "T1" }, { certainty: "uncertain" }, { output: "missing" }, { input: "missing" },
    { source: "" }, { target: "T7" }, { cleanup: true }, { script: "do-not-run()" }])("blocks unverified or unsafe links %o", patch => {
    const changed = structuredClone(steps);
    Object.assign(changed[1]!, patch);
    expect(() => compilePlan({ facts, draft: { steps: changed } }, choices, { workflow })).toThrow();
  });
});
const plan = StressPlanSchema.parse({ formatVersion: 1, target: choices[0]!.target, load: { kind: "constant-vus", vus: 1 },
  maxVus: 4, maxRps: 4, termination: { durationMs: 4000, maxIterations: 12 }, environmentId: "local" });
const schedule = { startRate: 1, maxVus: 1, iterations: 4, delaySeconds: 0, stages: [{ seconds: 2, rate: 1 }, { seconds: 2, rate: 1 }] };
const stress: StressDraft = { mode: "independent", maxRps: 3, certainty: "supported", assumption: "equal traffic",
  targets: facts.map(item => ({ target: item.ref, weight: 1 })), schedules: facts.map(() => structuredClone(schedule)) };
describe("PLAN traffic ceilings", () => {
  const limits = defaultLimits(plan, 4);
  it("builds bounded independent stages or a shared weighted schedule, keeps scope and predicts traffic", () => {
    const result = compilePlan({ facts, draft: stress }, choices, { plan, limits });
    expect(result.stress?.scenarios?.[1]?.schedule?.load.kind).toBe("stages");
    expect(result.stress?.environmentId).toBe("local");
    expect(result.requests).toBe(12);
    const weighted = compilePlan({ facts, draft: { ...stress, mode: "weighted", schedules: [schedule] } }, choices, { plan, limits });
    expect(weighted.stress?.scenarios?.[1]?.schedule).toBeUndefined();
    expect(weighted.stress?.load.kind).toBe("stages");
    expect(weighted.requests).toBe(4);
    expect(plan.scenarios).toBeUndefined();
  });
  it.each([{ maxRps: 5 }, { certainty: "uncertain" }, { schedules: [schedule] }, { maxRps: 2 },
    { targets: [...stress.targets].reverse() }, { schedules: stress.schedules.map(s => ({ ...s, iterations: 8 })) },
    { schedules: stress.schedules.map(s => ({ ...s, delaySeconds: 2 })) }])("rejects ambiguity or traffic escalation %o", patch => {
    expect(() => compilePlan({ facts, draft: Object.assign({}, stress, patch) }, choices, { plan, limits })).toThrow();
  });
});
