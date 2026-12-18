import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { cloneProjectDefinition } from "../../src/assets/clone.js";
import { collectDefinedProjectCredentialRefs, rotateProjectSecretRefs } from "../../src/assets/secretRefs.js";
import { applyProjectSave, projectSaveDependencies } from "../../src/collaboration/projectSave.js";
import { ContractProjectSchema } from "../../src/contract/workspace.js";
import { collectCredentialMarkersForRequests, collectCredentialRefsForRequests, selectCredentialRequests } from "../../src/credentials/output.js";
import { prepareDebugExecution, runDebugExecution } from "../../src/debug/service.js";
import { exportOpenapi } from "../../src/design/openapi.js";
import { materializeParameters } from "../../src/request/parameters.js";
import { CollectionRunner } from "../../src/runner/runner.js";
import { createEventBus } from "../../src/events/bus.js";
import { decodeContractProjectFiles, encodeContractProjectFiles } from "../../src/storage/contractFiles.js";
import { createDefaultRegistry, previewContainerSettings } from "../../src/shared.js";
import { contractExecutionIds as ids, createContractExecutionProject } from "../helpers/contractExecutionFixtures.js";

const locator = { workspaceId: randomUUID(), groupId: randomUUID(), projectId: ids.project, collectionId: ids.collection,
  folderIds: [ids.outerFolder, ids.innerFolder], apiId: ids.contract };
const credential = { id: "order-token", policy: "test-auto" };
const pair = (key: string, value: string, enabled = true) => ({ key, value, enabled });

function orders(base = "http://127.0.0.1:58000") {
  const project = createContractExecutionProject(base);
  const module = project.collections[0]!, parent = module.folders[0]!, child = parent.folders[0]!;
  const asset = child.apis[0]!, request = asset.contract.request, testCase = asset.cases[0]!;
  module.description = "Order module";
  module.settings = {
    pathPrefix: "/api/",
    auth: { kind: "bearer", token: credential },
    headers: [pair("X-Client", "module"), pair("X-Global", "", false)],
    query: [pair("q", "one"), pair("q", "two")],
    requestSettings: { followRedirects: true, totalTimeoutMs: 10000 },
  };
  parent.description = "Orders";
  parent.settings = { pathPrefix: "/v%31/", query: [{ ...pair("q", "a&b"), append: true }, pair("global", "", false)],
    headers: [pair("x-client", "{{region}}"), pair("X-empty", "")], requestSettings: { maxRedirects: 0 } };
  child.settings = { pathPrefix: "{{region}}", headers: [pair("X-Role", "admin")],
    requestSettings: { followRedirects: false }, query: [pair("literal", "\\{{token}}")] };
  request.baseUrl = "";
  request.auth = { kind: "none" };
  request.path = "/orders";
  request.headers = [];
  const first = request.query[0]!;
  if (first.kind !== "inline") throw new Error("Expected an inline query");
  request.query = [{ ...first, name: "q", value: "last" }];
  request.appendQueryKeys = ["q"];
  request.requestSettings = { totalTimeoutMs: 3000 };
  testCase.requestSettingsOverride = { connectTimeoutMs: 2000 };
  return { project, module, parent, child, request, asset, testCase };
}

