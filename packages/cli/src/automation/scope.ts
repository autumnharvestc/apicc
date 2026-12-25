import { createHash } from "node:crypto";
import type { McpSource, McpProjectRef, McpProjectRead } from "../mcp/source.js";

type ProjectOwner = Pick<McpProjectRef, "projectId" | "workspaceId" | "groupId">;
type Selection = { projectId?: string; projectRef?: string };
const locks = new WeakMap<McpSource, string>();

export function lockProjectScope(source: McpSource, projectRef: string): void {
  if (!projectRef || (locks.has(source) && locks.get(source) !== projectRef)) throw new Error("project-scope-mismatch");
  locks.set(source, projectRef);
}

export const isProjectLocked=(source:McpSource)=>locks.has(source);

// Stable across reconnects. A reference identifies a candidate, it never grants access.
export function projectReference({identity}: Pick<McpSource,"identity">, p: ProjectOwner): string {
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

export function scopeFailure(reason:string,status?:number) {
  // Expose only stable diagnostics. Runtime details, paths and supplier messages stay private.
  const entry=/^suite-invalid-(case|workflow)-([1-9]\d{0,6})$/.exec(reason);
  if(entry)return {code:"suite-invalid-"+entry[1],message:"测试套件第 "+entry[2]+" 项的"+(entry[1]==="case"?"用例不存在或不适用于当前环境。":"工作流不可执行，请核对其定义。")};
  const report=/^MCP (report-[a-z-]+)(?=[；：]|$)/.exec(reason)?.[1];
  const code=status===403?"forbidden":status===410?"report-expired"
    :/^MCP report unavailable(?=[；：]|$)/.test(reason)?"report-unavailable"
    :reason.startsWith("runtime-mismatch:")?"runtime-mismatch"
    :report&&/(binding|scope|source)-mismatch$/.test(report)?"report-unowned"
    :/^(MCP 输出(嵌套)?超过预算|AI 报告超过只读预算)(；|$)/.test(reason)?"report-over-budget"
    :report??reason;
  const message=scopeErrors.get(code);
  if(message) return {code,message};
}

export const scopeErrors = new Map([
  ["project-uninitialized","项目尚未保存定义。请在桌面端向本项目发布定义后再查找资产。"],
  ["project-definition-unreadable","项目定义不完整或格式不受支持。请在桌面端核对项目版本与定义。"],
  ["change-review-mismatch","桌面复核信息不匹配，请检查登录成员、原项目、版本和提交的编辑内容。"],
  ["workflow-repeat-approval-required","此请求可能有副作用，重复执行前请先核对节点的重试策略与授权。"],
  ["workflow-plan-invalid","工作流预览失败，请核对节点、子流程和当前环境。"],
  ["suite-plan-invalid","测试套件无法展开，请核对环境、数据集和选择范围。"],
  ["sync-source-read-failed","读取外部规范失败，请核对来源和网络后重新检查。"],
  ["sync-conflict","项目或同步源已变化，请重新读取并预览。"],
  ["sync-rollback-conflict","同步涉及的文件或来源已变化，未回滚。请核对当前内容和同步历史。"],
  ["sync-reference-conflict","存在受保护的引用或其他同步源管理的内容，请核对引用和同步范围。"],
  ["sync-confirmation","确认与预览不匹配，请重新核对所选变更。"],
  ["mock-port-in-use","指定的本机端口已被占用，请换用其他端口或指定 0 自动分配。"],
  ["mock-not-owned","当前项目没有对应的 Mock 实例，请核对项目和实例回执，或确认其是否已到期。"],
  ["report-unavailable","当前项目没有可核验的报告，请核对来源和报告引用。"],
  ["report-binding-unavailable","暂时无法核对原任务，请刷新后重读报告，不会自动重跑。"],
  ["report-expired","报告已到期或已清理，不会自动重跑。"],
  ["report-not-retained","本次未留存报告，请查询原运行状态。"],
  ["report-not-archived","报告尚未归档，请稍后查询原运行。"],
  ["report-unreadable","报告未采集、损坏或格式不支持，无法读取。"],
  ["report-unowned","报告不属于所选项目、来源或执行，拒绝读取。"],
  ["report-over-budget","报告超过读取预算，请缩小选择或分段读取。"],
  ["context-budget","报告上下文超过输入预算，请缩小选择或分段读取。"],
  ["forbidden","当前授权不足，无法读取所选报告。"],
  ["execution-outcome-uncertain","原运行结果不确定，请按提交意图查询原运行，勿重复提交。"],
  ["mcp-result-storage-unavailable","无法访问本机结果目录，请核对目录权限与磁盘空间。"],
  ["mcp-material-changed","选定的附件或凭据已变化，请核对材料版本并重新准备。本次未启动。"],
  ["mcp-attachment-unavailable","当前项目缺少所需附件绑定，请在所选项目核对材料后重新准备。"],
  ["runtime-mismatch","执行组件版本或能力不匹配。请运行 apicc doctor 检查 Node 和 V8，并核对 CLI、网关与执行代理的内核和脚本版本。"],
  ["project-required","请从授权项目列表选择一个项目，传入 projectRef。"],
  ["project-ambiguous","项目标识不唯一，请检查工作区和项目归属。"],
  ["project-scope-mismatch","项目或来源不匹配，请从当前来源重新选择。"],
  ["target-unavailable","目标已失效或不属于当前项目，请重新查询。"],
  ["mcp-target-scope-mismatch","用例定位与当前项目不匹配。"],
  ["mcp-environment-conflict","内外环境选择冲突，请只指定一个环境。"],
  ["mcp-environment-unavailable","所选环境已失效或不属于当前项目。"],
]);
