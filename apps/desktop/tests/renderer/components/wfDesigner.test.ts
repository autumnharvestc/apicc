// @vitest-environment jsdom
// 工作流设计器视图装配测试（M2-B 任务 4）。Vue Flow 在 jsdom 渲染受限（显式授权的
// 适配自由度）：断言以 store 缓冲 + data-testid 包裹层 + wfCanvas/wfBindings 数据层
// 为准——节点/边选中经 VueFlow 真实事件冒泡（jsdom 下可触发），画布拖拽无法模拟，
// position 写回的数据层语义在 wfCanvas.test.ts 锁定。组件内不加测试后门。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { computed, nextTick } from "vue";
import { newWorkbenchPosition, workbenchPositionKey, type WorkbenchPosition } from "../../../src/renderer/src/stores/workbenchPosition.js";
import { retainReport } from "../../../src/renderer/src/stores/navigationReports.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import type { ProjectLocator } from "../../../src/shared/locations.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useWfListStore } from "../../../src/renderer/src/stores/wfList.js";
import { useWorkflowDesignStore } from "../../../src/renderer/src/stores/workflowDesign.js";
import { buildBindIndex, type WfBindIndex, type BindOption } from "../../../src/renderer/src/wf/wfBindings.js";
import type { WfNodeData } from "../../../src/renderer/src/wf/wfCanvas.js";
import { applyEdgeAdd, applyNodeUpdate } from "../../../src/renderer/src/wf/wfCanvas.js";
import type { Workflow, WorkflowNode } from "@apitern/core";
import WfDesigner from "../../../src/renderer/src/components/WfDesigner.vue";
import WfList from "../../../src/renderer/src/components/WfList.vue";
import WfPropertyPanel from "../../../src/renderer/src/components/WfPropertyPanel.vue";
import WfResultDrawer from "../../../src/renderer/src/components/WfResultDrawer.vue";
import type { WorkflowRunResult } from "@apitern/core";
import RunsHistory from "../../../src/renderer/src/components/RunsHistory.vue";
import { useRunStore } from "../../../src/renderer/src/stores/run.js";
import { localLaunchProps } from "../../helpers/localLaunchProps.js";
import RunView from "../../../src/renderer/src/components/RunView.vue";
import { workflowToRunResult } from "@apitern/core/workflow/adapter";
import { VueFlow } from "@vue-flow/core";
import { Cascader as ACascader } from "ant-design-vue";

const root = "/tmp/ws";

beforeAll(() => {
  // jsdom 未实现的能力（antd 响应式断点 / Vue Flow 尺寸与矩阵运算）按既有先例打桩。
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
  // jsdom has no SVG layout. Vue Flow measures real edge labels after insertion.
  if (!SVGElement.prototype.hasOwnProperty("getBBox"))
    Object.defineProperty(SVGElement.prototype,"getBBox",{configurable:true,value:()=>new DOMRect(0,0,40,14)});
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  (globalThis as Record<string, unknown>).DOMMatrixReadOnly = class {
    m22: number;
    constructor(transform?: string) {
      const scale = transform?.match(/scale\(([1-9.]+)\)/)?.[1];
      this.m22 = scale !== undefined ? +scale : 1;
    }
  };
  localStorage.setItem("apicc.locale", "zh-CN");
});

enableAutoUnmount(afterEach);

/** 显式装配辅助（组合根约定的测试形态）：memory 种子 → 各 store 一次创建 → props 注入。 */
async function mountDesigner(position?:WorkbenchPosition, guardCases = false) {
  const api = createMemoryApi();
  api.seedWorkspace();
  let lastWfCreate: ReturnType<typeof api.wfCreate> | null = null;
  let lastWfGet: ReturnType<typeof api.wfGet> | null = null;
  let lastWfSave: ReturnType<typeof api.wfSave> | null = null;
  let lastWfSetStatus: ReturnType<typeof api.wfSetStatus> | null = null;
  let lastWfRun: ReturnType<typeof api.wfRun> | null = null;
  let lastWfDelete: ReturnType<typeof api.wfDelete> | null = null;
  const realWfCreate = api.wfCreate.bind(api);
  const realWfGet = api.wfGet.bind(api);
  const realWfSave = api.wfSave.bind(api);
  const realWfSetStatus = api.wfSetStatus.bind(api);
  const realWfRun = api.wfRun.bind(api);
  const realWfDelete = api.wfDelete.bind(api);
  api.wfCreate = (input) => (lastWfCreate = realWfCreate(input));
  api.wfGet = (locator) => (lastWfGet = realWfGet(locator));
  api.wfSave = (locator, workflow) => (lastWfSave = realWfSave(locator, workflow));
  api.wfSetStatus = (locator, next) => (lastWfSetStatus = realWfSetStatus(locator, next));
  api.wfRun = (input) => (lastWfRun = realWfRun(input));
  api.wfDelete = (locator) => (lastWfDelete = realWfDelete(locator));
  const workspace = useWorkspaceStore(api);
  await workspace.open(root);
  const localRoot = workspace.root;
  const project = workspace.tree!.children!.flatMap((group) => group.children ?? []).find((node) => node.kind === "project");
  if (!project || project.kind !== "project") throw new Error("Memory workspace is missing its project");
  const apiNode = project.children!.flatMap((collection) => collection.children ?? []).find((node) => node.kind === "api");
  if (!apiNode || apiNode.kind !== "api") throw new Error("Memory project is missing its API");
  const context = { root: localRoot, readOnly: false };
  const wfList = useWfListStore(api, () => context);
  await wfList.load(localRoot, project.locator);
  const source = guardCases ? localLaunchProps(api, workspace, project.locator) : undefined;
  const workflowDesign = useWorkflowDesignStore(api, () => context, source);
  const bindIndex: WfBindIndex = await buildBindIndex(workspace.tree, project.locator, (locator) => api.apiGet(locator));
  const seededApi = (await api.apiGet(apiNode.locator)).api;
  const caseName = seededApi.cases[0]!.name;
  const caseId = seededApi.cases[0]!.id;
  const errors: unknown[] = [];
  const { i18n } = createI18nInstance();
  const wrapper = mount(WfDesigner, {
    props: {
      workflowDesign,
      wfList,
      workspace,
      projectLocator: project.locator,
      bindIndex,
      reportError: (e: unknown) => errors.push(e),
    },
    global: { plugins: [i18n],...(position && {provide:{[workbenchPositionKey as symbol]:computed(()=>position)}}) },
  });
  await flushPromises();
  return {
    wrapper, api, workspace, wfList, design: workflowDesign, bindIndex, errors, context, source,
    projectLocator: project.locator, apiNode, caseId, caseName, root: localRoot,
    getLastWfCreate: () => lastWfCreate,
    getLastWfGet: () => lastWfGet,
    getLastWfSave: () => lastWfSave,
    getLastWfSetStatus: () => lastWfSetStatus,
    getLastWfRun: () => lastWfRun,
    getLastWfDelete: () => lastWfDelete,
    clearLastWfCreate: () => { lastWfCreate = null; },
    clearLastWfGet: () => { lastWfGet = null; },
    clearLastWfSave: () => { lastWfSave = null; },
    clearLastWfSetStatus: () => { lastWfSetStatus = null; },
    clearLastWfRun: () => { lastWfRun = null; },
    clearLastWfDelete: () => { lastWfDelete = null; },
  };
}

type DesignerContext = ReturnType<typeof mountDesigner> extends Promise<infer Context> ? Context : never;

async function waitForTrackedPromise<T>(getPromise: () => Promise<T> | null): Promise<T> {
  await vi.waitFor(() => expect(getPromise()).not.toBeNull());
  const promise = getPromise();
  if (!promise) throw new Error("Expected the real API call to have started");
  return await promise;
}

async function waitForWorkflowLoad(ctx: DesignerContext): Promise<void> {
  await waitForTrackedPromise(ctx.getLastWfGet);
  await vi.waitFor(() => expect(ctx.design.workflow).not.toBeNull());
}

async function saveWorkflowFromUi(ctx: DesignerContext): Promise<void> {
  await nextTick();
  ctx.clearLastWfSave();
  await ctx.wrapper.find('[data-testid="wf-save"]').trigger("click");
  await waitForTrackedPromise(ctx.getLastWfSave);
  await vi.waitFor(() => {
    expect(ctx.design.dirty).toBe(false);
    expect(ctx.design.saving).toBe(false);
  });
}

async function runWorkflowFromUi(ctx: DesignerContext): Promise<void> {
  ctx.clearLastWfRun();
  await ctx.wrapper.find('[data-testid="wf-run"]').trigger("click");
  const tracked = ctx.getLastWfRun();
  if (tracked) await tracked;
  await vi.waitFor(() => expect(ctx.design.runResult).not.toBeNull());
  await vi.waitFor(() => expect(ctx.design.running).toBe(false));
}

async function setStatusFromUi(ctx: DesignerContext, testid: string): Promise<void> {
  ctx.clearLastWfSetStatus();
  await ctx.wrapper.find(`[data-testid="${testid}"]`).trigger("click");
  await waitForTrackedPromise(ctx.getLastWfSetStatus);
  await vi.waitFor(() => {
    for (const action of ["wf-publish", "wf-enable", "wf-retract"]) {
      expect(ctx.wrapper.find(`[data-testid="${action}"]`).classes()).not.toContain("ant-btn-loading");
    }
  });
}

async function createAndOpenWorkflow(ctx: DesignerContext, name: string): Promise<Workflow> {
  const created = await ctx.wfList.create(name, ctx.projectLocator);
  ctx.clearLastWfGet();
  const item = ctx.wrapper.findAll('[data-testid="wf-list-item"]').find((node) => node.text().includes(name));
  if (!item) throw new Error(`Created workflow is missing from the list: ${name}`);
  await item.trigger("click");
  await waitForWorkflowLoad(ctx);
  return created;
}

/** Modal 传送门渲染于 document.body：body 作用域点击（先例同 components.test.ts expectBody）。 */
async function bodyClick(testid: string) {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  if (!el) throw new Error(`body 中找不到 [data-testid="${testid}"]`);
  await new DOMWrapper(el).trigger("click");
}

function portal(testid: string) {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  if (!el) throw new Error("Missing portal control " + testid);
  return new DOMWrapper(el);
}

async function newWorkflow(wrapper: DesignerContext["wrapper"], name: string) {
  await wrapper.get('[data-testid="wf-open-create"]').trigger("click");
  await portal("wf-new-name").setValue(name);
  await bodyClick("wf-new-create");
}

async function more(ctx: DesignerContext, id: string) {
  const button = ctx.wrapper.get(`[data-testid="wf-more-${id}"]`);
  await button.trigger("click");
  expect(button.attributes("aria-expanded")).toBe("true");
  return button;
}

/** 选中画布第 index 个节点（点击 WfNode 根元素，冒泡进 VueFlow nodeClick）。 */
async function selectNode(wrapper: ReturnType<typeof mount>, index: number) {
  await wrapper.findAll('[data-testid="wf-node"]')[index]!.trigger("click");
  await nextTick();
}

