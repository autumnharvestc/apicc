// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { DebugHistoryRecordSchema } from "@apicc/core/schema";
import { debugHistory } from "../../../../../packages/core/tests/collaboration/fixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useDebugStore } from "../../../src/renderer/src/stores/debug.js";
import { useDebugHistoryStore } from "../../../src/renderer/src/stores/debugHistory.js";
import { debugVerdict } from "../../../src/renderer/src/execution/debugVerdict.js";
import DebugHistory from "../../../src/renderer/src/components/DebugHistory.vue";
import OnlineExecutionPanel from "../../../src/renderer/src/components/online/OnlineExecutionPanel.vue";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", { configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
});
enableAutoUnmount(afterEach);

const preview = (text: string) => ({ text, truncated: false });
function recordWithAssertions() {
  const record = debugHistory();
  record.result.outcomes[0]!.evidence!.assertions = [
    ["RESPONSE_STATUS", "HTTP 418 expected 200"],
    ["SCHEMA_RESPONSE", "Ambiguous response 400"],
    ["SCHEMA_UNSUPPORTED", "$: unable to evaluate not"],
  ].map(([code, message], i) => ({
    id: preview("assertion-" + i), op: preview("schema"), selector: preview("{}"),
    code: preview(code!), message: preview(message!), pass: false,
  }));
  return DebugHistoryRecordSchema.options[1].parse(record);
}

async function showHistory() {
  const api = createMemoryApi();
  const editor = useEditorStore(api, () => ({ root: "memory-root", readOnly: false }));
  const debug = useDebugStore(api, editor);
  const history = useDebugHistoryStore(api);
  const { i18n, setLocale } = createI18nInstance();
  setLocale("zh-CN");
  Object.assign(history, { selected: { record: recordWithAssertions(), diagnostics: [] } });
  mount(DebugHistory, { props: { api, open: true, history, editor, debug }, global: { plugins: [i18n] } });
  await flushPromises();
  return { history, setLocale, detail: () => document.querySelector('[data-testid="debug-history-detail"]')!.textContent! };
}

it("shows the saved assertion verdicts even if exchange details are unavailable", async () => {
  const { detail, setLocale } = await showHistory();
  expect(detail()).toContain("HTTP 418，预期 200");
  expect(detail()).toContain("失败");
  expect(detail().match(/无法判断/g)).toHaveLength(2);
  expect(detail()).toContain("无法唯一确定响应状态");
  expect(detail()).toContain("无法验证 not");
  expect(detail()).not.toContain("SCHEMA_UNSUPPORTED");
  setLocale("en");
  await flushPromises();
  expect(detail()).toContain("Inconclusive");
  expect(detail()).toContain("HTTP 418 expected 200");
  expect(detail()).toContain("unable to evaluate not");
});

it("replaces stale assertion details with a safe credential explanation before an exchange exists", async () => {
  const { history, detail, setLocale } = await showHistory();
  const record = recordWithAssertions();
  record.result.outcomes = [];
  Object.assign(history, { items: [{ historyId: record.historyId, createdAt: "2026-12-18T17:00:00Z", sourceKind: "unavailable",
    collectionName: "[REDACTED]", mode: "case", total: 0, passed: 0, result: "failed" }] });
  record.result.errorName = "CredentialError";
  record.result.error = "credential-unavailable";
  record.result.failureKind = "config";
  Object.assign(history, { selected: { record, diagnostics: [] } });
  await flushPromises();
  expect(detail()).toContain("凭据不可用，请检查绑定");
  expect(detail()).not.toMatch(/credential-unavailable|CredentialError|无法判断|\[REDACTED\]/);
  expect(detail()).toContain("来源不可用");
  setLocale("en");
  await flushPromises();
  expect(detail()).toContain("Credential unavailable. Check its binding.");
});

it("opens the selected online report with the historical response reasons and clears them when switching records", async () => {
  const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
  const runId = crypto.randomUUID();
  const { result } = recordWithAssertions();
  execution.resultSelection = { kind: "local", runId };
  execution.report = { executionId: runId, verdict: "failed", executionFact: "started", output: { kind: "debug", result } };
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const panel = mount(OnlineExecutionPanel, { props: { execution, reportOnly: true }, global: { plugins: [i18n] } });
  await panel.get('[data-testid="record-open-report"]').trigger("click");
  await flushPromises();
  const report = panel.get('[data-testid="online-execution-report"]');
  expect(report.text()).toContain("HTTP 418，预期 200");
  expect(report.text()).toContain("无法判断");
  expect(report.text()).toContain("无法唯一确定响应状态");
  expect(report.text()).toContain("无法验证 not");
  execution.resultSelection = { kind: "local", runId: crypto.randomUUID() };
  await flushPromises();
  expect(panel.text()).not.toContain("无法验证 not");
});

it("shows an ambiguous response only once in the open report and keeps HTTP mismatches visible", async () => {
  const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
  const runId = crypto.randomUUID();
  const { result } = recordWithAssertions();
  const outcome = result.outcomes[0]!;
  outcome.evidence!.assertions = [outcome.evidence!.assertions![1]!];
  Object.assign(outcome, { assertions: [{ pass: false, message: "JSON 断言配置无效" }],
    passed: false, failureKind: "config", error: "声明式断言配置无效" });
  result.failureKind = "config";
  execution.resultSelection = { kind: "local", runId };
  execution.report = { executionId: runId, verdict: "failed", executionFact: "started", output: { kind: "debug", result } };
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const panel = mount(OnlineExecutionPanel, { props: { execution, reportOnly: true }, global: { plugins: [i18n] } });
  await panel.get('[data-testid="record-open-report"]').trigger("click");
  await flushPromises();
  const report = panel.get('[data-testid="online-execution-report"]');
  expect(report.text().match(/无法唯一确定响应状态/g)).toHaveLength(1);
  expect(report.text()).toContain("无法判断");
  expect(report.text()).not.toContain("配置无效");
});

it.each([0, 1])("keeps records without outcomes readable when the summary has %d failures", async failed => {
  const { history, detail } = await showHistory();
  const record = recordWithAssertions();
  const result = record.result;
  Reflect.deleteProperty(result, "outcomes");
  result.run.failed = failed;
  result.run.passed = 1 - failed;
  Object.assign(history, { selected: { record, diagnostics: [] } });
  expect(debugVerdict(result)).toBe(failed ? "failed" : "incomplete");
  await flushPromises();
  expect(detail()).not.toContain("无法判断");

  const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
  const runId = crypto.randomUUID();
  execution.resultSelection = { kind: "local", runId };
  execution.report = { executionId: runId, verdict: failed ? "failed" : "passed", executionFact: "started", output: { kind: "debug", result } };
  const { i18n } = createI18nInstance();
  const panel = mount(OnlineExecutionPanel, { props: { execution, reportOnly: true }, global: { plugins: [i18n] } });
  await panel.get('[data-testid="record-open-report"]').trigger("click");
  await flushPromises();
  expect(panel.get('[data-testid="online-execution-report"]').find('[data-testid="history-assertions"]').exists()).toBe(false);
});
