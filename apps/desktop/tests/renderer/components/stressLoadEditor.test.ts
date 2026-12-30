// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import type { StressPlan, StressTarget } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import StressPlanConfig from "../../../src/renderer/src/components/StressPlanConfig.vue";

enableAutoUnmount(afterEach);
const workflow: StressTarget = { kind: "workflow", workflowId: "order" };
const single: StressTarget = { kind: "case", collectionId: "c", apiId: "a", caseId: "b" };

function form(initial: Partial<StressPlan> = {}, options: { online?: boolean; newPlan?: boolean; vuLimit?: number } = {}) {
  const plan = reactive(StressPlanSchema.parse({ formatVersion: 1, target: workflow,
    load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 }, ...initial }));
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressPlanConfig, { attachTo: document.body, global: { plugins: [i18n] },
    props: { plan, workflows: [{ id: "order", name: "Order" }], envs: [], disabled: false,
      targets: [{ label: "Order", target: workflow }, { label: "Login", target: single }], ...options } });
  const control = (id: string) => view.get<HTMLInputElement>('[data-testid="stress-' + id + '"]');
  return { view, plan, i18n, control, latest: (event: string) => view.emitted(event)?.at(-1)?.[0] };
}

describe("stress plan editor", () => {
  it.each([false, true])("keeps focus and units on clear and retype (online %s)", async online => {
    const { view, plan, latest } = form({}, { online });
    const field = view.findAll<HTMLInputElement>(".basic-load input")[1]!;
    field.element.focus();
    await field.setValue("");
    expect(document.activeElement).toBe(field.element);
    expect(field.element.labels![0]!.textContent).toContain("迭代上限");
    expect(view.get('[role="alert"]').text()).toContain("正整数");
    expect(latest("valid")).toBe(false);
    expect(latest("editing-invalid")).toBe(true);
    await field.trigger("blur");
    await field.setValue("10");
    expect(plan.termination).toEqual({ maxIterations: 10 });
    expect(latest("valid")).toBe(true);
    expect(latest("editing-invalid")).toBe(false);
  });

  it("retains both limits through clearing a duration and explicit mode changes", async () => {
    const { control, plan, latest } = form({ termination: { durationMs: 250, maxIterations: 12 } });
    expect(control("end-mode").element.value).toBe("either");
    expect(control("duration").element.value).toBe("0.25");
    expect(control("iterations").element.value).toBe("12");
    await control("duration").setValue("");
    expect(latest("valid")).toBe(false);
    expect(plan.termination).toEqual({ durationMs: 250, maxIterations: 12 });
    await control("duration").setValue("0.125");
    await control("end-mode").setValue("count");
    expect(plan.termination).toEqual({ maxIterations: 12 });
    await control("end-mode").setValue("either");
    expect(plan.termination).toEqual({ durationMs: 125, maxIterations: 12 });
  });

  it("requires a choice about the inherited default and shows capped arrivals even when collapsed", async () => {
    const { control, plan, latest, i18n } = form({}, { newPlan: true });
    await control("load-kind").setValue("constant-arrival");
    await control("arrival-rate").setValue("2");
    expect(plan.termination).toEqual({ maxIterations: 10, durationMs: 10000 });
    expect(latest("valid")).toBe(false);
    expect(control("keep-limit").text()).toContain("默认");
    await control("keep-limit").trigger("click");
    expect(latest("valid")).toBe(true);
    if (control("plan-advanced").attributes("aria-expanded") === "true") await control("plan-advanced").trigger("click");
    const summary = control("load-summary");
    expect(summary.isVisible()).toBe(true);
    for (const text of ["2 次/秒", "10 秒", "20 次到达机会", "上限 10 次", "4.75 秒"]) expect(summary.text()).toContain(text);
    await control("end-mode").setValue("duration");
    expect(plan.termination).toEqual({ durationMs: 10000 });
    expect(summary.text()).not.toContain("上限 10 次");
    i18n.global.locale.value = "en";
    await nextTick();
    expect(summary.text()).toContain("20 arrival opportunities");
  });

  it("preserves an explicit cap, duration and original load when switching and cancelling", async () => {
    const { plan, control } = form({ termination: { durationMs: 3500, maxIterations: 10 } });
    await control("load-kind").setValue("stages");
    expect(plan.load).toMatchObject({ kind: "stages", stages: [{ durationMs: 3500 }] });
    expect(control("keep-limit").text()).not.toContain("默认");
    await control("cancel-switch").trigger("click");
    expect(plan.load).toEqual({ kind: "constant-vus", vus: 1 });
    expect(plan.termination).toEqual({ durationMs: 3500, maxIterations: 10 });
  });

  it("accepts a pasted fraction of a second without rounding away the duration limit", async () => {
    const { control, plan, latest } = form({ termination: { durationMs: 500 } });
    await control("duration").setValue("0.0005");
    expect(latest("valid")).toBe(false);
    expect(plan.termination).toEqual({ durationMs: 500 });
    await control("duration").setValue(".125");
    expect(plan.termination).toEqual({ durationMs: 125 });
    expect(latest("valid")).toBe(true);
  });

  it("previews a change of stage units and restores the original stages on cancellation", async () => {
    const { control, plan, latest, view } = form({ load: { kind: "stages", executor: "vus", startTarget: 1,
      stages: [{ id: "steady", durationMs: 10000, target: 1 }] } });
    await view.get(".load-groups select").setValue("arrival");
    expect(latest("valid")).toBe(false);
    expect(control("load-summary").text()).toContain("10 次到达机会");
    await view.get('[data-testid="stress-stage"] input').setValue("preview");
    await control("cancel-switch").trigger("click");
    expect(plan.load).toMatchObject({ executor: "vus", stages: [{ id: "steady" }] });
    expect(latest("valid")).toBe(true);
  });

  it("shows stages beyond the cap and separates VU setup from iterations", () => {
    const { control } = form({ load: { kind: "stages", executor: "arrival", startTarget: 100,
      stages: [{ id: "rush", durationMs: 1000, target: 100 }, { id: "tail", durationMs: 1000, target: 100 }] },
      maxVus: 3, lifecycle: { vuSetup: { workflowId: "order" } } });
    const summary = control("load-summary").text();
    expect(summary).toContain("200 次到达机会");
    expect(summary).toContain("未覆盖");
    expect(summary).toContain("tail");
    expect(summary).toContain("VU 准备 3 次");
  });

  it("warns about empty ramp and appends a steady phase at the actual final target", async () => {
    const { control, plan } = form({ load: { kind: "stages", executor: "vus", startTarget: 0,
      stages: [{ id: "ramp", durationMs: 1000, target: 1 }] } });
    expect(control("load-summary").text()).toContain("无法启动迭代");
    await control("add-steady").trigger("click");
    expect(plan.load).toMatchObject({ stages: [{ id: "ramp" }, { target: 1, durationMs: 10000 }] });
    expect(control("load-summary").text()).not.toContain("无法启动迭代");
  });

  it("links only an untouched new pool, leaving explicitly edited pool and request limits alone", async () => {
    const { control, plan, view, latest } = form({ maxRequestConcurrency: 1 }, { newPlan: true });
    await view.get(".basic-load input").setValue("10");
    expect(plan.maxVus).toBe(10);
    expect(plan.maxRequestConcurrency).toBe(1);
    expect(control("plan-advanced").attributes("aria-expanded")).toBe("false");
    await control("pool").setValue("3");
    await control("vus").setValue("6");
    expect(plan.maxVus).toBe(3);
    expect(latest("valid")).toBe(false);
    expect(control("pool-error").text()).toContain("3 VU");
    await control("adjust-pool").trigger("click");
    expect(plan.maxVus).toBe(6);
    expect(latest("valid")).toBe(true);
  });

  it("does not raise saved defaults or silently exceed the execution limit", async () => {
    const { view, control, plan } = form({}, { vuLimit: 4 });
    await view.get(".basic-load input").setValue("10");
    expect(plan.maxVus).toBe(1);
    expect(view.text()).not.toContain("exceeds maxVus");
    expect(control("pool-error").text()).toContain("4 VU");
    expect(view.find('[data-testid="stress-adjust-pool"]').exists()).toBe(false);
  });

  it("converts both thresholds to percentages and reports out-of-range input locally", async () => {
    const { plan, control, latest, view } = form({ thresholds: { maxErrorRate: 0.02, maxAssertionFailureRate: 0.15 } });
    await control("plan-advanced").trigger("click");
    expect(control("maxErrorRate").element.value).toBe("2");
    expect(control("maxAssertionFailureRate").element.value).toBe("15");
    expect(control("maxErrorRate").element.labels![0]!.textContent).toContain("%");
    await control("maxErrorRate").setValue("101");
    expect(latest("valid")).toBe(false);
    expect(view.text()).toContain("100%");
    await control("maxErrorRate").setValue("1.5");
    expect(plan.thresholds).toEqual({ maxErrorRate: 0.015, maxAssertionFailureRate: 0.15 });
  });

  it("keeps incomplete and duplicate inputs out of the plan and blocks silent target changes", async () => {
    const { view, control, latest, plan } = form({}, { online: true });
    await control("add-input").trigger("click");
    const fields = view.findAll(".input-row input");
    await fields[1]!.setValue("alpha");
    await fields[0]!.setValue("user");
    expect(latest("editing-invalid")).toBe(true);
    expect(plan.target).toEqual(workflow);
    expect(view.get('[data-testid="online-stress-target"]').attributes("disabled")).toBeDefined();
    await fields[1]!.setValue('"alpha"');
    expect(latest("editing-invalid")).toBe(false);
    expect(plan.target).toMatchObject({ inputs: { user: "alpha" } });
    await control("add-input").trigger("click");
    await view.findAll(".input-row input")[2]!.setValue("user");
    expect(latest("editing-invalid")).toBe(true);
    expect(plan.target).toMatchObject({ inputs: { user: "alpha" } });
    await view.findAll(".input-row button")[1]!.trigger("click");
    expect(latest("editing-invalid")).toBe(false);
  });

  it("keeps duplicate output destinations invalid and resets them on plan replacement", async () => {
    const { view, latest, plan } = form({ lifecycle: { setup: { workflowId: "order", outputs: { id: "key" } } } });
    const step = view.get(".lifecycle-step");
    await step.findAll("button").at(-1)!.trigger("click");
    const fields = step.findAll(".input-row input");
    await fields[2]!.setValue("token");
    await fields[3]!.setValue("key");
    expect(latest("editing-invalid")).toBe(true);
    expect(plan.lifecycle!.setup!.outputs).toEqual({ id: "key" });
    await view.setProps({ plan: reactive(StressPlanSchema.parse({ ...plan, lifecycle: undefined })) });
    expect(latest("editing-invalid")).toBe(false);
    expect(latest("valid")).toBe(true);
  });

  it("offers cancellation before losing workflow inputs and undo after switching", async () => {
    const target: StressTarget = { kind: "workflow", workflowId: "order", inputs: { user: "Sam" } };
    const { view, control, latest, plan } = form({ target, dataPolicy: "node-selection" });
    await control("plan-target").setValue("case:c:a:b");
    expect(view.emitted("target")).toBeUndefined();
    expect(view.text()).toContain("user");
    await control("target-cancel").trigger("click");
    expect(control("plan-target").element.value).toBe("workflow:order");
    await control("plan-target").setValue("case:c:a:b");
    await control("target-apply").trigger("click");
    expect(latest("target")).toEqual(single);
    plan.target = single;
    plan.dataPolicy = "vu-round-robin";
    await nextTick();
    await control("target-undo").trigger("click");
    expect(latest("target")).toEqual(target);
  });
});

