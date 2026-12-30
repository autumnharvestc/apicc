<script setup lang="ts">
import { debugVerdict } from "../execution/debugVerdict.js";
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { useEditorStore } from "../stores/editor.js";
import type { useDebugStore } from "../stores/debug.js";
import type { useCasesStore } from "../stores/cases.js";
import type { useEnvsStore } from "../stores/envs.js";
import type { createStressStore } from "../stores/stress.js";
import { inject as injectAction } from "vue";
import CasePanel from "./CasePanel.vue";
import ResponseViewer from "./ResponseViewer.vue";
import EmptyState from "./EmptyState.vue";
import DatasetPanel from "./DatasetPanel.vue";
import SuitePanel from "./SuitePanel.vue";
import type { TestingStore } from "../stores/testing.js";
import type { TestingPane } from "../../../shared/testing.js";
import type { LocalRunRecordTarget } from "../execution/localLaunch.js";
import { useLaunchMessages } from "../execution/launchMessages.js";

/**
 * 测试模块主视图（M11：导航列迁至 TestSidebar——API 栏按模块专用，澄清③）。
 * 选择状态（pane/apiId）由 moduleMemory 经 props 下发；本组件只承载主区内容：
 * - 单接口用例：用例面板（增删用例项，行内「运行」= debug.runCase 结果内嵌上屏、
 *   「压测」事件上报父级切内嵌 StressPanel 并预选用例）；
 * - 场景用例页签：说明空态（场景清单在侧栏，运行在工作流设计器进行）。
 */
const importDataset=injectAction<(()=>Promise<void>)|undefined>("importTestDataset",undefined);
const props = defineProps<{
  editor: ReturnType<typeof useEditorStore>;
  debug?: ReturnType<typeof useDebugStore>;
  cases: ReturnType<typeof useCasesStore>;
  envs?: ReturnType<typeof useEnvsStore>;
  stress?: ReturnType<typeof createStressStore>;
  pane: TestingPane;
  testing?: TestingStore;
  reportError: (e: unknown) => void;
  readOnly?: boolean;
  ai?: import('../stores/ai.js').AiStore;
  projectEnvironment?: import("../debugEnvironment.js").DebugEnvironmentSelection;
  interfacePath?: string;
  interfaceReady?: boolean;
  interfaceLoading?: boolean;
  interfaceError?: string;
  executionLocation?: unknown;
  externalCaseRun?: import("../stores/debug.js").CaseRunRecord;
  openExternalRecord?: () => void;
  externalStop?: () => Promise<void>;
  onlineDraft?: import("../stores/requestCapture.js").RequestSource;
  externalRun?: (identity: import("../stores/cases.js").CaseIdentity, version?: string, rowIndex?: number, definitionRevision?: string) => Promise<void>;
  onlineCaseRevision?: string;
  externalRunIssue?: string;
  stressDisabled?: boolean;
  externalSuiteStatus?: { runId: string; state: string; previous?: boolean };
  externalSuitePreview?: (allowDraft: boolean) => import("../execution/launch.js").SuitePlanPreview;
  suiteEnvironmentId?: string;
  suiteExecution?: import("../stores/onlineExecution.js").OnlineExecutionStore;
  externalSuiteRun?: (allowDraft: boolean) => Promise<void>;
  suggestCases?: () => void;
  caseAvailable?: (identity: import("../stores/cases.js").CaseIdentity) => boolean;
  caseUnavailable?: boolean;
  canOperate?: () => boolean;
  refreshDisk?: () => Promise<void>;
  refreshingDisk?: boolean;
}>();
const emit = defineEmits<{ (event: "suite-record", id: string): void; (e: "stress", caseId: string): void; (e: "locate-evidence", identity: import("@apitern/core").EvidenceIdentity): void; (e: "open-run-record", target: LocalRunRecordTarget): void }>();
const label = useLaunchMessages();
const { t } = useI18n();
const requestTab = computed(() => props.editor.activeKey
  ? props.debug?.requestTabForSession(props.editor.activeKey) : null);
