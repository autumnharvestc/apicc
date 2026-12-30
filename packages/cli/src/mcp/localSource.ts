import {describeRuns,filterRuns} from "../automation/runQuery.js";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { aiPersonalProjectKey, calculateWorkspaceRevision, createDefaultRegistry, createProjectSnapshot,
  fileStorage, readStableContractWorkspace, withWorkspaceSnapshotLock, type PluginRegistry } from "@apitern/core";
import { assertWorkspaceUsable, loadWorkspace, type LoadedWorkspace } from "../workspace.js";
import type { McpProjectRead, McpSource } from "./source.js";
import { archivedRun, archivePageSize, createLocalReportIndex, readLocalReport } from "./reports.js";
import { createPager, pageLimit } from "./pagination.js";
import { executionCapabilityFor, registerExecutionCapability, type McpExecutionCapability } from "./executionCapabilities.js";
import { bindPrivateRoot, localRun, localRunList } from "./retainedRuns.js";

const rootKey = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
export function localSourceIdentity(canonicalRoot: string) {
  const rootIdentity = createHash("sha256").update(rootKey(canonicalRoot)).digest("hex");
  const bindingId = randomUUID();
  return Object.freeze({ kind: "local" as const, bindingId, rootIdentity });
}

export async function createLocalSource(root: string, registry: PluginRegistry = createDefaultRegistry(), privateRoot?: string): Promise<McpSource> {
  const canonicalRoot = realpathSync(root);
  const identity = localSourceIdentity(canonicalRoot);
  const {bindingId,rootIdentity}=identity;
  let closed = false;
  const pager = createPager();
  const index = createLocalReportIndex(canonicalRoot);
  const load = async (signal: AbortSignal) => {
    if (closed) throw new Error("MCP source closed；请重新连接");
    signal.throwIfAborted();
    const state = await loadWorkspace(registry, canonicalRoot); assertWorkspaceUsable(state);
    signal.throwIfAborted(); return state;
  };
  await load(new AbortController().signal);
  function projectFrom(state: LoadedWorkspace, projectId: string, groupId?: string): McpProjectRead {
    const owners = state.workspace.groups.filter(group => (groupId === undefined || group.id === groupId)
      && group.projects.some(project => project.id === projectId));
    if (owners.length > 1) throw new Error("project-ambiguous");
    const group = owners[0], project = group?.projects.find(project => project.id === projectId);
    if (!group || !project) throw new Error("MCP project unavailable");
    const snapshot = createProjectSnapshot(project);
    const scope = { projectId: project.id, workspaceId: state.workspace.id, groupId: group.id };
    return { snapshot, revision: snapshot.definitionRevision, ...scope,
      preferenceKey: aiPersonalProjectKey({ kind: "local", root: canonicalRoot, ...scope }),
      binding: { kind: "local", bindingId, rootIdentity, projectId: project.id, definitionRevision: snapshot.definitionRevision, editRevision: 0 } };
  }
  const owner = async (projectId: string | undefined, signal: AbortSignal,groupId?:string) => {
    const refs = projectId === undefined ? await source.projects(signal) : [{ projectId }];
    if (refs.length !== 1) throw new Error("MCP report unavailable；请明确选择项目");
    return source.readProject(refs[0]!.projectId, signal,groupId);
  };
  // Older directory archives carry only a project ID. They have no provable owner when IDs repeat across groups.
  const unique=async(id:string,signal:AbortSignal)=>(await source.projects(signal)).filter(p=>p.projectId===id).length===1;
  const source: McpSource = {
    identity,
    async projects(signal) {
      const state = await load(signal);
      return state.workspace.groups.flatMap(group => group.projects.map(project => ({ projectId: project.id, name: project.name, workspaceId: state.workspace.id, groupId: group.id })));
    },
    async readProject(projectId, signal, groupId) {
      return projectFrom(await load(signal), projectId, groupId);
    },
    async listRuns(projectId, page, signal,groupId) {
      const limit = pageLimit(page);
      const project = await source.readProject(projectId, signal,groupId);
      const archive = await unique(projectId,signal)?await index(projectId, signal):{items:[],revision:"ambiguous",diagnostics:[]};
      const live = localRunList(source, project);
      const key = createHash("sha256").update(JSON.stringify(["runs", project.preferenceKey, project.revision, archive.revision, live, limit,page.filters])).digest("hex");
      return { ...pager.page(await filterRuns(source,project,[...live, ...archive.items],page.filters,signal), { ...page, limit: Math.min(limit, archivePageSize) }, key), diagnostics: archive.diagnostics };
    },
    async getRun(runId, signal, projectId,groupId) {
      const project = await owner(projectId, signal,groupId);
      const local = localRun(source, project, runId, signal);
      if (local) return describeRuns(source,project,[local.run])[0]!;
      if(!await unique(project.projectId,signal)) throw Error("project-ambiguous");
      const read = readLocalReport(canonicalRoot, project.projectId, runId);
      if (!read) throw new Error("MCP run unavailable；未找到当前项目下可核验的回执");
      return describeRuns(source,project,[archivedRun(read.report,runId,project.projectId)])[0]!;
    },
    async getReport(runId, _selection, signal, projectId,groupId) {
      const project = await owner(projectId, signal,groupId);
      const local = localRun(source, project, runId, signal);
      if (local) return local.report();
      if(!await unique(project.projectId,signal)) throw Error("project-ambiguous");
      const selected = readLocalReport(canonicalRoot, project.projectId, runId);
      if (selected) return { ...selected, project };
      throw new Error("MCP report unavailable；仅接受归属可靠的 opaque 报告 ID");
    },
    async close() { closed = true; pager.clear(); },
  };
  bindPrivateRoot(source, privateRoot);
  const authenticate = async (signal: AbortSignal) => { await load(signal); };
  const { readProject, getRun, getReport } = source;
  const available = (): boolean => !closed && registry.getStorage() === fileStorage
    && executionCapabilityFor(source) === capability && capability.authenticate === authenticate
    && source.readProject === readProject && source.getRun === getRun && source.getReport === getReport;
  const assertActive = (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!available()) throw new Error("project-scope-mismatch");
  };
  // The journal directory is outside the definition digest. Match the regular loader's
  // rejection of non-directory entries there, including alternate casing on Linux.
  const assertDirectory = async () => {
    if (rootKey(await realpath(canonicalRoot)) !== rootKey(canonicalRoot) || (await readdir(canonicalRoot, { withFileTypes: true }))
      .some(entry => entry.name.toLowerCase() === ".apicc" && (!entry.isDirectory() || entry.isSymbolicLink())))
      throw new Error("project-scope-mismatch");
  };
  const capability: McpExecutionCapability = { kind: "local", root: canonicalRoot, authenticate, isInvalid: () => closed,
    collection: { available, async open(expected, signal) {
      // Reuse the frozen model only when the complete file inventory and bytes still
      // match a stable, validated read. Never trust a timestamp or a selection hash.
      const capture = async (signal: AbortSignal) => {
        assertActive(signal);
        const state = await readStableContractWorkspace(canonicalRoot, assertDirectory);
        assertActive(signal);
        assertWorkspaceUsable(state);
        const project = projectFrom(state, expected.projectId, expected.groupId);
        if (project.preferenceKey !== expected.preferenceKey || project.workspaceId !== expected.workspaceId
          || project.snapshot.project.id !== expected.snapshot.project.id) throw new Error("project-scope-mismatch");
        if (project.revision !== expected.revision) throw new Error("collection-changed");
        Object.freeze(project.snapshot);
        return { project: Object.freeze(project), revision: state.revision };
      };
      const initial = await capture(signal);
      let revision = initial.revision;
      return { project: initial.project, assertActive, async verify(signal) {
        assertActive(signal);
        const current = await withWorkspaceSnapshotLock(canonicalRoot, () => calculateWorkspaceRevision(canonicalRoot), assertDirectory);
        assertActive(signal);
        // An unrelated project can change. Require a fresh stable parse, diagnostics
        // and complete owner/revision match before accepting that new disk baseline.
        if (current !== revision) revision = (await capture(signal)).revision;
      } };
    } },
  };
  registerExecutionCapability(source, capability);
  return source;
}
