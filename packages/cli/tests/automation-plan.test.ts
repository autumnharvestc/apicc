import {expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {createDefaultRegistry,StressPlanSchema,WorkflowSchema} from "@apitern/core";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {catalog} from "../src/automation/catalog.js";
import {runCli} from "../src/main.js";
import {projectReference} from "../src/automation/scope.js";

it("previews actual suite data rows and approves one workflow draft bound to its exact options",async()=>{
 const f=await localCaseExecutionFixture({configureProject(project){
   const module=project.collections[0]!, api=module.apis[0]!,caseId=api.cases[0]!.id;
   const data=randomUUID();
   project.datasets=[{id:data,formatVersion:1,name:"rows",columns:["n"],rows:[{n:1},{n:2}]}];
   project.suites=[{id:randomUUID(),formatVersion:1,name:"suite",tags:[],datasetId:data,reporters:[],failFast:false,
     selection:{kind:"explicit",entries:[{id:randomUUID(),kind:"case",collectionId:module.id,folderIds:[],apiId:api.contract.id,caseId}]}}];
   project.stressPlans=[{formatVersion:1,id:randomUUID(),name:"checkout",updatedAt:1,
     plan:StressPlanSchema.parse({formatVersion:1,target:{kind:"case",collectionId:module.id,apiId:api.contract.id,caseId},
       load:{kind:"constant-vus",vus:1},maxVus:1,termination:{maxIterations:2},maxRequestConcurrency:1,maxRps:10})}];
   project.workflows=[WorkflowSchema.parse({id:randomUUID(),name:"draft",status:"draft",executionVersion:2,
     nodes:[{id:"request",kind:"request",apiId:api.contract.id,caseId}],edges:[]})];
 }});
 f.release();
 const previous=process.exitCode;
 try{
  const project=await f.source.readProject(f.input.projectId,new AbortController().signal);
  const reference=projectReference(f.source,project);
  const kind=(kind:string)=>[...catalog(f.source,project,{kind})][0]!.targetRef!;
  const cli=async(...args:string[])=>{
   const lines:string[]=[];
   const code=await runCli(["--output","json","--workspace",f.workspaceRoot,"--project",reference,...args],
     createDefaultRegistry(),s=>lines.push(s),{loadPlugins:false,mcpHomeDir:f.privateRoot});
   return {code,...JSON.parse(lines[0]!)};
  };
  const suite=await cli("suites","preview",kind("suites"),"--location","local");
  expect(suite.data?.plan,JSON.stringify(suite)).toMatchObject({outerRows:2,plannedExecutions:2});
  const command=(action:string,...extra:string[])=>cli("workflows",action,kind("workflows"),"--location","local","--concurrency","2",...extra);
  const aliases=await cli("assets","list","--kind","suite");
  expect(aliases.data.items).toMatchObject([{kind:"suites",name:"suite"}]);
  const selected=[...catalog(f.source,project,{kind:"case"})][0]!;
  const detail=await cli("assets","get",selected.assetRef!);
  expect(detail.data.data.usedBy).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:"workflows",nodeIds:["request"]}),
    expect.objectContaining({kind:"suites",name:"suite"}),
    expect.objectContaining({kind:"stressPlans",name:"checkout",planRef:expect.stringMatching(/^plan:/),scenarioNumbers:[1]}),
  ]));
  const preview=await command("preview");
  expect(preview.data?.plan).toMatchObject({requiresApproval:true,nodes:1,maxConcurrency:2});
  expect((await command("run")).code).toBe(2);
  expect((await command("run","--approve-draft",preview.data.plan.approval,"--timeout-ms","5000")).code).toBe(2);
  expect(f.requests).toHaveLength(0);
  expect((await command("run","--approve-draft",preview.data.plan.approval)).code).toBe(0);
  expect(f.requests).toHaveLength(1);
  expect((await cli("runs","start","--ticket",suite.data.ticketId,"--intent","two-rows")).code).toBe(0);
  expect(f.requests.map(r=>r.url)).toEqual(["/saved-case","/saved-case","/saved-case"]);
  expect((await f.source.readProject(f.input.projectId,new AbortController().signal)).snapshot.definitionRevision).toBe(project.snapshot.definitionRevision);
 } finally{process.exitCode=previous;await f.close();}
},45000);

it("points to the stale suite entry and refuses unconfirmed retries before issuing a ticket",async()=>{
 const f=await localCaseExecutionFixture({configureProject(project){
   const module=project.collections[0]!,api=module.apis[0]!,caseId=api.cases[0]!.id;
   const env=randomUUID(),onlyThere=randomUUID();
   project.environments.push({id:env,name:"other",variables:{},baseUrls:{}});
   api.cases.push({...api.cases[0]!,id:onlyThere,scope:env});
   const selected={id:randomUUID(),kind:"case" as const,collectionId:module.id,folderIds:[],apiId:api.contract.id,caseId};
   project.suites=[{id:randomUUID(),formatVersion:1,name:"suite",tags:[],reporters:[],failFast:false,
    selection:{kind:"explicit",entries:[selected,{...selected,id:randomUUID(),caseId:onlyThere}]}}];
   if(api.contract.request.protocol==="http")api.contract.request.method="POST";
   if(api.cases[0]!.requestOverride?.protocol==="http")api.cases[0]!.requestOverride.method="POST";
   project.workflows=[WorkflowSchema.parse({id:randomUUID(),name:"retry",status:"enabled",executionVersion:2,
     nodes:[{id:"post",kind:"request",apiId:api.contract.id,caseId,policy:{retry:{maxAttempts:2,retryOn:["assertion"]}}}],edges:[]})];
 }});
 const previous=process.exitCode;
 try{
   const project=await f.source.readProject(f.input.projectId,new AbortController().signal);
   for(const [kind,expected] of [["suites","第 2 项"],["workflows","重复"]] as const){
     const ref=[...catalog(f.source,project,{kind})][0]!.targetRef!;
     const lines:string[]=[];
     const code=await runCli(["--output","json","--workspace",f.workspaceRoot,"--project",projectReference(f.source,project),kind,"preview",ref,"--location","local"],
       createDefaultRegistry(),s=>lines.push(s),{loadPlugins:false,mcpHomeDir:f.privateRoot});
     const result=JSON.parse(lines[0]!);
     expect(code).toBe(2);
     expect(result.error.message).toContain(expected);
     expect(result.data?.ticketId).toBeUndefined();
     expect(f.requests).toHaveLength(0);
   }
 }finally{process.exitCode=previous;await f.close();}
},30_000);
