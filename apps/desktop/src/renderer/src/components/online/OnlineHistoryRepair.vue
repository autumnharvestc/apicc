<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { HistoryRestore } from "../../stores/onlineHistoryRestore.js";
import type { RequestSource } from "../../stores/requestCapture.js";

const props = defineProps<{ plan: HistoryRestore; disabled: boolean }>();
const emit = defineEmits<{ restore: [source: RequestSource]; cancel: [] }>();
const { t } = useI18n();
const values = ref(props.plan.fields.map(() => ""));
const invalid = ref(false);
const ready = computed(() => !props.disabled && values.value.every(value => value.trim() && !/\[REDACTED\]|\*{4}/.test(value)));
function confirm() {
  if (!ready.value) return;
  const source = props.plan.complete(values.value);
  if (source) emit("restore", source);
  else invalid.value = true;
}
function label(field: HistoryRestore["fields"][number]) {
  const path = field.path;
  const category = path.startsWith("request.headers[") ? "editor.headers" : path.startsWith("request.cookies[") ? "debugLoop.cookies"
    : path.startsWith("request.body.") ? "editor.body" : path.startsWith("request.path") ? "editor.path" : "editor.params";
  return [t(category), field.name || path].join(" · ");
}
</script>

<template>
  <div class="repair" data-testid="online-debug-history-repair" @keydown.esc.stop="emit('cancel')">
    <p>{{ t("onlineDebugHistory.repairHint") }}</p>
    <label v-for="(field, index) in plan.fields" :key="field.path">
      {{ label(field) }} · {{ t('debugLoop.fieldState.' + field.status) }}
      <input v-model="values[index]" type="password" autocomplete="new-password" :data-path="field.path" :disabled="disabled" />
    </label>
    <p v-if="invalid" role="alert">{{ t("onlineDebugHistory.invalidRepair") }}</p>
    <div class="actions">
      <button type="button" @click="emit('cancel')">{{ t('common.cancel') }}</button>
      <button type="button" data-testid="online-debug-history-confirm" :disabled="!ready" @click="confirm">{{ t('debugLoop.restoreFreeRequest') }}</button>
    </div>
  </div>
</template>

<style scoped>
.repair { display:grid; gap:8px; padding:10px; background:var(--subtle); border-radius:var(--radius-sm); overflow-wrap:anywhere; }
.repair p { margin:0; color:var(--text-muted); font-size:var(--font-size-sm); }
.repair [role="alert"] { color:var(--fail); }
.repair label { display:grid; gap:4px; min-width:0; }
.repair input, .repair button { padding:5px 8px; min-width:0; color:var(--text); background:var(--control-bg); font:inherit; border:1px solid var(--border); border-radius:var(--radius-sm); }
.actions { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:8px; }
.actions button { cursor:pointer; }
.actions button:disabled { opacity:.5; cursor:not-allowed; }
</style>
