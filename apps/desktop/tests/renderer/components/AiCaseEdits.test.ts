// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { ApiRequest, Assertion } from "@apitern/core";
import { seedAiBusinessFixture } from "../fixtures/aiBusiness.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import AiCaseReview from "../../../src/renderer/src/components/ai/AiCaseReview.vue";
import AiAdoptionDetail from "../../../src/renderer/src/components/ai/AiAdoptionDetail.vue";

enableAutoUnmount(afterEach);

async function review(extra?: Assertion, merge = false, arrange?: (request: ApiRequest) => void) {
  const { ai, editor, api, started } = await seedAiBusinessFixture();
  const asset = editor.api!;
  asset.contract.request.pathParams = [{ id: crypto.randomUUID(), kind: "inline", name: "id",
    schema: { kind: "scalar", type: "integer", minimum: 1 }, enabled: true, required: true,
    description: "", value: "{{orderId}}" }];
  asset.contract.responses = [{ id: crypto.randomUUID(), kind: "inline", status: "409", description: "", headers: {},
    content: { "application/json": { examples: [], schema: { kind: "object", required: ["code"], additionalProperties: true,
      properties: { code: { kind: "scalar", type: "string", enum: ["SHIPPED", "CANCELLED"] } } } } } },
    { id: crypto.randomUUID(), kind: "inline", status: "404", description: "", headers: {},
      content: { "application/json": { examples: [], schema: { kind: "object", required: ["code"], additionalProperties: true,
        properties: { code: { kind: "scalar", type: "integer" } } } } } }];
  arrange?.(asset.contract.request);
  editor.sessions[editor.activeKey!]!.snapshot = JSON.stringify(asset);
  const start = api.aiStart;
  api.aiStart = async input => {
    const result = await start(input);
    if (result.purpose !== "case-suggestion") throw new Error("fixture");
    const first = result.cases[0]!;
    first.parameters = { orderId: "100" };
    first.assertions = [{ id: "http", target: "status", op: "eq", expected: "409" },
      { id: "code", target: "bodyJson", path: "$.code", op: "eq", expected: "SHIPPED" }];
    if (extra) first.assertions.push(extra);
    result.explanations = [{ caseId: first.id, reason: "服务端已发货", evidenceIds: ["contract:e1"] }];
    result.cases[1] = { ...structuredClone(first), id: "second", name: "重复取消",
      parameters: { orderId: "101" } };
    return result;
  };
  await ai.fetchSuggestions(undefined, undefined, () => true, merge ? {
    labels: ["取消订单"], savedContractRows: [{ request: JSON.parse(JSON.stringify(asset.contract.request)),
      valid: true, field: "path.id", source: "path.id", rule: "minimum", reason: "minimum", input: 1, duplicate: false }],
  } : undefined);
  await ai.confirmAssistance();
  const row = ai.suggestions![0]!;
  ai.toggleSelect(row.id);
  expect(ai.canAdopt).toBe(true);
  return { ai, editor, started, row, snapshot: JSON.stringify(asset) };
}

it("shows only the cited contract summary for this proposal and makes a missing citation explicit", async () => {
  const {ai} = await review();
  const ui = createI18nInstance();
  ui.setLocale("zh-CN");
  const wrapper = mount(AiCaseReview,{props:{ai,checking:false},global:{plugins:[ui.i18n]}});
  const citation = () => wrapper.get(".case-detail .ai-note details");
  expect(citation().text()).toContain("未采集");
  expect(citation().text()).toContain("contract:e1");
  const result = ai.businessResult;
  if (result?.purpose !== "case-suggestion") throw new Error("missing candidate");
  result.explanations![0]!.evidenceIds = ["contract:e1", "contract:e1"];
  ai.lastPreview!.evidence = [
    {purpose:"case-suggestion",kind:"contract",id:"other",location:"contract",state:"collected",value:{name:"Other source"}},
    {purpose:"case-suggestion",kind:"contract",id:"contract:e1",location:"contract",state:"collected",
      value:{name:"订单",request:{method:"POST",path:"/orders",headers:[{value:"omit-marker"}],body:{content:"omit-body"}},
        responses:[{status:"409"},{kind:"componentRef",definition:{status:"404"}}]}}
  ];
  await wrapper.vm.$nextTick();
  const details = citation();
  expect(details.get("summary").text()).toBe("证据 · 1");
  expect(details.findAll("section")).toHaveLength(1);
  expect(details.attributes("open")).toBeUndefined();
  for (const text of ["接口契约","订单","POST","/orders","409","404","contract:e1"]) expect(details.text()).toContain(text);
  expect(details.text()).not.toMatch(/Other source|omit-marker|omit-body|未采集/);
  await wrapper.findAll('[data-testid="ai-suggest-item"]')[1]!.get("button").trigger("click");
  expect(wrapper.find(".case-detail .ai-note details").exists()).toBe(false);
});

