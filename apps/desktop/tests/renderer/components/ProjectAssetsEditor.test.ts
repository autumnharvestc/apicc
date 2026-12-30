// @vitest-environment jsdom
import { openSchema, applySchema } from "./schemaActions.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { shallowReactive } from "vue";
import type { ComponentAsset, ModelAsset } from "@apitern/core";
import ProjectAssetsPanel from "../../../src/renderer/src/components/ProjectAssetsPanel.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createProjectAssetDrafts, hasProjectAssetDrafts } from "../../../src/renderer/src/stores/assetDrafts.js";

enableAutoUnmount(afterEach);
const projectLocator = { workspaceId: crypto.randomUUID(), groupId: crypto.randomUUID(), projectId: crypto.randomUUID() };
function component(kind: ComponentAsset["kind"]): ComponentAsset {
  const common = { formatVersion: 1 as const, id: crypto.randomUUID(), name: `${kind}组件`, description: "资产说明" };
  if (kind === "parameter") return { ...common, kind, definition: { location: "query", name: "q", required: false, description: "参数说明", schema: { kind: "scalar", type: "string" } } };
  if (kind === "auth") return { ...common, kind, definition: { kind: "bearer", token: { id: "team-token", policy: "test-auto" } } };
  if (kind === "response") return { ...common, kind, definition: { status: "200", description: "成功", headers: {}, content: { "application/json": { examples: [] } } } };
  return { ...common, kind, definition: { name: "初始示例", value: { id: 1 } } };
}
function fixture() {
  // List replacement is reactive; saved contract trees stay plain, as in the
  // real asset store, without expanding Vue's recursive SchemaNode unwrap type.
  const models = shallowReactive<ModelAsset[]>([{ formatVersion: 1, id: crypto.randomUUID(), name: "模型一", description: "模型说明", schema: { kind: "scalar", type: "string" } }]);
  const components = shallowReactive((["parameter", "auth", "response", "example"] as const).map(component));
  const assets = shallowReactive({ projectLocator, models, components,
    createModel: vi.fn(), createComponent: vi.fn(),
    saveModel: vi.fn(async (_locator, value: ModelAsset) => { const saved = structuredClone(value); assets.models.splice(0, 1, saved); return saved; }),
    saveComponent: vi.fn(async (_locator, value: ComponentAsset) => { const saved = structuredClone(value); assets.components.splice(assets.components.findIndex(item => item.id === value.id), 1, saved); return saved; }),
    deleteAsset: vi.fn(async () => ({ deleted: false as const, references: [{ code: "asset-in-use" as const, ownerId: "调用接口", path: "request.query" }] })),
  });
  const drafts = createProjectAssetDrafts(), { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const wrapper = mount(ProjectAssetsPanel, { props: { direct: true, assets, drafts }, global: { plugins: [i18n] } });
  async function select(kind: ComponentAsset["kind"]) {
    await wrapper.get('[data-testid="asset-tab-components"]').trigger("click");
    const item = components.find(row => row.kind === kind)!;
    await wrapper.get(`[data-testid="asset-component-select-${kind}-${item.id}"]`).trigger("click"); await flushPromises(); return item;
  }
  return { wrapper, assets, drafts, select, i18n };
}

describe("共享资产可读编辑", () => {
  it('audit repair keeps a late delete refusal on its original asset rather than the newly selected model', async () => {
    const f = fixture(); await flushPromises();
    const second = { ...f.assets.models[0]!, id: crypto.randomUUID(), name: 'Second model' }; f.assets.models.push(second); await flushPromises();
    let finish!: (result: { deleted: false; references: Array<{ code: 'asset-in-use'; ownerId: string; path: string }> }) => void;
    f.assets.deleteAsset.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await f.wrapper.get('[data-testid="asset-model-toolbar"] [data-testid="asset-model-delete"]').trigger('click');
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
    expect(f.wrapper.get('[data-testid="asset-model-name"]').attributes("disabled")).toBeDefined();
    await f.wrapper.get(`[data-testid="asset-model-select-${second.id}"]`).trigger('click');
    expect(f.wrapper.get('[data-testid="asset-model-name"]').attributes("disabled")).toBeUndefined();
    finish({ deleted: false, references: [{ code: 'asset-in-use', ownerId: 'First model caller', path: '/schema' }] }); await flushPromises();
    expect(f.wrapper.find('[data-testid="asset-error"]').exists()).toBe(false);
    expect((f.wrapper.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe(second.name);
  });
  it.each(['model', 'component'] as const)('confirms %s deletion by name and preserves a cancelled draft', async kind => {
    const f = fixture(), root = new DOMWrapper(document.body);
    if (kind === 'component') await f.select('parameter');
    else await flushPromises();
    await f.wrapper.get(`[data-testid="asset-${kind}-name"]`).setValue("保留的修改");
    const menu = f.wrapper.find(`[data-testid="asset-${kind}-toolbar"] [data-testid="asset-${kind}-delete"]`);
    expect(menu.exists()).toBe(true);
    await menu.trigger('click');
    expect(root.get('[role="dialog"]').text()).toContain("保留的修改");
    expect(root.get('[data-testid="dialog-confirm"]').text().replaceAll(" ", "")).toContain("删除");
    await root.get('[data-testid="dialog-cancel"]').trigger("click");
    expect(f.assets.deleteAsset).not.toHaveBeenCalled();
    expect((f.wrapper.get(`[data-testid="asset-${kind}-name"]`).element as HTMLInputElement).value).toBe("保留的修改");
  });
  it("invalidates a row delete confirmation when the target changes or access becomes read-only", async () => {
    const f = fixture(), item = await f.select("parameter");
    const root = new DOMWrapper(document.body), row = f.wrapper.find(`[data-testid="asset-row-delete-${item.id}"]`);
    expect(row.exists()).toBe(true);
    await row.trigger("click");
    expect(root.get('[role="dialog"]').text()).toContain("parameter组件");
    await f.select("example");
    expect(root.find('[data-testid="dialog-confirm"]').exists()).toBe(false);
    await row.trigger("click");
    await f.wrapper.setProps({ readOnly: true });
    expect(root.find('[data-testid="dialog-confirm"]').exists()).toBe(false);
    expect(f.assets.deleteAsset).not.toHaveBeenCalled();
  });
  it("invalidates deletion if an unparsed field changes after the prompt", async () => {
    const f = fixture(), root = new DOMWrapper(document.body);
    await f.select("example");
    await f.wrapper.get('[data-testid="asset-component-delete"]').trigger("click");
    expect(root.find('[data-testid="dialog-confirm"]').exists()).toBe(true);
    await f.wrapper.get('[data-testid="component-example-value"]').setValue("{");
    expect(root.find('[data-testid="dialog-confirm"]').exists()).toBe(false);
    expect(f.assets.deleteAsset).not.toHaveBeenCalled();
  });
  it("protects authentication references, restores the saved binding and rejects changes while read-only", async () => {
    const f = fixture(), root = new DOMWrapper(document.body);
    await f.select("auth");
    const field = f.wrapper.get('[data-testid="component-auth-kind"]');
    expect(f.wrapper.get('[data-testid="component-auth-reference"]').element.closest("details")?.open).toBe(false);
    await field.setValue("basic");
    expect(root.get('[role="dialog"]').text()).toContain("引用");
    await root.get('[data-testid="dialog-cancel"]').trigger("click");
    expect((field.element as HTMLSelectElement).value).toBe("bearer");
    expect(hasProjectAssetDrafts(f.drafts)).toBe(false);
    await field.setValue("basic");
    await root.get('[data-testid="dialog-confirm"]').trigger("click");
    expect((field.element as HTMLSelectElement).value).toBe("basic");
    await field.setValue("bearer");
    await root.get('[data-testid="dialog-confirm"]').trigger("click");
    expect((f.wrapper.get('[data-testid="component-auth-reference"]').element as HTMLInputElement).value).toBe("team-token");
    expect(hasProjectAssetDrafts(f.drafts)).toBe(false);
    await field.setValue("apikey");
    await f.wrapper.setProps({ readOnly: true });
    expect(root.find('[data-testid="dialog-confirm"]').exists()).toBe(false);
    expect((field.element as HTMLSelectElement).value).toBe("bearer");
    expect(f.assets.saveComponent).not.toHaveBeenCalled();
  });

  it("separates component metadata and parameter fields in both languages", async () => {
    const f = fixture(); await f.select("parameter");
    const label = (id: string) => f.wrapper.get('[data-testid="' + id + '"]').element.closest("label")?.textContent;
    expect(label("asset-component-description")).toContain("组件说明");
    expect(label("component-parameter-description")).toContain("参数说明");
    await f.wrapper.get('[data-testid="asset-component-description"]').setValue("模型文档");
    await f.wrapper.get('[data-testid="component-parameter-description"]').setValue("协议文档");
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
    expect(f.assets.components[0]).toMatchObject({ description: "模型文档", definition: { description: "协议文档" } });
    f.i18n.global.locale.value = "en"; await flushPromises();
    expect(label("asset-component-description")).toContain("Component description");
    expect(label("component-parameter-description")).toContain("Parameter description");
  });

  it("filters names and component kinds without losing the selected draft, and clears an empty result", async () => {
    const f = fixture(); const item = await f.select("parameter");
    await f.wrapper.get('[data-testid="asset-component-name"]').setValue("Order ID");
    const page = f.wrapper.get('[data-testid="asset-component-page"]');
    expect(page.find('[data-testid="asset-component-search"]').exists()).toBe(true);
    await page.get('[data-testid="asset-component-search"]').setValue("order");
    expect(page.findAll(".asset-choice")).toHaveLength(1);
    expect(page.get(".asset-choice").text()).toContain("Order ID");
    await page.get('[data-testid="asset-component-filter"]').setValue("auth");
    expect(page.findAll(".asset-choice")).toHaveLength(0);
    await page.get('[data-testid="asset-clear-filter"]').trigger("click");
    expect(page.findAll(".asset-choice")).toHaveLength(4);
    expect(page.get('[aria-pressed="true"].asset-choice').attributes("data-testid")).toBe("asset-component-select-parameter-" + item.id);
    expect((page.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("Order ID");
    await f.wrapper.get('[data-testid="asset-toggle-list"]').trigger("click");
    expect(f.wrapper.get('[data-testid="asset-toggle-list"]').attributes("aria-expanded")).toBe("false");
    await f.wrapper.get('[data-testid="asset-toggle-list"]').trigger("click");
    expect(f.wrapper.get('[data-testid="asset-toggle-list"]').attributes("aria-expanded")).toBe("true");
  });

  it("follows model references and returns to the draft, filter, scroll and read-only state", async () => {
    const f = fixture(), item = await f.select("parameter"), model = f.assets.models[0]!;
    const raw = JSON.parse((f.wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value);
    raw.name = "引用参数"; raw.definition.schema = { kind: "modelRef", modelId: model.id };
    await f.wrapper.get('[data-testid="asset-component-definition"]').setValue(JSON.stringify(raw));
    expect(f.wrapper.find('[data-testid="asset-component-search"]').exists()).toBe(true);
    await f.wrapper.get('[data-testid="asset-component-search"]').setValue("引用");
    const list = f.wrapper.get('[data-testid="asset-component-page"] .asset-list').element;
    list.scrollTop = 85;
    await f.wrapper.get('[data-testid="asset-outgoing"]').trigger("click");
    const target = f.wrapper.get('[data-testid="asset-reference-' + model.id + '"]');
    expect(target.text()).toContain("模型一");
    await target.trigger("click"); await flushPromises();
    expect(f.wrapper.get('[data-testid="asset-tab-models"]').attributes("aria-selected")).toBe("true");
    await f.wrapper.setProps({ readOnly: true });
    await f.wrapper.get('[data-testid="asset-back"]').trigger("click"); await flushPromises();
    expect(f.drafts.selectedComponentKey).toBe("parameter:" + item.id);
    expect(f.drafts.activeSection).toBe("components");
    expect((f.wrapper.get('[data-testid="asset-component-search"]').element as HTMLInputElement).value).toBe("引用");
    expect((f.wrapper.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("引用参数");
    expect(list.scrollTop).toBe(85);
    expect(f.wrapper.get('[data-testid="asset-component-name"]').attributes("disabled")).toBeDefined();
    await f.wrapper.get('[data-testid="asset-forward"]').trigger("click"); await flushPromises();
    await f.wrapper.get('[data-testid="asset-usages"]').trigger("click"); await flushPromises();
    expect(f.wrapper.get('[data-testid="asset-reference-' + item.id + '"]').text()).toContain("引用参数");
    await f.wrapper.get('[data-testid="asset-reference-' + item.id + '"]').trigger("click");
    expect(f.drafts.activeSection).toBe("components");
  });

  it("shows named external references after a blocked delete and ignores missing or stale sources", async () => {
    const f = fixture(); await flushPromises();
    const key = "directory-api";
    await f.wrapper.setProps({ assetDirectory: [{ key, id: "调用接口", title: "订单 / 查订单", type: "api" }] });
    await f.wrapper.get('[data-testid="asset-model-delete"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click"); await flushPromises();
    expect(f.wrapper.get('[data-testid="asset-error"]').text()).toContain("仍被 1 处引用");
    const owner = f.wrapper.find('[data-testid="asset-reference-调用接口"]');
    expect(owner.exists()).toBe(true);
    expect(owner.text()).toContain("订单 / 查订单");
    expect(owner.text()).toContain("查询参数");
    await owner.trigger("click");
    expect(f.wrapper.emitted("locate-owner")).toEqual([[key]]);
    await f.wrapper.setProps({ assetDirectory: [] });
    expect(f.wrapper.get('[data-testid="asset-reference-调用接口"]').attributes("disabled")).toBeDefined();
  });

  it("模型与组件分开展示，保存位于编辑区顶栏且名称准确，原文默认折叠", async () => {
    const f = fixture(); await flushPromises();
    expect(f.wrapper.get('[data-testid="asset-tab-models"]').attributes("aria-selected")).toBe("true");
    expect(f.wrapper.get('[data-testid="asset-model-name"]').attributes("placeholder")).toBe("模型名称");
    expect(f.wrapper.get('[data-testid="asset-model-toolbar"] [data-testid="asset-model-save"]').text()).toBe("保存");
    await f.select("parameter");
    expect(f.wrapper.get('[data-testid="asset-component-name"]').attributes("placeholder")).toBe("组件名称");
    expect(f.wrapper.get('[data-testid="asset-component-toolbar"] [data-testid="asset-component-save"]').text()).toBe("保存");
    expect(f.wrapper.get('[data-testid="asset-component-raw"]').attributes("open")).toBeUndefined();
    expect(f.wrapper.get('[data-testid="component-parameter-name"]').element).toBeDefined();
  });

  it("删除响应组件最后一个非法示例后独立保存，保留头、结构、其他媒体和引用来源", async () => {
    const f = fixture(), body = new DOMWrapper(document.body);
    const response = f.assets.components.find(c => c.kind === "response")!;
    const example = f.assets.components.find(c => c.kind === "example")!;
    const before = structuredClone(example);
    const reference = { kind: "componentRef" as const, id: crypto.randomUUID(), componentId: example.id, expectedKind: "example" as const };
    response.definition.headers = { "X-Token-Policy": "ok" };
    response.definition.content["application/json"]!.schema = {kind:"scalar", type:"string"};
    response.definition.content["text/plain"] = {examples:[reference]};
    const original = structuredClone(response);
    await f.select("response");
    await f.wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
    await f.wrapper.get('[data-testid="response-example-add-0-application-json"]').trigger("click");
    await f.wrapper.get('[data-testid="response-example-0-0"]').setValue("{oops");
    expect(f.wrapper.get('[data-testid="response-example-error"]').text()).toBeTruthy();
    await f.wrapper.get('[data-testid="response-example-remove"]').trigger("click");
    await body.get('[data-testid="dialog-cancel"]').trigger("click");
    expect((f.wrapper.get('[data-testid="response-example-0-0"]').element as HTMLTextAreaElement).value).toBe("{oops");
    await f.wrapper.get('[data-testid="response-example-remove"]').trigger("click");
    await body.get('[data-testid="dialog-confirm"]').trigger("click");
    await f.wrapper.get('[data-testid="response-description-0"]').setValue("修改后的说明");
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
    expect(f.assets.saveComponent).toHaveBeenCalledOnce();
    expect(f.assets.saveComponent.mock.calls[0]![1]).toEqual({...original,definition:{...original.definition,description:"修改后的说明"}});
    expect(f.assets.components.find(c => c.id === example.id)).toEqual(before);
    expect(f.drafts.controlDrafts).toEqual({});
    expect(f.assets.deleteAsset).not.toHaveBeenCalled();
  });
  it.each(["parameter", "auth", "response", "example"] as const)("%s 表单真实修改definition并经既有saveComponent保存", async kind => {
    const f = fixture(); await f.select(kind);
    await f.wrapper.get('[data-testid="asset-component-name"]').setValue("修改后的组件");
    if (kind === "parameter") {
      await f.wrapper.get('[data-testid="component-parameter-location"]').setValue("header");
      await f.wrapper.get('[data-testid="component-parameter-name"]').setValue("X-Trace");
      await f.wrapper.get('[data-testid="component-parameter-required"]').setValue(true);
      await f.wrapper.get('[data-testid="component-definition-editor"] [data-testid="schema-kind"]').setValue("integer");
    }
    if (kind === "auth") {
      await f.wrapper.get('[data-testid="component-auth-kind"]').setValue("basic");
      await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
      await f.wrapper.get('[data-testid="component-auth-username"]').setValue("alice");
      await f.wrapper.get('[data-testid="component-auth-reference"]').setValue("team-password");
      await f.wrapper.get('[data-testid="component-auth-policy"]').setValue("restricted");
    }
    if (kind === "response") {
      expect(f.wrapper.get('[data-testid="component-definition-editor"]').find('[data-testid="response-add"]').exists()).toBe(false);
      await f.wrapper.get('[data-testid="response-status-0"]').setValue("503");
      await f.wrapper.get('[data-testid="response-description-0"]').setValue("维护中");
      await f.wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
      await f.wrapper.get('[data-testid="response-example-add-0-application-json"]').trigger("click");
      await f.wrapper.get('[data-testid="response-example-0-0"]').setValue('{"message":"retry"}');
    }
    if (kind === "example") {
      await f.wrapper.get('[data-testid="component-example-name"]').setValue("业务示例");
      await f.wrapper.get('[data-testid="component-example-value"]').setValue('{"petId":42}');
    }
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
    expect(f.assets.saveComponent).toHaveBeenCalledOnce();
    const saved = f.assets.saveComponent.mock.calls[0]![1]; expect(saved.name).toBe("修改后的组件");
    if (kind === "parameter") expect(saved.definition).toMatchObject({ location: "header", name: "X-Trace", required: true, schema: { type: "integer" } });
    if (kind === "auth") expect(saved.definition).toEqual({ kind: "basic", username: "alice", password: { id: "team-password", policy: "restricted" } });
    if (kind === "response") expect(saved.definition).toMatchObject({ status: "503", description: "维护中", content: { "application/json": { examples: [{ value: { message: "retry" } }] } } });
    if (kind === "example") expect(saved.definition).toEqual({ name: "业务示例", value: { petId: 42 } });
    expect(hasProjectAssetDrafts(f.drafts)).toBe(false);
  });

  it("高级原文无效时保留输入、阻止保存且可切回修正，再与表单连续编辑", async () => {
    const f = fixture(); const parameter = await f.select("parameter");
    await f.wrapper.get('[data-testid="asset-component-definition"]').setValue('{"unfinished');
    expect(f.wrapper.get('[data-testid="asset-component-validation"]').text()).toContain("原始定义无效");
    expect(f.wrapper.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
    expect(f.wrapper.get('[data-testid="asset-component-name"]').attributes("disabled")).toBeDefined();
    expect(hasProjectAssetDrafts(f.drafts)).toBe(true);
    await f.select("auth"); await f.select("parameter");
    expect((f.wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).toBe('{"unfinished');
    await f.wrapper.get('[data-testid="asset-component-definition"]').setValue(JSON.stringify({ ...parameter, name: "原文修正" }));
    expect(f.wrapper.get('[data-testid="asset-component-name"]').attributes("disabled")).toBeUndefined();
    await f.wrapper.get('[data-testid="asset-component-name"]').setValue("继续表单编辑");
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
    expect(f.assets.saveComponent.mock.calls[0]![1].name).toBe("继续表单编辑"); expect(hasProjectAssetDrafts(f.drafts)).toBe(false);
  });

  it.each(["parameter", "example"] as const)("%s 无效业务值/Schema草稿切组件保留，恢复合法后提交", async kind => {
    const f = fixture(); await f.select(kind);
    const selector = kind === "parameter" ? '[data-testid="component-definition-editor"] [data-testid="schema-enum"]' : '[data-testid="component-example-value"]';
    if (kind === "parameter") await openSchema(f.wrapper.get('[data-testid="component-definition-editor"]'));
    await f.wrapper.get(selector).setValue('["unfinished');
    expect(hasProjectAssetDrafts(f.drafts)).toBe(true); expect(f.wrapper.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); expect(f.assets.saveComponent).not.toHaveBeenCalled();
    await f.select("auth"); await f.select(kind);
    if (kind === "parameter") await openSchema(f.wrapper.get('[data-testid="component-definition-editor"]'));
    expect((f.wrapper.get(selector).element as HTMLTextAreaElement).value).toBe('["unfinished');
    await f.wrapper.get(selector).setValue('["fixed"]');
    if (kind === "parameter") await applySchema(f.wrapper);
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); await flushPromises();
    expect(f.assets.saveComponent).toHaveBeenCalledOnce(); expect(hasProjectAssetDrafts(f.drafts)).toBe(false);
  });

  it("响应状态中间值保持可编辑，格式错误直接说明原因", async () => {
    const f = fixture(); await f.select("response"); await f.wrapper.get('[data-testid="response-status-0"]').setValue("2");
    expect((f.wrapper.get('[data-testid="response-status-0"]').element as HTMLInputElement).value).toBe("2");
    expect(f.wrapper.get('[data-testid="response-status-0"]').attributes("disabled")).toBeUndefined();
    expect(f.wrapper.get('[data-testid="asset-component-validation"]').text()).toContain("三位状态码");
    expect(f.wrapper.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
    await f.wrapper.get('[data-testid="response-status-0"]').setValue("5XX");
    expect(f.wrapper.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeUndefined();
  });

  it("保存回执不覆盖在途继续编辑或无效原文，并保留已保存基线", async () => {
    const f = fixture(); const parameter = await f.select("parameter");
    let finish!: (value: ComponentAsset) => void;
    f.assets.saveComponent.mockImplementationOnce(async (_locator, value) => new Promise(resolve => { finish = resolve; }));
    await f.wrapper.get('[data-testid="asset-component-name"]').setValue("已提交名称");
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click");
    const submitted = f.assets.saveComponent.mock.calls[0]![1];
    await f.wrapper.get('[data-testid="asset-component-name"]').setValue("提交后继续编辑");
    await f.wrapper.get('[data-testid="asset-component-definition"]').setValue('{"pending edit');
    f.assets.components.splice(f.assets.components.findIndex(row => row.id === parameter.id), 1, submitted); finish(submitted); await flushPromises();
    expect((f.wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).toBe('{"pending edit');
    const draft = f.drafts.components.get(`parameter:${parameter.id}`)!;
    expect(JSON.parse(draft.baseline).name).toBe("已提交名称"); expect(draft.value!.name).toBe("提交后继续编辑"); expect(hasProjectAssetDrafts(f.drafts)).toBe(true);
    await f.wrapper.get('[data-testid="asset-component-use-saved"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-cancel"]').trigger("click");
    expect((f.wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).toBe('{"pending edit');
    await f.wrapper.get('[data-testid="asset-component-use-saved"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
    expect((f.wrapper.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("已提交名称"); expect(hasProjectAssetDrafts(f.drafts)).toBe(false);
  });

  it("组件定义只读，删除仍经引用保护且不会清除草稿", async () => {
    const f = fixture(); await f.select("parameter");
    await f.wrapper.get('[data-testid="asset-component-name"]').setValue("保留的修改");
    await f.wrapper.get('[data-testid="asset-component-delete"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click"); await flushPromises();
    expect(f.assets.deleteAsset).toHaveBeenCalledOnce(); expect(f.wrapper.get('[data-testid="asset-error"]').text()).toContain("仍被 1 处引用");
    expect((f.wrapper.get('[data-testid="asset-component-name"]').element as HTMLInputElement).value).toBe("保留的修改");
    await f.wrapper.setProps({ readOnly: true });
    expect(f.wrapper.get('[data-testid="asset-component-name"]').attributes("disabled")).toBeDefined();
    expect(f.wrapper.get('[data-testid="component-definition-editor"] fieldset').attributes("disabled")).toBeDefined();
    await f.wrapper.get('[data-testid="asset-component-save"]').trigger("click"); expect(f.assets.saveComponent).not.toHaveBeenCalled();
  });
});
