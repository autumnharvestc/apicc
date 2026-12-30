// @vitest-environment jsdom
import { openSchema, applySchema } from "./schemaActions.js";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { Select } from "ant-design-vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { useDebugStore } from "../../../src/renderer/src/stores/debug.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useAssetsStore } from "../../../src/renderer/src/stores/assets.js";
import { useCasesStore } from "../../../src/renderer/src/stores/cases.js";
import { useDesignStore } from "../../../src/renderer/src/stores/design.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { createAiStore } from "../../../src/renderer/src/stores/ai.js";
import RequestEditor from "../../../src/renderer/src/components/RequestEditor.vue";
import CredentialEditor from "../../../src/renderer/src/components/CredentialEditor.vue";
import DesignPanel from "../../../src/renderer/src/components/DesignPanel.vue";
import CasePanel from "../../../src/renderer/src/components/CasePanel.vue";
import { contractAssetEditorFixture } from "../helpers/contract-assets.js";
import { createAiBusinessFixture } from "../fixtures/aiBusiness.js";
import { createSession } from "../../../src/main/session.js";
import { createDesktopAiSources } from "../../../src/main/ai/sources.js";
import { inspectAiContextChoices, prepareAiContext, type ParameterBinding } from "@apitern/core";
import { adoptContractRows, planContractTests } from "@apitern/core/schema";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";

const mountedWrappers: VueWrapper[] = [];
let root = "";
let fixture: Awaited<ReturnType<typeof contractAssetEditorFixture>>;

async function createEditor(current = fixture) {
  const context = { root: current.root, readOnly: false };
  const editor = useEditorStore(current.api, () => context);
  await editor.load(current.apiLocator);
  return editor;
}

async function mountRequestEditor(editor: ReturnType<typeof useEditorStore>, current = fixture, attachTo?: Element, debugOverride?: ReturnType<typeof useDebugStore>) {
  vi.spyOn(current.api, "debugPickFile").mockResolvedValue({ path: "C:/fixtures/request.json", name: "request.json", size: 42 });
  const debug = debugOverride ?? useDebugStore(current.api, editor);
  const assets = useAssetsStore(current.api, () => ({ root: current.root, readOnly: false }));
  await assets.load(current.projectLocator);
  const { i18n } = createI18nInstance();
  const wrapper = mount(RequestEditor, { attachTo, props: { editor, debug, api: current.api, assets, projectLocator: current.projectLocator }, global: { plugins: [i18n] } });
  mountedWrappers.push(wrapper);
  return wrapper;
}

function requestMenuOption(testId: string) {
  return new DOMWrapper(document.body).get<HTMLButtonElement>(`[data-testid="${testId}"]`);
}

async function chooseProtocol(wrapper: VueWrapper, protocol: string) {
  await wrapper.get('[data-testid="editor-protocol"]').trigger("click");
  await requestMenuOption(`request-protocol-${protocol}`).trigger("click");
}

async function saveEditorFromUi(wrapper: VueWrapper, editor: ReturnType<typeof useEditorStore>): Promise<void> {
  const original = editor.save.bind(editor);
  let pending: ReturnType<typeof original> | null = null;
  editor.save = () => {
    pending = original();
    return pending;
  };
  try {
    await wrapper.get('[data-testid="save-btn"]').trigger("click");
    if (!pending) throw new Error("Save button did not invoke the real editor.save action");
    await pending;
    await flushPromises();
  } finally {
    editor.save = original;
  }
}

function unmountTracked(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper);
  if (index >= 0) mountedWrappers.splice(index, 1);
  wrapper.unmount();
}

beforeAll(async () => {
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
  window.localStorage.setItem("apicc.locale", "zh-CN");
  root = join(tmpdir(), `apicc-task10b-${randomUUID()}`);
  fixture = await contractAssetEditorFixture(undefined, root);
});

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) {
    const container = wrapper.element.parentElement;
    wrapper.unmount();
    if (container?.parentElement === document.body) container.remove();
  }
  vi.restoreAllMocks();
});

