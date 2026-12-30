import {z} from "zod";
import {collectCredentialRefsForRequests,redactAiText,selectCredentialRequests,validateWorkflowRunOptions} from "@apitern/core";
import {prepareProjectFiles,selectRunMaterials} from "@apitern/execution/host";
import {readBuildIdentity} from "@apitern/execution/buildIdentity";
import {AttachmentPathsSchema,ConfigVersionSchema,EntityIdSchema,ExecutionSnapshotSchema,NotificationPageSchema,NotificationReadSchema,
  ProjectExecutionAgentsSchema,RunConfigSchema,ScheduleCredentialBindingSchema,ScheduleExecutionSchema,ScheduleInstantSchema,
  ScheduleMaterialOptionsSchema,SchedulePoliciesSchema,ScheduleRuleSchema,ScheduleSaveSchema,ScheduleUpdateSchema,resolveEffectiveConfig,
  type ScheduleView,type ScheduleExecution} from "@apitern/execution/contract";
import type {Operation,OperationContext} from "./operations.js";
import {resolveTarget} from "./catalog.js";
import {team,confirmation,confirmed} from "./teamClients.js";

const id=EntityIdSchema;
const page=z.object({limit:z.number().int().min(1).max(100).optional(),beforeId:id.optional()});
const selected=z.object({scheduleId:id});
const notifications=z.object({inApp:z.boolean(),eventKinds:z.array(z.enum(["failed","abnormal","expired","paused","succeeded"]))}).strict();
const definition=z.object({
  name:z.string().trim().min(1).max(128),rule:ScheduleRuleSchema,policies:SchedulePoliciesSchema.optional(),
  notifications:notifications.optional(),
});
const fixed=z.object({targetRef:z.string().min(1).max(180),agentId:id,expectedAssetVersion:ConfigVersionSchema,
  snapshotId:id.optional(),environmentId:z.string().uuid().optional(),datasetId:z.string().uuid().optional(),
  runConfig:RunConfigSchema.omit({stress:true}).optional(),credentialBindings:z.array(ScheduleCredentialBindingSchema).max(128).optional(),
  attachmentPaths:AttachmentPathsSchema.optional()}).strict();
const proof=z.string().regex(/^[a-f0-9]{64}$/).optional();
const create=definition.extend({execution:fixed,confirmation:proof});
const update=definition.partial().extend({scheduleId:id,expectedVersion:ConfigVersionSchema,enabled:z.boolean().optional(),
  execution:fixed.optional(),confirmation:proof});
type Client=Awaited<ReturnType<typeof team>>;

function binding(e:ScheduleExecution){
  const target=e.target;
  if(target.kind!=="workflow"&&target.kind!=="suite")throw new Error("schedule-invalid");
  return {agentId:e.agentId,snapshotId:e.snapshotId,environmentId:e.environmentId,
    target:target.kind==="suite"?{kind:target.kind,suiteId:target.suiteId,datasetId:target.datasetId}:
      {kind:target.kind,workflowId:target.workflowId},credentialCount:e.materials.credentials.length,attachmentCount:e.materials.attachments.length};
}
function info(schedule:ScheduleView){
  const {id:scheduleId,version,revision,subjectUserId,enabled,rule,policies,nextPlannedAtUtc,pausedReasonCode,snapshotVersion}=schedule;
  return {scheduleId,version,revision,subjectUserId,enabled,rule,policies,nextPlannedAtUtc,pausedReasonCode,snapshotVersion,
    name:redactAiText(schedule.name),...binding(schedule.execution),notifications:{inApp:schedule.notifications.inApp,
      eventKinds:schedule.notifications.eventKinds,channelCount:schedule.notifications.channelIds.length}};
}

