/**
 * A service owns one current device and zero or more resident workspaces.
 * Navigation, device rotation and workspace contents have separate lifetimes.
 * Only authentication requests may be retried. Business operations are issued once.
 */
import { z } from "zod";
import { activityReceipt, OnlineConflictError, type OnlineClient } from "./client.js";
import type { OnlineExecutionContext } from "../../shared/online/execution.js";
import type { TokenStore } from "./tokenStore.js";
import { createDeviceGrants, diagnosis, type Device } from "./deviceGrant.js";
import { normalizeOnlineBaseUrl, onlineWorkspaceKey, type OnlineOwner } from "../../shared/online/ownership.js";
import { onlineTreeToDto } from "../../shared/online/tree.js";
export { onlineTreeToDto } from "../../shared/online/tree.js";
import type {
  OnlineDeleteOutcome, OnlineFilesBatchInput, OnlineFileDeleteInput, OnlineFilePutInput, OnlineFilesGetInput,
  OnlineLoginInput, OnlineLoginOutput, OnlineProjectMappingInput, OnlinePushOutcome, OnlineRegisterChannelInput,
  OnlineResumeOutput, OnlineWorkspaceCreateInput, OnlineWorkspaceOpenInput, OnlineWorkspaceView,
} from "../../shared/online/types.js";
import { enterpriseLogin, openProviderLogout, readDevices, securityRequest } from "./enterprise.js";
import type { OnlineConnectionInput, OnlineConnectionStatus, OnlineIdentityInput } from "../../shared/online/identity.js";
import type { OnlineBatchResult, OnlineFilesResult, OnlineGroup, OnlineLoginResult, OnlineMappingResult, OnlineTree, OnlineUser, OnlineWorkspaceCreated, OnlineWorkspaceSummary } from "../../shared/online/contract.js";

export interface OnlineWorkspaceState {
  id: string;
  name: string;
  myRole: OnlineWorkspaceOpenInput["myRole"];
}
export interface OnlineSessionDeps {
  onExpired?: (event: OnlineOwner) => void;
  openExternal?: (url:string)=>Promise<void>;
  fetch?: typeof fetch;
  createClient: (baseUrl:string,hooks:{onUnauthorized:()=>void;onActivity?:(at:string,sent:number)=>void})=>OnlineClient;
  tokenStore: TokenStore;
}

interface Workspace {
  owner?: OnlineOwner;
  state: OnlineWorkspaceState;
  treeCache: {tree:OnlineTree;groups:OnlineGroup[]} | null;
  treeGeneration: number;
}
type Scope = Partial<OnlineOwner>;
type DeviceRow = Awaited<ReturnType<typeof readDevices>>[number];
const changed = () => Error("online-session-changed");
const mismatch = () => Error("online-workspace-server-conflict");
const signedOut = () => Error("online-not-signed-in");
function sameOwner(a?:Scope|null,b?:Scope|null) { return a?.baseUrl===b?.baseUrl && a?.userId===b?.userId; }
function ownerOf(input?:Scope):OnlineOwner|undefined {
  if (input?.baseUrl===undefined && input?.userId===undefined) return;
  if (!input.baseUrl || !input.userId) throw mismatch();
  return {baseUrl:normalizeOnlineBaseUrl(input.baseUrl),userId:input.userId};
}
function key(owner:OnlineOwner|null|undefined,id:string) {
  return owner ? onlineWorkspaceKey(owner.baseUrl,owner.userId,id) : JSON.stringify([null,null,id]);
}
const rememberView = (device:Device) => device.remember===undefined ? {} : {remember:device.remember};

