import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ContractProjectSchema, createProjectSnapshot, listContractWorkspaceDefinitionFiles, type ContractProject, WorkspaceStorageError,
  redactAiText, safeAiValue,
} from "@apitern/core";
import { ExecutionHttpError } from "@apitern/execution/client";
import { AssetDeltaSchema, ExecutionLocationSchema, ProjectAssetsSchema, type ExecutionLocation } from "@apitern/execution/contract";
import { assertLocalChangeDependencies, projectChangeDelta, projectProposals, proposalCandidate, type StoredProposal,
  changeMaterialInventory, selectChangeMaterials, proposalMaterialEdits, type ChangeMaterialContext } from "@apitern/execution/host";
import { materialsCatalogue } from "./teamMaterials.js";
import { readLocalStressPlans } from "./stressCatalog.js";
import { executionCapabilityFor } from "../mcp/executionCapabilities.js";
import { assertWorkspaceUsable, loadWorkspace } from "../workspace.js";
import { selectedProject, projectReference } from "./scope.js";
import type { Operation, OperationContext } from "./operations.js";
import { applyEdits, editSchema } from "./changeEdits.js";

const revision=z.string().min(1).max(256).describe("从目标项目最近一次 list-assets 回执读取 revision，禁止跨项目复用。");
const byId=z.object({proposalId:z.string().uuid()});
const previewInput=z.object({
  revision, edits:z.array(editSchema).min(1).max(100).optional(),
  previousProposalId:z.string().uuid().optional(),
  desktopReview:z.string().regex(/^review:[0-9a-f-]{36}\.[0-9a-f]{64}$/).optional()
    .describe("仅在线个人身份。与原 edits 一并提交，核对远程草稿后另建桌面提案。核对码不授予读取或采用权限。"),
  sourceProjectRef:z.string().min(1).max(128).optional(), sourceRevision:revision.optional(),
});

