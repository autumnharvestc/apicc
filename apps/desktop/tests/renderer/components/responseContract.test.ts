// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { reactive, shallowReactive } from "vue";
import type { ApiAsset, ComponentAsset, DebugResult, InlineResponse, ResponseBinding } from "@apitern/core";
import ResponseEditor from "../../../src/renderer/src/components/ResponseEditor.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { clearAssetControlDrafts, moveAssetControlDrafts, setAssetControlDraft } from "../../../src/renderer/src/stores/assetDrafts.js";

enableAutoUnmount(afterEach);
const id = (key: string) => '[data-testid="response-' + key + '"]';
const dialog = (key: string) => new DOMWrapper(document.body).get('[data-testid="dialog-' + key + '"]');
const json = "application/json";
function response(status: string): InlineResponse {
  return { kind: "inline", id: crypto.randomUUID(), status, description: "状态 " + status,
    headers: { "X-Route": status }, content: { [json]: {
      schema: {kind: "scalar", type: "integer", minimum: 5},
      examples: [{kind: "inline", id: crypto.randomUUID(), name: "订单", value: 23}],
    }, "text/plain": { examples: [{kind: "inline", id: crypto.randomUUID(), name: "消息", value: "ok"}] } } };
}
function fixture() {
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const first: InlineResponse = reactive(response("200"));
  const second: InlineResponse = reactive(response("201"));
  const { headers, content } = response("400");
  const shared: ComponentAsset = { kind: "response", id: crypto.randomUUID(), formatVersion: 1,
    description: "说明", name: "共享响应", definition: { status: "400", description: "请求错误", headers, content } };
  const example: ComponentAsset = { kind: "example", id: crypto.randomUUID(), formatVersion: 1,
    description: "", name: "共享示例", definition: {name: "公共订单", value: {qty:7}} };
  const ref: ResponseBinding = { kind: "componentRef", id: crypto.randomUUID(), componentId: shared.id, expectedKind: "response", status: "403" };
  const responses: ResponseBinding[] = reactive([first,second,ref] as ResponseBinding[]);
  const owner = {controlDrafts: shallowReactive({} as Record<string,{value:string;error:string}>)};
  const open = () => mount(ResponseEditor, { props: {
    responses, assets: { components: [shared, example], models: [] }, contextKey:"task",
    drafts: owner.controlDrafts, draftScope:"responses",
    "onUpdate:controlDraft": (p:string, v:string, e:string|null) => setAssetControlDraft(owner,p,v,e),
    "onClear:control-drafts": (p:string) => clearAssetControlDrafts(owner,p),
    "onMove:control-drafts": (a:string,b:string) => moveAssetControlDrafts(owner,a,b),
  }, global: {plugins:[i18n]} });
  const wrapper = open();
  const get = (key: string) => wrapper.get(id(key));
  const click = (key: string) => get(key).trigger("click");
  const select = (binding: ResponseBinding) => get("select").setValue(binding.id);
  return { first,second,ref,shared,example,responses,wrapper,owner,get,click,select,open };
}

