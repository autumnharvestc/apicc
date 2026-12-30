import { expect, it } from "vitest";
import { createDefaultRegistry, type SecretStore } from "@apitern/core";
import { runCli } from "../src/main.js";
import { createMcpExecutionHost } from "../src/mcp/execution.js";
import { fixedBinding } from "../src/automation/reservations.js";
import { localCaseExecutionFixture, signal } from "./mcp-execution.fixture.js";
import { preparationIssue, selectedOnlineFiles, verifyOnlineVersions } from "../src/mcp/executionMaterials.js";

it("B02 refuses an unapproved member-local saved script before reading attachments and defers agent approval to the member service", async () => {
  const f = await localCaseExecutionFixture({configureProject(project) {
    const api = project.collections[0]!.apis[0]!;
    api.cases[0]!.preOperations = [{ id:"a1111111-1111-4111-a111-111111111111", type:"script", content:"console.log('PRIVATE_SCRIPT')" }];
    const request = api.contract.request;
    if (request.protocol !== "http") throw new Error("expected HTTP");
    request.method = "POST";
    request.body = { kind:"binary", file:{path:"fixtures/current.bin"}, contentType:"application/octet-stream" };
  }});
  try {
    const {snapshot} = await f.source.readProject(f.input.projectId,signal());
    let reads = 0;
    const metadata = async () => {
      reads++;
      return {"fixtures/current.bin":{refId:"one",version:"1",hash:"a".repeat(64)}};
    };
    const failure = await selectedOnlineFiles(snapshot,f.input,metadata).then(() => undefined,(error:unknown) => preparationIssue(error,f.input.location));
    expect(failure).toMatchObject({code:"script_approval_required",message:expect.stringMatching(/本机.*脚本/)});
    expect(JSON.stringify(failure)).not.toMatch(/PRIVATE_SCRIPT|a1111111/);
    expect(reads).toBe(0);
    const agent = await selectedOnlineFiles(snapshot,{...f.input,location:{kind:"agent",agentId:"1"}},metadata);
    expect(agent.facts).toMatchObject({attachmentCount:1});
    expect(reads).toBe(1);
    expect(f.requests).toEqual([]);
  } finally { await f.close(); }
});

it("B02 rejects a replaced request attachment before admitting a local run, including across CLI instances", async () => {
  const f = await localCaseExecutionFixture({configureProject(project, {driverPath}) {
    const request = project.collections[0]!.apis[0]!.contract.request;
    if (request.protocol !== "http") throw new Error("expected HTTP");
    request.method = "POST";
    request.body = { kind: "binary", file: { path: driverPath }, contentType: "application/octet-stream" };
  }});
  const host = createMcpExecutionHost({ source: f.source, privateRoot: f.privateRoot });
  try {
    f.writeDriver("first fixture");
    const ticket = await host.prepare(f.input, signal());
    const repeated = await host.prepare(f.input, signal());
    expect(fixedBinding(ticket)).toBe(fixedBinding(repeated));
    await host.discard!(repeated.ticketId, f.input.projectId, signal());
    expect(JSON.stringify(ticket)).not.toContain(f.materialPath);
    f.writeDriver("changed fixture bytes");
    const current = await host.prepare(f.input, signal());
    expect.soft(fixedBinding(current)).not.toBe(fixedBinding(ticket));
    await expect(host.start({ticketId: ticket.ticketId, intentId: "stale-upload"}, signal())).rejects.toThrow(/material-changed/);
    expect((await f.source.listRuns(f.input.projectId, {}, signal())).items).toHaveLength(0);
    expect(f.requests).toEqual([]);
    expect(current).toMatchObject({attachmentCount: 1, attachmentDigest: expect.any(String)});
    await host.discard!(current.ticketId, f.input.projectId, signal());
  } finally {
    await host.close();
    await f.close();
  }
});

it("B02 reports the missing local file without echoing its path or starting a run", async () => {
  const f = await localCaseExecutionFixture({configureProject(project, {driverPath}) {
    const request = project.collections[0]!.apis[0]!.contract.request;
    if (request.protocol !== "http") throw new Error("expected HTTP");
    request.method = "POST";
    request.body = {kind:"binary",file:{path:driverPath+".missing"},contentType:"application/octet-stream"};
  }});
  const previous = process.exitCode;
  const cli = async (...args:string[]) => {
    const rows:string[] = [];
    const code = await runCli(["--output","json","--workspace",f.workspaceRoot,"--project",f.input.projectId,...args],
      createDefaultRegistry(),s=>rows.push(s),{mcpHomeDir:f.privateRoot,loadPlugins:false});
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toContain("rows.csv");
    return {code,...JSON.parse(rows[0]!)};
  };
  try {
    const target = (await cli("cases","list")).data.items[0].targetRef;
    const result = await cli("runs","prepare","--location","local","--target",target);
    expect(result).toMatchObject({code:2,status:"rejected",error:{code:"attachment_unavailable",message:expect.stringMatching(/本机.*附件/)}});
    expect(f.requests).toEqual([]);
    expect((await f.source.listRuns(f.input.projectId,{},signal())).items).toEqual([]);
  } finally { process.exitCode = previous; await f.close(); }
});

