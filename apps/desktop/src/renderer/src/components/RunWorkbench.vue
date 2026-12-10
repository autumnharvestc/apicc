<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRecordMessages } from "../execution/recordMessages.js";
import type { OnlineRunPane } from "../stores/onlineSchedules.js";

const props = defineProps<{ pane: OnlineRunPane; online?: boolean }>();
defineEmits<{ navigate: [pane: OnlineRunPane] }>();
const { t } = useI18n();
const label = useRecordMessages();
const tabs = computed(() => [
  { pane: "launch" as const, name: label("launch"), localId: "run-launch-tab" },
  { pane: "records" as const, name: label("records"), localId: "runs-history-btn" },
  ...(props.online ? [
    { pane: "schedules" as const, name: t("scheduling.title"), localId: "" },
    { pane: "notifications" as const, name: label("notifications"), localId: "" },
  ] : []),
]);
</script>

<template>
  <section class="run-workbench">
    <header class="run-header">
      <h1 class="run-title">{{ t('nav.run') }}</h1>
      <nav class="run-tabs" :aria-label="t('nav.run')">
        <button
          v-for="tab in tabs"
          :key="tab.pane"
          type="button"
          class="run-tab"
          :class="{ active: pane === tab.pane }"
          :data-testid="online ? 'run-pane-' + tab.pane : tab.localId"
          :aria-current="pane === tab.pane ? 'page' : undefined"
          @click="$emit('navigate', tab.pane)"
        >{{ tab.name }}</button>
      </nav>
    </header>
    <slot />
  </section>
</template>

<style scoped>
.run-workbench {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  color: var(--text);
  background: var(--workbench-background);
  container-type: inline-size;
}
/* 页头：灰画布上的胶囊页签（选中=白底+描边+细阴影），标题与页签同排，节省纵向空间 */
.run-header {
  flex: none;
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 44px;
  padding: 7px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--workbench-background);
}
.run-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--text);
  white-space: nowrap;
}
.run-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.run-tabs::-webkit-scrollbar { display: none; }
.run-tab {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-fast, 110ms) var(--ease-std, ease);
}
.run-tab:hover { background: var(--hover); color: var(--text); }
.run-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.run-tab.active {
  background: var(--bg);
  color: var(--accent);
  font-weight: 600;
  box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--border);
}
@media (forced-colors: active) { .run-tab.active { border: 1px solid Highlight; } }
</style>