const requestTabState = computed(() => requestTab.value ? props.debug?.requestTabState(requestTab.value) : null);
const currentCase = computed(() => {
  const api = props.editor.api;
  const identity = requestTabState.value ? requestTabState.value.selectedCase : props.cases.selectedCase;
  if (props.caseUnavailable) return;
  const visible = api?.cases.filter(c => props.caseAvailable?.({ caseId: c.id, scope: c.scope }) !== false);
  return visible?.find((item) => item.id === identity?.caseId && item.scope === identity.scope) ?? visible?.[0];
});
const runContext = computed(() => {
  const chain = [];
  let env = props.envs?.envs.find(row=>row.id===(props.projectEnvironment?.value ?? props.suiteEnvironmentId));
  const visited = new Set<string>();
  while(env && !visited.has(env.id)){
    visited.add(env.id); chain.push([env.id,env.variables,env.baseUrls]);
    const parent = env.extends;
    env = parent ? props.envs?.envs.find(row=>row.id===parent || row.name===parent) : undefined;
  }
  return [chain,props.envs?.globals,props.executionLocation];
});
const run = computed(() => currentCase.value ? props.externalCaseRun ?? props.debug?.caseRunFor(props.editor, { caseId: currentCase.value.id, scope: currentCase.value.scope }) : undefined);
const record = computed<LocalRunRecordTarget | undefined>(() => {
  if (props.externalRun) return;
  const session = props.editor.activeKey && props.editor.sessions[props.editor.activeKey];
  const id = run.value?.result?.historyId;
  if (session && id) return { root: session.root, project: session.locator, kind: "debug", id };
});
const runError = computed(() => {
  const error = run.value?.error;
  return error && /is not effective in the selected environment|is not the current effective case scope/.test(error)
    ? t("testWorkbench.scopeUnavailable") : error;
});
const verdict = computed(() => {
  const record = run.value;
  if (record?.pending) return "running";
  if (record?.cancelled) return "aborted";
  if (record?.error) return "failed";
  return record?.result ? debugVerdict(record.result) : "idle";
});
const runTone = computed(() => {
  if (verdict.value === "passed") return "pass";
  if (verdict.value === "failed") return "fail";
  return verdict.value === "running" ? "info" : "idle";
});
const runStatusLabel = computed(() => {
  switch (verdict.value) {
    case "running": return t("testingUi.running");
    case "passed": return t("executionLabels.passed");
    case "failed": return t("executionLabels.failed");
    case "idle": return t(run.value ? "caseResults.missing" : "testingUi.notRun");
    default: return t("caseResults." + verdict.value);
  }
});
const resultRegion = ref<HTMLElement>();

function showResult() {
  void nextTick(() => {
    resultRegion.value?.scrollIntoView?.({ block: "start" });
    resultRegion.value?.focus({ preventScroll: true });
  });
}

</script>

