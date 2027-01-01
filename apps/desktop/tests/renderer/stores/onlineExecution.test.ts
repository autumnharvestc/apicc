import { describe, expect, it, vi } from "vitest";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { rememberStressLink, readStressLinks } from "../../../src/renderer/src/stores/onlineStressLinks.js";
import { ONLINE_EXECUTION_CACHE_SETTINGS_KEY } from '../../../src/renderer/src/stores/onlineExecutionCachePreferences.js';
import type { OnlineExecutionContext, OnlineJob, OnlineLocalResult, OnlineProjectView, FullOnlineJob } from "../../../src/shared/online/execution.js";
import { ApiRequestSchema, DebugInvocationSchema, ContractWorkspaceSchema, StressPlanSchema } from '@apitern/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { defaultPolicyConfig } from '@apitern/execution/contract';
import { OnlineExecutionInputSchema, OnlineLocalResultSchema, type OnlineExecutionInput } from '../../../src/shared/online/execution.js';
import { stressV2Report } from '../../helpers/stressV2.js';
const context: OnlineExecutionContext = { serverId: "https://control.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
it.each(["before", "same text", "during"])("does not erase a separate execution issue when the history recovers (%s)", async when => {
  let fail = true;
  const store = createOnlineExecutionStore({ onlineExecution: async () => {
    if (fail) throw Error("history-offline");
    return [];
  }});
  activateRun(store);
  try {
    const message = when === "same text" ? "history-offline" : "unrelated-report";
    if (when === "before") store.error = message;
    await store.refresh();
    if (when !== "before") store.error = message;
    fail = false;
    await store.refresh();
    expect(store.connection).toBe("connected");
    expect(store.error).toBe(message);
  } finally { store.setVisible(false); }
});

it.each(["same visit", "new visit", "late success", "HTTP 404", "job_not_found"])("does not publish an obsolete history read (%s)", async scenario => {
  let release!: () => void;
  let first = true;
  const store = createOnlineExecutionStore({onlineExecution: async () => {
    if (first) {
      first = false;
      await new Promise<void>(resolve => { release = resolve; });
      if (scenario === "HTTP 404" || scenario === "job_not_found") throw Error(scenario);
      if (scenario !== "late success") throw Error("obsolete list");
    } else if (scenario === "late success") throw Error("current list");
    return [];
  }});
  activateRun(store);
  try {
    const read = store.refresh();
    if (scenario === "new visit") { store.setVisible(false); store.setVisible(true); }
    await store.refresh();
    release(); await read;
    expect(store.error).toBe(scenario === "late success" ? "current list" : "");
    expect(store.connection).toBe(scenario === "late success" ? "disconnected" : "connected");
  } finally { store.setVisible(false); }
});
it.each(["HTTP 401", "HTTP 403", "HTTP 403 (job_not_found)"])("still revokes access on a late inventory denial (%s)", async message => {
  let release!: () => void;
  let first = true;
  const store = createOnlineExecutionStore({onlineExecution: async () => {
    if (!first) return [];
    first = false;
    await new Promise<void>(resolve => { release = resolve; });
    throw Error(message);
  }});
  activateRun(store);
  try {
    const old = store.refresh();
    await store.refresh();
    expect(store.historyRestriction).toBeNull();
    release(); await old;
    expect(store.historyRestriction).not.toBeNull();
    expect(store.error).toBe(message);
    expect(store.listLoading).toBe(false);
  } finally { store.setVisible(false); }
});

const workflowId = '00000000-0000-4000-8000-000000000091';
it.each([false, true])("restores a verified agent receipt across windows while withholding unrelated jobs, trial=%s", async trial => {
  const db = new Map<string,string>(), storage = { getItem:(key:string)=>db.get(key) ?? null, setItem:(key:string,value:string)=>{db.set(key,value);} };
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const plan = StressPlanSchema.parse({formatVersion:1,target:{kind:"workflow",workflowId},load:{kind:"constant-vus",vus:1},termination:{maxIterations:1}});
  project.stressPlans = ["A","B"].map(id => ({formatVersion:1,id,name:"same private name",updatedAt:2,plan}));
  const remote = job("71","72"); remote.task.contractProjectId = project.id;
  remote.task.target = {kind:"stress",plan}; if (trial) remote.stressTrial = true;
  const runId = "10000000-0000-4000-8000-000000000003";
  rememberStressLink(storage,{context,runId,submittedAt:"2026-12-01T00:00:00.000Z",target:{kind:"stress",stressPlanId:"B",stressVersion:"1",...(trial ? {stressTrial:true} : {})},
    targetName:"same private name",location:{kind:"agent",agentId:"5"},pending:false,error:"",job:remote},remote.task.manifestHash,project.id);
  expect(readStressLinks(storage,context)).toHaveLength(1);
  expect([...db.values()].join("")).not.toMatch(/same private name|constant-vus|workflowId/);
  for (const other of [{...context,ownerId:"8"},{...context,serverId:"https://other.test"},{...context,scope:{...context.scope,projectId:"44"}}])
    expect(readStressLinks(storage,other)).toEqual([]);
  let listed:OnlineJob = remote;
  const minimum = { jobId:"71", executionId:"72", agentId:"5", scope:context.scope, view:"active-status",
    state:"ended", cancelState:"none", executionReleased:true, canCancel:false };
  const reads:string[] = [];
  const store = createOnlineExecutionStore({onlineExecution:async input=>{
    if (input.operation==="status" || input.operation==="report") {
      reads.push(input.operation + ":" + input.runId);
      return input.operation==="status" ? minimum : {executionId:"72",verdict:"passed"};
    }
    expect(input.operation).toBe("list"); return [listed];
  }},{storage});
  activateRun(store);
  try {
    project.stressPlans[1]!.name = "Renamed B";
    store.project = project; store.saved = JSON.stringify(project);
    await store.refresh();
    expect(store.submissions).toHaveLength(1);
    expect(store.submissions[0]).toMatchObject({runId, target:{stressPlanId:"B",stressVersion:"1"}, targetName:"Renamed B", agentRef:{jobId:"71",executionId:"72"}});
    expect(!!store.submissions[0]?.target.stressTrial).toBe(trial);
    await store.inspect(store.jobs[0]!);
    expect(store.report?.executionId).toBe("72");
    await expect(store.selectSubmission(runId)).rejects.toThrow("run-record-unavailable");
    expect(store.jobs).toEqual([minimum]);
    expect(store.submissions).toEqual([]);
    expect(store.resultSelection).toEqual({kind:"agent",job:minimum});
    expect(store.report).toBeNull();
    expect(store.historyRestriction).toEqual({job:{agentId:"5",jobId:"71",executionId:"72"}});
    await expect(store.selectSubmission(runId)).rejects.toThrow("run-record-unavailable");
    expect(reads).toEqual(["report:71","status:71"]);
    await store.refresh();
    expect(store.submissions[0]).toMatchObject({runId, target:{stressPlanId:"B"}, targetName:"Renamed B"});
    for (const patch of [{snapshotId:"67"},{submittedByUserId:"8"},{manifestHash:"b".repeat(64)}]) {
      listed = {...remote,task:{...remote.task,...patch}}; await store.refresh();
      expect(store.submissions).toHaveLength(0);
    }
    listed=remote; await store.refresh(); expect(store.submissions).toHaveLength(1);
    project.stressPlans = project.stressPlans.filter(row=>row.id!=="B"); store.saved=JSON.stringify(project);
    expect(store.submissions).toHaveLength(0);
  } finally {store.setVisible(false);}
});
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function localResult(runId: string): OnlineLocalResult { return { location: { kind: 'local' }, runId, snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded-local-runtime', scriptTimeoutMs: 3000, output: { kind: 'failure', targetKind: 'workflow', error: 'Safe preparation failure', result: { collectionId: '', collectionName: 'workflow', startedAt: '2026-10-26T16:00:00.000Z', finishedAt: '2026-10-26T16:00:00.001Z', total: 0, passed: 0, failed: 1, cases: [] } } }; }
function activateRun(store: ReturnType<typeof createOnlineExecutionStore>, selected = context) { store.activate(selected); store.setVisible(true); store.view = { project: null, problems: [], assets: { ...selected.scope, format: 'contract-files-v1', contractProjectId: '00000000-0000-4000-8000-000000000018', version: '1', manifestHash: 'a'.repeat(64), files: [] } }; }
function job(jobId: string, executionId: string): FullOnlineJob { return { jobId, executionId, agentId: '5', state: 'ended', cancelState: 'none', executionReleased: true, reportState: 'archived', task: { protocolVersion: 1, jobId, executionId, scope: context.scope, submittedByUserId: '7', contractProjectId: '00000000-0000-4000-8000-000000000018', snapshotId: '66', manifestHash: 'a'.repeat(64), target: { kind: 'workflow', workflowId }, policyVersion: '0', requiredCoreBuildId: 'b'.repeat(64), scriptPlanDigest: 'c'.repeat(64), executionProfile: 'no-script', runtimeCompatibilityId: 'recorded-agent-runtime', dispatchKind: 'dedicated-task', requiredCapabilities: ['task:workflow'] } }; }
it.each(["refresh", "revisit"] as const)("releases only the obsolete pagination request after %s", async via => {
  const pages = [deferred<FullOnlineJob[]>(), deferred<FullOnlineJob[]>()];
  let page = 0;
  const head = Array.from({length:20},(_,i) => job(String(101-i), String(301-i)));
  const store = createOnlineExecutionStore({onlineExecution: async input => {
    if (input.operation!=="list") throw Error(input.operation);
    return input.beforeJobId ? pages[page++]!.promise : head;
  }});
  activateRun(store);
  try {
    await store.refresh();
    const stale = store.loadEarlier();
    expect(store.loadingOlder).toBe(true);
    if (via === "revisit") {store.setVisible(false);store.setVisible(true);}
    else await store.refresh();
    expect(store.loadingOlder).toBe(false);
    const current = store.loadEarlier();
    expect(page).toBe(2);
    pages[0]!.resolve([job("66","266")]); await stale;
    expect(store.loadingOlder).toBe(true);
    pages[1]!.resolve([job("67","267")]); await current;
    expect(store.loadingOlder).toBe(false);
    expect(store.jobs.map(j=>j.jobId)).toEqual([...head.map(j=>j.jobId),"67"]);
  } finally {store.setVisible(false);}
});

it.each(["success", "missing", "transport", "denied", "minimum", "newer poll"] as const)(
  "protects a newer job snapshot from a late status lookup (%s)", async outcome => {
    const pending:FullOnlineJob = {...job("70","71"),state:"running",executionReleased:false,reportState:"pending"};
    const finished = job("70","71");
    const wait=deferred<void>();
    let calls = 0;
    const store = createOnlineExecutionStore({onlineExecution:async input => {
      if (input.operation === "list") return [finished];
      if (input.operation !== "status") throw Error(input.operation);
      if (++calls > 1) return finished;
      await wait.promise;
      if (outcome==="missing") throw Error("HTTP 404");
      if (outcome==="transport") throw Error("fetch failed");
      if (outcome==="denied") throw Error("HTTP 403");
      if (outcome==="minimum") return {jobId:"70",executionId:"71",agentId:"5",scope:context.scope,
        view:"active-status",state:"running",executionReleased:false,cancelState:"none",canCancel:true};
      return pending;
    }});
    activateRun(store);
    try {
      store.jobs=[pending];
      const late=store.refreshActive();
      expect(calls).toBe(1);
      if(outcome==="newer poll") await store.refreshActive();
      else await store.refresh();
      expect(store.jobs[0]?.state).toBe("ended");
      store.resultSelection={kind:"agent",job:finished};
      store.report={executionId:"71",verdict:"passed"};
      wait.resolve(); await late;
      if (outcome==="denied" || outcome==="minimum") {
        expect(store.report).toBeNull();
        expect(store.historyRestriction).not.toBeNull();
        expect(store.jobs.some(j=>j.state==="running" || j.canCancel)).toBe(false);
        expect(store.resultSelection).toBeNull();
      } else {
        expect(store.jobs).toEqual([finished]);
        expect(store.report?.executionId).toBe("71");
        expect(store.connection).toBe("connected");
        expect(store.error).toBe("");
      }
    } finally { store.setVisible(false); }
  });

it("does not paginate from the previous cursor while the first page is being refreshed",async()=>{
  const block=deferred<void>();
  const calls: string[]=[];
  const store=createOnlineExecutionStore({onlineExecution:async input=>{
    if(input.operation!=="list") throw Error(input.operation);
    calls.push(input.beforeJobId??"first"); await block.promise; return [];
  }});
  activateRun(store);
  try {
    store.olderCursor="35";
    const head=store.refresh();
    const stale=store.loadEarlier();
    block.resolve();
    await Promise.all([head,stale]);
    expect(calls).toEqual(["first"]);
    expect(store.loadingOlder).toBe(false);
    expect(store.olderCursor).toBe("");
  }finally{store.setVisible(false);}
});

it("keeps a confirmed cancellation request when an older list arrives", async () => {
  const old:FullOnlineJob={...job("70","71"),state:"running",executionReleased:false,reportState:"pending",canCancel:true};
  const wait=deferred<void>();
  const store=createOnlineExecutionStore({onlineExecution:async input=>{
    if (input.operation==="list"){await wait.promise;return [old];}
    if (input.operation==="status")return {...old,cancelState:"requested",canCancel:false};
    throw Error(input.operation);
  }});
  activateRun(store);
  try {
    store.jobs=[old];
    const pending=store.refresh();
    await store.refreshActive();
    expect(store.jobs[0]?.cancelState).toBe("requested");
    wait.resolve();await pending;
    expect(store.jobs[0]?.cancelState).toBe("requested");
    expect(store.jobs[0]?.canCancel).toBe(false);
  }finally{store.setVisible(false);}
});

it("does not regress a just archived job when the previous list request eventually completes", async () => {
  const old:FullOnlineJob = {...job("70","71"),state:"running",executionReleased:false,reportState:"pending"};
  const wait = deferred<void>();
  const store=createOnlineExecutionStore({onlineExecution:async input => {
    if (input.operation === "list") {await wait.promise;return [old];}
    if (input.operation === "status") return job("70","71");
    throw Error(input.operation);
  }});
  activateRun(store);
  try {
    store.jobs=[old];
    store.resultSelection={kind:"agent",job:old};
    const pending=store.refresh();
    await store.refreshActive();
    expect(store.jobs[0]?.state).toBe("ended");
    store.report={executionId:"71",verdict:"passed"};
    wait.resolve(); await pending;
    expect(store.jobs[0]?.state).toBe("ended");
    expect(store.report?.executionId).toBe("71");
  } finally { store.setVisible(false); }
});

describe("online local suite history", () => {
  const suiteId = "00000000-0000-4000-8000-000000000080", projectId = "00000000-0000-4000-8000-000000000018";
  const target = { kind: "suite", suiteId, allowDraft: false } as const;
  const location = { kind: "local" } as const;
  const source = (runId: string) => ({ runId, location, suiteId, projectId, suiteRunId: runId });
  const receipt = (runId: string) => OnlineLocalResultSchema.parse({ ...localResult(runId), output: { kind: "suite", result: {
    collectionId: suiteId, collectionName: "Private", projectId, startedAt: "2026-11-01T00:00:00Z", finishedAt: "2026-11-01T00:00:02Z",
    total: 0, passed: 0, failed: 0, cases: [], suite: { suiteRunId: runId, projectId, definitionRevision: "rev", verdict: "passed", total: 0, passed: 0, failed: 0, skipped: 0 }
  } } });
  const minimum: OnlineJob = { jobId: "71", executionId: "72", agentId: "5", scope: context.scope, view: "active-status",
    state: "ended", cancelState: "none", executionReleased: true, canCancel: false };

  it.each(["local", "agent"] as const)("EX3-15 preserves the saved named suite environment on replay via %s", async kind => {
    const submitted: OnlineExecutionInput[] = [];
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation !== "run") throw Error("Unexpected operation");
      submitted.push(OnlineExecutionInputSchema.parse(input));
      const remote = job("71","72");
      remote.task.target = input.target;
      return input.location.kind === "local" ? receipt(input.runId) : remote;
    }}, {storage: null});
    activateRun(store);
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const alternate = "00000000-0000-4000-8000-000000000019";
    project.environments = ["stage", "other", alternate].map(id => ({id, name: id.toUpperCase(), variables: {}, baseUrls: {}}));
    project.suites = [{id: suiteId, formatVersion: 1, name: "Suite", environmentId: "stage", tags: [],
      selection: {kind: "query"}, failFast: false, reporters: ["html"]}];
    store.project = project;
    store.saved = JSON.stringify(project);
    if (kind === "agent") store.selectLocation({kind, agentId: "5"});
    const rerun = {sourceRunId: crypto.randomUUID(), projectId: project.id, definitionRevision: "a".repeat(64),
      dataDigest: "sha256:" + "b".repeat(64), entryId: "case", environmentId: "stage", rowIndex: 1};
    try {
      store.environmentId = "stage";
      await store.run({...target, rerun});
      expect(submitted[0]).not.toHaveProperty("environmentId");
      expect(submitted[0]).toMatchObject({location: {kind}, target: {...target, rerun}});
      expect(store.submissions[0]).toMatchObject({environmentId: "stage", environmentName: "STAGE", pending: false, error: ""});
      const selected = store.resultSelection;
      store.environmentId = "other";
      await expect(store.run(target)).rejects.toThrow("run-launch-environment-unavailable");
      expect(submitted).toHaveLength(1);
      expect(store.submissions).toHaveLength(1);
      expect(store.resultSelection).toBe(selected);
      store.environmentId = alternate;
      await store.run(target);
      expect(submitted[1]).toMatchObject({environmentId: alternate, target});
      expect(store.submissions).toHaveLength(2);
    } finally { store.setVisible(false); }
  });

  it.each(["denied", "status-only", "missing", "full", "wrong-project", "wrong-job"])(
    "EX3-14 handles a late %s agent status after reselecting a local suite", async response => {
      const gate = deferred<void>(), remote = job("71","72"), reads: string[] = [];
      const store = createOnlineExecutionStore({onlineExecution: async input => {
        if (input.operation === "run") return input.location.kind === "local" ? receipt(input.runId) : remote;
        reads.push(input.operation);
        if (input.operation !== "status") throw Error("Unexpected read");
        await gate.promise;
        if (response === "denied") throw Error("HTTP 403");
        if (response === "missing") throw Error("HTTP 404");
        if (response === "wrong-project") return {...minimum, scope: {...context.scope, projectId: "44"}};
        if (response === "wrong-job") return {...minimum, executionId: "99"};
        return response === "full" ? remote : minimum;
      }}, {storage: null});
      activateRun(store);
      try {
        await store.run(target);
        const a = store.submissions[0]!, allowed = store.captureHistoryAccess(a.runId);
        store.selectLocation({kind: "agent", agentId: "5"});
        await store.run({kind: "workflow", workflowId});
        const b = store.submissions[0]!;
        const pending = store.selectSubmission(b.runId);
        expect(reads).toEqual(["status"]);
        await store.selectSubmission(a.runId);
        expect(store.localResult?.runId).toBe(a.runId);
        gate.resolve();
        await pending;
        const revoked = response === "denied" || response === "status-only";
        expect(allowed()).toBe(!revoked);
        expect(store.resultSelection).toEqual({kind: "local", runId: a.runId});
        expect(store.localResult).toEqual(revoked ? null : receipt(a.runId));
        expect(a.result).toEqual(revoked ? undefined : receipt(a.runId));
        const visibleJob = response === "status-only" ? minimum : revoked || response === "missing" ? undefined : remote;
        expect(b.job).toEqual(visibleJob);
        expect(store.jobs).toEqual(visibleJob ? [visibleJob] : []);
        expect(store.report).toBeNull();
        expect(store.error).toBe("");
        expect(reads).toEqual(["status"]);
      } finally { gate.resolve(); store.setVisible(false); }
    });

  it.each([
    ["refresh", "denied"], ["earlier", "denied"], ["refresh", "success"], ["earlier", "success"],
    ["status", "denied"], ["status", "status-only"], ["status", "success"], ["cancel", "status-only"],
    ["report", "denied"], ["report", "success"], ["prepareSuiteExport", "denied"]
  ])("EX3-14 handles a late %s %s after a single archive went missing", async (page, result) => {
    const gate = deferred<void>(), remote = job("71","72"), reads: string[] = [];
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return receipt(input.runId);
      reads.push(input.operation);
      if (reads.length === 2) throw Error("HTTP 404");
      await gate.promise;
      if (result === "denied") throw Error("HTTP 403");
      if (result === "status-only") return minimum;
      if (input.operation === "status") return remote;
      if (input.operation === "report") return {executionId: remote.executionId, verdict: "passed"};
      return [remote];
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run(target);
      const local = store.submissions[0]!, allowed = store.captureHistoryAccess(local.runId);
      store.jobs = [remote];
      store.olderCursor = "100";
      const status = () => store.inspectJobStatus(context, remote);
      const report = () => store.readAgentArchive(remote);
      const pending = page === "refresh" ? store.refresh() : page === "earlier" ? store.loadEarlier()
        : page === "status" ? status() : page === "report" ? report() : page === "cancel" ? store.cancel(remote)
        : store.exportSuite({...source(remote.jobId), suiteRunId: crypto.randomUUID(), executionId: remote.executionId,
          location: {kind: "agent", agentId: remote.agentId}}, "en", new AbortController().signal);
      await expect(page === "report" ? status() : report()).rejects.toThrow("HTTP 404");
      expect(reads).toEqual([page === "refresh" || page === "earlier" ? "list" : page, page === "report" ? "status" : "report"]);
      expect(store.historyRestriction?.missing).toBe(remote.jobId);
      expect(allowed()).toBe(true);
      expect(store.localResult?.runId).toBe(local.runId);
      gate.resolve();
      if (page === "earlier" && result === "denied") await expect(pending).rejects.toThrow("HTTP 403");
      else if (page === "status") await expect(pending).rejects.toThrow("run-record-unavailable");
      else await expect(pending).resolves.toBeUndefined();
      expect(allowed()).toBe(result === "success");
      expect(local.result).toEqual(result === "success" ? receipt(local.runId) : undefined);
      expect(store.localResult).toEqual(local.result ?? null);
      expect(store.jobs).toEqual([]);
      expect(store.loadingOlder).toBe(false);
    } finally { gate.resolve(); store.setVisible(false); }
  });

  it.each(["list", "report", "status", "status-only", "stressBatch"])("EX3-14 applies a late %s restriction after hiding and reopening the page", async cause => {
    const gate = deferred<void>(), remote = job("71","72"), reads: string[] = [];
    if (cause.startsWith("status")) { remote.state = "running"; remote.executionReleased = false; remote.reportState = "pending"; }
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return input.location.kind === "local" ? receipt(input.runId) : remote;
      reads.push(input.operation);
      await gate.promise;
      if (cause === "status-only") return minimum;
      throw Error("HTTP 403");
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run(target);
      const a = store.submissions[0]!;
      store.selectLocation({kind: "agent", agentId: "5"});
      await store.run({kind: "workflow", workflowId});
      await store.selectSubmission(a.runId);
      const pending = cause === "list" ? store.refresh() : cause === "report" ? store.readAgentArchive(remote)
        : cause === "stressBatch" ? store.readStressBatch(remote.jobId) : store.refreshActive();
      expect(reads).toEqual([cause === "status-only" ? "status" : cause]);
      store.setVisible(false);
      store.setVisible(true);
      expect(store.localResult?.runId).toBe(a.runId);
      gate.resolve();
      if (cause === "stressBatch") await expect(pending).rejects.toThrow("HTTP 403");
      else await pending;
      expect(a.result).toBeUndefined();
      expect(store.localResult).toBeNull();
      expect(store.jobs).toEqual(cause === "status-only" ? [minimum] : []);
      expect(store.error).toBe("");
    } finally { gate.resolve(); store.setVisible(false); }
  });

  it.each([
    ["denied", "reselect"], ["status-only", "reselect"], ["wrong-agent", "reselect"],
    ["denied", "switch"], ["status-only", "switch"]
  ])("EX3-14 handles a late %s intent lookup after %s", async (response, change) => {
    const gate = deferred<void>(), reads: string[] = [];
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") {
        if (input.location.kind === "local") return receipt(input.runId);
        throw Error("lost response");
      }
      if (input.operation !== "findIntent") throw Error("Unexpected operation");
      reads.push(input.intentId);
      await gate.promise;
      if (response === "denied") throw Error("HTTP 403");
      return [response === "wrong-agent" ? {...minimum, agentId: "8"} : minimum];
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run(target);
      const a = store.submissions[0]!;
      store.selectLocation({kind: "agent", agentId: "5"});
      await expect(store.run({kind: "workflow", workflowId})).rejects.toThrow("lost response");
      const b = store.submissions[0]!;
      const pending = store.selectSubmission(b.runId);
      if (change === "switch") {
        activateRun(store, {...context, ownerId: "8"});
        await store.run(target);
      } else await store.selectSubmission(a.runId);
      const selected = store.resultSelection, visible = store.localResult;
      gate.resolve();
      await pending;
      expect(reads).toEqual([b.runId]);
      expect(store.resultSelection).toBe(selected);
      expect(b.agentRef).toBeUndefined();
      if (change === "switch" || response === "wrong-agent") expect(store.localResult).toBe(visible);
      else expect(store.localResult).toBeNull();
      store.activate(context);
      expect(a.result).toEqual(response === "wrong-agent" ? receipt(a.runId) : undefined);
    } finally { gate.resolve(); store.setVisible(false); }
  });

  it.each([
    ["prepare", "cancel"], ["save", "cancel"], ["prepare", "switch"], ["save", "switch"],
    ["prepare", "reopen"], ["save", "leave-again"]
  ])("EX3-14 applies a late export %s denial only to its original visit after %s", async (phase, change) => {
    const started = deferred<void>(), gate = deferred<void>(), controller = new AbortController();
    const other = {...context, scope: {...context.scope, projectId: "44"}};
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return receipt(input.runId);
      if (input.operation === "prepareSuiteExport" && phase === "save") return {state: "ready", ticket: suiteId};
      if (input.operation === "finishSuiteExport" && !input.save) return {state: "cancelled"};
      started.resolve();
      await gate.promise;
      throw Error("HTTP 403");
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run(target);
      const original = store.submissions[0]!;
      const pending = store.exportSuite(source(original.runId), "en", controller.signal);
      await started.promise;
      if (change === "cancel") controller.abort();
      else {
        activateRun(store, other);
        await store.run(target);
      }
      const visible = store.localResult;
      const revisited = change === "reopen" || change === "leave-again";
      if (revisited) {
        activateRun(store);
        await store.run(target);
        if (change === "leave-again") activateRun(store, other);
      }
      const current = store.submissions[0]!, allowed = store.captureHistoryAccess(current.runId);
      gate.resolve();
      await expect(pending).resolves.toBeUndefined();
      expect(store.error).toBe("");
      expect(allowed()).toBe(change !== "cancel");
      if (change !== "cancel") {
        expect(store.historyRestriction).toBeNull();
        expect(store.localResult?.runId).toBe(current.runId);
        if (change !== "reopen") expect(store.localResult).toBe(visible);
      }
      store.activate(context);
      if (revisited) {
        expect(store.historyRestriction).toBeNull();
        expect(store.localResult?.runId).toBe(store.submissions[0]?.runId);
        expect(store.localResult?.runId).not.toBe(original.runId);
        expect(original.result?.runId).toBe(original.runId);
      } else {
        expect(store.historyRestriction).not.toBeNull();
        expect(original.result).toBeUndefined();
        expect(store.localResult).toBeNull();
      }
    } finally { gate.resolve(); store.setVisible(false); }
  });

  it("keeps the restored 100th receipt restricted after refusal overlaps access loss", async () => {
    let refuse!: () => void;
    const blocked = new Promise<void>(resolve => { refuse=resolve; });
    let admitted = 0, reads = 0;
    const store=createOnlineExecutionStore({onlineExecution:async input=>{
      if(input.operation==="run"){
        if (++admitted<=100) return receipt(input.runId);
        await blocked;
        return {kind:"not-submitted",reason:"preparation-failed"};
      }
      if(input.operation==="report")reads++;
      throw Error("HTTP 403");
    }},{storage:null});
    activateRun(store);
    try {
      for(let i=0;i<100;i++) await store.run(target);
      const oldest = store.submissions[99]!;
      expect(oldest.result?.runId).toBe(oldest.runId);
      const pending = store.run(target);
      expect(store.submissions).toHaveLength(100);
      expect(store.submissions).not.toContain(oldest);
      await store.refresh();
      refuse();
      await expect(pending).rejects.toThrow("preparation-failed");
      expect(store.submissions).toHaveLength(100);
      expect(store.submissions[99]).toBe(oldest);
      expect(oldest.result).toBeUndefined();
      await expect(store.selectSubmission(oldest.runId)).rejects.toThrow("403");
      expect(reads).toBe(1);
    } finally {refuse();store.setVisible(false);}
  });

  it.each([
    ["project", {...context, scope: {...context.scope, projectId: "44"}}],
    ["account", {...context, ownerId: "8"}]
  ] as const)("restricts only the submitting context when a status-only receipt arrives after switching %s", async (_, other) => {
    const response = deferred<OnlineJob>();
    const reads: string[] = [];
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") {
        if (input.location.kind === "local") return receipt(input.runId);
        return input.target.kind === "workflow" ? job("81","82") : response.promise;
      }
      if (input.operation === "report") {
        expect(input.context).toEqual(context);
        reads.push(input.runId);
        throw Error("HTTP 403");
      }
      throw Error("Unexpected operation");
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run(target);
      const original = store.submissions[0]!;
      expect(original.result?.runId).toBe(original.runId);
      store.selectLocation({kind: "agent", agentId: "5"});
      await store.run({kind: "workflow", workflowId});
      const pending = store.run(target);
      activateRun(store, other);
      await store.run(target);
      const current = store.submissions[0]!, allowed = store.captureHistoryAccess(current.runId);
      response.resolve(minimum);
      await pending;
      expect(allowed()).toBe(true);
      expect(store.historyRestriction).toBeNull();
      expect(store.jobs).toEqual([]);
      expect(store.localResult?.runId).toBe(current.runId);
      expect(current.result?.runId).toBe(current.runId);
      store.activate(context);
      expect(store.submissions[0]?.job).toEqual(minimum);
      expect(store.submissions[1]?.agentRef?.jobId).toBe("81");
      expect(store.submissions[1]?.job).toBeUndefined();
      expect(store.submissions[2]).toBe(original);
      expect(original.result).toBeUndefined();
      expect(store.historyRestriction?.job).toEqual({agentId: "5", jobId: "71", executionId: "72"});
      await expect(store.selectSubmission(original.runId)).rejects.toThrow("HTTP 403");
      expect(store.localResult).toBeNull();
      expect(reads).toEqual([original.runId]);
      store.activate(other);
      expect(store.localResult?.runId).toBe(current.runId);
    } finally { response.resolve(minimum); store.setVisible(false); }
  });

  it.each(["list", "report", "status", "status-only", "cancel-status-only", "cancel-denied", "cancel-wrong-job"])("applies a late %s restriction to the project that requested history", async cause => {
    const gate = deferred<void>(), remote = job("71","72");
    const cancelling = cause.startsWith("cancel-");
    if (cancelling) { remote.state = "running"; remote.executionReleased = false; remote.reportState = "pending"; }
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return input.location.kind === "local" ? receipt(input.runId) : remote;
      expect(input.operation).toBe(cancelling ? "cancel" : cause === "status-only" ? "status" : cause);
      await gate.promise;
      if (cause === "status-only" || cause === "cancel-status-only") return minimum;
      if (cause === "cancel-wrong-job") return {...minimum, executionId: "99"};
      throw Error(cause === "report" ? "HTTP 401" : "HTTP 403");
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run(target);
      const local = store.submissions[0]!;
      store.selectLocation({kind: "agent", agentId: "5"});
      await store.run({kind: "workflow", workflowId});
      const reading = cause === "list" ? store.refresh() : cause === "report" ? store.readAgentArchive(remote)
        : cancelling ? store.cancel(remote) : store.inspectJobStatus(context, remote);
      activateRun(store, {...context, ownerId: "8"});
      await store.run(target);
      const visible = store.localResult, allowed = store.captureHistoryAccess();
      gate.resolve();
      if (cause === "cancel-denied") await expect(reading).rejects.toThrow("HTTP 403");
      else await reading;
      expect(store.historyRestriction).toBeNull();
      expect(allowed()).toBe(true);
      expect(store.localResult).toBe(visible);
      store.activate(context);
      expect(store.submissions[1]).toBe(local);
      if (cause === "cancel-denied" || cause === "cancel-wrong-job") {
        expect(local.result?.runId).toBe(local.runId);
        expect(store.submissions[0]?.job).toEqual(remote);
        expect(store.historyRestriction).toBeNull();
        return;
      }
      expect(local.result).toBeUndefined();
      expect(store.submissions[0]?.agentRef?.jobId).toBe("71");
      expect(store.submissions[0]?.job).toBeUndefined();
      expect(store.historyRestriction).not.toBeNull();
    } finally { gate.resolve(); store.setVisible(false); }
  });

  it("ignores an earlier visit's denial once the project has been reopened and left again", async () => {
    const gate = deferred<void>();
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return receipt(input.runId);
      await gate.promise;
      throw Error("HTTP 403");
    }}, {storage: null});
    activateRun(store);
    const other = {...context, ownerId: "8"};
    try {
      const oldRead = store.refresh();
      store.activate(other);
      activateRun(store);
      await store.run(target);
      const result = store.localResult;
      store.activate(other);
      gate.resolve();
      await oldRead;
      store.activate(context);
      expect(store.historyRestriction).toBeNull();
      expect(store.localResult).toBe(result);
    } finally { gate.resolve(); store.setVisible(false); }
  });

  it("REC-3 rechecks independent history permission before uncovering completed local receipts",async()=>{
    let history=true;
    const store=createOnlineExecutionStore({onlineExecution:async input=>{
      if(input.operation==="materials")return {capabilities:["task.execute",...(history?["history.read"]:[])],credentials:[],attachments:[]};
      if(input.operation==="run")return input.target.kind==="suite"? receipt(input.runId):localResult(input.runId);
      throw Error("unexpected");
    }},{storage:null});
    activateRun(store);
    try{
      await store.run(target);
      await store.run({kind:"workflow",workflowId});
      await store.reloadMaterials(true);
      expect(store.submissions.every(item=>!!item.result)).toBe(true);
      expect(store.localResult).toBeTruthy();
      history=false;
      await store.reloadMaterials(true);
      expect(store.submissions.map(item=>item.result)).toEqual([undefined,undefined]);
      expect(store.localResult).toBeNull();
      expect(store.report).toBeNull();
      expect(store.historyRestriction).toBeTruthy();
    }finally{store.setVisible(false);}
  });
  it.each(["export", "list", "status", "submit"])("drops all suite output on %s denial and recovers only the authorized receipt", async cause => {
    let denied = true;
    const reads: string[] = [];
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return input.location.kind === "agent" ? minimum :
        input.target.kind === "suite" ? receipt(input.runId) : localResult(input.runId);
      if (input.operation === "status") return minimum;
      if (input.operation === "report") {
        expect(input.context).toEqual(context);
        expect(input.location).toEqual(location);
        reads.push(input.runId);
        if (!denied) return receipt(input.runId);
      }
      if (input.operation === "list" && !denied) return [];
      throw Error("HTTP 403");
    }}, {storage: null});
    activateRun(store);
    try {
      await store.run({kind:"workflow", workflowId});
      await store.run(target);
      await store.run(target);
      const [a,b,workflow] = store.submissions;
      const allowed = store.captureHistoryAccess(a!.runId);
      if (cause === "export") await expect(store.exportSuite(source(a!.runId), "en", new AbortController().signal)).rejects.toThrow("HTTP 403");
      if (cause === "list") await store.refresh();
      if (cause === "status") await store.inspectJobStatus(context, minimum);
      if (cause === "submit") { store.selectLocation({kind:"agent",agentId:"5"}); await store.run(target); }
      expect(allowed()).toBe(false);
      expect(a!.result).toBeUndefined();
      expect(b!.result).toBeUndefined();
      expect(workflow!.result?.output.kind).toBe("failure");
      expect(store.localResult).toBeNull();
      expect(store.report).toBeNull();
      await expect(store.selectSubmission(a!.runId)).rejects.toThrow("HTTP 403");
      expect(store.localResult).toBeNull();
      denied = false;
      await store.refresh();
      await store.selectSubmission(b!.runId);
      expect(reads).toEqual([a!.runId, b!.runId]);
      expect(store.localResult?.runId).toBe(b!.runId);
      expect(b!.result?.output.kind).toBe("suite");
      expect(a!.result).toBeUndefined();
      expect(allowed()).toBe(false);
    } finally { store.setVisible(false); }
  });

  it("invalidates just a missing local archive and preserves unrelated receipts on either side", async () => {
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") return receipt(input.runId);
      throw Error("HTTP 404");
    }}, {storage: null});
    activateRun(store);
    await store.run(target);
    await store.run(target);
    const [a,b] = store.submissions;
    const remote = job("76","77");
    store.jobs = [remote];
    await expect(store.exportSuite(source(b!.runId),"zh-CN",new AbortController().signal)).rejects.toThrow("HTTP 404");
    expect(b!.result).toBeUndefined();
    expect(store.localResult?.runId).toBe(a!.runId);
    await expect(store.selectSubmission(b!.runId)).rejects.toThrow("HTTP 404");
    expect(a!.result?.runId).toBe(a!.runId);
    expect(store.jobs).toEqual([remote]);
    await expect(store.readAgentArchive(remote)).rejects.toThrow("HTTP 404");
    expect(a!.result?.runId).toBe(a!.runId);
  });

  it.each(["revoke", "switch", "late-denial"])("discards a stale receipt after %s", async change => {
    const pending = deferred<void>();
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") throw Error("lost response");
      if (input.operation === "report") {
        await pending.promise;
        if (change !== "late-denial") return receipt(input.runId);
      }
      throw Error("HTTP 403");
    }}, {storage:null});
    activateRun(store);
    await expect(store.run(target)).rejects.toThrow("lost response");
    const original = store.submissions[0]!;
    const reading = store.selectSubmission(original.runId);
    if (change === "revoke") await store.refresh();
    else store.activate({...context,scope:{...context.scope,projectId:"44"}});
    pending.resolve();
    await reading;
    expect(original.result).toBeUndefined();
    expect(store.localResult).toBeNull();
    if (change !== "revoke") expect(store.historyRestriction).toBeNull();
  });

  it("clears a recovered report too and refuses a mismatched suite on a receipt read", async () => {
    let reads = 0;
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") throw Error("lost response");
      if (input.operation === "report") {
        const output = receipt(input.runId).output;
        if (output.kind !== "suite") throw Error("unexpected output");
        if (!reads++) return {executionId: input.runId, verdict: "passed", output};
        output.result.collectionId = workflowId;
        return {...receipt(input.runId), output};
      }
      throw Error("forbidden");
    }}, {storage: null});
    activateRun(store);
    await expect(store.run(target)).rejects.toThrow("lost response");
    const run = store.submissions[0]!;
    await store.selectSubmission(run.runId);
    expect(store.report?.output?.kind).toBe("suite");
    await store.refresh();
    expect(store.report).toBeNull();
    expect(run.localReport).toBeUndefined();
    await expect(store.selectSubmission(run.runId)).rejects.toThrow("fixed-input-mismatch");
    expect(store.localResult).toBeNull();
  });

  it("forgets the displayed output even if its submission was evicted", async () => {
    const store = createOnlineExecutionStore({onlineExecution: async () => { throw Error("HTTP 403"); }}, {storage:null});
    activateRun(store);
    store.localResult = receipt(crypto.randomUUID());
    store.resultSelection = {kind:"local",runId:store.localResult.runId};
    await store.refresh();
    expect(store.localResult).toBeNull();
  });

  it("does not publish an in-flight local completion after history access was withdrawn", async () => {
    const gate = deferred<void>();
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation === "run") { await gate.promise; return receipt(input.runId); }
      if (input.operation === "report") return receipt(input.runId);
      throw Error("HTTP 403");
    }}, {storage:null});
    activateRun(store);
    const running = store.run(target);
    await store.refresh();
    gate.resolve();
    await running;
    const run = store.submissions[0]!;
    expect(run.pending).toBe(false);
    expect(run.result).toBeUndefined();
    expect(store.localResult).toBeNull();
    await store.selectSubmission(run.runId);
    expect(store.localResult?.runId).toBe(run.runId);
  });
});
it.each(["full","denied"])("rejects a late restored stress status after polling downgraded the same job (%s)", async late => {
  const db = new Map<string,string>(), storage = {getItem:(key:string)=>db.get(key) ?? null,setItem:(key:string,value:string)=>{db.set(key,value);}};
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const plan = StressPlanSchema.parse({formatVersion:1,target:{kind:"workflow",workflowId},load:{kind:"constant-vus",vus:1},termination:{maxIterations:2}});
  project.stressPlans = [{formatVersion:1,id:"saved",name:"Private plan",updatedAt:1,plan}];
  const runId = "10000000-0000-4000-8000-000000000003", remote = job("71","72");
  remote.state = "running"; remote.executionReleased = false; remote.reportState = "pending";
  remote.task.contractProjectId = project.id; remote.task.target = {kind:"stress",plan};
  const location = {kind:"agent" as const,agentId:"5"};
  rememberStressLink(storage,{context,runId,submittedAt:"2026-12-01T00:00:00.000Z",target:{kind:"stress",stressPlanId:"saved",stressVersion:"1"},
    location,pending:false,error:"",job:remote},remote.task.manifestHash,project.id);
  const minimum:OnlineJob = {jobId:"71",executionId:"72",agentId:"5",scope:context.scope,view:"active-status",
    state:"running",cancelState:"none",executionReleased:false,canCancel:true};
  const gate = deferred<void>(), reads:string[] = [];
  let statuses = 0;
  const store = createOnlineExecutionStore({onlineExecution:async input=>{
    reads.push(input.operation);
    if (input.operation==="list") return [remote];
    if (input.operation!=="status" || input.runId!=="71") throw Error("Unexpected read");
    const call = ++statuses;
    if (call===1) {
      await gate.promise;
      if (late==="denied") throw Error("HTTP 403");
    }
    return call===2 ? minimum : remote;
  }},{storage});
  activateRun(store);
  try {
    store.project=project;store.saved=JSON.stringify(project);
    await store.refresh();
    expect(store.submissions[0]).toMatchObject({runId,targetName:"Private plan",restoredStress:true});
    const pending = store.selectSubmission(runId);
    await store.refreshActive();
    expect(reads).toEqual(["list","status","status"]);
    expect(store.jobs).toEqual([minimum]);
    expect(store.submissions).toEqual([]);
    const restriction = store.historyRestriction;
    gate.resolve();
    await expect(pending).rejects.toThrow("run-record-unavailable");
    expect(store.historyRestriction).toBe(restriction);
    expect(store.jobs).toEqual([minimum]);
    expect(store.submissions).toEqual([]);
    expect(store.report).toBeNull();
    expect(store.resultSelection).toBeNull();
    await store.refresh();
    await store.selectSubmission(runId);
    expect(store.submissions[0]).toMatchObject({runId,targetName:"Private plan"});
    expect(store.resultSelection).toEqual({kind:"agent",job:remote});
    expect(reads).toEqual(["list","status","status","list","status"]);
  } finally {gate.resolve();store.setVisible(false);}
});
it("drops other agent selections and pending history reads when a workflow visit loses project history access", async () => {
  const a=job("10","30"), b=job("11","31"), c=job("12","32");
  const page=deferred<OnlineJob[]>(), report=deferred<unknown>();
  const store=createOnlineExecutionStore({onlineExecution:async input=>{
    if(input.operation==="list") return page.promise;
    if(input.operation==="run") return c;
    if(input.operation==="report") {
      if(input.runId===a.jobId) throw Error("HTTP 403");
      if(input.runId===b.jobId) return report.promise;
      return {executionId:c.executionId,verdict:"passed"};
    }
    throw Error("Unexpected operation");
  }},{storage:null});
  activateRun(store);
  try {
    const location={kind:"agent" as const,agentId:"5"};
    store.selectLocation(location);
    await store.run({kind:"workflow",workflowId});
    store.jobs=[b,c];
    await store.inspect(c);
    expect(store.report?.executionId).toBe(c.executionId);
    const refreshing=store.refresh(), inspecting=store.inspect(b,()=>true,true);
    await expect(store.readWorkflowReport(context,location,a.jobId,a.executionId)).rejects.toThrow("HTTP 403");
    expect.soft(store.resultSelection).toBeNull();
    expect.soft(store.report).toBeNull();
    expect.soft(store.submissions[0]?.job).toBeUndefined();
    expect(store.submissions[0]?.agentRef?.jobId).toBe(c.jobId);
    page.resolve([b,c]); report.resolve({executionId:b.executionId,verdict:"passed"});
    await Promise.all([refreshing,inspecting]);
    expect(store.jobs).toEqual([]);
    expect(store.report).toBeNull();
    expect(store.resultSelection).toBeNull();
    expect(store.submissions[0]?.job).toBeUndefined();
  } finally {store.setVisible(false);}
});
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
it.each([true, false])("RA-24 consumes only the submitted binding after a stopped local invocation (new binding %s)", async changed => {
  const old = { refId: "before", version: "1", hash: "a".repeat(64) };
  const next = { refId: "after", version: "2", hash: "b".repeat(64) };
  const seen: unknown[] = [];
  const store: ReturnType<typeof createOnlineExecutionStore> = createOnlineExecutionStore({ onlineExecution: async input => {
    if (input.operation === "cancel") return { executionId: input.runId, verdict:"cancelled", executionFact:"uncertain" };
    if (input.operation !== "run") throw Error("unexpected");
    seen.push(input.materials.attachmentPaths);
    if (seen.length > 1) return localResult(input.runId);
    if (changed) store.updateAttachmentPaths({ "new.csv": next });
    await store.cancelLocal();
    return { executionId: input.runId, verdict: "cancelled", executionFact: "started", reasonCode: "local-run-cancelled" };
  } }, { storage:null });
  activateRun(store);
  try {
    store.updateAttachmentPaths({ "before.csv": old });
    const locator = {workspaceId:"ws",groupId:"group",projectId:"project",collectionId:"collection",folderIds:[],apiId:"api"};
    const request = ApiRequestSchema.parse({ protocol: "http", method: "GET", baseUrl: "https://synthetic.test", path: "/slow", pathParams: [], cookies: [], headers: [], query: [], auth: { kind: "none" }, body: { kind: "none" } });
    const invocation = DebugInvocationSchema.parse({ mode: "request", locator, request, parameters: {}, fields: [] });
    await store.run({kind:"debug", invocation});
    expect(store.submissions[0]?.localReport?.verdict).toBe("cancelled");
    expect(store.temporaryBindings).toBe(changed);
    await store.run({kind:"workflow", workflowId});
    expect(seen).toEqual([{ "before.csv": old }, changed ? { "new.csv": next } : {}]);
  } finally { store.setVisible(false); }
});
it.each(["add", "stop-and-add", "replace", "reselect", "unbind"] as const)(
  "consumes submitted temporary paths without discarding later edits through the materials dialog (%s)", async change => {
    const original = { refId: "orig", version: "1", hash: "a".repeat(64) };
    const first = { refId: "first", version: "1", hash: "b".repeat(64) };
    const next = { refId: "next", version: "2", hash: "c".repeat(64) };
    const defaults = { version: "5", attachmentPaths: { "case.csv": original } };
    const sent: unknown[] = [];
    const store: ReturnType<typeof createOnlineExecutionStore> = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "materials") return {
        credentials: [], attachments: [original, first, next].map(row => ({ ...row, kind: "file", size: 1 })),
        capabilities: ["task.execute", "material.read", "attachment.manage"], defaults,
      };
      if (input.operation === "cancel") return { executionId: input.runId, verdict: "cancelled", executionFact: "uncertain" };
      if (input.operation !== "run") throw Error("unexpected write");
      sent.push(input.materials.attachmentPaths);
      if (sent.length === 1) {
        if (change === "unbind") store.unbindAttachment("case.csv");
        else if (change === "replace" || change === "reselect") store.bindAttachment("case.csv", change === "replace" ? "next" : "first");
        else store.bindAttachment("later.csv", "next");
        if (change === "stop-and-add") {
          await store.cancelLocal();
          return { executionId: input.runId, verdict: "cancelled", executionFact: "started", reasonCode: "local-run-cancelled" };
        }
      }
      return localResult(input.runId);
    } }, { storage: null });
    activateRun(store);
    try {
      await store.reloadMaterials();
      store.bindAttachment("case.csv", "first");
      store.bindAttachment("once.csv", "first");
      const locator = {workspaceId:"ws",groupId:"group",projectId:"project",collectionId:"collection",folderIds:[],apiId:"api"};
      const request = ApiRequestSchema.parse({ protocol: "http", method: "GET", baseUrl: "https://synthetic.test", path: "/slow",
        pathParams: [], cookies: [], headers: [], query: [], auth: { kind: "none" }, body: { kind: "none" } });
      const invocation = DebugInvocationSchema.parse({ mode: "request", locator, request, parameters: {}, fields: [] });
      await store.run({kind:"debug", invocation});
      expect(store.temporaryBindings).toBe(true);
      await store.run({kind:"workflow", workflowId});
      const wanted = change === "unbind" ? {} : change === "replace" ? { "case.csv": next } :
        change === "reselect" ? { "case.csv": first } : { "case.csv": original, "later.csv": next };
      expect(sent).toEqual([{ "case.csv": first, "once.csv": first }, wanted]);
      expect(store.temporaryBindings).toBe(false);
      expect(store.materials.attachmentPaths).toEqual(defaults.attachmentPaths);
    } finally { store.setVisible(false); }
  },
);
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
  it.each(["same","known","newer","denied","switch"] as const)("CASE-8 checks the live project before applying reviewed edits · %s", async trigger => {
    const initial = projectView("1", project.name);
    const revised = projectView("2", "Modified remotely");
    const check = vi.fn(async () => trigger !== "denied");
    const reads: string[] = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      reads.push(input.operation);
      if (input.operation !== "assets") throw new Error("No business execution or write");
      return trigger === "newer" || trigger === "known" ? revised : initial;
    } }, { storage: null, recheckRole: check });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    try {
      if (trigger === "known") await store.checkForUpdates();
      const validation = store.verifyReviewSource();
      if (trigger === "switch") { store.setVisible(false); store.setVisible(true); }
      expect(await validation).toBe(trigger === "same");
      expect(reads).toEqual(trigger === "switch" || trigger === "denied" ? [] : ["assets"]);
      expect(store.view?.assets.version).toBe("1");
      expect(store.project?.name).toBe(project.name);
    } finally { store.setVisible(false); }
  });
  it.each(["older", "hash", "identity", "scope", "broken"] as const)("CASE-8 refuses stale or inconsistent read receipts · %s", async trigger => {
    const initial = projectView("2", project.name);
    const observed = projectView(trigger === "older" ? "1" : "2", project.name);
    if (trigger === "hash") observed.assets.manifestHash = "b".repeat(64);
    if (trigger === "identity") observed.assets.contractProjectId = workflowId;
    if (trigger === "scope") observed.assets.projectId = "77";
    if (trigger === "broken") observed.project = null;
    const store = createOnlineExecutionStore({onlineExecution: async input => {
      if (input.operation !== "assets") throw new Error("No writes");
      return observed;
    }}, {storage:null, recheckRole:async () => true});
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context,initial);
    try {
      expect(await store.verifyReviewSource()).toBe(false);
      if (trigger === "older" || trigger === "hash") expect(store.view?.assets).toEqual(initial.assets);
      if (trigger === "broken") {
        expect(store.projectAccessLost).toBe(false);
        expect(store.projectReadIssue).toBe("online-project-content-unavailable");
        expect(store.project?.name).toBe(project.name);
      }
    } finally { store.setVisible(false); }
  });
  it.each([true,false])("BACK-22 checks read access after a denied edit and ignores earlier successful reads (readable=%s)", async readable=>{
    const initial=projectView("1",project.name);
    const flow={executionVersion:2 as const,inputs:{},outputs:{},limits:{maxConcurrency:4,timeoutMs:300000},
      id:workflowId,name:"Independent access check",status:"draft" as const,nodes:[],edges:[]};
    let release!:()=>void;
    const earlier=new Promise<void>(resolve=>{release=resolve;});
    const calls:string[]=[];
    const recheckRole=vi.fn(async()=>true);
    const store=createOnlineExecutionStore({onlineExecution:async input=>{
      calls.push(input.operation);
      if(input.operation==="saveAssetEdit")return {status:"rejected",reason:"authorization"};
      if(input.operation!=="assets")throw Error("unexpected operation "+input.operation);
      if(calls.length===1) {await earlier;return initial;}
      if(!readable)throw new Error("online-project-access-lost");
      return initial;
    }},{storage:null,recheckRole});
    store.activate(context);store.setVisible(true);store.acceptDirectoryView(context,initial);
    const earlierRead=store.checkForUpdates();
    try {
      const saved=store.saveAssetEdit({kind:"workflow-create",workflow:flow},initial.project!,"create-flow","Draft");
      await vi.waitFor(()=>expect(calls).toEqual(["assets","saveAssetEdit","assets"]));
      expect(await saved).toBeNull();
      expect(store.projectAccessLost).toBe(!readable);
      expect(recheckRole).toHaveBeenCalledTimes(readable ? 1 : 0);
      if(readable)expect(store.saveFeedback).toMatchObject({reason:"authorization"});
      else {
        expect(store.saveFeedback).toBeNull();
        expect(store.view).toBeNull();
      }
    } finally {release();await earlierRead;}
    expect(store.projectAccessLost).toBe(!readable);
    expect(!!store.project).toBe(readable);
    store.setVisible(false);
  });
  it("BACK-22 fences new edits until role revalidation finishes and preserves an unresolved write", async () => {
    const initial = projectView("1", project.name);
    const workflow = { executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: workflowId, name: "Draft", status: "draft" as const, nodes: [], edges: [] };
    let release!: () => void;
    const check = new Promise<void>(resolve => { release = resolve; });
    const recheckRole = vi.fn(async () => { await check; return true; });
    let saves = 0;
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "assets") return initial;
      if (input.operation === "saveAssetEdit") return ++saves === 1 ? { status:"rejected", reason:"authorization" } : { status:"unknown" };
      throw new Error("Unexpected operation");
    } }, { storage: null, recheckRole });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    const save = (subject = "create") => store.saveAssetEdit({kind:"workflow-create",workflow}, initial.project!, subject, "Draft");
    try {
      const first = save();
      await vi.waitFor(() => expect(recheckRole).toHaveBeenCalledWith(context, expect.any(Function)));
      expect(store.recheckingAccess).toBe(true);
      expect(await save()).toBeNull();
      expect(await save("other")).toBeNull();
      expect(saves).toBe(1);
      release(); await first;
      expect(store.recheckingAccess).toBe(false);
      await save();
      expect(saves).toBe(2);
      expect(store.saveFeedback?.status).toBe("unknown");
    } finally { release(); store.setVisible(false); }
  });
  it("BACK-22 cannot unlock a newer visit with a late role response", async () => {
    const initial = projectView("1", project.name);
    const workflow = { executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: workflowId, name: "Old visit", status: "draft" as const, nodes: [], edges: [] };
    const responses: Array<{resolve: () => void; current: () => boolean}> = [];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "assets") return initial;
      if (input.operation === "saveAssetEdit") return { status:"rejected", reason:"authorization" };
      throw new Error("Unexpected operation");
    } }, { storage: null, recheckRole: async (_, current) => {
      await new Promise<void>(resolve => { responses.push({resolve, current}); });
      return true;
    } });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    const first = store.saveAssetEdit({kind:"workflow-create",workflow}, initial.project!, "create", "Draft");
    try {
      await vi.waitFor(() => expect(responses).toHaveLength(1));
      store.setVisible(false); store.setVisible(true);
      const current = store.checkForUpdates();
      await vi.waitFor(() => expect(responses).toHaveLength(2));
      responses[0]!.resolve();
      await first;
      expect(store.recheckingAccess).toBe(true);
      expect(responses[0]!.current()).toBe(false);
      expect(responses[1]!.current()).toBe(true);
      responses[1]!.resolve();
      expect(await current).toBe(true);
      expect(store.recheckingAccess).toBe(false);
    } finally { responses.forEach(r => r.resolve()); store.setVisible(false); }
  });
  it("BACK-22 retains the need to verify permissions when inactive asset caches are disabled", async () => {
    const initial = projectView("1", project.name);
    const workflow = { executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: workflowId, name: "Inactive", status: "draft" as const, nodes: [], edges: [] };
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    const recheckRole = vi.fn(async () => true).mockResolvedValueOnce(false);
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "saveAssetEdit") { await delayed; return { status: "rejected", reason: "authorization" }; }
      if (input.operation === "assets") return initial;
      throw new Error("Unexpected operation");
    } }, { storage: null, recheckRole, preferences: { maxInactiveContexts: 0, inactiveTtlMinutes: 30, maxInactivePayloadMiB: 1 } });
    store.activate(context); store.setVisible(true); store.acceptDirectoryView(context, initial);
    try {
      const save = store.saveAssetEdit({kind:"workflow-create",workflow}, initial.project!, "create", "Draft");
      store.activate({...context, scope: {...context.scope, projectId:"34"}});
      release(); await save;
      expect(store.cacheUsage.inactiveContexts).toBe(0);
      expect(store.recheckingAccess).toBe(false);
      expect(recheckRole).not.toHaveBeenCalled();
      store.activate(context);
      expect(store.recheckingAccess).toBe(true);
      expect(await store.checkForUpdates()).toBe(false);
      expect(store.projectReadIssue).toBe("online-project-content-unavailable");
      expect(store.recheckingAccess).toBe(true);
      expect(await store.checkForUpdates()).toBe(true);
      expect(store.projectReadIssue).toBe("");
      expect(recheckRole).toHaveBeenCalledTimes(2);
      expect(store.recheckingAccess).toBe(false);
    } finally { release(); store.setVisible(false); }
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
  it("explains a missing HTTPS entry point and does not continue into execution preparation",async()=>{
    const calls:string[]=[];
    const store=createOnlineExecutionStore({onlineExecution:async input=>{
      calls.push(input.operation);throw new Error("Error: execution-requires-https");
    }},{storage:null});
    store.activate({...context,serverId:"http://127.0.0.1:8080/api/v1"});store.setVisible(true);
    await store.load();
    expect(store.projectReadIssue).toBe("execution-requires-https");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(kind=>kind==="assets")).toBe(true);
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
  it("REC-15 rechecks only the interrupted local run after session renewal, never submits twice", async () => {
    const calls:string[]=[];
    const reports:string[]=[];
    const store=createOnlineExecutionStore({onlineExecution:async input=>{
      if(input.operation==="run"){calls.push(input.runId);throw Error("online-session-changed");}
      if(input.operation==="report"){reports.push(input.runId);return {executionId:input.runId,verdict:"passed",executionFact:"started"};}
      throw Error("unexpected");
    }});
    try{
      activateAt(store,at(1));
      await expect(store.run({kind:"workflow",workflowId})).rejects.toThrow("online-session-changed");
      expect(store.protectedProjects(at(1).serverId.replace(/\/api\/v1$/,"")).size).toBe(1);
      store.activate(at(2));await store.recheckInterrupted();
      expect(reports).toEqual([]);
      activateAt(store,at(1));
      await Promise.all([store.recheckInterrupted(),store.recheckInterrupted()]);
      await store.recheckInterrupted();
      expect(reports).toEqual(calls);
      expect(calls).toHaveLength(1);
      expect(store.report?.verdict).toBe("passed");
      expect(store.protectedProjects(at(1).serverId.replace(/\/api\/v1$/,"")).size).toBe(0);
    }finally{store.setVisible(false);}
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
  it.each(["partial", "uncertain", "not-started"])("ST-06 publishes a %s stress cancellation before visiting the record", async mode => {
    let release!: (error: Error) => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({ formatVersion:1,target:{kind:"workflow",workflowId},load:{kind:"constant-vus",vus:1},termination:{maxIterations:2} });
    project.stressPlans = [{formatVersion:1,id:"saved",name:"Saved",updatedAt:0,plan}];
    const store = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation === "run") return new Promise<never>((_, reject) => { release = reject; entered(); });
      if (input.operation !== "cancel") throw Error("unexpected-operation");
      if (mode !== "partial") return { executionId:input.runId,verdict:"cancelled",executionFact:mode,reasonCode:"local-run-cancelled" };
      const result = stressV2Report(); result.plan=plan; result.target=plan.target; result.projectId=project.id;
      result.verdict={status:"aborted",passed:false,violations:[]};
      result.completeness.execution={complete:false,reasons:["cancelled"]};
      // The desktop host projects the worker result to JSON before validating the IPC envelope.
      return OnlineLocalResultSchema.parse({ ...localResult(input.runId), output: JSON.parse(JSON.stringify({ kind: "stress", result })) });
    } });
    activateRun(store); store.project=project; store.saved=JSON.stringify(project);
    try {
      store.confirmStressOrigins(plan, ["http://127.0.0.1:8123"]);
      const run = store.run({kind:"stress",plan}); await started;
      const id = store.activeStressLocalRunId;
      await store.cancelLocal();
      release(new Error("local-run-cancelled")); await run;
      expect(store.submissions[0]).toMatchObject({runId:id,pending:false,error:"",stopRequested:true});
      if (mode === "partial") expect(store.submissions[0]?.result).toMatchObject({runId:id,output:{kind:"stress",result:{verdict:{status:"aborted"}}}});
      else expect(store.submissions[0]?.localReport).toMatchObject({executionId:id,verdict:"cancelled",executionFact:mode});
    } finally { store.setVisible(false); }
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
