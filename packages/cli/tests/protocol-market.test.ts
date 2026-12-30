import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "vitest";
import { createDefaultRegistry, memberProtocolScope, protocolMarket } from "@apitern/core";
import { runCli } from "../src/main.js";
import { protocolHome } from "../src/protocolHome.js";

test("F05-2 a cached offline protocol is explicitly selected, exported, imported, upgraded, rolled back and removed", async()=>{
  const home=mkdtempSync(join(tmpdir(),"cli-market-"));
  const release=(version:string)=>{
    const payload=JSON.stringify({format:"apicc-rpc-v1",id:"orders.rpc",name:"Orders",version,operations:["get"],fields:[]});
    return {payload,digest:createHash("sha256").update(payload).digest("hex"),status:"approved" as const,source:"QA",allowOffline:true,agents:[]};
  };
  const v1=release("1.0.0"), v2=release("2.0.0");
  const old=process.exitCode;
  const cli=async(args:string[],expected=0)=>{
    const lines:string[]=[];
    const code=await runCli(["--output","json","market",...args,"--workspace",home,"--project-id","p1"],createDefaultRegistry(),x=>lines.push(x),{pluginsHomeDir:home});
    expect(code).toBe(expected);
    expect(lines).toHaveLength(1);
    return JSON.parse(lines[0]!);
  };
  try{
    const path=join(home,"offline.json");
    writeFileSync(path,v1.payload);
    await cli(["install",v1.digest,"--file",path],2);
    const market=protocolMarket(home);
    const delegated=protocolMarket(protocolHome({pluginsHomeDir:home},"automation:11"));
    const delegatedScope=memberProtocolScope("https://service.test","m","w","p");
    delegated.refresh(delegatedScope,{revision:1,items:[v1]});
    delegated.change(delegatedScope,"install",v1.digest);
    expect(market.list(delegatedScope)).toHaveLength(0);
    expect(protocolMarket(protocolHome({pluginsHomeDir:home},"automation:22")).list(delegatedScope)).toHaveLength(0);
    market.refresh(memberProtocolScope("https://service.test","m","w","p"),{revision:1,items:[v1,v2]});
    expect((await cli(["list","--search","orders"])).data.items).toHaveLength(2);
    await cli(["export",v1.digest,"--file",path],2);
    const exported=join(home,"copy.json");
    await cli(["export",v1.digest,"--file",exported]);
    expect(readFileSync(exported,"utf8")).toBe(v1.payload);
    expect((await cli(["install",v1.digest,"--file",path])).data.changed).toBe(true);
    expect((await cli(["install",v1.digest])).data.changed).toBe(false);
    await cli(["upgrade",v2.digest]);
    await cli(["rollback",v1.digest]);
    expect((await cli(["uninstall",v1.digest])).data.changed).toBe(true);
    expect((await cli(["uninstall",v1.digest])).data.changed).toBe(false);
  }finally{ process.exitCode=old;rmSync(home,{recursive:true,force:true}); }
});
