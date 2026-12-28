import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import { OnlineLoginResultSchema } from "../../shared/online/contract.js";
import { OnlineDevicesSchema, type OnlineIdentityInput } from "../../shared/online/identity.js";

type OpenExternal=(url:string)=>Promise<void>;
function endpoint(raw:string) {
  const url=new URL(raw);
  if(url.username || url.password || url.hash || url.search ||
    !(url.protocol==="https:" || (url.protocol==="http:" && ["127.0.0.1","localhost","[::1]"].includes(url.hostname)))) {
    throw Error("identity-requires-https");
  }
  return url.href.replace(/\/+$/,"");
}

function receive(baseUrl:string,challenge:string,open:OpenExternal,signal:AbortSignal,provider?:string) {
  return new Promise<string>((resolve,reject)=>{
    const state=randomBytes(32).toString("base64url");
    const server=createServer({requestTimeout:5000,headersTimeout:5000},(req,res)=>{
      const url=new URL(req.url??"/","http://127.0.0.1");
      res.setHeader("Cache-Control","no-store");
      res.setHeader("Referrer-Policy","no-referrer");
      res.setHeader("Content-Type","text/plain; charset=utf-8");
      res.setHeader("Connection","close");
      if(req.method!=="GET" || req.headers.host!=="127.0.0.1:"+port || url.pathname!=="/callback"
          || url.searchParams.get("state")!==state || settled) {
        res.writeHead(400).end();
        return;
      }
      const code=url.searchParams.get("code");
      if(url.searchParams.has("error") || !code || !/^[A-Za-z0-9_-]{43}$/.test(code)) {
        res.writeHead(400).end("登录未完成，请返回客户端重试。 / Return to the app to try again.");
        finish();
        return;
      }
      res.end("请返回客户端查看登录结果。 / Return to the app to check sign-in.");
      finish(code);
    });
    let settled=false,port=0;
    function finish(code?:string) {
      if(settled)return;
      settled=true;
      signal.removeEventListener("abort",abort);
      server.close();
      if(code)resolve(code);
      else reject(Error(signal.aborted?"identity-cancelled":"identity-denied"));
    }
    const abort=()=>finish();
    server.once("error",abort);
    signal.addEventListener("abort",abort,{once:true});
    server.listen({host:"127.0.0.1",port:0,exclusive:true},()=>{
      const address=server.address();
      if(!address || typeof address==="string" || signal.aborted){finish();return;}
      port=address.port;
      const url=new URL(baseUrl+"/api/v1/auth/oidc/desktop");
      url.search=new URLSearchParams({state,challenge,port:String(port)}).toString();
      if(provider)url.searchParams.set('provider',provider);
      void open(url.href).catch(abort);
    });
  });
}

/** The browser and renderer never receive the verifier or application credential. */
export async function enterpriseLogin(base:string,open:OpenExternal,wire:typeof fetch,abort:AbortSignal,provider?:string) {
  const baseUrl=endpoint(base);
  const signal=AbortSignal.any([abort,AbortSignal.timeout(180000)]);
  const verifier=randomBytes(32).toString("base64url");
  const challenge=createHash("sha256").update(verifier).digest("base64url");
  const code=await receive(baseUrl,challenge,open,signal,provider);
  signal.throwIfAborted();
  const result=await wire(baseUrl+"/api/v1/auth/oidc/exchange",{
    method:"POST",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
    headers:{"Content-Type":"application/json"},body:JSON.stringify({code,verifier}),
  });
  if(!result.ok)throw Error("identity-denied");
  return OnlineLoginResultSchema.parse(await result.json());
}

export async function securityRequest(input:Exclude<OnlineIdentityInput,{action:"cancel"}>,wire:typeof fetch,token?:string) {
  const base=endpoint(input.baseUrl)+"/api/v1/auth/";
  const headers:Record<string,string>={};
  let path:string;
  let body:string|undefined;
  if(input.action==="enroll" || input.action==="confirm" || input.action==="abandon") {
    if(!token)throw Error("online-not-signed-in");
    headers.Authorization="Bearer "+token;
    headers["Content-Type"]="application/json";
    const {action,baseUrl,userId,...data}=input;
    path="mfa/"+(action==="enroll"?"start":action==="abandon"?"cancel":"confirm");
    body=JSON.stringify(data);
  } else if(input.action==="change" || input.action==="activate" || input.action==="forgot") {
    const {action,baseUrl,...data}=input;
    path=action==="change"?"password":action;
    headers["Content-Type"]="application/json";
    body=JSON.stringify(data);
  } else {
    if(!token)throw Error("online-not-signed-in");
    headers.Authorization="Bearer "+token;
    path=input.action==="pending"?"mfa/pending":input.action==="activity"?"activity":input.action==="revoke"?"sessions/"+encodeURIComponent(input.sessionId)+"/revoke"
      :input.action==="provider"?"oidc/logout":input.action==="all"?"logout-all":"sessions";
  }
  return wire(base+path,{method:input.action==="devices"||input.action==="pending"?"GET":"POST",body,headers,redirect:"error",signal:AbortSignal.timeout(15000)});
}

export async function readDevices(response:Response) {
  return OnlineDevicesSchema.parse(await response.json());
}

export async function openProviderLogout(response:Response,open:OpenExternal|undefined) {
  try {
    if(!open)throw Error("identity-operation-failed");
    const {url}=z.object({url:z.string().url()}).parse(await response.json());
    const external=new URL(url);
    if(external.protocol!=="https:" || external.username || external.password)throw Error("identity-endpoint-invalid");
    await open(external.href);
  } catch {
    // The server has already revoked this device. Never leak a URL or a browser error over IPC.
    throw Error("identity-provider-open-failed");
  }
}
