import { linkSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { createDefaultRegistry, StressPlanSchema, type ContractProject, type StressPlan } from "@apitern/core";
import { expect, it, vi } from "vitest";
import { perform } from "../src/automation/operations.js";
import { stressOperations } from "../src/automation/stress.js";
import { stressText } from "../src/automation/stressText.js";
import { executionFixture, localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";

const target = { kind: "case", collectionId: oid(4), apiId: oid(5), caseId: oid(6) } as const;
const plan = StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: "constant-vus", vus: 2 }, maxVus: 2,
  termination: { maxIterations: 4 }, maxRequestConcurrency: 2, maxRps: 50 });
const saved = (id: number, spec: StressPlan = plan) => ({ formatVersion: 1 as const, id: oid(id), name: "checkout", updatedAt: id, plan: spec });
const library = (project: ContractProject) => { project.stressPlans = [saved(8), saved(9)]; };
function operations(f: Pick<Awaited<ReturnType<typeof localCaseExecutionFixture>>, "source" | "input" | "privateRoot">, allowStress = false, remote = false) {
  const options = { source: f.source, privateRoot: f.privateRoot, signal: signal(), remote, allowRun: true, allowStress, registry: createDefaultRegistry() };
  return async (name: string, input: Record<string, unknown> = {}) => {
    const operation = stressOperations.find(candidate => candidate.name === name)!;
    expect(operation).toBeDefined();
    return await perform(operation, options, { projectId: f.input.projectId }, input) as any;
  };
}

it.each(["local", "online"] as const)("C01 %s discovers distinct plans by name, reference and immutable version", async mode => {
  const f = await executionFixture(mode, { configureProject: library });
  const call = operations(f);
  try {
    const page = await call("stress-plans-list", { name: "check", limit: 1 });
    expect(page).toMatchObject({ items: [{ name: "checkout", source: "library", available: true }], nextOffset: 1 });
    const next = await call("stress-plans-list", { offset: 1 });
    expect(next.items[0].planRef).not.toEqual(page.items[0].planRef);
    const { planRef, version } = page.items[0];
    const detail = await call("stress-plan-get", { planRef, version });
    expect(detail).toMatchObject({ planRef, version, load: plan.load, maxVus: 2, scenarios: [{ order: 1, weight: 1, target }] });
    expect(JSON.stringify(detail)).not.toContain("ONLINE_DEFAULT_BODY");
    await expect(call("stress-plan-get", { planRef, version: "older" })).rejects.toThrow("stress-plan-changed");
    await expect(call("stress-plan-get", { planRef: "unrelated" })).rejects.toThrow("stress-plan-not-found");
    expect(f.counts.submissions).toBe(0);
  } finally { await f.close(); }
});

it("C01 discovers only bounded project files, distinguishing an unusable plan and a missing plan", async () => {
  const f = await localCaseExecutionFixture({ configureProject: library });
  const call = operations(f);
  try {
    const dir = join(f.workspaceRoot, ".apicc", "stress-plans", oid(2), oid(3));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.json"), JSON.stringify(saved(8)));
    writeFileSync(join(dir, "b.json"), JSON.stringify(plan));
    writeFileSync(join(dir, "bad.json"), "INVALID_BODY");
    writeFileSync(join(dir, "wrong.json"), JSON.stringify({ ...plan, target: { ...target, caseId: oid(999) } }));
    writeFileSync(join(f.workspaceRoot, ".apicc", "unowned.json"), JSON.stringify(saved(31)));
    linkSync(join(f.workspaceRoot, ".apicc", "unowned.json"), join(dir, "linked.json"));
    const page = await call("stress-plans-list");
    expect(page.items.filter((item: any) => item.available)).toHaveLength(4);
    expect(new Set(page.items.map((item: any) => item.planRef)).size).toBe(7);
    const broken = page.items.find((item: any) => !item.available);
    await expect(call("stress-plan-get", { planRef: broken.planRef })).rejects.toThrow("stress-plan-unavailable");
    expect(JSON.stringify(page)).not.toMatch(/INVALID_BODY|unowned|workspaceRoot/);
    expect(f.requests).toHaveLength(0);
  } finally { await f.close(); }
});

