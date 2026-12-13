import type { StressPlan } from "@apicc/core";
import { StressPlanSchema } from "@apicc/core/schema";

/** Keep the target, data, lifecycle and safety limits of the source plan. */
export function toStressTrial(plan: StressPlan): StressPlan {
  const trial: StressPlan = {
    ...plan,
    load: { kind: "constant-vus", vus: 1 },
    maxVus: 1,
    termination: { maxIterations: 1 },
    // A one-iteration budget closes immediately after scheduling, before async admission.
    gracefulStopMs: plan.gracefulStopMs || 30_000,
    warmupMs: 0, thinkTimeMs: 0, pacingMs: 0,
  };
  delete trial.thresholds;
  delete trial.stopPolicy;
  return StressPlanSchema.parse(trial);
}
