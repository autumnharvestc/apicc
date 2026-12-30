<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { DatasetAsset, SuiteAsset } from "@apitern/core";
import type { TestingStore } from "../stores/testing.js";
import { sameDiskValue } from "../stores/diskDrafts.js";

const props = defineProps<{ testing: TestingStore; kind: "dataset" | "suite" }>();
const { t } = useI18n();
const current = computed(() => props.testing[props.kind]);
const removed = computed(() => props.testing.otherDrafts().filter(item => item.kind === props.kind && item.detached));
const conflict = computed(() => current.value && props.testing.onlineConflict);
const choices = ref<Record<string, "mine" | "latest">>({});
const ready = computed(() => conflict.value?.differences.every(row => !!choices.value[row.id]));
watch(conflict, () => { choices.value = {}; });
const tableChanges = computed(() => {
  const table = conflict.value?.differences.find(row => row.field === "table");
  if (!table) return [];
  const mine = (table.mine as DatasetAsset).rows, latest = (table.latest as DatasetAsset).rows;
  const rows: { position: number; column: string; mine: unknown; latest: unknown }[] = [];
  for (let i = 0; i < Math.max(mine.length, latest.length); i++) {
    const left = mine[i] ?? {}, right = latest[i] ?? {};
    for (const column of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const a = Object.hasOwn(left, column) ? left[column] : undefined;
      const b = Object.hasOwn(right, column) ? right[column] : undefined;
      if (!sameDiskValue(a, b)) rows.push({ position: i + 1, column, mine: a, latest: b });
      if (rows.length === 6) return rows;
    }
  }
  return rows;
});
function describe(field: string, value: unknown) {
  const view = props.testing.view;
  if (value === undefined) return t("draftConflict.missing");
  if (value === null) return t("onlineTesting.null");
  if (field === "table") {
    const { rows, columns } = value as DatasetAsset;
    return t("testAssets.rowCount", { rows: t('quality.datasetRows', rows.length), columns: t('quality.datasetColumns', columns.length) }) + " · " + columns.join(", ");
  }
  if (field === "selection") {
    const selection = value as SuiteAsset["selection"];
    if (selection.kind === "query") return [t("testing.query"), ...selection.collectionIds ?? [], ...selection.caseTags ?? []].join(" · ");
    return selection.entries.map((entry, index) => {
      const name = entry.kind === "workflow" ? view?.workflows.find(item => item.id === entry.workflowId)?.name ?? entry.workflowId
        : view?.cases.find(item => item.caseId === entry.caseId && item.locator.apiId === entry.apiId && item.locator.collectionId === entry.collectionId)?.name ?? entry.caseId;
      return (index + 1) + ". " + name;
    }).join(" · ") || t("testing.none");
  }
  if (field === "datasetId") return view?.datasets.find(item => item.id === value)?.name ?? String(value);
  if (field === "environmentId") return view?.environments.find(item => item.id === value)?.name ?? String(value);
  if (field === "cell" && typeof value === "object") return t("onlineTesting.structured");
  if (Array.isArray(value)) return value.join(" · ") || t("testing.none");
  if (typeof value === "boolean") return t(value ? "onlineTesting.yes" : "onlineTesting.no");
  return String(value) || t("onlineProjectUpdate.emptyValue");
}
function discard(name: string, key?: string) {
  if (!window.confirm(t("onlineTesting.discardConfirm", { name }))) return;
  if (key) props.testing.discardDraft(key);
  else props.testing.discard();
}
</script>
<template>
  <section v-if="conflict" class="notice" data-testid="testing-conflict">
    <strong role="alert">{{ t("onlineTesting.overlap") }}</strong>
    <div class="differences">
      <fieldset v-for="row in conflict.differences" :key="row.id" :disabled="testing.projectReadOnly">
        <legend>{{ t("onlineTesting.fields." + row.field) }}</legend>
        <table v-if="row.field === 'table' && tableChanges.length">
          <caption>{{ t("onlineTesting.positions") }}</caption>
          <thead><tr><th>{{ t("onlineTesting.position") }}</th><th>{{ t("draftConflict.mine") }}</th><th>{{ t("draftConflict.latest") }}</th></tr></thead>
          <tbody><tr v-for="(cell, index) in tableChanges.slice(0, 5)" :key="index">
            <th>{{ t("onlineTesting.fields.cell", { row: cell.position, column: cell.column }) }}</th>
            <td>{{ describe("cell", cell.mine) }}</td><td>{{ describe("cell", cell.latest) }}</td>
          </tr></tbody>
        </table>
        <label v-for="choice in (['mine', 'latest'] as const)" :key="choice">
          <input type="radio" :name="'testing-choice-' + row.id" v-model="choices[row.id]" :value="choice" :data-testid="'testing-use-' + choice" />
          <span>{{ t("draftConflict." + choice) }} · {{ describe(row.field, row[choice]) }}</span>
        </label>
      </fieldset>
    </div>
    <button type="button" :disabled="testing.projectReadOnly || !ready" data-testid="testing-resolve" @click="conflict.resolve(choices)">{{ t("onlineTesting.resolve") }}</button>
  </section>
  <div v-if="current && testing.dirty && (testing.detached || testing.projectReadOnly)" class="notice" role="status">
    {{ t(testing.projectReadOnly ? "onlineTesting.readOnly" : "onlineTesting.detached") }}
    <button type="button" :disabled="testing.busy" data-testid="testing-discard" @click="discard(current.name)">{{ t("onlineTesting.discard") }}</button>
  </div>
  <div v-if="removed.length" class="notice" role="status">
    <strong>{{ t("onlineTesting.removed") }}</strong>
    <div v-for="item in removed" :key="item.key" class="actions">
      <button type="button" data-testid="testing-recover" :disabled="testing.busy || testing.transitioning"
        @click="testing.select(kind, item.asset.id)">{{ t("onlineTesting.open", { name: item.asset.name }) }}</button>
      <button type="button" data-testid="testing-discard-removed" @click="discard(item.asset.name, item.key)">{{ t("onlineTesting.discard") }}</button>
    </div>
  </div>
</template>
<style scoped src="../styles/online-controls.css"></style>
<style scoped>
.notice { min-width: 0; padding: 10px 12px; overflow-wrap: anywhere; border: 1px solid var(--warn-border); background: var(--warn-weak); border-radius: var(--radius-md); }
.differences { max-height: 34vh; overflow: auto; margin-block: 8px; }
table { width: 100%; table-layout: fixed; }
caption, th, td { text-align: start; white-space: pre-wrap; overflow-wrap: anywhere; }
fieldset { min-width: 0; margin: 0; padding: 4px 0; border: 0; }
legend { font-weight: 600; }
label { display: flex; gap: 6px; align-items: baseline; }
label span { white-space: pre-wrap; min-width: 0; }
.actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.notice button { min-width: 0; max-width: 100%; min-height: 28px; height: auto; padding: 4px 10px; white-space: normal; overflow-wrap: anywhere; }
.notice button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.notice button[data-testid="testing-recover"]:not(:disabled) { color: var(--accent); border-color: var(--accent-border); }
.notice button[data-testid^="testing-discard"] { margin-inline-start: 4px; background: transparent; border-color: transparent; }
.notice button[data-testid^="testing-discard"]:hover:not(:disabled) { color: var(--fail); border-color: var(--fail-border); background: var(--fail-weak); }
</style>
