<script lang="ts">
// The return hint belongs to one live result. It cannot transfer to a newer
// run, and keeping it does not retain response data after the run is gone.
const observationRows = new WeakMap<object, number>();
</script>
<script setup lang="ts">
import { useReportGuard } from "../ai/reportGuard.js";
import RunElapsed from "./RunElapsed.vue";
import { computed, nextTick, provide, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Table as ATable } from "ant-design-vue";
import type { CaseOutcome } from "@apitern/core";
import type { CollectionLocator, ProjectLocator } from "../../../shared/locations.js";
import type { LocalLaunchProps } from "../execution/localLaunch.js";
import { useLaunchMessages } from "../execution/launchMessages.js";
import { projectSessionKey } from "../stores/localIdentity.js";
import { useWorkbenchPosition, workbenchPositionKey } from "../stores/workbenchPosition.js";
import RunWorkbench from "./RunWorkbench.vue";
import LocalRunLaunch from "./LocalRunLaunch.vue";
import LocalRunRecords from "./LocalRunRecords.vue";
import EmptyState from "./EmptyState.vue";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";
import RunSummaryView from "./RunSummaryView.vue";
import type { EvidenceIdentity } from "@apitern/core";
import { reportingUnits, reportEntryEvidence } from "@apitern/core/report/units";
import type { AiStore } from '../stores/ai.js';
import { focusReportTarget, reportCaseIndex } from '../ai/evidenceNavigation.js';
import { observationLocator, observationReady } from "../ai/observationLocator.js";
import { aiReportDigest } from '../../../shared/ai/reportDigest.js';
const emit = defineEmits<{ (event: "open-debug-record", id: string): void; (event: "locate-evidence", identity: EvidenceIdentity): void; (event: 'collaboration', source: import('../../../shared/online/collaboration.js').CollaborationLocalSource): void }>();

const props = defineProps<LocalLaunchProps & { ai?: AiStore }>();
const { t } = useI18n();
const label = useLaunchMessages();
const projectKey = computed(() => props.projectLocator ? projectSessionKey(props.workspace.root, props.projectLocator) : "");
const position = useWorkbenchPosition(() => projectKey.value);
provide(workbenchPositionKey, position);
const pane = computed({ get: () => position.value.runPane, set: value => { position.value.runPane = value; } });
const launcher = ref<InstanceType<typeof LocalRunLaunch>>();
const active = computed(()=>position.value.pendingLocalLaunch);
const rerunFromPreview=(identity: EvidenceIdentity,digest?:string)=>props.run.rerunEvidence(identity,undefined,digest);
const rerunning = computed(() => props.run.evidenceRunning && props.run.owner &&
  projectSessionKey(props.run.owner.root, props.run.owner.project) === projectKey.value);
const file = ref("");
const previewModule = ref<string | null>("");
const matchingResultEnvironment = computed(() => (props.run.resultEnvironmentId ?? null) === props.environmentId);
const selectedCollectionLocator = computed(() => props.run.target && projectSessionKey(props.run.targetRoot ?? "", props.run.target) === projectKey.value ? props.run.target : null);
const collectionValue = (locator: CollectionLocator | null) => locator ? JSON.stringify(locator) : "";
function projectOfCollection(locator: CollectionLocator): ProjectLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
}
watch(projectKey, () => {
  file.value = "";
  if (!selectedCollectionLocator.value) {
    const where = props.selectedCollectionLocator;
    void props.run.setTarget(props.workspace.root, where && projectSessionKey(props.workspace.root, where) === projectKey.value ? where : null);
  }
}, { immediate: true });
async function shareReport() {
  const selected = selectedCollectionLocator.value, displayed = props.run.result;
  if (!selected || !displayed) return;
  const expectedReportDigest = await aiReportDigest(displayed);
  if (displayed === props.run.result && selected === selectedCollectionLocator.value) emit("collaboration", { kind: "current", project: projectOfCollection(selected), expectedReportDigest });
}
function openRecord(target: string) { file.value = target; pane.value = "records"; }
defineExpose({ openRecord });

// —— 结果表 ——
const columns = computed(() => [
  { key: "apiName", title: t("run.api"), dataIndex: "apiName" },
  { key: "caseName", title: t("run.case"), dataIndex: "caseName" },
  { key: "row", title: t("run.row"), dataIndex: "row" },
  { key: "passed", title: t("run.result"), dataIndex: "passed" },
  { key: "durationMs", title: t("run.duration"), dataIndex: "durationMs" },
  ...(props.ai ? [{ key: 'observation', title: t('ai.basis') }] : []),
]);

