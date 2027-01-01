// @vitest-environment jsdom
import { expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { reviewAssertion } from "../../../src/renderer/src/ai/assertionReview.js";
import AiCaseImpact from "../../../src/renderer/src/components/ai/AiCaseImpact.vue";
import AiCaseReview from "../../../src/renderer/src/components/ai/AiCaseReview.vue";
import { createAiStore } from "../../../src/renderer/src/stores/ai.js";
import { scriptKey } from "../../../src/renderer/src/ai/adoption.js";
import { seedAiBusinessFixture } from "../fixtures/aiBusiness.js";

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

it("KEEP-9 follows the Core request order and drops declined scripts from adoption effects", async () => {
  const ui = createI18nInstance();
  ui.setLocale("zh-CN");
  const op = (id: string, content: string) => ({ id, content, type: "script" as const });
  const pre = op("p1", "pm.variables.set('beforeKept', pm.environment.get('input'))");
  const post = op("p4", "pm.variables.set('afterKept', pm.response.code)");
  const original = {
    preOperations: [pre, op("p2", "pm.variables.set('skipped', 'private-value')")],
    postOperations: [op("p3", "pm.variables.set('rejected', 'private-value')"), post],
    assertions: [{ id: "check", target: "status" as const, op: "eq", expected: "409" }],
  };
  const wrapper = mount(AiCaseImpact, { props: { original, parameters: { order: "3" } },
    global: { plugins: [ui.i18n] } });
  expect(wrapper.get('[data-testid="ai-execution-order"]').text()).toContain(
    "前置脚本 1 → 前置脚本 2 → 发送请求 → 后置脚本 1 → 后置脚本 2 → 断言 × 1");
  await wrapper.setProps({ adopted: { ...original, preOperations: [pre], postOperations: [post] } });
  expect(wrapper.get('[data-testid="ai-adoption-order"]').text()).toContain(
    "前置脚本 1 → 发送请求 → 后置脚本 2 → 断言 × 1");
  expect(wrapper.text()).toMatch(/pm.environment.*pm.response.*beforeKept.*afterKept.*未采集/);
  expect(wrapper.text()).not.toMatch(/skipped|rejected|private-value/);
  await wrapper.setProps({ adopted: { ...original, preOperations: [], postOperations: [] } });
  expect(wrapper.get('[data-testid="ai-adoption-order"]').text()).toContain("发送请求 → 断言 × 1");
  expect(wrapper.text()).not.toMatch(/beforeKept|afterKept|pm.environment|pm.response/);
  expect(wrapper.text()).toContain("无新增脚本");
});

it.each(["denied", "unavailable", "revoked", "allowed"] as const)(
  "KEEP-4 checks script.edit again before application and keeps non-script choices (%s)",
  async mode => {
    const { api, editor, workspace } = await seedAiBusinessFixture();
    const ai = createAiStore({
      api, editor, getContext: () => ({ root: workspace.root, readOnly: false }),
      getSource: () => ({ kind: "online", context: { serverId: "https://review.example.test/api/v1", ownerId: "7",
        scope: { workspaceId: "11", groupId: "22", projectId: "33" } } }),
    });
    const start = api.aiStart;
    api.aiStart = async input => {
      const result = await start(input);
      if (result.purpose === "case-suggestion") {
        const row = result.cases[0]!;
        row.parameters = { product: "sample" };
        row.preOperations = [{ id: "pre-1", type: "script", content: "pm.variables.set('trial', 'one')" }];
      }
      return result;
    };
    let reads = 0;
    api.onlineCollaboration = async input => {
      reads++;
      if (input.operation !== "access" || mode === "unavailable") throw new Error("unavailable");
      const granted = mode === "allowed" || (mode === "revoked" && reads === 1);
      return { stage: "access", access: { accountEnabled: true, member: true,
        capabilities: granted ? ["script.edit"] : [] } } as Awaited<ReturnType<typeof api.onlineCollaboration>>;
    };
    await ai.init();
    await ai.fetchSuggestions();
    await ai.confirmAssistance();
    const candidate = ai.suggestions![0]!;
    const initial = editor.api!.cases.length;
    ai.toggleSelect(candidate.id);
    expect(ai.scriptsAllowed).toBe(mode === "allowed" || mode === "revoked");
    expect(ai.selectedDraft(candidate).preOperations).toHaveLength(0);
    if (ai.scriptsAllowed) {
      const key = scriptKey(candidate, "preOperations", 0);
      ai.includedScripts = [key];
      expect(ai.selectedDraft(candidate).preOperations).toHaveLength(0);
      ai.reviewedScripts = [key];
      expect(ai.selectedDraft(candidate).preOperations).toHaveLength(1);
    }
    if (mode === "revoked") {
      expect(await ai.adoptReviewed()).toBe(0);
      expect(editor.api!.cases).toHaveLength(initial);
      expect(ai.scriptsAllowed).toBe(false);
      expect(ai.includedScripts).toEqual([]);
    }
    const ui = createI18nInstance();
    ui.setLocale("zh-CN");
    const wrapper = mount(AiCaseReview, { props: { ai, checking: true }, global: { plugins: [ui.i18n] } });
    const notices = wrapper.findAll('[data-testid="ai-case-script-unavailable"]');
    expect(notices).toHaveLength(mode === "allowed" ? 0 : 1);
    if (mode !== "allowed") expect(notices[0]!.text()).toContain("仅可采用参数和断言");
    wrapper.unmount();
    expect(await ai.adoptReviewed()).toBe(1);
    expect(reads).toBe(mode === "revoked" || mode === "allowed" ? 2 : 1);
    expect(editor.api!.cases.at(-1)).toMatchObject({
      parameters: { product: "sample" }, assertions: candidate.assertions,
      preOperations: mode === "allowed" ? candidate.preOperations : [], postOperations: [],
    });
  },
);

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
