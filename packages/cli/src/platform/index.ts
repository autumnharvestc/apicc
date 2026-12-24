/** Independent Node client. Its only dependencies are Node built-ins and versioned public operations. */
import {spawn} from "node:child_process";
import {isAbsolute,join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {setTimeout as pause} from "node:timers/promises";

export const schemaVersion=1;
export type ProjectRef=`project:${string}`;
export type TargetRef=`target:${string}`;
export type Location={kind:"local"}|{kind:"agent";agentId:string};
export type Page<T>={items:T[];nextCursor?:string;revision?:string;diagnostics?:unknown[]};
export type PageArgs={limit?:number;cursor?:string};
export type Project={projectId:string;projectRef:ProjectRef;groupId:string;workspaceId:string;name:string};
export type Asset={name:string;kind:string;id:string;assetRef:string;targetRef?:TargetRef;method?:string;path?:string;directory?:string[]};
export type Target={targetRef:TargetRef;environmentId?:string;location:Location};
export type Prepared={ticketId:string;expiresAt:string;environmentId?:string|null;definitionRevision:string;location:Location};
export type Run={runId:string;reportId?:string;state:"unknown"|"queued"|"preparing"|"running"|"ended";reportState?:string;location?:Location};
export type ReportSection="summary"|"rows"|"nodes"|"failures"|"evidence";
export type Filter=PageArgs&{kind?:string;method?:string;tag?:string;path?:string;status?:string;directory?:string;executable?:true;name?:string};
export interface Request {name:string;arguments:Record<string,unknown>; projectRef?:ProjectRef; signal?:AbortSignal}
export interface Receipt {schemaVersion:number;data?:unknown;status?:string;error?:{code:string;message:string};safeToRetry?:boolean}
export type Transport=(req:Request)=>Promise<Receipt>;
export class PlatformError extends Error {
  constructor(readonly code:string,message:string,readonly safeToRetry=false,readonly receipt?:Receipt){super(message);this.name="PlatformError";}
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==="object"&&!Array.isArray(value);}
function invalid():never{throw new PlatformError("invalid_receipt","Invalid platform receipt or protocol version");}
function requireRef(value:string){
  if(!/^project:[A-Za-z0-9_-]{43}$/.test(value))throw new PlatformError("invalid_project","Select a project from this source.");
}
export function createPlatform(transport:Transport) {
  async function request<T>(r:Request):Promise<T>{
    r.signal?.throwIfAborted();
    const receipt=await transport(r);
    if(!receipt||receipt.schemaVersion!==schemaVersion) invalid();
    if(receipt.error)throw new PlatformError(receipt.error.code,receipt.error.message,receipt.safeToRetry===true,receipt);
    if(receipt.status && receipt.status!=="succeeded" && receipt.status!=="accepted")
      throw new PlatformError(receipt.status,"Operation did not succeed. Inspect the original receipt.",false,receipt);
    if(!object(receipt.data)) invalid();
    if(r.projectRef && receipt.data.projectRef!==undefined && r.projectRef!==receipt.data.projectRef) invalid();
    return receipt.data as T;
  }
  function page<T>(value:Page<T>){if(!Array.isArray(value.items))invalid();return value;}
  return {
    async projects(filter:PageArgs&{name?:string}={},signal?:AbortSignal){
      const result=page(await request<Page<Project>>({name:"list-assets",arguments:{...filter},signal}));
      for(const p of result.items) requireRef(p.projectRef);
      return result;
    },
    project(projectRef:ProjectRef){
      requireRef(projectRef);
      const call=<T=Record<string,unknown>>(name:string,args:Record<string,unknown>={},signal?:AbortSignal)=>{
        if("projectRef" in args || "projectId" in args)throw new PlatformError("conflicting_project","Project selection is immutable.");
        return request<T>({name,arguments:args,projectRef,signal});
      };
      async function get(runId:string,signal?:AbortSignal){
        const value=await call<Run>("get-run",{runId},signal);
        if(!value.runId||!value.state) invalid();
        return value;
      }
      return Object.freeze({
        projectRef,
        list:async(filter:Filter={},signal?:AbortSignal)=>page(await call<Page<Asset>>("list-assets",{...filter},signal)),
        asset:(assetRef:string,signal?:AbortSignal)=>call("get-asset",{assetRef},signal),
        agents:async(filter:PageArgs={},signal?:AbortSignal)=>page(await call<Page<{id:string;name:string;status:string;executable:boolean}>>("list-assets",{...filter,kind:"agents"},signal)),
        prepare:async(input:Target,signal?:AbortSignal)=>{
          const prepared=await call<Prepared>("prepare-run",{...input},signal);
          if(!prepared.ticketId||!prepared.expiresAt||!prepared.definitionRevision) invalid();
          return prepared;
        },
        discard:(ticketId:string,signal?:AbortSignal)=>call("discard-run",{ticketId},signal),
        start:async(ticketId:string,intentId:string,signal?:AbortSignal)=>{
          const run=await call<Run>("start-run",{ticketId,intentId},signal);
          if(!run.runId||!run.state) invalid();
          return run;
        },
        runs:async(filter:PageArgs={},signal?:AbortSignal)=>page(await call<Page<Run>>("list-runs",{...filter},signal)),
        get, reconcile:(intentId:string,signal?:AbortSignal)=>get("intent:"+intentId,signal),
        cancel:(runId:string,signal?:AbortSignal)=>call("cancel-run",{runId},signal),
        async wait(runId:string,opts:{signal?:AbortSignal;timeoutMs?:number;intervalMs?:number}={}){
          const timeout=opts.timeoutMs??300000;
          if(!Number.isSafeInteger(timeout)||timeout<=0||timeout>2147483647) throw new RangeError("timeoutMs");
          if(opts.intervalMs!==undefined&&(!Number.isSafeInteger(opts.intervalMs)||opts.intervalMs<1))throw new RangeError("intervalMs");
          const deadline=Date.now()+timeout;
          const timer=AbortSignal.timeout(timeout);
          const signal=opts.signal?AbortSignal.any([timer,opts.signal]):timer;
          try {
            for(;;){
              const run=await get(runId,signal);
              if(run.state==="ended"||run.state==="unknown")return run;
              const left=deadline-Date.now();
              if(left<=0)break;
              await pause(Math.min(left,Math.max(opts.intervalMs??500,100)),undefined,{signal});
            }
          }catch(error){if(!timer.aborted)throw error;}
          throw new PlatformError("timeout","Wait timed out. Query the original run. Execution was not cancelled.");
        },
        report:(runId:string,section:ReportSection="summary",filter:PageArgs={},signal?:AbortSignal)=>
          call<Page<Record<string,unknown>>&{state:string;reportId:string}>("get-report",{...filter,runId,section},signal),
        preview:(revision:string,edits:readonly Record<string,unknown>[],signal?:AbortSignal)=>
          call<{proposalId:string;confirmation:string;changes:unknown[]}>("changes-preview",{revision,edits},signal),
        apply:(proposalId:string,confirmation:string,signal?:AbortSignal)=>call("changes-apply",{proposalId,confirmation},signal),
        proposal:(proposalId:string,signal?:AbortSignal)=>call("changes-get",{proposalId},signal),
        operation:call,
      });
    }
  };
}
export type Platform=ReturnType<typeof createPlatform>;
export type ProjectClient=ReturnType<Platform["project"]>;

/** Supply an already authenticated stdio or Streamable HTTP session. The caller owns its lifetime. */
export function mcpTransport(client:{callTool(args:{name:string;arguments:Record<string,unknown>},schema?:undefined,options?:{signal?:AbortSignal}):Promise<unknown>}):Transport{
  return async r=>{
    const result=await client.callTool({name:r.name,arguments:{...r.arguments,...(r.projectRef?{projectRef:r.projectRef}:{})}},undefined,{signal:r.signal});
    if(!object(result)||!object(result.structuredContent)) invalid();
    const body=result.structuredContent;
    if(body.schemaVersion!==schemaVersion)invalid();
    const data=body.data;
    if(result.isError){
      const message=object(data)&&typeof data.error==="string"?data.error:"Operation failed. Check the original receipt.";
      throw new PlatformError("tool_error",message,false,{schemaVersion,data});
    }
    if(!object(data))invalid();
    const page=object(body.completeness)?body.completeness:undefined;
    return {schemaVersion,
      data:{...data,...(page?.nextCursor?{nextCursor:page.nextCursor}:{}),...(body.revision?{revision:body.revision}:{})}};
  };
}

export type CliOptions={cli:string;node?:string;timeoutMs?:number;allowWrite?:boolean;allowStress?:boolean}
  &({workspace:string;onlineProfile?:never}|{workspace?:never;onlineProfile:string});
function value(v:unknown){
  if(typeof v!=="string"||v.startsWith("-")||!v)throw new PlatformError("invalid_argument","Missing or invalid argument");
  return v;
}
export function cliTransport(options:CliOptions):Transport{
  if(!isAbsolute(options.cli)||options.node&&!isAbsolute(options.node)||Boolean(options.workspace)===Boolean(options.onlineProfile)) throw new TypeError("Explicit CLI path and one source required");
  const scope=options.workspace?["--workspace",options.workspace]:["--online-profile",options.onlineProfile!];
  const {cli,node,allowWrite,allowStress,timeoutMs}=options;
  return async r=>{
    const a=r.arguments;
    const args=[cli,"--output","json",...scope,...(r.projectRef?["--project",r.projectRef]:[])];
    const flags=(keys:string[])=>{
      for(const key of keys)if(a[key]!==undefined){
        args.push("--"+key);
        if(a[key]!==true) args.push(value(String(a[key])));
      }
    };
    let tmp:string|undefined;
    try {
      switch(r.name){
        case "list-assets": args.push(r.projectRef?"assets":"projects","list");flags(["kind","method","name","tag","path","status","directory","executable","limit","cursor"]);break;
        case "get-asset":args.push("assets","get",value(a.assetRef));break;
        case "prepare-run":{
          if(!object(a.location))invalid();
          args.push("runs","prepare","--target",value(a.targetRef),"--location",value(a.location.kind));
          if(a.location.kind==="agent")args.push("--agent",value(a.location.agentId));
          if(a.environmentId!==undefined)args.push("--env",value(a.environmentId));
          break;
        }
        case "discard-run":args.push("runs","discard","--ticket",value(a.ticketId));break;
        case "start-run":args.push("runs","start","--ticket",value(a.ticketId),"--intent",value(a.intentId));break;
        case "list-runs":args.push("runs","list");flags(["limit","cursor"]);break;
        case "get-run":case "cancel-run":args.push("runs",r.name==="get-run"?"get":"cancel",value(a.runId));break;
        case "get-report":args.push("reports","get",value(a.runId));flags(["section","cursor","limit"]);break;
        default:{
          tmp=await mkdtemp(join(tmpdir(),"apicc-invocation-"));
          const path=join(tmp,"input.json");
          await writeFile(path,JSON.stringify(a),{flag:"wx",mode:0o600});
          args.push("operations","call",value(r.name),"--input-file",path);
          args.push("--access",["read",...(allowWrite?["write"]:[]),...(allowStress?["stress"]:[])].join(","));
          if(allowWrite||allowStress)args.push("--confirm");
          if(allowStress)args.push("--allow-stress");
        }
      }
      const timer=AbortSignal.timeout(timeoutMs??1800000);
      const signal=r.signal?AbortSignal.any([timer,r.signal]):timer;
      signal.throwIfAborted();
      return await new Promise<Receipt>((ok,fail)=>{
        const child=spawn(node??process.execPath,args,{stdio:["ignore","pipe","ignore"],windowsHide:true,signal});
        const chunks:Buffer[]=[];
        let bytes=0,interrupted=false;
        child.stdout.on("data",(chunk:Buffer)=>{
          bytes+=chunk.length;
          if(bytes>2*1024*1024){child.kill();}
          else chunks.push(chunk);
        });
        child.once("error",()=>{interrupted=true;});
        child.once("close",code=>{
          if(bytes>2*1024*1024)return fail(new PlatformError("output_budget","Output budget exceeded. Check the original receipt."));
          if(interrupted)return fail(new PlatformError("interrupted","CLI interrupted. Reconcile the original operation."));
          try{
            const receipt=JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if(!object(receipt)||code===null||receipt.exitCode!==code||receipt.schemaVersion!==schemaVersion)invalid();
            ok(receipt as unknown as Receipt);
          }catch{fail(new PlatformError("protocol_version","Invalid CLI receipt or version. Check the original operation."));}
        });
      });
    } finally {if(tmp)await rm(tmp,{recursive:true,force:true});}
  };
}
