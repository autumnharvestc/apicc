import { expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { existsSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { apiCaseFilePath, createDefaultRegistry, fileStorage, listContractWorkspaceDefinitionFiles, withWorkspaceSnapshotLock,
  type ContractProject, type SecretStore } from "@apitern/core";
import { catalog, catalogTarget } from "../src/automation/catalog.js";
import { collectionOperations } from "../src/automation/collection.js";
import { perform } from "../src/automation/operations.js";
import { projectReference } from "../src/automation/scope.js";
import { createMcpSource } from "../src/mcp/source.js";
import { createScopedMcpServer, type McpServerOptions } from "../src/mcp/server.js";
import { createPlatform, mcpTransport, type ProjectRef } from "../src/platform/index.js";
import { createMcpExecutionHost } from "../src/mcp/execution.js";
import { executionCapabilityFor, registerOwnedRunReader } from "../src/mcp/executionCapabilities.js";
import { historyFor } from "../src/mcp/retainedRuns.js";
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

async function localBatch(count=2) {
  const hooks:{version?:(n:number)=>void|Promise<void>;dispatch?:()=>void;response?:(n:number)=>void}={};
  const f=await localCaseExecutionFixture({
    async responseGate(n){hooks.response?.(n);},
    configureProject(project){
      const api=project.collections[0]!.apis[0]!,base=api.cases[0]!;
      api.contract.request.auth={kind:"bearer",token:{id:oid(40),policy:"test-auto"}};
      api.cases=Array.from({length:count},(_,i)=>({...structuredClone(base),id:oid(100+i),name:"case-"+i,
        requestOverride:{...structuredClone(api.contract.request),path:"/selected/"+i}}));
    },
  });
  f.release();
  let versions=0,resolutions=0,version="v1";
  const secretStore:SecretStore={
    async version(){versions++;await hooks.version?.(versions);return version;},
    async resolve(_scope,_ref,expected){resolutions++;if(expected!==version)throw Error("wrong-version");return "synthetic-only";},
    async status(){return "available";},
    async put(){throw Error("unexpected-write");},async remove(){throw Error("unexpected-delete");},
  };
  const registry=createDefaultRegistry(),workspace=f.workspaceRoot,privateRoot=f.privateRoot;
  if(f.input.target.kind!=="debug")throw Error("debug fixture required");
  const path=join(workspace,apiCaseFilePath(f.input.target.invocation.locator,oid(101),"base"));
  utimesSync(path,1700000000,1700000000);
  const source=await createMcpSource({workspace,privateRoot,registry});
  const ctx={source,registry,workspace,privateRoot,allowRun:true,signal:signal(),remote:false,secretStore,
    networkPrivateRoot:join(privateRoot,"network"),onDispatch(){hooks.dispatch?.();}};
  const project=await source.readProject(f.input.projectId,ctx.signal);
  const ref={projectRef:projectReference(source,project)};
  const call=(name:string,args:Record<string,unknown>)=>perform(collectionOperations.find(op=>op.name===name)!,ctx,ref,args);
  function edit() {
    const before=statSync(path),content=readFileSync(path,"utf8");
    expect(content).toContain("case-1");
    writeFileSync(path,content.replace("case-1","edit-1"));
    utimesSync(path,before.atime,before.mtime);
    expect(statSync(path).size).toBe(before.size);
    expect(statSync(path).mtimeMs).toBe(before.mtimeMs);
  }
  return {source,registry,workspace,privateRoot,ctx,project,requests:f.requests,hooks,edit,call,rotate(){version="v2";},
    counts:()=>({versions,resolutions}),
    preview:()=>call("collection-preview",{scopeRef:ref.projectRef,location:{kind:"local"},recursive:true}),
    execute:({ticketId,binding}:Record<string,unknown>)=>call("collection-execute",{ticketId,binding,intentId:"fixed-batch"}),
    status:({ticketId}:Record<string,unknown>)=>call("collection-status",{ticketId}),
    async close(){await source.close();await f.close();}};
}

async function batchClient(source:Parameters<typeof createScopedMcpServer>[0],options:McpServerOptions,ref:string){
  const client=new Client({name:"batch-receipts",version:"1"});
  const server=createScopedMcpServer(source,{...options,allowRun:true});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const close=async()=>{try{await client.close();}finally{await server.close();}};
  try {
    await Promise.all([client.connect(a),server.connect(b)]);
    const project=createPlatform(mcpTransport(client)).project(ref as ProjectRef);
    return {project,close,async execute(plan:Record<string,unknown>,intentId:string){
      const reply=await client.callTool({name:"collection-execute",
        arguments:{projectRef:ref,ticketId:plan.ticketId,binding:plan.binding,intentId}});
      expect(reply.isError).toBe(true);
      expect(reply.structuredContent).toMatchObject({schemaVersion:1});
      const data=(reply.structuredContent as {data:Record<string,unknown>}).data;
      expect(data).toMatchObject({projectRef:ref,ticketId:plan.ticketId,intentId,safeToRetry:false,next:"collection-status"});
      expect(data.message).toMatch(/collection-status.*整单.*勿.*重复提交/);
      expect(JSON.stringify(reply.content)).toContain("collection-status");
      return {data,text:JSON.stringify(reply)};
    }};
  } catch(error){await close();throw error;}
}

it.each([
  ["mcp-ticket-expired","过期",0],
  ["collection-changed","定义",1],
  ["mcp-material-changed","凭据",1],
] as const)("RA-10 MCP reports %s after claim with the original intent and a whole-batch query",async(code,reason,sent)=>{
  const f=await localBatch();
  const api=await batchClient(f.source,f.ctx,projectReference(f.source,f.project));
  try {
    if(code==="mcp-ticket-expired"){
      vi.useFakeTimers({toFake:["Date"]});
      f.hooks.version=n=>{if(n===6)vi.setSystemTime(Date.now()+300001);};
    }else f.hooks.response=n=>{
      if(n!==0)return;
      if(code==="collection-changed")f.edit();
      else {
        let next=0;
        f.hooks.version=()=>{if(++next===2)f.rotate();};
      }
    };
    const plan=await f.preview();
    const {data,text}=await api.execute(plan,"original-intent");
    expect(data).toMatchObject({error:code,status:"unknown"});
    expect(data.message).toContain(reason);
    expect(text).not.toMatch(/回执过大|超过输出预算|未启动|未开始|synthetic-only/);
    const receipt={data:{status:"unknown",ticketId:plan.ticketId,remaining:2-sent,
      items:sent?[{status:"succeeded"}]:[]}};
    await expect(api.project.collection.status(String(plan.ticketId))).rejects.toMatchObject({safeToRetry:false,receipt});
    await expect(api.project.collection.execute(String(plan.ticketId),String(plan.binding),"original-intent"))
      .rejects.toMatchObject({safeToRetry:false,receipt});
    expect(f.requests.map(r=>r.url)).toEqual(sent?["/selected/0"]:[]);
  } finally {vi.useRealTimers();await api.close();await f.close();}
},30000);

it("RA-10 MCP distinguishes an oversized successful receipt from failed dispatch",async()=>{
  const f=await localBatch(12);
  const api=await batchClient(f.source,{...f.ctx,maxOutputBytes:4096},projectReference(f.source,f.project));
  try {
    const plan=await f.preview();
    const {data}=await api.execute(plan,String.fromCharCode(1).repeat(512));
    expect(data).toMatchObject({error:"receipt_too_large",status:"succeeded",remaining:0});
    expect(data.message).toContain("输出预算");
    expect(await f.status(plan)).toMatchObject({status:"succeeded",remaining:0});
    expect(f.requests).toHaveLength(12);
  } finally {await api.close();await f.close();}
},30000);

it("RA-10 MCP withholds unrecognised provider text after claim even when it resembles a business code",async()=>{
  const f=await fixture(false,()=>{});
  const api=await batchClient(f.source,{privateRoot:f.privateRoot},f.ref);
  try {
    const plan=await f.preview({scopeRef:f.ref});
    const cap=executionCapabilityFor(f.source),authenticate=cap.authenticate.bind(cap);
    let count=0;
    const auth=vi.spyOn(cap,"authenticate").mockImplementation(async signal=>{
      await authenticate(signal);
      if(++count===3)throw Error("collection-private-provider-message");
    });
    try {
      const {data,text}=await api.execute(plan,"uncertain-intent");
      expect(data).toMatchObject({error:"outcome_unknown",status:"unknown"});
      expect(text).not.toMatch(/private-provider-message|输出预算|回执过大/);
      expect(f.counts.submissions).toBe(0);
    } finally {auth.mockRestore();}
  } finally {await api.close();await f.close();}
},30000);

it.each([500,501])("RA-10 keeps the remote collection limit and per-target authority at %i",async count=>{
  const f=await fixture(true,project=>{
    const api=project.collections[0]!.apis[0]!,base=api.cases[0]!;
    api.cases=Array.from({length:count},(_,i)=>({...structuredClone(base),id:oid(100+i)}));
  });
  try {
    if(count===501)await expect(f.preview({scopeRef:f.ref})).rejects.toThrow("collection-too-large");
    else {
      const result=await f.preview({scopeRef:f.ref});
      expect(result).toMatchObject({status:"preview",applicable:500,approval:"per-target"});
      expect(new Set(result.items.map((row:{targetRef:string})=>row.targetRef)).size).toBe(500);
      expect(result).not.toHaveProperty("ticketId");
    }
    expect(f.counts).toMatchObject({submissions:0,business:0});
  } finally {await f.close();}
},30000);

it("RA-10 binds each selection once per phase, retains 21 scoped verdicts and never replays dispatch",async()=>{
  const f=await localBatch(21);
  const loads=vi.spyOn(fileStorage,"load");
  try {
    const capability=executionCapabilityFor(f.source);
    if(capability.kind!=="local"||!capability.collection)throw Error("local collection expected");
    const opened=vi.spyOn(capability.collection,"open");
    const started=Date.now(),plan=await f.preview();
    expect(plan).toMatchObject({status:"prepared",applicable:21});
    expect(Date.parse(String(plan.expiresAt))).toBeLessThanOrEqual(Date.now()+300000);
    expect(Date.parse(String(plan.expiresAt))).toBeGreaterThanOrEqual(started+300000);
    expect(f.counts()).toEqual({versions:21,resolutions:0});
    expect(f.requests).toEqual([]);
    expect(loads.mock.calls.length).toBeLessThanOrEqual(4);
    const result=await f.execute(plan);
    expect(opened).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({status:"succeeded",remaining:0});
    const items=result.items as {runId:string;status:string;reportState:string}[];
    expect(new Set(items.map(r=>r.runId)).size).toBe(21);
    expect(items[0]).toMatchObject({reportState:"expired",status:"succeeded"});
    expect(items.slice(1).every(r=>r.reportState==="archived"&&r.status==="succeeded")).toBe(true);
    expect(f.counts().resolutions).toBe(21);
    for(const query of [f.status,f.execute]){
      loads.mockClear();
      expect(await query(plan)).toEqual(result);
      expect(loads.mock.calls.length).toBeLessThanOrEqual(5);
    }
    expect(opened).toHaveBeenCalledTimes(2);
    expect(f.requests.map(r=>r.url)).toEqual(Array.from({length:21},(_,i)=>"/selected/"+i));
    expect(existsSync(join(f.workspace,".apicc","write-lock"))).toBe(false);
    opened.mockRestore();
  } finally {loads.mockRestore();await f.close();}
},60000);

it.each([2,4,5,6])("RA-10 rejects a same-size external edit at local binding %i before any request",async at=>{
  const f=await localBatch();
  try {
    // Two previews, two preflight preparations, then the first live preparation and final material check.
    f.hooks.version=n=>{if(n===at)f.edit();};
    if(at===2)await expect(f.preview()).rejects.toThrow("collection-changed");
    else {
      const plan=await f.preview();
      await expect(f.execute(plan)).rejects.toThrow("collection-changed");
      if(at===4)expect(await f.status(plan)).toMatchObject({status:"prepared",items:[],remaining:2});
      else expect(await f.execute(plan)).toMatchObject({status:"unknown",items:[],remaining:2});
    }
    expect(f.requests).toEqual([]);
    expect(f.counts().resolutions).toBe(0);
    expect(historyFor(f.source,f.project).list(f.project)).toEqual([]);
    expect(existsSync(join(f.workspace,".apicc","write-lock"))).toBe(false);
  } finally {await f.close();}
},30000);

it("RA-10 a stop committed during the last asynchronous check wins before local intent admission",async()=>{
  const f=await localBatch();
  let entered!:()=>void,release!:()=>void;
  const waiting=new Promise<void>(done=>{entered=done;});
  const gate=new Promise<void>(done=>{release=done;});
  try {
    vi.useFakeTimers({toFake:["Date","setInterval","clearInterval"]});
    f.hooks.version=async n=>{if(n===6){entered();await gate;}};
    const plan=await f.preview(),launch=f.execute(plan);
    let stopped;
    try {
      await Promise.race([waiting,launch]);
      vi.advanceTimersByTime(12000);
      stopped=await f.call("collection-stop",{ticketId:plan.ticketId});
    } finally {release();await launch;}
    expect(stopped).toMatchObject({requested:true,cancellationRequested:true,items:[],remaining:2});
    expect(await launch).toMatchObject({status:"cancelled",remaining:2,items:[]});
    expect(await f.execute(plan)).toMatchObject({status:"cancelled",remaining:2,items:[]});
    expect(f.counts().resolutions).toBe(0);
    expect(f.requests).toEqual([]);
    expect(historyFor(f.source,f.project).list(f.project)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {release();vi.useRealTimers();await f.close();}
},30000);

it("RA-10 refuses an expired live ticket after its last asynchronous check",async()=>{
  const f=await localBatch();
  try {
    vi.useFakeTimers({toFake:["Date"]});
    f.hooks.version=n=>{if(n===6)vi.setSystemTime(Date.now()+300001);};
    const plan=await f.preview();
    await expect(f.execute(plan)).rejects.toThrow("mcp-ticket-expired");
    expect(await f.status(plan)).toMatchObject({status:"unknown",remaining:2,items:[]});
    expect(f.requests).toEqual([]);
    expect(historyFor(f.source,f.project).list(f.project)).toEqual([]);
  } finally {vi.useRealTimers();await f.close();}
},30000);

it.each([1,2])("RA-10 single local preparation or consumption rejects an edit during material check %i",async at=>{
  const f=await localBatch(),host=createMcpExecutionHost(f.ctx);
  try {
    const {projectId,groupId,revision}=f.project;
    const row=[...catalog(f.source,f.project)].find(r=>r.kind==="case")!;
    f.hooks.version=n=>{if(n===at)f.edit();};
    const prepare=()=>host.prepare({projectId,groupId,expectedRevision:revision,location:{kind:"local"},
      target:catalogTarget(f.project,row)},signal());
    if(at===1)await expect(prepare()).rejects.toThrow("mcp-ticket-definition-changed");
    else {
      const ticket=await prepare();
      await expect(host.start({projectId,groupId,ticketId:ticket.ticketId,intentId:"single-edit"},signal()))
        .rejects.toThrow("mcp-ticket-definition-changed");
    }
    expect(f.counts().resolutions).toBe(0);
    expect(f.requests).toEqual([]);
    expect(historyFor(f.source,f.project).list(f.project)).toEqual([]);
  } finally {await host.close();await f.close();}
},30000);

it("RA-10 rechecks exact local terminal facts when archived rows expire between listing, lookup and payload read",async()=>{
  const f=await localBatch();
  try {
    const plan=await f.preview(),done=await f.execute(plan);
    const [first,second]=done.items as {runId:string}[];
    const dir=join(f.privateRoot,"local-results-v1");
    const file=join(dir,readdirSync(dir).find(name=>name.endsWith(".sqlite"))!);
    const sqlite:typeof import("node:sqlite")=createRequire(import.meta.url)("node:sqlite");
    const expire=(id:string,sql:string)=>{
      const db=new sqlite.DatabaseSync(file);
      try {expect(db.prepare("UPDATE runs SET "+sql+" WHERE id=?").run(id).changes).toBe(1);}
      finally {db.close();}
    };
    const prior=historyFor(f.source,f.project).lookup(f.project,second!.runId)!;
    const seen=new Set<string>();
    const unregister=registerOwnedRunReader(f.source,{
      revision:()=>0,list:()=>[],
      get(id){
        if(seen.has(id))return;
        if(id===first!.runId){seen.add(id);expire(id,"archive='expired',payload=NULL,bytes=0");}
        if(id===second!.runId)return prior.run;
      },
      async report(id){seen.add(id);expire(id,"expires=1");return prior.report();},
    });
    try {
      const result=await f.status(plan);
      expect(seen.size).toBe(2);
      expect(result).toMatchObject({status:"succeeded",items:[first,second].map(r=>
        ({runId:r!.runId,status:"succeeded",reportState:"expired"}))});
      expect(await f.execute(plan)).toEqual(result);
      expect(f.requests).toHaveLength(2);
    } finally {unregister();}
  } finally {await f.close();}
},30000);

it("RA-10 never promotes missing, mismatched, unverified or rejected local results on an expiry race",async()=>{
  const f=await localBatch(6);
  try {
    const plan=await f.preview(),done=await f.execute(plan);
    const ids=(done.items as {runId:string}[]).map(row=>row.runId);
    const dir=join(f.privateRoot,"local-results-v1");
    const file=join(dir,readdirSync(dir).find(name=>name.endsWith(".sqlite"))!);
    const sqlite:typeof import("node:sqlite")=createRequire(import.meta.url)("node:sqlite");
    const history=historyFor(f.source,f.project);
    const saved=ids.map(id=>history.lookup(f.project,id)!);
    const seen=new Set<string>();
    const eviction="UPDATE runs SET archive='expired',payload=NULL,bytes=0";
    const changes=["DELETE FROM runs",eviction+",revision='different'",eviction+",verdictVersion=NULL",
      "UPDATE runs SET payload=NULL,bytes=0",eviction,eviction+",finished=NULL"];
    const unregister=registerOwnedRunReader(f.source,{
      revision:()=>0,list:()=>[],
      get(id){if(!seen.has(id))return saved[ids.indexOf(id)]?.run;},
      async report(id){
        const index=ids.indexOf(id);
        seen.add(id);
        const db=new sqlite.DatabaseSync(file);
        try {expect(db.prepare(changes[index]+" WHERE id=?").run(id).changes).toBe(1);}
        finally {db.close();}
        if(index===4)throw Error("MCP report-unowned");
        return saved[index]!.report();
      },
    });
    try {
      const result=await f.status(plan);
      expect(seen.size).toBe(6);
      expect(result).toMatchObject({status:"unknown",items:ids.map(runId=>({runId,status:"unknown"}))});
      expect(f.requests).toHaveLength(6);
    } finally {unregister();}
  } finally {await f.close();}
},30000);

it("RA-10 stops before the next child when its saved definition changes during the first reply",async()=>{
  const f=await localBatch();
  try {
    f.hooks.response=n=>{if(n===0)f.edit();};
    const plan=await f.preview();
    await expect(f.execute(plan)).rejects.toThrow("collection-changed");
    expect(await f.execute(plan)).toMatchObject({status:"unknown",remaining:1,items:[{status:"succeeded"}]});
    expect(f.requests.map(r=>r.url)).toEqual(["/selected/0"]);
  } finally {await f.close();}
},30000);

it("RA-10 refuses a concurrent writer with identical bytes, then rejects rotated live credentials",async()=>{
  const f=await localBatch();
  try {
    const plan=await f.preview();
    await withWorkspaceSnapshotLock(f.workspace,async assertLease=>{
      await expect(f.execute(plan)).rejects.toMatchObject({reason:"busy"});
      await assertLease();
    });
    expect(await f.status(plan)).toMatchObject({status:"prepared",items:[]});
    f.hooks.dispatch=f.rotate;
    await expect(f.execute(plan)).rejects.toThrow("collection-changed");
    expect(f.counts().resolutions).toBe(0);
    expect(f.requests).toEqual([]);
  } finally {await f.close();}
},30000);

it("RA-10 rechecks the reader's project after loading receipts and never replaces a custom storage authority",async()=>{
  const f=await localBatch();
  try {
    const plan=await f.preview();
    await f.execute(plan);
    const unregister=registerOwnedRunReader(f.source,{
      revision:()=>0,get:()=>undefined,list(){f.edit();return [];},async report(){throw Error("unavailable");},
    });
    try {await expect(f.status(plan)).rejects.toThrow("collection-changed");}
    finally {unregister();}
    let reads=0;
    f.registry.registerStorage({...fileStorage,async load(root){
      if(++reads>2)throw Error("custom-authority-revoked");
      return fileStorage.load(root);
    }});
    await expect(f.preview()).rejects.toThrow("custom-authority-revoked");
    expect(f.requests).toHaveLength(2);
  } finally {await f.close();}
},30000);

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

it("RA-10 a stop during final agent authentication prevents journal admission and any submission",async()=>{
  const f=await fixture(false,()=>{});
  let entered!:()=>void,release!:()=>void;
  const waiting=new Promise<void>(done=>{entered=done;});
  const gate=new Promise<void>(done=>{release=done;});
  try{
    const {ticketId,binding}=await f.preview({scopeRef:f.ref});
    const cap=executionCapabilityFor(f.source),authenticate=cap.authenticate.bind(cap);
    let count=0;
    const auth=vi.spyOn(cap,"authenticate").mockImplementation(async signal=>{
      await authenticate(signal);
      if(++count===3){entered();await gate;}
    });
    try{
      const args={ticketId,binding,intentId:"agent-before-admission"};
      const launch=f.action("collection-execute",args);
      let stopped;
      try{
        await Promise.race([waiting,launch]);
        stopped=await f.action("collection-stop",{ticketId});
        expect(f.counts.submissions).toBe(0);
      }finally{release();await launch;}
      expect(stopped).toMatchObject({requested:true,cancellationRequested:true,items:[],remaining:1});
      expect(await launch).toMatchObject({status:"cancelled",items:[],remaining:1});
      expect(await f.action("collection-execute",args)).toMatchObject({status:"cancelled",items:[],remaining:1});
      expect(f.counts).toMatchObject({submissions:0,business:0});
      expect(f.cancellations).toHaveLength(0);
      expect(existsSync(join(f.privateRoot,"intent-receipts-v1"))).toBe(false);
    }finally{auth.mockRestore();}
  }finally{release();await f.close();}
},30000);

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
    update("UPDATE runs SET verdict='cancelled'");
    expect(await query()).toMatchObject({status:"cancelled",items:[{status:"cancelled",reportState:"expired"}]});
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