describe("WfDesigner 装配", () => {
  it('P3g names list deletion without changing open or confirmation actions', async () => {
    const ctx = await mountDesigner();
    const name = '长工作流名称 / preserve-complete-workflow-title';
    const created = await ctx.wfList.create(name, ctx.projectLocator);
    await flushPromises();
    const item = ctx.wrapper.findAll('[data-testid="wf-list-item"]').find(item => item.attributes('data-id') === created.id)!;
    expect(item.attributes('title')).toBe(created.name);
    const actions = await more(ctx, created.id);
    expect(actions.attributes('aria-label')).toContain(created.name);
    expect(portal("wf-item-delete").text()).toBe("删除");
    await bodyClick("wf-item-delete");
    expect(document.body.textContent).toContain(`确定删除工作流「${created.name}」？`);
    expect(ctx.design.workflow).toBeNull();
    expect(ctx.getLastWfDelete()).toBeNull();
    const dialogs = ctx.wrapper.findAllComponents({ name: 'ConfirmDialog' });
    dialogs.find(dialog => dialog.props('open'))!.vm.$emit('cancel');
    await flushPromises();
    expect(ctx.getLastWfDelete()).toBeNull();
    expect(ctx.wfList.items.some(item => item.id === created.id)).toBe(true);
  });
  it("restores expanded steps and scroll after refetching the same agent invocation only", async () => {
    const {i18n} = createI18nInstance();
    const viewScope = {};
    const open = async (invocationId:string) => {
      const result = {workflowName:"测试",workflowId:"flow",invocationId,verdict:"passed",warnings:[],
        nodeResults:[{nodeId:"branch",kind:"condition",state:"passed",facts:{left:1,right:1,op:"eq",matched:true}}]} as unknown as WorkflowRunResult;
      const panel = mount(WfResultDrawer,{props:{open:true,result,viewScope},global:{plugins:[i18n]}});
      await flushPromises();
      return panel;
    };
    const first = await open("same");
    const body = () => document.querySelector<HTMLElement>(".ant-drawer-body")!;
    await new DOMWrapper(body().querySelector('[data-testid="wf-expand-all"]')!).trigger("click");
    body().scrollTop=380;
    first.unmount();
    const second = await open("same");
    expect(body().textContent).toContain("收起全部");
    expect(body().scrollTop).toBe(380);
    second.unmount();
    const next = await open("new");
    expect(body().textContent).toContain("展开全部");
    expect(body().scrollTop).toBe(0);
    next.unmount();
    const previous = await open("same");
    expect(body().textContent).toContain("收起全部");
    expect(body().scrollTop).toBe(380);
    await vi.waitFor(()=> expect(document.activeElement).toBe(body().querySelector('[data-testid="wf-expand-all"]')));
    previous.unmount();
  });
  it("returns focus to the exact view-case button despite changed header actions", async () => {
    const { i18n } = createI18nInstance();
    const viewScope = {}, projectLocator = { workspaceId:"w", groupId:"g", projectId:"p" };
    const result: WorkflowRunResult = { workflowId: "flow", workflowName: "Orders", invocationId: "call", status: "enabled",
      startedAt: "now", finishedAt: "now", total: 2, passed: 2, failed: 0, skipped: 0, verdict: "passed", warnings: [],
      nodeResults: ["a","b"].map(nodeId => ({ nodeId, kind: "request", state: "passed",
        outcomes:[{ apiId:"api",apiName:"API",caseId:nodeId,caseName:nodeId,passed:true,durationMs:1,assertions:[],
          locator:{collectionId:"c",folderIds:[],apiId:"api",caseId:nodeId,scope:"base"} }] })) };
    const panel = (header: boolean) => mount(WfResultDrawer, { props: { open:true, result, viewScope, projectLocator,
      ai: header ? {} as never : undefined }, global:{ plugins:[i18n] } });
    const first = panel(true);
    await flushPromises();
    const button = () => document.querySelectorAll<HTMLElement>(".ant-drawer-body [data-testid=wf-view-case]")[1]!;
    await new DOMWrapper(button()).trigger("click");
    first.unmount();
    const second = panel(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(button()));
    expect(second.emitted("locate")).toBeUndefined();
    second.unmount();
  });
  it("binds local workflow analysis to the displayed archive instead of a more recent module", async () => {
    const { i18n } = createI18nInstance();
    const result = { workflowId: "wf", workflowName: "W", status: "enabled" as const, verdict: "passed" as const,
      startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:00.001Z", total: 0, passed: 0,
      failed: 0, skipped: 0, warnings: [], nodeResults: [], archiveFile: "workflow-W.json", archiveDigest: "a".repeat(64), invocationId: "W" };
    const prepareReportAnalysis = vi.fn();
    const panel = mount(WfResultDrawer, { props: { open: true, embedded: true, result,
      projectLocator: { workspaceId: "w", groupId: "g", projectId: "p" }, ai: { prepareReportAnalysis } as never }, global: { plugins: [i18n] } });
    await panel.get('[data-testid="ai-analyze-report"]').trigger("click");
    const request = prepareReportAnalysis.mock.calls[0]![0];
    expect(request.report).toEqual({ kind: "run", file: "workflow-W.json", archiveDigest: result.archiveDigest, workflowId: "wf", invocationId: "W" });
    await panel.setProps({ open: false });
    expect(request.isCurrent()).toBe(false);
    panel.unmount();
  });
  it.each(["local", "agent"] as const)("A12 opens only the online %s workflow archive and expires the previous selection", async kind => {
    const { i18n } = createI18nInstance();
    const result = {workflowId:"wf", workflowName:"工作流",verdict:"passed",startedAt:"2026-01-01T00:00:00.000Z",
      finishedAt:"2026-01-01T00:00:00.001Z", warnings:[], nodeResults:[]} as unknown as WorkflowRunResult;
    const prepareReportAnalysis = vi.fn();
    const source = { kind:"online" as const, context:{ serverId:"https://admin.example.test", ownerId:"1", scope:{workspaceId:"2",groupId:"3",projectId:"4"} } };
    const report = {kind:"online" as const,runId:"8",location:kind==="agent"?{kind,agentId:"5"}:{kind}};
    const panel = mount(WfResultDrawer,{props:{open:true,result,embedded:true,ai:{ prepareReportAnalysis } as never,
      onlineAnalysis:{source,report}}, global:{plugins:[i18n]}});
    await panel.get('[data-testid="ai-analyze-report"]').trigger("click");
    const request = prepareReportAnalysis.mock.calls[0]![0];
    expect(request.source).toEqual(source);
    expect(request.report).toEqual(report);
    expect(request.isCurrent()).toBe(true);
    await panel.setProps({onlineAnalysis:{source,report:{...report, runId:"9"}}});
    expect(request.isCurrent()).toBe(false);
    await panel.setProps({onlineAnalysis:{source,report}});
    expect(request.isCurrent()).toBe(false);
    await panel.setProps({onlineAnalysis:undefined});
    expect(panel.find('[data-testid="ai-analyze-report"]').exists()).toBe(false);
    await panel.setProps({onlineAnalysis:{source,report}});
    await panel.get('[data-testid="ai-analyze-report"]').trigger("click");
    const reopened = prepareReportAnalysis.mock.calls[1]![0];
    expect(reopened.isCurrent()).toBe(true);
    panel.unmount();
    expect(reopened.isCurrent()).toBe(false);
  });
  it("summarizes one retried visit and separates protocol facts, skipped steps and failed assertions", async () => {
    const { i18n } = createI18nInstance();
    const row = (attempt: number) => ({ attempt, apiId:"a", caseId:"c", apiName:"回显", caseName:"覆盖路径", durationMs:5, passed:false,
      assertions:[{pass:false,message:"bad status"}], evidence:{state:"collected",identity:{rowIndex:0},response:{status:200},
      assertions:[{pass:false,selector:{text:'{"target":"status"}'},actual:{text:"200"},expected:{text:"201"}}]} });
    const result = {workflowId:"wf",workflowName:"重试后失败",verdict:"failed", startedAt:"2026-01-01T00:00:00.000Z",finishedAt:"2026-01-01T00:00:00.168Z",
      requestFacts:{httpExchanges:2, requestStarted:2, requestCompleted:2}, warnings:[], nodeResults:[
        {nodeId:"first",kind:"request",label:"请求 A",state:"failed",failureKind:"assertion",outcomes:[row(1),row(2)],attempts:[{attempt:1,state:"failed"},{attempt:2,state:"failed"}],policyEvents:[{type:"retry-wait",delayMs:150,attempt:1}]},
        {nodeId:"second",kind:"assert",state:"skipped",skipReason:"upstream-failed"}]} as unknown as WorkflowRunResult;
    const panel = mount(WfResultDrawer, { props:{open:true,result,embedded:true}, global:{plugins:[i18n]} });
    expect(panel.findAll('[data-testid="wf-result-node"]')).toHaveLength(2);
    expect(panel.get('[data-testid="wf-failure"]').text()).toMatch(/请求 A.*状态码.*201.*200/);
    expect(panel.get('[data-testid="wf-stats"]').text()).toMatch(/168\s*ms.*节点总数.*2.*HTTP 请求.*2.*重试.*1/);
    expect(panel.findAll('[data-testid="wf-attempt"]')).toHaveLength(2);
    expect(panel.text()).toContain("150 ms");
    expect(panel.find('[data-testid="evidence-copy"]').exists()).toBe(false);
    expect(panel.text()).not.toContain("旧记录未采集");
    await panel.setProps({ result:{ ...result, requestFacts:{httpExchanges:3, requestStarted:2, requestCompleted:2} } as WorkflowRunResult });
    expect(panel.get('[data-testid="wf-stats"]').text()).toMatch(/HTTP 交换.*3/);
    expect(panel.text()).toContain("请求已发起 2 次，已完成 2 次");
    panel.unmount();
  });
  it("opens only the failing cleanup path after recovery, with the correct parent number", () => {
    const {i18n} = createI18nInstance();
    const failure = (label:string) => ({ invocationId:label,workflowName:label,verdict:"failed",nodeResults:[
      {kind:"assert",nodeId:"a",state:"failed",label,error:"Workflow assertion failed"}] });
    const result = {workflowName:"流程",verdict:"failed",warnings:[],nodeResults:[
      {kind:"noop",state:"noop",nodeId:"start"},
      {kind:"subflow",label:"调用",nodeId:"call",state:"failed",recoveredError:{message:"restored"},
        primaryError:{code:"cleanup-failed",cause:"failure",message:"cleanup"},childInvocations:[failure("已恢复")],
        policyInvocations:[{role:"finally",result:failure("收尾检查")}]}
    ]} as unknown as WorkflowRunResult;
    const panel = mount(WfResultDrawer,{props:{result,open:true,embedded:true},global:{plugins:[i18n]}});
    expect(panel.get('[data-testid="wf-failure"]').text()).toMatch(/第 2 步.*收尾检查/);
    panel.unmount();
  });
  it("G10 an explicit nested invocation mode wins when its parent has no recorded mode", async () => {
    const child: WorkflowRunResult = { workflowId: 'child', workflowName: 'Explicit child', status: 'enabled', invocationId: 'explicit-child', parentInvocationId: 'root', invocationPath: [{ workflowId: 'root' }, { workflowId: 'child' }], reportingMode: 'workflow-invocation-v2', verdict: 'passed', nodeResults: [], total: 0, passed: 0, failed: 0, skipped: 0, warnings: [], startedAt: 'start', finishedAt: 'end' };
    const result: WorkflowRunResult = { ...child, workflowId: 'root', workflowName: 'Parent without mode', invocationId: 'root', parentInvocationId: undefined, reportingMode: undefined, nodeResults: [{ nodeId: 'call', label: 'Nested call', kind: 'subflow', state: 'passed', childInvocations: [child] }] };
    const original = JSON.stringify(result);
    for (const locale of ['zh-CN', 'en'] as const) {
      const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
      const panel = mount(WfResultDrawer, { props: { open: true, result, embedded: true }, global: { plugins: [i18n] } });
      expect(panel.find('[data-testid="wf-invocation-explicit-child"]').exists()).toBe(false);
      await panel.get('[data-testid="wf-expand-all"]').trigger('click');
      expect(panel.get('[data-testid="wf-invocation-explicit-child"]').text()).toContain(locale === 'zh-CN' ? '调用级工作流报告' : 'Workflow invocation report');
      expect(panel.text()).not.toContain(locale === 'zh-CN' ? '旧版报告' : 'Legacy report'); panel.unmount();
    }
    expect(JSON.stringify(result)).toBe(original);
  });
  it("keeps nested report mode and successful AND branches accurate without changing OR winner facts", async () => {
    const child: WorkflowRunResult = { workflowId: "child", workflowName: "User child", status: "enabled", invocationId: "child-call", parentInvocationId: "root-call", invocationPath: [{ workflowId: "root" }, { workflowId: "child" }], verdict: "passed", nodeResults: [], total: 0, passed: 0, failed: 0, skipped: 0, warnings: [], startedAt: "start", finishedAt: "end" };
    const branch = (id: string) => ({ workflowId: id, invocationId: id, invocationPath: [{ workflowId: id }], branchId: id, state: "passed" as const, winner: false });
    const result: WorkflowRunResult = { ...child, workflowId: "root", workflowName: "User root", invocationId: "root-call", parentInvocationId: undefined, reportingMode: "workflow-invocation-v2", nodeResults: [
      { nodeId: "and", label: "User AND", kind: "parallel", state: "passed", branches: [branch("left"), branch("right")], childInvocations: [child] },
      { nodeId: "or", label: "User OR", kind: "parallel", state: "passed", branches: [{ ...branch("winner"), winner: true }, { ...branch("other"), state: "cancelled", cause: "or-superseded" }] },
    ] };
    const original = JSON.stringify(result);
    for (const locale of ["zh-CN", "en"] as const) {
      const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
      const panel = mount(WfResultDrawer, { props: { open: true, result, embedded: true }, global: { plugins: [i18n] } });
      await panel.get('[data-testid="wf-expand-all"]').trigger('click');
      const nested = panel.get('[data-testid="wf-invocation-child-call"]');
      expect.soft(nested.text()).toContain(locale === "zh-CN" ? "调用级工作流报告" : "Workflow invocation report");
      expect.soft(nested.text()).not.toContain(locale === "zh-CN" ? "旧版报告" : "Legacy report");
      const and = panel.findAll('.aw-step').find(node => node.get('h3').text().startsWith("User AND"))!;
      expect.soft(and.text()).not.toContain(locale === "zh-CN" ? "落败" : "Loser");
      const or = panel.findAll('.aw-step').find(node => node.get('h3').text().startsWith("User OR"))!;
      expect.soft(or.text()).toContain(locale === "zh-CN" ? "实际胜出" : "Recorded winner");
      expect(or.text()).toContain(locale === "zh-CN" ? "落败" : "Loser");
      expect(panel.text()).toContain("User child"); panel.unmount();
    }
    expect(JSON.stringify(result)).toBe(original);
  });
  it("localizes recorded workflow verdicts and trace codes without changing user-defined labels", async () => {
    const result: WorkflowRunResult = { workflowId: 'flow', workflowName: 'User-defined workflow', status: 'enabled', reportingMode: 'workflow-invocation-v2', verdict: 'passed', invocationId: 'call', invocationPath: [{ workflowId: 'flow' }], total: 1, passed: 1, failed: 0, skipped: 0, warnings: [], startedAt: '2026-10-27T00:00:00.000Z', finishedAt: '2026-10-27T00:00:00.001Z', nodeResults: [{ nodeId: 'assert', label: 'User-defined assertion', kind: 'assert', state: 'passed', policyEvents: [{ type: 'attempt-start', attempt: 1 }, { type: 'attempt-end', attempt: 1, state: 'passed' }] }], trace: { totalEvents: 2, truncated: false, events: [{ type: 'attempt-start', nodeId: 'assert' }, { type: 'attempt-end', nodeId: 'assert', state: 'passed' }] } };
    for (const language of ['zh-CN', 'en'] as const) {
      const { i18n } = createI18nInstance(); i18n.global.locale.value = language;
      const wrapper = mount(WfResultDrawer, { props: { open: true, result, embedded: true }, global: { plugins: [i18n] } });
      await flushPromises();
      expect.soft(wrapper.get('[data-testid="wf-logical-verdict"]').text()).toContain(language === 'zh-CN' ? '通过' : 'Passed');
      expect(wrapper.text()).not.toContain(language === 'zh-CN' ? '尝试开始' : 'Attempt started');
      await wrapper.get(".aw-advanced button").trigger("click");
      expect.soft(wrapper.text()).toContain(language === 'zh-CN' ? '调用级工作流报告' : 'Workflow invocation report');
      expect.soft(wrapper.text()).toContain(language === 'zh-CN' ? '尝试开始' : 'Attempt started');
      expect.soft(wrapper.text()).toContain(language === 'zh-CN' ? '尝试结束' : 'Attempt ended');
      expect(wrapper.text()).toContain('User-defined assertion'); expect(wrapper.text()).toContain('User-defined workflow'); wrapper.unmount();
    }
  });
  it("synchronizes run input values and errors with edited definitions and same-locator reloads", async () => {
    const ctx = await mountDesigner();
    await newWorkflow(ctx.wrapper, 'input session');
    await waitForTrackedPromise(ctx.getLastWfCreate);
    await waitForWorkflowLoad(ctx);
    const definition = (name: string) => {
      const field = ctx.wrapper.findAll('[data-editor="definitions"] > fieldset').find(field => (field.get('input').element as HTMLInputElement).value === name);
      if (!field) throw new Error(`Missing input definition: ${name}`);
      return field;
    };
    const runInput = (name: string) => {
      const label = ctx.wrapper.get('[data-testid="wf-run-inputs"]').findAll('label').find(label => label.text().startsWith(name));
      if (!label) throw new Error(`Missing run input: ${name}`);
      return label.get('input');
    };
    for (const name of ['keep', 'old', 'rename', 'bad', 'badRename', '__proto__', 'constructor']) {
      await ctx.wrapper.get('[data-testid="wf-input-add"]').trigger('click');
      await definition('input1').get('input').setValue(name);
    }
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await saveWorkflowFromUi(ctx);
    await setStatusFromUi(ctx, 'wf-publish');
    await setStatusFromUi(ctx, 'wf-enable');
    await runInput('keep').setValue('0');
    await runInput('old').setValue('false');
    await runInput('rename').setValue('{"old":true}');
    await runInput('__proto__').setValue('false');
    await runInput('constructor').setValue('{"flag":false}');
    await runInput('bad').setValue('{');
    await runInput('badRename').setValue('{');
    expect((ctx.wrapper.get('[data-testid="wf-run"]').element as HTMLButtonElement).disabled).toBe(true);

    await ctx.wrapper.get('[data-testid="wf-canvas"]').trigger("keydown",{key:"Escape"});
    await definition('old').get('button').trigger('click');
    await definition('bad').get('button').trigger('click');
    await definition('rename').get('input').setValue('new');
    await definition('badRename').get('input').setValue('newError');
    await saveWorkflowFromUi(ctx);
    expect((runInput('keep').element as HTMLInputElement).value).toBe('0');
    expect((runInput('__proto__').element as HTMLInputElement).value).toBe('false');
    expect((runInput('constructor').element as HTMLInputElement).value).toBe('{"flag":false}');
    expect((ctx.wrapper.get('[data-testid="wf-run"]').element as HTMLButtonElement).disabled).toBe(false);
    expect(ctx.wrapper.get('[data-testid="wf-run-inputs"]').findAll('[role="alert"]')).toHaveLength(0);
    const sent: Parameters<typeof ctx.api.wfRun>[0][] = [];
    const original = ctx.api.wfRun.bind(ctx.api);
    ctx.api.wfRun = input => { sent.push(input); return original(input); };
    await runWorkflowFromUi(ctx);
    expect(sent[0]?.inputs).toEqual(JSON.parse('{"keep":0,"__proto__":false,"constructor":{"flag":false}}'));

    await runInput('keep').setValue('99');
    await runInput('newError').setValue('{');
    expect((ctx.wrapper.get('[data-testid="wf-run"]').element as HTMLButtonElement).disabled).toBe(true);
    await ctx.design.load(ctx.root, { ...ctx.design.locator! });
    await nextTick();
    expect((runInput('keep').element as HTMLInputElement).value).toBe('');
    expect((ctx.wrapper.get('[data-testid="wf-run"]').element as HTMLButtonElement).disabled).toBe(false);
    expect(ctx.wrapper.get('[data-testid="wf-run-inputs"]').findAll('[role="alert"]')).toHaveLength(0);
    await runWorkflowFromUi(ctx);
    expect(sent[1]?.inputs).toEqual({});
    expect(ctx.errors).toEqual([]);
  });
  it("shows AND output conflicts and keeps structured predicates retry confirmation and root definitions", async () => {
    const ctx = await mountDesigner();
    await newWorkflow(ctx.wrapper, "structured");
    await waitForTrackedPromise(ctx.getLastWfCreate);
    await waitForWorkflowLoad(ctx);
    await ctx.wrapper.get('[data-testid="wf-input-add"]').trigger("click");
    const definitions = ctx.wrapper.get('[data-editor="definitions"]').findAll('input');
    await definitions[1]!.setValue(true);
    await definitions[2]!.setValue('0');
    const limits = ctx.wrapper.get('[data-editor="workflow"]').findAll('input[type="number"]');
    await limits[0]!.setValue('2');
    await limits[1]!.setValue('10000');
    await ctx.wrapper.get('[data-editor="workflow"] [data-testid="wf-map-add"]').trigger('click');
    await ctx.wrapper.get('[data-editor="workflow"] [data-testid="wf-value-literal"]').setValue('false');
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-condition"]').trigger("click");
    await selectNode(ctx.wrapper, 0);
    await ctx.wrapper.get('[data-testid="wf-predicate-op"]').setValue("exists");
    await ctx.wrapper.get('[data-testid="wf-value-kind"]').setValue("ref");
    await ctx.wrapper.get('[data-testid="wf-value-source"]').setValue("inputs");
    await ctx.wrapper.get('[data-testid="wf-value-path"]').setValue('["input1"]');
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await selectNode(ctx.wrapper, 1);
    await ctx.wrapper.get('[data-testid="wf-retry-enable"]').setValue(true);
    expect(ctx.wrapper.get('[data-testid="wf-retry-hint"]').text()).toContain("全部选中数据行");
    await ctx.wrapper.get('[data-testid="wf-retry-side-effects"]').setValue(true);
    const [condition, request] = ctx.design.workflow!.nodes;
    const flow = ctx.wrapper.findComponent(VueFlow);
    flow.vm.$emit('connect', { source: condition!.id, target: request!.id, sourceHandle: 'true' });
    flow.vm.$emit('connect', { source: condition!.id, target: request!.id, sourceHandle: 'false' });
    await nextTick();
    expect(ctx.design.workflow!.edges.map(edge => 'port' in edge ? edge.port : undefined)).toEqual(['true', 'false']);
    flow.vm.$emit('edge-click', { edge: { id: ctx.design.workflow!.edges[0]!.id } });
    await nextTick();
    await ctx.wrapper.get('[data-testid="wf-edge-port"]').setValue('false');
    expect(ctx.wrapper.get('[data-testid="wf-draft-findings"]').text()).toContain('condition');
    await ctx.wrapper.get('[data-testid="wf-edge-port"]').setValue('true');
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-parallel"]').trigger("click");
    await selectNode(ctx.wrapper, 2);
    for (const button of ctx.wrapper.findAll('[data-testid="wf-output-add"]')) await button.trigger("click");
    expect(ctx.wrapper.get('[data-testid="wf-draft-findings"]').text()).toContain("输出目标冲突");
    await saveWorkflowFromUi(ctx);
    const saved = ctx.design.workflow!;
    await ctx.design.load(ctx.root, ctx.design.locator!);
    expect(ctx.design.workflow).toEqual(saved);
    expect(ctx.design.workflow?.nodes[0]).toMatchObject({ kind: "condition", predicate: { op: "exists", value: { kind: "ref", source: "inputs", path: ["input1"] } } });
    expect(ctx.design.workflow?.nodes[1]).toMatchObject({ policy: { retry: { allowRepeatSideEffects: true } } });
    expect(ctx.design.workflow).toMatchObject({ inputs: { input1: { required: true, default: 0 } }, outputs: { value1: { kind: 'literal', value: false } }, limits: { maxConcurrency: 2, timeoutMs: 10000 } });
  });

  it("renders v2 logical verdict separately from raw failure and locates nested attempts with full identity", async () => {
    const { i18n } = createI18nInstance();
    const child: WorkflowRunResult = { workflowId: "child", workflowName: "child", status: "enabled", reportingMode: "workflow-invocation-v2", verdict: "passed", invocationId: "child-call", parentInvocationId: "root-call", invocationPath: [{ workflowId: "root" }, { workflowId: "child", nodeId: "loop", iteration: 0 }],
      nodeResults: [{ nodeId: "same-node", kind: "request", state: "passed", invocationId: "child-call", nodeVisitId: "visit-1", attempt: 2,
        invocationPath: [{ workflowId: "root" }, { workflowId: "child", nodeId: "loop", iteration: 0 }], recoveredError: { code: "transport", cause: "failure", message: "recovered", failureKind: "transport" },
        outcomes: [{ apiId: "a", apiName: "A", caseId: "c", caseName: "failed row", row: 0, passed: false, durationMs: 1, assertions: [], invocationId: "child-call", nodeVisitId: "visit-1", attempt: 1,
          locator: { collectionId: "collection", folderIds: ["folder"], apiId: "a", caseId: "c", scope: "base" } }] }], total: 1, passed: 0, failed: 1, skipped: 0, warnings: [], startedAt: "now", finishedAt: "now" };
    const result: WorkflowRunResult = { ...child, workflowId: "root", workflowName: "root", invocationId: "root-call", parentInvocationId: undefined, invocationPath: [{ workflowId: "root" }], nodeResults: [{ nodeId: "loop", kind: "loop", state: "passed", outcomes: [], childInvocations: [child] }], trace: { totalEvents: 1, truncated: false, events: [{ type: "cleanup-skipped", nodeId: "loop", invocationId: "root-call", nodeVisitId: "root-visit", attempt: 1, cause: "user-abort", invocationPath: [{ workflowId: "root" }] }] } };
    const wrapper = mount(WfResultDrawer, { props: { open: true, result, projectLocator: { workspaceId: "ws", groupId: "g", projectId: "p" } }, global: { plugins: [i18n] } });
    await flushPromises();
    const verdict = document.body.querySelector('[data-testid="wf-logical-verdict"]');
    expect(verdict?.textContent).toContain("通过");
    await new DOMWrapper(document.querySelector('[data-testid="wf-expand-all"]')!).trigger("click");
    const nested = document.body.querySelector('[data-testid="wf-invocation-child-call"]');
    expect(nested?.textContent).toContain("轮次 1");
    const pin = nested?.querySelector('[data-testid="wf-locate-row"]');
    await new DOMWrapper(pin!).trigger("click");
    expect(wrapper.emitted("locate")?.at(-1)?.[0]).toMatchObject({workflowId:"child",nodeId:"same-node",locator:undefined});
    const button = nested?.querySelector('[data-testid="wf-view-case"]');
    expect(button).not.toBeNull();
    await new DOMWrapper(button!).trigger("click");
    expect(wrapper.emitted("locate")?.at(-1)?.[0]).toMatchObject({ projectId: "p", invocationId: "child-call", nodeVisitId: "visit-1", attempt: 1, workflowId: "child", nodeId: "same-node", locator: { collectionId: "collection", folderIds: ["folder"], caseId: "c" } });
    await new DOMWrapper(document.querySelector(".aw-advanced button")!).trigger("click");
    expect(document.body.textContent).toContain("跳过清理");
    const historyApi = createMemoryApi();
    const listHistory = vi.spyOn(historyApi, "runsList").mockResolvedValue([
      { kind: "workflow", projectId: "p", file: "new.json", collectionName: "logical pass", startedAt: "now", total: 2, passed: 1, failed: 1, reportingMode: "workflow-invocation-v2", logicalVerdict: "passed", reportingUnits: { total: 1, passed: 1, failed: 0, skipped: 0, entryDiagnostics: 0 } },
      { kind: "collection", file: "old.json", collectionName: "legacy", startedAt: "then", total: 1, passed: 0, failed: 1 },
      { kind: "workflow", projectId: "other", file: "other.json", collectionName: "unrelated", startedAt: "now", total: 1, passed: 1, failed: 0 },
    ]);
    const history = useRunStore(historyApi);
    await history.setTarget(root, { workspaceId: "ws", groupId: "g", projectId: "p", collectionId: "collection" });
    history.historyOpen = true;
    const reportError = vi.fn();
    const drawer = mount(RunsHistory, { props: { run: history, reportError }, global: { plugins: [i18n] } });
    await flushPromises();
    expect(listHistory).toHaveBeenCalledTimes(1);
    expect(reportError).not.toHaveBeenCalled();
    expect(document.body.querySelector('[data-file="other.json"]')).toBeNull();
    const newHistory = document.body.querySelector('[data-file="new.json"]')!;
    expect(newHistory).not.toBeNull();
    expect(newHistory.textContent).toContain("最终逻辑结论: 通过");
    expect(newHistory.textContent).toContain("原始失败行: 1");
    expect(newHistory.querySelector('.fail')).toBeNull();
    expect(document.body.querySelector('[data-file="old.json"] .fail')).not.toBeNull();
    drawer.unmount();
    const api = createMemoryApi(); api.seedWorkspace();
    const workspace = useWorkspaceStore(api); await workspace.open(root);
    const run = useRunStore(api);
    const launchProps = localLaunchProps(api, workspace);
    const runView = mount(RunView, { props: { ...launchProps, run, workspace, selectedCollectionLocator: null, reportError: () => {} }, global: { plugins: [i18n] } });
    run.setTarget(workspace.root, { ...launchProps.projectLocator, collectionId: "collection" });
    run.result = workflowToRunResult(result);
    await nextTick();
    expect(runView.get('[data-testid="run-logical-summary"]').text()).toContain("共 1 条 · 通过 1 · 失败 0 · 跳过 0");
    expect(runView.get('[data-testid="run-raw-summary"]').text()).toContain("共 1 条 · 通过 0 · 失败 1 · 跳过 0");
    expect(runView.get('.entry-section').text()).toContain("结果: 通过");
  });
  it("creates v2 from the real UI and edits parallel loop and subflow payloads through save/reopen", async () => {
    const ctx = await mountDesigner();
    await newWorkflow(ctx.wrapper, "v2 controls");
    await waitForTrackedPromise(ctx.getLastWfCreate);
    await waitForWorkflowLoad(ctx);
    expect(ctx.design.workflow?.executionVersion).toBe(2);
    const child = await ctx.wfList.create("nested child", ctx.projectLocator);
    for (const kind of ["parallel", "loop", "subflow"]) {
      await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-'+kind+'"]').trigger("click");
    }
    await selectNode(ctx.wrapper, 0);
    await ctx.wrapper.get('[data-testid="wf-join"]').setValue("any-success");
    const refs = ctx.wrapper.findAll('[data-testid="wf-call-workflow"]');
    for (const control of refs) await control.setValue(child.id);
    await selectNode(ctx.wrapper, 1);
    await ctx.wrapper.get('[data-testid="wf-loop-count"]').setValue("3");
    await ctx.wrapper.get('[data-testid="wf-loop-max"]').setValue("7");
    await selectNode(ctx.wrapper, 2);
    await ctx.wrapper.get('[data-testid="wf-call-workflow"]').setValue(child.id);
    await ctx.wrapper.get('[data-testid="wf-map-add"]').trigger('click');
    await ctx.wrapper.get('[data-testid="wf-value-literal"]').setValue('{"flag":false,"index":0}');
    await ctx.wrapper.get('[data-testid="wf-output-add"]').trigger('click');
    await ctx.wrapper.get('[data-testid="wf-onError-workflow"]').setValue(child.id);
    await ctx.wrapper.get('[data-testid="wf-error-mode"]').setValue('recover');
    await ctx.wrapper.get('[data-testid="wf-finally-workflow"]').setValue(child.id);
    const parent = { ...ctx.design.locator! }, draft = JSON.stringify(ctx.design.workflow), past = ctx.design.past.length;
    await ctx.wrapper.get('[data-testid="wf-reference-open"]').trigger('click');
    await vi.waitFor(() => expect(ctx.design.workflowId).toBe(child.id));
    expect(await ctx.design.visit(ctx.root, parent)).toBe(true);
    await flushPromises();
    expect(JSON.stringify(ctx.design.workflow)).toBe(draft);
    expect(ctx.design.past).toHaveLength(past);
    for (const kind of ['assign', 'delay', 'assert']) {
      await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-'+kind+'"]').trigger("click");
    }
    await selectNode(ctx.wrapper, 3);
    await ctx.wrapper.get('[data-testid="wf-map-add"]').trigger('click');
    await ctx.wrapper.get('[data-testid="wf-value-literal"]').setValue('0');
    await selectNode(ctx.wrapper, 4);
    await ctx.wrapper.get('[data-testid="wf-delay"]').setValue('12');
    await selectNode(ctx.wrapper, 5);
    await ctx.wrapper.get('[data-testid="wf-predicate-op"]').setValue('and');
    await ctx.wrapper.get('[data-testid="wf-predicate-op"]').setValue('or');
    await saveWorkflowFromUi(ctx); // incomplete graph is a legal draft
    const saved = JSON.parse(JSON.stringify(ctx.design.workflow));
    await ctx.design.load(ctx.root, ctx.design.locator!);
    expect(ctx.design.workflow).toEqual(saved);
    expect(ctx.design.workflow?.nodes).toMatchObject([{ kind: "parallel", join: "any-success" }, { kind: "loop", count: 3, maxIterations: 7 }, { kind: "subflow", workflowId: child.id, inputs: { value1: { kind: 'literal', value: { flag: false, index: 0 } } }, policy: { onError: { workflowId: child.id, mode: 'recover' }, finally: { workflowId: child.id } } }, { kind: 'assign', assignments: { value1: { kind: 'literal', value: 0 } } }, { kind: 'delay', delayMs: 12 }, { kind: 'assert', predicate: { op: 'or' } }]);
    expect(ctx.errors).toEqual([]);
  });
  it("组合条件有无效原文时只阻止删除会改变其索引的行，修正后可删和撤销", async () => {
    const ctx=await mountDesigner();
    await createAndOpenWorkflow(ctx,"组合条件");
    const {wrapper,design}=ctx;
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-condition"]').trigger("click");
    await nextTick();
    await selectNode(wrapper,0);
    await wrapper.get('[data-testid="wf-predicate-op"]').setValue("and");
    const add=wrapper.get('[data-editor="predicate"] > .row-add');
    await add.trigger("click");
    await add.trigger("click");
    const literals=()=>wrapper.findAll('[data-testid="wf-value-literal"]');
    const deletes=()=>wrapper.findAll('[data-testid="wf-condition-delete"]');
    expect(literals()).toHaveLength(3);
    await literals()[1]!.setValue('{"unfinished":');
    const dirtyKey=Object.keys(design.propertyDrafts)[0]!;
    expect(wrapper.get('[data-testid="wf-predicate-op"]').attributes("disabled")).toBeDefined();
    expect(deletes().map(button=>button.attributes("disabled")!==undefined)).toEqual([true,true,false]);
    await deletes()[0]!.trigger("click");
    expect(literals()).toHaveLength(3);
    await deletes()[2]!.trigger("click");
    expect(literals()).toHaveLength(2);
    await wrapper.get('[data-testid="wf-property-return"]').trigger("click");
    expect(literals()[1]!.attributes("data-wf-property")).toBe(dirtyKey);
    expect((literals()[1]!.element as HTMLInputElement).value).toBe('{"unfinished":');
    await literals()[1]!.setValue("17");
    expect(design.invalidProperties).toBe(false);
    await deletes()[0]!.trigger("click");
    expect(literals()).toHaveLength(1);
    expect((literals()[0]!.element as HTMLInputElement).value).toBe("17");
    await wrapper.get('[data-testid="wf-undo"]').trigger("click");
    expect(literals()).toHaveLength(2);
    expect((literals()[1]!.element as HTMLInputElement).value).toBe("17");
  });
  it("映射值有无效输入时不允许改名、替换类型或删除该值", async () => {
    const ctx=await mountDesigner();
    await createAndOpenWorkflow(ctx,"赋值");
    const {wrapper}=ctx;
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-assign"]').trigger("click");
    await nextTick();
    await selectNode(wrapper,0);
    await wrapper.get('[data-testid="wf-map-add"]').trigger("click");
    const value=wrapper.get('[data-testid="wf-value-literal"]');
    await value.setValue("{");
    const selectors=['[data-testid="wf-map-name"]','[data-testid="wf-value-kind"]','[data-editor="values"] .row-action'];
    for (const selector of selectors) expect(wrapper.get(selector).attributes("disabled")).toBeDefined();
    await value.setValue('{"ok":true}');
    for (const selector of selectors) expect(wrapper.get(selector).attributes("disabled")).toBeUndefined();
  });
  it("带错误的节点不能经面板或画布删除，修正后恢复删除与撤销", async () => {
    const ctx=await mountDesigner();
    await createAndOpenWorkflow(ctx,"延时草稿");
    const {wrapper,design}=ctx;
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-delay"]').trigger("click");
    await nextTick();
    await selectNode(wrapper,0);
    const id=design.selectedNode!;
    await wrapper.get('[data-testid="wf-delay"]').setValue("-5");
    expect(wrapper.get('[data-testid="wf-node-delete"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-testid="wf-undo"]').attributes("disabled")).toBeDefined();
    wrapper.findComponent(VueFlow).vm.$emit("nodesChange",[{type:"remove",id}]);
    await nextTick();
    expect(design.workflow!.nodes.map(node=>node.id)).toEqual([id]);
    expect((wrapper.get('[data-testid="wf-delay"]').element as HTMLInputElement).value).toBe("-5");
    await wrapper.get('[data-testid="wf-delay"]').setValue("45");
    expect(design.invalidProperties).toBe(false);
    await wrapper.get('[data-testid="wf-node-delete"]').trigger("click");
    expect(design.workflow!.nodes).toHaveLength(0);
    await wrapper.get('[data-testid="wf-undo"]').trigger("click");
    expect(design.workflow!.nodes[0]).toMatchObject({id,delayMs:45});
  });
  it("保留不同节点的无效原文并拦截保存、发布和按旧定义运行", async () => {
    const ctx = await mountDesigner();
    await createAndOpenWorkflow(ctx, "属性");
    const { wrapper, design } = ctx;
    for (const kind of ["delay", "condition"]) {
      await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
      await wrapper.get('[data-testid="wf-pick-' + kind + '"]').trigger("click");
      await nextTick();
    }
    await saveWorkflowFromUi(ctx);
    await selectNode(wrapper, 0);
    const saved = design.snapshot;
    await wrapper.get('[data-testid="wf-delay"]').setValue("-3");
    expect(design.snapshot).toBe(saved);
    expect(design.dirty).toBe(true);
    expect(wrapper.get('[data-testid="wf-delay"]').attributes("aria-invalid")).toBe("true");
    await selectNode(wrapper, 1);
    await wrapper.get('[data-testid="wf-value-path"]').setValue('["unfinished"');
    await wrapper.get('[data-testid="wf-value-literal"]').setValue('{"missing":');
    expect(Object.keys(design.propertyDrafts)).toHaveLength(3);
    expect(wrapper.get('[data-testid="wf-save"]').attributes("disabled")).toBeDefined();
    await expect(design.save()).rejects.toThrow("workflow-properties-invalid");
    await expect(design.setStatus("published")).rejects.toThrow("workflow-properties-invalid");
    ctx.clearLastWfRun();
    await design.run();
    expect(ctx.getLastWfRun()).toBeFalsy();
    expect(design.snapshot).toEqual(saved);
    const capture = design.capture()!;
    const root = design.root!;
    design.unload();
    design.resume(root, capture);
    await nextTick();
    await wrapper.get('[data-testid="wf-property-return"]').trigger("click");
    await nextTick();
    const delay = wrapper.get('[data-testid="wf-delay"]');
    expect((delay.element as HTMLInputElement).value).toBe("-3");
    await delay.setValue("42");
    await selectNode(wrapper, 1);
    const path = wrapper.get('[data-testid="wf-value-path"]');
    const literal = wrapper.get('[data-testid="wf-value-literal"]');
    expect((path.element as HTMLInputElement).value).toBe('["unfinished"');
    expect((literal.element as HTMLInputElement).value).toBe('{"missing":');
    await path.setValue('["ready"]');
    expect(wrapper.get('[data-testid="wf-save"]').attributes("disabled")).toBeDefined();
    await literal.setValue("false");
    expect(Object.keys(design.propertyDrafts)).toHaveLength(0);
    await saveWorkflowFromUi(ctx);
    expect(design.workflow!.nodes[0]).toMatchObject({ delayMs: 42 });
  });
  it("节点搜索选词回车不添加节点，确认一次只添加一个", async () => {
    const ctx = await mountDesigner();
    await createAndOpenWorkflow(ctx, "输入法");
    const { wrapper, design } = ctx;
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    const input = wrapper.get(".wf-palette input");
    const enter = (extra: KeyboardEventInit) => input.element.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, ...extra,
    }));
    expect(enter({ isComposing: true })).toBe(true);
    await input.setValue("delay");
    expect(enter({ keyCode: 229 })).toBe(true);
    expect(design.workflow!.nodes).toHaveLength(0);
    expect(enter({})).toBe(false);
    await nextTick();
    expect(design.workflow!.nodes.map(node => node.kind)).toEqual(["delay"]);
    expect(wrapper.find(".wf-palette").exists()).toBe(false);
  });
  it("只读工作区禁用工作流写控件并拒绝直接属性变更", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design, workspace } = ctx;
    await createAndOpenWorkflow(ctx, "只读工作流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await saveWorkflowFromUi(ctx);
    await selectNode(wrapper, 0);
    const workflowBefore = JSON.stringify(design.workflow);

    workspace.readOnly = true;
    await nextTick();
    for (const testid of ["wf-add-node", "wf-save", "wf-publish", "wf-enable", "wf-retract"]) {
      expect((wrapper.get(`[data-testid="${testid}"]`).element as HTMLButtonElement).disabled, testid).toBe(true);
    }
    expect(wrapper.find('.wf-property-interaction').attributes("inert")).toBeDefined();
    expect(wrapper.find('.wf-property-interaction').attributes("aria-disabled")).toBe("true");
    const propertyPanel = wrapper.findComponent(WfPropertyPanel);
    propertyPanel.vm.$emit("node-change", { label: "readonly mutation" });
    await nextTick();
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    expect(wrapper.find('[data-testid="wf-pick-noop"]').exists()).toBe(false);
    expect(JSON.stringify(design.workflow)).toBe(workflowBefore);

    await wrapper.find('[data-testid="wf-back-to-list"]').trigger("click");
    await flushPromises();
    expect((wrapper.get('[data-testid="wf-open-create"]').element as HTMLButtonElement).disabled).toBe(true);
    expect((wrapper.get('[data-testid^="wf-more-"]').element as HTMLButtonElement).disabled).toBe(true);
    await wrapper.get('[data-testid="wf-open-create"]').trigger("click");
    expect(document.body.querySelector('[data-testid="wf-new-name"]')).toBeNull();
  });

  it("相同ProjectLocator切换复制root时重载列表并卸载旧会话", async () => {
    const ctx = await mountDesigner();
    const copiedRoot = `${ctx.root}-copy`;
    ctx.workspace.root = copiedRoot;
    ctx.context.root = copiedRoot;
    await flushPromises();
    expect(ctx.wfList.root).toBe(copiedRoot);
    expect(ctx.wfList.projectLocator).toEqual(ctx.projectLocator);
    expect(ctx.design.workflow).toBeNull();
  });

  it("未选工作流 → 空态 + 工作流列表入口；无 wf-canvas", async () => {
    const ctx = await mountDesigner();
    const { wrapper, wfList } = ctx;
    await wfList.create("已有流程", wfList.projectLocator!); // 列表应含已有工作流
    await flushPromises();
    expect(wrapper.find('[data-testid="wf-empty"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="wf-canvas"]').exists()).toBe(false);
    expect(
      wrapper.findAll('[data-testid="wf-list-item"]').some((n) => n.text().includes("已有流程")),
    ).toBe(true);
  });

  it("列表点击 → load 后画布容器渲染；空流显示画布空态提示", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design } = ctx;
    const created = await createAndOpenWorkflow(ctx, "下单流程");
    expect(design.workflowId).toBe(created.id);
    expect(design.dirty).toBe(false);
    expect(wrapper.find('[data-testid="wf-canvas"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="wf-empty"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="wf-canvas-empty"]').exists()).toBe(true); // 0 节点
  });

  it("新建回执迟到时保留用户后来打开的流程、草稿和撤销栈", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design, wfList, projectLocator } = ctx;
    const old = await wfList.create("已有流程", projectLocator);
    const create = wfList.create.bind(wfList);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const delayed = vi.spyOn(wfList, "create").mockImplementationOnce(async (...args) => {
      const result = await create(...args);
      await gate;
      return result;
    });
    await newWorkflow(wrapper, "新流程");
    await vi.waitFor(() => expect(wfList.items.some(row => row.name === "新流程")).toBe(true));
    await wrapper.get(`[data-testid="wf-list-item"][data-id="${old.id}"]`).trigger("click");
    await waitForWorkflowLoad(ctx);
    design.update({ ...design.workflow!, name: "正在修改" });
    ctx.clearLastWfGet();
    release();
    await delayed.mock.results[0]!.value;
    await flushPromises();
    await ctx.getLastWfGet();
    await flushPromises();
    expect(design.workflowId).toBe(old.id);
    expect(design.workflow?.name).toBe("正在修改");
    expect(design.past).toHaveLength(1);
  });

  it("新建表单 → wfCreate + 设计器 visit（画布容器渲染）", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design } = ctx;
    ctx.clearLastWfCreate();
    ctx.clearLastWfGet();
    await newWorkflow(wrapper, "冒烟流");
    await waitForTrackedPromise(ctx.getLastWfCreate);
    await waitForWorkflowLoad(ctx);
    expect(design.workflow?.name).toBe("冒烟流");
    expect(design.workflow?.status).toBe("draft");
    expect(wrapper.find('[data-testid="wf-canvas"]').exists()).toBe(true);
  });

  it("添加请求/占位节点 → store 缓冲增长且置 dirty；画布节点 DOM 同步", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    expect(wrapper.findAll('[data-testid="wf-node"]')).toHaveLength(0);

    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await nextTick();
    expect(design.workflow!.nodes).toHaveLength(2);
    expect(design.workflow!.nodes[0]!.kind).toBe("request");
    expect(design.workflow!.nodes[1]!.kind).toBe("noop");
    expect(design.dirty).toBe(true);
    // 画布 DOM 以 wfCanvas 变换输出为准：节点数与缓冲一致
    expect(wrapper.findAll('[data-testid="wf-node"]')).toHaveLength(2);
  });

  it("画布数据契约：request 节点 data 预注入 apiName/caseName（渲染可见）", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design, bindIndex, caseId, caseName } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    // 模拟属性面板改绑：经 applyNodeUpdate 写缓冲（panel→designer 事件链路在下一用例断言）
    const apiId = [...bindIndex.apiIds][0]!;
    design.update(applyNodeUpdate(design.workflow!, design.workflow!.nodes[0]!.id, { apiId, caseId }));
    await nextTick();
    const nodeText = wrapper.findAll('[data-testid="wf-node"]')[0]!.text();
    expect(nodeText).toContain("示例接口"); // apiName 预注入（memory 种子）
    expect(nodeText).toContain(caseName);
    expect(design.runResult).toBeNull();
    await wrapper.get('[data-testid="wf-visit"]').trigger("click");
    const visit = wrapper.emitted("locate-evidence")![0]!;
    expect(visit[0]).toMatchObject({ locator: { apiId, caseId } });
    (visit[3] as (ok: boolean) => void)(false);
    await nextTick();
    expect(wrapper.get('[data-testid="wf-panel"] [role="alert"]').text()).toBeTruthy();
    await wrapper.get('[data-testid="wf-visit"]').trigger("click");
    await nextTick();
    expect(wrapper.find('[data-testid="wf-panel"] [role="alert"]').exists()).toBe(false);
    ctx.workspace.readOnly = true;
    await nextTick();
    const readLink = wrapper.get('[data-testid="wf-visit"]');
    expect(readLink.element.closest("[inert]")).toBeNull();
    expect(wrapper.get(".wf-property-interaction").attributes("inert")).toBeDefined();
    await readLink.trigger("click");
    expect(wrapper.emitted("locate-evidence")!.at(-1)![0]).toEqual(visit[0]);
    expect(design.runResult).toBeNull();
    expect(design.dirty).toBe(true);
  });

  it("从用例后退重挂设计器时，已选择的请求节点可以直接打开", async () => {
    const ctx = await mountDesigner();
    await createAndOpenWorkflow(ctx, "导航");
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    const { design, bindIndex, caseId, wfList, workspace, projectLocator } = ctx;
    expect(design.workflow!.nodes).toHaveLength(2);
    const node = design.workflow!.nodes[0]!;
    design.update(applyNodeUpdate(design.workflow!, node.id, { apiId: [...bindIndex.apiIds][0]!, caseId }));
    await nextTick();
    ctx.wrapper.unmount();
    design.selectedNode = node.id;
    const { i18n } = createI18nInstance();
    const restored = mount(WfDesigner, {
      props: { workflowDesign: design, bindIndex, wfList, workspace, projectLocator, reportError: vi.fn() },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    expect(restored.find('[data-testid="wf-visit"]').exists()).toBe(true);
    restored.unmount();
  });

  it("选中节点 → 属性面板 label 编辑写回缓冲并置 dirty", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="wf-panel-node"]').exists()).toBe(true);

    await selectNode(wrapper, 0);
    expect(wrapper.find('[data-testid="wf-panel-node"]').exists()).toBe(true);
    const label = wrapper.find('[data-testid="wf-node-label"]');
    expect((label.element as HTMLInputElement).value).toBe(design.workflow!.nodes[0]!.label);
    await label.setValue("登录节点");
    expect(design.workflow!.nodes[0]!.label).toBe("登录节点");
    expect(design.dirty).toBe(true);
  });

  it("属性面板改绑/置空过占位事件 → 缓冲写回（级联数据来自 memory 种子）", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design, bindIndex, caseId } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    // 级联 options 契约：集合→接口→用例 来自 memory 种子
    const panel = wrapper.findComponent(WfPropertyPanel);
    expect(panel.props("bindOptions")).toEqual(bindIndex.options);

    await selectNode(wrapper, 0);
    const apiId = [...bindIndex.apiIds][0]!;
    wrapper.findComponent(WfPropertyPanel).vm.$emit("node-change", { apiId, caseId } as Partial<WorkflowNode>);
    await nextTick();
    expect(design.workflow!.nodes[0]).toMatchObject({ apiId, caseId });
    expect(design.dirty).toBe(true);

    // 空过占位切换：noop 化不改绑（切回 request 保留）
    wrapper.findComponent(WfPropertyPanel).vm.$emit("node-change", { kind: "noop" });
    await nextTick();
    expect(design.workflow!.nodes[0]!.kind).toBe("noop");
    expect(design.workflow!.nodes[0]!).toMatchObject({ apiId });
  });

  it("missing 红框：未绑定/引用不在项目内 → missing class；改绑后消失", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design, bindIndex } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    // 新增未绑定 request 节点：apiId 不在项目接口集合 → missing
    expect(wrapper.find('[data-testid="wf-node"].wf-node-missing').exists()).toBe(true);
    const apiId = [...bindIndex.apiIds][0]!;
    design.update(applyNodeUpdate(design.workflow!, design.workflow!.nodes[0]!.id, { apiId }));
    await nextTick();
    expect(wrapper.find('[data-testid="wf-node"].wf-node-missing').exists()).toBe(false);
  });

  it("删除选中节点 → 缓冲节点与关联边级联减少", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await flushPromises();
    const ids = design.workflow!.nodes.map((n) => n.id);
    design.update(applyEdgeAdd(design.workflow!, { source: ids[0]!, target: ids[1]! }));
    await nextTick();
    expect(design.workflow!.edges).toHaveLength(1);

    await selectNode(wrapper, 0);
    await wrapper.find('[data-testid="wf-node-delete"]').trigger("click");
    await nextTick();
    expect(design.workflow!.nodes).toHaveLength(1);
    expect(design.workflow!.edges).toHaveLength(0); // 级联删边
    expect(design.dirty).toBe(true);
    expect(wrapper.find('[data-testid="wf-panel-node"]').exists()).toBe(false); // 选中态清空
  });

  it("保存按钮 → api.wfSave 被调、dirty 复位；拒绝时经 reportError 上报", async () => {
    const ctx = await mountDesigner();
    const { wrapper, api, design } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    expect(design.dirty).toBe(true);

    const calls: unknown[][] = [];
    const original = api.wfSave.bind(api);
    api.wfSave = async (locator, wf) => { calls.push([locator, wf]); return original(locator, wf); };
    await saveWorkflowFromUi(ctx);
    expect(calls).toHaveLength(1);
    expect(design.dirty).toBe(false);

    // 保存链路拒绝 → reportError（不静默吞没）
    const errors2: unknown[] = [];
    api.wfSave = async () => { throw new Error("落盘失败（测试注入）"); };
    await wrapper.setProps({ reportError: (e: unknown) => errors2.push(e) });
    expect(wrapper.get('[data-testid="wf-save"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="wf-node-label"]').setValue("edit again");
    await wrapper.find('[data-testid="wf-save"]').trigger("click");
    await vi.waitFor(() => expect(errors2).toHaveLength(1));
    expect(errors2).toHaveLength(1);
    expect((errors2[0] as Error).message).toBe("落盘失败（测试注入）");
  });

  it("普通连线不提供条件分支端口", async () => {
    const ctx = await mountDesigner();
    await createAndOpenWorkflow(ctx, "顺序流");
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    const wf = ctx.design.workflow!;
    ctx.design.update(applyEdgeAdd(wf, { source: wf.nodes[0]!.id, target: wf.nodes[1]!.id }));
    await nextTick();
    await ctx.wrapper.get(".vue-flow__edge").trigger("click");
    await nextTick();
    expect(ctx.wrapper.get('[data-testid="wf-panel-edge"]').find("select").exists()).toBe(false);
  });

  it("选中边 → 分支端口 显示既有值，修改写回缓冲并置 dirty", async () => {
    const ctx = await mountDesigner();
    const { wrapper, design } = ctx;
    await createAndOpenWorkflow(ctx, "流");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-condition"]').trigger("click");
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await flushPromises();
    const ids = design.workflow!.nodes.map((n) => n.id);
    design.update(applyEdgeAdd(design.workflow!, { source: ids[0]!, target: ids[1]!, port: "true" }));
    await nextTick();

    await wrapper.find('.vue-flow__edge').trigger("click");
    await nextTick();
    expect(wrapper.find('[data-testid="wf-panel-edge"]').exists()).toBe(true);
    const cond = wrapper.find('[data-testid="wf-edge-port"]');
    expect((cond.element as HTMLSelectElement).value).toBe("true");
    await cond.setValue("false");
    expect(design.workflow!.edges[0]!).toMatchObject({ port: "false" });
    expect(design.dirty).toBe(true);
  });
});
// —— 审查修复 3：设计器入口持续导航（返回列表 + 换项目卸载，dirty 走确认） ——
describe("WfDesigner 离开与切项目", () => {
  /** 载入一条工作流后的上下文（画布渲染中）。 */
  async function mountWithFlow() {
    const ctx = await mountDesigner();
    await createAndOpenWorkflow(ctx, "流程甲");
    expect(ctx.design.workflow).not.toBeNull();
    return ctx;
  }

  /** 追加第二个项目并刷新树，返回其节点。 */
  async function addProjectB(ctx: DesignerContext) {
    const parent = { workspaceId: ctx.projectLocator.workspaceId, groupId: ctx.projectLocator.groupId };
    const groupId = parent.groupId;
    await ctx.api.nodeCreate({ kind: "project", parent, name: "项目B" });
    await ctx.workspace.refresh();
    const group = ctx.workspace.tree!.children!.find((node) => node.kind === "group" && node.locator.groupId === groupId);
    const project = group?.children?.find((node) => node.kind === "project" && node.label === "项目B");
    if (!project || project.kind !== "project") throw new Error("Memory workspace is missing project B");
    return project;
  }

  it("返回列表：非 dirty 直接卸载回空态；列表仍可见", async () => {
    const { wrapper, design } = await mountWithFlow();
    await wrapper.find('[data-testid="wf-back-to-list"]').trigger("click");
    await flushPromises();
    expect(design.workflow).toBeNull();
    expect(design.dirty).toBe(false);
    expect(wrapper.find('[data-testid="wf-empty"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="wf-list-item"]').length).toBe(1);
  });

  it("切换项目 → 非 dirty 卸载旧项目工作流回空态", async () => {
    const ctx = await mountWithFlow();
    const projectB = await addProjectB(ctx);
    await ctx.wrapper.setProps({ projectLocator: projectB.locator });
    await flushPromises();
    expect(ctx.design.workflow).toBeNull();
    expect(ctx.wrapper.find('[data-testid="wf-empty"]').exists()).toBe(true);
  });

  it("切换项目遇 dirty → 确认对话框：取消保留，确认丢弃", async () => {
    const ctx = await mountWithFlow();
    const projectB = await addProjectB(ctx);
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    expect(ctx.design.dirty).toBe(true);

    await ctx.wrapper.setProps({ projectLocator: projectB.locator });
    await flushPromises();
    // 确认框出现（antd Modal 传送门渲染于 body；confirm-dialog testid 不透传，
    // 以 dialog-confirm 为存在性钩子——先例同 components.test.ts expectBody），缓冲未动
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).not.toBeNull();
    expect(ctx.design.workflow).not.toBeNull();

    // 取消 → 保留缓冲与画布
    await bodyClick("dialog-cancel");
    await flushPromises();
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    expect(ctx.design.workflow).not.toBeNull();

    // 再次切换 → 确认 → 卸载回空态
    await ctx.wrapper.setProps({ projectLocator: null });
    await flushPromises();
    await bodyClick("dialog-confirm");
    await flushPromises();
    expect(ctx.design.workflow).toBeNull();
    expect(ctx.wrapper.find('[data-testid="wf-empty"]').exists()).toBe(true);
  });
});

