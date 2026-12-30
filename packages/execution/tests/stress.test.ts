import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { createProjectSnapshot, StressPlanSchema, prepareTestData, testDataSelectionsForRequests, WorkflowSchema } from "@apitern/core";
import { createContractExecutionProject, contractExecutionIds as ids } from "../../core/tests/helpers/contractExecutionFixtures.js";
import { assertStressExecutionDeadline, prepareExecution, invokeExecution, createExecutionRegistry } from "../src/host/index.js";

let server: Server; let baseUrl = "";
const seen: { row: string; cookie?: string; vuId?: string }[] = [];
const unionPorts = new Map<number, string>();
let finishHeldVu: (() => void) | undefined; let fastVuRequests = 0;
beforeAll(async () => {
  server = createServer((request, response) => {
    const path = new URL(request.url!, baseUrl).pathname; const row = path.split("/").at(-1)!;
    const vuId = request.headers["x-test-vu"] as string | undefined;
    seen.push({ row, cookie: request.headers.cookie, ...(vuId ? { vuId } : {}) });
    if (path.startsWith("/guard/")) {
      response.writeHead(307, { location: baseUrl.replace("127.0.0.1", "localhost") + "/not-authorized" });
      response.end();
      return;
    }
    if (path.startsWith("/isolation/")) {
      response.setHeader("content-type", "text/plain"); response.setHeader("set-cookie", `session=cookie-private-${vuId}-${row}; Path=/`);
      const end = () => response.end(`other cookie-private-${vuId === "1" ? "2" : "1"}-a`);
      if (path.startsWith("/isolation/asymmetric/")) {
        if (vuId === "2" && fastVuRequests < 3) { finishHeldVu = end; return; }
        if (vuId === "1" && ++fastVuRequests === 3) { finishHeldVu?.(); finishHeldVu = undefined; }
      }
      end(); return;
    }
    if (path === "/fail-vu-setup") {
      response.statusCode = 503; response.setHeader("content-type", "text/plain"); response.end("VU setup unavailable"); return;
    }
    if (path.startsWith("/union/")) {
      if (!unionPorts.has(request.socket.remotePort!)) unionPorts.set(request.socket.remotePort!, unionPorts.size === 0 ? "worker-private-one" : "worker-private-two");
      response.statusCode = 500; response.setHeader("content-type", "text/plain"); response.setHeader("set-cookie", `session=${unionPorts.get(request.socket.remotePort!)}; Path=/`);
      response.end("worker-private-one worker-private-two"); return;
    }
    response.setHeader("content-type", "text/plain"); response.setHeader("set-cookie", `session=cookie-private-${row}; Path=/`);
    const end = () => response.end(`other cookie-private-${row === "a" ? "b" : "a"}`);
    if (path.startsWith("/slow/") || path.startsWith("/paced/")) setTimeout(end, 150); else end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

function fixture(workerCount = 1, workflow = false, slow = false, isolation?: "natural" | "asymmetric") {
  const project = createContractExecutionProject(baseUrl); const collection = project.collections[0]!; const folder = collection.folders[0]!.folders[0]!; const api = folder.apis[0]!;
  folder.preOperations = []; folder.postOperations = []; api.cases[0]!.preOperations = [];
  api.contract.request.baseUrl = baseUrl; api.contract.request.path = slow ? "/slow/{{row}}" : isolation ? `/isolation/${isolation}/{{row}}` : "/data/{{row}}";
  api.cases[0]!.dataDriver = { kind: "dataset", datasetId: "10000000-0000-4000-8000-000000000080" };
  project.datasets = [{ formatVersion: 1, id: "10000000-0000-4000-8000-000000000080", name: "rows", columns: ["row"], rows: [{ row: "a" }, { row: "b" }] }];
  const target = workflow ? { kind: "workflow" as const, workflowId: ids.workflow } : { kind: "case" as const, collectionId: collection.id, apiId: api.contract.id, caseId: ids.case };
  const plan = StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: "constant-vus", vus: 2 }, maxVus: 2, maxRequestConcurrency: 2,
    termination: { maxIterations: 4 }, ...(workflow ? { lifecycle: { setup: { workflowId: ids.workflow }, teardown: { workflowId: ids.workflow } } } : {}) });
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script", stressRun: { workerCount, confirmedTargetOrigins: [] }, ...(slow ? { requestSettings: { totalTimeoutMs: 15 } } : {}) });
  return { project, plan, prepared };
}
it("reserves delayed timed windows even alongside count-only scenarios", () => {
  const { project, plan } = fixture();
  const shared = { load: { kind: "constant-vus" as const, vus: 1 }, maxVus: 1 };
  plan.termination = {};
  plan.gracefulStopMs = 30000;
  plan.scenarios = [
    { name: "lookup", weight: 1, target: plan.target, schedule: { ...shared, delayMs: 0, termination: { maxIterations: 1 } } },
    { name: "checkout", weight: 1, target: { kind: "workflow", workflowId: ids.workflow },
      schedule: { ...shared, delayMs: 300000, termination: { durationMs: 60000 } } },
  ];
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script",
    stressRun: { workerCount: 1, confirmedTargetOrigins: [] } });
  expect(() => assertStressExecutionDeadline(prepared, 90000)).toThrow(/remaining execution deadline/);
  expect(() => assertStressExecutionDeadline(prepared, 390000)).not.toThrow();
});
const credentialBindings = { versions: { [ids.credential]: "1" }, resolve: () => "credential-private" };
it.each([1, 2])("RA-01 stops on the first rejected redirect without repeating the initial request (%i workers)", async workerCount => {
  const { project, plan } = fixture(workerCount);
  const api = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
  api.contract.request.path = "/guard/{{row}}";
  api.cases[0]!.requestSettingsOverride = { followRedirects: true, maxRedirects: 2 };
  // One active VU, including in multi-process mode, so any second receipt is a replay.
  plan.load = { kind: "constant-vus", vus: 1 };
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script",
    stressRun: { workerCount, confirmedTargetOrigins: [] } });
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
  const before = seen.length;
  const output = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { stress: { workers: {
    count: workerCount, timeoutMs: 15000,
    configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions, requestSettings: prepared.requestSettings, profile: prepared.profile },
    argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId],
  } } });
  expect.soft(seen.slice(before).map(item => item.row)).toEqual(["a"]);
  expect(output).toMatchObject({ kind: "stress", result: {
    incomplete: true, completeness: { execution: { complete: false, reasons: expect.arrayContaining(["execution-failed"]) } },
    verdict: { passed: false }, load: { stopReason: "execution-failed" },
    safety: { targetOrigins: expect.arrayContaining([expect.objectContaining({ confirmation: "rejected" })]) },
  } });
}, 30000);

