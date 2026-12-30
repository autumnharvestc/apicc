// @vitest-environment jsdom
// 注：渲染层组件测试用文件级 pragma 指定 jsdom 环境；store 工厂每调用一次即新建
// 独立 Pinia 实例，这里按组合根约定一次性装配 editor/cases 后经 props 注入被测组件。
// 本文件补任务 5 待办：CasePanel 组件测试（挂载后添加用例、保存成功路径），
// 并钉住任务 8 新增的可选 reportError 通道（case-save 拒绝不再静默吞没）。
import { computed } from "vue";
import { newWorkbenchPosition, workbenchPositionKey } from "../../../src/renderer/src/stores/workbenchPosition.js";
import { evidenceRowKey } from "../../../src/renderer/src/execution/evidenceRows.js";
import { debugVerdict } from "../../../src/renderer/src/execution/debugVerdict.js";
import { openSchema, applySchema } from "./schemaActions.js";
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { Input as AInput } from "ant-design-vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useCasesStore } from "../../../src/renderer/src/stores/cases.js";
import { useDebugStore } from "../../../src/renderer/src/stores/debug.js";
import SchemaEditor from "../../../src/renderer/src/components/SchemaEditor.vue";
import CasePanel from "../../../src/renderer/src/components/CasePanel.vue";
import ExtractionEditor from "../../../src/renderer/src/components/ExtractionEditor.vue";
import AssertionEditor from "../../../src/renderer/src/components/AssertionEditor.vue";
import { once } from "node:events";
import { createServer } from "node:http";
import { ContractProjectSchema, createDefaultRegistry, createProjectSnapshot, prepareDebugExecution, runDebugExecution, type Assertion } from "@apitern/core";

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

