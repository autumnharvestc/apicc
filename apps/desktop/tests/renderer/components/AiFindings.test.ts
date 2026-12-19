// @vitest-environment jsdom
import { expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import type { AiEvidence } from "@apicc/core";
import { fixtureBusinessResult } from "../fixtures/aiBusiness.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import AiReportAnalysis from "../../../src/renderer/src/components/ai/AiReportAnalysis.vue";

const fact = (kind: string, value: unknown): AiEvidence => ({ purpose: "report-analysis", id: crypto.randomUUID(), kind, location: kind, value, state: "collected" });
function mountReport(evidence: AiEvidence[], attachTo?: HTMLElement) {
  const fixture = fixtureBusinessResult("report-analysis");
  if (fixture.purpose !== "report-analysis") throw Error("fixture");
  const ui = createI18nInstance(); ui.setLocale("zh-CN");
  return mount(AiReportAnalysis, { attachTo, props: { result: { ...fixture, evidence,
    analysis: { ...fixture.analysis, observedFacts: evidence } }, canLocate: () => true }, global: { plugins: [ui.i18n] } });
}
it("A12 focuses the report and uses captured exchange order separately from the citation index", async () => {
  const exchange = { ...fact("debug-exchange", { order: 11 }), location: "exchanges[0]" };
  const wrapper = mountReport([fact("logical-summary", { failed: 0, total: 1 }), exchange], document.body);
  try {
    expect.soft(wrapper.get(".ai-evidence-list").text()).toMatch(/HTTP 交换 #11/);
    expect.soft(wrapper.get(".ai-evidence-list").text()).not.toContain("HTTP 交换 #2");
    expect(document.activeElement === wrapper.get('[data-testid="ai-report-analysis"]').element).toBe(true);
  } finally { wrapper.unmount(); }
});
it("A12 prioritizes failed assertions and scope before model prose and navigates via the verified fact", async () => {
  const fail = fact("case-outcome", { apiName: "订单", caseName: "创建", passed: false, assertions: [{ pass: false, message: "201 required" }] });
  const wrapper = mountReport([fact("logical-summary", { failed: 1, total: 2 }), fail, fact("request-summary", { requestStarted: 5 })]);
  const panel = wrapper.get('[data-testid="ai-findings"]');
  expect(panel.text()).toMatch(/订单.*创建.*201 required/);
  expect(panel.text()).toMatch(/1.*2.*5/);
  expect(panel.text()).not.toContain(fail.id);
  await panel.get("button").trigger("click");
  expect(wrapper.emitted("locate")?.[0]).toEqual([fail.id]);
});
it("A14 distinguishes workflow branch, attempt and missing extraction or propagation evidence", () => {
  const wrapper = mountReport([fact("trace-event", { type: "retry", branchId: "yes", attempt: 3, state: "failed", message: "value missing" })]);
  const text = wrapper.get('[data-testid="ai-findings"]').text();
  expect(text).toMatch(/分支.*yes.*尝试.*3/);
  expect(text).toMatch(/提取.*下游/);
});
it("A14 does not infer trends without a comparable baseline, reports the observed interval", () => {
  const wrapper = mountReport([fact("stress-timeline", { buckets: [{ startOffsetMs: 250, endOffsetMs: 1750 }] }),
    fact("stress-load", { maxRequestConcurrency: 12, effectiveMaxRps: 8 })]);
  const text = wrapper.get('[data-testid="ai-findings"]').text();
  expect(text).toMatch(/250.*1750.*ms/);
  expect(text).toMatch(/并发.*12.*限速.*8/);
  expect(text).toMatch(/基线.*趋势/);
});
