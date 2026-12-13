import { describe, expect, it } from "vitest";
import { createStressAccumulator } from "../../src/stress/metrics.js";
import type { StressMetricEvent } from "../../src/stress/execution.js";
import { legacyStressMetricPlan } from "../../src/stress/runner.js";
import { stressReportFixture } from "../helpers/stressReport.js";
import { StressReportV2Schema } from "../../src/stress/reportV2.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { createExecutionEvidenceCollector } from "../../src/report/evidence.js";

type Event = Extract<StressMetricEvent, { kind: "case" }>;
function attempt(apiId: string, extra: Partial<Event> = {}): Event {
  return { kind: "case", phase: "measurement", stageId: null, atMs: 17, vuId: "1", iterationId: "3",
    locator: { collectionId: "cart", folderIds: [], apiId, caseId: "x", scope: "base" }, nodeKey: null,
    ok: false, status: 503, requestStarted: true, requestCompleted: true, failureKind: "http",
    requestTimeMs: 7, scriptTimeMs: 0, iterationTimeMs: 7, ...extra };
}
const plan = { ...legacyStressMetricPlan, evidence: { ...legacyStressMetricPlan.evidence, maxSamples: 1 } };
function worker(sourceId: string) { return createStressAccumulator(plan, "run", { sourceId, scope: "observations" }); }
function finish(acc: ReturnType<typeof createStressAccumulator>) {
  const fixture = stressReportFixture();
  const summary = acc.finish({ startedAt: 0, finishedAt: 1000, stopReason: "duration", plannedIterations: 0,
    measurementStartOffsetMs: 0, measurementEndOffsetMs: 1000, load: fixture.load, lifecycle: [], completeness: fixture.completeness,
    phaseWindows: ["measurement", "warmup", "drain"].map(phase => ({ phase: phase as Event["phase"], stageId: null, startOffsetMs: 0, endOffsetMs: 1000 })) });
  return StressReportV2Schema.parse({ ...fixture, ...summary });
}

