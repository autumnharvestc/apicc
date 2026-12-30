import {rmSync} from "node:fs";
import {afterEach,expect,it} from "vitest";
import {createDefaultRegistry} from "@apitern/core";
import {createMcpSource} from "../src/mcp/source.js";
import {perform} from "../src/automation/operations.js";
import {oid,onlineFixture} from "./mcp-online.fixture.js";
import {teamOperations} from "../src/automation/team.js";
import {previewConstraints,grantConstraints} from "../../execution/tests/helpers/collaboration.js";

const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn();});
const attachment={refId:"upload",version:"3",hash:"c".repeat(64)};
async function setup(externalSharingAllowed=true,attachments=[attachment]){
  const f=await onlineFixture();
  const base="https://service.example/api/v1/workspaces/1/projects/3/";
  const calls:Array<{path:string;method:string;body:any}>=[];
  const hash="a".repeat(64);
  const rule={kind:"once",atUtc:"2030-01-01T00:00:00Z",timeZone:"Asia/Shanghai"};
  const schedule={id:"8",workspaceId:"1",projectId:"3",version:"3",revision:"2",enabled:false,subjectUserId:"7",
    snapshotVersion:"1",manifestHash:hash,pausedReasonCode:"schedule-paused",nextPlannedAtUtc:null,cancellationVersion:"1",
    evaluatedThroughUtc:null,lastAdmittedPlannedAtUtc:null,name:"每日回归",rule,policies:{lateToleranceMs:10000,misfire:"skip",
      catchupWindowMs:300000,overlap:"skip",queueTimeoutMs:300000},notifications:{inApp:true,eventKinds:["failed"],channelIds:[]},
    execution:{agentId:"5",snapshotId:"6",target:{kind:"suite",suiteId:oid(8),allowDraft:false},runConfig:{jobTimeoutMs:60000},
      materials:{projectId:"3",credentials:[{refId:"api",mode:"current-at-trigger"}],attachments:[]},
      preparation:{scope:{workspaceId:"1",groupId:"2",projectId:"3"},manifestHash:hash,scriptPlanDigest:hash,
        scriptRequirements:[],executionProfile:"no-script",dispatchKind:"dedicated-task",requiredCoreBuildId:hash,
        requiredCapabilities:["task:suite"],runtimeCompatibilityId:"node-test"}}};
  const access={accountEnabled:true,member:true,workspaceRole:"EDITOR",projectOverride:null,overrideState:"inherited",effectiveRole:"EDITOR",
    capabilities:["history.read","task.execute","material.read","credential.manage","attachment.manage","publication.manage","history.publish","mock.manage"],accessRevision:3,membershipEpoch:1,
    responsibilityEpoch:1,reasonCode:"allowed"};
  let bindings:{version:string;attachmentPaths:Record<string,typeof attachment>}={version:"7",attachmentPaths:{"data/orders.csv":attachment}};
  const source=await createMcpSource({onlineProfile:"online-member",...f.deps,mcpFetch:async(url,init)=>{
    if(!String(url).startsWith(base))return f.deps.mcpFetch!(url,init);
    const path=String(url).slice(base.length),method=init?.method??"GET";
    const body=init?.body?JSON.parse(String(init.body)):undefined;
    calls.push({path,method,body});
    if(path==="access")return Response.json(access);
    if(path==="schedules/preview")return Response.json({candidates:[{plannedAtUtc:rule.atUtc,localTime:"2030-01-01T08:00:00",offset:"+08:00"}],notices:[],limits:{}});
    if(path==="schedules")return Response.json({items:[schedule],nextBeforeId:null});
    if(path==="schedules/8")return Response.json(method==="PUT"?{...schedule,...body,expectedVersion:undefined,version:"4"}:schedule);
    if(path==="schedules/8/history")return Response.json({workspaceId:"1",projectId:"3",scheduleId:"8",evaluationStatus:"paused",pausedReasonCode:"schedule-paused",
      evaluatedThroughUtc:null,lastAdmittedPlannedAtUtc:null,items:[],nextBeforeId:null,missedWindows:[],nextMissedBeforeId:null});
    if(path==="notifications")return Response.json({items:[{id:"45",workspaceId:"1",projectId:"3",scheduleId:"8",scheduleName:"每日回归",
      projectName:"订单",sourceId:"occurrence/30",sourceVersion:"1",eventKind:"failed",reasonCode:"case-failed",
      link:"/workspaces/1/projects/3/schedules/8",plannedAtUtc:rule.atUtc,revision:"2",snapshotVersion:"1",
      jobId:"99",executionId:"100",verdict:"failed",evidenceState:"complete",reportState:"archived",createdAtUtc:rule.atUtc,
      notificationState:"in-app",read:false,deliveries:[],snapshotId:"6",observedAtUtc:rule.atUtc,
      startedAtUtc:rule.atUtc,finishedAtUtc:rule.atUtc}],nextBeforeId:null});
    if(path==="notifications/45/read")return Response.json({id:"45",read:true});
    if(path.startsWith("collaboration/")||path.startsWith("automation/publications/")){
      const digest="a".repeat(64),source={kind:"document",revision:"1",digest,uploadId:null,jobId:null,uploadedBy:null};
      const artifact={formatVersion:1,kind:"document",title:"订单",source:{trust:"saved-contract",revision:"1",digest},
        summary:[{labelCode:"document.apiCount",value:1}],limitations:[],document:{models:[],components:[],apis:[{
          id:oid(5),name:"订单",version:"1",status:"published",description:"",tags:[],collection:"订单",folders:[],
          request:{protocol:"http",method:"POST",path:"/orders",parameters:[],body:{kind:"json",content:"SAVED_SAMPLE"}},
          responses:[],documentation:"",caseSummaries:[{name:"Example",scope:"base",assertionCount:1}],modelIds:[],componentIds:[],
        }]}};
      const mock=path.includes("/44")||body?.source?.kind==="mock";
      const plan={sourceProjectRevision:digest,routes:[]};
      const preview={id:"40",state:"pending",candidateDigest:digest,expectedPolicyRevision:2,expiresAt:"2099-01-01T00:00:00Z",constraints:previewConstraints()};
      const metadata={id:mock?"44":"41",version:2,digest,kind:mock?"mock":"document",trust:"saved-contract",createdBy:"7",
        createdAt:"2026-12-25T00:00:00Z",revision:3,enabled:!mock||path.endsWith("/enable"),source:{...source,kind:mock?"mock":"document"}};
      const publication=mock?{...metadata,plan,planFingerprint:digest}:{...metadata,artifact};
      const grant={id:"42",publicationId:"41",version:2,purpose:"view",audience:"members",responsibleId:"7",responsibilityEpoch:2,
        generation:1,expiresAt:2300000000000,downloadAllowed:false,revision:1,state:"active",operationIntent:"grant-1"};
      if(method==="DELETE")return new Response(null,{status:204});
      if(path==="collaboration/previews")return Response.json(mock?{...preview,plan,source:{...source,kind:"mock"},planFingerprint:digest}:{...preview,artifact});
      if(path.startsWith("collaboration/publications?"))return Response.json({items:[{...metadata,title:"订单",policyRevision:2}],nextCursor:""});
      if(path==="collaboration/publications/41/grants")return Response.json({items:[grant],nextCursor:"",constraints:grantConstraints()});
      if(path==="automation/publications/41/limits")return Response.json({...grantConstraints(),externalSharingAllowed:{value:externalSharingAllowed,source:"builtin"}});
      if(path.startsWith("collaboration/publications"))return Response.json(publication);
      if(path==="automation/publications/41/members")return Response.json({...grant,memberPath:"/workspaces/1/projects/3/publications/41/links/42",recipientId:"9"});
      if(path==="automation/publications/41/external")return Response.json({...grant,audience:"external",pickupPath:"/workspaces/1/projects/3/links/42",key:"SYNTHETIC_PRIVATE"});
    }
    if(path.startsWith("automation/members"))return Response.json({items:[
      {memberId:"7",name:"陈华",username:"first",role:"EDITOR"},{memberId:"9",name:"陈华",username:"second",role:"VIEWER"},
    ]});
    if(path==="automation/jobs/99")return Response.json({jobId:"99",projectId:"3",memberId:"7",agentId:"5",subjectId:"automation:release",delegatorId:"8",source:"cli",state:"running"});
    if(path==="credentials")return Response.json([{refId:"oauth-order",version:"3",status:"available"}]);
    if(path==="credentials/oauth-order")return method==="DELETE"?new Response(null,{status:204}):Response.json({refId:"oauth-order",version:"4",status:"available"});
    if(path==="attachments")return Response.json(attachments.map(item=>({...item,fileName:"private.txt",kind:"file",size:20})));
    if(path==="attachment-bindings"){
      if(method==="PUT"){
        if(body.expectedVersion!==bindings.version)return Response.json({code:"attachment_bindings_conflict"},{status:409});
        bindings={version:String(Number(bindings.version)+1),attachmentPaths:body.attachmentPaths};
      }
      return Response.json(bindings);
    }
    if(path==="attachment-uses")return Response.json([
      {kind:"job",id:"99",attachmentPaths:{"files/source.csv":attachment}},
      {kind:"schedule",id:"8",attachmentPaths:{"files/scheduled.csv":attachment}},
    ]);
    return f.deps.mcpFetch!(url,init);
  }});
  cleanup.push(async()=>{await source.close();rmSync(f.home,{recursive:true,force:true});});
  const run=async(name:string,input:Record<string,unknown>={},cli=false,readSecret?:()=>Promise<string>)=>{
    const operation=teamOperations.find(item=>item.name===name);
    if(!operation)throw new Error("missing-tool-"+name);
    return perform(operation,{source,signal:new AbortController().signal,privateRoot:f.home,registry:createDefaultRegistry(),
      remote:!cli,cli,readSecret,allowWrite:true,allowRun:true,allowStress:true},{projectId:"3"},input);
  };
  return {run,access,calls,schedule};
}
it("E01 rechecks role changes, distinguishes duplicate member names and exposes a job's signed-in origin",async()=>{
  const f=await setup();
  expect(await f.run("team-access")).toMatchObject({projectId:"3",subjectId:"7",role:"EDITOR",actions:expect.arrayContaining(["task.execute"])});
  expect(await f.run("team-members",{name:"陈华"})).toMatchObject({items:[{name:"陈华",memberId:"7"},{name:"陈华",memberId:"9"}]});
  expect(await f.run("team-job",{jobId:"99"})).toMatchObject({jobId:"99",agentId:"5",delegatorId:"8",source:"cli",state:"running"});
  f.access.effectiveRole="VIEWER";f.access.capabilities=[];
  expect(await f.run("team-access")).toMatchObject({role:"VIEWER",actions:[]});
  await expect(f.run("team-job",{jobId:"99"})).rejects.toThrow(/forbidden/);
  expect(f.calls.filter(c=>c.path==="automation/jobs/99")).toHaveLength(1);
});

