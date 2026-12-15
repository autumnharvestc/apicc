<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Drawer as ADrawer, Table as ATable, Tag as ATag } from "ant-design-vue";
import type { CaseOutcome, EvidenceIdentity, NodeResult, NodeState, WorkflowRunResult, WorkflowTraceEvent } from "@apicc/core";
import type { ProjectLocator } from "../../../shared/locations.js";
import { workflowCaseRows, workflowToRunResult } from "@apicc/core/workflow/adapter";
import { caseEvidenceIdentity } from '../ai/evidenceNavigation.js';
import { stateTagColor } from "../wf/wfCanvas.js";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";

/**
 * 运行结果抽屉（M2-B 任务 7，纯展示组件）：props 只收 open/result（WorkflowRunResult），
 * 关闭经 emit("close") 上抛（开关状态由 WfDesigner 持有：运行完成自动打开、顶栏
 * 「结果」按钮重开）。主视图 = 结论摘要 + warnings + 步骤表（顺序 / 状态胶囊 / 耗时 /
 * 失败原因，行内展开证据）；调用身份、节点诊断与原始事件轨迹收进默认折叠的
 * 「完整身份与高级详情」。组件内零 store/工厂调用；耗时无 outcome（noop/skipped）
 * 与无 error 以「—」占位。
 */
const props = withDefaults(defineProps<{ open: boolean; result: WorkflowRunResult | null; projectLocator?: ProjectLocator | null; embedded?: boolean; inheritedRows?: ReadonlyMap<string, CaseOutcome[]>; inheritedReportingMode?: WorkflowRunResult['reportingMode']; ai?: import('../stores/ai.js').AiStore }>(), { embedded: false });
const emit = defineEmits<{ close: []; locate: [identity: EvidenceIdentity] }>();
const { t, te } = useI18n();
function analyzeReport() {
  const displayed = props.result, project = props.projectLocator;
  if (!displayed || !project || !props.ai) return;
  const key = JSON.stringify(project);
  void props.ai.prepareReportAnalysis({ source: { kind: 'local', project }, displayed,
    isCurrent: () => props.result === displayed && props.open && JSON.stringify(props.projectLocator) === key,
    canLocateEvidence: (evidence, authorised) => !!caseEvidenceIdentity(evidence, authorised, workflowCaseRows(displayed)),
    locateEvidence: (evidence, authorised) => {
      const identity = caseEvidenceIdentity(evidence, authorised, workflowCaseRows(displayed));
      if (identity) emit('locate', identity);
    } });
}
function label(code: string | undefined) { if (!code) return '—'; const key = `executionLabels.${code}`; return te(key) ? t(key) : code; }
const displayReportingMode = computed(() => props.result?.reportingMode ?? props.inheritedReportingMode);
function branchRole(node: NodeResult, branch: NonNullable<NodeResult['branches']>[number]) {
  if (branch.winner) return t('wf.control.winner');
  return branch.cause === 'or-superseded' || node.branches?.some(item => item.winner) ? t('wf.control.loser') : null;
}
/** 结论胶囊色调：只有通过 / 失败有语义色，其余保持中性。 */
function verdictTone(verdict: string | undefined) {
  return verdict === 'passed' ? 'is-pass' : verdict === 'failed' ? 'is-fail' : 'is-idle';
}

const columns = computed(() => [
  { key: "step", title: "#", width: 44 },
  { key: "label", title: t("wf.colNode"), dataIndex: "label", width: 168 },
  { key: "row", title: t("run.row"), dataIndex: "row", width: 84 },
  { key: "state", title: t("wf.colState"), dataIndex: "state", width: 84 },
  { key: "duration", title: t("wf.colDuration"), dataIndex: "duration", width: 76 },
  { key: "error", title: t("wf.colError"), dataIndex: "error" },
  { key: "locate", title: t("wf.control.locate"), width: 116 },
]);
const isV2 = computed(() => props.result?.reportingMode === 'workflow-invocation-v2');
const facts = computed(() => props.result ? workflowToRunResult(props.result) : null);
function formatPath(path: WorkflowRunResult['invocationPath']) { return path?.map(segment => [segment.workflowId, segment.branchId,
  segment.iteration === undefined ? undefined : t('wf.control.iteration', { n: segment.iteration + 1 }), segment.handler].filter(Boolean).join(' · ')).join(' → '); }
