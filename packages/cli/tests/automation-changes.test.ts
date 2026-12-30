import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultRegistry, fileStorage, WorkspaceStorageError } from "@apitern/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeOperations } from "../src/automation/changes.js";
import { perform } from "../src/automation/operations.js";
import { localCaseExecutionFixture } from "./mcp-execution.fixture.js";
import { oid, onlineFixture } from "./mcp-online.fixture.js";
import { createMcpSource } from "../src/mcp/source.js";
import { executionCapabilityFor } from "../src/mcp/executionCapabilities.js";
import { selectedProject, projectReference } from "../src/automation/scope.js";
import { textDetail } from "../src/automation/toolResult.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(cleanups.splice(0).map(close => close()));
});

async function fixture(options?: Parameters<typeof localCaseExecutionFixture>[0]) {
  const f = await localCaseExecutionFixture(options);
  cleanups.push(f.close);
  const signal = new AbortController().signal;
  const ctx = {registry: createDefaultRegistry(), signal, privateRoot: f.privateRoot, workspace: f.workspaceRoot,
    source: f.source, remote: false, allowWrite: true};
  const read = () => f.source.readProject(oid(3), signal);
  const call = (name: string, args: unknown, options = ctx) => perform(
    changeOperations.find(op => op.name === "changes-" + name)!, options, {projectId:oid(3)}, args);
  const preview = async (edits: unknown[]) => call("preview", {revision:(await read()).revision, edits});
  const apply = (draft: Record<string,unknown>) => call("apply", {proposalId: draft.proposalId, confirmation: draft.confirmation});
  return {...f,ctx,call,read,preview,apply};
}
const rename = { kind: "collection", action: "update", id: oid(4), fields: {name: "changed"} };