async function execution(ctx:OperationContext,c:Client,input:z.infer<typeof fixed>){
  const saved=resolveTarget(ctx.source,ctx.project,input.targetRef);
  if(saved.kind!=="workflow"&&saved.kind!=="suite"||input.datasetId&&saved.kind!=="suite")throw new Error("schedule-invalid");
  const target=saved.kind==="suite"?{...saved,...(input.datasetId&&{datasetId:input.datasetId})}:saved;
  const expectedVersion=input.expectedAssetVersion;
  if(ctx.project.binding.kind!=="online"||expectedVersion!==ctx.project.binding.projectVersion)throw new Error("schedule-conflict");
  const view=await c.request("GET",c.project+"execution-agents",undefined,ProjectExecutionAgentsSchema);
  const agent=view.agents.find(item=>item.id===input.agentId);
  if(!agent||agent.availability!=="available"||!agent.runtime||agent.configuration.status!=="applied")throw new Error("agent-unavailable");
  const runConfig=input.runConfig??{};
  const effective=resolveEffectiveConfig({policy:agent.policy,run:runConfig});
  const snapshots=c.project+"execution-snapshots";
  const snapshot=input.snapshotId?await c.request("GET",snapshots+"/"+input.snapshotId,undefined,ExecutionSnapshotSchema):
    await c.request("POST",snapshots,{expectedVersion},ExecutionSnapshotSchema);
  const {assets}=snapshot;
  if(snapshot.createdByUserId!==c.context.ownerId||input.snapshotId&&snapshot.snapshotId!==input.snapshotId||
    assets.version!==expectedVersion||assets.projectId!==c.scope.projectId||assets.workspaceId!==c.scope.workspaceId||
    assets.groupId!==c.scope.groupId||assets.contractProjectId!==ctx.project.snapshot.project.id)throw new Error("schedule-conflict");
  const build=await readBuildIdentity();
  const policy=agent.policy;
  const options={target,environmentId:input.environmentId,requestSettings:runConfig.requestSettings,
    scriptTimeoutMs:effective.policy.scriptTimeoutMs,maxScriptTimeoutMs:policy.maxScriptTimeoutMs,
    evidenceLimits:{bodyBytes:policy.bodyPreviewBytes,valueBytes:policy.valuePreviewBytes,caseBytes:policy.caseEvidenceBytes,
      reportBytes:policy.reportBytes,workflowMetadataBytes:policy.workflowMetadataBytes}};
  let prepared=await prepareProjectFiles(assets,{...options,profile:"trusted-core-script"});
  const scripts=prepared.scriptRequirements.length>0;
  if(!scripts)prepared=await prepareProjectFiles(assets,{...options,profile:"no-script"});
  const plan=prepared.prepared.workflowPlan;
  if(target.kind==="workflow"&&plan)validateWorkflowRunOptions(plan.workflows.find(w=>w.id===plan.rootWorkflowId)!,{});
  if(build.coreBuildId!==agent.runtime.coreBuildId||build.scriptApiId!==agent.runtime.scriptApiId||
    prepared.prepared.requiredCapabilities.some(cap=>!agent.runtime!.capabilities.includes(cap)))throw new Error("runtime-mismatch");
  if(prepared.scriptRequirements.some(script=>!agent.scriptsAllowed||agent.scriptGrant.version==="0"||
    agent.scriptGrant.scope!=="project"&&!agent.scriptGrant.scripts.some(grant=>grant.scriptId===script.scriptId&&
      grant.contentHash===script.contentHash)))throw new Error("script-admission-denied");
  const metadata=await c.request("GET",c.project+"schedules/material-options",undefined,ScheduleMaterialOptionsSchema);
  const requests=selectCredentialRequests(prepared.prepared.snapshot,prepared.prepared.selections);
  const refs=collectCredentialRefsForRequests(prepared.prepared.snapshot.project,requests);
  if(refs.some(ref=>ref.policy!=="test-auto"))throw new Error("credential-policy-unsupported");
  const ids=new Set(refs.map(ref=>ref.id));
  const overrides=new Map(input.credentialBindings?.map(b=>[b.refId,b]));
  if(overrides.size!==(input.credentialBindings?.length??0)||[...overrides.keys()].some(key=>!ids.has(key)))throw new Error("materials-conflict");
  const credentials=[...ids].sort().map(refId=>{
    const current=metadata.credentials.find(m=>m.refId===refId);
    if(!current)throw new Error("materials-missing");
    const selected=overrides.get(refId)??{refId,mode:"fixed-version" as const,version:current.version};
    if(selected.mode==="fixed-version"&&selected.version!==current.version)throw new Error("materials-conflict");
    return selected;
  });
  const attachmentPaths=input.attachmentPaths??{};
  const attachments=[...new Map(Object.values(attachmentPaths).map(a=>[a.refId,a])).values()];
  const files=selectRunMaterials(prepared.prepared,{projectId:c.scope.projectId,attachments,attachmentPaths},policy);
  for(const a of files.materials.attachments)if(!metadata.attachments.some(m=>m.refId===a.refId&&m.version===a.version&&m.hash===a.hash))
    throw new Error("materials-conflict");
  return ScheduleExecutionSchema.parse({agentId:agent.id,snapshotId:snapshot.snapshotId,target,environmentId:input.environmentId,runConfig,
    materials:{...files.materials,credentials},preparation:{scope:c.scope,manifestHash:assets.manifestHash,scriptPlanDigest:prepared.scriptPlanDigest,
      ...(scripts&&{scriptGrantVersion:agent.scriptGrant.version}),scriptRequirements:prepared.scriptRequirements,
      executionProfile:scripts?"trusted-core-script":"no-script",dispatchKind:"dedicated-task",requiredCoreBuildId:build.coreBuildId,
      requiredCapabilities:prepared.prepared.requiredCapabilities,runtimeCompatibilityId:agent.runtime.runtimeCompatibilityId}});
}

