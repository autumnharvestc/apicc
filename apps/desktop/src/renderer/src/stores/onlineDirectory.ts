import { duplicateAsset,detachedCopy } from "../../../shared/directoryChange.js";
import { addressError } from "../lib/requestAddress.js";
import { assetBodyRevision, hasAlternateBody, carryRequestBodyDrafts } from "../lib/requestBody.js";
import { computed, reactive, ref, shallowReactive, shallowRef, watch, type ComputedRef } from "vue";
import type { ApiRequest, ContractProject, ResponseBinding } from "@apitern/core";
import { isDefaultCollectionId } from "@apitern/core/schema";
import { z } from "zod";
import { OnlineDirectoryNodeTargetSchema, OnlineDirectoryWriteSchema, OnlineExecutionContextSchema } from "../../../shared/online/execution.js";
import type { OnlineDirectoryChange, OnlineDirectoryTarget, OnlineDirectoryWrite, OnlineExecutionContext } from "../../../shared/online/execution.js";
import type { OnlineTreeNodeDTO } from "../../../shared/tree-dto.js";
import type { createOnlineStore, OnlineEditorBuffer } from "./online.js";
import { isOnlineDirectoryBlank, onlineContainerTarget } from "../onlineDirectory.js";
import { hasInactiveProtocolEdits, inactiveBodyRevision, invalidApiControlDrafts, type ProtocolDraftOwner } from "./assetDrafts.js";

function deleteRevision(buffer: OnlineEditorBuffer) {
  return JSON.stringify([buffer.api, buffer.controlDrafts, buffer.inactiveProtocols, buffer.debugParameters,
    buffer.debugSettings, buffer.api && assetBodyRevision(buffer.api), inactiveBodyRevision(buffer)]);
}

type Draft = ProtocolDraftOwner & {
  copy?: import("@apitern/core").ApiAsset;
  copySourceId?:string;
  copyFromDraft?:boolean;
  includeCopiedCases?:boolean;
  parameters?: Record<string,string>; settings?: import("@apitern/core").RequestSettingsOverride;
  id: string; name: string; request: ApiRequest; responses: ResponseBinding[]; expectedVersion: string; expectedContractProjectId: string | null;
  initialProjectId: string; caseId: string; defaultNonce: string; target: OnlineDirectoryTarget | null;
  pending: OnlineDirectoryWrite | null; busy: boolean; error: string; needsTarget: boolean;
  readonly dirty: boolean;
  controlDrafts?: Record<string, { value: string; error: string }>;
};

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const scopeKey = (context: OnlineExecutionContext | null) => context ? JSON.stringify(context) : "";
const emptyRequest = (): ApiRequest => ({ protocol: "http", method: "GET", baseUrl: "", path: "/", pathParams: [], query: [], headers: [], cookies: [], auth: { kind: "none" }, body: { kind: "none" } });
const blankRequest = JSON.stringify(emptyRequest());
function createDraft(fields: Omit<Draft, "dirty">): Draft {
  const initialTarget = JSON.stringify(fields.target);
  const value: Draft = { ...fields,
    get dirty() {
      return this.busy || !!this.pending || Object.keys(this.parameters ?? {}).length > 0 || Object.keys(this.settings ?? {}).length > 0
        || !!this.name.trim() || this.responses.length > 0 || Object.keys(this.controlDrafts ?? {}).length > 0
        || JSON.stringify(this.target) !== initialTarget || JSON.stringify(this.request) !== blankRequest
        || hasAlternateBody(this.request) || hasInactiveProtocolEdits(this);
    } };
  return reactive(value as object) as Draft;
}
const TREE_STORAGE_KEY = "apicc.onlineDirectory";
const treeSchema = z.object({ filter: z.string(), expanded: z.array(z.string()), selected: z.string() });
type TreeState = z.infer<typeof treeSchema>;
type TabScope = { workspaceId: string; projectId: string; baseUrl?: string; ownerId?: string };

function rememberedTrees(storage: Storage) {
  const result = new Map<string, TreeState>();
  try {
    const entries = z.array(z.tuple([OnlineExecutionContextSchema, treeSchema])).parse(JSON.parse(storage.getItem(TREE_STORAGE_KEY) ?? "[]"));
    for (const [context, tree] of entries) result.set(scopeKey(context), tree);
  } catch { /* Directory preferences are optional. */ }
  return result;
}