it("keeps trial scripts, including VU container setup and cleanup, in the returned report", async () => {
  const { project, plan } = fixture();
  const folder = project.collections[0]!.folders[0]!.folders[0]!;
  folder.preOperations = [{ id: "start", type: "script", content: 'console.debug("opened")' }];
  folder.postOperations = [{ id: "end", type: "script", content: 'console.log("closed")' }];
  folder.apis[0]!.cases[0]!.preOperations = [{ id: "log", type: "script",
    content: 'for (let i = 0; i < 25; i++) console.log("step-" + i); console.warn("credential-private")' }];
  plan.maxVus = 1;
  plan.load = { kind: "constant-vus", vus: 1 };
  plan.termination = { maxIterations: 1 };
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "trusted-core-script",
    stressRun: { workerCount: 1, confirmedTargetOrigins: [], trial: true } });
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
  const before = seen.length;
  const output = await invokeExecution(prepared, { credentialBindings, preparedTestData: data });
  expect(output).toMatchObject({ kind: "stress", result: { load: { trial: true }, requests: { completed: 1 }, consoleSamples: { omitted: 0, samples: [
    { phase: "vu-setup", entries: expect.arrayContaining([expect.objectContaining({ message: "opened", level: "debug" })]) },
    { phase: "measurement", iterationId: "1", entries: expect.arrayContaining([expect.objectContaining({ message: "step-24" })]) },
    { phase: "vu-teardown", entries: expect.arrayContaining([expect.objectContaining({ message: "closed" })]) },
  ] } } });
  expect(seen.slice(before)).toHaveLength(1);
  expect(JSON.stringify(output)).not.toContain("credential-private");
});

