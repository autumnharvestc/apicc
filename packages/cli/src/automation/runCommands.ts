import {createHash,randomUUID} from "node:crypto";
import {readFileSync,statSync} from "node:fs";
import {approvedPlan,configuredTarget,planOptions} from "./plans.js";
import {setTimeout as sleep} from "node:timers/promises";
import type {Command} from "commander";
import type {RunCliDeps} from "../main.js";
import {CliInputError,type CliMachineOutput,type CliResult} from "../machineOutput.js";
import type {McpProjectRead,McpSource,McpRun,McpReport} from "../mcp/source.js";
import {createMcpExecutionHost,type McpExecutionHost,type McpExecutionLimits,type McpPrepareInput} from "../mcp/execution.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {preparationIssue} from "../mcp/executionMaterials.js";
import {ordinaryVerdict} from "../mcp/ownedRuns.js";
import {historyFor} from "../mcp/retainedRuns.js";
import {catalog} from "./catalog.js";
import {projectReference} from "./scope.js";
import {reservations,fixedBinding} from "./reservations.js";

const codeOf:Record<CliResult["status"],number>={succeeded:0,accepted:0,failed:1,rejected:2,report_failed:3,cancelled:4,timeout:5,unknown:6};
export function resultStatus(verdict?:string):CliResult["status"] {
  if(verdict==="cancelled"||verdict==="aborted")return "cancelled";
  return verdict==="passed"?"succeeded":verdict==="failed"?"failed":"unknown";
}
// The payload can disappear between listing the receipt and fetching its report.
// A missing payload alone does not prove eviction. Re-read the exact terminal
// fact and its current owner. Never turn an integrity/permission error green.
export async function expiredLocalReceipt(source:McpSource, project:McpProjectRead, prior:McpRun, error:unknown, signal:AbortSignal) {
  signal.throwIfAborted();
  if(!(error instanceof Error)||!/^MCP report-(?:expired|not-retained)(?:；|$)/.test(error.message)
    ||prior.location?.kind!=="local"||prior.state!=="ended"||prior.projectId!==project.projectId
    ||prior.reportId!=="result:"+prior.runId||resultStatus(prior.verdict)==="unknown")return;
  try {
    const fresh=await source.getRun(prior.runId,signal,project.projectId,project.groupId);
    if(fresh.state!=="ended"||fresh.location?.kind!=="local"
      ||(fresh.reportState!=="expired"&&fresh.reportState!=="not-retained")
      ||fresh.projectId!==prior.projectId||fresh.runId!==prior.runId||fresh.reportId!==prior.reportId
      ||fresh.actor!==prior.actor||fresh.kind!==prior.kind||fresh.targetKey!==prior.targetKey
      ||fresh.definitionRevision!==prior.definitionRevision||fresh.startedAt!==prior.startedAt
      ||fresh.finishedAt!==prior.finishedAt||fresh.verdict!==prior.verdict)return;
    const owner=await source.readProject(project.projectId,signal,project.groupId);
    signal.throwIfAborted();
    if(owner.preferenceKey===project.preferenceKey&&owner.snapshot.project.id===project.snapshot.project.id
      &&projectReference(source,owner)===projectReference(source,project))return fresh;
  } catch {signal.throwIfAborted();}
}
export function conclusion(selected:McpReport,verdict?:string):CliResult["status"] {
  if(verdict==="cancelled"||verdict==="aborted")return "cancelled";
  if(selected.failure) return selected.failure.reasonCode.includes("cancel")?"cancelled":selected.failure.executionFact==="not-started"?"failed":"unknown";
  const summary=selected.retained?.summary.items[0];
  if(summary) {
    // Older debug summaries kept only counters. A recorded abort still takes precedence.
    if(summary.kind==="debug" && (summary.verdict==="aborted" ||
      selected.retained?.failures?.items.some(row=>row.failureKind==="aborted"))) return "cancelled";
    if(verdict==="failed"||summary.verdict==="failed"||summary.status==="failed"||Number(summary.failed)>0) return "failed";
    if(summary.kind==="debug" && (summary.failureKind || summary.scriptStage ||
      Array.isArray(summary.scriptEvents) && summary.scriptEvents.some(event=>event.code==="script-failed"))) return "failed";
    if(summary.verdict==="aborted"||Number(summary.aborted)>0) return "cancelled";
    if(summary.kind==="debug" && !summary.verdict) return "unknown";
    if(summary.verdict==="passed"||summary.status==="passed"||Number(summary.passed)>0) return "succeeded";
  }
  return resultStatus(selected.report?ordinaryVerdict(selected.report):undefined);
}

