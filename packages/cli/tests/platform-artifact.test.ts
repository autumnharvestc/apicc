import {it,expect} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {cliTransport,createPlatform} from "../src/platform/index.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {oid} from "./mcp-online.fixture.js";

it("packs an independently typed platform client for a clean Node application without internal dependencies",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"apicc-platform-consumer-"));
  const opts={cwd,windowsHide:true,encoding:"utf8" as const,timeout:60000};
  try{
    const archive=execFileSync(process.execPath,[fileURLToPath(new URL("../scripts/pack-platform.mjs",import.meta.url)),cwd],opts).trim();
    const expected=JSON.parse(readFileSync(new URL("../platform-sdk/package.json",import.meta.url),"utf8"));
    expect(expected.name).toBe("@apitern/platform-sdk");
    const file="apitern-platform-sdk-"+expected.version+".tgz";
    expect(archive).toBe(join(cwd,file));
    writeFileSync(join(cwd,"package.json"),'{"type":"module","private":true}');
    const args=["install","--offline","--ignore-scripts","--no-audit","--no-fund","./"+file];
    if(process.platform==="win32")execFileSync("cmd.exe",["/d","/c","npm",...args],opts);
    else execFileSync("npm",args,opts);
    const root=join(cwd,"node_modules/@apitern/platform-sdk");
    expect(JSON.parse(readFileSync(join(root,"package.json"),"utf8"))).toMatchObject({name:expected.name,version:expected.version});
    const guide=readFileSync(join(root,"README.md"),"utf8").split("```ts")[1]!.split("```")[0]!;
    writeFileSync(join(cwd,"guide.ts"),guide+'\nimport {regression} from "@apitern/platform-sdk/negative-suite"; void regression;');
    const modules=fileURLToPath(new URL("../node_modules",import.meta.url));
    execFileSync(process.execPath,[join(modules,"typescript/bin/tsc"),"--strict","--module","nodenext","--target","es2023",
      "--typeRoots",join(modules,"@types"),"--types","node","guide.ts"],opts);
    const fixture=await localCaseExecutionFixture({configureProject(project){
      const module=project.collections[0]!;
      const asset=module.apis[0]!;
      asset.contract.metadata.name="健康检查";
      asset.contract.request.path="/health";
      asset.cases[0]!.name="健康检查";
      const other=structuredClone(module);
      other.id=oid(31);other.name="same route";
      other.apis[0]!.contract.id=oid(32);other.apis[0]!.cases[0]!.id=oid(33);
      other.apis[0]!.contract.responses[0]!.id=oid(34);
      other.apis[0]!.cases[0]!.name="正常响应";
      project.collections.push(other);
    }});
    try{
      const cli=fileURLToPath(new URL("../dist/bin.js",import.meta.url));
      const client=createPlatform(cliTransport({cli,workspace:fixture.workspaceRoot}));
      const owner=(await client.projects()).items[0]!;
      const cases=(await client.project(owner.projectRef).list({kind:"case"})).items;
      expect(cases).toHaveLength(2);
      const selected=cases.find(row=>row.collectionId===oid(31))!;
      expect(selected).toMatchObject({apiName:"健康检查",name:"正常响应",path:"/health"});
      const preview=execFileSync(process.execPath,["guide.js"],{...opts,env:{...process.env,HOME:cwd,USERPROFILE:cwd,
        APITERN_CLI_JS:cli,APITERN_WORKSPACE:fixture.workspaceRoot,PROJECT_REF:owner.projectRef,CASE_REF:selected.targetRef,
        APPROVED:"0",NODE_PATH:""}});
      expect(preview).toContain("正常响应");
      expect(fixture.requests).toHaveLength(0);
    }finally{await fixture.close();}
    expect(readFileSync(join(root,"negative-suite.js"),"utf8")).not.toMatch(/@apitern\/(?:cli|execution|core)|\.\.\//);
    expect(execFileSync(process.execPath,["--input-type=module","-e",
      'import {regression} from "@apitern/platform-sdk/negative-suite";console.log(typeof regression);'],opts).trim()).toBe("function");
    writeFileSync(join(cwd,"probe.mjs"), `
      import {resolve} from "node:path";
      console.log(JSON.stringify({schemaVersion:1,exitCode:0,data:{workspace:resolve(process.argv[process.argv.indexOf("--workspace")+1])}}));
    `);
    expect(execFileSync(process.execPath,["--input-type=module","-e",`
      import {cliTransport} from "@apitern/platform-sdk";
      import {resolve} from "node:path";
      const transport=cliTransport({cli:resolve("probe.mjs"),workspace:"assets"});
      process.chdir("node_modules");
      console.log((await transport({name:"list-assets",arguments:{}})).data.workspace);
    `],opts).trim()).toBe(join(cwd,"assets"));
    expect(readFileSync(join(root,"index.d.ts"),"utf8")).not.toMatch(/@apitern\/|\.\.\//);
    expect(execFileSync(process.execPath,["--input-type=module","-e",
      'import {schemaVersion,createPlatform} from "@apitern/platform-sdk";console.log(schemaVersion,typeof createPlatform);'],opts).trim()).toBe("1 function");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);
