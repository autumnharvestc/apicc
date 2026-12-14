// @vitest-environment jsdom
import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { DebugResult, SafeExecutionEvidence } from '@apicc/core';
import { resolveRequestSettings } from '@apicc/core/schema';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import ResponseViewer from '../../../src/renderer/src/components/ResponseViewer.vue';
import CaseEvidencePanel from '../../../src/renderer/src/components/CaseEvidencePanel.vue';

const originalStyle = window.getComputedStyle;
beforeAll(() => {
  window.getComputedStyle = element => originalStyle.call(window, element);
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (media: string) => ({
    media, matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }) });
});
afterAll(() => { window.getComputedStyle = originalStyle; });
enableAutoUnmount(afterEach);
function language() {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  return i18n;
}
const preview = (text: string) => ({ text, truncated: false });
const locator = { collectionId: 'orders', folderIds: [], apiId: 'update', caseId: '__debug_request__', scope: 'base' };
const evidence = (): SafeExecutionEvidence => ({
  identity: { projectId: 'p', definitionRevision: '9876543210abcdef'.repeat(4), rowIndex: 0, locator },
  state: 'collected', truncated: false, scriptDiagnostics: 'not-collected',
  timings: { requestMs: 0, scriptMs: 0.002, iterationMs: 0.657999999995809 },
  request: { method: 'GET', protocol: 'http', url: preview('https://test.invalid'), headers: preview('{}'), body: preview('') },
});
function result(): DebugResult {
  const startedAt = '2026-12-01T01:00:00.123Z', finishedAt = '2026-12-01T01:00:00.456Z';
  return {
    runId: 'debug-12', source: { sourceKind: 'unavailable' }, sourceProjectRevision: 'revision', executionSnapshotRevision: 'snapshot',
    mode: 'request', startedAt, finishedAt, run: { collectionName: 'Orders', envName: 'QA', startedAt, finishedAt, total: 1, passed: 1, failed: 0 },
    outcomes: [{ apiName: '订单', caseName: 'Debug request', caseId: '__debug_request__', passed: true, durationMs: 333, assertions: [] }],
    exchanges: [{ source: { sourceKind: 'unavailable' }, rowIndex: 0, hopIndex: 0, order: 1, transportState: 'responded',
      settings: resolveRequestSettings(), startedAt, finishedAt, durationMs: 333,
      response: { status: 200, headers: [], cookies: [], body: { kind: 'text', text: 'order A', contentBytes: 7, truncated: false } } }],
    exchangeTotal: 1, omittedExchangeCount: 0,
    replay: { mode: 'request', sourceKind: 'asset', parameters: {}, fields: [], available: false }, console: [], warnings: [],
  };
}

