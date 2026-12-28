import { z } from "zod";
import type { ReadableStressReport, StressReportV2 } from "./reportV2.js";
const nullableNumber = z.number().finite().nullable();
const origin = z.object({ runId: z.string().optional(), file: z.string().optional(), startedAt: z.number().finite(),
  planId: z.string().optional(), planRevision: z.string().optional(),
  location: z.enum(["agent", "local"]).optional(), executorId: z.string().optional() }).strict();
type OriginHint = Omit<z.infer<typeof origin>, "runId" | "startedAt">;
type Origins = { base: OriginHint; candidate: OriginHint };
const delta = z.object({ base: nullableNumber, candidate: nullableNumber, absolute: nullableNumber, relative: nullableNumber }).strict();
export const StressComparisonSchema = z.object({ directlyComparable: z.boolean(),
  sameRun: z.literal(true).optional(),
  sources: z.object({ base: origin, candidate: origin }).strict().optional(),
  mismatches: z.array(z.enum(["project-identity", "target", "environment", "load", "connection", "data", "statistics", "report-version"])),
  notices: z.array(z.enum(["revision-changed", "legacy-metadata-unavailable", "incomplete-run", "environment-definition-not-compared"])),
  metrics: z.object({ rps: delta, p95Ms: delta, errorRate: delta, iterationsCompleted: delta, iterationP95Ms: delta, dropped: delta }).strict(),
}).strict();
export type StressComparison = z.infer<typeof StressComparisonSchema>;
export function isStressReportV2(report: ReadableStressReport): report is StressReportV2 { return "formatVersion" in report && report.formatVersion === 2; }
const stable = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
function difference(base: number | null, candidate: number | null): z.infer<typeof delta> {
  const absolute = base !== null && candidate !== null ? candidate - base : null;
  const relative = absolute !== null && base !== null && base !== 0 ? absolute / base : null;
  return { base, candidate, absolute: absolute !== null && Number.isFinite(absolute) ? absolute : null, relative: relative !== null && Number.isFinite(relative) ? relative : null };
}
function values(report: ReadableStressReport) {
  const v2 = isStressReportV2(report);
  const eligible = v2 ? report.requests.eligibleCompleted : report.eligibleCompletedAttempts
    ?? report.measurementWindow?.eligibleCompletedAttempts ?? (report.totalRequests === 0 ? 0 : undefined);
  const failed = v2 ? report.requests.failed : report.eligibleFailureCounts ? Object.entries(report.eligibleFailureCounts).reduce((sum, [kind, count]) => sum + (kind === "aborted" ? 0 : count), 0) : null;
  return { rps: v2 ? report.rps.availability === "available" ? report.rps.value : null : eligible === 0 ? null : report.rps,
    p95Ms: v2 ? report.latency.availability === "available" ? report.latency.value.p95 : null : eligible === 0 ? null : report.latency.p95,
    errorRate: eligible !== undefined && eligible > 0 && failed !== null ? failed / eligible : null,
    iterationsCompleted: v2 ? report.iterations.completed : null,
    iterationP95Ms: v2 && report.iterations.latency.availability === "available" ? report.iterations.latency.value.p95 : null,
    dropped: v2 ? report.iterations.dropped : null };
}
/** Differences describe candidate minus baseline. Relative differences are fractions, never invented for zero/missing baselines. */
export function compareStressReports(base: ReadableStressReport, candidate: ReadableStressReport, origins?: Origins): StressComparison {
  if (base.projectId && candidate.projectId && base.projectId !== candidate.projectId) throw new Error("Cannot compare different projects");
  const sameRun = isStressReportV2(base) && isStressReportV2(candidate)
    ? base.runId === candidate.runId
    : base === candidate || !!origins?.base.file && origins.base.file === origins.candidate.file;
  // Keep the typed metric slots for existing IPC readers. No delta is defined for a pin against itself.
  if (sameRun) return { sameRun: true, directlyComparable: false, mismatches: [], notices: [], metrics: {
    rps: difference(null, null), p95Ms: difference(null, null), errorRate: difference(null, null),
    iterationsCompleted: difference(null, null), iterationP95Ms: difference(null, null), dropped: difference(null, null) } };
  // Only presentation callers supply origins. Neither AI nor shared reports receive archive filenames.
  const source = (report: ReadableStressReport, hint: OriginHint) => ({ ...hint, startedAt: report.startedAt,
    ...(isStressReportV2(report) ? { runId: report.runId, ...(report.recordedPlan ? {
      planId: report.recordedPlan.id, planRevision: report.recordedPlan.revision } : {}) } : {}) });
  const mismatches: StressComparison["mismatches"] = [], notices: StressComparison["notices"] = [];
  const environmentKnown = isStressReportV2(base) && isStressReportV2(candidate) && !!base.environmentFingerprint && !!candidate.environmentFingerprint;
  if (!environmentKnown) notices.push("environment-definition-not-compared");
  if (!base.projectId || !candidate.projectId) mismatches.push("project-identity");
  if (base.definitionRevision !== candidate.definitionRevision) notices.push("revision-changed");
  if ([base, candidate].some(r => r.incomplete || (isStressReportV2(r) &&
    (Object.values(r.completeness).some(p => !p.complete) || ["aborted", "no-data", "incomplete"].includes(r.verdict.status))))) notices.push("incomplete-run");
  if (isStressReportV2(base) && isStressReportV2(candidate)) {
    const loadConfig = (r: StressReportV2) => ({ trial: !!r.load.trial, stopPolicy: r.plan.stopPolicy ?? null, load: r.plan.load, maxVus: r.plan.maxVus, termination: r.plan.termination,
      warmupMs: r.plan.warmupMs, thinkTimeMs: r.plan.thinkTimeMs, pacingMs: r.plan.pacingMs, gracefulStopMs: r.plan.gracefulStopMs,
      maxRequestConcurrency: r.plan.maxRequestConcurrency ?? null, maxRps: r.plan.maxRps ?? null,
      effectiveConcurrency: r.load.maxRequestConcurrency, effectiveMaxRps: r.load.effectiveMaxRps ?? null, lifecycle: r.plan.lifecycle ?? null, thresholds: r.plan.thresholds ?? null });
    const scenarioTargets = (r: StressReportV2) => r.plan.scenarios?.map(({ name, target, weight }) => ({ name, target, weight }));
    const scenarioLoads = (r: StressReportV2) => r.plan.scenarios?.[0]?.schedule ? r.plan.scenarios.map(s => [s.schedule, s.keyFlow ?? null]) : undefined;
    if (stable(base.target) !== stable(candidate.target) || stable(scenarioTargets(base)) !== stable(scenarioTargets(candidate))) mismatches.push("target");
    if (base.environmentId !== candidate.environmentId || (environmentKnown && base.environmentFingerprint !== candidate.environmentFingerprint))
      mismatches.push("environment");
    if (stable(loadConfig(base)) !== stable(loadConfig(candidate)) || stable(scenarioLoads(base)) !== stable(scenarioLoads(candidate))) mismatches.push("load");
    if ((base.connectionMode ?? base.plan.connectionMode) !== (candidate.connectionMode ?? candidate.plan.connectionMode)) mismatches.push("connection");
    const dataConfig = (r: StressReportV2) => ({ ...r.dataIdentity, datasetIds: [...r.dataIdentity.datasetIds].sort(),
      policy: r.plan.dataPolicy, allocation: r.plan.dataAllocation, partition: r.plan.partition && [r.plan.partition.index, r.plan.partition.count] });
    if (stable(dataConfig(base)) !== stable(dataConfig(candidate))) mismatches.push("data");
    const precision = (r: StressReportV2) => ({ ...r.statistics, underflow: undefined, overflow: undefined });
    if (stable(precision(base)) !== stable(precision(candidate))) mismatches.push("statistics");
  } else {
    notices.push("legacy-metadata-unavailable"); mismatches.push("report-version");
    if (base.connectionMode !== candidate.connectionMode) mismatches.push("connection");
  }
  const a = values(base), b = values(candidate);
  return { directlyComparable: environmentKnown && mismatches.length === 0 && !notices.includes("incomplete-run"), mismatches, notices,
    ...(origins ? { sources: { base: source(base, origins.base), candidate: source(candidate, origins.candidate) } } : {}), metrics: {
    rps: difference(a.rps, b.rps), p95Ms: difference(a.p95Ms, b.p95Ms), errorRate: difference(a.errorRate, b.errorRate),
    iterationsCompleted: difference(a.iterationsCompleted, b.iterationsCompleted), iterationP95Ms: difference(a.iterationP95Ms, b.iterationP95Ms), dropped: difference(a.dropped, b.dropped) } };
}
