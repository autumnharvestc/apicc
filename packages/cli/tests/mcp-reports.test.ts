import {textDetail} from "../src/automation/toolResult.js";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createProjectSnapshot, fileStorage, prepareAiContext, type Workspace } from "@apitern/core";
import { createMcpSource } from "../src/mcp/source.js";
import { localReportDirectory, localReportId, readLocalReport } from "../src/mcp/reports.js";
import { projectReportPage, retainReport, retainedReportSchema } from "../src/mcp/reportSections.js";
import { createPager } from "../src/mcp/pagination.js";
import { onlineFixture } from "./mcp-online.fixture.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createScopedMcpServer } from "../src/mcp/server.js";

const roots: string[] = [];
it.each(['status','report403'])('F7f real MCP %s after minimum status has no fabricated history metadata',async route=>{
  const f=await onlineFixture();roots.push(f.home);const source=await createMcpSource({onlineProfile:'online-member',...f.deps});const signal=new AbortController().signal;
  try{
    const page=await source.listRuns('3',{},signal);expect(page.items[0]).toMatchObject({reportState:'archived'});
    const minimum={jobId:'99',executionId:'100',agentId:'5',state:'running',cancelState:'none',executionReleased:false,canCancel:true,view:'active-status',scope:{workspaceId:'1',groupId:'2',projectId:'3'}};
    f.jobViews(minimum);f.reportStatus(403);
    if(route==='status'){
      const run=await source.getRun(page.items[0]!.runId,signal);expect.soft(run.state).toBe('running');expect(run).not.toHaveProperty('reportState');
    }else{
      const error=await source.getReport(page.items[0]!.runId,{},signal).then(()=>null,cause=>cause);
      expect.soft(error).toMatchObject({status:403,code:'forbidden'});expect(f.requests.filter(request=>request.url.endsWith('/report'))).toHaveLength(1);
      const server=createScopedMcpServer(source), client=new Client({name:"report-access",version:"1"});
      const [a,b]=InMemoryTransport.createLinkedPair();
      try {
        await Promise.all([client.connect(a),server.connect(b)]);
        const result=await client.callTool({name:"get-report",arguments:{projectId:"3",runId:page.items[0]!.runId}});
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain("MCP forbidden");
        expect(JSON.stringify(result.content)).toContain("权限");
      } finally {await client.close();await server.close();}
    }
    expect(f.requests.filter(request=>!request.url.endsWith('/auth/login')).every(request=>request.method==='GET')).toBe(true);
  }finally{await source.close();}
});
it('F7f minimum MCP report200 refuses unavailable original task binding after real member proof',async()=>{
  const f=await onlineFixture();roots.push(f.home);const source=await createMcpSource({onlineProfile:'online-member',...f.deps});const signal=new AbortController().signal;
  try{
    const page=await source.listRuns('3',{},signal);expect(page.items[0]).toMatchObject({reportState:'archived'});
    const minimum={jobId:'99',executionId:'100',agentId:'5',state:'running',cancelState:'none',executionReleased:false,canCancel:true,view:'active-status',scope:{workspaceId:'1',groupId:'2',projectId:'3'}};
    f.jobViews(minimum,minimum,f.job);
    const error=await source.getReport(page.items[0]!.runId,{},signal).then(()=>null,cause=>cause);
    expect.soft(error).toMatchObject({message:'MCP report-binding-unavailable；请刷新后重新读取报告，不会重跑'});
    expect.soft(f.requests.filter(request=>request.url.endsWith('/report'))).toHaveLength(1);
    expect(f.requests.filter(request=>request.url.endsWith('/jobs/99'))).toHaveLength(3);
  }finally{await source.close();}
});
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const pid = "00000000-0000-4000-8000-000000000003";
const otherId = "00000000-0000-4000-8000-000000000009";
async function fixture(twoProjects = false) {
  const root = mkdtempSync(join(tmpdir(), "apicc-mcp-reports-")); roots.push(root);
  const project = { id: pid, name: "project", variables: {}, globals: { query: [], headers: [], cookies: [], body: [] }, collections: [], models: [], components: [], workflows: [], environments: [], stressPolicy: {} };
  const workspace = { formatVersion: 1, id: "00000000-0000-4000-8000-000000000001", name: "workspace", variables: {}, groups: [{ id: "00000000-0000-4000-8000-000000000002", name: "group", projects: [project] }] } as Workspace;
  if (twoProjects) workspace.groups[0]!.projects.push({ ...structuredClone(project), id: otherId });
  const initial = await fileStorage.load(root); await fileStorage.save(root, workspace, { expectedRevision: initial.revision, deletions: [] });
  const revision = createProjectSnapshot(project).definitionRevision;
  const directory = join(root, ".apicc", "runs"); mkdirSync(directory, { recursive: true });
  const save = (name: string, patch: Record<string, unknown> = {}) => {
    writeFileSync(join(directory, name), JSON.stringify({ projectId: pid, definitionRevision: revision, executionIdentity: { projectId: pid, definitionRevision: revision }, collectionId: "collection", collectionName: "report", startedAt: "2026-10-30T00:00:00.000Z", finishedAt: "2026-10-30T00:00:01.000Z", total: 0, passed: 0, failed: 0, cases: [], ...patch }));
    return localReportId(root, pid, name, "legacy");
  };
  return { root, directory, save, revision, source: await createMcpSource({ workspace: root }) };
}

