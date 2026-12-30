// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import type { StressTarget } from "@apitern/core";
import { StressPlanSchema, StressReportV2Schema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import StressPlanConfig from "../../../src/renderer/src/components/StressPlanConfig.vue";
import StressReportView from "../../../src/renderer/src/components/StressReportView.vue";
import { stressV2Report } from "../../helpers/stressV2.js";

enableAutoUnmount(afterEach);
const workflow: StressTarget = { kind: "workflow", workflowId: "order" };
const single: StressTarget = { kind: "case", collectionId: "c", apiId: "a", caseId: "b" };

describe("mixed stress plan", () => {
  it.each([false, true])("edits target weights and validates names in both workbenches (online %s)", async online => {
    const plan = reactive(StressPlanSchema.parse({ formatVersion: 1, target: single,
      load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 } }));
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    const view = mount(StressPlanConfig, { global: { plugins: [i18n] }, props: {
      plan, online, disabled: false, workflows: [{ id: "order", name: "Order" }], envs: [],
      targets: [{ label: "Login", target: single }, { label: "Order", target: workflow }] } });
    const field = (id: string) => view.get('[data-testid="stress-scenario-' + id + '"]');
    expect(field("add").text()).toContain("添加场景");
    await field("add").trigger("click");
    await field("weight-0").setValue("3");
    await field("name-0").setValue("Login");
    await field("name-1").setValue("Login");
    expect(view.text()).toContain("不重复的名称");
    expect(view.emitted("valid")?.at(-1)).toEqual([false]);
    await field("name-1").setValue("Order");
    expect(view.text()).toContain("75%");
    expect(view.emitted("valid")?.at(-1)).toEqual([true]);
    expect(StressPlanSchema.parse(plan).scenarios).toEqual([{ name: "Login", weight: 3, target: single }, { name: "Order", weight: 1, target: workflow }]);
    i18n.global.locale.value = "en"; await nextTick();
    expect(field("remove-1").text()).toContain("Remove scenario");
    await field("remove-1").trigger("click");
    expect(plan.scenarios).toBeUndefined();
  });
  it("shows observed shares, missing latency and a single overall verdict", async () => {
    const report = stressV2Report();
    report.plan.scenarios = [{ name: "Order", weight: 1, target: report.target }, { name: "Login", weight: 1, target: single }];
    report.scenarios = [
      { name: "Order", started: 1, passed: 1, failed: 0, aborted: 0, latency: report.latency },
      { name: "Login", started: 0, passed: 0, failed: 0, aborted: 0, latency: { availability: "unavailable", reason: "no-data" } }];
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    const view = mount(StressReportView, { props: { report: StressReportV2Schema.parse(report) }, global: { plugins: [i18n] } });
    const table = view.get('[data-testid="stress-scenario-results"]');
    expect(table.text()).toContain("实际启动占比");
    const rows = table.findAll("tbody tr");
    expect(rows[0]!.text()).toContain("100%"); expect(rows[0]!.text()).toContain("10 ms");
    expect(rows[1]!.text()).toContain("0%"); expect(rows[1]!.text()).toContain("无合格样本");
    i18n.global.locale.value = "en"; await nextTick();
    expect(table.text()).toContain("Actual share of starts");
    expect(view.text()).toContain("2 scenarios");
  });
});
