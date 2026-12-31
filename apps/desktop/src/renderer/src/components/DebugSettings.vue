<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, InputNumber as AInputNumber, Modal as AModal, Table as ATable } from "ant-design-vue";
import type { ApiccApi, DebugCookieSummary } from "../../../shared/types.js";
import type { useDebugStore } from "../stores/debug.js";
import type { useEditorStore } from "../stores/editor.js";
import type { RequestTab } from "../stores/requestTabs.js";

const props = defineProps<{
  open: boolean;
  api: ApiccApi;
  protocol?: import("@apitern/core").ApiRequest["protocol"];
  agent?: boolean;
  overrides?: import("@apitern/core").RequestSettingsOverride;
  debug?: ReturnType<typeof useDebugStore>;
  editor?: ReturnType<typeof useEditorStore>;
  requestTab?: RequestTab | null;
}>();
const dialogBody=ref<HTMLElement>();
watch([()=>props.open,dialogBody],([open,body])=>{
  if (!open || !body) return;
  void nextTick(()=>{
    if (props.open && body.isConnected && !body.contains(document.activeElement)) body.focus({preventScroll:true});
  });
},{flush:"post"});
const emit = defineEmits<{ (event: "update:overrides", value: import("@apitern/core").RequestSettingsOverride): void; (event: "close"): void }>();
const { t, locale } = useI18n();
const cookies = ref<Awaited<ReturnType<ApiccApi["debugCookiesList"]>>>([]);
const cookieError = ref("");
const loadingCookies = ref(false);

const requestTabState = computed(() => props.requestTab ? props.debug?.requestTabState(props.requestTab) : null);
const original = computed(() => props.overrides ?? requestTabState.value?.settings ?? props.debug?.settings ?? {});
const settings = ref<import("@apitern/core").RequestSettingsOverride>({});
const environmentId = computed(() => requestTabState.value?.selectedEnvironmentId
  ?? props.editor?.envs.find((item) => item.name === props.debug?.selectedEnvName)?.id);
const cookieInput = computed(() => props.overrides || props.requestTab?.source.kind === "free" ? null : props.editor?.locator
  ? { locator: props.editor.locator, ...(environmentId.value ? { environmentId: environmentId.value } : {}) }
  : null);
const cookieColumns = computed(() => [
  { key: "name", dataIndex: "name", title: t("debugLoop.cookieName") },
  { key: "domain", dataIndex: "domain", title: t("debugLoop.cookieDomain") },
  { key: "path", dataIndex: "path", title: t("debugLoop.cookiePath") },
  { key: "flags", dataIndex: "secure", title: t("debugLoop.cookieFlags") },
]);

const defaults = {
  connectTimeoutMs: 10_000,
  headersTimeoutMs: 30_000,
  bodyTimeoutMs: 30_000,
  totalTimeoutMs: 30_000,
  uploadLimitBytes: 64 * 1024 * 1024,
  responseLimitBytes: 32 * 1024 * 1024,
};
type NumericSetting = keyof typeof defaults;

const http = computed(() => !props.protocol || props.protocol === "http");
const timeoutSettings = computed<NumericSetting[]>(() => http.value
  ? ["connectTimeoutMs", "headersTimeoutMs", "bodyTimeoutMs", "totalTimeoutMs"] : ["connectTimeoutMs","totalTimeoutMs"]);
const transferSettings: NumericSetting[] = ["uploadLimitBytes", "responseLimitBytes"];

function settingValue(key: NumericSetting): number {
  return settings.value[key] ?? defaults[key];
}

function updateSettings(value: typeof settings.value) {
  settings.value = value;
}

function apply() {
  if (!props.open) return;
  const value = {...settings.value};
  if (requestTabState.value) requestTabState.value.settings = value;
  else if (props.overrides) emit("update:overrides", value);
  else if (props.debug) props.debug.settings = value;
  emit("close");
}

function updateSetting(key: NumericSetting, value: number | null) {
  if (value === null || !Number.isFinite(value) || value <= 0) return;
  updateSettings({ ...settings.value, [key]: Math.floor(value) });
}

