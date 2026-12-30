// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { mount, enableAutoUnmount, flushPromises } from "@vue/test-utils";
import { reactive } from "vue";
import type { SchemaNode, ModelAsset } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import JsonBodyValues from "../../../src/renderer/src/components/JsonBodyValues.vue";
import TextRules from "../../../src/renderer/src/components/TextRules.vue";

enableAutoUnmount(afterEach);
const test = (id: string) => `[data-testid="${id}"]`;
const field = (path: string) => `[data-testid="json-field"][data-path='${path}']`;
function globals() {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  return { plugins: [i18n] };
}
const quantity: SchemaNode = { kind: "scalar", type: "integer", minimum: 1, maximum: 5 };
const order: SchemaNode = { kind: "object", required: ["qty","active"], properties: {
  qty: quantity, active: { kind: "scalar", type: "boolean" }, note: { kind: "scalar", type: "string", default: "001" },
}, additionalProperties: true };
function json(content: string, schema: SchemaNode = order, models: ModelAsset[] = []) {
  const body = reactive({ kind: "json" as const, content, schema });
  const wrapper = mount(JsonBodyValues, { props: { body, models, readOnly: false }, global: globals() });
  const click = (id: string) => wrapper.get(test(id)).trigger("click");
  const select = (path: string) => wrapper.get(field(path)).trigger("click");
  return { wrapper, body, click, select };
}

