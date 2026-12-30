import { projectRevisions, encodeContractWorkspace } from "@apitern/core";
import type { PendingRestore, RevisionInput, RevisionResult } from "../shared/revisions.js";
import {subtreeAssets} from "../shared/directoryTransfer.js";
import { assertContractPreview, contractPreview, type ApiSavePreview } from "../shared/contractPreview.js";
import { rankDuplicate, applyDirectoryChange, type DirectoryChange, type DirectoryReceipt } from "../shared/directoryChange.js";
import { loadSyncState } from "@apitern/core/sync";
import { applyEditedContractChoices, guardPublishedWorkflows } from "@apitern/core/schema";
import { guardWorkflowRemoval as guardWorkflowCallers } from "@apitern/core/workflow/references";
import { createStressPlanRepository, localWorkflowUsages } from "./stressPlans.js";
import { stressCallers } from "./removalReferences.js";
import type { ApiRequestDraftSaveResult, CaseDraftSaveResult, WorkflowSummary } from "../shared/types.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { applyContainerValue, ContainerSettingsSaveSchema, type ContainerSettingsSave } from "../shared/containerSettings.js";
import {
  ApiAssetSchema,
  ApiTestCaseSchema,
  ComponentAssetSchema,
  ContractProjectSchema,
  ContractWorkspaceSchema,
  ContractCollectionSchema,
  EnvironmentSchema,
  ModelAssetSchema,
  OperationListSchema,
  ProjectGlobalsSchema,
  StressPolicySchema,
  WorkflowSchema,
  cloneProjectDefinition,
  collectDefinedProjectCredentialRefs,
  createDefaultCollectionId,
  isDefaultCollectionId,
  buildImportMergePlan,
  projectAssetImportDiagnostics,
  createProjectSnapshot,
  createProjectAssetContext,
  envChain,
  fileStorage,
  findWorkspaceFile,
  isWorkspaceFilePath,
  WorkspaceFileConflictError,
  readStableContractWorkspace,
  WorkspaceStorageError,
  withWorkspaceSnapshotLock, calculateWorkspaceRevision,
  getSourceApiRevision,
  listContractWorkspaceDefinitionFiles,
  mergedEnvVars,
  rotateProjectSecretRefs,
  sanitizeNodeName,
  transitionWorkflowStatus,
  validateEnablement,
  validateDatasetTable,
  type ApiAsset,
  type ApiRequest,
  type ApiTestCase,
  type DebugFieldState,
  type CloneIdFactory,
  type ComponentAsset,
  type DatasetAsset,
  type ContractCollection,
  type ContractFolder,
  type ContractGroup,
  type ContractProject,
  type ContractWorkspace,
  type ImportMergeDecisions,
  type ImportMergePlan,
  type Environment,
  type HttpMethod,
  type LoadProblem,
  type ModelAsset,
  type MockProjectConfig,
  type Operation,
  type ProjectGlobals,
  type StorageAdapter,
  type StressTargetPolicy,
  type Workflow,
  type WorkflowStatus,
} from "@apitern/core";
import { ApiRequestSchema, hasValidCaseBindings, MockProjectConfigSchema } from "@apitern/core/schema";
import { commitWritePlan } from "@apitern/core/sync";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { resolveWorkspaceDirectory, sameWorkspaceDirectory, type WorkspaceDirectory } from "./workspaceDirectory.js";
import { localWorkspaceError, type WorkspaceObservationInput, type WorkspaceObservationResult, type WorkspaceRefreshInput } from "../shared/workspace-refresh.js";
import { assertIndependentWorkspaceSave, observedProjectChanges,
  workspaceDefinitionDelta, type WorkspaceWriteUnit } from "./workspaceConcurrentSave.js";
import { workspaceEnvironmentDependencies } from "../shared/workspace-api-dependencies.js";
import { localTestingDependencies } from "../shared/workspace-testing-dependencies.js";
import { DatasetSaveInputSchema, SuiteSaveInputSchema, TestingContextSchema, TestingDeleteInputSchema, type DatasetSaveInput, type SuiteSaveInput, type TestingContext, type TestingDeleteInput } from "../shared/testing.js";
import {
  ApiLocatorSchema,
  ApiParentLocatorSchema,
  CaseLocatorSchema,
  CollectionLocatorSchema,
  ComponentLocatorSchema,
  EnvironmentLocatorSchema,
  FolderLocatorSchema,
  GroupLocatorSchema,
  ModelLocatorSchema,
  NodeLocatorSchema,
  ProjectLocatorSchema,
  RequestSaveTargetSchema,
  WorkflowLocatorSchema,
  WorkflowImpactLocatorSchema,
  WorkspaceLocatorSchema,
  type ApiLocator,
  type ApiParentLocator,
  type CaseLocator,
  type CollectionLocator,
  type ComponentLocator,
  type EnvironmentLocator,
  type FolderLocator,
  type GroupLocator,
  type ModelLocator,
  type NodeLocator,
  type ProjectLocator,
  type RequestSaveTarget,
  type WorkflowLocator,
  type WorkflowImpactLocator,
  type WorkspaceLocator,
} from "../shared/locations.js";
import type { WorkflowImpactEntryDTO } from "../shared/types.js";

export type NodeKind = NodeLocator["kind"];

export interface ApiLocation {
  api: ApiAsset;
  collection: ContractCollection;
  project: ContractProject;
  group: ContractGroup;
  folder: ContractFolder | null;
  folderAncestors: ContractFolder[];
}

export interface ProjectLocation { project: ContractProject; group: ContractGroup }
export interface CollectionLocation { collection: ContractCollection; project: ContractProject; group: ContractGroup }
export interface WorkflowLocation { workflow: Workflow; project: ContractProject; group: ContractGroup }
export interface EnvironmentLocation { environment: Environment; project: ContractProject; group: ContractGroup }
export interface ModelLocation { model: ModelAsset; project: ContractProject; group: ContractGroup }
export interface ComponentLocation { component: ComponentAsset; project: ContractProject; group: ContractGroup }
export interface ProjectGlobalSettings extends ProjectGlobals { variables: Record<string, string> }

export interface SessionOptions {
  saveRecovery?: import("./saveRecovery.js").SaveRecovery;
  storage?: StorageAdapter;
  listLocalPlans?: (root: string, scope: ProjectLocator) => NonNullable<ContractProject["stressPlans"]>;
  readStable?: typeof readStableContractWorkspace;
  revisionStore?:typeof projectRevisions;
  newId?: (kind: string, sourceId?: string, ownerId?: string) => string;
  platform?: NodeJS.Platform;
}

export interface CreateApiInput {
  name: string;
  protocol?: "http" | "websocket" | "soap";
  method?: HttpMethod;
  baseUrl?: string;
  path?: string;
}

export interface CreateApiFromRequestDraftInput {
  copy?:ApiAsset;
  copySourceId?:string;
  project: ProjectLocator;
  targetParent: RequestSaveTarget;
  name: string;
  request: ApiRequest;
  sourceProjectRevision: string;
  fields: readonly DebugFieldState[];
}

export type CreateModelInput = Omit<ModelAsset, "formatVersion" | "id">;
export type CreateComponentInput = Omit<ComponentAsset, "formatVersion" | "id">;
export type CreateEnvironmentInput = Omit<Environment, "id" | "variables" | "baseUrls"> & Partial<Pick<Environment, "variables" | "baseUrls">>;
export interface ContainerOperations { preOperations: Operation[]; postOperations: Operation[] }
export interface CollectionContainerOperations extends ContainerOperations { variables: Record<string, string> }
export interface SessionView {
  workspace: ContractWorkspace;
  root: string;
  problems: LoadProblem[];
  readOnly: boolean;
  revision: string;
}
type WorkspaceOpenView = SessionView & { disposition: "opened" | "reused" };
type WorkspaceRefreshView = SessionView & { previousWorkspace: ContractWorkspace };
type WorkspaceTransition = <T>(commit: () => T, verifyTarget: () => Promise<void>) => Promise<T>;

/** Main-process-only snapshot used to bind async draft credential checks to their queued write. */
export interface DraftWriteContext { readonly root: string; readonly revision: string; readonly generation: number }

interface ActiveSession extends SessionView { directory: WorkspaceDirectory; partial?: true }
interface MutationResult<T> { value: T; deletions?: string[]; noCommit?: true; assertDependencies?: () => void }
export interface ImportMutationReceipt<T> {
  value: T;
  committed: boolean;
  beforeWorkspace: ContractWorkspace;
  context: DraftWriteContext;
  addedDefinitionFiles: string[];
}

const clone = <T>(value: T): T => structuredClone(value);

/** 名称比较延续平台路径语义，platform 参数只供测试注入。 */
export function sameName(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function parseLocator<T>(schema: { safeParse(value: unknown): { success: boolean; data?: T; error?: { message: string } } }, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new TypeError(`Invalid ${label} locator: ${parsed.error?.message ?? "shape mismatch"}`);
  return parsed.data as T;
}

function containsKnownCredentialLiteral(value: unknown, literals: readonly string[]): boolean {
  if (literals.length === 0) return false;
  if (typeof value === "string") return literals.some((literal) => literal.length > 0 && value.includes(literal));
  if (Array.isArray(value)) return value.some((item) => containsKnownCredentialLiteral(item, literals));
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, item]) => {
    if (key === "parameters" && typeof item === "object" && item !== null && !Array.isArray(item)
      && Object.keys(item).some((parameter) => literals.some((literal) => literal.length > 0 && parameter.includes(literal)))) return true;
    return containsKnownCredentialLiteral(item, literals);
  });
}

function recordOfStrings(value: unknown, label: string): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(`${label} must be a string map`);
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") throw new TypeError(`${label}.${key} must be a string`);
    Object.defineProperty(result, key, { value: item, enumerable: true, configurable: true, writable: true });
  }
  return result;
}

function single<T>(items: T[], label: string): T | undefined {
  if (items.length > 1) throw new Error(`Ambiguous ${label}: ${items.length} matching definitions`);
  return items[0];
}

function findGroup(workspace: ContractWorkspace, groupId: string): ContractGroup | undefined {
  return single(workspace.groups.filter((group) => group.id === groupId), `group ${groupId}`);
}

function findProject(workspace: ContractWorkspace, locator: ProjectLocator): { group: ContractGroup; project: ContractProject } | undefined {
  if (workspace.id !== locator.workspaceId) throw new Error(`Workspace mismatch: expected ${workspace.id}, received ${locator.workspaceId}`);
  const group = findGroup(workspace, locator.groupId);
  if (!group) return undefined;
  const project = single(group.projects.filter((item) => item.id === locator.projectId), `project ${locator.projectId}`);
  return project ? { group, project } : undefined;
}

function findCollection(workspace: ContractWorkspace, locator: CollectionLocator): (CollectionLocation & { projectLocation: ProjectLocator }) | undefined {
  const found = findProject(workspace, locator);
  if (!found) return undefined;
  const collection = single(found.project.collections.filter((item) => item.id === locator.collectionId), `collection ${locator.collectionId}`);
  return collection ? { ...found, collection, projectLocation: { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId } } : undefined;
}

function findFolder(collection: ContractCollection, folderIds: readonly string[]): { folder: ContractFolder; ancestors: ContractFolder[] } | undefined {
  let folders = collection.folders;
  const ancestors: ContractFolder[] = [];
  for (const folderId of folderIds) {
    const folder = single(folders.filter((item) => item.id === folderId), `folder ${folderId}`);
    if (!folder) return undefined;
    ancestors.push(folder);
    folders = folder.folders;
  }
  const folder = ancestors.at(-1);
  return folder ? { folder, ancestors } : undefined;
}

function findApi(workspace: ContractWorkspace, locator: ApiLocator): ApiLocation | undefined {
  const collectionLocation = findCollection(workspace, locator);
  if (!collectionLocation) return undefined;
  const ancestors = locator.folderIds.length === 0
    ? []
    : findFolder(collectionLocation.collection, locator.folderIds)?.ancestors;
  if (!ancestors) return undefined;
  const container = ancestors.at(-1);
  const apis = container ? container.apis : collectionLocation.collection.apis;
  const api = single(apis.filter((item) => item.contract.id === locator.apiId), `API ${locator.apiId}`);
  if (!api) return undefined;
  return {
    api,
    collection: collectionLocation.collection,
    project: collectionLocation.project,
    group: collectionLocation.group,
    folder: container ?? null,
    folderAncestors: ancestors,
  };
}

function walkFolders(folders: ContractFolder[], visit: (folder: ContractFolder) => void): void {
  for (const folder of folders) {
    visit(folder);
    walkFolders(folder.folders, visit);
  }
}

function projectApis(project: ContractProject): ApiAsset[] {
  const result: ApiAsset[] = [];
  for (const collection of project.collections) {
    result.push(...collection.apis);
    walkFolders(collection.folders, (folder) => result.push(...folder.apis));
  }
  return result;
}

function checkCaseBindings(project: ContractProject, item: ApiTestCase) {
  if (!hasValidCaseBindings(item, project.components)) {
    throw new Error("用例请求与数据绑定不一致，请恢复绑定字段或先解除绑定。");
  }
}

function projectAssetContext(project: ContractProject) {
  return createProjectAssetContext({
    projectId: project.id,
    assets: projectApis(project),
    models: project.models,
    components: project.components,
    datasets: project.datasets,
    suites: project.suites,
    project,
  });
}

function allProjectIds(project: ContractProject): Set<string> {
  const ids = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (typeof record.id === "string") ids.add(record.id);
    for (const item of Object.values(record)) visit(item);
  };
  visit(project);
  return ids;
}

function resolveDefaultCollection(project: ContractProject, expectedCollectionId: string | null): ContractCollection | undefined {
  const matches = project.collections.filter((collection) => isDefaultCollectionId(project.id, collection.id));
  if (matches.length > 1) throw new Error("REQUEST_SAVE_DEFAULT_AMBIGUOUS");
  const current = matches[0];
  if (expectedCollectionId !== (current?.id ?? null)) throw new Error("REQUEST_SAVE_TARGET_MISSING");
  return current;
}

function appendDefaultCollection(project: ContractProject): ContractCollection {
  const occupied = new Set([...allProjectIds(project)].map((id) => id.toLowerCase()));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const id = createDefaultCollectionId(project.id);
    if (occupied.has(id)) continue;
    const collection: ContractCollection = {
      id, name: "未分类接口", variables: {}, preOperations: [], postOperations: [], folders: [], apis: [],
    };
    project.collections.push(collection);
    return collection;
  }
  throw new Error("REQUEST_SAVE_DEFAULT_ID_COLLISION");
}

function secretRefsInProject(project: ContractProject): Set<string> {
  return new Set(collectDefinedProjectCredentialRefs(project).map(ref => ref.id));
}

function allSecretRefs(workspace: ContractWorkspace, exceptProject?: ContractProject): Set<string> {
  const refs = new Set<string>();
  for (const group of workspace.groups) for (const project of group.projects) {
    if (project === exceptProject) continue;
    for (const id of secretRefsInProject(project)) refs.add(id);
  }
  return refs;
}

function allApiLocators(project: ContractProject, workspaceId: string, groupId: string): Array<{ locator: ApiLocator; api: ApiAsset }> {
  const items: Array<{ locator: ApiLocator; api: ApiAsset }> = [];
  const visitFolders = (collection: ContractCollection, folders: ContractFolder[], ancestors: string[]) => {
    for (const folder of folders) {
      const current = [...ancestors, folder.id];
      for (const api of folder.apis) items.push({ locator: { workspaceId, groupId, projectId: project.id, collectionId: collection.id, folderIds: current, apiId: api.contract.id }, api });
      visitFolders(collection, folder.folders, current);
    }
  };
  for (const collection of project.collections) {
    for (const api of collection.apis) items.push({ locator: { workspaceId, groupId, projectId: project.id, collectionId: collection.id, folderIds: [], apiId: api.contract.id }, api });
    visitFolders(collection, collection.folders, []);
  }
  return items;
}

function exactApiAt(project: ContractProject, locator: ApiLocator): ApiAsset | undefined {
  const collection = single(project.collections.filter((item) => item.id === locator.collectionId), `collection ${locator.collectionId}`);
  if (!collection) return undefined;
  const ancestors = locator.folderIds.length ? findFolder(collection, locator.folderIds)?.ancestors : [];
  if (!ancestors) return undefined;
  const folder = ancestors.at(-1);
  return single((folder ? folder.apis : collection.apis).filter((item) => item.contract.id === locator.apiId), `API ${locator.apiId}`);
}

