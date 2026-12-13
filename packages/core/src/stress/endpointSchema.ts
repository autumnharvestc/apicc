import { z } from "zod";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ms = z.number().finite().nonnegative();
export const latencyValues = z.object({ min: ms, avg: ms, max: ms, p50: ms, p90: ms, p95: ms, p99: ms }).strict();
export const StressUnavailableReasonSchema = z.enum(["no-data", "incomplete", "budget-exhausted", "overflow", "unaligned", "not-collected", "legacy"]);
export const unavailable = z.object({ availability: z.literal("unavailable"), reason: StressUnavailableReasonSchema }).strict();
export const StressLatencyMetricSchema = z.discriminatedUnion("availability", [
  z.object({ availability: z.literal("available"), value: latencyValues }).strict(), unavailable,
]);
export const StressRequestsSchema = z.object({ started: count, completed: count, eligibleCompleted: count, failed: count }).strict();

export const MAX_ENDPOINTS = 64;
const id = z.string().min(1).max(512).nullable();
export const endpointKey = (collectionId: string | null, apiId: string | null) => JSON.stringify([collectionId, apiId]);
// Only numeric facts cross the worker barrier. Never copy URLs, arbitrary errors, bodies or headers here.
const sample = z.object({
  atMs: ms, requestTimeMs: ms.nullable(), vu: count.positive().optional(), iteration: count.positive().optional(),
}).strict();
const cluster = z.object({
  kind: z.enum(["transport", "http", "script", "assertion", "extraction", "config", "aborted"]),
  status: count.positive().nullable(), count: count.positive(), requestFailures: count, sample: sample.optional(),
}).strict();
export const endpointCounts = z.object({
  collectionId: id, apiId: id, requests: StressRequestsSchema, caseFailures: count,
  errors: z.array(cluster).max(128), ungroupedFailures: count,
}).strict();
export const endpointsSchema = z.array(endpointCounts.extend({
  label: z.string().optional(), latency: StressLatencyMetricSchema,
})).max(MAX_ENDPOINTS + 1);
export type Endpoint = z.infer<typeof endpointsSchema>[number];
export type EndpointCounts = z.infer<typeof endpointCounts>;
export type ErrorCluster = z.infer<typeof cluster>;

type FailureCounts = Partial<Record<ErrorCluster["kind"], number>>;
// A worker may have folded a status into "other" that another worker listed
// separately. Spend that overflow at most once, across all endpoint groups.
function consume(counts: Map<string, number>, key: string, amount: number) {
  const known = counts.get(key) ?? 0;
  counts.set(key, Math.max(0, known - amount));
  if (amount <= known) return true;
  const left = (counts.get("other") ?? 0) - (amount - known);
  counts.set("other", left);
  return left >= 0;
}
export function validEndpointTotals(rows: readonly EndpointCounts[], requests: EndpointCounts["requests"], failed: number,
  failures: FailureCounts, eligibleFailures: FailureCounts | undefined, statusDist: Record<string, number>,
  errorKinds: Record<string, number>, maxSamples = 20) {
  const statuses = new Map(Object.entries(statusDist)), errors = new Map(Object.entries(errorKinds));
  let noStatus = requests.eligibleCompleted - Object.values(statusDist).reduce((sum, n) => sum + n, 0);
  if (noStatus < 0) return false;
  const keys = new Set<string>();
  const remaining = { ...failures }, eligibleRemaining = { ...eligibleFailures };
  let groups = 0, samples = 0;
  for (const row of rows) {
    const key = endpointKey(row.collectionId, row.apiId);
    if (keys.has(key) || (row.collectionId === null) !== (row.apiId === null)) return false;
    keys.add(key);
    const r = row.requests;
    if (r.completed > r.started || r.eligibleCompleted > r.completed || r.failed > r.eligibleCompleted || r.failed > row.caseFailures) return false;
    const seen = new Set<string>();
    let grouped = 0, eligible = 0;
    for (const error of row.errors) {
      const id = error.kind + "/" + error.status;
      if (seen.has(id) || error.requestFailures > error.count || (error.kind === "aborted" && error.requestFailures !== 0)) return false;
      // A limited report can leave failures unclassified, but never invent or reclassify them.
      const kind = error.kind;
      // Status distribution covers eligible requests only. HTTP error keys
      // cover every HTTP-failed case, including non-eligible attempts.
      if (error.status === null) {
        noStatus -= error.requestFailures;
        if (noStatus < 0) return false;
      } else if (!consume(statuses, String(error.status), error.requestFailures)) return false;
      if (kind === "http" && !consume(errors, error.status === null ? "http" : "HTTP_" + error.status, error.count)) return false;
      remaining[kind] = (remaining[kind] ?? 0) - error.count;
      eligibleRemaining[kind] = (eligibleRemaining[kind] ?? 0) - error.requestFailures;
      if (remaining[kind]! < 0 || (eligibleFailures && eligibleRemaining[kind]! < 0)) return false;
      if (error.sample?.requestTimeMs === null && error.requestFailures === error.count) return false;
      seen.add(id);
      grouped += error.count;
      eligible += error.requestFailures;
      if (++groups > 128 || (error.sample && ++samples > maxSamples)) return false;
    }
    if (grouped + row.ungroupedFailures !== row.caseFailures || eligible > r.failed || eligible + row.ungroupedFailures < r.failed) return false;
  }
  return rows.filter(r => r.apiId !== null).length <= MAX_ENDPOINTS
    && rows.reduce((n, row) => n + row.caseFailures, 0) === failed
    && (["started", "completed", "eligibleCompleted", "failed"] as const).every(k => rows.reduce((n, row) => n + row.requests[k], 0) === requests[k]);
}