it("routes mixed scenarios across two real workers and reconciles workflow rows separately", async () => {
  const before = seen.length;
  const { project, plan } = fixture(2);
  project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.cases[0]!.preOperations = [{
    id: "worker-log", type: "script", content: 'console.info("worker log cookie-private-a cookie-private-b credential-private")',
  }];
  plan.scenarios = [{ name: "lookup credential-private", weight: 3, target: plan.target },
    { name: "checkout", weight: 1, target: { kind: "workflow", workflowId: ids.workflow } }];
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "trusted-core-script",
    stressRun: { workerCount: 2, confirmedTargetOrigins: [] } });
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
  const output = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { stress: { workers: {
    count: 2, timeoutMs: 15000,
    configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions, requestSettings: prepared.requestSettings, profile: prepared.profile },
    argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId],
  } } });
  expect(output).toMatchObject({ kind: "stress", result: { iterations: { completed: 4 }, requests: { completed: 5 },
    distributed: { workers: 2, dataComplete: true }, verdict: { passed: true },
    planProjectionDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    scenarios: [{ name: "lookup [REDACTED]", passed: 3 }, { name: "checkout", passed: 1 }] } });
  expect(seen.slice(before)).toHaveLength(5);
  if (output.kind !== "stress") throw new Error("Missing stress report");
  const samples = output.result.consoleSamples?.samples;
  expect(samples).toHaveLength(5);
  expect(samples?.filter(sample => sample.scenario === 0)).toHaveLength(3);
  expect(samples?.filter(sample => sample.scenario === 1)).toHaveLength(2);
  expect(new Set(samples?.map(sample => sample.vuId))).toEqual(new Set(["1", "2"]));
  expect(samples?.every(sample => sample.entries.some(entry => entry.message.includes("worker log")))).toBe(true);
  expect(JSON.stringify(output)).not.toMatch(/credential-private|cookie-private-/);
}, 20000);
async function callWorkers(workerCount: number, workflow = false, slow = false, asymmetric = false, signal?: AbortSignal) {
  const traceVu = !workflow && !slow;
  const { project, plan, prepared } = fixture(workerCount, workflow, slow, traceVu ? asymmetric ? "asymmetric" : "natural" : undefined);
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
  const value = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { signal, registryFactory(options) {
    const registry = createExecutionRegistry(options);
    // Observe the real host VU identity while retaining its managed HTTP transport.
    if (traceVu) registry.getSdkProtocol = () => ({ name: "test-vu-observer", sdkProtocol: true, canHandle: request => request.protocol === "http",
      execute(request, options) { return options.runtime!.pluginTransport!.execute({ ...request, headers: { ...request.headers, "x-test-vu": options.runtime!.pluginVuId! } }, options); } });
    return registry;
  }, stress: workerCount > 1 ? { workers: { count: workerCount, timeoutMs: 15000,
    configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions, requestSettings: prepared.requestSettings, traceVu },
    argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId] } } : {} });
  return value;
}

function expectIsolatedVuRequests(requests: typeof seen) {
  expect(requests).toHaveLength(4);
  expect([...new Set(requests.map(request => request.vuId))].sort()).toEqual(["1", "2"]);
  // Each VU owns its cursor/Cookie state; the shared iteration budget need not
  // divide evenly. A valid 3:1 allocation is a,b,a for one VU and a for the other.
  for (const vuId of ["1", "2"]) {
    const actual = requests.filter(request => request.vuId === vuId).map(({ row, cookie }) => ({ row, cookie }));
    expect(actual).toEqual([
      { row: "a", cookie: undefined },
      { row: "b", cookie: `session=cookie-private-${vuId}-a` },
      { row: "a", cookie: `session=cookie-private-${vuId}-b` },
    ].slice(0, actual.length));
  }
}