it.each(["version-changed","unavailable"] as const)("E04 %s shows fixed usages only to project history readers",async reason=>{
  const f=await setup(true,reason==="unavailable"?[]:[{...attachment,version:"4",hash:"d".repeat(64)}]);
  const visible=await f.run("materials-list");
  expect(visible.missing).toEqual([{
    path:"data/orders.csv",materialRef:"upload",version:"3",status:"unavailable",reason,
    uses:[{kind:"job",id:"99",paths:["files/source.csv"]},{kind:"schedule",id:"8",paths:["files/scheduled.csv"]}],
  }]);
  if (reason==="version-changed") expect(visible.items).toContainEqual(expect.objectContaining({kind:"attachment",version:"4",uses:[]}));
  f.access.capabilities=["material.read"];
  const restricted=await f.run("materials-list");
  expect(restricted.usageCoverage).toBe("not-authorized");
  expect(restricted.missing).toEqual([expect.not.objectContaining({uses:expect.anything()})]);
  expect(JSON.stringify(restricted)).not.toMatch(/scheduled\.csv|source\.csv|private\.txt/);
  expect(f.calls.filter(c=>c.path==="attachment-uses")).toHaveLength(1);
});

it("E04 lists only material metadata and protects current bindings from stale or unauthorized writes",async()=>{
  const f=await setup();
  const catalogue=await f.run("materials-list");
  expect(catalogue).toMatchObject({projectId:"3",bindingVersion:"7",items:[
    {kind:"credential",materialRef:"oauth-order",version:"3",status:"available"},
    {kind:"attachment",materialRef:"upload",version:"3",status:"available",paths:["data/orders.csv"]},
  ]});
  expect(JSON.stringify(catalogue)).not.toMatch(/private\.txt|contentBase64|ONLINE_DEFAULT_BODY/);
  const input={path:"data/orders.csv",expectedVersion:"7",action:"unbind"};
  await expect(f.run("materials-bind",input)).rejects.toThrow(/confirmation/);
  const preview=await f.run("materials-preview",input);
  expect(f.calls.every(c=>c.method==="GET")).toBe(true);
  const confirmed={...input,confirmation:preview.confirmation};
  await expect(f.run("materials-bind",{...confirmed,path:"another.csv"})).rejects.toThrow(/confirmation/);
  expect(await f.run("materials-bind",confirmed)).toMatchObject({version:"8",status:"saved"});
  await expect(f.run("materials-bind",confirmed)).rejects.toThrow(/conflict/);
  expect(f.calls.filter(c=>c.method==="PUT")).toHaveLength(1);
  f.access.capabilities=[];
  const n=f.calls.length;
  await expect(f.run("materials-list")).rejects.toThrow(/forbidden/);
  expect(f.calls.slice(n).every(c=>c.path==="access"||c.path==="assets")).toBe(true);
});

