import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createDefaultRegistry, createProjectSnapshot, fileStorage } from "@apitern/core";
import { scopeFailure } from "../src/automation/scope.js";
import { runCli } from "../src/main.js";
import { localReportDirectory, localReportId } from "../src/mcp/reports.js";
import { localCaseExecutionFixture } from "./mcp-execution.fixture.js";

it("A04-5/6 only loads an enabled export reporter after verifying the original project and report", async () => {
  const f = await localCaseExecutionFixture(), previous = process.exitCode;
  try {
    const saved = await fileStorage.load(f.workspaceRoot);
    const project = saved.workspace.groups[0]!.projects[0]!;
    const directory = localReportDirectory(f.workspaceRoot, project.id);
    const reportId = localReportId(f.workspaceRoot, project.id, "prior.json");
    const definitionRevision = createProjectSnapshot(project).definitionRevision;
    writeFileSync(join(directory, "prior.json"), JSON.stringify({
      projectId: project.id, definitionRevision, executionIdentity: { projectId: project.id, definitionRevision },
      collectionId: project.collections[0]!.id, collectionName: "orders", startedAt: "2026-12-24T00:00:00.000Z",
      finishedAt: "2026-12-24T00:00:01.000Z", total: 0, passed: 0, failed: 0, cases: [],
    }));
    const plugin = join(f.privateRoot, "apicc-plugin-output");
    const format = "local.apicc-plugin-output/reporter.error";
    const marker = join(f.privateRoot, "loaded.txt");
    const manifest = { manifestVersion: 1, id: "local.apicc-plugin-output", name: "apicc-plugin-output",
      version: "0.1.0", apiVersion: 1, engines: { apicc: ">=0.1.0 <0.2.0 || =0.1.1-alpha" }, entry: "./dist/index.js",
      capabilities: ["reporter"], contributions: [{ kind: "reporter", id: format }] };
    mkdirSync(join(plugin, "dist"), { recursive: true });
    mkdirSync(join(f.privateRoot, ".apicc"), { recursive: true });
    writeFileSync(join(plugin, "package.json"), JSON.stringify({ type: "module", name: manifest.name, version: manifest.version, main: manifest.entry }));
    writeFileSync(join(plugin, "apicc-plugin.json"), JSON.stringify(manifest));
    writeFileSync(join(plugin, "dist/index.js"), "import {writeFileSync} from 'node:fs'; export default {manifest:" +
      JSON.stringify(manifest) + ",setup(ctx){writeFileSync(" + JSON.stringify(marker) + ",'loaded');" +
      "ctx.register({kind:'reporter',id:'" + format + "',async render(){throw Error('PRIVATE_RENDERER')}})}}");
    writeFileSync(join(f.privateRoot, ".apicc", "plugins.json"), JSON.stringify({ plugins: [plugin] }));
    const invoke = async (id: string, formats: string, enabled = true) => {
      const out: string[] = [];
      const code = await runCli(["--output", "json", ...enabled ? [] : ["--no-plugins"],
        "--workspace", f.workspaceRoot, "--project", project.id,
        "reports", "export", id, "--reporters", formats, "--runs-dir", join(f.privateRoot, "export")],
      createDefaultRegistry(), line => out.push(line), { mcpHomeDir: f.privateRoot, pluginsHomeDir: f.privateRoot });
      expect(out).toHaveLength(1);
      expect(out[0]).not.toContain("PRIVATE_RENDERER");
      const result = JSON.parse(out[0]!);
      expect(result.exitCode).toBe(code);
      return result;
    };
    const missing = await invoke("report:" + "0".repeat(64), format);
    expect.soft(missing).toMatchObject({ exitCode: 2, error: { code: "report-unavailable" } });
    expect(await invoke(reportId, format, false)).toMatchObject({ exitCode: 2, error: { code: "report_format_invalid" } });
    expect(await invoke(reportId, "json")).toMatchObject({ exitCode: 0, data: { reportId } });
    expect(existsSync(marker)).toBe(false);
    const failure = await invoke(reportId, "json," + format);
    expect(failure).toMatchObject({ exitCode: 3, status: "report_failed", safeToRetry: false, data: { reportId },
      report: { verdict: "passed", files: [{ format: "json" }], errors: [{ format, stage: "render" }] } });
    expect(existsSync(marker)).toBe(true);
    expect(readdirSync(directory)).toEqual(["prior.json"]);
    expect((await fileStorage.load(f.workspaceRoot)).revision).toBe(saved.revision);
    expect(f.requests).toEqual([]);
  } finally {
    process.exitCode = previous;
    await f.close();
  }
}, 30000);

it("keeps unverified report details out of the public diagnostic", () => {
  for (const [reason, code] of [
    ["MCP report unavailable；PRIVATE_PROOF", "report-unavailable"],
    ["MCP report-binding-unavailable；PRIVATE_PROOF", "report-binding-unavailable"],
  ] as const) {
    expect(scopeFailure(reason)).toMatchObject({ code, message: expect.not.stringContaining("PRIVATE_PROOF") });
    expect(scopeFailure(reason, 403)?.code).toBe("forbidden");
  }
});
