// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { debugVerdict } from '../../src/renderer/src/execution/debugVerdict.js';
import AssertionEditor from '../../src/renderer/src/components/AssertionEditor.vue';
import TestView from '../../src/renderer/src/components/TestView.vue';
import RunView from '../../src/renderer/src/components/RunView.vue';
import StressReportView from '../../src/renderer/src/components/StressReportView.vue';
import { createI18nInstance } from '../../src/renderer/src/i18n/index.js';
import { stressV2Report } from '../helpers/stressV2.js';
enableAutoUnmount(afterEach);
beforeAll(() => {
  localStorage.setItem('apicc.locale', 'zh-CN');
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
});
const global = () => ({ plugins: [createI18nInstance().i18n] });
const assertion = () => ({ id: 'assertion-a', target: 'status', op: 'eq', expected: '200' } as const);
it.each([
  [[true, false], 'failed'], [[false, true], 'failed'], [[true, true], 'passed'],
  [['skip', 'skip'], 'skipped'], [[true, 'skip'], 'incomplete'], [['aborted'], 'aborted'], [[], 'incomplete'],
] as const)('aggregates every execution outcome %j as %s', (rows, expected) => {
  const outcomes = Array.from(rows as readonly unknown[], value => ({
    passed: value === true, skipped: value === 'skip', failureKind: value === 'aborted' ? 'aborted' : undefined,
  }));
  expect(debugVerdict({ outcomes, run: { total: outcomes.length, passed: outcomes.filter(row => row.passed).length,
    failed: 0, skipped: outcomes.filter(row => row.skipped).length } } as Parameters<typeof debugVerdict>[0])).toBe(expected);
});

it('offers only actions supported by the assertion runtime', () => {
  const view = mount(AssertionEditor, { props: { assertions: [assertion()] }, global: global() });
  expect(view.find('[data-testid="assert-enabled-0"]').exists()).toBe(false);
  expect(view.get('[data-testid="assert-delete"]').attributes('disabled')).toBeUndefined();
});
it('a later failed data row fails the whole case', () => {
  const editor = { activeKey: '', sessions: {}, api: { cases: [{ id: 'case-a', scope: 'base' }] } };
  const cases = { selectedCase: { caseId: 'case-a', scope: 'base' } };
  const record = { pending: false, result: { run: { total: 2, passed: 1, failed: 1 }, outcomes: [
    { caseId: 'case-a', row: 0, passed: true }, { caseId: 'case-a', row: 1, passed: false },
  ] } };
  const view = mount(TestView, { props: { editor, cases, pane: 'api-cases', interfaceReady: true, debug: { caseRunFor: () => record }, reportError: () => {} } as any,
    global: { ...global(), stubs: { CasePanel: { template: '<div><slot name="after-cases" /></div>' }, ResponseViewer: true } } });
  expect(view.get('[data-testid="case-run-status"]').attributes('data-tone')).toBe('fail');
  expect(view.get('[data-testid="case-run-status"]').text()).toBe('失败');
  expect(record.result.run.failed).toBe(1);
});
it('a later passing data row cannot overwrite an earlier failure for the same assertion ID', () => {
  const view = mount(AssertionEditor, { props: { assertions: [assertion()], results: [
    { id: 'assertion-a', pass: false, row: 0, actual: '503', expected: '200' },
    { id: 'assertion-a', pass: true, actual: '200', expected: '200' },
  ] }, global: global() });
  expect(view.get('.result-badge').text()).toBe('失败');
  expect(view.find('.assertion-diff').exists()).toBe(true);
  expect(view.text()).toContain('503');
  expect(view.text()).toContain('数据行 1');
  expect(view.text()).toContain('失败证据 1 条');
});
it('a compact fingerprint expands to the complete revision', () => {
  const report = stressV2Report();
  report.definitionRevision = '0123456789abcdef'.repeat(4);
  const view = mount(StressReportView, { props: { report }, global: { ...global(), stubs: { ATable: true } } });
  expect(view.text()).toContain('01234567…cdef');
  expect(view.get('[data-testid="stress-fingerprint"] code').text()).toBe(report.definitionRevision);
});
it('failure navigation skips expanded and measurement rows', async () => {
  const locator = { workspaceId: 'ws', groupId: 'group', projectId: 'project', collectionId: 'collection' };
  const project = { workspaceId: 'ws', groupId: 'group', projectId: 'project' };
  const root = 'synthetic-root';
  let scrolled: HTMLElement | undefined;
  const oldScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function() { scrolled = this; };
  try {
    const run = { target: locator, targetRoot: root, resultEnvironmentId: null, running: false, result: {
      projectId: 'project', collectionName: 'Module', startedAt: '2026-12-11T00:00:00.000Z', finishedAt: '2026-12-11T00:00:00.100Z',
      total: 2, passed: 1, failed: 1, cases: [
        { apiId: 'api-a', caseId: 'case-a', scope: 'base', apiName: 'First API', caseName: 'First case', row: 0, passed: true, durationMs: 1, assertions: [] },
        { apiId: 'api-b', caseId: 'case-b', scope: 'base', apiName: 'Second API', caseName: 'Second case', row: 1, passed: false, durationMs: 2, assertions: [{ pass: false, message: 'second-failed' }] },
      ],
    } };
    const view = mount(RunView, { attachTo: document.body, props: { api: {}, projectLocator: project, environmentId: null, selectedCollectionLocator: locator,
      workspace: { root, tree: { kind: 'root', children: [] } }, run, editor: {}, debug: {}, cases: {}, testing: {}, workflowDesign: {}, stress: {}, readOnly: false, reportError: () => {} } as any,
      global: { ...global(), stubs: { LocalRunLaunch: { emits: ['selection'], mounted() { this.$emit('selection', 'module', 'collection'); }, template: '<div />' }, CaseEvidencePanel: true } } });
    await flushPromises();
    await view.findAll('.ant-table-row-expand-icon')[0]!.trigger('click');
    await flushPromises();
    await view.get('[data-testid="run-failure-c1"]').trigger('click');
    await flushPromises();
    expect(scrolled).toBeDefined();
    expect(scrolled).toBe(view.get('.row-located').element);
    expect(view.get('.row-located').text()).toContain('Second API');
  } finally { HTMLElement.prototype.scrollIntoView = oldScroll; }
});
