import { describe, expect, it } from "vitest";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { ONLINE_EXECUTION_CACHE_SETTINGS_KEY } from '../../../src/renderer/src/stores/onlineExecutionCachePreferences.js';
import type { OnlineExecutionContext, OnlineJob, OnlineLocalResult, OnlineProjectView, FullOnlineJob } from "../../../src/shared/online/execution.js";
import { ApiRequestSchema, DebugInvocationSchema, ContractWorkspaceSchema, StressPlanSchema } from '@apicc/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { defaultPolicyConfig } from '@apicc/execution/contract';
import { OnlineLocalResultSchema, type OnlineExecutionInput } from '../../../src/shared/online/execution.js';
import { stressV2Report } from '../../helpers/stressV2.js';
const context: OnlineExecutionContext = { serverId: "https://control.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
const workflowId = '00000000-0000-4000-8000-000000000091';
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function localResult(runId: string): OnlineLocalResult { return { location: { kind: 'local' }, runId, snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded-local-runtime', scriptTimeoutMs: 3000, output: { kind: 'failure', targetKind: 'workflow', error: 'Safe preparation failure', result: { collectionId: '', collectionName: 'workflow', startedAt: '2026-10-26T16:00:00.000Z', finishedAt: '2026-10-26T16:00:00.001Z', total: 0, passed: 0, failed: 1, cases: [] } } }; }
function activateRun(store: ReturnType<typeof createOnlineExecutionStore>) { store.activate(context); store.setVisible(true); store.view = { project: null, problems: [], assets: { ...context.scope, format: 'contract-files-v1', contractProjectId: '00000000-0000-4000-8000-000000000018', version: '1', manifestHash: 'a'.repeat(64), files: [] } }; }
function job(jobId: string, executionId: string): FullOnlineJob { return { jobId, executionId, agentId: '5', state: 'ended', cancelState: 'none', executionReleased: true, reportState: 'archived', task: { protocolVersion: 1, jobId, executionId, scope: context.scope, submittedByUserId: '7', contractProjectId: '00000000-0000-4000-8000-000000000018', snapshotId: '66', manifestHash: 'a'.repeat(64), target: { kind: 'workflow', workflowId }, policyVersion: '0', requiredCoreBuildId: 'b'.repeat(64), scriptPlanDigest: 'c'.repeat(64), executionProfile: 'no-script', runtimeCompatibilityId: 'recorded-agent-runtime', dispatchKind: 'dedicated-task', requiredCapabilities: ['task:workflow'] } }; }
it("keeps just the fixed versions still bound by paths and reports preflight rejection without adding history", async () => {
  const store = createOnlineExecutionStore({ onlineExecution: async () => ({kind:"not-submitted",reason:"attachment-unavailable",paths:["used.csv"]}) }, {storage:null});
  activateRun(store);
  try {
    const file = { refId:"old",version:"1",hash:"a".repeat(64) };
    const next = { refId:"new",version:"2",hash:"b".repeat(64) };
    store.materialMetadata = { credentials:[], attachments:[file,next].map(row=>({...row,size:1,kind:"file"})) };
    store.bindAttachment("used.csv","old"); store.bindAttachment("alias.csv","old");
    store.bindAttachment("used.csv","new");
    expect(store.materials.attachments).toEqual(expect.arrayContaining([file,next]));
    store.bindAttachment("alias.csv","new");
    expect(store.materials.attachments).toEqual([next]);
    await expect(store.run({kind:"workflow",workflowId})).rejects.toThrow("used.csv");
    expect(store.submissions).toEqual([]);
    store.activate({...context,ownerId:"8"});
    expect(store.materialMetadata).toBeNull();
    expect(store.materials.attachments).toEqual([]);
  } finally { store.setVisible(false); }
});
it("keeps a one-run override out of the saved defaults and clears it when a run starts", async () => {
  const original={refId:"rows",version:"1",hash:"b".repeat(64)};
  const current={refId:"new",version:"2",hash:"c".repeat(64)};
  const defaults={version:"5",attachmentPaths:{"case.csv":original}};
  const submitted: unknown[]=[];
  const store=createOnlineExecutionStore({onlineExecution:async input=>{
    if (input.operation==="materials") return {credentials:[],attachments:[original,current].map(row=>({...row,kind:"file",size:1})),capabilities:["task.execute","material.read","attachment.manage"],defaults};
    if (input.operation==="run") {submitted.push(input.materials); return localResult(input.runId);}
    throw Error("unexpected write");
  }},{storage:null});
  activateRun(store);
  try {
    await store.reloadMaterials();
    expect(store.materials.attachments).toEqual([original]);
    store.bindAttachment("case.csv","new");
    await store.reloadMaterials();
    await store.run({kind:"workflow",workflowId});
    expect(submitted).toEqual([expect.objectContaining({attachments:[current]})]);
    expect(store.materials.attachments).toEqual([original]);
    store.bindAttachment("case.csv","new");
    store.activate({...context,ownerId:"8"});
    expect(store.materials.attachments).toEqual([]);
  } finally {store.setVisible(false);}
});
it("keeps a running peer stoppable and protects the plan when the primary is done and off page", async () => {
  const first = job("91","101");
  const second = { ...job("92","102"), agentId: "6", state: "running" as const, canCancel: true, executionReleased: false };
  const store = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error("HTTP 403"); } }, { storage: null });
  activateRun(store);
  const plan = { id: "saved", name: "plan", formatVersion: 1 as const, updatedAt: 0, plan: stressV2Report().plan };
  const receipt = { context, runId:"group", submittedAt:"", target:{kind:"stress" as const,stressPlanId:"saved"},
    location:{kind:"agent" as const,agentId:"5"}, pending:false, job:first, fleetJobs:[first,second], error:"" };
  store.submissions = [receipt];
  expect(store.stressPlanActive(plan)).toBe(true);
  expect(store.cancellableStressJob(receipt)?.jobId).toBe("92");
  await expect(store.readStressBatch("91")).rejects.toThrow();
  expect(store.submissions[0]?.fleetJobs).toBeUndefined();
  expect(store.historyRestriction).toBeTruthy();
  store.setVisible(false);
});
it("recognizes a live shard of the saved plan from history after reopening a project", () => {
  const store = createOnlineExecutionStore({ onlineExecution: async () => [] }, { storage: null });
  activateRun(store);
  const original = StressPlanSchema.parse({ formatVersion: 1, target: {kind:"workflow", workflowId:"flow"}, maxVus:5,
    load:{kind:"constant-vus",vus:4}, termination:{maxIterations:7}, maxRequestConcurrency:6, maxRps:9 });
  const plan = { id: "saved", name: "plan", formatVersion: 1 as const, updatedAt: 0, plan: original };
  const peer = job("92","102");
  peer.state="running"; peer.executionReleased=false;
  peer.task.target={kind:"stress",plan:{...original,partition:{id:workflowId,index:1,count:2},
    maxVus:2,load:{kind:"constant-vus",vus:2},termination:{maxIterations:3},maxRequestConcurrency:3,maxRps:4}};
  store.jobs = [peer];
  expect(store.stressPlanActive(plan)).toBe(true);
  expect(store.stressPlanActive({...plan,plan:{...original,termination:{maxIterations:9}}})).toBe(false);
  store.setVisible(false);
});
describe("online project update ownership", () => {
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const projectView = (version: string, name: string): OnlineProjectView => ({
    project: { ...structuredClone(project), name }, problems: [],
    assets: { ...context.scope, format: "contract-files-v1", contractProjectId: project.id, version, manifestHash: "a".repeat(64), files: [] },
  });
  it("coalesces reads, pins the reviewed version, and requests execution from the last complete applied version", async () => {
    let revision = projectView("1", "Initial project"), reads = 0;
    const executionVersions: string[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "assets") { reads++; return revision; }
      if (input.operation === "run") { executionVersions.push(input.expectedVersion); return localResult(input.runId); }
      throw new Error("Unexpected operation");
    } }, { storage: null });
    store.activate(context); store.setVisible(true);
    await store.checkForUpdates();
    revision = projectView("2", "Review this project");
    expect(await Promise.all([store.checkForUpdates(), store.checkForUpdates(), store.checkForUpdates()])).toEqual([true, true, true]);
    expect(reads).toBe(2);
    expect(store.project?.name).toBe("Initial project");
    store.openUpdatePreview();
    expect(store.updatePreview).toMatchObject({ version: "2", changes: [{ asset: "project", kind: "modified", name: "Review this project" }] });
    revision = projectView("3", "Newer project");
    await store.checkForUpdates();
    await store.run({ kind: "workflow", workflowId });
    expect(store.applyUpdatePreview()).toBe(true);
    expect(store.project?.name).toBe("Review this project");
    expect(store.hasProjectUpdates).toBe(true);
    await store.run({ kind: "workflow", workflowId });
    expect(executionVersions).toEqual(["1", "2"]);
    store.setVisible(false);
  });
  it("keeps an unresolved save fenced after a verification permission error", async () => {
    const initial = projectView("1", project.name);
    const workflow = { executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: workflowId, name: "Saved while response was lost", status: "draft" as const, nodes: [], edges: [] };
    const fixed = { ...initial, project: { ...initial.project!, workflows: [...initial.project!.workflows, workflow] },
      assets: { ...initial.assets, version: "2" } };
    const calls: Array<Extract<OnlineExecutionInput, { operation: "saveAssetEdit" }>> = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation !== "saveAssetEdit") throw new Error("Unexpected operation");
      calls.push(input);
      if (!input.verifyOnly) return { status: "unknown" };
      if (calls.length === 2) return { status: "rejected", reason: "authorization" };
      return { status: "saved", disposition: "recovered", view: fixed };
    } }, { storage: null });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    const save = () => store.saveAssetEdit({ kind: "workflow-create", workflow }, initial.project!, "workflow-create", workflow.name);
    expect(await save()).toBeNull();
    expect(await store.verifyAssetSave()).toBeNull();
    expect(store.saveFeedback).toMatchObject({ status: "unknown", reason: "authorization" });
    expect(await save()).toBeNull();
    expect(calls).toHaveLength(2);
    expect(await store.verifyAssetSave()).toMatchObject({ assets: { version: "2" } });
    expect(calls.map(row => [row.intentId, row.verifyOnly])).toEqual([[calls[0]?.intentId, undefined], [calls[0]?.intentId, true], [calls[0]?.intentId, true]]);
    store.setVisible(false);
  });
  it("leaves the previous readable snapshot visible for a malformed version and parks it when access is withdrawn", async () => {
    const initial = projectView("1", project.name);
    let denied = false;
    const store = createOnlineExecutionStore({ onlineExecution: async () => {
      if (denied) throw new Error("online-project-access-lost");
      return { ...initial, project: null, problems: ["broken asset"], assets: { ...initial.assets, version: "2" } };
    } }, { storage: null });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    expect(await store.checkForUpdates()).toBe(false);
    expect(store.projectReadIssue).toBe("online-project-content-unavailable");
    expect(store.view?.assets.version).toBe("1");
    denied = true;
    expect(await store.checkForUpdates()).toBe(false);
    expect(store.projectReadIssue).toBe("online-project-access-lost");
    expect(store.project).toBeNull();
    expect(store.view).toBeNull();
  });
  it("distinguishes inaccessible removed projects from a connection problem", async () => {
    const store = createOnlineExecutionStore({onlineExecution:async()=>{throw Error("online-project-gone")}}, {storage:null});
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context,projectView("1",project.name));
    expect(await store.checkForUpdates()).toBe(false);
    expect(store.projectReadIssue).toBe("online-project-gone");
    expect(store.view).toBeNull();
    expect(store.projectAccessLost).toBe(true);
  });
  it("keeps execution errors intact while an unreadable project response is retried", async () => {
    const initial = projectView("1", project.name);
    let result: unknown = { unexpected: "protocol detail must stay out of execution errors" };
    const store = createOnlineExecutionStore({ onlineExecution: async () => result }, { storage: null });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    store.error = "report-unavailable";

    expect(await store.checkForUpdates()).toBe(false);
    expect(store.projectReadIssue).toBe("online-project-content-unavailable");
    expect(store.error).toBe("report-unavailable");
    expect(store.view?.assets.version).toBe("1");

    result = projectView("2", project.name);
    expect(await store.checkForUpdates()).toBe(true);
    expect(store.projectReadIssue).toBe("");
    expect(store.error).toBe("report-unavailable");
  });
});
describe("F8 inactive execution cache", () => {
  const at = (id: number): OnlineExecutionContext => ({ ...context, scope: { ...context.scope, projectId: String(id) } });
  function activateAt(store: ReturnType<typeof createOnlineExecutionStore>, selected: OnlineExecutionContext) {
    store.activate(selected); store.setVisible(true);
    store.view = { project: null, problems: [], assets: { ...selected.scope, format: 'contract-files-v1', contractProjectId: '00000000-0000-4000-8000-000000000018', version: '1', manifestHash: 'a'.repeat(64), files: [] } };
  }
  it("F8 evicts the oldest safe context after the default twenty inactive contexts", () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error('No requests expected'); } });
    for (let id = 1; id <= 22; id++) { store.activate(at(id)); store.selectLocation({ kind: 'agent', agentId: '5' }); }
    store.activate(at(1));
    expect(store.location).toEqual({ kind: 'local' });
    store.activate(at(21));
    expect(store.location).toEqual({ kind: 'agent', agentId: '5' });
  });
  it("F8 expires idle selections before revisiting them using the monotonic clock", () => {
    let now = 0;
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] }, { now: () => now });
    store.activate(at(1)); store.selectLocation({ kind: 'agent', agentId: '5' }); store.environmentId = '00000000-0000-4000-8000-000000000019';
    store.activate(at(2)); now = 31 * 60_000;
    store.activate(at(1));
    expect(store.location).toEqual({ kind: 'local' }); expect(store.environmentId).toBeUndefined();
  });
  it("F8 releases a safe inactive result above the configured serialized payload budget", async () => {
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation !== 'run') throw new Error('Unexpected operation');
      const result = localResult(input.runId); if (result.output.kind === 'failure') result.output.result.warnings = ['x'.repeat(1_100_000)];
      return result;
    } }, { preferences: { maxInactiveContexts: 20, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 }, storage: null });
    try {
      activateAt(store, at(1)); await store.run({ kind: 'workflow', workflowId });
      expect(store.localResult).not.toBeNull(); store.activate(at(2)); store.activate(at(1));
      expect(store.localResult).toBeNull(); expect(store.resultSelection).toBeNull();
    } finally { store.setVisible(false); }
  });
  it("F8 protects a local RPC across switches and permits eviction only after real settlement", async () => {
    const response = deferred<unknown>(); let runId = '';
    const store = createOnlineExecutionStore({ onlineExecution: async input => { if (input.operation !== 'run') throw new Error('Unexpected operation'); runId = input.runId; return response.promise; } },
      { preferences: { maxInactiveContexts: 0, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 }, storage: null });
    activateAt(store, at(1)); const running = store.run({ kind: 'workflow', workflowId });
    store.activate(at(2)); store.activate(at(1)); expect(store.running).toBe(true); expect(store.activeLocalRunId).toBe(runId);
    store.activate(at(2)); response.resolve(localResult(runId)); await running; store.activate(at(1));
    expect(store.running).toBe(false); expect(store.localResult).toBeNull(); store.setVisible(false);
  });
  it("F8 keeps every known unarchived job protected even when a later run replaces the latest result", async () => {
    const active = { ...job('101', '201'), state: 'running' as const, executionReleased: false, reportState: 'none' as const };
    active.task.scope = at(1).scope;
    const archived = job('102', '202'); archived.task.scope = at(1).scope;
    let calls = 0;
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === 'list') return [archived];
      if (input.operation !== 'run') throw new Error('Unexpected operation'); return ++calls === 1 ? active : archived;
    } },
      { preferences: { maxInactiveContexts: 0, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 }, storage: null });
    try {
      activateAt(store, at(1)); store.selectLocation({ kind: 'agent', agentId: '5' });
      await store.run({ kind: 'workflow', workflowId }); await store.run({ kind: 'workflow', workflowId });
      await store.refresh();
      store.activate(at(2)); store.activate(at(1)); expect(store.selectedJobId).toBe('102');
      expect(store.location).toEqual({ kind: 'agent', agentId: '5' }); expect(calls).toBe(2);
      expect(store.cacheUsage.protectedContexts).toBe(0);
      store.activate(at(2)); expect(store.cacheUsage.protectedContexts).toBe(1); expect(store.cacheUsage.overLimit).toBe(true);
      store.activate(at(1));
      await store.inspect({ ...active, state: 'ended', executionReleased: true, reportState: 'expired' });
      store.activate(at(2)); store.activate(at(1)); expect(store.resultSelection).toBeNull(); expect(calls).toBe(2);
    } finally { store.setVisible(false); }
  });
  it("a known preparation rejection permits retry without an uncertain submission",async()=>{
    const ids:string[]=[];let confirmations=0;
    const store=createOnlineExecutionStore({onlineExecution:async input=>{
      if(input.operation!=="run")throw Error("unexpected lookup");
      ids.push(input.runId);return {kind:"not-submitted",reason:"agent-incompatible"};
    }},{confirmNewSubmission:()=>{confirmations++;return false;}});
    activateAt(store,at(1));store.selectLocation({kind:"agent",agentId:"5"});
    for(let i=0;i<2;i++)await expect(store.run({kind:"workflow",workflowId})).rejects.toThrow("agent-incompatible");
    expect(new Set(ids).size).toBe(2);expect(confirmations).toBe(0);
    const request = ApiRequestSchema.parse({ protocol: 'http', method: 'POST', baseUrl: 'https://synthetic.test', path: '/debug', pathParams: [], cookies: [], headers: [], query: [], auth: { kind: 'none' }, body: { kind: 'json', content: JSON.stringify({ synthetic: 'x'.repeat(20_000) }) } });
    const invocation = DebugInvocationSchema.parse({ mode: 'request', locator: { workspaceId: 'ws', groupId: 'group', projectId: 'project', collectionId: 'collection', folderIds: [], apiId: 'api' }, request, parameters: {}, fields: [] });
    await expect(store.run({kind:"debug",invocation})).rejects.toThrow("agent-incompatible");
    expect(store.submissions).toHaveLength(0);
    expect(store.resultSelection).toBeNull();
    store.activate(at(2));store.activate(at(1));
    expect(store.submissions).toHaveLength(0);
    expect(store.resultSelection).toBeNull();
  });
  it("F8 retains an uncertain submitted RPC instead of treating its rejection as physical release", async () => {
    const calls: string[] = [], searches: string[] = [], confirmations: string[] = [];
    let confirmNew = false, recovered = false;
    const original = {jobId:"700",executionId:"800",agentId:"5",state:"running",cancelState:"none",executionReleased:false,canCancel:true,view:"active-status",scope:at(1).scope};
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "findIntent") { searches.push(input.intentId); return recovered && input.intentId === calls[0] ? [original] : []; }
      if (input.operation !== "run") throw new Error("Unexpected operation " + input.operation);
      calls.push(input.runId); throw new Error('connection-lost-after-submit');
    } }, { confirmNewSubmission: id => { confirmations.push(id); return confirmNew; },
      preferences: { maxInactiveContexts: 0, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 }, storage: null });
    try {
      activateAt(store, at(1)); store.selectLocation({ kind: 'agent', agentId: '5' });
      await expect(store.run({ kind: 'workflow', workflowId })).rejects.toThrow('connection-lost-after-submit');
      store.activate(at(2)); activateAt(store, at(1)); expect(store.error).toBe('connection-lost-after-submit');
      expect(store.location).toEqual({ kind: 'agent', agentId: '5' }); expect(calls).toHaveLength(1);
      await store.run({ kind: "workflow", workflowId });
      expect(calls).toHaveLength(1); expect(confirmations).toEqual([calls[0]]);
      expect(store.resultSelection).toEqual({kind:"agent",runId:calls[0]});
      await store.selectSubmission(calls[0]!); expect(searches).toEqual([calls[0]]);
      confirmNew = true;
      await expect(store.run({ kind:"workflow", workflowId })).rejects.toThrow("connection-lost-after-submit");
      expect(new Set(calls).size).toBe(2); expect(confirmations).toEqual([calls[0],calls[0]]);
      recovered = true;
      await store.selectSubmission(calls[0]!);
      expect(store.resultSelection).toMatchObject({kind:"agent",job:{jobId:"700",executionId:"800",view:"active-status"}});
      expect(searches).toEqual([calls[0],calls[0]]); expect(calls).toHaveLength(2);
    } finally { store.setVisible(false); }
  });
  it.each(["case","workflow"])("records %s cancellation before history is opened and retains the uncertain side-effect guard", async mode => {
    const runs: string[] = [], confirmations: string[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "report") return { executionId: input.runId, verdict: "cancelled", executionFact: "uncertain", reasonCode: "local-run-cancelled" };
      if (input.operation !== "run") throw Error("unexpected");
      runs.push(input.runId);
      throw Error("local-run-cancelled");
    } }, { confirmNewSubmission: id => { confirmations.push(id); return false; } });
    try {
      activateAt(store, at(1));
      const locator={workspaceId:"ws",groupId:"group",projectId:"project",collectionId:"collection",folderIds:[],apiId:"api"};
      const target = mode==="workflow"?{ kind: "workflow" as const, workflowId }:{kind:"debug" as const, invocation:DebugInvocationSchema.parse({mode:"case",locator,case:{...locator,caseId:"case",scope:"base"},rowIndex:1})};
      await store.run(target);
      expect(store.submissions[0]).toMatchObject({ pending:false, error:"", localReport:{ executionId:runs[0], verdict:"cancelled", executionFact:"uncertain" } });
      expect(store.report?.verdict).toBe("cancelled");
      store.activate(at(2)); activateAt(store, at(1));
      expect(store.submissions[0]?.localReport?.verdict).toBe("cancelled");
      await store.run(target);
      expect(runs).toHaveLength(1);
      expect(confirmations).toEqual(runs);
    } finally { store.setVisible(false); }
  });
  it.each(["failed", "cancelled", "timed-out"])("recovers the local %s report and releases its guard only after the host establishes the execution fact", async verdict => {
    const calls: string[] = [], confirmations: string[] = [];
    let fact = "uncertain";
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "report") return {executionId:input.runId, verdict, executionFact:fact, reasonCode:"receipt-reason"};
      if (input.operation !== "run") throw new Error("unexpected query");
      calls.push(input.runId); throw new Error("connection-lost-after-submit");
    } }, {confirmNewSubmission: id => { confirmations.push(id); return false; }});
    try {
      activateAt(store,at(1)); const target = {kind:"workflow" as const,workflowId};
      await expect(store.run(target)).rejects.toThrow("connection-lost-after-submit");
      const id = calls[0]!;
      await store.selectSubmission(id);
      expect(store.report).toMatchObject({executionId:id,verdict,executionFact:"uncertain"});
      await store.run(target); expect(calls).toEqual([id]); expect(confirmations).toEqual([id]);
      fact = verdict === "failed" ? "not-started" : "started";
      await store.selectSubmission(id);
      expect(store.report).toMatchObject({executionId:id,verdict,executionFact:fact,reasonCode:"receipt-reason"});
      store.activate(at(2)); activateAt(store,at(1)); await store.selectSubmission(id);
      expect(store.report?.verdict).toBe(verdict);
      await expect(store.run(target)).rejects.toThrow("connection-lost-after-submit");
      expect(new Set(calls).size).toBe(2); expect(confirmations).toEqual([id]);
    } finally { store.setVisible(false); }
  });
  it("F8 retains only the target kind after submission instead of an extra copy of debug request contents", async () => {
    const request = ApiRequestSchema.parse({ protocol: 'http', method: 'POST', baseUrl: 'https://synthetic.test', path: '/debug', pathParams: [], cookies: [], headers: [], query: [], auth: { kind: 'none' }, body: { kind: 'json', content: JSON.stringify({ synthetic: 'x'.repeat(20_000) }) } });
    const invocation = DebugInvocationSchema.parse({ mode: 'request', locator: { workspaceId: 'ws', groupId: 'group', projectId: 'project', collectionId: 'collection', folderIds: [], apiId: 'api' }, request, parameters: {}, fields: [] });
    let sentBytes = 0;
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation !== 'run') throw new Error('Unexpected operation'); sentBytes = JSON.stringify(input.target).length;
      const result = localResult(input.runId); if (result.output.kind === 'failure') result.output.targetKind = 'debug'; return result;
    } }, { storage: null });
    try {
      activateAt(store, at(1)); await store.run({ kind: 'debug', invocation }); expect(sentBytes).toBeGreaterThan(20_000);
      store.activate(at(2)); expect(store.cacheUsage.inactivePayloadBytes).toBeLessThan(5_000);
      store.activate(at(1)); expect(store.localResult).not.toBeNull();
    } finally { store.setVisible(false); }
  });
  it("F8 refreshes retained job identities absent from the latest page before releasing protection", async () => {
    const active = { ...job('101', '201'), state: 'running' as const, executionReleased: false, reportState: 'none' as const };
    active.task.scope = at(1).scope;
    const recent = job('102', '202'); recent.task.scope = at(1).scope;
    const queried: string[] = []; let runs = 0;
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === 'run') return ++runs === 1 ? active : recent;
      if (input.operation === 'list') return [recent];
      if (input.operation === 'status') { queried.push(input.runId); return { ...active, state: 'ended', executionReleased: true, reportState: 'archived' }; }
      throw new Error('Unexpected operation');
    } }, { preferences: { maxInactiveContexts: 0, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 }, storage: null });
    try {
      activateAt(store, at(1)); store.selectLocation({ kind: 'agent', agentId: '5' });
      await store.run({ kind: 'workflow', workflowId }); await store.run({ kind: 'workflow', workflowId }); await store.refresh();
      expect(store.jobs.map(item => item.jobId)).toEqual(['102']);
      await store.refreshActive(); expect(queried).toEqual(['101']);
      store.activate(at(2)); store.activate(at(1)); expect(store.resultSelection).toBeNull(); expect(runs).toBe(2);
    } finally { store.setVisible(false); }
  });
  it.each([2, 21])("F8 a failed status read does not starve later known refs across bounded pages (%s jobs)", async count => {
    const active = Array.from({ length: count }, (_value, index) => {
      const row = { ...job(String(101 + index), String(201 + index)), state: 'running' as const, executionReleased: false, reportState: 'none' as const };
      row.task.scope = at(1).scope; return row;
    });
    let submitted = 0; let recoverFirst = false; const queried: string[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === 'run') return active[submitted++]!;
      if (input.operation === 'status') {
        queried.push(input.runId); if (input.runId === '101' && !recoverFirst) throw new Error('history-read-forbidden');
        const previous = active.find(row => row.jobId === input.runId)!;
        return { ...previous, state: 'ended', executionReleased: true, reportState: 'archived' };
      }
      throw new Error('Unexpected operation');
    } }, { preferences: { maxInactiveContexts: 0, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 }, storage: null });
    try {
      activateAt(store, at(1)); store.selectLocation({ kind: 'agent', agentId: '5' });
      for (const _row of active) await store.run({ kind: 'workflow', workflowId });
      await store.refreshActive(); expect(queried).toHaveLength(Math.min(20, count));
      if (count > 20) await store.refreshActive();
      expect(queried).toContain(String(100 + count)); expect(store.error).toBe('history-read-forbidden');
      store.activate(at(2)); expect(store.cacheUsage.protectedContexts).toBe(1);
      store.activate(at(1)); recoverFirst = true; queried.length = 0; await store.refreshActive(); expect(queried).toEqual(['101']);
      store.activate(at(2)); store.activate(at(1)); expect(store.resultSelection).toBeNull();
    } finally { store.setVisible(false); }
  });
  it("F8 keeps cache identities separate for servers, users, workspaces, groups and projects", () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] }, { storage: null });
    const variants = [context, { ...context, serverId: 'https://other.test/api/v1' }, { ...context, ownerId: '8' },
      { ...context, scope: { ...context.scope, workspaceId: '12' } }, { ...context, scope: { ...context.scope, groupId: '23' } }, at(34)];
    for (const [index, selected] of variants.entries()) { store.activate(selected); store.selectLocation({ kind: 'agent', agentId: String(50 + index) }); }
    for (const [index, selected] of variants.entries()) { store.activate(selected); expect(store.location).toEqual({ kind: 'agent', agentId: String(50 + index) }); }
    store.activate(context);
    store.activate({ scope: { projectId: '33', groupId: '22', workspaceId: '11' }, ownerId: '7', serverId: context.serverId });
    expect(store.location).toEqual({ kind: 'agent', agentId: '50' });
  });
  it("F8 persists only validated local preferences and applies limits after a successful save", () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] }, { storage });
    store.activate(at(1)); store.selectLocation({ kind: 'agent', agentId: '5' }); store.activate(at(2));
    const preferences = { maxInactiveContexts: 0, inactiveTtlMinutes: 1, maxInactivePayloadMiB: 1 };
    expect(() => store.setCachePreferences({ ...preferences, maxInactiveContexts: -1 })).toThrow('online-cache-settings-invalid');
    expect(values.size).toBe(0); expect(store.cacheUsage.inactiveContexts).toBe(1);
    store.setCachePreferences(preferences);
    expect(store.cacheUsage.inactiveContexts).toBe(0); expect(JSON.parse(values.get(ONLINE_EXECUTION_CACHE_SETTINGS_KEY)!)).toEqual(preferences);
    const reopened = createOnlineExecutionStore({ onlineExecution: async () => [] }, { storage });
    expect(reopened.cachePreferences).toEqual(preferences);
    expect(reopened.cachePreferenceDiagnostic).toBeNull();
    storage.setItem = () => { throw new Error('local storage unavailable'); };
    expect(() => store.setCachePreferences({ ...preferences, maxInactiveContexts: 10 })).toThrow('online-cache-settings-save-failed');
    expect(store.cachePreferences).toEqual(preferences);
    values.set(ONLINE_EXECUTION_CACHE_SETTINGS_KEY, '{invalid');
    const damaged = createOnlineExecutionStore({ onlineExecution: async () => [] }, { storage });
    expect(damaged.cachePreferences.maxInactiveContexts).toBe(20); expect(damaged.cachePreferenceDiagnostic).toBe('online-cache-settings-corrupt');
  });
});
describe("online execution renderer state", () => {
  it.each(['refresh','cancel'])('F7f minimum %s replaces selected full job and never requests historical report',async operation=>{
    const calls:OnlineExecutionInput[]=[];
    const minimum={jobId:'99',executionId:'100',agentId:'5',state:operation==='cancel'?'ended':'running',cancelState:operation==='cancel'?'confirmed':'none',executionReleased:operation==='cancel',canCancel:operation!=='cancel',view:'active-status',scope:context.scope};
    const previous={...job('99','100'),state:'running' as const,reportState:'none' as const};
    const store=createOnlineExecutionStore({onlineExecution:async input=>{calls.push(input);return input.operation==='run'?previous:minimum;}});
    activateRun(store);store.selectLocation({kind:'agent',agentId:'5'});await store.run({kind:'workflow',workflowId});
    expect(store.jobs[0]).toEqual(previous);store.report={executionId:'100',verdict:'passed'};
    try{
      const error=await (operation==='refresh'?store.refreshActive():store.cancel(previous)).then(()=>null,cause=>cause);
      expect.soft(error).toBeNull();
      expect.soft(store.jobs[0]).toEqual(minimum);
      expect.soft(store.resultSelection).toEqual({kind:'agent',job:minimum});
      expect.soft(store.connection).not.toBe('disconnected');
      expect.soft(store.report).toBeNull();
      store.setVisible(false);store.setVisible(true);
      expect.soft(store.jobs[0]).toEqual(minimum);expect.soft(store.resultSelection).toEqual({kind:'agent',job:minimum});expect.soft(store.report).toBeNull();
      expect(calls.some(call=>call.operation==='report')).toBe(false);
    }finally{store.setVisible(false);}
  });
  // Parsing a failed replacement must not leave the previously confirmed A authorized.
  it('revokes the previous stress consent when a replacement confirmation is invalid', async () => {
    const calls: OnlineExecutionInput[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => { calls.push(input); if (input.operation !== 'run') throw new Error('unexpected-operation'); return { ...localResult(input.runId), output: { kind: 'stress-failure', error: 'worker-failed', started: false, requests: { started: 0, completed: 0 } } }; } });
    activateRun(store); const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved', updatedAt: 0, plan }]; store.project = project; store.saved = JSON.stringify(project);
    try {
      store.confirmStressOrigins(plan, ['http://127.0.0.1:8123']);
      expect(() => store.confirmStressOrigins(plan, ['not-an-origin'])).toThrow();
      expect.soft(store.isStressConfirmed(plan)).toBe(false);
      await expect(store.run({ kind: 'stress', plan })).rejects.toThrow('stress-confirmation-required');
      expect(calls).toEqual([]);
    } finally { store.setVisible(false); }
  });
  // Each new intent consumes one consent before crossing the port; re-confirmation fixes B independently.
  it('atomically consumes stress consent before submission and requires new consent after a completed intent', async () => {
    const calls: OnlineExecutionInput[] = []; const authorizedAtPort: boolean[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation !== 'run' || input.target.kind !== 'stress') throw new Error('unexpected-operation');
      calls.push(input); authorizedAtPort.push(store.isStressConfirmed(input.target.plan));
      const report = stressV2Report(); report.plan = input.target.plan; report.target = input.target.plan.target; report.projectId = store.project!.id;
      return OnlineLocalResultSchema.parse(JSON.parse(JSON.stringify({ ...localResult(input.runId), output: { kind: 'stress', result: report } })));
    } });
    activateRun(store); const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved', updatedAt: 0, plan }]; store.project = project; store.saved = JSON.stringify(project);
    try {
      store.confirmStressOrigins(plan, ['http://127.0.0.1:8123']); await store.run({ kind: 'stress', plan });
      expect(store.running).toBe(false); expect(store.localResult?.output.kind).toBe('stress');
      expect.soft(authorizedAtPort).toEqual([false]);
      await expect(store.run({ kind: 'stress', plan })).rejects.toThrow('stress-confirmation-required');
      expect(calls).toHaveLength(1);
      store.confirmStressOrigins(plan, ['http://127.0.0.1:9123']); await store.run({ kind: 'stress', plan });
      expect(calls).toHaveLength(2); expect(authorizedAtPort).toEqual([false, false]);
      expect(calls[0]).toMatchObject({ runConfig: { stress: { workerCount: 1, confirmedTargetOrigins: ['http://127.0.0.1:8123'] } } });
      expect(calls[1]).toMatchObject({ runConfig: { stress: { workerCount: 1, confirmedTargetOrigins: ['http://127.0.0.1:9123'] } } });
      expect(calls[1]!.operation === 'run' && calls[0]!.operation === 'run' && calls[1]!.runId !== calls[0]!.runId).toBe(true);
    } finally { store.setVisible(false); }
  });
  // A stale location confirmation would authorize a different machine's loopback.
  it('invalidates stress origin confirmation on location changes while preserving environment', () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] });
    store.activate(context);
    store.environmentId = "00000000-0000-4000-8000-000000000019";
    store.stressConfirmedOrigins = ['http://127.0.0.1:8123'];
    store.selectLocation({ kind: 'agent', agentId: '5' });
    expect(store.stressConfirmedOrigins).toEqual([]);
    expect(store.environmentId).toBe("00000000-0000-4000-8000-000000000019");
  });
  // Without admission here a UI-disabled agent could still be submitted by another consumer.
  it('refuses stress on an agent without task:stress capability before submission', async () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error('unexpected-submission'); } });
    activateRun(store);
    store.agents = { agents: [], defaultAgentId: null, canManageScripts: false, policyVersion: '0', policy: defaultPolicyConfig };
    store.selectLocation({ kind: 'agent', agentId: '5' });
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } });
    await expect(store.run({ kind: 'stress', plan })).rejects.toThrow('stress-agent-unavailable');
    expect(store.running).toBe(false); store.setVisible(false);
  });
  // An unsaved target must never execute the older fixed assets or bypass a save conflict.
  it('refuses a stress target that is not the saved project plan', async () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error('unexpected-submission'); } });
    activateRun(store);
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved scenario', updatedAt: 0, plan }];
    store.project = project; store.saved = JSON.stringify(project);
    await expect(store.run({ kind: 'stress', plan: { ...plan, thinkTimeMs: 1 } })).rejects.toThrow('save-before-running');
    expect(store.running).toBe(false); store.setVisible(false);
  });
  // Dropping stressRun would silently select one worker and erase the user's exact origin consent.
  it('passes fixed stress worker count, origins and saved plan environment to the main port', async () => {
    let captured: unknown;
    const store = createOnlineExecutionStore({ onlineExecution: async input => { captured = input; if (input.operation !== 'run') throw new Error('unexpected-operation'); return { ...localResult(input.runId), output: { kind: 'stress-failure', error: 'worker-failed', started: false, requests: { started: 0, completed: 0 } } }; } });
    activateRun(store); const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, environmentId: '00000000-0000-4000-8000-000000000019', maxVus: 2, load: { kind: 'constant-vus', vus: 2 }, termination: { maxIterations: 4 } });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved scenario', updatedAt: 0, plan }];
    store.project = project; store.saved = JSON.stringify(project); store.environmentId = plan.environmentId; store.stressWorkerCount = 2;
    store.confirmStressOrigins(plan, ['http://127.0.0.1:8123']);
    await store.run({ kind: 'stress', plan });
    expect(captured).toMatchObject({ target: { kind: 'stress', plan }, environmentId: '00000000-0000-4000-8000-000000000019', expectedVersion: '1', runConfig: { stress: { workerCount: 2, confirmedTargetOrigins: ['http://127.0.0.1:8123'] } } });
    store.setVisible(false);
  });
  it('binds stress consent and submission to the saved plan environment when the project selection differs', async () => {
    const calls: OnlineExecutionInput[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => { calls.push(input); if (input.operation !== 'run') throw new Error('unexpected-operation'); return { ...localResult(input.runId), output: { kind: 'stress-failure', error: 'worker-failed', started: false, requests: { started: 0, completed: 0 } } }; } });
    activateRun(store); const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, environmentId: '00000000-0000-4000-8000-000000000019', load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } });
    project.environments.push({ id: '00000000-0000-4000-8000-000000000029', name: 'Another project environment', variables: {}, baseUrls: {} });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved scenario', updatedAt: 0, plan }]; store.project = project; store.saved = JSON.stringify(project);
    store.environmentId = '00000000-0000-4000-8000-000000000029'; store.confirmStressOrigins(plan, ['http://127.0.0.1:8123']);
    try {
      store.environmentId = undefined;
      expect(store.isStressConfirmed(plan)).toBe(true);
      await store.run({ kind: 'stress', plan });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ environmentId: plan.environmentId, target: { kind: 'stress', plan } });
      expect(store.submissions[0]).toMatchObject({ environmentId: plan.environmentId });
      expect(store.isStressConfirmed(plan)).toBe(false);
      expect(store.isStressConfirmed({ ...plan, environmentId: '00000000-0000-4000-8000-000000000029' })).toBe(false);
    } finally { store.setVisible(false); }
  });
  it('requires fresh stress consent when the effective inherited environment changes', async () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error('unexpected-submission'); } });
    activateRun(store); const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved', updatedAt: 0, plan }]; store.project = project; store.saved = JSON.stringify(project);
    try {
      store.confirmStressOrigins(plan, ['http://127.0.0.1:8123']);
      store.environmentId = '00000000-0000-4000-8000-000000000019';
      expect(store.isStressConfirmed(plan)).toBe(false);
      await expect(store.run({ kind: 'stress', plan })).rejects.toThrow('stress-confirmation-required');
    } finally { store.setVisible(false); }
  });
  // A consent for the old asset version cannot authorize newly saved scripts or a changed worker topology.
  it.each(['version', 'workerCount'])('requires fresh stress confirmation after changing %s', async change => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => { throw new Error('unexpected-submission'); } });
    activateRun(store); const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'workflow', workflowId }, maxVus: 2, load: { kind: 'constant-vus', vus: 2 }, termination: { maxIterations: 4 } });
    project.stressPlans = [{ formatVersion: 1, id: 'saved', name: 'Saved scenario', updatedAt: 0, plan }];
    store.project = project; store.saved = JSON.stringify(project); store.confirmStressOrigins(plan, ['http://127.0.0.1:8123']);
    if (change === 'version') store.view!.assets.version = '2'; else store.stressWorkerCount = 2;
    await expect(store.run({ kind: 'stress', plan })).rejects.toThrow('stress-confirmation-required');
    store.setVisible(false);
  });
  it('settles its local run after hiding and restores its result on returning to the same context', async () => {
    const pending = deferred<unknown>(); let runId = '';
    const store = createOnlineExecutionStore({ onlineExecution: async input => { if (input.operation !== 'run') throw new Error('Unexpected operation'); runId = input.runId; return pending.promise; } });
    activateRun(store); const completion = store.run({ kind: 'workflow', workflowId });
    store.setVisible(false); pending.resolve(localResult(runId)); await completion; store.setVisible(true);
    expect(store.running).toBe(false); expect(store.activeLocalRunId).toBe(''); expect(store.localResult?.runId).toBe(runId);
    store.setVisible(false);
  });
  it('switches result ownership from an old agent report to the new local run', async () => {
    const pending = deferred<unknown>(); let runId = '';
    const store = createOnlineExecutionStore({ onlineExecution: async input => { if (input.operation !== 'run') throw new Error('Unexpected operation'); runId = input.runId; return pending.promise; } });
    activateRun(store); store.report = { executionId: '100', verdict: 'passed' }; store.selectedJobId = '99';
    const completion = store.run({ kind: 'workflow', workflowId });
    const reportAtStart = store.report; pending.resolve(localResult(runId)); await completion;
    expect(reportAtStart).toBeNull(); expect(store.report).toBeNull(); expect(store.selectedJobId).toBe(''); expect(store.localResult?.runId).toBe(runId);
    store.setVisible(false);
  });
  it('keeps the selected agent report when two inspections return in reverse order', async () => {
    const a = deferred<unknown>(), b = deferred<unknown>();
    const store = createOnlineExecutionStore({ onlineExecution: async input => { if (input.operation !== 'report') throw new Error('Unexpected operation'); return input.runId === '99' ? a.promise : b.promise; } });
    activateRun(store); const first = job('99', '100'), second = job('101', '102'); store.jobs = [first, second];
    const inspectA = store.inspect(first); const inspectB = store.inspect(second);
    b.resolve({ executionId: '102', verdict: 'failed' }); await inspectB; a.resolve({ executionId: '100', verdict: 'passed' }); await inspectA;
    expect(store.selectedJobId).toBe('101'); expect(store.report?.executionId).toBe('102'); expect(store.report?.verdict).toBe('failed');
    store.setVisible(false);
  });
  it("keeps the chosen environment when selecting an agent", () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] });
    store.activate(context); store.environmentId = "00000000-0000-4000-8000-000000000019";
    store.selectLocation({ kind: "agent", agentId: "5" });
    expect(store.location).toEqual({ kind: "agent", agentId: "5" });
    expect(store.environmentId).toBe("00000000-0000-4000-8000-000000000019");
  });
  it("discards a late list response after changing project, server or page visibility", async () => {
    for (const change of ["project", "server", "page"] as const) {
      let release!: (value: unknown) => void;
      const store = createOnlineExecutionStore({ onlineExecution: () => new Promise(resolve => { release = resolve; }) });
      store.activate(context); store.setVisible(true);
      const request = store.refresh();
      if (change === "page") store.setVisible(false);
      else store.activate(change === "project" ? { ...context, scope: { ...context.scope, projectId: "44" } } : { ...context, serverId: "https://other.test/api/v1" });
      release([{ jobId: "old-project-job" }]); await request;
      expect(store.jobs).toEqual([]);
    }
  });
  it("rejects a refresh interval that would overflow a host timer", () => {
    const store = createOnlineExecutionStore({ onlineExecution: async () => [] });
    expect(() => store.setRefreshMs(2147483648)).toThrow();
    expect(store.statusRefreshMs).toBe(2000);
  });
});

