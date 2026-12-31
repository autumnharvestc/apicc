<script setup lang="ts">
import type { CollaborationStore } from '../../stores/collaboration.js';
import { useI18n } from 'vue-i18n';
import { ref, computed, watch, shallowRef, nextTick } from 'vue';
import ConfirmDialog from '../ConfirmDialog.vue';
import { grantDownloadFacts, describeGrantDownload } from '@apitern/execution/client/collaboration';
import { FileTextOutlined, KeyOutlined, SafetyCertificateOutlined } from '@ant-design/icons-vue';
import { collaborationTime as time, collaborationDuration as formatDuration } from './collaborationPresentation.js';
import type { ContractProject } from '@apitern/core';
import CollaborationActivity from './CollaborationActivity.vue';
import DocumentSharing from './DocumentSharing.vue';
import CollaborationArtifact from './CollaborationArtifact.vue';
import PublicationPreview from './PublicationPreview.vue';
import SharedHistoryPanel from './SharedHistoryPanel.vue';

const { t, te, locale } = useI18n();
const label = (code: string) => te('collaboration.knownCodes.' + code) ? t('collaboration.knownCodes.' + code) : te('collaboration.codes.' + code) ? t('collaboration.codes.' + code) : t('collaboration.codes.unknown') + ' (' + code + ')';
const props = defineProps<{ collaboration: CollaborationStore; saved?: { revision: string; manifestHash: string }; project?: ContractProject | null; initialScope?: string; dirty?: boolean; workspaceName?: string; projectName?: string }>();
function canManageKind(kind?: string) {
  return props.collaboration.access?.capabilities.includes(kind === 'mock' ? 'mock.manage' : 'publication.manage') === true;
}
const canManage = computed(() => canManageKind(selectedPublication.value?.kind));
const revisionConflict = computed(() => /\b(?:grant|publication)_revision_conflict\b/.test(props.collaboration.error));
async function refreshRevisions() { await Promise.all([props.collaboration.loadPublications(), props.collaboration.loadGrants(props.collaboration.selectedPublicationId)]); }
const editingScope = ref(!!props.initialScope);
async function previewSaved(kind: 'document' | 'mock') {
  if (!canManageKind(kind)) return;
  if (kind === 'document') { editingScope.value = true; return; }
  editingScope.value = false;
  if (props.dirty) { await props.collaboration.cancelPreview(); props.collaboration.error = 'collaboration-save-first'; return; }
  await props.collaboration.selectOnline({ title: t('collaboration.defaultTitles.' + kind), includeEvidence: false, source: { kind, ...props.saved!, scope: { kind: 'project' } } });
}
const audience = ref<'members' | 'external'>('members'), duration = ref(604800000), download = ref(false), durationEdited = ref(false);
const units = { days:86400000, hours:3600000, minutes:60000, ms:1 };
const unit = ref<number>(units.days);
const displayedDuration = computed({
  get: () => duration.value / unit.value,
  set: (number: number) => { duration.value = Number(number) * unit.value; durationEdited.value = true; },
});
function setDefaultDuration(value: number) {
  if (durationEdited.value) return;
  unit.value = Object.values(units).find(factor => value % factor === 0) ?? 1;
  duration.value = value;
}
async function action(run: () => Promise<unknown>) { try { await run(); } catch { /* The store presents a finite reason; never retry a write here. */ } }
watch(() => props.collaboration.grantConstraints?.defaultShareDurationMs.value, value => { if (value !== undefined) setDefaultDuration(value); }, { immediate: true });

const kindFilter = ref<CollaborationStore['publications'][number]['kind'] | ''>('');
function refreshCopies() {
  return action(() => props.collaboration.loadPublications(kindFilter.value ? {kind:kindFilter.value} : {}, false, true));
}
watch(() => props.collaboration.context, () => { kindFilter.value = ''; });
watch(() => props.collaboration.result, result => { if (result?.stage === 'published') kindFilter.value = ''; });
const mayOpenPolicy = computed(() => {
  const access = props.collaboration.access;
  return access?.accountEnabled && access.member && [access.workspaceRole, access.effectiveRole].some(role => role === 'OWNER' || role === 'ADMIN');
});
const accessRole = computed(() => props.collaboration.access?.effectiveRole ?? '');
const targetScope = computed(() => props.collaboration.context ? props.collaboration.context.scope.workspaceId + ' / ' + props.collaboration.context.scope.projectId : '');
const grantRows = computed(() => props.collaboration.grants);
const selectedPublication = computed(() => props.collaboration.publications.find(row => row.id === props.collaboration.selectedPublicationId));

