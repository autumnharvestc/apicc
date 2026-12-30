import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it, vi } from "vitest";
import { operations } from "../src/automation/registry.js";
import { onlineFixture } from "./mcp-online.fixture.js";
import { executionFixture } from "./mcp-execution.fixture.js";
import * as materials from "../src/mcp/executionMaterials.js";
import { createRemoteMcp } from "../src/mcp/remote.js";
import { startRemoteMcp } from "../src/mcp/remoteMain.js";

const token = "apicc_automation_" + "a".repeat(43);
const gateway = "isolated-synthetic-gateway-credential";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

async function service(execution?:Awaited<ReturnType<typeof executionFixture>>,idleMs?:number) {
  const f = await onlineFixture();
  const identity = {
    mode: "remote-member", subjectId: "automation:" + randomUUID(), user: { id: "7", username: "member", displayName: "测试", role: "USER" },
    project: { workspaceId: "1", workspaceName: "团队", groupId: "2", groupName: "商城", projectId: "3", name: "订单" },
    expiresAt: "2099-01-01T00:00:00Z", actions: ["read","run"], tools: ["list-assets","get-asset","prepare-run","start-run"],
  };
  const decisions: Array<Record<string,string>> = [];
  const state = { revoked: false, approved: false };
  let active: string | undefined;
  const control: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    if (init?.redirect !== "error" || headers.get("x-apitern-gateway") !== gateway ||
      headers.get("x-apitern-call") !== headers.get("x-apicc-call"))
      return Response.json({ code: "unauthorized" }, { status: 401 });
    if (state.revoked || headers.get("authorization") !== "Bearer " + token || headers.get("x-apicc-gateway") !== gateway)
      return Response.json({ code: "unauthorized" }, { status: 401 });
    if (String(url).endsWith("/automation/identity")) return Response.json(identity);
    if (String(url).endsWith("/automation/calls")) {
      const input = JSON.parse(String(init?.body));
      decisions.push(input);
      if (!identity.tools.includes(input.tool)) return Response.json({ code: "automation_forbidden" }, { status: 403 });
      if (["start-run","discard-run","stress-approve","stress-start"].includes(input.tool) && !input.agentId)
        return Response.json({code:"automation_ticket_unavailable"},{status:409});
      active = randomUUID();
      return Response.json({ id: active, state: input.tool === "start-run" && !state.approved ? "pending" : "allowed" });
    }
    if (active && String(url).endsWith("/automation/calls/" + active + "/finish")) {
      const result = JSON.parse(String(init?.body));
      decisions.push(result);
      return Response.json({ id: active, state: result.state });
    }
    if (!active || active !== headers.get("x-apicc-call")) return Response.json({ code: "forbidden" }, { status: 403 });
    return (execution?.deps ?? f.deps).mcpFetch!(url, init);
  };
  const broker = createRemoteMcp({ server: "https://service.example", gateway, privateRoot: f.home, fetch: control, idleMs });
  const http = createServer(broker.handle);
  await new Promise<void>(resolve => http.listen(0,"127.0.0.1",resolve));
  const endpoint = new URL("http://127.0.0.1:" + (http.address() as {port:number}).port + "/mcp");
  cleanup.push(async () => {
    await broker.close();
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
    rmSync(f.home,{recursive:true,force:true});
  });
  const connect = async (name = "enterprise-assistant") => {
    const transport = new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{ authorization: "Bearer " + token }}});
    const client = new Client({name, version:"1"});
    await client.connect(transport);
    cleanup.push(async () => { await client.close(); });
    return {client, transport};
  };
  return { connect, endpoint, identity, state, decisions, requests: f.requests };
}

