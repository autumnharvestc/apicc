import { evidenceStop } from "./evidenceStop.js";
import { reactive } from "vue";
import type { DatasetAsset, EvidenceIdentity, SuiteAsset, SuiteRunOverrides } from "@apitern/core";
import type { ApiccApi, WorkspaceRefreshResult } from "../../../shared/types.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { AssertionOperatorDTO, EvidenceDraftGuard, EvidenceInvocation, LocalSuitePreview, SuiteInvocation, SuiteOutput, TestingAssets } from "../../../shared/testing.js";
import { LocalWorkspaceError, type LocalWorkspaceFailure } from "../../../shared/workspace-refresh.js";
import { currentDiskRead, diskProject, sameDiskValue, type DiskDraftConflict } from "./diskDrafts.js";
import { localTestingDependencies } from "../../../shared/workspace-testing-dependencies.js";
import { mergeTestingDraft, type TestingDraftConflict } from "./onlineTestingDraft.js";

type SuiteReport = SuiteOutput & {
  rerun?: { input: EvidenceInvocation; result?: Awaited<ReturnType<ApiccApi["rerunEvidence"]>>; failed?: boolean; cancelUnconfirmed?: boolean };
};

type SavedSuiteLaunch = { context: TestingAssets["context"]; suiteId: string; preview: LocalSuitePreview };

