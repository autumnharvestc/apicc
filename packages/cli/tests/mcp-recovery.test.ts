import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createMcpSource } from "../src/mcp/source.js";
import { createMcpExecutionHost } from "../src/mcp/execution.js";
import { createMcpIntentJournal } from "../src/mcp/intents.js";
import { projectReportPage } from "../src/mcp/reportSections.js";
import { createPager } from "../src/mcp/pagination.js";
import { executionFixture, localCaseExecutionFixture, onlineLocalCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { onlineFixture } from "./mcp-online.fixture.js";

function privateFiles(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return privateFiles(path);
    return [readFileSync(path).toString("utf8")];
  });
}

it("A05 local restart reads the original receipt privately without issuing another request or inheriting a clone", async () => {
  const f = await localCaseExecutionFixture({ responseBody: '{"data":"PRIVATE_RESPONSE_BODY"}',
    configureProject(project) { project.variables = { key: "PRIVATE_PROJECT_VARIABLE" }; } });
  const clone = await localCaseExecutionFixture();
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot, localHost: f.localHost });
  f.release();
  try {
    const ticket = await host.prepare(f.input, signal());
    const run = await host.start({ ticketId: ticket.ticketId, intentId: "restart-intent" }, signal());
    await f.invocations[0]!.output;
    const id = f.input.projectId;
    expect((await f.source.listRuns(id, {}, signal())).items).toHaveLength(1);
    await host.close(); await f.source.close();
    const source = await createMcpSource({ workspace: f.workspaceRoot, privateRoot: f.privateRoot });
    const second = createMcpExecutionHost({ source, privateRoot: f.privateRoot, localHost: f.localHost });
    const other = await createMcpSource({ workspace: clone.workspaceRoot, privateRoot: f.privateRoot });
    try {
      const view = await source.getRun(run.runId, signal(), id);
      expect(view).toMatchObject({ state: "ended", reportState: "archived", retentionUntil: expect.any(String), reportId: expect.any(String) });
      expect(view.reportId).not.toBe(run.runId);
      expect(await source.getRun("intent:restart-intent", signal(), id)).toEqual(view);
      const result = await source.getReport(view.reportId!, {}, signal(), id);
      expect(projectReportPage(result, { section: "summary" }, createPager())).toMatchObject({ items: [{ total: 1, passed: 1, exchangeTotal: 1 }] });
      expect(projectReportPage(result, { section: "evidence" }, createPager())).toMatchObject({ items: [{ status: 200 }] });
      expect((await source.listRuns(id, {}, signal())).items).toEqual([view]);
      const again = await second.prepare(f.input, signal());
      await expect(second.start({ ticketId: again.ticketId, intentId: "restart-intent" }, signal())).rejects.toThrow(/consumed|已消费/);
      await expect(other.getRun(run.runId, signal(), id)).rejects.toThrow(/unavailable|unknown/);
      expect((await other.listRuns(id, {}, signal())).items).toEqual([]);
      expect(f.requests).toHaveLength(1); expect(clone.requests).toHaveLength(0);
      expect(privateFiles(f.privateRoot).join("")).not.toMatch(/PRIVATE_RESPONSE_BODY|PRIVATE_PROJECT_VARIABLE|restart-intent|saved-case/);
    } finally { await second.close(); await source.close(); await other.close(); }
  } finally { await host.close(); await f.close(); await clone.close(); }
});

