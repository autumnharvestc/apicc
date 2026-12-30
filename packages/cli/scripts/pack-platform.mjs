import {mkdtemp,mkdir,copyFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const output=resolve(process.argv[2]??"artifacts");
const root=fileURLToPath(new URL("../",import.meta.url));
const work=await mkdtemp(join(tmpdir(),"apicc-sdk-build-"));
try {
  await mkdir(output,{recursive:true});
  const build=spawnSync(process.execPath,[join(root,"node_modules/typescript/bin/tsc"),"--declaration","--target","es2023","--module","nodenext","--strict","--skipLibCheck","--types","node","--outDir",work,join(root,"src/platform/index.ts"),join(root,"src/platform/negative-suite.ts")],{cwd:root,stdio:"inherit",windowsHide:true});
  if(build.status!==0) throw new Error("SDK compilation failed");
  for(const name of ["package.json","README.md"]) await copyFile(join(root,"platform-sdk",name),join(work,name));
  await copyFile(join(root,"../../LICENSE"),join(work,"LICENSE"));
  await copyFile(join(root,"../../NOTICE"),join(work,"NOTICE"));
  const pack=spawnSync(process.platform==="win32"?"cmd.exe":"npm",process.platform==="win32"?["/d","/c","npm pack --offline --ignore-scripts --silent"]:["pack","--offline","--ignore-scripts","--silent"],{cwd:work,encoding:"utf8",windowsHide:true});
  if(pack.status!==0) throw new Error("npm pack failed");
  const name=pack.stdout.trim();
  const manifest=JSON.parse(await readFile(join(work,"package.json"),"utf8"));
  const expected=manifest.name.replace(/^@/,"").replace("/","-")+"-"+manifest.version+".tgz";
  if(manifest.name!=="@apitern/platform-sdk" || name!==expected || /[\\/]/.test(name)) throw new Error("Unexpected package name");
  await copyFile(join(work,name),join(output,name));
  console.log(join(output,name));
} finally { await rm(work,{recursive:true,force:true}); }