function updateFollowRedirects(value: boolean) {
  updateSettings({ ...settings.value, followRedirects: value, maxRedirects: value ? settings.value.maxRedirects ?? 10 : 0 });
}

function updateMaxRedirects(value: number | null) {
  if (value === null || !Number.isInteger(value) || value < 0 || value > 10) return;
  updateSettings({ ...settings.value, maxRedirects: value, followRedirects: value > 0 });
}

/** 数值单位可读化：毫秒显示为秒，字节显示为 MiB；原值不改写。 */
function formatAmount(value: number, fractionDigits: number): string {
  return value.toLocaleString(locale.value, { maximumFractionDigits: fractionDigits });
}

function secondsHint(ms: number): string {
  return t("debugLoop.unitSeconds", { value: formatAmount(ms / 1000, 2) });
}

function mebibyteHint(bytes: number): string {
  return t("debugLoop.unitMiB", { value: formatAmount(bytes / (1024 * 1024), 2) });
}

function cookieCell(record: unknown, dataIndex: unknown): string {
  const key = Array.isArray(dataIndex) ? dataIndex[0] : dataIndex;
  const cookie = record as Partial<DebugCookieSummary>;
  if (key === "name") return cookie.name || "—";
  if (key === "domain") return cookie.domain || "—";
  if (key === "path") return cookie.path || "—";
  return "—";
}

async function refreshCookies() {
  if (!cookieInput.value) { cookies.value = []; return; }
  loadingCookies.value = true;
  cookieError.value = "";
  try { cookies.value = await props.api.debugCookiesList(cookieInput.value); }
  catch (error) { cookieError.value = error instanceof Error ? error.message : String(error); }
  finally { loadingCookies.value = false; }
}

async function clearCookies() {
  if (!cookieInput.value || cookies.value.length === 0) return;
  if (!window.confirm(t("debugLoop.clearCookiesConfirm"))) return;
  try {
    await props.api.debugCookiesClear(cookieInput.value);
    cookies.value = [];
  } catch (error) { cookieError.value = error instanceof Error ? error.message : String(error); }
}

watch(() => [props.open, props.editor?.activeKey, props.requestTab?.tabId, environmentId.value] as const, ([open]) => {
  settings.value = open ? {...original.value} : {};
  if (open) void refreshCookies();
}, {immediate:true});
</script>

