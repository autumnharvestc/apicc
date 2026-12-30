// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { reactive } from "vue";
import type { RequestBody, SchemaNode } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import GraphqlRules from "../../../src/renderer/src/components/GraphqlRules.vue";
import XmlRules from "../../../src/renderer/src/components/XmlRules.vue";
import UploadRules from "../../../src/renderer/src/components/UploadRules.vue";
import HttpBodyEditor from "../../../src/renderer/src/components/HttpBodyEditor.vue";
import { hasHiddenBodyEdits } from "../../../src/renderer/src/lib/requestBody.js";

enableAutoUnmount(afterEach);
const global = (english = false) => {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = english ? "en" : "zh-CN";
  return { plugins: [i18n] };
};
const action = (name: string) => '[data-testid="' + name + '"]';

function bodyEditor(body: RequestBody, online = false) {
  const initial = { protocol: "http" as const, method: "POST" as const, baseUrl: "https://fixture.invalid",
    path: "/", pathParams: [], query: [], headers: [], cookies: [], auth: { kind: "none" as const }, body };
  const request: typeof initial = reactive(initial) as typeof initial;
  const view = mount(HttpBodyEditor, { props: { request, online, readOnly: false, models: [], draftScope: "body" }, global: global() });
  return { request, view };
}

it.each([true,false])("restores GraphQL variables per operation, including invalid drafts, without serializing hidden values online=%s", async online => {
  const query = "query Search($qty:Int!){orders} query Detail($id:ID!){order}";
  const initial = { kind: "graphql" as const, query, operationName: "Search", variables: '{"qty":4}' };
  const { request, view } = bodyEditor({ ...initial }, online);
  const operation = view.get(action("body-graphql-operation"));
  const variables = view.get<HTMLTextAreaElement>(action(online ? "body-variables" : "body-graphql-variables"));
  await operation.setValue("Detail");
  expect(variables.element.value).toBe("");
  await variables.setValue('{"id":"detail-only"}');
  await operation.setValue("Search");
  expect(variables.element.value).toBe('{"qty":4}');
  expect(JSON.parse(JSON.stringify(request.body))).toEqual(initial);
  expect(hasHiddenBodyEdits(request.body)).toBe(true);
  await operation.setValue("Detail");
  expect(variables.element.value).toBe('{"id":"detail-only"}');
  await variables.setValue('{"id":');
  await operation.setValue("Search");
  expect(variables.attributes("aria-invalid")).toBe("false");
  await operation.setValue("Detail");
  expect(variables.attributes("aria-invalid")).toBe("true");
  expect(variables.element.value).toBe('{"id":');
  const other = bodyEditor({ ...initial }, online);
  await other.view.get(action("body-graphql-operation")).setValue("Detail");
  expect(other.request.body).toMatchObject({ variables: "" });
});

it("compares raw text against length and enum independently, keeps negative values intact and defers templates", async () => {
  const { view, request } = bodyEditor({kind:"text",content:"ab",schema:{kind:"scalar",type:"string",minLength:2,maxLength:5,enum:["ab","abcde"]}});
  const feedback = () => view.get(action("text-body-feedback")).text();
  expect(feedback()).toContain("2 B");
  const raw = view.get(action("body-content"));
  await raw.setValue("a");
  expect(feedback()).toContain("短于");
  await raw.setValue("abcdef");
  expect(feedback()).toContain("超出");
  expect(feedback()).toContain("枚举");
  expect(feedback()).toContain("6 B");
  expect(request.body).toMatchObject({content:"abcdef"});
  await raw.setValue("{{dynamic}}");
  expect(feedback()).toContain("变量解析");
  expect(feedback()).not.toContain("超出");
  await raw.setValue("abcde");
  expect(feedback()).not.toContain("超出");
});