describe("single response contract workspace", () => {
  it("selects by binding ID, respects status overrides, and refuses stale navigation", async () => {
    const f = fixture();
    await f.wrapper.setProps({selectedResponseId:f.ref.id});
    expect((f.get("select").element as HTMLSelectElement).value).toBe(f.ref.id);
    expect(f.get("select").text()).toContain("403 · 请求错误");
    expect(f.wrapper.find(id("status-0")).exists()).toBe(false);
    await f.select(f.second);
    expect(f.wrapper.emitted("select-response")?.at(-1)).toEqual([f.second.id]);
    await f.wrapper.setProps({selectedResponseId:"deleted"});
    expect(f.wrapper.find(id("status-0")).exists()).toBe(false);
    expect(f.get("unavailable").text()).toContain("响应");
  });
  it("uses a free status and locates duplicate inline or referenced statuses without replacing siblings", async () => {
    const f = fixture(); await f.click("add");
    expect(f.responses.at(-1)).toMatchObject({status:"202"});
    expect((f.get("select").element as HTMLSelectElement).value).toBe(f.responses.at(-1)!.id);
    await f.get("status-3").setValue("403");
    expect(f.get("duplicate").text()).toContain("403");
    expect(Object.values(f.owner.controlDrafts).some(d => d.error)).toBe(true);
    await f.click("duplicate");
    expect((f.get("select").element as HTMLSelectElement).value).toBe(f.ref.id);
    await f.select(f.responses[3]!);
    await f.get("status-3").setValue("404");
    expect(f.wrapper.find(id("duplicate")).exists()).toBe(false);
    expect(f.owner.controlDrafts).toEqual({});
  });
  it("retains the next input when tabbing out of the header name",async()=>{
    const f=fixture();
    await f.click("pane-headers");
    const value=f.get("header-value-0-0").element;
    await f.get("header-name-0-0").setValue("X-Batch");
    expect(f.get("header-value-0-0").element).toBe(value);
    await f.get("header-value-0-0").setValue("QA-header");
    expect(f.first.headers).toEqual({"X-Batch":"QA-header"});
  });
  it("keeps media inputs per response, shares headers only within a response, and scopes media deletion", async () => {
    const f = fixture();
    await f.get("media-input").setValue("application/problem+json");
    await f.select(f.second);
    expect((f.get("media-input").element as HTMLInputElement).value).not.toBe("application/problem+json");
    await f.get("media-input").setValue("APPLICATION/JSON"); await f.click("media-add");
    expect(f.get("media-error").text()).toContain("已存在");
    await f.select(f.first); await f.click("media-add");
    expect(Object.keys(f.first.content)).toHaveLength(3);
    expect((f.get("media-select").element as HTMLSelectElement).value).toBe("application/problem+json");
    await f.click("pane-headers"); await f.get("header-value-0-0").setValue("共用");
    await f.get("media-select").setValue(json);
    expect((f.get("header-value-0-0").element as HTMLInputElement).value).toBe("共用");
    await f.select(f.second); await f.click("pane-headers");
    expect((f.get("header-value-1-0").element as HTMLInputElement).value).toBe("201");
    await f.select(f.first); await f.click("pane-body");
    const prefix = "responses.response." + f.first.id;
    setAssetControlDraft(f.owner,prefix+".application%2Fjson.schema.enum","[","错误");
    setAssetControlDraft(f.owner,prefix+".text%2Fplain.schema.enum","[","错误");
    await f.click("media-remove"); await dialog("cancel").trigger("click");
    expect(Object.keys(f.first.content)).toHaveLength(3);
    await f.click("media-remove"); await dialog("confirm").trigger("click");
    expect(f.first.content[json]).toBeUndefined();
    expect(f.first.headers["X-Route"]).toBe("共用");
    expect(Object.keys(f.owner.controlDrafts)).toEqual([prefix+".text%2Fplain.schema.enum"]);
  });
  it("copies a shared response when detaching, confirms lossy replacement and never invents a missing definition", async () => {
    const f = fixture(), before = structuredClone(f.shared);
    await f.select(f.ref); await f.click("detach");
    expect(f.responses[2]).toEqual({...f.shared.definition, kind:"inline", id:f.ref.id, status:"403"});
    await f.get("description-2").setValue("independent");
    await f.get("component-2").setValue(f.shared.id); await dialog("cancel").trigger("click");
    expect(f.responses[2]).toMatchObject({description:"independent"});
    await f.get("component-2").setValue(f.shared.id); await dialog("confirm").trigger("click");
    expect(f.responses[2]).toMatchObject({kind:"componentRef",componentId:f.shared.id});
    await f.wrapper.setProps({ assets:{ components:[],models:[] } });
    expect(f.get("detach").attributes("disabled")).toBeDefined();
    expect(f.responses[2]?.kind).toBe("componentRef");
    expect(f.shared).toEqual(before);
  });
});

