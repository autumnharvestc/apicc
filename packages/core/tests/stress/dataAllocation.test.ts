import { describe, expect, it } from "vitest";
import { createDefaultRegistry } from "../../src/index.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { bindPreparedStressExecution, compileStressPlan } from "../../src/stress/execution.js";
import { StressPlanSchema, type StressPlan } from "../../src/stress/plan.js";
import { createStressAccumulator } from "../../src/stress/metrics.js";
import { createStressRequestGate } from "../../src/stress/requestGate.js";
import { runStressPlan } from "../../src/stress/plannedRunner.js";
import { createPreparedStressHost } from "../../src/stress/workflowSession.js";
import { compareStressReports } from "../../src/stress/compare.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { parseStressReport } from "../../src/stress/reportV2.js";
import { prepareTestData } from "../../src/testing/data.js";
import { createContractExecutionProject, contractExecutionIds as ids } from "../helpers/contractExecutionFixtures.js";

const datasetId = "10000000-0000-4000-8000-000000000080";
const target = { kind: "case", collectionId: ids.collection, apiId: ids.contract, caseId: ids.case } as const;
const base = { formatVersion: 1, target, environmentId: ids.environment,
  load: { kind: "constant-vus", vus: 2 }, maxVus: 2, termination: { maxIterations: 6 } };
const global = { mode: "global", exhaustion: "stop" } as const;
async function prepare(config: Partial<StressPlan>, values: string[] | null = ["a", "b", "c"]) {
  const project = createContractExecutionProject("http://127.0.0.1:18080");
  const folder = project.collections[0]!.folders[0]!.folders[0]!;
  folder.preOperations = []; folder.postOperations = [];
  const api = folder.apis[0]!;
  api.contract.request.auth = { kind: "none" };
  api.contract.request.path = "/{{seat}}";
  api.cases[0]!.preOperations = [];
  if (values) {
    project.datasets = [{ id: datasetId, formatVersion: 1, name: "Seats", columns: ["seat"], rows: values.map(seat => ({ seat })) }];
    api.cases[0]!.dataDriver = { kind: "dataset", datasetId };
    api.cases.push({ ...api.cases[0]!, id: "other" });
  }
  const snapshot = createProjectSnapshot(project);
  const compiled = compileStressPlan(snapshot, StressPlanSchema.parse({ ...base, ...config }));
  const preparedTestData = await prepareTestData(snapshot, compiled.targets.flatMap(t => t.dataSelections), { workspaceRoot: process.cwd() });
  return bindPreparedStressExecution(compiled, { snapshot, preparedTestData, credentialBindings: { versions: {}, resolve() { throw new Error("unused"); } } });
}
let sequence = 0;
async function execute(config: Partial<StressPlan>, values?: string[]) {
  const runId = `rows-${++sequence}`;
  const prepared = await prepare(config, values);
  const { compiled } = prepared;
  const evidence = createExecutionEvidenceCollector(compiled, []);
  const seen: [string, string][] = [];
  const host = createPreparedStressHost(prepared, { registry: createDefaultRegistry(), evidence,
    createManagedClient(owner) { return { name: "observed", canHandle: () => true, async close() {},
      async execute(request) {
        seen.push([owner, new URL(request.url).pathname.slice(1)]);
        return { status: 200, headers: {}, bodyText: "ok", timeMs: 1 };
      },
    }; },
  });
  const clock = { now: () => performance.now(), wallNow: () => Date.now(),
    sleep: (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => clearTimeout(timer), { once: true });
    }) };
  const report = await runStressPlan(prepared, { ...host, clock, evidence, signal: new AbortController().signal,
    metrics: createStressAccumulator(compiled.metricPlan, runId), runId,
    gate: createStressRequestGate({ clock, maxConcurrency: 2, authorizeRequest() {} }) });
  return { seen, report };
}

