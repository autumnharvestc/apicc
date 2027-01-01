import { z } from "zod";
import { AiBudgetOverridesSchema } from "./usageBudget.js";
import type { AiConfigDocument, AiPurpose } from "./config.js";

// Desktop routes name the work being requested. Protocol policies and old callers
// continue to authorize the original three wire purposes, including extraction.
export const aiUses = ["case-suggestion", "assertion-suggestion", "dataset", "workflow", "stress", "report-analysis"] as const;
export type AiUse = typeof aiUses[number];
export type AiTask = AiUse | "request" | "extract" | "bind";
export type AiModelSource = "invocation" | "project-purpose" | "project" | "purpose" | "application" | "none";
const ref = z.string().trim().min(1).max(256);
const scope = z.object({
  defaultModelProfileId: ref.optional(),
  // null means explicitly disabled. Missing entries inherit the default.
  assignments: z.partialRecord(z.enum(aiUses), ref.nullable()),
  budgets: z.partialRecord(z.enum(aiUses), AiBudgetOverridesSchema).optional(),
  // A separate legacy route is kept until the user chooses to merge it.
  extraction: z.object({ modelProfileId: ref.optional(), disabled: z.literal(true).optional() }).strict().optional(),
}).strict();
export type AiRouteScope = z.infer<typeof scope>;
export const AiRoutingSchema = z.object({
  version: z.literal(1), device: scope, projects: z.array(scope.extend({ projectKey: ref })),
  retained: z.partialRecord(z.enum(["case-suggestion", "assertion-suggestion", "report-analysis"]), AiBudgetOverridesSchema).optional(),
}).strict();
export type AiRouting = z.infer<typeof AiRoutingSchema>;
type RouteConfig = Pick<AiConfigDocument, "application" | "bindings" | "projectOverrides">;
export function usageOf(task: AiTask): AiUse {
  if (task === "extract") return "assertion-suggestion";
  if (task === "request") return "case-suggestion";
  if (task === "bind") return "dataset";
  if (!aiUses.includes(task)) throw new Error("ai-unknown-task");
  return task;
}
export function wirePurpose(task: AiTask): AiPurpose {
  return task === "assertion-suggestion" || task === "report-analysis" ? task : "case-suggestion";
}
type Legacy = {purpose: AiPurpose; modelProfileId?: string};
function legacyScope(rows: Legacy[]): AiRouteScope {
  const assignments: AiRouteScope["assignments"] = {};
  const suggestion = rows.find(b => b.purpose === "case-suggestion")?.modelProfileId;
  const assertion = rows.find(b => b.purpose === "assertion-suggestion")?.modelProfileId;
  for (const use of aiUses) {
    const id = rows.find(b => b.purpose === wirePurpose(use))?.modelProfileId;
    if (id) assignments[use] = id;
  }
  return { assignments, ...(suggestion !== assertion ? { extraction: suggestion ? { modelProfileId: suggestion } : {} } : {}) };
}
export function readAiRouting(document: RouteConfig): AiRouting {
  if (document.application.routing) return document.application.routing;
  const projects = new Map<string, Legacy[]>();
  for (const row of document.projectOverrides) {
    const list = projects.get(row.projectKey) ?? [];
    list.push(row);
    projects.set(row.projectKey, list);
  }
  return { version: 1, device: legacyScope(document.bindings), projects: [...projects].map(([projectKey, rows]) => ({ projectKey, ...legacyScope(rows) })) };
}
export function routeRefs(scope: AiRouteScope) {
  return [scope.defaultModelProfileId, scope.extraction?.modelProfileId, ...Object.values(scope.assignments)]
    .filter((value): value is string => !!value);
}
export interface AiModelRoute { modelProfileId?: string; source: AiModelSource; disabled: boolean }
export function effectiveModel(document: RouteConfig, task: AiTask, projectKey?: string, temporary?: string): AiModelRoute {
  const routing = readAiRouting(document), usage = usageOf(task);
  const project = routing.projects.find(row => row.projectKey === projectKey);
  const get = (row?: AiRouteScope) => task === "extract" && row?.extraction
    ? row.extraction.modelProfileId : row?.assignments[usage];
  // A disabled purpose cannot be recovered simply by supplying a temporary model.
  if (routing.device.assignments[usage] === null || project?.assignments[usage] === null ||
      task === "extract" && (routing.device.extraction?.disabled || project?.extraction?.disabled))
    return { disabled: true, source: "none" };
  const choices = [
    ["invocation", temporary], ["project-purpose", get(project)], ["project", project?.defaultModelProfileId],
    ["purpose", get(routing.device)], ["application", task === "extract" && routing.device.extraction ? undefined : routing.device.defaultModelProfileId],
  ] as const;
  for (const [source, modelProfileId] of choices) if (modelProfileId) return { source, modelProfileId, disabled: false };
  return { source: "none", disabled: false };
}