describe("D00 isolated project proposals", () => {
  it("shows the selected diff, dependency and impact to text-only clients, excluding private draft data",()=>{
    const text=textDetail({status:"draft",changes:[{kind:"case",action:"update",id:oid(5),
      fields:[{field:"name",before:"example",after:"negative"}],impacts:["script-approval-required"],dependencies:[oid(4)],
      edits:[{content:"PRIVATE SCRIPT"}]}],edits:["PRIVATE DRAFT"]});
    for(const value of ["case","update","example","negative","script-approval-required",oid(4)]) expect(text).toContain(value);
    expect(text).not.toContain("PRIVATE");
  });
  it("binds the preview to the revision, selected project and exact edits, verifies one write and never sends", async () => {
    const f = await fixture(), other = await fixture();
    const before = await f.read();
    await expect(f.call("preview",{edits:[rename]})).rejects.toThrow();
    await expect(f.call("preview",{edits:[rename],revision:"old"})).rejects.toThrow("change-conflict");
    await expect(f.call("preview",{edits:[rename],revision:before.revision},{...f.ctx,allowWrite:false})).rejects.toThrow("operation-forbidden");
    const draft = await f.preview([rename]);
    expect(draft).toMatchObject({status:"draft",revision:before.revision,changes:[{
      kind:"collection",id:oid(4),action:"update",fields:[{field:"name",before:"saved-cases",after:"changed"}],
    }]});
    expect(draft.confirmation).toBeTruthy();
    const id = {proposalId:draft.proposalId};
    await expect(other.call("get", id,{...other.ctx,privateRoot:f.privateRoot})).rejects.toThrow("change-unavailable");
    await expect(f.call("apply",{...id,confirmation:"incorrect"})).rejects.toThrow();
    expect((await f.read()).revision).toEqual(before.revision);
    const write = vi.spyOn(fileStorage,"save");
    const applied = await f.apply(draft);
    expect(applied).toMatchObject({status:"applied",verified:true,revision:(await f.read()).revision});
    expect((await f.read()).snapshot.project.collections[0]?.name).toBe("changed");
    expect(await f.apply(draft)).toMatchObject(applied);
    expect(write).toHaveBeenCalledTimes(1);
    expect(f.requests).toHaveLength(0);
    expect((await f.source.listRuns(oid(3),{},f.ctx.signal)).items).toEqual([]);
  });
  it("retains a stale draft, previews it on a fresh revision and discards independently", async () => {
    const f = await fixture();
    const draft = await f.preview([rename]);
    const id = {proposalId:draft.proposalId};
    await f.changeDefinition();
    const current = await f.read();
    await expect(f.apply(draft)).rejects.toThrow("change-conflict");
    expect(await f.call("get",id)).toMatchObject({status:"conflict",revision:draft.revision,currentRevision:current.revision});
    const revised = await f.call("preview",{revision:current.revision,previousProposalId:draft.proposalId});
    expect(revised.previousProposalId).toBe(draft.proposalId);
    expect(revised.confirmation).not.toBe(draft.confirmation);
    await f.call("discard",id);
    await expect(f.apply(draft)).rejects.toThrow("change-unavailable");
    expect((await f.call("list",{})).items).toMatchObject([{proposalId:revised.proposalId}]);
    expect((await f.read()).revision).toEqual(current.revision);
    await f.apply(revised);
    const collection = (await f.read()).snapshot.project.collections[0]!;
    expect(collection.name).toBe("changed");
    expect(collection.apis[0]?.contract.request.path).toBe("/changed-after-prepare");
  });
  it("reconciles a lost write reply without dispatching a second save", async () => {
    const f = await fixture();
    const draft = await f.preview([rename]);
    const original = fileStorage.save;
    const write = vi.spyOn(fileStorage,"save").mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error("synthetic private reply");
    });
    expect(await f.apply(draft)).toMatchObject({status:"unknown",safeToRetry:false});
    expect(await f.call("reconcile",{proposalId:draft.proposalId})).toMatchObject({status:"applied",verified:true});
    expect(await f.apply(draft)).toMatchObject({status:"applied"});
    expect(write).toHaveBeenCalledTimes(1);
    expect(f.requests).toEqual([]);
  });
  it("lets a rejected compare-and-save be re-previewed or discarded without replay",async()=>{
    const f=await fixture();
    const proposal=await f.preview([rename]);
    const write=vi.spyOn(fileStorage,"save").mockRejectedValueOnce(new WorkspaceStorageError("revision-conflict","conflict"));
    expect(await f.apply(proposal)).toMatchObject({status:"conflict"});
    await expect(f.apply(proposal)).rejects.toThrow("change-conflict");
    const revision=(await f.read()).revision;
    const updated=await f.call("preview",{revision,previousProposalId:proposal.proposalId});
    expect(updated.status).toBe("draft");
    expect(await f.call("discard",{proposalId:proposal.proposalId})).toMatchObject({status:"discarded"});
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("rejects foreign edits and invalid fields as a whole", async () => {
    const f = await fixture();
    const before = await f.read();
    for (const bad of [{...rename,projectId:oid(99)},{...rename,id:oid(99)},
      {...rename,fields:{apis:[]}},{...rename,fields:{id:oid(42)}}]) {
      await expect(f.preview([rename,bad])).rejects.toThrow();
    }
    expect((await f.read()).revision).toEqual(before.revision);
    expect((await f.call("list",{})).items).toEqual([]);
  });
});

