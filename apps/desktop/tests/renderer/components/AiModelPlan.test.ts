// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { WorkflowSchema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import AiModelPlan from "../../../src/renderer/src/components/ai/AiModelPlan.vue";
import type { AiStore } from "../../../src/renderer/src/stores/ai.js";

const targets = ["create", "read"].map(label => ({ target: { kind: "case" as const, collectionId: crypto.randomUUID(), apiId: crypto.randomUUID(), caseId: "base" }, label }));
const facts = targets.map(({ label }, i) => ({ ref: "T" + (i + 1), name: label, method: "GET", inputs: [], outputs: [] }));
const draft = { steps: facts.map(({ ref }) => ({ target: ref, source: "", output: "", input: "", when: "always", equals: "",
  certainty: "supported", reason: "sequence", cleanup: false })) };
function setup() {
  const ui = createI18nInstance(); ui.setLocale("zh-CN");
  const workflow = WorkflowSchema.parse({ id: "wf", name: "workflow", executionVersion: 2 });
  const source = { definitionRevision: "v1", projectId: "project", bindingId: "binding" };
  const prepare = vi.fn(async () => ({ previewId: "preview", preview: { bytes: 512, source: { ...source },
    destination: { baseUrl: "https://model.example", modelId: "test" },
    outbound: { mode: "personal", content: JSON.stringify({ kind: "workflow", facts, instruction: "propose" }) } } }));
  const generate = vi.fn(async () => ({ bindingId: "binding", plan: { facts, draft } }));
  const ai = { planContext: () => ({ stamp: "test", source: { kind: "local" } }),
    planPreview: prepare, planGenerate: generate, planCancel: vi.fn(), planError: () => "failure" } as unknown as AiStore;
  const wrapper = mount(AiModelPlan, { props: { ai, targets, workflow, disabled: false },
    global: { plugins: [ui.i18n], stubs: { AModal: { template: '<div v-if="open"><slot/><slot name="footer"/></div>', props: ["open"] } } } });
  const get = (id: string) => wrapper.get('[data-testid="ai-model-plan-' + id + '"]');
  async function preview() {
    await get("open").trigger("click");
    await get("instruction").setValue("propose");
    for (const row of wrapper.findAll('[data-testid="ai-model-plan-target"]')) await row.setValue(true);
    await get("preview").trigger("click"); await flushPromises();
  }
  return { wrapper, get, preview, generate, prepare, source };
}
it("PLAN requires a confirmed outbound request, verified preview and explicit adoption before editing", async () => {
  const { wrapper, get, preview, generate, prepare } = setup();
  await preview();
  expect(wrapper.text()).toContain("model.example");
  expect(generate).not.toHaveBeenCalled();
  await get("generate").trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain("sequence");
  expect(wrapper.emitted("workflow")).toBeUndefined();
  await get("adopt").trigger("click"); await flushPromises();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(wrapper.emitted("workflow")).toHaveLength(1);
});
it("PLAN never writes a cancelled or stale proposal", async () => {
  const { wrapper, get, preview, source, generate } = setup();
  await preview();
  await get("cancel").trigger("click");
  expect(generate).not.toHaveBeenCalled();
  await preview();
  await get("generate").trigger("click"); await flushPromises();
  source.definitionRevision = "v2";
  await get("adopt").trigger("click"); await flushPromises();
  expect(wrapper.emitted("workflow")).toBeUndefined();
  expect(wrapper.find("[role=alert]").exists()).toBe(true);
});
