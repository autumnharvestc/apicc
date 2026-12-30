// @vitest-environment jsdom
// 注：渲染层组件测试用文件级 pragma 指定 jsdom 环境；store 按组合根约定一次性装配后
// 经 props 注入被测组件（组件内部禁止重复调用工厂）。antd message 传送门渲染于
// document.body，导出成功文案用 body 级文本断言。
import { openSchema, applySchema, removeVariant } from "./schemaActions.js";
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { DOMWrapper, mount, flushPromises, enableAutoUnmount } from "@vue/test-utils";
import { Input as AInput } from "ant-design-vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import type { ApiLocator } from "../../../src/shared/locations.js";
import type { ComponentAsset, ModelAsset } from "@apitern/core";
import { adoptContractRows, planContractTests } from "@apitern/core/schema";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useDesignStore } from "../../../src/renderer/src/stores/design.js";
import DesignPanel from "../../../src/renderer/src/components/DesignPanel.vue";

beforeAll(() => {
  // jsdom 未实现 matchMedia；antd 组件（响应式断点）挂载时需要。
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

/** 显式装配辅助（组合根约定的测试形态）：editor 加载接口后创建 design store 注入组件。 */
async function mountDesignPanel(
  props: Record<string, unknown> = {},
  prepareAssets?: (api: ReturnType<typeof createMemoryApi>, locator: ApiLocator) => Promise<{ models: ModelAsset[]; components: ComponentAsset[] }>,
) {
  const api = createMemoryApi();
  api.seedWorkspace();
  const workspace = useWorkspaceStore(api);
  await workspace.open(await api.wsPickDirectory());
  const group = workspace.tree!.children.find((node) => node.kind === "group" && node.children.some((child) =>
    child.kind === "project" && child.children.some((item) => item.kind === "collection" && item.children.some((apiItem) => apiItem.kind === "api"))));
  if (!group || group.kind !== "group") throw new Error("Memory workspace is missing the seeded project group");
  const project = group.children.find((node) => node.kind === "project" && node.children.some((item) => item.kind === "collection" && item.children.some((apiItem) => apiItem.kind === "api")));
  if (!project || project.kind !== "project") throw new Error("Memory group is missing the seeded project");
  const collection = project.children.find((node) => node.kind === "collection");
  if (!collection || collection.kind !== "collection") throw new Error("Memory project is missing the seeded collection");
  const apiNode = collection.children.find((node) => node.kind === "api");
  if (!apiNode || apiNode.kind !== "api") throw new Error("Memory collection is missing the seeded API");
  const assets = await prepareAssets?.(api, apiNode.locator);
  const editor = useEditorStore(api, () => ({ root: workspace.root, readOnly: workspace.readOnly }));
  await editor.load(apiNode.locator);
  const design = useDesignStore(api, editor);
  const { i18n } = createI18nInstance();
  const wrapper = mount(DesignPanel, {
    props: { editor, design, workspace, ...(assets ? { assets } : {}), ...props },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  return { wrapper, api, editor, design, i18n };
}

async function clickTeleported(testId: string): Promise<void> {
  const element = document.body.querySelector(`[data-testid="${testId}"]`);
  if (!(element instanceof HTMLElement)) throw new Error(`Expected teleported ${testId} button`);
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await flushPromises();
}

describe("DesignPanel", () => {
  it("reviews a saved generated input before direct editing, cancels with zero writes and applies exactly one replacement", async () => {
    const { wrapper, editor, api, design } = await mountDesignPanel({}, async (api, locator) => {
      const saved = await api.apiGet(locator);
      const request = saved.api.contract.request;
      if (request.protocol !== "http") throw Error("HTTP expected");
      request.method = "POST";
      request.body = { kind: "json", content: '{"quantity":4}', schema: { kind: "object", required: ["quantity"],
        properties: { quantity: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: true } };
      const row = planContractTests(saved.api).rows.find(item => item.field === "body.quantity" && item.input === 100)!;
      saved.api.cases.push(...adoptContractRows([{ ...row, name: "Old limit" }], () => crypto.randomUUID()));
      await api.apiSave(locator, saved.api, saved.sourceApiRevision);
      return { models: [], components: [] };
    });
    const before = (await api.apiGet(editor.locator!)).api, write = vi.spyOn(api, "apiSave");
    const request = editor.api!.contract.request;
    if (request.protocol !== "http" || request.body.kind !== "json" || request.body.schema?.kind !== "object") throw Error("JSON expected");
    request.body.schema.properties.quantity!.maximum = 50;
    const open = async () => { await wrapper.get('[data-testid="design-save"]').trigger("click"); await flushPromises(); };
    const dialog = () => new DOMWrapper(document.body).get('[data-testid="contract-impact"]');
    await open();
    expect(dialog().text()).toContain("Old limit");
    expect(dialog().text()).toContain("100 → 50");
    expect(dialog().text()).toContain("相邻越界值 51");
    await clickTeleported("impact-cancel");
    expect(write).not.toHaveBeenCalled();
    expect((await api.apiGet(editor.locator!)).api).toEqual(before);
    await open();
    await dialog().get('input[data-suggestion="50"]').setValue(true);
    request.body.schema.properties.quantity!.maximum = 49;
    await flushPromises();
    expect(write).not.toHaveBeenCalled();
    request.body.schema.properties.quantity!.maximum = 50;
    await open();
    await dialog().get('input[data-suggestion="50"]').setValue(true);
    document.querySelector<HTMLButtonElement>('[data-testid="impact-confirm"]')!.click();
    design.setContent("确认后继续编辑");
    await flushPromises();
    expect(write).not.toHaveBeenCalled();
    expect((await api.apiGet(editor.locator!)).api).toEqual(before);
    await open();
    await dialog().get('input[data-suggestion="51"]').setValue(true);
    await clickTeleported("impact-confirm");
    expect(write).toHaveBeenCalledOnce();
    await write.mock.results[0]!.value;
    await flushPromises();
    const after = (await api.apiGet(editor.locator!)).api;
    expect(after.documentation).toBe("确认后继续编辑");
    expect(after.cases.slice(0, -1)).toEqual(before.cases.slice(0, -1));
    expect(after.cases.at(-1)).toMatchObject({ id: before.cases.at(-1)!.id,
      requestOverride: { body: { content: '{"quantity":51}' } } });
    expect(editor.api).toEqual(after);
    expect(editor.dirty || design.dirty).toBe(false);
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(true);
  });
  it("exports the current local draft without saving its content or publishing a copy", async () => {
    const { wrapper, api, design, editor }=await mountDesignPanel();
    design.setContent('only-in-local-draft');
    await wrapper.get('[data-testid="design-export"]').trigger("click"); await flushPromises();
    await clickTeleported('design-export-draft');
    await vi.waitFor(()=>expect(api.designExportCalls).toHaveLength(1));
    expect(api.designExportCalls[0]?.content).toContain('only-in-local-draft');
    expect((await api.apiGet(editor.locator!)).api.documentation).not.toContain('only-in-local-draft');
    expect(design.dirty).toBe(true);
  });
  it("在设计页选择二进制和分段文件，取消时保留原文件", async () => {
    const debugPickFile = vi.fn().mockResolvedValueOnce({ path: "docs/a.txt", name: "a.txt", size: 3 }).mockResolvedValueOnce(null);
    const { wrapper } = await mountDesignPanel({ api: { debugPickFile } });
    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await wrapper.get('[data-testid="design-body-kind"]').setValue("binary");
    for (let i = 0; i < 2; i++) {
      await wrapper.get('[data-testid="body-binary-pick"]').trigger("click");
      await flushPromises();
      expect(wrapper.get('[data-testid="body-binary-path"]').element).toHaveProperty("value", "docs/a.txt");
    }
    await wrapper.get('[data-testid="design-body-kind"]').setValue("multipart");
    await wrapper.get('[data-testid="design-body-add-entry"]').trigger("click");
    await wrapper.get('[data-testid="design-body-entry-kind-0"]').setValue("file");
    expect(wrapper.get('[data-testid="design-body-entry-pick-0"]').attributes("disabled")).toBeUndefined();
    expect(debugPickFile).toHaveBeenCalledTimes(2);
  });

  it('captures the current UI language for every native export request', async () => {
    const {wrapper,api,i18n}=await mountDesignPanel();
    const received:unknown[]=[];
    api.designExport=async input=>{received.push(input);return '';};
    for(const language of ['zh-CN','en'] as const){
      i18n.global.locale.value=language;
      await wrapper.get('[data-testid="design-export"]').trigger('click');await flushPromises();
      await clickTeleported('design-export-saved');
      expect(received.at(-1)).toMatchObject({locale:language,format:'markdown',scope:{kind:'project'}});
    }
  });
  it("未加载接口时渲染空态", async () => {
    const api = createMemoryApi();
    const workspace = useWorkspaceStore(api);
    const editor = useEditorStore(api, () => ({ root: "", readOnly: false }));
    const design = useDesignStore(api, editor);
    const { i18n } = createI18nInstance();
    const wrapper = mount(DesignPanel, { props: { editor, design, workspace }, global: { plugins: [i18n] } });
    expect(wrapper.find('[data-testid="empty-state"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="design-content"]').exists()).toBe(false);
  });

  it("keeps a pending request parameter draft on its protocol without blocking unrelated response edits", async () => {
    const { wrapper, editor, design } = await mountDesignPanel();
    const protocol = wrapper.get('[data-testid="design-protocol"]');
    design.setControlDraft("contract.request.query.current.schema.enum", "[", "invalid");
    await flushPromises();
    expect(protocol.attributes("disabled")).toBeDefined();
    await protocol.setValue("soap");
    expect(editor.api!.contract.request.protocol).toBe("http");
    design.clearControlDrafts("contract.request.query.current");
    design.setControlDraft("contract.responses.response.1.header.foo", "", "invalid");
    await flushPromises();
    expect(protocol.attributes("disabled")).toBeUndefined();
    await protocol.setValue("soap");
    expect(editor.api!.contract.request.protocol).toBe("soap");
    expect(design.hasInvalidControls).toBe(true);
  });

  it("preserves the HTTP body and blocks hiding an invalid body draft across protocol changes",async()=>{
    const {wrapper,editor,design}=await mountDesignPanel();
    const current=editor.api!.contract.request;
    if(current.protocol!=="http")throw Error();
    current.body={kind:"text",content:"QA-stashed"};
    const protocol=wrapper.get('[data-testid="design-protocol"]');
    await protocol.setValue("soap");
    expect(editor.api!.contract.request.protocol).toBe("soap");
    await protocol.setValue("http");
    expect(editor.api!.contract.request).toMatchObject({body:{kind:"text",content:"QA-stashed"}});
    design.setControlDraft("contract.request.body.schema.enum","{","invalid");
    await flushPromises();
    expect(protocol.attributes("disabled")).toBeDefined();
    expect(design.hasInvalidControls).toBe(true);
  });

  it("挂载即水合当前接口设计；编辑置 dirty；保存写回并持久化", async () => {
    const { wrapper, editor, design } = await mountDesignPanel();
    // memory 预置接口未编写 design → 水合为空串
    expect(design.content).toBe("");
    await wrapper.find('[data-testid="design-content"]').setValue("校验约定：金额必须大于 0");
    expect(design.dirty).toBe(true);
    const save = editor.save.bind(editor);
    let savePromise: ReturnType<typeof save> | null = null;
    editor.save = () => (savePromise = save());
    await wrapper.find('[data-testid="design-save"]').trigger("click");
    expect(savePromise).not.toBeNull();
    await savePromise;
    await flushPromises();
    expect(design.dirty).toBe(false);
    expect(editor.api!.documentation).toBe("校验约定：金额必须大于 0");
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(true);
    await wrapper.find('[data-testid="design-content"]').setValue("后续编辑尚未保存");
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(false);
  });

  it("automatically previews the initial document view and refreshes after an edit", async () => {
    const { wrapper, api, design } = await mountDesignPanel();
    expect(design.previewStatus).toBe("ready");

    let previewCalls = 0;
    const preview = api.designPreview.bind(api);
    api.designPreview = async (input) => {
      previewCalls += 1;
      return preview(input);
    };
    vi.useFakeTimers();
    try {
      await wrapper.get('[data-testid="design-content"]').setValue("same-session edit");
      expect(design.previewStatus).toBe("idle");
      await vi.advanceTimersByTimeAsync(180);
      await flushPromises();
      expect(previewCalls).toBe(1);
      expect(design.previewStatus).toBe("ready");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("hides a previous saved indicator when the next save fails", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor } = await mountDesignPanel({ reportError: (error: unknown) => errors.push(error) });
    const save = editor.save.bind(editor);
    let savePromise: ReturnType<typeof save> | null = null;
    editor.save = () => (savePromise = save());
    await wrapper.get('[data-testid="design-content"]').setValue("first saved value");
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(savePromise).not.toBeNull();
    await savePromise;
    await flushPromises();
    expect(errors).toEqual([]);
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(true);

    api.apiSave = async () => { throw new Error("synthetic save failure"); };
    await wrapper.get('[data-testid="design-content"]').setValue("failed save value");
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    await flushPromises();
    expect(errors).toHaveLength(1);
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(false);
  });

  it("does not claim new raw schema input was saved when it was entered during an in-flight save", async () => {
    const { wrapper, api, editor, design } = await mountDesignPanel();
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("HTTP fixture required");
    request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string" } };
    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    const save = api.apiSave.bind(api); let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    api.apiSave = async (...args) => { await gate; return save(...args); };
    const saving = vi.spyOn(design, "save");
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    await openSchema(wrapper);
    const input = wrapper.get('[data-testid="schema-default"]');
    (input.element as HTMLTextAreaElement).value = '"unsaved raw default"';
    await input.trigger("input");
    expect(design.dirty).toBe(true);
    release(); await saving.mock.results[0]!.value; await flushPromises();
    expect(design.dirty).toBe(true);
    expect((input.element as HTMLTextAreaElement).value).toBe('"unsaved raw default"');
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(false);
    const persisted = await api.apiGet(editor.locator!);
    expect(persisted.api.contract.request).toMatchObject({ body: { schema: { kind: "scalar", type: "string" } } });
    expect(JSON.stringify(persisted.api.contract)).not.toContain("unsaved raw default");
  });

  it("localizes invalid raw preview input and preserves the save error code for its shared boundary", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor, design, i18n } = await mountDesignPanel({ reportError: (error: unknown) => errors.push(error) });
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("HTTP fixture required");
    request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string" } };
    const save = vi.spyOn(api, "apiSave");
    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue("invalid-json");
    i18n.global.locale.value = "en";
    await wrapper.get('[data-testid="design-document-tab"]').trigger("click"); await flushPromises();
    expect(design.previewStatus).toBe("invalid");
    expect.soft(wrapper.get('[data-testid="design-document-preview"]').text()).toContain("Fix the invalid JSON input before previewing or saving.");
    await wrapper.get('[data-testid="design-save"]').trigger("click"); await flushPromises();
    expect(errors).toHaveLength(1);
    expect.soft((errors[0] as Error).message).toBe("design-invalid-json");
    expect(save).not.toHaveBeenCalled();
  });

  it("契约视图编辑当前接口并通过原保存链路持久化，不发送调试请求", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor } = await mountDesignPanel({ reportError: (error: unknown) => errors.push(error) });
    const sessionKey = editor.activeKey!;
    const sessionGeneration = editor.sessions[sessionKey]!.generation;
    const editorActions: string[] = [];
    editor.$onAction(({ name }) => { editorActions.push(name); });
    let sends = 0;
    let saves = 0;
    const submittedNames: string[] = [];
    const originalSave = api.apiSave.bind(api);
    api.apiSave = (...args) => { saves += 1; submittedNames.push(args[1].contract.metadata.name); return originalSave(...args); };
    const editorSave = editor.save.bind(editor);
    let savePromise: ReturnType<typeof editorSave> | null = null;
    editor.save = () => (savePromise = editorSave());
    api.debugSend = async () => {
      sends += 1;
      throw new Error("design must not send a debug request");
    };

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await wrapper.get('[data-testid="design-api-name"]').setValue("契约视图更新的名称");
    expect(editor.api!.contract.metadata.name).toBe("契约视图更新的名称");
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(savePromise).not.toBeNull();
    await savePromise;
    await flushPromises();

    expect(errors).toEqual([]);
    expect(saves).toBe(1);
    expect(editorActions).toContain("save");
    expect(submittedNames).toEqual(["契约视图更新的名称"]);
    expect(editor.activeKey).toBe(sessionKey);
    expect(editor.sessions[sessionKey]!.generation).toBe(sessionGeneration);
    expect(editor.api!.contract.metadata.name).toBe("契约视图更新的名称");
    expect(editor.api).toEqual(JSON.parse(editor.snapshot));
    expect(editor.dirty).toBe(false);
    expect(sends).toBe(0);
  });

  it("无效 JSON 在切换预览后仍保留原文，并阻止预览与保存旧对象", async () => {
    const { wrapper, api, editor, design } = await mountDesignPanel();
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("The seeded API must use HTTP");
    request.body = { kind: "json", content: "{}", schema: { kind: "scalar", type: "string" } };
    editor.api!.contract.responses = [{
      kind: "inline", id: "00000000-0000-4000-8000-000000000091", status: "200", description: "",
      headers: {}, content: { "application/json": { examples: [{ kind: "inline", id: "00000000-0000-4000-8000-000000000092", name: "ok", value: { ok: true } }] } },
    }];
    let previewCalls = 0;
    let saveCalls = 0;
    api.designPreview = async () => {
      previewCalls += 1;
      throw new Error("invalid editor text must not be previewed as the old object");
    };
    api.apiSave = async () => {
      saveCalls += 1;
      throw new Error("invalid editor text must not save the old object");
    };

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue("not-json");
    expect(wrapper.get('[data-testid="schema-default"]').attributes("aria-invalid")).toBe("true");
    expect(wrapper.find('[data-testid="schema-annotation-error-default"]').exists()).toBe(true);
    await wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
    await wrapper.get('[data-testid="response-example-0-0"]').setValue("not-response-json");
    expect(wrapper.get('[data-testid="response-example-0-0"]').attributes("aria-invalid")).toBe("true");

    await wrapper.get('[data-testid="design-document-tab"]').trigger("click");
    await flushPromises();
    expect(design.previewStatus).toBe("invalid");
    expect(previewCalls).toBe(0);

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await openSchema(wrapper);
    expect((wrapper.get('[data-testid="schema-default"]').element as HTMLTextAreaElement).value).toBe("not-json");
    expect(wrapper.find('[data-testid="schema-annotation-error-default"]').exists()).toBe(true);
    await wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
    expect((wrapper.get('[data-testid="response-example-0-0"]').element as HTMLTextAreaElement).value).toBe("not-response-json");
    expect(wrapper.get('[data-testid="response-example-0-0"]').attributes("aria-invalid")).toBe("true");
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    await flushPromises();
    expect(saveCalls).toBe(0);
    expect((editor.api!.contract.request as Extract<typeof request, { protocol: "http" }>).body).toMatchObject({
      kind: "json",
      schema: { kind: "scalar", type: "string" },
    });
  });

  it("删除 schema variant 后清除被删 owner，并把仍存在 variant 的原文/错误迁到新索引", async () => {
    const saveErrors: unknown[] = [];
    const { wrapper, api, editor, design } = await mountDesignPanel({ reportError: (error: unknown) => saveErrors.push(error) });
    const originalDesignSave = design.save.bind(design);
    let designSavePromise: Promise<void> | null = null;
    design.save = () => (designSavePromise = originalDesignSave());
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("The seeded API must use HTTP");
    const submittedBodies: unknown[] = [];
    const apiSave = api.apiSave.bind(api);
    let apiSavePromise: ReturnType<typeof apiSave> | null = null;
    api.apiSave = (locator, asset, revision) => {
      submittedBodies.push(asset.contract.request);
      return (apiSavePromise = apiSave(locator, asset, revision));
    };
    request.body = {
      kind: "json",
      content: "{}",
      schema: { kind: "oneOf", variants: [
        { kind: "scalar", type: "string" },
        { kind: "scalar", type: "string" },
      ] },
    };

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    expect(wrapper.findAll('[data-testid="schema-row"]')).toHaveLength(3);
    await openSchema(wrapper, "$<oneOf 1>");
    await wrapper.get('[data-testid="schema-default"]').setValue("first-invalid");
    await wrapper.get('[data-testid="schema-back"]').trigger("click");
    await openSchema(wrapper, "$<oneOf 2>");
    await wrapper.get('[data-testid="schema-default"]').setValue("second-invalid");
    await wrapper.get('[data-testid="schema-back"]').trigger("click");
    expect(wrapper.findAll('[data-testid="schema-variant-remove"]')).toHaveLength(2);
    await removeVariant(wrapper, "$<oneOf 1>");
    expect(wrapper.findAll('[data-testid="schema-row"]')).toHaveLength(2);
    await openSchema(wrapper, "$<oneOf 1>");
    const remainingDefault = wrapper.get('[data-testid="schema-default"]');
    expect((remainingDefault.element as HTMLTextAreaElement).value).toBe("second-invalid");
    expect(remainingDefault.attributes("aria-invalid")).toBe("true");
    expect(design.hasInvalidControls).toBe(true);

    await remainingDefault.setValue('"42"');
    await applySchema(wrapper);
    expect(design.hasInvalidControls).toBe(false);
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(apiSavePromise).not.toBeNull();
    await apiSavePromise;
    expect(designSavePromise).not.toBeNull();
    await designSavePromise;
    await flushPromises();
    expect(design.dirty).toBe(false);
    expect(design.activeControlDrafts).toEqual({});
    expect(submittedBodies).toHaveLength(1);
    expect(submittedBodies[0]).toMatchObject({ body: { kind: "json" } });
    const saved = await api.apiGet(editor.locator!);
    expect(saveErrors).toEqual([]);
    if (saved.api.contract.request.protocol !== "http" || saved.api.contract.request.body.kind !== "json") {
      throw new Error("Saved request body did not remain JSON");
    }
    expect(saved.api.contract.request.body.schema).toEqual({
      kind: "oneOf",
      variants: [{ kind: "scalar", type: "string", default: "42" }],
    });

    await openSchema(wrapper, "$<oneOf 1>");
    const correctedDefault = wrapper.get('[data-testid="schema-default"]');
    const apiSaveGate = (() => {
      let release: (() => void) | null = null;
      const promise = new Promise<void>((resolve) => { release = resolve; });
      return { promise, release: () => release?.() };
    })();
    let pendingApiSave: ReturnType<typeof apiSave> | null = null;
    api.apiSave = (locator, asset, revision) => {
      pendingApiSave = apiSaveGate.promise.then(() => apiSave(locator, asset, revision));
      return pendingApiSave;
    };
    designSavePromise = null;
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(pendingApiSave).not.toBeNull();
    expect(designSavePromise).not.toBeNull();
    await correctedDefault.setValue("invalid-after-save-start");
    const inFlightDraftPath = Object.keys(design.activeControlDrafts)[0];
    if (!inFlightDraftPath) throw new Error("Expected new raw input during the in-flight save");
    apiSaveGate.release();
    await pendingApiSave;
    await designSavePromise;
    expect(design.activeControlDrafts[inFlightDraftPath]).toMatchObject({ value: "invalid-after-save-start", error: expect.any(String) });
    expect(design.hasInvalidControls).toBe(true);
    expect(design.dirty).toBe(true);
  });

  it("删除有非法原文的 variant 后，干净 variant 不继承被删实例的本地错误", async () => {
    const { wrapper, api, editor, design } = await mountDesignPanel();
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("The seeded API must use HTTP");
    request.body = {
      kind: "json", content: "{}",
      schema: { kind: "oneOf", variants: [
        { kind: "scalar", type: "string" },
        { kind: "scalar", type: "string" },
      ] },
    };

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await openSchema(wrapper, "$<oneOf 1>");
    const invalidDefault = wrapper.get('[data-testid="schema-default"]');
    await invalidDefault.setValue("removed-variant-invalid-json");
    expect(invalidDefault.attributes("aria-invalid")).toBe("true");
    expect(design.hasInvalidControls).toBe(true);
    await wrapper.get('[data-testid="schema-back"]').trigger("click");
    await removeVariant(wrapper, "$<oneOf 1>");
    expect(wrapper.findAll('[data-testid="schema-row"]')).toHaveLength(2);
    await openSchema(wrapper, "$<oneOf 1>");
    const remainingDefault = wrapper.get('[data-testid="schema-default"]');
    expect((remainingDefault.element as HTMLTextAreaElement).value).toBe("");
    expect(remainingDefault.attributes("aria-invalid")).toBeUndefined();
    expect(wrapper.find('[data-testid="schema-annotation-error-default"]').exists()).toBe(false);
    expect(design.hasInvalidControls).toBe(false);

    const apiSave = api.apiSave.bind(api);
    let savedPromise: ReturnType<typeof apiSave> | null = null;
    api.apiSave = (...args) => (savedPromise = apiSave(...args));
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(savedPromise).not.toBeNull();
    await savedPromise;
    await flushPromises();
    const saved = await api.apiGet(editor.locator!);
    if (saved.api.contract.request.protocol !== "http" || saved.api.contract.request.body.kind !== "json") {
      throw new Error("The remaining clean variant should remain a JSON body");
    }
    expect(saved.api.contract.request.body.schema).toEqual({
      kind: "oneOf", variants: [{ kind: "scalar", type: "string" }],
    });
  });

  it("删除相似 header/media 点号前缀后仍保留存活 owner，并在 A→B→A 阻止保存", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor, design } = await mountDesignPanel({ reportError: (error: unknown) => errors.push(error) });
    const firstLocator = editor.locator!;
    editor.api!.contract.responses = [{
      kind: "inline", id: "00000000-0000-4000-8000-000000000091", status: "200", description: "",
      headers: { X: "", "X.Trace": "" }, content: {
        "application/json": { schema: { kind: "scalar", type: "string" }, examples: [] },
        "application/json.foo": { schema: { kind: "scalar", type: "string" }, examples: [] },
      },
    }];
    let saves = 0;
    const originalSave = api.apiSave.bind(api);
    api.apiSave = (...args) => { saves += 1; return originalSave(...args); };

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    const responses = wrapper.get('[data-testid="response-editor"]');
    const media = responses.get('[data-testid="response-media-select"]');
    expect(media.findAll("option")).toHaveLength(2);
    await media.setValue("application/json.foo");
    expect(responses.findAll('[data-testid="schema-row"]')).toHaveLength(1);
    await openSchema(responses);
    await wrapper.get('[data-testid="schema-default"]').setValue("invalid-media-json");
    expect(design.hasInvalidControls).toBe(true);
    await media.setValue("application/json");
    await responses.get('[data-testid="response-media-remove"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
    expect((media.element as HTMLSelectElement).value).toBe("application/json.foo");
    await openSchema(responses);
    expect(design.hasInvalidControls).toBe(true);
    expect(wrapper.get('[data-testid="schema-default"]').attributes("aria-invalid")).toBe("true");

    await responses.get('[data-testid="response-pane-headers"]').trigger("click");
    await wrapper.get('[data-testid="response-header-name-0-1"]').setValue(" ");
    expect(wrapper.find('[data-testid="response-header-error"]').exists()).toBe(true);
    await wrapper.get('[data-testid="response-header-remove-0-0"]').trigger("click");
    const remainingHeader = wrapper.get('[data-testid="response-header-name-0-0"]');
    expect((remainingHeader.element as HTMLInputElement).value).toBe(" ");
    expect(remainingHeader.attributes("aria-invalid")).toBe("true");
    expect(design.hasInvalidControls).toBe(true);

    const created = await api.nodeCreate({
      kind: "api",
      parent: {
        workspaceId: firstLocator.workspaceId,
        groupId: firstLocator.groupId,
        projectId: firstLocator.projectId,
        collectionId: firstLocator.collectionId,
        ...(firstLocator.folderIds.length > 0 ? { folderIds: [...firstLocator.folderIds] } : {}),
      },
      api: { name: "Second response draft API" },
    });
    if (created.kind !== "api") throw new Error("Expected a second API for the session-switch check");
    await editor.load(created.locator);
    await flushPromises();
    await editor.load(firstLocator);
    await flushPromises();

    await wrapper.get('[data-testid="response-pane-headers"]').trigger("click");
    const restoredHeader = wrapper.get('[data-testid="response-header-name-0-0"]');
    expect((restoredHeader.element as HTMLInputElement).value).toBe(" ");
    expect(restoredHeader.attributes("aria-invalid")).toBe("true");
    await wrapper.get('[data-testid="response-pane-body"]').trigger("click");
    await openSchema(wrapper.get('[data-testid="response-editor"]'));
    expect((wrapper.get('[data-testid="schema-default"]').element as HTMLTextAreaElement).value).toBe("invalid-media-json");
    expect(wrapper.get('[data-testid="schema-default"]').attributes("aria-invalid")).toBe("true");
    expect(design.hasInvalidControls).toBe(true);
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    await flushPromises();
    expect(saves).toBe(0);
    expect(editor.api!.contract.responses[0]).toMatchObject({ headers: { "X.Trace": "" }, content: { "application/json.foo": { schema: { kind: "scalar", type: "string" } } } });
    expect(errors).toHaveLength(1);
  });

  it("正式参数与 Body 结构字段经保存后可重开", async () => {
    let modelId = "";
    let queryComponentId = "";
    const savePromises: Array<ReturnType<ReturnType<typeof createMemoryApi>["apiSave"]>> = [];
    const { wrapper, api, editor } = await mountDesignPanel({}, async (api, locator) => {
      const projectLocator = { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
      const model = await api.modelCreate(projectLocator, {
        name: "CursorModel", description: "", schema: { kind: "scalar", type: "integer" },
      });
      modelId = model.id;
      const queryComponent = await api.componentCreate(projectLocator, {
        name: "Query cursor", description: "", kind: "parameter",
        definition: { location: "query", name: "cursor", schema: { kind: "modelRef", modelId }, required: true, description: "Reusable cursor" },
      });
      queryComponentId = queryComponent.id;
      const headerComponent = await api.componentCreate(projectLocator, {
        name: "Header trace", description: "", kind: "parameter",
        definition: { location: "header", name: "X-Trace", schema: { kind: "scalar", type: "string" }, required: false, description: "Trace header" },
      });
      if (queryComponent.kind !== "parameter" || headerComponent.kind !== "parameter") throw new Error("Expected parameter components from the project asset fixture");
      return { models: [model], components: [queryComponent, headerComponent] };
    });
    const originalSave = api.apiSave.bind(api);
    api.apiSave = (...args) => {
      const promise = originalSave(...args);
      savePromises.push(promise);
      return promise;
    };
    const locator = editor.locator!;
    const root = editor.sessions[editor.activeKey!]!.root;
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("The seeded API must use HTTP");
    request.query = [];

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    await wrapper.get('[data-testid="design-add-parameter-query"]').trigger("click");
    await wrapper.get('[data-testid="parameter-details-query-0"]').trigger("click");
    const componentBinding = wrapper.get('[data-testid="design-parameter-component-query-0"]');
    const offeredComponents = componentBinding.findAll("option").map((option) => option.text());
    expect(offeredComponents).toContain("Query cursor");
    expect(offeredComponents).not.toContain("Header trace");
    await componentBinding.setValue(queryComponentId);
    expect(editor.api!.contract.request.protocol === "http" && editor.api!.contract.request.query[0]).toMatchObject({
      kind: "componentRef", componentId: queryComponentId,
    });
    await componentBinding.setValue("");

    const query = editor.api!.contract.request;
    if (query.protocol !== "http" || query.query[0]?.kind !== "inline") throw new Error("Parameter did not switch back to inline");
    expect(query.query[0]).toMatchObject({ name: "cursor", description: "Reusable cursor", required: true });
    expect(query.query[0]!.schema).toEqual({ kind: "modelRef", modelId });
    await wrapper.get('[data-testid="design-parameter-name-query-0"]').setValue("cursor-id");
    await wrapper.get('[data-testid="design-parameter-description-query-0"]').setValue("Cursor identifier");
    await wrapper.get('[data-testid="design-parameter-enabled-query-0"]').setValue(false);

    await wrapper.get('[data-testid="design-body-kind"]').setValue("multipart");
    await wrapper.get('[data-testid="design-body-add-entry"]').trigger("click");
    await wrapper.get('[data-testid="design-body-entry-kind-0"]').setValue("file");
    await wrapper.get('[data-testid="design-body-entry-name-0"]').setValue("attachment");
    await wrapper.get('[data-testid="design-body-entry-path-0"]').setValue("C:/fixtures/report.csv");
    await wrapper.get('[data-testid="design-body-entry-filename-0"]').setValue("report.csv");
    await wrapper.get('[data-testid="design-body-entry-content-type-0"]').setValue("text/csv");
    await wrapper.get('[data-testid="design-body-entry-enabled-0"]').setValue(false);
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(savePromises).toHaveLength(1);
    await savePromises[0];
    await flushPromises();
    const multipartSaved = await api.apiGet(locator);
    expect(multipartSaved.api.contract.request).toMatchObject({
      protocol: "http",
      query: [{ kind: "inline", name: "cursor-id", schema: { kind: "modelRef", modelId }, description: "Cursor identifier", enabled: false }],
      body: { kind: "multipart", entries: [{ kind: "file", name: "attachment", file: { path: "C:/fixtures/report.csv" }, filename: "report.csv", contentType: "text/csv", enabled: false }] },
    });

    await wrapper.get('[data-testid="design-body-kind"]').setValue("graphql");
    await wrapper.get('[data-testid="design-graphql-operation-name"]').setValue("UpdateCursor");
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    expect(savePromises).toHaveLength(2);
    await savePromises[1];
    await flushPromises();
    expect((await api.apiGet(locator)).api.contract.request).toMatchObject({
      protocol: "http", body: { kind: "graphql", operationName: "UpdateCursor" },
    });

    const reopened = useEditorStore(api, () => ({ root, readOnly: false }));
    await reopened.load(locator);
    expect(reopened.api!.contract.request).toMatchObject({
      protocol: "http",
      query: [{ kind: "inline", name: "cursor-id", schema: { kind: "modelRef", modelId }, description: "Cursor identifier", enabled: false }],
      body: { kind: "graphql", operationName: "UpdateCursor" },
    });
  });

  it("只读模式禁用设计编辑和保存，并拒绝直接的 textarea 更新事件", async () => {
    const { wrapper, editor, design } = await mountDesignPanel({ readOnly: true });
    const initial = design.content;
    expect((wrapper.get('[data-testid="design-content"]').element as HTMLTextAreaElement).disabled).toBe(true);
    expect((wrapper.get('[data-testid="design-save"]').element as HTMLButtonElement).disabled).toBe(true);
    const textarea = wrapper.findAllComponents(AInput.TextArea)
      .find((component) => component.attributes("data-testid") === "design-content");
    if (!textarea) throw new Error("Design textarea component missing");
    textarea.vm.$emit("update:value", "must not enter a readonly draft");
    expect(design.content).toBe(initial);
    expect(design.dirty).toBe(false);
    expect(editor.api!.documentation).toBe(initial);
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    await flushPromises();
    expect(editor.api!.documentation).toBe(initial);
    expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(false);

    await wrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    expect((wrapper.get('[data-testid="design-api-name"]').element as HTMLInputElement).disabled).toBe(true);
    const nameInput = wrapper.findAllComponents(AInput).find((component) => component.attributes("data-testid") === "design-api-name");
    if (!nameInput) throw new Error("Contract name input component missing");
    nameInput.vm.$emit("update:value", "readonly mutation");
    expect(editor.api!.contract.metadata.name).not.toBe("readonly mutation");
  });

  it("导出对话框按所选格式与范围导出项目文档并显示保存路径", async () => {
    const { wrapper, api, editor, design } = await mountDesignPanel();
    let received: unknown;
    let exportPromise: Promise<string> | undefined;
    const original = api.designExport.bind(api);
    api.designExport = async (input) => {
      received = input;
      return original(input);
    };
    await wrapper.find('[data-testid="design-export"]').trigger("click");
    await flushPromises();
    const htmlRadio = document.body.querySelector('input[type="radio"][value="html"]');
    if (!(htmlRadio instanceof HTMLInputElement)) throw new Error("HTML export format option is missing");
    htmlRadio.click();
    await flushPromises();
    const originalExport = design.exportDocument.bind(design);
    design.exportDocument = (...args) => (exportPromise = originalExport(...args));
    await clickTeleported("design-export-saved");
    await exportPromise;
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0)); // antd message 传送门渲染一帧
    expect(received).toMatchObject({
      sourceRoot: editor.sessions[editor.activeKey!]!.root,
      locator: editor.locator,
      format: "html",
      scope: { kind: "project" },
    });
    expect(document.body.textContent).toContain("已导出");
    expect(document.body.textContent).toContain("示例项目.html");
  });

  it("valid dirty document offers save-first and exports the newly saved snapshot", async () => {
    const { wrapper, api, design } = await mountDesignPanel();
    design.setContent("saved-before-export-document");
    let savePromise: Promise<void> | undefined;
    let exportPromise: Promise<string> | undefined;
    const originalSave = design.save.bind(design);
    const originalExport = design.exportDocument.bind(design);
    design.save = () => (savePromise = originalSave());
    design.exportDocument = (...args) => (exportPromise = originalExport(...args));

    await wrapper.get('[data-testid="design-export"]').trigger("click");
    await flushPromises();
    expect(document.body.querySelector('[data-testid="design-export-save-first"]')).not.toBeNull();
    await clickTeleported("design-export-save-first");
    expect(savePromise).toBeDefined();
    await savePromise;
    // The impact review awaits the commit before starting a separate export.
    await vi.waitFor(() => expect(exportPromise).toBeDefined());
    await exportPromise;

    expect(design.dirty).toBe(false);
    expect(api.designExportCalls).toHaveLength(1);
    expect(api.designExportCalls[0]!.content).toContain("saved-before-export-document");
  });

  it("raw-only invalid draft is dirty, suppresses save-first, and exports only saved content", async () => {
    const { wrapper, api, design } = await mountDesignPanel();
    let saves = 0;
    const originalSave = api.apiSave.bind(api);
    api.apiSave = (...args) => { saves += 1; return originalSave(...args); };
    const rawOnlyValue = "raw-only-invalid-secret-draft";
    design.setControlDraft("contract.request.body.schema.default", rawOnlyValue, "Invalid JSON");
    expect(design.dirty).toBe(true);
    expect(design.hasInvalidControls).toBe(true);

    await wrapper.get('[data-testid="design-export"]').trigger("click");
    await flushPromises();
    expect(document.body.querySelector('[data-testid="design-export-save-first"]')).toBeNull();
    expect(document.body.textContent).toContain("导出已保存版本");
    let exportPromise: Promise<string> | undefined;
    const originalExport = design.exportDocument.bind(design);
    design.exportDocument = (...args) => (exportPromise = originalExport(...args));
    await clickTeleported("design-export-saved");
    await exportPromise;

    expect(saves).toBe(0);
    expect(api.designExportCalls).toHaveLength(1);
    expect(api.designExportCalls[0]!.content).not.toContain(rawOnlyValue);
    expect(design.dirty).toBe(true);
  });

  it("取消范围导出对话框不会生成或写入文档", async () => {
    const { wrapper, api } = await mountDesignPanel();
    await wrapper.get('[data-testid="design-export"]').trigger("click");
    await flushPromises();
    await clickTeleported("design-export-cancel");
    expect(api.designExportCalls).toHaveLength(0);
  });

  it("同 locator 的编辑器代次变化后拒绝旧导出弹窗", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor } = await mountDesignPanel({ reportError: (error: unknown) => errors.push(error) });
    await wrapper.get('[data-testid="design-export"]').trigger("click");
    await flushPromises();
    const session = editor.sessions[editor.activeKey!]!;
    session.generation += 1;
    await flushPromises();
    await clickTeleported("design-export-saved");

    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("当前接口已变化，请为新选择重新打开导出对话框。");
    expect(api.designExportCalls).toHaveLength(0);
  });

  it.each(["POST", "GET", "HEAD"] as const)("%s 禁用 JSON 媒体头时只推荐能保留正文的片段", async (method) => {
    const { wrapper, editor, design, i18n } = await mountDesignPanel();
    const request = editor.sessions[editor.activeKey!]!.api.contract.request;
    if (request.protocol !== "http") throw Error("Expected HTTP");
    request.method = method;
    request.body = { kind: "json", content: "{}", mediaType: "application/merge-patch+json" };
    request.headers = [{ kind: "inline", id: crypto.randomUUID(), name: "Content-Type",
      enabled: false, required: false, value: "application/json", schema: { kind: "scalar", type: "string" }, description: "" }];
    await wrapper.get('[data-testid="design-document-tab"]').trigger("click");
    await design.preview();
    await flushPromises();
    const reason = () => wrapper.get('[data-testid="snippet-diagnostics"]').text();
    const copyDisabled = () => wrapper.get('[data-testid="snippet-copy"]').attributes("disabled") !== undefined;
    await wrapper.get('[data-testid="snippet-language-powershell"]').trigger("click");
    expect(copyDisabled()).toBe(true);
    expect(reason()).toContain(method === "POST" ? "请改用 cURL 或 fetch" : "请改用 cURL。");
    expect(wrapper.find('[data-testid="snippet-unsupported"]').exists()).toBe(false);
    expect(wrapper.find(".snippet-help").exists()).toBe(false);
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(reason()).toContain(method === "POST" ? "Use cURL or fetch" : "Use cURL to omit it");
    expect(wrapper.text()).not.toContain("not available for this protocol");
    i18n.global.locale.value = "zh-CN";
    await wrapper.get('[data-testid="snippet-language-javascript"]').trigger("click");
    if (method === "POST") {
      expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain("TextEncoder");
      expect(copyDisabled()).toBe(false);
    } else {
      expect(copyDisabled()).toBe(true);
      expect(reason()).toContain(`fetch 无法发送带正文的 ${method} 请求`);
    }
    await wrapper.get('[data-testid="snippet-language-curl"]').trigger("click");
    expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain("--header 'Content-Type:'");
    expect(wrapper.find(".snippet-help").exists()).toBe(true);
    expect(copyDisabled()).toBe(false);
  });

  it("切换请求片段语言不改契约、不触发调试发送或读取凭据", async () => {
    let modelId = "";
    const { wrapper, api, editor, design } = await mountDesignPanel({}, async (api, locator) => {
      const projectLocator = { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
      const model = await api.modelCreate(projectLocator, {
        name: "Document model", description: "", schema: { kind: "scalar", type: "string" },
      });
      modelId = model.id;
      return { models: [model], components: [] };
    });
    const currentRequest = () => {
      const request = editor.sessions[editor.activeKey!]!.api.contract.request;
      if (request.protocol !== "http") throw new Error("The seeded API must use HTTP");
      return request;
    };
    currentRequest().query = [{
      kind: "inline", id: "40000000-0000-4000-8000-000000000001", name: "filter",
      schema: { kind: "modelRef", modelId }, required: false, enabled: true, description: "", value: "active",
    }];
    currentRequest().body = {
      kind: "json", content: '{"filter":"active"}', schema: { kind: "modelRef", modelId },
    };

    await wrapper.get('[data-testid="design-document-tab"]').trigger("click");
    await flushPromises();
    expect(design.previewStatus).toBe("ready");
    const readableDocument = wrapper.get('[data-testid="design-readable-document"]');
    expect(readableDocument.find('[data-testid="document-parameter-schema"]').text()).toContain("modelRef");
    expect(readableDocument.find('[data-testid="document-body-schema"]').text()).toContain("modelRef");
    expect(readableDocument.findAll(`a[href="#model-${modelId}"]`).length).toBeGreaterThanOrEqual(2);

    for (const kind of ["xml", "text"] as const) {
      currentRequest().body = { kind, content: "synthetic body", schema: { kind: "modelRef", modelId } };
      await design.preview();
      await flushPromises();
      expect(wrapper.get('[data-testid="design-readable-document"] [data-testid="document-body-schema"]').text()).toContain("modelRef");
    }
    currentRequest().body = { kind: "graphql", query: "mutation UpdateCursor { updateCursor }", operationName: "UpdateCursor" };
    expect(currentRequest().body).toMatchObject({ kind: "graphql", operationName: "UpdateCursor" });
    await design.preview();
    await flushPromises();
    expect(wrapper.get('[data-testid="design-readable-document"]').text()).toContain("UpdateCursor");
    currentRequest().body = {
      kind: "multipart",
      entries: [{ kind: "file", id: "40000000-0000-4000-8000-000000000002", name: "attachment", file: { path: "C:/synthetic/report.json" }, filename: "report.json", contentType: "application/json", enabled: true }],
    };
    await design.preview();
    await flushPromises();
    expect(wrapper.get('[data-testid="design-readable-document"]').text()).toContain("application/json");
    currentRequest().body = { kind: "json", content: '{"filter":"active"}', schema: { kind: "modelRef", modelId } };
    await design.preview();
    await flushPromises();

    const contractBefore = JSON.stringify(editor.api!.contract);
    const sessionKey = editor.activeKey!;
    const sessionGeneration = editor.sessions[sessionKey]!.generation;
    const editorDirtyBefore = editor.dirty;
    const designDirtyBefore = design.dirty;
    let credentialReads = 0;
    let sends = 0;
    api.credentialStatus = async () => {
      credentialReads += 1;
      throw new Error("snippet generation must not inspect credentials");
    };
    api.debugSend = async () => {
      sends += 1;
      throw new Error("snippet generation must not send a request");
    };

    expect(design.previewStatus).toBe("ready");
    expect(readableDocument.text()).toContain("示例接口");
    expect(readableDocument.text()).toContain("接口信息");
    expect(wrapper.get('[data-testid="snippet-language"]').element).toBeInstanceOf(HTMLSelectElement);
    expect((wrapper.get('[data-testid="snippet-language"]').element as HTMLSelectElement).value).toBe("curl-posix");
    expect(wrapper.find('[data-testid="snippet-copy"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain("curl");

    await wrapper.get('[data-testid="snippet-language"]').setValue("powershell");
    expect(wrapper.get('[data-testid="snippet-code"]').text()).toContain("Invoke-RestMethod");
    expect(JSON.stringify(editor.api!.contract)).toBe(contractBefore);
    expect(editor.sessions[sessionKey]!.generation).toBe(sessionGeneration);
    expect(editor.dirty).toBe(editorDirtyBefore);
    expect(design.dirty).toBe(designDirtyBefore);
    expect(credentialReads).toBe(0);
    expect(sends).toBe(0);
  });

  const exportPrefix = "Error invoking remote method 'design:export': Error: ";
  const responseRequired = "无法导出 OpenAPI，未写入文件。contract.responses · 每个操作至少需要一个响应。 (OPENAPI_RESPONSES_REQUIRED)";
  it.each([
    ["", "导出失败（测试注入）"],
    [exportPrefix, responseRequired],
    [exportPrefix, "OpenAPI export failed. No file was written.\ncontract.responses · Each operation requires a response. (OPENAPI_RESPONSES_REQUIRED)"],
    ["", "导出提示：" + exportPrefix + "示例原文"],
    ["", "Error invoking remote method 'another:export': Error: 保留其他错误"],
    ["", exportPrefix],
  ])("导出链路拒绝时经 reportError 保留业务说明 %#", async (prefix, reason) => {
    const errors: unknown[] = [];
    const { wrapper, api, design } = await mountDesignPanel({ reportError: (e: unknown) => { errors.push(e); } });
    api.designExport = async () => { throw new Error(prefix + reason); };
    let exportPromise: Promise<string> | undefined;
    const originalExport = design.exportDocument.bind(design);
    design.exportDocument = (...args) => (exportPromise = originalExport(...args));
    await wrapper.find('[data-testid="design-export"]').trigger("click");
    await flushPromises();
    if (prefix) {
      document.querySelector<HTMLInputElement>('[data-testid="design-export-format"] input[value="openapi-3.1"]')!.click();
      await flushPromises();
    }
    await clickTeleported("design-export-saved");
    await exportPromise?.catch(() => "");
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe(reason);
    expect(api.designExportCalls).toHaveLength(0);
  });
});

it.each(['zh-CN','en'] as const)('shortens preview fingerprints without losing identity and localizes lifecycle in %s',async(locale)=>{
  const {wrapper,design,i18n}=await mountDesignPanel();
  i18n.global.locale.value=locale;
  await wrapper.get('[data-testid="design-document-tab"]').trigger('click');await flushPromises();
  expect(design.previewStatus).toBe('ready');
  const revision=wrapper.get('[data-testid="design-saved-revision"]');
  const full=design.previewResult?.status==='ready'?design.previewResult.sourceProjectRevision:'';
  expect(full.length).toBeGreaterThan(12);
  expect(revision.get('summary').text()).toContain(full.slice(0,12));
  expect(revision.get('details').attributes('open')).toBeUndefined();
  expect(revision.get('code').text()).toBe(full);
  expect(wrapper.get('[data-testid="document-lifecycle"]').text()).toMatch(locale==='en'?/Draft|Published|Deprecated/:/草稿|已发布|已弃用/);
  if(design.previewResult?.status!=='ready')throw new Error('Expected ready projection');
  design.previewResult.projection.apis[0]!.metadata.status='future-status' as never;
  await flushPromises();
  expect(wrapper.get('[data-testid="document-lifecycle"]').text()).toBe('future-status');
});
