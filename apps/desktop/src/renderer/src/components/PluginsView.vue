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
  // Both values are already displayed with localized labels. Keep the host's
  // original diagnostic under the existing disclosure, in its original language.
  if ((p.code === "host_incompatible" || p.code === "api_incompatible") &&
      p.actual !== undefined && p.required !== undefined) return "";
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
            <th scope="col">{{ t('plugins.colVersion') }}</th>
          </tr></thead>
          <tbody v-for="(p, index) in plugins.entries" :key="p.key ?? `${p.kind}:${p.source ?? p.name}:${index}`"
            data-testid="plugins-row" :data-failed="p.kind === 'failed' ? 'true' : undefined">
            <tr>
              <th scope="rowgroup" class="pv-name-cell">
                <strong class="pv-name" :class="{ 'pv-source-text': p.name === p.source, 'pv-plugin-id': p.name === p.pluginId }"
                  :title="p.name === p.source ? p.source : undefined">{{ p.name }}</strong>
              </th>
              <td><span class="pv-badge" :class="kindTone(p.kind)" data-testid="plugins-kind" :data-kind="p.kind">{{ t(p.kind === 'loaded' ? 'plugins.kindLoaded' : p.kind === 'disabled' ? 'plugins.kindDisabled' : 'plugins.kindFailed') }}</span></td>
              <td><span class="mono pv-version">{{ p.version ?? '—' }}</span></td>
            </tr>
            <tr v-if="(p.pluginId && p.pluginId !== p.name) || p.source || p.apiVersion || p.requiredHost || p.contributions || p.error">
              <td colspan="3" class="pv-details">
                <div v-if="p.pluginId && p.pluginId !== p.name" class="pv-plugin-id">{{ p.pluginId }}</div>
                <div v-if="p.apiVersion || p.requiredHost" class="pv-compatibility">
                  <span v-if="p.apiVersion" class="pv-sub">{{ t('plugins.apiVersion') }} {{ p.apiVersion }}</span>
                  <span v-if="p.requiredHost" class="pv-sub">{{ t('plugins.requiredHost') }}: <span class="mono">{{ p.requiredHost }}</span></span>
                </div>
                <section v-if="p.contributions" class="pv-contributions">
                  <h4>{{ t('plugins.colContrib') }}</h4>
                  <ul v-if="groups(p).length">
                    <li v-for="g in groups(p)" :key="g.key" class="pv-contrib" data-testid="plugins-contrib-tag">
                      <span class="pv-contrib-kind">{{ t(`plugins.contrib.${g.key}`) }}</span>
                      <span class="pv-contrib-count">×{{ g.names.length }}</span>
                      <span class="pv-contrib-names" role="list">
                        <span v-for="name in g.names" :key="name" role="listitem" class="pv-contrib-id">{{ name }}</span>
                      </span>
                    </li>
                  </ul>
                  <span v-else>—</span>
                </section>
                <section v-if="p.error" class="pv-error-cell">
                  <h4>{{ t('plugins.colError') }}</h4>
                  <div class="pv-error-text" data-testid="plugins-error">
                    <div class="pv-reason">{{ reasonLabel(p) }}</div>
                    <div v-if="reasonDetail(p) && reasonDetail(p) !== reasonLabel(p)" class="reason-detail" tabindex="0">{{ reasonDetail(p) }}</div>
                  </div>
                  <dl class="pv-error-facts">
                    <template v-if="p.code"><dt>{{ t('plugins.reasonCode') }}</dt><dd class="mono">{{ p.code }}</dd></template>
                    <template v-if="p.stage"><dt>{{ t('plugins.stage') }}</dt><dd>{{ stageLabel(p.stage) }}</dd></template>
                    <template v-if="p.actual !== undefined"><dt>{{ t('plugins.actual') }}</dt><dd class="mono">{{ p.actual }}</dd></template>
                    <template v-if="p.required !== undefined"><dt>{{ t('plugins.required') }}</dt><dd class="mono">{{ p.required }}</dd></template>
                  </dl>
                  <p class="pv-repair">{{ t('plugins.repairAction') }}</p>
                  <details v-if="reasonLabel(p) !== p.error"><summary>{{ t('plugins.originalError') }}</summary><span class="mono" tabindex="0">{{ p.error }}</span></details>
                </section>
                <div v-if="p.source" class="pv-source">
                  <details class="pv-source-details"><summary>{{ t('plugins.source') }}</summary><span class="mono" tabindex="0">{{ p.source }}</span></details>
                  <span v-if="p.source !== p.name" class="pv-source-text" :title="p.source">{{ p.source }}</span>
                </div>
              </td>
            </tr>
          </tbody>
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

