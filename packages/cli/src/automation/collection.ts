import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {z} from "zod";
import {prepareTestData,resolveExecutionEnvironment,selectEffectiveCases,TestDataError} from "@apitern/core";
import {ExecutionLocationSchema} from "@apitern/execution/contract";
import {createMcpCollectionHost,createMcpExecutionHost,type McpExecutionHost} from "../mcp/execution.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {localRun,localRunList} from "../mcp/retainedRuns.js";
import type {McpRun} from "../mcp/source.js";
import {catalog,catalogTarget,targetCatalog,apis,caseId,selectionFacts,type CatalogItem} from "./catalog.js";
import {projectReference} from "./scope.js";
import {fixedBinding,reservations} from "./reservations.js";
import {conclusion,expiredLocalReceipt,resultStatus} from "./runCommands.js";
import {runTargetKey} from "./runQuery.js";
import type {Operation,OperationContext as Ctx} from "./operations.js";

const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ref=z.string().min(1).max(512);
const selection={environmentId:ref.optional(),location:ExecutionLocationSchema};
const ticket=z.object({ticketId:z.string().uuid()});
const cliBatch=(ctx:Ctx)=>{
  const cap=executionCapabilityFor(ctx.source);
  return reservations(ctx.privateRoot,JSON.stringify(["collection-1",projectReference(ctx.source,ctx.project),
    ctx.project.snapshot.project.id,cap.kind==="online"?cap.generation:null]));
};
function hostOptions(c:Ctx){
  return {source:c.source,privateRoot:c.privateRoot,secretStore:c.secretStore,
    credentialPrivateRoot:c.credentialPrivateRoot,networkPrivateRoot:c.networkPrivateRoot};
}
type Selection={environmentId?:string;location:z.infer<typeof ExecutionLocationSchema>};
function targets(c:Ctx,options:Selection & {scopeRef:string;recursive:boolean}){
  const {source,project}=c;
  const entries=[...catalog(source,project)];
  const entire=options.scopeRef===projectReference(source,project);
  const scope=entries.find(r=>r.assetRef===options.scopeRef&&(r.kind==="folders"||r.kind==="collections"));
  if(!entire&&(!scope?.collectionId||!scope.folderIds))throw Error("target-unavailable");
  if(options.environmentId&&!project.snapshot.project.environments.some(e=>e.id===options.environmentId))
    throw Error("mcp-environment-unavailable");
  const parent=scope?.folderIds??[];
  const index=new Map(entries.map(item=>[item.assetId,item]));
  const result:CatalogItem[]=[],skipped:Record<string,unknown>[]=[];
  for(const {api,locator} of apis(project)){
    if((!entire&&locator.collectionId!==scope?.collectionId)||!parent.every((id,n)=>locator.folderIds[n]===id)
      || !options.recursive&&locator.folderIds.length!==parent.length)continue;
    const chain=resolveExecutionEnvironment(project.snapshot.project,locator.collectionId,options.environmentId).chain;
    const effective=new Set(selectEffectiveCases(api.cases,chain));
    for(const test of api.cases){
      const row=index.get(caseId(locator.apiId,test.id,test.scope));
      if(!row?.targetRef)throw Error("target-unavailable");
      if(!effective.has(test)){
        skipped.push({name:row.name,apiName:row.apiName,targetRef:row.targetRef,scope:test.scope,
          reason:chain.includes(test.scope)||test.scope==="base"?"overridden":"environment"});
        continue;
      }
      result.push(row);
    }
  }
  return {result,skipped};
}
function targetIndex(rows:Iterable<CatalogItem>) {
  const entries=new Map<string,CatalogItem>();
  for(const row of rows){
    if(!row.targetRef||entries.has(row.targetRef))throw Error("target-unavailable");
    entries.set(row.targetRef,row);
  }
  return (ref:string)=>{
    const row=entries.get(ref);
    if(!row)throw Error("target-unavailable");
    return row;
  };
}
const prepare=(host:McpExecutionHost,c:Ctx,args:Selection,row:CatalogItem)=>host.prepare({
  projectId:c.project.projectId,groupId:c.project.groupId,expectedRevision:c.project.revision,target:catalogTarget(c.project,row),
  location:args.location,environmentId:args.environmentId},c.signal);