const confirmedContent = ref(false);
const isMock = computed(() => selectedPublication.value?.kind === 'mock');
const selectedCopy = computed(() => {
  const copy = props.collaboration.publication;
  return copy && copy.id === selectedPublication.value?.id && copy.digest === selectedPublication.value.digest ? copy : null;
});
const mayIssue = computed(() => props.collaboration.grantState === 'loaded' && props.collaboration.publicationState === 'loaded' && !!selectedPublication.value && canManage.value && (
  isMock.value ? !!selectedPublication.value.enabled : !!selectedCopy.value && confirmedContent.value && audience.value === 'external'
) && (audience.value === 'members' || props.collaboration.grantConstraints?.externalSharingAllowed.value === true));
watch(() => props.collaboration.selectedPublicationId, () => {
  audience.value = 'members'; download.value = false; durationEdited.value = false;
});
watch([audience, selectedCopy, () => props.collaboration.grantConstraints], () => {
  confirmedContent.value = false;
  if (audience.value === 'members' || !props.collaboration.grantConstraints?.externalDownloadAllowed.value) download.value = false;
});
async function manage(id: string) {
  const row = props.collaboration.publications.find(item => item.id === id);
  if (!row || !canManageKind(row.kind)) return;
  await Promise.all([props.collaboration.loadGrants(id), row.kind === 'mock'
    ? props.collaboration.closePublication() : props.collaboration.readPublication(id)]);
}
async function createGrant() {
  if (!mayIssue.value) return;
  confirmedContent.value = false;
  await props.collaboration.createGrant(audience.value, duration.value, download.value);
}
let publicationOrigin: HTMLElement | undefined;
const detail = ref<HTMLElement>();
async function readCopy(event: Event, id: string, grants = false) {
  publicationOrigin = event.currentTarget as HTMLElement;
  await action(() => grants ? manage(id) : props.collaboration.readPublication(id));
  await nextTick();
  if (props.collaboration.publication?.id === id) detail.value?.focus();
}
function closeCopy() {
  props.collaboration.closePublication();
  if (publicationOrigin?.isConnected) publicationOrigin.focus();
}
function escape(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return;
  if (mockTarget.value) mockTarget.value = null;
  else if (grantTarget.value) cancelGrantChange();
  else if (props.collaboration.activity) props.collaboration.closeActivity();
  else if (props.collaboration.preview) {
    if (!props.collaboration.busy) void action(() => props.collaboration.cancelPreview());
  } else if (props.collaboration.publication) closeCopy();
  else if (props.collaboration.historyBody) props.collaboration.historyBody = null;
  else if (editingScope.value) editingScope.value = false;
  else return;
  event.preventDefault(); event.stopPropagation();
}
const currentRevision = ref<string | null>();
const revisionLabel = computed(() => currentRevision.value ?? (currentRevision.value === null
  ? (locale.value === 'en' ? 'not verified' : '未核对')
  : (locale.value === 'en' ? 'checking…' : '核对中…')));
watch([() => props.collaboration.publication, () => props.saved?.revision], async ([copy], _, onCleanup) => {
  currentRevision.value = undefined;
  if (copy?.source.kind !== 'document') return;
  let active = true;
  onCleanup(() => { active = false; });
  const latest = await props.collaboration.readCurrentRevision().catch(() => undefined);
  if (active) currentRevision.value = latest ?? null;
}, {immediate:true});
const originError = ref(false);
const upload = shallowRef<CollaborationStore['historyBody']>(null);
const uploadLookup = computed(() => {
  const artifact = upload.value?.artifact;
  if (!artifact || !('report' in artifact) || artifact.report.sourceCategory !== 'run') return '';
  return /^[a-f0-9]{64}$/.test(artifact.source.digest) ? 'apitern-run:' + artifact.source.digest : '';
});
const uploadStatus = ref<''|'busy'|'denied'|'unavailable'>('');
let uploadRead = 0;
function leaveUpload() {
  ++uploadRead;
  upload.value = null;
  uploadStatus.value = '';
}
watch(() => [props.collaboration.publication, props.collaboration.context,
  props.collaboration.access?.capabilities.includes('history.read')], leaveUpload, {flush:'sync'});
