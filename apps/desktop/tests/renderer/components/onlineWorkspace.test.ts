// @vitest-environment jsdom
// M3-B 任务 3 组件测试：OnlineApiEditor（在线接口编辑/只读/坏数据 problems/引导文案）、
// OnlineConflictDialog（裁定 C 冲突两选项）、OnlineMigrateDialog（裁定 D 进度+结果清单）、
// TopBar 工作区名显示（多工作区驻留时活跃在线工作区名优先）、SideTree 在线只读装饰
// （file 叶/无动作钮）、OnlineLoginDialog 工作区列表（打开在线工作区入口）。
// 计划 C 任务 2（裁定 E 互斥退役）：本地打开/在线打开并存驻留——另一侧会话原样保留。
// antd 适配沿用既有约定：a-modal 传送门内容用 body 作用域查询（expectBody/bodyHas）。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { Select } from "ant-design-vue";
import { computed } from "vue";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi, ONLINE_SEED_PROJECT_ID } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useTreeStore } from "../../../src/renderer/src/stores/tree.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useWorkflowDesignStore } from "../../../src/renderer/src/stores/workflowDesign.js";
import { createTabsStore } from "../../../src/renderer/src/stores/tabs.js";
import { createPluginsStore } from "../../../src/renderer/src/stores/plugins.js";
import { useImportWizardStore } from "../../../src/renderer/src/stores/importW.js";
import HomeView from "../../../src/renderer/src/components/HomeView.vue";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import OnlineApiEditor from "../../../src/renderer/src/components/OnlineApiEditor.vue";
import OnlineExecutionPanel from "../../../src/renderer/src/components/online/OnlineExecutionPanel.vue";
import OnlineProjectUpdates from "../../../src/renderer/src/components/online/OnlineProjectUpdates.vue";
import OnlineStressPanel from "../../../src/renderer/src/components/online/OnlineStressPanel.vue";
import OnlineProjectAssets from "../../../src/renderer/src/components/online/OnlineProjectAssets.vue";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { newWorkbenchPosition, workbenchPositionKey } from "../../../src/renderer/src/stores/workbenchPosition.js";
import { retainReport } from "../../../src/renderer/src/stores/navigationReports.js";
import { ContractWorkspaceSchema, resolveRequestSettings, StressPlanSchema } from "@apitern/core/schema";
import { defaultPolicyConfig } from "@apitern/execution/contract";
import { applyProjectSave } from "@apitern/core/collaboration/project-save";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import type { OnlineExecutionContext, OnlineLocalResult, OnlineExecutionInput, OnlineJob } from "../../../src/shared/online/execution.js";
import { InvocationOutputSchema } from "../../../src/shared/online/execution.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { rememberStressLink } from "../../../src/renderer/src/stores/onlineStressLinks.js";
import OnlineConflictDialog from "../../../src/renderer/src/components/OnlineConflictDialog.vue";
import OnlineMigrateDialog from "../../../src/renderer/src/components/OnlineMigrateDialog.vue";
import TopBar from "../../../src/renderer/src/components/TopBar.vue";
import SideTree from "../../../src/renderer/src/components/SideTree.vue";
import OnlineLoginDialog from "../../../src/renderer/src/components/OnlineLoginDialog.vue";
import type { ApiccApi } from "../../../src/shared/types.js";
import type { TreeNodeDTO } from "../../../src/shared/tree-dto.js";
import { suiteCaseChoices } from "../../../src/shared/testing.js";
import { previewOnlineSuite } from "../../../src/renderer/src/execution/launch.js";
import { scheduleAgents } from "../../helpers/scheduling.js";

const SERVER = "http://127.0.0.1:8080";
const EXECUTION_CONTEXT: OnlineExecutionContext = { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
it("keeps physical scopes in one logical suite choice and previews same-named APIs in explicit order", () => {
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const first = project.collections[0]!, api = first.apis[0]!, base = api.cases[0]!;
  api.cases = [{...base, scope:"base"}, {...structuredClone(base), scope:"Stage"}];
  const second = {...structuredClone(first), id:crypto.randomUUID(), name:"Other module", folders:[], apis:[structuredClone(api)]};
  project.collections.push(second);
  const choices = suiteCaseChoices(project, EXECUTION_CONTEXT.scope).filter(choice => choice.caseId === base.id && choice.locator.apiId === api.contract.id);
  expect(choices).toHaveLength(2);
  expect(choices.map(choice => choice.scopes)).toEqual([["base","Stage"],["base","Stage"]]);
  const selection = [choices[1]!, choices[0]!].map(choice => ({
    id:crypto.randomUUID(), kind:"case" as const, collectionId:choice.locator.collectionId, folderIds:choice.locator.folderIds, apiId:choice.locator.apiId, caseId:choice.caseId,
  }));
  const id = crypto.randomUUID();
  project.suites = [{formatVersion:1,id,name:"Order regression",tags:[],failFast:true,reporters:["html"],selection:{kind:"explicit",entries:selection}}];
  const plan = previewOnlineSuite(project, [api,second.apis[0]!], "1", id, false);
  expect(plan.scale).toMatchObject({outerRows:1,counts:[1,1],plannedExecutions:2});
  expect(plan.entries.map(entry => entry.cases[0]!.locator.collectionId)).toEqual([second.id,first.id]);
});
function failureResult(runId: string): OnlineLocalResult { return { location: { kind: 'local' }, runId, snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded-local-runtime', scriptTimeoutMs: 3000, output: { kind: 'failure', targetKind: 'workflow', error: 'Safe failure: missing declared material', result: { collectionId: '', collectionName: 'workflow', startedAt: '2026-10-26T16:00:00.000Z', finishedAt: '2026-10-26T16:00:00.001Z', total: 0, passed: 0, failed: 1, cases: [], warnings: ['Evidence is incomplete'] } } }; }
function flowLayoutFixture() {
  const saved = new Map(['ResizeObserver', 'DOMMatrixReadOnly'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const dimensions = new Map(['offsetWidth', 'offsetHeight'].map(name => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)]));
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
  Object.defineProperty(globalThis, 'DOMMatrixReadOnly', { configurable: true, writable: true, value: class { m22 = 1; } });
  for (const [name, descriptor] of dimensions) Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: HTMLElement) { return this.classList.contains('vue-flow') ? name === 'offsetWidth' ? 960 : 600 : descriptor?.get?.call(this) ?? 0; } });
  return () => { for (const [name, descriptor] of dimensions) { if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor); else Reflect.deleteProperty(HTMLElement.prototype, name); } for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); } };
}

