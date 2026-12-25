import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it } from "vitest";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { apis } from "../src/automation/catalog.js";

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const content = JSON.stringify({ openapi: "3.1.0", info: { version: "1.0.0", title: "integration" }, paths: {
  "/additional": { get: { operationId: "additional", "x-loss": "custom", responses: { "200": { description: "ok" } } } },
} });
const confirmed = (draft: any) => ({ proposalId: draft.proposalId, confirmation: draft.confirmation, lossConfirmation: draft.lossConfirmation });
it.each(["CLI","stdio"])("E07 %s creates, merges, exports and revokes in an isolated workspace", async mode => {
  const f = await localCaseExecutionFixture(), client = new Client({ name: "transfer", version: "1" });
  f.release();
  const home = { HOME: f.privateRoot, USERPROFILE: f.privateRoot };
  const projectId = f.input.projectId;
  const call = async (name: string, args: Record<string, unknown>, outputFile?: string) => {
    const select = !name.startsWith("workspace-");
    if (mode === "stdio") {
      const result = await client.callTool({ name, arguments: { ...args, ...(select && { projectId }) } });
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return (result.structuredContent as any).data;
    }
    const path = join(f.privateRoot, name + "-input.json");
    writeFileSync(path, JSON.stringify(args));
    const output = await promisify(execFile)(process.execPath, [bin, "--output=json", "--no-plugins", "--workspace", f.workspaceRoot,
      ...(select ? ["--project", projectId] : []), "operations", "call", name, "--input-file", path,
      ...(outputFile ? ["--output-file", outputFile] : []), "--confirm"],
      { env: { ...process.env, ...home }, cwd: f.workspaceRoot, timeout: 25000, windowsHide: true })
      .catch((error: {stdout:string;stderr:string}) => error);
    const result = JSON.parse(output.stdout);
    expect(result.status, output.stdout + output.stderr).toBe("succeeded");
    return result.data;
  };
  try {
    if (mode === "stdio") {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, "--no-plugins", "mcp", "--workspace",
        f.workspaceRoot, "--allow-write"], cwd: f.workspaceRoot, env: home, stderr: "pipe" }));
      expect((await client.listTools()).tools.map(t => t.name)).not.toContain("generate-client");
    }
    const groups = await call("workspace-groups-list", {});
    const draft = await call("workspace-import-preview", { groupId: groups.items[0].groupId, projectName: "imported",
      format: "openapi", content });
    expect(draft.requiresLossConfirmation).toBe(true);
    expect(await f.source.projects(signal())).toHaveLength(1);
    expect(await call("workspace-import-apply", confirmed(draft))).toMatchObject({ status: "applied" });
    expect((await f.source.projects(signal())).map(item => item.name)).toContain("imported");

    const before = await f.source.readProject(projectId, signal());
    const merge = await call("import-preview", { revision: before.revision, collectionId: before.snapshot.project.collections[0]!.id,
      policy: "skip", format: "openapi", content });
    expect((await f.source.readProject(projectId, signal())).revision).toBe(before.revision);
    expect(await call("import-apply", confirmed(merge))).toMatchObject({ status: "applied" });
    const current = await f.source.readProject(projectId, signal());
    expect(Array.from(apis(current)).map(r => r.api.contract.request.path).sort()).toEqual(["/additional", "/saved-case"]);
    const file = join(f.privateRoot, "documentation.md");
    const exported = await call("export-project", { format: "markdown", revision: current.revision }, file);
    const read = await call("artifact-read", { artifactId: exported.artifactId });
    const text = Buffer.from(read.contentBase64, "base64").toString("utf8");
    expect(text).toContain("/additional");
    expect(text).toContain("/saved-case");
    expect(await call("artifact-revoke", { artifactId: exported.artifactId })).toMatchObject({ status: "revoked" });
    expect(f.requests).toHaveLength(0);
    if (mode === "CLI") {
      expect(readFileSync(file, "utf8")).toBe(text);
      const source = join(f.privateRoot, "business.ts");
      const generated = await call("generate-client", { allowLossy: true }, source);
      expect(generated).toMatchObject({ operationCount: 2, sourceFormat: "openapi-3.1" });
      execFileSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "--strict", "--target", "ES2022",
        "--lib", "ES2022,DOM", "--module", "ES2022", "--skipLibCheck", source], { cwd: f.privateRoot, windowsHide: true });
      const { request } = await import(pathToFileURL(join(f.privateRoot, "business.js")).href);
      expect((await request(f.baseUrl, "GET /saved-case")).ok).toBe(true);
      expect(f.requests).toEqual([{ method: "GET", url: "/saved-case" }]);
    }
    expect((await f.source.readProject(projectId, signal())).revision).toBe(current.revision);
    expect((await f.source.listRuns(projectId, {}, signal())).items).toHaveLength(0);
  } finally { await client.close(); await f.close(); }
}, 80000);