describe("D01 project directories and API contracts", () => {
  it("creates ordered collections and folders, moves a saved API without losing a case, copies with new IDs", async () => {
    const f=await fixture();
    const proposal=await f.preview([
      {kind:"collection",action:"create",id:oid(10),fields:{name:"orders"}},
      {kind:"collection",action:"order",id:oid(10),before:oid(4)},
      {kind:"folder",action:"create",id:oid(11),parent:oid(10),fields:{name:"nested"}},
      {kind:"api",action:"move",id:oid(5),parent:oid(4),target:oid(10)+"/"+oid(11)},
      {kind:"api",action:"copy",id:oid(5),parent:oid(10)+"/"+oid(11),target:oid(4),includeCases:true},
    ]);
    expect(proposal.changes).toMatchObject([{}, {}, {}, {impacts:expect.arrayContaining(["inheritance"])},
      {impacts:expect.arrayContaining(["include-cases","exclude-approvals"])}]);
    expect((await f.apply(proposal)).status).toBe("applied");
    const project=(await f.read()).snapshot.project;
    expect(project.directoryOrder?.[oid(3)]).toEqual([oid(10),oid(4)]);
    const moved=project.collections.find(c=>c.id===oid(10))!.folders[0]!.apis[0]!;
    expect(moved.cases[0]?.id).toBe(oid(6));
    const copy=project.collections.find(c=>c.id===oid(4))!.apis[0]!;
    expect(copy.contract.id).not.toBe(oid(5));
    expect(copy.cases[0]?.id).not.toBe(oid(6));
    expect(copy.contract.metadata.status).toBe("draft");
    await expect(f.preview([{kind:"folder",action:"move",id:oid(11),parent:oid(10),target:oid(10)+"/"+oid(11)}])).rejects.toThrow("directory-cycle");
    await expect(f.preview([{kind:"collection",action:"create",fields:{name:"orders"}}])).rejects.toThrow("directory-name-conflict");
    expect(f.requests).toEqual([]);
  });
  it("creates, partially updates and deletes an API by identity without publishing or overwriting siblings", async () => {
    const f=await fixture();
    const created=await f.preview([{kind:"api",action:"create",id:oid(12),parent:oid(4),
      fields:{name:"negative",request:{protocol:"http",method:"GET",baseUrl:f.baseUrl,path:"/bad"},
        responses:[{kind:"inline",id:oid(13),status:"404",description:"missing",headers:{},content:{}}]}}]);
    await f.apply(created);
    const edited=await f.preview([{kind:"api",action:"update",parent:oid(4),id:oid(12),
      fields:{request:{path:"/missing"},documentation:"Expected failure"}}]);
    expect(edited.changes).toMatchObject([{fields:expect.arrayContaining([{field:"path",before:"/bad",after:"/missing"}])}]);
    await f.apply(edited);
    const apis=(await f.read()).snapshot.project.collections[0]!.apis;
    expect(apis.find(a=>a.contract.id===oid(12))).toMatchObject({contract:{request:{method:"GET",path:"/missing"},
      responses:[{status:"404"}],metadata:{name:"negative",status:"draft"}},documentation:"Expected failure"});
    expect(apis.find(a=>a.contract.id===oid(5))!.contract.request.path).toBe("/saved-case");
    await f.apply(await f.preview([{kind:"api",action:"delete",id:oid(12),parent:oid(4)}]));
    expect((await f.read()).snapshot.project.collections[0]!.apis.map(a=>a.contract.id)).toEqual([oid(5)]);
    expect(f.requests).toEqual([]);
  });
});

describe("D02 test cases and request operations",()=>{
  it("adds an independent failing case; assertions, extractors and scripts never confer trust",async()=>{
    const f=await fixture();
    const api=(await f.read()).snapshot.project.collections[0]!.apis[0]!;
    const edit={kind:"case",apiId:oid(5),id:oid(15),scope:"base"};
    const created=await f.preview([{...edit,action:"create",fields:{
      name:"negative",tags:["negative"],requestOverride:{...api.contract.request,path:"/negative"},
      assertions:[{id:oid(21),target:"status",op:"eq",expected:"400"}],
      extractors:[{id:oid(22),name:"result",selector:{target:"bodyJson",path:"$.result"},method:"value",required:false}],
      preOperations:[{id:oid(23),type:"script",content:"throw new Error('PRIVATE_SCRIPT');"}]}}]);
    expect(JSON.stringify(created)).not.toContain("PRIVATE_SCRIPT");
    expect(JSON.stringify(created)).toContain("assertions[0].expected");
    expect(JSON.stringify(created)).toContain("400");
    expect(created.changes).toMatchObject([{impacts:expect.arrayContaining(["script-approval-required"])}]);
    await f.apply(created);
    const stored=(await f.read()).snapshot.project.collections[0]!.apis[0]!;
    expect(stored.cases[0]).toEqual(api.cases[0]);
    expect(stored.cases.find(c=>c.id===oid(15))).toMatchObject({requestOverride:{path:"/negative"},assertions:[{expected:"400"}],extractors:[{required:false}]});
    await f.apply(await f.preview([{...edit,action:"update",fields:{requestOverride:null,preOperations:[]}}]));
    expect((await f.read()).snapshot.project.collections[0]!.apis[0]!.cases.find(c=>c.id===oid(15))?.requestOverride).toBeUndefined();
    await f.apply(await f.preview([{...edit,action:"delete"}]));
    expect((await f.read()).snapshot.project.collections[0]!.apis[0]?.cases).toEqual(api.cases);
    expect(f.requests).toEqual([]);
  });
});