describe('online execution readable projection', () => {
  it('shows only the fixed input of this local result and clears paths after metadata revocation', async () => {
    const execution=createOnlineExecutionStore({onlineExecution:async()=>[]});
    execution.activate(EXECUTION_CONTEXT);
    execution.materialMetadata={capabilities:["material.read"],attachments:[],credentials:[]};
    execution.localResult={...failureResult('00000000-0000-4000-8000-000000000075'),attachmentPaths:{"fixed.csv":{refId:"original",version:"4",hash:"d".repeat(64)}}};
    execution.updateAttachmentPaths({"fixed.csv":{refId:"later",version:"5",hash:"e".repeat(64)}});
    const wrapper=mount(OnlineExecutionPanel,{props:{execution},global:{plugins:[createI18nInstance().i18n]}});
    try {
      const fixed=wrapper.get('[data-testid="record-fixed-attachments"]').text();
      expect(fixed).toContain("fixed.csv"); expect(fixed).toContain("original"); expect(fixed).toContain("d".repeat(64)); expect(fixed).not.toContain("later");
      execution.materialMetadata=null; await flushPromises();
      expect(wrapper.text()).not.toContain("fixed.csv");
    } finally {wrapper.unmount();execution.setVisible(false);}
  });
  it('T9 offers an online local result by its main-owned run ID rather than renderer report content', async () => {
    const execution = createOnlineExecutionStore({ onlineExecution: async () => [] }), { i18n } = createI18nInstance(); execution.activate(EXECUTION_CONTEXT); const result = failureResult('00000000-0000-4000-8000-000000000075'); execution.localResult = result;
    const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } }); expect(wrapper.text()).toContain('Safe failure: missing declared material');
    await wrapper.get('[data-testid="collaboration-publish-result"]').trigger('click'); expect(wrapper.emitted('collaboration')).toEqual([[{ context: EXECUTION_CONTEXT, source: { kind: 'online-local', runId: result.runId } }]]); wrapper.unmount(); execution.setVisible(false);
  });
  it.each(['zh-CN','en'] as const)('F7f minimum status has readable %s history limit, no fake report or private task',language=>{
    // Raw server-contract fixture deliberately bypasses the old parser so this reaches actual UI rendering.
    const minimum={jobId:'99',executionId:'100',agentId:'5',state:'running',cancelState:'none',executionReleased:false,canCancel:true,view:'active-status',scope:EXECUTION_CONTEXT.scope} as unknown as OnlineJob;
    const execution=createOnlineExecutionStore({onlineExecution:async()=>[]});execution.jobs=[minimum];execution.resultSelection={kind:'agent',job:minimum};execution.selectedJobId='99';
    const {i18n}=createI18nInstance();i18n.global.locale.value=language;
    const wrapper=mount(OnlineExecutionPanel,{props:{execution},global:{plugins:[i18n]}});
    expect(wrapper.text()).toContain(language==='zh-CN'?'仅任务状态；未获历史读取权限':'Task status only; history access unavailable');
    expect(wrapper.get('[data-testid="online-jobs"]').text()).toContain('99');
    expect(wrapper.find('[data-testid="online-execution-report"]').exists()).toBe(false);
    expect(wrapper.find('pre').exists()).toBe(false);expect(wrapper.text()).not.toContain('"active-status"');wrapper.unmount();
  });
  it('F7f stress consumer accepts minimum selection without treating it as a known stress target',()=>{
    const minimum={jobId:'99',executionId:'100',agentId:'5',state:'running',cancelState:'none',executionReleased:false,canCancel:true,view:'active-status',scope:EXECUTION_CONTEXT.scope} as unknown as OnlineJob;
    const execution=createOnlineExecutionStore({onlineExecution:async()=>[]});execution.resultSelection={kind:'agent',job:minimum};execution.jobs=[minimum];
    const {i18n}=createI18nInstance();const wrapper=mount(OnlineStressPanel,{props:{execution},global:{plugins:[i18n]}});
    expect(wrapper.text()).not.toContain('"active-status"');wrapper.unmount();
  });
  it('shows Core logical failure and entry diagnostics separately from successful or absent physical requests', async () => {
    const debug: OnlineLocalResult = { ...failureResult('00000000-0000-4000-8000-000000000075'), output: { kind: 'debug', result: {
      runId: 'debug-post', source: { sourceKind: 'unavailable' }, sourceProjectRevision: 'revision', executionSnapshotRevision: 'snapshot', mode: 'case',
      startedAt: '2026-10-26T16:00:00.000Z', finishedAt: '2026-10-26T16:00:00.001Z', run: { collectionName: 'module', startedAt: '2026-10-26T16:00:00.000Z', finishedAt: '2026-10-26T16:00:00.001Z', total: 1, passed: 1, failed: 0 },
      outcomes: [], exchanges: [{
        source: { sourceKind: 'unavailable' }, rowIndex: 0, hopIndex: 0, order: 1, transportState: 'responded',
        settings: resolveRequestSettings(), startedAt: '2026-10-26T16:00:00.000Z',
        response: { status: 200, headers: [], cookies: [], body: { kind: 'metadata' } },
      }], exchangeTotal: 1, omittedExchangeCount: 0,
      replay: { mode: 'case', sourceKind: 'asset', parameters: {}, fields: [], available: false }, console: [], warnings: [], failureKind: 'script', error: 'Post script rejected',
    } } };
    const suite: OnlineLocalResult['output'] = { kind: 'suite', result: {
      collectionId: 'suite', collectionName: 'logical suite', startedAt: '2026-10-26T16:00:00.000Z', finishedAt: '2026-10-26T16:00:00.001Z',
      total: 0, passed: 0, failed: 0, cases: [], reportingMode: 'mixed-suite-v2',
      workflowUnits: [{ entryId: 'entry', workflowId: 'flow', verdict: 'failed', error: 'Logical assertion rejected' }],
      requestFacts: { requestStarted: 0, requestCompleted: 0, httpExchanges: 0 },
      suite: { suiteRunId: 'run', projectId: 'project', definitionRevision: 'revision', verdict: 'failed', total: 2, passed: 0, failed: 2, skipped: 0, entries: [
        { entryId: 'entry', kind: 'workflow', workflowId: 'flow', status: 'failed', error: 'Logical assertion rejected' },
        { entryId: 'missing-input', kind: 'workflow', workflowId: 'other-flow', status: 'failed', error: 'Workflow input unavailable' },
      ] },
    } };
    expect(InvocationOutputSchema.safeParse(debug.output).success).toBe(true);
    expect(InvocationOutputSchema.safeParse(suite).success).toBe(true);
    const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'en';
    execution.localResult = debug;
    const first = mount(OnlineExecutionPanel, { attachTo: document.body, props: { execution, reportOnly: true }, global: { plugins: [i18n] } });
    const selected = first.get('[data-testid="online-selected-run"]');
    const failure = selected.get('[role="alert"]');
    expect(failure.isVisible()).toBe(true);
    expect(failure.text()).toBe('Post script rejected');
    const debugReport = first.get('[data-testid="online-execution-report"]');
    const openDebug = debugReport.get('[data-testid="record-open-report"]');
    expect(openDebug.isVisible()).toBe(true);
    await openDebug.trigger('click');
    const summary = debugReport.findAll('p').filter(p => p.isVisible()).map(p => p.text());
    expect(summary).toContain('Logical verdict: Failed · Target request fact: Started');
    const status = debugReport.get('[data-testid="response-status"]');
    expect(status.isVisible()).toBe(true);
    expect(status.text()).toBe('HTTP 200');
    first.unmount();
    execution.localResult = null; execution.report = { executionId: 'suite-run', verdict: 'failed', output: suite };
    const second = mount(OnlineExecutionPanel, { attachTo: document.body, props: { execution, reportOnly: true }, global: { plugins: [i18n] } });
    const suiteReport = second.get('[data-testid="online-execution-report"]');
    const openSuite = suiteReport.get('[data-testid="record-open-report"]');
    expect(openSuite.isVisible()).toBe(true);
    await openSuite.trigger('click');
    const totals = suiteReport.findAll('p').filter(p => p.isVisible()).map(p => p.text());
    expect(totals).toContain('Logical executions: 2 total, 0 passed, 2 failed');
    expect(totals).toContain('Observed requests: 0 started, 0 completed, 0 HTTP exchanges');
    for (const [entry, message] of [['flow', 'Logical assertion rejected'], ['missing-input', 'Workflow input unavailable']]) {
      const row = suiteReport.findAll('li').find(item => item.findAll('span[title]').some(node=>node.attributes('title')===entry));
      expect(row?.text()).toContain(' · Failed ');
      expect(row?.text().startsWith(entry)).toBe(false);
      expect(row?.get('span[title]').text()).toMatch(/\S+.*\d+$/);
      const cause = row?.get('.unit-error');
      expect(cause?.isVisible()).toBe(true);
      expect(cause?.text()).toBe(message);
    }
    expect(suiteReport.find('textarea').exists()).toBe(false); second.unmount();
  });
  it('rejects malformed Core elements before a local result can reach its viewer and exposes a bounded error', async () => {
    const malformedSuite = { kind: 'suite', result: { ...failureResult('00000000-0000-4000-8000-000000000076').output.result, cases: [null] } };
    const malformedWorkflow = { kind: 'workflow', result: { workflowId: 'flow', nodeResults: [null] } };
    expect.soft(InvocationOutputSchema.safeParse(malformedSuite).success).toBe(false);
    expect.soft(InvocationOutputSchema.safeParse(malformedWorkflow).success).toBe(false);
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const execution = createOnlineExecutionStore({ onlineExecution: async input => ({ ...failureResult(input.operation === 'run' ? input.runId : 'unexpected'), output: malformedSuite }) });
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true); execution.project = project; execution.saved = JSON.stringify(project);
    execution.view = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
    await expect.soft(execution.run({ kind: 'workflow', workflowId: '00000000-0000-4000-8000-000000000091' })).rejects.toThrow('invalid-core-output');
    expect.soft(execution.localResult).toBeNull();
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'en';
    const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
    expect.soft(wrapper.find('[role="alert"]').text()).toContain('Execution report is invalid');
    expect(wrapper.find('textarea').exists()).toBe(false); wrapper.unmount(); execution.setVisible(false);
  });
  it('keeps a malformed remote report failure readable after main IPC serialization', () => {
    const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
    execution.error = "Error invoking remote method 'online:execution': Error: invalid-core-output";
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'en';
    const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
    expect(wrapper.get('[role="alert"]').text()).toBe('Execution report is invalid; no result was opened.');
    expect(execution.report).toBeNull();
    wrapper.unmount();
  });
  it('shows empty-case Core failure reasons and evidence warnings in both languages without raw data', () => {
    for (const language of ['zh-CN', 'en'] as const) {
      const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
      execution.localResult = failureResult('00000000-0000-4000-8000-000000000074');
      const { i18n } = createI18nInstance(); i18n.global.locale.value = language;
      const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
      expect(wrapper.text()).toContain('Safe failure: missing declared material');
      expect(wrapper.text()).toContain('Evidence is incomplete');
      expect(wrapper.text()).toContain(language === 'zh-CN' ? '运行失败原因' : 'Execution failure reason');
      expect(wrapper.find('textarea').exists()).toBe(false); expect(wrapper.find('details[open]').exists()).toBe(false);
      wrapper.unmount();
    }
  });
  it('keeps a long recorded runtime identity short in the summary and preserves the full value for inspection', () => {
    const runtime = 'node-22.19.0-v8-12.4.254.21-node.29-script-' + 'f'.repeat(64);
    const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
    execution.localResult = { ...failureResult('00000000-0000-4000-8000-000000000077'), runtimeCompatibilityId: runtime };
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'en';
    const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
    const cell = wrapper.findAll('.summary div').find(row => row.text().includes('Actual runtime compatibility'))!.get('dd');
    expect.soft(cell.text().length).toBeLessThan(80);
    const full = cell.find('[title]');
    expect.soft(full.exists() ? full.attributes('title') : cell.attributes('title')).toBe(runtime);
    wrapper.unmount();
  });
  it('shows the selected historical runtime and marks unrecorded timeout instead of borrowing current settings', async () => {
    const historical: OnlineJob = { jobId: '99', executionId: '100', agentId: '5', state: 'ended', cancelState: 'none', executionReleased: true, reportState: 'pending', task: { protocolVersion: 1, jobId: '99', executionId: '100', scope: EXECUTION_CONTEXT.scope, submittedByUserId: '7', contractProjectId: '00000000-0000-4000-8000-000000000018', snapshotId: '66', manifestHash: 'a'.repeat(64), target: { kind: 'workflow', workflowId: '00000000-0000-4000-8000-000000000091' }, policyVersion: '0', requiredCoreBuildId: 'b'.repeat(64), scriptPlanDigest: 'c'.repeat(64), executionProfile: 'no-script', runtimeCompatibilityId: 'recorded-historical-runtime', dispatchKind: 'dedicated-task', requiredCapabilities: ['task:workflow'] } };
    const execution = createOnlineExecutionStore({ onlineExecution: async () => [] }); execution.activate(EXECUTION_CONTEXT); execution.setVisible(true); execution.jobs = [historical];
    await execution.inspect(historical);
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
    const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
    expect(wrapper.text()).toContain('recorded-historical-runtime');
    const timeoutRow = wrapper.findAll('.summary div').find(row => row.text().includes('有效脚本时限'))!;
    expect(timeoutRow.text()).toContain('未采集');
    await execution.inspect({ ...historical, scriptTimeoutMs: 1250 });
    await flushPromises();
    expect(wrapper.findAll('.summary div').find(row => row.text().includes('有效脚本时限'))!.text()).toContain('1250 ms');
    execution.jobs = [{ ...historical, state: 'running', canCancel: false }];
    await flushPromises();
    expect(wrapper.find('[data-testid="online-jobs"] tbody tr td:last-child button').exists()).toBe(false);
    execution.jobs = [{ ...historical, state: 'running', canCancel: true }];
    await flushPromises();
    expect(wrapper.find('[data-testid="online-jobs"] tbody tr td:last-child button').exists()).toBe(true);
    wrapper.unmount(); execution.setVisible(false);
  });
  it.each(["local", "agent"] as const)('uses the project execution environment as the only online workflow environment source on %s', async kind => {
    const restoreLayout = flowLayoutFixture();
    try {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const environmentId = '00000000-0000-4000-8000-000000000019';
    project.environments = [{ id: environmentId, name: 'Selected online environment', variables: {}, baseUrls: {} }];
    const asset = project.collections[0]!.apis[0]!;
    asset.cases = ["base", "Selected online environment"].map(scope => ({ id: "Target", scope, name: scope + " case",
      parameters: {}, assertions: [], preOperations: [], postOperations: [] }));
    project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: '00000000-0000-4000-8000-000000000091', name: 'Online workflow', status: 'enabled',
      nodes: [{ id: 'only', kind: 'request', apiId: asset.contract.id, caseId: 'Target' }], edges: [] }];
    let submitted: OnlineExecutionInput | undefined;
    const api = { assertionOperators: async () => [], onlineExecution: async (input: OnlineExecutionInput) => {
      if (input.operation !== 'run') throw new Error('Unexpected operation');
      submitted = input;
      return kind === "local" ? failureResult(input.runId) : { kind: "not-submitted", reason: "preparation-failed" };
    } } as unknown as ApiccApi;
    const online = createOnlineStore({ api }); const execution = online.execution;
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true); execution.project = project; execution.saved = JSON.stringify(project); execution.view = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => true);
    await adapter.workflowDesign.load(adapter.editorRoot(), { ...adapter.locator(), workflowId: project.workflows[0]!.id });
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
    const wrapper = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } });
    try {
      execution.environmentId = environmentId;
      execution.agents = scheduleAgents();
      const remote = { kind: "agent", agentId: "5" } as const, local = { kind: "local" } as const;
      execution.selectLocation(kind === "agent" ? local : remote);
      online.activeWorkspaceId = EXECUTION_CONTEXT.scope.workspaceId;
      online.sessions[EXECUTION_CONTEXT.scope.workspaceId] = { workspace: { id: EXECUTION_CONTEXT.scope.workspaceId, name: 'Team', myRole: 'EDITOR' }, projects: [{ id: EXECUTION_CONTEXT.scope.projectId, name: project.name, myRole: 'EDITOR' }], tree: null, buffers: {}, activeEditorPath: null };
      await wrapper.setProps({ view: 'wf' }); await flushPromises();
      expect(wrapper.find('[data-testid="wf-run-env"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="wf-online-environment"]').exists()).toBe(false);
      await adapter.editor.load(adapter.apiEntries().find(row => row.asset.contract.id === asset.contract.id)!.locator);
      const key = adapter.editor.activeKey!, owner = JSON.stringify([key, adapter.editor.sessions[key]!.generation]);
      const unit = JSON.stringify([owner, "Target", "Selected online environment"]);
      adapter.cases.overrideDrafts.set(JSON.stringify([owner, "Target", "base"]), { text: "{", error: "invalid" });
      await flushPromises();
      const run = wrapper.get('[data-testid="wf-run"]');
      expect(run.attributes("disabled")).toBeUndefined();
      adapter.cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
      await flushPromises();
      expect(run.attributes("disabled")).toBeDefined();
      await run.trigger("click");
      expect(submitted).toBeUndefined();
      const consent = wrapper.get<HTMLInputElement>('[data-testid="wf-saved-only"]');
      await consent.setValue(true);
      execution.environmentId = undefined;
      await flushPromises();
      expect(wrapper.get<HTMLInputElement>('[data-testid="wf-saved-only"]').element.checked).toBe(false);
      execution.environmentId = environmentId;
      await flushPromises();
      await wrapper.get('[data-testid="wf-saved-only"]').setValue(true);
      execution.selectLocation(kind === "agent" ? remote : local);
      await run.trigger("click"); await flushPromises();
      expect(submitted).toBeUndefined();
      expect(wrapper.get<HTMLInputElement>('[data-testid="wf-saved-only"]').element.checked).toBe(false);
      await wrapper.get('[data-testid="wf-saved-only"]').setValue(true);
      await wrapper.get('[data-testid="wf-run"]').trigger('click'); await flushPromises();
      expect(submitted).toMatchObject({ operation: 'run', environmentId, location: { kind }, expectedVersion: "1",
        target: { kind: 'workflow', workflowId: project.workflows[0]!.id } });
      expect(wrapper.get<HTMLInputElement>('[data-testid="wf-saved-only"]').element.checked).toBe(false);
      expect(adapter.cases.overrideDrafts.get(unit)?.text).toBe("{");
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); }
    } finally { restoreLayout(); }
  });
  it.each(["same", "new version", "different manifest"] as const)("checks the online workflow report case on first load (%s)", async snapshot => {
    const restoreLayout = flowLayoutFixture();
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const collection = project.collections[0]!, asset = collection.apis[0]!, apiId = asset.contract.id;
    const target = { ...asset.cases[0]!, scope: "local", name: "Local override" };
    asset.cases.push(target);
    const workflowId = "00000000-0000-4000-8000-000000000091";
    project.workflows = [{ executionVersion: 2, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 },
      id: workflowId, name: "Online workflow", status: "enabled", edges: [],
      nodes: [{ id: "request", kind: "request", apiId, caseId: target.id }] }];
    const view = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: "contract-files-v1" as const,
      contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    const api = createMemoryApi();
    let remote = view;
    api.onlineExecution = async input => {
      if (input.operation === "assets") return remote;
      throw Error("Unexpected operation");
    };
    const online = createOnlineStore({ api }), execution = online.execution;
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true);
    execution.acceptDirectoryView(EXECUTION_CONTEXT, view);
    const adapter = createOnlineProjectAdapter(execution, api, () => true, () => true);
    await adapter.workflowDesign.load(adapter.editorRoot(), { ...adapter.locator(), workflowId });
    const position = newWorkbenchPosition();
    position.view = "wf";
    position.workflowReport = retainReport(position, { result: {
      workflowId, workflowName: "Online workflow", status: "enabled", invocationId: "original", verdict: "passed",
      startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:01Z", total: 1, passed: 1, failed: 0, skipped: 0, warnings: [],
      nodeResults: [{ nodeId: "request", kind: "request", state: "passed", outcomes: [{
        apiId, apiName: "Create", caseId: target.id, caseName: target.name, passed: true, durationMs: 1, assertions: [],
        locator: { collectionId: collection.id, folderIds: [], apiId, caseId: target.id, scope: target.scope },
      }] }],
    } });
    const wrapper = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [], view: "wf" },
      global: { plugins: [createI18nInstance().i18n], provide: { [workbenchPositionKey]: computed(() => position) } } });
    try {
      await flushPromises();
      expect(adapter.editor.locator).toBeNull();
      if (snapshot === "new version") remote = { ...view, assets: { ...view.assets, version: "2" } };
      if (snapshot === "different manifest") remote = { ...view, assets: { ...view.assets, manifestHash: "b".repeat(64) } };
      const button = document.querySelector<HTMLButtonElement>(".ant-drawer-body [data-testid=wf-view-case]")!;
      button.click();
      await flushPromises();
      expect(execution.latestView?.assets).toEqual(remote.assets);
      if (snapshot !== "same") {
        expect(wrapper.emitted("update:view")).toBeUndefined();
        expect(position.workflowReport).not.toBe("");
        return;
      }
      expect(wrapper.emitted("update:view")).toEqual([["test"]]);
      await wrapper.setProps({ view: "test" }); await flushPromises();
      expect(wrapper.get('.api-item[aria-current="true"]').text()).toContain("Create user");
      const name = wrapper.get<HTMLInputElement>("[data-testid=case-name]").element;
      expect(name.value).toBe("Local override");
      expect(name.disabled).toBe(true);
      expect(adapter.cases.selectedCase).toEqual({ caseId: "case-create-user", scope: "local" });
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); restoreLayout(); }
  });
  it("keeps the outer suite row pending when first opening a case from online records", async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const collection = project.collections[0]!, asset = collection.apis[0]!, testCase = asset.cases[0]!;
    const locator = { collectionId: collection.id, folderIds: [], apiId: asset.contract.id, caseId: testCase.id, scope: testCase.scope };
    const view = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: "contract-files-v1" as const,
      contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    const api = createMemoryApi();
    api.onlineExecution = async input => {
      if (input.operation === "assets") return view;
      if (input.operation === "list") return [];
      throw Error("Unexpected operation");
    };
    const online = createOnlineStore({ api }), execution = online.execution;
    const { workspaceId, projectId } = EXECUTION_CONTEXT.scope;
    online.activeWorkspaceId = workspaceId;
    online.sessions[workspaceId] = { workspace: { id: workspaceId, name: "Team", myRole: "EDITOR" },
      projects: [{ id: projectId, name: project.name, myRole: "EDITOR" }], tree: null, buffers: {}, activeEditorPath: null };
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true);
    execution.acceptDirectoryView(EXECUTION_CONTEXT, view);
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => true);
    const runId = "00000000-0000-4000-8000-000000000075";
    const startedAt = "2026-12-01T00:00:00Z", finishedAt = "2026-12-01T00:00:01Z";
    execution.localResult = { ...failureResult(runId), output: { kind: "suite", result: {
      collectionId: collection.id, collectionName: collection.name, startedAt, finishedAt, total: 2, failed: 2, passed: 0,
      cases: [0, 1].map(suiteRow => ({ apiId: locator.apiId, apiName: asset.contract.metadata.name, caseId: testCase.id,
        caseName: testCase.name, passed: false, durationMs: 10, assertions: [], suiteRow, locator,
        evidence: { state: "collected", identity: { projectId: project.id, definitionRevision: "", suiteRow, locator },
          truncated: false, scriptDiagnostics: "existing-assertions-only" } })),
    } } };
    execution.resultSelection = { kind: "local", runId };
    execution.submissions = [{ context: EXECUTION_CONTEXT, runId, submittedAt: startedAt, target: { kind: "suite" },
      pending: false, error: "", location: { kind: "local" }, result: execution.localResult }];
    const position = newWorkbenchPosition(); position.view = "run"; position.runPane = "records";
    const arrivals: unknown[] = [];
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    const wrapper = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [], view: "run",
      "onUpdate:view": () => { arrivals.push(Object.values(position.evidenceRows)[0]?.index); } },
      global: { plugins: [i18n], provide: { [workbenchPositionKey]: computed(() => position) } } });
    try {
      await flushPromises();
      await wrapper.get("[data-testid=record-open-report]").trigger("click"); await flushPromises();
      const row = wrapper.findAll("[data-testid=case-evidence]")[1]!;
      expect(row.get("[data-testid=evidence-suite-row] dd").text()).toBe("2");
      await row.get("[data-testid=evidence-locate]").trigger("click"); await flushPromises();
      expect(wrapper.emitted("update:view")).toEqual([["test"]]);
      expect(arrivals).toEqual([1]); // The history observer sees only the final case and row together.
      await wrapper.setProps({ view: "test" }); await flushPromises();
      expect(wrapper.get("[data-testid=case-evidence-range]").text()).toContain("套件第 2 行");
      expect(wrapper.get<HTMLSelectElement>("[data-testid=case-rows]").element.value).toBe("pending");
      expect(wrapper.get<HTMLButtonElement>(".test-case-head button[data-case-id][data-testid^=case-run-]").element.disabled).toBe(true);
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); }
  });
  it.each(["loaded","pending"])("disables the workflow canvas after another visit loses history access (%s)", async state => {
    const restoreLayout=flowLayoutFixture(), context=EXECUTION_CONTEXT;
    const project=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const workflowId="00000000-0000-4000-8000-000000000091", location={kind:"agent" as const,agentId:"5"};
    project.workflows=[{executionVersion:2,inputs:{},outputs:{},limits:{maxConcurrency:4,timeoutMs:300000},id:workflowId,
      name:"Online workflow",status:"enabled",nodes:[{id:"only",kind:"noop"}],edges:[]}];
    const job:OnlineJob={agentId:"5",jobId:"12",executionId:"32",state:"ended",cancelState:"none",executionReleased:true,reportState:"archived",
      task:{protocolVersion:1,jobId:"12",executionId:"32",scope:context.scope,submittedByUserId:"7",contractProjectId:project.id,
        snapshotId:"66",manifestHash:"a".repeat(64),target:{kind:"workflow",workflowId},policyVersion:"0",requiredCoreBuildId:"b".repeat(64),
        scriptPlanDigest:"c".repeat(64),executionProfile:"no-script",runtimeCompatibilityId:"compatible",dispatchKind:"dedicated-task",requiredCapabilities:["task:workflow"]}};
    const archive: import("../../../src/shared/online/execution.js").OnlineReport = {executionId:"32",verdict:"passed",output:{kind:"workflow",result:{workflowId,workflowName:"Online workflow",status:"enabled",
      invocationId:"C",nodeResults:[],startedAt:"now",finishedAt:"then",passed:0,failed:0,total:0,skipped:0,warnings:[]}}};
    const api=createMemoryApi(), reads:string[]=[];
    let release!:()=>void;
    const wait=new Promise<void>(done=>{release=done;});
    api.onlineExecution=async input=>{
      if(input.operation==="run")return job;
      if(input.operation==="list")return [job];
      if(input.operation!=="report")throw Error("Unexpected operation");
      reads.push(input.runId);
      if(input.runId==="10")throw Error("HTTP 403");
      if(state==="pending" && reads.length===1)await wait;
      return archive;
    };
    const online=createOnlineStore({api}),execution=online.execution;
    execution.activate(context);execution.setVisible(true);execution.project=project;execution.saved=JSON.stringify(project);
    execution.view={project,problems:[],assets:{...context.scope,format:"contract-files-v1",contractProjectId:project.id,version:"1",manifestHash:"a".repeat(64),files:[]}};
    execution.agents={agents:[{id:"5",name:"Agent",availability:"available",configuration:{status:"applied"},runtime:{capabilities:["task:workflow"]}}]} as never;
    execution.selectLocation(location);
    const adapter=createOnlineProjectAdapter(execution,api,()=>false,()=>true);
    await adapter.workflowDesign.load(adapter.editorRoot(),{...adapter.locator(),workflowId});
    const wrapper=mount(OnlineProjectAssets,{props:{online,adapter,localProjects:[]},global:{plugins:[createI18nInstance().i18n]}});
    const disabled=()=>wrapper.get<HTMLButtonElement>('[data-testid="wf-results"]').element.disabled;
    try {
      online.activeWorkspaceId=context.scope.workspaceId;
      online.sessions[context.scope.workspaceId]={workspace:{id:context.scope.workspaceId,name:"Team",myRole:"EDITOR"},
        projects:[{id:context.scope.projectId,name:project.name,myRole:"EDITOR"}],tree:null,buffers:{},activeEditorPath:null};
      await wrapper.setProps({view:"wf"});await flushPromises();
      await wrapper.get('[data-testid="wf-run"]').trigger("click");await flushPromises();
      expect(reads).toEqual(["12"]);
      expect(disabled()).toBe(state==="pending");
      await expect(execution.readWorkflowReport(context,location,"10","30")).rejects.toThrow("HTTP 403");
      release();await flushPromises();
      expect(disabled()).toBe(true);
      expect(execution.submissions[0]?.job).toBeUndefined();
      expect(reads).toEqual(["12","10"]);
      await execution.refresh();await flushPromises();
      expect(reads).toEqual(["12","10","12"]);
      expect(disabled()).toBe(false);
    } finally {release();wrapper.unmount();adapter.stop();execution.setVisible(false);restoreLayout();}
  });
  it.each(["zh-CN","en"] as const)("keeps a restored stress denial readable on its own page across polling (%s)", async language => {
    const api = createMemoryApi(), storage = memStorage(), context = EXECUTION_CONTEXT;
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const plan = StressPlanSchema.parse({formatVersion:1,target:{kind:"workflow",workflowId:crypto.randomUUID()},
      load:{kind:"constant-vus",vus:1},termination:{maxIterations:2}});
    project.stressPlans = [{formatVersion:1,id:"saved",name:"Original plan",updatedAt:1,plan}];
    const ref = {jobId:"99",executionId:"100",agentId:"5"};
    const status = {...ref,state:"running",cancelState:"none",executionReleased:false,canCancel:true} as const;
    const minimum = {...status,scope:context.scope,view:"active-status"} as const satisfies OnlineJob;
    const job: OnlineJob = {...status,reportState:"pending",task:{protocolVersion:1,jobId:"99",executionId:"100",
      scope:context.scope,submittedByUserId:context.ownerId,contractProjectId:project.id,snapshotId:"66",manifestHash:"a".repeat(64),
      target:{kind:"stress",plan},policyVersion:"0",requiredCoreBuildId:"a".repeat(64),scriptPlanDigest:"c".repeat(64),
      executionProfile:"no-script",runtimeCompatibilityId:"compatible",dispatchKind:"dedicated-task",requiredCapabilities:["task:stress"]}};
    rememberStressLink(storage,{context,runId:crypto.randomUUID(),submittedAt:"2026-12-01T00:00:00.000Z",job,
      target:{kind:"stress",stressPlanId:"saved",stressVersion:"1"},location:{kind:"agent",agentId:"5"},pending:false,error:""},
      "a".repeat(64),project.id);
    let limited = true;
    api.onlineExecution = async input => {
      if (input.operation==="status") return limited ? minimum : job;
      throw Error("Unexpected operation");
    };
    const online=createOnlineStore({api,storage}), execution=online.execution;
    execution.activate(context); execution.setVisible(true); execution.project=project; execution.saved=JSON.stringify(project);
    execution.view={project,problems:[],assets:{...context.scope,format:"contract-files-v1",contractProjectId:project.id,version:"1",manifestHash:"a".repeat(64),files:[]}};
    execution.jobs=[job];
    const adapter=createOnlineProjectAdapter(execution,api,()=>false,()=>true);
    const {i18n}=createI18nInstance();i18n.global.locale.value=language;
    const wrapper=mount(OnlineProjectAssets,{props:{online,adapter,view:"test",localProjects:[]},global:{plugins:[i18n]}});
    const message=language==="zh-CN" ? "关联记录已不可用，或当前成员无权查看。" : "The linked record is unavailable or you no longer have access.";
    const recent=".online-stress .history-action", alert='.feedback[role="alert"]';
    const visit=async()=>{await wrapper.get(recent).trigger("click");await flushPromises();};
    try {
      await wrapper.get('[data-testid="test-tab-stress"]').trigger("click");
      expect(wrapper.get(recent).text()).toContain("Original plan");
      await visit();
      expect(wrapper.find(recent).exists()).toBe(false);
      expect(wrapper.get(alert).text()).toBe(message);
      await execution.refreshActive(); await flushPromises();
      expect(wrapper.get(alert).text()).toBe(message);
      limited=false;
      await execution.refreshActive(); await flushPromises();
      expect(wrapper.get(alert).text()).toBe(message);
      await visit();
      expect(wrapper.emitted("update:view")).toEqual([["run"]]);
      expect(wrapper.find(alert).exists()).toBe(false);
      limited=true;
      await visit();
      expect(wrapper.get(alert).text()).toBe(message);
      execution.activate({...context,scope:{...context.scope,projectId:"34"}}); await flushPromises();
      expect(wrapper.text()).not.toContain(message);
    } finally {wrapper.unmount();adapter.stop();execution.setVisible(false);}
  });
  it('keeps the online stress draft mounted when a directory draft opens and closes', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const api = createMemoryApi();
    const online = createOnlineStore({ api });
    const execution = online.execution;
    execution.activate(EXECUTION_CONTEXT);
    execution.project = project;
    execution.view = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
    online.activeWorkspaceId = EXECUTION_CONTEXT.scope.workspaceId;
    online.sessions[EXECUTION_CONTEXT.scope.workspaceId] = { workspace: { id: EXECUTION_CONTEXT.scope.workspaceId, name: 'Team', myRole: 'EDITOR' },
      projects: [{ id: EXECUTION_CONTEXT.scope.projectId, name: project.name, myRole: 'EDITOR' }], tree: null, buffers: {}, activeEditorPath: null };
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => true);
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = 'zh-CN';
    const wrapper = mount(OnlineProjectAssets, { attachTo: document.body, props: { online, adapter, localProjects: [] },
      slots: { draft: '<input data-testid="new-online-api" />' }, global: { plugins: [i18n] } });
    try {
      await wrapper.setProps({ view: 'test' });
      await wrapper.get('[data-testid="test-tab-stress"]').trigger('click');
      await wrapper.get('[data-testid="online-stress-new"]').trigger('click');
      const name = wrapper.get<HTMLInputElement>('[data-testid="online-stress-name"]');
      await name.setValue('Unsaved load profile');
      await wrapper.setProps({ view: "api", directoryDraft: true });
      expect(wrapper.get('[data-testid="new-online-api"]').isVisible()).toBe(true);
      expect(wrapper.get('[data-testid="online-stress-panel"]').isVisible()).toBe(false);
      await wrapper.setProps({ view: "test", directoryDraft: false });
      const restored = wrapper.get<HTMLInputElement>('[data-testid="online-stress-name"]');
      expect(restored.isVisible()).toBe(true);
      expect(restored.element).toBe(name.element);
      expect(restored.element.value).toBe('Unsaved load profile');
      await wrapper.setProps({ view: "api", directoryDraft: true });
      const session = online.sessions[EXECUTION_CONTEXT.scope.workspaceId]!;
      const created = project.collections[0]!.apis[0]!;
      const path = `${EXECUTION_CONTEXT.scope.projectId}/collections/${project.collections[0]!.id}/apis/${created.contract.id}/api.yaml`;
      session.buffers[path] = { path, kind: 'api', api: structuredClone(created), version: 1, raw: '', snapshot: JSON.stringify(created), problems: [], loading: false };
      session.activeEditorPath = path;
      await wrapper.setProps({ directoryDraft: false });
      expect(wrapper.get('[data-testid="online-api-editor"]').isVisible()).toBe(true);
      expect(wrapper.get('[data-testid="online-stress-panel"]').isVisible()).toBe(false);
      await wrapper.setProps({ view: 'test' });
      await wrapper.get('[data-testid="test-tab-stress"]').trigger('click');
      expect(wrapper.get<HTMLInputElement>('[data-testid="online-stress-name"]').element).toBe(name.element);
      expect(name.element.value).toBe('Unsaved load profile');
    } finally { wrapper.unmount(); adapter.stop(); }
  });
  it('saves online environment variables and URLs through successive versions and gates the Viewer', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const envId = crypto.randomUUID();
    const moduleId = project.collections[0]!.id;
    project.environments = [{ id: envId, name: 'Integration', variables: { region: 'before' }, baseUrls: { [moduleId]: 'https://before.invalid' } }];
    const api = createMemoryApi();
    const viewOf = (saved: typeof project, version: string) => ({ project: saved, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1' as const, contractProjectId: saved.id, version, manifestHash: 'a'.repeat(64), files: [] } });
    const writes: Extract<OnlineExecutionInput, { operation: 'saveProject' }>[] = [];
    api.onlineExecution = async (input) => {
      if (input.operation !== 'saveProject') throw new Error('Unexpected operation');
      writes.push(input);
      return viewOf(input.project, String(writes.length + 1));
    };
    const online = createOnlineStore({ api });
    const execution = online.execution;
    execution.activate(EXECUTION_CONTEXT);
    execution.project = project;
    execution.saved = JSON.stringify(project);
    execution.view = viewOf(project, '1');
    execution.setVisible(true);
    online.activeWorkspaceId = EXECUTION_CONTEXT.scope.workspaceId;
    online.sessions[EXECUTION_CONTEXT.scope.workspaceId] = {
      workspace: { id: EXECUTION_CONTEXT.scope.workspaceId, name: 'Team', myRole: 'EDITOR' },
      projects: [{ id: EXECUTION_CONTEXT.scope.projectId, name: project.name, myRole: 'EDITOR' }],
      tree: null, buffers: {}, activeEditorPath: null,
    };
    const canEdit = () => online.canEdit(`${EXECUTION_CONTEXT.scope.projectId}/project.yaml`);
    const adapter = createOnlineProjectAdapter(execution, api, () => !canEdit(), () => true);
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
    const wrapper = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } });
    try {
      await wrapper.setProps({ view: 'envs' });
      await flushPromises();
      await wrapper.get(`[data-testid="env-item-${envId}"]`).trigger('click');
      await wrapper.get('[data-testid="env-var-value"]').setValue('confirmed');
      await wrapper.get('[data-testid="env-baseurl-input"]').setValue('https://confirmed.invalid');
      await wrapper.get('[data-testid="env-vars-save"]').trigger('click');
      const feedback = () => wrapper.get('[data-testid="env-panel"]').findAll('[role="alert"], [role="status"]').map(item => item.text()).join(' | ');
      await vi.waitFor(() => expect(wrapper.find('[data-testid="env-vars-saved"]').exists(), `${writes.length} writes. ${feedback()}`).toBe(true));
      expect(writes.map(write => write.expectedVersion)).toEqual(['1', '2']);
      expect(writes[0]?.project.environments[0]).toMatchObject({ variables: { region: 'confirmed' }, baseUrls: { [moduleId]: 'https://before.invalid' } });
      expect(execution.project?.environments[0]).toMatchObject({ variables: { region: 'confirmed' }, baseUrls: { [moduleId]: 'https://confirmed.invalid' } });
      online.sessions[EXECUTION_CONTEXT.scope.workspaceId]!.projects[0]!.myRole = 'VIEWER';
      await flushPromises();
      expect(wrapper.get('[data-testid="env-vars-save"]').attributes('disabled')).toBeDefined();
      expect(wrapper.get(`[data-testid="env-more-${envId}"]`).attributes('disabled')).toBeDefined();
      expect(writes).toHaveLength(2);
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); }
  });
  it.each(["run", "restore", "inactive-operation", "remote-operation", "remote-contract", "manual-row"] as const)('preserves online case override, inherit and selection on %s', async flow => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const asset = project.collections[0]!.apis[0]!;
    const originalCase = asset.cases[0]!;
    const rowsId=crypto.randomUUID();
    project.datasets=[{formatVersion:1,id:rowsId,name:"QA rows",columns:["item"],rows:[{item:"a"},{item:"b"}]}];
    originalCase.dataDriver={kind:"dataset",datasetId:rowsId};
    if (flow === "inactive-operation" || flow.startsWith("remote-")) {
      if (asset.contract.request.protocol !== "http") throw Error("HTTP fixture required");
      originalCase.requestOverride = { ...structuredClone(asset.contract.request), body: {
        kind:"graphql", query:"query Search { id } query Detail { id }", operationName:"Search", variables:'{"qty":4}'
      }};
    }
    const otherCase = { ...structuredClone(originalCase), id: crypto.randomUUID(), name: "缺少订单号" };
    asset.cases.push(otherCase);
    const otherApi = structuredClone(asset);
    otherApi.contract.id = crypto.randomUUID();
    if (otherApi.contract.request.protocol === "http") otherApi.contract.request.method = asset.contract.request.protocol === "http" && asset.contract.request.method === "POST" ? "GET" : "POST";
    const otherModule = { ...structuredClone(project.collections[0]!), id: crypto.randomUUID(), name: "同名接口模块", folders: [], apis: [otherApi] };
    project.collections.push(otherModule);
    const envId = crypto.randomUUID();
    project.environments = [{ id: envId, name: 'Remote preview', variables: {}, baseUrls: {} }];
    const api = createMemoryApi();
    const viewOf = (saved: typeof project, version: number) => ({ project: saved, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1' as const, contractProjectId: saved.id, version: String(version), manifestHash: String(version).repeat(64), files: [] } });
    const writes: Extract<OnlineExecutionInput, { operation: 'saveAssetEdit' }>[] = [];
    let remote = viewOf(project, 1);
    let run: Extract<OnlineExecutionInput, { operation: 'run' }> | undefined;
    api.onlineExecution = async (input) => {
      if (input.operation === 'assets') return remote;
      if (input.operation === 'saveAssetEdit') {
        writes.push(input);
        const applied = applyProjectSave(remote.project, input.change);
        if (applied.status === 'conflict') return { ...applied, view: remote };
        remote = viewOf(applied.project, writes.length + 1);
        return { status: 'saved', disposition: 'written', view: remote };
      }
      if (input.operation === 'run') {
        run = input;
        return failureResult(input.runId);
      }
      throw new Error('Unexpected operation');
    };
    const online = createOnlineStore({ api });
    const execution = online.execution;
    execution.activate(EXECUTION_CONTEXT);
    execution.project = project;
    execution.saved = JSON.stringify(project);
    execution.view = viewOf(project, 1);
    execution.setVisible(true);
    online.activeWorkspaceId = EXECUTION_CONTEXT.scope.workspaceId;
    online.sessions[EXECUTION_CONTEXT.scope.workspaceId] = {
      workspace: { id: EXECUTION_CONTEXT.scope.workspaceId, name: 'Team', myRole: 'EDITOR' },
      projects: [{ id: EXECUTION_CONTEXT.scope.projectId, name: project.name, myRole: 'EDITOR' }],
      tree: null, buffers: {}, activeEditorPath: null,
    };
    const canEdit = () => online.canEdit(`${EXECUTION_CONTEXT.scope.projectId}/project.yaml`);
    const adapter = createOnlineProjectAdapter(execution, api, () => !canEdit(), () => true);
    const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
    const wrapper = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } });
    const savedCase = (nth: number) => {
      const write = writes[nth]?.change;
      return write?.kind === 'case' ? write.submitted : undefined;
    };
    const runButton = () => wrapper.get(`[data-testid="case-run-${originalCase.id}"]`);
    try {
      execution.environmentId = envId;
      await wrapper.setProps({ view: 'test' });
      await wrapper.get('[data-testid="test-tab-api-cases"]').trigger('click');
      const search = wrapper.get('[data-testid="test-sidebar"] input');
      await search.setValue(otherModule.name);
      const otherEntries = wrapper.findAll('[data-testid^="test-api-"]');
      expect(otherEntries).toHaveLength(1);
      expect(otherEntries[0]!.get('.method').text()).toBe(otherApi.contract.request.protocol === "http" ? otherApi.contract.request.method : "WS");
      await otherEntries[0]!.trigger('click');
      await vi.waitFor(() => expect(adapter.editor.locator?.collectionId).toBe(otherModule.id));
      await search.setValue(project.collections[0]!.name);
      const pick = wrapper.findAll('[data-testid^="test-api-"]').find(button => button.get('.api-name').text() === asset.contract.metadata.name)!;
      await pick.trigger('click');
      await vi.waitFor(() => expect(wrapper.find('[data-testid="case-request-copy-default"]').exists()).toBe(true));
      if (flow === "manual-row") {
        const rows = () => wrapper.get<HTMLSelectElement>('[data-testid="case-rows"]');
        await rows().setValue("1");
        expect(rows().element.value).toBe("1");
        const newer = structuredClone(project);
        newer.datasets![0]!.rows.reverse();
        remote = viewOf(newer, 2);
        adapter.testing.busy = true;
        try {
          expect(execution.acceptDirectoryView(EXECUTION_CONTEXT, remote)).toBe(true);
          await flushPromises();
          expect(adapter.testing.view!.context.revision).toBe("1");
          expect(rows().element.disabled).toBe(true);
          expect(runButton().attributes("disabled")).toBeDefined();
          expect(run).toBeUndefined();
        } finally { adapter.testing.busy = false; }
        adapter.testing.reconcileOnline();
        await flushPromises();
        expect(adapter.testing.view!.datasets[0]!.rows[0]).toEqual({ item: "b" });
        expect(rows().element.value).toBe("pending");
        expect(rows().element.disabled).toBe(false);
        expect(runButton().attributes("disabled")).toBeDefined();
        await rows().setValue("0");
        await runButton().trigger("click");
        await vi.waitFor(() => expect(run).toMatchObject({ operation: "run", expectedVersion: "2",
          target: { kind: "debug", invocation: { mode: "case", rowIndex: 0, case: { caseId: originalCase.id } } } }));
        expect(writes).toHaveLength(0);
        return;
      }
      if (flow.startsWith("remote-")) {
        const current = adapter.editor.api!;
        current.cases.find(row=>row.id===otherCase.id)!.name="draft B";
        const newer = structuredClone(project);
        const apiAtHead = newer.collections[0]!.apis[0]!;
        const override = apiAtHead.cases[0]!.requestOverride;
        if(override?.protocol!=="http"||override.body.kind!=="graphql")throw Error("Missing override");
        if(flow==="remote-operation") override.body.variables='{"qty":9}';
        else apiAtHead.contract.metadata.name="changed contract";
        remote=viewOf(newer,2);
        expect(execution.acceptDirectoryView(EXECUTION_CONTEXT,remote)).toBe(true);
        await flushPromises();
        expect(adapter.editor.api!.cases.find(row=>row.id===otherCase.id)!.name).toBe("draft B");
        expect(runButton().attributes("disabled")).toBeDefined();
        await runButton().trigger("click");await flushPromises();
        expect(run).toBeUndefined();
        expect(writes).toHaveLength(0);
        return;
      }
      if (flow === "inactive-operation") {
        const {selectGraphqlOperation} = await import("../../../src/renderer/src/lib/requestBody.js");
        const request = adapter.editor.api!.cases[0]!.requestOverride;
        if (request?.protocol !== "http" || request.body.kind !== "graphql") throw Error("Missing GraphQL override");
        const body = request.body;
        selectGraphqlOperation(body, "Detail");
        body.variables = '{"id":"parked"}';
        await flushPromises();
        expect(runButton().attributes("disabled")).toBeDefined();
        selectGraphqlOperation(body,"Search");
        await flushPromises();
        expect(adapter.editor.dirty).toBe(true);
        expect(body.variables).toBe('{"qty":4}');
        expect(runButton().attributes("disabled")).toBeUndefined();
        await runButton().trigger("click");
        await vi.waitFor(() => expect(run).toMatchObject({ operation:"run", expectedVersion:"1",
          target:{kind:"debug",invocation:{mode:"case",case:{caseId:originalCase.id}}} }));
        expect(writes).toHaveLength(0);
        selectGraphqlOperation(body,"Detail");
        expect(body.variables).toBe('{"id":"parked"}');
        return;
      }
      if (flow === "restore") {
        await wrapper.findAll('.case-choice').find(button => button.text() === otherCase.name)!.trigger('click');
        await wrapper.setProps({ view: 'api' });
        const newer = structuredClone(project);
        newer.collections[0]!.apis[0]!.cases = [structuredClone(originalCase)];
        remote = viewOf(newer, 2);
        await wrapper.setProps({ view: 'test' });
        await vi.waitFor(() => expect(wrapper.get('[data-testid="case-panel"]').text()).toContain(i18n.global.t("workbenchPosition.unavailable")));
        expect(wrapper.find('.case-choice[aria-current]').exists()).toBe(false);
        expect(wrapper.find('[data-testid^="case-run-"]').exists()).toBe(false);
        expect(wrapper.findAll('.case-choice').map(choice => choice.text())).toEqual([originalCase.name]);
        await wrapper.get('[data-testid="case-add"]').trigger('click');
        const draft = adapter.cases.selectedCase!.caseId;
        await wrapper.get('[data-testid="case-name"]').setValue("未保存订单");
        await wrapper.setProps({ view: "api" }); await wrapper.setProps({ view: "test" });
        await vi.waitFor(() => expect(wrapper.get('.case-choice[aria-current]').text()).toBe("未保存订单"));
        expect(adapter.cases.selectedCase?.caseId).toBe(draft);
        expect(wrapper.get(`[data-testid="case-run-${draft}"]`).attributes('disabled')).toBeDefined();
        expect(run).toBeUndefined(); expect(writes).toHaveLength(0);
        return;
      }
      await wrapper.get('[data-testid="case-request-copy-default"]').trigger('click');
      const path = () => wrapper.get<HTMLInputElement>('[data-testid="case-path"]');
      await path().setValue('/custom-path');
      await wrapper.get('[data-testid="case-request-inherit"]').trigger('click');
      await wrapper.get('[data-testid="case-request-copy-default"]').trigger('click');
      expect(path().element.value).toBe('/custom-path');
      await wrapper.get('[data-testid="case-copy-saved"]').trigger('click');
      expect(runButton().attributes('disabled')).toBeDefined();
      await wrapper.get('[data-testid="case-save"]').trigger('click');
      await vi.waitFor(() => expect(runButton().attributes('disabled')).toBeUndefined());
      expect(adapter.editor.dirty).toBe(false);
      expect(JSON.parse(adapter.editor.snapshot)).toEqual(adapter.editor.api);
      expect(savedCase(0)?.requestOverride).toEqual(asset.contract.request);

      await wrapper.get('[data-testid="case-request-inherit"]').trigger('click');
      await vi.waitFor(() => expect(wrapper.get('[data-testid="case-save"]').attributes('disabled')).toBeUndefined());
      await wrapper.get('[data-testid="case-save"]').trigger('click');
      await vi.waitFor(() => expect(runButton().attributes('disabled'), wrapper.find('[data-testid="case-save-error"]').exists()
        ? wrapper.get('[data-testid="case-save-error"]').text() : JSON.stringify({ feedback: execution.saveFeedback, writes: writes.length })).toBeUndefined());
      expect(writes.map(write => write.baseVersion)).toEqual(['1', '2']);
      expect(savedCase(1)).toBeDefined();
      expect(savedCase(1)?.requestOverride).toBeUndefined();
      await wrapper.get('[data-testid=case-rows]').setValue("1");
      await wrapper.get('.case-more').trigger('click');
      await flushPromises();
      document.querySelector<HTMLButtonElement>('[data-testid=case-menu-run]')!.click();
      await vi.waitFor(() => expect(run).toMatchObject({ operation: 'run', environmentId: envId, expectedVersion: '3', target: { kind: 'debug', invocation: { mode: 'case',rowIndex:1, case: { apiId: asset.contract.id, caseId: originalCase.id, scope: originalCase.scope } } } }));
      online.sessions[EXECUTION_CONTEXT.scope.workspaceId]!.projects[0]!.myRole = 'VIEWER';
      await flushPromises();
      expect(wrapper.get('[data-testid="case-save"]').attributes('disabled')).toBeDefined();
      expect(wrapper.get('[data-testid="case-request-copy-default"]').attributes('disabled')).toBeDefined();
      expect(runButton().attributes('disabled')).toBeDefined();
      expect(wrapper.get(`[data-testid="case-stress-${originalCase.id}"]`).attributes('disabled')).toBeDefined();
      online.sessions[EXECUTION_CONTEXT.scope.workspaceId]!.projects[0]!.myRole = 'EDITOR';
      await wrapper.findAll('.case-choice').find(button => button.text() === otherCase.name)!.trigger("click");
      await wrapper.get(`[data-testid="case-run-${otherCase.id}"]`).trigger('click');
      await vi.waitFor(() => expect(run).toMatchObject({ target: { kind: "debug", invocation: { case: { collectionId: project.collections[0]!.id, apiId: asset.contract.id, caseId: otherCase.id } } } }));
      await wrapper.get(`[data-testid="case-stress-${otherCase.id}"]`).trigger("click");
      await vi.waitFor(() => expect((wrapper.get('[data-testid="online-stress-target"]').element as HTMLSelectElement).value)
        .toBe(`case:${project.collections[0]!.id}:${asset.contract.id}:${otherCase.id}`));
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); }
  });
  it('opening an API through the directory keeps its draft across modules, and sends exactly that request snapshot', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const collection = project.collections[0]!;
    const first = collection.apis[0]!;
    const second = structuredClone(first);
    second.contract.id = crypto.randomUUID();
    second.contract.metadata.name = 'Second API';
    collection.apis.push(second);
    const remote = [first, second].map(api => ({ path: `collections/${collection.id}/apis/${api.contract.id}/api.yaml`, api }));
    const api = createMemoryApi();
    const read = vi.fn<ApiccApi['onlineFilesGet']>(async ({ paths }) => ({ missing: [], files: paths.map(path => ({ path, content: '', version: 1, hash: 'a'.repeat(64) })) }));
    api.onlineFilesGet = read;
    const online = createOnlineStore({ api });
    const execution = online.execution;
    execution.activate(EXECUTION_CONTEXT);
    execution.setVisible(true);
    const files = remote.map(({ path }) => ({ path, content: '', hash: 'a'.repeat(64), size: 0, version: '1' }));
    execution.acceptDirectoryView(EXECUTION_CONTEXT, { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files } });
    online.activeWorkspaceId = EXECUTION_CONTEXT.scope.workspaceId;
    online.sessions[EXECUTION_CONTEXT.scope.workspaceId] = { workspace: { id: EXECUTION_CONTEXT.scope.workspaceId, name: 'Team', myRole: 'EDITOR' },
      projects: [{ id: EXECUTION_CONTEXT.scope.projectId, name: project.name, myRole: 'EDITOR' }], tree: null, buffers: {}, activeEditorPath: null };
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => true);
    const { i18n } = createI18nInstance();
    const wrapper = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } });
    try {
      expect(wrapper.get('[data-testid="online-project-api-empty"]').text()).toContain(i18n.global.t('projectWorkbench.pickApi'));
      const openApi = (id: string) => online.selectNode('api', `${EXECUTION_CONTEXT.scope.projectId}/collections/${collection.id}/apis/${id}/api.yaml`);
      await openApi(first.contract.id);
      await flushPromises();
      expect(online.editorApi?.contract.id, online.error ?? '').toBe(first.contract.id);
      online.editorApi!.contract.metadata.name = 'First API local draft';
      await openApi(second.contract.id);
      await flushPromises();
      expect(online.editorApi?.contract.metadata.name).toBe('Second API');
      await openApi(first.contract.id);
      await flushPromises();
      expect(online.editorApi?.contract.metadata.name).toBe('First API local draft');
      expect(online.editorDirty).toBe(true);
      await wrapper.setProps({ view: 'envs' });
      await wrapper.setProps({ view: 'api' });
      const response = wrapper.get('[data-testid="online-debug-response"]');
      expect(response.get('[data-testid="response-compact-status"]').text()).toBe(i18n.global.t('responseWorkbench.noResult'));
      const toggleResponse = async (expanded: boolean) => {
        const toggle = response.get('[data-testid="response-expand-toggle"]');
        expect(toggle.attributes('aria-expanded')).toBe(String(expanded));
        expect(toggle.attributes('aria-label')).toBe(i18n.global.t(expanded ? 'responseWorkbench.collapseResponse' : 'responseWorkbench.expandResponse'));
        expect(toggle.text()).toBe(i18n.global.t(expanded ? 'responseWorkbench.collapse' : 'responseWorkbench.expand'));
        await toggle.trigger('click');
        expect(toggle.attributes('aria-expanded')).toBe(String(!expanded));
        expect(response.get('[data-testid="project-console-open"]').attributes('aria-expanded')).toBe('false');
      };
      await toggleResponse(false);
      expect(response.get('[data-testid="response-empty"]').isVisible()).toBe(true);
      await toggleResponse(true);
      const path = '/unsaved-snapshot';
      online.editorApi!.contract.request.path = path;
      const submit = vi.spyOn(api, 'onlineExecution').mockImplementation(async input => {
        if (input.operation === 'run') return failureResult(input.runId);
        throw new Error('unexpected operation');
      });
      await wrapper.get('[data-testid="online-debug-run"]').trigger('click');
      await flushPromises();
      expect(submit.mock.calls.map(([input]) => input.operation)).toEqual(['run']);
      expect(submit.mock.calls[0]![0]).toMatchObject({ target: { kind: 'debug', invocation: { mode: 'request', locator: { collectionId: collection.id, apiId: first.contract.id }, request: { path } } } });
      expect(response.get('[role="alert"]').text()).toContain('Safe failure: missing declared material');
      await toggleResponse(true);
      expect(response.get('[data-testid="response-compact-status"]').text()).toContain('Safe failure: missing declared material');
      expect(online.editorDirty).toBe(true);
      await response.get('[data-testid="online-debug-history"]').trigger('click');
      await flushPromises();
      expect(document.body.textContent).toContain(i18n.global.t('debugLoop.historyTitle'));
      expect(wrapper.emitted('update:view')).toBeUndefined();
      const historyRows = document.querySelectorAll('.debug-history-list li button[data-run-id]');
      expect(historyRows).toHaveLength(1);
      expect(historyRows[0]!.textContent).not.toContain('Second API');
      const draft = {id:crypto.randomUUID(), name:'', request:{...first.contract.request, path:'/scratch-only'}, target:null, busy:false, error:'', pending:null, needsTarget:true};
      await wrapper.setProps({directoryDraft:true, directoryWritable:true, requestDraft:draft});
      expect(wrapper.find('[data-testid="online-debug-response"] [role="alert"]').exists()).toBe(false);
      await wrapper.get('[data-testid="online-debug-run"]').trigger('click');
      await flushPromises();
      const probes = submit.mock.calls.flatMap(([input]) => input.operation === 'run' ? [input] : []);
      expect(probes).toHaveLength(2);
      expect(probes[1]).toMatchObject({target:{kind:'debug', invocation:{mode:'free', draftId:draft.id, project:adapter.locator(), request:{path:'/scratch-only'}}}});
      expect(execution.submissions[0]?.target).toMatchObject({debugDraftId:draft.id});
      expect(online.editorApi!.contract.request.path).toBe(path);
      await wrapper.setProps({requestDraft:{...draft,id:crypto.randomUUID()}});
      expect(wrapper.find('[data-testid="online-debug-response"] [role="alert"]').exists()).toBe(false);
      await wrapper.setProps({directoryDraft:false, requestDraft:undefined});
      expect(wrapper.get('[data-testid="online-debug-response"] [data-testid="response-compact-status"]').text()).toContain('Safe failure');
      expect(read).not.toHaveBeenCalled();
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); }
  });
  it("keeps the revision from the project material list even if personal storage was selected for execution", async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const ref = { id:"shared-token",policy:"test-auto" as const };
    project.collections[0]!.apis[0]!.contract.request.auth={kind:"bearer",token:ref};
    const remote = {project,problems:[],assets:{...EXECUTION_CONTEXT.scope,format:"contract-files-v1" as const,contractProjectId:project.id,version:"1",manifestHash:"a".repeat(64),files:[]}};
    const api = createMemoryApi(), writes:OnlineExecutionInput[]=[];
    let version="1";
    api.onlineExecution=async input=>{
      if(input.operation==="assets")return remote;
      if(input.operation==="materials")return {capabilities:["material.read","credential.manage"],credentials:[{refId:ref.id,version,status:"available"}],attachments:[]};
      if(input.operation==="credential"){
        if(input.action==="status")return {ok:true,version,status:"available"};
        writes.push(input);
        return {ok:false,error:{code:"CREDENTIAL_VERSION_CONFLICT",refId:ref.id,message:"private"}};
      }
      return [];
    };
    const online=createOnlineStore({api}), execution=online.execution;
    const { workspaceId,groupId,projectId }=EXECUTION_CONTEXT.scope;
    online.activeBaseUrl=EXECUTION_CONTEXT.serverId.replace(/\/api\/v1$/,"");
    online.loggedIn=true;online.user={id:EXECUTION_CONTEXT.ownerId,username:"owner",displayName:"Owner"};
    online.activeWorkspaceId=workspaceId;
    online.sessions[workspaceId]={workspace:{id:workspaceId,name:"Team",myRole:"EDITOR"},projects:[{id:projectId,groupId,name:project.name,myRole:"EDITOR"}],tree:null,buffers:{},activeEditorPath:null};
    execution.activate(EXECUTION_CONTEXT);execution.setVisible(true);execution.acceptDirectoryView(EXECUTION_CONTEXT,remote);
    execution.localOnlyRefIds=[ref.id];
    const adapter=createOnlineProjectAdapter(execution,api,()=>false,()=>true);
    const confirm=vi.spyOn(window,"confirm").mockReturnValue(true);
    const wrapper=mount(OnlineProjectAssets,{attachTo:document.body,props:{online,adapter,localProjects:[],materialsOpen:true},global:{plugins:[createI18nInstance().i18n]}});
    try {
      await flushPromises();
      const materials=new DOMWrapper(document.body.querySelector<HTMLElement>(".materials")!);
      expect(materials.text()).toContain(ref.id);
      version="2";
      await materials.get("[data-testid=material-credential-edit]").trigger("click");await flushPromises();
      expect(materials.text()).toContain("Create user");
      await materials.get("[data-testid=credential-value]").setValue("synthetic");
      await materials.get("[data-testid=credential-save]").trigger("click");await flushPromises();
      expect(writes).toEqual([expect.objectContaining({action:"put",storage:"project",expectedVersion:"1"})]);
      expect(materials.get("[data-testid=credential-error]").text()).not.toContain("private");
    }finally{confirm.mockRestore(); wrapper.unmount();adapter.stop();execution.setVisible(false);}
  });
  it('saves the visible API authentication reference and binds the exact uploaded material from project tools', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const collection = project.collections[0]!, asset = collection.apis[0]!;
    const filePath = `collections/${collection.id}/apis/${asset.contract.id}/api.yaml`;
    let remote = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: 'contract-files-v1' as const, contractProjectId: project.id,
      version: '1', manifestHash: 'a'.repeat(64), files: [{ path: filePath, content: '', hash: 'a'.repeat(64), size: 0, version: '1' }] } };
    const attachment = { refId: 'public-data', version: '7', hash: 'b'.repeat(64), size: 3, kind: 'file' as const, fileName: 'qa.txt' };
    let uploaded = false;
    const api = createMemoryApi();
    const writes: OnlineExecutionInput[] = [];
    api.onlineExecution = async input => {
      if (input.operation === 'assets') return remote;
      if (input.operation === 'credential' && input.action === 'status') return { ok: true, status: 'missing' };
      if (input.operation === 'saveAssetEdit') {
        writes.push(input);
        const result = applyProjectSave(remote.project, input.change);
        if (result.status === 'conflict') throw new Error('unexpected conflict');
        remote = { ...remote, project: result.project, assets: { ...remote.assets, version: '2' } };
        return { status: 'saved', disposition: 'written', view: remote };
      }
      if (input.operation === 'materials') return { capabilities: ["material.read","attachment.manage","task.execute"], credentials: [], attachments: uploaded ? [attachment] : [] };
      if (input.operation === 'attachmentUpload') { writes.push(input); uploaded = true; return attachment; }
      if (input.operation === 'attachmentRemove') { writes.push(input); uploaded = false; return {ok:true}; }
      throw new Error('Unexpected operation');
    };
    const online = createOnlineStore({ api }), execution = online.execution;
    const { workspaceId, groupId, projectId } = EXECUTION_CONTEXT.scope;
    online.activeBaseUrl = EXECUTION_CONTEXT.serverId.replace(/\/api\/v1$/, '');
    online.loggedIn = true; online.user = { id: EXECUTION_CONTEXT.ownerId, username: 'tester', displayName: 'Tester' };
    online.activeWorkspaceId = workspaceId;
    online.sessions[workspaceId] = { workspace: { id: workspaceId, name: 'Team', myRole: 'EDITOR' }, projects: [{ id: projectId, groupId, name: project.name, myRole: 'EDITOR' }], tree: null, buffers: {}, activeEditorPath: null };
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true); execution.acceptDirectoryView(EXECUTION_CONTEXT, remote);
    execution.agents = { defaultAgentId: null, canManageScripts: false, agents: [], policyVersion: '1', policy: structuredClone(defaultPolicyConfig) };
    const adapter = createOnlineProjectAdapter(execution, api, () => !online.canEdit(`${projectId}/project.yaml`), () => true);
    const { i18n } = createI18nInstance();
    const wrapper = mount(OnlineProjectAssets, { attachTo: document.body, props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } });
    try {
      const path = `${projectId}/${filePath}`;
      await online.selectNode('api', path); await flushPromises();
      await wrapper.get('[data-testid="online-tab-auth"]').trigger('click');
      wrapper.findAllComponents(Select).find(select => select.attributes('data-testid') === 'auth-type')!.vm.$emit('update:value', 'bearer');
      await flushPromises();
      await wrapper.get('[data-testid="auth-reference-id"]').setValue('qa-token');
      await wrapper.get('[data-testid="online-save-btn"]').trigger('click');
      await vi.waitFor(() => expect(writes[0]).toMatchObject({ operation: 'saveAssetEdit', change: { submitted: { contract: { request: { auth: { token: { id: 'qa-token' } } } } } } }));
      await online.selectNode('api', path, { force: true }); await flushPromises();
      expect(online.editorApi?.contract.request.auth).toMatchObject({ kind: 'bearer', token: { id: 'qa-token' } });
      await wrapper.setProps({ materialsOpen: true }); await flushPromises();
      const materials = new DOMWrapper(document.body.querySelector<HTMLElement>('.materials')!);
      expect(materials.element.closest('[role="dialog"]')).not.toBeNull();
      await materials.get('[data-testid=material-ref]').setValue(attachment.refId);
      const input = materials.get('input[type=file]');
      Object.defineProperty(input.element, 'files', { value: [new File(['abc'], 'qa.txt')] });
      await input.trigger('change');
      await flushPromises();
      expect(materials.get('[data-testid=material-staged]').text()).toContain('qa.txt');
      expect(writes).toHaveLength(1);
      await materials.get('[data-testid=material-cancel-upload]').trigger('click');
      expect(writes).toHaveLength(1);
      await input.trigger('change');
      await materials.get('[data-testid=material-upload]').trigger('click');
      await materials.get('[data-testid=material-upload]').trigger('click');
      await vi.waitFor(() => expect(writes[1]?.operation).toBe("attachmentUpload"));
      expect(materials.text()).toContain(attachment.refId);
      expect(writes).toHaveLength(2);
      expect(writes[1]).toMatchObject({ operation: 'attachmentUpload', attachment: { refId: attachment.refId, contentBase64: 'YWJj', fileName:'qa.txt',expectedVersion:'0' } });
      expect(materials.get('[data-testid=material-file]').text()).toContain('qa.txt');
      await materials.get('[data-testid=material-path]').setValue('fixtures/qa.txt');
      await materials.get('[data-testid=material-choice]').setValue(attachment.refId);
      await materials.get('[data-testid=material-bind]').trigger('click');
      expect(materials.get('[data-testid=material-bound]').text()).toContain('fixtures/qa.txt');
      expect(execution.materials.attachmentPaths['fixtures/qa.txt']).toEqual({ refId: attachment.refId, version: '7', hash: attachment.hash });
      await materials.get('[data-testid=material-delete]').trigger('click');
      expect(materials.get('[data-testid=material-impact]').text()).toContain("fixtures/qa.txt");
      await materials.get('[data-testid=material-impact-cancel]').trigger('click');
      expect(writes).toHaveLength(2);
      await materials.get('[data-testid=material-unbind]').trigger('click');
      await materials.get('[data-testid=material-confirm]').trigger('click');
      expect(execution.materials.attachments).toEqual([]);
      expect(writes).toHaveLength(2);
      await materials.get('[data-testid=material-delete]').trigger('click');
      await materials.get('[data-testid=material-confirm]').trigger('click'); await flushPromises();
      expect(writes[2]).toMatchObject({operation:'attachmentRemove',refId:attachment.refId,expectedVersion:'7'});
      expect(materials.find('[data-testid=material-file]').exists()).toBe(false);
      online.sessions[workspaceId]!.projects[0]!.myRole = 'VIEWER'; await flushPromises();
      expect(input.attributes('disabled')).toBeDefined();
      expect(materials.get('[data-testid=material-bind]').attributes('disabled')).toBeDefined();
    } finally { wrapper.unmount(); adapter.stop(); execution.setVisible(false); }
  });
  it('retains a captured case after verification, duplicate retry and a subsequent case save', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    project.environments.push({ id: crypto.randomUUID(), name: "test", variables: {}, baseUrls: {} });
    const api = createMemoryApi();
    const online = createOnlineStore({ api });
    const execution = online.execution;
    let remote = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: "contract-files-v1" as const,
      contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    const writes: Extract<OnlineExecutionInput, { operation: 'saveAssetEdit' }>[] = [];
    api.onlineExecution = async input => {
      if (input.operation === "assets") return remote;
      if (input.operation !== "saveAssetEdit") throw new Error("Unexpected operation");
      if (input.verifyOnly) return { status: "saved", disposition: "recovered", view: remote };
      writes.push(input);
      const merged = applyProjectSave(remote.project, input.change);
      if (merged.status === "conflict") return { ...merged, view: remote };
      remote = { ...remote, project: merged.project, assets: { ...remote.assets, version: String(writes.length + 1),
        manifestHash: (writes.length === 1 ? 'b' : 'c').repeat(64) } };
      return writes.length === 1 ? { status: "unknown" } : { status: "saved", disposition: "written", view: remote };
    };
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true);
    execution.acceptDirectoryView(EXECUTION_CONTEXT, remote);
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => false);
    try {
      await adapter.editor.load(adapter.apiEntries()[0]!.locator);
      const { saveNewRequestCase } = await import('../../../src/renderer/src/stores/requestCapture.js');
      const source = { request: adapter.editor.api!.contract.request, parameters: {} };
      const session = adapter.editor.sessions[adapter.editor.activeKey!]!;
      await expect(saveNewRequestCase(adapter.editor, 'Captured', source)).rejects.toThrow('online-save-feedback');
      await expect(saveNewRequestCase(adapter.editor, 'Captured', source)).rejects.toThrow('online-save-feedback');
      expect(writes).toHaveLength(1);
      expect(session.sourceProjectRevision).toBe('a'.repeat(64));
      await execution.verifyAssetSave();
      expect.soft(session.sourceProjectRevision).toBe('b'.repeat(64));
      expect(adapter.cases.pendingDeletes).toEqual({});
      expect(adapter.editor.api!.cases.filter(row => row.name === 'Captured')).toHaveLength(1);
      await saveNewRequestCase(adapter.editor, 'Another', source);
      expect.soft(session.sourceProjectRevision).toBe('c'.repeat(64));
      expect(adapter.editor.api!.cases.filter(row => row.name === 'Another')).toHaveLength(1);
      expect(remote.project.collections[0]!.apis[0]!.cases.map(row => row.name)).toEqual(expect.arrayContaining(['Captured','Another']));
    } finally { adapter.stop(); execution.setVisible(false); }
  });
  it('A12 preserves the newest online version when independent case receipts arrive out of order', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const cases = project.collections[0]!.apis[0]!.cases;
    cases.push({ ...structuredClone(cases[0]!), id: crypto.randomUUID(), name: "Other" });
    const api = createMemoryApi();
    const { execution } = createOnlineStore({ api });
    let remote = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: "contract-files-v1" as const,
      contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    const bases: string[] = [];
    api.onlineExecution = async input => {
      if (input.operation === "assets") return remote;
      if (input.operation !== "saveAssetEdit") throw new Error("Unexpected operation");
      bases.push(input.baseVersion);
      const merged = applyProjectSave(remote.project, input.change);
      if (merged.status === "conflict") return { ...merged, view: remote };
      remote = { ...remote, project: merged.project, assets: { ...remote.assets, version: String(bases.length + 1),
        manifestHash: "bcd"[bases.length - 1]!.repeat(64) } };
      const view = remote;
      if (bases.length === 1) await delay;
      return { status: "saved", disposition: "written", view };
    };
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true);
    execution.acceptDirectoryView(EXECUTION_CONTEXT, remote);
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => false);
    try {
      await adapter.editor.load(adapter.apiEntries()[0]!.locator);
      const session = adapter.editor.sessions[adapter.editor.activeKey!]!;
      const first = session.api.cases[0]!;
      const other = session.api.cases.at(-1)!;
      first.name = "First save";
      const delayed = adapter.editor.saveCaseDraft({ caseId: first.id, scope: first.scope });
      other.name = "Next save";
      await adapter.editor.saveCaseDraft({ caseId: other.id, scope: other.scope });
      first.name = "New local edit";
      release();
      await delayed;
      expect.soft(session.sourceProjectRevision).toBe("c".repeat(64));
      expect.soft(session.sourceApiRevision).toBe("c".repeat(64));
      expect(JSON.parse(session.snapshot).cases.map((item: { name: string }) => item.name)).toEqual(expect.arrayContaining(["First save", "Next save"]));
      expect(first.name).toBe("New local edit");
      await adapter.editor.saveCaseDraft({ caseId: first.id, scope: first.scope });
      expect(bases).toEqual(["1", "1", "3"]);
    } finally { release(); adapter.stop(); execution.setVisible(false); }
  });
  it.each([["api",false], ["case",false], ["api",true], ["case",true]] as const)(
    "A12 refuses an overlapping API and case write after starting %s, then retries on the acknowledged version (recovered %s)", async (first, recovered) => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const api = createMemoryApi();
    const { execution } = createOnlineStore({ api });
    let remote = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: "contract-files-v1" as const,
      contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    const writes: string[] = [];
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    api.onlineExecution = async input => {
      if (input.operation === "assets") return remote;
      if (input.operation !== "saveAssetEdit") throw new Error("Unexpected operation");
      if (input.verifyOnly) return { status: "saved", disposition: "recovered", view: remote };
      writes.push(input.change.kind + "/" + input.baseVersion);
      const merged = applyProjectSave(remote.project, input.change);
      if (merged.status === "conflict") return { ...merged, view: remote };
      remote = { ...remote, project: merged.project, assets: { ...remote.assets, version: String(writes.length + 1),
        manifestHash: (writes.length === 1 ? "b" : "c").repeat(64) } };
      const view = remote;
      if (writes.length === 1 && recovered) return { status: "unknown" };
      if (writes.length === 1) await delay;
      return { status: "saved", disposition: "written", view };
    };
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true);
    execution.acceptDirectoryView(EXECUTION_CONTEXT, remote);
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => false);
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const banner = mount(OnlineProjectUpdates, { props: { execution }, global: { plugins: [i18n] } });
    try {
      const { editor } = adapter;
      await editor.load(adapter.apiEntries()[0]!.locator);
      const session = editor.sessions[editor.activeKey!]!;
      const { id: caseId, scope } = session.api.cases[0]!;
      const saveApi = () => editor.save();
      const saveCase = () => editor.saveCaseDraft({ caseId, scope });
      const retry = first === "api" ? saveCase : saveApi;
      if (first === "api") session.api.documentation = "Saved docs";
      else session.api.cases[0]!.name = "Saved case";
      const delayed = first === "api" ? saveApi() : saveCase();
      if (recovered) await expect(delayed).rejects.toThrow("online-save-feedback");
      session.api.documentation = "Saved docs";
      session.api.cases[0]!.name = "Saved case";
      const blocked = await retry().catch(error => error);
      const before = [...writes];
      release();
      if (recovered) await execution.verifyAssetSave();
      else await delayed;
      await flushPromises();
      expect.soft(before).toEqual([first + "/1"]);
      expect.soft(blocked).toMatchObject({ message: "online-save-feedback" });
      expect.soft(banner.text()).toContain("请重新保存");
      i18n.global.locale.value = "en";
      await flushPromises();
      expect.soft(banner.text()).toContain("save it again");
      expect(session.api.documentation).toBe("Saved docs");
      expect(session.api.cases[0]!.name).toBe("Saved case");
      await retry();
      expect(writes).toEqual([first + "/1", (first === "api" ? "case" : "api") + "/2"]);
      expect(session.sourceProjectRevision).toBe("c".repeat(64));
      expect(session.sourceApiRevision).toBe("c".repeat(64));
      expect(JSON.parse(session.snapshot)).toEqual(remote.project.collections[0]!.apis[0]);
      expect(banner.text()).not.toContain("save it again");
    } finally { release(); banner.unmount(); adapter.stop(); execution.setVisible(false); }
  });
  it('defers a case scope migration while its original save requires verification', async () => {
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    project.environments.push({ id: crypto.randomUUID(), name: "test", variables: {}, baseUrls: {} });
    const api = createMemoryApi();
    const online = createOnlineStore({ api });
    const execution = online.execution;
    let remote = { project, problems: [], assets: { ...EXECUTION_CONTEXT.scope, format: "contract-files-v1" as const,
      contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    const writes: Extract<OnlineExecutionInput, { operation: 'saveAssetEdit' }>[] = [];
    api.onlineExecution = async input => {
      if (input.operation === "assets") return remote;
      if (input.operation !== "saveAssetEdit") throw new Error("Unexpected operation");
      if (input.verifyOnly) return { status: "saved", disposition: "recovered", view: remote };
      writes.push(input);
      const merged = applyProjectSave(remote.project, input.change);
      if (merged.status === "conflict") return { ...merged, view: remote };
      remote = { ...remote, project: merged.project, assets: { ...remote.assets, version: String(writes.length + 1) } };
      return writes.length === 1 ? { status: "unknown" } : { status: "saved", disposition: "written", view: remote };
    };
    execution.activate(EXECUTION_CONTEXT); execution.setVisible(true);
    execution.acceptDirectoryView(EXECUTION_CONTEXT, remote);
    const adapter = createOnlineProjectAdapter(execution, api, () => false, () => false);
    try {
      await adapter.editor.load(adapter.apiEntries()[0]!.locator);
      const testCase = adapter.cases.addCase({ name: "New case", scope: "base" });
      await expect(adapter.cases.save()).rejects.toThrow("online-save-feedback");
      adapter.cases.changeScope(testCase.id, "base", "test");
      await expect(adapter.cases.save()).rejects.toThrow("online-save-feedback");
      expect(writes).toHaveLength(1);
      expect(await execution.verifyAssetSave()).toMatchObject({ assets: { version: "2" } });
      await adapter.cases.save();
      expect(writes[1]?.change).toMatchObject({ kind: "case", submitted: { id: testCase.id, scope: "test" },
        deletes: [{ caseId: testCase.id, scope: "base" }] });
      expect(remote.project.collections[0]!.apis[0]!.cases.filter(row => row.id === testCase.id).map(row => row.scope)).toEqual(["test"]);
    } finally { adapter.stop(); execution.setVisible(false); }
  });
  it('shows connection, cancellation, release and missing evidence in Chinese and English without opening raw data', () => {
    for (const language of ['zh-CN', 'en'] as const) {
      const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
      execution.connection = 'disconnected';
      execution.report = { executionId: '100', verdict: 'interrupted', executionFact: 'uncertain', reasonCode: 'input-capacity-exceeded' };
      execution.jobs = [{ jobId: '99', executionId: '100', agentId: '5', state: 'running', cancelState: 'requested', executionReleased: false, reportState: 'pending', task: { protocolVersion: 1, jobId: '99', executionId: '100', scope: { workspaceId: '11', groupId: '22', projectId: '33' }, submittedByUserId: '7', contractProjectId: '00000000-0000-4000-8000-000000000018', snapshotId: '66', manifestHash: 'a'.repeat(64), target: { kind: 'workflow', workflowId: '00000000-0000-4000-8000-000000000091' }, policyVersion: '0', requiredCoreBuildId: 'b'.repeat(64), scriptPlanDigest: 'c'.repeat(64), executionProfile: 'no-script', runtimeCompatibilityId: 'persisted-controlled-runtime', dispatchKind: 'dedicated-task', requiredCapabilities: ['task:workflow'] } }];
      const { i18n } = createI18nInstance(); i18n.global.locale.value = language;
      const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
      const text = wrapper.text();
      expect(text).toContain(language === 'zh-CN' ? '控制连接' : 'Control connection');
      expect(text).toContain(language === 'zh-CN' ? '已申请取消，等待收束确认' : 'Cancellation requested; awaiting release confirmation');
      expect(text).toContain(language === 'zh-CN' ? '尚未确认释放' : 'Release not confirmed');
      expect(text).toContain(language === 'zh-CN' ? '是否执行尚不确定' : 'Execution is uncertain');
      expect(text).toContain(language === 'zh-CN' ? '完整 Core 输出不可用' : 'Complete Core output is unavailable');
      expect(wrapper.find('textarea').exists()).toBe(false);
      expect(wrapper.find('details[open]').exists()).toBe(false);
      expect(text).not.toContain('onlineExecution.');
      wrapper.unmount();
    }
  });
  it('explains how to preserve a conflicted whole-project draft in both languages', async () => {
    const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
    execution.error = 'online-directory-project-draft-conflict';
    const { i18n } = createI18nInstance();
    const wrapper = mount(OnlineExecutionPanel, { props: { execution }, global: { plugins: [i18n] } });
    i18n.global.locale.value = 'zh-CN';
    await flushPromises();
    expect(wrapper.get('[data-testid="online-execution-error"]').text()).toContain('请先复制需要保留的修改');
    i18n.global.locale.value = 'en';
    await flushPromises();
    expect(wrapper.get('[data-testid="online-execution-error"]').text()).toContain('Copy the edits you want to keep');
    wrapper.unmount();
  });
});
// path 实体化（2026-09-08）：种子内容 path 首段=项目实体 UUID（memory 替身种子常量防漂移）
const API_PATH = `${ONLINE_SEED_PROJECT_ID}/collections/示例集合/apis/示例接口/api.yaml`;
const VALID_API_YAML = [
  "contract:",
  "  formatVersion: 1",
  "  id: 2e8a7f71-3c07-42ea-85a4-15ed01d7a101",
  "  metadata:",
  "    name: 示例接口",
  '    description: ""',
  "    tags: []",
  "    version: 1.0.0",
  "    status: draft",
  "  request:",
  "    protocol: http",
  "    method: GET",
  "    baseUrl: https://api.example.test",
  '    path: "/ping"',
  "    pathParams: []",
  "    query:",
  "      - kind: inline",
  "        id: 2e8a7f71-3c07-42ea-85a4-15ed01d7a102",
  "        name: page",
  "        schema:",
  "          kind: scalar",
  "          type: string",
  "        required: false",
  "        enabled: true",
  '        description: ""',
  '        value: "1"',
  "    headers: []",
  "    cookies: []",
  "    auth:",
  "      kind: bearer",
  "      token:",
  "        id: credential-reference-1",
  "        policy: test-policy",
  "    body:",
  "      kind: json",
  '      content: "{}"',
  "  responses: []",
  "cases: []",
  'documentation: ""',
  "",
].join("\n");

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
  });
  localStorage.setItem("apicc.locale", "zh-CN");
});

