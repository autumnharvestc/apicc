<script setup lang="ts">
import type { CollaborationStore } from '../../stores/collaboration.js';
import { useI18n } from 'vue-i18n';
import { ref, computed, watch, shallowRef } from 'vue';
import ConfirmDialog from '../ConfirmDialog.vue';
import { FileTextOutlined, KeyOutlined, SafetyCertificateOutlined } from '@ant-design/icons-vue';
import { collaborationTime as time, collaborationDuration as formatDuration } from './collaborationPresentation.js';
import PublicationPreview from './PublicationPreview.vue';
import SharedHistoryPanel from './SharedHistoryPanel.vue';

const { t, te, locale } = useI18n();
const label = (code: string) => te('collaboration.knownCodes.' + code) ? t('collaboration.knownCodes.' + code) : te('collaboration.codes.' + code) ? t('collaboration.codes.' + code) : t('collaboration.codes.unknown') + ' (' + code + ')';
const props = defineProps<{ collaboration: CollaborationStore; saved?: { revision: string; manifestHash: string }; dirty?: boolean }>();
const canManage = computed(() => !props.collaboration.access || props.collaboration.access.capabilities.includes(props.collaboration.publications.find(row => row.id === props.collaboration.selectedPublicationId)?.kind === 'mock' ? 'mock.manage' : 'publication.manage'));
const revisionConflict = computed(() => /\b(?:grant|publication)_revision_conflict\b/.test(props.collaboration.error));
async function refreshRevisions() { await Promise.all([props.collaboration.loadPublications(), props.collaboration.loadGrants(props.collaboration.selectedPublicationId)]); }
async function previewSaved(kind: 'document' | 'mock') {
  if (props.dirty) { await props.collaboration.cancelPreview(); props.collaboration.error = 'collaboration-save-first'; return; }
  await props.collaboration.selectOnline({ title: t('collaboration.defaultTitles.' + kind), includeEvidence: false, source: { kind, ...props.saved!, scope: { kind: 'project' } } });
}
const audience = ref<'members' | 'external'>('members'), duration = ref(604800000), download = ref(false), durationEdited = ref(false);
async function action(run: () => Promise<unknown>) { try { await run(); } catch { /* The store presents a finite reason; never retry a write here. */ } }
watch(() => props.collaboration.grantConstraints?.defaultShareDurationMs.value, value => { if (value !== undefined && !durationEdited.value) duration.value = value; }, { immediate: true });

const accessRole = computed(() => props.collaboration.access?.effectiveRole ?? '');
const targetScope = computed(() => props.collaboration.context ? props.collaboration.context.scope.workspaceId + ' / ' + props.collaboration.context.scope.projectId : '');
const grantRows = computed(() => props.collaboration.grants);
const selectedPublication = computed(() => props.collaboration.publications.find(row => row.id === props.collaboration.selectedPublicationId));

type GrantRow = CollaborationStore['grants'][number];
type GrantAction = 'rotate' | 'revoke';
const grantTarget = shallowRef<{ command: GrantAction; id: string; revision: number } | null>(null);
const confirmedRow = computed(() => {
  const target = grantTarget.value;
  if (!target || !canManage.value || props.collaboration.grantBusy) return;
  const row = grantRows.value.find(item => item.id === target.id && item.revision === target.revision);
  if (!row || row.publicationId !== props.collaboration.selectedPublicationId) return;
  if (target.command === 'rotate' && (row.state !== 'active' || props.collaboration.grantPending)) return;
  return row;
});
function cancelGrantChange() { grantTarget.value = null; }
watch([() => props.collaboration.context, () => props.collaboration.selectedPublicationId, grantRows],
  cancelGrantChange, { flush: 'sync' });
watch(confirmedRow, row => { if (!row) cancelGrantChange(); }, { flush: 'sync' });

function requestGrantAction(command: GrantAction | 'copy', row: GrantRow) {
  if (command === 'copy') return action(() => props.collaboration.grantCommand(command, row));
  grantTarget.value = { command, id: row.id, revision: row.revision };
  if (!confirmedRow.value) cancelGrantChange();
}

