import { createHash } from "node:crypto";
import {
  assertStressTargetAllowed, compileStressPlan, createProjectSnapshot, getEffectiveCaseRequest, normalizeStressOrigin,
  resolveExecutionEnvironment, StressKeyConfigurationError, StressSafetyError, WorkflowPlanError, type ContractProject, type StressPlan,
} from "@apitern/core";
import type { StressPreflightResult } from "../shared/types.js";

type Failure = Extract<StressPreflightResult, { ok: false }>;
const workflowReasons = new Map<string, Failure["reason"]>([
  ["environment-reference", "environment"], ["workflow-draft", "draft"], ["empty-workflow", "empty"],
  ["request-reference", "target"], ["case-reference", "target"], ["dataset-reference", "dataset"],
  ["input-mapping", "inputs"], ["input-required", "inputs"], ["output-mapping", "inputs"],
]);

// Compiler messages can contain a complete URL, input values or schema fragments.
function failure(error: unknown): Failure {
  if (error instanceof StressKeyConfigurationError) return {
    ok: false, reason: error.reason, scenario: error.scenario, variable: error.variable,
  };
  if (error instanceof WorkflowPlanError) {
    return { ok: false, reason: workflowReasons.get(error.code) ?? "workflow",
      ...(error.workflowId && { workflowId: error.workflowId }), ...(error.nodeId && { nodeId: error.nodeId }) };
  }
  if (error instanceof StressSafetyError && error.code === "invalid_target_origin") return { ok: false, reason: "address" };
  const message = error instanceof Error ? error.message : "";
  if (/^Stress data allocation/.test(message)) return { ok: false, reason: "allocation" };
  if (/^Stress case target/.test(message)) return { ok: false, reason: "target" };
  if (/^Stress scenarios require HTTP/.test(message)) return { ok: false, reason: "protocol" };
  if (/^Stress target denied/.test(message)) return { ok: false, reason: "denied" };
  if (/^Stress request concurrency/.test(message)) return { ok: false, reason: "concurrency" };
  if (/^Stress maxRps/.test(message)) return { ok: false, reason: "rate" };
  if (/^(Lifecycle|Workflow run overrides|(?:Missing |Unknown )?workflow input)/i.test(message)) return { ok: false, reason: "inputs" };
  return { ok: false, reason: "invalid" };
}

export function fixedTargets(snapshot: ReturnType<typeof createProjectSnapshot>, compiled: ReturnType<typeof compileStressPlan>) {
  const origins = new Set<string>();
  let dynamic = false;
  for (const target of compiled.targets) for (const selection of target.requests) {
    const request = getEffectiveCaseRequest(selection.asset, selection.testCase);
    const base = request.baseUrl || resolveExecutionEnvironment(snapshot.project, selection.collectionId, compiled.plan.environmentId).baseUrl || "";
    if (base.includes("{{")) dynamic = true;
    else origins.add(normalizeStressOrigin(base));
  }
  return { origins: [...origins], dynamic };
}

export function authorizeFixedOrigins(origins: string[], policy: ContractProject["stressPolicy"], confirmedTargetOrigins: string[]) {
  // Authorize the whole static closure before opening sessions. Actual requests still pass through the gate.
  for (const url of origins) assertStressTargetAllowed({ url, policy, confirmedTargetOrigins, concurrency: 1 });
}

// No runtime host, credentials, dataset reads, script evaluation or transport.
export function preflightStressPlan(project: ContractProject, plan: StressPlan, revision: string): StressPreflightResult {
  try {
    const snapshot = createProjectSnapshot(project);
    if (plan.environmentId && !snapshot.project.environments.some(env => env.id === plan.environmentId)) {
      return { ok: false, reason: "environment" };
    }
    const compiled = compileStressPlan(snapshot, plan);
    for (const target of compiled.targets) for (const selection of target.requests) {
      const driver = selection.testCase.dataDriver;
      if (driver && "kind" in driver && snapshot.project.datasets?.filter(item => item.id === driver.datasetId).length !== 1) {
        return { ok: false, reason: "dataset" };
      }
    }
    // Persistent approval writes trustedOrigins. Only that permission may change while confirming a run.
    const definitionKey = createHash("sha256").update(JSON.stringify({
      ...snapshot.project, stressPolicy: { deniedOrigins: [], ...snapshot.project.stressPolicy, trustedOrigins: [] },
    })).digest("hex");
    return { ok: true, revision, definitionKey, maxVus: compiled.schedule.maxVus, ...compiled.schedule.effective, ...fixedTargets(snapshot, compiled) };
  } catch (error) {
    return failure(error);
  }
}
