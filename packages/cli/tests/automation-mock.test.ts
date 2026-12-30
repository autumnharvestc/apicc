import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createDefaultRegistry, type ContractProject } from "@apitern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it, vi } from "vitest";
import { createMockConfiguredProject, mockFixtureIds } from "../../core/tests/helpers/mockFixtures.js";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { perform } from "../src/automation/operations.js";
import { closeLocalMock, localMockOperations } from "../src/automation/mock.js";

import { scopeFailure } from "../src/automation/scope.js";

const configureProject = (project: ContractProject) => { Object.assign(project, createMockConfiguredProject(), { id: project.id }); };
type Fixture = Awaited<ReturnType<typeof localCaseExecutionFixture>>;
function run(f: Fixture, remote = false, onDispatch?: () => void) {
  return (name: string, args: Record<string, unknown> = {}) => perform(localMockOperations.find(o => o.name === name)!,
    { source: f.source, registry: createDefaultRegistry(), workspace: f.workspaceRoot, signal: signal(), remote, onDispatch, allowRun: true, privateRoot: f.privateRoot },
    { projectId: f.input.projectId }, args) as Promise<any>;
}
async function freePort(port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject).listen(port, "127.0.0.1", () => {
      const address = server.address() as import("node:net").AddressInfo;
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}
const expected = { httpStatus: 200, reason: "MATCHED", ruleId: mockFixtureIds.rule, responseBindingId: mockFixtureIds.response,
  responseDigest: createHash("sha256").update(JSON.stringify({ id: "item-7" })).digest("hex") };
it("E06 isolates loopback mock instances, checks matches, port conflicts, expiry and no history", async () => {
  const f = await localCaseExecutionFixture({ configureProject }), clone = await localCaseExecutionFixture({ configureProject });
  try {
    const dispatched = vi.fn(), foreign = vi.fn();
    const call = run(f, false, dispatched), project = await f.source.readProject(f.input.projectId, signal()), port = await freePort();
    await expect(run(f, true)("mock-start", { port })).rejects.toThrow("mock-local-only");
    const { instanceId, expiresAt, routes } = await call("mock-start", { port, durationSeconds: 15 });
    expect(routes).toMatchObject([{ path: "/items/{id}", method: "GET", ruleCount: 1 }]);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    await expect(run(clone, false, foreign)("mock-start", { port })).rejects.toThrow("mock-port-in-use");
    await expect(run(clone, false, foreign)("mock-stop", { instanceId })).rejects.toThrow("mock-not-owned");
    expect(foreign).not.toHaveBeenCalled();
    expect(dispatched).toHaveBeenCalledWith({ runId: instanceId });
    expect(scopeFailure("mock-port-in-use")?.message).toContain("端口");
    expect(scopeFailure("mock-not-owned")?.message).toContain("项目");
    await expect(call("mock-probe", { instanceId, path: "http://example.invalid/" })).rejects.toThrow();
    expect(await call("mock-probe", { instanceId, path: "/items/1" })).toMatchObject(expected);
    expect(await call("mock-probe", { instanceId, path: "/no-route" })).toMatchObject({ httpStatus: 404 });
    expect(await call("mock-status", { instanceId })).toMatchObject({ state: "running", port, requests: 2 });
    expect(await call("mock-stop", { instanceId })).toMatchObject({ state: "stopped" });
    expect(dispatched).toHaveBeenCalledTimes(4);
    expect(await freePort(port)).toBe(port);
    await call("mock-start", { port, durationSeconds: 1 });
    await vi.waitFor(async () => expect(await freePort(port)).toBe(port), { timeout: 3500 });
    expect((await f.source.readProject(f.input.projectId, signal())).revision).toBe(project.revision);
    expect((await f.source.listRuns(f.input.projectId, {}, signal())).items).toHaveLength(0);
    expect(f.requests).toHaveLength(0);
  } finally { await closeLocalMock(f.source); await closeLocalMock(clone.source); await clone.close(); await f.close(); }
}, 20000);

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
it.each(["CLI", "stdio"])("E06 %s saved route delivers its actual example and is released", async mode => {
  const f = await localCaseExecutionFixture({ configureProject }), port = await freePort(), projectId = f.input.projectId;
  const args = [bin, "--no-plugins"], home = { HOME: f.privateRoot, USERPROFILE: f.privateRoot };
  const client = new Client({ name: "mock-receipt", version: "1" });
  let instanceId: string | undefined;
  async function call(name: string, input: Record<string, unknown>) {
    if (mode === "stdio") {
      const result = await client.callTool({ name, arguments: { projectId, ...input } });
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return (result.structuredContent as any).data;
    }
    const file = join(f.privateRoot, name + ".json");
    writeFileSync(file, JSON.stringify(input));
    const result = await promisify(execFile)(process.execPath, [...args, "--output=json", "--workspace", f.workspaceRoot, "--project",
      projectId, "operations", "call", name, "--input-file", file, "--confirm"], { cwd: f.workspaceRoot,
        env: { ...process.env, ...home }, timeout: 20000, windowsHide: true }).catch((e: { stdout: string; stderr: string }) => e);
    const data = JSON.parse(result.stdout);
    expect(data.status, result.stdout + result.stderr).toBe("succeeded");
    return data.data;
  }
  try {
    const initial = await f.source.readProject(projectId, signal());
    if (mode === "stdio") await client.connect(new StdioClientTransport({ command: process.execPath, args: [...args, "mcp",
      "--workspace", f.workspaceRoot, "--allow-run"], env: home, cwd: f.workspaceRoot, stderr: "pipe" }));
    ({ instanceId } = await call("mock-start", { port, durationSeconds: 40 }));
    expect(await (await fetch("http://127.0.0.1:" + port + "/items/demo")).json()).toEqual({ id: "item-7" });
    expect(await call("mock-probe", { instanceId, path: "/items/7" })).toMatchObject(expected);
    expect(await call("mock-status", { instanceId })).toMatchObject({ state: "running", requests: 2 });
    expect(await call("mock-stop", { instanceId })).toMatchObject({ state: "stopped" });
    instanceId = undefined;
    expect(await freePort(port)).toBe(port);
    if (mode === "stdio") {
      await call("mock-start", { port, durationSeconds: 40 });
      await client.close();
      await vi.waitFor(async () => expect(await freePort(port)).toBe(port), { timeout: 3000 });
    }
    expect((await f.source.readProject(projectId, signal())).revision).toBe(initial.revision);
    expect((await f.source.listRuns(projectId, {}, signal())).items).toHaveLength(0);
    expect(f.requests).toHaveLength(0);
  } finally {
    if (instanceId) await call("mock-stop", { instanceId }).catch(() => {});
    await client.close(); await f.close();
  }
}, 45000);
