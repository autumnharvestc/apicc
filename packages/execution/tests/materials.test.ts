import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import { CredentialError, createProjectSnapshot, prepareTestData, testDataSelectionsForRequests, type SecretRef } from "@apitern/core";
import { createContractExecutionProject, contractExecutionIds as ids } from "../../core/tests/helpers/contractExecutionFixtures.js";
import { createOnlineProjectSecretStore, prepareRunCredentials, createDeclaredAttachmentReader, withDeclaredInputFiles, selectedUploadInputs, type OnlineMaterialBinding } from "../src/host/credentials.js";
import { prepareExecution, invokeExecution, createInputBudget } from "../src/host/index.js";
import type { ProjectRunMaterials } from "../src/contract/index.js";
import { createMemberMaterialsClient } from "../src/client/materials.js";
import { existsSync } from "node:fs";

let server: Server; let url = ""; let hits = 0;
const ref: SecretRef = { id: ids.credential, policy: "test-auto" };
const binding: OnlineMaterialBinding = { serverId: "https://control.example/api/v1", userId: "5", snapshotId: "10", scope: { workspaceId: "1", groupId: "2", projectId: "3" }, contractScope: { workspaceId: "workspace", groupId: "group", projectId: ids.project } };
beforeAll(async () => {
  server = createServer((_request, response) => { hits++; response.end("ok"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));
function prepared(fileData = false) {
  const project = createContractExecutionProject(url); const folder = project.collections[0]!.folders[0]!.folders[0]!;
  folder.preOperations = []; folder.postOperations = []; folder.apis[0]!.cases[0]!.preOperations = [];
  folder.apis[0]!.contract.request.baseUrl = url; folder.apis[0]!.contract.request.path = "/materials";
  if (fileData) folder.apis[0]!.cases[0]!.dataDriver = { sourcePath: "data/rows.csv", format: "csv" };
  const locator = { ...binding.contractScope, collectionId: ids.collection, folderIds: [ids.outerFolder, ids.innerFolder], apiId: ids.contract };
  return prepareExecution({ snapshot: createProjectSnapshot(project), profile: "no-script", target: { kind: "debug", invocation: { mode: "case", locator, case: { ...locator, caseId: ids.case, scope: "base" } } } });
}
function batch(version = "1", value = "project-secret"): ProjectRunMaterials {
  return { snapshotId: "10", scope: { ...binding.scope }, credentials: [{ refId: ref.id, version, value }], attachments: [] };
}

it("combines upload samples with snapshot, network, staged aliases and unique UTF-8 credential values", () => {
  const limits = { totalInputBytes: 1024 * 1024, singleAttachmentBytes: 1024 * 1024, snapshotBytes: 1024 * 1024 };
  const assets = { files: [{ size: 800 * 1024 }] };
  const materials = batch("1", "中");
  const paths = { a: { refId: "x" }, b: { refId: "x" } };
  const network = { revision: "1" };
  const networkBytes = Buffer.byteLength(JSON.stringify(network));
  materials.attachments = [{ refId: "x", kind: "file", hash: "0".repeat(64), version: "1", size: 5, contentBase64: "AAAAAAA=" }];
  const create = (sampleBytes: number) => createInputBudget({ assets, materials, sampleBytes, paths, network }, limits);
  expect(() => create(400 * 1024)).toThrow("input-capacity-exceeded");
  const budget = create(224 * 1024 - 13 - networkBytes);
  budget.remember(materials.credentials);
  expect(budget.check()).toBe(limits.totalInputBytes);
  budget.remember([{ refId: "another", value: "a" }]);
  expect(() => budget.check()).toThrow("input-capacity-exceeded");
});

it("charges isolated upload samples to both host budgets and retains all real attachment checks", () => {
  const policy = { totalInputBytes: 8, singleAttachmentBytes: 5 };
  const inspect = (...files: { path: string; sampleBytes?: number }[]) => selectedUploadInputs(files.map(file => ({
    request: { protocol: "http", body: { kind: "binary", file, contentType: "application/octet-stream" } },
  })), policy);
  expect(inspect({ path: "", sampleBytes: 4 }, { path: "real.bin" })).toEqual({ paths: ["real.bin"], sampleBytes: 4 });
  expect(() => inspect({ path: "real.bin", sampleBytes: 0 })).toThrow();
  expect(() => inspect({ path: "", sampleBytes: 6 })).toThrow("input-capacity-exceeded");
  expect(() => inspect({ path: "", sampleBytes: 5 }, { path: "", sampleBytes: 4 })).toThrow("input-capacity-exceeded");
});

it("redacts malformed successful material JSON instead of exposing response fragments", async () => {
  const client = createMemberMaterialsClient({ baseUrl: binding.serverId, token: () => 'member-token', fetch: async () => new Response('private-material-response-marker', { status: 200 }) });
  await expect(client.loadLocal('10', { projectId: '3', credentials: [], attachments: [] }, new AbortController().signal)).rejects.toThrow('execution-invalid-response');
});

it("preserves material HTTP status and safe code when rejecting a server response", async () => {
  const client = createMemberMaterialsClient({ baseUrl: binding.serverId, token: () => 'member-token', fetch: async () => Response.json({ code: 'material_access_denied', message: 'private-material-marker' }, { status: 403 }) });
  await expect(client.loadLocal('10', { projectId: '3', credentials: [], attachments: [] }, new AbortController().signal)).rejects.toMatchObject({ status: 403, code: 'material_access_denied' });
});

it("preserves cancellation while consuming a successful material response body", async () => {
  const controller = new AbortController(), reason = new Error('material-read-cancelled');
  let reading!: () => void;
  const entered = new Promise<void>(resolve => { reading = resolve; });
  const client = createMemberMaterialsClient({ baseUrl: binding.serverId, token: () => 'member-token', fetch: async (_url, init) => new Response(new ReadableStream({ start(stream) { init!.signal!.addEventListener('abort', () => stream.error(init!.signal!.reason), { once: true }); }, pull() { reading(); } })) });
  const pending = client.loadLocal('10', { projectId: '3', credentials: [], attachments: [] }, controller.signal);
  await entered; controller.abort(reason);
  await expect(pending).rejects.toBe(reason);
});

it("rejects project A material returned to project B and never contacts a target", async () => {
  const before = hits;
  const wrong = batch(); wrong.scope.projectId = "4";
  const store = createOnlineProjectSecretStore(binding, async () => wrong);
  await expect(prepareRunCredentials(prepared(), binding, store)).rejects.toMatchObject({ code: "CREDENTIAL_UNAVAILABLE" });
  expect(hits).toBe(before);
});

it("rejects a changed credential version between preparation and start with zero target requests", async () => {
  const before = hits; let current = batch();
  const store = createOnlineProjectSecretStore(binding, async (_scope, selection) => {
    if (selection.credentials[0]?.version && selection.credentials[0].version !== current.credentials[0]!.version) throw new CredentialError("CREDENTIAL_VERSION_CONFLICT", ref.id);
    return current;
  });
  const plan = prepared(); const materials = await prepareRunCredentials(plan, binding, store);
  expect(materials.versions).toEqual({ [ref.id]: "1" });
  current = batch("2", "new-secret");
  const outcome = await materials.start().then(credentialBindings => invokeExecution(plan, { credentialBindings })).catch(error => error);
  expect(hits).toBe(before); expect(outcome).toMatchObject({ code: "CREDENTIAL_VERSION_CONFLICT" }); materials.dispose();
});

it("binds only the requested project reference per invocation and clears it when disposed", async () => {
  const store = createOnlineProjectSecretStore(binding, async (_scope, selection) => {
    expect(selection).toEqual({ projectId: "3", credentials: [{ refId: ref.id, ...(selection.credentials[0]?.version ? { version: "1" } : {}) }], attachments: [] });
    return batch();
  });
  const material = await prepareRunCredentials(prepared(), binding, store);
  const active = await material.start(); expect(active.resolve(ref)).toBe("project-secret");
  expect(() => active.resolve({ id: "unselected", policy: "test-auto" })).toThrow();
  material.dispose(); expect(() => active.resolve(ref)).toThrow();
  await expect(material.start()).rejects.toThrow();
});

it("refuses missing or unassigned remote credentials instead of producing empty authorization", async () => {
  const before = hits;
  const store = createOnlineProjectSecretStore(binding, async () => { throw new CredentialError("CREDENTIAL_MISSING", ref.id); });
  await expect(prepareRunCredentials(prepared(), binding, store)).rejects.toMatchObject({ code: "CREDENTIAL_MISSING" });
  expect(hits).toBe(before);
});

it("reads only fixed declared attachments, verifies digest and refuses PC paths and undeclared files", async () => {
  const bytes = Buffer.from("fixed csv\n"); const hash = createHash("sha256").update(bytes).digest("hex");
  const materials = batch(); materials.credentials = []; materials.attachments = [{ refId: "rows", version: "2", hash, size: bytes.length, kind: "file", contentBase64: bytes.toString("base64") }];
  const read = createDeclaredAttachmentReader(materials, { "data/rows.csv": { refId: "rows", version: "2", hash } });
  expect(Buffer.from(await read("data/rows.csv")).toString()).toBe("fixed csv\n");
  await expect(read("C:\\private\\rows.csv")).rejects.toThrow(); await expect(read("other.csv")).rejects.toThrow();
  const corrupt = structuredClone(materials); corrupt.attachments[0]!.contentBase64 = Buffer.from("other").toString("base64");
  await expect(createDeclaredAttachmentReader(corrupt, { "data/rows.csv": { refId: "rows", version: "2", hash } })("data/rows.csv")).rejects.toThrow(/digest|hash|bytes/i);
});

it("loads member materials using the dedicated snapshot endpoint and validates the returned scope", async () => {
  const calls: Array<{ url: string; body: unknown; authorization: string | null }> = [];
  const client = createMemberMaterialsClient({ baseUrl: binding.serverId, token: () => "member-control-token", fetch: async (input, options) => {
    calls.push({ url: String(input), body: JSON.parse(String(options?.body)), authorization: new Headers(options?.headers).get("authorization") });
    return new Response(JSON.stringify(batch()), { status: 200, headers: { "content-type": "application/json" } });
  } });
  const selection = { projectId: "3", credentials: [{ refId: ref.id }], attachments: [] };
  expect(await client.loadLocal("10", selection, new AbortController().signal)).toEqual(batch());
  expect(calls).toEqual([{ url: "https://control.example/api/v1/execution-snapshots/10/local-materials", body: selection, authorization: "Bearer member-control-token" }]);
});

it("supplies a declared attachment to Core data preparation and cleans its per-call directory", async () => {
  const bytes = Buffer.from("region\nfixed\n"); const hash = createHash("sha256").update(bytes).digest("hex");
  const materials = batch(); materials.credentials = []; materials.attachments = [{ refId: "rows", version: "1", hash, size: bytes.length, kind: "file", contentBase64: bytes.toString("base64") }];
  await expect(withDeclaredInputFiles(materials, { "data/rows.csv": { refId: "rows", version: "1", hash } },
    { totalInputBytes: bytes.length, minFreeDiskBytes: 1, sampleBytes: 1 }, async () => "unreachable")).rejects.toThrow("total input bytes");
  const plan = prepared(true); let root = "";
  const result = await withDeclaredInputFiles(materials, { "data/rows.csv": { refId: "rows", version: "1", hash } }, { totalInputBytes: 1024, minFreeDiskBytes: 1 }, async files => {
    root = files.workspaceRoot; expect(existsSync(files.pathFor("data/rows.csv"))).toBe(true);
    expect(() => files.pathFor("C:\\private\\rows.csv")).toThrow(); expect(() => files.pathFor("other.csv")).toThrow();
    return prepareTestData(plan.snapshot, testDataSelectionsForRequests(plan.snapshot, plan.selections), { workspaceRoot: files.workspaceRoot });
  });
  expect(result.sources[0]!.rows).toEqual([{ index: 0, values: { region: "fixed" } }]);
  expect(existsSync(root)).toBe(false);
});
