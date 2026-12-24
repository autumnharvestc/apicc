import {it,expect} from "vitest";
import {createPlatform,type Request,type ProjectRef,type TargetRef} from "../src/platform/index.js";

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
  const plan=await client.collection.preview({scopeRef:"asset:module",recursive:true,location:{kind:"agent",agentId:"2"}});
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
