import { displayCollections } from "../../../shared/directoryOrder.js";
import { assertContractPreview, contractPreview } from "../../../shared/contractPreview.js";
import { workflowUsages } from "../../../shared/workflowUsages.js";
import { guardWorkflowRemoval } from "@apitern/core/workflow/references";
import { testingWorkflows, testingEnvironments, stressLinks, suiteCaseChoices } from "../../../shared/testing.js";
import { shallowReactive, watch } from "vue";
import { hasValidCaseBindings, guardPublishedWorkflows, transitionWorkflowStatus, validateEnablement, ContractProjectSchema, DatasetAssetSchema, SuiteAssetSchema, WorkflowSchema, ModelAssetSchema, ComponentAssetSchema } from "@apitern/core/schema";
import { createProjectAssetContext } from "@apitern/core/assets/context";
import type { ContractWorkspace, ContractProject, ContractCollection, ContractFolder, ApiAsset, Workflow, DatasetAsset, SuiteAsset } from "@apitern/core";
import { findProjectSaveApi, sameProjectSaveValue, type ProjectApiTarget } from "@apitern/core/collaboration/project-save";
import type { ApiccApi, ApiDetail, CreateComponentInput, CreateModelInput } from "../../../shared/types.js";
import type { TestingAssets, TestingContext } from "../../../shared/testing.js";
import type { OnlineExecutionContext, OnlineProjectView } from "../../../shared/online/execution.js";
import { environmentDraftsFor, evictEnvironmentDrafts, hasEnvironmentDrafts } from "./environmentDrafts.js";
import type { ApiLocator, ProjectLocator } from "../../../shared/locations.js";
import { toTreeNode } from "../../../main/tree.js"; // Pure DTO projection shared with the main process.
import { useWorkspaceStore } from "./workspace.js";
import { useEnvsStore } from "./envs.js";
import { createTestingStore } from "./testing.js";
import { useWorkflowDesignStore } from "./workflowDesign.js";
import { useWfListStore } from "./wfList.js";
import { useEditorStore } from "./editor.js";
import { mergeIndependentDrafts } from "./editorDiskRefresh.js";
import { useCasesStore } from "./cases.js";
import { useAssetsStore } from "./assets.js";
import { createProjectAssetDrafts, discardProjectAssetDrafts, hasInactiveProtocolEdits, hasProjectAssetDrafts, type ProjectAssetDrafts } from "./assetDrafts.js";
import { CredentialMutationResultSchema, CredentialStatusResultSchema } from "../../../shared/credentials.js";
import type { OnlineExecutionStore } from "./onlineExecution.js";
import { OnlineDatasetContentSchema } from "../../../shared/online/execution.js";
import { z } from "zod";
import { apiSessionKey, projectSessionKey } from "./localIdentity.js";
import { acceptOnlineApiBaseline, extendOnlineAssetBaseline, rebaseDraftFields, rebaseOnlineApiDraft } from './onlineAssetBaseline.js';
import { carryBodyDrafts, hasAssetBodyEdits } from "../lib/requestBody.js";
import { apiConflictReview, type ReviewScope } from "./apiConflictReview.js";

/** Reuses the existing business editors. Every mutation is captured against the explicit
 * online scope/version and saved with the atomic assets API. The renderer-only root key
 * distinguishes editor sessions; it is never a filesystem path or an IPC local-session input. */
