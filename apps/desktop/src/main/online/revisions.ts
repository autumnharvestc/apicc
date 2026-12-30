import { z } from "zod";
import { ExecutionSnapshotSchema, ProjectAssetsSchema } from "@apitern/execution/contract";
import { RevisionEntrySchema, type RevisionInput, type RevisionResult } from "../../shared/revisions.js";
import { createExecutionRequest } from "./client.js";
import { assertAssetsScope, readOnlineProject, onlineProjectDelta } from "./projectAssets.js";
import type { OnlineSession } from "./session.js";

export async function onlineRevision(session:OnlineSession,input:RevisionInput):Promise<RevisionResult> {
  if(input.operation==="recordRestore" || input.scope.kind!=="online") throw Error("revision-project-unavailable");
  const {context}=input.scope;
  const binding=session.captureExecution(context);
  const request=createExecutionRequest(binding,session.controlFetch);
  const base=`workspaces/${context.scope.workspaceId}/projects/${context.scope.projectId}`;
  if(input.operation==="resolveSnapshot") {
    const fixed=await request("GET",base+"/execution-snapshots/"+input.snapshotId,undefined,ExecutionSnapshotSchema);
    binding.assertCurrent();
    const {assets}=fixed;
    if(fixed.snapshotId!==input.snapshotId || assets.contractProjectId!==input.contractProjectId ||
      assets.workspaceId!==context.scope.workspaceId || assets.groupId!==context.scope.groupId ||
      assets.projectId!==context.scope.projectId || assets.manifestHash!==input.manifestHash)
      throw Error("revision-unavailable");
    return {version:assets.version};
  }
  const path=base+"/revisions";
  const expectedGroupId=context.scope.groupId;
  const groupQuery="?expectedGroupId="+encodeURIComponent(expectedGroupId);
  if(input.operation==="list") return {entries:await request("GET",path+groupQuery,undefined,z.array(RevisionEntrySchema))};
  const target=path+"/"+input.version;
  if(input.operation==="pin" || input.operation==="unpin") {
    await request("POST",target+(input.operation==="pin"?"/checkpoint":"/unpin"),
      {name:input.name,expectedGroupId,...(input.operation==="pin"?{note:input.note}:{})},z.undefined());
    return {};
  }
  if(input.operation==="read"){
    const snapshot=await request("GET",target+groupQuery,undefined,ProjectAssetsSchema);
    if(snapshot.groupId!==expectedGroupId) {
      const current=await request("GET",base+"/assets",undefined,ProjectAssetsSchema);
      assertAssetsScope(current,context);
      if(current.format!=="contract-files-v1" || current.contractProjectId!==snapshot.contractProjectId)
        throw Error("revision-unavailable");
    }
    // Only revision reads may use the recorded group. Workspace, stable project
    // identity and the decoded contract are still checked by readOnlineProject.
    const view=await readOnlineProject(snapshot,{...context,scope:{...context.scope,groupId:snapshot.groupId}});
    binding.assertCurrent();
    if(!view.project || snapshot.version!==input.version) throw Error("revision-unavailable");
    return {project:view.project,sourceGroupId:snapshot.groupId};
  }
  const {expectedVersion,draft}=input;
  const current=await request("GET",base+"/assets",undefined,ProjectAssetsSchema);
  const before=await readOnlineProject(current,context);
  if(!before.project || current.version!==expectedVersion || (draft && draft.id!==before.project.id)) throw Error("version_conflict");
  const stored=await request("POST",target+"/restore",{expectedVersion,expectedGroupId,
    ...(draft?{draft:onlineProjectDelta(draft,current)}:{})},ProjectAssetsSchema);
  binding.invalidateTree();
  const view=await readOnlineProject(stored,context);
  binding.assertCurrent();
  if(!view.project || view.project.id!==before.project.id || stored.version===expectedVersion) throw Error("revision-unavailable");
  // Bind the editor to this write receipt. A later fetch can already contain
  // someone else's work, which still requires an explicit update preview.
  return {project:view.project,version:stored.version,restoredView:view};
}
