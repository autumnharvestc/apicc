<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { DebugResult } from "@apicc/core";
import { contractFailure, inconclusive } from "../contractAssertionText.js";

const props = defineProps<{ outcomes: DebugResult["outcomes"]; failuresOnly?: boolean }>();
const { t, locale } = useI18n();
const rows = computed(() => props.outcomes.flatMap(outcome => {
  // Keep each stored verdict with its own evidence. Current assertions may have changed since the run.
  const proofs = outcome.evidence?.assertions;
  const assertions = proofs?.length
    ? proofs.map(a => ({ pass: a.pass, code: a.code.text, message: a.message.text }))
    : outcome.assertions.map(a => ({ pass: a.pass, code: "", message: a.message }));
  return assertions.flatMap(a => {
    if (props.failuresOnly && (a.pass || !/^(SCHEMA|RESPONSE)_/.test(a.code))) return [];
    const unknown = !a.pass && inconclusive(a.code);
    return [{
      name: outcome.caseName, row: outcome.row, pass: a.pass, unknown,
      verdict: unknown ? (locale.value === "zh-CN" ? "无法判断" : "Inconclusive") : t(a.pass ? "response.passed" : "response.failed"),
      reason: a.pass ? "" : contractFailure(a.code, a.message, locale.value),
    }];
  });
}));
</script>

<template>
  <section v-if="rows.length" class="history-assertions" data-testid="history-assertions">
    <h4>{{ t("response.assertions") }}</h4>
    <ul>
      <li v-for="(item,i) in rows" :key="i">
        <strong :class="item.pass ? 'pass' : item.unknown ? 'unknown' : 'failed'">{{ item.verdict }}</strong>
        <span v-if="outcomes.length > 1">
          {{ item.name }}<template v-if="item.row !== undefined"> · {{ t("quality.oneRow", { n: item.row + 1 }) }}</template>
        </span>
        <span v-if="item.reason">{{ item.reason }}</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.history-assertions { min-width: 0; padding: 8px 0; }
h4 { margin: 0 0 4px; font-size: 13px; }
ul { margin: 0; padding: 0; max-height: 14rem; overflow: auto; list-style: none; }
li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 3px 0; font-size: 13px; overflow-wrap: anywhere; }
strong { flex: none; }
.pass { color: var(--pass); }
.failed { color: var(--fail); }
.unknown { color: var(--warn); }
</style>