it("A06 indexes 100, 101 and 1000 mixed legacy reports before paging and keeps A independent", async () => {
  const f = await fixture(true), signal = new AbortController().signal;
  const source = f.source;
  const a = f.save("one.json");
  const other = JSON.parse(readFileSync(join(f.directory, "one.json"), "utf8"));
  other.projectId = other.executionIdentity.projectId = otherId;
  try {
    for (let index = 1; index <= 1000; ++index) {
      writeFileSync(join(f.directory, `b-${index}.json`), JSON.stringify(other));
      if (![100, 101, 1000].includes(index)) continue;
      const first = await source.listRuns(otherId, { limit: 1 }, signal);
      expect(first.items).toHaveLength(1); expect(first.nextCursor).toBeTruthy();
      const second = await source.listRuns(otherId, { limit: 1, cursor: first.nextCursor }, signal);
      expect(second.items[0]!.runId).not.toBe(first.items[0]!.runId);
      expect((await source.listRuns(pid, { limit: 1 }, signal)).items.map(item => item.runId)).toEqual([a]);
      await expect(source.getRun(a, signal, otherId)).rejects.toThrow(/unavailable|unowned/);
      await expect(source.getReport(a, {}, signal, otherId)).rejects.toThrow(/unavailable|unowned/);
      await expect(source.listRuns(pid, { limit: 1, cursor: first.nextCursor }, signal)).rejects.toThrow(/cursor/);
    }
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await source.listRuns(otherId, { limit: 200, cursor }, signal);
      expect(page.items.length).toBeLessThanOrEqual(100);
      for (const item of page.items) { expect(item.projectId).toBe(otherId); seen.add(item.runId); }
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.size).toBe(1000);
    expect((await source.getReport(a, {}, signal, pid)).report).toMatchObject({ projectId: pid });
  } finally { await source.close(); }
}, 30000);