it("C01 discovers desktop plans, preferring portable over prior root-bound directories without migrating", async () => {
  const f = await localCaseExecutionFixture();
  try {
    const call = operations(f);
    for (const [i, parts] of [[f.workspaceRoot, oid(1), oid(2), oid(3)], [oid(1), oid(2), oid(3)]].entries()) {
      const key = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
      const dir = join(f.workspaceRoot, ".apicc", "stress-plans", key);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, oid(i + 17) + ".json"), JSON.stringify(saved(i + 17)));
      const page = await call("stress-plans-list");
      expect(page.items).toMatchObject([{ name: "checkout", source: "desktop", updatedAt: i + 17, available: true }]);
    }
  } finally { await f.close(); }
});

type StressCall = ReturnType<typeof operations>;
async function authorize(call: StressCall, mode: "trial" | "formal", location: object = { kind: "local" }, workerCount = 1) {
  const { planRef, version } = (await call("stress-plans-list")).items[0];
  const preview = await call("stress-preview", { planRef, version, mode, location, workerCount });
  const approval = await call("stress-approve", { previewId: preview.previewId, confirmation: preview.confirmation });
  expect(preview.runId).toMatch(/^[0-9a-f-]{36}$/);
  expect(approval.runId).toBe(preview.runId);
  expect(approval).toMatchObject({ mode, planRef, version, location });
  return { preview, approval };
}

it("C02 ordinary execution permission, stale revisions and mismatched confirmations send nothing", async () => {
  const f = await localCaseExecutionFixture({ configureProject: library });
  const call = operations(f, true), read = operations(f);
  try {
    const { planRef, version } = (await read("stress-plans-list")).items[0];
    const spec = { planRef, version, mode: "formal", location: { kind: "local" } };
    const preview = await read("stress-preview", spec);
    const summary = stressText(preview);
    for (const value of ["正式", "迭代", "请求", "50", "300000", preview.previewId, f.baseUrl]) expect(summary).toContain(value);
    expect(preview).toMatchObject({ origins: [f.baseUrl], mode: "formal", maxIterations: 4, shards: [{ maxVus: 2, maxRps: 50, maxRequestConcurrency: 2 }] });
    await expect(read("stress-approve", { previewId: preview.previewId, confirmation: preview.confirmation })).rejects.toThrow("operation-forbidden");
    await expect(call("stress-approve", { previewId: preview.previewId, confirmation: "not-this-load" })).rejects.toThrow("stress-confirmation-required");
    await expect(call("stress-preview", { ...spec, mode: "trial", workerCount: 2 })).rejects.toThrow("stress-trial");
    const { approval } = await authorize(call, "formal");
    await expect(call("stress-start", { approvalId: approval.approvalId, workerCount: 2 })).rejects.toThrow();
    await f.changeDefinition();
    await expect(call("stress-start", { approvalId: approval.approvalId })).rejects.toThrow("stress-plan-changed");
    expect(f.requests).toHaveLength(0);
  } finally { await f.close(); }
});

it.each(["local", "online"] as const)("C03 %s separates trial and formal, reports counts and never repeats by approval", async mode => {
  const receiver = await localCaseExecutionFixture({ configureProject: library }); receiver.release();
  const f = mode === "local" ? receiver : await executionFixture("online", { configureProject(project) {
    library(project);
    project.collections[0]!.apis[0]!.contract.request = { ...project.collections[0]!.apis[0]!.contract.request,
      protocol: "http", method: "GET", baseUrl: receiver.baseUrl, path: "/saved-case", body: { kind: "none" }, auth: { kind: "none" } } as any;
  } });
  const call = operations(f, true);
  try {
    const before = await f.source.readProject(f.input.projectId, signal());
    const results = [];
    for (const kind of ["trial", "formal"] as const) {
      const expected = kind === "trial" ? 1 : 4;
      const { preview, approval } = await authorize(call, kind);
      expect(preview.maxIterations).toBe(expected);
      expect(receiver.requests).toHaveLength(kind === "trial" ? 0 : 1);
      const started = await call("stress-start", { approvalId: approval.approvalId });
      expect(started.mode).toBe(kind);
      await vi.waitFor(async () => expect(await call("stress-status", { runId: started.runId })).toMatchObject({
        state: "ended", mode: kind, shards: [{ summary: { iterations: { completed: expected }, requests: { completed: expected } } }],
      }), { timeout: 5000 });
      results.push(started);
      await expect(call("stress-start", { approvalId: approval.approvalId })).rejects.toThrow(/consumed/);
      expect(receiver.requests).toHaveLength(kind === "trial" ? 1 : 5);
    }
    expect(receiver.requests.every(row => row.method === "GET" && row.url === "/saved-case")).toBe(true);
    const comparison = await call("stress-compare", { baselineId: results[0].runId, runId: results[1].runId });
    expect(stressText(comparison)).toMatch(/不可直接比较.*负载/);
    expect(comparison).toMatchObject({ comparable: false, mismatches: expect.arrayContaining(["load"]) });
    expect((await f.source.readProject(f.input.projectId, signal())).revision).toBe(before.revision);
  } finally { await f.close(); if (f !== receiver) await receiver.close(); }
}, 20000);