it("CASE-4 invalid edited values block review and direct adoption, valid changes carry user attribution", async () => {
  const { ai, editor, started, row, snapshot } = await review();
  const ui = createI18nInstance();
  ui.setLocale("zh-CN");
  const global = { plugins: [ui.i18n] };
  const wrapper = mount(AiCaseReview, { props: { ai, checking: false }, global });
  expect(wrapper.text()).toContain("服务端已发货");
  await wrapper.get('[data-testid="ai-edit-case"]').trigger("click");
  const status = wrapper.get('[data-testid="ai-case-expected-status"]');
  const code = wrapper.get('[data-testid="ai-case-expected-bodyJson"]');
  const parameter = wrapper.get('input[aria-label="orderId"]');
  expect(parameter.element.closest("tr")?.textContent).toContain("路径 · id");
  for (const [input, invalid, value] of [[status, "999", "409"], [status, "abc", "409"],
    [parameter, "0", "100"], [parameter, "1.2", "100"], [parameter, "/x", "100"],
    [parameter, "{{orderId}}", "100"], [code, "", "SHIPPED"], [code, "SHIPPING", "SHIPPED"]] as const) {
    await input.setValue(invalid);
    expect(ai.canAdopt, invalid).toBe(false);
    expect(wrapper.find('[data-testid="ai-case-invalid"]').exists()).toBe(true);
    expect(await ai.adoptReviewed()).toBe(0);
    expect(ai.adopt()).toBe(0);
    expect(JSON.stringify(editor.api)).toBe(snapshot);
    await input.setValue(value);
    expect(ai.canAdopt).toBe(true);
    expect(wrapper.find('[data-testid="ai-case-original"]').exists()).toBe(false);
  }
  await parameter.setValue("101");
  ai.toggleSelect("second");
  expect(ai.canAdopt).toBe(false);
  expect(ai.caseOverlap.second).toBe("duplicate");
  expect(ai.adopt()).toBe(0);
  expect(JSON.stringify(editor.api)).toBe(snapshot);
  expect(ai.adoption).toEqual([]);
  await code.setValue("CANCELLED");
  expect(ai.caseOverlap.second).toBe("existing");
  expect(ai.canAdopt).toBe(true);
  expect(wrapper.get('[data-testid="ai-case-original"]').text()).toMatch(/原始.*服务端已发货/);
  expect(wrapper.get('[data-testid="ai-case-original"]').attributes("open")).toBeUndefined();
  await wrapper.setProps({ checking: true });
  expect(wrapper.get(".ar-check").text()).toMatch(/用户修改.*101.*409.*CANCELLED/);
  expect(await ai.adoptReviewed()).toBe(2);
  const adopted = editor.api!.cases.find(item => item.id === row.id)!;
  expect(adopted.parameters).toEqual({ orderId: "101" });
  expect(adopted.assertions[1]?.expected).toBe("CANCELLED");
  const detail = ai.adoption.find(item => item.caseId === row.id)!.detail!;
  expect(detail.reasons).toEqual([]);
  const changes = mount(AiAdoptionDetail, { props: { detail }, global });
  expect(changes.text()).toMatch(/用户修改.*原始.*服务端已发货.*101.*CANCELLED/);
  expect(started).toHaveLength(1);
});

it("CASE-4 switches response constraints with the status and preserves the unedited model reply", async () => {
  const { ai, row, editor } = await review();
  row.assertions[0]!.expected = "404";
  expect(ai.canAdopt).toBe(false);
  row.assertions[1]!.expected = "40401";
  expect(ai.canAdopt).toBe(true);
  if (ai.businessResult?.purpose !== "case-suggestion") throw new Error("fixture");
  expect(ai.businessResult.cases[0]?.assertions.map(rule => rule.expected)).toEqual(["409", "SHIPPED"]);
  expect(await ai.adoptReviewed()).toBe(1);
  expect(editor.api!.cases.at(-1)?.assertions.map(rule => rule.expected)).toEqual(["404", "40401"]);
});