it("A06 new project partitions isolate corrupt, oversized and conflicting files without invalidating other cursors", async () => {
  const f = await fixture(true), signal = new AbortController().signal;
  f.save("a.json"); f.save("b.json");
  const a = await f.source.listRuns(pid, { limit: 1 }, signal);
  const b = localReportDirectory(f.root, otherId);
  const valid = JSON.parse(readFileSync(join(f.directory, "a.json"), "utf8"));
  writeFileSync(join(b, "conflict.json"), JSON.stringify(valid));
  valid.projectId = valid.executionIdentity.projectId = otherId;
  writeFileSync(join(b, "a.json"), JSON.stringify(valid));
  writeFileSync(join(b, "corrupt.json"), "{");
  writeFileSync(join(b, "big.json"), "");
  truncateSync(join(b, "big.json"), 16 * 1024 * 1024 + 1);
  try {
    const second = await f.source.listRuns(pid, { limit: 1, cursor: a.nextCursor }, signal);
    expect(second.items).toHaveLength(1); expect(second.diagnostics).toEqual([]);
    const page = await f.source.listRuns(otherId, { limit: 1 }, signal);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.runId).not.toBe(a.items[0]!.runId);
    expect(page.diagnostics).toEqual(expect.arrayContaining(["unreadable", "unattributable", "over-budget"].map(code => ({ code, count: 1, scope: "project" }))));
    const id = localReportId(f.root, otherId, "a.json");
    expect(page.items[0]!.runId).toBe(id);
    expect(readLocalReport(f.root, otherId, id)?.report).toMatchObject({ projectId: otherId });
    expect(readLocalReport(f.root, pid, id)).toBeUndefined();
    await expect(f.source.getReport(localReportId(f.root, otherId, "big.json"), {}, signal, otherId)).rejects.toThrow(/预算/);
    expect(readFileSync(join(b, "corrupt.json"), "utf8")).toBe("{");
  } finally { await f.source.close(); }
});

it("I03 legacy reindexing is idempotent but a same-ID clone cannot consume the original report handle", async () => {
  const f = await fixture(), clone = await fixture(), signal = new AbortController().signal;
  const a = f.save("same.json"), b = clone.save("same.json");
  try {
    expect(a).not.toEqual(b);
    await expect(clone.source.getReport(a, {}, signal, pid)).rejects.toThrow(/unavailable/);
    await f.source.close();
    const reopened = await createMcpSource({ workspace: f.root });
    try {
      expect((await reopened.listRuns(pid, {}, signal)).items.map(item => item.runId)).toEqual([a]);
      expect((await reopened.getReport(a, {}, signal, pid)).report).toMatchObject({ projectId: pid });
    } finally { await reopened.close(); }
  } finally { await f.source.close(); await clone.source.close(); }
});

it("A06 reads a failure at the tail of a long archive without including unrelated or private fields", async () => {
  const f = await fixture();
  const runId = f.save("tail.json", { total: 102, passed: 101, failed: 1, cases: Array.from({ length: 102 }, (_, row) => ({
    apiId: "api", apiName: "operation", caseId: `case-${row}`, caseName: "saved", row, passed: row < 101, durationMs: 1,
    error: row < 101 ? "extra".repeat(500) : "received PRIVATE_RESPONSE instead of matching value", assertions: row < 101 ? [] : [{ pass: false, message: "expected PRIVATE_PLAINTEXT" }],
    privateData: "PRIVATE_BODY",
  })), trace: { totalEvents: 2, truncated: false, events: [
    { type: "node-start", nodeId: "setup" }, { type: "node-failure", state: "failed", nodeId: "last", script: "PRIVATE_SCRIPT" },
  ] } });
  const server = createScopedMcpServer(f.source), client = new Client({ name: "sections", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    const read = async (section: string, cursor?: string) => {
      const result = await client.callTool({ name: "get-report", arguments: { projectId: pid, runId, section, cursor, limit: 1 } });
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE_RESPONSE|PRIVATE_PLAINTEXT|PRIVATE_TOKEN|PRIVATE_BODY|PRIVATE_SCRIPT/);
      return (result.structuredContent as { data: { items: Array<Record<string, unknown>>; state: string; nextCursor?: string } }).data;
    };
    expect(await read("summary")).toMatchObject({ items: [{ total: 102, passed: 101, failed: 1 }] });
    const rows = await read("rows");
    expect(rows.items).toMatchObject([{ caseId: "case-0" }]);
    expect(rows.nextCursor).toBeTruthy();
    expect((await read("rows", rows.nextCursor)).items).toMatchObject([{ caseId: "case-1" }]);
    expect(await read("failures")).toMatchObject({ items: [{ caseId: "case-101", row: 101, passed: false }] });
    const nodes = await read("nodes");
    expect(nodes.items).toMatchObject([{ nodeId: "setup" }]);
    expect((await read("nodes", nodes.nextCursor)).items).toMatchObject([{ nodeId: "last", state: "failed" }]);
    expect((await read("evidence")).state).toBe("not-collected");
    const mismatch = await client.callTool({ name: "get-report", arguments: { projectId: pid, runId, section: "nodes", cursor: rows.nextCursor, limit: 1 } });
    expect(mismatch.isError).toBe(true);
  } finally { await client.close(); await server.close(); }
});

