import type { StressFinishContext, StressStopReason } from "./execution.js";
import { stressScheduleDurationMs, type StressSchedule, type StressKeyFlow } from "./plan.js";
import type { ArrivalPolicy, ArrivalSegment } from "./arrivalPolicy.js";
import { createStressActivity } from "./activity.js";

export function segments({ load, durationMs }: Pick<StressSchedule, "load" | "durationMs">): ArrivalSegment[] {
  if (load.kind !== "stages") {
    const target = load.kind === "constant-vus" ? load.vus : load.rate;
    return [{ id: null, start: 0, end: durationMs ?? Infinity, from: target, to: target, area: 0 }];
  }
  let start = 0, from = load.startTarget, area = 0;
  return load.stages.map(stage => {
    const value = { id: stage.id, start, end: start + stage.durationMs, from, to: stage.target, area };
    area += (from + stage.target) / 2 * stage.durationMs / 1000;
    from = stage.target;
    start += stage.durationMs;
    return value;
  });
}

interface Session { busy: boolean; readyAt: number }
export interface LoadWindow<Vu extends Session> {
  keyFlow?: Readonly<StressKeyFlow>;
  poolEmpty?: boolean;
  vus: Vu[];
  begin: number;
  delay: number;
  end: number;
  duration: number;
  parts: ArrivalSegment[];
  arrival: boolean;
  slot: number;
  budget: number;
  dropped: number;
  active: number;
  opened: boolean;
  activity?: ReturnType<typeof createStressActivity>;
  stop?: { at: number; reason: StressStopReason };
}

/** One window for a legacy plan. Independent windows own disjoint VUs and slot cursors. */
export function loadWindows<Vu extends Session>(schedule: StressSchedule, vus: Vu[], origin: number, warmup: boolean): LoadWindow<Vu>[] {
  let first = 0;
  return (schedule.scenarioSchedules ?? [undefined]).map((scenario, index) => {
    const count = scenario?.maxVus ?? schedule.maxVus;
    const pool = vus.slice(first, first + count);
    first += count;
    const load = scenario?.load ?? schedule.load;
    const duration = warmup ? schedule.warmupMs : (scenario ? stressScheduleDurationMs(scenario) : schedule.durationMs) ?? Infinity;
    const parts = segments({ load, durationMs: duration });
    const initial = parts[0]!.from;
    const arrival = load.kind === "constant-arrival" || (load.kind === "stages" && load.executor === "arrival");
    // A delayed target must never receive warmup traffic before its intended launch.
    const delay = warmup && scenario?.delayMs ? duration : scenario?.delayMs ?? 0;
    const begin = origin + delay;
    return {
      keyFlow: schedule.keyFlows?.[index], vus: pool, begin, delay, duration, end: warmup ? origin + duration : begin + duration,
      parts: warmup ? [{ id: null, start: 0, end: duration, from: initial, to: initial, area: 0 }] : parts,
      arrival, slot: 0, dropped: 0, active: 0, opened: false,
      budget: warmup ? Infinity : (scenario ? scenario.termination.maxIterations : schedule.maxIterations) ?? Infinity,
      ...(scenario && !warmup && { activity: createStressActivity(0, false, true) }),
    };
  });
}

