import { carryBodyDrafts, finishBodyEdit, hasAlternateBody, hasAssetBodyEdits, assetBodyRevision, requestRevision } from "../lib/requestBody.js";
import { rebaseDraftFields } from "./onlineAssetBaseline.js";
import { apiConflictReview, type DraftReview } from "./apiConflictReview.js";
import { sameDiskValue } from "./diskDrafts.js";
import { contractPreview, type ContractPreview } from "../../../shared/contractPreview.js";
import { formatRequestAddress as requestUrl, validateRequestAddress } from "@apitern/core/request/address";
import { createPinia, defineStore } from "pinia";
import type { ApiAsset, ApiRequest, ParameterBinding } from "@apitern/core";
import type { ApiccApi, WorkspaceRefreshResult } from "../../../shared/types.js";
import type { CaseDraftDeletion } from "../../../shared/types.js";
import type { DebugFieldState, DebugInvocation } from "@apitern/core";
import type { ApiLocator, EnvironmentLocator, ProjectLocator } from "../../../shared/locations.js";
import type { RequestTab } from "./requestTabs.js";
import { apiSessionKey, projectSessionKey, type LocalWorkspaceContext } from "./localIdentity.js";
import { currentDiskRead, diskApi, diskProject } from "./diskDrafts.js";
import { hasInactiveProtocolEdits, hasAssetControlDrafts, type AssetControlDraftOwner, type ProtocolDraftOwner } from "./assetDrafts.js";
import { caseUnit, reconcileEditorSession, restoreEditorDiskUnit, type EditorDiskConflict, type EditorUnit, type ExtraEditorDrafts } from "./editorDiskRefresh.js";

export interface EditorSession {
  root: string;
  locator: ApiLocator;
  api: ApiAsset;
  sourceApiRevision: string;
  sourceProjectRevision: string;
  envs: Array<{ id: string; name: string; locator: EnvironmentLocator }>;
  snapshot: string;
  protocolDrafts: ProtocolDraftOwner;
  generation: number;
  diskEpoch?: number;
  diskConflicts?: Partial<Record<EditorUnit, EditorDiskConflict>>;
  caseJsonDrafts?: Map<EditorUnit, Map<string, string>>;
}

export interface FreeRequestSession extends AssetControlDraftOwner {
  copy?:ApiAsset;
  copySourceId?:string;
  copyFromDraft?:boolean;
  includeCopiedCases?:boolean;
  tabId: string;
  root: string;
  project: ProjectLocator;
  draftId: string;
  request: ApiRequest;
  protocolDrafts: ProtocolDraftOwner;
  sourceProjectRevision: string;
  draftRevision: number;
  envs: Array<{ id: string; name: string; locator: EnvironmentLocator }>;
  snapshot: string;
  urlDraft: string;
  urlDraftInvalid: boolean;
  generation: number;
}

export type FullAssetSaveGuard = (session: EditorSession) => void;
export type RequestDraftSaveGuard = (session: EditorSession) => void;
export type ParameterListKey = "pathParams" | "query" | "headers" | "cookies";

function draftReceiptGuard(session: EditorSession) {
  const { generation, diskEpoch, sourceApiRevision, sourceProjectRevision } = session;
  // Online confirmation can install this exact receipt before the bridge resolves.
  // A later save or a different session owns its own snapshot and revision pair.
  return (slot: EditorSession | undefined, receipt: Pick<EditorSession, "sourceApiRevision" | "sourceProjectRevision">): slot is EditorSession =>
    !!slot && slot.generation === generation && slot.diskEpoch === diskEpoch &&
    ((slot.sourceApiRevision === sourceApiRevision && slot.sourceProjectRevision === sourceProjectRevision) ||
     (slot.sourceApiRevision === receipt.sourceApiRevision && slot.sourceProjectRevision === receipt.sourceProjectRevision));
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function locatorCopy(locator: ApiLocator): ApiLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId,
    collectionId: locator.collectionId, folderIds: [...locator.folderIds], apiId: locator.apiId };
}

function projectLocator(locator: ApiLocator): ProjectLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
}

function activeSession(state: { sessions: Record<string, EditorSession>; activeKey: string | null }): EditorSession | null {
  return state.activeKey === null ? null : state.sessions[state.activeKey] ?? null;
}

