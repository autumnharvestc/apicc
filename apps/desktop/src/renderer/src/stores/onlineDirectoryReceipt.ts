import { rankDuplicate } from "../../../shared/directoryChange.js";
import { ContractProjectSchema } from "@apitern/core/schema";
import { findProjectSaveApi } from "@apitern/core/collaboration/project-save";
import type { ContractCollection, ContractFolder, ContractProject } from "@apitern/core";
import type { OnlineDirectoryResult, OnlineDirectoryWrite } from "../../../shared/online/execution.js";

type SavedDirectory = Extract<OnlineDirectoryResult, { status: "saved" }>;
function containerAt(collection: ContractCollection | undefined, ids: readonly string[]) {
  let container: ContractCollection | ContractFolder | undefined = collection;
  for (const id of ids) container = container?.folders.find(folder => folder.id === id);
  return container;
}

/** Retain only the confirmed action when a read-back also contains other changes. */
export function projectDirectoryReceipt(prior: ContractProject | null, input: OnlineDirectoryWrite, receipt: SavedDirectory) {
  const latest = receipt.view.project;
  if (!latest || latest.id !== (input.expectedContractProjectId ?? input.initialProjectId)) return null;
  const project = prior ? JSON.parse(JSON.stringify(prior)) as ContractProject
    : ContractProjectSchema.parse({ id: latest.id, name: input.projectName, globals: {} });
  if (project.id !== latest.id) return null;
  const change = input.change;
  if (change.kind === "delete-node") {
    const target = change.target;
    const prefix = `collections/${target.collectionId}` + (target.kind === "collection" ? "" : target.folderIds.map(id => `/folders/${id}`).join(""))
      + (target.kind === "api" ? `/apis/${target.apiId}` : "") + "/";
    if (target.kind === "collection") project.collections = project.collections.filter(item => item.id !== target.collectionId);
    else {
      const container = containerAt(project.collections.find(item => item.id === target.collectionId), target.kind === "folder" ? target.folderIds.slice(0, -1) : target.folderIds);
      if (container && target.kind === "folder") container.folders = container.folders.filter(item => item.id !== target.folderIds.at(-1));
      else if (container && target.kind === "api") container.apis = container.apis.filter(item => item.contract.id !== target.apiId);
    }
    return { project, files: [], deletedPrefixes: [prefix] };
  }
  const parts = receipt.path.split("/");
  const id = parts[1];
  if (parts[0] !== "collections" || !id) return null;
  const latestCollection = latest.collections.find(item => item.id === id);
  if (!latestCollection) return null;
  let collection = project.collections.find(item => item.id === id);
  const addedCollection = !collection;
  if (!collection && (change.kind === "create-module" || change.kind === "create-api" && change.target.kind === "project-default"
    && !change.target.expectedCollectionId)) {
    collection = { id, name: latestCollection.name, variables: {}, preOperations: [], postOperations: [], folders: [], apis: [] };
    project.collections.push(collection);
  }
  if (!collection) return null;
  const paths = new Set<string>();
  if (!prior) paths.add("project.yaml");
  if (addedCollection || change.kind === "rename-default") paths.add(`collections/${id}/collection.yaml`);
  if (change.kind === "rename-default") collection.name = latestCollection.name;
  if (change.kind === "rename-node") {
    const target = change.target;
    const current = target.kind === "collection" ? collection : containerAt(collection, target.folderIds);
    const updated = target.kind === "collection" ? latestCollection : containerAt(latestCollection, target.folderIds);
    if (!current || !updated) return null;
    if (target.kind === "api") {
      const beforeApi = current.apis.find(item => item.contract.id === target.apiId);
      const latestApi = updated.apis.find(item => item.contract.id === target.apiId);
      if (!beforeApi || !latestApi) return null;
      beforeApi.contract.metadata.name = latestApi.contract.metadata.name;
      paths.add(receipt.path);
    } else {
      current.name = updated.name;
      paths.add(`${receipt.path}/${target.kind === "collection" ? "collection" : "folder"}.yaml`);
    }
  }
  if (change.kind === "create-folder") {
    const parent = containerAt(collection, change.folderIds);
    const folder = containerAt(latestCollection, change.folderIds)?.folders.find(item => item.id === change.folderId);
    if (!parent || !folder) return null;
    if (!parent.folders.some(item => item.id === folder.id)) parent.folders.push({ id: folder.id, name: folder.name, preOperations: [], postOperations: [], folders: [], apis: [] });
    paths.add(`${receipt.path}/folder.yaml`);
  }
  if (change.kind === "create-api") {
    const folderIds = change.target.kind === "container" ? change.target.folderIds : [];
    const asset = findProjectSaveApi(latest, { collectionId: id, folderIds, apiId: change.apiId });
    if (!asset) return null;
    let container: ContractCollection | ContractFolder | undefined = collection;
    for (const folderId of folderIds) {
      const folder: ContractFolder | undefined = container?.folders.find(item => item.id === folderId);
      container = folder;
    }
    if (!container) return null;
    if (!container.apis.some(item => item.contract.id === change.apiId)) {
      if (change.copy) {
        container.apis.push(JSON.parse(JSON.stringify(asset)));
        rankDuplicate(project,[id,...folderIds].join("/"),change.copySourceId,change.apiId);
      } else container.apis.push({ ...asset, cases: asset.cases.filter(item => item.id === change.caseId && item.scope === "base") });
    }
    paths.add(receipt.path);
  }
  return { project, files: receipt.view.assets.files.filter(file => paths.has(file.path)), deletedPrefixes: [] };
}