export function useOnlineDirectory(online: ReturnType<typeof createOnlineStore>, context: ComputedRef<OnlineExecutionContext | null>, root: ComputedRef<OnlineTreeNodeDTO | null>, selectSaved: (path: string) => void, storage = localStorage) {
  const key = computed(() => scopeKey(context.value));
  const drafts = shallowReactive(new Map<string, Map<string, Draft>>());
  const activeDraftIds = shallowReactive(new Map<string, string>());
  const draftVisibility = reactive(new Set<string>());
  const pendingStructure = shallowReactive(new Map<string, OnlineDirectoryWrite>());
  const writingStructure = shallowReactive(new Map<string, symbol>());
  // A verification receipt must carry the original consent, even after returning to this project.
  const deleteReviews = new WeakMap<OnlineDirectoryWrite, ReturnType<typeof captureDeletion>>();
  const trees = reactive(rememberedTrees(storage));
  const savedPaths = new Map<string, string>();
  const draftsForScope = computed(() => [...(drafts.get(key.value)?.values() ?? [])]);
  const draft = computed(() => drafts.get(key.value)?.get(activeDraftIds.get(key.value) ?? ""));
  const showingDraft = computed(() => !!draft.value && draftVisibility.has(key.value));
  function showDraft() { if (draft.value) draftVisibility.add(key.value); }
  function hideDraft() { draftVisibility.delete(key.value); }
  function activateDraft(id: string, owner = key.value): boolean {
    if (owner !== key.value || !drafts.get(owner)?.has(id)) return false;
    activeDraftIds.set(owner, id); draftVisibility.add(owner); return true;
  }
  function removeDraft(id: string, owner: string) {
    const group = drafts.get(owner);
    if (!group?.has(id)) return;
    const ids = [...group.keys()], index = ids.indexOf(id);
    group.delete(id);
    if (!group.size) { drafts.delete(owner); activeDraftIds.delete(owner); draftVisibility.delete(owner); }
    else if (activeDraftIds.get(owner) === id) activeDraftIds.set(owner, ids[index + 1] ?? ids[index - 1]!);
  }
  function closeDraft(id: string, owner = key.value): boolean {
    const current = drafts.get(owner)?.get(id);
    if (owner !== key.value || !current || current.busy || current.pending) return false;
    const foreground = activeDraftIds.get(owner) === id && draftVisibility.has(owner);
    removeDraft(id, owner);
    const currentContext = context.value;
    if (foreground && !draft.value && currentContext) {
      const session = online.sessions[currentContext.scope.workspaceId];
      if (session && (!session.ownerId || session.ownerId === currentContext.ownerId)
        && (!session.baseUrl || `${session.baseUrl.replace(/\/$/, "")}/api/v1` === currentContext.serverId)) {
        const available = (path: string | null): path is string => !!path && path.startsWith(`${currentContext.scope.projectId}/`)
          && session.buffers[path]?.kind === "api" && !!session.buffers[path]?.api;
        const previous = available(session.activeEditorPath) ? session.activeEditorPath : Object.keys(session.buffers).reverse().find(available);
        if (previous) { session.activeEditorPath = previous; selectSaved(previous); }
      }
    }
    return true;
  }
  const tree = computed(() => trees.get(key.value) ?? { filter: "", expanded: [], selected: "" });
  const writable = computed(() => !!root.value && !!key.value && key.value === scopeKey(online.execution.context) && online.canWriteDirectory(context.value)
    && !online.execution.busy && !!online.execution.view && (!!online.execution.view.project || isOnlineDirectoryBlank(online.execution.view)));
  const dialog = shallowRef<{ key: string; action: "collection" | "folder" | "rename" | "delete"; node: OnlineTreeNodeDTO; version: string; contractProjectId: string | null }>();
  const error = ref("");
  const references = ref<Array<{ kind: "workflow" | "suite" | "stress-plan"; id: string; name: string }>>([]);
  let referenceTurn = 0;
  function dismissReferences() {
    referenceTurn++;
    references.value = [];
    if (error.value === "referenced") error.value = "";
  }
  let navigation = 0;
  watch(key, () => {
    navigation += 1;
    dialog.value = undefined;
    references.value = [];
    error.value = pendingStructure.has(key.value) ? "unknown" : savedPaths.has(key.value) ? "refresh-failed" : "";
  }, { flush: "sync" });
  const structurePending = computed(() => pendingStructure.has(key.value));

  function updateTree(change: Partial<TreeState>) {
    if (!key.value) return;
    trees.set(key.value, { ...tree.value, ...change });
    try { storage.setItem(TREE_STORAGE_KEY, JSON.stringify([...trees].map(([scope, state]) => [JSON.parse(scope), state]))); }
    catch { /* Keep the in-memory preferences when storage is inaccessible. */ }
  }

  function defaultTarget(project: ContractProject | null | undefined): OnlineDirectoryTarget | null {
    const matches = project?.collections.filter(row => isDefaultCollectionId(project.id, row.id)) ?? [];
    return matches.length > 1 ? null : { kind: "project-default", expectedCollectionId: matches[0]?.id ?? null };
  }

  function start(action: string, node: OnlineTreeNodeDTO, copy?:import("@apitern/core").ApiAsset,copySourceId?:string,includeCopiedCases=false,copyFromDraft=false) {
    const view = online.execution.view;
    if (!writable.value || !context.value || !view || !key.value) return;
    if (pendingStructure.has(key.value) || writingStructure.has(key.value)) { error.value = "unknown"; return; }
    dismissReferences();
    if (action === "collection" || action === "folder" || action === "rename" || action === "delete") {
      if (action === "folder" && !onlineContainerTarget(node, context.value.scope.projectId)) return;
      if ((action === "rename" || action === "delete") && !nodeTarget(node, context.value.scope.projectId)) return;
      dialog.value = { key: key.value, action, node, version: view.assets.version, contractProjectId: view.assets.contractProjectId };
      return;
    }
    if (action !== "api") return;
    const fallback = defaultTarget(online.execution.confirmedProject());
    const target = node.kind === "project" || (node.kind === "collection" && node.isDefault && fallback)
      ? fallback : onlineContainerTarget(node, context.value.scope.projectId);
    const initial = createDraft({ copy,copySourceId,includeCopiedCases,copyFromDraft,id: copy?.contract.id??crypto.randomUUID(), name: copy?.contract.metadata.name??"", request: copy?.contract.request??emptyRequest(), responses: copy?.contract.responses??[], target,
      expectedVersion: view.assets.version, expectedContractProjectId: view.assets.contractProjectId,
      initialProjectId: crypto.randomUUID(), caseId: copy?.cases[0]?.id??crypto.randomUUID(), defaultNonce: crypto.randomUUID(),
      pending: null, busy: false, error: "", needsTarget: !target, controlDrafts: {}, protocolBaseline: blankRequest });
    let group = drafts.get(key.value);
    if (!group) { group = shallowReactive(new Map<string, Draft>()); drafts.set(key.value, group); }
    group.set(initial.id, initial);
    activateDraft(initial.id);
  }

  function makeInput(change: OnlineDirectoryChange, version: string, projectId: string | null, initialProjectId: string): OnlineDirectoryWrite | null {
    if (!context.value || !root.value) return null;
    return { operation: "directoryWrite", context: plain(context.value), projectName: root.value.label,
      expectedVersion: version, expectedContractProjectId: projectId, initialProjectId, change: plain(change) };
  }

  async function confirmName(value: string | null) {
    const entered = dialog.value;
    const view = online.execution.view;
    if (!entered || entered.key !== key.value || entered.action !== "delete" && !value?.trim() || !writable.value || !view || !context.value) return;
    const target = onlineContainerTarget(entered.node, context.value.scope.projectId);
    const selected = nodeTarget(entered.node, context.value.scope.projectId);
    let change: OnlineDirectoryChange;
    if (entered.action === "collection") change = { kind: "create-module", collectionId: crypto.randomUUID(), name: value!.trim() };
    else if (entered.action === "folder") {
      if (!target) return;
      change = { kind: "create-folder", collectionId: target.collectionId, folderIds: [...target.folderIds], folderId: crypto.randomUUID(), name: value!.trim() };
    } else {
      if (!selected) return;
      change = entered.action === "delete" ? { kind: "delete-node", target: selected } : { kind: "rename-node", target: selected, name: value!.trim() };
    }
    const input = OnlineDirectoryWriteSchema.safeParse(makeInput(change, entered.version, entered.contractProjectId, crypto.randomUUID()));
    if (!input.success) { error.value = "invalid"; return; }
    dialog.value = undefined;
    if (change.kind === "delete-node") {
      if (view.assets.version !== entered.version || view.assets.contractProjectId !== entered.contractProjectId) {
        error.value = "version-conflict";
        return;
      }
      deleteReviews.set(input.data, captureDeletion(input.data));
    }
    await submitStructure(input.data);
  }

  async function submitStructure(input: OnlineDirectoryWrite, verifyOnly = false) {
    const owner = scopeKey(input.context);
    if (key.value !== owner || writingStructure.has(owner) || !writable.value) return;
    const turn = navigation;
    const referenceOwner = referenceTurn;
    const attempt = Symbol();
    writingStructure.set(owner, attempt);
    error.value = "";
    try {
      const reply = await online.writeDirectory(verifyOnly ? { ...input, verifyOnly: true } : input);
      if (writingStructure.get(owner) !== attempt) return;
      const { result } = reply;
      if (result.status === "unknown" && !result.view) pendingStructure.set(owner, input);
      else pendingStructure.delete(owner);
      if ((result.status === "unknown" || result.status === "version-conflict") && input.change.kind !== "delete-node") {
        if (result.view) pendingStructure.set(owner, { ...input, expectedVersion: result.view.assets.version,
          expectedContractProjectId: result.view.assets.contractProjectId });
      }
      if (result.status === "saved" && input.change.kind === "delete-node") forgetDeletedBuffers(input);
      if (turn !== navigation || !reply.current) {
        if (result.status === "saved" && !reply.refreshed) rememberSaved(owner, fullPath(input.context, result.path));
        return;
      }
      if (result.status === "saved") {
        online.refreshAppliedProjectTree();
        if (input.change.kind === "delete-node" && reply.refreshed && online.editorPath && !online.editorRemoved) return;
        showSaved(owner, fullPath(input.context, result.path), reply.refreshed);
      } else if (result.status === "unknown" || result.status === "version-conflict") {
        error.value = result.status === "unknown" && result.view ? "no-save-observed" : result.status;
      } else {
        if (result.status === "referenced" && referenceOwner !== referenceTurn) return;
        error.value = result.status;
        references.value = result.status === "referenced" ? result.references : [];
      }
    } catch (cause) {
      if (writingStructure.get(owner) !== attempt) return;
      const reason = directoryError(cause);
      if (verifyOnly || reason === "unknown") pendingStructure.set(owner, input);
      if (turn === navigation) error.value = reason;
    } finally { if (writingStructure.get(owner) === attempt) writingStructure.delete(owner); }
  }

  function showSaved(owner: string, path: string, refreshed: boolean) {
    if (refreshed) selectSaved(path);
    else rememberSaved(owner, path);
  }

  function rememberSaved(owner: string, path: string) {
    savedPaths.set(owner, path);
    if (owner === key.value) error.value = "refresh-failed";
  }

  async function refreshSaved() {
    const owner = key.value;
    const turn = navigation;
    const path = savedPaths.get(owner);
    if (!path || !(await online.refreshTreeView())) return;
    if (turn !== navigation || savedPaths.get(owner) !== path) return;
    savedPaths.delete(owner);
    error.value = "";
    selectSaved(path);
  }

  const structureReadyToRetry = computed(() => structurePending.value && !writingStructure.has(key.value)
    && (error.value === "version-conflict" || error.value === "no-save-observed"));
  async function reconcileStructure(retry = false) {
    const current = pendingStructure.get(key.value);
    if (!current || (retry && !structureReadyToRetry.value)) return;
    await submitStructure(current, !retry);
  }

  async function save(verifyOnly = false) {
    const owner = key.value;
    const current = draft.value;
    if (!owner || !current || current.busy || !writable.value) return;
    if (!current.pending && (addressError(current.request) || invalidApiControlDrafts(current, current.request.protocol))) { current.error = "invalid"; return; }
    const submitted = current.pending ?? (current.target && current.name.trim() ? makeInput({ kind: "create-api", apiId: current.id, caseId: current.caseId,
      ...(current.copy?{copy:current.includeCopiedCases?current.copy:detachedCopy(current.copy),copySourceId:current.copySourceId}:{}),defaultNonce: current.defaultNonce, target: current.target, name: current.name.trim(), request: current.request, responses: current.responses },
      current.expectedVersion, current.expectedContractProjectId, current.initialProjectId) : null);
    if (!submitted || (verifyOnly !== !!current.pending)) return;
    const parsed = OnlineDirectoryWriteSchema.safeParse(submitted);
    if (!parsed.success) { current.error = "invalid"; return; }
    const input = parsed.data;
    const turn = navigation;
    current.busy = true;
    current.error = "";
    try {
      const reply = await online.writeDirectory(verifyOnly ? { ...input, verifyOnly: true } : input);
      if (drafts.get(owner)?.get(current.id) !== current) return;
      const result = reply.result;
      if (result.status === "saved") {
        const foreground = activeDraftIds.get(owner) === current.id && draftVisibility.has(owner);
        const preserveHidden = (turn !== navigation || !reply.current) && (hasAlternateBody(current.request) || hasInactiveProtocolEdits(current)
          || Object.keys(current.controlDrafts ?? {}).length > 0 || Object.keys(current.parameters ?? {}).length > 0
          || Object.keys(current.settings ?? {}).length > 0);
        if (preserveHidden) {
          // The saved buffer belongs to another project. Keep local-only state
          // in the original tab group without reusing the confirmed write IDs.
          const template=current.copy?duplicateAsset(current.copy,true):undefined;
          const copy = createDraft({ ...plain(current), request:current.request, inactiveProtocols:current.inactiveProtocols,
            copy:template, id: template?.contract.id??crypto.randomUUID(), caseId: template?.cases[0]?.id??crypto.randomUUID(),
            initialProjectId: crypto.randomUUID(), defaultNonce: crypto.randomUUID(), pending: null, busy: false,
            expectedVersion: result.view.assets.version, expectedContractProjectId: result.view.assets.contractProjectId,
            target: null, needsTarget: true, error: "saved-copy" });
          drafts.get(owner)!.set(copy.id, copy);
          if (activeDraftIds.get(owner) === current.id) activeDraftIds.set(owner, copy.id);
        }
        if (foreground && !preserveHidden) draftVisibility.delete(owner);
        removeDraft(current.id, owner);
        if (turn !== navigation || !reply.current) {
          if (!reply.refreshed) rememberSaved(owner, `${input.context.scope.projectId}/${result.path}`);
          return;
        }
        const session = online.sessions[input.context.scope.workspaceId];
        const previousEditor = session?.activeEditorPath ?? null;
        online.openCreatedDirectoryApi(input.context, result.path);
        const created = session?.buffers[fullPath(input.context, result.path)];
        if (created?.api?.contract.id === current.id) {
          if (hasAlternateBody(current.request)) carryRequestBodyDrafts(current.request, created.api.contract.request);
          created.debugDraftId = current.id;
          created.debugSettings = current.settings;
          created.debugParameters = current.parameters;
        }
        if (created?.api?.contract.id === current.id && current.inactiveProtocols) {
          created.inactiveProtocols = current.inactiveProtocols;
          created.controlDrafts = current.controlDrafts;
        }
        if (!foreground && session) session.activeEditorPath = previousEditor;
        if (foreground) showSaved(owner, `${input.context.scope.projectId}/${result.path}`, reply.refreshed);
        else if (!reply.refreshed) rememberSaved(owner, `${input.context.scope.projectId}/${result.path}`);
        return;
      }
      current.error = result.status;
      if (result.status === "unknown" && !result.view) current.pending = input;
      else {
        current.pending = null;
        if (result.view && (result.status === "version-conflict" || result.status === "unknown" || result.status === "target-missing")) {
          current.expectedVersion = result.view.assets.version;
          current.expectedContractProjectId = result.view.assets.contractProjectId;
          current.target = null;
          current.needsTarget = true;
        }
      }
    } catch (cause) {
      if (drafts.get(owner)?.get(current.id) !== current) return;
      current.error = directoryError(cause);
      if (verifyOnly || current.error === "unknown") current.pending = input;
    } finally { current.busy = false; }
  }

  const dirty = computed(() => pendingStructure.size > 0 || writingStructure.size > 0 || [...drafts.values()].some(group => [...group.values()].some(item => item.dirty)));
  function tabScopeMatches(key: string, target: TabScope) {
    const stored = JSON.parse(key) as OnlineExecutionContext;
    return !!target.baseUrl && stored.serverId === `${target.baseUrl.replace(/\/$/, "")}/api/v1`
      && (!target.ownerId || stored.ownerId === target.ownerId)
      && stored.scope.workspaceId === target.workspaceId && stored.scope.projectId === target.projectId;
  }
  function tabHasDraft(target: TabScope) {
    return [...drafts].some(([key, group]) => tabScopeMatches(key, target) && [...group.values()].some(item => item.dirty))
      || [...pendingStructure.keys(), ...writingStructure.keys()].some(key => tabScopeMatches(key, target));
  }
  function tabHasUnresolvedWrite(target: TabScope) {
    return [...drafts].some(([key, group]) => tabScopeMatches(key, target) && [...group.values()].some(item => item.busy || item.pending))
      || [...writingStructure.keys()].some(key => tabScopeMatches(key, target));
  }
  function discardTab(target: TabScope) {
    if (tabHasUnresolvedWrite(target)) return;
    for (const key of drafts.keys()) if (tabScopeMatches(key, target)) { drafts.delete(key); activeDraftIds.delete(key); draftVisibility.delete(key); }
    for (const key of pendingStructure.keys()) if (tabScopeMatches(key, target)) pendingStructure.delete(key);
    for (const key of writingStructure.keys()) if (tabScopeMatches(key, target)) writingStructure.delete(key);
    for (const key of savedPaths.keys()) if (tabScopeMatches(key, target)) savedPaths.delete(key);
  }
  return { key, draft, draftsForScope, activateDraft, closeDraft, showingDraft, showDraft, hideDraft, tree, writable, dialog, error, references, dirty, structurePending, structureReadyToRetry, tabHasDraft, discardTab,
    tabHasUnresolvedWrite, updateTree, start, confirmName, reconcileStructure, refreshSaved, save, dismissReferences };

  function captureDeletion(input: OnlineDirectoryWrite) {
    if (input.change.kind !== "delete-node") return;
    const session = online.sessions[input.context.scope.workspaceId];
    if (!session || session.ownerId && session.ownerId !== input.context.ownerId
      || session.baseUrl && `${session.baseUrl.replace(/\/$/, "")}/api/v1` !== input.context.serverId) return;
    const target = input.change.target;
    const relative = `collections/${target.collectionId}` + (target.kind === "collection" ? "" : target.folderIds.map(id => `/folders/${id}`).join(""))
      + (target.kind === "api" ? `/apis/${target.apiId}` : "");
    const prefix = `${input.context.scope.projectId}/${relative}/`;
    const slots = new Map<string, { buffer: OnlineEditorBuffer; revision: string }>();
    for (const [path, buffer] of Object.entries(session.buffers)) {
      if (path.startsWith(prefix)) slots.set(path, { buffer, revision: deleteRevision(buffer) });
    }
    return { prefix, slots, owner: session.buffers };
  }

  function forgetDeletedBuffers(input: OnlineDirectoryWrite) {
    const review = deleteReviews.get(input), session = online.sessions[input.context.scope.workspaceId];
    if (!review || !session || review.owner !== session.buffers || session.ownerId && session.ownerId !== input.context.ownerId
      || session.baseUrl && `${session.baseUrl.replace(/\/$/, "")}/api/v1` !== input.context.serverId) return;
    for (const [path, buffer] of Object.entries(session.buffers)) {
      if (!path.startsWith(review.prefix)) continue;
      const previous = review.slots.get(path);
      if (buffer.api && (previous?.buffer !== buffer || previous.revision !== deleteRevision(buffer))) {
        buffer.removed = true;
        continue;
      }
      delete session.buffers[path];
      if (session.activeEditorPath === path) session.activeEditorPath = null;
    }
  }
}

