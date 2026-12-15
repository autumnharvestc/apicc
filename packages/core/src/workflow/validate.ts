import type { Workflow, WorkflowNode, WorkflowEdge } from "./model.js";
import type { Project, Workspace } from "../domain/model.js";
import type { DeepReadonly } from "../assets/context.js";
import { findProjectApi } from "./references.js";
import { inspectWorkflowClosure, validateWorkflowRunOptions, WorkflowPlanError } from "./plan.js";

export interface ValidationIssue { level: "error" | "warning"; code: string; message: string }

/** 结构校验：重复 ID、环、边端点（error）/ 孤立节点与完全重复边（warning）。 */
export function validateWorkflowStructure(wf: DeepReadonly<Workflow>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const nodeCounts = new Map<string, number>();
  for (const node of wf.nodes) nodeCounts.set(node.id, (nodeCounts.get(node.id) ?? 0) + 1);
  for (const [id, count] of nodeCounts) {
    if (count > 1) issues.push({ level: "error", code: "duplicate-node-id", message: `节点 ID 重复: ${id}` });
  }
  const edgeCounts = new Map<string, number>();
  for (const edge of wf.edges) edgeCounts.set(edge.id, (edgeCounts.get(edge.id) ?? 0) + 1);
  for (const [id, count] of edgeCounts) {
    if (count > 1) issues.push({ level: "error", code: "duplicate-edge-id", message: `边 ID 重复: ${id}` });
  }
  const ids = new Set(wf.nodes.map((n) => n.id));
  const roots = wf.nodes.filter((node) => !wf.edges.some((edge) => edge.to === node.id));
  if (roots.length !== 1) issues.push({ level: "error", code: "entry-count", message: "工作流必须有唯一入口" });
  for (const node of wf.nodes) {
    const outgoing = wf.edges.filter((edge) => edge.from === node.id);
    if (node.kind !== "condition" && outgoing.length > 1) issues.push({ level: "error", code: "implicit-fanout", message: `节点 ${node.id} 不允许隐式扇出` });
    if (outgoing.some((edge) => node.kind !== "condition" ? edge.port !== undefined : edge.port === undefined)
      || (node.kind === "condition" && new Set(outgoing.map((edge) => edge.port)).size !== outgoing.length)) {
      issues.push({ level: "error", code: "condition-port", message: `节点 ${node.id} 条件端口无效或重复` });
    }
  }

  for (const e of wf.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) {
      issues.push({ level: "error", code: "edge-endpoint", message: `边 ${e.id} 端点不存在: ${e.from} → ${e.to}` });
    }
  }

  // 环检测：仅对端点完整的边做 DFS
  const adj = new Map<string, string[]>();
  for (const e of wf.edges) {
    if (ids.has(e.from) && ids.has(e.to)) {
      adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
    }
  }
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const dfs = (node: string) => {
    state.set(node, "visiting");
    path.push(node);
    for (const next of adj.get(node) ?? []) {
      if (state.get(next) === "visiting") {
        const start = path.indexOf(next);
        issues.push({ level: "error", code: "cycle", message: `检测到环: ${[...path.slice(start), next].join(" → ")}` });
      } else if (!state.has(next)) {
        dfs(next);
      }
    }
    path.pop();
    state.set(node, "done");
  };
  for (const n of wf.nodes) if (!state.has(n.id)) dfs(n.id);

  // 孤立节点：无入边且无出边
  const hasInOut = new Set(wf.edges.flatMap((e) => [e.from, e.to]));
  for (const n of wf.nodes) {
    if (!hasInOut.has(n.id) && wf.nodes.length > 1) {
      issues.push({ level: "error", code: "isolated-node", message: `节点「${n.label ?? n.id}」没有任何连线（孤立节点）` });
    }
  }

  // 完全重复边（同 from/to/port）
  const seen = new Map<string, number>();
  for (const e of wf.edges) {
    const key = `${e.from}\u0000${e.to}\u0000${e.port ?? ""}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (seen.get(key) === 2) {
      issues.push({ level: "warning", code: "duplicate-edge", message: `存在完全重复的边: ${e.from} → ${e.to}` });
    }
  }
  return issues;
}

export type { WorkflowNode, WorkflowEdge };

/** 三态生命周期迁移表：draft→published→enabled 单向；enabled→published = 解除启用。 */
const TRANSITIONS: Record<string, Workflow["status"][]> = {
  draft: ["published"],
  published: ["enabled"],
  enabled: ["published"], // 解除启用
};

export interface EnablementResult { ok: boolean; errors: string[]; warnings: string[] }

/** 状态迁移守卫：跳级/回退（除解除启用）拒绝；published→enabled 必须注入且通过启用校验结果。 */
export function transitionWorkflowStatus(
  wf: Workflow,
  next: Workflow["status"],
  enablement?: EnablementResult,
): Workflow {
  const allowed = TRANSITIONS[wf.status] ?? [];
  if (!allowed.includes(next)) {
    throw new Error(`非法状态迁移: ${wf.status} → ${next}（允许: ${allowed.join(", ") || "无"}）`);
  }
  if (next === "enabled" || wf.status === "draft") {
    const check = enablement ?? { ok: false, errors: ["未提供启用校验结果"], warnings: [] };
    if (!check.ok) throw new Error(`${next === "enabled" ? "启用" : "发布"}校验未通过: ${check.errors.join("; ")}`);
  }
  return { ...wf, status: next };
}

/** 启用校验：结构校验的 error/warning 并入结果，另校验 request 节点的接口/用例引用存在性。 */
export function validateEnablement(wf: Workflow, workspace: Workspace, project?: Project): EnablementResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 非空规则（规格 §5 第 5 条，2026-09-03 增补）：空工作流没有可执行编排语义，禁止启用。
  if (wf.nodes.length === 0) {
    errors.push("工作流没有任何节点，无法启用");
  }

  const issues = validateWorkflowStructure(wf);
  errors.push(...issues.filter((i) => i.level === "error").map((i) => i.message));
  warnings.push(...issues.filter((i) => i.level === "warning").map((i) => i.message));

  // 显式 project 时严格限制在该项目；否则若能定位工作流所属项目则优先该项目，
  // 仅独立验证（没有所属项目）才退回 workspace 全局查找。
  const owner = project ?? workspace.groups.flatMap((group) => group.projects).find((candidate) => candidate.workflows.some((item) => item.id === wf.id));
  if (!owner) errors.push("工作流必须属于同一项目");
  else {
    const candidate: Workflow = { ...wf, status: wf.status === "draft" ? "published" : wf.status };
    try {
      inspectWorkflowClosure({ ...owner, workflows: [...owner.workflows.filter(item => item.id !== wf.id), candidate] }, wf.id, {}, "enablement");
    } catch (error) {
      if (error instanceof WorkflowPlanError && error.code === "workflow-draft") {
        const child = owner.workflows.find(item => item.id === error.workflowId);
        errors.push(`子流程「${child?.name ?? ""}」尚未发布`);
      } else if (!(error instanceof WorkflowPlanError && error.workflowId === wf.id
          && ["request-reference","empty-workflow"].includes(error.code) && (error.code === "empty-workflow" ||
          wf.nodes.some(n => n.kind === "request" && n.id === error.nodeId && (!n.apiId || !n.caseId))))) {
        const message = error instanceof Error ? error.message : String(error);
        if (!errors.includes(message)) errors.push(message);
      }
    }
  }

  // 三层查找：collections 直属 apis 与 folder apis 两种归属都要覆盖。
  const findCase = (apiId: string, caseId: string): boolean => {
    if (owner) {
      const location = findProjectApi(owner, apiId);
      return Boolean(location?.api.cases.some((candidate) => candidate.id === caseId));
    }
    for (const g of workspace.groups) {
      for (const p of g.projects) {
        const location = findProjectApi(p, apiId);
        if (location?.api.cases.some((candidate) => candidate.id === caseId)) return true;
      }
    }
    return false;
  };

  for (const n of wf.nodes) {
    if (n.kind !== "request") continue;
    if (!n.apiId || !n.caseId) {
      errors.push(`节点「${n.label ?? n.id}」缺少接口/用例引用`);
      continue;
    }
    if (!findCase(n.apiId, n.caseId)) {
      errors.push(`节点「${n.label ?? n.id}」引用的接口/用例不存在（apiId=${n.apiId}, caseId=${n.caseId}）`);
    }
  }

  // 规格 §5.4 第 4 条：至少一个起始节点可达全部非孤立节点。
  // 孤立节点（无任何边相连）不参与本条；
  // 端点悬空的边不参与图遍历（其端点错误已并入 errors），但相连节点仍按非孤立计。
  const ids = new Set(wf.nodes.map((n) => n.id));
  const validEdges = wf.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const linked = new Set(wf.edges.flatMap((e) => [e.from, e.to]));
  const nonIsolated = wf.nodes.filter((n) => linked.has(n.id));
  if (nonIsolated.length > 0 && validEdges.length > 0) {
    const adj = new Map<string, string[]>();
    const indeg = new Map<string, number>();
    for (const e of validEdges) {
      adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
      indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    }
    const reachFrom = (start: string): Set<string> => {
      const seen = new Set<string>([start]);
      const stack = [start];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const next of adj.get(cur) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      return seen;
    };
    const starts = wf.nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
    // 任一起始节点的可达集覆盖全部非孤立节点才通过；否则以覆盖最广的起始节点为基准报告缺口节点。
    let fullyCovered = false;
    let worstMissing: WorkflowNode[] | undefined;
    for (const s of starts) {
      const reach = reachFrom(s);
      const missing = nonIsolated.filter((n) => !reach.has(n.id));
      if (missing.length === 0) {
        fullyCovered = true;
        break;
      }
      if (!worstMissing || missing.length < worstMissing.length) worstMissing = missing;
    }
    if (!fullyCovered) {
      const names = (worstMissing ?? nonIsolated).map((n) => `「${n.label ?? n.id}」`).join("");
      errors.push(`节点 ${names} 不可达：至少一个起始节点须可达全部非孤立节点（图存在多个连通分量或不可达子图）`);
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}


/** Validate all saved consumers, including changes to a referenced case or dataset.
 * Existing unrelated invalid definitions must not prevent an incremental repair. */
function checkPublished(project: Project, flow: Workflow) {
  inspectWorkflowClosure(project, flow.id, {}, "enablement");
  for (const suite of project.suites ?? []) {
    if (suite.selection.kind === "explicit" && suite.selection.entries.some(e=>e.kind==="workflow" && e.workflowId===flow.id)) {
      try {validateWorkflowRunOptions(flow);}
      catch {throw new Error(`测试套件「${suite.name}」不能提供工作流「${flow.name}」的必填输入`);}
    }
  }
  for (const {plan} of project.stressPlans ?? []) {
    for (const {target,keyFlow} of plan.scenarios ?? [{target:plan.target,keyFlow:undefined}]) {
      if (target.kind!=="workflow" || target.workflowId!==flow.id)continue;
      const inputs={...target.inputs};
      if(keyFlow && keyFlow.action!=="publish")inputs[keyFlow.variable]=null;
      if(!plan.scenarios) for (const step of [plan.lifecycle?.setup,plan.lifecycle?.vuSetup]) {
        for (const name of Object.values(step?.outputs??{}))inputs[name]=null;
      }
      validateWorkflowRunOptions(flow,{inputs});
    }
    for(const step of Object.values(plan.lifecycle??{})) if(step && step.workflowId===flow.id){
      validateWorkflowRunOptions(flow,{inputs:step.inputs});
      if("outputs" in step && Object.keys(step.outputs??{}).some(name=>!Object.hasOwn(flow.outputs,name)))
        throw new Error("压测计划使用的工作流输出已失效");
    }
  }
}

export function guardPublishedWorkflows(before: Project | undefined, after: Project) {
  for (const flow of after.workflows) {
    if(flow.status==="draft")continue;
    try {checkPublished(after,flow);}
    catch(error) {
      const prior=before?.workflows.find(x=>x.id===flow.id);
      if(before && prior && JSON.stringify(prior)===JSON.stringify(flow)) {
        try {checkPublished(before,prior);}
        catch(old) {if(String(error)===String(old))continue;}
      }
      throw error;
    }
  }
}