export function createOnlineProjectAdapter(execution: OnlineExecutionStore, api: ApiccApi, readOnly: () => boolean, confirmDiscard: () => boolean,
  stressState?: () => { dirty: boolean; saving: boolean } | undefined) {
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const editorRoot = () => execution.context ? `online:${JSON.stringify(execution.context)}` : "";
  const locator = () => { if (!execution.context || !execution.project) throw new Error("online-project-unavailable"); return { workspaceId: execution.context.scope.workspaceId, groupId: execution.context.scope.groupId, projectId: execution.project.id }; };
  const project = () => { if (!execution.project) throw new Error("online-project-unavailable"); return execution.project; };
  const confirmed = () => {
    const model = execution.confirmedProject();
    if (!model) throw new Error("online-project-unavailable");
    return model;
  };
  const context = () => ({ root: editorRoot(), project: locator(), revision: execution.view!.assets.version });
  function assertDatasetContext(input: TestingContext) {
    const current = locator();
    if (input.root !== editorRoot() || input.project.workspaceId !== current.workspaceId || input.project.groupId !== current.groupId || input.project.projectId !== current.projectId) throw new Error("online-session-changed");
  }
  const facade = (): ContractWorkspace => ({ formatVersion: 1, id: locator().workspaceId, name: project().name, variables: {}, groups: [{ id: locator().groupId, name: project().name, default: true, projects: [clone(project())] }] });
  async function change(edit: (draft: ReturnType<typeof project>) => void) {
    if (readOnly()) throw new Error("online-project-read-only");
    const scope = editorRoot(); const draft = clone(project()); edit(draft);
    if (scope !== editorRoot()) throw new Error("online-session-changed");
    await execution.saveProject(ContractProjectSchema.parse(draft));
  }
  function apiEntries() {
    const entries: Array<{ locator: ApiLocator; asset: ApiAsset }> = [];
    for (const collection of displayCollections(project())) {
      const visit = (container: ContractCollection | ContractFolder, folders: string[]) => {
        for (const folder of container.folders) visit(folder, [...folders, folder.id]);
        for (const asset of container.apis) entries.push({ locator: { ...locator(), collectionId: collection.id, folderIds: folders, apiId: asset.contract.id }, asset });
      }; visit(collection, []);
    }
    return entries;
  }
  const apiTarget = (where: ApiLocator): ProjectApiTarget => ({ collectionId: where.collectionId, folderIds: [...where.folderIds], apiId: where.apiId });
  function assertProjectScope(where: ProjectLocator) {
    if (!sameProjectSaveValue(where, locator())) throw new Error("online-session-changed");
  }
  function assetReferences(id: string) {
    return createProjectAssetContext({ projectId: project().id, assets: apiEntries().map(entry => entry.asset),
      models: project().models, components: project().components, datasets: project().datasets, suites: project().suites, project: project() }).referencesTo(id);
  }
  const assertApiScope = (where: ProjectLocator) => {
    const current = locator();
    if (where.workspaceId !== current.workspaceId || where.groupId !== current.groupId || where.projectId !== current.projectId) throw new Error("online-session-changed");
  };
  async function readBindingApi(where: ApiLocator): Promise<Pick<ApiDetail, "api">> {
    assertApiScope(where);
    const asset = findProjectSaveApi(project(), apiTarget(where));
    if (!asset) throw new Error("api-not-found");
    return { api: asset };
  }
  const apiBaselines = new Map<string, { project: ContractProject; version: string }>();
  function captureApi(where: ApiLocator, draft: ApiAsset | ApiAsset["cases"][number], expected?: string) {
    if (readOnly()) throw new Error("online-project-read-only");
    assertApiScope(where);
    const root = editorRoot(), key = apiSessionKey(root, where);
    const session = editor.sessions[key];
    const target = apiTarget(where);
    const baseline = session ? JSON.parse(session.snapshot) as ApiAsset : findProjectSaveApi(apiBaselines.get(key)?.project ?? confirmed(), target);
    if (!baseline || session && expected && expected !== session.sourceApiRevision) throw new Error("version_conflict");
    // Saving documentation or a different case must not freeze every newly
    // available model or dataset before it has ever been selected.
    const referenced = "contract" in draft ? draft : { ...baseline, cases: [draft] };
    const current = confirmed();
    return { key, session, target, baseline, version: apiBaselines.get(key)?.version ?? execution.view!.assets.version,
      project: extendOnlineAssetBaseline(apiBaselines.get(key)?.project ?? current, current, referenced) };
  }
  function reviewEdit(fixed: ReturnType<typeof captureApi>, scope: ReviewScope, view: OnlineProjectView, dependency: boolean) {
    const slot = fixed.session, project = view.project;
    const current = () => slot && !readOnly() && slot.root === editorRoot() && editor.activeKey === fixed.key
      && editor.sessions[fixed.key] === slot && sameProjectSaveValue(JSON.parse(slot.snapshot), fixed.baseline);
    if (!project || !slot || !current()) return;
    const draft = clone(slot.api);
    const latest = findProjectSaveApi(project, fixed.target);
    return apiConflictReview({ baseline: fixed.baseline, latest, draft, scope, dependency, commit: (next, accepted) => {
      if (!current() || !sameProjectSaveValue(draft, slot.api)) return false;
      slot.api = carryBodyDrafts(slot.api, next);
      slot.snapshot = JSON.stringify(accepted);
      slot.sourceApiRevision = view.assets.manifestHash;
      slot.sourceProjectRevision = view.assets.manifestHash;
      apiBaselines.set(fixed.key, { project: acceptOnlineApiBaseline(dependency ? project : fixed.project, fixed.target, accepted),
        version: view.assets.version });
      return true;
    } });
  }
  const workflowReceipts = new Map<string, { signature: string; workflow: Workflow }>();
  const credentialAction = async (action: "put" | "remove" | "status", ref: import("@apitern/core").SecretRef, value?: string, expectedVersion?: string, projectOnly = false) => {
    if (!execution.context) throw new Error("online-project-unavailable");
    const storage = !projectOnly && execution.localOnlyRefIds.includes(ref.id) ? "local" : "project";
    if (action !== "status" && (storage === "local") !== (expectedVersion === undefined)) throw new Error("credential-context-changed");
    const raw = await api.onlineExecution({ operation: "credential", context: clone(execution.context), action, ref, contractProjectId: project().id, storage, expectedVersion, ...(value === undefined ? {} : { value }) });
    return action === "status" ? CredentialStatusResultSchema.parse(raw) : CredentialMutationResultSchema.parse(raw);
  };
  const projectCredentials: Pick<ApiccApi, "credentialStatus" | "credentialPut" | "credentialRemove"> = {
    credentialStatus: async input => CredentialStatusResultSchema.parse(await credentialAction("status", input.ref, undefined, undefined, true)),
    credentialPut: async input => CredentialMutationResultSchema.parse(await credentialAction("put", input.ref, input.value, input.expectedVersion, true)),
    credentialRemove: async input => CredentialMutationResultSchema.parse(await credentialAction("remove", input.ref, undefined, input.expectedVersion, true)),
  };
  function testingView(): TestingAssets {
    const applied = execution.confirmedProject() ?? project(), latest = execution.latestView?.problems.length ? null : execution.latestView?.project;
    const datasetIds = latest && new Set(latest.datasets?.map(asset => asset.id));
    const suiteIds = latest && new Set(latest.suites?.map(asset => asset.id));
    return {
      context: context(), readOnly: readOnly(),
      datasets: clone((applied.datasets ?? []).filter(asset => !datasetIds || datasetIds.has(asset.id))),
      suites: clone((applied.suites ?? []).filter(asset => !suiteIds || suiteIds.has(asset.id))),
      environments: testingEnvironments(applied),
      collections: displayCollections(applied).map(({ id, name }) => ({ id, name })),
      workflows: testingWorkflows(applied),
      cases: suiteCaseChoices(applied, locator()), stressLinks:stressLinks(applied),
    };
  }
  async function writeTestingAsset(input: TestingContext, where: ProjectLocator, list: "datasets" | "suites", id: string,
    asset?: DatasetAsset | SuiteAsset, create = false) {
    assertDatasetContext(input);
    assertApiScope(where);
    if (readOnly() || execution.projectAccessLost || !execution.visible) throw new Error("online-project-read-only");
    if (asset && asset.id !== id) throw new Error("online-session-changed");
    if (input.revision !== execution.view?.assets.version || execution.hasProjectUpdates) throw new Error("version_conflict");
    // Only edit the accepted project. Never promote an unrelated whole-project draft
    // or append an update to an object that has already been removed.
    const draft = clone(confirmed());
    const items: (DatasetAsset | SuiteAsset)[] = draft[list] ??= [];
    const index = items.findIndex(item => item.id === id);
    if (create !== (index < 0)) throw new Error("version_conflict");
    if (!asset) items.splice(index, 1);
    else if (create) items.push(asset);
    else items[index] = asset;
    try { await execution.saveProject(ContractProjectSchema.parse(draft), "api-buffer"); }
    catch (error) {
      if (input.root === editorRoot() && /version_conflict|forbidden|online-project-access-lost/.test(String(error)))
        await execution.checkForUpdates();
      throw error;
    }
    if (input.root !== editorRoot() || execution.projectAccessLost) throw new Error("online-session-changed");
    return testingView();
  }
  // Reuse the draft identity across retries. A write may have succeeded even
  // if the user switched projects before its acknowledgement arrived.
  async function createModel(where: ProjectLocator, input: CreateModelInput, id: string = crypto.randomUUID()) {
    assertProjectScope(where);
    const asset = ModelAssetSchema.parse({ ...clone(input), formatVersion: 1, id });
    const saved = confirmed().models.find(row => row.id === id);
    if (saved && sameProjectSaveValue(saved, asset)) return clone(saved);
    if (project().models.some(row => row.id === id)) throw new Error("version_conflict");
    await change(draft => { draft.models.push(asset); });
    return clone(asset);
  }
  async function createComponent(where: ProjectLocator, input: CreateComponentInput, id: string = crypto.randomUUID()) {
    assertProjectScope(where);
    const asset = ComponentAssetSchema.parse({ ...clone(input), formatVersion: 1, id });
    const saved = confirmed().components.find(row => row.id === id);
    if (saved && sameProjectSaveValue(saved, asset)) return clone(saved);
    if (project().components.some(row => row.id === id)) throw new Error("version_conflict");
    await change(draft => { draft.components.push(asset); });
    return clone(asset);
  }
  const operations: Partial<ApiccApi> = {
    onlineExecution: input => api.onlineExecution(input),
    protocolMarket: input => api.protocolMarket(input),
    debugPickFile: () => api.debugPickFile(),
    debugSaveProjected: (name, content) => api.debugSaveProjected(name, content),
    modelList: async where => { assertProjectScope(where); return clone(project().models); },
    componentList: async where => { assertProjectScope(where); return clone(project().components); },
    assetReferences: async (where, id) => { assertProjectScope(where); return clone(assetReferences(id)); },
    modelCreate: createModel,
    modelSave: async (where, input) => {
      const { modelId, ...owner } = where;
      assertProjectScope(owner);
      const asset = ModelAssetSchema.parse(input);
      if (asset.id !== modelId) throw new Error("online-session-changed");
      await change(draft => {
        const index = draft.models.findIndex(item => item.id === modelId);
        if (index < 0) throw new Error("model-not-found");
        draft.models[index] = clone(asset);
      });
      return clone(asset);
    },
    componentCreate: createComponent,
    componentSave: async (where, input) => {
      const { componentId, componentKind, ...owner } = where;
      assertProjectScope(owner);
      const asset = ComponentAssetSchema.parse(input);
      if (asset.id !== componentId || asset.kind !== componentKind) throw new Error("online-session-changed");
      await change(draft => {
        const index = draft.components.findIndex(item => item.id === componentId && item.kind === componentKind);
        if (index < 0) throw new Error("component-not-found");
        draft.components[index] = clone(asset);
      });
      return clone(asset);
    },
    importDataset: async input => {
      assertDatasetContext(input.context);
      if (!execution.context) throw new Error("online-session-changed");
      const captured = editorRoot(); const revision = execution.view!.assets.version;
      const result = await api.onlineExecution({ context: clone(execution.context), operation: "datasetImport", content: input.content, format: input.format });
      if (captured !== editorRoot() || revision !== execution.view?.assets.version) throw new Error("online-session-changed");
      return OnlineDatasetContentSchema.parse(result);
    },
    exportDataset: async input => {
      assertDatasetContext(input.context);
      const current = locator();
      if (!execution.context || input.locator.workspaceId !== current.workspaceId || input.locator.groupId !== current.groupId || input.locator.projectId !== current.projectId) throw new Error("online-session-changed");
      const captured = editorRoot(); const revision = execution.view!.assets.version;
      const result = await api.onlineExecution({ context: clone(execution.context), operation: "datasetExport", expectedVersion:input.context.revision, datasetId: input.locator.datasetId, format: input.format });
      if (captured !== editorRoot() || revision !== execution.view?.assets.version) throw new Error("online-session-changed");
      return z.string().parse(result);
    },
    treeGet: async () => toTreeNode(facade()),
    globalsGet: async () => ({ variables: clone(project().variables), ...clone(project().globals) }),
    globalsSave: async (_locator, globals) => { await change(draft => { draft.variables = clone(globals.variables); const { variables: _variables, ...params } = globals; draft.globals = params; }); return globals; },
    envCreate: async input => { const env = { id: crypto.randomUUID(), name: input.name, variables: {}, baseUrls: {}, ...(input.extends ? { extends: input.extends } : {}) }; await change(draft => { draft.environments.push(env); }); return env; },
    envVarsSave: async (where, variables) => { await change(draft => { const env = draft.environments.find(env => env.id === where.environmentId); if (!env) throw new Error("environment-not-found"); env.variables = clone(variables); }); return clone(project().environments.find(env => env.id === where.environmentId)!); },
    envBaseUrlsSave: async (where, baseUrls) => { await change(draft => { const env = draft.environments.find(env => env.id === where.environmentId); if (!env) throw new Error("environment-not-found"); env.baseUrls = clone(baseUrls); }); return clone(project().environments.find(env => env.id === where.environmentId)!); },
    nodeDelete: async input => {
      if (input.kind !== "environment" && input.kind !== "model" && input.kind !== "component") throw new Error("online-editor-operation-unavailable");
      const { workspaceId, groupId, projectId } = input.locator;
      assertProjectScope({ workspaceId, groupId, projectId });
      if (input.kind === "environment") { await change(draft => { draft.environments = draft.environments.filter(env => env.id !== input.locator.environmentId); }); return; }
      if (input.kind === "model") {
        const id = input.locator.modelId;
        if (assetReferences(id).length) throw new Error("asset-referenced");
        await change(draft => { draft.models = draft.models.filter(item => item.id !== id); }); return;
      }
      if (input.kind === "component") {
        const id = input.locator.componentId;
        if (assetReferences(id).length) throw new Error("asset-referenced");
        await change(draft => { draft.components = draft.components.filter(item => item.id !== id || item.kind !== input.locator.componentKind); }); return;
      }
      throw new Error("online-editor-operation-unavailable");
    },
    listTestingAssets: async () => testingView(), assertionOperators: () => api.assertionOperators(),
    saveDataset: input => writeTestingAsset(input.context, input.locator, "datasets", input.locator.datasetId, DatasetAssetSchema.parse(input.asset), input.create),
    saveSuite: input => writeTestingAsset(input.context, input.locator, "suites", input.locator.suiteId, SuiteAssetSchema.parse(input.asset), input.create),
    deleteTestingAsset: ({ context, target }) => target.kind === "dataset"
      ? writeTestingAsset(context, target.locator, "datasets", target.locator.datasetId)
      : writeTestingAsset(context, target.locator, "suites", target.locator.suiteId),
    wfList: async () => project().workflows.map(workflow => ({ consumers: workflowUsages(project(), workflow.id), id: workflow.id, name: workflow.name, status: workflow.status, locator: { ...locator(), workflowId: workflow.id } })),
    wfGet: async where => { const workflow = project().workflows.find(item => item.id === where.workflowId); if (!workflow) throw new Error("workflow-not-found"); return { workflow: clone(workflow), locator: where }; },
    wfCreate: async input => {
      if (readOnly()) throw new Error("online-project-read-only");
      const root = editorRoot();
      if (!sameProjectSaveValue(input.locator, locator())) throw new Error("online-session-changed");
      if (input.template) {
        const copy = WorkflowSchema.parse({ ...input.template, id: crypto.randomUUID(), name: input.name, status: "draft" });
        await change(draft => { draft.workflows.push(copy); });
        return copy;
      }
      const signature = input.name;
      const prior = workflowReceipts.get(root);
      if (prior?.signature === signature) { workflowReceipts.delete(root); return clone(prior.workflow); }
      const workflow = WorkflowSchema.parse({ id: crypto.randomUUID(), name: input.name, status: "draft",
        executionVersion: 2, nodes: [], edges: [] });
      const saved = await execution.saveAssetEdit({ kind: "workflow-create", workflow }, confirmed(), "workflow-create", workflow.name,
        () => workflowReceipts.set(root, { signature, workflow }));
      if (!saved) throw new Error("online-save-feedback");
      workflowReceipts.delete(root);
      return workflow;
    },
    wfRename: async (where, name) => {
      assertApiScope(where);
      if (!name.trim()) throw new Error("workflow-name-required");
      await change(draft => {
        const item = draft.workflows.find(w => w.id === where.workflowId);
        if (!item) throw new Error("workflow-not-found");
        item.name = name.trim();
      });
      return clone(project().workflows.find(w => w.id === where.workflowId)!);
    },
    wfSave: async (where, value) => {
      assertApiScope(where);
      const workflow = WorkflowSchema.parse(value);
      const original = confirmed().workflows.find(item => item.id === where.workflowId);
      if (!original || (workflowDesign.workflowId === where.workflowId && (workflowDesign.diskConflict ||
        !sameProjectSaveValue(original, JSON.parse(workflowDesign.snapshot))))) throw new Error("version_conflict");
      workflow.status = original.status;
       await change(draft => {
        const index = draft.workflows.findIndex(item => item.id === where.workflowId);
        if (index < 0 || workflow.id !== where.workflowId) throw new Error("workflow-not-found");
        draft.workflows[index] = workflow;
        guardPublishedWorkflows(project(),draft);
      });
      return clone(workflow);
    },
    wfSetStatus: async (where, status) => {
      assertApiScope(where);
      const current = project().workflows.find(item => item.id === where.workflowId);
      if (!current || (workflowDesign.workflowId === where.workflowId &&
        !sameProjectSaveValue(JSON.parse(workflowDesign.snapshot), current))) throw new Error("version_conflict");
      const validation = validateEnablement(current, facade(), project());
      if ((current.status === "draft" || status === "enabled") && !validation.ok)
        return { workflow: clone(current), errors: validation.errors, warnings: validation.warnings };
      const workflow = transitionWorkflowStatus(current, status, validation);
      await change(draft => { draft.workflows = draft.workflows.map(item => item.id === where.workflowId ? workflow : item); });
      return { workflow: clone(workflow), errors: [], warnings: validation.warnings };
    },
    wfDelete: async where => {
      assertApiScope(where);
      await change(draft => {
        guardWorkflowRemoval(draft, where.workflowId);
        draft.workflows = draft.workflows.filter(item => item.id !== where.workflowId);
      });
    },
    apiGet: async where => {
      assertApiScope(where);
      const root = editorRoot();
      await execution.checkForUpdates();
      if (root !== editorRoot()) throw new Error("online-session-changed");
      assertApiScope(where);
      const latest = execution.editorProject(true);
      const baseline = latest?.project ?? confirmed();
      const asset = findProjectSaveApi(baseline, apiTarget(where));
      if (!asset) throw new Error("api-not-found");
      const view = latest?.view ?? execution.view!;
      apiBaselines.set(apiSessionKey(root, where), { project: baseline, version: view.assets.version });
      return { api: clone(asset), locator: where, envs: project().environments.map(env => ({ id: env.id, name: env.name, locator: { ...locator(), environmentId: env.id } })),
        sourceApiRevision: view.assets.manifestHash, sourceProjectRevision: view.assets.manifestHash } satisfies ApiDetail;
    },
    apiSave: async (where, asset, expected, preview) => {
      const fixed = captureApi(where, asset, expected);
      const submitted = clone(asset);
      const append = preview?.kind === "append-contract-cases";
      let dependencies = fixed.project;
      if (preview?.kind === "append-contract-cases") {
        assertContractPreview(preview, contractPreview(where.projectId, fixed.baseline, confirmed()));
        // A refreshed preview can be newer than an open draft. Rebase only its
        // referenced definitions for this append, leaving the draft baseline intact.
        const replace = <T extends { id: string }>(existing: T[], reviewed: T[]) => {
          const byId = new Map(reviewed.map(item => [item.id, item]));
          return existing.map(item => byId.get(item.id) ?? item);
        };
        dependencies = { ...fixed.project, models: replace(fixed.project.models, preview.models),
          components: replace(fixed.project.components, preview.components) };
      }
      const saved = await execution.saveAssetEdit({ kind: "api", target: fixed.target, baseline: fixed.baseline, submitted,
        ...(preview?.kind === "update-contract-boundaries" ? { boundaryUpdates: preview.ids } : {}),
        ...(append ? { appendContractCases: true as const } : {}) },
        dependencies, JSON.stringify(["api", fixed.target]), fixed.baseline.contract.metadata.name, receipt => {
          const actual=receipt.project&&findProjectSaveApi(receipt.project,fixed.target);
          if(!actual||!receipt.project)throw new Error('online-project-unavailable');
          apiBaselines.set(fixed.key, { project: acceptOnlineApiBaseline(fixed.project,fixed.target,actual), version: receipt.assets.version });
          const original = editor.sessions[fixed.key];
          if (original && original === fixed.session) {
            original.api=rebaseOnlineApiDraft(receipt.project,fixed.target,append ? fixed.baseline : submitted,original.api);
            original.snapshot = JSON.stringify(actual);
            original.sourceApiRevision = receipt.assets.manifestHash;
            original.sourceProjectRevision = receipt.assets.manifestHash;
          }
        }, fixed.version, append ? undefined : (view, conflict) => reviewEdit(fixed, "api", view, conflict.reason === "dependency-changed"));
      if (!saved) throw new Error("online-save-feedback");
      const actual=saved.project&&findProjectSaveApi(saved.project,fixed.target);
      if(!actual)throw new Error('online-project-unavailable');
      return { api: clone(actual), sourceApiRevision: saved.assets.manifestHash, sourceProjectRevision: saved.assets.manifestHash };
    },
    caseDraftSave: async (where, value, expected, deletes) => {
      const fixed = captureApi(where, value, expected);
      if (!hasValidCaseBindings(value, fixed.project.components)) throw new Error("case-binding-invalid");
      const matches = (item: { id: string; scope: string }, target: { caseId: string; scope: string }) => item.id === target.caseId && item.scope === target.scope;
      const baseline = fixed.baseline.cases.find(item => matches(item, where)) ?? null;
      if (value.id !== where.caseId || value.scope !== where.scope) throw new Error("api-not-found");
      const explicit = (deletes ?? []).flatMap(item => {
        const deleted = fixed.baseline.cases.find(candidate => matches(candidate, item));
        return deleted ? [{ ...item, baseline: deleted }] : [];
      });
      if (explicit.length !== (deletes?.length ?? 0)) throw new Error("version_conflict");
      const submitted = clone(value);
      const previousScopes = fixed.session?.api.cases.filter(item => item.id === value.id).map(item => item.scope) ?? [];
      const acknowledged = (view: OnlineProjectView) => {
        const actual = view.project && findProjectSaveApi(view.project, fixed.target)?.cases.find(item => matches(item, where));
        if (!actual) throw new Error("online-project-unavailable");
        // The IPC schema canonicalizes field order. Keep the submitted order when only
        // that order changed, so the editor's serialized baseline still matches the draft.
        return clone(sameProjectSaveValue(actual, submitted) ? submitted : actual);
      };
      const saved = await execution.saveAssetEdit({ kind: "case", target: fixed.target, baseline, baselineRequest: fixed.baseline.contract.request,
        submitted, deletes: explicit }, fixed.project, JSON.stringify(["case", fixed.target, value.id]), value.name, receipt => {
        const original = editor.sessions[fixed.key];
        if (!original || original !== fixed.session) return;
        const asset = JSON.parse(original.snapshot) as ApiAsset;
        asset.cases = asset.cases.filter(item => !explicit.some(deleted => matches(item, deleted)));
        const index = asset.cases.findIndex(item => matches(item, where));
        const actual = acknowledged(receipt);
        if (index < 0) asset.cases.push(actual); else asset.cases[index] = actual;
        if (!sameProjectSaveValue(actual, submitted)) {
          const cases = original.api.cases.map(row => matches(row, where) ? rebaseDraftFields(submitted, row, actual) : row);
          original.api = carryBodyDrafts(original.api, { ...original.api, cases });
        }
        original.snapshot = JSON.stringify(asset);
        // Independent case saves can complete out of order. Acknowledge this case,
        // but keep the newest project version for history and the next write.
        const latest = apiBaselines.get(fixed.key);
        if (!latest || BigInt(receipt.assets.version) >= BigInt(latest.version)) {
          original.sourceApiRevision = receipt.assets.manifestHash;
          original.sourceProjectRevision = receipt.assets.manifestHash;
          apiBaselines.set(fixed.key, { project: fixed.project, version: receipt.assets.version });
        }
        // Capturing from a request writes directly, without first inserting an editable case.
        // Install it on acknowledgement (including a recovered write) before reconciling deletes.
        if (!baseline && !previousScopes.length && !original.api.cases.some(item => item.id === submitted.id))
          original.api.cases.push(clone(actual));
        cases.preserveEditsAfterCaseConfirmation(fixed.key, original.generation, { caseId: where.caseId, scope: where.scope }, previousScopes);
      }, fixed.version, (view, conflict) => reviewEdit(fixed, conflict.physicalCase ?? where, view, conflict.reason === "dependency-changed"));
      if (!saved) throw new Error("online-save-feedback");
      return { testCase: acknowledged(saved), sourceApiRevision: saved.assets.manifestHash, sourceProjectRevision: saved.assets.manifestHash };
    },
    credentialStatus: async input => CredentialStatusResultSchema.parse(await credentialAction("status", input.ref)),
    privateVariables: async input=>{
      assertProjectScope(input.locator);
      if(!execution.context || input.root!==editorRoot() || (input.action!=="list"&&readOnly()))throw Error("online-session-changed");
      return api.privateVariables({...input,online:clone(execution.context)});
    },
    credentialPut: async input => CredentialMutationResultSchema.parse(await credentialAction("put", input.ref, input.value, input.expectedVersion)),
    credentialRemove: async input => CredentialMutationResultSchema.parse(await credentialAction("remove", input.ref, undefined, input.expectedVersion)),
  };
  const bridge = new Proxy({} as ApiccApi, {
    get(target, name: keyof ApiccApi) {
      if (Object.hasOwn(operations, name)) return operations[name];
      // Framework reflection (including promise detection) must see an ordinary object.
      if (!(name in api)) return Reflect.get(target, name);
      return async () => { throw new Error("online-editor-operation-unavailable"); };
    },
  });
  const workspace = useWorkspaceStore(bridge);
  const getContext = () => ({ root: editorRoot(), readOnly: readOnly() });
  const assets = useAssetsStore(bridge, getContext, { model: createModel, component: createComponent });
  const projectAssetDrafts = shallowReactive(new Map<string, ProjectAssetDrafts>());
  const inactiveAssetDrafts = createProjectAssetDrafts();
  function activeAssetDrafts() {
    const root = editorRoot();
    if (!root || !execution.project) return inactiveAssetDrafts;
    let drafts = projectAssetDrafts.get(root);
    if (!drafts) { drafts = createProjectAssetDrafts(); projectAssetDrafts.set(root, drafts); }
    return drafts;
  }
  const envs = useEnvsStore(bridge, getContext);
  const testing = createTestingStore(bridge, { retainDrafts:true, onlineView: testingView, confirmDiscard,
    getActive: () => execution.project && !execution.projectAccessLost ? { ...getContext(), project: locator() } : null });
  const editor = useEditorStore(bridge, getContext); const cases = useCasesStore(bridge, editor);
  const workflowDesign = useWorkflowDesignStore(bridge, getContext, { editor, cases }); const wfList = useWfListStore(bridge, getContext);
  const scopes = new Map<string, { context: OnlineExecutionContext; project: ProjectLocator }>();
  type TabOwner = { baseUrl?: string; workspaceId: string; projectId: string; ownerId?: string };
  function tabScopes(tab: TabOwner) {
    return [...scopes].filter(([, { context }]) => context.serverId === tab.baseUrl?.replace(/\/$/, "") + "/api/v1"
      && context.ownerId === tab.ownerId && context.scope.workspaceId === tab.workspaceId && context.scope.projectId === tab.projectId);
  }
  function stressEditor(tab: TabOwner) {
    return tabScopes(tab).some(([root]) => root === editorRoot()) ? stressState?.() : undefined;
  }
  function assetSaving(tab: TabOwner) {
    return tabScopes(tab).some(([root]) => !!projectAssetDrafts.get(root)?.pending.size);
  }
  function hasAssetDrafts(tab:TabOwner) {
    return tabScopes(tab).some(([root])=>hasProjectAssetDrafts(projectAssetDrafts.get(root)));
  }
  function hasDrafts(tab: TabOwner) {
    const stress = stressEditor(tab);
    if (stress?.dirty || stress?.saving) return true;
    return tabScopes(tab).some(([root, { project }]) => hasProjectAssetDrafts(projectAssetDrafts.get(root)) || testing.hasDraft(root, project) || hasEnvironmentDrafts(envs, root, project)
      || workflowDesign.hasParkedDraft(root, project) || workflowDesign.root === root && workflowDesign.dirty
      || Object.entries(editor.sessions).some(([key, s]) => s.root === root && (JSON.stringify(s.api) !== s.snapshot || cases.diskDraftUnits(key, s.generation).length > 0)));
  }
  async function evictTab(tab: TabOwner) {
    for (const [root, { project }] of tabScopes(tab)) {
      const drafts = projectAssetDrafts.get(root);
      if (drafts) discardProjectAssetDrafts(drafts);
      projectAssetDrafts.delete(root);
      if (assets.root === root) assets.deactivate();
      editor.evictProject(project, root); workflowDesign.evictPosition(root, project); evictEnvironmentDrafts(envs, root, project);
      scopes.delete(root); await testing.evict(root, project);
    }
  }
  const stop = watch(() => [editorRoot(), execution.project, readOnly(), workflowDesign.saving, execution.saved] as const, (next, previous) => {
    const root = editorRoot();
    if (editor.activeKey && editor.sessions[editor.activeKey]?.root !== root) editor.activeKey = null;
    if (!execution.project) {
      workflowDesign.activatePosition("", null, []);
      void testing.activate("", null, true, true).catch(() => {});
      workspace.reset(); return;
    }
    scopes.set(root, { context: execution.context!, project: locator() });
    workflowDesign.activatePosition(root, locator(), project().workflows, readOnly());
    if (!workflowDesign.saving) workflowDesign.reconcileOnline(execution.confirmedProject()?.workflows ?? project().workflows);
    if (previous && previous[0] === next[0] && previous[1] === next[1] && previous[2] === next[2]) return;
    workspace.root = editorRoot(); workspace.opened = true; workspace.readOnly = readOnly();
    (workspace as unknown as { workspace: ContractWorkspace | null }).workspace = facade(); workspace.name = project().name;
    const tree = toTreeNode(facade()); if (tree.kind === "root") workspace.tree = tree;
    const reportCurrentError = (error: Error) => { if (root === editorRoot()) execution.error = error.message; };
    void envs.load(locator()).catch(reportCurrentError);
    void testing.activate(root, locator(), readOnly(), true).then(() => {
      if (root === editorRoot()) testing.reconcileOnline();
    }).catch(reportCurrentError);
    void wfList.load(root, locator()).catch(reportCurrentError);
  }, { immediate: true });
  function validatePosition(latest: ContractProject) {
    if (!execution.project || latest.id !== project().id) return;
    testing.validateSelection(latest);
    const env = environmentDraftsFor(envs).get(projectSessionKey(editorRoot(), locator()));
    if (env?.pane && env.pane !== "gvars" && env.pane !== "gparams" && !latest.environments.some(item => item.id === env.pane)) {
      env.pane = "gvars"; envs.select(null); execution.error = "workbenchPosition.unavailable";
    }
  }
  // The first save can be later than the update that changes a newly selected
  // reference. Pin only the dependencies already in the draft, before that view
  // leaves the editor. Do not adopt, mutate, or overwrite the working API.
  const stopReferences = watch(() => execution.view, (view, before) => {
    if (!view?.project || !before?.project || view.project.id !== before.project.id || before.problems.length) return;
    const root = editorRoot();
    for (const [key, session] of Object.entries(editor.sessions)) {
      const baseline = apiBaselines.get(key);
      if (session.root !== root || !baseline || baseline.project.id !== before.project.id ||
          BigInt(baseline.version) > BigInt(before.assets.version)) continue;
      baseline.project = extendOnlineAssetBaseline(baseline.project, before.project, session.api);
    }
  }, { flush: "sync" });
  // A directory save can advance the confirmed API while unrelated edits
  // still await project review. Never adopt a merely observed API.
  const stopRevision = watch([() => execution.view, () => execution.appliedUpdate, () => execution.saved], ([view, update], [, priorUpdate]) => {
    const baseline = execution.confirmedProject();
    if (!view?.project || !baseline || baseline.id !== view.project.id || !execution.project || view.problems.length || execution.projectAccessLost) return;
    if (view.assets.version !== testing.view?.context.revision) testing.reconcileOnline();
    const root = editorRoot(), explicit = update !== priorUpdate;
    for (const [key, session] of Object.entries(editor.sessions)) {
      const captured = apiBaselines.get(key);
      if (session.root !== root || !captured || captured.project.id !== baseline.id) continue;
      const target = apiTarget(session.locator), asset = findProjectSaveApi(baseline, target);
      const source: OnlineProjectView | null | undefined = sameProjectSaveValue(asset, findProjectSaveApi(view.project, target)) ? view : execution.latestView;
      if (!source?.project || source.problems.length || source.project.id !== baseline.id
          || source !== view && !sameProjectSaveValue(asset, findProjectSaveApi(source.project, target))
          || BigInt(captured.version) > BigInt(source.assets.version)
          || !explicit && session.sourceApiRevision === source.assets.manifestHash) continue;
      const saved = JSON.parse(session.snapshot) as ApiAsset;
      const dirty = JSON.stringify(session.api) !== session.snapshot;
      const pending = cases.diskDraftUnits(key, session.generation).length || cases.pendingDeletes[key]?.length
        || cases.hasUnresolvedRestoreInput(key, session.generation) || hasInactiveProtocolEdits(session.protocolDrafts)
        || hasAssetBodyEdits(session.api) || cases.savingKeys.includes(key);
      if (!asset) {
        if (explicit && !dirty && !pending) { delete editor.sessions[key]; if (editor.activeKey === key) editor.activeKey = null; }
        continue;
      }
      // An unrelated write advances the manifest without accepting new dependency
      // baselines for a draft that still references an older model or dataset.
      if (sameProjectSaveValue(asset, saved) && (!explicit || dirty || pending)) {
        session.sourceApiRevision = source.assets.manifestHash;
        session.sourceProjectRevision = source.assets.manifestHash;
        continue;
      }
      if (pending) continue;
      const next = dirty ? mergeIndependentDrafts(session, captured.project, baseline, saved) : clone(asset);
      // Keep the original baseline on conflicts so the existing stale-case
      // notice and collaborative field review can resolve them explicitly.
      if (!next) continue;
      session.api = next; session.snapshot = JSON.stringify(asset);
      session.diskEpoch = (session.diskEpoch ?? 0) + 1;
      session.sourceApiRevision = source.assets.manifestHash; session.sourceProjectRevision = source.assets.manifestHash;
      session.envs = baseline.environments.map(env => ({ id: env.id, name: env.name, locator: { ...locator(), environmentId: env.id } }));
      apiBaselines.set(key, { project: baseline, version: source.assets.version });
    }
  });
  return { bridge, projectCredentials, workspace, envs, testing, workflowDesign, wfList, editor, cases, assets,
    get assetDrafts() { return activeAssetDrafts(); },
    discardAssetDrafts: () => discardProjectAssetDrafts(activeAssetDrafts()),
    locator, editorRoot, apiEntries, readBindingApi, assetSaving, hasAssetDrafts, hasDrafts, stressEditor, evictTab, validatePosition,
    stop: () => { stop(); stopReferences(); stopRevision(); projectAssetDrafts.clear(); } };
}
