import type { StressPlan } from "@apitern/core";
import { stressScheduleDurationMs } from "@apitern/core/schema";
import { StressDraftSchema, type PlanLimits, type StressDraft } from "../../../shared/ai/plan.js";
import { copy } from "../execution/scenarioLoad.js";

export type ProposedSchedule = StressDraft["schedules"][number];
export type LimitField = keyof PlanLimits;
export type LoadProblem = "partition" | "phased" | "policy" | "mapped";

export function unavailableLoad(plan: StressPlan): LoadProblem | undefined {
  if (plan.partition) return "partition";
  if (plan.scenarios?.some(s => s.keyFlow)) return "phased";
  if (plan.dataPolicy) return "policy";
  if ([plan.lifecycle?.setup, plan.lifecycle?.vuSetup].some(step => Object.keys(step?.outputs ?? {}).length)) return "mapped";
}

export function iterationLimit(plan: StressPlan) {
  const lanes = plan.scenarios?.flatMap(row => row.schedule ? [row.schedule] : []) ?? [];
  if (!lanes.length) return plan.termination.maxIterations;
  if (lanes.some(lane => !lane.termination.maxIterations)) return undefined;
  return lanes.reduce((n, lane) => n + lane.termination.maxIterations!, 0);
}

export function ceiling(plan: StressPlan, vuLimit = 1000): PlanLimits {
  return {
    maxRps: Math.min(plan.maxRps ?? Infinity, 100000),
    maxVus: Math.min(vuLimit, 1000),
    seconds: Math.min(604800, Math.floor((stressScheduleDurationMs(plan) ?? Infinity) / 1000)),
    iterations: Math.min(100000000, iterationLimit(plan) ?? Infinity),
  };
}
export function exceededLimit(limits: PlanLimits, max: PlanLimits) {
  return (Object.keys(max) as LimitField[]).find(k => limits[k] > max[k]);
}

export type LoadPoint = [seconds: number, rate: number];
// AI schedules and the manual mix tool use the same half-open window as
// arrivalPolicy. A slot is due at area N+0.5. Equality at the end counts only
// if the threshold was reached before a trailing zero-rate plateau.
export function plannedSlots(slots: number, plateau = false) {
  return Math.max(0, plateau ? Math.round(slots) : Math.ceil(slots - .5));
}
// Round cumulative shares so the displayed estimates always add up, even
// when a short test has fewer slots than scenarios. This is not a reservation.
export function estimatedShares(total: number, targets: readonly { weight: number }[]) {
  const weight = targets.reduce((sum, row) => sum + Number(row.weight), 0);
  if (!Number.isFinite(total) || !(weight > 0)) return [];
  let seen = 0, assigned = 0;
  return targets.map(row => {
    seen += Number(row.weight);
    const end = Math.round(total * seen / weight);
    const share = end - assigned;
    assigned = end;
    return share;
  });
}
function measure(schedule: ProposedSchedule) {
  let end = schedule.delaySeconds, previous = schedule.startRate, slots = 0, peak = previous;
  let plateau = false;
  const points: LoadPoint[] = [[end, previous]];
  for (const stage of schedule.stages) {
    plateau = previous === 0 && stage.rate === 0;
    slots += (previous + stage.rate) / 2 * (stage.seconds * 1000) / 1000;
    previous = stage.rate;
    peak = Math.max(peak, previous);
    end += stage.seconds;
    points.push([end, previous]);
  }
  const due = plannedSlots(slots, plateau);
  return { points, end, peak, slots, iterations: Math.min(due, schedule.iterations),
    capped: due > schedule.iterations };
}
type LanePreview = ReturnType<typeof measure>;

// Each delay is a real discontinuity. At a shared boundary use the left and
// right limits separately so an ending lane and a starting lane never overlap.
function combined(lanes: LanePreview[]) {
  const times = [...new Set(lanes.flatMap(l => l.points.map(p => p[0])))].sort((a, b) => a - b);
  const line: LoadPoint[] = [];
  for (const t of times) {
    const side = (left: boolean) => lanes.reduce((n, lane) => {
      const i = lane.points.findIndex(([x]) => left ? x >= t : x > t);
      if (i < 1) return n;
      const [a, from] = lane.points[i - 1]!, [b, to] = lane.points[i]!;
      return n + (from + (to - from) * ((t - a) / (b - a)));
    }, 0);
    const before = side(true), after = side(false);
    if (t !== 0) line.push([t, before]);
    if (t === 0 || (before !== after && t !== times.at(-1))) line.push([t, after]);
  }
  return line;
}
export type TrafficIssue = {
  field: "peak" | LimitField | "empty" | "invalid" | "weight" | "delay" | "layout";
  lane?: number; stage?: number; actual?: number; allowed?: number;
};
interface Metrics {
  lanes: LanePreview[];
  line: LoadPoint[];
  concurrentPeak: number;
  conservativePeak: number;
  seconds: number;
  vus: number;
  cap: number;
  iterations: number;
}
export interface TrafficReview { metrics?: Metrics; issues: TrafficIssue[] }

