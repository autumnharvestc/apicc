<script setup lang="ts">
import { useReportGuard } from "../ai/reportGuard.js";
import { localEventTime } from "../execution/recordMessages.js";
import { computed, ref, watch, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Input as AInput, InputNumber as AInputNumber, Modal as AModal, Select as ASelect } from "ant-design-vue";
import { HistoryOutlined, InboxOutlined } from "@ant-design/icons-vue";
import type { ApiccApi } from "../../../shared/types.js";
import type { DebugHistorySummary } from "@apitern/core";
import { DebugHistoryOwnerIdentitySchema } from '@apitern/core/schema';
import type { ApiLocator, ProjectLocator } from "../../../shared/locations.js";
import type { useDebugStore } from "../stores/debug.js";
import type { useDebugHistoryStore } from "../stores/debugHistory.js";
import type { useEditorStore } from "../stores/editor.js";
import ExecutionConsole from "./ExecutionConsole.vue";
import HistoryAssertions from "./HistoryAssertions.vue";
import RecordedProtocol from "./RecordedProtocol.vue";
import { debugEvidence, focusReportTarget } from "../ai/evidenceNavigation.js";
import { debugHeaderFailure, protocolFailureText } from "../contractAssertionText.js";

const props = defineProps<{
  open: boolean;
  api: ApiccApi;
  history: ReturnType<typeof useDebugHistoryStore>;
  debug: ReturnType<typeof useDebugStore>;
  editor: ReturnType<typeof useEditorStore>;
  projectLocator?: ProjectLocator | null;
  ai?: import('../stores/ai.js').AiStore;
  restoreFree?: (input: { expected?: ApiLocator; scroll?:number; historyId: string; exchangeOrder: number; project: ProjectLocator }) => Promise<{ sourceChanged: boolean; sourceAvailable: boolean } | null>;
  replayFree?: (input: { historyId: string; exchangeOrder: number; project: ProjectLocator; draftId: string }) => Promise<void>;
}>();
const emit = defineEmits<{ (event: "close" | "after-close"): void; (event: 'collaboration', source: import('zod').z.infer<typeof import('../../../shared/online/collaboration.js').CollaborationLocalSourceSchema>): void }>();
const { t, te, locale } = useI18n();
const durationFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }));
function stageLabel(stage?: string) {
  if (!stage) return "";
  const key = `responseWorkbench.stage.${stage}`;
  return te(key) ? t(key) : stage;
}
const selectedExchangeOrder = ref<number | null>(null);
const detailPane = ref<HTMLElement>();
const restoreResult = ref<{ historyId: string; exchangeOrder: number; sourceChanged: boolean; sourceAvailable: boolean } | null>(null);
const busyAction = ref("");
const searchText = ref(props.history.filter.text ?? "");
const method = ref(props.history.filter.method ?? "");
const resultFilter = ref<string>(props.history.filter.result ?? "");
const sourceFilter = ref<string>(props.history.filter.sourceKind ?? "");
const projectId = ref(props.history.filter.projectId ?? "");
const apiId = ref(props.history.filter.apiId ?? "");
const fromDate = ref(toLocalDateTime(props.history.filter.from));
const toDate = ref(toLocalDateTime(props.history.filter.to));

/** 方法徽标配色：直接消费 --workbench-method-* 语义令牌。 */
function methodTone(value?: string): string {
  const key = (value ?? "").toLowerCase();
  return ["get", "post", "put", "patch", "delete"].includes(key) ? `method-${key}` : "method-other";
}

function resultTone(value: string): string {
  return value === "passed" ? "tone-pass" : value === "failed" ? "tone-fail" : "tone-warn";
}

function statusTone(status?: number): string {
  if (status === undefined) return "tone-muted";
  if (status >= 500) return "tone-fail";
  if (status >= 400) return "tone-warn";
  if (status >= 300) return "tone-info";
  if (status >= 200) return "tone-pass";
  return "tone-muted";
}

