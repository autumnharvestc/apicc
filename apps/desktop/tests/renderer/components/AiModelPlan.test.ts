// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { SavedStressPlanSchema, StressPlanSchema, WorkflowSchema } from "@apitern/core/schema";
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
  const cancel = vi.fn(async () => {});
  let resume: (() => void) | undefined;
  const ai = { planContext: () => ({ stamp: "test", source: { kind: "local" } }),
    planPreview: prepare, planGenerate: generate, planCancel: cancel, planError: () => "failure",
    openTaskSettings: (_task: string, back: () => void) => { resume = back; }, forgetTaskSettings: () => { resume = undefined; },
  } as unknown as AiStore;
  const wrapper = mount(AiModelPlan, { props: { ai, targets, workflow, disabled: false },
    global: { plugins: [ui.i18n], stubs: { AModal: { template: '<div v-if="open"><slot/><slot name="footer"/></div>', props: ["open"] } } } });
  const get = (id: string) => wrapper.get('[data-testid="ai-model-plan-' + id + '"]');
  async function preview() {
    await get("open").trigger("click");
    await get("instruction").setValue("propose");
    for (const row of wrapper.findAll('[data-testid="ai-model-plan-target"]')) await row.setValue(true);
    await get("preview").trigger("click"); await flushPromises();
  }
  return { wrapper, get, preview, generate, prepare, source, cancel, resume: () => resume!() };
}
it("PLAN requires a confirmed outbound request, verified preview and explicit adoption before editing", async () => {
  const { wrapper, get, preview, generate, prepare } = setup();
  await preview();
  expect(wrapper.text()).toContain("model.example");
  expect(generate).not.toHaveBeenCalled();
  await get("generate").trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain("sequence");
  expect(wrapper.emitted("workflow")).toBeUndefined();
  await get("review").trigger("click");
  expect(wrapper.text()).toContain("确认变更");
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
  await get("review").trigger("click");
  source.definitionRevision = "v2";
  await get("adopt").trigger("click"); await flushPromises();
  expect(wrapper.emitted("workflow")).toBeUndefined();
  expect(wrapper.find("[role=alert]").exists()).toBe(true);
});

it("PLAN keeps the requirement and chosen assets across settings, refreshes the preview and never sends on return", async () => {
  const { wrapper, get, preview, generate, prepare, resume } = setup();
  await preview();
  await wrapper.get('[data-testid="ai-open-settings"]').trigger("click");
  expect(wrapper.find('[data-testid="ai-model-plan-generate"]').exists()).toBe(false);
  resume(); await flushPromises();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(get("generate").attributes("disabled")).toBeUndefined();
  expect(prepare.mock.calls[1]).toEqual(prepare.mock.calls[0]);
  expect(generate).not.toHaveBeenCalled();
  expect(wrapper.emitted("workflow")).toBeUndefined();
});
it("PLAN discards a late model reply after stopping and preserves the original selection", async () => {
  const { wrapper, get, preview, generate, cancel } = setup();
  await preview();
  let resolve!: (answer: Awaited<ReturnType<typeof generate>>) => void;
  generate.mockImplementationOnce(() => new Promise(answer => {resolve = answer;}));
  await get("generate").trigger("click");
  await get("stop").trigger("click");
  expect(cancel).toHaveBeenCalledOnce();
  resolve({bindingId:"binding",plan:{facts,draft}}); await flushPromises();
  expect((get("instruction").element as HTMLTextAreaElement).value).toBe("propose");
  expect(wrapper.findAll('input[data-testid="ai-model-plan-target"]:checked')).toHaveLength(2);
  expect(wrapper.find('[data-testid="ai-model-plan-review"]').exists()).toBe(false);
  expect(wrapper.emitted("workflow")).toBeUndefined();
});
it("PLAN invalidates a prior review when the execution location changes, even after switching back", async () => {
  const { wrapper, get, preview, generate } = setup();
  await preview();await get("generate").trigger("click");await flushPromises();
  await get("review").trigger("click");
  await wrapper.setProps({locationKey:"agent"});
  await wrapper.setProps({locationKey:undefined});
  expect(wrapper.text()).toContain("请重新预览");
  expect((get("review").element as HTMLButtonElement).disabled).toBe(true);
  expect(wrapper.emitted("workflow")).toBeUndefined();
  expect(generate).toHaveBeenCalledOnce();
});

it.each(["local", "online"] as const)("LOAD-10 blocks a real %s execution partition before preview without clearing its fields", async kind => {
  const plan = StressPlanSchema.parse({
    formatVersion: 1, target: targets[0]!.target, load: { kind: "constant-arrival", rate: 1 },
    maxVus: 2, termination: { durationMs: 2000 }, partition: { id: crypto.randomUUID(), count: 2, index: 1 },
  });
  const before = structuredClone(plan);
  // Partitions exist at dispatch only. Neither local storage nor an online
  // project may save them as editable plans just to expose the AI action.
  expect(SavedStressPlanSchema.safeParse({ formatVersion: 1, id: "one", name: "one", updatedAt: 0, plan }).success).toBe(false);
  const prepare = vi.fn(), generate = vi.fn();
  const ai = {planContext: () => ({stamp:"current",source:{kind}}),planPreview:prepare,planGenerate:generate} as unknown as AiStore;
  const ui = createI18nInstance(); ui.setLocale("zh-CN");
  const wrapper = mount(AiModelPlan, { props: { ai, plan, targets, disabled: false,
    project: kind === "local" ? { workspaceId:crypto.randomUUID(),groupId:crypto.randomUUID(),projectId:crypto.randomUUID() } : undefined,
    locationKey: kind }, global:{plugins:[ui.i18n], stubs:{ AModal:true }} });
  const open = wrapper.get('[data-testid="ai-model-plan-open"]');
  expect(open.attributes("disabled")).toBeDefined();
  expect(wrapper.text()).toContain("分区计划");
  await open.trigger("click");
  expect(prepare).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(wrapper.emitted("stress")).toBeUndefined();
  expect(plan).toEqual(before);
  wrapper.unmount();
});