function fullPath(context: OnlineExecutionContext, path: string) { return context.scope.projectId + (path ? `/${path}` : ""); }
function nodeTarget(node: OnlineTreeNodeDTO, projectId: string) {
  if (node.kind === "collection" || node.kind === "folder") {
    const target = onlineContainerTarget(node, projectId);
    if (!target) return null;
    const parsed = OnlineDirectoryNodeTargetSchema.safeParse(node.kind === "collection" ? { kind: "collection", collectionId: target.collectionId }
      : { kind: "folder", collectionId: target.collectionId, folderIds: target.folderIds });
    return parsed.success ? parsed.data : null;
  }
  if (node.kind !== "api") return null;
  const match = /^(.*)\/apis\/([^/]+)\/api\.yaml$/.exec(node.id);
  if (!match) return null;
  const parent = onlineContainerTarget({ ...node, kind: "folder", id: match[1]! }, projectId);
  const parsed = OnlineDirectoryNodeTargetSchema.safeParse(parent && { kind: "api", collectionId: parent.collectionId, folderIds: parent.folderIds, apiId: match[2] });
  return parsed.success ? parsed.data : null;
}

function directoryError(cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (message.includes("forbidden") || message.includes("unauthorized")) return "forbidden";
  if (message.includes("invalid_project_assets")) return "invalid";
  return "unknown";
}
