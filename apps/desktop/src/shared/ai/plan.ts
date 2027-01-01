import { z } from "zod";
import type { AiSelection, AiSourceRef } from "./contract.js";

// Public inputs are references only. In particular, a workflow target may carry
// user-supplied inputs in a stress plan. Those must never enter this protocol.
const id = z.string().min(1).max(256);
const caseTarget = z.object({ kind: z.literal("case"), collectionId: z.string().uuid(), apiId: z.string().uuid(), caseId: id }).strict();
const flowTarget = z.object({ kind: z.literal("workflow"), workflowId: id }).strict();
const integer = z.number().int().positive();
export const PlanLimitsSchema = z.object({
  maxRps: z.number().positive().max(100000), maxVus: integer.max(1000),
  seconds: integer.max(604800), iterations: integer.max(100000000),
}).strict();
export const PlanningSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("workflow"), targets: z.array(caseTarget).min(2).max(16),
    // Selection indices only. Do not send the existing graph/stored inputs to a model.
    retained: z.array(z.number().int().min(0).max(15)).max(15).optional() }).strict(),
  z.object({ kind: z.literal("stress"), targets: z.array(z.discriminatedUnion("kind", [caseTarget, flowTarget])).min(2).max(16), limits: PlanLimitsSchema }).strict(),
]);

// Only positional references and a small declarative vocabulary cross the model
// boundary. No target IDs, URLs, credentials, scripts, approval or run options.
const ref = z.string().regex(/^T([1-9]|1[0-6])$/);
const field = z.string().max(128);
const certainty = z.enum(["supported", "uncertain"]);
export const WorkflowDraftSchema = z.object({
  steps: z.array(z.object({
    target: ref,
    source: field.describe("读取依赖的上游步骤编号。已有步骤或无依赖时填空字符串"),
    output: field.describe("source 指向的上游提取变量，不能声明本步输出。source 为空时必须为空字符串"),
    input: field.describe("本步接收依赖的输入变量。source 为空时必须为空字符串"),
    when: z.enum(["always", "exists", "equals"]),
    equals: field, cleanup: z.boolean(), certainty, reason: z.string().min(1).max(300),
  }).strict()).min(2).max(16),
}).strict();
export const StressDraftSchema = z.object({
  mode: z.enum(["weighted", "independent"]),
  maxRps: z.number().positive().describe("用户指定的全局 HTTP 请求速率上限，不是迭代速率或峰值之和。必须在 limits.maxRps 内"),
  certainty,
  assumption: z.string().min(1).max(500),
  targets: z.array(z.object({ target: ref, weight: integer.max(100) }).strict()).min(2).max(16),
  schedules: z.array(z.object({
    startRate: z.number().nonnegative(), maxVus: integer, iterations: integer, delaySeconds: z.number().int().nonnegative(),
    stages: z.array(z.object({ seconds: integer, rate: z.number().nonnegative() }).strict()).min(1).max(8),
  }).strict()).min(1).max(16),
}).strict();

export type Planning = z.infer<typeof PlanningSchema>;
export type PlanLimits = z.infer<typeof PlanLimitsSchema>;
export type WorkflowDraft = z.infer<typeof WorkflowDraftSchema>;
export type StressDraft = z.infer<typeof StressDraftSchema>;
export interface PlanFact {
  ref: string; name: string; method: string; inputs: string[]; outputs: { name: string; required: boolean }[];
  retained?: boolean;
  inputKind?: "path" | "query";
  blockedInput?: "sensitive" | "body" | "multiple";
  otherWrites?: boolean;
  /** Undefined for a workflow or an external dataset with unresolved cardinality. */
  calls?: number;
}
export type AiPlanResult = { facts: PlanFact[]; draft: WorkflowDraft | StressDraft };

export function planSelection(source: AiSourceRef, planning: Planning): AiSelection {
  // Existing purpose bindings are per project. For workflow-only traffic use
  // the project sentinel in the legacy locator, never as an authority or API.
  const picked = planning.targets.find(item => item.kind === "case");
  const first = picked?.kind === "case" ? picked : undefined;
  const project = "00000000-0000-0000-0000-000000000000";
  return { source, editGeneration: 0, business: { purpose: "case-suggestion",
    target: { apiId: first?.apiId ?? project, collectionId: first?.collectionId ?? project, folderIds: [] } } };
}
