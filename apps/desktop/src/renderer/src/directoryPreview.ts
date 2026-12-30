import { directoryModuleLabel, distinguishDestinations } from "./directoryLabels.js";
import { isDefaultCollectionId } from "@apitern/core/schema";
import type { ContractProject, ContractFolder, ApiAsset } from "@apitern/core";
import { locateContainer, duplicateAsset } from "../../shared/directoryChange.js";
import { missingModuleVariables, subtreeAssets, transferDependencies, type Transfer } from "../../shared/directoryTransfer.js";
import { displayCollections } from "../../shared/directoryOrder.js";
import type { DirectoryEntry } from "./directoryTools.js";

export type DirectoryView = { project: ContractProject; revision: string };
// Only follow an active endpoint if the receipt places it inside the moved selection.
export function directoryFocus<Row extends Pick<DirectoryEntry, "type" | "id" | "parent">>(
  rows: readonly Row[],
  type: DirectoryEntry["type"],
  receipt: { ids: string[]; parent: string },
  movedActiveId?: string,
): Row | undefined {
  const ids = new Set(receipt.ids);
  const prefix = receipt.parent + "/";
  if (movedActiveId) {
    const active = rows.find(row => row.type === "api" && row.id === movedActiveId &&
      (type === "api"
        ? row.parent === receipt.parent && ids.has(row.id)
        : type === "folder" && row.parent.startsWith(prefix) && ids.has(row.parent.slice(prefix.length).split("/")[0]!)));
    if (active) return active;
  }
  return rows.find(row => row.type === type && row.id === receipt.ids[0] && row.parent === receipt.parent);
}

export async function checkMoveSources(
  parents: readonly string[], read: () => Promise<readonly { moduleId: string }[]>, checkCurrent: () => void,
) {
  checkCurrent();
  const sources = await read();
  checkCurrent();
  const modules = new Set(parents.map(p => p.split("/")[0]));
  if (sources.some(s => modules.has(s.moduleId))) throw Error("directory-sync-bound");
}

export function places(project: ContractProject, markDefault?: (name: string) => string) {
  const modules = project.collections.map(c => c.name);
  const locations: { value: string; label: string }[] = [];
  function visit(item: ContractFolder, parent: string, label: string) {
    const value = parent ? parent + "/" + item.id : item.id;
    const title = label ? label + " / " + item.name :
      directoryModuleLabel(item.name, isDefaultCollectionId(project.id, item.id), modules, markDefault);
    locations.push({ value, label: title });
    item.folders.forEach((f) => visit(f, value, title));
  }
  for (const row of displayCollections(project)) visit(row, "", "");
  return distinguishDestinations(locations, item => item.value);
}
function lineage(project: ContractProject, path: string) {
  const ids = path.split("/");
  const result: ContractFolder[] = [];
  for (let i = 0; i < ids.length; i++) result.push(locateContainer(project, ids.slice(0, i + 1).join("/")));
  return result;
}
function folderCount(folder: ContractFolder): number {
  return 1 + folder.folders.reduce((total, child) => total + folderCount(child), 0);
}
export function directoryPreview(
  source: ContractProject,
  destination: ContractProject,
  items: DirectoryEntry[],
  target: string,
  draft: ApiAsset | undefined,
  copy: boolean,
  includeCases: boolean,
  name: string,
  say: (zh: string, en: string) => string,
) {
  const dest = target ? locateContainer(destination, target) : undefined;
  const existing = new Set([
    ...(dest?.apis.map((a) => a.contract.metadata.name) ?? []),
    ...(dest?.folders.map((f) => f.name) ?? []),
  ]);
  const assets: ApiAsset[] = [],
    folders: ContractFolder[] = [];
  const missing = new Set<string>();
  const rows = items.map((item) => {
    const start = assets.length;
    if (item.type === "folder") {
      const folder = locateContainer(source, item.path);
      folders.push(folder);
      assets.push(...subtreeAssets(folder));
    } else {
      const api = draft ?? locateContainer(source, item.parent).apis.find((a) => a.contract.id === item.id);
      if (!api) throw Error("directory-target-changed");
      assets.push(api);
    }
    if (source === destination && target) {
      for (const key of missingModuleVariables(source, item.parent, target, assets.slice(start), !copy || includeCases)) missing.add(key);
    }
    let label = copy ? (items.length === 1 ? name : item.label + say(" - 副本", " - Copy")) : item.label;
    if (copy && items.length > 1) {
      const base = label;
      for (let n = 2; existing.has(label); n++) label = base + " " + n;
    }
    const clash = existing.has(label);
    existing.add(label);
    return { label, clash, source: item.title };
  });
  const cross = source !== destination;
  const dependencies: Transfer = cross
    ? transferDependencies(
        source,
        destination,
        assets.map((a) => duplicateAsset(a, includeCases)),
        false,
        true,
        JSON.parse(JSON.stringify(folders)),
        [],
        target,
      )
    : { required: [], blocked: [] };
  const changed = inheritanceDiff(
    source,
    destination,
    items.map((item) => item.parent),
    target,
    say,
  );
  return {
    rows,
    changed: withMissingVariables(changed, [...missing], say),
    dependencies,
    apis: assets.length,
    cases: !copy || includeCases ? assets.reduce((sum, a) => sum + a.cases.length, 0) : 0,
    folders: folders.reduce((total, folder) => total + folderCount(folder), 0),
  };
}

