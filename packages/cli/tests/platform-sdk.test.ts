import {it,expect} from "vitest";
import {fileURLToPath} from "node:url";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {InMemoryTransport} from "@modelcontextprotocol/sdk/inMemory.js";
import {createScopedMcpServer} from "../src/mcp/server.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {createPlatform,cliTransport,mcpTransport} from "../src/platform/index.js";

it("SDK keeps the original source and checks schema versions, preparation, wait and history via the public protocol",async()=>{
  const f=await localCaseExecutionFixture();
  f.release();
  const server=createScopedMcpServer(f.source,{allowRun:true,privateRoot:f.privateRoot});
  const client=new Client({name:"platform-test",version:"1.0.0"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a),server.connect(b)]);
    const api=createPlatform(mcpTransport(client));
    const [project]=(await api.projects()).items;
    expect(project.projectRef).toMatch(/^project:/);
    const selected=api.project(project.projectRef);
    const stable="report:99.100.5."+"d".repeat(43);
    const agent=createPlatform(async()=>({schemaVersion:1,data:{runId:"99",runRef:stable,state:"queued"}})).project(project.projectRef);
    expect(await agent.start("ticket","intent")).toMatchObject({runId:stable,jobId:"99"});
    expect(await agent.startWithInputs("ticket","intent",{})).toMatchObject({runId:stable,jobId:"99"});
    const rejected=createPlatform(async()=>({schemaVersion:1,data:{status:"conflict"},status:"rejected"}));
    await expect(rejected.project(project.projectRef).apply("a","b")).rejects.toMatchObject({code:"rejected",receipt:{data:{status:"conflict"}}});
    const [asset]=(await selected.list({kind:"case"})).items;
    const prepared=await selected.prepare({targetRef:asset.targetRef!,location:{kind:"local"}});
    expect(f.requests).toHaveLength(0);
    const started=await selected.start(prepared.ticketId,"sdk-one");
    const finished=await selected.wait(started.runId,{timeoutMs:10000});
    expect(finished.state).toBe("ended");
    expect((await selected.report(finished.runId)).reportId).toBe(finished.reportId);
    expect((await selected.report(finished.runId)).items[0]).toMatchObject({passed:1,failed:0});
    expect(f.requests).toEqual([{method:"GET",url:"/saved-case"}]);
    for (const version of [undefined,2]) {
      const unsupported=createPlatform(mcpTransport({async callTool(){return {structuredContent:{schemaVersion:version,data:{items:[]}}};}}));
      await expect(unsupported.projects()).rejects.toThrow(/version/);
    }
    await expect(createPlatform(async()=>({schemaVersion:2,data:{}})).projects()).rejects.toThrow(/version/);
  } finally {await client.close();await server.close();await f.close();}
},25000);

it("SDK starts a CLI by absolute path from outside the selected workspace and performs no ambient project selection",async()=>{
  const f=await localCaseExecutionFixture();
  try{
    const api=createPlatform(cliTransport({cli:fileURLToPath(new URL("../dist/bin.js",import.meta.url)),workspace:f.workspaceRoot}));
    const [p]=(await api.projects()).items;
    expect(p.projectRef).toMatch(/^project:/);
    expect((await api.project(p.projectRef).list({kind:"case"})).items[0]).toMatchObject({name:"saved-case"});
  } finally {await f.close();}
},30000);
