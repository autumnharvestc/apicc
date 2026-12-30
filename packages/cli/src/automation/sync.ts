import {z} from "zod";
import {redactAiText} from "@apitern/core";
import {hash,SyncSourceSchema,SyncRevisionSchema,SyncHistoryEntrySchema,SyncReceiptSchema,SyncCandidateViewSchema,
  SyncDecisionsSchema,SyncCronRuleSchema,type SyncSource,type SyncReceipt} from "@apitern/core/sync";
import {SyncSourceSaveInputSchema,SyncCheckRequestSchema,SyncCheckAcceptedSchema,SyncCheckStatusSchema,
  SyncApplicationInputSchema,SyncRollbackRequestSchema} from "@apitern/execution/contract";
import {SyncBindingImpactSchema,SyncRollbackPreviewSchema} from "@apitern/execution/host/synchronization";
import {ExecutionHttpError} from "@apitern/execution/client";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {projectReference} from "./scope.js";
import {localSync,requireLocalBinding} from "./syncLocal.js";
import {SyncScheduleViewSchema,SyncPolicyViewSchema} from "./syncOnline.js";
import type {Operation,OperationContext} from "./operations.js";

const uuid=z.string().uuid(),digest=z.string().regex(/^[a-f0-9]{64}$/);
const selected={sourceId:uuid},rev={revision:z.string().min(1).max(256)},submitted={intentId:uuid};
const baseline={...rev,...submitted,expectedSourceRevision:SyncRevisionSchema};
const changes=SyncDecisionsSchema.shape.entries;
const sourceSummary=(s:SyncSource)=>({kind:s.kind,id:s.id,name:redactAiText(s.alias??s.kind),moduleId:s.moduleId,revision:s.revision,
  status:s.paused?"paused":"active",schedule:s.schedule.enabled,network:s.networkProfileRef?"profile":"default",
  authentication:s.kind==="git-ssh"?"ssh":s.authRef?"reference":"none"});