it("C04 local in-flight status and stop belong to the exact project and run", async () => {
  const f = await localCaseExecutionFixture({ configureProject: library });
  const other = await localCaseExecutionFixture({ configureProject: library });
  const call = operations(f, true);
  try {
    const { approval } = await authorize(call, "formal");
    const { runId } = await call("stress-start", { approvalId: approval.approvalId });
    await vi.waitFor(() => expect(f.requests.length).toBeGreaterThan(0));
    expect(await call("stress-status", { runId })).toMatchObject({ state: "running", shards: [{ state: "running" }] });
    await expect(operations({ ...other, privateRoot: f.privateRoot }, true)("stress-stop", { runId })).rejects.toThrow(/unavailable/);
    expect(await call("stress-stop", { runId })).toMatchObject({ state: "ended", partialFailure: false });
    expect(await call("stress-stop", { runId })).toMatchObject({ state: "ended", partialFailure: false });
    expect(f.requests.length).toBeLessThanOrEqual(2);
    expect(other.requests).toHaveLength(0);
  } finally { f.release(); await f.close(); await other.close(); }
}, 15000);

function keyPlan(project: ContractProject) {
  const collection = project.collections[0]!, create = collection.apis[0]!;
  const edit = structuredClone(create), remove = structuredClone(create);
  if (create.contract.request.protocol !== "http") throw new Error("HTTP fixture required");
  create.contract.request.path = "/keys";
  create.contract.request.method = "POST";
  create.cases[0]!.extractors = [{ id: "capture", name: "newId", method: "value", selector: { target: "bodyJson", path: "$.id" }, required: true }];
  for (const [index, api] of [edit, remove].entries()) {
    if (api.contract.request.protocol !== "http") throw new Error("HTTP fixture required");
    api.contract.id = oid(20 + index);
    api.cases[0]!.id = oid(30 + index);
    api.contract.request.path = "/keys/{{item}}";
    api.contract.request.method = index ? "DELETE" : "PUT";
    api.cases[0]!.parameters = { item: "default" };
    collection.apis.push(api);
  }
  const scenarios = [create, edit, remove].map((api, i) => {
    const vus = i === 1 ? 2 : 1;
    return { name: ["create", "edit", "delete"][i], weight: 1,
      target: { ...target, apiId: api.contract.id, caseId: api.cases[0]!.id },
      keyFlow: { phase: i + 1, variable: i === 0 ? "newId" : "item", action: ["publish", "borrow", "consume"][i] },
      schedule: { load: { kind: "constant-vus", vus }, maxVus: vus, delayMs: 0, termination: { maxIterations: vus } } };
  });
  project.stressPlans = [saved(12, StressPlanSchema.parse({ ...plan, load: { kind: "constant-vus", vus: 4 }, maxVus: 4, termination: {}, scenarios }))];
}

