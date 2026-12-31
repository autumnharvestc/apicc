<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DeleteOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons-vue";
import type { AiModelProfile } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";

const props = defineProps<{ ai: AiStore; draft: AiModelProfile; defaultProtocol: AiModelProfile["protocol"]; discoverable: boolean; ready: boolean }>();
const { t } = useI18n();
type Entry = { modelId: string; displayName?: string };
const rows = ref<Entry[]>([]);
const manual = computed<Entry[]>(() => [props.draft, ...rows.value]);
const discovery = ref(false);
const search = ref("");
const hideAdded = ref(false);
const selected = ref<string[]>([]);
const needsReview = ref(false);
const offers = computed(() => props.ai.discovery?.models ?? []);
function classify(entries: Entry[]) {
  const seen = new Set<string>();
  const key = (protocol: string, id: string) => protocol + "/" + id.trim();
  const existing = new Set(props.ai.settings?.models.filter(m => m.connectionId === props.draft.connectionId).map(m => key(m.protocol, m.modelId)));
  return entries.map((row, index) => {
    const id = row.modelId.trim();
    const useDefaults = discovery.value || index > 0;
    const target = key(useDefaults ? props.defaultProtocol : props.draft.protocol, id);
    const status = !id || id.length > 256 || /[\x00-\x1f\x7f]/.test(id) || (row.displayName?.trim().length ?? 0) > 256
      ? "invalid" : existing.has(target) ? "exists" : seen.has(target) ? "duplicate" : "addable";
    if (status === "addable") seen.add(target);
    return { row, index, status, useDefaults };
  });
}
const preview = computed(() => classify(discovery.value ? offers.value.map(m => ({ modelId: m.id })) : manual.value));
const visible = computed(() => preview.value.filter(item => (!hideAdded.value || item.status !== "exists")
  && item.row.modelId.toLowerCase().includes(search.value.trim().toLowerCase())));
const pickable = computed(() => visible.value.filter(item => item.status === "addable").map(item => item.row.modelId));
const picked = computed(() => pickable.value.filter(id => selected.value.includes(id)).length);
const valid = computed(() => needsReview.value ? [] : preview.value
  .filter(item => item.status === "addable" && (!discovery.value || selected.value.includes(item.row.modelId)))
  .map(({ row, useDefaults }) => ({ modelId: row.modelId, displayName: row.displayName, useDefaults })));