/** Advance once, without waiting or enqueuing missed slots. The coordinator sleeps until the earliest wake. */
export function advanceLoadWindow<Vu extends Session>(window: LoadWindow<Vu>, current: number, policy: ArrivalPolicy,
  launch: (vu: Vu, dueMs: number, stageId: string | null, expiresAt?: number) => boolean | "blocked" | "expired" | "slot-expired",
  drop: (count: number, stageId: string | null, saturated: boolean) => void): number | null {
  const { begin, duration, end, parts, vus } = window;
  // A delayed scenario has an empty warmup window. A late wake must not
  // advance its arrival integral past that empty interval.
  if (end <= begin) return end;
  if (current < begin) return begin;
  window.opened = true;
  const elapsed = current - begin;
  if (window.arrival) {
    const decision = policy({ parts, elapsedMs: Math.min(elapsed, duration), durationMs: duration, cursor: window.slot, budget: window.budget });
    window.budget -= decision.cursor - window.slot;
    window.slot = decision.cursor;
    for (const group of decision.dropped) drop(group.count, group.stageId, false);
    if (decision.current) {
      const { dueMs, stageId } = decision.current;
      const vu = vus.find(v => !v.busy && v.readyAt <= current);
      if (!vu) drop(1, stageId, true);
      else {
        const launched = launch(vu, begin + dueMs, stageId, begin + decision.nextWakeMs);
        if (launched === "blocked") drop(1, stageId, true);
        if (launched === "slot-expired") {
          // The next slot or stage already owns the clock. Leave its cursor untouched.
          drop(1, stageId, false);
          return begin + decision.nextWakeMs;
        }
        if (launched === "expired") {
          // Dispatch itself crossed the deadline. Consume the current slot and the
          // remaining integral in one bounded decision without replaying stale work.
          drop(1, stageId, false);
          const tail = policy({ parts, elapsedMs: duration, durationMs: duration, cursor: window.slot, budget: window.budget });
          for (const group of tail.dropped) drop(group.count, group.stageId, false);
          return null;
        }
        if (!launched) return null;
      }
    }
    return Math.min(end, begin + decision.nextWakeMs);
  }
  if (current >= end) return end;
  const segment = parts.find(s => elapsed < s.end) ?? parts.at(-1)!;
  const fraction = segment.to === segment.from ? 0 : Math.max(0, Math.min(1, (elapsed - segment.start) / (segment.end - segment.start)));
  const target = Math.floor(segment.from + (segment.to - segment.from) * fraction);
  let next = Math.min(end, begin + segment.end);
  for (let i = 0; i < Math.min(target, vus.length) && window.budget > 0; i++) {
    const vu = vus[i]!;
    if (vu.busy) continue;
    if (vu.readyAt > current) next = Math.min(next, vu.readyAt);
    else {
      const launched = launch(vu, current, segment.id);
      if (launched === "blocked") break;
      if (launched !== true) return null;
      window.budget--;
    }
  }
  if (segment.from !== segment.to) {
    const slope = (segment.to - segment.from) / (segment.end - segment.start);
    const crossing = slope > 0 ? segment.start + (target + 1 - segment.from) / slope : segment.start + (segment.from - target + 1) / -slope;
    next = Math.min(next, begin + Math.max(elapsed + .001, crossing));
  }
  return next;
}

/** Per-scenario launch history excludes drain. Slots with no starts may still have busy VUs. */
export function scenarioWindows<Vu extends Session>(schedule: StressSchedule, measured: LoadWindow<Vu>[] | undefined,
  stopReason: StressStopReason): StressFinishContext["scenarioWindows"] {
  return schedule.scenarioSchedules?.map((_, index) => {
    const window = measured?.[index];
    if (!window?.stop || !window.opened || !window.activity)
      return { startOffsetMs: null, endOffsetMs: null, stopReason: window?.stop?.reason ?? stopReason,
        ...(window?.poolEmpty && { poolEmpty: true as const }), dropped: 0, peakActiveVus: 0, trend: [] };
    const span = window.stop.at - window.begin;
    const { bucketWidthMs, buckets } = window.activity.snapshot();
    return { startOffsetMs: window.delay, endOffsetMs: window.delay + span, stopReason: window.stop.reason, ...(window.poolEmpty && { poolEmpty: true as const }),
      dropped: window.dropped, peakActiveVus: window.activity.total.peakActiveVus,
      trend: buckets.filter(b => b.startOffsetMs < span || b.started).map(b => ({
        startOffsetMs: window.delay + b.startOffsetMs, endOffsetMs: window.delay + Math.min(span, b.startOffsetMs + bucketWidthMs),
        started: b.started ?? 0, peakActiveVus: b.peakActiveVus,
      })) };
  });
}
