import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {fileStorage} from "@apitern/core";
import { describe, expect, it } from "vitest";
import {createDefaultRegistry} from "@apitern/core";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {oid} from "./mcp-online.fixture.js";
import type {RunCliDeps} from "../src/main.js";

it("H01 scopes file diagnostics to their actual owner and preserves workspace-level errors",async()=>{
  const f=await localCaseExecutionFixture();
  const root=f.workspaceRoot,src=["--workspace",root];
  try{
    const loaded=await fileStorage.load(root);
    const group=loaded.workspace.groups[0]!;
    const other={...structuredClone(group.projects[0]!),id:oid(810),name:"other"};
    group.projects.push(other);
    await fileStorage.save(root,loaded.workspace,{expectedRevision:loaded.revision,deletions:[]});
    const listing=await command([...src,"projects","list"]);
    const ref=listing.data.items.find((i:{projectId:string})=>i.projectId===oid(3)).projectRef;
    const b=join(root,"groups",group.id,"projects",other.id,"project.yaml");
    const valid=await readFile(b,"utf8");
    await writeFile(b,"broken: [PRIVATE_INVALID_MARK");
    const onlyA=await command([...src,"--project",ref,"validate"]);
    expect(onlyA.code).toBe(0);
    expect(onlyA.data.items).toMatchObject([{projectId:oid(3),problems:[]}]);
    expect(JSON.stringify(onlyA.data)).not.toContain(other.id);
    const whole=await command([...src,"validate"]);
    expect(whole.code).toBe(1);
    expect(whole.data.items.find((r:{projectId:string})=>r.projectId===other.id).problems.length).toBeGreaterThan(0);
    expect(JSON.stringify(whole.result)).not.toContain("PRIVATE_INVALID_MARK");
    const onlyB=await command([...src,"--project",other.id,"validate"]);
    expect(onlyB.code).toBe(1);
    expect(onlyB.data.items[0].projectId).toBe(other.id);
    expect((await command([...src,"--project",oid(880),"validate"])).code).toBe(2);
    await writeFile(b,valid);
    expect((await command([...src,"validate"])).code).toBe(0);
    const baseline=await fileStorage.load(root);
    const project=baseline.workspace.groups[0]!.projects.find(p=>p.id===other.id)!;
    const module=project.collections[0]!,api=module.apis[0]!;
    project.suites=[{id:oid(830),formatVersion:1,name:"bad-suite",tags:[],reporters:[],failFast:false,
      selection:{kind:"explicit",entries:[{id:oid(831),kind:"case",collectionId:module.id,folderIds:[],apiId:api.contract.id,caseId:oid(832)}]}}];
    await fileStorage.save(root,baseline.workspace,{expectedRevision:baseline.revision,deletions:[]});
    expect((await command([...src,"--project",ref,"validate"])).code).toBe(0);
    const brokenSuite=await command([...src,"--project",other.id,"validate"]);
    expect(brokenSuite.code).toBe(1);
    expect(brokenSuite.data.items[0].problems[0]).toContain("第 1 项");
    expect(brokenSuite.data.workspaceProblems).toEqual([]);
    await writeFile(join(root,"apitern.workspace.yaml"),"broken: [PRIVATE_INVALID_MARK");
    const damaged=await command([...src,"--project",ref,"validate"]);
    expect(damaged.code).toBe(1);
    expect(damaged.data.workspaceProblems.length).toBeGreaterThan(0);
    expect(JSON.stringify(damaged.result)).not.toContain("PRIVATE_INVALID_MARK");
    expect(f.requests).toEqual([]);
  }finally{await f.close();}
},45_000);

export async function command(args:string[],deps:RunCliDeps={}) {
  const previous=process.exitCode;
  const lines:string[]=[];
  try {
    const code=await runCli(["--output","json",...args],createDefaultRegistry(),line=>lines.push(line),{...deps,loadPlugins:false});
    expect(lines).toHaveLength(1);
    const result=JSON.parse(lines[0]!);
    return {code,result,data:result.data};
  } finally {process.exitCode=previous;}
}