type OutcomeState = "passed" | "failed" | "skipped";
function outcomeState(record: Record<string, any>): OutcomeState {
  if (record.skipped) return "skipped";
  return record.passed ? "passed" : "failed";
}

// CaseOutcome 无独立 id：apiId+caseId+数据行号合成稳定 rowKey（EnvPanel row-key 告警教训）。
function rowKey(record: CaseOutcome): string {
  return JSON.stringify([record.locator, record.apiId, record.caseId, record.scope, record.entryId, record.suiteRow, record.row, record.nodeId, record.invocationId, record.invocationPath, record.nodeVisitId, record.attempt]);
}

function formatMs(ms: number): string {
  return `${Math.round(ms)}ms`;
}
// 摘要里的失败项定位到结果行：滚动到该行并高亮（纯展示反馈，不改业务状态）。
const root = ref<HTMLElement>();
const locatedCase = ref(-1);
const resultExpanded = ref(false);
const archived = computed(() => {
  const result = props.run.result;
  return result && 'archiveFile' in result && typeof result.archiveFile==="string" ? result.archiveFile : "";
});
watch(() => props.run.result, result => {
  locatedCase.value = -1;
  const index = result && observationRows.get(result);
  resultExpanded.value = index != null;
  if (index != null) locateCase(index);
}, {immediate:true});
function toggleResult(event: Event) {
  resultExpanded.value = (event.currentTarget as HTMLDetailsElement).open;
  if (!resultExpanded.value && props.run.result) observationRows.delete(props.run.result);
}
function locateCase(index: number) {
  locatedCase.value = index;
  void nextTick(() => {
    const row = root.value?.querySelector<HTMLElement>('[data-testid="run-table"] tr.row-located');
    if (!row) return;
    focusReportTarget(row);
  });
}
function rowClass(_record: unknown, index: number): string {
  return index === locatedCase.value ? "row-located" : "";
}
const guardReport = useReportGuard([() => props.run.result, () => props.workspace.root, () => collectionValue(selectedCollectionLocator.value)]);
function analyzeReport() {
  const displayed = props.run.result, locator = selectedCollectionLocator.value, root = props.workspace.root;
  if (!displayed || !locator || !props.ai) return;
  const key = collectionValue(locator);
  void props.ai.prepareReportAnalysis({ source: { kind: 'local', project: projectOfCollection(locator) }, displayed,
    isCurrent: guardReport(() => props.run.result === displayed && props.workspace.root === root && collectionValue(selectedCollectionLocator.value) === key),
    canLocateEvidence: (evidence, authorised) => reportCaseIndex(evidence, authorised, displayed.cases)!==undefined,
    locateEvidence: (evidence, authorised) => {
      const index=reportCaseIndex(evidence,authorised,displayed.cases);
      if (index===undefined || !props.ai)return;
      props.ai.drawerOpen=false;
      locateCase(index);
    } });
}

async function selectObservation(record: Record<string, any>) {
  const displayed = props.run.result!, collection = selectedCollectionLocator.value!, root = props.workspace.root;
  if (!displayed || !collection || !props.ai || !observationReady(record) || props.workspace.readOnly) return;
  const proof = observationLocator(record)!;
  const index=displayed.cases.indexOf(record as CaseOutcome);
  const current=()=>props.run.result===displayed && props.workspace.root===root &&
    collectionValue(selectedCollectionLocator.value)===collectionValue(collection);
  if (index<0) return;
  const expectedReportDigest = await aiReportDigest(displayed);
  if (!current()) return;
  observationRows.set(displayed,index);
  props.ai!.selectAssertionObservation({ target: { ...projectOfCollection(collection), ...proof, folderIds: [...proof.folderIds] },
    basis: { kind: 'observation', report: { kind: 'current', expectedReportDigest }, caseIndex:index },
    isCurrent: () => props.run.result === displayed && props.workspace.root === root });
  emit("locate-evidence", {...record.evidence.identity,locator:proof});
}
</script>

