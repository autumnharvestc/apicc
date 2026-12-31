<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { OnlineExecutionStore } from "../stores/onlineExecution.js";
import { DEFAULT_ONLINE_EXECUTION_CACHE_PREFERENCES, OnlineExecutionCachePreferencesSchema, type OnlineExecutionCachePreferences } from "../stores/onlineExecutionCachePreferences.js";

const props = withDefaults(defineProps<{
  execution: Pick<OnlineExecutionStore, "cachePreferences" | "cacheUsage" | "setCachePreferences" | "cachePreferenceDiagnostic">;
  open?: boolean;
}>(), { open: true });
const { t, locale } = useI18n();
type Field = keyof OnlineExecutionCachePreferences;
const fields: Array<{ key: Field; min: number; max: number; unit: string; testId: string }> = [
  { key: "maxInactiveContexts", min: 0, max: 200, unit: "contextsUnit", testId: "execution-cache-max-contexts" },
  { key: "inactiveTtlMinutes", min: 1, max: 1440, unit: "minutesUnit", testId: "execution-cache-ttl" },
  { key: "maxInactivePayloadMiB", min: 1, max: 512, unit: "mibUnit", testId: "execution-cache-max-payload" },
];
const draft = reactive(Object.fromEntries(fields.map(field => [field.key, String(props.execution.cachePreferences[field.key])])) as Record<Field, string>);
const saved = ref(false);
const failure = ref("");
function values() { return Object.fromEntries(fields.map(field => [field.key, draft[field.key].trim() === "" ? NaN : Number(draft[field.key])])); }
const parsed = computed(() => OnlineExecutionCachePreferencesSchema.safeParse(values()));
const dirty = computed(() => fields.some(field => draft[field.key] !== String(props.execution.cachePreferences[field.key])));
const usage = computed(() => props.execution.cacheUsage);
const payloadMiB = computed(() => {
  const bytes = usage.value.inactivePayloadBytes;
  if (bytes > 0 && bytes < 0.01 * 1024 * 1024) return t("executionCacheSettings.belowMiB");
  return `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }).format(bytes / 1024 / 1024)} MiB`;
});
function errorText(code: string | null) {
  switch (code) {
    case "online-cache-settings-invalid": return t("executionCacheSettings.invalid");
    case "online-cache-settings-save-failed": return t("executionCacheSettings.saveFailed");
    case "online-cache-settings-corrupt": return t("executionCacheSettings.corrupt");
    case "online-cache-settings-unavailable": return t("executionCacheSettings.unavailable");
    default: return code;
  }
}
function hydrate() {
  for (const field of fields) draft[field.key] = String(props.execution.cachePreferences[field.key]);
  saved.value = false; failure.value = "";
}
watch(() => props.open, open => { if (open && !dirty.value) hydrate(); });
watch(() => props.execution.cachePreferences, (_next, previous) => {
  if(fields.every(field=>draft[field.key]===String(previous[field.key])))hydrate();
}, { flush: "sync" });
function edit(key: Field, event: Event) { draft[key] = (event.target as HTMLInputElement).value; saved.value = false; failure.value = ""; }
function save() {
  saved.value = false; failure.value = "";
  const result = parsed.value;
  if (!result.success) { failure.value = "online-cache-settings-invalid"; return; }
  try {
    props.execution.setCachePreferences(result.data);
    hydrate(); saved.value = true;
  } catch (error) { failure.value = error instanceof Error ? error.message : String(error); }
}
defineExpose({ dirty, discard: hydrate, commit: () => { save(); return saved.value; } });
</script>

