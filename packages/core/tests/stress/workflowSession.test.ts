import { describe, expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { createDefaultRegistry } from "../../src/index.js";
import { WorkflowRunner } from "../../src/workflow/runner.js";
import { WorkflowSchema } from "../../src/workflow/model.js";
import type { CaseExecutionDeps } from "../../src/runner/caseExecutor.js";
import { createContractExecutionProject, contractExecutionIds as ids } from "../helpers/contractExecutionFixtures.js";
import { createStressCaseSession } from "../../src/stress/caseSession.js";
import { runStressSchedule } from "../../src/stress/loadScheduler.js";
import { compileStressPlan } from "../../src/stress/execution.js";
import { StressPlanSchema } from "../../src/stress/plan.js";
import { createStressAccumulator } from "../../src/stress/metrics.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { createStressRequestGate } from "../../src/stress/requestGate.js";
import { createHttpSession } from "../../src/http/session.js";
import type { StressClock } from "../../src/stress/execution.js";
import { createServer } from "node:http";
import { workflowReportScenarios } from "../helpers/contractExecutionFixtures.js";
import { bindPreparedStressExecution } from "../../src/stress/execution.js";
import { prepareTestData } from "../../src/testing/data.js";
import { prepareWorkflowExecution } from "../../src/workflow/prepared.js";
import { createStressWorkflowSession, createPreparedStressHost } from "../../src/stress/workflowSession.js";
import type { StressVuHostContext, StressMetricEvent } from "../../src/stress/execution.js";
import { createHttpClient } from "../../src/http/client.js";
import { runStressPlan } from "../../src/stress/plannedRunner.js";
import { parseStressReport } from "../../src/stress/reportV2.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { workflowPlanRequests } from "../../src/workflow/plan.js";
import { testDataSelectionsForRequests } from "../../src/testing/data.js";
import { createPluginCatalog } from "../../src/plugin/catalog.js";
import { installSdkContributions } from "../../src/plugin/sdkAdapter.js";
import { assertStressTargetAllowed } from "../../src/stress/safety.js";
import { createPluginRegistry } from "../../src/plugin/registry.js";

const clock: StressClock = { now: () => performance.now(), wallNow: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

async function noScriptFixture(workflow = false, lifecycle = false, configure?: (project: ReturnType<typeof createContractExecutionProject>) => void,
  compileOptions?: import("../../src/stress/execution.js").StressCompileOptions, iterations = 1, vus = 1) {
  const project = createContractExecutionProject("http://127.0.0.1:18080");
  const collection = project.collections[0]!, outer = collection.folders[0]!, inner = outer.folders[0]!;
  for (const container of [collection, outer, inner]) { container.preOperations = []; container.postOperations = []; }
  const asset = inner.apis[0]!;
  asset.contract.request.auth = { kind: "none" }; asset.contract.request.path = "/plain";
  asset.cases[0]!.preOperations = []; asset.cases[0]!.postOperations = [];
  const flow = (id: string) => WorkflowSchema.parse({ id, name: id, executionVersion: 2, status: "enabled",
    nodes: [{ id: "http", kind: "request", apiId: ids.contract, caseId: ids.case }] });
  project.workflows = [flow("plain"), flow("setup"), flow("vuSetup"), flow("vuTeardown"), flow("teardown")];
  configure?.(project);
  const snapshot = createProjectSnapshot(project);
  const compiled = compileStressPlan(snapshot, StressPlanSchema.parse({ formatVersion: 1,
    target: workflow ? { kind: "workflow", workflowId: "plain" } : { kind: "case", collectionId: ids.collection, apiId: ids.contract, caseId: ids.case },
    environmentId: ids.environment, load: { kind: "constant-vus", vus }, maxVus: vus, termination: { maxIterations: iterations },
    ...(lifecycle ? { lifecycle: Object.fromEntries(["setup", "vuSetup", "vuTeardown", "teardown"].map(role => [role, { workflowId: role }])) } : {}) }), compileOptions);
  const preparedTestData = await prepareTestData(snapshot, compiled.targets.flatMap(target => [...target.dataSelections]), { workspaceRoot: process.cwd() });
  return bindPreparedStressExecution(compiled, { snapshot, preparedTestData, credentialBindings: { versions: {}, resolve() { throw new Error("unused"); } } });
}

async function preparedFixture(baseUrl: string) {
  const project = createContractExecutionProject(baseUrl);
  const asset = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
  asset.contract.request.auth = { kind: "none" }; asset.contract.request.path = "/retry";
  if (asset.contract.request.protocol === "http") asset.contract.request.method = "GET";
  asset.cases[0]!.assertions = [{ id: "status", target: "status", op: "eq", expected: "200" }];
  asset.cases[0]!.preOperations.push({ id: "input-header", type: "script", content: 'pm.request.headers["X-Vu"] = pm.variables.get("who") ?? "missing";' });
  const recover = structuredClone(asset); recover.contract.id = "10000000-0000-4000-8000-000000000021"; recover.contract.request.path = "/recover";
  project.collections[0]!.apis.push(recover);
  const scenarios = workflowReportScenarios(ids.contract, ids.case);
  const [retry, or, recovered, noop] = scenarios;
  const retryNode = retry!.nodes[0]!;
  if (retryNode.kind === "request" && "policy" in retryNode && retryNode.policy?.retry) retryNode.policy.retry.retryOn = ["http"];
  const recoveredNode = recovered!.nodes[0]!;
  if (recoveredNode.kind === "request") recoveredNode.apiId = recover.contract.id;
  const root = WorkflowSchema.parse({ id: "root", name: "combo", status: "enabled", executionVersion: 2, inputs: { who: { required: true } },
    outputs: { unused: { kind: "ref", source: "vars", path: ["not-exported-by-this-root"] } },
    nodes: [{ id: "copy", kind: "assign", assignments: { who: { kind: "ref", source: "inputs", path: ["who"] } } },
      { id: "retry", kind: "subflow", workflowId: retry!.id }, { id: "or", kind: "subflow", workflowId: or!.id }, { id: "recover", kind: "subflow", workflowId: recovered!.id }],
    edges: [{ id: "a", from: "copy", to: "retry" }, { id: "b", from: "retry", to: "or" }, { id: "c", from: "or", to: "recover" }] });
  // Each F5 child explicitly receives the input; this is never cross-root ambient state.
  for (const flow of [retry!, recovered!]) if (flow.executionVersion === 2) {
    flow.inputs = { who: { required: true } };
    flow.nodes.unshift({ id: "copy", kind: "assign", assignments: { who: { kind: "ref", source: "inputs", path: ["who"] } } });
    flow.edges.push({ id: "copy-request", from: "copy", to: "request" });
  }
  if (root.executionVersion === 2) for (const node of root.nodes) if (node.kind === "subflow" && node.id !== "or") node.inputs = { who: { kind: "ref", source: "vars", path: ["who"] } };
  project.workflows = [root, ...scenarios];
  const snapshot = createProjectSnapshot(project);
  const compiled = compileStressPlan(snapshot, StressPlanSchema.parse({ formatVersion: 1, target: { kind: "workflow", workflowId: "root", inputs: { who: "default" } },
    environmentId: ids.environment, load: { kind: "constant-vus", vus: 2 }, maxVus: 2, termination: { maxIterations: 4 },
    lifecycle: { setup: { workflowId: noop!.id }, vuSetup: { workflowId: noop!.id }, vuTeardown: { workflowId: noop!.id }, teardown: { workflowId: noop!.id } } }));
  const preparedTestData = await prepareTestData(snapshot, compiled.targets.flatMap((target) => [...target.dataSelections]), { workspaceRoot: process.cwd() });
  return bindPreparedStressExecution(compiled, { snapshot, credentialBindings: { versions: {}, resolve: () => { throw new Error("No credentials expected"); } }, preparedTestData });
}

describe("stress workflow host wiring", () => {
  async function runLogFixture(prepared: Awaited<ReturnType<typeof noScriptFixture>>, trial?: true) {
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, ["secret-credential"]);
    const host = createPreparedStressHost(prepared, { registry: createDefaultRegistry(), evidence, trial,
      createManagedClient: () => ({ name: "http", canHandle: () => true, async close() {},
        async execute() { return { status: 200, headers: {}, bodyText: "private-body", timeMs: 1 }; } }) });
    return runStressPlan(prepared, { ...host, runId: "log", clock, evidence,
      metrics: createStressAccumulator(prepared.compiled.metricPlan, "log"), signal: new AbortController().signal,
      gate: createStressRequestGate({ clock, maxConcurrency: prepared.compiled.plan.maxVus, authorizeRequest() {} }) });
  }

  it("records redacted workflow and node names from the prepared definition without changing their metric keys", async () => {
    const prepared = await noScriptFixture(true, false, project => {
      project.workflows[0]!.name = "Checkout <order>";
      project.workflows[0]!.nodes[0]!.label = "Submit secret-credential";
    });
    const report = await runLogFixture(prepared);
    const key = JSON.stringify(["plain", "http"]);
    expect(report.nodeLabels).toEqual([{ key, workflow: "Checkout <order>", node: "Submit [REDACTED]", step: 1 }]);
    expect(report.nodes[0]).toMatchObject({ key, workflowId: "plain", nodeId: "http", visits: 1 });
    const html = renderStressHtml(report);
    const section = html.match(/data-section="nodes"[\s\S]*?<\/section>/)?.[0];
    expect(section).toContain("Checkout &lt;order&gt; / Submit [REDACTED]");
    expect(section).toContain("<code>plain / http</code>");
    expect(html).not.toContain("secret-credential");
    expect(() => parseStressReport({ ...report, nodeLabels: [...report.nodeLabels!, ...report.nodeLabels!] })).toThrow();
  });

  it("reserves measurement samples when eight VUs run folder setup before the first request", async () => {
    const prepared = await noScriptFixture(false, false, project => {
      const folder = project.collections[0]!.folders[0]!.folders[0]!;
      folder.preOperations = [{ id: "before", type: "script", content: 'pm.variables.set("a", "ready")' }];
      folder.apis[0]!.cases[0]!.preOperations = [{ id: "log", type: "script", content: 'console.log(pm.variables.get("a"))' }];
    }, {}, 16, 8);
    const report = await runLogFixture(prepared);
    expect(report.requests.completed).toBe(16);
    expect(report.consoleSamples?.samples).toHaveLength(8);
    expect(report.consoleSamples?.samples.some(sample => sample.phase === "measurement" && sample.entries.some(entry => entry.message === "ready"))).toBe(true);
  });

  it("counts omitted workflow cleanup messages even after the last case result was observed", async () => {
    const prepared = await noScriptFixture(true, false, project => {
      project.collections[0]!.folders[0]!.folders[0]!.postOperations = [{ id: "cleanup", type: "script",
        content: 'for (let i = 0; i < 150; i++) console.log("line-" + i); throw new Error("cleanup failed")' }];
    });
    const report = await runLogFixture(prepared, true);
    const sample = report.consoleSamples?.samples[0];
    expect(sample?.entries.at(-1)).toMatchObject({ code: "script-failed", message: "cleanup failed" });
    expect(sample?.omitted).toBeGreaterThan(50);
  });

  it("preserves a throwing workflow container log when there is no case row", async () => {
    const prepared = await noScriptFixture(true, false, project => {
      project.collections[0]!.folders[0]!.folders[0]!.preOperations = [{ id: "before", type: "script",
        content: 'console.warn("pre secret-credential"); throw new Error("setup failed")' }];
    });
    const report = await runLogFixture(prepared, true);
    expect(report.requests.started).toBe(0);
    expect(report.consoleSamples?.samples).toMatchObject([{ phase: "measurement", nodeId: "http", workflowId: "plain",
      entries: expect.arrayContaining([expect.objectContaining({ message: "pre [REDACTED]" }),
        expect.objectContaining({ code: "script-failed", message: "setup failed" })]) }]);
  });

  it.each([false, true])("retains bounded, redacted console samples for successful cases (workflow %s)", async workflow => {
    const prepared = await noScriptFixture(workflow, false, project => {
      const api = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
      api.cases[0]!.preOperations = [{ id: "pre", type: "script", content: 'console.info("before <tag> secret-credential")' }];
      api.cases[0]!.postOperations = [{ id: "post", type: "script", content: 'console.warn("after")' }];
    }, { evidenceMaxSamples: 2 }, 5);
    const report = await runLogFixture(prepared);
    expect(report.requests.completed).toBe(5);
    expect(report.failureEvidence).toEqual([]);
    expect(report.consoleSamples).toMatchObject({ limit: 2, omitted: 3, samples: ["1", "2"].map(iterationId => ({
      vuId: "1", iterationId, caseId: ids.case, phase: "measurement",
      ...(workflow ? { nodeId: "http", workflowId: "plain" } : {}),
      entries: expect.arrayContaining([expect.objectContaining({ source: "pre", level: "info", message: "before <tag> [REDACTED]" }),
        expect.objectContaining({ source: "post", level: "warn", message: "after" })]),
    })) });
    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(/secret-credential|private-body/);
    const restored = parseStressReport(JSON.parse(serialized));
    const html = renderStressHtml(restored);
    expect(html).toContain("before &lt;tag&gt; [REDACTED]");
    expect(html).not.toContain("<tag>");
    expect(html).toContain("压测日志采样");
  });

  it("preserves a workflow node timeout while queued behind an RPS limit", async () => {
    const prepared = await noScriptFixture(true, false, project => {
      project.workflows[0] = WorkflowSchema.parse({ id: "plain", name: "plain", executionVersion: 2, status: "enabled",
        nodes: [{ id: "first", kind: "request", apiId: ids.contract, caseId: ids.case },
          { id: "next", kind: "request", apiId: ids.contract, caseId: ids.case, policy: { timeoutMs: 35 } }],
        edges: [{ id: "edge", from: "first", to: "next" }] });
    });
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, []);
    const host = createPreparedStressHost(prepared, { registry: createPluginRegistry(), evidence,
      createManagedClient: () => ({ name: "http", canHandle: () => true, async close() {},
        async execute() { return { status: 200, headers: {}, bodyText: "ok", timeMs: 1 }; } }) });
    const gate = createStressRequestGate({ clock, maxConcurrency: 1, maxRps: 1, authorizeRequest() {} });
    const report = await runStressPlan(prepared, { ...host, runId: "timeout", clock, evidence, gate,
      metrics: createStressAccumulator(prepared.compiled.metricPlan, "timeout"), signal: new AbortController().signal });
    expect(report.requests.completed).toBe(1);
    expect(report.iterations).toMatchObject({ failed: 1, aborted: 0 });
  });

  it.each([true, false])("counts a withdrawn permit as an aborted iteration, not a failed business result (workflow %s)", async workflow => {
    const prepared = await noScriptFixture(workflow);
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, []);
    const host = createPreparedStressHost(prepared, { registry: createPluginRegistry(), evidence });
    const gate = createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} });
    const guard = new AbortController();
    gate.guardAdmissions!(guard.signal);
    guard.abort();
    const report = await runStressPlan(prepared, { ...host, runId: "withdrawn", clock, evidence, gate,
      metrics: createStressAccumulator(prepared.compiled.metricPlan, "withdrawn"), signal: new AbortController().signal });
    expect(report.requests.started).toBe(0);
    expect(report.iterations).toMatchObject({ completed: 0, failed: 0, aborted: 1 });
    expect(report.verdict.passed).toBe(false);
  });

  it.each([false, true])("executes a prepared HTTP case (engine-free=%s)", async (engineFree) => {
    const prepared = await noScriptFixture();
    const registry = engineFree ? createPluginRegistry() : createDefaultRegistry();
    if (engineFree) expect(registry.getScriptEngine("javascript")).toBeUndefined();
    const sent: string[] = [];
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, []);
    const host = createPreparedStressHost(prepared, { registry, evidence, createManagedClient: () => ({ name: "http", canHandle: () => true,
      async execute(request) { sent.push(request.url); return { status: 200, headers: {}, bodyText: "ok", timeMs: 1 }; }, async close() {} }) });
    const report = await runStressPlan(prepared, { ...host, runId: "plain", clock, evidence, metrics: createStressAccumulator(prepared.compiled.metricPlan, "plain"),
      signal: new AbortController().signal, gate: createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} }) });
    expect(report.requests.completed).toBe(1);
    expect(sent).toEqual(["http://127.0.0.1:18080/plain"]);
  });

  it.each(["case-post", "inherited-post", "lifecycle-post"])("rejects the complete scripted closure before any HTTP request: %s", async (kind) => {
    const prepared = await noScriptFixture(false, true, project => {
      if (kind === "case-post") project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.cases[0]!.postOperations.push({ id: "script", type: "script", content: "true" });
      if (kind === "inherited-post") project.collections[0]!.postOperations.push({ id: "script", type: "script", content: "true" });
      if (kind === "lifecycle-post") {
        const api = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
        api.cases.push({ ...structuredClone(api.cases[0]!), id: "cleanup", postOperations: [{ id: "cleanup-script", type: "script", content: "true" }] });
        project.workflows[4] = WorkflowSchema.parse({ id: "teardown", name: "teardown", status: "enabled", executionVersion: 2,
          nodes: [{ id: "http", kind: "request", apiId: ids.contract, caseId: "cleanup" }] });
      }
    });
    let requests = 0;
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, []);
    expect(() => createPreparedStressHost(prepared, { registry: createPluginRegistry(), evidence, createManagedClient: () => ({ name: "http", canHandle: () => true,
      async execute() { requests++; return { status: 200, headers: {}, bodyText: "ok", timeMs: 1 }; }, async close() {} }) })).toThrow(/javascript/);
    expect(requests).toBe(0);
  });

  it("applies compiled evidence budgets to the real final report with an externally supplied default collector", async () => {
    const prepared = await noScriptFixture(false, false, undefined, { evidenceMaxSamples: 2,
      evidenceLimits: { bodyBytes: 64, valueBytes: 32, caseBytes: 2048, reportBytes: 32768 } }, 4);
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, []);
    const host = createPreparedStressHost(prepared, { registry: createDefaultRegistry(), evidence, createManagedClient: () => ({ name: "http", canHandle: () => true,
      async execute() { return { status: 503, headers: { authorization: "private-marker" }, bodyText: `private-marker ${"x".repeat(10000)}`, timeMs: 1 }; }, async close() {} }) });
    let generatorAtProjection: unknown;
    const boundedEvidence = { ...evidence, projectStressReport: ((raw, retained) => {
      generatorAtProjection = raw.generator;
      return evidence.projectStressReport(raw, retained);
    }) as typeof evidence.projectStressReport };
    const report = await runStressPlan(prepared, { ...host, runId: "budget", clock, evidence: boundedEvidence, metrics: createStressAccumulator(prepared.compiled.metricPlan, "budget"),
      signal: new AbortController().signal, gate: createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} }) });
    expect(report.requests.failed).toBe(4);
    expect(report.endpoints).toMatchObject([{ apiId: ids.contract, label: expect.any(String), requests: { failed: 4 },
      errors: [{ kind: "http", status: 503, count: 4, sample: { vu: 1, iteration: 1 } }] }]);
    expect(report.failureEvidence).toHaveLength(2);
    expect(report.failureEvidence!.every(sample => Buffer.byteLength(sample.response!.body.text) <= 64 && sample.response!.body.truncated)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(report))).toBeLessThanOrEqual(32768);
    expect(JSON.stringify(report)).not.toContain("private-marker");
    expect(generatorAtProjection).toMatchObject({ availability: "available" });
    expect(report.generator).toEqual(generatorAtProjection);
  });

  it.each([false, true])("delivers invocation request settings to target and all lifecycle leaf requests (workflow=%s)", async (workflow) => {
    const prepared = await noScriptFixture(workflow, true);
    const totals: number[] = [];
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.compiled.definitionRevision }, []);
    const host = createPreparedStressHost(prepared, { registry: createDefaultRegistry(), evidence, createManagedClient: () => ({ name: "http", canHandle: () => true,
      async execute(_request, options) { totals.push(options.totalTimeoutMs); return { status: 200, headers: {}, bodyText: "ok", timeMs: 1 }; }, async close() {} }) },
    { requestSettings: { totalTimeoutMs: 1234 } });
    const report = await runStressPlan(prepared, { ...host, runId: "settings", clock, evidence, metrics: createStressAccumulator(prepared.compiled.metricPlan, "settings"),
      signal: new AbortController().signal, gate: createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} }) });
    expect(report.lifecycle.map(step => step.state)).toEqual(["passed", "passed", "passed", "passed"]);
    expect(report.endpoints).toMatchObject([{ apiId: ids.contract, requests: { eligibleCompleted: 1 }, errors: [] }]);
    expect(report.requests.completed).toBe(1);
    expect(totals).toEqual([1234, 1234, 1234, 1234, 1234]);
  });
  it("F7a checks the SDK rewritten workflow first hop through the borrowed transport", async () => {
    let hits = 0, closes = 0;
    const server = createServer((_request, response) => { hits++; response.end("ok"); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const denied = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
    const allowed = "http://127.0.0.1:1";
    const project = createContractExecutionProject(allowed);
    project.stressPolicy = { trustedOrigins: [allowed], deniedOrigins: [denied] };
    const asset = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
    asset.contract.request.auth = { kind: "none" };
    const snapshot = createProjectSnapshot(project);
    const target = prepareWorkflowExecution({ snapshot, credentialBindings: { versions: {}, resolve() { throw Error("No credentials expected"); } } }, ids.workflow, { environmentId: ids.environment });
    const registry = createDefaultRegistry(), catalog = createPluginCatalog();
    const transaction = catalog.begin({ manifestVersion: 1, id: "example.workflow-hop", name: "workflow-hop", version: "0.1.0", apiVersion: 1,
      engines: { apicc: ">=0.1.0 <0.2.0" }, entry: "./index.js", capabilities: ["protocol"],
      contributions: [{ kind: "protocol", id: "example.workflow-hop/protocol.http" }] }, {});
    transaction.context.register({ kind: "protocol", id: "example.workflow-hop/protocol.http", supports: ["http"],
      execute: (request, context) => context.transport.execute({ ...request, url: `${denied}/rewritten-workflow` }) });
    transaction.commit();
    installSdkContributions(registry, catalog, { protocol: { http: "example.workflow-hop/protocol.http" } });
    const authorized: string[] = [];
    const gate = createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest(request) { authorized.push(request.url); } });
    const signal = new AbortController().signal;
    const host: StressVuHostContext = { runId: "first-hop", vuId: "1", signal, clock, gate, lifecycle: undefined,
      observation: () => ({ phase: "measurement", atMs: clock.now() }), observe() {}, reportLifecycle: () => ({}) };
    const httpSession = createHttpSession(), client = createHttpClient();
    const session = createStressWorkflowSession(target, { registry, evidence: createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: snapshot.definitionRevision }, []),
      resources: { httpSession, client: { ...client, async close() { closes++; await client.close(); } } },
    }, { host, initialInputs: {}, beforeSend(request) {
      assertStressTargetAllowed({ url: request.url, policy: project.stressPolicy, concurrency: 1, confirmedTargetOrigins: [allowed] });
    } });
    try {
      expect(registry.getProtocol({ protocol: "http", method: "GET", url: `${allowed}/allowed`, headers: {}, query: [], auth: { kind: "none" } })?.sdkProtocol).toBe(true);
      const result = await session.execute({ runId: host.runId, vuId: host.vuId, iterationId: "1", phase: "measurement", stageId: null, scheduledOffsetMs: 0, signal });
      expect.soft(hits).toBe(0);
      expect.soft(result.state).toBe("failed");
      expect.soft(authorized).toEqual([]);
    } finally {
      await session.close({ reason: "iteration-budget", signal, allowNetworkCleanup: true });
      expect(closes).toBe(0);
      await client.close(); await httpSession.close();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it("blocks the actual final request in both a root and a nested workflow", async () => {
    const project = createContractExecutionProject("http://localhost:18080");
    project.workflows.push(WorkflowSchema.parse({ id: "parent", name: "parent", executionVersion: 2,
      nodes: [{ id: "child", kind: "subflow", workflowId: ids.workflow }], edges: [] }));
    const run = { snapshot: createProjectSnapshot(project), credentialBindings: { versions: {}, resolve: () => "secret" } };
    let sent = 0; const urls: string[] = [];
    const registry = createDefaultRegistry();
    registry.registerProtocol({ name: "http", canHandle: () => true, execute: async () => { sent++; return { status: 200, headers: {}, bodyText: "ok", timeMs: 1 }; } });
    const runner = new WorkflowRunner({ registry });
    const options = { environmentId: ids.environment, beforeSend: (request: Parameters<NonNullable<CaseExecutionDeps["beforeSend"]>>[0]) => {
      urls.push(request.url); throw new Error("denied-final-target");
    } };
    const rootResult = await runner.run(run, ids.workflow, options);
    const child = await runner.run(run, "parent", options);
    expect([rootResult.verdict, child.verdict]).toEqual(["failed", "failed"]);
    expect(sent).toBe(0);
    expect(urls).toEqual(["http://localhost:18080/nested/items", "http://localhost:18080/nested/items"]);
  });

  it("leaves a borrowed VU client and cookie session with their owner", async () => {
    const run = { snapshot: createProjectSnapshot(createContractExecutionProject("http://localhost:18080")), credentialBindings: { versions: {}, resolve: () => "secret" } };
    const registry = createDefaultRegistry(); let closes = 0;
    const client = { name: "http", canHandle: () => true, execute: async () => ({ status: 200, headers: {}, bodyText: "ok", timeMs: 1 }), close: async () => { closes++; } };
    const httpSession = createHttpSession();
    const session = createStressCaseSession({ run, collectionId: ids.collection, apiId: ids.contract, caseId: ids.case, environmentId: ids.environment }, {
      createManagedClient: () => client, managedClient: client, httpSession,
      resolveProtocol: (request) => registry.getProtocol(request), resolveAuth: (type) => registry.getAuth(type), resolveAssert: (op) => registry.getAssert(op), scriptEngine: registry.getScriptEngine("javascript")!,
    }, { workerId: 1 });
    const unsampled = await session.execute(); await session.close(); await session.close();
    expect(unsampled.console).toBeUndefined();
    expect(closes).toBe(0);
    await httpSession.storeResponseCookies("http://localhost/", [["set-cookie", "still=owned"]]);
    expect(await httpSession.getCookieHeader("http://localhost/")).toBe("still=owned");
    await client.close(); await httpSession.close();
  });

  it("waits for run owner cleanup before finished even when setup fails", async () => {
    const snapshot = createProjectSnapshot(createContractExecutionProject("http://localhost:18080"));
    const compiled = compileStressPlan(snapshot, StressPlanSchema.parse({ formatVersion: 1, target: { kind: "workflow", workflowId: ids.workflow }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } }));
    let closeEntered!: () => void; let release!: () => void; let finishes = 0;
    const entered = new Promise<void>((resolve) => { closeEntered = resolve; });
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const closing = runStressSchedule(compiled.schedule, {
      runId: "close-run", clock, signal: new AbortController().signal,
      gate: createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} }),
      metrics: createStressAccumulator(compiled.metricPlan, "close-run"), evidence: createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: snapshot.definitionRevision }, []),
      execution: { lifecycle: { setup: { workflowId: ids.workflow } } },
      runLifecycle: async () => { throw new Error("setup failed"); },
      createVu: async () => { throw new Error("VU must not start"); },
      closeRun: async () => { closeEntered(); await barrier; },
      onProgress: (progress) => { if (progress.state === "finished") finishes++; },
    });
    // Setup always yields; this also makes the old missing close hook fail without a wait timeout.
    await Promise.race([entered, closing]);
    expect(finishes).toBe(0);
    release(); const result = await closing;
    expect(finishes).toBe(1); expect(result.completeness.execution.reasons).toContain("setup-failed");
  });

  it("keeps two VUs isolated across two prepared F5 retry/OR/recover iterations and retains real failures", async () => {
    const requests: Array<{ who: string; cookie: string; path: string }> = [];
    const server = createServer((request, response) => {
      const who = String(request.headers["x-vu"]); const path = new URL(request.url!, "http://local").pathname;
      const cookie = request.headers.cookie ?? "";
      requests.push({ who, cookie, path });
      if (path === "/recover" || (path === "/retry" && !cookie.includes("retry=ready"))) {
        response.writeHead(503, { "Set-Cookie": `retry=ready; Path=/` }); response.end("failed");
      } else { response.writeHead(200, { "Set-Cookie": `owner=${who}; Path=/` }); response.end("ok"); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing server address");
    const prepared = await preparedFixture(`http://127.0.0.1:${address.port}`);
    const events: StressMetricEvent[] = [];
    const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: prepared.run.snapshot.definitionRevision }, [], { maxSamples: 20 });
    const gate = createStressRequestGate({ clock, maxConcurrency: 2, authorizeRequest() {} });
    const registry = createDefaultRegistry();
    const compiled = prepared.compiled.workflowPlans[0]!;
    const target = prepareWorkflowExecution(prepared.run, "root", { environmentId: ids.environment, compiledPlan: compiled });
    expect(target.plan).toBe(compiled); expect(target.run.snapshot).toBe(prepared.run.snapshot);
    const sessions = ["left", "right"].map((vuId) => {
      const host: StressVuHostContext = { runId: "run", vuId, signal: new AbortController().signal, clock, gate, lifecycle: undefined,
        observation: () => ({ phase: "measurement", atMs: clock.now() }), observe: (event) => { events.push(event); }, reportLifecycle: () => ({}) };
      return createStressWorkflowSession(target, { registry, evidence }, { host, initialInputs: { who: vuId } });
    });
    try {
      const results = [];
      for (let iteration = 0; iteration < 2; iteration++) results.push(...await Promise.all(sessions.map((session, index) => session.execute({
        runId: "run", vuId: index ? "right" : "left", iterationId: `${index}-${iteration}`, phase: "measurement", stageId: null, scheduledOffsetMs: 0, signal: new AbortController().signal,
      }))));
      expect(results.map((result) => result.state)).toEqual(["passed", "passed", "passed", "passed"]);
      expect(requests.filter((request) => request.path === "/retry").map((request) => [request.who, request.cookie.includes(`owner=${request.who}`)])).toEqual([
        ["left", false], ["right", false], ["left", false], ["right", false], ["left", true], ["right", true],
      ]);
      expect(events.filter((event) => event.kind === "case")).toHaveLength(10);
      expect(events.filter((event) => event.kind === "case" && !event.ok)).toHaveLength(6);
      const metrics = createStressAccumulator(prepared.compiled.metricPlan, "run");
      events.forEach(event => metrics.observe(event));
      const endpoints = metrics.snapshot().endpoints;
      expect(endpoints).toHaveLength(2);
      expect(endpoints.find(row => row.apiId === ids.contract)).toMatchObject({ requests: { eligibleCompleted: 6, failed: 2 } });
      expect(endpoints.find(row => row.apiId !== ids.contract)).toMatchObject({ requests: { eligibleCompleted: 4, failed: 4 } });
      expect(events.filter((event) => event.kind === "http").reduce((sum, event) => sum + (event.kind === "http" ? event.started : 0), 0)).toBe(10);
      expect(events.filter((event) => event.kind === "http").reduce((sum, event) => sum + (event.kind === "http" ? event.completed : 0), 0)).toBe(10);
      const caseRows = events.filter((event) => event.kind === "case");
      expect(caseRows.filter((row) => row.requestStarted && row.requestCompleted)).toHaveLength(10);
      expect(events.filter((event) => event.kind === "node" && event.nodeKey === JSON.stringify(["root", "recover"]))).toHaveLength(4);
      expect(events.filter((event) => event.kind === "node").every((event) => event.kind === "node" && event.durationMs >= 0)).toBe(true);
    } finally {
      await Promise.all(sessions.map((session) => session.close({ reason: "iteration-budget", signal: new AbortController().signal, allowNetworkCleanup: true })));
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
    const other = { ...prepared.run, snapshot: { ...prepared.run.snapshot } };
    expect(() => prepareWorkflowExecution(other, "root", { environmentId: ids.environment, compiledPlan: compiled })).toThrow(/快照|snapshot/);
    expect(() => prepareWorkflowExecution(prepared.run, "root", { environmentId: ids.environment, compiledPlan: { ...compiled } })).toThrow(/快照|snapshot/);
    await expect(new WorkflowRunner({ registry }).runPrepared({ ...target })).rejects.toThrow(/owner/);
  });

  it("shares case/lifecycle Cookie and client ownership, maps explicit outputs, and skips network teardown after user stop", async () => {
    const seen: Array<{ owner: string; path: string; cookie: string }> = [];
    const server = createServer((request, response) => {
      const path = new URL(request.url!, "http://local").pathname.slice(1);
      seen.push({ owner: String(request.headers["x-owner"]), path, cookie: request.headers.cookie ?? "" });
      response.writeHead(200, { "Set-Cookie": `last=${path}; Path=/` }); response.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing address");
    const project = createContractExecutionProject(`http://127.0.0.1:${address.port}`);
    const asset = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
    asset.contract.request.auth = { kind: "none" }; asset.contract.request.path = "/{{who}}";
    const step = (id: string, value: string) => WorkflowSchema.parse({ id, name: id, status: "enabled", executionVersion: 2, inputs: { who: { required: true } },
      outputs: { selected: { kind: "literal", value }, ignored: { kind: "literal", value: "never-forward" } },
      nodes: [{ id: "copy", kind: "assign", assignments: { who: { kind: "ref", source: "inputs", path: ["who"] } } }, { id: "http", kind: "request", apiId: ids.contract, caseId: ids.case }], edges: [{ id: "edge", from: "copy", to: "http" }] });
    project.workflows = [step("setup", "setup-value"), step("vu", "main"), step("vu-end", "unused"), step("end", "unused")];
    const snapshot = createProjectSnapshot(project);
    const compiled = compileStressPlan(snapshot, StressPlanSchema.parse({ formatVersion: 1, target: { kind: "case", collectionId: ids.collection, apiId: ids.contract, caseId: ids.case },
      environmentId: ids.environment, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 2 },
      lifecycle: { setup: { workflowId: "setup", inputs: { who: "run-setup" }, outputs: { selected: "who" } }, vuSetup: { workflowId: "vu", inputs: { who: "vu-setup" }, outputs: { selected: "who" } },
        vuTeardown: { workflowId: "vu-end", inputs: { who: "vu-teardown" } }, teardown: { workflowId: "end", inputs: { who: "run-teardown" } } } }));
    const preparedTestData = await prepareTestData(snapshot, compiled.targets.flatMap((target) => [...target.dataSelections]), { workspaceRoot: process.cwd() });
    const prepared = bindPreparedStressExecution(compiled, { snapshot, preparedTestData, credentialBindings: { versions: {}, resolve() { throw new Error("unused"); } } });
    const registry = createDefaultRegistry();
    registry.registerProtocol({ name: "http", canHandle: () => true, execute: async () => { throw new Error("global registry client must never execute"); } });
    const closed: string[] = [];
    try {
      for (const cancel of [false, true]) {
        const signal = new AbortController(); const runId = cancel ? "cancelled" : "natural";
        const evidence = createExecutionEvidenceCollector({ projectId: ids.project, definitionRevision: snapshot.definitionRevision }, [], { maxSamples: 20 });
        const metrics = createStressAccumulator(compiled.metricPlan, runId);
        const host = createPreparedStressHost(prepared, { registry, evidence, createManagedClient(owner) {
          const client = createHttpClient();
          return { ...client, async execute(request, options) {
            request.headers["X-Owner"] = owner;
            const response = await client.execute(request, options);
            if (cancel && new URL(request.url).pathname === "/main") signal.abort(new Error("stop"));
            return response;
          }, async close() { closed.push(`${runId}:${owner}`); await client.close(); } };
        } });
        const result = await runStressPlan(prepared, { ...host, runId, clock, metrics, evidence, signal: signal.signal,
          gate: createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} }) });
        if (!cancel) {
          expect(result.requests).toMatchObject({ started: 2, completed: 2, eligibleCompleted: 2 });
          expect(result.lifecycle.map((step) => step.state)).toEqual(["passed", "passed", "passed", "passed"]);
          expect(result.phases.filter((phase) => ["setup", "vu-setup", "vu-teardown", "teardown"].includes(phase.phase)).map((phase) => phase.httpExchanges.started)).toEqual([1, 1, 1, 1]);
          expect(seen).toEqual([
            { owner: "run", path: "run-setup", cookie: "" }, { owner: "1", path: "vu-setup", cookie: "" },
            { owner: "1", path: "main", cookie: "last=vu-setup" }, { owner: "1", path: "main", cookie: "last=main" },
            { owner: "1", path: "vu-teardown", cookie: "last=main" }, { owner: "run", path: "run-teardown", cookie: "last=run-setup" },
          ]);
        } else {
          expect(seen.slice(6).map((request) => request.path)).toEqual(["run-setup", "vu-setup", "main"]);
          expect(result.lifecycle.find((step) => step.role === "vuTeardown")?.state).toBe("skipped");
          expect(result.verdict.passed).toBe(false);
        }
        await host.closeRun?.();
      }
      expect(closed).toEqual(["natural:1", "natural:run", "cancelled:1", "cancelled:run"]);
    } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
  });

  it("keeps each mixed node's prepared rows and reports monotonic node duration without recapture", async () => {
    const project = createContractExecutionProject("http://localhost:18080");
    const asset = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
    asset.contract.request.auth = { kind: "none" };
    const second = structuredClone(asset); second.contract.id = "10000000-0000-4000-8000-000000000022";
    const dataA = "10000000-0000-4000-8000-000000000080", dataB = "10000000-0000-4000-8000-000000000081";
    project.datasets = [ { formatVersion: 1, id: dataA, name: "two", columns: ["row"], rows: [{ row: "a" }, { row: "b" }] },
      { formatVersion: 1, id: dataB, name: "three", columns: ["row"], rows: [{ row: "x" }, { row: "y" }, { row: "z" }] } ];
    asset.cases[0]!.dataDriver = { kind: "dataset", datasetId: dataA }; second.cases[0]!.dataDriver = { kind: "dataset", datasetId: dataB };
    project.collections[0]!.apis.push(second);
    project.workflows = [WorkflowSchema.parse({ id: "mixed", name: "mixed", executionVersion: 2,
      nodes: [{ id: "two", kind: "request", apiId: asset.contract.id, caseId: ids.case }, { id: "three", kind: "request", apiId: second.contract.id, caseId: ids.case }], edges: [{ id: "edge", from: "two", to: "three" }] })];
    const snapshot = createProjectSnapshot(project);
    const { compileWorkflowPlan } = await import("../../src/workflow/plan.js");
    const compiled = compileWorkflowPlan(snapshot, "mixed", { environmentId: ids.environment, allowDraft: true });
    const data = await prepareTestData(snapshot, testDataSelectionsForRequests(snapshot, workflowPlanRequests(snapshot, compiled)), { workspaceRoot: process.cwd() });
    const target = prepareWorkflowExecution({ snapshot, preparedTestData: data, credentialBindings: { versions: {}, resolve: () => "unused" } }, "mixed", { environmentId: ids.environment, compiledPlan: compiled });
    let monotonic = 0; const rows: Array<[string, number]> = []; const nodes: Array<[string, number]> = [];
    const registry = createDefaultRegistry();
    registry.registerProtocol({ name: "http", canHandle: () => true, async execute() { monotonic += 7; return { status: 200, headers: {}, bodyText: "", timeMs: 2 }; } });
    const result = await new WorkflowRunner({ registry }).runPrepared(target, { monotonicNow: () => monotonic,
      observeCaseExecution: (_execution, identity) => { rows.push([identity.nodeId, identity.rowIndex]); }, observeNodeExecution: (value) => { nodes.push([value.nodeId, value.durationMs]); } });
    expect(result.verdict).toBe("passed");
    expect(rows).toEqual([["two", 0], ["two", 1], ["three", 0], ["three", 1], ["three", 2]]);
    expect(nodes).toEqual([["two", 14], ["three", 21]]); expect(target.run.preparedTestData).toBe(data);
  });
});
