import { z } from "zod";
import type { DeepReadonly, ProjectSnapshot } from "../assets/snapshot.js";
import { getEffectiveCaseRequest } from "../request/effective.js";
import { materializeParameters } from "../request/parameters.js";
import { prepareExtractions } from "../testing/extraction.js";
import type { Workflow } from "../workflow/model.js";
import type { WorkflowPlanRequestSelection } from "../workflow/plan.js";
import type { StressIterationContext, StressIterationResult } from "./execution.js";
import { StressKeyConfigurationError, StressKeyFlowSchema, StressKeyValueSchema, type StressKeyFlow } from "./plan.js";

const variable = StressKeyFlowSchema.shape.variable;
export const StressKeyBindingSchema = z.object({
  action: StressKeyFlowSchema.shape.action, variable, value: StressKeyValueSchema.optional(),
}).strict().refine(binding => (binding.action === "publish") === (binding.value === undefined));

/** No lifecycle outputs, failed publications or invalid values cross the VU boundary. */
export function iterationResult(state: StressIterationResult["state"], durationMs: number, binding: StressIterationContext["keyBinding"], value: unknown): StressIterationResult {
  if (state === "passed" && binding?.action === "publish" && value !== undefined) {
    const key = StressKeyValueSchema.safeParse(value);
    if (key.success) return { state, durationMs, publishedKey: key.data };
  }
  return { state, durationMs };
}

/** Check only enabled, materialized request fields. Scripts and descriptive metadata are not bindings. */
function usesKey(snapshot: ProjectSnapshot, selection: WorkflowPlanRequestSelection, scenario: string, name: string) {
  const request = getEffectiveCaseRequest(selection.asset, selection.testCase);
  if (request.protocol !== "http") return false;
  const pattern = new RegExp("\\{\\{\\s*" + name + "\\s*\\}\\}");
  const matches = (value?: string) => value !== undefined && pattern.test(value);
  // Target origins are public authorization facts. A key may only parameterize the path.
  if (matches(request.baseUrl.replace(/^https?:\/\//i, "").split("/")[0]))
    throw new StressKeyConfigurationError("key-reference", scenario, name, "不能用 Key 设置目标协议、主机或端口");
  if (matches(request.path) || matches(request.baseUrl)) return true;
  const params = materializeParameters(request.pathParams, "path", snapshot.context, value => value);
  if (params.some(p => p.enabled && request.path.includes("{" + p.name + "}") && matches(p.value))) return true;
  if (request.query.some(p => p.enabled !== false && matches(p.value))) return true;
  const body = request.body;
  switch (body.kind) {
    case "json": case "text": case "xml": return matches(body.content);
    case "graphql": return matches(body.query) || matches(body.operationName) || matches(body.variables);
    case "urlencoded": return body.fields.some(field => field.enabled && matches(field.value));
    case "multipart": return body.entries.some(entry => entry.enabled && entry.kind === "text" && matches(entry.value));
    default: return false;
  }
}

export function validateCaseKeyFlow(snapshot: ProjectSnapshot, selection: WorkflowPlanRequestSelection, scenario: string, flow: StressKeyFlow) {
  if (flow.action === "publish") {
    const extractors = selection.testCase.extractors ?? [];
    if (!extractors.some(item => item.name === flow.variable))
      throw new StressKeyConfigurationError("key-extract", scenario, flow.variable, "创建用例缺少同名响应提取");
    try { prepareExtractions(structuredClone([...extractors])); }
    catch { throw new StressKeyConfigurationError("key-extract", scenario, flow.variable, "响应提取配置无效"); }
  } else if (!usesKey(snapshot, selection, scenario, flow.variable)) {
    throw new StressKeyConfigurationError("key-reference", scenario, flow.variable, "请在路径、查询参数或请求体中引用 {{" + flow.variable + "}}");
  }
}

/** A lease must never fan out, retry a timed-out write or accept a recovery as success. */
export function validateWorkflowKeyFlow(snapshot: ProjectSnapshot, root: DeepReadonly<Workflow>,
  requests: readonly WorkflowPlanRequestSelection[], scenario: string, flow: StressKeyFlow) {
  const invalid = () => new StressKeyConfigurationError("key-workflow", scenario, flow.variable,
    "需使用单请求 V2 工作流，禁用重试和异常恢复，创建输出须来自响应提取，修改或删除须绑定同名输入");
  // A workflow case iterates every data row. Reject it before any write, even
  // for file-backed rows whose count is unavailable at plan compilation.
  if (requests.some(item => item.testCase.dataDriver)) throw new StressKeyConfigurationError(
    "key-dataset", scenario, flow.variable, "用于 Key 阶段的工作流请求不能绑定数据驱动用例");
  if (root.executionVersion !== 2 || requests.length !== 1 ||
      root.nodes.filter(n => n.kind === "request").length !== 1 ||
      root.nodes.some(n => !["request", "assign", "assert", "delay", "noop"].includes(n.kind) ||
        ("policy" in n && n.policy && (n.policy.onError || n.policy.finally || ("retry" in n.policy && n.policy.retry))))) throw invalid();
  if (flow.action === "publish") {
    const output = root.outputs[flow.variable];
    if (output?.kind !== "ref" || output.source !== "vars" || output.path.length !== 1 || typeof output.path[0] !== "string") throw invalid();
    validateCaseKeyFlow(snapshot, requests[0]!, scenario, { ...flow, variable: output.path[0] });
  } else {
    if (!Object.hasOwn(root.inputs, flow.variable) || !root.nodes.some(n => {
      const ref = n.kind === "assign" ? n.assignments[flow.variable] : undefined;
      return ref?.kind === "ref" && ref.source === "inputs" && ref.path.length === 1 && ref.path[0] === flow.variable;
    })) throw invalid();
    validateCaseKeyFlow(snapshot, requests[0]!, scenario, flow);
  }
}
