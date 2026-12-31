// @vitest-environment jsdom
import { openSchema, applySchema, removeVariant } from "./schemaActions.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { computed } from "vue";
import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { ContractProjectSchema, ContractWorkspaceSchema } from "@apitern/core/schema";
import type { ContractProject } from "@apitern/core";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import ProjectAssetsPanel from "../../../src/renderer/src/components/ProjectAssetsPanel.vue";
import OnlineProjectAssets from "../../../src/renderer/src/components/online/OnlineProjectAssets.vue";
import ProjectTabs from "../../../src/renderer/src/components/ProjectTabs.vue";
import { createTabsStore } from "../../../src/renderer/src/stores/tabs.js";
import type { OnlineExecutionContext } from "../../../src/shared/online/execution.js";

const A: OnlineExecutionContext = { serverId: "https://team.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
const B: OnlineExecutionContext = { ...A, scope: { ...A.scope, projectId: "34" } };
const owner = (context: OnlineExecutionContext) => ({ baseUrl: "https://team.test", workspaceId: context.scope.workspaceId, projectId: context.scope.projectId, ownerId: context.ownerId });
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
});
afterEach(() => { vi.restoreAllMocks(); });

async function fixture(afterWrite?: () => Promise<void>) {
  const api = createMemoryApi(), online = createOnlineStore({ api, storage: sessionStorage });
  online.loggedIn = true;
  online.user = {id:A.ownerId,username:"editor",displayName:"Editor"};
  online.activeBaseUrl = "https://team.test"; online.activeWorkspaceId = "11";
  online.sessions["11"] = { workspace: { id: "11", name: "Workspace", myRole: "EDITOR" }, baseUrl: "https://team.test", ownerId: "7", projects: [{ id: "33", name: "A", myRole: "EDITOR" }, { id: "34", name: "B", myRole: "EDITOR" }], tree: null, buffers: {}, activeEditorPath: null };
  const projectA = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  projectA.models[0]!.schema = { kind: "scalar", type: "string" };
  const projectB = structuredClone(projectA); projectB.id = crypto.randomUUID(); projectB.name = "Project B"; projectB.models[0]!.name = "B model";
  const projects = new Map<string, ContractProject>([["33", projectA], ["34", projectB]]), versions = new Map([["33", 1], ["34", 1]]);
  const view = (context: OnlineExecutionContext) => ({ assets: { ...context.scope, format: "contract-files-v1" as const, contractProjectId: projects.get(context.scope.projectId)!.id, version: String(versions.get(context.scope.projectId)), manifestHash: "a".repeat(64), files: [] }, project: structuredClone(projects.get(context.scope.projectId)!), problems: [] });
  vi.spyOn(api, "onlineExecution").mockImplementation(async input => {
    if (input.operation === "saveProject") { projects.set(input.context.scope.projectId, ContractProjectSchema.parse(input.project)); versions.set(input.context.scope.projectId, versions.get(input.context.scope.projectId)! + 1); await afterWrite?.(); }
    if (input.operation === "list") return [];
    return view(input.context);
  });
  online.execution.activate(A); online.execution.setVisible(true); online.execution.acceptDirectoryView(A, view(A));
  const adapter = createOnlineProjectAdapter(online.execution, api, () => false, () => true);
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  let wrapper: VueWrapper | undefined;
  async function show(context = A) {
    wrapper?.unmount();
    online.execution.activate(context); online.execution.acceptDirectoryView(context, view(context));
    await adapter.assets.load(adapter.locator()); await flushPromises();
    wrapper = mount(ProjectAssetsPanel, { props: { direct: true, assets: adapter.assets, api: adapter.bridge, drafts: adapter.assetDrafts, credentialContextKey: JSON.stringify(context) }, global: { plugins: [i18n] } });
    await flushPromises(); return wrapper;
  }
  await adapter.assets.load(adapter.locator());
  return { online, adapter, i18n, show, projects, versions, clean: () => { wrapper?.unmount(); adapter.stop(); online.execution.setVisible(false); } };
}

