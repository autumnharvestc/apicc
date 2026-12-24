import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import type {Command} from "commander";
import type {RunCliDeps} from "../main.js";
import {CliInputError,type CliMachineOutput,type CliResult} from "../machineOutput.js";
import type {McpProjectRead,McpSource,McpRun,McpReport} from "../mcp/source.js";
import {createMcpExecutionHost,type McpExecutionHost,type McpPrepareInput} from "../mcp/execution.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {catalog,resolveTarget} from "./catalog.js";
import {projectReference} from "./scope.js";
import {reservations,fixedBinding} from "./reservations.js";

const codeOf:Record<CliResult["status"],number>={succeeded:0,accepted:0,failed:1,rejected:2,report_failed:3,cancelled:4,timeout:5,unknown:6};
function conclusion(selected:McpReport):CliResult["status"] {
  if(selected.failure) return selected.failure.reasonCode.includes("cancel")?"cancelled":selected.failure.executionFact==="not-started"?"failed":"unknown";
  const summary=selected.retained?.summary.items[0];
  if(summary) {
    if(summary.verdict==="failed"||summary.status==="failed"||Number(summary.failed)>0) return "failed";
    if(summary.verdict==="aborted"||Number(summary.aborted)>0) return "cancelled";
    if(summary.verdict==="passed"||summary.status==="passed"||Number(summary.passed)>0) return "succeeded";
  }
  const report=selected.report;
  if(!report) return "unknown";
  if("cases" in report) {
    const verdict=report.workflow?.verdict??report.suite?.verdict;
    if(verdict) return verdict==="passed"?"succeeded":verdict==="aborted"?"cancelled":verdict==="failed"?"failed":"unknown";
    return report.moduleStopped?"cancelled":report.failed?"failed":report.passed?"succeeded":"unknown";
  }
  if("run" in report) return report.run.failed?"failed":report.run.passed?"succeeded":"unknown";
  return "unknown";
}

