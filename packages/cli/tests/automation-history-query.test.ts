import {perform} from "../src/automation/operations.js";
import {createDefaultRegistry,StressPlanSchema} from "@apitern/core";
import {historyOperations} from "../src/automation/history.js";
import {stressOperations} from "../src/automation/stress.js";
import {oid} from "./mcp-online.fixture.js";
import {expect,it} from "vitest";
import {rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {retainReport,projectReportPage} from "../src/mcp/reportSections.js";
import {createPager} from "../src/mcp/pagination.js";
import {createMcpSource} from "../src/mcp/source.js";
import {createMcpExecutionHost} from "../src/mcp/execution.js";
import {localReportDirectory} from "../src/mcp/reports.js";
import {localCaseExecutionFixture,signal} from "./mcp-execution.fixture.js";
import {onlineFixture} from "./mcp-online.fixture.js";

it("B05 restarted private history retains the original verdict and labels the current definition",async()=>{
  const f=await localCaseExecutionFixture();f.release();
  const host=createMcpExecutionHost({source:f.source,privateRoot:f.privateRoot,localHost:f.localHost});
  try{
    const prepared=await host.prepare(f.input,signal());
    const {runId}=await host.start({ticketId:prepared.ticketId,intentId:"history-reopen"},signal());
    const id=f.input.projectId;
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error("missing completion")),10000);
      const poll=async()=>{if((await f.source.getRun(runId,signal(),id)).state==="ended"){clearTimeout(timeout);resolve();}else setTimeout(poll,30);};
      void poll();
    });
    const other=await createMcpSource({workspace:f.workspaceRoot,privateRoot:f.privateRoot});
    try{
      const original=await other.getRun(runId,signal(),id);
      expect(original).toMatchObject({state:"ended",verdict:"passed",actor:"local",kind:"debug",
        nameSource:"current-project",currentDefinitionRevision:prepared.definitionRevision});
      const page=await other.listRuns(id,{filters:{name:"saved",kind:"debug",actor:"local",location:"local",verdict:"passed"}},signal());
      expect(page.items).toEqual([original]);
      expect(f.requests).toHaveLength(1);
    }finally{await other.close();}
  }finally{await host.close();await f.close();}
},20000);

it("B05 yesterday and today can be distinguished by time, result and definition for same named archives",async()=>{
  const f=await localCaseExecutionFixture(),id=f.input.projectId;
  try{
    const current=(await f.source.readProject(id,signal())).snapshot.definitionRevision;
    const dir=localReportDirectory(f.workspaceRoot,id);
    for(const day of [24,25]){
      const revision=day===24?"a".repeat(64):current;
      writeFileSync(join(dir,day+".json"),JSON.stringify({projectId:id,definitionRevision:revision,
        executionIdentity:{projectId:id,definitionRevision:revision},collectionId:"col",collectionName:"订单回归",
        startedAt:"2026-12-"+day+"T00:00:00.000Z",finishedAt:"2026-12-"+day+"T00:00:01.000Z",total:1,
        failed:day===24?1:0,passed:day===25?1:0,cases:[{apiId:"api",apiName:"order",caseId:"case",caseName:"order",
          passed:day===25,durationMs:1,assertions:[]}]}));
    }
    const all=await f.source.listRuns(id,{filters:{name:"订单",kind:"collection",location:"local"}},signal());
    expect(all.items).toHaveLength(2);
    const filtered=await f.source.listRuns(id,{filters:{name:"订单回归",to:"2026-12-24T23:59:59Z",verdict:"failed"}},signal());
    expect(filtered.items).toMatchObject([{name:"订单回归",nameSource:"archive",reportState:"archived",
      definitionRevision:"a".repeat(64),currentDefinitionRevision:current,verdict:"failed",location:{kind:"local"}}]);
    expect(await f.source.getRun(filtered.items[0]!.runId,signal(),id)).toEqual(filtered.items[0]);
    expect(f.requests).toEqual([]);
  }finally{await f.close();}
});

it("B05 online jobs show the submitted snapshot and live manifest without requesting the report or changing actors",async()=>{
  const f=await onlineFixture(),original=f.deps.mcpFetch!;
  const previous="b".repeat(64);
  f.deps.mcpFetch=async(url,init)=>String(url).includes("/jobs?")
    ?Response.json([{...f.job,task:{...f.job.task,manifestHash:previous},submittedAt:"2026-12-24T18:22:35.000Z",summary:{verdict:"failed"}}])
    :original(url,init);
  const source=await createMcpSource({onlineProfile:"online-member",...f.deps});
  try{
    const filters={actor:"7",verdict:"failed",location:"agent" as const,agent:"5",kind:"suite",from:"2026-12-24T00:00:00Z"};
    const page=await source.listRuns("3",{filters},signal());
    expect(page.items).toMatchObject([{actor:"7",kind:"suite",submittedAt:"2026-12-24T18:22:35.000Z",verdict:"failed",
      snapshotId:"66",manifestHash:previous,currentManifestHash:f.assets.manifestHash,location:{kind:"agent",agentId:"5"}}]);
    expect((await source.listRuns("3",{filters:{...filters,actor:"8"}},signal())).items).toEqual([]);
    expect(f.requests.some(r=>r.url.includes("/jobs/99"))).toBe(false);
  }finally{await source.close();rmSync(f.home,{recursive:true,force:true});}
});