describe("Contract asset editor", () => {
  it("只读工作区在请求标题旁标明只读，仍能查看参数，不能改写定义", async () => {
    const editor = useEditorStore(fixture.api, () => ({ root: fixture.root, readOnly: true }));
    await editor.load(fixture.apiLocator);
    const wrapper = await mountRequestEditor(editor);
    expect(wrapper.get('[data-testid="request-readonly-badge"]').text()).toBe("只读");
    expect(wrapper.get('[data-testid="save-btn"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="add-query"]').attributes("disabled")).toBeDefined();
    expect(editor.dirty).toBe(false);
  });

  it("clears only removed parameter schema drafts on single, batch, component and query replacement and allows a local save", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), "apicc-parameter-draft-" + randomUUID()));
    const editor = await createEditor(current), design = useDesignStore(current.api, editor);
    const request = editor.api!.contract.request;
    const entry = (name:string): ParameterBinding => ({kind:"inline",id:randomUUID(),name,enabled:true,required:false,
      value:"value",schema:{kind:"scalar",type:"string"},description:name});
    const single = entry("single"), batch = entry("batch"), component = entry("component"), replacement = entry("replacement"), retained = entry("retained");
    request.query = [single, batch, component, replacement, retained];
    design.load();
    const path = (item:ParameterBinding) => "contract.request.query." + item.id + ".schema.enum";
    for (const item of [single,batch,component,replacement]) design.setControlDraft(path(item), "[", "invalid");
    design.setControlDraft(path(retained), '["preserved"]', null);
    await expect(editor.save()).rejects.toThrow("design-invalid-json");
    const wrapper = await mountRequestEditor(editor,current);
    await wrapper.setProps({ "onClear-parameter-draft": design.clearControlDrafts, designControls: design });
    await wrapper.get('[data-testid="save-btn"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="save-error"]').text()).toContain("请先修正");
    expect(wrapper.text()).not.toContain("design-invalid-json");
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    await wrapper.get('[data-testid="kv-remove"]').trigger("click");
    expect(design.activeControlDrafts[path(single)]).toBeUndefined();
    expect(wrapper.find('[data-testid="save-error"]').exists()).toBe(false);
    expect(design.activeControlDrafts[path(batch)]?.error).toBe("invalid");
    await wrapper.get('[data-testid="bulk-edit-query"]').trigger("click"); await flushPromises();
    const body = new DOMWrapper(document.body);
    await body.get('[data-testid="bulk-text"]').setValue("component=one\nreplacement=two\nretained=next");
    await body.get('[data-testid="bulk-confirm-delete"]').setValue(true);
    await body.get('[data-testid="bulk-apply"]').trigger("click");
    expect(design.activeControlDrafts[path(batch)]).toBeUndefined();
    expect(design.activeControlDrafts[path(component)]?.error).toBe("invalid");
    await wrapper.get('[data-testid="parameter-details-query-0"]').trigger("click");
    const select = wrapper.findAllComponents(Select).find(item => item.attributes("data-testid") === "parameter-component-query-0")!;
    select.vm.$emit("update:value",current.components.find(item => item.kind==="parameter")!.id);
    await flushPromises();
    expect(design.activeControlDrafts[path(component)]).toBeUndefined();
    expect(design.activeControlDrafts[path(replacement)]?.error).toBe("invalid");
    await wrapper.get('[data-testid="editor-path"]').setValue("/new?retained=next");
    await wrapper.get('[data-testid="address-replace"]').trigger("click");
    expect(design.activeControlDrafts[path(replacement)]).toBeUndefined();
    expect(design.activeControlDrafts[path(retained)]?.value).toBe('["preserved"]');
    await saveEditorFromUi(wrapper, editor);
    expect((await current.api.apiGet(current.apiLocator)).api.contract.request.query).toEqual(request.query);
  });

  it("keeps the original parameter draft while editing rules and fills an explicit empty query value", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-rule-field-${randomUUID()}`));
    const editor = await createEditor(current);
    const request = editor.api!.contract.request;
    request.query = [{ kind: "inline", name: "qty", id: randomUUID(), required: false, enabled: true, description: "quantity",
      schema: { kind: "scalar", type: "integer", minimum: 1, maximum: 5 } }];
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    await wrapper.get('[data-testid="field-constraints"]').trigger("click");
    await wrapper.get('[data-testid="rule-max"]').setValue("9");
    expect(request.query[0]).toMatchObject({ schema: { maximum: 5 } });
    await wrapper.get('[data-testid="rule-apply"]').trigger("click");
    expect(request.query[0]).toMatchObject({ schema: { maximum: 9 } });
    await wrapper.get('[data-testid="field-values"]').trigger("click");
    await wrapper.get('[data-testid="sample-above"]').trigger("click");
    expect(request.query[0]?.value).toBe("10");
    expect(wrapper.get('[data-testid="field-warning"]').text()).toContain("1～9");
    await wrapper.get('[data-testid="field-values"]').trigger("click");
    await wrapper.get('[data-testid="sample-empty"]').trigger("click");
    expect(request.query[0]?.value).toBe("");
  });

  it("批量编辑查询保留引用、停用项和同名参数的详情，删除前确认并可取消", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-bulk-${randomUUID()}`));
    const editor = await createEditor(current);
    const request = editor.api!.contract.request;
    const reference = request.query.find(item => item.kind === "componentRef")!;
    const entry = (value: string, enabled = true): ParameterBinding => ({
      kind: "inline", id: randomUUID(), name: "tag", schema: { kind: "scalar", type: "string" },
      required: true, enabled, value, description: value,
    });
    const first = entry("first"), second = entry("second"), disabled = entry("skip", false), multiline = entry("a\nb");
    request.query = [reference, first, disabled, second, multiline];
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    const open = async () => {
      await wrapper.get('[data-testid="bulk-edit-query"]').trigger("click"); await flushPromises();
      return new DOMWrapper(document.body);
    };
    const modal = await open();
    const text = () => modal.get<HTMLTextAreaElement>('[data-testid="bulk-text"]');
    const apply = () => modal.get('[data-testid="bulk-apply"]');
    expect(text().element.value).toBe("tag=first\ntag=second");
    expect(modal.get('[data-testid="bulk-retained"]').text()).toContain("3");
    await text().setValue("tag=second\ninvalid");
    expect(modal.get('[role="alert"]').text()).toContain("2");
    expect(apply().attributes("disabled")).toBeDefined();
    await text().setValue("tag=second");
    expect(apply().attributes("disabled")).toBeDefined();
    await modal.get('[data-testid="bulk-cancel"]').trigger("click");
    expect(request.query).toEqual([reference, first, disabled, second, multiline]);
    await open();
    expect(text().element.value).toBe("tag=first\ntag=second");
    await text().setValue("tag=second\nempty=\nformula=a=b&x=1 ");
    await modal.get('[data-testid="bulk-confirm-delete"]').setValue(true);
    await apply().trigger("click");
    expect(request.query).toEqual([
      reference, disabled, second, multiline,
      expect.objectContaining({ name: "empty", value: "" }),
      expect.objectContaining({ name: "formula", value: "a=b&x=1 " }),
    ]);
    await saveEditorFromUi(wrapper, editor);
    expect((await current.api.apiGet(current.apiLocator)).api.contract.request.query).toEqual(request.query);
  });

  it("blocks invalid address saves and offers an explicit query replacement", async () => {
    const editor = await createEditor();
    const wrapper = await mountRequestEditor(editor);
    const path = wrapper.get('[data-testid="editor-path"]');
    await path.setValue('/new?tag=a&tag=b');
    await path.trigger('blur');
    expect(wrapper.get('[data-testid="save-btn"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="request-send-slot"]').attributes('aria-disabled')).toBe("true");
    await wrapper.get('[data-testid="address-replace"]').trigger('click');
    const current = editor.api!.contract.request;
    expect(current.path).toBe('/new');
    expect(current.query.filter(item => item.kind === 'inline' && item.enabled !== false && item.name === 'tag').map(item => item.value)).toEqual(['a','b']);
    expect(current.query.some(item => item.kind !== 'inline' && item.value === '42')).toBe(true);
    await path.setValue('/bad/../path');
    await expect(editor.save()).rejects.toThrow("request-address");
  });
  it("serializes duplicate clicks without discarding in-flight edits", async () => {
    const editor = await createEditor();
    const wrapper = await mountRequestEditor(editor);
    let resolve!: () => void;
    const gate = new Promise<void>(done => { resolve = done; });
    const handler = vi.spyOn(editor, "save").mockImplementation(async () => { await gate; return editor.api; });
    const button = wrapper.get('[data-testid="save-btn"]');
    await button.trigger('click');
    await button.trigger('click');
    resolve(); await flushPromises();
    expect(handler).toHaveBeenCalledOnce();
  });
  it("R7 restores the saved absence of a parameter value after typing and clearing", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-r7-parameter-baseline-${randomUUID()}`));
    const imported = await current.api.apiGet(current.apiLocator);
    const request = imported.api.contract.request;
    const binding = request.query[0];
    if (!binding) throw new Error("Expected imported query binding");
    delete binding.value;
    await current.api.apiSave(current.apiLocator, imported.api, imported.sourceApiRevision);
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    const input = wrapper.get('[data-testid="kv-value"]');
    await input.setValue("temporary");
    expect(editor.dirty).toBe(true);
    await input.setValue("");
    expect(editor.dirty).toBe(false);
    expect(Object.hasOwn(editor.api!.contract.request.query[0]!, "value")).toBe(false);
  });

  it("R7 restores absent values by binding identity in Debug and Design and advances each successful save baseline", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-r7-parameter-saves-${randomUUID()}`));
    const imported = await current.api.apiGet(current.apiLocator);
    const request = imported.api.contract.request;
    const parameter = current.components.find((item) => item.kind === "parameter");
    if (!parameter) throw new Error("Expected a parameter component");
    const absent = (kind: "inline" | "componentRef", name: string): ParameterBinding => kind === "inline"
      ? { kind, id: randomUUID(), name, schema: { kind: "scalar" as const, type: "string" as const }, required: false, enabled: true, description: "" }
      : { kind, id: randomUUID(), componentId: parameter.id, expectedKind: "parameter" as const, enabled: true };
    request.pathParams = [absent("inline", "path")];
    request.query = [absent("componentRef", "query"), { ...absent("inline", "empty"), value: "" }, { ...absent("inline", "nonempty"), value: "initial" }];
    request.headers = [absent("inline", "header")];
    request.cookies = [absent("inline", "cookie")];
    await current.api.apiSave(current.apiLocator, imported.api, imported.sourceApiRevision);
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    const activeRequest = editor.api!.contract.request;
    for (const [tab, key] of [["path", "pathParams"], ["query", "query"], ["header", "headers"], ["cookie", "cookies"]] as const) {
      await wrapper.get(`[data-testid="tab-${tab}"]`).trigger("click");
      const pane = wrapper.get(".ant-tabs-tabpane-active");
      const value = pane.get('[data-testid="kv-value"]');
      await value.setValue("changed");
      await value.setValue("");
      expect(Object.hasOwn(activeRequest[key][0]!, "value")).toBe(false);
    }
    expect(editor.dirty).toBe(false);

    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    const queryFields = () => wrapper.get(".ant-tabs-tabpane-active").findAll('[data-testid="kv-value"]');
    await queryFields()[1]!.setValue("changed");
    await queryFields()[1]!.setValue("");
    expect(activeRequest.query[1]!.value).toBe("");
    await queryFields()[2]!.setValue("");
    expect(activeRequest.query[2]!.value).toBe("");
    expect(editor.dirty).toBe(true);
    await queryFields()[2]!.setValue("initial");
    expect(editor.dirty).toBe(false);

    await queryFields()[0]!.setValue("saved by request");
    const requestSave = vi.spyOn(current.api, "apiRequestDraftSave");
    const pendingDraft = vi.spyOn(editor, "saveRequestDraft");
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    await requestMenuOption("save-request-btn").trigger("click");
    await vi.waitFor(() => expect(pendingDraft).toHaveBeenCalledOnce());
    await pendingDraft.mock.results[0]!.value;
    await flushPromises();
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    expect(requestSave.mock.calls[0]?.[1].query[0]?.value).toBe("saved by request");
    await queryFields()[0]!.setValue("");
    expect(activeRequest.query[0]!.value).toBe("");
    expect(editor.dirty).toBe(true);
    const fullSave = vi.spyOn(current.api, "apiSave");
    await saveEditorFromUi(wrapper, editor);
    expect(fullSave.mock.calls[0]?.[1].contract.request.query[0]?.value).toBe("");
    expect(Object.hasOwn(fullSave.mock.calls[0]![1].contract.request.headers[0]!, "value")).toBe(false);
    expect(editor.dirty).toBe(false);

    const workspace = useWorkspaceStore(current.api);
    await workspace.open(current.root);
    const design = useDesignStore(current.api, editor);
    design.load();
    const { i18n } = createI18nInstance();
    const designWrapper = mount(DesignPanel, { props: { editor, design, workspace, reportError: () => {} }, global: { plugins: [i18n] } });
    mountedWrappers.push(designWrapper);
    await designWrapper.get('[data-testid="design-contract-tab"]').trigger("click");
    const header = designWrapper.get('[data-testid="design-parameter-value-headers-0"]');
    await header.setValue("from design");
    expect(editor.dirty).toBe(true);
    await header.setValue("");
    expect(Object.hasOwn(activeRequest.headers[0]!, "value")).toBe(false);
    expect(editor.dirty).toBe(false);
  });

  it("invalidates a pending boundary decision across editors and keeps all cases on request-only save", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), "apicc-case-review-" + randomUUID()));
    const { api, apiLocator, secondApiLocator } = current;
    const saved = await api.apiGet(apiLocator);
    saved.api.contract.request = { protocol: "http", method: "POST", baseUrl: "https://example.test", path: "/orders",
      query: [], headers: [], cookies: [], pathParams: [], auth: { kind: "none" },
      body: { kind: "json", content: "4", schema: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } } };
    const row = planContractTests(saved.api).rows.find(r => r.rule === "maximum")!;
    saved.api.cases.push(...adoptContractRows([{ ...row, name: "原上界" }], randomUUID));
    const before = await api.apiSave(apiLocator, saved.api, saved.sourceApiRevision);
    const other = await api.apiGet(secondApiLocator);
    const editor = await createEditor(current);
    await editor.load(secondApiLocator);
    await editor.load(apiLocator);
    const wrapper = await mountRequestEditor(editor, current);
    const request = editor.api!.contract.request;
    if (request.protocol !== "http" || request.body.kind !== "json" || !request.body.schema) throw Error("JSON expected");
    request.body.schema.maximum = 50;
    const full = vi.spyOn(api, "apiSave"), partial = vi.spyOn(api, "apiRequestDraftSave");
    await wrapper.get('[data-testid="save-btn"]').trigger("click");
    await requestMenuOption("contract-impact").get('[data-suggestion="51"]').setValue(true);
    requestMenuOption("impact-confirm").element.click();
    await editor.load(secondApiLocator);
    await flushPromises();
    expect(full).not.toHaveBeenCalled();
    expect((await api.apiGet(secondApiLocator)).api).toEqual(other.api);
    await editor.load(apiLocator);
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    await requestMenuOption("save-request-btn").trigger("click");
    const review = requestMenuOption("contract-impact");
    expect(review.text()).toContain("原上界");
    expect(review.text()).toContain("100 → 50");
    expect(review.find("[data-suggestion]").exists()).toBe(false);
    expect(requestMenuOption("impact-confirm").text()).toContain("仅保存请求");
    await requestMenuOption("impact-confirm").trigger("click");
    expect(partial).toHaveBeenCalledOnce();
    await partial.mock.results[0]!.value;
    await flushPromises();
    const after = await api.apiGet(apiLocator);
    expect(after.api.contract.request).toMatchObject({ body: { schema: { maximum: 50 } } });
    expect(after.api.cases).toEqual(before.api.cases);
    expect(full).not.toHaveBeenCalled();
  });

  it("saves a request-only draft from the dedicated editor action", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task5-request-draft-${randomUUID()}`));
    const editor = await createEditor(current);
    const debug = useDebugStore(current.api, editor, () => ({ root: current.root, readOnly: false }));
    const wrapper = await mountRequestEditor(editor, current, undefined, debug);
    const casesBefore = JSON.parse(JSON.stringify(editor.api!.cases)) as unknown[];
    const saveDraft = vi.spyOn(editor, "saveRequestDraft");
    const saveApiDraft = vi.spyOn(current.api, "apiRequestDraftSave");
    const pathInput = wrapper.findAllComponents({ name: "AInput" })
      .find((component) => component.attributes("data-testid") === "editor-path");
    if (!pathInput) throw new Error("Request path input is missing");

    pathInput.vm.$emit("update:value", "/request-draft-only");
    await flushPromises();
    expect(editor.api!.contract.request.path).toBe("/request-draft-only");
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    await requestMenuOption("save-request-btn").trigger("click");
    await vi.waitFor(() => expect(saveDraft).toHaveBeenCalledOnce());
    await saveDraft.mock.results[0]!.value;
    await flushPromises();
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);

    expect(saveDraft).toHaveBeenCalledOnce();
    expect(saveApiDraft).toHaveBeenCalledOnce();
    expect(saveApiDraft.mock.calls[0]?.[1].path).toBe("/request-draft-only");
    expect(wrapper.find('[data-testid="save-error"]').exists()).toBe(false);
    const persisted = await current.api.apiGet(current.apiLocator);
    expect(persisted.api.contract.request.path).toBe("/request-draft-only");
    expect(persisted.api.cases).toEqual(casesBefore);

    const pendingRequest = JSON.parse(JSON.stringify(editor.api!.contract.request)) as NonNullable<typeof editor.api>["contract"]["request"];
    pendingRequest.path = "/needs-input";
    expect(debug.applyRestore({
      mode: "request",
      locator: current.apiLocator,
      request: pendingRequest,
      parameters: {},
      fields: [{ path: "request.path", status: "redacted", needsInput: true }],
    }, true, editor)).toBe(true);
    await flushPromises();
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    expect(requestMenuOption("save-request-btn").element.disabled).toBe(true);
    const sourceGeneration = editor.sessions[editor.activeKey!]!.generation;
    editor.evictProject(current.projectLocator, current.root);
    await editor.load(current.apiLocator);
    expect(editor.sessions[editor.activeKey!]!.generation).not.toBe(sourceGeneration);
    await flushPromises();
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    expect(requestMenuOption("save-request-btn").element.disabled).toBe(false);
    saveDraft.mockClear();
    await requestMenuOption("save-request-btn").trigger("click");
    await vi.waitFor(() => expect(saveDraft).toHaveBeenCalledOnce());
    expect(saveDraft).toHaveBeenCalledWith([]);
    await saveDraft.mock.results[0]!.value;
  });

  it("retires full and request-only save feedback on the next multipart edit", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-save-feedback-${randomUUID()}`));
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current, document.body);
    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await wrapper.get('input[value="multipart"]').setValue(true);
    await wrapper.get('[data-testid="body-add-field"]').trigger("click");
    const value = () => wrapper.get('[data-testid="body-field-value"]');
    const feedback = () => wrapper.find('[data-testid="save-feedback"]');
    await wrapper.get('[data-testid="body-field-name"]').setValue("note");
    await value().setValue("first");
    await saveEditorFromUi(wrapper, editor);
    expect(feedback().text()).toContain("已保存");
    expect(editor.dirty).toBe(false);
    await value().setValue("second");
    expect(wrapper.find('[data-testid="request-dirty"]').exists()).toBe(true);
    expect(feedback().exists()).toBe(false);

    editor.api!.contract.metadata.description = "pending description";
    const requestSave = vi.spyOn(editor, "saveRequestDraft");
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    await requestMenuOption("save-request-btn").trigger("click");
    await vi.waitFor(() => expect(requestSave).toHaveBeenCalledOnce());
    await requestSave.mock.results[0]!.value;
    await flushPromises();
    expect(feedback().text()).toContain("请求已保存，其他修改未保存");
    expect(editor.dirty).toBe(true);
    await value().setValue("third");
    expect(editor.dirty).toBe(true);
    expect(feedback().exists()).toBe(false);
    expect((await current.api.apiGet(current.apiLocator)).api.contract.request).toMatchObject({
      body: { kind: "multipart", entries: [expect.objectContaining({ name: "note", value: "second" })] },
    });
  });

  it("blocks protocol changes and request-only actions for pending request rules, not response drafts", async () => {
    const editor = await createEditor();
    const design = useDesignStore(fixture.api, editor);
    design.load();
    const wrapper = await mountRequestEditor(editor, fixture, document.body);
    await wrapper.setProps({ designControls: design });
    design.setControlDraft("contract.request.headers.current.schema.enum", "[", "invalid");
    await flushPromises();
    expect(wrapper.get('[data-testid="editor-protocol"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="request-more"]').trigger("click");
    expect(requestMenuOption("save-request-btn").element.disabled).toBe(true);
    design.setControlDraft("contract.responses.response.current.example.first", "{", "invalid");
    design.clearControlDrafts("contract.request");
    await flushPromises();
    expect(wrapper.get('[data-testid="editor-protocol"]').attributes("disabled")).toBeUndefined();
    expect(requestMenuOption("save-request-btn").element.disabled).toBe(false);
  });

  it("edits inline parameter schema and required at all four locations and persists them", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-parameters-${randomUUID()}`));
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("Seed API must use HTTP for parameter editing");
    const locations = [
      { name: "path", list: request.pathParams },
      { name: "query", list: request.query },
      { name: "header", list: request.headers },
      { name: "cookie", list: request.cookies },
    ] as const;

    for (const { name, list } of locations) {
      await wrapper.get(`[data-testid="tab-${name}"]`).trigger("click");
      await flushPromises();
      const index = list.length;
      await wrapper.get(`[data-testid="add-${name}"]`).trigger("click");
      await flushPromises();
      const key = wrapper.findAll('[data-testid="kv-key"]').at(-1);
      if (!key) throw new Error(`${name}: inline parameter row did not render`);
      await key.setValue(`required_${name}`);
      await wrapper.get(`[data-testid="parameter-details-${name}-${index}"]`).trigger("click");
      await wrapper.get(`[data-testid="parameter-required-${name}-${index}"]`).setValue(true);
      await wrapper.get(`[data-testid="parameter-schema-${name}-${index}"] [data-testid="schema-kind"]`).setValue("integer");
      const binding = list[index];
      expect(binding).toMatchObject({
        kind: "inline", name: `required_${name}`, required: true,
        schema: { kind: "scalar", type: "integer" },
      });
    }

    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    editor.evictProject(current.projectLocator, current.root);
    await editor.load(current.apiLocator);
    const reopened = editor.api!.contract.request;
    if (reopened.protocol !== "http") throw new Error("Saved request protocol changed");
    for (const { name, list } of [
      { name: "path", list: reopened.pathParams },
      { name: "query", list: reopened.query },
      { name: "header", list: reopened.headers },
      { name: "cookie", list: reopened.cookies },
    ]) {
      expect(list).toEqual(expect.arrayContaining([expect.objectContaining({
        kind: "inline", name: `required_${name}`, required: true,
        schema: { kind: "scalar", type: "integer" },
      })]));
    }
  });

  it("removes urlencoded fields and creates and edits a multipart file entry through persistence", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-form-${randomUUID()}`));
    const editor = await createEditor(current);
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("Seed API must use HTTP for form editing");
    request.body = { kind: "urlencoded", fields: [
      { id: randomUUID(), name: "remove-me", value: "old", enabled: true },
      { id: randomUUID(), name: "keep-me", value: "kept", enabled: true },
    ] };
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="body-remove-field-0"]').trigger("click");
    expect(request.body).toEqual({ kind: "urlencoded", fields: [expect.objectContaining({ name: "keep-me", value: "kept" })] });
    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    editor.evictProject(current.projectLocator, current.root);
    await editor.load(current.apiLocator);
    const afterUrlencodedSave = editor.api!.contract.request;
    if (afterUrlencodedSave.protocol !== "http") throw new Error("Saved request protocol changed");
    expect(afterUrlencodedSave.body).toEqual({ kind: "urlencoded", fields: [expect.objectContaining({ name: "keep-me", value: "kept" })] });

    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await flushPromises();
    await wrapper.get('input[value="multipart"]').setValue(true);
    await wrapper.get('[data-testid="body-add-field"]').trigger("click");
    await flushPromises();
    const entries = afterUrlencodedSave.body;
    if (entries.kind !== "multipart") throw new Error("Multipart editor did not create multipart body");
    const index = entries.entries.length - 1;
    await wrapper.get(`[data-testid="body-field-kind-${index}"]`).setValue("file");
    await wrapper.get(`[data-testid="body-file-pick-${index}"]`).trigger("click");
    await flushPromises();
    await wrapper.get(`[data-testid="body-file-content-type-${index}"]`).setValue("application/json");
    expect(entries.entries[index]).toMatchObject({
      kind: "file", file: { path: "C:/fixtures/request.json" }, contentType: "application/json",
    });
    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    editor.evictProject(current.projectLocator, current.root);
    await editor.load(current.apiLocator);
    const reopened = editor.api!.contract.request;
    if (reopened.protocol !== "http" || reopened.body.kind !== "multipart") throw new Error("Saved multipart request was not rehydrated");
    expect(reopened.body.entries).toEqual(expect.arrayContaining([expect.objectContaining({
      kind: "file", file: { path: "C:/fixtures/request.json" }, contentType: "application/json",
    })]));
  });

  it("edits all eight HTTP body variants through controls and saves, closes, and reopens each", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-eight-bodies-${randomUUID()}`));
    const editor = await createEditor(current);
    let wrapper = await mountRequestEditor(editor, current);
    const values: Record<string, object> = {
      none: { kind: "none" },
      json: { kind: "json", content: '{"kind":"json"}' },
      xml: { kind: "xml", content: "<body>xml</body>" },
      text: { kind: "text", content: "plain body" },
      graphql: { kind: "graphql", query: "query Task10b { item }", variables: '{"id":7}', operationName: "Task10b" },
      urlencoded: { kind: "urlencoded", fields: [expect.objectContaining({ name: "form-field", value: "saved-form" })] },
      multipart: { kind: "multipart", entries: [expect.objectContaining({ kind: "file", name: "upload", file: { path: "C:/fixtures/request.json" } })] },
      binary: { kind: "binary", file: { path: "C:/fixtures/request.json" }, contentType: "application/octet-stream" },
    };

    for (const kind of ["none", "json", "xml", "text", "graphql", "urlencoded", "multipart", "binary"] as const) {
      if (editor.api!.contract.request.protocol !== "http") throw new Error(`Expected HTTP before editing ${kind}`);
      await wrapper.get('[data-testid="tab-body"]').trigger("click");
      await wrapper.get(`input[value="${kind}"]`).setValue(true);
      await flushPromises();
      if (kind === "json" || kind === "xml" || kind === "text") {
        const content = kind === "json" ? '{"kind":"json"}' : kind === "xml" ? "<body>xml</body>" : "plain body";
        await wrapper.get('[data-testid="body-content"]').setValue(content);
      } else if (kind === "graphql") {
        await wrapper.get('[data-testid="body-graphql-query"]').setValue("query Task10b { item }");
        await wrapper.get('[data-testid="body-graphql-variables"]').setValue('{"id":7}');
        await wrapper.get('[data-testid="body-graphql-operation"]').setValue("Task10b");
      } else if (kind === "urlencoded") {
        await wrapper.get('[data-testid="body-add-field"]').trigger("click");
        await wrapper.get('[data-testid="body-field-name"]').setValue("form-field");
        await wrapper.get('[data-testid="body-field-value"]').setValue("saved-form");
      } else if (kind === "multipart") {
        await wrapper.get('[data-testid="body-add-field"]').trigger("click");
        await wrapper.get('[data-testid="body-field-name"]').setValue("upload");
        await wrapper.get('[data-testid="body-field-kind-0"]').setValue("file");
        await wrapper.get('[data-testid="body-file-pick-0"]').trigger("click");
        await flushPromises();
        await wrapper.get('[data-testid="body-file-content-type-0"]').setValue("application/octet-stream");
      } else if (kind === "binary") {
        await wrapper.get('[data-testid="body-binary-pick"]').trigger("click");
        await flushPromises();
        await wrapper.get('[data-testid="body-binary-content-type"]').setValue("application/octet-stream");
      }

      await saveEditorFromUi(wrapper, editor);
      await vi.waitFor(() => expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true));
      if (editor.api!.contract.request.protocol !== "http") throw new Error(`Saved request left HTTP while checking ${kind}`);
      const expected = JSON.parse(JSON.stringify(editor.api!.contract.request.body)) as unknown;
      expect(expected).toMatchObject(values[kind]);
      unmountTracked(wrapper);
      editor.evictProject(current.projectLocator, current.root);
      await editor.load(current.apiLocator);
      const reopened = editor.api!.contract.request;
      if (reopened.protocol !== "http") throw new Error(`Reopening ${kind} changed the request protocol`);
      expect(reopened.body).toEqual(expected);
      if (kind !== "binary") wrapper = await mountRequestEditor(editor, current);
    }
  });

  it("I12: continuous response-header typing keeps stable row identity, focus, and saved values across reorder", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-response-headers-${randomUUID()}`));
    const responseAsset = current.components.find((component) => component.kind === "response");
    if (!responseAsset || responseAsset.kind !== "response") throw new Error("Response component fixture missing");
    const responseLocator = { ...current.projectLocator, componentKind: "response" as const, componentId: responseAsset.id };
    responseAsset.definition.headers = { "Content-Type": "shared/type" };
    await current.api.componentSave(responseLocator, responseAsset);
    const editor = await createEditor(current);
    editor.api!.contract.responses = [{
      kind: "inline", id: randomUUID(), status: "200", description: "ok",
      headers: { "X-Original": "one", "X-Second": "two" },
      content: { "application/json": { examples: [] } },
    }];
    const wrapper = await mountRequestEditor(editor, current, document.body);
    await wrapper.get('[data-testid="response-pane-headers"]').trigger("click");
    const firstName = wrapper.get('[data-testid="response-header-name-0-0"]');
    expect((firstName.element as HTMLInputElement).disabled).toBe(false);
    await firstName.setValue("");
    expect(wrapper.find('[data-testid="response-header-error"]').exists()).toBe(true);
    const input = firstName.element as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);
    for (let index = 0; index < "Content-Type".length; index += 1) {
      input.value = "Content-Type".slice(0, index + 1);
      await firstName.trigger("input");
      expect(wrapper.get('[data-testid="response-header-name-0-0"]').element).toBe(input);
      expect(document.activeElement).toBe(input);
    }
    await firstName.trigger("change");
    expect(input.value).toBe("Content-Type");

    const secondName = wrapper.get('[data-testid="response-header-name-0-1"]');
    const secondInput = secondName.element as HTMLInputElement;
    secondInput.focus();
    expect(document.activeElement).toBe(secondInput);
    for (const value of ["1", "1A"]) {
      secondInput.value = value;
      await secondName.trigger("input");
      expect(wrapper.get('[data-testid="response-header-name-0-1"]').element).toBe(secondInput);
      expect(document.activeElement).toBe(secondInput);
      expect((wrapper.get('[data-testid="response-header-name-0-0"]').element as HTMLInputElement).value)
        .toBe("Content-Type");
    }
    await secondName.trigger("change");
    expect(secondInput.value).toBe("1A");
    await wrapper.get('[data-testid="response-header-value-0-0"]').setValue("application/json");
    // Committing a new key replaces the row. Keep typing in the live control.
    const renamed = wrapper.get('[data-testid="response-header-name-0-1"]');
    await renamed.setValue("content-type");
    expect(wrapper.find('[data-testid="response-header-error"]').exists()).toBe(true);
    await renamed.setValue("1A");
    await renamed.trigger("change");
    const inline = editor.api!.contract.responses[0];
    if (!inline || inline.kind !== "inline") throw new Error("Expected inline response");
    expect(inline.headers).toEqual({ "Content-Type": "application/json", "1A": "two" });

    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    editor.evictProject(current.projectLocator, current.root);
    await editor.load(current.apiLocator);
    await flushPromises();
    const response = editor.api!.contract.responses[0];
    expect(response?.kind === "inline" ? response.headers : null)
      .toEqual({ "Content-Type": "application/json", "1A": "two" });
    await wrapper.get('[data-testid="response-header-remove-0-1"]').trigger("click");
    if (!response || response.kind !== "inline") throw new Error("Expected reopened inline response");
    expect(response.headers).toEqual({ "Content-Type": "application/json" });

    await wrapper.get('[data-testid="response-header-name-0-0"]').setValue("");
    expect(wrapper.find('[data-testid="response-header-error"]').exists()).toBe(true);
    await wrapper.get('[data-testid="response-component-0"]').setValue(responseAsset.id);
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger('click');
    const referencedName = wrapper.get('[data-testid="response-header-name-0-0"]').element as HTMLInputElement;
    const ownerObservations = [{
      name: referencedName.value,
      value: (wrapper.get('[data-testid="response-header-value-0-0"]').element as HTMLInputElement).value,
      disabled: referencedName.disabled,
      error: wrapper.find('[data-testid="response-header-error"]').exists(),
    }];
    expect(editor.api!.contract.responses[0]).toEqual({
      kind: "componentRef", id: response.id, componentId: responseAsset.id, expectedKind: "response",
    });
    expect(await current.api.componentGet(responseLocator).then((component) =>
      component.kind === "response" ? component.definition.headers : null)).toEqual({ "Content-Type": "shared/type" });

    // Replace the binding through props, then switch a still-mounted editor to a legal same-ID response.
    editor.api!.contract.responses = [response];
    await flushPromises();
    await wrapper.get('[data-testid="response-header-name-0-0"]').setValue("");
    const second = await current.api.apiGet(current.secondApiLocator);
    second.api.contract.responses = [{
      kind: "inline", id: response.id, status: "200", description: "second owner",
      headers: { "Content-Type": "second/type" }, content: {},
    }];
    await current.api.apiSave(current.secondApiLocator, second.api, second.sourceApiRevision);
    const responseEditorElement = wrapper.get('[data-testid="response-editor"]').element;
    await editor.load(current.secondApiLocator);
    await flushPromises();
    expect(wrapper.get('[data-testid="response-editor"]').element).toBe(responseEditorElement);
    const secondOwnerName = wrapper.get('[data-testid="response-header-name-0-0"]').element as HTMLInputElement;
    ownerObservations.push({
      name: secondOwnerName.value,
      value: (wrapper.get('[data-testid="response-header-value-0-0"]').element as HTMLInputElement).value,
      disabled: secondOwnerName.disabled,
      error: wrapper.find('[data-testid="response-header-error"]').exists(),
    });
    await wrapper.get('[data-testid="response-header-name-0-0"]').setValue("");
    await editor.load(current.apiLocator);
    await flushPromises();
    const returnedName = wrapper.get('[data-testid="response-header-name-0-0"]').element as HTMLInputElement;
    ownerObservations.push({
      name: returnedName.value,
      value: (wrapper.get('[data-testid="response-header-value-0-0"]').element as HTMLInputElement).value,
      disabled: returnedName.disabled,
      error: wrapper.find('[data-testid="response-header-error"]').exists(),
    });
    expect(response.headers).toEqual({ "Content-Type": "application/json" });
    expect(second.api.contract.responses[0]).toMatchObject({ headers: { "Content-Type": "second/type" } });
    expect(ownerObservations).toEqual([
      { name: "Content-Type", value: "shared/type", disabled: true, error: false },
      { name: "Content-Type", value: "second/type", disabled: false, error: false },
      { name: "Content-Type", value: "application/json", disabled: false, error: false },
    ]);
  });

  it("keeps a referenced response read-only and saves shared response edits only in the asset owner UI", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-shared-response-${randomUUID()}`));
    const responseAsset = current.components.find((component) => component.kind === "response");
    if (!responseAsset || responseAsset.kind !== "response") throw new Error("Response component fixture missing");
    const responseLocator = { ...current.projectLocator, componentKind: "response" as const, componentId: responseAsset.id };
    const seededResponse = await current.api.componentGet(responseLocator);
    if (seededResponse.kind !== "response") throw new Error("Response fixture had wrong component kind");
    seededResponse.definition.headers = { "X-Shared": "before" };
    seededResponse.definition.content["application/json"] = { examples: [{
      kind: "inline", id: randomUUID(), name: "Shared example", value: { ok: true },
    }] };
    await current.api.componentSave(responseLocator, seededResponse);
    const second = await current.api.apiGet(current.secondApiLocator);
    second.api.contract.responses = [{ kind: "componentRef", id: randomUUID(), componentId: responseAsset.id, expectedKind: "response" }];
    await current.api.apiSave(current.secondApiLocator, second.api, second.sourceApiRevision);

    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    expect(editor.api!.contract.responses[0]).toMatchObject({ kind: "componentRef", componentId: responseAsset.id });
    await wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
    const exampleRow = wrapper.get('.example');
    expect((exampleRow.get("input").element as HTMLInputElement).disabled).toBe(true);
    expect((exampleRow.get("select").element as HTMLSelectElement).disabled).toBe(true);
    expect((exampleRow.get("textarea").element as HTMLTextAreaElement).disabled).toBe(true);
    expect((wrapper.get('[data-testid="response-example-add-0-application-json"]').element as HTMLButtonElement).disabled).toBe(true);

    await wrapper.get('[data-testid="assets-panel"] summary').trigger("click");
    await wrapper.get(`[data-testid="asset-component-select-response-${responseAsset.id}"]`).trigger("click");
    const definitionField = wrapper.get('[data-testid="asset-component-definition"]');
    const candidate = JSON.parse((definitionField.element as HTMLTextAreaElement).value) as {
      definition: { headers: Record<string, string>; content: Record<string, { examples: Array<{ name: string; value: unknown }> }> };
    };
    candidate.definition.headers["X-Owner-Edit"] = "through manager";
    candidate.definition.content["application/json"]!.examples[0]!.name = "Owner saved example";
    await definitionField.setValue(JSON.stringify(candidate, null, 2));
    const componentSave = vi.spyOn(current.api, "componentSave");
    await wrapper.get('[data-testid="asset-component-save"]').trigger("click");
    const componentSaveTask = componentSave.mock.results[0]?.value as Promise<unknown> | undefined;
    if (!componentSaveTask) throw new Error("Owner save did not invoke the real componentSave API");
    await componentSaveTask;
    await vi.waitFor(() => expect(wrapper.find('[data-testid="asset-feedback"]').text()).toBe("资产已保存"));
    const savedComponent = await current.api.componentGet(responseLocator);
    expect(savedComponent.kind === "response" ? savedComponent.definition.headers : null).toMatchObject({ "X-Owner-Edit": "through manager" });

    unmountTracked(wrapper);
    editor.evictProject(current.projectLocator, current.root);
    const firstReopened = await createEditor(current);
    expect(firstReopened.api!.contract.responses[0]).toMatchObject({ kind: "componentRef", componentId: responseAsset.id });
    const firstWrapper = await mountRequestEditor(firstReopened, current);
    expect(firstWrapper.text()).toContain("200 · ok");
    const firstHeaderNames = firstWrapper.findAll('[data-testid^="response-header-name-0-"]')
      .map((input) => (input.element as HTMLInputElement).value);
    const firstOwnerHeader = firstHeaderNames.indexOf("X-Owner-Edit");
    expect(firstOwnerHeader).toBeGreaterThanOrEqual(0);
    expect((firstWrapper.get(`[data-testid="response-header-value-0-${firstOwnerHeader}"]`).element as HTMLInputElement).value)
      .toBe("through manager");
    const secondEditor = await createEditor(current);
    await secondEditor.load(current.secondApiLocator);
    expect(secondEditor.api!.contract.responses[0]).toMatchObject({ kind: "componentRef", componentId: responseAsset.id });
    const secondWrapper = await mountRequestEditor(secondEditor, current);
    expect(secondWrapper.text()).toContain("200 · ok");
    const secondHeaderNames = secondWrapper.findAll('[data-testid^="response-header-name-0-"]')
      .map((input) => (input.element as HTMLInputElement).value);
    const secondOwnerHeader = secondHeaderNames.indexOf("X-Owner-Edit");
    expect(secondOwnerHeader).toBeGreaterThanOrEqual(0);
    expect((secondWrapper.get(`[data-testid="response-header-value-0-${secondOwnerHeader}"]`).element as HTMLInputElement).value)
      .toBe("through manager");
    expect(await current.api.apiGet(current.apiLocator).then((detail) => detail.api.contract.responses[0])).toMatchObject({ componentId: responseAsset.id });
    expect(await current.api.apiGet(current.secondApiLocator).then((detail) => detail.api.contract.responses[0])).toMatchObject({ componentId: responseAsset.id });
  });

  it("edits boolean and schema-valued additionalProperties and persists the nested schema", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-additional-schema-${randomUUID()}`));
    const editor = await createEditor(current);
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw new Error("Seed API must use HTTP for schema editing");
    request.body = { kind: "json", content: "{}", schema: {
      kind: "object", properties: {}, required: [], additionalProperties: false, default: false,
    } };
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await flushPromises();
    await openSchema(wrapper);
    const defaultEditor = wrapper.get('[data-testid="schema-default"]');
    expect((defaultEditor.element as HTMLTextAreaElement).value).toBe("false");
    await defaultEditor.setValue('""');
    await applySchema(wrapper);
    expect(request.body).toMatchObject({ kind: "json", schema: { kind: "object", default: "" } });
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue("");
    await applySchema(wrapper);
    if (request.body.kind !== "json" || request.body.schema?.kind !== "object") throw new Error("Edited object schema was not retained");
    expect(Object.hasOwn(request.body.schema, "default")).toBe(false);
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue('""');
    await applySchema(wrapper);

    await wrapper.get('[data-testid="schema-add-child"]').trigger("click");
    await wrapper.get('[data-testid="schema-property-name"]').setValue("__proto__");
    await wrapper.get('[data-testid="schema-property-add"]').trigger("click");
    if (request.body.kind !== "json" || request.body.schema?.kind !== "object") throw new Error("Edited object schema was not retained");
    expect(Object.hasOwn(request.body.schema.properties, "__proto__")).toBe(true);
    expect(request.body.schema.properties["__proto__"]).toEqual({ kind: "scalar", type: "string" });

    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-additional-mode"]').setValue("true");
    await applySchema(wrapper);
    expect(request.body).toMatchObject({ kind: "json", schema: { kind: "object", additionalProperties: true } });
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-additional-mode"]').setValue("schema");
    await applySchema(wrapper);
    await wrapper.get('[data-path="$.*"] [data-testid="schema-kind"]').setValue("integer");
    expect(request.body).toMatchObject({ kind: "json", schema: { kind: "object", additionalProperties: { kind: "scalar", type: "integer" } } });

    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    editor.evictProject(current.projectLocator, current.root);
    await editor.load(current.apiLocator);
    const reopened = editor.api!.contract.request;
    if (reopened.protocol !== "http" || reopened.body.kind !== "json") throw new Error("Saved JSON schema was not rehydrated");
    expect(reopened.body.schema).toMatchObject({ kind: "object", additionalProperties: { kind: "scalar", type: "integer" }, default: "" });
    if (reopened.body.schema?.kind !== "object") throw new Error("Saved object schema was not rehydrated");
    expect(Object.hasOwn(reopened.body.schema.properties, "__proto__")).toBe(true);
    expect(reopened.body.schema.properties["__proto__"]).toEqual({ kind: "scalar", type: "string" });
  });

  it("resolves project model and typed component references in the mounted editor", async () => {
    const editor = await createEditor();
    const wrapper = await mountRequestEditor(editor);
    const parameter = fixture.components.find((component) => component.kind === "parameter");
    const auth = fixture.components.find((component) => component.kind === "auth");
    const response = fixture.components.find((component) => component.kind === "response");
    const example = fixture.components.find((component) => component.kind === "example");
    if (!parameter || parameter.kind !== "parameter" || !auth || auth.kind !== "auth"
      || !response || response.kind !== "response" || !example || example.kind !== "example") throw new Error("Missing fixture components");
    const queryTab = wrapper.get('[data-testid="tab-query"]');
    await queryTab.trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="parameter-details-query-0"]').trigger("click");
    expect(wrapper.get('[data-testid="parameter-component-query-0"]').text()).toContain(parameter.name);
    expect((wrapper.get('[data-testid="response-component-0"]').element as HTMLSelectElement).value).toBe(response.id);
    const modelReferences = await fixture.api.assetReferences(fixture.projectLocator, fixture.model.id);
    expect(new Set(modelReferences.map((item) => item.ownerId))).toEqual(new Set([fixture.apiLocator.apiId, fixture.secondApiLocator.apiId]));
    expect(await fixture.api.assetReferences(fixture.projectLocator, parameter.id)).toEqual(expect.arrayContaining([expect.objectContaining({ ownerId: fixture.apiLocator.apiId })]));
    expect(await fixture.api.assetReferences(fixture.projectLocator, auth.id)).toEqual(expect.arrayContaining([expect.objectContaining({ ownerId: fixture.apiLocator.apiId })]));
    expect(await fixture.api.assetReferences(fixture.projectLocator, response.id)).toEqual(expect.arrayContaining([expect.objectContaining({ ownerId: fixture.apiLocator.apiId })]));
    expect(await fixture.api.assetReferences(fixture.projectLocator, example.id)).toEqual(expect.arrayContaining([expect.objectContaining({ ownerId: fixture.secondApiLocator.apiId })]));
    await wrapper.get('[data-testid="asset-component-select-response-' + response.id + '"]').trigger("click");
    const definitionField = wrapper.get('[data-testid="asset-component-definition"]');
    const componentDefinition = JSON.parse((definitionField.element as HTMLTextAreaElement).value) as { definition: { status: string } };
    const store = wrapper.props("assets") as ReturnType<typeof useAssetsStore>;
    const saveResponse = vi.spyOn(store, "saveComponent");
    const deleteResponse = vi.spyOn(store, "deleteAsset");
    componentDefinition.definition.status = "201";
    await definitionField.setValue(JSON.stringify(componentDefinition, null, 2));
    await wrapper.get('[data-testid="asset-component-save"]').trigger("click");
    await vi.waitFor(() => expect(saveResponse).toHaveBeenCalledOnce());
    await saveResponse.mock.results[0]!.value;
    await flushPromises();
    expect(wrapper.get('[data-testid="asset-feedback"]').text()).toBe("资产已保存");
    const savedResponse = await fixture.api.componentGet({ ...fixture.projectLocator, componentKind: "response", componentId: response.id });
    expect(savedResponse.kind === "response" ? savedResponse.definition.status : "").toBe("201");
    await flushPromises();
    expect(wrapper.text()).toContain("201 · ok");
    expect(await fixture.api.assetReferences(fixture.projectLocator, response.id)).toEqual(expect.arrayContaining([expect.objectContaining({ ownerId: fixture.apiLocator.apiId })]));
    await wrapper.get('[data-testid="asset-component-delete"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
    await vi.waitFor(() => expect(deleteResponse).toHaveBeenCalledOnce());
    await deleteResponse.mock.results[0]!.value;
    await flushPromises();
    expect(wrapper.get('[data-testid="asset-error"]').text()).toContain("资产仍被");
    expect(wrapper.get('[data-testid="asset-error"]').text()).toContain(fixture.apiLocator.apiId);

    const body = editor.api!.contract.request;
    if (body.protocol !== "http") throw new Error("Seed API must use HTTP for model editor test");
    body.body = { kind: "json", content: "", schema: { kind: "modelRef", modelId: fixture.model.id } };
    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="body-structure"]').trigger("click");
    const bodySchema = wrapper.get('[data-testid="body-schema"]');
    await openSchema(bodySchema);
    const modelEditor = bodySchema.find('[data-testid="schema-model-ref"]');
    expect(modelEditor.exists()).toBe(true);
    expect((modelEditor.element as HTMLSelectElement).value).toBe(fixture.model.id);
  });

  it("edits every ApiAsset metadata field in the mounted editor and persists across slot eviction and reload", async () => {
    const editor = await createEditor();
    const wrapper = await mountRequestEditor(editor);
    await flushPromises();

    await wrapper.get('[data-testid="asset-metadata-toggle"]').trigger("click");
    const metadataName = wrapper.get('[data-testid="asset-metadata-name"]');
    expect((metadataName.element as HTMLInputElement).value).toBe(editor.api!.contract.metadata.name);
    await metadataName.setValue("订单详情 v2");
    await wrapper.get('[data-testid="asset-metadata-description"]').setValue("完整订单明细");
    await wrapper.get('[data-testid="asset-metadata-tags"]').setValue("订单, 详情, v2");
    await wrapper.get('[data-testid="asset-metadata-version"]').setValue("2.4.1");
    const status = wrapper.findAllComponents({ name: "ASelect" })
      .find((component) => component.attributes("data-testid") === "asset-metadata-status");
    if (!status) throw new Error("ApiAsset metadata status selector is missing");
    status.vm.$emit("update:value", "published");
    await saveEditorFromUi(wrapper, editor);
    await vi.waitFor(() => expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true));
    const saveError = wrapper.find('[data-testid="save-error"]');
    expect(saveError.exists() ? saveError.text() : "").toBe("");
    expect(editor.dirty).toBe(false);

    unmountTracked(wrapper);
    editor.evictProject(fixture.projectLocator, root);
    await editor.load(fixture.apiLocator);
    expect(editor.api!.contract.metadata).toMatchObject({
      name: "订单详情 v2", description: "完整订单明细", tags: ["订单", "详情", "v2"],
      version: "2.4.1", status: "published",
    });
  });

  it("preserves asset drafts across refresh and blocks an external same-ID replacement until it is acknowledged", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-r7-asset-refresh-${randomUUID()}`));
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    const assets = wrapper.props("assets") as ReturnType<typeof useAssetsStore>;
    const parameter = current.components.find((item) => item.kind === "parameter");
    if (!parameter) throw new Error("Expected a parameter component");
    await wrapper.get(`[data-testid="asset-component-select-${parameter.kind}-${parameter.id}"]`).trigger("click");
    await wrapper.get('[data-testid="asset-model-name"]').setValue("unsaved model text");
    const rawDraft = JSON.stringify({ ...parameter, name: "unsaved component text" }, null, 2);
    await wrapper.get('[data-testid="asset-component-definition"]').setValue(rawDraft);
    await assets.load(current.projectLocator);
    await flushPromises();
    expect((wrapper.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("unsaved model text");
    expect((wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).toBe(rawDraft);

    await current.api.modelSave({ ...current.projectLocator, modelId: current.model.id }, { ...current.model, name: "external model" });
    await current.api.componentSave({ ...current.projectLocator, componentKind: parameter.kind, componentId: parameter.id }, { ...parameter, name: "external component" });
    await assets.load(current.projectLocator);
    await flushPromises();
    expect((wrapper.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("unsaved model text");
    expect((wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).toBe(rawDraft);
    expect(wrapper.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="asset-model-use-saved"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
    await wrapper.get('[data-testid="asset-component-use-saved"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-testid="dialog-confirm"]').trigger("click");
    expect((wrapper.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("external model");
    expect((wrapper.get('[data-testid="asset-component-definition"]').element as HTMLTextAreaElement).value).toContain("external component");
  });

  it("creates, edits, and reopens models and all four component kinds through the mounted asset manager", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-assets-${randomUUID()}`));
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="assets-panel"] summary').trigger("click");

    const modelSaveApi = vi.spyOn(current.api, "modelSave");
    const modelName = wrapper.get('[data-testid="asset-model-name"]');
    await modelName.setValue("UI edited shared model");
    await wrapper.get('[data-testid="assets-panel"] [data-path="$.id"] [data-testid="schema-kind"]').setValue("integer");
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click");
    const firstModelSave = modelSaveApi.mock.results[0]?.value as Promise<unknown> | undefined;
    if (!firstModelSave) throw new Error("Model editor did not invoke the real modelSave API");
    await firstModelSave;
    await vi.waitFor(() => expect(wrapper.find('[data-testid="asset-feedback"]').text()).toBe("资产已保存"));
    const savedModel = await current.api.modelGet({ ...current.projectLocator, modelId: current.model.id });
    expect(savedModel.name).toBe("UI edited shared model");
    expect(savedModel.schema).toMatchObject({ kind: "object", properties: { id: { kind: "scalar", type: "integer" } } });
    expect(await current.api.assetReferences(current.projectLocator, current.model.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ ownerId: current.apiLocator.apiId }),
      expect.objectContaining({ ownerId: current.secondApiLocator.apiId }),
    ]));

    const createModel = vi.spyOn(current.api, "modelCreate");
    await wrapper.get('[data-testid="asset-model-add"]').trigger("click");
    expect(createModel).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="asset-model-name"]').setValue("UI saved model");
    modelSaveApi.mockClear();
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click");
    expect(modelSaveApi).not.toHaveBeenCalled();
    const secondModelSave = createModel.mock.results[0]?.value as Promise<unknown> | undefined;
    if (!secondModelSave) throw new Error("New model save did not invoke the real modelCreate API");
    await secondModelSave;
    await vi.waitFor(() => expect(wrapper.find('[data-testid="asset-feedback"]').text()).toBe("资产已保存"));

    const createdKinds = ["parameter", "auth", "response", "example"] as const;
    const createComponent = vi.spyOn(current.api, "componentCreate");
    const saveComponent = vi.spyOn(current.api, "componentSave");
    for (const kind of createdKinds) {
      const existing = wrapper.findAll(`button[data-testid^="asset-component-select-${kind}-"]`);
      await wrapper.get('[data-testid="asset-component-kind"]').setValue(kind);
      const addButton = wrapper.get('[data-testid="asset-component-add"]');
      expect(addButton.attributes("disabled"), `${kind}: add should be writable`).toBeUndefined();
      createComponent.mockClear();
      await addButton.trigger("click");
      expect(createComponent).not.toHaveBeenCalled();
      const choices = wrapper.findAll(`button[data-testid^="asset-component-select-${kind}-"]`);
      expect(choices, `${kind}: created component should appear in the list`).toHaveLength(existing.length + 1);
      await choices[choices.length - 1]!.trigger("click");
      await flushPromises();
      const definition = wrapper.get('[data-testid="asset-component-definition"]');
      const asset = JSON.parse((definition.element as HTMLTextAreaElement).value) as {
        id: string; kind: typeof kind; name: string; description: string; definition: Record<string, unknown>;
      };
      expect(wrapper.get('button[data-testid^="asset-component-select-"][aria-pressed="true"]').attributes("data-testid"), kind)
        .toBe(`asset-component-select-${asset.kind}-${asset.id}`);
      asset.name = `UI ${kind} edited`;
      if (kind === "parameter") asset.definition.name = "ui-query";
      if (kind === "response") asset.definition.status = "202";
      if (kind === "example") asset.definition.name = "ui-example";
      await definition.setValue(JSON.stringify(asset, null, 2));
      saveComponent.mockClear();
      await wrapper.get('[data-testid="asset-component-save"]').trigger("click");
      expect(saveComponent).not.toHaveBeenCalled();
      expect(createComponent).toHaveBeenCalledOnce();
      expect(createComponent).toHaveBeenCalledWith(current.projectLocator, expect.objectContaining({ kind, name: asset.name }));
      const created = await createComponent.mock.results[0]!.value;
      await flushPromises();
      expect(wrapper.find('[data-testid="asset-error"]').exists() ? wrapper.get('[data-testid="asset-error"]').text() : "", kind).toBe("");
      await vi.waitFor(() => expect(wrapper.find('[data-testid="asset-feedback"]').text()).toBe("资产已保存"));
      const saved = await current.api.componentGet({ ...current.projectLocator, componentKind: kind, componentId: created.id });
      expect(saved).toMatchObject({ kind, name: `UI ${kind} edited` });
      if (saved.kind === "parameter") expect(saved.definition.name).toBe("ui-query");
      if (saved.kind === "response") expect(saved.definition.status).toBe("202");
      if (saved.kind === "example") expect(saved.definition.name).toBe("ui-example");
    }

    const reopenedAssets = useAssetsStore(current.api, () => ({ root: current.root, readOnly: false }));
    await reopenedAssets.load(current.projectLocator);
    expect(reopenedAssets.models.some((item) => item.name === "UI saved model")).toBe(true);
    for (const kind of createdKinds) expect(reopenedAssets.components).toContainEqual(expect.objectContaining({ kind, name: `UI ${kind} edited` }));
  });

  it("binds credentials from a shared auth component manager without storing the value in either API", async () => {
    const ownedRoot = mkdtempSync(join(tmpdir(), 'apicc-auth-capture-')), expectedRoot = realpathSync(ownedRoot);
    onTestFinished(() => {
      const resolved = realpathSync(ownedRoot);
      if (resolved !== expectedRoot || dirname(resolved) !== realpathSync(tmpdir()) || !basename(resolved).startsWith('apicc-auth-capture-')) throw new Error('Owned fixture cleanup path changed');
      rmSync(resolved, { recursive: true, force: true });
    });
    const current = await contractAssetEditorFixture(createMemoryApi({ root: ownedRoot }), ownedRoot);
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    await wrapper.get('[data-testid="assets-panel"] summary').trigger("click");
    await wrapper.get('[data-testid="asset-component-kind"]').setValue("auth");
    const create = vi.spyOn(current.api, "componentCreate");
    await wrapper.get('[data-testid="asset-component-add"]').trigger("click");
    expect(create).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="credential-save"]').exists()).toBe(false);
    await wrapper.get('[data-testid="asset-component-save"]').trigger("click");
    const createdPromise = create.mock.results[0]?.value as Promise<Awaited<ReturnType<typeof current.api.componentCreate>>> | undefined;
    if (!createdPromise) throw new Error("Auth component creation did not reach the API");
    const created = await createdPromise;
    if (created.kind !== "auth" || created.definition.kind !== "bearer") throw new Error("New auth component must expose a formal bearer SecretRef");
    await flushPromises();

    expect(wrapper.find('[data-testid="credential-editor"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="credential-value"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="credential-warning"]').text()).toContain("本地脚本");
    const secretValue = "synthetic-component-token";
    await wrapper.get('[data-testid="credential-value"]').setValue(secretValue);
    const failedCredentialPut = vi.spyOn(current.api, "credentialPut").mockResolvedValueOnce({
      ok: false,
      error: { code: "CREDENTIAL_SAVE_FAILED", refId: created.definition.token.id, message: "Credential vault write failed: " + secretValue },
    });
    await wrapper.get('[data-testid="credential-save"]').trigger("click");
    const failedPutTask = failedCredentialPut.mock.results[0]?.value as Promise<unknown> | undefined;
    if (!failedPutTask) throw new Error("Credential save did not invoke credentialPut for the failed-write case");
    await failedPutTask;
    await vi.waitFor(() => expect(wrapper.get('[data-testid="credential-error"]').text()).toContain("无法保存凭据"));
    expect(wrapper.text()).not.toContain(secretValue);
    expect(wrapper.text()).not.toContain("Credential vault write failed");
    expect(wrapper.find('[data-testid="credential-saved"]').exists()).toBe(false);
    expect((wrapper.get('[data-testid="credential-value"]').element as HTMLInputElement).value).toBe(secretValue);
    expect(await current.api.credentialStatus({ locator: current.projectLocator, ref: created.definition.token })).toEqual({ ok: true, status: "missing" });
    failedCredentialPut.mockRestore();

    const credentialPut = vi.spyOn(current.api, "credentialPut");
    await wrapper.get('[data-testid="credential-save"]').trigger("click");
    const putTask = credentialPut.mock.results[0]?.value as Promise<unknown> | undefined;
    if (!putTask) throw new Error("Credential save did not invoke the real credentialPut API");
    await putTask;
    await vi.waitFor(() => expect(wrapper.find('[data-testid="credential-saved"]').exists()).toBe(true));
    expect(await current.api.credentialStatus({ locator: current.projectLocator, ref: created.definition.token })).toEqual({ ok: true, status: "available" });

    const originalAuth = (await current.api.apiGet(current.apiLocator)).api.contract.request.auth;
    expect(originalAuth.kind).toBe("componentRef");
    const binding = { kind: "componentRef", componentId: created.id, expectedKind: "auth" } as const;
    const firstRequest = editor.api!.contract.request;
    firstRequest.auth = binding;
    expect(editor.dirty).toBe(true);
    const failedFileSave = vi.spyOn(current.api, "apiSave").mockRejectedValueOnce(new Error("API file save failed after credential put"));
    const originalSave = editor.save.bind(editor);
    let failedSaveTask: ReturnType<typeof originalSave> | null = null;
    editor.save = () => {
      failedSaveTask = originalSave();
      return failedSaveTask;
    };
    try {
      await wrapper.get('[data-testid="save-btn"]').trigger("click");
      if (!failedSaveTask) throw new Error("API save button did not invoke the real editor.save action");
      await expect(failedSaveTask).rejects.toThrow("API file save failed after credential put");
      expect(JSON.stringify(failedFileSave.mock.calls)).not.toContain(secretValue);
    } finally {
      editor.save = originalSave;
      failedFileSave.mockRestore();
    }
    await vi.waitFor(() => expect(wrapper.get('[data-testid="save-error"]').text()).toContain("API file save failed after credential put"));
    expect(wrapper.find('[data-testid="credential-saved"]').exists()).toBe(true);
    expect(editor.dirty).toBe(true);
    const beforeFileRetry = await current.api.apiGet(current.apiLocator);
    expect(beforeFileRetry.api.contract.request.auth).toEqual(originalAuth);
    expect(beforeFileRetry.api.contract.request.auth).not.toEqual(binding);

    await saveEditorFromUi(wrapper, editor);
    expect(editor.dirty).toBe(false);
    expect(wrapper.find('[data-testid="credential-saved"]').exists()).toBe(true);
    const secondDetail = await current.api.apiGet(current.secondApiLocator);
    secondDetail.api.contract.request.auth = binding;
    await current.api.apiSave(current.secondApiLocator, secondDetail.api, secondDetail.sourceApiRevision);
    const firstSaved = await current.api.apiGet(current.apiLocator);
    const secondSaved = await current.api.apiGet(current.secondApiLocator);
    expect(firstSaved.api.contract.request.auth).toEqual(binding);
    expect(secondSaved.api.contract.request.auth).toEqual(binding);
    expect(JSON.stringify(firstSaved.api.contract.request.auth)).not.toContain(secretValue);
    expect(JSON.stringify(secondSaved.api.contract.request.auth)).not.toContain(secretValue);
    expect(JSON.stringify(await current.api.componentGet({ ...current.projectLocator, componentKind: "auth", componentId: created.id }))).not.toContain(secretValue);
    expect(JSON.stringify(editor.api)).not.toContain(secretValue);
    expect(JSON.stringify(editor.sessions)).not.toContain(secretValue);
    const storedValues = Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index) ?? "") ?? "");
    expect(storedValues.join("\n")).not.toContain(secretValue);
    // Keep the same persisted auth project; only the external host DTO/settings boundary uses a fixture.
    const session = createSession(); await session.open(current.root);
    const sources = createDesktopAiSources({ session }), host = createAiBusinessFixture(), owner = {};
    let captured: Awaited<ReturnType<typeof sources.capture>> | undefined, projectedMessages: unknown;
    const inspect = vi.spyOn(current.api, "aiInspectChoices").mockImplementation(async input => {
      if (input.operation !== 'capture') throw new Error('Expected actual capture');
      captured = await sources.capture({ ...input.input, bodySelection: [] }, new AbortController().signal, owner);
      const catalog = inspectAiContextChoices({ ...captured.business, snapshot: captured.snapshot, context: captured.snapshot.context,
        source: captured.source, currentDraft: captured.currentDraft, bodySelection: [] });
      const dto = await host.api.aiInspectChoices(input);
      const items = catalog.evidence.map(({ id, kind, location, state }) => ({ id, kind, location, state }));
      return { ...dto, source: catalog.source, evidence: { ...dto.evidence, items, total: items.length, selectable: items.length, returned: items.length, omitted: 0, complete: true } };
    });
    const prepare = vi.spyOn(current.api, "aiPrepareAssistance").mockImplementation(async input => {
      if (!captured) throw new Error('Real capture required before prepare');
      const projected = prepareAiContext({ ...captured.business, snapshot: captured.snapshot, context: captured.snapshot.context,
        source: captured.source, currentDraft: captured.currentDraft, bodySelection: input.bodySelection });
      projectedMessages = projected.messages;
      const dto = await host.api.aiPrepareAssistance(input);
      return { ...dto, preview: { ...dto.preview, purpose: projected.purpose, bytes: projected.bytes, source: projected.source,
        evidence: projected.evidence, included: projected.included, omitted: projected.omitted, redaction: projected.redaction } };
    });
    const aiSuggest = vi.spyOn(current.api, "aiSuggest"), start = vi.spyOn(current.api, "aiStart");
    const ai = createAiStore({ api: current.api, editor, storage: localStorage });
    await ai.fetchSuggestions();
    expect(ai.businessError).toBeNull(); expect(ai.outboundPreview).not.toBeNull();
    expect(inspect).toHaveBeenCalledWith({ operation: 'capture', input: expect.objectContaining({ currentDraft: expect.objectContaining({ contract: expect.objectContaining({ request: expect.objectContaining({ auth: binding }) }) }) }) });
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ choicesId: expect.any(String), bodySelection: [], selection: expect.objectContaining({ business: expect.objectContaining({ purpose: 'case-suggestion', target: expect.objectContaining({ apiId: current.apiLocator.apiId }) }) }) }));
    expect(ai.outboundPreview!.preview.source.target?.apiId).toBe(current.apiLocator.apiId);
    expect(ai.outboundPreview!.preview.evidence.some(item => item.kind === 'contract')).toBe(true);
    expect(projectedMessages).toBeDefined();
    for (const value of [inspect.mock.calls, prepare.mock.calls, ai.outboundPreview, projectedMessages, editor.api, editor.sessions]) expect(JSON.stringify(value)).not.toContain(secretValue);
    expect(aiSuggest).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled();
  });

  it("rehydrates design on same-key editor generation rebuild and saves only the current draft", async () => {
    const initial = await fixture.api.apiGet(fixture.apiLocator);
    initial.api.documentation = "persisted v1";
    await fixture.api.apiSave(fixture.apiLocator, initial.api, initial.sourceApiRevision);
    const editor = await createEditor();
    const design = useDesignStore(fixture.api, editor);
    const workspace = useWorkspaceStore(fixture.api);
    await workspace.open(fixture.root);
    design.load();
    const { i18n } = createI18nInstance();
    const wrapper = mount(DesignPanel, { props: { editor, design, workspace }, global: { plugins: [i18n] } });
    mountedWrappers.push(wrapper);
    await flushPromises();
    await wrapper.get('[data-testid="design-content"]').setValue("stale unsaved draft");
    expect(design.dirty).toBe(true);

    const remote = await fixture.api.apiGet(fixture.apiLocator);
    remote.api.documentation = "persisted v2";
    await fixture.api.apiSave(fixture.apiLocator, remote.api, remote.sourceApiRevision);
    const previousKey = editor.activeKey;
    const previousGeneration = editor.sessions[previousKey!].generation;
    editor.evictProject(fixture.projectLocator, root);
    await editor.load(fixture.apiLocator);
    expect(editor.activeKey).toBe(previousKey);
    expect(editor.sessions[editor.activeKey!].generation).not.toBe(previousGeneration);
    await vi.waitFor(() => {
      expect(design.content).toBe("persisted v2");
      expect((wrapper.get('[data-testid="design-content"]').element as HTMLTextAreaElement).value).toBe("persisted v2");
    });
    await wrapper.get('[data-testid="design-content"]').setValue("saved after rehydrate");
    const originalSave = design.save.bind(design);
    let saveTask: ReturnType<typeof originalSave> | null = null;
    design.save = () => {
      saveTask = originalSave();
      return saveTask;
    };
    await wrapper.get('[data-testid="design-save"]').trigger("click");
    if (!saveTask) throw new Error("Design save button did not invoke the real design.save action");
    await saveTask;
    await vi.waitFor(() => expect(wrapper.find('[data-testid="design-saved"]').exists()).toBe(true));
    design.save = originalSave;
    unmountTracked(wrapper);
    editor.evictProject(fixture.projectLocator, root);
    await editor.load(fixture.apiLocator);
    expect(editor.api!.documentation).toBe("saved after rehydrate");
  });

  it("protects a hidden protocol draft after returning to the saved local request", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-hidden-${randomUUID()}`));
    const editor = await createEditor(current);
    const wrapper = await mountRequestEditor(editor, current);
    await chooseProtocol(wrapper, "soap");
    await chooseProtocol(wrapper, "http");
    expect(editor.isProjectDirty(current.projectLocator, current.root)).toBe(false);
    await chooseProtocol(wrapper, "soap");
    await wrapper.get('[data-testid="tab-envelope"]').trigger("click");
    await wrapper.get('[data-testid="editor-envelope"]').setValue("<Envelope>unsaved</Envelope>");
    await chooseProtocol(wrapper, "http");
    expect(editor.isProjectDirty(current.projectLocator, current.root)).toBe(true);
    expect(editor.dirty).toBe(true);
    await chooseProtocol(wrapper, "soap");
    expect(editor.api?.contract.request).toMatchObject({ envelope: "<Envelope>unsaved</Envelope>" });
    await wrapper.get('[data-testid="tab-envelope"]').trigger("click");
    await wrapper.get('[data-testid="editor-envelope"]').setValue("");
    await chooseProtocol(wrapper, "http");
    expect(editor.isProjectDirty(current.projectLocator, current.root)).toBe(false);
    expect(editor.dirty).toBe(false);
  });

  it("round-trips HTTP, WebSocket, and SOAP drafts through the real editor without losing legal payloads", async () => {
    const current = await contractAssetEditorFixture(undefined, join(tmpdir(), `apicc-task10b-protocol-reopen-${randomUUID()}`));
    const editor = await createEditor(current);
    let wrapper = await mountRequestEditor(editor, current);
    const currentRequest = () => editor.api!.contract.request;
    const methodSelect = () => {
      const control = wrapper.findAllComponents({ name: "ASelect" })
        .find((component) => component.attributes("data-testid") === "editor-method");
      if (!control) throw new Error("HTTP method selector is missing");
      return control;
    };
    const reopen = async (protocol: "http" | "websocket" | "soap") => {
      unmountTracked(wrapper);
      editor.evictProject(current.projectLocator, current.root);
      await editor.load(current.apiLocator);
      expect(currentRequest().protocol).toBe(protocol);
      wrapper = await mountRequestEditor(editor, current);
    };

    if (currentRequest().protocol !== "http") throw new Error("Seed API must use HTTP for protocol editing");
    methodSelect().vm.$emit("update:value", "POST");
    await wrapper.get('[data-testid="editor-path"]').setValue("/task10b/http");
    await wrapper.get('[data-testid="tab-query"]').trigger("click");
    await wrapper.get('[data-testid="add-query"]').trigger("click");
    const queryRequest = currentRequest();
    if (queryRequest.protocol !== "http") throw new Error("Expected HTTP request while editing query");
    const queryIndex = queryRequest.query.length - 1;
    const queryRow = wrapper.findAll(".parameter-entry").find((row) => row.find(`[data-testid="parameter-details-query-${queryIndex}"]`).exists());
    if (!queryRow) throw new Error("Inline query row was not rendered");
    await queryRow.get('[data-testid="kv-key"]').setValue("q");
    await queryRow.get('[data-testid="kv-value"]').setValue("kept-query");
    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await wrapper.get('input[value="urlencoded"]').setValue(true);
    await wrapper.get('[data-testid="body-add-field"]').trigger("click");
    await wrapper.get('[data-testid="body-field-name"]').setValue("form");
    await wrapper.get('[data-testid="body-field-value"]').setValue("kept-form");

    // 连续协议切换保留 session drafts；所有协议输入均由真实控件完成。
    await chooseProtocol(wrapper, "websocket");
    await wrapper.get('[data-testid="tab-message"]').trigger("click");
    await wrapper.get('[data-testid="editor-message"]').setValue("frame payload");
    await chooseProtocol(wrapper, "soap");
    await wrapper.get('[data-testid="tab-envelope"]').trigger("click");
    await wrapper.get('[data-testid="editor-envelope"]').setValue("<Envelope>soap</Envelope>");
    await wrapper.get('[data-testid="editor-soap-action"]').setValue("urn:task10b");
    await chooseProtocol(wrapper, "http");
    const restoredHttp = currentRequest();
    if (restoredHttp.protocol !== "http") throw new Error("Expected HTTP draft after protocol round trip");
    expect(restoredHttp.method).toBe("POST");
    expect(restoredHttp.path).toBe("/task10b/http");
    expect(restoredHttp.query.find((item) => item.kind === "inline" && item.name === "q")?.value).toBe("kept-query");
    expect(restoredHttp.body).toMatchObject({ kind: "urlencoded", fields: [{ name: "form", value: "kept-form" }] });
    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.get('[data-testid="save-feedback"]').text()).toContain("请求已保存，其他修改未保存");
    await reopen("http");
    expect(currentRequest()).toMatchObject({ protocol: "http", method: "POST", path: "/task10b/http", body: { kind: "urlencoded", fields: [{ name: "form", value: "kept-form" }] } });
    if (currentRequest().protocol !== "http") throw new Error("Reopened request is not HTTP");
    expect(currentRequest().query.find((item) => item.kind === "inline" && item.name === "q")?.value).toBe("kept-query");

    await chooseProtocol(wrapper, "websocket");
    await wrapper.get('[data-testid="tab-message"]').trigger("click");
    await wrapper.get('[data-testid="editor-message"]').setValue("saved WebSocket frame");
    await saveEditorFromUi(wrapper, editor);
    await vi.waitFor(() => expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true));
    await reopen("websocket");
    expect(currentRequest()).toMatchObject({ protocol: "websocket", message: "saved WebSocket frame", path: "/task10b/http" });

    await chooseProtocol(wrapper, "soap");
    await wrapper.get('[data-testid="tab-envelope"]').trigger("click");
    await wrapper.get('[data-testid="editor-envelope"]').setValue("<Envelope>saved</Envelope>");
    await wrapper.get('[data-testid="editor-soap-action"]').setValue("urn:task10b:saved");
    await saveEditorFromUi(wrapper, editor);
    await vi.waitFor(() => expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true));
    await reopen("soap");
    expect(currentRequest()).toMatchObject({ protocol: "soap", method: "POST", envelope: "<Envelope>saved</Envelope>", soapAction: "urn:task10b:saved" });
  });

  it("keeps schema examples out of the request instance until the user chooses one", async () => {
    const editor = await createEditor();
    const request = editor.api!.contract.request;
    expect(request.protocol).toBe("http");
    if (request.protocol !== "http") throw new Error("Seed API must use HTTP for body editing");
    request.body = {
      kind: "json",
      content: "",
      schema: {
        kind: "object",
        properties: { title: { kind: "scalar", type: "string" } },
        required: ["title"],
        additionalProperties: false,
        examples: [{ title: "示例标题" }],
      },
    };
    const wrapper = await mountRequestEditor(editor);
    await flushPromises();
    await wrapper.get('[data-testid="tab-body"]').trigger("click");
    await flushPromises();
    expect(request.body.content).toBe("");
    expect(wrapper.find('[data-testid="schema-editor"]').exists()).toBe(true);
    await wrapper.get('.body-schema [data-path="$.title"] [data-testid="schema-kind"]').setValue("number");
    expect(request.body.schema?.kind).toBe("object");
    if (request.body.schema?.kind !== "object") throw new Error("Expected editable object schema");
    const rootSchema = wrapper.get('.body-schema > [data-testid="schema-editor"]');
    await openSchema(rootSchema);
    const schemaExamples = rootSchema.get('[data-testid="schema-examples"]');
    await schemaExamples.setValue("[{broken json]");
    expect(rootSchema.get('[data-testid="schema-annotation-error-examples"]').attributes("role")).toBe("alert");
    expect(schemaExamples.element).toHaveProperty("value", "[{broken json]");
    expect(request.body.schema.examples).toEqual([{ title: "示例标题" }]);
    await schemaExamples.setValue('[{"title":"valid recovery"}]');
    await applySchema(rootSchema);
    await flushPromises();
    expect(rootSchema.find('[data-testid="schema-annotation-error-examples"]').exists()).toBe(false);
    expect(request.body.schema.examples).toEqual([{ title: "valid recovery" }]);
    expect(request.body.schema.properties.title?.kind).toBe("scalar");
    if (request.body.schema.properties.title?.kind !== "scalar") throw new Error("Expected editable scalar property");
    expect(request.body.schema.properties.title.type).toBe("number");
    await wrapper.get('[data-testid="body-example-use-0"]').trigger("click");
    expect(request.body.content).toBe('{\n  "title": "valid recovery"\n}');
  });

  it("shows local response-header validation in the shared unscoped editor", async () => {
    const editor = await createEditor();
    editor.api!.contract.responses = [{
      kind: "inline", id: randomUUID(), status: "200", description: "OK", headers: { "X-Trace": "" },
      content: { "application/json": { examples: [] } },
    }];
    const wrapper = await mountRequestEditor(editor);
    await wrapper.get('[data-testid="response-pane-headers"]').trigger("click");
    const headerName = wrapper.get('[data-testid="response-header-name-0-0"]');
    await headerName.setValue(" ");
    expect(headerName.attributes("aria-invalid")).toBe("true");
    expect(wrapper.find('[data-testid="response-header-error"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="response-header-error"]').text()).toContain("响应头名称不能为空且不能重复。");
  });

  it("edits and persists an inline response definition through the mounted editor", async () => {
    const editor = await createEditor();
    const id = randomUUID();
    const exampleId = randomUUID();
    const exampleComponent = fixture.components.find((component) => component.kind === "example");
    if (!exampleComponent || exampleComponent.kind !== "example") throw new Error("The project fixture must contain an example component");
    editor.api!.contract.responses = [{
      kind: "inline", id, status: "200", description: "OK", headers: {},
      content: { "application/json": { schema: { kind: "scalar", type: "string" }, examples: [{ kind: "componentRef", id: exampleId, componentId: exampleComponent.id, expectedKind: "example" }] } },
    }];
    const wrapper = await mountRequestEditor(editor);
    await wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
    await wrapper.get(".example select").setValue("");
    expect(editor.api!.contract.responses[0]).toMatchObject({
      kind: "inline",
      content: { "application/json": { examples: [{ kind: "inline", id: exampleId, name: "Success example", value: { ok: true } }] } },
    });
    const responseExample = wrapper.get('[data-testid="response-example-0-0"]');
    await responseExample.setValue('{invalid json');
    expect(wrapper.get('[data-testid="response-example-error"]').attributes("role")).toBe("alert");
    expect(responseExample.element).toHaveProperty("value", "{invalid json");
    expect(editor.api!.contract.responses[0]).toMatchObject({
      kind: "inline",
      content: { "application/json": { examples: [{ kind: "inline", id: exampleId, value: { ok: true } }] } },
    });
    await responseExample.setValue('{"ready":false}');
    expect(wrapper.find('[data-testid="response-example-error"]').exists()).toBe(false);
    expect(editor.api!.contract.responses[0]).toMatchObject({
      kind: "inline",
      content: { "application/json": { examples: [{ kind: "inline", id: exampleId, value: { ready: false } }] } },
    });
    await wrapper.get('[data-testid="response-status-0"]').setValue("201");
    await saveEditorFromUi(wrapper, editor);
    expect(wrapper.find('[data-testid="save-feedback"]').exists()).toBe(true);
    editor.evictProject(fixture.projectLocator, root);
    await editor.load(fixture.apiLocator);
    expect(editor.api!.contract.responses[0]).toMatchObject({
      kind: "inline", id, status: "201",
      content: { "application/json": { examples: [{ kind: "inline", id: exampleId, value: { ready: false } }] } },
    });
  });

  it("stores a credential separately from the API asset and reports its status", async () => {
    const ref = { id: randomUUID(), policy: "test-auto" };
    vi.spyOn(fixture.api, "credentialStatus")
      .mockResolvedValueOnce({ ok: true, status: "missing" })
      .mockResolvedValueOnce({ ok: true, status: "unavailable" });
    const detail = await fixture.api.apiGet(fixture.apiLocator);
    const persistedRequest = detail.api.contract.request;
    expect(persistedRequest.protocol).toBe("http");
    if (persistedRequest.protocol !== "http") throw new Error("Seed API must use HTTP for credential editing");
    persistedRequest.auth = { kind: "bearer", token: ref };
    await fixture.api.apiSave(fixture.apiLocator, detail.api, detail.sourceApiRevision);
    const editor = await createEditor();
    const request = editor.api!.contract.request;
    const wrapper = await mountRequestEditor(editor);
    await wrapper.get('[data-testid="tab-auth"]').trigger("click");
    await wrapper.get('[data-testid="auth-manage-credentials"]').trigger("click");
    expect(wrapper.get('[data-testid="credential-remove-impact"]').text()).toContain("将失去绑定");
    await wrapper.get('[data-testid="credential-value"]').setValue("synthetic-token");
    await wrapper.get('[data-testid="credential-save"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="credential-saved"]').exists()).toBe(true));
    expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据不可用");
    expect((wrapper.get('[data-testid="credential-value"]').element as HTMLInputElement).value).toBe("");
    expect(editor.dirty).toBe(false);
    expect(request.auth).toEqual({ kind: "bearer", token: ref });
    expect(await fixture.api.credentialStatus({ locator: fixture.projectLocator, ref })).toMatchObject({ ok: true, status: "available" });
  });

  it("isolates credential status across root and locator changes when prior reads finish late", async () => {
    type Status = Awaited<ReturnType<typeof fixture.api.credentialStatus>>;
    const deferred = () => {
      let resolve!: (value: Status) => void;
      const promise = new Promise<Status>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const first = deferred();
    const second = deferred();
    const third = deferred();
    const status = vi.spyOn(fixture.api, "credentialStatus")
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const ref = { id: randomUUID(), policy: "test-auto" };
    const { i18n } = createI18nInstance();
    const wrapper = mount(CredentialEditor, {
      props: { api: fixture.api, locator: fixture.projectLocator, auth: { kind: "bearer", token: ref }, contextKey: "root-A/api-generation-1" },
      global: { plugins: [i18n] },
    });
    mountedWrappers.push(wrapper);
    try {
      await flushPromises();
      expect(status).toHaveBeenCalledTimes(1);

    await wrapper.get('[data-testid="credential-value"]').setValue("secret-from-root-A");
    expect((wrapper.get('[data-testid="credential-value"]').element as HTMLInputElement).value).toBe("secret-from-root-A");
    await wrapper.setProps({ contextKey: "root-B/api-generation-1" });
    await flushPromises();
    expect(status).toHaveBeenCalledTimes(2);
    expect(status.mock.calls[1]?.[0].locator).toEqual(fixture.projectLocator);
    expect((wrapper.get('[data-testid="credential-value"]').element as HTMLInputElement).value).toBe("");

    await wrapper.get('[data-testid="credential-value"]').setValue("secret-from-root-B");

    const nextLocator = { ...fixture.projectLocator, projectId: `${fixture.projectLocator.projectId}-copied` };
    await wrapper.setProps({ locator: nextLocator });
    await flushPromises();
    expect(status).toHaveBeenCalledTimes(3);
    expect(status.mock.calls[2]?.[0].locator).toEqual(nextLocator);
    expect((wrapper.get('[data-testid="credential-value"]').element as HTMLInputElement).value).toBe("");

      third.resolve({ ok: true, status: "available" });
      await flushPromises();
      second.resolve({ ok: true, status: "missing" });
      await flushPromises();
      first.resolve({ ok: true, status: "missing" });
      await flushPromises();
      expect(wrapper.get('[data-testid="credential-status"]').text()).toBe("凭据可用");
    } finally {
      first.resolve({ ok: true, status: "missing" });
      second.resolve({ ok: true, status: "missing" });
      third.resolve({ ok: true, status: "available" });
      await flushPromises();
    }
  });

  it("selects and removes a logical case by id and scope instead of the first matching id", async () => {
    const editor = await createEditor();
    editor.api!.cases = [
      { id: "shared-case-id", name: "Base case", scope: "base", parameters: {}, assertions: [], preOperations: [], postOperations: [] },
      { id: "shared-case-id", name: "Dev case", scope: "dev", parameters: {}, assertions: [], preOperations: [], postOperations: [] },
    ];
    const cases = useCasesStore(fixture.api, editor);
    cases.select("shared-case-id", "dev");
    const { i18n } = createI18nInstance();
    const wrapper = mount(CasePanel, { props: { editor, cases }, global: { plugins: [i18n] } });
    mountedWrappers.push(wrapper);
    await flushPromises();
    const rows = wrapper.findAll('[data-testid="case-row"]');
    expect(rows[0]?.classes()).not.toContain("active");
    expect(rows[1]?.classes()).toContain("active");
    await wrapper.get('[data-testid="case-delete"]').trigger("click");
    expect(editor.api!.cases).toEqual([expect.objectContaining({ id: "shared-case-id", scope: "base" })]);
  });
});
