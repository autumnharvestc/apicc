/** Independent Node client. Its only dependencies are Node built-ins and versioned public operations. */
import {spawn} from "node:child_process";
import {isAbsolute,join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {setTimeout as pause} from "node:timers/promises";

export const schemaVersion=1;
export type ProjectRef=`project:${string}`;
export type TargetRef=`target:${string}`;
export type Location={kind:"local"}|{kind:"agent";agentId:string};
export type Page<T>={items:T[];projectRef?:ProjectRef;next?:string;nextCursor?:string;revision?:string;diagnostics?:unknown[]};
export type PageArgs={limit?:number;cursor?:string};
export type Project={projectId:string;projectRef:ProjectRef;groupId:string;workspaceId:string;name:string};
export type Asset={name:string;kind:string;id:string;assetRef:string;targetRef?:TargetRef;method?:string;path?:string;directory?:string[];
  apiId?:string;collectionId?:string;folderIds?:string[];scope?:string;
  locator?:{apiId:string;collectionId:string;folderIds:string[];caseId:string;scope:string};apiName?:string;tags?:string[];status?:string};
export type Proposal={proposalId:string;status:string;revision:string;currentRevision:string;changes:unknown[]};
export type WorkflowInputs=Record<string,unknown>;
export type PlanOptions={inputs?:WorkflowInputs;maxConcurrency?:number;timeoutMs?:number;datasetId?:string};
export type PlanPreview={
  projectRef:ProjectRef;kind:"workflow"|"suite";location:Location;environmentId:string|null;
  requiresApproval:boolean;approval?:string;revision:string;nodes:number;items:unknown[];
  plannedExecutions?:number;outerRows?:number;failFast?:boolean;
  entries?:ReadonlyArray<{id:string;rows:readonly number[];plannedExecutions:number}>;
  maxConcurrency?:number;timeoutMs?:number;inputNames?:string[];
};
export type Target={options?:PlanOptions;draftApproval?:string;expectedRevision?:string;targetRef:TargetRef;environmentId?:string;location:Location};
export type Prepared={
  ticketId:string;expiresAt:string;environmentId?:string|null;definitionRevision:string;location:Location;
  environmentSource?:"none"|"inner"|"outer"|"both";destination?:string;
  usesDraft?:boolean;
  requestSelection?:"case-override"|"definition";dataRows?:number|null;
};
export type Run={
  runId:string;jobId?:string;runRef?:string;reportId?:string;
  state:"unknown"|"queued"|"preparing"|"running"|"ended";reportState?:string;location?:Location;
  name?:string;nameSource?:"current-project"|"archive";actor?:string;kind?:string;verdict?:string;
  startedAt?:string|number;finishedAt?:string|number;submittedAt?:string;retentionUntil?:string;
  definitionRevision?:string;currentDefinitionRevision?:string;snapshotId?:string;
  manifestHash?:string;currentManifestHash?:string;
};
export type CollectionScope={scopeRef:string;expectedRevision?:string;recursive:boolean;environmentId?:string;location:Location};
export type CollectionItem={targetRef:TargetRef;name:string;apiName?:string;scope?:string;dataRows?:number|null};
export type CollectionPreview={projectRef:ProjectRef;status:"prepared"|"preview"|"invalid"|"empty";ticketId?:string;binding?:string;
  revision:string;environmentId?:string|null;location:Location;items:CollectionItem[];applicable?:number;plannedRows?:number|null;
  invalidCount?:number;invalid?:(CollectionItem&{reason:string})[];skippedCount?:number;
  skipped?:(string|(CollectionItem&{reason:string}))[];changed?:string[];requiresConfirmation?:boolean};
export type StressSelection={planRef:string;version?:string;mode:"trial"|"formal";environmentId?:string;workerCount?:number;
  timeoutMs?:number;location:{kind:"local"}|{kind:"agent";agentId:string;peerAgentIds?:string[]}};
export type StressPreview={runId:string;previewId:string;confirmation:string;[field:string]:unknown};
export type RestoreApproval={version:string;objectRef?:string;revision:string;confirmation:string};
export type VersionQuery={version?:string;actor?:string;source?:string;objectRef?:string;from?:string;to?:string;offset?:number;limit?:number};
export type OffsetPage<T>={items:T[];total:number;nextOffset?:number};
export type ReportSection="summary"|"rows"|"nodes"|"failures"|"evidence";
export type Filter=PageArgs&{kind?:string;method?:string;tag?:string;path?:string;status?:string;directory?:string;executable?:true;name?:string};
export interface Request {name:string;arguments:Record<string,unknown>; projectRef?:ProjectRef; signal?:AbortSignal}
export interface Receipt {schemaVersion:number;data?:unknown;status?:string;error?:{code:string;message:string};safeToRetry?:boolean}
export type Transport=(req:Request)=>Promise<Receipt>;
export class PlatformError extends Error {
  constructor(readonly code:string,message:string,readonly safeToRetry=false,readonly receipt?:Receipt){super(message);this.name="PlatformError";}
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==="object"&&!Array.isArray(value);}
// CLI and MCP retain the short job ID for older consumers. Use the same
// project-bound reference as list/get/reconcile, including after reconnect.
function accepted(run:Run):Run {
  if(!run.runId||!run.state) invalid();
  if(run.runRef===undefined) return run;
  const reference=typeof run.runRef==="string" &&
    /^report:([1-9]\d{0,18})\.([1-9]\d{0,18})\.([1-9]\d{0,18})\.[A-Za-z0-9_-]{43}$/.exec(run.runRef);
  if(!reference || reference[1]!==run.runId ||
    (run.location?.kind==="agent" && run.location.agentId!==reference[3])) invalid();
  return {...run,jobId:run.runId,runId:run.runRef};
}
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
      let closed=false;
      const call=<T=Record<string,unknown>>(name:string,args:Record<string,unknown>={},signal?:AbortSignal)=>{
        if(closed) return Promise.reject(new PlatformError("project_closed","The project client is closed. Select the project again."));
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
        /** Stop new calls on this handle only. Preserve in-flight receipts and the shared transport. */
        close(){closed=true;},
        list:async(filter:Filter={},signal?:AbortSignal)=>page(await call<Page<Asset>>("list-assets",{...filter},signal)),
        asset:(assetRef:string,signal?:AbortSignal)=>call<{revision:string;data?:unknown;asset?:Asset}&Record<string,unknown>>("get-asset",{assetRef},signal),
        agents:async(filter:PageArgs={},signal?:AbortSignal)=>page(await call<Page<{id:string;name:string;status:string;executable:boolean}>>("list-assets",{...filter,kind:"agents"},signal)),
        previewPlan:async(kind:"suite"|"workflow",{targetRef,location,environmentId,options,expectedRevision}:Target,signal?:AbortSignal)=>{
          const plan=await call<PlanPreview>(kind+"-preview",{...options,targetRef,location,environmentId},signal);
          if(expectedRevision!==undefined&&plan.revision!==expectedRevision)
            throw new PlatformError("revision_conflict","Project changed. Read the current definition and review again.");
          return plan;
        },
        prepare:async(input:Target,signal?:AbortSignal)=>{
          const prepared=await call<Prepared>("prepare-run",{...input},signal);
          if("state" in prepared && prepared.state==="approval-required")
            throw new PlatformError("draft_approval_required","Review the draft with previewPlan and send its approval.");
          if(!prepared.ticketId||!prepared.expiresAt||!prepared.definitionRevision) invalid();
          return prepared;
        },
        discard:(ticketId:string,signal?:AbortSignal)=>call("discard-run",{ticketId},signal),
        start:async(ticketId:string,intentId:string,signal?:AbortSignal)=>{
          return accepted(await call<Run>("start-run",{ticketId,intentId},signal));
        },
        /** CLI child processes have no shared memory. Supply the reviewed input again at start. */
        startWithInputs:async(ticketId:string,intentId:string,inputs:WorkflowInputs,signal?:AbortSignal)=>{
          return accepted(await call<Run>("start-run",{ticketId,intentId,inputs},signal));
        },
        runs:async(filter:PageArgs&{name?:string;kind?:string;actor?:string;state?:string;verdict?:string;location?:string;agent?:string;from?:string;to?:string}={} ,signal?:AbortSignal)=>page(await call<Page<Run>>("list-runs",{...filter},signal)),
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
              if(run.state==="unknown"||(run.state==="ended"&&run.reportState!=="pending"))return run;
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
        apply:(proposalId:string,confirmation:string,signal?:AbortSignal)=>call<Proposal>("changes-apply",{proposalId,confirmation},signal),
        proposal:(proposalId:string,signal?:AbortSignal)=>call<Proposal>("changes-get",{proposalId},signal),
        collection:Object.freeze({
          preview:(scope:CollectionScope,signal?:AbortSignal)=>call<CollectionPreview>("collection-preview",{...scope},signal),
          async prepareItem(plan:CollectionPreview,index:number,signal?:AbortSignal){
            if(plan.projectRef!==projectRef)throw new PlatformError("conflicting_project","Select a preview owned by this project.");
            const item=plan.items[index];
            if((plan.status!=="preview"&&plan.status!=="prepared")||plan.invalidCount||!Number.isInteger(index)||!item||!plan.revision)
              throw new PlatformError("invalid_argument","Select a case from a valid fixed preview.");
            return call<Prepared>("prepare-run",{targetRef:item.targetRef,location:plan.location,expectedRevision:plan.revision,
              ...(plan.environmentId?{environmentId:plan.environmentId}:{})},signal);
          },
          execute:(ticketId:string,binding:string,intentId:string,signal?:AbortSignal)=>call("collection-execute",{ticketId,binding,intentId},signal),
          status:(ticketId:string,signal?:AbortSignal)=>call("collection-status",{ticketId},signal),
          discard:(ticketId:string,signal?:AbortSignal)=>call("collection-discard",{ticketId},signal),
          stop:(ticketId:string,signal?:AbortSignal)=>call("collection-stop",{ticketId},signal),
          failures:(runIds:string[],location:Location,environmentId?:string,signal?:AbortSignal)=>
            call<CollectionPreview|{status:"empty";skipped:string[]}>("rerun-preview",{runIds,location,environmentId},signal),
        }),
        versions:Object.freeze({
          list:(filter:VersionQuery={},signal?:AbortSignal)=>call<OffsetPage<{version:string;source:string;createdAt:string;checkpoint?:string}>>("revisions-list",{...filter},signal),
          diff:(version:string,toVersion?:string,signal?:AbortSignal)=>call("revisions-diff",{version,toVersion},signal),
          pin:(version:string,name:string,note?:string,signal?:AbortSignal)=>call("revisions-pin",{version,name,note},signal),
          unpin:(version:string,name:string,signal?:AbortSignal)=>call("revisions-unpin",{version,name},signal),
          preview:(version:string,objectRef?:string,signal?:AbortSignal)=>call<{approval:RestoreApproval;items:unknown[]}>("revisions-preview",{version,objectRef},signal),
          restore:(approval:RestoreApproval,signal?:AbortSignal)=>call("revisions-restore",{...approval},signal),
        }),
        stress:Object.freeze({
          plans:(filter:{limit?:number;offset?:number;name?:string}={},signal?:AbortSignal)=>call<OffsetPage<{planRef:string;version:string;name:string}>>("stress-plans-list",{...filter},signal),
          plan:(planRef:string,version?:string,signal?:AbortSignal)=>call("stress-plan-get",{planRef,version},signal),
          preview:(spec:StressSelection,signal?:AbortSignal)=>call<StressPreview>("stress-preview",{...spec},signal),
          approve:(previewId:string,confirmation:string,signal?:AbortSignal)=>call<{runId:string;approvalId:string}>("stress-approve",{previewId,confirmation},signal),
          start:(approvalId:string,signal?:AbortSignal)=>call("stress-start",{approvalId},signal),
          status:(runId:string,signal?:AbortSignal)=>call("stress-status",{runId},signal),
          stop:(runId:string,signal?:AbortSignal)=>call("stress-stop",{runId},signal),
          compare:(runId:string,baselineId:string,signal?:AbortSignal)=>call("stress-compare",{runId,baselineId},signal),
        }),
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
    if(r.name==="start-run"&&"inputs" in r.arguments)throw new PlatformError("invalid_argument","MCP uses the prepared input. Use start with the original ticket.");
    const result=await client.callTool({name:r.name,arguments:{...r.arguments,...(r.projectRef?{projectRef:r.projectRef}:{})}},undefined,{signal:r.signal});
    if(!object(result)||!object(result.structuredContent)) invalid();
    const body=result.structuredContent;
    if(body.schemaVersion!==schemaVersion)invalid();
    const data=body.data;
    if(result.isError){
      const problem=object(data)?data:{};
      const shortCode=(v:unknown):v is string=>typeof v==="string"&&/^[a-z][a-z0-9_-]{0,79}$/.test(v);
      const code=shortCode(problem.code)?problem.code:shortCode(problem.error)?problem.error:"tool_error";
      const message=typeof problem.message==="string"?problem.message:typeof problem.error==="string"?
        problem.error:"Operation failed. Check the original receipt.";
      throw new PlatformError(code,message,false,{schemaVersion,data});
    }
    if(!object(data))invalid();
    const page=object(body.completeness)?body.completeness:undefined;
    return {schemaVersion,
      data:{...data,...(page?.nextCursor?{nextCursor:page.nextCursor}:{}),...(body.revision?{revision:body.revision}:{})}};
  };
}

