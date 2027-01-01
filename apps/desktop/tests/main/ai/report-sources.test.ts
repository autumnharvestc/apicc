import { afterEach, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync, realpathSync, symlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { createDebugHistoryStore, createDebugHistoryOwnerKey, createProjectSnapshot, prepareDebugExecution, failedDebugResult, prepareAiContext, encodeContractProjectFiles, createEvidenceBudget, type RunResult, type ApiRequest } from "@apitern/core";
import { createSession } from "../../../src/main/session.js";
import { createDesktopAiSources, type DesktopAiSourceOptions } from "../../../src/main/ai/sources.js";
import { writeStressRunScope } from "../../../src/main/runs.js";
import { aiReportDigest } from "../../../src/shared/ai/reportDigest.js";
import { createOnlineSession } from "../../../src/main/online/session.js";
import { createOnlineClient } from "../../../src/main/online/client.js";
import { createOnlineExecutionHost } from "../../../src/main/online/execution.js";
import { createDesktopDebugHistoryStore } from "../../../src/main/debugHistory.js";
import { createOnlineDebugHistory } from "../../../src/main/online/debugHistory.js";
import { IDS, makeWorkspace, persistWorkspace } from "../helpers/contract-assets.js";
import { stressV2Report } from "../../helpers/stressV2.js";
import type { AiPrepareInput, AiReportRef } from "../../../src/shared/ai/contract.js";
const dirs: string[] = [];
function directory() { const root = mkdtempSync(join(tmpdir(), "apicc-t9-reports-")); dirs.push(root); return root; }
afterEach(() => { for (const root of dirs.splice(0)) rmSync(root, { recursive: true, force: true }); });
const project = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
const locator = { ...project, collectionId: IDS.collectionOne, folderIds: [], apiId: IDS.sharedApi };
const signal = () => new AbortController().signal;
it.each(["local","agent"] as const)("rechecks online %s stress metadata on both sides before and after comparison",async kind=>{
  const asset=makeWorkspace().groups[0]!.projects[0]!;
  const context={serverId:"https://control.test/api/v1",ownerId:"7",scope:{workspaceId:"11",groupId:"22",projectId:"33"}};
  const location=kind==="agent"?{kind,agentId:"5"} as const:{kind} as const;
  const runtime={coreBuildId:"a".repeat(64),scriptApiId:"b".repeat(64),nodeVersion:"22.19.0",v8Version:"12.4",runtimeCompatibilityId:"compatible"};
  let workers=1, omitMetadata=false, agentId="5", foreign=false, generation=1, extraFailures=3;
  const online={captureExecution:()=>({serverId:context.serverId,userId:context.ownerId,generation,
    assertCurrent(){if(this.generation!==generation)throw Error("session-changed");}})};
  const onlineExecution={async handle({operation,runId}:{operation:string;runId:string}) {
    if(operation==="assets")return {project:asset,assets:{version:"1",manifestHash:"a".repeat(64)}};
    const workerCount=runId==="98"?workers:1, processes=workerCount===1?1:workerCount+1;
    if(operation==="report"){
      const result={...stressV2Report(),projectId:asset.id,runId,environmentFingerprint:"c".repeat(64),
        failureEvidence:Array.from({length:runId==="98"?extraFailures:3},()=>({
          identity:{projectId:asset.id,definitionRevision:"revision"},state:"collected",truncated:false,
          scriptDiagnostics:"not-collected",response:{status:503},
        }))};
      const identity=kind==="agent"?{executionId:runId}:{runId,...(!omitMetadata?{localStress:{workerCount,processBudget:processes,runtime}}:{})};
      return {...identity,output:{kind:"stress",result}};
    }
    if(operation!=="status" || kind!=="agent")throw Error("unexpected operation "+operation);
    const reservation={jobs:1,processes,vus:1,requestConcurrency:1,maxRps:null,metricMemoryBytes:256};
    return {jobId:runId,executionId:runId,agentId:"5",reportState:"archived",
      task:{contractProjectId:foreign?"other":asset.id,jobId:runId,executionId:runId,scope:context.scope},
      stressMetadata:omitMetadata?undefined:{workerCount,processes,location:{kind,agentId},executor:{id:agentId,name:"agent"},
        resources:{effective:reservation,requested:reservation},runtime,status:{preparation:"ready",execution:"finished",upload:"complete"},contentionHints:[]}};
  }};
  const sources=createDesktopAiSources({session:createSession(),online,onlineExecution} as unknown as DesktopAiSourceOptions);
  const ref=(runId:string)=>({kind:"online" as const,location,runId});
  const request:AiPrepareInput={ selection:{source:{kind:"online",context},editGeneration:1,
    business:{purpose:"report-analysis",report:ref("99"),baseline:ref("98")}},bodySelection:[]};
  const owner={};
  const captured=await sources.capture(request,signal(),owner);
  expect(view(captured).evidence.find(f=>f.kind==="comparison")?.value).toMatchObject({directlyComparable:true});
  // Reopening settings, switching a model and editing the instruction all
  // recapture the same facts. A selection that spans multiple pages stays
  // exact, while the source binding and authorisation are always fresh.
  const original=view(captured);
  expect(original.evidence.length).toBeGreaterThan(20);
  const selected=original.evidence.filter((e,index)=>index%2===0||e.kind==="comparison");
  const narrowed={...request,evidenceSelection:selected.map(e=>e.id)};
  for (const changes of [{},{modelProfileId:"once"},{instruction:"Only compare requests."}]) {
    const next=await sources.capture({...narrowed,...changes},signal(),owner);
    expect(next.source.bindingId).not.toBe(captured.source.bindingId);
    expect(view(next).evidence).toEqual(selected);
  }
  for(const reason of ["different-window","baseline-changed","re-login"]){
    if(reason==="baseline-changed")extraFailures++;
    if(reason==="re-login")generation++;
    const next=await sources.capture(narrowed,signal(),reason==="different-window"?{}:owner);
    expect(()=>view(next)).toThrow(/evidence-selection-unavailable/);
    // Reestablish the original pair, including after changing only the baseline.
    extraFailures=3;
    const reacquired=view(await sources.capture(request,signal(),owner));
    narrowed.evidenceSelection=reacquired.evidence.filter((_,index)=>index%2===0).map(e=>e.id);
  }
  await expect(captured.assertCurrent(signal())).rejects.toThrow(/session-changed/);
  const current=await sources.capture(request,signal(),owner);
  await current.assertCurrent(signal());
  workers=2;
  await expect(current.assertCurrent(signal())).rejects.toThrow(/report-changed/);
  await expect(sources.capture(request,signal())).rejects.toThrow(/comparison-unavailable/);
  workers=1;omitMetadata=true;
  await expect(sources.capture(request,signal())).rejects.toThrow(/comparison-unavailable/);
  // Missing metadata disables comparisons, never the standalone report.
  expect(view(await sources.capture({...request,selection:{...request.selection,business:{purpose:"report-analysis",report:ref("99")}}},signal()))
    .evidence.some(f=>f.kind==="stress-requests")).toBe(true);
  if(kind==="agent"){
    omitMetadata=false;agentId="6";
    await expect(sources.capture(request,signal())).rejects.toThrow(/comparison-unavailable/);
    agentId="5";foreign=true;
    await expect(sources.capture(request,signal())).rejects.toThrow(/comparison-unavailable/);
  }
});
const input = (report: AiReportRef, baseline?: AiReportRef): AiPrepareInput => ({ selection: { source: { kind: "local", project }, editGeneration: 1, business: { purpose: "report-analysis", report, baseline } }, bodySelection: [] });
async function local() { const root = directory(), session = createSession(); await persistWorkspace(root, makeWorkspace()); await session.open(root); return { root, session }; }
function view(c: Awaited<ReturnType<ReturnType<typeof createDesktopAiSources>["capture"]>>) { return prepareAiContext({ ...c.business, snapshot: c.snapshot, context: c.snapshot.context, source: c.source, bodySelection: [] }); }
it("native debug uses the real owned history partition, preserves host failure facts and refuses foreign or changed records", async () => {
  const f = await local(), history = createDebugHistoryStore({ root: directory() }), snapshot = createProjectSnapshot(f.session.locateProject(project)!.project);
  const owner = { sourceKind: "asset" as const, mode: "request" as const, locator };
  const plan = prepareDebugExecution(snapshot, { mode: "request", locator, request: structuredClone(snapshot.project.collections[0]!.apis[0]!.contract.request) as ApiRequest, parameters: {}, fields: [] });
  const native = { ...failedDebugResult(plan, "host-failure", "2026-10-31T00:00:00Z", new Error("transport unavailable"), { failureKind: "config", projectionReliable: true }), warnings: ["native warning"] };
  const record = (await history.append(native, { ownerKey: createDebugHistoryOwnerKey(realpathSync(f.root), owner) }))!;
  const sources = createDesktopAiSources({ session: f.session, readDebugHistory: history.getOwned });
  const ref = { kind: "debug" as const, historyId: record.historyId, owner };
  const captured = await sources.capture(input(ref), signal());
  expect(view(captured).evidence).toEqual(expect.arrayContaining([expect.objectContaining({ value: expect.objectContaining({ failureKind: "config", error: expect.stringContaining("transport unavailable") }) }), expect.objectContaining({ value: ["native warning"] })]));
  await expect(sources.capture(input({ ...ref, owner: { ...owner, locator: { ...locator, groupId: IDS.groupTwo } } }), signal())).rejects.toThrow();
  await history.delete(record.historyId); await expect(captured.assertCurrent(signal())).rejects.toThrow();
});
it("native stress requires full scope and real contained report plus sidecar, and detects changed bytes", async () => {
  const f = await local(), runs = join(f.root, ".apicc", "runs"); mkdirSync(runs, { recursive: true });
  const report = { ...stressV2Report(), projectId: project.projectId }; const file = "stress-candidate.json";
  writeFileSync(join(runs, file), JSON.stringify(report)); writeStressRunScope(f.root, file, project);
  const sources = createDesktopAiSources({ session: f.session }), captured = await sources.capture(input({ kind: "stress", file }), signal());
  expect(view(captured).source.report?.formatVersion).toBe(2);
  await expect(sources.capture({ ...input({ kind: "stress", file }), selection: { ...input({ kind: "stress", file }).selection, source: { kind: "local", project: { workspaceId: IDS.workspace, groupId: IDS.groupTwo, projectId: IDS.projectTwo } } } }, signal())).rejects.toThrow();
  writeFileSync(join(runs, file), JSON.stringify({ ...report, runId: "10000000-0000-4000-8000-000000000002" })); writeStressRunScope(f.root, file, project);
  await expect(captured.assertCurrent(signal())).rejects.toThrow();
  const outside = directory(); renameSync(runs, join(outside, "moved")); symlinkSync(join(outside, "moved"), runs, "junction");
  await expect(sources.capture(input({ kind: "stress", file }), signal())).rejects.toThrow();
});
const baselineEnvironment = "a".repeat(64);
async function captureStressPair(candidateEnvironment: string | undefined) {
  const f = await local(), runs = join(f.root, ".apicc", "runs"); mkdirSync(runs, { recursive: true });
  for (const [index, file] of ["stress-base.json", "stress-next.json"].entries()) {
    const report = { ...stressV2Report(), projectId: project.projectId, runId: `10000000-0000-4000-8000-00000000000${index + 1}`,
      environmentFingerprint: index === 0 ? baselineEnvironment : candidateEnvironment };
    writeFileSync(join(runs, file), JSON.stringify(report));
    writeStressRunScope(f.root, file, project);
  }
  const sources = createDesktopAiSources({ session: f.session }), captured = await sources.capture(input({ kind: "stress", file: "stress-next.json" }, { kind: "stress", file: "stress-base.json" }), signal());
  return { runs, captured };
}
it("stress comparison loads both owned reports and retains their separate opaque identities", async () => {
  const { runs, captured } = await captureStressPair(baselineEnvironment);
  expect(view(captured).source.comparison).toMatchObject({ baseline: { reportId: expect.any(String) }, candidate: { reportId: expect.any(String) } });
  expect(captured.business.purpose === "report-analysis" && captured.business.comparison?.baselineReportId).not.toBe(captured.business.purpose === "report-analysis" && captured.business.reportId);
  writeFileSync(join(runs, "stress-base.json.scope"), "{}"); await expect(captured.assertCurrent(signal())).rejects.toThrow(/ai-report-unattributable/);
});
it.each([["missing", undefined], ["different", "b".repeat(64)]] as const)("refuses AI comparison with a %s environment fingerprint", async (_, fingerprint) => {
  const { captured } = await captureStressPair(fingerprint);
  expect(() => view(captured)).toThrow("comparison-unavailable");
});
it.each(["report", "scope"] as const)("bounds actual native stress %s reads with the existing Core report byte budget", async kind => {
  const f = await local(), runs = join(f.root, ".apicc", "runs"); mkdirSync(runs, { recursive: true });
  const file = "stress-large.json", path = join(runs, file); writeFileSync(path, JSON.stringify({ ...stressV2Report(), projectId: project.projectId }));
  if (kind === "report") appendFileSync(path, " ".repeat(createEvidenceBudget().reportBytes));
  writeStressRunScope(f.root, file, project);
  if (kind === "scope") appendFileSync(`${path}.scope`, " ".repeat(createEvidenceBudget().reportBytes));
  const sources = createDesktopAiSources({ session: f.session }); await expect(sources.capture(input({ kind: "stress", file }), signal())).rejects.toThrow(/归属|capacity|limit/);
});
it("observation consumes only the selected owner's native case evidence and rejects a different case or non-run report", async () => {
  const f = await local(), sources = createDesktopAiSources({ session: f.session }), owner = {};
  const target = { ...locator, caseId: IDS.sharedCase, scope: "blue" }, snapshot = createProjectSnapshot(f.session.locateProject(project)!.project);
  const run: RunResult = { collectionId: IDS.collectionOne, collectionName: "observed", projectId: project.projectId, definitionRevision: snapshot.definitionRevision, startedAt: "2026-10-31T00:00:00Z", finishedAt: "2026-10-31T00:00:01Z", total: 1, passed: 0, failed: 1, cases: [{ apiId: target.apiId, apiName: "api", caseId: target.caseId, caseName: "blue", locator: target, passed: false, durationMs: 2, assertions: [], evidence: { identity: { projectId: project.projectId, definitionRevision: snapshot.definitionRevision, locator: target }, state: "collected", scriptDiagnostics: "not-collected", truncated: false, response: { status: 503, headers: { text: "", truncated: false }, body: { text: "private unselected body", truncated: false } } } }] };
  await sources.rememberReport(owner, f.session.captureDraftWriteContext(), project, run, run);
  const ref = { kind: "current" as const, expectedReportDigest: await aiReportDigest(run) };
  const request: AiPrepareInput = { selection: { source: { kind: "local", project }, editGeneration: 1, business: { purpose: "assertion-suggestion", target, basis: { kind: "observation", report: ref, caseIndex: 0 } } }, bodySelection: [] };
  const captured = await sources.capture(request, signal(), owner); expect(view(captured).source.observation?.caseIndex).toBe(0); expect(JSON.stringify(view(captured))).not.toContain("private unselected body");
  await expect(sources.capture(request, signal(), {})).rejects.toThrow();
  const wrong = structuredClone(request); if (wrong.selection.business.purpose === "assertion-suggestion") wrong.selection.business.target.scope = "green";
  await expect(Promise.resolve().then(async () => view(await sources.capture(wrong, signal(), owner)))).rejects.toThrow(/evidence-target/);
  const runs = join(f.root, ".apicc", "runs"); mkdirSync(runs, { recursive: true }); writeFileSync(join(runs, "stress.json"), JSON.stringify({ ...stressV2Report(), projectId: project.projectId })); writeStressRunScope(f.root, "stress.json", project);
  const nonRun = structuredClone(request); if (nonRun.selection.business.purpose === "assertion-suggestion" && nonRun.selection.business.basis.kind === "observation") nonRun.selection.business.basis.report = { kind: "stress", file: "stress.json" };
  await expect(sources.capture(nonRun, signal(), owner)).rejects.toThrow(/observation-unavailable/);
  sources.clearOwner(owner); await sources.rememberReport(owner, f.session.captureDraftWriteContext(), project, run, run); await expect(sources.capture(request, signal(), owner)).rejects.toThrow();
});
it("online native report uses the same authorized member handle, checks scope/execution, cancels report reads and rejects account changes", async () => {
  const assetProject = makeWorkspace().groups[0]!.projects[0]!, context = { serverId: "https://control.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
  const files = [...encodeContractProjectFiles(assetProject).files].map(([path, content]) => ({ path, content, version: "1", hash: createHash("sha256").update(content).digest("hex"), size: Buffer.byteLength(content) }));
  const run = { collectionId: IDS.collectionOne, collectionName: "online", projectId: project.projectId, startedAt: "2026-10-31T00:00:00Z", finishedAt: "2026-10-31T00:00:01Z", total: 0, passed: 0, failed: 0, cases: [] };
  let executionId = "100", badScope = false, block = false, noOutput = false, entered!: () => void, release!: () => void, reportSignal: AbortSignal | undefined;
  const waiting = new Promise<void>(r => { entered = r; }), gate = new Promise<void>(r => { release = r; });
  const transport: typeof fetch = async (url, init) => {
    const path = String(url);
    if (path.endsWith("/auth/login")) return Response.json({ token: "member-token", expiresAt: "2027-01-01T00:00:00Z", user: { id: "7", username: "member", displayName: "Member", role: "USER", disabled: false } });
    if (path.endsWith("/auth/logout")) return Response.json({ ok: true });
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer member-token");
    if (path.endsWith("/assets")) return Response.json({ ...context.scope, format: "contract-files-v1", contractProjectId: assetProject.id, version: "1", manifestHash: "a".repeat(64), files });
    if (path.endsWith("/jobs/99")) return Response.json({ jobId: "99", executionId: "100", agentId: "5", state: "ended", cancelState: "none", executionReleased: true, reportState: "archived", task: { protocolVersion: 1, jobId: "99", executionId: "100", scope: { ...context.scope, ...(badScope ? { groupId: "999" } : {}) }, submittedByUserId: "7", contractProjectId: assetProject.id, snapshotId: "66", manifestHash: "a".repeat(64), target: { kind: "suite", suiteId: "00000000-0000-4000-8000-000000009002", allowDraft: false }, policyVersion: "0", requiredCoreBuildId: "b".repeat(64), scriptPlanDigest: "c".repeat(64), executionProfile: "no-script", runtimeCompatibilityId: "recorded-runtime", dispatchKind: "dedicated-task", requiredCapabilities: ["task:suite"] } });
    expect(path).toBe("https://control.test/api/v1/jobs/99/report");
    if (block) { reportSignal = init?.signal ?? undefined; entered(); await gate; }
    return Response.json({ executionId, verdict: "passed", ...(noOutput ? {} : { output: { kind: "suite", result: run } }) });
  };
  const online = createOnlineSession({ createClient: (baseUrl, hooks) => createOnlineClient({ baseUrl, fetch: transport, onUnauthorized: hooks.onUnauthorized }), tokenStore: { save() {}, load() { return null; }, clear() {} } });
  await online.login({ baseUrl: "https://control.test", username: "member", password: "synthetic" }); online.openWorkspace({ workspaceId: "11", name: "Workspace", myRole: "EDITOR" });
  const historyStore = createDesktopDebugHistoryStore({ privateRoot: directory() });
  const history = createOnlineDebugHistory(() => historyStore);
  const host = createOnlineExecutionHost({ session: online, fetch: transport, debugHistory: () => historyStore }), sources = createDesktopAiSources({ session: createSession(), online, onlineExecution: host });
  const request: AiPrepareInput = { selection: { source: { kind: "online", context }, editGeneration: 1, business: { purpose: "report-analysis", report: { kind: "online", runId: "99", location: { kind: "agent", agentId: "5" } } } }, bodySelection: [] };
  try {
    const where = { ...locator, workspaceId: "11", groupId: "22" };
    const snapshot = createProjectSnapshot(assetProject);
    const plan = prepareDebugExecution(snapshot, { mode: "request", locator: where, request: structuredClone(assetProject.collections[0]!.apis[0]!.contract.request), parameters: {}, fields: [] });
    await history.remember(context, failedDebugResult(plan, crypto.randomUUID(), "2026-10-31T00:00:00Z", new Error("fixture issue"), { failureKind: "config", projectionReliable: true }));
    const row = (await history.list(context, where)).items[0]!;
    const debug = (apiId: string): AiPrepareInput => ({ ...request, selection: { ...request.selection, business: { purpose: "report-analysis",
      report: { kind: "debug", historyId: row.historyId, owner: { sourceKind: "asset", mode: "request", locator: { ...where, apiId } } } } } });
    const prior = await sources.capture(debug(where.apiId), signal());
    expect(view(prior).evidence.some(item => item.kind === "debug-failure")).toBe(true);
    await expect(sources.capture(debug(crypto.randomUUID()), signal())).rejects.toThrow();
    await historyStore.delete(row.historyId);
    await expect(prior.assertCurrent(signal())).rejects.toThrow();
    const captured = await sources.capture(request, signal()); expect(view(captured).source.report?.summary).toMatchObject({ total: 0 });
    executionId = "101"; await expect(captured.assertCurrent(signal())).rejects.toThrow(); executionId = "100";
    badScope = true; await expect(sources.capture(request, signal())).rejects.toThrow(); badScope = false;
    noOutput = true; await expect(sources.capture(request, signal())).rejects.toThrow(); noOutput = false;
    const abort = new AbortController(); block = true; const pending = sources.capture(request, abort.signal).catch(e => e); await waiting; abort.abort(); const aborted = reportSignal?.aborted; release(); expect(await pending).toBeInstanceOf(Error); expect(aborted).toBe(true);
    online.logout(); await expect(captured.assertCurrent(signal())).rejects.toThrow();
  } finally { release?.(); await host.close(); }
});
