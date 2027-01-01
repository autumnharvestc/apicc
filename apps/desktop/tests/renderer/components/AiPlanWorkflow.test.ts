import { describe, expect, it } from "vitest";
import { WorkflowSchema } from "@apitern/core/schema";
import { compilePlan } from "../../../src/renderer/src/ai/planCompiler.js";
import { inspectWorkflow } from "../../../src/renderer/src/ai/planWorkflow.js";
import type { PlanFact, WorkflowDraft } from "../../../src/shared/ai/plan.js";

const choices = ["create", "lookup", "track", "delete"].map(apiId => ({ label: apiId, target:
  { kind: "case" as const, apiId, collectionId: "orders", caseId: "default" } }));
function setup() {
  const flow = WorkflowSchema.parse({ id: "orders", name: "orders", executionVersion: 2,
    nodes: [{ id: "create1", kind: "request", apiId: "create", caseId: "default" }] });
  const facts: PlanFact[] = choices.map(({ label }, i) => ({ ref: "T" + (i + 1), name: label,
    method: ["POST", "GET", "GET", "DELETE"][i]!, retained: i === 0,
    inputs: !i ? [] : [i === 2 ? "trackingNo" : "orderId"],
    outputs: i < 2 ? [{ name: i ? "trackingNo" : "orderId", required: i === 0 }] : [] }));
  const steps: WorkflowDraft["steps"] = facts.map((f, i) => ({ target: f.ref, source: i ? i === 2 ? "T2" : "T1" : "",
    input: f.inputs[0] ?? "", output: f.inputs[0] ?? "", certainty: "supported", reason: f.name,
    when: i === 2 ? "exists" : "always", equals: "", cleanup: i === 3 }));
  const inspect = () => inspectWorkflow(flow, steps, facts, choices);
  const run = (omitCleanup = false) => compilePlan({ facts, draft: { steps } }, choices, { workflow: flow, omitCleanup }).workflow!;
  return { flow, facts, steps, inspect, run };
}
describe("AI workflow graph proof", () => {
  it("E1 reuses the existing upstream without duplicating side effects and rejoins explicit cleanup", () => {
    const { run, inspect, flow } = setup();
    expect(inspect().issue).toBeUndefined();
    const result = run();
    expect(result.nodes.map(n => n.kind)).toEqual(["request", "request", "condition", "request", "request"]);
    expect(result.nodes[0]).toEqual(flow.nodes[0]);
    expect(result.edges[0]?.from).toBe("create1");
    expect(result.edges.find(e => e.port === "false")?.to).toBe(result.nodes[4]?.id);
    expect(run(true).nodes.map(n => n.kind)).toEqual(["request", "request", "condition", "request"]);
    expect(flow.nodes).toHaveLength(1);
    expect(flow.edges).toEqual([]);
  });
  it("E2 locates a missing link, allows manual repair, and rejects an optional output used unconditionally", () => {
    const { steps, inspect, run } = setup();
    steps[1]!.source = "";
    expect(inspect().items[1]?.issue).toBe("missing");
    expect(inspect().items[1]?.options).toEqual([{ name: "orderId", required: true, ref: "T1" }]);
    expect(() => run()).toThrow("missing");
    steps[1]!.source = "T1";
    expect(inspect().issue).toBeUndefined();
    steps[2]!.when = "always";
    expect(() => run()).toThrow("missing");
    steps[2]!.when = "equals";
    expect(() => run()).toThrow("missing");
    steps[2]!.equals = "express";
    expect(run().nodes[2]).toMatchObject({ predicate: { op: "eq", right: { value: "express" } } });
  });
  it("requires the same last writer across all paths, including conditional overwrites", () => {
    const { flow, inspect, run } = setup();
    flow.nodes.push({ kind: "condition", id: "cond", predicate: { op: "exists", value: { kind: "ref", source: "vars", path: ["orderId"] } } },
      { kind: "assign", id: "rewrite", assignments: { other: { kind: "literal", value: "x" } } },
      { kind: "noop", id: "join" });
    flow.edges.push({ id: "a", from: "create1", to: "cond" }, { id: "b", from: "cond", to: "rewrite", port: "true" },
      { id: "c", from: "cond", port: "false", to: "join" }, { id: "d", from: "rewrite", to: "join" });
    expect(inspect().issue).toBeUndefined();
    flow.nodes[2] = { kind: "assign", id: "rewrite", assignments: { orderId: { kind: "literal", value: "overwritten" } } };
    expect(inspect().items[1]?.options).toEqual([]);
    expect(() => run()).toThrow("missing");
    // One branch skips the producer entirely.
    flow.edges[0] = { id: "a", from: "cond", port: "true", to: "create1" };
    flow.edges[1] = { id: "b", from: "create1", to: "rewrite" };
    flow.nodes[2] = { kind: "noop", id: "rewrite" };
    expect(() => run()).toThrow("missing");
  });
  it("rejects cyclic, duplicate and disconnected graphs and missing retained sources", () => {
    const { flow, run } = setup();
    flow.nodes.push({ ...flow.nodes[0]!, id: "duplicate" });
    expect(() => run()).toThrow("terminal");
    flow.edges.push({ id: "edge", from: "create1", to: "duplicate" });
    expect(() => run()).toThrow("existing");
    flow.edges.push({ id: "cycle", from: "duplicate", to: "create1" });
    expect(() => run()).toThrow("terminal");
    flow.nodes.length = 0;
    flow.edges.length = 0;
    expect(() => run()).toThrow("existing");
  });
  it("does not let a missing optional extraction reveal an older assignment under the same name", () => {
    const { flow, inspect, run } = setup();
    flow.nodes.push({ kind: "assign", id: "old", assignments: { trackingNo: { kind: "literal", value: "previous" } } });
    flow.edges.push({ id: "edge", from: "create1", to: "old" });
    expect(inspect().items[2]?.options).toEqual([]);
    expect(() => run()).toThrow("missing");
  });
  it.each(["body", "sensitive", "multiple"] as const)("never adopts unsupported %s bindings", blockedInput => {
    const { facts, run } = setup();
    facts[1]!.blockedInput = blockedInput;
    expect(() => run()).toThrow("missing");
  });
  it("retained outputs removed, duplicated, overwritten or subject to recovery cannot authorize a request", () => {
    const { facts, flow, run } = setup();
    const output = facts[0]!.outputs[0]!;
    facts[0]!.outputs = [];
    expect(() => run()).toThrow("missing");
    facts[0]!.outputs = [output, output];
    expect(() => run()).toThrow("missing");
    facts[0]!.outputs = [output];
    facts[1]!.otherWrites = true;
    expect(() => run()).toThrow("missing");
    facts[1]!.otherWrites = false;
    const first = flow.nodes[0]!;
    if (first.kind === "request") first.policy = { onError: { mode: "recover", workflowId: "recover", timeoutMs: 100 } };
    expect(() => run()).toThrow("missing");
  });
});