// The child host has a 15 s deadline. Include process startup and collection in
// the harness budget, without changing the request deadline under test (15 ms).
const workerTestBudgetMs = 20_000;
it.each([1, 2])("runs real case/data/Cookie isolation with %i workers and reprojects the private marker union", async workerCount => {
  const before = seen.length; const value = await callWorkers(workerCount);
  expect(value).toMatchObject({ kind: "stress", result: { formatVersion: 2, iterations: { completed: 4 }, requests: { started: 4, completed: 4 }, verdict: { passed: true } } });
  const requests = seen.slice(before);
  expectIsolatedVuRequests(requests);
  expect(JSON.stringify(value)).not.toMatch(/credential-private|cookie-private-/);
}, workerTestBudgetMs);

it.each([1, 2])("keeps case/data/Cookie isolation with asymmetric VU completion in %i workers", async workerCount => {
  const before = seen.length; fastVuRequests = 0;
  const controller = new AbortController(); let running: ReturnType<typeof callWorkers> | undefined;
  const cleanup = async () => {
    controller.abort(); finishHeldVu?.(); finishHeldVu = undefined;
    await running?.catch(() => {}); fastVuRequests = 0;
  };
  // Vitest timeout does not enter an unresolved test body's finally immediately.
  onTestFinished(cleanup);
  try {
    const value = await (running = callWorkers(workerCount, false, false, true, controller.signal));
    expect(value).toMatchObject({ kind: "stress", result: { formatVersion: 2, iterations: { completed: 4 }, requests: { started: 4, completed: 4 }, verdict: { passed: true } } });
    const requests = seen.slice(before);
    expect(requests.filter(request => request.vuId === "1")).toHaveLength(3);
    expect(requests.filter(request => request.vuId === "2")).toHaveLength(1);
    expectIsolatedVuRequests(requests);
    expect(JSON.stringify(value)).not.toMatch(/credential-private|cookie-private-/);
  } finally { await cleanup(); }
}, workerTestBudgetMs);

it.each([1, 2])("applies the fixed request override to real workflow/lifecycle leaves with %i workers", async workerCount => {
  const before = seen.length; const value = await callWorkers(workerCount, true, true);
  expect(value).toMatchObject({ kind: "stress", result: { iterations: { started: 0 }, lifecycle: expect.arrayContaining([{ role: "setup", state: "failed", failureKind: "transport", durationMs: expect.any(Number), vuId: null }]), verdict: { passed: false } } });
  expect(seen.length - before).toBe(4); // Two dataset rows in setup, two in the always-run teardown.
}, workerTestBudgetMs);
it.each([1, 2])("applies the fixed request override inside %i real case workers", async workerCount => {
  const value = await callWorkers(workerCount, false, true);
  expect(value).toMatchObject({ kind: "stress", result: { requests: { started: 4 }, failures: { transport: 4 }, iterations: { failed: 4 }, verdict: { passed: false } } });
}, workerTestBudgetMs);

it("returns a safe not-started stress failure when fixed credentials are unavailable", async () => {
  const { prepared } = fixture(); const before = seen.length;
  const value = await invokeExecution(prepared, { credentialBindings: { versions: {}, resolve() { throw new Error("unavailable credential-private"); } } });
  expect(value).toMatchObject({ kind: "stress-failure", started: false, requests: { started: 0, completed: 0 } });
  expect(JSON.stringify(value)).not.toContain("credential-private"); expect(seen.length).toBe(before);
});
it("rejects missing fixed file data without consulting local paths or starting requests", async () => {
  const { project, plan } = fixture();
  project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.cases[0]!.dataDriver = { sourcePath: "never-read-development-machine.csv", format: "csv" };
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script" });
  const before = seen.length; const value = await invokeExecution(prepared, { credentialBindings });
  expect(value).toMatchObject({ kind: "stress-failure", started: false, requests: { started: 0, completed: 0 } });
  expect(seen.length).toBe(before);
});

