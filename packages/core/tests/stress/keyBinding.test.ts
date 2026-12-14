import { describe, expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { prepareSdkContribution } from "../../src/plugin/sdkAdapter.js";
import { createPluginRegistry } from "../../src/plugin/registry.js";
import { createDefaultRegistry } from "../../src/index.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { bindPreparedStressExecution, compileStressPlan, type StressClock, type StressVuHostContext } from "../../src/stress/execution.js";
import { StressPlanSchema, type StressKeyFlow } from "../../src/stress/plan.js";
import { createStressRequestGate } from "../../src/stress/requestGate.js";
import { createPreparedStressHost } from "../../src/stress/workflowSession.js";
import { prepareTestData } from "../../src/testing/data.js";
import { WorkflowSchema } from "../../src/workflow/model.js";
import { contractExecutionIds as ids, createContractExecutionProject } from "../helpers/contractExecutionFixtures.js";

const clock: StressClock = { now: () => performance.now(), wallNow: Date.now, sleep: async () => {} };
const source = { kind: "case", collectionId: ids.collection, apiId: ids.contract, caseId: ids.case };
const dest = { ...source, apiId: "10000000-0000-4000-8000-000000000022" };
const schedule = { load: { kind: "constant-vus", vus: 1 }, maxVus: 1, delayMs: 0, termination: { maxIterations: 5 } };
const publish = { action: "publish", variable: "newId" } as const;
const consume = { action: "consume", variable: "item" } as const;
function fixture(workflow = false) {
  const project = createContractExecutionProject("http://127.0.0.1:18080");
  const collection = project.collections[0]!, outer = collection.folders[0]!, inner = outer.folders[0]!;
  for (const container of [collection, outer, inner]) { container.preOperations = []; container.postOperations = []; }
  const asset = inner.apis[0]!;
  asset.contract.request.auth = { kind: "none" };
  asset.contract.request.path = "/create";
  asset.cases[0]!.preOperations = [];
  const remove = structuredClone(asset);
  remove.contract.id = dest.apiId;
  remove.contract.request.path = "/remove/{{ item }}";
  remove.cases[0]!.parameters = { item: "static" };
  collection.apis.push(remove);
  asset.cases[0]!.extractors = [{ id: "x", name: "newId", method: "value", selector: { target: "bodyJson", path: "$.id" },
    required: false, defaultValue: "fallback" }];
  project.workflows = [
    WorkflowSchema.parse({ id: "create", name: "Create", executionVersion: 2, status: "enabled",
      outputs: { newId: { kind: "ref", source: "vars", path: ["newId"] } },
      nodes: [{ id: "send", kind: "request", apiId: ids.contract, caseId: ids.case }] }),
    WorkflowSchema.parse({ id: "remove", name: "Remove", executionVersion: 2, status: "enabled",
      inputs: { item: { required: true } },
      nodes: [{ id: "assign", kind: "assign", assignments: { item: { kind: "ref", source: "inputs", path: ["item"] } } },
        { id: "send", kind: "request", apiId: dest.apiId, caseId: ids.case }], edges: [{ id: "e", from: "assign", to: "send" }] }),
  ];
  const target = workflow ? { kind: "workflow", workflowId: "create" } : source;
  const createFlow: StressKeyFlow = { ...publish, phase: 1 }, removeFlow: StressKeyFlow = { ...consume, phase: 2 };
  const scenarios = [{ name: "Create", target, weight: 1, schedule, keyFlow: createFlow },
    { name: "Remove", target: workflow ? { kind: "workflow", workflowId: "remove" } : dest, weight: 1, schedule, keyFlow: removeFlow }];
  const compile = () => {
    const snapshot = createProjectSnapshot(project);
    const compiled = compileStressPlan(snapshot, StressPlanSchema.parse({ formatVersion: 1, target, scenarios,
      environmentId: ids.environment, maxVus: 2, load: { kind: "constant-vus", vus: 2 }, termination: {} }));
    return { snapshot, compiled };
  };
  return { compile, scenarios, remove, project };
}

async function sessions(workflow: boolean, overwrite: boolean | "url" | "host" | "cleanup" | "sdk" | "sdk-body" | "url-body" | "auth" | "graphql" | "redirect" = false, action: "borrow" | "consume" = "consume") {
  const { compile, remove, scenarios, project } = fixture(workflow);
  scenarios[1]!.keyFlow.action = action;
  const request = remove.contract.request;
  if (request.protocol !== "http") throw new Error("HTTP expected");
  if (overwrite === "auth" || overwrite === "graphql") {
    request.path = "/remove";
    if (overwrite === "auth") {
      request.query[0]!.value = "{{item}}";
      request.auth = { kind: "apikey", name: "API_Key", placement: "query", value: { id: ids.credential, policy: "test-auto" } };
    } else {
      request.method = "POST";
      request.body = { kind: "graphql", query: "mutation Delete($id:Int!){delete(id:$id)}", variables: '{"id":{{item}}}' };
    }
  }
  if (overwrite === "sdk-body" || overwrite === "url-body") {
    request.path = "/remove";
    request.body = { kind: "json", content: '{"id":"{{item}}"}' };
  }
  if (overwrite === "url" || overwrite === "url-body") remove.cases[0]!.preOperations = [{ id: "url", type: "script", content: 'pm.request.url = "http://127.0.0.1:18080/remove/static";' }];
  if (overwrite === "host") {
    remove.contract.request.baseUrl = "{{indirect}}";
    remove.cases[0]!.parameters = { indirect: "https://{{item}}.example.invalid" };
  }
  if (overwrite === "cleanup") project.collections[0]!.postOperations = [{ id: "closed", type: "script",
    content: 'if (pm.variables.get("item") === "assigned") throw new Error("key escaped");' }];
  if (overwrite === true) remove.cases[0]!.preOperations = [{ id: "overwrite", type: "script", content: 'pm.variables.set("item", "other");' }];
  const { snapshot, compiled } = compile();
  const preparedTestData = await prepareTestData(snapshot, compiled.targets.flatMap(t => t.dataSelections), { workspaceRoot: process.cwd() });
  const prepared = bindPreparedStressExecution(compiled, { snapshot, preparedTestData, credentialBindings: { versions: {}, resolve() { return "fixture"; } } });
  const evidence = createExecutionEvidenceCollector(compiled, []);
  const paths: string[] = [];
  const responses = [{ id: 0 }, {}, { id: "private-key" }, { id: ["nested"] }, { id: "failed-private" }];
  const registry = overwrite ? createDefaultRegistry() : createPluginRegistry();
  if (overwrite === "sdk" || overwrite === "sdk-body") {
    const adapter = prepareSdkContribution({ kind: "protocol", id: "example.late/protocol.http", supports: ["http"],
      execute: (r, ctx) => ctx.transport.execute({ ...r, url: "http://127.0.0.1:18080/remove/static" }) });
    if (adapter.kind !== "protocol") throw new Error("Protocol expected");
    registry.installSdkResolver({ getProtocol: () => adapter.value, getAssert: () => undefined, listAsserts: () => [],
      getReporter: () => undefined, listImporters: () => [], getAuth: () => undefined });
  }
  const runtime = createPreparedStressHost(prepared, { registry, evidence,
    createManagedClient: () => ({ name: "http", canHandle: () => true, async close() {}, async execute(request) {
      const path = new URL(request.url).pathname; paths.push(path);
      const bodyText = JSON.stringify(path === "/create" ? responses.shift() : { path });
      return { status: overwrite === "redirect" ? 302 : bodyText.includes("failed-") ? 503 : 200, headers: {}, bodyText, timeMs: 1 };
    } }) });
  const signal = new AbortController().signal;
  const gate = createStressRequestGate({ clock, maxConcurrency: 1, authorizeRequest() {} });
  const vu = async (vuId: string) => {
    const host: StressVuHostContext = { runId: "run", vuId, signal, clock, gate, lifecycle: undefined,
      observation: () => ({ phase: "measurement", atMs: 1 }), observe() {}, reportLifecycle() { return {}; } };
    const session = await runtime.createVu(vuId, {}, host);
    const context = (iterationId: string) => ({ runId: "run", vuId, iterationId, phase: "measurement" as const, stageId: null, scheduledOffsetMs: 0, signal });
    return { session, context, close: () => session.close({ reason: "iteration-budget", signal, allowNetworkCleanup: false }) };
  };
  return { vu, paths, evidence };
}

describe("phased VU key binding", () => {
  it.each([false, true])("validates the configured source and destination before sending (workflow %s)", workflow => {
    const { scenarios, compile } = fixture(workflow);
    expect(compile).not.toThrow();
    scenarios[0]!.keyFlow.variable = "wrong";
    expect(compile).toThrow(/Create.*wrong/);
    scenarios[0]!.keyFlow.variable = "newId";
    scenarios[1]!.keyFlow.variable = "wrong";
    expect(compile).toThrow(/Remove.*wrong/);
  });

  it.each([true,false])("rejects multi-row workflow requests before a key can be used twice (create %s)", create => {
    const { project, remove, compile } = fixture(true);
    const api = create ? project.collections[0]!.folders[0]!.folders[0]!.apis[0]! : remove;
    const datasetId = "10000000-0000-4000-8000-000000000080";
    api.cases[0]!.dataDriver = { kind: "dataset", datasetId };
    project.datasets = [{ formatVersion: 1, id: datasetId, name: "rows", columns: ["row"], rows: [{ row: "a" }, { row: "b" }] }];
    expect(compile).toThrow(/Create|Remove/);
  });

  it("blocks retries and falsely bound credentials before any writes", () => {
    const { project, remove, compile } = fixture(true);
    const node = project.workflows[1]!.nodes[1]!;
    Object.assign(node, { policy: { retry: { maxAttempts: 2, retryOn: ["transport"], delayMs: 0 } } });
    expect(compile).toThrow(/Remove|retry-side-effects/);
    Object.assign(node, { policy: undefined });
    remove.contract.request.path = "/fixed";
    expect(compile).toThrow(/Remove.*item/);
  });

  it("ignores disabled or descriptive references and checks the effective request override", () => {
    const { remove, compile } = fixture();
    const request = structuredClone(remove.contract.request);
    request.path = "/fixed";
    request.query[0]!.enabled = false;
    request.query[0]!.value = "{{item}}";
    remove.cases[0]!.requestOverride = request;
    expect(compile).toThrow(/Remove.*item/);
    request.query[0]!.enabled = true;
    expect(compile).not.toThrow();
  });

  it("rejects key-dependent origins, which enter target authorization records", () => {
    const { remove, compile } = fixture();
    remove.contract.request.baseUrl = "https://{{item}}.example.com";
    expect(compile).toThrow(/Remove.*item/);
    remove.contract.request.baseUrl = "https://example.com/{{item}}";
    expect(compile).not.toThrow();
  });

  it("rejects a declared workflow input never read by a node", () => {
    const { project, compile } = fixture(true);
    const workflow = project.workflows[1]!;
    if (workflow.executionVersion !== 2 || workflow.nodes[0]?.kind !== "assign") throw new Error("Missing assign");
    workflow.nodes[0].assignments.item = { kind: "literal", value: "constant" };
    expect(compile).toThrow(/Remove.*item/);
  });

  it.each([false, true])("publishes only successful scalar results without leaking failed payloads (workflow %s)", async workflow => {
    const { vu, evidence } = await sessions(workflow);
    const { session, context, close } = await vu("1");
    const send = (id: string) => session.execute({ ...context(id), keyBinding: publish });
    try {
      expect(await send("1")).toMatchObject({ state: "passed", publishedKey: 0 });
      const second = await send("2");
      expect(second).not.toHaveProperty("publishedKey");
      expect(await send("3")).toMatchObject({ state: "passed", publishedKey: "private-key" });
      expect(await send("4")).not.toHaveProperty("publishedKey");
      const failed = await send("5");
      expect(failed.state).toBe("failed");
      expect(failed).not.toHaveProperty("publishedKey");
      const samples = evidence.projectSamples();
      expect(samples[0]?.response?.status).toBe(503);
      expect(JSON.stringify(samples)).not.toContain("failed-private");
    } finally { await close(); }
  });

  it.each([[false, "borrow"], [true, "borrow"], [false, "consume"], [true, "consume"]] as const)(
    "binds each key independently, refusing missing or cross-phase inputs (workflow %s, %s)", async (workflow, action) => {
    const { vu, paths, evidence } = await sessions(workflow, false, action);
    const { session, context, close } = await vu("2");
    try {
      await expect(session.execute(context("1"))).rejects.toThrow(/binding/i);
      await expect(session.execute({ ...context("2"), keyBinding: publish })).rejects.toThrow(/binding/i);
      const send = (id: string, value: string | number) => session.execute({ ...context(id), keyBinding: { ...consume, action, value } });
      expect((await send("3", 0)).state).toBe("passed");
      expect((await send("4", "next")).state).toBe("passed");
      expect((await send("5", "failed-private")).state).toBe("failed");
      expect(paths).toEqual(["/remove/0", "/remove/next", "/remove/failed-private"]);
      const samples = evidence.projectSamples();
      expect(samples[0]?.response?.status).toBe(503);
      expect(JSON.stringify(samples)).not.toContain("failed-private");
    } finally { await close(); }
  });

  it.each(["auth", "graphql", "redirect"] as const)("checks the final %s request and outcome", async mode => {
    const { vu, paths } = await sessions(false, mode);
    const { session, context, close } = await vu("2");
    try {
      const result = await session.execute({ ...context("1"), keyBinding: { ...consume, value: 123 } });
      expect(result.state).toBe(mode === "redirect" ? "failed" : "passed");
      expect(paths).toEqual(mode === "redirect" ? ["/remove/123"] : ["/remove"]);
    } finally { await close(); }
  });

  it.each(["url", "host", "sdk", "sdk-body", "url-body", "cleanup"] as const)("enforces the binding through %s", async mode => {
    const { vu, paths } = await sessions(false, mode);
    const { session, context, close } = await vu("2");
    try {
      const result = await session.execute({ ...context("1"), keyBinding: { ...consume, value: "assigned" } });
      expect(result.state).toBe(mode === "cleanup" ? "passed" : "failed");
      expect(paths).toEqual(mode === "cleanup" ? ["/remove/assigned"] : []);
    } finally { await close(); }
  });

  it("stops a case pre-script from replacing an assigned key", async () => {
    const { vu, paths } = await sessions(false, true);
    const { session, context, close } = await vu("2");
    try {
      const result = await session.execute({ ...context("1"), keyBinding: { ...consume, value: "assigned" } });
      expect(result.state).toBe("failed");
      expect(paths).toEqual([]);
    } finally { await close(); }
  });
});
