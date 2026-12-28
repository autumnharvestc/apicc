<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Drawer as ADrawer } from "ant-design-vue";
import { HistoryOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { useRunStore } from "../stores/run.js";
import type { RunSummaryDTO, StressRunSummaryDTO } from "../../../shared/types.js";
import { archiveReadFailure } from "../execution/archiveReadFailure.js";
import StressReportView from "./StressReportView.vue";

/**
 * 运行历史抽屉（任务 6）：a-drawer 内按新→旧列出运行摘要（runs:list），点击集合行经
 * runs:get 读回完整结果回填 RunView 表格并收起抽屉。store 经 props 注入（组合根一次
 * 装配；组件内部禁止重复调用工厂）；historyOpen 置真时自动 loadHistory 刷新列表；
 * 链路拒绝统一转报组合根错误通道（reportError）。
 * kind 区分（M2-D3 任务 3，裁定 B）：两类行均带 kind 标签（集合/压测，i18n 键）；
 * 压测行显示 totalRequests/failed/rps 摘要，点击经 run.openRun（runs:get 联合分支 →
 * store.stressReport）后在抽屉内嵌切换为 StressReportView 展示（实现成本低者：复用
 * 同一抽屉内嵌区，不再叠一层传送门抽屉），「返回」复位列表与 store 报告。任务 1 的
 * 内联中文占位在本任务 i18n 收口（组件内零内联中文）。
 */
const props = defineProps<{
  run: ReturnType<typeof useRunStore>;
  reportError: (e: unknown) => void;
  project?: import('../../../shared/locations.js').ProjectLocator;
}>();
const emit = defineEmits<{ collaboration: [source: import('zod').z.infer<typeof import('../../../shared/online/collaboration.js').CollaborationLocalSourceSchema>] }>();
const { t, te, locale } = useI18n();
const historyIssue = computed(() => archiveReadFailure(props.run.historyFailure, locale.value));
function label(code: string | undefined) { if (!code) return '—'; const key = `executionLabels.${code}`; return te(key) ? t(key) : code; }

type RunSummary = RunSummaryDTO | StressRunSummaryDTO;

/** 抽屉内嵌视图开关：false 列表 / true 压测报告（打开抽屉时复位）。 */
const viewingStress = ref(false);
/** 列表筛选：即时过滤，不改 store 数据。 */
const query = ref("");

function kindLabel(s: RunSummary): string {
  return s.kind === "collection" ? t("run.kindCollection") : s.kind === "stress" ? t("run.kindStress") : s.kind;
}
function rowName(s: RunSummary): string {
  return s.kind !== "stress" ? s.collectionName : "";
}
function rowScope(s: RunSummary): string {
  return s.projectId ?? t('run.legacyProject');
}
function rowMeta(s: RunSummary): string {
  if (s.kind !== 'stress' && s.reportingMode) {
    return `${t('wf.control.mode')}: ${label(s.reportingMode)} · ${t('wf.control.logicalVerdict')}: ${label(s.logicalVerdict)} · ${t('run.reportingUnits', { total: s.reportingUnits?.total ?? '—', failed: s.reportingUnits?.failed ?? '—', diagnostics: s.reportingUnits?.entryDiagnostics ?? '—' })} · ${t('wf.control.rawRows')}: ${s.total} · ${t('wf.control.rawFailed')}: ${s.failed}`;
  }
  return s.kind !== "stress"
    ? t("run.summary", { total: s.total, passed: s.passed, failed: s.failed, skipped: s.skipped ?? 0 }) + (s.reportingUnits ? ` · ${t("run.reportingUnits", { total: s.reportingUnits.total, failed: s.reportingUnits.failed, diagnostics: s.reportingUnits.entryDiagnostics })}` : "")
    : t("run.stressSummary", { total: s.totalRequests, failed: s.failed, rps: fmtRps(s.rps) });
}
function rowFailed(s: RunSummary): number {
  if (s.kind !== "stress" && s.reportingMode && s.logicalVerdict) return s.logicalVerdict === 'passed' ? 0 : 1;
  return s.kind === "stress" ? s.failed : s.reportingUnits?.failed ?? s.failed;
}
/** 结论徽标：逻辑结论优先，其次按失败数推断。 */
function rowVerdict(s: RunSummary): string {
  if (s.kind === "stress") return s.verdict ?? (s.failed > 0 ? "failed" : "passed");
  if (s.reportingMode && s.logicalVerdict) return s.logicalVerdict;
  return (s.reportingUnits?.failed ?? s.failed) > 0 ? "failed" : "passed";
}
/** rps 两位小数内联格式化（与 StressReportView 同口径，禁 NaN：来源为校验过的数值）。 */
function fmtRps(v: number | null): string {
  return v === null ? "—" : String(Math.round(v * 100) / 100);
}

const visible = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  const list = props.run.summaries;
  if (!keyword) return list;
  return list.filter(s => [kindLabel(s), rowName(s), rowScope(s), s.file].some(value => value.toLocaleLowerCase().includes(keyword)));
});

async function loadHistory() {
  try {
    await props.run.loadHistory();
  } catch (e) {
    props.reportError(e);
  }
}
watch(
  [() => props.run.historyOpen, () => props.run.generation],
  ([open]) => {
    if (open) {
      // 重开抽屉复位上次的内嵌报告视图（store 报告一并清掉，避免陈旧残留）
      viewingStress.value = false;
      query.value = "";
      props.run.stressReport = null;
      void loadHistory();
    } else props.run.historyRequest++;
  },
  { immediate: true },
);

