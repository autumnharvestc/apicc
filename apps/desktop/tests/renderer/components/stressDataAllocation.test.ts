// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import { StressPlanSchema, SavedStressPlanSchema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { toStressTrial } from "../../../src/shared/stressTrial.js";
import StressPlanConfig from "../../../src/renderer/src/components/StressPlanConfig.vue";
import StressDataAllocation from "../../../src/renderer/src/components/StressDataAllocation.vue";

enableAutoUnmount(afterEach);
const target = { kind: "case", collectionId: "c", apiId: "a", caseId: "c1" } as const;
const plan = () => reactive(StressPlanSchema.parse({ formatVersion: 1, target, maxVus: 2, warmupMs: 500,
  load: { kind: "constant-vus", vus: 2 }, termination: { maxIterations: 10 } }));

it("blocks missing case data, preserves allocation through save and trial, and restores the local default", async () => {
  const value = plan();
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const choice = { label: "Signup", target, dataRows: 0 };
  const view = mount(StressPlanConfig, { global: { plugins: [i18n] },
    props: { plan: value, workflows: [], envs: [], disabled: false, targets: [choice] } });
  const selector = view.get<HTMLSelectElement>('[data-testid="stress-plan-allocation"]');
  expect(selector.element.value).toBe("legacy");
  await selector.setValue("global");
  expect(view.get('[role="alert"]').text()).toContain("请先在用例中绑定非空数据集或数据文件");
  expect(view.emitted("valid")?.at(-1)).toEqual([false]);
  await view.setProps({ targets: [{ ...choice, dataRows: 5 }] });
  expect(view.emitted("valid")?.at(-1)).toEqual([true]);
  expect(view.text()).toContain("预热和正式测量共用行号，试跑从头分配");
  const saved = SavedStressPlanSchema.parse({ formatVersion: 1, id: "plan", name: "Plan", updatedAt: 1, plan: value });
  expect(saved.plan.dataAllocation).toEqual({ mode: "global", exhaustion: "stop" });
  expect(toStressTrial(saved.plan)).toMatchObject({ warmupMs: 0, maxVus: 1, termination: { maxIterations: 1 }, dataAllocation: saved.plan.dataAllocation });
  await selector.setValue("legacy");
  expect(value.dataAllocation).toBeUndefined();
  expect(view.find('[data-testid="stress-plan-exhaustion"]').exists()).toBe(false);
});

it("labels row counts separately from assignments in both languages", async () => {
  const value = plan();
  value.dataAllocation = { mode: "per-vu", exhaustion: "cycle" };
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressDataAllocation, { global: { plugins: [i18n] }, props: { plan: value,
    usage: { availableRows: 4, distinctRows: 2, warmupAssignments: 3, measurementAssignments: 10 } } });
  expect(view.text()).toContain("已用 2 / 4 行 · 预热分配 3 次 · 正式分配 10 次");
  i18n.global.locale.value = "en"; await nextTick();
  expect(view.text()).toContain("Fixed row per VU · Cycle rows");
  expect(view.text()).toContain("2 / 4 rows used · 3 warmup assignments · 10 measurement assignments");
});