it("C01/C03 actual key flow serializes PUT on the published key and waits before DELETE", async () => {
  let release!: () => void;
  const firstEdit = new Promise<void>(resolve => { release = resolve; });
  const f = await localCaseExecutionFixture({ configureProject: keyPlan, responseBody: '{"id":"K_1"}',
    responseGate: async index => { if (index === 1) await firstEdit; } });
  const call = operations(f, true);
  try {
    f.release();
    const { preview, approval } = await authorize(call, "formal");
    expect(preview.scenarios).toMatchObject([{ keyFlow: { action: "publish" } },
      { keyFlow: { exclusive: true, dependsOn: [1] }, schedule: { maxVus: 2 } }, { keyFlow: { removesKey: true, dependsOn: [2] } }]);
    expect(f.requests).toHaveLength(0);
    const { runId } = await call("stress-start", { approvalId: approval.approvalId });
    await vi.waitFor(() => expect(f.requests).toHaveLength(2), { timeout: 2500 });
    await new Promise(resolve => setTimeout(resolve, 150));
    await vi.waitFor(async () => expect(await call("stress-status", { runId })).toMatchObject({ state: "running",
      shards: [{ progress: { scenarios: [
        { index: 0, completed: 1, active: 0, failed: 0, iterationsPerSecond: expect.any(Number) },
        { index: 1, completed: 0, active: 1, failed: 0 },
        { index: 2, completed: 0, active: 0, failed: 0 },
      ] } }] }), { timeout: 3000 });
    expect(f.requests).toEqual([{ method: "POST", url: "/keys" }, { method: "PUT", url: "/keys/K_1" }]);
    release();
    await vi.waitFor(async () => expect(await call("stress-status", { runId })).toMatchObject({ state: "ended",
      shards: [{ summary: { iterations: { completed: 4 }, scenarios: [{ started: 1 }, { started: 2 }, { started: 1 }] } }] }), { timeout: 5000 });
    expect(f.requests.slice(2)).toEqual([{ method: "PUT", url: "/keys/K_1" }, { method: "DELETE", url: "/keys/K_1" }]);
  } finally { release(); await f.close(); }
}, 15000);

it("C02/C04 agent identity, budget and receipt survive a lost submission response without a local fallback", async () => {
  const f = await executionFixture("online", { configureProject: library, loseSubmitResponse: true });
  const call = operations(f, true, true);
  try {
    await expect(authorize(call, "trial", { kind: "local" })).rejects.toThrow("stress-agent-required");
    await expect(authorize(call, "formal", { kind: "agent", agentId: "7" })).rejects.toThrow("stress-agent-unavailable");
    const { preview, approval } = await authorize(call, "formal", { kind: "agent", agentId: "5" });
    expect(preview.shards).toMatchObject([{ agentId: "5", maxVus: 2, maxRps: 50, policyVersion: "0" }]);
    expect(f.counts.submissions).toBe(0);
    const started = await call("stress-start", { approvalId: approval.approvalId });
    expect(started.state).toBe("unknown");
    expect(f.counts.submissions).toBe(1);
    const source = await f.reopen();
    try {
      const reconnect = operations({ ...f, source }, true, true);
      const recovered = await reconnect("stress-status", { runId: started.runId });
      expect(recovered).toMatchObject({ state: "queued", shards: [{ jobId: "99", agentId: "5", executionId: "100" }] });
      expect(await reconnect("stress-stop", { runId: started.runId })).toMatchObject({ state: "stopping", partialFailure: false });
      expect(f.cancellations.map(row => row.url)).toEqual(["https://service.example/api/v1/jobs/99/cancel"]);
      expect(f.counts).toMatchObject({ submissions: 1, business: 0 });
    } finally { await source.close(); }
  } finally { await f.close(); }
}, 15000);

