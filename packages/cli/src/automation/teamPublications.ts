import {z} from "zod";
import {redactAiText} from "@apitern/core";
import {PublicationScopeSchema} from "@apitern/core/collaboration";
import {EntityIdSchema} from "@apitern/execution/contract";
import {CollaborationGrantConstraintsSchema,CollaborationGrantSchema,PublicationAssetsSchema,type CollaborationPublication,
  type CollaborationPublicationMetadata} from "@apitern/execution/client";
import type {Operation,OperationContext} from "./operations.js";
import {team,confirmation,confirmed} from "./teamClients.js";

const id=EntityIdSchema;
const revision=z.number().int().safe().positive();
const receipt=z.string().regex(/^[0-9a-f]{64}$/);
const intent=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const page=z.object({limit:z.number().int().min(1).max(100).optional(),cursor:z.string().max(1024).optional()});
const source=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("document"),scope:PublicationScopeSchema}).strict(),
  z.object({kind:z.literal("mock")}).strict(),
  z.object({kind:z.literal("server-report"),jobId:id}).strict(),
]);
const copy=z.object({publicationId:id});
const action=copy.extend({expectedRevision:revision,confirmation:receipt.optional()});
const share=action.extend({durationMs:z.number().int().min(60000).max(Number.MAX_SAFE_INTEGER),intentId:z.string().uuid().optional()});
const shareReceipt=CollaborationGrantSchema.pick({id:true,publicationId:true,version:true,purpose:true,audience:true,
  expiresAt:true,revision:true,state:true}).extend({memberPath:z.string().optional(),pickupPath:z.string().optional(),recipientId:id.optional()}).strip();
const publicationInfo=(p:CollaborationPublication|CollaborationPublicationMetadata)=>({
  publicationId:p.id,version:p.version,digest:p.digest,kind:p.kind,trust:p.trust,createdBy:p.createdBy,
  createdAt:p.createdAt,revision:p.revision,enabled:p.enabled,source:p.source,
  title:"artifact" in p?redactAiText(p.artifact.title):"title" in p&&p.title?redactAiText(p.title):undefined,
  ...("plan" in p&&{routes:routes(p.plan),activity:p.activity}),
});
function routes(plan:{routes:{contractId:string;method:string;pathTemplate:string;rules:unknown[]}[]}){
  return plan.routes.map(r=>({apiId:r.contractId,method:r.method,path:redactAiText(r.pathTemplate),ruleCount:r.rules.length}));
}
type Client=Awaited<ReturnType<typeof team>>;
async function publicationSource(ctx:OperationContext,c:Client,input:z.infer<typeof source>){
  if(input.kind==="server-report"){
    if(!c.access.capabilities.includes("history.publish"))throw new Error("team-forbidden");
    return input;
  }
  if(input.kind==="mock"&&!c.access.capabilities.includes("mock.manage"))throw new Error("team-forbidden");
  const assets=await c.request("GET",c.project+"assets",undefined,PublicationAssetsSchema);
  const binding=ctx.project.binding;
  if(binding.kind!=="online"||binding.projectVersion!==assets.version||assets.contractProjectId!==ctx.project.snapshot.project.id||
    assets.workspaceId!==c.scope.workspaceId||assets.groupId!==c.scope.groupId||assets.projectId!==c.scope.projectId)
    throw new Error("project-scope-mismatch");
  const saved={revision:assets.version,manifestHash:assets.manifestHash};
  if(input.kind==="mock")return {kind:"mock" as const,...saved,scope:{kind:"project" as const}};
  return {...input,...saved};
}
async function publication(c:Client,publicationId:string,ctx:OperationContext,expectedRevision?:number){
  const fixed=await c.collaboration.readPublication(c.context,{publicationId},ctx.signal);
  if(expectedRevision!==undefined&&fixed.revision!==expectedRevision)throw new Error("publication-conflict");
  return fixed;
}
async function shareLink(ctx:OperationContext,args:z.infer<typeof share>&{recipientId?:string}){
  const {recipientId,confirmation:proof,...input}=args;
  const c=await team(ctx,"publication.manage");
  const fixed=await publication(c,input.publicationId,ctx,input.expectedRevision);
  if(!fixed.enabled||recipientId&&fixed.kind==="mock")throw new Error("publication-inactive");
  const audience=recipientId?"members":"external";
  const request={...input,audience,recipientId,purpose:fixed.kind==="mock"?"call":"view",downloadAllowed:false};
  const limits=await c.request("GET",c.project+"automation/publications/"+fixed.id+"/limits",undefined,
    CollaborationGrantConstraintsSchema);
  const reason=!recipientId&&!limits.externalSharingAllowed.value?"external-sharing-disabled":
    input.durationMs>limits.maxShareDurationMs.value?"share-duration-exceeded":undefined;
  if(reason){
    if(proof)throw new Error("team-forbidden");
    return {...request,state:"blocked",reason,limits,willNotify:false};
  }
  const challenge=confirmation(ctx,"publication-link",[request,fixed.digest]);
  if(!proof)return {...request,confirmation:challenge,state:"preview",version:fixed.version,limits,willNotify:false};
  confirmed(challenge,proof);
  const result=await c.request("POST",c.project+"automation/publications/"+fixed.id+"/"+audience,
    {expectedRevision:input.expectedRevision,durationMs:input.durationMs,recipientId,operationIntent:challenge},shareReceipt);
  const prefix="/workspaces/"+c.scope.workspaceId+"/projects/"+c.scope.projectId;
  if(result.publicationId!==fixed.id||result.version!==fixed.version||result.audience!==audience||
    result.recipientId!==recipientId||(recipientId?result.memberPath!==prefix+"/publications/"+fixed.id+"/links/"+result.id:
      result.pickupPath!==prefix+"/links/"+result.id))throw new Error("publication-conflict");
  return {...result,grantId:result.id,notified:false};
}

