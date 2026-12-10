<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { PluginsStore } from "../stores/plugins.js";
import type { PluginLoadEntry } from "../../../shared/plugins/contract.js";
import EmptyState from "./EmptyState.vue";
import { ReloadOutlined } from "@ant-design/icons-vue";
const props = defineProps<{ plugins: PluginsStore }>();
const { t, te } = useI18n();
const categories = ["protocols", "auths", "asserts", "scripts", "reporters", "importers"] as const;
const groups = (p: PluginLoadEntry) => categories.filter(k => p.contributions?.[k].length).map(k => ({ key: k, names: p.contributions![k] }));
const stageLabel = (stage: string) => te(`plugins.stages.${stage}`) ? t(`plugins.stages.${stage}`) : stage;
const reasonLabel = (p: PluginLoadEntry) => p.code && te(`plugins.reasons.${p.code}`) ? t(`plugins.reasons.${p.code}`) : p.error;
/** 纯展示：清单计数与状态色调；不改变 store 状态或任何请求。 */
const counts = computed(() => {
  const entries = props.plugins.entries;
  return {
    total: entries.length,
    loaded: entries.filter((entry) => entry.kind === "loaded").length,
    disabled: entries.filter((entry) => entry.kind === "disabled").length,
    failed: entries.filter((entry) => entry.kind === "failed").length,
  };
});
const kindTone = (kind: PluginLoadEntry["kind"]): string =>
  kind === "loaded" ? "tone-pass" : kind === "disabled" ? "tone-neutral" : "tone-fail";