/** 显式装配辅助（组合根约定的测试形态）：editor 加载接口后创建 cases store 注入组件。 */
async function mountCasePanel(props: Record<string, unknown> = {}, withDebug = false) {
  const api = createMemoryApi();
  api.seedWorkspace();
  const workspace = useWorkspaceStore(api);
  await workspace.open("/tmp/ws");
  const group = workspace.tree!.children.find((node) => node.kind === "group" && node.children.some((child) =>
    child.kind === "project" && child.children.some((item) => item.kind === "collection" && item.children.some((apiItem) => apiItem.kind === "api"))));
  if (!group || group.kind !== "group") throw new Error("Memory workspace is missing the seeded project group");
  const project = group.children.find((node) => node.kind === "project" && node.children.some((item) => item.kind === "collection" && item.children.some((apiItem) => apiItem.kind === "api")));
  if (!project || project.kind !== "project") throw new Error("Memory group is missing the seeded project");
  const collection = project.children.find((node) => node.kind === "collection");
  if (!collection || collection.kind !== "collection") throw new Error("Memory project is missing the seeded collection");
  const apiNode = collection.children.find((node) => node.kind === "api");
  if (!apiNode || apiNode.kind !== "api") throw new Error("Memory collection is missing the seeded API");
  const editor = useEditorStore(api, () => ({ root: workspace.root, readOnly: workspace.readOnly }));
  await editor.load(apiNode.locator);
  const cases = useCasesStore(api, editor);
  const debug = withDebug ? useDebugStore(api, editor, () => ({ root: workspace.root, readOnly: workspace.readOnly })) : undefined;
  const { i18n } = createI18nInstance();
  const position = newWorkbenchPosition();
  const wrapper = mount(CasePanel, {
    props: { editor, cases, ...(debug ? { debug } : {}), ...props },
    global: { plugins: [i18n], provide: { [workbenchPositionKey]: computed(() => position) } },
  });
  await flushPromises();
  return { wrapper, api, editor, cases, debug, workspace, position, i18n, apiLocator: apiNode.locator };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("CasePanel", () => {
  it("RA-25 localizes the main JSON error and keeps parser details folded across locale changes", async () => {
    const {wrapper,editor,i18n}=await mountCasePanel({workbench:true});
    editor.api!.cases[0]!.requestOverride=JSON.parse(JSON.stringify(editor.api!.contract.request));
    await flushPromises();
    const input=wrapper.get('[data-testid=case-request-override-json]');
    await input.setValue('{');await flushPromises();
    const error=()=>wrapper.get('[data-testid=case-request-override-error]');
    expect(error().text()).toContain('请求覆盖的 JSON');
    expect(error().text()).not.toMatch(/Unexpected|Expected|position/);
    const details=wrapper.get('[data-testid=case-override-details]');
    expect(details.attributes('open')).toBeUndefined();
    expect(details.get('p').text().length).toBeGreaterThan(0);
    i18n.global.locale.value='en';await flushPromises();
    expect(error().text()).toContain('request override');
    expect((input.element as HTMLTextAreaElement).value).toBe('{');
    const disclosure = input.element.closest('details')!;
    expect(disclosure.open).toBe(true);
    await input.setValue(JSON.stringify(editor.api!.contract.request));
    await flushPromises();
    expect(wrapper.find('[data-testid=case-request-override-error]').exists()).toBe(false);
    expect(disclosure.open).toBe(true);
    expect(disclosure.contains(wrapper.get('[data-testid=case-request-override-json]').element)).toBe(true);
  });
  it("U-04 protects bound values in the form, batch and raw editors while allowing independent fields", async () => {
    const { wrapper, api, apiLocator, editor } = await mountCasePanel({workbench: true});
    const item = editor.api!.cases[0]!;
    const request = JSON.parse(JSON.stringify(editor.api!.contract.request)) as import("@apitern/core").ApiRequest;
    request.query = ["pageSize", "filter"].map<import("@apitern/core").ParameterBinding>((name,index) => ({
      kind:"inline", id:crypto.randomUUID(), name, value:index ? "all" : "{{page}}", enabled:true, required:false,
      description:"", schema:{kind:"scalar",type:index ? "string" : "integer"},
    }));
    item.requestOverride = request;
    item.dataDriver = { kind:"dataset", datasetId:crypto.randomUUID(), bindings:[{field:"query.pageSize", column:"page", type:"integer"}] };
    await flushPromises();
    const fields = wrapper.get('[data-testid="case-request-fields"]');
    expect(fields.get('[data-testid="bound-parameter-value"]').attributes("disabled")).toBeDefined();
    await fields.get('[data-testid="bulk-edit-query"]').trigger("click"); await flushPromises();
    const modal = new DOMWrapper(document.body);
    await modal.get('[data-testid="bulk-text"]').setValue("pageSize=4\nfilter=updated");
    expect(modal.get('[data-testid="bulk-apply"]').attributes("disabled")).toBeDefined();
    expect(modal.get('[data-testid="bulk-binding-error"]').text()).toContain("解除绑定");
    await modal.get('[data-testid="bulk-text"]').setValue("pageSize={{page}}\nfilter=updated");
    await modal.get('[data-testid="bulk-apply"]').trigger("click"); await flushPromises();
    expect(item.requestOverride.query.map(field => field.value)).toEqual(["{{page}}","updated"]);
    const valid = JSON.stringify(item.requestOverride);
    const invalid = JSON.parse(valid) as typeof request;
    invalid.query[0]!.value = "4";
    const raw = wrapper.get('[data-testid="case-request-override-json"]');
    await raw.setValue(JSON.stringify(invalid)); await flushPromises();
    expect(wrapper.get('[data-testid="case-request-override-error"]').text()).toContain("解除绑定");
    expect(item.requestOverride.query[0]!.value).toBe("{{page}}");
    const save = vi.spyOn(api,"caseDraftSave");
    await wrapper.get('[data-testid="case-save"]').trigger("click");
    expect(save).not.toHaveBeenCalled();
    await raw.setValue(valid); await flushPromises();
    expect(wrapper.find('[data-testid="case-request-override-error"]').exists()).toBe(false);

    const original = await api.apiGet(apiLocator);
    const locator = { ...apiLocator, caseId:item.id, scope:item.scope };
    const stale = JSON.parse(JSON.stringify({ ...item, requestOverride:invalid })) as typeof item;
    await expect(api.caseDraftSave(locator, stale, original.sourceApiRevision, [], [])).rejects.toThrow(/绑定/);
    await expect(api.caseSave(locator, stale, original.sourceApiRevision, [])).rejects.toThrow(/绑定/);
    await expect(api.apiSave(apiLocator, {...original.api, cases:[stale]}, original.sourceApiRevision)).rejects.toThrow(/绑定/);
    expect((await api.apiGet(apiLocator)).api).toEqual(original.api);
    expect(await api.runsList()).toHaveLength(0);
  });

  it("clears the bound case request and its settings only on confirmation", async () => {
    const { wrapper, editor, cases } = await mountCasePanel({ workbench: true });
    const item = editor.api!.cases[0]!;
    const clear = vi.spyOn(cases, "clearRequestRestoreFields");
    Object.assign(item, {
      requestOverride: JSON.parse(JSON.stringify(editor.api!.contract.request)),
      requestSettingsOverride: { timeoutMs: 750 },
      dataDriver: { kind:"dataset", datasetId:"rows", bindings:[{ field:"query.page", column:"number", type:"integer" }] },
    });
    await flushPromises();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    try {
      const button = wrapper.get('[data-testid="case-bindings"] button');
      await button.trigger("click");
      expect(item.dataDriver).toBeDefined();
      expect(item.requestSettingsOverride).toBeDefined();
      expect(item.requestOverride).toBeDefined();
      expect(clear).not.toHaveBeenCalled();
      await button.trigger("click");
      expect(item.dataDriver).toBeUndefined();
      expect(item.requestOverride).toBeUndefined();
      expect(item.requestSettingsOverride).toBeUndefined();
      expect(clear).toHaveBeenCalledWith({caseId:item.id,scope:item.scope});
    } finally { confirm.mockRestore();clear.mockRestore(); }
  });
  it("A04 distinguishes a saved selection from other unsaved case changes", { timeout: 30000 }, async () => {
    const { wrapper, api, editor, apiLocator, cases } = await mountCasePanel({ workbench: true });
    const original = editor.api!.cases[0]!.name;
    editor.api!.cases[0]!.name = "pending unrelated case";
    await wrapper.get('[data-testid="case-add"]').trigger("click");
    await wrapper.get('[data-testid="case-name"]').setValue("single saved case");
    const state = () => wrapper.get(".test-case-head .status-chip").text();
    expect(state()).toBe("未保存");
    const save=vi.spyOn(cases,"save");
    save.mockClear();
    await wrapper.get('[data-testid="case-save"]').trigger("click");
    expect(save).toHaveBeenCalledTimes(1);
    await save.mock.results[0]!.value;
    await flushPromises();
    expect(JSON.parse(editor.snapshot).cases).toHaveLength(2);
    const saved = await api.apiGet(apiLocator);
    expect(saved.api.cases.map(row => row.name)).toEqual([original, "single saved case"]);
    expect(editor.api!.cases[0]!.name).toBe("pending unrelated case");
    expect(editor.dirty).toBe(true);
    expect(state()).toBe("其他更改未保存");
    await wrapper.get('[data-testid="case-name"]').setValue("edited again");
    expect(state()).toBe("未保存");
    await wrapper.findAll(".case-choice")[0]!.trigger("click");
    expect(state()).toBe("未保存");
  });

  it("requests AI supplements from the saved contract without including unrelated edits", async () => {
    const fetchSuggestions = vi.fn().mockResolvedValue(undefined);
    const { wrapper, editor } = await mountCasePanel({ workbench: true, ai: { fetchSuggestions } });
    editor.api!.contract.metadata.name = "PRIVATE-UNSAVED-EDIT";
    await wrapper.get('[data-testid="contract-preview"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="contract-focus"]').setValue("relationships");
    await wrapper.get('[data-testid="contract-ai"]').trigger("click");
    expect(fetchSuggestions).toHaveBeenCalledWith(undefined, undefined, expect.any(Function),
      { savedContractRows: expect.any(Array), labels: expect.any(Array), review: expect.stringContaining("relationships"), validate: expect.any(Function) });
    expect(JSON.stringify(fetchSuggestions.mock.calls)).not.toContain("PRIVATE-UNSAVED-EDIT");
  });
  it("distinguishes inherited authentication from explicitly anonymous case requests on the wire", { timeout: 30000 }, async () => {
    const { wrapper, api, editor, apiLocator, cases } = await mountCasePanel();
    const receipts: Array<string | undefined> = [];
    const server = createServer((req,res) => { receipts.push(req.headers.authorization); res.end("ok"); });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      await wrapper.get('[data-testid="case-add"]').trigger("click");
      await wrapper.get('[data-testid="case-request-copy-default"]').trigger("click");
      const item = editor.api!.cases.at(-1)!;
      item.requestOverride!.baseUrl = "http://127.0.0.1:" + (server.address() as {port:number}).port;
      item.requestOverride!.path = "/login";
      await wrapper.get('[data-testid="custom-auth"]').trigger("click");
      const select = () => wrapper.get<HTMLSelectElement>('[data-testid="case-request-fields"] select[aria-label="认证类型"]');
      expect(select().element.value).toBe("inherit");
      expect(select().text()).toContain("无需认证");
      const saveAndSend = async (anonymous: boolean) => {
        const save=vi.spyOn(cases,"save");
        save.mockClear();
        await wrapper.get('[data-testid="case-save"]').trigger("click");
        expect(save).toHaveBeenCalledTimes(1);
        await save.mock.results[0]!.value;
        await flushPromises();
        expect(JSON.parse(JSON.stringify(editor.api))).toEqual(JSON.parse(editor.snapshot));
        expect(editor.dirty).toBe(false);
        const saved = (await api.apiGet(apiLocator)).api;
        expect(saved.contract.request.disableInheritedAuth).toBeUndefined();
        expect(saved.cases.find(entry => entry.id === item.id)!.requestOverride?.disableInheritedAuth).toBe(anonymous ? true : undefined);
        const project = ContractProjectSchema.parse({ id: apiLocator.projectId, name: "Fixture", globals: {},
          collections: [{ id: apiLocator.collectionId, name: "Orders", apis: [saved],
            settings: { auth: { kind: "bearer", token: { id: "module", policy: "test-auto" } } } }] });
        const plan = prepareDebugExecution(createProjectSnapshot(project), { mode: "case", locator: apiLocator,
          case: { ...apiLocator, caseId: item.id, scope: item.scope } });
        const result = await runDebugExecution(plan, { snapshot: plan.snapshot, credentialBindings: { resolve: () => "test-only", versions: {} } },
          { registry: createDefaultRegistry(), credentialMarkers: ["test-only"] });
        expect(result.run.passed).toBe(1);
      };
      await select().setValue("none");
      expect(wrapper.get('[data-testid="custom-auth"]').text()).toContain("•");
      expect(receipts).toEqual([]);
      await saveAndSend(true);
      expect(receipts).toEqual([undefined]);
      await wrapper.get('[data-testid="custom-auth"]').trigger("click");
      expect(select().element.value).toBe("none");
      await select().setValue("inherit");
      await saveAndSend(false);
      expect(receipts).toEqual([undefined, "Bearer test-only"]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
  it("displays selected branches and distinguishes an inconclusive response from a failed check", () => {
    const assertion: Assertion = { id: "schema", target: "bodyJson", op: "schema", options: { useContractResponse: true,
      allowedResponses: [{ status: "201", media: "application/json" }, { status: "204", media: "" }] } };
    const panel = mount(AssertionEditor, { props: { assertions: [assertion], results: [{ id: "schema", pass: false, message: "Ambiguous response 201", code: "SCHEMA_RESPONSE" }] },
      global: { plugins: [createI18nInstance().i18n] } });
    expect(panel.text()).toContain("201 · application/json");
    expect(panel.text()).toContain("204 · 无正文");
    expect(panel.text()).toContain("无法判断");
  });
  it("keeps decimal constraints and nullable edits in the design schema", async () => {
    const panel = mount(SchemaEditor, { props: { modelValue: { kind: "scalar", type: "number", minimum: 0 } }, global: { plugins: [createI18nInstance().i18n] } });
    await openSchema(panel);
    expect(panel.text()).toContain("倍数");
    await panel.get('[data-testid="schema-multipleOf"]').setValue("0.25");
    await applySchema(panel);
    expect(panel.emitted("update:modelValue")?.[0]?.[0]).toMatchObject({ minimum: 0, multipleOf: 0.25 });
    await openSchema(panel);
    await panel.get('[data-testid="schema-nullable"]').setValue(true);
    await applySchema(panel);
    expect(panel.emitted("update:modelValue")?.[1]?.[0]).toMatchObject({ nullable: true });
  });
  it("rejects an outdated contract preview after a model edit and saves the refreshed boundary", async () => {
    const { wrapper, api, editor, apiLocator } = await mountCasePanel({ workbench: true });
    const { workspaceId, groupId, projectId } = apiLocator;
    const project = { workspaceId, groupId, projectId };
    const model = await api.modelCreate(project, { name: "Quantity", description: "",
      schema: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } });
    const request = editor.api!.contract.request;
    if (request.protocol !== "http") throw Error("HTTP required");
    request.body = { kind: "json", content: "", required: true, schema: { kind: "modelRef", modelId: model.id } };
    await editor.save();
    const before = (await api.apiGet(apiLocator)).api;
    editor.api!.cases[0]!.name = "pending";
    const preview = async () => {
      await wrapper.get('[data-testid="contract-preview"]').trigger("click");
      await flushPromises();
      await wrapper.get('[data-rule="maximum"] input[type="checkbox"]').setValue(true);
    };
    await preview();
    expect(wrapper.get('[data-rule="maximum"]').text()).toContain("100");
    await api.modelSave({ ...project, modelId: model.id }, { ...model, schema: { kind: "scalar", type: "integer", minimum: 1, maximum: 50 } });
    await wrapper.get('[data-testid="contract-save"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("请重新生成"));
    expect((await api.apiGet(apiLocator)).api).toEqual(before);
    expect(editor.api!.cases[0]!.name).toBe("pending");
    expect(wrapper.get<HTMLInputElement>('[data-rule="maximum"] input[type="checkbox"]').element.checked).toBe(true);
    await preview();
    expect(wrapper.get('[data-rule="maximum"]').text()).toContain("50");
    await api.modelCreate(project, { name: "Unrelated", description: "", schema: { kind: "scalar", type: "string" } });
    await wrapper.get('[data-testid="contract-save"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="contract-save"]').exists()).toBe(false), { timeout: 4000 });
    const after = (await api.apiGet(apiLocator)).api;
    expect(after.cases.slice(0, -1)).toEqual(before.cases);
    expect(after.cases.at(-1)).toMatchObject({ requestOverride: { body: { content: "50" } } });
    expect(editor.api!.cases[0]!.name).toBe("pending");
  });
  it("requires a refreshed response model before adding an assertion to the case draft", async () => {
    const { wrapper, api, editor, apiLocator } = await mountCasePanel({ workbench: true });
    const { workspaceId, groupId, projectId } = apiLocator;
    const project = { workspaceId, groupId, projectId };
    const model = await api.modelCreate(project, { name: "Result", description: "", schema: { kind: "scalar", type: "string" } });
    editor.api!.contract.responses = [{ kind: "inline", id: crypto.randomUUID(), status: "200", description: "", headers: {},
      content: { "application/json": { schema: { kind: "modelRef", modelId: model.id }, examples: [] } } }];
    await editor.save();
    const before = (await api.apiGet(apiLocator)).api;
    const choose = async () => {
      await wrapper.get('[data-testid="contract-preview"]').trigger("click");
      await flushPromises();
      await wrapper.get('.contract-plan > details input[type="checkbox"]').setValue(true);
    };
    await choose();
    await api.modelSave({ ...project, modelId: model.id }, { ...model, schema: { kind: "scalar", type: "integer" } });
    await wrapper.get('.contract-plan > details button').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("请重新生成");
    expect(editor.api!.cases).toEqual(before.cases);
    await choose();
    await wrapper.get('.contract-plan > details button').trigger("click");
    await flushPromises();
    expect(editor.api!.cases[0]!.assertions).toHaveLength(before.cases[0]!.assertions.length + 1);
    expect((await api.apiGet(apiLocator)).api).toEqual(before);
  });
  it("在候选列表按中文正文路径筛选 XML 属性", async () => {
    const { wrapper, editor } = await mountCasePanel({ workbench:true });
    const {request} = editor.api!.contract;
    if (request.protocol !== "http") throw Error("HTTP required");
    request.body = {kind:"xml",content:'<order qty="2"/>',schema:{
      kind:"object",properties:{"/order/@qty":{kind:"scalar",type:"integer",minimum:1,maximum:5}},
      required:["/order/@qty"],additionalProperties:true,
    }};
    await editor.save();
    await wrapper.get('[data-testid="contract-preview"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="contract-filter"]').setValue("正文/order/@qty");
    expect(wrapper.get('.plan-rows').text()).toContain("正文/order/@qty");
  });

  it("previews, cancels and saves selected contract cases as one batch without saving unrelated drafts", async () => {
    const { wrapper, api, editor, apiLocator } = await mountCasePanel({ workbench: true });
    const contract = editor.api!.contract;
    if (contract.request.protocol !== "http") throw Error("HTTP required");
    contract.request.body = { kind: "json", content: "", required: true, schema: { kind: "object", required: ["quantity"], additionalProperties: true, properties: { quantity: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } } } };
    contract.responses = [{ kind: "inline", id: crypto.randomUUID(), status: "204", description: "", headers: {}, content: {} }];
    await editor.save();
    const before = await api.apiGet(apiLocator);
    editor.api!.cases[0]!.name = "other draft";
    const preview = async () => { await wrapper.get('[data-testid="contract-preview"]').trigger("click"); await flushPromises(); };
    expect(wrapper.text()).toContain("从契约生成");
    await preview();
    expect(wrapper.text()).toContain("上界");
    const invalidObject = wrapper.findAll('.plan-rows article[data-rule="type"]').find(row => row.text().includes("“abc”") && !row.text().includes("quantity"));
    expect(invalidObject?.get(".violation").text()).toBe("违反约束 · 类型不符");
    await wrapper.get('[data-testid="contract-cancel"]').trigger("click");
    expect(await api.apiGet(apiLocator)).toEqual(before);
    await preview();
    await wrapper.get('[data-testid="contract-filter"]').setValue("quantity");
    await wrapper.get('[data-rule="maximum"] input[type="checkbox"]').setValue(true);
    await wrapper.get('[data-rule="maximum"] [data-testid="contract-response"]').setValue(true);
    await wrapper.get('[data-rule="above"] input[type="checkbox"]').setValue(true);
    await wrapper.get('[data-testid="contract-save"]').trigger("click");
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.find('[data-testid="contract-save"]').exists(), wrapper.text()).toBe(false), { timeout: 4000 });
    const after = await api.apiGet(apiLocator);
    expect(after.api.contract).toEqual(before.api.contract);
    expect(after.api.cases).toHaveLength(before.api.cases.length + 2);
    expect(after.api.cases[0]).toEqual(before.api.cases[0]);
    expect(editor.api!.cases[0]!.name).toBe("other draft");
    expect(after.api.cases.at(-2)).toMatchObject({ requestOverride: { body: { content: '{"quantity":100}' } }, assertions: [{ op: "schema", options: { allowedResponses: [{ status: "204", media: "" }] } }] });
    expect(after.api.cases.at(-1)).toMatchObject({ requestOverride: { body: { content: '{"quantity":101}' } }, assertions: [] });
  });
  it.each(['zh-CN', 'en'] as const)('P3g translates extraction choices while retaining protocol values in %s', async locale => {
    const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
    const items: import('@apitern/core').ExtractionDefinition[] = [{ id: 'e', name: 'business-value', selector: { target: 'bodyJson', path: '$', match: 'first' }, method: 'value', required: true, sensitive: false }];
    const panel = mount(ExtractionEditor, { props: { items }, global: { plugins: [i18n] } });
    const match = panel.get('[data-testid="extraction-match"]');
    await panel.get('[data-testid="extraction-type"]').setValue("integer");
    expect(items[0]!.expectedType).toBe("integer");
    expect(panel.get('[data-testid="extraction-target"]').get('option[value="bodyJson"]').text()).toBe(locale === 'en' ? 'JSON body' : 'JSON 正文');
    expect(match.get('option[value="all"]').text()).toBe(locale === 'en' ? 'All matches' : '全部匹配');
    await match.setValue('all');
    expect(items[0]!.expectedType).toBeUndefined();
    expect(items[0]!.selector).toEqual({ target: 'bodyJson', path: '$', match: 'all' });
    expect(items[0]!.name).toBe('business-value');
    const row: Assertion = { id: 'custom', target: 'bodyJson', path: '$', op: 'plugin.custom', expected: 'unchanged' };
    const assertions = mount(AssertionEditor, { props: { assertions: [row] }, global: { plugins: [i18n] } });
    expect(assertions.get('[data-testid="assertion-unknown"]').text()).toContain('plugin.custom');
    expect(assertions.get('details').attributes('open')).toBeUndefined();
    expect(row.expected).toBe('unchanged');
    const name = locale === 'en' ? 'Delete assertion 1' : '删除断言 1';
    expect(assertions.get('[data-testid="assert-delete"]').attributes('aria-label')).toBe(name);
  });
  it.each(['zh-CN', 'en'] as const)('P3g names operation controls and preserves reorder/remove identity in %s', async locale => {
    localStorage.setItem('apicc.locale', locale);
    try {
      const { wrapper, editor } = await mountCasePanel();
      const current = editor.api!.cases[0]!;
      current.preOperations = [{ id: 'first', type: 'script', content: 'first()' }, { id: 'second', type: 'script', content: 'second()' }];
      await flushPromises();
      const operations = wrapper.get('[data-testid="case-pre-ops"]');
      const down = locale === 'en' ? 'Move operation 1 down' : '下移操作 1';
      const remove = locale === 'en' ? 'Delete operation 1' : '删除操作 1';
      await operations.get(`button[aria-label="${down}"]`).trigger('click');
      expect(current.preOperations.map(item => item.id)).toEqual(['second', 'first']);
      await operations.get(`button[aria-label="${remove}"]`).trigger('click');
      expect(current.preOperations).toEqual([{ id: 'first', type: 'script', content: 'first()' }]);
      await wrapper.setProps({ readOnly: true });
      expect(operations.get(`button[aria-label="${remove}"]`).attributes('disabled')).toBeDefined();
      expect(operations.findAll('textarea')[0]!.element.value).toBe('first()');
    } finally { localStorage.setItem('apicc.locale', 'zh-CN'); }
  });
  it.each([true, false])("U-07 keeps invalid option and extraction input by physical case and blocks stale saves (workbench %s)", async workbench => {
    const { wrapper, editor, cases, api, apiLocator } = await mountCasePanel({ workbench });
    const first = editor.api!.cases[0]!;
    cases.select(first.id, first.scope);
    first.assertions = [{ id: "same-row", target: "status", op: "eq", expected: "200", options: { keep: true } }];
    first.extractors = [{ id: "same-row", name: "result", method: "value", selector: { target: "status" }, defaultValue: 7 }];
    await cases.save(); await flushPromises();
    const write = vi.spyOn(api, "caseDraftSave");
    const field = (id: string) => wrapper.get('[data-testid="' + id + '"]');
    await field("assert-options").setValue('{"keep":');
    await field("extraction-default").setValue("[1,");
    const key = editor.activeKey!, session = editor.sessions[key]!;
    expect(cases.diskDraftUnits(key, session.generation)).toHaveLength(1);
    expect(editor.dirty).toBe(true);
    const other = cases.addCase({ name: "Independent", scope: "base" });
    await flushPromises();
    expect(field("case-save").attributes("disabled")).toBeUndefined();
    cases.select(first.id, first.scope); await flushPromises();
    expect(field("assert-options").element).toHaveProperty("value", '{"keep":');
    expect(field("extraction-default").element).toHaveProperty("value", "[1,");
    expect(field("extraction-default").attributes("aria-invalid")).toBe("true");
    expect(wrapper.get(".advanced-options").attributes("open")).toBeDefined();
    expect(wrapper.get(".extraction-card").attributes("open")).toBeDefined();
    expect(wrapper.text()).toContain("JSON 格式或结构有误");
    expect(field("case-save").attributes("disabled")).toBeDefined();
    await expect(cases.save()).rejects.toThrow("invalid-case-input");
    await expect(editor.save()).rejects.toThrow("invalid-case-input");
    expect(write).not.toHaveBeenCalled();
    const old = (await api.apiGet(apiLocator)).api.cases.find(row => row.id === first.id)!;
    expect(old.assertions[0]!.options).toEqual({ keep: true });
    expect(old.extractors![0]!.defaultValue).toBe(7);
    await field("assert-reset-options").trigger("click");
    expect(field("case-save").attributes("disabled")).toBeDefined();
    await field("extraction-default").setValue("false");
    expect(cases.diskDraftUnits(key, session.generation)).toEqual([]);
    expect(field("case-save").attributes("disabled")).toBeUndefined();
    await cases.save();
    expect(write).toHaveBeenCalledTimes(1);
    const saved = (await api.apiGet(apiLocator)).api.cases;
    expect(saved.find(row => row.id === first.id)?.extractors?.[0]?.defaultValue).toBe(false);
    expect(saved.some(row => row.id === other.id)).toBe(false);
  });

  it("G validates typed constants and clears only hidden XML namespace parse errors", async () => {
    const row: Assertion = { id: "typed", target: "bodyText", op: "length", expected: "0" };
    const { i18n } = createI18nInstance(); const panel = mount(AssertionEditor, { props: { assertions: [row] }, global: { plugins: [i18n] } });
    const validity = () => panel.emitted("validity")!.at(-1)![0];
    const field = (id: string) => panel.findAllComponents({ name: id === "assert-target" || id === "assert-op" ? "ASelect" : "AInput" }).find(component => component.attributes("data-testid") === id)!;
    for (const expected of ["", "01", "9007199254740992"]) {
      field("assert-expected").vm.$emit("update:value", expected); await flushPromises();
      expect(validity()).not.toBe("");
    }
    field("assert-expected").vm.$emit("update:value", "{{runtimeLength}}"); await flushPromises(); expect(validity()).toBe("");
    field("assert-op").vm.$emit("update:value", "in");
    field("assert-expected").vm.$emit("update:value", ""); await flushPromises(); expect(validity()).not.toBe("");
    field("assert-op").vm.$emit("update:value", "eq");
    field("assert-expected").vm.$emit("update:value", "200");
    field("assert-target").vm.$emit("update:value", "bodyXml"); await flushPromises();
    panel.findAllComponents(AInput).at(-1)!.vm.$emit("update:value", "{"); await flushPromises(); expect(validity()).not.toBe("");
    field("assert-options").vm.$emit("update:value", "{"); await flushPromises();
    field("assert-target").vm.$emit("update:value", "status"); await flushPromises(); expect(validity()).not.toBe("");
    field("assert-options").vm.$emit("update:value", "{}"); await flushPromises();
    expect(validity()).toBe(""); expect(row.namespaces).toBeUndefined();
  });
  it.each([false, true])("saves and reopens value extraction after rejecting regex (JSON error: %s)", async withJsonError => {
    const { wrapper, editor, cases, api, apiLocator } = await mountCasePanel();
    await wrapper.get('[data-testid="extraction-add"]').trigger("click");
    const extraction = wrapper.findComponent(ExtractionEditor);
    const method = () => extraction.get('[data-testid="extraction-method"]');
    await method().setValue("regex");
    const pattern = extraction.findAll("input").find(input => input.element.parentElement?.textContent?.includes("正则模式"));
    if (!pattern) throw new Error("Expected regex pattern field");
    await pattern.setValue("(?=unsupported)");
    expect(extraction.find('[role="alert"]').exists()).toBe(true);
    const defaultValue = extraction.findAll("input").find(input => input.element.parentElement?.textContent?.includes("缺失默认值"));
    if (!defaultValue) throw new Error("Expected default JSON field");
    if (withJsonError) await defaultValue.setValue("{");
    await method().setValue("value");
    expect(extraction.find('[role="alert"]').exists()).toBe(withJsonError);
    await defaultValue.setValue("false");
    expect(extraction.find('[role="alert"]').exists()).toBe(false);
    let saving: Promise<void> | undefined; const save = cases.save.bind(cases); cases.save = () => (saving = save());
    await wrapper.get('[data-testid="case-save"]').trigger("click"); await saving; await flushPromises();
    const reopened = await api.apiGet(apiLocator);
    expect(reopened.api.cases[0]!.extractors).toMatchObject([{ method: "value", defaultValue: false }]);
    expect(editor.dirty).toBe(false);
  });
  it("edits structured extraction and preserves an unknown persisted operator with a visible diagnostic", async () => {
    const { wrapper, editor, api, apiLocator, cases } = await mountCasePanel();
    let saving: Promise<void> | undefined;
    const save = cases.save.bind(cases);
    cases.save = () => (saving = save());
    editor.api!.cases[0]!.assertions.push({ id: "unknown", op: "plugin.missing", target: "bodyJson", path: "$.ok", expected: "true" });
    await flushPromises();
    expect(wrapper.find('[data-testid="assertion-unknown"]').text()).toContain("plugin.missing");
    await wrapper.find('[data-testid="extraction-add"]').trigger("click");
    await wrapper.find('[data-testid="extraction-name"]').setValue("token");
    await wrapper.find('[data-testid="extraction-sensitive"]').setValue(true);
    await wrapper.find('[data-testid="case-save"]').trigger("click");
    await saving;
    await flushPromises();
    const reopened = await api.apiGet(apiLocator);
    expect(reopened.api.cases[0]!.extractors).toMatchObject([{ name: "token", method: "value", sensitive: true, required: true }]);
    expect(reopened.api.cases[0]!.assertions).toContainEqual(expect.objectContaining({ op: "plugin.missing", path: "$.ok" }));
  });
  it("只读模式禁用本地写控件并拒绝直接输入事件，同时保留运行入口", async () => {
    const { wrapper, editor } = await mountCasePanel({ readOnly: true }, true);
    const initialName = editor.api!.cases[0]!.name;
    expect((wrapper.find('[data-testid="case-add"]').element as HTMLButtonElement).disabled).toBe(true);
    expect((wrapper.find('[data-testid="case-name"]').element as HTMLInputElement).disabled).toBe(true);
    const nameInput = wrapper.findAllComponents(AInput).find((item) => item.attributes("data-testid") === "case-name");
    if (!nameInput) throw new Error("case name input component missing");
    await nameInput.vm.$emit("update:value", "只读改名");
    expect(editor.api!.cases[0]!.name).toBe(initialName);
    expect((wrapper.find(`[data-testid="case-run-${editor.api!.cases[0]!.id}"]`).element as HTMLButtonElement).disabled).toBe(false);
  });

  it("未加载接口时渲染空态", async () => {
    const api = createMemoryApi();
    const editor = useEditorStore(api, () => ({ root: "", readOnly: false }));
    const cases = useCasesStore(api, editor);
    const { i18n } = createI18nInstance();
    const wrapper = mount(CasePanel, { props: { editor, cases }, global: { plugins: [i18n] } });
    expect(wrapper.find('[data-testid="empty-state"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="case-add"]').exists()).toBe(false);
  });

  it("添加用例：列表新增一行且新用例即选中（任务 5 待办补课）", async () => {
    const { wrapper, editor, cases } = await mountCasePanel();
    expect(wrapper.findAll('[data-testid="case-row"]')).toHaveLength(1);
    await wrapper.find('[data-testid="case-add"]').trigger("click");
    expect(wrapper.findAll('[data-testid="case-row"]')).toHaveLength(2);
    expect(editor.api!.cases).toHaveLength(2);
    expect(cases.selectedCaseId).toBe(editor.api!.cases[1]!.id);
  });

  it("保存成功路径：改名后 case-save 经 caseDraftSave 持久化并复位 dirty，不改默认请求", async () => {
    const { wrapper, api, editor, apiLocator } = await mountCasePanel();
    const defaultRequest = JSON.parse(JSON.stringify(editor.api!.contract.request));
    await wrapper.find('[data-testid="case-add"]').trigger("click");
    await wrapper.findAll('[data-testid="case-name"]')[1]!.setValue("登录用例");
    expect(editor.dirty).toBe(true);
    const fullAssetSave = vi.spyOn(api, "apiSave");
    const originalCaseDraftSave = api.caseDraftSave.bind(api);
    let savePromise: ReturnType<typeof api.caseDraftSave> | null = null;
    let savedLocator: Parameters<typeof api.caseDraftSave>[0] | null = null;
    let savedCase: Parameters<typeof api.caseDraftSave>[1] | null = null;
    api.caseDraftSave = (locator, testCase, expectedRevision, deletedCases, fields) => {
      savedLocator = locator;
      savedCase = testCase;
      savePromise = originalCaseDraftSave(locator, testCase, expectedRevision, deletedCases, fields);
      return savePromise;
    };
    await wrapper.find('[data-testid="case-save"]').trigger("click");
    if (!savePromise || !savedLocator || !savedCase) throw new Error("Case save did not invoke the real CaseDraftSave boundary");
    await savePromise;
    await flushPromises();
    expect(editor.dirty).toBe(false);
    expect(editor.api!.cases[1]!.name).toBe("登录用例");
    expect(savedLocator).toMatchObject({ ...apiLocator, caseId: editor.api!.cases[1]!.id, scope: editor.api!.cases[1]!.scope });
    expect(savedCase).toMatchObject({ name: "登录用例" });
    expect(fullAssetSave).not.toHaveBeenCalled();
    const persisted = await api.apiGet(apiLocator);
    expect(persisted.api.contract.request).toEqual(defaultRequest);
    expect(persisted.api.cases[1]!.name).toBe("登录用例");
  });

  it("保存链路拒绝时经 reportError 上报（任务 8：case-save 补错误通道）", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor, apiLocator } = await mountCasePanel({ reportError: (e: unknown) => { errors.push(e); } });
    const defaultRequest = JSON.parse(JSON.stringify(editor.api!.contract.request));
    editor.api!.cases[0]!.name = "尚未保存的名称";
    expect(editor.dirty).toBe(true);
    const fullAssetSave = vi.spyOn(api, "apiSave");
    api.caseDraftSave = async () => { throw new Error("保存失败（测试注入）"); };
    await wrapper.find('[data-testid="case-save"]').trigger("click");
    await flushPromises();
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("保存失败（测试注入）");
    expect(editor.dirty).toBe(true);
    expect(fullAssetSave).not.toHaveBeenCalled();
    const persisted = await api.apiGet(apiLocator);
    expect(persisted.api.contract.request).toEqual(defaultRequest);
    expect(persisted.api.cases[0]!.name).not.toBe("尚未保存的名称");
  });

  it("applies the current debug draft only to the selected saved case and blocks pending fields", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, editor, cases, debug, workspace, apiLocator } = await mountCasePanel({ reportError: (e: unknown) => { errors.push(e); } }, true);
    if (!debug) throw new Error("Expected debug store in this case-draft fixture");
    const caseDraftSaveCalls: unknown[][] = [];
    const caseDraftSaveTasks: Promise<unknown>[] = [];
    const caseDraftSaveResults: unknown[] = [];
    const originalCaseDraftSave = api.caseDraftSave.bind(api);
    api.caseDraftSave = async (...args) => {
      caseDraftSaveCalls.push(args);
      const task = originalCaseDraftSave(...args);
      caseDraftSaveTasks.push(task);
      const result = await task;
      caseDraftSaveResults.push(result);
      return result;
    };
    const targetBefore = JSON.parse(JSON.stringify(editor.api!.cases[0]!)) as NonNullable<typeof editor.api>["cases"][number];
    const other = cases.addCase({ name: "other case", scope: "base" });
    await cases.save();
    cases.select(targetBefore.id, targetBefore.scope);
    const formalRequestBefore = await api.apiGet(apiLocator);

    const draftRequest = JSON.parse(JSON.stringify(editor.api!.contract.request)) as NonNullable<typeof editor.api>["contract"]["request"];
    draftRequest.path = "/needs-input";
    const explicitSettings = { headersTimeoutMs: 4321, followRedirects: false, maxRedirects: 1 };
    const invocation = {
      mode: "request" as const,
      locator: apiLocator,
      request: draftRequest,
      parameters: { account: "[REDACTED]", region: "qa" },
      fields: [
        { path: "request.path", status: "redacted" as const, needsInput: true },
        { path: "parameters.account", status: "redacted" as const, needsInput: true },
      ],
      settings: explicitSettings,
    };
    expect(debug.applyRestore(invocation, true, editor)).toBe(true);
    const sourceGeneration = editor.sessions[editor.activeKey!]!.generation;
    expect(debug.restoredTargetGeneration).toBe(sourceGeneration);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      await wrapper.find('[data-testid="case-apply-debug-draft"]').trigger("click");
      await flushPromises();
      expect(confirmSpy).toHaveBeenCalledOnce();
      expect(confirmSpy.mock.calls[0]?.[0]).toContain(targetBefore.name);
      const target = editor.api!.cases.find((testCase) => testCase.id === targetBefore.id && testCase.scope === targetBefore.scope)!;
      expect(target).toMatchObject({
        id: targetBefore.id,
        scope: targetBefore.scope,
        name: targetBefore.name,
        assertions: targetBefore.assertions,
        preOperations: targetBefore.preOperations,
        postOperations: targetBefore.postOperations,
        requestOverride: draftRequest,
        parameters: invocation.parameters,
        requestSettingsOverride: explicitSettings,
      });
      expect(editor.api!.cases.find((testCase) => testCase.id === other.id && testCase.scope === other.scope)).toEqual(other);
      const formalBeforeSave = await api.apiGet(apiLocator);
      expect(formalBeforeSave.api.contract.request).toEqual(formalRequestBefore.api.contract.request);
      expect(formalBeforeSave.api.cases.find((testCase) => testCase.id === targetBefore.id && testCase.scope === targetBefore.scope)).toEqual(targetBefore);

      debug.repairRestoredField("request.path", "/source-repaired", editor);
      expect(target.requestOverride?.path).toBe("/needs-input");

      await wrapper.find('[data-testid="case-save"]').trigger("click");
      await flushPromises();
      const firstPendingSave = caseDraftSaveTasks.at(-1);
      if (!firstPendingSave) throw new Error("Case save did not invoke CaseDraftSave for the pending request field");
      await expect(firstPendingSave).rejects.toThrow(/complete|补齐|needs input/i);
      await flushPromises();
      expect(errors).toHaveLength(1);
      expect((errors[0] as Error).message).toMatch(/补齐|pending|complete/i);

      await wrapper.get('[data-testid="case-request-override-json"]').setValue(JSON.stringify({ ...target.requestOverride, path: "/case-repaired" }));
      await wrapper.find('[data-testid="case-save"]').trigger("click");
      await flushPromises();
      const secondPendingSave = caseDraftSaveTasks.at(-1);
      if (!secondPendingSave) throw new Error("Case save did not invoke CaseDraftSave for the pending parameter field");
      await expect(secondPendingSave).rejects.toThrow(/complete|补齐|needs input/i);
      await flushPromises();
      expect(errors).toHaveLength(2);
      expect((errors[1] as Error).message).toMatch(/补齐|pending|complete/i);

      target.parameters.account = "case-account";
      expect(target).toMatchObject({ requestOverride: { ...draftRequest, path: "/case-repaired" }, parameters: { account: "case-account", region: "qa" }, requestSettingsOverride: explicitSettings });
      await wrapper.find('[data-testid="case-save"]').trigger("click");
      await flushPromises();
      const finalSave = caseDraftSaveTasks.at(-1);
      if (!finalSave) throw new Error("Case save did not invoke CaseDraftSave after repairing both fields");
      await expect(finalSave).resolves.toMatchObject({ testCase: { id: targetBefore.id } });
      await flushPromises();
      expect(errors).toHaveLength(2);
      expect(caseDraftSaveCalls.at(-1)?.[0]).toMatchObject({ caseId: targetBefore.id, scope: targetBefore.scope });
      expect(caseDraftSaveCalls.at(-1)?.[1]).toMatchObject({ requestOverride: { ...draftRequest, path: "/case-repaired" }, parameters: { account: "case-account", region: "qa" }, requestSettingsOverride: explicitSettings });
      expect(caseDraftSaveResults.at(-1)).toMatchObject({ testCase: { id: targetBefore.id, requestOverride: { ...draftRequest, path: "/case-repaired" }, parameters: { account: "case-account", region: "qa" }, requestSettingsOverride: explicitSettings } });
      const formalAfterSave = await api.apiGet(apiLocator);
      expect(formalAfterSave.api.contract.request).toEqual(formalRequestBefore.api.contract.request);
      expect(formalAfterSave.api.cases.find((testCase) => testCase.id === targetBefore.id && testCase.scope === targetBefore.scope)).toMatchObject({
        id: targetBefore.id,
        scope: targetBefore.scope,
        requestOverride: { ...draftRequest, path: "/case-repaired" },
        parameters: { account: "case-account", region: "qa" },
        requestSettingsOverride: explicitSettings,
      });
      expect(formalAfterSave.api.cases.find((testCase) => testCase.id === other.id && testCase.scope === other.scope)).toEqual(other);

      const projectLocator = { workspaceId: apiLocator.workspaceId, groupId: apiLocator.groupId, projectId: apiLocator.projectId };
      editor.evictProject(projectLocator, workspace.root);
      await editor.load(apiLocator);
      expect(editor.sessions[editor.activeKey!]!.generation).not.toBe(sourceGeneration);
      cases.select(targetBefore.id, targetBefore.scope);
      const reloadedTarget = editor.api!.cases.find((testCase) => testCase.id === targetBefore.id && testCase.scope === targetBefore.scope)!;
      await wrapper.find('[data-testid="case-apply-debug-draft"]').trigger("click");
      await flushPromises();
      expect(reloadedTarget.requestOverride).toEqual(formalRequestBefore.api.contract.request);
      await wrapper.find('[data-testid="case-save"]').trigger("click");
      await flushPromises();
      expect(errors).toHaveLength(2);
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it("captures the full case target before debugStart and refuses to wait after root changes without auto-saving", async () => {
    const { wrapper, api, editor, debug, workspace, apiLocator } = await mountCasePanel({}, true);
    if (!debug) throw new Error("Expected debug store in this case-run fixture");
    editor.api!.documentation = "dirty before run";
    const startStarted = deferred<void>();
    const startGate = deferred<void>();
    let startedInvocation: Parameters<typeof api.debugStart>[0] | null = null;
    api.debugStart = async (invocation) => {
      startedInvocation = invocation;
      startStarted.resolve();
      await startGate.promise;
      return { runId: "late-case-run" };
    };
    const debugWait = vi.spyOn(api, "debugWait");
    const debugCancel = vi.spyOn(api, "debugCancel");
    const fullAssetSave = vi.spyOn(api, "apiSave");
    const caseDraftSave = vi.spyOn(api, "caseDraftSave");
    const caseId = editor.api!.cases[0]!.id;
    const scope = editor.api!.cases[0]!.scope;
    const initialRoot = workspace.root;
    await wrapper.get(`[data-testid="case-run-${caseId}"]`).trigger("click");
    await startStarted.promise;
    if (!startedInvocation) throw new Error("Case run did not invoke DebugStart");
    expect(debug.sending).toBe(true);
    expect(startedInvocation).toMatchObject({
      mode: "case",
      locator: apiLocator,
      case: { ...apiLocator, caseId, scope },
    });
    expect(fullAssetSave).not.toHaveBeenCalled();
    expect(caseDraftSave).not.toHaveBeenCalled();
    expect(workspace.root).toBe(initialRoot);
    workspace.root = `${initialRoot}-copied`;
    startGate.resolve();
    await vi.waitFor(() => expect(debug.sending).toBe(false));
    expect(debugCancel).toHaveBeenCalledWith({ runId: "late-case-run" });
    expect(debugWait).not.toHaveBeenCalled();
    expect(debug.activeRunId).toBeNull();
    expect(debug.results).toEqual({});
    expect(editor.dirty).toBe(true);
  });
});