function confirmGrantChange() {
  const target = grantTarget.value, row = confirmedRow.value;
  cancelGrantChange();
  if (target && row) return action(() => props.collaboration.grantCommand(target.command, row));
}
</script>
<template>
  <section class="collaboration-panel online-surface">
    <ConfirmDialog v-if="grantTarget && confirmedRow" open danger
      :title="t(grantTarget.command === 'rotate' ? 'collaboration.confirmRotate' : 'collaboration.confirmRevoke')"
      :confirm-text="t(grantTarget.command === 'rotate' ? 'collaboration.confirmRotate' : 'collaboration.confirmRevoke')"
      @cancel="cancelGrantChange" @confirm="confirmGrantChange">
      <p>{{ t(grantTarget.command === 'rotate' ? 'collaboration.rotatePrompt' : 'collaboration.revokePrompt',
        { publication: confirmedRow.publicationId, grant: confirmedRow.id }) }}</p>
    </ConfirmDialog>
    <header class="collaboration-summary card">
      <div class="card-head">
        <h2>{{ t('collaboration.title') }}</h2>
        <div class="pill-row">
          <span v-if="accessRole" class="pill" :class="canManage ? 'pill-accent' : 'pill-info'"><SafetyCertificateOutlined aria-hidden="true" />{{ t('collaboration.permission') }} · {{ accessRole }}</span>
        </div>
      </div>
      <dl class="fact-grid">
        <div class="fact"><dt>{{ t('collaboration.target') }}</dt><dd><span class="mono">{{ collaboration.context?.serverId }}</span><span class="fact-sep"> · </span><span class="mono num">{{ targetScope }}</span></dd></div>
      </dl>
      <div v-for="item in collaboration.pending" :key="item.intentId" class="card-tools notice notice-warn">
        <span :title="item.target">{{ t('collaboration.pendingCommand.' + item.command) }} · {{ item.target.slice(0, 12) }}{{ item.target.length > 12 ? '…' : '' }}</span>
        <time>{{ time(item.startedAt, locale) }}</time>
        <button v-if="item.command === 'publication'" class="btn-ghost" :disabled="collaboration.busy" data-testid="reconcile-publication" @click="action(() => collaboration.reconcile('publication', item.intentId))">{{ t('collaboration.reconcile.publication') }}</button>
        <button v-else class="btn-ghost" :disabled="collaboration.grantBusy" data-testid="reconcile-grant" @click="action(() => collaboration.reconcile('grant', item.intentId))">{{ t('collaboration.reconcile.grant') }}</button>
      </div>
      <p v-if="collaboration.result?.stage === 'publication-reconciled'" class="notice notice-pass">{{ collaboration.result.receipt.state === 'committed' ? t('collaboration.publicationCommitted') : collaboration.result.receipt.state }} · {{ collaboration.result.receipt.publicationId }}</p>
      <p v-if="collaboration.result?.stage === 'published'" class="notice"><span>{{ t('collaboration.kindNames.' + collaboration.result.publication.kind) }}</span><span class="mono"> · {{ collaboration.result.publication.id }}</span><span v-if="'activity' in collaboration.result.publication && collaboration.result.publication.activity"> · {{ t('collaboration.mockActivity') }}: {{ collaboration.result.publication.activity.activeRequests }} · {{ t('collaboration.activityStates.' + collaboration.result.publication.activity.state) }}</span></p>
      <p v-if="collaboration.error === 'collaboration-save-first'" role="alert">{{ t('collaboration.saveFirst') }}</p>
    </header>

    <PublicationPreview :collaboration="collaboration" />
    <SharedHistoryPanel :collaboration="collaboration" />

    <section class="collaboration-card card">
      <div class="card-head">
        <h3>{{ t('collaboration.fixedCopies') }}</h3>
        <div class="card-tools">
          <button v-if="revisionConflict && collaboration.selectedPublicationId" data-testid="refresh-collaboration" class="btn-secondary" @click="action(refreshRevisions)">{{ t('collaboration.refreshRevisions') }}</button>
          <template v-if="saved">
            <button v-for="kind in (['document','mock'] as const)" :key="kind" class="btn-secondary" :data-testid="'preview-' + kind" @click="action(() => previewSaved(kind))">{{ t('collaboration.previewKinds.' + kind) }}</button>
          </template>
          <button v-if="collaboration.publications.length" data-testid="load-publications" class="btn-primary" @click="action(() => collaboration.loadPublications())">{{ t('collaboration.publications') }}</button>
        </div>
      </div>
      <div v-if="collaboration.publications.length" class="table-scroll">
        <table class="data-table">
          <thead><tr>
            <th>ID</th>
            <th>{{ t('collaboration.kind') }}</th>
            <th class="num-cell">{{ t('collaboration.version') }}</th>
            <th>{{ t('collaboration.trust') }}</th>
            <th>{{ t('collaboration.externalAvailability') }}</th>
            <th class="action-cell"></th>
          </tr></thead>
          <tbody>
            <tr v-for="row in collaboration.publications" :key="row.id">
              <td class="mono">{{ row.id }}</td>
              <td>{{ t('collaboration.kindNames.' + row.kind) }}</td>
              <td class="num-cell">{{ row.version }}</td>
              <td>{{ t('collaboration.codes.' + row.trust) }}</td>
              <td><span class="pill" :class="row.enabled ? 'pill-pass' : 'pill-info'">{{ t(row.enabled ? 'collaboration.allowed' : 'collaboration.notAllowed') }}</span></td>
              <td class="action-cell">
                <div class="row-actions">
                  <button data-testid="manage-grants" @click="action(() => collaboration.loadGrants(row.id))">{{ t('collaboration.grants') }}</button>
                  <button v-if="row.kind === 'mock'" :data-testid="row.enabled ? 'mock-disable' : 'mock-enable'" :class="row.enabled ? 'btn-danger' : ''" @click="action(() => collaboration.setMock(row.id, !row.enabled, row.revision))">{{ t(row.enabled ? 'collaboration.disableMock' : 'collaboration.enableMock') }}</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty-state">
        <FileTextOutlined aria-hidden="true" />
        <p>{{ t('collaboration.emptyPublications') }}</p>
        <button data-testid="load-publications" class="btn-primary" @click="action(() => collaboration.loadPublications())">{{ t('collaboration.publications') }}</button>
      </div>
      <button v-if="collaboration.publicationsCursor" data-testid="publications-next" class="btn-ghost card-foot" @click="action(() => collaboration.nextPublications())">{{ t('collaboration.nextPage') }}</button>
    </section>

    <section class="collaboration-card card">
      <div class="card-head">
        <h3>{{ t('collaboration.grantDirectory') }}</h3>
        <span v-if="selectedPublication" class="chip"><span>{{ t('collaboration.kindNames.' + selectedPublication?.kind) }}</span><span class="mono"> · {{ selectedPublication?.id }}</span></span>
      </div>
      <div v-if="collaboration.grantConstraints" class="policy-grid">
        <div v-for="(fact, code) in collaboration.grantConstraints" :key="code" class="policy-item">
          <span class="section-title">{{ t('collaboration.constraints.' + code) }}</span>
          <span class="policy-value num">{{ typeof fact.value === 'boolean' ? t(fact.value ? 'collaboration.allowed' : 'collaboration.notAllowed') : formatDuration(fact.value, locale) }}</span>
          <span class="muted">{{ t('collaboration.sources.' + fact.source) }}</span>
        </div>
      </div>
      <p v-if="collaboration.grantConstraints" class="policy-hint">{{ t('collaboration.durationRange', { maximum: collaboration.grantConstraints.maxShareDurationMs.value }) }} · {{ t('collaboration.serverDurationStart') }}</p>
      <div v-if="collaboration.grantConstraints" class="grant-form">
        <label class="field"><span class="field-label">{{ t('collaboration.audience') }}</span><select v-model="audience" data-testid="grant-audience"><option value="members">{{ t('collaboration.members') }}</option><option value="external">{{ t('collaboration.external') }}</option></select></label>
        <label class="field"><span class="field-label">{{ t('collaboration.duration') }}</span><span class="field-control"><input v-model.number="duration" @input="durationEdited = true" type="number" min="60000" :max="collaboration.grantConstraints.maxShareDurationMs.value" data-testid="grant-duration" /><span class="unit muted">ms</span></span></label>
        <label class="field field-check"><input v-model="download" :disabled="!collaboration.grantConstraints.externalDownloadAllowed.value" type="checkbox" /><span class="field-label">{{ t('collaboration.download') }}</span></label>
        <button class="btn-primary" :disabled="!canManage || collaboration.grantBusy || collaboration.grantPending" data-testid="create-grant" @click="action(() => collaboration.createGrant(audience, duration, download))">{{ t('collaboration.createGrant') }}</button>
      </div>
      <p v-if="collaboration.result?.stage === 'grant-reconciled'" class="notice">{{ t('collaboration.keyNotObtained') }} · {{ collaboration.result.receipt.grantId }} · {{ t('collaboration.explicitRotation') }}</p>
      <p v-if="collaboration.grantRefreshRequired" class="notice notice-warn">{{ t('collaboration.revokedRefresh') }} <button data-testid="refresh-grants" class="btn-secondary" @click="action(() => collaboration.loadGrants(collaboration.selectedPublicationId))">{{ t('collaboration.refreshGrants') }}</button></p>
      <div v-if="grantRows.length" class="table-scroll">
        <table class="data-table">
          <thead><tr>
            <th>ID</th>
            <th>{{ t('collaboration.purpose') }}</th>
            <th>{{ t('collaboration.audience') }}</th>
            <th>{{ t('collaboration.state') }}</th>
            <th>{{ t('collaboration.grantExpiry') }}</th>
            <th>{{ t('collaboration.download') }}</th>
            <th class="num-cell">{{ t('collaboration.revision') }}</th>
            <th class="action-cell"></th>
          </tr></thead>
          <tbody>
            <tr v-for="row in collaboration.grants" :key="row.id">
              <td class="mono">{{ row.id }}</td>
              <td>{{ t('collaboration.purposeNames.' + row.purpose) }}</td>
              <td>{{ t(row.audience === 'external' ? 'collaboration.external' : 'collaboration.members') }}</td>
              <td>
                <span class="pill" :class="row.state === 'active' ? 'pill-pass' : 'pill-fail'">{{ label(row.state) }}</span>
                <span v-if="row.reason" class="row-note muted">{{ label(row.reason) }}</span>
                <p v-if="row.state !== 'active'" class="row-note">{{ t('collaboration.inactiveGrant') }}</p>
              </td>
              <td class="num">{{ time(row.expiresAt, locale) }}</td>
              <td>{{ t(row.downloadAllowed ? 'collaboration.allowed' : 'collaboration.notAllowed') }}</td>
              <td class="num-cell">{{ row.revision }}</td>
              <td class="action-cell">
                <div class="row-actions">
                  <button v-for="command in (['copy','rotate','revoke'] as const)" :key="command" :class="command === 'revoke' ? 'btn-danger' : ''" :disabled="command !== 'copy' && (!canManage || collaboration.grantBusy) || command === 'rotate' && (row.state !== 'active' || collaboration.grantPending)" :data-testid="command + '-grant'" @click="requestGrantAction(command, row)">{{ t('collaboration.' + command) }}</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty-state">
        <KeyOutlined aria-hidden="true" />
        <p>{{ t('collaboration.emptyGrants') }}</p>
      </div>
      <button v-if="collaboration.grantsCursor" data-testid="grants-next" class="btn-ghost card-foot" @click="action(() => collaboration.nextGrants())">{{ t('collaboration.nextPage') }}</button>
    </section>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>

