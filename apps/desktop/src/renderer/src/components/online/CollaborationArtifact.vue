<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { PublicArtifactDto } from '@apicc/core/collaboration';
import { countLabels } from './collaborationPresentation.js';

const props = defineProps<{ artifact: PublicArtifactDto }>();
const { t, te } = useI18n();
const label = (code: string) => te('collaboration.contentCodes.' + code) ? t('collaboration.contentCodes.' + code) : te('collaboration.codes.' + code) ? t('collaboration.codes.' + code) : code;

const verdictTone = (verdict: string) => verdict === 'passed' ? 'pill-pass' : verdict === 'failed' ? 'pill-fail' : 'pill-info';
const evidenceTone = (status: string) => status === 'available' ? 'pill-pass' : status === 'masked' || status === 'truncated' ? 'pill-warn' : 'pill-fail';
</script>
<template>
  <div class="artifact">
    <section v-if="artifact.document" class="artifact-block">
      <h4>{{ t('collaboration.documentContent') }}</h4>
      <article v-for="api in artifact.document.apis" :key="api.id" class="api-card">
        <header class="api-head">
          <span class="method-badge">{{ api.request.method }}</span>
          <span class="mono api-path">{{ api.request.path }}</span>
          <span class="api-name">{{ api.name }}</span>
        </header>
        <p class="api-meta">{{ api.collection }}<span v-if="api.folders.length"> / {{ api.folders.join(' / ') }}</span><span v-if="api.description"> · {{ api.description }}</span></p>
        <dl v-if="api.request.parameters.length" class="param-grid">
          <template v-for="parameter in api.request.parameters" :key="parameter.id">
            <dt class="mono">{{ parameter.location }} · {{ parameter.name }}</dt>
            <dd>{{ parameter.description }}<span v-if="parameter.value" class="mono param-value">{{ parameter.value }}</span></dd>
          </template>
        </dl>
        <ul v-if="api.responses.length" class="response-list">
          <li v-for="response in api.responses" :key="response.id"><span class="mono num">{{ response.status }}</span><span class="response-text">{{ response.description }}</span></li>
        </ul>
      </article>
      <ul v-if="artifact.document.models.length" class="model-list">
        <li v-for="model in artifact.document.models" :key="model.id"><span class="model-name">{{ model.name }}</span><span v-if="model.description" class="muted">{{ model.description }}</span></li>
      </ul>
    </section>

    <ul v-if="artifact.limitations.length" class="limitations">
      <li v-for="(item,index) in artifact.limitations" :key="index"><span class="pill pill-warn">{{ label(item.code) }}</span><span class="mono limitation-path">{{ item.path }}</span></li>
    </ul>

    <section v-if="artifact.report" class="report-facts">
      <h4>{{ t('collaboration.reportFacts') }}</h4>
      <div class="verdict-row">
        <span class="pill" :class="verdictTone(artifact.report.verdict)">{{ label(artifact.report.verdict) }}</span>
        <span class="muted">{{ t('collaboration.conclusion') }}</span>
        <span class="population-hint">{{ t('collaboration.populationHint') }}</span>
      </div>
      <p v-for="(row,index) in artifact.summary.filter(row => row.labelCode === 'report.failure')" :key="index" class="failure-callout"><span class="failure-label">{{ t('collaboration.failureDiagnostic') }}</span><span class="failure-value">{{ row.value }}</span></p>

      <div class="table-scroll"><table data-testid="artifact-counts" class="data-table">
        <thead><tr><th>{{ t('collaboration.population') }}</th><th class="num-cell">{{ t('collaboration.total') }}</th><th class="num-cell">{{ t('collaboration.passed') }}</th><th class="num-cell">{{ t('collaboration.failed') }}</th></tr></thead>
        <tbody><tr v-for="(row,index) in artifact.report.counts" :key="index"><th scope="row">{{ countLabels[row.labelCode] ? t('collaboration.' + countLabels[row.labelCode]) : row.labelCode }}</th><td class="num-cell">{{ row.total }}</td><td class="num-cell">{{ row.passed ?? t('collaboration.notCollected') }}</td><td class="num-cell">{{ row.failed ?? t('collaboration.notCollected') }}</td></tr></tbody>
      </table></div>

      <div class="section-title">{{ t('collaboration.originalFailures') }}</div>
      <ul class="fact-list">
        <li v-for="row in artifact.report.failures" :key="row.category"><span class="mono">{{ row.category }}</span><span class="fact-text">{{ label(row.category) }}</span><span class="num fact-count">{{ row.count }}</span></li>
      </ul>

      <div class="section-title">{{ t('collaboration.trace') }}</div>
      <ol class="trace-list">
        <li v-for="(event,index) in artifact.report.trace" :key="index">
          <span class="mono">{{ event.nodeId }}</span><span class="fact-text">{{ label(event.type) }}</span><span v-if="event.state" class="fact-text">{{ label(event.state) }}</span><span class="trace-message">{{ event.message }}</span><span v-if="event.delayMs !== undefined" class="num muted">{{ event.delayMs }} ms</span>
        </li>
      </ol>

      <div class="section-title">{{ t('collaboration.evidenceStatus') }}</div>
      <ul class="fact-list">
        <li v-for="(row,index) in artifact.report.evidence" :key="index"><span class="mono">{{ row.nodeId }}</span><span class="pill" :class="evidenceTone(row.status)">{{ label(row.status) }}</span></li>
      </ul>

      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>{{ t('collaboration.node') }}</th><th>{{ t('collaboration.state') }}</th><th>{{ t('collaboration.originalFailure') }}</th></tr></thead>
        <tbody><tr v-for="row in artifact.report.nodes" :key="row.id"><td>{{ row.name }}</td><td><span class="pill">{{ label(row.state) }}</span></td><td>{{ row.message ?? t('collaboration.notCollected') }}</td></tr></tbody>
      </table></div>
    </section>
  </div>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>

