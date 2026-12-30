// @vitest-environment jsdom
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { describe, expect, it, afterEach } from "vitest";
import type { SchemaNode } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import ConstraintField from "../../../src/renderer/src/components/ConstraintField.vue";

enableAutoUnmount(afterEach);
const byId = (id: string) => `[data-testid="${id}"]`;
const quantity: SchemaNode = { kind: "scalar", type: "integer", minimum: 1, maximum: 5, default: 3 };
function setup(schema: SchemaNode = quantity, location: "query" | "path" | "header" | "cookie" | "form" = "query") {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const wrapper = mount(ConstraintField, {
    global: { plugins: [i18n] }, attachTo: document.body,
    props: { name: "qty", value: "7", description: "数量", location, index: 0, schema, enabled: true, required: false },
  });
  const click = (id: string) => wrapper.get(byId(id)).trigger("click");
  const set = (id: string, value: string | boolean) => wrapper.get(byId(id)).setValue(value);
  return { wrapper, click, set, i18n };
}

describe("contract field rules", () => {
  it.each(["query", "path", "form", "header", "cookie"] as const)("shows %s limits beside unmodified wire text and clears stale warnings", async location => {
    const { wrapper, i18n } = setup(quantity, location);
    expect(wrapper.get(byId("field-constraints")).text()).toContain("1～5");
    expect(wrapper.get(byId("field-warning")).text()).toContain("1～5");
    expect((wrapper.get(byId("kv-value")).element as HTMLInputElement).value).toBe("7");
    i18n.global.locale.value = "en";
    await wrapper.setProps({ value: "001" });
    expect(wrapper.find(byId("field-warning")).exists()).toBe(false);
    await wrapper.setProps({ value: "{{quantity}}" });
    expect(wrapper.get(byId("field-warning")).text()).toContain("variable");
    await wrapper.setProps({ value: "7", enabled: false });
    expect(wrapper.find(byId("field-warning")).exists()).toBe(false);
    expect(wrapper.emitted("update:value")).toBeUndefined();
  });

  it("stages open boundaries and rejects contradictions, cancel, stale selection and invalid multiples", async () => {
    const { wrapper, click, set } = setup();
    await click("field-constraints");
    await set("rule-min", "5");
    await set("rule-min-inclusive", false);
    expect(wrapper.get(byId("rule-apply")).attributes("disabled")).toBeDefined();
    await set("rule-min", "-1");
    await set("rule-multipleOf", "0");
    expect(wrapper.get(byId("rule-apply")).attributes("disabled")).toBeDefined();
    await click("rule-cancel");
    expect(wrapper.emitted("update:schema")).toBeUndefined();
    await click("field-constraints");
    await set("rule-min", "0");
    await set("rule-min-inclusive", false);
    await set("rule-multipleOf", "0.5");
    await click("rule-apply");
    expect(wrapper.emitted("update:schema")).toEqual([[{ kind: "scalar", type: "integer", exclusiveMinimum: 0, maximum: 5, multipleOf: 0.5, default: 3 }]]);
    await click("field-constraints");
    await wrapper.setProps({ schema: { kind: "scalar", type: "boolean" } });
    expect(wrapper.find(byId("rule-apply")).exists()).toBe(false);
  });

  it("summarizes the effective open range and keeps redundant imported limits when editing another rule", async () => {
    const initial: SchemaNode = { kind: "scalar", type: "integer", minimum: 1, exclusiveMinimum: 1, maximum: 8, exclusiveMaximum: 6 };
    const { wrapper, click, set } = setup(initial);
    expect(wrapper.get(byId("field-constraints")).text()).not.toContain("1～8");
    expect(wrapper.get(byId("field-constraints")).text()).toContain("> 1");
    expect(wrapper.get(byId("field-constraints")).text()).toContain("< 6");
    await click("field-constraints");
    await set("rule-default", "5");
    await click("rule-apply");
    expect(wrapper.emitted("update:schema")).toEqual([[{ ...initial, default: 5 }]]);
  });

  it("edits typed enumeration entries, examples, regular expression and defaults separately", async () => {
    const { wrapper, click, set } = setup({ kind: "scalar", type: "string", examples: ["one", "two"] });
    await click("field-constraints");
    await set("rule-minLength", "2");
    await set("rule-pattern", "[");
    expect(wrapper.get(byId("rule-apply")).attributes("disabled")).toBeDefined();
    await set("rule-pattern", "^.{2,}$");
    await set("rule-default", "01");
    await set("rule-example", "02");
    await click("enum-add");
    await set("enum-value", "03");
    await click("enum-add");
    await wrapper.findAll(byId("enum-type"))[1]!.setValue("boolean");
    await wrapper.findAll(byId("enum-value"))[1]!.setValue("false");
    await click("rule-apply");
    expect(wrapper.emitted("update:schema")).toEqual([[{ kind: "scalar", type: "string", minLength: 2, pattern: "^.{2,}$", default: "01", examples: ["02", "two"], enum: ["03", false] }]]);
  });

  it("retains array item references and refuses unconfirmed structural changes", async () => {
    const items: SchemaNode = { kind: "modelRef", modelId: "m1" };
    const { wrapper, click, set } = setup({ kind: "array", items, uniqueItems: true });
    await click("field-constraints");
    await set("rule-maxItems", "2");
    await click("rule-apply");
    expect(wrapper.emitted("update:schema")).toEqual([[{ kind: "array", items, uniqueItems: true, maxItems: 2 }]]);
    await set("field-type", "integer");
    expect(wrapper.get(byId("rule-apply")).attributes("disabled")).toBeDefined();
    await click("rule-cancel");
    expect(wrapper.emitted("update:schema")).toHaveLength(1);
  });

  it("fills a single explicit candidate, distinguishes empty values and excludes invalid paths", async () => {
    const { wrapper, click } = setup({ ...quantity, exclusiveMinimum: 1, multipleOf: 2 });
    await click("field-values");
    expect(wrapper.get(byId("sample-minimum")).text()).toContain("2");
    expect(wrapper.get(byId("sample-maximum")).text()).toContain("4");
    await click("sample-above");
    expect(wrapper.emitted("update:value")).toEqual([["6"]]);
    expect(wrapper.emitted("update:schema")).toBeUndefined();
    await click("field-values");
    await click("sample-empty");
    expect(wrapper.emitted("update:value")!.at(-1)).toEqual([""]);
    await wrapper.setProps({ location: "path" });
    await click("field-values");
    expect(wrapper.find(byId("sample-empty")).exists()).toBe(false);
  });

  it("dismisses quick values from the focused trigger and only consumes Escape while open", async () => {
    const { wrapper, click } = setup();
    const trigger = wrapper.get<HTMLButtonElement>(byId("field-values"));
    trigger.element.focus();
    await click("field-values");
    expect(trigger.attributes("aria-expanded")).toBe("true");
    const bubbled: string[] = [];
    wrapper.element.addEventListener("keydown", (event: Event) => bubbled.push((event as KeyboardEvent).key));
    await trigger.trigger("keydown", { key: "Escape" });
    expect(wrapper.find(byId("sample-cancel")).exists()).toBe(false);
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger.element);
    expect(wrapper.emitted("update:value")).toBeUndefined();
    expect(bubbled).toEqual([]);
    await trigger.trigger("keydown", { key: "Escape" });
    expect(bubbled).toEqual(["Escape"]);
  });

  it("keeps the pending rule edits when cancelling or choosing quick values", async () => {
    const { wrapper, click, set } = setup();
    await click("field-constraints");
    await set("rule-min", "-1");
    for (const action of ["sample-cancel", "sample-maximum"]) {
      await click("field-values");
      await click(action);
      expect(wrapper.get<HTMLInputElement>(byId("rule-min")).element.value).toBe("-1");
      expect(document.activeElement).toBe(wrapper.get(byId("field-values")).element);
    }
    expect(wrapper.emitted("update:value")).toEqual([["5"]]);
    expect(wrapper.emitted("update:schema")).toBeUndefined();
  });

  it("keeps the schema type visible next to the multipart part kind", () => {
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const wrapper = mount(ConstraintField, {
      global: { plugins: [i18n] },
      props: { name: "qty", value: "3", location: "form", index: 0, schema: quantity },
      slots: { type: "<span>文本</span>" },
    });
    expect(wrapper.get(byId("field-constraints")).text()).toContain("整数");
    expect(wrapper.get(byId("field-constraints")).text()).toContain("1～5");
  });

  it("changes a multipart text rule independently and hides inapplicable actions on file entries", async () => {
    const { wrapper, click, set } = setup({ kind: "scalar", type: "string" }, "form");
    await click("field-constraints");
    await set("rule-type", "integer");
    await set("rule-min", "0");
    await click("rule-apply");
    expect(wrapper.emitted("update:schema")!.at(-1)).toEqual([{ kind: "scalar", type: "integer", minimum: 0 }]);
    await wrapper.setProps({ file: true });
    expect(wrapper.find(byId("field-values")).exists()).toBe(false);
    expect(wrapper.find(byId("field-constraints")).exists()).toBe(false);
    expect(wrapper.find(byId("field-type")).exists()).toBe(false);
    expect(wrapper.get(byId("parameter-required-form-0")).attributes("disabled")).toBeUndefined();
  });

  it("clears rules without removing a form field's description, type or child references", async () => {
    const items: SchemaNode = { kind: "modelRef", modelId: "m" };
    const { wrapper, click } = setup({ kind: "array", description: "parts", items, minItems: 1, uniqueItems: true }, "form");
    await click("field-constraints");
    await click("rule-clear");
    expect(wrapper.emitted("update:schema")).toEqual([[{ kind: "array", description: "parts", items }]]);
    expect(wrapper.emitted("update:value")).toBeUndefined();
  });

  it("never offers credentials as sample text or exposes reference defaults in the summary", async () => {
    const { wrapper } = setup({ kind: "scalar", type: "string", default: "top-secret", enum: ["top-secret"] }, "header");
    await wrapper.setProps({ name: "Authorization" });
    expect(wrapper.find(byId("field-values")).exists()).toBe(false);
    expect(wrapper.html()).not.toContain("top-secret");
    await wrapper.setProps({ readOnly: true, name: "query" });
    await wrapper.get(byId("field-constraints")).trigger("click");
    expect(wrapper.find(byId("rule-apply")).exists()).toBe(false);
    expect(wrapper.get(byId("rule-default")).attributes("disabled")).toBeDefined();
  });
});
