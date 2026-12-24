import {createHash} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {readFileSync,statSync} from "node:fs";
import {Command,CommanderError} from "commander";
import {redactAiText,type PluginRegistry} from "@apicc/core";
import {runtimeInfo} from "./capabilities.js";
import {CliInputError,type CliMachineOutput} from "../machineOutput.js";
import type {RunCliDeps} from "../main.js";
import {exportRetainedReport,exportStoredReport} from "../reporting.js";
import {createMcpSource,type McpSource, type McpProjectRead} from "../mcp/source.js";
import {boundedJson} from "../mcp/pagination.js";
import {projectReportPage,type ReportSection} from "../mcp/reportSections.js";
import {catalog,type CatalogFilter} from "./catalog.js";
import {agentList,readAsset} from "./assets.js";
import {listProjects,projectReference,scopeErrors,selectedProject} from "./scope.js";
import {cliPager,resumeRuns} from "./pages.js";
import {registerRunCommands} from "./runCommands.js";
import {operations,closeOperations} from "./registry.js";
import {perform} from "./operations.js";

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
type CliDeps={pluginSnapshot?:()=>Promise<import("@apicc/core").PluginRuntimeSnapshotV1>;registry:PluginRegistry;log:(text:string)=>void;deps:RunCliDeps;machine?:CliMachineOutput};
export async function runAutomation(argv:string[],{registry,log,deps,machine,pluginSnapshot}:CliDeps):Promise<number> {
  const life=new AbortController(), signal=life.signal;
  const stop=()=>life.abort(new Error("cancelled"));
  let source:McpSource|undefined, code=0;
  const output=(data:unknown)=>{
    const text=boundedJson(data,1024*1024);
    if(machine) machine.set({status:"succeeded",data});
    else log(text);
  };
  try {
    process.once("SIGINT",stop);process.once("SIGTERM",stop);
    if(argv.length===1 && argv[0]==="doctor"){
      output(await runtimeInfo());
      return 0;
    }
    const {options,args}=route(argv);
    const privateRoot=join(deps.mcpHomeDir??homedir(),".apicc","mcp","execution");
    const s=source=await createMcpSource({...deps,registry,privateRoot,
      ...(options.workspace?{workspace:options.workspace}:{onlineProfile:options.onlineProfile!})});
    const select=options.project?.startsWith("project:")?{projectRef:options.project}:{projectId:options.project};
    const project=()=>selectedProject(s,select,signal);
    const check=(p:McpProjectRead)=>projectReference(s,p);
    const program=new Command("apicc").description("授权来源内的项目操作").exitOverride().configureOutput({writeOut:log,writeErr:()=>{}});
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
        checked.push({projectRef:check(p),revision:p.revision,assets:Array.from(catalog(s,p)).length});
      }
      output({scope:options.project?"project":"workspace",items:checked});
    });
    const groups=new Map<string,Command>();
    const kinds:Record<string,string|undefined>={assets:undefined,apis:"api",cases:"case",suites:"suites",workflows:"workflows",
      environments:"environments",datasets:"datasets",models:"models",components:"components",agents:"agents"};
    for(const [noun,kind] of Object.entries(kinds)){
      const group=program.command(noun);
      groups.set(noun,group);
      const list=page(group.command("list")).option("--name <name>").option("--method <verb>").option("--path <part>")
        .option("--tag <name>").option("--directory <path>").option("--status <state>").option("--executable");
      if(!kind) list.option("--kind <kind>");
      list.action(async({limit,cursor,...opts})=>{
        const p=await project();
        const filter:CatalogFilter={...opts,kind:kind??opts.kind};
        const items=filter.kind==="agents"?await agentList(s,p,signal,filter):catalog(s,p,filter);
        const owner=check(p);
        const key=digest([owner,p.revision,filter,limit,filter.kind==="agents"?items:undefined]);
        output({projectRef:owner,revision:p.revision,...cliPager.page<unknown>(items,{limit,cursor},key)});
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
    page(runs.command("list")).action(async opts=>{
      const p=await project();
      output({projectRef:check(p),...await resumeRuns(digest([check(p),p.revision,opts.limit]),opts,
        page=>s.listRuns(p.projectId,page,signal))});
    });
    runs.command("get").argument("<runId>").action(async id=>{
      const p=await project(),view=await s.getRun(id,signal,p.projectId);
      if(view.projectId!==p.projectId) throw new Error("project-scope-mismatch");
      output({projectRef:check(p),...view});
    });
    const report=async(id:string)=>{
      const p=await project();
      const selected=await s.getReport(id,{},signal,p.projectId);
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
        const result=await exportStoredReport(native,{registry,runsDir:opts.runsDir,reporters:opts.reporters,log});
        output({projectRef:check(selected.project),reportId:id,...result});
        if(result.errors.length) {
          machine?.set({status:"report_failed",report:result,data:{reportId:id}});code=3;
        }
      });
    const tools=program.command("operations");
    tools.command("list").action(async()=>{
      const p=await project();
      output({projectRef:check(p),items:operations.map(({name,access,description,input})=>({name,access,description,fields:Object.keys(input.shape)}))});
    });
    tools.command("call").argument("<name>").option("--input-file <path>").option("--access <level>").option("--confirm").option("--allow-stress").action(async(name,opts)=>{
      const op=operations.find(item=>item.name===name);
      if(!op || (opts.access && op.access!=="read" && !String(opts.access).split(",").includes(op.access)))
        throw new Error("operation-forbidden");
      if(op.access!=="read" && !opts.confirm) throw new Error("confirmation-required");
      await project();
      let input={};
      if(opts.inputFile){
        const file=statSync(opts.inputFile);
        if(!file.isFile()||file.size>1024*1024) throw new Error("input-budget");
        input=JSON.parse(readFileSync(opts.inputFile,"utf8"));
      }
      const result=await perform(op,{source:s,registry,signal,privateRoot,workspace:options.workspace,remote:false,readSecret:deps.secretInput,pluginSnapshot,
        secretStore:deps.secretStore,credentialPrivateRoot:deps.credentialPrivateRoot,
        onDispatch:ref=>machine?.started({...ref,projectRef:options.project}),
        cli:true,allowWrite:opts.confirm,allowRun:opts.confirm,allowStress:opts.allowStress},select,input);
      output(result);
      if(["unknown","conflict","failed","rejected"].includes(String(result.status))) {
        const status=result.status==="unknown"?"unknown":result.status==="failed"?"failed":"rejected";
        machine?.set({status,data:result,safeToRetry:false});
        code=status==="unknown"?6:status==="failed"?1:2;
      }
    });
    await program.parseAsync(args,{from:"user"});
    return code;
  } catch(error) {
    if(error instanceof CommanderError && error.exitCode===0) return 0;
    const name=error instanceof Error?error.message:"";
    const business=/^(change|confirmation|operation|stress|proposal|version|sync|import|export|material)-[a-z-]{1,50}$/.test(name);
    const hint=scopeErrors.get(name)??(business?"操作被拒绝，请核对授权、输入和对象版本。":undefined)??(name.includes("cursor")?"续读引用已失效，请重新读取首页。":undefined);
    const problem=hint?new CliInputError(scopeErrors.has(name)||business?name:"invalid_cursor",hint):error;
    if(machine) machine.fail(problem);
    else log(problem instanceof CliInputError?problem.message:"操作未完成，请检查项目选择、参数和当前授权。");
    return 2;
  } finally { process.removeListener("SIGINT",stop);process.removeListener("SIGTERM",stop);
    if(source)try{await closeOperations(source);}finally{await source.close();} }
}
