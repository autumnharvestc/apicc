import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { createDefaultRegistry, createProjectSnapshot } from "../../src/index.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { compareStressReports } from "../../src/stress/compare.js";
import { bindPreparedStressExecution, compileStressPlan, type StressClock } from "../../src/stress/execution.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { createStressAccumulator } from "../../src/stress/metrics.js";
import { StressPlanSchema } from "../../src/stress/plan.js";
import { runStressPlan } from "../../src/stress/plannedRunner.js";
import { StressReportV2Schema } from "../../src/stress/reportV2.js";
import { createStressRequestGate } from "../../src/stress/requestGate.js";
import { stressScenarioIndex } from "../../src/stress/scenarios.js";
import { createPreparedStressHost } from "../../src/stress/workflowSession.js";
import { prepareTestData } from "../../src/testing/data.js";
import { WorkflowSchema } from "../../src/workflow/model.js";
import { createContractExecutionProject, contractExecutionIds as ids } from "../helpers/contractExecutionFixtures.js";

const target = { kind: "case", collectionId: ids.collection, apiId: ids.contract, caseId: ids.case } as const;
const first = { name: "查询<订单>", weight: 3, target };
const second = { name: "提交订单", weight: 1, target: { kind: "workflow", workflowId: "pay" } } as const;
const plan = StressPlanSchema.parse({ formatVersion: 1, target, environmentId: ids.environment,
  load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 8 }, scenarios: [first, second] });

describe("weighted scenarios", () => {
  it("rejects ambiguous, inconsistent and unsupported definitions", () => {
    for (const scenarios of [[first], [first, first], [second, first], [first, { ...second, name: first.name }],
      [first, { ...second, target }], [first, { ...second, name: " " }], [first, { ...second, weight: 0 }],
      [first, { ...second, weight: 1.5 }], [first, { ...second, injected: true }]])
      expect(StressPlanSchema.safeParse({ ...plan, scenarios }).success).toBe(false);
    expect(StressPlanSchema.safeParse({ ...plan, dataPolicy: "vu-round-robin" }).success).toBe(false);
    expect(StressPlanSchema.safeParse({ ...plan, lifecycle: { setup: { workflowId: "x", outputs: { a: "b" } } } }).success).toBe(false);
    expect(() => compileStressPlan(createProjectSnapshot(createContractExecutionProject("http://127.0.0.1")), plan)).toThrow();
  });
  it("does not pin a periodic mix to agents with different speeds", () => {
    for (const weight of [1, 50, 100]) for (const count of [2, 4, 6]) for (let index=0; index<count; index++) {
      const weights=[{ weight },{ weight }];
      const iterations = (index+1)*10;
      const picks=Array.from({length:iterations},(_,i)=>stressScenarioIndex(weights,String(i+1),{index,count}));
      expect(picks.filter(i=>i===0)).toHaveLength(iterations/2);
    }
  });
  it("uses one smooth deterministic cycle for interleaved agent and worker launches", () => {
    const route = Array.from({ length: 8 }, (_, i) => stressScenarioIndex(plan.scenarios!, String(i + 1)));
    expect(route).toEqual([0, 0, 1, 0, 0, 0, 1, 0]);
    for (let i = 7; i >= 0; i--) expect(stressScenarioIndex(plan.scenarios!, String(Math.floor(i / 3) + 1),
      { count: 3, index: i % 3 })).toBe(route[i]);
    expect(() => stressScenarioIndex(plan.scenarios!, "0")).toThrow();
  });
  it.each([true, false])("isolates cookies after optional setup and reconciles results, setup=%s", async (setup) => {
    const seen: string[] = [], admitted: string[] = [];
    const server = createServer((req, res) => {
      const path = req.url!.split("?")[0]!.slice(1);
      seen.push(path + " " + (req.headers.cookie ?? ""));
      res.writeHead(path === "pay" ? 503 : 200, { "Set-Cookie": "last=" + path + "; Path=/" }); res.end("ok");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing address");
      const project = createContractExecutionProject("http://127.0.0.1:" + address.port);
      const asset = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
      asset.contract.request.auth = { kind: "none" }; asset.contract.request.path = "/query";
      const payment = structuredClone(asset); payment.contract.id = "10000000-0000-4000-8000-000000000022";
      payment.contract.request.path = "/pay"; project.collections[0]!.apis.push(payment);
      project.workflows = [WorkflowSchema.parse({ id: "pay", name: "Pay", executionVersion: 2, status: "enabled",
        nodes: [{ id: "http", kind: "request", apiId: payment.contract.id, caseId: ids.case }] })];
      if (setup) {
        const login = structuredClone(asset);
        login.contract.id = "10000000-0000-4000-8000-000000000023";
        login.contract.request.path = "/login";
        project.collections[0]!.apis.push(login);
        project.workflows.push(WorkflowSchema.parse({ id: "login", name: "Login", executionVersion: 2, status: "enabled",
          nodes: [{ id: "login", kind: "request", apiId: login.contract.id, caseId: ids.case }] }));
      }
      const snapshot = createProjectSnapshot(project), compiled = compileStressPlan(snapshot,
        setup ? { ...plan, lifecycle: { vuSetup: { workflowId: "login" } } } : plan);
      expect(compiled.targets).toHaveLength(setup ? 3 : 2);
      const preparedTestData = await prepareTestData(snapshot, compiled.targets.flatMap(t => [...t.dataSelections]), { workspaceRoot: process.cwd() });
      const prepared = bindPreparedStressExecution(compiled, { snapshot, preparedTestData, credentialBindings: { versions: {}, resolve() { throw new Error("unused"); } } });
      const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: snapshot.definitionRevision }, [], { maxSamples: 20 });
      const clock: StressClock = { now: () => performance.now(), wallNow: Date.now, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)) };
      const gate = createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest(request) { admitted.push(request.url); } });
      const host = createPreparedStressHost(prepared, { registry: createDefaultRegistry(), evidence });
      const report = await runStressPlan(prepared, { ...host, runId: "mixed", clock, gate, evidence,
        metrics: createStressAccumulator(compiled.metricPlan, "mixed"), signal: new AbortController().signal });
      expect(admitted).toHaveLength(setup ? 9 : 8);
      if (setup) expect(seen.shift()).toBe("login ");
      const initialCookie = setup ? "last=login" : "";
      expect(seen).toEqual(["query " + initialCookie, "query last=query", "pay " + initialCookie, "query last=query", "query last=query", "query last=query", "pay last=pay", "query last=query"]);
      expect(report.scenarios).toMatchObject([{ name: first.name, started: 6, passed: 6, failed: 0, latency: { availability: "available" } },
        { name: second.name, started: 2, passed: 0, failed: 2, latency: { availability: "available" } }]);
      expect(report.verdict.status).toBe("failed");
      const bad = structuredClone(report); bad.scenarios![0]!.started++;
      expect(StressReportV2Schema.safeParse(bad).success).toBe(false);
      const changed = structuredClone(report);
      expect(compareStressReports(report, changed)).toMatchObject({ sameRun: true, directlyComparable: false });
      changed.runId = "changed-weight";
      changed.plan.scenarios![1]!.weight++;
      expect(compareStressReports(report, changed).mismatches).toContain("target");
      const html = renderStressHtml(report);
      for (const content of ["查询&lt;订单&gt;", "提交订单", "实际启动占比", "Actual share of starts", "75%", "25%", "迭代 P95"])
        expect(html).toContain(content);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
});