it("CASE-4 validates only the selection and never attributes an edited name to the original model", async () => {
  const { ai, row, editor } = await review();
  ai.suggestions![1]!.assertions[0]!.expected = "999";
  row.name = "  ";
  expect(ai.adopt()).toBe(0);
  row.name = "编辑后的名称";
  expect(ai.canAdopt).toBe(true);
  expect(await ai.adoptReviewed()).toBe(1);
  expect(editor.api!.cases.at(-1)?.name).toBe("编辑后的名称");
  expect(ai.adoption[0]?.detail).toMatchObject({ reasons: [], editedFrom: {
    model: "manual-model-A", reason: "服务端已发货" } });
});

it.each([
  ["length", "2", "-1"], ["in", '["a"]', '"a"'], ["deepEqual", '{"ok":true}', '{"ok":}'],
  ["regex", "^ok$", "["], ["gt", "3", "none"],
])("CASE-4 rechecks a changed %s operand", async (op, expected, invalid) => {
  const { ai, row } = await review({ id: "text", target: "bodyJson", path: "$.field", op, expected });
  row.assertions[2]!.expected = invalid;
  expect(ai.canAdopt).toBe(false);
  expect(ai.adopt()).toBe(0);
  row.assertions[2]!.expected = expected;
  expect(ai.canAdopt).toBe(true);
});

it("CASE-4 rejects opposing rules on the same target after editing", async () => {
  const { ai, row } = await review({ id: "exclude", target: "status", op: "neq", expected: "401" });
  row.assertions[2]!.expected = "409";
  expect(ai.canAdopt).toBe(false);
  expect(await ai.adoptReviewed()).toBe(0);
});

it("CASE-4 checks only assertions actually included after choosing a contract request", async () => {
  const { ai, row, editor } = await review(undefined, true);
  const wrapper = mount(AiCaseReview, { props: { ai, checking: false }, global: { plugins: [createI18nInstance().i18n] } });
  const outcome = () => wrapper.get('[data-testid="ai-suggest-item"]').find(".ar-outcome");
  expect(outcome().text()).toContain("HTTP 409 · SHIPPED");
  row.assertions[0]!.op = "neq";
  row.assertions[1]!.op = "contains";
  await wrapper.vm.$nextTick();
  expect(outcome().exists()).toBe(false);
  row.assertions[0]!.op = "eq";
  row.assertions[1]!.op = "eq";
  row.assertions[1]!.match = "all";
  await wrapper.vm.$nextTick();
  expect(outcome().text()).toBe("HTTP 409");
  row.assertions[1]!.match = "first";
  row.assertions[0]!.expected = "bad";
  ai.ruleSelections[row.id] = { index: 0, keepAssertions: false };
  await wrapper.vm.$nextTick();
  expect(outcome().exists()).toBe(false);
  expect(ai.canAdopt).toBe(true);
  ai.ruleSelections[row.id]!.keepAssertions = true;
  expect(ai.canAdopt).toBe(false);
  ai.ruleSelections[row.id]!.keepAssertions = false;
  expect(await ai.adoptReviewed()).toBe(1);
  expect(editor.api!.cases.at(-1)?.assertions).toEqual([]);
  expect(ai.adoption[0]?.detail?.assertions).toEqual([]);
});

it.each(["existing", "same-batch", "duplicate-content"])("CASE-4 protects all drafts from %s collisions on direct adoption", async kind => {
  const { ai, editor, snapshot, row } = await review();
  const second = ai.suggestions![1]!, saved = editor.api!.cases[0]!;
  if (kind === "existing") second.id = saved.id;
  if (kind === "same-batch") second.id = row.id;
  if (kind === "duplicate-content") Object.assign(second, {
    scope: saved.scope, parameters: saved.parameters, assertions: saved.assertions,
    preOperations: saved.preOperations, postOperations: saved.postOperations,
  });
  if (kind !== "same-batch") ai.toggleSelect(second.id);
  expect(ai.canAdopt).toBe(false);
  expect(ai.adopt()).toBe(0);
  expect(JSON.stringify(editor.api)).toBe(snapshot);
  expect(ai.adoption).toEqual([]);
});

