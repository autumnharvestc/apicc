import type { Workflow, WorkflowNode, StressPlan } from "@apitern/core";
import { StressPlanSchema, WorkflowSchema, stressScheduleDurationMs } from "@apitern/core/schema";
import { WorkflowDraftSchema, StressDraftSchema, PlanLimitsSchema,
  type AiPlanResult, type PlanFact, type PlanLimits, type StressDraft } from "../../../shared/ai/plan.js";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { copy, setLanes, type Lane, type Schedule } from "../execution/scenarioLoad.js";
import { placeStep } from "../wf/steps.js";
import { applyEdgeAdd } from "../wf/wfCanvas.js";
import { ceiling, exceededLimit, reviewTraffic, unavailableLoad } from "./planTraffic.js";
import { inspectWorkflow, nodeTitle } from "./planWorkflow.js";

function requirePlan(ok: unknown, code = "reference"): asserts ok {
  if (!ok) throw Error(code);
}
type Context = { workflow?: Workflow; plan?: StressPlan; limits?: PlanLimits; vuLimit?: number; omitCleanup?: boolean };
export interface CompiledPlan { workflow?: Workflow; stress?: StressPlan; requests?: number; iterations?: number }

function compileWorkflow(result: AiPlanResult, choices: StressChoice[], original: Workflow, omitCleanup?: boolean): Workflow {
  const { steps } = WorkflowDraftSchema.parse(result.draft);
  const inspection = inspectWorkflow(original, steps, result.facts, choices);
  if (inspection.issue) throw Error(inspection.issue);
  const terminal = original.nodes.find(node => !original.edges.some(edge => edge.from === node.id));
  let flow = original, tail = terminal?.id;
  let pendingFalse: string | undefined;
  function append(node: WorkflowNode, port?: "true" | "false") {
    flow = placeStep(flow, node, { source: tail, port });
    requirePlan(flow.nodes.some(n => n.id === node.id));
    if (pendingFalse) {
      flow = applyEdgeAdd(flow, { source: pendingFalse, port: "false", target: node.id });
      pendingFalse = undefined;
    }
    tail = node.id;
  }
  for (const item of inspection.items) {
    const { step, choice, retained } = item;
    // An explicitly excluded final cleanup has no successors. Validate the full
    // proposal above even when the user removes that last operation.
    if (retained || (step.cleanup && omitCleanup)) continue;
    requirePlan(choice?.target.kind === "case");
    let conditional: string | undefined, port: "true" | undefined;
    if (step.source) {
      const value = { kind: "ref" as const, source: "vars" as const, path: [step.output] };
      if (step.when !== "always") {
        conditional = crypto.randomUUID();
        append({ id: conditional, label: step.when === "equals" ? step.output + " = " + step.equals : "∃ " + step.output,
          kind: "condition", predicate: step.when === "equals" ? { op: "eq", left: value, right: { kind: "literal", value: step.equals } }
            : { op: "exists", value } });
        port = "true";
      }
      if (step.output !== step.input) {
        append({ kind: "assign", id: crypto.randomUUID(), label: step.output + " → " + step.input, assignments: { [step.input]: value } }, port);
        port = undefined;
      }
    }
    append({ kind: "request", id: crypto.randomUUID(), apiId: choice.target.apiId, caseId: choice.target.caseId,
      label: nodeTitle(item, inspection.items) }, port);
    pendingFalse = conditional;
  }
  requirePlan(flow.nodes.length > original.nodes.length, "existing");
  return WorkflowSchema.parse(flow);
}
export function defaultLimits(plan: StressPlan, vuLimit = 1000): PlanLimits {
  const schedules = plan.scenarios?.map(s => s.schedule).filter(s => !!s) ?? [];
  const span = stressScheduleDurationMs(plan) ?? 60000;
  const iterations = plan.termination.maxIterations ?? (schedules.length
    ? schedules.reduce((sum, s) => sum + (s.termination.maxIterations ?? 100), 0) : 100);
  return { maxVus: Math.min(plan.maxVus, vuLimit), seconds: Math.min(60, Math.floor(span / 1000)),
    maxRps: Math.min(plan.maxRps ?? 5, 5), iterations: Math.min(iterations, 100) };
}

function scheduleOf(spec: StressDraft["schedules"][number]): Schedule {
  return { maxVus: spec.maxVus, delayMs: spec.delaySeconds * 1000, termination: { maxIterations: spec.iterations },
    load: { kind: "stages", executor: "arrival", startTarget: spec.startRate,
      stages: spec.stages.map(({ seconds, rate }) => ({ id: crypto.randomUUID(), durationMs: seconds * 1000, target: rate })) } };
}

function compileStress(result: AiPlanResult, choices: StressChoice[], original: StressPlan, context: Context): CompiledPlan {
  const draft = StressDraftSchema.parse(result.draft), limits = PlanLimitsSchema.parse(context.limits);
  const independent = draft.mode === "independent";
  requirePlan(draft.certainty === "supported", "uncertain");
  requirePlan(draft.targets.length === choices.length && draft.schedules.length === (independent ? choices.length : 1));
  requirePlan(!unavailableLoad(original), "incompatible");
  requirePlan(stressKey(original.target) === stressKey(choices[0]!.target)
    && original.scenarios?.every((s, i) => choices[i] && stressKey(choices[i]!.target) === stressKey(s.target)) !== false);
  requirePlan(!exceededLimit(limits, ceiling(original, context.vuLimit)), "traffic");
  const review = reviewTraffic(draft, limits);
  requirePlan(review.metrics && review.issues.length === 0, "traffic");
  const { iterations } = review.metrics;
  const plan = copy(original);
  const scenarios = choices.map(({ label, target }, index) => {
    const proposed = draft.targets[index]!;
    requirePlan(proposed.target === result.facts[index]!.ref && (!independent || proposed.weight === 1));
    const previous = original.scenarios?.find(s => stressKey(s.target) === stressKey(target));
    return { name: previous?.name ?? (proposed.target + " · " + label).slice(0, 80).trim(), weight: proposed.weight,
      target: index === 0 ? original.target : previous?.target ?? target };
  });
  plan.maxRps = draft.maxRps;
  if (independent) {
    const lanes: Lane[] = scenarios.map((row, i) => ({ ...row, schedule: scheduleOf(draft.schedules[i]!) }));
    setLanes(plan, lanes);
  } else {
    const shared = scheduleOf(draft.schedules[0]!);
    requirePlan(shared.delayMs === 0, "traffic");
    plan.scenarios = scenarios;
    plan.load = shared.load;
    plan.maxVus = shared.maxVus;
    plan.termination = shared.termination;
  }
  // The asset index uses 0 for "no driver". The captured fact is authoritative
  // for data-driven targets, including an empty dataset.
  const calls = result.facts.every((fact, i) => fact.calls === 1 && choices[i]?.target.kind === "case" && !choices[i]?.dataRows);
  return { stress: StressPlanSchema.parse(plan), iterations, ...(calls ? { requests: iterations } : {}) };
}

export function compilePlan(result: AiPlanResult, choices: StressChoice[], context: Context): CompiledPlan {
  requirePlan(result.facts.length === choices.length && new Set(choices.map(row => stressKey(row.target))).size === choices.length);
  requirePlan(result.facts.every((fact: PlanFact, i) => fact.ref === "T" + (i + 1)));
  if (context.workflow) return { workflow: compileWorkflow(result, choices, context.workflow, context.omitCleanup) };
  requirePlan(context.plan);
  return compileStress(result, choices, context.plan, context);
}
