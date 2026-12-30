<script setup lang="ts">
import { computed, reactive, shallowRef, toRaw, watch, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import type { ComponentAsset, ModelAsset, ResponseBinding, ResponseDefinition } from "@apitern/core";
import type { SchemaNode } from "@apitern/core/schema";
import { clearAssetControlDrafts, moveAssetControlDrafts, setAssetControlDraft } from "../stores/assetDrafts.js";
import SchemaEditor from "./SchemaEditor.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import ResponseExamples from "./ResponseExamples.vue";
import { availableStatus, mediaIdentity, ownerSegment, responseDefinition, responseSummary, responseView, validMediaType, type ActualResponse } from "./responseContract.js";
import { within, type Drafts } from "./schemaTree.js";

const props = defineProps<{
  responses: ResponseBinding[];
  assets: { components: ComponentAsset[]; models: ModelAsset[] };
  readOnly?: boolean;
  singleDefinition?: boolean;
  contextKey?: string;
  selectedResponseId?: string;
  actualResponse?: ActualResponse;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
  draftScope?: string;
  drafts?: Drafts;
}>();
const emit = defineEmits<{
  "select-response": [id: string];
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const local = reactive({ controlDrafts: {} as Drafts });
const controls = computed(() => props.draftScope && props.drafts ? props.drafts : local.controlDrafts);
function stage(path: string, value: string, error: string | null) {
  if (props.readOnly) return;
  if (controls.value === local.controlDrafts) setAssetControlDraft(local, path, value, error);
  if (props.draftScope) emit("update:controlDraft", path, value, error);
}
function clear(prefix: string) {
  if (controls.value === local.controlDrafts) clearAssetControlDrafts(local, prefix);
  if (props.draftScope) emit("clear:control-drafts", prefix);
}
function move(from: string, to: string) {
  if (controls.value === local.controlDrafts) moveAssetControlDrafts(local, from, to);
  if (props.draftScope) emit("move:control-drafts", from, to);
}
const prefix = (id: string) => (props.draftScope || "$") + ".response." + id;
const hasErrors = (path: string) => Object.entries(controls.value).some(([key,d]) => within(key,path) && d.error);
const choices = computed(() => props.responses.map(binding => responseSummary(binding, props.assets.components)));
const components = computed(() => props.assets.components.filter(c => c.kind === "response"));
const nextStatus = computed(() => availableStatus(choices.value.map(c => c.status)));
const view = computed(() => responseView(props.responses, props.contextKey, props.draftScope));
const selected = computed(() => view.value.selected);
const index = computed(() => selected.value ? props.responses.findIndex(r => r.id === selected.value) : 0);
const response = computed(() => props.responses[index.value]);
const definition = computed(() => response.value && responseDefinition(response.value, props.assets.components));
const locked = computed(() => !!props.readOnly || response.value?.kind !== "inline");
const scope = computed(() => prefix(response.value?.id ?? ""));
const mediaKeys = computed(() => Object.keys(definition.value?.content ?? {}));
const pane = computed(() => view.value.panes.get(scope.value) ?? "body");
const media = computed(() => {
  const key = view.value.selectedMedia.get(scope.value);
  return key && mediaKeys.value.includes(key) ? key : mediaKeys.value[0] ?? "";
});
const mediaScope = computed(() => scope.value + "." + ownerSegment(media.value));
const content = computed(() => definition.value?.content[media.value]);
const headerScope = computed(() => scope.value + ".header");
const headerKey = (name: string) => headerScope.value + "." + ownerSegment(name);
const conflicting = computed(() => choices.value.find(c => c.status && c.status === definition.value?.status && c.key !== response.value?.id));
const statusError = computed(() => definition.value && !/^(?:[1-5](?:\d{2}|XX)|default)$/.test(definition.value.status));

watch(view, () => { local.controlDrafts = {}; });
watch([view, () => props.selectedResponseId], ([state,id]) => {
  if (id) state.selected = id;
}, { immediate: true });
watch(() => props.responses.map(r => [r.id, r] as const), (next, old) => {
  for (const [id, binding] of old) {
    if (!next.some(([,r]) => r === binding)) clearAssetControlDrafts(local, prefix(id));
  }
});
function select(id: string) {
  if (id && !props.responses.some(item => item.id === id)) return;
  view.value.selected = id;
  emit("select-response", id);
}
function label(choice: ReturnType<typeof responseSummary>) {
  return [choice.status, choice.missing ? t("contract.missingComponent") : choice.description].filter(Boolean).join(" · ");
}
function updateStatus(value: string) {
  if (!props.readOnly && response.value?.kind === "inline") {
    response.value.status = value;
    checkDuplicates();
  }
}
function checkDuplicates() {
  if (props.singleDefinition) return;
  const seen = new Set<string>();
  for (const item of choices.value) {
    const path = prefix(item.key) + ".status";
    if (item.status && seen.has(item.status)) stage(path, item.status, zh.value ? "响应状态重复" : "Duplicate status");
    else if (controls.value[path]) clear(path);
    seen.add(item.status);
  }
}

const confirm = shallowRef<{ label: string; text: string; run: () => void; valid: () => boolean }>();
function ask(label: string, text: string, run: () => void) {
  const owner = response.value, context = props.contextKey;
  const version = () => JSON.stringify([props.readOnly, scope.value, media.value, pane.value, response.value, controls.value, components.value]);
  const before = version();
  confirm.value = { label, text, run, valid: () => context === props.contextKey && response.value === owner && version() === before };
}
watchEffect(() => { if (confirm.value && !confirm.value.valid()) confirm.value = undefined; });
function confirmed() {
  const action = confirm.value;
  confirm.value = undefined;
  if (!props.readOnly && action?.valid()) action.run();
}

function addResponse() {
  if (props.readOnly || props.singleDefinition || !nextStatus.value) return;
  const id = crypto.randomUUID();
  props.responses.push({ kind: "inline", id, status: nextStatus.value, description: "", headers: {}, content: { "application/json": { examples: [] } } });
  select(id);
}
function removeResponse() {
  if (props.readOnly || props.singleDefinition || !response.value) return;
  const current = response.value;
  const action = current.kind === "componentRef" ? (zh.value ? "移除响应引用" : "Remove response reference") : (zh.value ? "删除响应" : "Delete response");
  const impact = current.kind === "componentRef" ? (zh.value ? "保留项目公共响应。" : "The shared response will be kept.")
    : (zh.value ? "一并移除响应头、所有媒体及其示例和结构。" : "Includes headers, all media, examples and schemas.");
  ask(action, label(choices.value[index.value]!) + " · " + impact, () => {
    const i = index.value;
    clear(scope.value);
    for (const key of view.value.selectedExamples.keys()) if (within(key, scope.value)) view.value.selectedExamples.delete(key);
    for (const map of [view.value.panes, view.value.selectedMedia, view.value.newMedia, view.value.mediaErrors]) map.delete(scope.value);
    props.responses.splice(i, 1);
    checkDuplicates();
    select((props.responses[i] ?? props.responses[i-1])?.id ?? "");
  });
}
function useComponent(input: HTMLSelectElement) {
  const current = response.value;
  if (!current || props.readOnly || props.singleDefinition) return;
  const id = input.value;
  input.value = current.kind === "componentRef" ? current.componentId : "";
  if (id === input.value) return;
  if (!id) { detach(); return; }
  const asset = components.value.find(c => c.id === id);
  if (!asset) return;
  const replace = () => {
    clear(scope.value);
    props.responses.splice(index.value, 1, {kind:"componentRef", id:current.id, expectedKind:"response", componentId:id});
    checkDuplicates();
  };
  const pristine = current.kind === "inline" && current.status === "200" && !current.description && !Object.keys(current.headers).length
    && mediaKeys.value.length === 1 && media.value === "application/json" && !content.value?.schema && !content.value?.examples.length
    && !Object.keys(controls.value).some(key => within(key,scope.value));
  if (pristine) replace();
  else ask(zh.value ? "替换响应" : "Replace response", zh.value
    ? "将当前响应及其编辑草稿替换为公共引用「" + asset.name + "」，原公共资产不受影响。"
    : "Replace this response and its drafts with a reference to “" + asset.name + "”. Shared assets will be kept.", replace);
}
function detach() {
  if (props.readOnly || props.singleDefinition || response.value?.kind !== "componentRef" || !definition.value) return;
  const { status, description, headers, content } = definition.value;
  const copy: ResponseDefinition = {status, description, headers: structuredClone(toRaw(headers)), content: structuredClone(toRaw(content))};
  props.responses.splice(index.value, 1, { ...copy, kind: "inline", id: response.value.id });
  checkDuplicates();
}
function addMedia() {
  if (locked.value || !definition.value) return;
  const value = (view.value.newMedia.get(scope.value) ?? "").trim();
  if (!validMediaType(value)) {
    view.value.mediaErrors.set(scope.value, zh.value ? "请填写有效的媒体类型，如 application/json。" : "Enter a media type such as application/json.");
    return;
  }
  if (mediaKeys.value.some(key => mediaIdentity(key) === mediaIdentity(value))) {
    view.value.mediaErrors.set(scope.value, zh.value ? "该媒体已存在，请在列表中选择。" : "Media already exists. Select it in the list.");
    return;
  }
  definition.value.content[value] = {examples: []};
  view.value.selectedMedia.set(scope.value, value);
  view.value.newMedia.delete(scope.value);
  view.value.mediaErrors.delete(scope.value);
}
function removeMedia() {
  if (locked.value || !media.value) return;
  const key = media.value;
  ask(zh.value ? "删除媒体" : "Delete media", key + (zh.value ? " · 将删除该媒体的结构及示例，保留响应头及其他媒体。" : " · Removes its schema and examples. Other media and headers will be kept."), () => {
    const i = mediaKeys.value.indexOf(key);
    view.value.selectedExamples.delete(mediaScope.value);
    clear(mediaScope.value);
    delete definition.value!.content[key];
    view.value.selectedMedia.set(scope.value, mediaKeys.value[i] ?? mediaKeys.value[i-1] ?? "");
    view.value.mediaErrors.delete(scope.value);
  });
}
function setSchema(value: SchemaNode | undefined) {
  if (locked.value || !content.value) return;
  if (value === undefined) {
    clear(mediaScope.value + ".schema");
    delete content.value.schema;
  } else content.value.schema = value;
}
// Keep focus when the preceding name input commits during a Tab or pointer transition.
const headerRowKeys = new Map<string, symbol>();
function headerRowKey(name:string) {
  const key=headerKey(name);
  if(!headerRowKeys.has(key))headerRowKeys.set(key,Symbol());
  return headerRowKeys.get(key)!;
}
function addHeader() {
  if (locked.value || !definition.value) return;
  const headers = definition.value.headers;
  const names = new Set(Object.keys(headers).map(n => n.toLowerCase()));
  let i = names.size + 1;
  while (names.has("x-header-" + i)) i++;
  headers["X-Header-" + i] = "";
}
function updateHeader(name: string, raw: string, commit = false) {
  const owner = response.value;
  if (props.readOnly || owner?.kind !== "inline") return;
  const next = raw.trim(), path = headerKey(name);
  const duplicate = Object.keys(owner.headers).some(n => n !== name && n.toLowerCase() === next.toLowerCase());
  if (!next || duplicate) { stage(path, raw, t("design.headerNameInvalid")); return; }
  if (!commit) { stage(path, raw, null); return; }
  if (next !== name) {
    headerRowKeys.set(headerKey(next),headerRowKey(name));
    headerRowKeys.delete(path);
    owner.headers = Object.fromEntries(Object.entries(owner.headers).map(([key, v]) => [key === name ? next : key, v]));
  }
  stage(path, "", null);
}
function removeHeader(name: string) {
  if (locked.value || !definition.value) return;
  headerRowKeys.delete(headerKey(name));
  clear(headerKey(name));
  delete definition.value.headers[name];
}
</script>

<template>
  <section class="responses" data-testid="response-editor">
    <header v-if="!singleDefinition" class="bar">
      <strong>{{ t("contract.responses") }} ({{ responses.length }})</strong>
      <select v-if="responses.length" data-testid="response-select" class="grow" :aria-label="t('contract.responses')" :value="response?.id ?? ''" @change="select(($event.target as HTMLSelectElement).value)">
        <option v-if="!response" disabled value="">{{ zh ? '选择响应' : 'Select response' }}</option>
        <option v-for="item in choices" :key="item.key" :value="item.key">{{ label(item) }}{{ hasErrors(prefix(item.key)) ? ' · !' : '' }}</option>
      </select>
      <button type="button" data-testid="response-add" :disabled="readOnly || !nextStatus" @click="addResponse">{{ t("contract.responseAdd") }}</button>
      <button v-if="response" type="button" class="danger" data-testid="response-remove" :disabled="readOnly" @click="removeResponse">
        {{ response.kind === 'componentRef' ? (zh ? '移除引用' : 'Remove reference') : t('common.delete') }}
      </button>
    </header>
    <p v-if="selected && !response" role="alert" data-testid="response-unavailable">{{ zh ? '找不到该响应，请重新选择。' : 'Response unavailable. Select another response.' }}</p>
    <p v-else-if="!response" class="empty">{{ t("contract.noResponses") }}</p>
    <article v-if="response" class="response" :key="response.id">
      <div class="bar">
        <template v-if="definition">
          <label>{{ t('assetEditor.responseStatus') }}
            <input v-if="response.kind === 'inline'" class="status" :value="response.status" :data-testid="'response-status-' + index" :disabled="readOnly"
              :aria-invalid="statusError || !!conflicting" @input="updateStatus(($event.target as HTMLInputElement).value)" />
            <strong v-else>{{ definition.status }}</strong>
          </label>
          <label class="grow">{{ t('contract.description') }}
            <input v-if="response.kind === 'inline'" v-model="response.description" class="grow" :data-testid="'response-description-' + index" :disabled="readOnly" />
            <span v-else>{{ definition.description }}</span>
          </label>
        </template>
        <template v-if="!singleDefinition && (components.length || response.kind === 'componentRef')">
          <select :value="response.kind === 'componentRef' ? response.componentId : ''" :data-testid="'response-component-' + index" :disabled="readOnly" :aria-label="t('contract.responseReference')" @change="useComponent($event.target as HTMLSelectElement)">
            <option value="" :disabled="!definition">{{ t('contract.inlineResponse') }}</option>
            <option v-if="response.kind === 'componentRef' && !definition" :value="response.componentId" disabled>{{ t("contract.missingComponent") }}</option>
            <option v-for="asset in components" :key="asset.id" :value="asset.id">{{ asset.name }}</option>
          </select>
          <button v-if="response.kind === 'componentRef'" type="button" data-testid="response-detach" :disabled="readOnly || !definition" @click="detach">{{ t('contract.editInline') }}</button>
        </template>
      </div>
      <p v-if="!definition" role="alert">{{ t('contract.missingComponent') }}</p>
      <p v-if="statusError" role="alert">{{ zh ? '状态码请填写 100–599、1XX–5XX 或 default。' : 'Use status 100–599, 1XX–5XX or default.' }}</p>
      <div v-if="conflicting" role="alert">
        <button type="button" class="danger" data-testid="response-duplicate" @click="select(conflicting.key)">
          {{ zh ? '状态重复，定位另一个响应' : 'Duplicate status. Go to response' }} · {{ label(conflicting) }}
        </button>
      </div>
      <template v-if="definition">
        <div class="bar">
          <label class="grow" v-if="mediaKeys.length">{{ t('contract.mediaType') }}
            <select data-testid="response-media-select" class="grow" :value="media" @change="view.selectedMedia.set(scope, ($event.target as HTMLSelectElement).value)">
              <option v-for="key in mediaKeys" :key="key" :value="key">{{ key }}{{ hasErrors(scope + '.' + ownerSegment(key)) ? ' · !' : '' }}</option>
            </select>
          </label>
          <button v-if="media" type="button" data-testid="response-media-remove" class="danger" :disabled="locked" @click="removeMedia">{{ zh ? '删除媒体' : 'Delete media' }}</button>
          <input v-if="!locked" data-testid="response-media-input" class="new-media" :value="view.newMedia.get(scope) ?? ''" placeholder="application/json" :aria-label="t('contract.mediaAdd')"
            @input="view.newMedia.set(scope, ($event.target as HTMLInputElement).value); view.mediaErrors.delete(scope)" @keydown.enter.prevent="addMedia" />
          <button v-if="!locked" type="button" data-testid="response-media-add" @click="addMedia">{{ t('contract.mediaAdd') }}</button>
        </div>
        <p v-if="view.mediaErrors.has(scope)" data-testid="response-media-error" role="alert">{{ view.mediaErrors.get(scope) }}</p>
        <div class="bar panes" role="group" :aria-label="t('contract.responses')">
          <button type="button" data-testid="response-pane-body" :aria-pressed="pane === 'body'" @click="view.panes.set(scope,'body')">{{ zh ? '响应体' : 'Body' }}{{ hasErrors(mediaScope + '.schema') ? ' · !' : '' }}</button>
          <button type="button" data-testid="response-pane-headers" :aria-pressed="pane === 'headers'" @click="view.panes.set(scope,'headers')">{{ t('contract.responseHeaders') }} ({{ Object.keys(definition.headers).length }}){{ hasErrors(headerScope) ? ' · !' : '' }}</button>
          <button type="button" data-testid="response-pane-examples" :aria-pressed="pane === 'examples'" @click="view.panes.set(scope,'examples')">{{ t('design.example') }} ({{ content?.examples.length ?? 0 }}){{ hasErrors(mediaScope + '.example') ? ' · !' : '' }}</button>
        </div>
        <div v-show="pane === 'headers'" class="headers">
          <p v-if="!Object.keys(definition.headers).length" class="empty">{{ t('desktopPresentation.empty') }}</p>
          <div v-for="(value,name,i) in definition.headers" :key="headerRowKey(name)" class="header-row">
            <input :value="controls[headerKey(name)]?.value ?? name" :data-testid="'response-header-name-' + index + '-' + i" :disabled="locked" :aria-label="zh ? '响应头名称' : 'Header name'" :aria-invalid="!!controls[headerKey(name)]?.error"
              @input="updateHeader(name, ($event.target as HTMLInputElement).value)" @change="updateHeader(name, ($event.target as HTMLInputElement).value, true)" />
            <input :value="value" :data-testid="'response-header-value-' + index + '-' + i" :disabled="locked" :aria-label="zh ? '响应头值' : 'Header value'"
              @input="!locked && (definition.headers[name] = ($event.target as HTMLInputElement).value)" />
            <button type="button" class="danger" :data-testid="'response-header-remove-' + index + '-' + i" :disabled="locked" @click="removeHeader(name)">{{ t('common.delete') }}</button>
            <span v-if="controls[headerKey(name)]?.error" role="alert" data-testid="response-header-error">{{ controls[headerKey(name)]?.error }}</span>
          </div>
          <button type="button" data-testid="response-header-add" :disabled="locked" @click="addHeader">{{ t("contract.responseHeaderAdd") }}</button>
        </div>
        <p v-if="!content && pane !== 'headers'" class="empty">{{ zh ? '该响应暂无正文媒体。' : 'No response media.' }}</p>
        <template v-if="content">
          <SchemaEditor v-show="pane === 'body'" :key="mediaScope" :model-value="content.schema" :models="assets.models" removable :read-only="locked" :view-model="viewModel"
            :draft-scope="mediaScope + '.schema'" :drafts="controls" @update:model-value="setSchema" @update:control-draft="stage" @clear:control-drafts="clear" @move:control-drafts="move" />
          <ResponseExamples v-show="pane === 'examples'" :key="mediaScope + '.example'" :content="content" :media="media" :response-index="index" :status="definition.status"
            :scope="mediaScope" :drafts="controls" :read-only="locked" :assets="assets" :selected-id="view.selectedExamples.get(mediaScope)"
            :actual="singleDefinition ? undefined : actualResponse" :binding="response" :active="pane === 'examples'"
            @select="id => view.selectedExamples.set(mediaScope,id)" @stage="stage" @clear="clear" @schema="setSchema" />
        </template>
      </template>
    </article>
    <ConfirmDialog :open="!!confirm" danger :title="confirm?.label ?? ''" :confirm-text="confirm?.label" @confirm="confirmed" @cancel="confirm = undefined">{{ confirm?.text }}</ConfirmDialog>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.responses, .response, .headers { display: grid; gap: 8px; min-width: 0; grid-template-columns: minmax(0, 1fr); font-size: var(--font-size-md); }
.bar, label { display: flex; gap: 6px; align-items: center; min-width: 0; overflow-wrap: anywhere; }
.bar { flex-wrap: wrap; }
label, .empty { color: var(--text-secondary); }
.grow { flex: 1 1 140px; min-width: 0; }
.status { width: 84px; }
.new-media { width: 170px; }
.responses :is(button,input,select) { min-height: 28px; padding: 3px 8px; }
.responses button.danger, [role=alert] { color: var(--fail); }
.responses button.danger:hover:not(:disabled) { background: var(--fail-weak); }
.responses p { margin: 0; }
.panes { gap: 0; border-bottom: 1px solid var(--divider); }
.panes button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; box-shadow: none; background: transparent; color: var(--text-secondary); padding-block: 5px; }
.panes button[aria-pressed=true] { color: var(--accent); border-bottom-color: currentColor; }
.headers > button { justify-self: start; }
.header-row { display: grid; gap: 6px; grid-template-columns: minmax(0,1fr) minmax(0,1.4fr) auto; align-items: center; }
.header-row [role=alert] { grid-column: 1 / -1; }
</style>