async function change(ctx:OperationContext,input:z.infer<typeof create>|z.infer<typeof update>){
  const c=await team(ctx,"task.execute");
  const editing="scheduleId" in input;
  const prior=editing?await c.scheduling.detail(c.scope,input.scheduleId,ctx.signal):undefined;
  if(editing&&prior?.version!==input.expectedVersion)throw new Error("schedule-conflict");
  if(input.name&&redactAiText(input.name)!==input.name)throw new Error("schedule-invalid");
  if(editing){
    const changed=input.execution||input.rule||input.name||input.policies||input.notifications;
    if(changed&&input.enabled!==undefined||!changed&&input.enabled===undefined)throw new Error("schedule-invalid");
    if(input.enabled&&prior?.rule.kind==="once"){
      const at=Date.parse(prior.rule.atUtc);
      if(at<=Date.now()||prior.evaluatedThroughUtc&&at<=Date.parse(prior.evaluatedThroughUtc)||
        prior.lastAdmittedPlannedAtUtc&&at<=Date.parse(prior.lastAdmittedPlannedAtUtc))throw new Error("schedule-no-future-trigger");
    }
    if(input.notifications&&prior?.notifications.channelIds.length)throw new Error("schedule-has-external-channels");
  }
  if(input.confirmation&&input.execution&&!input.execution.snapshotId)throw new Error("confirmation-required");
  const sealed=input.execution?await execution(ctx,c,input.execution):undefined;
  const changedOnce=prior&&input.rule&&(prior.rule.kind==="once"
    ? input.rule.kind!=="once"||input.rule.atUtc!==prior.rule.atUtc||input.rule.timeZone!==prior.rule.timeZone
    : input.rule.kind==="once");
  const enabled=editing?(sealed||changedOnce?false:input.enabled):undefined;
  const basic={...(input.name&&{name:input.name}),...(input.rule&&{rule:input.rule}),...(input.policies&&{policies:input.policies}),
    ...(input.notifications&&{notifications:{...input.notifications,channelIds:[]}})};
  const payload=editing?ScheduleUpdateSchema.parse({...basic,expectedVersion:input.expectedVersion,
    ...(enabled!==undefined&&{enabled}),...(sealed&&{execution:sealed,refreshExecution:true})}):
    ScheduleSaveSchema.parse({policies:{},notifications:{inApp:true,eventKinds:["failed","abnormal","expired","paused"],channelIds:[]},
      ...basic,execution:sealed});
  const challenge=confirmation(ctx,"schedule",[prior?.id,prior?.execution.snapshotId,prior?.manifestHash,payload]);
  if(!input.confirmation)return {state:"preview",confirmation:challenge,scheduleId:prior?.id,
    enabled:enabled??prior?.enabled??false,rule:payload.rule??prior?.rule,name:payload.name??prior?.name,
    ...binding(sealed??prior!.execution),expectedVersion:prior?.version,
    ...(sealed&&{credentials:sealed.materials.credentials,attachments:sealed.materials.attachments})};
  confirmed(challenge,input.confirmation);
  ctx.onDispatch?.({});
  const saved=editing?await c.scheduling.update(c.scope,input.scheduleId,ScheduleUpdateSchema.parse(payload),ctx.signal):
    await c.scheduling.save(c.scope,ScheduleSaveSchema.parse(payload),ctx.signal);
  if(!editing&&saved.enabled||enabled!==undefined&&saved.enabled!==enabled||
    sealed&&sealed.snapshotId!==saved.execution.snapshotId)throw new Error("schedule-conflict");
  return info(saved);
}