<template>
  <section class="test-view" data-testid="test-view">
    <DatasetPanel v-if="pane === 'datasets' && testing?.current" :testing="testing" :refreshing-disk="refreshingDisk" />
    <SuitePanel v-else-if="pane === 'suites' && testing?.current" :editor="editor" :case-store="cases" :execution-location="executionLocation" :suite-execution="suiteExecution"
      :ai="ai" :external-status="externalSuiteStatus" @external-record="emit('suite-record', $event)" :external-preview="externalSuitePreview" :environment-id="suiteEnvironmentId" :external-run="externalSuiteRun" :external-run-issue="externalRunIssue" :testing="testing" :project-environment="projectEnvironment" :refreshing-disk="refreshingDisk" @open-run-record="emit('open-run-record', $event)" @locate-evidence="emit('locate-evidence', $event)">
      <template #suite-export><slot name="suite-export" /></template>
    </SuitePanel>
    <!-- 单接口用例：用例面板 + 运行结果内嵌上屏 -->
    <template v-else-if="pane === 'api-cases'">
      <p v-if="interfaceReady === false && interfaceError" class="interface-error" role="alert">{{ t("testWorkbench.loadApiFailed", { error: interfaceError }) }}</p>
      <div v-else-if="interfaceLoading && interfaceReady === false" class="test-skeleton" data-testid="test-loading" role="status" :aria-label="t('testWorkbench.loadingApi')">
        <div class="skeleton-line" data-width="80%" /><div class="skeleton-line" data-width="55%" /><div class="skeleton-line" data-width="70%" />
      </div>
      <EmptyState v-else-if="interfaceReady === false || !editor.api" :text="t(interfaceLoading ? 'testWorkbench.loadingApi' : 'testPresentation.pickInterface')" />
      <template v-else>
        <CasePanel workbench :refresh-rows="testing?.refresh" :definition-revision="externalRun ? onlineCaseRevision : testing?.current ? testing.view?.definitionRevision : undefined"
          :import-dataset="importDataset" :refresh-cases="testing?.refreshCases" :online-draft="onlineDraft" :run-context="runContext" :external-stop="externalStop" :external-case-run="externalCaseRun" :case-available="caseAvailable" :case-unavailable="caseUnavailable" :external-run="externalRun" :external-run-issue="externalRunIssue" :stress-disabled="stressDisabled" :suggest-cases="suggestCases" :project-environment="projectEnvironment" :can-operate="canOperate" :interface-path="interfacePath" :ai="ai" :editor="editor" :cases="cases" :debug="debug" :report-error="reportError" :read-only="readOnly" :operators="testing?.operators" :datasets="testing?.view?.datasets" :refresh-disk="refreshDisk" :refreshing-disk="refreshingDisk" @stress="(caseId: string) => emit('stress', caseId)" @show-result="showResult">
          <template #after-cases="{previous}">
            <section v-if="run" ref="resultRegion" class="asset-region result-region" data-testid="test-result" tabindex="-1" role="region" :aria-label="t('testWorkbench.result')">
              <div class="region-head">
                <span class="region-label">{{ t(previous ? "quality.previous" : "testWorkbench.result") }}</span>
                <span v-if="run.uncertain" role="status">{{t("quality.uncertain")}}</span>
                <span v-if="run.rowIndex!==undefined" data-testid="case-row-result">{{ t("quality.oneRow",{n:run.rowIndex+1}) }}<template v-if="run.fullVerdict"> · {{t("quality.lastGroup")}} {{ t((["aborted","skipped","incomplete"].includes(run.fullVerdict) ? "caseResults." : "executionLabels.")+run.fullVerdict) }}</template></span>
                <span v-if="previous" data-testid="case-result-stale">{{ t("quality.outdated") }}</span>
                <span class="status-pill" :data-tone="runTone" data-testid="case-run-status">{{ runStatusLabel }}</span>
                <div class="region-actions">
                  <button v-if="openExternalRecord" type="button" class="ghost-action" data-testid="case-open-record" @click="openExternalRecord">{{ t("projectWorkbench.viewRun") }}</button>
                  <button v-else-if="record" type="button" class="ghost-action" data-testid="case-open-record" @click="emit('open-run-record', record)">{{ label("inspect") }}</button>
                </div>
              </div>
              <div class="result">
                <p class="result-environment"><strong>{{ t("testWorkbench.runEnvironment") }}</strong>
                  {{ run.result?.run.envName ?? run.environmentName ?? t("testWorkbench.defaultEnvironment") }} · {{ run.locationName || t("onlineExecution.local") }}<span v-if="run.startedAt"> · {{ new Date(run.startedAt).toLocaleString() }}</span></p>
                <ResponseViewer v-if="run.pending || run.result || runError" :key="run.result?.runId ?? 'pending'" :result="run.result" :sending="run.pending" :error="runError" />
              </div>
            </section>
          </template>
        </CasePanel>
      </template>
    </template>

    <!-- 场景用例说明（清单在侧栏；运行在工作流设计器进行） -->
    <template v-else-if="pane === 'scenario'">
      <EmptyState :text="t('test.scenarioHint')" />
    </template>
    <p v-else-if="testing?.error" class="interface-error" role="alert">{{ testing.error === "workbenchPosition.unavailable" ? t(testing.error) : testing.error }}</p>
    <EmptyState v-else :text="t('projectTools.loadingAssets')" />
  </section>
</template>

<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.test-view { height: 100%; min-height: 0; min-width: 0; box-sizing: border-box; overflow: auto; background: transparent; container-type: inline-size; }
.result-region { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--divider); }
.result-region:focus { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: var(--radius-sm); }
.result { min-width: 0; padding: 10px 12px; border-radius: var(--radius-md); background: var(--subtle); }
.result-environment { margin: 0 0 8px; color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.result-environment strong { margin-inline-end: 4px; color: var(--text); font-weight: 600; }
.ghost-action {
  display: inline-flex; align-items: center; height: 24px; min-height: 24px; padding: 0 9px;
  font-size: var(--font-size-sm); color: var(--text-muted);
  border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg);
  transition: background var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.ghost-action:hover:not(:disabled) { background: var(--hover); border-color: var(--border-strong); color: var(--text); }
.interface-error {
  margin: 0; padding: 10px 12px;
  color: var(--fail); background: var(--fail-weak);
  border: 1px solid var(--fail-border); border-radius: var(--radius-md);
  font-size: var(--font-size-sm); overflow-wrap: anywhere;
}
.test-skeleton { display: flex; flex-direction: column; gap: 10px; padding: 12px 4px; }
.test-skeleton .skeleton-line { height: 12px; border-radius: var(--radius-xs); background: var(--subtle); animation: view-fade 1.2s var(--ease-std, ease) infinite; }
.test-skeleton .skeleton-line[data-width="55%"] { width: 55%; }
.test-skeleton .skeleton-line[data-width="70%"] { width: 70%; }
.test-skeleton .skeleton-line[data-width="80%"] { width: 80%; }
@keyframes view-fade { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { .test-skeleton .skeleton-line { animation: none; } }
</style>
