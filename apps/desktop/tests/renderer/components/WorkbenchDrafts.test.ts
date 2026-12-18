// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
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
