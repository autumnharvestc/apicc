import { createHash } from "node:crypto";
import type { CompiledStressPlan, StressReportV2 } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";

type Plan = CompiledStressPlan["plan"];

// Compare wire values, including nested workflow input keys, independently of
// object insertion order and absent optional fields after JSON transport.
function canonical(plan: Plan): string {
  return JSON.stringify(plan, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

function fixedFields(value: Plan) {
  const plan = StressPlanSchema.parse(value);
  if (plan.target.kind === "workflow") delete plan.target.inputs;
  for (const step of Object.values(plan.lifecycle ?? {})) if (step) delete step.inputs;
  for (const [i, scenario] of (plan.scenarios ?? []).entries()) {
    scenario.name = String(i);
    if (scenario.target.kind === "workflow") delete scenario.target.inputs;
  }
  return canonical(plan);
}

/** Bind both complete plans after final worker marker union. This fingerprint
 * identifies a projection, not an authorization or a substitute for job identity. */
export function stressPlanProjectionDigest(plan: Plan, result: StressReportV2): string | undefined {
  const original = canonical(plan), projected = canonical(result.plan);
  if (original === projected) return undefined;
  if (fixedFields(plan) !== fixedFields(result.plan)) throw new Error("fixed-input-mismatch");
  return createHash("sha256").update("apicc-stress-plan-projection-v1\0")
    .update(result.runId).update("\0").update(original).update("\0").update(projected).digest("hex");
}
