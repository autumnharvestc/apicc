import type { Workflow, WorkflowNode } from "@apitern/core";
import type { PlanFact, WorkflowDraft } from "../../../shared/ai/plan.js";
import type { StressChoice } from "../execution/stressTargets.js";

export type ProposedStep = WorkflowDraft["steps"][number];
export type WorkflowIssue = "terminal" | "reference" | "missing" | "cleanup" | "uncertain" | "existing";
export type OutputOption = { ref: string; name: string; required: boolean };
export type CheckedStep = {
  step: ProposedStep; choice?: StressChoice; fact?: PlanFact; retained?: WorkflowNode;
  options: OutputOption[]; issue?: WorkflowIssue;
};

// Transport references such as T1 are only meaningful in the outbound
// prompt. Use the same case name on the review canvas and the saved node.
export function nodeTitle(item: CheckedStep, all: CheckedStep[]) {
  if (item.retained?.label) return item.retained.label;
  const label = item.choice?.label;
  if (!label) return item.step.target;
  const short = label.split(" / ").slice(-2).join(" · ");
  if (!all.some(other => other !== item && other.choice?.label.split(" / ").slice(-2).join(" · ") === short))
    return short.slice(0, 100);
  return label.slice(0, 100);
}

export function existingRequests(flow: Workflow, choice: StressChoice) {
  const target = choice.target;
  return target.kind === "case" ? flow.nodes.filter(node => node.kind === "request"
    && node.apiId === target.apiId && node.caseId === target.caseId) : [];
}

type Writers = Map<string, string>;
function record(writers: Writers, fact: PlanFact, guarded: boolean) {
  // A non-disclosed extractor/script can shadow a previous value. It is never
  // sufficient proof of a usable upstream variable.
  if (fact.otherWrites) writers.forEach((_, name) => writers.set(name, ""));
  for (const output of fact.outputs) {
    const unique = fact.outputs.filter(o => o.name === output.name).length === 1;
    // A missing optional extraction clears the extraction layer, not an
    // underlying assigned variable of the same name. An exists() check may
    // otherwise pass with an older value. Require an unambiguous producer.
    const fallback = !output.required && (writers.has(output.name) || fact.otherWrites);
    writers.set(output.name, guarded || !unique || fallback ? "" : fact.ref);
  }
}

// A candidate writer survives a join only when it is the last effective writer
// on *every* path reaching that join. Unknown writes and recovered requests
// invalidate prior proof. No local graph or input values go to the provider.
function priorWriters(flow: Workflow, byNode: Map<string, PlanFact>) {
  const nodes = new Map(flow.nodes.map(n => [n.id, n]));
  const incoming = new Map(flow.nodes.map(n => [n.id, [] as string[]]));
  const outgoing = new Map(flow.nodes.map(n => [n.id, [] as string[]]));
  const ports = new Set<string>();
  if (nodes.size !== flow.nodes.length || new Set(flow.edges.map(e => e.id)).size !== flow.edges.length) return;
  for (const e of flow.edges) {
    const from = nodes.get(e.from);
    const key = JSON.stringify([e.from, e.port]);
    if (!from || !nodes.has(e.to) || (from.kind === "condition") !== !!e.port || ports.has(key)) return;
    ports.add(key);
    incoming.get(e.to)!.push(e.from);
    outgoing.get(e.from)!.push(e.to);
  }
  if (!flow.nodes.length) return new Map<string, string>();
  const queue = flow.nodes.filter(n => !incoming.get(n.id)?.length).map(n => n.id);
  if (queue.length !== 1) return;
  const pending = new Map([...incoming].map(([id, ids]) => [id, ids.length]));
  const state = new Map<string, Writers>();
  for (const id of queue) {
    const node = nodes.get(id)!;
    const predecessors = incoming.get(id)!.map(k => state.get(k)!);
    const writers = new Map(predecessors[0]);
    for (const prior of predecessors.slice(1)) {
      for (const name of new Set([...writers.keys(), ...prior.keys()])) {
        if (prior.get(name) !== writers.get(name)) writers.set(name, "");
      }
    }
    if (node.kind === "request") {
      const fact = byNode.get(node.id);
      if (fact) record(writers, fact, node.policy?.onError?.mode === "recover");
      else writers.forEach((_, name) => writers.set(name, ""));
    } else {
      const writes = node.kind === "assign" ? Object.keys(node.assignments)
        : node.kind === "parallel" ? node.branches.flatMap(b => Object.values(b.outputs))
        : "outputs" in node ? Object.values(node.outputs) : [];
      for (const name of writes) writers.set(name, "");
    }
    state.set(id, writers);
    for (const next of outgoing.get(id)!) {
      const left = pending.get(next)! - 1;
      pending.set(next, left);
      if (!left) queue.push(next);
    }
  }
  const tails = flow.nodes.filter(n => !outgoing.get(n.id)!.length);
  if (queue.length !== nodes.size || tails.length !== 1 || tails[0]!.kind === "condition") return;
  return state.get(tails[0]!.id);
}

