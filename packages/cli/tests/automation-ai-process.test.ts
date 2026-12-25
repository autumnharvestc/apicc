import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it } from "vitest";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const output = { cases: [{ name: "Local response", scope: "base", parameters: [], preOperations: [], postOperations: [],
  assertions: [], reason: "check", evidenceIds: [] }] };
it.each(["CLI","stdio"])("E07 %s two-step generation sends once to a loopback fixture, no business calls and no live mutation", async mode => {
  const f = await localCaseExecutionFixture(), client = new Client({ name: "AI", version: "1" });
  const requests: string[] = [];
  const provider = createServer((req, res) => {
    requests.push(req.method + " " + req.url);
    req.resume();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(output) } }] }));
  });
  await new Promise<void>(resolve => provider.listen(0, "127.0.0.1", resolve));
  const host = "http://127.0.0.1:" + (provider.address() as import("node:net").AddressInfo).port;
  const env = { HOME: f.privateRoot, USERPROFILE: f.privateRoot, APICC_AI_BASE_URL: host + "/v1", APICC_AI_MODEL: "fixture-model",
    APICC_AI_API_KEY: "fixture-only" };
  const { projectId } = f.input;
  async function call(name: string, args: Record<string, unknown>) {
    if (mode === "stdio") {
      const result = await client.callTool({ name, arguments: { ...args, projectId } });
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return (result.structuredContent as any).data;
    }
    const path = join(f.privateRoot, name + ".json");
    writeFileSync(path, JSON.stringify(args));
    const output = await promisify(execFile)(process.execPath, [bin, "--output=json", "--no-plugins", "--workspace", f.workspaceRoot,
      "--project", projectId, "operations", "call", name, "--input-file", path, "--allow-ai", "--confirm"], {
        env: { ...process.env, ...env }, cwd: f.workspaceRoot, timeout: 25000, windowsHide: true })
      .catch((error: {stdout: string; stderr: string}) => error);
    const result = JSON.parse(output.stdout);
    expect(result.status, output.stdout + output.stderr).toBe("succeeded");
    return result.data;
  }
  try {
    if (mode === "stdio") await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, "--no-plugins",
      "mcp", "--workspace", f.workspaceRoot, "--allow-ai", "--allow-write"], env, cwd: f.workspaceRoot, stderr: "pipe" }));
    const before = await f.source.readProject(projectId, signal());
    const preview = await call("ai-preview", { via: "provider", purpose: "case-suggestion", apiId: oid(5), insecureLocalTest: true });
    expect(preview).toMatchObject({ target: host, model: "fixture-model", sends: 0 });
    expect(requests).toEqual([]);
    const { candidateId } = await call("ai-generate", { previewId: preview.previewId, confirmation: preview.confirmation });
    const review = await call("ai-review", { candidateId });
    expect(review.items).toMatchObject([{ name: "Local response" }]);
    const draft = await call("ai-adopt", { candidateId, confirmation: review.confirmation, indices: [0] });
    expect(draft).toMatchObject({ status: "draft", changes: [{ kind: "case", action: "create" }] });
    expect(requests).toEqual(["POST /v1/chat/completions"]);
    expect(f.requests).toHaveLength(0);
    expect((await f.source.readProject(projectId, signal())).revision).toBe(before.revision);
    expect((await f.source.listRuns(projectId, {}, signal())).items).toHaveLength(0);
  } finally { await client.close(); provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); await f.close(); }
}, 50000);
