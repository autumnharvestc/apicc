import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { StressPlanSchema, type ContractProject } from "@apitern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it, vi } from "vitest";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const projectId = oid(3);
function saved(project: ContractProject) {
  project.stressPlans = [{ formatVersion: 1, id: oid(17), name: "CI checkout · 测试", updatedAt: 1,
    plan: StressPlanSchema.parse({ formatVersion: 1,
      target: { kind: "case", collectionId: oid(4), apiId: oid(5), caseId: oid(6) },
      load: { kind: "constant-vus", vus: 2 }, maxVus: 2, maxRps: 10, maxRequestConcurrency: 2,
      termination: { maxIterations: 4 }, gracefulStopMs: 4000 }) }];
}
type Fixture = Awaited<ReturnType<typeof localCaseExecutionFixture>>;
function cli(f: Fixture) {
  let file = 0;
  return async (name: string, args: Record<string, unknown> = {}, confirm = false, expectedStatus = "succeeded") => {
    const path = join(f.privateRoot, "input-" + file++ + ".json");
    writeFileSync(path, JSON.stringify(args));
    const output = await promisify(execFile)(process.execPath, [bin, "--output=json", "--no-plugins", "--workspace", f.workspaceRoot,
      "--project", projectId, "operations", "call", name, "--input-file", path, ...(confirm ? ["--allow-stress", "--confirm"] : [])],
      { env: { ...process.env, HOME: f.privateRoot, USERPROFILE: f.privateRoot }, cwd: f.workspaceRoot, timeout: 25000, windowsHide: true })
      .catch((error: {stdout:string;stderr:string}) => error);
    const result = JSON.parse(output.stdout);
    expect(result.status, output.stdout + output.stderr).toBe(expectedStatus);
    return result.data;
  };
}
async function stdio(f: Fixture, permit: boolean) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, "--no-plugins", "mcp", "--workspace", f.workspaceRoot,
      permit ? "--allow-stress" : "--allow-run"], cwd: f.workspaceRoot, env: { HOME: f.privateRoot, USERPROFILE: f.privateRoot }, stderr: "pipe" });
  const client = new Client({ name: "stress-automation", version: "1" });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: { ...args, projectId } });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    return (result.structuredContent as { data: any }).data;
  };
  return { client, call };
}

it("C01-C04 native CLI processes bind one confirmation to two local workers with four requests", async () => {
  const f = await localCaseExecutionFixture({ configureProject: saved }); f.release();
  try {
    const original = await f.source.readProject(projectId, signal());
    const call = cli(f);
    const { planRef, version } = (await call("stress-plans-list")).items[0];
    const preview = await call("stress-preview", { planRef, version, location: { kind: "local" }, mode: "formal", workerCount: 2 });
    expect(preview).toMatchObject({ maxIterations: 4, workerCount: 2, shards: [{ processes: 3, maxVus: 2 }] });
    const { approvalId } = await call("stress-approve", { previewId: preview.previewId, confirmation: preview.confirmation }, true);
    expect(f.requests).toHaveLength(0);
    const run = await call("stress-start", { approvalId }, true);
    expect(run).toMatchObject({ state: "ended", shards: [{ summary: { iterations: { completed: 4 },
      resources: { sameHostWorkers: 2 }, requests: { completed: 4 } } }] });
    expect(await call("stress-status", { runId: run.runId })).toMatchObject({ runId: run.runId, state: "ended" });
    expect(f.requests).toEqual(Array(4).fill({ method: "GET", url: "/saved-case" }));
    expect((await f.source.readProject(projectId, signal())).revision).toBe(original.revision);
  } finally { await f.close(); }
}, 60000);

it("C04 another CLI process can inspect and stop the approved local run before the first command exits", async () => {
  const f = await localCaseExecutionFixture({ configureProject: saved });
  let started: Promise<any> | undefined;
  try {
    const original = await f.source.readProject(projectId, signal());
    const call = cli(f);
    const { planRef } = (await call("stress-plans-list")).items[0];
    const preview = await call("stress-preview", { planRef, location: { kind: "local" }, mode: "formal" });
    const { approvalId, runId } = await call("stress-approve", { previewId: preview.previewId, confirmation: preview.confirmation }, true);
    expect(f.requests).toHaveLength(0);
    started = call("stress-start", { approvalId }, true, "unknown");
    void started.catch(() => {});
    await vi.waitFor(() => expect(f.requests.length).toBeGreaterThan(0), { timeout: 8000 });
    expect(await call("stress-status", { runId })).toMatchObject({ state: "running" });
    expect(await call("stress-stop", { runId }, true)).toMatchObject({ state: "ended" });
    expect(await started).toMatchObject({ runId, state: "ended", status: "unknown" });
    expect(f.requests.length).toBeLessThanOrEqual(2);
    expect((await f.source.readProject(projectId, signal())).revision).toBe(original.revision);
  } finally { f.release(); await started?.catch(() => {}); await f.close(); }
}, 45000);

it("C01-C04 stdio separates ordinary run permission, trial authorization and read-only reconnection", async () => {
  const f = await localCaseExecutionFixture({ configureProject: saved }); f.release();
  let writer: Awaited<ReturnType<typeof stdio>> | undefined, reader: typeof writer;
  try {
    const original = await f.source.readProject(projectId, signal());
    writer = await stdio(f, true);
    const { planRef, version } = (await writer.call("stress-plans-list")).items[0];
    expect(await writer.call("stress-plan-get", { planRef, version })).toMatchObject({ maxVus: 2, maxRps: 10 });
    const preview = await writer.call("stress-preview", { planRef, version, location: { kind: "local" }, mode: "trial" });
    const { approvalId } = await writer.call("stress-approve", { previewId: preview.previewId, confirmation: preview.confirmation });
    expect(f.requests).toHaveLength(0);
    const { runId } = await writer.call("stress-start", { approvalId });
    await vi.waitFor(async () => expect(await writer!.call("stress-status", { runId })).toMatchObject({
      state: "ended", shards: [{ summary: { iterations: { completed: 1 } } }],
    }), { timeout: 5000 });
    await writer.client.close();
    reader = await stdio(f, false);
    expect((await reader.client.listTools()).tools.map(tool => tool.name)).not.toContain("stress-start");
    expect(await reader.call("stress-status", { runId })).toMatchObject({ mode: "trial", state: "ended" });
    expect(f.requests).toEqual([{ method: "GET", url: "/saved-case" }]);
    expect((await f.source.readProject(projectId, signal())).revision).toBe(original.revision);
  } finally { await reader?.client.close(); await writer?.client.close(); await f.close(); }
}, 40000);
