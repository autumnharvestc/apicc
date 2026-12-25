import {describeRuns,filterRuns} from "../automation/runQuery.js";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { aiPersonalProjectKey, createDefaultRegistry, createProjectSnapshot, type PluginRegistry } from "@apicc/core";
import { assertWorkspaceUsable, loadWorkspace } from "../workspace.js";
import type { McpSource } from "./source.js";
import { archivedRun, archivePageSize, createLocalReportIndex, readLocalReport } from "./reports.js";
import { createPager, pageLimit } from "./pagination.js";
import { registerExecutionCapability } from "./executionCapabilities.js";
import { bindPrivateRoot, localRun, localRunList } from "./retainedRuns.js";

export function localSourceIdentity(canonicalRoot: string) {
  const rootIdentity = createHash("sha256").update(process.platform === "win32" ? canonicalRoot.toLowerCase() : canonicalRoot).digest("hex");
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
      const state = await load(signal);
      const owners = state.workspace.groups.filter(group => (groupId === undefined || group.id === groupId)
        && group.projects.some(project => project.id === projectId));
      if (owners.length > 1) throw new Error("project-ambiguous");
      for (const group of owners) {
        const project = group.projects.find(project => project.id === projectId);
        if (!project) continue;
        const snapshot = createProjectSnapshot(project);
        return { snapshot, revision: snapshot.definitionRevision, preferenceKey: aiPersonalProjectKey({ kind: "local", root: canonicalRoot, workspaceId: state.workspace.id, groupId: group.id, projectId: project.id }), projectId: project.id, workspaceId: state.workspace.id, groupId: group.id,
          binding: { kind: "local", bindingId, rootIdentity, projectId: project.id, definitionRevision: snapshot.definitionRevision, editRevision: 0 } };
      }
      throw new Error("MCP project unavailable");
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
  registerExecutionCapability(source, { kind: "local", root: canonicalRoot, async authenticate(signal) { await load(signal); }, isInvalid: () => closed });
  return source;
}
