import { aiUses, readAiRouting, effectiveModel, type AiModelSource, type AiTask, type AiUse, type AiRouteScope, type AiRouting } from "@apitern/core/ai/config";
import type { AiPurpose } from "@apitern/core";
import type { AiSettingsView } from "../../../shared/ai/contract.js";
export { aiUses, readAiRouting, effectiveModel, type AiUse, type AiTask, type AiRouteScope };
export function modelSourceLabel(source: AiModelSource | undefined, en: boolean) {
  const labels = {
    invocation: ["本次选择", "This request"], "project-purpose": ["项目指定", "Project assignment"],
    project: ["项目默认", "Project default"], purpose: ["应用指定", "App assignment"],
    application: ["应用默认", "App default"], none: ["未指定", "Unassigned"],
  } as const;
  return labels[source ?? "none"][en ? 1 : 0];
}
const uses: Record<AiUse, [string, string]> = {
  "case-suggestion": ["接口与用例生成", "Requests & test cases"],
  "assertion-suggestion": ["断言与响应提取", "Assertions & extraction"],
  dataset: ["测试数据生成", "Test data"],
  workflow: ["工作流编排", "Workflows"],
  stress: ["压测编排", "Load tests"],
  "report-analysis": ["报告分析", "Report analysis"],
};
export const usageLabel = (usage: AiUse, en: boolean) => uses[usage][en ? 1 : 0];
export const copyRoutes = (view: AiSettingsView): AiRouting => JSON.parse(JSON.stringify(readAiRouting(view)));
export function editScope(routes: AiRouting, projectKey?: string): AiRouteScope {
  if (!projectKey) return routes.device;
  const old = routes.projects.find(row => row.projectKey === projectKey);
  if (old) return old;
  const scope = { projectKey, assignments: {} };
  routes.projects.push(scope);
  return scope;
}
const original: AiPurpose[] = ["case-suggestion", "assertion-suggestion", "report-analysis"];
/** Keep the wire-budget records usable for existing consumers; no new authorization purpose. */
export function routePatch(settings: AiSettingsView, routes: AiRouting) {
  const routing: AiRouting = { ...routes, projects: routes.projects.filter(p =>
    p.defaultModelProfileId || Object.keys(p.assignments).length || p.extraction || p.budgets && Object.keys(p.budgets).length) };
  const application = { ...settings.application, routing };
  const retained = { ...routing.retained };
  const bindings = original.flatMap(purpose => {
    const assignment = routing.device.assignments[purpose], modelProfileId = assignment === undefined ? routing.device.defaultModelProfileId : assignment;
    const before = settings.bindings.find(b => b.purpose === purpose);
    const budgets = before?.budgets ?? retained[purpose] ?? {};
    if (modelProfileId) delete retained[purpose];
    else if (Object.keys(budgets).length) retained[purpose] = budgets;
    return modelProfileId ? [{ purpose, modelProfileId, budgets }] : [];
  });
  if (Object.keys(retained).length) routing.retained = retained;
  else delete routing.retained;
  const keys = new Set([...settings.projectOverrides.map(p => p.projectKey), ...routes.projects.map(p => p.projectKey)]);
  const projectOverrides: AiSettingsView["projectOverrides"] = [];
  for (const projectKey of keys) {
    const row = routing.projects.find(p => p.projectKey === projectKey);
    for (const purpose of original) {
      const assignment = row?.assignments[purpose], modelProfileId = assignment === undefined ? row?.defaultModelProfileId : assignment;
      const budgets = settings.projectOverrides.find(b => b.projectKey === projectKey && b.purpose === purpose)?.budgets ?? {};
      if (modelProfileId || Object.keys(budgets).length) projectOverrides.push({ purpose, projectKey, budgets, ...(modelProfileId ? {modelProfileId} : {}) });
    }
  }
  return { application, bindings, projectOverrides };
}
export function modelImpact(settings: AiSettingsView, modelId: string) {
  const routing = readAiRouting(settings);
  return [routing.device, ...routing.projects].flatMap(scope => {
    const projectKey = "projectKey" in scope && typeof scope.projectKey === "string" ? scope.projectKey : undefined;
    return [
      ...(scope.defaultModelProfileId === modelId ? [{ projectKey, usage: "default" as const }] : []),
      ...(scope.extraction?.modelProfileId === modelId ? [{ projectKey, usage: "extract" as const }] : []),
      ...aiUses.filter(usage => scope.assignments[usage] === modelId).map(usage => ({ projectKey, usage })),
    ];
  });
}
export function impactLabel(usage: AiUse | "default" | "extract", en: boolean, project = false) {
  if (usage === "default") return modelSourceLabel(project ? "project" : "application", en);
  if (usage === "extract") return en ? "Response extraction (legacy)" : "响应提取（旧配置）";
  return usageLabel(usage, en);
}
export function retireModel(settings: AiSettingsView, id: string, replacement?: string) {
  const routes = copyRoutes(settings);
  for (const scope of [routes.device, ...routes.projects]) {
    if (scope.defaultModelProfileId === id) {
      if (replacement) scope.defaultModelProfileId = replacement;
      else {
        delete scope.defaultModelProfileId;
        // Removing this project default must not silently switch these tasks to another vendor.
        if ("projectKey" in scope) {
          for (const use of aiUses) if (scope.assignments[use] === undefined) scope.assignments[use] = null;
        }
      }
    }
    for (const use of aiUses) if (scope.assignments[use] === id) scope.assignments[use] = replacement || null;
    if (scope.extraction?.modelProfileId === id) scope.extraction = replacement ? { modelProfileId: replacement } : { disabled: true };
  }
  return routePatch(settings, routes);
}
