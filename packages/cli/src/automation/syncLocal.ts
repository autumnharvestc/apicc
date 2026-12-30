import {join} from "node:path";
import {readFile} from "node:fs/promises";
import {isDeepStrictEqual} from "node:util";
import {createNetworkProfileHost,defaultNetworkPrivateRoot} from "@apitern/core";
import type {SyncSource} from "@apitern/core/sync";
import {createDesktopSyncProviders,resolveWorkspaceDirectory,sameWorkspaceDirectory,type LocalSyncSession} from "@apitern/execution/host/synchronization";
import {createCredentialHostStore} from "../credentials.js";
import type {OperationContext} from "./operations.js";
import {selectedProject,projectReference} from "./scope.js";

// A destination grant alone cannot select credentials. The launcher may preset
// exact project bindings outside the workspace, and metadata edits can retain
// an active binding without copying its credentials to a different repository.
export async function requireLocalBinding(ctx:OperationContext,input:SyncSource,sources:readonly SyncSource[]){
  const origin=new URL(input.kind==="url"?input.url:input.repositoryUrl);
  const port=origin.port||(origin.protocol==="https:"?"443":origin.protocol==="ssh:"?"22":"80");
  if(!ctx.syncOrigins?.includes(origin.protocol+"//"+origin.hostname+":"+port))throw Error("sync-origin-not-approved");
  if(ctx.cli||(input.kind!=="git-ssh"&&!input.authRef&&!input.networkProfileRef))return;
  const {workspaceId,groupId,projectId}=ctx.project;
  const binding=(s:SyncSource)=>({
    workspaceId,groupId,projectId,moduleId:s.moduleId,kind:s.kind,
    ...(s.kind==="url"?{url:s.url}:{repositoryUrl:s.repositoryUrl}),
    ...(s.networkProfileRef&&{networkProfileRef:s.networkProfileRef}),
    ...(s.kind==="git-ssh"?{privateKeyRef:s.privateKeyRef,knownHostsRef:s.knownHostsRef,
      ...(s.passphraseRef&&{passphraseRef:s.passphraseRef})}:s.authRef&&{authRef:s.authRef}),
  });
  const requested=binding(input);
  if(sources.some(s=>!s.paused&&isDeepStrictEqual(binding(s),requested)))return;
  try{
    const file=await readFile(join(ctx.privateRoot,"sync-host","bindings.json"),{encoding:"utf8",signal:ctx.signal});
    const document=JSON.parse(file);
    if(document?.formatVersion===1&&Array.isArray(document.bindings)
      &&document.bindings.some((item:unknown)=>isDeepStrictEqual(item,requested)))return;
  }catch{ctx.signal.throwIfAborted();}
  throw Error("sync-binding-not-approved");
}

export async function localSync(ctx:OperationContext,dir:string){
  if(ctx.remote||ctx.source.identity.kind!=="local")throw Error("sync-local-only");
  const {signal,project,source}=ctx;
  const {workspaceId,projectId,groupId}=project;
  const locator={workspaceId,projectId,groupId};
  const opened=await resolveWorkspaceDirectory(dir);
  const {root}=opened;
  const check=async()=>{
    signal.throwIfAborted();
    if(!sameWorkspaceDirectory(opened,await resolveWorkspaceDirectory(dir)))throw Error("sync-root-changed");
  };
  const session:LocalSyncSession={root,locateProject:p=>p.projectId===projectId&&p.groupId===groupId&&p.workspaceId===workspaceId,
    captureDraftWriteContext:()=>({root,generation:1}),
    async runSyncContext(c,fn){
      if(c.root!==root||c.generation!==1)throw Error("sync-root-changed");
      await check();
      const current=await selectedProject(source,{projectRef:projectReference(source,project)},signal);
      if(current.revision!==project.revision)throw Error("sync-conflict");
      const result=await fn({readOnly:false},check);
      await check();
      return result;
    }};
  const store=createCredentialHostStore(ctx);
  const providers=createDesktopSyncProviders({
    session,privateRoot:join(ctx.privateRoot,"sync-host"),
    credentials:{async sourceAccess(p){
      if(!session.locateProject(p))throw Error("sync-scope");
      const host=await createNetworkProfileHost({workspaceRoot:root,project:locator,secretStore:store,
        privateRoot:ctx.networkPrivateRoot??defaultNetworkPrivateRoot()});
      return {host,secretStore:store,scope:host.scope.project};
    }},
    confirmDestination:async origin=>ctx.syncOrigins?.includes(origin)===true,
    pickTool:async()=>null,
  });
  return {api:await providers.open(locator),settings:providers.settings};
}
