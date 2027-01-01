// @vitest-environment jsdom
import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { DebugResult, SafeExecutionEvidence } from '@apitern/core';
import { resolveRequestSettings } from '@apitern/core/schema';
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
  it('locates the failed assertion within the selected outcome, not a passing status check or another row',async()=>{
    const report=result();
    report.outcomes=[0,1].map(index=>({...report.outcomes[0]!,row:index,passed:false,failureKind:'assertion' as const,
      assertions:[{pass:true,message:'HTTP 200'},{pass:false,message:'JSON error '+index}]}));
    const wrapper=mount(ResponseViewer,{attachTo:document.body,props:{result:report},global:{plugins:[language()]}});
    try {
      expect(wrapper.vm.revealEvidence({panel:'assertions',index:1})).toBe(true);
      await flushPromises();
      expect(document.activeElement).toBe(wrapper.get('[data-outcome="1"][data-failed="true"]').element);
      expect(document.activeElement?.textContent).toContain('JSON error 1');
    } finally { wrapper.unmount(); }
  });
  it('focuses the exact exchange after an analysis jump and never opens an empty assertion table for that request', async () => {
    const report=result();
    report.exchanges.push({...report.exchanges[0]!,order:2,hopIndex:1});
    const wrapper=mount(ResponseViewer,{attachTo:document.body,props:{result:report},global:{plugins:[language()]}});
    try {
      expect(wrapper.vm.revealEvidence({panel:'exchanges',order:2})).toBe(true);
      await flushPromises();
      expect(document.activeElement).toBe(wrapper.get('[data-testid="response-exchange-2"]').element);
      expect(wrapper.vm.revealEvidence({panel:'assertions',index:0})).toBe(true);
      await flushPromises();
      expect(document.activeElement).toBe(wrapper.get('[data-testid="response-exchange-1"]').element);
      expect(wrapper.vm.revealEvidence({panel:'exchanges',order:3})).toBe(false);
      expect(wrapper.vm.revealEvidence({panel:'assertions',index:99})).toBe(false);
    } finally { wrapper.unmount(); }
  });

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
    await wrapper.setProps({ result: { ...failed, outcomes: [], error: 'credential-unavailable', errorName: 'CredentialError' } });
    expect(wrapper.get('[data-testid="response-terminal-error"]').text()).toContain('凭据不可用，请检查绑定');
    for (const [error, label] of [
      ['请求失败（unknown）: Invalid upload media type.', '上传文件的媒体类型无效'],
      ['A request file path is empty.', '请选择上传文件'],
      ['A request file source changed while it was being captured.', '文件已变更'],
      ['The request exceeds the configured total upload limit.', '超出总上传限制'],
    ] as const) {
      await wrapper.setProps({ result: { ...failed, outcomes: [], error } });
      const reason = wrapper.get('[data-testid="response-terminal-error"]').text();
      expect(reason).toContain(label);
      expect(reason).not.toContain('unknown');
    }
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

  it('uses recorded verdicts and preserves trailing script assertions when a response cannot be resolved', async () => {
    const failed = result();
    failed.run = { ...failed.run, passed: 0, failed: 1 };
    failed.failureKind = 'config';
    failed.outcomes = [{ ...failed.outcomes[0]!, passed: false, failureKind: 'config', error: '声明式断言配置无效',
      assertions: [{ pass: false, message: 'JSON 断言配置无效' }, { pass: true, message: 'script-ok' }],
      evidence: { ...evidence(), assertions: [{ pass: false, id: preview('id'), op: preview('schema'), selector: preview('{}'),
        code: preview('SCHEMA_RESPONSE'), message: preview('Contract response schema has zero or ambiguous matches') }] } }];
    const wrapper = mount(ResponseViewer, { props: { result: failed }, global: { plugins: [language()] } });
    expect(wrapper.get('[data-testid="response-terminal-error"]').text()).toContain('无法唯一确定响应状态');
    await wrapper.get('[data-testid="response-tab-assertions"]').trigger('click');
    await flushPromises();
    const rows = wrapper.get('[data-testid="response-assertions"]');
    expect(rows.text()).toContain('判定');
    expect(rows.text()).toContain('无法判断');
    expect(rows.text()).toContain('script-ok');
    expect(rows.text()).not.toContain('JSON 断言配置无效');
    expect(wrapper.get('.assertion-summary').text()).toContain('0 失败');
    expect(wrapper.get('.assertion-summary').text()).toContain('1 无法判断');
    await wrapper.setProps({ result: { ...failed, error: 'The request address is invalid for this protocol.' } });
    expect(wrapper.get('[data-testid="response-terminal-error"]').text()).toContain('请求地址');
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

describe('execution console', () => {
  it('opens script failure details in the console even when an HTTP response was recorded', async () => {
    const debug = result();
    debug.failureKind = 'script';
    debug.run.failed = 1;
    debug.run.passed = 0;
    debug.outcomes[0] = { ...debug.outcomes[0]!, passed: false, failureKind: 'script', error: 'Post script failed' };
    debug.console = [{ level: 'error', source: 'post', code: 'script-failed', message: 'Unknown order' }];
    const wrapper = mount(ResponseViewer, { props: { result: debug }, global: { plugins: [language()] } });
    expect(wrapper.get('[data-testid="response-status"]').text()).toBe('HTTP 200');
    await wrapper.get('[data-testid="response-terminal-error"] button').trigger('click');
    expect(wrapper.get('.ant-tabs-tabpane-active').text()).toMatch(/后置脚本.*脚本执行失败.*Unknown order/);
  });

  it('translates recorded diagnostics and leaves code-like script text untouched', async () => {
    const i18n = language(), debug = result();
    debug.console = [
      { level: 'info', code: 'direct', source: 'network', message: 'example.test' },
      { level: 'warn', code: 'tls-unverified', source: 'network', message: '' },
      { level: 'info', code: 'extracted', source: 'extraction', message: 'orderId' },
      { level: 'log', source: 'pre', message: 'network-failed' },
    ];
    const wrapper = mount(ResponseViewer, { props: { result: debug }, global: { plugins: [i18n] } });
    await wrapper.get('[data-testid="response-tab-console"]').trigger('click');
    const rows = wrapper.findAll('[data-testid="console-entry"]');
    expect(rows[0]!.text()).toMatch(/直连.*example.test/);
    expect(rows[1]!.text()).toContain('证书校验已关闭');
    expect(rows[2]!.text()).toMatch(/提取并发布.*orderId/);
    expect(rows[3]!.get('.console-message').text()).toBe('network-failed');
    i18n.global.locale.value = 'en';
    await flushPromises();
    expect(rows[0]!.text()).toMatch(/Direct.*example.test/);
    expect(rows[1]!.text()).toContain('Certificate verification disabled');
  });

  it('distinguishes missing, empty, omitted and failed capture, including partial results', async () => {
    const debug = result();
    const wrapper = mount(ResponseViewer, { props: { result: debug }, global: { plugins: [language()] } });
    const tab = wrapper.get('[data-testid="response-tab-console"]');
    expect(tab.text()).toBe('控制台');
    await tab.trigger('click');
    const panel = () => wrapper.get('[data-testid="response-console"]');
    expect(panel().text()).toContain('未采集');
    await wrapper.setProps({ result: { ...debug, consoleStatus: 'captured' } });
    expect(panel().text()).toContain('没有日志');
    await wrapper.setProps({ result: { ...debug, consoleStatus: 'omitted' } });
    expect(panel().text()).toContain('已省略');
    await wrapper.setProps({ result: { ...debug, consoleStatus: 'failed', consoleOmitted: 3,
      console: [{ level: 'error', source: 'post', message: 'partial output' }] } });
    expect(panel().text()).toContain('采集失败');
    expect(panel().text()).toContain('已省略 3 条');
    expect(panel().get('[data-testid="console-entry"]').text()).toContain('partial output');
  });

  it('keeps event order, timestamp precision, readable stages and a bounded preview of long messages', async () => {
    const i18n = language(), debug = result();
    const at = '2026-12-01T09:00:00.123+08:00';
    const long = 'start\n' + '中'.repeat(1024) + ' end';
    debug.console = [
      { level: 'debug', source: 'pre', scope: 'module', at, rowIndex: 0, message: long, truncated: true },
      { level: 'warn', source: 'extraction', rowIndex: 1, message: 'value' },
    ];
    const wrapper = mount(ResponseViewer, { props: { result: debug }, global: { plugins: [i18n] } });
    await wrapper.get('[data-testid="response-tab-console"]').trigger('click');
    const [first, second] = wrapper.findAll('[data-testid="console-entry"]');
    expect(first!.get('time').attributes('datetime')).toBe(at);
    expect(first!.get('.console-source').text()).toContain('模块');
    for (const part of ['01:00:00.123 UTC', '调试', '前置脚本', '第 1 行', '已截断', 'start']) expect(first!.text()).toContain(part);
    expect(first!.text()).not.toContain(' end');
    await first!.get('[data-testid="console-expand"]').trigger('click');
    expect(first!.get('.console-message').text()).toBe(long);
    expect(second!.find('time').exists()).toBe(false);
    for (const part of ['警告', '提取', '第 2 行']) expect(second!.text()).toContain(part);
    i18n.global.locale.value = 'en';
    await flushPromises();
    expect(first!.get('.console-source').text()).toContain('Module');
    for (const part of ['Debug', 'Pre-request', 'Row 1', 'Truncated']) expect(first!.text()).toContain(part);
  });

  it('copies only matches, reports clipboard failures and clears reversibly without mutating the run', async () => {
    const debug = result();
    debug.console = [
      { level: 'warn', source: 'pre', scope: 'folder', message: 'Order A' },
      { level: 'log', source: 'script', message: 'Order B' },
      { level: 'warn', source: 'network', message: 'Other' },
    ];
    const wrapper = mount(ResponseViewer, { props: { result: debug }, global: { plugins: [language()] } });
    await wrapper.get('[data-testid="response-tab-console"]').trigger('click');
    const panel = () => wrapper.get('[data-testid="response-console"]');
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { if (copied) throw Error('denied'); copied = text; },
    } });
    try {
      await panel().get('[data-testid="console-level"]').setValue('warn');
      await panel().get('[data-testid="console-search"]').setValue('order');
      expect(panel().findAll('[data-testid="console-entry"]')).toHaveLength(1);
      await panel().get('[data-testid="console-search"]').setValue('文件夹');
      expect(panel().get('[data-testid="console-entry"]').text()).toContain('Order A');
      await panel().get('[data-testid="console-copy"]').trigger('click');
      await flushPromises();
      expect(copied).toContain('Order A');
      expect(copied).toContain('警告');
      expect(copied).toContain('文件夹');
      expect(copied).not.toMatch(/Order B|Other/);
      expect(panel().text()).toContain('已复制');
      await panel().get('[data-testid="console-copy"]').trigger('click');
      await flushPromises();
      expect(panel().text()).toContain('复制失败');
      await panel().get('[data-testid="console-search"]').setValue('missing');
      expect(panel().text()).toContain('没有匹配');
      expect(panel().get('[data-testid="console-copy"]').attributes('disabled')).toBeDefined();
      await panel().get('[data-testid="console-search"]').setValue('order');
      await panel().get('[data-testid="console-clear"]').trigger('click');
      expect(panel().text()).not.toContain('Order A');
      expect(debug.console).toHaveLength(3);
      await panel().get('[data-testid="console-restore"]').trigger('click');
      expect(panel().text()).toContain('Order A');
      await panel().get('[data-testid="console-clear"]').trigger('click');
      await wrapper.setProps({ result: { ...debug, runId: 'new-run', console: [{ level: 'info', message: 'new entry' }] } });
      expect(panel().text()).toContain('new entry');
      expect(panel().find('[data-testid="console-restore"]').exists()).toBe(false);
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});

describe('safe run evidence', () => {
  it('keeps a legacy report readable without inspecting or rerunning an absent identity', async () => {
    const proof = evidence();
    Reflect.deleteProperty(proof, 'identity');
    proof.request!.headers = preview('{"x-marker":"legacy-header"}');
    const inspect = vi.fn(), rerun = vi.fn();
    const panel = mount(CaseEvidencePanel, { props: { evidence: proof, inspect, rerun }, global: { plugins: [language()] } });
    await flushPromises();
    expect(panel.findAll('.timeline-item').map(block => block.text()).join(' ')).toContain('legacy-header');
    await panel.setProps({ evidence: { state: 'collected', request: { method: 'GET' }, response: { status: 202 } } as SafeExecutionEvidence });
    expect(panel.get('.status-badge').text()).toContain('202');
    expect(panel.get('.method-badge').text()).toBe('GET');
    expect(inspect).not.toHaveBeenCalled();
    for (const id of ['locate', 'rerun', 'fingerprint']) expect(panel.find(`[data-testid="evidence-${id}"]`).exists()).toBe(false);
  });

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

  it('keeps location but explains why a different revision cannot replay a saved suite row', async () => {
    const rerun = vi.fn();
    const proof = evidence();
    const inspect = async () => ({available:true,changed:true,definitionRevision:'next'});
    const panel=mount(CaseEvidencePanel, {props:{evidence:proof, inspect, rerun, rerunScope:'Orders'}, global:{plugins:[language()]}});
    await flushPromises();
    expect(panel.get('[data-testid=evidence-rerun]').attributes()).toHaveProperty('disabled');
    expect(panel.get('[data-testid=suite-replay-issue]').text()).toContain('重新运行套件');
    expect(panel.find('[data-testid=evidence-revision-changed]').exists()).toBe(false);
    await panel.get('[data-testid=evidence-locate]').trigger('click');
    expect(panel.emitted('locate')).toHaveLength(1);
    expect(rerun).not.toHaveBeenCalled();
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