function casePath(locator: ApiLocator, testCase: ApiTestCase): string {
  const casePart = Buffer.from(testCase.id, "utf8").toString("hex");
  const scopePart = Buffer.from(testCase.scope, "utf8").toString("hex");
  return `${apiPrefix(locator)}cases/${casePart}.${scopePart}.yaml`;
}

function apiPrefix(locator: ApiLocator): string {
  return `groups/${locator.groupId}/projects/${locator.projectId}/collections/${locator.collectionId}/${locator.folderIds.map((id) => `folders/${id}/`).join("")}apis/${locator.apiId}/`;
}

function projectPrefix(groupId: string, projectId: string): string {
  return `groups/${groupId}/projects/${projectId}/`;
}

function groupPrefix(groupId: string): string { return `groups/${groupId}/`; }

function knownFilesWithPrefix(workspace: ContractWorkspace, prefix: string): string[] {
  return listContractWorkspaceDefinitionFiles(workspace).filter((file) => file.startsWith(prefix));
}

function knownExactFile(workspace: ContractWorkspace, file: string): string[] {
  return listContractWorkspaceDefinitionFiles(workspace).includes(file) ? [file] : [];
}

function workflowCallers(project: ContractProject, apiIds: ReadonlySet<string>, caseId?: string): Array<{ workflow: Workflow; nodeId: string; label?: string }> {
  const hits: Array<{ workflow: Workflow; nodeId: string; label?: string }> = [];
  for (const workflow of project.workflows) for (const node of workflow.nodes) {
    if (node.kind !== "request" || !node.apiId || !apiIds.has(node.apiId)) continue;
    if (caseId !== undefined && node.caseId !== caseId) continue;
    hits.push({ workflow, nodeId: node.id, label: node.label });
  }
  return hits;
}

function guardSuiteContainer(project: ContractProject, target: { kind: "collection" | "folder"; id: string }): void {
  const callers = new Set(projectAssetContext(project).referencesTo(target).map(ref => ref.ownerId));
  if (!callers.size) return;
  const names = (project.suites ?? []).filter(suite => callers.has(suite.id)).map(suite => suite.name);
  throw new Error(`Cannot delete referenced ${target.kind}; suite callers remain: ${names.join(", ")}`);
}

function guardWorkflowReferences(project: ContractProject, apiIds: ReadonlySet<string>, caseId?: string, locator?: Pick<ApiLocator, "collectionId" | "folderIds" | "apiId">): void {
  const target = caseId !== undefined && locator ? { kind: "case" as const, id: caseId, collectionId: locator.collectionId, folderIds: locator.folderIds, apiId: locator.apiId } : undefined;
  const suiteOwners = target ? new Set(projectAssetContext(project).referencesTo(target).map(item => item.ownerId)) : undefined;
  const suites = (project.suites ?? []).filter((suite) => suiteOwners ? suiteOwners.has(suite.id) : suite.selection.kind === "explicit" && suite.selection.entries.some((entry) => entry.kind === "case" && apiIds.has(entry.apiId) && (caseId === undefined || entry.caseId === caseId) && (!locator || entry.collectionId === locator.collectionId && JSON.stringify(entry.folderIds) === JSON.stringify(locator.folderIds))));
  if (suites.length) throw new Error(`Cannot delete referenced API/case; suite callers remain: ${suites.map((suite) => suite.name).join(", ")}`);
  const hits = workflowCallers(project, apiIds, caseId);
  if (hits.length) {
    const callers = hits.map(({ workflow, nodeId, label }) => `${workflow.name} (${nodeId}${label ? `: ${label}` : ""})`).join(", ");
    throw new Error(`Cannot delete referenced API/case; workflow callers remain: ${callers}`);
  }
}



function sourceAssetNames(project: ContractProject): ContractProject {
  const result = clone(project);
  result.name = sanitizeNodeName(result.name);
  const environmentNames = new Map<string, string>();
  const normalizedEnvironmentNames = new Set<string>();
  for (const environment of result.environments) {
    const sourceName = environment.name;
    const normalizedName = sanitizeNodeName(sourceName);
    if (environmentNames.has(sourceName)) throw new Error(`Ambiguous source environment name: ${sourceName}`);
    if (normalizedEnvironmentNames.has(normalizedName)) throw new Error(`Source environment names collide after sanitization: ${normalizedName}`);
    environmentNames.set(sourceName, normalizedName);
    normalizedEnvironmentNames.add(normalizedName);
    environment.name = normalizedName;
  }
  for (const environment of result.environments) {
    if (environment.extends !== undefined) {
      const normalizedParent = environmentNames.get(environment.extends);
      if (normalizedParent === undefined) throw new Error(`Unresolvable source environment parent: ${environment.extends}`);
      environment.extends = normalizedParent;
    }
  }
  result.workflows.forEach((workflow) => { workflow.name = sanitizeNodeName(workflow.name); });
  result.models.forEach((model) => { model.name = sanitizeNodeName(model.name); });
  result.components.forEach((component) => { component.name = sanitizeNodeName(component.name); });
  for (const collection of result.collections) {
    collection.name = sanitizeNodeName(collection.name);
    const visit = (folder: ContractFolder) => {
      folder.name = sanitizeNodeName(folder.name);
      for (const api of folder.apis) sanitizeApiName(api, environmentNames);
      folder.folders.forEach(visit);
    };
    collection.folders.forEach(visit);
    collection.apis.forEach((api) => sanitizeApiName(api, environmentNames));
  }
  return result;
}

function sanitizeModuleCaseScopes(project: ContractProject): void {
  const sanitizeApiScopes = (api: ApiAsset): void => {
    const originalScopesByCase = new Map<string, Map<string, string>>();
    for (const testCase of api.cases) {
      const originalScope = testCase.scope;
      let normalizedScope = originalScope;
      if (originalScope === "." || originalScope === ".."
        || originalScope.includes("/") || originalScope.includes("\\") || originalScope.includes("\0")) {
        normalizedScope = sanitizeNodeName(originalScope);
        if (normalizedScope === "." || normalizedScope === "..") normalizedScope = sanitizeNodeName(normalizedScope);
      }
      let originalScopes = originalScopesByCase.get(testCase.id);
      if (!originalScopes) {
        originalScopes = new Map();
        originalScopesByCase.set(testCase.id, originalScopes);
      }
      const previousScope = originalScopes.get(normalizedScope);
      if (previousScope !== undefined && previousScope !== originalScope) {
        throw new Error(`Source API case scopes collide after sanitization: ${testCase.id} / ${normalizedScope}`);
      }
      originalScopes.set(normalizedScope, originalScope);
      testCase.scope = normalizedScope;
    }
  };
  const visitFolder = (folder: ContractFolder): void => {
    folder.apis.forEach(sanitizeApiScopes);
    folder.folders.forEach(visitFolder);
  };
  for (const collection of project.collections) {
    collection.apis.forEach(sanitizeApiScopes);
    collection.folders.forEach(visitFolder);
  }
}

function sanitizeApiName(api: ApiAsset, environmentNames: ReadonlyMap<string, string> = new Map()): void {
  api.contract.metadata.name = sanitizeNodeName(api.contract.metadata.name);
  api.cases.forEach((item) => {
    item.name = sanitizeNodeName(item.name);
    if (item.scope !== "base") item.scope = environmentNames.get(item.scope) ?? item.scope;
  });
}

function uniqueEnvironmentNames(project: ContractProject): Map<string, Environment> {
  const byName = new Map<string, Environment>();
  for (const environment of project.environments) {
    if (byName.has(environment.name)) throw new Error(`Ambiguous source environment name: ${environment.name}`);
    byName.set(environment.name, environment);
  }
  for (const environment of project.environments) {
    const seen = new Set<string>();
    let current: Environment | undefined = environment;
    while (current) {
      if (seen.has(current.name)) throw new Error(`Cyclic source environment inheritance at ${current.name}`);
      seen.add(current.name);
      // Core's public chain helper is tolerant of missing/cyclic links; the explicit
      // walk here makes those cases an import error instead of a partial resolution.
      if (current.extends === undefined) break;
      const parent = byName.get(current.extends);
      if (!parent) throw new Error(`Unresolvable source environment parent: ${current.extends}`);
      current = parent;
    }
  }
  return byName;
}

