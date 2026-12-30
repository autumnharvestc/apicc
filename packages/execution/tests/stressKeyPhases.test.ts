import { expect, it } from "vitest";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createProjectSnapshot, StressPlanSchema, prepareTestData, testDataSelectionsForRequests, renderStressHtml, StressReportV2Schema } from "@apitern/core";
import { createContractExecutionProject, contractExecutionIds as ids } from "../../core/tests/helpers/contractExecutionFixtures.js";
import { assertStressExecutionDeadline, prepareExecution, invokeExecution } from "../src/host/index.js";

function fixture(url: string) {
  const project = createContractExecutionProject(url);
  const collection = project.collections[0]!, folder = collection.folders[0]!.folders[0]!;
  folder.preOperations = []; folder.postOperations = [];
  const api = folder.apis[0]!;
  api.contract.request.auth = { kind: "none" };
  api.contract.request.path = "/publish";
  if (api.contract.request.protocol !== "http") throw new Error("Expected HTTP");
  api.contract.request.body = { kind: "json", content: "{}" };
  api.cases[0]!.preOperations = [];
  const scenarios = ["publish","borrow","consume"].map((action, i) => {
    const asset = i ? structuredClone(api) : api;
    if (i) {
      asset.contract.id = "10000000-0000-4000-8000-00000000002" + i;
      asset.contract.request.path = "/" + action + "/{{orderId}}";
      if (asset.contract.request.protocol !== "http") throw new Error("Expected HTTP");
      asset.contract.request.method = i === 1 ? "PUT" : "DELETE";
      folder.apis.push(asset);
    }
    return { name: action, target: { kind: "case", collectionId: collection.id, apiId: asset.contract.id, caseId: ids.case },
      weight: 1, keyFlow: { action, phase: i + 1, variable: "orderId" },
      schedule: { load: { kind: "constant-vus", vus: 3 }, maxVus: 3, delayMs: 0, termination: { maxIterations: [2,9,5][i]!, durationMs: 15000 } } };
  });
  api.cases[0]!.extractors = [{ id: "order", name: "orderId", method: "value", selector: { target: "bodyJson", path: "$.id" }, required: true }];
  const plan = StressPlanSchema.parse({ formatVersion: 1, target: scenarios[0]!.target, environmentId: ids.environment,
    load: { kind: "constant-vus", vus: 9 }, maxVus: 9, maxRequestConcurrency: 2, gracefulStopMs: 5000, termination: {}, scenarios });
  return { plan, project };
}

it("reserves each phase plus its own drain deadline, including partially bounded phases", () => {
  const { plan, project } = fixture("http://127.0.0.1:18080");
  const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: "no-script",
    stressRun: { workerCount: 1, confirmedTargetOrigins: [] } });
  expect(() => assertStressExecutionDeadline(prepared, 59999)).toThrow(/remaining execution deadline/);
  expect(() => assertStressExecutionDeadline(prepared, 60000)).not.toThrow();
});

