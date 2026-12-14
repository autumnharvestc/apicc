import type { StressReportV2 } from "./reportV2.js";
import type { StressLoad } from "./plan.js";

export interface StressArrivalWindowNotice {
  readonly code: "quantization" | "incomplete-window";
  readonly message: string;
  readonly scenarioNames?: readonly string[];
}

const isArrival = (load: StressLoad) => load.kind === "constant-arrival" || load.kind === "stages" && load.executor === "arrival";
export const arrivalWindowMessages = {
  quantization: "Arrival window has fewer than 20 planned slots (quantization / insufficient sample); this window cannot verify 5% start-rate accuracy.",
  "incomplete-window": "Arrival window is incomplete, dropped or saturated; this window cannot verify 5% start-rate accuracy.",
};

/** Display qualification only: never changes the measured facts or claims a 5% verification. */
export function stressArrivalWindowNotices(report: Pick<StressReportV2, "plan" | "iterations" | "completeness" | "load" | "scenarios">): readonly StressArrivalWindowNotice[] {
  const notices: StressArrivalWindowNotice[] = [];
  const definitions = report.plan.scenarios;
  if (definitions?.[0]?.schedule) {
    const affected: Record<StressArrivalWindowNotice["code"], number[]> = { quantization: [], "incomplete-window": [] };
    for (const [i, { schedule }] of definitions.entries()) {
      if (!schedule || !isArrival(schedule.load)) continue;
      const row = report.scenarios?.[i], observed = row?.observation;
      // VU runs and sibling windows cannot increase this arrival population.
      if (row && observed && row.started + observed.dropped < 20) affected.quantization.push(i);
      if (!observed || observed.stopReason !== "duration" || observed.dropped || !report.completeness.metrics.complete ||
          observed.actualStartRate.availability !== "available") affected["incomplete-window"].push(i);
    }
    for (const code of ["quantization", "incomplete-window"] as const) {
      const indices = affected[code];
      if (indices.length) notices.push({ code, scenarioNames: indices.map(i => definitions[i]!.name),
        message: indices.map(i => "#" + (i + 1)).join(", ") + " · " + arrivalWindowMessages[code] });
    }
    return notices;
  }
  if (!isArrival(report.plan.load)) return [];
  if (report.iterations.planned < 20) notices.push({ code: "quantization", message: arrivalWindowMessages.quantization });
  if (report.iterations.dropped > 0 || report.load.saturated || Object.values(report.completeness).some(part => !part.complete)
    || report.load.plannedDurationMs === null || report.load.measurementDurationMs < report.load.plannedDurationMs) notices.push({ code: "incomplete-window",
    message: arrivalWindowMessages["incomplete-window"] });
  return notices;
}
