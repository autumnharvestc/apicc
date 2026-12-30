import { expect, it } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunResult } from "@apitern/core";
import { createSuiteExporter } from "../../../src/main/online/suiteExport.js";
import { OnlineExecutionInputSchema, SuiteExportResultSchema } from "../../../src/shared/online/execution.js";
import { createOnlineExecutionHost } from "../../../src/main/online/execution.js";
import { createOnlineSession } from "../../../src/main/online/session.js";
import { createOnlineClient } from "../../../src/main/online/client.js";

const context = { serverId: "https://server.test/api/v1", ownerId: "7", scope: { workspaceId: "1", groupId: "2", projectId: "3" } };
const suiteRunId = "34f44554-5bc1-437d-9d45-d3d29ff17237";
const suiteId = "eb98ced0-9ff7-4a7e-ac41-56c001ed7e3d";
const projectId = "d0e54644-5b16-4437-9d4f-b4e983ec1d33";
const localId = "b252990c-881a-4189-82fd-973b5e75ab14";
const source = { location: { kind:"agent" as const, agentId: "5" }, runId:"99", executionId:"100", suiteRunId, suiteId, projectId };
const prepare = { operation: "prepareSuiteExport", context, source } as const;

const result: RunResult = {
  collectionId: suiteId, collectionName: "Suite <script>alert(1)</script>", startedAt:"2026-11-01T00:00:00Z", finishedAt:"2026-11-01T00:00:02Z",
  total: 2, passed: 1, failed: 1,
  suite: { suiteRunId, projectId, definitionRevision: "rev", verdict: "failed", total:2, passed:1, failed:1, skipped:0,
    entries: [0,1].map(suiteRow => ({ entryId:"order", suiteRow, kind:"case", status:suiteRow ? "failed" : "passed" })) },
  cases: [0,1].map(suiteRow => ({ entryId:"order", suiteRow, apiId:"api", caseId:"case", apiName:"orders",
    caseName:"query", durationMs:5, passed:!suiteRow, assertions:[{pass:!suiteRow,message:suiteRow ? "$.item expected not-present received beta" : "ok"}] })),
};
const local = { location: {kind:"local" as const}, runId:localId, suiteRunId, suiteId, projectId };
const rerun = {sourceRunId:localId,projectId,definitionRevision:"e".repeat(64),environmentId:"stage",entryId:"order",
  dataDigest:"sha256:"+"d".repeat(64),rowIndex:1};
function replayedCase(): RunResult {
  const {suiteRow: _outer, ...row} = result.cases[1]!;
  return {...result,total:1,passed:0,suite:{...result.suite!,total:1,passed:0,definitionRevision:rerun.definitionRevision,
    environmentId:rerun.environmentId,rerun:{...rerun},entries:[{entryId:"order",kind:"case",status:"failed"}]},
    cases:[{...row,row:1,evidence:{state:"not-collected",truncated:false,scriptDiagnostics:"not-collected",
      identity:{projectId,suiteRunId,entryId:"order",definitionRevision:rerun.definitionRevision,environmentId:"stage",rowIndex:1}}}]};
}

it.each(["missing","empty","duplicate","rerun","counter","project","revision"])("rejects inconsistent suite records before publication (%s)",async reason=>{
  const record=reason==="rerun" || reason==="counter" ? replayedCase() : structuredClone(result);
  const entries=record.suite!.entries!;
  if(reason==="project" || reason==="revision") record.executionIdentity={
    projectId:reason==="project"?suiteId:projectId, definitionRevision:reason==="revision"?"other":"rev"
  };
  if(reason==="missing") entries[1]!.suiteRow=2;
  if(reason==="empty") entries.length=0;
  if(reason==="duplicate") entries.push({...entries[1]!});
  if(reason==="rerun") record.suite!.rerun!.rowIndex=0;
  if(reason==="counter") {
    delete record.cases[0]!.row;
    delete record.suite!.rerun!.rowIndex;
  }
  const folder=mkdtempSync(join(tmpdir(),"apicc-suite-identity-"));
  try {
    const session=createSuiteExporter(), owner={};
    const step=await session.prepare(owner,context,local,{choose:async()=>folder,check:async()=>{},assertCurrent(){},read:async()=>record});
    if(step.state!=="ready")throw Error("missing ticket");
    await expect(session.finish(owner,context,step.ticket,true)).rejects.toThrow("suite-export-unavailable");
    expect(readdirSync(folder)).toEqual([]);
  } finally { rmSync(folder,{recursive:true,force:true}); }
});

