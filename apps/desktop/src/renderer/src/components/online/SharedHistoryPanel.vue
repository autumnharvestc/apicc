<script setup lang="ts">
import type { CollaborationStore } from '../../stores/collaboration.js';
import { useI18n } from 'vue-i18n';
import { collaborationTime as time } from './collaborationPresentation.js';
import CollaborationArtifact from './CollaborationArtifact.vue';
import { ref } from 'vue';
import { HistoryOutlined } from '@ant-design/icons-vue';
import type { CollaborationHistoryMetadata } from '@apicc/execution/client';

const props = defineProps<{ collaboration: CollaborationStore }>();
type Query = NonNullable<Parameters<CollaborationStore['loadHistory']>[0]>;
const source = ref<Query['source'] | ''>(''), conclusion = ref<Query['conclusion'] | ''>(''), limit = ref('');
async function action(run: () => Promise<unknown>) { try { await run(); } catch { /* Finite store reason is shown by the surrounding collaboration panel. */ } }
async function filter() { await props.collaboration.loadHistory({ ...(source.value ? { source: source.value } : {}), ...(conclusion.value ? { conclusion: conclusion.value } : {}), ...(limit.value ? { limit: Number(limit.value) } : {}) }); }
async function publish(row: CollaborationHistoryMetadata) { await props.collaboration.selectOnline({ title: t('collaboration.historyReport'), includeEvidence: false, source: row.source === 'server-report' ? { kind: 'server-report', jobId: row.jobId! } : { kind: 'member-history', uploadId: row.id } }); }
const { t, te, locale } = useI18n();
const label = (code: string) => te('collaboration.knownCodes.' + code) ? t('collaboration.knownCodes.' + code) : te('collaboration.codes.' + code) ? t('collaboration.codes.' + code) : code;
const conclusionTone = (code: string | null) => code === 'passed' ? 'pill-pass' : code === 'failed' ? 'pill-fail' : code === 'unknown' || code === null ? 'pill-info' : 'pill-warn';
</script>
<template>
  <section class="shared-history">
    <div class="card-head">
      <h3>{{ t('collaboration.sharedHistory') }}</h3>
      <button v-if="collaboration.historyCursor" data-testid="history-next" class="btn-secondary" @click="action(() => collaboration.nextHistory())">{{ t('collaboration.nextPage') }}</button>
    </div>

    <div class="filters">
      <label class="field"><span class="field-label">{{ t('collaboration.source') }}</span><select v-model="source" data-testid="history-source"><option value="">{{ t('collaboration.allSources') }}</option><option value="server-report">{{ label('server-report') }}</option><option value="member-history">{{ label('member-history') }}</option></select></label>
      <label class="field"><span class="field-label">{{ t('collaboration.conclusion') }}</span><select v-model="conclusion" data-testid="history-conclusion"><option value="">{{ t('collaboration.allConclusions') }}</option><option v-for="code in (['passed','failed','interrupted','cancelled','timed-out','rejected','unknown'] as const)" :key="code" :value="code">{{ label(code) }}</option></select></label>
      <label class="field"><span class="field-label">{{ t('collaboration.pageSize') }}</span><input v-model="limit" type="number" min="1" max="200" :placeholder="t('collaboration.serverDefault')" data-testid="history-limit" /></label>
      <button data-testid="history-filter" class="btn-primary" @click="action(filter)">{{ t('collaboration.applyFilters') }}</button>
    </div>

    <div v-if="collaboration.history.length" class="table-scroll">
      <table class="data-table">
        <thead><tr>
          <th class="compact-column">ID</th>
          <th>{{ t('collaboration.source') }}</th>
          <th class="compact-column">{{ t('collaboration.conclusion') }}</th>
          <th>{{ t('collaboration.conclusionBasis') }}</th>
          <th>{{ t('collaboration.integrity') }}</th>
          <th>{{ t('collaboration.createdAt') }}</th>
          <th>{{ t('collaboration.agent') }}</th>
          <th>{{ t('collaboration.execution') }}</th>
          <th>{{ t('collaboration.runtime') }}</th>
          <th class="action-cell"></th>
        </tr></thead>
        <tbody>
          <tr v-for="row in collaboration.history" :key="`${row.source}:${row.id}`">
            <td class="mono">{{ row.id }}</td>
            <td>{{ label(row.source) }}<span class="row-note muted">{{ label(row.trust) }}</span></td>
            <td><span class="pill" :class="conclusionTone(row.conclusion)">{{ label(row.conclusion ?? 'unknown') }}</span><span class="row-note muted">{{ label(row.state) }}</span></td>
            <td>{{ label(row.conclusionInfo.reasonCode ?? row.conclusionInfo.origin) }}</td>
            <td>{{ label(row.integrity) }}</td>
            <td class="num">{{ time(row.createdAt, locale) }}</td>
            <td class="mono">{{ row.agentId ?? t('collaboration.notCollected') }}</td>
            <td class="mono">{{ row.executionId ?? t('collaboration.notCollected') }}</td>
            <td class="mono">{{ row.runtime.runtimeCompatibilityId ?? t('collaboration.notCollected') }} · Node {{ row.runtime.nodeVersion ?? t('collaboration.notCollected') }}</td>
            <td class="action-cell">
              <div class="row-actions">
                <button data-testid="history-read" @click="action(() => collaboration.readHistory({id: row.id, source: row.source}))">{{ t('collaboration.readHistory') }}</button>
                <button data-testid="history-publish" @click="action(() => publish(row))">{{ t('collaboration.previewPublication') }}</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="empty-state">
      <HistoryOutlined aria-hidden="true" />
      <p>{{ t('collaboration.emptyHistory') }}</p>
    </div>

    <template v-if="collaboration.historyBody">
      <h4>{{ collaboration.historyBody.artifact.title }}</h4>
      <CollaborationArtifact :artifact="collaboration.historyBody.artifact" />
    </template>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>