it.each([0, 1])("restores evidence row %d, confirms expansion and blocks an unverified range", async index => {
  const datasetId = crypto.randomUUID();
  const externalRun = vi.fn(async () => {});
  const { wrapper, editor, position, apiLocator } = await mountCasePanel({ workbench: true, externalRun,
    datasets: [{ id: datasetId, name: "Rows", columns: ["name"], rows: [{ name: "alpha" }, { name: "beta" }] }] });
  const item = editor.api!.cases[0]!;
  const session = editor.sessions[editor.activeKey!]!;
  item.dataDriver = { kind: "dataset", datasetId };
  session.snapshot = JSON.stringify(editor.api);
  const key = evidenceRowKey(apiLocator, { caseId:item.id, scope:item.scope });
  position.evidenceRows[key] = { revision: session.sourceProjectRevision, outer: false, index };
  await wrapper.setProps({ definitionRevision: session.sourceProjectRevision });
  await flushPromises();
  const selector = wrapper.get('[data-testid="case-rows"]');
  const run = wrapper.get('[data-testid="case-run-' + item.id + '"]');
  expect((selector.element as HTMLSelectElement).value).toBe(String(index));
  expect(externalRun).not.toHaveBeenCalled();
  await run.trigger("click");
  expect(externalRun).toHaveBeenCalledExactlyOnceWith({ caseId: item.id, scope: item.scope }, expect.any(String), index, session.sourceProjectRevision);
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await selector.setValue("");
    expect((selector.element as HTMLSelectElement).value).toBe(String(index));
    await selector.setValue("");
    expect(confirm).toHaveBeenCalledTimes(2);
    await run.trigger("click");
    expect(externalRun).toHaveBeenLastCalledWith({ caseId: item.id, scope: item.scope }, expect.any(String), undefined, session.sourceProjectRevision);
    await wrapper.setProps({ definitionRevision: "changed" });
    await flushPromises();
    expect((selector.element as HTMLSelectElement).value).toBe("pending");
    expect(run.attributes("disabled")).toBeDefined();
    expect(externalRun).toHaveBeenCalledTimes(2);
  } finally { confirm.mockRestore(); }
});

