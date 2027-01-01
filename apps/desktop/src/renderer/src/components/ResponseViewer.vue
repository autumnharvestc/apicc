<script setup lang="ts">
import { debugVerdict } from "../execution/debugVerdict.js";
import { recordTime, useRecordMessages } from "../execution/recordMessages.js";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { focusReportTarget } from "../ai/evidenceNavigation.js";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Input as AInput, Select as ASelect, TabPane as ATabPane, Tabs as ATabs, Table as ATable, Tag as ATag } from "ant-design-vue";
import { recordedAssertions, debugFailureText, debugHeaderFailure } from "../contractAssertionText.js";
import type { DebugResult } from "@apitern/core";
import type { ApiccApi, DebugOutput } from "../../../shared/types.js";
import type { RequestTabDebugState } from "../stores/debug.js";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";
import RecordedProtocol from "./RecordedProtocol.vue";
import ExecutionConsole from "./ExecutionConsole.vue";
import ResponseExampleCapture from "./ResponseExampleCapture.vue";
import type { ExampleTarget } from "./responseExamples.js";
import { evidenceMilliseconds } from "./evidencePresentation.js";
import ActionMenu from "./ActionMenu.vue";
import { CopyOutlined, DownloadOutlined, EllipsisOutlined, InboxOutlined } from "@ant-design/icons-vue";

const props = withDefaults(defineProps<{
  result?: DebugResult | DebugOutput | null;
  sending?: boolean;
  cancelling?: boolean;
  cancelled?: boolean;
  stale?: boolean;
  exampleTarget?: ExampleTarget;
  executionLocation?: string;
  error?: string | null;
  api?: ApiccApi;
  tabState?: RequestTabDebugState | null;
  contractFailuresShown?: boolean;
  expanded?: boolean;
}>(), {
  result: null,
  sending: false,
  error: null,
  expanded: true,
});
const { t, te, locale } = useI18n();
const recordLabel = useRecordMessages();
const zh = computed(() => locale.value.startsWith("zh"));
const viewerRoot = ref<HTMLElement | null>(null);
const searchInput = ref<{ focus(): void }>();
const compactTools = ref(false);
const localTab = ref("body");
const tab = computed({
  get: () => props.tabState?.responsePanel ?? localTab.value,
  set: (value: string) => {
    localTab.value = value;
    if (props.tabState) props.tabState.responsePanel = value;
  },
});
const localFormat = ref<"raw" | "pretty">("pretty");
const format = computed({
  get: () => props.tabState?.responseFormat ?? localFormat.value,
  set: (value: "raw" | "pretty") => { if (props.tabState) props.tabState.responseFormat = value; else localFormat.value = value; },
});
const localSearch = ref("");
const search = computed({
  get: () => props.tabState?.responseSearch ?? localSearch.value,
  set: (value: string) => { if (props.tabState) props.tabState.responseSearch = value; else localSearch.value = value; },
});
const localExchange = ref<number | null>(null);
const exchangeOrder = computed({
  get: () => props.tabState ? props.tabState.responseExchangeOrder : localExchange.value,
  set: (value: number | null) => { if (props.tabState) props.tabState.responseExchangeOrder = value; else localExchange.value = value; },
});
const actionError = ref("");
const isDebugResult = computed(() => Boolean(props.result && "exchanges" in props.result));
const debugResult = computed(() => isDebugResult.value ? props.result as DebugResult : null);
const legacyResult = computed(() => !isDebugResult.value ? props.result as DebugOutput | null : null);
const exchanges = computed(() => debugResult.value?.exchanges ?? []);
const selectedExchange = computed(() => exchanges.value.find((exchange) => exchange.order === exchangeOrder.value) ?? exchanges.value.at(-1) ?? null);
const response = computed(() => selectedExchange.value?.response ?? legacyResult.value?.response ?? null);
const request = computed(() => selectedExchange.value?.request ?? null);
const legacyBodyText = computed(() => legacyResult.value?.response?.bodyText ?? "");
const responseBodyText = computed(() => {
  const body = response.value && "body" in response.value ? response.value.body : null;
  if (!body) return legacyBodyText.value || "—";
  if (body.kind === "text") return body.text || "";
  if (body.kind === "binary") return body.previewHex ? `hex preview\n${body.previewHex}` : t("debugLoop.binaryOmitted");
  return body.omittedReason ? `${t("debugLoop.bodyUnavailable")}: ${body.omittedReason}` : t("debugLoop.bodyUnavailable");
});
const responseContentType = computed(() => response.value && "contentType" in response.value
  ? response.value.contentType ?? ""
  : response.value && "headers" in response.value
    ? (Array.isArray(response.value.headers)
      ? response.value.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? ""
      : String(response.value.headers["content-type"] ?? ""))
    : "");
const displayBodyText = computed(() => {
  if (format.value !== "pretty") return responseBodyText.value;
  try { return JSON.stringify(JSON.parse(responseBodyText.value), null, 2); }
  catch {
    return /(?:application|text)\/(?:[a-z0-9.+-]*\+)?xml\b/i.test(responseContentType.value)
      ? prettyXml(responseBodyText.value) ?? responseBodyText.value
      : responseBodyText.value;
  }
});
const statusTone = computed(() => {
  const value = status.value;
  if (value == null) return "tone-neutral";
  if (value < 300) return "tone-pass";
  if (value < 400) return "tone-info";
  return "tone-fail";
});
const outcomeTone = computed(() => terminalState.value === "passed" ? "tone-pass"
  : terminalState.value === "failed" ? "tone-fail"
    : terminalState.value === "aborted" ? "tone-warn" : "tone-neutral");