it("retains actual multi-worker request facts when final publication fails", async () => {
  const { project, plan, prepared } = fixture(2);
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections), { workspaceRoot: process.cwd() });
  const value = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { stress: { onProgress(event) { if (event.state === "finished") throw new Error("publication credential-private"); }, workers: {
    count: 2, timeoutMs: 15000, configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions },
    argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId],
  } } });
  expect(value).toMatchObject({ kind: "stress-failure", started: true, requests: { started: 4, completed: 4 } });
  expect(JSON.stringify(value)).not.toContain("credential-private"); expect(value).not.toHaveProperty("result.reportingUnits");
}, 20000);
it("marks a failed lifecycle as started when it sent requests before publication failed", async () => {
  const { prepared } = fixture(1, true, true); const before = seen.length;
  const value = await invokeExecution(prepared, { credentialBindings }, { stress: { onProgress(event) { if (event.state === "finished") throw new Error("publication credential-private"); } } });
  expect(value).toMatchObject({ kind: "stress-failure", started: true });
  expect(seen.length - before).toBe(4); expect(JSON.stringify(value)).not.toContain("credential-private");
});
it("retains started facts from a real remote VU setup before measurement begins", async () => {
  const { project, plan } = fixture(2); const before = seen.length;
  const api = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
  api.contract.request.path = "/fail-vu-setup"; delete api.cases[0]!.dataDriver;
  plan.lifecycle = { vuSetup: { workflowId: ids.workflow } };
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script", stressRun: { workerCount: 2, confirmedTargetOrigins: [] } });
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections), { workspaceRoot: process.cwd() });
  const states: string[] = [];
  const value = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { stress: {
    onProgress(event) { states.push(event.state); if (event.state === "finished") throw new Error("publication credential-private"); }, workers: {
      count: 2, timeoutMs: 15000, configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions },
      argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId],
    },
  } });
  expect(seen.slice(before)).toEqual([{ row: "fail-vu-setup", cookie: undefined }]);
  expect(states).toContain("preparing"); expect(states).toContain("finished"); expect(states).not.toContain("running");
  expect(value).toMatchObject({ kind: "stress-failure", started: true, requests: { started: 0, completed: 0 }, error: "publication [REDACTED]" });
  expect(JSON.stringify(value)).not.toContain("credential-private");
}, 20000);
it("reprojects each worker's failure body with markers learned only by the other process", async () => {
  unionPorts.clear(); const { project, plan } = fixture(2); plan.termination.maxIterations = 2;
  project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.contract.request.path = "/union/{{row}}";
  project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.contract.metadata.name = "Check worker-private-two";
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script", stressRun: { workerCount: 2, confirmedTargetOrigins: [] } });
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections), { workspaceRoot: process.cwd() });
  const value = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { stress: { workers: { count: 2, timeoutMs: 15000,
    configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions },
    argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId] } } });
  expect([...unionPorts.values()].sort()).toEqual(["worker-private-one", "worker-private-two"]);
  if (value.kind !== "stress") throw new Error("Expected a v2 stress report");
  expect(value.result.failureEvidence).toHaveLength(2);
  expect(value.result.endpoints).toMatchObject([{ label: "Check [REDACTED]", requests: { eligibleCompleted: 2, failed: 2 },
    errors: [{ kind: "http", status: 500, count: 2, sample: { iteration: expect.any(Number) } }] }]);
  expect(value.result.failureEvidence!.map(sample => sample.response?.body.text)).toEqual(["[REDACTED] [REDACTED]", "[REDACTED] [REDACTED]"]);
  expect(JSON.stringify(value)).not.toMatch(/worker-private-one|worker-private-two|credential-private/);
}, 20000);

