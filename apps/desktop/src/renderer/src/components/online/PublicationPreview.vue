<script setup lang="ts">
import { computed } from 'vue';
import type { CollaborationStore } from '../../stores/collaboration.js';
import { useI18n } from 'vue-i18n';
import CollaborationArtifact from './CollaborationArtifact.vue';
import { collaborationBytes as bytes, collaborationTime as time, collaborationDuration as duration } from './collaborationPresentation.js';

const props = defineProps<{ collaboration: CollaborationStore }>();
async function action(run: () => Promise<unknown>) { try { await run(); } catch { /* Store owns the finite presentation reason. */ } }
const { t, te, locale } = useI18n();
const producerError = computed(() => props.collaboration.error.match(/[A-Za-z][A-Za-z_-]+/g)?.find(code => te('collaboration.producerErrors.' + code + '.reason')));
const errorKey = computed(() => {
  const code = props.collaboration.error.match(/[A-Za-z][A-Za-z_-]+/g)?.find(value => te('collaboration.rejections.' + value));
  return 'collaboration.rejections.' + (code ?? 'unknown');
});
const selected = computed(() => props.collaboration.preview);
const upload = computed(() => { const id = selected.value?.candidateId; return () => props.collaboration.confirmUpload(id); });
const publish = computed(() => { const id = selected.value?.candidateId; return () => props.collaboration.confirmPublication(id); });
const artifact = computed(() => props.collaboration.preview?.stage === 'local' ? props.collaboration.preview.artifact : props.collaboration.preview?.stage === 'server' && 'artifact' in props.collaboration.preview.preview ? props.collaboration.preview.preview.artifact : null);
const source = computed(() => artifact.value?.source ?? (selected.value?.stage === 'server' && 'source' in selected.value.preview ? selected.value.preview.source : null));
const serverContentBytes = computed(() => selected.value?.stage === 'server' ? new TextEncoder().encode(JSON.stringify('artifact' in selected.value.preview ? selected.value.preview.artifact : selected.value.preview.plan)).length : 0);
function mockBody(values: readonly number[]) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(values)); }
  catch { return t('collaboration.monitor.binary') + ' · ' + bytes(values.length); }
}
</script>
<template>
  <section v-if="collaboration.error" role="alert" class="preview-alert">
    <template v-if="producerError"><p>{{ t('collaboration.producerErrors.' + producerError + '.reason') }}</p><p>{{ t('collaboration.producerErrors.' + producerError + '.nextStep') }}</p></template>
    <template v-else><p>{{ t(errorKey) }}</p><p v-if="!errorKey.endsWith('collaboration-key-unavailable') && !errorKey.includes('.grant_')">{{ t('collaboration.reselectHint') }}</p></template>
  </section>

  <section v-if="selected" class="publication-preview" data-testid="publication-preview">
    <div class="card-head">
      <h3>{{ artifact?.title ?? t('collaboration.mockPlan') }}</h3>
      <span class="pill pill-info">{{ selected.stage === 'local' ? t('collaboration.localExecution') : t('collaboration.serverLimits') }}</span>
    </div>

    <dl class="fact-grid">
      <div class="fact"><dt>{{ t('collaboration.target') }}</dt><dd class="mono">{{ collaboration.context?.serverId }} · {{ collaboration.context?.scope.workspaceId }} / {{ collaboration.context?.scope.projectId }}</dd></div>
      <div class="fact"><dt>{{ t('collaboration.account') }}</dt><dd class="mono">{{ collaboration.context?.ownerId }}</dd></div>
      <div class="fact"><dt>{{ t('collaboration.trust') }}</dt><dd>{{ t('collaboration.codes.' + (artifact?.source.trust ?? 'saved-contract')) }}</dd></div>
      <div class="fact"><dt>{{ t('collaboration.sourceRevision') }}</dt><dd class="mono">{{ source?.revision }}</dd></div>
      <div class="fact"><dt>{{ t('collaboration.previewExpires') }}</dt><dd class="num">{{ time(selected.stage === 'local' ? selected.expiresAt : selected.preview.expiresAt, locale) }}</dd></div>
    </dl>

    <details v-if="selected.stage === 'server'" class="raw-data">
      <summary>{{ t('collaboration.fingerprint') }}: {{ selected.preview.candidateDigest.slice(0,12) }}…</summary>
      <span class="mono digest">{{ selected.preview.candidateDigest }}</span>
    </details>

    <CollaborationArtifact v-if="artifact" :artifact="artifact" />

    <template v-else-if="selected.stage === 'server' && 'plan' in selected.preview">
      <h4>{{ t('collaboration.mockPlan') }}</h4>
      <p>{{ t('collaboration.monitor.notice') }}</p>
      <article v-for="route in selected.preview.plan.routes" :key="route.contractId">
        <h5><code>{{ route.method }} {{ route.pathTemplate }}</code> · {{ t('collaboration.rules') }} {{ route.rules.length }}</h5>
        <ol><li v-for="rule in route.rules" :key="rule.id">
          <span v-if="!rule.conditions.length">{{ t('collaboration.monitor.always') }}</span>
          <div v-for="(condition, i) in rule.conditions" :key="i">
            {{ t('collaboration.monitor.' + condition.source) }}
            <code>{{ 'pointer' in condition ? condition.pointer : condition.name }}</code>
            {{ t('collaboration.monitor.' + condition.op) }}
            <code v-if="'value' in condition">{{ condition.value }}</code>
          </div>
          <div>HTTP {{ rule.status }} · {{ rule.mediaType }} · {{ rule.delayMs }} ms</div>
          <div v-for="(value, name) in rule.headers" :key="name"><code>{{ name }}: {{ value }}</code></div>
          <pre v-if="rule.body.length" class="response-example">{{ mockBody(rule.body) }}</pre>
        </li></ol>
      </article>
    </template>

    <template v-if="selected.stage === 'local'">
      <h4>{{ t('collaboration.localCeiling') }}</h4>
      <p class="hint">{{ t('collaboration.localNoNetwork') }}</p>
      <dl class="fact-grid two-col">
        <div class="fact"><dt>{{ t('collaboration.location') }}</dt><dd>{{ t('collaboration.localExecution') }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.scope') }}</dt><dd>{{ t('collaboration.singleItem') }} · {{ t('collaboration.codes.' + selected.source.kind) }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.artifactBytes') }}</dt><dd class="num">{{ selected.artifactBytes }} B</dd></div>
        <div class="fact"><dt>{{ t('collaboration.uploadBytes') }}</dt><dd class="num">{{ selected.uploadBytes }} B</dd></div>
        <div class="fact"><dt>{{ t('collaboration.sourceBudget') }}</dt><dd class="num">{{ bytes(selected.localLimits.maxSourceBytes) }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.artifactBudget') }}</dt><dd class="num">{{ bytes(selected.localLimits.maxArtifactBytes) }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.fieldBudget') }}</dt><dd class="num">{{ bytes(selected.localLimits.maxFieldBytes) }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.evidence') }}</dt><dd>{{ t('collaboration.evidenceExcluded') }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.retention') }}</dt><dd>{{ t('collaboration.retentionUnknown') }}</dd></div>
      </dl>
      <button class="btn-primary" :disabled="collaboration.busy" data-testid="confirm-upload" @click="action(upload)">{{ t('collaboration.confirmUpload') }}</button>
    </template>

    <template v-else>
      <h4>{{ t('collaboration.serverLimits') }}</h4>
      <p class="hint">{{ t('collaboration.policyNotAuthority') }}</p>
      <dl class="fact-grid two-col">
        <div class="fact"><dt>{{ t('collaboration.scope') }}</dt><dd>{{ t('collaboration.fixedScope') }}</dd></div>
        <div class="fact"><dt>{{ t('collaboration.fixedContentBytes') }}</dt><dd class="num">{{ serverContentBytes }} B</dd></div>
      </dl>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>{{ t('collaboration.setting') }}</th><th>{{ t('collaboration.value') }}</th><th>{{ t('collaboration.factSource') }}</th></tr></thead>
        <tbody><tr v-for="(fact, code) in selected.preview.constraints" :key="code"><th scope="row">{{ t('collaboration.constraints.' + code) }}</th><td class="num">{{ typeof fact.value === 'boolean' ? t(fact.value ? 'collaboration.allowed' : 'collaboration.notAllowed') : code.endsWith('Ms') ? duration(fact.value, locale) : bytes(fact.value) }}</td><td>{{ t('collaboration.sources.' + fact.source) }}</td></tr></tbody>
      </table></div>
      <p class="hint">{{ t('collaboration.retentionIndependent') }}</p>
      <button class="btn-primary" :disabled="collaboration.busy" data-testid="confirm-publication" @click="action(publish)">{{ t('collaboration.confirmPublication') }}</button>
    </template>

    <div class="preview-foot">
      <p v-if="collaboration.publishing" role="status" data-testid="publication-in-flight">{{ t("publicationWrite.waiting") }}</p>
      <button class="btn-secondary" data-testid="cancel-preview" :disabled="collaboration.publishing" @click="action(() => collaboration.cancelPreview())">{{ t('collaboration.cancelPreview') }}</button>
    </div>
  </section>

