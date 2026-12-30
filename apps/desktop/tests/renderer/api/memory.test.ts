// memory 替身复用正式压力控制器；仅 transport 与 history 使用内存实现。
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CredentialError, fileStorage, StressReportSchema, WorkflowSchema, type CredentialScope, type ProtocolClient, type SecretRef, type SecretStore, type StorageAdapter } from "@apitern/core";
import { makeTempRoot } from "../../main/helpers/contract-assets.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { contractAssetFixture, duplicateContractProjectAcrossGroups } from "../helpers/contract-assets.js";

it("keeps the local tree revision consistent across create, write, open, and disk refresh", async () => {
  const temporary = await makeTempRoot("apicc-memory-tree-revision-");
  try {
    const api = createMemoryApi({ root: temporary.path });
    const created = await api.wsCreate(temporary.path, "initial");
    expect(created.tree.revision).toBe(created.revision);
    expect(await api.treeGet()).toEqual(created.tree);
    await api.nodeCreate({ kind: "project", parent: { workspaceId: created.workspace.id, groupId: created.workspace.groups[0]!.id }, name: "added" });
    const opened = await api.wsOpen(temporary.path);
    expect(opened.tree.revision).toBe(opened.revision);
    expect(opened.revision).not.toBe(created.revision);
    expect(await api.treeGet()).toEqual(opened.tree);
    const refreshed = await api.wsRefresh({ root: opened.root, workspaceId: opened.workspace.id });
    expect(refreshed.tree.revision).toBe(opened.revision);
    expect(await api.treeGet()).toEqual(refreshed.tree);
  } finally { await temporary.dispose(); }
});

type TestManagedClient = ProtocolClient & { close(): Promise<void> };

async function seededMemory(client?: TestManagedClient) {
  const api = createMemoryApi(client ? { stressClient: client } : undefined);
  const fixture = await contractAssetFixture(api);
  const detail = await api.apiGet(fixture.apiLocator);
  return { api, root: fixture.root, locator: fixture.apiLocator, caseId: detail.api.cases[0]!.id };
}

/** 挂起假 client：execute 进入即计数并停在 gate 上，制造活动运行窗口。 */
function hangingClient() {
  let entered = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const client: TestManagedClient = {
    name: "hanging",
    canHandle: () => true,
    execute: async () => {
      entered += 1;
      await gate;
      return { status: 200, headers: {}, bodyText: "", timeMs: 0 };
    },
    close: async () => {},
  };
  return {
    client,
    waitEntered: async () => { while (entered === 0) await new Promise((resolve) => setTimeout(resolve, 1)); },
    release: () => release(),
  };
}

function syntheticSecretStore() {
  const values = new Map<string, string>();
  let nextPutFailure = false;
  const key = (scope: CredentialScope, ref: SecretRef) => JSON.stringify([scope.workspaceId, scope.groupId, scope.projectId, ref.id, ref.policy]);
  const store: SecretStore = {
    async put(scope, ref, value) {
      if (nextPutFailure) {
        nextPutFailure = false;
        throw new CredentialError("CREDENTIAL_SAVE_FAILED", ref.id);
      }
      values.set(key(scope, ref), value);
    },
    async resolve(scope, ref) {
      const value = values.get(key(scope, ref));
      if (value === undefined) throw new CredentialError("CREDENTIAL_MISSING", ref.id);
      return value;
    },
    async version(scope, ref) { return values.has(key(scope, ref)) ? "1" : "0"; },
    async remove(scope, ref) { values.delete(key(scope, ref)); },
    async status(scope, ref) { return values.has(key(scope, ref)) ? "available" : "missing"; },
  };
  return { store, values, failNextPut: () => { nextPutFailure = true; } };
}

