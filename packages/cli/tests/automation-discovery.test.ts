import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerExecutionTools } from "../src/mcp/executionTools.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { createScopedMcpServer } from "../src/mcp/server.js";
import { createMcpExecutionHost } from "../src/mcp/execution.js";
import { executionFixture, localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { oid } from "./mcp-online.fixture.js";
import { agentList } from "../src/automation/assets.js";
import { createDefaultRegistry, createUserPluginHost, type ContractProject } from "@apitern/core";
import { runCli } from "../src/main.js";

it.each([true,false])("B08 CLI reports plugin loading as %s without a dispatch",async enabled=>{
  const f=await localCaseExecutionFixture();
  const previous=process.exitCode;
  const command=async(...args:string[])=>{
    const lines:string[]=[];
    const code=await runCli([...(enabled?[]:["--no-plugins"]),"--output","json","--workspace",f.workspaceRoot,...args],
      createDefaultRegistry(),s=>lines.push(s),{pluginsHomeDir:f.privateRoot,mcpHomeDir:f.privateRoot});
    expect(code).toBe(0);
    return JSON.parse(lines[0]!).data;
  };
  try {
    const ref=(await command("projects","list")).items[0].projectRef;
    const caps=await command("--project",ref,"operations","call","capabilities");
    expect(caps).toMatchObject({scope:"host",locations:[{kind:"local",plugins:enabled}]});
    expect(f.requests).toEqual([]);
  }finally{process.exitCode=previous;await f.close();}
});

it.each([true,false])("B08 online MCP reports plugin loading as %s independently of agent policy",async enabled=>{
  const f=await executionFixture("online");
  const registry=createDefaultRegistry();
  const host=createUserPluginHost({registry,enabled,homeDir:f.privateRoot,hostVersion:JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8")).version});
  const server=createScopedMcpServer(f.source,{privateRoot:f.privateRoot,registry,pluginSnapshot:()=>host.snapshot()});
  const client=new Client({name:"capabilities",version:"1"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a),server.connect(b)]);
    const page=await client.callTool({name:"list-assets",arguments:{}});
    const {projectRef}=(page.structuredContent as {data:{items:{projectRef:string}[]}}).data.items[0]!;
    const caps=await client.callTool({name:"capabilities",arguments:{projectRef}});
    expect(caps.structuredContent).toMatchObject({data:{scope:"host",locations:expect.arrayContaining([
      expect.objectContaining({kind:"local",plugins:enabled}),
      expect.objectContaining({kind:"agent",plugins:"agent-policy"}),
    ])}});
    expect(JSON.stringify(caps.content)).toContain(enabled?"插件加载 开启":"插件加载 关闭");
    expect(JSON.stringify(caps.content)).toContain("插件由代理策略控制");
    expect(f.counts.submissions).toBe(0);
  }finally{await client.close();await server.close();await f.close();}
});

function environments(project: ContractProject) {
  project.environments = [10,11].map(n => ({id:oid(n), name:"env-"+n, variables:{}, baseUrls:{}}));
}

it("B01 agent discovery checks runtime, load and environment inheritance without exposing session or target values",async()=>{
  const f=await executionFixture("online",{configureProject:project=>{
    environments(project);
    project.environments[0].baseUrls[project.collections[0].id]="https://private-addr.invalid";
    project.environments[1].extends="env-10";
    project.environments[1].variables={private:"PRIVATE_ENVIRONMENT"};
  }});
  try{
    const project=await f.source.readProject("3",signal());
    const [legacy]=await agentList(f.source,project,signal());
    expect(f.controlRequests.some(r=>r.url.endsWith("/execution-agents?includeProjectLoad=true"))).toBe(true);
    expect(legacy).toMatchObject({runtimeCompatible:true,executable:true,acceptingJobs:true,projectLoad:null,
      capabilities:expect.arrayContaining(["task:debug","protocol:http"]),
      environments:[{id:oid(10),modulesWithBaseUrl:1},{id:oid(11),modulesWithBaseUrl:1}],preflightRequired:true});
    expect(JSON.stringify(legacy)).not.toMatch(/fixture-host|private-addr|PRIVATE_ENVIRONMENT/);
    const view=await f.source.agents!("3",signal());
    const runtime=view.agents[0].runtime!;
    const incompatible={...view.agents[0],projectLoad:{active:2,queued:3},
      runtime:{...runtime,coreBuildId:"a".repeat(64),capabilities:[...runtime.capabilities,"PRIVATE_CAPABILITY"]}};
    const source={...f.source,agents:async()=>({...view,agents:[incompatible]})};
    const [row]=await agentList(source,project,signal());
    expect(row).toMatchObject({runtimeCompatible:false,executable:false,projectLoad:{active:2,queued:3}});
    expect(JSON.stringify(row)).not.toMatch(/PRIVATE_CAPABILITY|fixture-host/);
    expect(await agentList(source,project,signal(),{executable:true})).toEqual([]);
    expect(f.counts.submissions).toBe(0);
  }finally{await f.close();}
});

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
    const capabilities = await call("capabilities",{projectRef});
    expect(capabilities.structuredContent).toMatchObject({data:{permissions:{run:true,write:false}}});
    expect(JSON.stringify(capabilities.content)).toMatch(/运行.*允许.*写入.*关闭/);
    expect(JSON.stringify(capabilities.content)).toContain(process.versions.v8);
    const assets = await page({projectRef,kind:"case",method:"GET",path:"/orders"});
    expect(assets).toHaveLength(1);
    const [{targetRef}] = assets;
    expect(assets[0].scope).toBe("base");
    expect(targetRef).toMatch(/^target:/);
    const [env] = await page({projectRef,kind:"environments",name:"env-10"});
    const [agent]=await page({projectRef,kind:"agents",executable:true});
    expect(agent.id).toBeTruthy();
    const location = kind === "agent" ? {kind,agentId:agent.id} : {kind};
    const input={projectRef,location,targetRef,environmentId:env.id};
    const result = await call("prepare-run",input);
    expect(result.isError,JSON.stringify(result.content)).toBeFalsy();
    expect(result.structuredContent).toMatchObject({data:{environmentId:oid(10),targetKind:"debug",environmentSource:"outer",usesDraft:false}});
    expect(JSON.stringify(result.content)).toMatch(/已保存.*数据行 1.*不使用调试草稿/);
    for (const [outer, inner, expected] of [
      [undefined,undefined,"none"],[undefined,oid(10),"inner"],[oid(10),oid(10),"both"],
    ] as const) {
      const receipt=await call("prepare-run",{projectRef,location,targetRef,environmentId:outer,
        ...(inner && {options:{inputs:{environmentId:inner}}})});
      expect(receipt.isError,JSON.stringify(receipt.content)).toBeFalsy();
      const data=(receipt.structuredContent as {data:{ticketId:string;environmentSource:string;environmentId?:string}}).data;
      expect(data.environmentSource).toBe(expected);
      expect(data.environmentId??undefined).toBe(inner);
      expect((await call("discard-run",{projectRef,ticketId:data.ticketId})).isError).toBeFalsy();
    }
    const before=f.controlRequests.filter(r=>r.url.endsWith("/execution-snapshots")).length;
    for (const inputs of [{environmentId:oid(11)},{environmentId:oid(98)},{environmentId:oid(10),request:"arbitrary"}]) {
      const rejected=await call("prepare-run",{...input,options:{inputs}});
      expect(rejected.isError).toBe(true);
    }
    expect(f.controlRequests.filter(r=>r.url.endsWith("/execution-snapshots"))).toHaveLength(before);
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

it("releases a prepared ticket if the MCP response cannot fit the budget", async () => {
  const f=await executionFixture("online",{configureProject:environments});
  const host=createMcpExecutionHost({source:f.source,privateRoot:f.privateRoot});
  const server=new McpServer({name:"bounded",version:"1"});
  const client=new Client({name:"limits",version:"1"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  let released=0;
  registerExecutionTools(server,async()=>f.source,async()=>({...host,
    prepare:async (...args)=>({...await host.prepare(...args),oversized:"x".repeat(6000)}),
    discard:async (...args)=>{await host.discard!(...args);released++},
  }),4096);
  try {
    await Promise.all([client.connect(a),server.connect(b)]);
    const result=await client.callTool({name:"prepare-run",arguments:{...f.input}});
    expect(result.isError).toBe(true);
    expect(released).toBe(1);
    expect(result.structuredContent).toMatchObject({data:{code:"prepare-budget"}});
    expect(JSON.stringify(result.content)).toMatch(/超过预算.*未开始/);
  } finally {await client.close();await server.close();await host.close();await f.close()}
});

it("distinguishes an online project with no published definition from a damaged definition", async()=>{
  const f=await executionFixture("online");
  const server=createScopedMcpServer(f.source,{allowRun:true,privateRoot:f.privateRoot});
  const client=new Client({name:"blank",version:"1"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try{
    await Promise.all([client.connect(a),server.connect(b)]);
    const listed=await client.callTool({name:"list-assets",arguments:{}});
    const {projectRef}=(listed.structuredContent as {data:{items:{projectRef:string}[]}}).data.items[0]!;
    const assets=()=>client.callTool({name:"list-assets",arguments:{projectRef}});
    Object.assign(f.assets,{format:null,contractProjectId:null,version:"0",files:[]});
    const empty=await assets();
    expect(empty.isError).toBe(true);
    expect(empty.structuredContent).toMatchObject({data:{code:"project-uninitialized"}});
    expect(JSON.stringify(empty.content)).toMatch(/尚未.*定义.*发布/);
    const prepare=()=>client.callTool({name:"prepare-run",arguments:{...f.input}});
    expect((await prepare()).structuredContent).toMatchObject({data:{code:"project-uninitialized"}});
    Object.assign(f.assets,{version:"1",format:"contract-files-v1",contractProjectId:oid(3)});
    expect((await assets()).structuredContent).toMatchObject({data:{code:"project-definition-unreadable"}});
    expect((await prepare()).structuredContent).toMatchObject({data:{code:"project-definition-unreadable"}});
    expect(f.counts.business).toBe(0);
    expect(f.controlRequests.some(row=>row.url.endsWith("/execution-snapshots"))).toBe(false);
  }finally{await client.close();await server.close();await f.close()}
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