it("R02 records successful reads of an unknown result separately from the original write",async()=>{
  const f=await service();
  const checks=["changes-get","changes-list","changes-reconcile","publication-status","changes-apply"];
  f.identity.actions.push("write");
  f.identity.tools.push(...checks);
  const {client}=await f.connect();
  const projects=await client.callTool({name:"list-assets",arguments:{}});
  const {projectRef}=(projects.structuredContent as {data:{items:Array<{projectRef:string}>}}).data.items[0]!;
  const proposalId=randomUUID();
  for(const name of checks) {
    const op=operations.find(item=>item.name===name)!;
    const data=name==="changes-list"?{items:[{proposalId,status:"unknown"}]}:
      name==="publication-status"?{publicationIntentId:proposalId,state:"unknown",publicationId:"1",candidateDigest:"a".repeat(64)}:
      {proposalId,status:"unknown"};
    const inspect=vi.spyOn(op,"execute").mockResolvedValue(data);
    try{
      const parameters=name==="changes-list"?{}:name==="publication-status"?{kind:"publication",intentId:proposalId}:
        {proposalId,...(name==="changes-apply"&&{confirmation:"a".repeat(64)})};
      const result=await client.callTool({name,arguments:{projectRef,...parameters}});
      expect(result.structuredContent,name).toMatchObject({data});
      expect(f.decisions.at(-1),name).toMatchObject({state:name==="changes-apply"?"unknown":"ok"});
    }finally{inspect.mockRestore();}
  }
});

it("keeps project locks and approval requirements for legacy and current remote clients", async () => {
  const execution = await executionFixture();
  cleanup.push(execution.close);
  const f = await service(execution);
  let previous: unknown;
  for (const id of ["apitern-remote", "apicc-remote"]) {
    const { client } = await f.connect(id);
    expect(client.getServerVersion()?.name).toBe("apitern-remote");
    const tools = (await client.listTools()).tools.map(({ name, inputSchema }) => ({ name, inputSchema }));
    expect(tools.map(tool => tool.name).sort()).toEqual(["get-asset","list-assets","prepare-run","start-run"]);
    if (previous) expect(tools).toEqual(previous);
    previous = tools;
    expect((await client.callTool({ name: "list-assets", arguments: { projectId: "999", kind: "case" } })).isError).toBe(true);
    const preview = await client.callTool({name:"prepare-run",arguments:{...execution.input}});
    expect(preview.isError, JSON.stringify(preview.content)).toBeFalsy();
    const {ticketId} = (preview.structuredContent as { data: { ticketId: string } }).data;
    const denied = await client.callTool({name:"start-run",arguments:{ticketId,intentId:id}});
    expect(denied.structuredContent).toMatchObject({data:{error:"approval_required"}});
    expect(execution.counts).toMatchObject({submissions:0,business:0});
  }
});

it("R01/R02 lists only currently authorized tools, discovers the selected project and queries cases over Streamable HTTP", async () => {
  const f = await service();
  const { client } = await f.connect();
  const tools = await client.listTools();
  expect(tools.tools.map(t=>t.name).sort()).toEqual(["get-asset","list-assets","prepare-run","start-run"]);
  const list = (args: Record<string,unknown>) => client.callTool({ name: "list-assets", arguments: args });
  const projects = await list({});
  expect(projects.structuredContent).toMatchObject({ data:{ items: [{ name:"订单", groupName:"商城", projectRef:expect.stringMatching(/^project:/) }] } });
  const projectRef = (projects.structuredContent as { data:{items:{projectRef:string}[]} }).data.items[0]!.projectRef;
  const cases = await list({projectRef,kind:"case"});
  expect(cases.isError).toBeFalsy();
  expect(cases.structuredContent).toMatchObject({data:{items:[{ name:"online-case", targetRef:expect.stringMatching(/^target:/) }]}});
  f.identity.tools = ["list-assets"];
  expect((await client.listTools()).tools.map(t=>t.name)).toEqual(["list-assets"]);
  expect((await client.callTool({name:"get-asset",arguments:{projectRef}})).isError).toBe(true);
  expect(JSON.stringify([tools,projects,cases,f.decisions])).not.toMatch(/ONLINE_DEFAULT_BODY|apicc_automation_|isolated-synthetic|SYNTHETIC_MEMBER/);
});