const summary = computed(() => formatPath(props.result?.invocationPath));
function locate(node: NodeResult, outcome?: CaseOutcome) {
  const result = props.result;
  if (!result || !props.projectLocator) return;
  const collected = outcome?.evidence?.identity;
  emit('locate', { projectId: props.projectLocator.projectId, definitionRevision: collected?.definitionRevision ?? '',
    invocationId: outcome?.invocationId ?? node.invocationId ?? result.invocationId,
    parentInvocationId: outcome?.parentInvocationId ?? node.parentInvocationId ?? result.parentInvocationId,
    invocationPath: outcome?.invocationPath ?? node.invocationPath ?? result.invocationPath,
    nodeVisitId: outcome?.nodeVisitId ?? node.nodeVisitId, attempt: outcome?.attempt ?? node.attempt,
    workflowId: result.workflowId, nodeId: node.nodeId, locator: outcome?.locator ?? collected?.locator,
    rowIndex: outcome?.row, ...collected });
}
function locateTrace(event: WorkflowTraceEvent) {
  const workflowId = event.invocationPath?.at(-1)?.workflowId ?? props.result?.workflowId;
  if (!props.projectLocator || !workflowId || !event.nodeId) return;
  emit('locate', { projectId: props.projectLocator.projectId, definitionRevision: '', workflowId,
    invocationId: event.invocationId, parentInvocationId: event.parentInvocationId, invocationPath: event.invocationPath,
    nodeId: event.nodeId, nodeVisitId: event.nodeVisitId, attempt: event.attempt });
}

interface ResultRow {
  node: NodeResult;
  outcome?: CaseOutcome;
  state: NodeState;
  key: string;
}

// 体积受限的报告可省略节点上的重复行。子流程和重试必须按调用和访问身份取回。
const visitKey = (item: NodeResult | CaseOutcome) => JSON.stringify([item.invocationId, item.nodeVisitId, item.nodeId]);
const reportRows = computed(() => {
  if (props.inheritedRows) return props.inheritedRows;
  const index = new Map<string, CaseOutcome[]>();
  for (const row of props.result?.report?.cases ?? []) {
    const key = visitKey(row);
    const group = index.get(key);
    if (group) group.push(row);
    else index.set(key, [row]);
  }
  return index;
});
const rows = computed<ResultRow[]>(() => props.result?.nodeResults.flatMap((node) => {
  const outcomes = node.outcomes?.length ? node.outcomes : node.outcome ? [node.outcome] : reportRows.value.get(visitKey(node)) ?? [];
  const identity = JSON.stringify([node.invocationId, node.invocationPath, node.nodeVisitId, node.nodeId]);
  if (outcomes.length === 0) return [{ node, state: node.state, key: `${identity}:0` }];
  const expanded: ResultRow[] = outcomes.map((outcome, index) => ({
    node, outcome, state: outcome.skipped ? "skipped" as const : outcome.passed ? "passed" as const : "failed" as const,
    key: `${identity}:${JSON.stringify([outcome.invocationId, outcome.nodeVisitId, outcome.attempt, outcome.locator, outcome.row, index])}`,
  }));
  // 清理等节点级失败不能改写已完成的请求，也不能被成功的请求行掩盖。
  if (node.state === "failed" && (node.primaryError?.cause === "user-abort" || !expanded.some(row => row.state === "failed"))) {
    expanded.push({
      node,
      state: "failed", key: `${identity}:diagnostic`,
    });
  }
  return expanded;
}) ?? []);

function rowKey(record: ResultRow): string {
  return record.key;
}

function formatMs(ms: number): string {
  return `${Math.round(ms)}ms`;
}
</script>