.artifact{display:flex;flex-direction:column;gap:12px;min-width:0}
.artifact-block,.report-facts{display:flex;flex-direction:column;gap:8px;min-width:0}
.artifact-block h4,.report-facts h4{margin:0}
.api-card{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--bg)}
.api-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.method-badge{flex:none;padding:1px 6px;border-radius:var(--radius-xs);background:var(--accent-weak);color:var(--accent);font-family:var(--font-mono);font-size:var(--font-size-xs);font-weight:600}
.api-path{min-width:0;overflow-wrap:anywhere;font-size:var(--font-size-sm)}
.api-name{font-weight:600;overflow-wrap:anywhere}
.api-meta{margin:0;color:var(--text-muted);font-size:var(--font-size-sm);overflow-wrap:anywhere}
.param-grid{display:grid;grid-template-columns:minmax(120px,.4fr) minmax(0,1fr);gap:2px 12px;margin:0}
.param-grid dt{font-size:var(--font-size-sm)}
.param-grid dd{margin:0;font-size:var(--font-size-sm);overflow-wrap:anywhere}
.param-value{margin-left:6px}
.response-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.response-list li{display:flex;gap:8px;align-items:baseline;font-size:var(--font-size-sm)}
.response-text{color:var(--text-secondary);overflow-wrap:anywhere}
.model-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.model-list li{display:flex;gap:8px;align-items:baseline;font-size:var(--font-size-sm)}
.model-name{font-weight:500;overflow-wrap:anywhere}
.limitations{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.limitations li{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:var(--font-size-sm)}
.limitation-path{color:var(--text-muted);overflow-wrap:anywhere}
.verdict-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:var(--font-size-sm)}
.population-hint{color:var(--text-muted)}
.failure-callout{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;margin:0;padding:8px 10px;border:1px solid var(--fail-border);border-left:3px solid var(--fail);border-radius:var(--radius-sm);background:var(--fail-weak)}
.failure-label{flex:none;font-weight:600;color:var(--fail)}
.failure-value{overflow-wrap:anywhere}
.table-scroll{max-height:24rem}
.data-table th,.data-table td{padding:5px 10px;vertical-align:middle}
.data-table td{overflow-wrap:anywhere}
.num-cell{text-align:right;white-space:nowrap}
.fact-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.fact-list li{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:var(--font-size-sm)}
.fact-text{color:var(--text-secondary);overflow-wrap:anywhere}
.fact-count{margin-left:auto;color:var(--text-muted)}
.trace-list{margin:0;padding:0 0 0 18px;display:flex;flex-direction:column;gap:4px}
.trace-list li{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:var(--font-size-sm);border-left:2px solid var(--border);padding-left:10px}
.trace-message{color:var(--text-secondary);overflow-wrap:anywhere}

</style>