const assertionCounts = computed(() => ({
  passed: assertionRows.value.filter((row) => row.pass).length,
  failed: assertionRows.value.filter((row) => !row.pass && !row.unknown).length,
  unknown: assertionRows.value.filter((row) => row.unknown).length,
}));
const requestBodyText = computed(() => {
  const body = request.value?.body;
  if (!body || body.kind === "none") return "—";
  if (body.kind === "text") return body.text;
  if (body.kind === "form") return body.fields.map((field) => `${field.key}=${field.value}`).join("\n");
  if (body.kind === "multipart") return body.entries.map((entry) => entry.kind === "text"
    ? `${entry.name}: ${entry.value}`
    : `${entry.name}: ${entry.effectiveFilename ?? entry.filename ?? t("debugLoop.filePart")} (${entry.contentType}; ${t("debugLoop.localFile")}) · ${fileMetadataText(entry)}`).join("\n");
  if (body.kind === "binary") return `${body.contentType} · ${t("debugLoop.localFile")} · ${fileMetadataText(body)}`;
  if (body.kind === "metadata") return t("debugLoop.bodyUnavailable");
  return JSON.stringify(body, null, 2);
});
const headerRows = computed(() => {
  const headers = response.value && "headers" in response.value ? response.value.headers : null;
  if (Array.isArray(headers)) return headers.map(([name, value]) => ({ name, value }));
  if (headers && typeof headers === "object") return Object.entries(headers).map(([name, value]) => ({ name, value: String(value) }));
  return [];
});
const responseCookies = computed(() => response.value && "cookies" in response.value ? response.value.cookies : []);
const requestCookies = computed(() => request.value?.cookies ?? []);
const requestBodyCounters = computed(() => selectedExchange.value?.response?.requestBody ?? null);
const projectionNotes = computed(() => {
  const notes: string[] = [];
  const body = response.value && "body" in response.value ? response.value.body : null;
  if (body && "truncated" in body && body.truncated) notes.push(t("debugLoop.responseTruncated"));
  if (body?.kind === "binary" && body.omittedReason) notes.push(`${t("debugLoop.responseOmitted")}: ${body.omittedReason}`);
  if (body?.kind === "metadata" && body.omittedReason) notes.push(`${t("debugLoop.responseOmitted")}: ${body.omittedReason}`);
  if (debugResult.value?.replay.fields.length) {
    for (const field of debugResult.value.replay.fields) {
      if (field.needsInput) notes.push(`${t("debugLoop.fieldNeedsInput")} (${field.status}): ${field.path}`);
    }
  }
  if (debugResult.value?.warnings.length) notes.push(...debugResult.value.warnings.map((warning) => warning === 'debug-history-save-failed' ? t('onlineDebugHistory.saveFailed') : warning));
  return [...new Set(notes)];
});
const projectedBodyText = computed(() => projectionNotes.value.length
  ? `${t("debugLoop.projectionNotes")}\n${projectionNotes.value.map((note) => `- ${note}`).join("\n")}\n\n${displayBodyText.value}`
  : displayBodyText.value);
const outcomes = computed(() => debugResult.value?.outcomes ?? (legacyResult.value ? [legacyResult.value.outcome] : []));
const syntheticName = computed(() => debugResult.value?.mode === "free" ? t("debugLoop.freeSource")
  : debugResult.value?.mode === "request" ? (zh.value ? "调试请求" : "Debug request") : "");
const assertionRows = computed(() => outcomes.value.flatMap((outcome, outcomeIndex) => recordedAssertions(outcome, locale.value).map((assertion) => ({
  ...assertion, outcomeIndex, caseName: syntheticName.value || outcome.caseName,
}))));
const failedIndex = computed(() => outcomes.value.findIndex(row => !row.skipped && !row.passed));
const failedOutcome = computed(() => outcomes.value[failedIndex.value]);
const firstOutcome = computed(() => outcomes.value[0]);
const evidenceIndex = ref<number | null>(null);
const selectedEvidenceIndex = computed({
  get: () => evidenceIndex.value ?? Math.max(0, failedIndex.value),
  set: (index: number) => { evidenceIndex.value = index; },
});
const evidenceOutcome = computed(() => outcomes.value[selectedEvidenceIndex.value]);
const displayTab = computed({
  get: () => tab.value === "evidence" && !firstOutcome.value ? "body" : tab.value,
  set: (value: string) => { tab.value = value; },
});
const terminalState = computed<ReturnType<typeof debugVerdict> | null>(() => {
  if (legacyResult.value) return legacyResult.value.outcome.passed ? "passed" : "failed";
  const result = debugResult.value;
  if (!result) return null;
  return debugVerdict(result);
});
const terminalLabel = computed(() => {
  const verdict = terminalState.value;
  if (verdict === "skipped" || verdict === "incomplete") return t(`caseResults.${verdict}`);
  return verdict ? t(`debugLoop.${verdict}`) : t("debugLoop.unknown");
});
const failureKind = computed(() => debugResult.value?.failureKind ?? failedOutcome.value?.failureKind);
const terminalError = computed(() => {
  if (terminalState.value === "aborted" || props.cancelled) return "";
  const kind = failureKind.value;
  const failed = failedOutcome.value && recordedAssertions(failedOutcome.value, locale.value).find(row => !row.pass);
  const assertion = kind === "assertion" ? failed?.message : "";
  const header = kind === "transport" ? debugHeaderFailure(debugResult.value ?? undefined, locale.value) : undefined;
  const primary = header || debugResult.value?.error || failedOutcome.value?.error;
  if (props.contractFailuresShown && failed && /^(SCHEMA|RESPONSE)_/.test(failed.code)
    && (!primary || primary === "声明式断言配置无效") && (kind === "config" || kind === "assertion")) return "";
  if (failed?.unknown && (!primary || primary === "声明式断言配置无效") && (kind === "config" || kind === "assertion")) {
    return [zh.value ? "无法判断" : "Inconclusive", failed.message].filter(Boolean).join(" · ");
  }
  const transport = kind === "transport" ? exchanges.value.find(item => item.transportState === "failed") : undefined;
  const rawReason = primary || assertion || transport?.failureCode;
  const reason = kind === "config" && debugResult.value?.errorName === "CredentialError" && rawReason === "credential-unavailable"
    ? t("onlineExecution.reasons.credential-unavailable")
    : rawReason === "A request file source could not be captured." ? t("quality.fileUnavailable") : debugFailureText(rawReason ?? "", locale.value);
  const category = kind && kind !== "aborted" ? labelCode("failure", kind) : "";
  return [...new Set([category, reason].filter(Boolean))].join(" · ");
});
const busyLabel = computed(() => {
  if (props.cancelling || (props.sending && props.tabState?.cancelRunId)) return zh.value ? "取消中…" : "Cancelling…";
  return props.sending ? t("editor.sending") : "";
});
const cancelled = computed(() => props.cancelled || (!busyLabel.value && !props.error && terminalState.value === "aborted"));
const previous = computed(() => !!props.result && (props.stale || !!busyLabel.value || !!props.error
  || (props.cancelled && terminalState.value !== "aborted")));