it("reselects exact local receipts without replaying same-name executions or consuming a different project's selection", async () => {
  const seen: string[] = [];
  const store = createOnlineExecutionStore({ onlineExecution: async input => {
    if (input.operation !== "run") throw Error("Unexpected side effect");
    seen.push(input.runId); return localResult(input.runId);
  } });
  activateRun(store);
  store.environmentId = "env-original";
  await store.run({ kind: "workflow", workflowId }); store.environmentId = "env-next";
  await store.run({ kind: "workflow", workflowId });
  expect(store.submissions.map(item => item.runId)).toEqual([...seen].reverse());
  await store.selectSubmission(seen[0]!);
  expect(store.localResult?.runId).toBe(seen[0]);
  expect(store.resultSelection).toMatchObject({kind:"local",runId:seen[0],environmentId:"env-original"});
  store.localOnlyRefIds=["desktop-secret-ref"]; store.activate({...context,ownerId:"9"});
  await expect(store.selectSubmission(seen[0]!)).rejects.toThrow("unavailable");
  expect(store.submissions).toEqual([]); expect(store.localOnlyRefIds).toEqual([]);
  store.activate(context); expect(store.localOnlyRefIds).toEqual(["desktop-secret-ref"]);
  expect(seen).toHaveLength(2); store.setVisible(false);
});

