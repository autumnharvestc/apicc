import {expect,it} from "vitest";
import {join} from "node:path";
import {mkdirSync,writeFileSync,readFileSync,existsSync} from "node:fs";
import {createDefaultRegistry} from "@apitern/core";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";

it("scoped draft debug separates private history by checkout, no-history, receipts and immutable saved request",async()=>{
 const f=await localCaseExecutionFixture();
 f.release();
 const previous=process.exitCode;
 try {
   const cli=async(...args:string[])=>{
     const lines:string[]=[];
     const code=await runCli(["--output","json","--workspace",f.workspaceRoot,...args],createDefaultRegistry(),s=>lines.push(s),
       {debugHistoryAppDataDirectory:f.privateRoot,mcpHomeDir:f.privateRoot,loadPlugins:false});
     return {code,...JSON.parse(lines[0]!)};
   };
   const ref=(await cli("projects","list")).data.items[0].projectRef;
   const command=(...args:string[])=>cli("--project",ref,...args);
   const {assetRef}= (await command("apis","list")).data.items[0];
   const snapshot=async()=> (await f.source.readProject(f.input.projectId,new AbortController().signal)).snapshot;
   const saved=await snapshot();
   const base=saved.project.collections[0]!.apis[0]!.contract.request;
   mkdirSync(join(f.workspaceRoot,".apicc"),{recursive:true});
   writeFileSync(join(f.workspaceRoot,".apicc","request.json"),JSON.stringify({...base,path:"/draft-only"}));
   const history=async(name="list",historyId?:string)=>{
     const input=join(f.privateRoot,"history.json");
     writeFileSync(input,JSON.stringify({assetRef,historyId}));
     return command("history",name,"--input-file",input,...name==="delete"?["--confirm"]:[]);
   };
   expect((await command("debug",assetRef,"--request","../request.json")).code).toBe(2);
   expect(f.requests).toHaveLength(0);
   const execute=(...args:string[])=>command("debug",assetRef,"--request",".apicc/request.json",...args);
   const pluginsHomeDir=join(f.privateRoot,"plugin-home");
   const source=join(pluginsHomeDir,"test-plugin");
   const marker=join(pluginsHomeDir,"loaded");
   mkdirSync(source,{recursive:true});
   mkdirSync(join(pluginsHomeDir,".apicc"));
   const manifest=JSON.parse(readFileSync(new URL("./fixtures/sample-plugin/apicc-plugin.json",import.meta.url),"utf8"));
   writeFileSync(join(source,"package.json"),JSON.stringify({name:manifest.name,version:manifest.version,type:"module"}));
   writeFileSync(join(source,"apicc-plugin.json"),JSON.stringify(manifest));
   writeFileSync(join(source,"index.js"),'import {writeFileSync} from "node:fs";writeFileSync('+JSON.stringify(marker)+',"1");export default {manifest:'+JSON.stringify(manifest)+',setup(){}}');
   writeFileSync(join(pluginsHomeDir,".apicc","plugins.json"),JSON.stringify({plugins:[{source}]}));
   const scoped=["--output","json","--workspace",f.workspaceRoot,"--project",ref,"debug",assetRef,"--request",".apicc/request.json","--no-history"];
   const deps={pluginsHomeDir,debugHistoryAppDataDirectory:f.privateRoot,mcpHomeDir:f.privateRoot};
   expect(await runCli(["--no-plugins",...scoped],createDefaultRegistry(),()=>{},deps)).toBe(0);
   expect(existsSync(marker)).toBe(false);
   expect(await runCli(scoped,createDefaultRegistry(),()=>{},deps)).toBe(0);
   expect(existsSync(marker)).toBe(true);
   const out=await execute("--no-history");
   expect(out.code).toBe(0);
   expect((await history()).data.items).toHaveLength(0);
   const sent=await execute();
   expect(sent.code).toBe(0);
   const [item]=(await history()).data.items;
   expect(item).toMatchObject({runId:sent.data.runId});
   expect((await history("get",item.historyId)).data.runId).toBe(sent.data.runId);
   expect((await history("delete",item.historyId)).code).toBe(0);
   expect((await history()).data.items).toHaveLength(0);
   expect(f.requests.map(r=>r.url)).toEqual(Array(4).fill("/draft-only"));
   expect((await snapshot()).definitionRevision).toBe(saved.definitionRevision);
 }finally{process.exitCode=previous;await f.close();}
},30000);
