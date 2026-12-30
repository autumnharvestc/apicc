// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import { StressPlanSchema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { projectedPeak, type Schedule } from "../../../src/renderer/src/execution/scenarioLoad.js";
import { stressV2Report } from "../../helpers/stressV2.js";
import StressReportView from "../../../src/renderer/src/components/StressReportView.vue";
import StressPlanConfig from "../../../src/renderer/src/components/StressPlanConfig.vue";
import { toStressTrial } from "../../../src/shared/stressTrial.js";

enableAutoUnmount(afterEach);
const targets = [
  { label: "商品", target: { kind: "case" as const, collectionId: "c", apiId: "a", caseId: "b" } },
  { label: "支付并校验", target: { kind: "workflow" as const, workflowId: "pay" } },
  { label: "退款", target: { kind: "case" as const, collectionId: "c", apiId: "d", caseId: "e" } },
];
function editor(online: boolean, size = 2, fresh = false) {
  const plan = reactive(
    StressPlanSchema.parse({
      formatVersion: 1,
      target: targets[0]!.target,
      load: { kind: "constant-vus", vus: 2 },
      maxVus: 2,
      termination: fresh ? { maxIterations: 10 } : { durationMs: 60000 },
    }),
  );
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressPlanConfig, {
    global: { plugins: [i18n] },
    props: {
      plan,
      online,
      newPlan: fresh,
      disabled: false,
      workflows: [{ id: "pay", name: "支付并校验" }],
      envs: [],
      targets: targets.slice(0, size),
    },
  });
  return { view, plan, field: (id: string) => view.get('[data-testid="' + id + '"]') };
}
it.each([false, true])("keeps the single-target affordance and offers a creation route (%s)", async (online) => {
  const { view, field } = editor(online, 1);
  expect(field("stress-scenario-add").attributes("disabled")).toBeDefined();
  await field("stress-scenario-help").trigger("click");
  expect(view.text()).toContain("暂无其他");
  await field("stress-new-workflow").trigger("click");
  expect(view.emitted("create")).toEqual([["workflow"]]);
});
it.each([false, true])(
  "edits a delayed workflow transactionally in the same table as the first case (%s)",
  async (online) => {
    const { view, plan, field } = editor(online);
    await field("stress-mode-independent").trigger("click");
    expect(plan.scenarios?.[0]?.schedule?.maxVus).toBe(2);
    await field("stress-scenario-add").trigger("click");
    await field("scene-delay").setValue(30);
    await field("scene-vus").setValue(3);
    expect(plan.scenarios).toHaveLength(1);
    await field("scene-apply").trigger("click");
    await nextTick();
    const saved = StressPlanSchema.parse(plan);
    expect(saved.scenarios?.[1]).toMatchObject({ target: targets[1]!.target, schedule: { delayMs: 30000, maxVus: 3 } });
    expect(saved.maxVus).toBe(5);
    expect(saved.termination.durationMs).toBe(90000);
    expect(field("stress-timeline").text()).toContain("支付并校验");
    expect(view.emitted("valid")?.at(-1)).toEqual([true]);
    await field("scene-edit-0").trigger("click");
    await field("scene-vus").setValue(50);
    await field("scene-cancel").trigger("click");
    expect(StressPlanSchema.parse(plan)).toEqual(saved);
  },
);
it("limits a trial to the selected scenarios, exactly one iteration per target", () => {
  const scenarios = targets.map((item, i) => ({ target: item.target, name: item.label, weight: i + 1 }));
  const plan = StressPlanSchema.parse({
    formatVersion: 1,
    target: targets[0]!.target,
    scenarios,
    load: { kind: "constant-vus", vus: 5 },
    maxVus: 5,
    termination: { maxIterations: 500 },
  });
  const trial = toStressTrial(plan, [1, 2]);
  expect(trial.target).toEqual(targets[1]!.target);
  expect(trial.termination).toEqual({ maxIterations: 2 });
  expect(trial.scenarios?.map((s) => s.weight)).toEqual([1, 1]);
  expect(toStressTrial(plan, [2]).scenarios).toBeUndefined();
  expect(() => toStressTrial(plan, [])).toThrow();
  expect(() => toStressTrial(plan, [0, 3])).toThrow();
  expect(plan.scenarios).toEqual(scenarios);
});
it("shows actual starts, requests and observed trend for a count-limited lane", async () => {
  const report = stressV2Report();
  report.plan.scenarios = [
    {
      name: "支付",
      weight: 1,
      target: report.target,
      schedule: { load: report.plan.load, delayMs: 0, maxVus: 1, termination: report.plan.termination },
    },
  ];
  report.plan.termination = {};
  report.scenarios = [
    {
      name: "支付",
      started: 1,
      passed: 1,
      failed: 0,
      aborted: 0,
      latency: report.iterationLatency,
      observation: {
        requests: report.requests,
        dropped: 0,
        peakActiveVus: 1,
        actualStartRate: report.rps,
        stopReason: "iteration-budget",
        startOffsetMs: 0,
        endOffsetMs: 1000,
        trend: [{ startOffsetMs: 0, endOffsetMs: 1000, peakActiveVus: 1, started: 1 }],
      },
    },
  ];
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
  const summary = view.get('[data-testid="stress-scene-results"]');
  const evidence = { kind:"stress-plan", state:"collected", id:"p", purpose:"report-analysis", location:"plan", value:report.plan } as const;
  expect(view.vm.evidenceTarget(evidence,0)).toBe(summary.get("tbody button").element);
  expect(view.vm.revealEvidence(evidence,0)).toBe(true);
  expect(view.vm.evidenceTarget({...evidence,value:{scenarios:[{name:"other"}]}},0)).toBeFalsy();
  expect(summary.get("tbody tr").text()).toContain("峰值 1 VU");
  expect(
    summary
      .get("tbody tr")
      .findAll("td")
      .map((cell) => cell.text())
      .slice(3, 7),
  ).toEqual(["1", "1", "0", "0"]);
  expect(summary.find("svg polyline").exists()).toBe(true);
  expect(summary.text()).not.toMatch(/权重|undefined|NaN|stressTrust\./);
});