it.each(["legacy","workflow","independent"])("exports a valid %s record without conflating the row axes",async kind=>{
  const record=kind==="independent" ? replayedCase() : structuredClone(result);
  if(kind==="legacy") delete record.suite!.entries;
  if(kind==="workflow") {
    record.suite!.entries![1]={entryId:"process",suiteRow:1,kind:"workflow",workflowId:"flow",status:"failed"};
    record.cases[1]={...record.cases[1]!,entryId:"process",nodeId:"node",row:3,evidence:{state:"collected",truncated:false,
      scriptDiagnostics:"not-collected",identity:{projectId,suiteRunId,definitionRevision:"workflow-revision",
        entryId:"process",workflowId:"flow",nodeId:"node",suiteRow:1,rowIndex:3}}};
  }
  const folder=mkdtempSync(join(tmpdir(),"apicc-suite-history-"));
  try {
    const session=createSuiteExporter(), owner={};
    const step=await session.prepare(owner,context,local,{choose:async()=>folder,check:async()=>{},assertCurrent(){},read:async()=>record});
    if(step.state!=="ready")throw Error("missing ticket");
    await expect(session.finish(owner,context,step.ticket,true)).resolves.toMatchObject({state:"saved"});
    expect(readdirSync(folder)).toHaveLength(1);
  } finally { rmSync(folder,{recursive:true,force:true}); }
});

it.each([local, source])("renders JSON, HTML and JUnit together from a single trusted suite result %j", async ref => {
  const folder = mkdtempSync(join(tmpdir(),"apicc-export-suite-"));
  try {
    const session = createSuiteExporter(), owner = {};
    let reads = 0;
    const step = await session.prepare(owner, context, ref, { choose:async()=>folder, check:async()=>{}, assertCurrent(){},
      read:async()=>{ reads++; return result; } });
    expect(step.state).toBe("ready");
    if (step.state !== "ready") throw Error("missing ticket");
    expect(readdirSync(folder)).toEqual([]);
    await expect(session.finish({},context,step.ticket,true)).rejects.toThrow();
    const saved = await session.finish(owner,context,step.ticket,true);
    if (saved.state !== "saved") throw Error("missing reports");
    expect(reads).toBe(1);
    expect(readdirSync(saved.folder).sort()).toEqual(["junit.xml","report.html","report.json"]);
    const read = (file: string) => readFileSync(join(saved.folder,file),"utf8");
    expect(JSON.parse(read("report.json"))).toEqual(result);
    expect(read("report.html")).toContain("$.item");
    expect(read("report.html")).not.toContain("<script>alert(1)</script>");
    expect(read("junit.xml")).toContain('tests="2" failures="1"');
    expect(read("junit.xml")).toContain("beta");
    await expect(session.finish(owner,context,step.ticket,true)).rejects.toThrow();
    expect(readdirSync(folder)).toHaveLength(1);
  } finally { rmSync(folder,{recursive:true,force:true}); }
});

it("never publishes on cancel, identity drift, lost permission, replay or a stale window", async () => {
  const directory = mkdtempSync(join(tmpdir(),"apicc-export-refusal-"));
  try {
    const session = createSuiteExporter(), owner = {};
    const ops = { choose:async()=>directory, check:async()=>{}, assertCurrent(){}, read:async()=>result };
    expect(await session.prepare(owner,context,source,{...ops,choose:async()=>""})).toEqual({state:"cancelled"});
    for (const state of ["dismiss","scope","caller","report","address","revision","row","axis","session","role","pending"]) {
      let current = true, calls = 0;
      let resolve!: (value:RunResult) => void;
      const pending = new Promise<RunResult>(done => {resolve=done;});
      const step = await session.prepare(owner,context,source,{...ops,
        assertCurrent() { if(!current)throw Error("online-session-changed"); },
        async check(){if(++calls===3 && state==="role")throw Error("HTTP 403");},
        async read():Promise<RunResult>{
          if (state==="pending")return pending;
          if (state==="caller")return {...result,collectionId:"other"};
          if (state==="report")return {...result,suite:{...result.suite!,suiteRunId:localId}};
          if (state==="revision")return {...result,definitionRevision:"another"};
          if (state==="address")return {...result,suite:{...result.suite!,entries:result.suite!.entries!.map(entry=>({...entry,
            caseLocator:{collectionId:suiteId,folderIds:[],apiId:"other",caseId:"case",scope:"base"}}))}};
          if (state==="axis")return {...result,cases:[result.cases[0]!,{...result.cases[1]!,row:0}]};
          if (state==="row")return {...result,cases:[{...result.cases[0]!,evidence:{
            state:"not-collected",truncated:false,scriptDiagnostics:"not-collected",
            identity:{projectId,suiteRunId,entryId:"order",suiteRow:1,definitionRevision:"rev"}}},result.cases[1]!]};
          return result;
        }});
      if(step.state!=="ready")throw Error("No ticket");
      current=state!=="session";
      const action=session.finish(owner,state==="scope"?{...context,ownerId:"8"}:context,step.ticket,state!=="dismiss");
      if(state==="pending"){
        await Promise.resolve();
        await session.finish(owner,context,step.ticket,false);
        resolve(result);
      }
      if(state==="dismiss") await expect(action).resolves.toEqual({state:"cancelled"});
      else await expect(action).rejects.toThrow();
      expect(readdirSync(directory)).toEqual([]);
    }
  } finally { rmSync(directory,{recursive:true,force:true}); }
});

