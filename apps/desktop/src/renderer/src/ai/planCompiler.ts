import type { Workflow, WorkflowNode, StressPlan } from "@apitern/core";
import { StressPlanSchema, WorkflowSchema, stressScheduleDurationMs } from "@apitern/core/schema";
import { WorkflowDraftSchema, StressDraftSchema, PlanLimitsSchema,
  type AiPlanResult, type PlanFact, type PlanLimits, type StressDraft } from "../../../shared/ai/plan.js";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { copy, setLanes, type Lane, type Schedule } from "../execution/scenarioLoad.js";
import { placeStep } from "../wf/steps.js";
import { applyEdgeAdd } from "../wf/wfCanvas.js";

function requirePlan(ok: unknown, code = "reference"): asserts ok {
  if (!ok) throw Error(code);
}
type Context = { workflow?: Workflow; plan?: StressPlan; limits?: PlanLimits; vuLimit?: number };
export interface CompiledPlan { workflow?: Workflow; stress?: StressPlan; requests?: number; iterations?: number }

function compileWorkflow(result: AiPlanResult, choices: StressChoice[], original: Workflow): Workflow {
  const { steps } = WorkflowDraftSchema.parse(result.draft);
  requirePlan(steps.length === choices.length);
  const terminal = original.nodes.filter(node => !original.edges.some(edge => edge.from === node.id));
  requirePlan(!original.nodes.length || (terminal.length === 1 && terminal[0]?.kind !== "condition"), "terminal");
  let flow = original, tail = terminal[0]?.id;
  let pendingFalse: string | undefined;
  const seen = new Set<string>(), writers = new Map<string, string>();
  function append(node: WorkflowNode, port?: "true" | "false") {
    flow = placeStep(flow, node, { source: tail, port });
    requirePlan(flow.nodes.some(n => n.id === node.id));
    if (pendingFalse) {
      flow = applyEdgeAdd(flow, { source: pendingFalse, port: "false", target: node.id });
      pendingFalse = undefined;
    }
    tail = node.id;
  }
  for (const [i, step] of steps.entries()) {
    const index = result.facts.findIndex(fact => fact.ref === step.target);
    const fact = result.facts[index], choice = choices[index];
    requirePlan(fact && choice?.target.kind === "case" && !seen.has(step.target));
    requirePlan(step.certainty === "supported", "uncertain");
    requirePlan(!step.cleanup || i === steps.length - 1, "cleanup");
    const source = result.facts.find(entry => entry.ref === step.source);
    const output = source?.outputs.find(o => o.name === step.output);
    const guard = step.when !== "always";
    // Multiple or missing bindings cannot be approved by a single inferred
    // edge. Do not silently fall back to similarly named environment values.
    requirePlan(fact.inputs.length === 0 || (fact.inputs.length === 1 && fact.inputs[0] === step.input), "missing");
    // A known producer consumed by a request must be accounted for, even if
    // the model proposes an independent node or skips a previous writer.
    for (const input of fact.inputs) {
      if (result.facts.some(item => item !== fact && item.outputs.some(o => o.name === input))) {
        requirePlan(step.input === input && step.output === input, "missing");
      }
    }
    let conditional: string | undefined, port: "true" | undefined;
    if (step.source) {
      requirePlan(seen.has(step.source) && output && writers.get(step.output) === step.source
        && fact.inputs.includes(step.input) && (guard || output.required), "missing");
      requirePlan((step.when === "equals") === !!step.equals, "missing");
      const value = { kind: "ref" as const, source: "vars" as const, path: [step.output] };
      if (guard) {
        conditional = crypto.randomUUID();
        append({ id: conditional, label: step.when === "equals" ? step.output + " = " + step.equals : "∃ " + step.output,
          kind: "condition", predicate: step.when === "equals" ? { op: "eq", left: value, right: { kind: "literal", value: step.equals } }
            : { op: "exists", value } });
        port = "true";
      }
      if (step.output !== step.input) {
        requirePlan(!writers.has(step.input), "missing");
        append({ kind: "assign", id: crypto.randomUUID(), label: step.output + " → " + step.input, assignments: { [step.input]: value } }, port);
        port = undefined;
        writers.set(step.input, "");
      }
    } else requirePlan(!guard && !step.output && !step.input && !step.equals, "missing");
    append({ kind: "request", id: crypto.randomUUID(), apiId: choice.target.apiId, caseId: choice.target.caseId,
      label: (step.target + " · " + choice.label).slice(0, 100) }, port);
    pendingFalse = conditional;
    seen.add(step.target);
    for (const field of fact.outputs) writers.set(field.name, guard ? "" : step.target);
  }
  // A terminal condition does not need a false successor. Earlier false
  // branches join the next step, including an explicit cleanup request.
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

function traffic(draft: StressDraft, limits: PlanLimits) {
  let vus = 0, peak = 0, cap = 0, total = 0;
  for (const schedule of draft.schedules) {
    vus += schedule.maxVus;
    cap += schedule.iterations;
    peak += Math.max(schedule.startRate, ...schedule.stages.map(item => item.rate));
    let seconds = schedule.delaySeconds, previous = schedule.startRate, slots = 0;
    for (const stage of schedule.stages) {
      seconds += stage.seconds;
      slots += (previous + stage.rate) * stage.seconds / 2;
      previous = stage.rate;
    }
    requirePlan(seconds <= limits.seconds && slots >= 1, "traffic");
    total += Math.min(Math.round(slots), schedule.iterations);
  }
  requirePlan(peak <= draft.maxRps && draft.maxRps <= limits.maxRps && vus <= limits.maxVus && cap <= limits.iterations, "traffic");
  return total;
}

function compileStress(result: AiPlanResult, choices: StressChoice[], original: StressPlan, context: Context): CompiledPlan {
  const draft = StressDraftSchema.parse(result.draft), limits = PlanLimitsSchema.parse(context.limits);
  const independent = draft.mode === "independent";
  requirePlan(draft.certainty === "supported", "uncertain");
  requirePlan(draft.targets.length === choices.length && draft.schedules.length === (independent ? choices.length : 1));
  requirePlan(!original.partition && !original.dataPolicy && !original.scenarios?.some(row => row.keyFlow), "incompatible");
  requirePlan(stressKey(original.target) === stressKey(choices[0]!.target)
    && original.scenarios?.every(s => choices.some(row => stressKey(row.target) === stressKey(s.target))) !== false);
  requirePlan(limits.maxRps <= (original.maxRps ?? Infinity) && limits.maxVus <= (context.vuLimit ?? Infinity)
    && limits.iterations <= (original.termination.maxIterations ?? Infinity)
    && limits.seconds * 1000 <= (stressScheduleDurationMs(original) ?? Infinity), "traffic");
  const iterations = traffic(draft, limits);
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
  const calls = result.facts.every(fact => fact.calls === 1);
  return { stress: StressPlanSchema.parse(plan), iterations, ...(calls ? { requests: iterations } : {}) };
}

export function compilePlan(result: AiPlanResult, choices: StressChoice[], context: Context): CompiledPlan {
  requirePlan(result.facts.length === choices.length && new Set(choices.map(row => stressKey(row.target))).size === choices.length);
  requirePlan(result.facts.every((fact: PlanFact, i) => fact.ref === "T" + (i + 1)));
  if (context.workflow) return { workflow: compileWorkflow(result, choices, context.workflow) };
  requirePlan(context.plan);
  return compileStress(result, choices, context.plan, context);
}