it("WQ-10 binds manual toolbar and menu choices to the data revision, including an explicit all-row choice", async () => {
  const datasetId = crypto.randomUUID(), externalRun = vi.fn(async () => {});
  const dataset = { formatVersion: 1 as const, id: datasetId, name: "Orders", columns: ["name"], rows: [{ name: "alpha" }, { name: "beta" }] };
  const { wrapper, editor } = await mountCasePanel({ workbench: true, externalRun, datasets: [dataset], definitionRevision: "first" });
  const item = editor.api!.cases[0]!, identity = { caseId: item.id, scope: item.scope };
  item.dataDriver = { kind: "dataset", datasetId };
  editor.sessions[editor.activeKey!]!.snapshot = JSON.stringify(editor.api);
  await flushPromises();
  const selector = wrapper.get<HTMLSelectElement>('[data-testid="case-rows"]');
  const run = wrapper.get<HTMLButtonElement>('[data-testid="case-run-' + item.id + '"]');
  const menu = wrapper.get(".case-more");
  const menuRun = () => document.querySelector<HTMLButtonElement>('[data-testid="case-menu-run"]')!;
  expect(selector.element.value).toBe("");
  await selector.setValue("1");
  expect(wrapper.find('[data-testid="case-evidence-range"]').exists()).toBe(false);
  await wrapper.setProps({ definitionRevision: "second", datasets: [{ ...dataset, rows: [...dataset.rows].reverse() }] });
  expect(selector.element.value).toBe("pending");
  expect(selector.element.selectedOptions[0]!.textContent).toContain("重新选择执行范围");
  expect(run.element.disabled).toBe(true);
  await menu.trigger("click");
  await flushPromises();
  expect(menuRun().disabled).toBe(true);
  expect(menuRun().textContent).toContain("重新选择执行范围");
  menuRun().click();
  await menu.trigger("click");
  expect(externalRun).not.toHaveBeenCalled();
  await selector.setValue("0");
  await menu.trigger("click");
  await flushPromises();
  expect(menuRun().textContent).toContain("仅第 1 行");
  menuRun().click();
  expect(externalRun).toHaveBeenCalledExactlyOnceWith(identity, expect.any(String), 0, "second");
  await selector.setValue("");
  await run.trigger("click");
  expect(externalRun).toHaveBeenLastCalledWith(identity, expect.any(String), undefined, "second");
  await wrapper.setProps({ definitionRevision: "third", datasets: [{ ...dataset, rows: [{ name: "gamma" }] }] });
  expect(selector.element.value).toBe("pending");
  expect(run.element.disabled).toBe(true);
  await wrapper.setProps({ definitionRevision: undefined });
  expect(selector.element.disabled).toBe(true);
  expect(run.element.disabled).toBe(true);
  expect(externalRun).toHaveBeenCalledTimes(2);
});