function inputsAt(path?:string){
  if(!path)return;
  const s=statSync(path);
  if(!s.isFile()||s.size>1024*1024)throw Error("input-budget");
  return planOptions.parse({inputs:JSON.parse(readFileSync(path,"utf8"))}).inputs;
}
const inputHash=(inputs:unknown)=>inputs===undefined?undefined:createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
type RetentionOptions=Pick<McpExecutionLimits,"localRetentionMs"|"terminalLocalRuns"|"terminalLocalBytes"|"journalMaxRecords"|"journalTotalBytes">;
function retentionOptions(command:Command){
  const parse=(min:number,max:number)=>(value:string)=>{
    const number=Number(value);
    if(!/^\d+$/.test(value)||!Number.isSafeInteger(number)||number<min||number>max)
      throw new CliInputError("invalid_retention",`本机留存设置应为 ${min}–${max} 之间的整数。`);
    return number;
  };
  return command
    .option("--local-retention-ms <n>","本机脱敏报告默认保留 7 天，0 关闭，最长 365 天",parse(0,365*86400000))
    .option("--terminal-local-runs <n>","本机终态报告数量，默认 20，范围 1–100",parse(1,100))
    .option("--terminal-local-bytes <n>","本机终态报告字节上限，默认 33554432，范围 1048576–134217728",parse(1048576,134217728))
    .option("--journal-max-records <n>","防重回执数量上限，默认 1000，范围 1–10000",parse(1,10000))
    .option("--journal-total-bytes <n>","防重回执字节上限，默认 8388608，范围 1048576–134217728",parse(1048576,134217728));
}
function retention({localRetentionMs,terminalLocalRuns,terminalLocalBytes,journalMaxRecords,journalTotalBytes}:RetentionOptions):RetentionOptions|undefined {
  if(localRetentionMs!==undefined||terminalLocalRuns!==undefined||terminalLocalBytes!==undefined||journalMaxRecords!==undefined||journalTotalBytes!==undefined)
    return {localRetentionMs,terminalLocalRuns,terminalLocalBytes,journalMaxRecords,journalTotalBytes};
}
function checkRetention(location:string,limits?:RetentionOptions) {
  if(location==="agent"&&limits)throw new CliInputError("invalid_retention","本机留存参数只适用于 --location local。");
}
interface RunOptions extends RetentionOptions {inputsFile?:string;concurrency?:number;timeoutMs?:number;dataset?:string;approveDraft?:string;revision?:string;location:string;agent?:string;env?:string;target:string;intent?:string}
export function registerRunCommands(runs:Command,groups:Map<string,Command>,params:{
  project:()=>Promise<McpProjectRead>; source:McpSource; privateRoot:string; deps:RunCliDeps; signal:AbortSignal;
  machine?:CliMachineOutput; output:(value:unknown)=>void; status:(code:number)=>void;
}) {
  const {source,project,privateRoot,signal,machine,deps}=params;
  const identity=(p:McpProjectRead)=>projectReference(source,p);
  const store=(p:McpProjectRead)=>{
    const c=executionCapabilityFor(source);
    return reservations(privateRoot,JSON.stringify([identity(p),p.snapshot.project.id,c.kind==="online"?c.generation:null]));
  };
  const withHost=async(fn:(host:McpExecutionHost,p:McpProjectRead)=>Promise<void>, limits?:RetentionOptions)=>{
    const p=await project();
    const host=createMcpExecutionHost({source,privateRoot,limits,secretStore:deps.secretStore,
      credentialPrivateRoot:deps.credentialPrivateRoot,networkPrivateRoot:deps.networkPrivateRoot});
    try {await fn(host,p);} finally {await host.close();}
  };
  const finish=(data:Record<string,unknown>,status:CliResult["status"])=>{
    params.output(machine?data:{...data,status});
    machine?.set({status,data,safeToRetry:false});params.status(codeOf[status]);
  };
  const show=async(p:McpProjectRead,view:McpRun,probe=signal)=>{
    if(view.projectId!==p.projectId) throw new Error("project-scope-mismatch");
    const data={...view,projectRef:identity(p)};
    if(view.state==="ended"&&view.verdict==="cancelled")return finish(data,"cancelled");
    if(view.state!=="ended") return finish(data,view.state==="unknown"?"unknown":"accepted");
    try {
      const selected=await source.getReport(view.runId,{},probe,p.projectId,p.groupId);
      if(identity(selected.project)!==identity(p)) throw new Error("project-scope-mismatch");
      finish({...data,reportId:view.reportId??selected.reportId},conclusion(selected,view.verdict));
    } catch(error) {
      const fresh=await expiredLocalReceipt(source,p,view,error,probe);
      if(fresh)return finish({...data,reportState:fresh.reportState},resultStatus(fresh.verdict));
      finish(data,"unknown");
    }
  };
  const checkCapacity=(p:McpProjectRead,limits?:RetentionOptions)=>{
    const usage=historyFor(source,p).usage();
    if(usage.count>=(limits?.journalMaxRecords??1000)||usage.bytes>=(limits?.journalTotalBytes??8388608))
      throw new CliInputError("local_receipt_limit","本机防重回执已达上限，未提交。请核对原运行，再按需提高 --journal-max-records 或 --journal-total-bytes。");
  };
  const prepare=async(host:McpExecutionHost,p:McpProjectRead,o:RunOptions,kind?:string)=>{
    if(o.location!=="agent" && o.location!=="local" || Boolean(o.agent)!==(o.location==="agent"))
      throw new CliInputError("invalid_location","本机请用 --location local，代理请同时指定 --location agent 和 --agent。");
    checkRetention(o.location,retention(o));
    if(o.revision!==undefined&&o.revision!==p.revision)throw Error("target-unavailable");
    const inputs=inputsAt(o.inputsFile);
    const saved=configuredTarget(source,p,o.target,{inputs,maxConcurrency:o.concurrency,timeoutMs:o.timeoutMs,datasetId:o.dataset});
    if(kind && saved.kind!==kind) throw new Error("target-unavailable");
    let environmentId=o.env;
    if(o.env!==undefined){
      const item=Array.from(catalog(source,p,{kind:"environments"})).find(row=>row.assetRef===o.env||row.id===o.env);
      if(!item) throw new Error("mcp-environment-unavailable");
      environmentId=item.id;
    }
    const location:McpPrepareInput["location"]=o.agent?{kind:"agent",agentId:o.agent}:{kind:"local"};
    const {plan,target}=await approvedPlan(source,p,saved,{location,environmentId},o.approveDraft);
    if(!target)return {plan};
    const input:McpPrepareInput={projectId:p.projectId,groupId:p.groupId,expectedRevision:p.revision,target,environmentId,location};
    const summary=await host.prepare(input,signal).catch(error=>{
      const problem=preparationIssue(error,location);
      if(problem)throw new CliInputError(problem.code,problem.message);
      throw error;
    });
    const ticketId=store(p).issue({targetRef:o.target,revision:p.revision,location:summary.location,
      environmentId,expires:Date.parse(summary.expiresAt),binding:fixedBinding(summary),
      plan:{maxConcurrency:o.concurrency,timeoutMs:o.timeoutMs,datasetId:o.dataset,inputHash:inputHash(inputs),draftApproval:o.approveDraft}});
    return {ticketId,summary,plan};
  };
  const start=async(host:McpExecutionHost,p:McpProjectRead,ticketId:string,intent:string,existing?:string,inputsFile?:string,limits?:RetentionOptions)=>{
    const tickets=store(p),record=tickets.read(ticketId,intent);
    const {cfg}=record;
    checkRetention(cfg.location.kind,limits);
    const projectRef=identity(p);
    if(record.intent) {
      machine?.started({ticketId,intentId:intent,projectRef});
      return show(p,await source.getRun("intent:"+intent,signal,p.projectId,p.groupId));
    }
    if(!existing&&cfg.location.kind==="local")checkCapacity(p,limits);
    if(cfg.revision!==p.revision) throw new Error("target-unavailable");
    let live=existing;
    if(!live){
      const inputs=inputsAt(inputsFile);
      if(inputHash(inputs)!==cfg.plan?.inputHash)throw new CliInputError("input_changed","请提供预览时核对的同一份输入文件。");
      const saved=configuredTarget(source,p,cfg.targetRef,{inputs,maxConcurrency:cfg.plan?.maxConcurrency,
        timeoutMs:cfg.plan?.timeoutMs,datasetId:cfg.plan?.datasetId});
      const {target}=await approvedPlan(source,p,saved,cfg,cfg.plan?.draftApproval);
      if(!target)throw Error("confirmation-mismatch");
      const summary=await host.prepare({projectId:p.projectId,groupId:p.groupId,expectedRevision:cfg.revision,location:cfg.location,
        target,environmentId:cfg.environmentId},signal);
      if(fixedBinding(summary)!==cfg.binding) throw new CliInputError("binding_changed","执行输入或策略已有变化，请重新准备并核对。");
      live=summary.ticketId;
    }
    signal.throwIfAborted();
    // A failed last check of file or credential versions is still a preflight rejection.
    const run=await host.start({ticketId:live,intentId:intent,projectId:p.projectId,groupId:p.groupId},signal,()=>{
      tickets.claim(ticketId,intent,live);
      machine?.started({ticketId,intentId:intent,projectRef});
    });
    machine?.started({ticketId,intentId:intent,projectRef,runId:run.runId});
    if(run.location.kind==="agent") return finish({...run,projectRef,ticketId,intentId:intent},
      "accepted");
    tickets.attach(ticketId,run.runId);
    try{
      let requested=false;
      for(;;){
        if(!requested && (signal.aborted || tickets.stopped(ticketId))){
          requested=true;
          await host.cancel(run.runId,new AbortController().signal,p.projectId,p.groupId);
        }
        const view=await source.getRun(run.runId,requested?new AbortController().signal:signal,p.projectId,p.groupId);
        if(view.state==="ended"||view.state==="unknown")return show(p,view,requested?new AbortController().signal:signal);
        await sleep(150);
      }
    }finally{tickets.detach(ticketId);}
  };
  const targetOptions=(c:Command)=>c.requiredOption("--location <kind>","local 或 agent")
    .option("--inputs-file <json>","工作流输入或单用例环境文件，仅含 environmentId 的用例输入须在跨进程启动时再次提供")
    .option("--concurrency <n>","工作流并发上限",Number).option("--timeout-ms <ms>","工作流执行期限",Number)
    .option("--dataset <id>","本项目套件数据集 ID").option("--approve-draft <digest>","批准预览列出的草稿范围")
    .option("--revision <revision>","限定已核对的版本").option("--agent <id>","当前项目授权代理").option("--env <ref>","环境引用");
  targetOptions(runs.command("prepare").requiredOption("--target <ref>")).action(opts=>withHost(async(host,p)=>{
    const {ticketId,summary,plan}=await prepare(host,p,opts);
    if(!summary)return params.output({plan,state:"approval-required",projectRef:identity(p)});
    const {runId:_,...details}=summary;
    params.output({...details,plan,projectRef:identity(p),targetRef:opts.target,ticketId,state:"prepared"});
  }));
  runs.command("discard").requiredOption("--ticket <id>").action(async opts=>{
    const p=await project();store(p).discard(opts.ticket);params.output({projectRef:identity(p),state:"discarded",ticketId:opts.ticket});
  });
  retentionOptions(runs.command("start")).option("--inputs-file <json>").requiredOption("--ticket <id>").requiredOption("--intent <id>").action(o=>
    withHost((host,p)=>start(host,p,o.ticket,o.intent,undefined,o.inputsFile,retention(o)),retention(o)));
  for(const [noun,kind] of [["cases","debug"],["workflows","workflow"],["suites","suite"]] as const) {
    for(const action of ["preview","run"]){
      const cmd=targetOptions(groups.get(noun)!.command(action).argument("<targetRef>"));
      if(action==="run") retentionOptions(cmd).option("--intent <id>");
      cmd.action((targetRef,opts)=>withHost(async(host,p)=>{
        if(action==="run"&&opts.location==="local")checkCapacity(p,retention(opts));
        const {summary,ticketId,plan}=await prepare(host,p,{...opts,target:targetRef},kind);
        if(!summary){
          if(action==="run")throw new CliInputError("draft_approval_required","请先预览，核对草稿后使用 --approve-draft。");
          return params.output({plan,state:"approval-required",projectRef:identity(p)});
        }
        if(action==="run") return start(host,p,ticketId,opts.intent??randomUUID(),summary.ticketId);
        const {runId:_,...details}=summary;
        params.output({...details,plan,targetRef,ticketId,projectRef:identity(p),state:"prepared"});
      },retention(opts)));
    }
  }
  runs.command("wait").argument("<runId>").option("--timeout-ms <ms>","等待上限",Number,300000).action(async(id,o)=>{
    if(!Number.isSafeInteger(o.timeoutMs)||o.timeoutMs<1) throw new Error("invalid-timeout");
    if(o.timeoutMs>2147483647)throw new Error("invalid-timeout");
    const p=await project(),timer=AbortSignal.timeout(o.timeoutMs),probe=AbortSignal.any([timer,signal]);
    let view:McpRun|undefined;
    try{
      for(;;){
        view=await source.getRun(id,probe,p.projectId,p.groupId);
        probe.throwIfAborted();
        if(view.state==="unknown"||(view.state==="ended"&&view.reportState!=="pending")) return await show(p,view,probe);
        await sleep(1000,undefined,{signal:probe});
      }
    }catch(e){
      if(!timer.aborted)throw e;
      return finish({projectRef:identity(p),runId:id,...view},"timeout");
    }
  });
  runs.command("cancel").argument("<runId>").action(id=>withHost(async(host,p)=>{
    const view=await source.getRun(id,signal,p.projectId,p.groupId);
    if(view.state==="ended") return params.output({projectRef:identity(p),...view,cancellation:"already-ended"});
    if(view.location?.kind==="local"){
      if(!store(p).cancel(view.runId)) throw new CliInputError("no_live_owner","没有可接收停止请求的本机执行进程。");
    } else await host.cancel(id,signal,p.projectId,p.groupId);
    finish({projectRef:identity(p),...view,cancellation:"requested"},"accepted");
  }));
}