describe('response ownership and failures', () => {
  it('marks previous data in either layout, restores the verdict and keeps the actual execution context', async () => {
    const i18n = language();
    const wrapper = mount(ResponseViewer, { props: { result: result(), executionLocation: 'Linux 代理' }, global: { plugins: [i18n] } });
    expect(wrapper.get('[data-testid="response-outcome"]').text()).toBe('通过');
    await wrapper.setProps({ stale: true });
    expect(wrapper.get('[data-testid="response-stale"]').text()).toContain('上次结果');
    expect(wrapper.get('[data-testid="response-status"]').classes()).not.toContain('tone-pass');
    expect(wrapper.get('.response-summary').text()).not.toContain('通过');
    expect(wrapper.get('[data-testid="response-body"]').text()).toBe('order A');
    await wrapper.setProps({ expanded: false });
    expect(wrapper.get('[data-testid="response-compact-status"]').text()).toContain('上次结果');
    expect(wrapper.find('[data-testid="response-status"]').exists()).toBe(false);
    i18n.global.locale.value = 'en';
    await flushPromises();
    expect(wrapper.get('[data-testid="response-stale"]').text()).toContain('Previous result');
    await wrapper.setProps({ stale: false, expanded: true });
    expect(wrapper.find('[data-testid="response-stale"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="response-outcome"]').text()).toBe('Passed');
    await wrapper.get('[data-testid="response-tab-exchanges"]').trigger('click');
    const info = wrapper.get('[data-testid="response-run-context"]').text();
    for (const fact of ['debug-12', 'QA', 'Linux 代理', '01:00:00.123 UTC', '01:00:00.456 UTC']) expect(info).toContain(fact);
  });

  it('distinguishes sending, cancellation and errors with no result from first use', async () => {
    const wrapper = mount(ResponseViewer, { global: { plugins: [language()] } });
    expect(wrapper.get('[data-testid="response-empty"]').text()).toContain('点击「发送」');
    await wrapper.setProps({ sending: true, cancelling: true });
    expect(wrapper.text()).toContain('取消中');
    expect(wrapper.text()).not.toContain('发送中');
    await wrapper.setProps({ sending: false, cancelling: false, cancelled: true, error: '本次本机运行已取消。' });
    expect(wrapper.get('[data-testid="response-error"]').text()).toContain('本次本机运行已取消。');
    expect(wrapper.find('[data-testid="response-empty"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('查看详情');
    await wrapper.setProps({ expanded: false });
    expect(wrapper.get('[data-testid="response-compact-status"]').text()).toContain('已取消');
    await wrapper.setProps({ expanded:true, error:null, cancelled:true, result:{...result(),failureKind:'aborted',error:'Invocation cancelled'} });
    expect(wrapper.text()).not.toContain('Invocation cancelled');
    expect(wrapper.text()).toContain('已取消');
    await wrapper.setProps({ expanded: true, cancelled: false, error: '地址无效', result: result() });
    expect(wrapper.get('[data-testid="response-error"]').text()).toBe('地址无效');
    expect(wrapper.get('.response-summary').text()).not.toContain('通过');
    expect(wrapper.text()).not.toContain('查看详情');
    await wrapper.setProps({ expanded: false, stale: true });
    expect(wrapper.get('[data-testid="response-stale"]').text()).toContain('上次结果');
    expect(wrapper.get('[data-testid="response-compact-status"]').text()).toContain('地址无效');
  });

  it('surfaces the failed row cause, links to actual evidence, and never infers server delivery from absent exchanges', async () => {
    const failed = result();
    failed.run = { ...failed.run, passed: 0, failed: 1 };
    failed.failureKind = 'config';
    failed.outcomes = [{ ...failed.outcomes[0]!, passed: false, failureKind: 'config', error: '路径参数 item 缺少值', evidence: evidence() }];
    failed.exchanges = []; failed.exchangeTotal = 0;
    const wrapper = mount(ResponseViewer, { props: { result: failed }, global: { plugins: [language()] } });
    const error = wrapper.get('[data-testid="response-terminal-error"]');
    expect(error.text()).toContain('配置错误');
    expect(error.text()).toContain('路径参数 item 缺少值');
    expect(wrapper.text()).toContain('没有可显示的交换记录');
    expect(wrapper.text()).not.toContain('未发送');
    expect(wrapper.find('[data-testid="response-copy"]').exists()).toBe(false);
    await error.get('button').trigger('click');
    expect(wrapper.get('.ant-tabs-tabpane-active [data-testid="case-evidence"]').text()).toContain('订单');
    await wrapper.setProps({ result: { ...failed, outcomes: [], error: '凭据不可用' } });
    expect(wrapper.get('[data-testid="response-terminal-error"]').text()).toContain('凭据不可用');
    expect(wrapper.get('[data-testid="response-terminal-error"]').find('button').exists()).toBe(false);
  });

  it('links assertion failures to failed assertions while preserving the HTTP response and user case name', async () => {
    const failed = result();
    failed.mode = 'case';
    failed.failureKind = 'assertion';
    failed.outcomes = [{ ...failed.outcomes[0]!, passed: false, caseId: 'my-case', caseName: 'Free request',
      assertions: [{ pass: false, message: '订单金额应为 12' }], failureKind: 'assertion' }];
    const wrapper = mount(ResponseViewer, { props: { result: failed }, global: { plugins: [language()] } });
    expect(wrapper.get('[data-testid="response-case-name"]').text()).toBe('Free request');
    expect(wrapper.get('[data-testid="response-status"]').text()).toBe('HTTP 200');
    const error = wrapper.get('[data-testid="response-terminal-error"]');
    expect(error.text()).toContain('断言失败');
    expect(error.text()).toContain('订单金额应为 12');
    await error.get('button').trigger('click');
    expect(wrapper.get('.ant-tabs-tabpane-active [data-testid="response-assertions"]').text()).toContain('订单金额应为 12');
  });

  it('shows the transport cause and keeps sub-millisecond timings distinct from zero', async () => {
    const failed = result();
    failed.run = { ...failed.run, passed: 0, failed: 1 };
    failed.failureKind = 'transport';
    failed.outcomes[0]!.passed = false;
    failed.exchanges[0] = { ...failed.exchanges[0]!, transportState: 'failed', failureStage: 'connect',
      failureCode: 'ECONNREFUSED', durationMs: 0.002, response: undefined };
    const wrapper = mount(ResponseViewer, { props: { result: failed }, global: { plugins: [language()] } });
    const error = wrapper.get('[data-testid="response-terminal-error"]');
    expect(error.text()).toContain('传输失败');
    expect(error.text()).toContain('ECONNREFUSED');
    expect(wrapper.get('[data-testid="response-time"]').text()).toContain('<0.01 ms');
    await error.get('button').trigger('click');
    expect(wrapper.get('.ant-tabs-tabpane-active').text()).toContain('连接');
  });

  it('selects evidence for the failing row first and keeps successful rows available', async () => {
    const failed = result();
    failed.mode = 'case';
    failed.run = { ...failed.run, total: 2, failed: 1 };
    failed.outcomes = [0, 1].map(row => ({
      ...failed.outcomes[0]!, caseName: '验证订单', row, passed: row === 0,
      ...(row === 1 ? { failureKind: 'http' as const, error: '订单未找到' } : {}),
      evidence: { ...evidence(), identity: { ...evidence().identity, rowIndex: row } },
    }));
    failed.exchanges[0]!.response!.status = 503;
    const wrapper = mount(ResponseViewer, { props: { result: failed }, global: { plugins: [language()] } });
    expect(wrapper.get('[data-testid="response-status"]').text()).toBe('HTTP 503');
    expect(wrapper.get('[data-testid="response-body"]').text()).toBe('order A');
    expect(wrapper.get('[data-testid="response-terminal-error"]').text()).toContain('订单未找到');
    await wrapper.get('[data-testid="response-tab-evidence"]').trigger('click');
    const picker = wrapper.get<HTMLSelectElement>('[data-testid="response-evidence-row"]');
    expect(picker.element.selectedOptions[0]?.textContent).toContain('2');
    expect(wrapper.get('[data-testid="evidence-row"] dd').text()).toBe('2');
    await picker.setValue('0');
    expect(wrapper.get('[data-testid="evidence-row"] dd').text()).toBe('1');
  });

  it('localizes synthetic names and suppresses debug-only identifiers, blank facts and dead controls', async () => {
    const debug = result();
    debug.outcomes[0]!.evidence = evidence();
    const i18n = language();
    const wrapper = mount(ResponseViewer, { props: { result: debug }, global: { plugins: [i18n] } });
    expect(wrapper.get('[data-testid="response-case-name"]').text()).toBe('调试请求');
    await wrapper.get('[data-testid="response-tab-evidence"]').trigger('click');
    const panel = wrapper.get('[data-testid="case-evidence"]');
    expect(panel.find('[data-testid="evidence-rerun"]').exists()).toBe(false);
    expect(panel.find('.identity-grid').text()).toBe('接口订单');
    expect(panel.find('.timeline-item pre').exists()).toBe(false);
    expect(panel.get('.raw-data').attributes('open')).toBeUndefined();
    expect(panel.get('.raw-data').text()).toContain(debug.outcomes[0]!.evidence!.identity.definitionRevision);
    expect(panel.find('section > [data-testid="evidence-fingerprint"]').exists()).toBe(false);
    expect(panel.findAll('.stat-chip').map(item => item.text())).toEqual(['请求 0 ms', '脚本 <0.01 ms', '迭代 0.66 ms']);
    await wrapper.setProps({ result: { ...debug, mode: 'free', outcomes: [{ ...debug.outcomes[0]!, caseName: 'Free request', apiName: 'Free request' }] } });
    expect(wrapper.get('[data-testid="response-case-name"]').text()).toBe('自由请求');
    expect(wrapper.get('.identity-grid').text()).not.toContain('Free request');
    i18n.global.locale.value = 'en'; await flushPromises();
    expect(panel.findAll('.stat-chip').map(item => item.text())).toContain('Iteration 0.66 ms');
  });
});

describe('safe run evidence', () => {
  it('shows real header pairs, query values and selector fields before raw evidence', () => {
    const proof = evidence();
    proof.request!.headers = preview('{"x-marker":"header-A","set-cookie":["safe-a","safe-b"]}');
    proof.request!.url = preview('https://test.invalid query=[{"key":"tag","value":"a","enabled":true},{"key":"tag","value":"b","enabled":true}]');
    proof.assertions = [{ id: preview('a'), op: preview('equals'), code: preview('MISMATCH'), pass: false,
      selector: preview('{"target":"bodyJson","path":"$.amount","match":"first"}'), message: preview('金额不符') }];
    const panel = mount(CaseEvidencePanel, { props: { evidence: proof }, global: { plugins: [language()] } });
    const view = panel.findAll('.timeline-item').map(block => block.text()).join(' ');
    for (const field of ['请求头', 'header-A', 'safe-a', 'safe-b', 'tag', 'JSON 正文', '$.amount', '首个匹配']) expect(view).toContain(field);
    expect(view).not.toContain('{"');
    expect(view.indexOf('金额不符')).toBeLessThan(view.indexOf('header-A'));
    expect(panel.get('.raw-data').text()).toContain('MISMATCH');
  });

  it('requires both capabilities for rerun, names the target and blocks deleted resources', async () => {
    const proof = evidence();
    const rerun = vi.fn(async () => {});
    const panel = mount(CaseEvidencePanel, { props: { evidence: proof, rerun }, global: { plugins: [language()] } });
    expect(panel.find('[data-testid="evidence-rerun"]').exists()).toBe(false);
    const inspect = async () => ({ available: true, changed: false, definitionRevision: 'r' });
    await panel.setProps({ inspect, evidence: { ...proof, identity: { ...proof.identity, locator: { ...locator, caseId: 'pay' } } } });
    await flushPromises();
    expect(panel.get('[data-testid="evidence-rerun"]').text()).toBe('重跑当前行');
    await panel.get('[data-testid="evidence-rerun"]').trigger('click');
    expect(rerun).toHaveBeenCalledOnce();
    await panel.setProps({ evidence: { ...proof, identity: { projectId: 'p', workflowId: 'checkout', definitionRevision: 'r' } } });
    await flushPromises();
    expect(panel.get('[data-testid="evidence-rerun"]').text()).toBe('重跑工作流条目');
    await panel.setProps({ inspect: async () => ({ available: false, changed: true, definitionRevision: 'new', reason: '目标已删除' }) });
    await flushPromises();
    expect(panel.text()).toContain('目标已删除');
    expect(panel.get('[data-testid="evidence-rerun"]').attributes('disabled')).toBeDefined();
    await panel.setProps({ rerun: undefined });
    expect(panel.find('[data-testid="evidence-rerun"]').exists()).toBe(false);
    expect(panel.find('[data-testid="evidence-locate"]').exists()).toBe(true);
  });
});