it.each(["disabled", "expired", "evicted"] as const)("A05 local %s is distinct from an unknown run after restart", async kind => {
  const f = await localCaseExecutionFixture(); f.release();
  const limits = { terminalLocalRuns: 1, localRetentionMs: kind === "disabled" ? 0 : 60000 };
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot, localHost: f.localHost, limits });
  try {
    const ticket = await host.prepare(f.input, signal());
    const run = await host.start({ ticketId: ticket.ticketId, intentId: "one" }, signal());
    await f.invocations[0]!.output;
    if (kind === "evicted") {
      const another = await host.prepare(f.input, signal());
      await host.start({ ticketId: another.ticketId, intentId: "two" }, signal());
      await f.invocations[1]!.output;
    }
    await host.close();
    if (kind === "expired") { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 61000); }
    const source = await createMcpSource({ workspace: f.workspaceRoot, privateRoot: f.privateRoot });
    try {
      const view = await source.getRun(run.runId, signal(), f.input.projectId);
      expect(view).toMatchObject({ state: "ended", reportState: kind === "disabled" ? "not-retained" : "expired" });
      await expect(source.getReport(run.runId, {}, signal(), f.input.projectId)).rejects.toThrow(kind === "disabled" ? /not-retained/ : /report-expired/);
      await expect(source.getRun("unknown", signal(), f.input.projectId)).rejects.toThrow(/unavailable|unknown/);
      if (kind === "evicted") expect(await source.getRun("intent:two", signal(), f.input.projectId)).toMatchObject({ reportState: "archived" });
      expect(f.requests).toHaveLength(kind === "evicted" ? 2 : 1);
    } finally { await source.close(); }
  } finally { vi.useRealTimers(); await host.close(); await f.close(); }
});

it("A05 unavailable private storage blocks a new local send before the first business request", async () => {
  const f = await localCaseExecutionFixture(); f.release();
  const path = join(f.privateRoot, "cannot-be-a-directory");
  writeFileSync(path, "sentinel");
  const host = createMcpExecutionHost({ source: f.source, privateRoot: path, localHost: f.localHost });
  try {
    const ticket = await host.prepare(f.input, signal());
    await expect(host.start({ ticketId: ticket.ticketId, intentId: "cannot-send" }, signal())).rejects.toThrow(/storage-unavailable/);
    expect(f.requests).toEqual([]);
    expect(readFileSync(path, "utf8")).toBe("sentinel");
  } finally { await host.close(); await f.close(); }
});

it("A05 a second reader sees uncertainty until settlement and never assumes local execution was handed off", async () => {
  const f = await localCaseExecutionFixture();
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot, localHost: f.localHost });
  const second = await createMcpSource({ workspace: f.workspaceRoot, privateRoot: f.privateRoot });
  try {
    const ticket = await host.prepare(f.input, signal());
    const run = await host.start({ ticketId: ticket.ticketId, intentId: "running" }, signal());
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(await second.getRun(run.runId, signal(), f.input.projectId)).toMatchObject({ state: "unknown", reportState: "unknown" });
    await expect(second.getReport(run.runId, {}, signal(), f.input.projectId)).rejects.toThrow(/outcome-uncertain/);
    await host.close();
    expect((await second.getRun(run.runId, signal(), f.input.projectId)).state).toBe("ended");
    expect(f.requests).toHaveLength(1);
  } finally { f.release(); await host.close(); await second.close(); await f.close(); }
});

it("A05 online-local restart rechecks authorization before reading private evidence", async () => {
  const f = await onlineLocalCaseExecutionFixture(); f.target.release();
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot });
  try {
    const ticket = await host.prepare(f.input, signal());
    const run = await host.start({ ticketId: ticket.ticketId, intentId: "private-local" }, signal());
    await vi.waitFor(async () => expect(await f.source.getRun(run.runId, signal())).toMatchObject({ state: "ended", reportState: "archived" }));
    await host.close(); await f.relogin();
    const source = await f.reopen();
    const reopened = createMcpExecutionHost({ source, privateRoot: f.privateRoot });
    try {
      expect(await source.getRun(run.runId, signal(), "3")).toMatchObject({ state: "ended", reportState: "archived" });
      const result = await source.getReport(run.runId, {}, signal(), "3");
      expect(projectReportPage(result, { section: "summary" }, createPager()).items).toMatchObject([{ passed: 1 }]);
      f.meStatus(403);
      await expect(source.getReport(run.runId, {}, signal(), "3")).rejects.toMatchObject({ status: 403 });
      expect(f.target.requests).toHaveLength(1); expect(f.counts.submissions).toBe(0);
    } finally { await reopened.close(); await source.close(); }
  } finally { await host.close(); await f.close(); }
});