describe("memory 替身正式压力控制器入口", () => {
  it("accepts an exact stop from the initial preparing receipt before any request starts", async () => {
    let requests = 0;
    const { api, root, locator, caseId } = await seededMemory({ name: 'counted', canHandle: () => true, execute: async () => { requests++; return { status: 200, headers: {}, bodyText: '', timeMs: 0 }; }, close: async () => {} });
    const { StressPlanSchema } = await import('@apitern/core/schema');
    let stopping: Promise<unknown> | undefined;
    const dispose = api.onStressProgress(value => {
      if (value.state === 'preparing' && !stopping) stopping = api.stressStop({ runId: value.runId, root: value.root, projectLocator: value.projectLocator }).catch(error => error);
    });
    try {
      const out = await api.stressRun({ kind: 'plan', root, invocationId: crypto.randomUUID(), projectLocator: { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId }, plan: StressPlanSchema.parse({ formatVersion: 1, target: { kind: 'case', collectionId: locator.collectionId, apiId: locator.apiId, caseId }, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 1 } }), confirmedTargetOrigins: ['http://127.0.0.1'] });
      expect(await stopping).not.toBeInstanceOf(Error);
      expect(out).toMatchObject({ ok: true, kind: 'plan', report: { verdict: { status: 'aborted' }, requests: { started: 0 } } });
      expect(requests).toBe(0);
    } finally { dispose(); }
  });
  it("returns the plan branch through the same controller and publishes disposable safe progress", async () => {
    const { api, root, locator, caseId } = await seededMemory();
    const { StressPlanSchema } = await import("@apitern/core");
    const progress: import("../../../src/shared/types.js").StressProgressDTO[] = [];
    let completed!: () => void; const finished = new Promise<void>((resolve) => { completed = resolve; });
    const unsubscribe = api.onStressProgress((value) => { progress.push(value); if (value.state === "finished") completed(); });
    const result = await api.stressRun({ kind: "plan", root, invocationId: crypto.randomUUID(), projectLocator: { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId },
      plan: StressPlanSchema.parse({ formatVersion: 1, target: { kind: "case", collectionId: locator.collectionId, apiId: locator.apiId, caseId }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } }),
      confirmedTargetOrigins: ["http://127.0.0.1"] });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    await finished;
    expect(result.kind).toBe("plan"); expect(result.report.iterations.completed).toBe(1); expect(progress.at(-1)?.state).toBe("finished");
    const scope = { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
    const saved = await api.stressPlansSave(scope, { name: "memory plan", plan: result.report.plan });
    expect(await api.stressPlansGet(scope, saved.id)).toEqual(saved); expect(await api.stressPlansList(scope)).toEqual([saved]);
    expect(result.file).toBeTruthy();
    expect((await api.stressRunsList(scope)).map(row => row.file)).toEqual([result.file]);
    expect(await api.stressRunsGet(scope, result.file!)).toMatchObject({ kind: 'stress', report: { formatVersion: 2 } });
    expect(await api.runsGet(result.file!)).toMatchObject({ kind: "stress", report: { formatVersion: 2 } });
    expect((await api.runsList()).find((r) => r.file === result.file)).toMatchObject({ formatVersion: 2, projectId: scope.projectId });
    expect(await api.stressCompare(scope, { baseFile: result.file!, candidateFile: result.file! })).toMatchObject({ sameRun: true, directlyComparable: false, metrics: { rps: { absolute: null } } });
    await api.stressExport(scope, { file: result.file!, baselineFile: result.file!, format: "json" });
    expect(JSON.parse(api.designExportCalls.at(-1)!.content)).not.toHaveProperty("comparison");
    expect(await api.stressExport(scope, { file: result.file!, format: "html" })).toMatchObject({ saved: true });
    expect(api.designExportCalls.at(-1)?.content).toContain("Timeline");
    expect(await api.stressPlansRemove(scope, saved.id, { name: saved.name, plan: saved.plan })).toEqual(saved); expect(await api.stressPlansList(scope)).toEqual([]);
    unsubscribe();
  });
  it("Mock 仅仿真 UI 状态，不绑定 HTTP 地址或生成网络日志", async () => {
    const { api, locator: apiLocator } = await seededMemory();
    const locator = { workspaceId: apiLocator.workspaceId, groupId: apiLocator.groupId, projectId: apiLocator.projectId };
    const initial = await api.mockGet(locator);
    expect(initial).toMatchObject({ simulated: true, status: "stopped", address: null, logs: [] });
    const saved = await api.mockConfigSave({
      locator,
      sourceProjectRevision: initial.sourceProjectRevision,
      config: { formatVersion: 1, seed: "memory-seed", enabledContractIds: [], rules: [] },
    });
    const started = await api.mockStart({ locator, sourceProjectRevision: saved.sourceProjectRevision, port: 0 });
    expect(started).toMatchObject({ simulated: true, status: "running", address: null, logs: [] });
  });

  it("未确认目标通过结构化结果返回精确 origin，而不是抛出带自定义字段的 Error", async () => {
    const { api, locator, caseId } = await seededMemory();
    const out = await api.stressRun({ locator, caseId, concurrency: 1, maxIterations: 1 });
    expect(out).toEqual({ ok: false, error: { code: "target_confirmation_required", message: expect.any(String), targetOrigin: "http://127.0.0.1" } });
  });

  it("假 client 产出正式 schema 报告与内存历史 stress 行", async () => {
    let calls = 0;
    const client: TestManagedClient = {
      name: "fake",
      canHandle: () => true,
      execute: async () => {
        calls += 1;
        return { status: 200, headers: {}, bodyText: "", timeMs: 0 };
      },
      close: async () => {},
    };
    const { api, locator, caseId } = await seededMemory(client);
    const out = await api.stressRun({ locator, caseId, concurrency: 2, maxIterations: 4, confirmedTargetOrigins: ["http://127.0.0.1"] });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error(out.error.message);
    expect(calls).toBe(4);
    expect(() => StressReportSchema.parse(out.report)).not.toThrow();
    expect(out.report.totalRequests).toBe(4);
    expect(out.file).toMatch(/^stress-.+-\d+\.json$/);
    const list = await api.runsList();
    expect(list).toHaveLength(1);
    expect(list[0]!.kind).toBe("stress");
    expect(list[0]).toMatchObject({ totalRequests: 4, ok: 4, failed: 0 });
    const detail = await api.runsGet(out.file!);
    expect(detail).toEqual({ kind: "stress", report: out.report });
  });

  it("单活动拒绝与 stop：活动窗口内二次启动拒绝，stop 等待部分报告", async () => {
    const fake = hangingClient();
    const { api, locator, caseId } = await seededMemory(fake.client);
    await expect(api.stressStop()).rejects.toThrow(/没有进行中的压测/);
    const first = api.stressRun({ locator, caseId, concurrency: 1, maxIterations: 100, confirmedTargetOrigins: ["http://127.0.0.1"] });
    await fake.waitEntered();
    await expect(api.stressRun({ locator, caseId, concurrency: 1, maxIterations: 100 })).rejects.toThrow(/已有压测进行中/);
    const stopping = api.stressStop();
    fake.release();
    const stopped = await stopping;
    expect(stopped.report.totalRequests).toBeGreaterThanOrEqual(1);
    expect(stopped.report.totalRequests).toBeLessThanOrEqual(100);
    await first;
    await expect(api.stressStop()).rejects.toThrow(/没有进行中的压测/);
  });

  it("正式完整 locator 错误与用例/环境错误仍保留主进程文案", async () => {
    const { api, locator, caseId } = await seededMemory();
    await expect(api.stressRun({ locator: { ...locator, apiId: "00000000-0000-4000-8000-000000000001" }, caseId, concurrency: 1, maxIterations: 1 })).rejects.toThrow(/未找到接口:/);
    await expect(api.stressRun({ locator, caseId: "ghost", concurrency: 1, maxIterations: 1 })).rejects.toThrow(/用例不存在: ghost/);
    await expect(api.stressRun({ locator, caseId, envName: "ghost", concurrency: 1, maxIterations: 1 })).rejects.toThrow(/未找到环境: ghost/);
  });

  it("终止条件缺失沿用 core 文案", async () => {
    const { api, locator, caseId } = await seededMemory();
    await expect(api.stressRun({ locator, caseId, concurrency: 1 })).rejects.toThrow(/压测终止条件缺失/);
  });

  it("报告返回值与内存历史深拷贝隔离", async () => {
    const { api, locator, caseId } = await seededMemory();
    const out = await api.stressRun({ locator, caseId, concurrency: 1, maxIterations: 2, confirmedTargetOrigins: ["http://127.0.0.1"] });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error(out.error.message);
    out.report.totalRequests = 999;
    const detail = await api.runsGet(out.file!);
    expect(detail).toMatchObject({ kind: "stress", report: { totalRequests: 2 } });
  });
});

