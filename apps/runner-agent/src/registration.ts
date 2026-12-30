import {setTimeout as delay} from "node:timers/promises";
import {ExecutionHttpError} from "@apitern/execution/client";
import type {AgentConfig} from "@apitern/execution/contract";

export interface RegistrationRetry { attempt:number; maximum:number; delayMs:number; category:string }
export class RegistrationFailure extends Error {
  constructor(readonly attempts:number,readonly category:string) {
    super(`Agent registration stopped after ${attempts} attempt(s): ${category}`);
  }
}
export class TransferTimeout extends Error {}

const networkErrors=new Set(["ECONNREFUSED","ECONNRESET","ETIMEDOUT","EPIPE","EAI_AGAIN","ENETUNREACH","EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT","UND_ERR_HEADERS_TIMEOUT","UND_ERR_BODY_TIMEOUT","UND_ERR_SOCKET"]);
function diagnosis(error:unknown){
  if(error instanceof ExecutionHttpError){
    return {category:`HTTP ${error.status}`,retry:[408,425,429,500,502,503,504].includes(error.status)};
  }
  if(error instanceof TransferTimeout)return {category:"control timeout",retry:true};
  let cause:unknown=error;
  for(let i=0;i<4 && cause instanceof Error;i++){
    const code="code" in cause?cause.code:undefined;
    cause=cause.cause;
    if(typeof code!=="string")continue;
    if(networkErrors.has(code))return {category:"control network unavailable",retry:true};
    if(/CERT|TLS|SSL|ISSUER|SIGNATURE/.test(code))return {category:"TLS trust or certificate error",retry:false};
  }
  return {category:"check deployment, node identity and registration response",retry:false};
}

/** Retry only the bounded registration exchange, never a supervisor, ledger or business call. */
export async function registerAtStartup(register:()=>Promise<void>,signal:AbortSignal,config:AgentConfig,
  notify?:(notice:RegistrationRetry)=>void):Promise<void>{
  const maximum=Math.min(config.transferMaxAttemptsPerCycle,5);
  for(let attempt=1;attempt<=maximum&&!signal.aborted;attempt++){
    try{await register();return;}
    catch(error){
      if(signal.aborted)return;
      const {category,retry}=diagnosis(error);
      if(!retry || attempt===maximum)throw new RegistrationFailure(attempt,category);
      const jitter=1+(2*Math.random()-1)*config.reconnectJitterRatio;
      const delayMs=Math.min(config.reconnectMaxMs,Math.max(1,Math.round(config.reconnectMinMs*2**(attempt-1)*jitter)));
      notify?.({attempt,maximum,delayMs,category});
      try {await delay(delayMs,undefined,{signal});}
      catch(interrupted){if(signal.aborted)return;throw interrupted;}
    }
  }
}
