import { sameStressTarget } from "./scenarios.js";
import { ConsoleEntrySchema } from "../report/consoleModel.js";
import { z } from "zod";
import { StressLatencyMetricSchema, StressRequestsSchema, unavailable, validEndpointTotals } from "./endpointSchema.js";
export { StressLatencyMetricSchema, StressRequestsSchema, StressUnavailableReasonSchema } from "./endpointSchema.js";
import { StressFailureCountsSchema, StressReportSchema, StressReportWireSchema, StressStatisticsSchema } from "./model.js";
import { stressScheduleDurationMs, StressPlanSchema, StressPlanWireSchema, StressTargetSchema } from "./plan.js";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ms = z.number().finite().nonnegative();
export const StressPhaseSchema = z.enum(["setup", "vu-setup", "warmup", "measurement", "drain", "vu-teardown", "teardown"]);
export const StressConsoleSamplesSchema = z.object({
  limit: count.min(1).max(20), omitted: count,
  samples: z.array(z.object({
    phase: StressPhaseSchema, scenario: count.max(15).optional(), vuId: z.string().optional(), iterationId: z.string().optional(),
    caseId: z.string().optional(), caseName: z.string().optional(), workflowId: z.string().optional(), nodeId: z.string().optional(), attempt: count.optional(),
    status: z.enum(["captured", "failed", "omitted"]), omitted: count.optional(), entries: z.array(ConsoleEntrySchema).max(100),
  }).strict()).max(20),
}).strict();
export type StressConsoleSamples = z.infer<typeof StressConsoleSamplesSchema>;
export const StressCompletenessReasonSchema = z.enum([
  "auto-stop", "data-exhausted", "cancelled", "drain-timeout", "warmup-drain-timeout", "setup-failed", "vu-setup-failed", "teardown-failed", "vu-teardown-failed",
  "worker-missing", "worker-failed", "worker-incompatible", "snapshot-missing", "snapshot-duplicate", "snapshot-invalid",
  "metrics-budget-exhausted", "histogram-overflow", "timeline-unaligned", "phase-window-missing", "dropped", "no-data", "policy-limited", "resource-saturated", "execution-failed",
]);
export const StressNumericMetricSchema = z.discriminatedUnion("availability", [
  z.object({ availability: z.literal("available"), value: ms }).strict(), unavailable,
]);
export const StressHttpExchangesSchema = z.object({ started: count, completed: count }).strict();
export const StressCaseRowsSchema = z.object({ total: count, ok: count, failed: count, failures: StressFailureCountsSchema }).strict();
export const StressIterationsSchema = z.object({ planned: count, started: count, completed: count, passed: count, failed: count, aborted: count, dropped: count,
  latency: StressLatencyMetricSchema, startDelay: StressLatencyMetricSchema }).strict();
export const StressCompletenessPartWireSchema = z.object({ complete: z.boolean(), reasons: z.array(StressCompletenessReasonSchema).max(32) }).strict();
const completenessPart = StressCompletenessPartWireSchema.superRefine((part, ctx) => {
  if (part.complete === (part.reasons.length > 0)) ctx.addIssue({ code: "custom", message: "Complete components have no reasons; incomplete components require a reason" });
});
export const StressCompletenessSchema = z.object({ execution: completenessPart, metrics: completenessPart, load: completenessPart }).strict();
export const StressCompletenessWireSchema = z.object({ execution: StressCompletenessPartWireSchema, metrics: StressCompletenessPartWireSchema, load: StressCompletenessPartWireSchema }).strict();
const observationSummary = { caseRows: StressCaseRowsSchema, requests: StressRequestsSchema, httpExchanges: StressHttpExchangesSchema, latency: StressLatencyMetricSchema };
export const StressPhaseSummaryWireSchema = z.object({ phase: StressPhaseSchema, stageId: z.string().nullable(), startOffsetMs: ms.nullable(), endOffsetMs: ms.nullable(),
  durationMs: ms.nullable(), rps: StressNumericMetricSchema, ...observationSummary }).strict();
