<script setup lang="ts">
import { contractFailure, inconclusive } from "../contractAssertionText.js";
import ExecutionConsole from "./ExecutionConsole.vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { DebugResult, EvidenceIdentity, SafeExecutionEvidence } from "@apitern/core";
import type { EvidenceTarget } from "../../../shared/testing.js";
import { addressPreview, evidenceMilliseconds, extractionPreview, headerPreview, selectorPreview } from "./evidencePresentation.js";

const props = defineProps<{
  evidence?: SafeExecutionEvidence;
  mode?: DebugResult["mode"];
  workflowRow?: { row?: number };
  apiName?: string;
  caseName?: string;
  disabled?: boolean;
  inspect?: (identity: EvidenceIdentity) => Promise<EvidenceTarget>;
  rerunIssue?: string;
  rerunScope?: string;
  rerunRow?: number | null;
  rerun?: (identity: EvidenceIdentity, previewDigest?:string) => Promise<unknown>;
}>();
const emit = defineEmits<{ (event: "locate", identity: EvidenceIdentity): void }>();
const { t, te, locale } = useI18n();
function label(code: string, group = 'executionLabels') { const key = `${group}.${code}`; return te(key) ? t(key) : code; }
function selector(text: string) { return selectorPreview(text, label, t("caseEvidence.unavailable")); }
const zh = computed(() => locale.value.startsWith("zh"));
const extractions = computed(() => props.evidence?.extractions?.map(row => ({
  ...row, summary: extractionPreview(row.code, row.message, zh.value),
})));
const requestOnly = computed(() => props.mode === "request" || props.mode === "free");
const identity = computed(() => props.evidence?.identity);
const apiLabel = computed(() => props.apiName || identity.value?.locator?.apiId);
const caseLabel = computed(() => props.caseName || identity.value?.locator?.caseId);
const canInspect = computed(() => !!props.inspect && !!identity.value && !requestOnly.value);
const target = ref<EvidenceTarget | null>(null);
const error = ref("");
const replayIssue = computed(() => {
  if (props.rerunIssue) return props.rerunIssue;
  if (!props.rerunScope || !target.value?.available || (!target.value.changed && target.value.definitionRevision)) return;
  return zh.value ? "无法核对原版本，请重新运行套件" : "Cannot confirm the original revision. Run the suite again.";
});
const busy = ref(false);
let epoch = 0;
watch(() => [props.evidence, props.inspect, canInspect.value] as const, async () => {
  const token = ++epoch;
  target.value = null;
  error.value = "";
  busy.value = false;
  if (!props.evidence || !props.inspect || !canInspect.value) return;
  try {
    const value = await props.inspect(props.evidence.identity);
    if (token === epoch) target.value = value;
  } catch (failure) {
    if (token === epoch) error.value = failure instanceof Error ? failure.message : String(failure);
  }
}, { immediate: true });
async function rerunTarget() {
  if (!props.evidence || !props.rerun || replayIssue.value || !canInspect.value || !target.value?.available || busy.value || props.disabled) return;
  const token = epoch;
  const reviewedIdentity=props.evidence.identity;
  busy.value = true;
  error.value = "";
  try {
    const i=reviewedIdentity;
    const reviewed=target.value;
    const row=props.rerunRow !== undefined ? props.rerunRow ?? undefined : i.workflowId ? i.suiteRow : i.suiteRow ?? i.rowIndex;
    if((i.suiteRunId || i.entryId) && !window.confirm([rerunLabel.value, props.rerunScope, row===undefined?t("quality.entire"):t("quality.oneRow",{n:row+1}),t("quality.dependencies"), reviewed.changed ? t("caseEvidence.changed"):"", reviewed.dataChanged?t("caseEvidence.dataChanged"):""].filter(Boolean).join("\n")))return;
    if(token!==epoch || reviewed!==target.value)return;
    if(reviewed.previewDigest)await props.rerun(i,reviewed.previewDigest);
    else await props.rerun(i);
  }
  catch (failure) {
    if(token!==epoch)return;
    if(String(failure).includes("evidence-preview-changed")){
      target.value=null;
      error.value=t("caseEvidence.previewChanged");
      const fresh=await props.inspect?.(reviewedIdentity).catch(()=>null);
      if(token===epoch)target.value=fresh??null;
    }else error.value=failure instanceof Error?failure.message:String(failure);
  }
  finally { if (token === epoch) busy.value = false; }
}
const rerunLabel = computed(() => {
  if (identity.value?.workflowId) return t("caseEvidence.rerunWorkflow");
  if (props.rerunRow !== null && (identity.value?.rowIndex !== undefined || identity.value?.suiteRow !== undefined)) return t("caseEvidence.rerunCase");
  return zh.value ? "重跑用例" : "Rerun case";
});
async function copy() { if (!props.evidence) return; try { await navigator.clipboard.writeText(JSON.stringify(props.evidence, null, 2)); } catch { error.value = t('caseEvidence.copyFailed'); } }
const fingerprint = computed(() => {
  const revision = props.evidence?.identity?.definitionRevision ?? "";
  return revision ? `${revision.slice(0, 12)}${revision.length > 12 ? '…' : ''}` : '—';
});
const methodTone = computed(() => `is-${(props.evidence?.request?.method ?? '').toLowerCase()}`);
const address = computed(() => addressPreview(props.evidence?.request?.url?.text ?? ""));
const payloads = computed(() => {
  const { request, response } = props.evidence ?? {};
  // Earlier reports can contain only a method or a status, without payload previews.
  const missing = { text: "", truncated: false, omitted: true };
  return [
    ...(request ? [{ kind: "request", headers: headerPreview(request.headers ?? missing), body: request.body ?? missing }] : []),
    ...(response ? [{ kind: "response", headers: headerPreview(response.headers ?? missing), body: response.body ?? missing }] : []),
  ];
});
const timingParts = computed(() => {
  const timings = props.evidence?.timings;
  if (!timings) return [];
  const duration = (ms: number) => evidenceMilliseconds(ms, locale.value);
  const text = t('caseEvidence.timings', { request: duration(timings.requestMs), script: duration(timings.scriptMs), iteration: duration(timings.iterationMs) });
  const parts = text.split('·').map(part => part.trim()).filter(Boolean);
  return parts.length === 3 ? parts : [text];
});
const workflowSummary = computed(() => props.workflowRow && props.evidence?.request?.headers?.omitted &&
  props.evidence.request.body?.omitted && !props.evidence.truncated && !props.evidence.request.body.text);