it("accepts only suite execution references, never report bytes, paths or arbitrary agent job IDs", () => {
  expect(OnlineExecutionInputSchema.safeParse(prepare).success).toBe(true);
  expect(OnlineExecutionInputSchema.safeParse({ ...prepare, output: {} }).success).toBe(false);
  for (const extra of [{ path: "elsewhere" }, { runId: "../99" }, { suiteRunId: "../../file" }, { output: {} }])
    expect(OnlineExecutionInputSchema.safeParse({ ...prepare, source:{ ...source, ...extra } }).success).toBe(false);
});

it("binds an agent archive to the signed-in workspace and checks live history access before publication",async()=>{
  const directory=mkdtempSync(join(tmpdir(),"apicc-suite-member-"));
  let checks=0, reports=0, deny=0;
  let selection:typeof rerun|undefined;
  let taskExecutionId="100",taskJobId="99";
  const fetcher:typeof fetch=async(url,init)=>{
    const path=String(url);
    if (path.endsWith("/auth/login")) return Response.json({token:"synthetic",expiresAt:"2030-01-01T00:00:00Z",user:{id:"7",username:"member",displayName:"Member",role:"USER",disabled:false}});
    expect(init?.method??"GET").toBe("GET");
    expect(path).toMatch(/^https:\/\/server\.test\/api\/v1\/(?:workspaces\/1\/projects\/3\/access|jobs\/99(?:\/report)?)$/);
    if(path.endsWith("/access"))return Response.json({accountEnabled:true,member:true,workspaceRole:"EDITOR",projectOverride:null,
      overrideState:"inherited",effectiveRole:"EDITOR",capabilities:++checks===deny?[]:["history.read"],accessRevision:1,membershipEpoch:1,responsibilityEpoch:1,reasonCode:null});
    if(path.endsWith("/jobs/99"))return Response.json({jobId:"99",executionId:"100",agentId:"5",state:"ended",cancelState:"none",executionReleased:true,reportState:"archived",
      task:{protocolVersion:1,jobId:taskJobId,executionId:taskExecutionId,scope:context.scope,submittedByUserId:"7",contractProjectId:projectId,snapshotId:"66",manifestHash:"a".repeat(64),
        target:{kind:"suite",suiteId,allowDraft:false,rerun:selection},policyVersion:"0",requiredCoreBuildId:"b".repeat(64),scriptPlanDigest:"c".repeat(64),
        executionProfile:"no-script",runtimeCompatibilityId:"persisted-controlled-runtime",dispatchKind:"dedicated-task",requiredCapabilities:["task:suite"]}});
    if(path.endsWith("/jobs/99/report")){
      reports++;
      return Response.json({executionId:"100",verdict:"failed",output:{kind:"suite",result:selection ? replayedCase() : result}});
    }
    throw Error("unexpected fetch "+path);
  };
  const session=createOnlineSession({createClient:(baseUrl,hooks)=>createOnlineClient({baseUrl,fetch:fetcher,onUnauthorized:hooks.onUnauthorized}),
    tokenStore:{save(){},load(){return null;},clear(){}}});
  const host=createOnlineExecutionHost({session,fetch:fetcher,pickSuiteDirectory:async()=>directory});
  try{
    await session.login({baseUrl:"https://server.test",username:"member",password:"fixture"});
    session.openWorkspace({workspaceId:"1",name:"Workspace",myRole:"EDITOR"});
    const trusted={owner:{}};
    const exportFrom=async(ref=source)=>{
      const step=SuiteExportResultSchema.parse(await host.handle({...prepare,source:ref},trusted));
      if(step.state!=="ready")throw Error("missing ticket");
      return host.handle({operation:"finishSuiteExport",context,ticket:step.ticket,save:true},trusted);
    };
    await expect(host.handle({...prepare,source:local},trusted)).rejects.toThrow("suite-export-unavailable");
    await expect(exportFrom({...source,executionId:"101"})).rejects.toThrow("suite-export-unavailable");
    taskExecutionId="101";
    await expect(exportFrom()).rejects.toThrow("suite-export-unavailable");
    taskExecutionId="100"; taskJobId="98";
    await expect(exportFrom()).rejects.toThrow("suite-export-unavailable");
    taskJobId="99";
    expect(reports).toBe(0);
    deny=checks+3;
    await expect(exportFrom()).rejects.toThrow("forbidden");
    expect(reports).toBe(1);
    expect(readdirSync(directory)).toEqual([]);
    await expect(exportFrom()).resolves.toMatchObject({state:"saved"});
    expect(reports).toBe(2);
    expect(readdirSync(directory)).toHaveLength(1);
    selection={...rerun};
    await expect(exportFrom()).resolves.toMatchObject({state:"saved"});
    for (const drift of [{rowIndex:0},{sourceRunId:suiteId},{dataDigest:"sha256:"+"f".repeat(64)}]) {
      selection={...rerun,...drift};
      await expect(exportFrom()).rejects.toThrow("suite-export-unavailable");
      expect(readdirSync(directory)).toHaveLength(2);
    }
  }finally{
    await host.close();
    rmSync(directory,{recursive:true,force:true});
  }
});