function formatTimeShort(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale.value, {
    month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
}

function itemName(item: DebugHistorySummary): string {
  if (item.sourceKind === "free" && (!item.apiName || item.apiName === "Free request")) return t("requestTabs.freeName");
  const name = item.apiName ?? item.collectionName ?? item.apiId;
  if (name === "[REDACTED]" && item.sourceKind === "unavailable") return t("debugLoop.unavailableSource");
  return name ?? t("debugLoop.unknownApi");
}

const activeSession = computed(() => props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined);
const currentProject = computed(() => props.projectLocator ?? (activeSession.value ? {
  workspaceId: activeSession.value.locator.workspaceId,
  groupId: activeSession.value.locator.groupId,
  projectId: activeSession.value.locator.projectId,
} : null));
const currentProjectId = computed(() => currentProject.value?.projectId ?? "");
const currentApiId = computed(() => activeSession.value?.locator.apiId ?? "");
const record = computed(() => props.history.selected?.record ?? null);
const requestFailure = computed(() => {
  const result = record.value?.result;
  return debugHeaderFailure(result, locale.value) ?? protocolFailureText(result?.error, locale.value)
    ?? result?.outcomes?.map(outcome => protocolFailureText(outcome.error, locale.value)).find(Boolean);
});
function shareRecord() {
  const selected = record.value!, replay = selected.result.replay;
  const owner = DebugHistoryOwnerIdentitySchema.parse(replay.mode === 'free' ? { sourceKind: 'free', project: replay.project, draftId: replay.draftId } : replay.mode === 'case' ? { sourceKind: 'asset', mode: 'case', case: replay.case } : { sourceKind: 'asset', mode: 'request', locator: replay.locator });
  emit('collaboration', { kind: 'debug', historyId: selected.historyId, owner, project: currentProject.value! });
}
const guardReport = useReportGuard([record, () => props.open, () => JSON.stringify(currentProject.value)]);
function analyzeReport() {
  const selected = record.value, project = currentProject.value;
  if (!selected || !project || !props.ai) return;
  const replay = selected.result.replay;
  const owner = DebugHistoryOwnerIdentitySchema.safeParse(replay.mode === 'free' ? { sourceKind: 'free', project: replay.project, draftId: replay.draftId }
    : replay.mode === 'case' ? { sourceKind: 'asset' as const, mode: 'case' as const, case: replay.case }
      : { sourceKind: 'asset' as const, mode: 'request' as const, locator: replay.locator });
  if (selected.formatVersion !== 2 || !owner.success) {
    props.ai.businessPurpose = 'report-analysis';
    props.ai.businessFailure(new Error('ai-report-unattributable')); props.ai.drawerOpen = true; return;
  }
  const key = JSON.stringify(project);
  void props.ai.prepareReportAnalysis({ source: { kind: 'local', project }, displayed: selected.result,
    report: { kind: 'debug', historyId: selected.historyId, owner: owner.data },
    isCurrent: guardReport(() => record.value === selected && props.open && JSON.stringify(currentProject.value) === key),
    canLocateEvidence: evidence => {
      const target = debugEvidence(evidence, selected.result);
      return target?.panel === "exchanges" || !!(target && selected.result.outcomes[target.index]?.assertions.length);
    },
    locateEvidence: evidence => {
      const target = debugEvidence(evidence, selected.result);
      if (target?.panel === "assertions") {
        const selector = '[data-outcome="' + target.index + '"]';
        const row = detailPane.value?.querySelector<HTMLElement>(selector+'[data-failed="true"]')
          ?? detailPane.value?.querySelector<HTMLElement>(selector);
        if (row && props.ai) { props.ai.drawerOpen = false; focusAfterAnalysis(row); }
      } else if (target) {
        selectedExchangeOrder.value = target.order;
        if (props.ai) props.ai.drawerOpen=false;
        focusAfterAnalysis();
      }
    } });
  // The history pane is inert until Vue has finished closing the analysis overlay.
  function focusAfterAnalysis(assertion?: HTMLElement) {
    void nextTick(() => {
      if (!props.open || props.ai?.drawerOpen || record.value !== selected) return;
      const target = assertion ?? detailPane.value?.querySelector<HTMLElement>('.exchange-card');
      if (target?.isConnected) focusReportTarget(target);
    });
  }
}
const exchanges = computed(() => record.value?.result.exchanges ?? []);
const selectedExchange = computed(() => exchanges.value.find((exchange) => exchange.order === selectedExchangeOrder.value) ?? exchanges.value[0] ?? null);
watch(() => record.value?.historyId, () => {
  if (detailPane.value) detailPane.value.scrollTop = 0;
  selectedExchangeOrder.value = null;
  restoreResult.value = null;
}, { flush: 'sync' });
const currentRestore = computed(() => restoreResult.value?.historyId === record.value?.historyId && restoreResult.value?.exchangeOrder === selectedExchange.value?.order ? restoreResult.value : null);
const selectedExchangeDisplay = computed(() => {
  const exchange = selectedExchange.value;
  if (!exchange?.request) return exchange;
  const request = exchange.request;
  const body = request.body.kind === "binary"
    ? { ...request.body, metadataAvailable: request.body.metadataAvailable ?? false }
    : request.body.kind === "multipart"
      ? { ...request.body, entries: request.body.entries.map((entry) => entry.kind === "file"
        ? { ...entry, metadataAvailable: entry.metadataAvailable ?? false }
        : entry) }
      : request.body;
  return { ...exchange, request: { ...request, sourceCategories: request.sourceCategories?.length ? request.sourceCategories : ["unknown" as const], body } };
});
const selectedSummary = computed(() => record.value ? props.history.items.find((item) => item.historyId === record.value!.historyId) ?? null : null);
/** 旧版记录可能缺少 method / replay.mode；缺省时退化为普通徽标，不中断渲染。 */
const selectedMethod = computed(() => selectedSummary.value?.method ?? record.value?.result.replay.mode ?? "");
const currentSourceChanged = computed(() => {
  const current = props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined;
  const selected = record.value;
  if (!selected) return false;
  if (selected.formatVersion === 1) {
    if (!current) return false;
    const result = selected.result;
    return JSON.stringify(current.locator) === JSON.stringify(result.locator)
      && current.sourceProjectRevision !== result.sourceProjectRevision;
  }
  const result = selected.result;
  if (!result.source) return false;
  if (result.source.sourceKind === "asset") {
    if (!current) return false;
    return JSON.stringify(current.locator) === JSON.stringify(result.source.locator)
      && current.sourceProjectRevision !== result.sourceProjectRevision;
  }
  if (result.source.sourceKind === "free") {
    const project = result.source.project;
    const free = props.editor.activeFreeSession;
    const currentMatches = !!current && current.locator.workspaceId === project.workspaceId
      && current.locator.groupId === project.groupId
      && current.locator.projectId === project.projectId;
    const freeMatches = free?.project.workspaceId === project.workspaceId
      && free.project.groupId === project.groupId && free.project.projectId === project.projectId;
    return (currentMatches && current.sourceProjectRevision !== result.sourceProjectRevision)
      || (freeMatches && free.sourceProjectRevision !== result.sourceProjectRevision);
  }
  return false;
});
const hasPendingInput = computed(() => props.debug.restoredFields.some((field) => field.needsInput));
const wrongProject = computed(()=>{
  const replay=record.value?.result.replay;
  const target=replay?.mode==="free"?replay.project:replay?.mode==="request"?replay.locator:replay?.case;
  return !!props.restoreFree && !!target && !sameProjectLocator(target,currentProject.value);
});
const canRestoreSelected = computed(() => {
  const selected = selectedExchange.value;
  const replay = record.value?.result.replay;
  if (!selected?.intent || !replay || record.value?.result.identityAvailable === false || replay.identityAvailable === false) return false;
  if (replay.mode === "free") return sameProjectLocator(replay.project, currentProject.value)
    && Boolean(selected.intent.available || selected.intent.fields.some((field) => field.needsInput));
  const identity = replay.mode === "request" ? replay.locator : replay.case;
  if (props.restoreFree && (!identity || !sameProjectLocator(identity,currentProject.value))) return false;
  const template = replay.mode === "request" ? replay.requestTemplate ?? replay.request : replay.requestTemplate;
  return Boolean(identity && template && (selected.intent.available || selected.intent.fields.some((field) => field.needsInput)));
});
const canReplaySelected = computed(() => {
  if (wrongProject.value) return false;
  const replay = record.value?.result.replay;
  const selected = record.value;
  if (!selected || !replay || selected.result.identityAvailable === false || replay.identityAvailable === false) return false;
  if (replay.mode === "case") {
    const source = selected.formatVersion === 1
      ? selected.result.mode === "case" ? selected.result.locator : null
      : selected.result.mode === "case" && selected.result.source?.sourceKind === "asset"
        ? selected.result.source.locator
        : null;
    return Boolean(source && replay.case?.caseId
      && source.workspaceId === replay.case.workspaceId
      && source.groupId === replay.case.groupId
      && source.projectId === replay.case.projectId
      && source.collectionId === replay.case.collectionId
      && source.apiId === replay.case.apiId
      && JSON.stringify(source.folderIds) === JSON.stringify(replay.case.folderIds));
  }
  if (!replay.available) return false;
  if (replay.mode === "free") return sameProjectLocator(replay.project, currentProject.value) && !replay.fields.some((field) => field.needsInput);
  if (replay.mode === "request") return !replay.fields.some((field) => field.needsInput);
  return false;
});
const freeSourceMatchesCurrentProject = computed(() => {
  const replay = record.value?.result.replay;
  return replay?.mode === "free" && sameProjectLocator(replay.project, currentProject.value);
});
const hasActiveFilter = computed(() => !!(projectId.value || apiId.value || searchText.value.trim()
  || method.value.trim() || resultFilter.value || sourceFilter.value || fromDate.value || toDate.value));
const filtered = computed(()=>Object.entries(props.history.filter).some(([key,value])=>key!=="limit"&&key!=="offset"&&!!value));

let returning = false;
async function returnToRecord(reading:{id:string;exchange:number;scroll:number}) {
  returning = true;
  await nextTick();
  returning = false;
  if (!props.open || record.value?.historyId!==reading.id) return;
  selectedExchangeOrder.value=reading.exchange;
  await nextTick();
  if (detailPane.value) detailPane.value.scrollTop=reading.scroll;
  detailPane.value?.querySelector<HTMLElement>('[data-testid="debug-history-restore"]')?.focus({preventScroll:true});
}
function reading(id:string,order:number) {
  return props.open && record.value?.historyId===id && selectedExchange.value?.order===order;
}
defineExpose({returnToRecord,reading});
watch(() => props.open, (open) => {
  if (!open) return;
  if (returning) return;
  const saved=props.history.filter;
  searchText.value=saved.text ?? "";
  method.value=saved.method ?? "";
  resultFilter.value=saved.result ?? "";
  sourceFilter.value=saved.sourceKind ?? "";
  projectId.value=saved.projectId ?? "";
  apiId.value=saved.apiId ?? "";
  fromDate.value=toLocalDateTime(saved.from);
  toDate.value=toLocalDateTime(saved.to);
  void props.history.load();
  restoreResult.value = null;
});

async function applyFilters() {
  const from = parseLocalDateTime(fromDate.value);
  const to = parseLocalDateTime(toDate.value);
  if (from === null || to === null || (from && to && Date.parse(from) > Date.parse(to))) {
    props.history.error = t("debugLoop.invalidDateRange");
    return;
  }
  props.history.error = null;
  props.history.filter = {
    limit: 50,
    offset: 0,
    ...(projectId.value ? { projectId: projectId.value } : {}),
    ...(apiId.value ? { apiId: apiId.value } : {}),
    ...(sourceFilter.value ? { sourceKind: sourceFilter.value as "asset" | "free" | "unavailable" } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(searchText.value.trim() ? { text: searchText.value.trim() } : {}),
    ...(method.value.trim() ? { method: method.value.trim() } : {}),
    ...(resultFilter.value ? { result: resultFilter.value as "passed" | "failed" | "aborted" } : {}),
  };
  await props.history.refresh(true);
}

function scopeToCurrentProject() {
  if (!currentProjectId.value) return;
  projectId.value = currentProjectId.value;
  apiId.value = "";
}

function scopeToCurrentApi() {
  if (!currentProjectId.value || !currentApiId.value) return;
  projectId.value = currentProjectId.value;
  apiId.value = currentApiId.value;
}

function clearScope() {
  projectId.value = "";
  apiId.value = "";
}

/** 清除全部筛选条件（空态与工具栏共用同一入口）。 */
function clearFilters() {
  searchText.value = "";
  method.value = "";
  resultFilter.value = "";
  sourceFilter.value = "";
  fromDate.value = "";
  toDate.value = "";
  clearScope();
  return applyFilters();
}

function toLocalDateTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function parseLocalDateTime(value: string): string | undefined | null {
  if (!value) return undefined;
  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString();
}

function restoredRequestLabel(request: { protocol: string; method?: string; baseUrl: string; path: string }) {
  const method = request.protocol === "websocket" ? "WebSocket" : request.method;
  return [method, request.baseUrl + request.path].filter(Boolean).join(" ");
}

function sameProjectLocator(left: ProjectLocator | null | undefined, right: ProjectLocator | null | undefined): boolean {
  return !!left && !!right && left.workspaceId === right.workspaceId && left.groupId === right.groupId && left.projectId === right.projectId;
}

async function openRecord(item: DebugHistorySummary) {
  selectedExchangeOrder.value = null;
  restoreResult.value = null;
  await props.history.openRecord(item.historyId);
  selectedExchangeOrder.value = exchanges.value.find((exchange) => exchange.intent?.available || exchange.intent?.fields.some((field) => field.needsInput))?.order ?? exchanges.value[0]?.order ?? null;
}

async function deleteRecord() {
  if (!record.value || !window.confirm(t("debugLoop.deleteConfirm"))) return;
  busyAction.value = "delete";
  try { await props.history.deleteRecord(record.value.historyId); }
  finally { busyAction.value = ""; }
}

async function clearAll() {
  if (!window.confirm(t("debugLoop.clearAllConfirm"))) return;
  busyAction.value = "clear";
  props.history.error = null;
  try {
    const ids: string[] = [];
    let offset = 0;
    while (true) {
      const page = await props.api.debugHistoryList({ limit: 200, offset });
      ids.push(...page.items.map((item) => item.historyId));
      if (page.nextOffset === undefined || page.nextOffset <= offset) break;
      offset = page.nextOffset;
    }
    for (const historyId of ids) await props.api.debugHistoryDelete(historyId);
    props.history.selected = null;
    await props.history.refresh(true);
  } catch (error) {
    props.history.error = error instanceof Error ? error.message : String(error);
  } finally { busyAction.value = ""; }
}

async function restoreSelected() {
  if (!record.value || !selectedExchange.value) return;
  const restoredIdentity = { historyId: record.value.historyId, exchangeOrder: selectedExchange.value.order };
  const replay = record.value.result.replay;
  if (replay.mode === "free") {
    if (!replay.project || !props.restoreFree || !sameProjectLocator(replay.project, currentProject.value)) return;
    busyAction.value = "restore";
    try {
      const restored = await props.restoreFree({ historyId: record.value.historyId, exchangeOrder: selectedExchange.value.order, project: replay.project, scroll:detailPane.value?.scrollTop });
      if (restored) restoreResult.value = { ...restoredIdentity, ...restored };
    } catch (error) {
      props.history.error = error instanceof Error ? error.message : String(error);
    } finally { busyAction.value = ""; }
    return;
  }
  const identity = replay.mode === "request" ? replay.locator : replay.case;
  if (!identity) return;
  const locator = { workspaceId: identity.workspaceId, groupId: identity.groupId, projectId: identity.projectId,
    collectionId: identity.collectionId, folderIds: [...identity.folderIds], apiId: identity.apiId };
  busyAction.value = "restore";
  try {
    if (props.restoreFree) {
      if (!currentProject.value || !sameProjectLocator(locator,currentProject.value)) return;
      const restored = await props.restoreFree({ ...restoredIdentity, project:currentProject.value,expected:locator,scroll:detailPane.value?.scrollTop });
      if (restored) restoreResult.value = { ...restoredIdentity, ...restored };
      return;
    }
    const restored = await props.debug.restoreHistory(
      { historyId: record.value.historyId, exchangeOrder: selectedExchange.value.order }, locator, props.editor,
      () => !(props.editor.dirty || props.editor.isProjectDirty({ workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId }, props.editor.sessions[props.editor.activeKey ?? ""]?.root ?? ""))
        || window.confirm(t("debugLoop.restoreDirtyConfirm")),
    );
    if (!restored) return;
    restoreResult.value = { ...restoredIdentity, sourceChanged: restored.sourceChanged, sourceAvailable: restored.sourceAvailable };
  } catch (error) {
    props.history.error = error instanceof Error ? error.message : String(error);
  } finally { busyAction.value = ""; }
}

async function replaySelected() {
  if (!record.value) return;
  const replay = record.value.result.replay;
  if (replay.mode === "free") {
    if (!replay.project || !props.replayFree || !sameProjectLocator(replay.project, currentProject.value) || !replay.draftId) return;
    busyAction.value = "replay";
    try {
      await props.replayFree({ historyId: record.value.historyId, exchangeOrder: selectedExchange.value?.order ?? 0, project: replay.project, draftId: replay.draftId });
    } catch (error) {
      props.history.error = error instanceof Error ? error.message : String(error);
    } finally { busyAction.value = ""; }
    return;
  }
  const identity = replay.mode === "request" ? replay.locator : replay.case;
  if (!identity) return;
  const locator = { workspaceId: identity.workspaceId, groupId: identity.groupId, projectId: identity.projectId,
    collectionId: identity.collectionId, folderIds: [...identity.folderIds], apiId: identity.apiId };
  busyAction.value = "replay";
  try { await props.debug.replay(record.value.historyId, props.editor, locator); }
  catch (error) { props.history.error = error instanceof Error ? error.message : String(error); }
  finally { busyAction.value = ""; }
}

async function savePreferences() {
  busyAction.value = "preferences";
  await props.history.updatePreferences({ ...props.history.preferences });
  busyAction.value = "";
}
</script>

<template>
  <a-modal :open="open" centered :title="t('debugLoop.historyTitle')" :footer="null" width="min(1120px, calc(100vw - 32px))"
    :keyboard="!ai?.drawerOpen && !ai?.configDialogOpen" :mask-closable="!ai?.drawerOpen && !ai?.configDialogOpen"
    :focus-trigger-after-close="false" :after-close="() => emit('after-close')" @cancel="emit('close')">
    <div class="history" data-testid="debug-history" :inert="!!ai?.drawerOpen || !!ai?.configDialogOpen">
      <section class="toolbar" data-testid="debug-history-toolbar">
        <div class="toolbar-filters">
          <a-input v-model:value="searchText" allow-clear :placeholder="t('debugLoop.searchHistory')" data-testid="debug-history-search" @press-enter="applyFilters" />
          <a-input v-model:value="method" allow-clear :placeholder="t('debugLoop.methodFilter')" data-testid="debug-history-method" @press-enter="applyFilters" />
          <a-select v-model:value="sourceFilter" allow-clear :placeholder="t('debugLoop.sourceFilter')" :options="[{label:t('debugLoop.assetSource'),value:'asset'},{label:t('debugLoop.freeSource'),value:'free'},{label:t('debugLoop.unavailableSource'),value:'unavailable'}]" data-testid="debug-history-source-filter" />
          <a-select v-model:value="resultFilter" allow-clear :placeholder="t('debugLoop.resultFilter')" :options="[{label:t('debugLoop.passed'),value:'passed'},{label:t('debugLoop.failed'),value:'failed'},{label:t('debugLoop.aborted'),value:'aborted'}]" data-testid="debug-history-result-filter" />
          <label class="date-filter">{{ t("debugLoop.from") }} <input v-model="fromDate" type="datetime-local" data-testid="debug-history-from" /></label>
          <label class="date-filter">{{ t("debugLoop.to") }} <input v-model="toDate" type="datetime-local" data-testid="debug-history-to" /></label>
        </div>
        <div class="toolbar-actions">
          <a-button :disabled="!currentProjectId" data-testid="debug-history-current-project" @click="scopeToCurrentProject">{{ t("debugLoop.currentProject") }}</a-button>
          <a-button :disabled="!currentProjectId || !currentApiId" data-testid="debug-history-current-api" @click="scopeToCurrentApi">{{ t("debugLoop.currentApi") }}</a-button>
          <a-button data-testid="debug-history-all-scope" @click="clearScope">{{ t("debugLoop.allScopes") }}</a-button>
          <a-button type="primary" data-testid="debug-history-filter" @click="applyFilters">{{ t("debugLoop.filter") }}</a-button>
          <a-button v-if="(filtered || hasActiveFilter) && (history.loading || history.items.length)" data-testid="debug-history-reset" @click="clearFilters">{{ t("debugLoop.clearFilters") }}</a-button>
          <a-button :loading="busyAction === 'clear'" danger data-testid="debug-history-clear" @click="clearAll">{{ t("debugLoop.clearHistory") }}</a-button>
        </div>
      </section>
      <a-alert v-if="history.error" type="error" show-icon :message="history.error" data-testid="debug-history-error" />
      <a-alert v-for="(diagnostic, index) in history.diagnostics" :key="`${diagnostic.code}-${index}`" type="warning" show-icon :message="diagnostic.message" :data-testid="`debug-history-diagnostic-${diagnostic.code}`" />
      <div class="history-columns">
        <section class="history-list" :aria-label="t('debugLoop.historyTitle')">
          <div v-if="history.items.length === 0 && !history.loading" class="list-empty">
            <HistoryOutlined class="empty-icon" />
            <p>{{ t(filtered?"debugLoop.noMatches":"debugLoop.noHistory") }}</p>
            <button v-if="filtered||hasActiveFilter" type="button" class="empty-action" data-testid="debug-history-clear-filters" @click="clearFilters">{{ t("debugLoop.clearFilters") }}</button>
          </div>
          <button v-for="item in history.items" :key="item.historyId" type="button" class="history-row" :aria-current="record?.historyId === item.historyId ? 'true' : undefined" :data-testid="`history-${item.historyId}`" @click="openRecord(item)">
            <span class="row-time">{{ formatTimeShort(item.createdAt) }}</span>
            <span class="method-badge" :class="methodTone(item.method ?? item.mode)">{{ (item.method ?? item.mode ?? "").toUpperCase() }}</span>
            <span class="row-name">{{ itemName(item) }}<template v-if="item.rowIndex!==undefined"> · {{ t("quality.oneRow",{n:item.rowIndex+1}) }}</template></span>
            <span class="row-count" :title="t('debugLoop.historyCount', { passed: item.passed, total: item.total })">{{ item.passed }}/{{ item.total }}</span>
            <span class="result-pill" :class="resultTone(item.result)">{{ t(`debugLoop.${item.result}`) }}</span>
          </button>
          <a-button v-if="history.nextOffset !== null" block :loading="history.loading" data-testid="debug-history-load-more" @click="history.loadMore()">{{ t("debugLoop.loadMore") }}</a-button>
        </section>
        <section ref="detailPane" class="history-detail" data-testid="debug-history-detail" tabindex="0">
          <template v-if="record">
            <div class="detail-head">
              <div class="detail-title">
                <span class="method-badge" :class="methodTone(selectedMethod)">{{ selectedMethod.toUpperCase() }}</span>
                <strong>{{ selectedSummary ? itemName(selectedSummary) : t("debugLoop.historyTitle") }}</strong>
              </div>
              <time v-if="selectedSummary" class="row-time" :datetime="selectedSummary.createdAt" :title="selectedSummary.createdAt">{{ localEventTime(selectedSummary.createdAt,locale) }}</time>
              <a-button size="small" danger :loading="busyAction === 'delete'" data-testid="debug-history-delete" @click="deleteRecord">{{ t("debugLoop.deleteRecord") }}</a-button>
            </div>
            <small class="history-id">#{{ record.historyId }}</small>
            <RecordedProtocol v-if="record.result.identityAvailable !== false && record.result.replay.identityAvailable !== false"
              :request="record.result.replay.requestTemplate" />
            <div class="detail-tools">
              <a-button v-if="currentProject" data-testid="collaboration-publish-debug" @click="shareRecord">{{ t('collaboration.publishToProject') }}</a-button>
              <a-button v-if="ai && currentProject" data-testid="ai-analyze-report" :disabled="ai.suggestLoading" @click="analyzeReport">{{ t('ai.analyzeReport') }}</a-button>
            </div>
            <div v-if="record.formatVersion === 2 && record.result.source.sourceKind === 'free'" class="history-source" data-testid="debug-history-free-source">
              <span>{{ t("debugLoop.freeSource") }}</span>
              <details :key="record.historyId"><summary>{{ t('debugLoop.sourceDetails') }}</summary>
                <div>{{ t('debugLoop.projectId') }} · {{ record.result.source.project.projectId }}</div>
                <div>{{ t('debugLoop.draftId') }} · {{ record.result.source.draftId }}</div>
              </details>
            </div>
            <a-alert v-if="record.result.identityAvailable === false || record.result.replay.identityAvailable === false" type="warning" :message="t('debugLoop.identityUnavailable')" />
            <a-alert v-if="currentSourceChanged || currentRestore?.sourceChanged" type="warning" :message="t('debugLoop.sourceChanged')" data-testid="debug-history-source-changed" />
            <a-alert v-if="record.result.replay.mode === 'free' && !freeSourceMatchesCurrentProject" type="warning" :message="t('debugLoop.switchToSourceProject')" data-testid="debug-history-switch-project" />
            <a-alert v-if="record.result.errorName === 'CredentialError' && record.result.error === 'credential-unavailable'"
              type="error" :message="t('onlineExecution.reasons.credential-unavailable')" />
            <a-alert v-else-if="requestFailure" type="error" :message="requestFailure" />
            <HistoryAssertions v-if="record.result.outcomes?.length" :outcomes="record.result.outcomes" />
            <div v-if="exchanges.length" class="exchange-select">
              <label>{{ t("debugLoop.exchange") }}</label>
              <a-select :value="selectedExchange?.order" :options="exchanges.map((item) => ({ label: `#${item.order} · ${t('debugLoop.transport.' + item.transportState)}${item.response ? ` · HTTP ${item.response.status}` : ''}`, value: item.order }))" data-testid="debug-history-exchange" @update:value="(value) => selectedExchangeOrder = value as number" />
            </div>
            <section v-if="selectedExchangeDisplay" :key="record.historyId + '/' + selectedExchangeDisplay.order" class="exchange-card"
              :aria-label="t('debugLoop.exchange')+' #'+selectedExchangeDisplay.order">
              <dl data-testid="debug-history-exchange-facts">
                <dt>{{ t('debugLoop.request') }}</dt><dd v-if="selectedExchangeDisplay.request" class="fact-request"><span class="method-badge" :class="methodTone(selectedExchangeDisplay.request.method)">{{ selectedExchangeDisplay.request.method }}</span> <code class="fact-url">{{ selectedExchangeDisplay.request.url }}</code></dd><dd v-else class="fact-muted">{{ t('onlineExecution.notCollected') }}</dd>
                <dt>{{ t('debugLoop.transportLabel') }}</dt><dd>{{ t('debugLoop.transport.' + selectedExchangeDisplay.transportState) }}</dd>
                <dt>{{ t('debugLoop.httpStatus') }}</dt><dd><span class="status-pill" :class="statusTone(selectedExchangeDisplay.response?.status)">{{ selectedExchangeDisplay.response ? 'HTTP ' + selectedExchangeDisplay.response.status : t('onlineExecution.notCollected') }}</span></dd>
                <dt>{{ t('debugLoop.elapsed') }}</dt><dd class="fact-number">{{ selectedExchangeDisplay.durationMs != null ? durationFormat.format(selectedExchangeDisplay.durationMs) + ' ms' : t('onlineExecution.notCollected') }}</dd>
                <template v-if="selectedExchangeDisplay.observation"><dt>{{ t('debugLoop.captureSource') }}</dt><dd>{{ t('debugLoop.observed.' + selectedExchangeDisplay.observation) }}</dd></template>
                <template v-if="selectedExchangeDisplay.failureCode || selectedExchangeDisplay.failureStage"><dt>{{ t('mockPanel.reason') }}</dt><dd>{{ [stageLabel(selectedExchangeDisplay.failureStage), selectedExchangeDisplay.failureCode].filter(Boolean).join(' · ') }}</dd></template>
              </dl>
              <details v-if="selectedExchangeDisplay.request?.body.kind === 'text'" class="raw-entry"><summary>{{ t('debugLoop.requestBody') }}</summary><pre>{{ selectedExchangeDisplay.request.body.text }}</pre></details>
              <details v-if="selectedExchangeDisplay.response?.body.kind === 'text'" class="raw-entry"><summary>{{ t('debugLoop.responseBody') }}</summary><pre>{{ selectedExchangeDisplay.response.body.text }}</pre></details>
              <details class="raw-entry" data-testid="debug-history-raw"><summary>{{ t('debugLoop.rawExchange') }}</summary><pre class="projected-exchange">{{ JSON.stringify(selectedExchangeDisplay, null, 2) }}</pre></details>
            </section>
            <p v-else class="note">{{ t("debugLoop.noExchange") }}</p>
            <section data-testid="debug-history-console">
              <h3>{{ t('debugLoop.console') }}</h3>
              <ExecutionConsole :key="record.historyId" :entries="record.result.console"
                :status="record.formatVersion === 2 ? record.result.consoleStatus : undefined"
                :omitted="record.formatVersion === 2 ? record.result.consoleOmitted : undefined" />
            </section>
            <p v-if="currentRestore && !currentRestore.sourceAvailable && debug.restoredPreview?.parentHistoryId !== record.historyId && debug.freeRestoredPreview?.parentHistoryId !== record.historyId" role="status">{{ t(record.result.replay.mode === 'free' ? 'debugLoop.freeSourceUnavailable' : 'debugLoop.sourceUnavailable') }}</p>
            <section v-if="currentRestore && !currentRestore.sourceAvailable && debug.restoredPreview?.parentHistoryId === record.historyId" class="restore-preview" data-testid="debug-history-readonly-restore">
              <a-alert type="warning" show-icon :message="t('debugLoop.sourceUnavailable')" />
              <strong>{{ restoredRequestLabel(debug.restoredPreview.request) }}</strong>
              <details><summary>{{ t('debugLoop.restoreDetails') }}</summary>
                <pre class="projected-exchange">{{ JSON.stringify(debug.restoredPreview.locator, null, 2) }}</pre>
                <pre class="projected-exchange">{{ JSON.stringify(debug.restoredPreview.request, null, 2) }}</pre>
              </details>
              <div v-if="debug.restoredPreview.fields.some((field) => field.needsInput)" class="needs-input" data-testid="debug-history-pending-readonly">
                <span v-for="field in debug.restoredPreview.fields.filter((item) => item.needsInput)" :key="field.path">{{ field.path }} · {{ t('debugLoop.fieldState.' + field.status) }}</span>
              </div>
            </section>
            <section v-if="currentRestore && !currentRestore.sourceAvailable && debug.freeRestoredPreview?.parentHistoryId === record.historyId" class="restore-preview" data-testid="debug-history-free-readonly-restore">
              <a-alert type="warning" show-icon :message="t('debugLoop.freeSourceUnavailable')" />
              <strong>{{ restoredRequestLabel(debug.freeRestoredPreview.request) }}</strong>
              <details><summary>{{ t('debugLoop.restoreDetails') }}</summary>
                <pre class="projected-exchange">{{ JSON.stringify({project: debug.freeRestoredPreview.project, draftId: debug.freeRestoredPreview.draftId}, null, 2) }}</pre>
                <pre class="projected-exchange">{{ JSON.stringify(debug.freeRestoredPreview.request, null, 2) }}</pre>
              </details>
              <div v-if="debug.freeRestoredPreview.fields.some((field) => field.needsInput)" class="needs-input" data-testid="debug-history-free-pending-readonly">
                <span v-for="field in debug.freeRestoredPreview.fields.filter((item) => item.needsInput)" :key="field.path">{{ field.path }} · {{ t('debugLoop.fieldState.' + field.status) }}</span>
              </div>
            </section>
            <div v-if="debug.restoredTargetKey && debug.restoredParentHistoryId === record.historyId && hasPendingInput" class="needs-input" data-testid="debug-history-needs-input">
              <label v-for="field in debug.restoredFields.filter((item) => item.needsInput)" :key="field.path">
                <span>{{ field.path }} · {{ t('debugLoop.fieldState.' + field.status) }}</span>
                <a-input :data-testid="`restore-field-${field.path}`" @update:value="(value) => debug.repairRestoredField(field.path, value as string, editor)" />
              </label>
            </div>
            <p v-if="wrongProject" role="status">{{locale==="zh-CN"?"请切换到来源项目后再恢复或重放。":"Switch to the original project to restore or replay."}}</p>
            <div class="detail-actions">
              <a-button type="primary" :disabled="!canRestoreSelected" :loading="busyAction === 'restore'" data-testid="debug-history-restore" @click="restoreSelected">{{ record.result.replay.mode === 'free' ? t("debugLoop.restoreFreeRequest") : t("debugLoop.restoreRequest") }}</a-button>
              <a-button :disabled="!canReplaySelected" :loading="busyAction === 'replay'" data-testid="debug-history-replay" @click="replaySelected">{{ t("debugLoop.replay") }}</a-button>
            </div>
          </template>
          <div v-else class="detail-empty">
            <InboxOutlined class="empty-icon" />
            <p>{{ t("debugLoop.selectHistory") }}</p>
          </div>
        </section>
      </div>
      <section class="preferences" data-testid="debug-history-preferences">
        <h3>{{ t("debugLoop.historyPreferences") }}</h3>
        <label><input v-model="history.preferences.enabled" type="checkbox" data-testid="history-enabled" /> {{ t("debugLoop.historyEnabled") }}</label>
        <span v-if="!history.preferences.enabled" class="note">{{ t("debugLoop.historyPreferencesNote") }}</span>
        <label>{{ t("debugLoop.retentionDays") }} <a-input-number v-model:value="history.preferences.retentionDays" :min="1" :max="3650" data-testid="history-retention-days" /></label>
        <label>{{ t("debugLoop.maxRecords") }} <a-input-number v-model:value="history.preferences.maxRecords" :min="1" :max="10000" data-testid="history-max-records" /></label>
        <a-button size="small" :loading="busyAction === 'preferences'" data-testid="history-preferences-save" @click="savePreferences">{{ t("debugLoop.savePreferences") }}</a-button>
      </section>
    </div>
  </a-modal>
</template>

<style scoped>
.history { display: flex; flex-direction: column; gap: 10px; height: min(76vh, 900px); overflow: auto; min-width: 0; }
.history > *, .history-list > *, .history-detail > * { flex-shrink: 0; }
.toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.toolbar-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.date-filter { display: flex; align-items: center; gap: 6px; grid-column: span 2; white-space: nowrap; color: var(--text-muted); font-size: var(--font-size-sm); }
@media (min-width: 1080px) {
  .toolbar-filters { grid-template-columns: minmax(140px, 1.5fr) repeat(3, minmax(96px, 1fr)) repeat(2, minmax(235px, 2fr)); }
  .date-filter { grid-column: auto; }
}
@media (max-width: 650px) { .toolbar-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.date-filter input {
  min-width: 0;
  width: 100%;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--control-bg);
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-sm);
}
.date-filter input:hover:not(:focus) { border-color: var(--border-strong); }
.date-filter input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus-ring); }
.history-columns {
  flex: 1 1 0; min-height: 260px; display: grid; gap: 12px;
  grid-template-columns: minmax(320px, 2fr) minmax(400px, 3fr);
  grid-template-rows: minmax(0, 1fr);
}
.history-list, .history-detail {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.history-row {
  display: grid;
  grid-template-columns: 84px 52px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.history-row:hover { background: var(--hover); }
.history-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.history-row[aria-current="true"] {
  background: var(--accent-weak);
  border-color: var(--accent-border);
  box-shadow: inset 3px 0 var(--accent);
}
.row-time { color: var(--text-muted); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; white-space: nowrap; }
.row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-count { color: var(--text-muted); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; white-space: nowrap; }
.method-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  background: var(--subtle);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  font-weight: 600;
  letter-spacing: .02em;
  white-space: nowrap;
}
.method-get { color: var(--workbench-method-get); }
.method-post { color: var(--workbench-method-post); }
.method-put { color: var(--workbench-method-put); }
.method-patch { color: var(--workbench-method-patch); }
.method-delete { color: var(--workbench-method-delete); }
.method-other { color: var(--text-muted); }
.result-pill, .status-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: var(--radius-full);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}
.tone-pass { background: var(--pass-weak); color: var(--pass); }
.tone-fail { background: var(--fail-weak); color: var(--fail); }
.tone-warn { background: var(--warn-weak); color: var(--warn); }
.tone-info { background: var(--info-weak); color: var(--info); }
.tone-muted { background: var(--subtle); color: var(--text-muted); }
.list-empty, .detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 28px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-muted);
  text-align: center;
}
.list-empty p, .detail-empty p { margin: 0; }
.empty-icon { font-size: 20px; color: var(--text-subtle); }
.empty-action {
  min-height: 26px;
  padding: 3px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  color: var(--accent);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}
