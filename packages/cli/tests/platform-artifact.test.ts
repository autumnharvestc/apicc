import {it,expect} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {join} from "node:path";

it("packs an independently typed platform client for a clean Node application without internal dependencies",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"apicc-platform-consumer-"));
  const opts={cwd,windowsHide:true,encoding:"utf8" as const,timeout:60000};
  try{
    const archive=execFileSync(process.execPath,[fileURLToPath(new URL("../scripts/pack-platform.mjs",import.meta.url)),cwd],opts).trim();
    expect(archive).toMatch(/apicc-platform-sdk-[\d.]+\.tgz$/);
    writeFileSync(join(cwd,"package.json"),'{"type":"module","private":true}');
    const file=archive.slice(cwd.length+1);
    expect(file).toMatch(/^apicc-platform-sdk-[\d.]+\.tgz$/);
    const args=["install","--offline","--ignore-scripts","--no-audit","--no-fund","./"+file];
    if(process.platform==="win32")execFileSync("cmd.exe",["/d","/c","npm",...args],opts);
    else execFileSync("npm",args,opts);
    const root=join(cwd,"node_modules/@apicc/platform-sdk");
    expect(readFileSync(join(root,"negative-suite.js"),"utf8")).not.toMatch(/@apicc\/(?:cli|execution|core)|\.\.\//);
    expect(execFileSync(process.execPath,["--input-type=module","-e",
      'import {regression} from "@apicc/platform-sdk/negative-suite";console.log(typeof regression);'],opts).trim()).toBe("function");
    writeFileSync(join(cwd,"probe.mjs"), `
      import {resolve} from "node:path";
      console.log(JSON.stringify({schemaVersion:1,exitCode:0,data:{workspace:resolve(process.argv[process.argv.indexOf("--workspace")+1])}}));
    `);
    expect(execFileSync(process.execPath,["--input-type=module","-e",`
      import {cliTransport} from "@apicc/platform-sdk";
      import {resolve} from "node:path";
      const transport=cliTransport({cli:resolve("probe.mjs"),workspace:"assets"});
      process.chdir("node_modules");
      console.log((await transport({name:"list-assets",arguments:{}})).data.workspace);
    `],opts).trim()).toBe(join(cwd,"assets"));
    expect(readFileSync(join(root,"index.d.ts"),"utf8")).not.toMatch(/@apicc\/|\.\.\//);
    expect(execFileSync(process.execPath,["--input-type=module","-e",
      'import {schemaVersion,createPlatform} from "@apicc/platform-sdk";console.log(schemaVersion,typeof createPlatform);'],opts).trim()).toBe("1 function");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);