export function reviewTraffic(input: StressDraft, limits: PlanLimits): TrafficReview {
  const parsed = StressDraftSchema.safeParse(input);
  if (!parsed.success) {
    // During a number edit Vue may hold an empty string. Never retain a stale
    // estimate or convert an unfinished field into zero.
    return { issues: parsed.error.issues.map(({ path }) => ({
      field: path[0] === "targets" ? "weight" : "invalid",
      lane: typeof path[1] === "number" ? path[1] : undefined,
      stage: typeof path[3] === "number" ? path[3] : undefined,
    })) };
  }
  const draft = parsed.data, independent = draft.mode === "independent";
  if (draft.schedules.length !== (independent ? draft.targets.length : 1)
    || (independent && draft.targets.some(item => item.weight !== 1))) return { issues: [{ field: "layout" }] };
  if (!independent && draft.schedules[0]!.delaySeconds) return { issues: [{ field: "delay" }] };
  const lanes = draft.schedules.map(measure);
  if (lanes.some(l => !Number.isFinite(l.slots) || !Number.isSafeInteger(l.end))) return { issues: [{ field: "invalid" }] };
  const vus = draft.schedules.reduce((sum, s) => sum + s.maxVus, 0);
  const cap = draft.schedules.reduce((sum, s) => sum + s.iterations, 0);
  const conservativePeak = lanes.reduce((sum, l) => sum + l.peak, 0);
  const seconds = Math.max(...lanes.map(l => l.end));
  const iterations = lanes.reduce((sum, l) => sum + l.iterations, 0);
  const line = combined(lanes);
  const concurrentPeak = Math.max(...line.map(p => p[1]));
  if (![conservativePeak, concurrentPeak].every(Number.isFinite)) return { issues: [{ field: "invalid" }] };
  const issues: TrafficIssue[] = [];
  for (const [lane, l] of lanes.entries()) {
    if (l.slots < 1) issues.push({ field: "empty", lane });
    if (l.end > limits.seconds) issues.push({ field: "seconds", actual: l.end, allowed: limits.seconds, lane });
  }
  const max = (field: TrafficIssue["field"], actual: number, allowed: number) => {
    if (actual > allowed) issues.push({ field, actual, allowed });
  };
  max("maxRps", draft.maxRps, limits.maxRps);
  max("peak", conservativePeak, draft.maxRps);
  max("maxVus", vus, limits.maxVus);
  max("iterations", cap, limits.iterations);
  return { metrics: { lanes, line, conservativePeak, concurrentPeak, seconds, vus, cap, iterations }, issues };
}

export function convertedLoad(input: StressDraft): StressDraft {
  const next = copy(input);
  if (input.mode === "independent") {
    next.mode = "weighted";
    next.schedules = [{ ...next.schedules[0]!, delaySeconds: 0 }];
    return next;
  }
  const shared = input.schedules[0]!;
  const sum = input.targets.reduce((n, item) => n + item.weight, 0);
  // Preserve capacity and iteration caps where possible. If a single global
  // slot cannot cover every lane, keep the conversion visibly over limit.
  function distribute(total: number) {
    const n = input.targets.length, rest = Math.max(0, total - n);
    let taken = 0, weight = 0;
    return input.targets.map(row => {
      weight += row.weight;
      const upto = Math.round(weight * rest / sum);
      const share = 1 + upto - taken;
      taken = upto;
      return share;
    });
  }
  const vus = distribute(shared.maxVus), iterations = distribute(shared.iterations);
  next.mode = "independent";
  next.schedules = input.targets.map(({ weight }, i) => ({
    startRate: shared.startRate * weight / sum, maxVus: vus[i]!, iterations: iterations[i]!, delaySeconds: 0,
    stages: shared.stages.map(stage => ({ ...stage, rate: stage.rate * weight / sum })),
  }));
  next.targets.forEach(t => { t.weight = 1; });
  return next;
}
