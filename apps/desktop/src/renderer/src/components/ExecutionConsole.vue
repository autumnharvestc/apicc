<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CopyOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { DebugResult } from "@apitern/core";
import type { ConsoleRun } from "../execution/consoleRun.js";
import { recordTime } from "../execution/recordMessages.js";

type Entry = DebugResult["console"][number];
const props = defineProps<{
  entries?: DebugResult["console"];
  status?: DebugResult["consoleStatus"];
  omitted?: number;
  runs?: ConsoleRun[];
}>();
const { t, te, locale } = useI18n();
const levels: Entry["level"][] = ["log", "info", "warn", "error", "debug"];
const search = ref(""), level = ref("");
const cleared = ref(false);
const expanded = ref(new Set<string>());
const clipboard = ref<"" | "copied" | "copyFailed">("");
let copyIntent = 0;

watch([() => props.entries, () => props.runs], () => {
  cleared.value = false;
  search.value = level.value = "";
  expanded.value.clear();
  resetClipboard();
});
function resetClipboard() {
  ++copyIntent;
  clipboard.value = "";
}
watch([search, level, cleared], resetClipboard);

function label(group: "sources" | "scopes" | "codes", value?: string) {
  if (!value) return "";
  const key = `executionConsole.${group}.${value}`;
  return te(key) ? t(key) : value;
}
function preview(message: string) {
  // Limit both wide lines and stack traces. Filtering and copying use the complete retained message.
  const head = message.slice(0, 256).split("\n", 4).join("\n");
  return head.length < message.length ? head.replace(/[\uD800-\uDBFF]$/, "") + "…" : message;
}
function describe(entry: Entry, id: string) {
  const time = recordTime(entry.at, locale.value);
  const severity = t(`reportPresentation.consoleLevels.${entry.level}`);
  const source = [label("scopes", entry.scope), label("sources", entry.source)].filter(Boolean).join(" · ");
  const row = entry.rowIndex == null ? "" : t("executionConsole.row", { n: entry.rowIndex + 1 });
  const title = label("codes", entry.code);
  const text = [time, severity, source, row, title, entry.message, entry.truncated && t("executionConsole.truncated")].filter(Boolean).join(" · ");
  return { entry, id, time, severity, source, row, title, text, short: preview(entry.message) };
}
function section(entries: Entry[], status?: DebugResult["consoleStatus"], omitted?: number, run?: ConsoleRun) {
  const name = run && (run.name || t(run.mode === "free" ? "debugLoop.freeSource" : "debugLoop.unknownApi"));
  const location = run && (run.location || t(run.agent ? "onlineExecution.agent" : "onlineExecution.local"));
  const at = run && recordTime(run.startedAt, locale.value);
  const identity = run && `${t("executionConsole.run")} · ${run.runId}`;
  const heading = [name, location, at, identity].filter(Boolean).join(" · ");
  const notes = [];
  if (status === "failed") notes.push(t("executionConsole.failed"));
  if (omitted) notes.push(t("executionConsole.omittedCount", { count: omitted }));
  else if (status === "omitted") notes.push(t("executionConsole.omitted"));
  if (!entries.length && !notes.length) notes.push(t(status === "captured" ? "executionConsole.empty" : "executionConsole.missing"));
  const rows = entries.map((entry, i) => describe(entry, `${run?.runId ?? ""}/${i}`));
  return { run, name, location, at, identity, heading, notes, rows, failed: status === "failed" };
}
const sections = computed(() => props.runs
  ? props.runs.map(run => section(run.console, run.consoleStatus, run.consoleOmitted, run))
  : [section(props.entries ?? [], props.status, props.omitted)]);