<template>
  <section class="execution-cache-settings" data-testid="execution-cache-settings" aria-labelledby="execution-cache-title">
    <header class="cache-head">
      <h3 id="execution-cache-title">{{ t('executionCacheSettings.title') }}</h3>
      <div class="cache-lead" data-testid="cache-effective">{{t("quality.device")}}
        <span v-for="field in fields" :key="field.key"> · {{execution.cachePreferences[field.key]}} {{t("executionCacheSettings."+field.unit)}}</span>
      </div>
      <p class="cache-lead">{{ t('executionCacheSettings.localOnly') }}</p>
    </header>
    <p v-if="execution.cachePreferenceDiagnostic && execution.cachePreferenceDiagnostic !== failure" class="notice notice-warn" role="alert" data-testid="execution-cache-diagnostic">{{ errorText(execution.cachePreferenceDiagnostic) }}</p>
    <form data-testid="execution-cache-form" @submit.prevent="save">
      <fieldset class="cache-group">
        <legend>{{ t('executionCacheSettings.limitsTitle') }}</legend>
        <label v-for="field in fields" :key="field.key" class="cache-field">
          <span class="cache-label">{{ t(`executionCacheSettings.${field.key}`) }}</span>
          <span class="cache-value">
            <input :data-testid="field.testId" :value="draft[field.key]" type="number" :min="field.min" :max="field.max" step="1" required @input="edit(field.key, $event)" />
            <span class="cache-unit">{{ t(`executionCacheSettings.${field.unit}`) }}</span>
          </span>
          <small class="cache-range">{{ t('executionCacheSettings.range', { default: DEFAULT_ONLINE_EXECUTION_CACHE_PREFERENCES[field.key], min: field.min, max: field.max, unit: t(`executionCacheSettings.${field.unit}`) }) }}</small>
        </label>
        <p class="hint">{{ t('executionCacheSettings.zeroHint') }}</p>
      </fieldset>
      <p v-if="dirty && !parsed.success" class="error" role="alert" data-testid="execution-cache-invalid">{{ t('executionCacheSettings.invalid') }}</p>
      <div class="save-row">
        <button v-if="dirty" type="button" data-testid="execution-cache-cancel" @click="hydrate">{{t("quality.cancel")}}</button>
        <button type="submit" class="save-button" data-testid="execution-cache-save" :disabled="!parsed.success">{{ t("quality.save") }}</button>
        <span v-if="dirty" class="unsaved">{{ t('executionCacheSettings.unsaved') }}</span>
      </div>
      <p v-if="failure" role="alert" class="error" data-testid="execution-cache-error">{{ errorText(failure) }}</p>
      <p v-if="saved" role="status" class="notice notice-pass" data-testid="execution-cache-saved">{{ t('executionCacheSettings.saved') }}</p>
    </form>
    <section class="cache-usage">
      <h4>{{ t('executionCacheSettings.usageTitle') }}</h4>
      <dl data-testid="execution-cache-usage">
        <div class="usage-row">
          <dt>{{ t('executionCacheSettings.currentContexts') }}</dt>
          <dd class="usage-value num" data-testid="execution-cache-current">{{ usage.currentContexts }}</dd>
        </div>
        <div class="usage-row">
          <dt>{{ t('executionCacheSettings.protectedContexts') }}</dt>
          <dd class="usage-value num" data-testid="execution-cache-protected">{{ usage.protectedContexts }}</dd>
        </div>
        <div class="usage-row">
          <dt>{{ t('executionCacheSettings.inactiveContexts') }}</dt>
          <dd class="usage-value num" data-testid="execution-cache-inactive">{{ usage.inactiveContexts }}</dd>
        </div>
        <div class="usage-row">
          <dt>{{ t('executionCacheSettings.inactivePayload') }}</dt>
          <dd class="usage-value num" data-testid="execution-cache-payload" :title="t('executionCacheSettings.rawBytes', { bytes: usage.inactivePayloadBytes })">{{ payloadMiB }}</dd>
        </div>
      </dl>
      <p v-if="usage.overLimit" role="status" class="notice notice-warn" data-testid="execution-cache-over-limit">{{ t('executionCacheSettings.overLimit') }}</p>
    </section>
    <details class="cache-details">
      <summary>{{ t('executionCacheSettings.cleanupDetails') }}</summary>
      <ul class="cache-notes">
        <li>{{ t('executionCacheSettings.cleanupHint') }}</li>
        <li>{{ t('executionCacheSettings.restoreHint') }}</li>
        <li>{{ t('executionCacheSettings.ttlHint') }}</li>
        <li>{{ t('executionCacheSettings.estimateHint') }}</li>
      </ul>
    </details>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.execution-cache-settings { display: flex; flex-direction: column; gap: 12px; margin: 16px 0; padding: 14px 16px 16px; min-width: 0; overflow-wrap: anywhere; font-size: var(--font-size-md); border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); }
.cache-head { display: flex; flex-direction: column; gap: 4px; }
.cache-head h3 { margin: 0; font-size: var(--font-size-lg); }
.cache-lead { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.6; }
.cache-group { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 10px 12px 12px; }
.cache-group legend { font-size: var(--font-size-xs); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.cache-field { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 12px; min-width: 0; }
.cache-label { color: var(--text-secondary); font-size: var(--font-size-sm); }
.cache-value { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.cache-value input { width: 96px; max-width: 100%; font-family: var(--font-mono); font-variant-numeric: tabular-nums; text-align: right; }
.cache-unit { color: var(--text-muted); font-size: var(--font-size-sm); }
.cache-range { grid-column: 1 / -1; color: var(--text-muted); font-size: var(--font-size-xs); }
.hint { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.6; }
.save-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.save-button { background: var(--accent); border-color: var(--accent); color: var(--on-accent); box-shadow: var(--shadow-xs); }
.save-button:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); color: var(--on-accent); }
.save-button:disabled { background: var(--accent); border-color: var(--accent); color: var(--on-accent); opacity: .5; }
.unsaved { color: var(--warn); font-size: var(--font-size-sm); }
.notice { margin: 0; padding: 8px 10px; border-radius: var(--radius-sm); font-size: var(--font-size-sm); line-height: 1.6; overflow-wrap: anywhere; }
.notice-warn { border-left: 3px solid var(--warn); background: var(--warn-weak); color: var(--text); }
.notice-pass { border-left: 3px solid var(--pass); background: var(--pass-weak); color: var(--text); }
.error { margin: 0; padding: 8px 10px; border-radius: var(--radius-sm); border-left: 3px solid var(--fail); background: var(--fail-weak); color: var(--text); font-size: var(--font-size-sm); line-height: 1.6; overflow-wrap: anywhere; }
.cache-usage { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.cache-usage h4 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.cache-usage dl { display: flex; flex-direction: column; gap: 4px; margin: 0; }
.usage-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; min-width: 0; }
.usage-row dt { margin: 0; color: var(--text-secondary); font-size: var(--font-size-sm); }
.usage-row dd { margin: 0; font-family: var(--font-mono); font-size: var(--font-size-md); font-weight: 600; }
.cache-details { border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); padding: 8px 12px; }
.cache-details summary { font-size: var(--font-size-sm); font-weight: 600; }
.cache-notes { margin: 8px 0 0; padding-left: 18px; }
.cache-notes li { margin: 6px 0; color: var(--text-secondary); font-size: var(--font-size-sm); line-height: 1.6; }
</style>
