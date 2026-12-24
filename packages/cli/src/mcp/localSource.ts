import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { aiPersonalProjectKey, createDefaultRegistry, createProjectSnapshot, type PluginRegistry } from "@apicc/core";
import { assertWorkspaceUsable, loadWorkspace } from "../workspace.js";
import type { McpSource } from "./source.js";
import { archivePageSize, createLocalReportIndex, readLocalReport } from "./reports.js";
import { createPager, pageLimit } from "./pagination.js";
import { registerExecutionCapability } from "./executionCapabilities.js";
import { bindPrivateRoot, localRun, localRunList } from "./retainedRuns.js";

export async function createLocalSource(root: string, registry: PluginRegistry = createDefaultRegistry(), privateRoot?: string): Promise<McpSource> {
  const canonicalRoot = realpathSync(root);
  const rootIdentity = createHash("sha256").update(process.platform === "win32" ? canonicalRoot.toLowerCase() : canonicalRoot).digest("hex");
  const bindingId = randomUUID();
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
  const owner = async (projectId: string | undefined, signal: AbortSignal) => {
    const refs = projectId === undefined ? await source.projects(signal) : [{ projectId }];
    if (refs.length !== 1) throw new Error("MCP report unavailable；请明确选择项目");
    return source.readProject(refs[0]!.projectId, signal);
  };
  const source: McpSource = {
    identity: Object.freeze({ kind: "local", bindingId, rootIdentity }),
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
    async listRuns(projectId, page, signal) {
      const limit = pageLimit(page);
      const project = await source.readProject(projectId, signal);
      const archive = await index(projectId, signal);
      const live = localRunList(source, project);
      const key = createHash("sha256").update(JSON.stringify(["runs", project.preferenceKey, project.revision, archive.revision, live, limit])).digest("hex");
      return { ...pager.page([...live, ...archive.items], { ...page, limit: Math.min(limit, archivePageSize) }, key), diagnostics: archive.diagnostics };
    },
    async getRun(runId, signal, projectId) {
      const project = await owner(projectId, signal);
      const local = localRun(source, project, runId, signal);
      if (local) return local.run;
      const read = readLocalReport(canonicalRoot, project.projectId, runId);
      if (!read) throw new Error("MCP run unavailable；未找到当前项目下可核验的回执");
      return { runId, projectId: project.projectId, state: "ended", reportState: "archived", startedAt: read.report.startedAt, finishedAt: read.report.finishedAt, definitionRevision: read.report.definitionRevision };
    },
    async getReport(runId, _selection, signal, projectId) {
      const project = await owner(projectId, signal);
      const local = localRun(source, project, runId, signal);
      if (local) return local.report();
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
