// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { DebugHistoryRecordSchema } from "@apitern/core/schema";
import { debugHistory } from "../../../../../packages/core/tests/collaboration/fixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { useDebugStore } from "../../../src/renderer/src/stores/debug.js";
import { useDebugHistoryStore } from "../../../src/renderer/src/stores/debugHistory.js";
import { debugVerdict } from "../../../src/renderer/src/execution/debugVerdict.js";
import DebugHistory from "../../../src/renderer/src/components/DebugHistory.vue";
import ResponseViewer from "../../../src/renderer/src/components/ResponseViewer.vue";
import { debugFailureText } from "../../../src/renderer/src/contractAssertionText.js";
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

it("F05 失效协议仍从调试历史和响应查看原版本和操作，不展示参数或摘要", async () => {
  const { history, detail, setLocale } = await showHistory();
  const record = recordWithAssertions();
  const { result } = record;
  const enterprise = { id: "orders.rpc", version: "1.2.3", digest: "e".repeat(64), operation: "reserve",
    parameters: { channel: "PRIVATE_FIELD" } };
  const refusal = "企业协议未安装、版本不符或未经授权，不能发送";
  Object.assign(result.outcomes[0]!, { passed: false, failureKind: "config", error: refusal, assertions: [] });
  delete result.outcomes[0]!.evidence;
  result.exchangeTotal = 0;
  result.omittedExchangeCount = 0;
  result.replay.requestTemplate = { protocol: "http", method: "POST", path: "/orders", baseUrl: "https://example.test",
    headers: [], cookies: [], pathParams: [], query: [], body: { kind: "none" }, auth: { kind: "none" }, enterprise };
  Object.assign(history, { selected: { record, diagnostics: [] } });
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const viewer = mount(ResponseViewer, { props: { result }, global: { plugins: [i18n] } });
  await flushPromises();
  for (const text of [detail(), viewer.text()]) {
    expect(text).toContain("企业协议");
    expect(text).toContain("orders.rpc");
    expect(text).toContain("1.2.3");
    expect(text).toContain("reserve");
    expect(text).toContain(refusal);
  }
  expect(document.querySelector('[data-testid="debug-history-exchange"]')).toBeNull();
  const heading = () => document.querySelector('[data-testid="debug-history-detail"] [data-testid="recorded-protocol"]')!.textContent!;
  expect(heading()).not.toMatch(/PRIVATE_FIELD|eeeeeeee/);
  setLocale("en");
  i18n.global.locale.value = "en";
  await flushPromises();
  expect(heading()).toContain("Enterprise protocol");
  expect(detail()).toContain("The request was not sent");
  expect(viewer.text()).toContain("The request was not sent");
  expect(debugFailureText("企业协议参数无效或缺失 field-name", "en")).toContain("required protocol parameter");
  Object.assign(history, { selected: { record: recordWithAssertions(), diagnostics: [] } });
  await flushPromises();
  expect(detail()).not.toContain("orders.rpc");
});

it("本地、在线响应和历史使用同一条可读的请求头失败提示，保留原始记录", async () => {
  const { history, detail, setLocale } = await showHistory();
  const record = recordWithAssertions();
  const { result } = record;
  const raw = "请求失败（unknown）: invalid X-QA-Header header";
  const outcome = result.outcomes[0]!;
  Object.assign(outcome, { passed: false, failureKind: "transport", error: raw, assertions: [] });
  delete outcome.evidence;
  result.failureKind = "transport";
  result.exchanges = [];
  result.exchangeTotal = 0;
  Object.assign(history, { selected: { record, diagnostics: [] } });
  const execution = createOnlineExecutionStore({ onlineExecution: async () => [] });
  const runId = crypto.randomUUID();
  execution.resultSelection = { kind: "local", runId };
  execution.report = { executionId: runId, verdict: "failed", executionFact: "started", output: { kind: "debug", result } };
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const viewer = mount(ResponseViewer, { props: { result }, global: { plugins: [i18n] } });
  const panel = mount(OnlineExecutionPanel, { props: { execution, reportOnly: true }, global: { plugins: [i18n] } });
  expect(panel.get(".record-failure").text()).toContain("请求头 X-QA-Header");
  await panel.get('[data-testid="record-open-report"]').trigger("click");
  await flushPromises();
  const surfaces = () => [viewer.get('[data-testid="response-terminal-error"]').text(), detail(), panel.get('[data-testid="online-execution-report"]').text()];
  for (const text of surfaces()) {
    expect(text).toContain("请求头 X-QA-Header");
    expect(text).toContain("不支持的字符");
    expect(text).not.toMatch(/unknown|invalid X-QA-Header/);
  }
  setLocale("en");
  i18n.global.locale.value = "en";
  await flushPromises();
  for (const text of surfaces()) expect(text).toContain("request header X-QA-Header");
  expect(outcome.error).toBe(raw);
  Object.assign(history, { selected: { record: { ...record, result: { ...result, error: "Request failed" } }, diagnostics: [] } });
  await flushPromises();
  expect(detail()).toContain("request header X-QA-Header");
  await viewer.setProps({ result: { ...result, error: "Request failed" } });
  expect(viewer.get('[data-testid="response-terminal-error"]').text()).toContain("request header X-QA-Header");
});

it.each(["zh-CN", "en"])("请求头诊断不回显凭据名称、值、异常或超长输入（%s）", locale => {
  for (const detail of ["Authorization", "X-Api-Key", "X-QA: sample-private", "X\r\nprivate", "private".repeat(64)]) {
    const label = debugFailureText("请求失败（unknown）：invalid " + detail + " header", locale);
    expect(label).toContain(locale === "en" ? "request header" : "请求头");
    expect(label).not.toMatch(/unknown|private|Authorization|X-Api-Key|[\r\n]/);
  }
  expect(debugFailureText("invalid header key", locale)).not.toBe("invalid header key");
  expect(debugFailureText("invalid X-QA header: private", locale)).not.toContain("private");
  expect(debugFailureText("user invalid X-QA header", locale)).toBe("user invalid X-QA header");
});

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