it("A05 restart preserves nested numeric metrics, not assertion text or a false collected status", async () => {
  const f = await fixture(), signal = new AbortController().signal;
  try {
    const preview = (text: string) => ({ text, truncated: false });
    const evidence = { identity: { projectId: pid, definitionRevision: f.revision }, state: "collected", truncated: false,
      scriptDiagnostics: "not-collected", response: { status: 403, body: preview("PRIVATE_BODY"), headers: preview("") },
      assertions: [{ pass: false, id: preview("1"), op: preview("equals"), code: preview("ASSERTION_FAILED"),
        message: preview("PRIVATE_MESSAGE"), selector: preview("authorization"),
        actual: preview("PRIVATE_ACTUAL"), expected: preview("PRIVATE_EXPECTED") }] };
    const row = { apiId: "api", apiName: "name", caseId: "saved", caseName: "case", durationMs: 2, passed: false, assertions: [] };
    const id = f.save("evidence.json", { total: 1, failed: 1, cases: [{ ...row, evidence }] });
    const { report } = await f.source.getReport(id, {}, signal, pid);
    const safe = retainedReportSchema.parse(retainReport(report!, pid));
    expect(safe.rows.items[0]).toMatchObject({ evidence: { status: 403, assertionState: "omitted" } });
    expect(JSON.stringify(safe)).not.toContain("PRIVATE_");
    const unavailable = f.save("unavailable.json", { total: 1, failed: 1, cases: [
      { ...row, evidence: { ...evidence, state: "not-collected" } }] });
    const missing = await f.source.getReport(unavailable, {}, signal, pid);
    expect(retainReport(missing.report!, pid).evidence.state).toBe("not-collected");
    const stress = retainedReportSchema.parse(retainReport({ projectId: pid, iterations: { completed: 7 },
      requests: { completed: 10 }, httpExchanges: { started: 12 } } as unknown as import("@apitern/core").AiReadableReport, pid));
    expect(stress.summary.items).toMatchObject([{ iterations: { completed: 7 }, requests: { completed: 10 }, httpExchanges: { started: 12 } }]);
  } finally { await f.source.close(); }
});