describe("container defaults", () => {
  it("persists the inherited override marker on inline rows without exposing it in effective parameters", async () => {
    const { project, request } = orders();
    const query = request.query[0]!;
    const marked = { ...query, inheritedOverride: true as const };
    request.query = [marked];
    const parsed = ContractProjectSchema.parse(project);
    const result = await decodeContractProjectFiles(encodeContractProjectFiles(parsed).files);
    expect(result.problems).toEqual([]);
    const saved = result.project!.collections[0]!.folders[0]!.folders[0]!.apis[0]!.contract.request;
    expect(saved.query).toEqual([marked]);
    const rows = previewContainerSettings({ project: result.project!, ...locator, request: saved });
    expect(rows.filter(row => row.kind === "query" && row.key === "q").at(-1)).toMatchObject({ value:"last" });
    expect(JSON.stringify(rows)).not.toContain("inheritedOverride");
    const snapshot = createProjectSnapshot(result.project!);
    expect(materializeParameters(saved.query, "query", snapshot.context, value => value)).toEqual([
      { name:"q", enabled:true, required:query.kind === "inline" && query.required, value:"last" },
    ]);
    const exported = exportOpenapi(snapshot, { kind:"project" }, { version:"3.1", allowLossy:true });
    expect(JSON.stringify(exported.document)).toContain('"name":"q"');
    expect(JSON.stringify(exported.document)).not.toContain("inheritedOverride");
    request.query = [{ id:query.id, kind: "componentRef", componentId: randomUUID(), expectedKind: "parameter" }];
    expect(ContractProjectSchema.safeParse(project).success).toBe(true);
    Object.assign(request.query[0]!, { inheritedOverride: true });
    expect(ContractProjectSchema.safeParse(project).success).toBe(false);
  });
  it("keeps debug drafts, saved requests, case replacements and unrelated free requests separate on the wire", async () => {
    const hits: string[] = [];
    const server = createServer((req, res) => { hits.push(req.url!.split("?")[0] + "|" + (req.headers["x-role"] ?? "")); res.end("ok"); });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const baseUrl = "http://127.0.0.1:" + (server.address() as { port: number }).port;
      const { project, request, testCase } = orders(baseUrl);
      testCase.requestOverride = { ...request, path: "/from-case" };
      const before = structuredClone(project);
      const snapshot = createProjectSnapshot(project);
      const common = { environmentId: ids.environment, parameters: {}, fields: [] };
      const invoke = async (input: Parameters<typeof prepareDebugExecution>[1]) => {
        const plan = prepareDebugExecution(snapshot, input);
        const result = await runDebugExecution(plan, { snapshot: plan.snapshot, credentialBindings: { versions: {}, resolve: () => "test" } },
          { registry: createDefaultRegistry() });
        expect(result.run.passed).toBe(1);
      };
      await invoke({ ...common, mode: "request", locator, request });
      await invoke({ ...common, mode: "request", locator, request: { ...request, path: "/draft" } });
      await invoke({ environmentId: ids.environment, mode: "case", locator, case: { ...locator, caseId: testCase.id, scope: "base" } });
      const { workspaceId, groupId, projectId } = locator;
      await invoke({ ...common, mode: "free", project: { workspaceId, groupId, projectId }, draftId: randomUUID(),
        request: { ...request, baseUrl, path: "/free" } });
      expect(hits).toEqual(["/api/v%31/environment/orders|admin", "/api/v%31/environment/draft|admin",
        "/api/v%31/environment/from-case|admin", "/free|"]);
      expect(project).toEqual(before);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it("runs nested initialization once per module and folder while issuing one correctly scoped request per selected case", async () => {
    const hits: string[] = [];
    const server = createServer((req, res) => { hits.push(req.url!.split("?")[0] + "|" + req.headers["x-trace"]); res.end("ok"); });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const { project, module, parent, child, asset, request, testCase } = orders("http://127.0.0.1:" + (server.address() as { port: number }).port);
      const op = (label: string) => ({ type: "script" as const, id: randomUUID(),
        content: 'pm.variables.set("trace", (pm.variables.get("trace") ?? "") + "' + label + '")' });
      module.preOperations = [op("M"), op("N")];
      module.postOperations = [op("m")];
      parent.preOperations = [op("P")];
      parent.postOperations = [op("p")];
      child.preOperations = [op("F")];
      child.postOperations = [op("f")];
      child.settings!.headers!.push(pair("X-Trace", "{{trace}}"));
      testCase.preOperations = [op("C")];
      testCase.postOperations = [op("c")];
      asset.cases.push({ ...testCase, id: randomUUID(), name: "other", requestOverride: { ...request, path: "/second" },
        preOperations: [op("D")], postOperations: [op("d")] });
      const runner = new CollectionRunner({ registry: createDefaultRegistry(), bus: createEventBus(), failFast: false,
        timeouts: { connectTimeoutMs: 2000, totalTimeoutMs: 3000 } });
      const state: Record<string, string> = {};
      const result = await runner.run({ snapshot: createProjectSnapshot(project), credentialBindings: { versions: {}, resolve: () => "test" } }, module.id, {
        environmentId: ids.environment, runtimeBridge: { get: () => ({}), set: vars => Object.assign(state, vars) },
      });
      expect(result.passed).toBe(2);
      expect(hits).toEqual(["/api/v%31/environment/orders|MNPFC", "/api/v%31/environment/second|MNPFCcD"]);
      expect(state.trace).toBe("MNPFCcDdfpm");
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
  it("rotates project-scoped secrets and remaps nested auth components when copying a definition", () => {
    const { project, child } = orders();
    const id = randomUUID();
    project.components.push({ id, kind: "auth", formatVersion: 1, name: "User", description: "", definition: { kind: "none" } });
    child.settings!.auth = { kind: "componentRef", componentId: id, expectedKind: "auth" };
    expect(collectDefinedProjectCredentialRefs(project)).toEqual([credential]);
    const copied = cloneProjectDefinition(project, { newId: () => randomUUID() }).project;
    expect(copied.collections[0]!.settings!.auth).not.toEqual(project.collections[0]!.settings!.auth);
    expect(copied.collections[0]!.folders[0]!.folders[0]!.settings!.auth).toMatchObject({ componentId: copied.components[0]!.id });
    expect(collectDefinedProjectCredentialRefs(rotateProjectSecretRefs(project, { newId: () => "rotated" })))
      .toEqual([{ id: "rotated", policy: "test-auto" }]);
  });

  it("rejects stale request or case changes if their parent settings changed, preserving unrelated siblings", () => {
    const { project, child, request, asset, testCase } = orders();
    const apiEdit = { kind: "api" as const, target: locator, baseline: asset, submitted: structuredClone(asset) };
    apiEdit.submitted.contract.request.path = "/changed";
    const caseEdit = { kind: "case" as const, target: locator, baselineRequest: request, baseline: testCase,
      submitted: { ...testCase, name: "changed" }, deletes: [] };
    const apiSave = { ...apiEdit, dependencies: projectSaveDependencies(project, apiEdit) };
    const caseSave = { ...caseEdit, dependencies: projectSaveDependencies(project, caseEdit) };
    project.collections[0]!.folders.push({ name: child.name, id: randomUUID(), folders: [], apis: [], preOperations: [], postOperations: [], settings: { pathPrefix: "/other" } });
    expect(applyProjectSave(project, apiSave).status).toBe("ready");
    expect(applyProjectSave(project, caseSave).status).toBe("ready");
    child.settings!.pathPrefix = "new";
    expect(applyProjectSave(project, apiSave)).toMatchObject({ status: "conflict", conflict: { reason: "dependency-changed" } });
    expect(applyProjectSave(project, caseSave)).toMatchObject({ status: "conflict", conflict: { reason: "dependency-changed" } });
  });
  it("refuses missing inherited components and tracks the exact folder reference", () => {
    const { project, child, request } = orders();
    const id = randomUUID();
    child.settings!.auth = { kind: "componentRef", componentId: id, expectedKind: "auth" };
    const missing = createProjectSnapshot(project);
    expect(missing.context.checkGate("execution", ids.contract).ok).toBe(false);
    expect(missing.context.checkGate("execution", ids.contract, { ...request, disableInheritedAuth: true }).ok).toBe(true);
    project.components.push({ id, kind: "auth", formatVersion: 1, name: "Orders", description: "", definition: { kind: "bearer", token: credential } });
    const snapshot = createProjectSnapshot(project);
    expect(snapshot.context.referencesTo(id)).toMatchObject([{ ownerId: child.id, expectedKind: "auth" }]);
    expect(snapshot.context.checkGate("execution", ids.contract).ok).toBe(true);
  });
  it("preserves only declared overrides on both project-file encode and decode", async () => {
    const { project, module, parent, request } = orders();
    expect(ContractProjectSchema.safeParse(project).success).toBe(true);
    const { files } = encodeContractProjectFiles(project);
    const result = await decodeContractProjectFiles(files);
    expect(result.problems).toEqual([]);
    const saved = result.project!.collections[0]!;
    expect(saved.description).toBe("Order module");
    expect(saved.settings).toEqual(module.settings);
    expect(saved.folders[0]!.description).toBe("Orders");
    expect(saved.folders[0]!.settings).toEqual(parent.settings);
    expect(saved.folders[0]!.folders[0]!.apis[0]!.contract.request).toEqual(request);
    expect(saved.folders[0]!.folders[0]!.apis[0]!.cases[0]!.requestSettingsOverride).toEqual({ connectTimeoutMs: 2000 });
  });

  it.each(["//other.example", "http://other.example", "/a/%2e./b", "a?b", "a#b", "a\\b"])("rejects invalid prefix %s", pathPrefix => {
    const { project, module } = orders();
    module.settings = { pathPrefix };
    expect(ContractProjectSchema.safeParse(project).success).toBe(false);
  });

  it("previews the actual winning sources, order, disabled rows and masked credentials without mutating the definition", () => {
    const { project, testCase } = orders();
    const before = structuredClone(project);
    const rows = previewContainerSettings({ project, ...locator, environmentId: ids.environment, testCase });
    expect(rows.filter(row => row.kind === "query" && !row.disabled).map(row => row.value))
      .toEqual(["one", "two", "a&b", "{{token}}", "last"]);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "baseUrl", source: expect.objectContaining({ id: ids.environment }) }),
      expect.objectContaining({ kind: "headers", key: "x-client", overridden: true, source: expect.objectContaining({ id: ids.outerFolder }) }),
      expect.objectContaining({ kind: "headers", key: "X-Global", disabled: true }),
      expect.objectContaining({ kind: "auth", value: "bearer", source: expect.objectContaining({ id: ids.collection }) }),
      expect.objectContaining({ kind: "headers", key: "Authorization", value: "[REDACTED]", generated: true }),
      expect.objectContaining({ kind: "requestSettings", key: "connectTimeoutMs", value: "2000", source: expect.objectContaining({ id: ids.case }) }),
      expect.objectContaining({ kind: "requestSettings", key: "followRedirects", value: "false", source: expect.objectContaining({ id: ids.innerFolder }) }),
    ]));
    expect(JSON.stringify(rows)).not.toContain(credential.id);
    expect(project).toEqual(before);
  });

  it("binds only the effective ancestor secret and never includes it after explicit opt out", () => {
    const { project, request, child } = orders();
    const refs = () => {
      const snapshot = createProjectSnapshot(project);
      const asset = snapshot.project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
      return collectCredentialRefsForRequests(snapshot.project, selectCredentialRequests(snapshot, [{ asset }]));
    };
    expect(refs()).toEqual([credential]);
    request.disableInheritedAuth = true;
    expect(refs()).toEqual([]);
    delete request.disableInheritedAuth;
    child.settings!.auth = { kind: "none" };
    expect(refs()).toEqual([]);
    delete child.settings!.auth;
    expect(refs()).toEqual([credential]);
  });

  it("sends one real request per debug action with the same precedence, path and limits as the preview", async () => {
    const hits: { url: string; headers: Record<string, string | string[] | undefined> }[] = [];
    const server = createServer((req, res) => {
      hits.push({ url: req.url!, headers: req.headers });
      res.end(req.headers.authorization ?? req.url);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const { project, request, testCase, module, child } = orders("http://127.0.0.1:" + (server.address() as { port: number }).port);
      const secret = "synthetic-order-secret";
      const bindings = { resolve: () => secret, versions: {} };
      const send = async () => {
        const plan = prepareDebugExecution(createProjectSnapshot(project), { mode: "case", locator, case: { ...locator, caseId: testCase.id, scope: "base" }, environmentId: ids.environment });
        const markers = collectCredentialMarkersForRequests(plan.snapshot.project, selectCredentialRequests(plan.snapshot, plan.credentialSelections), bindings);
        const result = await runDebugExecution(plan, { snapshot: plan.snapshot, credentialBindings: bindings }, { registry: createDefaultRegistry(), credentialMarkers: markers });
        expect(result.run.passed).toBe(1);
        expect(JSON.stringify(result)).not.toContain(secret);
        expect(JSON.stringify(result)).not.toMatch(/hidden(&|%26)marker/);
        return result;
      };
      project.globals.headers.push(pair("authorization", "manual"));
      const result = await send();
      expect(hits[0]!.url).toBe("/api/v%31/environment/orders?q=one&q=two&q=a%26b&literal=%7B%7Btoken%7D%7D&q=last");
      expect(hits[0]!.headers).toMatchObject({ authorization: "Bearer " + secret, "x-client": "environment", "x-empty": "", "x-role": "admin" });
      expect(hits[0]!.headers["x-global"]).toBeUndefined();
      expect(result.exchanges[0]!.settings).toMatchObject({ followRedirects: false, maxRedirects: 0, totalTimeoutMs: 3000, connectTimeoutMs: 2000 });
      request.disableInheritedAuth = true;
      request.path = "/api/v%31/environment/orders";
      await send();
      expect(hits[1]!.headers.authorization).toBeUndefined();
      expect(hits[1]!.url).toBe(hits[0]!.url);
      expect(previewContainerSettings({ project, ...locator }).some(row => row.key.toLowerCase() === "authorization")).toBe(false);
      delete request.disableInheritedAuth;
      module.settings!.auth = { kind: "apikey", placement: "query", name: "q", value: credential };
      await send();
      expect(hits[2]!.url).toBe("/api/v%31/environment/orders?literal=%7B%7Btoken%7D%7D&q=" + secret);
      expect(hits[2]!.headers.authorization).toBeUndefined();
      expect(hits).toHaveLength(3);
      child.settings!.query!.push(pair("api_token", "hidden&marker"));
      await send();
      expect(hits[3]!.url).toContain("api_token=hidden%26marker");
      project.environments[0]!.baseUrls[module.id] += "/api/";
      request.path = "/environment/orders";
      await send();
      expect(hits[4]!.url).toMatch(/^\/api\/v%31\/environment\/orders\?/);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
  it("merges complete and overlapping segments without decoding path data or dropping trailing slashes", () => {
    const { project, parent, child, request } = orders();
    parent.settings!.pathPrefix = "/api/v1/";
    child.settings!.pathPrefix = "/v1/product%2Fdetail";
    request.path = "/product%2Fdetail/users/";
    const effective = () => previewContainerSettings({ project, ...locator }).find(row => row.kind === "path")!.value;
    expect(effective()).toBe("/api/v1/product%2Fdetail/users/");
    child.settings!.pathPrefix = "";
    expect(effective()).toBe("/product%2Fdetail/users/");
    delete child.settings!.pathPrefix;
    request.path = "/v10";
    expect(effective()).toBe("/api/v1/v10");
  });
});
