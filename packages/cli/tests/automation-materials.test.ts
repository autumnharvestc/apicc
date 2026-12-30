import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultRegistry, type SecretStore } from "@apitern/core";
import { describe,expect,it,vi } from "vitest";
import { changeOperations } from "../src/automation/changes.js";
import { perform } from "../src/automation/operations.js";
import { executionFixture,localCaseExecutionFixture,signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";
import { textDetail } from "../src/automation/toolResult.js";

describe("D04 declared material references",()=>{
  it("binds only the selected project's available version, without resolving a credential or reading file content",async()=>{
    const config={configureProject(project:import("@apitern/core").ContractProject){
      const api=structuredClone(project.collections[0]!.apis[0]!);
      api.contract.id=oid(32);
      api.contract.metadata.name="other";
      api.contract.request.auth={kind:"bearer",token:{id:"orders",policy:"test-auto"}};
      if(api.contract.request.protocol==="http") api.contract.request.body={kind:"binary",contentType:"application/octet-stream",file:{path:".apicc/materials/sample.bin"}};
      project.collections[0]!.apis.push(api);
    }};
    const f=await localCaseExecutionFixture(config),other=await localCaseExecutionFixture(config);
    try {
      mkdirSync(join(f.workspaceRoot,".apicc/materials"),{recursive:true});
      writeFileSync(join(f.workspaceRoot,".apicc/materials/sample.bin"),"PRIVATE_BYTES");
      let version="1";
      const store:SecretStore={metadata:vi.fn(async()=>({state:"indexed" as const,version})),status:vi.fn(),version:vi.fn(),resolve:vi.fn(),put:vi.fn(),remove:vi.fn()};
      const call=(name:string,input:unknown,fixture=f)=>perform(changeOperations.find(op=>op.name==="changes-"+name)!,
        {source:fixture.source,signal:signal(),privateRoot:fixture.privateRoot,remote:false,allowWrite:true,registry:createDefaultRegistry(),secretStore:store},
        {projectId:oid(3)},input);
      const location={kind:"local"};
      const info=await call("materials",{location});
      expect(JSON.stringify(info)).not.toMatch(/PRIVATE_BYTES|sample\.bin/);
      const items=info.items as Array<{kind:string;status:string;selectionRef:string;materialRef:string}>;
      expect(items).toHaveLength(2);
      const credential=items.find(i=>i.kind==="credential")!,file=items.find(i=>i.kind==="attachment")!;
      expect(credential).toMatchObject({materialRef:"orders",status:"indexed",version:"1",reason:"runtime-check-required"});
      expect(textDetail(info)).toContain(credential.selectionRef);
      expect(file.status).toBe("available");
      expect((await call("materials",{location},other)).items).toEqual(expect.arrayContaining([expect.objectContaining({kind:"attachment",status:"missing"})]));
      await expect(call("materials",{location:{kind:"agent",agentId:"2"}})).rejects.toThrow("change-material-location");
      const edits=items.map(({selectionRef})=>({kind:"material",action:"bind",apiId:oid(5),selectionRef,location}));
      const revision=(await f.source.readProject(oid(3),signal())).revision;
      await expect(call("preview",{revision,edits:[{kind:"api",action:"update",id:oid(5),parent:oid(4),
        fields:{request:{auth:{kind:"bearer",token:{id:"orders",policy:"test-auto"}}}}}]})).rejects.toThrow("change-material-unavailable");
      const draft=await call("preview",{revision,edits});
      expect(JSON.stringify(draft)).not.toContain("sample.bin");
      const otherRevision=(await other.source.readProject(oid(3),signal())).revision;
      await expect(call("preview",{revision:otherRevision,edits:[edits[0]]},other)).rejects.toThrow("change-material-unavailable");
      version="2";
      const apply={proposalId:draft.proposalId,confirmation:draft.confirmation};
      await expect(call("apply",apply)).rejects.toThrow("change-material-unavailable");
      expect((await f.source.readProject(oid(3),signal())).revision).toEqual(revision);
      version="1";
      writeFileSync(join(f.workspaceRoot,".apicc/materials/sample.bin"),"OTHER_PRIVATE_BYTES");
      await expect(call("apply",apply)).rejects.toThrow("change-material-unavailable");
      const updated=await call("materials",{location});
      edits[1]!.selectionRef=(updated.items as typeof items).find(i=>i.kind==="attachment")!.selectionRef;
      const fresh=await call("preview",{revision,edits});
      expect((await call("apply",{proposalId:fresh.proposalId,confirmation:fresh.confirmation})).status).toBe("applied");
      const actual=(await f.source.readProject(oid(3),signal())).snapshot.project.collections[0]!.apis.find(a=>a.contract.id===oid(5))!;
      expect(actual.contract.request).toMatchObject({auth:{kind:"bearer",token:{id:"orders",policy:"test-auto"}},body:{kind:"binary",file:{path:".apicc/materials/sample.bin"}}});
      expect(store.resolve).not.toHaveBeenCalled();
      expect(store.version).not.toHaveBeenCalled();
      expect(store.status).not.toHaveBeenCalled();
      expect(f.requests).toEqual([]);
    } finally {await f.close();await other.close();}
  });
  it("checks online project permissions, location, binding revision and agent before applying without fetching secret contents",async()=>{
    const f=await executionFixture("online",{configureProject(p){
      const req=p.collections[0]!.apis[0]!.contract.request;
      if(req.protocol==="http") req.body={kind:"none"};
    }});
    const upstream=f.deps.mcpFetch!;
    const reads:string[]=[];
    const access={accountEnabled:true,member:true,workspaceRole:"EDITOR",projectOverride:null,overrideState:"inherited",effectiveRole:"EDITOR",
      capabilities:["material.read"],accessRevision:3,membershipEpoch:1,responsibilityEpoch:1,reasonCode:"allowed"};
    let bindingVersion="1";
    const attachment={refId:"upload",hash:"b".repeat(64),version:"3"};
    f.deps.mcpFetch=async(url,init)=>{
      const path=String(url).split("/projects/3/")[1];
      if(path) reads.push(path);
      if(path==="access")return Response.json(access);
      if(path==="credentials")return Response.json([{refId:"orders",version:"4",status:"available"}]);
      if(path==="attachments")return Response.json([{...attachment,kind:"file",fileName:"PRIVATE_NAME",size:200}]);
      if(path==="attachment-bindings")return Response.json({version:bindingVersion,attachmentPaths:{"orders.dat":attachment}});
      return upstream(url,init);
    };
    const source=await f.reopen();
    try{
      const dispatch=vi.fn();
      const call=(name:string,input:unknown,remote=true)=>perform(changeOperations.find(op=>op.name==="changes-"+name)!,
        {source,signal:signal(),privateRoot:f.privateRoot,remote,allowWrite:true,registry:createDefaultRegistry(),onDispatch:dispatch},
        {projectId:"3"},input);
      const location={kind:"agent",agentId:"5"};
      await expect(call("materials",{location:{kind:"local"}})).rejects.toThrow("change-material-location");
      await expect(call("materials",{location:{...location,agentId:"6"}})).rejects.toThrow("change-material-location");
      const info=await call("materials",{location});
      expect(JSON.stringify(info)).not.toMatch(/PRIVATE_NAME|orders\.dat/);
      expect(info.items).toHaveLength(2);
      const local=await call("materials",{location:{kind:"local"}},false);
      expect(local.items).not.toEqual(info.items);
      const edits=(info.items as Array<{selectionRef:string}>).map(({selectionRef})=>({kind:"material",action:"bind",apiId:oid(5),location,selectionRef}));
      const draft=await call("preview",{revision:info.revision,edits});
      expect(draft.changes).toHaveLength(2);
      bindingVersion="2";
      await expect(call("apply",{proposalId:draft.proposalId,confirmation:draft.confirmation})).rejects.toThrow("change-material-unavailable");
      access.capabilities=[];
      await expect(call("materials",{location})).rejects.toThrow("team-forbidden");
      expect(reads.some(path=>path.includes("local-materials"))).toBe(false);
      expect(f.materialSignals).toEqual([]);
      expect(dispatch).not.toHaveBeenCalled();
      expect(f.counts.business).toBe(0);
    } finally {await source.close();await f.close();}
  });
});