describe("explicit project automation",()=>{
  it("rejects conflicting sync allowlists before CLI or stdio can access the selected source", async () => {
    const mcpEnv = { APITERN_SYNC_ORIGINS: "https://DO_NOT_PRINT.test:443", APICC_SYNC_ORIGINS: "https://LEGACY_PRIVATE.test:443" };
    const result = await command(["--online-profile", "missing", "projects", "list"], { mcpEnv });
    expect(result.code).toBe(2);
    expect(result.result.error).toMatchObject({ code: "environment_conflict", message: expect.stringMatching(/SYNC_ORIGINS/) });
    expect(JSON.stringify(result.result)).not.toMatch(/DO_NOT_PRINT|LEGACY_PRIVATE/);
    const launch = runCli(["mcp", "--online-profile", "missing"], createDefaultRegistry(), () => {}, { mcpEnv, loadPlugins: false });
    await expect(launch).rejects.toThrow(/SYNC_ORIGINS/);
    await expect(launch).rejects.not.toThrow(/DO_NOT_PRINT|LEGACY_PRIVATE/);
  });
  it("offers readable default discovery and copyable references without printing a JSON object",async()=>{
    const f=await localCaseExecutionFixture();
    try{
      const lines:string[]=[];
      const code=await runCli(["--workspace",f.workspaceRoot,"projects","list"],createDefaultRegistry(),
        line=>lines.push(line),{loadPlugins:false,mcpHomeDir:f.privateRoot});
      const human=lines.join("\n");
      expect(code).toBe(0);
      expect(human).toContain("local-case-project");
      expect(human).toMatch(/项目引用\s+project:[A-Za-z0-9_-]{43}/);
      expect(human.trimStart().startsWith("{")).toBe(false);
    }finally{await f.close();}
  });
  it("rejects duplicate, unrelated and ambiguous scope, including identical UUIDs in independent checkouts",async()=>{
    const f=await localCaseExecutionFixture(),g=await localCaseExecutionFixture();
    const a=["--workspace",f.workspaceRoot],b=["--workspace",g.workspaceRoot];
    try {
      const projects=await command([...a,"projects","list"]);
      expect(projects.code).toBe(0);
      const {projectRef}=projects.data.items[0];
      expect(projectRef).toMatch(/^project:/);
      const scope=[...a,"--project",projectRef];
      const empty=await command([...scope,"cases","list","--name","no-match-fixture"]);
      expect(empty.data).toMatchObject({items:[],projectRef,revision:expect.any(String),next:expect.stringContaining("筛选")});
      const {data}=await command([...scope,"cases","list","--method","GET","--path","saved"]);
      expect(data.items).toMatchObject([{kind:"case",id:oid(6),targetRef:expect.stringMatching(/^target:/)}]);
      const other=(await command([...b,"projects","list"])).data.items[0];
      expect(other.projectRef).not.toBe(projectRef);
      for(const argv of [a,[...b,"--project",projectRef],[...scope,...a],[...scope,"--online-profile","x"],[...scope,"--project",projectRef]]) {
        const denied=await command([...argv,"cases","list"]);
        expect(denied.code).toBe(2); expect(denied.data?.items).toBeUndefined();
      }
      const modules=await command([...scope,"collections","list"]);
      expect(modules.data.items[0]).toMatchObject({kind:"collections",id:oid(4),apiCount:1});
      const moduleView=await command([...scope,"collections","get",modules.data.items[0].assetRef]);
      expect(moduleView.data.data.apis[0]).toMatchObject({id:oid(5)});
      expect((await command([...scope,"cases","get",data.items[0].assetRef])).data.data.references)
        .toContainEqual(expect.objectContaining({kind:"api",id:oid(5)}));
      const rights=await command([...scope,"operations","call","capabilities"]);
      expect(rights.data).toMatchObject({projectRef,source:"local",locations:[{kind:"local"}],permissions:{read:true,write:false,stress:false}});
      const detail=await command([...scope,"assets","get",data.items[0].assetRef]);
      expect(detail.code).toBe(0);
      expect((await command([...b,"--project",other.projectRef,"assets","get",data.items[0].assetRef])).code).toBe(2);
      expect(f.requests.concat(g.requests)).toEqual([]);
    } finally {await f.close();await g.close();}
  });
  it("returns cursors usable by a fresh client only with the original query and owner",async()=>{
    const f=await localCaseExecutionFixture();
    const src=["--workspace",f.workspaceRoot];
    try {
      const {projectRef}=(await command([...src,"projects","list"])).data.items[0];
      const args=[...src,"--project",projectRef,"assets","list","--limit","1"];
      const {data}=await command(args);
      expect(data.items).toHaveLength(1);
      expect(data.nextCursor).toBeTruthy();
      const second=await command([...args,"--cursor",data.nextCursor]);
      expect(second.code).toBe(0);
      expect(second.data.items[0].assetId).not.toBe(data.items[0].assetId);
      expect((await command([...args,"--method","GET","--cursor",data.nextCursor])).code).toBe(2);
    } finally {await f.close();}
  });
});