</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.response-example{max-height:12rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}

.publication-preview{display:flex;flex-direction:column;gap:12px;min-width:0;border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:var(--radius-lg);background:var(--bg);box-shadow:var(--shadow-xs);padding:14px 16px 16px}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.card-head h3{margin:0;min-width:0;overflow-wrap:anywhere}
.fact-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:6px 16px;margin:0}
.fact-grid.two-col{grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 18px;margin:10px 0}
.fact{display:flex;align-items:baseline;gap:8px;min-width:0}
.fact dt{flex:none;color:var(--text-muted);font-size:var(--font-size-sm)}
.fact dd{margin:0;min-width:0;overflow-wrap:anywhere}
.hint{margin:0;color:var(--text-muted);font-size:var(--font-size-sm)}
.raw-data .digest{display:block;margin-top:8px;padding:8px 10px;border-radius:var(--radius-xs);background:var(--sunken);color:var(--text-secondary);overflow-wrap:anywhere}
.table-scroll{max-height:22rem;margin:10px 0}
.data-table th,.data-table td{padding:5px 10px;vertical-align:middle}
.data-table td{overflow-wrap:anywhere}
.num-cell{text-align:right;white-space:nowrap}
.preview-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.preview-alert p{margin:0 0 4px}
.preview-alert p:last-child{margin-bottom:0}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent);justify-self:start}
.btn-primary:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover);color:var(--on-accent)}
.btn-primary:disabled{background:var(--accent);border-color:var(--accent);color:var(--on-accent);opacity:.5}
.btn-secondary{background:var(--control-bg)}
@media(max-width:640px){.publication-preview{padding:12px}}

</style>