// A comparison only. The member must supply the original edits, read the current
// project and create an independent draft. Never look up the sender's journal.
function reviewCode(ctx:OperationContext,draft:Pick<StoredProposal,"proposalId"|"revision"|"edits"|"sourceOwner"|"sourceRevision">) {
  const capability=executionCapabilityFor(ctx.source);
  if(capability.kind!=="online") throw new Error("operation-forbidden");
  const {serverId,ownerId,scope}=capability.contextFor(ctx.project.projectId);
  if(!ctx.remote && ownerId!==ctx.source.identity.memberIdentity) throw new Error("operation-forbidden");
  const input=[serverId,ownerId,scope.workspaceId,scope.groupId,scope.projectId,ctx.project.snapshot.project.id,
    draft.proposalId,draft.revision,draft.sourceOwner,draft.sourceRevision,draft.edits];
  const normalized=JSON.stringify(input,(_key,value)=>value && typeof value==="object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
  return "review:"+draft.proposalId+"."+createHash("sha256").update(normalized).digest("hex");
}

function generation(ctx:OperationContext) {
  const capability=executionCapabilityFor(ctx.source);
  return capability.kind==="online"?capability.generation:"local";
}
function store(ctx:OperationContext) {
  const capability=executionCapabilityFor(ctx.source);
  if(capability.kind==="online"&&ctx.project.projectId===capability.copySourceProjectId) throw new Error("operation-forbidden");
  return projectProposals(ctx.privateRoot,ctx.project.preferenceKey,ctx.project.snapshot.project.id);
}
async function copyOrigin(ctx:OperationContext,sourceProjectRef?:string,sourceRevision?:string) {
  if(!sourceProjectRef&&!sourceRevision) return;
  if(!sourceProjectRef||!sourceRevision||sourceProjectRef===projectReference(ctx.source,ctx.project))
    throw new Error("project-scope-mismatch");
  const source=await selectedProject(ctx.source,{projectRef:sourceProjectRef},ctx.signal);
  const capability=executionCapabilityFor(ctx.source);
  if(ctx.remote&&(capability.kind!=="online"||source.workspaceId!==ctx.project.workspaceId||
    capability.copySourceProjectId!==source.projectId)) throw new Error("operation-forbidden");
  if(source.revision!==sourceRevision) throw new Error("change-conflict");
  return source;
}
function view(ctx:OperationContext,draft:StoredProposal,detail=true) {
  const {proposalId,created,changes,previousProposalId}=draft;
  const expired=draft.revision!==ctx.project.revision||generation(ctx)!==draft.generation;
  const status=draft.status==="draft"&&expired?"conflict":draft.status;
  return {
    proposalId,created,status,previousProposalId,projectRef:projectReference(ctx.source,ctx.project),
    ...(draft.sourceProjectRef&&{sourceProjectRef:draft.sourceProjectRef,sourceRevision:draft.sourceRevision}),
    revision:draft.verifiedRevision??draft.revision,currentRevision:ctx.project.revision,
    ...(detail?{changes}:{editCount:changes.length}),
    ...(status==="draft"&&detail&&{confirmation:draft.confirmation}),
    ...(ctx.remote&&status==="draft"&&detail&&{desktopReview:reviewCode(ctx,draft)}),
    ...(status==="applied"&&{verified:true}),
    ...(status==="unknown"&&{safeToRetry:false}),
  };
}

async function materialContext(ctx:OperationContext,location:ExecutionLocation):Promise<ChangeMaterialContext>{
  const {workspaceId,groupId,projectId,preferenceKey:key,revision}=ctx.project;
  const cap=executionCapabilityFor(ctx.source);
  const base={owner:{workspaceId,groupId,projectId},key,revision,project:ContractProjectSchema.parse(ctx.project.snapshot.project)};
  if(ctx.remote&&(cap.kind!=="online"||location.kind!=="agent")) throw new Error("change-material-location");
  if(cap.kind==="local") return {...base,source:{kind:"local",root:cap.root,store:ctx.secretStore,credentialPrivateRoot:ctx.credentialPrivateRoot}};
  const {items,bindingVersion}=await materialsCatalogue(ctx);
  const agents=location.kind==="agent"?await ctx.source.agents?.(projectId,ctx.signal):undefined;
  return {...base,source:{kind:"online",items,bindingVersion,agents}};
}
async function selectedMaterials(ctx:OperationContext,edits:unknown[]) {
  const selected=proposalMaterialEdits(edits);
  if(selected.length) return selectChangeMaterials(await materialContext(ctx,selected[0]!.location),selected);
}
async function preview(ctx:OperationContext,input:z.infer<typeof previewInput>) {
  if(input.revision!==ctx.project.revision) throw new Error("change-conflict");
  if(input.desktopReview && (ctx.remote||input.previousProposalId||!input.edits)) throw new Error("operation-forbidden");
  const journal=store(ctx);
  const previous=input.previousProposalId?journal.get(input.previousProposalId):undefined;
  if(previous?.status==="unknown") throw new Error("change-reconcile-first");
  const edits=z.array(editSchema).min(1).max(100).parse(input.edits??previous?.edits);
  const before=ContractProjectSchema.parse(ctx.project.snapshot.project);
  const sourceProjectRef=input.sourceProjectRef??previous?.sourceProjectRef;
  const sourceRevision=input.sourceRevision??previous?.sourceRevision;
  const origin=await copyOrigin(ctx,sourceProjectRef,sourceRevision);
  const sourceOwner=origin&&{workspaceId:origin.workspaceId,groupId:origin.groupId,projectId:origin.projectId};
  const reviewedProposalId=input.desktopReview?.slice(7,43);
  if(reviewedProposalId && input.desktopReview!==reviewCode(ctx,{
    proposalId:reviewedProposalId,revision:input.revision,edits,sourceOwner,sourceRevision,
  })) throw new Error("change-review-mismatch");
  const {project,changes,after}=applyEdits(before,edits,origin&&ContractProjectSchema.parse(origin.snapshot.project),await selectedMaterials(ctx,edits));
  const capability=executionCapabilityFor(ctx.source);
  if(capability.kind==="local") await assertLocalChangeDependencies(capability.root,ctx.project.groupId,before,project,changes,
    await readLocalStressPlans(capability.root,ctx.project,ctx.signal));
  if(after===ctx.project.snapshot.definitionRevision) throw new Error("change-empty");
  const delta=projectChangeDelta(before,project);
  await proposalCandidate(before,{after,delta});
  ctx.signal.throwIfAborted();
  const draft=journal.create({edits,changes,after,delta,revision:input.revision,generation:generation(ctx),
    ...(origin&&{sourceProjectRef,sourceRevision,sourceOwner}),
    ...(previous&&{previousProposalId:previous.proposalId})});
  return {...view(ctx,draft),...(previous&&{previousChanges:previous.changes}),...(reviewedProposalId&&{reviewedProposalId})};
}

export async function prepareSave(ctx:OperationContext,draft:Pick<StoredProposal,"revision"|"changes"|"delta">,next:ContractProject) {
  const {source,project,registry,signal}=ctx;
  const capability=executionCapabilityFor(source);
  await capability.authenticate(signal);
  if(capability.kind==="local") {
    const state=await loadWorkspace(registry,capability.root);
    assertWorkspaceUsable(state);
    const projects=state.workspace.groups.find(g=>g.id===project.groupId)?.projects;
    const current=projects?.find(p=>p.id===project.projectId);
    if(!projects||!current||current.id!==next.id||state.workspace.id!==project.workspaceId
      ||createProjectSnapshot(current).definitionRevision!==draft.revision) throw new Error("change-conflict");
    const old=listContractWorkspaceDefinitionFiles(state.workspace);
    await assertLocalChangeDependencies(capability.root,project.groupId,current,next,draft.changes,
      await readLocalStressPlans(capability.root,project,signal));
    projects[projects.indexOf(current)]=next;
    const retained=new Set(listContractWorkspaceDefinitionFiles(state.workspace));
    const options={expectedRevision:state.revision,deletions:old.filter(file=>!retained.has(file)),preserveUnchanged:true};
    return async()=>{await registry.getStorage()!.save(capability.root,state.workspace,options);};
  }
  if (!capability.projectRequest||project.binding.kind!=="online") throw new Error("change-unavailable");
  const request=capability.projectRequest(project.projectId,signal);
  const body=AssetDeltaSchema.parse({...draft.delta,format:"contract-files-v1",contractProjectId:next.id,
    expectedVersion:project.binding.projectVersion,expectedGroupId:project.groupId});
  return async()=>{
    const assets=await request("PUT", "workspaces/"+project.workspaceId+"/projects/"+project.projectId+"/assets", body, ProjectAssetsSchema);
    if(assets.workspaceId!==project.workspaceId||assets.projectId!==project.projectId||assets.groupId!==project.groupId
      ||assets.contractProjectId!==next.id||assets.version===body.expectedVersion) throw new Error("change-scope-mismatch");
  };
}

async function apply(ctx:OperationContext,{proposalId,confirmation}:{proposalId:string;confirmation:string}) {
  const journal=store(ctx);
  const draft=journal.get(proposalId);
  if(draft.confirmation!==confirmation) throw new Error("change-confirmation-required");
  if(draft.status==="unknown"||draft.status==="applied") return view(ctx,draft);
  if(draft.status==="conflict"||draft.revision!==ctx.project.revision||draft.generation!==generation(ctx)) {
    if(draft.status==="draft") journal.conflict(draft);
    throw new Error("change-conflict");
  }
  const next=await proposalCandidate(ContractProjectSchema.parse(ctx.project.snapshot.project),draft);
  const save=await prepareSave(ctx,draft,next);
  await selectedMaterials(ctx,draft.edits);
  try {await copyOrigin(ctx,draft.sourceProjectRef,draft.sourceRevision);}
  catch(error) {
    if(error instanceof Error&&["change-conflict","project-scope-mismatch","operation-forbidden"].includes(error.message))
      journal.conflict(draft);
    throw error;
  }
  ctx.signal.throwIfAborted();
  if(!journal.claim(draft)) return view(ctx,journal.get(proposalId));
  try {
    ctx.onDispatch?.({proposalId});
    await save();
  } catch(error) {
    if(error instanceof WorkspaceStorageError||
      (error instanceof ExecutionHttpError&&[400,401,403,404,409,412,422].includes(error.status))) {
      journal.reject(draft);
      return view(ctx,journal.get(proposalId));
    }
    return view(ctx,{...draft,status:"unknown"});
  }
  try {
    const current=await selectedProject(ctx.source,{projectRef:projectReference(ctx.source,ctx.project)},ctx.signal);
    if(current.snapshot.definitionRevision===draft.after) {
      journal.verify(draft,current.revision);
      return view({...ctx,project:current},journal.get(proposalId));
    }
  } catch {
    // A missing response can mean that the write committed. Only a scoped reread may settle it.
  }
  return view(ctx,{...draft,status:"unknown"});
}

export const changeOperations:Operation[]=[
  {name:"changes-materials",description:"列出项目在指定位置的已有材料。凭据索引与文件元数据仍需运行前校验。",access:"write",
    input:z.object({location:ExecutionLocationSchema}),async execute(ctx,{location}){
      const {items}=await changeMaterialInventory(await materialContext(ctx,location),location);
      return {revision:ctx.project.revision,location,items};
    }},
  {name:"changes-dataset",description:"按列和行导出指定数据集，隐藏敏感值。",access:"write",
    input:z.object({id:z.string().uuid(),offset:z.number().int().nonnegative().default(0),limit:z.number().int().min(1).max(100).default(25)}),
    async execute(ctx,{id,offset,limit}){
      const dataset=ctx.project.snapshot.project.datasets?.find(d=>d.id===id);
      if(!dataset) throw new Error("change-target-unavailable");
      return {id,revision:ctx.project.revision,columns:dataset.columns.map(redactAiText),
        rows:safeAiValue(dataset.rows.slice(offset,offset+limit)),total:dataset.rows.length,
        ...(offset+limit<dataset.rows.length&&{nextOffset:offset+limit})};
    }},
  {name:"changes-environment",description:"查看环境继承后非敏感变量、模块地址及其来源。",access:"write",input:z.object({id:z.string().min(1)}),
    async execute(ctx,{id}){
      const environments=ctx.project.snapshot.project.environments;
      const chain=new Set<string>();
      let current=environments.find(e=>e.id===id);
      if(!current) throw new Error("change-target-unavailable");
      const vars=new Map<string,{key:string;value:unknown;source:string}>(),urls=new Map<string,{key:string;value:unknown;source:string}>();
      while(current){
        if(chain.has(current.name)) throw new Error("change-invalid-reference");
        chain.add(current.name);
        for(const [table,values] of [[vars,current.variables],[urls,current.baseUrls]] as const) {
          for(const [key,value] of Object.entries(values)) if(!table.has(key))
            table.set(key,{key:redactAiText(key),value:safeAiValue(value,key),source:redactAiText(current.name)});
        }
        if(!current.extends) break;
        const matches=environments.filter(e=>e.name===current!.extends);
        if(matches.length!==1) throw new Error("change-invalid-reference");
        current=matches[0];
      }
      return {id,revision:ctx.project.revision,variables:[...vars.values()],baseUrls:[...urls.values()]};
    }},
  {name:"changes-preview",description:"按项目版本预览业务变更。可用 previousProposalId 重新计算原提案。",access:"write",input:previewInput,execute:preview},
  {name:"changes-apply",description:"以提案 ID 和本次确认值应用变更，重读验证，不运行接口。",access:"write",
    input:byId.extend({confirmation:z.string().regex(/^[a-f0-9]{64}$/)}),execute:apply},
  {name:"changes-list",description:"查看当前主体在这个项目里的提案。",access:"write",input:z.object({}),
    async execute(ctx){return {items:store(ctx).list().map(d=>view(ctx,d,false))};}},
  {name:"changes-get",description:"恢复指定提案，查看原始版本、差异和当前状态。",access:"write",input:byId,
    async execute(ctx,{proposalId}){return view(ctx,store(ctx).get(proposalId));}},
  {name:"changes-discard",description:"放弃提案，不修改正式项目。",access:"write",input:byId,
    async execute(ctx,{proposalId}){store(ctx).discard(proposalId);return {proposalId,status:"discarded"};}},
  {name:"changes-reconcile",description:"重读项目核对写入结果，不重复发送写入。",access:"write",input:byId,
    async execute(ctx,{proposalId}){
      const journal=store(ctx),draft=journal.get(proposalId);
      if(draft.status==="unknown"&&ctx.project.snapshot.definitionRevision===draft.after) journal.verify(draft,ctx.project.revision);
      return view(ctx,journal.get(proposalId));
    }},
];
