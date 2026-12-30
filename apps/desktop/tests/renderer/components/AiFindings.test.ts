// @vitest-environment jsdom
import { expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import type { AiEvidence } from "@apitern/core";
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
  const wrapper = mountReport([fact("trace-event", { type: "node-failure", branchId: "yes", attempt: 3, message: "value missing" })]);
  const text = wrapper.get('[data-testid="ai-findings"]').text();
  expect(text).toMatch(/分支.*yes.*尝试.*3/);
  expect(text).toMatch(/提取.*下游/);
});
it("labels summary diagnostics and recovery metadata in the visible evidence", () => {
  const wrapper = mountReport([
    fact("logical-summary", { failed: 1, total: 2, entryDiagnostics: 0 }),
    fact("case-outcome", { passed: false, visitRecovered: true }),
  ]);
  const text = wrapper.get(".ai-fact-list").text();
  expect(text).toContain("非请求诊断");
  expect(text).toContain("节点已恢复");
  expect(text).not.toMatch(/entryDiagnostics|visitRecovered/);
  wrapper.unmount();
});

it("ignores recovered attempts without a trace and still identifies extraction failures outside workflows", () => {
  const wrapper = mountReport([
    fact("logical-summary", { failed: 1, total: 2 }),
    fact("case-outcome", { passed: false, visitRecovered: true, apiName: "已恢复", nodeVisitId: "v1", invocationId: "a" }),
    fact("case-outcome", { passed: false, apiName: "普通用例", failureKind: "extraction",
      failedExtraction: { index: 2, name: "orderId", code: "EXTRACTION_TYPE" } }),
  ]);
  const text = wrapper.get('[data-testid="ai-findings"]').text();
  expect(text).not.toContain("已恢复");
  expect(text).toContain("普通用例");
  expect(wrapper.get('[data-testid="ai-first-extraction"]').text()).toMatch(/#2.*orderId.*值类型不符/);
  expect(text).not.toContain("重试等待");
  wrapper.unmount();
});

it("A14 correlates a failed attempt with its own branch, extraction failure and retry waits", () => {
  const identity = { nodeVisitId: "visit", invocationId: "call", nodeId: "order" };
  const wrapper = mountReport([
    fact("case-outcome", { passed:false, nodeVisitId:"old", invocationId:"old-call", error:"recovered error" }),
    fact("trace-event", { type:"recovered", nodeVisitId:"old", invocationId:"old-call" }),
    fact("trace-event", { type: "attempt-end", state: "failed", nodeVisitId: "other", branchId: "foreign", attempt: 1 }),
    fact("trace-event", { type: "retry-wait", nodeVisitId: "other", attempt: 1 }),
    fact("trace-event", { ...identity, type: "retry-wait", attempt: 1 }),
    fact("trace-event", { ...identity, type: "node-failure", attempt: 2, invocationPath: [{branchId:"checkout"}], failureKind:"extraction", message:"order id missing" }),
    fact("case-outcome", { ...identity, apiName: "订单", passed: false, attempt: 2, failureKind:"extraction", error:"order id missing" }),
  ]);
  const text=wrapper.get('[data-testid="ai-findings"]').text();
  expect(text).toMatch(/checkout.*尝试.*2.*重试.*1/);
  expect(text).not.toContain("foreign");
  expect(text).not.toContain("recovered error");
  expect(text).toContain("提取失败");
  expect(text).toContain("order id missing");
});
it("A14 isolates retries and the failure link when separate workflow calls use the same node", async () => {
  const other = { nodeId: "read", invocationId: "previous", nodeVisitId: "old-visit" };
  const current = { nodeId: "read", invocationId: "current", nodeVisitId: "new-visit" };
  const failed = fact("trace-event", { ...current, type: "node-failure", branchId: "current-branch", attempt: 2 });
  const wrapper = mountReport([
    fact("trace-event", { ...other, type: "retry-wait", attempt: 1 }),
    fact("trace-event", { ...other, type: "retry-wait", attempt: 2 }),
    fact("trace-event", { ...other, type: "node-failure", branchId: "previous-branch", attempt: 3 }),
    fact("trace-event", { ...current, type: "retry-wait", attempt: 1 }),
    failed,
    fact("case-outcome", { ...current, apiName: "查询订单", passed: false, attempt: 2, error: "订单不存在" }),
  ]);
  const panel = wrapper.get('[data-testid="ai-findings"]');
  expect(panel.text()).toMatch(/current-branch.*尝试\s*2.*重试等待记录\s*1/);
  expect(panel.text()).not.toContain("previous-branch");
  const target = panel.findAll("button").find(button => button.text() === "查看失败节点");
  expect(target).toBeDefined();
  await target!.trigger("click");
  expect(wrapper.emitted("locate")).toEqual([[failed.id]]);
});
it("A14 counts skipped branch nodes only in the failed invocation", () => {
  const failure = fact("trace-event", { type: "node-failure", nodeId: "route", invocationId: "current", nodeVisitId: "v1", branchId: "payment" });
  const skipped = (invocationId: string, nodeId: string) => fact("trace-event", {
    type: "node-skipped", state: "skipped", invocationId, nodeId, nodeVisitId: invocationId + "-" + nodeId,
  });
  const other = skipped("other", "refund");
  const panel = mountReport([failure, skipped("current", "refund"), other, skipped("current", "notify")]);
  expect(panel.get('[data-testid="ai-findings"]').text()).toMatch(/同次工作流调用跳过的节点\s*2/);
  const foreignOnly = mountReport([failure, other]);
  expect(foreignOnly.get('[data-testid="ai-findings"]').text()).not.toContain("同次工作流调用跳过的节点");
});
it("A12 links individual observed scenarios, phases and time buckets using their own evidence IDs",async()=>{
  const t=fact("stress-timeline",{buckets:[{startOffsetMs:0,endOffsetMs:120},{startOffsetMs:120,endOffsetMs:250}]});
  const p=fact("stress-phases",[{phase:"measurement",stageId:"rise",startOffsetMs:0,endOffsetMs:250}]);
  const s=fact("stress-plan",{scenarios:[{name:"checkout",weight:60},{name:"browse",weight:40}]});
  const wrapper=mountReport([s,p,t]);
  for(const id of ["scenario-1","phase-0","bucket-1"])await wrapper.get('[data-testid="ai-locate-'+id+'"]').trigger("click");
  expect(wrapper.emitted("locate")).toEqual([[s.id,1],[p.id,0],[t.id,1]]);
});
it("A14 avoids repeating a generic failure when the selected report contains no more detail", () => {
  const wrapper = mountReport([fact("case-outcome", { apiName: "回显", passed: false, assertions: [{ pass: false, message: "断言失败" }] })]);
  expect(wrapper.get('[data-testid="ai-findings"]').text().match(/断言失败/g)).toHaveLength(1);
});
it("A14 does not infer trends without a comparable baseline, reports the observed interval", () => {
  const wrapper = mountReport([fact("stress-verdict",{status:"passed"}),
    fact("stress-timeline", { buckets: [{ startOffsetMs: 250, endOffsetMs: 1750.023981 }] }),
    fact("stress-load", { maxRequestConcurrency: 12, effectiveMaxRps: 8 })]);
  const text = wrapper.get('[data-testid="ai-findings"]').text();
  expect(text).toMatch(/通过.*250.*1750\.02 ms/);
  expect(text).not.toContain("passed");
  expect(text).toMatch(/并发.*12.*限速.*8/);
  expect(text).toMatch(/基线.*趋势/);
});