it("B05 keeps only numeric HTTP status comparisons and explains omissions in retained failure pages",async()=>{
  const f=await localCaseExecutionFixture();
  const pager=createPager();
  try{
    const project=await f.source.readProject(f.input.projectId,signal());
    const owner=project.snapshot.project.id,revision=project.snapshot.definitionRevision;
    const value=(text:string)=>({text,truncated:false});
    const cases=["status","bodyJson","cookie"].map((target,row)=>({passed:false,row,
      caseId:"e0e40ec8-7097-4818-aa75-67c38873c7ad",attempt:2,nodeId:"e5ca819f-29ea-41a5-844c-8ec835bd59a0",failureKind:"assertion",
      assertions:[{pass:false,message:"PRIVATE_BODY"}],
      evidence:{identity:{projectId:owner,definitionRevision:revision,rowIndex:row},state:"collected",truncated:false,
        assertions:[{pass:false,selector:value(JSON.stringify({target})),expected:value(target==="cookie"?"PRIVATE_BODY":"201"),actual:value("200")}]}}));
    const report={projectId:owner,definitionRevision:revision,executionIdentity:{projectId:owner,definitionRevision:revision},
      collectionId:"col",collectionName:"orders",total:3,failed:3,passed:0,cases} as unknown as import("@apitern/core").AiReadableReport;
    const live=projectReportPage({project,report,reportId:"result:synthetic",revision},{section:"failures"},pager);
    expect(live.items[0]).toMatchObject({evidence:{expected:201,actual:200,assertionState:"collected"}});
    const retained=retainReport(report,owner);
    const page=projectReportPage({project,retained,reportId:"result:synthetic",revision},{section:"failures"},pager);
    expect(page.items).toMatchObject([
      {row:0,attempt:2,evidence:{expected:201,actual:200,assertionState:"collected"}},
      {row:1,evidence:{assertionState:"omitted",omissionReason:"not-retained"}},
      {row:2,evidence:{assertionState:"omitted",omissionReason:"sensitive-selector"}},
    ]);
    expect(page.items[1]!.evidence).not.toHaveProperty("actual");
    expect(page).toMatchObject({rerun:{operation:"rerun-preview",requiresConfirmation:true}});
    expect(JSON.stringify(page)).not.toContain("PRIVATE_BODY");
  }finally{pager.clear();await f.close();}
});

it("B05 separates local stress history and retains scope across pagination and another checkout",async()=>{
  const f=await localCaseExecutionFixture({configureProject(project){
    const api=project.collections[0]!.apis[0]!;
    const target={kind:"case",collectionId:project.collections[0]!.id,apiId:api.contract.id,caseId:api.cases[0]!.id};
    const plan=StressPlanSchema.parse({formatVersion:1,target,load:{kind:"constant-vus",vus:1},maxVus:1,
      termination:{maxIterations:1},maxRequestConcurrency:1,maxRps:1});
    project.stressPlans=[{id:oid(8),name:"short",formatVersion:1,updatedAt:1,plan}];
  }});
  const other=await localCaseExecutionFixture();
  f.release();
  const call=async(name:string,args:Record<string,unknown>={},source=f.source,remote=false)=>{
    const operation=[...stressOperations,...historyOperations].find(x=>x.name===name)!;
    return await perform(operation,{source,remote,cli:true,allowStress:true,signal:signal(),privateRoot:f.privateRoot,
      registry:createDefaultRegistry()},{projectId:f.input.projectId},args) as any;
  };
  try{
    const {planRef,version}=(await call("stress-plans-list")).items[0];
    const start=async()=>{
      const p=await call("stress-preview",{planRef,version,mode:"formal",location:{kind:"local"}});
      const a=await call("stress-approve",{previewId:p.previewId,confirmation:p.confirmation});
      return await call("stress-start",{approvalId:a.approvalId});
    };
    const first=await start(),second=await start();
    const query={origin:"local-stress",limit:1};
    const list=await call("history-list",query);
    expect(list).toMatchObject({origin:"local-stress",items:[{runId:second.runId,state:"ended",retentionUntil:expect.any(String)}],nextOffset:1});
    expect((await call("history-list",{...query,offset:1})).items).toMatchObject([{runId:first.runId}]);
    expect((await call("history-list",query,other.source)).items).toEqual([]);
    await expect(call("history-list",query,f.source,true)).rejects.toThrow();
    expect((await call("history-list")).items).toEqual([]);
    expect(f.requests).toHaveLength(2);
  }finally{await f.close();await other.close();}
},30000);

it("B05 single-job details retain the execution and current manifest and list filters surface authorization failures",async()=>{
  const f=await onlineFixture();
  const source=await createMcpSource({onlineProfile:"online-member",...f.deps});
  try{
    const {items}=await source.listRuns("3",{},signal());
    const row=items[0]!;
    const detail=await source.getRun(row.runId,signal(),"3");
    expect.soft(detail).toMatchObject({snapshotId:"66",manifestHash:f.job.task.manifestHash,currentManifestHash:f.assets.manifestHash});
    f.reportStatus(403);
    const filtered=()=>source.listRuns("3",{filters:{verdict:"failed"}},signal());
    await expect.soft(filtered()).rejects.toThrow("forbidden");
    f.jobViews({...f.job,executionId:"101"});
    await expect.soft(filtered()).rejects.toThrow("report-unowned");
    f.jobViews(f.job);f.reportStatus(410);
    expect((await filtered()).items).toEqual([]);
  }finally{
    await source.close();
    rmSync(f.home,{recursive:true,force:true});
  }
});