const staleLabel = computed(() => zh.value ? "上次结果 · 请求或执行设置已修改" : "Previous result · Request or execution settings changed");
const visibleError = computed(() => {
  if (props.error === "debug-environment-unavailable") return t("environmentShortcut.unavailable");
  if (props.error) return props.error;
  if (props.cancelled && terminalState.value !== "aborted") return t("debugLoop.aborted");
  return busyLabel.value ? "" : terminalError.value;
});
const detailTab = computed(() => {
  if (props.error || busyLabel.value || !props.result || (props.cancelled && terminalState.value !== "aborted")) return "";
  if (failureKind.value === "assertion" && assertionRows.value.length) return "assertions";
  if (failureKind.value === "script" && debugResult.value?.console.length) return "console";
  if (failedOutcome.value?.evidence && (failureKind.value === "config" || failureKind.value === "extraction")) return "evidence";
  if (exchanges.value.length) return "exchanges";
  if ((failedOutcome.value ?? firstOutcome.value)?.evidence) return "evidence";
  return debugResult.value?.console.length ? "console" : "";
});
function showFailureDetail() {
  if (detailTab.value === "evidence") evidenceIndex.value = null;
  tab.value = detailTab.value;
}
const compactStatus = computed(() => {
  if (props.error || props.cancelled) return visibleError.value || t("debugLoop.aborted");
  if (busyLabel.value) return busyLabel.value;
  if (previous.value) return "";
  if (terminalState.value === "aborted") return t("debugLoop.aborted");
  if (visibleError.value) return visibleError.value;
  if (terminalState.value) return terminalLabel.value;
  if (!props.result) return t("responseWorkbench.noResult");
  return status.value === null ? t("responseWorkbench.noHttpStatus") : "";
});
const caseName = computed(() => syntheticName.value || firstOutcome.value?.caseName);
const status = computed(() => response.value?.status ?? null);
const responseTime = computed(() => selectedExchange.value?.durationMs ?? legacyResult.value?.response?.timeMs ?? null);
const statusColor = computed(() => {
  if (status.value == null) return "default";
  if (status.value < 300) return "success";
  if (status.value < 400) return "processing";
  if (status.value < 500) return "warning";
  return "error";
});
const bodyBytes = computed(() => {
  const body = response.value && "body" in response.value ? response.value.body : null;
  if (body && "contentBytes" in body && body.contentBytes !== undefined) return body.contentBytes;
  if (legacyResult.value?.response) return new Blob([legacyBodyText.value]).size;
  return null;
});
const bodySize = computed(() => bodyBytes.value === null ? t("debugLoop.unknown")
  : bodyBytes.value >= 1024 ? `${(bodyBytes.value / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KiB` : `${bodyBytes.value} B`);
const searchCount = computed(() => search.value ? displayBodyText.value.split(search.value).length - 1 : 0);
const responseTimeLabel = computed(() => {
  if (responseTime.value == null) return t("debugLoop.unknown");
  return `${debugResult.value ? evidenceMilliseconds(responseTime.value, locale.value) : Math.round(responseTime.value)} ms`;
});
const headerColumns = [
  { key: "name", dataIndex: "name", title: "" },
  { key: "value", dataIndex: "value", title: "" },
];
const assertionColumns = computed(() => [
  { key: "pass", dataIndex: "pass", title: zh.value ? "判定" : "Verdict" },
  { key: "caseName", dataIndex: "caseName", title: zh.value ? "用例" : "Case" },
  { key: "message", dataIndex: "message", title: zh.value ? "说明" : "Details" },
]);

const currentOwner = computed(() => props.tabState
  ? JSON.stringify([props.tabState.root, props.tabState.tabId, props.tabState.generation]) : "");
const downloadItems = computed(() => [{ key: "download", label: t("debugLoop.downloadProjected"), testId: "response-download" }]);
const canHighlight = computed(() => format.value === "pretty" && displayBodyText.value.length <= 65_536
  && new TextEncoder().encode(displayBodyText.value).length <= 65_536);
const jsonTokens = computed(() => {
  const source = displayBodyText.value;
  if (!canHighlight.value || source.split("\n").length > 1000) return null;
  try { JSON.parse(source); } catch { return null; }
  const parts = source.split(/("(?:[^"\\]|\\.)*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?)/g);
  return parts.map((value, index) => ({
    value,
    kind: index % 2 === 0 ? "" : value.startsWith('"') ? (/^\s*:/.test(parts[index + 1] ?? "") ? "key" : "string") : "literal",
  }));
});
const lineNumbers = computed(() => displayBodyText.value.split("\n", 1001).length);
const bodyControls = computed(() => [{ label: t("debugLoop.pretty"), value: "pretty" }, { label: t("debugLoop.raw"), value: "raw" }]);
let scrollEpoch = 0;
let projectionEpoch = 0;
let renderedScroll: { element: HTMLElement; owner: string; panel: string } | undefined;

function activeScroller(): HTMLElement | null {
  const pane = viewerRoot.value?.querySelector<HTMLElement>(".ant-tabs-tabpane-active");
  return pane?.querySelector<HTMLElement>(".body-scroll, .execution-console") ?? pane ?? null;
}

watch([currentOwner, () => props.result], () => {
  projectionEpoch += 1;
  if (!props.tabState) localExchange.value = null;
  actionError.value = "";
  evidenceIndex.value = null;
}, { immediate: true, flush: "sync" });

const localScrollByPanel: Record<string, number> = {};
watch([currentOwner, () => props.result, displayTab, exchangeOrder, () => props.expanded], async ([owner, result, panel, exchange, expanded], previous) => {
  const operation = ++scrollEpoch;
  renderedScroll = undefined;
  const changedOwner = owner !== previous[0];
  const newResultOrExchange = !changedOwner && (result !== previous[1] || exchange !== previous[3]);
  const state = props.tabState;
  if (newResultOrExchange && state) state.responseScrollByPanel = {};
  if (newResultOrExchange && !state) for (const key of Object.keys(localScrollByPanel)) delete localScrollByPanel[key];
  if (!expanded) return;
  await nextTick();
  if (operation !== scrollEpoch || currentOwner.value !== owner || props.result !== result || displayTab.value !== panel) return;
  const element = activeScroller();
  if (!element) return;
  measureViewer();
  const saved = (state?.responseScrollByPanel ?? localScrollByPanel)[panel] ?? 0;
  element.scrollTop = newResultOrExchange ? 0 : saved;
  renderedScroll = { element, owner, panel };
}, { immediate: true, flush: "post" });

let resizeObserver: ResizeObserver | undefined;
function measureViewer() {
  if (!props.expanded) return;
  const width = viewerRoot.value?.clientWidth;
  compactTools.value = !!width && width < 590;
}
onMounted(() => {
  measureViewer();
  if (typeof ResizeObserver === "function" && viewerRoot.value) {
    resizeObserver = new ResizeObserver(measureViewer);
    resizeObserver.observe(viewerRoot.value);
  }
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  scrollEpoch += 1;
  projectionEpoch += 1;
});

function clearSearch() {
  search.value = "";
  searchInput.value?.focus();
}
function labelCode(group: string, code: string): string {
  const key = `responseWorkbench.${group}.${code}`;
  return te(key) ? t(key) : code;
}