<template>
  <component
    :is="embedded ? 'section' : ADrawer"
    class="wf-result"
    :open="open"
    :title="t('wf.resultTitle')"
    :width="'min(920px, 95vw)'"
    :data-testid="embedded ? `wf-invocation-${result?.invocationId}` : 'wf-result-drawer'"
    @close="emit('close')"
  >
    <template v-if="result">
      <div v-if="ai && projectLocator" class="wf-result-toolbar">
        <button type="button" class="wf-action" data-testid="ai-analyze-report" :disabled="ai.suggestLoading" @click="analyzeReport">{{ t('ai.analyzeReport') }}</button>
      </div>
      <!-- 主视图：结论摘要（v2 / 嵌入子调用才记录逻辑结论与报告模式） -->
      <section v-if="isV2 || embedded" class="wf-summary">
        <p class="wf-verdict" data-testid="wf-logical-verdict">{{ t('wf.control.logicalVerdict') }}: <strong class="pill" :class="verdictTone(result.verdict)">{{ label(result.verdict) }}</strong> · {{ t('wf.control.rawRows') }}: <span class="num">{{ facts?.total ?? 0 }}</span> · {{ t('wf.control.rawFailed') }}: <span class="num">{{ facts?.failed ?? 0 }}</span></p>
        <dl class="wf-facts">
          <div><dt>{{ t('wf.control.mode') }}</dt><dd>{{ displayReportingMode ? label(displayReportingMode) : '—' }}</dd></div>
          <div><dt>{{ t('wf.colNode') }}</dt><dd>{{ result.workflowName }}</dd></div>
        </dl>
      </section>
      <!-- warnings 置顶（结构性告警如悬空边——不阻断运行但必须可见，core runner 折进 warnings） -->
      <a-alert
        v-if="result.warnings.length > 0"
        class="wf-result-warnings"
        type="warning"
        show-icon
        data-testid="wf-result-warnings"
      >
        <template #message>
          <span>{{ t("wf.warnings") }}</span>
          <ul class="wf-result-warning-list">
            <li v-for="(w, i) in result.warnings" :key="i" data-testid="wf-result-warning-item">{{ w }}</li>
          </ul>
        </template>
      </a-alert>
      <!-- 主视图：步骤表（顺序 / 状态胶囊 / 耗时 / 失败原因；行内展开证据 = 输入输出摘要） -->
      <CaseEvidencePanel v-for="(attachment, i) in result.report?.containerEvidence" :key="'container-' + i" :evidence="attachment" />
      <a-table
        :scroll="{ x: 860 }"
        :data-source="rows"
        :columns="columns"
        :row-key="rowKey"
        :pagination="false"
        size="small"
        data-testid="wf-result-table"
        :custom-row="(): Record<string, any> => ({ 'data-testid': 'wf-result-node' })"
      >
        <template #expandedRowRender="{ record }"><CaseEvidencePanel :evidence="record.outcome?.evidence" /></template>
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'step'"><span class="num step">{{ index + 1 }}</span></template>
          <template v-else-if="column.key === 'label'">
            <span v-if="record.key.endsWith(':diagnostic')">{{ t('executionLabels.entry-diagnostic') }} · </span>
            <span class="wf-result-label">{{ record.node.label || record.outcome?.caseName || record.node.nodeId }}<template v-if="record.node.label && record.outcome?.caseName && record.node.label !== record.outcome.caseName"> · {{ record.outcome.caseName }}</template></span>
          </template>
          <template v-else-if="column.key === 'state'">
            <a-tag :color="!record.outcome && record.node.primaryError?.cause === 'user-abort' ? 'default' : stateTagColor(record.state)" data-testid="wf-result-state" class="wf-state-tag">
              {{ !record.outcome && record.node.primaryError?.cause === 'user-abort' ? t('wf.checks.cancel') : !record.outcome && record.node.recoveredError && record.state === 'passed' ? t('wf.checks.restored') : t(`wf.nodeState.${record.state}`) }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'row'"><span class="num">{{ record.outcome?.row === undefined ? '—' : record.outcome.row + 1 }}</span><span v-if="record.outcome?.attempt"> · {{ t('wf.control.attempt', { n: record.outcome.attempt }) }}</span></template>
          <template v-else-if="column.key === 'locate'"><button type="button" class="wf-action" data-testid="wf-locate-row" :disabled="!projectLocator" @click="locate(record.node, record.outcome)">{{ t('wf.control.locate') }}</button></template>
          <template v-else-if="column.key === 'duration'">
            <span class="num">{{ record.outcome ? formatMs(record.outcome.durationMs) : "—" }}</span>
          </template>
          <template v-else-if="column.key === 'error'">
            <span :class="{ 'wf-result-error': record.state === 'failed' && (record.outcome || record.node.primaryError?.cause !== 'user-abort') }">
              <template v-if="record.outcome">
                <template v-if="record.outcome.skipReason">{{ label(record.outcome.skipReason) }}</template>
                <template v-if="record.outcome.failureKind">{{ label(record.outcome.failureKind) }} </template>
                <template v-if="record.outcome.error">{{ record.outcome.error }}</template>
                <template v-if="!record.outcome.skipReason && !record.outcome.failureKind && !record.outcome.error">—</template>
              </template>
              <template v-else>
                <template v-if="record.node.primaryError?.cause === 'user-abort'">{{ t('wf.checks.cancel') }}</template>
                <template v-else-if="record.node.error === 'Workflow assertion failed'">{{ t('wf.checks.assertion') }}</template>
                <template v-else-if="record.node.failureKind || record.node.error">{{ record.node.failureKind && label(record.node.failureKind) }} {{ record.node.error }}</template>
                <template v-if="!record.node.failureKind && !record.node.error">{{ label(record.node.skipReason) }}</template>
              </template>
            </span>
          </template>
        </template>
      </a-table>
      <!-- 次级：节点诊断（默认折叠；摘要行直接可读） -->
      <div v-if="isV2 || embedded" class="wf-call-list">
        <details v-for="node in result.nodeResults" :key="JSON.stringify([node.invocationId, node.nodeVisitId, node.nodeId])" class="wf-call-node">
          <summary>{{ node.label || node.nodeId }} · {{node.primaryError?.cause==='user-abort'?t('wf.checks.cancel'):node.recoveredError?t('wf.checks.restored'):t('wf.nodeState.'+node.state)}}</summary>
          <p v-if="node.nodeVisitId">{{ t('wf.control.visit') }} {{ node.nodeVisitId }}</p>
          <p v-if="node.primaryError">{{ t('wf.control.primary') }}: {{ node.primaryError.code }} · {{ node.primaryError.message }}</p>
          <p v-if="node.recoveredError" data-testid="wf-recovered">{{ t('wf.control.recovered') }}: {{ node.recoveredError.code }} · {{ node.recoveredError.message }}</p>
          <p v-for="(error, index) in node.secondaryErrors" :key="index">{{ t('wf.control.secondary') }}: {{ error.code }} · {{ error.message }}</p>
          <p v-for="attempt in node.attempts" :key="attempt.attempt">{{ t('wf.control.attempt', { n: attempt.attempt }) }} · {{ label(attempt.state) }} · {{ attempt.error?.message }}</p>
          <p v-for="branch in node.branches" :key="branch.invocationId">{{ branch.branchId }} · {{ label(branch.state) }}<template v-if="branchRole(node, branch)"> · {{ branchRole(node, branch) }}</template> · {{ label(branch.cause) }} <span v-if="branch.cleanupFailed">{{ t('wf.control.cleanupFailed') }}</span></p>
          <p v-for="(event, index) in node.policyEvents" :key="index">{{ label(event.type) }}<template v-if="'cause' in event"> · {{ label(event.cause) }}</template></p>
          <details v-for="child in node.childInvocations" :key="child.invocationId" open><summary>{{ t('wf.control.invocation') }} · {{ child.workflowName }} · {{ label(child.verdict) }}</summary><WfResultDrawer embedded :inherited-rows="reportRows" :open="true" :result="child" :inherited-reporting-mode="displayReportingMode" :project-locator="projectLocator" @locate="emit('locate', $event)" /></details>
          <details v-for="child in node.policyInvocations" :key="`${child.role}:${child.result.invocationId}`" open><summary>{{ t(`wf.control.${child.role}`) }} · {{ label(child.result.verdict) }}</summary><WfResultDrawer embedded :inherited-rows="reportRows" :open="true" :result="child.result" :inherited-reporting-mode="displayReportingMode" :project-locator="projectLocator" @locate="emit('locate', $event)" /></details>
        </details>
      </div>
      <!-- 次级：完整身份与高级详情（默认折叠；原始事件轨迹与调用身份在此） -->
      <details class="wf-advanced">
        <summary>{{ t('sync.advanced') }}</summary>
        <p class="wf-identity">{{ t('wf.control.invocation') }}: {{ result.invocationId }} · {{ summary }}</p>
        <p v-if="result.requestFacts">{{ t('wf.control.requestFacts', { started: result.requestFacts.requestStarted, completed: result.requestFacts.requestCompleted, http: result.requestFacts.httpExchanges }) }}</p>
        <p class="wf-identity">{{ t('wf.control.currentAssetHint') }}</p>
        <details v-if="result.trace" class="wf-trace"><summary>{{ t('wf.control.trace') }} · {{ result.trace.totalEvents }}</summary>
          <p v-if="result.trace.truncated">{{ t('wf.control.truncated', { shown: result.trace.events.length, total: result.trace.totalEvents }) }}</p>
          <ol><li v-for="(event, index) in result.trace.events" :key="index"><button type="button" class="wf-action" :disabled="!event.nodeId || !projectLocator" @click="locateTrace(event)">{{ label(event.type) }}</button> · {{ label(event.state) }} · {{ label(event.cause) }} · {{ event.code }} · {{ event.message }}<span v-if="event.iteration !== undefined"> · {{ t('wf.control.iteration', { n: event.iteration + 1 }) }}</span><span v-if="event.attempt !== undefined"> · {{ t('wf.control.attempt', { n: event.attempt }) }}</span><small class="wf-identity">{{ event.invocationId }} · {{ event.nodeVisitId }} · {{ formatPath(event.invocationPath) }}<template v-if="event.childInvocation"> → {{ event.childInvocation.invocationId }}</template></small></li></ol>
        </details>
      </details>
    </template>
  </component>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.wf-result { min-width: 0; color: var(--text); font-size: 13px; }
.wf-result-toolbar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
.wf-summary {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.wf-verdict { margin: 0; line-height: 1.8; overflow-wrap: anywhere; }
.wf-verdict .num { font-variant-numeric: tabular-nums; font-weight: 600; }
.pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.pill.is-pass { background: var(--pass-weak); color: var(--pass); }
.pill.is-fail { background: var(--fail-weak); color: var(--fail); }
.wf-facts { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 0; padding-top: 10px; border-top: 1px solid var(--divider); }
.wf-facts > div { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.wf-facts dt { color: var(--text-muted); font-size: 12px; white-space: nowrap; }
.wf-facts dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.wf-result-warnings { margin-bottom: 12px; overflow-wrap: anywhere; }
.wf-result-warning-list { margin: 6px 0 0; padding-left: 18px; }
.wf-result-warning-list li, .wf-result-error { overflow-wrap: anywhere; }
.wf-result-error { color: var(--fail); }
.wf-result-label { display: block; overflow-wrap: anywhere; }
.num { font-variant-numeric: tabular-nums; }
.step { color: var(--text-subtle); font-weight: 600; }
.wf-result .wf-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 26px;
  padding: 2px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  box-shadow: none;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.wf-result .wf-action:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.wf-result .wf-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.wf-result .wf-action:disabled { opacity: .5; cursor: not-allowed; }
.wf-call-list { display: flex; flex-direction: column; gap: 8px; margin-top: 16px; }
.wf-call-node, .wf-trace, .wf-advanced { min-width: 0; overflow-wrap: anywhere; }
.wf-call-node {
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}
.wf-call-node > summary { font-weight: 600; }
.wf-call-node p { line-height: 1.65; }
.wf-advanced { margin-top: 12px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); }
.wf-advanced > summary { font-weight: 600; }
.wf-identity { display: block; margin: 6px 0; color: var(--text-muted); font-family: var(--font-mono); font-size: 11px; overflow-wrap: anywhere; }
.wf-trace { max-height: 45vh; overflow: auto; margin-top: 10px; }
.wf-trace ol { padding-left: 22px; }
.wf-trace li { padding: 8px 0; border-bottom: 1px solid var(--divider); }
.wf-result :deep(.ant-table-thead > tr > th) {
  padding: 6px 8px;
  background: var(--workbench-form-table-head);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.wf-result :deep(.ant-table-tbody > tr > td) { padding: 4px 8px; font-size: 12px; }
.wf-result :deep(.ant-table-tbody > tr:hover > td) { background: var(--hover); }
.wf-result :deep(.ant-table-tbody > tr > td .ant-tag) { margin-inline-end: 0; }
</style>