export const publicationOperations:Operation[]=[
  {name:"publication-preview",access:"write",description:"预览固定资料、归档报告或默认停用的共享 Mock。发布与分享分别确认。",
    input:z.object({title:z.string().trim().min(1).max(120),source,includeEvidence:z.boolean().default(false)}),
    async execute(ctx,args){
      if(redactAiText(args.title)!==args.title||args.includeEvidence&&args.source.kind!=="server-report")
        throw new Error("publication-invalid");
      const c=await team(ctx,"publication.manage");
      const selected=await publicationSource(ctx,c,args.source);
      const result=await c.collaboration.preview(c.context,{...args,source:selected},ctx.signal);
      const command={previewId:result.id,candidateDigest:result.candidateDigest,expectedPolicyRevision:result.expectedPolicyRevision};
      const details="plan" in result?{kind:"mock",enabled:false,routes:routes(result.plan)}:
        {kind:result.artifact.kind,title:redactAiText(result.artifact.title),summary:result.artifact.summary,
          limitations:result.artifact.limitations, ...("document" in result.artifact&&{
            models:result.artifact.document.models.length,components:result.artifact.document.components.length,
            apis:result.artifact.document.apis.map(a=>({apiId:a.id,name:redactAiText(a.name),version:redactAiText(a.version),
              method:a.request.method,requestBody:a.request.body?.kind??"none",parameters:a.request.parameters.length,
              includesRequestExample:a.request.body?.content!==undefined||!!a.request.body?.fields?.length,
              caseSummaries:a.caseSummaries.length,includesDocumentation:!!a.documentation,
              responseExamples:a.responses.reduce((sum,r)=>sum+r.content.reduce((n,body)=>n+body.examples.length,0),0)}))})};
      return {...command,...details,source:selected,expiresAt:result.expiresAt,includeEvidence:args.includeEvidence,
        confirmation:confirmation(ctx,"publish",command),state:result.state,limits:result.constraints,willNotify:false,external:false};
    }},
  {name:"publication-discard",access:"write",description:"撤销指定待发布预览。",input:z.object({previewId:id}),
    async execute(ctx,input){const c=await team(ctx,"publication.manage");
      await c.collaboration.cancelPreview(c.context,input,ctx.signal);return {...input,state:"discarded"};}},
  {name:"publication-confirm",access:"write",description:"按预览摘要和策略版本发布固定副本。不会自动分享。",
    input:z.object({previewId:id,candidateDigest:receipt,expectedPolicyRevision:revision,confirmation:receipt}),
    async execute(ctx,{confirmation:proof,...command}){
      const c=await team(ctx,"publication.manage");
      confirmed(confirmation(ctx,"publish",command),proof);
      ctx.onDispatch?.({intentId:proof});
      const fixed=await c.collaboration.commitPublication(c.context,{...command,publicationIntentId:proof},ctx.signal);
      if(fixed.digest!==command.candidateDigest||fixed.kind==="mock"&&fixed.enabled)throw new Error("publication-conflict");
      return {...publicationInfo(fixed),intentId:proof,notified:false,external:false};
    }},
  {name:"publication-status",access:"read",description:"按原操作编号查询发布或授权状态，不重新提交。",
    input:z.object({kind:z.enum(["publication","grant"]),intentId:intent}),
    async execute(ctx,input){const c=await team(ctx);return c.collaboration.queryOperation(c.context,input,ctx.signal);}},
  {name:"publications-list",access:"read",description:"分页查看已发布资料、报告和共享 Mock 版本。",
    input:page.extend({kind:z.enum(["document","report","debug-history","mock"]).optional()}),
    async execute(ctx,input){
      const c=await team(ctx);
      const result=await c.collaboration.listPublications(c.context,{...input,summary:"1"},ctx.signal);
      return {items:result.items.map(publicationInfo),nextCursor:result.nextCursor};
    }},
  {name:"publication-get",access:"read",description:"核验固定副本的版本、范围和原执行。",input:copy,
    async execute(ctx,input){
      const c=await team(ctx);
      const fixed=await publication(c,input.publicationId,ctx);
      const origin=fixed.kind==="mock"?undefined:await c.collaboration.readOrigin(c.context,input,ctx.signal);
      return {...publicationInfo(fixed),origin};
    }},
  {name:"publication-grants",access:"read",description:"查看指定副本的受众、权限、状态和有效期，隐藏链接密钥。",
    input:page.extend({publicationId:id}),async execute(ctx,input){
      const c=await team(ctx);
      const result=await c.collaboration.listGrants(c.context,input,ctx.signal);
      return {items:result.items.map(({id,publicationId,version,purpose,audience,expiresAt,downloadAllowed,revision,state,reason,responsibleId})=>
        ({grantId:id,publicationId,version,purpose,audience,expiresAt,downloadAllowed,revision,state,reason,responsibleId})),
        nextCursor:result.nextCursor,limits:result.constraints};
    }},
  {name:"publication-member",access:"write",description:"预览后确认给指定在职成员的链接，接收者须登录且仍有权访问。重新签发使用新的 intentId，重试沿用原值。",
    input:share.extend({recipientId:id}),execute:shareLink},
  {name:"publication-external",access:"write",description:"预览后确认限时外部链接。由本人登录管理台一次性领取，不发送消息。重新签发使用新的 intentId，重试沿用原值。",
    input:share,execute:shareLink},
  {name:"publication-revoke",access:"write",description:"按版本撤销一个链接或删除一个指定副本，先预览后确认。",
    input:action.extend({grantId:id.optional(),cursor:z.string().max(1024).optional()}),
    async execute(ctx,{confirmation:proof,grantId,publicationId,expectedRevision,cursor}){
      const c=await team(ctx,"publication.manage");
      const fixed=await publication(c,publicationId,ctx,grantId?undefined:expectedRevision);
      const grant=grantId?(await c.collaboration.listGrants(c.context,{publicationId,cursor},ctx.signal)).items.find(g=>g.id===grantId):null;
      if(grantId&&(!grant||grant.publicationId!==fixed.id||grant.revision!==expectedRevision))throw new Error("publication-conflict");
      const command={publicationId,grantId,expectedRevision,digest:fixed.digest};
      const challenge=confirmation(ctx,"revoke",command);
      if(!proof)return {...command,state:"preview",confirmation:challenge};
      confirmed(challenge,proof);
      if(grantId)await c.collaboration.revokeGrant(c.context,{grantId,expectedRevision},ctx.signal);
      else await c.request("DELETE",c.project+"collaboration/publications/"+publicationId,{expectedRevision},z.undefined());
      return {...command,state:"revoked"};
    }},
  {name:"mock-state",access:"write",description:"按发布版本启用或停用共享 Mock，先预览后确认。",
    input:action.extend({enabled:z.boolean()}),async execute(ctx,{confirmation:proof,...input}){
      const c=await team(ctx,"mock.manage");
      const fixed=await publication(c,input.publicationId,ctx,input.expectedRevision);
      if(fixed.kind!=="mock")throw new Error("mock-invalid");
      const challenge=confirmation(ctx,"mock-state",[input,fixed.digest]);
      if(!proof)return {...input,state:"preview",confirmation:challenge,previous:fixed.enabled};
      confirmed(challenge,proof);
      return publicationInfo(await c.collaboration.setMockEnabled(c.context,input,ctx.signal));
    }},
  {name:"mock-trial",access:"read",description:"通过服务端对已启用的固定 Mock 方案试调用，仅返回匹配与响应摘要。",
    input:copy.extend({method:z.enum(["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"]),
      path:z.string().max(2048).regex(/^\/(?!\/)[^\s#\\]*$/),body:z.string().max(8192).optional(),
      headers:z.record(z.string(),z.string().max(256)).optional()}),
    async execute(ctx,{publicationId,...request}){
      if(Object.keys(request.headers??{}).some(k=>/authorization|cookie|token|secret|key|password|^x-(?:apitern|apicc)-/i.test(k))||
        [request.path,request.body??"",...Object.values(request.headers??{}) as string[]].some(value=>redactAiText(value)!==value))
        throw new Error("mock-invalid");
      const c=await team(ctx);
      const fixed=await publication(c,publicationId,ctx);
      if(fixed.kind!=="mock"||!fixed.enabled)throw new Error("mock-disabled");
      return c.request("POST",c.project+"automation/publications/"+publicationId+"/trial",{...request,expectedRevision:fixed.revision},
        z.object({publicationId:id,status:z.number().int(),ruleId:z.string().nullable(),routeTemplate:z.string().nullable(),
          responseBytes:z.number().int(),reason:z.string().nullable()}));
    }},
];