export type CliOptions={cli:string;node?:string;timeoutMs?:number;allowWrite?:boolean;allowRun?:boolean;allowAi?:boolean;allowStress?:boolean}
  &({workspace:string;onlineProfile?:never}|{workspace?:never;onlineProfile:string});
function value(v:unknown){
  if(typeof v!=="string"||v.startsWith("-")||!v)throw new PlatformError("invalid_argument","Missing or invalid argument");
  return v;
}
export function cliTransport(options:CliOptions):Transport{
  if(!isAbsolute(options.cli)||options.node&&!isAbsolute(options.node)||Boolean(options.workspace)===Boolean(options.onlineProfile)) throw new TypeError("Explicit CLI path and one source required");
  const scope=options.workspace?["--workspace",resolve(options.workspace)]:["--online-profile",options.onlineProfile!];
  const {cli,node,allowWrite,allowRun,allowAi,allowStress,timeoutMs}=options;
  return async r=>{
    const a=r.arguments;
    const args=[cli,"--output","json",...scope,...(r.projectRef?["--project",r.projectRef]:[])];
    const flags=(keys:string[])=>{
      for(const key of keys)if(a[key]!==undefined){
        args.push("--"+key);
        if(a[key]!==true) args.push(value(String(a[key])));
      }
    };
    if(!allowRun&&["prepare-run","start-run","cancel-run","discard-run"].includes(r.name))
      throw new PlatformError("run_disabled","Enable allowRun explicitly for this transport.");
    let tmp:string|undefined;
    async function privateInput(flag:string,payload:unknown){
      tmp=await mkdtemp(join(tmpdir(),"apicc-invocation-"));
      const path=join(tmp,"input.json");
      await writeFile(path,JSON.stringify(payload),{flag:"wx",mode:0o600});
      args.push(flag,path);
    }
    try {
      switch(r.name){
        case "list-assets": args.push(r.projectRef?"assets":"projects","list");flags(["kind","method","name","tag","path","status","directory","executable","limit","cursor"]);break;
        case "get-asset":args.push("assets","get",value(a.assetRef));break;
        case "prepare-run":{
          if(!object(a.location))invalid();
          args.push("runs","prepare","--target",value(a.targetRef),"--location",value(a.location.kind));
          if(a.location.kind==="agent")args.push("--agent",value(a.location.agentId));
          if(a.expectedRevision!==undefined)args.push("--revision",value(a.expectedRevision));
          if(a.environmentId!==undefined)args.push("--env",value(a.environmentId));
          if(a.draftApproval!==undefined)args.push("--approve-draft",value(a.draftApproval));
          if(a.options!==undefined){
            if(!object(a.options)||Object.keys(a.options).some(k=>!["inputs","maxConcurrency","timeoutMs","datasetId"].includes(k)))invalid();
            const {inputs,maxConcurrency,timeoutMs,datasetId}=a.options;
            if(inputs!==undefined)await privateInput("--inputs-file",inputs);
            if(maxConcurrency!==undefined)args.push("--concurrency",value(String(maxConcurrency)));
            if(timeoutMs!==undefined)args.push("--timeout-ms",value(String(timeoutMs)));
            if(datasetId!==undefined)args.push("--dataset",value(datasetId));
          }
          break;
        }
        case "discard-run":args.push("runs","discard","--ticket",value(a.ticketId));break;
        case "start-run":
          args.push("runs","start","--ticket",value(a.ticketId),"--intent",value(a.intentId));
          if(a.inputs!==undefined)await privateInput("--inputs-file",a.inputs);
          break;
        case "list-runs":args.push("runs","list");flags(["limit","cursor","name","kind","actor","state","verdict","location","agent","from","to"]);break;
        case "get-run":case "cancel-run":args.push("runs",r.name==="get-run"?"get":"cancel",value(a.runId));break;
        case "get-report":args.push("reports","get",value(a.runId));flags(["section","cursor","limit"]);break;
        default:{
          args.push("operations","call",value(r.name));
          await privateInput("--input-file",a);
          args.push("--access",["read",...(allowWrite?["write"]:[]),...(allowRun?["run"]:[]),...(allowStress?["stress"]:[])].join(","));
          if(allowWrite||allowStress||allowAi||allowRun)args.push("--confirm");
          if(allowAi)args.push("--allow-ai");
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