describe("dataset admission in planned stress runs", () => {
  it("attributes independent exhaustion to the VU owner even before a delayed peer is due", async () => {
    const schedule = { load: { kind: "constant-vus", vus: 1 } as const, delayMs: 0, maxVus: 1, termination: { durationMs: 1000 } };
    const scenarios = [{ name: "First", weight: 1, target, schedule },
      { name: "Second", weight: 1, target: { ...target, caseId: "other" }, schedule: { ...schedule, delayMs: 500 } }];
    const { seen, report } = await execute({ scenarios, termination: { durationMs: 1500 }, dataAllocation: global });
    expect(seen).toEqual([["1", "a"], ["1", "b"], ["1", "c"]]);
    expect(report.load.dataAllocation?.exhaustedAt).toEqual({ phase: "measurement", scenario: 0 });
    expect(report.scenarios).toMatchObject([
      { started: 3, observation: { stopReason: "data-exhausted", requests: { started: 3 } } },
      { started: 0, observation: { stopReason: "data-exhausted", startOffsetMs: null } },
    ]);
  });
  it("admits each real row once and drains without fabricating an extra failed or dropped iteration", async () => {
    const { seen, report } = await execute({ dataAllocation: global });
    expect(seen.map(s => s[1]).sort()).toEqual(["a", "b", "c"]);
    expect(report.load).toMatchObject({ stopReason: "data-exhausted",
      dataAllocation: { availableRows: 3, distinctRows: 3, warmupAssignments: 0, measurementAssignments: 3 } });
    expect(report.iterations).toMatchObject({ planned: 3, started: 3, completed: 3, dropped: 0, failed: 0 });
    expect(report.verdict.status).toBe("incomplete");
    expect(report.dataIdentity.datasetIds).toEqual([datasetId]);
    expect(renderStressHtml(report)).toContain("数据行已耗尽，提前停发");
    expect(renderStressHtml(report)).toContain("Measurement assignments");
    expect(() => parseStressReport({ ...report, load: { ...report.load, dataAllocation: undefined } })).toThrow();
  });
  it("keeps existing VU cursors by default, pins rows on demand and treats a policy change as incomparable", async () => {
    const legacy = await execute({ termination: { maxIterations: 2 } });
    expect(legacy.seen.map(s => s[1])).toEqual(["a", "a"]);
    const fixed = await execute({ dataAllocation: { mode: "per-vu", exhaustion: "stop" } });
    expect(fixed.seen).toHaveLength(6);
    expect(new Set(fixed.seen.map(pair => pair.join("/")))).toEqual(new Set(["1/a", "2/b"]));
    expect(fixed.report.load.dataAllocation?.distinctRows).toBe(2);
    expect(compareStressReports(legacy.report, legacy.report)).toMatchObject({ sameRun: true, directlyComparable: false });
    expect(legacy.report.runId).not.toBe(fixed.report.runId);
    expect(compareStressReports(legacy.report, fixed.report).mismatches).toContain("data");
    const short = await execute({ dataAllocation: { mode: "per-vu", exhaustion: "stop" } }, ["a"]);
    expect(short.seen).toEqual([["1", "a"]]);
    expect(short.report.load.stopReason).toBe("data-exhausted");
    const shared = await execute({ dataAllocation: { mode: "per-vu", exhaustion: "cycle" } }, ["a"]);
    expect(new Set(shared.seen.map(pair => pair.join("/")))).toEqual(new Set(["1/a", "2/a"]));
    expect(shared.report.load.dataAllocation).toMatchObject({ distinctRows: 1, measurementAssignments: 6 });
  });
  it("shares one cursor across scenarios using the same dataset and gives warmup no second allocation budget", async () => {
    const scenarios = [{ name: "First", weight: 1, target }, { name: "Second", weight: 1, target: { ...target, caseId: "other" } }];
    const mixed = await execute({ scenarios, dataAllocation: global });
    expect(mixed.seen.map(s => s[1]).sort()).toEqual(["a", "b", "c"]);
    expect(mixed.report.load.dataAllocation?.exhaustedAt).toEqual({ phase: "measurement", scenario: 1 });
    const warmup = await execute({ warmupMs: 1000, dataAllocation: global });
    expect(warmup.seen).toHaveLength(3);
    expect(warmup.report.iterations.started).toBe(0);
    expect(warmup.report.load).toMatchObject({ stopReason: "data-exhausted",
      dataAllocation: { warmupAssignments: 3, measurementAssignments: 0, exhaustedAt: { phase: "warmup" } } });
  });
  it("cycles within each agent's slice even for uneven datasets", async () => {
    const runs = await Promise.all([0, 1].map(index => execute({
      maxRequestConcurrency: 1, maxRps: 1, partition: { id: datasetId, index, count: 2 }, dataAllocation: { ...global, exhaustion: "cycle" },
    }, ["a", "b", "c", "d", "e"])));
    expect(runs.map(r => r.seen.map(s => s[1]).sort())).toEqual([["a","a","c","c","e","e"], ["b","b","b","d","d","d"]]);
  });
  it("tracks warmup and measurement separately without rewinding the global cursor", async () => {
    const { allocation } = await prepare({ dataAllocation: global });
    const { createRowAllocator } = await import("../../src/stress/dataAllocation.js");
    const allocator = createRowAllocator(allocation!);
    expect(allocator.claim("1", "1", true)).toBe(0);
    expect(allocator.claim("1", "2", false)).toBe(1);
    expect(allocator.claim("2", "3", false)).toBe(2);
    expect(allocator.claim("1", "4", false)).toBeNull();
    expect(allocator.summary).toMatchObject({ warmupAssignments: 1, measurementAssignments: 2 });
    expect(createRowAllocator(allocation!).claim("1", "1", false)).toBe(0);
  });
  it("rejects unsupported and ambiguous policies before requests", async () => {
    for (const config of [{ dataPolicy: "vu-round-robin" }, { target: { kind: "workflow", workflowId: ids.workflow } },
      { dataAllocation: { ...global, mode: "random" } }, { dataAllocation: { ...global, fallback: true } }])
      expect(StressPlanSchema.safeParse({ ...base, dataAllocation: global, ...config }).success).toBe(false);
    await expect(prepare({ dataAllocation: global }, null)).rejects.toThrow(/data source/);
    await expect(prepare({ dataAllocation: global }, [])).rejects.toThrow(/nonempty/);
    await expect(prepare({ partition: { id: datasetId, index: 0, count: 2 } })).rejects.toThrow(/across agents/);
    await expect(prepare({ dataAllocation: global, lifecycle: { setup: { workflowId: ids.workflow } } })).rejects.toThrow(/share a source/);
  });
});