export function hasLocalEditorDrafts(session: EditorSession | FreeRequestSession) {
  if ("api" in session && session.caseJsonDrafts?.size) return true;
  if (hasInactiveProtocolEdits(session.protocolDrafts) || ("api" in session ? hasAssetBodyEdits(session.api) : hasAlternateBody(session.request))) return true;
  return "api" in session ? JSON.stringify(session.api) !== session.snapshot
    : !!session.copy || session.urlDraftInvalid || hasAssetControlDrafts(session) || JSON.stringify(session.request) !== session.snapshot;
}

/** Asset editor sessions are keyed by directory plus the full immutable API location. */
export function useEditorStore(api: ApiccApi, getContext: () => LocalWorkspaceContext) {
  const fullAssetSaveGuards = new Set<FullAssetSaveGuard>();
  const requestDraftSaveGuards = new Set<RequestDraftSaveGuard>();
  let diskEpoch = 0;
  return defineStore("editor", {
    state: () => ({
      sessions: {} as Record<string, EditorSession>,
      freeSessions: {} as Record<string, FreeRequestSession>,
      activeKey: null as string | null,
      activeFreeId: null as string | null,
      generation: 0,
      activation: 0,
      loadEpoch: 0,
      projectLoadEpochs: {} as Record<string, number>,
      freeLoadEpochs: {} as Record<string, number>,
    }),
    getters: {
      locator(state): ApiLocator | null {
        const session = activeSession(state);
        return session ? locatorCopy(session.locator) : null;
      },
      apiId(state): string | null {
        return activeSession(state)?.locator.apiId ?? null;
      },
      api(state): ApiAsset | null {
        return activeSession(state)?.api ?? null;
      },
      activeFreeSession(state): FreeRequestSession | null {
        return state.activeFreeId ? state.freeSessions[state.activeFreeId] ?? null : null;
      },
      activeRequest(state): ApiRequest | null {
        if (state.activeFreeId) return state.freeSessions[state.activeFreeId]?.request ?? null;
        return activeSession(state)?.api.contract.request ?? null;
      },
      envs(state): EditorSession["envs"] {
        if (state.activeFreeId) return state.freeSessions[state.activeFreeId]?.envs ?? [];
        return activeSession(state)?.envs ?? [];
      },
      snapshot(state): string {
        if (state.activeFreeId) return state.freeSessions[state.activeFreeId]?.snapshot ?? "";
        return activeSession(state)?.snapshot ?? "";
      },
      dirty(state): boolean {
        if (state.activeFreeId) {
          const free = state.freeSessions[state.activeFreeId];
          return !!free && hasLocalEditorDrafts(free);
        }
        const session = activeSession(state);
        return session !== null && hasLocalEditorDrafts(session);
      },
      readOnly(): boolean {
        return getContext().readOnly;
      },
    },
    actions: {
      setParameterValue(request: ApiRequest, key: ParameterListKey, binding: ParameterBinding, value: string): void {
        const active = this.activeRequest;
        const context = getContext();
        const root = this.activeFreeSession?.root ?? activeSession(this)?.root;
        if (context.readOnly || root !== context.root || active !== request || !active[key].includes(binding)) return;
        if (value !== "") {
          binding.value = value;
          return;
        }
        const snapshot = this.snapshot;
        const saved = snapshot ? JSON.parse(snapshot) as ApiAsset | ApiRequest : null;
        const baseline = saved && ("contract" in saved ? saved.contract.request : saved);
        const previous = baseline?.protocol === request.protocol ? baseline[key].find((item) => item.id === binding.id) : undefined;
        if (previous && previous.value === undefined) delete binding.value;
        else binding.value = "";
      },

      registerFullAssetSaveGuard(guard: FullAssetSaveGuard): void {
        fullAssetSaveGuards.add(guard);
      },
      registerRequestDraftSaveGuard(guard: RequestDraftSaveGuard): void {
        requestDraftSaveGuards.add(guard);
      },
      async load(locator: ApiLocator, isCurrent: () => boolean = () => true): Promise<void> {
        const context = getContext();
        const root = context.root;
        const fixedLocator = locatorCopy(locator);
        const key = apiSessionKey(root, fixedLocator);
        const projectKey = projectSessionKey(root, projectLocator(fixedLocator));
        const loadEpoch = ++this.loadEpoch;
        this.projectLoadEpochs[projectKey] = loadEpoch;
        const existing = this.sessions[key];
        const activation = ++this.activation;
        this.activeFreeId = null;
        if (!isCurrent()) return;
        if (existing) {
          this.activeKey = key;
          return;
        }

        const detail = await currentDiskRead(() => api.apiGet(fixedLocator), () => diskEpoch,
          () => activation === this.activation && this.projectLoadEpochs[projectKey] === loadEpoch && getContext().root === root && isCurrent());
        if (!detail) return;
        if (activation !== this.activation || this.projectLoadEpochs[projectKey] !== loadEpoch || getContext().root !== root || !isCurrent()) return;
        if (this.sessions[key]) {
          this.activeKey = key;
          return;
        }
        const session: EditorSession = {
          root,
          locator: fixedLocator,
          api: copy(detail.api),
          sourceApiRevision: detail.sourceApiRevision,
          sourceProjectRevision: detail.sourceProjectRevision,
          envs: copy(detail.envs),
          snapshot: JSON.stringify(detail.api),
          protocolDrafts: {},
          generation: ++this.generation,
        };
        this.sessions[key] = session;
        this.activeKey = key;
      },

      async loadFreeRequestTab(tab: RequestTab, isCurrent: () => boolean = () => true): Promise<FreeRequestSession | null> {
        if (tab.source.kind !== "free") return null;
        const existing = this.freeSessions[tab.tabId];
        if (existing) {
          if (existing.root === tab.root && existing.draftId === tab.source.draftId) return existing;
          delete this.freeSessions[tab.tabId];
        }
        if (!tab.root || getContext().root !== tab.root || !isCurrent()) return null;
        const loadEpoch = (this.freeLoadEpochs[tab.tabId] ?? 0) + 1;
        this.freeLoadEpochs[tab.tabId] = loadEpoch;
        const generation = ++this.generation;
        const project = { ...tab.source.project };
        const detail = await currentDiskRead(() => api.debugProjectContext(project), () => diskEpoch,
          () => this.freeLoadEpochs[tab.tabId] === loadEpoch && getContext().root === tab.root && isCurrent());
        if (this.freeLoadEpochs[tab.tabId] !== loadEpoch) {
          const current = this.freeSessions[tab.tabId];
          return current?.root === tab.root && current.draftId === tab.source.draftId && sameProject(current.project, tab.source.project)
            ? current : null;
        }
        if (!detail || !isCurrent() || getContext().root !== tab.root || !sameProject(detail.project, project)) return null;
        const loaded = this.freeSessions[tab.tabId];
        if (loaded?.root === tab.root && loaded.draftId === tab.source.draftId && sameProject(loaded.project, tab.source.project)) return loaded;
        const request = newFreeRequest();
        const session: FreeRequestSession = {
          tabId: tab.tabId,
          root: tab.root,
          project: { ...tab.source.project },
          draftId: tab.source.draftId,
          request,
          protocolDrafts: {},
          sourceProjectRevision: detail.sourceProjectRevision,
          draftRevision: 0,
          envs: copy(detail.envs),
          snapshot: JSON.stringify(request),
          urlDraft: requestUrl(request),
          urlDraftInvalid: false,
          generation,
        };
        if (!isCurrent() || getContext().root !== tab.root) return null;
        this.freeSessions[tab.tabId] = session;
        this.activeKey = null;
        this.activeFreeId = tab.tabId;
        return session;
      },

      async applyFreeHistoryRequest(
        tab: RequestTab,
        invocation: Extract<DebugInvocation, { mode: "free" }>,
        isCurrent: () => boolean = () => true,
      ): Promise<FreeRequestSession | null> {
        if (tab.source.kind !== "free" || !sameProject(tab.source.project, invocation.project)) return null;
        const session = await this.loadFreeRequestTab(tab, isCurrent);
        if (!session || !isCurrent() || getContext().root !== tab.root || this.freeSessions[tab.tabId] !== session
          || session.root !== tab.root || session.draftId !== tab.source.draftId
          || !sameProject(session.project, invocation.project)) return null;
        session.request = copy(invocation.request);
        session.snapshot = JSON.stringify(session.request);
        session.controlDrafts = {};
        session.protocolDrafts = {};
        session.urlDraft = requestUrl(session.request);
        session.urlDraftInvalid = false;
        return session;
      },

      canAdoptCreatedApiForFreeTab(
        tab: RequestTab,
        expectedFreeGeneration: number,
        submittedRequest: ApiRequest,
        detail: { api: ApiAsset; locator: ApiLocator },
        expectedUrlDraft: Pick<FreeRequestSession, "urlDraft" | "urlDraftInvalid" | "draftRevision">,
      ): boolean {
        if (tab.source.kind !== "free" || getContext().root !== tab.root
          || !sameProject(projectLocator(detail.locator), tab.source.project)) return false;
        const free = this.freeSessions[tab.tabId];
        const key = apiSessionKey(tab.root, detail.locator);
        return !!free && !!key && free.root === tab.root && free.generation === expectedFreeGeneration
          && free.draftId === tab.source.draftId && sameProject(free.project, tab.source.project)
          && free.urlDraft === expectedUrlDraft.urlDraft && free.urlDraftInvalid === expectedUrlDraft.urlDraftInvalid
          && free.draftRevision === expectedUrlDraft.draftRevision
          && !hasAssetControlDrafts(free, "contract.request", true)
          && JSON.stringify(free.request) === JSON.stringify(submittedRequest)
          && sameDiskValue(detail.api.contract.request, submittedRequest)
          && !this.sessions[key];
      },

      adoptCreatedApiForFreeTab(
        tab: RequestTab,
        expectedFreeGeneration: number,
        submittedRequest: ApiRequest,
        detail: {
          api: ApiAsset;
          locator: ApiLocator;
          sourceApiRevision: string;
          sourceProjectRevision: string;
          envs: EditorSession["envs"];
        },
        expectedUrlDraft: Pick<FreeRequestSession, "urlDraft" | "urlDraftInvalid" | "draftRevision">,
      ): EditorSession | null {
        if (!this.canAdoptCreatedApiForFreeTab(tab, expectedFreeGeneration, submittedRequest, detail, expectedUrlDraft)) return null;
        if (tab.source.kind !== "free") return null;
        const key = apiSessionKey(tab.root, detail.locator);
        if (!key) return null;
        const free = this.freeSessions[tab.tabId]!;
        const session: EditorSession = {
          root: tab.root,
          locator: locatorCopy(detail.locator),
          api: copy(detail.api),
          sourceApiRevision: detail.sourceApiRevision,
          sourceProjectRevision: detail.sourceProjectRevision,
          envs: copy(detail.envs),
          snapshot: JSON.stringify(detail.api),
          protocolDrafts: copy(free.protocolDrafts),
          generation: ++this.generation,
        };
        this.sessions[key] = session;
        this.freeLoadEpochs[tab.tabId] = (this.freeLoadEpochs[tab.tabId] ?? 0) + 1;
        delete this.freeSessions[tab.tabId];
        if (this.activeFreeId === tab.tabId) {
          this.activeFreeId = null;
          this.activeKey = key;
        }
        return session;
      },

      activateFree(tabId: string): boolean {
        if (!this.freeSessions[tabId]) return false;
        this.activation += 1;
        this.activeKey = null;
        this.activeFreeId = tabId;
        return true;
      },

      isRequestDirty(tab: RequestTab): boolean {
        if (tab.source.kind === "free") {
          const free = this.freeSessions[tab.tabId];
          return !!free && free.root === tab.root && free.draftId === tab.source.draftId
            && hasLocalEditorDrafts(free);
        }
        const key = apiSessionKey(tab.root, tab.source.locator);
        const session = key ? this.sessions[key] : undefined;
        return !!session && hasLocalEditorDrafts(session);
      },

      evictRequestTab(tab: RequestTab): void {
        if (tab.source.kind === "free") {
          this.freeLoadEpochs[tab.tabId] = (this.freeLoadEpochs[tab.tabId] ?? 0) + 1;
          const current = this.freeSessions[tab.tabId];
          if (current?.root === tab.root && current.draftId === tab.source.draftId) delete this.freeSessions[tab.tabId];
          if (this.activeFreeId === tab.tabId) this.activeFreeId = null;
          return;
        }
        const key = apiSessionKey(tab.root, tab.source.locator);
        if (key) delete this.sessions[key];
        if (this.activeKey === key) this.activeKey = null;
      },

      async contractResources() {
        const session = activeSession(this);
        if (!session || session.root !== getContext().root) throw Error("contract-stale");
        const locator = projectLocator(session.locator);
        const [models, components] = await Promise.all([api.modelList(locator), api.componentList(locator)]);
        if (activeSession(this) !== session || session.root !== getContext().root) throw Error("contract-stale");
        return contractPreview(locator.projectId, JSON.parse(session.snapshot) as ApiAsset, { models, components });
      },

      // Submit a single compare-and-swap based on the persisted definition. Never include
      // editor drafts, pending deletions or a debug request in this write.
      async appendContractCases(revision: string, additions: ApiAsset["cases"], preview: ContractPreview): Promise<void> {
        const session = activeSession(this);
        const key = this.activeKey;
        const context = getContext();
        if (!session || !key || context.readOnly || context.root !== session.root || revision !== session.sourceApiRevision
          || Object.values(session.diskConflicts ?? {}).some(Boolean) || !additions.length) throw Error("contract-stale");
        const asset = JSON.parse(session.snapshot) as ApiAsset;
        const ids = new Set([...session.api.cases, ...asset.cases].map(c => c.id));
        for (const item of additions) {
          if (ids.has(item.id)) throw Error("contract-duplicate");
          ids.add(item.id);
          asset.cases.push(copy(item));
        }
        const epoch = session.diskEpoch;
        const saved = await api.apiSave(locatorCopy(session.locator), asset, revision, preview);
        const original = this.sessions[key];
        if (original?.generation !== session.generation || original.diskEpoch !== epoch) return;
        for (const item of additions) {
          const persisted = saved.api.cases.find(c => c.id === item.id && c.scope === item.scope);
          if (persisted && !original.api.cases.some(c => c.id === item.id)) original.api.cases.push(copy(persisted));
        }
        original.snapshot = JSON.stringify(saved.api);
        original.sourceApiRevision = saved.sourceApiRevision;
        original.sourceProjectRevision = saved.sourceProjectRevision;
      },

      async save(boundaryUpdates?: string[]): Promise<ApiAsset | null> {
        const current = activeSession(this);
        if (!current) return null;
        const context = getContext();
        if (context.root !== current.root) throw new Error("当前工作区已切换，拒绝保存到其他工作区");
        if (context.readOnly) throw new Error("工作区处于只读模式，不能保存接口");
        if (Object.values(current.diskConflicts ?? {}).some(Boolean)) throw new Error("disk-draft-blocked");
        if (validateRequestAddress(current.api.contract.request)) throw new Error("request-address");
        for (const guard of fullAssetSaveGuards) guard(current);
        if (current.caseJsonDrafts?.size) throw new Error("invalid-case-input");

        const key = this.activeKey!;
        const generation = current.generation;
        const diskEpoch = current.diskEpoch;
        const fixedLocator = locatorCopy(current.locator);
        const expectedSourceApiRevision = current.sourceApiRevision;
        const submitted = copy(current.api);
        const submittedSnapshot = JSON.stringify(submitted);
        const bodyVersion = assetBodyRevision(current.api);
        const saved = boundaryUpdates?.length
          ? await api.apiSave(fixedLocator, submitted, expectedSourceApiRevision, { kind: "update-contract-boundaries", ids: [...boundaryUpdates] })
          : await api.apiSave(fixedLocator, submitted, expectedSourceApiRevision);
        const original = this.sessions[key];
        if (original?.generation === generation && original.diskEpoch === diskEpoch) {
          original.snapshot = JSON.stringify(saved.api);
          if (JSON.stringify(original.api) === submittedSnapshot && bodyVersion === assetBodyRevision(original.api)) original.api = copy(saved.api);
          else if (!sameDiskValue(submitted, saved.api)) {
            original.api = carryBodyDrafts(original.api, rebaseDraftFields(submitted, original.api, saved.api));
          }
          original.sourceApiRevision = saved.sourceApiRevision;
          original.sourceProjectRevision = saved.sourceProjectRevision;
        }
        return copy(saved.api);
      },

      async saveRequestDraft(fields: DebugFieldState[] = []): Promise<ApiAsset | null> {
        const current = activeSession(this);
        if (!current) return null;
        const context = getContext();
        if (context.root !== current.root) throw new Error("当前工作区已切换，拒绝保存到其他工作区");
        if (context.readOnly) throw new Error("工作区处于只读模式，不能保存接口请求");
        if (current.diskConflicts?.request) throw new Error("disk-draft-blocked");
        if (validateRequestAddress(current.api.contract.request)) throw new Error("request-address");
        for (const guard of requestDraftSaveGuards) guard(current);
        const key = this.activeKey!;
        const accepts = draftReceiptGuard(current);
        const fixedLocator = locatorCopy(current.locator);
        const bodyVersion = requestRevision(current.api.contract.request);
        const submitted = copy(current.api.contract.request);
        const baseline = copy(JSON.parse(current.snapshot) as ApiAsset);
        const saved = await api.apiRequestDraftSave(fixedLocator, submitted, current.sourceApiRevision, fields);
        const original = this.sessions[key];
        if (accepts(original, saved)) {
          baseline.contract.request = copy(saved.request);
          original.sourceApiRevision = saved.sourceApiRevision;
          original.sourceProjectRevision = saved.sourceProjectRevision;
          original.snapshot = JSON.stringify(baseline);
          if (JSON.stringify(original.api.contract.request) === JSON.stringify(submitted) && bodyVersion === requestRevision(original.api.contract.request)) finishBodyEdit(original.api.contract.request);
          if (!sameDiskValue(submitted, saved.request)) {
            const request = rebaseDraftFields(submitted, original.api.contract.request, saved.request);
            original.api = carryBodyDrafts(original.api, { ...original.api, contract: { ...original.api.contract, request } });
          }
        }
        return copy(current.api);
      },

      async saveCaseDraft(identity: { caseId: string; scope: string }, deletedCases: CaseDraftDeletion[] = [], fields: DebugFieldState[] = [], newCase?: ApiAsset["cases"][number]): Promise<ApiAsset | null> {
        const current = activeSession(this);
        if (!current) return null;
        const context = getContext();
        if (context.root !== current.root) throw new Error("当前工作区已切换，拒绝保存到其他工作区");
        if (context.readOnly) throw new Error("工作区处于只读模式，不能保存用例");
        if ([identity, ...deletedCases].some((item) => current.diskConflicts?.[caseUnit(item)])) throw new Error("disk-draft-blocked");
        if ([identity, ...deletedCases].some(item => current.caseJsonDrafts?.has(caseUnit(item)))) throw new Error("invalid-case-input");
        const existing = current.api.cases.find((item) => item.id === identity.caseId && item.scope === identity.scope);
        if (newCase && (existing || newCase.id !== identity.caseId || newCase.scope !== identity.scope || deletedCases.length))
          throw new Error("case-capture-unavailable");
        const testCase = newCase ?? existing;
        if (!testCase) throw new Error(`Case not found at complete API locator: ${JSON.stringify({ ...current.locator, ...identity })}`);
        const key = this.activeKey!;
        const accepts = draftReceiptGuard(current);
        const fixedLocator = locatorCopy(current.locator);
        const caseLocator = { ...fixedLocator, caseId: identity.caseId, scope: identity.scope };
        const bodyVersion = requestRevision(testCase.requestOverride);
        const submitted = copy(testCase);
        const saved = await api.caseDraftSave(caseLocator, submitted, current.sourceApiRevision, deletedCases.map((item) => ({ ...item })), fields.map((field) => ({ ...field })));
        const original = this.sessions[key];
        if (accepts(original, saved)) {
          const baseline = JSON.parse(original.snapshot) as ApiAsset;
          const deletedKeys = new Set(deletedCases.map((item) => `${item.caseId}\0${item.scope}`));
          baseline.cases = baseline.cases.filter((item) => !deletedKeys.has(`${item.id}\0${item.scope}`));
          const previousIndex = baseline.cases.findIndex((item) => item.id === identity.caseId && item.scope === identity.scope);
          const active = original.api.cases.find(item=>item.id===submitted.id && item.scope===submitted.scope)?.requestOverride;
          if(active && requestRevision(active)===bodyVersion && JSON.stringify(active)===JSON.stringify(submitted.requestOverride)) finishBodyEdit(active);
          const index = original.api.cases.findIndex(item => item.id === submitted.id && item.scope === submitted.scope);
          if (newCase && index < 0) original.api.cases.push(copy(saved.testCase));
          else if (index >= 0 && !sameDiskValue(submitted, saved.testCase)) {
            const cases = [...original.api.cases];
            cases[index] = rebaseDraftFields(submitted, cases[index]!, saved.testCase);
            original.api = carryBodyDrafts(original.api, { ...original.api, cases });
          }
          // A parsed receipt can reorder object keys. Preserve the submitted representation only for equivalent values.
          const acknowledged = sameDiskValue(submitted, saved.testCase) ? submitted : saved.testCase;
          if (previousIndex < 0) baseline.cases.push(copy(acknowledged));
          else baseline.cases[previousIndex] = copy(acknowledged);
          original.sourceApiRevision = saved.sourceApiRevision;
          original.sourceProjectRevision = saved.sourceProjectRevision;
          original.snapshot = JSON.stringify(baseline);
        }
        return copy(current.api);
      },

      async reconcileDiskRefresh(
        receipt: WorkspaceRefreshResult,
        isCurrent: () => boolean,
        hasExtraDraft: (session: EditorSession, key: string) => ExtraEditorDrafts = () => ({ asset: false, request: false }),
      ): Promise<void> {
        const root = receipt.root;
        diskEpoch++;
        await Promise.all([
          ...Object.entries(this.sessions).filter(([, item]) => item.root === root).map(async ([key, item]) => {
            const incoming = diskApi(diskProject(receipt.workspace, item.locator), item.locator);
            const detail = incoming ? await api.apiGet(locatorCopy(item.locator)).catch(() => undefined) : null;
            if (!isCurrent() || this.sessions[key] !== item) return;
            reconcileEditorSession(item, receipt, detail, hasExtraDraft(item, key));
          }),
          ...Object.values(this.freeSessions).filter((item) => item.root === root).map(async (item) => {
            if (!diskProject(receipt.workspace, item.project)) return;
            const detail = await api.debugProjectContext({ ...item.project }).catch(() => null);
            if (!detail || !isCurrent() || this.freeSessions[item.tabId] !== item) return;
            item.sourceProjectRevision = detail.sourceProjectRevision;
            item.envs = copy(detail.envs);
          }),
        ]);
      },

      reviewDiskUnit(key: string, unit: EditorUnit): DraftReview | undefined {
        const slot = this.sessions[key], conflict = slot?.diskConflicts?.[unit];
        if (!slot || !conflict || conflict.reason === "unverified" || slot.root !== getContext().root) return;
        const captured = copy(slot.api), snapshot = slot.snapshot;
        const baseline = JSON.parse(snapshot) as ApiAsset;
        const [caseId, scope] = unit.startsWith("case:") ? JSON.parse(unit.slice(5)) as [string, string] : [];
        const review = apiConflictReview({
          baseline, draft: captured, latest: conflict.disk?.api,
          scope: caseId && scope ? { caseId, scope } : unit === "request" ? "request" : "api",
          dependency: !!conflict.dependency,
          commit: (draft, latest) => {
            if (slot.root !== getContext().root || this.activeKey !== key || this.sessions[key] !== slot
              || slot.diskConflicts?.[unit] !== conflict || slot.snapshot !== snapshot || !sameDiskValue(slot.api, captured)) return false;
            slot.api = carryBodyDrafts(slot.api, draft);
            slot.snapshot = JSON.stringify(latest);
            delete slot.diskConflicts[unit];
            if (unit === "asset") delete slot.diskConflicts.request;
            // A request or case conflict also raises a parent asset warning.
            // Clear that duplicate only when no unreviewed unit remains.
            const onlySelectedDraft = unit === "request"
              ? sameDiskValue({ ...draft, contract: { ...draft.contract, request: latest.contract.request } }, latest)
              : caseId && scope && sameDiskValue({ ...draft, cases: draft.cases.map(item =>
                item.id === caseId && item.scope === scope ? latest.cases.find(entry => entry.id === caseId && entry.scope === scope) : item) }, latest);
            if (sameDiskValue(slot.api, latest) || onlySelectedDraft && sameDiskValue(latest, conflict.disk?.api)
              && !Object.keys(slot.diskConflicts).some(name => name !== "asset")) delete slot.diskConflicts.asset;
            return true;
          },
        });
        return review;
      },

      restoreDiskUnit(key: string, unit: EditorUnit): boolean {
        const current = this.sessions[key];
        return !!current && current.root === getContext().root && restoreEditorDiskUnit(current, unit);
      },

      async reloadEnvs(): Promise<void> {
        if (this.activeFreeId) {
          const key = this.activeFreeId;
          const current = this.freeSessions[key];
          if (!current) return;
          const generation = current.generation;
          const root = current.root;
          const detail = await api.debugProjectContext({ ...current.project });
          const original = this.freeSessions[key];
          if (original?.generation === generation && original.root === root && getContext().root === root
            && sameProject(detail.project, original.project)) {
            original.envs = copy(detail.envs);
            original.sourceProjectRevision = detail.sourceProjectRevision;
          }
          return;
        }
        const current = activeSession(this);
        if (!current) return;
        const key = this.activeKey!;
        const generation = current.generation;
        const root = current.root;
        const fixedLocator = locatorCopy(current.locator);
        const detail = await api.apiGet(fixedLocator);
        const original = this.sessions[key];
        if (original?.generation === generation && original.root === root) original.envs = copy(detail.envs);
      },

      refreshProjectEnvironments(root: string, project: ProjectLocator, environments: EditorSession["envs"]): void {
        if (getContext().root !== root) return;
        for (const session of Object.values(this.sessions)) {
          if (session.root === root && sameProject(session.locator, project)) session.envs = copy(environments);
        }
        for (const session of Object.values(this.freeSessions)) {
          if (session.root === root && sameProject(session.project, project)) session.envs = copy(environments);
        }
      },

      deactivate(): void {
        this.activation += 1;
        this.activeKey = null;
        this.activeFreeId = null;
      },

      evictProject(locator: ProjectLocator, root: string): void {
        const key = projectSessionKey(root, locator);
        this.projectLoadEpochs[key] = ++this.loadEpoch;
        let activeEvicted = false;
        for (const [sessionKey, session] of Object.entries(this.sessions)) {
          if (session.root !== root || projectSessionKey(session.root, projectLocator(session.locator)) !== key) continue;
          delete this.sessions[sessionKey];
          if (this.activeKey === sessionKey) activeEvicted = true;
        }
        for (const [tabId, session] of Object.entries(this.freeSessions)) {
          if (session.root === root && sameProject(session.project, locator)) {
            this.freeLoadEpochs[tabId] = (this.freeLoadEpochs[tabId] ?? 0) + 1;
            delete this.freeSessions[tabId];
            if (this.activeFreeId === tabId) this.activeFreeId = null;
          }
        }
        if (activeEvicted) {
          this.activeKey = null;
        }
      },

      isProjectDirty(locator: ProjectLocator, root: string): boolean {
        const key = projectSessionKey(root, locator);
        const assetDirty = Object.values(this.sessions).some((session) => session.root === root
          && projectSessionKey(session.root, projectLocator(session.locator)) === key
          && hasLocalEditorDrafts(session));
        return assetDirty || Object.values(this.freeSessions).some((session) => session.root === root
          && sameProject(session.project, locator)
          && hasLocalEditorDrafts(session));
      },
    },
  })(createPinia());
}

function newFreeRequest(): ApiRequest {
  return {
    protocol: "http",
    method: "GET",
    baseUrl: "",
    path: "/",
    pathParams: [],
    query: [],
    headers: [],
    cookies: [],
    auth: { kind: "none" },
    body: { kind: "none" },
  };
}

function sameProject(left: ProjectLocator, right: ProjectLocator): boolean {
  return left.workspaceId === right.workspaceId && left.groupId === right.groupId && left.projectId === right.projectId;
}
