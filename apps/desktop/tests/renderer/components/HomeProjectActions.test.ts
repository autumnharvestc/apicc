// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { ref } from "vue";
import HomeView from "../../../src/renderer/src/components/HomeView.vue";
import TabProjectActions from "../../../src/renderer/src/components/TabProjectActions.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useTreeStore } from "../../../src/renderer/src/stores/tree.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { createTabsStore } from "../../../src/renderer/src/stores/tabs.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useWorkflowDesignStore } from "../../../src/renderer/src/stores/workflowDesign.js";
import { useImportWizardStore } from "../../../src/renderer/src/stores/importW.js";
import { createPluginsStore } from "../../../src/renderer/src/stores/plugins.js";
import type { WorkspaceOpenResult } from "../../../src/shared/types.js";

let snapshot: WorkspaceOpenResult;
let source: ReturnType<typeof createMemoryApi>;
beforeAll(async () => {
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) => ({
    matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) });
  source = createMemoryApi();
  source.seedWorkspace();
  snapshot = structuredClone(await source.wsOpen("/virtual-home-" + crypto.randomUUID()));
});
enableAutoUnmount(afterEach);
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

function control(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw Error("Missing control " + id);
  return new DOMWrapper(el);
}

async function fixture(api = createMemoryApi()) {
  localStorage.setItem("apicc.locale", "zh-CN");
  const { i18n } = createI18nInstance();
  const workspace = useWorkspaceStore(api);
  workspace.apply(structuredClone(snapshot));
  const group = workspace.tree!.children.find(row => row.kind === "group" && row.children.some(p => p.kind === "project"));
  if (group?.kind !== "group") throw Error("Missing fixture group");
  const project = group.children.find(p => p.kind === "project");
  if (project?.kind !== "project") throw Error("Missing fixture project");
  const tree = useTreeStore(api, workspace);
  const online = createOnlineStore({ api, storage: localStorage });
  const reportError = vi.fn();
  const impact = () => ({ drafts: [], running: false, saving: false });
  const wrapper = mount(HomeView, { attachTo: document.body, global: { plugins: [i18n], provide: { serverActivity: vi.fn() } }, props: {
    workspace, tree, online, api, reportError, projectImpact: impact, openProject: vi.fn(),
    openOnlineProject: vi.fn(), openOnlineWorkspace: vi.fn(),
    importW: useImportWizardStore(api, workspace), plugins: createPluginsStore({ api }),
  } });
  await flushPromises();
  const card = wrapper.get(`[data-testid="project-card-${project.id}"]`);
  async function edit() {
    await card.get("[data-testid=project-card-more]").trigger("click");
    await control("project-menu-rename").trigger("click");
    await control("dialog-input").setValue("  改名后  ");
  }
  const rename = vi.spyOn(api, "nodeRename");
  return { wrapper, workspace, online, tree, api, group, project, reportError, rename, edit, i18n, impact, card };
}

it("TOOL-14 closes a successful rename before reporting a failed refresh without inviting another write", async () => {
  const { wrapper, workspace, project, reportError, edit, rename } = await fixture(source);
  vi.spyOn(workspace, "refresh").mockRejectedValueOnce(Error("synthetic refresh failure"));
  await edit();
  await control("dialog-confirm").trigger("click");
  expect(rename).toHaveBeenCalledExactlyOnceWith({ kind: "project", locator: project.locator }, "改名后");
  await rename.mock.results[0]!.value;
  await flushPromises();
  expect(wrapper.emitted("project-renamed")).toEqual([[workspace.root, project.locator, "改名后"]]);
  expect(document.querySelector("[data-testid=dialog-confirm]")).toBeNull();
  expect(reportError).toHaveBeenCalledExactlyOnceWith("项目更改已保存，请重新打开目录以刷新。");
  expect(workspace.refresh).toHaveBeenCalledOnce();
  await workspace.refresh();
  expect(workspace.findProject(project.locator)?.label).toBe("改名后");
  expect(wrapper.get(".card-name").text()).toBe("改名后");
  expect(rename).toHaveBeenCalledOnce();
});

it.each(["revision", "name", "pending"] as const)("TOOL-14 refuses stale card confirmation on %s changes at the same locator", async kind => {
  const { wrapper, workspace, project, edit, rename } = await fixture();
  const refreshing = ref(false);
  vi.spyOn(workspace, "hasPendingDiskRefresh").mockImplementation(() => refreshing.value);
  await edit();
  if (kind === "revision") workspace.revision += "-updated";
  else if (kind === "name") project.label = "同号新项目";
  else refreshing.value = true;
  await flushPromises();
  expect(control("dialog-confirm").attributes("disabled")).toBeDefined();
  expect(document.body.textContent).toContain("工作区正在刷新或项目已变更");
  await control("dialog-input").trigger("keydown", { key: "Enter", keyCode: 13 });
  await control("dialog-cancel").trigger("click");
  expect(rename).not.toHaveBeenCalled();
  expect(wrapper.emitted("project-renamed")).toBeUndefined();
});

it("TOOL-17 names the workspace and group for the right-clicked local project before deletion", async () => {
  const { workspace, project, tree, online, i18n, impact, reportError, card, group, api } = await fixture();
  const context = () => ({ root: workspace.root, readOnly: false });
  const tabs = createTabsStore({ workspace, tree, online, storage: localStorage,
    editor: useEditorStore(api, context), workflowDesign: useWorkflowDesignStore(api, context) });
  await tabs.openProjectTab({ kind: "local", dir: workspace.root }, { locator: project.locator, name: project.label });
  const remove = vi.spyOn(api, "nodeDelete");
  vi.spyOn(api, "mockGet").mockResolvedValue({
    locator: project.locator, config: null, sourceProjectRevision: workspace.revision,
    status: "stopped", address: null, diagnostics: [], logs: [], simulated: true,
  });
  const actions = mount(TabProjectActions, { attachTo: document.body, global: { plugins: [i18n] },
    props: { workspace, tabs, api, impact, reportError } });
  const trigger = card.get(".card-name");
  trigger.element.addEventListener("contextmenu", event => actions.vm.show(tabs.tabs[0]!, event as MouseEvent), { once: true });
  await trigger.trigger("contextmenu");
  await control("tab-project-delete").trigger("click");
  await flushPromises();
  const text = control("dialog-confirm").element.closest(".ant-modal-content")!.textContent;
  expect(text).toContain(project.label);
  expect(text).toContain(workspace.tree!.label + " / " + group.label);
  await control("dialog-cancel").trigger("click");
  expect(remove).not.toHaveBeenCalled();
  expect(tabs.tabs).toHaveLength(1);
});
