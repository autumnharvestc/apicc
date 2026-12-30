import { createServer, type Server } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDefaultRegistry, CredentialError, getSourceApiRevision } from "@apitern/core";
import { createSession } from "../../src/main/session.js";
import { previewCollectionLaunch } from "../../src/main/collectionLaunch.js";
import { runCollection, sendDebug } from "../../src/main/debug.js";
import { createDebugController } from "../../src/main/debugController.js";
import type { DebugCredentialHost, PreparedDesktopExecutionRun } from "../../src/main/credentialHost.js";
import { findApi, IDS, makeWorkspace, makeTempRoot, persistWorkspace, projectOne } from "./helpers/contract-assets.js";
import type { ApiLocator } from "../../src/shared/locations.js";

let server: Server;
let baseUrl = "";
let serverHits = 0;
const roots: Array<{ dispose: () => Promise<void> }> = [];

function workspaceBytes(root: string): string {
  const entries: Array<[string, string]> = [];
  const visit = (directory: string): void => {
    for (const item of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const path = join(directory, item.name);
      if (item.isDirectory()) visit(path);
      else entries.push([relative(root, path).replaceAll("\\", "/"), readFileSync(path).toString("base64")]);
    }
  };
  visit(root);
  return JSON.stringify(entries);
}

beforeAll(async () => {
  server = createServer((_req, res) => {
    serverHits += 1;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  await Promise.all(roots.map((root) => root.dispose()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function setup(options: { environment?: boolean; scope?: string; unreachable?: boolean; assertStatus?: boolean; dataset?: boolean; path?: string } = {}) {
  const root = await makeTempRoot("apicc-debug-assets-");
  roots.push(root);
  const workspace = makeWorkspace();
  const project = projectOne(workspace);
  const api = findApi(project, IDS.sharedApi)!;
  api.cases = [api.cases[0]!];
  api.contract.request = {
    protocol: "http",
    method: "GET",
    baseUrl: options.environment ? "{{baseUrl}}" : options.unreachable ? "http://127.0.0.1:1" : baseUrl,
    path: options.path ?? "/x",
    pathParams: [], query: [], headers: [], cookies: [],
    auth: { kind: "none" }, body: { kind: "none" },
  };
  api.contract.request.auth = { kind: "none" };
  api.cases[0]!.scope = options.scope ?? "base";
  if (options.dataset) {
    const datasetId = "10000000-0000-4000-8000-000000000099";
    project.datasets = [{ formatVersion: 1, id: datasetId, name: "debug-values", columns: ["number", "flag", "nil", "empty"], rows: [{ number: 0, flag: false, nil: null, empty: "" }] }];
    api.cases[0]!.dataDriver = { kind: "dataset", datasetId };
    api.cases[0]!.postOperations = [{ id: "b1-debug-values", type: "script", content: 'pm.assert(pm.variables.get("number") === "0" && pm.variables.get("flag") === "false" && pm.variables.get("nil") === "null" && pm.variables.get("empty") === "", "typed dataset text");' }];
  }
  if (options.assertStatus) api.cases[0]!.assertions.push({ id: "as1", target: "status", op: "eq", expected: "200" });
  if (options.environment) {
    const environment = project.environments[0]!;
    environment.variables.baseUrl = baseUrl;
    environment.baseUrls[IDS.collectionOne] = baseUrl;
  }
  await persistWorkspace(root.path, workspace);
  const session = createSession();
  await session.open(root.path);
  const locator: ApiLocator = {
    workspaceId: IDS.workspace,
    groupId: IDS.groupOne,
    projectId: IDS.projectOne,
    collectionId: IDS.collectionOne,
    folderIds: [],
    apiId: IDS.sharedApi,
  };
  return { session, locator, api, project };
}

async function setupProjectWithoutCollections() {
  const root = await makeTempRoot("apicc-debug-free-");
  roots.push(root);
  const workspace = makeWorkspace();
  const project = projectOne(workspace);
  project.collections = [];
  await persistWorkspace(root.path, workspace);
  const session = createSession();
  await session.open(root.path);
  const projectLocator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
  return { session, project, projectLocator };
}

describe("case draft order", () => {
  it("preserves the first edited case in the reopened module, request sequence and archive", async () => {
    const root = await makeTempRoot("apicc-draft-order-"); roots.push(root);
    const workspace = makeWorkspace(), project = projectOne(workspace), collection = project.collections[0]!;
    const api = findApi(project, IDS.sharedApi)!;
    collection.folders = [];
    collection.preOperations = [];
    api.contract.request.baseUrl = baseUrl;
    api.contract.request.auth = { kind: "none" };
    api.contract.request.path = "/first";
    const first = { ...api.cases[0]!, scope: "base", name: "first" };
    const next = { ...first, id: "next", name: "next", requestOverride: { ...api.contract.request, path: "/next" } };
    api.cases = [first, next];
    await persistWorkspace(root.path, workspace);
    const locator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: project.id, collectionId: collection.id };
    const at = { ...locator, folderIds: [], apiId: IDS.sharedApi };
    const session = createSession(); await session.open(root.path);
    const edited = { ...first, name: "edited first", assertions: [{ id: "status", target: "status" as const, op: "eq" as const, expected: "200" }] };
    const before = serverHits;
    const saved = await session.saveDraftCase({ ...at, caseId: first.id, scope: first.scope }, edited,
      getSourceApiRevision(session.locateApi(at)!.api));
    const reopened = createSession(); await reopened.open(root.path);
    const loaded = reopened.locateApi(at)!;
    expect.soft(loaded.api.cases.map(row => row.id)).toEqual([IDS.sharedCase, "next"]);
    expect(saved.sourceApiRevision).toBe(getSourceApiRevision(loaded.api));
    const preview = previewCollectionLaunch(loaded.project, collection.id);
    expect.soft(preview.cases.map(row => row.caseName)).toEqual(["edited first", "next"]);
    expect(preview.revision).toBe(saved.sourceProjectRevision);
    expect(serverHits).toBe(before);
    const received: string[] = [];
    const capture = (request: import("node:http").IncomingMessage) => { received.push(request.method + " " + request.url); };
    server.on("request", capture);
    try {
      const result = await runCollection(reopened, { locator, invocationId: crypto.randomUUID(), preview: { root: root.path, revision: preview.revision } });
      expect.soft(received).toEqual(["GET /first", "GET /next"]);
      expect(result.passed).toBe(2);
      expect.soft(result.cases.map(row => row.caseName)).toEqual(["edited first", "next"]);
      const archive = JSON.parse(readFileSync(join(root.path, ".apicc", "runs", result.archiveFile!), "utf8"));
      expect(archive.cases).toMatchObject([{ caseId: IDS.sharedCase, caseName: "edited first" }, { caseId: "next", caseName: "next" }]);
    } finally { server.off("request", capture); }
  });

  it("updates only the matching scope in place across deletions and appends new cases in selection order", async () => {
    const { session, locator, api } = await setup();
    const direct = session.locateApi(locator)!.api;
    const original = api.cases[0]!;
    const dev = { ...original, scope: "dev", name: "development" };
    const suffix = { ...original, id: "tail", name: "tail" };
    const additions = [{ ...original, id: "remove", name: "remove" }, dev, suffix, { ...original, id: "remove-too" }];
    const batch = await session.saveApi(locator, { ...direct, cases: [...direct.cases, ...additions] }, [], undefined, getSourceApiRevision(direct));
    expect(batch.api.cases.map(row => [row.id, row.scope])).toEqual([
      [IDS.sharedCase, "base"], ["remove", "base"], [IDS.sharedCase, "dev"], ["tail", "base"], ["remove-too", "base"],
    ]);
    const saved = await session.saveDraftCase({ ...locator, caseId: dev.id, scope: dev.scope }, { ...dev, name: "edited dev" },
      batch.sourceApiRevision, [{ caseId: "remove", scope: "base" }, { caseId: "remove-too", scope: "base" }]);
    const added = { ...original, id: "added", name: "new" };
    await session.saveDraftCase({ ...locator, caseId: added.id, scope: added.scope }, added, saved.sourceApiRevision);
    const reopened = createSession(); await reopened.open(session.root!);
    const rows = reopened.locateApi(locator)!.api.cases;
    expect(rows.map(row => [row.id, row.scope, row.name])).toEqual([
      [IDS.sharedCase, "base", original.name], [IDS.sharedCase, "dev", "edited dev"], ["tail", "base", "tail"], ["added", "base", "new"],
    ]);
  });
});

describe("sendDebug", () => {
  it("B01 previews nested effective cases and skipped APIs without sending, then records the actual data rows", async () => {
    const root = await makeTempRoot("apicc-launch-scope-"); roots.push(root);
    const workspace = makeWorkspace(), project = projectOne(workspace), collection = project.collections[0]!;
    collection.preOperations = [];
    const direct = findApi(project, IDS.sharedApi)!, nested = findApi(project, IDS.deepApi)!;
    direct.cases = [{ ...direct.cases[0]!, scope: "base", name: "baseline" }, { ...direct.cases[0]!, scope: "dev", name: "development" },
      { ...direct.cases[0]!, id: "case-other", scope: "base", name: "different case" }];
    nested.cases = [{ ...nested.cases[0]!, scope: "dev" }];
    const datasetId = "10000000-0000-4000-8000-000000000099";
    project.datasets = [{ formatVersion: 1, id: datasetId, name: "two rows", columns: ["n"], rows: [{n:1},{n:2}] }];
    nested.cases[0]!.dataDriver = { kind: "dataset", datasetId };
    for (const asset of [direct,nested]) { asset.contract.request.baseUrl = baseUrl; asset.contract.request.auth = {kind:"none"}; }
    await persistWorkspace(root.path,workspace);
    const session = createSession(); await session.open(root.path);
    const saved = session.locateProject({workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:project.id})!.project;
    const locator = {workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: project.id, collectionId: collection.id};
    const before = serverHits, baseline = previewCollectionLaunch(saved, collection.id);
    expect(baseline.cases.map(c => c.caseName)).toEqual(["baseline","different case"]);
    expect(baseline.skipped).toEqual([expect.objectContaining({apiId:nested.contract.id})]);
    const dev = previewCollectionLaunch(saved,collection.id,IDS.environment);
    expect(dev.cases.map(c => c.caseName)).toEqual(["development","different case",nested.cases[0]!.name]);
    expect(dev.cases[2]).toMatchObject({folderIds:[IDS.folderOne,IDS.folderTwo],dataDriven:true});
    await expect(runCollection(session,{locator, envName:"dev", preview:{root:root.path, revision:"obsolete", environmentId:IDS.environment}})).rejects.toThrow("run-launch-preview-changed");
    expect(serverHits).toBe(before);
    const invocationId = crypto.randomUUID();
    const input = {locator,invocationId,envName:"dev",preview:{root:root.path,revision:dev.revision,environmentId:IDS.environment}};
    const pending = runCollection(session, input);
    input.invocationId = crypto.randomUUID();
    const result = await pending;
    expect(serverHits-before).toBe(4);
    expect(result.cases.map(row => row.caseName)).toEqual(["development","different case",nested.cases[0]!.name,nested.cases[0]!.name]);
    expect(result.executionIdentity).toMatchObject({invocationId, environmentId:IDS.environment, definitionRevision:dev.revision});
    expect(result.workflowId).toBeUndefined();
    for (const row of result.cases) {
      expect(row.evidence?.identity.invocationId).toBe(invocationId);
      expect(row.evidence?.identity.workflowId).toBeUndefined();
    }
    expect(result.archiveFile).toMatch(/^run-.+\.json$/);
    expect(JSON.parse(readFileSync(join(root.path,".apicc","runs",result.archiveFile! + ".scope"), "utf8")).scope).toEqual({workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:project.id});
  });
  it("stops inside a multi-row case and reports rows and protocol starts separately", async () => {
    const root = await makeTempRoot("apicc-launch-stop-"); roots.push(root);
    const workspace = makeWorkspace(), project = projectOne(workspace), collection = project.collections[0]!;
    collection.preOperations = [];
    const direct = findApi(project, IDS.sharedApi)!;
    collection.apis = [direct]; collection.folders = [];
    direct.contract.request.baseUrl = baseUrl;
    direct.contract.request.auth = {kind:"none"};
    const datasetId = "10000000-0000-4000-8000-000000000099";
    project.datasets = [{formatVersion:1,id:datasetId,name:"three rows",columns:["n"],rows:[{n:1},{n:2},{n:3}]}];
    direct.cases = [{...direct.cases[0]!,scope:"base",dataDriver:{kind:"dataset",datasetId}}];
    await persistWorkspace(root.path,workspace);
    const session = createSession();
    await session.open(root.path);
    const stop = new AbortController(), before = serverHits;
    const original = structuredClone(session.workspace);
    const received: string[] = [];
    const cancel = (request: import("node:http").IncomingMessage) => {
      received.push(`${request.method} ${request.url}`);
      stop.abort();
    };
    server.once("request", cancel);
    try {
      const locator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: project.id, collectionId: collection.id };
      const invocationId = crypto.randomUUID();
      const result = await runCollection(session,{locator,invocationId},undefined,undefined,undefined,stop.signal);
      expect(serverHits-before).toBe(1);
      expect(received).toEqual(["GET /items"]);
      expect((await createSession().open(root.path)).workspace).toEqual(original);
      expect(result.moduleScope).toEqual({started:1,total:1,rowsStarted:1,requestsStarted:1,rowsPlanned:3});
      const archived = JSON.parse(readFileSync(join(root.path,".apicc","runs",result.archiveFile!),"utf8"));
      expect(archived.moduleScope).toEqual(result.moduleScope);
      for (const report of [result, archived]) {
        expect(report).toMatchObject({
          moduleStopped: true, executionIdentity: { invocationId },
          cases: [{ evidence: { identity: { invocationId, rowIndex: 0 } } }],
        });
      }
    } finally { server.off("request", cancel); }
  });

  it("keeps the module invocation on a partial result and its container evidence before any case starts", async () => {
    const root = await makeTempRoot("apicc-launch-partial-"); roots.push(root);
    const workspace = makeWorkspace(), project = projectOne(workspace), collection = project.collections[0]!;
    collection.preOperations = [{ id:"pre", type:"script", content:'console.log("module started"); throw Error("stop before cases")' }];
    const api = findApi(project, IDS.sharedApi)!;
    collection.apis = [api]; collection.folders = [];
    api.cases = [{ ...api.cases[0]!, scope: "base" }];
    api.contract.request.baseUrl = baseUrl;
    api.contract.request.auth = {kind:"none"};
    await persistWorkspace(root.path, workspace);
    const session = createSession();
    await session.open(root.path);
    const invocationId = crypto.randomUUID(), before = serverHits;
    const locator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: project.id, collectionId: collection.id };
    await expect(runCollection(session, { locator, invocationId })).rejects.toMatchObject({
      partialResult: { executionIdentity: { invocationId }, cases: [], containerEvidence: [{ identity: { invocationId } }] },
    });
    expect(serverHits).toBe(before);
  });

  it("B1 desktop debug prepares selected project data and retains single row identity", async () => {
    const { session, locator, api } = await setup({ dataset: true });
    const result = await sendDebug(session, { locator, caseId: api.cases[0]!.id });
    expect(result.run.total).toBe(1);
    expect(result.outcome.passed).toBe(true);
    expect(result.outcome.row).toBe(0);
    expect(result.outcome.assertions).toContainEqual({ pass: true, message: "typed dataset text" });
  });
  it("以基座用例调试：返回单条结果且断言评估", async () => {
    const { session, locator, api } = await setup({ assertStatus: true });
    const result = await sendDebug(session, { locator, caseId: api.cases[0]!.id, envName: undefined });
    expect(result.run.total).toBe(1);
    expect(result.outcome.passed).toBe(true);
  });

  it("环境变量在调试中生效", async () => {
    const { session, locator, api } = await setup({ environment: true });
    const result = await sendDebug(session, { locator, caseId: api.cases[0]!.id, envName: "dev" });
    expect(result.outcome.error).toBeUndefined();
    expect(result.outcome.passed).toBe(true);
  });

  it("DebugOutput 携带响应快照（status/headers/bodyText/timeMs）", async () => {
    const { session, locator, api } = await setup({ environment: true });
    const result = await sendDebug(session, { locator, caseId: api.cases[0]!.id, envName: "dev" });
    expect(result.response).toBeDefined();
    expect(result.response!.status).toBe(200);
    expect(result.response!.bodyText).toContain("ok");
    expect(result.response!.headers["content-type"]).toContain("application/json");
    expect(result.response!.timeMs).toBeGreaterThanOrEqual(0);
  });

  it("未知 envName 显式拒绝而非静默降级为无环境运行", async () => {
    const { session, locator, api } = await setup();
    await expect(sendDebug(session, { locator, caseId: api.cases[0]!.id, envName: "ghost" })).rejects.toThrow(/未找到环境: ghost/);
  });

  it("env-scope 用例无环境调试：可读报错而非 undefined outcome", async () => {
    const { session, locator, api } = await setup({ scope: "dev" });
    await expect(sendDebug(session, { locator, caseId: api.cases[0]!.id, envName: undefined })).rejects.toThrow(
      /不适用于当前调试环境/,
    );
  });

  it("网络错误进入 outcome.error 而非抛出", async () => {
    const { session, locator, api } = await setup({ unreachable: true });
    const result = await sendDebug(session, { locator, caseId: api.cases[0]!.id, envName: undefined });
    expect(result.outcome.passed).toBe(false);
    expect(result.outcome.error).toContain("refused");
  });
});

describe("debug controller", () => {
  it("routes a case to the selected same-name environment's HTTP server and variables by ID", async () => {
    const { session, locator, api, project } = await setup({environment:true,path:"/{{marker}}"});
    const env = project.environments[0]!;
    const otherPaths: string[] = [];
    const other = createServer((req, res) => { otherPaths.push(req.url!); res.end("{}"); });
    await new Promise<void>(resolve => other.listen(0, "127.0.0.1", resolve));
    try {
      const scope = { workspaceId:locator.workspaceId, groupId:locator.groupId, projectId:locator.projectId };
      const second = await session.createEnvironment(scope, { name:env.name, variables:{ marker:"second" },
        baseUrls:{[locator.collectionId]:`http://127.0.0.1:${(other.address() as {port:number}).port}`} });
      await session.setEnvironmentVariables({...scope,environmentId:env.id}, { marker:"first" });
      const controller = createDebugController(session, () => createDefaultRegistry(), {prepareRunForRequests: async (_scope,snapshot) =>
        ({ run:{snapshot,credentialBindings:{resolve:()=>{throw new Error("unexpected credential");},versions:{}}},refs:[],markers:[] })});
      const owner = {}, firstPaths: string[] = [];
      const observe = (req: import("node:http").IncomingMessage) => { firstPaths.push(req.url!); };
      server.on("request", observe);
      try {
        for (const environmentId of [env.id,second.id]) {
          const started = controller.start(owner,{mode:"case",locator,case:{...locator,caseId:api.cases[0]!.id,scope:api.cases[0]!.scope},environmentId});
          expect((await controller.wait(owner,started.runId)).run.failed).toBe(0);
        }
        expect(firstPaths).toEqual(["/first"]);
        expect(otherPaths).toEqual(["/second"]);
      } finally { server.off("request", observe); }
    } finally { await new Promise<void>(resolve => other.close(() => resolve())); }
  });
  it("runs a project-owned free request without persisting or exposing its temporary asset identity", async () => {
    const { session, project, projectLocator } = await setupProjectWithoutCollections();
    const diskBefore = workspaceBytes(session.root!);
    const projectBefore = JSON.stringify(session.locateProject(projectLocator)?.project);
    let preparedScope: unknown;
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async (scope, snapshot) => {
        preparedScope = scope;
        return {
          run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
          refs: [],
          markers: [],
        };
      },
    };
    const persisted: unknown[] = [];
    const controller = createDebugController(session, () => createDefaultRegistry(), credentials, {
      append: async (result: unknown) => { persisted.push(result); },
    } as never);
    const owner = {};
    serverHits = 0;
    const started = controller.start(owner, {
      mode: "free",
      project: projectLocator,
      draftId: "10000000-0000-4000-8000-000000000079",
      request: {
        protocol: "http", method: "GET", baseUrl, path: "/free-project", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "none" },
      },
      parameters: {},
      fields: [],
    });

    const result = await controller.wait(owner, started.runId);

    expect(preparedScope).toEqual(projectLocator);
    expect(result.mode).toBe("free");
    expect(result.source).toMatchObject({ sourceKind: "free", project: projectLocator, draftId: "10000000-0000-4000-8000-000000000079" });
    expect(JSON.stringify(result)).not.toMatch(/collectionId|apiId|caseId|__debug/);
    expect(serverHits).toBe(1);
    expect(persisted).toEqual([result]);
    expect(project.collections).toEqual([]);
    expect(JSON.stringify(session.locateProject(projectLocator)?.project)).toBe(projectBefore);
    expect(workspaceBytes(session.root!)).toBe(diskBefore);
  });

  it("rejects a free request for an unknown project or environment in the opened workspace", async () => {
    const { session, project } = await setupProjectWithoutCollections();
    let appends = 0;
    const controller = createDebugController(session, () => createDefaultRegistry(), {
      prepareRunForRequests: async (_scope, snapshot) => ({
        run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
        refs: [],
        markers: [],
      }),
    }, { append: async () => { appends += 1; } } as never);
    serverHits = 0;

    expect(() => controller.start({}, {
      mode: "free",
      project: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: "10000000-0000-4000-8000-000000000079" },
      draftId: "10000000-0000-4000-8000-000000000080",
      request: {
        protocol: "http", method: "GET", baseUrl, path: "/must-not-send", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "none" },
      },
      parameters: {},
      fields: [],
    })).toThrow(/未找到项目/);

    expect(() => controller.start({}, {
      mode: "free",
      project: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne },
      draftId: "10000000-0000-4000-8000-000000000081",
      environmentId: "10000000-0000-4000-8000-000000000082",
      request: {
        protocol: "http", method: "GET", baseUrl, path: "/must-not-send", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "none" },
      },
      parameters: {},
      fields: [],
    })).toThrow();

    expect(serverHits).toBe(0);
    expect(appends).toBe(0);
    expect(project.collections).toEqual([]);
  });

  it("persists one record from the shared completion even when wait is repeated", async () => {
    const { session, locator } = await setup();
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async (_scope, snapshot) => ({
        run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
        refs: [],
        markers: [],
      }),
    };
    const persisted: unknown[] = [];
    const historyId = "10000000-0000-4000-8000-000000000044";
    const history = {
      append: async (result: unknown) => { persisted.push(result); return {historyId}; },
    };
    const controller = createDebugController(session, () => createDefaultRegistry(), credentials, history as never);
    const owner = {};
    const started = controller.start(owner, {
      mode: "request",
      locator,
      request: {
        protocol: "http", method: "GET", baseUrl, path: "/history-once", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "none" },
      },
      parameters: {},
      fields: [],
    });

    const result = await controller.wait(owner, started.runId);
    const repeated = await controller.wait(owner, started.runId);

    expect(result.failureKind).toBeUndefined();
    expect(result.warnings).toEqual([]);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toBe(result);
    expect(repeated).toBe(result);
    expect(result).not.toHaveProperty("historyId");
    expect(await controller.wait(owner, started.runId, true)).toMatchObject({runId:started.runId, historyId});
  });

  it("keeps the completed network result when private history writing fails", async () => {
    const { session, locator } = await setup();
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async (_scope, snapshot) => ({
        run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
        refs: [],
        markers: [],
      }),
    };
    const controller = createDebugController(session, () => createDefaultRegistry(), credentials, {
      append: async () => { throw new Error("synthetic private path detail"); },
    });
    const owner = {};
    serverHits = 0;
    const started = controller.start(owner, {
      mode: "request",
      locator,
      request: {
        protocol: "http", method: "GET", baseUrl, path: "/history-write-warning", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "none" },
      },
      parameters: {},
      fields: [],
    });

    const result = await controller.wait(owner, started.runId);

    expect(serverHits).toBe(1);
    expect(result.failureKind).toBeUndefined();
    expect(result.run).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(result.warnings).toContain("调试结果已完成，但本机历史写入或清理未完整成功。");
    expect(JSON.stringify(result)).not.toContain("synthetic private path detail");
  });

  it("rejects a request with an unfilled consumed field before runId or async preparation", async () => {
    const { session, locator } = await setup();
    const sessionState = () => JSON.stringify({ root: session.root, workspace: session.workspace, readOnly: session.readOnly, revision: session.revision });
    const before = sessionState();
    const diskBefore = workspaceBytes(session.root!);
    let preparationCalls = 0;
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async (_scope, snapshot) => {
        preparationCalls += 1;
        return {
          run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
          refs: [],
          markers: [],
        };
      },
    };
    const controller = createDebugController(session, () => createDefaultRegistry(), credentials);
    const owner = {};
    serverHits = 0;
    let caught: unknown;
    let started: ReturnType<typeof controller.start> | undefined;
    try {
      started = controller.start(owner, {
        mode: "request",
        locator,
        request: {
          protocol: "http",
          method: "GET",
          baseUrl,
          path: "/needs-input-must-not-send",
          pathParams: [], query: [], headers: [], cookies: [],
          auth: { kind: "none" }, body: { kind: "none" },
        },
        parameters: {},
        fields: [{ path: "request.body.content", status: "redacted", needsInput: true }],
      });
    } catch (error) {
      caught = error;
    }
    if (started) {
      controller.cancel(owner, started.runId);
      await controller.wait(owner, started.runId);
    }

    expect(caught).toBeInstanceOf(TypeError);
    expect(started).toBeUndefined();
    expect(preparationCalls).toBe(0);
    expect(serverHits).toBe(0);
    expect(sessionState()).toBe(before);
    expect(workspaceBytes(session.root!)).toBe(diskBefore);
  });

  it.each([
    { error: new Error("synthetic credential setup failure"), reason: "[REDACTED]" },
    { error: Object.assign(new Error("synthetic credential setup failure"), { code: "CREDENTIAL_MISSING" }), reason: "[REDACTED]" },
    { error: new CredentialError("CREDENTIAL_MISSING", "synthetic-ref-id"), reason: "credential-unavailable" },
    { error: new CredentialError("CREDENTIAL_UNAVAILABLE", "synthetic-ref-id"), reason: "credential-unavailable" },
  ])("returns a safe terminal result when credential preparation fails after start ($reason)", async ({error, reason}) => {
    const { session, locator } = await setup();
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async () => { throw error; },
    };
    const controller = createDebugController(session, () => createDefaultRegistry(), credentials);
    const owner = {};
    const started = controller.start(owner, {
      mode: "request", locator,
      request: {
        protocol: "http", method: "POST", baseUrl, path: "/must-not-send", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "text", content: "synthetic-unprepared-secret" },
      },
      parameters: {}, fields: [],
    });

    let result: Awaited<ReturnType<typeof controller.wait>> | undefined;
    try {
      result = await controller.wait(owner, started.runId);
    } catch {
      // The assertion below distinguishes a rejected completion from the required terminal result.
    }

    expect(result?.failureKind).toBe("config");
    expect(result).toBeDefined();
    expect(result?.error).toBe(reason);
    expect(result?.exchanges).toHaveLength(0);
    expect(result?.outcomes).toHaveLength(0);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-unprepared-secret|synthetic-ref-id|synthetic credential setup failure/);
    if (result) expect(await controller.wait(owner, started.runId)).toBe(result);
  });

  it("returns runId synchronously and cancel before credential preparation settles makes no request", async () => {
    const { session, locator } = await setup();
    const sessionState = () => JSON.stringify({ root: session.root, workspace: session.workspace, readOnly: session.readOnly, revision: session.revision });
    const before = sessionState();
    const diskBefore = workspaceBytes(session.root!);
    let releasePreparation: (() => void) | undefined;
    let markPreparationStarted: () => void = () => {};
    const preparationStarted = new Promise<void>((resolve) => { markPreparationStarted = resolve; });
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async (_scope, snapshot) => {
        markPreparationStarted();
        return new Promise<PreparedDesktopExecutionRun>((resolve) => {
          releasePreparation = () => resolve({
            run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
            refs: [],
            markers: [],
          });
        });
      },
    };
    const controller = createDebugController(session, () => createDefaultRegistry(), credentials);
    const owner = {};
    const otherOwner = {};
    serverHits = 0;
    const started = controller.start(owner, {
      mode: "request",
      locator,
      request: {
        protocol: "http",
        method: "GET",
        baseUrl,
        path: "/cancel-before-network",
        pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "text", content: "synthetic-before-prep-secret" },
      },
      parameters: {},
      fields: [],
    });

    expect(started.runId).toBeTruthy();
    await preparationStarted;
    expect(controller.cancel(otherOwner, started.runId)).toEqual({ status: "no-active" });
    expect(controller.cancel(owner, started.runId)).toEqual({ status: "cancelled" });
    if (!releasePreparation) throw new Error("credential preparation was not entered");
    const result = await controller.wait(owner, started.runId);
    releasePreparation();

    expect(serverHits).toBe(0);
    expect(result.failureKind).toBe("aborted");
    expect(JSON.stringify(result).includes("synthetic-before-prep-secret")).toBe(false);
    expect(result.replay.available).toBe(false);
    expect(result.replay.fields).toContainEqual({ path: "request", status: "redacted", needsInput: true });
    expect(sessionState()).toBe(before);
    expect(workspaceBytes(session.root!)).toBe(diskBefore);
    expect(await controller.wait(owner, started.runId)).toBe(result);
  });

  it("uses prepared credential markers when cancellation wins during registry loading", async () => {
    const { session, locator } = await setup();
    const marker = "synthetic-cancel-marker";
    let markRegistryLoadStarted: () => void = () => {};
    const registryLoadStarted = new Promise<void>((resolve) => { markRegistryLoadStarted = resolve; });
    const credentials: DebugCredentialHost = {
      prepareRunForRequests: async (_scope, snapshot) => ({
        run: { snapshot, credentialBindings: { resolve: () => { throw new Error("No credentials are used by this test."); }, versions: {} } },
        refs: [],
        markers: [marker],
      }),
    };
    const controller = createDebugController(session, () => {
      markRegistryLoadStarted();
      return new Promise<ReturnType<typeof createDefaultRegistry>>(() => {});
    }, credentials);
    const owner = {};
    serverHits = 0;
    const started = controller.start(owner, {
      mode: "request",
      locator,
      request: {
        protocol: "http", method: "POST", baseUrl, path: "/cancel-during-registry", pathParams: [], query: [], headers: [], cookies: [],
        auth: { kind: "none" }, body: { kind: "text", content: marker },
      },
      parameters: {},
      fields: [],
    });

    await registryLoadStarted;
    expect(controller.cancel(owner, started.runId)).toEqual({ status: "cancelled" });
    const result = await controller.wait(owner, started.runId);

    expect(serverHits).toBe(0);
    expect(result.failureKind).toBe("aborted");
    expect(JSON.stringify(result).includes(marker)).toBe(false);
    expect(result.replay.available).toBe(false);
    expect(result.replay.fields).toContainEqual({ path: "request.body.content", status: "redacted", needsInput: true });
    expect(await controller.wait(owner, started.runId)).toBe(result);
  });
});
