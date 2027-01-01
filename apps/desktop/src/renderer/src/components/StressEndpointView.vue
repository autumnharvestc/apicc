<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { StressReportV2 } from "@apitern/core";
import { presentEndpoints } from "@apitern/core/stress/html";

const props = defineProps<{ rows: StressReportV2["endpoints"]; code: (key: string) => string }>();
const { locale } = useI18n();
const view = computed(() => presentEndpoints(props.rows, (zh, en) => locale.value.startsWith("zh") ? zh : en, props.code));
const collisions = computed(() => {
  const seen = new Set<string>(), names = new Set<string>();
  for (const row of view.value.items) {
    if (seen.has(row.name)) names.add(row.name);
    seen.add(row.name);
  }
  return names;
});
const breakdowns = computed(() => view.value.items.filter(item => item.warning || item.errors.length));
</script>

<template>
  <section class="endpoints" data-testid="stress-endpoints">
    <h4>{{ view.title }}</h4>
    <p v-if="!view.items.length">{{ view.empty }}</p>
    <template v-else>
      <p>{{ view.hint }}</p>
      <div class="scroll" tabindex="0" :aria-label="view.title">
        <table>
          <thead><tr><th v-for="header in view.headers" :key="header" scope="col">{{ header }}</th></tr></thead>
          <tbody>
            <tr v-for="(item, index) in view.items" :key="index" :data-ai-endpoint="index">
              <th scope="row" :title="item.identity || undefined">
                {{ item.name }}<small v-if="item.identity && collisions.has(item.name)">{{ item.identity }}</small>
              </th>
              <td v-for="(value, i) in item.metrics" :key="i">{{ value }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <details v-for="(item, index) in breakdowns" :key="index" data-testid="endpoint-errors">
        <summary :title="item.identity || undefined">
          {{ view.details }} · {{ item.name }}
          <span v-if="item.errors.length">{{ item.errors[0]![0] }} · {{ item.errors[0]![1] }}</span>
          <small v-if="item.identity && collisions.has(item.name)">{{ item.identity }}</small>
          <small v-if="item.warning">{{ item.warning }}</small>
        </summary>
        <div v-if="item.errors.length" class="scroll" tabindex="0" :aria-label="view.details + ' · ' + item.name">
          <table>
            <thead><tr><th v-for="header in view.errorHeaders" :key="header" scope="col">{{ header }}</th></tr></thead>
            <tbody>
              <tr v-for="(error, row) in item.errors" :key="row">
                <td v-for="(value, i) in error" :key="i">{{ value }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </template>
  </section>
</template>

<style scoped>
.endpoints { min-width: 0; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: var(--bg); }
h4 { margin: 0; font-size: 13px; }
p, small { font-size: 12px; color: var(--text-muted); }
p { margin: 6px 0 10px; }
small { display: block; font-weight: 400; }
details { border-top: 1px solid var(--divider); margin-top: 10px; padding-top: 8px; }
summary { cursor: pointer; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
summary span { display: inline-block; margin-inline-start: 8px; color: var(--fail); }
summary:hover { color: var(--accent); }
.scroll { max-height: 320px; overflow: auto; margin-top: 8px; border: 1px solid var(--border); border-radius: var(--radius-sm, 6px); }
.scroll:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { width: 100%; border-spacing: 0; font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
th, td { padding: 7px 10px; text-align: start; }
thead th { position: sticky; top: 0; background: var(--subtle); font-weight: 600; color: var(--text-muted); }
tbody th { min-width: 150px; max-width: 300px; white-space: normal; overflow-wrap: anywhere; }
tbody tr + tr > * { border-top: 1px solid var(--divider); }
tbody tr:hover { background: var(--hover); }
</style>