async function binding(ctx:OperationContext){
  const {source,project,signal}=ctx;
  const cap=executionCapabilityFor(source);await cap.authenticate(signal);
  const {workspaceId,groupId,projectId,revision}=project;
  const at={groupId,projectId},projectRef=projectReference(source,project),contract=project.snapshot.project.id;
  const local=cap.kind==="local"?await localSync(ctx,cap.root):undefined;
  const http=cap.kind==="online"?cap.projectRequest?.(projectId,signal):undefined;
  const root="workspaces/"+workspaceId+"/projects/"+projectId+"/sync";
  const expectedAssetVersion=project.binding.kind==="online"?project.binding.projectVersion:"0";
  const request:NonNullable<typeof http>=(method,path,data,schema)=>{
    if(!http)throw Error("sync-online-only");
    return http(method,root+path,data,schema);
  };
  const list=async()=>local?local.api.sources(at):request("GET","/sources",undefined,z.array(SyncSourceSchema));
  const get=async(id:string)=>{
    const item=(await list()).find(x=>x.id===id);
    if(!item||!project.snapshot.project.collections.some(c=>c.id===item.moduleId))throw Error("sync-source-unavailable");
    return item;
  };
  const assertFresh=(input:{revision:string})=>{if(input.revision!==revision)throw Error("sync-conflict");};
  const expected=(s:SyncSource,intentId:string)=>({formatVersion:1 as const,intentId,expectedSourceRevision:s.revision,expectedAssetVersion});
  function receipt(result:SyncReceipt,id:string,intentId:string){
    if(result.projectId!==contract||result.sourceId!==id||result.intentId!==intentId)throw Error("sync-scope");
    return {intentId,projectRef,status:result.status,historyId:result.historyId,sourceId:id,operationId:result.operationId,
      definitionRevision:result.afterStamp.definitionRevision,completedAtMs:result.completedAtMs};
  }
  const confirm=(values:unknown[])=>hash(["scoped-sync-v1",projectRef,revision,cap.kind==="online"?cap.generation:"local",...values]);
  const review=async(a:{sourceId:string;candidateId:string;entries?:z.infer<typeof changes>})=>{
    const src=await get(a.sourceId);
    const view=local?await local.api.candidate(at,a.candidateId):await request("GET","/candidates/"+a.candidateId,undefined,SyncCandidateViewSchema);
    const c=view.candidate;
    if(c.stamp.projectId!==contract||c.sourceId!==src.id||c.id!==a.candidateId)throw Error("sync-scope");
    const entries=[...a.entries??[]].sort((x,y)=>x.changeId.localeCompare(y.changeId));
    const map=new Map(c.changes.map(row=>[row.changeId,row]));
    if(new Set(entries.map(row=>row.changeId)).size!==entries.length || entries.some(row=>!map.has(row.changeId)))
      throw Error("sync-decisions");
    const decisions={formatVersion:1 as const,candidateDigest:c.candidateDigest,entries};
    const receipt={sourceId:src.id,candidateId:c.id,revision,entries,
      confirmation:confirm([src.revision,c.id,c.candidateDigest,entries])};
    const ready=view.applicable&&src.revision===c.stamp.sourceRevision&&!src.paused;
    return {src,decisions,ready,c,approval:receipt,reason:view.reasonCode};
  };
  const rollback=async(sourceId:string,historyId:string,intentId:string)=>{
    const source=await get(sourceId);
    const body={...expected(source,intentId),historyId,sourceId};
    const preview=local?await local.api.previewRollback(at,historyId):
      await request("POST","/rollbacks/preview",SyncRollbackRequestSchema.parse(body),SyncRollbackPreviewSchema);
    if(preview.sourceId!==sourceId||preview.historyId!==historyId||preview.stamp.projectId!==contract)throw Error("sync-scope");
    return {body,preview,approval:{sourceId,historyId,revision,confirmation:confirm([sourceId,historyId,preview.digest,source.revision])}};
  };
  return {revision,projectRef,contract,local,at,request,get,list,assertFresh,expected,expectedAssetVersion,review,rollback,receipt};
}
type Bound=Awaited<ReturnType<typeof binding>>;
function operation<T extends z.ZodObject>(name:string,description:string,access:"read"|"write",input:T,
  fn:(ctx:OperationContext,s:Bound,a:z.infer<T>)=>Promise<Record<string,unknown>>):Operation {
  return {name:"sync-"+name,description,input,access,async execute(ctx,a){
    const s=await binding(ctx);
    try {
      return {projectRef:s.projectRef,revision:s.revision,...await fn(ctx,s,a)};
    } catch(error) {
      const code=error instanceof ExecutionHttpError?error.code:error instanceof Error?error.message:undefined;
      if(name==="check"&&["SYNC_HTTP_STATUS","SYNC_NETWORK_FAILED","SYNC_CONNECT_TIMEOUT","SYNC_READ_FAILED","SYNC_GIT_READ_FAILED"].includes(code??""))
        throw Error("sync-source-read-failed");
      if(code==="SYNC_ROLLBACK_CURRENT_CHANGED"||code==="SYNC_ROLLBACK_STAMP_MISMATCH")throw Error("sync-rollback-conflict");
      if(code==="SYNC_PROTECTED_REFERENCE"||code==="SYNC_CROSS_SOURCE_OWNERSHIP")throw Error("sync-reference-conflict");
      throw error;
    }
  }};
}
export const syncOperations:Operation[]=[
  operation("sources","列出绑定的规范来源和状态，不显示地址或凭据。","read",z.object({}),
    async(_,s)=>({items:(await s.list()).map(sourceSummary)})),
  operation("configure","将 URL、Git HTTPS 或 SSH 声明绑定到当前模块。更新时核验原版本。本地需主机允许目标地址，带认证的 stdio 首次绑定请由主机预置或先用 CLI 配置。","write",
    z.object({...baseline,source:SyncSourceSchema}),async(ctx,s,a)=>{
      s.assertFresh(a);
      const input=a.source;
      const sources=await s.list(),prior=sources.find(x=>x.id===input.id);
      if((prior?.revision??"0")!==a.expectedSourceRevision||!ctx.project.snapshot.project.collections.some(c=>c.id===input.moduleId))
        throw Error("sync-conflict");
      if(input.schedule.enabled&&!prior?.schedule.enabled)throw Error("sync-schedule-approval");
      if(s.local)await requireLocalBinding(ctx,input,sources);
      const body=SyncSourceSaveInputSchema.parse({formatVersion:1,intentId:a.intentId,source:input,
        expectedSourceRevision:a.expectedSourceRevision,expectedAssetVersion:s.expectedAssetVersion});
      ctx.onDispatch?.({intentId:a.intentId});
      const saved=s.local?await s.local.api.saveSource(s.at,input,a.expectedSourceRevision):
        await s.request(prior?"PUT":"POST","/sources"+(prior?"/"+input.id:""),body,SyncSourceSchema);
      return sourceSummary(saved);
    }),
  operation("disable","先查看停用影响，再用返回的 digest 确认暂停或恢复。","write",
    z.object({...selected,...rev,resume:z.boolean().default(false),digest:digest.optional()}),async(ctx,s,a)=>{
      s.assertFresh(a);
      const id=a.sourceId,path="/sources/"+id+"/binding";
      const impact=s.local?await s.local.api.bindingImpact(s.at,id):await s.request("GET",path,undefined,SyncBindingImpactSchema);
      if(!a.digest)return {sourceId:id,digest:impact.digest,scheduleEnabled:impact.scheduleEnabled,historyCount:impact.historyCount,
        activeChecks:impact.activeChecks,affectedApis:impact.apiKeys.length};
      if(impact.digest!==a.digest)throw Error("sync-conflict");
      const action=a.resume?"resume":"pause";
      ctx.onDispatch?.();
      const updated=s.local?await s.local.api.changeBinding(s.at,id,action,a.digest):
        await s.request("PUT",path,{formatVersion:1,action,digest:a.digest,moduleId:null},SyncSourceSchema.nullable());
      if(!updated)throw Error("sync-source-unavailable");
      return sourceSummary(updated);
    }),
  operation("check","检查固定来源，创建候选，不发布定义。","write",z.object({...selected,...baseline}),async(ctx,s,a)=>{
    s.assertFresh(a);
    const src=await s.get(a.sourceId);
    if(src.paused||src.revision!==a.expectedSourceRevision)throw Error("sync-conflict");
    if(s.local){
      const result=await s.local.api.check(s.at,src.id,ctx.signal);
      return {candidateId:result.candidate.id,sourceId:src.id,summary:result.candidate.summary,applicable:result.applicable};
    }
    ctx.onDispatch?.({intentId:a.intentId});
    const accepted=await s.request("POST","/sources/"+src.id+"/checks",SyncCheckRequestSchema.parse(s.expected(src,a.intentId)),SyncCheckAcceptedSchema);
    return {checkId:accepted.checkId,sourceId:src.id,intentId:a.intentId};
  }),
  operation("status","查看在线检查状态和候选引用。","read",z.object({checkId:uuid}),async(_,s,a)=>{
    const x=await s.request("GET","/checks/"+a.checkId,undefined,SyncCheckStatusSchema);
    return {checkId:a.checkId,state:x.state,sourceId:x.sourceId,candidateId:x.candidateId,reasonCode:x.reasonCode};
  }),
  operation("preview","按变更及冲突复核候选。确认覆盖全部选择，包含被筛选隐藏的项。","read",
    z.object({...selected,candidateId:uuid,entries:changes.optional(),layer:idText(),offset:z.number().int().min(0).default(0),
      limit:z.number().int().min(1).max(100).default(50)}),async(_,s,a)=>{
      const {c,ready,approval,reason}=await s.review(a);
      const rows=c.changes.filter(item=>!a.layer||item.layer===a.layer);
      const items=rows.slice(a.offset,a.offset+a.limit).map(x=>({changeId:x.changeId,kind:x.entityKind,id:x.entityId,layer:x.layer,
        action:x.operation,field:redactAiText(x.fieldPath),name:redactAiText(x.label),conflict:c.conflicts.find(i=>i.changeId===x.changeId)?.reasonCode}));
      const visible=new Set(items.map(row=>row.changeId));
      return {candidateId:c.id,applicable:ready,reasonCode:reason,summary:c.summary,total:c.changes.length,filtered:rows.length,
        items,selected:approval.entries.length,hidden:approval.entries.filter(e=>!visible.has(e.changeId)).length,
        nextOffset:a.offset+a.limit<rows.length?a.offset+a.limit:undefined,
        mappingTargets:c.mappingTargets?.map(row=>({id:row.id,kind:row.kind,name:redactAiText(row.label)})),
        ...(ready&&a.entries&&{approval,confirmation:approval.confirmation})};
    }),
  operation("apply","按原项目版本、候选摘要和已确认的决定执行。","write",
    z.object({...rev,...submitted,...selected,candidateId:uuid,entries:changes,confirmation:digest}),async(ctx,s,a)=>{
      s.assertFresh(a);
      const {c,src,ready,approval,decisions}=await s.review(a);
      if(!ready||approval.confirmation!==a.confirmation)throw Error("sync-confirmation");
      const body=SyncApplicationInputSchema.parse({...s.expected(src,a.intentId),candidateId:c.id,sourceId:src.id,
        candidateDigest:c.candidateDigest,decisions,decisionsDigest:hash(["apicc-sync-decisions-v1",decisions])});
      ctx.onDispatch?.({intentId:a.intentId});
      const result=s.local?await s.local.api.apply(s.at,c,decisions,a.intentId):
        await s.request("POST","/applications",body,SyncReceiptSchema);
      return s.receipt(result,src.id,a.intentId);
    }),
  operation("history","查看本项目的规范同步与回滚记录。","read",z.object({sourceId:uuid.optional()}),async(_,s,a)=>{
    const history=s.local?await s.local.api.history(s.at):await s.request("GET","/history",undefined,z.array(SyncHistoryEntrySchema));
    return {items:history.filter(x=>x.projectId===s.contract&&(!a.sourceId||a.sourceId===x.sourceId))
      .map(x=>({id:x.id,sourceId:x.sourceId,kind:x.operationKind,createdAtMs:x.createdAtMs,intentId:x.intentId}))};
  }),
  operation("rollback-preview","仅查看一次同步的回滚范围。","read",z.object({...selected,...submitted,historyId:uuid}),async(_,s,a)=>{
    const {preview,approval}=await s.rollback(a.sourceId,a.historyId,a.intentId);
    return {approval,confirmation:approval.confirmation,changes:preview.changes};
  }),
  operation("rollback","校验同步历史、当前版本和回滚预览后再应用。","write",
    z.object({...selected,...rev,...submitted,historyId:uuid,confirmation:digest}),async(ctx,s,a)=>{
      s.assertFresh(a);
      const {body,approval,preview}=await s.rollback(a.sourceId,a.historyId,a.intentId);
      if(approval.confirmation!==a.confirmation)throw Error("sync-confirmation");
      ctx.onDispatch?.({intentId:a.intentId});
      const result=s.local?await s.local.api.rollback(s.at,a.historyId,a.intentId,preview.digest):
        await s.request("POST","/rollbacks",SyncRollbackRequestSchema.parse({...body,previewDigest:preview.digest}),SyncReceiptSchema);
      return s.receipt(result,a.sourceId,a.intentId);
    }),
  operation("schedule-get","读取在线定期检查状态和最近触发。","read",z.object(selected),async(_,s,a)=>({
    schedule:await s.request("GET","/sources/"+a.sourceId+"/schedule",undefined,SyncScheduleViewSchema)})),
  operation("schedule","只定期生成检查候选，不自动覆盖项目。","write",
    z.object({...selected,expectedGeneration:SyncRevisionSchema,expectedSourceRevision:SyncRevisionSchema,enabled:z.boolean(),
      rule:SyncCronRuleSchema,validUntilUtc:z.string().datetime().optional()}),async(ctx,s,{sourceId,...settings})=>{
      if(s.local)throw Error("sync-online-only");
      if((await s.get(sourceId)).revision!==settings.expectedSourceRevision)throw Error("sync-conflict");
      ctx.onDispatch?.();
      return {schedule:await s.request("PUT","/sources/"+sourceId+"/schedule",{formatVersion:1,...settings},SyncScheduleViewSchema)};
    }),
  operation("policy","查看当前项目的检查策略与限制。","read",z.object({}),async(_,s)=>({
    policy:s.local?await s.local.settings():await s.request("GET","/policy",undefined,SyncPolicyViewSchema)})),
];
function idText(){return z.string().min(1).max(50).optional();}