.table-scroll {
  container-type: inline-size; min-width: 0; max-width: 100%; overflow: auto;
  border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg);
}
.table-scroll:focus-visible, summary:focus-visible, details span[tabindex]:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pv-table { width: 100%; min-width: 304px; table-layout: fixed; border-collapse: collapse; }
.pv-table th, .pv-table td { box-sizing: border-box; padding: 8px 10px; text-align: start; vertical-align: top; overflow-wrap: anywhere; }
.pv-table thead th {
  position: sticky; top: 0; z-index: 1; background: var(--workbench-form-table-head); color: var(--text-muted);
  font-size: var(--font-size-sm); font-weight: 600; white-space: nowrap; border-bottom: 1px solid var(--border);
}
.pv-table thead th:nth-child(2), .pv-table thead th:nth-child(3) { width: 94px; }
.pv-table tbody + tbody { border-top: 1px solid var(--border); }
.pv-table tbody:hover { background: var(--hover); }
.pv-table tbody[data-failed=true] { background: var(--fail-weak); }
.pv-table .pv-details { padding-top: 0; }
.pv-details > * + * { margin-top: 6px; }
.pv-details h4 { margin: 0 0 4px; font-size: var(--font-size-sm); font-weight: 600; }

.pv-name { display: block; font-weight: 600; overflow-wrap: anywhere; }
.pv-details .pv-plugin-id, .pv-source .pv-source-text { color: var(--text-secondary); font-family: var(--font-mono); font-size: var(--font-size-sm); }
.pv-compatibility, .pv-source { display: flex; align-items: baseline; gap: 4px 12px; }
.pv-compatibility { flex-wrap: wrap; }
.pv-source-text { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-source-details { flex: none; }
.pv-source-details[open] { width: 100%; }
.pv-source-details[open] + .pv-source-text { display: none; }
.pv-details summary { padding: 3px 0; font-size: var(--font-size-sm); }
.pv-details details span { display: block; max-height: 160px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }

.pv-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; }
.pv-badge.tone-pass { background: var(--pass-weak); color: var(--pass); }
.pv-badge.tone-warn { background: var(--warn-weak); color: var(--warn); }
.pv-badge.tone-fail { background: var(--fail-weak); color: var(--fail); }
.pv-badge.tone-accent { background: var(--accent-weak); color: var(--accent); }

.pv-version { display: block; }
.pv-sub { color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }

.pv-contributions ul {
  display: grid; grid-template-columns: max-content max-content minmax(0, 1fr); gap: 6px 8px;
  margin: 0; padding: 0; list-style: none; font-size: var(--font-size-sm);
}
.pv-contrib { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: baseline; }
.pv-contrib-kind { justify-self: start; padding: 0 6px; border-radius: var(--radius-full); background: var(--accent-weak); color: var(--accent); }
.pv-contrib-count { color: var(--text-muted); font-variant-numeric: tabular-nums; }
.pv-contrib-names { color: var(--text-secondary); font-family: var(--font-mono); overflow-wrap: anywhere; }
.pv-contrib-id { display: block; max-width: 100%; }
.pv-contrib-id + .pv-contrib-id { margin-top: 3px; }
@container (max-width: 400px) {
  .pv-contrib-names { grid-column: 1 / -1; }
}

.pv-error-text { color: var(--fail); font-size: var(--font-size-sm); }
.reason-detail { color: var(--text-secondary); max-height: 160px; overflow: auto; }
.reason-detail:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pv-error-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 8px; margin: 6px 0 0; font-size: var(--font-size-sm); }
.pv-error-facts dt { color: var(--text-secondary); }
.pv-error-facts dd { margin: 0; overflow-wrap: anywhere; }
.pv-repair { margin: 6px 0 0; color: var(--text-secondary); font-size: var(--font-size-sm); }

.pv-bindings { display: flex; flex-direction: column; gap: 6px; }
.pv-bindings h4 { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.pv-bindings ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.pv-bindings li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 30px; padding: 4px 0; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.pv-bindings li:last-child { border-bottom: 0; }
.pv-bindings .pv-badge { box-sizing: border-box; max-width: 100%; white-space: normal; }
.pv-bindings .tone-warn { border-radius: var(--radius-sm); }
.pv-arrow { color: var(--text-subtle); }

.raw pre {
  max-height: 260px; overflow: auto; margin: 0 0 10px; padding: 10px; border-radius: var(--radius-sm);
  background: var(--subtle); white-space: pre-wrap; overflow-wrap: anywhere;
  font-family: var(--font-mono); font-size: var(--font-size-sm);
}
</style>