it("E04-7 restricts material updates to an authorized CLI secret channel",async()=>{
  const f=await setup();
  let reads=0;
  const secret=async()=>{reads++;return "synthetic-rotation-secret";};
  const input={kind:"credential",materialRef:"oauth-order",expectedVersion:"3",action:"save"};
  await expect(f.run("materials-maintain",input,false,secret)).rejects.toThrow(/forbidden/);
  expect(reads).toBe(0);
  const result=await f.run("materials-maintain",input,true,secret);
  expect(result).toMatchObject({status:"saved",version:"4"});
  expect(JSON.stringify(result)).not.toContain("synthetic-rotation-secret");
  expect(reads).toBe(1);
  f.access.capabilities=[];
  await expect(f.run("materials-maintain",input,true,secret)).rejects.toThrow(/forbidden/);
  expect(reads).toBe(1);
});

it("E04 scoped documentation excludes raw requests and distinguishes preview from saved definitions",async()=>{
  const {run,calls}=await setup();
  const all=await run("documents-read") as any;
  expect(all).toMatchObject({state:"saved",items:[{kind:"collection",name:"collection"},{kind:"api",documentation:"online-doc",version:"1"}]});
  const scope={collectionId:all.items[0].id,apiId:all.items[1].id};
  const doc=await run("documents-export",{scope});
  expect(doc.text).toContain("online-doc");
  expect(JSON.stringify([all,doc])).not.toContain("ONLINE_DEFAULT_BODY");
  const draft=await run("documents-preview",{scope,revision:all.revision,text:"next description"});
  expect(draft).toMatchObject({status:"draft",proposalId:expect.any(String),confirmation:expect.any(String)});
  expect((await run("documents-export",{scope})).text).toContain("online-doc");
  expect(calls.filter(c=>c.method!=="GET")).toEqual([]);
  await expect(run("documents-preview",{scope,revision:"stale",text:"ignored"})).rejects.toThrow();
  await expect(run("documents-read",{scope:{...scope,collectionId:"missing"}})).rejects.toThrow();
});

