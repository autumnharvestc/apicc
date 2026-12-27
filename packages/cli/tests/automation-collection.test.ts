import { expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createDefaultRegistry, fileStorage, listContractWorkspaceDefinitionFiles, type ContractProject } from "@apicc/core";
import { catalog } from "../src/automation/catalog.js";
import { collectionOperations } from "../src/automation/collection.js";
import { perform } from "../src/automation/operations.js";
import { projectReference } from "../src/automation/scope.js";
import { createMcpSource } from "../src/mcp/source.js";
import { executionFixture, localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";

function withRows(project:ContractProject) {
  const parent=project.collections[0]!,base=parent.apis[0]!,child=structuredClone(base);
  child.contract.id=oid(22);
  child.cases[0]!.id=oid(23);
  child.cases[0]!.dataDriver={kind:"dataset",datasetId:oid(25)};
  parent.folders=[{id:oid(21),name:"orders",folders:[],apis:[child],preOperations:[],postOperations:[]}];
  project.datasets=[{formatVersion:1,id:oid(25),name:"two",columns:["k"],rows:[{k:"one"},{k:"two"}]}];
  project.environments=[{id:oid(26),name:"release",variables:{},baseUrls:{}}];
  base.cases.push({...structuredClone(base.cases[0]!),id:oid(27),name:"other environment",scope:"release"});
}

async function fixture(remote:boolean,configureProject:(p:ContractProject)=>void,beforeSubmit?:()=>Promise<void>) {
  const f=await executionFixture("online",{configureProject,beforeSubmit});
  const {source,privateRoot}=f;
  const ctx={source,privateRoot,remote,allowRun:true,registry:createDefaultRegistry(),signal:signal()};
  const project=await source.readProject(f.input.projectId,ctx.signal);
  const ref=projectReference(source,project),entries=[...catalog(source,project)];
  const scope=(kind:string)=>entries.find(entry=>entry.kind===kind)!.assetRef;
  async function preview(data:Record<string,unknown>){
    return perform(collectionOperations.find(op=>op.name==="collection-preview")!,ctx,{projectRef:ref},
      {location:f.input.location,recursive:true,...data}) as Promise<any>;
  }
  const action=(name:string,input:Record<string,string>)=>perform(collectionOperations.find(op=>op.name===name)!,ctx,{projectRef:ref},input);
  return {...f,revision:project.revision,ref,scope,preview,action};
}

it.each([false,true])("T01 previews current whole project, module and folder at a fixed revision, remote=%s",async remote=>{
  const f=await fixture(remote,withRows);
  try{
    const all=await f.preview({scopeRef:f.ref,expectedRevision:f.revision});
    expect(all).toMatchObject({revision:f.revision,status:remote?"preview":"prepared",plannedRows:3,
      applicable:2,invalidCount:0,skippedCount:1,skipped:[{reason:"environment"}]});
    expect(await f.preview({scopeRef:f.scope("folders")})).toMatchObject({plannedRows:2,applicable:1});
    expect(await f.preview({scopeRef:f.scope("collections"),recursive:false})).toMatchObject({plannedRows:1,applicable:1});
    expect(await f.preview({scopeRef:f.ref,recursive:false,environmentId:oid(26)})).toMatchObject({plannedRows:2,applicable:2});
    await expect(f.preview({scopeRef:f.ref,expectedRevision:"replaced"})).rejects.toThrow("collection-changed");
    await expect(f.preview({scopeRef:f.ref+"x"})).rejects.toThrow("target-unavailable");
    expect(f.counts).toMatchObject({submissions:0,business:0});
  }finally{await f.close();}
});

it.each([false,true])("T01 reports unavailable data separately and never issues a partially valid batch, remote=%s",async remote=>{
  const f=await fixture(remote,project=>{
    withRows(project);
    project.datasets![0]!.rows=[];
  });
  try{
    const view=await f.preview({scopeRef:f.scope("collections")});
    expect(view).toMatchObject({status:"invalid",applicable:1,skippedCount:1,invalidCount:1,
      invalid:[{reason:"test-data-unavailable"}],items:[{dataRows:1}]});
    expect(view).not.toHaveProperty("ticketId");
    expect(view).not.toHaveProperty("binding");
    expect(f.counts).toMatchObject({submissions:0,business:0});
  }finally{await f.close();}
});

it("T01 keeps an agent stop request after the dispatcher exits without claiming immediate cancellation",async()=>{
  const f=await fixture(false,()=>{});
  try{
    const {ticketId,binding}=await f.preview({scopeRef:f.ref});
    await expect(f.action("collection-stop",{ticketId})).rejects.toThrow("confirmation-required");
    await expect(f.action("collection-execute",{ticketId,binding:"invalid",intentId:"t01-accepted"})).rejects.toThrow("confirmation-mismatch");
    expect(f.counts.submissions).toBe(0);
    expect(await f.action("collection-execute",{ticketId,binding,intentId:"t01-accepted"})).toMatchObject({status:"accepted",cancellationRequested:false});
    expect(await f.action("collection-stop",{ticketId})).toMatchObject({status:"accepted",requested:true,cancellationRequested:true});
    expect(await f.action("collection-status",{ticketId})).toMatchObject({status:"accepted",cancellationRequested:true});
    expect(f.cancellations).toHaveLength(1);
    expect(f.counts.submissions).toBe(1);
  }finally{await f.close();}
});

it("T01 stops an in-flight first child by its accepted id and does not submit the second child",async()=>{
  let entered!:()=>void,resume!:()=>void;
  const submitting=new Promise<void>(resolve=>{entered=resolve;});
  const release=new Promise<void>(resolve=>{resume=resolve;});
  const f=await fixture(false,withRows,async()=>{entered();await release;});
  try{
    const {ticketId,binding}=await f.preview({scopeRef:f.ref});
    const launch=f.action("collection-execute",{ticketId,binding,intentId:"t01-before-receipt"});
    await Promise.race([submitting,launch]);
    try{
      expect(await f.action("collection-stop",{ticketId})).toMatchObject({requested:true,status:"accepted",remaining:1});
      expect(f.cancellations).toHaveLength(0);
    }finally{resume();await launch;}
    expect(await f.action("collection-status",{ticketId})).toMatchObject({cancellationRequested:true,status:"accepted",remaining:1});
    expect(f.cancellations).toHaveLength(1);
    expect(f.counts.submissions).toBe(1);
  }finally{resume();await f.close();}
});

it("RA-10 reads a verified local verdict after detail expiry but never trusts legacy green counters",async()=>{
  const f=await localCaseExecutionFixture();
  f.release();
  const registry=createDefaultRegistry(),workspace=f.workspaceRoot,privateRoot=f.privateRoot;
  const source=await createMcpSource({workspace,privateRoot,registry});
  const options={registry,source,workspace,privateRoot,remote:false,allowRun:true,signal:signal()};
  const ref={projectRef:projectReference(source,await source.readProject(f.input.projectId,options.signal))};
  const action=(name:string,input:Record<string,unknown>)=>perform(collectionOperations.find(op=>op.name===name)!,options,ref,input);
  try {
    const start=await action("collection-preview",{scopeRef:ref.projectRef,location:{kind:"local"},recursive:true});
    const {ticketId,binding}=start;
    const done=await action("collection-execute",{ticketId,binding,intentId:"expired-detail"});
    expect(done).toMatchObject({status:"succeeded",items:[{status:"succeeded",reportState:"archived"}]});
    const dir=join(privateRoot,"local-results-v1");
    const file=join(dir,readdirSync(dir).find(f=>f.endsWith(".sqlite"))!);
    const sqlite:typeof import("node:sqlite")=createRequire(import.meta.url)("node:sqlite");
    function update(sql:string){
      const db=new sqlite.DatabaseSync(file);
      try { db.exec(sql); } finally { db.close(); }
    }
    const query=()=>action("collection-status",{ticketId});
    update("UPDATE runs SET expires=1");
    expect(await query()).toMatchObject({status:"succeeded",items:[{status:"succeeded",reportState:"expired"}]});
    update("UPDATE runs SET verdict='failed'");
    expect(await query()).toMatchObject({status:"failed",items:[{status:"failed",reportState:"expired"}]});
    update("UPDATE runs SET verdict='passed',verdictVersion=NULL");
    expect(await query()).toMatchObject({status:"unknown",items:[{status:"unknown"}]});
    update(`UPDATE runs SET archive='archived',expires=NULL,payload='{"summary":{"items":[{"scriptEvents":[{"code":"script-failed"}]}]}}'`);
    const id=(done.items as {runId:string}[])[0]!.runId;
    expect(await source.getRun(id,options.signal,f.input.projectId)).toMatchObject({verdict:"failed"});
    expect(f.requests).toHaveLength(1);
  } finally {await source.close();await f.close();}
},30000);

it("B05 invalidates stale selections, never replaces a failed case by name and leaves its old report intact",async()=>{
  const f=await localCaseExecutionFixture({configureProject(project){
    project.collections[0]!.apis[0]!.cases[0]!.assertions=[{id:oid(31),target:"status",op:"eq",expected:"409"}];
  }});
  f.release();
  const registry=createDefaultRegistry(),workspace=f.workspaceRoot,privateRoot=f.privateRoot;
  const source=await createMcpSource({workspace,privateRoot,registry});
  const options={registry,source,workspace,privateRoot,remote:false,allowRun:true,signal:signal()};
  const ref={projectRef:projectReference(source,await source.readProject(f.input.projectId,options.signal))};
  const action=(name:string,input:Record<string,unknown>)=>perform(collectionOperations.find(op=>op.name===name)!,options,ref,input);
  const location={kind:"local"};
  try{
    const start=await action("collection-preview",{scopeRef:ref.projectRef,location,recursive:true});
    const done=await action("collection-execute",{ticketId:start.ticketId,binding:start.binding,intentId:"initial-failure"});
    expect(done).toMatchObject({status:"failed",items:[{status:"failed"}]});
    const id=(done.items as {runId:string}[])[0]!.runId;
    const selected=await action("rerun-preview",{runIds:[id,id],location});
    expect(selected).toMatchObject({requiresConfirmation:true,changed:[],items:[{dataRows:1}]});
    const old=await source.getReport(id,{},options.signal,f.input.projectId);
    const state=await fileStorage.load(workspace);
    const oldFiles=listContractWorkspaceDefinitionFiles(state.workspace);
    const test=state.workspace.groups[0]!.projects[0]!.collections[0]!.apis[0]!.cases[0]!;
    test.id=oid(32);
    const retained=new Set(listContractWorkspaceDefinitionFiles(state.workspace));
    await fileStorage.save(workspace,state.workspace,{expectedRevision:state.revision,deletions:oldFiles.filter(file=>!retained.has(file))});
    await expect(action("collection-execute",{ticketId:selected.ticketId,binding:selected.binding,intentId:"stale-batch"})).rejects.toThrow("collection-changed");
    expect(await action("rerun-preview",{runIds:[id],location})).toMatchObject({status:"empty",skipped:[id],items:[]});
    expect((await source.getReport(id,{},options.signal,f.input.projectId)).revision).toBe(old.revision);
    expect(f.requests).toHaveLength(1);
  }finally{await source.close();await f.close();}
},30000);
