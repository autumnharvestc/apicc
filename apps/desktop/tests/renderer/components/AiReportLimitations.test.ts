// @vitest-environment jsdom
import { expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { fixtureBusinessResult } from "../fixtures/aiBusiness.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import AiReportAnalysis from "../../../src/renderer/src/components/ai/AiReportAnalysis.vue";

function render(limitations: string[]) {
  const result = fixtureBusinessResult("report-analysis");
  if (result.purpose !== "report-analysis") throw new Error("fixture");
  const locale = createI18nInstance();
  locale.setLocale("zh-CN");
  const view = mount(AiReportAnalysis, { props: { result: {
    ...result,
    evidence: [{ id: "report:e2", kind: "debug-exchange", purpose: "report-analysis", state: "collected", location: "exchanges[0]", value: { order: 11 } }],
    analysis: { ...result.analysis, limitations, observedFacts: [] },
  } }, global: { plugins: [locale.i18n] } });
  return { locale, view, items: () => view.findAll(".ai-limitations li").map(item => item.text()) };
}

it("A12 translates the summary and report limits, preserving exchange order and model notes", async () => {
  const note = "Check: compare the service logs before drawing conclusions.";
  const { locale, view, items } = render([
    "scripts: default-omitted", "dataset-rows: default-omitted", "secrets-attachments-absolute-paths: not-authorized",
    "requestFacts: not-collected", "outcomes[0].evidence.request.body: not-collected",
    "exchanges[0].response.body: default-omitted", "cases[1].evidence: omitted",
    "failureEvidence[0].response.body: collected, truncated", "trace: not-collected",
    "completeness: legacy-not-collected", "private-report-id:e14: not-selected",
    "启发式脱敏不能保证发现所有用户自定义秘密。", note,
  ]);
  try {
    const summary = () => view.get('[data-testid="ai-findings"]').text();
    expect(summary()).toContain("操作脚本 · 默认省略");
    expect(items()).toEqual([
      "操作脚本 · 默认省略", "数据集行 · 默认省略", "秘密、附件与绝对路径 · 未授权读取",
      "真实请求统计 · 未采集", "调试结果 #1 · 请求正文 · 未采集", "HTTP 交换 #11 · 响应正文 · 默认省略",
      "用例行 #2 · 执行证据 · 已省略", "失败证据 #1 · 响应正文 · 已采集，已截断", "运行轨迹 · 未采集",
      "采集完整性 · 旧报告未采集", "证据 #14 · 未选择", "启发式脱敏可能遗漏自定义敏感内容。", note,
    ]);
    locale.setLocale("en");
    await nextTick();
    expect(summary()).toContain("Operation scripts · Omitted by default");
    expect(items()).toContain("HTTP exchange #11 · Response body · Omitted by default");
    expect(items()).toContain("Evidence #14 · Not selected");
    expect(items().join(" ")).not.toMatch(/[\u4e00-\u9fff]|not-collected|default-omitted|private-report-id/);
    expect(items()).toContain(note);
  } finally { view.unmount(); }
});

it("A12 gives unrecognized evidence and reason codes a safe label without hiding prose", async () => {
  const { locale, view, items } = render([
    "futureRows[2].internalHint: not-collected", "cases[4].evidence.futureMeta: future-state",
    "constructor: not-collected", "rate-limit: exceeded", "模型说明：上游服务未提供关联标识。",
  ]);
  try {
    expect(view.get('[data-testid="ai-findings"]').text()).toContain("其他证据 · 未采集");
    expect(items()).toEqual(["其他证据 · 未采集", "其他证据 · 原因未知", "其他证据 · 未采集", "rate-limit: exceeded", "模型说明：上游服务未提供关联标识。"]);
    locale.setLocale("en");
    await nextTick();
    expect(items()).toContain("rate-limit: exceeded");
    expect(items().slice(0, 3)).toEqual(["Other evidence · Not collected", "Other evidence · Unknown reason", "Other evidence · Not collected"]);
  } finally { view.unmount(); }
});
