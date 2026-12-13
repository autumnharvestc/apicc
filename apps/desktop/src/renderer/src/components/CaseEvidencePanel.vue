<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { EvidenceIdentity, SafeExecutionEvidence } from "@apicc/core";
import type { EvidenceTarget } from "../../../shared/testing.js";
const props = defineProps<{ evidence?: SafeExecutionEvidence; disabled?: boolean; inspect?: (identity: EvidenceIdentity) => Promise<EvidenceTarget>; rerun?: (identity: EvidenceIdentity) => Promise<unknown> }>();
const emit = defineEmits<{ (event: "locate", identity: EvidenceIdentity): void }>();
const { t, te } = useI18n();
function label(code: string, group = 'executionLabels') { const key = `${group}.${code}`; return te(key) ? t(key) : code; }
const target = ref<EvidenceTarget | null>(null); const error = ref(""); const busy = ref(false); let epoch = 0;
watch(() => [props.evidence, props.inspect] as const, async () => { const token = ++epoch; target.value = null; error.value = ""; if (!props.evidence || !props.inspect) return;
  try { const value = await props.inspect(props.evidence.identity); if (token === epoch) target.value = value; } catch (failure) { if (token === epoch) error.value = failure instanceof Error ? failure.message : String(failure); }
}, { immediate: true });
async function rerun() { if (!props.evidence || !props.rerun || !target.value?.available) return; busy.value = true; try { await props.rerun(props.evidence.identity); } catch (failure) { error.value = failure instanceof Error ? failure.message : String(failure); } finally { busy.value = false; } }
async function copy() { try { await navigator.clipboard.writeText(JSON.stringify(props.evidence ?? { state: "not-collected", reason: "旧记录未采集" }, null, 2)); } catch { error.value = t('caseEvidence.copyFailed'); } }
const fingerprint = computed(() => {
  const revision = props.evidence?.identity.definitionRevision ?? "";
  return revision ? `${revision.slice(0, 12)}${revision.length > 12 ? '…' : ''}` : '—';
});
const methodTone = computed(() => `is-${(props.evidence?.request?.method ?? '').toLowerCase()}`);
const timingParts = computed(() => {
  const timings = props.evidence?.timings;
  if (!timings) return [];
  const text = t('caseEvidence.timings', { request: timings.requestMs, script: timings.scriptMs, iteration: timings.iterationMs });
  const parts = text.split('·').map(part => part.trim()).filter(Boolean);
  return parts.length === 3 ? parts : [text];
});
const rawJson = computed(() => JSON.stringify(props.evidence ?? null, null, 2));
</script>
<template>
  <section class="evidence" data-testid="case-evidence">
    <p v-if="!evidence || evidence.state === 'not-collected'" class="notice">{{ t(evidence ? 'caseEvidence.notCollected' : 'caseEvidence.legacyNotCollected') }}</p>
    <template v-if="evidence">
      <dl class="identity-grid">
        <div><dt>{{ t('run.api') }}</dt><dd>{{ evidence.identity.locator?.apiId ?? '—' }}</dd></div>
        <div><dt>{{ t('run.case') }}</dt><dd>{{ evidence.identity.locator?.caseId ?? '—' }}</dd></div>
        <div><dt>{{ t('caseEvidence.scope') }}</dt><dd>{{ evidence.identity.locator?.scope ? label(evidence.identity.locator.scope, 'reportPresentation.scopes') : '—' }}</dd></div>
        <div><dt>{{ t('caseEvidence.entry') }}</dt><dd>{{ evidence.identity.entryId ?? '—' }}</dd></div>
        <div data-testid="evidence-row"><dt>{{ t('run.row') }}</dt><dd>{{ evidence.identity.rowIndex === undefined ? '—' : evidence.identity.rowIndex + 1 }}</dd></div>
        <div><dt>{{ t('caseEvidence.node') }}</dt><dd>{{ evidence.identity.nodeId ?? '—' }}</dd></div>
      </dl>
      <details class="fingerprint" data-testid="evidence-fingerprint"><summary>{{ t('reportPresentation.fingerprint') }} · {{ fingerprint }}</summary><p class="mono revision">{{ evidence.identity.definitionRevision || '—' }}</p></details>
      <p v-if="target?.changed" class="notice warn" data-testid="evidence-revision-changed">{{ t('caseEvidence.changed') }}</p>
      <p v-if="target && !target.available" class="notice warn">{{ target.reason }}</p>
      <p v-if="evidence.state === 'omitted' || evidence.truncated" class="notice warn">{{ t('caseEvidence.truncated') }}</p>

      <section v-if="evidence.request" class="timeline-item">
        <h4 class="block-title">{{ t('caseEvidence.request') }}</h4>
        <div class="fact-line">
          <span class="method-badge" :class="methodTone">{{ evidence.request.method ?? '—' }}</span>
          <span class="mono">{{ evidence.request.protocol }}</span>
          <span class="mono url">{{ evidence.request.url.text }}</span>
        </div>
        <div v-if="evidence.request.headers.text" class="code-block">
          <div class="code-head">{{ t('response.headers') }}</div>
          <pre class="mono">{{ evidence.request.headers.text }}</pre>
        </div>
        <div v-if="evidence.request.body.text" class="code-block">
          <div class="code-head">{{ t('response.body') }}</div>
          <pre class="mono">{{ evidence.request.body.text }}</pre>
        </div>
        <p v-if="evidence.request.body.omitted" class="omitted" data-testid="request-body-omitted">{{ t('caseEvidence.unavailable') }}</p>
      </section>

      <section v-if="evidence.response" class="timeline-item">
        <h4 class="block-title">{{ t('caseEvidence.response') }}</h4>
        <div class="fact-line">
          <span class="status-badge">{{ evidence.response.status }}</span>
        </div>
        <div v-if="evidence.response.headers.text" class="code-block">
          <div class="code-head">{{ t('response.headers') }}</div>
          <pre class="mono">{{ evidence.response.headers.text }}</pre>
        </div>
        <div v-if="evidence.response.body.text" class="code-block">
          <div class="code-head">{{ t('response.body') }}</div>
          <pre class="mono">{{ evidence.response.body.text }}</pre>
        </div>
        <p v-if="evidence.response.body.omitted" class="omitted">{{ t('caseEvidence.unavailable') }}</p>
      </section>
      <p v-else class="notice">{{ t('caseEvidence.responseUnavailable') }}</p>

      <section v-if="evidence.assertions?.length" class="timeline-item">
        <h4 class="block-title">{{ t('response.assertions') }}</h4>
        <article v-for="(assertion,index) in evidence.assertions" :key="index" class="proof-card" data-testid="assertion-evidence">
          <header>
            <strong class="verdict" :class="assertion.pass ? 'is-pass' : 'is-fail'">{{ t(assertion.pass ? 'response.passed' : 'response.failed') }}</strong>
            <span class="mono fact-id">{{ assertion.id.text }}</span>
            <code class="mono">{{ assertion.op.text }} · {{ assertion.code.text }}</code>
          </header>
          <p class="business-text">{{ assertion.message.text }}</p>
          <dl class="proof-fields">
            <div><dt>{{ t('caseEvidence.selector') }}</dt><dd>{{ assertion.selector.text }}</dd></div>
            <div><dt>{{ t('caseEvidence.differencePath') }}</dt><dd>{{ assertion.differencePath?.text ?? '—' }}</dd></div>
            <div><dt>{{ t('caseEvidence.schemaPath') }}</dt><dd>{{ assertion.schemaPath?.text ?? '—' }}</dd></div>
          </dl>
          <div class="value-pair">
            <div><h5>{{ t('caseEvidence.actual') }}</h5><pre class="mono">{{ assertion.actual?.text ?? t('caseEvidence.unavailable') }}</pre></div>
            <div><h5>{{ t('caseEvidence.expected') }}</h5><pre class="mono">{{ assertion.expected?.text ?? t('caseEvidence.unavailable') }}</pre></div>
          </div>
        </article>
      </section>

      <section v-if="evidence.extractions?.length" class="timeline-item">
        <h4 class="block-title">{{ t('caseEvidence.extraction') }}</h4>
        <article v-for="(extraction,index) in evidence.extractions" :key="index" class="proof-card" data-testid="extraction-evidence">
          <header>
            <strong>{{ extraction.name.text }}</strong>
            <span class="verdict" :class="extraction.status === 'failed' ? 'is-fail' : 'is-idle'">{{ label(extraction.status) }}</span>
            <span class="verdict is-idle">{{ t(extraction.published ? 'caseEvidence.published' : 'caseEvidence.unpublished') }}</span>
          </header>
          <p class="business-text">{{ extraction.message.text }}</p>
          <dl class="proof-fields">
            <div><dt>{{ t('caseEvidence.selector') }}</dt><dd>{{ extraction.selector.text }}</dd></div>
            <div><dt>{{ t('reportPresentation.diagnosticCode') }}</dt><dd>{{ extraction.code.text }}</dd></div>
          </dl>
          <h5>{{ t('reportPresentation.extractedValue') }}</h5>
          <pre class="mono">{{ extraction.value?.text ?? t('caseEvidence.unavailable') }}</pre>
        </article>
      </section>

      <section class="timeline-item">
        <h4 class="block-title">{{ t('run.duration') }}</h4>
        <div v-if="timingParts.length" class="fact-line">
          <span v-for="(part, index) in timingParts" :key="index" class="stat-chip">{{ part }}</span>
        </div>
        <p class="scripts-note">{{ t('caseEvidence.scripts') }}：{{ t(evidence.scriptDiagnostics === 'not-collected' ? 'caseEvidence.scriptNotCollected' : 'caseEvidence.scriptAssertionsOnly') }}</p>
      </section>

      <div class="evidence-actions">
        <button v-if="inspect" :disabled="disabled || busy || !target?.available" data-testid="evidence-locate" @click="emit('locate', evidence.identity)">{{ t('caseEvidence.locate') }}</button>
        <button v-if="rerun" :disabled="disabled || busy || !target?.available" data-testid="evidence-rerun" @click="rerun">{{ t(evidence.identity.workflowId ? 'caseEvidence.rerunWorkflow' : 'caseEvidence.rerunCase') }}</button>
      </div>

      <details class="raw-data">
        <summary>{{ t('onlineExecution.raw') }}</summary>
        <pre class="mono">{{ rawJson }}</pre>
      </details>
    </template>
    <button data-testid="evidence-copy" @click="copy">{{ t('caseEvidence.copy') }}</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.evidence { padding: 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: auto; max-height: 70vh; font-size: 12px; color: var(--text); background: var(--bg); }
dl,p,h4,h5 { margin: 0; }
.mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.identity-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); gap: 10px 16px; padding-bottom: 12px; }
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
.code-block { margin: 6px 0; }
.code-head { font-size: 11px; font-weight: 600; color: var(--text-muted); margin-bottom: 3px; }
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
