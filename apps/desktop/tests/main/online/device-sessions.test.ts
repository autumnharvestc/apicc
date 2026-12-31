import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createOnlineClient } from "../../../src/main/online/client.js";
import { createOnlineSession } from "../../../src/main/online/session.js";
import { createTokenStore } from "../../../src/main/online/tokenStore.js";
import { OnlineConnectionInputSchema } from "../../../src/shared/online/identity.js";

const A = "https://a.test";
const B = "https://b.test";
const user = {id:"7",username:"alice",displayName:"Alice"};
const owner = (baseUrl:string) => ({baseUrl,userId:user.id});
const login = (baseUrl:string, remember=true) => ({baseUrl,username:user.username,password:"private-password",otp:"123456",remember});
const workspace = (baseUrl:string) => ({...owner(baseUrl),workspaceId:"1",name:baseUrl,myRole:"OWNER" as const});
const sessionId = "99999999-1111-4000-a000-bbbbbbbbbbbb";
const iso = (mins:number) => new Date(Date.UTC(2026,0,1,0,mins)).toISOString();
const grant = (base:string,n=1,remember=true) => ({user,sessionId,remember,
  token:"private-access-"+base+n,refreshToken:"private-refresh-"+base+n,
  serverTime:iso(0),lastUsedAt:iso(0),accessExpiresAt:iso(60),idleMinutes:remember?43200:60,expiresAt:iso(remember?129600:720)});
const rejected = () => Response.json({code:"unauthorized",message:"rejected"},{status:401});

type Receipt = {base:string;path:string;method:string;auth:string|null;body?:Record<string,unknown>};
function setup(storageAvailable=true) {
  const dir = mkdtempSync(join(tmpdir(),"apitern-test-session-"));
  onTestFinished(()=>{ rmSync(dir,{recursive:true,force:true}); vi.restoreAllMocks(); });
  const storage = {
    isEncryptionAvailable:()=>storageAvailable,
    getSelectedStorageBackend:()=>"gnome_libsecret",
    encryptString:(s:string)=>Buffer.from(s,"utf8"),
    decryptString:(v:Buffer)=>v.toString("utf8"),
  };
  const requests:Receipt[]=[];
  const expired:ReturnType<typeof owner>[]=[];
  const config={allowRegistration:false,sessionPolicy:{allowRemember:true,
    remembered:{accessMinutes:60,idleMinutes:43200,maxMinutes:129600},
    temporary:{accessMinutes:60,idleMinutes:60,maxMinutes:720},
    web:{accessMinutes:60,idleMinutes:60,maxMinutes:720}}};
  let intercept:(r:Receipt)=>Promise<Response>|Response|undefined = ()=>undefined;
  const wire:typeof fetch=async (url,init)=>{
    const {origin:base,pathname}=new URL(String(url));
    const path=pathname.replace(/^\/api\/v1/,"");
    const req = {base,path,auth:new Headers(init?.headers).get("Authorization"),method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):undefined};
    requests.push(req);
    const custom=intercept(req);
    if(custom)return custom;
    if(path==="/auth/config")return Response.json(config);
    if(path==="/auth/login")return Response.json(grant(base,req.body.remember?1:4,req.body.remember));
    if(path==="/auth/refresh")return Response.json(grant(base,req.body.refreshToken===grant(base,2).refreshToken?3:2));
    if(path==="/auth/forget")return Response.json(grant(base,3,false));
    if(path==="/me")return Response.json(user);
    if(path==="/workspaces/1/tree")return Response.json({workspaceId:"1",rootVersion:2,files:[],projects:[{id:"1",name:base,groupId:"1",myRole:"OWNER"}]});
    if(path.endsWith("/groups")||path==="/workspaces")return Response.json([]);
    if(path==="/workspaces/1/files/x")return Response.json({path:"x",version:2,hash:"abc"});
    return new Response(null,{status:204});
  };
  const opened:string[]=[];
  const make = () => createOnlineSession({fetch:wire,openExternal:async url=>{opened.push(url);},tokenStore:createTokenStore({dir,storage}),onExpired:e=>expired.push(e),
    createClient:(baseUrl,hooks)=>createOnlineClient({baseUrl,fetch:wire,...hooks})});
  return {session:make(),make,requests,expired,config,storage,opened,dir,route:(fn:typeof intercept)=>{intercept=fn;},
    disk:()=>readdirSync(dir).map(name=>readFileSync(join(dir,name),"utf8")).join("")};
}