const rawJson = computed(() => JSON.stringify(props.evidence ?? null, null, 2));
</script>
<template>
  <section class="evidence" data-testid="case-evidence">
    <p v-if="!evidence || (evidence.state === 'not-collected' && !evidence.consoleStatus)" class="notice">{{ t(evidence ? 'caseEvidence.notCollected' : 'caseEvidence.legacyNotCollected') }}</p>
    <template v-if="evidence">
      <dl class="identity-grid">
        <div v-if="apiLabel"><dt>{{ t('run.api') }}</dt><dd>{{ apiLabel }}</dd></div>
        <div v-if="!requestOnly && caseLabel"><dt>{{ t('run.case') }}</dt><dd>{{ caseLabel }}</dd></div>
        <div v-if="!requestOnly && evidence.identity?.locator?.scope"><dt>{{ t('caseEvidence.scope') }}</dt><dd>{{ label(evidence.identity.locator.scope, 'reportPresentation.scopes') }}</dd></div>
        <div v-if="!workflowRow && evidence.identity?.entryId"><dt>{{ t('caseEvidence.entry') }}</dt><dd>{{ evidence.identity?.entryId }}</dd></div>
        <div v-if="evidence.identity?.suiteRow !== undefined" data-testid="evidence-suite-row"><dt>{{ t('caseEvidence.suiteRow') }}</dt><dd>{{ evidence.identity.suiteRow + 1 }}</dd></div>
        <div v-if="!requestOnly && (workflowRow ? workflowRow.row !== undefined : evidence.identity?.rowIndex !== undefined)" data-testid="evidence-row"><dt>{{ t('run.row') }}</dt><dd>{{ (workflowRow?.row ?? evidence.identity?.rowIndex!) + 1 }}</dd></div>
        <div v-if="!workflowRow && evidence.identity?.nodeId"><dt>{{ t('caseEvidence.node') }}</dt><dd>{{ evidence.identity?.nodeId }}</dd></div>
      </dl>
      <div v-if="timingParts.length" class="fact-line">
        <span v-for="(part, index) in timingParts" :key="index" class="stat-chip">{{ part }}</span>
      </div>
      <p v-if="target?.available && target.reason==='unverified'" class="notice">{{ t("quality.unverified") }}</p>
      <p v-if="target?.dataChanged" class="notice warn">{{ t("caseEvidence.dataChanged") }}</p>
      <p v-if="replayIssue" class="notice warn" data-testid="suite-replay-issue">{{ replayIssue }}</p>
      <p v-else-if="target?.changed" class="notice warn" data-testid="evidence-revision-changed">{{ t('caseEvidence.changed') }}</p>
      <p v-if="target && !target.available" class="notice warn">{{ target.rowUnavailable ? t('caseEvidence.rowUnavailable') : target.reason && target.reason!=="unverified" ? target.reason : t('caseEvidence.unavailable') }}</p>
      <p v-if="evidence.state === 'omitted' || evidence.truncated" class="notice warn">{{ t('caseEvidence.truncated') }}</p>

      <details v-if="!mode && (evidence.consoleStatus || evidence.console?.length)" class="row-console" data-testid="evidence-console">
        <summary>{{ t('debugLoop.console') }} · {{ evidence.console?.length ?? 0 }}</summary>
        <ExecutionConsole :entries="evidence.console" :status="evidence.consoleStatus" :omitted="evidence.consoleOmitted" />
      </details>
      <section v-if="evidence.assertions?.length" class="timeline-item">
        <h4 class="block-title">{{ t('response.assertions') }}</h4>
        <article v-for="(assertion,index) in evidence.assertions" :key="index" class="proof-card" data-testid="assertion-evidence">
          <header>
            <strong class="verdict" :class="assertion.pass ? 'is-pass' : 'is-fail'">{{ !assertion.pass && inconclusive(assertion.code.text) ? (locale === 'zh-CN' ? '无法判断' : 'Inconclusive') : t(assertion.pass ? 'response.passed' : 'response.failed') }}</strong>
            <span v-if="!workflowRow" class="mono fact-id">{{ assertion.id.text }}</span>
            <span v-if="workflowRow">{{ te("wf.report."+assertion.op.text) ? t("wf.report."+assertion.op.text) : assertion.op.text }}</span>
            <code v-else class="mono">{{ assertion.op.text }} · {{ assertion.code.text }}</code>
          </header>
          <p v-if="!workflowRow || !assertion.pass && !assertion.actual" class="business-text">{{ contractFailure(assertion.code.text, assertion.message.text, locale) }}</p>
          <dl class="proof-fields">
            <div><dt>{{ t('caseEvidence.selector') }}</dt><dd>{{ selector(assertion.selector.text) }}</dd></div>
            <div v-if="assertion.differencePath"><dt>{{ t('caseEvidence.differencePath') }}</dt><dd>{{ assertion.differencePath.text }}</dd></div>
            <div v-if="assertion.schemaPath"><dt>{{ t('caseEvidence.schemaPath') }}</dt><dd>{{ assertion.schemaPath.text }}</dd></div>
          </dl>
          <div class="value-pair">
            <div><h5>{{ t('caseEvidence.actual') }}</h5><pre class="mono">{{ assertion.actual?.text ?? t('caseEvidence.unavailable') }}</pre></div>
            <div><h5>{{ t('caseEvidence.expected') }}</h5><pre class="mono">{{ assertion.expected?.text ?? t('caseEvidence.unavailable') }}</pre></div>
          </div>
        </article>
      </section>

      <section v-if="evidence.extractions?.length" class="timeline-item">
        <h4 class="block-title">{{ t('caseEvidence.extraction') }}</h4>
        <article v-for="(extraction,index) in extractions" :key="index" class="proof-card" data-testid="extraction-evidence">
          <header>
            <strong>{{ extraction.name.text }}</strong>
            <span class="verdict" :class="extraction.status === 'failed' ? 'is-fail' : 'is-idle'">{{ workflowRow && te("wf.report."+extraction.status) ? t("wf.report."+extraction.status) : label(extraction.status) }}</span>
            <span class="verdict is-idle">{{ t(extraction.published ? 'caseEvidence.published' : 'caseEvidence.unpublished') }}</span>
          </header>
          <template v-if="!workflowRow || extraction.status==='failed'">
            <p class="business-text">{{ extraction.summary ?? extraction.message.text }}</p>
            <details v-if="extraction.summary && extraction.message.text" class="raw-data">
              <summary>{{ zh ? '原始诊断' : 'Original diagnostic' }}</summary>
              <span v-if="workflowRow" class="mono">{{ extraction.code.text }}</span>
              <p class="business-text">{{ extraction.message.text }}</p>
            </details>
          </template>
          <dl class="proof-fields">
            <div><dt>{{ t('caseEvidence.selector') }}</dt><dd>{{ selector(extraction.selector.text) }}</dd></div>
            <div v-if="!workflowRow"><dt>{{ t('reportPresentation.diagnosticCode') }}</dt><dd>{{ extraction.code.text }}</dd></div>
          </dl>
          <h5>{{ t('reportPresentation.extractedValue') }}</h5>
          <pre class="mono">{{ extraction.value?.text ?? t('caseEvidence.unavailable') }}</pre>
        </article>
      </section>

      <p v-if="workflowSummary" class="omitted">{{ t("wf.report.summaryOnly") }}</p>
      <section v-for="payload in payloads" :key="payload.kind" class="timeline-item">
        <h4 class="block-title">{{ t(payload.kind === 'request' ? 'caseEvidence.request' : 'caseEvidence.response') }}</h4>
        <template v-if="payload.kind === 'request' && evidence.request">
          <div class="fact-line">
            <span v-if="evidence.request.method" class="method-badge" :class="methodTone">{{ evidence.request.method }}</span>
            <span v-if="evidence.request.protocol" class="mono">{{ evidence.request.protocol.toUpperCase() }}</span>
            <span class="mono url">{{ address.url }}</span>
          </div>
          <template v-if="address.query?.length || address.unavailable">
            <h5>{{ t('design.parameter.query') }}</h5>
            <dl class="pairs">
              <template v-for="(item, i) in address.query" :key="i">
                <dt>{{ item.key }}<span v-if="item.enabled === false"> · {{ zh ? '已禁用' : 'Disabled' }}</span></dt><dd>{{ item.value }}</dd>
              </template>
            </dl>
            <p v-if="address.unavailable" class="omitted">{{ t('caseEvidence.unavailable') }}</p>
          </template>
        </template>
        <div v-else-if="evidence.response" class="fact-line">
          <span class="status-badge">{{ t('response.status') }} {{ evidence.response.status }}</span>
        </div>
        <template v-if="!workflowSummary && (payload.headers.rows.length || payload.headers.text || payload.headers.unavailable)">
          <h5>{{ t(payload.kind === 'request' ? 'editor.headers' : 'response.headers') }}</h5>
          <dl v-if="payload.headers.rows.length" class="pairs">
            <template v-for="([name, value], i) in payload.headers.rows" :key="i"><dt>{{ name }}</dt><dd>{{ value }}</dd></template>
          </dl>
          <p v-if="payload.headers.text" class="business-text">{{ payload.headers.text }}</p>
          <p v-if="payload.headers.unavailable" class="omitted">{{ t('caseEvidence.unavailable') }}</p>
        </template>
        <template v-if="payload.body.text && !(payload.body.omitted && payload.body.text === 'unavailable')">
          <h5>{{ t(payload.kind === 'request' ? 'editor.body' : 'response.body') }}</h5>
          <pre class="mono">{{ payload.body.text }}</pre>
        </template>
        <p v-if="!workflowSummary && payload.body.omitted" class="omitted" :data-testid="payload.kind + '-body-omitted'">{{ t('caseEvidence.unavailable') }}</p>
      </section>
      <p v-if="!evidence.response && !(evidence.state === 'not-collected' && evidence.consoleStatus)" class="notice">{{ t('caseEvidence.responseUnavailable') }}</p>
      <p v-if="!mode && !evidence.consoleStatus && !evidence.console?.length" class="scripts-note">{{ t('caseEvidence.scripts') }} · {{ t(evidence.scriptDiagnostics === 'not-collected' ? 'caseEvidence.scriptNotCollected' : 'caseEvidence.scriptAssertionsOnly') }}</p>

      <div v-if="canInspect" class="evidence-actions">
        <button type="button" :disabled="disabled || busy || (!target?.available && !target?.rowUnavailable)" data-testid="evidence-locate" @click="emit('locate', evidence.identity)">{{ t('caseEvidence.locate') }}</button>
        <button v-if="props.rerun || rerunIssue" type="button" :title="replayIssue" :disabled="disabled || busy || !!replayIssue || !target?.available" data-testid="evidence-rerun" @click="rerunTarget">{{ rerunLabel }}</button>
      </div>

      <details class="raw-data">
        <summary>{{ t('responseWorkbench.rawData') }}</summary>
        <details v-if="evidence.identity?.definitionRevision" class="fingerprint" data-testid="evidence-fingerprint">
          <summary>{{ t('reportPresentation.fingerprint') }} · {{ fingerprint }}</summary>
          <p class="mono revision">{{ evidence.identity?.definitionRevision }}</p>
        </details>
        <pre class="mono">{{ rawJson }}</pre>
      </details>
    </template>
    <button v-if="evidence && (!workflowRow || evidence.state === 'collected' || evidence.console?.length)" type="button" data-testid="evidence-copy" @click="copy">{{ t('caseEvidence.copy') }}</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.evidence { padding: 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: auto; max-height: 70vh; font-size: 12px; color: var(--text); background: var(--bg); }