describe("D03 datasets, suites and workflows",()=>{
  it("imports CSV through the dataset parser and exports the selected data with bounded redacted rows",async()=>{
    const f=await fixture();
    await f.apply(await f.preview([{kind:"dataset",action:"create",id:oid(16),fields:{
      name:"orders",import:{format:"csv",content:"order,password\nABC,PRIVATE\nDEF,VALUE\n"}}}]));
    const exported=await f.call("dataset",{id:oid(16),limit:1});
    expect(exported).toMatchObject({columns:["order","password"],rows:[{order:"ABC",password:"[REDACTED]"}],nextOffset:1});
    expect(JSON.stringify(exported)).not.toContain("PRIVATE");
  });
  it("retains typed rows and explicit suite order, rejects dangling dependencies and permits a coordinated removal",async()=>{
    const f=await fixture();
    const rows=[{value:null},{},{value:""},{value:3}];
    const draft=await f.preview([
      {kind:"dataset",action:"create",id:oid(16),fields:{name:"inputs",columns:["value"],rows}},
      {kind:"suite",action:"create",id:oid(17),fields:{name:"check",datasetId:oid(16),
        selection:{kind:"explicit",entries:[{kind:"case",id:oid(18),collectionId:oid(4),folderIds:[],apiId:oid(5),caseId:oid(6)}]}}},
    ]);
    await f.apply(draft);
    const stored=(await f.read()).snapshot.project;
    expect(stored.datasets?.[0]?.rows).toEqual(rows);
    expect(stored.suites?.[0]?.datasetId).toEqual(oid(16));
    const remove={kind:"dataset",action:"delete",id:oid(16)};
    await expect(f.preview([remove])).rejects.toThrow("change-invalid-reference");
    await expect(f.preview([{kind:"api",action:"delete",id:oid(5),parent:oid(4)}])).rejects.toThrow("change-invalid-reference");
    await f.apply(await f.preview([{kind:"suite",action:"delete",id:oid(17)},remove]));
    expect((await f.read()).snapshot.project.datasets).toHaveLength(0);
  });
  it("lays out a business graph and rejects missing, cyclic and recursive links",async()=>{
    const f=await fixture();
    const graph={kind:"workflow",action:"create",id:oid(19),fields:{name:"check",
      nodes:[{id:"start",kind:"request",apiId:oid(5),caseId:oid(6)},{id:"end",kind:"noop"}],
      edges:[{id:"a",from:"start",to:"end"}]}};
    await f.apply(await f.preview([graph]));
    const wf=(await f.read()).snapshot.project.workflows[0]!;
    expect(wf.nodes[0]?.position).not.toEqual(wf.nodes[1]?.position);
    for (const fields of [{edges:[{id:"a",from:"start",to:"other"}]},
      {edges:[...wf.edges,{id:"b",from:"end",to:"start"}]},
      {nodes:[{id:"only",kind:"subflow",workflowId:oid(19)}],edges:[]}]) {
      await expect(f.preview([{kind:"workflow",action:"update",id:oid(19),fields}])).rejects.toThrow("change-invalid-reference");
    }
  });
});

describe("D04 environments and saved stress plans",()=>{
  it("protects a desktop plan added between preview and apply",async()=>{
    const f=await fixture();
    const proposed=await f.preview([{kind:"api",action:"delete",id:oid(5),parent:oid(4)}]);
    const key=createHash("sha256").update(JSON.stringify([oid(1),oid(2),oid(3)])).digest("hex");
    const dir=join(f.workspaceRoot,".apicc","stress-plans",key);
    mkdirSync(dir,{recursive:true});
    const plan={formatVersion:1,target:{kind:"case",collectionId:oid(4),apiId:oid(5),caseId:oid(6)},
      load:{kind:"constant-vus",vus:1},termination:{maxIterations:1}};
    writeFileSync(join(dir,oid(88)+".json"),JSON.stringify({id:oid(88),formatVersion:1,updatedAt:1,name:"local",plan}));
    await expect(f.apply(proposed)).rejects.toThrow("change-local-plan");
    expect((await f.read()).snapshot.project.collections[0]!.apis).toHaveLength(1);
  });
  it("preserves environment inheritance, saved plans and independent scheduling, rejects private variables and unsafe removal",async()=>{
    const f=await fixture();
    const target={kind:"case",collectionId:oid(4),apiId:oid(5),caseId:oid(6)};
    const load={kind:"constant-vus",vus:1},termination={durationMs:1000};
    const plan={formatVersion:1,target,load,termination,environmentId:oid(22)};
    const base={kind:"environment",action:"create",id:oid(21),fields:{name:"shared",variables:{region:"test"},baseUrls:{[oid(4)]:f.baseUrl}}};
    await expect(f.preview([{...base,fields:{name:"secret",variables:{password:"PRIVATE"}}}])).rejects.toThrow("change-sensitive");
    await f.apply(await f.preview([base,{kind:"environment",action:"create",id:oid(22),fields:{name:"qa",extends:"shared"}},
      {kind:"stressPlan",action:"create",id:oid(23),fields:{name:"smoke",plan}}]));
    const stored=(await f.read()).snapshot.project;
    expect(stored.environments.find(e=>e.id===oid(22))?.extends).toBe("shared");
    expect(await f.call("environment",{id:oid(22)})).toMatchObject({variables:[{key:"region",value:"test",source:"shared"}]});
    expect(stored.stressPlans?.[0]?.plan.environmentId).toEqual(oid(22));
    for(const id of [oid(21),oid(22)]) await expect(f.preview([{kind:"environment",action:"delete",id}])).rejects.toThrow("change-invalid-reference");
    const cp=await f.preview([{kind:"stressPlan",action:"copy",id:oid(23),fields:{name:"duplicate"}}]);
    await f.apply(cp);
    const plans=(await f.read()).snapshot.project.stressPlans!;
    expect(plans).toHaveLength(2);
    expect(plans[0]!.id).not.toEqual(plans[1]!.id);
    expect(f.requests).toEqual([]);
  });
});