.shared-history{display:flex;flex-direction:column;gap:12px;min-width:0;border:1px solid var(--border);border-radius:var(--radius-lg);background:var(--bg);box-shadow:var(--shadow-xs);padding:14px 16px 16px}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.card-head h3{margin:0}
.filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px 12px;align-items:end}
.field{display:flex;flex-direction:column;gap:4px;min-width:0}
.field-label{color:var(--text-muted);font-size:var(--font-size-sm)}
.filters input{width:100%}
.filters .btn-primary{justify-self:start}
.table-scroll{max-height:26rem}
.data-table th,.data-table td{padding:5px 10px;vertical-align:middle}
.data-table td{overflow-wrap:anywhere}
.compact-column{min-width:5rem}
.action-cell{text-align:right;white-space:nowrap}
.row-actions{display:flex;gap:6px;justify-content:flex-end}
.row-actions button{min-height:24px;padding:2px 8px;font-size:var(--font-size-sm);opacity:0;transition:opacity var(--dur-fast) var(--ease-std),border-color var(--dur-fast) var(--ease-std),background-color var(--dur-fast) var(--ease-std),color var(--dur-fast) var(--ease-std)}
tr:hover .row-actions button,tr:focus-within .row-actions button{opacity:1}
@media(hover:none){.row-actions button{opacity:1}}
.row-note{display:inline;margin:0 0 0 6px;font-size:var(--font-size-sm)}
.empty-state{display:flex;flex-direction:column;align-items:center;gap:8px;padding:18px 12px;text-align:center}
.empty-state .anticon{font-size:20px;color:var(--text-subtle)}
.empty-state p{margin:0;color:var(--text-muted);font-size:var(--font-size-sm)}
.shared-history h4{margin:4px 0 0}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn-primary:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover);color:var(--on-accent)}
.btn-primary:disabled{background:var(--accent);border-color:var(--accent);color:var(--on-accent);opacity:.5}
.btn-secondary{background:var(--control-bg)}
@media(max-width:640px){.shared-history{padding:12px}}

</style>
