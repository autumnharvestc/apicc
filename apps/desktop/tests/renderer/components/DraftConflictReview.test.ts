// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import DraftConflictReview from "../../../src/renderer/src/components/DraftConflictReview.vue";
import type { DraftReview } from "../../../src/renderer/src/stores/apiConflictReview.js";

it.each(["zh-CN", "en"] as const)("shows three comparable versions and requires an explicit choice in %s", async locale => {
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = locale;
  const apply = vi.fn(() => true);
  const review: DraftReview = { name: "Orders", deleted: false, canApply: true, dependency: false, apply,
    rows: [{ id: "request.path", field: "path", area: "request", edited: true, conflict: true,
      baseline: "/base", mine: "/mine", latest: "/latest" },
      { id: "request.auth", field: "auth", area: "request", edited: false, conflict: false,
        baseline: {}, mine: {}, latest: { token: "private-value" } }] };
  const wrapper = mount(DraftConflictReview, { props: { review: () => review }, global: { plugins: [i18n] } });
  const button = (id: string) => document.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!;
  try {
    await wrapper.get('[data-testid="draft-conflict-review"]').trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("/base");
    expect(document.body.textContent).toContain("/mine");
    expect(document.body.textContent).toContain("/latest");
    expect(document.body.textContent).not.toContain("private-value");
    expect(document.body.textContent).not.toContain("draftConflict.");
    expect(button("draft-conflict-apply").disabled).toBe(true);
    button("draft-conflict-latest").click();
    await flushPromises();
    expect(apply).not.toHaveBeenCalled();
    button("draft-conflict-apply").click();
    expect(apply).toHaveBeenCalledWith({ "request.path": "latest" });
  } finally { wrapper.unmount(); }
});
