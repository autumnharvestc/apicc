import {it,expect} from "vitest";
import {createPlatform,mcpTransport,type Request,type ProjectRef,type TargetRef} from "../src/platform/index.js";

it("preserves a versioned MCP error code and receipt without turning prose into a machine status",async()=>{
  const ref=("project:"+"1".repeat(43)) as ProjectRef;
  const call=(data:unknown)=>createPlatform(mcpTransport({async callTool(){
    return {isError:true,structuredContent:{schemaVersion:1,data}};
  }})).project(ref).operation("collection-preview",{});
  await expect(call({error:"collection-changed",message:"重新预览。"})).rejects.toMatchObject({
    code:"collection-changed",message:"重新预览。",safeToRetry:false,receipt:{data:{error:"collection-changed"}}});
  await expect(call({error:"输入不正确。"})).rejects.toMatchObject({code:"tool_error",message:"输入不正确。"});
  await expect(call({error:"报告过大",code:"report-budget",nextCursor:"next"})).rejects.toMatchObject({
    code:"report-budget",receipt:{data:{nextCursor:"next"}}});
});

it("rejects truncated, malformed and cross-job references before persisting an accepted handle",async()=>{
  const project=("project:"+"1".repeat(43)) as ProjectRef;
  const start=async(runRef:string)=>createPlatform(async()=>({
    schemaVersion:1,data:{runId:"99",state:"queued",runRef},
  })).project(project).start("ticket","intent");
  for(const ref of ["report:99.","report:99.1.2.short","report:98.1.2."+"a".repeat(43),"report:99.0.2."+"a".repeat(43)])
    await expect(start(ref)).rejects.toMatchObject({code:"invalid_receipt"});
});

it("isolates versioned collection preparation, approvals, revisions and stress tools for one project",async()=>{
  const calls:Request[]=[];
  const p=("project:"+"1".repeat(43)) as ProjectRef;
  const targetRef="target:abc" as TargetRef;
  const platform=createPlatform(async r=>{
    calls.push(r);
    const data=r.name==="prepare-run"?{ticketId:"id",definitionRevision:"fixed",expiresAt:"soon"}:
      r.name==="collection-preview"?{projectRef:p,items:[{targetRef,name:"base"}],revision:"v2",binding:"fingerprint",status:"preview",location:{kind:"agent",agentId:"2"}}:
      {items:[],projectRef:p};
    return {schemaVersion:1,status:"succeeded",data};
  });
  const client=platform.project(p);
  const plan=await client.collection.preview({scopeRef:p,expectedRevision:"v2",recursive:true,location:{kind:"agent",agentId:"2"}});
  expect(calls[0]?.arguments).toMatchObject({scopeRef:p,expectedRevision:"v2"});
  await expect(client.collection.prepareItem({...plan,status:"invalid",invalidCount:1},0)).rejects.toMatchObject({code:"invalid_argument"});
  await client.collection.prepareItem(plan,0);
  expect(calls[1]?.arguments).toEqual({targetRef,location:{kind:"agent",agentId:"2"},expectedRevision:"v2"});
  await expect(client.collection.prepareItem({...plan,projectRef:("project:"+"X".repeat(43)) as ProjectRef},0)).rejects.toMatchObject({code:"conflicting_project"});
  await expect(client.collection.prepareItem(plan,2)).rejects.toMatchObject({code:"invalid_argument"});
  await client.versions.diff("1","2");
  await client.stress.approve("preview","approval");
  await client.stress.start("confirmed");
  expect(calls.map(c=>c.name)).toEqual(["collection-preview","prepare-run","revisions-diff","stress-approve","stress-start"]);
  expect(calls.every(r=>r.projectRef===p)).toBe(true);
});

it("wait keeps the same task and deadline while an ended job is still archiving",async()=>{
  const project=("project:"+"A".repeat(43)) as ProjectRef;
  let n=0;
  const c=createPlatform(async r=>({schemaVersion:1,data:{runId:r.arguments.runId,state:"ended",
    reportState:++n===1?"pending":"archived"}})).project(project);
  expect((await c.wait("1",{timeoutMs:2000,intervalMs:100})).reportState).toBe("archived");
  expect(n).toBe(2);
});

it("closes only one selected project and keeps its delayed receipt bound to the original issuer",async()=>{
  const a=("project:"+"a".repeat(43)) as ProjectRef, b=("project:"+"b".repeat(43)) as ProjectRef;
  const calls:string[]=[];
  let finish!:()=>void;
  const delayed=new Promise<void>(resolve=>{finish=resolve;});
  const api=createPlatform(async r=>{
    calls.push(r.projectRef!);
    if(r.projectRef===a)await delayed;
    return {schemaVersion:1,data:{items:[{id:r.projectRef}],projectRef:r.projectRef}};
  });
  const left=api.project(a),right=api.project(b);
  const pending=left.list();
  left.close();left.close();
  await expect(left.list()).rejects.toMatchObject({code:"project_closed"});
  expect((await right.list()).items[0]?.id).toBe(b);
  finish();
  expect((await pending).items[0]?.id).toBe(a);
  expect((await api.project(a).list()).items[0]?.id).toBe(a);
  expect(calls).toEqual([a,b,a]);
});
