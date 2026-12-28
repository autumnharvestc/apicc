// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import ConfirmDialog from "../../../src/renderer/src/components/ConfirmDialog.vue";
import { expect, it } from "vitest";
import WorkbenchDrafts from "../../../src/renderer/src/components/WorkbenchDrafts.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

it.each([
  ["zh-CN", "请求草稿"],
  ["en", "Request draft"],
] as const)("localizes an unsaved online request in the draft list (%s)", async (locale, description) => {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = locale;
  const request = { key: "online-request:1", place: { view: "api", pane: "draft", id: "1", title: "GET /orders" } } as const;
  const wrapper = mount(WorkbenchDrafts, {
    props: { items: [request], owner: {} },
    global: { plugins: [i18n], stubs: { APopover: { template: '<div><slot name="content" /></div>' } } },
  });
  try {
    const item = wrapper.get('[data-testid="nav-drafts"] .name');
    expect(item.get("small").text()).toBe(description);
    await item.trigger("click");
    expect(wrapper.emitted("visit")).toEqual([[request]]);
  } finally {
    wrapper.unmount();
  }
});

it("invalidates an open confirmation after edits or a same-name replacement, even if the old event arrives later", async () => {
  const { i18n } = createI18nInstance();
  const edits = reactive({ node: { delay: 10 } });
  const target = { key: "wf:id", place: { view: "wf" as const, title: "Same" }, discard: () => {}, discardState: () => edits.node };
  const other = { key: "wf:other", place: { view: "wf" as const, title: "Other" }, discard: () => {} };
  const view = mount(WorkbenchDrafts, { props: { items: [target, other], owner: {} },
    global: { plugins: [i18n], stubs: { ConfirmDialog: true, APopover: { template: '<slot name="content" />' } } } });
  try {
    const ask = () => view.get(".discard").trigger("click");
    const dialog = view.getComponent(ConfirmDialog);
    await ask();
    expect(dialog.props("open")).toBe(true);
    edits.node.delay = 12;
    edits.node.delay = 10;
    await nextTick();
    expect(dialog.props("open")).toBe(false);
    dialog.vm.$emit("confirm", null);
    expect(view.emitted("discard")).toBeUndefined();
    await ask();
    const replacement = { ...target };
    await view.setProps({ items: [replacement, other] });
    expect(dialog.props("open")).toBe(false);
    await ask();
    dialog.vm.$emit("confirm", null);
    expect(view.emitted("discard")).toEqual([[replacement]]);
  } finally { view.unmount(); }
});