describe("online project asset draft lifetime", () => {
  it("retains component form and invalid Schema drafts across project remounts under the existing owner", async () => {
    const f = await fixture();
    try {
      const panel = await f.show(), parameter = f.projects.get("33")!.components.find(item => item.kind === "parameter")!;
      await panel.get('[data-testid="asset-tab-components"]').trigger("click");
      await panel.get(`[data-testid="asset-component-select-parameter-${parameter.id}"]`).trigger("click");
      await panel.get('[data-testid="asset-component-name"]').setValue("A component form draft");
      await openSchema(panel.get('[data-testid="component-definition-editor"]'));
      await panel.get('[data-testid="component-definition-editor"] [data-testid="schema-enum"]').setValue('["unfinished component');
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      await f.show(B); expect(f.adapter.hasDrafts(owner(B))).toBe(false);
      const restored = await f.show(A);
      expect(restored.get('[data-testid="asset-tab-components"]').attributes("aria-selected")).toBe("true");
      expect((restored.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("A component form draft");
      await openSchema(restored.get('[data-testid="component-definition-editor"]'));
      expect((restored.get('[data-testid="component-definition-editor"] [data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe('["unfinished component');
      expect(restored.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
      (restored.vm as unknown as { discardDrafts(): void }).discardDrafts(); await flushPromises();
      expect(f.adapter.hasDrafts(owner(A))).toBe(false);
      expect((restored.get('[data-testid="component-definition-editor"] [data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe("");
    } finally { f.clean(); }
  });

  it.each(["enum", "default", "examples"] as const)("retains invalid Schema %s text across project switches and blocks saving the stale parsed model", async field => {
    const f = await fixture();
    try {
      const panel = await f.show(), raw = field === "default" ? '{"unfinished"' : '["unfinished';
      const writes = vi.spyOn(f.adapter.assets, "saveModel");
      await openSchema(panel);
      await panel.get(`[data-testid="schema-${field}"]`).setValue(raw);
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      expect(panel.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeDefined();
      await panel.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises(); expect(writes).not.toHaveBeenCalled();
      await f.show(B); expect(f.adapter.hasDrafts(owner(B))).toBe(false);
      const restored = await f.show(A);
      await openSchema(restored);
      expect((restored.get(`[data-testid="schema-${field}"]`).element as HTMLTextAreaElement).value).toBe(raw);
      expect(restored.get(`[data-testid="schema-${field}"]`).attributes("aria-invalid")).toBe("true");
      expect(restored.get(`[data-testid="schema-annotation-error-${field}"]`).text()).toBe("JSON 格式无效。");
      await restored.get(`[data-testid="schema-${field}"]`).setValue(field === "default" ? "null" : '["restored"]');
      await applySchema(restored);
      expect(restored.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeUndefined();
      await restored.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises();
      expect(writes).toHaveBeenCalledOnce(); expect(f.adapter.hasDrafts(owner(A))).toBe(false);
      expect(f.projects.get("33")!.models[0]!.schema[field]).toEqual(field === "default" ? null : ["restored"]);
    } finally { f.clean(); }
  });

  it("discarding invalid Schema text clears its dirty state and restores the saved annotation", async () => {
    const f = await fixture();
    try {
      const panel = await f.show(); await openSchema(panel);
      await panel.get('[data-testid="schema-enum"]').setValue('["unfinished');
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      (panel.vm as unknown as { discardDrafts(): void }).discardDrafts(); await flushPromises();
      expect((panel.get('[data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe("");
      expect(panel.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeUndefined();
      expect(f.adapter.hasDrafts(owner(A))).toBe(false);
    } finally { f.clean(); }
  });

  it("keeps unfinished annotation text scoped to its model while another model can save", async () => {
    const f = await fixture();
    try {
      const first = f.projects.get("33")!.models[0]!;
      const second = await f.adapter.bridge.modelCreate(f.adapter.locator(), { name: "Second model", description: "", schema: structuredClone(first.schema) });
      const panel = await f.show(); await openSchema(panel);
      await panel.get('[data-testid="schema-enum"]').setValue('["unfinished');
      await panel.get(`[data-testid="asset-model-select-${second.id}"]`).trigger("click");
      await openSchema(panel);
      expect((panel.get('[data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe("");
      expect(panel.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeUndefined();
      await panel.get('[data-testid="schema-enum"]').setValue('["second"]');
      await applySchema(panel);
      await panel.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises();
      expect(f.projects.get("33")!.models.find(model => model.id === second.id)!.schema.enum).toEqual(["second"]);
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      await panel.get(`[data-testid="asset-model-select-${first.id}"]`).trigger("click");
      await openSchema(panel);
      expect((panel.get('[data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe('["unfinished');
      expect(panel.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeDefined();
    } finally { f.clean(); }
  });

  it("moves nested raw annotations with a removed composition branch and clears them when that schema subtree is replaced", async () => {
    const f = await fixture();
    try {
      const panel = await f.show(); await panel.get('[data-testid="schema-kind"]').setValue("allOf");
      await panel.get('[data-testid="schema-variant-add"]').trigger("click");
      await openSchema(panel, "$<allOf 2>");
      await panel.get('[data-testid="schema-enum"]').setValue('["second unfinished');
      expect(panel.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeDefined();
      await panel.get('[data-testid="schema-back"]').trigger("click");
      await removeVariant(panel, "$<allOf 1>");
      await openSchema(panel, "$<allOf 1>");
      expect((panel.get('[data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe('["second unfinished');
      expect(Object.keys(f.adapter.assetDrafts.controlDrafts)).toEqual([`model.${f.projects.get("33")!.models[0]!.id}.schema.variants.0.enum`]);
      await panel.get('[data-testid="schema-back"]').trigger("click");
      await panel.get('[data-testid="schema-kind"]').setValue("string");
      await panel.get('[data-testid="schema-confirm"]').trigger("click");
      expect(Object.keys(f.adapter.assetDrafts.controlDrafts)).toHaveLength(0);
      expect(panel.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeUndefined();
      await panel.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises(); expect(f.adapter.hasDrafts(owner(A))).toBe(false);
    } finally { f.clean(); }
  });

  it("retains model and component edits across project switches and reports drafts for the correct project tab", async () => {
    const f = await fixture();
    try {
      const panel = await f.show();
      await panel.get('[data-testid="asset-model-name"]').setValue("A unsaved model");
      const component = JSON.parse((panel.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value); component.name = "A unsaved component";
      await panel.get('[data-testid="asset-component-definition"]').setValue(JSON.stringify(component, null, 2));
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      const other = await f.show(B); expect((other.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("B model");
      expect(f.adapter.hasDrafts(owner(B))).toBe(false); expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      const restored = await f.show(A);
      expect((restored.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("A unsaved model");
      expect(JSON.parse((restored.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).name).toBe("A unsaved component");
    } finally { f.clean(); }
  });

  it("tracks Schema edits reactively, clears saved baselines and evicts only a closed project", async () => {
    const f = await fixture();
    try {
      const panel = await f.show(), dirty = computed(() => f.adapter.hasDrafts(owner(A)));
      expect(dirty.value).toBe(false);
      await panel.get('[data-testid="schema-kind"]').setValue("object");
      await panel.get('[data-testid="schema-add-child"]').trigger("click");
      await panel.get('[data-testid="schema-property-name"]').setValue("orderId"); await panel.get('[data-testid="schema-property-add"]').trigger("click");
      expect(dirty.value).toBe(true); expect(panel.text()).toContain("orderId");
      await panel.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises(); expect(dirty.value).toBe(false);
      expect(f.projects.get("33")!.models[0]!.schema).toMatchObject({ kind: "object", properties: { orderId: { kind: "scalar" } } });
      await panel.get('[data-testid="asset-model-name"]').setValue("Discard A on close");
      const other = await f.show(B); await other.get('[data-testid="asset-model-name"]').setValue("Keep B");
      await f.adapter.evictTab(owner(A)); expect(f.adapter.hasDrafts(owner(A))).toBe(false); expect(f.adapter.hasDrafts(owner(B))).toBe(true);
      const restored = await f.show(A); expect((restored.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).not.toBe("Discard A on close");
    } finally { f.clean(); }
  });

  it("closing the online asset dialog keeps all drafts without a testing discard prompt", async () => {
    const f = await fixture();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const panel = mount(OnlineProjectAssets, { attachTo: document.body, props: { online: f.online, adapter: f.adapter, localProjects: [], assetsOpen: true }, global: { plugins: [f.i18n] } });
    try {
      await flushPromises();
      const mask=document.querySelector(".ant-modal-wrap:has([data-testid=asset-model-name])");
      if(!mask)throw Error("Asset dialog not mounted");
      await new DOMWrapper(mask).trigger("click");await flushPromises();
      expect(panel.emitted("close-assets")).toBeUndefined();
      const input = () => new DOMWrapper(document.body).get('[data-testid="asset-model-name"]');
      await input().setValue("保留的模型");
      const root = new DOMWrapper(document.body);
      await root.get('[data-testid="asset-tab-components"]').trigger("click");
      expect(root.get('[data-testid="asset-component-add"]').attributes("disabled")).toBeUndefined();
      await root.get('[data-testid="asset-component-kind"]').setValue("example");
      await root.get('[data-testid="asset-component-add"]').trigger("click");
      await root.get('[data-testid="asset-component-name"]').setValue("未存的示例");
      await root.get('[data-testid="component-example-value"]').setValue('{"unfinished');
      const modal = Array.from(document.body.querySelectorAll('.ant-modal')).find(item => item.querySelector('[data-testid="asset-model-name"]'))!;
      await new DOMWrapper(modal).get('.ant-modal-close').trigger("click"); await flushPromises();
      expect(confirm).not.toHaveBeenCalled();
      expect(panel.emitted("close-assets")).toHaveLength(1);
      await panel.setProps({ assetsOpen: false }); await panel.setProps({ assetsOpen: true }); await flushPromises();
      expect(root.get('[data-testid="asset-tab-components"]').attributes("aria-selected")).toBe("true");
      expect((root.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("未存的示例");
      expect((root.get('[data-testid="component-example-value"]').element as HTMLTextAreaElement).value).toBe('{"unfinished');
      expect(root.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
      expect((input().element as HTMLInputElement).value).toBe("保留的模型");
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
    } finally { panel.unmount(); f.clean(); }
  });

  it("keeps same-name creations distinct, then writes only the selected draft once", async () => {
    const f = await fixture();
    try {
      const panel = await f.show(), drafts = f.adapter.assetDrafts;
      const before = f.projects.get("33")!.models.length;
      await panel.get('[data-testid="asset-model-add"]').trigger("click"); await flushPromises();
      const first = drafts.selectedModelId;
      await panel.get('[data-testid="asset-model-add"]').trigger("click"); await flushPromises();
      const second = drafts.selectedModelId;
      expect(first).not.toBe(second);
      expect(f.versions.get("33")).toBe(1);
      expect(f.adapter.assets.models).toHaveLength(before);
      await panel.get('[data-testid="asset-model-name"]').setValue("订单");
      expect(panel.get('[data-testid="asset-model-select-' + second + '"]').text()).toContain("订单");
      await panel.get('[data-testid="asset-model-select-' + first + '"]').trigger("click");
      await panel.get('[data-testid="asset-model-name"]').setValue("订单");
      const dialog = new DOMWrapper(document.body);
      await panel.get('[data-testid="asset-model-discard"]').trigger("click");
      expect(dialog.get('[role="dialog"]').text()).toContain(first.slice(0,8));
      expect(dialog.get('[role="dialog"]').text()).not.toContain(second.slice(0,8));
      await dialog.get('[data-testid="dialog-cancel"]').trigger("click");
      expect(drafts.models.get(first)?.value.name).toBe("订单");
      expect(drafts.models.get(second)?.value.name).toBe("订单");
      await panel.get('[data-testid="asset-model-name"]').setValue("第二次改名");
      await panel.get('[data-testid="asset-model-discard"]').trigger("click");
      await dialog.get('[data-testid="dialog-confirm"]').trigger("click");
      expect(panel.find('[data-testid="asset-model-select-' + first + '"]').exists()).toBe(false);
      expect(f.versions.get("33")).toBe(1);
      const other = await f.show(B);
      expect(other.find('[data-testid="asset-model-select-' + second + '"]').exists()).toBe(false);
      const restored = await f.show(A);
      expect((restored.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("订单");
      const save = restored.get('[data-testid="asset-model-save"]');
      await Promise.all([save.trigger("click"), save.trigger("click")]); await flushPromises();
      expect(f.versions.get("33")).toBe(2);
      expect(f.projects.get("33")!.models).toHaveLength(before + 1);
      expect(f.projects.get("33")!.models.at(-1)).toMatchObject({ id: drafts.selectedModelId, name: "订单" });
      expect(f.adapter.hasDrafts(owner(A))).toBe(false);
    } finally { f.clean(); }
  });

  it("discards only one persisted component and its invalid fields after confirmation", async () => {
    const f = await fixture(), root = new DOMWrapper(document.body);
    try {
      const panel = await f.show();
      await panel.get('[data-testid="asset-model-name"]').setValue("保留的模型");
      await panel.get('[data-testid="asset-tab-components"]').trigger("click");
      await panel.get('[data-testid="asset-component-kind"]').setValue("example");
      await panel.get('[data-testid="asset-component-add"]').trigger("click"); await flushPromises();
      await panel.get('[data-testid="asset-component-name"]').setValue("订单示例");
      await panel.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
      await panel.get('[data-testid="component-example-value"]').setValue('{');
      await panel.get('[data-testid="asset-component-name"]').setValue("临时名称");
      const discard = panel.find('[data-testid="asset-component-toolbar"] [data-testid="asset-component-discard"]');
      expect(discard.exists()).toBe(true);
      await discard.trigger("click");
      expect(root.get('[role="dialog"]').text()).toContain("临时名称");
      await root.get('[data-testid="dialog-cancel"]').trigger("click");
      expect((panel.get('[data-testid="component-example-value"]').element as HTMLTextAreaElement).value).toBe('{');
      await discard.trigger("click");
      await root.get('[data-testid="dialog-confirm"]').trigger("click");
      expect((panel.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("订单示例");
      expect(panel.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeUndefined();
      expect((panel.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("保留的模型");
      expect(f.versions.get("33")).toBe(2);
      expect(f.adapter.hasDrafts(owner(A))).toBe(true);
    } finally { f.clean(); }
  });

  it("deletes only the middle asset via the row menu and selects the next one", async () => {
    const f = await fixture();
    try {
      const input = (name: string) => ({ name, description: "", schema: { kind: "scalar" as const, type: "string" as const } });
      const target = await f.adapter.bridge.modelCreate(f.adapter.locator(), input("删除此模型"));
      const next = await f.adapter.bridge.modelCreate(f.adapter.locator(), input("下一个模型"));
      const panel = await f.show();
      await panel.get('[data-testid="asset-model-name"]').setValue("保留首项");
      await panel.get(`[data-testid="asset-row-delete-${target.id}"]`).trigger("click");
      await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click"); await flushPromises();
      expect(f.versions.get("33")).toBe(4);
      expect(f.projects.get("33")!.models.some(item => item.id === target.id)).toBe(false);
      expect(f.adapter.assetDrafts.selectedModelId).toBe(next.id);
      expect((panel.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("下一个模型");
      expect(panel.text()).toContain("保留首项");
    } finally { f.clean(); }
  });

  it("retains a new model while a component draft references it, and refuses to publish a temporary ID", async () => {
    const f = await fixture();
    try {
      const panel = await f.show();
      await panel.get('[data-testid="asset-model-add"]').trigger("click");
      const modelId = f.adapter.assetDrafts.selectedModelId;
      await panel.get('[data-testid="asset-tab-components"]').trigger("click");
      await panel.get('[data-testid="asset-component-add"]').trigger("click");
      const field = panel.get('[data-testid="asset-component-definition"]');
      const raw = JSON.parse((field.element as HTMLTextAreaElement).value);
      raw.name = "引用草稿"; raw.definition.schema = { kind: "modelRef", modelId };
      await field.setValue(JSON.stringify(raw));
      await panel.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
      expect(f.versions.get("33")).toBe(1);
      await panel.get('[data-testid="asset-tab-models"]').trigger("click");
      await panel.get('[data-testid="asset-model-discard"]').trigger("click");
      expect(panel.get('[data-testid="asset-error"]').text()).toContain("引用草稿");
      expect(panel.find(`[data-testid="asset-model-select-${modelId}"]`).exists()).toBe(true);
      await panel.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises();
      expect(f.versions.get("33")).toBe(1);
      await panel.get('[data-testid="asset-tab-components"]').trigger("click");
      await panel.get('[data-testid="asset-component-discard"]').trigger("click");
      await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
      await panel.get('[data-testid="asset-tab-models"]').trigger("click");
      await panel.get('[data-testid="asset-model-discard"]').trigger("click");
      await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
      expect(f.adapter.hasDrafts(owner(A))).toBe(false);
      expect(f.versions.get("33")).toBe(1);
    } finally { f.clean(); }
  });

  it.each(["model", "component"] as const)("recognizes a committed %s after switching projects before the create reply", async kind => {
    let resume!: () => void;
    const f = await fixture(() => new Promise<void>(resolve => { resume = resolve; }));
    try {
      const panel = await f.show();
      await panel.get(`[data-testid="asset-tab-${kind}s"]`).trigger("click");
      await panel.get(`[data-testid="asset-${kind}-add"]`).trigger("click");
      await panel.get(`[data-testid="asset-${kind}-name"]`).setValue("回执待定");
      const drafts = f.adapter.assetDrafts;
      const selected = kind === "model" ? drafts.selectedModelId : drafts.selectedComponentKey.split(":")[1];
      await panel.get(`[data-testid="asset-${kind}-save"]`).trigger("click"); await flushPromises();
      expect(f.versions.get("33")).toBe(2);
      await f.show(B);
      expect(drafts.pending.size).toBe(1);
      const committed = kind === "model" ? f.projects.get("33")!.models : f.projects.get("33")!.components;
      expect(committed.find(row => row.name === "回执待定")?.id).toBe(selected);
      expect(f.adapter.assetSaving(owner(A))).toBe(true);
      expect(f.adapter.assetSaving(owner(B))).toBe(false);
      resume(); await flushPromises();
      expect(f.adapter.assetSaving(owner(A))).toBe(false);
      const restored = await f.show(A);
      expect(f.adapter.hasDrafts(owner(A))).toBe(false);
      expect(restored.findAll(".asset-choice").filter(row => row.text().includes("回执待定"))).toHaveLength(1);
      expect(restored.find(`[data-testid="asset-${kind}-discard"]`).exists()).toBe(false);
      expect(f.versions.get("33")).toBe(2);
    } finally { resume?.(); f.clean(); }
  });

  it("closing a project tab asks the existing dirty confirmation and evicts asset drafts only after confirmation", async () => {
    const f = await fixture();
    const tabs = createTabsStore({ workspace: f.adapter.workspace, tree: { select() {} }, online: f.online, storage: sessionStorage,
      onlineDirectoryHasDraft: tab => f.adapter.hasDrafts({ ...tab.workspaceRef, projectId: tab.projectId, ownerId: A.ownerId }),
      evictProjectSessions: tab => "projectId" in tab ? f.adapter.evictTab({ ...tab.workspaceRef, projectId: tab.projectId, ownerId: A.ownerId }) : undefined,
    });
    tabs.tabs = [{ tabId: "online-assets", projectName: "A", projectId: "33", workspaceRef: { kind: "online", workspaceId: "11", name: "Workspace", baseUrl: "https://team.test", ownerId: A.ownerId } }];
    tabs.selectedPage = { kind: "project", tabId: "online-assets" };
    const tabView = mount(ProjectTabs, { attachTo: document.body, props: { tabs }, global: { plugins: [f.i18n] } });
    try {
      const panel = await f.show(); await panel.get('[data-testid="asset-model-name"]').setValue("Unsaved at close");
      expect(tabs.projectHasDrafts("online-assets")).toBe(true);
      await tabView.get('[data-testid="tab-close-0"]').trigger("click"); await flushPromises();
      expect(tabs.tabs).toHaveLength(1); expect(f.adapter.hasDrafts(owner(A))).toBe(true);
      await new DOMWrapper(document.body).get('[data-testid="dialog-cancel"]').trigger("click"); await flushPromises(); expect(tabs.tabs).toHaveLength(1);
      await tabView.get('[data-testid="tab-close-0"]').trigger("click"); await flushPromises();
      await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click"); await flushPromises();
      expect(tabs.tabs).toHaveLength(0); expect(f.adapter.hasDrafts(owner(A))).toBe(false);
    } finally { tabView.unmount(); f.clean(); }
  });
});
