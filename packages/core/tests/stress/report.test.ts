import { describe, expect, it } from "vitest";
import { computeReport } from "../../src/stress/aggregate.js";
import { stressReportFixture as report } from '../helpers/stressReport.js';
import { StressReportV2Schema, parseStressReport } from "../../src/stress/reportV2.js";
import { compareStressReports } from "../../src/stress/compare.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { stressArrivalWindowNotices } from "../../src/stress/arrivalWindow.js";
import type { StressLoad } from "../../src/stress/plan.js";

describe("stress comparison and offline report", () => {
  it("shows the configured cap and the actual scheduled slots separately after an early stop", () => {
    const value = report(); value.plan.termination.maxIterations = 2; value.load.stopReason = "user";
    const activity = renderStressHtml(value).match(/data-section="activity"[\s\S]*?<\/section>/)?.[0];
    expect(activity).toMatch(/Maximum logical iterations[\s\S]*?<td>2<\/td>/);
    expect(activity).toMatch(/Scheduled slots[\s\S]*?<td>1<\/td>/);
    expect(activity).toContain("Stopped by user");
  });
  it("recognizes copies of one run even when the archive filenames differ", () => {
    const base = report(), candidate = structuredClone(base);
    const pair = compareStressReports(base, candidate, { base: { file: "one.json" }, candidate: { file: "copy.json" } });
    expect(pair).toMatchObject({ sameRun: true, directlyComparable: false });
    for (const delta of Object.values(pair.metrics)) expect(delta).toEqual({ base: null, candidate: null, absolute: null, relative: null });
    expect(renderStressHtml(candidate, pair)).not.toContain("Relative change %");
  });
  it("identifies either baseline independently in offline comparisons with identical values", () => {
    const candidate = { ...report(), runId: "candidate-C", startedAt: 3000 };
    for (const runId of ["baseline-A", "baseline-B"]) {
      const base = { ...report(), runId, startedAt: 1000 };
      const pair = compareStressReports(base, candidate, { base: { location: "agent", executorId: "<agent>" }, candidate: { location: "local" } });
      expect(pair).toMatchObject({ directlyComparable: true, sources: { base: { runId, startedAt: 1000 }, candidate: { runId: "candidate-C", startedAt: 3000 } },
        metrics: { errorRate: { absolute: 0, relative: null } } });
      const section = renderStressHtml(candidate, pair).match(/data-section="comparison"[\s\S]*?<\/section>/)?.[0];
      for (const expected of [runId, "candidate-C", "&lt;agent&gt;", "本机", "1970-01-01T00:00:01.000Z", "1970-01-01T00:00:03.000Z", "不可计算", "Relative change %"])
        expect(section).toContain(expected);
      expect(section).not.toContain(runId === "baseline-A" ? "baseline-B" : "baseline-A");
    }
  });
  it("qualifies individual arrival windows using consumed slots, independently of aggregate starts and VU lanes", () => {
    const run = report();
    const names = ["查询", "订单<短>", "支付", "退款"];
    const loads: StressLoad[] = [{ kind: "constant-vus", vus: 1 }, { kind: "constant-arrival", rate: 19 },
      { kind: "stages", executor: "arrival", startTarget: 20, stages: [{ id: "steady", target: 20, durationMs: 1000 }] },
      { kind: "constant-arrival", rate: 20 }];
    run.plan.scenarios = names.map((name, i) => ({ name, weight: 1, target: i ? { kind: "workflow", workflowId: name } : run.target,
      schedule: { maxVus: 1, delayMs: 0, load: loads[i]!, termination: i === 2 ? {} : { durationMs: 1000 } } }));
    run.plan.maxVus = run.load.maxVus = 4;
    run.plan.load = { kind: "constant-vus", vus: 4 };
    run.plan.termination = { durationMs: 1000 };
    run.load.plannedDurationMs = 1000;
    run.scenarios = [1, 19, 19, 20].map((started, i) => ({
      name: names[i]!, started, passed: started, aborted: 0, failed: 0, latency: run.iterationLatency,
      observation: { startOffsetMs: 0, endOffsetMs: 1000, dropped: i === 2 ? 1 : 0, peakActiveVus: 1, stopReason: "duration",
        actualStartRate: { availability: "available", value: started }, requests: { started, completed: started, eligibleCompleted: started, failed: 0 },
        trend: [{ startOffsetMs: 0, endOffsetMs: 1000, started, peakActiveVus: 1 }] },
    }));
    Object.assign(run.iterations, { planned: 60, started: 59, completed: 59, passed: 59, dropped: 1 });
    Object.assign(run.requests, { started: 59, completed: 59, eligibleCompleted: 59 });
    run.completeness.load = { complete: false, reasons: ["dropped"] };
    run.verdict = { status: "incomplete", passed: false, violations: [] };
    const parsed = StressReportV2Schema.parse(run);
    expect(stressArrivalWindowNotices(parsed)).toMatchObject([
      { code: "quantization", scenarioNames: ["订单<短>"], message: expect.stringContaining("#2") },
      { code: "incomplete-window", scenarioNames: ["支付"], message: expect.stringContaining("#3") },
    ]);
    const section = renderStressHtml(parsed).match(/<section[^>]*data-section="arrival"[\s\S]*?<\/section>/)?.[0];
    expect(section).toContain("订单&lt;短&gt;");
    expect(section).toContain("支付");
    expect(section).not.toContain("退款");
    expect(section).toContain("计划槽少于20个");
    expect(section).toContain("incomplete, dropped or saturated");
  });
  it("includes the protection cause and observed thresholds in offline reports", () => {
    const run = report();
    Object.assign(run.load, { stopReason: "auto-stop", protection: { reason: "iteration-failure", observed: .75, limit: .3, samples: 20, consecutiveWindows: 2, elapsedMs: 5000 } });
    expect(StressReportV2Schema.safeParse(run).success).toBe(false);
    run.completeness.load = { complete: false, reasons: ["auto-stop"] };
    Object.assign(run.verdict, { passed: false, status: "incomplete" });
    expect(StressReportV2Schema.safeParse(run).success).toBe(true);
    const page = renderStressHtml(run);
    for (const fact of ["自动停发", "迭代失败率", "Iteration failure rate", "75%", "30%"]) expect(page).toContain(fact);
  });
  it("marks a trial in offline output and excludes it from an ordinary regression comparison", () => {
    const trial = report(), baseline = report();
    Object.assign(trial.load, { trial: true });
    expect(renderStressHtml(trial)).toContain("单次试跑");
    expect(compareStressReports(baseline,{ ...trial, runId: "trial" })).toMatchObject({ directlyComparable: false });
  });
  it("identifies capped measurement windows and reports observed peaks separately from limits", () => {
    const run = report();
    Object.assign(run.load, { peakActiveVus: 1, peakInFlightRequests: 1, stopReason: "iteration-budget", plannedDurationMs: 10000, measurementDurationMs: 950 });
    const html = renderStressHtml(run);
    expect(html).toContain("达到迭代上限");
    expect(html).toContain("Peak active VUs");
    expect(html).toContain("提前结束");
  });
  it('T7 exports typed execution facts and an outer comparison warning without hiding Core deltas', () => {
    const base=report(),candidate=report();candidate.runId="candidate";candidate.requests.failed=1;candidate.completeness.metrics={complete:false,reasons:['worker-missing']};candidate.verdict={status:'incomplete',passed:false,violations:[]};StressReportV2Schema.parse(candidate);
    delete base.environmentFingerprint; // v2 recorded before the environment fingerprint was introduced
    const comparison=compareStressReports(base,candidate);
    expect(comparison.directlyComparable).toBe(false);
    expect(comparison.metrics.dropped.relative).toBeNull();expect(comparison.notices).toContain('environment-definition-not-compared');
    const html=renderStressHtml(candidate,comparison,{execution:{location:'local',executorId:'local',executorName:'Long <script>unsafe</script>',workerCount:1,processBudget:1,runtime:{coreBuildId:'a'.repeat(64),scriptApiId:'b'.repeat(64),nodeVersion:'22.19.0',v8Version:'12.4',runtimeCompatibilityId:'compatible'},limits:{maxVus:1,requestConcurrency:1,maxRps:null}},comparison:{directlyComparable:false,reasons:['location']}});
    const execution=html.match(/<section[^>]*data-section="execution"[\s\S]*?<\/section>/)?.[0];
    expect.soft(execution).toContain('执行进程预算');expect.soft(execution).toContain('Execution process budget');
    expect.soft(execution).toContain('未采集实际进程数');expect.soft(execution).toContain('No request RPS limit');
    expect.soft(execution).toContain('Long &lt;script&gt;unsafe&lt;/script&gt;');expect.soft(execution).not.toContain('<pre>');
    const compared=html.match(/<section[^>]*data-section="comparison"[\s\S]*?<\/section>/)?.[0];
    expect.soft(compared).toContain('执行位置不同');expect.soft(compared).toContain('Not directly comparable');
  });
  // Losing the delta calculation or rejecting an ordinary revision change must fail this test.
  it("computes absolute and relative differences while allowing revision changes", () => {
    const base = report(), next = structuredClone(base); next.runId = "candidate";
    next.definitionRevision = "rev2"; next.rps = { availability: "available", value: 1.5 };
    expect(compareStressReports(base, next)).toMatchObject({ metrics: { rps: { base: 1, candidate: 1.5, absolute: 0.5, relative: 0.5 } }, notices: expect.arrayContaining(["revision-changed"]) });
  });
  it("rejects other projects and marks target/environment/load/data/statistics differences", () => {
    const base = report(), next = structuredClone(base); next.runId = "candidate";
    expect(() => compareStressReports(base, { ...next, projectId: "other" })).toThrow(/project/i);
    next.target = { kind: "workflow", workflowId: "other" }; next.environmentId = "env"; next.plan.load = { kind: "constant-vus", vus: 2 };
    next.dataIdentity.digest = "changed"; next.connectionMode = "fresh"; next.statistics.exact = false;
    expect(compareStressReports(base, next)).toMatchObject({ directlyComparable: false,
      mismatches: expect.arrayContaining(["target", "environment", "load", "connection", "data", "statistics"]) });
  });
  it("never invents percentages or F6 metrics for zero or historical baselines", () => {
    const base = report(), next = report(); next.runId = "candidate"; base.rps = { availability: "available", value: 0 };
    expect(compareStressReports(base, next)).toMatchObject({ metrics: { rps: { absolute: 1, relative: null } } });
    const old = computeReport([], { concurrency: 1, startedAt: 0, finishedAt: 1000 }); old.projectId = "project";
    expect(compareStressReports(parseStressReport(old), next)).toMatchObject({ directlyComparable: false, metrics: { iterationP95Ms: { base: null, absolute: null, relative: null } } });
    // Removing the eligibility guard must fail for each available historical proof of no samples.
    const { eligibleCompletedAttempts: _eligible, ...fromWindow } = old;
    const { measurementWindow: _window, ...fromTotal } = fromWindow;
    for (const empty of [old, fromWindow, fromTotal]) {
      expect(compareStressReports(next, parseStressReport(empty))).toMatchObject({ metrics: {
        rps: { base: 1, candidate: null, absolute: null, relative: null }, p95Ms: { candidate: null, absolute: null, relative: null },
      } });
    }
    const recordedZero = { ...computeReport([{ requestStarted: true, requestCompleted: true, requestTimeMs: 10, status: 200, ok: true }], { concurrency: 1, startedAt: 0, finishedAt: 1000 }), projectId: "project", rps: 0 };
    const { eligibleCompletedAttempts: _zeroEligible, measurementWindow: _zeroWindow, ...unknownQualificationZero } = recordedZero;
    for (const zero of [recordedZero, unknownQualificationZero]) {
      expect(compareStressReports(parseStressReport(zero), next)).toMatchObject({ metrics: { rps: { base: 0, candidate: 1, absolute: 1, relative: null } } });
    }
    next.rps = { availability: "unavailable", reason: "no-data" };
    expect(compareStressReports(base, next)).toMatchObject({ metrics: { rps: { candidate: null, absolute: null, relative: null } } });
  });
  it("exports honest incomplete conclusions and escaped readable content without remote resources", () => {
    const value = report(); value.verdict = { status: "incomplete", passed: false, violations: [] };
    value.completeness.load = { complete: false, reasons: ["dropped"] }; value.iterations.planned = 2; value.iterations.dropped = 1;
    value.nodes = [{ key: 'flow/node', workflowId: 'flow', nodeId: 'node-1', other: false, visits: 1, passed: 1, failed: 0, aborted: 0, skipped: 0, requests: value.requests, requestLatency: value.latency, nodeLatency: value.latency }];
    value.lifecycle = [{ role: 'setup', vuId: null, state: 'passed', durationMs: 0.0000001 }];
    value.timeline.buckets = [{ startOffsetMs: 0, endOffsetMs: 1000, rps: value.rps, caseRows: value.caseRows, requests: value.requests, httpExchanges: value.httpExchanges, latency: value.latency,
      sources: [{ phase: 'measurement', stageId: null, caseRows: value.caseRows, requests: value.requests, httpExchanges: value.httpExchanges }] }];
    const original = JSON.stringify(value);
    const html = renderStressHtml(value, compareStressReports({ ...value, runId: "baseline" }, value));
    // Readable defaults, rather than raw metadata JSON, must explain this actual rendered report.
    expect(html).toContain('<html lang="zh-CN">');
    expect(html).toContain('压测报告'); expect(html).toContain('逻辑迭代'); expect(html).toContain('协议请求');
    const configuration = html.match(/<section[^>]*data-section="configuration"[\s\S]*?<\/section>/)?.[0];
    expect(configuration).toContain('负载模型'); expect(configuration).toContain('工作流');
    expect(configuration).toContain('<table>'); expect(configuration).not.toContain('<pre>');
    expect(html).toMatch(/<details class="raw-data"><summary>/);
    expect(html).not.toMatch(/<details class="raw-data"[^>]*\bopen\b/);
    expect(html.match(/<section[^>]*data-section="nodes"[\s\S]*?<\/section>/)?.[0]).toContain('node-1');
    expect(html.match(/<section[^>]*data-section="lifecycle"[\s\S]*?<\/section>/)?.[0]).toContain('1e-7 ms');
    expect(html).toContain('仅1个时间桶'); expect(html).toContain('距运行开始的时间（秒）');
    expect(html).toContain('<circle'); expect(html).not.toContain('<rect'); expect(html).not.toContain('<polyline');
    expect(html).toContain('时间桶来源明细'); expect(JSON.stringify(value)).toBe(original);
    expect(html).toContain("incomplete"); expect(html).toContain("dropped");
    expect(html).toContain("flow&lt;script&gt;alert(1)&lt;/script&gt;"); expect(html).not.toContain("flow<script>");
    expect(html).toContain("Timeline"); expect(html).toContain("Phases"); expect(html).toContain("Nodes"); expect(html).toContain("Failure evidence");
    expect(html).not.toMatch(/<(?:script|link)[^>]*(?:src|href)=["']https?:/i);
    // Lack of the new integrity evidence must not be converted into a complete claim.
    const legacy = parseStressReport(computeReport([{ requestStarted: true, requestCompleted: true, requestTimeMs: 10, status: 200, ok: true }], { concurrency: 1, startedAt: 0, finishedAt: 1000 }));
    const legacyHtml = renderStressHtml(legacy), legacyFlagHtml = renderStressHtml({ ...legacy, incomplete: false });
    expect(legacyHtml).toContain("Integrity: not collected"); expect(legacyHtml).not.toContain("Integrity: complete");
    expect(legacyFlagHtml).toContain("Integrity: not collected"); expect(legacyFlagHtml).not.toContain("Integrity: complete");
    expect(legacyFlagHtml).toContain("Legacy incomplete flag: false"); expect(legacyFlagHtml).toContain('class="verdict" data-status="passed"');
    const arrival = report(); arrival.plan.load = { kind: 'constant-arrival', rate: 0.6 }; arrival.plan.termination = { durationMs: 1000 };
    arrival.load.plannedDurationMs = 1000;
    expect(renderStressHtml(arrival)).toContain('fewer than 20 planned slots');
    expect(renderStressHtml(arrival)).toContain('cannot verify 5%');
    arrival.plan.load = { kind: 'stages', executor: 'arrival', startTarget: 1, stages: [{ id: 'short', durationMs: 1000, target: 1 }] };
    expect(renderStressHtml(arrival)).toContain('fewer than 20 planned slots');
    arrival.iterations.planned = 20; arrival.completeness.load = { complete: false, reasons: ['dropped'] }; arrival.iterations.dropped = 1;
    expect(renderStressHtml(arrival)).toContain('incomplete, dropped or saturated');
    arrival.iterations.dropped = 0; arrival.completeness.load = { complete: true, reasons: [] };
    expect(renderStressHtml(arrival)).not.toContain('cannot verify 5%');
    expect(legacyHtml).not.toContain('planned slots');
    const unknownCodes = structuredClone(value);
    unknownCodes.errorKinds = Object.fromEntries([['constructor', 1], ['__proto__', 1]]);
    expect(() => renderStressHtml(unknownCodes)).not.toThrow();
    expect(renderStressHtml(unknownCodes)).toContain('<td>constructor</td>');
    expect(renderStressHtml(unknownCodes)).toContain('<td>__proto__</td>');
    // Two observed buckets separated by an unobserved interval must remain two real points.
    const sparse = structuredClone(value), firstBucket = sparse.timeline.buckets[0]!;
    sparse.timeline.buckets.push({ ...structuredClone(firstBucket), startOffsetMs: 10000, endOffsetMs: 11000 });
    const sparseHtml = renderStressHtml(sparse);
    expect.soft(sparseHtml.match(/<polyline /g) ?? []).toHaveLength(0);
    expect(sparseHtml.match(/<circle /g) ?? []).toHaveLength(4);
    sparse.timeline.buckets[1]!.startOffsetMs = 1000; sparse.timeline.buckets[1]!.endOffsetMs = 2000;
    expect(renderStressHtml(sparse).match(/<polyline /g) ?? []).toHaveLength(2);
    const statistics = html.match(/<section[^>]*data-section="statistics"[\s\S]*?<\/section>/)?.[0];
    for (const label of ['最小值（ms）', '平均值（ms）', '最大值（ms）']) expect.soft(statistics).toContain(`>${label}</span>`);
    for (const [availability, label] of [['available', '可用'], ['partial', '部分可用'], ['unavailable', '不可用']] as const) {
      const known = { ...value, safety: { targetOrigins: [], availability } };
      const host = renderStressHtml(known).match(/<section[^>]*data-section="host"[\s\S]*?<\/section>/)?.[0];
      expect.soft(host).toContain(`>${label}</span>`);
    }
    const previousTz = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      const timed = { ...value, startedAt: 0, finishedAt: 1782864000123 };
      const frozen = renderStressHtml(timed);
      expect.soft(frozen).toContain('1969-12-31 19:00:00.000 UTC-05:00');
      expect.soft(frozen).toContain('2026-06-30 20:00:00.123 UTC-04:00');
      expect.soft(frozen).toContain('title="0"'); expect.soft(frozen).toContain('title="1782864000123"');
      const outsideDate = renderStressHtml({ ...timed, startedAt: 1e20 });
      expect.soft(outsideDate).toContain('时间超出可读范围'); expect.soft(outsideDate).toContain('title="100000000000000000000"');
    } finally { if (previousTz === undefined) delete process.env.TZ; else process.env.TZ = previousTz; }
    const fingerprint = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const identified = { ...value, definitionRevision: fingerprint, target: { ...value.target, inputs: { definitionRevision: fingerprint } } };
    const identityBefore = JSON.stringify(identified);
    const identityConfig = renderStressHtml(identified).match(/<section[^>]*data-section="configuration"[\s\S]*?<\/section>/)?.[0];
    expect.soft(identityConfig).toContain('定义指纹'); expect.soft(identityConfig).toContain('Definition fingerprint');
    expect.soft(identityConfig).toContain('01234567…cdef');
    expect.soft(identityConfig).toContain(`<code class="fingerprint-full">${fingerprint}</code>`);
    expect.soft(identityConfig).toContain('环境定义指纹');
    expect.soft(identityConfig).toContain(`<code class="fingerprint-full">${value.environmentFingerprint}</code>`);
    expect.soft(identityConfig?.match(/<details class="fingerprint">/g) ?? []).toHaveLength(2);
    expect(identityConfig).toContain(`<td>${fingerprint}</td>`); // inputs.definitionRevision remains a full business value.
    expect(JSON.stringify(identified)).toBe(identityBefore);
  });
});
