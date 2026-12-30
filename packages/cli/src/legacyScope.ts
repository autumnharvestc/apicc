import {createHash} from "node:crypto";
import {closeSync,existsSync,fstatSync,lstatSync,openSync,readFileSync,realpathSync} from "node:fs";
import {dirname,isAbsolute,join,relative,resolve,sep} from "node:path";
import {SavedStressPlanSchema,StressPlanSchema,type Workspace} from "@apitern/core";
import {projectReference} from "./automation/scope.js";
import {CliInputError} from "./machineOutput.js";
import {localSourceIdentity} from "./mcp/localSource.js";

export const migration = "请先用 --workspace <目录> 或 --online-profile <配置> 执行 projects list，再用 --project <项目引用> 查找目标。旧命令只接受本地完整 UUID 路径。";
export const legacyError = (reason:string) => new CliInputError("legacy_scope",reason+" "+migration);
const pathCommands = new Set(["run","run-workflow","run-stress","run-stress-plan","test","debug"]);

// Global selectors precede the command. The old test command also owns a distinct --project <path>.
export function legacyExecution(args:string[]){
  const scope=new Map<string,string>();
  let i=0,invalid=false;
  for(;i<args.length;i++){
    const word=args[i]!;
    if(word==="--no-plugins")continue;
    const flag=word.split("=")[0]!;
    if(!["--workspace","--project","--online-profile"].includes(flag))break;
    const value=word.includes("=")?word.slice(flag.length+1):args[++i];
    if(!value?.trim()||value.startsWith("-")||scope.has(flag))invalid=true;
    scope.set(flag,value??"");
  }
  const name=args[i];
  if(!name||!pathCommands.has(name))return;
  const tail=args.slice(i);
  // Validate before Commander can collapse duplicate options or turn an empty path into cwd.
  // Both UUID paths and scoped debug references go through this check before forwarding.
  const selectors=new Set(["--workspace","--online-profile","--project","--root","--request","--plan","--env","--case","--scope","--settings","--dataset","--inputs"]);
  const seen=new Set<string>();
  let positional:string|undefined;
  for(let index=1;index<tail.length;index++){
    const word=tail[index]!;
    const key=word.split("=")[0]!;
    if(!selectors.has(key)){
      if(!word.startsWith("-"))positional??=word;
      continue;
    }
    const value=word.includes("=")?word.slice(key.length+1):tail[index+1];
    if(!value?.trim()||value.startsWith("--")||seen.has(key))
      throw legacyError("请为 "+key+" 指定唯一且非空的值。");
    seen.add(key);
    if(!word.includes("="))index++;
  }
  if(name==="debug"&&scope.size&&!/^groups[/\\]/.test(positional??""))return;
  if(scope.has("--online-profile"))throw legacyError("在线项目不能执行本地文件或旧路径。请使用 cases run 或 stress-plans-list。");
  const root=scope.get("--workspace");
  if(invalid||scope.size&&!root)throw legacyError("请明确指定唯一工作区。");
  if(seen.has("--workspace")||seen.has("--online-profile")||seen.has("--project")&&name!=="test"||seen.has("--root")&&root)
    throw legacyError("来源、项目或执行文件参数重复或冲突。");
  return {root:root&&resolve(root),project:scope.get("--project"),args:args.slice(0,i).includes("--no-plugins")?["--no-plugins",...tail]:tail};
}

export function legacyEnvironment<T extends {name:string}>(environments:readonly T[],name:string){
  const matches=environments.filter(item=>item.name===name);
  if(matches.length>1)throw legacyError("项目内有同名环境，请用 environments list 选择唯一环境后重新准备。");
  return matches[0];
}

type Owner={workspaceId:string;groupId:string;projectId:string};
export function checkLegacyOwner(root:string, workspace:Workspace, groupId:string, projectId:string, selector?:string):Owner{
  const owner={workspaceId:workspace.id,groupId,projectId};
  if(selector!==undefined){
    const ref=projectReference({identity:localSourceIdentity(realpathSync(root))},owner);
    if(selector!==ref&&(selector!==projectId||workspace.groups.flatMap(g=>g.projects).filter(p=>p.id===selector).length!==1))
      throw legacyError("显式项目与完整路径不一致，或项目号不唯一。");
  }
  return owner;
}

// Execution inputs must be ordinary files of this checkout. Export destinations and data-only inputs are separate.
function inputFile(root:string, name:string, kind:"request"|"plan"){
  const base=realpathSync(root);
  const file=kind==="plan"?resolve(name):resolve(base,name);
  const rel=relative(base,file);
  const problem=()=>legacyError(kind==="plan"?"--plan 必须使用当前项目计划目录内的普通文件。":"--request 文件必须使用工作区根内的相对路径，且必须位于工作区根目录内。");
  if(!rel||rel===".."||rel.startsWith(".."+sep)||isAbsolute(rel)||kind==="request"&&isAbsolute(name))throw problem();
  try{
    if(relative(file,realpathSync(file)))throw problem();
    for(let dir=dirname(file);relative(base,dir);dir=dirname(dir)){
      if(existsSync(join(dir,"apicc.workspace.yaml")))throw problem();
    }
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1||kind==="plan"&&stat.size>1024*1024)throw problem();
    return {parts:rel.split(sep),read(){
      const fd=openSync(file,"r");
      try{
        const opened=fstatSync(fd);
        if(stat.dev!==opened.dev||stat.ino!==opened.ino||opened.size!==stat.size||opened.nlink!==1)throw problem();
        return readFileSync(fd,"utf8");
      }finally{closeSync(fd);}
    }};
  }catch{throw problem();}
}

export function readLegacyRequest(root:string,name:string,owner:Owner){
  const {parts,read}=inputFile(root,name,"request");
  if(parts[0]?.toLowerCase()==="groups"&&(parts[1]!==owner.groupId||parts[2]!=="projects"||parts[3]!==owner.projectId)
    ||parts[0]?.toLowerCase()===".apicc"&&parts[1]?.toLowerCase()==="stress-plans")
    throw legacyError("请使用当前工作区内独立的请求文件，不能使用其他项目或压测库的文件。");
  return read();
}

export function readLegacyStressPlan(root:string,name:string,owner:Owner){
  const {parts,read}=inputFile(root,name,"plan");
  const [folder,library,bucket,project]=parts;
  const filename=parts.at(-1)!;
  const scope=[owner.workspaceId,owner.groupId,owner.projectId];
  const hash=(ids:string[])=>createHash("sha256").update(JSON.stringify(ids)).digest("hex");
  const portable=hash(scope);
  const desktop=existsSync(join(root,".apicc","stress-plans",portable))?portable:hash([realpathSync(root),...scope]);
  const fromDesktop=parts.length===4&&bucket===desktop;
  if(folder!==".apicc"||library!=="stress-plans"||!filename.endsWith(".json")||
    !(fromDesktop||parts.length===5&&bucket===owner.groupId&&project===owner.projectId))
    throw legacyError("计划归属不符。请核对目标后将计划保存到 .apicc/stress-plans/<groupId>/<projectId>/<名称>.json，或使用 stress-plans-list。");
  try{
    const raw:unknown=JSON.parse(read());
    const saved=SavedStressPlanSchema.safeParse(raw);
    if(fromDesktop&&(!saved.success||saved.data.id+".json"!==filename||!/^[0-9a-f-]{36}\.json$/i.test(filename)))throw Error();
    return saved.success?saved.data.plan:StressPlanSchema.parse(raw);
  }catch{throw legacyError("计划无效，请从当前项目重新保存计划。");}
}
