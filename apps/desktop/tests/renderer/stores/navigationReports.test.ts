import { expect, it, vi } from "vitest";
import type { RunResult, WorkflowRunResult } from "@apitern/core";
import { newWorkbenchPosition } from "../../../src/renderer/src/stores/workbenchPosition.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { clearReports, recallReport, restoreWorkflowReport, retainReport, watchOnlineReportAccess } from "../../../src/renderer/src/stores/navigationReports.js";

it("recovers the first of three visits only from its project, digest and invocation", async () => {
  const project = { workspaceId:"w", groupId:"g", projectId:"p" };
  const scope = newWorkbenchPosition();
  const result = (invocationId: string): WorkflowRunResult & {archiveFile: string; archiveDigest: string} => ({
    workflowId: "flow", workflowName: "Orders", invocationId, status: "enabled", nodeResults: [], startedAt: "now", finishedAt: "then",
    passed: 0, failed: 0, total: 0, skipped: 0, warnings: [], archiveFile: invocationId + ".json", archiveDigest: invocationId.repeat(64),
  });
  const archived = (id:string): RunResult => ({ projectId: project.projectId, workflowId: "flow", workflowDetail:result(id),
    executionIdentity: { projectId:"p", definitionRevision:"rev", invocationId:id }, collectionId:"module",
    collectionName:"Orders", startedAt:"now", finishedAt:"then", total:0, passed:0, failed:0, cases:[] });
  const [first, second] = ["a","b","c"].map(id => retainReport(scope, {result:result(id)}));
  expect(recallReport(scope,first!)).toBeUndefined();
  const api = { runsGet: vi.fn().mockResolvedValueOnce(archived("c")).mockResolvedValue(archived("a")), onlineExecution: vi.fn() };
  const restore = () => restoreWorkflowReport(scope,first!,"flow",api,project,null,()=>true);
  expect(await restore()).toBe(false);
  expect(recallReport(scope,second!)?.result.invocationId).toBe("b");
  expect(await restore()).toBe(true);
  expect(api.runsGet).toHaveBeenLastCalledWith("a.json",{scope:project,digest:"a".repeat(64)});
  expect(recallReport(scope,first!)?.result.invocationId).toBe("a");
  clearReports(scope);
  expect(await restore()).toBe(false);
  expect(api.runsGet).toHaveBeenCalledTimes(2);
  expect(api.onlineExecution).not.toHaveBeenCalled();
});

function onlineVisits(mode: "local" | "agent") {
  const scope = newWorkbenchPosition();
  const project = {workspaceId:"1",groupId:"2",projectId:"3"};
  const context = {serverId:"https://service.example/api/v1",ownerId:"4",scope:project};
  const location = mode==="local" ? {kind:"local" as const} : {kind:"agent" as const,agentId:"5"};
  function visit(invocationId:string, i:number) {
    const runId = mode==="local" ? "12345678-abcd-4000-8000-00000000001"+i : String(10+i);
    const executionId = mode==="local" ? runId : String(30+i);
    const result: WorkflowRunResult = {workflowId:"flow",workflowName:invocationId,invocationId,status:"enabled",
      startedAt:"now",finishedAt:"then",nodeResults:[],total:0,passed:0,failed:0,skipped:0,warnings:[]};
    const online = {source:{kind:"online" as const,context},executionId,report:{kind:"online" as const,location,runId}};
    const key = retainReport(scope,{result,online});
    const archive = (override:Partial<WorkflowRunResult> = {}) => {
      const output = {kind:"workflow",result:{...result,...override}};
      return mode==="local"
        ? {runId,location,snapshotId:"1",manifestHash:"a".repeat(64),runtimeCompatibilityId:"v1",scriptTimeoutMs:500,output}
        : {executionId,verdict:"passed",output};
    };
    return {key,archive,result,online,request:{operation:"report",context,location,runId}};
  }
  const a = visit("A",0), b = visit("B",1), c = visit("C",2);
  scope.workflowReport = c.key;
  const api = {runsGet:vi.fn(),onlineExecution:vi.fn()};
  const execution = createOnlineExecutionStore(api,{storage:null});
  execution.activate(context);
  execution.setVisible(true);
  const positions = new Map([["active",{owner:context.serverId,position:scope}]]);
  const stop = watchOnlineReportAccess(execution,positions);
  const restore = (key:string) => restoreWorkflowReport(scope,key,"flow",api,project,execution,()=>true);
  const dispose = () => { stop(); execution.setVisible(false); };
  return {a,b,c,scope,context,api,execution,positions,restore,dispose};
}

it.each(["local","agent"] as const)("rechecks the exact online %s receipt without opening or reissuing another run",async mode=>{
  const {a,scope,context,api,execution,restore,dispose} = onlineVisits(mode);
  try {
    api.onlineExecution.mockResolvedValueOnce(a.archive({invocationId:"later"})).mockResolvedValue(a.archive());
    execution.activate({...context,ownerId:"9"});
    expect(await restore(a.key)).toBe(false);
    expect(api.onlineExecution).not.toHaveBeenCalled();
    execution.activate(context);
    expect(await restore(a.key)).toBe(false);
    expect(await restore(a.key)).toBe(true);
    expect(recallReport(scope,a.key)?.result.invocationId).toBe("A");
    expect(api.onlineExecution.mock.calls).toEqual([[a.request],[a.request]]);
    expect(api.runsGet).not.toHaveBeenCalled();
  } finally {dispose();}
});