async function plan(c:Ctx,input:Selection,rows:CatalogItem[],scopeRef:string){
  if(rows.length>500||!rows.length)throw Error(rows.length?"collection-too-large":"collection-empty");
  const {source,project,signal}=c,projectRef=projectReference(source,project);
  const entry=targetIndex(rows);
  const info={projectRef,revision:project.revision,scopeRef,location:input.location,environmentId:input.environmentId??null};
  type Item={targetRef:string;name:string;apiName?:string;scope?:string}&ReturnType<typeof selectionFacts>;
  const display:Item[]=[],invalid:(Item&{reason:string})[]=[];
  for(const r of rows){
    signal.throwIfAborted();
    const target=catalogTarget(project,r);
    const facts=selectionFacts(project,{projectId:project.projectId,groupId:project.groupId,target,...input});
    const row={targetRef:r.targetRef!,name:r.name,apiName:r.apiName,scope:r.locator?.scope,...facts};
    if(facts.dataDriver==="dataset"&&target.kind==="debug"){
      // Only embedded data here. A path must be resolved by the execution host with its own material bindings.
      try{
        const data=await prepareTestData(project.snapshot,[{locator:target.invocation.case}],{workspaceRoot:process.cwd()});
        if(data.sources.some(source=>source.diagnostics.length)){
          invalid.push({...row,reason:"test-data-unavailable"});
          continue;
        }
      }catch(error){
        if(!(error instanceof TestDataError))throw error;
        invalid.push({...row,reason:"test-data-unavailable"});
        continue;
      }
    }
    display.push(row);
  }
  const rejected=()=>({...info,items:display.filter(row=>!invalid.some(i=>i.targetRef===row.targetRef)),status:"invalid" as const,
    invalid,invalidCount:invalid.length});
  if(invalid.length)return rejected();
  if(c.remote){
    if(input.location.kind!=="agent")throw Error("operation-forbidden");
    // Each remotely submitted job requires its own gateway approval. Never substitute a bulk authority.
    return {...info,items:display,status:"preview",binding:digest([info,display]),next:"prepare-run",approval:"per-target",invalid,invalidCount:0};
  }
  let expires=Date.now()+300000;
  const {host,finishChecks}=await createMcpCollectionHost(hostOptions(c),project,signal),items=[];
  try{
    for(const row of display){
      let summary;
      try{summary=await prepare(host,c,input,entry(row.targetRef));}
      catch(error){
        signal.throwIfAborted();
        const reason=error instanceof Error?error.message:"";
        if(!["mcp-local-test-data-material-unavailable","mcp-attachment-unavailable","mcp-local-input-material-unavailable",
            "mcp-local-credential-material-unavailable"].includes(reason))throw error;
        invalid.push({...row,reason});
        continue;
      }
      expires=Math.min(expires,Date.parse(summary.expiresAt));
      items.push({...row,binding:fixedBinding(summary),destination:summary.destination,requestSelection:summary.requestSelection,
        dataRows:summary.dataRows??row.dataRows,
        environmentId:summary.environmentId,policyVersion:summary.policyVersion,executionProfile:summary.executionProfile});
      await host.discard?.(summary.ticketId,project.projectId,signal,project.groupId);
    }
    await finishChecks();
    if(invalid.length)return rejected();
    const fixed=items.map(({targetRef,binding})=>({targetRef,binding}));
    const binding=digest([info,fixed]);
    if(expires<=Date.now())throw Error("collection-expired");
    const ticketId=cliBatch(c).issue({targetRef:scopeRef,targets:fixed,location:input.location,
      environmentId:input.environmentId,revision:project.revision,binding,expires});
    return {...info,items,ticketId,binding,expiresAt:new Date(expires).toISOString(),status:"prepared",invalid,invalidCount:0};
  }finally{await host.close();}
}
// Read only the authorized project's private partition. A missing entry may be a
// legacy directory archive, which still needs the source's separate owner check.
async function localReceipts(c:Ctx) {
  if(c.remote||c.source.identity.kind!=="local")return;
  const {source,signal}=c,capability=executionCapabilityFor(source);
  if(capability.kind!=="local"||!capability.collection?.available())return;
  const collection=capability.collection;
  const read=async()=>{
    const current=await source.readProject(c.project.projectId,signal,c.project.groupId);
    if(!collection.available()||current.preferenceKey!==c.project.preferenceKey
      ||projectReference(source,current)!==projectReference(source,c.project)
      ||current.snapshot.project.id!==c.project.snapshot.project.id)throw Error("project-scope-mismatch");
    return current;
  };
  const project=await read();
  const rows=new Map<string,McpRun>();
  try{for(const run of localRunList(source,project))rows.set(run.runId,run);}
  catch{signal.throwIfAborted();} // A malformed unrelated row must not prevent exact lookup.
  return {
    lookup(id:string) {
      signal.throwIfAborted();
      const run=rows.get(id);
      if(!run)return localRun(source,project,id,signal);
      return {run,async report(){
        const current=localRun(source,project,run.runId,signal);
        if(!current)throw Error("report-unavailable");
        return current.report();
      }};
    },
    async verify(){if((await read()).revision!==project.revision)throw Error("collection-changed");},
  };
}
async function readResult(c:Ctx,runId:string,local?:ReturnType<typeof localRun>) {
  const run=local?.run??await c.source.getRun(runId,c.signal,c.project.projectId,c.project.groupId);
  if(run.projectId!==c.project.projectId)throw Error("project-scope-mismatch");
  if(run.state==="ended"&&run.verdict==="cancelled")return {runId:run.runId,reportId:run.reportId,reportState:run.reportState,status:"cancelled"};
  if(run.state!=="ended"||run.reportState==="pending")return {runId:run.runId,status:run.state==="unknown"?"unknown":"accepted"};
  if(run.location?.kind==="local" && (run.reportState==="expired" || run.reportState==="not-retained")) {
    return {runId:run.runId,reportId:run.reportId,reportState:run.reportState,status:resultStatus(run.verdict)};
  }
  let report;
  try{report=local?await local.report():await c.source.getReport(run.runId,{},c.signal,c.project.projectId,c.project.groupId);}
  catch(error){
    const fresh=await expiredLocalReceipt(c.source,c.project,run,error,c.signal);
    if(!fresh)throw error;
    return {runId:fresh.runId,reportId:fresh.reportId,reportState:fresh.reportState,status:resultStatus(fresh.verdict)};
  }
  if(projectReference(c.source,report.project)!==projectReference(c.source,c.project))throw Error("project-scope-mismatch");
  return {runId:run.runId,reportId:report.reportId,reportState:run.reportState,status:conclusion(report,run.verdict)};
}
async function view(c:Ctx,id:string){
  const record=cliBatch(c).batch(id);
  const receipts=record.children.length?await localReceipts(c):undefined;
  const items=[];
  for(const {runId,index} of record.children){
    const targetRef=record.cfg.targets![index]!.targetRef;
    try{items.push({targetRef,...await readResult(c,runId,receipts?.lookup(runId))});}
    catch{c.signal.throwIfAborted();items.push({targetRef,runId,status:record.active&&runId.startsWith("intent:")?"accepted":"unknown"});}
  }
  await receipts?.verify();
  const remaining=record.cfg.targets!.length-items.length;
  const status=!record.intent?(record.cfg.expires<=Date.now()?"expired":"prepared"):
    items.some(r=>r.status==="unknown")?"unknown":items.some(r=>r.status==="accepted")||record.active?"accepted":
    (record.cancel&&remaining>0)||items.some(r=>r.status==="cancelled")?"cancelled":remaining?"unknown":
    items.some(r=>r.status!=="succeeded")?"failed":"succeeded";
  return {projectRef:projectReference(c.source,c.project),ticketId:id,items,status,remaining,cancellationRequested:record.cancel};
}
async function execute(c:Ctx,args:{ticketId:string;binding:string;intentId:string}){
  const {ticketId:id,binding,intentId}=args,store=cliBatch(c);
  const {cfg,intent}=store.read(id,intentId);
  if(cfg.binding!==binding||!cfg.targets)throw Error("confirmation-mismatch");
  if(intent)return view(c,id);
  if(cfg.revision!==c.project.revision)throw Error("collection-changed");
  const resolve=targetIndex(targetCatalog(c.source,c.project));
  const {host,finishChecks}=await createMcpCollectionHost(hostOptions(c),c.project,c.signal);
  let attached=false,heartbeat:NodeJS.Timeout|undefined;
  try{
    // Validate the full fixed list before dispatching even the first child. Recheck bindings at use.
    for(const entry of cfg.targets){
      const live=await prepare(host,c,cfg,resolve(entry.targetRef));
      if(fixedBinding(live)!==entry.binding)throw Error("collection-changed");
      await host.discard?.(live.ticketId,c.project.projectId,c.signal,c.project.groupId);
    }
    await finishChecks();
    c.signal.throwIfAborted();
    store.claim(id,intentId,id);
    c.onDispatch?.({ticketId:id,intentId,projectRef:projectReference(c.source,c.project)});
    store.attach(id,id);attached=true;
    // File or credential providers can wait longer than the active record's
    // ten-second lease. Renew throughout dispatch, including pre-admission waits.
    const lease=new AbortController();
    const active={...c,signal:AbortSignal.any([c.signal,lease.signal])};
    heartbeat=setInterval(()=>{
      if(lease.signal.aborted)return;
      try{store.stopped(id);}catch(error){lease.abort(error);}
    },2500);
    heartbeat.unref();
    for(const [index,entry] of cfg.targets.entries()){
      if(store.stopped(id))break;
      const live=await prepare(host,active,cfg,resolve(entry.targetRef));
      if(fixedBinding(live)!==entry.binding)throw Error("collection-changed");
      if(store.stopped(id))break;
      const intent="batch-"+digest([id,intentId,index]).slice(0,48);
      // Stop can commit while a credential or agent authorization is pending.
      // Check cancel and insert the intent atomically before owned.begin or journal.admit.
      const cancelled=new Error("collection-stopped");
      let run;
      try {
        run=await host.start({ticketId:live.ticketId,intentId:intent,projectId:c.project.projectId,groupId:c.project.groupId},active.signal,
          ()=>{if(store.child(id,index,"intent:"+intent))throw cancelled;});
      } catch(error) {if(error===cancelled)break;throw error;}
      const stopped=store.child(id,index,run.runId);
      if(run.location.kind==="agent"){
        // An in-flight acceptance may have been invisible when the stop request was recorded.
        if(stopped)await host.cancel(run.runId,c.signal,c.project.projectId,c.project.groupId);
        continue;
      }
      const capability=executionCapabilityFor(c.source);
      let requested=false,poll=0;
      for(;;){
        if(!requested&&(store.stopped(id)||active.signal.aborted)){
          requested=true;
          await host.cancel(run.runId,new AbortController().signal,c.project.projectId,c.project.groupId);
        }
        const signal=requested?new AbortController().signal:active.signal;
        signal.throwIfAborted();
        // Most local cases settle by the first tick. For longer jobs keep the
        // source's regular scope/liveness checks and cancellation heartbeat.
        const owned=poll<2&&capability.kind==="local"&&capability.collection?.available()
          ?localRun(c.source,c.project,run.runId,signal)?.run:undefined;
        const state=owned??await c.source.getRun(run.runId,signal,c.project.projectId,c.project.groupId);
        if(state.state==="ended"||state.state==="unknown")break;
        await sleep(owned&&poll===0?10:100);
        poll++;
      }
    }
    lease.signal.throwIfAborted();
  }finally{
    clearInterval(heartbeat);
    try{if(attached)store.detach(id);}
    finally{await host.close();}
  }
  return view(c,id);
}
export const collectionOperations:Operation[]=[
  {name:"collection-preview",access:"read",description:"核对指定项目、模块或目录的版本、有效和无效用例、环境及执行位置",input:z.object({...selection,scopeRef:ref,recursive:z.boolean(),expectedRevision:ref.optional()}),
    async execute(ctx,args){
      if(args.expectedRevision!==undefined&&args.expectedRevision!==ctx.project.revision)throw Error("collection-changed");
      const {result,skipped}=targets(ctx,args);
      const details={skipped,skippedCount:skipped.length};
      if(!result.length)return {...details,status:"empty",projectRef:projectReference(ctx.source,ctx.project),scopeRef:args.scopeRef,
        revision:ctx.project.revision,environmentId:args.environmentId??null,location:args.location,items:[],plannedRows:0,applicable:0,invalid:[],invalidCount:0};
      const preview=await plan(ctx,args,result,args.scopeRef);
      const counts=preview.items.map(row=>row.dataRows);
      return {...preview,...details,applicable:preview.items.length,
        plannedRows:counts.some(n=>n==null)?null:counts.reduce<number>((n,count)=>n+(count??0),0)};
    }},
  {name:"rerun-preview",access:"read",description:"只选择本项目已失败且仍存在的目标，重核版本和参数后另行批准",input:z.object({...selection,runIds:z.array(ref).min(1).max(500)}),
    async execute(c,args){
      const current=new Map([...catalog(c.source,c.project,{executable:true})].map(r=>[runTargetKey(catalogTarget(c.project,r)),r]));
      const receipts=await localReceipts(c);
      const selected=new Set<CatalogItem>(),skipped:string[]=[],changed:string[]=[];
      for(const id of new Set<string>(args.runIds)){
        const local=receipts?.lookup(id);
        const view=local?.run??await c.source.getRun(id,c.signal,c.project.projectId,c.project.groupId);
        if(view.projectId!==c.project.projectId)throw Error("project-scope-mismatch");
        const target=view.targetKey&&current.get(view.targetKey);
        if(!target||view.state!=="ended"||(await readResult(c,id,local)).status!=="failed"){skipped.push(id);continue;}
        if(view.definitionRevision!==c.project.snapshot.definitionRevision)changed.push(id);
        selected.add(target);
      }
      await receipts?.verify();
      if(!selected.size)return {status:"empty",skipped,items:[]};
      return {...await plan(c,args,[...selected],"failures:"+digest(args.runIds)),changed,skipped,requiresConfirmation:true};
    }},
  {name:"collection-execute",access:"run",noRemote:true,description:"批准并提交已核对的固定清单",input:ticket.extend({intentId:ref,binding:ref}),execute},
  {name:"collection-status",access:"read",noRemote:true,description:"查询清单及各项报告",input:ticket,execute:(c,a)=>view(c,a.ticketId)},
  {name:"collection-discard",access:"run",noRemote:true,description:"放弃未提交的清单",input:ticket,async execute(c,a){cliBatch(c).discard(a.ticketId);return {status:"discarded"};}},
  {name:"collection-stop",access:"run",noRemote:true,description:"停止提交并取消本清单仍在执行的任务",input:ticket,
    async execute(c,a){
      const db=cliBatch(c),record=db.batch(a.ticketId);
      if(!record.intent)throw Error("confirmation-required");
      let requested=db.cancel(a.ticketId);
      const host=createMcpExecutionHost(hostOptions(c));
      try{
        if(record.cfg.location.kind==="agent")for(const row of db.batch(a.ticketId).children){
          if(requested&&row.runId.startsWith("intent:"))continue;
          const run=await c.source.getRun(row.runId,c.signal,c.project.projectId,c.project.groupId);
          if(run.state!=="ended"&&run.state!=="unknown"){
            await host.cancel(run.runId,c.signal,c.project.projectId,c.project.groupId);
            // Agent runs outlive the dispatching CLI. Persist the successful request separately from its outcome.
            if(!requested)db.recordAgentStop(a.ticketId);
            requested=true;
          }
        }
      }finally{await host.close();}
      return {...await view(c,a.ticketId),requested};
    }},
];