it("finds inactive GraphQL drafts and discards removed-operation controls without clearing other fields", async () => {
  const query = "query A($n:Int){x} query AB($price:Int){y}";
  const body = reactive<Extract<RequestBody, { kind: "graphql" }>>({ kind: "graphql", query, variables: "{}", operationName: "AB" });
  const drafts = { "body.variableSchemas.A.properties.n.enum": { value: "[", error: "invalid" },
    "body.variableSchemas.AB.properties.price.enum": { value: "{", error: "invalid" }, "other.body.enum": { value: "{", error: "invalid" } };
  const wrapper = mount(GraphqlRules, { props: { body, draftScope: "body", drafts }, global: global() });
  expect(wrapper.findAll(action("graphql-pending"))).toHaveLength(1);
  await wrapper.get(action("graphql-return")).trigger("click");
  expect(body.operationName).toBe("A");
  expect(wrapper.get(action("graphql-pending")).text()).toContain("AB");
  body.operationName = "AB";
  body.query = "query AB($price:Int){y}";
  await wrapper.vm.$nextTick();
  expect(wrapper.find(action("graphql-return")).exists()).toBe(false);
  await wrapper.setProps({ readOnly: true });
  expect(wrapper.find(action("graphql-discard")).exists()).toBe(false);
  await wrapper.setProps({ readOnly: false });
  await wrapper.get(action("graphql-discard")).trigger("click");
  expect(wrapper.emitted("clear:control-drafts")).toEqual([["body.variableSchemas.A"]]);
  expect(body.operationName).toBe("AB");
  expect(body.query).toBe("query AB($price:Int){y}");
});

it("previews operation-specific GraphQL constraints without changing the request and drops stale previews", async () => {
  const query = "query A($qty:Int!=3,$filter:Filter){x} query B($sku:String!){y}";
  const variables = '{ "filter": { "price": 3 } }';
  const body = reactive<Extract<RequestBody, { kind: "graphql" }>>({ kind: "graphql", query, variables, operationName: "A" });
  const wrapper = mount(GraphqlRules, { props: { body, draftScope: "body" }, global: global() });
  await wrapper.get(action("graphql-infer")).trigger("click");
  expect(wrapper.text()).toContain("默认 3");
  expect(wrapper.text()).toContain("Filter");
  expect(wrapper.text()).toContain("price");
  expect(body.variableSchemas).toBeUndefined();
  await wrapper.get(action("rules-apply")).trigger("click");
  expect(body.variableSchemas?.A).toMatchObject({ properties: { qty: { default: 3 } } });
  await wrapper.get(action("graphql-infer")).trigger("click");
  body.operationName = "B";
  await wrapper.vm.$nextTick();
  expect(wrapper.find(action("rules-apply")).exists()).toBe(false);
  expect(wrapper.text()).not.toContain("qty");
  await wrapper.get(action("graphql-infer")).trigger("click");
  await wrapper.get(action("rules-apply")).trigger("click");
  expect(body.variableSchemas?.B).toMatchObject({ required: ["sku"] });
  expect(body.variableSchemas?.A).toBeDefined();
  expect([body.query, body.variables, body.operationName]).toEqual([query, variables, "B"]);
  delete body.operationName;
  await wrapper.vm.$nextTick();
  expect(wrapper.text()).toContain("操作名");
  expect(wrapper.find(action("graphql-infer")).exists()).toBe(false);
});

it("edits distinct XML element and attribute occurrences and ranges without rewriting source or namespaces", async () => {
  const content = "<p:order xmlns:p='urn:a' qty='2'><p:qty>1</p:qty></p:order>";
  const body = reactive({ kind: "xml" as const, content, schema: undefined as SchemaNode | undefined });
  const wrapper = mount(XmlRules, { props: { body, draftScope: "body" }, global: global() });
  await wrapper.get(action("xml-infer")).trigger("click");
  expect(body.schema).toBeUndefined();
  await wrapper.get(action("rules-apply")).trigger("click");
  const attribute = "/{urn:a}order/@qty", element = "/{urn:a}order/{urn:a}qty";
  const row = (path: string) => wrapper.get('[data-xml-path="' + path + '"]');
  expect(row(attribute).text()).toContain("属性");
  expect(row(element).text()).toContain("元素");
  await row(attribute).get(action("xml-required")).setValue(true);
  await row(element).get(action("xml-min")).setValue("2");
  await row(element).get(action("xml-max")).setValue("1");
  expect(wrapper.get('[role="alert"]').text()).toContain("次数");
  expect(wrapper.emitted("update:controlDraft")?.length).toBeGreaterThan(0);
  await row(element).get(action("xml-max")).setValue("4");
  await row(element).get(action("xml-edit")).trigger("click");
  await wrapper.get(action("schema-kind")).setValue("integer");
  await wrapper.get(action("schema-details")).trigger("click");
  await wrapper.get(action("schema-minimum")).setValue("3");
  await wrapper.get(action("schema-apply")).trigger("click");
  expect(body.schema).toMatchObject({ required: [attribute, element], properties: {
    [attribute]: { type: "string" }, [element]: { minItems: 2, maxItems: 4, items: { type: "integer", minimum: 3 } },
  } });
  expect(body.content).toBe(content);
});