it("removes cached historical content when access is revoked and reopens only reauthorized status", async () => {
  const submitted = job('99','100');
  const minimal = {jobId:'99',executionId:'100',agentId:'5',state:'running',cancelState:'none',executionReleased:false,canCancel:false,view:'active-status',scope:context.scope};
  let reports=0;
  const store = createOnlineExecutionStore({onlineExecution:async input => {
    if (input.operation==='run') return submitted;
    if (input.operation==='report') { reports++; return {executionId:'100',verdict:'failed'}; }
    if (input.operation==='list') throw Error('权限不足 / Permission denied（forbidden）');
    if (input.operation==='status') return minimal;
    throw Error('Unexpected operation');
  }});
  try {
    activateRun(store); store.selectLocation({kind:'agent',agentId:'5'}); await store.run({kind:'workflow',workflowId});
    const receipt=store.submissions[0]!;
    await store.inspect(submitted); expect(store.report?.verdict).toBe('failed');
    await store.refresh();
    expect(store.report).toBeNull();expect(store.jobs).toEqual([]);expect(receipt.job).toBeUndefined();
    await store.selectSubmission(receipt.runId);
    expect(store.resultSelection).toMatchObject({kind:'agent',job:{view:'active-status',executionId:'100'}});
    expect(store.report).toBeNull();expect(reports).toBe(1);
  } finally { store.setVisible(false); }
});
