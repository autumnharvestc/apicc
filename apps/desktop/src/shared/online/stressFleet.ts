import type { ContractProject, StressPlan } from "@apicc/core";
import { StressPlanSchema } from "@apicc/core/schema";
import { resolveStressExecutionConfig, type ProjectExecutionAgents } from "@apicc/execution/contract";

export type FleetLimits = { concurrency: number; rps: number };
/** Order is fixed by the confirmation, never by claim order. */
export function partitionStress(plan: StressPlan, id: string, count: number, caps: FleetLimits): StressPlan[] {
  if (!Number.isInteger(count) || count < 2 || count > 8 || plan.partition || plan.scenarios?.some(s => s.schedule) || plan.load.kind !== "constant-vus"
    || plan.lifecycle?.setup || plan.lifecycle?.teardown || plan.stopPolicy || plan.thresholds?.minRps !== undefined
    || plan.load.vus < count || plan.maxVus < count || (plan.termination.maxIterations ?? count) < count
    || !Number.isSafeInteger(caps.concurrency) || caps.concurrency < count || !Number.isFinite(caps.rps) || Math.floor(plan.maxRps ?? caps.rps) < count
    || (plan.maxRequestConcurrency ?? caps.concurrency) > caps.concurrency || (plan.maxRps ?? caps.rps) > caps.rps)
    throw new Error("fleet-incompatible");
  const users = plan.load.vus;
  return Array.from({length: count}, (_, index) => {
    const part = (total: number) => Math.floor(total / count) + Number(index < total % count);
    return StressPlanSchema.parse({ ...plan, partition:{id, count, index}, maxVus: part(plan.maxVus),
      load: {kind: "constant-vus", vus: part(users)}, maxRequestConcurrency: part(plan.maxRequestConcurrency ?? caps.concurrency),
      maxRps: part(Math.floor(plan.maxRps ?? caps.rps)),
      termination: { ...plan.termination, ...(plan.termination.maxIterations ? {maxIterations: part(plan.termination.maxIterations)} : {}) } });
  });
}
export function prepareFleet(project: ContractProject, agents: ProjectExecutionAgents, ids: string[], plan: StressPlan, id: string, workers: number) {
  if (new Set(ids).size !== ids.length) throw new Error("fleet-incompatible");
  const selected = ids.map(key => {
    const agent = agents.agents.find(item => item.id === key);
    if (!agent || agent.availability !== "available" || agent.configuration.status !== "applied"
      || !agent.runtime?.capabilities.includes("task:stress") || !agent.runtime.capabilities.includes("stress:local-workers-v1"))
      throw new Error("stress-agent-unavailable");
    return agent;
  });
  const defaults = plan.maxVus * Math.max(...(plan.scenarios ?? [plan]).map(({target}) => {
    const workflow = target.kind === "workflow" && project.workflows.find(flow=>flow.id === target.workflowId);
    return workflow && workflow.executionVersion === 2 ? workflow.limits.maxConcurrency : 1;
  }));
  const concurrency = Math.min(1000, project.stressPolicy.maxConcurrency ?? 1000, ...selected.map(item => item.policy.maxStressRequestConcurrency));
  const rps = Math.min(project.stressPolicy.maxRps ?? Infinity, ...selected.map(item => item.policy.maxStressRps));
  if (plan.maxVus > Math.min(...selected.map(item=>item.policy.maxStressVus))) throw new Error("stress-capacity-exceeded");
  const parts = partitionStress(plan, id, ids.length, {
    concurrency: plan.maxRequestConcurrency ? concurrency : Math.min(concurrency, defaults),
    rps
  });
  parts.forEach((part, i) => {
    const agent = selected[i]!;
    resolveStressExecutionConfig(part, { workerCount: workers }, { ...agent.stressConfiguration, policy: agent.policy });
  });
  return parts;
}
/** Bind the preview to the actual split, runtime sessions and administrative versions. */
export function fleetApproval(view: ProjectExecutionAgents, ids: string[], parts: StressPlan[], workers: number): string {
  return JSON.stringify([view.policyVersion, workers, ids.map((id,i)=>{
    const a=view.agents.find(item=>item.id===id), p=parts[i]!;
    return [id,a?.runtime?.sessionId,a?.configuration.appliedConfigVersion,a?.policyVersion,
      p.load,p.maxVus,p.maxRequestConcurrency,p.maxRps,p.termination];
  })]);
}
/** A pass uploaded before cancellation is not the terminal result of the job. */
export function fleetPassed(
  job: { cancelState: string; summary?: Record<string, unknown> },
  report: { executionFact?: string; verdict: string },
) {
  return job.cancelState === "none" && job.summary?.verdict === "passed" && job.summary.evidenceComplete === true
    && report.executionFact === "started" && report.verdict === "passed";
}
export interface FleetMeasurement {
  index: number; requests: number; failed: number; completed: number; passed: boolean; start: number; end: number;
}
/** Wall clocks may be skewed. No synthetic combined rate or averaged P95. */
export function aggregateFleet(expected: number, rows: readonly FleetMeasurement[]) {
  const complete = expected >= 2 && rows.length === expected && new Set(rows.map(r => r.index)).size === expected
    && rows.every(r => Number.isInteger(r.index) && r.index >= 0 && r.index < expected && r.end >= r.start);
  const first = Math.min(...rows.map(r => r.start)), last = Math.max(...rows.map(r=>r.start));
  const overlap = complete && Math.min(...rows.map(r=>r.end)) > last;
  const sum = (field:"requests"|"failed"|"completed") => rows.reduce((total, item)=>total+item[field],0);
  return { state: !complete || !overlap ? "incomplete" : rows.every(r=>r.passed) ? "passed" : "failed",
    requests: sum("requests"), failed: sum("failed"), completed: sum("completed"), spread: rows.length ? last-first : null, overlap };
}
