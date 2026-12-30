import {expect,it} from "vitest";
import {ExecutionHttpError} from "@apitern/execution/client";
import {defaultAgentConfig} from "@apitern/execution/contract";
import {registerAtStartup,RegistrationFailure} from "../src/registration.js";

const config={...defaultAgentConfig,reconnectMinMs:1,reconnectMaxMs:2,reconnectJitterRatio:0,transferMaxAttemptsPerCycle:3};
it("backs off on a cold network failure and 503, then completes the same registration",async()=>{
  const signals:number[]=[];
  let attempts=0;
  await registerAtStartup(async()=>{
    if(++attempts===1)throw new TypeError("fetch failed",{cause:Object.assign(new Error("private host"),{code:"ECONNREFUSED"})});
    if(attempts===2)throw new ExecutionHttpError(503);
  },new AbortController().signal,config,notice=>signals.push(notice.delayMs));
  expect(attempts).toBe(3);
  expect(signals).toEqual([1,2]);
});
it("caps unavailable-service attempts and exposes only finite diagnostics",async()=>{
  let calls=0;
  const notes:unknown[]=[];
  const start=registerAtStartup(async()=>{calls++;throw new ExecutionHttpError(502,"private-detail");},
    new AbortController().signal,config,notice=>notes.push(notice));
  await expect(start).rejects.toMatchObject({attempts:3,category:"HTTP 502"});
  expect(calls).toBe(3);
  expect(notes).toHaveLength(2);
  expect(JSON.stringify(notes)).not.toContain("private-detail");
});
it.each([new ExecutionHttpError(401),new ExecutionHttpError(409),
  new TypeError("fetch failed",{cause:Object.assign(new Error("private"),{code:"CERT_HAS_EXPIRED"})}),
  new Error("private invalid receipt")])("does not retry identity, certificate and protocol errors",async error=>{
  let calls=0;
  const failure=await registerAtStartup(async()=>{calls++;throw error;},new AbortController().signal,config).catch(reason=>reason);
  expect(calls).toBe(1);
  expect(failure).toBeInstanceOf(RegistrationFailure);
  expect(String(failure)).not.toContain("private");
});
it("cancels even a long pending backoff immediately",async()=>{
  const controller=new AbortController();
  let calls=0;
  await registerAtStartup(async()=>{calls++;throw new ExecutionHttpError(503);},controller.signal,
    {...config,reconnectMinMs:60000,reconnectMaxMs:60000},()=>controller.abort());
  expect(calls).toBe(1);
});
