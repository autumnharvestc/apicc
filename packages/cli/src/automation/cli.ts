import {createHash} from "node:crypto";
import {homedir} from "node:os";
import {join,dirname,resolve} from "node:path";
import {writeFile} from "node:fs/promises";
import {readFileSync,statSync} from "node:fs";
import {Command,CommanderError} from "commander";
import {redactAiText,type PluginRegistry} from "@apitern/core";
import {inspectWorkspace} from "./validation.js";
import {runtimeInfo} from "./capabilities.js";
import {CliInputError,type CliMachineOutput} from "../machineOutput.js";
import type {RunCliDeps} from "../main.js";
import {assertCustomDirectory,exportRetainedReport,exportStoredReport} from "../reporting.js";
import {createMcpSource,type McpSource, type McpProjectRead} from "../mcp/source.js";
import {boundedJson} from "../mcp/pagination.js";
import {projectReportPage,type ReportSection} from "../mcp/reportSections.js";
import {assetPage,catalog,catalogKind,type CatalogFilter} from "./catalog.js";
import {agentList,readAsset} from "./assets.js";
import {listProjects,projectReference,scopeFailure,selectedProject} from "./scope.js";
import {cliPager,resumeRuns} from "./pages.js";
import {runFilters} from "./runQuery.js";
import {registerRunCommands} from "./runCommands.js";
import {operations,closeOperations} from "./registry.js";
import {workspaceTransfer,workspaceTransferTools} from "./transfer.js";
import {perform} from "./operations.js";
import {accessFailure} from "./accessFailure.js";
import {readSyncOrigins} from "../environment.js";

interface Routing {workspace?:string;onlineProfile?:string;project?:string}
const routing=new Map<string,keyof Routing>([["--workspace","workspace"],["--online-profile","onlineProfile"],["--project","project"]]);
export function isAutomation(argv:string[]) {
  return argv.some((word,index)=>argv.slice(0,index).every(x=>x==="--no-plugins") &&
    (routing.has(word.split("=")[0]!) || word==="doctor"));
}
function route(argv:string[]) {
  const options:Routing={};
  let i=0;
  for(;i<argv.length;i++){
    if(argv[i]==="--no-plugins") continue;
    const word=argv[i]!, key=routing.get(word.split("=")[0]!);
    if(!key) break;
    const value=word.includes("=")?word.slice(word.indexOf("=")+1):argv[++i];
    if(!value?.trim()||value.startsWith("-")||options[key]!==undefined)
      throw new CliInputError("invalid_scope","来源或项目重复、缺值或格式无效。");
    options[key]=value;
  }
  if(Boolean(options.workspace)===Boolean(options.onlineProfile))
    throw new CliInputError("source_required","请在命令前指定唯一的 --workspace 或 --online-profile。");
  return {options,args:argv.slice(i)};
}