export const StressPhaseSummarySchema = StressPhaseSummaryWireSchema.superRefine((phase, ctx) => {
  const known = phase.startOffsetMs !== null && phase.endOffsetMs !== null && phase.durationMs !== null;
  const unknown = phase.startOffsetMs === null && phase.endOffsetMs === null && phase.durationMs === null;
  if ((!known && !unknown) || (known && (phase.endOffsetMs! < phase.startOffsetMs! || phase.durationMs !== phase.endOffsetMs! - phase.startOffsetMs!)) || (unknown && (phase.rps.availability !== "unavailable" || phase.rps.reason !== "not-collected"))) ctx.addIssue({ code: "custom", message: "Phase coverage must be complete or explicitly not collected" });
});
export const StressTimelineSourceSchema = z.object({ phase: StressPhaseSchema, stageId: z.string().nullable(),
  caseRows: StressCaseRowsSchema, requests: StressRequestsSchema, httpExchanges: StressHttpExchangesSchema }).strict();
const measuredConcurrency = { peakActiveVus: count.optional(), peakInFlightRequests: count.optional() };
export const StressTimelineBucketSchema = z.object({ ...measuredConcurrency, startOffsetMs: ms, endOffsetMs: ms,
  rps: StressNumericMetricSchema, ...observationSummary, sources: z.array(StressTimelineSourceSchema).max(69) }).strict();
export const StressNodeSummarySchema = z.object({ key: z.string(), workflowId: z.string().nullable(), nodeId: z.string().nullable(), other: z.boolean(),
  visits: count, passed: count, failed: count, aborted: count, skipped: count, requests: StressRequestsSchema,
  requestLatency: StressLatencyMetricSchema, nodeLatency: StressLatencyMetricSchema }).strict();
