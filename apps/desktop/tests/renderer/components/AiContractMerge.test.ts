// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { ContractRow } from "@apitern/core/schema";
import { seedAiBusinessFixture } from "../fixtures/aiBusiness.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import AiSuggestionsDrawer from "../../../src/renderer/src/components/AiSuggestionsDrawer.vue";

beforeAll(() => {
  localStorage.setItem("apicc.locale", "zh-CN");
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) =>
    ({ media, matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
});
enableAutoUnmount(afterEach);

it.each([true, false])("A11 merges only a selected, verified contract request and undoes it (current %s)", async current => {
  const { ai, editor, prepared } = await seedAiBusinessFixture();
  const request = JSON.parse(JSON.stringify(editor.api!.contract.request));
  request.body = { kind: "json", content: '{"item":{"count":-42}}' };
  const row: ContractRow = { request, valid: false, field: "body.item.count", source: "body.item.count",
    rule: "below", reason: "minimum", input: -42, duplicate: false };
  const validate = vi.fn(async () => current);
  await ai.fetchSuggestions(undefined, undefined, () => true, { savedContractRows: [row], labels: ["正文 · item.count · 低于下界 · -42"], validate });
  expect(JSON.stringify(prepared)).not.toContain("body.item.count");
  await ai.confirmAssistance();
  const candidate = ai.suggestions![0]!;
  mount(AiSuggestionsDrawer, { props: { ai }, global: { plugins: [createI18nInstance().i18n] } });
  await flushPromises();
  const control = (id: string) => new DOMWrapper(document.querySelector<HTMLElement>('[data-testid="' + id + '"]')!);
  expect(document.body.textContent).toContain("低于下界");
  await control("ai-rule-" + candidate.id).setValue("0");
  await control("ai-case-name-" + candidate.id).setValue("业务组合");
  ai.toggleSelect(candidate.id);
  const before = editor.api!.cases.length;
  expect(await ai.adoptReviewed()).toBe(current ? 1 : 0);
  expect(validate).toHaveBeenCalledTimes(1);
  if (current) {
    expect(editor.api!.cases.at(-1)).toMatchObject({ name: "业务组合", requestOverride: request });
    expect(ai.undoAdoption()).toBe(true);
  }
  expect(editor.api!.cases.length).toBe(before);
  expect(editor.dirty).toBe(false);
});