it("E04 project descriptions have an explicit scope, a revision-bound preview and no private request data",async()=>{
  const {run,calls}=await setup();
  const scope={kind:"project"};
  const saved=await run("documents-read",{scope});
  expect(saved).toMatchObject({state:"saved",description:"",items:[]});
  const draft=await run("documents-preview",{scope,revision:saved.revision,text:"Project overview"});
  expect(draft).toMatchObject({status:"draft",scope,previous:"",proposed:"Project overview",
    proposalId:expect.any(String),confirmation:expect.any(String)});
  const exported=await run("documents-export",{scope});
  expect(exported.text).not.toMatch(/online-doc|ONLINE_DEFAULT_BODY|Project overview/);
  await expect(run("documents-preview",{scope,revision:saved.revision,text:"Authorization: Bearer synthetic-secret"})).rejects.toThrow();
  expect(calls.filter(c=>c.method!=="GET")).toEqual([]);
});

it("E05 binds the saved project and policy to preview, publishes once and separates discard and listing",async()=>{
  const {run,calls}=await setup();
  const request={title:"订单",source:{kind:"document",scope:{kind:"apis",contractIds:[oid(5)]}}};
  const preview=await run("publication-preview",request) as any;
  expect(preview).toMatchObject({previewId:"40",confirmation:expect.any(String),expectedPolicyRevision:2});
  expect(preview).toMatchObject({limits:{externalSharingAllowed:{value:false}},
    apis:[{apiId:oid(5),method:"POST",requestBody:"json",includesRequestExample:true,caseSummaries:1}]});
  expect(JSON.stringify(preview)).not.toContain("SAVED_SAMPLE");
  expect(calls.find(c=>c.path==="collaboration/previews")!.body).toMatchObject({includeEvidence:false,
    source:{...request.source,revision:"1",manifestHash:"a".repeat(64)}});
  expect(calls.filter(c=>c.path==="collaboration/publications")).toHaveLength(0);
  const confirm={previewId:preview.previewId,candidateDigest:preview.candidateDigest,
    expectedPolicyRevision:preview.expectedPolicyRevision,confirmation:preview.confirmation};
  await expect(run("publication-confirm",{...confirm,expectedPolicyRevision:3})).rejects.toThrow();
  expect(await run("publication-confirm",confirm)).toMatchObject({publicationId:"41",version:2,enabled:true});
  expect(calls.filter(c=>c.path==="collaboration/publications")).toHaveLength(1);
  expect(await run("publications-list")).toMatchObject({items:[{publicationId:"41",version:2}]});
  await run("publication-discard",{previewId:"45"});
  expect(calls.at(-1)).toMatchObject({method:"DELETE",path:"collaboration/previews/45"});
  expect(calls.some(c=>c.path.includes("/jobs")||c.path.includes("/grants"))).toBe(false);
});
it("E05 gives a specific reason before asking for confirmation when sharing is disabled",async()=>{
  const {run,calls}=await setup(false);
  const blocked=await run("publication-external",{publicationId:"41",expectedRevision:3,durationMs:60000});
  expect(blocked).toMatchObject({state:"blocked",reason:"external-sharing-disabled",audience:"external"});
  expect(blocked.confirmation).toBeUndefined();
  expect(calls.filter(c=>c.method!=="GET")).toEqual([]);
});
it("E05 separates recipients, sharing, expiry and revocation and never exposes external link keys",async()=>{
  const {run,calls}=await setup();
  const params={publicationId:"41",expectedRevision:3,durationMs:600000};
  const member={...params,recipientId:"9"};
  const preview=await run("publication-member",member);
  expect(calls.some(c=>c.method==="POST")).toBe(false);
  await expect(run("publication-external",{...params,confirmation:preview.confirmation})).rejects.toThrow();
  await expect(run("publication-external",{...params,durationMs:0})).rejects.toThrow();
  const link=await run("publication-member",{...member,confirmation:preview.confirmation});
  expect(link).toMatchObject({recipientId:"9",memberPath:"/workspaces/1/projects/3/publications/41/links/42"});
  const external=await run("publication-external",params);
  const pickup=await run("publication-external",{...params,confirmation:external.confirmation});
  expect(pickup).toMatchObject({audience:"external",pickupPath:"/workspaces/1/projects/3/links/42"});
  expect(JSON.stringify(pickup)).not.toContain("SYNTHETIC_PRIVATE");
  expect(await run("publication-grants",{publicationId:"41"})).toMatchObject({items:[{grantId:"42",audience:"members"}]});
  const revoke={publicationId:"41",grantId:"42",expectedRevision:1};
  const check=await run("publication-revoke",revoke);
  await run("publication-revoke",{...revoke,confirmation:check.confirmation});
  expect(calls.at(-1)).toMatchObject({method:"DELETE",path:"collaboration/grants/42"});
});
it.each(["publication-external","publication-member"])("E05 %s distinguishes a new issue from a retry without reviving the old grant",async name=>{
  const {run,calls}=await setup();
  const original={publicationId:"41",expectedRevision:3,durationMs:600000,...name==="publication-member"&&{recipientId:"9"}};
  const previous=await run(name,original);
  const again=await run(name,original);
  expect(again.confirmation).toBe(previous.confirmation);
  const next={...original,intentId:"12a39310-2f69-4ea8-8f47-124b027dce92"};
  const fresh=await run(name,next);
  expect(fresh.confirmation).not.toBe(previous.confirmation);
  await expect(run(name,{...next,confirmation:previous.confirmation})).rejects.toThrow("confirmation-required");
  expect(calls.filter(c=>c.method==="POST")).toHaveLength(0);
  for(let attempt=0;attempt<2;attempt++)await run(name,{...next,confirmation:fresh.confirmation});
  const sends=calls.filter(c=>c.method==="POST");
  expect(sends).toHaveLength(2);
  expect(sends.map(c=>c.body.operationIntent)).toEqual([fresh.confirmation,fresh.confirmation]);
  expect(sends[0]?.body).not.toHaveProperty("intentId");
});
it("E06 shared mock preview uses the saved project, disabled copies cannot be called",async()=>{
  const {run,calls}=await setup();
  const preview=await run("publication-preview",{title:"模拟订单",source:{kind:"mock"}});
  expect(preview).toMatchObject({kind:"mock",routes:[],enabled:false});
  const action={publicationId:"44",expectedRevision:3,enabled:true};
  const p=await run("mock-state",action);
  expect(await run("mock-state",{...action,confirmation:p.confirmation})).toMatchObject({enabled:true});
  await expect(run("mock-trial",{publicationId:"44",method:"GET",path:"/orders"})).rejects.toThrow("mock-disabled");
  for (const name of ["x-ApITern-Call", "X-Apicc-Call"]) {
    await expect(run("mock-trial",{publicationId:"44",method:"GET",path:"/orders",headers:{[name]:"synthetic"}})).rejects.toThrow("mock-invalid");
  }
  await expect(run("mock-trial",{publicationId:"44",method:"GET",path:"https://upstream.invalid/"})).rejects.toThrow();
  expect(calls.some(c=>c.path.endsWith("/trial"))).toBe(false);
});