<template>
  <section ref="root" class="run-view" data-testid="run-view">
    <EmptyState v-if="!workspace.tree || !props.projectLocator" :text="t('run.empty')" />
    <RunWorkbench v-else :pane="pane" @navigate="pane = $event">
      <div v-if="active" class="running" role="status" data-testid="active-run">
        <strong>{{ label(active.kind) }} · {{ active.name }} · {{ t("onlineExecution.local") }}</strong>
        {{ t(active.stopping ? "runImprovements.stopping" : "runImprovements.active") }}
        <RunElapsed :start="active.started"/>
        <button v-if="pane==='launch'" class="btn-secondary" @click="pane='records'">{{ t("runRecords.details") }}</button>
        <button v-if="launcher?.canCancel || launcher?.ownWorkflow" type="button" class="btn-secondary"
          data-testid="launch-cancel" :disabled="!launcher?.canCancel" @click="launcher?.cancel()">
          {{ active.kind === "workflow" ? t("wf.control.stop") : label("cancel") }}
        </button>
      </div>
      <div v-if="rerunning && pane === 'launch' && projectLocator" class="running" role="status">
        <strong>{{ t("caseEvidence.rerunning") }}</strong>
        <span v-if="run.evidenceCancelUnconfirmed" role="alert">{{ t("caseEvidence.cancelUnconfirmed") }}</span>
        <button type="button" class="btn-secondary" @click="run.cancelEvidence(workspace.root, projectLocator)">{{ label("cancel") }}</button>
      </div>
      <LocalRunLaunch ref="launcher" v-show="pane === 'launch'" v-bind="props" @records="openRecord" @collaboration="emit('collaboration', $event)" @open-debug-record="id => emit('open-debug-record', id)"
        @selection="(kind, id) => { previewModule = kind === 'module' ? id : null; }" />
      <LocalRunRecords @open-debug-record="id => emit('open-debug-record', id)" v-if="pane === 'records' && props.projectLocator" :run="run" :workspace="workspace" :project="props.projectLocator"  :file="file" @opened="file = ''"
        :ai="ai" :report-error="reportError" @launch="pane = 'launch'" @locate-evidence="emit('locate-evidence', $event)" @collaboration="emit('collaboration', $event)" />
      <template v-if="pane === 'launch' && matchingResultEnvironment && selectedCollectionLocator && previewModule !== null && (!position.launchTarget || previewModule === selectedCollectionLocator.collectionId)">
      <details v-if="run.result && (!archived || ai) && !run.running" class="run-result" :key="run.result.startedAt"
        :open="resultExpanded" @toggle="toggleResult">
        <summary>{{ t('runImprovements.moduleReport') }} · {{ run.result.collectionName }} · {{ run.result.moduleStopped ? t('runImprovements.cancelled') : label('caseOutcome', { passed:run.result.passed, failed:run.result.failed }) }}</summary>
      <template v-if="!archived || resultExpanded">
      <div class="summary" data-testid="run-summary">
        <div class="summary-actions">
          <a-button v-if="archived" data-testid="current-open-archive" @click="openRecord(archived)">{{ t('nav.records') }}</a-button>
          <a-button v-if="ai && selectedCollectionLocator" data-testid="ai-analyze-report" :disabled="ai.suggestLoading" @click="analyzeReport">{{ t('ai.analyzeReport') }}</a-button>
          <a-button v-if="selectedCollectionLocator" data-testid="collaboration-publish-current" @click="shareReport">{{ t('collaboration.publishToProject') }}</a-button>
        </div>
        <RunSummaryView :result="run.result" @locate="locateCase" />
        <CaseEvidencePanel v-for="(attachment, i) in run.result?.containerEvidence" :key="'container-' + i" :evidence="attachment" />
        <CaseEvidencePanel v-for="entry in reportingUnits(run.result).diagnostics" :key="JSON.stringify([entry.entryId,entry.suiteRow])" :evidence="reportEntryEvidence(run.result, entry)" :disabled="run.running" :inspect="run.inspectEvidence" :rerun="rerunFromPreview" @locate="emit('locate-evidence', $event)" />
      </div>
      <div class="result-table">
      <a-table
        v-if="run.result"
        :data-source="run.result.cases"
        :columns="columns"
        :row-key="rowKey"
        :row-class-name="rowClass"
        :pagination="false"
        :scroll="{ x: 680 }"
        size="small"
        data-testid="run-table"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'row'">{{ record.row === undefined ? "—" : record.row + 1 }}</template>
          <template v-else-if="column.key === 'passed'">
            <span
              class="status-pill"
              :class="outcomeState(record)"
              :data-passed="String(record.passed)"
              :data-state="outcomeState(record)"
              data-testid="run-outcome"
            >
              {{ outcomeState(record) === "skipped" ? t("wf.nodeState.skipped") : record.passed ? t("response.passed") : t("response.failed") }}
              <span v-if="record.skipReason">（{{ record.skipReason }}）</span>
              <span v-else-if="record.failureKind">（{{ record.failureKind }}）</span>
            </span>
          </template>
          <template v-else-if="column.key === 'durationMs'"><span class="num">{{ formatMs(record.durationMs) }}</span></template>
          <template v-else-if="column.key === 'observation'">
            <button type="button" data-testid="ai-select-observation" :disabled="workspace.readOnly || !observationReady(record)" @click="selectObservation(record)">{{ t('ai.selectObservation') }}</button>
            <span v-if="!observationLocator(record)">{{ t('ai.observationLocatorMissing') }}</span>
            <span v-else-if="!observationReady(record)">{{t('ai.errors.evidence-unavailable')}}</span>
          </template>
        </template>
        <template #expandedRowRender="{ record }">
          <div class="case-detail" data-testid="run-detail">
            <CaseEvidencePanel :evidence="record.evidence" :disabled="run.running" :inspect="run.inspectEvidence" :rerun="rerunFromPreview" @locate="emit('locate-evidence', $event)" />
            <div v-if="record.skipReason" class="detail-skip">{{ record.skipReason }}</div>
            <div v-if="record.failureKind" class="detail-failure-kind">{{ record.failureKind }}</div>
            <div v-if="record.error" class="detail-error">{{ record.error }}</div>
            <div
              v-for="(a, i) in record.assertions"
              :key="i"
              class="detail-assert"
              :class="{ fail: !a.pass }"
            >
              {{ a.message }}
            </div>
          </div>
        </template>
      </a-table>
      </div>
      </template>
      </details>
      </template>
    </RunWorkbench>
  </section>
