<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { AimOutlined, ArrowRightOutlined, CheckOutlined, CloseOutlined, RedoOutlined, RightOutlined, MinusOutlined } from "@ant-design/icons-vue";
import type { CaseOutcome, EvidenceIdentity, NodeResult, WorkflowRunResult } from "@apitern/core";
import type { EvidenceTarget } from "../../../shared/testing.js";
import { failureReason, hasEvidence, terminalRow, type Step } from "../wf/workflowReport.js";
import CaseEvidencePanel from "./CaseEvidencePanel.vue";

const props = defineProps<{
  steps: Step[];
  expanded: Set<string>;
  canLocate?: boolean;
  mode?: WorkflowRunResult["reportingMode"];
  inspect?: (identity: EvidenceIdentity) => Promise<EvidenceTarget>;
  rerun?: (identity: EvidenceIdentity, previewDigest?:string) => Promise<unknown>;
  disabled?: boolean;
}>();
const emit = defineEmits<{ toggle: [key: string]; locate: [step: Step, row?: CaseOutcome]; target: [identity: EvidenceIdentity] }>();
const { t, te } = useI18n();
function label(code?: string) {
  if (!code) return "";
  if (code === "aborted" || code === "cancelled" || code === "user-abort") return t("wf.report.stopped");
  if (code === "condition-pruned") return t("wf.report.notSelected");
  return te("executionLabels."+code) ? t("executionLabels."+code) : code;
}
function state(node: NodeResult) {
  if (node.primaryError?.cause === "user-abort") return "stopped";
  return node.state;
}
function kind(node: NodeResult) { return t("wf.control.kinds."+node.kind); }
function title(step: Step) {
  const row = step.rows[0];
  return step.node.label || (row && [row.apiName,row.caseName].filter(Boolean).join(" · ")) || kind(step.node);
}
function duration(step: Step) {
  const ms = step.node.durationMs ?? (step.rows.length === 1 ? step.rows[0]?.durationMs : undefined);
  return ms === undefined ? "" : Math.round(ms) + " ms";
}
function brief(text?:string) {
  if (!text || text.length>96 || /^[\s]*[\[{]/.test(text)) return "";
  return text;
}
function path(url?: string) {
  if (!url) return "";
  return url.split(/ query=|[?#]/)[0]!.replace(/^[^/]+\/\/[^/]+/, "") || "/";
}
function reason(row: CaseOutcome) {
  return [label(row.skipReason), label(row.failureKind), row.error || row.assertions?.find(a => !a.pass)?.message].filter(Boolean).join(" · ");
}
function evidenceNotice(row: CaseOutcome) {
  const e = row.evidence;
  if (e?.state === "omitted") return t("wf.report.omitted");
  if (e?.truncated) return t("wf.report.truncated");
  if (!row.skipped && !hasEvidence(row)) return t("wf.report.noEvidence");
  return "";
}
function childrenTitle(step: Step, child: Step["children"][number]) {
  const segment = child.flow.invocationPath?.at(-1);
  const branch = step.node.branches?.find(b => b.invocationId === child.flow.invocationId);
  return [child.role && t(child.role === "finally" ? "wf.report.finallyStep" : "wf.report.onError"),
    segment?.iteration !== undefined && t("wf.control.iteration",{n:segment.iteration+1}),
    segment?.branchId && t("wf.report.branch",{n:segment.branchId}), child.flow.workflowName, label(child.flow.verdict),
    branch && role(step,branch)].filter(Boolean).join(" · ");
}
function role(step: Step, branch: NonNullable<NodeResult["branches"]>[number]) {
  return [branch.winner ? t("wf.control.winner") : branch.cause === "or-superseded" || step.node.branches?.some(b => b.winner) ? t("wf.control.loser") : "",
    branch.cleanupFailed && t("wf.control.cleanupFailed")].filter(Boolean).join(" · ");
}
function attempts(step:Step) {
  const map = new Map<number,CaseOutcome[]>();
  for (const item of step.node.attempts ?? []) map.set(item.attempt, []);
  for (const row of step.rows) {
    const n = row.attempt ?? 1;
    const list = map.get(n) ?? [];
    list.push(row);
    map.set(n,list);
  }
  return [...map].map(([n,rows]) => {
    const wait = step.node.policyEvents?.find(e => e.type === "retry-wait" && e.attempt === n);
    const attempt = step.node.attempts?.find(a => a.attempt === n);
    return {n,rows,attempt,delay:wait?.type === "retry-wait" ? wait.delayMs : undefined};
  });
}
function detailKey(step: Step, attempt: number, i:number) { return step.key + "-" + attempt + "-" + i; }
function showProof(step:Step, attempt:number, i:number) {
  return step.rows.length === 1 && step.attempts <= 1 || props.expanded.has(detailKey(step,attempt,i));
}
function canView(row:CaseOutcome) { return props.canLocate && (row.locator || row.evidence?.identity?.locator); }
</script>
<template>
  <ol class="aw-list">
    <li v-for="step in steps" :key="step.key" :data-step="step.key" data-testid="wf-result-node" class="aw-step" :class="{ 'aw-inactive': step.node.state === 'skipped' }">
      <span class="aw-icon" :class="{'aw-error':state(step.node)==='failed','aw-off':['skipped','stopped'].includes(state(step.node)), 'aw-noop':step.node.state==='noop'}"
        :data-state="state(step.node)" data-testid="wf-result-state">
        <CheckOutlined v-if="step.node.state==='passed'"/><CloseOutlined v-else-if="state(step.node)==='failed'"/>
        <ArrowRightOutlined v-else-if="step.node.state==='skipped'"/><MinusOutlined v-else/>
        <span class="aw-sr">{{ state(step.node)==='stopped' ? t("wf.report.stopped") : t('wf.nodeState.'+step.node.state) }}</span>
      </span>
      <div class="aw-core">
        <div class="aw-summary">
          <div class="aw-step-title">
            <h3>{{ title(step) }}</h3>
            <span v-if="step.node.state==='skipped' || title(step)!==kind(step.node)" class="aw-label">{{ step.node.state==="skipped" ? label("skipped") : kind(step.node) }}</span>
            <span v-if="step.node.recoveredError || step.attempts>1 && step.node.state==='passed'" class="aw-code" data-testid="wf-recovered">{{ t(step.node.recoveredError ? "wf.report.recovered" : "wf.report.retried") }}</span>
          </div>
          <span class="aw-price">{{ duration(step) }}</span>
          <button v-if="canLocate" class="aw-locator" data-testid="wf-locate-row" :aria-label="t('wf.report.locate')+' '+title(step)" :title="t('wf.report.locate')" @click="emit('locate',step)"><AimOutlined/></button>
          <button v-if="step.expandable" class="aw-toggle" :aria-expanded="expanded.has(step.key)" :aria-label="t(expanded.has(step.key)?'wf.report.hide':'wf.report.show')+' '+title(step)" @click="emit('toggle',step.key)"><RightOutlined class="aw-i"/></button>
          <div class="aw-desc">
            <template v-if="step.node.state==='skipped'">{{ [step.node.skipReason === "aborted" ? t("wf.report.stoppedSkip") : label(step.node.skipReason) || t("wf.report.notRun"), label(step.node.failureKind),step.node.error].filter(Boolean).join(" · ") }}</template>
            <template v-else-if="step.node.kind==='request' && step.rows.length">
              <template v-for="row in step.rows.slice(0,1)" :key="row.caseId">
                <template v-if="row.evidence?.request">
                  <b class="aw-method" :class="{'aw-get':row.evidence.request.method==='GET'}">{{ row.evidence.request.method || row.evidence.request.protocol }}</b>
                  <span class="aw-mono">{{ path(row.evidence.request.url.text) }}</span>
                  <span v-if="step.rows.length===1 && row.evidence.response" class="aw-code" :class="{'aw-http-error':row.evidence.response.status>=400}">{{ row.evidence.response.status }}</span>
                </template>
                <template v-if="step.rows.length===1">
                  <template v-for="item in row.evidence?.extractions?.filter(e=>e.published)" :key="item.id.text">
                    <i/>{{ t("wf.report.extract") }} <span class="aw-var">{{ item.name.text }}<template v-if="!item.sensitive && brief(item.value?.text)"> = {{ item.value?.text }}</template></span>
                  </template>
                  <template v-if="step.references.length">
                    <i/>{{ t("wf.report.reference") }}<span v-for="name in step.references" :key="name" class="aw-var">{{ name }}</span>
                  </template>
                  <span v-if="row.row!==undefined">{{ t('run.row') }} {{ row.row+1 }}</span>
                  <span v-if="evidenceNotice(row)">{{ evidenceNotice(row) }}</span>
                </template>
                <i v-if="step.rows.length>1 && row.evidence?.request"/>
                <span v-if="step.rows.length>1 || step.node.label && !(row.evidence?.extractions?.length || step.references.length)">{{ row.apiName }} · {{ row.caseName }}</span>
                <button v-if="step.rows.length === 1 && canView(row)" class="aw-link aw-case" data-testid="wf-view-case" @click="emit('locate',step,row)">{{ t('wf.report.viewCase') }}</button>
              </template>
            </template>
            <template v-else-if="step.node.kind==='condition' && step.node.facts?.matched!==undefined">
              {{ t(step.node.facts.matched ? "wf.report.matched" : "wf.report.unmatched") }}
              <template v-if="step.next"><ArrowRightOutlined/>{{ step.next.label || kind(step.next) }}</template>
            </template>
            <template v-else-if="step.node.facts?.left!==undefined">
              <span class="aw-mono">{{ step.node.facts.field || step.node.facts.left }}</span>
              {{ t("wf.report."+step.node.facts.op) }} <span class="aw-var">{{ step.node.facts.right }}</span>
            </template>
            <template v-else-if="step.node.facts?.assignments">
              <span v-for="item in step.node.facts.assignments" :key="item.name" class="aw-var">{{ item.name }} = {{ item.value }}</span>
            </template>
            <template v-else-if="step.node.facts?.delayMs!==undefined">{{ t("wf.report.delay") }} {{ step.node.facts.delayMs }} ms</template>
            <template v-else-if="step.children.length">{{ [...new Set(step.children.map(child=>child.flow.workflowName))].slice(0,3).join(" · ") }} <span v-if="step.children.length>1 && ['loop','parallel'].includes(step.node.kind)">{{ t(step.node.kind==="loop"?"wf.report.loopCount":"wf.report.branchCount",{n:step.node.childInvocations?.length}) }}</span></template>
            <template v-else-if="step.node.state!=='failed' && step.node.state!=='noop'">{{ t('wf.nodeState.'+step.node.state) }}</template>
            <span v-if="step.node.state==='failed' && !(step.blocking && step.attempts>1 && terminalRow(step))" class="wf-result-error" :class="{'aw-badtext':state(step.node)==='failed'}">
              <template v-if="step.rows.length && !terminalRow(step) && state(step.node)==='failed'">{{ t("wf.report.nonRequest") }} · </template>
              {{ failureReason(step,t) }}
            </span>
          </div>
        </div>
        <template v-if="expanded.has(step.key)">
          <div v-if="step.node.facts?.left!==undefined" class="aw-details aw-row">
            <span class="aw-mono">{{ step.node.facts.left }}</span> {{ t('wf.report.'+step.node.facts.op) }} <span class="aw-var">{{ step.node.facts.right }}</span>
            <span>{{ step.node.kind==="condition" ? t(step.node.facts.matched?"wf.report.matched":"wf.report.unmatched") : label(step.node.facts.matched?"passed":"failed") }}</span>
          </div>
          <div v-if="step.rows.length || step.attempts>1" class="aw-attempts">
            <div v-if="step.rows.length>1 || step.attempts>1" class="aw-attempt aw-head">
              <span>{{ t("wf.report.attempts") }}</span><span>{{ t("wf.report.httpCode") }}</span><span>{{ t("wf.report.outcome") }}</span><span>{{ t("wf.report.requestDuration") }}</span><span/>
            </div>
            <template v-for="group in attempts(step)" :key="group.n">
              <div v-if="!group.rows.length" class="aw-attempt" data-testid="wf-attempt" :data-ai-attempt="group.n">
                <b>{{ t("wf.report.attempt",{n:group.n}) }}</b><span>{{ label(group.attempt?.state) }}</span><span>{{ group.attempt?.error?.message }}</span>
              </div>
              <template v-for="(row,i) in group.rows" :key="i">
                <div v-if="step.rows.length>1 || step.attempts>1" class="aw-attempt" data-testid="wf-attempt" :data-ai-attempt="group.n" :data-ai-ordinal="i">
                  <b>{{ step.attempts>1 ? t("wf.report.attempt",{n:group.n}) : row.caseName }}<template v-if="group.n>1"> · {{ t('wf.report.retry') }}</template>
                    <template v-if="row.row!==undefined"> · {{ t('run.row') }} {{ row.row+1 }}</template></b>
                  <span><small>HTTP </small>{{ row.evidence?.response?.status ?? '—' }}</span>
                  <span :class="{'aw-badtext':!row.passed&&!row.skipped}">{{ label(row.skipped?'skipped':row.passed?'passed':'failed') }}
                    <span v-if="step.attempts<=1 || row.failureKind && row.failureKind!=='assertion'">{{ reason(row) }}</span>
                  </span>
                  <span>{{ Math.round(row.evidence?.timings?.requestMs ?? row.durationMs) }} ms</span>
                  <span><button v-if="hasEvidence(row)" class="aw-link" :aria-expanded="showProof(step,group.n,i)" @click="emit('toggle',detailKey(step,group.n,i))">{{ t(showProof(step,group.n,i)?'wf.report.hideEvidence':'wf.report.evidence') }}</button>
                    <template v-else>{{ evidenceNotice(row) }}</template>
                    <button v-if="step.rows.length > 1 && canView(row)" class="aw-link aw-case" data-testid="wf-view-case"
                      @click="emit('locate',step,row)">{{ t('wf.report.viewCase') }}</button>

                  </span>
                </div>
                <template v-if="hasEvidence(row) && showProof(step,group.n,i)">
                <div v-if="step.node.facts?.references?.length" class="aw-refs">{{ t('wf.report.reference') }} <span v-for="name in step.node.facts.references" :key="name" class="aw-var">{{ name }}</span></div>
                <CaseEvidencePanel :workflow-row="row" :api-name="row.apiName" :case-name="row.caseName" :evidence="row.evidence"
                  :inspect="inspect" :rerun="rerun" :disabled="disabled" @locate="emit('target',$event)"/>
                </template>
              </template>
              <div v-if="group.delay!==undefined" class="aw-wait"><RedoOutlined/>{{ t("wf.report.wait",{ms:group.delay}) }}</div>
            </template>
          </div>
          <p v-if="step.node.recoveredError">{{ t("wf.control.recovered") }} · {{ step.node.recoveredError.message }}</p>
          <p v-for="(e,i) in step.node.secondaryErrors" :key="i">{{ t("wf.control.secondary") }} · {{ e.message }}</p>
          <template v-for="branch in step.node.branches" :key="branch.invocationId">
            <p v-if="!step.children.some(c=>c.flow.invocationId===branch.invocationId)">{{ t("wf.report.branch",{n:branch.branchId}) }} · {{ label(branch.state) }} {{ role(step,branch) }}</p>
          </template>
          <section v-for="(child,i) in step.children" :key="i" :data-testid="'wf-invocation-'+child.flow.invocationId" class="aw-child">
            <b>{{ childrenTitle(step, child) }}</b>
            <span v-if="child.flow.reportingMode || mode" class="aw-sr">{{ label(child.flow.reportingMode ?? mode) }}</span>
            <WfReportSteps :steps="child.steps" :mode="child.flow.reportingMode ?? mode" :expanded="expanded" :can-locate="canLocate" :inspect="inspect" :rerun="rerun" :disabled="disabled"
              @locate="(item,row)=>emit('locate',item,row)" @toggle="emit('toggle',$event)" @target="emit('target',$event)" />
          </section>
        </template>
      </div>
    </li>
  </ol>
</template>
