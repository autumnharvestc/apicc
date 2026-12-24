import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { createContractExecutionProject, contractExecutionIds as ids } from "../helpers/contractExecutionFixtures.js";
import { ContractProjectSchema } from "../../src/contract/workspace.js";
import { ApiRequestSchema } from "../../src/contract/request.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { createBuiltinExecutionRegistry } from "../../src/plugin/executionRegistry.js";
import { createEventBus } from "../../src/events/bus.js";
import { CollectionRunner } from "../../src/runner/runner.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";
import { protocolHeaders, ProtocolManifestSchema } from "../../src/contract/enterprise.js";
import { authorizeProtocols, parseProtocolRelease } from "../../src/plugins/enterprise.js";

const manifest = { format: "apicc-rpc-v1", id: "orders.rpc", version: "1.0.0", name: "Orders",
  operations: ["get", "add"], fields: [{ id: "channel", name: "Channel", kind: "choice", options: ["mobile", "web"], required: true },
    { id: "page", name: "Page", kind: "integer", required: false }] };
const payload = JSON.stringify(manifest);
const digest = createHash("sha256").update(payload).digest("hex");
const binding = { id: manifest.id, version: manifest.version, digest, operation: "get", parameters: { channel: "mobile", page: "1" } };
const api = { protocol: "http", method: "POST", baseUrl: "https://example.test", path: "/rpc", enterprise: binding,
  pathParams: [], query: [], headers: [], cookies: [] };

test("F05-5 validates enterprise declarations and preserves the pinned definition without loading a package", () => {
  expect(ApiRequestSchema.parse(api)).toMatchObject(api);
  expect(ApiRequestSchema.safeParse({ ...api, enterprise: { ...binding, script: "no" } }).success).toBe(false);
  expect(ProtocolManifestSchema.safeParse({ ...manifest, fields: [...manifest.fields, manifest.fields[0]] }).success).toBe(false);
  expect(() => parseProtocolRelease({ payload: payload + " ", digest })).toThrow(/摘要/);
  const approved = parseProtocolRelease({ digest, payload });
  expect(protocolHeaders(binding, approved)).toHaveProperty("X-APICC-Field-channel", "mobile");
  const invalid: Record<string,string>[] = [{}, { channel: "other" }, { channel: "mobile", page: "-1" }, { channel: "mobile", extra: "x" }];
  for (const parameters of invalid) {
    expect(() => protocolHeaders({ ...binding, parameters }, approved)).toThrow();
  }
  for (const change of [{ operation: "missing" }, { digest: "0".repeat(64) }, { id: "other.rpc" }, { version: "2.0.0" }]) {
    expect(() => protocolHeaders({ ...binding, ...change }, approved)).toThrow();
  }
});

test("F05-7 a real run needs a grant for this project and package, records the named protocol and honours cancellation", async () => {
  const incoming: Array<import("node:http").IncomingHttpHeaders> = [];
  const controller = new AbortController();
  const server = createServer((req, res) => {
    incoming.push(req.headers);
    if (incoming.length === 2) { controller.abort(); return; }
    res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const registry = createBuiltinExecutionRegistry({ profile: "no-script" });
  try {
    const baseUrl = "http://127.0.0.1:" + (server.address() as {port:number}).port;
    const project = createContractExecutionProject(baseUrl);
    const folder = project.collections[0]!.folders[0]!.folders[0]!;
    const asset = folder.apis[0]!;
    folder.preOperations = [];
    folder.postOperations = [];
    asset.cases[0]!.preOperations = [];
    asset.contract.request = ApiRequestSchema.parse({ ...api, baseUrl });
    const snapshot = createProjectSnapshot(ContractProjectSchema.parse(project));
    const run = (signal?: AbortSignal) => new CollectionRunner({ registry, bus: createEventBus(), failFast: false, timeouts: { connectTimeoutMs: 1500, totalTimeoutMs: 3000, signal } })
      .run({ snapshot, credentialBindings: { resolve: () => { throw new Error(); }, versions: {} } }, ids.collection);
    expect((await run()).failed).toBe(1);
    authorizeProtocols(registry, "unrelated", [{ payload, digest }]);
    expect((await run()).failed).toBe(1);
    expect(incoming).toHaveLength(0);
    authorizeProtocols(registry, project.id, [{ payload, digest }]);
    const result = await run();
    expect(result.passed).toBe(1);
    expect(incoming[0]).toMatchObject({ "x-apicc-protocol": "orders.rpc@1.0.0", "x-apicc-operation": "get", "x-apicc-field-channel": "mobile" });
    expect(result.cases[0]?.enterpriseProtocol).toEqual({ id: "orders.rpc", version: "1.0.0", operation: "get", digest });
    const collector=createExecutionEvidenceCollector({projectId:project.id,definitionRevision:snapshot.definitionRevision},[]);
    expect(collector.projectRun(result).cases[0]?.enterpriseProtocol).toEqual(result.cases[0]?.enterpriseProtocol);
    const privateCollector=createExecutionEvidenceCollector({projectId:project.id,definitionRevision:snapshot.definitionRevision},["SYNTHETIC_VALUE"]);
    const altered={...binding,operation:"SYNTHETIC_VALUE",parameters:{channel:"not-for-summary"}};
    const safe=privateCollector.projectRun({...result,cases:[{...result.cases[0]!,enterpriseProtocol:altered}]});
    expect(JSON.stringify(safe)).not.toMatch(/SYNTHETIC_VALUE|not-for-summary/);
    expect((await run(controller.signal)).passed).toBe(0);
    authorizeProtocols(registry, project.id, []);
    expect((await run()).failed).toBe(1);
    expect(incoming).toHaveLength(2);
  } finally {
    server.closeAllConnections();
    await registry.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