// Final M4: a real bounded report projection can exceed context bytes before
// the tool output budget; the remedy must not diagnose a login failure.
it("final M4 SDK context-budget offers smaller selection without asking for login", async () => {
  const f = await fixture();
  const reportId = f.save("large-safe-report.json", { total: 90, failed: 90, cases: Array.from({ length: 90 }, (_, index) => ({
    apiId: `api-${index}`, apiName: "report API", caseId: `case-${index}`, caseName: "saved case", passed: false, durationMs: 1, assertions: [], error: "observed bounded failure ".repeat(90),
  })) });
  const server = createScopedMcpServer(f.source, { maxOutputBytes: 4096 });
  const client = new Client({ name: "final-context-budget", version: "1" }), [a, b] = InMemoryTransport.createLinkedPair();
  try {
    const selected = await f.source.getReport(reportId, {}, new AbortController().signal);
    expect(() => prepareAiContext({ purpose: "report-analysis", reportId, report: selected.report!, snapshot: selected.project.snapshot,
      context: selected.project.snapshot.context, source: selected.project.binding, bodySelection: [] })).toThrow(/^context-budget$/);
    await Promise.all([client.connect(a), server.connect(b)]);
    const result = await client.callTool({ name: "get-report", arguments: { runId: reportId } });
    const text = JSON.stringify(result.content);
    expect(result.isError).toBe(true); expect.soft(text).toMatch(/缩小选择|分页/); expect.soft(text).not.toMatch(/重新登录/);
    expect(text).toMatch(/已有报告.*未重新执行/);
    const page = (result.structuredContent as { data: { nextCursor: string } }).data;
    expect(page).toMatchObject({ section: "failures", items: [{ index: 0 }], nextCursor: expect.any(String) });
    expect(text).toContain("首个失败");
    expect(text).toContain(page.nextCursor);
    const next = await client.callTool({ name: "get-report", arguments: { runId: reportId, section: "failures", limit: 1, cursor: page.nextCursor } });
    expect(next.isError).not.toBe(true);
    expect(next.structuredContent).toMatchObject({ data: { items: [{ index: 1 }] } });
    const oversized = await client.callTool({ name: "get-report", arguments: { runId: reportId, section:"rows", limit: 40 } });
    expect(oversized.isError).toBe(true);
    expect(oversized.structuredContent).toMatchObject({data:{section:"failures",items:[{index:0}],nextCursor:expect.any(String)}});
    expect(Buffer.byteLength(JSON.stringify(oversized))).toBeLessThanOrEqual(4096);
    const projects = await client.callTool({name:"list-assets",arguments:{}});
    const {projectRef}=(projects.structuredContent as {data:{items:Array<{projectRef:string}>}}).data.items[0]!;
    const empty=await client.callTool({name:"list-assets",arguments:{projectRef,kind:"case",name:"absent-synthetic-fixture"}});
    expect(empty.structuredContent).toMatchObject({data:{projectRef,items:[],next:expect.stringContaining("筛选")}});
    expect(JSON.stringify(empty.content)).toContain("筛选");
    expect(readFileSync(join(f.directory, "large-safe-report.json"), "utf8")).toContain("observed bounded failure");
  } finally { await client.close(); await server.close(); }
});

// A source that omits archives or substitutes an execution instead of reading cannot satisfy this.
it("lists and reads a verified existing local report through an opaque ID", async () => {
  const f = await fixture(); const reportId = f.save("report.json"); const signal = new AbortController().signal;
  try {
    const page = await f.source.listRuns(pid, {}, signal);
    expect(page.items).toEqual([expect.objectContaining({ runId: reportId, projectId: pid, reportState: "archived" })]);
    const read = await f.source.getReport(reportId, {}, signal);
    expect(read.report).toMatchObject({ projectId: pid, total: 0, cases: [] });
    expect(read.project.binding.projectId).toBe(pid);
  } finally { await f.source.close(); }
});

// Ignoring limit/cursor would silently repeat or omit archived reports.
it("paginates local archives without losing or repeating the next report", async () => {
  const f = await fixture(); const first = f.save("a.json"); const second = f.save("b.json"); const signal = new AbortController().signal;
  try {
    const page = await f.source.listRuns(pid, { limit: 1 }, signal);
    expect(page.items.map(item => item.runId)).toEqual([first]);
    expect(page.nextCursor).toBeTruthy();
    const next = await f.source.listRuns(pid, { limit: 1, cursor: page.nextCursor }, signal);
    expect(next.items.map(item => item.runId)).toEqual([second]);
    expect(next.nextCursor).toBeUndefined();
  } finally { await f.source.close(); }
});
// Out-of-range page sizes must be rejected before building a response.
it.each([0, 201, 1.5])("refuses invalid local report page size %s", async limit => {
  const f = await fixture(); f.save("a.json");
  try { await expect(f.source.listRuns(pid, { limit }, new AbortController().signal)).rejects.toThrow(/limit|页/); }
  finally { await f.source.close(); }
});
// A cursor from another source identity must never select an offset in this source.
it("rejects an opaque cursor issued by a different local source", async () => {
  const f = await fixture(); f.save("a.json"); f.save("b.json"); const signal = new AbortController().signal;
  const other = await createMcpSource({ workspace: f.root });
  try {
    const page = await f.source.listRuns(pid, { limit: 1 }, signal);
    await expect(other.listRuns(pid, { limit: 1, cursor: page.nextCursor }, signal)).rejects.toThrow(/cursor/);
  } finally { await f.source.close(); await other.close(); }
});

