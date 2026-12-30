import { realpathSync } from "node:fs";
import { z } from "zod";
import { aiPersonalProjectKey, createProjectSnapshot, fileStorage, listContractWorkspaceDefinitionFiles, WorkspaceStorageError,
  type ContractProject } from "@apitern/core";
import { AssetDeltaSchema, ProjectAssetsSchema, AssetVersionSchema, AttachmentMetadataSchema, AttachmentPathsSchema,
  CredentialMetadataSchema, ProjectExecutionAgentsSchema, type ExecutionLocation } from "@apitern/execution/contract";
import { assertLocalChangeDependencies, projectProposals, proposalCandidate, proposalMaterialEdits,
  selectChangeMaterials, type ChangeMaterialContext, type StoredProposal } from "@apitern/execution/host";
import { createStressPlanRepository } from "./stressPlans.js";
import type { ProposalCommand, ProposalReview } from "../shared/automationProposals.js";
import type { createSession } from "./session.js";
import type { OnlineSession } from "./online/session.js";
import { createExecutionRequest, OnlineApiError } from "./online/client.js";
import { readOnlineProject } from "./online/projectAssets.js";

type Dependencies={session:ReturnType<typeof createSession>;online?:OnlineSession;privateRoot:string};
type Scope=ProposalCommand["scope"];
type Owner={workspaceId:string;groupId:string;projectId:string};
const unavailable=():never=>{throw Error("change-unavailable");};
function revision(project:ContractProject,version?:string) {
  return (version?version+":":"")+createProjectSnapshot(project).definitionRevision;
}

async function localTarget({session}:Dependencies,scope:Extract<Scope,{kind:"local"}>) {
  const context=session.captureDraftWriteContext();
  if(context.root!==scope.root) return unavailable();
  const key=aiPersonalProjectKey({kind:"local",root:realpathSync(context.root),...scope.locator});
  async function read(locator:Owner) {
    const disk=await fileStorage.load(context.root);
    session.assertDraftWriteContext(context);
    const current=session.locateProject(locator)?.project;
    const project=disk.workspace.groups.find(g=>g.id===locator.groupId)?.projects.find(p=>p.id===locator.projectId);
    if(disk.workspace.id!==locator.workspaceId||disk.readOnly||!project||!current
       ||disk.revision!==context.revision||revision(current)!==revision(project)) return unavailable();
    return {project,revision:revision(project)};
  }
  return {key,owner:scope.locator,read,async materials(){return {kind:"local" as const,root:context.root};},async save(next:ContractProject) {
    await session.runSyncContext(context,async (view,assertDirectory)=>{
      session.assertDraftWriteContext(context);
      if(view.readOnly) return unavailable();
      const rows=view.workspace.groups.find(g=>g.id===scope.locator.groupId)?.projects??unavailable();
      const index=rows.findIndex(p=>p.id===scope.locator.projectId);
      if(index<0||rows[index]!.id!==next.id) return unavailable();
      const old=listContractWorkspaceDefinitionFiles(view.workspace);
      rows[index]=next;
      const keep=new Set(listContractWorkspaceDefinitionFiles(view.workspace));
      await fileStorage.save(context.root,view.workspace,{expectedRevision:context.revision,
        deletions:old.filter(file=>!keep.has(file)),preserveUnchanged:true,assertDirectory});
    });
  }};
}
function onlineTarget({online}:Dependencies,scope:Extract<Scope,{kind:"online"}>) {
  if(!online) return unavailable();
  const {context}=scope;
  const binding=online.captureExecution(context);
  const key=aiPersonalProjectKey({kind:"online",serverUrl:binding.serverId.replace(/\/api\/v1$/,""),memberId:binding.userId,...context.scope});
  const request=createExecutionRequest(binding,online.controlFetch);
  const path=(owner:Owner)=>"workspaces/"+owner.workspaceId+"/projects/"+owner.projectId+"/assets";
  async function read(owner:Owner) {
    if(owner.workspaceId!==context.scope.workspaceId||![owner.projectId,owner.groupId].every(id=>/^[1-9]\d*$/.test(id)))
      return unavailable();
    const view=await readOnlineProject(await request("GET",path(owner),undefined,ProjectAssetsSchema),{...context,scope:owner});
    binding.assertCurrent();
    if(!view.project) return unavailable();
    return {project:view.project,revision:revision(view.project,view.assets.version)};
  }
  async function materials(location:ExecutionLocation):Promise<ChangeMaterialContext["source"]> {
    const {workspaceId,projectId}=context.scope;
    const prefix="workspaces/"+workspaceId+"/projects/"+projectId+"/";
    const credentials=await request("GET",prefix+"credentials",undefined,z.array(CredentialMetadataSchema));
    const attachments=await request("GET",prefix+"attachments",undefined,z.array(AttachmentMetadataSchema));
    const bindings=await request("GET",prefix+"attachment-bindings",undefined,
      z.object({version:AssetVersionSchema,attachmentPaths:AttachmentPathsSchema}).strict());
    const agents=location.kind==="agent"?await request("GET",prefix+"execution-agents",undefined,ProjectExecutionAgentsSchema):undefined;
    binding.assertCurrent();
    return {kind:"online",bindingVersion:bindings.version,agents,items:[
      ...credentials.map(({refId,version,status})=>({kind:"credential" as const,materialRef:refId,version,status})),
      ...attachments.map(({refId,version,hash})=>({kind:"attachment" as const,materialRef:refId,version,hash,status:"available",
        paths:Object.entries(bindings.attachmentPaths).filter(([,v])=>v.refId===refId&&v.version===version&&v.hash===hash).map(([path])=>path)})),
    ]};
  }
  return {key,owner:context.scope,read,materials,async save(next:ContractProject,draft:StoredProposal) {
    const delta=AssetDeltaSchema.parse({...draft.delta,format:"contract-files-v1",contractProjectId:next.id,
      expectedVersion:draft.revision.split(":")[0],expectedGroupId:context.scope.groupId});
    const result=await request("PUT",path(context.scope),delta,ProjectAssetsSchema);
    binding.assertCurrent();
    binding.invalidateTree();
    const view=await readOnlineProject(result,context);
    if(!view.project||revision(view.project)!==draft.after) return unavailable();
  }};
}