// —— M2-B 任务 5：生命周期按钮组（禁用矩阵随 status/dirty）+ 启用校验错误列表 + 运行门控 ——
describe("WfDesigner 生命周期与校验错误", () => {
  /** 载入一条新建工作流后的上下文（画布渲染中，status=draft）。 */
  async function mountWithFlow(name = "流程甲") {
    const ctx = await mountDesigner();
    await createAndOpenWorkflow(ctx, name);
    expect(ctx.design.workflow).not.toBeNull();
    return ctx;
  }

  /** 经顶栏按钮推进生命周期（点击后 flush），返回设计器缓冲工作流。 */
  async function clickStatus(ctx: DesignerContext, testid: string) {
    await setStatusFromUi(ctx, testid);
  }

  function lifecycleButtons(ctx: DesignerContext) {
    return {
      publish: ctx.wrapper.find('[data-testid="wf-publish"]'),
      enable: ctx.wrapper.find('[data-testid="wf-enable"]'),
      retract: ctx.wrapper.find('[data-testid="wf-retract"]'),
      run: ctx.wrapper.find('[data-testid="wf-run"]'),
    };
  }

  it("draft → 发布可用，启用/解除启用禁用；运行禁用并提示先发布", async () => {
    const ctx = await mountWithFlow();
    const btns = lifecycleButtons(ctx);
    expect(btns.publish.attributes("disabled")).toBeUndefined();
    expect(btns.enable.attributes("disabled")).toBeDefined();
    expect(btns.retract.attributes("disabled")).toBeDefined();
    expect(btns.run.attributes("disabled")).toBeDefined();
    expect(btns.run.attributes("title")).toBe("工作流为草稿，请先发布启用");
  });

  it("发布成功 → wfSetStatus(locator, published)，状态 Tag 翻转，按钮矩阵随行", async () => {
    const ctx = await mountWithFlow();
    ctx.design.update({ ...ctx.design.workflow!, nodes: [{kind:"noop",id:"node"}] });
    await saveWorkflowFromUi(ctx);
    const calls: unknown[][] = [];
    const original = ctx.api.wfSetStatus.bind(ctx.api);
    ctx.api.wfSetStatus = async (locator, next) => { calls.push([locator, next]); return original(locator, next); };

    await clickStatus(ctx, "wf-publish");
    expect(calls).toStrictEqual([[ctx.design.locator, "published"]]);
    expect(ctx.design.workflow!.status).toBe("published");
    expect(ctx.wrapper.find('[data-testid="wf-status"]').text()).toContain("已发布");
    const btns = lifecycleButtons(ctx);
    expect(btns.publish.attributes("disabled")).toBeDefined();
    expect(btns.enable.attributes("disabled")).toBeUndefined();
    expect(btns.retract.attributes("disabled")).toBeDefined();
    expect(btns.run.attributes("disabled")).toBeUndefined(); // 非 draft 即可运行
  });

  it("dirty → 三个生命周期按钮全部禁用并提示先保存（published 态的启用钮被 dirty 阻断）", async () => {
    const ctx = await mountWithFlow();
    // 先落盘发布（clean published），再加节点制造 dirty：此时状态本允许「启用」
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    await saveWorkflowFromUi(ctx);
    await clickStatus(ctx, "wf-publish");
    expect(ctx.design.dirty).toBe(false);

    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    expect(ctx.design.dirty).toBe(true);
    const btns = lifecycleButtons(ctx);
    for (const key of ["publish", "enable", "retract"] as const) {
      expect(btns[key].attributes("disabled")).toBeDefined();
      expect(btns[key].attributes("title")).toBe("请先保存");
    }
  });

  it("发布校验失败 → wf-errors 逐条展示错误且状态不变；关闭后收起", async () => {
    const ctx = await mountWithFlow("流程乙");
    // 未绑定接口/用例的请求节点：启用校验必出「缺少接口/用例引用」错误
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await saveWorkflowFromUi(ctx);
    await clickStatus(ctx, "wf-publish");

    expect(ctx.design.validationErrors.length).toBeGreaterThan(0);
    const alert = ctx.wrapper.find('[data-testid="wf-errors"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain("缺少接口/用例引用");
    expect(ctx.wrapper.findAll('[data-testid="wf-error-item"]')).toHaveLength(ctx.design.validationErrors.length);
    expect(ctx.design.workflow!.status).toBe("draft"); // API 层保证状态不变
    expect(ctx.wrapper.find('[data-testid="wf-status"]').text()).toContain("草稿");

    await ctx.wrapper.find('[data-testid="wf-errors-close"]').trigger("click");
    await flushPromises();
    expect(ctx.design.validationErrors).toHaveLength(0);
    expect(ctx.wrapper.find('[data-testid="wf-errors"]').exists()).toBe(false);
  });

  it("绑定节点的工作流发布→启用成功→解除启用 → Tag 依次 已发布/已启用/已发布", async () => {
    const ctx = await mountWithFlow("流程丙");
    // 一个绑定种子接口/用例的请求节点：满足启用校验（不依赖「0 节点可启用」的旧语义）
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    ctx.design.update(applyNodeUpdate(ctx.design.workflow!, ctx.design.workflow!.nodes[0]!.id, {
      apiId: [...ctx.bindIndex.apiIds][0]!,
      caseId: ctx.caseId,
    }));
    await saveWorkflowFromUi(ctx);

    await clickStatus(ctx, "wf-publish");
    await clickStatus(ctx, "wf-enable");
    expect(ctx.design.workflow!.status).toBe("enabled");
    expect(ctx.wrapper.find('[data-testid="wf-status"]').text()).toContain("已启用");
    const enabled = lifecycleButtons(ctx);
    expect(enabled.retract.attributes("disabled")).toBeUndefined();
    expect(enabled.enable.attributes("disabled")).toBeDefined();

    await clickStatus(ctx, "wf-retract");
    expect(ctx.design.workflow!.status).toBe("published");
    expect(ctx.wrapper.find('[data-testid="wf-status"]').text()).toContain("已发布");
    const retracted = lifecycleButtons(ctx);
    expect(retracted.enable.attributes("disabled")).toBeUndefined();
    expect(retracted.retract.attributes("disabled")).toBeDefined();
  });

  it("空工作流（0 节点）发布被拒 → wf-errors 含「没有任何节点」且状态不变（规格 §5 第 5 条）", async () => {
    const ctx = await mountWithFlow("空流程");
    await clickStatus(ctx, "wf-publish");
    expect(ctx.design.workflow!.status).toBe("draft"); // API 层保证状态不变
    expect(ctx.wrapper.find('[data-testid="wf-status"]').text()).toContain("草稿");
    expect(ctx.design.validationErrors.some((e) => /没有任何节点/.test(e))).toBe(true);
    const alert = ctx.wrapper.find('[data-testid="wf-errors"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain("没有任何节点");
  });

  it("发布失败 → 修复绑定 → 发布和启用成功 → wf-errors 消失（store 成功清空语义锁定）", async () => {
    const ctx = await mountWithFlow("流程丁");
    // 未绑定 request 节点：保存 → 发布失败（errors 可见）
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await saveWorkflowFromUi(ctx);
    await clickStatus(ctx, "wf-publish");
    expect(ctx.design.validationErrors.length).toBeGreaterThan(0);
    expect(ctx.wrapper.find('[data-testid="wf-errors"]').exists()).toBe(true);

    // 改绑种子接口/用例 → 保存 → 再启用：成功清空 validationErrors，alert 收起
    ctx.design.update(applyNodeUpdate(ctx.design.workflow!, ctx.design.workflow!.nodes[0]!.id, {
      apiId: [...ctx.bindIndex.apiIds][0]!,
      caseId: ctx.caseId,
    }));
    await saveWorkflowFromUi(ctx);
    await clickStatus(ctx, "wf-publish");
    await clickStatus(ctx, "wf-enable");
    expect(ctx.design.workflow!.status).toBe("enabled");
    expect(ctx.design.validationErrors).toHaveLength(0);
    expect(ctx.wrapper.find('[data-testid="wf-errors"]').exists()).toBe(false);
  });

  it("set-status 在途 → 三个生命周期按钮禁用；落地后恢复矩阵", async () => {
    const ctx = await mountWithFlow();
    ctx.design.update({ ...ctx.design.workflow!, nodes: [{kind:"noop",id:"node"}] });
    await saveWorkflowFromUi(ctx);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const original = ctx.api.wfSetStatus.bind(ctx.api);
    ctx.api.wfSetStatus = async (locator, next) => { await gate; return original(locator, next); };

    ctx.clearLastWfSetStatus();
    await ctx.wrapper.find('[data-testid="wf-publish"]').trigger("click");
    await nextTick();
    const pending = lifecycleButtons(ctx);
    for (const key of ["publish", "enable", "retract"] as const) {
      expect(pending[key].attributes("disabled")).toBeDefined();
    }

    release();
    await waitForTrackedPromise(ctx.getLastWfSetStatus);
    await vi.waitFor(() => expect(ctx.design.workflow!.status).toBe("published"));
    await vi.waitFor(() => expect(ctx.wrapper.find('[data-testid="wf-publish"]').classes()).not.toContain("ant-btn-loading"));
    expect(ctx.design.workflow!.status).toBe("published");
    expect(lifecycleButtons(ctx).enable.attributes("disabled")).toBeUndefined();
  });
});

// —— M2-B 任务 7：运行接线（wf:run）+ 画布着色（nodeStates）+ 结果抽屉 ——
describe("WfDesigner 运行接线与结果抽屉", () => {
  /** 可运行上下文：绑定请求节点 + 占位节点 → 保存 → 发布（memory wfRun 拒绝 draft）。 */
  async function mountRunnableFlow(name = "运行流",position?:WorkbenchPosition) {
    const ctx = await mountDesigner(position);
    await createAndOpenWorkflow(ctx, name);
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
    await ctx.wrapper.get('[data-testid="wf-pick-noop"]').trigger("click");
    ctx.design.update(applyNodeUpdate(ctx.design.workflow!, ctx.design.workflow!.nodes[0]!.id, {
      apiId: [...ctx.bindIndex.apiIds][0]!,
      caseId: ctx.caseId,
    }));
    const [source, target] = ctx.design.workflow!.nodes;
    ctx.design.update(applyEdgeAdd(ctx.design.workflow!, { source: source!.id, target: target!.id }));
    await saveWorkflowFromUi(ctx);
    await setStatusFromUi(ctx, "wf-publish");
    expect(ctx.design.workflow!.status).toBe("published");
    return ctx;
  }

  /** 抽屉传送门渲染于 document.body：body 作用域查询（先例同 RunView.test bodyFind）。 */
  function bodyFind(testid: string): DOMWrapper<Element> | null {
    const el = document.body.querySelector(`[data-testid="${testid}"]`);
    return el ? new DOMWrapper(el) : null;
  }

  /**
   * 抽屉开合状态：a-drawer 为 Teleport 多根组件，data-testid 不透传（先例同
   * ConfirmDialog testid 不透传），以 .ant-drawer 根的 ant-drawer-open class 断言。
   */
  function drawerState(): "absent" | "open" | "closed" {
    const root = document.body.querySelector(".ant-drawer");
    if (!root) return "absent";
    return root.classList.contains("ant-drawer-open") ? "open" : "closed";
  }

  /** a-select 交互适配：经组件实例发 update:value（v-model 通道，先例同 RunView.test）。 */
  function chooseSelect(wrapper: ReturnType<typeof mount>, testid: string, value: string): void {
    const select = wrapper
      .findAllComponents({ name: "ASelect" })
      .find((c) => c.attributes("data-testid") === testid);
    if (!select) throw new Error(`ASelect 未找到: ${testid}`);
    select.vm.$emit("update:value", value);
  }

  it("运行按钮接线 design.run：api.wfRun 携带 WorkflowLocator，完成后 runResult 按节点 id 就绪", async () => {
    const ctx = await mountRunnableFlow();
    const calls: unknown[][] = [];
    const original = ctx.api.wfRun.bind(ctx.api);
    ctx.api.wfRun = async (input) => { calls.push([input]); return original(input); };
    await runWorkflowFromUi(ctx);
    expect(calls).toStrictEqual([[{ locator: ctx.design.locator, envName: undefined, root: ctx.root, inputs: {}, invocationId: expect.any(String) }]]);
    expect(ctx.design.running).toBe(false);
    expect(ctx.design.runResult).not.toBeNull();
    expect(ctx.design.runResult!.nodeResults.map((n) => n.nodeId))
      .toStrictEqual(ctx.design.workflow!.nodes.map((n) => n.id));
    expect(ctx.design.runResult!.warnings.join(' ')).toContain('内存演示');
  });

  it("I06: a copied-root run completing late cannot reopen the new session's result drawer", async () => {
    const ctx = await mountRunnableFlow();
    const locator = { ...ctx.design.locator! };
    const copyRoot = "/tmp/task10b-wf-run-copy";
    const trackedRun = ctx.api.wfRun.bind(ctx.api);
    let releaseRun!: () => void;
    const gate = new Promise<void>((resolve) => { releaseRun = resolve; });
    const pendingRun: { promise: ReturnType<typeof ctx.api.wfRun> | null } = { promise: null };
    const completedRun: { promise: ReturnType<typeof ctx.api.wfRun> | null } = { promise: null };
    ctx.api.wfRun = (input) => {
      completedRun.promise = trackedRun(input);
      pendingRun.promise = (async () => {
        const result = await completedRun.promise!;
        await gate;
        return result;
      })();
      return pendingRun.promise;
    };
    ctx.clearLastWfRun();
    await ctx.wrapper.find('[data-testid="wf-run"]').trigger("click");
    try {
      await vi.waitFor(() => expect(pendingRun.promise).not.toBeNull());
      await completedRun.promise;

      await ctx.workspace.open(copyRoot);
      ctx.context.root = copyRoot;
      await flushPromises();
      await ctx.design.load(copyRoot, locator);
      const currentResult = await trackedRun({ locator, envName: undefined });
      ctx.design.runResult = currentResult;
      await flushPromises();
      expect(drawerState()).not.toBe("open");

      releaseRun();
      await pendingRun.promise;
      await vi.waitFor(() => expect(ctx.design.running).toBe(false));
      await flushPromises();
      expect(ctx.design.root).toBe(copyRoot);
      expect(ctx.design.locator).toEqual(locator);
      expect(ctx.design.runResult).toEqual(currentResult);
      expect(drawerState()).not.toBe("open");
    } finally {
      releaseRun();
      await pendingRun.promise?.catch(() => undefined);
    }
  });

  it("运行中 wf-run loading；running 门控下重复点击不重复发 wf:run；落地复位", async () => {
    const ctx = await mountRunnableFlow();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const original = ctx.api.wfRun.bind(ctx.api);
    let captured: Parameters<typeof ctx.api.wfRun>[0] | undefined;
    const stopped: Parameters<typeof ctx.api.wfCancel>[0][] = [];
    ctx.api.wfCancel = async input => { stopped.push(input); return true; };
    ctx.api.wfRun = async (input) => { captured = input; calls += 1; await gate; return original(input); };

    const stop = '[data-testid="wf-stop"]';
    try {
      await ctx.wrapper.get('[data-testid="wf-run"]').trigger("click");
      await nextTick();
      expect(ctx.design.running).toBe(true);
      expect(ctx.wrapper.get('[data-testid="wf-run"]').classes()).toContain("ant-btn-loading");
      await ctx.wrapper.get('[data-testid="wf-run"]').trigger("click");
      expect(ctx.wrapper.get(stop).text()).toMatch(/^停\s*止$/);
      await ctx.wrapper.get(stop).trigger('click');
      expect(ctx.wrapper.get(stop).text()).toBe('停止中…');
      expect(ctx.wrapper.get(stop).attributes('disabled')).toBeDefined();
      await ctx.wrapper.get(stop).trigger('click');
      expect(stopped).toEqual([{ locator: captured!.locator, root: captured!.root, invocationId: captured!.invocationId }]);
      expect(ctx.design.running).toBe(true);
      expect(ctx.design.stopping).toBe(true);
    } finally { release(); }
    await waitForTrackedPromise(ctx.getLastWfRun);
    await vi.waitFor(() => expect(ctx.design.runResult).not.toBeNull());
    await nextTick();
    expect(calls).toBe(1); // 门控吞掉第二次
    expect(ctx.design.running).toBe(false);
    expect(ctx.design.stopping).toBe(false);
    expect(ctx.wrapper.find(stop).exists()).toBe(false);
    expect(ctx.design.runResult).not.toBeNull();
    // 每次运行仅此一次 IPC 调用（历史落盘由 wf:run 主进程自动完成，UI 不重复写）
  });

  it("运行完成 → 画布节点按 nodeResults 着色（passed/noop）；注入 failed/skipped 同样生效", async () => {
    const ctx = await mountRunnableFlow();
    expect(ctx.wrapper.find('[data-testid="wf-node"].wf-node-passed').exists()).toBe(false); // 运行前无着色
    await runWorkflowFromUi(ctx);
    const nodes = ctx.wrapper.findAll('[data-testid="wf-node"]');
    expect(nodes[0]!.classes()).toContain("wf-node-passed"); // memory wfRun: request → passed
    expect(nodes[1]!.classes()).toContain("wf-node-noop"); // noop → noop

    // 注入 failed/skipped：着色链路 runResult → nodeStates → toFlowElements 全程重算
    const ids = ctx.design.workflow!.nodes.map((n) => n.id);
    ctx.api.wfRun = async () => ({
      workflowId: ctx.design.workflow!.id, workflowName: ctx.design.workflow!.name, status: "published",
      nodeResults: [
        { nodeId: ids[0]!, kind: "request", state: "failed", error: "期望 200 实际 500" },
        { nodeId: ids[1]!, kind: "noop", state: "skipped" },
      ],
      total: 2, passed: 0, failed: 1, skipped: 1, warnings: [], startedAt: "", finishedAt: "",
    });
    await runWorkflowFromUi(ctx);
    const after = ctx.wrapper.findAll('[data-testid="wf-node"]');
    expect(after[0]!.classes()).toContain("wf-node-failed");
    expect(after[1]!.classes()).toContain("wf-node-skipped");
  });

  it.each(["local","online-local","online-agent"] as const)("keeps the actual recalled drawer and visit key when %s finishes later",async mode=>{
    const position=newWorkbenchPosition();position.view="wf";
    const ctx=await mountRunnableFlow("same workflow",position);
    const result=(name:string):WorkflowRunResult=>({workflowId:ctx.design.workflow!.id,workflowName:name,
      invocationId:crypto.randomUUID(),status:"published",startedAt:"2026-12-01T00:00:00Z",finishedAt:"2026-12-01T00:00:01Z",
      total:1,passed:1,failed:0,skipped:0,verdict:"passed",warnings:[],
      nodeResults:[{nodeId:ctx.design.workflow!.nodes[0]!.id,kind:"request",state:"passed"}]});
    const a=result("reviewing earlier A"),b=result("later receipt B");
    const key=retainReport(position,{result:a,location:"earlier location"});
    let finish!:()=>void;
    const gate=new Promise<void>(resolve=>{finish=resolve;});
    const state={runId:"new-job",pending:true,canStop:true,error:"",result:null,location:mode};
    const submit=vi.fn(async()=>{
      await ctx.wrapper.setProps({externalState:state});
      await gate;
    });
    if(mode==="local")vi.spyOn(ctx.api,"wfRun").mockImplementation(async()=>{await gate;return b;});
    else await ctx.wrapper.setProps({externalRun:submit});
    await ctx.wrapper.get('[data-testid="wf-run"]').trigger("click");
    await flushPromises();
    if(mode==="local")expect(ctx.design.running).toBe(true);
    else expect(submit).toHaveBeenCalledOnce();
    position.workflowReport=key;
    await flushPromises();
    const drawer=()=>document.body.querySelector(".ant-drawer-open")?.textContent;
    expect(drawer()).toContain(a.workflowName);
    expect(drawer()).toContain("earlier location");
    if(mode!=="local")await ctx.wrapper.setProps({externalState:{...state,pending:false,result:b}});
    finish();
    await flushPromises();
    if(mode==="local")await vi.waitFor(()=>expect(ctx.design.runResult?.invocationId).toBe(b.invocationId));
    expect(position.workflowReport).toBe(key);
    expect(drawer()).toContain(a.workflowName);
    expect(drawer()).not.toContain(b.workflowName);
    await new DOMWrapper(document.body.querySelector(".ant-drawer-close")!).trigger("click");
    await flushPromises();
    expect(drawerState()).toBe("closed");
    await ctx.wrapper.get('[data-testid="wf-results"]').trigger("click");await flushPromises();
    expect(drawer()).toContain(b.workflowName);
    expect(position.workflowReport).not.toBe(key);
  });

  it("运行完成 → 结果抽屉自动打开：节点行 label/状态/耗时；关闭后「结果」按钮可重开", async () => {
    const ctx = await mountRunnableFlow();
    const run = ctx.api.wfRun.bind(ctx.api);
    ctx.api.wfRun = async input => ({ ...await run(input), archiveFile:"workflow-host-receipt.json" });
    expect(drawerState()).toBe("absent"); // 未运行无抽屉
    await runWorkflowFromUi(ctx);
    await vi.waitFor(() => expect(drawerState()).toBe("open"));
    expect(drawerState()).toBe("open");
    const rows = document.body.querySelectorAll('[data-testid="wf-result-node"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("请求");
    expect(rows[0]!.textContent).toContain("base");
    expect(rows[0]!.querySelector('[data-testid="wf-result-state"]')!.getAttribute('data-state')).toBe("passed");
    expect(rows[1]!.querySelector('[data-testid="wf-result-state"]')!.getAttribute('data-state')).toBe("noop");
    expect(rows[1]!.querySelector(".aw-toggle")).toBeNull();
    // 关闭（抽屉关闭钮 emit close）→ 收起；顶栏「结果」按钮重开
    await new DOMWrapper(document.body.querySelector(".ant-drawer-close")!).trigger("click");
    await flushPromises();
    expect(drawerState()).toBe("closed");
    await ctx.wrapper.get('[data-testid="wf-open-record"]').trigger("click");
    expect(ctx.wrapper.emitted("open-run-record")?.[0]).toEqual([{ root:ctx.root, project:ctx.projectLocator, kind:"archive", id:"workflow-host-receipt.json" }]);
    await ctx.wrapper.find('[data-testid="wf-results"]').trigger("click");
    await flushPromises();
    expect(drawerState()).toBe("open");
  });

  it("抽屉 warnings a-alert 置顶 + 失败行错误/耗时列；无 outcome 耗时占位 —", async () => {
    const ctx = await mountRunnableFlow();
    const ids = ctx.design.workflow!.nodes.map((n) => n.id);
    ctx.api.wfRun = async () => ({
      workflowId: ctx.design.workflow!.id, workflowName: ctx.design.workflow!.name, status: "published",
      nodeResults: [
        {
          nodeId: ids[0]!, kind: "request", state: "failed", error: "连接超时",
          outcome: { apiId: "a", apiName: "", caseId: "c", caseName: "", passed: false, error: "连接超时", durationMs: 12.4, assertions: [] },
        },
        { nodeId: ids[1]!, kind: "noop", state: "skipped" },
      ],
      total: 2, passed: 0, failed: 1, skipped: 1,
      warnings: ["结构告警（测试注入）"], startedAt: "", finishedAt: "",
    });
    await runWorkflowFromUi(ctx);
    const warnings = bodyFind("wf-result-warnings");
    expect(warnings).not.toBeNull();
    expect(warnings!.text()).toContain("结构告警（测试注入）");
    const rows = document.body.querySelectorAll('[data-testid="wf-result-node"]');
    expect(rows[0]!.textContent).toContain("连接超时");
    expect(rows[0]!.textContent).toContain("12 ms"); // outcome.durationMs 取整
    expect(rows[1]!.textContent).toContain("未执行");
    expect(rows[1]!.querySelector("[data-testid=evidence-copy]")).toBeNull();
  });

  it("抽屉展开工作流节点的全部 outcomes，并显示跳过原因", async () => {
    const ctx = await mountRunnableFlow();
    const ids = ctx.design.workflow!.nodes.map((n) => n.id);
    ctx.api.wfRun = async () => ({
      workflowId: ctx.design.workflow!.id, workflowName: ctx.design.workflow!.name, status: "published",
      nodeResults: [
        {
          nodeId: ids[0]!, kind: "request", state: "failed", outcomes: [
            { apiId: "a", apiName: "a", caseId: "c", caseName: "行1", row: 1, passed: true, durationMs: 1, assertions: [] },
            { apiId: "a", apiName: "a", caseId: "c", caseName: "行2", row: 2, passed: false, failureKind: "config", error: "引用缺失", durationMs: 0, assertions: [] },
          ], error: "引用缺失",
        },
        { nodeId: ids[1]!, kind: "noop", state: "skipped", skipReason: "upstream-failed" },
      ],
      total: 2, passed: 0, failed: 1, skipped: 1, warnings: [], startedAt: "", finishedAt: "",
    });
    await runWorkflowFromUi(ctx);
    const rows = document.body.querySelectorAll('[data-testid="wf-result-node"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelectorAll(".aw-attempt:not(.aw-head)")).toHaveLength(2);
    expect(document.body.textContent).toContain("行2");
    expect(document.body.textContent).toContain("配置失败");
    expect(document.body.textContent).toContain("引用缺失");
    expect(document.body.textContent).toContain("上游失败");
  });

  it("区分流程超时与请求传输失败", async()=>{
    const ctx=await mountRunnableFlow();
    const wf=ctx.design.workflow!;
    ctx.api.wfRun=async()=>({
      workflowId:wf.id,workflowName:wf.name,status:"published",
      nodeResults:[{nodeId:wf.nodes[0]!.id,kind:"delay",state:"failed",failureKind:"transport",error:"Workflow root timeout",
        primaryError:{cause:"root-timeout",code:"root-timeout",failureKind:"transport",message:"Workflow root timeout"}}],
      total:1,passed:0,failed:1,skipped:0,warnings:[],startedAt:"",finishedAt:"",
    });
    await runWorkflowFromUi(ctx);
    expect(document.querySelector(".wf-result-error")?.textContent).toContain("工作流超时");
    expect(document.querySelector(".wf-result-error")?.textContent).not.toContain("传输失败");
  });

  it("中止节点在画布及抽屉均显示已停止", async()=>{
    const ctx=await mountRunnableFlow();
    const wf=ctx.design.workflow!;
    ctx.api.wfRun=async()=>({
      workflowId:wf.id,workflowName:wf.name,status:"published",
      nodeResults:[{nodeId:wf.nodes[0]!.id,kind:"delay",state:"failed",failureKind:"transport",error:"Workflow user abort",
        primaryError:{cause:"user-abort",code:"user-abort",failureKind:"transport",message:"Workflow user abort"}}],
      total:1,passed:0,failed:1,skipped:0,warnings:[],startedAt:"",finishedAt:"",
    });
    await runWorkflowFromUi(ctx);
    expect(ctx.wrapper.find(".wf-node-state").text()).toBe("已停止");
    expect(document.querySelector('[data-testid="wf-result-state"]')?.textContent).toContain("已停止");
  });

  it("refuses to locate a report step without its node identity",async()=>{
    const ctx=await mountRunnableFlow();
    const original=ctx.design.workflow!.id;
    const inspect=vi.spyOn(ctx.design,"inspectNode");
    ctx.api.wfRun=async()=>({workflowId:original,workflowName:"original",status:"published",
      nodeResults:[{nodeId:"",kind:"noop",state:"noop"}],total:1,passed:1,failed:0,skipped:0,warnings:[],startedAt:"",finishedAt:""});
    await runWorkflowFromUi(ctx);
    const btn=document.querySelector("[data-testid=wf-locate-row]");
    if(btn)await new DOMWrapper(btn).trigger("click");
    await flushPromises();
    expect(inspect).not.toHaveBeenCalled();
    expect(document.querySelector("[data-testid=wf-view-case]")).toBeNull();
    expect(drawerState()).toBe("open");
    expect(ctx.design.workflow!.id).toBe(original);
  });

  it("keeps the original report on failed child navigation and closes it only after selecting a real node", async () => {
    const ctx = await mountRunnableFlow();
    const nodeId = ctx.design.workflow!.nodes[0]!.id;
    const child:WorkflowRunResult = {workflowId:"deleted",workflowName:"gone",status:"published",nodeResults:[{nodeId:"missing",kind:"noop",state:"noop"}],
      total:1,passed:1,failed:0,skipped:0,warnings:[],startedAt:"",finishedAt:""};
    const original = ctx.design.workflow!.id;
    ctx.api.wfRun = async () => ({ ...child,workflowId:original,workflowName:"original",nodeResults:[
      {nodeId,kind:"subflow",state:"passed",childInvocations:[child]}] });
    await runWorkflowFromUi(ctx);
    await bodyFind("wf-expand-all")!.trigger("click");
    const buttons = document.querySelectorAll("[data-testid=wf-locate-row]");
    await new DOMWrapper(buttons[1]!).trigger("click"); await flushPromises();
    expect(drawerState()).toBe("open");
    expect(document.body.textContent).toContain("当前定义中找不到该节点");
    expect(ctx.design.workflow!.id).toBe(original);
    await new DOMWrapper(buttons[0]!).trigger("click"); await flushPromises();
    expect(drawerState()).toBe("closed");
    expect(ctx.design.selectedNode).toBe(nodeId);
    await ctx.wrapper.get("[data-testid=wf-results]").trigger("click"); await flushPromises();
    expect(document.querySelectorAll("[data-testid=wf-locate-row]")).toHaveLength(2);
  });
  it("抽屉显示无 outcome 节点的 failureKind 与 error", async () => {
    const ctx = await mountRunnableFlow();
    const ids = ctx.design.workflow!.nodes.map((n) => n.id);
    ctx.api.wfRun = async () => ({
      workflowId: ctx.design.workflow!.id, workflowName: ctx.design.workflow!.name, status: "published",
      nodeResults: [
        { nodeId: ids[0]!, kind: "request", state: "failed", failureKind: "script", error: "条件求值失败" },
        { nodeId: ids[1]!, kind: "noop", state: "skipped", failureKind: "config", error: "上游节点失败", skipReason: "upstream-failed" },
      ],
      total: 2, passed: 0, failed: 1, skipped: 1, warnings: [], startedAt: "", finishedAt: "",
    });
    await runWorkflowFromUi(ctx);
    expect(document.body.textContent).toContain("脚本失败");
    expect(document.body.textContent).toContain("条件求值失败");
    expect(document.body.textContent).toContain("配置失败");
    expect(document.body.textContent).toContain("上游节点失败");
  });

  it("HTTP outcomes 全部通过但节点失败时只追加诊断行，不污染成功行", async () => {
    const ctx = await mountRunnableFlow();
    const ids = ctx.design.workflow!.nodes.map((n) => n.id);
    ctx.api.wfRun = async () => ({
      workflowId: ctx.design.workflow!.id, workflowName: ctx.design.workflow!.name, status: "published",
      reportingMode: "workflow-invocation-v2", invocationId: "cleanup", verdict: "failed",
      nodeResults: [{
        nodeId: ids[0]!, kind: "request", state: "failed", failureKind: "script", error: "清理脚本失败", outcomes: [
          { apiId: "a", apiName: "a", caseId: "c", caseName: "行1", row: 0, passed: true, durationMs: 1, assertions: [] },
          { apiId: "a", apiName: "a", caseId: "c", caseName: "行2", row: 1, passed: true, durationMs: 1, assertions: [] },
        ],
      }, { nodeId: ids[1]!, kind: "noop", state: "skipped", skipReason: "upstream-failed" }],
      total: 2, passed: 0, failed: 1, skipped: 1, warnings: [], startedAt: "", finishedAt: "",
    });
    await runWorkflowFromUi(ctx);
    const rows = document.body.querySelectorAll('[data-testid="wf-result-node"]');
    expect(rows).toHaveLength(2);
    const data = rows[0]!.querySelectorAll(".aw-attempt:not(.aw-head)");
    expect(data).toHaveLength(2);
    expect(data[0]!.textContent).toContain("行1");
    expect(data[1]!.textContent).toContain("行2");
    for (const item of data) {
      expect(item.textContent).toContain("通过");
      expect(item.textContent).not.toContain("清理脚本失败");
    }
    const diagnostic = rows[0]!.querySelector(".wf-result-error");
    expect(diagnostic?.textContent).toContain("非请求条目诊断");
    expect(diagnostic?.textContent).toContain("脚本失败");
    expect(diagnostic?.textContent).toContain("清理脚本失败");
  });

  it("环境选择：选项来自当前项目 envs；选中后 wfRun 携带 envName；切流重置回无环境", async () => {
    const ctx = await mountRunnableFlow();
    await ctx.api.envCreate({ locator: ctx.projectLocator, name: "dev" });
    await ctx.workspace.refresh();
    await flushPromises();
    const select = ctx.wrapper.findAllComponents({ name: "ASelect" })
      .find((c) => c.attributes("data-testid") === "wf-run-env");
    expect(select!.props("options")).toStrictEqual([
      { label: "无环境", value: "" },
      { label: "dev", value: "dev" },
    ]);

    const calls: unknown[][] = [];
    const original = ctx.api.wfRun.bind(ctx.api);
    ctx.api.wfRun = async (input) => { calls.push([input]); return original(input); };
    chooseSelect(ctx.wrapper, "wf-run-env", "dev");
    await runWorkflowFromUi(ctx);
    expect(calls[0]).toStrictEqual([{ locator: ctx.design.locator, envName: "dev", root: ctx.root, inputs: {}, invocationId: expect.any(String) }]);

    // 切走再切回（load 重置会话态）：环境选择不跨流残留
    await ctx.wrapper.find('[data-testid="wf-back-to-list"]').trigger("click");
    await flushPromises();
    ctx.clearLastWfGet();
    await ctx.wrapper.findAll('[data-testid="wf-list-item"]')[0]!.trigger("click");
    await waitForWorkflowLoad(ctx);
    await runWorkflowFromUi(ctx);
    expect(calls[1]).toStrictEqual([{ locator: ctx.design.locator, envName: undefined, root: ctx.root, inputs: {}, invocationId: expect.any(String) }]);
    expect((calls[1]![0] as { invocationId: string }).invocationId).not.toBe((calls[0]![0] as { invocationId: string }).invocationId);
  });

  it("运行链路拒绝 → reportError 上报；结果抽屉不自动打开", async () => {
    const ctx = await mountRunnableFlow();
    ctx.api.wfRun = async () => { throw new Error("运行失败（测试注入）"); };
    await ctx.wrapper.find('[data-testid="wf-run"]').trigger("click");
    await vi.waitFor(() => expect(ctx.errors).toHaveLength(1));
    expect((ctx.errors[0] as Error).message).toBe("运行失败（测试注入）");
    expect(ctx.design.running).toBe(false);
    expect(drawerState()).not.toBe("open"); // 结果抽屉不自动打开
  });
});

describe("WfDesigner 工作流列表", () => {
  /** 空态列表含一条工作流的上下文。 */
  async function mountWithItem(name: string) {
    const ctx = await mountDesigner();
    const created = await ctx.wfList.create(name, ctx.projectLocator);
    await flushPromises();
    return { ...ctx, created };
  }

  it("区分引用资源与位置，保留套件条目标识、场景序号、生命周期及间接引用", async () => {
    const ctx = await mountWithItem("订单流程");
    const item = ctx.wfList.items[0]!;
    item.consumers = [
      { kind:"stress", id:"p", name:"订单峰值", direct:true, sites:[{index:0}, {index:2}, {phase:"setup"}] },
      { kind:"suite", id:"s", name:"订单套件", direct:true, sites:[{entryId:"stable",index:3}] },
      { kind:"stress", id:"q", name:"间接计划", direct:false, sites:[] },
    ];
    await nextTick();
    const toggle = ctx.wrapper.get('[data-testid="wf-usage"]');
    expect(toggle.text()).toBe("3 个资源");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    await toggle.trigger("click");
    const sites = ctx.wrapper.findAll('[data-testid="wf-usage-site"]');
    expect(sites).toHaveLength(5);
    for (const label of ["场景 1","场景 3","条目 4","间接引用"]) expect(ctx.wrapper.text()).toContain(label);
    for (const site of sites) await site.trigger("click");
    expect(ctx.wrapper.emitted("usage")).toEqual([
      ["stress","p",item.id,0,undefined], ["stress","p",item.id,2,undefined],
      ["stress","p",item.id,undefined,"setup"], ["stress","q",item.id,undefined,undefined],
      ["suite","s",item.id,"stable",undefined],
    ]);
    await toggle.trigger("click");
    expect(ctx.wrapper.find('[data-testid="wf-usage-site"]').exists()).toBe(false);
  });

  it("同一父流程下的多个调用节点只计一个资源，删除受阻后仍可逐个定位", async () => {
    const ctx = await mountWithItem("健康检查");
    const item = ctx.created;
    const parent = await ctx.wfList.create("下单", ctx.projectLocator, {
      ...item,
      nodes: ["首次调用", "二次调用"].map(label => ({
        kind: "subflow", id: crypto.randomUUID(), label, workflowId: item.id, inputs:{}, outputs:{},
      })),
    });
    await nextTick();
    expect(ctx.wrapper.get('[data-testid="wf-usage"]').text()).toBe("1 个资源");
    await more(ctx,item.id);
    await bodyClick("wf-item-delete");
    expect(document.body.textContent).toContain("仍有资源引用");
    await bodyClick("wf-blocked-close");
    expect(ctx.getLastWfDelete()).toBeNull();
    expect(ctx.wrapper.get('[data-testid="wf-usage"]').attributes("aria-expanded")).toBe("true");
    const sites = ctx.wrapper.findAll('[data-testid="wf-usage-site"]');
    expect(sites.map(site=>site.text())).toEqual(["首次调用","二次调用"]);
    expect(ctx.wrapper.get('section[aria-label="健康检查"]').text().split("下单")).toHaveLength(2);
    await sites[1]!.trigger("click");
    await waitForWorkflowLoad(ctx);
    expect(ctx.design.workflowId).toBe(parent.id);
    expect(ctx.design.selectedNode).toBe(parent.nodes[1]!.id);
    await ctx.wrapper.get('[data-testid="wf-back-to-list"]').trigger("click");
    await flushPromises();
    expect(ctx.wrapper.findAll('[data-testid="wf-usage-site"]')).toHaveLength(2);
    expect(ctx.errors).toEqual([]);
  });

  it("本地库没有对应计划时解释原因，不发起错误跳转", async () => {
    const ctx = await mountWithItem("订单流程");
    ctx.wfList.items[0]!.consumers = [
      { kind:"stress", id:"embedded", name:"仅项目", direct:true, definitionOnly:true, sites:[{index:1}] },
    ];
    await nextTick();
    await ctx.wrapper.get('[data-testid="wf-usage"]').trigger("click");
    const site = ctx.wrapper.get('[data-testid="wf-usage-site"]');
    expect(site.text()).toContain("无本地计划");
    expect(site.attributes("disabled")).toBeDefined();
    await site.trigger("click");
    expect(ctx.wrapper.emitted("usage")).toBeUndefined();
  });

  it("列表仍在时恢复较早历史条目的滚动位置", async () => {
    const ctx = await mountWithItem("订单");
    const list = ctx.wrapper.getComponent(WfList);
    const viewport = list.get(".table").element;
    viewport.scrollTop = 450;
    await list.get(".table").trigger("scroll");
    const position = list.props("position");
    expect(position.workflowListScroll).toBe(450);
    position.workflowListScroll = 100;
    await nextTick();
    expect(viewport.scrollTop).toBe(100);
  });

  it("刷新列表撤销旧的删除确认，即使工作流同名同 ID", async () => {
    const ctx = await mountWithItem("订单");
    await more(ctx,ctx.created.id);
    await bodyClick("wf-item-delete");
    expect(portal("dialog-confirm").exists()).toBe(true);
    await ctx.wfList.load(ctx.root,ctx.projectLocator);
    await nextTick();
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    expect(ctx.getLastWfDelete()).toBeNull();
  });

  it("返回列表后保护未保存的工作流，阻止删除且能继续编辑", async () => {
    const ctx = await mountWithItem("订单");
    await ctx.wrapper.get('[data-testid="wf-list-item"]').trigger("click");
    await waitForWorkflowLoad(ctx);
    ctx.design.update({...ctx.design.workflow!,name:"订单草稿"});
    await ctx.wrapper.get('[data-testid="wf-back-to-list"]').trigger("click");
    await more(ctx,ctx.created.id);
    await bodyClick("wf-item-delete");
    expect(document.body.textContent).toContain("未保存");
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    await bodyClick("wf-resume");
    await vi.waitFor(()=>expect(ctx.design.workflow?.name).toBe("订单草稿"));
    expect(ctx.design.dirty).toBe(true);
    expect(ctx.getLastWfDelete()).toBeNull();
  });

  it("取消新建和复制不写入，清空搜索可重新看到原有工作流", async () => {
    const ctx = await mountWithItem("现有");
    ctx.clearLastWfCreate();
    await ctx.wrapper.get('[data-testid="wf-open-create"]').trigger("click");
    await portal("wf-new-name").setValue("   ");
    expect(portal("wf-new-create").attributes("disabled")).toBeDefined();
    await bodyClick("wf-name-cancel");
    await more(ctx, ctx.created.id);
    await bodyClick("wf-copy");
    await portal("wf-new-name").setValue("取消的副本");
    await bodyClick("wf-name-cancel");
    expect(ctx.getLastWfCreate()).toBeNull();
    const search = ctx.wrapper.get('[data-testid="wf-search"]');
    await search.setValue("未命中");
    expect(ctx.wrapper.text()).toContain("没有匹配的工作流");
    await search.setValue("");
    expect(ctx.wrapper.get('[data-testid="wf-list-item"]').text()).toBe("现有");
  });

  it("复制草稿使用独立身份，搜索与改名不影响原件", async () => {
    const ctx = await mountWithItem("orders");
    const id=ctx.created.id;
    // Both actions persist and reload the list. Wait for this exact action,
    // not the initial creation that seeded the test.
    const submit = async (operation: "copy" | "rename") => {
      const change = vi.spyOn(ctx.wfList, operation);
      try {
        await bodyClick("wf-new-create");
        await vi.waitFor(() => expect(change).toHaveBeenCalledOnce());
        await change.mock.results[0]!.value;
      } finally { change.mockRestore(); }
    };
    await more(ctx,id);
    await bodyClick("wf-copy");
    await portal("wf-new-name").setValue("orders (2)");
    await submit("copy");
    await vi.waitFor(()=>expect(ctx.wfList.items.some(item=>item.id!==id && item.name==="orders (2)")).toBe(true));
    await more(ctx,id);
    await bodyClick("wf-rename");
    await portal("wf-new-name").setValue("payments");
    await submit("rename");
    await vi.waitFor(()=>expect(ctx.wfList.items.find(i=>i.id===id)?.name).toBe("payments"));
    await ctx.wrapper.get('[data-testid="wf-search"]').setValue("payment");
    expect(ctx.wrapper.findAll('[data-testid="wf-list-item"]')).toHaveLength(1);
  });

  it("列表项「删除」动作钮 → 确认对话框；确认后 wfDelete 被调、列表项消失", async () => {
    const ctx = await mountWithItem("待删流");
    const calls: unknown[] = [];
    const original = ctx.api.wfDelete.bind(ctx.api);
    ctx.api.wfDelete = async (locator) => { calls.push(locator); return original(locator); };

    await more(ctx, ctx.created.id);
    await bodyClick("wf-item-delete");
    // 确认框（ConfirmDialog）传送门渲染于 body：先出现且列表未动
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).not.toBeNull();
    expect(ctx.wrapper.findAll('[data-testid="wf-list-item"]').some((n) => n.text().includes("待删流"))).toBe(true);

    await bodyClick("dialog-confirm");
    await waitForTrackedPromise(ctx.getLastWfDelete);
    await vi.waitFor(() => expect(ctx.wrapper.findAll('[data-testid="wf-list-item"]')
      .some((n) => n.text().includes("待删流"))).toBe(false));
    expect(calls).toStrictEqual([{ ...ctx.projectLocator, workflowId: ctx.created.id }]);
  });

  it("删除确认取消 → 不调 wfDelete，列表项保留", async () => {
    const ctx = await mountWithItem("保留流");
    let calls = 0;
    ctx.api.wfDelete = async () => { calls += 1; };
    await more(ctx, ctx.created.id);
    await bodyClick("wf-item-delete");
    await bodyClick("dialog-cancel");
    await nextTick();
    expect(calls).toBe(0);
    expect(ctx.wrapper.findAll('[data-testid="wf-list-item"]').some((n) => n.text().includes("保留流"))).toBe(true);
  });

  it("删除链路拒绝 → reportError 上报且列表不动", async () => {
    const ctx = await mountWithItem("拒删流");
    ctx.api.wfDelete = async () => { throw new Error("删除失败（测试注入）"); };
    await more(ctx, ctx.created.id);
    await bodyClick("wf-item-delete");
    await bodyClick("dialog-confirm");
    await vi.waitFor(() => expect(ctx.errors).toHaveLength(1));
    expect((ctx.errors[0] as Error).message).toBe("删除失败（测试注入）");
    expect(ctx.wrapper.findAll('[data-testid="wf-list-item"]')).toHaveLength(1);
  });
});

// —— 审查修复 4：属性面板级联 change → node-change 载荷映射 ——
describe("WfPropertyPanel 级联改绑映射", () => {
  const bindOptions: BindOption[] = [
    {
      value: "col1", label: "集合A",
      children: [{ value: "a1", label: "登录", children: [{ value: "c1", label: "手机号" }] }],
    },
  ];
  const nodeData: WfNodeData = {
    node: { id: "n1", kind: "request", apiId: "a1", caseId: "c1", label: "登录节点" },
    missing: false,
    stateClass: "",
  };

  async function mountPanel() {
    const { i18n } = createI18nInstance();
    return mount(WfPropertyPanel, {
      props: { nodeData, edgeData: null, bindOptions },
      global: { plugins: [i18n] },
    });
  }

  it("cascader change → node-change（path[1]→apiId、path[2]→caseId；两段不得改写原用例）", async () => {
    const wrapper = await mountPanel();
    const cascader = wrapper.findComponent(ACascader);
    cascader.vm.$emit("change", ["col1", "a1", "c1"]);
    cascader.vm.$emit("change", ["col1", "a1"]);
    const events = wrapper.emitted<{ apiId?: string; caseId?: string }>("node-change")!;
    expect(events[0]).toStrictEqual([{ apiId: "a1", caseId: "c1" }]);
    expect(events).toHaveLength(1);
  });

  it("清空级联 → 解除绑定（apiId/caseId 均清除）", async () => {
    const wrapper = await mountPanel();
    wrapper.findComponent(ACascader).vm.$emit("change", []);
    expect(wrapper.emitted("node-change")![0]).toStrictEqual([{ apiId: undefined, caseId: undefined }]);
  });
});

it("空赋值节点提示添加变量，不要求绑定接口", async () => {
  const ctx = await mountDesigner();
  await createAndOpenWorkflow(ctx, "assignment");
  await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
  await ctx.wrapper.get('[data-testid="wf-pick-assign"]').trigger("click");
  await flushPromises();
  expect(ctx.wrapper.get('[data-testid="wf-node-ref"]').text()).toBe("尚未设置变量");
});

it("chooses and selects a new node, appends in context, then undoes and redoes both changes together", async () => {
  const ctx = await mountDesigner();
  await createAndOpenWorkflow(ctx, "quick");
  await ctx.wrapper.get('[data-testid="wf-add-node"]').trigger("click");
  await ctx.wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
  const source = ctx.design.workflow!.nodes[0]!.id;
  expect(ctx.design.selectedNode).toBe(source);
  await ctx.wrapper.get('[data-testid="wf-append"]').trigger("click");
  await ctx.wrapper.get('[data-testid="wf-pick-delay"]').trigger("click");
  expect(ctx.design.workflow!.edges[0]?.from).toBe(source);
  await ctx.wrapper.get('[data-testid="wf-undo"]').trigger("click");
  expect(ctx.design.workflow!.nodes).toHaveLength(1);
  expect(ctx.design.workflow!.edges).toHaveLength(0);
  await ctx.wrapper.get('[data-testid="wf-redo"]').trigger("click");
  expect(ctx.design.workflow!.nodes).toHaveLength(2);
  expect(ctx.design.workflow!.edges).toHaveLength(1);
});

it("RA-13 guards both designer buttons and rechecks case drafts between input groups", async () => {
  const ctx = await mountDesigner(undefined, true);
  const child = await createAndOpenWorkflow(ctx, "Child");
  ctx.design.update({ ...ctx.design.workflow!, nodes: [{ id: "request", kind: "request", apiId: ctx.apiNode.locator.apiId, caseId: ctx.caseId }] });
  await saveWorkflowFromUi(ctx);
  await setStatusFromUi(ctx, "wf-publish");
  ctx.design.unload();
  await createAndOpenWorkflow(ctx, "Parent");
  ctx.design.update({ ...ctx.design.workflow!, inputs: { item: { required: false } },
    nodes: [{ id: "call", kind: "subflow", workflowId: child.id, inputs: {}, outputs: {} }] });
  await saveWorkflowFromUi(ctx);
  await setStatusFromUi(ctx, "wf-publish");
  const { editor, cases } = ctx.source!;
  await editor.load(ctx.apiNode.locator);
  const key = editor.activeKey!, owner = JSON.stringify([key, editor.sessions[key]!.generation]);
  const unit = JSON.stringify([owner, ctx.caseId, "base"]);
  cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
  const design = ctx.design;
  const groupKey = JSON.stringify([design.root, design.locator]);
  design.inputSets[groupKey] = ["first", "second"].map(name => ({ name, values: { item: name } }));
  await flushPromises();
  const single = ctx.wrapper.get('[data-testid="wf-run"]'), all = ctx.wrapper.get('[data-testid="wf-run-sets"]');
  const start = vi.spyOn(ctx.api, "wfRun");
  expect(single.attributes("disabled")).toBeDefined();
  expect(all.attributes("disabled")).toBeDefined();
  await single.trigger("click"); await all.trigger("click");
  expect(start).not.toHaveBeenCalled();
  const consent = await vi.waitFor(() => ctx.wrapper.get<HTMLInputElement>('[data-testid="wf-saved-only"]'));
  expect(ctx.wrapper.text()).toContain(ctx.caseName);
  await consent.setValue(true);
  expect(single.attributes("disabled")).toBeUndefined();
  await single.trigger("click");
  await vi.waitFor(() => expect(design.runHistory).toHaveLength(1));
  expect(consent.element.checked).toBe(false);
  expect(all.attributes("disabled")).toBeDefined();
  expect(start.mock.calls[0]![0]).toMatchObject({ locator: design.locator,
    previewRevision: (await ctx.api.listTestingAssets({ root: ctx.root, project: ctx.projectLocator })).context.revision });
  await consent.setValue(true);
  await all.trigger("click");
  cases.overrideDrafts.get(unit)!.text = "[";
  cases.overrideDrafts.get(unit)!.text = "{";
  await vi.waitFor(() => expect(design.inputSets[groupKey]).toMatchObject([
    { name: "first", status: "passed" }, { name: "second", status: "cancelled" },
  ]));
  expect(start).toHaveBeenCalledTimes(2);
  expect(start.mock.calls[1]![0].inputs).toEqual({ item: "first" });
  expect(consent.element.checked).toBe(false);
  expect(cases.overrideDrafts.get(unit)?.text).toBe("{");
  await consent.setValue(true);
  await all.trigger("click");
  cases.overrideDrafts.set(JSON.stringify([owner, ctx.caseId, "other"]), { text: "[", error: "invalid" });
  await vi.waitFor(() => expect(design.inputSets[groupKey]).toMatchObject([
    { name: "first", status: "passed" }, { name: "second", status: "passed" },
  ]));
  expect(start).toHaveBeenCalledTimes(4);
  expect(consent.element.checked).toBe(false);
  expect(all.attributes("disabled")).toBeDefined();
});

it("runs each remembered input once with its declared type and preserves the submitted definition",async()=>{
  const ctx=await mountDesigner();
  await createAndOpenWorkflow(ctx,"sets");
  ctx.design.update({...ctx.design.workflow!,inputs:{item:{required:true}},nodes:[{id:"step",kind:"noop"}]});
  await saveWorkflowFromUi(ctx);
  await setStatusFromUi(ctx,"wf-publish");
  const before=ctx.design.snapshot;
  const seen:unknown[]=[];
  const run=ctx.api.wfRun.bind(ctx.api);
  ctx.api.wfRun=async input=>{seen.push(input.inputs);return run(input);};
  const control=ctx.wrapper.get(".wf-run-input input");
  for(const value of ["hello","false"]){
    await control.setValue(value.slice(0,1));
    expect((ctx.wrapper.get(".wf-run-inputs").element as HTMLDetailsElement).open).toBe(true);
    await control.setValue(value);
    await ctx.wrapper.get('[data-testid="wf-set-name"]').setValue(value);
    await ctx.wrapper.get('[data-testid="wf-remember"]').trigger("click");
  }
  await control.setValue("{");
  await ctx.wrapper.findAll(".set-row")[1]!.get("button").trigger("click");
  expect((ctx.wrapper.get(".wf-run-input input").element as HTMLInputElement).value).toBe("false");
  await ctx.wrapper.get('[data-testid="wf-run-sets"]').trigger("click");
  await vi.waitFor(()=>expect(seen).toEqual([{item:"hello"},{item:false}]),{timeout:5000});
  await vi.waitFor(()=>expect(ctx.design.running).toBe(false));
  expect(ctx.design.snapshot).toBe(before);
  expect(ctx.design.dirty).toBe(false);
});

it.each(["environment", "unmount"] as const)("keeps the completed group's verdict and record after %s", async action => {
  const ctx = await mountDesigner();
  await createAndOpenWorkflow(ctx, "Groups");
  ctx.design.update({ ...ctx.design.workflow!, inputs: { item: { required: true } }, nodes: [{ id: "step", kind: "noop" }] });
  await saveWorkflowFromUi(ctx);
  await setStatusFromUi(ctx, "wf-publish");
  const key = JSON.stringify([ctx.design.root, ctx.design.locator]);
  ctx.design.inputSets[key] = ["alpha", "beta"].map(name => ({ name, values: { item: name } }));
  let finish!: () => void;
  const settled = new Promise<void>(resolve => { finish = resolve; });
  const original = ctx.api.wfRun.bind(ctx.api);
  const start = vi.spyOn(ctx.api, "wfRun").mockImplementation(async input => {
    const result = await original(input);
    await settled;
    return { ...result, archiveFile: "alpha.json" };
  });
  await nextTick();
  await ctx.wrapper.get('[data-testid="wf-run-sets"]').trigger("click");
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  if (action === "unmount") ctx.wrapper.unmount();
  else await ctx.wrapper.setProps({ projectEnvironment: { owner: "group", value: "changed",
    options: [{ key: "changed", name: "new environment" }], select() {} } });
  finish();
  await vi.waitFor(() => expect(ctx.design.inputSets[key]).toMatchObject([
    { name: "alpha", status: "passed", record: "alpha.json" }, { name: "beta", status: "cancelled" },
  ]));
  expect(start).toHaveBeenCalledOnce();
  if (action === "environment") {
    await ctx.wrapper.get(".set-row .wf-action").trigger("click");
    expect(ctx.wrapper.emitted("open-run-record")?.[0]?.[0]).toMatchObject({ id: "alpha.json" });
  }
});