export function workflowTerminalValid(flow: Workflow) {
  return priorWriters(flow, new Map()) !== undefined;
}

// Some models repeat a retained producer's own extraction in the incoming
// binding field. Ignore only a redundant declaration proven by the real graph,
// never infer an edge or change an extractor on behalf of the model.
function redundantFirstOutput(steps: ProposedStep[], fact: PlanFact, writers: Writers) {
  const first = steps[0]!;
  if (!fact.retained || fact.inputs.length || fact.blockedInput || fact.otherWrites ||
      first.certainty !== "supported" || first.source || first.input || first.when !== "always" ||
      first.equals || first.cleanup || !first.output || writers.get(first.output) !== fact.ref) return false;
  const declared = fact.outputs.filter(output => output.name === first.output);
  if (declared.length !== 1 || !declared[0]!.required) return false;
  const readers = steps.slice(1).filter(s => s.output === first.output || s.input === first.output);
  return readers.length > 0 && readers.every(s => s.source === fact.ref &&
    s.output === first.output && s.input === first.output);
}

export function inspectWorkflow(flow: Workflow, steps: ProposedStep[], facts: PlanFact[], choices: StressChoice[]) {
  const byNode = new Map<string, PlanFact>();
  const existing = choices.map((choice, i) => {
    const instances = existingRequests(flow, choice);
    if (instances.length === 1 && facts[i]) byNode.set(instances[0]!.id, facts[i]!);
    return instances;
  });
  const inherited = priorWriters(flow, byNode);
  const writers = inherited ?? new Map<string, string>();
  const seen = new Set<string>();
  const items: CheckedStep[] = [];
  let added = 0;
  for (const [i, step] of steps.entries()) {
    const index = facts.findIndex(f => f.ref === step.target);
    const fact = facts[index], choice = choices[index], matches = existing[index];
    const item: CheckedStep = { step, choice, fact, options: [], retained: matches?.[0] };
    items.push(item);
    if (!fact || choice?.target.kind !== "case" || !matches || seen.has(step.target)) {
      item.issue = "reference";
      continue;
    }
    seen.add(step.target);
    if (matches.length || fact.retained) {
      if (i === 0 && matches.length === 1 && redundantFirstOutput(steps, fact, writers)) item.step = { ...step, output: "" };
      if (matches.length !== 1 || added || step.input || step.source || item.step.output || step.when !== "always" || step.equals || step.cleanup)
        item.issue = "existing";
      else if (step.certainty !== "supported") item.issue = "uncertain";
      continue;
    }
    added++;
    const input = fact.inputs[0];
    const knownName = input && facts.some(f => f !== fact && f.outputs.some(o => o.name === input));
    const guarded = step.when !== "always";
    if (input && !fact.blockedInput && fact.inputs.length === 1) {
      for (const [name, ref] of writers) {
        if (!ref || (name !== input && (knownName || writers.has(input)))) continue;
        const descriptor = facts.find(f => f.ref === ref)?.outputs.find(o => o.name === name);
        if (descriptor) item.options.push({ ref, name, required: descriptor.required });
      }
    }
    const selected = item.options.find(o => o.ref === step.source && o.name === step.output);
    if (step.cleanup && i !== steps.length - 1) item.issue = "cleanup";
    else if (fact.blockedInput || fact.inputs.length > 1 || (input
      ? !selected || step.input !== input || (!guarded && !selected.required) || ((step.when === "equals") !== !!step.equals)
      : !!(step.source || step.output || step.input || guarded || step.equals))) item.issue = "missing";
    else if (step.certainty !== "supported") item.issue = "uncertain";
    if (step.source && step.input && step.output !== step.input) writers.set(step.input, "");
    record(writers, fact, guarded || !!item.issue);
  }
  const issue: WorkflowIssue | undefined = !inherited ? "terminal"
    : steps.length !== choices.length || facts.length !== choices.length ? "reference"
    : items.find(item => item.issue)?.issue ?? (!added ? "existing" : undefined);
  return { items, issue };
}