.empty-action:hover { border-color: var(--accent-border); background: var(--accent-weak); }
.empty-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.history-id { overflow-wrap:anywhere; color:var(--text-muted); }
.detail-title { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
.detail-title strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.history-detail h3 { margin: 0 0 5px; color: var(--text-secondary); font-size: 12px; }
.history-detail .execution-console { max-height: 230px; }
.exchange-select { display: flex; align-items: center; gap: 8px; }
.exchange-select label { color: var(--text-muted); font-size: var(--font-size-sm); min-width: 52px; }
.exchange-select :deep(.ant-select) { flex: 1; min-width: 0; }
.exchange-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}
.exchange-card dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 18px; margin: 0; }
.exchange-card dt { color: var(--text-muted); font-size: var(--font-size-sm); }
.exchange-card dd { margin: 0; overflow-wrap: anywhere; }
.fact-request { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.fact-url { font-family: var(--font-mono); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.fact-number { font-variant-numeric: tabular-nums; }
.fact-muted { color: var(--text-muted); }
.raw-entry summary, .restore-preview summary, .history-source summary {
  cursor: pointer;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}
.raw-entry summary:hover, .restore-preview summary:hover, .history-source summary:hover { color: var(--accent); }
.exchange-card pre, .projected-exchange {
  max-height: 230px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 8px;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
}
@media (max-width: 900px) {
  .history-columns {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(110px, 1fr) minmax(208px, 3fr);
    min-height: 330px;
  }
  .history-detail .execution-console { max-height: clamp(120px, 18vh, 230px); }
}
.needs-input { display: flex; flex-direction: column; gap: 6px; }
.needs-input label { display: flex; align-items: center; gap: 8px; }
.needs-input span { min-width: 150px; color: var(--text-muted); font-size: var(--font-size-sm); }
.history-source {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
  font-size: var(--font-size-sm);
}
.detail-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.preferences {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.preferences h3 { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.preferences label { display: flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: var(--font-size-sm); }
.preferences :deep(.ant-input-number) { width: 104px; }
.note { color: var(--text-muted); font-size: var(--font-size-sm); }
</style>
