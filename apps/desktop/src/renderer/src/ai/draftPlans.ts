import type { StressPlan, Workflow } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import { placeStep } from "../wf/steps.js";
import { apiCaseKey, type WfBindIndex } from "../wf/wfBindings.js";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { plannedSlots } from "./planTraffic.js";

export function workflowChoices(index: WfBindIndex | null): StressChoice[] {
  if (!index) return [];
  return index.options.flatMap(collection => (collection.children ?? []).flatMap(api => {
    const locators = index.apiLocatorsById.get(api.value);
    if (locators?.length !== 1 || locators[0]?.collectionId !== collection.value) return [];
    const seen = new Set<string>();
    return (api.children ?? []).flatMap(item => {
      if (seen.has(item.value)) return [];
      seen.add(item.value);
      const variants = index.caseMeta?.get(apiCaseKey(locators[0]!, item.value));
      const review = variants?.[0]?.review;
      return [{ label: [collection.label, api.label, item.label].join(" / "),
        ...(review && variants?.every(v => JSON.stringify(v.review) === JSON.stringify(review)) ? { review } : {}),
        target: { kind: "case" as const, collectionId: collection.value, apiId: api.value, caseId: item.value } }];
    });
  }));
}

export function composeWorkflow(original: Workflow, selected: StressChoice[]) {
  const terminal = original.nodes.filter(node => !original.edges.some(edge => edge.from === node.id));
  if (selected.length < 2 || (original.nodes.length && terminal.length !== 1) || terminal[0]?.kind === "condition") throw Error("ambiguous-workflow-end");
  let flow = original, source = terminal[0]?.id;
  for (const { target, label } of selected) {
    if (target.kind !== "case") throw Error("invalid-workflow-target");
    const id = crypto.randomUUID();
    const updated = placeStep(flow, { id, label: label.slice(0, 80), kind: "request", apiId: target.apiId, caseId: target.caseId }, { source });
    if (updated === flow) throw Error("invalid-workflow-edit");
    source = id; flow = updated;
  }
  return flow;
}

export function weightedPlan(original: StressPlan, selection: (StressChoice & { weight: number })[]) {
  if (selection.length < 2 || !selection[0] || stressKey(selection[0].target) !== stressKey(original.target)
    || original.scenarios?.some(row => row.schedule || row.keyFlow) || original.dataPolicy) throw Error("incompatible-plan");
  const scenarios = selection.map(({ label, target, weight }, index) => {
    const saved = original.scenarios?.find(row => stressKey(row.target) === stressKey(target));
    const name = saved?.name ?? (String(index + 1) + " · " + label).slice(0, 80).trim();
    return { name, target: index === 0 ? original.target : saved?.target ?? target, weight };
  });
  return StressPlanSchema.parse({ ...original, scenarios });
}

/** Planned arrivals for a measured window. Closed-loop load depends on service latency. */
export function estimateIterations(plan: StressPlan): number | undefined {
  const { load, termination } = plan;
  let total: number | undefined;
  let plateau = false;
  if (load.kind === "constant-arrival" && termination.durationMs) total = load.rate * termination.durationMs / 1000;
  if (load.kind === "stages" && load.executor === "arrival") {
    let previous = load.startTarget;
    total = load.stages.reduce((sum, stage) => {
      const count = (previous + stage.target) / 2 * stage.durationMs / 1000;
      plateau = previous === 0 && stage.target === 0;
      previous = stage.target;
      return sum + count;
    }, 0);
  }
  if (total === undefined || !Number.isFinite(total)) return;
  return Math.min(plannedSlots(total, plateau), termination.maxIterations ?? Infinity);
}