enableAutoUnmount(afterEach);

function bodyFind(testid: string): DOMWrapper<Element> | null {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  return el ? new DOMWrapper(el) : null;
}

function expectBody(testid: string): DOMWrapper<Element> {
  const w = bodyFind(testid);
  if (!w) throw new Error(`document.body 中找不到 [data-testid="${testid}"]（Modal 传送门未渲染？）`);
  return w;
}

function bodyHas(testid: string): boolean {
  return bodyFind(testid) !== null;
}

function findTreeNode(node: TreeNodeDTO | null | undefined, kind: TreeNodeDTO["kind"], id: string): TreeNodeDTO | undefined {
  if (!node) return undefined;
  if (node.kind === kind && node.id === id) return node;
  if (!("children" in node) || !node.children) return undefined;
  for (const child of node.children) {
    const found = findTreeNode(child, kind, id);
    if (found) return found;
  }
  return undefined;
}

function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

interface Fixture {
  api: ApiccApi;
  workspace: ReturnType<typeof useWorkspaceStore>;
  online: ReturnType<typeof createOnlineStore>;
  tabs: ReturnType<typeof createTabsStore>;
  mount: (component: Parameters<typeof mount>[0], props?: Record<string, unknown>) => Promise<ReturnType<typeof mount>>;
}

