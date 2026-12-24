import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it, vi } from "vitest";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";

async function connect(workspace: string, home: string, allowRun: boolean) {
  const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath, cwd: workspace, stderr: "pipe", env: { HOME: home, USERPROFILE: home },
    args: [bin, "--no-plugins", "mcp", "--workspace", workspace, ...(allowRun ? ["--allow-run"] : [])],
  });
  const client = new Client({ name: "history-restart", version: "1" });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    const envelope = result.structuredContent as Record<string, unknown>;
    return (envelope.data ?? envelope) as Record<string, unknown>;
  };
  return { client, transport, call };
}

it.each(["ended", "interrupted"] as const)("A05 independent stdio processes recover a local %s run without sending again", async mode => {
  const f = await localCaseExecutionFixture();
  if (mode === "ended") f.release();
  const { projectId } = f.input;
  let first: Awaited<ReturnType<typeof connect>> | undefined;
  let reader: typeof first;
  try {
    const original = await f.source.readProject(projectId, signal());
    first = await connect(f.workspaceRoot, f.privateRoot, true);
    const ticket = await first.call("prepare-run", { ...f.input });
    expect(f.requests).toHaveLength(0);
    const { runId } = await first.call("start-run", { ticketId: ticket.ticketId, intentId: "stdio-restart" });
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    if (mode === "ended") {
      await vi.waitFor(async () => expect(await first!.call("get-run", { projectId, runId })).toMatchObject({ state: "ended" }));
    } else {
      expect(first.transport.pid).toBeGreaterThan(0);
      process.kill(first.transport.pid!, "SIGKILL");
    }
    await first.client.close();
    reader = await connect(f.workspaceRoot, f.privateRoot, false);
    expect((await reader.client.listTools()).tools.map(item => item.name)).not.toContain("start-run");
    const run = await reader.call("get-run", { projectId, runId: "intent:stdio-restart" });
    expect(run.runId).toBe(runId);
    if (mode === "ended") {
      expect(run).toMatchObject({ state: "ended", reportState: "archived" });
      expect(await reader.call("get-report", { projectId, runId: run.reportId, section: "summary" }))
        .toMatchObject({ items: [{ total: 1, passed: 1, exchangeTotal: 1 }] });
    } else {
      expect(run).toMatchObject({ state: "unknown", reportState: "unknown" });
      const missing = await reader.client.callTool({ name: "get-report", arguments: { projectId, runId } });
      expect(missing.isError).toBe(true);
      expect(JSON.stringify(missing.content)).toContain("不确定");
    }
    expect(f.requests).toEqual([{ method: "GET", url: "/saved-case" }]);
    expect((await f.source.readProject(projectId, signal())).revision).toBe(original.revision);
  } finally {
    f.release(); await reader?.client.close(); await first?.client.close(); await f.close();
  }
}, 30000);