describe("memory 替身正式资产入口", () => {
  it("apiGet/apiSave 按完整 ApiLocator 使用唯一 ContractWorkspace ApiAsset 事实源", async () => {
    const fixture = await contractAssetFixture();
    const detail = await fixture.api.apiGet(fixture.apiLocator);
    expect(detail.locator).toEqual(fixture.apiLocator);
    expect(detail.api).toMatchObject({
      contract: { formatVersion: 1, id: fixture.apiNode.id, metadata: { name: "示例接口", version: "1.0.0" } },
      cases: [{ id: expect.any(String), scope: "base", preOperations: [], postOperations: [] }],
      documentation: "",
    });
    expect(detail.envs).toEqual([]);

    detail.api.documentation = "正式文档草稿";
    detail.api.cases[0]!.preOperations = [{ id: "before", type: "script", content: "pm.variables.set('before', 'yes')" }];
    detail.api.cases[0]!.postOperations = [{ id: "after", type: "script", content: "pm.variables.set('after', 'yes')" }];
    await fixture.api.apiSave(fixture.apiLocator, detail.api, detail.sourceApiRevision);
    const reopened = await fixture.api.apiGet(fixture.apiLocator);
    expect(reopened.api.documentation).toBe("正式文档草稿");
    expect(reopened.api.cases[0]!.preOperations).toEqual(detail.api.cases[0]!.preOperations);
    expect(reopened.api.cases[0]!.postOperations).toEqual(detail.api.cases[0]!.postOperations);
  });

  it("modelList 接受完整 ProjectLocator", async () => {
    const fixture = await contractAssetFixture();
    expect(await fixture.api.modelList(fixture.projectLocator)).toEqual([]);
  });
});

