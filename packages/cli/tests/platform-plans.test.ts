import {expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import {WorkflowSchema} from "@apitern/core";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {cliTransport,createPlatform} from "../src/platform/index.js";

it("uses a separate approval and identical bounded workflow inputs across independent SDK CLI processes",async()=>{
 const f=await localCaseExecutionFixture({configureProject(project){
   const api=project.collections[0]!.apis[0]!;
   project.workflows=[WorkflowSchema.parse({id:randomUUID(),name:"draft",status:"draft",executionVersion:2,
     nodes:[{id:"request",kind:"request",apiId:api.contract.id,caseId:api.cases[0]!.id}],edges:[]})];
 }});
 f.release();
 const cli=fileURLToPath(new URL("../dist/bin.js",import.meta.url));
 for(const key of ["HOME","USERPROFILE","APPDATA","XDG_CONFIG_HOME"])vi.stubEnv(key,f.privateRoot);
 try{
   const platform=createPlatform(cliTransport({cli,workspace:f.workspaceRoot,allowRun:true}));
   const [p]=(await platform.projects()).items;
   const selected=platform.project(p!.projectRef);
   const [flow]=(await selected.list({kind:"workflows"})).items;
   const input={targetRef:flow!.targetRef!,location:{kind:"local" as const},options:{inputs:{},maxConcurrency:2,timeoutMs:30000}};
   const preview=await selected.previewPlan("workflow",input);
   expect(preview.location.kind).toBe("local");
   expect(preview.environmentId).toBeNull();
   expect(preview.maxConcurrency).toBe(2);
   expect(preview.timeoutMs).toBe(30000);
   expect(preview).toMatchObject({requiresApproval:true,nodes:1,maxConcurrency:2});
   await expect(selected.prepare(input)).rejects.toMatchObject({code:"draft_approval_required"});
   const ticket=await selected.prepare({...input,draftApproval:preview.approval});
   const readOnly=createPlatform(cliTransport({cli,workspace:f.workspaceRoot})).project(p!.projectRef);
   const aiOnly=createPlatform(cliTransport({cli,workspace:f.workspaceRoot,allowAi:true})).project(p!.projectRef);
   expect(await aiOnly.operation("capabilities",{})).toMatchObject({permissions:{ai:true,run:false,write:false,stress:false}});
   expect(await selected.operation("capabilities",{})).toMatchObject({permissions:{ai:false,run:true,write:false,stress:false}});
   await expect.soft(readOnly.previewPlan("workflow",{...input,expectedRevision:"obsolete"}))
     .rejects.toMatchObject({code:"revision_conflict"});
   await expect.soft(readOnly.prepare({...input,draftApproval:preview.approval})).rejects.toMatchObject({code:"run_disabled"});
   await expect(readOnly.start(ticket.ticketId,"sdk-readonly")).rejects.toMatchObject({code:"run_disabled"});
   await expect(selected.startWithInputs(ticket.ticketId,"sdk-flow",{changed:true})).rejects.toMatchObject({code:"input_changed"});
   expect(f.requests).toHaveLength(0);
   const result=await selected.startWithInputs(ticket.ticketId,"sdk-flow",{});
   expect(result.state).toBe("ended");
   expect((await selected.report(result.runId)).items[0]).toMatchObject({passed:1});
   expect(f.requests.map(r=>r.url)).toEqual(["/saved-case"]);
 }finally{vi.unstubAllEnvs();await f.close();}
},90000);

it("binds a saved case input environment to separate CLI processes without accepting request overrides",async()=>{
  const environmentId=randomUUID(), other=randomUUID();
  const f=await localCaseExecutionFixture({configureProject(project){
    project.environments=[environmentId,other].map(id=>({id,name:id,variables:{},baseUrls:{}}));
  }});
  f.release();
  for(const key of ["HOME","USERPROFILE","APPDATA","XDG_CONFIG_HOME"])vi.stubEnv(key,f.privateRoot);
  try{
    const cli=fileURLToPath(new URL("../dist/bin.js",import.meta.url));
    const api=createPlatform(cliTransport({cli,workspace:f.workspaceRoot,allowRun:true}));
    const client=api.project((await api.projects()).items[0]!.projectRef);
    const targetRef=(await client.list({kind:"case"})).items[0]!.targetRef!;
    const input={targetRef,location:{kind:"local" as const},options:{inputs:{environmentId}}};
    await expect(client.prepare({...input,environmentId:other})).rejects.toMatchObject({code:"mcp-environment-conflict"});
    await expect(client.prepare({...input,options:{inputs:{environmentId,request:{path:"/other"}}}})).rejects.toMatchObject({code:"target-unavailable"});
    const prepared=await client.prepare(input);
    expect(prepared).toMatchObject({environmentId,environmentSource:"inner"});
    await expect(client.startWithInputs(prepared.ticketId,"case-input",{environmentId:other})).rejects.toMatchObject({code:"input_changed"});
    expect(f.requests).toHaveLength(0);
    const result=await client.startWithInputs(prepared.ticketId,"case-input",{environmentId});
    expect(result.state).toBe("ended");
    expect(f.requests.map(r=>r.url)).toEqual(["/saved-case"]);
  }finally{vi.unstubAllEnvs();await f.close();}
},90000);