describe("response examples per media", () => {
  it("assigns distinct names to consecutive additions and copies, and warns on manual export conflicts", async () => {
    const f = fixture();
    await f.click("pane-examples");
    const examples = f.first.content[json]!.examples;
    await f.click("example-add-0-application-json");
    await f.click("example-add-0-application-json");
    for (let index = 0; index < 2; index++) {
      await f.get("example-select").setValue(examples[0]!.id);
      await f.click("example-copy");
    }
    const names = examples.map(example => example.name);
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(5);
    await f.get("example-name").setValue("订单");
    expect(f.get("example-duplicate").text()).toContain("OpenAPI");
    await f.get("example-name").setValue("另一笔订单");
    expect(f.wrapper.find(id("example-duplicate")).exists()).toBe(false);
  });
  it("restores the selected media, example and invalid draft on returning to the same contract", async () => {
    const f = fixture();
    await f.select(f.second); await f.get("media-select").setValue("text/plain");
    await f.click("pane-examples"); await f.click("example-add-1-text-plain");
    await f.get("example-1-1").setValue("unfinished");
    await f.get("media-input").setValue("text/csv");
    f.wrapper.unmount();
    const reopened = f.open();
    expect((reopened.get(id("select")).element as HTMLSelectElement).value).toBe(f.second.id);
    expect((reopened.get(id("media-select")).element as HTMLSelectElement).value).toBe("text/plain");
    expect((reopened.get(id("media-input")).element as HTMLInputElement).value).toBe("text/csv");
    expect(reopened.get(id("pane-examples")).attributes("aria-pressed")).toBe("true");
    expect((reopened.get(id("example-1-1")).element as HTMLTextAreaElement).value).toBe("unfinished");
  });
  it("locates an invalid nested value with repeated and dotted names without changing the example", async () => {
    const f = fixture(); await f.click("pane-examples");
    f.first.content[json]!.schema = {kind:"object", required:[], additionalProperties:true, properties:{
      data:{kind:"array", items:{kind:"object", required:[], additionalProperties:true, properties:{"a.b":{kind:"scalar",type:"integer"}}}}
    }};
    const raw = '{"a.b":"other","data":[{"a.b":5},{"a.b":"wrong"}]}';
    const field = f.get("example-0-0");
    await field.setValue(raw); await f.click("example-validate"); await f.click("example-locate");
    const input = field.element as HTMLTextAreaElement;
    expect(input.value.slice(input.selectionStart,input.selectionEnd)).toBe('"wrong"');
    expect(f.first.content[json]!.examples[0]).toMatchObject({value:JSON.parse(raw)});
  });
  it("preserves invalid input by ID, deletes just that error, and supports deletion down to zero examples", async () => {
    const f = fixture(); await f.click("pane-examples");
    const examples = f.first.content[json]!.examples;
    await f.get("example-0-0").setValue("{");
    await f.click("example-add-0-application-json");
    await f.get("example-0-1").setValue("bad");
    await f.get("example-select").setValue(examples[0]!.id);
    expect((f.get("example-0-0").element as HTMLTextAreaElement).value).toBe("{");
    await f.get("media-select").setValue("text/plain");
    expect((f.get("example-0-0").element as HTMLTextAreaElement).value).toBe('"ok"');
    await f.get("media-select").setValue(json);
    await f.click("example-remove"); await dialog("cancel").trigger("click");
    expect(examples).toHaveLength(2); expect(Object.keys(f.owner.controlDrafts)).toHaveLength(2);
    await f.click("example-remove"); await dialog("confirm").trigger("click");
    expect(examples).toHaveLength(1);
    expect(Object.values(f.owner.controlDrafts).map(d => d.value)).toEqual(["bad"]);
    expect((f.get("example-0-0").element as HTMLTextAreaElement).value).toBe("bad");
    await f.click("example-remove"); await dialog("confirm").trigger("click");
    expect(examples).toHaveLength(0); expect(f.owner.controlDrafts).toEqual({});
    expect(f.first.content[json]?.schema?.kind).toBe("scalar");
    expect(f.first.content["text/plain"]?.examples).toHaveLength(1);
    expect(f.first.headers).toEqual({"X-Route":"200"});
  });
  it("copies independently, keeps the content on unlink and only removes the selected reference", async () => {
    const f = fixture(); await f.click("pane-examples"); const examples = f.first.content[json]!.examples;
    await f.click("example-copy"); await f.get("example-name").setValue("副本");
    await f.get("example-0-1").setValue("88");
    expect(examples[0]).toMatchObject({name:"订单", value:23});
    expect(examples[1]).toMatchObject({name:"副本", value:88});
    await f.get("example-reference").setValue(f.example.id); await dialog("confirm").trigger("click");
    expect(examples[1]).toMatchObject({kind:"componentRef", componentId:f.example.id});
    await f.get("example-reference").setValue("");
    expect(examples[1]).toMatchObject({kind:"inline",value:{qty:7}});
    await f.get("example-0-1").setValue('{"qty":8}');
    expect(f.example.definition.value).toEqual({qty:7});
    await f.get("example-reference").setValue(f.example.id); await dialog("confirm").trigger("click");
    await f.click("example-remove"); await dialog("confirm").trigger("click");
    expect(examples).toHaveLength(1);
    expect(f.example.definition.value).toEqual({qty:7});
  });
  it("validates the selected example and previews inferred changes before replacing a schema", async () => {
    const f = fixture(); await f.click("pane-examples");
    await f.get("example-0-0").setValue("2"); await f.click("example-validate");
    expect(f.get("example-result").text()).toContain("5");
    await f.get("example-0-0").setValue('{"n":1}'); await f.click("example-infer");
    expect(f.wrapper.get('[data-testid="schema-preview"]').text()).toContain("$.n");
    await f.wrapper.get('[data-testid="schema-cancel"]').trigger("click");
    expect(f.first.content[json]?.schema?.kind).toBe("scalar");
    await f.click("example-infer"); await f.wrapper.get('[data-testid="schema-adopt"]').trigger("click");
    expect(f.first.content[json]?.schema?.kind).toBe("object");
    await f.click("example-validate"); expect(f.get("example-result").text()).toContain("通过");
    await f.get("example-0-0").setValue('{"n":"oops"}'); await f.click("example-validate");
    expect(f.get("example-result").text()).toContain('$["n"]');
    await f.get("media-select").setValue("text/plain"); await f.click("example-validate");
    expect(f.get("example-result").text()).toContain("未定义");
    f.first.content["text/plain"]!.schema = {kind:"scalar",type:"string",unsupported:["transform"]};
    await flushPromises(); await f.click("example-validate");
    expect(f.get("example-result").text()).toContain("无法校验");
  });
  it("rejects a stale delete after changing selection, editing raw input, or becoming read-only", async () => {
    const f = fixture(); await f.click("pane-examples");
    await f.click("example-remove"); await f.get("example-0-0").setValue("invalid");
    expect(document.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    await f.click("example-remove"); await f.select(f.second);
    expect(document.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    await f.click("pane-examples"); await f.click("example-remove");
    await f.wrapper.setProps({readOnly:true});
    expect(document.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    expect(f.get("example-remove").attributes("disabled")).toBeDefined();
    expect(f.first.content[json]?.examples).toHaveLength(1);
    expect(f.second.content[json]?.examples).toHaveLength(1);
  });
});

describe("debug response to selected contract", () => {
  function captureFixture() {
    const f = fixture();
    const api = {contract:{id:"api-1", metadata:{name:"查询订单"}, request:{auth:{kind:"none"}}, responses:f.responses}} as ApiAsset;
    const result = { runId:"run-028", source:{sourceKind:"asset",locator:{apiId:"api-1"}}, exchanges:[{
      order:4, transportState:"responded", response:{ status:201, headers:[["Content-Type","application/json"],["Set-Cookie","token=fake-3"]],
        body:{kind:"text", text:'{"qty":8,"accessToken":"fake-1","authorization":"Bearer fake-2"}', truncated:false} },
    }]} as DebugResult;
    return {...f, actualResponse:{ result, exchange:result.exchanges[0]!, target:{subject:"project-1",api} }};
  }
  it("previews the selected exchange without credentials, cancels and adds once only to the chosen response", async () => {
    const f = captureFixture(), root = new DOMWrapper(document.body);
    const before = JSON.stringify(f.actualResponse.result);
    await f.wrapper.setProps({actualResponse:f.actualResponse}); await f.select(f.second);
    await f.click("pane-examples"); await f.click("example-from-debug");
    expect(root.get('[role="dialog"]').text()).toContain("run-028");
    expect(root.get('[role="dialog"]').text()).toContain("201");
    const preview = root.get(id("example-debug-preview")).element as HTMLTextAreaElement;
    expect(preview.value).not.toContain("fake-"); expect(preview.value).toContain("qty");
    await dialog("cancel").trigger("click");
    expect(f.second.content[json]?.examples).toHaveLength(1);
    await f.click("example-from-debug"); const confirm = dialog("confirm");
    await confirm.trigger("click"); await confirm.trigger("click");
    expect(f.second.content[json]?.examples).toHaveLength(2);
    expect(f.second.content[json]?.examples[1]).toMatchObject({kind:"inline",value:{qty:8}});
    expect(f.first.content[json]?.examples).toHaveLength(1);
    expect(JSON.stringify(f.responses)).not.toContain("fake-");
    expect(JSON.stringify(f.actualResponse.result)).toBe(before);
  });
  it("blocks stale previews, foreign exchange, inactive target and incomplete response body", async () => {
    const f = captureFixture(), actual = f.actualResponse;
    await f.wrapper.setProps({actualResponse:actual}); await f.click("pane-examples"); await f.click("example-from-debug");
    await f.wrapper.setProps({actualResponse:{...actual, exchange:structuredClone(actual.exchange)}});
    expect(document.querySelector('[data-testid="dialog-confirm"]')).toBeNull();
    expect(f.get("example-from-debug").attributes("disabled")).toBeDefined();
    await f.wrapper.setProps({actualResponse:{...actual,target:{...actual.target,disabled:true}}});
    expect(f.get("example-from-debug").attributes("disabled")).toBeDefined();
    actual.exchange.response!.bodyComplete = false;
    await f.wrapper.setProps({actualResponse:actual});
    expect(f.get("example-from-debug").attributes("disabled")).toBeDefined();
    expect(f.first.content[json]?.examples).toHaveLength(1);
  });
});