it("R01-2 keeps sessions separate on close and never reuses a revoked grant", async () => {
  const f = await service();
  const a = await f.connect(), b = await f.connect();
  expect(a.transport.sessionId).not.toBe(b.transport.sessionId);
  await a.transport.terminateSession();
  expect((await b.client.listTools()).tools.length).toBeGreaterThan(0);
  const c = await f.connect();
  expect(c.transport.sessionId).not.toBe(a.transport.sessionId);
  f.state.revoked = true;
  await expect(b.client.listTools()).rejects.toThrow(/401|Unauthorized|授权/);
  const denied=await fetch(f.endpoint,{method:"POST",headers:{authorization:"Bearer "+token,
    "mcp-session-id":c.transport.sessionId!,"content-type":"application/json",accept:"application/json, text/event-stream"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
  expect(denied.status).toBe(401);
  expect(denied.headers.get("www-authenticate")).toBe('Bearer realm="apitern"');
  expect((await denied.json()).error.message).toContain("重新授权");
  expect(f.decisions).toHaveLength(0);
});

it("R03 does not prepare locally or expose unrestricted host tools or send raw inputs to audit", async () => {
  const f = await service();
  const {client} = await f.connect();
  for (const name of ["prepare-run", "shell", "read-file", "run-case", "get-password", "install-plugin", "admin"]) {
    const result = await client.callTool({ name, arguments:{ projectId:"3", location:{kind:"local"}, body:"DO_NOT_AUDIT" } });
    expect(result.isError).toBe(true);
    if (name === "prepare-run") expect(JSON.stringify(result.content)).toContain("代理");
  }
  expect(f.requests.filter(item=>item.url.endsWith("/execution-snapshots"))).toHaveLength(0);
  expect(JSON.stringify(f.decisions)).not.toContain("DO_NOT_AUDIT");
});

it("R01 rejects untrusted origins, missing credentials, foreign session IDs and unsupported protocol versions", async () => {
  const f = await service();
  const send = (headers:Record<string,string>) => fetch(f.endpoint, {method:"POST",
    headers:{accept:"application/json, text/event-stream","content-type":"application/json",...headers},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"}) });
  expect((await send({})).status).toBe(401);
  const authorization = "Bearer "+token;
  expect((await send({authorization,origin:"https://foreign.invalid"})).status).toBe(403);
  expect((await send({authorization,"mcp-session-id":randomUUID()})).status).toBe(404);
  expect((await send({authorization,"mcp-protocol-version":"1900-01-01"})).status).toBe(400);
});

it("D00/R02 adds only the separately granted copy source and invalidates a session when that scope changes", async () => {
  const f = await service();
  const source = { ...f.identity.project, projectId:"6", name:"来源库" };
  f.identity.actions.push("write");
  Object.assign(f.identity,{copySource:source});
  const {client} = await f.connect();
  const result = await client.callTool({name:"list-assets",arguments:{}});
  expect(result.structuredContent).toMatchObject({data:{items:[{name:"订单"},{name:"来源库"}]}});
  source.groupId="5";
  await expect(client.listTools()).rejects.toThrow(/404|重新连接|Session/);
});

it("B05 treats agent as a history filter without allowing local execution or private results", async () => {
  const execution = await executionFixture();
  cleanup.push(execution.close);
  const f = await service(execution);
  f.identity.tools.push("list-runs", "history-list");
  const { client } = await f.connect();
  for (const name of ["list-runs", "history-list"]) {
    const list = (location: string) => client.callTool({ name, arguments: { projectId: "3", location } });
    const result = await list("agent");
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ data: { items: [] } });
    if (name === "history-list") {
      expect(result.structuredContent).toMatchObject({ data: { sources: { localStress: null, privateDebug: null } } });
    }
    expect((await list("local")).isError).toBe(true);
  }
  expect(execution.counts).toMatchObject({ submissions: 0, business: 0 });
});

it("reports a discarded remote ticket before approval, even when an agent location is supplied",async()=>{
  const execution=await executionFixture();
  cleanup.push(execution.close);
  const f=await service(execution);
  f.identity.tools.push("discard-run");
  const {client}=await f.connect();
  const prepare=await client.callTool({name:"prepare-run",arguments:{...execution.input}});
  const {ticketId}=(prepare.structuredContent as {data:{ticketId:string}}).data;
  const discard=await client.callTool({name:"discard-run",arguments:{ticketId,projectId:execution.input.projectId}});
  expect(discard.isError,JSON.stringify(discard.content)).toBeFalsy();
  for(const extra of [{},{location:execution.input.location}]) {
    const result=await client.callTool({name:"start-run",arguments:{ticketId,intentId:"already-discarded",...extra}});
    expect(result.structuredContent).toMatchObject({data:{error:"ticket_unavailable"}});
    expect(JSON.stringify(result.content)).toMatch(/票据.*原意图/);
    expect(f.decisions.at(-1)).toMatchObject({tool:"start-run",agentId:""});
  }
  expect(execution.counts).toMatchObject({submissions:0,business:0});
});

it.each(["mcp-material-changed","metadata-service-unavailable"])("forgets tickets invalidated during material verification (%s)",async reason=>{
  const execution=await executionFixture();
  cleanup.push(execution.close);
  const f=await service(execution);
  const {client}=await f.connect();
  const original=materials.onlineExecutionFiles;
  const verify=vi.fn().mockRejectedValue(new Error(reason));
  const selected=vi.spyOn(materials,"onlineExecutionFiles").mockImplementationOnce(async (...args)=>({
    ...await original(...args),verify,
  }));
  try {
    const prepared=await client.callTool({name:"prepare-run",arguments:{...execution.input}});
    const {ticketId}=(prepared.structuredContent as {data:{ticketId:string}}).data;
    const start=()=>client.callTool({name:"start-run",arguments:{ticketId,intentId:"materials"}});
    f.state.approved=true;
    expect((await start()).isError).toBe(true);
    expect(verify).toHaveBeenCalledOnce();
    f.state.approved=false;
    expect((await start()).structuredContent).toMatchObject({data:{error:"ticket_unavailable"}});
    expect(f.decisions.at(-1)).toMatchObject({tool:"start-run",agentId:""});
    expect(execution.counts).toMatchObject({submissions:0,business:0});
  } finally { selected.mockRestore(); }
});

it("does not request an approval for an expired, wrong-kind or foreign ticket",async()=>{
  const execution=await executionFixture();
  cleanup.push(execution.close);
  const f=await service(execution);
  f.identity.actions.push("stress");
  f.identity.tools.push("stress-approve","stress-start");
  const {client}=await f.connect();
  const other=await f.connect();
  const prepared=await client.callTool({name:"prepare-run",arguments:{...execution.input}});
  const {ticketId,expiresAt}=(prepared.structuredContent as {data:{ticketId:string;expiresAt:string}}).data;
  const args={ticketId,intentId:"one"};
  const reject=async(c:Client,name:string,input:Record<string,unknown>)=>{
    const result=await c.callTool({name,arguments:input});
    expect(result.structuredContent).toMatchObject({data:{error:"ticket_unavailable"}});
    expect(f.decisions.at(-1)).toMatchObject({tool:name,agentId:""});
  };
  await reject(other.client,"start-run",{...args,location:execution.input.location});
  await reject(client,"stress-approve",{previewId:ticketId});
  await reject(client,"stress-start",{approvalId:ticketId});
  const valid=await client.callTool({name:"start-run",arguments:args});
  expect(valid.structuredContent).toMatchObject({data:{error:"approval_required"}});
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse(expiresAt)+1);
  try {
    await reject(client,"start-run",args);
  } finally { clock.mockRestore(); }
  expect(execution.counts).toMatchObject({submissions:0,business:0});
});

it("R03/R02 starts the saved case once under the approved call and recovers the receipt after a new connection",async () => {
  const execution=await executionFixture();
  cleanup.push(execution.close);
  const f=await service(execution);
  f.identity.tools.push("get-run","cancel-run");
  const {client,transport}=await f.connect();
  const prepare=await client.callTool({name:"prepare-run",arguments:{...execution.input}});
  expect(prepare.isError,JSON.stringify(prepare.content)).toBeFalsy();
  const {ticketId,expiresAt}=(prepare.structuredContent as {data:{ticketId:string;expiresAt:string}}).data;
  const args={ticketId,intentId:"remote-test"};
  const pending=await client.callTool({name:"start-run",arguments:args});
  expect(pending.structuredContent).toMatchObject({schemaVersion:1,source:null,data:{error:"approval_required"}});
  expect(execution.counts.submissions).toBe(0);
  f.state.approved=true;
  const run=await client.callTool({name:"start-run",arguments:args});
  expect(run.isError,JSON.stringify(run.content)).toBeFalsy();
  const {runId}=(run.structuredContent as {data:{runId:string}}).data;
  expect(execution.counts).toMatchObject({submissions:1,business:0});
  expect(f.decisions.at(-1)).toMatchObject({state:"ok",jobId:runId});
  const replay = await client.callTool({name:"start-run",arguments:{...args,intentId:"different-intent"}});
  expect(replay.isError).toBe(true);
  expect(execution.counts.submissions).toBe(1);
  expect(f.decisions.at(-1)).toMatchObject({tool:"start-run",agentId:""});
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse(expiresAt)+1);
  try {
    const original=await client.callTool({name:"start-run",arguments:args});
    expect(original.structuredContent).toMatchObject({data:{runId}});
    expect(execution.counts.submissions).toBe(1);
  } finally { clock.mockRestore(); }
  await transport.terminateSession();
  const fresh=await f.connect();
  const record=await fresh.client.callTool({name:"get-run",arguments:{runId}});
  expect(record.isError,JSON.stringify(record.content)).toBeFalsy();
  const cancelled=await fresh.client.callTool({name:"cancel-run",arguments:{runId}});
  expect(cancelled.isError,JSON.stringify(cancelled.content)).toBeFalsy();
  expect(execution.cancellations).toHaveLength(1);
  expect(execution.counts.submissions).toBe(1);
});

it("R01 deployment binds only to loopback, requires explicit HTTPS endpoints and drains on shutdown",async()=>{
  const f=await onlineFixture();
  cleanup.push(async()=>rmSync(f.home,{recursive:true,force:true}));
  const env={
    APICC_MCP_SERVER:"https://service.example",APICC_MCP_PUBLIC_ORIGIN:"https://mcp.example",
    APICC_AUTOMATION_GATEWAY:gateway,APICC_MCP_PRIVATE_ROOT:f.home,APICC_MCP_PORT:"0",
  };
  for(const invalid of [
    {APICC_MCP_SERVER:"http://service.example"},{APICC_MCP_PUBLIC_ORIGIN:""},
    {APICC_MCP_PRIVATE_ROOT:"."},{APICC_AUTOMATION_GATEWAY:""},{APICC_MCP_PORT:"-1"},
  ]) await expect(startRemoteMcp({...env,...invalid})).rejects.toThrow();
  const service=await startRemoteMcp(env);
  expect(service.address.address).toBe("127.0.0.1");
  const url="http://127.0.0.1:"+service.address.port+"/mcp";
  expect((await fetch(url)).status).toBe(403);
  await service.close();
  await expect(fetch(url)).rejects.toThrow();
});

it("reads current and equivalent legacy operator settings, refusing conflicts without showing values", async () => {
  const f = await onlineFixture();
  cleanup.push(async () => rmSync(f.home,{recursive:true,force:true}));
  const env = {
    APITERN_MCP_SERVER:"https://service.example",APITERN_MCP_PUBLIC_ORIGIN:"https://mcp.example",
    APITERN_AUTOMATION_GATEWAY:gateway,APITERN_MCP_PRIVATE_ROOT:f.home,APITERN_MCP_PORT:"0",
  };
  const legacy = Object.fromEntries(Object.entries(env).map(([key, value]) => [key.replace("APITERN_", "APICC_"), value]));
  for (const settings of [env, {...env, ...legacy}]) {
    const service = await startRemoteMcp(settings);
    try { expect(service.address.address).toBe("127.0.0.1"); } finally { await service.close(); }
  }
  for (const key of Object.keys(legacy)) {
    const call = startRemoteMcp({...env, [key]: "DO_NOT_PRINT_CONFLICT"});
    await expect(call).rejects.toThrow(/冲突/);
    await expect(call).rejects.not.toThrow(/DO_NOT_PRINT|isolated-synthetic|service\.example|mcp\.example/);
  }
});

it("R01-2 expires an idle connection and requires a fresh handshake for the same authorized subject",async()=>{
  const f=await service(undefined,400);
  const a=await f.connect();
  await new Promise(done=>setTimeout(done,650));
  await expect(a.client.listTools()).rejects.toThrow(/404|重新连接|Session/);
  const fresh=await f.connect();
  expect((await fresh.client.listTools()).tools.map(t=>t.name)).toContain("list-assets");
});