const configRules: Record<string, string> = {
  "Config must be a plain object": "object",
  "Config field is not declared": "undeclared",
  "Required config field is missing": "required",
  "Config value must match the declared type and choices": "type",
};
const reasonDetail = (p: PluginLoadEntry): string => {
  const message = p.error?.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (/^[{\[]/.test(message)) return "";
  if (p.code !== "invalid_config") return message;
  // The loader joins stable SDK rules as path: reason; preserve author field names.
  return message.split("; ").map(part => {
    const separator = part.lastIndexOf(": ");
    const path = separator < 0 ? "" : part.slice(0, separator + 2);
    const rule = separator < 0 ? part : part.slice(separator + 2);
    return configRules[rule] ? path + t(`plugins.configRules.${configRules[rule]}`) : part;
  }).join("; ");
};
</script>

<template>
  <section class="plugins-view" data-testid="plugins-view">
    <header class="pv-head">
      <div class="pv-head-text">
        <h3 class="pv-title">{{ t('plugins.title') }}</h3>
        <p v-if="plugins.hostVersion" class="pv-meta">{{ t('plugins.hostVersion') }}: <span class="mono">{{ plugins.hostVersion }}</span> · {{ t('plugins.apiVersion') }} 1</p>
      </div>
      <button type="button" class="pv-refresh" data-testid="plugins-refresh" :disabled="plugins.loading" @click="plugins.refresh()">
        <ReloadOutlined :spin="plugins.loading" /> {{ t('plugins.refresh') }}
      </button>
    </header>
    <p class="pv-hint">{{ t('plugins.refreshHint') }}</p>

    <div v-if="plugins.entries.length" class="pv-counts">
      <span class="pv-chip tone-pass">{{ t('plugins.kindLoaded') }} <b class="pv-num">{{ counts.loaded }}</b></span>
      <span class="pv-chip tone-neutral">{{ t('plugins.kindDisabled') }} <b class="pv-num">{{ counts.disabled }}</b></span>
      <span class="pv-chip tone-fail">{{ t('plugins.kindFailed') }} <b class="pv-num">{{ counts.failed }}</b></span>
    </div>

    <p v-if="!plugins.enabled" role="status" class="pv-banner tone-warn">{{ t('plugins.globallyDisabled') }}</p>
    <p v-if="plugins.error" role="alert" class="pv-banner tone-error" data-testid="plugins-error-alert">{{ plugins.error }}</p>
    <template v-else>
      <div v-if="plugins.loading && !plugins.entries.length" class="pv-skeleton" aria-hidden="true">
        <span class="pv-skeleton-row"></span><span class="pv-skeleton-row"></span><span class="pv-skeleton-row"></span>
      </div>
      <div v-else-if="plugins.entries.length === 0" class="pv-empty" data-testid="plugins-empty">
        <EmptyState :text="t('plugins.empty')" />
        <p class="pv-empty-guide">{{ t('plugins.emptyGuide') }}</p>
      </div>
      <div v-else class="table-scroll" role="region" :aria-label="t('plugins.title')" tabindex="0">
        <table class="pv-table" data-testid="plugins-table">
          <thead><tr>
            <th scope="col">{{ t('plugins.colName') }}</th><th scope="col">{{ t('plugins.status') }}</th>
            <th scope="col">{{ t('plugins.colVersion') }}</th><th scope="col">{{ t('plugins.colContrib') }}</th>
            <th scope="col">{{ t('plugins.colError') }}</th>
          </tr></thead>
          <tbody><tr v-for="(p, index) in plugins.entries" :key="p.key ?? `${p.kind}:${p.source ?? p.name}:${index}`" data-testid="plugins-row" :data-failed="p.kind === 'failed' ? 'true' : undefined">
            <td class="pv-name-cell">
              <strong class="pv-name">{{ p.name }}</strong>
              <div v-if="p.pluginId" class="pv-plugin-id">{{ p.pluginId }}</div>
              <div v-if="p.source" class="pv-source">
                <span class="pv-source-text" :title="p.source">{{ p.source }}</span>
                <details class="pv-source-details"><summary>{{ t('plugins.source') }}</summary><span>{{ p.source }}</span></details>
              </div>
            </td>
            <td><span class="pv-badge" :class="kindTone(p.kind)" data-testid="plugins-kind" :data-kind="p.kind">{{ t(p.kind === 'loaded' ? 'plugins.kindLoaded' : p.kind === 'disabled' ? 'plugins.kindDisabled' : 'plugins.kindFailed') }}</span></td>
            <td>
              <span class="mono pv-version">{{ p.version ?? '—' }}</span>
              <div v-if="p.apiVersion" class="pv-sub">{{ t('plugins.apiVersion') }} {{ p.apiVersion }}</div>
              <div v-if="p.requiredHost" class="pv-sub">{{ t('plugins.requiredHost') }}: <span class="mono">{{ p.requiredHost }}</span></div>
            </td>
            <td>
              <div v-for="g in groups(p)" :key="g.key" class="pv-contrib" data-testid="plugins-contrib-tag">
                <span class="pv-contrib-kind">{{ t(`plugins.contrib.${g.key}`) }}</span>
                <span class="pv-contrib-count">×{{ g.names.length }}</span>
                <span class="pv-contrib-names">{{ g.names.join(', ') }}</span>
              </div>
              <span v-if="!groups(p).length" class="pv-muted">—</span>
            </td>
            <td class="pv-error-cell"><template v-if="p.error">
              <div class="pv-error-text" data-testid="plugins-error">
                <div class="pv-reason">{{ reasonLabel(p) }}</div>
                <div v-if="reasonDetail(p) && reasonDetail(p) !== reasonLabel(p)" class="reason-detail">{{ reasonDetail(p) }}</div>
              </div>
              <dl class="pv-error-facts">
                <template v-if="p.code"><dt>{{ t('plugins.reasonCode') }}</dt><dd class="mono">{{ p.code }}</dd></template>
                <template v-if="p.stage"><dt>{{ t('plugins.stage') }}</dt><dd>{{ stageLabel(p.stage) }}</dd></template>
                <template v-if="p.actual !== undefined"><dt>{{ t('plugins.actual') }}</dt><dd class="mono">{{ p.actual }}</dd></template>
                <template v-if="p.required !== undefined"><dt>{{ t('plugins.required') }}</dt><dd class="mono">{{ p.required }}</dd></template>
              </dl>
              <p class="pv-repair">{{ t('plugins.repairAction') }}</p>
              <details v-if="reasonLabel(p) !== p.error"><summary>{{ t('plugins.originalError') }}</summary><span class="mono">{{ p.error }}</span></details>
            </template><span v-else class="pv-muted">—</span></td>
          </tr></tbody>
        </table>
      </div>
    </template>

    <section v-if="plugins.bindings.length" class="pv-bindings">
      <h4>{{ t('plugins.bindings') }}</h4>
      <ul><li v-for="b in plugins.bindings" :key="b.key">
        <span class="pv-badge tone-accent">{{ t(`plugins.contrib.${b.kind}`) }}</span>
        <span class="mono">{{ b.target }}</span>
        <span class="pv-arrow" aria-hidden="true">→</span>
        <span class="mono">{{ b.contributionId }}</span>
        <span class="pv-badge" :class="b.active ? 'tone-pass' : 'tone-warn'">{{ t(b.active ? 'plugins.bindingActive' : 'plugins.bindingUnavailable') }}</span>
      </li></ul>
    </section>

    <details v-if="plugins.entries.length" class="raw"><summary>{{ t('plugins.rawSummary') }}</summary><pre>{{ JSON.stringify({ plugins: plugins.entries, bindings: plugins.bindings }, null, 2) }}</pre></details>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.plugins-view { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 12px 14px; font-size: var(--font-size-md); color: var(--text); }
.pv-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.pv-head-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pv-title { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.pv-meta { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }
.pv-hint { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }

.pv-counts { display: flex; gap: 6px; flex-wrap: wrap; }
.pv-chip { display: inline-flex; align-items: center; gap: 5px; padding: 1px 9px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); }
.pv-chip.tone-pass { background: var(--pass-weak); color: var(--pass); }
.pv-chip.tone-fail { background: var(--fail-weak); color: var(--fail); }
.pv-num { font-variant-numeric: tabular-nums; font-weight: 600; }

.pv-banner { margin: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.pv-banner.tone-error { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.pv-banner.tone-warn { background: var(--warn-weak); border-color: var(--warn-border); color: var(--warn); }

.pv-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); }
.pv-empty-guide { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); text-align: center; overflow-wrap: anywhere; }
.pv-skeleton { display: flex; flex-direction: column; gap: 6px; }
.pv-skeleton-row { display: block; height: 30px; border-radius: var(--radius-sm); background: var(--subtle); }

.table-scroll { overflow: auto; max-width: 100%; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pv-table { width: 100%; min-width: 520px; table-layout: fixed; border-collapse: collapse; }
.pv-table th, .pv-table td { padding: 6px 10px; text-align: start; vertical-align: top; overflow-wrap: anywhere; }
.pv-table thead th {
  position: sticky; top: 0; z-index: 1; background: var(--workbench-form-table-head); color: var(--text-muted);
  font-size: var(--font-size-sm); font-weight: 600; white-space: nowrap; border-bottom: 1px solid var(--border);
}
.pv-table tbody tr + tr { border-top: 1px solid var(--divider); }
.pv-table tbody tr:hover { background: var(--hover); }
.pv-table tr[data-failed=true] { background: var(--fail-weak); }
.pv-table th:nth-child(1) { width: 28%; }
.pv-table th:nth-child(2) { width: 88px; }
.pv-table th:nth-child(3) { width: 116px; }

.pv-name { display: block; font-weight: 600; overflow-wrap: anywhere; }
.pv-plugin-id { color: var(--text-muted); font-family: var(--font-mono); font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.pv-source { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pv-source-text { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); font-family: var(--font-mono); font-size: var(--font-size-xs); }
.pv-source-details summary { padding: 2px 0; font-size: var(--font-size-xs); }
.pv-source-details span { display: block; max-height: 160px; overflow: auto; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: var(--font-size-xs); }

.pv-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; }
.pv-badge.tone-pass { background: var(--pass-weak); color: var(--pass); }
.pv-badge.tone-warn { background: var(--warn-weak); color: var(--warn); }
.pv-badge.tone-fail { background: var(--fail-weak); color: var(--fail); }
.pv-badge.tone-accent { background: var(--accent-weak); color: var(--accent); }

.pv-version { display: block; }
.pv-sub { color: var(--text-muted); font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.pv-muted { color: var(--text-subtle); }

.pv-contrib { display: flex; align-items: baseline; gap: 5px; flex-wrap: wrap; padding: 2px 0; font-size: var(--font-size-xs); }
.pv-contrib-kind { padding: 0 6px; border-radius: var(--radius-full); background: var(--accent-weak); color: var(--accent); }
.pv-contrib-count { color: var(--text-muted); font-variant-numeric: tabular-nums; }
.pv-contrib-names { color: var(--text-secondary); overflow-wrap: anywhere; }

.pv-error-text { color: var(--fail); font-size: var(--font-size-sm); }
.reason-detail { max-height: 160px; overflow: auto; color: var(--text-secondary); }
.pv-error-facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 8px; margin: 6px 0 0; font-size: var(--font-size-xs); }
.pv-error-facts dt { color: var(--text-muted); }
.pv-error-facts dd { margin: 0; overflow-wrap: anywhere; }
.pv-repair { margin: 6px 0 0; color: var(--text-muted); font-size: var(--font-size-xs); }
.pv-error-cell details span { display: block; max-height: 160px; overflow: auto; overflow-wrap: anywhere; }

.pv-bindings { display: flex; flex-direction: column; gap: 6px; }
.pv-bindings h4 { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.pv-bindings ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.pv-bindings li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 30px; padding: 4px 0; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.pv-bindings li:last-child { border-bottom: 0; }
.pv-arrow { color: var(--text-subtle); }

.raw pre {
  max-height: 260px; overflow: auto; margin: 0 0 10px; padding: 10px; border-radius: var(--radius-sm);
  background: var(--subtle); white-space: pre-wrap; overflow-wrap: anywhere;
  font-family: var(--font-mono); font-size: var(--font-size-sm);
}
</style>
