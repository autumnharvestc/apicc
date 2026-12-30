// @vitest-environment jsdom
import { openSchema, applySchema } from "./schemaActions.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { Select } from "ant-design-vue";
import { reactive } from "vue";
import { parse, stringify } from "yaml";
import type { ApiAsset, ApiRequest, ResponseBinding } from "@apitern/core";
import { ApiAssetSchema, ContractWorkspaceSchema } from "@apitern/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import OnlineApiEditor from "../../../src/renderer/src/components/OnlineApiEditor.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi, ONLINE_SEED_PROJECT_ID } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { hasAlternateBody, requestRevision } from "../../../src/renderer/src/lib/requestBody.js";

const PATH = `${ONLINE_SEED_PROJECT_ID}/collections/示例集合/apis/示例接口/api.yaml`;
function asset(): ApiAsset {
  return { contract: { formatVersion: 1, id: crypto.randomUUID(), metadata: { name: "编辑器验证", description: "", tags: [], version: "1.0.0", status: "draft" },
    request: { protocol: "http", method: "GET", baseUrl: "", path: "/pets/{id}", pathParams: [], query: [], headers: [], cookies: [], auth: { kind: "none" }, body: { kind: "none" } }, responses: [] }, cases: [], documentation: "" };
}
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
  localStorage.setItem("apicc.locale", "zh-CN");
});
enableAutoUnmount(afterEach);
async function fixture() {
  const api = createMemoryApi();
  const online = createOnlineStore({ api, storage: sessionStorage });
  sessionStorage.clear();
  online.addProfile("http://127.0.0.1:8080", "测试");
  await online.login("alice", "password8"); await online.refreshWorkspaces(); await online.openWorkspace(online.workspaces[0]!);
  await api.onlineFilePut({ workspaceId: online.activeWorkspaceId!, path: PATH, content: stringify(asset()), baseVersion: 1 });
  await online.selectNode("api", PATH);
  const { i18n } = createI18nInstance();
  const wrapper = mount(OnlineApiEditor, { props: { online }, global: { plugins: [i18n] } });
  async function tab(key: string) { await wrapper.get(`[data-testid="online-tab-${key}"]`).trigger("click"); await flushPromises(); }
  async function choose(id: string, value: string) {
    if(id==="body-kind"){
      await wrapper.get('[data-testid="body-kind"] input[value="'+value+'"]').setValue(true);
      await flushPromises();return;
    }
    if(id.startsWith("body-field-kind-")) {
      await wrapper.get('[data-testid="'+id+'"]').setValue(value);await flushPromises();return;
    }
    const select = wrapper.findAllComponents(Select).find(item => item.attributes("data-testid") === id);
    if (!select) throw new Error(`missing select ${id}`);
    select.vm.$emit("update:value", value); await flushPromises();
  }
  async function protocol(kind: ApiRequest["protocol"]) {
    await wrapper.get('[data-testid="online-editor-protocol"]').trigger("click"); await flushPromises();
    await new DOMWrapper(document.body.querySelector(`[data-testid="request-protocol-${kind}"]`)!).trigger("click"); await flushPromises();
  }
  async function saved(): Promise<ApiAsset> {
    await wrapper.get('[data-testid="online-save-btn"]').trigger("click"); await flushPromises();
    expect(online.error).toBeNull(); expect(online.conflict).toBeNull(); expect(online.editorDirty).toBe(false);
    return ApiAssetSchema.parse(parse((await api.onlineFilesGet({ workspaceId: online.activeWorkspaceId!, paths: [PATH] })).files[0]!.content));
  }
  return { api, online, wrapper, i18n, tab, choose, protocol, saved };
}

