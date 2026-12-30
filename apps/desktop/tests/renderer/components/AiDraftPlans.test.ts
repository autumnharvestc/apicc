// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { StressPlanSchema, WorkflowSchema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { composeWorkflow, estimateIterations, weightedPlan } from "../../../src/renderer/src/ai/draftPlans.js";
import AiDraftPlans from "../../../src/renderer/src/components/ai/AiDraftPlans.vue";

const targets = ["login", "buy", "refund"].map(name => ({ target: { kind: "case" as const, collectionId: "shop", apiId: name, caseId: "base" }, label: name }));
const plan = () => StressPlanSchema.parse({ formatVersion: 1, target: targets[0]!.target, load: { kind: "constant-arrival", rate: 2 },
  maxVus: 5, termination: { durationMs: 15000 }, maxRequestConcurrency: 5 });
it("A15 appends unambiguous request steps as one edit without mutating the prior graph", () => {
  const original = WorkflowSchema.parse({ id: "checkout", executionVersion: 2, name: "order", nodes: [{ id: "start", kind: "noop" }], edges: [] });
  const result = composeWorkflow(original, targets);
  expect(result.nodes.slice(1).map(node => node.kind === "request" && node.apiId)).toEqual(["login","buy","refund"]);
  expect(result.edges.map(edge => edge.from)).toEqual(result.nodes.slice(0,-1).map(node => node.id));
  expect(original.nodes).toHaveLength(1);
  expect(() => composeWorkflow({ ...original, nodes: [...original.nodes, { id: "start2", kind: "noop" }] }, targets)).toThrow();
});
it("A15 apportions planned arrivals, leaves saved state, limits and execution untouched", () => {
  const original = plan();
  const result = weightedPlan(original, targets.map((item,i) => ({ ...item, weight: [70,20,10][i]! })));
  expect(result.scenarios?.map(row => row.weight)).toEqual([70,20,10]);
  expect(estimateIterations(result)).toBe(30);
  expect(original.scenarios).toBeUndefined();
  expect(result.maxVus).toBe(original.maxVus);
  expect(() => weightedPlan(original, targets.map(item => ({ ...item, weight: -1 })))).toThrow();
  expect(estimateIterations({ ...result, load: { kind: "constant-vus", vus: 1 } })).toBeUndefined();
});
it("A15 previews ratios before applying the stress draft and can cancel", async () => {
  const original = plan(), apply = vi.fn();
  const ui = createI18nInstance(); ui.setLocale("zh-CN");
  const wrapper = mount(AiDraftPlans, { props: { targets, plan: original, disabled: false, onStress: apply },
    global: { plugins: [ui.i18n], stubs: { AModal: { template: '<div v-if="open"><slot/><slot name="footer"/></div>', props: ["open"] } } } });
  await wrapper.get('[data-testid="ai-plan-open"]').trigger("click");
  await wrapper.get('[data-testid="ai-plan-target-1"]').setValue(true);
  await flushPromises();
  expect(wrapper.text()).toContain("30");
  expect(wrapper.text()).toContain("未执行");
  await wrapper.get('[data-testid="ai-plan-cancel"]').trigger("click");
  expect(apply).not.toHaveBeenCalled();
  expect(original.scenarios).toBeUndefined();
});
