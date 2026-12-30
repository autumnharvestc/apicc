// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { ContractWorkspace, DatasetAsset, SuiteAsset } from "@apitern/core";
import type { ApiDetail, ApiccApi, WorkspaceRefreshResult } from "../../../src/shared/types.js";
import type { ApiLocator } from "../../../src/shared/locations.js";
import type { TestingAssets } from "../../../src/shared/testing.js";
import { localWorkspaceError } from "../../../src/shared/workspace-refresh.js";
import { toTreeNode } from "../../../src/main/tree.js";
import { IDS, makeWorkspace, projectOne, uuid } from "../../main/helpers/contract-assets.js";
import { useCasesStore } from "../../../src/renderer/src/stores/cases.js";
import { useDesignStore } from "../../../src/renderer/src/stores/design.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useEnvsStore } from "../../../src/renderer/src/stores/envs.js";
import { environmentDraftsFor, reconcileEnvironmentDrafts, type SaveFeedback } from "../../../src/renderer/src/stores/environmentDrafts.js";
import { projectSessionKey } from "../../../src/renderer/src/stores/localIdentity.js";
import { caseUnit } from "../../../src/renderer/src/stores/editorDiskRefresh.js";
import { editBodyKind, hasAlternateBody } from "../../../src/renderer/src/lib/requestBody.js";
import { createTestingStore } from "../../../src/renderer/src/stores/testing.js";
import { useWorkflowDesignStore } from "../../../src/renderer/src/stores/workflowDesign.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";

const root = "/actual-workspace";
const project = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
const locator: ApiLocator = { ...project, collectionId: IDS.collectionOne, apiId: IDS.sharedApi, folderIds: [] };
const localContext = () => ({ root, readOnly: false });
const asset = (workspace: ContractWorkspace) => projectOne(workspace).collections[0]!.apis[0]!;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function receipt(before: ContractWorkspace, after: ContractWorkspace, revision = "r2"): WorkspaceRefreshResult {
  return { root, workspace: after, previousWorkspace: before, tree: toTreeNode(after), revision, readOnly: false, problems: [] };
}
function editorFixture(before = makeWorkspace()) {
  let disk = before;
  let revision = "r1";
  const detail = (): ApiDetail => ({ api: copy(asset(disk)), locator, sourceApiRevision: revision, sourceProjectRevision: revision, envs: [] });
  const apiSave = vi.fn(async (_location, value) => ({ ...detail(), api: copy(value) }));
  const caseDraftSave = vi.fn(async (_location, value) => ({ testCase: copy(value), sourceApiRevision: revision, sourceProjectRevision: revision }));
  const api = { apiGet: async () => detail(), apiSave, caseDraftSave } as unknown as ApiccApi;
  const editor = useEditorStore(api, localContext);
  return {
    api, apiSave, caseDraftSave, editor, before,
    async refresh(after: ContractWorkspace, previous = before, extra?: Parameters<typeof editor.reconcileDiskRefresh>[2]) {
      disk = after;
      revision = "r2";
      await editor.reconcileDiskRefresh(receipt(previous, after), () => true, extra);
    },
  };
}

