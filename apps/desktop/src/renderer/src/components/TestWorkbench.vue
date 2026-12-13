<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { TestingPane } from "../../../shared/testing.js";

type Page = TestingPane | "stress";
const props = defineProps<{ pane: Page; online?: boolean; readOnly?: boolean }>();
defineEmits<{ "update:pane": [page: Page] }>();
const { t } = useI18n();
const pages = computed<Page[]>(() => props.online
  ? ["api-cases", "suites", "datasets", "stress"] : ["api-cases", "scenario", "suites", "datasets", "stress"]);
const labels = { "api-cases": "test.apiCases", scenario: "test.scenarios", suites: "testing.suites", datasets: "testing.datasets", stress: "testPresentation.stressPlan" };
</script>
<template>
  <section class="test-workbench" data-testid="test-workbench">
    <header class="test-head">
      <div class="test-title">
        <h1 data-testid="sider-title">{{ t("nav.test") }}</h1>
        <span v-if="readOnly" role="status" tabindex="0" data-testid="test-readonly" class="readonly-note" :title="t('testAssets.readOnly')">{{ t('testAssets.readOnly') }}</span>
      </div>
      <nav :aria-label="t('nav.test')">
        <button v-for="page in pages" :key="page" type="button" :data-testid="`test-tab-${page}`"
          :class="{active: pane === page}" :aria-current="pane === page ? 'page' : undefined" @click="$emit('update:pane', page)">{{ t(labels[page]) }}</button>
      </nav>
    </header>
    <div class="test-columns" :class="{ 'case-columns': pane === 'api-cases', 'single-column': !$slots.navigation }">
      <slot name="navigation" /><main><slot /></main>
    </div>
  </section>
</template>
<style scoped>
/* 测试模块外壳：白色标题条（标题 + 胶囊页签）→ 左侧目录栏（白底 + 右分隔）→ 画布工作区。 */
.test-workbench { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--workbench-background); container-type: inline-size; }
.test-head { flex: none; display: flex; align-items: center; gap: 16px; padding: 7px 12px; border-bottom: 1px solid var(--border); background: var(--bg); }
.test-title { display: flex; align-items: baseline; gap: 8px; flex: none; min-width: 0; }
h1 { margin: 0; font-size: var(--font-size-xl); font-weight: 600; line-height: 1.35; color: var(--text); }
.readonly-note { color: var(--text-muted); font-size: var(--font-size-sm); max-width: 40ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
nav { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
nav::-webkit-scrollbar { display: none; }
nav button {
  flex: none; height: 30px; padding: 0 12px;
  font: inherit; font-size: 12.5px; font-weight: 500; white-space: nowrap;
  color: var(--text-muted); background: transparent;
  border: 1px solid transparent; border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
nav button:hover { background: var(--hover); color: var(--text); }
nav button[aria-current] { color: var(--accent); background: var(--accent-weak); border-color: var(--accent-border); font-weight: 600; }
nav button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.test-columns { flex: 1; display: grid; grid-template-columns: minmax(170px,24%) minmax(0,1fr); min-height: 0; gap: 0; padding: 0; }
.case-columns { grid-template-columns: minmax(152px,20%) minmax(0,1fr); }
.single-column { grid-template-columns: minmax(0,1fr); }
main { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: auto; padding: 12px; background: var(--workbench-background); }
@container (max-width: 650px) { .test-columns:not(.single-column) { grid-template-columns: minmax(128px,25%) minmax(0,1fr); } main { padding: 8px; } .test-head { gap: 10px; padding: 6px 8px; } }
</style>