it("B02 only offers bound upload paths for the selected case and revalidates metadata before starting", async () => {
  const f = await localCaseExecutionFixture({configureProject(project) {
    const request = project.collections[0]!.apis[0]!.contract.request;
    if (request.protocol !== "http") throw new Error("expected HTTP");
    request.method = "POST";
    request.body = { kind: "binary", file: { path: "fixtures/current.bin" }, contentType: "application/octet-stream" };
  }});
  try {
    const {snapshot} = await f.source.readProject(f.input.projectId, signal());
    const selected = { refId:"file", version:"2", hash:"a".repeat(64) };
    const other = { refId:"other", version:"4", hash:"b".repeat(64) };
    const bindings = { "fixtures/current.bin": selected, "fixtures/other.bin": other };
    const requested = await selectedOnlineFiles(snapshot, f.input, async () => bindings);
    expect(requested.materials).toEqual({ projectId:f.input.projectId, credentials:[], attachments:[selected],
      attachmentPaths:{ "fixtures/current.bin": selected } });
    expect(requested.facts).toEqual({attachmentCount:1,attachmentDigest:expect.any(String)});
    await expect(selectedOnlineFiles(snapshot, f.input, async () => ({}))).rejects.toThrow("mcp-attachment-unavailable");
    const available = { credentials:[{refId:"credential",version:"7",status:"available"}], attachments:[selected,other], bindings };
    const expected = {credentials:{credential:"7"},paths:requested.materials.attachmentPaths!};
    expect(() => verifyOnlineVersions(expected,available)).not.toThrow();
    expect(() => verifyOnlineVersions(expected,{...available,credentials:[]})).toThrow("mcp-material-changed");
    expect(() => verifyOnlineVersions(expected,{...available,attachments:[other]})).toThrow("mcp-material-changed");
    expect(() => verifyOnlineVersions(expected,{...available,bindings:{"fixtures/current.bin":other}})).toThrow("mcp-material-changed");
    expect(() => verifyOnlineVersions(expected,{...available,bindings:{"fixtures/current.bin":selected}})).not.toThrow();
    expect(f.requests).toEqual([]);
  } finally {
    await f.close();
  }
});

it("B02 does not consult the material store for a case without file dependencies", async () => {
  const f = await localCaseExecutionFixture();
  try {
    const { snapshot } = await f.source.readProject(f.input.projectId, signal());
    const selected = await selectedOnlineFiles(snapshot, f.input, async () => { throw new Error("unexpected access"); });
    expect(selected.materials).toEqual({projectId:f.input.projectId,credentials:[],attachments:[]});
  } finally { await f.close(); }
});

it("B02 does not claim a CLI intent when a credential changes between live preparation and admission", async () => {
  const f = await localCaseExecutionFixture({ configureProject(project) {
    project.collections[0]!.apis[0]!.contract.request.auth = {kind:"bearer",token:{id:"order-test",policy:"test-auto"}};
  }});
  const previous = process.exitCode;
  let reads = 0, resolutions = 0;
  const secretStore:SecretStore = {
    async version() { return ++reads < 3 ? "v1" : "v2"; },
    async resolve(_scope,_ref,version) { expect(version).toBe("v2"); resolutions++; return "SYNTHETIC_FIXTURE"; },
    async status() { return "available"; },
    async put() { throw Error("unexpected put"); },
    async remove() { throw Error("unexpected remove"); },
  };
  const cli = async (...args:string[]) => {
    const out:string[] = [];
    const code = await runCli(["--output","json","--workspace",f.workspaceRoot,"--project",f.input.projectId,...args],
      createDefaultRegistry(),s=>out.push(s),{mcpHomeDir:f.privateRoot,loadPlugins:false,secretStore});
    expect(out).toHaveLength(1);
    expect(out[0]).not.toContain("SYNTHETIC_FIXTURE");
    return {code,...JSON.parse(out[0]!)};
  };
  try {
    const target = (await cli("cases","list")).data.items[0].targetRef;
    const prepare = async () => (await cli("runs","prepare","--location","local","--target",target)).data.ticketId;
    const start = (id:string) => cli("runs","start","--ticket",id,"--intent","order-once");
    const original = await prepare();
    expect(await start(original)).toMatchObject({code:2,status:"rejected",error:{code:"mcp-material-changed"}});
    expect(resolutions).toBe(0);
    expect(f.requests).toEqual([]);
    expect((await cli("runs","list")).data.items).toEqual([]);
    expect((await cli("runs","discard","--ticket",original)).code).toBe(0);
    f.release();
    expect((await start(await prepare())).code).toBe(0);
    expect(resolutions).toBe(1);
    expect(f.requests).toEqual([{method:"GET",url:"/saved-case"}]);
    expect((await cli("runs","list")).data.items).toHaveLength(1);
  } finally { process.exitCode = previous; f.release(); await f.close(); }
},30000);