// The adapter must use jobs/status and T6 report verification, never prepare a replacement execution.
it("lists online jobs and reads the archived report bound to the fixed source", async () => {
  const f = await onlineFixture(); roots.push(f.home); const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps }); const signal = new AbortController().signal;
  try {
    const page = await source.listRuns("3", { limit: 1 }, signal);
    expect(page.items).toEqual([expect.objectContaining({ projectId: "3", reportState: "archived" })]);
    expect(page.items[0]!.runId).toMatch(/^report:/);
    const read = await source.getReport(page.items[0]!.runId, {}, signal);
    expect(read.report).toMatchObject({ projectId: f.project.id, total: 0 });
    expect(f.requests.filter(request => !request.url.endsWith("/auth/login")).every(request => request.method === "GET")).toBe(true);
  } finally { await source.close(); }
});

it("A06 online report sections respect the selected project before requesting the report", async () => {
  const f = await onlineFixture(); roots.push(f.home);
  const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps });
  const signal = new AbortController().signal;
  try {
    const [run] = (await source.listRuns("3", {}, signal)).items;
    await expect(source.getRun(run!.runId, signal, "4")).rejects.toThrow(/scope|unavailable/);
    await expect(source.getReport(run!.runId, {}, signal, "4")).rejects.toThrow(/scope|unavailable/);
    expect(f.requests.some(item => item.url.endsWith("/jobs/99/report"))).toBe(false);
    const selected = await source.getReport(run!.runId, {}, signal, "3");
    const summary = projectReportPage(selected, { section: "summary" }, createPager());
    expect(summary).toMatchObject({ state: "collected", items: [{ total: 0, passed: 0, failed: 0, requestState: "not-collected" }] });
    expect(projectReportPage(selected, { section: "nodes" }, createPager()).state).toBe("not-collected");
  } finally { await source.close(); }
});

// Listing a foreign job as this project's run would bind an opaque ID to the wrong authority.
it("rejects an online job whose task scope disagrees with the selected project", async () => {
  const f = await onlineFixture(); roots.push(f.home); f.job.task.scope = { workspaceId: "1", groupId: "2", projectId: "99" };
  const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps });
  try { await expect(source.listRuns("3", {}, new AbortController().signal)).rejects.toThrow(/scope/); }
  finally { await source.close(); }
});
// A syntactically valid report for another Core project must not enter a safe projection or AI.
it("rejects an online report whose Core project differs from the captured job", async () => {
  const f = await onlineFixture(); roots.push(f.home); const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps }); const signal = new AbortController().signal;
  try {
    const page = await source.listRuns("3", {}, signal); f.report.output.result.projectId = "00000000-0000-4000-8000-000000000099";
    await expect(source.getReport(page.items[0]!.runId, {}, signal)).rejects.toThrow(/report.*scope|project.*mismatch/);
  } finally { await source.close(); }
});
// A server returning an old body must not make a nonarchived/expired report appear readable.
it.each(["none", "pending", "expired"])("refuses an online report in %s archive state", async state => {
  const f = await onlineFixture(); roots.push(f.home); f.job.reportState = state;
  const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps }); const signal = new AbortController().signal;
  try {
    const page = await source.listRuns("3", {}, signal);
    await expect(source.getReport(page.items[0]!.runId, {}, signal)).rejects.toThrow(state === "expired" ? /expired/ : /not-archived/);
    expect(f.requests.some(request => request.url.endsWith("/jobs/99/report"))).toBe(false);
  } finally { await source.close(); }
});
it.each(["not-started","started","uncertain"] as const)("retains confirmed cancellation without manufacturing a native report (%s)",async fact=>{
  const f=await onlineFixture();roots.push(f.home);
  const source=await createMcpSource({onlineProfile:"online-member",...f.deps});
  const signal=new AbortController().signal;
  try {
    f.job.cancelState="confirmed";
    Object.assign(f.report,{verdict:"cancelled",output:undefined,executionFact:fact,reasonCode:"PRIVATE-DETAIL"});
    const row=(await source.listRuns("3",{},signal)).items[0]!;
    const result=await source.getReport(row.runId,{},signal,"3");
    expect(result.failure).toEqual({reasonCode:"agent-run-cancelled",executionFact:fact});
    expect(result.report).toBeUndefined();
    expect(result.reportId).toBe(row.runId);
    expect(f.requests.filter(r=>r.url.endsWith("/report"))).toHaveLength(1);
    f.report.executionId="101";
    await expect(source.getReport(row.runId,{},signal,"3")).rejects.toThrow();
  } finally {await source.close();}
});

