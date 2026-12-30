// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import type { SchemaNode, ModelAsset } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import SchemaEditor from "../../../src/renderer/src/components/SchemaEditor.vue";

enableAutoUnmount(afterEach);
const text: SchemaNode = { kind: "scalar", type: "string" };
const integer: SchemaNode = { kind: "scalar", type: "integer", minimum: 0, maximum: 5, enum: [0, 1] };
const object = (properties: Record<string, SchemaNode>, required: string[] = []): SchemaNode =>
  ({ kind: "object", properties, required, additionalProperties: false });
const order = object({ items: { kind: "array", items: object({ id: integer }, ["id"]) }, id: text });
const row = (path: string) => `[data-testid="schema-row"][data-path='${path}']`;
const action = (name: string) => `[data-testid="schema-${name}"]`;
function editor(value?: SchemaNode, options: { readOnly?: boolean; exampleJson?: string; removable?: boolean; models?: ModelAsset[]; ownerModelId?: string } = {}) {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const wrapper = mount(SchemaEditor, {
    attachTo: document.body, global: { plugins: [i18n] },
    props: { modelValue: value, ...options, "onUpdate:modelValue": (next: SchemaNode | undefined) => { void wrapper.setProps({ modelValue: next }); } },
  });
  const at = (path: string, name: string) => wrapper.get(row(path)).get(action(name));
  const click = async (name: string) => wrapper.get(action(name)).trigger("click");
  return { wrapper, at, click, i18n };
}

