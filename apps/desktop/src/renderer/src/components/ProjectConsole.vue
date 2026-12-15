<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { Drawer as ADrawer } from "ant-design-vue";
import { CloseOutlined, CodeOutlined } from "@ant-design/icons-vue";
import { consoleRunLimit, type ConsoleRun } from "../execution/consoleRun.js";
import ExecutionConsole from "./ExecutionConsole.vue";

defineProps<{ runs: ConsoleRun[]; project?: string }>();
const { t } = useI18n();
const open = ref(false);
</script>

<template>
  <button type="button" class="open-console" data-testid="project-console-open"
    aria-haspopup="dialog" :aria-expanded="open" :aria-label="t('executionConsole.project')" :title="t('executionConsole.project')" @click="open = true">
    <CodeOutlined aria-hidden="true" /><span>{{ t('executionConsole.project') }}</span>
  </button>
  <a-drawer :open="open" :closable="false" width="min(860px, 100vw)" @close="open = false">
    <template #title>
      <div class="project-title">{{ t('executionConsole.project') }}<span v-if="project"> · {{ project }}</span></div>
    </template>
    <template #extra>
      <button type="button" class="close-console" :aria-label="t('executionConsole.close')" data-testid="project-console-close" @click="open = false"><CloseOutlined /></button>
    </template>
    <div v-if="open" data-testid="project-console" class="project-console">
      <p v-if="!runs.length">{{ t('executionConsole.noRuns') }}</p>
      <template v-else>
        <p>{{ t('executionConsole.recent', { count: runs.length, limit: consoleRunLimit }) }}</p>
        <ExecutionConsole :runs="runs" />
      </template>
    </div>
  </a-drawer>
</template>

<style scoped>
.open-console, .close-console {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  flex: none; min-height: 26px; padding: 0 8px; white-space: nowrap;
  background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-sm);
  color: var(--text-secondary); font: inherit; font-size: 12px; cursor: pointer;
}
.open-console:hover, .close-console:hover { background: var(--hover); color: var(--text); }
.open-console:focus-visible, .close-console:focus-visible { outline: 2px solid var(--accent); }
.close-console { border: 0; font-size: 16px; }
.project-title { overflow-wrap: anywhere; }
.project-title span, .project-console p { color: var(--text-muted); font-weight: 400; }
.project-console { min-width: 0; height: 100%; display: flex; flex-direction: column; gap: 10px; }
.project-console p { margin: 0; font-size: 12px; }
.project-console .execution-console { max-height: none; min-height: 0; }
@container (max-width: 740px) { .open-console > span:last-child { display: none; } }
</style>