.row-console { margin: 6px 0; border-block: 1px solid var(--divider); }
.row-console summary { padding: 9px 0; color: var(--text); font-weight: 600; cursor: pointer; }
dl,p,h4,h5 { margin: 0; }
.mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.identity-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); gap: 10px 16px; padding-bottom: 12px; }
.identity-grid:empty { display: none; }
dt { color: var(--text-muted); font-size: 11px; font-weight: 600; } dd { margin: 4px 0 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.timeline-item { position: relative; padding: 10px 0 10px 14px; border-top: 1px solid var(--divider); }
.timeline-item::before { content: ""; position: absolute; left: 0; top: 14px; width: 6px; height: 6px; border-radius: var(--radius-full); background: var(--accent-border); }
.block-title { font-size: 11px; font-weight: 600; color: var(--text-muted); margin-bottom: 8px; }
.fact-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-bottom: 8px; }
.url { overflow-wrap: anywhere; }
.method-badge, .status-badge, .stat-chip, .verdict { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: var(--radius-full); font-size: 11px; font-weight: 600; white-space: nowrap; }
.method-badge { background: var(--subtle); color: var(--text-secondary); border: 1px solid var(--border); font-family: var(--font-mono); }
.method-badge.is-get { color: var(--workbench-method-get); background: var(--workbench-method-surface); border-color: transparent; }
.method-badge.is-post { color: var(--workbench-method-post); }
.method-badge.is-put { color: var(--workbench-method-put); }
.method-badge.is-patch { color: var(--workbench-method-patch); }
.method-badge.is-delete { color: var(--workbench-method-delete); }
.status-badge { background: var(--accent-weak); color: var(--accent); }
.stat-chip { background: var(--subtle); color: var(--text-secondary); border: 1px solid var(--border); font-weight: 500; }
.verdict.is-pass { color: var(--pass); background: var(--pass-weak); }
.verdict.is-fail { color: var(--fail); background: var(--fail-weak); }
.verdict.is-idle { color: var(--text-muted); background: var(--subtle); }
.pairs { display: grid; grid-template-columns: minmax(70px, 28%) minmax(0, 1fr); gap: 4px 8px; max-height: 180px; overflow: auto; }
.pairs dt { overflow-wrap: anywhere; }
.pairs dd { margin: 0; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow: auto; padding: 8px 10px; background: var(--workbench-code); border: 1px solid var(--border); border-radius: var(--radius-sm); font-size: 12px; margin: 0; }
.omitted { margin-top: 6px; color: var(--text-muted); }
.proof-card { border: 1px solid var(--border); border-radius: var(--radius-md); padding: 10px 12px; margin: 0 0 8px; background: var(--bg); }
.proof-card header { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; margin-bottom: 6px; overflow-wrap: anywhere; }
.proof-card header code { color: var(--text-muted); }
.fact-id { color: var(--text-secondary); }
.business-text { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-secondary); }
.proof-fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,160px),1fr)); gap: 8px 16px; margin: 8px 0; }
.proof-fields > div { min-width: 0; }
.value-pair { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); gap: 10px; }
.value-pair > div { min-width: 0; }
h5 { font-size: 11px; font-weight: 600; color: var(--text-muted); margin: 6px 0 3px; }
.scripts-note { color: var(--text-muted); margin-top: 8px; }
.notice { color: var(--text-secondary); margin: 6px 0; overflow-wrap: anywhere; }
.notice.warn { color: var(--warn); }
details { margin: 8px 0; border: 1px solid var(--border); border-radius: var(--radius-sm); }
summary { padding: 7px 10px; cursor: pointer; background: var(--subtle); font-weight: 600; font-size: 12px; }
details > p, details > pre { margin: 8px 10px; }
.revision { overflow-wrap: anywhere; }
.raw-data > pre { margin: 0; border: 0; border-top: 1px solid var(--border); border-radius: 0; max-height: 320px; }
.evidence-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.evidence button { margin: 0; padding: 5px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); color: var(--text); font: inherit; cursor: pointer; transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
.evidence button:hover:not(:disabled) { background: var(--hover); border-color: var(--accent); }
.evidence button:disabled { opacity: .5; cursor: not-allowed; }
.evidence > button { margin: 8px 8px 0 0; }
[role="alert"] { color: var(--fail); }
</style>