function captureResponseScroll(event: Event) {
  const target = event.target;
  if (!props.expanded || !renderedScroll || renderedScroll.owner !== currentOwner.value || renderedScroll.panel !== displayTab.value
    || target !== renderedScroll.element) return;
  const positions = props.tabState?.responseScrollByPanel ?? localScrollByPanel;
  positions[renderedScroll.panel] = renderedScroll.element.scrollTop;
}

function headerRowKey(_record: unknown, index?: number): number { return index ?? 0; }
function assertionRowKey(_record: unknown, index?: number): number { return index ?? 0; }
function assertionRowProps(row: Record<string, unknown>): Record<string, string> {
  return { "data-testid": "assertion-row", "data-outcome": String(row.outcomeIndex),
    "data-failed": String(row.pass === false && !row.unknown) };
}

function exchangeLabel(exchange: NonNullable<typeof selectedExchange.value>): string {
  const cause = [exchange.failureStage ? labelCode("stage", exchange.failureStage) : "", exchange.failureCode].filter(Boolean).join(" / ");
  return `#${exchange.order} · ${labelCode("transport", exchange.transportState)} · ${labelCode("observation", exchange.observation ?? "http-hop")}${cause ? ` · ${cause}` : ""}`;
}

function selectExchange(order: number) {
  if (!props.expanded) return;
  if (order === exchangeOrder.value) return;
  projectionEpoch += 1;
  actionError.value = "";
  exchangeOrder.value = order;
}

function sourceCategoryLabel(category: string): string {
  const labels: Record<string, string> = {
    project: "debugLoop.sourceProject", environment: "debugLoop.sourceEnvironment", module: "debugLoop.sourceModule",
    "request-override": "debugLoop.sourceRequestOverride", auth: "debugLoop.sourceAuth", session: "debugLoop.sourceSession",
    unknown: "debugLoop.sourceUnknown",
  };
  const key = labels[category];
  return key ? t(key) : t("debugLoop.sourceUnknown");
}

function fileMetadataText(file: { metadataAvailable?: boolean; capturedFilename?: string; capturedSizeBytes?: number; effectiveFilename?: string }): string {
  if (file.metadataAvailable !== true) return t("debugLoop.fileMetadataUnknown");
  return `${t("debugLoop.capturedFile")}: ${file.capturedFilename ?? t("debugLoop.unknown")} (${file.capturedSizeBytes ?? t("debugLoop.unknown")} B); ${t("debugLoop.effectiveFilename")}: ${file.effectiveFilename ?? t("debugLoop.unknown")}`;
}

async function copyProjected(value: string) {
  const operation = ++projectionEpoch;
  actionError.value = "";
  try {
    await navigator.clipboard.writeText(value);
  } catch (error) {
    if (operation === projectionEpoch) actionError.value = error instanceof Error ? error.message : String(error);
  }
}

async function saveProjected() {
  if (!props.api) return;
  const operation = ++projectionEpoch;
  actionError.value = "";
  try { await props.api.debugSaveProjected("debug-response.txt", projectedBodyText.value); }
  catch (error) {
    if (operation === projectionEpoch) actionError.value = error instanceof Error ? error.message : String(error);
  }
}