it("keeps explicit VU capacity when only the scenario name changes", async () => {
  const { plan, field } = editor(false);
  plan.maxVus = 8;
  await field("stress-mode-independent").trigger("click");
  await field("scene-edit-0").trigger("click");
  await field("scene-name").setValue("商品详情");
  await field("scene-apply").trigger("click");
  expect(plan.scenarios?.[0]?.schedule?.maxVus).toBe(8);
  expect(plan.maxVus).toBe(8);
});
it("restores the applied duration instead of an obsolete count draft when returning to weights", async () => {
  const { plan, field, view } = editor(false, 2, true);
  await field("stress-mode-independent").trigger("click");
  await field("scene-edit-0").trigger("click");
  await field("scene-end").setValue("time");
  await field("scene-apply").trigger("click");
  await field("stress-mode-weighted").trigger("click");
  await view.get("dialog footer .primary").trigger("click");
  expect(plan.termination).toEqual({ durationMs: 60000 });
  expect((field("stress-end-mode").element as HTMLSelectElement).value).toBe("duration");
});

it("retains the custom target when its active type is clicked again", async () => {
  const { plan, field, view } = editor(false, 3);
  plan.target = targets[2]!.target;
  await field("stress-mode-independent").trigger("click");
  await field("scene-edit-0").trigger("click");
  await field("scene-name").setValue("退款检查");
  await view.get('.drawer .line .switcher button[aria-pressed="true"]').trigger("click");
  await field("scene-apply").trigger("click");
  expect(plan.target).toEqual(targets[2]!.target);
});
it("does not promote a workflow while its edited input is invalid", async () => {
  const { plan, field, view } = editor(false);
  plan.scenarios = [
    { name: "商品", target: plan.target, weight: 1 },
    { name: "支付", target: { kind: "workflow", workflowId: "pay", inputs: { a: 1 } }, weight: 1 },
  ];
  await nextTick();
  const value = view.get(".weighted details .pair input:nth-child(2)");
  await value.setValue("bad-json");
  expect(field("stress-scenario-remove-0").attributes("disabled")).toBeDefined();
  expect(field("stress-scenario-remove-1").attributes("disabled")).toBeUndefined();
  await value.setValue("2");
  await field("stress-scenario-remove-0").trigger("click");
  expect(plan.target).toMatchObject({ workflowId: "pay", inputs: { a: 2 } });
});
it("rounds VU ramps per lane and treats adjacent launch windows as disjoint", () => {
  const fixed: Schedule = {
    load: { kind: "constant-vus", vus: 10 },
    maxVus: 10,
    delayMs: 0,
    termination: { durationMs: 4000 },
  };
  const ramp: Schedule = {
    load: { kind: "stages", executor: "vus", startTarget: 1, stages: [{ id: "rise", durationMs: 10000, target: 3 }] },
    delayMs: 0,
    termination: {},
    maxVus: 3,
  };
  expect(projectedPeak([ramp, ramp, fixed], false)).toBe(12);
  expect(projectedPeak([fixed, { ...fixed, delayMs: 4000 }], false)).toBe(10);
});

it.each([true, false])(
  "updates the stage chart in a draft, blocks an empty stage and saves its exact timeline (%s)",
  async (online) => {
    const { plan, field, view } = editor(online);
    await field("stress-mode-independent").trigger("click");
    await field("scene-edit-0").trigger("click");
    await field("scene-stages").trigger("click");
    await field("scene-delay").setValue(15);
    await field("scene-initial").setValue(1);
    await field("scene-stage-target-0").setValue(20);
    await field("scene-add-stage").trigger("click");
    await field("scene-stage-time-1").setValue(0);
    expect(field("scene-apply").attributes("disabled")).toBeDefined();
    expect(plan.scenarios?.[0]?.schedule?.load.kind).toBe("constant-vus");
    await field("scene-stage-time-1").setValue(2);
    expect(view.get("dialog svg polyline").attributes("points")).not.toContain("NaN");
    await field("scene-apply").trigger("click");
    const stored = StressPlanSchema.parse(plan);
    expect(stored.scenarios?.[0]?.schedule).toMatchObject({
      delayMs: 15000,
      maxVus: 20,
      load: {
        kind: "stages",
        executor: "vus",
        startTarget: 1,
        stages: [
          { durationMs: 60000, target: 20 },
          { durationMs: 120000, target: 20 },
        ],
      },
    });
    expect(stored.termination).toEqual({ durationMs: 195000 });
    expect(view.find("dialog[open]").exists()).toBe(false);
  },
);

it.each([false,true])("keeps creation reachable even with other available targets (%s)",async online=>{
  const {view,plan,field}=editor(online,3);
  const original=JSON.stringify(plan);
  for(const kind of ["case","workflow"]){
    await field("stress-target-actions").trigger("click");
    const action=document.querySelector<HTMLButtonElement>('[data-testid="stress-target-'+kind+'"]')!;
    expect(action).toBeTruthy();
    action.click();
    await nextTick();
  }
  expect(view.emitted("create")).toEqual([["case"],["workflow"]]);
  expect(JSON.stringify(plan)).toBe(original);
});