it.each([false, true])("saves optional stop rules, distinguishes zero from empty and can remove all rules (%s)", async online => {
  const { view, plan, control, latest } = form({}, { online });
  await control("stop-enable").setValue(true);
  expect(plan.stopPolicy).toMatchObject({ windowSeconds: 5, consecutiveWindows: 2, maxFailureRate: .5 });
  await control("stop-maxFailureRate").setValue("0");
  expect(plan.stopPolicy?.maxFailureRate).toBe(0);
  await control("stop-maxFailureRate").setValue("");
  expect(latest("editing-invalid")).toBe(true);
  await control("stop-maxFailureRate").setValue("7.5");
  expect(plan.stopPolicy?.maxFailureRate).toBe(.075);
  expect(latest("editing-invalid")).toBe(false);
  expect(control("load-summary").text()).toContain("自动停发");
  expect(control("load-summary").text()).toContain("至少 40 次");
  await control("enable-maxCpuPercent").setValue(true);
  await control("enable-maxFailureRate").setValue(false);
  expect(control("load-summary").text()).not.toContain("至少 40 次");
  await control("stop-enable").setValue(false);
  expect(plan.stopPolicy).toBeUndefined();
  view.unmount();
});

it("warns when even CPU protection cannot observe enough full windows", async () => {
  const { control } = form({ termination: { durationMs: 10000 } });
  await control("stop-enable").setValue(true);
  expect(control("load-summary").text()).toContain("超过 10 秒");
  await control("duration").setValue("11");
  expect(control("load-summary").text()).not.toContain("超过 10 秒");
});
