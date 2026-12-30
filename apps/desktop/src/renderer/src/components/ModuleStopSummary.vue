<script setup lang="ts">
import type { RunResult } from "@apitern/core";
import { useI18n } from "vue-i18n";
defineProps<{ scope: NonNullable<RunResult["moduleScope"]> }>();
const { t } = useI18n();
</script>
<template>
  <p>{{ t("runImprovements.cancelScope", { n: scope.started, rest: Math.max(0, scope.total - scope.started) }) }}</p>
  <p v-if="scope.rowsStarted != null && scope.requestsStarted != null">{{
    t(scope.rowsPlanned == null ? "runImprovements.cancelPartial" : "runImprovements.cancelRows",
      { n: scope.rowsStarted, rest: Math.max(0, (scope.rowsPlanned ?? 0) - scope.rowsStarted), requests: scope.requestsStarted })
  }}</p>
</template>
