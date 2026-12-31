import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { ApiccApi } from "../../src/shared/types.js";
import type { ApiTestCase } from "@apitern/core";
import { IpcChannel, IpcEvent } from "../../src/shared/channels.js";
import { askRendererDirty } from "../../src/main/quitGuard.js";
import { parseIpcArgs } from "../../src/shared/ipc-contract.js";
import { createStressPreloadApi } from "../../src/preload/stressBridge.js";
import { stressV2Report } from '../helpers/stressV2.js';
import { toTreeNode } from "../../src/main/tree.js";
import { IDS, makeApi, makeWorkspace, projectOne, uuid } from "./helpers/contract-assets.js";

const electron = vi.hoisted(() => ({
  invoke: vi.fn(async () => undefined as unknown),
  on: vi.fn(),
  removeListener: vi.fn(),
  send: vi.fn(),
  expose: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcRenderer: { invoke: electron.invoke, on: electron.on, send: electron.send, removeListener: electron.removeListener },
  contextBridge: { exposeInMainWorld: electron.expose },
}));

describe("typed preload contract", () => {
  // First assertion is a wiring RED until the public subscription exists; later guards must be rerun after wiring.
  it('T11 delivers typed AI progress, rejects malformed/extra payloads and detaches the exact listener', async () => {
    const api = await exposedApi() as ApiccApi & { onAiProgress?: (listener: (progress: unknown) => void) => () => void };
    const received: unknown[] = [];
    const unsubscribe = api.onAiProgress?.(progress => received.push(progress));
    const listener = electron.on.mock.calls.find(call => call[0] === 'ai:progress')?.[1] as ((_event: unknown, value: unknown) => void) | undefined;
    const progress = { operationId: '00000000-0000-4000-8000-000000000011', phase: 'request', attempt: 1 };
    listener?.({ sender: 'must-not-leak' }, progress);
    expect(received).toEqual([progress]);
    for (const invalid of [{ ...progress, secret: 'must-not-pass' }, { ...progress, operationId: '../bad' },
      { ...progress, phase: 'fake-50-percent' }, { ...progress, attempt: -1 }, { ...progress, receivedBytes: -1 },
      { ...progress, attempt: 1.5 }, { ...progress, receivedBytes: Infinity }, null]) {
      listener?.({}, invalid);
      expect(received).toEqual([progress]);
    }
    unsubscribe?.();
    expect(electron.removeListener.mock.calls).toEqual([['ai:progress', listener]]);
  });
  it('validates scoped stress history inputs and outputs across the preload boundary', async () => {
    const scope = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
    const report = stressV2Report();
    const row = { kind: 'stress', file: 'saved.json', projectId: report.projectId, startedAt: new Date(report.startedAt).toISOString(), totalRequests: 1, ok: 1, failed: 0, rps: null };
    const calls: unknown[] = [];
    const api = createStressPreloadApi({ invoke: async (channel, ...args) => { calls.push([channel, ...args]); return channel === IpcChannel.StressRunsList ? [row] : { kind: 'stress', report }; } });
    expect(await api.stressRunsList(scope)).toEqual([row]); expect(await api.stressRunsGet(scope, 'saved.json')).toEqual({ kind: 'stress', report });
    expect(calls).toEqual([[IpcChannel.StressRunsList, scope], [IpcChannel.StressRunsGet, scope, 'saved.json']]);
    await expect(api.stressRunsGet(scope, '../saved.json')).rejects.toThrow();
    const invalid = createStressPreloadApi({ invoke: async () => ({ kind: 'stress', report, unexpected: true }) });
    await expect(invalid.stressRunsGet(scope, 'saved.json')).rejects.toThrow();
    await expect(invalid.stressRunsList(scope)).rejects.toThrow();
  });
  it("rejects malformed saved-plan output at the stress preload boundary", async () => {
    const api = createStressPreloadApi({ invoke: async () => ({ id: "bad", name: "bad" }) });
    await expect(api.stressPlansGet({ workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, uuid(999))).rejects.toThrow();
  });
  beforeEach(() => {
    electron.invoke.mockReset();
    electron.invoke.mockResolvedValue(undefined);
    electron.on.mockReset();
    electron.removeListener.mockReset();
    electron.send.mockReset();
    electron.expose.mockReset();
  });

  async function exposedApi() {
    vi.resetModules();
    await import("../../src/preload/preload.js");
    const exposed = electron.expose.mock.calls.at(-1);
    expect(exposed?.[0]).toBe("apicc");
    return exposed?.[1] as ApiccApi;
  }

  it("passes the full owner through workspace activation, tree lookup and logout, rejecting secret connection output", async () => {
    const api=await exposedApi();
    const owner={baseUrl:"https://one.test",userId:"1"};
    await api.onlineWorkspaceActivate("2",owner);
    await api.onlineTreeView("2",true,owner);
    await api.onlineLogout(owner);
    expect(electron.invoke.mock.calls).toEqual([
      ["online:workspace:activate",{workspaceId:"2",...owner}],
      [IpcChannel.OnlineTreeView,{workspaceId:"2",fresh:true,...owner}],
      ["online:logout",owner],
    ]);
    electron.invoke.mockResolvedValue({secureStorage:true,hasSession:true,token:"not-for-the-renderer"});
    await expect(api.onlineConnection({action:"status",baseUrl:owner.baseUrl})).rejects.toThrow();
  });

  it('validates collaboration input before invoking and keeps the opaque candidate boundary', async () => {
    const api = await exposedApi(), context = { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
    electron.invoke.mockResolvedValue({ stage: 'idle' });
    expect(await api.onlineCollaboration({ operation: 'activate', context })).toEqual({ stage: 'idle' });
    expect(electron.invoke).toHaveBeenLastCalledWith('online:collaboration', { operation: 'activate', context }); const count = electron.invoke.mock.calls.length;
    await expect(api.onlineCollaboration({ operation: 'activate', context, path: 'C:\\private' } as any)).rejects.toThrow(); expect(electron.invoke.mock.calls).toHaveLength(count);
  });
  it.each([{ stage: 'idle', key: 'secret' }, { stage: 'grant', grant: { id: '42', publicationId: '41', version: 1, purpose: 'view', audience: 'external', responsibleId: '7', responsibilityEpoch: 2, generation: 1, expiresAt: 2000000000000, downloadAllowed: false, revision: 1, state: 'active', operationIntent: 'intent', publicId: 'a'.repeat(22), publicUrl: 'https://public.test/s/' + 'a'.repeat(22), key: 'secret' }, keyAvailable: true }, { stage: 'pending' }])('refuses nonfinite collaboration output %j after a valid idle response', async invalid => {
    const api = await exposedApi(), input = { operation: 'activate' as const, context: { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } } };
    electron.invoke.mockResolvedValueOnce({ stage: 'idle' }); expect(await api.onlineCollaboration(input)).toEqual({ stage: 'idle' });
    electron.invoke.mockResolvedValueOnce(invalid); await expect(api.onlineCollaboration(input)).rejects.toThrow();
  });

  it("forwards all nine AI methods to exact channels without inventing a renderer owner, host or signal", async () => {
    const api = await exposedApi();
    const methods = [["aiSettingsRead", "ai:settings-read"], ["aiSettingsWrite", "ai:settings-write"], ["aiCatalogImport", "ai:catalog-import"], ["aiCatalogReload", "ai:catalog-reload"], ["aiConnectionTest", "ai:connection-test"], ["aiDiscover", "ai:discover"], ["aiPrepareAssistance", "ai:prepare-assistance"], ["aiStart", "ai:start"], ["aiCancel", "ai:cancel"]] as const;
    for (const [method, channel] of methods) {
      const value = { sentinel: method }, response = { fixture: method }; electron.invoke.mockResolvedValueOnce(response);
      const noArgs = method === "aiSettingsRead" || method === "aiCatalogReload";
      expect(await (api[method] as (...args: unknown[]) => Promise<unknown>)(...(noArgs ? [] : [value]))).toBe(response);
      expect(electron.invoke).toHaveBeenLastCalledWith(channel, ...(noArgs ? [] : [value]));
    }
  });

  it("passes full locators and complete result payloads through unchanged", async () => {
    const api = await exposedApi();
    const locator = {
      workspaceId: "00000000-0000-4000-8000-000000000001",
      groupId: "00000000-0000-4000-8000-000000000002",
      projectId: "00000000-0000-4000-8000-000000000004",
      collectionId: "00000000-0000-4000-8000-000000000006",
      folderIds: [],
      apiId: "00000000-0000-4000-8000-000000000008",
    };
    const result = { locator, api: { contract: { id: locator.apiId } }, envs: [] };
    electron.invoke.mockResolvedValueOnce(result);

    await expect(api.apiGet(locator as never)).resolves.toBe(result);
    expect(electron.invoke).toHaveBeenCalledWith("api:get", locator);
  });

  it("preserves the full workspace-open and local tree result DTOs", async () => {
    const api = await exposedApi();
    const workspace = makeWorkspace();
    const tree = toTreeNode(workspace);
    const openResult = { workspace, tree, problems: [], root: "C:/fixture", readOnly: false, revision: "revision-1", disposition: "reused" as const };
    electron.invoke.mockResolvedValueOnce(openResult);

    await expect(api.wsOpen("C:/fixture")).resolves.toBe(openResult);
    expect(electron.invoke).toHaveBeenLastCalledWith(IpcChannel.WsOpen, "C:/fixture");

    const project = { workspaceId: workspace.id, groupId: workspace.groups[0]!.id, projectId: workspace.groups[0]!.projects[0]!.id };
    electron.invoke.mockResolvedValueOnce(openResult);
    await expect(api.wsOpen("C:/fixture-alias", project)).resolves.toBe(openResult);
    expect(electron.invoke).toHaveBeenLastCalledWith(IpcChannel.WsOpen, "C:/fixture-alias", project);
    electron.invoke.mockResolvedValueOnce("C:/fixture");
    await expect(api.wsResolveRoot("C:/fixture-alias")).resolves.toBe("C:/fixture");
    expect(electron.invoke).toHaveBeenLastCalledWith(IpcChannel.WsResolveRoot, "C:/fixture-alias");

    electron.invoke.mockResolvedValueOnce(tree);
    await expect(api.treeGet()).resolves.toBe(tree);
    expect(electron.invoke).toHaveBeenLastCalledWith(IpcChannel.TreeGet);

    electron.invoke.mockResolvedValueOnce(openResult);
    await expect(api.wsCreate("C:/new", "new workspace")).resolves.toBe(openResult);
    expect(electron.invoke).toHaveBeenLastCalledWith(IpcChannel.WsCreate, "C:/new", "new workspace");
  });

  it("keeps the container save result shape and full node locator on their IPC channels", async () => {
    const api = await exposedApi();
    const locator = {
      workspaceId: "00000000-0000-4000-8000-000000000001",
      groupId: "00000000-0000-4000-8000-000000000002",
      projectId: "00000000-0000-4000-8000-000000000004",
    };
    const node = { kind: "project" as const, locator };
    const saveResult = { kind: "collection", locator: { ...locator, collectionId: "00000000-0000-4000-8000-000000000006" }, operations: { preOperations: [], postOperations: [], variables: {} } };
    electron.invoke.mockResolvedValueOnce(saveResult);

    await expect(api.containerSave({ kind: "collection", locator: saveResult.locator, operations: saveResult.operations })).resolves.toBe(saveResult);
    expect(electron.invoke).toHaveBeenCalledWith("container:save", { kind: "collection", locator: saveResult.locator, operations: saveResult.operations });

    await api.nodeRename(node, "renamed");
    expect(electron.invoke).toHaveBeenLastCalledWith("node:rename", node, "renamed");
  });

  it("maps every changed public method to its exact invoke channel and full payload tuple", async () => {
    const api = await exposedApi();
    const workspaceLocator = { workspaceId: IDS.workspace };
    const groupLocator = { ...workspaceLocator, groupId: IDS.groupOne };
    const projectLocator = { ...groupLocator, projectId: IDS.projectOne };
    const collectionLocator = { ...projectLocator, collectionId: IDS.collectionOne };
    const folderLocator = { ...collectionLocator, folderIds: [IDS.folderOne] };
    const apiLocator = { ...collectionLocator, folderIds: [], apiId: IDS.sharedApi };
    const environmentLocator = { ...projectLocator, environmentId: IDS.environment };
    const modelLocator = { ...projectLocator, modelId: IDS.model };
    const componentLocator = { ...projectLocator, componentKind: "parameter" as const, componentId: IDS.parameter };
    const workflowLocator = { ...projectLocator, workflowId: IDS.workflow };
    const workspace = makeWorkspace();
    const project = projectOne(workspace);
    const asset = makeApi(IDS.sharedApi, "preload API");
    const testCase: ApiTestCase = asset.cases[0]!;
    const workflow = project.workflows[0]!;
    const policy = { trustedOrigins: ["https://api.example.test"], deniedOrigins: [], maxConcurrency: 2 };
    const globals = { variables: { token: "secret-ref" }, query: [], headers: [], cookies: [], body: [] };
    const operations = { preOperations: [], postOperations: [] };
    const collectionOperations = { ...operations, variables: { token: "saved" } };
    const modelInput = { name: "new model", description: "", schema: { kind: "scalar" as const, type: "string" as const } };
    const componentInput = {
      kind: "parameter" as const,
      name: "new parameter",
      description: "",
      definition: { location: "header" as const, name: "x-token", schema: { kind: "scalar" as const, type: "string" as const }, required: false, description: "" },
    };
    const importApply = { planToken: "00000000-0000-4000-8000-000000000031", allowLossy: false };
    const importPlan = { previewToken: "00000000-0000-4000-8000-000000000032", mode: "project" as const, target: groupLocator, name: "imported" };
    const importUndo = { undoToken: "00000000-0000-4000-8000-000000000033" };
    const boundary = { kind: "update-contract-boundaries" as const, ids: ["a".repeat(64)] };
    const save = (preview: unknown) => parseIpcArgs(IpcChannel.ApiSave, [apiLocator, asset, "source-revision", preview]);
    expect(save(boundary)[3]).toEqual(boundary);
    for (const preview of [{ ...boundary, ids: [] }, { ...boundary, ids: ["z".repeat(64)] },
      { ...boundary, ids: ["a".repeat(63)] }, { ...boundary, models: [] }]) {
      expect(() => save(preview)).toThrow();
    }
    const cases: Array<{ invoke: () => Promise<unknown>; channel: string; payload: unknown[] }> = [
      { invoke: () => api.apiSave(apiLocator, asset, "source-revision", boundary), channel: IpcChannel.ApiSave, payload: [apiLocator, asset, "source-revision", boundary] },
      { invoke: () => api.wsOpen("C:/fixture"), channel: IpcChannel.WsOpen, payload: ["C:/fixture"] },
      { invoke: () => api.wsCreate("C:/new", "new workspace"), channel: IpcChannel.WsCreate, payload: ["C:/new", "new workspace"] },
      { invoke: () => api.treeGet(), channel: IpcChannel.TreeGet, payload: [] },
      { invoke: () => api.nodeCreate({ kind: "group", parent: workspaceLocator, name: "new group" }), channel: IpcChannel.NodeCreate, payload: [{ kind: "group", parent: workspaceLocator, name: "new group" }] },
      { invoke: () => api.nodeCreate({ kind: "project", parent: groupLocator, name: "new project" }), channel: IpcChannel.NodeCreate, payload: [{ kind: "project", parent: groupLocator, name: "new project" }] },
      { invoke: () => api.nodeCreate({ kind: "collection", parent: projectLocator, name: "new collection" }), channel: IpcChannel.NodeCreate, payload: [{ kind: "collection", parent: projectLocator, name: "new collection" }] },
      { invoke: () => api.nodeCreate({ kind: "folder", parent: folderLocator, name: "new folder" }), channel: IpcChannel.NodeCreate, payload: [{ kind: "folder", parent: folderLocator, name: "new folder" }] },
      { invoke: () => api.nodeCreate({ kind: "api", parent: folderLocator, api: { name: "new API", protocol: "http" } }), channel: IpcChannel.NodeCreate, payload: [{ kind: "api", parent: folderLocator, api: { name: "new API", protocol: "http" } }] },
      { invoke: () => api.nodeRename({ kind: "api", locator: apiLocator }, "renamed"), channel: IpcChannel.NodeRename, payload: [{ kind: "api", locator: apiLocator }, "renamed"] },
      { invoke: () => api.nodeDelete({ kind: "workflow", locator: workflowLocator }), channel: IpcChannel.NodeDelete, payload: [{ kind: "workflow", locator: workflowLocator }] },
      { invoke: () => api.envCreate({ locator: projectLocator, name: "qa", extends: null, variables: { token: "qa" }, baseUrls: { [IDS.collectionOne]: "https://qa.example.test" } }), channel: IpcChannel.EnvCreate, payload: [{ locator: projectLocator, name: "qa", extends: null, variables: { token: "qa" }, baseUrls: { [IDS.collectionOne]: "https://qa.example.test" } }] },
      { invoke: () => api.envVarsSave(environmentLocator, { token: "next" }), channel: IpcChannel.EnvVarsSave, payload: [environmentLocator, { token: "next" }] },
      { invoke: () => api.envBaseUrlsSave(environmentLocator, { [IDS.collectionOne]: "https://next.example.test" }), channel: IpcChannel.EnvBaseUrlsSave, payload: [environmentLocator, { [IDS.collectionOne]: "https://next.example.test" }] },
      { invoke: () => api.globalsSave(projectLocator, globals), channel: IpcChannel.GlobalsSave, payload: [projectLocator, globals] },
      { invoke: () => api.globalsGet(projectLocator), channel: IpcChannel.GlobalsGet, payload: [projectLocator] },
      { invoke: () => api.stressPolicySave(projectLocator, policy), channel: IpcChannel.StressPolicySave, payload: [projectLocator, policy] },
      { invoke: () => api.containerGet({ kind: "collection", locator: collectionLocator }), channel: IpcChannel.ContainerGet, payload: [{ kind: "collection", locator: collectionLocator }] },
      { invoke: () => api.containerGet({ kind: "folder", locator: folderLocator }), channel: IpcChannel.ContainerGet, payload: [{ kind: "folder", locator: folderLocator }] },
      { invoke: () => api.containerSave({ kind: "folder", locator: folderLocator, operations }), channel: IpcChannel.ContainerSave, payload: [{ kind: "folder", locator: folderLocator, operations }] },
      { invoke: () => api.apiGet(apiLocator), channel: IpcChannel.ApiGet, payload: [apiLocator] },
      { invoke: () => api.debugProjectContext(projectLocator), channel: IpcChannel.DebugProjectContext, payload: [projectLocator] },
      { invoke: () => api.apiSave(apiLocator, asset, "source-revision"), channel: IpcChannel.ApiSave, payload: [apiLocator, asset, "source-revision"] },
      { invoke: () => api.apiSave(apiLocator, asset, "source-revision", { kind: "append-contract-cases", models: [project.models[0]!], components: [] }), channel: IpcChannel.ApiSave, payload: [apiLocator, asset, "source-revision", { kind: "append-contract-cases", models: [project.models[0]!], components: [] }] },
      { invoke: () => api.apiRequestDraftSave(apiLocator, asset.contract.request, "source-revision", []), channel: IpcChannel.ApiRequestDraftSave, payload: [apiLocator, asset.contract.request, "source-revision", []] },
      { invoke: () => api.caseSave({ ...apiLocator, caseId: testCase.id, scope: testCase.scope }, testCase, "source-revision", []), channel: IpcChannel.CaseSave, payload: [{ ...apiLocator, caseId: testCase.id, scope: testCase.scope }, testCase, "source-revision", []] },
      { invoke: () => api.caseDraftSave({ ...apiLocator, caseId: testCase.id, scope: testCase.scope }, testCase, "source-revision", [{ caseId: "old-case-id", scope: "old-scope" }], [{ path: "request.path", status: "redacted", needsInput: true }]), channel: IpcChannel.CaseDraftSave, payload: [{ ...apiLocator, caseId: testCase.id, scope: testCase.scope }, testCase, "source-revision", [{ caseId: "old-case-id", scope: "old-scope" }], [{ path: "request.path", status: "redacted", needsInput: true }]] },
      { invoke: () => api.caseDelete({ ...apiLocator, caseId: testCase.id, scope: testCase.scope }), channel: IpcChannel.CaseDelete, payload: [{ ...apiLocator, caseId: testCase.id, scope: testCase.scope }] },
      { invoke: () => api.modelList(projectLocator), channel: IpcChannel.ModelList, payload: [projectLocator] },
      { invoke: () => api.modelGet(modelLocator), channel: IpcChannel.ModelGet, payload: [modelLocator] },
      { invoke: () => api.modelCreate(projectLocator, modelInput), channel: IpcChannel.ModelCreate, payload: [projectLocator, modelInput] },
      { invoke: () => api.modelSave(modelLocator, project.models[0]!), channel: IpcChannel.ModelSave, payload: [modelLocator, project.models[0]!] },
      { invoke: () => api.componentList(projectLocator), channel: IpcChannel.ComponentList, payload: [projectLocator] },
      { invoke: () => api.componentGet(componentLocator), channel: IpcChannel.ComponentGet, payload: [componentLocator] },
      { invoke: () => api.componentCreate(projectLocator, componentInput), channel: IpcChannel.ComponentCreate, payload: [projectLocator, componentInput] },
      { invoke: () => api.componentSave(componentLocator, project.components.find((item) => item.id === IDS.parameter)!), channel: IpcChannel.ComponentSave, payload: [componentLocator, project.components.find((item) => item.id === IDS.parameter)!] },
      { invoke: () => api.mockGet(projectLocator), channel: IpcChannel.MockGet, payload: [projectLocator] },
      { invoke: () => api.mockConfigSave({ locator: projectLocator, sourceProjectRevision: "source-revision", config: { formatVersion: 1, seed: "saved", enabledContractIds: [], rules: [] } }), channel: IpcChannel.MockConfigSave, payload: [{ locator: projectLocator, sourceProjectRevision: "source-revision", config: { formatVersion: 1, seed: "saved", enabledContractIds: [], rules: [] } }] },
      { invoke: () => api.mockStart({ locator: projectLocator, sourceProjectRevision: "source-revision", port: 0 }), channel: IpcChannel.MockStart, payload: [{ locator: projectLocator, sourceProjectRevision: "source-revision", port: 0 }] },
      { invoke: () => api.mockStop({ locator: projectLocator, sourceProjectRevision: "source-revision" }), channel: IpcChannel.MockStop, payload: [{ locator: projectLocator, sourceProjectRevision: "source-revision" }] },
      { invoke: () => api.mockReload({ locator: projectLocator, sourceProjectRevision: "source-revision" }), channel: IpcChannel.MockReload, payload: [{ locator: projectLocator, sourceProjectRevision: "source-revision" }] },
      { invoke: () => api.mockProjectClose({ root: "C:/fixture", locator: projectLocator }), channel: IpcChannel.MockProjectClose, payload: [{ root: "C:/fixture", locator: projectLocator }] },
      { invoke: () => api.assetReferences(projectLocator, IDS.model), channel: IpcChannel.AssetReferences, payload: [projectLocator, IDS.model] },
      { invoke: () => api.debugSend({ locator: apiLocator, caseId: testCase.id, envName: null }), channel: IpcChannel.DebugSend, payload: [{ locator: apiLocator, caseId: testCase.id, envName: null }] },
      { invoke: () => api.previewCollection({root:"C:/fixture",locator:collectionLocator}), channel: IpcChannel.PreviewCollection, payload:[{root:"C:/fixture",locator:collectionLocator}] },
      { invoke: () => api.caseRunsList({root:"C:/fixture",project:projectLocator}), channel:IpcChannel.CaseRunsList, payload:[{root:"C:/fixture",project:projectLocator}] },
      { invoke: () => api.cancelCollection({locator:collectionLocator, invocationId:"d8c90c8f-e006-4bc5-992f-35987a825047"}), channel:IpcChannel.CancelCollection, payload:[{locator:collectionLocator, invocationId:"d8c90c8f-e006-4bc5-992f-35987a825047"}] },
      { invoke: () => api.runCollection({ locator: collectionLocator, envName: null }), channel: IpcChannel.RunCollection, payload: [{ locator: collectionLocator, envName: null }] },
      { invoke: () => api.importPlan(importPlan), channel: IpcChannel.ImportPlan, payload: [importPlan] },
      { invoke: () => api.importApply(importApply), channel: IpcChannel.ImportApply, payload: [importApply] },
      { invoke: () => api.importUndo(importUndo), channel: IpcChannel.ImportUndo, payload: [importUndo] },
      { invoke: () => api.importPreview({ fileName: "fixture.json", content: "{}" }), channel: IpcChannel.ImportPreview, payload: [{ fileName: "fixture.json", content: "{}" }] },
      { invoke: () => api.projectClone(projectLocator), channel: IpcChannel.ProjectClone, payload: [projectLocator] },
      { invoke: () => api.projectMove(projectLocator, groupLocator), channel: IpcChannel.ProjectMove, payload: [projectLocator, groupLocator] },
      { invoke: () => api.designExport({ sourceRoot: "C:/fixture", locator: apiLocator, format: "markdown", scope: { kind: "project" } }), channel: IpcChannel.DesignExport, payload: [{ sourceRoot: "C:/fixture", locator: apiLocator, format: "markdown", scope: { kind: "project" } }] },
      { invoke: () => api.wfList(projectLocator), channel: IpcChannel.WfList, payload: [projectLocator] },
      { invoke: () => api.wfGet(workflowLocator), channel: IpcChannel.WfGet, payload: [workflowLocator] },
      { invoke: () => api.wfCreate({ locator: projectLocator, name: "new workflow" }), channel: IpcChannel.WfCreate, payload: [{ locator: projectLocator, name: "new workflow" }] },
      { invoke: () => api.wfDelete(workflowLocator), channel: IpcChannel.WfDelete, payload: [workflowLocator] },
      { invoke: () => api.wfRename(workflowLocator, "renamed workflow"), channel: IpcChannel.WfRename, payload: [workflowLocator, "renamed workflow"] },
      { invoke: () => api.wfSave(workflowLocator, workflow), channel: IpcChannel.WfSave, payload: [workflowLocator, workflow] },
      { invoke: () => api.wfSetStatus(workflowLocator, "published"), channel: IpcChannel.WfSetStatus, payload: [workflowLocator, "published"] },
      { invoke: () => api.wfImpact({ ...apiLocator, caseId: testCase.id }), channel: IpcChannel.WfImpact, payload: [{ ...apiLocator, caseId: testCase.id }] },
      { invoke: () => api.wfRun({ locator: workflowLocator, envName: null }), channel: IpcChannel.WfRun, payload: [{ locator: workflowLocator, envName: null }] },
      { invoke: () => api.stressRun({ locator: apiLocator, caseId: testCase.id, concurrency: 1, maxIterations: 1 }), channel: IpcChannel.StressRun, payload: [{ locator: apiLocator, caseId: testCase.id, concurrency: 1, maxIterations: 1 }] },
      { invoke: () => api.authConfig("https://contracts.example.test"), channel: IpcChannel.OnlineAuthConfig, payload: ["https://contracts.example.test"] },
      { invoke: () => api.privateVariables({action:"list",locator:{workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:IDS.projectOne}}), channel:IpcChannel.PrivateVariables, payload:[{action:"list",locator:{workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:IDS.projectOne}}] },
      { invoke: () => api.credentialPut({ locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "new-ref", policy: "test-auto" }, value: "synthetic value" }), channel: IpcChannel.CredentialPut, payload: [{ locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "new-ref", policy: "test-auto" }, value: "synthetic value" }] },
      { invoke: () => api.credentialRemove({ locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "new-ref", policy: "test-auto" } }), channel: IpcChannel.CredentialRemove, payload: [{ locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "new-ref", policy: "test-auto" } }] },
      { invoke: () => api.credentialStatus({ locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "new-ref", policy: "test-auto" } }), channel: IpcChannel.CredentialStatus, payload: [{ locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "new-ref", policy: "test-auto" } }] },
    ];

    for (const test of cases) {
      if (test.channel === IpcChannel.StressRun) {
        electron.invoke.mockResolvedValueOnce({ ok: false, error: { code: "target_denied", message: "denied", targetOrigin: "https://api.example.test" } });
      }
      if(test.channel===IpcChannel.PrivateVariables)electron.invoke.mockResolvedValueOnce([]);
      if (test.channel === IpcChannel.CredentialPut || test.channel === IpcChannel.CredentialRemove) electron.invoke.mockResolvedValueOnce({ ok: true });
      if (test.channel === IpcChannel.CredentialStatus) electron.invoke.mockResolvedValueOnce({ ok: true, status: "missing" });
      await test.invoke();
      expect(electron.invoke).toHaveBeenLastCalledWith(test.channel, ...test.payload);
    }
    expect(cases).toHaveLength(70);
  });

  it("validates stress results at the actual preload boundary", async () => {
    const api = await exposedApi();
    const locator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne, collectionId: IDS.collectionOne, folderIds: [], apiId: IDS.sharedApi };
    const input = { locator, caseId: IDS.sharedCase, concurrency: 1, maxIterations: 1 };
    const result = { ok: false as const, error: { code: "target_denied" as const, message: "denied", targetOrigin: "https://api.example.test" } };
    electron.invoke.mockResolvedValueOnce(result);

    await expect(api.stressRun(input)).resolves.toEqual(result);
    expect(electron.invoke).toHaveBeenLastCalledWith(IpcChannel.StressRun, input);

    electron.invoke.mockResolvedValueOnce({ ...result, unexpected: true });
    await expect(api.stressRun(input)).rejects.toThrow(/unexpected|Unrecognized key/i);
  });

  it("parses credential results and rejects secret-bearing or malformed envelopes", async () => {
    const api = await exposedApi();
    const input = { locator: { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne }, ref: { id: "preload-ref", policy: "test-auto" } };
    electron.invoke.mockResolvedValueOnce({ ok: true });
    await expect(api.credentialPut({ ...input, value: "synthetic" })).resolves.toEqual({ ok: true });
    electron.invoke.mockResolvedValueOnce({ ok: true, status: "unavailable" });
    await expect(api.credentialStatus(input)).resolves.toEqual({ ok: true, status: "unavailable" });
    electron.invoke.mockResolvedValueOnce({ ok: false, error: { code: "CREDENTIAL_MISSING", refId: "preload-ref", message: "Credential is not available." } });
    await expect(api.credentialRemove(input)).resolves.toEqual({ ok: false, error: { code: "CREDENTIAL_MISSING", refId: "preload-ref", message: "Credential is not available." } });

    for (const malformed of [
      { ok: true, value: "plaintext-secret" },
      { ok: false, error: { code: "native_error", refId: "preload-ref", message: "secret-bearing" } },
      { ok: true, status: "missing", bindings: {} },
      { ok: true, status: "future-state" },
    ]) {
      electron.invoke.mockResolvedValueOnce(malformed);
      await expect(api.credentialStatus(input)).rejects.toThrow();
    }
  });

  it("pairs actual dirty checks with one current responder, without exposing event or request ID", async () => {
    const api = await exposedApi();
    const ipc = new EventEmitter();
    electron.send.mockImplementation((channel, ...args) => ipc.emit(channel, {}, ...args));
    const check = () => askRendererDirty({
      on() {}, destroy() {},
      webContents: {
        ipc,
        send(channel, ...args) {
          for (const [name, receive] of electron.on.mock.calls) {
            if (name === channel) receive({ sender: "private" }, ...args);
          }
        },
      },
    });
    const early = check();
    expect(electron.send).toHaveBeenCalledExactlyOnceWith(IpcEvent.AppDirtyCheckReply, expect.any(Number), "unknown");
    await expect(early).resolves.toBe("unknown");
    const handler = vi.fn(() => true);
    api.onDirtyCheck(handler);
    await expect(check()).resolves.toBe(true);
    expect(handler).toHaveBeenCalledExactlyOnceWith();
    api.onDirtyCheck(() => false);
    await expect(check()).resolves.toBe(false);
    expect(handler).toHaveBeenCalledOnce();
    for (const [dirty, action, expected] of [
      [true, true, "reviewing"], [true, "still-reviewing", "still-reviewing"],
      [true, "continue-review", "continue-review"], [false, "continue-review", "resolved-review"],
      [false, false, false], [true, false, true],
    ] as const) {
      const review = vi.fn(() => action);
      api.onDirtyCheck(() => dirty, review);
      await expect(check()).resolves.toBe(expected);
      expect(review).toHaveBeenCalledExactlyOnceWith(dirty);
    }
    const fail = () => { throw new Error("private error"); };
    for (const [read, review] of [
      [fail, undefined], [() => false, fail], [() => undefined as never, () => "continue-review" as const],
      [() => "resolved-review" as never, undefined], [() => false, () => null as never],
    ] as const) {
      api.onDirtyCheck(read, review);
      await expect(check()).resolves.toBe("unknown");
      expect(electron.send).toHaveBeenLastCalledWith(IpcEvent.AppDirtyCheckReply, expect.any(Number), "unknown");
    }
    expect(ipc.listenerCount(IpcEvent.AppDirtyCheckReply)).toBe(0);
  });
  it("validates stress progress and detaches its exact listener", () => {
    const listeners = new Map<string, (_event: unknown, value: import("../../src/shared/types.js").StressProgressDTO) => void>();
    const received: unknown[] = [];
    const bridge = createStressPreloadApi({ invoke: async () => undefined,
      on(channel, listener) { listeners.set(channel, listener); }, removeListener(channel, listener) { if (listeners.get(channel) === listener) listeners.delete(channel); } });
    const unsubscribe = bridge.onStressProgress((value) => received.push(value));
    const progress = { runId: "00000000-0000-4000-8000-000000000099", root: "C:/fixture", projectLocator: { workspaceId: "w", groupId: "g", projectId: "p" }, generation: 1,
      state: "running" as const, phase: "measurement" as const, stageId: null, atMs: 1, activeVus: 1, startedIterations: 1, completedIterations: 0, droppedIterations: 0,
      requests: { started: 2, completed: 1, eligibleCompleted: 1, failed: 1 }, completeness: { execution: { complete: false, reasons: ['cancelled' as const] }, metrics: { complete: false, reasons: ['snapshot-missing' as const] }, load: { complete: true, reasons: [] } } };
    listeners.get("stress:progress")!({}, progress);
    listeners.get("stress:progress")!({}, { ...progress, secret: "must-not-pass" } as typeof progress);
    expect(received).toEqual([progress]); unsubscribe(); expect(listeners.has("stress:progress")).toBe(false);
  });
});