it("refuses a multi-worker plan without its pinned child host before any request", async () => {
  const { prepared } = fixture(2); const before = seen.length;
  const value = await invokeExecution(prepared, { credentialBindings });
  expect(value).toMatchObject({ kind: "stress-failure", started: false, requests: { started: 0, completed: 0 } });
  expect(seen.length).toBe(before);
});

it.each([1, 2])("publishes nonzero cumulative request progress during a real %i worker run without doubling final counts", async workerCount => {
  const { project, plan } = fixture(workerCount);
  project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.contract.request.path = "/paced/{{row}}";
  plan.termination.maxIterations = 12;
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script", stressRun: { workerCount, confirmedTargetOrigins: [] } });
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections), { workspaceRoot: process.cwd() });
  const progress: { state: string; requests?: { completed: number } }[] = [];
  const value = await invokeExecution(prepared, { credentialBindings, preparedTestData: data }, { stress: { onProgress: event => { progress.push(event); }, ...(workerCount === 2 ? { workers: {
    count: 2, timeoutMs: 15000, configuration: { project, plan, data, token: "credential-private", credentialVersions: credentialBindings.versions },
    argsFor: (identity: { runId: string; workerId: string }) => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId],
  } } : {}) } });
  expect(value).toMatchObject({ kind: "stress", result: { requests: { started: 12, completed: 12 }, iterations: { completed: 12 } } });
  expect(progress.some(event => event.state === "running" && (event.requests?.completed ?? 0) > 0 && event.requests!.completed < 12)).toBe(true);
}, 20000);

it("binds trial intent to one measured iteration and preserves it in the actual host report", async () => {
  const { project, plan } = fixture();
  const prepare = (candidate: typeof plan, workerCount = 1) => prepareExecution({
    snapshot: createProjectSnapshot(project), target: { kind: "stress", plan: candidate }, profile: "no-script",
    stressRun: { trial: true, workerCount, confirmedTargetOrigins: [baseUrl] },
  });
  const single = StressPlanSchema.parse({ ...plan, load: { kind: "constant-vus", vus: 1 }, maxVus: 1, termination: { maxIterations: 1 } });
  for (const invalid of [plan, { ...single, warmupMs: 1 }, { ...single, termination: { maxIterations: 1, durationMs: 1000 } },
      { ...single, thresholds: { maxP95Ms: 10 } }, { ...single, thinkTimeMs: 1 }]) {
    expect(() => prepare(invalid)).toThrow(/trial/i);
  }
  expect(() => prepare({ ...single, gracefulStopMs: 0 })).toThrow(/trial/i);
  expect(() => prepare(single, 2)).toThrow(/trial/i);
  const prepared = prepare(single);
  const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
  const output = await invokeExecution(prepared, { credentialBindings, preparedTestData: data });
  expect(output).toMatchObject({ kind: "stress", result: { load: { trial: true }, iterations: { completed: 1 } } });
});

it("only admits exactly one equal-weight trial iteration per selected scenario", async () => {
  const { validStressTrial } = await import("../src/contract/stress.js");
  const { plan } = fixture();
  const pair = StressPlanSchema.parse({ ...plan, load: { kind: "constant-vus", vus: 1 }, maxVus: 1,
    scenarios: [{ name: "first", weight: 1, target: plan.target }, { name: "second", weight: 1, target: { kind: "workflow", workflowId: "other-flow" } }],
    termination: { maxIterations: 2 } });
  expect(validStressTrial(pair, 1)).toBe(true);
  expect(validStressTrial(pair, 2)).toBe(false);
  expect(validStressTrial({ ...pair, termination: { maxIterations: 3 } }, 1)).toBe(false);
  pair.scenarios![1]!.weight = 2;
  expect(validStressTrial(pair, 1)).toBe(false);
});