interface RunOptions {location:string;agent?:string;env?:string;target:string;intent?:string}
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
  const withHost=async(fn:(host:McpExecutionHost,p:McpProjectRead)=>Promise<void>)=>{
    const p=await project();
    const host=createMcpExecutionHost({source,privateRoot,secretStore:deps.secretStore,
      credentialPrivateRoot:deps.credentialPrivateRoot,networkPrivateRoot:deps.networkPrivateRoot});
    try {await fn(host,p);} finally {await host.close();}
  };
  const finish=(data:Record<string,unknown>,status:CliResult["status"])=>{
    params.output(data);
    machine?.set({status,data,safeToRetry:false});params.status(codeOf[status]);
  };
  const show=async(p:McpProjectRead,view:McpRun,probe=signal)=>{
    if(view.projectId!==p.projectId) throw new Error("project-scope-mismatch");
    const data={...view,projectRef:identity(p)};
    if(view.state!=="ended") return finish(data,view.state==="unknown"?"unknown":"accepted");
    try {
      const selected=await source.getReport(view.runId,{},probe,p.projectId);
      if(identity(selected.project)!==identity(p)) throw new Error("project-scope-mismatch");
      finish({...data,reportId:view.reportId??selected.reportId},conclusion(selected));
    } catch { probe.throwIfAborted();finish(data,"unknown"); }
  };
  const prepare=async(host:McpExecutionHost,p:McpProjectRead,o:RunOptions,kind?:string)=>{
    if(o.location!=="agent" && o.location!=="local" || Boolean(o.agent)!==(o.location==="agent"))
      throw new CliInputError("invalid_location","本机请用 --location local，代理请同时指定 --location agent 和 --agent。");
    const target=resolveTarget(source,p,o.target);
    if(kind && target.kind!==kind) throw new Error("target-unavailable");
    let environmentId=o.env;
    if(o.env!==undefined){
      const item=Array.from(catalog(source,p,{kind:"environments"})).find(row=>row.assetRef===o.env||row.id===o.env);
      if(!item) throw new Error("mcp-environment-unavailable");
      environmentId=item.id;
    }
    const input:McpPrepareInput={projectId:p.projectId,expectedRevision:p.revision,target,environmentId,
      location:o.agent?{kind:"agent",agentId:o.agent}:{kind:"local"}};
    const summary=await host.prepare(input,signal);
    const ticketId=store(p).issue({targetRef:o.target,revision:p.revision,location:summary.location,
      environmentId,expires:Date.parse(summary.expiresAt),binding:fixedBinding(summary)});
    return {ticketId,summary};
  };
  const start=async(host:McpExecutionHost,p:McpProjectRead,ticketId:string,intent:string,existing?:string)=>{
    const tickets=store(p),record=tickets.read(ticketId,intent);
    const {cfg}=record;
    const projectRef=identity(p);
    if(record.intent) {
      machine?.started({ticketId,intentId:intent,projectRef});
      return show(p,await source.getRun("intent:"+intent,signal,p.projectId));
    }
    if(cfg.revision!==p.revision) throw new Error("target-unavailable");
    let live=existing;
    if(!live){
      const target=resolveTarget(source,p,cfg.targetRef);
      const summary=await host.prepare({projectId:p.projectId,expectedRevision:cfg.revision,location:cfg.location,
        target,environmentId:cfg.environmentId},signal);
      if(fixedBinding(summary)!==cfg.binding) throw new CliInputError("binding_changed","执行输入或策略已有变化，请重新准备并核对。");
      live=summary.ticketId;
    }
    signal.throwIfAborted();
    tickets.claim(ticketId,intent,live);
    machine?.started({ticketId,intentId:intent,projectRef});
    const run=await host.start({ticketId:live,intentId:intent,projectId:p.projectId},signal);
    machine?.started({ticketId,intentId:intent,projectRef,runId:run.runId});
    if(run.location.kind==="agent") return finish({...run,projectRef,ticketId,intentId:intent},
      "accepted");
    tickets.attach(ticketId,run.runId);
    try{
      let requested=false;
      for(;;){
        if(!requested && (signal.aborted || tickets.stopped(ticketId))){
          requested=true;
          await host.cancel(run.runId,new AbortController().signal,p.projectId);
        }
        const view=await source.getRun(run.runId,requested?new AbortController().signal:signal,p.projectId);
        if(view.state==="ended"||view.state==="unknown")return show(p,view,requested?new AbortController().signal:signal);
        await sleep(150);
      }
    }finally{tickets.detach(ticketId);}
  };
  const targetOptions=(c:Command)=>c.requiredOption("--location <kind>","local 或 agent")
    .option("--agent <id>","当前项目授权代理").option("--env <ref>","环境引用");
  targetOptions(runs.command("prepare").requiredOption("--target <ref>")).action(opts=>withHost(async(host,p)=>{
    const {ticketId,summary}=await prepare(host,p,opts);
    const {runId:_,...details}=summary;
    params.output({...details,projectRef:identity(p),targetRef:opts.target,ticketId,state:"prepared"});
  }));
  runs.command("discard").requiredOption("--ticket <id>").action(async opts=>{
    const p=await project();store(p).discard(opts.ticket);params.output({projectRef:identity(p),state:"discarded",ticketId:opts.ticket});
  });
  runs.command("start").requiredOption("--ticket <id>").requiredOption("--intent <id>").action(o=>
    withHost((host,p)=>start(host,p,o.ticket,o.intent)));
  for(const [noun,kind] of [["cases","debug"],["workflows","workflow"],["suites","suite"]] as const) {
    for(const action of ["preview","run"]){
      const cmd=targetOptions(groups.get(noun)!.command(action).argument("<targetRef>"));
      if(action==="run") cmd.option("--intent <id>");
      cmd.action((targetRef,opts)=>withHost(async(host,p)=>{
        const {summary,ticketId}=await prepare(host,p,{...opts,target:targetRef},kind);
        if(action==="run") return start(host,p,ticketId,opts.intent??randomUUID(),summary.ticketId);
        const {runId:_,...details}=summary;
        params.output({...details,targetRef,ticketId,projectRef:identity(p),state:"prepared"});
      }));
    }
  }
  runs.command("wait").argument("<runId>").option("--timeout-ms <ms>","等待上限",Number,300000).action(async(id,o)=>{
    if(!Number.isSafeInteger(o.timeoutMs)||o.timeoutMs<1) throw new Error("invalid-timeout");
    if(o.timeoutMs>2147483647)throw new Error("invalid-timeout");
    const p=await project(),timer=AbortSignal.timeout(o.timeoutMs),probe=AbortSignal.any([timer,signal]);
    let view:McpRun|undefined;
    try{
      for(;;){
        view=await source.getRun(id,probe,p.projectId);
        probe.throwIfAborted();
        if(view.state==="ended"||view.state==="unknown") return await show(p,view,probe);
        await sleep(1000,undefined,{signal:probe});
      }
    }catch(e){
      if(!timer.aborted)throw e;
      return finish({projectRef:identity(p),runId:id,...view},"timeout");
    }
  });
  runs.command("cancel").argument("<runId>").action(id=>withHost(async(host,p)=>{
    const view=await source.getRun(id,signal,p.projectId);
    if(view.state==="ended") return params.output({projectRef:identity(p),...view,cancellation:"already-ended"});
    if(view.location?.kind==="local"){
      if(!store(p).cancel(view.runId)) throw new CliInputError("no_live_owner","没有可接收停止请求的本机执行进程。");
    } else await host.cancel(id,signal,p.projectId);
    finish({projectRef:identity(p),...view,cancellation:"requested"},"accepted");
  }));
}