function nonEmptyString(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function resolveImportedCollectionBaseUrl(
  project: ContractProject,
  collection: ContractCollection,
  environmentsByName: ReadonlyMap<string, Environment>,
  sourceEnvironmentName?: string,
): string | undefined {
  const selectedEnvironments = sourceEnvironmentName === undefined
    ? project.environments
    : (() => {
      const selected = environmentsByName.get(sourceEnvironmentName);
      if (!selected) throw new Error(`Unknown source environment name: ${sourceEnvironmentName}`);
      return [selected];
    })();
  const resolvedByEnvironment = selectedEnvironments.map((environment) => {
    let mappedValue: string | undefined;
    for (const name of [...envChain(environment, project)].reverse()) {
      const value = environmentsByName.get(name)?.baseUrls[collection.id];
      if (value !== undefined) mappedValue = value;
    }
    const environmentVariables = mergedEnvVars(environment, project);
    if (nonEmptyString(mappedValue)) return mappedValue;
    if (nonEmptyString(environmentVariables.baseUrl)) return environmentVariables.baseUrl;
    if (nonEmptyString(collection.variables.baseUrl)) return collection.variables.baseUrl;
    return undefined;
  });
  const selected = resolvedByEnvironment[0];
  if (resolvedByEnvironment.some((value) => value !== selected)) {
    throw new Error(`Ambiguous source environment baseUrl for collection ${collection.id}; choose a source environment`);
  }
  return selected;
}

function checkedCloneFactory(
  factory: SessionOptions["newId"],
  existingIds: ReadonlySet<string>,
  existingSecretRefs: ReadonlySet<string>,
  allowedProjectId?: string,
): { newId: CloneIdFactory; reserveId: (kind: Parameters<CloneIdFactory>[0], targetId: string) => void } {
  const generated = new Set<string>();
  function reserveId(kind: Parameters<CloneIdFactory>[0], targetId: string) {
    if (typeof targetId !== "string" || targetId.length === 0) throw new TypeError(`ID factory returned invalid ${kind} identity`);
    if (kind !== "project" && (existingIds.has(targetId) || targetId === allowedProjectId)) {
      throw new Error(`Target identity collision for ${kind}:${targetId}`);
    }
    if (kind === "project" && allowedProjectId === undefined && existingIds.has(targetId)) {
      throw new Error(`Target identity collision for project:${targetId}`);
    }
    if (kind === "secretRef" && existingSecretRefs.has(targetId)) throw new Error(`Target secret reference collision: ${targetId}`);
    if (generated.has(targetId)) throw new Error(`ID factory returned duplicate target identity: ${targetId}`);
    generated.add(targetId);
  }
  return { reserveId, newId: (kind, sourceId, ownerId) => {
    const targetId = kind === "project" && allowedProjectId
      ? allowedProjectId
      : (factory ?? (() => randomUUID()))(kind, sourceId, ownerId);
    reserveId(kind, targetId);
    return targetId;
  } };
}

export function makeDefaultApi(input: CreateApiInput, newId: SessionOptions["newId"], projectId: string): ApiAsset {
  const id = (kind: string, ownerId?: string) => (newId ?? (() => randomUUID()))(kind, undefined, ownerId);
  const protocol = input.protocol ?? "http";
  const common = {
    protocol,
    baseUrl: input.baseUrl ?? "",
    path: input.path ?? "/",
    pathParams: [],
    query: [],
    headers: [],
    cookies: [],
    auth: { kind: "none" },
  };
  const request = protocol === "http"
    ? { ...common, protocol, method: input.method ?? "GET", body: { kind: "none" } }
    : protocol === "websocket"
      ? { ...common, protocol }
      : { ...common, protocol, method: "POST", envelope: "" };
  const contractId = id("contract", projectId);
  return ApiAssetSchema.parse({
    contract: {
      formatVersion: 1,
      id: contractId,
      metadata: { name: sanitizeNodeName(input.name), description: "", tags: [], version: "1.0.0", status: "draft" },
      request,
      responses: [],
    },
    cases: [{ id: id("case", contractId), name: "base", scope: "base", parameters: {}, preOperations: [], postOperations: [], assertions: [] }],
    documentation: "",
  });
}

/**
 * Desktop's formal contract session. Every write operates on a private candidate and
 * only publishes it after StorageAdapter accepts the expected revision.
 */
export function createSession(options: SessionOptions = {}) {
  const storage = options.storage ?? fileStorage;
  const listLocalPlans = options.listLocalPlans ?? ((root, scope) => createStressPlanRepository(root).list(scope));
  function guardRemoval(root: string, project: ContractProject, locator: ProjectLocator & { collectionId: string },
    apiIds: ReadonlySet<string>, removed?: ReadonlySet<string>, api?: ApiLocator) {
    if (!apiIds.size || removed?.size === 0) return;
    const { workspaceId, groupId, projectId, collectionId } = locator;
    const scope = { workspaceId, groupId, projectId };
    const assertDependencies = () => {
      const library = options.listLocalPlans ? options.listLocalPlans(root, scope) : createStressPlanRepository(root).list(scope, true);
      const plans = stressCallers([...(project.stressPlans ?? []), ...library], collectionId, apiIds, removed);
      if (plans.length) throw Error("以下压测计划仍引用待删除的接口或用例，请先处理引用：" + plans.map(plan => plan.name).join("、"));
    };
    assertDependencies();
    if (removed) for (const id of removed) guardWorkflowReferences(project, apiIds, id, api);
    else guardWorkflowReferences(project, apiIds, undefined, api);
    return assertDependencies;
  }
  const newId = options.newId ?? (() => randomUUID());
  let active: ActiveSession | null = null;
  const pendingRestores = new Map<string, PendingRestore>();
  const knownDirectories = new Map<string, WorkspaceDirectory>();
  const commandGeneration = new AsyncLocalStorage<number>();
  let activeContextGeneration = 0;
  let acknowledgedGeneration = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let pendingWrites = 0;
  let diskRefresh: { generation: number; expected?: string; promise: Promise<WorkspaceRefreshView> } | null = null;
  let diskObservation: { generation: number; promise: Promise<WorkspaceObservationResult> } | null = null;

  function enqueue<T>(action: () => Promise<T> | T, kind: "write" | "read" | "open" = "write"): Promise<T> {
    if (kind === "write") {
      if (diskRefresh) return Promise.reject(new WorkspaceStorageError("busy", "A disk refresh is in progress."));
      pendingWrites += 1;
    }
    const result = queue.then(action, action).finally(() => {
      if (kind === "write") pendingWrites -= 1;
    });
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  function withWorkspaceCommand<T>(command: () => T): T {
    // Operations sent before the open receipt still belong to the old context,
    // including commands waiting in the mutation queue.
    return commandGeneration.run(acknowledgedGeneration, command);
  }

  function requireActive(): ActiveSession {
    const generation = commandGeneration.getStore();
    if (generation !== undefined && generation !== activeContextGeneration) {
      throw localWorkspaceError("context-changed", "工作区已切换，请重新打开原工作区后重试。");
    }
    if (!active) throw new Error("尚未打开工作区");
    return active;
  }

  function assertKnownDirectory(directory: WorkspaceDirectory): void {
    const previous = knownDirectories.get(directory.root);
    if (previous && !sameWorkspaceDirectory(previous, directory)) {
      throw localWorkspaceError("directory-changed", `工作区目录已被替换: ${directory.root}`, directory.root);
    }
  }

  async function resolveTargetDirectory(dir: string): Promise<WorkspaceDirectory> {
    try { return await resolveWorkspaceDirectory(dir); }
    catch (error) {
      throw localWorkspaceError("directory-unavailable", error instanceof Error ? error.message : String(error), dir);
    }
  }

  function workspaceMarker(root: string) {
    try { return findWorkspaceFile(root); }
    catch (error) {
      if (error instanceof WorkspaceFileConflictError) throw localWorkspaceError("workspace-config-conflict", error.message, root);
      throw localWorkspaceError("workspace-unreadable", `工作区元数据文件不可用: ${root}`, root);
    }
  }

  async function verifyWorkspaceDirectory(directory: WorkspaceDirectory): Promise<void> {
    const resolved = await resolveWorkspaceDirectory(directory.root).catch(() => null);
    if (!resolved || resolved.root !== directory.root || !sameWorkspaceDirectory(directory, resolved)) {
      throw localWorkspaceError("directory-changed", `工作区目录已被替换或移动: ${directory.root}`, directory.root);
    }
  }

  async function workspaceSaveOptions(current: ActiveSession, deletions: readonly string[]) {
    workspaceMarker(current.root);
    let expectedRevision = current.revision;
    if (current.partial) {
      const disk = await stableWorkspace(current);
      if (!sameProjectSaveValue(current.workspace, disk.workspace)) {
        throw new WorkspaceStorageError("revision-conflict", "Review the disk changes before replacing the complete workspace.");
      }
      expectedRevision = disk.revision;
    }
    return { expectedRevision, deletions, ...(storage === fileStorage ? { preserveUnchanged: true } : {}),
      assertDirectory: () => verifyWorkspaceDirectory(current.directory) };
  }

  async function stableWorkspace(current: ActiveSession) {
    const assertDirectory = () => verifyWorkspaceDirectory(current.directory);
    await assertDirectory();
    workspaceMarker(current.root);
    const state = await (options.readStable ?? readStableContractWorkspace)(current.root, assertDirectory).catch(async (error: unknown) => {
      await assertDirectory();
      throw error;
    });
    await assertDirectory();
    if (state.readOnly) throw new WorkspaceStorageError("read-only", "Workspace recovery needs attention.");
    if (state.workspace.id !== current.workspace.id) {
      throw localWorkspaceError("workspace-replaced", "The workspace on disk has a different identity.", current.root);
    }
    return state;
  }

  function requireObservationContext(input: WorkspaceObservationInput, generation: number): ActiveSession {
    const current = requireActive();
    if (current.root !== input.root || current.workspace.id !== input.workspaceId || activeContextGeneration !== generation) {
      throw localWorkspaceError("context-changed", "The active workspace changed.", input.root);
    }
    return current;
  }

  async function observeDisk(input: WorkspaceObservationInput, hasActivity: () => boolean = () => false): Promise<WorkspaceObservationResult> {
    const generation = activeContextGeneration;
    requireObservationContext(input, generation);
    if (diskObservation?.generation === generation) return diskObservation.promise;
    if (diskRefresh || pendingWrites || hasActivity()) throw new WorkspaceStorageError("busy", "This workspace has an ongoing operation.");
    const promise = enqueue(async () => {
      const current = requireObservationContext(input, generation);
      if (diskRefresh || pendingWrites || hasActivity()) throw new WorkspaceStorageError("busy", "This workspace has an ongoing operation.");
      const state = await stableWorkspace(current);
      requireObservationContext(input, generation);
      if (diskRefresh || hasActivity()) throw new WorkspaceStorageError("busy", "This workspace has an ongoing operation.");
      return { ...input, revision: state.revision, changes: observedProjectChanges(current.workspace, state.workspace) };
    }, "read").finally(() => { if (diskObservation?.promise === promise) diskObservation = null; });
    diskObservation = { generation, promise };
    return promise;
  }

  function writeWorkspaceSidecar<T>(write: (root: string) => T, plans?:{scope:ProjectLocator;source:"edit"|"delete"}): Promise<T> {
    return enqueue(async () => {
      const current = requireActive();
      if (current.readOnly) throw new WorkspaceStorageError("read-only", "工作区处于只读模式，不能写入");
      await verifyWorkspaceDirectory(current.directory);
      return withWorkspaceSnapshotLock(current.root, async lease => {
        workspaceMarker(current.root);
        if(!plans)return write(current.root);
        if(!locateProject(plans.scope))throw Error("revision-project-unavailable");
        if(await calculateWorkspaceRevision(current.root)!==current.revision)throw Error("version_conflict");
        const repo=createStressPlanRepository(current.root);
        const history=projectRevisions(current.root,{...plans.scope,library:true});
        await history.observeLibrary(repo.list(plans.scope),lease);
        await lease();
        const result=write(current.root);
        // The sidecar was atomically replaced. A missing index entry can be
        // reconstructed on the next observation, a replayed write cannot.
        try {
          await history.observeLibrary(repo.list(plans.scope),lease,plans.source);
        } catch {
          console.warn("stress-library-history-update-deferred");
        }
        return result;
      }, () => verifyWorkspaceDirectory(current.directory));
    });
  }

  function captureDraftWriteContext(): DraftWriteContext {
    const current = requireActive();
    return Object.freeze({ root: current.root, revision: current.revision, generation: activeContextGeneration });
  }

  async function refreshFromDisk(input: WorkspaceRefreshInput, hasActivity: () => boolean = () => false): Promise<WorkspaceRefreshView> {
    const generation = activeContextGeneration;
    const assertContext = () => requireObservationContext(input, generation);
    const assertIdle = () => {
      if (pendingWrites || hasActivity()) throw new WorkspaceStorageError("busy", "This workspace has an ongoing operation.");
    };
    assertContext();
    if (diskRefresh?.generation === generation) {
      if (diskRefresh.expected === input.observedRevision) return diskRefresh.promise;
      throw new WorkspaceStorageError("busy", "A different workspace refresh is already in progress.");
    }
    assertIdle();
    const promise = enqueue(async () => {
      const current = assertContext();
      assertIdle();
      const state = await stableWorkspace(current);
      assertContext();
      assertIdle();
      if (input.observedRevision && input.observedRevision !== state.revision) {
        throw new WorkspaceStorageError("revision-conflict", "The reviewed workspace version changed on disk.");
      }
      const workspace = ContractWorkspaceSchema.parse(state.workspace);
      const previousWorkspace = clone(current.workspace);
      const next = { root: current.root, directory: current.directory, workspace, revision: state.revision, problems: state.problems, readOnly: state.readOnly };
      active = next;
      return { ...publicView(next), previousWorkspace };
    }, "read").finally(() => { if (diskRefresh?.promise === promise) diskRefresh = null; });
    diskRefresh = { generation, expected: input.observedRevision, promise };
    return promise;
  }

  /** Main-only sync seam: serialize with ordinary mutations, fence the captured
   * root/generation, then refresh the real active session after durable writes.
   * The callback owns its Core journal transaction; a failed refresh never
   * changes or erases its already-persisted receipt. Storage CAS is read fresh. */
  function runSyncContext<T>(
    context: Pick<DraftWriteContext, "root" | "generation">,
    operation: (view: SessionView, assertDirectory: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return enqueue(async () => {
      const current = requireActive();
      if (current.root !== context.root || activeContextGeneration !== context.generation) throw new Error("SYNC_CONTEXT_CHANGED");
      if (current.partial) await workspaceSaveOptions(current, []);
      const assertDirectory = () => verifyWorkspaceDirectory(current.directory);
      await assertDirectory();
      workspaceMarker(current.root);
      const result = await operation(publicView(current), assertDirectory);
      await assertDirectory();
      workspaceMarker(current.root);
      const loaded = await storage.load(current.root);
      await assertDirectory();
      active = { ...current, partial: undefined, workspace: ContractWorkspaceSchema.parse(loaded.workspace), revision: loaded.revision, problems: clone(loaded.problems), readOnly: loaded.readOnly };
      return result;
    });
  }

  function assertDraftWriteContext(context: DraftWriteContext, current = active): void {
    if (!current || current.root !== context.root || current.revision !== context.revision
      || activeContextGeneration !== context.generation) {
      if (current?.root === context.root && activeContextGeneration === context.generation) {
        throw new WorkspaceStorageError("revision-conflict", "工作区上下文已更改，拒绝保存调试草稿。");
      }
      throw localWorkspaceError("context-changed", "工作区上下文已更改，拒绝保存调试草稿。", context.root);
    }
  }

  function checkedWorkspace(workspace: ContractWorkspace, workspaceId: string): void {
    if (workspace.id !== workspaceId) throw new Error(`Workspace mismatch: expected ${workspace.id}, received ${workspaceId}`);
  }

  function checkWorkflowDependencies(before:ContractWorkspace, after:ContractWorkspace) {
    for (const group of after.groups) for (const next of group.projects) {
      const prior=before.groups.find(g=>g.id===group.id)?.projects.find(p=>p.id===next.id);
      if(!prior || (!next.workflows.length && !prior.workflows.length) || sameProjectSaveValue(prior,next))continue;
      guardPublishedWorkflows(prior,next);
    }
  }

  function mutate<T>(operation: (candidate: ContractWorkspace, current: ActiveSession, replaying?: true, merged?: ApiAsset) => MutationResult<T>, unit?: WorkspaceWriteUnit): Promise<T> {
    return enqueue(async () => {
      const current = requireActive();
      if (current.readOnly) throw new WorkspaceStorageError("read-only", "工作区处于只读模式，不能写入");
      const candidate = clone(current.workspace);
      let result = operation(candidate, current);
      if (result.noCommit) return clone(result.value);
      let parsed = ContractWorkspaceSchema.parse(candidate);
      checkWorkflowDependencies(current.workspace,parsed);
      if (unit && storage === fileStorage) {
        const disk = await stableWorkspace(current);
        let proposed = parsed;
        let deletions = result.deletions ?? [];
        let assertDependencies = result.assertDependencies;
        if (!sameProjectSaveValue(disk.workspace, current.workspace)) {
          const merged = assertIndependentWorkspaceSave(current.root, current.workspace, parsed, disk.workspace, unit);
          const rebased = clone(disk.workspace);
          const replayed = operation(rebased, current, true, merged);
          proposed = ContractWorkspaceSchema.parse(rebased);
          checkWorkflowDependencies(disk.workspace,proposed);
          deletions = replayed.deletions ?? [];
          assertDependencies = replayed.assertDependencies;
          if (merged) {
            // Return the merged write unit, without applying unrelated disk
            // updates to the open session before the user reviews them.
            parsed = clone(current.workspace);
            result = operation(parsed, current, true, merged);
            parsed = ContractWorkspaceSchema.parse(parsed);
            checkWorkflowDependencies(current.workspace, parsed);
          }
        }
        const delta = workspaceDefinitionDelta(disk.workspace, proposed, deletions);
        let clearRecovery: (() => Promise<void>) | undefined;
        if (options.saveRecovery && unit.kind !== "project-asset" && (delta.files.size || delta.deletions.length)) {
          const locator = ApiLocatorSchema.parse({
            workspaceId: unit.locator.workspaceId, groupId: unit.locator.groupId, projectId: unit.locator.projectId,
            collectionId: unit.locator.collectionId, folderIds: unit.locator.folderIds, apiId: unit.locator.apiId,
          });
          clearRecovery = await options.saveRecovery.track({ kind: "local", root: current.root, locator }, {
            baseline: locateApiInCandidate(disk.workspace, locator).api, submitted: locateApiInCandidate(proposed, locator).api,
            unit: unit.kind === "case" ? { caseId: unit.case.id, scope: unit.case.scope } : unit.requestOnly ? "request" : "api",
          });
        }
        const saved = delta.files.size || delta.deletions.length
          ? await commitWritePlan(current.root, { files: delta.files }, { expectedRevision: disk.revision,
            deletions: delta.deletions, assertDirectory: () => verifyWorkspaceDirectory(current.directory), assertDependencies })
          : { revision: disk.revision };
        await verifyWorkspaceDirectory(current.directory);
        active = { root: current.root, directory: current.directory, workspace: parsed, revision: saved.revision,
          problems: current.problems, readOnly: current.readOnly, ...(sameProjectSaveValue(parsed, proposed) ? {} : { partial: true as const }) };
        await clearRecovery?.();
        return clone(result.value);
      }
      await verifyWorkspaceDirectory(current.directory);
      const saveOptions = { ...await workspaceSaveOptions(current, result.deletions ?? []), assertDependencies: result.assertDependencies };
      const saved = await storage.save(current.root, parsed, saveOptions);
      active = { ...current, partial: undefined, workspace: parsed, revision: saved.revision };
      return clone(result.value);
    });
  }

  function mutateImport<T>(
    context: DraftWriteContext,
    operation: (candidate: ContractWorkspace, current: ActiveSession) => MutationResult<T>,
  ): Promise<ImportMutationReceipt<T>> {
    return enqueue(async () => {
      const current = requireActive();
      if (current.readOnly) throw new Error("工作区处于只读模式，不能写入");
      if (current.root !== context.root || current.revision !== context.revision || activeContextGeneration !== context.generation) {
        throw new Error("导入预览已过期：工作区上下文已更改，请重新预览。");
      }
      const beforeWorkspace = clone(current.workspace);
      const candidate = clone(current.workspace);
      const result = operation(candidate, current);
      if (result.noCommit) {
        return {
          value: clone(result.value), committed: false, beforeWorkspace,
          context: { root: current.root, revision: current.revision, generation: activeContextGeneration },
          addedDefinitionFiles: [],
        };
      }
      const parsed = ContractWorkspaceSchema.parse(candidate);
      const beforeFiles = new Set(listContractWorkspaceDefinitionFiles(current.workspace));
      const afterFiles = listContractWorkspaceDefinitionFiles(parsed);
      const addedDefinitionFiles = afterFiles.filter((file) => !beforeFiles.has(file));
      await verifyWorkspaceDirectory(current.directory);
      const saved = await storage.save(current.root, parsed, {...await workspaceSaveOptions(current, result.deletions ?? []), revisionSource:{source:"import"}} as Parameters<typeof fileStorage.save>[2]);
      active = { ...current, partial: undefined, workspace: parsed, revision: saved.revision };
      return {
        value: clone(result.value), committed: true, beforeWorkspace,
        context: { root: current.root, revision: saved.revision, generation: activeContextGeneration },
        addedDefinitionFiles,
      };
    });
  }

  function restoreImportUndo(context: DraftWriteContext, workspaceValue: ContractWorkspace, addedDefinitionFiles: string[]): Promise<void> {
    return enqueue(async () => {
      const current = requireActive();
      if (current.readOnly) throw new Error("工作区处于只读模式，不能撤销导入");
      if (current.root !== context.root || current.revision !== context.revision || activeContextGeneration !== context.generation) {
        throw new Error("撤销已失效：工作区在导入后已更改或已切换。");
      }
      const workspace = ContractWorkspaceSchema.parse(clone(workspaceValue));
      await verifyWorkspaceDirectory(current.directory);
      const saved = await storage.save(current.root, workspace, await workspaceSaveOptions(current, [...new Set(addedDefinitionFiles)]));
      active = { ...current, partial: undefined, workspace, revision: saved.revision };
    });
  }

  function readWorkspace<T>(reader: (workspace: ContractWorkspace) => T): T {
    return reader(clone(requireActive().workspace));
  }

  function publicView(current: ActiveSession): SessionView {
    const { directory: _directory, partial: _partial, ...view } = current;
    return { ...view, workspace: clone(current.workspace), problems: clone(current.problems) };
  }

  function locateProjectInCandidate(workspace: ContractWorkspace, locatorValue: ProjectLocator): { group: ContractGroup; project: ContractProject } {
    const locator = parseLocator(ProjectLocatorSchema, {
      workspaceId: locatorValue.workspaceId,
      groupId: locatorValue.groupId,
      projectId: locatorValue.projectId,
    }, "project");
    const found = findProject(workspace, locator);
    if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
    return found;
  }

  function locateCollectionInCandidate(workspace: ContractWorkspace, locatorValue: CollectionLocator): CollectionLocation {
    const locator = parseLocator(CollectionLocatorSchema, {
      workspaceId: locatorValue.workspaceId,
      groupId: locatorValue.groupId,
      projectId: locatorValue.projectId,
      collectionId: locatorValue.collectionId,
    }, "collection");
    const found = findCollection(workspace, locator);
    if (!found) throw new Error(`Collection not found at complete locator: ${JSON.stringify(locator)}`);
    return found;
  }

  function locateApiInCandidate(workspace: ContractWorkspace, locatorValue: ApiLocator): ApiLocation {
    const locator = parseLocator(ApiLocatorSchema, {
      workspaceId: locatorValue.workspaceId,
      groupId: locatorValue.groupId,
      projectId: locatorValue.projectId,
      collectionId: locatorValue.collectionId,
      folderIds: locatorValue.folderIds,
      apiId: locatorValue.apiId,
    }, "API");
    const found = findApi(workspace, locator);
    if (!found) throw new Error(`API not found at complete locator: ${JSON.stringify(locator)}`);
    return found;
  }

function setContainerOperations(
  candidate: ContractWorkspace,
  locator: CollectionLocator | FolderLocator,
  operations: ContainerOperations | CollectionContainerOperations,
): ContainerOperations | CollectionContainerOperations {
    const preOperations = OperationListSchema.parse(operations.preOperations);
    const postOperations = OperationListSchema.parse(operations.postOperations);
    if ("folderIds" in locator) {
      const collectionLocation = locateCollectionInCandidate(candidate, locator);
      const found = findFolder(collectionLocation.collection, locator.folderIds);
      if (!found) throw new Error(`Folder not found at complete locator: ${JSON.stringify(locator)}`);
      found.folder.preOperations = preOperations;
      found.folder.postOperations = postOperations;
    } else {
      const collectionLocation = locateCollectionInCandidate(candidate, locator);
      collectionLocation.collection.preOperations = preOperations;
      collectionLocation.collection.postOperations = postOperations;
      if (!("variables" in operations)) throw new TypeError("Collection container variables are required");
      collectionLocation.collection.variables = recordOfStrings(operations.variables, "container.variables");
      return { preOperations, postOperations, variables: collectionLocation.collection.variables };
    }
    return { preOperations, postOperations };
  }

  async function resolveRoot(dir: string): Promise<string> {
    const directory = await resolveTargetDirectory(dir);
    assertKnownDirectory(directory);
    if (!workspaceMarker(directory.root)) throw localWorkspaceError("workspace-unreadable", `工作区元数据文件不可用: ${directory.root}`, directory.root);
    const current = active;
    if (current && sameWorkspaceDirectory(current.directory, directory)) {
      await verifyWorkspaceDirectory(current.directory);
      return current.root;
    }
    assertKnownDirectory(directory);
    knownDirectories.set(directory.root, directory);
    return directory.root;
  }

  async function open(dir: string, transition?: WorkspaceTransition, project?: ProjectLocator): Promise<WorkspaceOpenView> {
    return enqueue(async () => {
      const directory = await resolveTargetDirectory(dir);
      const { root } = directory;
      assertKnownDirectory(directory);
      workspaceMarker(root);
      if (active && sameWorkspaceDirectory(active.directory, directory)) {
        if (project && !findProject(active.workspace, project)) throw localWorkspaceError("project-missing", `目标项目已不存在: ${root}`, root);
        await verifyWorkspaceDirectory(active.directory);
        return { ...publicView(active), disposition: "reused" };
      }

      const loaded = await storage.load(root);
      const workspace = ContractWorkspaceSchema.parse(loaded.workspace);
      // Core returns an empty read-only view when it cannot read workspace metadata.
      // Asset-level diagnostics still allow opening a real read-only workspace.
      if (loaded.readOnly && workspace.name === "" && workspace.groups.length === 0) {
        const problem = loaded.problems.find((item) => isWorkspaceFilePath(item.file));
        if (problem) throw localWorkspaceError("workspace-unreadable", `无法读取工作区 ${root}: ${problem.message}`, root);
      }
      if (project && !findProject(workspace, project)) throw localWorkspaceError("project-missing", `目标项目已不存在: ${root}`, root);
      const next: ActiveSession = {
        root,
        directory,
        workspace,
        problems: clone(loaded.problems),
        readOnly: loaded.readOnly,
        revision: loaded.revision,
      };
      const commit = (): WorkspaceOpenView => {
        active = next;
        knownDirectories.set(root, directory);
        activeContextGeneration += 1;
        return { ...publicView(next), disposition: "opened" };
      };
      const verifyTarget = () => verifyWorkspaceDirectory(directory);
      const opened = transition ? await transition(commit, verifyTarget) : await verifyTarget().then(commit);
      acknowledgedGeneration = activeContextGeneration;
      return opened;
    }, "open");
  }

  async function create(dir: string, name: string, transition?: WorkspaceTransition): Promise<SessionView> {
    return enqueue(async () => {
      if (!dir) throw new Error("未指定工作区目录");
      const workspaceName = sanitizeNodeName(name);
      const path = resolve(dir);
      await mkdir(path, { recursive: true });
      const directory = await resolveTargetDirectory(path);
      const { root } = directory;
      assertKnownDirectory(directory);
      if (workspaceMarker(root)) throw new Error("目录已是工作区");
      const workspace = ContractWorkspaceSchema.parse({
        formatVersion: 1,
        id: newId("workspace"),
        name: workspaceName,
        variables: {},
        groups: [{ id: newId("group"), name: "默认分组", default: true, projects: [] }],
      });
      const saveOptions = { expectedRevision: "empty", deletions: [], assertDirectory: () => verifyWorkspaceDirectory(directory) };
      const saved = await storage.save(root, workspace, saveOptions);
      const commit = (): SessionView => {
        const next: ActiveSession = { root, directory, workspace, problems: [], readOnly: false, revision: saved.revision };
        active = next;
        knownDirectories.set(root, directory);
        activeContextGeneration += 1;
        return publicView(next);
      };
      const verifyTarget = () => verifyWorkspaceDirectory(directory);
      const created = transition ? await transition(commit, verifyTarget) : await verifyTarget().then(commit);
      acknowledgedGeneration = activeContextGeneration;
      return created;
    }, "open");
  }

  async function ensureDefaultGroup(): Promise<ContractGroup> {
    return enqueue(async () => {
      const current = requireActive();
      const existing = current.workspace.groups.find((group) => group.default === true);
      if (existing) return clone(existing);
      if (current.readOnly) throw new Error("工作区处于只读模式，不能写入");
      const candidate = clone(current.workspace);
      const group: ContractGroup = { id: newId("group"), name: "默认分组", default: true, projects: [] };
      if (candidate.groups.some((item) => item.id === group.id)) throw new Error(`Target identity collision for group:${group.id}`);
      candidate.groups.unshift(group);
      const parsed = ContractWorkspaceSchema.parse(candidate);
      await verifyWorkspaceDirectory(current.directory);
      const saved = await storage.save(current.root, parsed, await workspaceSaveOptions(current, []));
      active = { ...current, partial: undefined, workspace: parsed, revision: saved.revision };
      return clone(group);
    });
  }

  async function validate(): Promise<LoadProblem[]> {
    return enqueue(async () => {
      const current = requireActive();
      await verifyWorkspaceDirectory(current.directory);
      return clone((await storage.load(current.root)).problems);
    }, "read");
  }

  function locateProject(locatorValue: ProjectLocator): ProjectLocation | undefined {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findProject(workspace, locator);
      return found ? { project: found.project, group: found.group } : undefined;
    });
  }

  function locateApi(locatorValue: ApiLocator): ApiLocation | undefined {
    const locator = parseLocator(ApiLocatorSchema, locatorValue, "API");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      return findApi(workspace, locator);
    });
  }

  function locateCollection(locatorValue: CollectionLocator): CollectionLocation | undefined {
    const locator = parseLocator(CollectionLocatorSchema, locatorValue, "collection");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findCollection(workspace, locator);
      if (!found) return undefined;
      return { collection: found.collection, project: found.project, group: found.group };
    });
  }

  function locateFolder(locatorValue: FolderLocator): { folder: ContractFolder; collection: ContractCollection; project: ContractProject; group: ContractGroup; folderAncestors: ContractFolder[] } | undefined {
    const locator = parseLocator(FolderLocatorSchema, locatorValue, "folder");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findCollection(workspace, locator);
      if (!found) return undefined;
      const folder = findFolder(found.collection, locator.folderIds);
      return folder ? { folder: folder.folder, collection: found.collection, project: found.project, group: found.group, folderAncestors: folder.ancestors } : undefined;
    });
  }

  function locateWorkflow(locatorValue: WorkflowLocator): WorkflowLocation | undefined {
    const locator = parseLocator(WorkflowLocatorSchema, locatorValue, "workflow");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findProject(workspace, locator);
      if (!found) return undefined;
      const workflow = single(found.project.workflows.filter((item) => item.id === locator.workflowId), `workflow ${locator.workflowId}`);
      return workflow ? { workflow, project: found.project, group: found.group } : undefined;
    });
  }

  function locateEnvironment(locatorValue: EnvironmentLocator): EnvironmentLocation | undefined {
    const locator = parseLocator(EnvironmentLocatorSchema, locatorValue, "environment");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findProject(workspace, locator);
      if (!found) return undefined;
      const environment = single(found.project.environments.filter((item) => item.id === locator.environmentId), `environment ${locator.environmentId}`);
      return environment ? { environment, project: found.project, group: found.group } : undefined;
    });
  }

  function locateModel(locatorValue: ModelLocator): ModelLocation | undefined {
    const locator = parseLocator(ModelLocatorSchema, locatorValue, "model");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findProject(workspace, locator);
      if (!found) return undefined;
      const model = single(found.project.models.filter((item) => item.id === locator.modelId), `model ${locator.modelId}`);
      return model ? { model, project: found.project, group: found.group } : undefined;
    });
  }

  function locateComponent(locatorValue: ComponentLocator): ComponentLocation | undefined {
    const locator = parseLocator(ComponentLocatorSchema, locatorValue, "component");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findProject(workspace, locator);
      if (!found) return undefined;
      const component = single(found.project.components.filter((item) => item.kind === locator.componentKind && item.id === locator.componentId), `component ${locator.componentId}`);
      return component ? { component, project: found.project, group: found.group } : undefined;
    });
  }

  function listModels(locatorValue: ProjectLocator): ModelAsset[] {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return readWorkspace((workspace) => {
      const found = findProject(workspace, locator);
      if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
      return found.project.models;
    });
  }

  function listComponents(locatorValue: ProjectLocator): ComponentAsset[] {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return readWorkspace((workspace) => {
      const found = findProject(workspace, locator);
      if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
      return found.project.components;
    });
  }

  function referencesTo(locatorValue: ProjectLocator, assetId: string) {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return readWorkspace((workspace) => {
      const found = findProject(workspace, locator);
      if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
      return projectAssetContext(found.project).referencesTo(assetId);
    });
  }

  function workflowImpact(locatorValue: WorkflowImpactLocator): WorkflowImpactEntryDTO[] {
    const locator = parseLocator(WorkflowImpactLocatorSchema, locatorValue, "workflow impact");
    return readWorkspace((workspace) => {
      checkedWorkspace(workspace, locator.workspaceId);
      const found = findApi(workspace, locator);
      if (!found) return [];
      return found.project.workflows.flatMap((workflow) => workflow.nodes
        .filter((node) => node.kind === "request"
          && node.apiId === locator.apiId
          && (locator.caseId === undefined || node.caseId === locator.caseId))
        .map((node) => ({ workflowId: workflow.id, workflowName: workflow.name, status: workflow.status, nodeId: node.id, ...(node.label === undefined ? {} : { nodeLabel: node.label }) })));
    });
  }

  async function createGroup(locatorValue: WorkspaceLocator, rawName: string): Promise<ContractGroup> {
    const locator = parseLocator(WorkspaceLocatorSchema, locatorValue, "workspace");
    return mutate((candidate) => {
      checkedWorkspace(candidate, locator.workspaceId);
      const id = newId("group");
      if (candidate.groups.some((group) => group.id === id)) throw new Error(`Target identity collision for group:${id}`);
      const group: ContractGroup = { id, name: sanitizeNodeName(rawName), projects: [] };
      candidate.groups.push(group);
      return { value: group };
    });
  }

  async function createProject(locatorValue: GroupLocator, rawName: string): Promise<ContractProject> {
    const locator = parseLocator(GroupLocatorSchema, locatorValue, "group");
    return mutate((candidate) => {
      checkedWorkspace(candidate, locator.workspaceId);
      const group = findGroup(candidate, locator.groupId);
      if (!group) throw new Error(`Group not found at complete locator: ${JSON.stringify(locator)}`);
      const id = newId("project");
      if (group.projects.some((project) => project.id === id)) throw new Error(`Target identity collision for project:${id}`);
      const project = ContractProjectSchema.parse({ id, name: sanitizeNodeName(rawName), globals: {} });
      group.projects.push(project);
      return { value: project };
    });
  }

  async function createCollection(locatorValue: ProjectLocator, rawName: string): Promise<ContractCollection> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      const id = newId("collection", project.id);
      if (allProjectIds(project).has(id)) throw new Error(`Target identity collision for collection:${id}`);
      const collection = ContractCollectionSchema.parse({ id, name: sanitizeNodeName(rawName) });
      project.collections.push(collection);
      return { value: collection };
    });
  }

  async function createFolder(parentValue: ApiParentLocator, rawName: string): Promise<ContractFolder> {
    const parent = parseLocator(ApiParentLocatorSchema, parentValue, "API parent");
    return mutate((candidate) => {
      const collectionLocation = locateCollectionInCandidate(candidate, parent);
      const id = newId("folder", collectionLocation.project.id);
      if (allProjectIds(collectionLocation.project).has(id)) throw new Error(`Target identity collision for folder:${id}`);
      const folder: ContractFolder = { id, name: sanitizeNodeName(rawName), preOperations: [], postOperations: [], folders: [], apis: [] };
      if ("folderIds" in parent) {
        const target = findFolder(collectionLocation.collection, parent.folderIds);
        if (!target) throw new Error(`Parent folder not found: ${JSON.stringify(parent)}`);
        target.folder.folders.push(folder);
      } else collectionLocation.collection.folders.push(folder);
      return { value: folder };
    });
  }

  async function createApi(parentValue: ApiParentLocator, inputValue: CreateApiInput): Promise<ApiAsset> {
    const parent = parseLocator(ApiParentLocatorSchema, parentValue, "API parent");
    const input = clone(inputValue);
    return mutate((candidate) => {
      const collectionLocation = locateCollectionInCandidate(candidate, parent);
      const api = makeDefaultApi(input, newId, collectionLocation.project.id);
      if (allProjectIds(collectionLocation.project).has(api.contract.id)) throw new Error(`Target identity collision for contract:${api.contract.id}`);
      if ("folderIds" in parent) {
        const target = findFolder(collectionLocation.collection, parent.folderIds);
        if (!target) throw new Error(`Parent folder not found: ${JSON.stringify(parent)}`);
        target.folder.apis.push(api);
      } else collectionLocation.collection.apis.push(api);
      return { value: api };
    });
  }

  async function createApiFromRequestDraft(
    inputValue: CreateApiFromRequestDraftInput,
    knownCredentialLiterals: readonly string[] = [],
    draftWriteContext?: DraftWriteContext,
  ): Promise<{ locator: ApiLocator; detail: { api: ApiAsset; locator: ApiLocator; sourceApiRevision: string; sourceProjectRevision: string; envs: Array<{ id: string; name: string; locator: EnvironmentLocator }> } }> {
    const projectLocator = parseLocator(ProjectLocatorSchema, inputValue.project, "project");
    const target = parseLocator(RequestSaveTargetSchema, inputValue.targetParent, "request save target");
    const request = ApiRequestSchema.parse(clone(inputValue.request));
    const name = inputValue.name;
    const expectedProjectRevision = inputValue.sourceProjectRevision;
    const fields = clone(inputValue.fields);
    if (!expectedProjectRevision) throw new Error("Project source revision is required to save a free request.");
    return mutate((candidate, current) => {
      if (draftWriteContext) assertDraftWriteContext(draftWriteContext, current);
      if (fields.some((field) => field.needsInput)) throw new Error("请先补齐调试恢复字段，再保存请求草稿。");
      if (containsKnownCredentialLiteral(request, knownCredentialLiterals)) {
        throw new Error("拒绝保存包含已知凭据字面值的请求草稿。");
      }
      if (!("kind" in target) && (target.workspaceId !== projectLocator.workspaceId
        || target.groupId !== projectLocator.groupId || target.projectId !== projectLocator.projectId)) {
        throw new Error("Free request target module must belong to its captured project.");
      }
      const { project } = locateProjectInCandidate(candidate, projectLocator);
      const collection = "kind" in target ? resolveDefaultCollection(project, target.expectedCollectionId)
        : single(project.collections.filter((item) => item.id === target.collectionId), `collection ${target.collectionId}`);
      const folder = collection && "folderIds" in target ? findFolder(collection, target.folderIds)?.folder : undefined;
      if (!("kind" in target) && (!collection || ("folderIds" in target && !folder))) throw new Error("REQUEST_SAVE_TARGET_MISSING");
      const actualProjectRevision = createProjectSnapshot(project).definitionRevision;
      if (actualProjectRevision !== expectedProjectRevision) {
        throw new WorkspaceStorageError("revision-conflict", `Project source revision conflict at ${JSON.stringify(projectLocator)}: expected ${expectedProjectRevision}, received ${actualProjectRevision}`);
      }
      const targetCollection = collection ?? appendDefaultCollection(project);
      const container = folder ?? targetCollection;
      const api = makeDefaultApi({
        name,
        protocol: request.protocol,
        ...(request.protocol === "http" || request.protocol === "soap" ? { method: request.method } : {}),
        baseUrl: request.baseUrl,
        path: request.path,
      }, newId, project.id);
      const template = inputValue.copy ? ApiAssetSchema.parse(inputValue.copy) : api;
      if (inputValue.copy) {
        if (container.apis.some(item=>item.contract.metadata.name===api.contract.metadata.name)) throw Error("directory-name-conflict");
        if (containsKnownCredentialLiteral(template,knownCredentialLiterals)) throw Error("directory-dependency");
        const occupied=allProjectIds(project);
        if(template.cases.some(item=>occupied.has(item.id)))throw Error("directory-identity-conflict");
      }
      const completeApi = ApiAssetSchema.parse({
        ...template,
        contract: { ...template.contract, metadata:{ ...template.contract.metadata,name:api.contract.metadata.name }, request },
      });
      if (allProjectIds(project).has(completeApi.contract.id)) {
        throw new Error(`Target identity collision for contract:${completeApi.contract.id}`);
      }
      container.apis.push(completeApi);
      if(inputValue.copy)rankDuplicate(project,[targetCollection.id,...("folderIds" in target?target.folderIds:[])].join("/"),inputValue.copySourceId,completeApi.contract.id);
      const locator: ApiLocator = {
        ...projectLocator,
        collectionId: targetCollection.id,
        folderIds: "folderIds" in target ? [...target.folderIds] : [],
        apiId: completeApi.contract.id,
      };
      const detail = {
        api: completeApi,
        locator,
        sourceApiRevision: getSourceApiRevision(completeApi),
        sourceProjectRevision: createProjectSnapshot(project).definitionRevision,
        envs: project.environments.map((environment) => ({
          id: environment.id,
          name: environment.name,
          locator: { ...projectLocator, environmentId: environment.id },
        })),
      };
      return { value: { locator, detail } };
    });
  }

  async function saveApi(
    locatorValue: ApiLocator,
    inputValue: ApiAsset,
    knownCredentialLiterals: readonly string[] = [],
    draftWriteContext?: DraftWriteContext,
    expectedSourceApiRevision?: string,
    preview?: ApiSavePreview,
  ): Promise<{ api: ApiAsset; sourceApiRevision: string; sourceProjectRevision: string }> {
    const locator = parseLocator(ApiLocatorSchema, locatorValue, "API");
    const submitted = ApiAssetSchema.parse(clone(inputValue));
    return mutate((candidate, current, replaying, merged) => {
      let input = merged ?? submitted;
      if (draftWriteContext) assertDraftWriteContext(draftWriteContext, current);
      if (containsKnownCredentialLiteral(input, knownCredentialLiterals)) {
        throw new Error("拒绝保存包含已知凭据字面值的接口资源。");
      }
      const located = locateApiInCandidate(candidate, {
        workspaceId: locator.workspaceId,
        groupId: locator.groupId,
        projectId: locator.projectId,
        collectionId: locator.collectionId,
        folderIds: locator.folderIds,
        apiId: locator.apiId,
      });
      if (expectedSourceApiRevision && !replaying) {
        const actualRevision = getSourceApiRevision(located.api);
        if (actualRevision !== expectedSourceApiRevision) {
          throw new WorkspaceStorageError("revision-conflict", `API source revision conflict at ${JSON.stringify(locator)}: expected ${expectedSourceApiRevision}, received ${actualRevision}`);
        }
      }
      if (preview?.kind === "append-contract-cases") assertContractPreview(preview, contractPreview(located.project.id, located.api, located.project));
      if (preview?.kind === "update-contract-boundaries") {
        if (merged) throw Error("contract-stale");
        input = applyEditedContractChoices(located.api, input, located.project, preview.ids);
      }
      if (input.contract.id !== locator.apiId) throw new Error("API contract.id must match its locator");
      for (const item of input.cases) {
        if (!item.dataDriver || !("bindings" in item.dataDriver)) continue;
        const original = located.api.cases.find(existing => existing.id === item.id && existing.scope === item.scope);
        if (!sameProjectSaveValue(original, item)) checkCaseBindings(located.project, item);
      }
      const removed = located.api.cases.filter((before) => !input.cases.some((after) => after.id === before.id && after.scope === before.scope));
      const removedLogicalCases = new Set(removed.map((testCase) => testCase.id).filter((caseId) => !input.cases.some((item) => item.id === caseId)));
      const assertDependencies = guardRemoval(current.root, located.project, locator, new Set([locator.apiId]), removedLogicalCases, locator);
      const container = locator.folderIds.length
        ? findFolder(located.collection, locator.folderIds)?.folder
        : located.collection;
      if (!container) throw new Error(`API parent not found: ${JSON.stringify(locator)}`);
      const list = container.apis;
      const index = list.findIndex((item) => item.contract.id === locator.apiId);
      if (index < 0) throw new Error(`API not found at complete locator: ${JSON.stringify(locator)}`);
      list[index] = input;
      if (input.contract.metadata.status === "published") {
        const gate = projectAssetContext(located.project).checkGate("publish", input.contract.id);
        if (!gate.ok) {
          const details = gate.diagnostics.map((diagnostic) =>
            `${diagnostic.code} [${diagnostic.ownerId} ${diagnostic.path}${diagnostic.targetId ? ` -> ${diagnostic.targetId}` : ""}]`,
          ).join("; ");
          throw new Error(`API_PUBLISH_GATE_FAILED: ${details}`);
        }
      }
      const beforeFiles = listContractWorkspaceDefinitionFiles(current.workspace);
      const afterFiles = listContractWorkspaceDefinitionFiles(candidate);
      const removedCaseFiles = removed.map((testCase) => casePath(locator, testCase)).filter((file) => beforeFiles.includes(file) && !afterFiles.includes(file));
      return {
        value: {
          api: input,
          sourceApiRevision: getSourceApiRevision(input),
          sourceProjectRevision: createProjectSnapshot(located.project).definitionRevision,
        },
        deletions: removedCaseFiles, assertDependencies,
      };
    }, { kind: "api", locator });
  }

  async function saveCase(
    locatorValue: CaseLocator,
    inputValue: ApiTestCase,
    expectedSourceApiRevision: string,
    knownCredentialLiterals: readonly string[] = [],
    draftWriteContext?: DraftWriteContext,
    fields: readonly DebugFieldState[] = [],
  ): Promise<CaseDraftSaveResult> {
    const locator = parseLocator(CaseLocatorSchema, locatorValue, "case");
    const submitted = ApiTestCaseSchema.parse(clone(inputValue));
    if (!expectedSourceApiRevision) throw new Error("API source revision is required to save a case");
    return mutate((candidate, current, replaying, merged) => {
      const input = merged?.cases.find(item => item.id === locator.caseId && item.scope === locator.scope) ?? submitted;
      if (draftWriteContext) assertDraftWriteContext(draftWriteContext, current);
      if (input.id !== locator.caseId || input.scope !== locator.scope) throw new Error("Case id and scope must match its locator");
      if (fields.some((field) => field.needsInput)) throw new Error("请先补齐调试恢复字段，再保存用例。");
      if (containsKnownCredentialLiteral(input, knownCredentialLiterals)) {
        throw new Error("拒绝保存包含已知凭据字面值的用例。");
      }
      const located = locateApiInCandidate(candidate, {
        workspaceId: locator.workspaceId,
        groupId: locator.groupId,
        projectId: locator.projectId,
        collectionId: locator.collectionId,
        folderIds: locator.folderIds,
        apiId: locator.apiId,
      });
      const actualRevision = getSourceApiRevision(located.api);
      if (!replaying && actualRevision !== expectedSourceApiRevision) {
        throw new WorkspaceStorageError("revision-conflict", `API source revision conflict at ${JSON.stringify(locator)}: expected ${expectedSourceApiRevision}, received ${actualRevision}`);
      }
      checkCaseBindings(located.project, input);
      const index = located.api.cases.findIndex((testCase) => testCase.id === locator.caseId && testCase.scope === locator.scope);
      if (index < 0) located.api.cases.push(input);
      else located.api.cases[index] = input;
      return { value: { testCase: input, sourceApiRevision: getSourceApiRevision(located.api),
        sourceProjectRevision: createProjectSnapshot(located.project).definitionRevision } };
    }, { kind: "case", locator, case: { id: locator.caseId, scope: locator.scope } });
  }

  async function saveRequestDraft(
    locatorValue: ApiLocator,
    requestValue: ApiRequest,
    expectedSourceApiRevision: string,
    fields: readonly DebugFieldState[] = [],
    knownCredentialLiterals: readonly string[] = [],
    draftWriteContext?: DraftWriteContext,
  ): Promise<ApiRequestDraftSaveResult> {
    const locator = parseLocator(ApiLocatorSchema, locatorValue, "API");
    const submitted = ApiRequestSchema.parse(clone(requestValue));
    if (!expectedSourceApiRevision) throw new Error("API source revision is required to save a request draft");
    return mutate((candidate, current, replaying, merged) => {
      const request = merged?.contract.request ?? submitted;
      if (draftWriteContext) assertDraftWriteContext(draftWriteContext, current);
      const located = locateApiInCandidate(candidate, locator);
      const actualRevision = getSourceApiRevision(located.api);
      if (!replaying && actualRevision !== expectedSourceApiRevision) {
        throw new WorkspaceStorageError("revision-conflict", `API source revision conflict at ${JSON.stringify(locator)}: expected ${expectedSourceApiRevision}, received ${actualRevision}`);
      }
      if (fields.some((field) => field.needsInput)) throw new Error("请先补齐调试恢复字段，再保存请求草稿。");
      if (containsKnownCredentialLiteral(request, knownCredentialLiterals)) {
        throw new Error("拒绝保存包含已知凭据字面值的请求草稿。");
      }
      const incompatibleCase = located.api.cases.find((testCase) =>
        testCase.requestOverride && testCase.requestOverride.protocol !== request.protocol,
      );
      if (incompatibleCase) {
        const caseLocator: CaseLocator = { ...locator, caseId: incompatibleCase.id, scope: incompatibleCase.scope };
        throw new Error(`Request protocol is incompatible with saved case override at ${JSON.stringify(caseLocator)}`);
      }
      const updated = ApiAssetSchema.parse({
        ...located.api,
        contract: { ...located.api.contract, request },
      });
      const container = locator.folderIds.length
        ? findFolder(located.collection, locator.folderIds)?.folder
        : located.collection;
      if (!container) throw new Error(`API parent not found: ${JSON.stringify(locator)}`);
      const index = container.apis.findIndex((item) => item.contract.id === locator.apiId);
      if (index < 0) throw new Error(`API not found at complete locator: ${JSON.stringify(locator)}`);
      container.apis[index] = updated;
      return { value: { request: updated.contract.request, sourceApiRevision: getSourceApiRevision(updated),
        sourceProjectRevision: createProjectSnapshot(located.project).definitionRevision } };
    }, { kind: "api", locator, requestOnly: true });
  }

  async function saveDraftCase(
    locatorValue: CaseLocator,
    inputValue: ApiTestCase,
    expectedSourceApiRevision: string,
    deletedCasesValue: readonly { caseId: string; scope: string }[] = [],
    knownCredentialLiterals: readonly string[] = [],
    draftWriteContext?: DraftWriteContext,
    fields: readonly DebugFieldState[] = [],
  ): Promise<CaseDraftSaveResult> {
    const locator = parseLocator(CaseLocatorSchema, locatorValue, "case");
    const submitted = ApiTestCaseSchema.parse(clone(inputValue));
    const deletedCases = deletedCasesValue.map((identity) => ({ caseId: identity.caseId, scope: identity.scope }));
    if (deletedCases.some((identity) => !identity.caseId || !identity.scope)
      || new Set(deletedCases.map((identity) => `${identity.caseId}\0${identity.scope}`)).size !== deletedCases.length) {
      throw new TypeError("Invalid physical case deletion list.");
    }
    if (!expectedSourceApiRevision) throw new Error("API source revision is required to save a case draft");
    return mutate((candidate, current, replaying, merged) => {
      const input = merged?.cases.find(item => item.id === locator.caseId && item.scope === locator.scope) ?? submitted;
      if (draftWriteContext) assertDraftWriteContext(draftWriteContext, current);
      if (input.id !== locator.caseId || input.scope !== locator.scope) throw new Error("Case id and scope must match its locator");
      const located = locateApiInCandidate(candidate, locator);
      const actualRevision = getSourceApiRevision(located.api);
      if (!replaying && actualRevision !== expectedSourceApiRevision) {
        throw new WorkspaceStorageError("revision-conflict", `API source revision conflict at ${JSON.stringify(locator)}: expected ${expectedSourceApiRevision}, received ${actualRevision}`);
      }
      if (fields.some((field) => field.needsInput)) throw new Error("请先补齐调试恢复字段，再保存用例草稿。");
      if (containsKnownCredentialLiteral(input, knownCredentialLiterals)) {
        throw new Error("拒绝保存包含已知凭据字面值的用例草稿。");
      }
      if (deletedCases.some((identity) => identity.caseId === locator.caseId && identity.scope === locator.scope)) {
        throw new Error("不能同时保存并删除同一物理用例。");
      }
      checkCaseBindings(located.project, input);
      const removalTargets = deletedCases.map((identity) => {
        const target = located.api.cases.find((item) => item.id === identity.caseId && item.scope === identity.scope);
        if (!target) throw new Error(`Case version not found: ${identity.caseId} / ${identity.scope}`);
        return target;
      });
      const deletedKeys = new Set(deletedCases.map((identity) => `${identity.caseId}\0${identity.scope}`));
      // Module execution follows case order. Only newly created variants go at the end.
      const nextCases = located.api.cases.filter((item) => !deletedKeys.has(`${item.id}\0${item.scope}`));
      const existing = nextCases.findIndex((item) => item.id === locator.caseId && item.scope === locator.scope);
      if (existing < 0) nextCases.push(input);
      else nextCases[existing] = input;
      const removed = new Set(removalTargets.map(item => item.id).filter(id => !nextCases.some(item => item.id === id)));
      const assertDependencies = guardRemoval(current.root, located.project, locator, new Set([locator.apiId]), removed, locator);
      const updated = ApiAssetSchema.parse({
        ...located.api,
        cases: nextCases,
      });
      const container = locator.folderIds.length
        ? findFolder(located.collection, locator.folderIds)?.folder
        : located.collection;
      if (!container) throw new Error(`API parent not found: ${JSON.stringify(locator)}`);
      const index = container.apis.findIndex((item) => item.contract.id === locator.apiId);
      if (index < 0) throw new Error(`API not found at complete locator: ${JSON.stringify(locator)}`);
      container.apis[index] = updated;
      const deletions = removalTargets.flatMap((target) => knownExactFile(current.workspace, casePath(locator, target)));
      return { assertDependencies, value: { testCase: input, sourceApiRevision: getSourceApiRevision(updated),
        sourceProjectRevision: createProjectSnapshot(located.project).definitionRevision }, ...(deletions.length ? { deletions } : {}) };
    }, { kind: "case", locator, case: { id: locator.caseId, scope: locator.scope }, deletes: deletedCases });
  }

  async function deleteCase(locatorValue: CaseLocator): Promise<void> {
    const locator = parseLocator(CaseLocatorSchema, locatorValue, "case");
    return mutate((candidate, current) => {
      const located = locateApiInCandidate(candidate, locator);
      const index = located.api.cases.findIndex((testCase) => testCase.id === locator.caseId && testCase.scope === locator.scope);
      if (index < 0) throw new Error(`Case version not found: ${locator.caseId} / ${locator.scope}`);
      const target = located.api.cases[index];
      let assertDependencies: (() => void) | undefined;
      if (!located.api.cases.some((testCase, itemIndex) => itemIndex !== index && testCase.id === target.id)) {
        assertDependencies = guardRemoval(current.root, located.project, locator, new Set([locator.apiId]), new Set([target.id]), locator);
      }
      located.api.cases.splice(index, 1);
      const path = casePath(locator, target);
      return { value: undefined, deletions: knownExactFile(current.workspace, path), assertDependencies };
    });
  }

  async function createModel(locatorValue: ProjectLocator, inputValue: CreateModelInput): Promise<ModelAsset> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    const input = clone(inputValue);
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      const id = newId("model", undefined, project.id);
      if (allProjectIds(project).has(id)) throw new Error(`Target identity collision for model:${id}`);
      const model = ModelAssetSchema.parse({ formatVersion: 1, id, ...input });
      project.models.push(model);
      return { value: model };
    });
  }

  async function saveModel(locatorValue: ModelLocator, inputValue: ModelAsset): Promise<ModelAsset> {
    const locator = parseLocator(ModelLocatorSchema, locatorValue, "model");
    const input = ModelAssetSchema.parse(clone(inputValue));
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      if (input.id !== locator.modelId) throw new Error("Model id must match its locator");
      const index = project.models.findIndex((item) => item.id === locator.modelId);
      if (index < 0) throw new Error(`Model not found: ${locator.modelId}`);
      project.models[index] = input;
      return { value: input };
    });
  }

  async function createComponent(locatorValue: ProjectLocator, inputValue: CreateComponentInput): Promise<ComponentAsset> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    const input = clone(inputValue);
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      const id = newId("component", undefined, project.id);
      if (allProjectIds(project).has(id)) throw new Error(`Target identity collision for component:${id}`);
      const component = ComponentAssetSchema.parse({ formatVersion: 1, id, ...input });
      project.components.push(component);
      return { value: component };
    });
  }

  async function saveComponent(locatorValue: ComponentLocator, inputValue: ComponentAsset): Promise<ComponentAsset> {
    const locator = parseLocator(ComponentLocatorSchema, locatorValue, "component");
    const input = ComponentAssetSchema.parse(clone(inputValue));
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      if (input.id !== locator.componentId || input.kind !== locator.componentKind) throw new Error("Component identity and kind must match its locator");
      const index = project.components.findIndex((item) => item.kind === locator.componentKind && item.id === locator.componentId);
      if (index < 0) throw new Error(`Component not found: ${locator.componentId}`);
      project.components[index] = input;
      return { value: input };
    });
  }

  async function saveMockConfig(
    locatorValue: ProjectLocator,
    inputValue: MockProjectConfig,
    expectedSourceProjectRevision: string,
    context: Pick<DraftWriteContext, "root" | "generation">,
  ): Promise<MockProjectConfig> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    const config = MockProjectConfigSchema.parse(clone(inputValue));
    return mutate((candidate, current) => {
      if (current.root !== context.root || activeContextGeneration !== context.generation) {
        throw new Error("工作区上下文已更改，拒绝保存 Mock 配置。");
      }
      const { project } = locateProjectInCandidate(candidate, locator);
      if (createProjectSnapshot(project).definitionRevision !== expectedSourceProjectRevision) {
        throw new Error("Mock 配置已变化，请刷新后重试。");
      }
      project.mock = config;
      return { value: config };
    });
  }

  async function createEnvironment(locatorValue: ProjectLocator, inputValue: CreateEnvironmentInput): Promise<Environment> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    const input = clone(inputValue);
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      const id = newId("environment", undefined, project.id);
      if (project.environments.some((environment) => environment.id === id)) throw new Error(`Target identity collision for environment:${id}`);
      const environment = EnvironmentSchema.parse({ ...input, id, variables: input.variables ?? {}, baseUrls: input.baseUrls ?? {} });
      project.environments.push(environment);
      return { value: environment };
    });
  }

  async function setEnvironmentVariables(locatorValue: EnvironmentLocator, variablesValue: Record<string, string>): Promise<Environment> {
    const locator = parseLocator(EnvironmentLocatorSchema, locatorValue, "environment");
    const variables = recordOfStrings(variablesValue, "variables");
    return mutate((candidate) => {
      const found = findProject(candidate, locator);
      if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
      const environment = single(found.project.environments.filter((item) => item.id === locator.environmentId), `environment ${locator.environmentId}`);
      if (!environment) throw new Error(`Environment not found: ${locator.environmentId}`);
      environment.variables = variables;
      return { value: environment };
    }, { kind: "project-asset", locator, selected: project => project.environments.find(item => item.id === locator.environmentId),
      dependencies: workspace => workspaceEnvironmentDependencies(workspace, locator, locator.environmentId) });
  }

  async function setEnvironmentBaseUrls(locatorValue: EnvironmentLocator, baseUrlsValue: Record<string, string>): Promise<Environment> {
    const locator = parseLocator(EnvironmentLocatorSchema, locatorValue, "environment");
    const baseUrls = recordOfStrings(baseUrlsValue, "baseUrls");
    return mutate((candidate) => {
      const found = findProject(candidate, locator);
      if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
      const environment = single(found.project.environments.filter((item) => item.id === locator.environmentId), `environment ${locator.environmentId}`);
      if (!environment) throw new Error(`Environment not found: ${locator.environmentId}`);
      environment.baseUrls = baseUrls;
      return { value: environment };
    }, { kind: "project-asset", locator, selected: project => project.environments.find(item => item.id === locator.environmentId),
      dependencies: workspace => workspaceEnvironmentDependencies(workspace, locator, locator.environmentId, baseUrls) });
  }

  async function setProjectGlobals(locatorValue: ProjectLocator, inputValue: ProjectGlobalSettings): Promise<ProjectGlobalSettings> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    const input = clone(inputValue);
    const variables = recordOfStrings(input.variables, "variables");
    const globals: ProjectGlobals = ProjectGlobalsSchema.parse({ query: input.query, headers: input.headers, cookies: input.cookies, body: input.body });
    return mutate((candidate, current, replaying) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      if (replaying && (candidate.name !== current.workspace.name
        || project.name !== locateProjectInCandidate(current.workspace, locator).project.name)) {
        throw localWorkspaceError("revision-conflict", "Workspace revision changed during global settings edit.", current.root);
      }
      project.variables = variables;
      project.globals = globals;
      return { value: { variables, ...globals } };
    }, { kind: "project-asset", locator, selected: project => ({ variables: project.variables, globals: project.globals }) });
  }

  function getProjectGlobals(locatorValue: ProjectLocator): ProjectGlobalSettings {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return readWorkspace((workspace) => {
      const found = findProject(workspace, locator);
      if (!found) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
      return { variables: found.project.variables, ...found.project.globals };
    });
  }

  async function setStressPolicy(locatorValue: ProjectLocator, policyValue: StressTargetPolicy): Promise<StressTargetPolicy> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    const policy = StressPolicySchema.parse(clone(policyValue));
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      project.stressPolicy = policy;
      return { value: policy };
    });
  }

  function getContainer(locatorValue: FolderLocator): ContainerOperations;
  function getContainer(locatorValue: CollectionLocator): CollectionContainerOperations;
  function getContainer(locatorValue: CollectionLocator | FolderLocator): ContainerOperations | CollectionContainerOperations;
  function getContainer(locatorValue: CollectionLocator | FolderLocator): ContainerOperations | CollectionContainerOperations {
    const locator = parseLocator(ApiParentLocatorSchema, locatorValue, "container");
    return readWorkspace((workspace) => {
      const found = findCollection(workspace, locator);
      if (!found) throw new Error(`Collection not found at complete locator: ${JSON.stringify(locator)}`);
      if ("folderIds" in locator) {
        const folder = findFolder(found.collection, locator.folderIds);
        if (!folder) throw new Error(`Folder not found: ${JSON.stringify(locator)}`);
        return { preOperations: folder.folder.preOperations, postOperations: folder.folder.postOperations };
      }
      return { preOperations: found.collection.preOperations, postOperations: found.collection.postOperations, variables: found.collection.variables };
    });
  }

  async function saveContainer(locatorValue: FolderLocator, inputValue: ContainerOperations): Promise<ContainerOperations>;
  async function saveContainer(locatorValue: CollectionLocator, inputValue: CollectionContainerOperations): Promise<CollectionContainerOperations>;
  async function saveContainer(locatorValue: CollectionLocator | FolderLocator, inputValue: ContainerOperations | CollectionContainerOperations): Promise<ContainerOperations | CollectionContainerOperations>;
  async function saveContainer(locatorValue: CollectionLocator | FolderLocator, inputValue: ContainerOperations | CollectionContainerOperations): Promise<ContainerOperations | CollectionContainerOperations> {
    const locator = parseLocator(ApiParentLocatorSchema, locatorValue, "container");
    const input = clone(inputValue);
    return mutate((candidate) => ({ value: setContainerOperations(candidate, locator, input) }));
  }

  async function createWorkflow(locatorValue: ProjectLocator, rawName: string, template?: Workflow): Promise<Workflow> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return mutate((candidate) => {
      const { project } = locateProjectInCandidate(candidate, locator);
      const id = newId("workflow", undefined, project.id);
      if (project.workflows.some((item) => item.id === id)) throw new Error(`Target identity collision for workflow:${id}`);
      const workflow = WorkflowSchema.parse({ ...template, id, name: sanitizeNodeName(rawName), status: "draft", executionVersion: 2 });
      project.workflows.push(workflow);
      return { value: workflow };
    });
  }

  function assertTestingContext(contextValue: TestingContext, locator: ProjectLocator = contextValue.project): void {
    const context = TestingContextSchema.parse(contextValue);
    const current = requireActive();
    if (current.root !== context.root) throw localWorkspaceError("context-changed", "Testing context root/revision changed", context.root);
    if (current.revision !== context.revision) throw new WorkspaceStorageError("revision-conflict", "Testing context root/revision changed");
    if (locator.workspaceId !== context.project.workspaceId || locator.groupId !== context.project.groupId || locator.projectId !== context.project.projectId) throw new Error("Testing project locator mismatch");
    if (!findProject(current.workspace, context.project)) throw new Error("Testing project not found");
  }

  function saveDataset(value: DatasetSaveInput): Promise<DatasetAsset> {
    const input = DatasetSaveInputSchema.parse(clone(value));
    validateDatasetTable(input.asset);
    return mutate((candidate) => {
      assertTestingContext(input.context, input.locator);
      if (input.asset.id !== input.locator.datasetId) throw new Error("Dataset id must match locator");
      const project = locateProjectInCandidate(candidate, input.context.project).project;
      const assets = project.datasets ??= [];
      const index = assets.findIndex((asset) => asset.id === input.asset.id);
      if (input.create ? index >= 0 : index < 0) throw new Error("Dataset create/update identity conflict");
      if (input.create) assets.push(input.asset); else assets[index] = input.asset;
      return { value: input.asset };
    }, { kind: "project-asset", locator: input.locator, selected: project => project.datasets?.find(item => item.id === input.locator.datasetId) });
  }

  function saveSuite(value: SuiteSaveInput): Promise<import("@apitern/core").SuiteAsset> {
    const input = SuiteSaveInputSchema.parse(clone(value));
    return mutate((candidate) => {
      assertTestingContext(input.context, input.locator);
      if (input.asset.id !== input.locator.suiteId) throw new Error("Suite id must match locator");
      const project = locateProjectInCandidate(candidate, input.context.project).project;
      const assets = project.suites ??= [];
      const index = assets.findIndex((asset) => asset.id === input.asset.id);
      if (input.create ? index >= 0 : index < 0) throw new Error("Suite create/update identity conflict");
      if (input.create) assets.push(input.asset); else assets[index] = input.asset;
      const diagnostics = projectAssetImportDiagnostics(project);
      if (diagnostics.length) throw new Error(diagnostics.map((item) => item.message).join("; "));
      return { value: input.asset };
    }, { kind: "project-asset", locator: input.locator, selected: project => project.suites?.find(item => item.id === input.locator.suiteId),
      dependencies: (workspace, project) => localTestingDependencies(workspace, project, input.locator, undefined, input.asset) });
  }

  function deleteTestingAsset(value: TestingDeleteInput): Promise<void> {
    const input = TestingDeleteInputSchema.parse(clone(value));
    return mutate((candidate, current) => {
      assertTestingContext(input.context, input.target.locator);
      const { project, group } = locateProjectInCandidate(candidate, input.context.project);
      const kind = input.target.kind;
      const id = kind === "dataset" ? (input.target.locator as import("../shared/locations.js").DatasetLocator).datasetId : (input.target.locator as import("../shared/locations.js").SuiteLocator).suiteId;
      if (projectAssetContext(project).referencesTo({ kind, id }).length) throw new Error("Cannot delete referenced testing asset");
      const assets = kind === "dataset" ? project.datasets ?? [] : project.suites ?? [];
      const index = assets.findIndex((asset) => asset.id === id);
      if (index < 0) throw new Error("Testing asset not found");
      assets.splice(index, 1);
      return { value: undefined, deletions: knownExactFile(current.workspace, `groups/${group.id}/projects/${project.id}/${kind === "dataset" ? "datasets" : "suites"}/${id}.yaml`) };
    });
  }

  async function saveWorkflow(locatorValue: WorkflowLocator, inputValue: Workflow): Promise<Workflow> {
    const locator = parseLocator(WorkflowLocatorSchema, locatorValue, "workflow");
    const input = WorkflowSchema.parse(clone(inputValue));
    return mutate((candidate) => {
      const found = locateProjectInCandidate(candidate, locator);
      if (input.id !== locator.workflowId) throw new Error("Workflow id must match its locator");
      const index = found.project.workflows.findIndex((workflow) => workflow.id === locator.workflowId);
      if (index < 0) throw new Error(`Workflow not found: ${locator.workflowId}`);
      input.status = found.project.workflows[index].status;
      found.project.workflows[index] = input;
      return { value: input };
    }, { kind: "project-asset", locator, selected: project => project.workflows.find(item => item.id === locator.workflowId),
      dependencies: (workspace, project) => localTestingDependencies(workspace, project, locator, input) });
  }

  async function setWorkflowStatus(locatorValue: WorkflowLocator, status: WorkflowStatus): Promise<{ workflow: Workflow; errors: string[]; warnings: string[] }> {
    const locator = parseLocator(WorkflowLocatorSchema, locatorValue, "workflow");
    return mutate((candidate) => {
      const found = locateProjectInCandidate(candidate, locator);
      const current = single(found.project.workflows.filter((workflow) => workflow.id === locator.workflowId), `workflow ${locator.workflowId}`);
      if (!current) throw new Error(`Workflow not found: ${locator.workflowId}`);
      const enablement = validateEnablement(current, candidate, found.project);
      if ((current.status === "draft" || status === "enabled") && !enablement.ok) {
        return {
          value: { workflow: current, errors: enablement.errors, warnings: enablement.warnings },
          noCommit: true,
        };
      }
      const transitioned = transitionWorkflowStatus(current, status, enablement);
      const index = found.project.workflows.findIndex((workflow) => workflow.id === locator.workflowId);
      found.project.workflows[index] = transitioned;
      return { value: { workflow: transitioned, errors: enablement.errors, warnings: enablement.warnings } };
    });
  }

  async function renameWorkflow(locatorValue: WorkflowLocator, rawName: string): Promise<Workflow> {
    const locator = parseLocator(WorkflowLocatorSchema, locatorValue, "workflow");
    return mutate((candidate) => {
      const found = locateProjectInCandidate(candidate, locator);
      const workflow = single(found.project.workflows.filter((item) => item.id === locator.workflowId), `workflow ${locator.workflowId}`);
      if (!workflow) throw new Error(`Workflow not found: ${locator.workflowId}`);
      workflow.name = sanitizeNodeName(rawName);
      return { value: workflow };
    });
  }

  function listWorkflows(locator: ProjectLocator): WorkflowSummary[] {
    const project = locateProject(locator)?.project;
    if (!project) throw new Error(`Project not found at complete locator: ${JSON.stringify(locator)}`);
    const usages = localWorkflowUsages(project, listLocalPlans(requireActive().root, locator));
    return project.workflows.map(({ id, name, status }) => ({
      id, name, status, consumers: usages(id), locator: { ...locator, workflowId: id },
    }));
  }

  function guardWorkflowDeletion(root: string, project: ContractProject, locator: WorkflowLocator) {
    const { workspaceId, groupId, projectId, workflowId } = locator;
    const library = listLocalPlans(root, { workspaceId, groupId, projectId });
    guardWorkflowCallers({ ...project, stressPlans: [...(project.stressPlans ?? []), ...library] }, workflowId);
  }

  async function deleteWorkflow(locatorValue: WorkflowLocator): Promise<void> {
    const locator = parseLocator(WorkflowLocatorSchema, locatorValue, "workflow");
    return mutate((candidate, current) => {
      const found = locateProjectInCandidate(candidate, locator);
      const index = found.project.workflows.findIndex((item) => item.id === locator.workflowId);
      if (index < 0) throw new Error(`Workflow not found: ${locator.workflowId}`);
      guardWorkflowDeletion(current.root, found.project, locator);
      found.project.workflows.splice(index, 1);
      return { value: undefined };
    });
  }

  async function directoryApply(input: {locator:ProjectLocator;source?:ProjectLocator;root:string;revision:string;change:DirectoryChange}, secrets:readonly string[]=[]): Promise<DirectoryReceipt> {
    const {locator,source,root,revision,change}=clone(input);
    const context=captureDraftWriteContext();
    if(root!==requireActive().root)throw Error("directory-target-changed");
    if(change.kind==="move" && storage===fileStorage){
      const state=await loadSyncState(root,{groupId:locator.groupId,projectId:locator.projectId});
      if(state?.sources.some(({source})=>(change.parents??[change.parent]).some(p=>source.moduleId===p.split("/")[0]))) throw Error("directory-sync-bound");
    }
    return mutate((candidate,current)=>{
      assertDraftWriteContext(context,current);
      if(current.revision!==revision || (source && change.kind!=="copy"))throw Error("directory-target-changed");
      if(change.kind==="copy" && change.draft && containsKnownCredentialLiteral(change.draft,secrets)) throw Error("directory-credential");
      const {project}=locateProjectInCandidate(candidate,locator);
      const origin=source?locateProjectInCandidate(candidate,source).project:project;
      const value=applyDirectoryChange(project,change,origin);
      if(change.kind==="move"){
        const changedModules=new Set((change.parents??[change.parent]).map(p=>p.split("/")[0]).filter(id=>id!==change.target.split("/")[0]));
        // The external local plan library is outside the transactional project files.
        const destination=project.collections.find(c=>c.id===change.target.split("/")[0])!;
        const moved=new Set(subtreeAssets(destination).map(a=>a.contract.id));
        for(const {plan} of listLocalPlans(root,locator))for(const {target} of [plan,...plan.scenarios??[]]) {
          if(target.kind==="case" && changedModules.has(target.collectionId) && moved.has(target.apiId))throw Error("directory-local-plan");
        }
      }
      if(change.kind!=="move")return {value};
      const remaining=new Set(listContractWorkspaceDefinitionFiles(candidate));
      return {value,deletions:listContractWorkspaceDefinitionFiles(current.workspace).filter(file=>!remaining.has(file))};
    });
  }

  async function renameNode(nodeValue: NodeLocator, rawName: string): Promise<void> {
    const node = parseLocator(NodeLocatorSchema, nodeValue, "node");
    const name = sanitizeNodeName(rawName);
    return mutate((candidate) => {
      switch (node.kind) {
        case "group": {
          checkedWorkspace(candidate, node.locator.workspaceId);
          const group = findGroup(candidate, node.locator.groupId);
          if (!group) throw new Error(`Group not found: ${node.locator.groupId}`);
          if (group.default) throw new Error("默认分组不可改名");
          group.name = name;
          break;
        }
        case "project": locateProjectInCandidate(candidate, node.locator).project.name = name; break;
        case "collection": locateCollectionInCandidate(candidate, node.locator).collection.name = name; break;
        case "folder": {
          const location = locateCollectionInCandidate(candidate, node.locator);
          const folder = findFolder(location.collection, node.locator.folderIds)?.folder;
          if (!folder) throw new Error(`Folder not found: ${JSON.stringify(node.locator)}`);
          folder.name = name;
          break;
        }
        case "api": locateApiInCandidate(candidate, node.locator).api.contract.metadata.name = name; break;
        case "environment": {
          const found = locateProjectInCandidate(candidate, node.locator);
          const environment = single(found.project.environments.filter((item) => item.id === node.locator.environmentId), `environment ${node.locator.environmentId}`);
          if (!environment) throw new Error(`Environment not found: ${node.locator.environmentId}`);
          environment.name = name;
          break;
        }
        case "model": {
          const found = locateProjectInCandidate(candidate, node.locator);
          const model = single(found.project.models.filter((item) => item.id === node.locator.modelId), `model ${node.locator.modelId}`);
          if (!model) throw new Error(`Model not found: ${node.locator.modelId}`);
          model.name = name;
          break;
        }
        case "component": {
          const found = locateProjectInCandidate(candidate, node.locator);
          const component = single(found.project.components.filter((item) => item.kind === node.locator.componentKind && item.id === node.locator.componentId), `component ${node.locator.componentId}`);
          if (!component) throw new Error(`Component not found: ${node.locator.componentId}`);
          component.name = name;
          break;
        }
        case "workflow": {
          const found = locateProjectInCandidate(candidate, node.locator);
          const workflow = single(found.project.workflows.filter((item) => item.id === node.locator.workflowId), `workflow ${node.locator.workflowId}`);
          if (!workflow) throw new Error(`Workflow not found: ${node.locator.workflowId}`);
          workflow.name = name;
          break;
        }
      }
      return { value: undefined };
    });
  }

  async function deleteNode(nodeValue: NodeLocator): Promise<void> {
    const node = parseLocator(NodeLocatorSchema, nodeValue, "node");
    return mutate((candidate, current) => {
      const workspaceBefore = current.workspace;
      let deletions: string[] = [];
      let assertDependencies: (() => void) | undefined;
      switch (node.kind) {
        case "group": {
          checkedWorkspace(candidate, node.locator.workspaceId);
          const group = findGroup(candidate, node.locator.groupId);
          if (!group) throw new Error(`Group not found: ${node.locator.groupId}`);
          if (group.default) throw new Error("默认分组不可删除");
          candidate.groups = candidate.groups.filter((item) => item.id !== group.id);
          deletions = knownFilesWithPrefix(workspaceBefore, groupPrefix(group.id));
          break;
        }
        case "project": {
          const found = locateProjectInCandidate(candidate, node.locator);
          found.group.projects = found.group.projects.filter((item) => item.id !== found.project.id);
          deletions = knownFilesWithPrefix(workspaceBefore, projectPrefix(found.group.id, found.project.id));
          break;
        }
        case "collection": {
          const found = locateCollectionInCandidate(candidate, node.locator);
          guardSuiteContainer(found.project, { kind: "collection", id: found.collection.id });
          const ids = new Set([ ...found.collection.apis.map((api) => api.contract.id) ]);
          walkFolders(found.collection.folders, (folder) => folder.apis.forEach((api) => ids.add(api.contract.id)));
          assertDependencies = guardRemoval(current.root, found.project, node.locator, ids);
          found.project.collections = found.project.collections.filter((item) => item.id !== found.collection.id);
          deletions = knownFilesWithPrefix(workspaceBefore, `groups/${found.group.id}/projects/${found.project.id}/collections/${found.collection.id}/`);
          break;
        }
        case "folder": {
          const found = locateCollectionInCandidate(candidate, node.locator);
          const folderPath = findFolder(found.collection, node.locator.folderIds);
          if (!folderPath) throw new Error(`Folder not found: ${JSON.stringify(node.locator)}`);
          guardSuiteContainer(found.project, { kind: "folder", id: folderPath.folder.id });
          const apiIds = new Set(folderPath.folder.apis.map((api) => api.contract.id));
          walkFolders(folderPath.folder.folders, (folder) => folder.apis.forEach((api) => apiIds.add(api.contract.id)));
          assertDependencies = guardRemoval(current.root, found.project, node.locator, apiIds);
          const siblings = node.locator.folderIds.length === 1
            ? found.collection.folders
            : findFolder(found.collection, node.locator.folderIds.slice(0, -1))?.folder.folders;
          if (!siblings) throw new Error(`Folder parent not found: ${JSON.stringify(node.locator)}`);
          siblings.splice(siblings.findIndex((item) => item.id === folderPath.folder.id), 1);
          const prefix = `groups/${found.group.id}/projects/${found.project.id}/collections/${found.collection.id}/${node.locator.folderIds.map((id) => `folders/${id}/`).join("")}`;
          deletions = knownFilesWithPrefix(workspaceBefore, prefix);
          break;
        }
        case "api": {
          const found = locateApiInCandidate(candidate, node.locator);
          assertDependencies = guardRemoval(current.root, found.project, node.locator, new Set([found.api.contract.id]), undefined, node.locator);
          const container = node.locator.folderIds.length
            ? findFolder(found.collection, node.locator.folderIds)?.folder
            : found.collection;
          if (!container) throw new Error(`API parent not found: ${JSON.stringify(node.locator)}`);
          container.apis = container.apis.filter((item) => item.contract.id !== found.api.contract.id);
          deletions = knownFilesWithPrefix(workspaceBefore, apiPrefix(node.locator));
          break;
        }
        case "environment": {
          const found = locateProjectInCandidate(candidate, node.locator);
          if (projectAssetContext(found.project).referencesTo({ kind: "environment", id: node.locator.environmentId }).length) throw new Error("Cannot delete referenced environment; suite callers remain.");
          const before = found.project.environments.length;
          found.project.environments = found.project.environments.filter((item) => item.id !== node.locator.environmentId);
          if (found.project.environments.length === before) throw new Error(`Environment not found: ${node.locator.environmentId}`);
          break;
        }
        case "model": {
          const found = locateProjectInCandidate(candidate, node.locator);
          const references = projectAssetContext(found.project).referencesTo({ kind: "model", id: node.locator.modelId });
          if (references.length) throw new Error(`Asset is referenced: ${JSON.stringify(references)}`);
          const before = found.project.models.length;
          found.project.models = found.project.models.filter((item) => item.id !== node.locator.modelId);
          if (found.project.models.length === before) throw new Error(`Model not found: ${node.locator.modelId}`);
          const file = `groups/${found.group.id}/projects/${found.project.id}/models/${node.locator.modelId}.yaml`;
          deletions = knownExactFile(workspaceBefore, file);
          break;
        }
        case "component": {
          const found = locateProjectInCandidate(candidate, node.locator);
          const references = projectAssetContext(found.project).referencesTo({ kind: node.locator.componentKind, id: node.locator.componentId });
          if (references.length) throw new Error(`Asset is referenced: ${JSON.stringify(references)}`);
          const before = found.project.components.length;
          found.project.components = found.project.components.filter((item) => !(item.kind === node.locator.componentKind && item.id === node.locator.componentId));
          if (found.project.components.length === before) throw new Error(`Component not found: ${node.locator.componentId}`);
          const file = `groups/${found.group.id}/projects/${found.project.id}/components/${node.locator.componentKind}/${node.locator.componentId}.yaml`;
          deletions = knownExactFile(workspaceBefore, file);
          break;
        }
        case "workflow": {
          const found = locateProjectInCandidate(candidate, node.locator);
          guardWorkflowDeletion(current.root, found.project, node.locator);
          const before = found.project.workflows.length;
          found.project.workflows = found.project.workflows.filter((item) => item.id !== node.locator.workflowId);
          if (found.project.workflows.length === before) throw new Error(`Workflow not found: ${node.locator.workflowId}`);
          break;
        }
      }
      return { value: undefined, deletions, assertDependencies };
    });
  }

  async function cloneProject(locatorValue: ProjectLocator): Promise<ContractProject> {
    const locator = parseLocator(ProjectLocatorSchema, locatorValue, "project");
    return mutate((candidate) => {
      const found = locateProjectInCandidate(candidate, locator);
      const occupiedProjectIds = new Set(found.group.projects.map((project) => project.id));
      const occupiedSecrets = allSecretRefs(candidate);
      const factory = checkedCloneFactory(newId, new Set(), occupiedSecrets);
      const cloned = cloneProjectDefinition(found.project, factory);
      if (occupiedProjectIds.has(cloned.project.id)) throw new Error(`Target identity collision for project:${cloned.project.id}`);
      found.group.projects.push(cloned.project);
      return { value: cloned.project };
    });
  }

  async function moveProject(sourceValue: ProjectLocator, targetValue: GroupLocator): Promise<void> {
    const sourceLocator = parseLocator(ProjectLocatorSchema, sourceValue, "source project");
    const targetLocator = parseLocator(GroupLocatorSchema, targetValue, "target group");
    return enqueue(async () => {
      const current = requireActive();
      const workspace = current.workspace;
      checkedWorkspace(workspace, sourceLocator.workspaceId);
      checkedWorkspace(workspace, targetLocator.workspaceId);
      const source = findProject(workspace, sourceLocator);
      const target = findGroup(workspace, targetLocator.groupId);
      if (!source) throw new Error(`Project not found at complete locator: ${JSON.stringify(sourceLocator)}`);
      if (!target) throw new Error(`Group not found at complete locator: ${JSON.stringify(targetLocator)}`);
      if (source.group.id === target.id) return;
      if (current.readOnly) throw new Error("工作区处于只读模式，不能写入");
      if (target.projects.some((project) => project.id === source.project.id)) throw new Error(`Target project identity collision: ${source.project.id}`);
      const otherSecretRefs = allSecretRefs(workspace, source.project);
      const rotated = rotateProjectSecretRefs(source.project, {
        newId(sourceRefId) {
          const targetId = newId("secretRef", sourceRefId, source.project.id);
          if (otherSecretRefs.has(targetId)) throw new Error(`Target secret reference collision: ${targetId}`);
          return targetId;
        },
      });
      const candidate = clone(workspace);
      const candidateSource = findProject(candidate, sourceLocator)!;
      const candidateTarget = findGroup(candidate, target.id)!;
      candidateSource.group.projects = candidateSource.group.projects.filter((project) => project.id !== source.project.id);
      candidateTarget.projects.push(rotated);
      const parsed = ContractWorkspaceSchema.parse(candidate);
      const deletions = knownFilesWithPrefix(workspace, projectPrefix(source.group.id, source.project.id));
      await verifyWorkspaceDirectory(current.directory);
      const saved = await storage.save(current.root, parsed, await workspaceSaveOptions(current, deletions));
      active = { ...current, partial: undefined, workspace: parsed, revision: saved.revision };
    });
  }

  function assertImportAssetGraph(project: ContractProject): void {
    const diagnostics = projectAssetImportDiagnostics(project);
    if (diagnostics.length > 0) throw new Error(diagnostics.map(({ code, path, message }) => `${code} at ${path}: ${message}`).join("; "));
  }

  function appendImportedProjectCandidate(
    candidate: ContractWorkspace,
    targetLocator: GroupLocator,
    projectName: string,
    importedValue: { project: ContractProject },
  ): ContractProject {
    checkedWorkspace(candidate, targetLocator.workspaceId);
    const target = findGroup(candidate, targetLocator.groupId);
    if (!target) throw new Error(`Target group not found: ${JSON.stringify(targetLocator)}`);
    const imported = ContractProjectSchema.parse(clone(importedValue.project));
    uniqueEnvironmentNames(imported);
    const normalized = sourceAssetNames(imported);
    normalized.name = sanitizeNodeName(projectName.trim() || normalized.name);
    const occupiedProjectIds = new Set(target.projects.map((project) => project.id));
    const factory = checkedCloneFactory(newId, new Set(), allSecretRefs(candidate));
    const project = cloneProjectDefinition(normalized, factory).project;
    if (occupiedProjectIds.has(project.id)) throw new Error(`Target identity collision for project:${project.id}`);
    assertImportAssetGraph(project);
    target.projects.push(project);
    return project;
  }

  function appendImportedModuleCandidate(
    candidate: ContractWorkspace,
    targetLocator: ProjectLocator,
    moduleName: string,
    importedValue: { project: ContractProject; sourceEnvironmentName?: string },
  ): ContractCollection[] {
    const target = locateProjectInCandidate(candidate, targetLocator).project;
    const imported = ContractProjectSchema.parse(clone(importedValue.project));
    const apiAssets = projectApis(imported);
    const context = projectAssetContext(imported);
    const closureByModel = new Map<string, ModelAsset>();
    const closureByComponent = new Map<string, ComponentAsset>();
    const closureByDataset = new Map<string, DatasetAsset>();
    for (const asset of apiAssets) {
      const closure = context.dependencyClosure(asset.contract.id);
      for (const model of closure.models) closureByModel.set(model.id, model);
      for (const component of closure.components) closureByComponent.set(`${component.kind}:${component.id}`, component);
      for (const dataset of closure.datasets ?? []) closureByDataset.set(dataset.id, dataset);
    }

    const moduleSource = clone(imported);
    moduleSource.environments = [];
    const module = sourceAssetNames(moduleSource);
    sanitizeModuleCaseScopes(module);
    module.name = sanitizeNodeName(moduleName.trim() || module.name);
    module.workflows = [];
    module.suites = [];
    module.models = [...closureByModel.values()];
    module.components = [...closureByComponent.values()];
    module.datasets = [...closureByDataset.values()];
    const environmentsByName = uniqueEnvironmentNames(imported);
    const sourceCollectionsById = new Map<string, ContractCollection>();
    for (const sourceCollection of imported.collections) {
      if (sourceCollectionsById.has(sourceCollection.id)) throw new Error(`Ambiguous source collection identity: ${sourceCollection.id}`);
      sourceCollectionsById.set(sourceCollection.id, sourceCollection);
    }
    for (const collection of module.collections) {
      const sourceCollection = sourceCollectionsById.get(collection.id);
      if (!sourceCollection) throw new Error(`Unresolvable source collection identity: ${collection.id}`);
      collection.name = sanitizeNodeName(moduleName.trim() || collection.name);
      const baseUrl = resolveImportedCollectionBaseUrl(imported, sourceCollection, environmentsByName, importedValue.sourceEnvironmentName);
      if (baseUrl) collection.variables = { ...collection.variables, baseUrl };
    }
    module.environments = [];

    const existingIds = allProjectIds(target);
    const secretIds = allSecretRefs(candidate);
    const sourceIds = allProjectIds(module);
    const temporaryProjectId = randomUUID();
    if (sourceIds.has(temporaryProjectId) || existingIds.has(temporaryProjectId) || temporaryProjectId === target.id) {
      throw new Error("Unable to allocate a temporary module project identity");
    }
    module.id = temporaryProjectId;
    const factory = checkedCloneFactory(newId, existingIds, secretIds, target.id);
    const cloned = cloneProjectDefinition(module, factory).project;
    if (cloned.collections.some((collection) => target.collections.some((item) => item.id === collection.id))) {
      throw new Error("Target collection identity collision during module import");
    }
    const newAssetIds = new Set<string>();
    for (const id of [...cloned.models.map((model) => model.id), ...cloned.components.map((component) => component.id), ...(cloned.datasets ?? []).map((dataset) => dataset.id), ...projectApis(cloned).map((asset) => asset.contract.id)]) {
      if (newAssetIds.has(id) || existingIds.has(id)) throw new Error(`Target asset identity collision: ${id}`);
      newAssetIds.add(id);
    }
    assertImportAssetGraph(cloned);
    target.collections.push(...cloned.collections);
    target.models.push(...cloned.models);
    target.components.push(...cloned.components);
    target.datasets = [...(target.datasets ?? []), ...(cloned.datasets ?? [])];
    return cloned.collections;
  }

  async function importProjectToGroup(targetValue: GroupLocator, projectName: string, importedValue: { project: ContractProject }): Promise<ContractProject> {
    const targetLocator = parseLocator(GroupLocatorSchema, targetValue, "target group");
    return mutate((candidate) => ({ value: appendImportedProjectCandidate(candidate, targetLocator, projectName, importedValue) }));
  }

  async function importProjectToGroupTransaction(
    context: DraftWriteContext,
    targetValue: GroupLocator,
    projectName: string,
    importedValue: { project: ContractProject },
  ): Promise<ImportMutationReceipt<ContractProject>> {
    const targetLocator = parseLocator(GroupLocatorSchema, targetValue, "target group");
    return mutateImport(context, (candidate) => ({ value: appendImportedProjectCandidate(candidate, targetLocator, projectName, importedValue) }));
  }

  async function importModuleToProject(targetValue: ProjectLocator, moduleName: string, importedValue: { project: ContractProject; sourceEnvironmentName?: string }): Promise<ContractCollection[]> {
    const targetLocator = parseLocator(ProjectLocatorSchema, targetValue, "target project");
    return mutate((candidate) => ({ value: appendImportedModuleCandidate(candidate, targetLocator, moduleName, importedValue) }));
  }

  async function importModuleToProjectTransaction(
    contextValue: DraftWriteContext,
    targetValue: ProjectLocator,
    moduleName: string,
    importedValue: { project: ContractProject; sourceEnvironmentName?: string },
  ): Promise<ImportMutationReceipt<ContractCollection[]>> {
    const targetLocator = parseLocator(ProjectLocatorSchema, targetValue, "target project");
    return mutateImport(contextValue, (candidate) => ({ value: appendImportedModuleCandidate(candidate, targetLocator, moduleName, importedValue) }));
  }

  async function mergeImportIntoCollectionTransaction(
    context: DraftWriteContext,
    targetValue: CollectionLocator,
    importedValue: ContractProject,
    decisions: ImportMergeDecisions,
  ): Promise<ImportMutationReceipt<ImportMergePlan>> {
    const targetLocator = parseLocator(CollectionLocatorSchema, targetValue, "target collection");
    const imported = ContractProjectSchema.parse(clone(importedValue));
    return mutateImport(context, (candidate) => {
      const location = locateCollectionInCandidate(candidate, targetLocator);
      const plan = buildImportMergePlan(location.project, imported, decisions);
      if (plan.diagnostics.some((item) => item.severity === "error")) {
        throw new Error(plan.diagnostics.map((item) => item.message).join("; "));
      }
      if (plan.cancelled || plan.summary.added + plan.summary.overwritten === 0) {
        return { value: plan, noCommit: true };
      }
      const group = findGroup(candidate, targetLocator.groupId)!;
      const project = group.projects.find((item) => item.id === targetLocator.projectId)!;
      project.collections = plan.project.collections;
      project.models = plan.project.models;
      project.components = plan.project.components;
      project.mock = plan.project.mock;
      return { value: plan };
    });
  }

  return {
    get root(): string | null { return active?.root ?? null; },
    get workspace(): ContractWorkspace | null { return active ? clone(active.workspace) : null; },
    get readOnly(): boolean { return active?.readOnly ?? false; },
    get revision(): string | null { return active?.revision ?? null; },
    verifyInterruptedApi(root: string, locator: ApiLocator) {
      const generation = activeContextGeneration;
      return enqueue(async () => {
        const current = requireActive();
        if (generation !== activeContextGeneration || current.root !== root || current.readOnly) throw Error("save-target-changed");
        const disk = await stableWorkspace(current);
        if (requireActive() !== current) throw Error("save-target-changed");
        return clone(locateApiInCandidate(disk.workspace, locator).api);
      }, "read");
    },
    withWorkspaceCommand,
    writeWorkspaceSidecar,
    captureDraftWriteContext,
    localRevision(input: RevisionInput): Promise<RevisionResult> {
      const context = captureDraftWriteContext();
      return enqueue(async () => {
        assertDraftWriteContext(context);
        const current = requireActive();
        const {scope} = input;
        if (input.operation === "resolveSnapshot" || storage !== fileStorage || scope.kind !== "local" || current.root !== scope.root
          || !locateProject(scope.locator)) throw Error("revision-project-unavailable");
        const projectId = scope.locator.projectId;
        const assertOwner = async () => {
          assertDraftWriteContext(context);
          await verifyWorkspaceDirectory(current.directory);
        };
        const history = (options.revisionStore??projectRevisions)(current.root, {...scope.locator,library:scope.library}, assertOwner);
        const owner = JSON.stringify([current.root,scope.locator.workspaceId,scope.locator.groupId,projectId,!!scope.library]);
        const pending = pendingRestores.get(owner);
        if (input.operation === "recordRestore" && (!pending || pending.manifestHash !== input.manifestHash || current.readOnly))
          throw Error("revision-conflict");
        if (pending && (input.operation === "list" || input.operation === "recordRestore" || input.operation === "restore")) {
          const disk = await stableWorkspace(current);
          const verified = await withWorkspaceSnapshotLock(current.root,async lease => {
            if (await calculateWorkspaceRevision(current.root) !== disk.revision) throw Error("revision-conflict");
            const project = scope.library
              ? ContractProjectSchema.parse({ id:projectId, name:"", globals:{}, stressPlans:createStressPlanRepository(current.root).list(scope.locator,true) })
              : findProject(disk.workspace,scope.locator)?.project;
            if (!project || createProjectSnapshot(project).definitionRevision !== pending.manifestHash) return;
            if (input.operation === "recordRestore") {
              const version = await history.recordRestore(project,lease,pending.previous,pending.source);
              return { project, version };
            }
            return { project };
          },assertOwner);
          if (!verified) pendingRestores.delete(owner);
          else if (input.operation === "list") return { entries:await history.retained().catch(()=>[]), pendingRestore:pending };
          else if (input.operation === "recordRestore") {
            pendingRestores.delete(owner);
            return verified;
          }
          if (input.operation !== "list") throw Error("revision-conflict");
        }
        if (input.operation === "recordRestore") throw Error("revision-conflict");
        if(input.operation==="list"){
          try {
            if(!scope.library)return {entries:await history.list()};
            const repo=createStressPlanRepository(current.root);
            return await withWorkspaceSnapshotLock(current.root,async lease=>({
              entries:await history.observeLibrary(repo.list(scope.locator,true),lease)
            }),assertOwner);
          } catch(error) {
            if(!(error instanceof Error)||error.message!=="revision-capacity")throw error;
            return {entries:await history.retained(),capacity:true};
          }
        }
        if (input.operation === "read") return {project:await history.read(input.version)};
        if (current.readOnly) throw Error("revision-read-only");
        if (input.operation === "pin") { await history.pin(input.version,input.name,input.note); return {}; }
        if (input.operation === "unpin") {
          if (pending?.previous === input.version) throw Error("checkpoint-conflict");
          await history.unpin(input.version,input.name); return {};
        }
        if(scope.library) {
          if(!input.draft||input.draft.id!==projectId)throw Error("revision-identity-conflict");
          const draft=input.draft;
          const source=await history.read(input.version);
          const previous=await history.read(input.expectedVersion);
          const repo=createStressPlanRepository(current.root);
          const observe=()=>withWorkspaceSnapshotLock(current.root,lease=>history.observeLibrary(repo.list(scope.locator,true),lease),assertOwner);
          const head=(await observe())[0];
          if(!head||head.version!==input.expectedVersion)throw Error("version_conflict");
          const original=previous.stressPlans??[],next=draft.stressPlans??[];
          const changed=next.filter(row=>!original.some(old=>sameProjectSaveValue(old,row)));
          const plan=changed[0];
          if(changed.length!==1||!plan||new Set(next.map(row=>row.id)).size!==next.length||
            original.some(old=>!next.some(row=>row.id===old.id))||
            (input.planCopySource && (original.some(old=>old.id===plan.id)||source.stressPlans?.some(old=>old.id===plan.id)))||
            !source.stressPlans?.some(old=>old.id===(input.planCopySource??plan.id)&&sameProjectSaveValue(old.plan,plan.plan)))
            throw Error("revision-identity-conflict");
          const {validateRevisionDependencies}=await import("../shared/revisionChanges.js");
          const disk=await stableWorkspace(current);
          const project=findProject(disk.workspace,scope.locator)?.project;
          if(!project||!sameProjectSaveValue(current.workspace,disk.workspace))throw Error("version_conflict");
          validateRevisionDependencies({...project,stressPlans:next},"stress",plan.id);
          if(!head.checkpoint)await history.pin(head.version,"恢复前 · "+head.version);
          return withWorkspaceSnapshotLock(current.root,async lease=>{
            const before=repo.list(scope.locator,true);
            const entries=await history.observeLibrary(before,lease);
            if(entries[0]?.version!==head.version||!sameProjectSaveValue(before,original)
                ||await calculateWorkspaceRevision(current.root)!==disk.revision)throw Error("version_conflict");
            await lease();
            const saved=repo.restore(scope.locator,plan);
            // The repository sorts by the actual write time. Reusing the draft's order
            // would record a different snapshot and invalidate a deferred history append.
            await lease();
            const plans=repo.list(scope.locator,true);
            const expected=new Map(before.map(row=>[row.id,row]));
            expected.set(saved.id,saved);
            if(!sameProjectSaveValue(saved,{...plan,updatedAt:saved.updatedAt})
                ||plans.length!==expected.size || !plans.some(row=>row.id===saved.id)
                ||plans.some(row=>!sameProjectSaveValue(row,expected.get(row.id))))
              throw Error("revision-identity-conflict");
            const library = ContractProjectSchema.parse({ id: projectId, name:"", globals:{}, stressPlans:plans });
            const manifestHash = createProjectSnapshot(library).definitionRevision;
            const version = await history.recordRestore(library,lease,head.version,input.version).catch(()=>undefined);
            const project = { ...draft, stressPlans:plans };
            if (version) return {project,version};
            const pendingRestore = {previous:head.version, source:input.version, manifestHash};
            pendingRestores.set(owner,pendingRestore);
            return {project,pendingRestore};
          },assertOwner);
        }
        const disk = await stableWorkspace(current);
        const entries = await history.list();
        const head = entries[0];
        if (!head || head.version !== input.expectedVersion || !sameProjectSaveValue(current.workspace, disk.workspace))
          throw Error("version_conflict");
        const original = await history.read(input.version);
        const replacement = input.draft ?? original;
        if (replacement.id !== projectId) throw Error("revision-identity-conflict");
        const candidate = clone(disk.workspace);
        const target = findProject(candidate, scope.locator);
        if (!target) throw Error("revision-project-unavailable");
        target.group.projects[target.group.projects.indexOf(target.project)] = replacement;
        const parsed = ContractWorkspaceSchema.parse(candidate);
        checkWorkflowDependencies(disk.workspace,parsed);
        const delta = workspaceDefinitionDelta(disk.workspace,parsed,[...encodeContractWorkspace(disk.workspace).files.keys()]);
        if (!delta.files.size && !delta.deletions.length) throw Error("revision-unchanged");
        if (!head.checkpoint) await history.pin(head.version,"恢复前 · "+head.version);
        const manifestHash = createProjectSnapshot(replacement).definitionRevision;
        const saved = await commitWritePlan(current.root,{files:delta.files},{expectedRevision:disk.revision,
          deletions:delta.deletions,assertDirectory:assertOwner,revisionSource:{source:"restore",ref:input.version}});
        const latest = await history.retained().then(rows=>rows[0]).catch(()=>undefined);
        active = {...current, workspace:parsed, revision:saved.revision, partial:undefined};
        if (latest?.manifestHash === manifestHash && latest.source === "restore" && latest.sourceRef === input.version)
          return {project:replacement,version:latest.version};
        const pendingRestore = {previous:head.version, source:input.version, manifestHash};
        pendingRestores.set(owner,pendingRestore);
        return {project:replacement,pendingRestore};
      });
    },
    runSyncContext,
    assertDraftWriteContext,
    resolveRoot,
    open,
    observeDisk,
    refreshFromDisk,
    create,
    ensureDefaultGroup,
    validate,
    createGroup,
    createProject,
    createCollection,
    createFolder,
    createApi,
    createApiFromRequestDraft,
    locateProject,
    listWorkflows,
    locateApi,
    locateCollection,
    locateFolder,
    locateWorkflow,
    locateEnvironment,
    locateModel,
    locateComponent,
    listModels,
    listComponents,
    referencesTo,
    saveApi,
    saveCase,
    saveRequestDraft,
    saveDraftCase,
    deleteCase,
    createModel,
    saveModel,
    createComponent,
    saveComponent,
    saveMockConfig,
    createEnvironment,
    setEnvironmentVariables,
    setEnvironmentBaseUrls,
    setProjectGlobals,
    getProjectGlobals,
    setStressPolicy,
    getContainer,
    saveContainer,
    createWorkflow,
    saveWorkflow,
    assertTestingContext,
    saveDataset,
    saveSuite,
    deleteTestingAsset,
    setWorkflowStatus,
    renameWorkflow,
    deleteWorkflow,
    workflowImpact,
    directoryInspect(input:{root:string;locator:ProjectLocator}){
      const live=requireActive();
      if(input.root!==live.root)throw Error("directory-target-changed");
      return {project:clone(locateProjectInCandidate(live.workspace,input.locator).project),revision:live.revision};
    },
    directoryApply,
    async containerSettingsSave(input: ContainerSettingsSave, secrets: readonly string[] = []) {
      const { root, revision, locator, path, value } = ContainerSettingsSaveSchema.parse(input);
      const context = captureDraftWriteContext();
      return mutate((candidate, current) => {
        assertDraftWriteContext(context, current);
        if (root !== current.root || revision !== current.revision) throw Error("container-conflict");
        if (containsKnownCredentialLiteral(value, secrets)) throw Error("container-credential");
        const { project } = locateProjectInCandidate(candidate, locator);
        const auth = value.settings.auth;
        if (auth?.kind === "componentRef" && !project.components.some(item => item.kind === "auth" && item.id === auth.componentId)) {
          throw Error("container-conflict");
        }
        applyContainerValue(project, path, value);
        return { value: undefined };
      });
    },
    renameNode,
    deleteNode,
    cloneProject,
    moveProject,
    importProjectToGroup,
    importProjectToGroupTransaction,
    importModuleToProject,
    importModuleToProjectTransaction,
    mergeImportIntoCollectionTransaction,
    restoreImportUndo,
  };
}