describe("JSON field inputs", () => {
  it("keeps empty contract bodies separate from malformed JSON and revalidates on input", async () => {
    const { wrapper, body, click } = json("  \n");
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.get(test("json-values")).attributes("disabled")).toBeDefined();
    expect(body.content).toBe("  \n");
    body.content = "{";
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain("JSON 语法错误");
    body.content = '{"qty": 1}';
    await flushPromises();
    await click("json-values");
    expect(wrapper.find(field("$.qty")).exists()).toBe(true);
    body.content = "";
    await flushPromises();
    expect(wrapper.find(field("$.qty")).exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });
  it("targets a concrete array index without rewriting large numbers, templates or a neighbouring field, and undoes", async () => {
    const source = '[{"qty":4,"active":true}, { "qty":7, "active":false,"id":900719925474099312345,"note":"{{user}}" }]';
    const { wrapper, body, click, select } = json(source, { kind: "array", items: order });
    expect(wrapper.text()).toContain("$[1].qty");
    expect(wrapper.text()).toContain("1～5");
    await click("json-values");
    expect(wrapper.get(field("$[1].qty")).text()).toContain("1～5");
    expect(wrapper.get(field("$[1].note")).text()).toContain("变量");
    await select("$");
    expect(wrapper.find(test("json-pick-type")).exists()).toBe(false);
    await select("$[1].qty");
    await click("json-pick-minimum");
    expect(body.content).toBe(source.replace('"qty":7','"qty":1'));
    expect(body.schema).toEqual({ kind: "array", items: order });
    await click("json-undo");
    expect(body.content).toBe(source);
  });

  it("distinguishes null, strings, booleans, missing properties and actual numeric values", async () => {
    const { wrapper, body, click, select } = json('{"qty":"4","active":null}');
    await click("json-values");
    expect(wrapper.get(field("$.qty")).text()).toContain("字符串");
    expect(wrapper.get(field("$.active")).text()).toContain("null");
    expect(wrapper.get(field("$.note")).text()).toContain("缺失");
    await select("$.active");
    await click("json-pick-false");
    await select("$.qty");
    await click("json-pick-missing");
    expect(JSON.parse(body.content)).toEqual({ active: false });
    expect(wrapper.get(field("$.qty")).text()).toContain("缺少必填");
    await select("$.qty");
    await click("json-pick-above");
    await select("$.note");
    await click("json-pick-default");
    expect(JSON.parse(body.content)).toEqual({ active: false, qty: 6, note: "001" });
    await select("$.qty");
    await click("json-pick-null");
    expect(JSON.parse(body.content)).toEqual({ active: false, qty: null, note: "001" });
  });

  it("prevents ambiguous duplicate keys, malformed bodies and stale owners from applying pending selections", async () => {
    const { wrapper, body, click, select } = json('{"qty":1,"qty":4}');
    expect(wrapper.text()).toContain("重名");
    body.content = '{"qty":';
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain("JSON");
    body.content = '{"qty":3}';
    await wrapper.vm.$nextTick();
    await click("json-values");
    await select("$.qty");
    expect(wrapper.find(test("json-pick-above")).exists()).toBe(true);
    await wrapper.setProps({ body: { kind: "json", schema: order, content: '{"qty":2}' }, readOnly: true });
    expect(wrapper.find(test("json-pick-above")).exists()).toBe(false);
    expect(wrapper.find(test("json-undo")).exists()).toBe(false);
    expect(body.content).toBe('{"qty":3}');
  });

  it("does not display credentials embedded in container defaults or let a previous fill undo newer edits", async () => {
    const schema: SchemaNode = { ...order, default: { credentials: [{ apiKey: "never-display" }] } };
    const { wrapper, body, click, select } = json('{"qty":4,"active":true}', schema);
    await click("json-values");
    await select("$");
    expect(wrapper.html()).not.toContain("never-display");
    await select("$.qty");
    await click("json-pick-maximum");
    expect(wrapper.find(test("json-undo")).exists()).toBe(true);
    body.content = '{"qty":3}';
    await wrapper.vm.$nextTick();
    expect(wrapper.find(test("json-undo")).exists()).toBe(false);
  });

  it("resolves a model, avoids credential samples and displays an explicit unsupported state", async () => {
    const node: SchemaNode = { kind: "object", required: [], properties: {
      password: { kind: "scalar", type: "string", default: "must-not-display" },
      qty: quantity, code: { kind: "scalar", type: "string", unsupported: ["format"] },
    }, additionalProperties: false };
    const { wrapper, click, select } = json('{"qty":1,"password":"secret","code":"a"}',
      { kind: "modelRef", modelId: "m1" }, [{ id: "m1", name: "Account", schema: node } as ModelAsset]);
    await click("json-values");
    expect(wrapper.get(field("$.code")).text()).toContain("无法");
    await select("$.password");
    expect(wrapper.html()).not.toContain("must-not-display");
    expect(wrapper.html()).not.toContain("secret");
    await select("$.qty");
    expect(wrapper.get(test("json-pick-maximum")).text()).toContain("5");
  });
});

describe("plain text body rules", () => {
  it("edits string rules separately from the body and preserves manual annotations", async () => {
    const initial: SchemaNode = { kind: "scalar", type: "string", minLength: 0, description: "Note", nullable: true, examples: ["one","two"] };
    const wrapper = mount(TextRules, { props: { modelValue: initial, readOnly: false }, global: globals() });
    await wrapper.get(test("text-rules")).trigger("click");
    await wrapper.get(test("rule-maxLength")).setValue("5");
    await wrapper.get(test("rule-pattern")).setValue("^.[a-z]$");
    await wrapper.get(test("rule-cancel")).trigger("click");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await wrapper.get(test("text-rules")).trigger("click");
    await wrapper.get(test("rule-maxLength")).setValue("4");
    await wrapper.get(test("rule-apply")).trigger("click");
    expect(wrapper.emitted("update:modelValue")).toEqual([[{ ...initial, maxLength: 4 }]]);
  });

  it("opens an existing model in the shared advanced editor without changing its identity", async () => {
    const wrapper = mount(TextRules, { props: { modelValue: { kind: "modelRef", modelId: "m1" }, readOnly: true }, global: globals() });
    expect(wrapper.find(test("text-rules")).exists()).toBe(false);
    expect(wrapper.get(test("schema-kind")).attributes("disabled")).toBeDefined();
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });
});