it("C04 partitions a single snapshot into an atomic fleet, distinguishes a partial ledger and stops each owned agent", async () => {
  const f = await executionFixture("online", { configureProject: library });
  const original = f.deps.mcpFetch!;
  let submissions: any[] = [], jobs: any[] = [], partial = false, session = "s6";
  const cancelled: string[] = [];
  f.deps.mcpFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/execution-agents")) {
      const view = await (await original(url, init)).json() as any;
      const second = structuredClone(view.agents[0]);
      second.id = "6"; second.runtime.sessionId = session;
      return Response.json({ ...view, agents: [...view.agents, second] });
    }
    if (path.endsWith("/stress-batches")) {
      submissions = JSON.parse(String(init?.body));
      jobs = submissions.map((body, i) => {
        const jobId = String(55 + i), executionId = String(100 + i);
        const { scriptRequirements: _req, stressBinding: _binding, ...preparation } = body.preparation;
        return { jobId, executionId, agentId: body.agentId, state: "running", reportState: "none", cancelState: "none", executionReleased: false,
          progress: { phase: "measurement", activeVus: 1, completedIterations: 1, requests: { started: 2, completed: 1, failed: 0 }, extra: "PRIVATE_BODY" },
          task: { protocolVersion: 1, jobId, executionId, submittedByUserId: "7", contractProjectId: oid(3), snapshotId: body.snapshotId,
            target: body.target, policyVersion: "0", ...preparation } };
      });
      return Response.json(jobs);
    }
    if (path.endsWith("/stress-batch")) return Response.json(partial ? jobs.slice(0, 1) : jobs);
    const job = jobs.find(item => path.endsWith("/jobs/" + item.jobId) || path.endsWith("/jobs/" + item.jobId + "/cancel"));
    if (job && path.endsWith("/cancel")) {
      cancelled.push(job.jobId);
      if (job.agentId === "6") return Response.json({ code: "forbidden" }, { status: 403 });
      job.cancelState = "requested";
    }
    return job ? Response.json(job) : original(url, init);
  };
  const source = await f.reopen();
  const call = operations({ ...f, source }, true, true);
  try {
    const location = { kind: "agent", agentId: "5", peerAgentIds: ["6"] };
    const stale = await authorize(call, "formal", location);
    session = "new-host-session";
    await expect(call("stress-start", { approvalId: stale.approval.approvalId })).rejects.toThrow("stress-plan-changed");
    expect(submissions).toHaveLength(0);
    const { approval, preview } = await authorize(call, "formal", location);
    expect(preview.shards).toMatchObject(["5", "6"].map(agentId => ({ agentId, maxRps: 25, maxIterations: 2, maxVus: 1, maxRequestConcurrency: 1 })));
    const result = await call("stress-start", { approvalId: approval.approvalId });
    expect(submissions).toHaveLength(2);
    expect(new Set(submissions.map(item => item.snapshotId)).size).toBe(1);
    expect(submissions.map(item => item.target.plan.partition)).toEqual([0, 1].map(index => ({ id: result.runId, count: 2, index })));
    expect(submissions.every(item => !!item.preparation.stressBinding)).toBe(true);
    expect(f.counts).toMatchObject({ submissions: 0, business: 0 });
    const progress = await call("stress-status", { runId: result.runId });
    expect(JSON.stringify(progress)).not.toContain("PRIVATE_BODY");
    expect(progress).toMatchObject({ state: "running", partialFailure: false,
      shards: [0, 1].map(index => ({ index, progress: { phase: "measurement", completedIterations: 1, requests: { completed: 1 } } })) });
    partial = true;
    expect(await call("stress-status", { runId: result.runId })).toMatchObject({ state: "unknown", partialFailure: true });
    const limited = await call("stress-stop", { runId: result.runId });
    expect(cancelled).toEqual(["55"]);
    expect(limited.shards).toMatchObject([{ cancelState: "requested" }, { reason: "incomplete-batch" }]);
    cancelled.length = 0;
    partial = false;
    expect(await call("stress-stop", { runId: result.runId })).toMatchObject({ partialFailure: true,
      shards: [{ agentId: "5" }, { agentId: "6", reason: "stop-unconfirmed" }] });
    expect(cancelled).toEqual(["56"]);
  } finally { await source.close(); await f.close(); }
}, 15000);

it("C04 refuses a misplaced or corrupt private performance receipt before returning its status", async () => {
  const f = await localCaseExecutionFixture({ configureProject: library }); f.release();
  try {
    const call = operations(f, true);
    const { approval } = await authorize(call, "trial");
    const { runId } = await call("stress-start", { approvalId: approval.approvalId });
    await vi.waitFor(async () => expect((await call("stress-status", { runId })).state).toBe("ended"), { timeout: 4000 });
    const sqlite = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const dir = join(f.privateRoot, "stress-v1");
    const path = join(dir, readdirSync(dir).find(file => file.endsWith(".sqlite"))!);
    const db = new sqlite.DatabaseSync(path);
    try {
      db.prepare("UPDATE stress SET status = ?").run(JSON.stringify({ state: "ended", shards: [], extra: "PRIVATE" }));
      await expect(call("stress-status", { runId })).rejects.toThrow("stress-storage-unavailable");
      db.exec("UPDATE stress SET scope='foreign-project'");
      await expect(call("stress-plans-list")).resolves.toMatchObject({ total: 2 });
      await expect(authorize(call, "trial")).rejects.toThrow("stress-storage-unavailable");
    } finally { db.close(); }
  } finally { await f.close(); }
}, 12000);