const total = computed(() => sections.value.reduce((n, group) => n + group.rows.length, 0));
const visible = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (!query && !level.value) return sections.value;
  return sections.value.map(group => {
    const matchesRun = group.heading.toLowerCase().includes(query);
    const rows = group.rows.filter(({ entry, text }) => (!level.value || entry.level === level.value)
      && (matchesRun || text.toLowerCase().includes(query)));
    return { ...group, rows };
  }).filter(group => !group.run || group.rows.length);
});
const shown = computed(() => visible.value.reduce((n, group) => n + group.rows.length, 0));
async function copy() {
  const intent = ++copyIntent;
  const text = visible.value.map(group => [group.heading, ...group.notes, ...group.rows.map(row => row.text)]
    .filter(Boolean).join("\n")).join("\n\n");
  try {
    await navigator.clipboard.writeText(text);
    if (copyIntent === intent) clipboard.value = "copied";
  } catch {
    if (copyIntent === intent) clipboard.value = "copyFailed";
  }
}
</script>

<template>
  <section class="execution-console" :aria-label="t('debugLoop.console')" data-testid="execution-console">
    <div v-if="cleared" class="console-tools">
      <span role="status">{{ t('executionConsole.cleared') }}</span>
      <button type="button" data-testid="console-restore" @click="cleared = false">{{ t('executionConsole.restore') }}</button>
    </div>
    <template v-else>
      <div v-if="total" class="console-tools">
        <label class="query">
          <SearchOutlined aria-hidden="true" />
          <input v-model="search" type="search" :aria-label="t('executionConsole.search')" :placeholder="t('executionConsole.search')" data-testid="console-search" />
        </label>
        <select v-model="level" :aria-label="t('executionConsole.level')" data-testid="console-level">
          <option value="">{{ t("executionConsole.allLevels") }}</option>
          <option v-for="option in levels" :key="option" :value="option">{{ t(`reportPresentation.consoleLevels.${option}`) }}</option>
        </select>
        <span class="count" role="status">{{ t('executionConsole.count', { shown, total }) }}</span>
        <button type="button" :disabled="!shown" :title="t('executionConsole.copy')" :aria-label="t('executionConsole.copy')" data-testid="console-copy" @click="copy">
          <CopyOutlined aria-hidden="true" /> {{ t('debugLoop.copy') }}
        </button>
        <button type="button" data-testid="console-clear" @click="cleared = true">{{ t('executionConsole.clear') }}</button>
      </div>
      <p v-if="clipboard" role="status" class="console-note" :class="{ failed: clipboard === 'copyFailed' }">{{ t(`executionConsole.${clipboard}`) }}</p>
      <p v-if="total && !shown" class="console-note" role="status">{{ t("executionConsole.noMatch") }}</p>
      <div v-for="group in visible" :key="group.run?.runId ?? ''" class="console-group" :data-run-id="group.run?.runId">
        <header v-if="group.run" class="run-heading">
          <strong>{{ group.name }}</strong>
          <span>{{ group.location }}</span>
          <time v-if="group.at" :datetime="group.run.startedAt" :title="group.run.startedAt">{{ group.at }}</time>
          <span class="run-id">{{ group.identity }}</span>
        </header>
        <p v-for="note in group.notes" :key="note" class="console-note" :class="{ failed: group.failed, warning: group.rows.length && !group.failed }" role="status">{{ note }}</p>
        <ol v-if="group.rows.length" class="console-entries">
          <li v-for="row in group.rows" :key="row.id" class="console-entry" data-testid="console-entry" :data-level="row.entry.level">
            <span class="console-meta">
              <time v-if="row.time" :datetime="row.entry.at" :title="row.entry.at">{{ row.time }}</time>
              <span class="console-level">{{ row.severity }}</span>
              <span v-if="row.source" class="console-source">{{ row.source }}</span>
              <span v-if="row.row" class="console-row">{{ row.row }}</span>
            </span>
            <div class="console-content">
              <strong v-if="row.title">{{ row.title }}</strong>
              <span class="console-message">{{ expanded.has(row.id) ? row.entry.message : row.short }}</span>
              <button v-if="row.entry.message !== row.short" type="button" data-testid="console-expand" :aria-expanded="expanded.has(row.id)"
                @click="expanded.has(row.id) ? expanded.delete(row.id) : expanded.add(row.id)">{{ t(expanded.has(row.id) ? 'executionConsole.less' : 'executionConsole.more') }}</button>
              <span v-if="row.entry.truncated" class="truncated">{{ t("executionConsole.truncated") }}</span>
            </div>
          </li>
        </ol>
      </div>
    </template>
  </section>