describe("stress endpoint diagnostics", () => {
  it("preserves status overflow from another worker and keeps typed HTTP keys across redaction", () => {
    const source = worker("a");
    for (let i = 0; i < 129; i++) source.observe(attempt("pay", { status: 400 + i }));
    const second = worker("b");
    second.observe(attempt("pay", { status: 528 }));
    const root = createStressAccumulator(plan, "run");
    root.merge(second.snapshot()); root.merge(source.snapshot());
    const report = finish(root);
    // One key already overflowed in worker A, another when merging behind worker B.
    expect(report.statusDist.other).toBe(2);
    expect(report.errorKinds.other).toBe(2);
    const safe = createExecutionEvidenceCollector({ projectId: "p", definitionRevision: "r" }, ["528"]).projectStressReport(report);
    expect(safe.errorKinds.HTTP_528).toBe(1);
    expect(StressReportV2Schema.safeParse(safe).success).toBe(true);
    const saturated = worker("s");
    for (let i = 0; i < 128; i++) saturated.observe(attempt("pay", { status: 200 + i, ok: true, failureKind: null }));
    saturated.observe(attempt("pay"));
    const overflow = finish(saturated);
    expect(overflow.statusDist.other).toBe(1);
    expect(overflow.endpoints![0]!.errors[0]!.status).toBe(503);
    overflow.statusDist.other = 0;
    expect(StressReportV2Schema.safeParse(overflow).success).toBe(false);
  });
  it("rejects contradictory status and HTTP classification even if another request returned that status", () => {
    const source = worker("a");
    source.observe(attempt("pay"));
    const wrongStatus = source.snapshot();
    wrongStatus.endpoints[0]!.errors[0]!.status = 200;
    expect(() => createStressAccumulator(plan, "run").merge(wrongStatus)).toThrow(/snapshot-invalid/);
    source.observe(attempt("pay", { ok: true, status: 200, failureKind: null }));
    const wrongHttp = source.snapshot();
    wrongHttp.endpoints[0]!.errors[0]!.status = 200;
    expect(() => createStressAccumulator(plan, "run").merge(wrongHttp)).toThrow(/snapshot-invalid/);
    const report = finish(source);
    report.endpoints![0]!.errors[0]!.status = 200;
    expect(StressReportV2Schema.safeParse(report).success).toBe(false);
  });
  it("merges joint counts and histogram data across workers independently of retained samples", () => {
    const first = worker("a"), second = worker("b");
    first.observe(attempt("pay", { phase: "warmup", requestTimeMs: 5000 }));
    for (let i = 0; i < 120; i++) first.observe(attempt("pay"));
    second.observe(attempt("pay", { phase: "drain", requestTimeMs: 300 }));
    second.observe(attempt("pay", { failureKind: "assertion" }));
    second.observe(attempt("pay", { status: 429 }));
    second.observe(attempt("order", { status: 0, requestStarted: false, requestCompleted: false, requestTimeMs: 0, failureKind: "config" }));
    second.observe(attempt("order", { status: 0, requestCompleted: false, failureKind: "aborted" }));
    const root = createStressAccumulator(plan, "run");
    root.merge(first.snapshot()); root.merge(second.snapshot());
    const report = finish(root);
    expect(report.endpoints).toMatchObject([
      { apiId: "pay", requests: { eligibleCompleted: 123, failed: 123 }, latency: { value: { p95: 7, max: 300 } }, errors: [
        { status: 503, kind: "http", count: 121, sample: { vu: 1, iteration: 3, atMs: 17, requestTimeMs: 7 } },
        { status: 503, kind: "assertion", count: 1 }, { status: 429, kind: "http", count: 1 },
      ] },
      { apiId: "order", requests: { started: 1, eligibleCompleted: 0, failed: 0 }, caseFailures: 2,
        latency: { availability: "unavailable", reason: "no-data" }, errors: [{ status: null, kind: "config" }, { status: null, kind: "aborted" }] },
    ]);
    expect(report.endpoints!.flatMap(row => row.errors).filter(error => error.sample)).toHaveLength(1);
    report.endpoints![0]!.label = "pay <script> private-marker";
    const safe = createExecutionEvidenceCollector({ projectId: "p", definitionRevision: "r" }, ["private-marker"]).projectStressReport(report);
    expect(safe.endpoints![0]!.label).toBe("pay <script> [REDACTED]");
    const html = renderStressHtml(safe).split('<section id="endpoints"')[1]!.split("</section>")[0]!;
    expect(html).not.toMatch(/<script>|<pre>|private-marker/);
    for (const detail of ["pay &lt;script&gt; [REDACTED]", "<details>", "错误细分", "Error breakdown", "无状态码", "Only 1 retained", "未保留", "121", "7 ms"]) expect(html).toContain(detail);
    expect(renderStressHtml(stressReportFixture())).toContain("未采集接口明细");
    safe.endpoints![0]!.errors[0]!.count++;
    expect(StressReportV2Schema.safeParse(safe).success).toBe(false);
  });

  it("bounds endpoint, cluster and sample cardinality without discarding failed rows", () => {
    const acc = createStressAccumulator(plan, "run");
    for (let i = 0; i < 140; i++) acc.observe(attempt("api-" + i, { status: 400 + i, vuId: "private-marker" }));
    const report = finish(acc);
    expect(report.endpoints).toHaveLength(65);
    expect(report.endpoints!.find(row => row.apiId === null)).toMatchObject({ caseFailures: 76, ungroupedFailures: 12 });
    expect(report.endpoints!.flatMap(row => row.errors)).toHaveLength(128);
    expect(report.failed).toBe(140);
    expect(JSON.stringify(acc.snapshot())).not.toContain("private-marker");
    expect(renderStressHtml(report)).toContain("另有 12 次失败未细分");
  });

  it("rejects forged worker counts, distribution drift and free-form sample fields before merge", () => {
    const source = worker("a"); source.observe(attempt("pay"));
    for (const corrupt of ["failure", "category", "distribution", "private"]) {
      const snapshot = source.snapshot();
      const row = snapshot.endpoints[0]!;
      if (corrupt === "failure") row.caseFailures++;
      else if (corrupt === "category") row.errors[0]!.kind = "assertion";
      else if (corrupt === "distribution") Object.assign(row.requestLatency, { min: 8, max: 8, sum: 8, exact: [8] });
      else Object.assign(row.errors[0]!.sample!, { message: "private" });
      const root = createStressAccumulator(plan, "run");
      expect(() => root.merge(snapshot)).toThrow(/snapshot-invalid/);
      expect(root.snapshot().endpoints).toHaveLength(0);
    }
  });
});