.collaboration-panel{display:flex;flex-direction:column;gap:14px;min-width:0;background:transparent}
.card{min-width:0;border:1px solid var(--border);border-radius:var(--radius-lg);background:var(--bg);box-shadow:var(--shadow-xs);padding:14px 16px 16px}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.card-head h2,.card-head h3{margin:0}
.card-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.card-foot{margin-top:8px}
.pill-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;height:20px;padding:0 8px;border:1px solid var(--border);border-radius:var(--radius-full);background:var(--subtle);color:var(--text-muted);font-size:var(--font-size-xs)}
.fact-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:6px 16px;margin:0 0 12px}
.fact{display:flex;align-items:baseline;gap:8px;min-width:0}
.fact dt{flex:none;font-size:var(--font-size-sm)}
.fact dd{margin:0;min-width:0;overflow-wrap:anywhere}
.fact-sep{color:var(--text-subtle)}
.notice{margin:10px 0 0;padding:8px 10px;border-radius:var(--radius-sm);background:var(--subtle);color:var(--text-secondary);font-size:var(--font-size-sm);overflow-wrap:anywhere}
.notice-warn{background:var(--warn-weak);border:1px solid var(--warn-border);color:var(--text)}
.notice-pass{background:var(--pass-weak);border:1px solid var(--pass-border);color:var(--text)}
.policy-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px 16px}
.policy-item{display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 8px;border-radius:var(--radius-sm);background:var(--subtle)}
.policy-item .section-title{margin:0}
.policy-value{font-size:var(--font-size-md);font-weight:600;overflow-wrap:anywhere}
.policy-hint{margin:10px 0 0;color:var(--text-muted);font-size:var(--font-size-sm)}
.grant-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px 16px;align-items:end;margin-top:12px}
.field{display:flex;flex-direction:column;gap:4px;min-width:0}
.field-label{color:var(--text-muted);font-size:var(--font-size-sm)}
.field-check{flex-direction:row;align-items:center;gap:8px}
.field-control{display:flex;align-items:center;gap:6px}
.field-control input{width:100%}
.unit{font-size:var(--font-size-sm)}
.grant-form .btn-primary{justify-self:start}
.table-scroll{max-height:26rem}
.data-table th,.data-table td{padding:5px 10px;vertical-align:middle}
.data-table td{overflow-wrap:anywhere}
.num-cell{text-align:right;white-space:nowrap}
.action-cell{text-align:right;white-space:nowrap}
.row-actions{display:flex;gap:6px;justify-content:flex-end}
.row-actions button{min-height:24px;padding:2px 8px;font-size:var(--font-size-sm);opacity:0;transition:opacity var(--dur-fast) var(--ease-std),border-color var(--dur-fast) var(--ease-std),background-color var(--dur-fast) var(--ease-std),color var(--dur-fast) var(--ease-std)}
tr:hover .row-actions button,tr:focus-within .row-actions button{opacity:1}
@media(hover:none){.row-actions button{opacity:1}}
.row-note{display:inline;margin:0 0 0 6px;font-size:var(--font-size-sm)}
.row-note+ .row-note{display:block;margin:4px 0 0}
.empty-state{display:flex;flex-direction:column;align-items:center;gap:8px;padding:18px 12px;text-align:center}
.empty-state .anticon{font-size:20px;color:var(--text-subtle)}
.empty-state p{margin:0;color:var(--text-muted);font-size:var(--font-size-sm)}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn-primary:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover);color:var(--on-accent)}
.btn-primary:disabled{background:var(--accent);border-color:var(--accent);color:var(--on-accent);opacity:.5}
.btn-secondary{background:var(--control-bg)}
.btn-ghost{background:transparent;border-color:transparent;color:var(--text-muted)}
.btn-ghost:hover:not(:disabled){background:var(--hover);border-color:transparent;color:var(--text)}
.btn-danger{color:var(--fail);border-color:var(--fail-border);background:var(--fail-weak)}
.btn-danger:hover:not(:disabled){color:var(--fail);border-color:var(--fail);background:var(--fail-weak)}
@media(max-width:640px){.card{padding:12px}.card-head{align-items:flex-start}}

</style>
