// @vitest-environment jsdom
import { vi, afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { computeReport } from '@apitern/core';
import { StressReportV2Schema, StressReportSchema } from '@apitern/core/schema';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import StressReportView from '../../../src/renderer/src/components/StressReportView.vue';
import { stressV2Report } from '../../helpers/stressV2.js';

const originalStyle = window.getComputedStyle;
beforeAll(() => {
  window.getComputedStyle = element => originalStyle.call(window, element);
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (media: string) => ({ media, matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
});
afterAll(() => { window.getComputedStyle = originalStyle; });
enableAutoUnmount(afterEach);
function language() { const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN'; return i18n; }
const legacy = () => computeReport([{ requestStarted: true, requestCompleted: true, requestTimeMs: 10, status: 200, ok: true }], { concurrency: 1, startedAt: 0, finishedAt: 1000 });

describe('P3b stress presentation', () => {
  it("puts earlier sends and replay risk above a blocked report, including history", async () => {
    const report = stressV2Report(), i18n = language();
    report.safety = { targetOrigins: [{ origin: "https://second.test", confirmation: "rejected", policy: "target_confirmation_required" }] };
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const warning = view.get('[data-testid="stress-blocked-target"]');
    expect(warning.text()).toContain("https://second.test");
    expect(warning.text()).toContain("已发起 1 次 HTTP 交换");
    expect(warning.text()).toContain("可能重复写入");
    const old = legacy();
    old.safety = report.safety;
    old.endpoints = [{ collectionId:"orders", apiId:"create", latency:report.latency,
      requests:report.requests, errors:[], caseFailures:0, ungroupedFailures:0 }];
    await view.setProps({ report: old });
    expect(warning.text()).toContain("已发起 1 个逻辑请求");
    expect(warning.text()).not.toContain("1 次 HTTP 交换");
    i18n.global.locale.value = "en"; await flushPromises();
    expect(warning.text()).toContain("may repeat writes");
    await view.setProps({ report: stressV2Report() });
    expect(view.find('[data-testid="stress-blocked-target"]').exists()).toBe(false);
  });
  it("shows bounded sample context, translated trial labels and the actual log after reopening", async () => {
    const report = stressV2Report(), i18n = language();
    report.consoleSamples = { limit: 2, omitted: 4, samples: [{ vuId: "1", iterationId: "2",
      caseId: "checkout-case", workflowId: "workflow", nodeId: "pay", phase: "measurement",
      status: "captured", entries: [{ at: "2026-12-01T00:00:00.012Z", source: "pre", level: "warn", message: "order <pending>" }] }] };
    const view = mount(StressReportView, { props: { report: JSON.parse(JSON.stringify(report)) }, global: { plugins: [i18n] } });
    const section = view.get('[data-testid="stress-console"]');
    for (const text of ["压测日志采样", "最多 2 组", "未保留 4 组", "迭代 2", "checkout-case", "pay", "order <pending>"]) expect(section.text()).toContain(text);
    expect(section.find("pending").exists()).toBe(false);
    report.load.trial = true;
    await view.setProps({ report });
    expect(section.text()).toContain("试跑日志");
    i18n.global.locale.value = "en"; await flushPromises();
    for (const text of ["Trial logs", "Iteration 2", "order <pending>"]) expect(section.text()).toContain(text);
    await view.setProps({ report: stressV2Report() });
    expect(view.get('[data-testid="stress-console"]').text()).toContain("Not collected");
  });

  it("shows measured endpoint percentiles and expands localized failure groups independently of evidence samples", async () => {
    const report = stressV2Report(), i18n = language();
    report.requests = { started: 6, completed: 6, eligibleCompleted: 6, failed: 6 };
    report.totalRequests = report.failed = 7;
    report.ok = 0;
    report.caseRows = { total: 7, ok: 0, failed: 7, failures: { ...report.caseRows.failures, http: 6, config: 1 } };
    report.failures = report.caseRows.failures;
    report.eligibleFailureCounts = { ...report.caseRows.failures, config: 0 };
    report.statusDist = { 503: 6 };
    report.errorKinds = { HTTP_503: 6, config: 1 };
    report.endpoints = [{ collectionId: "cart", apiId: "pay", label: "支付 <order>", latency: report.latency,
      requests: report.requests, caseFailures: 7, ungroupedFailures: 0, errors: [
        { kind: "http", count: 6, requestFailures: 6, status: 503, sample: { atMs: 12, requestTimeMs: 0.125, vu: 1, iteration: 4 } },
        { kind: "config", count: 1, requestFailures: 0, status: null },
      ] }];
    StressReportV2Schema.parse(report);
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const section = view.get('[data-testid="stress-endpoints"]');
    expect(section.text()).toContain("支付 <order>");
    expect(section.get('tbody th').attributes("title")).toContain("cart / pay");
    expect(section.get('tbody th').text()).toBe("支付 <order>");
    expect(section.findAll("tbody tr")[0]!.findAll("td").map(cell => cell.text())).toEqual(["6", "6", "6", "7", "10 ms", "10 ms", "10 ms"]);
    const details = section.get('[data-testid="endpoint-errors"]');
    expect(details.get("summary").text()).toContain("503");
    expect(details.attributes("open")).toBeUndefined();
    await details.get("summary").trigger("click");
    expect(details.attributes("open")).toBeDefined();
    for (const fact of ["仅保留 1 条", "0.125 ms", "无状态码", "未保留", "配置"]) expect(details.text()).toContain(fact);
    i18n.global.locale.value = "en"; await flushPromises();
    for (const fact of ["Endpoint performance", "Request duration", "No status code", "Only 1 retained", "Not retained"]) expect(section.text()).toContain(fact);
    await view.setProps({ report: stressV2Report() });
    expect(section.text()).toContain("Endpoint details not collected");
  });
  it.each(['legacy', 'v2'] as const)('preserves unknown safety codes even when they collide with status translations in %s', async kind => {
    const report = kind === 'v2' ? stressV2Report() : legacy(), i18n = language();
    report.safety = { availability: 'available', targetOrigins: [{ origin: 'https://literal.test', confirmation: 'http', policy: 'passed' }] };
    if (kind === 'v2') StressReportV2Schema.parse(report); else StressReportSchema.parse(report);
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const safety = () => kind === 'legacy' ? view.get('[data-testid="stress-safety"]') : view.findAll('details').find(detail => detail.get('summary').text() === i18n.global.t('stress.safety'))!;
    const decisions = () => safety().findAll('p').find(p => p.text().includes(' · '))!.text().split(' · ').slice(kind === 'legacy' ? 0 : 1, kind === 'legacy' ? 2 : 3);
    expect(decisions()).toEqual(['http', 'passed']);
    i18n.global.locale.value = 'en'; await flushPromises();
    expect(decisions()).toEqual(['http', 'passed']);
  });
  it('distinguishes the recorded policy cap from the requested and effective run concurrency', () => {
    const report = legacy(), i18n = language(); i18n.global.locale.value = 'en';
    report.safety = { targetOrigins: [{ origin: 'https://business.test', confirmation: 'explicit', policy: 'none', appliedPolicy: { maxConcurrency: 3 } }], run: { requestedConcurrency: 2, effectiveConcurrency: 1, requestedMaxRps: null, effectiveMaxRps: null, connectionMode: 'pooled' } };
    StressReportSchema.parse(report);
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const fields = view.get('[data-testid="stress-safety"]').findAll('dl > div').map(field => [field.get('dt').text(), field.get('dd').text()]);
    expect(fields).toContainEqual(['Policy concurrency limit', '3']);
    expect(fields).toContainEqual(['Requested concurrency limit', '2']); expect(fields).toContainEqual(['Effective concurrency limit', '1']);
  });
  it('labels every node count separately and preserves business IDs, missing latency and the other bucket', async () => {
    const report = stressV2Report(), i18n = language();
    report.nodes = [{ key: 'literal-key', workflowId: 'workflow-business', nodeId: 'passed', other: false, visits: 15, passed: 5, failed: 4, aborted: 3, skipped: 3, requests: { started: 12, completed: 11, eligibleCompleted: 9, failed: 4 }, requestLatency: report.latency, nodeLatency: { availability: 'unavailable', reason: 'no-data' } }, { key: 'other', workflowId: null, nodeId: null, other: true, visits: 0, passed: 0, failed: 0, aborted: 0, skipped: 0, requests: { started: 0, completed: 0, eligibleCompleted: 0, failed: 0 }, requestLatency: { availability: 'unavailable', reason: 'not-collected' }, nodeLatency: report.latency }];
    StressReportV2Schema.parse(report);
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const table = view.get('[data-testid="stress-nodes"]');
    expect(table.findAll('th').map(cell => cell.text())).toEqual(['节点', '访问次数', '通过', '失败', '已中止', '跳过', '请求合格完成', '请求失败', 'HTTP p95', '节点 p95']);
    const first = table.findAll('tbody tr')[0]!;
    expect(first.get("strong").text()).toBe("未记录节点名称");
    expect(first.get("details").attributes("open")).toBeUndefined();
    expect(first.get("details code").text()).toBe("workflow-business / passed");
    expect(first.findAll('td').slice(1).map(cell => cell.text())).toEqual(['15', '5', '4', '3', '3', '9', '4', '10 ms', '无合格样本']);
    expect(table.text()).toContain('其他节点'); expect(table.text()).toContain('未采集');
    i18n.global.locale.value = 'en'; await flushPromises();
    expect(table.text()).toContain('Other nodes'); expect(table.text()).toContain('Eligible requests'); expect(table.text()).toContain('workflow-business / passed');
  });
  it("keeps a configured maximum distinct from observed slots and puts snapshot names ahead of raw IDs", async () => {
    const report = stressV2Report(), i18n = language();
    report.plan.termination = { maxIterations: 2, durationMs: 4000 };
    report.load.stopReason = "user";
    report.nodes = [{ key: "order-key", workflowId: "wf-internal", nodeId: "create", other: false,
      visits: 1, passed: 1, failed: 0, aborted: 0, skipped: 0, requests: report.requests, nodeLatency: report.latency, requestLatency: report.latency }];
    report.nodeLabels = [{ key: "order-key", workflow: "订单链路", node: "创建订单", step: 1 }];
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const limits = view.get('[data-testid="stress-recorded-limits"]');
    expect(limits.text()).toContain("最大逻辑迭代数 2"); expect(limits.text()).toContain("4000 ms");
    expect(view.get('[data-testid="stress-iteration-counts"]').text()).toContain("已调度槽数（启动和丢弃） 1");
    const cell = view.get('[data-testid="stress-nodes"] td');
    expect(cell.get("strong").text()).toBe("订单链路 / 创建订单");
    expect(cell.get("details code").text()).toBe("wf-internal / create");
    i18n.global.locale.value = "en"; await flushPromises();
    expect(limits.text()).toContain("Maximum logical iterations 2");
    expect(cell.get("summary").text()).toBe("Workflow ID / Node ID");
  });
  it('shows lifecycle roles, raw VU IDs, duration and failure kind in named columns without changing the DTO', async () => {
    const report = stressV2Report(), i18n = language();
    report.lifecycle = [{ role: 'vuSetup', vuId: 'passed', state: 'failed', durationMs: 1.234567, failureKind: 'http' }, { role: 'teardown', vuId: null, state: 'passed', durationMs: 0 }];
    report.verdict = { status: 'failed', passed: false, violations: [] }; StressReportV2Schema.parse(report);
    const before = structuredClone(report);
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const table = view.get('[data-testid="stress-lifecycle"]');
    expect(table.findAll('th').map(cell => cell.text())).toEqual(['角色', '虚拟用户', '状态', '耗时', '失败类型']);
    expect(table.findAll('tbody tr')[0]!.findAll('td').map(cell => cell.text())).toEqual(['VU 准备', 'passed', '失败', '1.23 ms', 'HTTP']);
    expect(table.find('[title="1.234567"]').exists()).toBe(true); expect(table.text()).toContain('0 ms');
    i18n.global.locale.value = 'en'; await flushPromises(); expect(table.text()).toContain('Run level'); expect(table.text()).toContain('Not applicable');
    expect(report).toEqual(before);
  });
  it('localizes legacy safety fields and units while retaining unknown decisions and exact origin strings', async () => {
    const report = legacy(), i18n = language();
    report.safety = { availability: 'partial', targetOrigins: [{ origin: 'https://business.test', confirmation: 'explicit', policy: 'custom-business-policy', appliedPolicy: { trustedOrigins: ['https://trusted.test'], deniedOrigins: ['https://denied.test'], maxConcurrency: 3, maxRps: 7 } }], run: { requestedConcurrency: 3, effectiveConcurrency: 2, requestedMaxRps: null, effectiveMaxRps: 7, connectionMode: 'pooled' } };
    report.generator = { availability: 'available', cpuUserMs: 0, cpuSystemMs: 0, rssStartBytes: 2097152, rssPeakBytes: 2097152, cpuPercent: 0, schedulerBacklogMax: 0, eventLoopDelayP95Ms: 0, saturated: false, reasons: [], limits: { cpuPercent: 90, eventLoopDelayP95Ms: 50, schedulerBacklog: 10 } };
    StressReportSchema.parse(report);
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const safety = view.get('[data-testid="stress-safety"]');
    for (const text of ['回环地址', '未采集', '本次显式确认', 'custom-business-policy', 'https://trusted.test', 'https://denied.test', '7 请求/秒', '请求并发上限', '生效并发上限', '连接复用']) expect.soft(safety.text()).toContain(text);
    expect(safety.text()).not.toContain('loopback='); expect(safety.text()).not.toContain('requestedConcurrency=');
    expect(view.get('[data-testid="stress-generator"]').text()).toContain('2 MiB');
    i18n.global.locale.value = 'en'; await flushPromises();
    expect(safety.text()).toContain('Loopback'); expect(safety.text()).toContain('Not collected'); expect(safety.text()).toContain('custom-business-policy');
    expect(safety.text()).toContain('7 requests/s');
  });
  it('distinguishes legacy evidence not collected from an empty retained sample, in both languages', async () => {
    const report = legacy(), i18n = language(); delete report.failureEvidence;
    const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
    const details = view.get('[data-testid="stress-evidence"]');
    expect(details.text()).toContain('未采集'); expect(details.attributes('open')).toBeUndefined();
    await view.setProps({ report: { ...report, failureEvidence: [] } }); expect(details.text()).toContain('没有保留的失败证据'); expect(details.text()).not.toContain('未采集');
    i18n.global.locale.value = 'en'; await flushPromises();
    expect(details.get('summary').text()).toContain('Failure evidence'); expect(details.text()).toContain('No retained failure evidence'); expect(details.text()).not.toContain('失败证据');
  });
});

it('separates actual peaks, caps, early stop and unmeasured historic samples', () => {
  const report = stressV2Report(), i18n = language();
  Object.assign(report.load, { maxVus: 10, peakActiveVus: 2, peakInFlightRequests: 1, stopReason: 'iteration-budget', plannedDurationMs: 30000, measurementDurationMs: 1420 });
  const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
  try {
    expect(view.get('[data-testid="stress-metric-cards"]').text()).toContain('活跃用户峰值');
    expect(view.get('[data-testid="stress-metric-cards"]').text()).toContain('在途请求峰值 1');
    expect(view.get('[data-testid="stress-stop-summary"]').text()).toContain('未覆盖完整计划时长');
    expect(view.get('[data-testid="stress-stop-summary"]').text()).toContain('30000');
    const summary = view.get('[data-testid="stress-conclusion"]').text();
    for (const text of ['目标 1 VU', '用户上限 10 VU', '请求并发上限 1']) expect(summary).toContain(text);
    expect(view.get('.report-heading .times').text()).toContain('UTC');
    expect(view.find('[data-testid="stress-nodes"]').exists()).toBe(false);
  } finally { view.unmount(); }
  const old = stressV2Report();
  delete old.load.peakActiveVus;
  delete old.load.peakInFlightRequests;
  const legacy = mount(StressReportView, { props: { report: old }, global: { plugins: [i18n] } });
  try { expect(legacy.get('[data-testid="stress-metric-cards"]').text()).toContain('在途请求峰值 未采集'); }
  finally { legacy.unmount(); }
});

it('shows arrival rate and starts apart from HTTP throughput in the conclusion', () => {
  const report = stressV2Report();
  report.plan.load = { kind: 'constant-arrival', rate: 2 };
  report.load.actualStartRate = { availability: 'available', value: 1.5 };
  const view = mount(StressReportView, { props: { report }, global: { plugins: [language()] } });
  const summary = view.get('[data-testid="stress-conclusion"]').text();
  for (const text of ['目标 2 迭代/秒', '实际启动 1.5 迭代/秒', '请求/秒']) expect(summary).toContain(text);
});

it('replaces the green bottleneck message with measured generator risks and explains short windows', () => {
  const report = stressV2Report();
  Object.assign(report, {durationMs: 67, generator: { availability: "partial", saturated: true, reasons: ["cpu"], cpuPercent: 149.35435, limits: { cpuPercent: 90 } }});
  report.load.effectiveMaxRps = 5;
  const view = mount(StressReportView, { props: { report }, global: { plugins: [language()] } });
  const summary = view.get('[data-testid="stress-conclusion"]').text();
  expect(summary).toContain("CPU");
  expect(summary).toContain("149.35%");
  expect(summary).toContain("90%");
  expect(summary).toContain("不足 1 秒");
  expect(summary).not.toContain("未发现超标项");
});
it('shows the stop trigger without requiring raw data', () => {
  const report = stressV2Report();
  report.load.stopReason = "auto-stop";
  report.completeness.load = { complete: false, reasons: ["auto-stop"] };
  Object.assign(report.verdict, { passed: false, status: "incomplete" });
  report.load.protection = { reason: "iteration-failure", observed: .75, limit: .3, samples: 20, consecutiveWindows: 2, elapsedMs: 5000 };
  const view = mount(StressReportView, { props: { report }, global: { plugins: [language()] } });
  const summary = view.get('[data-testid="stress-conclusion"]').text();
  expect(view.text()).not.toContain("auto-stop");
  for (const text of ["自动停发", "失败率", "75%", "30%", "连续 2"]) expect(summary).toContain(text);
  expect(summary).not.toContain("未发现超标项");
});

it("shows the business title and offers the exact archived run identity on demand", async () => {
  const report = stressV2Report(), writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { language: "zh-CN", clipboard: { writeText } });
  try {
    const view = mount(StressReportView, { props: { report: { ...report, targetLabel: "订单 / 创建 / 成功" } }, global: { plugins: [language()] } });
    const title = view.get(".report-heading");
    expect(title.text()).toContain("订单 / 创建 / 成功");
    expect(title.find(".run-id").exists()).toBe(false);
    await title.get('[data-testid="copy-stress-id"]').trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(report.runId);
    expect(title.text()).toContain("已复制");
  } finally { vi.unstubAllGlobals(); }
});
