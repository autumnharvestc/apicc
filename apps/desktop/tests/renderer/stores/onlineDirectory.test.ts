// @vitest-environment jsdom
import { computed, defineComponent, nextTick, shallowRef } from "vue";
import { mount } from "@vue/test-utils";
import { useDirectoryTools, type DirectoryBridge } from "../../../src/renderer/src/directoryTools.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { projectSessionKey } from "../../../src/renderer/src/stores/localIdentity.js";
import { describe, expect, it, vi } from "vitest";
import { labelOnlineProjectTree } from "../../../src/renderer/src/onlineDirectory.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { useOnlineDirectory } from "../../../src/renderer/src/stores/onlineDirectory.js";
import { editBodyKind } from "../../../src/renderer/src/lib/requestBody.js";
import { ContractProjectSchema, ContractWorkspaceSchema } from "@apitern/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import type { OnlineExecutionContext, OnlineProjectView } from "../../../src/shared/online/execution.js";
import type { OnlineTreeNodeDTO } from "../../../src/shared/tree-dto.js";

const url = "https://team.test";
const context: OnlineExecutionContext = { serverId: `${url}/api/v1`, ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
const root: OnlineTreeNodeDTO = { source: "online", kind: "project", id: "33", key: "project:33", label: "Shared project", children: [] };
const blank: OnlineProjectView = { assets: { ...context.scope, version: "0", format: null, contractProjectId: null, manifestHash: "a".repeat(64), files: [] }, project: null, problems: [] };

function setup() {
  localStorage.clear();
  const api = createMemoryApi();
  const online = createOnlineStore({ api, storage: localStorage });
  online.user = { id: "7", username: "editor", displayName: "Editor" };
  online.loggedIn = true;
  online.activeBaseUrl = url;
  online.activeWorkspaceId = "11";
  online.sessions["11"] = { workspace: { id: "11", name: "Workspace", myRole: "VIEWER" }, baseUrl: url, ownerId: "7", tree: root,
    projects: [{ id: "33", groupId: "22", name: root.label, myRole: "EDITOR" }], buffers: {}, activeEditorPath: null };
  online.execution.activate(context);
  online.execution.setVisible(true);
  online.execution.acceptDirectoryView(context, blank);
  const active = shallowRef<OnlineExecutionContext | null>(context);
  const selected = vi.fn();
  const createDirectory = () => useOnlineDirectory(online, computed(() => active.value), computed(() => root), selected);
  return { api, online, active, selected, createDirectory };
}

describe("online project directory", () => {
  it("keeps a separate copy of hidden protocol drafts when a save returns after switching projects", async () => {
    const { online, active, selected, createDirectory } = setup();
    const directory = createDirectory();
    let finish!: (value: Awaited<ReturnType<typeof online.writeDirectory>>) => void;
    const write = vi.spyOn(online, "writeDirectory").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    try {
      directory.start("api", root);
      const first = directory.draft.value!;
      first.name = "Saved HTTP";
      const { id, caseId } = first;
      const request = JSON.stringify({ ...first.request, protocol: "soap", envelope: "<unsaved />" });
      first.inactiveProtocols = { soap: { request, baseline: "{}" } };
      const saving = directory.save();
      active.value = { ...context, scope: { ...context.scope, projectId: "34" } };
      finish({ result: { status: "saved", view: blank, path: "collections/saved/apis/first/api.yaml", recovered: false }, refreshed: true, current: false });
      await saving;
      expect(directory.draft.value).toBeUndefined();
      expect(selected).not.toHaveBeenCalled();
      active.value = context;
      const copy = directory.draft.value!;
      expect(copy.id).not.toBe(id);
      expect(copy.caseId).not.toBe(caseId);
      expect(copy.inactiveProtocols?.soap?.request).toBe(request);
      expect(copy.busy).toBe(false);
      expect(copy.pending).toBeNull();
      expect(copy.dirty).toBe(true);
      expect(write).toHaveBeenCalledTimes(1);
    } finally { online.execution.setVisible(false); }
  });

  it("keeps a new online request dirty while a hidden body contains edits and clears it only after undo", () => {
    const { online, createDirectory } = setup();
    const directory = createDirectory();
    try {
      directory.start("api", root);
      const request = directory.draft.value!.request;
      if (request.protocol !== "http") throw Error("HTTP expected");
      request.body = editBodyKind(request.body, "json");
      if (request.body.kind !== "json") throw Error("JSON expected");
      request.body.content = '{"unsaved":true}';
      request.body = editBodyKind(request.body, "none");
      expect(directory.dirty.value).toBe(true);
      expect(directory.tabHasDraft({ baseUrl: url, ownerId: "7", workspaceId: "11", projectId: "33" })).toBe(true);
      request.body = editBodyKind(request.body, "json");
      expect(request.body).toMatchObject({ content: '{"unsaved":true}' });
      if (request.body.kind !== "json") throw Error("JSON expected");
      request.body.content = "";
      request.body = editBodyKind(request.body, "none");
      expect(directory.dirty.value).toBe(false);
    } finally { online.execution.setVisible(false); }
  });
  it("distinguishes a blank draft from a changed save destination and protects pending writes by project", async () => {
    const { online, createDirectory } = setup();
    const directory = createDirectory();
    const owner = { baseUrl: url, ownerId: "7", workspaceId: "11", projectId: "33" };
    vi.spyOn(online, "writeDirectory").mockResolvedValueOnce({ result: { status: "unknown" }, refreshed: false, current: true })
      .mockResolvedValueOnce({ result: { status: "unknown", view: blank }, refreshed: false, current: true });
    try {
      directory.start("api", root);
      const draft = directory.draft.value!;
      const initial = draft.target;
      expect(directory.dirty.value).toBe(false);
      draft.target = { kind: "container", collectionId: crypto.randomUUID(), folderIds: [] };
      expect(directory.dirty.value).toBe(true);
      draft.target = initial;
      expect(directory.dirty.value).toBe(false);
      draft.settings = { totalTimeoutMs: 4000 };
      expect(directory.dirty.value).toBe(true);
      draft.settings = {};
      draft.parameters = { city:'beijing' };
      expect(directory.dirty.value).toBe(true);
      draft.parameters = {};
      expect(directory.dirty.value).toBe(false);
      draft.name = "Uncertain write";
      await directory.save();
      expect(directory.tabHasUnresolvedWrite(owner)).toBe(true);
      expect(directory.tabHasUnresolvedWrite({ ...owner, projectId: "34" })).toBe(false);
      directory.discardTab(owner);
      expect(directory.draft.value).toBe(draft);
      await directory.save(true);
      expect(directory.tabHasUnresolvedWrite(owner)).toBe(false);
      directory.discardTab(owner);
      expect(directory.draftsForScope.value).toEqual([]);
    } finally { online.execution.setVisible(false); }
  });
  it("keeps raw control drafts dirty, blocks invalid new submissions, and still permits pending receipt checks", async () => {
    const { online, createDirectory } = setup();
    const directory = createDirectory();
    const write = vi.spyOn(online, "writeDirectory").mockResolvedValue({ result: { status: "unknown" }, refreshed: false, current: true });
    try {
      directory.start("api", root); const first = directory.draft.value!;
      first.controlDrafts = { "request.http.body.schema.enum": { value: "[", error: "Invalid JSON" } };
      expect(directory.tabHasDraft({ baseUrl: url, ownerId: "7", workspaceId: "11", projectId: "33" })).toBe(true);
      first.name = "Invalid schema"; await directory.save();
      expect(first.error).toBe("invalid"); expect(write).not.toHaveBeenCalled();
      directory.start("api", root); const second = directory.draft.value!; second.name = "Other protocol draft";
      second.controlDrafts = { "request.soap.headers.enum": { value: "[", error: "Invalid JSON" } };
      await directory.save(); expect(write).toHaveBeenCalledOnce(); expect(second.pending).not.toBeNull();
      second.controlDrafts["responses.inline.schema.default"] = { value: "{", error: "Invalid JSON" };
      await directory.save(true);
      expect(write).toHaveBeenCalledTimes(2); expect(write.mock.calls[1]?.[0]).toMatchObject({ verifyOnly: true });
      expect(directory.draftsForScope.value).toHaveLength(2); expect(first.controlDrafts?.["request.http.body.schema.enum"]?.value).toBe("[");
    } finally { online.execution.setVisible(false); }
  });
  it("creates and retains multiple drafts per project, activates exact drafts, and closes only the selected identity", () => {
    const { online, active, createDirectory } = setup();
    const directory = createDirectory();
    try {
      directory.start("api", root); const first = directory.draft.value!; first.name = "First draft";
      first.request.path = "/first";
      directory.start("api", root); const second = directory.draft.value!;
      expect(second.id).not.toBe(first.id); expect(directory.draftsForScope.value).toHaveLength(2);
      second.name = "Second draft"; second.request.path = "/second";
      directory.activateDraft(first.id, directory.key.value);
      expect(directory.draft.value).toBe(first); expect(directory.showingDraft.value).toBe(true);
      expect(directory.tabHasDraft({ baseUrl: url, ownerId: "7", workspaceId: "11", projectId: "33" })).toBe(true);
      active.value = { ...context, scope: { ...context.scope, projectId: "34" } };
      expect(directory.draftsForScope.value).toEqual([]);
      expect(directory.closeDraft(first.id, directory.key.value)).toBe(false);
      active.value = context;
      expect(directory.draft.value).toBe(first);
      expect(directory.draftsForScope.value.map(draft => draft.request.path)).toEqual(["/first", "/second"]);
      expect(directory.closeDraft(second.id, directory.key.value)).toBe(true);
      expect(directory.draft.value).toBe(first);
      directory.start("api", root); const third = directory.draft.value!;
      directory.activateDraft(first.id); expect(directory.closeDraft(first.id)).toBe(true);
      expect(directory.draft.value).toBe(third);
      expect(directory.closeDraft(third.id)).toBe(true);
      expect(directory.draft.value).toBeUndefined(); expect(directory.showingDraft.value).toBe(false);
    } finally { online.execution.setVisible(false); }
  });

  it("keeps a pending draft protected and never steals a different draft when a background save is confirmed", async () => {
    const { online, selected, createDirectory } = setup();
    const directory = createDirectory();
    let finish!: (value: Awaited<ReturnType<typeof online.writeDirectory>>) => void;
    const write = vi.spyOn(online, "writeDirectory").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ result: { status: "unknown" }, refreshed: false, current: true });
    try {
      directory.start("api", root); const first = directory.draft.value!; first.name = "Saved in background";
      const saving = directory.save();
      expect(first.busy).toBe(true); expect(directory.closeDraft(first.id)).toBe(false);
      directory.start("api", root); const second = directory.draft.value!; second.name = "Keep editing";
      finish({ result: { status: "saved", view: blank, path: "collections/saved/apis/first/api.yaml", recovered: false }, refreshed: true, current: true });
      await saving;
      expect(directory.draftsForScope.value).toEqual([second]); expect(directory.draft.value).toBe(second);
      expect(directory.showingDraft.value).toBe(true); expect(selected).not.toHaveBeenCalled();
      await directory.save();
      expect(second.pending?.change).toMatchObject({ kind: "create-api", apiId: second.id });
      expect(directory.closeDraft(second.id)).toBe(false);
      directory.start("api", root); const third = directory.draft.value!;
      expect(directory.draftsForScope.value).toEqual([second, third]);
      expect(directory.closeDraft(third.id)).toBe(true);
      expect(directory.draft.value).toBe(second); expect(second.pending).not.toBeNull();
      expect(write).toHaveBeenCalledTimes(2);
    } finally { online.execution.setVisible(false); }
  });
  it("counts every parked draft and discards all drafts only for the confirmed project tab", () => {
    const { online, active, createDirectory } = setup();
    const directory = createDirectory();
    const owner = { baseUrl: url, ownerId: "7", workspaceId: "11", projectId: "33" };
    const other = { ...context, scope: { ...context.scope, projectId: "34" } };
    try {
      directory.start("api", root); directory.draft.value!.request.path = "/parked-edit";
      directory.start("api", root);
      expect(directory.tabHasDraft(owner)).toBe(true);
      active.value = other;
      online.sessions["11"]!.projects.push({ id: "34", groupId: "22", name: "Other", myRole: "EDITOR" });
      online.execution.activate(other); online.execution.acceptDirectoryView(other, { ...blank, assets: { ...blank.assets, projectId: "34" } });
      directory.start("api", { ...root, id: "34" }); const retained = directory.draft.value!; retained.name = "Keep other project";
      directory.discardTab(owner);
      expect(directory.draftsForScope.value).toEqual([retained]);
      expect(directory.tabHasDraft({ ...owner, projectId: "34" })).toBe(true);
      active.value = context;
      expect(directory.draftsForScope.value).toEqual([]); expect(directory.tabHasDraft(owner)).toBe(false);
    } finally { online.execution.setVisible(false); }
  });
  it("returns to a saved request when the last visible draft closes after its former background request was closed", () => {
    const { online, selected, createDirectory } = setup();
    const directory = createDirectory();
    const asset = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!.collections[0]!.apis[0]!;
    const path = `33/collections/${crypto.randomUUID()}/apis/${asset.contract.id}/api.yaml`;
    const session = online.sessions["11"]!;
    session.buffers[path] = { path, kind: "api", api: asset, raw: "", problems: [], version: 1, snapshot: JSON.stringify(asset), loading: false };
    session.activeEditorPath = null;
    try {
      directory.start("api", root); const draft = directory.draft.value!;
      expect(directory.closeDraft(draft.id)).toBe(true);
      expect(directory.showingDraft.value).toBe(false);
      expect(session.activeEditorPath).toBe(path); expect(selected).toHaveBeenCalledWith(path);
    } finally { online.execution.setVisible(false); }
  });
  it("filters file identities while preserving empty containers and an API named project.yaml", () => {
    const node = (kind: OnlineTreeNodeDTO["kind"], id: string, label: string, children: OnlineTreeNodeDTO[] = []): OnlineTreeNodeDTO =>
      ({ source: "online", kind, id, label, children, key: id });
    const tree = { ...root, children: [node("file", "33/project.yaml", "project.yaml"),
      node("collection", "33/collections/c", "Orders", [node("file", "config", "collection.yaml"),
        node("folder", "empty", "Empty", [node("file", "nested-config", "folder.yaml")]),
        node("api", "33/collections/c/apis/a/api.yaml", "project.yaml")])] };
    const result = labelOnlineProjectTree(tree, null);
    expect(result.children?.map(n => n.label)).toEqual(["Orders"]);
    expect(result.children?.[0]?.children?.map(n => [n.kind, n.label])).toEqual([["folder", "Empty"], ["api", "project.yaml"]]);
    expect(result.children?.[0]?.children?.[0]?.children).toEqual([]);
    expect(tree.children[0]?.kind).toBe("file");
  });
  it("keeps the same draft after a lost connection and leaves the switch target untouched", async () => {
    const { online, active, selected, createDirectory } = setup();
    const directory = createDirectory();
    const write = vi.spyOn(online, "writeDirectory")
      .mockResolvedValueOnce({ result: { status: "unknown" }, refreshed: false, current: true })
      .mockResolvedValueOnce({ result: { status: "unknown", view: blank }, refreshed: false, current: true });
    try {
      directory.start("api", root);
      const created = directory.draft.value!;
      created.name = "First API";
      await directory.save();
      expect(created.pending?.change).toMatchObject({ kind: "create-api", apiId: created.id });
      await directory.save();
      expect(write).toHaveBeenCalledOnce();
      active.value = { ...context, ownerId: "8" };
      expect(directory.draft.value).toBeUndefined();
      expect(directory.writable.value).toBe(false);
      active.value = context;
      expect(directory.draft.value).toBe(created);
      await directory.save(true);
      expect(write.mock.calls[1]?.[0]).toEqual({ ...write.mock.calls[0]?.[0], verifyOnly: true });
      expect(directory.draft.value).toBe(created);
      expect(created.needsTarget).toBe(true);
      expect(selected).not.toHaveBeenCalled();
    } finally { online.execution.setVisible(false); }
  });

  it("retries only tree refresh after a confirmed save and remembers the exact scope", async () => {
    const { online, active, selected, createDirectory } = setup();
    const directory = createDirectory();
    const path = "collections/confirmed";
    const write = vi.spyOn(online, "writeDirectory").mockResolvedValue({ result: { status: "saved", view: blank, path, recovered: false }, refreshed: false, current: true });
    const refresh = vi.spyOn(online, "refreshTreeView").mockResolvedValue(true);
    try {
      directory.updateTree({ filter: "orders", expanded: ["module"], selected: "endpoint" });
      directory.start("collection", root);
      await directory.confirmName("Ordinary module");
      expect(write.mock.calls[0]?.[0]).toMatchObject({ expectedVersion: "0", change: { kind: "create-module", name: "Ordinary module" } });
      expect(directory.error.value).toBe("refresh-failed");
      expect(selected).not.toHaveBeenCalled();
      active.value = { ...context, scope: { ...context.scope, projectId: "34" } };
      expect(directory.tree.value.filter).toBe("");
      expect(directory.error.value).toBe("");
      active.value = context;
      expect(createDirectory().tree.value).toEqual({ filter: "orders", expanded: ["module"], selected: "endpoint" });
      await directory.refreshSaved();
      expect(write).toHaveBeenCalledOnce();
      expect(refresh).toHaveBeenCalledOnce();
      expect(selected).toHaveBeenCalledWith(`33/${path}`);
      expect(directory.error.value).toBe("");
    } finally { online.execution.setVisible(false); }
  });

  it.each(["assets", "save", "saveProject"] as const)("retains a confirmed directory version when an earlier %s response arrives late", async operation => {
    const { api, online } = setup();
    const project = ContractProjectSchema.parse({ id: crypto.randomUUID(), name: "Initial version", globals: {} });
    const view = (version: string, name: string): OnlineProjectView => ({ ...blank, project: { ...project, name }, assets: { ...blank.assets, version, contractProjectId: project.id, format: "contract-files-v1" } });
    online.execution.acceptDirectoryView(context, view("1", "Initial version"));
    const stale = view("2", "Old receipt");
    const accepted = view("3", "Directory confirmation");
    let resolveLoad!: (view: OnlineProjectView) => void;
    api.onlineExecution = async input => {
      if (input.operation === operation) return new Promise<OnlineProjectView>(resolve => { resolveLoad = resolve; });
      throw new Error("Unneeded follow-up reads");
    };
    try {
      const pending = operation === "assets" ? online.execution.load() : operation === "saveProject" ? online.execution.saveProject(project) :
        online.execution.save({ expectedVersion: "1", contractProjectId: project.id, format: "contract-files-v1", changes: [], deletes: [] });
      expect(online.execution.acceptDirectoryView(context, accepted)).toBe(true);
      resolveLoad(stale);
      await pending;
      expect(online.execution.view?.assets.version).toBe("3");
      expect(online.execution.project?.name).toBe("Directory confirmation");
      online.execution.project!.name = "Same-version local edit";
      expect(online.execution.acceptDirectoryView(context, accepted)).toBe(true);
      expect(online.execution.project?.name).toBe("Same-version local edit");
    } finally { online.execution.setVisible(false); }
  });

  it("scopes refusal references to the confirmed directory action, including late replies after leaving", async () => {
    const { online, createDirectory, selected } = setup();
    const directory = createDirectory(), collectionId = crypto.randomUUID();
    const project = ContractProjectSchema.parse({ id: crypto.randomUUID(), name: "Project", globals: {}, collections: [{ id: collectionId, name: "模块" }] });
    const loaded: OnlineProjectView = { ...blank, project, assets: { ...blank.assets, format: "contract-files-v1", contractProjectId: project.id, version: "1" } };
    online.execution.acceptDirectoryView(context, loaded);
    const module: OnlineTreeNodeDTO = { source: "online", kind: "collection", id: `33/collections/${collectionId}`, key: "module", label: "模块" };
    const references = [{ kind: "workflow" as const, id: crypto.randomUUID(), name: "Flow" },
      { kind: "stress-plan" as const, id: crypto.randomUUID(), name: "Load" }];
    const write = vi.spyOn(online, "writeDirectory").mockResolvedValue({ result: { status: "referenced", view: loaded, references }, current: true, refreshed: false });
    try {
      directory.start("api", root);
      const draft = directory.draft.value!;
      draft.name = "keep unsaved";
      directory.start("delete", module);
      await directory.confirmName(null);
      expect(directory.error.value).toBe("referenced");
      expect(directory.references.value).toEqual(references);
      directory.dismissReferences();
      expect(directory.error.value).toBe("");
      expect(directory.references.value).toEqual([]);
      directory.start("delete", module);
      const pending = directory.confirmName(null);
      directory.dismissReferences();
      await pending;
      expect(directory.references.value).toEqual([]);
      expect(directory.error.value).toBe("");
      expect(write).toHaveBeenCalledTimes(2);
      expect(directory.draft.value).toBe(draft);
      expect(draft.name).toBe("keep unsaved");
      expect(selected).not.toHaveBeenCalled();
    } finally { online.execution.setVisible(false); }
  });

  it("XR-09 uses the original delete confirmation for recovered receipts and protects hidden input and replacement tabs", async () => {
    const { online, createDirectory } = setup();
    const directory = createDirectory();
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const collection = project.collections[0]!;
    const api = collection.apis[0]!;
    api.contract.request = { protocol:"http", method:"GET", path:"/", baseUrl:"", query:[], headers:[],
      pathParams:[], cookies:[], auth:{kind:"none"}, body:{kind:"none"} };
    const loaded: OnlineProjectView = { ...blank, project, assets: { ...blank.assets, format:"contract-files-v1", contractProjectId:project.id, version:"1" } };
    online.execution.acceptDirectoryView(context, loaded);
    const module: OnlineTreeNodeDTO = { source:"online", kind:"collection", id:`33/collections/${collection.id}`, key:"module", label:"Module" };
    const session = online.sessions["11"]!;
    const open = (path: string) => {
      session.buffers[path] = { kind:"api", path, api:structuredClone(api), snapshot:JSON.stringify(api), raw:"", problems:[], version:1, loading:false };
      return session.buffers[path]!;
    };
    const first = open(module.id + "/apis/" + api.contract.id + "/api.yaml");
    const replaced = open(module.id + "/apis/replaced/api.yaml");
    const unchanged = open(module.id + "/folders/nested/apis/unchanged/api.yaml");
    const unrelated = open("34/collections/" + collection.id + "/apis/other/api.yaml");
    session.activeEditorPath = first.path;
    const gone = { ...loaded, project:{ ...project, collections:[] }, assets:{ ...loaded.assets, version:"2" } };
    const write = vi.spyOn(online, "writeDirectory").mockResolvedValueOnce({ result:{status:"unknown"}, current:true, refreshed:false })
      .mockResolvedValueOnce({result:{status:"saved", recovered:true, path:"", view:gone}, current:false, refreshed:true});
    try {
      directory.start("delete", module);
      await directory.confirmName(null);
      expect(directory.structurePending.value).toBe(true);
      const request = first.api!.contract.request;
      if (request.protocol !== "http") throw Error("HTTP fixture required");
      request.body = editBodyKind(request.body, "json");
      if (request.body.kind !== "json") throw Error("JSON fixture required");
      request.body.content = '{"later":true}';
      request.body = editBodyKind(request.body, "none");
      expect(JSON.stringify(first.api)).toBe(first.snapshot);
      const next = open(replaced.path!);
      next.controlDrafts = { "responses.example": { value:"[", error:"Invalid JSON" } };
      await directory.reconcileStructure();
      expect(write.mock.calls[1]?.[0]).toMatchObject({ verifyOnly:true });
      expect(directory.structurePending.value).toBe(false);
      expect(online.editorRemoved).toBe(true);
      expect(online.canEdit(first.path)).toBe(false);
      expect(editBodyKind(request.body, "json")).toMatchObject({ content:'{"later":true}' });
      expect(session.buffers[replaced.path!]).toBe(next);
      expect(next.removed).toBe(true);
      expect(session.buffers[unchanged.path!]).toBeUndefined();
      expect(session.buffers[unrelated.path!]).toBe(unrelated);
      expect(unrelated.removed).toBeUndefined();
    } finally { online.execution.setVisible(false); }
  });

  it("captures the exact container for folder creation and requires a fresh deletion confirmation after a version conflict", async () => {
    const { online, createDirectory } = setup();
    const directory = createDirectory();
    const collectionId = crypto.randomUUID(), folderId = crypto.randomUUID();
    const project = ContractProjectSchema.parse({ id: crypto.randomUUID(), name: "Project", globals: {}, collections: [{ id: collectionId, name: "模块" }] });
    const loaded: OnlineProjectView = { ...blank, project, assets: { ...blank.assets, format: "contract-files-v1", contractProjectId: project.id, version: "1" } };
    online.execution.acceptDirectoryView(context, loaded);
    const folder: OnlineTreeNodeDTO = { source: "online", kind: "folder", id: `33/collections/${collectionId}/folders/${folderId}`, key: "folder", label: "文件夹" };
    const write = vi.spyOn(online, "writeDirectory").mockResolvedValueOnce({ result: { status: "unknown" }, refreshed: false, current: true })
      .mockResolvedValueOnce({ result: { status: "unknown", view: loaded }, refreshed: false, current: true });
    try {
      directory.start("folder", folder);
      expect(write).not.toHaveBeenCalled();
      await directory.confirmName("子目录");
      expect(write.mock.calls[0]?.[0].change).toMatchObject({ kind: "create-folder", collectionId, folderIds: [folderId], name: "子目录" });
      await directory.reconcileStructure();
      expect(write.mock.calls[1]?.[0]).toMatchObject({ verifyOnly: true });
      // Resolve the non-destructive intent before starting an unrelated action.
      write.mockResolvedValueOnce({ result: { status: "saved", view: loaded, path: `collections/${collectionId}`, recovered: true }, refreshed: true, current: true });
      await directory.reconcileStructure(true);
      write.mockResolvedValueOnce({ result: { status: "version-conflict", view: loaded }, refreshed: false, current: true });
      directory.start("delete", folder);
      expect(directory.dialog.value?.action).toBe("delete");
      await directory.confirmName(null);
      expect(write.mock.calls.at(-1)?.[0].change).toEqual({ kind: "delete-node", target: { kind: "folder", collectionId, folderIds: [folderId] } });
      expect(directory.structurePending.value).toBe(false);
      expect(directory.structureReadyToRetry.value).toBe(false);
      const attempts = write.mock.calls.length;
      await directory.reconcileStructure(true);
      expect(write).toHaveBeenCalledTimes(attempts);
      online.sessions["11"]!.projects[0]!.myRole = "VIEWER";
      directory.start("delete", folder);
      expect(directory.dialog.value).toBeUndefined();
    } finally { online.execution.setVisible(false); }
  });
});