export function createOnlineSession(deps: OnlineSessionDeps) {
  const wire=deps.fetch ?? globalThis.fetch;
  const store=deps.tokenStore;
  const devices=new Map<string,Device>();
  const workspaces=new Map<string,Workspace>();
  // A pointer is restored per confirmed owner. A parked service is never a fallback for the active one.
  const pointers=new Map<string,string>();
  const clocks=new WeakMap<Device,{device:DeviceRow;at?:string;received?:number}>();
  let current:Device|null=null;
  let generation=0;
  let pending:{owner:unknown;baseUrl:string;controller:AbortController}|undefined;
  let deferredRejection:Device|undefined;
  let resuming:{baseUrl:string;generation:number;promise:Promise<OnlineResumeOutput>}|undefined;

  function cancelIdentity(owner?:unknown) {
    if (!pending || owner!==undefined && owner!==pending.owner) return;
    pending.controller.abort();
    pending=undefined;
  }
  function activeKey() { return pointers.get(current?.baseUrl ?? ""); }
  function activeWorkspace() {
    const selected=activeKey();
    const entry=selected ? workspaces.get(selected) : undefined;
    return entry && sameOwner(entry.owner,current) ? entry : undefined;
  }
  function clearTrees(baseUrl:string) {
    for (const ws of workspaces.values()) if (ws.owner?.baseUrl===baseUrl) {
      ws.treeCache=null;
      ws.treeGeneration++;
    }
  }
  function dropWorkspaces(baseUrl:string) {
    for (const [id,entry] of workspaces) if (entry.owner?.baseUrl===baseUrl) workspaces.delete(id);
    pointers.delete(baseUrl);
  }
  function assertCompatible(baseUrl:string,userId:string) {
    for (const entry of workspaces.values()) {
      if (entry.owner?.baseUrl===baseUrl && entry.owner.userId!==userId) throw Error("online-owner-mismatch");
    }
  }

  function isRegistered(device:Device) { return devices.get(device.baseUrl)===device; }
  function invalidate(raw:string) {
    const baseUrl=normalizeOnlineBaseUrl(raw);
    devices.delete(baseUrl);
    if (current?.baseUrl===baseUrl) current=null;
    clearTrees(baseUrl);
    store.clear(baseUrl);
  }
  function expire(device:Device) {
    if (!isRegistered(device)) return;
    if (pending?.baseUrl===device.baseUrl) { deferredRejection=device; return; }
    const {baseUrl,userId}=device;
    invalidate(baseUrl);
    if (userId) deps.onExpired?.({baseUrl,userId});
  }
  const grants=createDeviceGrants(store,wire,isRegistered,expire);

  // A server acknowledgement may cover the next coalesced foreground tick.
  // Never infer renewal from typing, a GET, or the local wall clock.
  function rememberWrite(device:Device,at:string|null,sent:number) {
    const clock=clocks.get(device);
    if (current!==device || !clock?.device.serverTime || !at ||
        !(Date.parse(at)>Date.parse(clock.at ?? clock.device.serverTime)) ||
        Date.parse(at)>=Date.parse(clock.device.expiresAt)) return;
    clock.at=at;
    clock.received=sent;
  }
  async function rejected(device:Device) {
    if (!isRegistered(device)) return;
    if (!device.refreshToken) { expire(device); return; }
    // A shorter server policy may invalidate access before the advertised time.
    // Check the device once, without retrying the rejected operation.
    device.renewAt=0;
    try { await grants.rotate(device,"refresh"); }
    catch (error) { if (isRegistered(device)) diagnosis("refresh",error); }
  }
  function newDevice(baseUrl:string):Device {
    const client=deps.createClient(baseUrl,{
      onActivity:(at,sent)=>rememberWrite(device,at,sent),
      onUnauthorized:()=>rejected(device),
    });
    const device:Device={baseUrl,client,userId:""};
    return device;
  }
  function restoredDevice(baseUrl:string) {
    const existing=devices.get(baseUrl);
    if (existing) return existing;
    const saved=store.load(baseUrl);
    if (!saved) return;
    const device=newDevice(baseUrl);
    if (!grants.restore(device,saved)) return;
    devices.set(baseUrl,device);
    return device;
  }

  function requireDevice(scope?:Scope,workspaceId?:string) {
    const device=current;
    if (!device) throw signedOut();
    const owner=ownerOf(scope);
    if (owner && !sameOwner(owner,device)) throw mismatch();
    if (!owner && workspaceId!==undefined) {
      // Old, unscoped callers may never choose between identical server IDs.
      for (const entry of workspaces.values()) {
        if (entry.state.id===workspaceId && entry.owner && !sameOwner(entry.owner,device)) throw mismatch();
      }
    }
    return device;
  }

  function guard(device:Device) {
    const captured=generation;
    return () => { if (device!==current || captured!==generation) throw changed(); };
  }

  async function request<T>(device:Device,call:(client:OnlineClient)=>Promise<T>):Promise<T> {
    const check=guard(device);
    const renewal=grants.ensure(device);
    if (renewal) { await renewal; check(); }
    const result=await call(device.client).catch(error=>{
      // A 409 contains server-specific file metadata, just like a successful read.
      if (error instanceof OnlineConflictError) check();
      throw error;
    });
    check();
    return result;
  }

  async function mutate<T>(input:Scope & {workspaceId:string},call:(client:OnlineClient)=>Promise<T>,dirty:(result:T)=>boolean) {
    const device=requireDevice(input,input.workspaceId);
    const entry=workspaces.get(key(device,input.workspaceId));
    return request(device,async client=>{
      const result=await call(client);
      if (entry && dirty(result)) { entry.treeCache=null; entry.treeGeneration++; }
      return result;
    });
  }

  /** Used by execution, materials, sharing and scheduling. Replace only a
   * verified bearer on its own control endpoint, before the first dispatch. */
  const controlFetch:typeof fetch=async(input,init)=>{
    const device=current;
    const req=input instanceof Request ? input : undefined;
    const headers=new Headers(init?.headers ?? req?.headers);
    const auth=headers.get("Authorization");
    const url=new URL(req?.url ?? String(input));
    if (!auth?.startsWith("Bearer ")) return wire(input,{...init,redirect:"error"});
    if (!device?.client.token || auth!=="Bearer "+device.client.token ||
        !url.href.startsWith(device.baseUrl+"/api/v1/") || url.username || url.password) throw changed();
    const check=guard(device);
    const renewal=grants.ensure(device);
    if (renewal) { await renewal; check(); }
    const token=device.client.token;
    if (!token) throw changed();
    if (auth!=="Bearer "+token) {
      headers.set("Authorization","Bearer "+token);
      init={...init,headers};
    }
    const sent=performance.now();
    const response=await wire(input,{...init,redirect:"error"});
    if (response.status===401) {
      const body=await response.clone().json().catch(()=>null) as {code?:string}|null;
      if (current===device && token===device.client.token && (body?.code==="unauthorized" || body?.code==="token_expired")) {
        try { check(); } catch { return response; }
        await rejected(device);
      }
    } else {
      // A rejected response can carry a server's private conflict details.
      check();
      const method=init?.method ?? req?.method ?? "GET";
      if (response.ok && token===device.client.token && !["GET","HEAD","OPTIONS"].includes(method.toUpperCase())) {
        rememberWrite(device,activityReceipt(response.headers),sent);
      }
    }
    return response;
  };

  function openWorkspace(input:OnlineWorkspaceOpenInput) {
    const owner=current ? ownerOf(requireDevice(input,input.workspaceId)) : undefined;
    if (!owner && ownerOf(input)) throw signedOut();
    const id=key(owner,input.workspaceId);
    const entry:Workspace={owner,state:{id:input.workspaceId,name:input.name,myRole:input.myRole},treeCache:null,treeGeneration:0};
    workspaces.set(id,entry);
    pointers.set(owner?.baseUrl ?? "",id);
    return () => {
      if (workspaces.get(id)===entry) closeWorkspace(input.workspaceId,owner);
    };
  }

  function activateWorkspace(workspaceId:string,scope?:Scope) {
    if (!current) throw Error("online-workspace-not-open");
    const device=requireDevice(scope,workspaceId);
    const id=key(device,workspaceId);
    let entry=workspaces.get(id);
    // A pre-authentication placeholder never contains a tree or a credential.
    const placeholder=key(null,workspaceId);
    if (!entry && !ownerOf(scope) && workspaces.has(placeholder)) {
      entry=workspaces.get(placeholder)!;
      workspaces.delete(placeholder);
      pointers.delete("");
      entry.owner=ownerOf(device);
      workspaces.set(id,entry);
    }
    if (!entry) throw Error("online-workspace-not-open");
    pointers.set(device.baseUrl,id);
  }

  function closeWorkspace(workspaceId?:string,scope?:Scope) {
    const owner=ownerOf(scope) ?? current;
    const base=owner?.baseUrl ?? "";
    const id=workspaceId===undefined ? pointers.get(base) : key(owner,workspaceId);
    if (!id || !sameOwner(workspaces.get(id)?.owner,owner)) return;
    workspaces.delete(id);
    if (pointers.get(base)===id) pointers.delete(base);
  }

  async function getTreeView(workspaceId:string,fresh=false,scope?:Scope):Promise<OnlineWorkspaceView> {
    if (!current && !activeWorkspace()) throw Error("online-workspace-not-open");
    const device=requireDevice(scope,workspaceId);
    const entry=activeWorkspace();
    if (!entry || entry.state.id!==workspaceId) throw Error("online-workspace-not-open");
    const check=guard(device);
    const stillHere=()=>{
      check();
      if (entry!==activeWorkspace()) throw changed();
    };
    if (fresh) { entry.treeGeneration++; entry.treeCache=null; }
    while (!entry.treeCache) {
      const stamp=entry.treeGeneration;
      const tree=await request(device,client=>client.getTree(workspaceId));
      stillHere();
      if (tree.workspaceId!==workspaceId) throw mismatch();
      const groups=await request(device,client=>client.listGroups(workspaceId)).catch(()=>[] as OnlineGroup[]);
      stillHere();
      if (stamp===entry.treeGeneration) entry.treeCache={tree,groups};
    }
    const {state,treeCache}=entry;
    const groupNames=new Map(treeCache.groups.map(g=>[g.id,g.name]));
    return {workspaceId:state.id,name:state.name,myRole:state.myRole,projects:treeCache.tree.projects,
      tree:onlineTreeToDto(treeCache.tree,state.name,groupNames)};
  }

  async function connection(input:OnlineConnectionInput):Promise<OnlineConnectionStatus> {
    const secureStorage=store.available?.() ?? false;
    let baseUrl:string;
    try { baseUrl=normalizeOnlineBaseUrl(input.baseUrl); }
    catch (error) {
      if (input.action!=="remove" || !store.removeLegacyKey) throw error;
      store.removeLegacyKey(input.baseUrl);
      return {secureStorage,hasSession:false,revocationPending:true};
    }
    if (input.action==="test") {
      // No profile read, connection selection, Authorization, cookies or project material.
      await deps.createClient(baseUrl,{onUnauthorized:()=>undefined}).authConfig();
      return {secureStorage,hasSession:false};
    }
    if (input.action==="remove") {
      const device=restoredDevice(baseUrl);
      if (pending?.baseUrl===baseUrl) cancelIdentity();
      if (current?.baseUrl===baseUrl || resuming?.baseUrl===baseUrl) generation++;
      invalidate(baseUrl);
      dropWorkspaces(baseUrl);
      store.setHint?.(baseUrl);
      const released=!device || await grants.release(device);
      return {secureStorage,hasSession:false,...(!released?{revocationPending:true}:{})};
    }
    const device=devices.get(baseUrl);
    const hint=store.getHint?.(baseUrl);
    const saved=!device && !!store.load(baseUrl);
    return {secureStorage,hasSession:!!device || saved,...hint,
      ...(device ? rememberView(device) : saved ? {remember:true} : {}),
      ...(device?.user ? {user:device.user,userId:device.user.id} : {})};
  }

  async function login(input:OnlineLoginInput,owner?:unknown):Promise<OnlineLoginOutput> {
    const baseUrl=normalizeOnlineBaseUrl(input.baseUrl);
    cancelIdentity();
    const attempt=++generation;
    const controller=new AbortController();
    pending={baseUrl,owner,controller};
    const stale=()=>controller.signal.aborted || attempt!==generation;
    const remember=input.remember===undefined ? undefined : input.remember && store.available?.()===true;
    const device=newDevice(baseUrl);
    const started=performance.now();
    try {
      let result:OnlineLoginResult;
      if ("method" in input) {
        if (!deps.openExternal) throw Error("enterprise-login-requires-connected-server");
        result=await enterpriseLogin(baseUrl,deps.openExternal,wire,controller.signal,input.provider,remember);
        device.client.setToken(result.token);
      } else {
        try {
          result=await device.client.login({username:input.username,password:input.password,
            ...(input.otp?{otp:input.otp}:{}),...(remember!==undefined?{remember}:{})});
        } catch (error) {
          const code=(error as {code?:string}|null)?.code;
          if (code && ["otp_required","password_change_required","remember_disabled","invalid_credentials","network_error"].includes(code)) throw Error(code);
          throw Error("identity-operation-failed");
        }
      }
      device.user=result.user;
      device.userId=result.user.id;
      if (result.refreshToken!==undefined) grants.apply(device,result,started);
      try {
        if (stale()) throw changed();
        if (device.remember && !remember) throw Error("identity-operation-failed");
        assertCompatible(baseUrl,device.userId);
      } catch (error) {
        await grants.release(device);
        throw error;
      }
      const previous=devices.get(baseUrl) ?? (remember!==undefined ? restoredDevice(baseUrl) : undefined);
      if (device.refreshToken) {
        await grants.persist(device,stale);
      } else if (remember===undefined) {
        // Compatibility with existing callers and legacy servers only.
        // Static access tokens never acquire refresh or extended validity.
        try { store.save(baseUrl,result.token); }
        catch { store.clear(baseUrl); device.remember=false; }
      } else {
        device.remember=false;
        store.clear(baseUrl);
      }
      if (stale()) {
        await grants.release(device);
        throw changed();
      }
      devices.set(baseUrl,device);
      current=device;
      const placeholder=pointers.get("");
      const unbound=placeholder ? workspaces.get(placeholder) : undefined;
      if (unbound && !activeWorkspace() && !unbound.owner && !unbound.treeCache) activateWorkspace(unbound.state.id);
      if (remember!==undefined) clearTrees(baseUrl);
      try { store.setHint?.(baseUrl,{username:result.user.username,method:"method" in input?"oidc":"password",preferredRemember:device.remember===true}); }
      catch { console.warn("session-hint-unavailable"); }
      if (previous && (previous.refreshToken || remember!==undefined) && previous.client.token!==device.client.token) {
        await grants.release(previous);
      }
      if (stale() || current!==device) throw changed();
      return {expiresAt:device.expiresAt ?? result.expiresAt,user:result.user,...rememberView(device)};
    } finally {
      if (pending?.controller===controller) pending=undefined;
      const rejectedDevice=deferredRejection;
      if (rejectedDevice && !pending) {
        deferredRejection=undefined;
        expire(rejectedDevice);
      }
    }
  }

  async function validate(device:Device):Promise<OnlineUser> {
    const renewal=grants.ensure(device);
    if (renewal) {
      await renewal;
      if (!device.user) throw Error("identity-operation-failed");
      return device.user;
    }
    // Fence old bearer hooks when returning to a previously parked connection.
    const oldToken=device.client.token;
    if (oldToken) device.client.setToken(oldToken);
    try { return await device.client.me(); }
    catch (error) {
      // /me may have discovered an earlier access cut-off. A successful
      // credential exchange already verified the owner, so no GET is replayed.
      if (device.refreshToken && device.client.token!==oldToken && device.user && isRegistered(device)) return device.user;
      throw error;
    }
  }

  function resume(raw:string):Promise<OnlineResumeOutput> {
    const baseUrl=normalizeOnlineBaseUrl(raw);
    if (resuming?.baseUrl===baseUrl && resuming.generation===generation) return resuming.promise;
    cancelIdentity();
    const attempt=++generation;
    current=null;
    const device=restoredDevice(baseUrl);
    if (!device) return Promise.resolve({outcome:"signed-out"});
    const promise=(async():Promise<OnlineResumeOutput>=>{
      try {
        device.validation ??= validate(device).finally(()=>{device.validation=undefined;});
        const user=await device.validation;
        if (attempt!==generation || !isRegistered(device)) return {outcome:"signed-out"};
        if (device.userId && device.userId!==user.id) {
          expire(device);
          return {outcome:"signed-out"};
        }
        assertCompatible(baseUrl,user.id);
        device.userId=user.id;
        device.user=user;
        clearTrees(baseUrl);
        current=device;
        return {outcome:"restored",user,...rememberView(device)};
      } catch (error) {
        if (!isRegistered(device) || attempt!==generation) return {outcome:"signed-out"};
        diagnosis("resume",error);
        return {outcome:"retry"};
      } finally {
        if (resuming?.generation===attempt) resuming=undefined;
      }
    })();
    resuming={baseUrl,generation:attempt,promise};
    return promise;
  }

  async function logout(scope?:OnlineOwner) {
    if (scope && !devices.has(scope.baseUrl)) {
      // Expiry, MFA and password changes can remove the device before the
      // renderer confirms closing its protected workspaces.
      assertCompatible(scope.baseUrl,scope.userId);
      dropWorkspaces(scope.baseUrl);
      return;
    }
    if (scope) requireDevice(scope);
    cancelIdentity();
    generation++;
    if (!current) return;
    const device=current;
    invalidate(device.baseUrl);
    dropWorkspaces(device.baseUrl);
    await grants.release(device);
  }

  async function openPolicy(input:Extract<OnlineIdentityInput,{action:"policy"}>,device:Device) {
    const check=guard(device);
    const active=activeWorkspace();
    if (!active || active.state.id!==input.workspaceId || !deps.openExternal) throw Error("ai-policy-unavailable");
    const config=await deps.createClient(device.baseUrl,{onUnauthorized:()=>undefined}).authConfig();
    check();
    if (active!==activeWorkspace()) throw changed();
    const path="/workspaces/"+encodeURIComponent(input.workspaceId)
      +(input.projectId?"/projects/"+encodeURIComponent(input.projectId):"")+"/ai-policy";
    const response=await controlFetch(device.baseUrl+"/api/v1"+path,{
      headers:{Authorization:"Bearer "+device.client.token},signal:AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(response.status===403?"ai-policy-denied":"ai-policy-unavailable");
    const view=await response.json().catch(()=>null);
    if (!z.object({revision:z.number(),parentRevision:z.number(),requireGateway:z.boolean()}).safeParse(view).success) throw Error("ai-policy-unavailable");
    check();
    if (active!==activeWorkspace()) throw changed();
    // The renderer cannot supply an external URL, fragment, token or return path.
    const origin=new URL(config.adminOrigin ?? device.baseUrl).origin;
    try { await deps.openExternal(origin+path+"?from=desktop"); }
    catch { throw Error("ai-policy-unavailable"); }
  }

  async function identity(input:OnlineIdentityInput,owner?:unknown) {
    if (input.action==="cancel") { cancelIdentity(owner); return []; }
    const protectedAction="userId" in input;
    if (protectedAction && (!current || !sameOwner(current,ownerOf(input)))) throw changed();
    const captured=current;
    const attempt=generation;
    const checkOwner=()=>{
      if (protectedAction && (current!==captured || attempt!==generation)) throw changed();
    };
    if (input.action==="policy") { await openPolicy(input,requireDevice(input)); return []; }
    if (protectedAction && captured) {
      const renewal=grants.ensure(captured);
      if (renewal) { await renewal; checkOwner(); }
    }
    if (input.action==="forget") {
      if (!captured?.remember) throw Error("identity-operation-failed");
      await grants.rotate(captured,"forget");
      checkOwner();
      clocks.delete(captured);
      const hint=store.getHint?.(input.baseUrl);
      if (hint) store.setHint?.(input.baseUrl,{...hint,preferredRemember:false});
      return [];
    }
    if (input.action==="activity" && captured) {
      const clock=clocks.get(captured);
      if (clock?.at && clock.received!==undefined && clock.device.idleMinutes) {
        const elapsed=performance.now()-clock.received;
        const instant=Date.parse(clock.at)+elapsed;
        if (elapsed>=0 && elapsed<Math.min(300000,clock.device.idleMinutes*20000) && instant<Date.parse(clock.device.expiresAt)) {
          const device={...clock.device,lastUsedAt:clock.at,serverTime:new Date(instant).toISOString()};
          clocks.set(captured,{device});
          return [device];
        }
      }
    }
    const token=protectedAction ? captured?.client.token : undefined;
    const response=await securityRequest(input,wire,token);
    checkOwner();
    if (protectedAction && response.status===401) {
      const body=await response.json().catch(()=>null) as {code?:string}|null;
      checkOwner();
      if (body?.code!=="unauthorized" && body?.code!=="token_expired") throw Error("identity-operation-failed");
      if (captured && token===captured.client.token) await rejected(captured);
      if (current===captured) throw Error("identity-operation-failed");
      throw Error("identity-session-expired");
    }
    if (!response.ok) throw Error("identity-operation-failed");
    if (input.action==="enroll" || input.action==="pending") {
      const value=await response.json() as {secret?:unknown;attemptId?:unknown};
      checkOwner();
      if (input.action==="pending" && value?.attemptId==="") return {attemptId:""};
      if (typeof value?.attemptId!=="string" || !/^[a-f0-9]{64}$/.test(value.attemptId)) throw Error("identity-operation-failed");
      if (input.action==="pending") return {attemptId:value.attemptId};
      if (typeof value?.secret!=="string" || !/^[A-Z2-7]{32}$/.test(value.secret)) throw Error("identity-operation-failed");
      return {secret:value.secret,attemptId:value.attemptId};
    }
    if (input.action==="devices" || input.action==="activity") {
      const rows=await readDevices(response);
      checkOwner();
      const device=rows.find(row=>row.current && row.active);
      if (captured && device) {
        if (captured.sessionId && captured.sessionId!==device.sessionId) throw changed();
        captured.sessionId=device.sessionId;
        clocks.set(captured,{device});
      }
      return rows;
    }
    const passwordChanged=input.action==="change" && current===captured && captured?.baseUrl===input.baseUrl &&
      captured.user?.username===input.username && generation===attempt;
    if (input.action==="all" || input.action==="provider" || input.action==="confirm" || passwordChanged ||
        (input.action==="revoke" && input.sessionId===captured?.sessionId)) {
      invalidate(input.baseUrl);
      if (input.action==="provider") {
        try {
          await openProviderLogout(response,url=>{
            if (attempt!==generation || !deps.openExternal) throw Error("identity-operation-failed");
            return deps.openExternal(url);
          });
        } finally {
          if (attempt!==generation) throw changed();
        }
      }
    }
    return [];
  }

  return {
    controlFetch,register(input:OnlineRegisterChannelInput):Promise<OnlineUser> {
      const {baseUrl,...data}=input;
      return deps.createClient(normalizeOnlineBaseUrl(baseUrl),{onUnauthorized:()=>undefined}).register(data);
    },
    connection,login,resume,logout,identity,cancelIdentity,invalidate,
    openWorkspace,closeWorkspace,activateWorkspace,getTreeView,
    get current() { return current ? {baseUrl:current.baseUrl} : null; },
    get workspace() { return activeWorkspace()?.state ?? null; },
    get residentIds() { return [...workspaces.keys()]; },

    /** The returned binding never crosses IPC. Its user, service, activation
     * and resident entry must all still match when a delayed command resumes. */
    captureExecution(context:OnlineExecutionContext) {
      const device=current;
      const workspace=activeWorkspace();
      const captured=generation;
      const serverId=device ? device.baseUrl+"/api/v1" : "";
      const assertCurrent=()=>{
        if (!device || current!==device || captured!==generation || context.ownerId!==device.userId ||
            context.serverId!==serverId || !workspace || workspace!==activeWorkspace() ||
            workspace.state.id!==context.scope.workspaceId || !sameOwner(workspace.owner,device)) throw changed();
      };
      assertCurrent();
      if (new URL(serverId).protocol!=="https:") throw Error("execution-requires-https");
      return {serverId,userId:device!.userId,generation:captured,assertCurrent,
        token:()=>{ assertCurrent(); if (!device!.client.token) throw changed(); return device!.client.token; },
        invalidateTree:()=>{
          if (workspace && workspaces.get(key(device,context.scope.workspaceId))===workspace && isRegistered(device!)) {
            workspace.treeCache=null;
            workspace.treeGeneration++;
          }
        }};
    },

    async me():Promise<OnlineUser> {
      return request(requireDevice(),client=>client.me());
    },
    async listWorkspaces(owner?:OnlineOwner):Promise<OnlineWorkspaceSummary[]> {
      return request(requireDevice(owner),client=>client.listWorkspaces());
    },
    async createWorkspace(input:OnlineWorkspaceCreateInput):Promise<OnlineWorkspaceCreated> {
      return request(requireDevice(input),client=>client.createWorkspace({name:input.name}));
    },
    async getTree(id:string,scope?:Scope):Promise<OnlineTree> {
      const tree=await request(requireDevice(scope,id),client=>client.getTree(id));
      if (tree.workspaceId!==id) throw mismatch();
      return tree;
    },
    async getFiles(input:OnlineFilesGetInput):Promise<OnlineFilesResult> {
      return request(requireDevice(input,input.workspaceId),client=>client.getFiles(input.workspaceId,input.paths));
    },
    async putFile(input:OnlineFilePutInput):Promise<OnlinePushOutcome> {
      const {workspaceId,path,content,baseVersion}=input;
      try {
        const result=await mutate(input,client=>client.putFile(workspaceId,{path,content,baseVersion}),()=>true);
        return {outcome:"pushed",result};
      } catch (error) {
        if (error instanceof OnlineConflictError) return {outcome:"conflict",conflict:error.conflict};
        throw error;
      }
    },
    async batchPush(input:OnlineFilesBatchInput):Promise<OnlineBatchResult> {
      return mutate(input,client=>client.batchPush(input.workspaceId,{files:input.files}),result=>result.results.some(row=>row.status==="pushed"));
    },
    async deleteFile(input:OnlineFileDeleteInput):Promise<OnlineDeleteOutcome> {
      const {workspaceId,path,baseVersion}=input;
      try {
        await mutate(input,client=>client.deleteFile(workspaceId,{path,baseVersion}),()=>true);
        return {outcome:"deleted"};
      } catch (error) {
        if (error instanceof OnlineConflictError) return {outcome:"conflict",conflict:error.conflict};
        throw error;
      }
    },
    async projectMapping(input:OnlineProjectMappingInput):Promise<OnlineMappingResult> {
      return request(requireDevice(input,input.workspaceId),client=>client.onlineProjectMapping(input.workspaceId,input.entries));
    },
    async listGroups(id:string,scope?:Scope):Promise<OnlineGroup[]> {
      return request(requireDevice(scope,id),client=>client.listGroups(id));
    },
  };
}
export type OnlineSession=ReturnType<typeof createOnlineSession>;
