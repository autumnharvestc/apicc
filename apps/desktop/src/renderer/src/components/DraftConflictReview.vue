<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { Button as AButton, Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import { redactAiText } from "@apitern/core/ai/contract-view";
import type { ConflictField, DraftReview, FieldChoice } from "../stores/apiConflictReview.js";

const props = defineProps<{ review: () => DraftReview | undefined }>();
const { t, te } = useI18n();
const comparison = shallowRef<DraftReview>();
const selected = ref<Record<string, FieldChoice>>({});
const reviewed = ref(false);
const message = ref("");
const columns = ["baseline", "mine", "latest"] as const;
let trigger: HTMLElement | null;
const ready = computed(() => comparison.value?.canApply && (!comparison.value.dependency || reviewed.value)
  && comparison.value.rows.every(row => !row.conflict || selected.value[row.id]));
function open(event: Event) {
  trigger = event.currentTarget as HTMLElement;
  comparison.value = props.review();
  message.value = comparison.value ? "" : "draftConflict.stale";
  selected.value = {};
  reviewed.value = false;
}
function close() {
  comparison.value = undefined;
  message.value = "";
  void nextTick(() => (trigger?.isConnected ? trigger : document.querySelector<HTMLElement>('[data-testid="save-btn"]:not(:disabled), [data-testid="project-tools"]'))?.focus());
}
watch(() => props.review, () => { if (comparison.value) close(); });
function apply() {
  if (!comparison.value || !ready.value) return;
  if (comparison.value.apply({ ...selected.value })) close();
  else message.value = "draftConflict.changed";
}
function label(row: ConflictField) {
  const field = "onlineProjectUpdate.field." + row.field;
  const area = t("onlineProjectUpdate.area." + row.area);
  return te(field) && t(field) !== area ? area + " · " + t(field) : area;
}
function describe(row: ConflictField, value: unknown) {
  if (value == null) return t("draftConflict.missing");
  if (["auth", "body", "cookies"].includes(row.field)) return t("draftConflict.private");
  if (Array.isArray(value)) {
    if (row.field === "tags" && value.length) return redactAiText(value.join(" · "));
    const names = value.flatMap(item => item && typeof item.name === "string" ? [redactAiText(item.name)] : []);
    return [t("onlineProjectUpdate.itemCount", { count: value.length }), ...names].join(" · ");
  }
  if (typeof value === "string") return value ? redactAiText(value) : t("onlineProjectUpdate.emptyValue");
  if (typeof value === "object" && "protocol" in value && "path" in value)
    return redactAiText(String(value.protocol).toUpperCase() + " " + String(value.path));
  return t("onlineProjectUpdate.editorValue");
}
</script>

<template>
  <a-button size="small" data-testid="draft-conflict-review" @click="open">{{ t("draftConflict.review") }}</a-button>
  <span v-if="message && !comparison" role="status">{{ t(message) }}</span>
  <a-modal v-if="comparison" open :width="810" :title="t('draftConflict.title', { name: comparison.name })"
    :mask-closable="false" @cancel="close">
    <p>{{ t(comparison.deleted ? "draftConflict.deleted" : "draftConflict.lead") }}</p>
    <p v-if="comparison.dependency" class="issue">{{ t("draftConflict.dependency") }}</p>
    <div class="review-list">
      <section v-for="row in comparison.rows" :key="row.id">
        <strong>{{ label(row) }}</strong>
        <span v-if="row.conflict && !selected[row.id]" class="issue"> · {{ t("draftConflict.required") }}</span>
        <div class="values">
          <div v-for="column in columns" :key="column">
            <small>{{ t('draftConflict.' + column) }}</small>
            <div>{{ describe(row, row[column]) }}</div>
          </div>
        </div>
        <div v-if="row.edited && comparison.canApply" class="choices" role="group" :aria-label="label(row)">
          <label v-for="choice in (['mine','latest'] as const)" :key="choice">
            <input type="radio" :name="row.id" :data-testid="'draft-conflict-' + choice"
              :checked="(selected[row.id] ?? (row.conflict ? undefined : 'mine')) === choice" @change="selected[row.id] = choice" />
            {{ t(choice === 'mine' ? 'draftConflict.pickMine' : 'draftConflict.pickLatest') }}
          </label>
        </div>
      </section>
      <p v-if="!comparison.rows.length">{{ t("draftConflict.empty") }}</p>
    </div>
    <label v-if="comparison.canApply && comparison.dependency"><input v-model="reviewed" type="checkbox" /> {{ t("draftConflict.reviewed") }}</label>
    <p v-if="message" class="issue" role="alert">{{ t(message) }}</p>
    <template #footer>
      <a-button autofocus @click="close">{{ t("draftConflict.cancel") }}</a-button>
      <a-button v-if="comparison.canApply" type="primary" data-testid="draft-conflict-apply" :disabled="!ready" @click="apply">{{ t("draftConflict.apply") }}</a-button>
    </template>
  </a-modal>
</template>

<style scoped>
.review-list { max-height: 52vh; overflow-y: auto; }
section { border-top: 1px solid var(--border); padding: 10px 0; }
.values { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }
.values > div { border-radius: var(--radius-sm); background: var(--subtle); padding: 8px; overflow-wrap: anywhere; white-space: pre-wrap; }
small { color: var(--text-secondary); }
.issue { color: var(--warn); }
.choices { display: flex; flex-wrap: wrap; gap: 6px 18px; padding-top: 6px; }
label { cursor: pointer; }
@media (max-width: 620px) { .values { grid-template-columns: minmax(0, 1fr); } }
</style>