async function onOpen(s: RunSummary) {
  try {
    const read = await props.run.openRun(s.file);
    // 文件未命中（已被清理等）：保持列表视图并经组合根错误通道提示，不切出空白报告区
    // （终审 Minor；集合行同样不再盲目收起抽屉）。
    if (!read) {
      props.reportError(new Error(t("run.fileMissing")));
      return;
    }
    if (s.kind !== "stress") {
      props.run.historyOpen = false;
    } else {
      viewingStress.value = true; // 抽屉保持打开，内嵌切到压测报告
    }
  } catch (e) {
    props.reportError(e);
  }
}

/** 返回列表：卸载内嵌报告并复位 store 报告。 */
function onBack() {
  viewingStress.value = false;
  props.run.stressReport = null;
}
</script>

<template>
  <a-drawer
    :open="run.historyOpen"
    :title="t('run.history')"
    :width="380"
    data-testid="runs-drawer"
    @close="run.historyOpen = false"
  >
    <template v-if="!viewingStress">
      <div v-if="historyIssue" class="history-warning">
        <span role="alert" data-testid="runs-history-error">{{ historyIssue }}</span>
        <a-button size="small" data-testid="runs-history-refresh" @click="loadHistory">{{ t("runRecords.refresh") }}</a-button>
      </div>
      <label class="history-search">
        <SearchOutlined aria-hidden="true" />
        <input v-model="query" type="search" :placeholder="t('runReports.search')" :aria-label="t('runReports.search')" data-testid="history-search" />
      </label>
      <div
        v-for="s in visible"
        :key="s.file"
        class="history-row"
        :data-file="s.file"
        :data-kind="s.kind"
        data-testid="history-row"
        @click="onOpen(s)"
      >
        <div class="row-head">
          <span class="history-kind" :class="s.kind" data-testid="history-kind">{{ kindLabel(s) }}</span>
          <button type="button" class="row-link" @click.stop="onOpen(s)">{{ rowName(s) || rowScope(s) }}</button>
          <span class="row-verdict" :data-verdict="rowVerdict(s)">{{ label(rowVerdict(s)) }}</span>
        </div>
        <p class="row-meta" :class="{ fail: rowFailed(s) > 0 }">{{ rowMeta(s) }}</p>
        <div class="row-foot">
          <time class="row-time" :datetime="s.startedAt">{{ s.startedAt }}</time>
          <span v-if="rowName(s)" class="row-scope">{{ rowScope(s) }}</span>
          <a-button v-if="s.kind === 'stress' && project" size="small" data-testid="collaboration-publish-stress" @click.stop="emit('collaboration', {kind:'stress',file:s.file,project})">{{ t('collaboration.publishToProject') }}</a-button>
        </div>
      </div>
      <div v-if="!historyIssue && !visible.length" class="history-empty">
        <HistoryOutlined class="empty-icon" aria-hidden="true" />
        <p>{{ run.summaries.length ? t('testPresentation.noMatches') : t('run.historyEmpty') }}</p>
      </div>
    </template>
    <template v-else>
      <a-button size="small" class="back-btn" data-testid="history-back" @click="onBack">
        {{ t('run.back') }}
      </a-button>
      <StressReportView v-if="run.stressReport" :report="run.stressReport.report" />
    </template>
  </a-drawer>
</template>

<style scoped>
.history-warning { display:flex; align-items:center; gap:8px; margin-bottom:10px; color:var(--fail); overflow-wrap:anywhere; }
.history-search {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 30px;
  margin-bottom: 10px;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  background: var(--control-bg);
  color: var(--text-subtle);
  transition: border-color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-fast, 110ms) var(--ease-std, ease);
}
.history-search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus-ring); }
.history-search input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  outline: 0;
}
.history-row {
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-md, 8px);
  margin-bottom: 4px;
  cursor: pointer;
  transition: background-color var(--dur-fast, 110ms) var(--ease-std, ease), border-color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.history-row:hover { background: var(--hover); border-color: var(--border); }
.row-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.history-kind {
  flex: none;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
}
.history-kind.stress { color: var(--accent); background: var(--accent-weak); border-color: var(--accent-border); }
.history-kind.collection { color: var(--info); background: var(--info-weak); border-color: var(--info-border); }
.row-link {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: start;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-link:hover { color: var(--accent); }
.row-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.row-verdict {
  flex: none;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.row-verdict[data-verdict=failed] { color: var(--fail); background: var(--fail-weak); border-color: var(--fail-border); }
.row-verdict[data-verdict=passed] { color: var(--pass); background: var(--pass-weak); border-color: var(--pass-border); }
.row-verdict[data-verdict=aborted] { color: var(--warn); background: var(--warn-weak); border-color: var(--warn-border); }
.row-meta {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.row-meta.fail { color: var(--fail); }
.row-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-muted);
}
.row-time { font-variant-numeric: tabular-nums; }
.row-scope { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.history-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 32px 12px;
  color: var(--text-muted);
  text-align: center;
}
.empty-icon { font-size: 26px; color: var(--text-subtle); }
.history-empty p { margin: 0; font-size: 13px; }
.back-btn { margin-bottom: 8px; }
</style>