describe("I03 explicit copy and D00 online member writes",()=>{
  it("checks both revisions, rejects mixed edits, and gives a cross-project copy new identities",async()=>{
    const f=await fixture();
    const initial=await fileStorage.load(f.workspaceRoot);
    const group=initial.workspace.groups[0]!;
    const added=structuredClone(group.projects[0]!);
    added.id=oid(31);
    added.collections[0]!.id=oid(32);
    added.collections[0]!.apis[0]!.contract.id=oid(33);
    group.projects.push(added);
    await fileStorage.save(f.workspaceRoot,initial.workspace,{expectedRevision:initial.revision,deletions:[]});
    const src=await selectedProject(f.source,{projectId:oid(31)},f.ctx.signal);
    const copy={kind:"api",action:"copy",parent:oid(32),id:oid(33),target:oid(4),includeCases:true};
    const request={sourceProjectRef:projectReference(f.source,src),sourceRevision:src.revision,
      revision:(await f.read()).revision,edits:[copy]};
    await expect(f.call("preview",{...request,edits:[copy,rename]})).rejects.toThrow("change-invalid-edit");
    await expect(f.call("preview",{...request,sourceRevision:"old"})).rejects.toThrow("change-conflict");
    const draft=await f.call("preview",request);
    const other=await fileStorage.load(f.workspaceRoot);
    other.workspace.groups[0]!.projects.find(p=>p.id===oid(31))!.name="changed by someone else";
    await fileStorage.save(f.workspaceRoot,other.workspace,{expectedRevision:other.revision,deletions:[]});
    await expect(f.apply(draft)).rejects.toThrow("change-conflict");
    const fresh=await selectedProject(f.source,{projectId:oid(31)},f.ctx.signal);
    await f.apply(await f.call("preview",{...request,sourceRevision:fresh.revision}));
    expect((await selectedProject(f.source,{projectId:oid(31)},f.ctx.signal)).revision).toBe(fresh.revision);
    const copies=(await f.read()).snapshot.project.collections[0]!.apis;
    expect(copies).toHaveLength(2);
    expect(copies.map(c=>c.contract.id)).not.toContain(oid(33));
    expect(f.requests).toEqual([]);
  });
  it("D00-9 re-previews matching edits privately without accepting a remote confirmation or copying its private journal", async () => {
    const f=await onlineFixture();
    const source=await createMcpSource({...f.deps,onlineProfile:"online-member"});
    cleanups.push(async()=>{await source.close();rmSync(f.home,{recursive:true,force:true});});
    const signal=new AbortController().signal, registry=createDefaultRegistry();
    const call=(remote:boolean,name:string,args:unknown)=>perform(changeOperations.find(o=>o.name==="changes-"+name)!,
      {source,allowWrite:true,signal,privateRoot:join(f.home,remote?"remote":"personal"),remote,registry},
      {projectId:"3"},args);
    const revision=(await source.readProject("3",signal)).revision;
    const request={revision,edits:[rename]};
    const original=await call(true,"preview",request);
    expect(original.desktopReview).toMatch(/^review:[0-9a-f-]{36}\.[0-9a-f]{64}$/);
    expect(textDetail(original)).toContain(String(original.desktopReview));
    expect(JSON.stringify(original)).not.toMatch(/ONLINE_DEFAULT_BODY|\.sqlite|\bedits\b/);
    expect((await call(true,"get",{proposalId:original.proposalId})).desktopReview).toEqual(original.desktopReview);
    const matching={...request,desktopReview:original.desktopReview};
    await expect(call(true,"preview",matching)).rejects.toThrow("operation-forbidden");
    await expect(call(false,"preview",{...matching,edits:[{...rename,fields:{name:"different"}}]})).rejects.toThrow("change-review-mismatch");
    await expect(call(false,"preview",{...request,desktopReview:"review:"+original.proposalId+"."+"0".repeat(64)})).rejects.toThrow("change-review-mismatch");
    const capability=executionCapabilityFor(source);
    if(capability.kind!=="online") throw Error("online member required");
    const bound=capability.contextFor("3");
    const context=vi.spyOn(capability,"contextFor");
    context.mockReturnValueOnce({...bound,ownerId:"other-member"});
    await expect(call(false,"preview",matching)).rejects.toThrow("operation-forbidden");
    context.mockReturnValueOnce({...bound,scope:{...bound.scope,groupId:"111"}});
    await expect(call(false,"preview",matching)).rejects.toThrow("change-review-mismatch");
    context.mockRestore();
    await expect(call(false,"get",{proposalId:original.proposalId})).rejects.toThrow("change-unavailable");
    expect((await call(false,"list",{})).items).toEqual([]);
    const next=await call(false,"preview",{...matching,edits:[Object.fromEntries(Object.entries(rename).reverse())]});
    expect(next).toMatchObject({status:"draft",reviewedProposalId:original.proposalId,changes:original.changes});
    expect(next.proposalId).not.toBe(original.proposalId);
    expect(next.confirmation).not.toBe(original.confirmation);
    await expect(call(false,"apply",{proposalId:next.proposalId,confirmation:original.confirmation})).rejects.toThrow("change-confirmation-required");
    await call(false,"discard",{proposalId:next.proposalId});
    expect((await call(true,"get",{proposalId:original.proposalId})).status).toBe("draft");
    expect(f.requests.some(r=>r.url.includes("business.example")||r.url.includes("/jobs")||r.method==="PUT")).toBe(false);
  });
  it("submits only the validated online delta under the selected workspace and verifies owner+version by GET",async()=>{
    const f=await onlineFixture();
    const sent:unknown[]=[];
    const source=await createMcpSource({...f.deps,onlineProfile:"online-member",mcpFetch:async(input,init)=>{
      if(init?.method!=="PUT") return f.deps.mcpFetch!(input,init);
      const delta=JSON.parse(String(init.body));
      sent.push({url:String(input),delta});
      for(const change of delta.changes) {
        const current=f.assets.files.find(file=>file.path===change.path)!;
        current.content=change.content;
        current.size=Buffer.byteLength(change.content);
        current.hash=createHash("sha256").update(change.content).digest("hex");
        current.version="2";
      }
      f.assets.version="2";
      return Response.json(f.assets);
    }});
    cleanups.push(async()=>{await source.close();rmSync(f.home,{recursive:true,force:true});});
    const ctx={source,allowWrite:true,signal:new AbortController().signal,privateRoot:f.home,remote:false,registry:createDefaultRegistry()};
    const call=(name:string,args:unknown)=>perform(changeOperations.find(o=>o.name==="changes-"+name)!,ctx,{projectId:"3"},args);
    const revision=(await source.readProject("3",ctx.signal)).revision;
    const draft=await call("preview",{revision,edits:[rename]});
    expect(sent).toEqual([]);
    expect(JSON.stringify(draft)).not.toContain("ONLINE_DEFAULT_BODY");
    const apply={proposalId:draft.proposalId,confirmation:draft.confirmation};
    const receipt=await call("apply",apply);
    expect(receipt).toMatchObject({status:"applied",verified:true,revision:expect.stringMatching(/^2:/)});
    expect(await call("apply",apply)).toEqual(receipt);
    expect(sent).toMatchObject([{url:"https://service.example/api/v1/workspaces/1/projects/3/assets",
      delta:{expectedGroupId:"2",expectedVersion:"1",contractProjectId:oid(3),changes:[{path:expect.stringContaining(oid(4))}],deletes:[]}}]);
    expect(f.requests.some(r=>r.url.includes("business.example")||r.url.includes("/jobs"))).toBe(false);
  });
});