it("previews XSD warnings and allows cancellation before replacing a legacy schema", async () => {
  const body = reactive({ kind: "xml" as const, content: "<n>2</n>", schema: { kind: "modelRef", modelId: "model" } as SchemaNode });
  const wrapper = mount(XmlRules, { props: { body }, global: global(true) });
  await wrapper.get(action("xml-xsd")).trigger("click");
  await wrapper.get(action("xsd-source")).setValue('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:include schemaLocation="remote.xsd"/><xs:element name="n" type="xs:int"/></xs:schema>');
  await wrapper.get(action("xsd-preview")).trigger("click");
  expect(wrapper.text()).toContain("include");
  expect(wrapper.text()).toContain("Replace");
  await wrapper.get(action("rules-cancel")).trigger("click");
  expect(body.schema).toEqual({ kind: "modelRef", modelId: "model" });
  await wrapper.setProps({ readOnly: true });
  expect(wrapper.find(action("xml-infer")).exists()).toBe(false);
  expect(wrapper.find(action("xml-xsd")).exists()).toBe(false);
});

it("persists byte units and same-name file constraints together and retains invalid drafts outside the contract", async () => {
  const entry = (name: string) => ({ kind: "file" as const, name, enabled: true, id: name, file: { path: "photo.png" } });
  const entries = reactive([entry("photo"), entry("photo"), entry("other")]);
  const wrapper = mount(UploadRules, { props: { target: entries[0]!, entries, draftScope: "body.0" }, global: global() });
  await wrapper.get(action("upload-minBytes-unit")).setValue("1024");
  await wrapper.get(action("upload-minBytes")).setValue("1.5");
  await wrapper.get(action("upload-maxBytes")).setValue("3");
  expect(wrapper.get('[role="alert"]').text()).toContain("大小");
  expect(entries[0]).not.toHaveProperty("upload.maxBytes");
  await wrapper.get(action("upload-maxBytes")).setValue("2048");
  await wrapper.get(action("upload-mediaTypes")).setValue("image/png, image/jpeg");
  await wrapper.get(action("upload-extensions")).setValue(".png, jpg");
  await wrapper.get(action("upload-minFiles")).setValue("2");
  await wrapper.get(action("upload-maxFiles")).setValue("4");
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  const upload = { minBytes: 1536, maxBytes: 2048, minFiles: 2, maxFiles: 4, mediaTypes: ["image/png", "image/jpeg"], extensions: [".png", ".jpg"] };
  for (const row of entries.slice(0,2)) expect(row).toMatchObject({ file: { path: "photo.png" }, upload });
  expect(entries[2]).not.toHaveProperty("upload");
  await wrapper.get(action("upload-mediaTypes")).setValue("bad");
  expect(wrapper.emitted("update:controlDraft")?.at(-1)?.[0]).toContain("body.0");
  expect(entries[0]).toMatchObject({ upload });
});

it("keeps the binary wire type, extension guidance and read-only state separate from business constraints", async () => {
  const target = reactive({ kind: "binary" as const, file: { path: "real.bin" }, contentType: "application/octet-stream" });
  const wrapper = mount(UploadRules, { props: { target }, global: global(true) });
  expect(wrapper.find(action("upload-minFiles")).exists()).toBe(false);
  expect(wrapper.text()).toContain("filename");
  await wrapper.get(action("upload-mediaTypes")).setValue("image/png");
  expect(target).toMatchObject({ contentType: "application/octet-stream", upload: { mediaTypes: ["image/png"] } });
  await wrapper.setProps({ readOnly: true });
  expect(wrapper.get(action("upload-mediaTypes")).attributes("disabled")).toBeDefined();
});