// T6 already protects execution identity and an HTTP 200 empty body; retain those inherited boundaries.
it.each(["execution", "empty", "gone"])("refuses an online report with inherited %s failure", async kind => {
  const f = await onlineFixture(); roots.push(f.home); const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps }); const signal = new AbortController().signal;
  try {
    const page = await source.listRuns("3", {}, signal);
    if (kind === "execution") f.report.executionId = "101";
    else if (kind === "empty") f.emptyReport(); else f.reportStatus(410);
    await expect(source.getReport(page.items[0]!.runId, {}, signal)).rejects.toThrow();
    expect(f.requests.filter(request => !request.url.endsWith("/auth/login")).every(request => request.method === "GET")).toBe(true);
  } finally { await source.close(); }
});

// A changed archive set invalidates its cursor even when project definitions remain unchanged.
it("rejects a local archive cursor after the archive set changes", async () => {
  const f = await fixture(); f.save("a.json"); f.save("b.json"); const signal = new AbortController().signal;
  try {
    const page = await f.source.listRuns(pid, { limit: 1 }, signal); f.save("c.json");
    await expect(f.source.listRuns(pid, { limit: 1, cursor: page.nextCursor }, signal)).rejects.toThrow(/cursor/);
  } finally { await f.source.close(); }
});
// Counting only .json files still permits unbounded directory enumeration.
it("bounds archive directory enumeration including nonreport entries", async () => {
  const f = await fixture();
  for (let index = 0; index < 1001; index++) writeFileSync(join(f.directory, `nonreport-${index}.txt`), "");
  try { await expect(f.source.listRuns(pid, {}, new AbortController().signal)).rejects.toThrow(/报告.*数量|目录.*预算/); }
  finally { await f.source.close(); }
});
// A valid new execution body must not reuse an opaque ID issued for an earlier execution.
it("rejects an online report when the captured job execution is replaced", async () => {
  const f = await onlineFixture(); roots.push(f.home); const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps }); const signal = new AbortController().signal;
  try {
    const page = await source.listRuns("3", {}, signal);
    f.job.executionId = "101"; f.job.task.executionId = "101"; f.report.executionId = "101";
    await expect(source.getReport(page.items[0]!.runId, {}, signal)).rejects.toThrow(/execution.*binding|来源/);
  } finally { await source.close(); }
});

it("rejects an online native report whose archived execution definition is unowned", async () => {
  const f = await onlineFixture(); roots.push(f.home); const source = await createMcpSource({ onlineProfile: "online-member", ...f.deps }); const signal = new AbortController().signal;
  try {
    const page = await source.listRuns("3", {}, signal); f.report.output.result.executionIdentity.definitionRevision = "different-definition";
    await expect(source.getReport(page.items[0]!.runId, {}, signal)).rejects.toThrow(/report.*unowned|归属/);
  } finally { await source.close(); }
});
it("only prints safe numeric status evidence alongside the assertion code",()=>{
  const text=textDetail({items:[{assertion:{code:"ASSERTION_FAILED"},evidence:{assertionTarget:"status",expected:409,actual:200}},
    {assertion:{code:"PRIVATE_CODE"},evidence:{assertionTarget:"body",expected:403,actual:"PRIVATE_VALUE"}}]});
  expect(text).toMatch(/ASSERTION_FAILED.*预期 409.*实际 200/);
  expect(text).not.toMatch(/PRIVATE|403/);
});