export const StressLoadSummarySchema = z.object({
  ...measuredConcurrency,
  trial: z.literal(true).optional(),
  keyPool: z.object({ published: count.max(100000), duplicates: count, rejected: count, consumed: count,
    quarantined: count, remaining: count }).strict().optional(),
  dataAllocation: z.object({ availableRows: count.min(1), distinctRows: count,
    exhaustedAt: z.object({ phase: z.enum(["warmup", "measurement"]), scenario: count.max(15).optional() }).strict().optional(),
    warmupAssignments: count, measurementAssignments: count }).strict().optional(),
  protection: z.object({
    reason: z.enum(["iteration-failure", "iteration-p95", "dropped", "coordinator-cpu"]),
    limit: ms, observed: ms, samples: count, consecutiveWindows: count.min(1), elapsedMs: ms,
  }).strict().optional(),
  launchStopReason: z.enum(["duration", "iteration-budget", "data-exhausted"]).optional(),
  stopReason: z.enum(["duration", "iteration-budget", "data-exhausted", "auto-stop", "user", "root-abort", "drain-timeout", "setup-failed", "execution-failed"]).optional(),
  plannedDurationMs: ms.nullable(), measurementDurationMs: ms, drainDurationMs: ms,
  policyLimitedMs: ms, saturated: z.boolean(), maxVus: count.min(1), maxRequestConcurrency: count.min(1),
  targetArrivalRate: StressNumericMetricSchema.optional(), actualStartRate: StressNumericMetricSchema.optional(),
  requestedMaxRequestConcurrency: count.min(1).nullable().optional(), requestedMaxRps: ms.positive().nullable().optional(), effectiveMaxRps: ms.positive().nullable().optional(),
}).strict();
export const StressScenarioObservationSchema = z.object({
  requests: StressRequestsSchema, dropped: count, peakActiveVus: count, actualStartRate: StressNumericMetricSchema,
  poolEmpty: z.literal(true).optional(),
  stopReason: StressLoadSummarySchema.shape.stopReason.unwrap(),
  /** Launch window and bucket offsets are relative to measurement, excluding setup and warmup. */
  startOffsetMs: ms.nullable(), endOffsetMs: ms.nullable(),
  trend: z.array(z.object({ startOffsetMs: ms, endOffsetMs: ms, peakActiveVus: count, started: count }).strict()).max(120),
}).strict();
export type StressScenarioObservation = z.infer<typeof StressScenarioObservationSchema>;
export const StressLifecycleSummarySchema = z.object({ role: z.enum(["setup", "vuSetup", "vuTeardown", "teardown"]), vuId: z.string().nullable(),
  state: z.enum(["passed", "failed", "aborted", "skipped"]), durationMs: ms,
  failureKind: z.enum(["transport", "http", "script", "assertion", "extraction", "config", "aborted"]).optional(),
}).strict();
export const StressVerdictV2Schema = StressReportSchema.shape.verdict.unwrap().extend({ status: z.enum(["passed", "failed", "incomplete", "aborted", "no-data"]) });
/** Producer schema: every F6 count and integrity dimension is explicit, never synthesized for history. */
export const StressReportV2Schema = StressReportSchema.omit({ latency: true, rps: true, scriptLatency: true, iterationLatency: true, verdict: true, distributed: true }).extend({
  formatVersion: z.literal(2), runId: z.string().min(1), projectId: z.string().min(1), definitionRevision: z.string().min(1),
  planProjectionDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  scenarios: z.array(z.object({ name: z.string().min(1).max(80), targetLabel: z.string().optional(), started: count, passed: count, failed: count, aborted: count,
    latency: StressLatencyMetricSchema, observation: StressScenarioObservationSchema.optional() }).strict()).min(1).max(16).optional(),
  plan: StressPlanSchema, target: StressTargetSchema, targetLabel: z.string().optional(), environmentId: z.string().nullable(),
  recordedPlan: z.object({ id: z.string().min(1), revision: z.string().min(1) }).strict().optional(),
  environmentFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  dataIdentity: z.object({ digest: z.string().nullable(), datasetIds: z.array(z.string()) }).strict(),
  rps: StressNumericMetricSchema, latency: StressLatencyMetricSchema, scriptLatency: StressLatencyMetricSchema, iterationLatency: StressLatencyMetricSchema,
  verdict: StressVerdictV2Schema, iterations: StressIterationsSchema, caseRows: StressCaseRowsSchema,
  requests: StressRequestsSchema, httpExchanges: StressHttpExchangesSchema,
  phases: z.array(StressPhaseSummarySchema).max(69),
  timeline: z.object({ bucketWidthMs: ms.min(1000), aligned: z.boolean(), uncertaintyMs: ms, buckets: z.array(StressTimelineBucketSchema).max(120) }).strict(),
  nodes: z.array(StressNodeSummarySchema).max(513), load: StressLoadSummarySchema, statistics: StressStatisticsSchema,
  // Optional for archived V2 reports. Personal labels stay outside shared node aggregates.
  nodeLabels: z.array(z.object({ key: z.string(), workflow: z.string().optional(), node: z.string().optional(),
    step: z.number().int().positive() }).strict()).max(512).optional(),
  lifecycle: z.array(StressLifecycleSummarySchema).max(2002), completeness: StressCompletenessSchema,
  consoleSamples: StressConsoleSamplesSchema.optional(),
  distributed: z.object({ protocolVersion: z.literal(3), workers: count.min(1), dataComplete: z.boolean(), timeAligned: z.boolean() }).strict().optional(),
}).strict().superRefine((report, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (report.nodeLabels) {
    const keys = new Set(report.nodes.filter(row => !row.other).map(row => row.key));
    if (report.nodeLabels.some(row => !keys.delete(row.key))) issue(["nodeLabels"], "Unknown or duplicated stress node label");
  }
  if (report.consoleSamples && (report.consoleSamples.samples.length > report.consoleSamples.limit
    || report.consoleSamples.samples.some(sample => sample.scenario !== undefined && !report.plan.scenarios?.[sample.scenario])))
    issue(["consoleSamples"], "Invalid stress console sample count or scenario");
  if (report.endpoints && (!validEndpointTotals(report.endpoints, report.requests, report.caseRows.failed, report.caseRows.failures,
    report.eligibleFailureCounts, report.statusDist, report.errorKinds)
    || report.endpoints.some(row => !row.requests.eligibleCompleted && row.latency.availability === "available")))
    issue(["endpoints"], "Endpoint counts must match formal requests and case failures");
  if (report.totalRequests !== report.caseRows.total || report.ok !== report.caseRows.ok || report.failed !== report.caseRows.failed || report.caseRows.total !== report.caseRows.ok + report.caseRows.failed) issue(["caseRows"], "Legacy totals are case-row counts");
  if (report.requests.completed > report.requests.started || report.requests.eligibleCompleted > report.requests.completed || report.requests.failed > report.requests.eligibleCompleted) issue(["requests"], "Invalid protocol attempt qualification counts");
  if (report.httpExchanges.completed > report.httpExchanges.started) issue(["httpExchanges"], "Completed hops exceed started hops");
  const iterations = report.iterations;
  if (report.plan.scenarios?.length !== report.scenarios?.length) issue(["scenarios"], "Scenario definitions and observations must correspond");
  if (report.scenarios) {
    if (!sameStressTarget(report.target, report.plan.target)) issue(["target"], "Scenario report target must match the plan");
    for (const [i, row] of report.scenarios.entries()) {
      const schedule = report.plan.scenarios?.[i]?.schedule;
      const observed = row.observation;
      if (!!schedule !== !!observed) issue(["scenarios", i], "Independent scenarios require observed load");
      if (schedule && observed) {
        const { requests, peakActiveVus, startOffsetMs: start, endOffsetMs: end, trend, actualStartRate } = observed;
        const span = start === null || end === null ? 0 : end - start;
        const flow = report.plan.scenarios?.[i]?.keyFlow;
        const duration = stressScheduleDurationMs(schedule);
        const budget = schedule.termination.maxIterations;
        const slots = row.started + observed.dropped;
        const timed = observed.stopReason === "duration";
        const counted = observed.stopReason === "iteration-budget";
        const direct = report.plan.scenarios?.[i]?.target.kind === "case";
        // Subtraction on an absolute monotonic clock may round at a bucket boundary.
        const tolerance = 0.001;
        if (requests.completed > requests.started || requests.eligibleCompleted > requests.completed || requests.failed > requests.eligibleCompleted ||
            (direct && (requests.started > row.started || requests.started < row.passed)) ||
            (end !== null && end > report.load.measurementDurationMs + tolerance) ||
            peakActiveVus > Math.min(row.started, schedule.maxVus) || (start === null) !== (end === null) || span < 0 ||
            (start === null && (row.started || observed.dropped || trend.length || requests.started)) ||
            (start !== null && (flow && flow.phase > 1 ? start < schedule.delayMs : start !== schedule.delayMs)) ||
            (duration !== null && span > duration + tolerance) || (budget !== undefined && slots > budget) ||
            (timed && (duration === null || span < duration - tolerance)) || (counted && !observed.poolEmpty && slots !== budget) ||
            (observed.poolEmpty && (!flow || flow.action === "publish" || !counted)) ||
            (report.verdict.passed && (!row.started || (!timed && !counted))) ||
            (actualStartRate.availability === "available" && (span <= 0 || actualStartRate.value !== row.started * 1000 / span)) ||
            (span > 0 && trend.at(-1)?.endOffsetMs !== end) ||
            trend.some((point, j) => point.startOffsetMs !== (trend[j - 1]?.endOffsetMs ?? start!) ||
              point.endOffsetMs < point.startOffsetMs || point.endOffsetMs > end! || (point.started > 0 && point.peakActiveVus === 0)) ||
            trend.reduce((sum, point) => sum + point.started, 0) !== row.started ||
            Math.max(0, ...trend.map(point => point.peakActiveVus)) !== peakActiveVus)
          issue(["scenarios", i, "observation"], "Invalid measured scenario load");
      }
      const terminals = row.passed + row.failed + row.aborted;
      if (row.name !== report.plan.scenarios?.[i]?.name || terminals > row.started ||
          (terminals === 0 && row.latency.availability === "available") ||
          (terminals > 0 && report.completeness.metrics.complete && row.latency.availability !== "available"))
        issue(["scenarios", i], "Invalid scenario identity, counts or latency");
    }
    for (const key of ["started", "passed", "failed", "aborted"] as const)
      if (report.scenarios.reduce((sum, row) => sum + row[key], 0) !== iterations[key]) issue(["scenarios"], "Scenario totals must match iterations");
    if (report.plan.scenarios?.[0]?.schedule) {
      if (report.scenarios.reduce((sum, row) => sum + (row.observation?.dropped ?? 0), 0) !== iterations.dropped)
        issue(["scenarios"], "Scenario drops must match total dropped iterations");
      for (const key of ["started", "completed", "eligibleCompleted", "failed"] as const)
        if (report.scenarios.reduce((sum, row) => sum + (row.observation?.requests[key] ?? 0), 0) !== report.requests[key])
          issue(["scenarios"], "Scenario requests must match formal requests");
    }
  }
  if (iterations.completed !== iterations.passed + iterations.failed || iterations.completed + iterations.aborted > iterations.started || iterations.started + iterations.dropped > iterations.planned) issue(["iterations"], "Invalid iteration count conservation");
  if (iterations.completed + iterations.aborted < iterations.started && (report.completeness.execution.complete || report.verdict.passed)) issue(["completeness", "execution"], "Complete execution requires a conclusion for every started iteration");
  if (report.requests.eligibleCompleted === 0 && (report.rps.availability !== "unavailable" || report.latency.availability !== "unavailable")) issue(["requests"], "No eligible requests requires unavailable request metrics");
  if (report.verdict.passed !== (report.verdict.status === "passed")) issue(["verdict"], "Verdict status and passed disagree");
  const guarded = report.completeness.load.reasons.includes("auto-stop");
  const pool = report.load.keyPool;
  if (!!pool !== !!report.plan.scenarios?.[0]?.keyFlow) issue(["load", "keyPool"], "Missing or unexpected key pool");
  if (pool && report.scenarios && report.plan.scenarios) {
    let successful = 0, created = 0, deleted = 0, isolated = 0, phase = 0, barrier = 0, previousEnd = 0;
    let origin: number | undefined;
    for (const [i, row] of report.scenarios.entries()) {
      const def = report.plan.scenarios[i], flow = def?.keyFlow;
      if (!flow) continue;
      if (flow.action === "publish") { successful += row.passed; created += row.started; }
      else { isolated += row.aborted + row.failed; if (flow.action === "consume") deleted += row.passed; }
      if (flow.phase !== phase) { phase = flow.phase; barrier = previousEnd; origin = undefined; }
      const start = row.observation?.startOffsetMs;
      if (start != null && def?.schedule) {
        const base = start - def.schedule.delayMs;
        origin ??= base;
        if (base + .001 < barrier || Math.abs(base - origin) > .001)
          issue(["scenarios", i], "Key phases must not overlap and must share a phase origin");
        previousEnd = Math.max(previousEnd, row.observation?.endOffsetMs ?? 0);
      }
    }
    if (successful !== pool.published || created !== pool.published + pool.duplicates + pool.rejected ||
        deleted !== pool.consumed || isolated !== pool.quarantined || pool.published !== pool.remaining + pool.quarantined + pool.consumed)
      issue(["load", "keyPool"], "Inconsistent key pool totals");
  }
  const allocation = report.load.dataAllocation;
  const assigned = report.scenarios?.reduce((sum, s, i) =>
    sum + (report.plan.scenarios?.[i]?.target.kind === "case" ? s.started : 0), 0) ?? iterations.started;
  if (!!allocation !== !!report.plan.dataAllocation || (allocation && (
    allocation.distinctRows > allocation.availableRows ||
    allocation.distinctRows > allocation.measurementAssignments + allocation.warmupAssignments ||
    (!report.plan.warmupMs && allocation.warmupAssignments > 0) ||
    allocation.measurementAssignments !== assigned)))
    issue(["load", "dataAllocation"], "Inconsistent data allocation counts");
  const exhausted = report.completeness.load.reasons.includes("data-exhausted");
  const exhaustedAt = allocation?.exhaustedAt;
  if (!!exhaustedAt !== exhausted || (exhaustedAt && (
    (exhaustedAt.phase === "warmup" && (!report.plan.warmupMs || iterations.started)) ||
    (exhaustedAt.scenario === undefined ? !!report.plan.scenarios : report.plan.scenarios?.[exhaustedAt.scenario]?.target.kind !== "case"))))
    issue(["load", "dataAllocation", "exhaustedAt"], "Invalid data exhaustion phase or scenario");
  if ((exhausted || report.load.launchStopReason === "data-exhausted" || report.load.stopReason === "data-exhausted") &&
    (!exhausted || report.plan.dataAllocation?.exhaustion !== "stop" || report.load.launchStopReason !== "data-exhausted"))
    issue(["load", "dataAllocation"], "Data exhaustion requires a stop policy and incomplete load");
  if ((report.load.stopReason === "auto-stop" || report.load.protection || guarded) &&
      (!report.load.protection || !guarded || report.completeness.load.complete))
    issue(["load", "protection"], "Automatic stop requires a trigger and incomplete load marked auto-stop");
  const incomplete = Object.values(report.completeness).some((part) => !part.complete);
  if (report.phases.some((phase) => phase.durationMs === null) && (report.completeness.metrics.complete || !report.completeness.metrics.reasons.includes("phase-window-missing"))) issue(["phases"], "Missing phase coverage requires phase-window-missing metrics reason");
  const lifecycleFailed = report.lifecycle.some((step) => step.state === "failed" || step.state === "aborted");
  // Formal totals cover measurement/drain only; workflow recovery may retain failed attempts.
  const caseOnly = report.plan.scenarios?.every(s => s.target.kind === "case") ?? report.plan.target.kind === "case";
  const failedCase = caseOnly && report.caseRows.failed > 0;
  const distributedUnaligned = report.distributed?.timeAligned === false;
  if (distributedUnaligned && (report.timeline.aligned || report.completeness.metrics.complete || !report.completeness.metrics.reasons.includes("timeline-unaligned"))) issue(["distributed", "timeAligned"], "Unaligned workers require an unaligned timeline and incomplete metrics with timeline-unaligned reason");
  if (report.verdict.passed && (incomplete || lifecycleFailed || failedCase || iterations.failed > 0 || iterations.aborted > 0 || iterations.dropped > 0 || report.requests.eligibleCompleted === 0 || report.incomplete || report.verdict.violations.length > 0 || report.distributed?.dataComplete === false || distributedUnaligned || report.latency.availability !== "available" || report.rps.availability !== "available" || !report.timeline.aligned)) issue(["verdict"], "Incomplete, failed, dropped, aborted, or no-data runs cannot pass");
});
export type StressReportV2 = z.infer<typeof StressReportV2Schema>;
/** Intentionally structural: callers must still invoke parseStressReport for semantics. */
export const StressReportV2WireSchema = StressReportWireSchema.omit({ latency: true, rps: true, scriptLatency: true, iterationLatency: true, verdict: true, distributed: true }).extend({
  ...StressReportV2Schema.shape,
  generator: StressReportWireSchema.shape.generator, measurementWindow: StressReportWireSchema.shape.measurementWindow,
  plan: StressPlanWireSchema, phases: z.array(StressPhaseSummaryWireSchema).max(69), completeness: StressCompletenessWireSchema,
}).strict();
export type StressNumericMetric = z.infer<typeof StressNumericMetricSchema>;
export type StressLatencyMetric = z.infer<typeof StressLatencyMetricSchema>;
export type StressCompleteness = z.infer<typeof StressCompletenessSchema>;
export type StressCompletenessReason = z.infer<typeof StressCompletenessReasonSchema>;
export type StressCaseRows = z.infer<typeof StressCaseRowsSchema>;
export type StressRequests = z.infer<typeof StressRequestsSchema>;
export type StressHttpExchanges = z.infer<typeof StressHttpExchangesSchema>;
export type StressIterations = z.infer<typeof StressIterationsSchema>;
export type StressPhaseSummary = z.infer<typeof StressPhaseSummarySchema>;
export type StressTimelineBucket = z.infer<typeof StressTimelineBucketSchema>;
export type StressTimelineSource = z.infer<typeof StressTimelineSourceSchema>;
export type StressNodeSummary = z.infer<typeof StressNodeSummarySchema>;
export type StressLoadSummary = z.infer<typeof StressLoadSummarySchema>;
export type StressLifecycleSummary = z.infer<typeof StressLifecycleSummarySchema>;
export type ReadableStressReport = z.infer<typeof StressReportSchema> | StressReportV2;
/** Select by version first: invalid v2 never falls back to permissive legacy parsing. */
export const ReadableStressReportSchema = z.unknown().transform((value, ctx): ReadableStressReport => {
  const version = value && typeof value === "object" && Object.hasOwn(value, "formatVersion") ? (value as { formatVersion: unknown }).formatVersion : undefined;
  if (version !== undefined && version !== 2) { ctx.addIssue({ code: "custom", path: ["formatVersion"], message: "Unsupported stress report formatVersion" }); return z.NEVER; }
  const result = version === 2 ? StressReportV2Schema.safeParse(value) : StressReportSchema.safeParse(value);
  if (!result.success) { for (const issue of result.error.issues) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message }); return z.NEVER; }
  return result.data;
});
export function parseStressReport(value: unknown): ReadableStressReport { return ReadableStressReportSchema.parse(value); }