describe("desktop device sessions",()=>{
  it.each(["http://a.test","https://a.test/?legacy","not a URL"])(
    "CON-9/15 removes only an invalid legacy key locally without dispatch or migration: %s",async baseUrl=>{
      const {session,requests,dir,make,storage}=setup();
      await session.login(login(A));
      session.openWorkspace(workspace(A));
      const path=join(dir,"online-token.json");
      const data=JSON.parse(readFileSync(path,"utf8"));
      const validRecord=data.servers[A],validHint=data.hints[A];
      const legacy={encrypted:true,token:"obsolete",checksum:"unreadable"};
      data.servers[baseUrl]=legacy;
      data.hints[baseUrl]={username:"previous",method:"password"};
      data.servers["http://b.test"]=legacy;
      writeFileSync(path,JSON.stringify(data));
      const decrypt=vi.spyOn(storage,"decryptString");
      const before=requests.length;
      for(const action of ["test","status"] as const) {
        expect(OnlineConnectionInputSchema.safeParse({action,baseUrl}).success).toBe(false);
        await expect(session.connection({action,baseUrl})).rejects.toThrow();
      }
      const input=OnlineConnectionInputSchema.parse({action:"remove",baseUrl});
      expect(await session.connection(input)).toEqual({secureStorage:true,hasSession:false,revocationPending:true});
      expect(requests).toHaveLength(before);
      expect(decrypt).not.toHaveBeenCalled();
      expect(session.workspace?.name).toBe(A);
      expect(JSON.parse(readFileSync(path,"utf8"))).toEqual({
        servers:{[A]:validRecord,"http://b.test":legacy},hints:{[A]:validHint},
      });
      expect(await make().resume(A)).toMatchObject({outcome:"restored"});
    });
  it("SET-15 checks administrative rights with the renewed bearer before opening an expired-access session's policy",async()=>{
    const {session,route,opened,requests}=setup();
    const now=vi.spyOn(performance,"now").mockReturnValue(0);
    await session.login(login(A));
    session.openWorkspace(workspace(A));
    now.mockReturnValue(3_600_001);
    route(req=>req.path.endsWith("/ai-policy")?req.auth==="Bearer "+grant(A,2).token
      ? Response.json({revision:1,parentRevision:0,requireGateway:false}):rejected():undefined);
    await session.identity({action:"policy",...owner(A),workspaceId:"1"});
    expect(requests.filter(r=>r.path==="/auth/refresh")).toHaveLength(1);
    expect(requests.filter(r=>r.path.endsWith("/ai-policy")).map(r=>r.auth)).toEqual(["Bearer "+grant(A,2).token]);
    expect(opened).toEqual(["https://a.test/workspaces/1/ai-policy?from=desktop"]);
  });

  it("SET-15 opens only the configured origin and a service-authorized fixed policy route",async()=>{
    const {session,requests,config,opened,route}=setup();
    await session.login(login(A));
    session.openWorkspace(workspace(A));
    let allowed=false;
    let adminOrigin="https://admin.test";
    route(r=>r.path==="/auth/config"?Response.json({...config,adminOrigin}):allowed
      ?Response.json({revision:1,parentRevision:1,requireGateway:false}):new Response(null,{status:403}));
    const policy={...owner(A),workspaceId:"1",action:"policy" as const};
    await expect(session.identity(policy)).rejects.toThrow();
    expect(opened).toEqual([]);
    allowed=true;
    await session.identity({...policy,projectId:"22"});
    expect(requests.at(-1)).toMatchObject({base:A,path:"/workspaces/1/projects/22/ai-policy",auth:"Bearer "+grant(A).token});
    expect(opened).toEqual(["https://admin.test/workspaces/1/projects/22/ai-policy?from=desktop"]);
    adminOrigin="https://admin.test/unapproved";
    await expect(session.identity(policy)).rejects.toThrow();
    expect(opened).toHaveLength(1);
  });
  it("AUTH-1/3/4/5 persists only a protected, bound refresh grant and remembers a non-secret hint after logout",async()=>{
    const {session,requests,make,disk}=setup();
    const result=await session.login(login("https://A.test:443/"));
    expect(result).toEqual({user,expiresAt:iso(129600),remember:true});
    expect(requests[0]).toMatchObject({base:A,body:{remember:true}});
    expect(disk()).not.toMatch(/private-|123456/);
    const next=make();
    expect(await next.resume(A)).toEqual({outcome:"restored",user,remember:true});
    expect(requests[1]).toMatchObject({base:A,path:"/auth/refresh",auth:null,body:{refreshToken:grant(A).refreshToken,active:false}});
    await next.logout(owner(A));
    expect(requests.at(-1)).toMatchObject({base:A,path:"/auth/release",body:{refreshToken:grant(A,2).refreshToken}});
    expect(await make().connection({baseUrl:A,action:"status"})).toMatchObject({username:"alice",method:"password",preferredRemember:true,hasSession:false});
    expect(await make().connection({baseUrl:B,action:"status"})).not.toHaveProperty("username");
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
  });

  it("AUTH-3 explicit temporary login removes the old grant and keeps only process-local access when switching",async()=>{
    const {session,requests,make}=setup();
    await session.login(login(A));
    await session.login(login(A,false));
    expect(requests.filter(r=>r.path==="/auth/release").map(r=>r.body)).toEqual([{refreshToken:grant(A).refreshToken}]);
    await session.login(login(B,false));
    expect(await session.resume(A)).toMatchObject({outcome:"restored",remember:false});
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
  });

  it("AUTH-7 unavailable protection never asks for a long grant",async()=>{
    const {session,make,requests,disk}=setup(false);
    expect(await session.login(login(A))).toMatchObject({remember:false});
    expect(requests[0]!.body?.remember).toBe(false);
    expect(disk()).not.toMatch(/private-|123456/);
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
  });

  it("AUTH-7 a vault outage during sign-in switches the server to temporary and reports its actual expiry",async()=>{
    const {session,make,storage,requests}=setup();
    storage.encryptString=()=>{throw Error("backend-private-message");};
    expect(await session.login(login(A))).toEqual({user,remember:false,expiresAt:iso(720)});
    expect(requests.at(-1)?.path).toBe("/auth/forget");
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
  });

  it("ISO-6/13 late successful rotation after removal revokes the successor without restoring the profile",async()=>{
    const {session,make,route,requests}=setup();
    await session.login(login(A));
    const next=make();
    let respond!:(response:Response)=>void;
    route(r=>r.path==="/auth/refresh"?new Promise(done=>{respond=done;}):undefined);
    const loading=next.resume(A);
    await next.connection({baseUrl:A,action:"remove"});
    respond(Response.json(grant(A,2)));
    expect(await loading).toEqual({outcome:"signed-out"});
    expect(requests.at(-1)).toMatchObject({path:"/auth/release",body:{refreshToken:grant(A,2).refreshToken}});
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
  });

  it("ISO-6 does not return another workspace's stale write conflict after navigation",async()=>{
    const {session,route}=setup();
    await session.login(login(A));
    let respond!:(response:Response)=>void;
    route(r=>r.method==="PUT"?new Promise(done=>{respond=done;}):undefined);
    const write=session.putFile({...owner(A),workspaceId:"1",path:"x",content:"old",baseVersion:1});
    await session.login(login(B));
    respond(Response.json({code:"version_conflict",currentVersion:8,currentHash:"private"},{status:409}));
    await expect(write).rejects.toThrow("online-session-changed");
  });

  it("ISO-6 refuses a delayed control-plane conflict before another identity can read its body",async()=>{
    const {session,route}=setup();
    await session.login(login(A));
    let respond!:(response:Response)=>void;
    route(r=>r.method==="PUT"?new Promise(done=>{respond=done;}):undefined);
    const pending=session.controlFetch(A+"/api/v1/workspaces/1/projects/1/assets",{
      method:"PUT",headers:{Authorization:"Bearer "+grant(A).token},body:"{}",
    });
    await session.login(login(B));
    respond(Response.json({code:"version_conflict",detail:"private"},{status:409}));
    await expect(pending).rejects.toThrow("online-session-changed");
  });

  it("CON-16/17 probes only public config with no bearer and keeps the original account, even for a bad endpoint",async()=>{
    const {session,requests,config,route}=setup();
    await session.login(login(A));
    expect(await session.connection({action:"test",baseUrl:B})).toMatchObject({hasSession:false,secureStorage:true});
    expect(requests[1]).toEqual({base:B,path:"/auth/config",auth:null,method:"GET",body:undefined});
    route(()=>Response.json({...config,allowRegistration:"wrong"}));
    await expect(session.connection({action:"test",baseUrl:A})).rejects.toThrow();
    expect(requests.at(-1)?.auth).toBeNull();
    expect(session.current).toEqual({baseUrl:A});
  });

  it.each(["https://user:pass@a.test","https://a.test/?token=x","https://a.test/#x","http://remote.test","file:///x"])(
    "AUTH-5 refuses unsafe service URLs before any request (%s)",async url=>{
      const {session,requests}=setup();
      await expect(session.login(login(url))).rejects.toThrow();
      expect(requests).toHaveLength(0);
    });

  it("ISO-1/6/13 no ambiguous cross-server workspaces, no cross-owner capture, remove only A",async()=>{
    const {session,requests,make}=setup();
    for(const base of [A,B]){
      await session.login(login(base));
      session.openWorkspace(workspace(base));
      expect((await session.getTreeView("1",false,owner(base))).projects[0]?.name).toBe(base);
    }
    const before=requests.length;
    expect(()=>session.captureExecution({serverId:A+"/api/v1",ownerId:user.id,scope:{workspaceId:"1",projectId:"1",groupId:"1"}})).toThrow();
    await expect(session.putFile({...owner(A),workspaceId:"1",path:"x",content:"from A",baseVersion:1})).rejects.toThrow();
    await expect(session.putFile({workspaceId:"1",path:"x",content:"ambiguous",baseVersion:1})).rejects.toThrow();
    expect(requests).toHaveLength(before);
    await session.connection({action:"remove",baseUrl:A});
    expect(requests.at(-1)).toMatchObject({base:A,path:"/auth/release",body:{refreshToken:grant(A).refreshToken}});
    expect(session.current).toEqual({baseUrl:B});
    expect((await session.getTreeView("1",false,owner(B))).projects[0]?.name).toBe(B);
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
    expect(await make().connection({action:"status",baseUrl:A})).not.toHaveProperty("username");
  });

  it("TTL-4/5/6/11 coalesces access expiry before dispatching a write once and rotates on disk, without sending activity",async()=>{
    const {session,make,requests}=setup();
    const now=vi.spyOn(performance,"now").mockReturnValue(50);
    await session.login(login(A));
    now.mockReturnValue(3_600_100);
    const write={...owner(A),workspaceId:"1",path:"x",content:"only once",baseVersion:1};
    await Promise.all([session.me(),session.listWorkspaces(),session.putFile(write)]);
    expect(requests.filter(r=>r.path==="/auth/refresh")).toEqual([expect.objectContaining({auth:null,body:{refreshToken:grant(A).refreshToken,active:false}})]);
    expect(requests.filter(r=>r.method==="PUT")).toHaveLength(1);
    expect(requests.slice(2).map(r=>r.auth)).toEqual(Array(3).fill("Bearer "+grant(A,2).token));
    await make().resume(A);
    expect(requests.at(-1)?.body?.refreshToken).toBe(grant(A,2).refreshToken);
  });

  it("TTL-6/16 concurrent startup resumes share a single result and keep credentials across a proxy error",async()=>{
    const {session,make,requests,route}=setup();
    await session.login(login(A));
    const next=make();
    route(()=>new Response("proxy",{status:401}));
    const warning=vi.spyOn(console,"warn").mockImplementation(()=>{});
    const first=await Promise.all([next.resume(A),next.resume(A)]);
    expect(first).toEqual([{outcome:"retry"},{outcome:"retry"}]);
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(warning.mock.calls)).not.toMatch(/alice|private-|proxy|a\.test/);
    route(()=>undefined);
    expect(await next.resume(A)).toMatchObject({outcome:"restored"});
  });

  it("ISO-6/12 old refresh 401 after A to B cannot clear B or overwrite a replacement A",async()=>{
    const {session,make,route,expired,requests}=setup();
    await session.login(login(A));
    const next=make();
    let resolve!:(v:Response)=>void;
    const waiting=new Promise<Response>(done=>{resolve=done;});
    route(r=>r.path==="/auth/refresh"?waiting:undefined);
    const delayed=next.resume(A);
    expect(requests.at(-1)?.path).toBe("/auth/refresh");
    await next.login(login(B));
    await next.login(login(A,false));
    resolve(rejected());
    await delayed;
    expect(next.current).toEqual({baseUrl:A});
    expect(expired).toEqual([]);
    expect(await next.resume(B)).toMatchObject({outcome:"restored"});
  });

  it("TTL-17/REC-11 a business 401 cannot trigger automatic write replay, and a denied refresh expires only once",async()=>{
    const {session,requests,route,expired}=setup();
    await session.login(login(A));
    route(()=>rejected());
    const write={...owner(A),workspaceId:"1",path:"x",content:"once",baseVersion:1};
    await expect(session.putFile(write)).rejects.toThrow();
    expect(requests.filter(x=>x.method==="PUT")).toHaveLength(1);
    expect(expired).toEqual([owner(A)]);
    expect(session.current).toBeNull();
  });

  it("BROW-14 an explicit sign-out after expiry removes only the locked owner's residents",async()=>{
    const {session,route}=setup();
    await session.login(login(B));session.openWorkspace(workspace(B));
    await session.login(login(A));session.openWorkspace(workspace(A));
    route(()=>rejected());
    await expect(session.me()).rejects.toThrow();
    expect(session.current).toBeNull();
    expect(session.residentIds).toHaveLength(2);
    await expect(session.logout(owner(A))).resolves.toBeUndefined();
    expect(session.residentIds).toHaveLength(1);
    route(()=>undefined);
    await session.resume(B);
    session.activateWorkspace("1",owner(B));
    expect(session.workspace?.name).toBe(B);
  });

  it("DEV-3/4 logs out others separately and downgrades a remembered session without restoring it after restart",async()=>{
    const {session,make,requests}=setup();
    await session.login(login(A));
    await session.identity({action:"others",...owner(A)});
    expect(requests.at(-1)).toMatchObject({method:"POST",path:"/auth/logout-others",auth:"Bearer "+grant(A).token});
    await session.identity({action:"forget",...owner(A)});
    expect(requests.at(-1)).toMatchObject({method:"POST",path:"/auth/forget"});
    await session.me();
    expect(requests.at(-1)?.auth).toBe("Bearer "+grant(A,3).token);
    expect(await make().connection({action:"status",baseUrl:A})).toMatchObject({hasSession:false,preferredRemember:false});
    expect(await make().resume(A)).toEqual({outcome:"signed-out"});
  });
});