describe("Schema tree", () => {
  it("keeps a compact editable row per field and highlights a duplicate before moving the required key", async () => {
    const { wrapper, at } = editor(object({ id: integer, title: text }, ["id"]));
    expect(wrapper.findAll(action("row"))).toHaveLength(3);
    expect(wrapper.find("textarea").exists()).toBe(false);
    expect(at("$.id", "details").text()).toContain("0");
    expect(at("$.id", "details").text()).toContain("枚举");
    await at("$.id", "name").setValue("title");
    expect(wrapper.get('[role="alert"]').text()).toContain("重名");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await at("$.id", "name").setValue("__proto__");
    expect(wrapper.props("modelValue")).toEqual(object({ ["__proto__"]: integer, title: text }, ["__proto__"]));
    await at("$.__proto__", "required").setValue(false);
    await at("$.__proto__", "example").setValue("0");
    expect(wrapper.props("modelValue")).toEqual(object({ ["__proto__"]: { ...integer, examples: [0] }, title: text }));
  });

  it("restores a hidden field error under the right array and keeps siblings independent", async () => {
    const { wrapper, at, click } = editor(order);
    await at("$.items[].id", "details").trigger("click");
    await wrapper.get(action("enum")).setValue("bad");
    await click("back");
    await at("$.items", "toggle").trigger("click");
    expect(wrapper.find(row("$.items[].id")).exists()).toBe(false);
    expect(wrapper.get(action("issue")).text()).toContain("$.items[].id");
    await click("issue");
    expect((wrapper.get(action("enum")).element as HTMLTextAreaElement).value).toBe("bad");
    await click("cancel");
    expect(wrapper.find(action("issue")).exists()).toBe(false);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });

  it("applies staged rules atomically, keeps untouched branches, and returns focus", async () => {
    const { wrapper, at, click } = editor(order);
    await at("$.items[].id", "details").trigger("click");
    await wrapper.get(action("default")).setValue("0");
    await wrapper.get(action("examples")).setValue("[0,1]");
    await wrapper.get(action("minimum")).setValue("8");
    expect(wrapper.get(action("apply")).attributes("disabled")).toBeDefined();
    await wrapper.get(action("minimum")).setValue("-1");
    await wrapper.get(action("nullable")).setValue(true);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await click("apply");
    expect(wrapper.props("modelValue")).toEqual(object({
      items: { kind: "array", items: object({ id: { ...integer, default: 0, examples: [0,1], minimum: -1, nullable: true } }, ["id"]) },
      id: text,
    }));
    expect(document.activeElement).toBe(at("$.items[].id", "details").element);
  });

  it("confirms only the requested subtree replacement, supports independent copies, and removes optional roots", async () => {
    const { wrapper, at, click } = editor(order, { removable: true });
    await at("$.items", "kind").setValue("string");
    expect(wrapper.get(action("confirm-panel")).text()).toContain("$.items");
    await click("cancel");
    expect(wrapper.props("modelValue")).toEqual(order);
    await at("$.items", "copy").trigger("click");
    await at("$.items_2[].id", "kind").setValue("string");
    await click("confirm");
    expect(wrapper.props("modelValue")).toMatchObject({ properties: { items: { items: { properties: { id: integer } } } } });
    await at("$.items_2", "property-remove").trigger("click");
    await click("confirm");
    expect(wrapper.props("modelValue")).toEqual(order);
    await click("remove");
    await click("confirm");
    expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual([undefined]);
    expect(editor(order).wrapper.find(action("remove")).exists()).toBe(false);
  });

  it("adds children continuously, navigates by keyboard and searches through folded arrays", async () => {
    const { wrapper, at, click } = editor(order);
    await at("$", "add-child").trigger("click");
    const input = wrapper.get(action("property-name"));
    for (const name of ["first", "second"]) {
      await input.setValue(name);
      await input.trigger("keydown", { key: "Enter" });
    }
    expect(wrapper.props("modelValue")).toMatchObject({ properties: { first: text, second: text } });
    await click("collapse");
    await wrapper.get(action("search")).setValue("id");
    expect(wrapper.find(row("$.items[].id")).exists()).toBe(true);
    await wrapper.get(action("search")).setValue("");
    await click("expand");
    await at("$.id", "name").trigger("keydown", { key: "ArrowDown", altKey: true });
    await nextTick();
    expect(document.activeElement).toBe(at("$.first", "name").element);
    await click("zoom");
    expect(wrapper.get(action("zoom")).attributes("aria-pressed")).toBe("true");
    await click("zoom");
    expect(wrapper.get(action("zoom")).attributes("aria-pressed")).toBe("false");
  });

  it("permits navigation and inspection in English read-only mode without changing data", async () => {
    const { wrapper, i18n, at, click } = editor(order, { readOnly: true, removable: true });
    i18n.global.locale.value = "en";
    await click("collapse");
    await click("expand");
    await at("$.items[].id", "details").trigger("click");
    expect(wrapper.text()).toContain("Minimum");
    expect(wrapper.get(action("minimum")).attributes("disabled")).toBeDefined();
    expect(wrapper.find(action("apply")).exists()).toBe(false);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });

  it("keeps staged rule edits and nested drafts when cancelling the parent", async () => {
    const { wrapper, at, click } = editor({ ...object({}), additionalProperties: text } as SchemaNode);
    await at("$.*", "details").trigger("click");
    await wrapper.get(action("default")).setValue("bad");
    await click("back");
    await at("$", "details").trigger("click");
    await wrapper.get(action("additional-mode")).setValue("true");
    await click("cancel");
    expect(wrapper.get(action("issue")).text()).toContain("$.*");
    await click("issue");
    expect((wrapper.get(action("default")).element as HTMLTextAreaElement).value).toBe("bad");
  });

  it("lets advanced node edits return to field rules without losing the draft", async () => {
    const { wrapper, at, click } = editor(order);
    await at("$.id", "details").trigger("click");
    await wrapper.get(action("description")).setValue("note");
    await click("advanced");
    const source = wrapper.get(action("node-source"));
    expect(JSON.parse((source.element as HTMLTextAreaElement).value)).toEqual({ ...text, description: "note" });
    await source.setValue(JSON.stringify({ ...text, description: "note", minLength: 1 }));
    await click("advanced");
    expect((wrapper.get(action("minLength")).element as HTMLInputElement).value).toBe("1");
    await wrapper.get(action("maxLength")).setValue("3");
    await click("apply");
    expect(wrapper.props("modelValue")).toMatchObject({ properties: { id: { ...text, description: "note", minLength: 1, maxLength: 3 } } });
  });

  it("keeps numeric-looking and JSON-looking string examples as strings", async () => {
    const { wrapper, at } = editor(object({ code: text }));
    for (const input of ["123", "true", "null", "001"]) {
      await at("$.code", "example").setValue(input);
      expect(wrapper.props("modelValue")).toEqual(object({ code: { ...text, examples: [input] } }));
    }
  });

  it("protects descendant raw inputs and detects stale source before replacing a tree", async () => {
    const { wrapper, at, click } = editor(order);
    await at("$.id", "details").trigger("click");
    await wrapper.get(action("enum")).setValue("bad");
    await click("back");
    await at("$", "details").trigger("click");
    expect(wrapper.get(action("advanced")).attributes("disabled")).toBeDefined();
    await click("back");
    await click("issue");
    await click("cancel");
    await at("$", "details").trigger("click");
    await click("advanced");
    await wrapper.get(action("node-source")).setValue(JSON.stringify({ ...order, description: "note" }));
    await click("back");
    await at("$.id", "name").setValue("newId");
    await at("$", "details").trigger("click");
    expect(wrapper.get(action("apply")).attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain("结构已变化");
    await click("cancel");
    expect(wrapper.props("modelValue")).toMatchObject({ properties: { newId: text } });
  });

  it("previews sample types, including heterogeneous arrays, without inventing required or enum rules", async () => {
    const { wrapper, click } = editor(order, { exampleJson: '{"data":[1,true,null,"001"]}' });
    await click("infer");
    expect(wrapper.get(action("preview")).text()).toContain("$.data");
    expect(wrapper.get(action("preview")).text()).toContain("$.items");
    await click("cancel");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await click("infer");
    await click("adopt");
    expect(wrapper.props("modelValue")).toEqual({ ...object({ data: { kind: "array", items: { kind: "anyOf", variants: [
      { kind: "scalar", type: "integer" }, { kind: "scalar", type: "boolean" }, { kind: "scalar", type: "null" }, text,
    ] } } }), additionalProperties: true });
  });

  it("previews import diagnostics and preserves model identities and composition branches", async () => {
    const id = "00000000-0000-4000-8000-000000000011";
    const { wrapper, click } = editor(undefined, { models: [{ name: "Item", id, schema: text } as ModelAsset] });
    await click("import");
    await wrapper.get(action("source")).setValue(JSON.stringify({ oneOf: [{ $ref: "#/components/schemas/Item" }, { type: "string", format: "uuid" }] }));
    await click("preview-import");
    expect(wrapper.get(action("preview")).text()).toContain("Item");
    expect(wrapper.get(action("preview")).text()).toContain("format");
    await click("adopt");
    expect(wrapper.props("modelValue")).toMatchObject({ kind: "oneOf", variants: [{ kind: "modelRef", modelId: id }, { kind: "scalar", type: "string" }] });
  });

  it("does not follow circular or missing model links indefinitely", () => {
    const ref: SchemaNode = { kind: "modelRef", modelId: "m1" };
    const { wrapper } = editor(object({ missing: { ...ref, modelId: "missing" }, self: ref }),
      { models: [{ name: "Item", id: "m1", schema: object({ child: ref }) } as ModelAsset] });
    expect(wrapper.text()).toContain("循环引用");
    expect(wrapper.text()).toContain("引用的模型不存在");
    expect(wrapper.findAll(action("row"))).toHaveLength(3);
  });

  it("updates only selected names and types in a batch and rejects conflicts without changes", async () => {
    const { wrapper, at, click } = editor(order);
    await at("$.id", "select").setValue(true);
    await click("batch");
    await wrapper.get(action("batch-name")).setValue("items");
    expect(wrapper.get(action("batch-apply")).attributes("disabled")).toBeDefined();
    await click("cancel");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await click("batch");
    await wrapper.get(action("batch-name")).setValue("count");
    await wrapper.get(action("batch-type")).setValue("number");
    await click("batch-apply");
    expect(wrapper.props("modelValue")).toMatchObject({ properties: { count: { kind: "scalar", type: "number" }, items: { items: { properties: { id: integer } } } } });
  });
});
