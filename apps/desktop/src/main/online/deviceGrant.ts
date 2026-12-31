import { z } from "zod";
import { OnlineDeviceGrantSchema, type OnlineDeviceGrant, type OnlineUser } from "../../shared/online/contract.js";
import type { OnlineClient } from "./client.js";
import type { TokenStore } from "./tokenStore.js";

const SavedGrant = z.object({
  baseUrl:z.string(),userId:z.string().min(1),sessionId:z.string().uuid(),refreshToken:z.string().min(1),
}).strict();

export interface Device {
  baseUrl:string;
  client:OnlineClient;
  userId:string;
  user?:OnlineUser;
  sessionId?:string;
  refreshToken?:string;
  remember?:boolean;
  expiresAt?:string;
  renewAt?:number;
  rotation?:Promise<void>;
  validation?:Promise<OnlineUser>;
}

export function diagnosis(stage:string,error:unknown) {
  const status=(error as {status?:number}|null)?.status;
  const reason=status===0?"connection_failed":status&&status>=500?"service_unavailable":"invalid_response";
  console.warn("session",{stage,client:"desktop",reason,correlation:crypto.randomUUID(),serverTime:null});
}

/** Main-process only. The short bearer is never written as part of a rotating grant. */
export function createDeviceGrants(store:TokenStore,wire:typeof fetch,
    isRegistered:(device:Device)=>boolean, denied:(device:Device)=>void) {
  function restore(device:Device,saved:string) {
    if (!saved.startsWith("{")) { device.client.setToken(saved); return true; }
    try {
      const grant=SavedGrant.parse(JSON.parse(saved));
      if (device.baseUrl!==grant.baseUrl) return false;
      Object.assign(device,grant,{remember:true,renewAt:0});
      return true;
    } catch { return false; }
  }

  async function send(device:Device,action:"refresh"|"release"|"forget") {
    const forget=action==="forget";
    try {
      return await wire(device.baseUrl+"/api/v1/auth/"+action,{
        method:"POST",signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store",credentials:"omit",
        headers:forget ? {Authorization:"Bearer "+device.client.token}:{"Content-Type":"application/json"},
        body:forget?undefined:JSON.stringify({refreshToken:device.refreshToken,...(action==="refresh"?{active:false}:{})}),
      });
    } catch { throw Object.assign(Error("identity-operation-failed"),{status:0}); }
  }

  async function release(device:Device):Promise<boolean> {
    try {
      if (device.refreshToken) {
        const response=await send(device,"release");
        if (!response.ok) throw {status:response.status};
      } else if (device.client.token) await device.client.logout();
      return true;
    } catch (error) {
      diagnosis("logout",error);
      return false;
    } finally { device.client.clearToken(); }
  }

  async function exchange(device:Device,action:"forget"|"refresh") {
    const response=await send(device,action);
    const data:unknown=await response.json().catch(()=>null);
    if (response.status===401 && data && typeof data==="object" && "code" in data &&
        (data.code==="unauthorized" || data.code==="token_expired")) {
      denied(device);
      throw Error("identity-session-expired");
    }
    if (!response.ok) throw Object.assign(Error("identity-operation-failed"),{status:response.status});
    const grant=OnlineDeviceGrantSchema.safeParse(data);
    if (!grant.success || grant.data.sessionId!==device.sessionId || grant.data.user.id!==device.userId ||
        grant.data.remember!==(action==="refresh" && device.remember===true) ||
        grant.data.refreshToken===device.refreshToken) throw Error("identity-operation-failed");
    return grant.data;
  }

  function apply(device:Device,grant:OnlineDeviceGrant,started:number) {
    device.client.setToken(grant.token);
    device.user=grant.user;
    device.userId=grant.user.id;
    device.refreshToken=grant.refreshToken;
    device.sessionId=grant.sessionId;
    device.remember=grant.remember;
    device.expiresAt=grant.expiresAt;
    const remaining=Date.parse(grant.accessExpiresAt)-Date.parse(grant.serverTime);
    // Anchor to service time and a monotonic local duration. The service alone
    // decides idle and hard expiry, including when policy was tightened.
    device.renewAt=started+remaining-Math.min(30000,Math.max(0,remaining/10));
  }

  function save(device:Device) {
    if (!device.remember) { store.clear(device.baseUrl); return; }
    const {baseUrl,userId,sessionId,refreshToken}=device;
    store.save(baseUrl,JSON.stringify(SavedGrant.parse({baseUrl,userId,sessionId,refreshToken})));
  }

  async function persist(device:Device,stale:()=>boolean) {
    try { save(device); }
    catch {
      // A vault can disappear between login and saving. Ask the server for
      // a temporary replacement rather than claiming that protection worked.
      if (!device.remember) throw Error("secure-storage-unavailable");
      const started=performance.now();
      try {
        const temporary=await exchange(device,"forget");
        apply(device,temporary,started);
        if (stale()) throw Error("online-session-changed");
        save(device);
      } catch {
        await release(device);
        denied(device);
        throw Error("secure-storage-unavailable");
      }
    }
  }

  function rotate(device:Device,action:"forget"|"refresh"):Promise<void> {
    if (device.rotation) return action==="refresh" ? device.rotation : device.rotation.then(()=>{
      if (!isRegistered(device)) throw Error("online-session-changed");
      if (device.remember) return rotate(device,"forget");
    });
    const started=performance.now();
    const rotation=(async()=>{
      const grant=await exchange(device,action);
      apply(device,grant,started);
      // A late successful rotation owns a fresh credential. If the connection
      // was removed or replaced meanwhile, revoke that credential, never save it.
      if (!isRegistered(device)) {
        await release(device);
        throw Error("online-session-changed");
      }
      await persist(device,()=>!isRegistered(device));
    })().finally(()=>{ if (device.rotation===rotation) device.rotation=undefined; });
    device.rotation=rotation;
    return rotation;
  }

  function ensure(device:Device) {
    if (device.rotation) return device.rotation;
    if (device.refreshToken && (!device.client.token || performance.now()>=(device.renewAt ?? 0))) return rotate(device,"refresh");
  }

  return {restore,release,rotate,ensure,apply,persist};
}