const categories = ["addable", "exists", "duplicate", "invalid"] as const;
const hasDraft = () => rows.value.length > 0 || selected.value.length > 0;
function pickAll(event: Event) {
  selected.value = (event.target as HTMLInputElement).checked ? [...new Set([...selected.value, ...pickable.value])]
    : selected.value.filter(id => !pickable.value.includes(id));
}
function paste(event: ClipboardEvent, index: number) {
  const text = event.clipboardData?.getData("text/plain");
  if (!text || !/[\n\r]/.test(text)) return;
  event.preventDefault();
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const row = manual.value[index]!;
  if (!row.modelId) row.modelId = lines.shift() ?? "";
  rows.value.splice(index, 0, ...lines.map(modelId => ({ modelId })));
}
function remove(index: number) {
  if (index > 0) { rows.value.splice(index - 1, 1); return; }
  const first = rows.value.shift();
  props.draft.modelId = first?.modelId ?? "";
  props.draft.displayName = first?.displayName ?? "";
}
async function discover(refresh = false) {
  if (!props.discoverable || !props.ready || props.ai.testing) return;
  discovery.value = true;
  if (refresh || !props.ai.discovery) {
    await props.ai.runAuxiliary("discover", props.draft.connectionId);
    if (props.ai.discovery?.status === "available") {
      selected.value = selected.value.filter(id => offers.value.some(row => row.id === id));
      needsReview.value = false;
    }
  }
}
function retainAsManual() {
  if (selected.value.length) {
    const [first, ...extra] = selected.value;
    if (manual.value.length === 1 && !props.draft.modelId) props.draft.modelId = first!;
    else rows.value.push({ modelId: first! });
    rows.value.push(...extra.map(modelId => ({ modelId })));
  }
  selected.value = [];
  discovery.value = false;
  needsReview.value = false;
}
watch(() => props.ai.discovery, result => {
  if (!result && !props.ai.testing && selected.value.length) needsReview.value = true;
});
defineExpose({ valid, hasDraft, discovery, retainAsManual, single: computed(() => !discovery.value && manual.value.length === 1) });
</script>
<template>
  <div class="ai-batch">
    <div v-if="needsReview" class="ai-note is-warn" role="alert">
      {{ t('aiLibrary.stale') }} {{ selected.join(' · ') }}
      <button type="button" data-testid="model-review-selection" @click="retainAsManual">{{ t('aiLibrary.reviewManual') }}</button>
    </div>
    <div v-if="discoverable" class="ai-methods">
      <button type="button" data-testid="model-discover" :disabled="!ready || ai.testing" :aria-pressed="discovery" @click="discover()">{{ t('aiLibrary.discover') }}</button>
      <button type="button" data-testid="model-manual" :aria-pressed="!discovery" @click="discovery = false">{{ t('aiLibrary.manual') }}</button>
    </div>
    <template v-if="discovery">
      <div class="ai-inline ai-batch-filter">
        <input v-model="search" data-testid="model-discovery-search" type="search" :aria-label="t('aiLibrary.searchId')" :placeholder="t('aiLibrary.searchId')">
        <label><input v-model="hideAdded" type="checkbox" data-testid="model-hide-added">{{ t('aiLibrary.hide') }}</label>
        <button type="button" data-testid="model-refresh" class="ai-btn-ghost" @click="discover(true)"><ReloadOutlined />{{ t('aiLibrary.refresh') }}</button>
      </div>
      <p v-if="ai.discovery?.status === 'unsupported'" role="status" class="ai-note is-warn">{{ t('aiSettings.discoveryUnsupported') }}</p>
      <p v-else-if="!visible.length && !ai.testing" class="ai-note">{{ t('aiSetup.noneFound') }}</p>
      <div v-else class="ai-table-wrap">
        <table>
          <thead><tr><th><input type="checkbox" data-testid="model-pick-all" :aria-label="t('aiLibrary.pickAll')" :disabled="!pickable.length"
            :checked="!!pickable.length && picked === pickable.length" :indeterminate="picked > 0 && picked < pickable.length" @change="pickAll"></th>
            <th>{{ t("aiSettings.modelId") }}</th><th>{{ t("aiLibrary.context") }}</th><th>{{ t("aiLibrary.status") }}</th></tr></thead>
          <tbody><tr v-for="{ row, status, index } in visible" :key="row.modelId" :class="{ 'is-selected': selected.includes(row.modelId) }">
            <td><input v-model="selected" type="checkbox" :data-testid="'model-pick-' + index" :aria-label="row.modelId" :disabled="status !== 'addable'" :value="row.modelId"></td>
            <td class="ai-mono">{{ row.modelId }}</td><td>{{ t("aiLibrary.unknown") }}</td>
            <td>{{ t("aiLibrary." + (status === "exists" ? "added" : selected.includes(row.modelId) ? "picked" : status)) }}</td>
          </tr></tbody>
        </table>
      </div>
      <small>{{ t("aiLibrary.selected", { count: valid.length }) }} · {{ t("aiLibrary.withDefaults", { protocol: t("aiOptions.protocol." + defaultProtocol) }) }}</small>
    </template>
    <template v-else>
      <div class="ai-manual-rows">
        <div v-for="({ row, status }, index) in preview" :key="index" class="ai-manual-row">
          <label>{{ t("aiSettings.modelId") }}
            <input v-model="row.modelId" :aria-invalid="status !== 'addable' && !!row.modelId" :data-testid="index ? 'model-id-' + index : 'model-id'" :placeholder="t('aiSetup.modelHint')" spellcheck="false" @paste="paste($event, index)">
          </label>
          <label>{{ t("aiLibrary.name") }}<input v-model="row.displayName" :data-testid="index ? 'model-name-' + index : 'model-name'" :placeholder="row.modelId" maxlength="256"></label>
          <button type="button" class="ai-btn-ghost ai-btn-icon" :aria-label="t('aiSettings.remove') + ' ' + t('aiLibrary.row', { n: index + 1 })" :data-testid="'model-remove-row-' + index" @click="remove(index)"><DeleteOutlined /></button>
          <small v-if="preview.length > 1 || row.modelId" :class="status === 'addable' ? 'ai-muted' : 'ai-field-error'">{{ t("aiLibrary." + status) }}<template v-if="status === 'invalid'"> · {{ t('aiLibrary.invalidRow') }}</template></small>
        </div>
      </div>
      <button type="button" class="ai-btn-ghost" data-testid="model-add-row" @click="rows.push({ modelId: '' })"><PlusOutlined />{{ t('aiLibrary.another') }}</button>
    </template>
    <div v-if="preview.length" data-testid="model-batch-counts" class="ai-batch-counts" role="status">
      <span v-for="kind in categories" :key="kind">{{ t("aiLibrary." + kind) }} {{ preview.filter(row => row.status === kind).length }}</span>
    </div>
  </div>
</template>
