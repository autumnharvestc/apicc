import type { StressReportV2 } from "@apitern/core";
import { StressReportV2Schema } from "@apitern/core/schema";
import { z } from "zod";
import { stressDigest } from "./stressCatalog.js";

const identity = (value: unknown) => stressDigest([value]);
const metric = (item: StressReportV2["latency"]) => item.availability === "available" ? item.value.p95 : null;

const shapes = StressReportV2Schema.shape;
const id = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const counter = z.number().nonnegative();
export const summarySchema = z.object({
  basis: z.object({ target: id, environment: id, load: id, connection: id, data: id, statistics: id }).strict(),
  environmentKnown: z.boolean(), definitionRevision: z.string().regex(/^(?:sha256:)?[0-9a-f]{64}$/),
  verdict: shapes.verdict.shape.status, complete: z.boolean(), completeness: shapes.completeness,
  thresholds: shapes.plan.shape.thresholds, stopReason: shapes.load.shape.stopReason, elapsedMs: counter,
  iterations: z.object({ planned: counter, started: counter, completed: counter, passed: counter, failed: counter,
    aborted: counter, dropped: counter }).strict(),
  latencyMs: shapes.latency, iterationLatencyMs: shapes.iterationLatency, requests: shapes.requests, httpExchanges: shapes.httpExchanges,
  rps: counter.nullable(), p95Ms: counter.nullable(), iterationP95Ms: counter.nullable(), errorRate: counter.nullable(),
  resources: z.object({ saturated: z.boolean(), policyLimitedMs: counter, sameHostWorkers: counter }).strict(),
  scenarios: z.array(z.object({ index: counter, started: counter, passed: counter, failed: counter, aborted: counter,
    p95Ms: counter.nullable(), requests: shapes.requests.nullable() }).strict()).max(16).optional(),
  failures: z.array(z.object({ state: z.enum(["collected","omitted","not-collected"]), truncated: z.boolean(),
    rowIndex: counter.optional(), attempt: counter.optional(), status: z.number().optional(), assertionFailed: z.boolean().optional(),
  }).strict()).max(20).nullable(),
}).strict();

/** Keep comparability facts without plan inputs, scripts, aliases, bodies or endpoint names. */
export function stressSummary(report: StressReportV2) {
  const { plan, load, requests, iterations, statistics } = report;
  const { target, environmentId, scenarios, partition, connectionMode, dataAllocation, dataPolicy, ...curve } = plan;
  const basis = {
    target: identity([target, scenarios?.map(row => [row.name, row.target, row.weight])]),
    environment: identity([environmentId, report.environmentFingerprint]),
    load: identity([curve, !!load.trial, load.maxRequestConcurrency, load.effectiveMaxRps, scenarios?.map(row => [row.schedule, row.keyFlow])]),
    connection: identity(report.connectionMode ?? connectionMode),
    data: identity([dataAllocation, dataPolicy, partition && [partition.index, partition.count],
      { ...report.dataIdentity, datasetIds: [...report.dataIdentity.datasetIds].sort() }]),
    statistics: identity({ ...statistics, underflow: undefined, overflow: undefined }),
  };
  return {
    basis, environmentKnown: !!report.environmentFingerprint, definitionRevision: report.definitionRevision,
    verdict: report.verdict.status, complete: !report.incomplete && Object.values(report.completeness).every(p => p.complete)
      && !["aborted", "no-data", "incomplete"].includes(report.verdict.status),
    completeness: report.completeness, thresholds: plan.thresholds, stopReason: load.stopReason, elapsedMs: report.durationMs,
    iterations: { planned: iterations.planned, started: iterations.started, completed: iterations.completed, passed: iterations.passed,
      failed: iterations.failed, aborted: iterations.aborted, dropped: iterations.dropped },
    latencyMs: report.latency, iterationLatencyMs: iterations.latency, requests, httpExchanges: report.httpExchanges,
    rps: report.rps.availability === "available" ? report.rps.value : null, p95Ms: metric(report.latency), iterationP95Ms: metric(iterations.latency),
    errorRate: requests.eligibleCompleted ? requests.failed / requests.eligibleCompleted : null,
    resources: { saturated: load.saturated, policyLimitedMs: load.policyLimitedMs, sameHostWorkers: report.distributed?.workers ?? 1 },
    scenarios: report.scenarios?.map(({ started, passed, failed, aborted, latency, observation }, index) => ({
      index, started, passed, failed, aborted, p95Ms: metric(latency), requests: observation?.requests ?? null,
    })),
    failures: report.failureEvidence?.slice(0, 20).map(({ state, truncated, response, identity: { rowIndex, attempt }, assertions }) => ({
      state, truncated, rowIndex, attempt, status: response?.status, assertionFailed: assertions?.some(item => !item.pass),
    })) ?? null,
  };
}
export type StressSummary = ReturnType<typeof stressSummary>;
export function compareSummaries(base: StressSummary[], current: StressSummary[]) {
  const mismatches = new Set<string>(), notices = new Set<string>();
  if (base.length !== current.length) mismatches.add("allocation");
  const metrics = current.map((summary, index) => {
    const previous = base[index];
    if (!previous) return null;
    if (!previous.complete || !summary.complete) notices.add("incomplete-run");
    if (!previous.environmentKnown || !summary.environmentKnown) notices.add("environment-definition-not-compared");
    if (previous.definitionRevision !== summary.definitionRevision) notices.add("revision-changed");
    for (const [key, digest] of Object.entries(summary.basis)) {
      if (previous.basis[key as keyof StressSummary["basis"]] !== digest) mismatches.add(key);
    }
    const delta = (a: number | null, b: number | null) => {
      const absolute = a !== null && b !== null ? b - a : null;
      return { base: a, candidate: b, absolute, relative: absolute !== null && a ? absolute / a : null };
    };
    return {
      index, rps: delta(previous.rps, summary.rps), p95Ms: delta(previous.p95Ms, summary.p95Ms),
      errorRate: delta(previous.errorRate, summary.errorRate), iterationP95Ms: delta(previous.iterationP95Ms, summary.iterationP95Ms),
      iterationsCompleted: delta(previous.iterations.completed, summary.iterations.completed),
      dropped: delta(previous.iterations.dropped, summary.iterations.dropped),
    };
  });
  return { comparable: !mismatches.size && !notices.has("incomplete-run") && !notices.has("environment-definition-not-compared"),
    mismatches: [...mismatches], notices: [...notices], metrics, baseline: base, candidate: current };
}