<template>
  <a-modal :open="open" :title="t('debugLoop.settingsTitle')" :mask-closable="false" width="min(760px, calc(100vw - 24px))" centered :body-style="{ maxHeight: 'calc(100dvh - 180px)', overflow: 'auto' }" @cancel="emit('close')">
    <div ref="dialogBody" tabindex="-1" class="settings" data-testid="debug-settings">
      <div class="settings-note">
        {{ locale.startsWith("zh") ? "仅当前页签" : "Current tab only" }} · {{ t(agent ? 'onlineExecution.agent' : 'onlineExecution.local') }}
      </div>

      <section class="setting-card" data-testid="debug-settings-timeouts">
        <header class="card-head">
          <h3>{{ t("debugLoop.groupTimeouts") }}</h3>
          <p class="card-note">{{ t("debugLoop.hintTimeouts") }}</p>
        </header>
        <div class="field-grid">
          <label v-for="key in timeoutSettings" :key="key" class="field">
            <span class="field-label">{{ t(`debugLoop.${key}`) }}</span>
            <a-input-number :value="settingValue(key)" :min="1" :max="600000" :data-testid="`debug-setting-${key}`" @update:value="(value) => updateSetting(key, value as number | null)" />
            <span class="field-hint">{{ secondsHint(settingValue(key)) }}</span>
          </label>
        </div>
      </section>

      <section v-if="http" class="setting-card" data-testid="debug-settings-redirects">
        <header class="card-head">
          <h3>{{ t("debugLoop.groupRedirects") }}</h3>
          <p class="card-note">{{ t("debugLoop.hintRedirects") }}</p>
        </header>
        <div class="field-grid">
          <label class="field field-toggle">
            <span class="field-label">{{ t("debugLoop.followRedirects") }}</span>
            <input type="checkbox" :checked="settings.followRedirects ?? false" data-testid="debug-setting-followRedirects" @change="updateFollowRedirects(($event.target as HTMLInputElement).checked)" />
          </label>
          <label class="field">
            <span class="field-label">{{ t("debugLoop.maxRedirects") }}</span>
            <a-input-number :value="settings.maxRedirects ?? 10" :min="0" :max="10" :disabled="!(settings.followRedirects ?? false)" data-testid="debug-setting-maxRedirects" @update:value="(value) => updateMaxRedirects(value as number | null)" />
          </label>
        </div>
      </section>

      <section v-if="http" class="setting-card" data-testid="debug-settings-limits">
        <header class="card-head">
          <h3>{{ t("debugLoop.groupTransferLimits") }}</h3>
          <p class="card-note">{{ t("debugLoop.hintTransferLimits") }}</p>
        </header>
        <div class="field-grid">
          <label v-for="key in transferSettings" :key="key" class="field">
            <span class="field-label">{{ t(`debugLoop.${key}`) }}</span>
            <a-input-number :value="settingValue(key)" :min="1" :max="key === 'uploadLimitBytes' ? 1073741824 : 134217728" :data-testid="`debug-setting-${key}`" @update:value="(value) => updateSetting(key, value as number | null)" />
            <span class="field-hint">{{ mebibyteHint(settingValue(key)) }}</span>
          </label>
        </div>
      </section>

      <section v-if="!overrides && requestTab?.source.kind !== 'free'" class="setting-card" data-testid="debug-settings-cookies">
        <header class="card-head">
          <h3>{{ t("debugLoop.cookiesTitle") }}</h3>
          <p class="card-note">{{ t("debugLoop.cookiesNote") }}</p>
          <div class="card-actions">
            <a-button size="small" :loading="loadingCookies" data-testid="debug-cookies-refresh" @click="refreshCookies">{{ t("debugLoop.refresh") }}</a-button>
            <a-button size="small" danger :disabled="cookies.length === 0" data-testid="debug-cookies-clear" @click="clearCookies">{{ t("debugLoop.clearCookies") }}</a-button>
          </div>
        </header>
        <a-alert v-if="cookieError" type="error" show-icon :message="cookieError" data-testid="debug-cookies-error" />
        <a-table :scroll="{ x: 650 }" size="small" :pagination="false" :columns="cookieColumns" :data-source="cookies" row-key="name" data-testid="debug-cookies">
          <template #bodyCell="{ column, record }">
            <span v-if="column.key === 'flags'">{{ [record.secure ? 'Secure' : '', record.httpOnly ? 'HttpOnly' : '', record.sameSite].filter(Boolean).join(' · ') || '—' }}</span>
            <span v-else>{{ cookieCell(record, column.dataIndex) }}</span>
          </template>
        </a-table>
      </section>
    </div>
    <template #footer>
      <div class="footer-actions">
        <a-button type="link" data-testid="debug-settings-reset" @click="updateSettings({})">{{ locale.startsWith("zh") ? "恢复默认" : "Reset" }}</a-button>
        <a-button data-testid="debug-settings-cancel" @click="emit('close')">{{ t("common.cancel") }}</a-button>
        <a-button type="primary" data-testid="debug-settings-apply" @click="apply">{{ t("quality.apply") }}</a-button>
      </div>
    </template>
  </a-modal>
</template>

<style scoped>
.footer-actions {display:flex;align-items:center;gap:8px;}
.footer-actions > :first-child {margin-inline-end:auto;padding-inline-start:0;}
.settings { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.settings-note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.6; }
.setting-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.card-head { display: flex; flex-direction: column; gap: 3px; }
.card-head h3 { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.card-note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.6; }
.card-actions { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 12px 16px; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field-label { color: var(--text); font-size: var(--font-size-md); }
.field-hint { color: var(--text-muted); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; }
.field-toggle { flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; }
.field-toggle input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--accent); cursor: pointer; }
.setting-card :deep(.ant-input-number) { width: 100%; }
.setting-card :deep(.ant-input-number-input) { font-variant-numeric: tabular-nums; }
.setting-card :deep(th) { white-space: nowrap; }
.setting-card :deep(.ant-table) { border: 1px solid var(--border); border-radius: var(--radius-md); }
</style>
