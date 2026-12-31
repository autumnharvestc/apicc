<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { InboxOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import { MockProjectConfigSchema, MockRuleSchema } from "@apitern/core/schema";
import type { ComponentAsset, MockProjectConfig, MockRule, ResponseDefinition } from "@apitern/core";
import type { ApiccApi, ApiDetail } from "../../../shared/types.js";
import type { LocalApiTreeNodeDTO, LocalTreeNodeDTO } from "../../../shared/tree-dto.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { MockStatus } from "../../../shared/mock.js";
import { projectSessionKey } from "../stores/localIdentity.js";

type ConditionEditor = { source: "path" | "query" | "header" | "body"; op: "equals" | "exists"; name: string; type: "string" | "number" | "boolean" | "null"; value: string };
type RuleEditor = { id: string; originalId?: string; enabled: boolean; contractId: string; responseBindingId: string; mediaType: string; source: "example" | "schema" | "literal"; exampleBindingId: string; text: string; delayMs: string; status: string; conditions: ConditionEditor[] };
type MockDraft = { changed?:boolean; text: string; revision: string; port: number; ruleEditor?: RuleEditor };
const props = withDefaults(defineProps<{
  api: ApiccApi; root?: string; locator: ProjectLocator; readOnly?: boolean;
  active?: boolean; draftMemory?: MockDraft | null; embedded?: boolean;
  beginSave?: (key: string) => () => void;
}>(), { active: true });
const emit = defineEmits<{ runtime: [key:string, status: MockStatus]; "new-free-request": []; draft: [value: MockDraft | null, key: string] }>();
const { t } = useI18n();
const state = ref<MockStatus | null>(null);
const draft = ref("");
const draftBaseRevision = ref("");
const port = ref(0);
const busy = ref<string | null>(null);
const refreshing = ref(false);
const error = ref("");
let errorOrigin: "status" | "action" | null = null;
const feedback = ref("");
const ruleEditor = ref<RuleEditor | null>(null);
const ruleError = ref("");
const catalogError = ref("");
const catalogLoading = ref(false);
const apiChoices = ref<LocalApiTreeNodeDTO[]>([]);
const selectedDetail = ref<ApiDetail | null>(null);
const components = ref<ComponentAsset[]>([]);
const resolvedResponseNames = ref<Record<string, string>>({});
const resolvedExampleNames = ref<Record<string, string>>({});
let ruleGeneration = 0;
let contextGeneration = 0;
const refreshes = new Map<number, PanelContext>();
let refreshTimer: ReturnType<typeof setInterval> | undefined;

type PanelContext = {
  key: string;
  generation: number;
  locator: ProjectLocator;
  api: ApiccApi;
};

const contextKey = computed(() => projectSessionKey(props.root ?? "", props.locator));
const savedText = (config: MockStatus["config"]): string => JSON.stringify(config ?? { formatVersion: 1, seed: "apitern-mock", enabledContractIds: [], rules: [] }, null, 2);
const hasUnsavedDraft = computed(() => !!state.value && (!!ruleEditor.value || !state.value.config || draft.value !== savedText(state.value.config)));
const draftIsStale = computed(() => hasUnsavedDraft.value && !!draftBaseRevision.value
  && draftBaseRevision.value !== state.value?.sourceProjectRevision);

const parsedConfig = computed(() => {
  try { return MockProjectConfigSchema.safeParse(JSON.parse(draft.value)); }
  catch { return { success: false as const, error: null }; }
});
const addressUrl = computed(() => {
  const address = state.value?.address;
  if (!address) return "";
  const host = address.address.includes(":") ? `[${address.address}]` : address.address;
  return `http://${host}:${address.port}`;
});
const canReload = computed(() => !!state.value?.address && ["running", "invalid"].includes(state.value.status));
let refreshAfterOperation = false;
const canEditRules = computed(() => props.active && !!state.value && !props.readOnly && !busy.value && parsedConfig.value.success && !draftIsStale.value);
const responses = computed(() => (selectedDetail.value?.api.contract.responses ?? []).flatMap(binding => {
  const response = binding.kind === "inline" ? binding : components.value.find(item => item.id === binding.componentId && item.kind === "response");
  const definition: ResponseDefinition | undefined = response?.kind === "response" ? response.definition : response?.kind === "inline" ? response : undefined;
  return definition ? [{ id: binding.id, definition }] : [];
}));
const selectedResponse = computed(() => responses.value.find(item => item.id === ruleEditor.value?.responseBindingId)?.definition);
const mediaTypes = computed(() => Object.keys(selectedResponse.value?.content ?? {}));
const examples = computed(() => (selectedResponse.value?.content[ruleEditor.value?.mediaType ?? ""]?.examples ?? []).flatMap(binding => {
  if (binding.kind === "inline") return [{ id: binding.id, name: binding.name, value: binding.value }];
  const component = components.value.find(item => item.id === binding.componentId && item.kind === "example");
  return component?.kind === "example" ? [{ id: binding.id, name: component.name, value: component.definition.value }] : [];
}));
const shortIdentity = (id: string) => id.length > 20 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id;
function responseName(rule: MockRule) {
  return resolvedResponseNames.value[`${rule.contractId}/${rule.responseBindingId}`] || shortIdentity(rule.responseBindingId);
}
function exampleName(rule: MockRule) {
  if (rule.source.kind !== "example") return "";
  const id = rule.source.exampleBindingId;
  return resolvedExampleNames.value[`${rule.contractId}/${rule.responseBindingId}/${rule.mediaType}/${id}`] || shortIdentity(id);
}

function currentRule(generation: number, context: PanelContext) { return generation === ruleGeneration && isCurrent(context) && !!ruleEditor.value; }
function projectApiChoices(tree: LocalTreeNodeDTO, context: PanelContext): LocalApiTreeNodeDTO[] {
  const choices: LocalApiTreeNodeDTO[] = [];
  const visit = (node: LocalTreeNodeDTO) => {
    if (node.source === "local" && node.kind === "api" && node.protocol !== "websocket"
      && node.locator.workspaceId === context.locator.workspaceId && node.locator.groupId === context.locator.groupId && node.locator.projectId === context.locator.projectId) choices.push(node);
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree); return choices;
}
async function loadRuleNames() {
  const context = captureContext(), generation = ruleGeneration;
  // Legacy component previews may provide only the Mock host methods.
  if (typeof context.api.treeGet !== "function") return;
  try { const tree = await context.api.treeGet(); if (isCurrent(context) && generation === ruleGeneration) apiChoices.value = projectApiChoices(tree, context); } catch { /* Editing offers a visible retry; status/log reads remain usable. */ }
}
async function loadCatalog(generation = ruleGeneration): Promise<void> {
  const context = captureContext();
  if (!currentRule(generation, context)) return;
  catalogLoading.value = true; catalogError.value = "";
  try {
    const tree = await context.api.treeGet();
    if (!currentRule(generation, context)) return;
    apiChoices.value = projectApiChoices(tree, context);
    if (ruleEditor.value?.contractId) await loadContract(false, generation);
  } catch {
    if (currentRule(generation, context)) catalogError.value = t("mockEditor.catalogFailed");
  } finally { if (currentRule(generation, context)) catalogLoading.value = false; }
}
async function loadContract(reset = true, generation = ++ruleGeneration): Promise<void> {
  const context = captureContext(), id = ruleEditor.value?.contractId;
  if (!id || !currentRule(generation, context)) return;
  selectedDetail.value = null; components.value = []; ruleError.value = ""; catalogError.value = "";
  const node = apiChoices.value.find(item => item.locator.apiId === id);
  if (!node) { catalogError.value = t("mockEditor.missing"); return; }
  catalogLoading.value = true;
  try {
    const [detail, assets] = await Promise.all([context.api.apiGet(node.locator), context.api.componentList(context.locator)]);
    if (!currentRule(generation, context) || ruleEditor.value?.contractId !== id) return;
    if (detail.api.contract.id !== id || detail.locator.workspaceId !== context.locator.workspaceId || detail.locator.groupId !== context.locator.groupId || detail.locator.projectId !== context.locator.projectId) throw Error("scope mismatch");
    selectedDetail.value = detail; components.value = assets;
    for (const response of responses.value) {
      resolvedResponseNames.value[`${id}/${response.id}`] = response.definition.description || response.definition.status;
      for (const [mediaType, content] of Object.entries(response.definition.content)) for (const binding of content.examples) {
        const name = binding.kind === "inline" ? binding.name : assets.find(item => item.id === binding.componentId && item.kind === "example")?.name;
        if (name) resolvedExampleNames.value[`${id}/${response.id}/${mediaType}/${binding.id}`] = name;
      }
    }
    if (reset) {
      ruleEditor.value.responseBindingId = responses.value[0]?.id ?? "";
      selectResponse();
    }
  } catch { if (currentRule(generation, context)) catalogError.value = t("mockEditor.catalogFailed"); }
  finally { if (currentRule(generation, context)) catalogLoading.value = false; }
}
function selectResponse() {
  if (!ruleEditor.value) return;
  ruleEditor.value.mediaType = mediaTypes.value[0] ?? "";
  selectMediaType();
}
function selectMediaType() {
  if (!ruleEditor.value) return;
  ruleEditor.value.exampleBindingId = examples.value[0]?.id ?? "";
  ruleEditor.value.source = examples.value.length ? "example" : selectedResponse.value?.content[ruleEditor.value.mediaType]?.schema ? "schema" : "literal";
}
function editRule(rule?: MockRule) {
  if (!canEditRules.value || ruleEditor.value || (!rule && parsedConfig.value.success && parsedConfig.value.data.rules.length >= 256)) return;
  const generation = ++ruleGeneration;
  selectedDetail.value = null; ruleError.value = ""; catalogError.value = "";
  ruleEditor.value = rule ? {
    id: rule.id, originalId: rule.id, enabled: rule.enabled, contractId: rule.contractId, responseBindingId: rule.responseBindingId, mediaType: rule.mediaType,
    source: rule.source.kind, exampleBindingId: rule.source.kind === "example" ? rule.source.exampleBindingId : "", text: rule.source.kind === "literal" ? rule.source.text : "",
    delayMs: String(rule.delayMs), status: rule.status === undefined ? "" : String(rule.status),
    conditions: rule.conditions.map(condition => ({ source: condition.source, op: condition.op, name: condition.source === "body" ? condition.pointer : condition.name,
      type: condition.op === "equals" && condition.source === "body" ? condition.value === null ? "null" : typeof condition.value as "string" | "number" | "boolean" : "string",
      value: condition.op === "equals" ? String(condition.value) : "" })),
  } : { id: crypto.randomUUID(), enabled: true, contractId: "", responseBindingId: "", mediaType: "", source: "literal", exampleBindingId: "", text: "", delayMs: "0", status: "", conditions: [] };
  void loadCatalog(generation);
}
function cancelRule() { if (busy.value) return; ruleGeneration++; ruleEditor.value = null; selectedDetail.value = null; catalogError.value = ""; ruleError.value = ""; catalogLoading.value = false; }
function changeRules(change: (config: MockProjectConfig) => void) {
  if (!canEditRules.value || ruleEditor.value || !parsedConfig.value.success) return;
  const config = structuredClone(parsedConfig.value.data); change(config); draft.value = savedText(config);
}
function moveRule(id: string, direction: number) { changeRules(config => { const index = config.rules.findIndex(rule => rule.id === id), target = index + direction; if (index < 0 || target < 0 || target >= config.rules.length) return; const [rule] = config.rules.splice(index, 1); config.rules.splice(target, 0, rule!); }); }
function readRule(): MockRule | undefined {
  const editor = ruleEditor.value;
  ruleError.value = "";
  const invalid = (key: string) => { ruleError.value = t(`mockEditor.${key}`); return undefined; };
  if (!editor || !selectedDetail.value || catalogLoading.value || catalogError.value) return invalid("contractInvalid");
  if (!selectedResponse.value || !mediaTypes.value.includes(editor.mediaType)) return invalid("responseInvalid");
  if (editor.source === "example" && !examples.value.some(item => item.id === editor.exampleBindingId)) return invalid("exampleInvalid");
  const request = selectedDetail.value.api.contract.request;
  const essence = editor.mediaType.split(";", 1)[0]!.trim().toLowerCase();
  const json = essence === "application/json" || essence.endsWith("+json");
  if (editor.source === "schema" && !json) return invalid("textSchemaInvalid");
  if (editor.source === "schema" && !selectedResponse.value.content[editor.mediaType]?.schema) return invalid("schemaInvalid");
  if (request.protocol === "soap" && (json || editor.source === "schema")) return invalid("soapInvalid");
  if (editor.source === "example" && !json && typeof examples.value.find(item => item.id === editor.exampleBindingId)?.value !== "string") return invalid("exampleTextInvalid");
  const status = editor.status.trim() === "" ? undefined : Number(editor.status);
  if (status !== undefined && (!Number.isInteger(status) || status < 100 || status > 599) || status === undefined && !/^[1-5][0-9]{2}$/u.test(selectedResponse.value.status)) return invalid("statusInvalid");
  const delay = Number(editor.delayMs);
  if (editor.delayMs.trim() === "" || !Number.isInteger(delay) || delay < 0 || delay > 30000) return invalid("delayInvalid");
  const pathNames = request.protocol === "websocket" ? [] : [...request.path.matchAll(/\{([^{}]+)\}/gu)].map(match => match[1]);
  if (editor.conditions.some(condition => condition.source === "path" && !pathNames.includes(condition.name))) return invalid("pathInvalid");
  if (editor.conditions.some(condition => condition.source === "header" && !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u.test(condition.name))) return invalid("headerInvalid");
  if (editor.conditions.some(condition => condition.source === "body" && request.protocol === "soap")) return invalid("soapInvalid");
  const conditions = editor.conditions.map(condition => {
    const key = condition.source === "body" ? { pointer: condition.name } : { name: condition.name };
    if (condition.op === "exists") return { source: condition.source, op: condition.op, ...key };
    let value: string | number | boolean | null = condition.value;
    if (condition.source === "body") {
      if (condition.type === "null") value = null;
      if (condition.type === "number") value = condition.value.trim() === "" ? NaN : Number(condition.value);
      if (condition.type === "boolean") value = condition.value === "true" ? true : condition.value === "false" ? false : NaN;
    }
    return { source: condition.source, op: condition.op, ...key, value };
  });
  if (editor.conditions.some(condition => condition.source === "body" && condition.name !== "" && (!condition.name.startsWith("/") || /~(?![01])/u.test(condition.name)))) return invalid("pointerInvalid");
  if (editor.source === "literal" && json) { try { JSON.parse(editor.text); } catch { return invalid("literalInvalid"); } }
  const parsed = MockRuleSchema.safeParse({ id: editor.id, enabled: editor.enabled, contractId: editor.contractId, responseBindingId: editor.responseBindingId,
    mediaType: editor.mediaType, source: editor.source === "literal" ? { kind: "literal", text: editor.text } : editor.source === "example" ? { kind: "example", exampleBindingId: editor.exampleBindingId } : { kind: "schema" },
    delayMs: editor.delayMs.trim() === "" ? NaN : Number(editor.delayMs), ...(editor.status.trim() === "" ? {} : { status: Number(editor.status) }), conditions });
  return parsed.success ? parsed.data : invalid("conditionInvalid");
}

function captureContext(): PanelContext {
  return {
    key: contextKey.value,
    generation: contextGeneration,
    locator: { workspaceId: props.locator.workspaceId, groupId: props.locator.groupId, projectId: props.locator.projectId },
    api: props.api,
  };
}

function isCurrent(context: PanelContext): boolean {
  return context.generation === contextGeneration && context.key === contextKey.value;
}

function adopt(next: MockStatus, context: PanelContext, resetDraft = false): void {
  if (!isCurrent(context)) return;
  const preserveDraft = hasUnsavedDraft.value || (!state.value && !!draftBaseRevision.value);
  state.value = next;
  emit("runtime", context.key, next);
  if (resetDraft || !preserveDraft) {
    draft.value = savedText(next.config);
    draftBaseRevision.value = next.sourceProjectRevision;
  }
}

async function refresh(context = captureContext(), explicit = false): Promise<void> {
  if (!props.active || !isCurrent(context)) return;
  if (busy.value) return;
  if (refreshes.has(context.generation)) return;
  refreshes.set(context.generation, context);
  refreshing.value = true;
  if (explicit || errorOrigin === "status") { error.value = ""; errorOrigin = null; }
  try {
    const next = await context.api.mockGet(context.locator);
    if (props.active && refreshes.get(context.generation) === context) adopt(next, context);
  } catch (cause) {
    if (props.active && isCurrent(context) && refreshes.get(context.generation) === context) {
      if (errorOrigin !== "action") { error.value = cause instanceof Error ? cause.message : String(cause); errorOrigin = "status"; }
    }
  } finally {
    if (refreshes.get(context.generation) === context) {
      if (isCurrent(context)) refreshing.value = false;
      refreshes.delete(context.generation);
    }
  }
}

watch(contextKey, () => {
  contextGeneration += 1;
  ruleGeneration += 1;
  ruleEditor.value = props.draftMemory?.ruleEditor ? JSON.parse(JSON.stringify(props.draftMemory.ruleEditor)) : null;
  selectedDetail.value = null; apiChoices.value = []; components.value = []; ruleError.value = ""; catalogError.value = ""; catalogLoading.value = false;
  resolvedResponseNames.value = {}; resolvedExampleNames.value = {};
  state.value = null;
  draft.value = props.draftMemory?.text ?? "";
  draftBaseRevision.value = props.draftMemory?.revision ?? "";
  port.value = props.draftMemory?.port ?? 0;
  busy.value = null;
  refreshing.value = false;
  error.value = "";
  errorOrigin = null;
  feedback.value = "";
  refreshAfterOperation = false;
  void refresh(captureContext());
  if (ruleEditor.value) void loadCatalog(); else void loadRuleNames();
}, { immediate: true });
watch([draft, draftBaseRevision, port, state, ruleEditor], () => {
  // Cached revision is a recovery boundary, not proof of a current saved state.
  // Cancellation must still reach the owner if the first status read failed.
  if (!state.value && !draftBaseRevision.value) return;
  emit("draft", !state.value || hasUnsavedDraft.value || port.value !== 0
    ? { text: draft.value, revision: draftBaseRevision.value, port: port.value, changed: !!ruleEditor.value || (state.value ? draft.value!==savedText(state.value.config) : !!props.draftMemory?.changed), ...(ruleEditor.value ? { ruleEditor: JSON.parse(JSON.stringify(ruleEditor.value)) } : {}) }
    : null, contextKey.value);
}, { deep: true, flush: "sync" });

async function runOperation(
  kind: string,
  invoke: (context: PanelContext, current: MockStatus) => Promise<MockStatus>,
  resetDraft = false,
): Promise<boolean> {
  const context = captureContext();
  const current = state.value;
  if (!props.active || props.readOnly || busy.value || !current || !isCurrent(context)) return false;
  // A read started before a mutation cannot supersede its eventual receipt.
  refreshes.delete(context.generation);
  refreshing.value = false;
  busy.value = kind;
  const finishSave = kind === "save" ? props.beginSave?.(context.key) : undefined;
  error.value = "";
  errorOrigin = null;
  feedback.value = "";
  try {
    const next = await invoke(context, current);
    adopt(next, context, resetDraft);
    return isCurrent(context);
  } catch (cause) {
    if (isCurrent(context)) { error.value = cause instanceof Error ? cause.message : String(cause); errorOrigin = "action"; }
    return false;
  } finally {
    finishSave?.();
    if (isCurrent(context) && busy.value === kind) {
      busy.value = null;
      if (refreshAfterOperation) {
        refreshAfterOperation = false;
        void refresh(context);
      }
    }
  }
}

async function saveConfig(): Promise<void> {
  const parsed = parsedConfig.value;
  if (!canEditRules.value || !parsed.success) return;
  const config = structuredClone(parsed.data);
  const editor = ruleEditor.value;
  if (editor) {
    const rule = readRule();
    if (!rule) { ruleError.value ||= t("mockEditor.invalid"); return; }
    const index = editor.originalId ? config.rules.findIndex(item => item.id === editor.originalId) : -1;
    if (editor.originalId && index < 0) { ruleError.value = t("mockEditor.missing"); return; }
    if (index < 0) config.rules.push(rule); else config.rules[index] = rule;
    if (!config.enabledContractIds.includes(rule.contractId)) config.enabledContractIds.push(rule.contractId);
    if (!MockProjectConfigSchema.safeParse(config).success) { ruleError.value = t("mockEditor.invalid"); return; }
  }
  ruleError.value = "";
  const expectedRevision = draftBaseRevision.value;
  const saved = await runOperation("save", (context) => context.api.mockConfigSave({
    locator: context.locator,
    sourceProjectRevision: expectedRevision,
    config,
  }), true);
  if (saved && ruleEditor.value === editor) cancelRule();
}

async function start(): Promise<void> {
  if (!Number.isInteger(port.value) || port.value < 0 || port.value > 65_535) return;
  await runOperation("start", (context, current) => context.api.mockStart({
    locator: context.locator,
    sourceProjectRevision: current.sourceProjectRevision,
    port: port.value,
  }));
}

async function stop(): Promise<void> {
  await runOperation("stop", (context, current) => context.api.mockStop({
    locator: context.locator,
    sourceProjectRevision: current.sourceProjectRevision,
  }));
}

async function reload(): Promise<void> {
  if (!canReload.value) return;
  await runOperation("reload", (context, current) => context.api.mockReload({
    locator: context.locator,
    sourceProjectRevision: current.sourceProjectRevision,
  }));
}

function useSavedConfig(): void {
  if (!state.value) return;
  cancelRule();
  draft.value = savedText(state.value.config);
  draftBaseRevision.value = state.value.sourceProjectRevision;
  error.value = "";
  errorOrigin = null;
}

async function copyAddress(): Promise<void> {
  const context = captureContext();
  if (!addressUrl.value || !isCurrent(context)) return;
  try {
    await navigator.clipboard.writeText(addressUrl.value);
    if (isCurrent(context)) feedback.value = t("mockPanel.copied");
  } catch {
    if (isCurrent(context)) feedback.value = t("mockPanel.copyFailed");
  }
}

function stopPolling() {
  if (refreshTimer !== undefined) clearInterval(refreshTimer);
  refreshTimer = undefined;
}
watch(() => props.active, (active) => {
  stopPolling();
  if (!active) {
    refreshes.clear();
    refreshing.value = false;
    return;
  }
  if (busy.value) refreshAfterOperation = true;
  void refresh();
  refreshTimer = setInterval(() => { void refresh(); }, 2_000);
}, { immediate: true, flush: "sync" });
onBeforeUnmount(() => {
  contextGeneration += 1;
  stopPolling();
});
</script>

<template>
  <section class="mock-panel" data-testid="mock-panel">
    <header v-if="!embedded || state?.simulated" class="panel-head">
      <h3 v-if="!embedded">{{ t("mockPanel.title") }}</h3>
      <span v-if="state?.simulated" class="chip chip-info" data-testid="mock-simulated">{{ t("mockPanel.simulated") }}</span>
    </header>

    <section class="service-card">
      <div class="service-row">
        <p v-if="state" class="status-line" data-testid="mock-status" :data-status="state.status">
          <span class="status-pill" :class="'is-' + state.status">{{ t('desktopPresentation.mockStatus.' + state.status) }}</span>
          <span class="status-meta">{{ t("mockPanel.status") }} · {{ t("mockPanel.revision") }} <code class="mono">{{ state.sourceProjectRevision }}</code></span>
        </p>
        <p v-else class="status-line is-pending" role="status">{{ t("mockPanel.refreshing") }}</p>
        <div v-if="addressUrl" class="mock-address">
          <span class="address-label">{{ t("mockPanel.address") }}</span>
          <span data-testid="mock-address" class="address-value">{{ addressUrl }}</span>
          <button type="button" class="ghost-button" data-testid="mock-copy-address" :disabled="busy !== null" @click="copyAddress">{{ t("mockPanel.copyAddress") }}</button>
        </div>
      </div>

      <div class="mock-controls">
        <button type="button" class="primary" data-testid="mock-save" :disabled="props.readOnly || busy !== null || !state || !parsedConfig.success || draftIsStale" @click="saveConfig">{{ t("mockPanel.save") }}</button>
        <button v-if="hasUnsavedDraft" type="button" class="danger" data-testid="mock-use-saved" :disabled="busy !== null || !state" @click="useSavedConfig">{{ t("mockPanel.useSaved") }}</button>
        <label class="port-field">{{ t("mockPanel.port") }}<input v-model.number="port" data-testid="mock-port" type="number" min="0" max="65535" :disabled="props.readOnly || busy !== null || !state"></label>
        <button type="button" data-testid="mock-start" :disabled="props.readOnly || busy !== null || !state?.config" @click="start">{{ busy === 'start' ? t("mockPanel.starting") : t("mockPanel.start") }}</button>
        <button type="button" class="danger" data-testid="mock-stop" :disabled="props.readOnly || busy !== null || !state || state.status === 'stopped'" @click="stop">{{ t("mockPanel.stop") }}</button>
        <button type="button" data-testid="mock-reload" :disabled="props.readOnly || busy !== null || !canReload" @click="reload">{{ t("mockPanel.reload") }}</button>
        <button type="button" class="ghost-button" data-testid="mock-refresh" :disabled="busy !== null || refreshing" @click="refresh(captureContext(), true)">{{ refreshing ? t("mockPanel.refreshing") : t("mockPanel.refresh") }}</button>
        <button type="button" class="ghost-button" data-testid="mock-new-free-request" :disabled="!state" @click="emit('new-free-request')">{{ t("mockPanel.newFreeRequest") }}</button>
      </div>

      <div class="service-notes">
        <p v-if="hasUnsavedDraft" class="note note-warn" data-testid="mock-unsaved">{{ t("mockPanel.unsaved") }}</p>
        <p v-if="draftIsStale" class="note note-warn" data-testid="mock-stale-draft">{{ t("mockPanel.staleDraft") }}</p>
        <p v-if="state && !state.config" class="note">{{ t("mockPanel.noConfiguration") }}</p>
        <p v-if="feedback" class="note note-pass" role="status">{{ feedback }}</p>
      </div>
      <p v-if="error" class="mock-error" role="alert">{{ error }}</p>
      <ul v-if="state?.diagnostics.length" class="mock-diagnostics" data-testid="mock-diagnostics">
        <li v-for="(diagnostic, index) in state.diagnostics" :key="diagnostic.code + '-' + index" :class="'is-' + diagnostic.severity">
          <code>{{ diagnostic.code }}</code>
          <span class="diag-path">{{ diagnostic.path }}</span>
          <span class="diag-message">{{ diagnostic.message }}</span>
        </li>
      </ul>
    </section>

    <section v-if="parsedConfig.success" class="draft-summary" data-testid="mock-config-summary">
      <header class="section-head">
        <h4>{{ t('desktopPresentation.draftSummary') }}</h4>
        <dl class="summary-facts">
          <div class="fact"><dt>{{ t('desktopPresentation.seed') }}</dt><dd class="mono">{{ parsedConfig.data.seed }}</dd></div>
          <div class="fact"><dt>{{ t('desktopPresentation.enabledContracts') }}</dt><dd class="num">{{ parsedConfig.data.enabledContractIds.length }}</dd></div>
          <div class="fact"><dt>{{ t('desktopPresentation.rules') }}</dt><dd class="num">{{ parsedConfig.data.rules.length }}</dd></div>
        </dl>
      </header>
      <details v-if="parsedConfig.data.enabledContractIds.length" class="row-details">
        <summary>{{ t('desktopPresentation.enabledContracts') }}</summary>
        <ul class="id-list"><li v-for="id in parsedConfig.data.enabledContractIds" :key="id"><code>{{ id }}</code></li></ul>
      </details>

      <div class="rules-heading">
        <h4>{{ t('desktopPresentation.rules') }}</h4>
        <button type="button" class="add-row" data-testid="mock-add-rule" :disabled="!canEditRules || !!ruleEditor || parsedConfig.data.rules.length >= 256" @click="editRule()">+ {{ t('mockEditor.add') }}</button>
      </div>
      <div v-if="!parsedConfig.data.rules.length" class="empty-state">
        <InboxOutlined class="empty-icon" />
        <p>{{ t('desktopPresentation.empty') }}</p>
      </div>
      <div v-else class="table-scroll">
        <table class="rule-table" data-testid="mock-rule-table">
          <thead>
            <tr>
              <th scope="col" class="num">#</th>
              <th scope="col">{{ t('desktopPresentation.rule') }}</th>
              <th scope="col">{{ t('desktopPresentation.condition') }}</th>
              <th scope="col">{{ t('desktopPresentation.response') }}</th>
              <th scope="col" class="num">{{ t('desktopPresentation.delay') }}</th>
              <th scope="col" class="actions-col"><span class="visually-hidden">{{ t('mockEditor.edit') }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(rule, index) in parsedConfig.data.rules" :key="rule.id">
              <td class="num">{{ index + 1 }}</td>
              <td class="rule-cell">
                <span class="pill" :class="rule.enabled ? 'is-pass' : 'is-muted'">{{ t(rule.enabled ? 'desktopPresentation.enabled' : 'desktopPresentation.disabled') }}</span>
                <span class="rule-contract" :title="rule.contractId">{{ apiChoices.find(api => api.locator.apiId === rule.contractId)?.label ?? rule.contractId }}</span>
              </td>
              <td class="condition-cell">
                <span v-if="!rule.conditions.length" class="muted">{{ t('desktopPresentation.allRequests') }}</span>
                <span v-else class="cond-list">
                  <span v-for="(condition, i) in rule.conditions" :key="i" class="cond-chip">
                    <span class="cond-source">{{ t('desktopPresentation.conditionSource.' + condition.source) }}</span>
                    <code>{{ condition.source === 'body' ? condition.pointer : condition.name }}</code>
                    <span class="cond-op">{{ t(condition.op === 'exists' ? 'desktopPresentation.exists' : 'desktopPresentation.equals') }}</span>
                    <code v-if="condition.op === 'equals'">{{ JSON.stringify(condition.value) }}</code>
                  </span>
                </span>
              </td>
              <td class="response-cell">
                <div class="response-line">
                  <span class="status-code">{{ rule.status ?? t('desktopPresentation.inheritResponse') }}</span>
                  <span class="media-type">{{ rule.mediaType }}</span>
                </div>
                <div class="response-name" :title="rule.responseBindingId">{{ responseName(rule) }}</div>
                <div class="response-source">{{ t('desktopPresentation.responseSource.' + rule.source.kind) }}<span v-if="rule.source.kind === 'example'" :title="rule.source.exampleBindingId"> · {{ exampleName(rule) }}</span></div>
                <details class="row-details" :data-testid="'mock-rule-identities-' + rule.id">
                  <summary>{{ t('mockEditor.identities') }}</summary>
                  <dl class="identity-list">
                    <dt>{{ t('desktopPresentation.rule') }} ID</dt><dd>{{ rule.id }}</dd>
                    <dt>{{ t('mockEditor.contract') }} ID</dt><dd>{{ rule.contractId }}</dd>
                    <dt>{{ t('desktopPresentation.bindings') }} ID</dt><dd>{{ rule.responseBindingId }}</dd>
                    <template v-if="rule.source.kind === 'example'"><dt>{{ t('mockEditor.example') }} ID</dt><dd>{{ rule.source.exampleBindingId }}</dd></template>
                  </dl>
                </details>
                <details v-if="rule.source.kind === 'literal'" class="row-details">
                  <summary>{{ t('desktopPresentation.payload') }}</summary>
                  <pre>{{ rule.source.text }}</pre>
                </details>
              </td>
              <td class="num">{{ rule.delayMs }}</td>
              <td class="rule-actions">
                <button type="button" class="row-action" :data-testid="'mock-edit-rule-' + rule.id" :disabled="!canEditRules || !!ruleEditor" @click="editRule(rule)">{{ t('mockEditor.edit') }}</button>
                <button type="button" class="row-action" :data-testid="'mock-toggle-rule-' + rule.id" :disabled="!canEditRules || !!ruleEditor" @click="changeRules(config => { const current = config.rules.find(item => item.id === rule.id); if (current) current.enabled = !current.enabled; })">{{ t(rule.enabled ? 'mockEditor.disable' : 'mockEditor.enable') }}</button>
                <button type="button" class="row-action danger" :data-testid="'mock-delete-rule-' + rule.id" :disabled="!canEditRules || !!ruleEditor" @click="changeRules(config => { config.rules = config.rules.filter(item => item.id !== rule.id); })">{{ t('mockEditor.remove') }}</button>
                <button type="button" class="row-action icon" :aria-label="t('mockEditor.moveUp')" :disabled="!canEditRules || !!ruleEditor || index === 0" @click="moveRule(rule.id, -1)">↑</button>
                <button type="button" class="row-action icon" :aria-label="t('mockEditor.moveDown')" :disabled="!canEditRules || !!ruleEditor || index === parsedConfig.data.rules.length - 1" @click="moveRule(rule.id, 1)">↓</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="ruleEditor" class="rule-editor" data-testid="mock-rule-editor">
      <div class="rules-heading">
        <h4>{{ t('mockEditor.unfinished') }}</h4>
        <button type="button" class="ghost-button" data-testid="mock-cancel-rule" :disabled="busy !== null" @click="cancelRule">{{ t('mockEditor.cancel') }}</button>
      </div>
      <p v-if="catalogLoading" class="note" role="status">{{ t('mockEditor.loading') }}</p>
      <div v-if="catalogError" class="mock-error" role="alert">{{ catalogError }} <button type="button" class="ghost-button" @click="loadCatalog()">{{ t('mockEditor.retry') }}</button></div>
      <div v-if="!catalogLoading && !catalogError && !apiChoices.length" class="empty-state">
        <InboxOutlined class="empty-icon" />
        <p>{{ t('mockEditor.empty') }}</p>
      </div>
      <fieldset :disabled="props.readOnly || busy !== null || !props.active || !state">
        <div class="rule-fields">
          <label>{{ t('mockEditor.contract') }}<select v-model="ruleEditor.contractId" data-testid="mock-rule-contract" :disabled="catalogLoading" @change="loadContract()"><option value="">{{ t('mockEditor.selectContract') }}</option><option v-if="ruleEditor.contractId && !apiChoices.some(api => api.locator.apiId === ruleEditor!.contractId)" :value="ruleEditor.contractId">{{ t('mockEditor.missing') }}</option><option v-for="api in apiChoices" :key="api.key" :value="api.locator.apiId">{{ api.method }} {{ api.label }}</option></select></label>
          <label>{{ t('mockEditor.response') }}<select v-model="ruleEditor.responseBindingId" data-testid="mock-rule-response" :disabled="catalogLoading || !selectedDetail" @change="selectResponse"><option value="">{{ t('mockEditor.selectResponse') }}</option><option v-for="response in responses" :key="response.id" :value="response.id">{{ response.definition.status }} {{ response.definition.description }}</option></select></label>
          <label>{{ t('mockEditor.mediaType') }}<select v-model="ruleEditor.mediaType" data-testid="mock-rule-media-type" @change="selectMediaType"><option v-for="mediaType in mediaTypes" :key="mediaType" :value="mediaType">{{ mediaType }}</option></select></label>
          <label>{{ t('mockEditor.source') }}<select v-model="ruleEditor.source" data-testid="mock-rule-source"><option value="literal">{{ t('desktopPresentation.responseSource.literal') }}</option><option value="example">{{ t('desktopPresentation.responseSource.example') }}</option><option value="schema">{{ t('desktopPresentation.responseSource.schema') }}</option></select></label>
          <label>{{ t('mockEditor.status') }}<input v-model="ruleEditor.status" data-testid="mock-rule-status" inputmode="numeric"></label>
          <label>{{ t('mockEditor.delay') }}<input v-model="ruleEditor.delayMs" data-testid="mock-rule-delay" inputmode="numeric"></label>
          <label class="check-field"><input v-model="ruleEditor.enabled" type="checkbox">{{ t('mockEditor.enable') }}</label>
          <label v-if="ruleEditor.source === 'example'">{{ t('mockEditor.example') }}<select v-model="ruleEditor.exampleBindingId" data-testid="mock-rule-example"><option value="">{{ t('mockEditor.selectExample') }}</option><option v-for="example in examples" :key="example.id" :value="example.id">{{ example.name || example.id }}</option></select></label>
        </div>
        <label v-if="ruleEditor.source === 'literal'" class="payload-field">{{ t('mockEditor.literal') }}<textarea v-model="ruleEditor.text" data-testid="mock-rule-literal" rows="5" spellcheck="false"></textarea></label>
        <div class="rules-heading">
          <h4>{{ t('mockEditor.conditions') }}</h4>
          <button type="button" class="add-row" data-testid="mock-add-condition" :disabled="ruleEditor.conditions.length >= 32" @click="ruleEditor.conditions.push({ source: 'query', op: 'equals', name: '', type: 'string', value: '' })">+ {{ t('mockEditor.addCondition') }}</button>
        </div>
        <p v-if="!ruleEditor.conditions.length" class="note">{{ t('desktopPresentation.allRequests') }}</p>
        <div v-for="(condition, index) in ruleEditor.conditions" :key="index" class="condition-fields">
          <select v-model="condition.source" :data-testid="'mock-condition-source-' + index" :aria-label="t('desktopPresentation.source')"><option v-for="source in ['path', 'query', 'header', 'body']" :key="source" :value="source">{{ t('desktopPresentation.conditionSource.' + source) }}</option></select>
          <input v-model="condition.name" :data-testid="'mock-condition-name-' + index" :aria-label="t('mockEditor.conditionField')" :placeholder="condition.source === 'body' ? '/field' : t('mockEditor.conditionField')">
          <select v-model="condition.op" :data-testid="'mock-condition-op-' + index" :aria-label="t('desktopPresentation.condition')"><option value="equals">{{ t('desktopPresentation.equals') }}</option><option value="exists">{{ t('desktopPresentation.exists') }}</option></select>
          <select v-if="condition.source === 'body' && condition.op === 'equals'" v-model="condition.type" :data-testid="'mock-condition-type-' + index" :aria-label="t('mockEditor.conditionType')"><option v-for="type in ['string', 'number', 'boolean', 'null']" :key="type" :value="type">{{ t('mockEditor.' + type) }}</option></select>
          <input v-if="condition.op === 'equals' && !(condition.source === 'body' && condition.type === 'null')" v-model="condition.value" :data-testid="'mock-condition-value-' + index" :aria-label="t('mockEditor.conditionValue')" :placeholder="condition.source === 'body' && condition.type === 'boolean' ? 'true / false' : t('mockEditor.conditionValue')">
          <button type="button" class="danger" :aria-label="t('mockEditor.removeCondition')" @click="ruleEditor.conditions.splice(index, 1)">×</button>
        </div>
      </fieldset>
      <p v-if="ruleError" class="mock-error" data-testid="mock-rule-error" role="alert">{{ ruleError }}</p>
    </section>

    <details class="advanced" data-testid="mock-advanced">
      <summary>{{ t('desktopPresentation.advanced') }}</summary>
      <p v-if="ruleEditor" class="note note-warn">{{ t('mockEditor.advancedLocked') }}</p>
      <label class="field-label" for="mock-config">{{ t("mockPanel.config") }}</label>
      <textarea id="mock-config" v-model="draft" data-testid="mock-config" :disabled="props.readOnly || busy !== null || !state || !!ruleEditor" rows="8" spellcheck="false"></textarea>
    </details>
    <p v-if="state && !parsedConfig.success" class="mock-error" data-testid="mock-config-error">{{ t("mockPanel.invalidJson") }}</p>

    <section class="mock-logs">
      <header class="section-head">
        <h4>{{ t("mockPanel.logs") }}</h4>
        <span class="count num">{{ state?.logs.length ?? 0 }}</span>
      </header>
      <div v-if="!state?.logs.length" class="empty-state">
        <InboxOutlined class="empty-icon" />
        <p>{{ t("mockPanel.emptyLogs") }}</p>
      </div>
      <div v-else class="table-scroll">
        <table class="log-table">
          <thead>
            <tr>
              <th scope="col">{{ t('runRecords.time') }}</th>
              <th scope="col">{{ t('mockPanel.route') }}</th>
              <th scope="col" class="num">{{ t('mockPanel.status') }}</th>
              <th scope="col" class="num">{{ t('desktopPresentation.duration') }}</th>
              <th scope="col">{{ t('mockPanel.revision') }}</th>
              <th scope="col">{{ t('mockPanel.reason') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="log in state.logs" :key="log.requestId" :data-testid="'mock-log-row-' + log.requestId">
              <td class="mono"><time :datetime="log.time">{{ log.time }}</time></td>
              <td class="route-cell"><span class="method-badge" :class="'m-' + log.method.toLowerCase()">{{ log.method }}</span><code>{{ log.routeTemplate ?? "—" }}</code></td>
              <td class="num"><span class="pill" :class="log.status >= 500 ? 'is-fail' : log.status >= 400 ? 'is-warn' : 'is-pass'">{{ log.status }}</span></td>
              <td class="num">{{ log.durationMs }}</td>
              <td class="mono">{{ log.revision }}</td>
              <td>{{ log.reason }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.mock-panel {
  display: grid;
  gap: 12px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  color: var(--text);
  font-size: var(--font-size-md);
  overflow: auto;
}
.panel-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mock-panel h3 { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.mock-panel h4 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: var(--radius-full); font-size: var(--font-size-xs); font-weight: 600; white-space: nowrap; }
.chip-info { background: var(--info-weak); color: var(--info); }

.service-card { display: grid; gap: 10px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.service-row { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; }
.status-line { display: inline-flex; align-items: center; gap: 8px; margin: 0; min-width: 0; flex-wrap: wrap; }
.status-line.is-pending { color: var(--text-muted); font-size: var(--font-size-sm); }
.status-pill { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 10px; border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--bg); color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; white-space: nowrap; }
.status-pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.status-pill.is-running { background: var(--pass-weak); border-color: var(--pass-border); color: var(--pass); }
.status-pill.is-invalid { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.status-pill.is-starting, .status-pill.is-reloading, .status-pill.is-stopping { background: var(--info-weak); border-color: var(--info-border); color: var(--info); }
.status-meta { color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.mock-address { display: inline-flex; align-items: center; gap: 6px; margin-inline-start: auto; min-width: 0; }
.address-label { color: var(--text-muted); font-size: var(--font-size-sm); }
.address-value { font-family: var(--font-mono); font-size: var(--font-size-sm); overflow-wrap: anywhere; }

.mock-controls { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; }
.port-field { display: inline-flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: var(--font-size-sm); }
.port-field input { width: 96px; }
.mock-panel button.primary { border-color: var(--accent); background: var(--accent); color: var(--on-accent); box-shadow: var(--shadow-xs); }
.mock-panel button.primary:hover:not(:disabled) { border-color: var(--accent-hover); background: var(--accent-hover); color: var(--on-accent); }
.mock-panel button.danger { border-color: var(--fail-border); color: var(--fail); }
.mock-panel button.danger:hover:not(:disabled) { border-color: var(--fail); background: var(--fail-weak); color: var(--fail); }
.mock-panel button.ghost-button { min-height: 28px; padding: 3px 10px; background: transparent; box-shadow: none; font-size: var(--font-size-sm); }
.mock-panel button.add-row { min-height: 28px; padding: 3px 10px; border: 1px dashed var(--border-strong); border-radius: var(--radius-sm); background: transparent; box-shadow: none; color: var(--accent); font-size: var(--font-size-sm); }
.mock-panel button.add-row:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }

.service-notes { display: grid; gap: 6px; }
.note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.5; overflow-wrap: anywhere; }
.note-warn { color: var(--warn); }
.note-pass { color: var(--pass); }
.mock-error { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0; padding: 6px 10px; border: 1px solid var(--fail-border); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--fail); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.mock-diagnostics { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.mock-diagnostics li { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; padding: 4px 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); font-size: var(--font-size-sm); }
.mock-diagnostics li.is-error { border-color: var(--fail-border); }
.mock-diagnostics code { font-family: var(--font-mono); font-size: var(--font-size-xs); color: var(--fail); }
.diag-path { font-family: var(--font-mono); color: var(--text-muted); }

.draft-summary { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.section-head { display: flex; align-items: center; gap: 8px 16px; flex-wrap: wrap; }
.section-head .count { color: var(--text-muted); font-size: var(--font-size-sm); }
.summary-facts { display: flex; gap: 6px 16px; flex-wrap: wrap; margin: 0; }
.fact { display: inline-flex; align-items: baseline; gap: 6px; }
.fact dt { color: var(--text-muted); font-size: var(--font-size-sm); }
.fact dd { margin: 0; font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.rules-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px; }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 18px 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-sm); text-align: center; }
.empty-state p { margin: 0; }
.empty-icon { font-size: 20px; color: var(--text-subtle); }

.table-scroll { max-width: 100%; max-height: 420px; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.rule-table, .log-table { width: 100%; border-collapse: collapse; font-size: var(--font-size-sm); }
.rule-table { min-width: 720px; }
.log-table { min-width: 640px; }
.rule-table th, .log-table th { position: sticky; top: 0; z-index: 1; padding: 6px 10px; border-bottom: 1px solid var(--border); background: var(--workbench-form-table-head); color: var(--text-muted); font-size: var(--font-size-sm); font-weight: 600; text-align: start; white-space: nowrap; }
.rule-table td, .log-table td { padding: 4px 10px; border-bottom: 1px solid var(--divider); vertical-align: top; overflow-wrap: anywhere; }
.rule-table tbody tr:last-child td, .log-table tbody tr:last-child td { border-bottom: 0; }
.rule-table tbody tr:hover, .log-table tbody tr:hover { background: var(--hover); }
.num { font-variant-numeric: tabular-nums; text-align: end; white-space: nowrap; }
th.num { text-align: end; }
.mono { font-family: var(--font-mono); }
.muted { color: var(--text-muted); }
.pill { display: inline-flex; align-items: center; height: 18px; padding: 0 8px; border-radius: var(--radius-full); font-size: var(--font-size-xs); font-weight: 600; white-space: nowrap; }
.pill.is-pass { background: var(--pass-weak); color: var(--pass); }
.pill.is-warn { background: var(--warn-weak); color: var(--warn); }
.pill.is-fail { background: var(--fail-weak); color: var(--fail); }
.pill.is-muted { border: 1px solid var(--border); background: var(--subtle); color: var(--text-muted); }

.rule-cell { display: grid; gap: 4px; min-width: 0; }
.rule-contract { overflow-wrap: anywhere; }
.condition-cell { min-width: 0; }
.cond-list { display: flex; flex-wrap: wrap; gap: 4px; }
.cond-chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border: 1px solid var(--border); border-radius: var(--radius-xs); background: var(--subtle); font-size: var(--font-size-xs); }
.cond-chip code { font-family: var(--font-mono); }
.cond-source, .cond-op { color: var(--text-muted); }
.response-cell { display: grid; gap: 2px; min-width: 0; }
.response-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.status-code { font-family: var(--font-mono); font-weight: 600; }
.media-type { color: var(--text-muted); font-size: var(--font-size-xs); }
.response-name { overflow-wrap: anywhere; }
.response-source { color: var(--text-muted); font-size: var(--font-size-xs); }
.route-cell code { font-family: var(--font-mono); }
.method-badge { display: inline-flex; align-items: center; margin-inline-end: 6px; font-family: var(--font-mono); font-size: var(--font-size-xs); font-weight: 600; color: var(--workbench-method-get); }
.method-badge.m-post { color: var(--workbench-method-post); }
.method-badge.m-put { color: var(--workbench-method-put); }
.method-badge.m-patch { color: var(--workbench-method-patch); }
.method-badge.m-delete { color: var(--workbench-method-delete); }

.row-details { min-width: 0; }
.row-details > summary { padding: 2px 0; color: var(--accent); font-size: var(--font-size-xs); cursor: pointer; }
.row-details > summary:hover { color: var(--accent-hover); }
.row-details pre { max-width: 320px; max-height: 140px; margin: 4px 0 0; padding: 6px 8px; overflow: auto; border-radius: var(--radius-sm); background: var(--subtle); font-family: var(--font-mono); font-size: var(--font-size-xs); white-space: pre-wrap; overflow-wrap: anywhere; }
.identity-list { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; margin: 4px 0 0; font-size: var(--font-size-xs); }
.identity-list dt { color: var(--text-muted); }
.identity-list dd { margin: 0; font-family: var(--font-mono); overflow-wrap: anywhere; }
.id-list { display: grid; gap: 2px; margin: 4px 0 0; padding-inline-start: 18px; font-family: var(--font-mono); font-size: var(--font-size-xs); }

.rule-actions { text-align: end; white-space: nowrap; }
.mock-panel .rule-actions button.row-action { min-height: 24px; padding: 2px 8px; box-shadow: none; font-size: var(--font-size-xs); opacity: 0; pointer-events: none; transition: opacity var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
.rule-table tbody tr:hover .rule-actions button.row-action, .rule-table tbody tr:focus-within .rule-actions button.row-action { opacity: 1; pointer-events: auto; }
@media (hover: none) { .mock-panel .rule-actions button.row-action { opacity: 1; pointer-events: auto; } }
.mock-panel .rule-actions button.row-action.icon { min-width: 24px; padding: 2px 4px; }
.mock-panel .rule-actions button.row-action.danger { border-color: var(--fail-border); color: var(--fail); }
.mock-panel .rule-actions button.row-action.danger:hover:not(:disabled) { border-color: var(--fail); background: var(--fail-weak); color: var(--fail); }

.rule-editor { display: grid; gap: 10px; min-width: 0; padding: 12px; border: 1px solid var(--accent-border); border-radius: var(--radius-md); background: var(--bg); box-shadow: var(--shadow-xs); }
.rule-editor fieldset { display: grid; gap: 12px; min-width: 0; margin: 0; padding: 0; border: 0; }
.rule-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 10px 12px; }
.rule-fields label, .payload-field { display: grid; gap: 4px; min-width: 0; color: var(--text-secondary); font-size: var(--font-size-sm); }
.rule-fields select, .rule-fields input, .condition-fields input, .condition-fields select { width: 100%; min-width: 0; }
.rule-fields .check-field { display: flex; align-items: center; gap: 8px; }
.rule-fields .check-field input { width: auto; }
.payload-field textarea { width: 100%; font-family: var(--font-mono); font-size: var(--font-size-sm); }
.condition-fields { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.condition-fields input { flex: 1 1 150px; }
.condition-fields select { flex: 0 1 140px; }
.mock-panel .condition-fields button { flex: none; min-width: 28px; min-height: 28px; padding: 2px 8px; }

.advanced { min-width: 0; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.advanced > summary { color: var(--accent); font-size: var(--font-size-sm); font-weight: 600; cursor: pointer; }
.advanced > summary:hover { color: var(--accent-hover); }
.field-label { display: block; margin-top: 8px; color: var(--text-muted); font-size: var(--font-size-sm); }
.advanced textarea { width: 100%; margin-top: 4px; font-family: var(--font-mono); font-size: var(--font-size-sm); }

.mock-logs { display: grid; gap: 8px; min-width: 0; }
.visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 650px) { .rule-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
