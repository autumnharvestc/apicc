<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { StressComparison } from "@apitern/core";
import { recordTime } from "../execution/recordMessages.js";

defineProps<{ sources?: StressComparison["sources"] }>();
const { t, locale } = useI18n();
</script>

<template>
  <dl v-if="sources" class="comparison-sources" data-testid="stress-comparison-sources">
    <div v-for="(origin, index) in [sources.base, sources.candidate]" :key="index">
      <dt>{{ t(index ? "stressPair.candidate" : "stress.workbench.baseline") }}</dt>
      <dd>
        <code>{{ origin.runId || origin.file || t("stressPresentation.notCollected") }}</code>
        <details v-if="origin.planId"><summary>{{ t("stressHistory.saved") }}</summary><code>{{ origin.planId }} / {{ origin.planRevision }}</code></details>
        <span>{{ recordTime(origin.startedAt, locale) || t("stressPresentation.notCollected") }}</span>
        <span>{{ origin.location ? t("stressPair." + origin.location) : t("stressPresentation.notCollected") }}<template v-if="origin.location === 'agent' && origin.executorId"> · {{ origin.executorId }}</template></span>
      </dd>
    </div>
  </dl>
</template>

<style scoped>
.comparison-sources { display: grid; gap: 8px; margin: 8px 0; }
.comparison-sources > div { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
dt { font-weight: 600; }
dd { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
code { user-select: all; }
</style>
