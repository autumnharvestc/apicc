import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { createOnlineSession } from "../../../src/main/online/session.js";
import { createOnlineClient } from "../../../src/main/online/client.js";

const baseUrl="http://127.0.0.1:8080";
const user={id:"5",username:"test-user",displayName:"Test"};
const memory=new Map<string,string>();
const tokenStore={save:(url:string,value:string)=>{memory.set(url,value)},load:(url:string)=>memory.get(url)??null,clear:(url:string)=>{memory.delete(url)}};

function deviceSession(request:()=>Promise<Response>,openExternal=async(_url:string)=>{}) {
  memory.clear();
  let sequence=0;
  const wire:typeof fetch=async url=>String(url).endsWith("/auth/login")
    ?Response.json({token:"synthetic-"+(++sequence),user,expiresAt:"2027-01-01T00:00:00Z"})
    :request();
  const session=createOnlineSession({tokenStore,openExternal,fetch:wire,
    createClient:(baseUrl,hooks)=>createOnlineClient({baseUrl,fetch:wire,...hooks})});
  return {session,login:()=>session.login({baseUrl,username:user.username,password:"synthetic-pass"})};
}

it("clears device credentials on a protected 401 while preserving unrelated login failures",async()=>{
  const {session,login}=deviceSession(async()=>Response.json({code:"unauthorized"},{status:401}));
  await login();
  await expect(session.identity({action:"change",baseUrl,username:user.username,password:"old",newPassword:"new-secret"})).rejects.toThrow();
  expect(memory.has(baseUrl)).toBe(true);
  await expect(session.identity({action:"devices",baseUrl,userId:user.id})).rejects.toThrow("identity-session-expired");
  expect(memory.has(baseUrl)).toBe(false);
  await expect(session.me()).rejects.toThrow("online-not-signed-in");
});

it.each([401,200])("ignores a late provider %i from the previous sign-in",async status=>{
  let finish!:(r:Response)=>void;
  let opens=0;
  const {session,login}=deviceSession(()=>new Promise(r=>{finish=r;}),async()=>{opens++});
  await login();
  const old=session.identity({action:"provider",baseUrl,userId:user.id});
  await login();
  finish(Response.json({url:"https://provider.invalid/logout"},{status}));
  await expect(old).rejects.toThrow("online-session-changed");
  expect(opens).toBe(0);
  expect(memory.get(baseUrl)).toBe("synthetic-2");
});

it("clears a revoked provider session before opening the browser and explains launch failure",async()=>{
  let cleared=false;
  const {session,login}=deviceSession(async()=>Response.json({url:"https://provider.invalid/logout"}),async()=>{
    cleared=!memory.has(baseUrl);
    throw Error("private-details");
  });
  await login();
  await expect(session.identity({action:"provider",baseUrl,userId:user.id})).rejects.toThrow("identity-provider-open-failed");
  expect(cleared).toBe(true);
  expect(memory.has(baseUrl)).toBe(false);
});

it("opens an ephemeral loopback listener, checks state, binds the verifier to the code and keeps the session in main",async()=>{
  memory.clear();
  let challenge="";
  let local="";
  const openExternal=async(raw:string)=>{
    const url=new URL(raw);
    if(url.origin!==baseUrl || url.pathname!=="/api/v1/auth/oidc/desktop" || /token|password|verifier/.test(raw))throw Error("invalid redirect");
    expect(url.searchParams.get("provider")).toBe("partner");
    challenge=url.searchParams.get("challenge")!;
    const port=url.searchParams.get("port");
    local="http://127.0.0.1:"+port+"/callback";
    const wrong=await fetch(local+"?state=wrong&code=bad");
    if(wrong.ok) throw Error("accepted foreign callback");
    const accepted=await fetch(local+"?state="+url.searchParams.get("state")+"&code="+"c".repeat(43));
    if(!accepted.ok)throw Error("callback rejected");
  };
  const wire:typeof fetch=async(raw,opts)=>{
    const input=JSON.parse(String(opts?.body));
    if(String(raw)!==baseUrl+"/api/v1/auth/oidc/exchange" || input.code!=="c".repeat(43)
      || createHash("sha256").update(input.verifier).digest("base64url")!==challenge)
      return Response.json({code:"denied",message:"missing verifier"},{status:400});
    return Response.json({token:"synthetic-app-secret",user,expiresAt:"2027-01-01T00:00:00Z"});
  };
  const deps={openExternal,fetch:wire,tokenStore,createClient:(baseUrl:string)=>createOnlineClient({baseUrl,fetch:wire})};
  const session=createOnlineSession(deps);
  const result=await session.login({baseUrl,method:"oidc",provider:"partner"});
  expect(result).toEqual({user,expiresAt:"2027-01-01T00:00:00Z"});
  expect(memory.get(baseUrl)).toBe("synthetic-app-secret");
  await expect(fetch(local)).rejects.toThrow();
});