/** 在线 store 已登录 + 已打开在线工作区的装配（各组件共享）。 */
async function fixture(onlineRootFile: "apitern.workspace.yaml" | "apicc.workspace.yaml" = "apitern.workspace.yaml"): Promise<Fixture> {
  const api = createMemoryApi({ onlineRootFile });
  api.seedWorkspace(); // 本地内存工作区（TopBar 本地打开用例的 wsOpen 回退语义）
  // seedWorkspace intentionally has a fire-and-forget signature; treeGet awaits its real pendingSeed
  // initialization barrier without opening the renderer's local workspace state.
  await api.treeGet();
  const online = createOnlineStore({ api, storage: memStorage() });
  online.addProfile(SERVER, "团队服务器");
  await online.login("alice", "password8");
  await online.refreshWorkspaces();
  await online.openWorkspace(online.workspaces[0]!);
  const workspace = useWorkspaceStore(api);
  const tree = useTreeStore(api, workspace);
  const plugins = createPluginsStore({ api });
  const importW = useImportWizardStore(api, workspace);
  // 计划 C 任务 6：TopBar 退出在线工作区确认需要 tabs store（签列表/草稿态统计 + 关签编排）
  const editor = useEditorStore(api, () => ({ root: workspace.root, readOnly: workspace.readOnly }));
  const workflowDesign = useWorkflowDesignStore(api);
  const tabs = createTabsStore({ workspace, tree, online, editor, workflowDesign, storage: memStorage() });
  const { i18n } = createI18nInstance();
  const mountWith = async (component: Parameters<typeof mount>[0], props: Record<string, unknown> = {}) =>
    mount(component, { props: { api, workspace, tree, online, plugins, tabs, importW, workflowDesign, reportError: () => {}, openProject: () => {}, openOnlineWorkspace: () => {}, openOnlineProject: () => {}, ...props }, global: { plugins: [i18n] } });
  return { api, workspace, online, tabs, mount: mountWith };
}