/** Desktop independently captures the active subject and current project. No proposal paths or payloads cross IPC. */
export async function automationProposal(deps:Dependencies,input:ProposalCommand):Promise<ProposalReview> {
  const {scope}=input;
  const target=scope.kind==="local"?await localTarget(deps,scope):onlineTarget(deps,scope);
  const current=await target.read(target.owner);
  const journal=projectProposals(deps.privateRoot,target.key,current.project.id);
  if(input.operation==="discard") journal.discard(input.id);
  if(input.operation==="apply"||input.operation==="reconcile") {
    const draft=journal.get(input.id);
    if(input.operation==="reconcile"&&draft.status==="unknown"&&revision(current.project)===draft.after)
      journal.verify(draft,current.revision);
    if(input.operation==="apply"&&draft.status==="draft") {
      if(draft.confirmation!==input.confirmation) throw Error("change-confirmation-required");
      if(draft.revision!==current.revision||draft.sourceProjectRef&&(!draft.sourceOwner
        ||(await target.read(draft.sourceOwner)).revision!==draft.sourceRevision)){
        journal.conflict(draft);
        throw Error("change-conflict");
      }
      const next=await proposalCandidate(current.project,draft);
      const edits=proposalMaterialEdits(draft.edits);
      if(edits.length) await selectChangeMaterials({...current,key:target.key,owner:target.owner,
        source:await target.materials(edits[0]!.location)},edits);
      if(scope.kind==="local") await assertLocalChangeDependencies(scope.root,scope.locator.groupId,current.project,next,
        draft.changes,createStressPlanRepository(scope.root).list(scope.locator));
      if(journal.claim(draft)){
        let savedReply=false;
        try {
          await target.save(next,draft);
          savedReply=true;
          const refreshed=scope.kind==="local"?await localTarget(deps,scope):target;
          const saved=await refreshed.read(target.owner);
          if(revision(saved.project)===draft.after) journal.verify(draft,saved.revision);
          return automationProposal(deps,{operation:"list",scope});
        } catch(error) {
          if(!savedReply&&(error instanceof WorkspaceStorageError||
            error instanceof OnlineApiError&&[400,401,403,404,409,412,422].includes(error.status))) journal.reject(draft);
          // Preserve the claimed intent for read-only reconciliation on the next refresh.
        }
      }
    }
  }
  return {projectName:current.project.name,projectId:target.owner.projectId,revision:current.revision,
    proposals:journal.list().map(row=>{
      const status=row.status==="draft"&&row.revision!==current.revision?"conflict":row.status;
      return {id:row.proposalId,revision:row.revision,created:row.created,changes:row.changes,status,
        ...(row.sourceOwner&&{sourceProjectId:row.sourceOwner.projectId,sourceRevision:row.sourceRevision}),
        ...(status==="draft"&&{confirmation:row.confirmation})};
    })};
}