type Say = (zh: string, en: string) => string;
function withMissingVariables(changes: string[], missing: string[], say: Say) {
  return missing.length ? [...changes, say("目标模块未定义变量", "Variables missing from the destination module") + " · " + missing.join(", ")] : changes;
}
export function requireCopySource(id: string, revision: string, snapshot: DirectoryView) {
  if (snapshot.project.id !== id || snapshot.revision !== revision) throw Error("directory-target-changed");
  return snapshot.project;
}

export function inheritanceDiff(
  source: ContractProject,
  destination: ContractProject,
  parents: string[],
  target: string,
  say: Say,
) {
  const changed: string[] = [];
  for (const parent of new Set(parents))
    if (target && (target !== parent || source !== destination)) {
      const before = lineage(source, parent),
        after = lineage(destination, target);
      const inherited = (node: ContractFolder) =>
        node as ContractFolder & { settings?: Record<string, unknown>; variables?: Record<string, string> };
      const check = (label: string, a: unknown, b: unknown) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) changed.push(label);
      };
      const urls = (p: ContractProject, id: string) => p.environments.map((env) => env.baseUrls?.[id] ?? "");
      if (source !== destination) {
        const environmentValues = (p: ContractProject) => p.environments.map((e) => [e.name, e.extends, e.variables]);
        check(say("全局参数", "Global parameters"), source.globals, destination.globals);
        check(say("环境变量", "Environment variables"), environmentValues(source), environmentValues(destination));
      }
      check("Base URL", urls(source, before[0]!.id), urls(destination, after[0]!.id));
      check(
        say("变量", "Variables"),
        [source.variables, ...before.map((n) => inherited(n).variables).filter(Boolean)],
        [destination.variables, ...after.map((n) => inherited(n).variables).filter(Boolean)],
      );
      check(
        say("前置操作", "Before request"),
        before.flatMap((n) => n.preOperations),
        after.flatMap((n) => n.preOperations),
      );
      check(
        say("后置操作", "After request"),
        before.flatMap((n) => n.postOperations),
        after.flatMap((n) => n.postOperations),
      );
      for (const [key, zh, en] of [
        ["auth", "认证", "Auth"],
        ["headers", "请求头", "Headers"],
        ["query", "查询参数", "Query"],
        ["pathPrefix", "路径前缀", "Path prefix"],
        ["requestSettings", "请求设置", "Settings"],
      ] as const) {
        const values = (nodes: ContractFolder[]) =>
          nodes.map((n) => inherited(n).settings?.[key]).filter((v) => v !== undefined);
        check(say(zh, en), values(before), values(after));
      }
    }
  return [...new Set(changed)];
}

export function copyImpact(project: ContractProject, source: string, target: string, say: Say) {
  const matches: string[] = [];
  function visit(node: ContractFolder, path: string) {
    if (node.apis.some((a) => a.contract.id === source)) matches.push(path);
    for (const folder of node.folders) visit(folder, path + "/" + folder.id);
  }
  for (const collection of project.collections) visit(collection, collection.id);
  if (matches.length !== 1) return;
  const parent = matches[0]!;
  const assets = locateContainer(project, parent).apis.filter(asset => asset.contract.id === source);
  return withMissingVariables(inheritanceDiff(project, project, matches, target, say),
    missingModuleVariables(project, parent, target, assets, false), say);
}
