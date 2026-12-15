import { Buffer } from "node:buffer";
import { projectConsole } from "../report/console.js";
import type { EvidenceBudget, EvidenceOutputBoundary } from "../report/evidence.js";
import type { CaseExecutionResult } from "../runner/caseExecutor.js";
import type { StressMetricPlan } from "./plan.js";
import type { StressConsoleSamples, StressReportV2 } from "./reportV2.js";

type Sample = StressConsoleSamples["samples"][number];
type Context = Omit<Sample, "entries" | "status" | "omitted">;
type Capture = Pick<CaseExecutionResult, "console" | "consoleStatus" | "consoleOmitted">;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** Reserve before scripts run. One budget belongs to the whole host, including concurrent VUs and lifecycle flows. */
export function createStressConsoleSampler(limits: StressMetricPlan["evidence"], trial: boolean, hideBusiness: boolean) {
  const limit = Math.min(limits.maxSamples, trial ? 20 : 8);
  let reserved = 0, omitted = 0;
  const samples: Sample[] = [];
  return {
    trial,
    reserve(phase: Sample["phase"]) {
      // Preflight, VU setup and warmup cannot exhaust the measurement quota before the first request.
      const early = phase === "setup" || phase === "vu-setup" || phase === "warmup";
      if (reserved >= (early ? Math.floor(limit / 2) : limit)) { omitted++; return false; }
      reserved++;
      return true;
    },
    record(context: Context, capture: Capture) {
      if (!capture.console) return;
      if (samples.length >= limit) { omitted++; return; }
      samples.push({ ...context, status: capture.consoleStatus ?? "captured", entries: capture.console, omitted: capture.consoleOmitted });
    },
    merge(worker: StressConsoleSamples) {
      const candidates = worker.samples.length <= limit - samples.length ? worker.samples
        : [...worker.samples].sort((a, b) => Number(b.phase === "measurement") - Number(a.phase === "measurement"));
      const accepted = candidates.slice(0, limit - samples.length);
      samples.push(...accepted);
      omitted += worker.omitted + worker.samples.length - accepted.length;
    },
    /** Called only after all workers have contributed their private markers. */
    project(boundary: EvidenceOutputBoundary) {
      return projectSamples({ limit, omitted, samples }, boundary, limits, trial, hideBusiness);
    },
  };
}
export type StressConsoleSampler = ReturnType<typeof createStressConsoleSampler>;

function projectSamples(input: StressConsoleSamples, boundary: EvidenceOutputBoundary,
  limits: Pick<EvidenceBudget, "valueBytes" | "caseBytes" | "reportBytes">, trial: boolean, hideBusiness: boolean): StressConsoleSamples {
  const output: StressConsoleSamples = { limit: input.limit, omitted: input.omitted, samples: [] };
  let remaining = Math.min(limits.reportBytes, trial ? 256 * 1024 : 64 * 1024);
  for (const sample of input.samples) {
    if (boundary.businessUnavailable) { output.omitted++; continue; }
    const safe: Sample = { ...sample, entries: [] };
    if (hideBusiness) delete safe.caseName;
    else if (sample.caseName) {
      const name = boundary.redactText(sample.caseName);
      if (Buffer.byteLength(name) > limits.valueBytes) delete safe.caseName;
      else safe.caseName = name;
    }
    const available = Math.min(remaining, limits.caseBytes) - bytes(safe) - 32;
    if (available < 0) { output.omitted++; continue; }
    // Pool keys are not global markers. Suppress every user message and every dynamic detail, including exception text.
    const eligible = hideBusiness ? sample.entries.filter(entry => entry.code).map(entry => ({
      ...entry, message: entry.code === "response" && /^HTTP [1-5]\d\d$/.test(entry.message) ? entry.message : "",
    })) : sample.entries;
    const selected = eligible.slice(0, trial ? 100 : 16);
    // Preserve the actual script error after an especially noisy pre-request script.
    const error = eligible.find(entry => entry.code === "script-failed");
    if (error && !selected.includes(error)) selected[selected.length - 1] = error;
    const dropped = (sample.omitted ?? 0) + sample.entries.length - selected.length;
    const projected = projectConsole({ console: selected, consoleOmitted: dropped }, boundary, limits.valueBytes, available);
    safe.entries = projected.console;
    if (projected.consoleOmitted) safe.omitted = projected.consoleOmitted;
    remaining -= bytes(safe) + 1;
    output.samples.push(safe);
  }
  return output;
}

/** Re-apply the final output boundary on report export/reprojection. Metrics and failure evidence take priority. */
export function projectStressConsole(report: StressReportV2, boundary: EvidenceOutputBoundary, budget: EvidenceBudget): void {
  const input = report.consoleSamples;
  if (!input) return;
  delete report.consoleSamples;
  const available = Math.min(budget.remaining, budget.reportBytes - bytes(report) - 20);
  if (available < 64) return;
  report.consoleSamples = projectSamples(input, boundary, { ...budget, reportBytes: available - 64 }, !!report.load.trial, !!report.plan.scenarios?.[0]?.keyFlow);
  budget.remaining -= bytes(report.consoleSamples) + 20;
}
