<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { SuiteFileRow } from "../../execution/onlineSuiteFiles.js";

defineProps<{ rows: SuiteFileRow[]; issue?: string; reviewed: boolean; checking: boolean }>();
const { t } = useI18n();
</script>

<template>
  <section class="suite-files" data-testid="suite-file-scope" aria-live="polite">
    <p v-if="issue" role="status">{{ t(issue) }}</p>
    <template v-else>
      <p v-if="checking" role="status">{{ t("quality.checkingFiles") }}</p>
      <p v-else-if="!reviewed && rows.every(row => !row.issue)" role="status">{{ t("quality.reviewFiles") }}</p>
      <ul v-if="reviewed || rows.some(row => row.issue)">
        <li v-for="row in rows" :key="row.path">
          <strong>{{ row.path }}</strong>
          <span v-if="row.issue"> · {{ t(row.issue) }}</span>
          <template v-else>
            · {{ row.name }} · {{ t("onlineMaterials.reference") }} {{ row.refId }} · {{ t("onlineExecution.version") }} {{ row.version }}
            <details v-if="row.hash">
              <summary>SHA-256 · {{ row.hash.slice(0, 12) }}…</summary><code>{{ row.hash }}</code>
            </details>
          </template>
        </li>
      </ul>
    </template>
    <slot />
  </section>
</template>

<style scoped>
.suite-files { flex: none; max-height: 10rem; overflow: auto; overflow-wrap: anywhere; font-size: var(--font-size-sm); }
p, ul { margin: 4px 0; }
ul { list-style: none; padding: 0; }
li { padding: 4px 0; }
li span, p { color: var(--text-secondary); }
details { color: var(--text-muted); }
summary { cursor: pointer; }
</style>