watch(() => props.collaboration.historyGeneration, () => {
  const showDenial = props.collaboration.historyState === 'denied' && (upload.value || uploadStatus.value);
  leaveUpload();
  if (showDenial) uploadStatus.value = 'denied';
}, {flush:'sync'});
async function readMemberUpload() {
  if (uploadStatus.value === 'busy') return;
  leaveUpload();
  const token = uploadRead;
  uploadStatus.value = 'busy';
  try {
    const result = await props.collaboration.readMemberUpload();
    if (token !== uploadRead) return;
    upload.value = result;
    uploadStatus.value = result ? '' : 'unavailable';
  } catch (error) {
    if (token === uploadRead) uploadStatus.value = error instanceof Error && error.message === 'forbidden' ? 'denied' : 'unavailable';
  }
}
watch(() => props.collaboration.publication, () => { originError.value = false; });
async function inspectDefinition() {
  const copy = props.collaboration.publication;
  if (!copy) return;
  originError.value = false;
  try {
    const info = await props.collaboration.readOrigin();
    if (!info || props.collaboration.publication !== copy) return;
    const report = copy.source.kind === 'server-report';
    const version = report ? info.definitionVersion : copy.source.revision;
    const digest = report ? info.manifestHash : copy.source.digest;
    if (!version || !digest || !/^[1-9][0-9]{0,18}$/.test(version) || !/^[a-f0-9]{64}$/.test(digest) ||
        !report && info.scope?.kind !== 'apis' && info.scope?.kind !== 'project') {
      originError.value = true; return;
    }
    const apiIds = info.scope?.kind === 'apis' ? info.scope.contractIds : [];
    if (info.scope?.kind === 'apis' && !apiIds.length) { originError.value = true; return; }
    window.dispatchEvent(new CustomEvent('apicc:revision', {detail:{ version, digest, apiIds }}));
  } catch { if (props.collaboration.publication === copy) originError.value = true; }
}
type PublicationRow = CollaborationStore['publications'][number];
const mockTarget = shallowRef<PublicationRow | null>(null);
const mockChange = computed(() => {
  const target = mockTarget.value;
  if (!target || !canManageKind('mock') || props.collaboration.publicationState !== 'loaded') return;
  return props.collaboration.publications.find(row => row === target && row.kind === 'mock');
});
watch(mockChange, current => { if (!current) mockTarget.value = null; }, { flush: 'sync' });
async function confirmMock() {
  const row = mockChange.value;
  mockTarget.value = null;
  if (row) await action(() => props.collaboration.setMock(row.id, !row.enabled, row.revision));
}
type GrantRow = CollaborationStore['grants'][number];
type GrantAction = 'rotate' | 'revoke';
const grantTarget = shallowRef<{ command: GrantAction; id: string; revision: number } | null>(null);
const confirmedRow = computed(() => {
  const target = grantTarget.value;
  if (!target || !canManage.value || props.collaboration.grantBusy) return;
  const row = grantRows.value.find(item => item.id === target.id && item.revision === target.revision);
  if (!row || row.publicationId !== props.collaboration.selectedPublicationId) return;
  if (target.command === 'rotate' && (!allowsRotation(row) || props.collaboration.grantPending)) return;
  return row;
});
function cancelGrantChange() { grantTarget.value = null; }
watch([() => props.collaboration.context, () => props.collaboration.selectedPublicationId, grantRows],
  cancelGrantChange, { flush: 'sync' });
watch(confirmedRow, row => { if (!row) cancelGrantChange(); }, { flush: 'sync' });

function hasKey(row: GrantRow) {
  return row.state === 'active' && row.expiresAt > Date.now() && props.collaboration.availableGrantId === row.id;
}
const trialGrant = computed(() => selectedPublication.value?.enabled && isMock.value ? grantRows.value.find(row =>
  row.purpose === 'call' && row.publicationId === selectedPublication.value?.id && hasKey(row)) : undefined);