describe("EX5-47 单接口断言结果", () => {
  const preview = (text: string) => ({ text, truncated: false });
  const evidence = (id: string, pass = true) => ({
    id: preview(id), op: preview("eq"), selector: preview(id), code: preview(pass ? "OK" : "MISMATCH"),
    message: preview(pass ? "" : "Unexpected item"), pass, ...(!pass && { actual: preview("beta"), expected: preview("alpha") }),
  });
  type Result = import("@apitern/core").DebugResult;
  type Outcome = Result["outcomes"][number];
  async function prepare(driver: "dataset" | "file" | "plain" = "dataset", duplicateIds = false) {
    const dataset = { formatVersion: 1 as const, id: crypto.randomUUID(), name: "Orders", columns: ["item"], rows: [{ item: "alpha" }, { item: "beta" }] };
    let version: string | undefined;
    const { wrapper, editor, apiLocator, i18n } = await mountCasePanel({
      workbench: true, datasets: [dataset], definitionRevision: "saved",
      externalRun: async (_identity: unknown, current?: string) => { version = current; },
    });
    const item = editor.api!.cases[0]!;
    if (driver === "plain") delete item.dataDriver;
    else item.dataDriver = driver === "dataset" ? { kind: "dataset", datasetId: dataset.id } : { sourcePath: "orders.json", format: "json" };
    item.assertions = [
      { id: "status", op: "eq", target: "status", expected: "200" },
      { id: "item", op: "eq", target: "bodyJson", path: "$.item", expected: "{{item}}" },
    ];
    if (duplicateIds) for (const assertion of item.assertions) assertion.id = "shared";
    editor.sessions[editor.activeKey!]!.snapshot = JSON.stringify(editor.api);
    await flushPromises();
    const badges = () => wrapper.findAll(".assertion-row .result-badge").map(b => b.text());
    expect(badges()).toEqual(["未运行", "未运行"]);
    await wrapper.get('[data-testid="case-run-' + item.id + '"]').trigger("click");
    await flushPromises();
    expect(version).toBeTruthy();
    const { collectionId, folderIds, apiId, projectId } = apiLocator;
    const locator = { collectionId, folderIds, apiId, caseId: item.id, scope: item.scope };
    const row = (index?: number, checks = [evidence("item"), evidence("status")]): Outcome => ({
      apiId, caseId: item.id, apiName: "Orders", caseName: item.name, identityAvailable: true, row: index, durationMs: 5,
      passed: checks.every(e => e.pass), assertions: checks.map(e => ({ pass: e.pass, message: e.message.text })),
      evidence: { state: "collected", identity: { projectId, definitionRevision: "saved", locator, rowIndex: index },
        truncated: false, scriptDiagnostics: "not-collected", assertions: checks },
    });
    const show = async (outcomes: Outcome[], rowIndex?: number, cancelled = false, adjust?: (result: Result) => void) => {
      const time = "2026-12-29T00:00:00.000Z", total = driver !== "plain" && rowIndex === undefined ? 2 : 1;
      const failed = outcomes.filter(x => !x.passed).length;
      const result: Result = {
        mode: "case", runId: "example-run", startedAt: time, finishedAt: time,
        source: { sourceKind: "asset", locator: apiLocator, sourceApiRevision: "current" },
        sourceProjectRevision: "saved", executionSnapshotRevision: "saved",
        run: { collectionId, collectionName: "Orders", startedAt: time, finishedAt: time, total, passed: total - failed, failed },
        replay: { mode: "case", sourceKind: "asset", case: { ...apiLocator, caseId: item.id, scope: item.scope },
          rowIndex, parameters: {}, fields: [], available: true },
        outcomes, exchanges: [], exchangeTotal: total, omittedExchangeCount: total, warnings: [], console: [],
      };
      adjust?.(result);
      await wrapper.setProps({ externalCaseRun: { version, rowIndex, cancelled, pending: false, environmentName: null, result, error: null } });
    };
    return { wrapper, item, i18n, row, show, badges };
  }

  it("已执行但没有旧版逐项证据时，不将顺序或用例总结果当成断言结果", async () => {
    const { show, badges, row, i18n } = await prepare();
    await show([{ ...row(0), evidence: undefined }, { ...row(1), evidence: undefined }]);
    expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(badges()).toEqual(["Missing", "Missing"]);
  });

  it("无数据驱动的单次执行没有行号，不把数据行零当作普通结果", async () => {
    const { show, badges, row } = await prepare("plain");
    await show([row()]);
    expect(badges()).toEqual(["通过", "通过"]);
    await show([row(0)]);
    expect(badges()).toEqual(["缺少证据", "缺少证据"]);
  });

  it("定义包含重名断言时，保留整体失败，不把一条失败分配给两条定义", async () => {
    const { show, badges, row, wrapper } = await prepare("plain", true);
    await show([row(undefined, [evidence("shared"), evidence("shared", false)])]);
    expect(debugVerdict(wrapper.props("externalCaseRun")!.result!)).toBe("failed");
    expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    expect(wrapper.find(".assertion-diff").exists()).toBe(false);
  });

  it("旧记录缺字段或行身份冲突时保留缺证状态，只有正文截断不影响完整标识", async () => {
    const { show, badges, row } = await prepare("file");
    const first = row(0);
    first.evidence!.truncated = true;
    await show([first, row(1)]);
    expect(badges()).toEqual(["通过", "通过"]);
    const incomplete: ((result: Result) => void)[] = [
      r => Reflect.deleteProperty(r, "run"),
      r => Reflect.deleteProperty(r, "outcomes"),
      r => Reflect.deleteProperty(r.source, "locator"),
      r => Reflect.deleteProperty(r.outcomes[1]!.evidence!, "identity"),
      r => { r.outcomes[1]!.evidence!.identity.definitionRevision = "other"; },
      r => { r.outcomes[1]!.evidence!.identity.rowIndex = 0; },
      r => { r.replay.identityAvailable = false; },
      r => {
        if (r.replay.mode === "case") delete r.replay.case;
        delete r.outcomes[1]!.evidence!.identity.locator;
      },
      r => { r.outcomes[1]!.row = -1; },
      r => { if (r.replay.mode === "case") r.replay.rowIndex = 1; },
    ];
    for (const adjust of incomplete) {
      await show([row(0), row(1)], undefined, false, adjust);
      expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    }
    await show([0, 1].map(i => ({ ...row(i), skipped: true })));
    expect(badges()).toEqual(["未运行", "未运行"]);
  });

  it("每个断言分别核对所有行，截断或省略的标识即使恰好同名也不能采信", async () => {
    const { show, badges, row } = await prepare();
    await show([row(0), row(1)]);
    expect(badges()).toEqual(["通过", "通过"]);
    const partial = row(1);
    partial.evidence!.assertions!.shift();
    await show([row(0), partial]);
    expect(badges()).toEqual(["通过", "缺少证据"]);
    for (const id of [{ text: "item", truncated: true }, { ...preview("item"), omitted: true }, preview("")]) {
      const clipped = row(0, [evidence("status"), { ...evidence("item", false), id }]);
      await show([clipped, row(1)]);
      expect(badges()).toEqual(["通过", "缺少证据"]);
    }
  });

  it("缺行、重复行或用例与接口身份不符不能拼成通过，指定单行只需该行", async () => {
    const { show, badges, row } = await prepare();
    await show([row(1)], 1);
    expect(badges()).toEqual(["通过", "通过"]);
    for (const replayRow of [undefined, 0]) {
      await show([row(1)], 1, false, result => {
        if (result.replay.mode === "case") result.replay.rowIndex = replayRow;
      });
      expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    }
    await show([row(0)], 1);
    expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    await show([row(2)], 2);
    expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    await show([row(0)]);
    expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    for (const second of [row(0), { ...row(1), caseId: "other" }, { ...row(1), apiId: "other" },
      { ...row(1), caseId: undefined }, { ...row(1), apiId: undefined }]) {
      await show([row(0), second]);
      expect(badges()).toEqual(["缺少证据", "缺少证据"]);
    }
    const duplicate = row(0, [evidence("status"), evidence("item"), evidence("item")]);
    await show([duplicate, row(1)]);
    expect(badges()).toEqual(["通过", "缺少证据"]);
  });

  it.each([0, 1])("已知失败行 %i 优先于另一行缺证，取消与过期不沿用其详情", async (index) => {
    const { wrapper, item, row, show, badges } = await prepare();
    const rows = [row(0), row(1)];
    rows[index] = row(index, [evidence("item", false), evidence("status")]);
    rows[1 - index]!.evidence = undefined;
    await show(rows);
    expect(badges()).toEqual(["缺少证据", "失败"]);
    expect(wrapper.get(".assertion-diff").text()).toContain("数据行 " + (index + 1));
    expect(wrapper.get(".assertion-diff").text()).toContain("beta");
    await show(rows, undefined, true);
    expect(badges()).toEqual(["未运行", "未运行"]);
    expect(wrapper.find(".assertion-diff").exists()).toBe(false);
    await show(rows);
    item.assertions[0]!.expected = "201";
    await flushPromises();
    expect(badges()).toEqual(["未运行", "未运行"]);
    expect(wrapper.find(".assertion-diff").exists()).toBe(false);
  });
});