it.each(["urlencoded", "multipart"] as const)("CASE-4 checks interpolated path, header and %s text constraints", async kind => {
  const { ai, row } = await review(undefined, false, request => {
    if (request.protocol !== "http") throw new Error("fixture");
    request.path = "/orders/{{ orderId }}";
    request.headers = [{...request.pathParams[0]!, id: crypto.randomUUID(), name: "batch",
      value: "ord-{{ orderId }}", schema:{ kind: "scalar", type: "string", maxLength: 8 }} as typeof request.headers[number]];
    request.pathParams = [];
    const schema = { kind: "object" as const, required: [], additionalProperties: true,
      properties: { quantity: {kind:"scalar" as const,type:"integer" as const,minimum:1,maximum:110} } };
    const field = {id:crypto.randomUUID(),name:"quantity",enabled:true,value:"{{ orderId }}"};
    request.body = kind === "urlencoded" ? {kind,fields:[field],schema} : {kind,entries:[{...field,kind:"text"}],schema};
  });
  const wrapper = mount(AiCaseReview, { props: { ai, checking: false }, global: { plugins:[createI18nInstance().i18n] } });
  expect(wrapper.text()).toMatch(/路径.*请求头 · batch.*quantity/);
  row.parameters.orderId = "111";
  expect(ai.canAdopt).toBe(false);
  row.parameters.orderId = "100";
  expect(ai.canAdopt).toBe(true);
});

it("CASE-4 checks the composed scalar value and retains valid percent-encoded input", async () => {
  const { ai, row } = await review(undefined, false, req => {
    req.path = "/orders/{{ orderId }}";
    req.query = [{...req.pathParams[0]!, id: crypto.randomUUID(), name: "code", value: "ord-{{ orderId }}",
      schema: {kind:"scalar",type:"string",maxLength:9}} as typeof req.query[number]];
    req.pathParams = [];
  });
  const wrapper = mount(AiCaseReview, { props: { ai, checking: false }, global: { plugins:[createI18nInstance().i18n] } });
  row.parameters.orderId = "123456";
  expect(ai.canAdopt).toBe(false);
  row.parameters.orderId = "..";
  expect(ai.canAdopt).toBe(false);
  row.parameters.orderId = "a%2Fb";
  await wrapper.vm.$nextTick();
  expect(ai.canAdopt).toBe(true);
  expect(wrapper.text()).toContain("路径段编码");
});

it.each([true,false])("CASE-4 only reveals sensitive case values during deliberate editing (merge %s)", async merge => {
  const { ai, row, editor } = await review(undefined, merge, request => {
    if (request.protocol !== "http") throw new Error("fixture");
    request.body = merge
      ? {kind:"json",content:'{"account":{"pass\\u0077ord":{{alias2}}},"id":"{{orderId}}"}'}
      : {kind:"graphql",query:"query GetItem { item }", variables:'{"input":[{"password":"{{alias2}}"}]}'};
    request.headers = [{...request.pathParams[0]!, id:crypto.randomUUID(),name:"Authorization",value:"Bearer {{alias}}",
      schema: {kind:"scalar",type:"string"}} as typeof request.headers[number]];
  });
  row.parameters.password = "dont-show-1";
  row.parameters.token = "dont-show-2";
  row.parameters.alias = "dont-show-3";
  row.parameters.alias2 = "dont-show-5";
  row.postOperations = [{ id:"post",type:"script",content:"pm.variables.get('token')" }];
  const global = { plugins:[createI18nInstance().i18n] };
  const wrapper = mount(AiCaseReview, { props: { ai, checking:false }, global });
  expect(wrapper.html()).not.toContain("dont-show-");
  expect(wrapper.text()).toContain(merge ? "account.password" : "input.0.password");
  expect(wrapper.find('input[aria-label="token"]').exists()).toBe(false);
  await wrapper.get('[data-testid="ai-edit-case"]').trigger("click");
  const token = wrapper.get('input[aria-label="token"]');
  expect((token.element as HTMLInputElement).value).toBe("dont-show-2");
  await token.setValue("dont-show-4");
  await wrapper.get('[data-testid="ai-edit-case"]').trigger("click");
  await wrapper.setProps({checking:true});
  expect(wrapper.html()).not.toContain("dont-show-");
  expect(await ai.adoptReviewed()).toBe(1);
  expect(editor.api!.cases.at(-1)!.parameters.token).toBe("dont-show-4");
  const detail = ai.adoption[0]!.detail!;
  expect(JSON.stringify(detail)).not.toContain("dont-show-");
  expect(mount(AiAdoptionDetail, { props:{detail},global }).html()).not.toContain("dont-show-");
});
