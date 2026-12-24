import { createHash } from "node:crypto";
import type { McpSource, McpProjectRef, McpProjectRead } from "../mcp/source.js";

type ProjectOwner = Pick<McpProjectRef, "projectId" | "workspaceId" | "groupId">;
type Selection = { projectId?: string; projectRef?: string };
const locks = new WeakMap<McpSource, string>();

export function lockProjectScope(source: McpSource, projectRef: string): void {
  if (!projectRef || (locks.has(source) && locks.get(source) !== projectRef)) throw new Error("project-scope-mismatch");
  locks.set(source, projectRef);
}

// Stable across reconnects. A reference identifies a candidate, it never grants access.
export function projectReference({identity}: McpSource, p: ProjectOwner): string {
  const owner = [identity.kind,identity.rootIdentity,identity.serverIdentity,identity.memberIdentity,
    p.workspaceId,p.groupId,p.projectId];
  return "project:" + createHash("sha256").update(JSON.stringify(owner)).digest("base64url");
}

export async function listProjects(source: McpSource, signal: AbortSignal) {
  const lock = locks.get(source);
  const projects = (await source.projects(signal)).map(p => ({ ...p, projectRef: projectReference(source, p) }));
  if (new Set(projects.map(p => p.projectRef)).size !== projects.length) throw new Error("project-ambiguous");
  if (!lock) return projects;
  const allowed = projects.filter(p => p.projectRef === lock || p.projectId === lock);
  if (allowed.length !== 1) throw new Error("project-scope-mismatch");
  locks.set(source, allowed[0]!.projectRef);
  return allowed;
}

export async function resolveProject(source: McpSource, select: Selection, signal: AbortSignal, allowSingle = false) {
  const projects = await listProjects(source, signal);
  if (select.projectId === undefined && select.projectRef === undefined && !allowSingle && !locks.has(source))
    throw new Error("project-required");
  const matches = projects.filter(p => (select.projectId === undefined || select.projectId === p.projectId)
    && (select.projectRef === undefined || select.projectRef === p.projectRef));
  if (matches.length > 1) throw new Error("project-required");
  if (matches.length !== 1) throw new Error("project-scope-mismatch");
  return matches[0]!;
}

export async function selectedProject(source: McpSource, select: Selection, signal: AbortSignal, allowSingle = false) {
  const ref = await resolveProject(source,select,signal,allowSingle);
  const project = await source.readProject(ref.projectId, signal,ref.groupId);
  if (ref.projectRef !== projectReference(source,project)) throw new Error("project-scope-mismatch");
  return project;
}

export function targetReference(source: McpSource, project: McpProjectRead, assetId: string) {
  return "target:" + createHash("sha256").update(JSON.stringify([projectReference(source,project), project.snapshot.project.id,
    project.revision, assetId])).digest("base64url");
}

export const scopeErrors = new Map([
  ["project-required","请从授权项目列表选择一个项目，传入 projectRef。"],
  ["project-ambiguous","项目标识不唯一，请检查工作区和项目归属。"],
  ["project-scope-mismatch","项目或来源不匹配，请从当前来源重新选择。"],
  ["target-unavailable","目标已失效或不属于当前项目，请重新查询。"],
  ["mcp-target-scope-mismatch","用例定位与当前项目不匹配。"],
  ["mcp-environment-conflict","内外环境选择冲突，请只指定一个环境。"],
  ["mcp-environment-unavailable","所选环境已失效或不属于当前项目。"],
]);
