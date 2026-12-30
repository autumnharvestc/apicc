import {createHash,randomUUID} from "node:crypto";
import {existsSync,linkSync,mkdirSync,symlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {it,expect} from "vitest";
import {createDefaultRegistry,fileStorage} from "@apitern/core";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";

it("I01-10 keeps full local paths, refuses unowned, outside, ambiguous and online execution inputs before dispatch",async()=>{
  const f=await localCaseExecutionFixture();
  const before=process.cwd(),root=f.workspaceRoot, out=join(root,".apicc","i01-results");
  try{
    f.release();
    const initial=await fileStorage.load(root), ws=initial.workspace,g=ws.groups[0]!,a=g.projects[0]!,b=structuredClone(a);
    b.id=randomUUID();g.projects.push(b);
    a.environments=[1,2].map(()=>({id:randomUUID(),name:"dev",variables:{},baseUrls:{}}));
    await fileStorage.save(root,ws,{expectedRevision:initial.revision,deletions:[]});
    const loaded=await fileStorage.load(root);expect(loaded.problems).toEqual([]);
    const version=loaded.revision;
    const col=a.collections[0]!, api=col.apis[0]!, request=api.contract.request;
    const plan={formatVersion:1,target:{kind:"case",collectionId:col.id,apiId:api.contract.id,caseId:api.cases[0]!.id},
      maxVus:1,load:{kind:"constant-vus",vus:1},termination:{maxIterations:1}};
    const dir=join(root,".apicc","stress-plans");
    const put=(folder:string,name:string,value:unknown)=>{mkdirSync(folder,{recursive:true});const p=join(folder,name);writeFileSync(p,JSON.stringify(value));return p;};
    const owned=put(join(dir,g.id,a.id),"plan.json",plan), foreign=put(join(dir,g.id,b.id),"plan.json",plan);
    const savedId=randomUUID(), desktop=put(join(dir,createHash("sha256").update(JSON.stringify([ws.id,g.id,a.id])).digest("hex")),
      savedId+".json",{formatVersion:1,id:savedId,name:"saved",updatedAt:1,plan});
    const outside=put(f.privateRoot,"plan.json",plan),raw=put(join(root,".apicc"),"unowned.json",plan);
    const project="groups/"+g.id+"/projects/"+a.id;
    const apiPath=project+"/collections/"+col.id+"/apis/"+api.contract.id;
    const cli=async(...args:string[])=>{
      const lines:string[]=[];
      const code=await runCli(["--output","json",...args],createDefaultRegistry(),s=>lines.push(s),{loadPlugins:false,mcpHomeDir:f.privateRoot,debugHistoryAppDataDirectory:f.privateRoot});
      process.exitCode=0;expect(lines).toHaveLength(1);
      return {code,...JSON.parse(lines[0]!)};
    };
    process.chdir(root);
    expect((await fileStorage.load(root)).problems).toEqual([]);
    const local=["--workspace",root], projects=(await cli(...local,"projects","list")).data.items;
    const ax=projects.find((p:{projectId:string})=>p.projectId===a.id).projectRef;
    const bx=projects.find((p:{projectId:string})=>p.projectId===b.id).projectRef;
    const run=(path:string)=>["run-stress-plan",project,"--plan",path,"--runs-dir",out,"--allow-target",(request as {baseUrl:string}).baseUrl];
    const link=join(dir,g.id,a.id,"alias.json");linkSync(foreign,link);
    put(join(dir,g.id,b.id),"draft.json",request);
    const alias=join(root,".apicc","linked-outside");symlinkSync(f.privateRoot,alias,"junction");
    for(const args of [
      ["debug",apiPath,"--root=","--request","draft.json"],
      ["run-workflow",project+"/workflows/example","--env="],
      ["run-workflow",project+"/workflows/example","--inputs","{}","--inputs={}"],
      ["test","run","--dataset","1","--dataset","2"],
      [...local,"--project",ax,"debug","asset:1","--settings","{}","--settings={}"],
      [...local,"--project",ax,"debug","asset:1","--request","one.json","--request=two.json"],
      [...local,"--project",ax,"debug","asset:1","--request","one.json","--env= "],
      [...local,"--project",ax,"debug","asset:1","--request","one.json","--env=a","--env","b"],
      run(raw),run(outside),run(foreign),run(link),run(join(alias,"plan.json")),
      ["run-stress-plan",a.name,"--plan",owned],["run-stress-plan",project,"--plan",foreign,"--plan",owned],
      [...local,"--project",bx,...run(owned)],["test","list","--project",project,"--project",project],
      ["--online-profile","unknown","--project",ax,...run(owned)],
      ["--online-profile","unknown","run",project+"/collections/"+col.id,"--env","dev"],
      ["debug",apiPath,"--request",".apicc/stress-plans/"+g.id+"/"+b.id+"/draft.json"],
      ["debug",apiPath,"--request",".apicc/linked-outside/plan.json"],["run","orders","--env","dev"],
      ["run",project+"/collections/"+col.id,"--env","dev","--runs-dir",out]]){
      const result=await cli(...args);
      expect(result.code,args.join(" ")).toBe(2);
      expect(result.error.message).toContain("projects list");
      expect(result.safeToRetry).toBe(true);
    }
    expect(f.requests).toEqual([]);expect(existsSync(out)).toBe(false);
    process.chdir(before);
    expect((await cli(...local,"--project",ax,...run(owned))).code).toBe(0);
    process.chdir(root);
    expect((await cli(...run(desktop))).code).toBe(0);
    expect(f.requests.map(x=>x.url)).toEqual(["/saved-case","/saved-case"]);
    expect((await fileStorage.load(root)).revision).toBe(version);
  }finally{process.exitCode=0;process.chdir(before);await f.close();}
},30000);