it.each([[1, ""], [2, ""], [1, "publish"], [2, "borrow"], [1, "consume"], [1, "cancel"]] as const)(
  "runs exclusive phases over HTTP with %i process(es) and failure at %s", async (workerCount, failure) => {
  const controller = new AbortController();
  const active = new Set<string>(), removed = new Set<string>(), violations: string[] = [];
  let created = 0, ready = 0, updated = 0, peak = 0;
  const server = createServer((request, response) => {
    const [, action, key] = new URL(request.url!, "http://localhost").pathname.split("/");
    const id = action === "publish" ? "order-private-" + (++created) : key!;
    if (action !== "publish" && (ready !== 2 || !/^order-private-[12]$/.test(id))) violations.push("early or unbound");
    if (active.has(id) || removed.has(id)) violations.push("overlap");
    if (action === "consume" && updated !== 9) violations.push("early removal");
    if (action === "borrow" && request.method !== "PUT" || action === "consume" && request.method !== "DELETE") violations.push("method");
    if (action === "consume" && failure === "cancel") controller.abort("user");
    active.add(id);
    if (action === "borrow") peak = Math.max(peak, active.size);
    setTimeout(() => {
      if (action === "publish") ready++;
      if (action === "borrow") updated++;
      if (action === "consume") removed.add(id);
      active.delete(id);
      if (action === failure) response.statusCode = 503;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ id }));
    }, action === "publish" && created === 1 ? 90 : 30);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "http://127.0.0.1:" + (server.address() as {port:number}).port;
    const { plan, project } = fixture(url);
    if (!failure) project.collections[0]!.folders[0]!.folders[0]!.apis[1]!.cases[0]!.preOperations = [{
      id: "private-key", type: "script", content: 'console.log("borrowed", pm.variables.get("orderId"))',
    }];
    const prepared = prepareExecution({ snapshot: createProjectSnapshot(project), target: { kind: "stress", plan }, profile: failure ? "no-script" : "trusted-core-script",
      stressRun: { workerCount, confirmedTargetOrigins: [url] } });
    const data = await prepareTestData(prepared.snapshot, testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
    const output = await invokeExecution(prepared, { preparedTestData: data, credentialBindings: { versions: {}, resolve() { throw new Error("Unexpected credential lookup"); } } }, workerCount === 1 ? { signal: controller.signal } : { stress: { workers: {
      count: workerCount, timeoutMs: 15000, configuration: { project, plan, data, credentialVersions: {}, requestSettings: prepared.requestSettings, profile: prepared.profile },
      argsFor: identity => [fileURLToPath(new URL("./fixtures/stress-worker.mjs", import.meta.url)), identity.runId, identity.workerId],
    } } });
    expect(violations).toEqual([]);
    if (failure) {
      const report = StressReportV2Schema.parse(output.result);
      expect(report.verdict.passed).toBe(false);
      if (failure === "cancel") {
        expect(report.load.stopReason).toBe("user");
        expect(report.load.keyPool?.quarantined).toBeGreaterThan(0);
        expect(report.load.keyPool!.quarantined + report.load.keyPool!.remaining).toBe(2);
        return;
      }
      expect(JSON.stringify(output)).not.toContain("order-private-");
      expect([created, updated, removed.size]).toEqual(failure === "publish" ? [2,0,0] : failure === "borrow" ? [2,2,0] : [2,9,2]);
      expect(report.load.keyPool).toMatchObject({ rejected: failure === "publish" ? 2 : 0, quarantined: failure === "publish" ? 0 : 2, consumed: 0, remaining: 0 });
      return;
    }
    expect([created, updated, removed.size, peak]).toEqual([2,9,2,2]);
    expect(output).toMatchObject({ kind: "stress", result: { verdict: { passed: true }, iterations: { completed: 13 },
      load: { keyPool: { published: 2, consumed: 2, quarantined: 0, remaining: 0 } },
      scenarios: [{ passed: 2 }, { passed: 9 }, { passed: 2, observation: { poolEmpty: true } }] } });
    const report = StressReportV2Schema.parse(output.result);
    const html = renderStressHtml(report);
    const logs = report.consoleSamples!;
    expect(logs.samples).toHaveLength(8);
    expect(logs.omitted).toBe(5);
    expect(logs.samples.flatMap(sample => sample.entries)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "response" }), expect.objectContaining({ code: "script-start" }),
    ]));
    expect(JSON.stringify(output) + html).not.toContain("borrowed");
    expect(html).toContain("仅保留系统事件");
    expect(html).toContain("Key 池");
    expect(html).toContain("未清理");
    expect(html).toContain("修改");
    expect(html).toContain("orderId");
    expect(JSON.stringify(output) + html).not.toContain("order-private-");
    report.load.keyPool!.remaining++;
    expect(StressReportV2Schema.safeParse(report).success).toBe(false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 30000);
