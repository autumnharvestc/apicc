import type { StressPlan } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";

/** Keep the target, data, lifecycle and safety limits of the source plan. */
export function toStressTrial(plan: StressPlan, indices?: readonly number[]): StressPlan {
  const source = plan.scenarios ?? [{ name: "", target: plan.target, weight: 1 }];
  const selected = new Set(indices ?? source.map((_, i) => i));
  const rows = source.filter((_, i) => selected.has(i)).map(({ name, target }) => ({ name, target, weight: 1 }));
  if (!rows.length || rows.length !== selected.size || (indices && rows.length !== indices.length))
    throw new Error("invalid-trial-selection");
  const trial: StressPlan = {
    ...plan, target: rows[0]!.target,
    load: { kind: "constant-vus", vus: 1 },
    maxVus: 1,
    termination: { maxIterations: rows.length },
    // A count-only budget may close immediately after scheduling, before async admission.
    gracefulStopMs: plan.gracefulStopMs || 30_000,
    warmupMs: 0, thinkTimeMs: 0, pacingMs: 0,
  };
  if (plan.scenarios?.[0]?.keyFlow) {
    if (rows.length !== plan.scenarios.length) throw new Error("invalid-trial-selection");
    const created = plan.scenarios.filter(s => s.keyFlow?.action === "publish").length;
    trial.maxVus = rows.length;
    trial.load = { kind: "constant-vus", vus: rows.length };
    trial.termination = {};
    trial.scenarios = plan.scenarios.map(row => ({ ...row, schedule: {
      load: { kind: "constant-vus", vus: 1 }, maxVus: 1, delayMs: 0,
      termination: { maxIterations: row.keyFlow?.action === "consume" ? created : 1 },
    } }));
  } else if (rows.length > 1) trial.scenarios = rows;
  else delete trial.scenarios;
  if (rows.every(row => row.target.kind === "workflow")) delete trial.dataAllocation;
  delete trial.thresholds;
  delete trial.stopPolicy;
  return StressPlanSchema.parse(trial);
}

/** Reconstruct an exact trial projection without confusing a partial run with a full run. */
export function matchesStressTrial(submitted: StressPlan, original: StressPlan) {
  const wire = (plan: StressPlan) => JSON.stringify(StressPlanSchema.parse(plan));
  if (original.scenarios?.[0]?.keyFlow) return wire(submitted) === wire(toStressTrial(original));
  const source = original.scenarios ?? [original];
  const indices = (submitted.scenarios ?? [submitted]).map(row =>
    source.findIndex(item => JSON.stringify(item.target) === JSON.stringify(row.target)));
  if (indices.includes(-1)) return false;
  const expected = toStressTrial(original, indices);
  if (wire(submitted) === wire(expected)) return true;
  // Before explicit selection, a trial kept all weights but launched only once.
  return !!original.scenarios && !original.scenarios[0]?.schedule && submitted.termination.maxIterations === 1
    && wire(submitted) === wire({ ...toStressTrial(original), scenarios: original.scenarios, termination: { maxIterations: 1 } });
}
