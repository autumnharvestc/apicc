import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { createScopedMcpServer } from "../src/mcp/server.js";
import { createMcpExecutionHost } from "../src/mcp/execution.js";
import { executionFixture, localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";
import type { ContractProject } from "@apicc/core";

function environments(project: ContractProject) {
  project.environments = [10,11].map(n => ({id:oid(n), name:"env-"+n, variables:{}, baseUrls:{}}));
}

it.each(["local","agent"] as const)("online %s prepares from discovery alone and validates the enclosing project", async kind => {
  const f = await executionFixture("online", {configureProject:environments});
  const server = createScopedMcpServer(f.source, {allowRun:true, privateRoot:f.privateRoot});
  const client = new Client({name:"discovery-only",version:"1"});
  const [a,b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a),server.connect(b)]);
    const call = (name:string,args:Record<string,unknown>) => client.callTool({name,arguments:args});
    const page = async (args:Record<string,unknown>) => {
      const result = await call("list-assets",args);
      expect(result.isError).toBeFalsy();
      return (result.structuredContent as {data:{items:Array<Record<string,string>>}}).data.items;
    };
    const tools=(await client.listTools()).tools;
    expect(tools.find(t=>t.name==="list-assets")?.outputSchema?.type).toBe("object");
    const [{projectRef}] = await page({});
    expect(JSON.stringify((await call("list-assets",{})).content)).toContain(projectRef);
    expect(projectRef).toMatch(/^project:/);
    const assets = await page({projectRef,kind:"case",method:"GET",path:"/orders"});
    expect(assets).toHaveLength(1);
    const [{targetRef}] = assets;
    expect(targetRef).toMatch(/^target:/);
    const [env] = await page({projectRef,kind:"environments",name:"env-10"});
    const [agent]=await page({projectRef,kind:"agents",executable:true});
    expect(agent.id).toBeTruthy();
    const location = kind === "agent" ? {kind,agentId:agent.id} : {kind};
    const input={projectRef,location,targetRef,environmentId:env.id};
    const result = await call("prepare-run",input);
    expect(result.isError,JSON.stringify(result.content)).toBeFalsy();
    expect(result.structuredContent).toMatchObject({data:{environmentId:oid(10),targetKind:"debug",environmentSource:"outer"}});
    const target=f.input.target;
    if(target.kind!=="debug") throw Error("fixture");
    const same=await call("prepare-run",{...input,target});
    expect(same.isError, JSON.stringify(same.content)).toBeFalsy();
    const conflict={...target,invocation:{...target.invocation,case:{...target.invocation.case,caseId:oid(9)}}};
    for (const wrong of [{projectId:"4"}, {targetRef:targetRef+"x"}, {target:conflict}, {environmentId:oid(99)}]) {
      const denied = await call("prepare-run",{...input,...wrong});
      expect(denied.isError).toBe(true);
    }
    const ticketId=(result.structuredContent as {data:{ticketId:string}}).data.ticketId;
    expect((await call("discard-run",{projectRef,ticketId})).isError).toBeFalsy();
    expect((await call("start-run",{projectRef,ticketId,intentId:"discarded"})).isError).toBe(true);
    expect(f.counts.submissions).toBe(0);
  } finally { await client.close(); await server.close(); await f.close(); }
});

it("local saved cases accept one outer environment and preserve the original input", async () => {
  const f=await localCaseExecutionFixture({configureProject:environments});
  const host=createMcpExecutionHost({source:f.source,privateRoot:f.privateRoot});
  try {
    const input = {...f.input,environmentId:oid(10)};
    const before=structuredClone(input);
    expect(await host.prepare(input,signal())).toMatchObject({environmentId:oid(10)});
    expect(input).toEqual(before);
    expect(f.requests).toEqual([]);
  } finally { f.release(); await host.close(); await f.close(); }
});

it("online legacy locator checks both owners and rejects conflicting environments before snapshot", async () => {
  const f=await executionFixture("online",{configureProject:environments});
  const host=createMcpExecutionHost({source:f.source,privateRoot:f.privateRoot});
  try {
    if (f.input.target.kind!=="debug") throw Error("fixture");
    const t = f.input.target;
    await expect(host.prepare({...f.input,environmentId:oid(10),target:{...t,invocation:{...t.invocation,environmentId:oid(11)}}},signal())).rejects.toThrow(/environment/);
    const locator={...t.invocation.locator,workspaceId:"8"};
    await expect(host.prepare({...f.input,target:{...t,invocation:{...t.invocation,locator,case:{...t.invocation.case,...locator}}}},signal())).rejects.toThrow(/scope/);
    expect(f.controlRequests.filter(r=>r.url.endsWith("/execution-snapshots")).length).toBe(0);
  } finally { await host.close();await f.close(); }
});