describe("在线接口真实契约编辑", () => {
  it("XR-09 switching away from populated saved inputs and back without edits keeps the request clean", async () => {
    const f = await fixture();
    await f.tab("body");
    await f.choose("body-kind", "json");
    await f.wrapper.get('[data-testid="body-content"]').setValue('{"saved":1}');
    await f.saved();
    await f.choose("body-kind", "none");
    expect(hasAlternateBody(f.online.editorApi!.contract.request)).toBe(false);
    await f.choose("body-kind", "json");
    expect(f.online.editorDirty).toBe(false);
    await f.choose("body-kind", "multipart");
    await f.wrapper.get('[data-testid="add-form-row"]').trigger("click");
    const panel = f.wrapper.get('[role="tabpanel"].ant-tabs-tabpane-active');
    await panel.get('[data-testid="kv-key"]').setValue("caption");
    await panel.get('[data-testid="kv-value"]').setValue("saved caption");
    await f.saved();
    await f.choose("body-field-kind-0", "file");
    expect(hasAlternateBody(f.online.editorApi!.contract.request)).toBe(false);
    await f.choose("body-field-kind-0", "text");
    expect(f.online.editorDirty).toBe(false);
  });

  it("XR-09 删除后只读查看其他 GraphQL 操作变量，离开原账户时不再显示", async () => {
    const f = await fixture();
    await f.tab("body");
    await f.choose("body-kind", "graphql");
    const operation = () => f.wrapper.get('[data-testid="body-graphql-operation"]');
    const variables = () => f.wrapper.get<HTMLTextAreaElement>('[data-testid="body-variables"]');
    await f.wrapper.get('[data-testid="body-query"]').setValue("query Search { search } query Detail { detail }");
    await operation().setValue("Search");
    await variables().setValue('{"term":"current"}');
    await operation().setValue("Detail");
    await variables().setValue('{"id":');
    await operation().setValue("Search");
    const request = f.online.editorApi!.contract.request;
    const before = JSON.stringify(request), revision = requestRevision(request);
    const buffer = f.online.sessions[f.online.activeWorkspaceId!]!.buffers[PATH]!;
    buffer.removed = true;
    await flushPromises();
    expect(variables().element.value).toBe('{"term":"current"}');
    const retained = () => f.wrapper.get('[data-testid="retained-graphql-variables"]');
    expect(retained().text()).toContain("Detail");
    const field = retained().get<HTMLTextAreaElement>("textarea").element;
    expect(field).toMatchObject({ value: '{"id":', readOnly: true, disabled: false });
    field.select();
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe('{"id":');
    expect(f.wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
    const owner = f.online.user!;
    f.online.user = { ...owner, id: "other" };
    await flushPromises();
    expect(f.wrapper.find('[data-testid="retained-graphql-variables"]').exists()).toBe(false);
    f.online.user = null;
    await flushPromises();
    expect(f.wrapper.find('[data-testid="retained-graphql-variables"]').exists()).toBe(false);
    f.online.user = owner;
    await flushPromises();
    await f.tab("body");
    expect(retained().get<HTMLTextAreaElement>("textarea").element.value).toBe('{"id":');
    expect(JSON.stringify(request)).toBe(before);
    expect(requestRevision(request)).toBe(revision);
    buffer.removed = false;
    await flushPromises();
    await operation().setValue("Detail");
    expect(variables().element.value).toBe('{"id":');
  });

  it("XR-09 删除后查看隐藏的 multipart 文本和文件不切换实际分段", async () => {
    const f = await fixture();
    f.i18n.global.locale.value = "en";
    await f.tab("body");
    await f.choose("body-kind", "multipart");
    const panel = () => f.wrapper.get('[role="tabpanel"].ant-tabs-tabpane-active');
    await f.wrapper.get('[data-testid="add-form-row"]').trigger("click");
    await panel().get('[data-testid="kv-key"]').setValue("document");
    await f.choose("body-field-kind-0", "file");
    await f.wrapper.get('[data-testid="body-file-path-0"]').setValue("upload/report.txt");
    await f.wrapper.get('[data-testid="body-filename-0"]').setValue("remote.txt");
    await f.choose("body-field-kind-0", "text");
    await f.wrapper.get('[data-testid="add-form-row"]').trigger("click");
    await panel().findAll('[data-testid="kv-key"]')[1]!.setValue("caption");
    await f.choose("body-field-kind-1", "file");
    await f.choose("body-field-kind-1", "text");
    await panel().findAll('[data-testid="kv-value"]')[1]!.setValue("hidden caption");
    await f.choose("body-field-kind-1", "file");
    await f.choose("body-kind", "none");
    const request = f.online.editorApi!.contract.request;
    const before = JSON.stringify(request), revision = requestRevision(request);
    f.online.sessions[f.online.activeWorkspaceId!]!.buffers[PATH]!.removed = true;
    await flushPromises();
    await f.choose("body-kind", "multipart");
    const retained = panel().get('[data-testid="retained-multipart-parts"]');
    expect(retained.text()).toContain("document");
    expect(retained.text()).toContain("caption");
    expect(retained.get('[data-testid="body-file-path-0"]').element).toMatchObject({ value: "upload/report.txt", readOnly: true, disabled: false });
    expect(retained.get('[data-testid="body-filename-0"]').element).toMatchObject({ value: "remote.txt", readOnly: true });
    expect(retained.get("textarea").element).toMatchObject({ value: "hidden caption", readOnly: true, disabled: false });
    expect(panel().get('[data-testid="body-field-kind-0"]').element).toMatchObject({ value: "text", disabled: true });
    expect(panel().get('[data-testid="body-field-kind-1"]').element).toMatchObject({ value: "file", disabled: true });
    expect(f.wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
    expect(JSON.stringify(request)).toBe(before);
    expect(requestRevision(request)).toBe(revision);
  });

  it("XR-09 reviews only retained body kinds without changing a deleted request or its hidden edits", async () => {
    const f = await fixture();
    f.i18n.global.locale.value = "en";
    await f.tab("body");
    const request = f.online.editorApi!.contract.request;
    const buffer = f.online.sessions[f.online.activeWorkspaceId!]!.buffers[PATH]!;
    await f.choose("body-kind", "xml");
    await f.choose("body-kind", "urlencoded");
    await f.wrapper.get('[data-testid="add-form-row"]').trigger("click");
    const value = () => f.wrapper.get<HTMLInputElement>('[role="tabpanel"].ant-tabs-tabpane-active [data-testid="kv-value"]');
    await value().setValue("project value");
    await f.choose("body-kind", "binary");
    await f.wrapper.get('[data-testid="body-binary-path"]').setValue("folder/example.txt");
    await f.choose("body-kind", "text");
    await f.wrapper.get('[data-testid="body-content"]').setValue("kept as text");
    await f.choose("body-kind", "json");
    await f.wrapper.get('[data-testid="body-content"]').setValue('{"unfinished":');
    await f.choose("body-kind", "none");
    const stored = JSON.stringify(buffer), revision = requestRevision(request);
    buffer.removed = true;
    await flushPromises();
    expect(f.wrapper.get('[data-testid="online-removed-draft"]').text()).toContain("cannot send or save");
    expect(f.wrapper.get('[data-testid="body-kind"]').text()).toContain("At deletion");
    expect(f.wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
    expect(f.wrapper.find('[data-testid="body-kind"] input[value="xml"]').exists()).toBe(false);
    await f.choose("body-kind", "urlencoded");
    expect(value().element).toMatchObject({ value: "project value", readOnly: true, disabled: false });
    expect(f.wrapper.get('[data-testid="add-form-row"]').attributes("disabled")).toBeDefined();
    await f.choose("body-kind", "binary");
    expect(f.wrapper.get('[data-testid="body-binary-path"]').element).toMatchObject({ value: "folder/example.txt", readOnly: true, disabled: false });
    const content = () => f.wrapper.get<HTMLTextAreaElement>('[data-testid="body-content"]').element;
    await f.choose("body-kind", "text");
    expect(content().value).toBe("kept as text");
    expect(content().readOnly).toBe(true);
    await f.choose("body-kind", "json");
    expect(content().value).toBe('{"unfinished":');
    expect(content().readOnly).toBe(true);
    expect(request).toMatchObject({ body: { kind: "none" } });
    expect(f.online.editorDirty).toBe(true);
    expect(requestRevision(request)).toBe(revision);
    expect(JSON.stringify({ ...buffer, removed: undefined })).toBe(stored);
    buffer.removed = false;
    await flushPromises();
    expect(f.wrapper.find('[data-testid="body-content"]').exists()).toBe(false);
    await f.choose("body-kind", "text");
    expect(content().value).toBe("kept as text");
    await f.choose("body-kind", "json");
    expect(content().value).toBe('{"unfinished":');
  });

  it("在线保存提示在再次修改请求时立即清除", async () => {
    const f = await fixture();
    await f.tab("body");
    await f.choose("body-kind", "json");
    const content = () => f.wrapper.get('[data-testid="body-content"]');
    await content().setValue('{"price":1}');
    expect((await f.saved()).contract.request).toMatchObject({ body: { content: '{"price":1}' } });
    expect(f.wrapper.find('[data-testid="online-saved-tip"]').exists()).toBe(true);
    await content().setValue('{"price":2}');
    expect(f.online.editorDirty).toBe(true);
    expect(f.wrapper.find('[data-testid="online-saved-tip"]').exists()).toBe(false);
  });

  it("按协议保留未完成的参数规则，保存 SOAP 后切回 HTTP 仍可继续修改", async () => {
    const f = await fixture();
    await f.tab("query");
    await f.wrapper.get('[data-testid="add-query"]').trigger("click");
    await f.wrapper.get('[data-testid="kv-key"]').setValue("item");
    await f.wrapper.get('[data-testid="parameter-details-query-0"]').trigger("click");
    await openSchema(f.wrapper);
    await f.wrapper.get('[data-testid="schema-enum"]').setValue('["unclosed');
    expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeDefined();
    await f.protocol("soap");
    expect(f.wrapper.find('[data-testid="online-invalid-contract"]').exists()).toBe(false);
    await f.wrapper.get('[data-testid="online-save-btn"]').trigger("click");
    await flushPromises();
    expect(f.online.error).toBeNull();
    const stored = await f.api.onlineFilesGet({ workspaceId: f.online.activeWorkspaceId!, paths: [PATH] });
    expect(ApiAssetSchema.parse(parse(stored.files[0]!.content)).contract.request.protocol).toBe("soap");
    expect(f.online.editorDirty).toBe(true);
    await f.protocol("http");
    await f.tab("query");
    expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeDefined();
    if (!f.wrapper.find('[data-testid="schema-row"]').exists()) await f.wrapper.get('[data-testid="parameter-details-query-0"]').trigger("click");
    if (!f.wrapper.find('[data-testid="schema-enum"]').exists()) await openSchema(f.wrapper);
    expect((f.wrapper.get('[data-testid="schema-enum"]').element as HTMLTextAreaElement).value).toBe('["unclosed');
  });

  it("从在线请求的模型引用定位项目资产", async () => {
    const f = await fixture();
    const viewModel = vi.fn();
    await f.wrapper.setProps({ viewModel });
    const request = f.online.editorApi!.contract.request;
    if (request.protocol !== "http") throw new Error("HTTP expected");
    const modelId = "c0000000-0000-4000-8000-000000000011";
    request.body = { kind: "json", content: "{}", schema: { kind: "modelRef", modelId } };
    await f.tab("body");
    await f.wrapper.get('[data-testid="body-structure"]').trigger("click");
    const link = f.wrapper.get('[data-testid="schema-view-model"]');
    await link.trigger("click");
    expect(viewModel).toHaveBeenCalledWith(modelId, link.element);
    const ref = { kind: "modelRef", modelId } as const;
    request.body = { kind: "urlencoded", fields: [{id: crypto.randomUUID(), name:"qty", value:"1", enabled:true}],
      schema: {kind:"object",properties:{qty:ref},additionalProperties:true,required:["qty"]} };
    await flushPromises();
    await f.wrapper.get('[data-testid="parameter-details-form-0"]').trigger("click");
    await f.wrapper.get('[data-testid="schema-view-model"]').trigger("click");
    expect(viewModel).toHaveBeenCalledTimes(2);
  });

  it.each(["xml","text"] as const)("按原文应用 %s 示例，可撤回且不覆盖其他正文",async kind=>{
    const f=await fixture();await f.tab("body");await f.choose("body-kind",kind);
    const body=f.online.editorApi!.contract.request;
    if(body.protocol!=="http" || (body.body.kind!=="xml" && body.body.kind!=="text"))throw Error("body expected");
    const raw=kind==="text"?'hello\\name\n"ok"':'<item id="1">ok</item>';
    body.body.content='before';
    body.body.schema={kind:"scalar",type:"string",examples:[raw, {a:1}]};await flushPromises();
    expect(f.wrapper.get('[data-testid=body-examples]').text()).not.toContain("JSON");
    await f.wrapper.get('[data-testid=body-example-use-0]').trigger('click');
    expect(body.body.content).toBe(raw);
    await f.wrapper.get('[data-testid=body-example-undo]').trigger('click');
    expect(body.body.content).toBe("before");
    await f.wrapper.get('[data-testid=body-example-use-1]').trigger('click');
    expect(body.body.content).toBe("before");
    expect(f.wrapper.get('[data-testid=body-example-error]').text()).toContain("字符串");
  });
  it("保留正文类型草稿和错误，保存仅提交当前正文并清理旧值", async () => {
    const f=await fixture(); await f.tab("body");await f.choose("body-kind","json");
    await f.wrapper.get('[data-testid=body-content]').setValue('{"original":1}');
    await f.wrapper.get('[data-testid=schema-add]').trigger('click');
    await openSchema(f.wrapper);
    await f.wrapper.get('[data-testid=schema-examples]').setValue('["bad');
    await f.choose("body-kind","text");
    expect(f.wrapper.find('[data-testid=online-invalid-contract]').exists()).toBe(false);
    await f.wrapper.get('[data-testid=body-content]').setValue('new');
    await f.choose("body-kind","json");
    expect((f.wrapper.get('[data-testid=body-content]').element as HTMLTextAreaElement).value).toBe('{"original":1}');
    await openSchema(f.wrapper);
    expect((f.wrapper.get('[data-testid=schema-examples]').element as HTMLTextAreaElement).value).toBe('["bad');
    await f.choose("body-kind","text");
    expect((await f.saved()).contract.request).toMatchObject({body:{kind:'text',content:'new'}});
    await f.choose("body-kind","json");
    expect((f.wrapper.get('[data-testid=body-content]').element as HTMLTextAreaElement).value).toBe('');
  });
  it("online draft authentication distinguishes explicit opt-out from inheritance after saving", async () => {
    const f = await fixture();
    const draft = reactive({ name: "Login", request: asset().contract.request, target: null, busy: false, error: "", pending: null, needsTarget: true });
    await f.wrapper.setProps({ draft, draftWritable: true });
    await f.tab("auth");
    const select = () => f.wrapper.get('[data-testid="auth-type"]');
    expect(select().text()).toContain("保存后继承上级");
    await f.choose("auth-type", "none");
    expect(draft.request).toMatchObject({ auth: { kind: "none" }, disableInheritedAuth: true });
    expect(select().text()).toContain("无认证");
    await f.protocol("soap");
    expect(draft.request.disableInheritedAuth).toBe(true);
    await f.choose("auth-type", "inherit");
    expect(draft.request.disableInheritedAuth).toBeUndefined();
    expect(f.wrapper.find('[data-testid="online-tab-effective"]').exists()).toBe(false);
    await f.choose("auth-type", "none");
    await f.choose("auth-type", "bearer");
    expect(draft.request.auth.kind).toBe("bearer");
    expect(draft.request.disableInheritedAuth).toBeUndefined();
    expect(f.online.editorDirty).toBe(false);
  });
  it("批量编辑遇到外部参数更新时停止应用，切换协议后丢弃旧弹窗", async () => {
    const f = await fixture();
    await f.tab("query");
    await f.wrapper.get('[data-testid="add-query"]').trigger("click");
    await f.wrapper.get('[data-testid="bulk-edit-query"]').trigger("click"); await flushPromises();
    const modal = new DOMWrapper(document.body);
    await modal.get('[data-testid="bulk-text"]').setValue("stage=one");
    f.online.editorApi!.contract.request.query[0]!.value = "external";
    await flushPromises();
    expect(modal.get('[role="alert"]').text()).toContain("参数已更新");
    expect(modal.get('[data-testid="bulk-apply"]').attributes("disabled")).toBeDefined();
    await f.protocol("websocket");
    expect(modal.find('[data-testid="bulk-text"]').exists()).toBe(false);
    expect(f.online.editorApi!.contract.request.query.map(row => row.value)).toEqual(["external"]);
  });

  it.each(["http", "soap", "websocket"] as const)("批量编辑 %s 的请求头和查询参数保留顺序、模板和原始值", async kind => {
    const f = await fixture();
    if (kind !== "http") await f.protocol(kind);
    const request = f.online.editorApi!.contract.request;
    request.query = [
      { kind: "inline", id: crypto.randomUUID(), name: "q", required: false, enabled: true, description: "one", schema: { kind: "scalar", type: "string" } },
      { kind: "inline", id: crypto.randomUUID(), name: "q", required: true, enabled: true, description: "two", schema: { kind: "scalar", type: "string" }, value: "old" },
    ];
    const [first, second] = request.query;
    const modal = new DOMWrapper(document.body);
    const edit = async (location: string, text: string) => {
      await f.tab(location);
      await f.wrapper.get(`[data-testid="bulk-edit-${location}"]`).trigger("click"); await flushPromises();
      await modal.get('[data-testid="bulk-text"]').setValue(text);
      await modal.get('[data-testid="bulk-apply"]').trigger("click"); await flushPromises();
    };
    await edit("query", "q=+%2B\nq=\nq=old");
    expect(request.query).toEqual([expect.objectContaining({ name: "q", value: "+%2B" }), first, second]);
    await edit("query", "q=+%2B\nq=\nq={{next}}");
    expect(request.query[2]).toEqual({ ...second, value: "{{next}}" });
    expect(Object.hasOwn(request.query[1]!, "value")).toBe(false);
    await edit("header", "X-Time: 12:30\nX-Signed:  a=b ");
    await edit("cookie", "key=abc==");
    await edit("path", "id=43");
    const other = kind === "websocket" ? "http" : "websocket";
    await f.protocol(other);
    expect(f.online.editorApi!.contract.request.protocol).toBe(other);
    await f.protocol(kind);
    const saved = (await f.saved()).contract.request;
    expect(saved.protocol).toBe(kind);
    expect(saved.headers.map(item => item.value)).toEqual(["12:30", " a=b "]);
    expect(saved.query).toEqual(request.query);
    expect(saved.cookies[0]?.value).toBe("abc==");
    expect(saved.pathParams[0]?.value).toBe("43");
  });

  it("clears a removed parameter schema draft only after online query replacement", async () => {
    const f = await fixture();
    await f.wrapper.get('[data-testid="add-query"]').trigger("click");
    await f.wrapper.get('[data-testid="kv-key"]').setValue("obsolete");
    await f.wrapper.get('[data-testid="parameter-details-query-0"]').trigger("click");
    await openSchema(f.wrapper);
    await f.wrapper.get('[data-testid="schema-enum"]').setValue("[");
    expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeDefined();
    await f.wrapper.get('[data-testid="online-editor-url"]').setValue("/orders?fresh=1");
    await f.wrapper.get('[data-testid="address-replace"]').trigger("click");
    expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeUndefined();
    expect((await f.saved()).contract.request.query).toMatchObject([{name:"fresh",value:"1"}]);
  });

  it("moves pasted query to the table without losing duplicate keys and blocks malformed paths", async () => {
    const f = await fixture();
    const input = f.wrapper.get('[data-testid="online-editor-url"]');
    const request = f.online.editorApi!.contract.request;
    request.query = [];
    await input.setValue("/orders/{{id}}?x=1&x=2");
    await input.trigger("blur");
    expect(request.path).toBe("/orders/{{id}}");
    expect(request.query.map(q => q.value)).toEqual(["1","2"]);
    await input.setValue("/merge?x=3");
    await input.trigger("blur");
    expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeDefined();
    await f.wrapper.get('[data-testid="address-merge"]').trigger("click");
    expect(request.query.map(q => q.value)).toEqual(["1","2","3"]);
    await input.setValue("/bad#fragment");
    expect(f.wrapper.get('[data-testid="address-error"]').text()).toContain("#");
    const put = vi.spyOn(f.api, "onlineFilePut");
    await f.online.saveApi();
    expect(put).not.toHaveBeenCalled();
  });
  it.each(["parameter", "body", "response"] as const)("%s 契约无效原始输入纳入dirty并拒绝保存旧对象，切页保留后可修正", async section => {
    const f = await fixture();
    if (section === "parameter") { await f.tab("path"); await f.wrapper.get('[data-testid="add-path"]').trigger("click"); await f.wrapper.get('[data-testid="parameter-details-path-0"]').trigger("click"); }
    if (section === "body") { await f.tab("body"); await f.choose("body-kind", "json"); await f.wrapper.get('[data-testid="online-body-schema"] [data-testid="schema-add"]').trigger("click"); }
    if (section === "response") {
      await f.wrapper.get('[data-testid="response-add"]').trigger("click");
      await f.wrapper.get('[data-testid="response-pane-examples"]').trigger("click");
      await f.wrapper.get('[data-testid^="response-example-add-"]').trigger("click");
    }
    await f.saved();
    const selector = section === "response" ? '[data-testid="response-example-0-0"]' : '[data-testid="schema-enum"]';
    if (section !== "response") await openSchema(f.wrapper);
    await f.wrapper.get(selector).setValue('["unfinished');
    expect(f.online.editorDirty).toBe(true); expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeDefined();
    const put = vi.spyOn(f.api, "onlineFilePut"); await f.online.saveApi(); expect(put).not.toHaveBeenCalled();
    await f.online.selectNode("project", ""); await flushPromises(); await f.online.selectNode("api", PATH); await flushPromises();
    if (section === "parameter") { await f.tab("path"); await f.wrapper.get('[data-testid="parameter-details-path-0"]').trigger("click"); }
    if (section === "body") await f.tab("body");
    if (section !== "response") await openSchema(f.wrapper);
    expect((f.wrapper.get(selector).element as HTMLTextAreaElement).value).toBe('["unfinished');
    await f.wrapper.get(selector).setValue('["fixed"]');
    if (section !== "response") await applySchema(f.wrapper);
    expect(f.wrapper.get('[data-testid="online-save-btn"]').attributes("disabled")).toBeUndefined();
    const saved = await f.saved(); expect(put).toHaveBeenCalledOnce();
    if (section === "parameter") expect(saved.contract.request.pathParams[0]).toMatchObject({ schema: { enum: ["fixed"] } });
    if (section === "body") expect(saved.contract.request).toMatchObject({ body: { schema: { enum: ["fixed"] } } });
    if (section === "response") expect(saved.contract.responses[0]).toMatchObject({ content: { "application/json": { examples: [{ value: ["fixed"] }] } } });
  });

  it("业务JSON正文允许保存原文，Schema错误仅阻断契约控件", async () => {
    const f = await fixture(); await f.tab("body"); await f.choose("body-kind", "json");
    await f.wrapper.get('[data-testid="body-content"]').setValue('{"template":"{{runtime-value}}", unfinished');
    expect((await f.saved()).contract.request).toMatchObject({ body: { content: '{"template":"{{runtime-value}}", unfinished' } });
  });

  it("未保存新草稿按对象保留Schema原始输入，只读和无效输入不发出保存", async () => {
    const f = await fixture();
    const createDraft = () => reactive({ name: "新接口", request: asset().contract.request, responses: [] as ResponseBinding[], target: { kind: "container" as const, collectionId: crypto.randomUUID(), folderIds: [] }, busy: false, error: "", pending: null, needsTarget: false });
    const first = createDraft(), second = createDraft();
    await f.wrapper.setProps({ draft: first, draftWritable: true, targets: [{ target: first.target, label: "模块" }] });
    await f.tab("body"); await f.choose("body-kind", "json"); await f.wrapper.get('[data-testid="online-body-schema"] [data-testid="schema-add"]').trigger("click");
    await openSchema(f.wrapper);
    await f.wrapper.get('[data-testid="schema-default"]').setValue('{"unfinished');
    await f.wrapper.get('[data-testid="online-save-btn"]').trigger("click"); expect(f.wrapper.emitted("save-draft")).toBeUndefined();
    await f.wrapper.setProps({ draft: second, targets: [{ target: second.target, label: "模块" }] });
    expect(f.wrapper.find('[data-testid="online-invalid-contract"]').exists()).toBe(false);
    await f.wrapper.setProps({ draft: first, targets: [{ target: first.target, label: "模块" }], draftWritable: false });
    await openSchema(f.wrapper);
    expect((f.wrapper.get('[data-testid="schema-default"]').element as HTMLTextAreaElement).value).toBe('{"unfinished');
    expect(f.wrapper.get('[data-testid="online-body-schema"] [data-testid="schema-kind"]').attributes("disabled")).toBeDefined();
    expect(f.wrapper.get('[data-testid="schema-default"]').attributes("disabled")).toBeDefined();
    await f.wrapper.setProps({ draftWritable: true });
    await f.wrapper.get('[data-testid="schema-default"]').setValue('{"fixed":true}');
    await applySchema(f.wrapper);
    await f.wrapper.get('[data-testid="online-save-btn"]').trigger("click");
    expect(f.wrapper.emitted("save-draft")).toHaveLength(1);
    expect(first.request).toMatchObject({ body: { schema: { default: { fixed: true } } } });
  });

  it("显式重载丢弃无效Schema原文；删除参数或更换正文不留下保存阻断", async () => {
    const f = await fixture(); await f.tab("body"); await f.choose("body-kind", "json");
    await f.wrapper.get('[data-testid="online-body-schema"] [data-testid="schema-add"]').trigger("click"); await f.saved();
    await openSchema(f.wrapper);
    await f.wrapper.get('[data-testid="schema-examples"]').setValue('["unfinished');
    await f.online.selectNode("api", PATH, { force: true }); await flushPromises();
    await openSchema(f.wrapper);
    expect((f.wrapper.get('[data-testid="schema-examples"]').element as HTMLTextAreaElement).value).toBe(""); expect(f.online.editorDirty).toBe(false);
    await f.wrapper.get('[data-testid="schema-examples"]').setValue('["unfinished'); await f.choose("body-kind", "none");
    expect(f.wrapper.find('[data-testid="online-invalid-contract"]').exists()).toBe(false);
    await f.tab("path"); await f.wrapper.get('[data-testid="add-path"]').trigger("click"); await f.wrapper.get('[data-testid="parameter-details-path-0"]').trigger("click");
    await openSchema(f.wrapper);
    await f.wrapper.get('[data-testid="schema-enum"]').setValue('["unfinished'); await f.wrapper.get('[data-testid="kv-remove"]').trigger("click");
    expect(f.wrapper.find('[data-testid="online-invalid-contract"]').exists()).toBe(false); await f.saved();
  });

  it("四类参数编辑名称、值、描述、必填和 Schema 后经 saveApi 保存", async () => {
    const f = await fixture();
    for (const [location, key] of [["path", "pathParams"], ["query", "query"], ["header", "headers"], ["cookie", "cookies"]] as const) {
      await f.tab(location);
      await f.wrapper.get(`[data-testid="add-${location}"]`).trigger("click");
      const panel = f.wrapper.get(`[data-testid="online-parameters-${location}"]`);
      await panel.get('[data-testid="kv-key"]').setValue(location === "path" ? "id" : location);
      await panel.get('[data-testid="kv-value"]').setValue("42");
      await panel.get('[data-testid="parameter-description"]').setValue("业务说明");
      await panel.get(`[data-testid="parameter-details-${location}-0"]`).trigger("click");
      await panel.get(`[data-testid="parameter-required-${location}-0"]`).setValue(true);
      await panel.get('[data-testid="schema-kind"]').setValue("integer");
      expect(f.online.editorApi!.contract.request[key][0]).toMatchObject({ name: location === "path" ? "id" : location, value: "42", description: "业务说明", required: true, schema: { type: "integer" } });
    }
    const saved = await f.saved();
    for (const key of ["pathParams", "query", "headers", "cookies"] as const) expect(saved.contract.request[key][0]).toMatchObject({ value: "42", required: true, schema: { type: "integer" } });
  });

  it("编辑认证、JSON Schema 和响应契约并保留协议草稿", async () => {
    const f = await fixture();
    await f.tab("auth"); await f.choose("auth-type", "basic");
    await f.wrapper.get('[data-testid="auth-basic-username"]').setValue("alice");
    await f.wrapper.get('[data-testid="auth-reference-id"]').setValue("team-password");
    await f.tab("body"); await f.choose("body-kind", "json");
    await f.wrapper.get('[data-testid="body-content"]').setValue('{"id":42}');
    await f.wrapper.get('[data-testid="online-body-schema"] [data-testid="schema-add"]').trigger("click");
    await f.wrapper.get('[data-testid="online-response-contract"] summary').trigger("click");
    await f.wrapper.get('[data-testid="response-add"]').trigger("click");
    await f.wrapper.get('[data-testid="response-status-0"]').setValue("201");
    await f.wrapper.get('[data-testid="response-description-0"]').setValue("已创建");
    const before = await f.saved();
    expect(before.contract.request).toMatchObject({ auth: { kind: "basic", username: "alice", password: { id: "team-password" } }, body: { kind: "json", content: '{"id":42}', schema: { kind: "object" } } });
    expect(before.contract.responses[0]).toMatchObject({ status: "201", description: "已创建" });
    for (const protocol of ["soap", "websocket", "http"]) {
      await f.wrapper.get('[data-testid="online-editor-protocol"]').trigger("click"); await flushPromises();
      await new DOMWrapper(document.body.querySelector(`[data-testid="request-protocol-${protocol}"]`)!).trigger("click"); await flushPromises();
      if (protocol === "soap") { await f.tab("body"); await f.wrapper.get('[data-testid="body-content"]').setValue("<soap/>"); await f.wrapper.get('[data-testid="editor-soap-action"]').setValue("create"); }
      if (protocol === "websocket") { await f.tab("body"); await f.wrapper.get('[data-testid="body-content"]').setValue("hello"); }
    }
    expect(f.online.editorApi!.contract.request).toEqual(before.contract.request);
    await f.wrapper.get('[data-testid="online-editor-protocol"]').trigger("click"); await flushPromises();
    await new DOMWrapper(document.body.querySelector('[data-testid="request-protocol-soap"]')!).trigger("click"); await flushPromises();
    const soap = await f.saved(); expect(soap.contract.request).toMatchObject({ protocol: "soap", method: "POST", envelope: "<soap/>", soapAction: "create" });
  });

  it("只读禁用编辑与保存；新草稿编辑原对象并发出父级保存事件", async () => {
    const f = await fixture();
    f.online.sessions[f.online.activeWorkspaceId!]!.projects.forEach(project => { project.myRole = "VIEWER"; });
    f.online.sessions[f.online.activeWorkspaceId!]!.workspace.myRole = "VIEWER"; await flushPromises();
    expect(f.wrapper.find('[data-testid="online-save-btn"]').exists()).toBe(false);
    await f.tab("path"); expect(f.wrapper.get('[data-testid="add-path"]').attributes("disabled")).toBeDefined();
    await f.tab("auth"); expect(f.wrapper.get('[data-testid="auth-type"]').classes()).toContain("ant-select-disabled");
    const draft = reactive({ name: "新接口", request: asset().contract.request as ApiRequest, responses: [] as ResponseBinding[], target: { kind: "container" as const, collectionId: crypto.randomUUID(), folderIds: [] }, busy: false, error: "", pending: null, needsTarget: false });
    await f.wrapper.setProps({ draft, draftWritable: true, targets: [{ target: draft.target, label: "模块" }] });
    await f.tab("cookie"); await f.wrapper.get('[data-testid="add-cookie"]').trigger("click");
    await f.wrapper.get('[data-testid="online-parameters-cookie"] [data-testid="kv-key"]').setValue("session");
    await f.wrapper.get('[data-testid="online-response-contract"] summary').trigger("click"); await f.wrapper.get('[data-testid="response-add"]').trigger("click");
    await f.wrapper.get('[data-testid="online-save-btn"]').trigger("click");
    expect(draft.request.cookies[0]).toMatchObject({ name: "session" }); expect(draft.responses).toHaveLength(1);
    expect(f.wrapper.emitted("save-draft")).toHaveLength(1);
  });

  it("GraphQL、表单、multipart 文件和二进制编辑实际保存完整正文", async () => {
    const f = await fixture(); await f.tab("body");
    await f.choose("body-kind", "graphql");
    await f.wrapper.get('[data-testid="body-query"]').setValue("query Pet($id: ID!) { pet(id: $id) { id } }");
    await f.wrapper.get('[data-testid="body-variables"]').setValue('{"id":42}');
    await f.wrapper.get('[data-testid="body-graphql-operation"]').setValue("Pet");
    expect((await f.saved()).contract.request).toMatchObject({ protocol: "http", body: { kind: "graphql", query: "query Pet($id: ID!) { pet(id: $id) { id } }", variables: '{"id":42}', operationName: "Pet" } });
    await f.choose("body-kind", "urlencoded"); await f.wrapper.get('[data-testid="add-form-row"]').trigger("click");
    const form = f.wrapper.get('[role="tabpanel"].ant-tabs-tabpane-active');
    await form.get('[data-testid="kv-key"]').setValue("pet"); await form.get('[data-testid="kv-value"]').setValue("小白");
    expect((await f.saved()).contract.request).toMatchObject({ body: { kind: "urlencoded", fields: [{ name: "pet", value: "小白", enabled: true }] } });
    await f.choose("body-kind", "multipart"); await f.wrapper.get('[data-testid="add-form-row"]').trigger("click");
    await f.choose("body-field-kind-0", "file");
    await f.wrapper.get('[role="tabpanel"].ant-tabs-tabpane-active [data-testid="kv-key"]').setValue("upload");
    await f.wrapper.get('[data-testid="body-file-path-0"]').setValue("D:/files/pet.txt");
    await f.wrapper.get('[data-testid="body-filename-0"]').setValue("宠物.txt");
    await f.wrapper.get('[data-testid="body-file-content-type-0"]').setValue("text/plain");
    expect((await f.saved()).contract.request).toMatchObject({ body: { kind: "multipart", entries: [{ kind: "file", name: "upload", file: { path: "D:/files/pet.txt" }, filename: "宠物.txt", contentType: "text/plain", enabled: true }] } });
    await f.choose("body-kind", "binary");
    const pick = vi.fn(async () => ({ path: "D:/files/contract.pdf", name: "contract.pdf", size: 1234 })); await f.wrapper.setProps({ api: { debugPickFile: pick } });
    await f.wrapper.get('[data-testid="body-binary-pick"]').trigger("click"); await flushPromises(); expect(pick).toHaveBeenCalledOnce();
    await f.wrapper.get('[data-testid="body-binary-content-type"]').setValue("application/pdf");
    expect((await f.saved()).contract.request).toMatchObject({ body: { kind: "binary", file: { path: "D:/files/contract.pdf" }, contentType: "application/pdf" } });
  });

  it.each(["xml", "text"] as const)("%s 正文与 Schema 由同一保存入口持久化", async kind => {
    const f = await fixture(); await f.tab("body"); await f.choose("body-kind", kind);
    await f.wrapper.get('[data-testid="body-content"]').setValue(kind === "xml" ? "<pet/>" : "宠物");
    await f.wrapper.get('[data-testid="online-body-schema"] [data-testid="schema-add"]').trigger("click");
    const saved = await f.saved(); expect(saved.contract.request).toMatchObject({ body: { kind, content: kind === "xml" ? "<pet/>" : "宠物", schema: { kind: "object" } } });
  });

  it("edits a query limit and fills a negative sample without committing or running it", async () => {
    const f = await fixture();
    const request = f.online.editorApi!.contract.request;
    request.query = [{ kind: "inline", id: crypto.randomUUID(), name: "size", enabled: true, description: "", value: "2", required: true,
      schema: { kind: "scalar", type: "integer", maximum: 10 } }];
    const writes = vi.spyOn(f.api, "onlineFilePut");
    await f.tab("query");
    await f.wrapper.get('[data-testid="field-constraints"]').trigger("click");
    await f.wrapper.get('[data-testid="rule-max"]').setValue("5");
    await f.wrapper.get('[data-testid="rule-apply"]').trigger("click");
    await f.wrapper.get('[data-testid="field-values"]').trigger("click");
    await f.wrapper.get('[data-testid="sample-above"]').trigger("click");
    expect(request.query[0]).toMatchObject({ value: "6", schema: { maximum: 5 } });
    expect(f.wrapper.get('[data-testid="field-warning"]').text()).toContain("≤ 5");
    expect(writes).not.toHaveBeenCalled();
    expect((await f.saved()).contract.request.query[0]).toMatchObject({ value: "6", schema: { maximum: 5 } });
  });

  it("设计与调试共享可见的参数行、未应用范围和只读权限，响应页独立", async () => {
    const f = await fixture();
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    project.collections[0]!.apis = [f.online.editorApi!];
    f.online.execution.project = project;
    const request = f.online.editorApi!.contract.request;
    request.query = [{ kind: "inline", id: crypto.randomUUID(), name: "pageSize", enabled: true, description: "每页条数", value: "20",
      required: false, schema: { kind: "scalar", type: "integer", minimum: 1, maximum: 100 } }];
    const put = vi.spyOn(f.api, "onlineFilePut");
    const get = (id: string) => f.wrapper.get(`[data-testid="${id}"]`);
    const click = async (id: string) => { await get(id).trigger("click"); await flushPromises(); };
    await f.tab("query");
    await click("field-constraints");
    await get("rule-max").setValue("50");
    await click("online-design-tab");
    expect(get("rule-max").isVisible()).toBe(true);
    expect((get("rule-max").element as HTMLInputElement).value).toBe("50");
    await click("rule-cancel");
    expect(get("field-constraints").text()).toContain("1～100");
    await click("field-constraints");
    await get("rule-max").setValue("10");
    await click("rule-apply");
    expect(get("field-warning").text()).toContain("1～10");
    await click("field-values");
    await click("sample-maximum");
    expect(get("design-readable-document").text()).toContain("pageSize");
    expect(get("document-parameter-schema").text()).toMatch(/"maximum":\s*10/);
    await click("online-response-tab");
    expect(get("online-response-tab").attributes("aria-pressed")).toBe("true");
    expect(get("online-parameters-query").element.closest<HTMLElement>(".ant-tabs")?.style.display).toBe("none");
    await click("online-debug-tab");
    expect((get("kv-value").element as HTMLInputElement).value).toBe("10");
    expect(f.wrapper.find('[data-testid="field-warning"]').exists()).toBe(false);
    expect(put).not.toHaveBeenCalled();
    expect((await f.saved()).contract.request.query[0]).toMatchObject({ value: "10", schema: { maximum: 10 } });
    f.online.projects.find(item => item.id === ONLINE_SEED_PROJECT_ID)!.myRole = "VIEWER";
    await click("online-design-tab");
    await click("field-constraints");
    expect(get("rule-max").isVisible()).toBe(true);
    expect(get("rule-max").attributes("disabled")).toBeDefined();
    expect(f.wrapper.find('[data-testid="rule-apply"]').exists()).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("共享参数、认证与响应按业务名称解析，可绑定、解除和保存", async () => {
    const f = await fixture();
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    f.online.execution.project = project; await f.tab("path");
    const parameter = project.components.find(item => item.kind === "parameter")!;
    const auth = project.components.find(item => item.kind === "auth")!;
    const response = project.components.find(item => item.kind === "response")!;
    await f.wrapper.get('[data-testid="add-path"]').trigger("click");
    await f.wrapper.get('[data-testid="parameter-details-path-0"]').trigger("click"); await f.choose("parameter-component-path-0", parameter.id);
    const panel = f.wrapper.get('[data-testid="online-parameters-path"]'); expect(panel.text()).toContain(parameter.name);
    await panel.get('[data-testid="kv-value"]').setValue("7");
    await f.tab("auth"); await f.choose("auth-type", `component:${auth.id}`); expect(f.wrapper.text()).toContain(auth.name);
    await f.wrapper.get('[data-testid="online-response-tab"]').trigger("click");
    await f.wrapper.get('[data-testid="response-add"]').trigger("click");
    await f.wrapper.get('[data-testid="response-component-0"]').setValue(response.id);
    expect(f.wrapper.get('[data-testid="response-editor"]').text()).toContain("201");
    const saved = await f.saved();
    expect(saved.contract.request.pathParams[0]).toMatchObject({ kind: "componentRef", componentId: parameter.id, value: "7" });
    expect(saved.contract.request.auth).toMatchObject({ kind: "componentRef", componentId: auth.id });
    expect(saved.contract.responses[0]).toMatchObject({ kind: "componentRef", componentId: response.id });
    await f.wrapper.get('[data-testid="online-debug-tab"]').trigger("click");
    await f.tab("path"); await f.choose("parameter-component-path-0", "");
    expect(f.online.editorApi!.contract.request.pathParams[0]).toMatchObject({ kind: "inline", name: "userId", value: "7", required: true, schema: { type: "integer" } });
  });

  it("文件选择完成时已切正文或草稿，不写入新编辑目标", async () => {
    const f = await fixture(); await f.tab("body"); await f.choose("body-kind", "binary");
    let finish!: (value: { path: string; name: string; size: number }) => void;
    await f.wrapper.setProps({ api: { debugPickFile: () => new Promise(resolve => { finish = resolve; }) } });
    await f.wrapper.get('[data-testid="body-binary-pick"]').trigger("click");
    await f.choose("body-kind", "json"); finish({ path: "D:/late.txt", name: "late.txt", size: 1 }); await flushPromises();
    expect(f.online.editorApi!.contract.request).toMatchObject({ body: { kind: "json", content: "" } });
  });

  it("实际展开方法下拉并选择 PATCH，URL 输入原值保存", async () => {
    const f = await fixture();
    await f.wrapper.get('[data-testid="online-editor-method"] .ant-select-selector').trigger("mousedown"); await flushPromises();
    const option = document.body.querySelector('.ant-select-item-option[title="PATCH"]'); expect(option).not.toBeNull();
    await new DOMWrapper(option!).trigger("click"); await flushPromises();
    await f.wrapper.get('[data-testid="online-editor-base-url"]').setValue("https://pets.example.test");
    await f.wrapper.get('[data-testid="online-editor-url"]').setValue("/v2/pets/{id}");
    expect((await f.saved()).contract.request).toMatchObject({ method: "PATCH", baseUrl: "https://pets.example.test", path: "/v2/pets/{id}" });
  });

  it("项目组件不再可用时直接显示本地化缺失提示，并保留只读查看", async () => {
    const f = await fixture(); const missing = crypto.randomUUID();
    f.online.editorApi!.contract.request.pathParams.push({ kind: "componentRef", id: crypto.randomUUID(), componentId: missing, expectedKind: "parameter", value: "7" });
    f.online.editorApi!.contract.request.auth = { kind: "componentRef", componentId: missing, expectedKind: "auth" };
    f.online.editorApi!.contract.responses.push({ kind: "componentRef", id: crypto.randomUUID(), componentId: missing, expectedKind: "response" });
    await f.tab("path"); expect(f.wrapper.get('[data-testid="online-parameters-path"]').text()).toContain("组件不存在");
    expect((f.wrapper.get('[data-testid="online-parameters-path"] [data-testid="kv-enabled"]').element as HTMLInputElement).checked).toBe(true);
    await f.tab("auth"); expect(f.wrapper.get('[data-testid="auth-type"]').text()).toBe("组件不存在");
    await f.wrapper.get('[data-testid="online-response-contract"] summary').trigger("click"); expect(f.wrapper.get('[data-testid="response-editor"]').text()).toContain("组件不存在");
    expect(f.wrapper.find('pre').exists()).toBe(false); expect(f.wrapper.text()).not.toContain(missing);
    f.online.sessions[f.online.activeWorkspaceId!]!.workspace.myRole = "VIEWER"; f.online.sessions[f.online.activeWorkspaceId!]!.projects.forEach(project => { project.myRole = "VIEWER"; }); await flushPromises();
    expect(f.wrapper.get('[data-testid="response-add"]').attributes("disabled")).toBeDefined();
  });

  it.each([["https://example.test:8443", "wss://example.test:8443"], ["http://example.test", "ws://example.test"], ["{{origin}}", "{{origin}}"]])("首次切换协议转换 %s 的地址，切回优先取自己的草稿", async (http, websocket) => {
    const f = await fixture();
    const base = f.wrapper.get('[data-testid="online-editor-base-url"]');
    await base.setValue(http);
    await f.protocol("websocket");
    expect(base.element).toHaveProperty("value", websocket);
    await base.setValue("wss://socket.test");
    await f.protocol("soap");
    expect(base.element).toHaveProperty("value", "https://socket.test");
    await f.protocol("http");
    expect(base.element).toHaveProperty("value", http);
    await f.protocol("websocket");
    expect(base.element).toHaveProperty("value", "wss://socket.test");
  });

  it.each(["force-reload", "close-reopen"] as const)("%s 后不会恢复已放弃的其他协议草稿", async operation => {
    const f = await fixture();
    await f.protocol("soap"); await f.tab("body");
    await f.wrapper.get('[data-testid="body-content"]').setValue("<discarded-soap/>");
    await f.protocol("http");
    if (operation === "close-reopen") delete f.online.sessions[f.online.activeWorkspaceId!]!.buffers[PATH];
    await f.online.selectNode("api", PATH, { force: true }); await flushPromises();
    await f.protocol("soap");
    expect(f.online.editorApi!.contract.request).toMatchObject({ protocol: "soap", envelope: "" });
  });

  it("同一缓冲的协议草稿在保存当前协议后仍可切回", async () => {
    const f = await fixture(); await f.protocol("soap"); await f.tab("body");
    await f.wrapper.get('[data-testid="body-content"]').setValue("<keep-this-session/>");
    await f.protocol("http"); await f.saved(); await f.protocol("soap");
    expect(f.online.editorApi!.contract.request).toMatchObject({ protocol: "soap", envelope: "<keep-this-session/>" });
  });
});