describe("memory 替身正式工作流入口", () => {
  it("runs v2 through the shared controller and labels its synthetic demonstration", async () => {
    const directory = mkdtempSync(join(tmpdir(), "apicc-memory-workflow-normalized-"));
    const normalizedClient = hangingClient();
    const normalizedApi = createMemoryApi({ root: directory, stressClient: normalizedClient.client });
    const created = await normalizedApi.wsCreate(`${directory}/.`, "normalized root");
    const project = await normalizedApi.nodeCreate({ kind: "project", parent: { workspaceId: created.workspace.id, groupId: created.workspace.groups[0]!.id }, name: "normalized project" });
    if (project.kind !== "project") throw new Error("Expected normalized project");
    const normalizedWorkflow = await normalizedApi.wfCreate({ locator: project.locator, name: "normalized workflow" });
    const normalizedLocator = { ...project.locator, workflowId: normalizedWorkflow.id };
    await normalizedApi.wfSave(normalizedLocator, WorkflowSchema.parse({ ...normalizedWorkflow, nodes: [{ id: "noop", kind: "noop" }] }));
    await normalizedApi.wfSetStatus(normalizedLocator, "published");
    expect(await normalizedApi.wfRun({ locator: normalizedLocator, root: created.root })).toMatchObject({ verdict: "passed" });
    expect(await normalizedApi.wsPickDirectory()).toBe(created.root);
    const opened = await normalizedApi.wsOpen(`${directory}/`);
    expect(await normalizedApi.wfRun({ locator: normalizedLocator, root: opened.root })).toMatchObject({ verdict: "passed" });
    expect(await normalizedApi.wsPickDirectory()).toBe(opened.root);
    const collection = await normalizedApi.nodeCreate({ kind: "collection", parent: project.locator, name: "normalized collection" });
    if (collection.kind !== "collection") throw new Error("Expected normalized collection");
    const api = await normalizedApi.nodeCreate({ kind: "api", parent: collection.locator, api: { name: "normalized request", method: "GET", baseUrl: "http://127.0.0.1", path: "/" } });
    if (api.kind !== "api") throw new Error("Expected normalized API");
    const normalizedDetail = await normalizedApi.apiGet(api.locator);
    await normalizedApi.wfSave(normalizedLocator, WorkflowSchema.parse({ ...normalizedWorkflow, nodes: [{ id: "request", kind: "request", apiId: api.id, caseId: normalizedDetail.api.cases[0]!.id }] }));
    const normalizedCapture = { locator: normalizedLocator, root: opened.root, invocationId: "10000000-0000-4000-8000-000000000003" };
    const normalizedRun = normalizedApi.wfRun(normalizedCapture);
    try {
      await normalizedClient.waitEntered();
      expect(await normalizedApi.wfCancel({ ...normalizedCapture, root: `${directory}/` })).toBe(false);
      expect(await normalizedApi.wfCancel(normalizedCapture)).toBe(true);
      normalizedClient.release();
      expect(await normalizedRun).toMatchObject({ verdict: "aborted" });
    } finally {
      normalizedClient.release();
      await normalizedRun.catch(() => undefined);
    }

    const fake = hangingClient();
    const fixture = await contractAssetFixture(createMemoryApi({ stressClient: fake.client }));
    const workflow = await fixture.api.wfCreate({ locator: fixture.projectLocator, name: "v2 演示" });
    const locator = { ...fixture.projectLocator, workflowId: workflow.id };
    await fixture.api.wfSave(locator, WorkflowSchema.parse({ ...workflow, executionVersion: 2, nodes: [{ id: "noop", kind: "noop" }], edges: [] }));
    await fixture.api.wfSetStatus(locator, "published");
    const result = await fixture.api.wfRun({ locator, invocationId: "10000000-0000-4000-8000-000000000001" });
    expect(result).toMatchObject({ verdict: "passed", reportingMode: "workflow-invocation-v2" });
    const archive = (await fixture.api.runsList()).find(row => row.file === result.archiveFile);
    expect(archive).toMatchObject({ archiveProject: fixture.projectLocator, archiveDigest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(await fixture.api.runsGet(result.archiveFile!, { scope: fixture.projectLocator, digest: archive!.archiveDigest })).toMatchObject({ workflowId: workflow.id });
    expect(result.warnings.join(" ")).toContain("内存演示");
    expect(await fixture.api.wfCancel({ locator, invocationId: result.invocationId!, root: "unused" })).toBe(false);
    await expect(fixture.api.wfRun({ locator, invocationId: result.invocationId, root: `${fixture.root}-wrong` })).rejects.toThrow(/workspace context changed/);
    expect(await fixture.api.wfRun({ locator, invocationId: result.invocationId, root: fixture.root })).toMatchObject({ verdict: "passed" });

    const detail = await fixture.api.apiGet(fixture.apiLocator);
    await fixture.api.wfSave(locator, WorkflowSchema.parse({ ...workflow, executionVersion: 2, nodes: [{ id: "request", kind: "request", apiId: fixture.apiLocator.apiId, caseId: detail.api.cases[0]!.id }], edges: [] }));
    const capture = { locator, root: fixture.root, invocationId: "10000000-0000-4000-8000-000000000002" };
    let settled = false;
    const running = fixture.api.wfRun(capture).finally(() => { settled = true; });
    try {
      await fake.waitEntered();
      await expect(fixture.api.wfRun(capture)).rejects.toThrow(/already active/);
      expect(await fixture.api.wfCancel({ ...capture, root: `${fixture.root}-wrong` })).toBe(false);
      expect(await fixture.api.wfCancel(capture)).toBe(true);
      expect(settled).toBe(false); // accepted cancellation still waits for the real synthetic client
      await fixture.api.wsOpen(`${fixture.root}-copy`);
      expect(await fixture.api.wfCancel(capture)).toBe(false);
      expect(await fixture.api.wfCancel({ ...capture, root: `${fixture.root}-copy` })).toBe(false);
      await fixture.api.wsOpen(fixture.root);
      expect(await fixture.api.wfCancel(capture)).toBe(false); // A → B → A does not revive ownership
      expect(settled).toBe(false);
      fake.release();
      expect(await running).toMatchObject({ verdict: "aborted" });
    } finally {
      fake.release();
      await running.catch(() => undefined);
    }
  });
  it("阻止空流程执行并用完整 WorkflowLocator 执行已发布工作流", async () => {
    const fixture = await contractAssetFixture();
    const workflow = await fixture.api.wfCreate({ locator: fixture.projectLocator, name: "可运行工作流" });
    const locator = { ...fixture.projectLocator, workflowId: workflow.id };
    const denied = await fixture.api.wfSetStatus(locator, "published");
    expect(denied.workflow.status).toBe("draft");
    expect(denied.errors.join()).toContain("没有任何节点");
    await expect(fixture.api.wfRun({ locator })).rejects.toThrow(/草稿/);
    await fixture.api.wfSave(locator, { ...workflow, status: "published", nodes: [{ id: "wait", kind: "noop" }] });
    await fixture.api.wfSetStatus(locator, "published");
    const result = await fixture.api.wfRun({ locator });
    expect(result).toMatchObject({ workflowId: workflow.id, workflowName: "可运行工作流", status: "published", nodeResults: [{ nodeId: "wait", state: "noop" }] });
  });

  it("拒绝把存在的工作流 ID 用于另一个项目的完整定位", async () => {
    const fixture = await contractAssetFixture();
    const workflow = await fixture.api.wfCreate({ locator: fixture.projectLocator, name: "仅属原项目" });
    const locator = { ...fixture.projectLocator, workflowId: workflow.id };
    await fixture.api.wfSetStatus(locator, "published");
    const sibling = await fixture.api.nodeCreate({ kind: "project", parent: fixture.group.locator, name: "另一个项目" });
    if (sibling.kind !== "project") throw new Error(`Expected project DTO, received ${sibling.kind}`);
    const wrongLocator = { ...sibling.locator, workflowId: workflow.id };

    await expect(fixture.api.wfRun({ locator: wrongLocator })).rejects.toThrow(
      `Workflow not found at complete locator: ${JSON.stringify(wrongLocator)}`,
    );
  });
});

describe("memory 替身凭据与持久化边界", () => {
  it("keeps a successful secret put when the referenced ApiAsset file save fails", async () => {
    const root = mkdtempSync(join(tmpdir(), "apicc-memory-credential-file-failure-"));
    let failNextSave = false;
    const storage: StorageAdapter = {
      load: (path) => fileStorage.load(path),
      save: (path, workspace, options) => {
        if (failNextSave) {
          failNextSave = false;
          return Promise.reject(new Error("injected storage failure"));
        }
        return fileStorage.save(path, workspace, options);
      },
    };
    const secrets = syntheticSecretStore();
    const api = createMemoryApi({ root, storage, secretStore: secrets.store });
    const fixture = await contractAssetFixture(api, root);
    const ref = { id: "one-secret-ref", policy: "test-auto" };
    const put = await api.credentialPut({ locator: fixture.projectLocator, ref, value: "secret-value-not-returned" });
    expect(put).toEqual({ ok: true });
    const detail = await api.apiGet(fixture.apiLocator);
    detail.api.contract.request.auth = { kind: "bearer", token: ref };

    failNextSave = true;
    await expect(api.apiSave(fixture.apiLocator, detail.api, detail.sourceApiRevision)).rejects.toThrow("injected storage failure");
    expect(await api.credentialStatus({ locator: fixture.projectLocator, ref })).toEqual({ ok: true, status: "available" });
    expect(JSON.stringify(await api.credentialStatus({ locator: fixture.projectLocator, ref }))).not.toContain("secret-value-not-returned");
    expect((await api.apiGet(fixture.apiLocator)).api.contract.request.auth).toEqual({ kind: "none" });

    const reopened = createMemoryApi({ root });
    await reopened.wsOpen(root);
    expect((await reopened.apiGet(fixture.apiLocator)).api.contract.request.auth).toEqual({ kind: "none" });
    expect(await secrets.store.resolve({ workspaceId: fixture.projectLocator.workspaceId, groupId: fixture.projectLocator.groupId, projectId: fixture.projectLocator.projectId }, ref)).toBe("secret-value-not-returned");
  });

  it("isolates one ref across groups with the same project ID and preserves the prior value on put failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "apicc-memory-credential-scope-"));
    const secrets = syntheticSecretStore();
    const api = createMemoryApi({ root, secretStore: secrets.store });
    const fixture = await contractAssetFixture(api, root);
    const duplicateProject = await duplicateContractProjectAcrossGroups(fixture, "凭据隔离组");
    const duplicateLocator = { ...fixture.projectLocator, groupId: duplicateProject.groupId };
    expect(duplicateLocator.projectId).toBe(fixture.projectLocator.projectId);
    const ref = { id: "same-ref", policy: "test-auto" };
    const originalScope = { workspaceId: fixture.projectLocator.workspaceId, groupId: fixture.projectLocator.groupId, projectId: fixture.projectLocator.projectId };
    const duplicateScope = { ...originalScope, groupId: duplicateProject.groupId };

    expect(await api.credentialPut({ locator: fixture.projectLocator, ref, value: "group-one-value" })).toEqual({ ok: true });
    secrets.failNextPut();
    expect(await api.credentialPut({ locator: fixture.projectLocator, ref, value: "failed-replacement" })).toMatchObject({
      ok: false,
      error: { code: "CREDENTIAL_SAVE_FAILED", refId: ref.id, message: expect.any(String) },
    });
    expect(await secrets.store.resolve(originalScope, ref)).toBe("group-one-value");
    expect(await api.credentialStatus({ locator: fixture.projectLocator, ref })).toEqual({ ok: true, status: "available" });
    expect(await api.credentialStatus({ locator: duplicateLocator, ref })).toEqual({ ok: true, status: "missing" });

    expect(await api.credentialPut({ locator: duplicateLocator, ref, value: "group-two-value" })).toEqual({ ok: true });
    const status = await api.credentialStatus({ locator: duplicateLocator, ref });
    expect(status).toEqual({ ok: true, status: "available" });
    expect(JSON.stringify(status)).not.toContain("group-two-value");
    expect(await secrets.store.resolve(originalScope, ref)).toBe("group-one-value");
    expect(await secrets.store.resolve(duplicateScope, ref)).toBe("group-two-value");
    expect(await api.credentialRemove({ locator: duplicateLocator, ref })).toEqual({ ok: true });
    expect(await api.credentialStatus({ locator: duplicateLocator, ref })).toEqual({ ok: true, status: "missing" });
    expect(await secrets.store.resolve(originalScope, ref)).toBe("group-one-value");
  });
});