it("E06 calendar preview, explicit activation, version checks and history retain the original binding",async()=>{
  const {run,calls}=await setup();
  const listing=await run("schedules-list") as any;
  expect(listing.items[0]).toMatchObject({scheduleId:"8",snapshotId:"6",enabled:false,agentId:"5"});
  expect(JSON.stringify(listing)).not.toContain("scriptPlanDigest");
  const calendar=await run("schedule-preview",{rule:listing.items[0].rule,afterUtc:"2027-01-01T00:00:00Z"});
  expect(calendar).toMatchObject({candidates:[{offset:"+08:00"}]});
  const action={scheduleId:"8",expectedVersion:"3",enabled:true};
  const pending=await run("schedule-update",action);
  expect(calls.some(c=>c.method==="PUT")).toBe(false);
  await expect(run("schedule-update",{...action,enabled:false,confirmation:pending.confirmation})).rejects.toThrow();
  await expect(run("schedule-update",{...action,expectedVersion:"2"})).rejects.toThrow("schedule-conflict");
  expect(await run("schedule-update",{...action,confirmation:pending.confirmation})).toMatchObject({version:"4",enabled:true});
  expect(calls.find(c=>c.method==="PUT")!.body).toEqual({expectedVersion:"3",enabled:true});
  expect(await run("schedule-history",{scheduleId:"8"})).toMatchObject({scheduleId:"8",evaluationStatus:"paused"});
  await expect(run("schedule-save",{name:"未授权",enabled:true,rule:listing.items[0].rule})).rejects.toThrow();
  expect(calls.some(c=>c.path.includes("/jobs")||c.path.includes("execution-snapshots"))).toBe(false);
});
it.each([false,true])("E06 one-time rescheduling previews and sends a paused revision for CLI=%s",async cli=>{
  const {run,calls,schedule}=await setup();
  Object.assign(schedule,{enabled:true,pausedReasonCode:null,lastAdmittedPlannedAtUtc:schedule.rule.atUtc,evaluatedThroughUtc:schedule.rule.atUtc});
  const patch={scheduleId:"8",expectedVersion:"3",rule:{...schedule.rule,atUtc:"2035-01-01T00:00:00Z"}};
  const preview=await run("schedule-update",patch,cli);
  expect(preview).toMatchObject({enabled:false,rule:patch.rule});
  expect(calls.some(c=>c.method==="PUT")).toBe(false);
  expect(await run("schedule-update",{...patch,confirmation:preview.confirmation},cli)).toMatchObject({enabled:false,version:"4"});
  expect(calls.filter(c=>c.method==="PUT").map(c=>c.body)).toEqual([{expectedVersion:"3",enabled:false,rule:patch.rule}]);
});
it("E06 enabling a different fixed snapshot needs a new confirmation even if the version appears unchanged",async()=>{
  const {run,calls,schedule}=await setup();
  const action={scheduleId:"8",expectedVersion:"3",enabled:true};
  const preview=await run("schedule-update",action);
  schedule.execution.snapshotId="77";
  await expect(run("schedule-update",{...action,confirmation:preview.confirmation})).rejects.toThrow();
  expect(calls.some(c=>c.method==="PUT")).toBe(false);
});
it("E06 a past schedule cannot be previewed as enabled or dispatched",async()=>{
  const {run,calls,schedule}=await setup();
  schedule.rule.atUtc="2020-01-01T00:00:00Z";
  await expect(run("schedule-update",{scheduleId:"8",expectedVersion:"3",enabled:true})).rejects.toThrow("schedule-no-future-trigger");
  expect(calls.some(c=>c.method==="PUT")).toBe(false);
});
it("E06 notifications project scope and mark-read operate only on the original event",async()=>{
  const {run,calls}=await setup();
  const result=await run("notifications-list");
  expect(result).toMatchObject({items:[{notificationId:"45",sourceId:"occurrence/30",jobId:"99",executionId:"100",verdict:"failed",read:false}]});
  expect(await run("notification-read",{notificationId:"45"})).toMatchObject({id:"45",read:true});
  expect(calls.filter(c=>c.method!=="GET")).toEqual([{method:"POST",path:"notifications/45/read",body:undefined}]);
});