const trialPath = ref('/'), trialMethod = ref<'GET'|'HEAD'|'POST'|'PUT'|'PATCH'|'DELETE'>('GET');
const trialResult = shallowRef<Awaited<ReturnType<CollaborationStore['tryMock']>>>();
const trialBusy = ref(false), trialFailed = ref(false);
watch(trialGrant, () => { trialResult.value = undefined; trialFailed.value = false; trialPath.value = '/'; trialMethod.value = 'GET'; });
async function runTrial() {
  const row = trialGrant.value;
  if (!row || trialBusy.value) return;
  trialResult.value = undefined; trialBusy.value = true; trialFailed.value = false;
  try {
    const result = await props.collaboration.tryMock({grantId:row.id, path:trialPath.value, method:trialMethod.value});
    if (row === trialGrant.value) trialResult.value = result;
  } catch { if (row === trialGrant.value) trialFailed.value = true; }
  finally { trialBusy.value = false; }
}
function allowsRotation(row: GrantRow) {
  return row.state === 'active' && row.expiresAt > Date.now() && !row.memberPath && (row.audience === 'external' || row.purpose === 'call');
}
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
  <section class="collaboration-panel online-surface" @keydown.esc="escape">
    <ConfirmDialog :z-index="1250" v-if="mockChange" open :danger="mockChange.enabled"
      :title="t(mockChange.enabled ? 'collaboration.disableMock' : 'collaboration.enableMock')"
      :confirm-text="t(mockChange.enabled ? 'collaboration.disableMock' : 'collaboration.enableMock')"
      @cancel="mockTarget = null" @confirm="confirmMock">
      <p>{{ t(mockChange.enabled ? 'collaboration.monitor.disable' : 'collaboration.monitor.enable',
        { id:mockChange.id, version:mockChange.version, policy:mockChange.policyRevision }) }}</p>
    </ConfirmDialog>
    <ConfirmDialog :z-index="1250" v-if="grantTarget && confirmedRow" open danger
      :title="t(grantTarget.command === 'rotate' ? 'collaboration.confirmRotate' : 'collaboration.confirmRevoke')"
      :confirm-text="t(grantTarget.command === 'rotate' ? 'collaboration.confirmRotate' : 'collaboration.confirmRevoke')"
      @cancel="cancelGrantChange" @confirm="confirmGrantChange">
      <p>{{ t(grantTarget.command === 'rotate' ? 'collaboration.rotatePrompt' : 'collaboration.revokePrompt',
        { publication: confirmedRow.publicationId, grant: confirmedRow.id }) }}</p>
      <p>{{ t('collaboration.revokeDetails', { user: confirmedRow.responsibleId, time: time(confirmedRow.expiresAt, locale) }) }}</p>
      <p v-if="grantTarget.command === 'revoke'">{{ t('collaboration.revokeHint') }}</p>
    </ConfirmDialog>
    <header class="collaboration-summary card">
      <div class="card-head">
        <h2>{{ t('collaboration.title') }}</h2>
        <div class="pill-row">
          <button v-if="collaboration.access?.capabilities.includes('audit.read')" data-testid="read-visits" @click="action(() => collaboration.readActivity())">{{ t('collaboration.monitor.visits') }}</button>
          <span v-if="accessRole" class="pill" :class="canManage ? 'pill-accent' : 'pill-info'"><SafetyCertificateOutlined aria-hidden="true" />{{ t('collaboration.permission') }} · {{ t("online.roles."+accessRole.toLowerCase()) }}</span>
        </div>
      </div>
      <button v-if="mayOpenPolicy" data-testid="open-sharing-policy" @click="action(() => collaboration.openPolicy())">{{ t('collaboration.policyRoute.open') }}</button>
      <p v-else-if="collaboration.access" class="muted">{{ t('collaboration.policyRoute.contact') }}</p>
      <dl class="fact-grid">
        <div class="fact"><dt>{{ t('collaboration.target') }}</dt><dd><strong v-if="projectName">{{ workspaceName }} / {{ projectName }} · </strong><span class="mono">{{ collaboration.context?.serverId }}</span><span class="fact-sep"> · </span><span class="mono num">{{ targetScope }}</span></dd></div>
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

    <CollaborationActivity :collaboration="collaboration" />
    <DocumentSharing v-if="editingScope && saved && project && canManageKind('document')" :collaboration="collaboration" :project="project" :saved="saved" :initial-scope="initialScope" :dirty="dirty" @close="editingScope = false" />
    <PublicationPreview :collaboration="collaboration" />
    <SharedHistoryPanel v-if="collaboration.access?.capabilities.includes('history.read')" :collaboration="collaboration" />

    <section class="collaboration-card card">
      <div class="card-head">
        <h3>{{ t('collaboration.fixedCopies') }}</h3>
        <div class="card-tools">
          <button v-if="revisionConflict && collaboration.selectedPublicationId" data-testid="refresh-collaboration" class="btn-secondary" @click="action(refreshRevisions)">{{ t('collaboration.refreshRevisions') }}</button>
          <select v-model="kindFilter" data-testid="filter-kind" :aria-label="t('collaboration.copyFacts.kind')" @change="refreshCopies">
            <option value="">{{ t('collaboration.copyFacts.all') }}</option>
            <option v-for="kind in ['document','report','debug-history','mock']" :key="kind" :value="kind">{{ t('collaboration.kindNames.'+kind) }}</option>
          </select>
          <template v-if="saved">
            <button v-for="kind in (['document','mock'] as const)" v-show="kind !== 'document' || !editingScope || !canManageKind(kind)" :disabled="!canManageKind(kind) || kind === 'document' && !project" :key="kind" class="btn-secondary" :data-testid="'preview-' + kind" @click="action(() => previewSaved(kind))">{{ t(kind === 'document' ? 'collaboration.chooseScope' : 'collaboration.previewKinds.' + kind) }}</button>
          </template>
          <button v-if="collaboration.publications.length" data-testid="load-publications" class="btn-primary" :disabled="collaboration.grantBusy" @click="refreshCopies">{{ t('collaboration.publications') }}</button>
          <span v-if="collaboration.availableGrantId" role="status">{{ locale.startsWith("en") ? "Refreshing ends one-time link copying." : "刷新后将无法再次复制本次的一次性链接。" }}</span>
        </div>
      </div>
      <div v-if="collaboration.publications.length" class="table-scroll">
        <table class="data-table">
          <thead><tr>
            <th>{{ t('collaboration.fixedCopies') }}</th>
            <th>{{ t('collaboration.kind') }}</th>
            <th class="num-cell">{{ t('collaboration.version') }}</th>
            <th>{{ t('collaboration.trust') }}</th>
            <th>{{ t('collaboration.externalAvailability') }}</th>
            <th class="action-cell"></th>
          </tr></thead>
          <tbody>
            <tr v-for="row in collaboration.publications" :key="row.id">
              <td class="publication-summary">
                <strong>{{ row.title ?? t('collaboration.kindNames.' + row.kind) }}</strong> · #{{ row.id }}
                <span v-if="row.apiCount !== undefined">{{ t('collaboration.copyFacts.apis',{count:row.apiCount}) }}</span>
                <span>{{ t('collaboration.copyFacts.source',{revision:row.source.revision}) }} · {{ t('collaboration.copyFacts.by',{id:row.createdBy}) }}</span>
                <time>{{ time(row.createdAt,locale) }}</time>
                <span v-if="row.activeExternalGrants !== undefined">{{ t('collaboration.copyFacts.grants',{count:row.activeExternalGrants}) }}</span>
              </td>
              <td>{{ t('collaboration.kindNames.' + row.kind) }}</td>
              <td class="num-cell">{{ row.version }}</td>
              <td>{{ t('collaboration.codes.' + row.trust) }}</td>
              <td><span class="pill" :class="row.enabled ? 'pill-pass' : 'pill-info'">{{ t(row.enabled ? 'collaboration.allowed' : 'collaboration.notAllowed') }}</span></td>
              <td class="action-cell">
                <div class="row-actions">
                  <button v-if="row.kind !== 'mock'" data-testid="read-publication" @click="readCopy($event, row.id)">{{ t('collaboration.readCopy') }}</button>
                  <button v-if="canManageKind(row.kind)" data-testid="manage-grants" @click="readCopy($event, row.id, true)">{{ t('collaboration.grants') }}</button>
                  <button v-if="row.kind === 'mock' && collaboration.access?.capabilities.includes('mock.logs.read')" data-testid="mock-logs" @click="action(() => collaboration.readActivity(row.id))">{{ t('collaboration.monitor.logs') }}</button>
                  <button v-if="row.kind === 'mock' && canManageKind(row.kind)" :data-testid="row.enabled ? 'mock-disable' : 'mock-enable'" :class="row.enabled ? 'btn-danger' : ''" @click="mockTarget = row">{{ t(row.enabled ? 'collaboration.disableMock' : 'collaboration.enableMock') }}</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty-state">
        <FileTextOutlined aria-hidden="true" />
        <p role="status">{{ t(kindFilter && collaboration.publicationState === 'loaded' ? 'collaboration.copyFacts.empty' : 'collaboration.directory.' + collaboration.publicationState) }}</p>
        <button data-testid="load-publications" class="btn-primary" @click="refreshCopies">{{ t('collaboration.publications') }}</button>
      </div>
      <button v-if="collaboration.publicationParents.length" data-testid="publications-prev" class="btn-secondary" @click="action(() => collaboration.previousPublications())">{{ t('collaboration.directory.back') }}</button>
      <button v-if="collaboration.publicationsCursor" data-testid="publications-next" class="btn-ghost card-foot" @click="action(() => collaboration.nextPublications())">{{ t('collaboration.nextPage') }}</button>
    </section>

    <section v-if="collaboration.publication && 'artifact' in collaboration.publication" class="collaboration-card card" data-testid="fixed-content" ref="detail" tabindex="-1">
      <header class="card-head">
        <h3>{{ collaboration.publication.artifact.title }}</h3>
        <button class="btn-ghost" @click="closeCopy">{{ t('collaboration.close') }}</button>
      </header>
      <p v-if="collaboration.publication.source.kind === 'document'">{{ t('collaboration.fixedRevision', { id: collaboration.publication.id, revision: collaboration.publication.source.revision, current: revisionLabel }) }}</p>
      <p v-else>{{ t('collaboration.origin.report') }}</p>
      <p v-if="originError" role="alert">{{ t('collaboration.origin.unavailable') }}</p>
      <button v-if="['document','server-report'].includes(collaboration.publication.source.kind)" type="button" data-testid="origin-saved" class="btn-secondary" @click="inspectDefinition">{{ t('collaboration.origin.saved') }}</button>
      <template v-if="['member-history','member-upload'].includes(collaboration.publication.source.kind)">
        <button data-testid="origin-upload" type="button" class="btn-secondary" :disabled="uploadStatus==='busy'" @click="readMemberUpload">{{ t('collaboration.uploadOrigin.open') }}</button>
        <button v-if="upload || uploadStatus" data-testid="upload-back" type="button" class="btn-ghost" @click="leaveUpload">{{ t('collaboration.origin.close') }}</button>
        <p v-if="uploadStatus && uploadStatus!=='busy'" role="status">{{ t('collaboration.uploadOrigin.' + uploadStatus) }}</p>
      </template>
      <section v-if="upload" data-testid="member-upload">
        <h4>{{ t('collaboration.uploadOrigin.title',{project:collaboration.context?.scope.projectId,id:upload.id}) }}</h4>
        <p>{{ t('collaboration.uploadOrigin.scope') }}</p>
        <label v-if="uploadLookup">
          {{ t('collaboration.uploadOrigin.lookup') }}
          <input readonly :value="uploadLookup" @focus="($event.target as HTMLInputElement).select()">
        </label>
        <CollaborationArtifact :artifact="upload.artifact" />
      </section>
      <CollaborationArtifact v-else :artifact="collaboration.publication.artifact" />
      <div class="card-tools">
        <button class="btn-secondary" data-testid="copy-member" @click="action(() => collaboration.copyMember())">{{ t('collaboration.copyMember') }}</button>
        <span v-if="collaboration.memberCopied" role="status">{{ t('collaboration.copiedMember') }}</span>
      </div>
    </section>

    <section class="collaboration-card card">
      <div class="card-head">
        <h3>{{ t('collaboration.grantDirectory') }}</h3>
        <span v-if="selectedPublication" class="chip"><span>{{ t('collaboration.kindNames.' + selectedPublication?.kind) }}</span><span class="mono"> · {{ selectedPublication?.id }}</span></span>
      </div>
      <p v-if="collaboration.selectedPublicationId" class="policy-hint">{{ t('collaboration.revokeHint') }}</p>
      <div v-if="collaboration.grantConstraints" class="policy-grid">
        <div v-for="(fact, code) in collaboration.grantConstraints" :key="code" class="policy-item">
          <span class="section-title">{{ t('collaboration.constraints.' + code) }}</span>
          <span class="policy-value num">{{ typeof fact.value === 'boolean' ? t(fact.value ? 'collaboration.allowed' : 'collaboration.notAllowed') : formatDuration(fact.value, locale) }}</span>
          <span class="muted">{{ t('collaboration.sources.' + fact.source) }}</span>
        </div>
      </div>
      <p v-if="collaboration.grantConstraints && (isMock || audience === 'external')" class="policy-hint">{{ t('collaboration.durationRange', { maximum: collaboration.grantConstraints.maxShareDurationMs.value }) }} · {{ t('collaboration.serverDurationStart') }}</p>
      <div v-if="collaboration.grantConstraints" class="grant-form">
        <label class="field"><span class="field-label">{{ t('collaboration.audience') }}</span><select v-model="audience" data-testid="grant-audience"><option value="members">{{ t('collaboration.members') }}</option><option value="external" :disabled="!collaboration.grantConstraints.externalSharingAllowed.value">{{ t('collaboration.external') }}</option></select></label>
        <template v-if="isMock || audience === 'external'">
        <label class="field"><span class="field-label">{{ t('collaboration.duration') }}</span><span class="field-control"><input v-model.number="displayedDuration" type="number" step="any" :min="60000 / unit" :max="collaboration.grantConstraints.maxShareDurationMs.value / unit" data-testid="grant-duration" />
          <select v-model.number="unit" :aria-label="t('collaboration.linkTools.unit')" data-testid="grant-unit">
            <option v-for="(factor, code) in units" :key="code" :value="factor">{{ t('collaboration.linkTools.' + code) }}</option>
          </select></span></label>
        <label v-if="!isMock" class="field field-check"><input v-model="download" :disabled="!collaboration.grantConstraints.externalDownloadAllowed.value" type="checkbox" /><span class="field-label">{{ t('collaboration.download') }}</span></label>
        <label v-if="!isMock" class="field field-check">
          <input v-model="confirmedContent" :disabled="!selectedCopy" data-testid="confirm-content" type="checkbox" />
          <span>{{ t('collaboration.confirmContent', { id: selectedPublication?.id }) }}</span>
        </label>
        <button class="btn-primary" :disabled="!mayIssue || collaboration.grantBusy || collaboration.grantPending" data-testid="create-grant" @click="action(createGrant)">{{ t('collaboration.createGrant') }}</button>
        </template>
        <p v-else>{{ t('collaboration.memberHint') }}</p>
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
              <td class="mono">{{ row.id }}<span class="row-note">{{ t('collaboration.linkTools.owner', { id: row.responsibleId }) }}</span></td>
              <td>{{ t('collaboration.purposeNames.' + row.purpose) }}</td>
              <td>{{ t(row.audience === 'external' ? 'collaboration.external' : 'collaboration.members') }}</td>
              <td>
                <span class="pill" :class="row.state === 'active' ? 'pill-pass' : 'pill-fail'">{{ label(row.state) }}</span>
                <span v-if="row.purpose === 'call' && row.audience === 'members'" class="row-note">{{ t('collaboration.linkTools.identity') }}</span>
                <span v-if="row.state === 'active' && !hasKey(row) && allowsRotation(row)" class="row-note">{{ t('collaboration.linkTools.regenerate') }}</span>
                <span v-if="collaboration.copiedGrantId === row.id" role="status">{{ t('collaboration.linkTools.copied') }}</span>
                <span v-if="row.reason" class="row-note muted">{{ label(row.reason) }}</span>
                <p v-if="row.state !== 'active'" class="row-note">{{ t('collaboration.inactiveGrant') }}</p>
              </td>
              <td class="num">{{ time(row.expiresAt, locale) }}</td>
              <td data-testid="grant-download-state">
                {{ describeGrantDownload(grantDownloadFacts(row,!!selectedPublication?.enabled,collaboration.grantConstraints),locale.startsWith('en')) }}
                <span v-if="grantDownloadFacts(row,!!selectedPublication?.enabled,collaboration.grantConstraints).source" class="row-note">
                  {{ t('collaboration.sources.'+grantDownloadFacts(row,!!selectedPublication?.enabled,collaboration.grantConstraints).source) }}
                </span>
              </td>
              <td class="num-cell">{{ row.revision }}</td>
              <td class="action-cell">
                <div class="row-actions">
                  <button v-for="command in (['copy','rotate','revoke'] as const)" :key="command" :class="command === 'revoke' ? 'btn-danger' : ''" :disabled="command === 'copy' ? !hasKey(row) : !canManage || collaboration.grantBusy || command === 'revoke' && row.reason === 'revoked' || command === 'rotate' && (!allowsRotation(row) || collaboration.grantPending)" :data-testid="command + '-grant'" @click="requestGrantAction(command, row)">{{ t('collaboration.' + command) }}</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty-state">
        <KeyOutlined aria-hidden="true" />
        <p role="status">{{ t(collaboration.grantState === 'unread' ? 'collaboration.emptyGrants' : 'collaboration.directory.' + collaboration.grantState) }}</p>
        <button v-if="collaboration.selectedPublicationId && collaboration.grantState !== 'loading'" class="btn-secondary" data-testid="retry-grants" @click="action(() => collaboration.loadGrants(collaboration.selectedPublicationId))">{{ t('collaboration.refreshGrants') }}</button>
      </div>
      <section v-if="trialGrant" class="mock-trial">
        <h4>{{ t('collaboration.trial.title', {id:trialGrant.id}) }}</h4>
        <p>{{ t('collaboration.trial.limit') }}</p>
        <p v-if="trialGrant.audience === 'members'">{{ t('collaboration.trial.member') }}</p>
        <div class="card-tools">
          <select v-model="trialMethod" :aria-label="t('collaboration.method')" :disabled="trialBusy">
            <option v-for="method in ['GET','HEAD','POST','PUT','PATCH','DELETE']" :key="method">{{ method }}</option>
          </select>
          <input v-model="trialPath" :disabled="trialBusy" data-testid="try-mock-path" :aria-label="t('collaboration.path')" placeholder="/orders" />
          <button data-testid="try-mock" :disabled="trialBusy" @click="runTrial">{{ t('collaboration.trial.run') }}</button>
        </div>
        <template v-if="trialResult">
          <strong>HTTP {{ trialResult.status }}</strong>
          <p v-if="trialResult.omitted">{{ t('collaboration.trial.omitted') }}</p>
          <pre v-else class="mock-body">{{ trialResult.body }}</pre>
        </template>
        <p v-if="trialFailed" role="alert">{{ t('collaboration.trial.failed') }}</p>
      </section>
      <button v-if="collaboration.grantParents.length" data-testid="grants-prev" class="btn-secondary" @click="action(() => collaboration.previousGrants())">{{ t('collaboration.directory.back') }}</button>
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
[data-testid="fixed-content"],.publication-preview{max-height:68vh;overflow:auto;overscroll-behavior:contain}
.table-scroll{max-height:26rem}
.data-table th,.data-table td{padding:5px 10px;vertical-align:middle}
.data-table td{overflow-wrap:anywhere}
.num-cell{text-align:right;white-space:nowrap}
.action-cell{text-align:right;white-space:nowrap}
.publication-summary{min-width:14rem;max-width:28rem;white-space:normal;overflow-wrap:anywhere}
.publication-summary span,.publication-summary time{display:block;color:var(--text-muted);font-size:var(--font-size-sm)}
.mock-body{max-height:14rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.row-actions{display:flex;gap:6px;justify-content:flex-end}
.row-actions button{min-height:24px;padding:2px 8px;font-size:var(--font-size-sm);opacity:1;transition:opacity var(--dur-fast) var(--ease-std),border-color var(--dur-fast) var(--ease-std),background-color var(--dur-fast) var(--ease-std),color var(--dur-fast) var(--ease-std)}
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