</template>

<style scoped>
.execution-console {
  container-type: inline-size;
  min-width: 0; max-height: min(52vh, 480px); overflow: auto;
  color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md);
  font-size: 12px; line-height: 1.55; font-variant-numeric: tabular-nums;
}
.console-tools, .query, .console-meta, .run-heading, button { display: flex; align-items: center; gap: 6px; }
.console-tools, .run-heading { flex-wrap: wrap; padding: 6px 10px; color: var(--text-muted); background: var(--subtle); }
.console-tools { position: sticky; top: 0; z-index: 1; border-bottom: 1px solid var(--divider); background: var(--bg); }
.query, select, button {
  min-height: 26px; padding: 2px 7px; border: 1px solid var(--border); border-radius: var(--radius-sm);
  background: var(--control-bg); color: var(--text-secondary); font: inherit;
}
.query { flex: 1 1 130px; min-width: 0; max-width: 340px; color: var(--text-muted); }
input { width: 100%; min-width: 0; padding: 0; color: var(--text); font: inherit; background: transparent; border: 0; }
input:focus { outline: none; }
.query:focus-within, select:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
button, select { cursor: pointer; white-space: nowrap; }
button:disabled { opacity: .5; cursor: default; }
button:not(:disabled):hover { color: var(--accent); background: var(--accent-weak); }
.count { margin-inline-end: auto; white-space: nowrap; }
.run-heading { gap: 4px 12px; padding-block: 9px; overflow-wrap: anywhere; }
.run-heading strong { color: var(--text); font-size: 13px; }
.run-id { flex-basis: 100%; font-size: 11px; }
.console-entries { display: grid; grid-template-columns: repeat(4, max-content) minmax(0, 1fr); column-gap: 9px; padding: 0; margin: 0; list-style: none; }
.console-entry { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: baseline; padding: 6px 10px; }
.console-entry + .console-entry, .console-group + .console-group { border-top: 1px solid var(--divider); }
.console-entry:hover { background: var(--hover); }
.console-meta { display: contents; color: var(--text-muted); font-size: 11px; }
.console-level { grid-column: 2; justify-self: start; }
.console-source { grid-column: 3; }
.console-row { grid-column: 4; }
.console-level, .truncated { padding: 1px 6px; border-radius: var(--radius-xs); font-size: 11px; font-weight: 600; }
.console-level { color: var(--text-secondary); background: var(--subtle); }
[data-level="info"] .console-level { color: var(--info); background: var(--info-weak); }
[data-level="debug"] .console-level { color: var(--accent); background: var(--accent-weak); }
[data-level="error"] .console-level, .failed { color: var(--fail); background: var(--fail-weak); }
[data-level="warn"] .console-level, .truncated, .warning { color: var(--warn); background: var(--warn-weak); }
.console-content { grid-column: 5; min-width: 0; overflow-wrap: anywhere; }
.console-content strong { margin-inline-end: 8px; font-weight: 600; }
.console-message { font-family: var(--font-mono); white-space: pre-wrap; }
.console-content button { display: inline-flex; color: var(--accent); background: transparent; border: 0; min-height: 20px; }
.truncated { margin-inline-start: 6px; white-space: nowrap; }
.console-note { margin: 0; padding: 8px 10px; overflow-wrap: anywhere; }
.console-note:not(.failed, .warning) { color: var(--text-muted); }
@container (max-width: 560px) {
  .console-entry { display: block; }
  .console-meta { display: flex; flex-wrap: wrap; margin-bottom: 3px; }
}
@container (max-width: 460px) {
  .console-tools { position: static; }
  .query { flex-basis: calc(100% - 105px); }
}
</style>
