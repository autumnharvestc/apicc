import { transferDependencies, subtreeAssets } from "./directoryTransfer.js";
import { z } from "zod";
import type { ApiAsset, ApiRequest, ApiTestCase, ContractCollection, ContractFolder, ContractProject } from "@apitern/core";
import { ApiAssetSchema, isDefaultCollectionId } from "@apitern/core/schema";
import { displayCollections } from "./directoryOrder.js";

const uid = z.string().uuid();
const path = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => value.split("/").every((id) => uid.safeParse(id).success));
const keys = z
  .array(uid)
  .min(1)
  .refine((ids) => new Set(ids).size === ids.length);
const selection = { parent: path, ids: keys };
const nodeType = z.enum(["api", "folder"]);
export const DirectoryChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...selection,
      kind: z.literal("order"),
      type: z.enum(["collection", "folder", "api"]),
      before: uid.nullable(),
    })
    .strict(),
  z
    .object({
      ...selection,
      kind: z.literal("move"),
      parents: z.array(path).optional(),
      type: nodeType,
      target: path,
      before: uid.nullable().optional(),
    })
    .strict(),
  z
    .object({
      ...selection,
      kind: z.literal("copy"),
      parents: z.array(path).optional(),
      type: nodeType,
      target: path,
      name: z.string().trim().min(1).max(256).optional(),
      includeCases: z.boolean(),
      includeDependencies: z.boolean().optional(),
      mappings: z.array(z.object({ kind: z.enum(["variable", "environment"]), source: z.string().min(1), target: z.string().min(1) }).strict()).optional(),
      suffix: z.enum([" - 副本", " - Copy"]).optional(),
      draft: ApiAssetSchema.optional(),
    })
    .strict(),
]);
export type DirectoryChange = z.infer<typeof DirectoryChangeSchema>;
export type DirectoryReceipt = { ids: string[]; parent: string; order?: string[] };
type Container = ContractCollection | ContractFolder;
const missing = (): never => {
  throw Error("directory-target-changed");
};
function one<T>(values: T[], key: (value: T) => string, id: string): T {
  const matches = values.filter((v) => key(v) === id);
  return matches.length === 1 ? matches[0]! : missing();
}
export function locateContainer(project: ContractProject, path: string): Container {
  const [first, ...rest] = path.split("/");
  let node: Container = one(project.collections, (c) => c.id, first!);
  for (const id of rest) node = one(node.folders, (f) => f.id, id);
  return node;
}
function replaceIds(items: { id: string }[] | undefined) {
  for (const item of items ?? []) item.id = crypto.randomUUID();
}
function renewRequest(request: ApiRequest) {
  for (const bindings of [request.headers, request.cookies, request.pathParams, request.query]) replaceIds(bindings);
  if (request.protocol === "http" && "fields" in request.body) replaceIds(request.body.fields);
  if (request.protocol === "http" && request.body.kind === "multipart") replaceIds(request.body.entries);
}
export function duplicateCase(item: ApiTestCase, id: string = crypto.randomUUID()): ApiTestCase {
  const out = JSON.parse(JSON.stringify(item)) as ApiTestCase;
  out.id = id;
  if (out.requestOverride) renewRequest(out.requestOverride);
  for (const items of [out.assertions, out.extractors, out.preOperations, out.postOperations]) replaceIds(items);
  return out;
}
export function duplicateAsset(source: ApiAsset, includeCases: boolean, id: string = crypto.randomUUID()): ApiAsset {
  const api = ApiAssetSchema.parse(JSON.parse(JSON.stringify(source)));
  api.contract.id = id;
  api.contract.metadata.status = "draft";
  renewRequest(api.contract.request);
  replaceIds(api.contract.responses);
  for (const response of api.contract.responses)
    if (response.kind === "inline") for (const content of Object.values(response.content)) replaceIds(content.examples);
  const ids = new Map<string, string>();
  api.cases =
    includeCases && api.cases.length
      ? api.cases.map((item) => {
          if (!ids.has(item.id)) ids.set(item.id, crypto.randomUUID());
          return duplicateCase(item, ids.get(item.id));
        })
      : [
          {
            id: crypto.randomUUID(),
            name: "base",
            scope: "base",
            parameters: {},
            preOperations: [],
            postOperations: [],
            assertions: [],
            tags: [],
            extractors: [],
          },
        ];
  return api;
}
export function detachedCopy(copy: ApiAsset): ApiAsset {
  return {
    ...copy,
    cases: [
      {
        id: copy.cases[0]?.id ?? crypto.randomUUID(),
        name: "base",
        scope: "base",
        parameters: {},
        preOperations: [],
        postOperations: [],
        assertions: [],
        tags: [],
        extractors: [],
      },
    ],
  };
}
function duplicateFolder(source: ContractFolder, includeCases: boolean): ContractFolder {
  const folder = {
    ...source,
    ...(source.settings ? { settings: structuredClone(source.settings) } : {}),
    id: crypto.randomUUID(),
    preOperations: structuredClone(source.preOperations),
    postOperations: structuredClone(source.postOperations),
    apis: source.apis.map((api) => duplicateAsset(api, includeCases)),
    folders: source.folders.map((child) => duplicateFolder(child, includeCases)),
  };
  replaceIds(folder.preOperations);
  replaceIds(folder.postOperations);
  return folder;
}
function duplicateRanks(
  from: ContractProject,
  to: ContractProject,
  source: ContractFolder,
  copy: ContractFolder,
  oldPath: string,
  newPath: string,
) {
  const mapping = new Map<string, string>();
  source.apis.forEach((a, i) => mapping.set(a.contract.id, copy.apis[i]!.contract.id));
  source.folders.forEach((f, i) => {
    const child = copy.folders[i]!;
    mapping.set(f.id, child.id);
    duplicateRanks(from, to, f, child, oldPath + "/" + f.id, newPath + "/" + child.id);
  });
  const order = from.directoryOrder?.[oldPath];
  if (order) (to.directoryOrder ??= {})[newPath] = order.flatMap((id) => (mapping.has(id) ? [mapping.get(id)!] : []));
}
function relocate(project: ContractProject, apiId: string, oldPath: string, newPath: string) {
  const [collectionId, ...folderIds] = newPath.split("/");
  for (const suite of project.suites ?? [])
    if (suite.selection.kind === "explicit")
      for (const entry of suite.selection.entries)
        if (
          entry.kind === "case" &&
          entry.apiId === apiId &&
          [entry.collectionId, ...entry.folderIds].join("/") === oldPath
        ) {
          entry.collectionId = collectionId!;
          entry.folderIds = [...folderIds];
        }
  for (const { plan } of project.stressPlans ?? [])
    for (const { target } of [plan, ...(plan.scenarios ?? [])])
      if (target.kind === "case" && target.apiId === apiId && target.collectionId === oldPath.split("/")[0])
        target.collectionId = collectionId!;
}
function rebaseFolder(project: ContractProject, node: ContractFolder, from: string, to: string) {
  const old = from + "/" + node.id,
    next = to + "/" + node.id;
  if (project.directoryOrder?.[old]) {
    project.directoryOrder[next] = project.directoryOrder[old]!;
    delete project.directoryOrder[old];
  }
  for (const asset of node.apis) relocate(project, asset.contract.id, old, next);
  for (const folder of node.folders) rebaseFolder(project, folder, old, next);
}
const assetId = (asset: ApiAsset) => asset.contract.id;
const rowId = (row: { id: string }) => row.id;
export function directoryIds(project: ContractProject, parent: string, type: DirectoryChange["type"]) {
  const collections = displayCollections(project);
  if (type === "collection")
    return parent === project.id
      ? collections.filter((c) => !isDefaultCollectionId(project.id, c.id)).map(rowId)
      : missing();
  const container = locateContainer({ ...project, collections }, parent);
  return type === "api" ? container.apis.map(assetId) : container.folders.map(rowId);
}
function setRank(project: ContractProject, parent: string, type: DirectoryChange["type"], ids: string[]) {
  const other = type === "collection" ? [] : directoryIds(project, parent, type === "api" ? "folder" : "api");
  (project.directoryOrder ??= {})[parent] = type === "api" ? [...other, ...ids] : [...ids, ...other];
}
function insert(order: string[], ids: string[], before?: string | null) {
  const retained = order.filter((id) => !ids.includes(id));
  const index = before ? retained.indexOf(before) : retained.length;
  if (index < 0) missing();
  retained.splice(index, 0, ...ids);
  return retained;
}
// Called only on an isolated, revision-checked project candidate. Failure discards the candidate.
export function applyDirectoryChange(
  project: ContractProject,
  raw: DirectoryChange,
  origin: ContractProject = project,
): DirectoryReceipt {
  const change = DirectoryChangeSchema.parse(raw);
  const { type, ids } = change;
  if (change.kind === "order") {
    const { parent } = change;
    const current = directoryIds(origin, parent, type);
    const chosen = current.filter((id) => ids.includes(id));
    if (chosen.length !== ids.length) return missing();
    const order = insert(current, ids.length === current.length ? ids : chosen, change.before);
    setRank(project, parent, type, order);
    return { ids: chosen, parent, order };
  }
  const target = change.target;
  const parents = change.parents ?? ids.map(() => change.parent);
  if (parents.length !== ids.length || !parents.includes(change.parent)) return missing();
  const groups = new Map<string, string[]>(),
    locations = new Map<string, string>();
  for (const [index, id] of ids.entries()) {
    const parent = parents[index]!;
    if (!groups.has(parent)) groups.set(parent, directoryIds(origin, parent, type));
    if (!groups.get(parent)!.includes(id)) return missing();
    locations.set(id, parent);
  }
  const chosen = groups.size === 1 ? groups.get(change.parent)!.filter((id) => locations.has(id)) : ids;
  if (change.kind === "move" && groups.has(target)) return missing();
  if (type === "folder")
    for (const [id, parent] of locations) {
      const prefix = parent + "/" + id + "/";
      if ((origin === project && (target + "/").startsWith(prefix)) || parents.some((p) => (p + "/").startsWith(prefix)))
        throw Error("directory-cycle");
    }
  const destination = locateContainer(project, target);
  const existing = directoryIds(project, target, type);
  const names = new Set([
    ...destination.apis.map((a) => a.contract.metadata.name),
    ...destination.folders.map((f) => f.name),
  ]);
  const transfers: ApiAsset[] = [],
    trees: ContractFolder[] = [];
  const result: string[] = [];
  let order = existing;
  for (const id of chosen) {
    const parent = locations.get(id)!;
    const source = locateContainer(origin, parent);
    let newId = id;
    const copied = change.kind === "copy";
    const nameFor = (name: string) => {
      let next = change.kind === "copy" && change.name ? change.name : name;
      if (copied && !change.name) {
        const prefix = name + (change.kind === "copy" ? (change.suffix ?? " - 副本") : "");
        next = prefix;
        for (let n = 2; names.has(next); ++n) next = prefix + " " + n;
      }
      if (names.has(next)) throw Error("directory-name-conflict");
      names.add(next);
      return next;
    };
    if (type === "api") {
      const original = one(source.apis, assetId, id);
      if (copied && change.draft && (chosen.length !== 1 || change.draft.contract.id !== id)) return missing();
      const asset = copied ? duplicateAsset(change.draft ?? original, change.includeCases) : original;
      asset.contract.metadata.name = nameFor(asset.contract.metadata.name);
      newId = asset.contract.id;
      if (!copied) {
        source.apis.splice(source.apis.indexOf(original), 1);
        relocate(project, id, parent, target);
      }
      destination.apis.push(asset);
      if (origin !== project) transfers.push(asset);
    } else {
      const original = one(source.folders, rowId, id);
      const folder = copied ? duplicateFolder(original, change.includeCases) : original;
      if (copied) duplicateRanks(origin, project, original, folder, parent + "/" + original.id, target + "/" + folder.id);
      if (origin !== project) {
        trees.push(folder);
        transfers.push(...subtreeAssets(folder));
      }
      folder.name = nameFor(original.name);
      newId = folder.id;
      if (!copied) {
        source.folders.splice(source.folders.indexOf(original), 1);
        rebaseFolder(project, folder, parent, target);
      }
      destination.folders.push(folder);
    }
    if (existing.includes(newId) || result.includes(newId)) return missing();
    result.push(newId);
    if (origin === project && parent === target) order = insert(order, [newId], order[order.indexOf(id) + 1]);
  }
  if (origin !== project && change.kind === "copy")
    transferDependencies(origin, project, transfers, !!change.includeDependencies, false, trees, change.mappings, target);
  order = insert(
    order,
    result.filter((id) => !order.includes(id)),
    change.kind === "move" ? change.before : null,
  );
  if (change.kind === "move")
    for (const [parent, current] of groups)
      setRank(
        project,
        parent,
        type,
        current.filter((id) => !locations.has(id)),
      );
  setRank(project, target, type, order);
  return { ids: result, parent: target, order };
}

export function rankDuplicate(project: ContractProject, parent: string, sourceId: string | undefined, id: string) {
  if (!sourceId) return;
  const current = directoryIds(project, parent, "api").filter((key) => key !== id);
  const index = current.indexOf(sourceId);
  if (index !== -1) {
    current.splice(index + 1, 0, id);
    setRank(project, parent, "api", current);
  }
}