export function createTestingStore(api: ApiccApi, options: { guardEvidence?: EvidenceDraftGuard; retainDrafts?: boolean; onlineView?: () => TestingAssets; confirmDiscard: () => boolean; getActive?: () => { root: string; project: ProjectLocator; readOnly: boolean } | null }) {
  let generation = 0;
  let activeKey = "";
  let readonlyOverride = false;
  let activeRun: { fromLaunch?:boolean; input: SuiteInvocation | EvidenceInvocation; completion: Promise<void>; cancel: () => Promise<boolean> } | null = null;
  let navigation = 0;
  let changing = 0;
  let diskEpoch = 0;
  let previewSequence = 0;
  let importSequence = 0;
  const alternate = new WeakMap<SuiteAsset, SuiteAsset["selection"]>();
  let importBasis = '';
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const key = (root: string, project: ProjectLocator) => JSON.stringify([root, project.workspaceId, project.groupId, project.projectId]);
  type Selection = {
    dataset: DatasetAsset | null; suite: SuiteAsset | null; snapshot: string; creating: boolean;
    invalidCells: Record<string, string>; pendingDatasetColumns: string | null;
    dirty: boolean; revision: string;
    detached?: boolean;
    importText?: string;
    importFormat?: "json" | "csv";
    failure?: LocalWorkspaceFailure | null;
    error?: string;
  };
  const lastSelection = new Map<string,string>();
  const verdicts = reactive(new Map<string,string>());
  const drafts = reactive(new Map<string, Selection>());
  const draftKey = (kind:string, id:string) => JSON.stringify([activeKey,kind,id]);
  function retain() {
    const asset = store.dataset ?? store.suite;
    if (!options.retainDrafts || !store.view || !asset || !store.dirty) return;
    drafts.set(draftKey(store.dataset ? "dataset" : "suite",asset.id),{
      dataset:store.dataset, suite:store.suite, snapshot:store.snapshot, creating:store.creating,
      invalidCells:store.invalidCells, pendingDatasetColumns:store.pendingDatasetColumns, dirty:true,
      revision:store.view.context.revision, detached:store.detached,
      importText:store.importText, importFormat:store.importFormat, failure:store.saveFailure, error:store.error,
    });
  }
  // A deleted asset is no longer selectable. Keep the user's input under a new,
  // session-scoped draft ID so even a later reuse of the old ID cannot revive it.
  function detach(saved: Selection) {
    const id = crypto.randomUUID();
    const dataset = saved.dataset && { ...saved.dataset, id };
    const suite = saved.suite && reactive({ ...saved.suite, id });
    const backup = saved.suite && alternate.get(saved.suite);
    if (suite && backup) alternate.set(suite, backup);
    drafts.set(draftKey(dataset ? "dataset" : "suite", id), {
      ...saved, dataset, suite, snapshot: "", creating: true, detached: true, failure: null, error: "",
    });
  }
  const parked = reactive(new Map<string, Selection>());
  const store = reactive({
    online: !!options.onlineView,
    view: null as TestingAssets | null,
    operators: [] as AssertionOperatorDTO[],
    dataset: null as DatasetAsset | null,
    suite: null as SuiteAsset | null,
    snapshot: "",
    creating: false,
    detached: false,
    onlineConflict: null as TestingDraftConflict | null,
    busy: false,
    running: false,
    runningSuiteId:"",
    runningFor(root:string,project:ProjectLocator):boolean {
      return !!(store.running && activeRun && key(root,project)===key(activeRun.input.context.root,activeRun.input.context.project));
    },
    get currentSuiteRunning():boolean {
      return !!(store.running && store.runningSuiteId && store.suite?.id===store.runningSuiteId && store.view && activeRun &&
        key(store.view.context.root,store.view.context.project)===key(activeRun.input.context.root,activeRun.input.context.project));
    },
    transitioning: false,
    error: "",
    diskConflict: null as DiskDraftConflict | null,
    saveFailure: null as LocalWorkspaceFailure | null,
    resultBasis: "",
    preview: null as LocalSuitePreview | null,
    previewing: false,
    result: null as SuiteReport | null,
    evidenceMode: "failures" as "none" | "failures" | "all",
    importText: "", importFormat:"json" as "json" | "csv",
    importPreview: null as Pick<DatasetAsset, "columns" | "rows"> | null,
    pendingDatasetColumns: null as string | null,
    invalidCells: {} as Record<string, string>,
    switchSelection(kind: "query" | "explicit") {
      const suite = store.suite;
      if (!suite || store.readOnly || kind === suite.selection.kind) return;
      const next = alternate.get(suite);
      alternate.set(suite, suite.selection);
      suite.selection = next?.kind === kind ? next : kind === "query" ? {kind} : {kind, entries:[]};
    },
    get assetDirty(): boolean {
      const value = store.dataset ?? store.suite;
      return !!value && (store.creating || JSON.stringify(value) !== store.snapshot);
    },
    get dirty(): boolean {
      const value = store.dataset ?? store.suite;
      const other = store.suite && alternate.get(store.suite);
      const alternateEdited = other?.kind === "explicit" ? !!other.entries.length : !!(other?.caseTags?.length || other?.collectionIds?.length);
      return !!value && (alternateEdited || store.creating || !!store.dataset && !!store.importText || JSON.stringify(value) !== store.snapshot || store.pendingDatasetColumns !== null || Object.keys(store.invalidCells).length > 0);
    },
    get current(): boolean {
      const loaded = store.view?.context;
      if (!loaded) return false;
      if (!options.getActive) return true;
      const current = options.getActive();
      return !!current && key(loaded.root, loaded.project) === key(current.root, current.project);
    },
    get projectReadOnly(): boolean { return store.transitioning || !store.current || readonlyOverride || !!store.view?.readOnly || !!options.getActive?.()?.readOnly; },
    get readOnly(): boolean { return store.projectReadOnly || !!store.onlineConflict; },
    confirmLeave(discard = true): boolean {
      if (!store.dirty) return true;
      if (!options.confirmDiscard()) return false;
      if (discard) store.discard();
      return true;
    },
    lastVerdict(id:string) {return verdicts.get(draftKey("suite",id))},
    async restorePane(kind:"suite"|"dataset") {
      if(store[kind] || !store.current || !store.view)return;
      const id = lastSelection.get(draftKey(kind,""));
      if (id && (drafts.has(draftKey(kind,id)) || store.view[kind==="suite"?"suites":"datasets"].some(item=>item.id===id)))
        await store.select(kind,id);
    },
    otherDrafts() {
      if (options.onlineView && !store.current) return [];
      return [...drafts].filter(([k]) => JSON.parse(k)[0] === activeKey).map(([key, draft]) => ({
        key, kind: draft.dataset ? "dataset" as const : "suite" as const, asset:(draft.dataset ?? draft.suite)!, detached: draft.detached,
      }));
    },
    discardDraft(k:string) { if (JSON.parse(k)[0] === activeKey) drafts.delete(k); },
    async leave(confirmed = false) {
      if (options.retainDrafts && !confirmed) {
        if (store.dataset) lastSelection.set(draftKey("dataset",""),store.dataset.id);
        if (store.suite) lastSelection.set(draftKey("suite",""),store.suite.id);
        return !store.transitioning;
      }
      if (!confirmed && !store.confirmLeave()) return false;
      if (confirmed && store.dirty) store.discard();
      return navigate(() => true);
    },
    discard() {
      if (store.onlineConflict && store.view) {
        const latest = store.dataset ? store.view.datasets.find(item => item.id === store.dataset?.id)
          : store.view.suites.find(item => item.id === store.suite?.id);
        store.snapshot = latest ? JSON.stringify(latest) : "";
        if (!latest) { store.dataset = null; store.suite = null; }
      }
      store.onlineConflict = null; store.detached = false;
      if (store.error === "onlineTesting.saveBlocked") store.error = "";
      if (store.creating) { store.dataset = null; store.suite = null; }
      else if (store.snapshot) {
        if (store.dataset) store.dataset = JSON.parse(store.snapshot) as DatasetAsset;
        if (store.suite) store.suite = JSON.parse(store.snapshot) as SuiteAsset;
      }
      store.creating = false; store.importText = ""; store.importPreview = null; generation++;
      store.pendingDatasetColumns = null; store.invalidCells = {};
      store.diskConflict = null; store.saveFailure = null;
    },
    hasDraft(root: string, project: ProjectLocator) {
      const scope = key(root, project);
      return (scope === activeKey ? store.dirty : !!parked.get(scope)?.dirty) ||
        [...drafts.keys()].some(k => JSON.parse(k)[0] === scope);
    },
    async evict(root: string, project: ProjectLocator) {
      for(const cache of [lastSelection,verdicts])for(const id of cache.keys())if(JSON.parse(id)[0]===key(root,project)) cache.delete(id);
      parked.delete(key(root, project));
      for (const k of drafts.keys()) if (JSON.parse(k)[0] === key(root, project)) drafts.delete(k);
      if (activeKey !== key(root, project)) return;
      return navigate(() => {
        generation++; activeKey = ""; store.view = null; store.dataset = null; store.suite = null; store.snapshot = ""; store.creating = false; store.importPreview = null; store.preview = null; store.result = null; store.running = !!activeRun; store.busy = false;
        store.onlineConflict = null; store.detached = false; store.importText = "";
        store.diskConflict = null; store.saveFailure = null;
        store.pendingDatasetColumns = null; store.invalidCells = {};
      });
    },
    async activate(root: string, project: ProjectLocator | null, readOnly = false, retainSelection = false) {
      const target = project ? key(root, project) : "";
      if (!retainSelection && target !== activeKey && store.dirty && !store.confirmLeave()) return false;
      if (target === activeKey && store.view && (options.onlineView || !changing)) { readonlyOverride = readOnly; return true; }
      return navigate(async () => {
        store.invalidateImport();
        if (retainSelection && activeKey !== target && store.view) {
          if (store.dataset || store.suite) parked.set(activeKey, {
            dataset: store.dataset, suite: store.suite, snapshot: store.snapshot, creating: store.creating, detached: store.detached, dirty: store.dirty, importText:store.importText, importFormat:store.importFormat,
            invalidCells: store.invalidCells, pendingDatasetColumns: store.pendingDatasetColumns, revision: store.view.context.revision,
          });
          else parked.delete(activeKey);
        }
        const token = ++generation;
        activeKey = target; readonlyOverride = readOnly; store.importText = ""; store.importFormat = "json";
        store.view = null; store.dataset = null; store.suite = null; store.snapshot = ""; store.creating = false;
        store.onlineConflict = null; store.detached = false;
        store.preview = null; store.result = null; store.importPreview = null; store.error = ""; store.busy = true; store.running = !!activeRun;
        store.diskConflict = null; store.saveFailure = null;
        store.pendingDatasetColumns = null; store.invalidCells = {};
        if (!project || !root) { store.busy = false; return true; }
        try {
          const view = await currentDiskRead(() => api.listTestingAssets({ root, project: clone(project) }), () => diskEpoch,
            () => generation === token && activeKey === target);
          if (!view || generation !== token || activeKey !== target) return false;
          const operators = await api.assertionOperators();
          if (generation !== token || activeKey !== target) return false;
          store.view = view; store.operators = operators;
          const saved = retainSelection ? parked.get(target) : undefined;
          if (saved) {
            const current = saved.dataset ? view.datasets.find(item => item.id === saved.dataset?.id)
              : view.suites.find(item => item.id === saved.suite?.id);
            parked.delete(target);
            if (!saved.creating && !current) {
              if (options.onlineView && saved.dirty) detach(saved);
              else store.error = "workbenchPosition.unavailable";
              return true;
            }
            const restoreSaved = () => {
              if (generation !== token || target !== activeKey) return;
              store.dataset = current && saved.dataset ? clone(current as DatasetAsset) : null;
              store.suite = current && saved.suite ? clone(current as SuiteAsset) : null;
              store.snapshot = JSON.stringify(current ?? null); store.creating = false;
              store.importPreview = null; store.pendingDatasetColumns = null; store.invalidCells = {}; store.diskConflict = null;
            };
            if (saved.dirty && (options.onlineView || !readOnly && !view.readOnly)) {
              store.dataset = saved.dataset; store.suite = saved.suite; store.snapshot = saved.snapshot;
              store.detached = !!saved.detached;
              store.importText = saved.importText ?? ""; store.importFormat = saved.importFormat ?? "json";
              // Switching projects preserves the input but requires a fresh import preview.
              store.importPreview = null; importBasis = "";
              store.creating = saved.creating; store.invalidCells = saved.invalidCells; store.pendingDatasetColumns = saved.pendingDatasetColumns;
              if (options.onlineView) rebaseOnline(view);
              else if (saved.creating ? !!current : !sameDiskValue(current, JSON.parse(saved.snapshot)) || !!saved.suite && view.context.revision !== saved.revision)
                store.diskConflict = { reason: "changed", name: (saved.dataset ?? saved.suite)!.name, restore: restoreSaved };
            } else restoreSaved();
          }
          return true;
        } catch (error) { if (generation === token) store.error = message(error); throw error; }
        finally { if (generation === token) store.busy = false; }
      });
    },
    validateSelection(assets: { datasets?: readonly DatasetAsset[]; suites?: readonly SuiteAsset[] }) {
      if (!store.current || !store.view) return;
      const datasetIds = new Set(assets.datasets?.map(item => item.id));
      const suiteIds = new Set(assets.suites?.map(item => item.id));
      store.view.datasets = store.view.datasets.filter(item => datasetIds.has(item.id));
      store.view.suites = store.view.suites.filter(item => suiteIds.has(item.id));
      const missing = !store.creating && (store.dataset && !datasetIds.has(store.dataset.id)
        || store.suite && !suiteIds.has(store.suite.id));
      if (options.onlineView) {
        if (missing) retain();
        for (const [id, draft] of [...drafts]) {
          if (JSON.parse(id)[0] !== activeKey || draft.creating) continue;
          if (draft.dataset ? datasetIds.has(draft.dataset.id) : suiteIds.has(draft.suite!.id)) continue;
          drafts.delete(id);
          detach(draft);
        }
      }
      if (missing) {
        const retained = options.onlineView && store.dirty;
        generation++; store.dataset = null; store.suite = null; store.snapshot = ""; store.pendingDatasetColumns = null; store.invalidCells = {};
        store.preview = null; store.result = null; store.importPreview = null; store.diskConflict = null; store.saveFailure = null;
        store.onlineConflict = null; store.detached = false; store.importText = "";
        store.busy = false; store.error = retained ? "" : "workbenchPosition.unavailable";
      }
    },
    reconcileOnline() {
      if (!options.onlineView || !store.current || !store.view || store.busy) return;
      rebaseOnline(options.onlineView());
    },
    async select(kind: "dataset" | "suite", id: string) {
      if (!store.current || !store.view) return false;
      if (!changing && (store.dataset?.id === id && kind === "dataset" || store.suite?.id === id && kind === "suite")) return true;
      const find = () => (kind === "dataset" ? store.view?.datasets : store.view?.suites)?.find(item => item.id === id);
      const retained = drafts.get(draftKey(kind,id));
      if (id && !find() && !retained || (options.retainDrafts
        ? store.busy || store.running || !!store.diskConflict : !store.confirmLeave(false))) return false;
      return navigate(() => {
        const asset = find();
        if (!store.current || id && !asset && !retained) return false;
        if (id) lastSelection.set(draftKey(kind,""),id); else lastSelection.delete(draftKey(kind,""));
        retain(); store.importText = ""; store.importFormat = "json";
        store.onlineConflict = null; store.detached = !!retained?.detached;
        if (retained) {
          drafts.delete(draftKey(kind,id));
          generation++; store.dataset = retained.dataset; store.suite = retained.suite; store.snapshot = retained.snapshot;
          store.creating = retained.creating; store.invalidCells = retained.invalidCells;
          store.pendingDatasetColumns = retained.pendingDatasetColumns;
          store.importText = retained.importText ?? ""; store.importFormat = retained.importFormat ?? "json";
          store.invalidateImport();
          store.saveFailure = retained.failure ?? null; store.error = retained.error ?? "";
          store.preview = null; store.result = null;
          if (options.onlineView) store.reconcileOnline();
          else if (retained.creating ? !!asset : !sameDiskValue(asset,JSON.parse(retained.snapshot))) {
            const token = generation;
            store.diskConflict = { reason:asset ? "changed":"deleted", name:(store.dataset ?? store.suite)!.name,
              restore: () => {
                if (generation !== token) return;
                store.discard();
                store.dataset = kind === "dataset" && asset ? clone(asset as DatasetAsset) : null;
                store.suite = kind === "suite" && asset ? clone(asset as SuiteAsset) : null;
                store.snapshot = asset ? JSON.stringify(asset) : "";
              } };
          }
          return true;
        }
        generation++; store.dataset = asset && kind === "dataset" ? clone(asset as DatasetAsset) : null; store.suite = asset && kind === "suite" ? clone(asset as SuiteAsset) : null;
        store.snapshot = asset ? JSON.stringify(asset) : ""; store.creating = false; store.preview = null; store.result = null; store.importPreview = null; store.error = ""; store.busy = false; store.running = !!activeRun;
        store.diskConflict = null; store.saveFailure = null;
        store.pendingDatasetColumns = null; store.invalidCells = {};
        return true;
      });
    },
    async newDataset(name: string) {
      writable(); if (options.retainDrafts ? store.busy || store.running || !!store.diskConflict : !store.confirmLeave()) return false;
      return navigate(() => {
        writable();
        retain(); store.importText = ""; store.importFormat = "json"; store.pendingDatasetColumns = null; store.invalidCells = {}; store.saveFailure = null; store.error = "";
        store.onlineConflict = null; store.detached = false;
        generation++; store.dataset = { formatVersion: 1, id: crypto.randomUUID(), name, columns: [], rows: [] }; store.suite = null; store.creating = true; store.snapshot = ""; store.importPreview = null; store.preview = null; store.result = null; store.busy = false; store.running = !!activeRun; return true;
      });
    },
    async newSuite(name: string) {
      writable(); if (options.retainDrafts ? store.busy || store.running || !!store.diskConflict : !store.confirmLeave()) return false;
      return navigate(() => {
        writable();
        retain(); store.importText = ""; store.importFormat = "json"; store.pendingDatasetColumns = null; store.invalidCells = {}; store.saveFailure = null; store.error = "";
        store.onlineConflict = null; store.detached = false;
        generation++; store.suite = { formatVersion: 1, id: crypto.randomUUID(), name, tags: [], failFast: false, reporters: ["html"], selection: { kind: "explicit", entries: [] } }; store.dataset = null; store.creating = true; store.snapshot = ""; store.importPreview = null; store.preview = null; store.result = null; store.busy = false; store.running = !!activeRun; return true;
      });
    },
    async save() {
      if (store.busy) return;
      if (store.onlineConflict) throw new Error("version_conflict");
      writable(); if (Object.keys(store.invalidCells).length || store.pendingDatasetColumns !== null) throw new Error("incomplete-dataset-cells");
      if (!store.assetDirty) { if (store.suite) { alternate.delete(store.suite); store.suite = clone(store.suite); } return; }
      const token = generation; const asset = clone(store.dataset ?? store.suite); if (!asset) return;
      if (store.diskConflict) throw new Error("disk-draft-blocked");
      const currentDisk = diskEpoch;
      const context = clone(store.view!.context); const savedSnapshot = JSON.stringify(asset); store.busy = true;
      store.saveFailure = null;
      try {
        const view = store.dataset
          ? await api.saveDataset({ context, locator: { ...context.project, datasetId: asset.id }, asset: asset as DatasetAsset, create: store.creating })
          : await api.saveSuite({ context, locator: { ...context.project, suiteId: asset.id }, asset: asset as SuiteAsset, create: store.creating });
        if (token !== generation || currentDisk !== diskEpoch || !store.current) return;
        if (store.suite && JSON.stringify(store.suite) === savedSnapshot) alternate.delete(store.suite);
        store.view = view; store.snapshot = savedSnapshot; store.creating = false; store.detached = false; store.error = ""; store.preview = null;
      } catch (error) {
        if (token === generation && currentDisk === diskEpoch) {
          if (error instanceof LocalWorkspaceError) {
            store.saveFailure = error.failure;
            store.error = error.failure.reason;
          } else store.error = options.onlineView && message(error).includes("version_conflict") ? "onlineTesting.saveBlocked" : message(error);
        }
        throw error;
      }
      finally { if (token === generation) { store.busy = false; store.reconcileOnline(); } }
    },
    async remove(confirmDelete: (name: string) => boolean = () => false) {
      if (store.busy || store.creating || store.onlineConflict) return;
      if (store.diskConflict) throw new Error("disk-draft-blocked");
      writable();
      const selected = store.dataset ?? store.suite;
      const revision = store.view?.context.revision;
      if (!selected || !confirmDelete(selected.name)) return;
      return navigate(async () => {
        writable();
        if (selected !== (store.dataset ?? store.suite) || revision !== store.view?.context.revision) return;
        const token = generation; const context = clone(store.view!.context);
        const target = store.dataset ? { kind: "dataset" as const, locator: { ...context.project, datasetId: store.dataset.id } } : store.suite ? { kind: "suite" as const, locator: { ...context.project, suiteId: store.suite.id } } : null;
        if (!target) return;
        if (options.onlineView) store.busy = true;
        const view = await api.deleteTestingAsset({ context, target }).finally(() => {
          if (options.onlineView && generation === token) store.busy = false;
        });
        if (token !== generation || !store.current) return;
        store.view = view; store.dataset = null; store.suite = null; store.snapshot = ""; store.creating = false; store.preview = null; store.result = null; generation++;
        store.pendingDatasetColumns = null; store.invalidCells = {};
      });
    },
    async previewImport(format: "csv" | "json", content: string) {
      writable(); store.invalidateImport();
      const token = generation, request = importSequence, before = importState();
      const current = () => token === generation && request === importSequence && store.current && importState() === before;
      try {
        const preview = await api.importDataset({ context: clone(store.view!.context), format, content });
        if (current()) { importBasis = before; store.importPreview = preview; }
      } catch (error) { if (current()) throw error; }
    },
    invalidateImport() { importSequence++; importBasis = ''; store.importPreview = null; },
    applyImport(append = false) {
      writable();
      const preview = store.importPreview;
      if (!store.dataset || !preview || importState() !== importBasis) { store.invalidateImport(); return; }
      const next = append ? {
        columns: Array.from(new Set([...store.dataset.columns,...preview.columns])),
        rows: [...store.dataset.rows,...preview.rows]
      } : preview;
      if (next.rows.length > 10000 || next.columns.length > 256) return;
      store.invalidateImport(); store.importText = "";
      Object.assign(store.dataset, clone(next)); store.pendingDatasetColumns = null; store.invalidCells = {};
    },
    async exportDataset(format: "csv" | "json") {
      if (!store.current || !store.view || !store.dataset || store.dirty) throw new Error("Save dataset before export");
      const token = generation; const result = await api.exportDataset({ context: clone(store.view.context), locator: { ...store.view.context.project, datasetId: store.dataset.id }, format });
      return token === generation && store.current ? result : null;
    },
    recordVerdict(id:string,value:string){verdicts.set(draftKey("suite",id),value);},
    async refreshCases(){
      if (options.onlineView) { store.reconcileOnline(); return; }
      const view=store.view,token=generation;
      if(!view || !store.current)return;
      const updated=await api.listTestingAssets({root:view.context.root,project:clone(view.context.project)});
      if(store.view!==view || !store.current || generation!==token)return;
      view.cases=updated.cases;
      view.collections=updated.collections;
      store.invalidatePreview();
      // A case save moves the project revision too. Rebase only if the selected asset has not changed.
      const asset=store.suite??store.dataset;
      if(store.diskConflict||store.saveFailure)return;
      if(!asset) {
        // The next new asset must start from the revision following the case save.
        if(!store.dirty)store.view=updated;
        return;
      }
      const saved=(store.suite?updated.suites:updated.datasets).find(item=>item.id===asset.id);
      if(store.creating ? !!saved : !store.snapshot || !sameDiskValue(saved,JSON.parse(store.snapshot)))return;
      store.view=updated;
    },
    async refresh() {
      if (options.onlineView) { store.reconcileOnline(); return; }
      if (!store.current || !store.view || store.dirty) return;
      const token = generation; const context = clone(store.view.context);
      const draft = JSON.stringify(store.dataset ?? store.suite);
      const snapshot = store.snapshot;
      const view = await api.listTestingAssets({ root: context.root, project: context.project });
      if (generation !== token || !store.current || store.dirty || store.snapshot !== snapshot || JSON.stringify(store.dataset ?? store.suite) !== draft) return;
      const datasetId = store.dataset?.id; const suiteId = store.suite?.id;
      store.view = view;
      if (datasetId) store.dataset = clone(view.datasets.find(item => item.id === datasetId) ?? null);
      if (suiteId) store.suite = clone(view.suites.find(item => item.id === suiteId) ?? null);
      store.snapshot = JSON.stringify(store.dataset ?? store.suite); store.preview = null;
    },
    async reconcileDiskRefresh(receipt: WorkspaceRefreshResult, isCurrent: () => boolean) {
      diskEpoch++;
      const readEpoch = diskEpoch;
      const context = store.view?.context;
      if (!context || context.root !== receipt.root) return;
      const scope = key(context.root, context.project);
      const before = diskProject(receipt.previousWorkspace, context.project);
      const after = diskProject(receipt.workspace, context.project);
      const view = after ? await api.listTestingAssets({ root: context.root, project: context.project }).catch(() => null) : null;
      if (!isCurrent() || activeKey !== scope || readEpoch !== diskEpoch || (view && view.context.revision !== receipt.revision)) return;
      if (store.error === store.saveFailure?.reason) store.error = "";
      store.saveFailure = null;
      if (view) store.view = view;
      const current = store.dataset ?? store.suite;
      if (!current) return;
      const isDataset = store.dataset !== null;
      const incoming = isDataset ? after?.datasets?.find((item) => item.id === current.id) : after?.suites?.find((item) => item.id === current.id);
      const draftChanged = store.creating ? !!incoming : !sameDiskValue(JSON.parse(store.snapshot), incoming);
      const dependenciesChanged = store.suite
        ? !sameDiskValue(localTestingDependencies(receipt.previousWorkspace, before, context.project, undefined, store.suite),
          localTestingDependencies(receipt.workspace, after, context.project, undefined, store.suite))
        : false;
      const epoch = diskEpoch, token = generation;
      const restore = () => {
        if (epoch !== diskEpoch || token !== generation || activeKey !== scope || !isCurrent()) return;
        if (isDataset) store.dataset = incoming ? clone(incoming as DatasetAsset) : null;
        else store.suite = incoming ? clone(incoming as SuiteAsset) : null;
        store.snapshot = incoming ? JSON.stringify(incoming) : "";
        store.creating = false;
        store.diskConflict = null;
        store.saveFailure = null;
        store.error = "";
        store.importPreview = null;
        store.pendingDatasetColumns = null; store.invalidCells = {};
        store.preview = null;
      };
      if (store.dirty && (store.diskConflict || !view || draftChanged || dependenciesChanged)) {
        store.diskConflict = {
          reason: !after || (!incoming && !store.creating) ? "deleted" : !view ? "unverified" : "changed",
          name: current.name,
          ...(view || !after ? { restore } : {}),
        };
      } else if (!store.dirty && (view || !after)) restore();
    },
    invalidatePreview() { previewSequence++; store.previewing = false; store.preview = null; },
    async previewSuite(overrides: SuiteRunOverrides = {}) {
      const input = suiteInput(overrides);
      store.invalidatePreview();
      store.previewing = true;
      const sequence = previewSequence, token = generation;
      const basis = () => JSON.stringify([store.view?.context,store.suite,overrides]);
      const saved = basis();
      const current = () => sequence === previewSequence && token === generation && store.current && !store.dirty && saved === basis();
      try {
        const value = await api.previewSuite(input);
        if (current()) { store.preview = value; store.error = ""; }
      } catch (error) {
        if (!current()) return;
        store.error = message(error); throw error;
      } finally {
        if (sequence === previewSequence) store.previewing = false;
      }
    },
    async run(overrides: SuiteRunOverrides = {}, saved?: SavedSuiteLaunch) {
      if (activeRun || changing || (!saved && store.previewing)) return;
      const input = suiteInput(overrides, saved);
      const shown = saved ? saved.preview : store.preview;
      if (shown) {
        input.expectedDataDigest = shown.dataDigest;
        input.expectedPreviewDigest = shown.previewDigest;
      }
      const token = generation, sequence = previewSequence;
      const basis = JSON.stringify([store.suite, input.context.revision, !!overrides.allowDraft, overrides.environmentId ?? ""]);
      let output: SuiteOutput | undefined;
      const execution = { input, fromLaunch: !!saved, completion: Promise.resolve(), cancel: () => api.cancelSuite(clone(input)) };
      activeRun = execution; store.runningSuiteId=input.locator.suiteId; store.running = true; store.result = null;
      execution.completion = (async () => {
        try { output = await api.runSuite(input); if (token === generation && store.current && store.suite?.id === input.locator.suiteId) { if(output.result.suite?.verdict) verdicts.set(draftKey("suite",input.locator.suiteId),output.result.suite.verdict); store.resultBasis = basis; store.result = output; store.error = ""; } }
        catch (error) {
          if (!saved && token === generation && sequence === previewSequence && store.current && !store.dirty) {
            const reason = message(error);
            if (/run-launch-preview-(changed|required)/.test(reason)) {
              // Keep the launch reserved until the replacement is visible. Never retry execution.
              await store.previewSuite(overrides);
            } else if (reason.includes("run-launch-source-unavailable")) store.invalidatePreview();
            else store.error = reason;
          }
          throw error;
        }
        finally { if (activeRun === execution) { activeRun = null; store.runningSuiteId=""; store.running = false; } }
      })();
      await execution.completion;
      return output;
    },
    async cancel(suiteId?:string) {
      if (suiteId && suiteId !== store.runningSuiteId) return;
      if (activeRun && store.current && store.view && key(store.view.context.root, store.view.context.project) === key(activeRun.input.context.root, activeRun.input.context.project)) await stopRun();
    },
    async inspectEvidence(identity: EvidenceIdentity) {
      if (!store.current || !store.view) throw new Error("当前项目不可用");
      return api.inspectEvidence({ context: clone(store.view.context), identity: clone(identity), invocationId: crypto.randomUUID() });
    },
    async rerunEvidence(identity: EvidenceIdentity, expectedPreviewDigest?: string) {
      if (activeRun || changing) return;
      if (!store.current || !store.view || store.dirty) throw new Error("请先保存或丢弃当前草稿；重跑不会自动保存");
      const input: EvidenceInvocation = clone({ context: store.view.context, identity, invocationId: crypto.randomUUID(), expectedPreviewDigest }); const token = generation;
      let started = false, cancelled = false;
      const suiteReport = store.result;
      if (!suiteReport || !store.suite) return;
      const requestCancel=evidenceStop(async()=>{
        if(!started){cancelled=true;return true;}
        return api.cancelEvidence(clone(input));
      });
      const execution = { input, completion: Promise.resolve(), cancel: async () => {
        const accepted=await requestCancel();
        const attempt=suiteReport.rerun;
        if(attempt && attempt.input.invocationId===input.invocationId && !attempt.result && !attempt.failed)
          attempt.cancelUnconfirmed=!accepted;
        return accepted;
      } };
      activeRun = execution;
      store.runningSuiteId = store.suite.id;
      store.running = true;
      suiteReport.rerun = { input };
      const current = () => token === generation && store.current && store.result === suiteReport;
      execution.completion = (async () => {
        try {
          if (options.guardEvidence) {
            const scope = await api.inspectEvidence(input);
            if (cancelled || !current()) { delete suiteReport.rerun; return; }
            options.guardEvidence(input, scope);
          }
          started = true;
          const result = await api.rerunEvidence(input);
          if (current()) { suiteReport.rerun = { input, result }; store.error = ""; }
        }
        catch (error) {
          if (current()) { store.error = message(error); suiteReport.rerun = { input, failed: true }; }
          throw error;
        }
        finally { if (activeRun === execution) { activeRun = null; store.runningSuiteId=""; store.running = false; } }
      })();
      return execution.completion;
    },
  });
  function rebaseOnline(view: TestingAssets) {
    if (key(view.context.root, view.context.project) !== activeKey || !store.current) return;
    const changed = view.context.revision !== store.view?.context.revision;
    store.validateSelection(view);
    store.view = view;
    if (changed) {
      store.invalidateImport(); store.invalidatePreview();
      if (store.error === "onlineTesting.saveBlocked") store.error = "";
    }
    const draft = store.dataset ?? store.suite;
    if (!draft || store.creating || !store.snapshot) return;
    const latest = (store.dataset ? view.datasets : view.suites).find(item => item.id === draft.id);
    if (!latest) return;
    const base = JSON.parse(store.snapshot) as DatasetAsset | SuiteAsset;
    if (sameDiskValue(base, latest)) { store.onlineConflict = null; return; }
    const unfinished = store.pendingDatasetColumns !== null || Object.keys(store.invalidCells).length > 0;
    function accept(asset: DatasetAsset | SuiteAsset) {
      if ("rows" in asset) store.dataset = asset;
      else {
        const backup = store.suite && alternate.get(store.suite);
        store.suite = asset;
        if (backup) alternate.set(store.suite, backup);
      }
      store.snapshot = JSON.stringify(latest);
      store.onlineConflict = null; store.error = "";
      store.invalidateImport(); store.invalidatePreview();
    }
    const { merged, differences } = mergeTestingDraft(base, draft, latest, unfinished);
    if (!differences.length) { accept(merged); return; }
    const token = generation;
    const resolve: TestingDraftConflict["resolve"] = choices => {
      if (token !== generation || store.onlineConflict?.resolve !== resolve || store.busy || store.projectReadOnly
        || view.context.revision !== options.onlineView?.().context.revision
        || differences.some(({ id }) => choices[id] !== "mine" && choices[id] !== "latest")) return false;
      const result = mergeTestingDraft(base, draft, latest, unfinished, choices);
      if (!sameDiskValue(differences, result.differences)) return false;
      if (choices.table === "latest") { store.invalidCells = {}; store.pendingDatasetColumns = null; }
      accept(result.merged);
      return true;
    };
    store.onlineConflict = { differences, resolve };
  }
  async function stopRun(): Promise<void> {
    const execution = activeRun;
    if (!execution) return;
    await execution.cancel();
    // Keep the handle until the runner has closed its owned resources, even if cancellation
    // reports an already-completed invocation or the run finishes with an aborted error.
    await execution.completion.catch(() => {});
  }
  async function navigate<T>(change: () => T | Promise<T>): Promise<T | false> {
    const token = ++navigation; const scope = activeKey;
    const draft = JSON.stringify(store.dataset ?? store.suite); changing++; store.transitioning = true;
    try {
      if (!activeRun?.fromLaunch) await stopRun();
      if (navigation !== token || activeKey !== scope) return false;
      if (JSON.stringify(store.dataset ?? store.suite) !== draft && store.dirty && !store.confirmLeave(false)) return false;
      return await change();
    } finally { changing--; store.transitioning = changing > 0; }
  }
  function message(error: unknown) { return error instanceof Error ? error.message : String(error); }
  function importState() { return JSON.stringify([activeKey, store.view?.context.revision, store.dataset, store.invalidCells, store.pendingDatasetColumns]); }
  function writable() { if (!store.current || store.onlineConflict || readonlyOverride || store.view?.readOnly || options.getActive?.()?.readOnly) throw new Error("Testing project is read-only"); }
  function suiteInput(overrides: SuiteRunOverrides, saved?: SavedSuiteLaunch): SuiteInvocation {
    const context = saved?.context ?? store.view?.context, suiteId = saved?.suiteId ?? store.suite?.id;
    if (!store.current || !context || !suiteId || key(context.root, context.project) !== activeKey
      || (store.suite?.id === suiteId && store.dirty)) throw new Error("Save suite before preview/run");
    const { reporters, ...values } = overrides;
    return clone({ context, locator: { ...context.project, suiteId }, evidenceMode: store.evidenceMode, overrides: { ...values, ...(reporters ? { reporters: [...reporters] } : {}) }, invocationId: crypto.randomUUID() });
  }
  return store;
}
export type TestingStore = ReturnType<typeof createTestingStore>;
