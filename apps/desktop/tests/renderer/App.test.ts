// @vitest-environment jsdom
// 注：App 是组合根——内部经 api/index.ts 单例（vitest 无 preload → 回退内存替身）
// 一次装配全部 store；i18n 必须装 bridge 单例（TopBar→ThemeLanguageToggle 的
// useLocale 读同一实例，装其它实例会导致语言切换与文案不一致）。
// 宽审查 I1：本文件在模块求值期把 window.apicc 换成「已 seed、nodeCreate 恒拒绝」的
// 内存替身——api/index.ts 是惰性求值（首次 import App 时读 window.apicc），因此注入
// 必须先于组件树的首次加载，故 App 以动态 import 方式在 mountApp 内引入。
// antd 迁移后的选择器适配（task-2 步骤 2）：
// 1. a-modal（ConfirmDialog）恒经传送门渲染到 document.body，对话框内元素用
//    body 作用域包装器查询（expectBody/bodyHas）。
// 2. 其余 data-testid 触发元素（含 a-tabs #tab slot 的页签 span、a-alert 的
//    app-error-close）仍在组件 DOM 内，照旧 wrapper.find。
// TopBar 现代化（计划 2C 任务 2）适配：3. a-dropdown（语言切换）展开的菜单同样
//    传送门渲染到 body，菜单项用 langOption（data-locale）查询。
import { describe, expect, it, beforeAll, afterAll, afterEach, onTestFinished, vi } from "vitest";
import { openSchema } from "./components/schemaActions.js";
import { createStressRunInvoker } from "../../src/shared/types.js";
import { LocalWorkspaceError } from "../../src/shared/workspace-refresh.js";
import { readContainerValue } from "../../src/shared/containerSettings.js";
import { stressV2Report } from "../helpers/stressV2.js";
import { Button as AButton } from "ant-design-vue";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper, type VueWrapper } from "@vue/test-utils";
import { initI18n } from "../../src/renderer/src/i18n/bridge";
import { savePreference } from "../../src/renderer/src/theme.js";
import { createMemoryApi } from "../../src/renderer/src/api/memory.js";
import HomeView from "../../src/renderer/src/components/HomeView.vue";
import DebugHistory from "../../src/renderer/src/components/DebugHistory.vue";
import ProjectTabs from "../../src/renderer/src/components/ProjectTabs.vue";
import RequestTabs from "../../src/renderer/src/components/RequestTabs.vue";
import TopBar from "../../src/renderer/src/components/TopBar.vue";
import WfDesigner from "../../src/renderer/src/components/WfDesigner.vue";
import CasePanel from "../../src/renderer/src/components/CasePanel.vue";
import EnvPanel from "../../src/renderer/src/components/EnvPanel.vue";
import RequestEditor from "../../src/renderer/src/components/RequestEditor.vue";
import EffectiveSettings from "../../src/renderer/src/components/EffectiveSettings.vue";
import OAuthManager from "../../src/renderer/src/components/OAuthManager.vue";
import SideTree from "../../src/renderer/src/components/SideTree.vue";
import { directoryEntries } from "../../src/renderer/src/directoryTools.js";
import ImportWizard from "../../src/renderer/src/components/ImportWizard.vue";
import MockPanel from "../../src/renderer/src/components/MockPanel.vue";
import StressPanel from "../../src/renderer/src/components/StressPanel.vue";
import RunView from "../../src/renderer/src/components/RunView.vue";
import TestView from "../../src/renderer/src/components/TestView.vue";
import AiSuggestionsDrawer from '../../src/renderer/src/components/AiSuggestionsDrawer.vue';
import { createAiBusinessFixture } from './fixtures/aiBusiness.js';
import OnlineLoginDialog from '../../src/renderer/src/components/OnlineLoginDialog.vue';
import OnlineProjectAssets from '../../src/renderer/src/components/online/OnlineProjectAssets.vue';
import ProjectRevisions from '../../src/renderer/src/components/ProjectRevisions.vue';
import SyncPanel from '../../src/renderer/src/components/sync/SyncPanel.vue';
import { candidateView as syncCandidate, source as syncSource, receipt as syncReceipt } from "./components/sync/fixtures.js";
import { defaultSyncPolicyValues } from "@apitern/core/sync/shared";
import CollaborationPanel from '../../src/renderer/src/components/online/CollaborationPanel.vue';
import { port as collaborationPort, server as serverPreview, publication as publishedItem } from './components/collaboration-fixtures.js';
import { useDebugHistoryStore } from '../../src/renderer/src/stores/debugHistory.js';
import { useDebugStore } from '../../src/renderer/src/stores/debug.js';
import { useEditorStore } from '../../src/renderer/src/stores/editor.js';
import { caseUnit } from '../../src/renderer/src/stores/editorDiskRefresh.js';
import { useCaseJsonDrafts } from '../../src/renderer/src/stores/caseJsonDrafts.js';
import { editBodyKind, hasAlternateBody } from '../../src/renderer/src/lib/requestBody.js';
import { switchProtocolDraft } from '../../src/renderer/src/stores/assetDrafts.js';
import { debugHistory as collaborationDebugFixture, runReport as collaborationRunFixture } from '../../../../packages/core/tests/collaboration/fixtures.js';
import { workspaceFixture } from '../../../../packages/core/tests/helpers/contractFixtures.js';
import { ApiAssetSchema, ContractProjectSchema, ContractWorkspaceSchema, DebugHistoryRecordSchema, StressPlanSchema } from '@apitern/core/schema';
import { scheduleOptions, scheduleView } from '../helpers/scheduling.js';
import { defaultPolicyConfig, NotificationPageSchema, ScheduleHistoryPageSchema } from '@apitern/execution/contract';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { holdRealReportDigest } from '../helpers/realReportDigest.js';
import { onlineTreeToDto } from '../../src/main/online/session.js';
import type { useWorkspaceStore } from "../../src/renderer/src/stores/workspace.js";
import type { createTabsStore } from "../../src/renderer/src/stores/tabs.js";
import type { createRequestTabsStore, RequestTab } from "../../src/renderer/src/stores/requestTabs.js";
import type { useTreeStore } from "../../src/renderer/src/stores/tree.js";
import type { useWorkflowDesignStore } from "../../src/renderer/src/stores/workflowDesign.js";
import type { useWfListStore } from "../../src/renderer/src/stores/wfList.js";
import type { useEnvsStore } from "../../src/renderer/src/stores/envs.js";
import { useModuleMemoryStore } from "../../src/renderer/src/stores/moduleMemory.js";
import type { createTestingStore } from "../../src/renderer/src/stores/testing.js";
import type { WfBindIndex } from "../../src/renderer/src/wf/wfBindings.js";
import type { ApiParentLocator, ProjectLocator } from "../../src/shared/locations.js";
import type { ApiccApi, ImportPreviewResult } from "../../src/shared/types.js";
import type { LocalProjectTreeNodeDTO, LocalTreeNodeDTO } from "../../src/shared/tree-dto.js";
import { localTreeNodeKey } from "../../src/shared/tree-dto.js";
import { encodeContractProjectFiles, fileStorage, type DebugInvocation, type StressReport } from "@apitern/core";

const failingApi = createMemoryApi();
failingApi.seedWorkspace();
// 审查 I2 回归需要真实 nodeCreate（项目内新增接口后断言 bindIndex 重建）：
// 先留存原实现再换成恒拒绝替身，I2 用例内换回、结束时还原。
const realNodeCreate = failingApi.nodeCreate.bind(failingApi);
failingApi.nodeCreate = async () => { throw new Error("接口创建失败（测试注入）"); };
window.apicc = failingApi;

function projectByLabel(tree: LocalTreeNodeDTO, label: string): LocalProjectTreeNodeDTO {
  if (tree.kind !== "root") throw new Error("Expected local root tree");
  for (const group of tree.children) {
    if (group.kind !== "group") continue;
    const project = group.children.find((node) => node.kind === "project" && node.label === label);
    if (project?.kind === "project") return project;
  }
  throw new Error(`Project not found: ${label}`);
}

const jsdomComputedStyle = window.getComputedStyle;
beforeAll(() => {
  // Antd measures modal scrollbars via a pseudo-element. jsdom has no pseudo-element
  // layout; use the element's real computed style for that measurement only.
  window.getComputedStyle = (element) => jsdomComputedStyle.call(window, element);
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false, media: query,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    }),
  });
  // jsdom 未实现 ResizeObserver/DOMMatrixReadOnly：M2-B 侧树工作流入口用例点击节点后
  // 渲染设计器画布（vue-flow 依赖二者），与 wfDesigner.test.ts 同款 stub。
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
afterAll(() => { window.getComputedStyle = jsdomComputedStyle; });

// a-modal 传送门内容随组件卸载移除：每条用例后自动卸载，防止跨用例 body 残留。
enableAutoUnmount(afterEach);

/** body 作用域查询：a-modal（ConfirmDialog）传送门渲染在 document.body（见文件头说明）。 */
function bodyFind(testid: string): DOMWrapper<Element> | null {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  return el ? new DOMWrapper(el) : null;
}

function expectBody(testid: string): DOMWrapper<Element> {
  const w = bodyFind(testid);
  if (!w) throw new Error(`document.body 中找不到 [data-testid="${testid}"]（Modal 传送门未渲染？）`);
  return w;
}

function chooseAppSelect(wrapper: VueWrapper, testid: string, value: string): void {
  const select = wrapper.findAllComponents({ name: "ASelect" }).find((item) => item.attributes("data-testid") === testid);
  if (!select) throw new Error(`ASelect 未找到: ${testid}`);
  select.vm.$emit("update:value", value);
}

/** 语言下拉菜单项（a-dropdown 传送门渲染在 document.body，菜单项带 data-locale）。 */
function langOption(locale: string): DOMWrapper<Element> {
  const el = document.body.querySelector(`[data-locale="${locale}"]`);
  if (!el) throw new Error(`document.body 中找不到 [data-locale="${locale}"]（语言下拉未展开？）`);
  return new DOMWrapper(el);
}

/** 动态 import App：保证上方 window.apicc 注入先于 api/index.ts 的模块求值。 */
async function mountApp(attachTo?: HTMLElement, stubs?: Record<string, boolean>) {
  // M11 启动恢复会读持久化键——测试间清理保证互不影响。
  // 计划 C 任务 5：apicc.lastWorkspace 单槽退役，不再读写也无须清理；签表键 apicc.projectTabs
  // 为启动恢复的数据源（恢复用例自行播种后由 mountApp 清理隔离）。
  for (const k of ["apicc.lastApi", "apicc.tree.expanded", "apicc.moduleMemory", "apicc.projectTabs"]) localStorage.removeItem(k);
  const { default: App } = await import("../../src/renderer/src/App.vue");
  const wrapper = mount(App, { attachTo, global: { plugins: [initI18n().i18n], components: { AButton }, stubs } });
  await flushPromises();
  return wrapper;
}

/** Real contract-file inventory so App activation and the empty-state picker share the actual online editor path. */
async function mountOnlineRequestApp(withStress = false, parameterId?: string, destinationId?: string, caseFolder?: string,
  initialBody: Extract<import("@apitern/core").ApiRequest, { protocol: "http" }>["body"] = { kind: "none" }) {
  const names = ['onlineLogin', 'onlineWorkspaceList', 'onlineWorkspaceOpen', 'onlineWorkspaceActivate', 'onlineTreeView', 'onlineExecution'] as const;
  const originals = new Map(names.map(name => [name, failingApi[name]]));
  const rememberedDirectory = localStorage.getItem('apicc.onlineDirectory');
  localStorage.removeItem('apicc.onlineDirectory');
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const collection = project.collections[0]!;
  const first = collection.apis[0]!;
  first.contract.metadata.name = 'First request';
  first.contract.request = { protocol: 'http', method: 'GET', baseUrl: '', path: '/first', pathParams: [], query: [], headers: [], cookies: [], auth: { kind: 'none' }, body: initialBody };
  first.contract.responses = []; first.cases = [];
  const second = structuredClone(first);
  second.contract.id = '00000000-0000-4000-8000-000000000030';
  second.contract.metadata.name = 'Second request';
  collection.apis = [first, second]; collection.folders = [];
  if (caseFolder) {
    first.cases.push({id:"linked", name:"Slow linked case", scope:"base", parameters:{}, assertions:[],
      preOperations:[], postOperations:[], extractors:[], tags:[]});
    collection.apis = [second];
    collection.folders = [{id:caseFolder, name:"Case folder", apis:[first], folders:[], preOperations:[], postOperations:[]}];
  }
  if (destinationId) project.collections.push({ id: destinationId, name: "Destination", variables: {},
    folders: [], apis: [], preOperations: [], postOperations: [] });
  project.models = []; project.components = []; project.workflows = [];
  if (parameterId) project.components.push({
    formatVersion:1, id:parameterId, kind:"parameter", name:"Imported tag", description:"",
    definition:{ location:"query", name:"tag", schema:{ kind:"scalar", type:"string" }, required:true, description:"" },
  });
  if (withStress) {
    const workflowId = '00000000-0000-4000-8000-000000000091';
    project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: workflowId, name:'Scenario',status:'enabled',nodes:[{id:'noop',kind:'noop'}],edges:[] }];
    project.stressPlans = [{formatVersion:1,id:'saved',name:'Saved',updatedAt:1,plan:StressPlanSchema.parse({formatVersion:1,
      target:{kind:'workflow',workflowId},load:{kind:'constant-vus',vus:1},termination:{maxIterations:1}})}];
  }
  const scope = { workspaceId: '11', groupId: '22', projectId: '33' };
  const files = [...encodeContractProjectFiles(project).files].map(([path, content]) => ({ path, content, version: '1', hash: 'a'.repeat(64), size: Buffer.byteLength(content) }));
  const projects = [{ id: scope.projectId, groupId: scope.groupId, name: project.name, myRole: 'EDITOR' as const }];
  const view = { workspaceId: scope.workspaceId, name: 'Online request fixture', myRole: 'OWNER' as const, projects,
    tree: onlineTreeToDto({ workspaceId: scope.workspaceId, rootVersion: 1, files: files.map(file => ({ ...file, path: `${scope.projectId}/${file.path}`, version: 1 })), projects }, 'Online request fixture') };
  failingApi.onlineLogin = async () => ({ expiresAt: '2099-01-01T00:00:00Z', user: { id: '7', username: 'alice', displayName: 'Member' } });
  failingApi.onlineWorkspaceList = async () => [{ id: scope.workspaceId, name: view.name, myRole: 'OWNER', createdAt: '2026-11-01T00:00:00Z' }];
  failingApi.onlineWorkspaceOpen = async () => view;
  failingApi.onlineWorkspaceActivate = async () => {};
  failingApi.onlineTreeView = async () => view;
  failingApi.onlineExecution = async input => {
    if (input.operation === 'assets') return { project, problems: [], assets: { ...scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files } };
    if (input.operation === 'agents') return { defaultAgentId: null, canManageScripts: false, policy: structuredClone(defaultPolicyConfig), policyVersion: '1', agents: [] };
    if (input.operation === 'materials') return { credentials: [], attachments: [] };
    if (input.operation === 'list') return [];
    throw new Error('Unexpected online request fixture write');
  };
  const restore = () => {
    for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) });
    if (rememberedDirectory === null) localStorage.removeItem('apicc.onlineDirectory');
    else localStorage.setItem('apicc.onlineDirectory', rememberedDirectory);
  };
  const wrapper = await mountApp();
  try {
    const online = wrapper.findComponent(OnlineLoginDialog).props('online');
    online.addProfile('http://127.0.0.1:8080', view.name);
    await online.login('alice', 'password8'); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
    const tabs = wrapper.findComponent(ProjectTabs).props('tabs');
    await tabs.openProjectTab({ kind: 'online', workspaceId: scope.workspaceId, name: view.name }, projects[0]!);
    const path = (id: string) => `${scope.projectId}/collections/${collection.id}${caseFolder && id === first.contract.id ? "/folders/" + caseFolder : ""}/apis/${id}/api.yaml`;
    await vi.waitFor(() => expect(wrapper.find('[data-testid="online-api-editor"]').exists()).toBe(true));
    if (caseFolder) {
      const selector = '[data-testid="tree-container-row"] .row-title[title="Case folder"]';
      await vi.waitFor(() => expect(wrapper.find(selector).exists()).toBe(true));
      const toggle = wrapper.findAll('[data-testid="tree-container-row"]').find(row => row.find(selector).exists())!
        .get('[data-testid="tree-group-toggle"]');
      if (toggle.attributes("aria-expanded") === "false") await toggle.trigger("click");
      await wrapper.get('[data-testid="tree-api"][title="First request"]').trigger("click");
      await vi.waitFor(() => expect(online.editorPath).toBe(path(first.contract.id)));
    }
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="tree-api"]')).toHaveLength(2));
    return { wrapper, online, tabs, firstPath: path(first.contract.id), secondPath: path(second.contract.id), dispose: () => { wrapper.unmount(); restore(); } };
  } catch (error) { wrapper.unmount(); restore(); throw error; }
}

/** 打开本地目录（M11：主页入口 → topbar-home → Open Directory → 成签 → 切接口模块）。
 * wsOpen 走真实磁盘 IO（替身重载），高负载下单次 flushPromises 可能早于 open 完成——
 * 轮询等待 tree 就绪（上限 ~2s）后再切接口模块，消除时序边缘。
 * 计划 C 任务 5：项目卡片点开走成签链路（openProjectTab → activateTab 编排）——
 * 轮询等待首个项目签出现后再等树节点。 */
async function expandAllCollapsedTreeContainers(wrapper: VueWrapper): Promise<void> {
  while (true) {
    const collapsed = wrapper
      .findAll('[data-testid="tree-group-toggle"]')
      .find((toggle) => toggle.text().trim() === "▸");
    if (!collapsed) return;
    await collapsed.trigger("click");
  }
}

/** Create an API through the current container More menu, matching the visible SideTree path. */
async function openNewApiFromContainer(wrapper: VueWrapper, label: string): Promise<void> {
  if (!wrapper.get('[data-testid="sidebar-api"]').isVisible()) {
    await wrapper.get('[data-testid="rail-api"]').trigger("click");
    const directory = wrapper.find('[data-testid="rail-directory"]');
    if (directory.exists() && !wrapper.get('[data-testid="sidebar-api"]').isVisible()) await directory.trigger("click");
  }
  expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(true);
  const row = wrapper.findAll(".node").find((candidate) =>
    candidate.find(".label").exists() && candidate.find(".label").text() === label);
  if (!row) throw new Error(`Expected the ${label} container row to be rendered`);
  await row.get('[data-testid="tree-more"]').trigger("click");
  await expectBody("new-api").trigger("click");
  await vi.waitFor(() => expect(wrapper.find('[data-testid="editor-full-url"]').exists()).toBe(true));
}

async function submitNewApiDraft(wrapper: VueWrapper, name: string) {
  await wrapper.get('[data-testid="editor-full-url"]').setValue("https://example.test/directory-draft");
  await wrapper.get('[data-testid="save-free-btn"]').trigger("click");
  await expectBody("free-save-name").setValue(name);
  await expectBody("free-save-submit").trigger("click");
}

// Wait for the real write before polling for the UI change. File I/O can outlive the
// DOM polling window, especially while another worker is writing the same fixture.
async function saveNewDirectoryApi(wrapper: VueWrapper, name: string) {
  return waitForDraftCreation(() => submitNewApiDraft(wrapper, name));
}

async function waitForDraftCreation(submit: () => Promise<void>) {
  const create = vi.spyOn(failingApi, "apiCreateFromRequestDraft");
  try {
    await submit();
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    return await create.mock.results[0]!.value;
  } finally { create.mockRestore(); }
}

async function openProjectTool(wrapper: VueWrapper, item: string) {
  await wrapper.get('[data-testid="project-tools"]').trigger("click");
  await expectBody(item).trigger("click");
  await flushPromises();
}

async function openDirectoryImport(wrapper: VueWrapper) {
  await wrapper.get('[data-testid="directory-create"]').trigger("click");
  await expectBody("directory-import-interfaces").trigger("click");
  await flushPromises();
}

/** Open the real workspace, await its store action, then open the named seed project tab. */
async function openLocalDir(wrapper: VueWrapper) {
  await wrapper.find('[data-testid="topbar-home"]').trigger("click");
  const home = wrapper.findComponent(HomeView);
  if (!home.exists()) throw new Error("HomeView was not mounted after navigating home");
  const workspace = home.props("workspace") as ReturnType<typeof useWorkspaceStore>;
  const originalOpen = workspace.open.bind(workspace);
  let openTask: ReturnType<typeof originalOpen> | null = null;
  workspace.open = (...args) => {
    openTask = originalOpen(...args);
    return openTask;
  };
  const resolveRoot = vi.spyOn(workspace, "resolveRoot");
  try {
    const workspaceMenu = home.find('[data-testid="home-workspace-more"]');
    if (workspaceMenu.exists()) {
      await workspaceMenu.trigger("click");
      await expectBody("home-open-dir").trigger("click");
    } else {
      await home.get('[data-testid="home-open-dir"]').trigger("click");
    }
    // The memory API waits for fixture seeding before opening a directory.
    await vi.waitFor(() => expect(resolveRoot).toHaveBeenCalled());
    await resolveRoot.mock.results[0]!.value;
    await vi.waitFor(() => expect(openTask).not.toBeNull());
    await openTask;
  } finally {
    resolveRoot.mockRestore();
    workspace.open = originalOpen;
  }
  await flushPromises();
  const projectCard = wrapper
    .findAll('[data-testid^="project-card-"]')
    .find((card) => card.text().includes("示例项目"));
  if (!projectCard) throw new Error("The seeded 示例项目 card is unavailable after workspace.open");
  const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
  const originalOpenProjectTab = tabs.openProjectTab.bind(tabs);
  let openTabTask: ReturnType<typeof originalOpenProjectTab> | null = null;
  tabs.openProjectTab = (...args) => {
    openTabTask = originalOpenProjectTab(...args);
    return openTabTask;
  };
  try {
    await projectCard.trigger("click");
    if (!openTabTask) throw new Error("Opening the seeded project did not invoke tabs.openProjectTab");
    await openTabTask;
  } finally {
    tabs.openProjectTab = originalOpenProjectTab;
  }
  await flushPromises();
  await expandAllCollapsedTreeContainers(wrapper);
}

function captureWorkflowLoad(workflowDesign: ReturnType<typeof useWorkflowDesignStore>) {
  const original = workflowDesign.visit.bind(workflowDesign);
  let pending: ReturnType<typeof original> | null = null;
  workflowDesign.visit = (...args) => {
    pending = original(...args);
    return pending;
  };
  return {
    called(): boolean {
      return pending !== null;
    },
    async settle(): Promise<void> {
      if (!pending) throw new Error("Tree selection did not invoke the real workflowDesign.visit action");
      await pending;
      await flushPromises();
    },
    restore(): void {
      workflowDesign.visit = original;
    },
  };
}

async function clickApiAndWait(wrapper: VueWrapper): Promise<void> {
  const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
  const original = editor.load.bind(editor);
  let pending: ReturnType<typeof original> | null = null;
  editor.load = (locator) => {
    pending = original(locator);
    return pending;
  };
  try {
    await wrapper.find('[data-testid="tree-api"]').trigger("click");
    if (!pending) throw new Error("Selecting the visible API did not invoke the real editor.load action");
    await pending;
    await flushPromises();
  } finally {
    editor.load = original;
  }
}

async function openWorkflowDesigner(wrapper: VueWrapper): Promise<ReturnType<typeof useWorkflowDesignStore>> {
  // WfDesigner is the workflow rail view, not the API module's design subview.
  // Select an API first so the workflow rail is enabled, then wait for the real view to mount.
  await clickApiAndWait(wrapper);
  await wrapper.find('[data-testid="rail-wf"]').trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(WfDesigner).exists()).toBe(true));
  return wrapper.findComponent(WfDesigner).props("workflowDesign") as ReturnType<typeof useWorkflowDesignStore>;
}

describe("App 布局（M8 模块化：rail + 树面板 + 内容区）", () => {
  it('T12 opens the one synchronization entry for the selected local project and clears it on home', async () => {
    const wrapper = await mountApp(); await openLocalDir(wrapper); await clickApiAndWait(wrapper);
    await wrapper.get('[data-testid="project-tools"]').trigger("click");
    expect(document.body.querySelectorAll('[data-testid="sync-entry"]')).toHaveLength(1);
    await expectBody("sync-entry").trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="sync-panel"]').text()).toContain('当前电脑');
    await wrapper.get('[data-testid="topbar-home"]').trigger('click'); await flushPromises(); expect(wrapper.find('[data-testid="sync-panel"]').exists()).toBe(false);
  });

  it("refreshes the open local API and case after a sync receipt without losing an independent edit", async () => {
    const transport = failingApi.synchronization;
    onTestFinished(() => { failingApi.synchronization = transport; });
    const candidate = syncCandidate();
    let commit: () => Promise<void>;
    failingApi.synchronization = async input => {
      if (input.operation === "sources") return [syncSource];
      if (input.operation === "settings") return { maxRedirects: 5, policy: defaultSyncPolicyValues, git: "missing", ssh: "missing" };
      if (input.operation === "check") return candidate;
      if (input.operation === "apply") {
        await commit();
        const result = syncReceipt(input.intentId);
        result.projectId = result.afterStamp.projectId = candidate.candidate.stamp.projectId;
        return result;
      }
      return [];
    };
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const editor = wrapper.getComponent(RequestEditor).props("editor");
    const locator = editor.locator!;
    const original = await failingApi.apiGet(locator);
    try {
      const request = editor.api!.contract.request;
      if (request.protocol !== "http") throw Error("Expected HTTP");
      request.method = "POST";
      request.body = { kind: "json", content: "4", schema: { kind: "scalar", type: "integer", maximum: 100 } };
      const generated = editor.api!.cases[0]!;
      generated.name = "原上界";
      generated.tags = ["OpenAPI", "maximum"];
      generated.requestOverride = { ...request, body: { kind: "json", content: "100" } };
      editor.api!.cases.push({ ...generated, id: crypto.randomUUID(), name: "手写上界", tags: [] });
      await editor.save();
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await flushPromises();
      const input = async () => {
        await wrapper.findAll(".case-choice").find(row => row.text().includes("原上界"))!.trigger("click");
        await wrapper.get('[data-testid="custom-body"]').trigger("click");
        return wrapper.get<HTMLTextAreaElement>('[data-testid="case-request-fields"] textarea').element.value;
      };
      expect(await input()).toBe("100");
      editor.api!.cases[1]!.name = "手写草稿";
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await flushPromises();
      // The synchronization host updates the main process session before
      // delivering a receipt. Keep the renderer and its real disk refresh active.
      candidate.candidate.stamp.projectId = locator.projectId;
      commit = async () => {
        const { api, sourceApiRevision } = await failingApi.apiGet(locator);
        if (api.contract.request.protocol !== "http") throw Error("Expected HTTP");
        api.contract.request.body = { kind: "json", content: "4", schema: { kind: "scalar", type: "integer", maximum: 50 } };
        api.cases[0]!.requestOverride = { ...api.contract.request, body: { kind: "json", content: "51" } };
        api.cases[0]!.tags = ["OpenAPI", "above"];
        await failingApi.apiSave(locator, api, sourceApiRevision);
      };
      await openProjectTool(wrapper, "sync-entry");
      const store = wrapper.getComponent(SyncPanel).props("store");
      await store.check();
      store.decide({ changeId: candidate.candidate.changes[0]!.changeId, decision: "take-source" });
      await store.apply();
      expect(store.receipt?.status, store.error).toBe("committed");
      expect(store.refreshError).toBe("");
      await wrapper.get(".sync-workbench").trigger("keydown", { key: "Escape" });
      const saved = await failingApi.apiGet(locator);
      expect(saved.api.cases[0]!.requestOverride).toMatchObject({ body: { content: "51" } });
      expect(saved.api.cases[1]!.name).toBe("手写上界");
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await flushPromises();
      expect(await input()).toBe("51");
      expect(editor.api!.contract.request).toMatchObject({ body: { schema: { maximum: 50 } } });
      expect(editor.api!.cases[1]!.name).toBe("手写草稿");
      expect(editor.dirty).toBe(true);
      expect(editor.sessions[editor.activeKey!]!.sourceApiRevision).toBe(saved.sourceApiRevision);
    } finally {
      wrapper.unmount();
      await failingApi.apiSave(locator, original.api, (await failingApi.apiGet(locator)).sourceApiRevision);
    }
  });

  it("计划库范围位于本地版本历史，切换不写入项目", async () => {
    const wrapper = await mountApp(document.body);
    try {
      await openLocalDir(wrapper);
      await openProjectTool(wrapper, "project-revisions-entry");
      await vi.waitFor(() => expect(expectBody("plan-revisions-entry").attributes("disabled")).toBeUndefined());
      await expectBody("plan-revisions-entry").trigger("click");
      await vi.waitFor(() => expect(expectBody("plan-revisions-entry").attributes("aria-pressed")).toBe("true"));
      await expectBody("project-revisions-scope").trigger("click");
      await vi.waitFor(() => expect(expectBody("project-revisions-scope").attributes("aria-pressed")).toBe("true"));
    } finally { wrapper.unmount(); }
  });

  it("keeps a hidden local source draft with its own project across Home and restores the selected edit", async () => {
    const wrapper=await mountApp(document.body);
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const tabs=wrapper.getComponent(ProjectTabs).props("tabs");
    const tabId=tabs.activeTabId!;
    await openProjectTool(wrapper,"sync-entry");
    await wrapper.get("#sync-sources .sync-card-actions button").trigger("click");
    const input=wrapper.get('[data-testid="sync-project-network"]').element.parentElement!.querySelector("input")!;
    input.value="private-link";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    await flushPromises();
    await wrapper.get(".sync-workbench").trigger("keydown",{key:"Escape"});
    await wrapper.get('[data-testid="topbar-home"]').trigger("click");
    await flushPromises();
    expect(tabs.projectHasDrafts(tabId)).toBe(true);
    await tabs.activateTab(tabId);
    await flushPromises();
    await wrapper.get('[data-testid="nav-dirty"]').trigger("click");
    await flushPromises();
    await vi.waitFor(()=>expect(expectBody("nav-drafts").text()).toContain("规范同步"));
    await expectBody("nav-drafts").findAll("button.name").find(item=>item.text().includes("规范同步"))!.trigger("click");
    await flushPromises();
    await vi.waitFor(()=>expect(wrapper.get('[data-testid="sync-project-network"]').element.parentElement!.querySelector("input")!.value).toBe("private-link"));
  });

  it("R7 项目工具固定侧栏，A 到 B 时同步面板关闭并清旧作用域", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const root = await failingApi.treeGet();
    const group = root.children?.find((node) => node.kind === "group");
    if (!group || group.kind !== "group") throw new Error("Expected a workspace group");
    const second = await realNodeCreate({ kind: "project", parent: group.locator, name: "R7 同步 B" });
    if (second.kind !== "project") throw new Error("Expected the second project");
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    try {
      await workspace.refresh();
      const tools = () => wrapper.get('[data-testid="project-tools"]');
      expect(wrapper.get('[data-testid="module-rail"]').find('[data-testid="project-tools"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="sidebar-api"]').get('[data-testid="directory-assets"]').text()).toBe('模型与组件');
      await tools().trigger("click");
      expect(Array.from(document.querySelectorAll('[data-menu-owner="project-tools"] button'), el => el.getAttribute("data-testid"))).toEqual([
        "project-assets-entry", "project-mock-entry", "project-network-entry", "sync-entry", "project-revisions-entry", "project-proposals-entry",
      ]);
      await expectBody("project-mock-entry").trigger("keydown", {key:"Escape"});
      await openProjectTool(wrapper, "sync-entry");
      expect(wrapper.find('[data-testid="sync-panel"]').exists()).toBe(true);
      await tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: second.locator, name: second.label });
      await flushPromises();
      expect(wrapper.find('[data-testid="sync-panel"]').exists()).toBe(false);
      expect(wrapper.findAll('[data-testid="project-tools"]')).toHaveLength(1);
      vi.stubGlobal("innerWidth", 640);
      window.dispatchEvent(new Event("resize"));
      await flushPromises();
      expect(wrapper.get('[data-testid="module-rail"]').find('[data-testid="project-tools"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(false);
      await wrapper.get('[data-testid="rail-directory"]').trigger("click");
      await flushPromises();
      expect(wrapper.get('[data-testid="rail-directory"]').attributes("aria-expanded")).toBe("true");
      expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(true);
      await wrapper.get('[data-testid="tree-search"]').setValue("remember me");
      await wrapper.get('[data-testid="directory-create"]').trigger("click");
      const staleCreate = expectBody("new-collection");
      await wrapper.get('[data-testid="rail-directory"]').trigger("click");
      await flushPromises();
      expect(bodyFind("new-collection")).toBeNull();
      await staleCreate.trigger("click");
      expect(bodyFind("dialog-input")).toBeNull();
      await wrapper.get('[data-testid="rail-directory"]').trigger("click");
      await wrapper.get('[data-testid="sidebar-api"]').trigger("keydown", { key: "Escape" });
      expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(false);
      await wrapper.get('[data-testid="rail-directory"]').trigger("click");
      expect((wrapper.get('[data-testid="tree-search"]').element as HTMLInputElement).value).toBe("remember me");
      await tools().trigger("click");
      await expectBody("sync-entry").trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="sync-panel"]').exists()).toBe(true);
      await wrapper.get(".sync-workbench").trigger("keydown", { key: "Escape" });
      expect(wrapper.find('[data-testid="sync-panel"]').exists()).toBe(false);
      expect(document.activeElement).toBe(tools().element);
    } finally {
      vi.unstubAllGlobals();
      await failingApi.nodeDelete({ kind: "project", locator: second.locator });
    }
  });

  it("R7 后续 项目工具在空请求区可用，模型按稳定 ID 定位并恢复到请求原位置", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const model = await failingApi.modelCreate(project.locator, { name: "工具模型", description: "", schema: { kind: "scalar", type: "string" } });
    const component = await failingApi.componentCreate(project.locator, {
      kind: "parameter", name: "工具组件", description: "",
      definition: { location: "query", name: "fromTool", schema: { kind: "scalar", type: "string" }, required: false, description: "" },
    });
    try {
      expect(wrapper.find('[data-testid="request-editor"]').exists()).toBe(false);
      await openProjectTool(wrapper, "project-assets-entry");
      await vi.waitFor(() => expect(expectBody("project-tool-title").text()).toContain("示例项目"));
      expect(document.activeElement?.closest('[role="dialog"]')).toBe(expectBody("project-tool-title").element.closest('[role="dialog"]'));
      expect(expectBody("assets-panel").element.tagName).toBe("SECTION");
      expect(expectBody(`asset-model-select-${model.id}`).text()).toBe("工具模型");
      await expectBody(`asset-component-select-parameter-${component.id}`).trigger("click");
      const rawDraft = JSON.stringify({ ...component, name: "待保存组件" }, null, 2);
      await expectBody("asset-component-definition").setValue(rawDraft);
      await new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!).find(".ant-modal-close").trigger("click");
      await flushPromises();
      await openProjectTool(wrapper, "project-assets-entry");
      expect((expectBody("asset-component-definition").element as HTMLTextAreaElement).value).toBe(rawDraft);
      await new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!).find(".ant-modal-close").trigger("click");
      await flushPromises();

      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor");
      const request = editor.api!.contract.request;
      if (request.protocol !== "http") throw new Error("Expected HTTP fixture");
      request.body = { kind: "json", content: '{"edited":true}', schema: { kind: "array", items: { kind: "modelRef", modelId: model.id } } };
      await wrapper.get('[data-testid="tab-body"]').trigger("click");
      await wrapper.get('[data-testid="body-structure"]').trigger("click");
      expect(wrapper.get('[data-testid="schema-view-model"]').isVisible()).toBe(true);
      await flushPromises();
      const scroll = wrapper.get<HTMLElement>('[data-testid="request-editor-scroll"]');
      scroll.element.scrollTop = 61;
      await scroll.trigger("scroll");
      const shortcut = wrapper.get<HTMLElement>('[data-testid="schema-view-model"]');
      shortcut.element.focus();
      await shortcut.trigger("click");
      await flushPromises();
      expect(expectBody(`asset-model-select-${model.id}`).attributes("aria-pressed")).toBe("true");
      await new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!).find(".ant-modal-close").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(shortcut.element);
      expect(wrapper.get('[data-testid="request-editor-scroll"]').element).toBe(scroll.element);
      expect(scroll.element.scrollTop).toBe(61);
      expect(request.body.content).toBe('{"edited":true}');
      request.body.schema = { kind: "modelRef", modelId: "missing-model" };
      await flushPromises();
      await wrapper.get('[data-testid="schema-view-model"]').trigger("click");
      await flushPromises();
      expect(expectBody("project-asset-target-missing").text()).toBeTruthy();
      await new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!).find(".ant-modal-close").trigger("click");
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.source.kind).toBe("free"));
      const free = editor.activeFreeSession;
      if (!free || free.request.protocol !== "http") throw new Error("Expected a free HTTP draft");
      free.request.body = { kind: "json", content: "{}", schema: { kind: "modelRef", modelId: model.id } };
      await vi.waitFor(() => expect(wrapper.find('[data-testid="tab-body"]').exists()).toBe(true));
      await wrapper.get('[data-testid="tab-body"]').trigger("click");
      await wrapper.get('[data-testid="body-structure"]').trigger("click");
      expect(wrapper.get('[data-testid="schema-view-model"]').isVisible()).toBe(true);
      await wrapper.get('[data-testid="schema-view-model"]').trigger("click");
      await vi.waitFor(() => expect(expectBody(`asset-model-select-${model.id}`).attributes("aria-pressed")).toBe("true"));
    } finally {
      await failingApi.nodeDelete({ kind: "model", locator: { ...project.locator, modelId: model.id } });
      await failingApi.nodeDelete({ kind: "component", locator: { ...project.locator, componentKind: "parameter", componentId: component.id } });
    }
  });

  it("R7 后续 认证签显示共享凭据引用，按稳定组件 ID 定位且回焦", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const ref = { id: "shared-auth-ref-for-view", policy: "test-auto" as const };
    const asset = await failingApi.componentCreate(project.locator, { kind: "auth", name: "共享认证 A", description: "", definition: { kind: "bearer", token: ref } });
    try {
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor");
      const request = editor.api!.contract.request;
      request.auth = { kind: "componentRef", componentId: asset.id, expectedKind: "auth" };
      await wrapper.get('[data-testid="tab-auth"]').trigger("click");
      expect(wrapper.get('[data-testid="request-shared-auth"]').text()).toContain("共享认证 A");
      expect(wrapper.get('[data-testid="request-shared-auth"]').text()).toContain("Bearer");
      expect(wrapper.get('[data-testid="request-auth-reference"]').text()).toContain(ref.id);
      await vi.waitFor(() => expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据未保存"));
      expect(wrapper.find('[data-testid="credential-value"]').exists()).toBe(false);
      expect(request.auth.kind).toBe("componentRef");
      const trigger = wrapper.get<HTMLElement>('[data-testid="auth-view-shared-component"]');
      trigger.element.focus();
      await trigger.trigger("click");
      await vi.waitFor(() => expect(expectBody(`asset-component-select-auth-${asset.id}`).attributes("aria-pressed")).toBe("true"));
      const modal = new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!);
      expect(modal.find('[data-testid="credential-editor"]').exists()).toBe(true);
      const token = "shared-fixture-value";
      let releaseSave!: () => void;
      const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
      const realPut = failingApi.credentialPut.bind(failingApi);
      const put = vi.spyOn(failingApi, "credentialPut").mockImplementationOnce(async (input) => { await saveGate; return realPut(input); });
      try {
        await vi.waitFor(() => expect(modal.get('[data-testid="credential-status"]').text()).toBe("凭据未保存"));
        await modal.get('[data-testid="credential-value"]').setValue(token);
        await modal.get('[data-testid="credential-save"]').trigger("click");
        expect(put).toHaveBeenCalledOnce();
        await modal.get(".ant-modal-close").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据未保存"));
      } finally { releaseSave(); put.mockRestore(); }
      await flushPromises();
      expect(document.activeElement).toBe(trigger.element);
      await vi.waitFor(() => expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据可用"));
      expect(wrapper.text()).not.toContain(token);
      expect(request.auth).toEqual({ kind: "componentRef", componentId: asset.id, expectedKind: "auth" });

      await trigger.trigger("click");
      await vi.waitFor(() => expect(expectBody(`asset-component-select-auth-${asset.id}`).attributes("aria-pressed")).toBe("true"));
      const reopened = new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!);
      let releaseRemove!: () => void;
      const removeGate = new Promise<void>((resolve) => { releaseRemove = resolve; });
      const realRemove = failingApi.credentialRemove.bind(failingApi);
      const remove = vi.spyOn(failingApi, "credentialRemove").mockImplementationOnce(async (input) => { await removeGate; return realRemove(input); });
      try {
        await vi.waitFor(() => expect(reopened.get('[data-testid="credential-status"]').text()).toBe("凭据可用"));
        await reopened.get('[data-testid="credential-remove"]').trigger("click");
        expect(remove).toHaveBeenCalledOnce();
        await reopened.get(".ant-modal-close").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据可用"));
      } finally { releaseRemove(); remove.mockRestore(); }
      await vi.waitFor(() => expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据未保存"));

      const workspace = wrapper.getComponent(TopBar).props("workspace");
      const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
      const second = await realNodeCreate({ kind: "project", parent: { workspaceId: project.locator.workspaceId, groupId: project.locator.groupId }, name: "共享凭据隔离 B" });
      if (second.kind !== "project") throw new Error("Expected second project");
      let releasePrior!: () => void;
      const priorGate = new Promise<void>((resolve) => { releasePrior = resolve; });
      const latePut = vi.spyOn(failingApi, "credentialPut").mockImplementationOnce(async (input) => { await priorGate; return realPut(input); });
      try {
        await trigger.trigger("click");
        await vi.waitFor(() => expect(expectBody(`asset-component-select-auth-${asset.id}`).attributes("aria-pressed")).toBe("true"));
        const prior = new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!);
        await vi.waitFor(() => expect(prior.get('[data-testid="credential-status"]').text()).toBe("凭据未保存"));
        await prior.get('[data-testid="credential-value"]').setValue(token);
        await prior.get('[data-testid="credential-save"]').trigger("click");
        expect(latePut).toHaveBeenCalledOnce();
        await workspace.refresh();
        await tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: second.locator, name: second.label });
        await flushPromises();
        expect(bodyFind("local-project-tool")).toBeNull();
        releasePrior();
        await latePut.mock.results[0]?.value;
        await flushPromises();
        expect(wrapper.find('[data-testid="credential-status"]').exists()).toBe(false);
        expect(bodyFind("local-project-tool")).toBeNull();
      } finally {
        releasePrior();
        await latePut.mock.results[0]?.value;
        latePut.mockRestore();
        await realRemove({ locator: project.locator, ref });
        await failingApi.nodeDelete({ kind: "project", locator: second.locator });
      }
    } finally {
      await failingApi.nodeDelete({ kind: "component", locator: { ...project.locator, componentKind: "auth", componentId: asset.id } });
    }
  });

  it.each(["mock", "network"] as const)("RA-04 / U-11 retains a %s draft through close cancellation and releases it on confirmed project close", async kind => {
    const registration = vi.spyOn(failingApi, "onDirtyCheck");
    const wrapper = await mountApp(document.body);
    const check = registration.mock.calls.at(-1)![0];
    registration.mockRestore();
    await openLocalDir(wrapper);
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    const tab = tabs.activeTab!;
    if (!("projectLocator" in tab)) throw new Error("Expected local project");
    const write = vi.spyOn(failingApi, kind === "mock" ? "mockConfigSave" : "networkProfilesSave");
    const field = kind === "mock" ? "mock-rule-delay" : "network-profile-name";
    const input = kind === "mock" ? "4321" : "QA-ExitNet";
    const open = async (restoring = false) => {
      if (kind === "mock") {
        await openProjectTool(wrapper, "project-mock-entry");
        await vi.waitFor(() => {
          expect((expectBody("mock-add-rule").element as HTMLButtonElement).disabled).toBe(restoring);
          if (restoring) expect(expectBody(field).element).toHaveProperty("value", input);
        });
      } else {
        await openProjectTool(wrapper, "project-network-entry");
        await vi.waitFor(() => expect(expectBody("network-discard").attributes("disabled")).toBeUndefined());
        if(!restoring) await expectBody("network-new").trigger("click");
      }
    };
    const close = async () => {
      const button = document.querySelector(kind === "mock" ? ".local-project-tool .ant-modal-close" : ".ant-drawer-close");
      if (!button) throw new Error("Missing close control");
      await new DOMWrapper(button).trigger("click"); await flushPromises();
    };
    try {
      await open();
      if (kind === "mock") await expectBody("mock-add-rule").trigger("click");
      await expectBody(field).setValue(input);
      await close();
      expect(tabs.projectHasDrafts(tab.tabId)).toBe(true);
      expect(check()).toBe(true);
      expect(wrapper.get('[data-testid="nav-dirty"]').text()).toContain("1");
      await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
      expect(expectBody("close-review").text()).toContain(kind === "mock" ? "Mock" : "网络");
      await expectBody("dialog-cancel").trigger("click");
      tabs.activateHome(); await flushPromises();
      expect(check()).toBe(true);
      await tabs.activateTab(tab.tabId); await flushPromises();
      await open(true);
      expect(expectBody(field).element).toHaveProperty("value", input);
      await close();
      await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
      await expectBody("dialog-confirm").trigger("click");
      await vi.waitFor(() => expect(tabs.tabs.some(item => item.tabId === tab.tabId)).toBe(false));
      await tabs.openProjectTab(tab.workspaceRef, { locator: tab.projectLocator, name: tab.projectName });
      await flushPromises();
      await open();
      if (kind === "mock") expect(bodyFind("mock-rule-delay")).toBeNull();
      else expect(expectBody(field).element).toHaveProperty("value", "");
      expect(write).not.toHaveBeenCalled();
      expect(tabs.projectHasDrafts(tabs.activeTabId!)).toBe(false);
    } finally { write.mockRestore(); }
  });

  it("R7 后续 Mock 从项目工具关闭停止读取，切项目无串读，回到同项目保留草稿和运行", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const root = await failingApi.treeGet();
    const project = projectByLabel(root, "示例项目");
    const group = root.children?.find((node) => node.kind === "group");
    if (group?.kind !== "group") throw new Error("Expected workspace group");
    const second = await realNodeCreate({ kind: "project", parent: group.locator, name: "后续 Mock B" });
    if (second.kind !== "project") throw new Error("Expected project");
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    const get = vi.spyOn(failingApi, "mockGet");
    const stop = vi.spyOn(failingApi, "mockStop");
    const original = await failingApi.mockGet(project.locator);
    const savedConfig = { formatVersion: 1 as const, seed: "saved-before-mock", enabledContractIds: [], rules: [] };
    await failingApi.mockConfigSave({ locator: project.locator, sourceProjectRevision: original.sourceProjectRevision, config: savedConfig });
    get.mockClear();
    try {
      await workspace.refresh();
      expect(wrapper.findComponent(RequestEditor).attributes("data-source-kind")).toBeUndefined();
      await openProjectTool(wrapper, "project-mock-entry");
      await vi.waitFor(() => expect(expectBody("mock-status").attributes("data-status")).toBe("stopped"));
      await expectBody("mock-start").trigger("click");
      await vi.waitFor(() => expect(expectBody("mock-status").attributes("data-status")).toBe("running"));
      const draftText = JSON.stringify({ ...savedConfig, seed: "keep-A-draft" }, null, 2);
      await expectBody("mock-config").setValue(draftText);
      await new DOMWrapper(expectBody("local-project-tool").element.closest('[role="dialog"]')!).find(".ant-modal-close").trigger("click");
      await flushPromises();
      expect(wrapper.getComponent(MockPanel).props("active")).toBe(false);
      expect(wrapper.get('[data-testid="status-mock"]').text()).toContain("Mock");
      const before = get.mock.calls.length;
      vi.useFakeTimers();
      await vi.advanceTimersByTimeAsync(4_500);
      vi.useRealTimers();
      expect(get).toHaveBeenCalledTimes(before);
      expect(stop).not.toHaveBeenCalled();
      tabs.activateHome();
      await flushPromises();
      const target=wrapper.get('[data-testid=project-card-'+project.id+']');
      await target.get('[data-testid=project-card-more]').trigger("click");
      await expectBody("project-menu-delete").trigger("click");
      await vi.waitFor(()=>expect(expectBody("home-delete-impact").text()).toContain("Mock"));
      expect(expectBody("dialog-confirm").attributes("disabled")).toBeDefined();
      await expectBody("dialog-cancel").trigger("click");
      expect(stop).not.toHaveBeenCalled();
      await target.get('[data-testid=project-card-more]').trigger("click");
      await expectBody("project-menu-move").trigger("click");
      await vi.waitFor(()=>expect(expectBody("home-move-impact").text()).toContain("Mock"));
      await expectBody("home-move-dialog-cancel").trigger("click");
      await wrapper.get('[data-testid=home-new-group]').trigger("click");
      expect(expectBody("dialog-confirm").attributes("disabled")).toBeUndefined();
      await expectBody("dialog-cancel").trigger("click");

      await tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: second.locator, name: second.label });
      expect(wrapper.find('[data-testid="status-mock"]').exists()).toBe(false);
      await openProjectTool(wrapper, "project-mock-entry");
      expect(get).toHaveBeenLastCalledWith(second.locator);
      expect((expectBody("mock-config").element as HTMLTextAreaElement).value).not.toContain("keep-A-draft");
      const originalTab = Object.values((tabs as ReturnType<typeof createTabsStore>).tabs)
        .find((tab) => "projectLocator" in tab && tab.projectLocator.projectId === project.locator.projectId);
      if (!originalTab) throw new Error("Expected the original project tab");
      await tabs.activateTab(originalTab.tabId);
      await flushPromises();
      expect(wrapper.findComponent(MockPanel).exists()).toBe(false);
      await wrapper.get('[data-testid="status-mock"]').trigger('click');
      await flushPromises();
      expect(get).toHaveBeenLastCalledWith(project.locator);
      expect(expectBody("mock-status").attributes("data-status")).toBe("running");
      expect((expectBody("mock-config").element as HTMLTextAreaElement).value).toBe(draftText);
      await expectBody("mock-new-free-request").trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.source.kind).toBe("free"));
      expect(wrapper.getComponent(RequestEditor).props("requestTab")?.project).toEqual(project.locator);
      await vi.waitFor(()=>expect(wrapper.find('[data-testid="request-more"]').exists()).toBe(true));
      await wrapper.get('[data-testid="request-more"]').trigger("click");
      await expectBody("debug-project-mock").trigger("click");
      await flushPromises();
      await expectBody("mock-stop").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="status-mock"]').exists()).toBe(false));
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      get.mockRestore();
      stop.mockRestore();
      await failingApi.mockProjectClose({ root: workspace.root, locator: project.locator });
      await failingApi.nodeDelete({ kind: "project", locator: second.locator });
    }
  });

  it("R7 后续 目录导入锁定当前项目和所选模块，新建和合并各自落盘", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const existing = project.children.find((node) => node.kind === "collection");
    if (existing?.kind !== "collection") throw new Error("Expected existing module");
    const source = ContractProjectSchema.parse({
      id: "b2514220-cb8f-4c2e-a690-c41e017afe00", name: "目录导入测试", globals: {},
      collections: [{ id: "b2514220-cb8f-4c2e-a690-c41e017afe01", name: "导入来源", variables: {}, preOperations: [], postOperations: [], folders: [],
        apis: [ApiAssetSchema.parse({ contract: {
          formatVersion: 1, id: "b2514220-cb8f-4c2e-a690-c41e017afe02", metadata: { name: "合并来源接口", description: "", tags: [], version: "1", status: "draft" },
          request: { protocol: "http", method: "GET", baseUrl: "https://example.test", path: "/directory-import", pathParams: [], query: [], headers: [], cookies: [], auth: { kind: "none" }, body: { kind: "none" } },
          responses: [],
        }, cases: [], documentation: "" })],
      }],
    });
    const imported = source.collections[0]!;
    const originalPreview = failingApi.importPreview.bind(failingApi);
    const preview = vi.spyOn(failingApi, "importPreview").mockImplementation(async (input) => {
      const result = await originalPreview(input);
      failingApi.setImportPreviewCandidate(result.token, source);
      return { ...result, tree: [{ id: imported.id, name: imported.name, apis: [
        { id: imported.apis[0]!.contract.id, name: "合并来源接口", method: "GET", path: "/directory-import" },
      ] }] };
    });
    const plan = vi.spyOn(failingApi, "importPlan");
    const apply = vi.spyOn(failingApi, "importApply");
    const undo = vi.spyOn(failingApi, "importUndo");
    // Await the actual file transaction before polling presentation. A failed assertion must
    // not leave an extra API in the shared seed for later binding-index tests.
    let restore: string | undefined;
    async function applyAndWait(count: number) {
      await expectBody("import-apply").trigger("click");
      await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(count));
      const result = await apply.mock.results[count - 1]!.value;
      restore = result.undoToken;
      expect(result.committed).toBe(true);
      expect(restore).toBeTruthy();
      await vi.waitFor(() => expect(bodyFind("import-done")).not.toBeNull());
    }
    async function undoAndWait(count: number) {
      await expectBody("import-undo").trigger("click");
      await vi.waitFor(() => expect(undo).toHaveBeenCalledTimes(count));
      await undo.mock.results[count - 1]!.value;
      restore = undefined;
    }
    try {
      expect(wrapper.find('[data-testid="request-editor"]').exists()).toBe(false);
      await openDirectoryImport(wrapper);
      expect(expectBody("import-target-project").text()).toBe("示例项目");
      await expectBody("import-curl-input").setValue("curl https://example.test/directory-import");
      await expectBody("import-curl-preview").trigger("click");
      await vi.waitFor(() => expect(bodyFind("import-preview-tree")).not.toBeNull());
      await expectBody("import-name-input").setValue("目录新建模块");
      await expectBody("import-build-plan").trigger("click");
      await vi.waitFor(() => expect(expectBody("import-apply").attributes("disabled")).toBeUndefined());
      await applyAndWait(1);
      expect(expectBody("import-done").text()).toContain("已新建模块「目录新建模块」");
      expect(plan).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "module", target: project.locator, name: "目录新建模块" }));
      expect(projectByLabel(await failingApi.treeGet(), "示例项目").children.some((node) => node.label === "目录新建模块")).toBe(true);
      await undoAndWait(1);
      await vi.waitFor(async () => expect(projectByLabel(await failingApi.treeGet(), "示例项目").children.some((node) => node.label === "目录新建模块")).toBe(false));
      await expectBody("import-finish").trigger("click");

      await clickApiAndWait(wrapper);
      await openDirectoryImport(wrapper);
      expect(expectBody("import-target-module").text()).toBe(existing.label);
      await expectBody("import-curl-input").setValue("curl https://example.test/directory-import");
      await expectBody("import-curl-preview").trigger("click");
      await vi.waitFor(() => expect(bodyFind("import-preview-tree")).not.toBeNull());
      const control = expectBody("import-merge-selected-module").element;
      const checkbox = control instanceof HTMLInputElement ? control : control.querySelector("input");
      if (!checkbox) throw new Error("Expected merge option");
      await new DOMWrapper(checkbox).setValue(true);
      expect(bodyFind("import-name-input")).toBeNull();
      await expectBody("import-build-plan").trigger("click");
      await vi.waitFor(() => expect(expectBody("import-apply").attributes("disabled")).toBeUndefined());
      await applyAndWait(2);
      expect(expectBody("import-done").text()).toContain(`已合并到模块「${existing.label}」`);
      expect(plan).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "merge", target: existing.locator }));
      expect(apply).toHaveBeenCalledTimes(2);
      const merged = projectByLabel(await failingApi.treeGet(), "示例项目").children.find((node) => node.id === existing.id);
      expect(merged?.children?.some((node) => node.label === "合并来源接口")).toBe(true);
      await undoAndWait(2);
      await vi.waitFor(async () => {
        const restored = projectByLabel(await failingApi.treeGet(), "示例项目").children.find((node) => node.id === existing.id);
        expect(restored?.children?.some((node) => node.label === "合并来源接口")).toBe(false);
      });
    } finally {
      preview.mockRestore(); plan.mockRestore(); apply.mockRestore(); undo.mockRestore();
      if (restore) await failingApi.importUndo({ undoToken: restore });
    }
  });

  it("R7 后续 目录导入在同工作区切项目时丢弃迟到计划，旧预览无法应用", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    const root = await failingApi.treeGet();
    const projectA = projectByLabel(root, "示例项目");
    const group = root.children?.find((node) => node.kind === "group");
    if (group?.kind !== "group") throw new Error("Expected workspace group");
    const projectB = await realNodeCreate({ kind: "project", parent: group.locator, name: "目录导入 B" });
    if (projectB.kind !== "project") throw new Error("Expected a second project");
    const originalPlan = failingApi.importPlan.bind(failingApi);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const plan = vi.spyOn(failingApi, "importPlan").mockImplementation(async (input) => {
      if (input.target.workspaceId === projectA.locator.workspaceId && "projectId" in input.target && input.target.projectId === projectA.locator.projectId) await gate;
      return originalPlan(input);
    });
    const apply = vi.spyOn(failingApi, "importApply");
    try {
      await workspace.refresh();
      await openDirectoryImport(wrapper);
      await expectBody("import-curl-input").setValue("curl https://example.test/old");
      await expectBody("import-curl-preview").trigger("click");
      await vi.waitFor(() => expect(bodyFind("import-preview-tree")).not.toBeNull());
      const oldStore = wrapper.getComponent(ImportWizard).props("importW");
      await expectBody("import-build-plan").trigger("click");
      await vi.waitFor(() => expect(plan).toHaveBeenCalledTimes(1));
      await tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: projectB.locator, name: projectB.label });
      await flushPromises();
      expect(bodyFind("import-wizard")).toBeNull();
      await openDirectoryImport(wrapper);
      expect(expectBody("import-target-project").text()).toBe("目录导入 B");
      await expectBody("import-curl-input").setValue("curl https://example.test/new");
      await expectBody("import-curl-preview").trigger("click");
      await vi.waitFor(() => expect(bodyFind("import-preview-tree")).not.toBeNull());
      release();
      await flushPromises();
      expect(oldStore.plan).toBeNull();
      expect(expectBody("import-apply").attributes("disabled")).toBeDefined();
      expect(apply).not.toHaveBeenCalled();
    } finally {
      release();
      plan.mockRestore();
      apply.mockRestore();
      await failingApi.nodeDelete({ kind: "project", locator: projectB.locator });
    }
  });

  it("底栏环境和发送环境一致时结果有效，只切换环境就标旧，切回恢复且不重发", async () => {
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const a = await failingApi.envCreate({ locator: project.locator, name: "结果环境 A" });
    const b = await failingApi.envCreate({ locator: project.locator, name: "结果环境 B" });
    const start = vi.spyOn(failingApi, "debugStart");
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper); await clickApiAndWait(wrapper);
      const request = wrapper.getComponent(RequestEditor);
      const state = request.props("debug").requestTabState(request.props("requestTab")!);
      const select = async (id: string) => {
        await wrapper.get('[data-testid="project-environment"]').trigger("click");
        await expectBody(`project-env-option-${id}`).trigger("click"); await flushPromises();
      };
      await select(a.id);
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      await vi.waitFor(() => expect(state.result).toBeTruthy());
      expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ environmentId: a.id }));
      expect(wrapper.find('[data-testid="response-stale"]').exists()).toBe(false);
      await select(b.id);
      expect(wrapper.get('[data-testid="response-stale"]').text()).toContain("上次结果");
      await select(a.id);
      expect(wrapper.find('[data-testid="response-stale"]').exists()).toBe(false);
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      start.mockRestore();
      for (const env of [a,b]) await failingApi.nodeDelete({ kind: "environment", locator: { ...project.locator, environmentId: env.id } });
    }
  });

  it("项目底栏切环境不更改草稿，旧请求签可取消或明确按原环境发送", async () => {
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const previous = await failingApi.envCreate({ locator: project.locator, name: "预发" });
    const current = await failingApi.envCreate({ locator: project.locator, name: "开发" });
    const start = vi.spyOn(failingApi, "debugStart").mockRejectedValue(new Error("synthetic-stop"));
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper); await clickApiAndWait(wrapper);
      const request = wrapper.getComponent(RequestEditor);
      const state = request.props("debug").requestTabState(request.props("requestTab")!);
      state.selectedEnvironmentId = previous.id;
      state.projectEnvironmentAdopted = false;
      await wrapper.get('[data-testid="project-environment"]').trigger("click");
      await expectBody(`project-env-option-${current.id}`).trigger("click");
      expect(wrapper.get('[data-testid="project-environment"]').text()).toContain("开发");
      expect(wrapper.find('[data-testid="debug-env-select"]').exists()).toBe(false);
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      let choice = wrapper.get('[data-testid="request-environment-migration"]');
      expect(choice.text()).toContain("预发"); expect(choice.text()).toContain("开发");
      await choice.get("button:last-child").trigger("click");
      expect(start).not.toHaveBeenCalled(); expect(state.selectedEnvironmentId).toBe(previous.id);
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      choice = wrapper.get('[data-testid="request-environment-migration"]');
      await choice.findAll("button").find(b => b.text().includes("用原环境发送"))!.trigger("click");
      expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ environmentId: previous.id }));
      await flushPromises();
      state.selectedEnvironmentId = "removed-environment";
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      choice = wrapper.get('[data-testid="request-environment-migration"]');
      expect(choice.findAll("button").find(b => b.text().includes("用原环境发送"))!.attributes("disabled")).toBeDefined();
      await choice.get("button:last-child").trigger("click");
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click"); await flushPromises();
      const freeEditor = wrapper.getComponent(RequestEditor), freeTab = freeEditor.props("requestTab")!;
      expect(freeTab.source.kind).toBe("free");
      const freeState = freeEditor.props("debug").requestTabState(freeTab);
      freeState.projectEnvironmentAdopted = false; freeState.selectedEnvironmentId = null;
      await wrapper.get('[data-testid="editor-full-url"]').setValue("https://example.test/legacy-free");
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      choice = wrapper.get('[data-testid="request-environment-migration"]');
      expect(choice.text()).toContain("无环境");
      await choice.findAll("button").find(b => b.text().includes("用项目环境发送"))!.trigger("click");
      expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "free", environmentId: current.id }));
      await wrapper.get('[data-testid="rail-envs"]').trigger("click");
      expect(wrapper.get('[data-testid="env-panel"]').isVisible()).toBe(true);
      expect(wrapper.get('[data-testid="project-environment"]').text()).toContain("开发");
    } finally {
      start.mockRestore();
      for (const env of [previous, current]) await failingApi.nodeDelete({ kind: "environment", locator: { ...project.locator, environmentId: env.id } });
    }
  });

  it("R7 旧格式在线项目从主页访问账户、迁移和退出，且不串用本地调试环境", async () => {
    await seedOnlineLogin();
    try {
      const wrapper = await mountApp();
      await gotoServerWorkspaces(wrapper);
      await wrapper.get('[data-testid="project-card-300"]').trigger("click");
      const tabs = wrapper.getComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
      await vi.waitFor(() => expect(tabs.activeTab).toMatchObject({ projectId: "300" }));
      expect(wrapper.get('[data-testid="rail-envs"]').attributes("disabled")).toBeDefined();
      const retainedTabs = tabs.tabs.map((tab) => tab.tabId);

      // 账户属于服务器，迁移/退出属于工作区；项目工具只放当前项目的业务入口。
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await gotoServerWorkspaces(wrapper);
      await wrapper.get('[data-testid="home-server-account"]').trigger("click");
      await vi.waitFor(() => expect(expectBody("online-user").text()).toContain("示例用户"));
      const online = wrapper.getComponent(OnlineLoginDialog).props("online");
      expect(online.activeBaseUrl).toBe(ONLINE_SERVER);
      expect(document.querySelectorAll('[data-testid="online-close"]')).toHaveLength(1);
      await expectBody("online-close").trigger("click");
      await flushPromises();

      await wrapper.get('[data-testid="workspace-actions"]').trigger("click");
      expect(bodyFind("online-migrate")).not.toBeNull();
      expect(bodyFind("online-exit")).not.toBeNull();
      await expectBody("online-migrate").trigger("click");
      await vi.waitFor(() => expect(bodyFind("migrate-body")).not.toBeNull());
      expect(expectBody("migrate-pull-btn").exists()).toBe(true);
      expect(expectBody("migrate-push-btn").exists()).toBe(true);
      await new DOMWrapper(expectBody("migrate-body").element.closest('[role="dialog"]')!).get(".ant-modal-close").trigger("click");
      await vi.waitFor(() => expect(bodyFind("migrate-body")).toBeNull());

      await wrapper.get('[data-testid="workspace-actions"]').trigger("click");
      await expectBody("online-exit").trigger("click");
      await flushPromises();
      expect(expectBody("online-exit-impact").text()).toContain(ONLINE_SERVER);
      await expectBody("dialog-cancel").trigger("click");
      expect(online.activeWorkspace?.id).toBe("ws-online-1");
      expect(tabs.tabs.map((tab) => tab.tabId)).toEqual(retainedTabs);
    } finally {
      await cleanupOnlineLogin();
    }
  });

  it.each(["launch", "designer"])("keeps one workflow stop across tabs, rejection and completion (%s)", async source => {
    const language = initI18n();
    language.setLocale("zh-CN");
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const tree = await failingApi.treeGet(), project = projectByLabel(tree, "示例项目");
    const group = tree.children?.find(node => node.kind === "group");
    if (group?.kind !== "group") throw new Error("Missing workspace group");
    const other = await realNodeCreate({ kind: "project", parent: group.locator, name: "后台流程项目" });
    if (other.kind !== "project") throw new Error("Missing second project");
    const name = "同名流程";
    const flow = await failingApi.wfCreate({locator:project.locator, name});
    const where = {...project.locator, workflowId:flow.id};
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    let finish!: () => void, decline!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const refusal = new Promise<void>(resolve => { decline = resolve; });
    const execute = failingApi.wfRun.bind(failingApi);
    const submit = vi.spyOn(failingApi, "wfRun").mockImplementation(async input => { await pending; return execute(input); });
    const stop = vi.spyOn(failingApi, "wfCancel").mockImplementationOnce(async () => { await refusal; return false; }).mockResolvedValue(true);
    const controls = () => wrapper.findAll('[data-testid="launch-cancel"], [data-testid="background-run-cancel"], [data-testid="background-workflow"] button, [data-testid="wf-stop"], [data-testid="wf-background-run"] button');
    const onlyStop = (disabled = false) => {
      const buttons = controls();
      expect(buttons).toHaveLength(1);
      expect(buttons[0]!.text()).toContain("停止");
      expect(buttons[0]!.attributes("disabled") !== undefined).toBe(disabled);
      return buttons[0]!;
    };
    try {
      if (flow.executionVersion !== 2) throw new Error("Expected workflow v2");
      await failingApi.wfSave(where, {...flow, nodes:[{id:"visit",kind:"noop"}]});
      await failingApi.wfSetStatus(where, "published");
      await failingApi.wfSetStatus(where, "enabled");
      const second = await failingApi.wfCreate({locator:other.locator, name});
      await workspace.refresh();
      if (source === "launch") {
        await clickApiAndWait(wrapper);
        await wrapper.get('[data-testid="rail-run"]').trigger("click"); await flushPromises();
        await wrapper.get('[data-testid="launch-kind"]').setValue("workflow"); await flushPromises();
        await wrapper.get(`input[type="radio"][value="${flow.id}"]`).setValue(true); await flushPromises();
        await wrapper.get('[data-testid="run-btn"]').trigger("click");
      } else {
        const design = await openWorkflowDesigner(wrapper);
        await design.load(workspace.root, where); await flushPromises();
        await wrapper.get('[data-testid="wf-run"]').trigger("click");
      }
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
      const { root, invocationId, locator } = submit.mock.calls[0]![0];
      expect(locator).toEqual(where);
      expect(invocationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(submit.mock.calls[0]![0]).not.toHaveProperty("launchToken");
      expect(onlyStop().attributes("data-testid")).toBe(source === "launch" ? "launch-cancel" : "wf-stop");
      if (source === "launch") {
        const active = wrapper.getComponent(RunView).props("workflowDesign").activeRun!;
        expect(active.launchToken).toMatch(/^[0-9a-f-]{36}$/);
        expect(active.launchToken).not.toBe(invocationId);
        await wrapper.get('[data-testid="runs-history-btn"]').trigger("click"); await flushPromises();
        expect(onlyStop().attributes("data-testid")).toBe("launch-cancel");
        expect(wrapper.get('[data-testid="pending-record"] .record-time-zone').text()).toBe("UTC");
        await wrapper.get('[data-testid="rail-wf"]').trigger("click");
      } else {
        await wrapper.get('[data-testid="rail-run"]').trigger("click");
      }
      await flushPromises();
      onlyStop();
      await tabs.openProjectTab({kind:"local", dir:workspace.root}, {locator:other.locator, name:other.label});
      await flushPromises();
      expect(wrapper.findAll('[data-testid="background-run"], [data-testid="background-workflow"]')).toHaveLength(1);
      if (source === "designer") {
        await wrapper.get('[data-testid="rail-wf"]').trigger("click"); await flushPromises();
        const design = wrapper.getComponent(WfDesigner).props("workflowDesign") as ReturnType<typeof useWorkflowDesignStore>;
        await design.load(workspace.root, {...other.locator, workflowId:second.id}); await flushPromises();
        expect(design.workflow?.id).toBe(second.id);
        expect(wrapper.find('[data-testid="wf-background-run"]').exists()).toBe(true);
      }
      await onlyStop().trigger("click");
      expect(stop).toHaveBeenCalledExactlyOnceWith({locator, root, invocationId});
      onlyStop(true);
      if (source === "launch") {
        await wrapper.get('[data-testid="background-run-open"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-testid="active-run"]').exists()).toBe(true));
        expect(wrapper.get('[data-testid="pending-record"]').text()).toContain("正在停止");
        onlyStop(true);
      }
      if (source === "designer") language.setLocale("en");
      decline(); await flushPromises();
      const refusalMessage = () => wrapper.get('[data-testid="app-error"]').text();
      const en = "The task did not accept cancellation. Check its status and try again.";
      const zh = "任务未接受取消请求，请核对状态后重试。";
      expect(refusalMessage()).toContain(source === "designer" ? en : zh);
      for (const locale of ["zh-CN", "en", "zh-CN"] as const) {
        language.setLocale(locale); await flushPromises();
        expect(refusalMessage()).toContain(locale === "en" ? en : zh);
        expect(refusalMessage()).not.toMatch(/未接受该运行的停止请求|workflow-stop-declined/);
        expect(controls()[0]!.text()).toBe(locale === "en" ? "Stop" : "停止");
        expect(controls()[0]!.attributes("disabled")).toBeUndefined();
        expect(stop).toHaveBeenCalledOnce();
      }
      const retry = onlyStop();
      await Promise.all([retry.trigger("click"), retry.trigger("click")]); await flushPromises();
      expect(stop).toHaveBeenCalledTimes(2);
      expect(stop).toHaveBeenLastCalledWith({locator, root, invocationId});
      onlyStop(true);
      finish();
      await vi.waitFor(() => expect(controls()).toHaveLength(0));
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      decline(); finish(); await flushPromises();
      stop.mockRestore(); submit.mockRestore();
      wrapper.unmount();
      language.setLocale("zh-CN");
      await failingApi.wfDelete(where);
      await failingApi.nodeDelete({kind:"project", locator:other.locator});
    }
  });

  it("RA-02 keeps the same cancellable module after closing and reopening its project", async () => {
    const registration = vi.spyOn(failingApi, "onDirtyCheck");
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const submit = vi.spyOn(failingApi, "runCollection").mockImplementation(async input => {
      await pending;
      return { ...collaborationRunFixture(), collectionId: input.locator.collectionId, moduleStopped: true };
    });
    const cancel = vi.spyOn(failingApi, "cancelCollection").mockResolvedValueOnce(false).mockResolvedValue(true);
    try {
      const wrapper = await mountApp();
      const [dirty, review] = registration.mock.calls.at(-1)!;
      await openLocalDir(wrapper); await clickApiAndWait(wrapper);
      await wrapper.get('[data-testid="rail-run"]').trigger("click"); await flushPromises();
      await wrapper.get('[data-testid="run-btn"]').trigger("click");
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
      const { locator, invocationId } = submit.mock.calls[0]![0];
      const tabs = wrapper.findComponent(ProjectTabs).props("tabs");
      const name = tabs.activeTab!.projectName;
      expect(wrapper.get('[data-testid="launch-cancel"]').text()).toBe("取消");
      await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
      await vi.waitFor(() => expect(tabs.tabs).toHaveLength(0));
      expect(wrapper.get('[data-testid="background-run"]').text()).toContain(name);
      expect(wrapper.get('[data-testid="background-run"]').text()).toContain("模块用例");
      expect(review?.(dirty())).toBe("still-reviewing");
      await wrapper.get('[data-testid="background-run-cancel"]').trigger("click"); await flushPromises();
      expect(cancel).toHaveBeenCalledExactlyOnceWith({locator, invocationId});
      expect(wrapper.get('[data-testid="background-run-cancel"]').attributes("disabled")).toBeUndefined();
      await wrapper.get('[data-testid="background-run-open"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="active-run"]').text()).toContain("模块用例"));
      expect(wrapper.find('[data-testid="background-run"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="pending-record"]').text()).toContain("模块用例");
      const button = wrapper.get('[data-testid="launch-cancel"]');
      await Promise.all([button.trigger("click"), button.trigger("click")]); await flushPromises();
      expect(cancel).toHaveBeenCalledTimes(2);
      expect(cancel).toHaveBeenLastCalledWith({locator, invocationId});
      expect(wrapper.find('[data-testid="launch-cancel"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="active-run"]').text()).toContain("停止");
      expect(submit).toHaveBeenCalledOnce();
      finish();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="active-run"]').exists()).toBe(false));
      expect(wrapper.find('[data-testid="pending-record"]').exists()).toBe(false);
      expect(dirty()).toBe(false);
    } finally {
      finish(); await flushPromises(); registration.mockRestore(); submit.mockRestore(); cancel.mockRestore();
    }
  });

  it('T11 passes the same AI store to actual local case and run report entries', async () => {
    const wrapper = await mountApp(); await openLocalDir(wrapper); await clickApiAndWait(wrapper);
    const ai = wrapper.findComponent(AiSuggestionsDrawer).props('ai');
    await wrapper.get('[data-testid="rail-test"]').trigger('click'); await flushPromises();
    expect(wrapper.findComponent(CasePanel).props('ai') === ai).toBe(true);
    await wrapper.get('[data-testid="rail-run"]').trigger('click'); await flushPromises();
    expect(wrapper.findComponent(RunView).props('ai') === ai).toBe(true);
  });

  // Catches online-shaped fixtures passing unit tests while App still captures its local editor/context.
  it('T9 shortcut from the local request editor opens selected-history sharing without requiring online state or blocking Send', async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    expect(wrapper.get('[data-testid="request-send-slot"]').attributes('aria-disabled')).toBe('false');
    await wrapper.get('[data-testid="request-more"]').trigger('click');
    await expectBody('collaboration-open-history').trigger('click');
    await flushPromises();
    expect(wrapper.findComponent(DebugHistory).props('open')).toBe(true);
    expect(wrapper.get('[data-testid="request-send-slot"]').attributes('aria-disabled')).toBe('false');
  });
  it('T9 shortcut selects one attributable private debug history descriptor without any renderer artifact', async () => {
    const api = createMemoryApi();
    const project = { workspaceId: '00000000-0000-4000-8000-000000000001', groupId: '00000000-0000-4000-8000-000000000002', projectId: '00000000-0000-4000-8000-000000000003' };
    const owner = { sourceKind: 'free' as const, project, draftId: '40000000-0000-4000-8000-000000000009' };
    const fixture = collaborationDebugFixture();
    const record = DebugHistoryRecordSchema.options[1].parse({
      ...fixture,
      result: {
        ...fixture.result, mode: 'free', source: { ...owner, draftRevision: 'draft-r1' },
        replay: { mode: 'free', ...owner, request: { protocol: 'http', method: 'GET', baseUrl: 'https://example.test', path: '/', pathParams: [], headers: [], query: [], cookies: [], body: { kind: 'none' }, auth: { kind: 'none' } }, parameters: {}, fields: [], available: true },
      },
    });
    const read = vi.spyOn(api, 'debugHistoryGet').mockResolvedValue({ record, diagnostics: [] });
    const editor = useEditorStore(api, () => ({ root: 'memory-root', readOnly: false })), debug = useDebugStore(api, editor), history = useDebugHistoryStore(api);
    const { runId, run, exchangeTotal } = record.result;
    history.items.push({ historyId: record.historyId, createdAt: record.createdAt, runId, mode: 'free', sourceKind: 'free', projectId: project.projectId, draftId: owner.draftId,
      apiName: '调试请求', result: 'failed', total: run.total, passed: run.passed, failed: run.failed, exchangeTotal, searchText: '调试请求' });
    const wrapper = mount(DebugHistory, { props: { open: true, api, history, debug, editor, projectLocator: project }, global: { plugins: [initI18n().i18n] } });
    const row = expectBody(`history-${record.historyId}`);
    expect(row.text()).toContain('调试请求');
    history.items[0]!.apiName = 'Free request';
    await flushPromises();
    expect(row.text()).toContain('自由请求');
    expect(row.text()).not.toContain('Free request');
    await row.trigger('click'); await flushPromises();
    expect(read).toHaveBeenCalledExactlyOnceWith(record.historyId);
    expect(row.attributes('aria-current')).toBe('true');
    expect(wrapper.emitted('collaboration')).toBeUndefined();
    await expectBody('collaboration-publish-debug').trigger('click');
    expect(wrapper.emitted('collaboration')).toEqual([[{ kind: 'debug', historyId: record.historyId, owner, project }]]);
  });
  it('T9 local report shortcut asks for an online target without affecting offline execution or sending anything', async () => {
    const original = failingApi.onlineCollaboration, calls: unknown[] = []; failingApi.onlineCollaboration = async input => { calls.push(input); return { stage: 'idle' }; };
    const wrapper = await mountApp();
    let digest: ReturnType<typeof holdRealReportDigest> | undefined;
    try { await openLocalDir(wrapper); await clickApiAndWait(wrapper); await wrapper.get('[data-testid="rail-run"]').trigger('click'); await flushPromises(); const reportView = wrapper.findComponent(RunView), run = reportView.props('run'); expect(reportView.props('selectedCollectionLocator')).toBeTruthy();
      run.result = collaborationRunFixture(); await flushPromises(); expect(wrapper.text()).toContain('用例1'); digest = holdRealReportDigest(); await wrapper.get('[data-testid="collaboration-publish-current"]').trigger('click'); await flushPromises(); expect(digest.spy).toHaveBeenCalledTimes(1);
      expect(wrapper.find('[data-testid="collaboration-target-picker"]').exists()).toBe(false); expect(calls).toEqual([]); expect(wrapper.get('[data-testid="run-btn"]').attributes('disabled')).toBeUndefined();
      await digest.settle(); await flushPromises();
      expect(wrapper.find('[data-testid="collaboration-target-picker"]').exists()).toBe(true); expect(calls).toEqual([]); expect(wrapper.get('[data-testid="run-btn"]').attributes('disabled')).toBeUndefined();
    } finally { try { await digest?.settle(); await flushPromises(); } finally { digest?.restore(); wrapper.unmount(); failingApi.onlineCollaboration = original; } }
  });
  it("撤销读取权限时移除缓存修订，迟到的恢复回执不能替代重新授权读取", async () => {
    const { wrapper, online, dispose } = await mountOnlineRequestApp();
    const original = failingApi.projectRevision;
    const read = failingApi.onlineExecution;
    try {
      const store = online.execution;
      const view = store.view!;
      const snapshots: string[] = [];
      failingApi.projectRevision = async input => {
        if (input.operation === "list") return { entries: ["2","1"].map(version => ({
          version, source: "edit", manifestHash: version.repeat(64), retentionDays: 30, createdAt: "2026-12-01T00:00:00Z"
        })) };
        if (input.operation !== "read") throw new Error("unexpected write");
        snapshots.push(input.version);
        return { project: view.project! };
      };
      window.dispatchEvent(new CustomEvent("apicc:revision"));
      await vi.waitFor(() => expect(snapshots).toEqual(["2","1"]));
      const modal = wrapper.getComponent(ProjectRevisions);
      const apply = modal.props("applyReceipt")!;
      const scope = modal.props("scope");
      const context = store.context!;
      const restoredView = { ...view, assets: { ...view.assets, version: "3" } };
      failingApi.onlineExecution = async input => {
        if (input.operation === "assets") throw new Error("online-project-access-lost");
        return read(input);
      };
      expect(await store.checkForUpdates()).toBe(false);
      await flushPromises();
      expect(wrapper.findComponent(ProjectRevisions).exists()).toBe(false);
      await expect(apply(scope, { restoredView, version: "3" })).rejects.toThrow("revision-refresh");
      expect(store.acceptDirectoryView(context, restoredView)).toBe(false);
      expect(store.projectAccessLost).toBe(true);
      expect(store.project).toBeNull();
      failingApi.onlineExecution = read;
      expect(await store.checkForUpdates()).toBe(true);
      expect(store.view?.assets.version).toBe("1");
      expect(store.projectAccessLost).toBe(false);
      expect(wrapper.findComponent(ProjectRevisions).exists()).toBe(false);
    } finally { failingApi.projectRevision = original; dispose(); }
  });

  it.each(["page", "home", "workspace"] as const)("撤销整项目的读取权限后可返回当前工作区的项目列表 · %s", async (entry) => {
    const asset = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const scope = { workspaceId: "11", groupId: "22", projectId: "33" };
    const projects = [{ id: "33", groupId: "22", name: asset.name, myRole: "VIEWER" as const }];
    const view = { workspaceId: "11", name: "查看者工作区", myRole: "VIEWER" as const, projects,
      tree: onlineTreeToDto({ workspaceId: "11", rootVersion: 1, files: [], projects }, "查看者工作区") };
    const mocks = [
      vi.spyOn(failingApi, "onlineLogin").mockResolvedValue({ expiresAt: "2099-01-01T00:00:00Z", user: { id: "7", username: "viewer", displayName: "Viewer" } }),
      vi.spyOn(failingApi, "onlineWorkspaceList").mockResolvedValue([{ id: "11", name: view.name, myRole: "VIEWER", createdAt: "2026-11-01T00:00:00Z" }]),
      vi.spyOn(failingApi, "onlineWorkspaceOpen").mockResolvedValue(view),
      vi.spyOn(failingApi, "onlineWorkspaceActivate").mockResolvedValue(undefined),
      vi.spyOn(failingApi, "onlineTreeView").mockResolvedValue({ ...view, projects: [{ ...projects[0]!, id: "44", name: "仍可访问的项目" }], tree: onlineTreeToDto({ workspaceId: "11", rootVersion: 2, files: [], projects: [] }, view.name) }),
    ];
    let revoked = false;
    const read = vi.spyOn(failingApi, "onlineExecution").mockImplementation(async input => {
      if (input.operation === "assets") {
        if (revoked) throw new Error("online-project-access-lost");
        return { project: asset, problems: [], assets: { ...scope, format: "contract-files-v1", contractProjectId: asset.id, version: "1", manifestHash: "c".repeat(64), files: [] } };
      }
      if (input.operation === "agents") return { defaultAgentId: null, canManageScripts: false, policy: structuredClone(defaultPolicyConfig), policyVersion: "1", agents: [] };
      return input.operation === "materials" ? { credentials: [], attachments: [] } : [];
    });
    const wrapper = await mountApp();
    try {
      const online = wrapper.getComponent(OnlineLoginDialog).props("online");
      online.addProfile("http://127.0.0.1:8080", "Viewer");
      await online.login("viewer", "password8"); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
      const tabs = wrapper.getComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
      await tabs.openProjectTab({ kind: "online", workspaceId: "11", name: view.name }, { id: "33", name: asset.name });
      await vi.waitFor(() => expect(wrapper.findComponent(OnlineProjectAssets).exists()).toBe(true));
      revoked = true;
      await online.execution.checkForUpdates();
      const alert = wrapper.get('[data-testid="online-project-access-lost"]');
      expect(alert.text()).toContain("无法继续访问此项目");
      expect(wrapper.findComponent(OnlineProjectAssets).exists()).toBe(false);
      if (entry === "workspace") {
        // Tab activation changes the resident workspace before updating the selected tab.
        online.activeWorkspaceId = "22";
        await flushPromises();
        expect(online.sessions["11"]?.projects).toEqual([]);
        expect(online.sessions["11"]?.recovery).toMatchObject([{previous:{id:"33",groupId:"22"},reason:"access"}]);
        expect(vi.mocked(failingApi.onlineTreeView).mock.calls.some(([id]) => id === "22")).toBe(false);
        expect(tabs.tabs.some(tab => tab.projectName === asset.name)).toBe(true);
        return;
      }
      if (entry === "page") await alert.get('[data-testid="return-to-project-list"]').trigger("click");
      else await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await flushPromises();
      expect(failingApi.onlineTreeView).toHaveBeenCalledWith("11", true, {baseUrl:"http://127.0.0.1:8080",userId:"7"});
      expect(wrapper.findComponent(HomeView).exists()).toBe(true);
      expect(wrapper.get('[data-testid="home-ws-projects-11"]').text()).toContain("仍可访问的项目");
      expect(tabs.tabs.some(tab => tab.projectName === asset.name)).toBe(true);
      expect(wrapper.findAll('[data-testid^="project-card-"]').some(card => card.text().includes(asset.name))).toBe(false);
    } finally {
      wrapper.unmount(); read.mockRestore(); mocks.forEach(mock => mock.mockRestore());
    }
  });

  it.each(['entry', 'entry-en', 'online-local', 'session-change', 'navigation', 'local-target', 'late-reopen'] as const)('T9 opens the actual App collaboration panel and binds its %s flow to the selected online project', async flow => {
    const names = ['onlineLogin', 'onlineWorkspaceList', 'onlineWorkspaceOpen', 'onlineWorkspaceActivate', 'onlineTreeView', 'onlineExecution', 'onlineCollaboration'] as const, originals = new Map(names.map(name => [name, failingApi[name]]));
    const projectAsset = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!, scope = { workspaceId: '11', groupId: '22', projectId: '33' }, api = collaborationPort();
    const projects = [{ id: '33', groupId: '22', name: projectAsset.name, myRole: 'EDITOR' as const }], view = { workspaceId: '11', name: 'Member fixture', myRole: 'OWNER' as const, projects, tree: onlineTreeToDto({ workspaceId: '11', rootVersion: 1, files: [], projects }, 'Member fixture') };
    failingApi.onlineLogin = async () => ({ expiresAt: '2099-01-01T00:00:00Z', user: { id: '7', username: 'alice', displayName: 'Member' } }); failingApi.onlineWorkspaceList = async () => [{ id: '11', name: view.name, myRole: 'OWNER', createdAt: '2026-11-01T00:00:00Z' }];
    failingApi.onlineWorkspaceOpen = async () => view; failingApi.onlineWorkspaceActivate = async () => {}; failingApi.onlineTreeView = async () => view; failingApi.onlineCollaboration = api.onlineCollaboration;
    failingApi.onlineExecution = async input => input.operation === 'assets' ? { project: projectAsset, problems: [], assets: { ...scope, format: 'contract-files-v1', contractProjectId: projectAsset.id, version: '12', manifestHash: 'c'.repeat(64), files: [] } } : input.operation === 'agents' ? { defaultAgentId: null, canManageScripts: false, policy: structuredClone(defaultPolicyConfig), policyVersion: '1', agents: [] } : input.operation === 'materials' ? { credentials: [], attachments: [] } : [];
    const wrapper = await mountApp(flow === 'entry' ? document.body : undefined);
    try {
      const online = wrapper.findComponent(OnlineLoginDialog).props('online'); online.addProfile('http://127.0.0.1:8080', 'Member'); await online.login('alice', 'password8'); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
      await wrapper.findComponent(ProjectTabs).props('tabs').openProjectTab({ kind: 'online', workspaceId: '11', name: view.name }, { id: '33', name: projectAsset.name }); await flushPromises();
      await vi.waitFor(() => expect(wrapper.findComponent(OnlineProjectAssets).exists()).toBe(true)); if (flow === 'entry-en') initI18n().setLocale('en');
      await wrapper.get('[data-testid="project-tools"]').trigger('click');
      expect(expectBody('collaboration-entry').text()).toBe(flow === 'entry-en' ? 'Collaboration and sharing' : '协作与分享');
      await expectBody('collaboration-entry').trigger('click'); await flushPromises();
      expect(wrapper.findComponent(CollaborationPanel).exists()).toBe(true); expect(api.calls.map(call => call.operation)).toEqual(['activate', 'access', 'history', 'publications']);
      expect(wrapper.findComponent(CollaborationPanel).text()).toContain('40');
      if (flow === 'late-reopen') {
        const store=wrapper.getComponent(CollaborationPanel).props('collaboration');
        const access=store.access!;
        store.preview=serverPreview() as typeof store.preview;
        let send!:()=>void, answer!:()=>void;
        const sending=new Promise<void>(r=>{send=r}), checking=new Promise<void>(r=>{answer=r});
        api.override(async input=>{
          if(input.operation==='confirm-publication'){await sending;return {stage:'published',publication:publishedItem()};}
          if(input.operation==='access'){await checking;return {stage:'access',access};}
        });
        const submitting=store.confirmPublication();
        await store.close();await flushPromises();
        await wrapper.get('[data-testid="project-tools"]').trigger('click');
        await expectBody('collaboration-entry').trigger('click');await flushPromises();
        expect(api.calls.at(-1)?.operation).toBe('access');
        expect(store.visible).toBe(false);
        await wrapper.get('[data-testid="topbar-home"]').trigger('click');await flushPromises();
        answer();await flushPromises();
        expect.soft(store.visible).toBe(false);
        expect.soft(wrapper.findComponent(CollaborationPanel).exists()).toBe(false);
        send();await submitting;
        expect(store.visible).toBe(false);
        expect(api.calls.filter(call=>call.operation==='confirm-publication')).toHaveLength(1);
      }
      if (flow === 'entry') {
        const panel = wrapper.get('.collaboration-panel');
        await panel.trigger('keydown', { key: 'Escape', isComposing: true });
        expect(wrapper.findComponent(CollaborationPanel).exists()).toBe(true);
        await panel.trigger('keydown', { key: 'Escape' }); await flushPromises();
        expect(wrapper.findComponent(CollaborationPanel).exists()).toBe(false);
        expect(document.activeElement).toBe(wrapper.get('[data-testid="project-tools"]').element);
      }
      if (flow === 'session-change') { online.clearLoginState(); await flushPromises(); expect(wrapper.findComponent(CollaborationPanel).exists()).toBe(false); expect(api.calls.at(-1)?.operation).toBe('cancel-preview'); }
      if (flow === 'navigation') { await wrapper.get('[data-testid="topbar-home"]').trigger('click'); await flushPromises(); expect(wrapper.findComponent(CollaborationPanel).exists()).toBe(false); expect(api.calls.at(-1)?.operation).toBe('cancel-preview'); }
      if (flow === 'online-local') {
        await wrapper.findComponent(CollaborationPanel).props('collaboration').close(); online.execution.localResult = { location: { kind: 'local' }, runId: '40000000-0000-4000-8000-000000000019', snapshotId: '66', manifestHash: 'a'.repeat(64), runtimeCompatibilityId: 'recorded', scriptTimeoutMs: 3000, output: { kind: 'suite', result: collaborationRunFixture() } }; await flushPromises();
        online.execution.resultSelection = { kind: 'local', runId: online.execution.localResult!.runId };
        await wrapper.get('[data-testid="rail-run"]').trigger('click'); await flushPromises();
        await wrapper.get('[data-testid="run-pane-records"]').trigger('click'); await flushPromises();
        const count = api.calls.length; await wrapper.get('[data-testid="collaboration-publish-result"]').trigger('click'); await flushPromises(); expect(api.calls.slice(count)).toEqual([{ operation: 'preview-local', context: { serverId: 'http://127.0.0.1:8080/api/v1', ownerId: '7', scope }, source: { kind: 'online-local', runId: '40000000-0000-4000-8000-000000000019' }, title: '本机执行报告' }]); expect(wrapper.findComponent(CollaborationPanel).text()).toContain('Selected safe report');
      }
      if (flow === 'local-target') {
        await openLocalDir(wrapper); await clickApiAndWait(wrapper); await wrapper.get('[data-testid="rail-run"]').trigger('click'); await flushPromises(); const run = wrapper.findComponent(RunView).props('run'); run.result = collaborationRunFixture(); await flushPromises(); await wrapper.get('[data-testid="collaboration-publish-current"]').trigger('click'); await flushPromises(); const count = api.calls.length;
        await vi.waitFor(() => expect(wrapper.find('[data-testid="collaboration-target-picker"]').exists()).toBe(true));
        const context = { serverId: 'http://127.0.0.1:8080/api/v1', ownerId: '7', scope };
        await wrapper.get('[data-testid="collaboration-target"]').setValue('33');
        await flushPromises();
        expect(api.calls.slice(count)).toEqual([{ operation: 'access', context, input: {} }]);
        await wrapper.get('[data-testid="collaboration-prepare-local"]').trigger('click');
        await flushPromises();
        expect(api.calls.slice(count).map(call => call.operation)).toEqual(['access', 'preview-local']);
        const preview = api.calls.at(-1);
        expect(preview).toMatchObject({ operation: 'preview-local', context,
          source: { kind: 'current', expectedReportDigest: expect.stringMatching(/^[a-f0-9]{64}$/) } });
        if (preview?.operation !== 'preview-local' || preview.source.kind !== 'current') throw new Error('Missing local preview');
        expect(preview.source.project.projectId).not.toBe(scope.projectId);
      }
    } finally { wrapper.unmount(); initI18n().setLocale('zh-CN'); for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) }); }
  });
  it.each(['return', 'leave', 'revoked', 'job-deleted', 'other-tab'] as const)('C06 follows a notification across real project tabs during a delayed load and honors %s', async action => {
    const asset = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const projects = ['33', '44', '55'].map(id => ({ id, groupId: '22', name: 'Project ' + id, myRole: 'EDITOR' as const }));
    const view = { workspaceId: '11', name: 'Notification workspace', myRole: 'OWNER' as const, projects,
      tree: onlineTreeToDto({workspaceId: '11', rootVersion: 1, files: [], projects}, 'Notification workspace') };
    const fixture = NotificationPageSchema.parse(JSON.parse(readFileSync(resolve('../../server/src/test/resources/notifications/center.json'), 'utf8')));
    const event = { ...fixture.items[0]!, workspaceId: '11', projectId: '44', link: '/workspaces/11/projects/44/schedules/6',
      jobId: '701', executionId: '702', scheduleName: 'Original notification' };
    const names = ['onlineLogin', 'onlineWorkspaceList', 'onlineWorkspaceOpen', 'onlineWorkspaceActivate', 'onlineTreeView', 'onlineExecution', 'onlineScheduling'] as const;
    const originals = new Map(names.map(name => [name, failingApi[name]]));
    const operations: string[] = [];
    let finishLoad = () => {};
    const loading = new Promise<void>(resolve => { finishLoad = resolve; });
    failingApi.onlineLogin = async () => ({ expiresAt: '2099-01-01T00:00:00Z', user: { id: '7', username: 'alice', displayName: 'Member' } });
    failingApi.onlineWorkspaceList = async () => [{ id: '11', name: view.name, myRole: 'OWNER', createdAt: '2026-11-01T00:00:00Z' }];
    failingApi.onlineWorkspaceOpen = async () => view;
    failingApi.onlineWorkspaceActivate = async () => {};
    failingApi.onlineTreeView = async () => view;
    failingApi.onlineExecution = async input => {
      const scope = input.context.scope;
      operations.push(input.operation + '/' + scope.projectId);
      if (input.operation === 'assets') {
        if (scope.projectId === '44') {
          await loading;
          if (action === 'revoked' || action === 'other-tab') throw new Error('forbidden');
        }
        return { project: asset, problems: [], assets: { ...scope, format: 'contract-files-v1', contractProjectId: asset.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
      }
      if (input.operation === 'agents') return { defaultAgentId: null, canManageScripts: false, policy: structuredClone(defaultPolicyConfig), policyVersion: '1', agents: [] };
      if (input.operation === 'materials') return { credentials: [], attachments: [] };
      if (input.operation === 'list') return [];
      if (input.operation === 'status') return { jobId: '701', executionId: '702', agentId: '5', scope, state: 'running', cancelState: 'none', executionReleased: false, canCancel: false, view: 'active-status' };
      throw new Error(input.operation);
    };
    failingApi.onlineScheduling = async input => {
      operations.push(input.operation + '/' + input.context.scope.projectId);
      if (input.operation === 'notifications') return { items: [event], nextBeforeId: null };
      if (input.operation === 'originalJob') {
        expect([input.context.scope.projectId, input.jobId, input.executionId]).toEqual(['44', '701', '702']);
        if (action === 'job-deleted') throw new Error('job_not_found');
        return { jobId: input.jobId, executionId: input.executionId, agentId: '5' };
      }
      throw new Error(input.operation);
    };
    const wrapper = await mountApp();
    const online = wrapper.findComponent(OnlineLoginDialog).props('online');
    try {
      online.addProfile('http://127.0.0.1:8080', 'Member');
      await online.login('alice', 'password8'); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
      await wrapper.findComponent(ProjectTabs).props('tabs').openProjectTab({ kind: 'online', workspaceId: '11', name: view.name }, projects[0]!);
      await vi.waitFor(() => expect(online.execution.project).toBeTruthy());
      await wrapper.get('[data-testid="rail-run"]').trigger('click');
      await wrapper.get('[data-testid="run-pane-notifications"]').trigger('click');
      await vi.waitFor(() => expect(wrapper.find('[data-testid="notification-run"]').exists()).toBe(true));
      (wrapper.get('.event-scroll').element as HTMLElement).scrollTop = 27;
      await wrapper.get('[data-testid="notification-run"]').trigger('click');
      await vi.waitFor(() => expect(operations).toContain('assets/44'));
      expect(wrapper.get('[data-testid="rail-run"]').attributes('aria-current')).toBe('page');
      if (action === 'leave') await wrapper.get('[data-testid="rail-api"]').trigger('click');
      if (action === 'other-tab') await wrapper.findComponent(ProjectTabs).props('tabs').openProjectTab({kind:'online', workspaceId:'11', name:view.name}, projects[2]!);
      finishLoad(); await flushPromises();
      if (action === 'leave' || action === 'other-tab') {
        expect(wrapper.get('[data-testid="rail-api"]').attributes('aria-current')).toBe('page');
        expect(online.execution.context?.scope.projectId).toBe(action === 'leave' ? '44' : '55');
        expect(operations).not.toContain('originalJob/44');
        expect(online.execution.resultSelection).toBeNull();
      } else {
        if (action === 'return') {
          await vi.waitFor(() => expect(online.execution.resultSelection).toMatchObject({kind:'agent', job:{ jobId:'701', executionId:'702', view:'active-status' }}));
          expect(wrapper.get('[data-testid="run-pane-records"]').attributes('aria-current')).toBe('page');
          await wrapper.get('[data-testid="nav-back"]').trigger('click');
        }
        await vi.waitFor(() => expect(wrapper.get('.notifications article[aria-current="true"]').text()).toContain('Original notification'));
        expect(online.execution.context?.scope.projectId).toBe('33');
        expect(wrapper.get('.notifications article[aria-current="true"]').text()).toContain('站内未读');
        expect((wrapper.get('.event-scroll').element as HTMLElement).scrollTop).toBe(27);
        if (action !== 'return') expect(wrapper.get('.notifications [role="alert"]').text()).toContain('关联记录已不可用');
      }
      expect(operations.some(op => /^(run|report|markNotificationRead)\//.test(op))).toBe(false);
    } finally {
      finishLoad(); online.execution.setVisible(false); wrapper.unmount();
      for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) });
    }
  });
  it('T11 prepares the actual App online member editor through the one shared AI store', async () => {
    const fixture = createAiBusinessFixture(); const names = ['aiSettingsRead', 'aiCatalogReload', 'aiPrepareAssistance', 'aiStart', 'aiCancel', 'onAiProgress', 'aiInspectChoices', 'onlineLogin', 'onlineWorkspaceList', 'onlineWorkspaceOpen', 'onlineWorkspaceActivate', 'onlineTreeView', 'onlineExecution'] as const;
    const originals = new Map(names.map(name => [name, failingApi[name]]));
    for (const name of names.slice(0, 7)) Object.assign(failingApi, { [name]: fixture.api[name] });
    const projectAsset = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const scope = { workspaceId: '11', groupId: '22', projectId: '33' };
    const projects = [{ id: '33', groupId: '22', name: projectAsset.name, myRole: 'EDITOR' as const }];
    const view = { workspaceId: '11', name: 'Typed member fixture', myRole: 'OWNER' as const,
      projects, tree: onlineTreeToDto({ workspaceId: '11', rootVersion: 1, files: [], projects }, 'Typed member fixture') };
    failingApi.onlineLogin = async () => ({ expiresAt: '2026-11-01T00:00:00.000Z', user: { id: '7', username: 'alice', displayName: 'Synthetic member' } });
    failingApi.onlineWorkspaceList = async () => [{ id: '11', name: view.name, myRole: 'OWNER', createdAt: '2026-10-31T00:00:00.000Z' }];
    failingApi.onlineWorkspaceOpen = async () => view; failingApi.onlineWorkspaceActivate = async () => {}; failingApi.onlineTreeView = async () => view;
    failingApi.onlineExecution = async input => {
      if (input.operation === 'assets') return { project: projectAsset, problems: [], assets: { ...scope, format: 'contract-files-v1', contractProjectId: projectAsset.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
      if (input.operation === 'agents') return { defaultAgentId: null, canManageScripts: false, policy: structuredClone(defaultPolicyConfig), policyVersion: '1', agents: [] };
      if (input.operation === 'materials') return { credentials: [], attachments: [] };
      if (input.operation === 'list') return [];
      throw new Error('unexpected-online-test-action');
    };
    const wrapper = await mountApp();
    try {
      const online = wrapper.findComponent(OnlineLoginDialog).props('online');
      online.addProfile('http://127.0.0.1:8080', 'Synthetic member fixture'); await online.login('alice', 'password8'); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
      const project = online.projects[0]!; const tabs = wrapper.findComponent(ProjectTabs).props('tabs');
      await tabs.openProjectTab({ kind: 'online', workspaceId: online.activeWorkspace!.id, name: online.activeWorkspace!.name }, { id: project.id, name: project.name });
      await flushPromises();
      expect(online.execution.context).toEqual({ serverId: 'http://127.0.0.1:8080/api/v1', ownerId: '7', scope });
      await vi.waitFor(() => expect(wrapper.findComponent(OnlineProjectAssets).exists()).toBe(true));
      await vi.waitFor(() => expect(online.execution.project).not.toBeNull());
      const adapter = wrapper.findComponent(OnlineProjectAssets).props('adapter');
      const entry = adapter.apiEntries()[0]!; await adapter.editor.load(entry.locator);
      const ai = wrapper.findComponent(AiSuggestionsDrawer).props('ai'); await ai.fetchSuggestions();
      expect(fixture.prepared[0]?.selection.source).toEqual({ kind: 'online', context: JSON.parse(JSON.stringify(online.execution.context)) });
      expect(fixture.prepared[0]?.selection.business).toMatchObject({ purpose: 'case-suggestion', target: { apiId: entry.locator.apiId } });
    } finally { wrapper.unmount(); for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) }); }
  });
  it('navigates back from an original job to the same schedule history without submitting a job', async () => {
    const fixture = await mountOnlineRequestApp(true);
    const { wrapper, online } = fixture;
    const saved = scheduleView();
    const page = ScheduleHistoryPageSchema.parse(JSON.parse(readFileSync(resolve('../../server/src/test/resources/scheduling/job-history.json'), 'utf8')));
    const scheduling = failingApi.onlineScheduling;
    const execution = failingApi.onlineExecution;
    const reads: string[] = [];
    const reviews: Array<[string, string]> = [];
    const unexpected: string[] = [];
    const click = async (id: string) => {
      await wrapper.get('[data-testid="' + id + '"]').trigger('click');
      await flushPromises();
    };
    try {
      failingApi.onlineScheduling = async input => {
        if (input.operation === 'options') return scheduleOptions();
        if (input.operation === 'list') return { items: [saved], nextBeforeId: null };
        if (input.operation === 'detail') return saved;
        if (input.operation === 'review') {
          reviews.push([input.id, input.expectedVersion]);
          return { id: saved.id, version: saved.version, snapshotId: saved.execution.snapshotId,
            snapshotVersion: saved.snapshotVersion, manifestHash: saved.manifestHash,
            targetName: 'Workflow A', environment: null, destinations: [] };
        }
        if (input.operation === 'history') {
          const { workspaceId, projectId } = input.context.scope;
          const owner = { workspaceId, projectId, scheduleId: input.id };
          return { ...page, ...owner, items: page.items.map(item => ({ ...item, ...owner, materials: { ...item.materials, projectId: owner.projectId } })) };
        }
        if (input.operation === 'originalJob') {
          reads.push(input.jobId + '/' + input.executionId);
          return { jobId: input.jobId, executionId: input.executionId, agentId: '5' };
        }
        unexpected.push(input.operation);
        throw new Error(input.operation);
      };
      failingApi.onlineExecution = async input => {
        if (input.operation !== 'status') {
          if (!['assets', 'list', 'agents', 'materials'].includes(input.operation)) unexpected.push(input.operation);
          return execution(input);
        }
        return { jobId: input.runId, executionId: '79', agentId: '5', scope: input.context.scope,
          state: 'running', cancelState: 'none', executionReleased: false, canCancel: false, view: 'active-status' };
      };
      await click('rail-run');
      await click('run-pane-schedules');
      await click('schedule-open');
      await click('schedule-history-open');
      await click('schedule-original-report');
      expect(online.execution.resultSelection).toMatchObject({ kind: 'agent', job: { jobId: '78', executionId: '79' } });
      expect(wrapper.get('[data-testid="run-pane-records"]').attributes('aria-current')).toBe('page');
      await click('nav-back');
      expect(wrapper.get('[data-testid="run-pane-schedules"]').attributes('aria-current')).toBe('page');
      expect(online.schedules.selected?.id).toBe(saved.id);
      await click('schedule-original-report');
      expect(wrapper.get('[data-testid="run-pane-records"]').attributes('aria-current')).toBe('page');
      expect(reads).toEqual(['78/79', '78/79']);
      expect(reviews.length).toBeGreaterThan(0);
      for (const review of reviews) expect(review).toEqual([saved.id, saved.version]);
      expect(unexpected).toEqual([]);
    } finally {
      failingApi.onlineScheduling = scheduling;
      failingApi.onlineExecution = execution;
      online.execution.setVisible(false);
      fixture.dispose();
    }
  });

  it.each(["edit","raw","saving"])("retains online stress %s on Home and protects project close and application exit", async mode => {
    const registration = vi.spyOn(failingApi, "onDirtyCheck");
    const fixture = await mountOnlineRequestApp(true);
    const {wrapper,tabs,online} = fixture;
    const dirty = registration.mock.calls.at(-1)![0];
    registration.mockRestore();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    let finish: (() => void) | undefined;
    try {
      await wrapper.get('[data-testid="rail-test"]').trigger("click"); await flushPromises();
      await wrapper.get('[data-testid="test-tab-stress"]').trigger("click"); await flushPromises();
      await wrapper.get('[data-plan-id="saved"]').trigger("click");
      const id = tabs.activeTabId!;
      expect(tabs.projectHasDrafts(id)).toBe(false);
      expect(dirty()).toBe(false);
      const name = wrapper.get<HTMLInputElement>('[data-testid="online-stress-name"]');
      if (mode === "raw") {
        await wrapper.get('[data-testid="online-stress-advanced"]').trigger("click");
        await wrapper.get('[data-testid="stress-add-input"]').trigger("click");
        await wrapper.findAll('[data-testid="online-stress-panel"] .input-row input')[1]!.setValue("alpha");
      } else await name.setValue("Draft");
      if (mode === "saving") {
        const port = failingApi.onlineExecution;
        failingApi.onlineExecution = async input => {
          if (input.operation !== "saveProject") return port(input);
          await new Promise<void>(resolve => {finish = resolve;});
          return {...online.execution.view!,project:input.project,assets:{...online.execution.view!.assets,version:"2"}};
        };
        await wrapper.get('[data-testid="online-stress-save"]').trigger("click"); await flushPromises();
        expect(finish).toBeTypeOf("function");
        await name.setValue("Saved");
      }
      expect.soft(tabs.projectHasDrafts(id)).toBe(true);
      expect.soft(dirty()).toBe(true);
      await wrapper.get('[data-testid="topbar-home"]').trigger("click"); await flushPromises();
      if (mode === "saving") {
        expect(tabs.activeTabId).toBe(id);
        expect(wrapper.get('[data-testid="online-stress-name"]').element).toBe(name.element);
        expect(wrapper.get('[data-testid="tab-close-0"]').attributes("disabled")).toBeDefined();
        await tabs.closeTab(id);
        await expect(tabs.closeWorkspaceTabs(tabs.activeTab!.workspaceRef)).resolves.toBe(false);
        expect(tabs.activeTabId).toBe(id);
        finish!(); await flushPromises();
        expect(name.element.value).toBe("Saved");
        expect(tabs.projectHasDrafts(id)).toBe(true);
      } else {
        expect(tabs.selectedPage.kind).toBe("home");
        expect(ask).not.toHaveBeenCalled();
        expect(tabs.projectHasDrafts(id)).toBe(true);
        expect(dirty()).toBe(true);
        await wrapper.get('[data-testid="project-tab-0"]').trigger("click"); await flushPromises();
        await vi.waitFor(()=>expect(wrapper.get<HTMLInputElement>('[data-testid="online-stress-name"]').element.value).toBe(mode==="edit"?"Draft":"Saved"));
        await wrapper.get('[data-testid="tab-close-0"]').trigger("click"); await flushPromises();
        expect(expectBody("close-review").exists()).toBe(true);
        await expectBody("dialog-cancel").trigger("click"); await flushPromises();
        expect(tabs.activeTabId).toBe(id);
        if (mode === "raw") expect(wrapper.findAll<HTMLInputElement>('[data-testid="online-stress-panel"] .input-row input')[1]!.element.value).toBe("alpha");
      }
      if (mode !== "saving") {
        await wrapper.get('[data-testid="tab-close-0"]').trigger("click"); await flushPromises();
        await expectBody("dialog-confirm").trigger("click");
        await vi.waitFor(() => expect(tabs.tabs).toHaveLength(0));
        expect(ask).not.toHaveBeenCalled();
      } else {
        await wrapper.get('[data-testid="online-stress-cancel"]').trigger("click"); await flushPromises();
        expect(tabs.projectHasDrafts(id)).toBe(false); expect(dirty()).toBe(false);
        await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      }
      await flushPromises();
      expect(tabs.selectedPage.kind).toBe("home");
      expect(dirty()).toBe(false);
    } finally { finish?.(); ask.mockRestore(); fixture.dispose(); }
  });
  it('returns to the same online response contract without sending, losing edits or duplicating the tab', async()=>{
    const fixture=await mountOnlineRequestApp();
    const {wrapper,online,firstPath}=fixture;
    const click=async (id:string)=>{await wrapper.get('[data-testid="'+id+'"]').trigger('click');await flushPromises()};
    try {
      await click("online-response-tab");
      await click("response-add");await click("response-add");
      const responses=online.editorApi!.contract.responses;
      expect(responses).toHaveLength(2);
      const selected=()=> (wrapper.get('[data-testid="response-select"]').element as HTMLSelectElement).value;
      expect(selected()).toBe(responses[1]!.id);
      await click("tree-response-toggle");
      const rows=wrapper.findAll('[data-testid="tree-response"]');
      expect(rows).toHaveLength(2);
      await rows[0]!.trigger("click");await flushPromises();
      expect(selected()).toBe(responses[0]!.id);
      await click("tree-api");
      expect(wrapper.find('[data-testid="response-select"]').exists()).toBe(false);
      await click("nav-back");
      await vi.waitFor(()=>expect(selected()).toBe(responses[0]!.id));
      await click("nav-forward");
      await vi.waitFor(()=>expect(wrapper.find('[data-testid="response-select"]').exists()).toBe(false));
      expect(online.editorPath).toBe(firstPath);
      expect(online.editorApi!.contract.responses).toEqual(responses);
      expect(online.editorDirty).toBe(true);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(1);
      const openSecond = async () => {
        await wrapper.get('[data-testid="tree-api"][data-node-id="'+fixture.secondPath+'"]').trigger("click");
        await vi.waitFor(()=>expect(online.editorPath).toBe(fixture.secondPath));
        await flushPromises();
      };
      await openSecond();
      await click("tree-response");
      await vi.waitFor(()=>expect(selected()).toBe(responses[0]!.id));
      await click("nav-back");
      await vi.waitFor(()=>expect(online.editorPath).toBe(fixture.secondPath));
      await click("nav-forward");
      await vi.waitFor(()=>expect(selected()).toBe(responses[0]!.id));
      await openSecond();
      responses.shift();
      await click("nav-back");
      expect(online.editorPath).toBe(fixture.secondPath);
      expect(wrapper.find('[data-testid="response-select"]').exists()).toBe(false);
    }finally{fixture.dispose()}
  });
  it('online request activation selects the first API once, preserves the closed-tab empty state and wires the directory picker', async () => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, online, tabs, firstPath, secondPath } = fixture;
    const selectedPath = () => wrapper.find('.node.selected [data-testid="tree-api"]').attributes('data-node-id');
    try {
      expect(online.editorPath).toBe(firstPath);
      await vi.waitFor(() => expect(selectedPath()).toBe(firstPath));
      expect(wrapper.findAll('[data-testid="online-api-editor"]')).toHaveLength(1);
      expect(wrapper.find('.api-picker').exists()).toBe(false);

      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-close').trigger('click');
      await flushPromises();
      expect(online.editorPath).toBeNull();
      expect(wrapper.find('[data-testid="online-project-api-empty"]').exists()).toBe(true);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(0);
      // Closing the last saved tab changes buffers, but must not retrigger initial activation.
      await flushPromises();
      expect(online.editorPath).toBeNull();
      const tabId = tabs.activeTabId!;
      tabs.activateHome(); await flushPromises();
      await tabs.activateTab(tabId);
      await vi.waitFor(() => expect(wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').attributes('disabled')).toBeUndefined());
      await flushPromises();
      expect(online.editorPath).toBeNull();
      expect(wrapper.find('[data-testid="online-project-api-empty"]').exists()).toBe(true);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(0);
      const picker = wrapper.findAll('.api-picker button').find(button => button.text().includes('Second request'))!;
      await picker.trigger('click');
      await vi.waitFor(() => expect(online.editorPath).toBe(secondPath));
      await vi.waitFor(() => expect(selectedPath()).toBe(secondPath));
      expect(wrapper.find('.api-picker').exists()).toBe(false);
      expect(wrapper.get('[data-testid="online-editor-name"]').element).toHaveProperty('value', 'Second request');
    } finally { fixture.dispose(); }
  });

  it.each(['saved', 'new'])('online request activation protects edits in an inactive protocol for a %s tab', async kind => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, tabs } = fixture;
    const selectProtocol = async (protocol: string) => {
      await wrapper.get('[data-testid="online-editor-protocol"]').trigger('click');
      await flushPromises();
      await expectBody('request-protocol-' + protocol).trigger('click');
      await flushPromises();
    };
    const close = () => wrapper.get(kind === 'new' ? '[data-testid="online-draft-cancel"]' : '[aria-label="关闭 First request"]').trigger('click');
    try {
      if (kind === 'new') await wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').trigger('click');
      await selectProtocol('soap');
      await selectProtocol('http');
      expect(tabs.projectHasDrafts(tabs.activeTabId!)).toBe(false);
      await selectProtocol('soap');
      await wrapper.get('[data-testid="online-tab-body"]').trigger('click');
      await wrapper.get('[data-testid="body-content"]').setValue('<unsaved/>');
      await selectProtocol('http');
      expect(tabs.projectHasDrafts(tabs.activeTabId!)).toBe(true);
      await close();
      await expectBody('dialog-cancel').trigger('click');
      await wrapper.get('[data-testid="tab-close-0"]').trigger('click');
      await expectBody('dialog-cancel').trigger('click');
      await selectProtocol('soap');
      expect(wrapper.get('[data-testid="body-content"]').element).toHaveProperty('value', '<unsaved/>');
      await wrapper.get('[data-testid="body-content"]').setValue('');
      await selectProtocol('http');
      expect(tabs.projectHasDrafts(tabs.activeTabId!)).toBe(false);
      await close();
      expect(bodyFind('dialog-confirm')).toBeNull();
    } finally { fixture.dispose(); }
  });

  it('online request activation blocks saved request and project close while a write is awaiting verification', async () => {
    const registration = vi.spyOn(failingApi, 'onDirtyCheck');
    const fixture = await mountOnlineRequestApp();
    const checkBeforeExit = registration.mock.calls.at(-1)![0];
    registration.mockRestore();
    const { wrapper, online, tabs, firstPath, secondPath } = fixture;
    const original = failingApi.onlineExecution;
    let finish!: () => void;
    const checking = new Promise<void>(resolve => { finish = resolve; });
    const writes: string[] = [];
    failingApi.onlineExecution = async input => {
      if (input.operation !== 'saveAssetEdit') return original(input);
      writes.push(input.intentId);
      if (!input.verifyOnly) return writes.length === 1 ? { status: 'unknown' }
        : { status: 'saved', disposition: 'converged', view: online.execution.view! };
      await checking;
      return { status: 'saved', disposition: 'recovered', view: online.execution.view! };
    };
    try {
      await wrapper.get('[data-testid="online-save-btn"]').trigger('click');
      await flushPromises();
      const close = () => wrapper.get('[aria-label="关闭 First request"]');
      const project = tabs.activeTabId!;
      await online.selectNode('api', secondPath);
      await online.saveApi(); await flushPromises();
      expect(online.execution.saveFeedback?.status).toBe('saved');
      expect(close().attributes('disabled')).toBeDefined();
      expect(wrapper.get('[aria-label="关闭 Second request"]').attributes('disabled')).toBeUndefined();
      await online.selectNode('api', firstPath); await flushPromises();
      expect(online.execution.saveFeedback?.status).toBe('unknown');
      for (const state of ['pending', 'verifying']) {
        if (state === 'verifying') await wrapper.get('[data-testid="online-verify-save"]').trigger('click');
        expect(checkBeforeExit()).toBe(true);
        expect(close().attributes('disabled')).toBeDefined();
        expect(wrapper.get('[data-testid="tab-close-0"]').attributes('disabled')).toBeDefined();
        await wrapper.get('[role="tab"][aria-label*="First request"]').trigger('keydown', { key: 'Delete' });
        await tabs.closeTab(project);
        expect(tabs.activeTabId).toBe(project);
        expect(online.editorPath).toBe(firstPath);
      }
      finish(); await flushPromises();
      expect(writes).toEqual([expect.any(String), expect.any(String), writes[0]]);
      expect(writes[1]).not.toBe(writes[0]);
      expect(checkBeforeExit()).toBe(false);
      expect(close().attributes('disabled')).toBeUndefined();
      expect(wrapper.get('[data-testid="tab-close-0"]').attributes('disabled')).toBeUndefined();
    } finally { finish(); fixture.dispose(); }
  });

  it('online request activation blocks project and request close until a draft write is verified', async () => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, tabs, online } = fixture;
    const tab = tabs.activeTabId!;
    const original = failingApi.onlineExecution;
    let finish!: () => void;
    const writing = new Promise<void>(resolve => { finish = resolve; });
    failingApi.onlineExecution = async input => {
      if (input.operation !== 'directoryWrite') return original(input);
      if (input.verifyOnly) return { status: 'unknown', view: online.execution.view! };
      await writing;
      return { status: 'unknown' };
    };
    try {
      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').trigger('click');
      await wrapper.get('[data-testid="online-editor-name"]').setValue('Verify draft');
      await wrapper.get('[data-testid="online-save-btn"]').trigger('click');
      for (const state of ['writing', 'pending']) {
        if (state === 'pending') { finish(); await flushPromises(); }
        expect(wrapper.get('[data-testid="online-draft-cancel"]').attributes('disabled')).toBeDefined();
        expect(wrapper.get('[aria-label="关闭 Verify draft"]').attributes('disabled')).toBeDefined();
        expect(wrapper.get('[data-testid="tab-close-0"]').attributes('disabled')).toBeDefined();
        await tabs.closeTab(tab);
        expect(tabs.activeTabId).toBe(tab);
      }
      await wrapper.get('[data-testid="online-draft-verify"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="online-draft-verify"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="online-editor-name"]').element).toHaveProperty('value', 'Verify draft');
      await wrapper.get('[data-testid="tab-close-0"]').trigger('click');
      await expectBody('dialog-cancel').trigger('click');
      expect(tabs.activeTabId).toBe(tab);
      await wrapper.get('[data-testid="tab-close-0"]').trigger('click');
      await expectBody('dialog-confirm').trigger('click');
      await vi.waitFor(() => expect(tabs.tabs).toHaveLength(0));
      expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(false);
    } finally { finish(); fixture.dispose(); }
  });

  it("RA-23 lists and reopens each saved API buffer and new request independently after project close cancellation", async () => {
    const registration = vi.spyOn(failingApi, "onDirtyCheck");
    const fixture = await mountOnlineRequestApp();
    const check = registration.mock.calls.at(-1)![0];
    registration.mockRestore();
    const { wrapper, online, secondPath, firstPath } = fixture;
    const name = () => wrapper.get('[data-testid="online-editor-name"]');
    const path = () => wrapper.get('[data-testid="online-editor-url"]');
    try {
      await name().setValue("Changed one"); await path().setValue("/mine-one");
      await wrapper.findAll('[data-testid="tree-api"]').find(row => row.attributes("data-node-id") === secondPath)!.trigger("click");
      await vi.waitFor(() => expect(online.editorPath).toBe(secondPath));
      await name().setValue("Changed two"); await path().setValue("/mine-two");
      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').trigger("click");
      await name().setValue("New request"); await path().setValue("/new");
      expect(check()).toBe(true);
      expect(wrapper.get('[data-testid="nav-dirty"]').text()).toContain("3");
      for (const [title, value, saved] of [["Changed one", "/mine-one", firstPath], ["Changed two", "/mine-two", secondPath], ["New request", "/new", ""]]) {
        await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
        const review = expectBody("close-review");
        for (const label of ["Changed one", "Changed two", "New request"]) expect(review.text()).toContain(label);
        await expectBody("dialog-cancel").trigger("click");
        await wrapper.get('[data-testid="nav-dirty"]').trigger("click");
        await vi.waitFor(() => expect(expectBody("nav-drafts").findAll(".draft-row")).toHaveLength(3));
        await expectBody("nav-drafts").findAll("button.name").find(row => row.text().includes(title))!.trigger("click");
        await vi.waitFor(() => expect(name().element).toHaveProperty("value", title));
        expect(path().element).toHaveProperty("value", value);
        if (saved) expect(online.editorPath).toBe(saved);
      }
    } finally { fixture.dispose(); }
  });

  it('online request activation protects edited drafts on form cancel, tab close and keyboard close', async () => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, online, tabs, firstPath } = fixture;
    const name = () => wrapper.get('[data-testid="online-editor-name"]');
    const path = () => wrapper.get('[data-testid="online-editor-url"]');
    const active = () => wrapper.get('[data-testid="online-request-tabs"] [role="tab"][aria-selected="true"]');
    const newDraft = () => wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').trigger('click');
    const cancel = () => wrapper.get('[data-testid="online-draft-cancel"]').trigger('click');
    try {
      await name().setValue('Edited saved request');
      await newDraft(); await path().setValue('/first-draft');
      await newDraft(); await name().setValue('Second draft'); await path().setValue('/second-draft');
      await cancel();
      expect(active().text()).toBe('Second draft');
      expect(expectBody('online-request-close-title').text()).toContain('Second draft');
      expect(expectBody('dialog-confirm').text()).toBe('放弃并关闭');
      expect(expectBody('dialog-cancel').text()).toBe('保留草稿');
      await expectBody('dialog-cancel').trigger('click');
      expect(path().element).toHaveProperty('value', '/second-draft');
      await wrapper.get('[aria-label="关闭 Second draft"]').trigger('click');
      await expectBody('dialog-cancel').trigger('keydown', { key: 'Escape', keyCode: 27 });
      expect(bodyFind('online-request-close-title')).toBeNull();
      expect(path().element).toHaveProperty('value', '/second-draft');
      await cancel();
      await expectBody('dialog-confirm').trigger('click');
      expect(wrapper.findAll('[data-testid^="online-request-draft-"]')).toHaveLength(1);
      expect(path().element).toHaveProperty('value', '/first-draft');
      await active().trigger('keydown', { key: 'Delete' });
      expect(expectBody('online-request-close-title').text()).toContain('自由请求');
      await expectBody('dialog-confirm').trigger('click');
      expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(false);
      expect(online.editorPath).toBe(firstPath);
      expect(name().element).toHaveProperty('value', 'Edited saved request');
      expect(tabs.projectHasDrafts(tabs.activeTabId!)).toBe(true);
      await active().trigger('keydown', { key: 'Delete' });
      expect(expectBody('online-request-close-title').text()).toContain('Edited saved request');
      await expectBody('dialog-confirm').trigger('click');
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(0);
      expect(tabs.projectHasDrafts(tabs.activeTabId!)).toBe(false);
    } finally { fixture.dispose(); }
  });

  it.each(['close', 'cancel'] as const)('online request activation keeps saved tabs when a draft is %s and preserves empty reentry after the final draft', async action => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, online, tabs, firstPath } = fixture;
    const openDraft = async () => {
      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').trigger('click');
      await vi.waitFor(() => expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(true));
    };
    const closeDraft = async () => {
      if (action === 'cancel') await wrapper.get('[data-testid="online-draft-cancel"]').trigger('click');
      else {
        const entry = wrapper.findAll('[data-testid="online-request-tabs"] .request-tab-entry').find(row => row.find('[data-testid^="online-request-draft-"]').exists())!;
        await entry.get('.request-tab-close').trigger('click');
      }
      expect(bodyFind('dialog-confirm')).toBeNull();
      await flushPromises();
    };
    try {
      await openDraft(); await closeDraft();
      expect(online.editorPath).toBe(firstPath);
      expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(false);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(1);
      expect(wrapper.find('[data-testid="online-project-api-empty"]').exists()).toBe(false);

      await openDraft();
      await wrapper.get('[data-testid="online-request-tabs"] [aria-label="关闭 First request"]').trigger('click');
      expect(online.editorPath).toBeNull();
      expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(true);
      await closeDraft();
      expect(wrapper.find('[data-testid="online-project-api-empty"]').exists()).toBe(true);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(0);
      const tabId = tabs.activeTabId!;
      tabs.activateHome(); await flushPromises();
      await tabs.activateTab(tabId);
      await vi.waitFor(() => expect(wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').attributes('disabled')).toBeUndefined());
      await flushPromises();
      expect(online.editorPath).toBeNull();
      expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="online-project-api-empty"]').exists()).toBe(true);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"]')).toHaveLength(0);
    } finally { fixture.dispose(); }
  });

  it('online request activation preserves the remembered API and visible new-request draft on project reentry', async () => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, online, tabs, secondPath } = fixture;
    try {
      const tabId = tabs.activeTabId!;
      const secondRow = wrapper.findAll('[data-testid="tree-api"]').find(row => row.attributes('data-node-id') === secondPath)!;
      await secondRow.trigger('click');
      await vi.waitFor(() => expect(online.editorPath).toBe(secondPath));
      tabs.activateHome(); await flushPromises();
      await tabs.activateTab(tabId);
      await vi.waitFor(() => expect(wrapper.find('[data-testid="online-api-editor"]').exists()).toBe(true));
      // A cached API renders before project reentry finishes refreshing its write baseline.
      await vi.waitFor(() => expect(wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').attributes('disabled')).toBeUndefined());
      expect(online.editorPath).toBe(secondPath);
      expect(wrapper.get('.node.selected [data-testid="tree-api"]').attributes('data-node-id')).toBe(secondPath);

      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-new').trigger('click');
      await wrapper.get('[data-testid="online-draft"] [data-testid="online-editor-name"]').setValue('Unfinished request');
      tabs.activateHome(); await flushPromises();
      await tabs.activateTab(tabId);
      await vi.waitFor(() => expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(true));
      await flushPromises();
      expect(wrapper.get('[data-testid="online-draft"] [data-testid="online-editor-name"]').element).toHaveProperty('value', 'Unfinished request');
      expect(wrapper.findAll('[data-testid="online-api-editor"]')).toHaveLength(1);
      expect(wrapper.findAll('[data-testid="online-request-tabs"] [role="tab"][aria-selected="true"]')).toHaveLength(1);
      expect(wrapper.get('[data-testid="online-request-tabs"] [role="tab"][aria-selected="true"]').text()).toContain('Unfinished request');
    } finally { fixture.dispose(); }
  });

  it.each([true, false])('does not flash the API picker during online reentry (retained editor: %s)', async retained => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, online, tabs, firstPath } = fixture;
    const onlineTabId = tabs.activeTabId!;
    const original = failingApi.onlineExecution;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    try {
      await openLocalDir(wrapper);
      if (!retained) delete online.sessions['11']!.buffers[firstPath];
      failingApi.onlineExecution = async input => {
        if (input.operation === 'agents') { waiting = true; await gate; }
        return original(input);
      };
      await tabs.activateTab(onlineTabId);
      await vi.waitFor(() => expect(waiting).toBe(true));
      await flushPromises();
      expect(online.execution.busy).toBe(true);
      expect(wrapper.find('.api-picker').exists()).toBe(false);
      expect(wrapper.find('[data-testid="online-project-api-empty"]').exists()).toBe(false);
      if (retained) {
        expect(online.editorPath).toBe(firstPath);
        expect(wrapper.get('[data-testid="online-editor-name"]').element).toHaveProperty('value', 'First request');
      } else {
        expect(wrapper.find('[data-testid="online-project-api-loading"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="online-api-editor"]').exists()).toBe(false);
      }
      expect(wrapper.get('[data-testid="online-project-assets"]').attributes('aria-busy')).toBe('true');
      release(); await flushPromises();
      await vi.waitFor(() => expect(online.execution.busy).toBe(false));
      expect(online.editorPath).toBe(firstPath);
      expect(wrapper.get('[data-testid="online-editor-name"]').element).toHaveProperty('value', 'First request');
      expect(wrapper.get('[data-testid="online-project-assets"]').attributes('aria-busy')).toBe('false');
    } finally { release(); failingApi.onlineExecution = original; fixture.dispose(); }
  });

  it('does not let an older online activation release a newer pending editor refresh', async () => {
    const fixture = await mountOnlineRequestApp();
    const { wrapper, online, tabs, firstPath } = fixture;
    const onlineTabId = tabs.activeTabId!;
    const original = failingApi.onlineExecution;
    const releases: Array<() => void> = [];
    const gates = Array.from({ length: 2 }, () => new Promise<void>(resolve => { releases.push(resolve); }));
    let waits = 0;
    try {
      await openLocalDir(wrapper);
      const localTabId = tabs.activeTabId!;
      failingApi.onlineExecution = async input => {
        if (input.operation === 'agents' && waits < gates.length) await gates[waits++];
        return original(input);
      };
      await tabs.activateTab(onlineTabId);
      await vi.waitFor(() => expect(waits).toBe(1));
      await tabs.activateTab(localTabId); await flushPromises();
      expect(wrapper.find('[data-testid="online-project-assets"]').exists()).toBe(false);
      await tabs.activateTab(onlineTabId);
      await vi.waitFor(() => expect(waits).toBe(2));
      releases[0]!(); await flushPromises();
      expect(wrapper.get('[data-testid="online-project-assets"]').attributes('aria-busy')).toBe('true');
      expect(online.editorPath).toBe(firstPath);
      expect(wrapper.find('.api-picker').exists()).toBe(false);
      releases[1]!(); await flushPromises();
      await vi.waitFor(() => expect(wrapper.get('[data-testid="online-project-assets"]').attributes('aria-busy')).toBe('false'));
      expect(online.editorPath).toBe(firstPath);
    } finally { for (const release of releases) release(); failingApi.onlineExecution = original; fixture.dispose(); }
  });

  it('opens the online directory draft above the compact sidebar and restores its rail trigger', async () => {
    const names = ['onlineLogin', 'onlineWorkspaceList', 'onlineWorkspaceOpen', 'onlineWorkspaceActivate', 'onlineTreeView', 'onlineExecution'] as const;
    const originals = new Map(names.map(name => [name, failingApi[name]]));
    const scope = { workspaceId: '11', groupId: '22', projectId: '33' };
    const projects = [{ id: '33', groupId: '22', name: 'Compact online project', myRole: 'EDITOR' as const }];
    const view = { workspaceId: '11', name: 'Team', myRole: 'VIEWER' as const,
      projects, tree: onlineTreeToDto({ workspaceId: '11', rootVersion: 1, files: [], projects }, 'Team') };
    failingApi.onlineLogin = async () => ({ expiresAt: '2099-01-01T00:00:00Z', user: { id: '7', username: 'alice', displayName: 'Member' } });
    failingApi.onlineWorkspaceList = async () => [{ id: '11', name: view.name, myRole: 'VIEWER', createdAt: '2026-11-01T00:00:00Z' }];
    failingApi.onlineWorkspaceOpen = async () => view;
    failingApi.onlineWorkspaceActivate = async () => {};
    failingApi.onlineTreeView = async () => view;
    failingApi.onlineExecution = async input => {
      if (input.operation === 'assets') return { project: null, problems: [], assets: { ...scope, format: null, contractProjectId: null, version: '0', manifestHash: 'a'.repeat(64), files: [] } };
      if (input.operation === 'agents') return { defaultAgentId: null, canManageScripts: false, policy: structuredClone(defaultPolicyConfig), policyVersion: '1', agents: [] };
      if (input.operation === 'materials') return { credentials: [], attachments: [] };
      if (input.operation === 'list') return [];
      throw new Error('Unexpected online write');
    };
    vi.stubGlobal('innerWidth', 640);
    const wrapper = await mountApp(document.body);
    try {
      const online = wrapper.findComponent(OnlineLoginDialog).props('online');
      online.addProfile('http://127.0.0.1:8080', 'Team');
      await online.login('alice', 'password8'); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
      await wrapper.findComponent(ProjectTabs).props('tabs').openProjectTab({ kind: 'online', workspaceId: '11', name: view.name }, projects[0]!);
      await vi.waitFor(() => expect(wrapper.find('[data-testid="online-directory-blank"]').exists()).toBe(true));
      const rail = wrapper.get('[data-testid="rail-directory"]');
      await rail.trigger('click');
      const create = wrapper.get('[data-testid="directory-create"]');
      await create.trigger('click');
      await expectBody('new-api').trigger('click');
      const draft = wrapper.get('[data-testid="online-draft"]');
      expect(draft.isVisible()).toBe(true);
      expect(rail.attributes('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(draft.get('[data-testid="online-editor-name"]').element);
      await draft.get('[data-testid="online-draft-cancel"]').trigger('click');
      expect(wrapper.find('[data-testid="online-draft"]').exists()).toBe(false);
      expect(document.activeElement).toBe(rail.element);
    } finally {
      wrapper.unmount(); vi.unstubAllGlobals();
      for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) });
    }
  });
  // Catches the composition root leaving its real AI operation/subscription alive after unmount.
  it('T11 disposes the shared App AI operation on unmount', async () => {
    const fixture = createAiBusinessFixture();
    const names = ['aiSettingsRead', 'aiCatalogReload', 'aiPrepareAssistance', 'aiStart', 'aiCancel', 'onAiProgress', 'aiInspectChoices'] as const;
    const originals = new Map(names.map(name => [name, failingApi[name]]));
    for (const name of names) Object.assign(failingApi, { [name]: fixture.api[name] });
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const cancelled: string[] = []; let operationId = '', detached = 0;
    const start = fixture.api.aiStart;
    failingApi.aiStart = async input => { operationId = input.operationId; const result = await start(input); await gate; return result; };
    failingApi.onAiProgress = () => () => { detached++; };
    failingApi.aiCancel = async input => { cancelled.push(input.operationId); return { cancelled: true }; };
    let pending: Promise<void> | undefined;
    const wrapper = await mountApp();
    try {
      await openLocalDir(wrapper); await clickApiAndWait(wrapper);
      const ai = wrapper.findComponent(AiSuggestionsDrawer).props('ai');
      await ai.fetchSuggestions(); pending = ai.confirmAssistance(); await flushPromises();
      expect(operationId).toMatch(/^[0-9a-f-]{36}$/);
      wrapper.unmount(); await flushPromises();
      expect(cancelled).toEqual([operationId]); expect(detached).toBe(1);
    } finally { release(); await pending; for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) }); }
  });

  it("R7 后续 AI 建议从标题、窄窗请求菜单和设计进入，缺模型时明确点击设置并回焦", async () => {
    const fixture = createAiBusinessFixture();
    const settings = vi.spyOn(failingApi, "aiSettingsRead").mockImplementation(async () =>
      ({ ...fixture.read(), models: [], connections: [], bindings: [] }));
    const catalog = vi.spyOn(failingApi, "aiCatalogReload").mockImplementation(fixture.api.aiCatalogReload);
    const inspect = vi.spyOn(failingApi, "aiInspectChoices").mockRejectedValue(
      new Error("Error invoking remote method 'ai:inspectChoices': Error: missing-model"),
    );
    const wrapper = await mountApp(document.body);
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const title = wrapper.get<HTMLElement>(".request-heading [data-testid='ai-suggest-btn']");
      title.element.focus();
      await title.trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-open-case-settings")).not.toBeNull());
      expect(bodyFind("ai-config-body")).toBeNull();
      await expectBody("ai-open-case-settings").trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-settings-for-suggestion")).not.toBeNull());
      expect(inspect).toHaveBeenLastCalledWith(expect.objectContaining({ operation: "capture", input: expect.objectContaining({
        selection: expect.objectContaining({ business: expect.objectContaining({ purpose: "case-suggestion" }) }),
      }) }));
      await expectBody("settings-close").trigger("click");
      await flushPromises();
      await vi.waitFor(() => expect(bodyFind("ai-open-case-settings")).not.toBeNull());
      expect(bodyFind("ai-confirm-send")).toBeNull();
      await expectBody("ai-dismiss-btn").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(title.element);

      vi.stubGlobal("innerWidth", 640);
      window.dispatchEvent(new Event("resize"));
      await flushPromises();
      expect(wrapper.find(".request-heading [data-testid='ai-suggest-btn']").exists()).toBe(false);
      const more = wrapper.get<HTMLElement>('[data-testid="request-more"]');
      await more.trigger("click");
      await expectBody("ai-suggest-btn").trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-open-case-settings")).not.toBeNull());
      expect(bodyFind("ai-config-body")).toBeNull();
      await expectBody("ai-open-case-settings").trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-settings-for-suggestion")).not.toBeNull());
      await expectBody("settings-close").trigger("click");
      await flushPromises();
      await vi.waitFor(() => expect(bodyFind("ai-open-case-settings")).not.toBeNull());
      expect(bodyFind("ai-confirm-send")).toBeNull();
      await expectBody("ai-dismiss-btn").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(more.element);

      await subRadio(wrapper, "design").setValue(true);
      await flushPromises();
      const designTrigger = wrapper.get<HTMLElement>('[data-testid="design-panel"] [data-testid="ai-suggest-btn"]');
      await designTrigger.trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-open-case-settings")).not.toBeNull());
      expect(bodyFind("ai-config-body")).toBeNull();
      await expectBody("ai-open-case-settings").trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-settings-for-suggestion")).not.toBeNull());
      await expectBody("settings-close").trigger("click");
      await flushPromises();
      await vi.waitFor(() => expect(bodyFind("ai-open-case-settings")).not.toBeNull());
      expect(bodyFind("ai-confirm-send")).toBeNull();
      await expectBody("ai-dismiss-btn").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(designTrigger.element);
      expect(inspect).toHaveBeenCalledTimes(6);

      await wrapper.get('[data-testid="settings-toggle"]').trigger("click");
      await expectBody("settings-ai").trigger("click");
      await vi.waitFor(() => expect(bodyFind("ai-config-body")).not.toBeNull());
      expect(bodyFind("ai-settings-for-suggestion")).toBeNull();
      await expectBody("settings-close").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(wrapper.get('[data-testid="settings-toggle"]').element);
    } finally {
      vi.unstubAllGlobals();
      inspect.mockRestore();
      catalog.mockRestore();
      settings.mockRestore();
    }
  });

  it("R7 后续 切换请求后迟到的 AI 缺模型结果不会打开设置", async () => {
    let rejectInspection!: (error: Error) => void;
    const inspection = new Promise<Awaited<ReturnType<typeof failingApi.aiInspectChoices>>>((_resolve, reject) => { rejectInspection = reject; });
    const inspect = vi.spyOn(failingApi, "aiInspectChoices").mockReturnValue(inspection);
    const wrapper = await mountApp(document.body);
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const tab = wrapper.getComponent(RequestEditor).props("requestTab");
      if (!tab) throw new Error("Expected API request tab");
      await wrapper.get('[data-testid="ai-suggest-btn"]').trigger("click");
      expect(inspect).toHaveBeenCalledOnce();
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.source.kind).toBe("free"));
      await wrapper.get(`[data-testid="request-tab-${tab.tabId}"]`).trigger("click");
      await clickApiAndWait(wrapper);
      rejectInspection(new Error("Error invoking remote method 'ai:inspectChoices': Error: missing-model"));
      await flushPromises();
      expect(bodyFind("ai-config-body")).toBeNull();
      expect(wrapper.getComponent(AiSuggestionsDrawer).props("ai").drawerOpen).toBe(false);
    } finally { inspect.mockRestore(); }
  });
  it("挂载缺省主页（无打开记录）；顶栏主页入口可见；主页视图不渲染 rail（用户裁定）", async () => {
    const wrapper = await mountApp();
    expect(wrapper.find('[data-testid="app-root"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="topbar"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="topbar-home"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="mode-badge"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
    // 主页无 API 栏（M11 澄清①）——v-show 隐藏（组件常驻保状态），可见性断言
    expect(wrapper.find('[data-testid="side-tree"]').isVisible()).toBe(false);
    // 主页视图不渲染 rail（用户裁定 2026-09-09）：离开主页经项目打开/页签，不经 rail
    expect(wrapper.find('[data-testid="module-rail"]').exists()).toBe(false);
  });

  it("接口模块渲染：API 栏（树）+ 子视图页签（调试/设计）+ 调试子视图 上编辑器/分割条/下响应", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const side = wrapper.find('[data-testid="side-tree"]');
    expect(side.classes()).toContain("side-col");
    expect(side.isVisible()).toBe(true);
    expect(wrapper.find('[data-testid="sider-title"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="api-head"]').exists()).toBe(true);
    const split = wrapper.find('[data-testid="main-split"]');
    expect(split.exists()).toBe(true);
    expect(Array.from(split.element.children).map((el) => el.getAttribute("data-testid"))).toEqual(["api-head", "debug-split"]);
    const debugSplit = split.get('[data-testid="debug-split"]');
    expect(Array.from(debugSplit.element.children).map((el) => el.getAttribute("data-testid"))).toEqual(["editor-pane", "viewer-pane"]);
    const toggle = debugSplit.get('[data-testid="response-expand-toggle"]');
    expect(toggle.attributes("aria-expanded")).toBe("false");
    await toggle.trigger("click");
    expect(Array.from(debugSplit.element.children).map((el) => el.getAttribute("data-testid"))).toEqual(["editor-pane", "split-divider", "viewer-pane"]);
    const separator = debugSplit.get('[role="separator"]');
    expect(separator.attributes("aria-valuenow")).toBe("54");
    await separator.trigger("keydown", { key: "ArrowUp" });
    expect(separator.attributes("aria-valuenow")).toBe("59");
    await separator.trigger("keydown", { key: "End" });
    expect(separator.attributes("aria-valuenow")).toBe("70");
    await toggle.trigger("click");
    expect(debugSplit.find('[role="separator"]').exists()).toBe(false);
    await toggle.trigger("click");
    expect(debugSplit.get('[role="separator"]').attributes("aria-valuenow")).toBe("70");
    await debugSplit.get('[role="separator"]').trigger("keydown", { key: "Enter" });
    expect(debugSplit.get('[role="separator"]').attributes("aria-valuenow")).toBe("54");
  });

  it("R7 后续 收起和展开时共用响应历史入口，设计入口也保留筛选和回焦", async () => {
    const wrapper = await mountApp(document.body, { transition: false });
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const start = vi.spyOn(failingApi, "debugStart");
    const historyList = vi.spyOn(failingApi, "debugHistoryList");
    try {
      const history = wrapper.getComponent(DebugHistory);
      const trigger = wrapper.get<HTMLElement>('[data-testid="debug-history-open"]');
      for (const expanded of [false, true]) {
        const toggle = wrapper.get('[data-testid="response-expand-toggle"]');
        if (expanded) await toggle.trigger("click");
        expect(toggle.attributes("aria-expanded")).toBe(String(expanded));
        expect(wrapper.get('[data-testid="debug-history-open"]').element).toBe(trigger.element);
        trigger.element.focus();
        await trigger.trigger("click");
        await vi.waitFor(() => expect(bodyFind("debug-history")).not.toBeNull());
        expect(wrapper.getComponent(DebugHistory).props("history") === history.props("history")).toBe(true);
        await expectBody("debug-history-current-api").trigger("click");
        await expectBody("debug-history-filter").trigger("click");
        await flushPromises();
        expect(historyList).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: expect.any(String), apiId: expect.any(String) }));
        const close = new DOMWrapper(expectBody("debug-history").element.closest('[role="dialog"]')!).get<HTMLElement>(".ant-modal-close");
        close.element.focus();
        await close.trigger("keydown", { key: "Escape", keyCode: 27 });
        await vi.waitFor(() => expect(document.activeElement === trigger.element).toBe(true));
      }
      await subRadio(wrapper, "design").setValue(true);
      await flushPromises();
      const design = wrapper.get<HTMLElement>('[data-testid="debug-history-open"]');
      await design.trigger("click");
      await vi.waitFor(() => expect(bodyFind("debug-history")).not.toBeNull());
      expect(wrapper.getComponent(DebugHistory).props("history") === history.props("history")).toBe(true);
      await new DOMWrapper(expectBody("debug-history").element.closest('[role="dialog"]')!).get(".ant-modal-close").trigger("click");
      await vi.waitFor(() => expect(document.activeElement === design.element).toBe(true));
      expect(start).not.toHaveBeenCalled();
    } finally { start.mockRestore(); historyList.mockRestore(); }
  });

  it("R7 后续 仅已接受的前台发送展开响应，拒绝和后台结果不改变偏好", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const tab = wrapper.getComponent(RequestEditor).props("requestTab");
    if (!tab) throw new Error("Expected API request tab");
    const toggle = () => wrapper.get('[data-testid="response-expand-toggle"]');
    const realStart = failingApi.debugStart.bind(failingApi);
    const realWait = failingApi.debugWait.bind(failingApi);
    const waitWithHttp = async (input: Parameters<typeof realWait>[0]) => {
      const result = await realWait(input);
      if (result.source.sourceKind !== "asset") return result;
      return { ...result, exchanges: [{
        source: { sourceKind: "asset" as const, case: { ...result.source.locator, caseId: "fixture-case", scope: "base" } },
        rowIndex: 0, hopIndex: 0, order: 1, transportState: "responded" as const,
        settings: { connectTimeoutMs: 1000, headersTimeoutMs: 1000, bodyTimeoutMs: 1000, totalTimeoutMs: 1000, followRedirects: false, maxRedirects: 0, uploadLimitBytes: 1024, responseLimitBytes: 1024 },
        response: { status: 200, headers: [], cookies: [], body: { kind: "text" as const, text: "ok", contentBytes: 2, truncated: false } },
        startedAt: result.startedAt,
      }], exchangeTotal: 1 };
    };
    const start = vi.spyOn(failingApi, "debugStart").mockRejectedValueOnce(new Error("preflight request rejected"));
    const wait = vi.spyOn(failingApi, "debugWait").mockImplementation(waitWithHttp);
    try {
      expect(toggle().attributes("aria-expanded")).toBe("false");
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="response-compact-status"]').text()).toBe("preflight request rejected"));
      expect(toggle().attributes("aria-expanded")).toBe("false");
      expect(wait).not.toHaveBeenCalled();

      let acceptForeground!: () => void;
      let finishForeground!: () => void;
      const foregroundStart = new Promise<void>((resolve) => { acceptForeground = resolve; });
      const foregroundWait = new Promise<void>((resolve) => { finishForeground = resolve; });
      start.mockImplementationOnce(async (input) => { await foregroundStart; return realStart(input); });
      wait.mockImplementationOnce(async (input) => { await foregroundWait; return waitWithHttp(input); });
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      expect(toggle().attributes("aria-expanded")).toBe("false");
      expect(wrapper.get('[data-testid="request-send-slot"]').attributes("aria-busy")).toBe("true");
      acceptForeground();
      await vi.waitFor(() => expect(toggle().attributes("aria-expanded")).toBe("true"));
      expect(wrapper.find('[data-testid="debug-cancel"]').exists()).toBe(true);
      await toggle().trigger("click");
      finishForeground();
      await vi.waitFor(() => expect(wrapper.get('[data-testid="response-status"]').text()).toBe("HTTP 200"));
      expect(toggle().attributes("aria-expanded")).toBe("false");
      expect(wrapper.find('[data-testid="response-tab-body"]').isVisible()).toBe(false);

      let acceptBackground!: () => void;
      const backgroundStart = new Promise<void>((resolve) => { acceptBackground = resolve; });
      start.mockImplementationOnce(async (input) => { await backgroundStart; return realStart(input); });
      await wrapper.get('[data-testid="request-send-slot"]').trigger("click");
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.source.kind).toBe("free"));
      acceptBackground();
      await vi.waitFor(() => expect(wait).toHaveBeenCalledTimes(2));
      expect(toggle().attributes("aria-expanded")).toBe("false");
      await wrapper.get(`[data-testid="request-tab-${tab.tabId}"]`).trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.tabId).toBe(tab.tabId));
      expect(toggle().attributes("aria-expanded")).toBe("false");
      expect(wrapper.get('[data-testid="response-status"]').text()).toBe("HTTP 200");
    } finally { start.mockRestore(); wait.mockRestore(); }
  });

  it("R7 固定发送槽按请求签取消，离开和返回同一次运行也不会重复取消", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const editorComponent = wrapper.getComponent(RequestEditor);
    const debug = editorComponent.props("debug") as ReturnType<typeof useDebugStore>;
    const tabA = editorComponent.props("requestTab") as RequestTab;
    const stateA = debug.requestTabState(tabA);
    let resolveCancellation!: (result: Awaited<ReturnType<typeof failingApi.debugCancel>>) => void;
    const cancelReply = new Promise<Awaited<ReturnType<typeof failingApi.debugCancel>>>((resolve) => { resolveCancellation = resolve; });
    const cancel = vi.spyOn(failingApi, "debugCancel").mockReturnValue(cancelReply);
    try {
      debug.activeRunId = "legacy-other-request";
      debug.sending = true;
      stateA.sending = true;
      await flushPromises();
      const slot = wrapper.get<HTMLButtonElement>('[data-testid="request-send-slot"]');
      slot.element.focus();
      expect(slot.attributes("aria-disabled")).toBe("true");
      expect(slot.find('[data-testid="debug-cancel"]').exists()).toBe(false);
      await slot.trigger("click");
      expect(cancel).not.toHaveBeenCalled();

      stateA.activeRunId = "asset-run";
      await flushPromises();
      expect(wrapper.get('[data-testid="request-send-slot"]').element).toBe(slot.element);
      expect(document.activeElement).toBe(slot.element);
      await slot.get('[data-testid="debug-cancel"]').trigger("click");
      expect(cancel).toHaveBeenCalledExactlyOnceWith({ runId: "asset-run" });
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await flushPromises();
      expect(wrapper.get('[data-testid="request-send-slot"]').attributes("aria-disabled")).toBe("false");
      await wrapper.get(`[data-testid="request-tab-${tabA.tabId}"]`).trigger("click");
      await flushPromises();
      const returnedSlot = wrapper.get('[data-testid="request-send-slot"]');
      expect(returnedSlot.attributes("aria-disabled")).toBe("true");
      await returnedSlot.trigger("click");
      resolveCancellation({ status: "cancelled" });
      await flushPromises();
      expect(returnedSlot.attributes("aria-disabled")).toBe("true");
      await returnedSlot.trigger("click");
      expect(cancel).toHaveBeenCalledTimes(1);
      stateA.sending = false;
      stateA.activeRunId = null;
      await flushPromises();
      expect(wrapper.find('[data-testid="send-btn"]').exists()).toBe(true);
    } finally {
      resolveCancellation({ status: "no-active" });
      cancel.mockRestore();
    }
  });

  it("R7 切换请求签收回协议菜单和保存反馈，旧操作不改变当前请求", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const editorComponent = wrapper.getComponent(RequestEditor);
    const editor = editorComponent.props("editor") as ReturnType<typeof useEditorStore>;
    const tabA = editorComponent.props("requestTab") as RequestTab;
    let rejectSave!: (reason: Error) => void;
    const saveReply = new Promise<Awaited<ReturnType<typeof editor.save>>>((_resolve, reject) => { rejectSave = reject; });
    const save = vi.spyOn(editor, "save").mockReturnValue(saveReply);
    try {
      await wrapper.get('[data-testid="save-btn"]').trigger("click");
      expect(save).toHaveBeenCalledOnce();
      await wrapper.get('[data-testid="editor-protocol"]').trigger("click");
      const staleSoap = expectBody("request-protocol-soap");
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await flushPromises();
      expect(bodyFind("request-protocol-soap")).toBeNull();
      await staleSoap.trigger("click");
      expect(editor.activeFreeSession?.request.protocol).toBe("http");
      rejectSave(new Error("asset A late save"));
      await flushPromises();
      expect(wrapper.find('[data-testid="save-error"]').exists()).toBe(false);
      await wrapper.get(`[data-testid="request-tab-${tabA.tabId}"]`).trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="save-error"]').exists()).toBe(false);
      expect(editor.api?.contract.request.protocol).toBe("http");
    } finally {
      save.mockRestore();
    }
  });

  // Await the real mutation before the UI poll and before restoring the fixture.
  // Otherwise a slow write races the cleanup and changes its expected revision.
  async function saveContainerSettings(wrapper: VueWrapper) {
    const save = vi.spyOn(failingApi, "containerSettingsSave");
    try {
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
      await save.mock.results[0]!.value;
    } finally { save.mockRestore(); }
    await vi.waitFor(() => expect(wrapper.find('[data-testid="container-saved"]').exists()).toBe(true));
  }

  async function restoreSettingsAfterTest(wrapper: VueWrapper) {
    const tree = wrapper.getComponent(SideTree);
    const locator = tree.props("activeProjectLocator")!;
    const root = tree.props("workspace").root;
    const { project } = await failingApi.directoryInspect({ root, locator });
    const path = project.collections[0]!.id;
    const before = readContainerValue(project, path);
    return async () => {
      const { revision } = await failingApi.directoryInspect({ root, locator });
      await failingApi.containerSettingsSave({ root, locator, path, revision, value: before });
      expect(readContainerValue((await failingApi.directoryInspect({ root, locator })).project, path)).toEqual(before);
    };
  }

  it("opens module settings once, protects duplicate variables and persists valid drafts", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const restore = await restoreSettingsAfterTest(wrapper);
    try {
      async function openSettings() {
        await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
        expect(expectBody("container-manage").text()).toBe("模块设置");
        await expectBody("container-manage").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      }
      await openSettings();
      expect(wrapper.findAll('[data-container-section]')).toHaveLength(8);
      await wrapper.get('[data-testid="container-description"]').setValue("保留草稿");
      await openSettings();
      expect(wrapper.findAll('[data-testid="container-tab"]')).toHaveLength(1);
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("保留草稿");
      await wrapper.get('[data-container-section="variables"]').trigger("click");
      for (const key of ["region", " region "]) {
        await wrapper.get('[data-testid="container-var-add"]').trigger("click");
        await wrapper.findAll('[data-testid="container-var-key"]').at(-1)!.setValue(key);
      }
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      expect(wrapper.get('[data-testid="container-error"]').text()).toContain("重复");
      expect(document.activeElement?.getAttribute("data-testid")).toBe("container-var-key");
      await wrapper.findAll('[data-testid="container-var-key"]').at(-1)!.setValue("zone");
      await saveContainerSettings(wrapper);
      await wrapper.get('[data-testid="container-close"]').trigger("click");
      await openSettings();
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("保留草稿");
    } finally { wrapper.unmount(); await restore(); }
  });

  it.each([false, true])("locates the last case-insensitive header row even when disabled=%s", async disabled => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const restore = await restoreSettingsAfterTest(wrapper);
    try {
      await clickApiAndWait(wrapper);
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-container-section="parameters"]').trigger("click");
      for (const [key,value] of [["x-fixture","older"],["X-Fixture","first"],["X-Fixture","second"]] as const) {
        await wrapper.get('[data-testid="container-headers-add"]').trigger("click");
        await wrapper.findAll('[data-testid="container-headers-key"]').at(-1)!.setValue(key);
        await wrapper.findAll('[data-testid="container-headers-value"]').at(-1)!.setValue(value);
      }
      const keys = () => wrapper.findAll('[data-testid="container-headers-key"]');
      if (disabled) {
        const select = keys().at(-1)!.element.parentElement!.querySelector("select")!;
        select.value = "disable";
        select.dispatchEvent(new Event("change", { bubbles:true }));
        await flushPromises();
      }
      await saveContainerSettings(wrapper);
      await wrapper.get('[data-testid="container-close"]').trigger("click");
      await wrapper.get('[data-testid="tab-effective"]').trigger("click");
      const row = () => wrapper.findAll('[data-testid="effective-row"]').find(entry => entry.text().includes("X-Fixture"))!;
      await vi.waitFor(() => expect(row()?.text()).toContain(disabled ? "已禁用" : "second"));
      expect(row().text()).toContain("最后一行");
      await row().get('[data-testid="effective-source"]').trigger("click");
      await vi.waitFor(() => expect(document.activeElement).toBe(keys().at(-1)?.element));
      expect((wrapper.findAll('[data-testid="container-headers-value"]').at(-1)!.element as HTMLInputElement).value).toBe("second");
    } finally { wrapper.unmount(); await restore(); }
  });

  it("settings preview follows the source and comes back to the same request draft", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const restore = await restoreSettingsAfterTest(wrapper);
    try {
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor");
      editor.sessions[editor.activeKey!]!.api.contract.request.query.push({
        id: "api-only", name: "localOnly", kind: "inline", schema: { kind: "scalar", type: "string" },
        enabled: true, required: false, description: "", value: "keep",
      });
      await wrapper.get('[data-testid="editor-path"]').setValue("/changed");
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-container-section="parameters"]').trigger("click");
      await wrapper.get('[data-testid="container-headers-add"]').trigger("click");
      await wrapper.findAll('[data-testid="container-headers-key"]').at(-1)!.setValue("X-Client");
      await wrapper.findAll('[data-testid="container-headers-value"]').at(-1)!.setValue("orders");
      await saveContainerSettings(wrapper);
      await wrapper.get('[data-testid="container-close"]').trigger("click");
      await wrapper.get('[data-testid="tab-effective"]').trigger("click");
      const row = () => wrapper.findAll('[data-testid="effective-row"]').find(entry => entry.text().includes("X-Client"))!;
      await vi.waitFor(() => expect(row()?.text()).toContain("orders"));
      const localOnly = wrapper.findAll('[data-testid="effective-row"]').find(entry => entry.text().includes("localOnly"))!;
      expect(localOnly.get(".value").text()).toBe("keep");
      expect(localOnly.find('[data-testid="effective-restore"]').exists()).toBe(false);
      const request = editor.sessions[editor.activeKey!]!.api.contract.request;
      const imported = { kind:"inline" as const, id:crypto.randomUUID(), name:"x-client", value:"3",
        schema:{ kind:"scalar" as const, type:"integer" as const, examples:[3] }, required:true, enabled:true, description:"Imported" };
      request.headers.push(imported);
      await flushPromises();
      const contract = () => wrapper.findAll('[data-testid="effective-row"]').find(entry => entry.text().includes("x-client"))!;
      expect(contract().text()).toContain("契约参数");
      expect(contract().find('[data-testid="effective-restore"]').exists()).toBe(false);
      expect(request.headers.at(-1)).toEqual(imported);
      request.headers.pop();
      await flushPromises();
      await row().get('[data-testid="effective-disable"]').trigger("click");
      expect(row().text()).toContain("已禁用");
      expect(request.headers.at(-1)).toMatchObject({ inheritedOverride: true, name:"X-Client" });
      const custom = request.headers.at(-1)!;
      if (custom.kind !== "inline") throw Error("expected inline parameter");
      custom.schema = { kind:"scalar", type:"string", examples:["custom"] };
      await flushPromises();
      expect(row().find('[data-testid="effective-restore"]').exists()).toBe(false);
      custom.schema = { kind:"scalar", type:"string" };
      await flushPromises();
      await row().get('[data-testid="effective-restore"]').trigger("click");
      expect(row().text()).toContain("orders");
      await row().get('[data-testid="effective-source"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-headers-value"]').exists()).toBe(true));
      await wrapper.get('[data-testid="nav-back"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="editor-path"]').exists()).toBe(true));
      await vi.waitFor(() => expect(row()?.text()).toContain("orders"));
      expect((wrapper.get('[data-testid="editor-path"]').element as HTMLInputElement).value).toBe("/changed");
    } finally { wrapper.unmount(); await restore(); }
  });

  it("keeps two nested settings drafts apart and saves only the chosen folder and script order", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const tree = wrapper.getComponent(SideTree);
    const workspace = tree.props("workspace");
    const locator = tree.props("activeProjectLocator")!;
    const root = workspace.root;
    const before = await failingApi.directoryInspect({ root, locator });
    const collectionId = before.project.collections[0]!.id;
    const parent = await realNodeCreate({ kind: "folder", parent: { ...locator, collectionId }, name: "same" });
    if (parent.kind !== "folder") throw Error("Expected parent");
    try {
      const child = await realNodeCreate({ kind: "folder", parent: parent.locator, name: "same" });
      if (child.kind !== "folder") throw Error("Expected child");
      await workspace.refresh();
      await expandAllCollapsedTreeContainers(wrapper);
      async function openFolder(id: string, expectedTabs: number) {
        const node = wrapper.findAll('[data-testid="tree-container-row"]').find(row => row.get(".row-title").attributes("data-node-id") === id)!;
        await node.get('[data-testid="tree-more"]').trigger("click");
        expect(expectBody("container-manage").text()).toBe("文件夹设置");
        await expectBody("container-manage").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
        await vi.waitFor(() => expect(wrapper.findAll('[data-testid="container-tab"]')).toHaveLength(expectedTabs));
        expect(wrapper.findAll('[data-container-section]')).toHaveLength(6);
        expect(wrapper.find('[data-container-section="variables"]').exists()).toBe(false);
        expect(wrapper.find('[data-container-section="urls"]').exists()).toBe(false);
      }
      await openFolder(parent.id, 1);
      await wrapper.get('[data-testid="container-description"]').setValue("保留父级草稿");
      await openFolder(child.id, 2);
      expect(wrapper.findAll('[data-testid="container-tab"]')).toHaveLength(2);
      await wrapper.get('[data-testid="container-description"]').setValue("子目录描述");
      await wrapper.get('[data-container-section="pre"]').trigger("click");
      for (const script of ["first", "second"]) {
        await wrapper.get('[data-testid="container-pre-add"]').trigger("click");
        await wrapper.findAll('[data-testid="container-op-content"]').at(-1)!.setValue(script);
      }
      await wrapper.get('[aria-label="上移操作 2"]').trigger("click");
      await saveContainerSettings(wrapper);
      const restored = await failingApi.directoryInspect({ root, locator });
      const folders = restored.project.collections.find(module => module.id === collectionId)!.folders;
      const stored = folders.find(node => node.id === parent.id)!;
      expect(stored.description).toBeUndefined();
      expect(stored.folders.find(node => node.id === child.id)).toMatchObject({ description: "子目录描述", preOperations: [{ content: "second" }, { content: "first" }] });
      await wrapper.findAll('[data-testid="container-tab"]')[0]!.trigger("click");
      await flushPromises();
      const close = wrapper.findAll('[data-testid="container-close"]')[0]!;
      (close.element as HTMLButtonElement).focus();
      await close.trigger("click");
      expect(expectBody("dialog-confirm").text()).toContain("放弃");
      await expectBody("dialog-cancel").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(close.element);
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("保留父级草稿");
      await close.trigger("click");
      await expectBody("dialog-confirm").trigger("click");
      expect(wrapper.findAll('[data-testid="container-tab"]')).toHaveLength(1);
    } finally {
      wrapper.unmount();
      await failingApi.nodeDelete({ kind: "folder", locator: parent.locator });
      expect((await failingApi.directoryInspect({ root, locator })).project).toEqual(before.project);
    }
  });

  it("module settings show inherited URLs and refuse to overwrite editable environment cells", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const tree = wrapper.getComponent(SideTree);
    const workspace = tree.props("workspace");
    const locator = tree.props("activeProjectLocator")!;
    const root = workspace.root;
    const before = await failingApi.directoryInspect({ root, locator });
    const id = before.project.collections[0]!.id;
    const base = await failingApi.envCreate({ locator, name: "基准", baseUrls: { [id]: "https://parent.invalid" } });
    const child = await failingApi.envCreate({ locator, name: "子环境", extends: base.name });
    try {
      await workspace.refresh();
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-container-section="urls"]').trigger("click");
      const url = () => wrapper.get('[data-environment="' + child.id + '"]');
      expect(url().attributes("placeholder")).toBe("https://parent.invalid");
      expect((url().element as HTMLInputElement).value).toBe("");
      await url().setValue("https://account:example@orders.invalid");
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="container-error"]').text()).toContain("Base URL");
      expect(document.activeElement).toBe(url().element);
      await url().setValue("https://orders.invalid");
      await saveContainerSettings(wrapper);
      await wrapper.get('[data-testid="rail-envs"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="env-item-' + child.id + '"]').exists()).toBe(true));
      await wrapper.get('[data-testid="env-item-' + child.id + '"]').trigger("click");
      const cell = wrapper.get('[data-testid="env-baseurl-input"][data-collection-id="' + id + '"]');
      expect((cell.element as HTMLInputElement).value).toBe("https://orders.invalid");
      await cell.setValue("");
      expect(cell.element.parentElement?.textContent).toContain("继承自 基准");
      await cell.setValue("https://env-draft.invalid");
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await flushPromises();
      await url().setValue("");
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-error"]').text()).toContain("环境页"));
      const saved = await failingApi.directoryInspect({ root, locator });
      expect(saved.project.environments.find(env => env.id === child.id)!.baseUrls[id]).toBe("https://orders.invalid");
      await wrapper.get('[data-testid="rail-envs"]').trigger("click");
      const activeCell = () => wrapper.find('[data-testid="env-baseurl-input"][data-collection-id="' + id + '"]');
      await vi.waitFor(() => expect(activeCell().exists()).toBe(true));
      await activeCell().setValue("https://orders.invalid");
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await flushPromises();
      await url().setValue("https://saved-module.invalid");
      const write = failingApi.containerSettingsSave;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const waiting = vi.spyOn(failingApi, "containerSettingsSave").mockImplementation(async input => {
        await gate;
        return write(input);
      });
      try {
        await wrapper.get('[data-testid="container-save"]').trigger("click");
        await vi.waitFor(() => expect(waiting).toHaveBeenCalledOnce());
        await wrapper.get('[data-testid="rail-envs"]').trigger("click");
        await vi.waitFor(() => expect(activeCell().exists()).toBe(true));
        await activeCell().setValue("https://edited-during-save.invalid");
        expect(wrapper.find('[data-testid="env-disk-conflict"]').exists()).toBe(false);
        release();
        // Let the real workspace write finish before waiting for its renderer notification.
        await waiting.mock.results[0]!.value;
        await vi.waitFor(() => expect(wrapper.find('[data-testid="env-disk-conflict"]').exists()).toBe(true));
        expect((activeCell().element as HTMLInputElement).value).toBe("https://edited-during-save.invalid");
        const persisted = await failingApi.directoryInspect({ root, locator });
        expect(persisted.project.environments.find(env => env.id === child.id)!.baseUrls[id]).toBe("https://saved-module.invalid");
        await wrapper.get('[data-testid="env-reload-module-url"]').trigger("click");
        await expectBody("dialog-cancel").trigger("click");
        expect((activeCell().element as HTMLInputElement).value).toBe("https://edited-during-save.invalid");
        await wrapper.get('[data-testid="env-reload-module-url"]').trigger("click");
        await expectBody("dialog-confirm").trigger("click");
        await vi.waitFor(() => expect((activeCell().element as HTMLInputElement).value).toBe("https://saved-module.invalid"));
        expect(wrapper.find('[data-testid="env-disk-conflict"]').exists()).toBe(false);
      } finally { release(); waiting.mockRestore(); }
    } finally {
      wrapper.unmount();
      for (const env of [child, base]) await failingApi.nodeDelete({ kind: "environment", locator: { ...locator, environmentId: env.id } });
      expect((await failingApi.directoryInspect({ root, locator })).project).toEqual(before.project);
    }
  });

  it("module settings keep drafts during project switches and block an intervening rename", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const tree = wrapper.getComponent(SideTree);
    const workspace = tree.props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const project = tree.props("activeProjectLocator")!;
    const other = await realNodeCreate({ kind: "project", parent: { workspaceId: project.workspaceId, groupId: project.groupId }, name: "隔离项目" });
    if (other.kind !== "project") throw Error("Expected project");
    const item = workspace.findProject(project)!.children.find(item => item.kind === "collection")!;
    if (item.kind !== "collection") throw Error("Expected module");
    try {
      await workspace.refresh();
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-testid="container-description"]').setValue("保留修改");
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get('[data-testid="project-card-' + other.id + '"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-1"]').attributes("aria-selected")).toBe("true"));
      expect(wrapper.find('[data-testid="container-tab"]').exists()).toBe(false);
      await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-description"]').exists()).toBe(true));
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("保留修改");
      await failingApi.nodeRename({ kind: "collection", locator: item.locator }, "外部重命名");
      await workspace.refresh();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-error"]').text()).toContain("保留草稿"));
      expect(wrapper.get('[data-testid="container-error"]').text()).toContain("从磁盘刷新");
      expect(wrapper.get('[data-testid="container-error"]').text()).not.toContain("应用更新");
      expect(wrapper.get('[data-testid="container-save"]').attributes("disabled")).toBeDefined();
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("保留修改");
    } finally {
      wrapper.unmount();
      await failingApi.nodeRename({ kind:"collection", locator:item.locator }, item.label);
      await failingApi.nodeDelete({ kind: "project", locator: other.locator });
      expect(projectByLabel(await failingApi.treeGet(),"示例项目").children.some(child => child.label === item.label)).toBe(true);
    }
  });

  it("online settings retain concurrent URL edits and allow reloading only the conflicted module", async () => {
    const { wrapper, online, dispose } = await mountOnlineRequestApp();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    try {
      const initial = failingApi.onlineExecution;
      let writes = 0;
      failingApi.onlineExecution = async input => {
        if (input.operation !== "saveProject") return initial(input);
        writes++;
        const project = ContractProjectSchema.parse(input.project);
        const files = [...encodeContractProjectFiles(project).files].map(([path, content]) =>
          ({ path, content, version:"2", hash:"a".repeat(64), size:Buffer.byteLength(content) }));
        await gate;
        return { project, problems:[], assets:{ ...online.execution.view!.assets, version:"2", files } };
      };
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-container-section="urls"]').trigger("click");
      const input = wrapper.get('[data-testid="container-base-url"]');
      const environment = input.attributes("data-environment")!;
      await input.setValue("https://saved-module.invalid");
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await vi.waitFor(() => expect(writes).toBe(1));
      await wrapper.get('[data-testid="rail-envs"]').trigger("click");
      const envButton = () => wrapper.find('[data-testid="env-item-' + environment + '"]');
      await vi.waitFor(() => expect(envButton().exists()).toBe(true));
      await envButton().trigger("click");
      const cell = () => wrapper.find<HTMLInputElement>('[data-testid="env-baseurl-input"]');
      await vi.waitFor(() => expect(cell().exists()).toBe(true));
      await cell().setValue("https://edited-during-save.invalid");
      release();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="env-disk-conflict"]').exists()).toBe(true));
      expect(cell().element.value).toBe("https://edited-during-save.invalid");
      expect(wrapper.get('[data-testid="env-disk-conflict"]').text()).not.toContain("磁盘");
      await wrapper.get('[data-testid="env-reload-module-url"]').trigger("click");
      await expectBody("dialog-confirm").trigger("click");
      await vi.waitFor(() => expect(cell().element.value).toBe("https://saved-module.invalid"));
      expect(wrapper.find('[data-testid="env-disk-conflict"]').exists()).toBe(false);
      expect(writes).toBe(1);
    } finally { release(); dispose(); }
  });

  it("online settings round-trip ordered query groups, script identity, false and zero via a versioned receipt", async () => {
    const parameterId = crypto.randomUUID();
    const { wrapper, online, dispose } = await mountOnlineRequestApp(false, parameterId);
    let directoryOnly: boolean | undefined;
    try {
      const initial = failingApi.onlineExecution;
      failingApi.onlineExecution = async input => {
        if (input.operation !== "saveProject") return initial(input);
        directoryOnly = input.directoryOnly;
        if (input.expectedVersion !== "1") throw Error("version_conflict");
        const project = ContractProjectSchema.parse(input.project);
        const files = [...encodeContractProjectFiles(project).files].map(([path, content]) =>
          ({ path, content, version: "2", hash: "a".repeat(64), size: Buffer.byteLength(content) }));
        return { project, problems: [], assets: { ...online.execution.view!.assets, version: "2", files } };
      };
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-container-section="auth"]').trigger("click");
      await wrapper.get('[data-testid="container-auth"]').setValue("bearer");
      await wrapper.get('[data-testid="container-reference"]').setValue("reference-only");
      await wrapper.get('[data-container-section="post"]').trigger("click");
      await wrapper.get('[data-testid="container-post-add"]').trigger("click");
      await wrapper.findAll('[data-testid="container-op-content"]').at(-1)!.setValue("synthetic-script");
      await wrapper.get('[data-container-section="parameters"]').trigger("click");
      for (const value of ["first", "", "third"]) {
        await wrapper.get('[data-testid="container-query-add"]').trigger("click");
        await wrapper.findAll('[data-testid="container-query-key"]').at(-1)!.setValue("tag");
        await wrapper.findAll('[data-testid="container-query-value"]').at(-1)!.setValue(value);
      }
      await wrapper.get('[data-container-section="request"]').trigger("click");
      const redirect = '[data-source-field="requestSettings:followRedirects"]';
      const maximum = '[data-source-field="requestSettings:maxRedirects"]';
      await wrapper.get(redirect).setValue("true");
      expect(wrapper.get(redirect + " option").text()).toBe("继承 · 关闭");
      await wrapper.get(maximum).setValue("2");
      expect(wrapper.get(maximum).attributes("placeholder")).toBe("继承 · 10");
      await wrapper.get(redirect).setValue("false");
      await wrapper.get('[data-source-field="requestSettings:maxRedirects"]').setValue("0");
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-saved"]').exists()).toBe(true));
      expect(directoryOnly).toBe(true);
      const saved = online.execution.confirmedProject()!.collections[0]!;
      expect(saved.settings).toMatchObject({
        auth: { kind: "bearer", token: { id: "reference-only" } }, requestSettings: { maxRedirects: 0, followRedirects: false },
        query: [{ key:"tag", value:"first" }, { key:"tag", value:"" }, { key:"tag", value:"third" }],
      });
      expect(saved.postOperations.at(-1)).toMatchObject({ id: expect.any(String), content: "synthetic-script" });
      await wrapper.get('[data-testid="container-close"]').trigger("click");
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-container-section="post"]').trigger("click");
      expect(wrapper.findAll('[data-testid="container-op-content"]').at(-1)!.attributes("data-source-field")).toBe(saved.postOperations.at(-1)!.id);
      await wrapper.get('[data-testid="container-close"]').trigger("click");
      await wrapper.get('[data-testid="online-tab-effective"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="effective-settings"]').text()).toContain("Authorization"));
      const preview = wrapper.get('[data-testid="effective-settings"]');
      await preview.get(redirect).setValue("true");
      expect(preview.get(redirect + " option").text()).toBe("继承 · 关闭");
      await preview.get(maximum).setValue("3");
      expect(preview.get(maximum).attributes("placeholder")).toBe("继承 · 0");
      await preview.get(redirect).setValue("");
      await preview.get(maximum).setValue("");
      expect(saved.settings?.requestSettings).toMatchObject({ maxRedirects: 0, followRedirects: false });
      expect(preview.text()).not.toContain("reference-only");
      expect(preview.text()).toContain("••••••");
      const query = () => preview.findAll('[data-testid="effective-row"]').filter(row => row.text().includes("tag"));
      expect(query().map(row => row.get(".value").text())).toEqual(["first", "空值", "third"]);
      await query()[0]!.get('[data-testid="effective-override"]').trigger("click");
      await query()[0]!.get('[data-testid="effective-value"]').setValue("override");
      await query()[0]!.get('.override button').trigger("click");
      expect(query().map(row => row.get(".value").text())).toEqual(["override"]);
      await query()[0]!.get('[data-testid="effective-restore"]').trigger("click");
      expect(query().map(row => row.get(".value").text())).toEqual(["first", "空值", "third"]);
      await query()[0]!.get('[data-testid="effective-append"]').trigger("click");
      await query()[0]!.get('[data-testid="effective-value"]').setValue("appended");
      await query()[0]!.get('.override button').trigger("click");
      expect(query().map(row => row.get(".value").text())).toEqual(["first", "空值", "third", "appended"]);
      await query()[3]!.get('[data-testid="effective-restore"]').trigger("click");
      expect(query().map(row => row.get(".value").text())).toEqual(["first", "空值", "third"]);
      const request = wrapper.getComponent(EffectiveSettings).props("request")!;
      const original = { id:crypto.randomUUID(), kind:"inline" as const, name:"tag", description:"",
        schema:{ kind:"scalar" as const, type:"string" as const }, required:false, enabled:true, value:"old" };
      request.query.push(original);
      request.appendQueryKeys = ["tag"];
      await flushPromises();
      expect(query()[0]!.find('[data-testid="effective-override"]').exists()).toBe(false);
      expect(query()[0]!.find('[data-testid="effective-disable"]').exists()).toBe(false);
      expect(query()[3]!.find('[data-testid="effective-restore"]').exists()).toBe(false);
      expect(request.query.at(-1)).toEqual(original);
      request.query.pop();
      const ref = { id:crypto.randomUUID(), kind:"componentRef" as const, componentId:parameterId, expectedKind:"parameter" as const, value:"retained" };
      request.query.push(ref);
      await flushPromises();
      expect(query()[3]!.get(".value").text()).toBe("retained");
      expect(query()[0]!.find('[data-testid="effective-override"]').exists()).toBe(false);
      expect(query()[0]!.find('[data-testid="effective-disable"]').exists()).toBe(false);
      expect(query()[3]!.find('[data-testid="effective-restore"]').exists()).toBe(false);
      expect(request.query.at(-1)).toEqual(ref);
      request.query.pop();
      delete request.appendQueryKeys;
      await flushPromises();
      expect(online.execution.view!.assets.version).toBe("2");
      await query()[0]!.get('[data-testid="effective-source"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.findAll('[data-testid="container-query-value"]')).toHaveLength(3));
      await wrapper.get('[data-testid="nav-back"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="online-api-editor"]').exists()).toBe(true));
      expect(wrapper.get('[data-testid="online-tab-effective"]').element.closest('[role="tab"]')?.getAttribute("aria-selected")).toBe("true");
    } finally { dispose(); }
  });

  it("opens online settings and retains input after a failed write", async () => {
    const { wrapper, dispose } = await mountOnlineRequestApp();
    try {
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-testid="container-description"]').setValue("在线草稿");
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-error"]').exists()).toBe(true));
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("在线草稿");
      await openProjectTool(wrapper, "project-assets-entry");
      await vi.waitFor(() => expect(expectBody("assets-panel").exists()).toBe(true), {timeout:4000});
      wrapper.getComponent({name:"OnlineProjectAssets"}).vm.$emit("close-assets");
      await flushPromises();
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("在线草稿");
    } finally { dispose(); }
  });

  it("RC2-09 protects the running linked case and its folder while leaving an unrelated online request movable", async () => {
    const target = crypto.randomUUID(), folder = crypto.randomUUID();
    const { wrapper, online, firstPath, secondPath, dispose } = await mountOnlineRequestApp(false, undefined, target, folder);
    const original = failingApi.onlineExecution;
    const synchronization = vi.spyOn(failingApi, "synchronization").mockResolvedValue([]);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const runs: unknown[] = [], writes: unknown[] = [];
    failingApi.onlineExecution = async input => {
      if (input.operation === "run") {
        runs.push(input.target);
        await waiting;
        throw Error("online-project-unavailable");
      }
      if (input.operation === "saveProject") writes.push(input);
      return original(input);
    };
    try {
      await wrapper.get('[data-testid="online-debug-more"]').trigger("click");
      await expectBody("linked-cases-open").trigger("click");
      await vi.waitFor(() => expect(expectBody("linked-case-run").attributes("disabled")).toBeUndefined());
      await expectBody("linked-case-run").trigger("click");
      await vi.waitFor(() => expect(runs).toHaveLength(1));
      const module = firstPath.split("/")[2]!, id = firstPath.split("/").at(-2)!;
      expect(runs[0]).toMatchObject({kind:"debug", invocation:{mode:"case", case:{caseId:"linked", apiId:id, folderIds:[folder]}}});
      const tools = wrapper.getComponent(SideTree).props("tools")!;
      expect(tools.moveBlockers?.("api", [secondPath.split("/").at(-2)!])).toEqual([]);
      await expect(tools.apply({kind:"move", type:"api", ids:[id], parent:module+"/"+folder, target}, tools.revision))
        .rejects.toThrow("directory-draft");
      await expect(tools.apply({kind:"move", type:"folder", ids:[folder], parent:module, target}, tools.revision))
        .rejects.toThrow("directory-draft");
      await wrapper.findAll('[data-testid="tree-container-row"]').find(row => row.text().includes("Case folder"))!
        .get('[data-testid="tree-more"]').trigger("click");
      await expectBody("directory-move").trigger("click");
      chooseAppSelect(wrapper, "directory-destination", target);
      await vi.waitFor(() => expect(expectBody("directory-move-drafts").text()).toContain("First request"));
      expect(expectBody("directory-submit").attributes("disabled")).toBeDefined();
      release();
      await vi.waitFor(() => expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined());
      expect(bodyFind("directory-move-drafts")).toBeNull();
      expect(synchronization).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
      expect(online.editorPath).toBe(firstPath);
    } finally { release(); synchronization.mockRestore(); dispose(); }
  });

  it("RC2-09 shows only the affected online request, rechecks after sources and preserves edits through a move", async () => {
    const destination = crypto.randomUUID();
    const { wrapper, online, firstPath, secondPath, dispose } = await mountOnlineRequestApp(false, undefined, destination);
    const synchronization = failingApi.synchronization;
    const original = failingApi.onlineExecution;
    const buffers = online.sessions["11"]!.buffers;
    const first = buffers[firstPath]!;
    const movedPath = firstPath.replace(firstPath.split("/")[2]!, destination);
    let finishRead!: () => void, finishWrite!: () => void;
    const reading = new Promise<void>(resolve => { finishRead = resolve; });
    const writing = new Promise<void>(resolve => { finishWrite = resolve; });
    const check = vi.fn(async () => { await reading; return []; });
    failingApi.synchronization = check;
    let writes = 0;
    failingApi.onlineExecution = async input => {
      if (input.operation !== "saveProject") return original(input);
      writes++;
      const project = ContractProjectSchema.parse(input.project);
      const files = [...encodeContractProjectFiles(project).files].map(([path, content]) =>
        ({ path, content, version: "2", hash: "a".repeat(64), size: Buffer.byteLength(content) }));
      await writing;
      return { project, problems: [], assets: { ...online.execution.view!.assets, version: "2", files } };
    };
    try {
      await online.selectNode("api", secondPath);
      const second = buffers[secondPath]!;
      const request = second.api!.contract.request;
      if (request.protocol !== "http") throw Error("HTTP fixture expected");
      request.body = { kind: "binary", file: { path: "unsaved.bin" }, contentType: "application/octet-stream" };
      const keep = JSON.stringify(second);
      await online.selectNode("api", firstPath);
      first.controlDrafts = { "request.http.body.schema.examples": { value: "[", error: "Invalid JSON" } };
      const open = async () => {
        await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
        await expectBody("directory-move").trigger("click");
        await vi.waitFor(() => expect(bodyFind("directory-impact")).not.toBeNull());
        chooseAppSelect(wrapper, "directory-destination", destination);
        await flushPromises();
      };
      await open();
      expect(expectBody("directory-move-drafts").text()).toContain("First request");
      expect(expectBody("directory-move-drafts").text()).not.toContain("Second request");
      expect(expectBody("directory-submit").attributes("disabled")).toBeDefined();
      expect(check).not.toHaveBeenCalled();
      first.controlDrafts = {};
      await flushPromises();
      expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined();
      await expectBody("directory-close").trigger("click");
      expect(writes).toBe(0);
      await open();
      await expectBody("directory-submit").trigger("click");
      await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
      first.api!.documentation = "Edited while checking sources";
      finishRead();
      await vi.waitFor(() => expect(expectBody("directory-move-drafts").text()).toContain("First request"));
      expect(writes).toBe(0);
      first.api!.documentation = JSON.parse(first.snapshot).documentation;
      await vi.waitFor(() => expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined());
      await expectBody("directory-submit").trigger("click");
      await vi.waitFor(() => expect(writes).toBe(1));
      first.api!.documentation = "Typed during the move";
      finishWrite();
      await vi.waitFor(() => expect(online.editorPath).toBe(movedPath));
      expect(buffers[firstPath]).toBeUndefined();
      expect(buffers[movedPath]).toBe(first);
      expect(first.api!.documentation).toBe("Typed during the move");
      expect(JSON.stringify(second)).toBe(keep);
      expect(buffers[secondPath]).toBe(second);
      expect(JSON.stringify(online.execution.confirmedProject())).not.toContain("unsaved.bin");
      expect(online.execution.confirmedProject()!.collections[1]!.apis[0]).toEqual(JSON.parse(first.snapshot));
      expect(writes).toBe(1);
    } finally { finishRead(); finishWrite(); failingApi.synchronization = synchronization; dispose(); }
  });

  it.each(["path", "hidden JSON", "first JSON switch", "first multipart switch"])("XR-09 keeps input entered after online delete confirmation visible but disables the removed target (%s)", async input => {
    const multipart = input === "first multipart switch";
    const { wrapper, online, firstPath, dispose } = await mountOnlineRequestApp(false, undefined, undefined, undefined,
      input === "first JSON switch" ? { kind: "json", content: '{"saved":true}' } : multipart ? { kind: "multipart", entries: [] } : undefined);
    const original = failingApi.onlineExecution;
    const first = online.sessions["11"]!.buffers[firstPath]!;
    let finish!: () => void, deletes = 0;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const unexpected: string[] = [];
    failingApi.onlineExecution = async input => {
      if (input.operation !== "directoryWrite" || input.change.kind !== "delete-node") {
        if (["saveAssetEdit", "run", "saveProject", "directoryWrite"].includes(input.operation)) unexpected.push(input.operation);
        return original(input);
      }
      deletes++;
      const project = ContractProjectSchema.parse(online.execution.confirmedProject());
      const collection = project.collections[0]!;
      collection.apis = collection.apis.filter(item => item.contract.id !== first.api!.contract.id);
      const files = [...encodeContractProjectFiles(project).files].map(([path, content]) =>
        ({ path, content, version: "2", hash: "a".repeat(64), size: Buffer.byteLength(content) }));
      await gate;
      return { status:"saved", recovered:false, path:"collections/" + collection.id,
        view:{ project, problems:[], assets:{ ...online.execution.view!.assets, version:"2", files } } };
    };
    try {
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("node-delete").trigger("click");
      await expectBody("dialog-confirm").trigger("click");
      await vi.waitFor(() => expect(deletes).toBe(1));
      const json = '{"keep":"entered after confirmation"}';
      const kind = (value: string) => wrapper.get<HTMLInputElement>(`[data-testid="body-kind"] input[value="${value}"]`);
      const partText = () => wrapper.get<HTMLTextAreaElement>('[data-testid="retained-multipart-parts"] textarea').element;
      if (input === "path") await wrapper.get('[data-testid="online-editor-url"]').setValue("/entered-after-confirmation");
      else {
        await wrapper.get('[data-testid="online-tab-body"]').trigger("click");
        await flushPromises();
        if (multipart) {
          await wrapper.get('[data-testid="add-form-row"]').trigger("click");
          const panel = wrapper.get('[role="tabpanel"].ant-tabs-tabpane-active');
          await panel.get('[data-testid="kv-key"]').setValue("caption");
          await panel.get('[data-testid="kv-value"]').setValue("before first switch");
          await panel.get('[data-testid="body-field-kind-0"]').setValue("file");
          expect(first.api!.contract.request).toMatchObject({ body: { kind: "multipart", entries: [{ kind: "file" }] } });
        } else {
          if (input === "hidden JSON") await kind("json").setValue(true);
          else expect(wrapper.get<HTMLTextAreaElement>('[data-testid="body-content"]').element.value).toBe('{"saved":true}');
          await wrapper.get('[data-testid="body-content"]').setValue(json);
          await kind("none").setValue(true);
          expect(first.api!.contract.request).toMatchObject({ body: { kind: "none" } });
        }
      }
      finish();
      await vi.waitFor(() => expect(wrapper.get('[data-testid="online-removed-draft"]').text()).toContain("已删除"));
      if (input === "path") expect(wrapper.get('[data-testid="online-editor-url"]').element).toHaveProperty("value", "/entered-after-confirmation");
      else if (multipart) {
        await wrapper.get('[data-testid="online-tab-body"]').trigger("click");
        expect(partText()).toMatchObject({ value: "before first switch", readOnly: true, disabled: false });
        expect(first.api!.contract.request).toMatchObject({ body: { entries: [{ kind: "file" }] } });
      }
      else {
        await wrapper.get('[data-testid="online-tab-body"]').trigger("click");
        expect(wrapper.get('[data-testid="body-kind"]').text()).toContain("删除时");
        expect(kind("json").element.disabled).toBe(false);
        await kind("json").setValue(true);
        const content = wrapper.get<HTMLTextAreaElement>('[data-testid="body-content"]').element;
        expect(content.readOnly).toBe(true);
        expect(content.disabled).toBe(false);
        content.focus();
        content.select();
        expect(content.value.slice(content.selectionStart, content.selectionEnd)).toBe(json);
        expect(first.api!.contract.request).toMatchObject({ body: { kind: "none" } });
        expect(online.editorDirty).toBe(true);
      }
      expect(wrapper.get('[data-testid="online-api-editor"]').text()).not.toContain(firstPath);
      expect(wrapper.find('.node.selected [data-testid="tree-api"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="online-debug-run"]').attributes("disabled")).toBeDefined();
      await wrapper.get('[data-testid="online-debug-run"]').trigger("click");
      await online.saveApi();
      expect(unexpected).toEqual([]);
      expect(online.sessions["11"]!.buffers[firstPath]).toBe(first);
      expect(online.execution.confirmedProject()!.collections[0]!.apis.map((row: {contract: {metadata: {name: string}}}) => row.contract.metadata.name)).toEqual(["Second request"]);
      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-close').trigger("click");
      await expectBody("dialog-cancel").trigger("click");
      if (input === "path") expect(first.api!.contract.request.path).toBe("/entered-after-confirmation");
      else if (multipart) expect(partText().value).toBe("before first switch");
      else {
        await kind("none").setValue(true);
        await kind("json").setValue(true);
        expect(wrapper.get<HTMLTextAreaElement>('[data-testid="body-content"]').element.value).toBe(json);
      }
      await wrapper.get('[data-testid="online-request-tabs"] .request-tab-close').trigger("click");
      await expectBody("dialog-confirm").trigger("click");
      await vi.waitFor(() => expect(online.sessions["11"]!.buffers[firstPath]).toBeUndefined());
      expect(deletes).toBe(1);
      expect(unexpected).toEqual([]);
    } finally { finish(); dispose(); }
  });

  it("rejects an unadvanced online move receipt without retargeting the request tab", async () => {
    const target = crypto.randomUUID();
    const { wrapper, online, firstPath, dispose } = await mountOnlineRequestApp(false, undefined, target);
    const synchronization = failingApi.synchronization;
    try {
      failingApi.synchronization = async () => [];
      const original = failingApi.onlineExecution;
      failingApi.onlineExecution = async input => input.operation === "saveProject"
        ? JSON.parse(JSON.stringify(online.execution.view)) : original(input);
      const tools = wrapper.getComponent(SideTree).props("tools")!;
      await expect(tools.apply({ kind: "move", type: "api", parent: firstPath.split("/")[2]!, target,
        ids: [online.editorApi!.contract.id] }, tools.revision)).rejects.toThrow("version_conflict");
      expect(online.editorPath).toBe(firstPath);
      expect(online.execution.confirmedProject()!.collections[1]!.apis).toHaveLength(0);
    } finally { failingApi.synchronization = synchronization; dispose(); }
  });

  it("blocks online moves while a container draft is open, before checking remote sources", async () => {
    const { wrapper, dispose } = await mountOnlineRequestApp();
    const synchronization = failingApi.synchronization;
    try {
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-testid="container-description"]').setValue("未提交设置");
      const tools = wrapper.getComponent(SideTree).props("tools")!;
      const check = vi.fn(async () => { throw Error("unexpected-read"); });
      failingApi.synchronization = check;
      await expect(tools.apply({
        kind: "move", type: "folder", parent: "source", target: "other", ids: ["folder"],
      }, tools.revision)).rejects.toThrow("directory-draft");
      expect(check).not.toHaveBeenCalled();
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("未提交设置");
    } finally { failingApi.synchronization = synchronization; dispose(); }
  });

  it("online settings reject an unadvanced receipt and retain the draft", async () => {
    const { wrapper, online, dispose } = await mountOnlineRequestApp();
    try {
      const initial = failingApi.onlineExecution;
      failingApi.onlineExecution = async input => input.operation === "saveProject"
        ? JSON.parse(JSON.stringify(online.execution.view)) : initial(input);
      await wrapper.get('[data-testid="tree-container-row"]').get('[data-testid="tree-more"]').trigger("click");
      await expectBody("container-manage").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="container-panel"]').exists()).toBe(true));
      await wrapper.get('[data-testid="container-description"]').setValue("旧收据不可清空草稿");
      await wrapper.get('[data-testid="container-save"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="container-saved"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="container-error"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="container-error"]').text()).toContain("应用更新");
      expect(wrapper.get('[data-testid="container-error"]').text()).not.toContain("从磁盘刷新");
      expect((wrapper.get('[data-testid="container-description"]').element as HTMLTextAreaElement).value).toBe("旧收据不可清空草稿");
    } finally { dispose(); }
  });

  it("RC2-10 offers a document-only draft, keeps the saved source separate and copies pending documentation with query edits", async () => {
    const wrapper = await mountApp(document.body);
    let created: Extract<Awaited<ReturnType<typeof realNodeCreate>>, { kind:"project" }> | undefined;
    try {
      await openLocalDir(wrapper);
      const group = (await failingApi.treeGet()).children?.find(item => item.kind === "group");
      if (group?.kind !== "group") throw Error("Group expected");
      const destination = await realNodeCreate({kind:"project", parent:group.locator, name:"Documentation transfer"});
      if (destination.kind !== "project") throw Error("Project expected");
      created = destination;
      const target = await realNodeCreate({kind:"collection", parent:destination.locator, name:"Destination"});
      if (target.kind !== "collection") throw Error("Module expected");
      const tree = wrapper.getComponent(SideTree), workspace = tree.props("workspace") as ReturnType<typeof useWorkspaceStore>;
      await workspace.refresh();
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
      const session = editor.sessions[editor.activeKey!]!;
      const locator = JSON.parse(JSON.stringify(session.locator));
      const original = await failingApi.apiGet(locator);
      const text = "Unsaved documentation for directory copy";
      await subRadio(wrapper, "design").setValue(true); await flushPromises();
      await wrapper.get('[data-testid="design-document-tab"]').trigger("click");
      await wrapper.get('[data-testid="design-content"]').setValue(text);
      expect(session.api.documentation).toBe(original.api.documentation);
      const tools = tree.props("tools")!;
      const source = directoryEntries(workspace.findProject(locator), tools.id).find(row => row.id === locator.apiId)!;
      expect(tools.draft(source.node)?.documentation).toBe(text);
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(expectBody("directory-copy-source").text()).toContain("当前草稿"));
      chooseAppSelect(wrapper, "directory-copy-source", "saved");
      await vi.waitFor(() => expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined());
      await expectBody("directory-submit").trigger("click");
      const copy = () => editor.freeSessions[editor.activeFreeId!]?.copy;
      await vi.waitFor(() => expect(copy()?.documentation).toBe(original.api.documentation));
      expect(editor.freeSessions[editor.activeFreeId!]!.copyFromDraft).toBe(false);
      const row = {id:crypto.randomUUID(), kind:"inline" as const, name:"mark", value:"draft", description:"",
        schema:{kind:"scalar" as const, type:"string" as const}, required:false, enabled:true};
      session.api.contract.request.query.push(row);
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined());
      await expectBody("directory-submit").trigger("click");
      await vi.waitFor(() => expect(copy()?.documentation).toBe(text));
      expect(copy()?.contract.request.query.at(-1)).toMatchObject({name:"mark", value:"draft"});
      expect(editor.freeSessions[editor.activeFreeId!]!.copyFromDraft).toBe(true);
      const foreign = tools.projects!.find((item: {label:string}) => item.label.includes("Documentation transfer"))!;
      const change = {kind:"copy" as const, type:"api" as const, ids:[source.id], parent:source.parent,
        target:target.locator.collectionId, name:"Transferred", includeCases:false};
      await expect(tools.apply({...change, draft:session.api}, tools.revision, foreign.id)).rejects.toThrow("directory-target-changed");
      await tools.apply({...change, draft:tools.draft(source.node)!}, tools.revision, foreign.id);
      const result = await failingApi.directoryInspect({ root:workspace.root, locator:destination.locator });
      const copied = result.project.collections.find(module => module.id === target.locator.collectionId)!.apis;
      expect(copied).toHaveLength(1);
      expect(copied[0]!.documentation).toBe(text);
      expect(copied[0]!.contract.request.query.at(-1)).toMatchObject({name:"mark", value:"draft"});
      expect(session.api.documentation).toBe(original.api.documentation);
      expect(await failingApi.apiGet(locator)).toEqual(original);
    } finally {
      wrapper.unmount();
      if (created) await failingApi.nodeDelete({kind:"project", locator:created.locator});
    }
  });

  it("RC2-10 blocks the local directory draft for invalid design JSON even without a model change, and accepts an explicit saved copy", async () => {
    const wrapper = await mountApp(document.body);
    const write = vi.spyOn(failingApi, "directoryApply");
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
      const session = editor.sessions[editor.activeKey!]!;
      const before = await failingApi.apiGet(JSON.parse(JSON.stringify(session.locator)));
      const request = session.api.contract.request;
      if (request.protocol !== "http") throw Error("Expected HTTP");
      request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string" } };
      session.snapshot = JSON.stringify(session.api);
      await subRadio(wrapper, "design").setValue(true); await flushPromises();
      await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
      await openSchema(wrapper);
      await wrapper.get('[data-testid="schema-examples"]').setValue('["unfinished');
      expect(editor.dirty).toBe(false);
      const tree = wrapper.getComponent(SideTree);
      const tools = tree.props("tools")!;
      const root = tree.props("workspace").findProject(session.locator)!;
      const source = directoryEntries(root, tools.id).find(row => row.id === session.locator.apiId)!;
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(expectBody("directory-copy-invalid").text()).toContain("已保存版本"));
      expect(expectBody("directory-submit").attributes("disabled")).toBeDefined();
      await expect(tools.seed(source, "Bad copy", session.api, false, source.parent)).rejects.toThrow("directory-incomplete");
      await expect(tools.apply({ kind:"copy", type:"api", parent:source.parent, target:source.parent,
        ids:[source.id], includeCases:true, draft:session.api }, tools.revision)).rejects.toThrow("directory-incomplete");
      expect(write).not.toHaveBeenCalled();
      expect(editor.activeFreeId).toBeFalsy();
      chooseAppSelect(wrapper, "directory-copy-source", "saved");
      await vi.waitFor(() => expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined());
      await expectBody("directory-submit").trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="copy-scope"]').text()).toContain("已保存版本的副本"));
      const copied = editor.freeSessions[editor.activeFreeId!]!.request;
      if (copied.protocol !== "http" || before.api.contract.request.protocol !== "http") throw Error("Expected HTTP");
      expect(copied.body).toEqual(before.api.contract.request.body);
      expect(await failingApi.apiGet(JSON.parse(JSON.stringify(session.locator)))).toEqual(before);
    } finally { write.mockRestore(); wrapper.unmount(); }
  });

  it("RC2-10 blocks a local cross-project draft until the invalid case extraction is fixed", async () => {
    const wrapper = await mountApp(document.body);
    const write = vi.spyOn(failingApi, "directoryApply");
    let created: Extract<Awaited<ReturnType<typeof realNodeCreate>>, { kind:"project" }> | undefined;
    try {
      await openLocalDir(wrapper);
      const group = (await failingApi.treeGet()).children?.find(item => item.kind === "group");
      if (group?.kind !== "group") throw Error("Group expected");
      const project = await realNodeCreate({ kind:"project", parent:group.locator, name:"Copy destination" });
      if (project.kind !== "project") throw Error("Project expected");
      created = project;
      const tree = wrapper.getComponent(SideTree);
      const workspace = tree.props("workspace");
      await workspace.refresh();
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
      const session = editor.sessions[editor.activeKey!]!;
      session.api.cases[0]!.extractors = [{ id:crypto.randomUUID(), name:"result", method:"value",
        selector:{ target:"status" }, defaultValue:7 }];
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="extraction-default"]').exists()).toBe(true));
      await wrapper.get('[data-testid="extraction-default"]').setValue("[1,");
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="editor-path"]').exists()).toBe(true));
      const tools = tree.props("tools")!;
      const source = directoryEntries(workspace.findProject(session.locator), tools.id).find(row => row.id === session.locator.apiId)!;
      const target = tools.projects!.find((row: {label: string}) => row.label.includes("Copy destination"))!;
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy-to").trigger("click");
      await vi.waitFor(() => expect(bodyFind("directory-copy-invalid")).not.toBeNull());
      chooseAppSelect(wrapper, "directory-copy-project", target.id);
      await flushPromises();
      expect(expectBody("directory-submit").attributes("disabled")).toBeDefined();
      await expect(tools.apply({kind:"copy", type:"api", parent:source.parent, ids:[source.id], target:source.parent,
        draft:session.api, includeCases:true}, tools.revision, target.id)).rejects.toThrow("directory-incomplete");
      expect(write).not.toHaveBeenCalled();
      await expectBody("directory-close").trigger("click");
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="extraction-default"]').element).toHaveProperty("value", "[1,"));
      await wrapper.get('[data-testid="extraction-default"]').setValue("false");
      expect(tools.draft(source.node)?.cases[0]?.extractors?.[0]?.defaultValue).toBe(false);
    } finally {
      write.mockRestore(); wrapper.unmount();
      if (created) await failingApi.nodeDelete({ kind:"project", locator:created.locator });
    }
  });

  it("RC2-10 rechecks online draft controls after the source read and still permits an explicit saved copy", async () => {
    const { wrapper, online, firstPath, dispose } = await mountOnlineRequestApp();
    const original = failingApi.onlineExecution;
    const buffer = online.sessions["11"]!.buffers[firstPath]!;
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    try {
      online.sessions["11"]!.projects.push({ id:"34", groupId:"22", name:"Other", myRole:"EDITOR" });
      buffer.api!.contract.request.path = "/unsaved";
      await flushPromises();
      const tree = wrapper.getComponent(SideTree), tools = tree.props("tools")!;
      const source = directoryEntries(tree.props("onlineProject"), tools.id).find(row => row.node.id === firstPath)!;
      const draft = tools.draft(source.node)!;
      const destination = ContractProjectSchema.parse({ id:crypto.randomUUID(), name:"Other", globals:{},
        collections:[{id:crypto.randomUUID(), name:"Destination"}] });
      const target = destination.collections[0]!.id;
      let reads = 0, writes = 0;
      failingApi.onlineExecution = async input => {
        if (input.operation === "saveProject") { writes++; throw Error("Unexpected write"); }
        if (input.operation === "assets") { reads++; await gate; }
        return original(input);
      };
      const pending = tools.apply({kind:"copy", type:"api", parent:source.parent, ids:[source.id], target, draft,
        includeCases:true}, tools.revision, "34", {project:destination, revision:"1"});
      await vi.waitFor(() => expect(reads).toBe(1));
      buffer.controlDrafts = { "request.http.body.schema.examples": { value:'["unfinished', error:"Invalid JSON" } };
      resume();
      await expect(pending).rejects.toThrow("directory-incomplete");
      expect(writes).toBe(0);
      await expect(tools.seed(source, "Bad copy", draft, false, source.parent)).rejects.toThrow("directory-incomplete");
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(bodyFind("directory-copy-invalid")).not.toBeNull());
      expect(expectBody("directory-submit").attributes("disabled")).toBeDefined();
      chooseAppSelect(wrapper, "directory-copy-source", "saved");
      await vi.waitFor(() => expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined());
      await expectBody("directory-submit").trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="copy-scope"]').text()).toContain("已保存版本的副本"));
      expect(wrapper.getComponent(OnlineProjectAssets).props("requestDraft")?.request.path).toBe("/first");
      expect(buffer.api!.contract.request.path).toBe("/unsaved");
      expect(buffer.controlDrafts["request.http.body.schema.examples"]?.value).toBe('["unfinished');
      expect(writes).toBe(0);
      const savedCopies: string[] = [];
      failingApi.onlineExecution = async input => {
        if (input.operation !== "saveProject") return original(input);
        expect(input.context.scope.projectId).toBe("34");
        const project = ContractProjectSchema.parse(input.project);
        savedCopies.push(project.collections[0]!.apis[0]!.contract.request.path);
        return { project, problems:[], assets:{ ...input.context.scope, format:"contract-files-v1",
          contractProjectId:project.id, version:"2", manifestHash:"b".repeat(64), files:[] } };
      };
      await tools.apply({ kind:"copy", type:"api", parent:source.parent, ids:[source.id], target,
        includeCases:false }, tools.revision, "34", {project:destination, revision:"1"});
      expect(savedCopies).toEqual(["/first"]);
    } finally { resume(); dispose(); }
  });

  it("RC2-10 guards the online Test editor's invalid JSON independently of the API request buffer", async () => {
    const { wrapper, firstPath, dispose } = await mountOnlineRequestApp();
    try {
      const tree = wrapper.getComponent(SideTree), tools = tree.props("tools")!;
      const source = directoryEntries(tree.props("onlineProject"), tools.id).find(row => row.node.id === firstPath)!;
      const adapter = wrapper.getComponent(OnlineProjectAssets).props("adapter");
      await adapter.editor.load(adapter.apiEntries().find((entry: {locator: {apiId: string}}) => entry.locator.apiId === source.id)!.locator);
      const item = adapter.cases.addCase({ name:"New case", scope:"base" });
      const session = adapter.editor.sessions[adapter.editor.activeKey!]!;
      const draft = tools.draft(source.node)!;
      expect(draft.cases[0]?.id).toBe(item.id);
      const { caseUnit } = await import("../../src/renderer/src/stores/editorDiskRefresh.js");
      session.caseJsonDrafts = new Map([[caseUnit({ caseId:item.id, scope:item.scope }), new Map([["options", "{"]])]]);
      await expect(tools.seed(source, "Invalid", draft, true, source.parent)).rejects.toThrow("directory-incomplete");
      expect(wrapper.find('[data-testid="copy-scope"]').exists()).toBe(false);
      session.caseJsonDrafts.clear();
      await tools.seed(source, "Valid", draft, true, source.parent);
      await vi.waitFor(() => expect(wrapper.getComponent(OnlineProjectAssets).props("requestDraft")?.copy?.cases[0]?.name).toBe("New case"));
    } finally { dispose(); }
  });

  it("can preview a local copy after saving a case, without changing a pending request draft", async () => {
    const wrapper = await mountApp(document.body);
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
      const locator = JSON.parse(JSON.stringify(editor.locator!));
      const before = await failingApi.apiGet(locator);
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="case-name"]').exists()).toBe(true));
      await wrapper.get('[data-testid="case-name"]').setValue("Saved before copy");
      await wrapper.get('[data-testid="case-save"]').trigger("click");
      await vi.waitFor(() => expect(editor.dirty).toBe(false), { timeout: 4000 });
      const saved = await failingApi.apiGet(locator);
      expect(saved.api.cases[0]?.name).toBe("Saved before copy");
      expect(saved.api.contract).toEqual(before.api.contract);
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="editor-path"]').exists()).toBe(true));
      await wrapper.get('[data-testid="editor-path"]').setValue("/pending-copy");
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(bodyFind("directory-impact"), document.querySelector(".directory-form")?.textContent ?? "").not.toBeNull());
      expect(expectBody("directory-submit").attributes("disabled")).toBeUndefined();
      await expectBody("directory-close").trigger("click");
      expect(editor.api?.contract.request.path).toBe("/pending-copy");
      expect(await failingApi.apiGet(locator)).toEqual(saved);
    } finally { wrapper.unmount(); }
  });

  it("distinguishes same-name project destinations within one group in the copy dialog", async () => {
    const wrapper = await mountApp(document.body);
    const created: Array<Extract<Awaited<ReturnType<typeof realNodeCreate>>, { kind: "project" }>> = [];
    try {
      await openLocalDir(wrapper);
      const group = (await failingApi.treeGet()).children?.find(item => item.kind === "group");
      if (group?.kind !== "group") throw new Error("Expected fixture group");
      for (let i = 0; i < 2; i++) {
        const project = await realNodeCreate({ kind: "project", parent: group.locator, name: "Same destination" });
        if (project.kind !== "project") throw new Error("Expected project");
        created.push(project);
      }
      const workspace = wrapper.getComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
      await workspace.refresh();
      await clickApiAndWait(wrapper);
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy-to").trigger("click");
      await vi.waitFor(() => expect(bodyFind("directory-destination")).not.toBeNull());
      const choices = wrapper.findAllComponents({ name: "ASelect" })
        .flatMap(select => (select.props("options") ?? []) as { value: string; label: string }[])
        .filter(item => String(item.label).includes("Same destination"));
      expect(choices.map(item => item.label).sort()).toEqual([1, 2].map(index => group.label + " / Same destination · " + index));
      expect(new Set(choices.map(item => item.value)).size).toBe(2);
    } finally {
      wrapper.unmount();
      for (const project of created) await failingApi.nodeDelete({ kind: "project", locator: project.locator });
    }
  });

  it("keeps the copy name editable and explains local name and write failures without IPC details", async () => {
    const wrapper = await mountApp(document.body);
    const create = vi.spyOn(failingApi, "apiCreateFromRequestDraft");
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const original = await failingApi.treeGet();
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="save-free-btn"]').exists()).toBe(true));
      expect(wrapper.get('[data-testid="copy-scope"]').text()).toContain("已保存版本的副本");
      expect(wrapper.get('[data-testid="copy-scope"]').text()).toContain("保存前不继承模块和文件夹设置");
      create.mockRejectedValueOnce(new Error("Error invoking remote method 'api:create-from-request-draft': Error: directory-name-conflict"));
      await submitNewApiDraft(wrapper, "Duplicate");
      await vi.waitFor(() => expect(expectBody("free-save-error").text()).toContain("目标已有同名接口"));
      expect(expectBody("free-save-error").text()).not.toContain("directory-name-conflict");
      create.mockRejectedValueOnce(new Error("Error invoking remote method 'api:create-from-request-draft': Error: Workspace write failed; no success was recorded."));
      await expectBody("free-save-name").setValue("Retry copy");
      await expectBody("free-save-submit").trigger("click");
      await vi.waitFor(() => expect(expectBody("free-save-error").text()).toContain("无法写入工作区"));
      expect(expectBody("free-save-error").text()).not.toContain("api:create-from-request-draft");
      expect((expectBody("free-save-name").element as HTMLInputElement).value).toBe("Retry copy");
      expect((expectBody("free-save-submit").element as HTMLButtonElement).disabled).toBe(false);
      expect(await failingApi.treeGet()).toEqual(original);
    } finally { create.mockRestore(); wrapper.unmount(); }
  });

  it("requires an explicit reload and target selection after a typed revision conflict on a local copy", async () => {
    const wrapper = await mountApp(document.body);
    const create = vi.spyOn(failingApi, "apiCreateFromRequestDraft");
    let saved: Awaited<ReturnType<ApiccApi["apiCreateFromRequestDraft"]>> | undefined;
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const original = await failingApi.treeGet();
      const module = projectByLabel(original, "示例项目").children.find(item => item.kind === "collection");
      if (module?.kind !== "collection") throw new Error("Expected fixture module");
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="save-free-btn"]').exists()).toBe(true));
      create.mockRejectedValueOnce(new LocalWorkspaceError({ localWorkspaceFailure: true, reason: "revision-conflict" }));
      await submitNewApiDraft(wrapper, "Retargeted copy");
      await vi.waitFor(() => expect(expectBody("free-save-error").text()).toContain("重新读取保存位置"));
      expect((expectBody("free-save-submit").element as HTMLButtonElement).disabled).toBe(true);
      expect(await failingApi.treeGet()).toEqual(original);
      await expectBody("free-save-reload-targets").trigger("click");
      await vi.waitFor(() => expect(bodyFind("free-save-reload-targets")?.isVisible()).not.toBe(true));
      expect((expectBody("free-save-name").element as HTMLInputElement).value).toBe("Retargeted copy");
      expect((expectBody("free-save-submit").element as HTMLButtonElement).disabled).toBe(true);
      expect(create).toHaveBeenCalledTimes(1);
      chooseAppSelect(wrapper, "free-save-target", JSON.stringify(module.locator));
      await flushPromises();
      await expectBody("free-save-submit").trigger("click");
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      saved = await create.mock.results[1]?.value;
      expect(saved?.locator).toMatchObject({ ...module.locator, folderIds: [] });
      expect(create.mock.calls[1]?.[0].copy).toEqual(create.mock.calls[0]?.[0].copy);
    } finally {
      create.mockRestore();
      wrapper.unmount();
      if (saved) await failingApi.nodeDelete({ kind: "api", locator: saved.locator });
    }
  });

  it("D-04 localizes a rejected endpoint deletion without changing workflow or node names", async () => {
    const locale = initI18n();
    locale.setLocale("zh-CN");
    const wrapper = await mountApp(document.body);
    const names = "下单 (order-1: 创建, 核对), API: regression (node-2: retry)";
    const remove = vi.spyOn(failingApi, "nodeDelete").mockRejectedValueOnce(new Error(
      "Error invoking remote method 'node:delete': Error: Cannot delete referenced API/case; workflow callers remain: " + names));
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const before = wrapper.getComponent(RequestEditor).props("editor").locator!;
      const saved = await failingApi.apiGet(before);
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("node-delete").trigger("click");
      await flushPromises();
      await expectBody("dialog-confirm").trigger("click");
      const message = () => wrapper.get('[data-testid="app-error"]').text();
      await vi.waitFor(() => expect(message()).toContain("工作流 · " + names));
      expect(message()).toContain("仍被使用");
      expect(message()).not.toMatch(/invoking remote|workflow callers remain|node:delete/);
      locale.setLocale("en");
      await flushPromises();
      expect(message()).toContain("Workflow · " + names);
      expect(message()).toContain("Resolve these references first");
      expect(remove).toHaveBeenCalledOnce();
      expect(await failingApi.apiGet(before)).toEqual(saved);
    } finally { remove.mockRestore(); wrapper.unmount(); locale.setLocale("zh-CN"); }
  });

  it("D-04 keeps pending case deletions and names the suite both inline and in the app alert", async () => {
    const wrapper = await mountApp(document.body);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const name = "回归 / {order}: 测试, 第二组";
    const save = vi.spyOn(failingApi, "caseDraftSave").mockRejectedValueOnce(new Error(
      "Error invoking remote method 'case:draft:save': Error: Cannot delete referenced API/case; suite callers remain: " + name));
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="case-name"]').exists()).toBe(true));
      const panel = wrapper.getComponent(CasePanel);
      const cases = panel.props("cases"), editor = panel.props("editor");
      const target = editor.api!.cases[0]!, locator = editor.locator!;
      const before = await failingApi.apiGet(locator);
      const kept = cases.addCase({ name: "留在草稿", scope: "base" });
      expect(cases.removeCase(target.id, target.scope)).toBe(true);
      cases.select(kept.id, kept.scope);
      await flushPromises();
      await wrapper.get('[data-testid="case-commit-deletions"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="case-save-error"]').exists()).toBe(true));
      for (const id of ["case-save-error", "app-error"]) {
        const text = wrapper.get(`[data-testid="${id}"]`).text();
        expect(text).toContain("测试套件 · " + name);
        expect(text).not.toMatch(/invoking remote|suite callers remain|case:draft:save/);
      }
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]![3]).toEqual([{ caseId: target.id, scope: target.scope }]);
      expect(cases.pendingNames()).toContain(`${target.name} (${target.scope})`);
      expect(await failingApi.apiGet(locator)).toEqual(before);
    } finally { confirm.mockRestore(); save.mockRestore(); wrapper.unmount(); }
  });

  it("XR-09 closes the deleted API's tab, retaining the original and never dispatching a request", async () => {
    const wrapper=await mountApp(document.body);
    const start=vi.spyOn(failingApi,"debugStart");
    const create=vi.spyOn(failingApi,"apiCreateFromRequestDraft");
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const original=wrapper.getComponent(RequestEditor).props("editor").locator!;
      const originalTabId = wrapper.getComponent(RequestEditor).props("requestTab")!.tabId;
      const source=(await failingApi.apiGet(original)).api;
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(()=>expect(wrapper.find('[data-testid="save-free-btn"]').exists()).toBe(true));
      await submitNewApiDraft(wrapper,"Delete clean tab");
      await vi.waitFor(()=>expect(create).toHaveBeenCalledTimes(1));
      const saved=await create.mock.results[0]!.value;
      const target = { kind: "api" as const, locator: saved.locator };
      const key = localTreeNodeKey({ source: "local", ...target });
      const contains = (node: LocalTreeNodeDTO): boolean =>
        node.key === key || !!node.children?.some(contains);
      onTestFinished(async () => {
        // Preserve any primary test failure and never delete an already-removed copy.
        if (contains(await failingApi.treeGet())) {
          await failingApi.nodeDelete(target);
          expect(contains(await failingApi.treeGet())).toBe(false);
        }
      });
      const copyRow=()=>wrapper.findAll('[data-testid="tree-api-row"]').find(row=>row.text().includes("Delete clean tab"));
      await vi.waitFor(()=>expect(copyRow()).toBeDefined());
      expect(wrapper.get('[data-testid="request-tabs"]').text()).toContain("Delete clean tab");
      await copyRow()!.get('[data-testid="tree-more"]').trigger("click");
      await expectBody("node-delete").trigger("click");await flushPromises();
      const action = vi.spyOn(wrapper.getComponent(SideTree).props("tree"), "deleteNode");
      try {
        await expectBody("dialog-confirm").trigger("click");
        // Closing the dialog only starts the action. Await both the write and
        // the real disk reconciliation before checking the tree or cleaning up.
        await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1));
        expect(await action.mock.results[0]!.value).toBe(true);
        expect(action).toHaveBeenCalledTimes(1);
        expect(action.mock.calls[0]![0]).toEqual(target);
      } finally { action.mockRestore(); }
      await flushPromises();
      expect(copyRow()).toBeUndefined();
      expect(contains(await failingApi.treeGet())).toBe(false);
      await vi.waitFor(()=>expect(wrapper.get('[data-testid="request-tabs"]').text()).not.toContain("Delete clean tab"));
      expect(wrapper.get(`[data-testid="request-tab-${originalTabId}"]`).text()).toContain(source.contract.metadata.name);
      expect((await failingApi.apiGet(original)).api).toEqual(source);
      expect(start).not.toHaveBeenCalled();
    } finally {
      start.mockRestore();create.mockRestore();wrapper.unmount();
    }
  });

  it("XR-06 detects affected unsaved interfaces before moving, and XR-13 keeps the dialog while selecting a destination",async()=>{
    const wrapper=await mountApp(document.body);
    const write=vi.spyOn(failingApi,"directoryApply");
    try {
      await openLocalDir(wrapper); await clickApiAndWait(wrapper);
      const editor=wrapper.getComponent(RequestEditor).props("editor");
      editor.api!.contract.metadata.description="Keep me";
      await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
      await expectBody("directory-move").trigger("click");
      await vi.waitFor(()=>expect(bodyFind("directory-destination")).not.toBeNull());
      expect(expectBody("directory-move-drafts").text()).toContain(editor.api!.contract.metadata.name);
      expect(expectBody("directory-submit").attributes("disabled")).toBeDefined();
      const select=wrapper.findAllComponents({name:"ASelect"}).find(s=>s.attributes("data-testid")==="directory-destination")!;
      const dialog=wrapper.findAllComponents({name:"AModal"}).find(s=>s.props("open")&&s.findComponent(select.vm.$options).exists())!;
      select.vm.$emit("dropdownVisibleChange",true);
      await flushPromises();expect(dialog.props("keyboard")).toBe(false);
      select.vm.$emit("dropdownVisibleChange",false);
      await flushPromises();expect(dialog.props("keyboard")).toBe(true);
      const input=expectBody("directory-destination").get("input");
      await input.trigger("mousedown",{button:0});
      await input.setValue("no results XR13");
      await vi.waitFor(()=>expect(input.attributes("aria-expanded")).toBe("true"));
      const escape=()=>input.element.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",keyCode:27,which:27,bubbles:true,cancelable:true}));
      await escape();await flushPromises();
      expect(input.attributes("aria-expanded")).toBe("false");
      expect(dialog.props("open")).toBe(true);
      expect(bodyFind("directory-destination")).not.toBeNull();
      await escape();await flushPromises();
      await vi.waitFor(()=>expect(bodyFind("directory-destination")).toBeNull());
      expect(editor.api!.contract.metadata.description).toBe("Keep me");
      expect(write).not.toHaveBeenCalled();
    } finally {write.mockRestore();wrapper.unmount();}
  });

  it("directory operations preserve source and cancel a copy without writing", async () => {
    const wrapper=await mountApp(document.body);
    try {
      await openLocalDir(wrapper);
      const original=await failingApi.treeGet();
      const row=wrapper.get('[data-testid="tree-container-row"]');
      await row.get('[data-testid="tree-more"]').trigger("click");
      await expectBody("directory-order").trigger("click");
      expect(expectBody("directory-arrange").text()).toContain("上移");
      await expectBody("directory-close").trigger("click");
      await clickApiAndWait(wrapper);
      const source=wrapper.get('[data-testid="tree-api-row"]');
      await source.get('[data-testid="tree-more"]').trigger("click");
      const menuOrder = [...document.querySelectorAll("[data-testid]")].map(node=>node.getAttribute("data-testid"));
      expect(menuOrder.indexOf("directory-copy")).toBeGreaterThan(menuOrder.indexOf("node-rename"));
      expect(menuOrder.indexOf("directory-copy")).toBeLessThan(menuOrder.indexOf("node-delete"));
      await expectBody("directory-copy-to").trigger("click");
      expect(expectBody("directory-name").element).toBeTruthy();
      await expectBody("directory-close").trigger("click");
      await source.get('[data-testid="tree-more"]').trigger("click");
      await expectBody("directory-copy").trigger("click");
      await vi.waitFor(()=>expect(wrapper.get('[data-testid="request-tabs"]').text()).toContain("副本"));
      const shortcut={key:"d", ctrlKey:true};
      await wrapper.get('[data-testid="tree-search"]').trigger("keydown",shortcut);
      await flushPromises();
      expect(wrapper.get('[data-testid="request-tabs"]').text().match(/副本/g)).toHaveLength(1);
      await source.trigger("keydown",shortcut);
      await vi.waitFor(()=>expect(wrapper.get('[data-testid="request-tabs"]').text().match(/副本/g)).toHaveLength(2));
      await wrapper.get('[data-testid="directory-sort"]').trigger("click");
      await expectBody("directory-desc").trigger("click");
      expect(await failingApi.treeGet()).toEqual(original);
      const workspace=wrapper.getComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
      const parent=wrapper.getComponent(SideTree).props("activeProjectLocator")!;
      const initial=workspace.revision;
      await realNodeCreate({kind:"collection",name:"another module",parent});
      await workspace.refresh();
      expect(workspace.revision).not.toEqual(initial);
      expect(workspace.revision).toEqual(workspace.tree?.revision);
    } finally { wrapper.unmount(); }
  });

  it("refreshes directory revisions after saving project variables without approving an older dialog", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const tree = () => wrapper.getComponent(SideTree);
    const locator = tree().props("activeProjectLocator")!;
    const before = await failingApi.globalsGet(locator);
    const previous = tree().props("tools")!.revision;
    try {
      await wrapper.get('[data-testid="rail-envs"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.findComponent(EnvPanel).exists()).toBe(true));
      const envs = wrapper.getComponent(EnvPanel).props("envs");
      await envs.saveGlobals(locator, { ...before, variables: { ...before.variables, mappedOrigin: "https://demo.invalid", item: "alpha" } });
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await flushPromises();
      const bridge = tree().props("tools")!;
      const fresh = await bridge.inspect();
      expect(bridge.revision).not.toBe(previous);
      expect(bridge.revision).toBe(fresh.revision);
      expect(fresh.project.variables.item).toBe("alpha");
      const module = fresh.project.collections[0]!;
      await expect(bridge.apply({ kind: "order", parent: fresh.project.id, type: "collection", ids: [module.id], before: null }, previous))
        .rejects.toThrow("directory-target-changed");
      expect((await bridge.inspect()).revision).toBe(fresh.revision);
    } finally {
      await failingApi.globalsSave(locator, before);
      expect(await failingApi.globalsGet(locator)).toEqual(before);
      wrapper.unmount();
    }
  });

  it("目录空项目首存默认模块，取消无写入，改名后复用同一模块", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const original = await failingApi.treeGet();
    const group = original.children?.find((node) => node.kind === "group");
    if (group?.kind !== "group") throw new Error("Expected a fixture group");
    const created = await realNodeCreate({ kind: "project", parent: group.locator, name: "Directory first save" });
    if (created.kind !== "project") throw new Error("Expected a fixture project");
    const workspace = wrapper.getComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const collection = () => workspace.findProject(created.locator)?.children.find((node) => node.kind === "collection");
    try {
      await workspace.refresh();
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get(`[data-testid="project-card-${created.id}"]`).trigger("click");
      const startDraft = async () => {
        await vi.waitFor(() => expect(wrapper.find('[data-testid="directory-create"]').isVisible()).toBe(true));
        await wrapper.get('[data-testid="directory-create"]').trigger("click");
        await expectBody("new-api").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-testid="editor-full-url"]').exists()).toBe(true));
      };
      await startDraft();
      expect(wrapper.get('.request-path').text()).toBe("尚未选择保存位置");
      await wrapper.get('[data-testid="editor-full-url"]').setValue("https://example.test/first");
      await wrapper.get('[data-testid="save-free-btn"]').trigger("click");
      expect(expectBody("free-save-target").text()).toContain("未分类接口（默认）");
      await expectBody("free-save-name").setValue("First API");
      await expectBody("free-save-cancel").trigger("click");
      expect(collection()).toBeUndefined();
      await saveNewDirectoryApi(wrapper, "First API");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="tree-default-collection"]').text()).toBe("默认"));
      expect(wrapper.get('.request-path').text()).toBe("未分类接口");
      const initial = collection();
      if (initial?.kind !== "collection") throw new Error("Expected the persisted default module");
      const row = wrapper.get('[data-testid="tree-container-row"]');
      await row.get('[data-testid="tree-more"]').trigger("click");
      const openedMenu = new DOMWrapper(document.body).get('[data-menu-owner="tree-more"]');
      await openedMenu.get('[data-testid="node-rename"]').trigger("click");
      await expectBody("dialog-input").setValue("Renamed intake");
      // The real rename writes the workspace and reloads the tree. Wait for
      // that action before using the DOM polling window for the path update.
      const tree = wrapper.getComponent(SideTree).props("tree") as ReturnType<typeof useTreeStore>;
      const rename = vi.spyOn(tree, "renameNode");
      try {
        await expectBody("dialog-confirm").trigger("click");
        await vi.waitFor(() => expect(rename).toHaveBeenCalledOnce());
        expect(rename).toHaveBeenCalledWith({ kind: "collection", locator: initial.locator }, "Renamed intake");
        await rename.mock.results[0]!.value;
      } finally { rename.mockRestore(); }
      expect(collection()).toMatchObject({ id: initial.id, label: "Renamed intake" });
      await vi.waitFor(() => expect(wrapper.get('.request-path').text()).toBe("Renamed intake"));
      await startDraft();
      await wrapper.get('[data-testid="save-free-btn"]').trigger("click");
      expect(expectBody("free-save-target").text()).toContain("Renamed intake（默认）");
      expect(expectBody("free-save-submit").text().replace(/\s/g, "")).toBe("保存");
      expect(bodyFind("free-save-module-name")).toBeNull();
      await expectBody("free-save-toggle-module").trigger("click");
      expect(expectBody("free-save-module-name").exists()).toBe(true);
      await expectBody("free-save-toggle-module").trigger("click");
      await expectBody("free-save-name").setValue("Second API");
      await waitForDraftCreation(() => expectBody("free-save-submit").trigger("click"));
      await vi.waitFor(() => expect(collection()?.children).toHaveLength(2));
      expect(collection()?.id).toBe(initial.id);
      const bridge = initI18n().i18n.global;
      await vi.waitFor(() => expect(wrapper.get('[data-testid="save-feedback"]').text()).toContain("保存"));
      const language = bridge.locale.value;
      try {
        bridge.locale.value = "en";
        await vi.waitFor(() => expect(wrapper.get('[data-testid="save-feedback"]').text()).toContain("API saved"));
      } finally { bridge.locale.value = language; }
    } finally {
      await failingApi.nodeDelete({ kind: "project", locator: created.locator });
    }
  });

  it("目录删掉预选嵌套容器后保留草稿，经显式重读和重新选择保存", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const workspace = wrapper.getComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const original = await failingApi.treeGet();
    const project = projectByLabel(original, "示例项目");
    const container = project.children.find(node => node.kind === "collection");
    if (container?.kind !== "collection") throw new Error("Expected fixture collection");
    const created = await realNodeCreate({ kind: "folder", parent: container.locator, name: "Directory deleted target" });
    if (created.kind !== "folder") throw new Error("Expected fixture folder");
    const save = vi.spyOn(failingApi, "apiCreateFromRequestDraft");
    let saved: Awaited<ReturnType<ApiccApi["apiCreateFromRequestDraft"]>> | undefined;
    try {
      await workspace.refresh();
      await expandAllCollapsedTreeContainers(wrapper);
      await openNewApiFromContainer(wrapper, created.label);
      expect(wrapper.get(".request-path").text()).toBe(`${container.label} / ${created.label}`);
      await failingApi.nodeDelete({ kind: "folder", locator: created.locator });
      await submitNewApiDraft(wrapper, "After deleted target");
      await vi.waitFor(() => expect(bodyFind("free-save-error")?.text()).toContain("原保存位置已不可用"));
      expect(save).toHaveBeenCalledTimes(1);
      expect(wrapper.get('[data-testid="editor-full-url"]').element.getAttribute("value")).toBe("https://example.test/directory-draft");
      expect(expectBody("free-save-name").element.getAttribute("value")).toBe("After deleted target");
      await expectBody("free-save-reload-targets").trigger("click");
      await vi.waitFor(() => expect(bodyFind("free-save-reload-targets")?.isVisible()).not.toBe(true));
      expect((expectBody("free-save-submit").element as HTMLButtonElement).disabled).toBe(true);
      chooseAppSelect(wrapper, "free-save-target", JSON.stringify(container.locator));
      await flushPromises();
      await expectBody("free-save-submit").trigger("click");
      await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
      saved = await save.mock.results[1]!.value;
      await vi.waitFor(() => expect(wrapper.find('[data-testid="request-editor"]').attributes("data-source-kind")).toBe("asset"));
      expect(saved?.locator).toMatchObject({ ...container.locator, folderIds: [] });
      expect(wrapper.get(".request-path").text()).toBe(container.label);
    } finally {
      save.mockRestore();
      if (saved) await failingApi.nodeDelete({ kind: "api", locator: saved.locator });
      if (workspace.findProject(project.locator)?.children.some(node => node.kind === "collection" && node.children.some(child => child.id === created.id))) {
        await failingApi.nodeDelete({ kind: "folder", locator: created.locator }).catch(() => undefined);
      }
    }
  });

  it("目录项目操作在刷新失败后仍更新、关闭准确项目签并保留其他项目选择", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const workspace = wrapper.getComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const original = await failingApi.treeGet();
    const project = projectByLabel(original, "示例项目");
    const other = await realNodeCreate({ kind: "project", parent: { workspaceId: project.locator.workspaceId, groupId: project.locator.groupId }, name: "Directory project operations" });
    if (other.kind !== "project") throw new Error("Expected fixture project");
    const secondCollection = await realNodeCreate({ kind: "collection", parent: project.locator, name: "Second directory collection" });
    if (secondCollection.kind !== "collection") throw new Error("Expected a second collection");
    const secondApi = await realNodeCreate({ kind: "api", parent: secondCollection.locator, api: { name: "Second directory API", protocol: "http" } });
    let removed = false;
    try {
      await workspace.refresh();
      await clickApiAndWait(wrapper);
      const originalTab = wrapper.getComponent(RequestEditor).props("requestTab") as RequestTab;
      await expandAllCollapsedTreeContainers(wrapper);
      await wrapper.get(`[data-testid="tree-api"][data-node-id="${secondApi.id}"]`).trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.tabId).not.toBe(originalTab.tabId));
      await wrapper.get(`[data-testid="request-tab-${originalTab.tabId}"]`).trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.tabId).toBe(originalTab.tabId));
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get(`[data-testid="project-card-${other.id}"]`).trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-1"]').attributes("aria-selected")).toBe("true"));
      await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(RequestEditor).props("requestTab")?.tabId).toBe(originalTab.tabId));
      expect(wrapper.get('.node.selected [data-testid="tree-api"]').attributes("data-node-id")).not.toBe(secondApi.id);
      await wrapper.get('[data-testid="tree-search"]').setValue("示例集合");
      const container = wrapper.get('[data-testid="tree-container-row"]');
      await container.get('.row-title').trigger("click");
      await workspace.refresh();
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get(`[data-testid="project-card-${other.id}"]`).trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-1"]').attributes("aria-selected")).toBe("true"));
      expect((wrapper.get('[data-testid="tree-search"]').element as HTMLInputElement).value).toBe("");
      await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-0"]').attributes("aria-selected")).toBe("true"));
      expect((wrapper.get('[data-testid="tree-search"]').element as HTMLInputElement).value).toBe("示例集合");
      expect(wrapper.get('[data-testid="tree-container-row"]').classes()).toContain("selected");
      expect(wrapper.find('[data-testid="directory-project-more"]').exists()).toBe(false);
      const openProjectMenu = () => wrapper.get('[data-testid="project-tab-1"]').trigger("contextmenu");
      expect(wrapper.get('[data-testid="project-tab-0"]').attributes("aria-selected")).toBe("true");
      const refresh = vi.spyOn(workspace, "refresh").mockRejectedValue(new Error("injected directory refresh"));
      try {
        await openProjectMenu();
        await expectBody("tab-project-rename").trigger("click");
        await expectBody("dialog-input").setValue("Directory project renamed");
        const rename = vi.spyOn(failingApi, "nodeRename");
        try {
          await expectBody("dialog-confirm").trigger("click");
          expect(rename).toHaveBeenCalledOnce();
          // Do not let teardown delete the second collection while a project write is still running.
          await rename.mock.results[0]!.value;
        } finally { rename.mockRestore(); }
        await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-1"]').text()).toContain("Directory project renamed"));
        await vi.waitFor(() => expect(wrapper.get('[data-testid="app-error"]').text()).toContain("项目更改已保存"));
        await openProjectMenu();
        await expectBody("tab-project-delete").trigger("click");
        await expectBody("dialog-cancel").trigger("click");
        expect(wrapper.find('[data-testid="project-tab-1"]').exists()).toBe(true);
        await openProjectMenu();
        await expectBody("tab-project-delete").trigger("click");
        await vi.waitFor(() => expect(expectBody("dialog-confirm").attributes("disabled"),document.querySelector(".ant-modal-body")?.textContent ?? "").toBeUndefined());
        const remove = vi.spyOn(failingApi, "nodeDelete");
        try {
          await expectBody("dialog-confirm").trigger("click");
          expect(remove).toHaveBeenCalledOnce();
          await remove.mock.results[0]!.value;
        } finally { remove.mockRestore(); }
        await vi.waitFor(() => expect(wrapper.find('[data-testid="project-tab-1"]').exists()).toBe(false));
        removed = true;
      } finally { refresh.mockRestore(); }
      await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-0"]').attributes("aria-selected")).toBe("true"));
      expect(wrapper.get('[data-testid="tree-container-row"]').classes()).toContain("selected");
      const requestTabs = wrapper.getComponent(RequestTabs).props("tabs") as ReturnType<typeof createRequestTabsStore>;
      for (const id of [...requestTabs.order]) await wrapper.get(`[data-testid="request-tab-close-${id}"]`).trigger("click");
      await vi.waitFor(() => expect(requestTabs.order).toHaveLength(0));
      await wrapper.get('[data-testid="rail-run"]').trigger("click");
      const third = await realNodeCreate({ kind: "project", parent: { workspaceId: project.locator.workspaceId, groupId: project.locator.groupId }, name: "Directory view checkpoint" });
      if (third.kind !== "project") throw new Error("Expected another fixture project");
      try {
        await workspace.refresh();
        await wrapper.get('[data-testid="topbar-home"]').trigger("click");
        await wrapper.get(`[data-testid="project-card-${third.id}"]`).trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[data-testid="project-tab-1"]').attributes("aria-selected")).toBe("true"));
        expect(wrapper.get('[data-testid="rail-api"]').attributes("aria-current")).toBe("page");
        await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
        await vi.waitFor(() => expect(requestTabs.order).toHaveLength(1));
        expect(wrapper.get('[data-testid="rail-run"]').attributes("aria-current")).toBe("page");
      } finally { await failingApi.nodeDelete({ kind: "project", locator: third.locator }); }
    } finally {
      if (!removed) await failingApi.nodeDelete({ kind: "project", locator: other.locator }).catch(() => undefined);
      await failingApi.nodeDelete({ kind: "collection", locator: secondCollection.locator });
    }
  });

  it("当前项目可打开 free 请求签并用完整 URL 保留重复 query 顺序发送", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const name = "空模块 free 请求项目";
    const previousNodeCreate = failingApi.nodeCreate;
    const previousOAuthProfilesGet = failingApi.oauthProfilesGet;
    const profileReads: Parameters<ApiccApi["oauthProfilesGet"]>[0][] = [];
    failingApi.oauthProfilesGet = async (input) => {
      profileReads.push(input);
      return { revision: "free-app-revision", profiles: [] };
    };
    let projectLocator: ProjectLocator | null = null;
    try {
      const rootTree = await failingApi.treeGet();
      const group = rootTree.children!.find((node) => node.kind === "group");
      if (!group || group.kind !== "group") throw new Error("Memory workspace is missing its group");
      failingApi.nodeCreate = realNodeCreate;
      try {
        const created = await failingApi.nodeCreate({ kind: "project", parent: group.locator, name });
        if (created.kind !== "project") throw new Error("Memory API did not create the empty project");
        projectLocator = created.locator;
        await failingApi.envCreate({ locator: created.locator, name: "free-oauth-env" });
      } finally {
        failingApi.nodeCreate = previousNodeCreate;
      }
      const projectTree = projectByLabel(await failingApi.treeGet(), name);
      expect(projectTree.children ?? []).toEqual([]);

      const workspace = wrapper.findComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
      await workspace.refresh();
      await wrapper.find('[data-testid="topbar-home"]').trigger("click");
      await flushPromises();
      const projectCard = wrapper.findAll('[data-testid^="project-card-"]').find((candidate) => candidate.text().includes(name));
      if (!projectCard) throw new Error("Empty project was not rendered on HomeView");
      await projectCard.trigger("click");
      await vi.waitFor(() => expect(wrapper.findAll('[data-testid^="project-tab-"]').some((tab) => tab.text().includes(name))).toBe(true));
      await vi.waitFor(() => expect(wrapper.find('[data-testid="request-tab-new-free"]').isVisible()).toBe(true));
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await flushPromises();
      await flushPromises();

      const requestEditor = wrapper.findComponent(RequestEditor);
      const editor = requestEditor.props("editor") as ReturnType<typeof useEditorStore>;
      const debug = requestEditor.props("debug") as ReturnType<typeof useDebugStore>;
      expect(editor.activeFreeSession).toBeTruthy();
      expect(editor.activeFreeSession?.project).toEqual(projectLocator);
      expect(editor.api).toBeNull();
      expect(requestEditor.attributes("data-source-kind")).toBe("free");
      expect(wrapper.find('[data-testid="save-free-btn"]').exists()).toBe(true);
      expect((wrapper.find('[data-testid="save-free-btn"]').element as HTMLButtonElement).disabled).toBe(false);
      const currentTab = requestEditor.props("requestTab") as RequestTab;
      const freeEnvironment = editor.activeFreeSession!.envs.find((item) => item.name === "free-oauth-env");
      if (!freeEnvironment) throw new Error("Free request context did not load its project environment");
      await wrapper.get('[data-testid="project-environment"]').trigger("click");
      await expectBody(`project-env-option-${freeEnvironment.id}`).trigger("click");
      await flushPromises();
      const oauthManager = requestEditor.findComponent(OAuthManager);
      expect(oauthManager.exists()).toBe(true);
      expect(typeof oauthManager.props("api").oauthProfilesGet).toBe("function");
      expect(oauthManager.props("locator")).toEqual(projectLocator);
      expect(oauthManager.props("environmentId")).toBe(freeEnvironment.id);
      expect(JSON.parse(oauthManager.props("contextKey"))).toMatchObject({
        root: currentTab.root,
        project: projectLocator,
        tabId: currentTab.tabId,
        generation: currentTab.generation,
        environmentId: freeEnvironment.id,
        bearerRef: null,
      });
      expect(profileReads.length).toBeGreaterThan(0);
      expect(profileReads.every((input) => JSON.stringify(input.locator) === JSON.stringify(projectLocator))).toBe(true);
      expect(profileReads.at(-1)).toEqual({ locator: projectLocator, environmentId: freeEnvironment.id });

      const input = wrapper.get('[data-testid="editor-full-url"]');
      for (const typed of ["h", "ht", "http", "http:", "http:/", "http://", "http://a", "http://api", "http://api.test"]) {
        await input.setValue(typed);
        expect(editor.activeFreeSession!.urlDraft).toBe(typed);
      }
      await input.setValue("https://example.test/a%20b?x=1&x=two+words&encoded=%2F");
      await flushPromises();
      expect(wrapper.find('[data-testid="editor-base-url"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="editor-path"]').exists()).toBe(false);
      const session = editor.activeFreeSession!;
      expect(session.request).toMatchObject({ baseUrl: "https://example.test", path: "/a%20b" });
      expect(session.request.query.filter((item) => item.kind === "inline").map((item) => [item.name, item.value])).toEqual([
        ["x", "1"], ["x", "two words"], ["encoded", "/"],
      ]);
      expect(session.urlDraft).toBe("https://example.test/a%20b?x=1&x=two+words&encoded=%2F");

      await wrapper.get(`[data-testid="request-tab-close-${currentTab.tabId}"]`).trigger("click");
      await flushPromises();
      expect(document.body.textContent ?? "").toContain("关闭 1 个请求页签");
      expect(expectBody("request-close-items").text()).toContain("未保存");
      expect(document.body.textContent ?? "").not.toContain("此项目有未保存");
      await expectBody("dialog-cancel").trigger("click");
      await flushPromises();

      await wrapper.get('[data-testid="tab-query"]').trigger("click");
      await flushPromises();
      const queryValues = wrapper.findAll('[data-testid="kv-value"]');
      await queryValues[0]!.setValue("updated value");
      await flushPromises();
      expect(session.request.query.filter((item) => item.kind === "inline").map((item) => [item.name, item.value])).toEqual([
        ["x", "updated value"], ["x", "two words"], ["encoded", "/"],
      ]);
      expect(session.urlDraft).toBe("https://example.test/a%20b?x=updated%20value&x=two%20words&encoded=%2F");

      let captured: DebugInvocation | undefined;
      const originalDebugStart = failingApi.debugStart;
      failingApi.debugStart = async (invocation) => {
        captured = invocation;
        return originalDebugStart(invocation);
      };
      try {
        await wrapper.get('[data-testid="send-btn"]').trigger("click");
        await flushPromises();
      } finally {
        failingApi.debugStart = originalDebugStart;
      }
      expect(captured).toMatchObject({ mode: "free", environmentId: freeEnvironment.id, request: { query: [
        { name: "x", value: "updated value" }, { name: "x", value: "two words" }, { name: "encoded", value: "/" },
      ] } });
      const tabState = Object.values(debug.requestTabs).find((state) => state.result?.mode === "free");
      expect(tabState?.result?.source).toMatchObject({ sourceKind: "free", project: projectLocator });
      const freeDebugState = debug.requestTabs[session.tabId]!;
      freeDebugState.settings = { totalTimeoutMs: 4321 };
      freeDebugState.parameters = { retainedParameter: "kept" };
      const freeScroll = wrapper.get<HTMLElement>('[data-testid="request-editor-scroll"]');
      freeScroll.element.scrollTop = 77;
      await freeScroll.trigger("scroll");
      expect(freeDebugState.requestScrollTop).toBe(77);

      await wrapper.get('[data-testid="save-free-btn"]').trigger("click");
      await flushPromises();
      expect(bodyFind("free-save-needs-module")).not.toBeNull();
      const originalFreeTabValue = requestEditor.props("requestTab") as { tabId: string; generation: number };
      const originalFreeTab = { tabId: originalFreeTabValue.tabId, generation: originalFreeTabValue.generation };
      await expectBody("free-save-name").setValue("Saved full URL request");
      await expectBody("free-save-module-name").setValue("Free destination");
      expect((expectBody("free-save-module-name").element as HTMLInputElement).value).toBe("Free destination");
      expect((expectBody("free-save-create-module").element as HTMLButtonElement).disabled).toBe(false);
      const createModule = vi.fn(realNodeCreate);
      failingApi.nodeCreate = createModule;
      try {
        await expectBody("free-save-create-module").trigger("click");
        await flushPromises();
        await flushPromises();
      } finally {
        failingApi.nodeCreate = previousNodeCreate;
      }
      expect(createModule).toHaveBeenCalledExactlyOnceWith({ kind: "collection", parent: projectLocator, name: "Free destination" });
      const createdModule = await createModule.mock.results[0]?.value;
      expect(createdModule).toMatchObject({ kind: "collection", label: "Free destination", locator: { ...projectLocator } });
      const freeSaveError = bodyFind("free-save-error");
      if (freeSaveError) throw new Error(`创建 Free 保存模块失败：${freeSaveError.text()}`);
      const createdProjectTree = projectByLabel(await failingApi.treeGet(), name);
      expect(createdProjectTree.children?.some((node) => node.kind === "collection" && node.label === "Free destination"),
        JSON.stringify(createdProjectTree.children?.map((node) => ({ kind: node.kind, label: node.label, locator: node.locator })))).toBe(true);
      expect(requestEditor.props("requestTab")).toMatchObject({ ...originalFreeTab, tabId: session.tabId, source: { kind: "free" } });

      expect(bodyFind("free-save-name")).not.toBeNull();
      await vi.waitFor(() => {
        const submit = expectBody("free-save-submit");
        expect((submit.element as HTMLButtonElement).disabled,
          `${expectBody("free-save-target").text()} ${bodyFind("free-save-target-missing")?.text() ?? ""}`).toBe(false);
        expect(submit.classes()).not.toContain("ant-btn-loading");
      });
      const saveDraft = vi.spyOn(failingApi, "apiCreateFromRequestDraft");
      try {
        await expectBody("free-save-submit").trigger("click");
        expect(saveDraft).toHaveBeenCalledTimes(1);
        const persisted = await saveDraft.mock.results[0]!.value;
        expect(persisted.locator).toMatchObject({ ...createdModule.locator, apiId: expect.any(String) });
      } finally {
        saveDraft.mockRestore();
      }
      await vi.waitFor(() => {
        expect(bodyFind("free-save-error")?.text()).toBeUndefined();
        expect(wrapper.findComponent(RequestEditor).attributes("data-source-kind")).toBe("asset");
      });

      const convertedRequestEditor = wrapper.findComponent(RequestEditor);
      expect(convertedRequestEditor.attributes("data-source-kind")).toBe("asset");
      expect(editor.activeFreeSession).toBeNull();
      expect(editor.api).not.toBeNull();
      expect(editor.api!.contract.request.query.filter((item) => item.kind === "inline").map((item) => [item.name, item.value])).toEqual([
        ["x", "updated value"], ["x", "two words"], ["encoded", "/"],
      ]);
      expect(debug.requestTabs[session.tabId]).toMatchObject({
        generation: (convertedRequestEditor.props("requestTab") as { generation: number }).generation,
        result: { mode: "free" },
        settings: { totalTimeoutMs: 4321 },
        parameters: { retainedParameter: "kept" },
        requestScrollTop: 77,
      });
      const assetScroll = wrapper.get<HTMLElement>('[data-testid="request-editor-scroll"]');
      expect(assetScroll.element).not.toBe(freeScroll.element);
      expect(assetScroll.element.scrollTop).toBe(77);
      freeScroll.element.scrollTop = 123;
      await freeScroll.trigger("scroll");
      expect(freeDebugState.requestScrollTop).toBe(77);
      expect(convertedRequestEditor.find('[data-testid="save-btn"]').exists()).toBe(true);
      expect(convertedRequestEditor.find('[data-testid="save-feedback"]').text()).toBe("接口已保存。");
      expect(convertedRequestEditor.find('[data-testid="send-btn"]').exists()).toBe(true);
      expect(convertedRequestEditor.find('[data-testid="debug-case-select"]').exists()).toBe(false);
      await convertedRequestEditor.get('[data-testid="linked-cases-open"]').trigger("click");
      await flushPromises();
      const baseCase = editor.api!.cases[0];
      if (!baseCase) throw new Error("保存后的正式接口缺少默认用例入口");
      chooseAppSelect(convertedRequestEditor, "debug-case-select", JSON.stringify([baseCase.id, baseCase.scope]));
      expect(debug.requestTabs[session.tabId]?.selectedCase).toEqual({ caseId: baseCase.id, scope: baseCase.scope });
      await expectBody("linked-cases-close").trigger("click");

      let formalSend: DebugInvocation | undefined;
      const previousDebugStart = failingApi.debugStart;
      failingApi.debugStart = async (invocation) => {
        formalSend = invocation;
        return previousDebugStart(invocation);
      };
      try {
        await convertedRequestEditor.get('[data-testid="send-btn"]').trigger("click");
        await flushPromises();
      } finally {
        failingApi.debugStart = previousDebugStart;
      }
      expect(formalSend).toMatchObject({ mode: "request", environmentId: freeEnvironment.id, locator: editor.locator, request: { query: [
        { name: "x", value: "updated value" }, { name: "x", value: "two words" }, { name: "encoded", value: "/" },
      ] } });
      const convertedRequestTab = convertedRequestEditor.props("requestTab") as { tabId: string; generation: number; source: { kind: string } };
      expect(convertedRequestTab.tabId).toBe(originalFreeTab.tabId);
      expect(convertedRequestTab.generation).toBeGreaterThan(originalFreeTab.generation);
      const convertedTab = convertedRequestTab.source;
      expect(convertedTab.kind).toBe("asset");
    } finally {
      failingApi.nodeCreate = previousNodeCreate;
      failingApi.oauthProfilesGet = previousOAuthProfilesGet;
      if (projectLocator) await failingApi.nodeDelete({ kind: "project", locator: projectLocator }).catch(() => undefined);
    }
  });

  it("无效 Free URL 不保存；保存等待期间 URL 改变时保留原 free 草稿", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const name = "Free URL pending guard";
    const previousNodeCreate = failingApi.nodeCreate;
    let projectLocator: ProjectLocator | null = null;
    let targetParent: ApiParentLocator | null = null;
    try {
      const rootTree = await failingApi.treeGet();
      const group = rootTree.children!.find((node) => node.kind === "group");
      if (!group || group.kind !== "group") throw new Error("Memory workspace is missing its group");
      failingApi.nodeCreate = realNodeCreate;
      try {
        const createdProject = await failingApi.nodeCreate({ kind: "project", parent: group.locator, name });
        if (createdProject.kind !== "project") throw new Error("Memory API did not create the Free URL fixture project");
        projectLocator = createdProject.locator;
        const createdModule = await failingApi.nodeCreate({ kind: "collection", parent: createdProject.locator, name: "Destination" });
        if (createdModule.kind !== "collection") throw new Error("Memory API did not create the destination module");
        targetParent = createdModule.locator;
      } finally {
        failingApi.nodeCreate = previousNodeCreate;
      }

      const workspace = wrapper.findComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
      await workspace.refresh();
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await flushPromises();
      const projectCard = wrapper.findAll('[data-testid^="project-card-"]').find((candidate) => candidate.text().includes(name));
      if (!projectCard) throw new Error("Free URL fixture project was not rendered on HomeView");
      await projectCard.trigger("click");
      await vi.waitFor(() => expect(wrapper.findAll('[data-testid^="project-tab-"]').some((tab) => tab.text().includes(name))).toBe(true));
      await flushPromises();
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await flushPromises();
      await flushPromises();

      const requestEditor = wrapper.findComponent(RequestEditor);
      const editor = requestEditor.props("editor") as ReturnType<typeof useEditorStore>;
      const session = editor.activeFreeSession;
      if (!session || !projectLocator || !targetParent) throw new Error("Free URL fixture session was not initialized");
      const tab = requestEditor.props("requestTab") as { tabId: string; generation: number };
      const input = wrapper.get('[data-testid="editor-full-url"]');
      await input.setValue("https://example.test/pending?value=original");
      await flushPromises();
      const validUrlDraft = session.urlDraft;
      await wrapper.get('[data-testid="save-free-btn"]').trigger("click");
      await flushPromises();
      await vi.waitFor(() => expect(bodyFind("free-save-target")).not.toBeNull());
      chooseAppSelect(wrapper, "free-save-target", JSON.stringify(targetParent));
      await expectBody("free-save-name").setValue("Pending URL draft");

      await input.setValue("not a full URL");
      await flushPromises();
      expect(session.urlDraftInvalid).toBe(true);
      const saveFreeRequest = requestEditor.props("saveFreeRequest");
      if (!saveFreeRequest) throw new Error("Free save callback was not provided");
      const originalCreateFromDraft = failingApi.apiCreateFromRequestDraft.bind(failingApi);
      const createFromDraft = vi.fn(originalCreateFromDraft);
      failingApi.apiCreateFromRequestDraft = createFromDraft;
      try {
        await expect(saveFreeRequest(tab as never, targetParent, "Invalid URL draft", session.request, []))
          .rejects.toThrow();
        expect(createFromDraft).not.toHaveBeenCalled();
      } finally {
        failingApi.apiCreateFromRequestDraft = originalCreateFromDraft;
      }
      expect((wrapper.get('[data-testid="save-free-btn"]').element as HTMLButtonElement).disabled).toBe(true);
      expect((expectBody("free-save-submit").element as HTMLButtonElement).disabled).toBe(true);
      expect(wrapper.find('[data-testid="free-url-draft-error"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="editor-protocol"]').attributes("disabled")).toBeDefined();
      expect(session.urlDraft).toBe("not a full URL");

      await input.setValue(validUrlDraft);
      await flushPromises();
      expect(wrapper.get('[data-testid="editor-protocol"]').attributes("disabled")).toBeUndefined();
      let releaseCreate!: () => void;
      let markCreateStarted!: () => void;
      const createStarted = new Promise<void>((resolve) => { markCreateStarted = resolve; });
      const createGate = new Promise<void>((resolve) => { releaseCreate = resolve; });
      const deferredCreate = vi.fn(async (draftInput: Parameters<typeof originalCreateFromDraft>[0]) => {
        markCreateStarted();
        await createGate;
        return originalCreateFromDraft(draftInput);
      });
      failingApi.apiCreateFromRequestDraft = deferredCreate;
      try {
        await expectBody("free-save-submit").trigger("click");
        await createStarted;
        await input.setValue("not a full URL");
        await flushPromises();
        releaseCreate();
        const persisted = await deferredCreate.mock.results[0]?.value;
        expect(persisted?.locator).toMatchObject({ ...targetParent, apiId: expect.any(String) });
        await vi.waitFor(() => expect(bodyFind("free-save-error")?.text()).toContain("源请求签已变化"));
        expect(editor.freeSessions[session.tabId]).toBe(session);
        expect(requestEditor.props("requestTab")).toMatchObject({ ...tab, source: { kind: "free" } });
        expect(session.urlDraft).toBe("not a full URL");
        expect(session.urlDraftInvalid).toBe(true);
        expect(bodyFind("free-save-name")).not.toBeNull();
      } finally {
        releaseCreate();
        failingApi.apiCreateFromRequestDraft = originalCreateFromDraft;
      }
    } finally {
      failingApi.nodeCreate = previousNodeCreate;
      if (projectLocator) await failingApi.nodeDelete({ kind: "project", locator: projectLocator }).catch(() => undefined);
    }
  });

  it("Free history 响应迟到时尊重原请求签与项目导航代次", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
    await flushPromises();
    await flushPromises();

    const requestTabs = wrapper.findComponent(RequestTabs).props("tabs") as ReturnType<typeof createRequestTabsStore>;
    const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
    const history = wrapper.findComponent(DebugHistory);
    const debug = history.props("debug") as ReturnType<typeof useDebugStore>;
    const replayFree = history.props("replayFree");
    if (!replayFree) throw new Error("Free history replay callback was not provided");
    const firstTab = requestTabs.activeTab;
    const firstSession = editor.activeFreeSession;
    if (!firstTab || firstTab.source.kind !== "free" || !firstSession) throw new Error("Initial Free request tab was not initialized");

    type RestoreResult = Awaited<ReturnType<typeof failingApi.debugHistoryRestore>>;
    const pendingReplies: Array<(result: RestoreResult) => void> = [];
    const originalRestore = failingApi.debugHistoryRestore;
    const originalReplay = failingApi.debugHistoryReplay;
    const deferredRestore = vi.fn(async (_input: Parameters<typeof failingApi.debugHistoryRestore>[0]) =>
      new Promise<RestoreResult>((resolve) => pendingReplies.push(resolve)));
    const replayHistory = vi.fn(async (_input: Parameters<typeof failingApi.debugHistoryReplay>[0]) => {
      throw new Error("late history replay must not start");
    });
    failingApi.debugHistoryRestore = deferredRestore;
    failingApi.debugHistoryReplay = replayHistory;
    const historyDraftId = "30000000-0000-4000-8000-000000000004";
    const makeRestoreResult = (request: typeof firstSession.request, sourceAvailable = true): RestoreResult => ({
      invocation: {
        mode: "free",
        project: { ...project.locator },
        draftId: historyDraftId,
        request: JSON.parse(JSON.stringify(request)) as typeof firstSession.request,
        parameters: {},
        fields: [],
      },
      sourceChanged: false,
      sourceAvailable,
    });
    const sentinelPreview = {
      mode: "free" as const,
      project: { ...project.locator },
      draftId: "30000000-0000-4000-8000-000000000005",
      request: { ...firstSession.request, path: "/preserved-preview" },
      parameters: {},
      fields: [],
    };
    const previewState = debug as unknown as { freeRestoredPreview: DebugInvocation | null };
    previewState.freeRestoredPreview = sentinelPreview;
    const replay = (historyId: string) => replayFree({ historyId, exchangeOrder: 1, project: project.locator, draftId: historyDraftId });
    const releaseNext = async (sourceAvailable = true, request = firstSession.request) => {
      await vi.waitFor(() => expect(pendingReplies).toHaveLength(1));
      pendingReplies.shift()!(makeRestoreResult(request, sourceAvailable));
    };

    try {
      const firstLateReplay = replay("30000000-0000-4000-8000-000000000006");
      await vi.waitFor(() => expect(pendingReplies).toHaveLength(1));
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await flushPromises();
      const secondTabId = requestTabs.activeId;
      expect(secondTabId).not.toBeNull();
      expect(secondTabId).not.toBe(firstTab.tabId);
      await releaseNext(false);
      await firstLateReplay;
      expect(requestTabs.order).toHaveLength(2);
      expect(requestTabs.activeId).toBe(secondTabId);
      expect(previewState.freeRestoredPreview).toEqual(sentinelPreview);
      expect(replayHistory).not.toHaveBeenCalled();

      const secondSession = editor.freeSessions[secondTabId!]!;
      const closingLateReplay = replay("30000000-0000-4000-8000-000000000007");
      await vi.waitFor(() => expect(pendingReplies).toHaveLength(1));
      await wrapper.get(`[data-testid="request-tab-close-${secondTabId}"]`).trigger("click");
      await vi.waitFor(() => expect(requestTabs.tabs[secondTabId!]).toBeUndefined());
      await releaseNext(true, secondSession.request);
      await closingLateReplay;
      expect(requestTabs.order).toEqual([firstTab.tabId]);
      expect(requestTabs.activeId).toBe(firstTab.tabId);
      expect(previewState.freeRestoredPreview).toEqual(sentinelPreview);
      expect(replayHistory).not.toHaveBeenCalled();

      await wrapper.get(`[data-testid="request-tab-close-${firstTab.tabId}"]`).trigger("click");
      await vi.waitFor(() => expect(requestTabs.order).toHaveLength(0));
      expect(requestTabs.activeId).toBeNull();
      const noTabLateReplay = replay("30000000-0000-4000-8000-000000000008");
      await vi.waitFor(() => expect(pendingReplies).toHaveLength(1));
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
      await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
      await flushPromises();
      expect(history.props("projectLocator")).toEqual(project.locator);
      await releaseNext(true);
      await noTabLateReplay;
      expect(requestTabs.order).toHaveLength(0);
      expect(requestTabs.activeId).toBeNull();
      expect(previewState.freeRestoredPreview).toEqual(sentinelPreview);
      expect(replayHistory).not.toHaveBeenCalled();
    } finally {
      failingApi.debugHistoryRestore = originalRestore;
      failingApi.debugHistoryReplay = originalReplay;
    }
  });

  it("free context 尚未返回时不把上一正式接口暴露为 free 签的可编辑请求", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const collection = project.children!.find((node) => node.kind === "collection");
    const apiNode = collection?.children?.find((node) => node.kind === "api");
    if (!apiNode || apiNode.kind !== "api") throw new Error("示例项目缺少用于加载隔离回归的接口");
    const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
    await editor.load(apiNode.locator);
    const originalPath = editor.api!.contract.request.path;
    const detail = await failingApi.debugProjectContext(project.locator);
    let release!: (value: typeof detail) => void;
    const originalContext = failingApi.debugProjectContext;
    failingApi.debugProjectContext = async () => new Promise((resolve) => { release = resolve; });
    try {
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await flushPromises();
      const leakedPath = wrapper.find('[data-testid="editor-path"]');
      if (leakedPath.exists()) await leakedPath.setValue("/wrong-free-owner");
      expect(editor.api!.contract.request.path).toBe(originalPath);
      expect(wrapper.find('[data-testid="editor-path"]').exists()).toBe(false);
    } finally {
      release(detail);
      failingApi.debugProjectContext = originalContext;
    }
  });

  it("关闭项目签对 dirty 请求签只确认一次；拒绝不驱逐，接受后清除所属请求会话", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
    await flushPromises();
    await flushPromises();
    const requestEditor = wrapper.findComponent(RequestEditor);
    const editor = requestEditor.props("editor") as ReturnType<typeof useEditorStore>;
    const debug = requestEditor.props("debug") as ReturnType<typeof useDebugStore>;
    const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    const session = editor.activeFreeSession;
    if (!session) throw new Error("Free request session was not initialized");
    await wrapper.get('[data-testid="editor-full-url"]').setValue("https://example.test/dirty");
    await flushPromises();
    expect(editor.dirty).toBe(true);

    await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
    await flushPromises();
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).not.toBeNull();
    expect(tabs.tabs).toHaveLength(1);
    await expectBody("dialog-cancel").trigger("click");
    await flushPromises();
    expect(tabs.tabs).toHaveLength(1);
    expect(editor.freeSessions[session.tabId]).toBe(session);
    expect(debug.requestTabs[session.tabId]).toBeDefined();

    await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
    await flushPromises();
    await expectBody("dialog-confirm").trigger("click");
    await vi.waitFor(() => expect(tabs.tabs).toHaveLength(0));
    expect(editor.freeSessions[session.tabId]).toBeUndefined();
    expect(debug.requestTabs[session.tabId]).toBeUndefined();
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
  });

  it("只有正式设计器原始 JSON 草稿也触发请求签关闭确认，取消后保留原文", async () => {
    const dirtyCheckRegistration = vi.spyOn(failingApi, "onDirtyCheck");
    const wrapper = await mountApp();
    const aggregateHasDrafts = dirtyCheckRegistration.mock.calls.at(-1)?.[0];
    dirtyCheckRegistration.mockRestore();
    if (!aggregateHasDrafts) throw new Error("App did not register its exit dirty-check handler");
    await openLocalDir(wrapper);
    await flushPromises();
    await clickApiAndWait(wrapper);
    const requestEditor = wrapper.findComponent(RequestEditor);
    const editor = requestEditor.props("editor") as ReturnType<typeof useEditorStore>;
    const tabs = wrapper.findComponent(RequestTabs).props("tabs") as ReturnType<typeof createRequestTabsStore>;
    const tabId = tabs.activeId;
    if (!tabId || tabs.tabs[tabId]?.source.kind !== "asset") throw new Error("The selected API request tab was not initialized");
    const session = editor.sessions[editor.activeKey!]!;
    if (session.api.contract.request.protocol !== "http") throw new Error("The seeded API must use HTTP");
    session.api.contract.request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string" } };
    session.snapshot = JSON.stringify(session.api);
    expect(editor.dirty).toBe(false);
    expect(aggregateHasDrafts()).toBe(false);

    await subRadio(wrapper, "design").setValue(true);
    await flushPromises();
    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue("invalid-only-raw-draft");
    expect(editor.dirty).toBe(false);
    expect(aggregateHasDrafts()).toBe(true);

    await wrapper.get(`[data-testid="request-tab-close-${tabId}"]`).trigger("click");
    await flushPromises();
    expect(bodyFind("dialog-confirm")).not.toBeNull();
    expect(tabs.activeId).toBe(tabId);
    await expectBody("dialog-cancel").trigger("click");
    await flushPromises();
    expect(aggregateHasDrafts()).toBe(true);
    expect(tabs.activeId).toBe(tabId);
    expect(editor.sessions[editor.activeKey!]!.api).toBe(session.api);
    expect((wrapper.get('[data-testid="schema-default"]').element as HTMLTextAreaElement).value).toBe("invalid-only-raw-draft");
  });

  it.each(["project", "workspace", "mock"])("D-09 关闭期间新开并编辑自由请求，保留所属项目和新输入 (%s)", async mode => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const projects = wrapper.getComponent(ProjectTabs).props("tabs");
    const requests = wrapper.getComponent(RequestTabs).props("tabs");
    const { editor, debug, requestTab } = wrapper.getComponent(RequestEditor).props();
    const owner = projects.activeTab!, original = requestTab!;
    const state = debug.requestTabState(original);
    state.sending = true;
    state.activeRunId = "slow-close";
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const cancel = vi.spyOn(failingApi, "debugCancel").mockImplementation(async () => {
      if (mode !== "mock") await gate;
      return { status: "cancelled" as const };
    });
    const stopMock = vi.spyOn(failingApi, "mockProjectClose").mockImplementation(async () => {
      if (mode === "mock") await gate;
    });
    try {
      const workspaceClose = mode === "workspace" ? projects.closeWorkspaceTabs(owner.workspaceRef) : undefined;
      if (!workspaceClose) {
        await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
        await flushPromises();
        await expectBody("dialog-confirm").trigger("click");
      }
      await vi.waitFor(() => expect(mode === "mock" ? stopMock : cancel).toHaveBeenCalledTimes(1));
      await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
      await vi.waitFor(() => expect(editor.activeFreeSession).not.toBeNull());
      const late = editor.activeFreeSession!;
      await wrapper.get('[data-testid="editor-full-url"]').setValue("https://example.test/late-draft");
      release();
      if (workspaceClose) expect(await workspaceClose).toBe(false);
      await vi.waitFor(() => expect(wrapper.get('[data-testid="app-error"]').text()).toContain("已保留项目和草稿"));
      expect(projects.activeTab).toBe(owner);
      expect(projects.projectHasDrafts(owner.tabId)).toBe(true);
      expect(requests.activeId).toBe(late.tabId);
      expect(editor.freeSessions[late.tabId]).toBe(late);
      expect(late.request.path).toBe("/late-draft");
      expect((wrapper.get('[data-testid="editor-full-url"]').element as HTMLInputElement).value).toBe("https://example.test/late-draft");
      if (mode !== "mock") {
        expect(requests.tabs[original.tabId]).toBe(original);
        expect(stopMock).not.toHaveBeenCalled();
      }
      state.sending = false;
      state.activeRunId = state.cancelRunId = null;
      await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
      await flushPromises();
      await expectBody("dialog-confirm").trigger("click");
      await vi.waitFor(() => expect(projects.tabs).toHaveLength(0));
      expect(requests.order).toEqual([]);
      expect(editor.freeSessions[late.tabId]).toBeUndefined();
    } finally {
      release();
      cancel.mockRestore();
      stopMock.mockRestore();
    }
  });

  it("D-09 关签等待取消回执期间改动另一处输入，旧确认不能丢掉新草稿", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const request = wrapper.getComponent(RequestEditor);
    const { editor, debug, cases, requestTab } = request.props();
    const design = request.props("designControls") as ReturnType<typeof import("../../src/renderer/src/stores/design.js").useDesignStore>;
    const tabs = wrapper.getComponent(RequestTabs).props("tabs");
    if (!requestTab || !cases || !editor.activeKey) throw new Error("Expected an open API request");
    const key = editor.activeKey, session = editor.sessions[key]!;
    await vi.waitFor(() => expect(design.activeKey).toBe(key));
    const designOwner = design.sessionIdentity!;
    const state = debug.requestTabState(requestTab);
    state.parameters = { existing: "already dirty" };
    const item = session.api.cases[0]!;
    const unit = caseUnit({ caseId: item.id, scope: item.scope });
    const override = JSON.stringify([JSON.stringify([key, session.generation]), item.id, item.scope]);
    const invalid = useCaseJsonDrafts(() => ({ session, unit }), "assertion");
    invalid.set("row", "options", "{first");
    cases.overrideDrafts.set(override, { text: "{old", error: "invalid" });
    const current = session.api.contract.request;
    if (current.protocol !== "http") throw new Error("Expected an HTTP request");
    current.body = { kind: "none" };
    item.requestOverride = { ...current, body: { kind: "none" } };
    function editHiddenBody(target: typeof current) {
      if (target.protocol !== "http") throw new Error("Expected an HTTP request");
      const text = editBodyKind(target.body, "text");
      if (text.kind !== "text") throw new Error("Expected text body");
      text.content = "new hidden input";
      target.body = editBodyKind(text, "none");
    }
    const changes: Record<string, () => void> = {
      "case-json": () => invalid.set("row", "options", "{second"),
      "case-override": () => cases.overrideDrafts.get(override)!.text = "{new",
      "design-control": () => design.setControlDraft("contract.request.query", "invalid", "invalid"),
      document: () => design.setContent("New documentation"),
      environment: () => state.selectedEnvironmentId = "changed-environment",
      history: () => state.parentHistoryId = "new-parent",
      body: () => editHiddenBody(current),
      "case-body": () => editHiddenBody(item.requestOverride!),
    };
    const cancel = vi.spyOn(failingApi, "debugCancel");
    try {
      for (const [runId, change] of Object.entries(changes)) {
        state.sending = true;
        state.activeRunId = runId;
        let complete!: (result: Awaited<ReturnType<typeof failingApi.debugCancel>>) => void;
        cancel.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
        const pending = tabs.close(requestTab.tabId);
        await flushPromises();
        expect(expectBody("request-close-items").text()).toContain("未保存");
        await expectBody("dialog-confirm").trigger("click");
        await flushPromises();
        expect(cancel).toHaveBeenLastCalledWith({ runId });
        change();
        complete({ status: "cancelled" });
        expect(await pending, runId).toBe(false);
        expect(tabs.activeTab, runId).toBe(requestTab);
        expect(editor.sessions[key], runId).toBe(session);
        expect(debug.requestTabs[requestTab.tabId], runId).toBe(state);
        expect(wrapper.get('[data-testid="app-error"]').text()).toContain("请重新核对");
        state.sending = false;
        state.activeRunId = state.cancelRunId = null;
      }
      expect(invalid.get("row", "options")).toBe("{second");
      expect(cases.overrideDrafts.get(override)?.text).toBe("{new");
      expect(design.activeControlDrafts["contract.request.query"]?.value).toBe("invalid");
      expect(design.content).toBe("New documentation");
      expect(state).toMatchObject({ selectedEnvironmentId: "changed-environment", parentHistoryId: "new-parent" });
      expect(hasAlternateBody(current)).toBe(true);
      expect(hasAlternateBody(item.requestOverride)).toBe(true);
      const retried = tabs.close(requestTab.tabId);
      await flushPromises();
      const other = JSON.stringify([JSON.stringify(["other-api", session.generation]), item.id, item.scope]);
      cases.overrideDrafts.set(other, { text: "{other", error: "invalid" });
      await expectBody("dialog-confirm").trigger("click");
      expect(await retried).toBe(true);
      expect(editor.sessions[key]).toBeUndefined();
      expect(debug.requestTabs[requestTab.tabId]).toBeUndefined();
      expect(design.controlDrafts[designOwner]).toBeUndefined();
      expect(design.drafts[key]).toBeUndefined();
      expect(design.content).toBe("");
      expect(invalid.get("row", "options")).toBeUndefined();
      expect(cases.overrideDrafts.has(override)).toBe(false);
      expect(cases.overrideDrafts.get(other)?.text).toBe("{other");
      cases.overrideDrafts.delete(other);
    } finally { cancel.mockRestore(); }
  });

  it("D-09 自由请求确认期间更改暂存协议的隐藏正文，保留输入且不被其他签的草稿阻塞", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const asset = wrapper.getComponent(RequestEditor).props("requestTab")!;
    await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click");
    await flushPromises();
    const { editor, debug, requestTab } = wrapper.getComponent(RequestEditor).props();
    const tabs = wrapper.getComponent(RequestTabs).props("tabs");
    const free = editor.activeFreeSession!;
    const state = debug.requestTabState(requestTab!);
    state.parameters = { before: "unsaved" };
    await wrapper.get(`[data-testid="request-tab-${asset.tabId}"]`).trigger("click");
    await vi.waitFor(() => expect(editor.activeKey).not.toBeNull());
    expect(tabs.activeId).toBe(asset.tabId);
    const design = wrapper.getComponent(RequestEditor).props("designControls")!;
    if (free.request.protocol !== "http") throw new Error("Expected an HTTP request");
    const http = free.request;
    const { method: _method, body: _body, ...common } = http;
    const socket = { ...common, protocol: "websocket" as const };
    free.request = switchProtocolDraft(free.protocolDrafts, http, http, socket);
    const close = tabs.close(free.tabId);
    await flushPromises();
    const current = switchProtocolDraft(free.protocolDrafts, free.request, http, http);
    if (current.protocol !== "http") throw new Error("Expected the HTTP draft");
    const kind = current.body.kind;
    const text = editBodyKind(current.body, "text");
    if (text.kind !== "text") throw new Error("Expected text body");
    text.content = "changed between confirmations";
    current.body = editBodyKind(text, kind);
    free.request = switchProtocolDraft(free.protocolDrafts, current, http, socket);
    await expectBody("dialog-confirm").trigger("click");
    expect(await close).toBe(false);
    expect(editor.freeSessions[free.tabId]).toBe(free);
    const retry = tabs.close(free.tabId);
    await flushPromises();
    design.setControlDraft("title", "another API", null);
    await expectBody("dialog-confirm").trigger("click");
    expect(await retry).toBe(true);
    expect(editor.freeSessions[free.tabId]).toBeUndefined();
    expect(design.activeControlDrafts.title?.value).toBe("another API");
  });

  it("R7 后续 还原缺省参数后可直接关闭请求和项目签，其他改动仍需确认", async () => {
    const registration = vi.spyOn(failingApi, "onDirtyCheck");
    const wrapper = await mountApp();
    const hasDrafts = registration.mock.calls.at(-1)?.[0];
    registration.mockRestore();
    if (!hasDrafts) throw new Error("Missing desktop dirty-check handler");
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const editor = wrapper.getComponent(RequestEditor).props("editor");
    const projectTabs = wrapper.getComponent(ProjectTabs).props("tabs");
    const requests = wrapper.getComponent(RequestTabs).props("tabs");
    const requestTab = wrapper.getComponent(RequestEditor).props("requestTab");
    if (!requestTab || !editor.activeKey) throw new Error("Expected API request");
    const session = editor.sessions[editor.activeKey]!;
    session.api.contract.request.query = [{ kind: "inline", id: "restore-query", name: "query", schema: { kind: "scalar", type: "string" },
      required: false, enabled: true, description: "" }];
    session.snapshot = JSON.stringify(session.api);
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    const query = wrapper.get('[data-testid="kv-value"]');
    await query.setValue("edited");
    expect(hasDrafts()).toBe(true);
    await query.setValue("");
    expect(hasDrafts()).toBe(false);
    await wrapper.get('[data-testid="asset-metadata-toggle"]').trigger("click");
    const name = session.api.contract.metadata.name;
    await wrapper.get('[data-testid="asset-metadata-name"]').setValue("other edit");
    await wrapper.get(`[data-testid="request-tab-close-${requestTab.tabId}"]`).trigger("click");
    await vi.waitFor(() => expect(bodyFind("dialog-confirm")).not.toBeNull());
    await expectBody("dialog-cancel").trigger("click");
    await wrapper.get('[data-testid="asset-metadata-name"]').setValue(name);
    expect(hasDrafts()).toBe(false);
    await wrapper.get(`[data-testid="request-tab-close-${requestTab.tabId}"]`).trigger("click");
    await vi.waitFor(() => expect(requests.tabs[requestTab.tabId]).toBeUndefined());
    expect(bodyFind("dialog-confirm")).toBeNull();
    await wrapper.get('[data-testid="tab-close-0"]').trigger("click");
    await vi.waitFor(() => expect(projectTabs.tabs).toHaveLength(0));
    expect(bodyFind("dialog-confirm")).toBeNull();
  });

  it("唯一项目签从主页切回时恢复原项目及未保存请求草稿", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);

    const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    expect(tabs.tabs).toHaveLength(1);
    const tabId = tabs.tabs[0]!.tabId;
    const workspace = wrapper.findComponent(TopBar).props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const workspaceOpen = vi.spyOn(workspace, "open");
    const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof import("../../src/renderer/src/stores/editor.js").useEditorStore>;
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const collection = project.children!.find((node) => node.kind === "collection");
    const apiNode = collection?.children?.find((node) => node.kind === "api");
    if (!apiNode || apiNode.kind !== "api") throw new Error("示例项目缺少用于回归的接口");
    await editor.load(apiNode.locator);
    const draftPath = "/f2b-home-return-draft";
    editor.api!.contract.request.path = draftPath;
    expect(editor.dirty).toBe(true);

    await wrapper.get('[data-testid="topbar-home"]').trigger("click");
    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
    const card = wrapper.get(`[data-testid="project-card-${project.id}"]`);
    expect(card.text()).toContain("已打开");
    await card.get(".card-name").trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="module-rail"]').exists()).toBe(true);
    expect(wrapper.findComponent(RequestEditor).exists()).toBe(true);
    expect(tabs.tabs).toHaveLength(1);
    expect(tabs.tabs[0]!.tabId).toBe(tabId);
    expect(editor.api?.contract.request.path).toBe(draftPath);
    expect(editor.dirty).toBe(true);
    expect(workspaceOpen).not.toHaveBeenCalled();
  });

  it("主页选择实际目录时复用当前树，并从另一目录激活原项目签及请求草稿", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const editor = wrapper.getComponent(RequestEditor).props("editor");
    const original = workspace.root;
    const originalTab = tabs.activeTabId;
    const originalTree = workspace.tree;
    const copy = "/tmp/workspace-physical-copy";
    const alias = "/tmp/workspace-picker-alias";
    const draftPath = "/kept-after-workspace-alias";
    editor.api!.contract.request.path = draftPath;
    const picker = vi.spyOn(failingApi, "wsPickDirectory").mockResolvedValue(alias);
    const actualResolver = failingApi.wsResolveRoot.bind(failingApi);
    const resolver = vi.spyOn(failingApi, "wsResolveRoot").mockImplementation((path) => path === alias ? Promise.resolve(original) : actualResolver(path));
    const open = vi.spyOn(failingApi, "wsOpen");

    async function chooseAlias() {
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get('[data-testid="home-workspace-more"]').trigger("click");
      await expectBody("home-open-dir").trigger("click");
    }

    try {
      await chooseAlias();
      await vi.waitFor(() => expect(open).toHaveBeenCalledWith(original, undefined));
      await vi.waitFor(() => expect(workspace.hasPendingOpen()).toBe(false));
      expect(resolver).toHaveBeenCalledWith(alias);
      expect(workspace.tree).toBe(originalTree);
      expect(wrapper.findComponent(HomeView).exists()).toBe(true);

      await workspace.open(copy);
      const card = wrapper.findAll('[data-testid^="project-card-"]').find((item) => item.get(".card-name").text() === "示例项目")!;
      await card.get(".card-name").trigger("click");
      await vi.waitFor(() => expect(tabs.activeTabId).not.toBeNull());
      expect(tabs.activeTabId).not.toBe(originalTab);
      expect(tabs.tabs).toHaveLength(2);

      await chooseAlias();
      await vi.waitFor(() => expect(tabs.activeTabId).toBe(originalTab));
      await vi.waitFor(() => expect(editor.api?.contract.request.path).toBe(draftPath));
      expect(workspace.root).toBe(original);
      expect(editor.dirty).toBe(true);
      expect(tabs.tabs).toHaveLength(2);
      expect(open.mock.calls.some(([path]) => path === alias)).toBe(false);
    } finally {
      picker.mockRestore();
      resolver.mockRestore();
      open.mockRestore();
    }
  });

  it("DATA-16 从用例建立 AI 数据草稿只新增一次导航，往返保留原名和手改", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    await vi.waitFor(()=>expect(wrapper.find('[data-testid="case-name"]').exists()).toBe(true));
    const currentName = () => (wrapper.get('[data-testid="case-name"]').element as HTMLInputElement).value;
    const name = currentName();
    const parent = wrapper.getComponent(TestView).vm.$.parent!;
    const createDraft = Reflect.get(Reflect.get(parent, "provides"), "aiDatasetDraft");
    expect(createDraft).toBeTypeOf("function");
    expect(await createDraft({columns:["orderId"],rows:[{orderId:55}]})).toBe(true);
    await flushPromises();
    expect(wrapper.findAll('[data-testid="dataset-row"]')).toHaveLength(1);
    await wrapper.get('[data-testid="dataset-name"]').setValue("未保存的目标");
    await wrapper.get('[data-testid="nav-back"]').trigger("click");
    await vi.waitFor(()=>expect(currentName()).toBe(name));
    await wrapper.get('[data-testid="nav-forward"]').trigger("click");
    await vi.waitFor(()=>expect((wrapper.get('[data-testid="dataset-name"]').element as HTMLInputElement).value).toBe("未保存的目标"));
    wrapper.unmount();
  });

  it("切换工作区待回执时保护测试草稿，目标失败后恢复编辑", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    await wrapper.get('[data-testid="test-tab-datasets"]').trigger("click");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    const original = tabs.activeTab!;
    if (!("projectLocator" in original)) throw new Error("Expected a local project tab");
    const testing = wrapper.getComponent(TestView).props("testing") as ReturnType<typeof createTestingStore>;
    await vi.waitFor(() => expect(testing.current).toBe(true));
    await testing.newDataset("F8 switching fixture");
    await testing.save();
    await vi.waitFor(() => expect(testing.dirty).toBe(false));
    const nameInput = () => wrapper.get('[data-testid="dataset-name"]');
    expect(nameInput().attributes("disabled")).toBeUndefined();

    const copy = "/tmp/workspace-delayed-invalid-copy";
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const realOpen = failingApi.wsOpen.bind(failingApi);
    const open = vi.spyOn(failingApi, "wsOpen").mockImplementation(async (path, project) => {
      if (path !== copy) return realOpen(path, project);
      entered();
      await gate;
      throw new Error("invalid workspace metadata");
    });
    const opening = tabs.openProjectTab({ kind: "local", dir: copy }, { locator: original.projectLocator, name: "Copy" });
    try {
      await started;
      await vi.waitFor(() => expect(nameInput().attributes("disabled")).toBeDefined());
      // Dispatch directly to verify the event handler, independently of inert and disabled DOM behavior.
      (nameInput().element as HTMLInputElement).value = "must not be accepted";
      nameInput().element.dispatchEvent(new Event("input", { bubbles: true }));
      expect(testing.dataset?.name).toBe("F8 switching fixture");
      expect(testing.dirty).toBe(false);
      release();
      await opening;
      expect(tabs.activeTabId).toBe(original.tabId);
      await vi.waitFor(() => expect(nameInput().attributes("disabled")).toBeUndefined());
      await nameInput().setValue("editable after failure");
      expect(testing.dirty).toBe(true);
      testing.discard();
      await testing.remove(() => true);
      expect(testing.dataset).toBeNull();
      expect(testing.view?.datasets.some((item) => item.name === "F8 switching fixture")).toBe(false);
    } finally {
      release();
      await opening;
      open.mockRestore();
    }
  });

  it("从磁盘刷新后，已删除项目仍可回到环境草稿并明确放弃", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const parent = { workspaceId: project.locator.workspaceId, groupId: project.locator.groupId };
    const created = await realNodeCreate({ kind: "project", parent, name: "环境删除项目回归" });
    if (created.kind !== "project") throw new Error("Expected a real project");
    const collection = await realNodeCreate({ kind: "collection", parent: created.locator, name: "消失的模块" });
    if (collection.kind !== "collection") throw new Error("Expected a real collection");
    await realNodeCreate({ kind: "api", parent: collection.locator, api: { name: "未更改的删除接口" } });
    await workspace.refresh();
    await wrapper.get('[data-testid="topbar-home"]').trigger("click");
    await wrapper.get(`[data-testid="project-card-${created.id}"] .card-name`).trigger("click");
    await vi.waitFor(() => expect(tabs.activeTab?.projectName).toBe("环境删除项目回归"));
    const projectTab = tabs.activeTab!;
    const index = tabs.tabs.findIndex((tab) => tab.tabId === projectTab.tabId);
    const module = wrapper.findAll('[data-testid="tree-container-row"]').find((row) => row.text().includes("消失的模块"));
    const expand = module?.find('[aria-expanded="false"]');
    if (expand?.exists()) await expand.trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="tree-api"]').exists()).toBe(true));
    await clickApiAndWait(wrapper);
    const requests = wrapper.getComponent(RequestTabs).props("tabs") as ReturnType<typeof createRequestTabsStore>;
    const cleanRequest = requests.activeId!;
    expect(cleanRequest).toBeTruthy();
    await wrapper.get('[data-testid="rail-envs"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="env-global-var-add"]').exists()).toBe(true));
    await wrapper.get('[data-testid="env-global-var-add"]').trigger("click");
    await wrapper.get('[data-testid="env-global-var-key"]').setValue("region");
    await wrapper.get('[data-testid="env-global-var-value"]').setValue("preserve this");
    expect(tabs.projectHasDrafts(projectTab.tabId)).toBe(true);
    await wrapper.get('[data-testid="topbar-home"]').trigger("click");

    const disk = await fileStorage.load(workspace.root);
    const group = disk.workspace.groups.find((item) => item.id === parent.groupId)!;
    group.projects = group.projects.filter((item) => item.id !== created.id);
    await fileStorage.save(workspace.root, disk.workspace, { expectedRevision: disk.revision, deletions: [] });
    await wrapper.get('[data-testid="home-workspace-more"]').trigger("click");
    await expectBody("home-refresh-disk").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="disk-refresh-success"]').exists()).toBe(true));
    expect(tabs.projectHasDrafts(projectTab.tabId)).toBe(true);
    expect(requests.tabs[cleanRequest]).toBeUndefined();
    await wrapper.get(`[data-testid="project-tab-${index}"]`).trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="env-disk-conflict"]').exists()).toBe(true));
    const retained = wrapper.get<HTMLInputElement>('[data-testid="env-global-var-value"]');
    expect(retained.element.value).toBe("preserve this");
    expect(retained.element.disabled).toBe(true);
    await wrapper.get('[data-testid="env-disk-conflict"] button').trigger("click");
    await expectBody("dialog-cancel").trigger("click");
    expect(retained.element.value).toBe("preserve this");
    await wrapper.get('[data-testid="env-disk-conflict"] button').trigger("click");
    await expectBody("dialog-confirm").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true));
    expect(tabs.projectHasDrafts(projectTab.tabId)).toBe(false);
  });

  it("主页保留本地项目调试环境及用例上下文，在线工作区不暴露请求操作", async () => {
    await seedOnlineLogin();
    let environmentId: string | null = null;
    let projectLocator: ProjectLocator | null = null;
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      const project = projectByLabel(await failingApi.treeGet(), "示例项目");
      projectLocator = project.locator;
      const created = await failingApi.envCreate({ locator: project.locator, name: "fix1-dev" });
      environmentId = created.id;
      await clickApiAndWait(wrapper);

      const requestEditor = wrapper.findComponent(RequestEditor);
      const editor = requestEditor.props("editor") as ReturnType<typeof useEditorStore>;
      const debug = requestEditor.props("debug") as ReturnType<typeof useDebugStore>;
      const firstCase = editor.api?.cases[0];
      if (!firstCase) throw new Error("示例接口缺少用于回归的用例");
      const selectedCase = { caseId: firstCase.id, scope: firstCase.scope };
      const draftPath = "/f2b-fix1-home-draft";
      editor.api!.contract.request.path = draftPath;
      debug.selectEnv("fix1-dev");
      debug.selectCase(selectedCase);
      expect(editor.dirty).toBe(true);
      expect(editor.envs.map((entry) => entry.name)).toContain("fix1-dev");

      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await gotoServerWorkspaces(wrapper);

      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
      expect(debug.selectedEnvName).toBe("fix1-dev");
      expect(debug.selectedCase).toEqual(selectedCase);
      expect(editor.api?.contract.request.path).toBe(draftPath);
      expect(editor.dirty).toBe(true);
      expect(wrapper.find('[data-testid="send-btn"]').exists()).toBe(false);

      await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
      await flushPromises();

      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false);
      expect(debug.selectedEnvName).toBe("fix1-dev");
      expect(debug.selectedCase).toEqual(selectedCase);
      expect(editor.api?.contract.request.path).toBe(draftPath);
      expect(editor.dirty).toBe(true);
    } finally {
      if (environmentId && projectLocator) {
        await failingApi.nodeDelete({
          kind: "environment",
          locator: { ...projectLocator, environmentId },
        }).catch(() => undefined);
      }
      await cleanupOnlineLogin();
    }
  });

  it("主页导航使迟到的项目激活不能抢回页面", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    const tabId = tabs.tabs[0]!.tabId;
    const workspace = wrapper.findComponent(TopBar).props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const originalOpen = workspace.open.bind(workspace);
    let releaseOpen!: () => void;
    const gate = new Promise<void>((resolve) => { releaseOpen = resolve; });
    let openStarted = false;
    await wrapper.get('[data-testid="topbar-home"]').trigger("click");
    workspace.opened = false;
    workspace.open = async (rootPath) => {
      openStarted = true;
      await gate;
      workspace.root = rootPath;
      workspace.opened = true;
    };

    try {
      const activation = tabs.activateTab(tabId);
      await vi.waitFor(() => expect(openStarted).toBe(true));
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      releaseOpen();
      await activation;
      await flushPromises();

      expect(tabs.selectedPage).toEqual({ kind: "home" });
      expect(tabs.contextTabId).toBe(tabId);
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
    } finally {
      releaseOpen();
      workspace.open = originalOpen;
      workspace.opened = true;
    }
  });
});

describe("App 错误反馈通道（宽审查 I1）", () => {
  it("F8 design save errors from invalid raw input follow language changes in the App alert", async () => {
    const locale = initI18n(); locale.setLocale("zh-CN");
    const wrapper = await mountApp();
    await openLocalDir(wrapper); await clickApiAndWait(wrapper);
    const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("HTTP fixture required");
    request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string" } };
    await subRadio(wrapper, "design").setValue(true); await flushPromises();
    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue("invalid-raw-value");
    const writes = vi.spyOn(failingApi, "apiSave");
    try {
      await wrapper.get('[data-testid="design-save"]').trigger("click"); await flushPromises();
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain("请先修正无效的 JSON 输入");
      locale.setLocale("en"); await flushPromises();
      expect.soft(wrapper.get('[data-testid="app-error"]').text()).toContain("Fix the invalid JSON input before previewing or saving.");
      expect.soft(wrapper.get('[data-testid="app-error"]').text()).not.toContain("请先修正");
      expect(wrapper.get('[data-testid="app-error"]').text()).not.toContain("design-invalid-json");
      expect(writes).not.toHaveBeenCalled();
    } finally { writes.mockRestore(); locale.setLocale("zh-CN"); }
  });
  it("对话框 run 拒绝时 app-error 展示错误并可手动关闭", async () => {
    const wrapper = await mountApp();
    // 打开工作区：memory 替身 wsOpen 对非工作区目录回退内存态（已 seed）
    await openLocalDir(wrapper);
    await flushPromises();
    await wrapper.get('[data-testid="directory-create"]').trigger("click");
    await expectBody("new-collection").trigger("click");
    await expectBody("dialog-input").setValue("x");
    await expectBody("dialog-confirm").trigger("click");
    await flushPromises();
    const bar = wrapper.find('[data-testid="app-error"]');
    expect(bar.exists()).toBe(true);
    expect(bar.text()).toContain("接口创建失败（测试注入）");
    // 手动关闭后隐藏（a-alert closeText 关闭钮 → @close → 清空 errorMessage）
    await wrapper.find('[data-testid="app-error-close"]').trigger("click");
    expect(wrapper.find('[data-testid="app-error"]').exists()).toBe(false);
  });
});

// M8：模块经图标导航栏（rail-*，原生 button）切换；接口模块子视图（调试/设计/用例）
// 经 api-head 里的 radio 组（view-*）切换。radio 断言沿用 input 定位（antd disabled
// 落在内部 input 上），rail 断言直接用 button 的 disabled 属性。
function subRadio(wrapper: import("@vue/test-utils").VueWrapper, value: string) {
  return wrapper.find(`[data-testid="view-${value}"] input[type=radio]`);
}

describe("App 视图切换装配（M8 模块化）", () => {
  it("未打开工作区时：主页不渲染 rail（导航经项目打开）；打开后子视图按选中禁用", async () => {
    const wrapper = await mountApp();
    // 主页视图不渲染 rail（用户裁定）——门控（railGate）逻辑保留在组件内
    expect(wrapper.find('[data-testid="module-rail"]').exists()).toBe(false);
    // 顶栏主页入口恒在（M11：主页不在 rail）
    expect(wrapper.find('[data-testid="topbar-home"]').exists()).toBe(true);
    // 子视图（接口未选中）禁用：打开工作区、切接口模块、未选接口 → design 禁用
    await openLocalDir(wrapper);
    expect(subRadio(wrapper, "design").attributes("disabled")).toBeDefined();
  });

  it("打开工作区后可切换 运行/环境/导入 模块与 调试/用例/设计 子视图，导入取消回调试子视图", async () => {
    const wrapper = await mountApp();
    // 主页视图不渲染 rail（用户裁定）——缺失即断言
    expect(wrapper.find('[data-testid="rail-run"]').exists()).toBe(false);
    await openLocalDir(wrapper);
    await flushPromises();
    // openLocalDir 经项目卡片已直达接口模块
    // 打开后模块可用；缺省接口模块 + 调试子视图 = 编辑器 + 响应区（子视图需选中接口）
    expect(wrapper.find('[data-testid="rail-run"]').attributes("disabled")).toBeUndefined();
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="viewer-pane"]').exists()).toBe(true);
    // 选中种子接口 → 子视图（调试/设计）启用 → 设计子视图（M9-D：用例移入测试模块）
    await flushPromises();
    await clickApiAndWait(wrapper);
    await flushPromises();
    expect(subRadio(wrapper, "design").attributes("disabled")).toBeUndefined();
    await subRadio(wrapper, "design").setValue(true);
    await flushPromises();
    expect(wrapper.find('[data-testid="design-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(false);
    // 回调试子视图
    await subRadio(wrapper, "debug").setValue(true);
    await flushPromises();
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(true);
    // 环境模块
    await wrapper.find('[data-testid="rail-envs"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="env-panel"]').exists()).toBe(true);
    // 运行模块（RunView 内含运行历史抽屉）
    await wrapper.find('[data-testid="rail-run"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="run-view"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="runs-history-btn"]').exists()).toBe(true);
    // 目录打开导入，取消后保留当前调试子视图
    await wrapper.find('[data-testid="rail-api"]').trigger("click");
    await flushPromises();
    await openDirectoryImport(wrapper);
    expect(bodyFind("import-wizard")).not.toBeNull();
    const fileInput = expectBody("import-file-input").element as HTMLInputElement;
    Object.defineProperty(fileInput, "files", {
      value: [new File(["openapi: 3.0.0"], "preview.yaml", { type: "text/yaml" })],
      configurable: true,
    });
    await fileInput.dispatchEvent(new Event("change"));
    await flushPromises();
    expect(bodyFind("import-preview-tree")).not.toBeNull();
    expect((expectBody("import-name-input").element as HTMLInputElement).value).toBe("导入示例项目");
    const importW = wrapper.findComponent(ImportWizard).props("importW") as { preview: ImportPreviewResult | null };
    expect(importW.preview?.importerName).toBe("sample");
    expect(importW.preview?.diagnostics).toContainEqual(expect.objectContaining({
      severity: "warning", code: "IMPORT_SAMPLE_WARNING", message: "示例警告",
    }));
    expect(expectBody("import-warnings").text()).toContain("示例警告");
    await expectBody("import-cancel").trigger("click");
    await flushPromises();
    expect(importW.preview).toBeNull();
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(true);
  });

  it("调试子视图仍是缺省且发送链路可用（装配不破坏既有行为）", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    await flushPromises();
    await clickApiAndWait(wrapper);
    await flushPromises();
    await wrapper.find('[data-testid="send-btn"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="response-outcome"]').exists()).toBe(true);
  });
});

describe("ConfigProvider 消费侧（计划 1 遗留 T1①）", () => {
  it("语言切换后 antd 内建文案随 locale 变化", async () => {
    const wrapper = await mountApp();
    // 打开工作区并选中接口，发送一次：memory 替身断言恒为空 → 断言表渲染 antd 内建空态
    await openLocalDir(wrapper);
    await flushPromises();
    await flushPromises();
    await clickApiAndWait(wrapper);
    await flushPromises();
    await wrapper.find('[data-testid="send-btn"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="response-outcome"]').exists()).toBe(true);
    // 断言明细页签（M8 页签化，懒渲染）：点开让断言表渲染（memory 替身断言恒为空 →
    // antd 内建空态）；zh-CN：ConfigProvider locale=zh_CN → 空态文案「暂无数据」
    await wrapper.find('[data-testid="response-tab-assertions"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("暂无数据");
    // 语言下拉（点 lang-toggle 展开 → 点选 English 菜单项，ThemeLanguageToggle →
    // bridge → ConfigProvider locale）→ antd 文案切英文
    await wrapper.find('[data-testid="lang-toggle"]').trigger("click");
    await flushPromises();
    await langOption("en").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("No data");
    // 还原语言：重新展开下拉点选中文，避免污染同文件其他用例与 localStorage
    await wrapper.find('[data-testid="lang-toggle"]').trigger("click");
    await flushPromises();
    await langOption("zh-CN").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("暂无数据");
  });
});

// —— 审查 I1：侧树切换工作流必须过 dirty 确认，编辑不得静默丢失 ——
describe("App 侧树切换工作流草稿保护（审查 I1）", () => {
  it("C1 Fix1 evidence locate retains the same and another workflow without dropping undo", async () => {
    const wrapper = await mountApp(); await openLocalDir(wrapper);
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const wfA = await failingApi.wfCreate({ locator: project.locator, name: "证据脏草稿" });
    const wfB = await failingApi.wfCreate({ locator: project.locator, name: "证据另一工作流" });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    const design = await openWorkflowDesigner(wrapper);
    const loadA = captureWorkflowLoad(design);
    await wrapper.findAll('[data-testid="tree-workflow"]').find((node) => node.text().includes("证据脏草稿"))!.trigger("click");
    await loadA.settle(); loadA.restore();
    await wrapper.get('[data-testid="wf-add-node"]').trigger("click"); await wrapper.get('[data-testid="wf-pick-request"]').trigger("click"); await flushPromises();
    expect(design.dirty).toBe(true);
    const draft = JSON.stringify(design.workflow);
    const selected = wrapper.findComponent(SideTree).props("tree") as ReturnType<typeof useTreeStore>;
    const oldSelection = selected.selected;
    const emitLocate = async (workflowId: string) => {
      await wrapper.get('[data-testid="rail-run"]').trigger("click");
      wrapper.findComponent(RunView).vm.$emit("locate-evidence", { projectId: project.id, definitionRevision: "historical", workflowId });
      await flushPromises();
    };
    await emitLocate(wfA.id);
    expect(JSON.stringify(design.workflow)).toBe(draft);
    const history = design.past.length;
    await emitLocate(wfB.id);
    expect(design.workflowId).toBe(wfB.id);
    expect(design.shelved(design.root!, project.locator)).toHaveLength(1);
    expect(selected.selected).toEqual(oldSelection);
    await emitLocate(wfA.id);
    expect(JSON.stringify(design.workflow)).toBe(draft);
    expect(design.dirty).toBe(true);
    expect(design.past).toHaveLength(history);
  });
  it("切换工作流或返回列表再从侧树进入，保留修改和撤销栈", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    // 直连替身建两条流后刷新树（failingApi 为本文件共享单例，按名定位节点）
    const treeDto = await failingApi.treeGet();
    const project = projectByLabel(treeDto, "示例项目");
    const wfA = await failingApi.wfCreate({ locator: project.locator, name: "脏缓冲流" });
    const wfB = await failingApi.wfCreate({ locator: project.locator, name: "切换目标流" });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    const wfNode = (name: string) =>
      wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes(name))!;
    // 侧树打开流 A 并经设计器「加节点」制造 dirty
    const designStore = await openWorkflowDesigner(wrapper);
    const loadA = captureWorkflowLoad(designStore);
    await wfNode("脏缓冲流").trigger("click");
    await loadA.settle();
    loadA.restore();
    await wrapper.find('[data-testid="wf-add-node"]').trigger("click"); await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
    await flushPromises();
    const designOf = () =>
      wrapper.findComponent(WfDesigner).props("workflowDesign") as {
        workflowId: string | null;
        dirty: boolean;
        workflow: { name: string } | null;
      };
    expect(designOf().dirty).toBe(true);

    const before = JSON.stringify(designStore.workflow);
    await wrapper.get('[data-testid="wf-back-to-list"]').trigger("click"); await flushPromises();
    await wfNode("脏缓冲流").trigger("click"); await flushPromises();
    expect(designStore.workflowId).toBe(wfA.id);
    expect(JSON.stringify(designStore.workflow)).toBe(before);
    expect(designStore.past.length).toBeGreaterThan(0);
    expect(designStore.shelved(designStore.root!,project.locator)).toHaveLength(0);
    await wfNode("切换目标流").trigger("click"); await flushPromises();
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    expect(designStore.shelved(designStore.root!,project.locator)).toHaveLength(1);
    expect(designOf().workflowId).toBe(wfB.id);
    expect(designOf().workflow?.name).toBe("切换目标流");
    expect(designOf().dirty).toBe(false);
  });

  it("非 dirty 时点击另一工作流：直接载入不弹确认（现状保持）", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    const treeDto = await failingApi.treeGet();
    const project = projectByLabel(treeDto, "示例项目");
    await failingApi.wfCreate({ locator: project.locator, name: "干净流甲" });
    const wfB = await failingApi.wfCreate({ locator: project.locator, name: "干净流乙" });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    const wfNode = (name: string) =>
      wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes(name))!;
    const designStore = await openWorkflowDesigner(wrapper);
    const loadA = captureWorkflowLoad(designStore);
    await wfNode("干净流甲").trigger("click");
    await loadA.settle();
    loadA.restore();
    const loadB = captureWorkflowLoad(designStore);
    await wfNode("干净流乙").trigger("click");
    await loadB.settle();
    loadB.restore();
    const design = wrapper.findComponent(WfDesigner).props("workflowDesign") as { workflowId: string | null };
    expect(design.workflowId).toBe(wfB.id);
    expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
  });
});

// —— 审查 I2：侧树重命名与设计器缓冲脱节 ——
describe("App 侧树重命名与设计器缓冲同步（审查 I2）", () => {
  it("重命名设计器正开的工作流：设计器会话卸载，再次打开重新 load 拿新名", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    const treeDto = await failingApi.treeGet();
    const project = projectByLabel(treeDto, "示例项目");
    const wf = await failingApi.wfCreate({ locator: project.locator, name: "旧名流" });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    const wfNode = (name: string) =>
      wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes(name))!;
    // 侧树打开该流（设计器载入，缓冲持旧名）
    const designStore = await openWorkflowDesigner(wrapper);
    const loadOld = captureWorkflowLoad(designStore);
    await wfNode("旧名流").trigger("click");
    await loadOld.settle();
    loadOld.restore();
    const designOf = () =>
      wrapper.findComponent(WfDesigner).props("workflowDesign") as {
        workflowId: string | null;
        workflow: { name: string } | null;
      };
    expect(designOf().workflowId).toBe(wf.id);
    // 目录在接口页。返回目录时，刚才的设计器缓冲应仍驻留。
    await wrapper.get('[data-testid="rail-api"]').trigger("click");
    expect(designStore.workflowId).toBe(wf.id);
    expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(true);
    const row = wrapper
      .findAll('[data-testid="tree-workflow-row"]')
      .find((r) => r.text().includes("旧名流"))!;
    await row.find('[data-testid="node-rename"]').trigger("click");
    await expectBody("dialog-input").setValue("新名流");
    const originalRename = failingApi.wfRename.bind(failingApi);
    let renameTask: ReturnType<typeof originalRename> | null = null;
    failingApi.wfRename = (...args) => {
      renameTask = originalRename(...args);
      return renameTask;
    };
    const workspace = wrapper.getComponent(SideTree).props("workspace") as ReturnType<typeof useWorkspaceStore>;
    const originalRefresh = workspace.refresh.bind(workspace);
    let refreshTask: ReturnType<typeof originalRefresh> | null = null;
    workspace.refresh = () => {
      refreshTask = originalRefresh();
      return refreshTask;
    };
    try {
      await expectBody("dialog-confirm").trigger("click");
      if (!renameTask) throw new Error("Workflow rename confirmation did not invoke the real api.wfRename action");
      await renameTask;
      if (!refreshTask) throw new Error("Completed workflow rename did not invoke the real workspace.refresh action");
      await refreshTask;
    } finally {
      failingApi.wfRename = originalRename;
      workspace.refresh = originalRefresh;
    }
    await flushPromises();
    // 修复前：缓冲仍持旧名（workflowId 不变）——此后保存按缓冲整体替换，改名被静默回滚
    expect(designStore.workflowId).toBeNull();
    expect(designStore.workflow).toBeNull();
    // 再次打开（树已 refresh 显示新名）：走重新 load 拿新名
    const loadRenamed = captureWorkflowLoad(designStore);
    await wfNode("新名流").trigger("click");
    await loadRenamed.settle();
    loadRenamed.restore();
    expect(designOf().workflowId).toBe(wf.id);
    expect(designOf().workflow?.name).toBe("新名流");
  });

  it("重命名未打开的工作流：不影响设计器会话（条件分支不误伤）", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    const treeDto = await failingApi.treeGet();
    const project = projectByLabel(treeDto, "示例项目");
    const wfA = await failingApi.wfCreate({ locator: project.locator, name: "旁路流甲" });
    const wfB = await failingApi.wfCreate({ locator: project.locator, name: "旁路流乙" });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    const wfNode = (name: string) =>
      wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes(name))!;
    // 设计器开着流甲，重命名流乙
    const designStore = await openWorkflowDesigner(wrapper);
    const loadA = captureWorkflowLoad(designStore);
    await wfNode("旁路流甲").trigger("click");
    await loadA.settle();
    loadA.restore();
    await wrapper.get('[data-testid="rail-api"]').trigger("click");
    expect(designStore.workflowId).toBe(wfA.id);
    expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(true);
    const row = wrapper
      .findAll('[data-testid="tree-workflow-row"]')
      .find((r) => r.text().includes("旁路流乙"))!;
    await row.find('[data-testid="node-rename"]').trigger("click");
    await expectBody("dialog-input").setValue("旁路流乙改");
    const rename = vi.spyOn(failingApi, "wfRename");
    try {
      await expectBody("dialog-confirm").trigger("click");
      expect(rename).toHaveBeenCalledOnce();
      await expect(rename.mock.results[0]?.value).resolves.toMatchObject({ id: wfB.id, name: "旁路流乙改" });
      await vi.waitFor(() => expect(wfNode("旁路流乙改")?.exists()).toBe(true));
    } finally {
      rename.mockRestore();
    }
    // 命中条件 workflowId === 被改名 id 不成立：流甲会话不受旁路重命名影响
    expect(designStore.workflowId).toBe(wfA.id);
    expect(designStore.workflow?.name).toBe("旁路流甲");
  });
});

// —— 宽范围审查 I2：项目内 API 增删后 bindIndex 必须随树刷新重建 ——
// 修复前 watch 源仅 [selectedProjectId, opened]：项目内新增接口只改变 workspace.tree
// 引用（refresh 换新对象、选中项目不变），watch 不触发 → 设计器拿到陈旧索引，
// 改绑级联、画布 apiName/caseName 预注入与 missing 红框检测全部失真。
describe("App 工作流绑定索引随树刷新（审查 I2）", () => {
  it("项目内新增接口后 bindIndex 重建并包含新接口", async () => {
    failingApi.nodeCreate = realNodeCreate; // 本用例需要真实创建，结束时还原恒拒绝替身
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      await flushPromises();
      // 选中种子接口 → selectedProjectId 就绪 → bindIndex 首次构建（仅种子 1 个接口）
      await clickApiAndWait(wrapper);
      await flushPromises();
      await wrapper.find('[data-testid="rail-wf"]').trigger("click");
      await flushPromises();
      const designer = wrapper.findComponent(WfDesigner);
      const before = designer.props("bindIndex") as WfBindIndex | null;
      expect(before).not.toBeNull();
      expect(before!.apiIds.size).toBe(1);

      // 项目内经目录创建并保存请求草稿，刷新目录的绑定索引。
      await openNewApiFromContainer(wrapper, "示例集合");
      await saveNewDirectoryApi(wrapper, "联动新接口");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="request-editor"]').attributes("data-source-kind")).toBe("asset"));
      await wrapper.get('[data-testid="rail-wf"]').trigger("click");
      await flushPromises();

      // watch 源含 workspace.tree：refresh 即重建索引，新接口进入 apiIds/名称表
      const currentDesigner = wrapper.getComponent(WfDesigner);
      await vi.waitFor(() => {
        const after = currentDesigner.props("bindIndex") as WfBindIndex | null;
        expect(after?.apiIds.size).toBe(2);
        expect([...after!.apiNames.values()]).toContain("联动新接口");
      });
      const after = currentDesigner.props("bindIndex") as WfBindIndex | null;
      expect(after!.apiIds.size).toBe(2); // 修复前索引陈旧仍为 1
      expect([...after!.apiNames.values()]).toContain("联动新接口");
    } finally {
      failingApi.nodeCreate = async () => { throw new Error("接口创建失败（测试注入）"); };
    }
  });
});

// —— M2-B 收口：侧树工作流入口（点击工作流节点 → 视图切 wf + 设计器载入该流） ——
describe("App 侧树工作流入口", () => {
  it("点击侧树工作流节点：视图切到工作流且设计器载入该流（selectedProjectId 保持所属项目）", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    const expectAppShellAboveWorkspace = () => {
      const appRoot = wrapper.find('[data-testid="app-root"]');
      expect(appRoot.classes()).not.toContain("ant-layout-has-sider");
      const children = Array.from(appRoot.element.children);
      const topbarIndex = children.findIndex((child) => child.matches('[data-testid="topbar"]'));
      const workspaceIndex = children.findIndex((child) => child.classList.contains("body"));
      expect(topbarIndex).toBeGreaterThanOrEqual(0);
      expect(workspaceIndex).toBeGreaterThanOrEqual(0);
      expect(topbarIndex).toBeLessThan(workspaceIndex);
      expect(children[topbarIndex]!.querySelector('[data-testid="project-tabs"]')).not.toBeNull();
    };
    expectAppShellAboveWorkspace();
    // 直连替身建工作流后刷新树
    const tree = await failingApi.treeGet();
    const project = projectByLabel(tree, "示例项目");
    const wf = await failingApi.wfCreate({ locator: project.locator, name: "侧树入口流" });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    // id 布局（轨一）后树内工作流按 id 字典序排列（名称制时代的名称序不再保证）——按名称点选目标流
    const designStore = wrapper.findComponent(SideTree).props("workflowDesign") as ReturnType<typeof useWorkflowDesignStore>;
    const load = captureWorkflowLoad(designStore);
    await wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes("侧树入口流"))!.trigger("click");
    await load.settle();
    load.restore();
    expectAppShellAboveWorkspace();
    const workflowLayout = wrapper.getComponent(WfDesigner).get(".wf-body").element;
    const canvas = wrapper.get('[data-testid="wf-canvas"]').element;
    const propertyPanel = wrapper.get('aside[data-testid="wf-panel"]').element;
    expect(Array.from(workflowLayout.children)).toEqual([canvas, propertyPanel]);
    expect(wrapper.get('[data-testid="sidebar-api"]').isVisible()).toBe(false);
    // 视图切到 wf（rail 选中态）
    expect(wrapper.find('[data-testid="rail-wf"]').classes()).toContain("active");
    // 设计器载入点击的工作流（而非空态列表）
    const designer = wrapper.findComponent(WfDesigner);
    const design = designer.props("workflowDesign") as { workflowId: string | null };
    expect(design.workflowId).toBe(wf.id);
    // 选中节点归属项目解析含 workflows 摘要：selectedProjectId 不因 kind=workflow 落空
    expect(designer.props("projectLocator")).toStrictEqual(project.locator);
    await wrapper.find('[data-testid="rail-api"]').trigger("click");
    await flushPromises();
    expect(wrapper.findComponent(WfDesigner).exists()).toBe(false);
    expectAppShellAboveWorkspace();
  });

  it("应用磁盘更新时重载同一项目工作流列表，不保留过期名称", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    await wrapper.get('[data-testid="rail-wf"]').trigger("click");
    await flushPromises();
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const list = wrapper.getComponent(WfDesigner).props("wfList") as ReturnType<typeof useWfListStore>;
    const project = list.projectLocator!;
    // wfCreate 完成后还会异步观察磁盘，稳定快照与外部写入共用工作区锁。
    // 等这次真实观察归还锁，再让第二个写入者读取基线并改名。
    const observation = vi.spyOn(failingApi, "wsObserve");
    try {
      const created = await list.create("磁盘更名前", project);
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      expect(observation).toHaveBeenCalledExactlyOnceWith({ root: workspace.root, workspaceId: project.workspaceId });
      const observed = await observation.mock.results[0]!.value;
      const disk = await fileStorage.load(workspace.root);
      expect(disk.revision).toBe(observed.revision);
      const owner = disk.workspace.groups.find(g => g.id === project.groupId)!.projects.find(p => p.id === project.projectId)!;
      const workflow = owner.workflows.find(w => w.id === created.id)!;
      expect(workflow.name).toBe("磁盘更名前");
      workflow.name = "磁盘更名后";
      await fileStorage.save(workspace.root, disk.workspace, { expectedRevision: disk.revision, deletions: [] });
      expect(list.items.find(item => item.id === created.id)?.name).toBe("磁盘更名前");
      await wrapper.get('[data-testid="home-workspace-more"]').trigger("click");
      await expectBody("home-refresh-disk").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="disk-refresh-success"]').exists()).toBe(true));
      expect(list.items.find(item => item.id === created.id)?.name).toBe("磁盘更名后");
    } finally {
      observation.mockRestore();
    }
  });

  it("设计器列表新建工作流后侧树同步出现（树摘要随 wfList 变更刷新）", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    // 选中接口 → selectedProjectId 就绪 → 切到工作流视图（设计器是工作流唯一创建入口）
    await flushPromises();
    await clickApiAndWait(wrapper);
    await wrapper.find('[data-testid="rail-wf"]').trigger("click");
    await flushPromises();
    // 建前树中无同名工作流（failingApi 是本文件共享单例，前面用例可能已建过别的流）
    expect(wrapper.findAll('[data-testid="tree-workflow"]').some(n => n.text().includes("设计器新建流"))).toBe(false);
    // 经设计器列表新建 → 侧树应同步出现该工作流（draft 色点）
    await wrapper.get('[data-testid="wf-open-create"]').trigger("click");
    await expectBody("wf-new-name").setValue("设计器新建流");
    const designer = wrapper.findComponent(WfDesigner);
    const wfList = designer.props("wfList") as ReturnType<typeof useWfListStore>;
    const originalCreate = wfList.create.bind(wfList);
    let createTask: ReturnType<typeof originalCreate> | null = null;
    wfList.create = (...args) => {
      createTask = originalCreate(...args);
      return createTask;
    };
    try {
      await expectBody("wf-new-create").trigger("click");
      if (!createTask) throw new Error("Create button did not invoke the real wfList.create action");
      await createTask;
    } finally {
      wfList.create = originalCreate;
    }
    await vi.waitFor(() => {
      const created = wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes("设计器新建流"));
      expect(created).toBeDefined();
    });
    const nodes = wrapper.findAll('[data-testid="tree-workflow"]');
    const created = nodes.find((n) => n.text().includes("设计器新建流"));
    expect(created).toBeDefined();
    expect(created!.attributes("data-status")).toBe("draft");
  });

  it("设计器发布工作流后侧树状态色点同步（data-status: draft → published）", async () => {
    // 审查修复：生命周期迁移不改 wfList.items.length，树摘要须随设计器 status 变化刷新，
    // 否则侧树色点陈旧。真实链路：wf-publish → store.setStatus → api.wfSetStatus → 树刷新。
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    // 直连替身建 draft 工作流后刷新树（failingApi 为本文件共享单例，按名断言）
    const tree = await failingApi.treeGet();
    const project = projectByLabel(tree, "示例项目");
    const wf = await failingApi.wfCreate({ locator: project.locator, name: "生命周期流" });
    const where = { ...project.locator, workflowId: wf.id };
    await failingApi.wfSave(where, { ...wf, nodes: [{ id: 'ready', kind: 'noop' }] });
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    const findNode = () =>
      wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes("生命周期流"))!;
    expect(findNode().attributes("data-status")).toBe("draft");
    // 侧树打开工作流 → 设计器点「发布」
    const designStore = wrapper.findComponent(SideTree).props("workflowDesign") as ReturnType<typeof useWorkflowDesignStore>;
    const load = captureWorkflowLoad(designStore);
    await findNode().trigger("click");
    await load.settle();
    load.restore();
    const originalSetStatus = designStore.setStatus.bind(designStore);
    let statusTask: ReturnType<typeof originalSetStatus> | null = null;
    designStore.setStatus = (...args) => {
      statusTask = originalSetStatus(...args);
      return statusTask;
    };
    try {
      await wrapper.find('[data-testid="wf-publish"]').trigger("click");
      if (!statusTask) throw new Error("Publish button did not invoke the real workflowDesign.setStatus action");
      await statusTask;
    } finally {
      designStore.setStatus = originalSetStatus;
    }
    await vi.waitFor(() => expect(findNode().attributes("data-status")).toBe("published"));
    // 侧树色点同步为 published（修复前：同引用赋值不触发响应式 + 无 status watcher，
    // 树摘要陈旧为 draft）
    expect(findNode().attributes("data-status")).toBe("published");
    // 树 DTO 摘要确实重建（status 更新；failingApi 为共享单例，按 id 断言本流）
    const dto = await failingApi.treeGet();
    expect(projectByLabel(dto, "示例项目").workflows.find((item) => item.id === wf.id)).toMatchObject({
      id: wf.id, name: "生命周期流", status: "published",
    });
  });
});

// —— M3-B 任务 2：在线登录与服务器配置装配（入口在 TopBar，对话框由组合根渲染） ——
describe("App 在线模式装配（M3-B 任务 2）", () => {
  it("主页管理连接新增档案并登录：账户显示登录身份，退出登录后档案保留", async () => {
    try {
      const wrapper = await mountApp();
      // 主页 → 管理连接面板：新增连接（url + 昵称；轨三档案管理唯一入口）
      await wrapper.find('[data-testid="home-manage-connections"]').trigger("click");
      await flushPromises();
      await wrapper.find('[data-testid="connections-add"]').trigger("click");
      await expectBody("connections-url").setValue("http://127.0.0.1:8080");
      await expectBody("connections-name").setValue("团队服务器");
      await expectBody("connections-save").trigger("click");
      await flushPromises();
      // 行内「登录」：激活档案 + 打开登录对话框（a-modal 传送门渲染于 body）
      await wrapper.find('[data-testid="connection-login"]').trigger("click");
      await flushPromises();
      expect(bodyFind("online-body")).not.toBeNull();
      // 登录回到原目标。已登录的连接卡片可独立打开账号管理。
      await expectBody("online-username").setValue("alice");
      await expectBody("online-password").setValue("password8");
      await expectBody("online-login-submit").trigger("click");
      await vi.waitFor(()=>expect(wrapper.find('[data-testid=home-ws-projects-ws-online-1]').exists()).toBe(true));
      expect(wrapper.get('[data-testid=home-server-account]').text()).toContain("示例用户");
      await wrapper.get('[data-testid=home-manage-connections]').trigger("click");
      expect(wrapper.get('[data-testid="connection-logged-in"]').text()).toContain("示例用户");
      await wrapper.get('[data-testid=connection-login]').trigger("click");
      await vi.waitFor(()=>expect(expectBody("online-user").text()).toContain("示例用户"));
      await expectBody("online-logout").trigger("click");
      await vi.waitFor(()=>expect(expectBody("connection-impact").text()).toContain("团队服务器"));
      await expectBody("connection-impact-confirm").trigger("click");
      await flushPromises();
      expect(bodyFind("online-login-form")).not.toBeNull();
      expect(wrapper.find('[data-testid="connection-logged-in"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="connection-login"]').text()).toBe("登录");
    } finally {
      // 清理：本用例写入的档案持久化不污染同文件后续用例
      localStorage.removeItem("apicc.onlineServers");
    }
  });

  it("LOGIN-001 零连接从主页进入连接管理，显示新增入口", async () => {
    localStorage.removeItem("apicc.onlineServers");
    const wrapper = await mountApp();
    await wrapper.get('[data-testid="home-manage-connections"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="connections-panel"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="connections-empty"]').text()).toContain("服务器");
    expect(wrapper.get('[data-testid="connections-add"]').text()).toContain("新增");
    expect(bodyFind("online-username")).toBeNull();
    expect(bodyFind("online-password")).toBeNull();
  });

  it("CI96 real offline tab retry shows its readable error again after dismissal and follows language changes", async () => {
    const wrapper = await mountApp();
    const locale = initI18n();
    const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    try {
      locale.setLocale("zh-CN");
      await tabs.openProjectTab({ kind: "online", workspaceId: "ci96-missing-session", name: "Synthetic offline workspace" }, { id: "ci96-project", name: "Synthetic offline project" });
      await flushPromises();
      expect(tabs.activeTabId).toBeNull();
      expect(tabs.offlineTabIds).toHaveLength(1);
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain("项目签已标记离线");
      await wrapper.get('[data-testid="app-error-close"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="app-error"]').exists()).toBe(false);
      await wrapper.get('[data-testid="project-tab-0"]').trigger("click");
      await flushPromises();
      // A retry of an unbound offline tab must not guess a server or attach to the current account.
      expect(tabs.error).toBe("online-tab-server-unknown");
      expect(tabs.activeTabId).toBeNull();
      expect(tabs.tabs).toHaveLength(1);
      expect(tabs.offlineTabIds).toEqual([tabs.tabs[0]!.tabId]);
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain("请在主页选择正确的服务器");
      locale.setLocale("en"); await flushPromises();
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain("Select the correct server on Home");
      expect(wrapper.get('[data-testid="app-error"]').text()).not.toContain("online-tab-server-unknown");
    } finally { locale.setLocale("zh-CN"); }
  });

  it.each([
    ["design-invalid-json", "请先修正无效的 JSON 输入", "Fix the invalid JSON input"],
    ["online-workspace-session-missing", "项目签已标记离线", "The project tab is offline"],
  ])("F8 registered error %s uses readable labels and follows language changes", async (code, zh, en) => {
    const wrapper = await mountApp();
    const locale = initI18n();
    try {
      locale.setLocale("zh-CN");
      wrapper.findComponent(TopBar).props("reportError")(new Error(code));
      await flushPromises();
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain(zh);
      locale.setLocale("en");
      await flushPromises();
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain(en);
      expect(wrapper.get('[data-testid="app-error"]').text()).not.toContain(code);
      wrapper.findComponent(TopBar).props("reportError")(new Error("unknown-business-reason"));
      await flushPromises();
      expect(wrapper.get('[data-testid="app-error"]').text()).toContain("unknown-business-reason");
    } finally { locale.setLocale("zh-CN"); }
  });

  it("App 挂载即尝试恢复登录态（init→resume）：连接管理显示已登录身份", async () => {
    // 预置：替身登录 + 档案存储含激活服务器（模拟上次会话）→ App init 恢复
    await failingApi.onlineLogin({ baseUrl: "http://127.0.0.1:8080", username: "alice", password: "password8" });
    localStorage.setItem("apicc.onlineServers", JSON.stringify({
      active: "http://127.0.0.1:8080",
      servers: [{ baseUrl: "http://127.0.0.1:8080", name: "团队服务器" }],
    }));
    try {
      const wrapper = await mountApp();
      await flushPromises();
      await wrapper.get('[data-testid="home-manage-connections"]').trigger("click");
      expect(wrapper.get('[data-testid="connection-logged-in"]').text()).toContain("示例用户");
    } finally {
      localStorage.removeItem("apicc.onlineServers");
      await failingApi.onlineLogout();
    }
  });

  it("R7 主页工作区菜单锁定退出目标，支持取消和确认，保留其他工作区", async () => {
    const server = "http://127.0.0.1:8080";
    localStorage.removeItem("apicc.onlineServers");
    const workspaceClose = vi.spyOn(failingApi, "onlineWorkspaceClose");
    const wrapper = await mountApp();
    const online = wrapper.getComponent(OnlineLoginDialog).props("online");
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    try {
      online.addProfile(server, "团队服务器");
      await flushPromises();
      await online.login("alice", "password8");
      await online.refreshWorkspaces();
      const first = online.workspaces[0]!;
      await wrapper.get(`[data-testid="home-side-server-${server}"]`).trigger("click");
      await vi.waitFor(()=>expect(wrapper.find(`[data-testid="home-ws-projects-${first.id}"]`).exists()).toBe(true));
      const project = online.projects[0]!;
      await wrapper.get(`[data-testid="project-card-${project.id}"]`).trigger("click");
      await flushPromises();
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get(`[data-testid="home-side-server-${server}"]`).trigger("click");
      await flushPromises();

      const openAction = async (name: "online-migrate" | "online-exit") => {
        await wrapper.get('[data-testid="workspace-actions"]').trigger("click");
        await expectBody(name).trigger("click");
        await flushPromises();
      };
      await openAction("online-migrate");
      expect(expectBody("migrate-body").text()).toContain("拉取");
      online.migrateDialogOpen = false;
      await flushPromises();

      const dirtyPath = `${project.id}/collections/c/apis/a/api.yaml`;
      online.sessions[first.id]!.buffers[dirtyPath] = {
        path: dirtyPath, kind: "api", api: {} as never, raw: "", problems: [], version: 1, snapshot: "", loading: false,
      };
      await openAction("online-exit");
      expect(expectBody("online-exit-impact").text()).toContain(first.name);
      expect(expectBody("online-exit-tab-0").text()).toContain(project.name);
      expect(expectBody("online-exit-draft").text()).toContain("草稿");
      await expectBody("dialog-cancel").trigger("click");
      expect(workspaceClose).not.toHaveBeenCalled();
      expect(tabs.tabs).toHaveLength(1);

      await openAction("online-exit");
      online.sessions["another-workspace"] = {
        workspace: { id: "another-workspace", name: "另一工作区", myRole: "OWNER" },
        baseUrl: server, tree: null, projects: [], buffers: {}, activeEditorPath: null,
      };
      online.activeWorkspaceId = "another-workspace";
      await flushPromises();
      expect(expectBody("dialog-error").text()).toContain("已更改");
      await expectBody("dialog-confirm").trigger("click");
      expect(workspaceClose).not.toHaveBeenCalled();
      expect(tabs.tabs).toHaveLength(1);

      online.activeWorkspaceId = first.id;
      online.workspaces = [];
      await flushPromises();
      expect(wrapper.get('[data-testid="retained-online-workspace"]').text()).toContain(first.name);
      await wrapper.get('[data-testid="workspace-actions"]').trigger("click");
      expect(bodyFind("online-migrate")).toBeNull();
      await expectBody("online-exit").trigger("click");
      await flushPromises();
      await expectBody("dialog-cancel").trigger("click");
      online.loggedIn = false;
      online.user = null;
      await flushPromises();
      expect(wrapper.get('[data-testid="retained-online-workspace"]').text()).not.toContain(first.name);
      expect(wrapper.get('[data-testid="retained-online-workspace"]').text()).toContain("受保护的工作区");
      expect(wrapper.get('[data-testid="home-server-login"]').text().replace(/\s/g, "")).toBe("登录");
      await openAction("online-exit");
      await expectBody("dialog-confirm").trigger("click");
      await flushPromises();
      expect(workspaceClose).toHaveBeenCalledExactlyOnceWith({ workspaceId: first.id,baseUrl:server,userId:"u-online-1" });
      expect(tabs.tabs).toHaveLength(0);
      expect(online.sessions[first.id]).toBeUndefined();
      expect(online.sessions["another-workspace"]).toBeDefined();
      expect(online.loggedIn).toBe(false);
    } finally {
      workspaceClose.mockRestore();
      localStorage.removeItem("apicc.onlineServers");
      await failingApi.onlineLogout();
    }
  });

  it("R7 从分组搜索全工作区，同名结果按分组打开完整项目定位", async () => {
    const originalRoot = await failingApi.wsPickDirectory();
    const originalTreeGet = failingApi.treeGet.bind(failingApi);
    const tree = await originalTreeGet();
    if (tree.kind !== "root") throw new Error("Fixture has no workspace tree");
    const originalGroup = tree.children.find((node) => node.kind === "group")!;
    const project = projectByLabel(tree, "示例项目");
    const otherGroupId = "00000000-0000-4000-8000-000000000733";
    const otherLocator = { ...project.locator, groupId: otherGroupId };
    const firstGroupName = "r7 分组甲";
    const secondGroupName = "r7 分组乙";
    const sameNameTree = { ...tree, children: [
      { ...originalGroup, label: firstGroupName, children: [project] },
      { ...originalGroup, id: otherGroupId, key: otherGroupId, label: secondGroupName, locator: { ...originalGroup.locator, groupId: otherGroupId }, children: [
        { ...project, key: `r7-${project.key}`, locator: otherLocator, children: [] },
      ] },
    ] };
    const originalWsOpen = failingApi.wsOpen.bind(failingApi);
    failingApi.wsOpen = async (...args) => ({ ...await originalWsOpen(...args), tree: sameNameTree });
    failingApi.treeGet = async () => sameNameTree;
    try {
      const wrapper = await mountApp(document.body);
      const workspace = wrapper.getComponent(HomeView).props("workspace");
      await workspace.open("/tmp/r7-project-search");
      await flushPromises();
      const firstGroup = wrapper.get(".group-select");
      await firstGroup.trigger("click");
      expect(wrapper.get('[data-testid="home-content-title"]').text()).toBe(firstGroupName);
      expect(wrapper.get('[data-testid="home-side-local"]').attributes("aria-current")).toBeUndefined();
      const search = wrapper.get<HTMLInputElement>('input[data-testid="home-project-search"]');
      await search.setValue("no-such-project");
      expect(wrapper.text()).toContain("没有匹配的项目");
      expect(wrapper.get('[data-testid="home-content-title"]').text()).toBe("搜索结果");
      expect(wrapper.get('[data-testid="home-search-count"]').text()).toBe("找到 0 个项目");
      await wrapper.get('[data-testid="home-clear-project-search"]').trigger("click");
      expect(search.element.value).toBe("");
      expect(document.activeElement).toBe(search.element);
      expect(wrapper.get('[data-testid="home-content-title"]').text()).toBe(firstGroupName);
      expect(wrapper.findAll(`[data-testid="project-card-${project.id}"]`)).toHaveLength(1);
      await search.setValue("示例");
      const cards = wrapper.findAll(`[data-testid="project-card-${project.id}"]`);
      expect(cards).toHaveLength(2);
      expect(cards.map((card) => card.get(".project-group").text())).toEqual([firstGroupName, secondGroupName]);
      expect(wrapper.get('[data-testid="home-search-count"]').text()).toBe("找到 2 个项目");

      await wrapper.findAll(".group-select")[1]!.trigger("click");
      await search.setValue("示例");
      await wrapper.get('[data-testid="home-new-project-top"]').trigger("click");
      expect(expectBody("home-project-dialog-group").text()).toContain(secondGroupName);
      await expectBody("home-project-dialog-cancel").trigger("click");
      await wrapper.get('[data-testid="home-import-project"]').trigger("click");
      await expectBody("import-curl-input").setValue("curl https://example.test/items");
      await expectBody("import-curl-preview").trigger("click");
      await vi.waitFor(() => expect(expectBody("import-group-select").text()).toContain(firstGroupName));
      chooseAppSelect(wrapper, "import-group-select", JSON.stringify({ workspaceId: project.locator.workspaceId, groupId: otherGroupId }));
      await flushPromises();
      expect(expectBody("import-group-select").text()).toContain(secondGroupName);
      await expectBody("import-cancel").trigger("click");

      const secondCard = wrapper.findAll(`[data-testid="project-card-${project.id}"]`)[1]!;
      const move = vi.spyOn(failingApi, "projectMove").mockResolvedValue(undefined);
      try {
        await secondCard.get('[data-testid="project-card-more"]').trigger("click");
        await expectBody("project-menu-move").trigger("click");
        expect(expectBody("home-move-dialog-group").text()).toContain(secondGroupName);
        chooseAppSelect(wrapper, "home-move-dialog-group", JSON.stringify(originalGroup.locator));
        await expectBody("home-move-dialog-confirm").trigger("click");
        await vi.waitFor(() => expect(bodyFind("home-move-dialog-confirm")).toBeNull());
        expect(move).toHaveBeenCalledExactlyOnceWith(otherLocator, originalGroup.locator);
      } finally {
        move.mockRestore();
      }

      const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
      expect(tabs.tabs).toHaveLength(0);
      await secondCard.get(".card-name").trigger("click");
      await flushPromises();
      expect(tabs.activeTab).toMatchObject({ projectLocator: otherLocator });
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      await wrapper.get<HTMLInputElement>('input[data-testid="home-project-search"]').setValue("示例");
      const reopened = wrapper.findAll(`[data-testid="project-card-${project.id}"]`);
      expect(reopened[0]!.text()).not.toContain("已打开");
      expect(reopened[1]!.text()).toContain("已打开");
      await workspace.open("/tmp/r7-project-search-other-root");
      await flushPromises();
      for (const card of wrapper.findAll(`[data-testid="project-card-${project.id}"]`)) expect(card.text()).not.toContain("已打开");
    } finally {
      failingApi.wsOpen = originalWsOpen;
      failingApi.treeGet = originalTreeGet;
      await originalWsOpen(originalRoot);
    }
  });

  it("R7 跟随系统主题实时切换渲染与原生窗控，固定主题忽略系统变化", async () => {
    const dark = new EventTarget();
    Object.assign(dark, { matches: false });
    const changeSystemTheme = (matches: boolean) => dark.dispatchEvent(Object.assign(new Event("change"), { matches }));
    const matchMedia = window.matchMedia;
    const setWindowChromeTheme = vi.fn(async () => {});
    window.matchMedia = (query) => query === "(prefers-color-scheme: dark)" ? dark as MediaQueryList : matchMedia(query);
    failingApi.setWindowChromeTheme = setWindowChromeTheme;
    savePreference("system");
    try {
      const wrapper = await mountApp();
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(setWindowChromeTheme).toHaveBeenLastCalledWith("light");
      changeSystemTheme(true);
      await flushPromises();
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(setWindowChromeTheme).toHaveBeenLastCalledWith("dark");
      await wrapper.get('[data-testid="theme-toggle"]').trigger("click");
      await expectBody("theme-option-light").trigger("click");
      expect(document.documentElement.dataset.theme).toBe("light");
      const callCount = setWindowChromeTheme.mock.calls.length;
      changeSystemTheme(false);
      changeSystemTheme(true);
      await flushPromises();
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(setWindowChromeTheme).toHaveBeenCalledTimes(callCount);
    } finally {
      window.matchMedia = matchMedia;
      delete failingApi.setWindowChromeTheme;
      savePreference("system");
    }
  });
});

// —— 计划 C 任务 5：启动按签恢复（apicc.projectTabs 签表驱动；lastWorkspace 单槽退役）——
// 本组用例需在挂载前播种持久化键，而 mountApp 会清签表键——用不清键的挂装变体（App.vue
// 模块此时已被其他用例求值，window.apicc 注入先于模块求值的约束早已满足）。
async function mountAppKeepingStorage() {
  const { default: App } = await import("../../src/renderer/src/App.vue");
  const wrapper = mount(App, { global: { plugins: [initI18n().i18n] } });
  await flushPromises();
  return wrapper;
}

describe("App 启动按签恢复（计划 C 任务 5：签表驱动）", () => {
  it("同号项目直切、重开当前签、退出只处理对应服务和草稿", async () => {
    const serverA="http://127.0.0.1:8080",serverB="http://127.0.0.1:8081";
    const wrapper = await mountApp(document.body);
    const tabs = wrapper.getComponent(ProjectTabs).props("tabs");
    const online = wrapper.getComponent(OnlineLoginDialog).props("online");
    const ws="ws-online-1";
    async function enter(url:string) {
      expect(online.addProfile(url,url)).toBe(true);
      expect(online.activeBaseUrl).toBe(url);
      await online.login("alice","password8");
      expect(online.loggedIn,online.error??"login").toBe(true);
      await online.refreshWorkspaces();
      await online.openWorkspace(online.workspaces[0]!);
      expect(online.sessions[ws]?.baseUrl,online.error??"workspace").toBe(url);
      await tabs.openProjectTab({kind:"online",workspaceId:ws,name:online.activeWorkspace!.name},{id:"300",name:"同名项目"});
      await flushPromises();
    }
    try {
      await enter(serverA);
      await wrapper.get('[data-testid=rail-envs]').trigger("click");
      await flushPromises();
      tabs.activateHome();
      await enter(serverB);
      const path="300/collections/c/apis/a/api.yaml";
      const session = online.sessions[ws]!;
      session.buffers[path]={path,kind:"api",api:{} as never,raw:"",problems:[],version:1,snapshot:"",loading:false};
      expect(tabs.projectHasDrafts(tabs.tabs[1]!.tabId)).toBe(true);
      await tabs.activateTab(tabs.tabs[0]!.tabId);
      await flushPromises();
      expect(online.activeBaseUrl).toBe(serverA);
      expect(tabs.projectHasDrafts(tabs.tabs[0]!.tabId)).toBe(false);
      expect(tabs.projectHasDrafts(tabs.tabs[1]!.tabId)).toBe(true);
      expect(online.sessions[ws]!.buffers[path]).toBeUndefined();
      await tabs.activateTab(tabs.tabs[1]!.tabId);
      expect(online.sessions[ws]!.buffers[path]).toBeTruthy();
      await tabs.activateTab(tabs.tabs[0]!.tabId);
      wrapper.unmount();
      localStorage.setItem("apicc.onlineServers",JSON.stringify({active:serverB,servers:[{baseUrl:serverA,name:"A"},{baseUrl:serverB,name:"B"}]}));
      const resume = vi.spyOn(failingApi,"onlineResume");
      const next = await mountAppKeepingStorage();
      try {
        expect(next.getComponent(ProjectTabs).props("tabs").activeTab?.workspaceRef).toMatchObject({baseUrl:serverA});
        expect(resume.mock.calls.map(([row])=>row.baseUrl)).toEqual([serverA]);
        await next.get('[data-testid=project-tab-1]').trigger("click");
        await vi.waitFor(()=>expect(next.getComponent(ProjectTabs).props("tabs").activeTab?.workspaceRef).toMatchObject({baseUrl:serverB}));
      } finally {resume.mockRestore();next.unmount();}
    } finally {
      if (wrapper.exists() && wrapper.element?.isConnected) wrapper.unmount();
      localStorage.removeItem("apicc.projectTabs");
      localStorage.removeItem("apicc.onlineServers");
      for(const baseUrl of [serverA,serverB]) await failingApi.onlineConnection({action:"remove",baseUrl});
    }
  });

  it("认证边界按服务器列影响，取消、脏稿与在途不清除连接",async()=>{
    const wrapper=await mountApp(document.body);
    const online=wrapper.getComponent(OnlineLoginDialog).props("online");
    const tabs=wrapper.getComponent(ProjectTabs).props("tabs");
    const url="https://guard.example.test";
    try {
      online.addProfile(url,"Guard");
      await online.login("alice","password8");await online.refreshWorkspaces();
      const ws=online.workspaces[0]!;
      await online.openWorkspace(ws);
      await tabs.openProjectTab({kind:"online",workspaceId:ws.id,name:ws.name},{id:"300",name:"Guard target"});
      await flushPromises();
      const guard=wrapper.getComponent(OnlineLoginDialog).props("beforeLogout")!;
      const session=online.sessions[ws.id]!;
      const path="300/file";
      session.buffers[path]={path,kind:"api",api:{} as never,raw:"",problems:[],version:1,snapshot:"",loading:false};
      const pending=guard();
      await flushPromises();
      expect(expectBody("connection-impact").text()).toContain(tabs.tabs[0]!.projectName);
      expect(expectBody("connection-impact-confirm").attributes("disabled")).toBeDefined();
      await expectBody("connection-impact-cancel").trigger("click");
      expect(await pending).toBe(false);
      expect(online.loggedIn).toBe(true);
      expect(tabs.tabs).toHaveLength(1);
      expect(online.activeBaseUrl).toBe(url);
      const id=online.user!.id;
      tabs.activateHome();
      await flushPromises();
      online.expireSession({baseUrl:url,userId:id});
      online.dialogOpen=false;
      await flushPromises();
      expect(wrapper.get('[data-testid="project-tab-0"]').text()).not.toContain("Guard target");
      expect(wrapper.get('[data-testid="project-tab-0"]').attributes("title")).not.toContain(ws.name);
      await tabs.closeTab(tabs.tabs[0]!.tabId);
      expect(tabs.tabs).toHaveLength(1);
      online.chooseServer(url);
      expect(online.user).toBeNull();
      expect(online.sessionLocked).toBe(true);
      const next=guard();await flushPromises();
      expect(expectBody("connection-impact").text()).not.toContain("Guard target");
      expect(expectBody("connection-impact-confirm").attributes("disabled")).toBeDefined();
      await expectBody("discard-locked-drafts").setValue(true);
      await expectBody("connection-impact-confirm").trigger("click");
      expect(await next).toBe(true);
      expect(tabs.tabs).toHaveLength(0);
      const logout=vi.spyOn(failingApi,"onlineLogout");
      try {
        await online.logout();
        expect(logout).toHaveBeenCalledExactlyOnceWith({baseUrl:url,userId:id});
      } finally { logout.mockRestore(); }
    } finally {wrapper.unmount();await failingApi.onlineLogout();}
  });

  it("R7 旧在线签缺少身份时统一从主页显式绑定", async () => {
    const server = "http://127.0.0.1:8080";
    const legacy = { tabs: [{ workspaceRef: { kind: "online", workspaceId: "ws-online-1", name: "旧工作区" }, projectId: "300", projectName: "旧项目" }], activeIndex: 0 };
    await failingApi.onlineLogin({ baseUrl: server, username: "alice", password: "password8" });
    const servers = [{ baseUrl: server, name: "团队服务器" }];
    localStorage.setItem("apicc.onlineServers", JSON.stringify({ active: server, servers }));
    localStorage.setItem("apicc.projectTabs", JSON.stringify(legacy));
    try {
      const single = await mountAppKeepingStorage();
      expect(single.getComponent(ProjectTabs).props("tabs").activeTab).toBeNull();
      single.unmount();

      localStorage.setItem("apicc.onlineServers", JSON.stringify({ active: server, servers: [...servers, { baseUrl: "http://127.0.0.1:8081", name: "另一服务器" }] }));
      localStorage.setItem("apicc.projectTabs", JSON.stringify(legacy));
      const multiple = await mountAppKeepingStorage();
      expect(multiple.get('[data-testid="project-tab-0"]').attributes("data-offline")).toBe("true");
      await gotoServerWorkspaces(multiple);
      const online = multiple.getComponent(OnlineLoginDialog).props("online");
      const path = "300/collections/c/apis/a/api.yaml";
      const session = online.sessions["ws-online-1"]!;
      session.buffers[path] = { path, kind: "api", api: {} as never, raw: "", problems: [], version: 1, snapshot: "", loading: false };
      const tabs = multiple.getComponent(ProjectTabs).props("tabs");
      expect(tabs.projectHasDrafts(tabs.tabs[0]!.tabId)).toBe(false);
      await multiple.get('[data-testid="tab-close-0"]').trigger("click");
      await flushPromises();
      expect(session.buffers[path]).toBeDefined();
      multiple.unmount();

      localStorage.setItem("apicc.projectTabs", JSON.stringify(legacy));
      const rebound = await mountAppKeepingStorage();
      await gotoServerWorkspaces(rebound);
      await rebound.get('[data-testid="project-card-300"]').trigger("click");
      await flushPromises();
      const reboundTabs = rebound.getComponent(ProjectTabs).props("tabs");
      expect(reboundTabs.tabs).toHaveLength(1);
      expect(reboundTabs.activeTab?.workspaceRef).toMatchObject({ baseUrl: server });
    } finally {
      localStorage.removeItem("apicc.projectTabs");
      localStorage.removeItem("apicc.onlineServers");
      await failingApi.onlineLogout();
    }
  });
  it("持久化本地签 → 挂载重开目录并激活该签（视图离开主页）；正式 moduleMemory locator 按项目恢复", async () => {
    const originalRoot = await failingApi.wsPickDirectory();
    const treeDto = await failingApi.treeGet();
    const project = projectByLabel(treeDto, "示例项目");
    const collection = project.children!.find((c) => c.kind === "collection")!;
    const apiNode = collection.children!.find((n) => n.kind === "api")!;
    // 正式树：本地签（内存替身对非工作区目录回退种子内存态）+ root/ProjectLocator scoped memory。
    localStorage.setItem("apicc.projectTabs", JSON.stringify({
      tabs: [{ workspaceRef: { kind: "local", dir: "/tmp/ws-restored" }, projectLocator: project.locator, projectName: "示例项目" }],
      activeIndex: 0,
    }));
    const memory = useModuleMemoryStore();
    memory.activateProject("/tmp/ws-restored", project.locator);
    memory.apiTree.lastApiLocator = { ...apiNode.locator, folderIds: [...apiNode.locator.folderIds] };
    memory.touch();
    const originalWsOpen = failingApi.wsOpen.bind(failingApi);
    let workspaceOpenTask: ReturnType<typeof originalWsOpen> | null = null;
    failingApi.wsOpen = (...args) => {
      workspaceOpenTask = originalWsOpen(...args);
      return workspaceOpenTask;
    };
    try {
      const wrapper = await mountAppKeepingStorage();
      await vi.waitFor(() => expect(workspaceOpenTask).not.toBeNull());
      if (!workspaceOpenTask) throw new Error("tabs.restore did not invoke the real wsOpen action");
      await workspaceOpenTask;
      const editorOf = () => wrapper.findComponent(RequestEditor).props("editor") as { apiId: string | null };
      await vi.waitFor(() => {
      // 签栏恢复：持久化签渲染且处于激活态
        expect(wrapper.find('[data-testid="project-tab-0"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="project-tab-0"]').attributes("data-active")).toBe("true");
      // 视图离开主页（签驱动重开），接口模块就位
        expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="module-rail"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(true);
        expect(editorOf().apiId).toBe(apiNode.id);
      });
    } finally {
      failingApi.wsOpen = originalWsOpen;
      localStorage.removeItem("apicc.projectTabs");
      localStorage.removeItem("apicc.moduleMemory");
      await originalWsOpen(originalRoot);
    }
  });

  it("lastWorkspace 单槽退役：残留键不再驱动恢复（无签表 → 停留主页，键值原样不被改写）", async () => {
    localStorage.setItem("apicc.lastWorkspace", JSON.stringify({ source: "local", dir: "/tmp/whatever" }));
    try {
      const wrapper = await mountAppKeepingStorage();
      await flushPromises();
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid^="project-tab-"]').exists()).toBe(false);
      expect(localStorage.getItem("apicc.lastWorkspace")).toBe(JSON.stringify({ source: "local", dir: "/tmp/whatever" }));
    } finally {
      localStorage.removeItem("apicc.lastWorkspace");
    }
  });
});

// —— M7-B 任务 1：插件管理视图装配（裁定①：路由 /plugins + 侧栏入口，管理类视图）——
describe("App 插件视图装配（M7-B 任务 1）", () => {
  it("插件入口（M9-C 裁定 D5）：顶栏设置抽屉打开插件管理，恒可用（不依赖工作区）", async () => {
    const wrapper = await mountApp();
    // 主页视图不渲染 rail（用户裁定）——设置抽屉不依赖工作区
    await wrapper.find('[data-testid="settings-toggle"]').trigger("click");
    await flushPromises();
    expect(bodyFind("plugins-view")).not.toBeNull();
    // fixture 混合清单上屏（loaded/failed 各至少一）
    expect(document.body.querySelectorAll('[data-testid="plugins-row"]').length).toBeGreaterThanOrEqual(2);
  });
});

// —— M9-D：测试模块（单接口用例 运行/压测 + 场景用例），取代原压测栏 ——

/** 压测报告夹具（App 装配链路用；字段与 core StressReportSchema 对齐）。 */
function stressReportFixture(): StressReport {
  return {
    concurrency: 1,
    totalRequests: 4,
    ok: 4,
    failed: 0,
    durationMs: 100,
    rps: 40,
    latency: { min: 1, avg: 2, max: 3, p50: 2, p90: 3, p95: 3, p99: 3 },
    statusDist: { "200": 4 },
    errorKinds: {},
    failures: { transport: 0, http: 0, script: 0, assertion: 0, config: 0, aborted: 0 },
    scriptLatency: { min: 0, avg: 0, max: 0, p50: 0, p90: 0, p95: 0, p99: 0 },
    iterationLatency: { min: 1, avg: 2, max: 3, p50: 2, p90: 3, p95: 3, p99: 3 },
    startedAt: 0,
    finishedAt: 100,
  };
}

describe("App 测试模块装配（M9-D）", () => {
  it("R19 Fix1 rejects late evidence after same-project request-tab A-B-A navigation", async () => {
    const wrapper = await mountApp(); await openLocalDir(wrapper); await clickApiAndWait(wrapper);
    const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
    const requestTabs = wrapper.findComponent(RequestTabs).props("tabs") as ReturnType<typeof createRequestTabsStore>;
    const locator = { ...editor.locator!, folderIds: [...editor.locator!.folderIds] };
    const tabA = requestTabs.activeId!;
    await wrapper.get('[data-testid="rail-test"]').trigger("click"); await flushPromises();
    const panel = wrapper.findComponent(CasePanel); const cases = panel.props("cases"); const debug = panel.props("debug")!;
    const first = editor.api!.cases[0]!;
    const target = cases.addCase({ name: "迟到证据目标", scope: "base" });
    const draft = JSON.stringify(editor.api);
    const identity = { projectId: locator.projectId, definitionRevision: "historical", rowIndex: 1, suiteRow: 1, locator: {
      collectionId: locator.collectionId, folderIds: locator.folderIds, apiId: locator.apiId, caseId: target.id, scope: target.scope,
    } };
    await wrapper.get('[data-testid="rail-api"]').trigger("click");
    await wrapper.get('[data-testid="request-tab-new-free"]').trigger("click"); await flushPromises();
    const tabB = requestTabs.activeId!; expect(tabB).not.toBe(tabA);
    // The locate's own B→A activation is legitimate and must not invalidate itself.
    await wrapper.get('[data-testid="rail-run"]').trigger("click");
    wrapper.findComponent(RunView).vm.$emit("locate-evidence", identity);
    await vi.waitFor(() => expect(wrapper.findComponent(CasePanel).exists()).toBe(true));
    expect(requestTabs.activeId).toBe(tabA);
    expect(wrapper.get('[data-testid="case-row"].active .case-choice-name').text()).toBe(target.name);

    await wrapper.get('[data-testid="rail-api"]').trigger("click");
    await wrapper.get(`[data-testid="request-tab-${tabB}"]`).trigger("click"); await flushPromises();
    const originalLoad = editor.load.bind(editor);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    let entered = false; let armed = true;
    editor.load = async (...args) => {
      await originalLoad(...args);
      if (armed) { armed = false; entered = true; await gate; }
    };
    try {
      await wrapper.get('[data-testid="rail-run"]').trigger("click");
      wrapper.findComponent(RunView).vm.$emit("locate-evidence", identity);
      await vi.waitFor(() => expect(entered).toBe(true));
      expect(requestTabs.activeId).toBe(tabA);
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await wrapper.get(`[data-testid="request-tab-${tabB}"]`).trigger("click"); await flushPromises();
      await wrapper.get(`[data-testid="request-tab-${tabA}"]`).trigger("click"); await flushPromises();
      await wrapper.get('[data-testid="rail-test"]').trigger("click"); await flushPromises();
      await wrapper.findAll(".case-choice")[0]!.trigger("click");
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      release(); await flushPromises(); await flushPromises();
      expect(wrapper.findComponent(CasePanel).exists()).toBe(false);
      expect(wrapper.findComponent(RequestEditor).exists()).toBe(true);
      expect(requestTabs.activeId).toBe(tabA); expect(editor.locator).toEqual(locator);
      expect(cases.selectedCase).toEqual({ caseId: first.id, scope: first.scope });
      expect(debug.requestTabState(requestTabs.tabs[tabA]!).selectedCase).toEqual({ caseId: first.id, scope: first.scope });
      expect(JSON.stringify(editor.api)).toBe(draft); expect(editor.dirty).toBe(true);
    } finally { release(); editor.load = originalLoad; }
  });
  it.each(["ai-return-analysis", "nav-back", "interrupted"])("restores the completed suite analysis via %s after locating a real case", async action => {
    const fixture = createAiBusinessFixture();
    const names = ["aiSettingsRead", "aiCatalogReload", "aiPrepareAssistance", "aiStart", "aiCancel", "onAiProgress", "aiInspectChoices", "aiReadChoicesPage"] as const;
    const originals = new Map(names.map(name => [name, failingApi[name]]));
    for (const name of names) Object.assign(failingApi, { [name]: fixture.api[name] });
    const reads = vi.spyOn(failingApi, "aiReadChoicesPage");
    const wrapper = await mountApp();
    try {
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
      const { workspaceId, groupId, projectId, collectionId, apiId, folderIds } = editor.locator!;
      const target = editor.api!.cases[0]!;
      await wrapper.get('[data-testid="rail-test"]').trigger("click"); await flushPromises();
      await wrapper.get('[data-testid="test-tab-suites"]').trigger("click"); await flushPromises();
      const ai = wrapper.findComponent(AiSuggestionsDrawer).props("ai");
      let mounted = true;
      await ai.prepareReportAnalysis({
        source: { kind: "local", project: { workspaceId, groupId, projectId } },
        report: { kind: "current", expectedReportDigest: "a".repeat(64) },
        displayed: { verdict: "failed" }, isCurrent: () => mounted,
        canLocateEvidence: (item: { id: string }) => item.id === "debug:e1",
        locateEvidence: () => {
          wrapper.findComponent(TestView).vm.$emit("locate-evidence", {
            projectId, definitionRevision: "historical", rowIndex: 0, suiteRow: 0,
            locator: { collectionId, folderIds, apiId, caseId: target.id, scope: target.scope },
          });
          mounted = false;
        },
      });
      await ai.confirmAssistance(); await flushPromises();
      const completed = ai.businessResult;
      expect(completed?.purpose).toBe("report-analysis");
      await expectBody("ai-report-analysis").get(".ai-fact-head button").trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="ai-return-analysis"]').exists()).toBe(true));
      expect(wrapper.get('[data-testid="case-row"].active .case-choice-name').text()).toBe(target.name);
      if (action === "interrupted") {
        let resume!: () => void;
        const gate = new Promise<void>(resolve => { resume = resolve; });
        reads.mockImplementationOnce(async input => { await gate; return fixture.api.aiReadChoicesPage(input); });
        await wrapper.get('[data-testid="ai-return-analysis"]').trigger("click");
        expect(reads).toHaveBeenCalledTimes(1);
        await wrapper.get('[data-testid="rail-run"]').trigger("click"); await flushPromises();
        resume(); await flushPromises();
        expect(ai.drawerOpen).toBe(false);
        expect(wrapper.find('[data-testid="ai-return-analysis"]').exists()).toBe(false);
        expect(ai.businessResult).toBeNull();
        expect(wrapper.findComponent(RunView).exists()).toBe(true);
        expect(fixture.started).toHaveLength(1);
        return;
      }
      await wrapper.get('[data-testid="' + action + '"]').trigger("click");
      await vi.waitFor(() => expect(ai.drawerOpen).toBe(true));
      expect(ai.businessResult).toBe(completed);
      expect(expectBody("ai-report-analysis").text()).toContain("Review the transport failure");
      expect(reads).toHaveBeenCalledTimes(1);
      expect(fixture.started).toHaveLength(1);
      expect(fixture.prepared).toHaveLength(1);
      await wrapper.get(".home-tab").trigger("click"); await flushPromises();
      expect(ai.businessResult).toBeNull();
      expect(ai.drawerOpen).toBe(false);
    } finally {
      wrapper.unmount();
      reads.mockRestore();
      for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) });
    }
  });

  it.each(["history denial", "new assets", "new settings"])("watches the online debug analysis after a same-page return and clears it on %s", async reason => {
    const fixture = createAiBusinessFixture();
    const names = ["aiSettingsRead", "aiCatalogReload", "aiPrepareAssistance", "aiStart", "aiCancel", "onAiProgress", "aiInspectChoices", "aiReadChoicesPage"] as const;
    const originals = new Map(names.map(name => [name, failingApi[name]]));
    for (const name of names) Object.assign(failingApi, { [name]: fixture.api[name] });
    const { wrapper, online, dispose } = await mountOnlineRequestApp();
    const reads = vi.spyOn(failingApi, "aiReadChoicesPage");
    try {
      const adapter = wrapper.findComponent(OnlineProjectAssets).props("adapter");
      const locator = adapter.apiEntries()[0]!.locator;
      const ai = wrapper.findComponent(AiSuggestionsDrawer).props("ai");
      await ai.prepareReportAnalysis({
        source: { kind: "online", context: online.execution.context! },
        report: { kind: "debug", historyId: crypto.randomUUID(), owner: { sourceKind: "asset", mode: "request", locator } },
        displayed: { verdict: "failed" }, isCurrent: () => true,
        canLocateEvidence: (item: { id: string }) => item.id === "debug:e1",
        locateEvidence: () => { ai.drawerOpen = false; },
      });
      await ai.confirmAssistance(); await flushPromises();
      const completed = ai.businessResult;
      expect(completed?.purpose).toBe("report-analysis");
      await expectBody("ai-report-analysis").get(".ai-fact-head button").trigger("click");
      await wrapper.get('[data-testid="ai-return-analysis"]').trigger("click");
      await vi.waitFor(() => expect(ai.drawerOpen).toBe(true));
      expect(ai.businessResult).toBe(completed);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(ai.canLocateEvidence("debug:e1")).toBe(true);
      if (reason === "history denial") {
        failingApi.onlineExecution = async () => { throw Error("HTTP 403"); };
        await online.execution.refresh();
      } else if (reason === "new assets") {
        const view = online.execution.view!;
        expect(online.execution.acceptDirectoryView(online.execution.context!, {
          ...view, assets: { ...view.assets, version: "2" },
        })).toBe(true);
      } else ai.settings = null;
      expect(ai.businessResult).toBeNull();
      expect(ai.drawerOpen).toBe(false);
      expect(fixture.started).toHaveLength(1);
    } finally {
      reads.mockRestore();
      dispose();
      for (const name of names) Object.assign(failingApi, { [name]: originals.get(name) });
    }
  });

  it("R19 evidence locate reveals the exact case from suites/history and respects dirty pane cancellation", async () => {
    const wrapper = await mountApp(); await openLocalDir(wrapper); await clickApiAndWait(wrapper);
    const editor = wrapper.findComponent(RequestEditor).props("editor") as ReturnType<typeof useEditorStore>;
    const locator = { ...editor.locator!, folderIds: [...editor.locator!.folderIds] };
    const memory = wrapper.findComponent(SideTree).props("moduleMemory")!;
    await wrapper.get('[data-testid="rail-test"]').trigger("click"); await flushPromises();
    const panel = wrapper.findComponent(CasePanel);
    const cases = panel.props("cases"); const debug = panel.props("debug")!;
    const target = cases.addCase({ name: "精确定位脏用例", scope: "base" });
    const tab = debug.requestTabForSession(editor.activeKey!)!;
    debug.requestTabState(tab).selectedCase = { caseId: editor.api!.cases[0]!.id, scope: "base" };
    const draft = JSON.stringify(editor.api);
    const identity = { projectId: locator.projectId, definitionRevision: "historical", rowIndex: 1, suiteRow: 1, locator: {
      collectionId: locator.collectionId, folderIds: locator.folderIds, apiId: locator.apiId, caseId: target.id, scope: target.scope,
    } };
    await wrapper.get('[data-testid="test-tab-suites"]').trigger("click"); await flushPromises();
    wrapper.findComponent(TestView).vm.$emit("locate-evidence", identity);
    await vi.waitFor(() => expect(wrapper.findComponent(CasePanel).exists()).toBe(true));
    const assertLocated = () => {
      expect(wrapper.get('[data-testid="test-tab-api-cases"]').classes()).toContain("active");
      expect(wrapper.get('[data-testid="case-row"].active .case-choice-name').text()).toBe(target.name);
      expect(wrapper.get('[data-testid="case-evidence-range"]').text()).toContain("套件第 2 行");
      expect((wrapper.get('[data-testid="case-rows"]').element as HTMLSelectElement).value).toBe("pending");
      expect(editor.locator).toEqual(locator); expect(JSON.stringify(editor.api)).toBe(draft); expect(editor.dirty).toBe(true);
      expect(memory.test.apiLocator).toEqual(locator); expect(memory.apiTree.lastApiLocator).toEqual(locator);
      expect(wrapper.find('[data-testid="test-navigation-list"] .api-item.active').exists()).toBe(true);
    };
    assertLocated();
    const testing = wrapper.findComponent(TestView).props("testing")!;
    await wrapper.get('[data-testid="test-tab-suites"]').trigger("click"); await flushPromises();
    await testing.newSuite("尚未保存的套件");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      await wrapper.get('[data-testid="rail-run"]').trigger("click");
      wrapper.findComponent(RunView).vm.$emit("locate-evidence", identity); await flushPromises();
      await vi.waitFor(() => expect(wrapper.findComponent(CasePanel).exists()).toBe(true));
      assertLocated();
      expect(confirm).not.toHaveBeenCalled();
      expect(testing.dirty).toBe(true);
      expect(testing.suite?.name).toBe("尚未保存的套件");
      expect(wrapper.get('[data-testid="nav-dirty"]').text()).toMatch(/未保存/);
      await wrapper.get('[data-testid="nav-back"]').trigger("click"); await flushPromises();
      expect(wrapper.findComponent(RunView).exists()).toBe(true);
      await wrapper.get('[data-testid="nav-forward"]').trigger("click"); await flushPromises();
      assertLocated();
    } finally { confirm.mockRestore(); }
  });
  it("opens the original case's exact history receipt and rejects another project's archive navigation", async () => {
    const read = vi.spyOn(failingApi, "debugHistoryGet");
    const readArchive = vi.spyOn(failingApi, "runsGet");
    const wait = failingApi.debugWait.bind(failingApi);
    const receipt = vi.spyOn(failingApi, "debugWait").mockImplementation(async input => ({
      ...await wait(input), ...(input.includeHistoryId ? { historyId: "host-history-receipt" } : {}),
    }));
    const wrapper = await mountApp(document.body);
    try {
      await openLocalDir(wrapper); await clickApiAndWait(wrapper);
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await wrapper.get('[data-testid^="case-run-"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="case-open-record"]').exists()).toBe(true));
      expect(wrapper.find('[data-testid="response-outcome"]').exists()).toBe(true);
      await wrapper.get('[data-testid="case-open-record"]').trigger("click");
      await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("host-history-receipt"));
      const test = wrapper.getComponent({name:"TestView"}), editor = wrapper.getComponent(CasePanel).props("editor");
      const session = editor.sessions[editor.activeKey!]!;
      const { workspaceId, groupId, projectId } = session.locator;
      const project = { workspaceId, groupId, projectId };
      const run = await failingApi.runCollection({ locator: { ...project, collectionId: session.locator.collectionId } });
      const file = run.archiveFile!;
      const row = (await failingApi.runsList()).find(item => item.file === file);
      expect(row?.archiveProject).toEqual(project);
      expect(row?.archiveDigest).toBeTruthy();
      const target = { root:session.root, project, kind:"archive", id:file };
      test.vm.$emit("open-run-record", {...target, project:{...target.project,groupId:"another-group"}});
      await flushPromises(); expect(wrapper.findComponent(RunView).exists()).toBe(false);
      expect(readArchive).not.toHaveBeenCalled();
      test.vm.$emit("open-run-record", target);
      await vi.waitFor(() => expect(readArchive).toHaveBeenCalledExactlyOnceWith(file, {scope: project, digest: row!.archiveDigest}));
      const records = wrapper.getComponent({ name: "LocalRunRecords" });
      expect(records.props("file")).toBe(""); // The navigation request is consumed once.
      expect(records.get('.record-row[aria-current="true"]').attributes("data-file")).toBe(file);
      expect(records.get(".record-detail .record-heading h2").text()).toBe(run.collectionName);
    } finally { wrapper.unmount(); receipt.mockRestore(); read.mockRestore(); readArchive.mockRestore(); }
  });
  it("rail-test 打开测试模块：单接口用例面板选接口后可编辑，case-run 运行结果内嵌上屏", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    await flushPromises();
    // 选中种子接口（作用域化树：collection 展开后点接口）
    await flushPromises();
    await clickApiAndWait(wrapper);
    await flushPromises();
    // 测试模块：用例面板渲染（用例列表来自当前接口）
    await wrapper.find('[data-testid="rail-test"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="test-view"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="case-panel"]').exists()).toBe(true);
    // 单条用例「运行」：结果内嵌上屏（memory 替身断言恒通过）
    const runBtn = wrapper.find('[data-testid^="case-run-"]');
    const debug = wrapper.findComponent(CasePanel).props("debug") as ReturnType<typeof useDebugStore>;
    const originalRunCase = debug.runCase.bind(debug);
    let runTask: ReturnType<typeof originalRunCase> | null = null;
    debug.runCase = (...args) => {
      runTask = originalRunCase(...args);
      return runTask;
    };
    try {
    await runBtn.trigger("click");
      if (!runTask) throw new Error("Case Run did not invoke the real debug.runCase action");
      await runTask;
      await flushPromises();
    } finally {
      debug.runCase = originalRunCase;
    }
    expect(wrapper.find('[data-testid="test-result"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="response-outcome"]').exists()).toBe(true);
    await wrapper.get('[data-testid="case-show-result"]').trigger("click");
    expect(document.activeElement).toBe(wrapper.get('[data-testid="test-result"]').element);
  });

  it("清空保存的用例请求覆盖后，切到另一用例再回原项仍显示错误并阻止运行", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    const panel = wrapper.getComponent(CasePanel);
    const editor = panel.props("editor");
    const first = editor.api!.cases[0]!;
    const snapshot = editor.sessions[editor.activeKey!]!;
    // Use an already-saved override so deleting its text is the only edit.
    first.requestOverride = JSON.parse(JSON.stringify(editor.api!.contract.request));
    snapshot.snapshot = JSON.stringify(editor.api);
    const other = panel.props("cases").addCase({ name: "另一条用例", scope: "base" });
    await flushPromises();
    await wrapper.findAll(".case-choice").find((row) => row.text().includes(other.name))!.trigger("click");
    await wrapper.findAll(".case-choice").find((row) => row.text().includes(first.name))!.trigger("click");
    const override = '[data-testid="case-request-override-json"]';
    const run = `[data-testid="case-run-${first.id}"]`;
    await wrapper.get(override).setValue("");
    expect(wrapper.get('[data-testid="case-request-override-error"]').text()).toContain("请输入请求覆盖 JSON");
    expect(wrapper.get(run).attributes("disabled")).toBeDefined();
    await wrapper.findAll(".case-choice").find((row) => row.text().includes(other.name))!.trigger("click");
    await wrapper.findAll(".case-choice").find((row) => row.text().includes(first.name))!.trigger("click");
    expect(wrapper.get<HTMLTextAreaElement>(override).element.value).toBe("");
    expect(wrapper.get(run).attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="case-request-inherit"]').trigger("click");
    expect(wrapper.find('[data-testid="case-request-override-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="case-panel"]').text()).toContain("保存后可运行");
  });

  it("运行按项目环境提交，迟到失败保留原用例与环境，压测使用新选择", async () => {
    const project = projectByLabel(await failingApi.treeGet(), "示例项目");
    const projectEnvironment = await failingApi.envCreate({ locator: project.locator, name: "project-stress-environment" });
    const requestEnvironment = await failingApi.envCreate({ locator: project.locator, name: "request-test-environment" });
    const start = vi.spyOn(failingApi, "debugStart").mockResolvedValue({ runId: "late-case-failure" });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const wait = vi.spyOn(failingApi, "debugWait").mockImplementation(async () => {
      await gate;
      throw new Error("request transport failed");
    });
    try {
      const wrapper = await mountApp(document.body);
      await openLocalDir(wrapper);
      await clickApiAndWait(wrapper);
      const editor = wrapper.getComponent(RequestEditor).props("editor");
      const first = editor.api!.cases[0]!;
      editor.api!.contract.request.path = "/different-draft-path";
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      const panel = wrapper.getComponent(CasePanel);
      const debug = panel.props("debug")!;
      debug.selectEnv(projectEnvironment.name);
      const other = panel.props("cases").addCase({ name: "另外一条未保存用例", scope: "base" });
      await flushPromises();
      const selectEnvironment = async (id: string) => {
        await wrapper.get('[data-testid="project-environment"]').trigger("click");
        await expectBody(`project-env-option-${id}`).trigger("click");
      };
      await selectEnvironment(requestEnvironment.id);
      const run = wrapper.get(`[data-testid="case-run-${first.id}"]`);
      expect(run.attributes("disabled")).toBeUndefined();
      const { context } = await failingApi.listTestingAssets({
        root: debug.requestTabForSession(editor.activeKey!)!.root,
        project: project.locator,
      });
      await run.trigger("click");
      await vi.waitFor(() => expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        mode: "case", environmentId: requestEnvironment.id, case: expect.objectContaining({ caseId: first.id, scope: first.scope }),
      }), context));
      expect(wrapper.get('[data-testid="test-result"]').text()).toContain(requestEnvironment.name);
      expect(wrapper.get('[data-testid="case-panel"]').text()).toContain("此用例正在运行");
      await wrapper.findAll(".case-choice").find((row) => row.text().includes(other.name))!.trigger("click");
      expect(wrapper.find('[data-testid="test-result"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="case-panel"]').text()).toContain("此接口的另一项请求正在运行");
      finish();
      await vi.waitFor(() => expect(debug.requestTabState(debug.requestTabForSession(editor.activeKey!)!).sending).toBe(false));
      expect(wrapper.find('[data-testid="test-result"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="case-panel"]').text()).toContain("保存后可运行");
      await wrapper.findAll(".case-choice").find((row) => row.text().includes(first.name))!.trigger("click");
      expect(wrapper.get('[data-testid="test-result"]').text()).toContain("request transport failed");
      await selectEnvironment(projectEnvironment.id);
      expect(wrapper.get('[data-testid="test-result"]').text()).toContain(requestEnvironment.name);
      await wrapper.get(`[data-testid="case-stress-${first.id}"]`).trigger("click");
      await vi.waitFor(() => expect(wrapper.getComponent(StressPanel).props("stress").plan?.environmentId).toBe(projectEnvironment.id));
    } finally {
      finish();
      start.mockRestore();
      wait.mockRestore();
      await failingApi.nodeDelete({ kind: "environment", locator: { ...project.locator, environmentId: requestEnvironment.id } });
      await failingApi.nodeDelete({ kind: "environment", locator: { ...project.locator, environmentId: projectEnvironment.id } });
    }
  });

  it("测试侧栏切接口时等待目标读取，旧接口用例和执行按钮不可用", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    const editor = wrapper.getComponent(RequestEditor).props("editor");
    const existing = editor.locator!;
    const originalGet = failingApi.apiGet.bind(failingApi);
    const originalTree = failingApi.treeGet.bind(failingApi);
    const tree = await originalTree();
    if (tree.kind !== "root") throw new Error("Expected a local root");
    const group = tree.children.find((node) => node.kind === "group" && node.id === existing.groupId)!;
    const project = projectByLabel(tree, "示例项目");
    const module = project.children.find((node) => node.kind === "collection" && node.id === existing.collectionId)!;
    if (module.kind !== "collection") throw new Error("Expected a test module");
    const node = module.children.find((item) => item.kind === "api" && item.id === existing.apiId)!;
    if (node.kind !== "api") throw new Error("Expected a test API");
    const other = { ...existing, apiId: "00000000-0000-4000-8000-000000000846" };
    const label = "等待读取的同项目接口";
    failingApi.treeGet = async () => ({ ...tree, children: tree.children.map((entry) =>
      entry.kind === "group" && entry.id === group.id ? { ...entry, children: entry.children.map((item) =>
        item.kind === "project" && item.id === project.id ? { ...item, children: item.children.map((collection) =>
          collection.kind === "collection" && collection.id === module.id ? { ...collection, children: [...collection.children, {
            ...node, id: other.apiId, locator: other, key: localTreeNodeKey({ source: "local", kind: "api", locator: other }), label,
          }] } : collection,
        ) } : item,
      ) } : entry,
    ) });
    let finish!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const entered = new Promise<void>((resolve) => { started = resolve; });
    failingApi.apiGet = async (locator) => {
      if (locator.apiId !== other.apiId) return originalGet(locator);
      started();
      await gate;
      const detail = await originalGet(existing);
      detail.api.contract.metadata.name = label;
      detail.api.contract.id = other.apiId;
      return { ...detail, locator: other };
    };
    try {
      await wrapper.getComponent(TopBar).props("workspace").refresh();
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      expect(wrapper.findComponent(CasePanel).exists()).toBe(true);
      const target = wrapper.findAll(".api-detail").find((row) => row.text().includes(label))!;
      await target.trigger("click");
      await entered;
      expect(wrapper.find('[data-testid^="case-run-"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="case-panel"]').exists()).toBe(false);
      finish();
      await vi.waitFor(() => expect(wrapper.getComponent(CasePanel).text()).toContain(label));
      expect(editor.locator).toEqual(other);
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await vi.waitFor(() => expect(editor.locator).toEqual(existing));
      await subRadio(wrapper, "design").setValue(true);
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await vi.waitFor(() => expect(editor.locator).toEqual(other));
      await wrapper.get('[data-testid="rail-api"]').trigger("click");
      await vi.waitFor(() => expect(editor.locator).toEqual(existing));
      expect(wrapper.find('[data-testid="design-panel"]').exists()).toBe(true);
    } finally {
      finish();
      failingApi.treeGet = originalTree;
      failingApi.apiGet = originalGet;
    }
  });

  it("切工作区打开回执未到时，旧测试页不能继续运行、保存或打开压测", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await clickApiAndWait(wrapper);
    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    const workspace = wrapper.getComponent(TopBar).props("workspace");
    const root = workspace.root;
    const run = vi.spyOn(failingApi, "debugStart");
    const save = vi.spyOn(failingApi, "caseDraftSave");
    const prep = vi.spyOn(failingApi, "stressPlansList");
    const actualOpen = failingApi.wsOpen.bind(failingApi);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const open = vi.spyOn(failingApi, "wsOpen").mockImplementation(async (path) => {
      await gate;
      return actualOpen(path);
    });
    const oldRun = wrapper.get('button[data-testid^="case-run-"]');
    const oldSave = wrapper.get('[data-testid="case-save"]');
    const oldStress = wrapper.get('[data-testid^="case-stress-"]');
    const opening = workspace.open(`${root}-case-copy`);
    try {
      expect(workspace.root).toBe(root);
      expect(workspace.hasPendingOpen()).toBe(true);
      await Promise.all([oldRun.trigger("click"), oldSave.trigger("click"), oldStress.trigger("click")]);
      expect(run).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(prep).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="case-panel"]').exists()).toBe(false);
    } finally {
      finish();
      await opening;
      open.mockRestore();
      save.mockRestore();
      run.mockRestore();
      prep.mockRestore();
      await workspace.open(root);
    }
  });

  it("运行压测时回首页保留任务并可返回查看结果", async () => {
    const original = failingApi.stressRun;
    let finish: (() => void) | undefined;
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await flushPromises();
      await wrapper.get('[data-testid="test-tab-stress"]').trigger("click");
      const create = '[data-testid="stress-plan-new"]';
      await vi.waitFor(() => expect(wrapper.get(create).attributes("disabled")).toBeUndefined());
      await wrapper.get(create).trigger("click");
      // 共享项目里可能已有尚不能执行的工作流，不能依赖新计划默认选中的首项。
      const target = wrapper.get<HTMLSelectElement>('[data-testid="stress-plan-target"]');
      const caseKey = target.get<HTMLOptionElement>('option[value^="case:"]:not(:disabled)').element.value;
      await target.setValue(caseKey);
      failingApi.stressRun = createStressRunInvoker(async input => {
        if (!('kind' in input)) throw new Error('expected plan');
        expect(input.plan.target.kind).toBe('case');
        await new Promise<void>(resolve => { finish = resolve; });
        const report = stressV2Report();
        report.projectId = input.projectLocator.projectId; report.target = input.plan.target; report.plan = input.plan;
        return { ok: true, kind: 'plan', runId: report.runId, report, file: 'stress-x.json' };
      });
      const start = '[data-testid="stress-plan-start"]';
      await vi.waitFor(() => expect(wrapper.get(start).attributes('disabled')).toBeUndefined());
      await wrapper.get(start).trigger('click');
      await vi.waitFor(() => expect(wrapper.find('[data-testid="stress-review-approve"]').exists()).toBe(true));
      expect(finish).toBeUndefined();
      await wrapper.get('[data-testid="stress-review-approve"]').setValue(true);
      await wrapper.get('[data-testid="stress-review-submit"]').trigger("click");
      await vi.waitFor(() => expect(finish).toBeDefined());
      await wrapper.get('.home-tab').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="background-stress"]').trigger('click');
      await vi.waitFor(() => expect(wrapper.get('[data-testid="stress-plan-stop"]').attributes('disabled')).toBeUndefined());
      finish!();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="stress-report"]').exists()).toBe(true));
    } finally { finish?.(); failingApi.stressRun = original; }
  });

  it("BACK-13 includes edited AI suggestions in quit review even when the source is clean", async () => {
    const registration = vi.spyOn(failingApi, "onDirtyCheck");
    try {
      const wrapper = await mountApp();
      const [dirty, review] = registration.mock.calls.at(-1)!;
      const ai = wrapper.getComponent(AiSuggestionsDrawer).props("ai");
      expect(dirty()).toBe(false);
      ai.userEdited = true;
      expect(dirty()).toBe(true);
      expect(review?.(dirty())).toBe(true);
      await vi.waitFor(() => expect(expectBody("quit-ai-review").text()).toContain("AI"));
      expect(review?.(dirty())).toBe("still-reviewing");
      await expectBody("dialog-cancel").trigger("click");
      await flushPromises();
      expect(ai.userEdited).toBe(true);
      expect(dirty()).toBe(true);
      await ai.cancelAssistance();
      expect(dirty()).toBe(false);
    } finally { registration.mockRestore(); }
  });

  it("keeps a pending local plan save protected even on Home",async()=>{
    let finish:()=>void=()=>{};
    const port=failingApi.stressPlansSave;
    const registration=vi.spyOn(failingApi,"onDirtyCheck");
    const save=vi.spyOn(failingApi,"stressPlansSave").mockImplementation(async(...args)=>{
      await new Promise<void>(resolve=>{finish=resolve;});
      return port.apply(failingApi,args);
    });
    try {
      const wrapper=await mountApp();
      const [dirty,review]=registration.mock.calls.at(-1)!;
      await openLocalDir(wrapper);
      const tabs=wrapper.getComponent(ProjectTabs).props("tabs"), id=tabs.activeTabId!;
      await wrapper.get('[data-testid="rail-test"]').trigger("click");await flushPromises();
      await wrapper.get('[data-testid="test-tab-stress"]').trigger("click");
      const create='[data-testid="stress-plan-new"]';
      await vi.waitFor(()=>expect(wrapper.get(create).attributes("disabled")).toBeUndefined());
      await wrapper.get(create).trigger("click");
      await wrapper.get('[data-testid="stress-plan-name"]').setValue("保存中");
      await wrapper.get('[data-testid="stress-plan-save"]').trigger("click");await flushPromises();
      expect(save).toHaveBeenCalledOnce();
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");await flushPromises();
      expect(tabs.selectedPage.kind).toBe("home");
      expect(tabs.projectSaving(id)).toBe(true);
      await tabs.closeTab(id);expect(tabs.tabs).toContainEqual(expect.objectContaining({tabId:id}));
      expect(review!(dirty())).toBe(true);await flushPromises();
      expect(expectBody("dialog-confirm").attributes("disabled")).toBeDefined();
      expect(review!(dirty())).toBe("still-reviewing");
      await expectBody("dialog-cancel").trigger("click");await flushPromises();
      finish();await vi.waitFor(()=>expect(tabs.projectSaving(id)).toBe(false));
    } finally {finish();await flushPromises();save.mockRestore();registration.mockRestore();}
  });

  it("从压测计划新建工作流时允许先填名称，列表刷新完成后才能提交", async () => {
    const wrapper = await mountApp(document.body);
    await openLocalDir(wrapper);
    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="test-tab-stress"]').trigger("click");
    const create = '[data-testid="stress-plan-new"]';
    await vi.waitFor(() => expect(wrapper.get(create).attributes("disabled")).toBeUndefined());
    await wrapper.get(create).trigger("click");
    for (let i = 0; i < 15 && !wrapper.find('[data-testid="stress-scenario-help"]').exists(); i++) {
      await wrapper.get('[data-testid="stress-scenario-add"]').trigger("click");
    }
    await wrapper.get('[data-testid="stress-scenario-help"]').trigger("click");
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const list = failingApi.wfList.bind(failingApi);
    const pending = vi.spyOn(failingApi, "wfList").mockImplementation(async project => {
      await gate;
      return list(project);
    });
    try {
      await wrapper.get('[data-testid="stress-new-workflow"]').trigger("click");
      await flushPromises();
      expect(pending).toHaveBeenCalled();
      await expectBody("wf-new-name").setValue("下单链路");
      expect(expectBody("wf-new-create").attributes("disabled")).toBeDefined();
      release();
      await vi.waitFor(() => expect(expectBody("wf-new-create").attributes("disabled")).toBeUndefined());
      expect((expectBody("wf-new-name").element as HTMLInputElement).value).toBe("下单链路");
      await expectBody("wf-name-cancel").trigger("click");
    } finally {
      release();
      pending.mockRestore();
      await flushPromises();
    }
  });

  it("直接打开压测计划：不依赖接口编辑页，同一目标的两个草稿可以分别恢复和取消", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="test-tab-stress"]').trigger("click");
    const create = '[data-testid="stress-plan-new"]', name = '[data-testid="stress-plan-name"]';
    await vi.waitFor(() => expect(wrapper.get(create).attributes("disabled")).toBeUndefined());
    for (const text of ["第一份", "第二份"]) {
      await wrapper.get(create).trigger("click");
      await wrapper.get(name).setValue(text);
    }
    const first = wrapper.findAll(".plan-row").find(row => row.text().includes("第一份"));
    expect(first).toBeDefined();
    await first!.trigger("click");
    expect(wrapper.get<HTMLInputElement>(name).element.value).toBe("第一份");
    await wrapper.get('[data-testid="stress-plan-cancel"]').trigger("click");
    expect(wrapper.find(name).exists()).toBe(false);
    const second = wrapper.findAll(".plan-row").find(row => row.text().includes("第二份"));
    expect(second).toBeDefined();
    await second!.trigger("click");
    expect(wrapper.get<HTMLInputElement>(name).element.value).toBe("第二份");
    await wrapper.get('[data-testid="stress-plan-cancel"]').trigger("click");
    expect(wrapper.find(name).exists()).toBe(false);
  });

  it("用例行「压测」：内嵌 StressPanel 渲染并绑定当前接口（apiId/cases/envs 预选该用例）", async () => {
    const originalRun = failingApi.stressRun;
    failingApi.nodeCreate = realNodeCreate;
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      await flushPromises();
      await clickApiAndWait(wrapper);
      await flushPromises();
      await wrapper.find('[data-testid="rail-test"]').trigger("click");
      await flushPromises();
      failingApi.stressRun = createStressRunInvoker(async input => {
        if (!('kind' in input)) throw new Error('expected plan');
        const report = stressV2Report(); report.projectId = input.projectLocator.projectId; report.target = input.plan.target; report.plan = input.plan;
        return { ok: true, kind: 'plan', runId: report.runId, report, file: 'stress-x.json' };
      });
      // 用例行点「压测」：内嵌 StressPanel + 预选该用例
      const stressBtn = wrapper.find('[data-testid^="case-stress-"]');
      const caseId = stressBtn.attributes("data-case-id") as string;
      await stressBtn.trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="stress-workbench"]').exists()).toBe(true);
      const panel = wrapper.findComponent(StressPanel);
      const apiId = wrapper.find('[data-testid="tree-api"]').attributes("data-node-id") as string;
      expect((panel.props("apiLocator") as { apiId: string }).apiId).toBe(apiId);
      const selectedCases = panel.props("cases") as Array<{ id: string; name: string }>;
      const seedTree = await failingApi.treeGet();
      const seedProject = projectByLabel(seedTree, "示例项目");
      const seedCollection = seedProject.children!.find((node) => node.kind === "collection");
      if (seedCollection?.kind !== "collection") throw new Error("Seed project has no collection");
      const seedApi = seedCollection.children!.find((node) => node.kind === "api");
      if (seedApi?.kind !== "api") throw new Error("Seed collection has no API");
      const apiDetail = await failingApi.apiGet(seedApi.locator);
      const selectedCase = apiDetail.api.cases.find((candidate) => candidate.id === caseId);
      expect(selectedCases).toEqual([expect.objectContaining({ id: caseId, name: selectedCase?.name })]);
      const stress = panel.props("stress") as { form: { caseId: string; concurrency: number } };
      expect(stress.form.caseId).toBe(caseId);
      // 压测跑一轮出报告，返回用例再进入保留（store 会话不随视图切换清空）
      await wrapper.find('[data-testid="stress-plan-start"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="stress-review-approve"]').exists()).toBe(true));
      await wrapper.get('[data-testid="stress-review-approve"]').setValue(true);
      await wrapper.get('[data-testid="stress-review-submit"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="stress-report"]').exists()).toBe(true);
      await wrapper.find('[data-testid="test-back-to-cases"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="case-panel"]').exists()).toBe(true);
      // 切接口：压测会话清空（clear 裁定）——新建第二接口并选中
      await openNewApiFromContainer(wrapper, "示例集合");
      await saveNewDirectoryApi(wrapper, "第二接口");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="request-editor"]').attributes("data-source-kind")).toBe("asset"));
      await flushPromises();
      // 新接口在测试模块：进入压测上下文前报告已清空
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      await flushPromises();
      const newApiBtn = wrapper.findAll('[data-testid^="test-api-"]').find((button) => button.text().includes("第二接口"));
      if (!newApiBtn) throw new Error("The new API did not appear in the test sidebar");
      const caseEditor = wrapper.findComponent(CasePanel).props("editor") as ReturnType<typeof import("../../src/renderer/src/stores/editor.js").useEditorStore>;
      const originalLoad = caseEditor.load.bind(caseEditor);
      let clickedLoad: ReturnType<typeof originalLoad> | null = null;
      caseEditor.load = (...args) => (clickedLoad = originalLoad(...args));
      try {
        await newApiBtn.trigger("click");
        if (!clickedLoad) throw new Error("Test sidebar click did not load the selected API");
        await clickedLoad;
      } finally { caseEditor.load = originalLoad; }
      await flushPromises();
      const stressBtn2 = wrapper.find('[data-testid^="case-stress-"]');
      await stressBtn2.trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="stress-report"]').exists()).toBe(false);
    } finally {
      failingApi.stressRun = originalRun;
      failingApi.nodeCreate = async () => { throw new Error("接口创建失败（测试注入）"); };
    }
  });

  it("场景用例：未打开接口也能进入同项目工作台，主页往返仍可用，设计器入口复用同一工作台", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    // 建（或复用）一条工作流后进入测试模块场景页签
    const treeDto = await failingApi.treeGet();
    const project = projectByLabel(treeDto, "示例项目");
    const wf = await failingApi.wfCreate({ locator: project.locator, name: "场景流" });
    const where = { ...project.locator, workflowId: wf.id };
    await failingApi.wfSave(where, { ...wf, nodes: [{ id: 'ready', kind: 'noop' }] });
    await failingApi.wfSetStatus(where,'published');
    // Refresh the existing in-memory tree after this test's direct bridge mutation.
    await wrapper.getComponent(TopBar).props("workspace").refresh();
    await flushPromises();
    await flushPromises();
    await wrapper.get('[data-testid="topbar-home"]').trigger('click'); await flushPromises();
    const tabs = wrapper.findComponent(ProjectTabs).props('tabs') as ReturnType<typeof createTabsStore>;
    await tabs.activateTab(tabs.tabs[0]!.tabId);
    await flushPromises();
    await wrapper.find('[data-testid="rail-test"]').trigger("click");
    await flushPromises();
    await wrapper.find('[data-testid="test-tab-scenario"]').trigger("click");
    await flushPromises();
    const stressButton = wrapper.findAll('[data-testid="test-scenario-stress"]').find(button => button.element.closest('.scenario-row')?.textContent?.includes('场景流'))!;
    expect(stressButton.attributes('disabled')).toBeUndefined();
    await stressButton.trigger('click'); await flushPromises();
    expect(wrapper.find('[data-testid="stress-workbench"]').exists()).toBe(true);
    expect(wrapper.findComponent(StressPanel).props('stress').plan!.target).toEqual({ kind: 'workflow', workflowId: wf.id });
    expect(wrapper.findComponent(StressPanel).props('apiLocator')).toBeNull();
    await wrapper.get('[data-testid="test-back-to-cases"]').trigger('click'); await flushPromises();
    // 行名进入设计器，运行按钮只预选发起目标。
    const row = () => wrapper.findAll('.scenario-row').find(item => item.text().includes("场景流"))!;
    await row().get('[data-testid^="test-scenario-run-"]').trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="rail-run"]').classes()).toContain("active");
    expect((wrapper.get('[data-testid="launch-target"]:checked').element as HTMLInputElement).value).toBe(wf.id);
    await wrapper.get('[data-testid="rail-test"]').trigger("click"); await flushPromises();
    const designStore = wrapper.findComponent(SideTree).props("workflowDesign") as ReturnType<typeof useWorkflowDesignStore>;
    await row().get("button.scenario-name").trigger("click");
    await flushPromises();
    expect(designStore.workflowId).toBe(wf.id);
    expect(wrapper.find('[data-testid="rail-wf"]').classes()).toContain("active");
    const design = wrapper.findComponent(WfDesigner).props("workflowDesign") as { workflowId: string | null };
    expect(design.workflowId).toBe(wf.id);
    await wrapper.get('[data-testid="wf-stress"]').trigger('click'); await flushPromises();
    expect(wrapper.find('[data-testid="stress-workbench"]').exists()).toBe(true);
  });
});

// —— M9-A1：环境管理新建环境后，调试环境选择器（editor.envs）同步刷新 ——
describe("App 环境联动（M9-A1）", () => {
  it("环境模块新建环境后，调试选择器可见该环境，压测计划可指定或跟随项目环境", async () => {
    const wrapper = await mountApp();
    await openLocalDir(wrapper);
    await flushPromises();
    await flushPromises();
    await clickApiAndWait(wrapper);
    await flushPromises();
    // 选中接口时环境清单为空（种子项目无环境）
    const editorOf = () =>
      wrapper.findComponent(RequestEditor).props("editor") as { envs: Array<{ id: string; name: string }> };
    expect(editorOf().envs).toEqual([]);
    // 环境模块新建环境
    await wrapper.find('[data-testid="rail-envs"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="env-create-menu"]').trigger("click");
    await expectBody("env-new").trigger("click");
    await flushPromises();
    await expectBody("env-name-input").setValue("prod");
    const envs = wrapper.findComponent(EnvPanel).props("envs") as ReturnType<typeof useEnvsStore>;
    const originalCreate = envs.create.bind(envs);
    let envCreateTask: ReturnType<typeof originalCreate> | null = null;
    envs.create = (...args) => {
      envCreateTask = originalCreate(...args);
      return envCreateTask;
    };
    try {
      await expectBody("env-modal-confirm").trigger("click");
      if (!envCreateTask) throw new Error("Environment confirmation did not invoke the real envs.create action");
      await envCreateTask;
    } finally {
      envs.create = originalCreate;
    }
    await vi.waitFor(() => expect(envs.envs.map((entry) => entry.name)).toContain("prod"));
    // 回调试模块：选择器数据源（editor.envs）已含新环境
    await wrapper.find('[data-testid="rail-api"]').trigger("click");
    await vi.waitFor(() => expect(editorOf().envs.map((entry) => entry.name)).toContain("prod"));
    const prod = editorOf().envs.find((entry) => entry.name === "prod")!;
    await wrapper.get('[data-testid="project-environment"]').trigger("click");
    expect(expectBody(`project-env-option-${prod.id}`).text()).toBe("prod");
    await expectBody(`project-env-option-${prod.id}`).trigger("click");
    expect(wrapper.get('[data-testid="project-environment"]').text()).toContain("prod");

    await wrapper.get('[data-testid="rail-test"]').trigger("click");
    await wrapper.get('[data-testid^="case-stress-"]').trigger("click");
    const selectPlanEnv = () => wrapper.get<HTMLSelectElement>('[data-testid="stress-plan-environment"]');
    await vi.waitFor(() => expect(selectPlanEnv().element.value).toBe(prod.id));
    expect(selectPlanEnv().element.selectedOptions[0]?.text).toBe("prod");

    const stress = wrapper.getComponent(StressPanel).props("stress");
    await selectPlanEnv().setValue("");
    expect(stress.plan!.environmentId).toBeUndefined();
    expect(selectPlanEnv().element.selectedOptions[0]?.text).toBe("跟随项目（prod）");
    await selectPlanEnv().setValue(prod.id);
    expect(stress.plan!.environmentId).toBe(prod.id);
  });
});


describe("App 已打开项目的工作位置", () => {
  async function seedSecondProject(name: string): Promise<ProjectLocator> {
    const treeDto = await failingApi.treeGet();
    failingApi.nodeCreate = realNodeCreate;
    try {
      const group = treeDto.children!.find((node) => node.kind === "group");
      if (!group || group.kind !== "group") throw new Error("Memory workspace is missing its group");
      const created = await failingApi.nodeCreate({ kind: "project", parent: group.locator, name });
      if (created.kind !== "project") throw new Error("Memory API did not create a project");
      return created.locator;
    } finally {
      failingApi.nodeCreate = async () => { throw new Error("接口创建失败（测试注入）"); };
    }
  }

  /** 按项目名定位签元素（轮询等成签渲染；签文本=项目名）。 */
  async function tabFor(wrapper: VueWrapper, name: string) {
    let found: DOMWrapper<Element> | undefined;
    await vi.waitFor(() => {
      found = wrapper.findAll('[data-testid^="project-tab-"]').find((tab) => tab.text().includes(name));
      expect(found).toBeDefined();
    });
    if (!found) throw new Error(`项目签未找到: ${name}`);
    return found;
  }

  /** 主页点目标项目卡片成签并激活（无草稿源时干净切换；已活跃则 no-op）。 */
  async function openSecondProjectTab(wrapper: VueWrapper, name: string) {
    await wrapper.find('[data-testid="topbar-home"]').trigger("click");
    await flushPromises();
    const card = wrapper.findAll('[data-testid^="project-card-"]').find((candidate) => candidate.text().includes(name));
    if (!card) throw new Error(`项目卡片未找到: ${name}`);
    const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
    const original = tabs.openProjectTab.bind(tabs);
    let openTask: ReturnType<typeof original> | null = null;
    tabs.openProjectTab = (...args) => {
      openTask = original(...args);
      return openTask;
    };
    try {
      await card.trigger("click");
      if (!openTask) throw new Error(`Opening project card did not invoke tabs.openProjectTab: ${name}`);
      await openTask;
    } finally {
      tabs.openProjectTab = original;
    }
    const tab = await tabFor(wrapper, name);
    expect(tab.classes()).toContain("active");
  }

  it.each([
    { pane: "datasets", kind: "dataset", assetName: "订单样本" },
    { pane: "suites", kind: "suite", assetName: "订单测试" },
  ] as const)("在本地项目之间切签后，$pane 侧栏与正文恢复同一项", async ({ pane, kind, assetName }) => {
    const projectName = `订单项目-${pane}`;
    const target = await seedSecondProject(projectName);
    const wrapper = await mountApp();
    try {
      await openLocalDir(wrapper);
      await openSecondProjectTab(wrapper, "示例项目");
      await openSecondProjectTab(wrapper, projectName);
      await wrapper.get('[data-testid="rail-test"]').trigger("click");
      const category = `[data-testid="test-tab-${pane}"]`;
      await wrapper.get(category).trigger("click");
      const testing = wrapper.getComponent(TestView).props("testing")!;
      await vi.waitFor(() => expect(testing.view?.context.project.projectId).toBe(target.projectId));
      for (let i = 0; i < 2; i++) {
        if (kind === "dataset") await testing.newDataset(assetName);
        else await testing.newSuite(assetName);
        await testing.save();
      }
      const entries = () => wrapper.findAll('[data-testid="test-navigation-list"] button').filter(item => item.attributes("title") === assetName);
      const nameField = `[data-testid="${kind}-panel"] .form-card input`;
      expect(entries()).toHaveLength(2);
      await entries()[0]!.trigger("click");
      await flushPromises();
      const selected = testing[kind]!.id;
      expect((wrapper.get(nameField).element as HTMLInputElement).value).toBe(assetName);
      await (await tabFor(wrapper, "示例项目")).trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="rail-api"]').attributes("aria-current")).toBe("page"));
      await (await tabFor(wrapper, projectName)).trigger("click");
      await vi.waitFor(() => expect(entries()[0]?.classes()).toContain("active"));
      expect(wrapper.get(category).attributes("aria-current")).toBe("page");
      expect(testing[kind]?.id).toBe(selected);
      expect(wrapper.find(nameField).exists()).toBe(true);
      expect((wrapper.get(nameField).element as HTMLInputElement).value).toBe(assetName);
    } finally {
      wrapper.unmount();
      await failingApi.nodeDelete({ kind: "project", locator: target });
    }
  });

  it("切签保留工作流草稿和视图，返回后可接着编辑", async () => {
    const targetProject = await seedSecondProject("切签目标项目");
    // 脏流建在示例项目（被离开的签）名下——确认钩子的归属过滤按树 workflows 摘要判定
    const treeDto = await failingApi.treeGet();
    const demoProject = projectByLabel(treeDto, "示例项目");
    const wfA = await failingApi.wfCreate({ locator: demoProject.locator, name: "切签脏流" });
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      await flushPromises();
      await openSecondProjectTab(wrapper, "切签目标项目");
      await openSecondProjectTab(wrapper, "示例项目");
      const designStore = wrapper.findComponent(SideTree).props("workflowDesign") as {
        workflowId: string | null;
        dirty: boolean;
      };
      // 两个项目各成签（首卡随机——openLocalDir 只点首卡；均无草稿源，干净切换）
      const tabA = await tabFor(wrapper, "示例项目");
      expect(tabA.classes()).toContain("active");
      await wrapper.findAll('[data-testid="tree-workflow"]').find((n) => n.text().includes("切签脏流"))!.trigger("click");
      await flushPromises();
      await wrapper.find('[data-testid="wf-add-node"]').trigger("click"); await wrapper.get('[data-testid="wf-pick-request"]').trigger("click");
      await flushPromises();
      expect(designStore.dirty).toBe(true);
      expect(designStore.workflowId).toBe(wfA.id);
      const tabs = wrapper.findComponent(ProjectTabs).props("tabs") as ReturnType<typeof createTabsStore>;
      const tabAId = tabs.tabs.find((tab) => tab.projectName === "示例项目")!.tabId;
      await wrapper.get('[data-testid="topbar-home"]').trigger("click");
      const tabB = await tabFor(wrapper, "切签目标项目");
      await tabB.trigger("click");
      await vi.waitFor(() => expect(tabB.classes()).toContain("active"));
      expect(wrapper.get('[data-testid="rail-api"]').attributes("aria-current")).toBe("page");
      expect(designStore.workflowId).toBeNull();
      expect(tabs.projectHasDrafts(tabAId)).toBe(true);
      await wrapper.get('[data-testid="rail-envs"]').trigger("click");
      await tabA.trigger("click");
      await vi.waitFor(() => expect(designStore.workflowId).toBe(wfA.id));
      expect(wrapper.get('[data-testid="rail-wf"]').attributes("aria-current")).toBe("page");
      expect(designStore.dirty).toBe(true);
      await tabB.trigger("click");
      await vi.waitFor(() => expect(wrapper.get('[data-testid="rail-envs"]').attributes("aria-current")).toBe("page"));
    } finally {
      await failingApi.wfDelete({ ...demoProject.locator, workflowId: wfA.id }).catch(() => undefined);
      await failingApi.nodeDelete({ kind: "project", locator: targetProject }).catch(() => undefined);
    }
  });

  it("非 dirty 时切签：直接切换不弹确认（现状保持）", async () => {
    const targetProject = await seedSecondProject("干净目标项目");
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      await flushPromises();
      await openSecondProjectTab(wrapper, "干净目标项目");
      expect(document.body.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    } finally {
      await failingApi.nodeDelete({ kind: "project", locator: targetProject }).catch(() => undefined);
    }
  });

  it("切到无接口记忆的项目签：编辑区不串显上一项目活跃会话；切回草稿驻留（任务 7 冒烟修复）", async () => {
    const targetProject = await seedSecondProject("无记忆目标项目");
    try {
      const wrapper = await mountApp();
      await openLocalDir(wrapper);
      await flushPromises();
      // 确保示例项目签活跃（openLocalDir 打开的首卡按 UUID 序不保证是示例项目）
      await openSecondProjectTab(wrapper, "示例项目");
      // 展开作用域树至 api 叶可见并载入示例接口
      await expandAllCollapsedTreeContainers(wrapper);
      expect(wrapper.find('[data-testid="tree-api"]').exists()).toBe(true);
      await clickApiAndWait(wrapper);
      await flushPromises();
      await wrapper.get('[data-testid="asset-metadata-toggle"]').trigger("click");
      const nameInput = wrapper.find('[data-testid="asset-metadata-name"]');
      expect(nameInput.exists()).toBe(true);
      await nameInput.setValue("串显回归草稿");
      // 切到无任何接口记忆的目标项目签：编辑区必须回空白
      // （修复前：上一项目的活跃会话串显到当前签下——内容上下文未随签驱动）
      await openSecondProjectTab(wrapper, "无记忆目标项目");
      expect(wrapper.find('[data-testid="request-editor"]').exists()).toBe(false);
      // 切回示例项目：草稿按会话驻留原样恢复（不变量 2）
      const tabA = await tabFor(wrapper, "示例项目");
      await tabA.trigger("click");
      await flushPromises();
      await wrapper.get('[data-testid="asset-metadata-toggle"]').trigger("click");
      const back = wrapper.find('[data-testid="asset-metadata-name"]');
      expect(back.exists()).toBe(true);
      expect((back.element as HTMLInputElement).value).toBe("串显回归草稿");
    } finally {
      await failingApi.nodeDelete({ kind: "project", locator: targetProject }).catch(() => undefined);
    }
  });
});

// —— 主页在线入口：在线工作区与项目发现留在主页，项目卡片成签后进入统一项目页 ——
// 置于文件末尾：用例预置在线登录态（apicc.onlineServers），结束即清，不污染文件内更早用例。
const ONLINE_SERVER = "http://127.0.0.1:8080";

async function seedOnlineLogin() {
  await failingApi.onlineLogin({ baseUrl: ONLINE_SERVER, username: "alice", password: "password8" });
  localStorage.setItem("apicc.onlineServers", JSON.stringify({
    active: ONLINE_SERVER,
    servers: [{ baseUrl: ONLINE_SERVER, name: "团队服务器" }],
  }));
}

async function cleanupOnlineLogin() {
  localStorage.removeItem("apicc.onlineServers");
  await failingApi.onlineLogout();
}

/** 单工作区自动展开，等待项目列表就绪后再操作。 */
async function gotoServerWorkspaces(wrapper: import("@vue/test-utils").VueWrapper) {
  await wrapper.find(`[data-testid="home-side-server-${ONLINE_SERVER}"]`).trigger("click");
  await vi.waitFor(() => expect(wrapper.find('[data-testid="home-ws-projects-ws-online-1"]').exists()).toBe(true));
  expect(wrapper.get('[data-testid="home-ws-ws-online-1"]').attributes("aria-expanded")).toBe("true");
}

/** 等待激活态项目签出现（成签链路是多拍宏任务：签元素先于激活完成渲染）。 */
async function activeTabElement(wrapper: import("@vue/test-utils").VueWrapper) {
  let active: DOMWrapper<Element> | undefined;
  await vi.waitFor(() => {
    active = wrapper.findAll('[data-testid^="project-tab-"]').find((tab) => tab.attributes("data-active") === "true");
    expect(active).toBeDefined();
  });
  if (!active) throw new Error("激活态项目签未出现");
  return active;
}

describe("App 主页在线入口（终审 Important 1：纯在线用户死胡同修复）", () => {
  it("主页开在线工作区仍可发现项目；项目卡片成签后在线树可用", async () => {
    await seedOnlineLogin();
    try {
      const wrapper = await mountApp();
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
      await gotoServerWorkspaces(wrapper);
      // 打开在线工作区后保留主页，活跃工作区下的项目卡片承接成签入口。
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="project-card-300"]').exists()).toBe(true);
      await wrapper.find('[data-testid="project-card-300"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="module-rail"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="sidebar-api"]').isVisible()).toBe(true);
      expect(wrapper.find('[data-testid="online-guide"]').exists()).toBe(true);
      // 项目页内在线树仍可发现并定位当前项目。
      await wrapper.find('[data-testid="tree-group-toggle"]').trigger("click");
      await flushPromises();
      const projLabel = wrapper.findAll(".label").find((e) => e.text() === "示例项目");
      expect(projLabel).toBeDefined();
      await projLabel!.trigger("click");
      // 成签链路（openProjectTab → activateTab 编排）是多拍宏任务：签元素先于激活完成渲染，
      // 直接等「激活态」出现，不凑拍
      const activeTab = await activeTabElement(wrapper);
      expect(activeTab.text()).toContain("示例项目");
    } finally {
      await cleanupOnlineLogin();
    }
  });

  it("主页在线区活跃工作区下项目卡片 → 点卡片直达成签激活并离开主页", async () => {
    await seedOnlineLogin();
    try {
      const wrapper = await mountApp(document.body);
      await gotoServerWorkspaces(wrapper);
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(true); // 工作区仍从主页展示项目
      // 回主页 → 服务器视图：活跃工作区下列出其项目卡片（online.projects，ProjectCard 复用）
      await wrapper.find('[data-testid="topbar-home"]').trigger("click");
      await flushPromises();
      await gotoServerWorkspaces(wrapper);
      const search=wrapper.get('[data-testid="home-online-search"]');
      await search.setValue("unknown-project");
      expect(wrapper.find('[data-testid="project-card-300"]').exists()).toBe(false);
      await vi.waitFor(()=>expect(wrapper.find('[data-testid=home-no-online-match]').exists()).toBe(true));
      await wrapper.get("[data-testid=home-clear-project-search]").trigger("click");
      await flushPromises();
      expect(document.activeElement).toBe(search.element);
      await search.setValue("示例");
      const card = wrapper.find('[data-testid="project-card-300"]');
      expect(card.exists()).toBe(true);
      // 点卡片：直连 tabs.openProjectTab（online 分支）→ 成签激活，视图随活跃签离开主页
      await card.trigger("click");
      const activeTab = await activeTabElement(wrapper);
      expect(activeTab.text()).toContain("示例项目");
      expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false);
      await wrapper.get('[data-testid=topbar-home]').trigger("click");
      await flushPromises();
      expect(wrapper.get<HTMLInputElement>('[data-testid=home-online-search]').element.value).toBe("示例");
      expect(wrapper.find('[data-testid=project-card-300] .card-badge').exists()).toBe(true);
      const online=wrapper.getComponent(TopBar).props("online");
      online.sessions["ws-online-1"]!.ownerId="different-account";
      await flushPromises();
      expect(wrapper.find("[data-testid=project-card-300]").exists()).toBe(false);
    } finally {
      await cleanupOnlineLogin();
    }
  });
});