it.each(["local","agent"] as const)("invalidates cached online %s visits on denial and rereads only after reauthorization", async mode => {
  const {a,b,c,scope,context,api,execution,positions,restore,dispose} = onlineVisits(mode);
  try {
    const inactive = newWorkbenchPosition(), local = newWorkbenchPosition(), other = newWorkbenchPosition();
    positions.set("inactive",{owner:context.serverId,position:inactive});
    positions.set("local",{owner:"local",position:local});
    positions.set("other",{owner:context.serverId,position:other});
    const inactiveKey = retainReport(inactive,{result:b.result,online:b.online});
    const localKey = retainReport(local,{result:b.result});
    const otherContext = {...context,scope:{...context.scope,projectId:"8"}};
    const otherKey = retainReport(other,{result:b.result,online:{...b.online,source:{kind:"online",context:otherContext}}});
    api.onlineExecution.mockRejectedValue(new Error("HTTP 403"));
    expect(recallReport(scope,a.key)).toBeUndefined();
    expect(recallReport(scope,b.key)?.result.invocationId).toBe("B");
    await expect(restore(a.key)).rejects.toThrow("HTTP 403");
    expect(execution.historyRestriction).toEqual(mode==="agent" ? {job:{agentId:"5",jobId:"10",executionId:"30"}} : {});
    expect(scope.workflowReport).toBe("");
    expect(recallReport(scope,b.key)).toBeUndefined();
    expect(recallReport(scope,c.key)).toBeUndefined();
    expect(recallReport(inactive,inactiveKey)).toBeUndefined();
    expect(recallReport(local,localKey)?.result.invocationId).toBe("B");
    expect(recallReport(other,otherKey)?.result.invocationId).toBe("B");
    await expect(restore(b.key)).rejects.toThrow("HTTP 403");
    api.onlineExecution.mockResolvedValueOnce(b.archive({workflowName:"Authorized B"}));
    expect(await restore(b.key)).toBe(true);
    expect(recallReport(scope,b.key)?.result.workflowName).toBe("Authorized B");
    execution.activate({...context,ownerId:"9"});
    expect(await restore(b.key)).toBe(false);
    expect(api.onlineExecution.mock.calls).toEqual([[a.request],[b.request],[b.request]]);
    expect(api.runsGet).not.toHaveBeenCalled();
  } finally {dispose();}
});

it("keeps other cached visits when only the evicted agent job is missing",async()=>{
  const {a,b,c,scope,api,execution,restore,dispose} = onlineVisits("agent");
  try {
    const oldA = execution.captureHistoryAccess(a.request.runId), oldB = execution.captureHistoryAccess(b.request.runId);
    api.onlineExecution.mockRejectedValue(new Error("HTTP 404"));
    await expect(restore(a.key)).rejects.toThrow("HTTP 404");
    expect(oldA()).toBe(false);
    expect(oldB()).toBe(true);
    expect(scope.workflowReport).toBe(c.key);
    expect(await restore(b.key)).toBe(true);
    expect(await restore(c.key)).toBe(true);
    expect(api.onlineExecution.mock.calls).toEqual([[a.request]]);
  } finally {dispose();}
});

it("does not clear authorized visits on transport failure or a previous session's late denial",async()=>{
  const {a,b,scope,context,api,execution,restore,dispose} = onlineVisits("agent");
  try {
    api.onlineExecution.mockRejectedValueOnce(new Error("HTTP 503")).mockRejectedValueOnce(new Error("HTTP 403"));
    await expect(restore(a.key)).rejects.toThrow("HTTP 503");
    const pending = restore(a.key);
    execution.activate({...context,ownerId:"9"});
    execution.activate(context);
    expect(await pending).toBe(false);
    expect(execution.historyRestriction).toBeNull();
    expect(await restore(b.key)).toBe(true);
    expect(recallReport(scope,b.key)?.result.invocationId).toBe("B");
    expect(api.onlineExecution.mock.calls).toEqual([[a.request],[a.request]]);
  } finally {dispose();}
});

it("does not repopulate the report cache with a read started before access was revoked",async()=>{
  const {a,scope,api,execution,restore,dispose} = onlineVisits("agent");
  try {
    let reply!: (value:unknown) => void;
    api.onlineExecution.mockReturnValueOnce(new Promise(resolve=>{reply=resolve;})).mockRejectedValueOnce(new Error("HTTP 403"));
    const pending = restore(a.key);
    await execution.refresh();
    expect(execution.historyRestriction).toBeTruthy();
    reply(a.archive());
    expect(await pending).toBe(false);
    expect(recallReport(scope,a.key)).toBeUndefined();
  } finally {dispose();}
});