it("cancels a pending sign-in without persisting a credential or keeping the listener open",async()=>{
  memory.clear();
  let local="";
  const openExternal=async(raw:string)=>{
    local="http://127.0.0.1:"+new URL(raw).searchParams.get("port")+"/callback";
    session.cancelIdentity();
  };
  const wire:typeof fetch=async()=>Response.json({token:"synthetic",user,expiresAt:"2027-01-01T00:00:00Z"});
  const deps={openExternal,fetch:wire,tokenStore,createClient:(baseUrl:string)=>createOnlineClient({baseUrl,fetch:wire})};
  const session=createOnlineSession(deps);
  await expect(session.login({baseUrl,method:"oidc"})).rejects.toThrow("identity-cancelled");
  expect(memory.size).toBe(0);
  await expect(fetch(local)).rejects.toThrow();
});

it("does not send device credentials on forgot and signs out after confirmed enrollment",async()=>{
  const seen:{url:string;protected:boolean}[]=[];
  const wire:typeof fetch=async (url,options)=>{
    seen.push({url:String(url).split("/auth/")[1],protected:new Headers(options?.headers).has("authorization")});
    if(String(url).endsWith("/login"))return Response.json({token:"synthetic-token",user,expiresAt:"2027-01-01T00:00:00Z"});
    if(String(url).endsWith("/mfa/pending"))return Response.json({attemptId:"a".repeat(64)});
    if(String(url).endsWith("/mfa/start"))return Response.json({secret:"X".repeat(32),attemptId:"a".repeat(64)});
    return new Response(null,{status:204});
  };
  const session=createOnlineSession({tokenStore,fetch:wire,createClient:(baseUrl,hooks)=>createOnlineClient({baseUrl,fetch:wire,...hooks})});
  await session.login({baseUrl,username:user.username,password:"synthetic",otp:"123456"});
  await session.identity({action:"forgot",baseUrl,username:user.username});
  const owner={baseUrl,userId:user.id};
  const result=await session.identity({...owner,action:"enroll",username:user.username,password:"synthetic"});
  expect(result).toEqual({secret:"X".repeat(32),attemptId:"a".repeat(64)});
  expect(await session.identity({...owner,action:"pending"})).toEqual({attemptId:"a".repeat(64)});
  await session.identity({...owner,action:"confirm",code:"001122",attemptId:"a".repeat(64)});
  expect(seen).toEqual([{url:"login",protected:false},{url:"forgot",protected:false},
    {url:"mfa/start",protected:true},{url:"mfa/pending",protected:true},{url:"mfa/confirm",protected:true}]);
  expect(memory.has(baseUrl)).toBe(false);
});

it("retains credentials on intermediary responses during passive device checks",async()=>{
  const {session,login}=deviceSession(async()=>new Response("<html>proxy</html>",{status:401}));
  await login();
  await expect(session.identity({action:"devices",baseUrl,userId:user.id})).rejects.toThrow("identity-operation-failed");
  expect(memory.has(baseUrl)).toBe(true);
});
