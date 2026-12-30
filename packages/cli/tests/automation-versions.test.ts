import {expect,it} from "vitest";
import {createDefaultRegistry} from "@apitern/core";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {oid, onlineFixture} from "./mcp-online.fixture.js";
import {createMcpSource} from "../src/mcp/source.js";
import {rmSync} from "node:fs";
import {perform} from "../src/automation/operations.js";
import {changeOperations} from "../src/automation/changes.js";
import {textDetail} from "../src/automation/toolResult.js";
import {versionOperations} from "../src/automation/versions.js";

it("RA-05 uses the current online group for revision requests while validating the original project",async()=>{
  const f=await onlineFixture();
  const old={...f.assets,groupId:"8"};
  const source=await createMcpSource({...f.deps,onlineProfile:"online-member",mcpFetch:async(input,init)=>{
    if(String(input).includes("/revisions/1")) {
      expect(String(input)).toContain("/revisions/1?expectedGroupId=2");
      return Response.json(old);
    }
    return f.deps.mcpFetch!(input,init);
  }});
  try {
    const ctx={source,allowWrite:true,signal:new AbortController().signal,privateRoot:f.home,remote:false,registry:createDefaultRegistry()};
    const diff=()=>perform(versionOperations.find(o=>o.name==="revisions-diff")!,ctx,{projectId:"3"},{version:"1"});
    await expect(diff()).resolves.toMatchObject({sourceGroupId:"8",currentGroupId:"2",items:[]});
    old.projectId="4";
    await expect(diff()).rejects.toThrow("version-scope");
    old.projectId="3";old.contractProjectId=oid(7);
    await expect(diff()).rejects.toThrow("version-scope");
    expect(f.requests.some(item=>item.url.includes("business.example"))).toBe(false);
  }finally{await source.close();rmSync(f.home,{recursive:true,force:true});}
});

it("uses the original project's pinned revision for a scoped restore, refuses drift and preserves later independent work",async()=>{
  const f=await localCaseExecutionFixture();
  const projectId=oid(3),signal=new AbortController().signal;
  const ctx={source:f.source,registry:createDefaultRegistry(),privateRoot:f.privateRoot,workspace:f.workspaceRoot,
    allowWrite:true,remote:false,signal};
  const call=async(name:string,input:unknown={})=>perform([...versionOperations,...changeOperations].find(o=>o.name===name)!,ctx,{projectId},input) as Promise<any>;
  const project=()=>f.source.readProject(projectId,signal);
  const change=async(edit:unknown)=>{
    const p=await call("changes-preview",{revision:(await project()).revision,edits:[edit]});
    expect((await call("changes-apply",{proposalId:p.proposalId,confirmation:p.confirmation})).status).toBe("applied");
  };
  try{
    const initial=await call("revisions-list");
    const {version}=initial.items[0];
    await call("revisions-pin",{version,name:"before"});
    await change({kind:"api",action:"update",id:oid(5),parent:oid(4),fields:{name:"later"}});
    const after=await project();
    const diff=await call("revisions-diff",{version});
    const api=diff.items.find((item:any)=>item.kind==="api");
    expect(api).toMatchObject({change:"renamed",id:oid(5)});
    expect(api.impacts).toContainEqual(expect.objectContaining({kind:"case",id:oid(6),objectRef:expect.any(String)}));
    const link=api.impacts.find((r:any)=>r.id===oid(6)).objectRef;
    expect(api.affected).toContain(link);
    expect(textDetail(diff)).toContain(link);
    expect(textDetail(diff)).toContain("renamed");
    expect(textDetail(diff)).toContain("metadata.name");
    expect(JSON.stringify(api.affected)).not.toContain('["case"');
    const preview=()=>call("revisions-preview",{version,objectRef:api.objectRef});
    const stale=await preview();
    expect((await project()).revision).toBe(after.revision);
    await change({kind:"collection",action:"update",id:oid(4),fields:{name:"keep"}});
    await expect(call("revisions-restore",stale.approval)).rejects.toThrow(/conflict/);
    const current=await preview();
    await expect(call("revisions-restore",{...current.approval,confirmation:"a".repeat(64)})).rejects.toThrow(/confirmation/);
    const result=await call("revisions-restore",current.approval);
    expect(result.status).toBe("applied");
    const latest=(await project()).snapshot.project.collections[0]!;
    expect(latest.name).toBe("keep");
    expect(latest.apis[0]!.contract.metadata.name).not.toBe("later");
    expect((await call("revisions-list",{source:"restore"})).items[0].source).toBe("restore");
    await call("revisions-unpin",{version,name:"before"});
    expect(f.requests).toEqual([]);
  }finally{await f.close();}
},30000);
