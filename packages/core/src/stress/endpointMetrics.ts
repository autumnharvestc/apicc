import type { StressAggregateSnapshot, StressHistogramSnapshot, StressMetricEvent } from "./execution.js";
import type { StressHistogram } from "./histogram.js";
import type { StressLatencyMetric } from "./reportV2.js";
import type { StressMetricPlan } from "./plan.js";
import { endpointKey, MAX_ENDPOINTS, type Endpoint, type EndpointCounts, type ErrorCluster } from "./endpointSchema.js";

type Snapshot = StressAggregateSnapshot["endpoints"][number];
type Row = Omit<EndpointCounts, "errors"> & { errors: Map<string, ErrorCluster>; latency: StressHistogram };
type CaseEvent = Extract<StressMetricEvent, { kind: "case" }>;
const other = endpointKey(null, null);
const rowBytes = 6 * 8, clusterBytes = 3 * 8, sampleBytes = 4 * 8;
export const endpointBytes = (row: Snapshot) => rowBytes + row.errors.reduce((n, error) =>
  n + clusterBytes + (error.sample ? sampleBytes : 0), 0);

function sequence(value?: string) {
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
}

/** Count every formal case. Sample retention has no influence on totals or distributions. */
export function createEndpointMetrics(plan: StressMetricPlan, budget: {
  reserve(n: number): void;
  hist(): StressHistogram;
  add(histogram: StressHistogram, value: number): void;
  mergeHist(histogram: StressHistogram, value: StressHistogramSnapshot): void;
}) {
  const stable = plan.stableEndpointKeys && new Set(plan.stableEndpointKeys);
  const rows = new Map<string, Row>();
  let groups = 0, retained = 0;
  function get(collectionId: string | null, apiId: string | null): Row {
    let key = endpointKey(collectionId, apiId);
    if (!collectionId || !apiId || collectionId.length > 512 || apiId.length > 512 || (stable && !stable.has(key))
      || (!rows.has(key) && rows.size - Number(rows.has(other)) >= MAX_ENDPOINTS)) {
      key = other;
      collectionId = apiId = null;
    }
    let row = rows.get(key);
    if (!row) {
      budget.reserve(rowBytes);
      row = { collectionId, apiId, requests: { started: 0, completed: 0, eligibleCompleted: 0, failed: 0 },
        caseFailures: 0, errors: new Map(), ungroupedFailures: 0, latency: budget.hist() };
      rows.set(key, row);
    }
    return row;
  }
  function record(row: Row, error: ErrorCluster, event?: CaseEvent) {
    const id = error.kind + "/" + error.status;
    let group = row.errors.get(id);
    if (!group) {
      if (groups >= plan.error.maxKeys) { row.ungroupedFailures += error.count; return; }
      budget.reserve(clusterBytes);
      groups++;
      group = { kind: error.kind, status: error.status, count: 0, requestFailures: 0 };
      row.errors.set(id, group);
    }
    group.count += error.count;
    group.requestFailures += error.requestFailures;
    if (group.sample || retained >= plan.evidence.maxSamples || (!event && !error.sample)) return;
    budget.reserve(sampleBytes);
    retained++;
    group.sample = event ? { atMs: event.atMs, requestTimeMs: event.requestStarted ? event.requestTimeMs : null,
      vu: sequence(event.vuId), iteration: sequence(event.iterationId) } : { ...error.sample! };
  }
  function observe(event: CaseEvent, eligible: boolean) {
    const row = get(event.locator?.collectionId, event.locator?.apiId);
    const r = row.requests;
    if (event.requestStarted) r.started++;
    if (event.requestCompleted) r.completed++;
    if (eligible) {
      r.eligibleCompleted++;
      if (!event.ok) r.failed++;
      budget.add(row.latency, event.requestTimeMs);
    }
    if (event.failureKind) {
      row.caseFailures++;
      record(row, { kind: event.failureKind, status: event.status || null, count: 1, requestFailures: Number(eligible) }, event);
    }
  }
  function merge(values: readonly Snapshot[]) {
    for (const source of values) {
      const row = get(source.collectionId, source.apiId);
      for (const key of ["started", "completed", "eligibleCompleted", "failed"] as const) row.requests[key] += source.requests[key];
      row.caseFailures += source.caseFailures;
      row.ungroupedFailures += source.ungroupedFailures;
      budget.mergeHist(row.latency, source.requestLatency);
      for (const error of source.errors) record(row, error);
    }
  }
  function counts(row: Row): EndpointCounts {
    return { collectionId: row.collectionId, apiId: row.apiId, requests: { ...row.requests }, caseFailures: row.caseFailures,
      ungroupedFailures: row.ungroupedFailures, errors: structuredClone([...row.errors.values()]).sort((a, b) => b.count - a.count) };
  }
  const snapshot = (): Snapshot[] => [...rows.values()].map(row => ({ ...counts(row), requestLatency: row.latency.snapshot() }));
  const finish = (metric: (h: StressHistogram) => StressLatencyMetric): Endpoint[] =>
    [...rows.values()].map(row => ({ ...counts(row), latency: metric(row.latency) }))
      .sort((a, b) => b.caseFailures - a.caseFailures || b.requests.eligibleCompleted - a.requests.eligibleCompleted);
  return { observe, merge, snapshot, finish };
}
