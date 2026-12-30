import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { RequestViewV1 } from "@apitern/plugin-sdk";
import { checkPluginContract } from "@apitern/plugin-sdk/testing";
import { plugin } from "../src/index.js";

describe("apitern-plugin-demo 契约", () => {
  it("清单一致且断言贡献可执行", () => {
    const staticManifest = JSON.parse(readFileSync(new URL("../apitern-plugin.json", import.meta.url), "utf8"));
    const checked = checkPluginContract(plugin, { config: {}, hostVersion: "0.1.1-alpha", staticManifest });
    expect(checked.problems).toEqual([]);
    const assertion = checked.contributions.find(item => item.kind === "assert");
    if (assertion?.kind !== "assert") throw new Error("示例断言未注册");
    expect(assertion.evaluate({ id: 1 }, "id", { found: true, getModel: () => undefined }).pass).toBe(true);
    expect(assertion.evaluate({}, "id", { found: true, getModel: () => undefined }).pass).toBe(false);
    expect(assertion.evaluate(42,"id",{found:true,getModel:()=>undefined}).code).toBe("EXPECTED_OBJECT");
    expect(assertion.evaluate(undefined,"id",{found:false,getModel:()=>undefined}).code).toBe("TARGET_MISSING");
  });
  it("matches only the named prerelease and stable range",()=>{
    for(const hostVersion of ["0.1.0","0.1.1-alpha","0.1.1"])expect(checkPluginContract(plugin,{hostVersion}).ok).toBe(true);
    for(const hostVersion of ["0.1.1-beta","0.1.1-alpha.1","0.2.0"])
      expect(checkPluginContract(plugin,{hostVersion}).problems[0]?.code).toBe("host_incompatible");
  });
  const contributions=checkPluginContract(plugin,{hostVersion:"0.1.1-alpha"}).contributions;
  const view={url:"https://example.test/orders",headers:{},query:[]};
  const request={...view,protocol:"http",method:"GET"} as const;
  it.each<RequestViewV1>([request,{...view,protocol:"websocket",url:"wss://example.test/ws",message:"hello"},
    {...view,protocol:"soap",method:"POST",envelope:"<request/>"}])("delegates $protocol once and propagates cancellation and transport errors",async input=>{
    const protocol=contributions.find(item=>item.kind==="protocol")!;
    const response={status:200,headers:{},bodyText:"ok",timeMs:1};
    const execute=vi.fn(async()=>response);
    const transport={execute};
    await expect(protocol.execute(input,{transport})).resolves.toBe(response);
    expect(execute).toHaveBeenCalledTimes(1);
    const signal=AbortSignal.abort();
    await expect(protocol.execute(input,{signal,transport})).rejects.toMatchObject({name:"AbortError"});
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockRejectedValueOnce(Error("transport failed"));
    await expect(protocol.execute(input,{transport})).rejects.toThrow("transport failed");
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it("supports explicit header and query bindings and a synthetic signer",()=>{
    const auth=contributions.find(item=>item.kind==="auth"&&item.id.endsWith(".standard"));
    const sign=contributions.find(item=>item.kind==="auth"&&item.id.endsWith(".demo-signature"));
    if(auth?.kind!=="auth"||sign?.kind!=="auth") throw Error("missing auth contributions");
    expect(auth.apply(request,{kind:"bearer",token:"fixture"})).toEqual({headers:{Authorization:"Bearer fixture"}});
    expect(auth.apply(request,{kind:"basic",username:"demo",password:"fixture"})).toEqual({headers:{Authorization:"Basic ZGVtbzpmaXh0dXJl"}});
    expect(auth.apply(request,{kind:"apikey",name:"key",value:"fixture",placement:"query"})).toEqual({query:[{key:"key",value:"fixture"}]});
    expect(sign.apply(request,{kind:"bearer",token:"fixture"}).headers?.["X-Demo-Signature"]).toMatch(/^[0-9a-f]{64}$/);
    expect(()=>sign.apply(request,{kind:"basic",username:"demo",password:"fixture"})).toThrow("bearer");
  });
  it("builds a draft HTTP project and reports invalid URLs at the authored row",()=>{
    const importer=contributions.find(item=>item.kind==="importer")!;
    expect(importer.detect("orders.apitern-http","")).toBe(true);
    expect(importer.detect("orders.apicc-http","")).toBe(true);
    expect(importer.detect("orders.apitern-http.bak","")).toBe(false);
    expect(importer.parse("GET https://example.test/orders").diagnostics).toEqual([]);
    expect(importer.parse("GET https://example.test/orders?q=1").diagnostics[0]?.path).toBe("requests.0.url");
  });
});
