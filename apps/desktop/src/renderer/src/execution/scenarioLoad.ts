import type { StressLoad, StressPlan, StressTarget } from "@apicc/core";
import { stressKey, type StressChoice } from "./stressTargets.js";

export type Scenario = NonNullable<StressPlan["scenarios"]>[number];
export type Schedule = NonNullable<Scenario["schedule"]>;
export type Lane = Scenario & { schedule: Schedule };
export const color = (i: number) =>
  ["#1969f6", "#00af9b", "#8044eb", "#ec8709"][i] ?? `hsl(${(i * 137 + 63) % 360} 65% 47%)`;
export const independent = (plan: StressPlan) => !!plan.scenarios?.[0]?.schedule;
export const arrival = (load: StressLoad) =>
  load.kind === "constant-arrival" || (load.kind === "stages" && load.executor === "arrival");
export const duration = (s: Pick<Schedule, "load" | "termination">) =>
  s.load.kind === "stages"
    ? s.load.stages.reduce((sum, stage) => sum + Number(stage.durationMs), 0)
    : s.termination.durationMs;
export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export function targetName(target: StressTarget, choices?: readonly StressChoice[]) {
  const label = choices?.find((c) => stressKey(c.target) === stressKey(target))?.label;
  return (
    label?.replace(/^(?:工作流|场景|Workflow|Scenario)\s*·\s*/i, "") ||
    (target.kind === "case" ? target.caseId : target.workflowId)
  );
}
export function rowsOf(plan: StressPlan, choices?: readonly StressChoice[]): Scenario[] {
  return plan.scenarios ?? [{ name: targetName(plan.target, choices), weight: 1, target: plan.target }];
}
export function durationLabel(ms: number | undefined, en: boolean) {
  if (ms == null) return "—";
  if (ms === 0) return en ? "0 s" : "0 秒";
  if (ms % 60000 === 0) return ms / 60000 + (en ? " min" : " 分钟");
  return ms / 1000 + (en ? " s" : " 秒");
}
export function loadLabel(load: StressLoad, en: boolean) {
  const unit = arrival(load) ? (en ? " iter/s" : " 次迭代/秒") : " VU";
  if (load.kind === "constant-arrival") return load.rate + unit;
  if (load.kind === "constant-vus") return (en ? "Fixed " : "固定 ") + load.vus + unit;
  const points = [load.startTarget, ...load.stages.map((s) => s.target)];
  return points.every((n, i) => !i || n >= points[i - 1]!)
    ? load.startTarget + " → " + points.at(-1) + unit
    : (en ? "Peak " : "峰值 ") + Math.max(...points) + unit;
}
export function endLabel(s: Pick<Schedule, "load" | "termination">, en: boolean, delay = 0) {
  const ms = duration(s),
    n = s.termination.maxIterations;
  return [ms != null ? durationLabel(ms + delay, en) : "", n ? n + (en ? " iterations" : " 次") : ""]
    .filter(Boolean)
    .join(en ? " or " : " 或 ");
}
export function setLanes(plan: StressPlan, lanes: Lane[]) {
  const cap = lanes.reduce((sum, row) => sum + row.schedule.maxVus, 0);
  const end = lanes.map((s) => (duration(s.schedule) == null ? null : s.schedule.delayMs + duration(s.schedule)!));
  plan.scenarios = lanes;
  plan.target = lanes[0]!.target;
  plan.maxVus = cap;
  plan.load = { kind: "constant-vus", vus: cap };
  plan.termination = end.includes(null) ? {} : { durationMs: Math.max(...(end as number[])) };
  delete plan.dataPolicy;
}
export function modeChange(plan: StressPlan, choices?: StressChoice[]) {
  const result = copy(plan);
  if (independent(result)) {
    const first = result.scenarios![0]!.schedule!;
    result.load = first.load;
    result.termination = first.termination;
    result.maxVus = first.maxVus;
    result.scenarios!.forEach((row) => {
      delete row.schedule;
    });
    if (result.scenarios!.length === 1) delete result.scenarios;
  } else {
    const lanes = rowsOf(result, choices).map((row, i) => ({
      ...row,
      name: row.name.trim().slice(0, 80).trim(),
      weight: 1,
      schedule:
        i === 0
          ? { load: result.load, maxVus: result.maxVus, termination: result.termination, delayMs: 0 }
          : defaultSchedule(result),
    }));
    setLanes(result, lanes);
  }
  return result;
}
export function defaultSchedule(plan: StressPlan): Schedule {
  return {
    load: { kind: "constant-vus", vus: 1 },
    delayMs: 0,
    maxVus: 1,
    termination: duration(plan) ? { durationMs: duration(plan) } : { maxIterations: 1 },
  };
}
export function vertices(s: Schedule): [number, number][] {
  const { load, delayMs } = s;
  if (load.kind === "stages") {
    let t = delayMs;
    return [
      [delayMs, load.startTarget],
      ...load.stages.map((stage) => [(t += Number(stage.durationMs)), Number(stage.target)] as [number, number]),
    ];
  }
  const level = load.kind === "constant-vus" ? load.vus : load.rate;
  return [
    [delayMs, level],
    [delayMs + (duration(s) ?? 0), level],
  ];
}
// Sweep integer transitions, rounding each lane like the scheduler. Rising VUs enter
// at a crossing, falling VUs leave just after. End times are exclusive.
function peakVus(lines: [number, number][][]) {
  const events = new Map<number, { at: number; after: number }>();
  function add(t: number, at: number, after = 0) {
    const event = events.get(t) ?? { at: 0, after: 0 };
    event.at += at;
    event.after += after;
    events.set(t, event);
  }
  for (const line of lines) {
    add(line[0]![0], line[0]![1]);
    for (let i = 1; i < line.length; i++) {
      const [a, from] = line[i - 1]!,
        [b, to] = line[i]!;
      const n = Math.abs(to - from);
      if (!Number.isInteger(n) || n > 1000) return null;
      for (let k = 0; k < n; k++) {
        if (to > from) add(a + ((b - a) * (k + 1)) / n, 1);
        else add(a + ((b - a) * k) / n, 0, -1);
      }
    }
    const [end, final] = line.at(-1)!;
    add(end, -final);
  }
  let level = 0,
    peak = 0;
  for (const [, event] of [...events].sort(([a], [b]) => a - b)) {
    level += event.at;
    peak = Math.max(peak, level);
    level += event.after;
  }
  return peak;
}
// Sample both sides of each start/end event. End-exclusive lanes must not overlap an adjacent launch.
export function projectedPeak(schedules: Schedule[], rate: boolean) {
  const lines = schedules.filter((s) => arrival(s.load) === rate).map(vertices);
  if (!lines.length) return 0;
  if (lines.some((line) => line[0]![0] === line.at(-1)![0])) return null;
  if (!rate) return peakVus(lines);
  let peak = 0;
  for (const line of lines)
    for (const [time] of line)
      for (const before of [false, true]) {
        let level = 0;
        for (const path of lines) {
          const i = path.findIndex(([x]) => (before ? x >= time : x > time));
          if (i < 1) continue;
          const [a, from] = path[i - 1]!,
            [b, to] = path[i]!;
          level += from + ((to - from) * (time - a)) / (b - a);
        }
        peak = Math.max(peak, level);
      }
  return Number(peak.toFixed(6));
}