</template>

<style scoped>
.run-view { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.running { display:flex; flex:none; align-items:center; gap:10px; background:var(--accent-weak); padding:6px 14px; }
.running strong { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.run-result { flex:none; padding:0 12px; background:var(--bg); border-top:1px solid var(--divider); }
.run-result summary { padding:9px 0; cursor:pointer; color:var(--accent); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.run-result[open] { position:absolute; inset:44px 0 0; z-index:3; overflow:auto; }
.run-result[open] > summary { position:sticky; top:0; background:var(--bg); z-index:4; }
.run-view :deep(.run-workbench) { position:relative; }
.summary {
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  padding: 12px 14px 14px;
}
.summary-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.result-table {
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  overflow: hidden;
}
.case-detail { min-width: 0; display: grid; gap: 6px; padding: 2px 0; }
.run-view :deep(.ant-table) { background: transparent; }
.run-view :deep(.ant-table-thead > tr > th) {
  background: var(--workbench-form-table-head);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}
.run-view :deep(.ant-table-tbody > tr > td) { font-size: 12.5px; }
.run-view :deep(.ant-table-tbody > tr:hover > td) { background: var(--hover); }
.run-view :deep(.ant-table-tbody > tr.row-located > td) { background: var(--accent-weak); }
.run-view :deep(.ant-table-cell) { overflow-wrap: anywhere; }
.run-view :deep(th.ant-table-cell) { white-space: nowrap; }
.num { font-variant-numeric: tabular-nums; }
/* 状态徽标：胶囊 + 语义底色 */
.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.status-pill.passed { color: var(--pass); background: var(--pass-weak); border-color: var(--pass-border); }
.status-pill.failed { color: var(--fail); background: var(--fail-weak); border-color: var(--fail-border); }
.status-pill.skipped { color: var(--text-muted); }
.detail-error {
  color: var(--fail);
  background: var(--fail-weak);
  border: 1px solid var(--fail-border);
  border-radius: var(--radius-sm, 6px);
  padding: 6px 9px;
  font-size: 12.5px;
  overflow-wrap: anywhere;
}
.detail-skip,
.detail-failure-kind { color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }
.detail-assert { font-size: 12.5px; overflow-wrap: anywhere; }
.detail-assert.fail {
  color: var(--fail);
  background: var(--fail-weak);
  border-radius: var(--radius-xs, 4px);
  padding: 2px 7px;
}
</style>