const page=(cmd:Command)=>cmd.option("--limit <count>","每页 1–200 项",Number,50).option("--cursor <ref>","上页返回的续读引用");
const digest=(v:unknown)=>createHash("sha256").update(boundedJson(v,16*1024*1024)).digest("hex");
type CliDeps={pluginsEnabled?:boolean;debug?:(args:string[],binding:NonNullable<RunCliDeps["debugBinding"]>)=>Promise<number>;pluginSnapshot?:()=>Promise<import("@apitern/core").PluginRuntimeSnapshotV1>;registry:PluginRegistry;log:(text:string)=>void;deps:RunCliDeps;machine?:CliMachineOutput};
import {humanOutput} from "./human.js";
export async function runAutomation(argv:string[],{registry,log,deps,machine,pluginsEnabled,pluginSnapshot,debug}:CliDeps):Promise<number> {
  const life=new AbortController(), signal=life.signal;
  const stop=()=>life.abort(new Error("cancelled"));
  let source:McpSource|undefined, code=0;
  const output=(data:unknown)=>{
    boundedJson(data,1024*1024);
    if(machine) machine.set({status:"succeeded",data});
    else log(humanOutput(data));
  };
  try {
    process.once("SIGINT",stop);process.once("SIGTERM",stop);
    const mode=argv.filter(arg=>arg!=="--no-plugins");
    if(mode.length===1 && mode[0]==="doctor"){
      output(await runtimeInfo());
      return 0;
    }
    const {options,args}=route(argv);
    const syncOrigins=readSyncOrigins(deps.mcpEnv);
    if(options.workspace && args.length===1 && args[0]==="validate"){
      const report=await inspectWorkspace(registry,options.workspace,options.project);
      if(report){
        const failed=report.workspaceProblems.length>0||report.items.some(row=>row.problems.length>0);
        boundedJson(report,1024*1024);
        if(machine)machine.set({status:failed?"failed":"succeeded",data:report});
        else log(humanOutput(report));
        return failed?1:0;
      }
    }
    const privateRoot=join(deps.mcpHomeDir??homedir(),".apicc","mcp","execution");
    const s=source=await createMcpSource({...deps,registry,privateRoot,
      ...(options.workspace?{workspace:options.workspace}:{onlineProfile:options.onlineProfile!})});
    const select=options.project?.startsWith("project:")?{projectRef:options.project}:{projectId:options.project};
    const project=()=>selectedProject(s,select,signal);
    const check=(p:McpProjectRead)=>projectReference(s,p);
    const program=new Command("apitern").description("授权来源内的项目操作").exitOverride().configureOutput({writeOut:log,writeErr:()=>{}});
    page(program.command("projects").command("list")).option("--name <text>").action(async opts=>{
      if(options.project) throw new Error("project-scope-mismatch");
      const rows=(await listProjects(s,signal)).map(row=>({...row,name:redactAiText(row.name)}))
        .filter(row=>!opts.name||row.name.toLowerCase().includes(String(opts.name).toLowerCase()));
      output(cliPager.page(rows,opts,digest(["projects",rows,opts.limit,opts.name])));
    });
    program.command("validate").action(async()=>{
      const rows=options.project?[await project()]:await listProjects(s,signal);
      const checked=[];
      for(const row of rows) {
        const p="snapshot" in row?row:await selectedProject(s,row,signal);
        checked.push({projectRef:check(p),groupId:p.groupId,projectId:p.projectId,problems:[],revision:p.revision,assets:Array.from(catalog(s,p)).length});
      }
      output({scope:options.project?"project":"workspace",items:checked});
    });
    if(options.workspace && debug)program.command("debug").argument("<assetRef>").requiredOption("--request <file>")
      .option("--env <ref>").option("--settings <json>").option("--no-history")
      .description("在当前项目的已保存接口上下文中调试工作区内的请求文件")
      .action(async(ref,o)=>{
        const p=await project();
        const api=Array.from(catalog(s,p,{kind:"api"})).find(row=>row.assetRef===ref);
        if(!api?.apiPath)throw Error("target-unavailable");
        const args=[api.apiPath,"--root",options.workspace!,"--request",o.request];
        if(o.env){
          const row=Array.from(catalog(s,p,{kind:"environments"})).find(item=>item.assetRef===o.env||item.id===o.env);
          const env=p.snapshot.project.environments.find(env=>env.id===row?.id);
          if(!env||p.snapshot.project.environments.filter(v=>v.name===env.name).length!==1)throw Error("mcp-environment-unavailable");
          args.push("--env",env.name);
        }
        if(o.settings!==undefined)args.push("--settings",o.settings);
        if(!o.history)args.push("--no-history");
        code=await debug(args,{workspaceId:p.workspaceId,groupId:p.groupId,projectId:p.snapshot.project.id,revision:p.snapshot.definitionRevision});
      });
    const groups=new Map<string,Command>();
    const kinds:Record<string,string|undefined>={assets:undefined,apis:"api",cases:"case",suites:"suites",workflows:"workflows",
      collections:"collections",folders:"folders",environments:"environments",datasets:"datasets",models:"models",components:"components",agents:"agents"};
    for(const [noun,kind] of Object.entries(kinds)){
      const group=program.command(noun);
      groups.set(noun,group);
      const list=page(group.command("list")).option("--name <name>").option("--method <verb>").option("--path <part>")
        .option("--tag <name>").option("--directory <path>").option("--status <state>").option("--executable");
      if(!kind) list.option("--kind <kind>");
      list.action(async({limit,cursor,...opts})=>{
        const p=await project();
        const filter:CatalogFilter={...opts,kind:kind??catalogKind(opts.kind)};
        const items=filter.kind==="agents"?await agentList(s,p,signal,filter):catalog(s,p,filter);
        const owner=check(p);
        const key=digest([owner,p.revision,filter,limit,filter.kind==="agents"?items:undefined]);
        output({revision:p.revision,...assetPage(cliPager.page<unknown>(items,{limit,cursor},key),owner,filter)});
      });
      if(noun!=="agents") group.command("get").argument("<assetRef>").action(async assetRef=>{
        const p=await project();
        const item=Array.from(catalog(s,p,{kind})).find(row=>row.assetRef===assetRef);
        if(!item) throw new Error("target-unavailable");
        const detail=readAsset(s,p,{assetId:item.assetId});
        output({projectRef:check(p),...detail,asset:item});
      });
    }
    const runs=program.command("runs"), reports=program.command("reports");
    registerRunCommands(runs,groups,{project,source:s,privateRoot,deps,signal,machine,output,status:n=>code=n});
    const listRuns=page(runs.command("list"));
    for(const key of Object.keys(runFilters.shape))listRuns.option("--"+key+" <value>");
    listRuns.action(async opts=>{
      const p=await project(),filters=runFilters.parse(opts);
      output({projectRef:check(p),...await resumeRuns(digest([check(p),p.revision,opts.limit,filters]),opts,
        page=>s.listRuns(p.projectId,{...page,filters},signal,p.groupId))});
    });
    runs.command("get").argument("<runId>").action(async id=>{
      const p=await project(),view=await s.getRun(id,signal,p.projectId,p.groupId);
      if(view.projectId!==p.projectId) throw new Error("project-scope-mismatch");
      output({projectRef:check(p),...view});
    });
    const report=async(id:string)=>{
      const p=await project();
      const selected=await s.getReport(id,{},signal,p.projectId,p.groupId).catch(error=>{
        const problem=scopeFailure(error instanceof Error?error.message:"",error?.status);
        if(problem)throw new CliInputError(problem.code,problem.message);
        throw error;
      });
      if(check(selected.project)!==check(p)) throw new Error("project-scope-mismatch");
      return selected;
    };
    page(reports.command("get").argument("<runId>")).option("--section <name>","summary, failures, rows, nodes, evidence","summary")
      .action(async (id,opts)=>{
        if(!["summary","failures","rows","nodes","evidence"].includes(opts.section)) throw new Error("invalid-section");
        const selected=await report(id);
        output({projectRef:check(selected.project),...projectReportPage(selected,{...opts,section:opts.section as ReportSection},cliPager)});
      });
    reports.command("export").argument("<reportId>").requiredOption("--runs-dir <dir>").option("--reporters <formats>","格式列表","json")
      .action(async(id,opts)=>{
        const selected=await report(id);
        if(selected.retained){
          if(opts.reporters!=="json")throw new CliInputError("report_format","仅保留脱敏摘要，请使用 json 格式。");
          output(exportRetainedReport(opts.runsDir,check(selected.project),selected.reportId,selected.retained));return;
        }
        if(!selected.report) throw new CliInputError("report_not_retained","报告未保留或已经过期。");
        if("run" in selected.report) throw new CliInputError("report_format","调试摘要不含原生运行报告。可用 reports get 分段读取。");
        const native=selected.report;
        // The automation entry point bypasses the legacy preAction hook. Keep built-in exports
        // independent of user code and load external reporters only for a verified native report.
        const needsPlugin=opts.reporters.split(",").some((name:string)=>{
          const format=name.trim();
          return format && format!=="json" && !registry.getReporter(format);
        });
        if(needsPlugin) await pluginSnapshot?.();
        const result=await exportStoredReport(native,{registry,runsDir:opts.runsDir,reporters:opts.reporters,log});
        output({projectRef:check(selected.project),reportId:id,...result});
        if(result.errors.length) {
          machine?.set({status:"report_failed",report:result,data:{reportId:id}});code=3;
        }
      });
    const workspaceOps=!options.project&&options.workspace?workspaceTransferTools:[];
    const available=[...operations,...workspaceOps];
    const tools=program.command("operations");
    tools.command("list").action(async()=>{
      const p=options.project?await project():undefined;
      output({projectRef:p?check(p):undefined,items:(p?operations.filter(op=>!op.localOnly||options.workspace):workspaceOps).map(({name,access,description,input})=>({name,access,description,fields:Object.keys(input.shape)}))});
    });
    const invocation=(cmd:Command)=>cmd.option("--input-file <path>","操作参数 JSON 文件")
      .option("--output-file <path>","另存制品到新文件").option("--access <level>").option("--confirm","明确允许写入或执行")
      .option("--allow-ai","允许 AI 模型调用，仍需核对外发范围和预算")
      .option("--allow-stress","允许压测操作，仍需本次预览授权");
    const call=async(name:string,opts:{inputFile?:string;outputFile?:string;access?:string;confirm?:boolean;allowAi?:boolean;allowStress?:boolean},supplied?:unknown,emit=true)=>{
      const op=available.find(item=>item.name===name);
      if(!op || (opts.access && op.access!=="read" && !String(opts.access).split(",").includes(op.access)))
        throw new Error("operation-forbidden");
      if((op.access!=="read"||("requiresAi" in op && op.requiresAi)) && !opts.confirm) throw new Error("confirmation-required");
      if("execute" in op)await project();
      let input:unknown=supplied??{};
      if(opts.inputFile){
        if(supplied!==undefined)throw new Error("operation-duplicate-input");
        const file=statSync(opts.inputFile);
        if(!file.isFile()||file.size>1024*1024) throw new Error("input-budget");
        input=JSON.parse(readFileSync(opts.inputFile,"utf8"));
      }
      const permitted=(action:"write"|"run"|"stress")=>opts.access===undefined||opts.access.split(",").includes(action);
      const allowWrite=!!opts.confirm&&permitted("write");
      const result=!("execute" in op)?await workspaceTransfer({source:s,registry,signal,privateRoot,workspace:options.workspace,remote:false,
        permissions:{read:true,run:false,write:allowWrite,stress:false},cli:true,onDispatch:ref=>machine?.started(ref)},op.name,input):
        await perform(op as import("./operations.js").Operation,{source:s,registry,signal,privateRoot,workspace:options.workspace,remote:false,readSecret:deps.secretInput,pluginsEnabled,pluginSnapshot,
        secretStore:deps.secretStore,credentialPrivateRoot:deps.credentialPrivateRoot,
        networkPrivateRoot:deps.networkPrivateRoot,syncOrigins,
        writeArtifact:opts.outputFile?async(_name,bytes)=>{
          const path=resolve(opts.outputFile!);
          assertCustomDirectory(dirname(path));
          await writeFile(path,bytes,{flag:"wx",mode:0o600});
        }:undefined,
        onDispatch:ref=>machine?.started({...ref,projectRef:options.project}),
        cli:true,debugHistoryAppDataDirectory:deps.debugHistoryAppDataDirectory,allowAi:opts.allowAi,aiDeps:deps,allowWrite,allowRun:!!opts.confirm&&permitted("run"),allowStress:opts.allowStress&&permitted("stress")},select,input);
      if(!emit)return result;
      output(result);
      if (name==="changes-get" || name==="changes-reconcile") return result;
      if(["accepted","cancelled","timeout"].includes(String(result.status))) {
        const status=result.status as "accepted"|"cancelled"|"timeout";
        machine?.set({status,data:result,safeToRetry:false});code=status==="accepted"?0:status==="cancelled"?4:5;
      }else if(["unknown","conflict","failed","rejected"].includes(String(result.status))) {
        const status=result.status==="unknown"?"unknown":result.status==="failed"?"failed":"rejected";
        machine?.set({status,data:result,safeToRetry:false});
        code=status==="unknown"?6:status==="failed"?1:2;
      }
      return result;
    };
    invocation(tools.command("call").argument("<name>")).action(async(name,opts)=>{await call(name,opts);});
    const namespaces=new Map<string,Command>();
    for(const op of available){
      const [prefix,...tail]=op.name.split("-");
      const verb=tail.join("-");
      if(!verb || groups.has(prefix!) || ["operations","reports","runs","projects","validate"].includes(prefix!))continue;
      if(!namespaces.has(prefix!))namespaces.set(prefix!,program.command(prefix!));
      const cmd=invocation(namespaces.get(prefix!)!.command(verb).description(op.description));
      if(op.name==="changes-apply"){
        cmd.argument("[proposalId]").action(async(id,opts)=>{
          if(!id){await call(op.name,opts);return;}
          if(!opts.confirm||opts.inputFile)throw new Error("confirmation-required");
          const draft=await call("changes-get",opts,{proposalId:id},false);
          if(draft.status!=="draft"||!draft.confirmation)throw new Error("change-conflict");
          await call(op.name,opts,{proposalId:id,confirmation:draft.confirmation});
        });
      }else cmd.action(async opts=>{await call(op.name,opts);});
    }
    groups.get("apis")!.command("copy").description("只预览，使用目标项目的 changes apply 确认")
      .requiredOption("--source <asset>").requiredOption("--into <directory>").requiredOption("--preview")
      .option("--from-project <ref>").option("--include-cases").option("--include-dependencies").option("--name <name>")
      .action(async opts=>{
        const dest=await project();
        const from=opts.fromProject?await selectedProject(s,{projectRef:opts.fromProject},signal):dest;
        const api=Array.from(catalog(s,from,{kind:"api"})).find(x=>x.assetRef===opts.source);
        const dir=Array.from(catalog(s,dest)).find(x=>x.assetRef===opts.into&&["folders","collections"].includes(x.kind));
        if(!api?.collectionId||!dir?.collectionId)throw new Error("target-unavailable");
        const external=check(dest)!==check(from);
        await call("changes-preview",{confirm:true},{revision:dest.revision,
          ...(external?{sourceProjectRef:check(from),sourceRevision:from.revision}:{}),
          edits:[{kind:"api",action:"copy",id:api.id,parent:[api.collectionId,...api.folderIds??[]].join("/"),
            target:[dir.collectionId,...dir.folderIds??[]].join("/"),name:opts.name,
            includeCases:!!opts.includeCases,includeDependencies:!!opts.includeDependencies}]});
      });
    await program.parseAsync(args,{from:"user"});
    return code;
  } catch(error) {
    if(error instanceof CommanderError && error.exitCode===0) return 0;
    const name=error instanceof Error?error.message:"";
    const business=/^(change|confirmation|operation|mock|stress|proposal|version|sync|import|export|material|collection|ai)-[a-z-]{1,50}$/.test(name);
    const scope=scopeFailure(name)??accessFailure(error);
    const hint=scope?.message??(business?"操作被拒绝，请核对授权、输入和对象版本。":undefined)??(name.includes("cursor")?"续读引用已失效，请重新读取首页。":undefined);
    const problem=hint?new CliInputError(scope?.code??(business?name:"invalid_cursor"),hint):error;
    if(machine) machine.fail(problem);
    else log(problem instanceof CliInputError?problem.message:"操作未完成，请检查项目选择、参数和当前授权。");
    return 2;
  } finally { process.removeListener("SIGINT",stop);process.removeListener("SIGTERM",stop);
    if(source)try{await closeOperations(source);}finally{await source.close();} }
}