function prettyXml(source: string): string | null {
  if (source.includes("<![CDATA[") || /\bxml:space\s*=\s*(["'])preserve\1(?=\s|\/?>)/.test(source)) return null;
  const tokens = source.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/?[A-Za-z_][\w.:-]*(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>|[^<]+/g);
  if (!tokens || tokens.join("") !== source) return null;
  const lines: string[] = [];
  const stack: Array<{ name: string; line: number; hasElementChild: boolean; hasText: boolean }> = [];
  const indent = (depth: number) => "  ".repeat(depth);
  let rootCount = 0;
  for (const token of tokens) {
    if (/^<\?/.test(token) || /^<!/.test(token)) {
      if (stack.length > 0) {
        const parent = stack.at(-1)!;
        if (parent.hasText) return null;
        parent.hasElementChild = true;
      }
      lines.push(`${indent(stack.length)}${token}`);
      continue;
    }
    if (/^<\//.test(token)) {
      const name = token.match(/^<\/([A-Za-z_][\w.:-]*)/)?.[1];
      const frame = stack.pop();
      if (!frame || frame.name !== name) return null;
      if (!frame.hasElementChild) lines[frame.line] += token;
      else lines.push(`${indent(stack.length)}${token}`);
      continue;
    }
    if (/^<[A-Za-z_]/.test(token)) {
      const name = token.match(/^<([A-Za-z_][\w.:-]*)/)?.[1];
      if (!name) return null;
      if (stack.length === 0) rootCount += 1;
      else {
        const parent = stack.at(-1)!;
        if (parent.hasText) return null;
        parent.hasElementChild = true;
      }
      const line = lines.length;
      lines.push(`${indent(stack.length)}${token}`);
      if (!/\/\s*>$/.test(token)) stack.push({ name, line, hasElementChild: false, hasText: false });
      continue;
    }
    if (stack.length === 0) {
      if (token.length > 0) return null;
      continue;
    }
    const frame = stack.at(-1)!;
    if (frame.hasElementChild) return null;
    frame.hasText = true;
    lines[frame.line] += token;
  }
  return stack.length === 0 && rootCount === 1 ? lines.join("\n") : null;
}
const actualResponse = computed(() => props.exampleTarget && debugResult.value && selectedExchange.value
  && !props.error && !busyLabel.value && !props.cancelled
  ? { target:props.exampleTarget, result:debugResult.value, exchange:selectedExchange.value, stale:props.stale } : undefined);
function revealEvidence(target: { panel: "exchanges"; order: number } | { panel: "assertions"; index: number }): boolean {
  const displayed = props.result;
  let selector: string;
  if (target.panel === "exchanges") {
    if (!exchanges.value.some(item => item.order === target.order)) return false;
    selectExchange(target.order);
    selector = `[data-testid="response-exchange-${target.order}"]`;
  } else {
    if (!outcomes.value[target.index]) return false;
    if (!assertionRows.value.some(row => row.outcomeIndex === target.index)) {
      // A debug request may have no assertions. Prefer its recorded exchange
      // over an empty assertion table, never an exchange from a different row.
      const exchange = exchanges.value.find(item => item.rowIndex === target.index);
      if (exchange) return revealEvidence({panel: "exchanges", order: exchange.order});
    }
    evidenceIndex.value = target.index;
    selector = `[data-testid="assertion-row"][data-outcome="${target.index}"]`;
  }
  tab.value = target.panel;
  void nextTick(() => {
    const root = viewerRoot.value;
    if (!root?.isConnected || displayed !== props.result || tab.value !== target.panel) return;
    const exact = root.querySelector<HTMLElement>(selector+'[data-failed="true"]') ?? root.querySelector<HTMLElement>(selector);
    if (exact) focusReportTarget(exact);
  });
  return true;
}
defineExpose({actualResponse, revealEvidence});
</script>

<template>
  <section ref="viewerRoot" class="viewer" :class="{ 'viewer-collapsed': !expanded }" data-testid="response-viewer" :aria-label="t('responseWorkbench.title')" @scroll.capture="captureResponseScroll">
    <header class="response-summary">
      <div class="response-summary-row">
      <div class="meta" aria-live="polite">
        <h3>{{ t("responseWorkbench.title") }}</h3>
        <span v-if="debugResult?.replay?.mode==='case' && debugResult.replay.rowIndex!==undefined">{{ t("quality.oneRow",{n:debugResult.replay.rowIndex+1}) }}</span>
        <template v-if="!expanded">
          <span class="compact-status" :class="{ 'compact-error': !cancelled && visibleError, 'compact-warn': cancelled }" :title="compactStatus || staleLabel" data-testid="response-compact-status">
            {{ compactStatus }}
            <span v-if="stale && result" class="compact-warn" data-testid="response-stale">{{ compactStatus ? ' · ' : '' }}{{ staleLabel }}</span>
          </span>
          <span v-if="!previous && status !== null" :class="`compact-http-${statusColor}`" class="compact-http" data-testid="response-status">HTTP {{ status }}</span>
          <span v-if="!previous && responseTime !== null" class="compact-time">{{ responseTimeLabel }}</span>
        </template>
        <template v-else>
        <span v-if="busyLabel" class="status-pill tone-info">{{ busyLabel }}</span>
        <span v-if="stale && result" class="status-pill tone-warn stale" data-testid="response-stale">{{ staleLabel }}</span>
        <span v-else-if="previous" class="response-busy">{{ t("responseWorkbench.previousResult") }}</span>
        <span v-if="status !== null" class="status-pill" :class="previous ? 'tone-neutral' : statusTone" data-testid="response-status">HTTP {{ status }}</span>
        <span v-else-if="result && (!debugResult || exchanges.length)" class="notes">{{ t("responseWorkbench.noHttpStatus") }}</span>
        <span v-if="result && (legacyResult || responseTime !== null)" class="metric" data-testid="response-time"><span class="metric-label">{{ t("response.time") }}</span><span class="metric-value">{{ responseTimeLabel }}</span></span>
        <span v-if="response" class="metric" :title="bodyBytes === null ? undefined : `${bodyBytes} B`" data-testid="response-size"><span class="metric-label">{{ t("responseWorkbench.size") }}</span><span class="metric-value">{{ bodySize }}</span></span>
        <span v-if="result && !previous" class="status-pill" :class="outcomeTone" data-testid="response-outcome">{{ terminalLabel }}</span>
        <span v-if="firstOutcome" class="response-case-name" :title="caseName" data-testid="response-case-name">{{ caseName }}</span>
        <button v-if="debugResult && exchanges.length > 1" type="button" class="summary-button" data-testid="exchange-select-label" @click="tab = 'exchanges'">{{ t("debugLoop.exchanges") }} {{ exchangeOrder ?? selectedExchange?.order }}</button>
        </template>
      </div>
      <div v-if="$slots.actions" class="response-actions"><slot name="actions" /></div>
      </div>
      <RecordedProtocol v-if="expanded && debugResult?.replay?.requestTemplate && debugResult.identityAvailable !== false && debugResult.replay.identityAvailable !== false"
        :request="debugResult.replay.requestTemplate" />
      <div v-if="expanded && visibleError" class="response-error" :class="{ cancelled }" :role="cancelled ? 'status' : 'alert'" :data-testid="error || !result ? 'response-error' : 'response-terminal-error'">
        <span>{{ visibleError }}</span>
        <button v-if="detailTab && detailTab !== displayTab" type="button" class="summary-button" @click="showFailureDetail">{{ t("responseWorkbench.details") }}</button>
      </div>
    </header>
    <div v-if="!result && !visibleError && !busyLabel" v-show="expanded" data-testid="response-empty" class="response-empty">
      <span class="empty-icon" aria-hidden="true"><InboxOutlined /></span>
      <p class="empty-text">{{ t("response.empty") }}</p>
    </div>
    <a-tabs v-if="result" v-show="expanded" v-model:active-key="displayTab" class="resp-tabs">
      <a-tab-pane key="exchanges">
        <template #tab><span data-testid="response-tab-exchanges">{{ t("debugLoop.exchanges") }}</span></template>
        <div class="group-card">
          <div v-if="debugResult" class="exchange-list" data-testid="response-exchanges">
            <dl class="response-header-list run-context" data-testid="response-run-context">
              <dt>{{ recordLabel("recordId") }}</dt><dd>{{ debugResult.runId }}</dd>
              <template v-if="executionLocation"><dt>{{ recordLabel("position") }}</dt><dd>{{ executionLocation }}</dd></template>
              <template v-if="debugResult.run.envName || debugResult.environmentId">
                <dt>{{ t("projectWorkbench.environment") }}</dt><dd>{{ debugResult.run.envName || debugResult.environmentId }}</dd>
              </template>
              <dt>{{ recordLabel("started") }}</dt><dd :title="debugResult.startedAt">{{ recordTime(debugResult.startedAt, locale) ?? debugResult.startedAt }}</dd>
              <dt>{{ recordLabel("finished") }}</dt><dd :title="debugResult.finishedAt">{{ recordTime(debugResult.finishedAt, locale) ?? debugResult.finishedAt }}</dd>
            </dl>
            <p v-if="!exchanges.length" class="notes">{{ t("debugLoop.noExchange") }}</p>
            <button v-for="exchange in exchanges" :key="exchange.order" type="button" :class="{ active: exchange.order === (selectedExchange?.order ?? null) }" :data-testid="`response-exchange-${exchange.order}`" @click="selectExchange(exchange.order)">{{ exchangeLabel(exchange) }}</button>
            <div v-if="selectedExchange" class="counts">
              <span>{{ t("debugLoop.encodedBytes") }} · {{ selectedExchange.response?.encodedReceivedBytes ?? t("debugLoop.unknown") }} B</span>
              <span>{{ t("debugLoop.decodedBytes") }} · {{ selectedExchange.response?.decodedReceivedBytes ?? t("debugLoop.unknown") }} B</span>
              <span>{{ t("debugLoop.bodyComplete") }} · {{ selectedExchange.response?.bodyComplete === undefined ? t("debugLoop.unknown") : t(selectedExchange.response.bodyComplete ? "responseWorkbench.yes" : "responseWorkbench.no") }}</span>
            </div>
          </div>
          <p v-else class="notes">{{ t("debugLoop.noExchange") }}</p>
        </div>
      </a-tab-pane>
      <a-tab-pane key="request">
        <template #tab><span data-testid="response-tab-request">{{ t("debugLoop.request") }}</span></template>
        <div class="group-card">
          <template v-if="request">
            <p class="detail-text" data-testid="response-request-summary">{{ request.method }} {{ request.url }}</p>
            <p class="detail-text" data-testid="response-request-sources">{{ request.sourceCategories?.length ? request.sourceCategories.map(sourceCategoryLabel).join(", ") : t("debugLoop.sourceUnknown") }}</p>
            <dl class="response-header-list" data-testid="response-request-headers">
              <template v-for="([name, value], index) in request.headers" :key="index"><dt>{{ name }}</dt><dd>{{ value }}</dd></template>
            </dl>
            <pre class="payload" data-testid="response-request-body">{{ requestBodyText }}</pre>
            <p class="detail-text" data-testid="response-request-upload-counters">{{ t("debugLoop.fileBytesRead") }} · {{ requestBodyCounters?.fileBytesRead ?? t("debugLoop.unknown") }} B · {{ t("debugLoop.transportEncodedBytesWritten") }} · {{ requestBodyCounters?.transportEncodedBytesWritten ?? t("debugLoop.unknown") }} B · {{ t("debugLoop.requestBodyComplete") }} · {{ requestBodyCounters?.complete === undefined ? t("debugLoop.unknown") : t(requestBodyCounters.complete ? "responseWorkbench.yes" : "responseWorkbench.no") }}</p>
            <a-alert v-if="request?.body && ((request.body.kind === 'text' && request.body.truncated) || (request.body.kind === 'form' && request.body.fields.some((field) => field.truncated)) || (request.body.kind === 'multipart' && request.body.entries.some((entry) => entry.kind === 'text' && entry.truncated)))" type="warning" show-icon :message="t('debugLoop.requestTruncated')" data-testid="response-request-projection-note" />
          </template>
          <p v-else class="notes">{{ t("debugLoop.unknown") }}</p>
        </div>
      </a-tab-pane>
      <a-tab-pane key="body">
        <template #tab><span data-testid="response-tab-body">{{ t("response.body") }}</span></template>
        <p v-if="debugResult && !response" class="notes">{{ t(exchanges.length ? 'debugLoop.bodyUnavailable' : 'debugLoop.noExchange') }}</p>
        <div v-else class="body-tools">
          <a-select v-model:value="format" size="small" :options="bodyControls" :aria-label="t('responseWorkbench.format')" data-testid="response-format" />
          <a-input ref="searchInput" v-model:value="search" size="small" :aria-label="t('debugLoop.searchLiteral')" :placeholder="t('debugLoop.searchLiteral')" data-testid="response-search" />
          <span class="matches" :title="t('responseWorkbench.matches', { count: searchCount })" :aria-label="t('responseWorkbench.matches', { count: searchCount })" data-testid="response-search-count">{{ searchCount }}</span>
          <a-button v-if="search" size="small" class="inline-action" data-testid="response-search-clear" @click="clearSearch">{{ t("responseWorkbench.clear") }}</a-button>
          <a-button size="small" class="inline-action" data-testid="response-copy" @click="copyProjected(projectedBodyText)"><CopyOutlined /> {{ t("debugLoop.copy") }}</a-button>
          <ResponseExampleCapture v-if="exampleTarget && debugResult && selectedExchange && !error && !busyLabel && !cancelled"
            :target="exampleTarget" :result="debugResult" :exchange="selectedExchange" :stale="stale" />
          <a-button v-if="api && !compactTools" size="small" class="inline-action" data-testid="response-download" @click="saveProjected"><DownloadOutlined /> {{ t("debugLoop.downloadProjected") }}</a-button>
          <ActionMenu v-else-if="api" :label="t('responseWorkbench.more')" :items="downloadItems" :hidden="!expanded" @select="saveProjected"><EllipsisOutlined /></ActionMenu>
        </div>
        <details v-if="projectionNotes.length" class="response-notes" data-testid="response-projection-note">
          <summary>{{ t("debugLoop.projectionNotes") }} · {{ projectionNotes[0] }}</summary>
          <ul><li v-for="note in projectionNotes" :key="note">{{ note }}</li></ul>
        </details>
        <a-alert v-if="actionError" class="response-action-error" type="error" :message="actionError" data-testid="response-action-error" />
        <div v-if="!debugResult || response" class="body-pane">
          <div class="body-scroll" data-testid="response-body-scroll" tabindex="0" :aria-label="t('response.body')">
            <div class="code-area">
              <div v-if="lineNumbers <= 1000" class="line-numbers" aria-hidden="true">
                <span v-for="line in lineNumbers" :key="line">{{ line }}</span>
              </div>
              <pre class="body-code" data-testid="response-body"><template v-if="jsonTokens"><span v-for="(token, index) in jsonTokens" :key="index" :class="token.kind && `json-${token.kind}`">{{ token.value }}</span></template><template v-else>{{ displayBodyText }}</template></pre>
            </div>
          </div>
        </div>
      </a-tab-pane>
      <a-tab-pane key="headers">
        <template #tab><span data-testid="response-tab-headers">{{ t("response.headers") }}</span></template>
        <div class="group-card">
          <p v-if="!response || headerRows.length === 0" class="notes" data-testid="response-headers">{{ response ? t("debugLoop.unknown") : "—" }}</p>
          <a-table v-else size="small" :pagination="false" :columns="headerColumns" :data-source="headerRows" :row-key="headerRowKey" data-testid="response-headers">
            <template #bodyCell="{ column, record: row }"><span v-if="column.key === 'name'" class="header-name">{{ row.name }}</span><span v-else class="message">{{ row.value }}</span></template>
          </a-table>
        </div>
      </a-tab-pane>
      <a-tab-pane key="cookies">
        <template #tab><span data-testid="response-tab-cookies">{{ t("debugLoop.cookies") }}</span></template>
        <div class="group-card">
          <h4>{{ t("debugLoop.requestCookies") }}</h4>
          <dl v-if="requestCookies.length" class="response-header-list" data-testid="response-request-cookies">
            <template v-for="([name, value], index) in requestCookies" :key="index"><dt>{{ name }}</dt><dd>{{ value }}</dd></template>
          </dl>
          <p v-else class="notes" data-testid="response-request-cookies">{{ t("debugLoop.unknown") }}</p>
          <h4>{{ t("debugLoop.responseCookies") }}</h4>
          <ul v-if="responseCookies.length" data-testid="response-cookies"><li v-for="(cookie, index) in responseCookies" :key="index">{{ cookie }}</li></ul>
          <p v-else class="notes" data-testid="response-cookies">{{ t("debugLoop.unknown") }}</p>
        </div>
      </a-tab-pane>
      <a-tab-pane key="assertions">
        <template #tab><span data-testid="response-tab-assertions">{{ t("response.assertions") }}</span></template>
        <div class="group-card">
          <p v-if="assertionRows.length" class="assertion-summary">
            <span class="tone-pass-text">{{ assertionCounts.passed }} {{ t("response.passed") }}</span>
            <span class="tone-fail-text">{{ assertionCounts.failed }} {{ t("response.failed") }}</span>
            <span v-if="assertionCounts.unknown">{{ assertionCounts.unknown }} {{ zh ? "无法判断" : "Inconclusive" }}</span>
          </p>
          <div class="assertions" data-testid="response-assertions">
            <a-table size="small" :pagination="false" :columns="assertionColumns" :data-source="assertionRows" :row-key="assertionRowKey" :custom-row="assertionRowProps">
              <template #bodyCell="{ column, record: row }">
                <span v-if="column.key === 'pass'" class="status-pill" :class="row.pass ? 'tone-pass' : row.unknown ? 'tone-warn' : 'tone-fail'">{{ row.unknown ? (zh ? "无法判断" : "Inconclusive") : row.pass ? t("response.passed") : t("response.failed") }}</span>
                <span v-else class="message">{{ column.key === 'caseName' ? row.caseName : row.message }}</span>
              </template>
            </a-table>
          </div>
        </div>
      </a-tab-pane>
      <a-tab-pane key="console">
        <template #tab><span data-testid="response-tab-console">{{ t("debugLoop.console") }}</span></template>
        <div class="console" data-testid="response-console">
          <ExecutionConsole :key="debugResult?.runId" :entries="debugResult?.console"
            :status="debugResult?.consoleStatus" :omitted="debugResult?.consoleOmitted" />
        </div>
      </a-tab-pane>
      <a-tab-pane v-if="firstOutcome" key="evidence">
        <template #tab><span data-testid="response-tab-evidence">{{ t("responseWorkbench.evidence") }}</span></template>
        <select v-if="outcomes.length > 1" v-model.number="selectedEvidenceIndex" :aria-label="t('run.row')" data-testid="response-evidence-row">
          <option v-for="(row, index) in outcomes" :key="index" :value="index">{{ t('run.row') }} {{ (row.row ?? index) + 1 }} · {{ t(row.skipped ? 'caseResults.skipped' : row.passed ? 'response.passed' : 'response.failed') }}</option>
        </select>
        <CaseEvidencePanel :evidence="evidenceOutcome?.evidence" :mode="debugResult?.mode"
          :api-name="debugResult?.mode === 'free' ? syntheticName : evidenceOutcome?.apiName" :case-name="evidenceOutcome?.caseName" />
      </a-tab-pane>
    </a-tabs>
  </section>
</template>

<style scoped>
/* ==========================================================================
   响应视图：状态行 + 胶囊页签 + 白卡片分区
   颜色一律取自 styles/theme.css 语义令牌（亮暗双主题通用），不写死色值。
   ========================================================================== */
.viewer { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px 12px; height: 100%; min-height: 0; box-sizing: border-box; overflow: hidden; background: var(--bg); }
.viewer-collapsed { padding-block: 3px; }

/* —— 状态行 —— */
.response-summary { flex: none; min-width: 0; container-type: inline-size; }
.response-summary-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; min-width: 0; }
.response-summary-row .meta { min-width: 0; }
.response-summary h3 { margin: 0 6px 0 0; color: var(--text); font-size: 13px; font-weight: 600; }
.response-actions { display: flex; align-items: center; flex: none; gap: 6px; }
@container (max-width: 640px) {
  .viewer:not(.viewer-collapsed) .response-summary-row { flex-direction: column; gap: 4px; }
  .viewer:not(.viewer-collapsed) .response-actions { max-width: 100%; flex-wrap: wrap; }
  .viewer-collapsed .response-actions { max-width: calc(100% - 64px); overflow-x: auto; }
}
.meta, .body-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.meta { min-height: 26px; font-size: 12px; font-variant-numeric: tabular-nums; }
.metric { display: inline-flex; align-items: baseline; gap: 4px; }
.metric-label { color: var(--text-subtle); }
.metric-value { color: var(--text-secondary); font-weight: 600; }
.notes { margin: 0; color: var(--text-muted); font-size: 12px; }
.response-busy { color: var(--text-muted); }
.response-case-name { max-width: 20ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); }

/* —— 状态徽标（胶囊） —— */
.status-pill {
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 9px;
  border-radius: var(--radius-full); border: 1px solid transparent;
  font-size: 11px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums;
}
.tone-pass { background: var(--pass-weak); border-color: var(--pass-border); color: var(--pass); }
.tone-fail { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.tone-info { background: var(--info-weak); border-color: var(--info-border); color: var(--info); }
.tone-warn { background: var(--warn-weak); border-color: var(--warn-border); color: var(--warn); }
.tone-neutral { background: var(--subtle); border-color: var(--border); color: var(--text-muted); }
.stale { height: auto; min-height: 20px; white-space: normal; }
.tone-pass-text { color: var(--pass); }
.tone-fail-text { color: var(--fail); }

/* —— 折叠态摘要 —— */
.viewer-collapsed .meta { flex-wrap: nowrap; overflow: hidden; }
.viewer-collapsed .meta h3, .compact-http, .compact-time { flex: none; white-space: nowrap; }
.compact-status { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.compact-error, .compact-http-error { color: var(--fail); }
.compact-warn { color: var(--warn); }
.compact-http-success { color: var(--pass); }
.compact-http-warning { color: var(--workbench-method-post); }
.compact-http-processing { color: var(--accent); }

/* —— 失败原因：靠近状态行的告警条 —— */
.response-error {
  display: flex; align-items: center; gap: 8px; margin-top: 6px;
  padding: 6px 10px; border-radius: var(--radius-sm);
  border: 1px solid var(--fail-border); background: var(--fail-weak); color: var(--fail);
  font-size: 12px; font-weight: 500;
}
.response-error.cancelled { color: var(--warn); background: var(--warn-weak); border-color: var(--warn-border); }
.response-error > span { min-width: 0; max-height: 4.5em; overflow: auto; overflow-wrap: anywhere; white-space: pre-wrap; }
.summary-button {
  flex: none; padding: 2px 8px; border: 1px solid transparent; border-radius: var(--radius-sm);
  background: transparent; color: var(--accent); font: inherit; font-size: 12px; cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.summary-button:hover { background: var(--accent-weak); border-color: var(--accent-border); }
.summary-button:focus-visible { outline-offset: 1px; }
.detail-text { margin: 0 0 6px; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }

/* —— 空态：图标 + 说明 + 指向真实入口的提示 —— */
.response-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; flex: 1; min-height: 0; overflow: auto; padding: 24px 16px; text-align: center; }
.empty-icon { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-subtle); font-size: 18px; }
.empty-text { margin: 0; color: var(--text-secondary); font-size: 13px; }

/* —— 胶囊页签 —— */
.resp-tabs { flex: 1; min-height: 0; overflow: hidden; }
.resp-tabs :deep(.ant-tabs-nav) { flex: none; min-height: 33px; margin-bottom: 6px; }
.resp-tabs :deep(.ant-tabs-nav::before) { border-bottom: 1px solid var(--divider); }
.resp-tabs :deep(.ant-tabs-nav-wrap) { min-width: 0; }
.resp-tabs :deep(.ant-tabs-nav-list) { gap: 4px; }
.resp-tabs :deep(.ant-tabs-tab) { margin: 0; padding: 0; }
.resp-tabs :deep(.ant-tabs-tab-btn) {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 10px; border-radius: var(--radius-full);
  color: var(--text-muted); font-size: 12px; font-weight: 500;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.resp-tabs :deep(.ant-tabs-tab-btn:hover) { background: var(--hover); color: var(--text); }
.resp-tabs :deep(.ant-tabs-tab-active .ant-tabs-tab-btn) { background: var(--accent-weak); color: var(--accent); font-weight: 600; }
.resp-tabs :deep(.ant-tabs-tab:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--radius-full); }
.resp-tabs :deep(.ant-tabs-ink-bar) { display: none; }
.resp-tabs :deep(.ant-tabs-content-holder), .resp-tabs :deep(.ant-tabs-content) { flex: 1; min-height: 0; height: 100%; }
.resp-tabs :deep(.ant-tabs-tabpane) { height: 100%; overflow: auto; }
.resp-tabs :deep(.ant-tabs-tabpane > .evidence) { max-height: none; overflow: visible; }
.resp-tabs :deep(.ant-tabs-tabpane-active:has(.body-scroll)) { display: flex; flex-direction: column; overflow: hidden; }

/* —— 分区卡片 —— */
.group-card {
  display: flex; flex-direction: column; gap: 10px;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--bg); box-shadow: var(--shadow-xs);
}
.group-header { display: flex; align-items: center; gap: 8px; min-width: 0; }
.group-title { margin: 0; flex: 1 1 auto; min-width: 0; color: var(--text-secondary); font-size: 11px; font-weight: 600; letter-spacing: .02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.group-meta { flex: none; color: var(--text-muted); font-size: 11px; font-weight: 600; }

/* —— 响应体：工具条 + 可读概要 + 折叠的原始数据 —— */
.body-tools { flex: none; background: var(--bg); padding: 0 0 6px; }
.body-tools :deep(.ant-input) { flex: 1 1 100px; min-width: 85px; max-width: 340px; }
.body-tools :deep(.ant-select) { width: 96px; }
.matches { min-width: 1.5em; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.inline-action { opacity: 0; transition: opacity var(--dur-fast) var(--ease-std); }
.body-tools:hover .inline-action, .inline-action:focus-visible { opacity: 1; }
@media (hover: none) { .inline-action { opacity: 1; } }
.body-pane { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 8px; }

/* —— 代码表面 —— */
.body-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--workbench-code); }
.code-area { display: flex; align-items: flex-start; min-width: max-content; color: var(--text); font: 12px/1.55 var(--font-mono); }
.line-numbers { display: grid; flex: none; padding: 8px 7px; border-right: 1px solid var(--divider); text-align: right; color: var(--text-subtle); user-select: none; font-variant-numeric: tabular-nums; }
.body-code { margin: 0; padding: 8px 10px; color: inherit; font: inherit; white-space: pre; }
.json-key { color: var(--workbench-json-key); }
.json-string { color: var(--workbench-json-string); }
.json-literal { color: var(--workbench-json-literal); }

/* —— 投影说明与动作错误 —— */
.response-notes { flex: none; max-height: 70px; overflow: auto; margin-bottom: 4px; padding: 6px 8px; border-radius: var(--radius-sm); background: var(--subtle); color: var(--text-muted); font-size: 12px; }
.response-notes summary { cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.response-notes ul { margin: 6px 0 0; padding-inline-start: 18px; overflow-wrap: anywhere; }
.response-action-error { flex: none; max-height: 70px; overflow: auto; }

/* —— 请求投影与键值列表 —— */
.response-header-list { display: grid; grid-template-columns: minmax(75px, 24%) minmax(0, 1fr); gap: 5px 12px; margin: 0; padding: 0; }
.response-header-list dt, .response-header-list dd { margin: 0; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: 12px; }
.response-header-list dt { color: var(--text-muted); }
.response-header-list dd { color: var(--text-secondary); }
.run-context dt, .run-context dd { font-family: inherit; font-variant-numeric: tabular-nums; }
.resp-tabs select { max-width: 100%; margin: 0 0 8px; border-radius: var(--radius-sm); background: var(--bg); color: var(--text); }
.payload { margin: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--workbench-code); color: var(--text); min-height: 40px; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.65 var(--font-mono); }

/* —— 断言 —— */
.assertion-summary { display: flex; gap: 12px; margin: 0; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.assertions { display: flex; flex-direction: column; gap: 6px; }
.assertions :deep(.ant-table) { font-size: 12px; }
.message, .header-name { word-break: break-all; overflow-wrap: anywhere; }
.header-name { font-weight: 600; }

/* —— Console —— */
.console { height: 100%; }
.console .execution-console { max-height: 100%; }

/* —— 交换时间线 —— */
.exchange-list { display: flex; flex-direction: column; gap: 6px; }
.exchange-list button { padding: 7px 10px; text-align: left; color: var(--text-secondary); background: var(--subtle); border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; font: inherit; font-size: 12px; transition: background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
.exchange-list button:hover { background: var(--hover); color: var(--text); }
.exchange-list button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.exchange-list button.active { background: var(--accent-weak); border-color: var(--accent-border); color: var(--accent); font-weight: 600; }
.counts { display: flex; gap: 12px; flex-wrap: wrap; color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
</style>