it("pins the confirmed default after recovery even while an older view remains active",async()=>{
 const {online,createDirectory}=setup(), directory=createDirectory();
 const {createDefaultCollectionId}=await import("@apitern/core");
 const id=crypto.randomUUID(), def=createDefaultCollectionId(id);
 online.execution.saved=JSON.stringify({id,collections:[{id:def}]});
 directory.start("api",root);
 expect(directory.draft.value?.target).toEqual({kind:"project-default",expectedCollectionId:def});
});

it("keeps personal directory sorting separate across accounts, hosts, roots and projects in one profile", async () => {
  const { active, createDirectory } = setup();
  const { i18n } = createI18nInstance();
  const localRoot = shallowRef("");
  const localProject = shallowRef(context.scope);
  const wrapper = mount(defineComponent({
    setup() {
      const directory = createDirectory();
      const tools: DirectoryBridge = {
        id: root.id, revision: "1",
        get scope() {
          return localRoot.value ? projectSessionKey(localRoot.value, localProject.value) : directory.key.value;
        },
        inspect: vi.fn(), apply: vi.fn(), seed: vi.fn(), draft: vi.fn(),
      };
      const { sort, changeSort } = useDirectoryTools({ tools }, () => root, () => false);
      return { sort, changeSort };
    },
    template: "<span>{{ sort }}</span>",
  }), { global: { plugins: [i18n] } });
  const check = async (expected: string) => {
    await nextTick();
    expect(wrapper.text()).toBe(expected);
  };
  try {
    await check("manual");
    wrapper.vm.changeSort("desc");
    active.value = { ...context, ownerId: "8" };
    await check("manual");
    wrapper.vm.changeSort("asc");
    active.value = { ...context, serverId: "https://other.test/api/v1" };
    await check("manual");
    active.value = context;
    await check("desc");
    localRoot.value = "/work-a";
    await check("manual");
    wrapper.vm.changeSort("asc");
    localRoot.value = "/work-b";
    await check("manual");
    localRoot.value = "/work-a";
    localProject.value = { ...context.scope, projectId: "34" };
    await check("manual");
    localProject.value = context.scope;
    await check("asc");
    localRoot.value = "";
    await check("desc");
    wrapper.vm.changeSort("manual");
    active.value = { ...context, ownerId: "8" };
    await check("asc");
    active.value = context;
    await check("manual");
  } finally {
    wrapper.unmount();
    localStorage.clear();
  }
});