describe("draft recovery after explicit disk refresh", () => {
  it("retains hidden default and case bodies when a committed sync replaces their visible definitions", async () => {
    const { editor, before, refresh, apiSave } = editorFixture();
    const saved = asset(before), request = saved.contract.request;
    if (request.protocol !== "http") throw Error("Expected HTTP");
    request.body = { kind: "json", content: "100" };
    saved.cases[0]!.requestOverride = copy(request);
    await editor.load(locator);
    const bodies = () => [editor.api!.contract.request, editor.api!.cases[0]!.requestOverride!];
    for (const [index, draft] of bodies().entries()) {
      if (draft.protocol !== "http") throw Error("Expected HTTP");
      const text = editBodyKind(draft.body, "text");
      if (text.kind !== "text") throw Error("Expected text");
      text.content = "unsaved-" + index;
      draft.body = editBodyKind(text, "json");
      expect(hasAlternateBody(draft)).toBe(true);
    }
    const after = copy(before);
    const next = asset(after).contract.request;
    if (next.protocol !== "http") throw Error("Expected HTTP");
    next.body = { kind: "none" };
    delete asset(after).cases[0]!.requestOverride;
    await refresh(after, after);
    const conflicts = editor.sessions[editor.activeKey!]!.diskConflicts;
    expect(conflicts?.request?.reason).toBe("changed");
    expect(conflicts?.[caseUnit({ caseId: IDS.sharedCase, scope: "blue" })]?.reason).toBe("changed");
    for (const [index, draft] of bodies().entries()) {
      if (draft.protocol !== "http") throw Error("Expected HTTP");
      expect(editBodyKind(draft.body, "text")).toMatchObject({ content: "unsaved-" + index });
    }
    await expect(editor.save()).rejects.toThrow("disk-draft-blocked");
    expect(apiSave).not.toHaveBeenCalled();
  });
  it("unblocks the regular Save button after resolving the only request conflict", async () => {
    const { editor, before, apiSave, refresh } = editorFixture();
    await editor.load(locator);
    const key = editor.activeKey!;
    editor.api!.contract.request.path = "/mine";
    const after = copy(before);
    asset(after).contract.request.path = "/peer";
    await refresh(after);
    expect(editor.reviewDiskUnit(key, "request")!.apply({ "request.path": "mine" })).toBe(true);
    expect(apiSave).not.toHaveBeenCalled();
    await editor.save();
    expect(apiSave).toHaveBeenCalledWith(locator, expect.objectContaining({
      contract: expect.objectContaining({ request: expect.objectContaining({ path: "/mine" }) }),
    }), "r2");
  });
  it("reviews each shared field, leaves unselected edits intact and invalidates an older review", async () => {
    const { editor, before, apiSave, refresh } = editorFixture();
    await editor.load(locator);
    const key = editor.activeKey!;
    editor.api!.contract.request.path = "/mine";
    editor.api!.contract.metadata.name = "Mine";
    editor.api!.documentation = "Unsaved";
    editor.api!.cases[0]!.name = "Other local draft";
    const after = copy(before);
    asset(after).contract.request.path = "/peer";
    asset(after).contract.metadata.name = "Peer";
    await refresh(after);
    const review = editor.reviewDiskUnit(key, "asset")!;
    expect(review.rows.filter(row => row.conflict).map(row => row.id).sort()).toEqual(["metadata.name", "request.path"]);
    expect(review.apply({})).toBe(false);
    const again = copy(after);
    asset(again).contract.request.path = "/later";
    await refresh(again, after);
    const choices = { "request.path": "mine", "metadata.name": "latest" } as const;
    expect(review.apply(choices)).toBe(false);
    const current = editor.reviewDiskUnit(key, "asset")!;
    expect(current.apply(choices)).toBe(true);
    expect(editor.api?.contract).toMatchObject({ metadata: { name: "Peer" }, request: { path: "/mine" } });
    expect(editor.api?.cases[0]?.name).toBe("Other local draft");
    expect(editor.api?.documentation).toBe("Unsaved");
    expect(JSON.parse(editor.sessions[key]!.snapshot)).toEqual(asset(again));
    const unit = caseUnit({ caseId: IDS.sharedCase, scope: "blue" });
    expect(Object.keys(editor.sessions[key]!.diskConflicts!)).toEqual([unit]);
    const caseReview = editor.reviewDiskUnit(key, unit)!;
    expect(caseReview.dependency).toBe(true);
    expect(caseReview.apply({})).toBe(true);
    expect(editor.api?.cases[0]?.name).toBe("Other local draft");
    expect(editor.sessions[key]!.diskConflicts).toEqual({});
    expect(apiSave).not.toHaveBeenCalled();
  });
  it("merges independent fields on refresh without saving any of the retained drafts", async () => {
    const { editor, before, apiSave, refresh } = editorFixture();
    await editor.load(locator);
    editor.api!.contract.request.path = "/local";
    editor.api!.contract.metadata.description = "My description";
    const after = copy(before);
    asset(after).contract.request.baseUrl = "https://remote.test";
    asset(after).contract.metadata.name = "Other name";
    await refresh(after);
    const slot = editor.sessions[editor.activeKey!]!;
    expect(slot.diskConflicts).toEqual({});
    expect(slot.api.contract).toMatchObject({ request: { path: "/local", baseUrl: "https://remote.test" },
      metadata: { name: "Other name", description: "My description" } });
    expect(JSON.parse(slot.snapshot)).toEqual(asset(after));
    expect(editor.dirty).toBe(true);
    expect(apiSave).not.toHaveBeenCalled();
  });
  it("merges independent case fields while retaining unrelated draft documentation", async () => {
    const { editor, before, apiSave, refresh } = editorFixture();
    await editor.load(locator);
    editor.api!.documentation = "Local";
    editor.api!.cases[0]!.name = "My case";
    const after = copy(before);
    asset(after).cases[0]!.tags = ["other"];
    await refresh(after);
    const slot = editor.sessions[editor.activeKey!]!;
    expect(slot.diskConflicts).toEqual({});
    expect(slot.api.cases[0]).toMatchObject({ name: "My case", tags: ["other"] });
    expect(JSON.parse(slot.snapshot)).toEqual(asset(after));
    expect(slot.api.documentation).toBe("Local");
    expect(apiSave).not.toHaveBeenCalled();
  });
  it("preserves a retained formal request draft and rebases its save after a different project's write", async () => {
    const { editor, apiSave, before, refresh } = editorFixture();
    await editor.load(locator);
    const key = editor.activeKey!;
    editor.api!.contract.request.path = "/local";
    editor.activeKey = null;
    const after = copy(before);
    after.groups[1]!.projects[0]!.name = "External project";
    await refresh(after);
    expect(editor.sessions[key]!.api.contract.request.path).toBe("/local");
    await editor.load(locator);
    expect(editor.dirty).toBe(true);
    await editor.save();
    expect(apiSave).toHaveBeenCalledWith(locator, expect.objectContaining({ contract: expect.objectContaining({ request: expect.objectContaining({ path: "/local" }) }) }), "r2");
    expect(editor.dirty).toBe(false);
  });

  it("blocks a request dependency conflict after repeat refresh, then restores only the request", async () => {
    const { editor, before, apiSave, refresh } = editorFixture();
    await editor.load(locator);
    const key = editor.activeKey!;
    editor.api!.contract.request.path = "/draft";
    editor.api!.documentation = "retained documentation draft";
    const after = copy(before);
    asset(after).cases[0]!.requestOverride = copy(asset(after).contract.request);
    await refresh(after);
    await refresh(after, after);
    expect(editor.sessions[key]!.diskConflicts?.request?.reason).toBe("changed");
    await expect(editor.save()).rejects.toThrow("disk-draft-blocked");
    expect(apiSave).not.toHaveBeenCalled();
    expect(editor.restoreDiskUnit(key, "request")).toBe(true);
    expect(editor.api?.contract.request.path).toBe(asset(after).contract.request.path);
    expect(editor.api?.documentation).toBe("retained documentation draft");
  });

  it("keeps a request draft protected when explicit refresh observes a shared dependency update", async () => {
    const { editor, before, apiSave, refresh } = editorFixture();
    await editor.load(locator);
    editor.api!.contract.request.path = "/kept-after-refresh";
    const after = copy(before);
    after.variables.tenant = "external value";
    await refresh(after);
    expect(editor.sessions[editor.activeKey!]!.diskConflicts?.request?.reason).toBe("changed");
    expect(editor.api?.contract.request.path).toBe("/kept-after-refresh");
    await expect(editor.save()).rejects.toThrow("disk-draft-blocked");
    expect(apiSave).not.toHaveBeenCalled();
  });

  it("keeps an environment draft protected when explicit refresh changes its parent", () => {
    const before = makeWorkspace();
    const parentId = uuid(501), childId = uuid(502);
    projectOne(before).environments.push(
      { id: parentId, name: "parent", variables: { tenant: "original" }, baseUrls: {} },
      { id: childId, name: "child", extends: "parent", variables: { editable: "original" }, baseUrls: {} },
    );
    const after = copy(before);
    projectOne(after).environments.find(item => item.id === parentId)!.variables.tenant = "externally updated";
    const store = useEnvsStore({} as ApiccApi, localContext);
    const drafts = environmentDraftsFor(store);
    const feedback = (): SaveFeedback => ({ pending: false, saved: false, error: null });
    const globals = { ...projectOne(before).globals, variables: projectOne(before).variables };
    const key = projectSessionKey(root, project);
    drafts.set(key, { root, locator: project, globals, latestGlobals: globals, queryRows: [], headerRows: [], cookieRows:[],bodyRows:[],variableRows: [],
      variableFeedback: feedback(), parameterFeedback: feedback(), environments: new Map([[childId, {
        name: "child", baseUrls: {}, confirmedBaseUrls: {}, confirmedVariables: { editable: "original" },
        rows: [{ id: "draft-row", key: "editable", value: "unsaved" }], feedback: feedback(),
      }]]) });
    reconcileEnvironmentDrafts(store, receipt(before, after));
    const draft = drafts.get(key)!.environments.get(childId)!;
    expect(draft.feedback.conflict?.reason).toBe("changed");
    expect(draft.rows[0]?.value).toBe("unsaved");
    draft.feedback.conflict?.restore?.();
    expect(draft.rows[0]?.value).toBe("original");
  });

  it("keeps the conflicting pending deletion and saves the safe scope of the same logical case", async () => {
    const { editor, api, before, caseDraftSave, refresh } = editorFixture();
    await editor.load(locator);
    const cases = useCasesStore(api, editor);
    const key = editor.activeKey!;
    const removed = { caseId: IDS.sharedCase, scope: "blue" };
    cases.removeCase(removed.caseId, removed.scope);
    const local = editor.api!.cases.find((entry) => entry.scope === "green")!;
    local.name = "green draft";
    const after = copy(before);
    asset(after).cases[0]!.name = "changed blue on disk";
    await refresh(after);
    expect(editor.sessions[key]!.diskConflicts?.[caseUnit(removed)]?.reason).toBe("changed");
    cases.select(local.id, local.scope);
    await cases.save();
    expect(caseDraftSave).toHaveBeenCalledWith(expect.objectContaining({ scope: "green" }), expect.objectContaining({ name: "green draft" }), "r2", [], []);
    expect(cases.pendingDeletes[key]).toEqual([expect.objectContaining(removed)]);
    expect(editor.restoreDiskUnit(key, caseUnit(removed))).toBe(true);
    cases.resolveDiskDraft(key, caseUnit(removed));
    expect(cases.pendingDeletes[key]).toBeUndefined();
    expect(editor.api!.cases.find((entry) => entry.scope === "blue")?.name).toBe("changed blue on disk");
  });

  it("compares a separate Markdown draft and replaces only the clean editor cache", async () => {
    const { editor, api, before, refresh } = editorFixture();
    const design = useDesignStore(api, editor);
    await editor.load(locator);
    const key = editor.activeKey!;
    design.load();
    const updated = copy(before);
    asset(updated).documentation = "first disk document";
    await refresh(updated);
    design.reconcileDiskDrafts(root);
    expect(design.content).toBe("first disk document");
    design.setContent("local markdown draft");
    const competing = copy(updated);
    asset(competing).documentation = "competing disk document";
    await refresh(competing, updated, (_item, key) => ({ request: false, asset: design.hasDocumentDraft(key) }));
    design.reconcileDiskDrafts(root);
    expect(design.content).toBe("local markdown draft");
    await expect(design.save()).rejects.toThrow("disk-draft-blocked");
    expect(editor.restoreDiskUnit(key, "asset")).toBe(true);
    design.abandonDiskDraft(key);
    expect(design.content).toBe("competing disk document");
  });

  it("blocks a draft across repeated refreshes and keeps the old run only in history after restore", async () => {
    const before = makeWorkspace();
    const flow = projectOne(before).workflows[0]!;
    flow.status = "published";
    const workflowLocator = { ...project, workflowId: flow.id };
    const wfSave = vi.fn(async (_loc, draft) => draft);
    const workflow = useWorkflowDesignStore({
      wfGet: async () => ({ workflow: flow, locator: workflowLocator }),
      wfSave,
      wfRun: async ({ invocationId }: { invocationId: string }) => ({
        invocationId, workflowId: flow.id, workflowName: flow.name, verdict: "passed", nodeResults: [],
      }),
    } as unknown as ApiccApi, localContext);
    await workflow.load(root, workflowLocator);
    const previousRun = await workflow.run();
    expect(previousRun).toMatchObject({ workflowName: flow.name, verdict: "passed" });
    expect(workflow.runResult).toEqual(previousRun);
    workflow.update({ ...copy(flow), name: "workflow draft" });
    const after = copy(before);
    projectOne(after).workflows[0]!.name = "disk workflow";
    workflow.reconcileDiskRefresh(receipt(before, after));
    workflow.reconcileDiskRefresh(receipt(after, after));
    await expect(workflow.save()).rejects.toThrow("disk-draft-blocked");
    expect(wfSave).not.toHaveBeenCalled();
    expect(workflow.workflow?.name).toBe("workflow draft");
    workflow.diskConflict!.restore!();
    expect(workflow.workflow?.name).toBe("disk workflow");
    expect(workflow.runResult).toBeNull();
    expect(workflow.diskConflict).toBeNull();
    expect(workflow.dirty).toBe(false);
    expect(workflow.runHistory).toMatchObject([{ locator: workflowLocator, root, result: previousRun }]);
  });

  it.each(["before", "after"])("keeps a dependency conflict when the workflow was shelved %s refresh", async order => {
    const before = makeWorkspace();
    const flow = projectOne(before).workflows[0]!;
    const target = { ...project, workflowId: flow.id };
    const workflow = useWorkflowDesignStore({
      wfGet: async () => ({ workflow: flow, locator: target }),
      wfSave: vi.fn(),
    } as unknown as ApiccApi, localContext);
    await workflow.load(root, target);
    workflow.update({ ...copy(flow), name: "unsaved" });
    const after = copy(before);
    projectOne(after).variables = { ...projectOne(after).variables, region: "changed" };
    if (order === "before") expect(workflow.shelve()).toBe(true);
    workflow.reconcileDiskRefresh(receipt(before, after));
    if (order === "after") {
      expect(workflow.diskConflict).toBeTruthy();
      expect(workflow.shelve()).toBe(true);
    }
    expect(await workflow.visit(root, target)).toBe(true);
    expect(workflow.workflow?.name).toBe("unsaved");
    expect(workflow.diskConflict?.reason).toBe("changed");
    await expect(workflow.save()).rejects.toThrow("disk-draft-blocked");
    workflow.diskConflict!.restore!();
    expect(workflow.workflow?.name).toBe(flow.name);
    expect(workflow.dirty).toBe(false);
  });

  it("reissues a late workflow read after refresh and confirms status without replacing edits made during the request", async () => {
    const before = makeWorkspace();
    const stale = projectOne(before).workflows[0]!;
    const after = copy(before);
    const latest = projectOne(after).workflows[0]!;
    latest.name = "fresh workflow";
    const target = { ...project, workflowId: stale.id };
    let releaseRead!: () => void, releaseStatus!: () => void;
    const readHold = new Promise<void>((resolve) => { releaseRead = resolve; });
    const statusHold = new Promise<void>((resolve) => { releaseStatus = resolve; });
    const wfGet = vi.fn(async () => ({ workflow: copy(latest), locator: target })).mockImplementationOnce(async () => {
      await readHold;
      return { workflow: stale, locator: target };
    });
    const wfSetStatus = vi.fn(async () => {
      await statusHold;
      return { workflow: { ...latest, status: "published" }, errors: [], warnings: [] };
    });
    const workflow = useWorkflowDesignStore({ wfGet, wfSetStatus } as unknown as ApiccApi, localContext);
    const loading = workflow.load(root, target);
    workflow.reconcileDiskRefresh(receipt(before, after));
    releaseRead();
    await loading;
    expect(wfGet).toHaveBeenCalledTimes(2);
    expect(workflow.workflow?.name).toBe("fresh workflow");
    const publishing = workflow.setStatus("published");
    workflow.update({ ...copy(workflow.workflow!), name: "typed while publishing" });
    releaseStatus();
    await publishing;
    expect(workflow.workflow).toMatchObject({ name: "typed while publishing", status: "published" });
    expect(workflow.dirty).toBe(true);
  });

  it("retains incomplete dataset edits across refresh and saves the corrected draft with the new revision", async () => {
    const dataset: DatasetAsset = { id: uuid(71), name: "customers", formatVersion: 1, columns: ["id"], rows: [{ id: 1 }] };
    const before = makeWorkspace();
    projectOne(before).datasets = [dataset];
    let revision = "r1";
    let disk = before;
    const view = (): TestingAssets => ({ context: { root, project, revision }, readOnly: false,
      datasets: copy(projectOne(disk).datasets ?? []), suites: [], environments: [], cases: [], collections: [], workflows: [] });
    const saveDataset = vi.fn(async (input: Parameters<ApiccApi["saveDataset"]>[0]) => {
      if (input.context.revision !== revision) throw localWorkspaceError("revision-conflict", "stale", root);
      projectOne(disk).datasets = [copy(input.asset)];
      return view();
    });
    const testing = createTestingStore({ listTestingAssets: async () => view(), assertionOperators: async () => [], saveDataset } as unknown as ApiccApi, {
      confirmDiscard: () => true, getActive: () => ({ ...localContext(), project }),
    });
    await testing.activate(root, project);
    await testing.select("dataset", dataset.id);
    testing.dataset!.name = "local dataset";
    disk = copy(before);
    disk.groups[1]!.projects[0]!.name = "unrelated project";
    revision = "r2";
    await expect(testing.save()).rejects.toMatchObject({ failure: { reason: "revision-conflict" } });
    expect(testing.saveFailure?.reason).toBe("revision-conflict");

    testing.pendingDatasetColumns = "id\nnewColumn";
    await expect(testing.save()).rejects.toThrow("incomplete-dataset-cells");
    const cell = JSON.stringify([0, "id"]);
    testing.invalidCells[cell] = "two";
    await testing.reconcileDiskRefresh(receipt(before, disk), () => true);
    expect(testing.saveFailure).toBeNull();
    expect(testing.dataset?.name).toBe("local dataset");
    expect(testing.pendingDatasetColumns).toBe("id\nnewColumn");
    expect(testing.invalidCells[cell]).toBe("two");

    testing.dataset!.columns.push("newColumn");
    testing.pendingDatasetColumns = null;
    await expect(testing.save()).rejects.toThrow("incomplete-dataset-cells");
    expect(saveDataset).toHaveBeenCalledTimes(1);
    testing.dataset!.rows[0]!.id = 2;
    delete testing.invalidCells[cell];
    await testing.save();
    expect(saveDataset.mock.calls.at(-1)?.[0].context.revision).toBe("r2");
    expect(projectOne(disk).datasets).toEqual([{ ...dataset, name: "local dataset", columns: ["id", "newColumn"], rows: [{ id: 2 }] }]);
    expect(testing.dirty).toBe(false);
  });

  it("keeps a suite's changed dataset dependency blocked and retains the prior result", async () => {
    const dataset: DatasetAsset = { id: uuid(71), name: "customers", formatVersion: 1, columns: ["id"], rows: [{ id: 1 }] };
    const suite: SuiteAsset = { id: uuid(72), name: "smoke", formatVersion: 1, tags: [], datasetId: dataset.id, failFast: false, reporters: ["html"], selection: { kind: "explicit", entries: [] } };
    const before = makeWorkspace();
    projectOne(before).datasets = [dataset];
    projectOne(before).suites = [suite];
    let revision = "r1";
    let disk = before;
    const api = { assertionOperators: async () => [], listTestingAssets: async (): Promise<TestingAssets> => ({
      context: { root, revision, project }, readOnly: false, datasets: copy(projectOne(disk).datasets ?? []), suites: copy(projectOne(disk).suites ?? []),
      cases: [], environments: [], collections: [], workflows: [],
    }) } as unknown as ApiccApi;
    const testing = createTestingStore(api, { confirmDiscard: () => true, getActive: () => ({ ...localContext(), project }) });
    await testing.activate(root, project);
    await testing.select("suite", suite.id);
    testing.suite!.name = "suite draft";
    const previousResult = { invocationId: "history" } as NonNullable<typeof testing.result>;
    testing.result = previousResult;
    disk = copy(before);
    projectOne(disk).datasets![0]!.rows[0]!.id = 2;
    revision = "r2";
    await testing.reconcileDiskRefresh(receipt(before, disk), () => true);
    await testing.reconcileDiskRefresh(receipt(disk, disk), () => true);
    expect(testing.diskConflict?.reason).toBe("changed");
    await expect(testing.save()).rejects.toThrow("disk-draft-blocked");
    expect(testing.suite?.name).toBe("suite draft");
    testing.diskConflict!.restore!();
    expect(testing.suite?.name).toBe("smoke");
    expect(testing.result).toEqual(previousResult);
  });

  it("merges duplicate renderer requests and keeps writes gated until reconciliation completes", async () => {
    const before = makeWorkspace(), after = copy(before);
    after.name = "disk workspace";
    const opened = { ...receipt(before, before, "r1"), disposition: "opened" as const };
    const wsRefresh = vi.fn(async () => receipt(before, after));
    const workspace = useWorkspaceStore({ wsOpen: async () => opened, wsRefresh } as unknown as ApiccApi);
    await workspace.open(root);
    let release!: () => void;
    let entered!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const start = new Promise<void>((resolve) => { entered = resolve; });
    const reconcile = vi.fn(async () => { entered(); await hold; });
    const pending = workspace.refreshFromDisk(reconcile);
    try {
      await start;
      const duplicate = workspace.refreshFromDisk(reconcile);
      expect(workspace.hasPendingDiskRefresh()).toBe(true);
      release();
      await Promise.all([pending, duplicate]);
      expect(wsRefresh).toHaveBeenCalledTimes(1);
      expect(reconcile).toHaveBeenCalledTimes(1);
      expect(workspace.revision).toBe("r2");
      expect(workspace.hasPendingDiskRefresh()).toBe(false);
    } finally { release(); await pending; }
  });
});
