// @vitest-environment jsdom
import { expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { reviewAssertion } from "../../../src/renderer/src/ai/assertionReview.js";
import AiCaseImpact from "../../../src/renderer/src/components/ai/AiCaseImpact.vue";

it("A02 shows supplied parameter names, known write keys and uncollected script changes before expanding details", () => {
  localStorage.setItem("apicc.locale", "zh-CN");
  const wrapper = mount(AiCaseImpact, { props: { parameters: { pageSize: "42", sign: "sentinel" },
    scripts: ["pm.variables.set('token', 'secret')", "pm.variables.set(dynamicKey, value)"] },
    global: { plugins: [createI18nInstance().i18n] } });
  expect(wrapper.find("details").exists()).toBe(false);
  expect(wrapper.text()).toMatch(/pageSize.*sign/);
  expect(wrapper.text()).toMatch(/写入.*token/);
  expect(wrapper.text()).toContain("未采集");
  expect(wrapper.text()).not.toMatch(/secret|sentinel/);
});

it.each([
  ["in", "[200]", "notIn", "[200,201]", true],
  ["notIn", "[200,201]", "in", "[200]", true],
  ["in", "[200]", "in", "[400,404]", true],
  ["in", "[200,201]", "in", "[201,202]", false],
  ["in", "[200,201]", "notIn", "[201]", false],
  ["in", "[200,201]", "notIn", "{{blocked}}", false],
  ["notIn", "[200,201]", "notIn", "[202]", false],
] as const)("A03 %s %s and %s %s conflict = %s", (left, a, right, b, conflict) => {
  const result = reviewAssertion([{ id: "old", target: "status", op: left, expected: a }],
    { id: "new", target: "status", op: right, expected: b });
  expect(result.conflicts.length > 0).toBe(conflict);
});
