import type { DeepReadonly } from "../assets/snapshot.js";
import type { StressTarget } from "./plan.js";

type Weights = readonly { readonly weight: number }[];
function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}
const cycles = new WeakMap<Weights, number[]>();

/** VU IDs are assigned once by the coordinator. The same allocation survives worker interleaving. */
export function stressVuOwner(counts: readonly number[], vuId: string): number {
  let ordinal = Number(vuId);
  if (!Number.isSafeInteger(ordinal) || ordinal < 1 || String(ordinal) !== vuId) throw new Error("Invalid stress VU ID");
  for (const [index, count] of counts.entries()) {
    if (ordinal <= count) return index;
    ordinal -= count;
  }
  throw new Error("Stress VU outside scenario capacity");
}

/** Smooth weighted round robin. One bounded cycle per immutable plan. The
 * coordinator and workers use the same global launch ID, even out of order. */
export function stressScenarioIndex(scenarios: Weights, iterationId: string, partition?: { readonly index: number; readonly count: number }): number {
  const ordinal = Number(iterationId);
  if (!Number.isSafeInteger(ordinal) || ordinal < 1 || String(ordinal) !== iterationId) throw new Error("Invalid stress iteration ID");
  let cycle = cycles.get(scenarios);
  if (!cycle) {
    if (scenarios.length < 2 || scenarios.length > 16 || scenarios.some(s => !Number.isInteger(s.weight) || s.weight < 1 || s.weight > 100))
      throw new Error("Invalid stress scenario weights");
    const divisor = scenarios.map(s => s.weight).reduce(gcd);
    const total = scenarios.reduce((sum, s) => sum + s.weight / divisor, 0);
    const credit = scenarios.map(() => 0);
    cycle = [];
    for (let slot = 0; slot < total; slot++) {
      let best = 0;
      for (const [i, scenario] of scenarios.entries()) {
        credit[i] = credit[i]! + scenario.weight / divisor;
        if (credit[i]! > credit[best]!) best = i;
      }
      credit[best] = credit[best]! - total;
      cycle.push(best);
    }
    cycles.set(scenarios, cycle);
  }
  // Reduce before multiplying to avoid overflow near MAX_SAFE_INTEGER.
  const slot = (ordinal - 1) % cycle.length;
  if (!partition) return cycle[slot]!;
  // A fixed stride alone pins each machine to one residue class when the
  // worker count and cycle length have common factors. Rotate lanes after
  // each such subcycle. Every host then covers the full mix even at different speeds.
  const a = gcd(cycle.length, partition.count);
  const lane = (partition.index + Math.floor(slot / (cycle.length / a))) % partition.count;
  return cycle[(slot * partition.count + lane) % cycle.length]!;
}

export function sameStressTarget(left: DeepReadonly<StressTarget>, right: DeepReadonly<StressTarget>): boolean {
  const canonical = (target: DeepReadonly<StressTarget>) =>
    JSON.stringify(target, (_, value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return canonical(left) === canonical(right);
}