it("A05 accepted agent receipts survive relogin and cancellation without list, prepare or resubmission", async () => {
  const f = await executionFixture();
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot });
  try {
    const ticket = await host.prepare(f.input, signal());
    const run = await host.start({ ticketId: ticket.ticketId, intentId: "detached" }, signal());
    const ref = await f.source.getRun(run.runId, signal(), "3");
    await host.close(); await f.relogin();
    const source = await f.reopen();
    const reopened = createMcpExecutionHost({ source, privateRoot: f.privateRoot });
    const offset = f.controlRequests.length;
    try {
      for (const id of [run.runId, ref.runId, "intent:detached"]) {
        expect(await source.getRun(id, signal(), "3")).toMatchObject({ state: "queued", projectId: "3", runId: ref.runId });
      }
      await expect(source.getRun(ref.runId, signal(), "4")).rejects.toThrow(/unavailable|scope/);
      await reopened.cancel("intent:detached", signal(), "3");
      expect(f.cancellations.map(item => item.url)).toEqual(["https://service.example/api/v1/jobs/99/cancel"]);
      expect(f.controlRequests.slice(offset).some(item => item.url.includes("/projects/3/jobs?") || item.url.endsWith("/execution-snapshots"))).toBe(false);
      expect(f.counts.submissions).toBe(1);
    } finally { await reopened.close(); await source.close(); }
  } finally { await host.close(); await f.close(); }
});

it("A05 listed agent report references reopen without any private directory or list call", async () => {
  const f = await onlineFixture();
  const first = await createMcpSource({ onlineProfile: "online-member", ...f.deps });
  try {
    const ref = (await first.listRuns("3", {}, signal())).items[0]!;
    await first.close();
    const second = await createMcpSource({ onlineProfile: "online-member", ...f.deps });
    try {
      const result = await second.getReport(ref.runId, {}, signal(), "3");
      expect(result.report).toMatchObject({ projectId: f.project.id });
      expect(f.requests.filter(item => item.url.includes("/projects/3/jobs?"))).toHaveLength(1);
    } finally { await second.close(); }
  } finally { await first.close(); rmSync(f.home, { recursive: true, force: true }); }
});

it("I03 journal admission and numeric receipt recovery are isolated by server, project and subject", async () => {
  const f = await executionFixture();
  const limits = { journalMaxRecords: 1 };
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot, limits });
  try {
    const ticket = await host.prepare(f.input, signal());
    await host.start({ ticketId: ticket.ticketId, intentId: "common" }, signal());
    const journal = createMcpIntentJournal(f.privateRoot, limits);
    const original = (await journal.read(ticket.ticketId))!;
    for (const change of [{ projectId: "4" }, { memberId: "8" }, { serverIdentity: "other-server" }]) {
      const next = { ...original, ticketId: randomUUID(), knownExecutionId: "222", ...change };
      expect(await journal.admit(next)).toBeNull();
      expect((await journal.findAccepted(next, "99"))?.knownExecutionId).toBe("222");
      expect((await journal.findAccepted(original, "99"))?.knownExecutionId).toBe("100");
    }
    await expect(journal.admit({ ...original, ticketId: randomUUID(), intentId: "different" })).rejects.toThrow(/capacity/);
    const dir = join(f.privateRoot, "intent-receipts-v1");
    writeFileSync(join(dir, ".receipt-" + randomUUID() + ".tmp"), "unfinished");
    expect((await journal.findAccepted(original, "99"))?.knownExecutionId).toBe("100");
    writeFileSync(join(dir, ".receipt-invalid.tmp"), "unfinished");
    await expect(journal.findAccepted(original, "99")).rejects.toThrow(/journal-unavailable/);
    expect(f.counts.submissions).toBe(1);
  } finally { await host.close(); await f.close(); }
});