/** 预置合法 api.yaml 内容（推到在线替身），返回版本 2。 */
async function seedValidApi(fixture_: Fixture) {
  await fixture_.api.onlineFilePut({ workspaceId: fixture_.online.activeWorkspace!.id, path: API_PATH, content: VALID_API_YAML, baseVersion: 1 });
}

describe("OnlineApiEditor（裁定 B：api.yaml 级编辑 / 只读 / 坏数据 problems）", () => {
  it("未选中任何文件 → 区分有效项目本机/代理执行与旧格式迁移", async () => {
    const f = await fixture();
    const wrapper = await f.mount(OnlineApiEditor);
    expect(wrapper.find('[data-testid="online-guide"]').exists()).toBe(true);
    expect.soft(wrapper.get('[data-testid="online-guide"]').text()).toContain("有效项目");
    expect.soft(wrapper.get('[data-testid="online-guide"]').text()).toContain("本机");
    expect.soft(wrapper.get('[data-testid="online-guide"]').text()).toContain("代理");
    expect.soft(wrapper.get('[data-testid="online-guide"]').text()).toContain("旧格式");
  });

  it("EDITOR 选中接口：表单渲染、可改、保存推送（版本前移 + 已保存提示）", async () => {
    const f = await fixture();
    await seedValidApi(f);
    await f.online.selectNode("api", API_PATH);
    const wrapper = await f.mount(OnlineApiEditor);
    expect(wrapper.find('[data-testid="online-editor-name"]').exists()).toBe(true);
    expect((wrapper.find('[data-testid="online-editor-name"]').element as HTMLInputElement).value).toBe("示例接口");
    expect(wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(true);
    await wrapper.find('[data-testid="online-tab-auth"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="online-auth-secret-note"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="auth-token"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("credential-reference-1");
    await wrapper.find('[data-testid="online-tab-params"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-testid="online-editor-name"]').setValue("在线改名");
    await wrapper.find('[data-testid="online-editor-url"]').setValue("/v2/ping");
    await wrapper.find('[data-testid="kv-value"]').setValue("2");
    expect(f.online.editorDirty).toBe(true);
    await wrapper.find('[data-testid="online-save-btn"]').trigger("click");
    await flushPromises();
    expect(f.online.conflict).toBeNull();
    expect(f.online.editorVersion).toBe(3);
    expect(f.online.editorDirty).toBe(false);
    expect(wrapper.find('[data-testid="online-saved-tip"]').exists()).toBe(true);
    const saved = await f.api.onlineFilesGet({ workspaceId: f.online.activeWorkspace!.id, paths: [API_PATH] });
    const savedText = saved.files[0]!.content;
    expect(parseYaml(savedText)).toMatchObject({
      contract: {
        metadata: { name: "在线改名" },
        request: {
          path: "/v2/ping",
          query: [{ name: "page", value: "2" }],
          auth: { kind: "bearer", token: { id: "credential-reference-1", policy: "test-policy" } },
        },
      },
    });
    expect(savedText).not.toMatch(/^(name|method|url):/m);
  });

  it("VIEWER（工作区只读）：无保存钮、输入禁用、只读徽标", async () => {
    const f = await fixture();
    await seedValidApi(f);
    const session = f.online.sessions[f.online.activeWorkspaceId!]!;
    session.workspace.myRole = "VIEWER";
    const project = session.projects.find(({ id }) => id === ONLINE_SEED_PROJECT_ID)!;
    project.myRole = "VIEWER";
    await f.online.selectNode("api", API_PATH);
    const wrapper = await f.mount(OnlineApiEditor);
    expect(wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="online-readonly-badge"]').exists()).toBe(true);
    expect((wrapper.find('[data-testid="online-editor-name"]').element as HTMLInputElement).disabled).toBe(true);
    project.myRole = "EDITOR";
    await flushPromises();
    expect(wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="online-readonly-badge"]').exists()).toBe(false);
  });

  it("项目级 ACL 覆盖 VIEWER：该项目子树接口同样只读（path 实体化：按 projects.id 前缀定位）", async () => {
    const f = await fixture();
    // path 实体化（2026-09-08）：项目内 path 首段=项目实体 id（2026-09-09 BIGINT 化后为数字字符串）；
    // 内存替身按 baseVersion=0 建新文件
    const pid = "101";
    const pidPath = `${pid}/collections/示例集合/apis/示例接口/api.yaml`;
    await f.api.onlineFilePut({ workspaceId: f.online.activeWorkspace!.id, path: pidPath, content: VALID_API_YAML, baseVersion: 0 });
    f.online.sessions[f.online.activeWorkspaceId!]!.projects = [{ id: pid, name: "示例项目", myRole: "VIEWER" }];
    await f.online.selectNode("api", pidPath);
    const wrapper = await f.mount(OnlineApiEditor);
    expect(wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
  });

  it("坏数据及缺失引用 → problems 展示原文，不崩、无表单与保存入口", async () => {
    const f = await fixture();
    const missingReference = VALID_API_YAML.replace(
      "      kind: bearer\n      token:\n        id: credential-reference-1\n        policy: test-policy",
      "      kind: componentRef\n      componentId: 00000000-0000-4000-8000-000000000099\n      expectedKind: auth",
    );
    await f.api.onlineFilePut({ workspaceId: f.online.activeWorkspace!.id, path: API_PATH, content: missingReference, baseVersion: 1 });
    await f.online.selectNode("api", API_PATH);
    const referenceWrapper = await f.mount(OnlineApiEditor);
    expect(referenceWrapper.find('[data-testid="online-problems"]').text()).toContain("ASSET_REFERENCE_MISSING");
    expect(referenceWrapper.find('[data-testid="online-editor-name"]').exists()).toBe(false);
    expect(referenceWrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);

    // 保持完整的新 ApiAsset 外形，仅缺 HTTP path，验证 strict schema 错误仍原文可见。
    const invalidApi = VALID_API_YAML.replace('    path: "/ping"\n', "");
    await f.api.onlineFilePut({ workspaceId: f.online.activeWorkspace!.id, path: API_PATH, content: invalidApi, baseVersion: 2 });
    await f.online.selectNode("api", API_PATH, { force: true });
    const wrapper = await f.mount(OnlineApiEditor);
    const problems = wrapper.find('[data-testid="online-problems"]');
    expect(problems.exists()).toBe(true);
    expect(problems.text()).toContain("path");
    expect(wrapper.find('[data-testid="online-raw"]').text()).toContain("contract:");
    expect(wrapper.find('[data-testid="online-editor-name"]').exists()).toBe(false);
  });

  it.each(["apitern.workspace.yaml", "apicc.workspace.yaml"] as const)("旧选择命中配置文件时显示接口选择指引 %s", async rootFile => {
    const f = await fixture(rootFile);
    await f.online.selectNode("file", rootFile);
    const wrapper = await f.mount(OnlineApiEditor);
    expect(wrapper.find('[data-testid="online-raw"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("在左侧选择一个接口");
    expect(wrapper.text()).not.toContain(rootFile);
  });
});

describe("OnlineConflictDialog（409 → 保留草稿或用远端版本覆盖）", () => {
  it("conflict 置位 → 传送门渲染服务端版本信息；保留草稿 → 关闭弹窗且保留本地编辑", async () => {
    const f = await fixture();
    await seedValidApi(f);
    await f.online.selectNode("api", API_PATH);
    f.online.editorApi!.contract.metadata.name = "我的本地编辑";
    f.api.onlineFilePut = async () => ({ outcome: "conflict", conflict: { code: "version_conflict", currentVersion: 9, currentHash: "h9" } });
    await f.online.saveApi();
    await f.mount(OnlineConflictDialog);
    expect(expectBody("online-conflict-text").text()).toContain("9");
    const keep = expectBody("online-conflict-discard");
    expect(keep.text()).toBe("保留草稿");
    expect(keep.classes()).toContain("ant-btn-primary");
    const replace = expectBody("online-conflict-pull");
    expect(replace.text()).toBe("用远端版本覆盖草稿");
    expect(replace.classes()).toContain("ant-btn-dangerous");
    await keep.trigger("click");
    await flushPromises();
    expect(f.online.conflict).toBeNull();
    expect(f.online.editorApi?.contract.metadata.name).toBe("我的本地编辑");
  });

  it("用远端版本覆盖草稿 → 重取服务端最新重新渲染（丢弃本地编辑）", async () => {
    const f = await fixture();
    await seedValidApi(f);
    await f.online.selectNode("api", API_PATH);
    f.online.editorApi!.contract.metadata.name = "我的本地编辑";
    f.api.onlineFilePut = async () => ({ outcome: "conflict", conflict: { code: "version_conflict", currentVersion: 9, currentHash: "h9" } });
    await f.online.saveApi();
    await f.mount(OnlineConflictDialog);
    await expectBody("online-conflict-pull").trigger("click");
    await flushPromises();
    expect(f.online.conflict).toBeNull();
    expect(f.online.editorApi?.contract.metadata.name).toBe("示例接口"); // 服务端内容覆盖
    expect(f.online.editorDirty).toBe(false);
  });
});

describe("OnlineMigrateDialog（裁定 D：目录选择 + 进度 + 结果清单）", () => {
  it.each(["zh-CN", "en"] as const)("shows both conflicting root names and recovery guidance in %s", async language => {
    const f = await fixture();
    f.online.migrateDialogOpen = true;
    const dir = mkdtempSync(join(tmpdir(), "apitern-migrate-ui-"));
    try {
      for (const name of ["apitern.workspace.yaml", "apicc.workspace.yaml"]) writeFileSync(join(dir, name), "private-metadata");
      f.api.wsPickDirectory = async () => dir;
      const { i18n } = createI18nInstance();
      i18n.global.locale.value = language;
      mount(OnlineMigrateDialog, { props: { api: f.api, online: f.online, reportError: () => {} }, global: { plugins: [i18n] } });
      await expectBody("migrate-push-btn").trigger("click");
      await flushPromises();
      const alert = expectBody("migrate-error").text();
      expect(alert).toContain("apitern.workspace.yaml");
      expect(alert).toContain("apicc.workspace.yaml");
      expect(alert).toContain(language === "en" ? "Back up" : "备份");
      expect(alert).not.toContain("private-metadata");
      expect(bodyHas("migrate-result")).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("R7 丢弃旧工作区的目录选择，即使另一工作区已重新打开迁移向导", async () => {
    const f = await fixture();
    let finishPick!: (directory: string) => void;
    const pick = new Promise<string>((resolve) => { finishPick = resolve; });
    f.api.wsPickDirectory = () => pick;
    const migrate = vi.spyOn(f.online, "migratePull");
    f.online.migrateDialogOpen = true;
    await f.mount(OnlineMigrateDialog, { canMigrate: () => true });
    await expectBody("migrate-pull-btn").trigger("click");
    expect(expectBody("migrate-push-btn").attributes("disabled")).toBeDefined();
    f.online.migrateDialogOpen = false;
    f.online.activeWorkspaceId = "another-workspace";
    f.online.migrateDialogOpen = true;
    await flushPromises();
    finishPick("/tmp/old-workspace-selection");
    await flushPromises();
    expect(migrate).not.toHaveBeenCalled();
    expect(expectBody("migrate-push-btn").attributes("disabled")).toBeUndefined();
  });
  it("拉取：选目录后执行，结果清单计数与明细上屏", async () => {
    const f = await fixture();
    f.online.migrateDialogOpen = true; // a-modal 传送门渲染前置（显隐由 store 驱动）
    const dir = mkdtempSync(join(tmpdir(), "apicc-ui-pull-"));
    try {
      f.api.wsPickDirectory = async () => dir;
      await f.mount(OnlineMigrateDialog);
      await expectBody("migrate-pull-btn").trigger("click");
      await flushPromises();
      expect(f.online.migrationResult?.direction).toBe("pull");
      expect(expectBody("migrate-result").text()).toContain("6"); // 新拉 6（种子文件数：根配置+项目内 5，无 group.yaml——分组已实体化）
      expect(bodyHas("migrate-result-list")).toBe(true);
      expect(expectBody("migrate-result-list").text()).toContain("apitern.workspace.yaml");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("推送：差异 batch 执行后树刷新 + 冲突默认跳过列出", async () => {
    const f = await fixture();
    f.online.migrateDialogOpen = true;
    const projectDir = { group: "示例分组", project: "示例项目" };
    const prefix = "groups/示例分组/projects/示例项目";
    const added = "collections/示例集合/apis/新增接口/api.yaml";
    const conflict = API_PATH.replace(ONLINE_SEED_PROJECT_ID, prefix);
    const loose = "groups/g/new.yaml";
    f.api.onlineMigrateScan = async () => ({
      files: [
        { path: `${prefix}/${added}`, hash: "hn", content: VALID_API_YAML, projectDir },
        { path: conflict, hash: "hc", content: "local edit", projectDir },
        { path: loose, hash: "hl", content: "private", projectDir: null },
      ],
    });
    const batch = f.api.onlineFilesBatch.bind(f.api);
    const sent: string[][] = [];
    f.api.onlineFilesBatch = async (input) => {
      sent.push(input.files.map(file => file.path));
      await seedValidApi(f); // 读取清单后，该接口被另一位成员更新。
      return batch(input);
    };
    const refresh = vi.spyOn(f.api, "onlineTreeView");
    await f.mount(OnlineMigrateDialog);
    await expectBody("migrate-push-btn").trigger("click");
    await flushPromises();
    expect(f.online.migrationResult?.pushed).toBe(1);
    expect(sent).toEqual([[`${ONLINE_SEED_PROJECT_ID}/${added}`, API_PATH]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(f.online.migrationResult).toMatchObject({ conflicts: 1, failed: 1 });
    expect(f.online.migrationResult?.details).toEqual(expect.arrayContaining([
      { path: loose, action: "failed" },
      { path: `${prefix}/${added}`, action: "pushed" },
      { path: conflict, action: "conflict" },
    ]));
    expect(expectBody("migrate-result-list").text()).toContain(conflict);
    expect(expectBody("migrate-result").text()).toContain("1");
    expect(bodyHas("migrate-progress")).toBe(false); // 结束后进度条消失
  });

  it("迁移中：按钮禁用、进度可见（进度按批次更新入 store）", async () => {
    const f = await fixture();
    f.online.migrateDialogOpen = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.api.onlineMigrateScan = async () => {
      await gate;
      return { files: [] };
    };
    await f.mount(OnlineMigrateDialog);
    const click = expectBody("migrate-pull-btn").trigger("click");
    await flushPromises();
    expect(f.online.migrating).toBe(true);
    expect(bodyHas("migrate-progress")).toBe(true);
    expect((expectBody("migrate-pull-btn").element as HTMLButtonElement).disabled).toBe(true);
    release();
    await click;
    await flushPromises();
    expect(f.online.migrating).toBe(false);
  });
});

describe("TopBar 主页入口与工作区名（本地/在线并存驻留，计划 C 任务 2）", () => {
  it("主页入口恒在（无模式徽标）；本地打开后开在线：并存驻留，名称切在线工作区名", async () => {
    const f = await fixture();
    await f.online.closeWorkspace(); // 先回到无工作区上下文（fixture 默认在线已开）
    const wrapper = await f.mount(TopBar);
    // 主页按钮恒在（M11：取代本地/在线徽标位置，模式由项目来源决定）
    expect(wrapper.find('[data-testid="topbar-home"]').exists()).toBe(true);
    await f.workspace.open("/tmp/ws");
    await flushPromises();
    expect(wrapper.find('[data-testid="topbar-home"]').exists()).toBe(true);
    // 打开在线工作区 → 顶栏名称切在线工作区名；本地工作区原样驻留（互斥退役）
    await f.online.openWorkspace(f.online.workspaces[0]!);
    await flushPromises();
    expect(f.workspace.opened).toBe(true); // 并存：本地不退
    expect(wrapper.find('[data-testid="workspace-name"]').text()).toContain(f.online.activeWorkspace!.name);
  });

  it("在线激活时点「打开本地目录」→ 本地打开且在线会话原样驻留（并存，互斥退役）", async () => {
    const f = await fixture();
    let pickCount = 0;
    f.api.wsPickDirectory = async () => {
      pickCount += 1;
      return "/tmp/ws";
    };
    const activeBefore = f.online.activeWorkspaceId;
    const wrapper = await f.mount(HomeView);
    await wrapper.find('[data-testid="home-open-dir"]').trigger("click");
    await flushPromises();
    expect(pickCount).toBe(1);
    expect(f.workspace.opened).toBe(true); // 本地已打开
    expect(f.online.activeWorkspaceId).toBe(activeBefore); // 在线会话原样驻留（不退在线）
    expect(f.online.sessions[activeBefore!]).toBeDefined();
  });

  it("在线激活时点「打开本地目录」但取消目录选择 → 双方不变（本地未开、在线驻留原样）", async () => {
    const f = await fixture();
    f.api.wsPickDirectory = async () => ""; // 用户取消
    const activeBefore = f.online.activeWorkspaceId;
    const wrapper = await f.mount(HomeView);
    await wrapper.find('[data-testid="home-open-dir"]').trigger("click");
    await flushPromises();
    expect(f.online.activeWorkspaceId).toBe(activeBefore); // 在线保持
    expect(f.workspace.opened).toBe(false);
  });
});

describe("SideTree 在线只读装饰（裁定 A/E）", () => {
  it("treeRoot + readonly：显示业务接口并过滤文件，无新建/重命名/删除入口，点击发 select", async () => {
    const f = await fixture();
    const wrapper = await f.mount(SideTree, { treeRoot: f.online.onlineTree, readonly: true, emptyText: "在线空" });
    expect(wrapper.find('[data-testid="new-group"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="node-rename"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="node-delete"]').exists()).toBe(false);
    // 展开分组（递归展开后代容器）后 api/file 叶可见
    await wrapper.find('[data-testid="tree-group-toggle"]').trigger("click");
    const apiBtn = wrapper.find('[data-testid="tree-api"]');
    expect(apiBtn.exists()).toBe(true);
    const fileBtn = wrapper.find('[data-testid="tree-file"]');
    expect(fileBtn.exists()).toBe(false);
    await apiBtn.trigger("click");
    const selectedApi = findTreeNode(f.online.onlineTree, "api", API_PATH);
    expect(selectedApi).toBeDefined();
    expect(selectedApi).toMatchObject({
      source: "online",
      kind: "api",
      id: API_PATH,
      key: JSON.stringify(["online", f.online.activeWorkspaceId, "api", API_PATH]),
    });
    expect(wrapper.emitted("select")?.[0]).toEqual([selectedApi]);
    // 项目名可点（任务 7 冒烟修复：在线项目签成签入口）——readonly 下不发 tree.select，仅 emit select("project")
    const projLabel = wrapper.findAll(".label").find((e) => e.text() === "示例项目");
    expect(projLabel).toBeDefined();
    await projLabel!.trigger("click");
    const selects = wrapper.emitted("select") ?? [];
    const selectedProject = findTreeNode(f.online.onlineTree, "project", ONLINE_SEED_PROJECT_ID);
    expect(selectedProject).toBeDefined();
    expect(selectedProject).toMatchObject({ source: "online", kind: "project", id: ONLINE_SEED_PROJECT_ID, key: JSON.stringify(["online", f.online.activeWorkspaceId, "project", ONLINE_SEED_PROJECT_ID]) });
    expect(selects.at(-1)).toEqual([selectedProject]);
  });

  it("无 treeRoot 且本地未打开 → 空态用注入文案", async () => {
    const f = await fixture();
    f.workspace.reset();
    const wrapper = await f.mount(SideTree, { treeRoot: null, readonly: true, emptyText: "在线空" });
    expect(wrapper.text()).toContain("在线空");
  });
});

describe("OnlineLoginDialog 账号与工作区分离", () => {
  it("BROW-9 账号对话框不打开工作区；手动选择工作区后本地工作区原样驻留", async () => {
    const f = await fixture();
    await f.online.closeWorkspace(); // 退出在线（打开钮才可用——当前工作区打开中时禁用防重复）
    // 预置本地工作区（并存驻留：在线打开不得关闭本地）
    await f.workspace.open("/tmp/ws");
    expect(f.workspace.opened).toBe(true);
    const { i18n } = createI18nInstance();
    f.online.dialogOpen = true;
    const wrapper = mount(OnlineLoginDialog, {
      props: { online: f.online, apicc: f.api, tabs: f.tabs },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    expect(bodyFind("online-ws-list")).toBeNull();
    expect(bodyFind("online-ws-open")).toBeNull();
    expect(f.online.activeWorkspace).toBeNull();
    await expectBody("online-close").trigger("click");
    await f.online.openWorkspace(f.online.workspaces[0]!);
    await flushPromises();
    expect(f.workspace.opened).toBe(true); // 本地原样驻留（不再先关本地）
    expect(f.online.activeWorkspace?.name).toBe(f.online.workspaces[0]!.name);
    expect(f.online.dialogOpen).toBe(false); // 成功后收起
  });
});