export const scheduleOperations:Operation[]=[
  {name:"schedules-list",access:"read",description:"分页查看选定项目的定时计划、代理及固定快照。",input:page,
    async execute(ctx,args){const c=await team(ctx);const result=await c.scheduling.list(c.scope,args,ctx.signal);
      return {items:result.items.map(info),nextBeforeId:result.nextBeforeId};}},
  {name:"schedule-get",access:"read",description:"查看指定计划版本及生效状态。",input:selected,
    async execute(ctx,{scheduleId}){const c=await team(ctx);return info(await c.scheduling.detail(c.scope,scheduleId,ctx.signal));}},
  {name:"schedule-options",access:"read",description:"核对调度服务状态、项目策略和本人管理权限。",input:z.object({}),
    async execute(ctx){const c=await team(ctx);
      const {canManageSchedules,schedulerAvailable,policy,policyVersion}=await c.scheduling.options(c.scope,ctx.signal);
      return {canManageSchedules,schedulerAvailable,policy,policyVersion};}},
  {name:"schedule-preview",access:"read",description:"按指定时区和日历规则计算后续触发时间，不执行任务。",
    input:z.object({rule:ScheduleRuleSchema,afterUtc:ScheduleInstantSchema}),
    async execute(ctx,args){const c=await team(ctx);return c.scheduling.preview(c.scope,args,ctx.signal);}},
  {name:"schedule-save",access:"write",description:"为套件或工作流固定代理快照。确认时回填 execution.snapshotId，新建默认暂停。",
    input:create,execute:change},
  {name:"schedule-update",access:"write",description:"预期版本下独立启停或修订计划，刷新时显式传 execution，确认须沿用快照。",
    input:update,execute:change},
  {name:"schedule-history",access:"read",description:"查看每次触发的原计划修订、任务、执行、报告状态和跳过原因。",
    input:page.extend({scheduleId:id,missedBeforeId:id.optional()}),async execute(ctx,{scheduleId,...paging}){
      const c=await team(ctx,"history.read");const result=await c.scheduling.history(c.scope,scheduleId,paging,ctx.signal);
      return {...result,items:result.items.map(({materials,...row})=>({...row,materialsProjectId:materials.projectId}))};
    }},
  {name:"notification-history",access:"read",description:"按原计划核对通知与触发记录及送达状态。",
    input:page.extend({scheduleId:id,sourceBeforeId:id.optional()}),async execute(ctx,{scheduleId,...paging}){
      const c=await team(ctx,"history.read");return c.scheduling.notificationHistory(c.scope,scheduleId,paging,ctx.signal);}},
  {name:"notifications-list",access:"read",description:"只列出当前项目通知和原始来源。",input:page,
    async execute(ctx,args){const c=await team(ctx,"history.read");
      const query=new URLSearchParams(Object.entries(args).map(([k,v])=>[k,String(v)]));
      const result=await c.request("GET",c.project+"notifications"+(query.size?"?"+query:""),undefined,NotificationPageSchema);
      const items=result.items.map(({id,workspaceId,projectId,projectName,scheduleName,deliveries,...event})=>{
        if(projectId!==c.scope.projectId||workspaceId!==c.scope.workspaceId)throw new Error("project-scope-mismatch");
        return {...event,notificationId:id,projectId,projectName:redactAiText(projectName),scheduleName:redactAiText(scheduleName),
          deliveryCount:deliveries.length,jobUnavailableReason:event.jobId?undefined:event.reasonCode};
      });
      return {items,nextBeforeId:result.nextBeforeId};
    }},
  {name:"notification-read",access:"write",description:"仅把本人指定的项目通知标记为已读。",input:z.object({notificationId:id}),
    async execute(ctx,{notificationId}){const c=await team(ctx,"history.read");
      const result=await c.request("POST",c.project+"notifications/"+notificationId+"/read",undefined,NotificationReadSchema);
      if(result.id!==notificationId)throw new Error("project-scope-mismatch");
      return result;
    }},
];
