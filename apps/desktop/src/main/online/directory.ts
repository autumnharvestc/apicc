import { rankDuplicate } from "../../shared/directoryChange.js";
import { ApiAssetSchema, ContractProjectSchema, createDefaultCollectionId, isDefaultCollectionId, sanitizeNodeName,
  type ContractCollection, type ContractFolder, type ContractProject } from "@apitern/core";
import { makeDefaultApi } from "../session.js";
import { stressCallers } from "../removalReferences.js";
import type { OnlineDirectoryChange, OnlineDirectoryNodeTarget, OnlineDirectoryResult, OnlineDirectoryWrite, OnlineProjectView } from "../../shared/online/execution.js";
import { isBlankOnlineProject } from "./projectAssets.js";
import { isDeepStrictEqual } from "node:util";

const collectionPath = (id: string) => `collections/${id}`;
function targetPath(collectionId: string, folderIds: readonly string[]) {
  return collectionPath(collectionId) + folderIds.map(id => `/folders/${id}`).join("");
}

function allIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (value && typeof value === "object") {
    if ("id" in value && typeof value.id === "string") ids.add(value.id.toLowerCase());
    for (const item of Object.values(value)) allIds(item, ids);
  }
  return ids;
}

function locateCollection(project: ContractProject, id: string) {
  const matches = project.collections.filter(item => item.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

function locateContainer(collection: ContractCollection | undefined, folderIds: readonly string[]) {
  let container: ContractCollection | ContractFolder | undefined = collection;
  for (const id of folderIds) {
    const matches: ContractFolder[] = container?.folders.filter(folder => folder.id === id) ?? [];
    container = matches.length === 1 ? matches[0] : undefined;
  }
  return container;
}

const nodePath = (target: OnlineDirectoryNodeTarget) => target.kind === "collection" ? collectionPath(target.collectionId)
  : target.kind === "folder" ? targetPath(target.collectionId, target.folderIds)
    : `${targetPath(target.collectionId, target.folderIds)}/apis/${target.apiId}/api.yaml`;
const parentPath = (target: OnlineDirectoryNodeTarget) => target.kind === "collection" ? ""
  : targetPath(target.collectionId, target.kind === "folder" ? target.folderIds.slice(0, -1) : target.folderIds);
function locateNode(project: ContractProject, target: OnlineDirectoryNodeTarget) {
  const collection = locateCollection(project, target.collectionId);
  if (target.kind === "collection") return collection;
  const container = locateContainer(collection, target.folderIds);
  return target.kind === "folder" ? container : container?.apis.find(asset => asset.contract.id === target.apiId);
}

export function deletionReferences(project: ContractProject, target: OnlineDirectoryNodeTarget, caseIds?: ReadonlySet<string>) {
  const selected = locateNode(project, target);
  const apiIds = new Set<string>();
  function collect(container: ContractCollection | ContractFolder) {
    container.apis.forEach(asset => apiIds.add(asset.contract.id));
    container.folders.forEach(collect);
  }
  if (selected && "contract" in selected) apiIds.add(selected.contract.id);
  else if (selected) collect(selected);
  const references: Array<{ kind: "workflow" | "suite" | "stress-plan"; id: string; name: string }> = [];
  for (const workflow of project.workflows) {
    if (workflow.nodes.some(node => node.kind === "request" && node.apiId && apiIds.has(node.apiId)
      && (!caseIds || node.caseId && caseIds.has(node.caseId)))) {
      references.push({ kind: "workflow", id: workflow.id, name: workflow.name });
    }
  }
  for (const suite of project.suites ?? []) {
    const selection = suite.selection;
    if (selection.kind === "query" ? target.kind === "collection" && selection.collectionIds?.includes(target.collectionId)
      : selection.entries.some(entry => entry.kind === "case" && entry.collectionId === target.collectionId && apiIds.has(entry.apiId)
        && (!caseIds || caseIds.has(entry.caseId)))) {
      references.push({ kind: "suite", id: suite.id, name: suite.name });
    }
  }
  for (const saved of stressCallers(project.stressPlans, target.collectionId, apiIds, caseIds)) {
    references.push({ kind: "stress-plan", id: saved.id, name: saved.name });
  }
  return references;
}

function requestTarget(project: ContractProject, change: Extract<OnlineDirectoryChange, { kind: "create-api" }>) {
  const target = change.target;
  if (target.kind === "container") return { id: target.collectionId, folderIds: target.folderIds };
  const defaults = project.collections.filter(collection => isDefaultCollectionId(project.id, collection.id));
  if (defaults.length > 1) return { status: "ambiguous-default" as const };
  const current = defaults[0]?.id ?? null;
  if (target.expectedCollectionId !== current) return { status: "target-missing" as const };
  return { id: current ?? createDefaultCollectionId(project.id, change.defaultNonce), folderIds: [], allocate: !current };
}

function savedPath(project: ContractProject, change: OnlineDirectoryChange): string | undefined {
  if (change.kind === "delete-node") return locateNode(project, change.target) ? undefined : parentPath(change.target);
  if (change.kind === "rename-node") {
    const node = locateNode(project, change.target);
    return node && ("contract" in node ? node.contract.metadata.name : node.name) === sanitizeNodeName(change.name) ? nodePath(change.target) : undefined;
  }
  if (change.kind === "create-folder") {
    const folder = locateContainer(locateCollection(project, change.collectionId), change.folderIds)?.folders.find(item => item.id === change.folderId);
    return folder?.name === sanitizeNodeName(change.name) ? targetPath(change.collectionId, [...change.folderIds, change.folderId]) : undefined;
  }
  if (change.kind !== "create-api") {
    const collection = locateCollection(project, change.collectionId);
    if (collection?.name !== sanitizeNodeName(change.name)
      || (change.kind === "rename-default") !== isDefaultCollectionId(project.id, collection.id)) return undefined;
    return collectionPath(collection.id);
  }
  const target = change.target.kind === "project-default"
    ? { collectionId: change.target.expectedCollectionId ?? createDefaultCollectionId(project.id, change.defaultNonce), folderIds: [] }
    : change.target;
  const container = locateContainer(locateCollection(project, target.collectionId), target.folderIds);
  const matches = container?.apis.filter(item => item.contract.id === change.apiId) ?? [];
  const asset = matches.length === 1 ? matches[0] : undefined;
  if (!asset || asset.contract.metadata.name !== sanitizeNodeName(change.name) || asset.cases[0]?.id !== change.caseId
    || !isDeepStrictEqual(asset.contract.request, change.request)
    || change.responses && !isDeepStrictEqual(asset.contract.responses, change.responses)) return undefined;
  if (change.copy && !isDeepStrictEqual(asset,ApiAssetSchema.parse({ ...change.copy,contract:{
    ...change.copy.contract,request:change.request,metadata:{...change.copy.contract.metadata,name:sanitizeNodeName(change.name)},
    ...(change.responses?{responses:change.responses}:{})
  }})))return undefined;
  return `${targetPath(target.collectionId, target.folderIds)}/apis/${change.apiId}/api.yaml`;
}

export function recoverOnlineDirectoryWrite(view: OnlineProjectView, input: OnlineDirectoryWrite): OnlineDirectoryResult | undefined {
  if (!view.project || view.project.id !== (input.expectedContractProjectId ?? input.initialProjectId)) return undefined;
  if (input.change.kind === "delete-node" && BigInt(view.assets.version) <= BigInt(input.expectedVersion)) return undefined;
  const path = savedPath(view.project, input.change);
  return path !== undefined ? { status: "saved", view, path, recovered: true } : undefined;
}

function collectionInput(id: string, name: string): ContractCollection {
  return { id, name, variables: {}, preOperations: [], postOperations: [], folders: [], apis: [] };
}

export function prepareOnlineDirectoryWrite(view: OnlineProjectView, input: OnlineDirectoryWrite): OnlineDirectoryResult | { project: ContractProject; path: string } {
  const recovered = recoverOnlineDirectoryWrite(view, input);
  if (recovered) return recovered;
  if (!view.project && !isBlankOnlineProject(view.assets)) return { status: "legacy-layout", view };
  if (view.assets.version !== input.expectedVersion || view.assets.contractProjectId !== input.expectedContractProjectId) return { status: "version-conflict", view };
  const project = view.project ? structuredClone(view.project) : ContractProjectSchema.parse({ id: input.initialProjectId, name: sanitizeNodeName(input.projectName), globals: {} });
  const change = input.change;
  const occupied = allIds(project);
  if (change.kind === "delete-node" || change.kind === "rename-node") {
    const node = locateNode(project, change.target);
    if (!node) return { status: "target-missing", view };
    if (change.kind === "rename-node") {
      const name = sanitizeNodeName(change.name);
      if ("contract" in node) node.contract.metadata.name = name; else node.name = name;
      return { project, path: nodePath(change.target) };
    }
    const references = deletionReferences(project, change.target);
    if (references.length) return { status: "referenced", view, references };
    const target = change.target;
    if (target.kind === "collection") project.collections = project.collections.filter(item => item.id !== target.collectionId);
    else {
      const parent = locateContainer(locateCollection(project, target.collectionId), target.kind === "folder" ? target.folderIds.slice(0, -1) : target.folderIds)!;
      if (target.kind === "folder") parent.folders = parent.folders.filter(item => item.id !== target.folderIds.at(-1));
      else parent.apis = parent.apis.filter(item => item.contract.id !== target.apiId);
    }
    return { project, path: parentPath(target) };
  }
  const name = sanitizeNodeName(change.name);
  if (change.kind === "create-folder") {
    const container = locateContainer(locateCollection(project, change.collectionId), change.folderIds);
    if (!container) return { status: "target-missing", view };
    if (occupied.has(change.folderId.toLowerCase())) return { status: "identity-conflict", view };
    container.folders.push({ id: change.folderId, name, preOperations: [], postOperations: [], folders: [], apis: [] });
    return { project, path: targetPath(change.collectionId, [...change.folderIds, change.folderId]) };
  }
  if (change.kind === "create-module") {
    if (occupied.has(change.collectionId.toLowerCase()) || isDefaultCollectionId(project.id, change.collectionId)) return { status: "identity-conflict", view };
    project.collections.push(collectionInput(change.collectionId, name));
    return { project, path: collectionPath(change.collectionId) };
  }
  if (change.kind === "rename-default") {
    const collection = locateCollection(project, change.collectionId);
    if (!collection || !isDefaultCollectionId(project.id, collection.id)) return { status: "target-missing", view };
    collection.name = name;
    return { project, path: collectionPath(collection.id) };
  }
  const target = requestTarget(project, change);
  if ("status" in target) return { status: target.status!, view };
  const apiId = change.apiId.toLowerCase();
  const caseId = change.caseId.toLowerCase();
  if (apiId === caseId || occupied.has(apiId) || occupied.has(caseId)) return { status: "identity-conflict", view };
  let collection = locateCollection(project, target.id);
  if (target.allocate) {
    if (occupied.has(target.id.toLowerCase()) || [apiId, caseId].includes(target.id.toLowerCase())) return { status: "identity-conflict", view };
    collection = collectionInput(target.id, "未分类接口");
    project.collections.push(collection);
  }
  const container = locateContainer(collection, target.folderIds);
  if (!container) return { status: "target-missing", view };
  const { request } = change;
  const api = makeDefaultApi({ name, protocol: request.protocol, baseUrl: request.baseUrl, path: request.path,
    ...(request.protocol === "websocket" ? {} : { method: request.method }) },
    kind => kind === "contract" ? change.apiId : change.caseId, project.id);
  const template=change.copy ?? api;
  if (change.copy && (template.contract.id!==change.apiId || template.cases[0]?.id!==change.caseId
      || template.cases.some(c=>occupied.has(c.id.toLowerCase()))))
    return { status:"identity-conflict",view };
  if (change.copy && container.apis.some(item => item.contract.metadata.name === name)) return { status: "name-conflict", view };
  container.apis.push(ApiAssetSchema.parse({ ...template, contract: { ...template.contract, metadata:{...template.contract.metadata,name}, request: change.request, ...(change.responses ? { responses: change.responses } : {}) } }));
  if (change.copy)rankDuplicate(project,[target.id,...target.folderIds].join("/"),change.copySourceId,change.apiId);
  return { project, path: `${targetPath(target.id, target.folderIds)}/apis/${change.apiId}/api.yaml` };
}
