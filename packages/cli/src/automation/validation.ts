import { realpathSync } from "node:fs";
import { z } from "zod";
import { createProjectSnapshot, WORKSPACE_FILE_CONFLICT, type PluginRegistry } from "@apitern/core";
import { loadWorkspace } from "../workspace.js";
import { localSourceIdentity } from "../mcp/localSource.js";
import { projectReference } from "./scope.js";

interface Row {
  projectRef: string;
  projectId: string;
  groupId: string;
  revision?: string;
  problems: string[];
}

// Normal MCP sources reject a damaged workspace before it can be opened. Only the
// diagnostic command may inspect a partial read. It must never become a run source.
export async function inspectWorkspace(registry: PluginRegistry, root: string, selection?: string) {
  const path = realpathSync(root);
  const state = await loadWorkspace(registry, path);
  if (!state.readOnly && state.problems.length === 0) return;
  const owner = { identity: localSourceIdentity(path) };
  const workspaceId = state.workspace.id;
  const rows = new Map<string, Row>();
  function ensure(groupId: string, projectId: string) {
    const projectRef = projectReference(owner, { workspaceId, groupId, projectId });
    let row = rows.get(projectRef);
    if (!row) rows.set(projectRef, row = { projectRef, groupId, projectId, problems: [] });
    return row;
  }
  // Storage also reports semantic defects by owner UUID, not a file path.
  // Derive the owner from each project's own graph: cloned projects may share IDs.
  const semantic = new Set<string>();
  for (const group of state.workspace.groups) {
    for (const project of group.projects) {
      const row = ensure(group.id, project.id);
      if (row.revision) throw Error("project-ambiguous");
      const snapshot = createProjectSnapshot(project);
      row.revision = snapshot.definitionRevision;
      for (const diagnostic of snapshot.context.diagnostics) {
        semantic.add(diagnostic.ownerId);
        const entry = /^selection\.entries\[(\d+)\]/.exec(diagnostic.path);
        const suite = snapshot.project.suites?.find(item => item.id === diagnostic.ownerId);
        const subject = suite && entry ? "测试套件 " + suite.id + " 第 " + (Number(entry[1])+1) + " 项" : "项目资产";
        row.problems.push(subject + "引用无效，请核对目标及所属项目。");
      }
    }
  }
  const workspaceProblems: string[] = [];
  for (const { file, code } of state.problems) {
    if (code === "workspace-config-conflict") {
      workspaceProblems.push(WORKSPACE_FILE_CONFLICT);
      continue;
    }
    if (semantic.has(file)) continue;
    const [groups, groupId, projects, projectId, ...suffix] = file.replaceAll("\\", "/").split("/");
    if (groups === "groups" && projects === "projects" && groupId && projectId &&
        z.string().uuid().safeParse(groupId).success && z.string().uuid().safeParse(projectId).success) {
      const label = suffix[0] === "project.yaml" ? "项目定义" : "项目文件";
      ensure(groupId, projectId).problems.push(label + "无效，请检查对应项目的文件结构和格式。");
    } else {
      workspaceProblems.push("工作区或分组结构无效，请检查元数据和目录。");
    }
  }
  if (state.readOnly && !state.problems.length) workspaceProblems.push("工作区只读，无法完整校验。");
  const items = [...rows.values()].filter(row => !selection || row.projectRef === selection || row.projectId === selection);
  if (selection && items.length > 1) throw Error("project-ambiguous");
  if (selection && !items.length && !workspaceProblems.length) throw Error("project-scope-mismatch");
  return { scope: selection ? "project" : "workspace", items, workspaceProblems };
}
