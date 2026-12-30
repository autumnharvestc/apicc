import {createHash} from "node:crypto";
import {createMemberCollaborationClient,createMemberExecutionRequest,createMemberMaterialsClient,createSchedulingClient,
  type MemberExecutionContext} from "@apitern/execution/client";
import type {openMcpProfile} from "../mcp/profiles.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import type {OperationContext} from "./operations.js";

type Opened=Awaited<ReturnType<typeof openMcpProfile>>;
/** Only constructed by a trusted online source. Never return a member credential through operation data. */
export function teamClients(opened:Opened,context:MemberExecutionContext){
  const binding=opened.session.captureExecution(context);
  const options={baseUrl:binding.serverId,fetch:opened.fetch,token:async()=>{
    binding.assertCurrent();
    const value=await binding.token();
    binding.assertCurrent();
    return value;
  }};
  const {workspaceId,projectId}=context.scope;
  const collaboration=createMemberCollaborationClient({session:opened.session,fetch:opened.fetch});
  return {
    context,collaboration,materials:createMemberMaterialsClient(options),scheduling:createSchedulingClient(options),
    project:"workspaces/"+workspaceId+"/projects/"+projectId+"/",subjectId:opened.subjectId,
    actionScope:opened.actions,toolScope:opened.tools,
    request:(signal:AbortSignal)=>createMemberExecutionRequest(binding,opened.fetch,signal),
  };
}

export async function team(ctx:OperationContext,...required:string[]){
  const cap=executionCapabilityFor(ctx.source);
  if(cap.kind!=="online"||!cap.team)throw new Error("team-online-required");
  if(cap.copySourceProjectId===ctx.project.projectId)throw new Error("project-scope-mismatch");
  await cap.authenticate(ctx.signal);
  const client=cap.team(ctx.project.projectId);
  const {context,collaboration}=client;
  const {workspaceId,groupId,projectId}=context.scope;
  if(workspaceId!==ctx.project.workspaceId||groupId!==ctx.project.groupId||projectId!==ctx.project.projectId)
    throw new Error("project-scope-mismatch");
  const access=await collaboration.readAccess(context,{},ctx.signal);
  if(!access.accountEnabled||!access.member||!access.effectiveRole||required.some(need=>!access.capabilities.some(code=>code===need)))
    throw new Error("team-forbidden");
  return {...client,scope:context.scope,access,request:client.request(ctx.signal)};
}

export function confirmation(ctx:OperationContext,verb:string,payload:unknown){
  const cap=executionCapabilityFor(ctx.source);
  return createHash("sha256").update(JSON.stringify([ctx.project.preferenceKey,ctx.project.snapshot.project.id,
    ctx.project.revision,cap.kind==="online"?cap.generation:null,verb,payload])).digest("hex");
}

export function confirmed(expected:string,actual:unknown){
  if(expected!==actual)throw new Error("confirmation-required");
}
