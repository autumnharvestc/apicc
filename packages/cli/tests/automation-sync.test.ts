import {expect,it} from "vitest";
import {createServer} from "node:http";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {createDefaultRegistry,fileStorage} from "@apitern/core";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {perform} from "../src/automation/operations.js";
import {syncOperations} from "../src/automation/sync.js";
import {oid} from "./mcp-online.fixture.js";
it("requires a trusted origin for sync, separates preview from apply, reconciles original history and rolls it back", async()=>{
  const f=await localCaseExecutionFixture();
  const projectId=oid(3),signal=new AbortController().signal,received:string[]=[];
  let unavailable=false;
  const server=createServer((req,res)=>{
    received.push(req.url!);
    if(unavailable){res.writeHead(503);res.end("not available");return;}
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({openapi:"3.0.3",info:{title:"online",version:"1"},paths:{"/invoice":{get:{operationId:"invoice",responses:{200:{description:"OK"}}}}}}));
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const address=server.address();if(!address||typeof address==="string")throw Error("no address");
  const origin="http://127.0.0.1:"+address.port;
  const ctx={source:f.source,registry:createDefaultRegistry(),privateRoot:f.privateRoot,workspace:f.workspaceRoot,networkPrivateRoot:f.privateRoot,
    allowWrite:true,remote:false,signal,syncOrigins:[origin]};
  const call=(name:string,input:unknown={},options=ctx)=>perform(syncOperations.find(o=>o.name==="sync-"+name)!,options,{projectId},input) as Promise<any>;
  const project=()=>f.source.readProject(projectId,signal);
  const sourceId=randomUUID();
  try{
    const initial=(await project()).revision;
    const source={kind:"url",id:sourceId,revision:"1",formatVersion:1,moduleId:oid(4),url:origin+"/openapi.json"};
    const cfg={source,revision:initial,expectedSourceRevision:"0",intentId:randomUUID()};
    await call("configure",cfg);
    await expect(call("configure",cfg)).rejects.toThrow();
    expect((await call("sources")).items[0]).toMatchObject({id:sourceId,moduleId:oid(4)});
    const check={sourceId,revision:initial,expectedSourceRevision:"1",intentId:randomUUID()};
    await expect(call("check",check,{...ctx,syncOrigins:[]})).rejects.toThrow();
    expect(received).toEqual([]);
    unavailable=true;
    await expect(call("check",{...check,intentId:randomUUID()})).rejects.toThrow("sync-source-read-failed");
    expect((await project()).revision).toBe(initial);
    expect(received.splice(0)).toEqual(["/openapi.json"]);
    unavailable=false;
    const checked=await call("check",check);
    expect(received).toEqual(["/openapi.json"]);
    expect((await project()).revision).toBe(initial);
    const draft=await call("preview",{sourceId,candidateId:checked.candidateId});
    expect(draft.items.length).toBeGreaterThan(0);
    const entries=draft.items.map((e:any)=>({changeId:e.changeId,decision:"take-source"}));
    const review=await call("preview",{sourceId,candidateId:checked.candidateId,entries});
    const approval={...review.approval,intentId:randomUUID()};
    await expect(call("apply",{...approval,confirmation:"e".repeat(64)})).rejects.toThrow();
    expect((await project()).revision).toBe(initial);
    const done=await call("apply",approval);
    expect(done.status).toBe("committed");
    expect((await project()).revision).not.toBe(initial);
    expect((await call("history")).items[0].id).toBe(done.historyId);
    const rollback=await call("rollback-preview",{sourceId,historyId:done.historyId,intentId:randomUUID()});
    const renameModule=async (name:string)=>{
      const current=await fileStorage.load(f.workspaceRoot);
      current.workspace.groups[0]!.projects[0]!.collections[0]!.name=name;
      await fileStorage.save(f.workspaceRoot,current.workspace,{expectedRevision:current.revision,deletions:[]});
    };
    const original=(await project()).snapshot.project.collections[0]!.name;
    await renameModule("edited after sync");
    await expect(call("rollback",{...rollback.approval,intentId:randomUUID()})).rejects.toThrow("sync-conflict");
    await expect(call("rollback-preview",{sourceId,historyId:done.historyId,intentId:randomUUID()})).rejects.toThrow("sync-rollback-conflict");
    expect((await project()).snapshot.project.collections[0]!.name).toBe("edited after sync");
    await renameModule(original);
    expect((await call("rollback",{...rollback.approval,intentId:randomUUID()})).status).toBe("committed");
    expect((await project()).revision).toBe(initial);
    expect(f.requests).toEqual([]);
  }finally{server.closeAllConnections();server.close();await f.close();}
},40000);

it.each(["git-https","git-ssh"])("binds %s in stdio only for the trusted project, repository and complete material set",async kind=>{
  const f=await localCaseExecutionFixture(),projectId=oid(3),signal=new AbortController().signal;
  try{
    const origin=kind==="git-ssh"?"ssh://owned.test:22":"https://owned.test:443";
    const ctx={source:f.source,registry:createDefaultRegistry(),privateRoot:f.privateRoot,workspace:f.workspaceRoot,
      networkPrivateRoot:f.privateRoot,allowWrite:true,remote:false,signal,syncOrigins:[origin]};
    const op=(name:string)=>syncOperations.find(o=>o.name==="sync-"+name)!;
    const revision=(await f.source.readProject(projectId,signal)).revision;
    const binding={moduleId:oid(4),kind,...kind==="git-ssh"?
      {repositoryUrl:"ssh://owner@owned.test/owned.git",privateKeyRef:"owned-key",knownHostsRef:"owned-host",passphraseRef:"owned-pass"}:
      {repositoryUrl:"https://owned.test/owned.git",authRef:"owned-basic",networkProfileRef:"owned-network"}};
    const source={...binding,id:randomUUID(),revision:"1",formatVersion:1,ref:"refs/heads/main",filePath:"openapi.yaml"};
    const configure=(overrides:Record<string,unknown>={},expectedSourceRevision="0",options=ctx)=>
      perform(op("configure"),options,{projectId},{source:{...source,revision:String(Number(expectedSourceRevision)+1),...overrides},intentId:randomUUID(),revision,expectedSourceRevision});
    const dir=join(f.privateRoot,"sync-host"), file=join(dir,"bindings.json");
    await mkdir(dir,{recursive:true});
    const preset=async(groupId:string)=>writeFile(file,JSON.stringify({formatVersion:1,bindings:[{workspaceId:oid(1),groupId,projectId,...binding}]}));
    await preset(oid(90));
    await expect(configure()).rejects.toThrow("sync-binding-not-approved");
    await preset(oid(2));
    await expect(configure({},"0",{...ctx,syncOrigins:[]})).rejects.toThrow("sync-origin-not-approved");
    await expect(configure()).resolves.toMatchObject({id:source.id,kind,revision:"1"});
    await writeFile(file,JSON.stringify({formatVersion:1,bindings:[]}));
    await expect(configure({alias:"已核验来源"},"1")).resolves.toMatchObject({name:"已核验来源",revision:"2"});
    await expect(configure({repositoryUrl:binding.repositoryUrl.replace("owned.git","other.git")},"2")).rejects.toThrow("sync-binding-not-approved");
    await expect(configure(kind==="git-ssh"?{knownHostsRef:"other-host"}:{authRef:"other-basic"},"2")).rejects.toThrow("sync-binding-not-approved");
    await expect(configure(kind==="git-ssh"?{passphraseRef:undefined}:{networkProfileRef:undefined},"2")).rejects.toThrow("sync-binding-not-approved");
    const found=await perform(op("sources"),ctx,{projectId},{});
    expect(JSON.stringify(found)).not.toMatch(/owned[.-]/);
    expect(f.requests).toEqual([]);
  }finally{await f.close();}
},40000);
