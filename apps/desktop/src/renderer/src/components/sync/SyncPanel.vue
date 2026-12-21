<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckCircleOutlined, ClockCircleOutlined, CloseOutlined, CloudServerOutlined, DesktopOutlined, InboxOutlined, LoadingOutlined, SearchOutlined, WarningOutlined } from '@ant-design/icons-vue';
import { defaultSyncPolicyValues, type SyncSource, type SyncPolicyValues } from '@apicc/core/sync/shared';
import type { ApiccApi } from '../../../../shared/types.js';
import type { createSynchronizationStore } from '../../stores/synchronization.js';
import SyncSourceForm from './SyncSourceForm.vue';
import SyncDiffView from './SyncDiffView.vue';
import SyncHistory from './SyncHistory.vue';
import { utcTime, shortIdentity, readableReason, policyFields } from './presentation.js';
import '../../styles/sync-presentation.css';
import OperationsLocator from '../OperationsLocator.vue';
import {parseLocation,type SyncLocation} from '../../stores/operationsLocation.js';
const props = defineProps<{ store: ReturnType<typeof createSynchronizationStore>; modules?: { id: string; name: string }[]; api?: ApiccApi; contractProjectId?: string; readOnly?: boolean }>();
const emit = defineEmits<{ close: [] }>();
let actionEpoch = 0;
const scrollArea = ref<HTMLElement>();
function navigateTo(id: 'sync-sources' | 'sync-diff' | 'sync-history' | 'sync-settings') {
  const area = scrollArea.value, target = area?.querySelector<HTMLElement>(`#${id}`);
  if (!area || !target) return;
  target.focus({ preventScroll: true });
  area.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 10), behavior: 'smooth' });
}
const { t, te, locale } = useI18n(); const search = ref(''), searchInput = ref<HTMLInputElement>(), editing = ref('');
const savingSource = ref(false);
let sourceSaveOwner: object | null = null;
let sourceTrigger: HTMLElement | null = null;
function openSourceEditor(kind: 'new' | 'edit', event: MouseEvent) { sourceTrigger = event.currentTarget as HTMLElement; editing.value = kind; }
async function closeSourceEditor() { editing.value = ''; await nextTick(); if (sourceTrigger?.isConnected) sourceTrigger.focus(); }
const policyDraft = reactive<SyncPolicyValues>({ ...defaultSyncPolicyValues }), redirects = ref(5);
const rule = reactive<SyncSource['schedule']['rule']>({ kind: 'cron', expression: '0 0 * * * *', timeZone: 'UTC', dstOverlap: 'first' });
watch(() => props.store.settings, value => { if (value) { Object.assign(policyDraft, value.policy); redirects.value = value.maxRedirects; } }, { immediate: true });
watch(() => props.store.schedule, value => { if (value) Object.assign(rule, value.rule); }, { immediate: true });
watch(locale, value => { props.store.locale = value === 'en' ? 'en' : 'zh-CN'; }, { immediate: true });
watch(() => props.store.scope, () => { sourceSaveOwner = null; savingSource.value = false; actionEpoch++; editing.value = ''; search.value = ''; if (props.store.visible) void props.store.load(); }, { flush: 'sync' });
watch(() => props.store.sourceId, () => { actionEpoch++; editing.value = ''; });
watch(editing, () => { actionEpoch++; });
onMounted(() => { props.store.setVisible(true); if (props.store.scope) void props.store.load(); });
onBeforeUnmount(() => { actionEpoch++; props.store.setVisible(false); });
const sources = computed(() => props.store.sources.filter(s => !search.value || [s.id, s.kind, s.kind === 'url' ? s.url : s.repositoryUrl].join(' ').toLowerCase().includes(search.value.toLowerCase())));
const can = (capability: string) => props.store.scope?.kind === 'local' ? !props.readOnly : !!props.store.capabilities?.includes(capability);
const reason = (code: string) => readableReason(code, t, te);
const trOps=(zh:string,en:string)=>locale.value==='en'?en:zh;
const linked=ref<SyncLocation>(),priorSource=ref(''),review=ref(false);
watch(()=>[props.store.scope,props.store.sourceId,props.store.selectedSource?.revision],()=>{
  linked.value=undefined;review.value=false;
},{flush:'sync'});
async function locateFault(value:string){
  if(props.store.scope?.kind!=='online'||editing.value||savingSource.value)return false;
  const target=parseLocation(value,props.store.scope.context),previous=props.store.sourceId;
  if(target?.kind!=='sync'||!await props.store.locateFailure(target))return false;
  linked.value=target;priorSource.value=previous;search.value='';
  await nextTick();navigateTo('sync-sources');return true;
}
function closeLocation(){
  linked.value=undefined;review.value=false;
  if(priorSource.value&&props.store.sources.some(s=>s.id===priorSource.value))props.store.selectSource(priorSource.value);
}
function requestCheck(){
  const status=props.store.checkStatus;
  if(props.store.scope?.kind==='online'&&(linked.value||status?.state==='failed'||status?.state==='lost'||props.store.candidate))review.value=true;
  else void props.store.check();
}
function clear() { search.value = ''; searchInput.value?.focus(); }
async function action(operation: () => Promise<unknown>): Promise<boolean> { const owner = actionEpoch; try { await operation(); return owner === actionEpoch; } catch (cause) { if (owner === actionEpoch) props.store.error = cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string' ? cause.code : cause instanceof Error ? cause.message : 'SYNC_REQUEST_FAILED'; return false; } }
async function saveSource(source: SyncSource, revision: string) {
  if (savingSource.value) return;
  const owner = {}; sourceSaveOwner = owner; savingSource.value = true;
  try { if (await action(() => props.store.saveSource(source, revision))) editing.value = ''; }
  finally { if (sourceSaveOwner === owner) { sourceSaveOwner = null; savingSource.value = false; } }
}
const fieldValue = (value: number | undefined, unit: string) => value === undefined ? t('sync.inherited') : `${value.toLocaleString(locale.value)} ${t('sync.' + unit)}${unit === 'bytes' ? ` (${Number((value / 1048576).toFixed(3))} MiB)` : ''}`;
const sourceAddress = (source: SyncSource) => source.kind === 'url' ? source.url : source.repositoryUrl;
const kindLabel = (source: SyncSource) => source.kind === 'url' ? 'URL' : source.kind === 'git-https' ? 'Git HTTPS' : 'Git SSH';
const moduleName = (id: string) => props.modules?.find(module => module.id === id)?.name ?? id;
const checkState = computed(() => props.store.scope?.kind === 'local'
  ? (props.store.localCheckId ? 'running' : props.store.localCheckOutcome)
  : props.store.checkStatus?.state ?? '');
const stateTone = (state: string) => state === 'succeeded' ? 'is-pass' : state === 'failed' || state === 'lost' ? 'is-fail' : state === 'cancelled' || !state ? 'is-muted' : 'is-info';
const checkTone = computed(() => stateTone(checkState.value));
const checkLabel = computed(() => checkState.value ? t('sync.' + checkState.value) : t('sync.notCollected'));
</script>
<template>
  <section class="sync-panel" data-testid="sync-panel" role="region" tabindex="-1" :aria-label="t('sync.title')">
    <header class="sync-fixed">
      <div class="sync-heading">
        <h2>{{ t('sync.title') }}</h2>
        <button type="button" @click="emit('close')"><CloseOutlined /> {{ t('sync.close') }}</button>
      </div>
      <div class="sync-overview">
        <div class="sync-tile">
          <span class="sync-tile-label">{{ t('sync.location') }}</span>
          <span class="sync-pill" :class="store.scope?.kind === 'online' ? 'is-info' : 'is-muted'"><CloudServerOutlined v-if="store.scope?.kind === 'online'" /><DesktopOutlined v-else /> {{ t(store.scope?.kind === 'online' ? 'sync.online' : 'sync.local') }}</span>
        </div>
        <div class="sync-tile">
          <span class="sync-tile-label">{{ t('sync.sources') }}</span>
          <span v-if="store.selectedSource" class="sync-tile-value"><span class="sync-kind">{{ kindLabel(store.selectedSource) }}</span><span class="sync-mono sync-ellipsis" :title="sourceAddress(store.selectedSource)">{{ sourceAddress(store.selectedSource) }}</span></span>
          <span v-else class="sync-tile-empty">{{ t('sync.noSources') }}</span>
        </div>
        <div class="sync-tile">
          <span class="sync-tile-label">{{ t('sync.checkState') }}</span>
          <span class="sync-pill" data-testid="sync-check-state" :class="checkTone"><CheckCircleOutlined v-if="checkTone === 'is-pass'" /><WarningOutlined v-else-if="checkTone === 'is-fail'" /><ClockCircleOutlined v-else-if="checkTone === 'is-info'" /> {{ checkLabel }}</span>
        </div>
        <div class="sync-tile">
          <span class="sync-tile-label">{{ t('sync.settings') }}</span>
          <span v-if="store.policy" class="sync-tile-value sync-mono">{{ t('sync.revision') }} {{ store.policy.saved.revision }} · {{ t('sync.workspace') }} {{ store.policy.workspaceRevision }}</span>
          <span v-else-if="store.settings" class="sync-tile-value sync-mono">{{ t('sync.revision') }} {{ store.settings.revision ?? '0' }} · {{ t('sync.maxRedirects') }} {{ store.settings.maxRedirects }}</span>
          <span v-else class="sync-tile-empty">{{ t('sync.notCollected') }}</span>
          <span v-if="store.policy?.status === 'invalid'" class="sync-tile-warn"><WarningOutlined /> {{ t('sync.invalidPolicy') }}</span>
        </div>
      </div>
      <div class="sync-context"><details data-testid="sync-context-help"><summary>{{ t('editorActions.help') }}</summary><p>{{ t(store.scope?.kind === 'online' ? 'sync.onlineNote' : 'sync.localNote') }}</p><p v-if="store.scope?.kind === 'local'">{{ t('sync.approvalScope') }}</p></details></div>
      <OperationsLocator v-if="store.scope?.kind==='online'" :scope="JSON.stringify(store.scope.context)" :locate="locateFault"
        :disabled="store.busy||store.applying||!!editing||savingSource||!!store.decisions.length"/>
      <div class="sync-toolbar">
        <div class="sync-search"><SearchOutlined class="sync-search-icon" /><input ref="searchInput" v-model="search" data-testid="sync-search" :aria-label="t('sync.search')" :placeholder="t('sync.search')" /></div>
        <button type="button" data-testid="sync-clear" :disabled="!search" @click="clear">{{ t('sync.clear') }}</button>
        <button type="button" data-testid="sync-refresh" :disabled="store.busy" @click="store.refresh()"><LoadingOutlined v-if="store.busy" /> {{ t('sync.refresh') }}</button>
      </div>
      <nav :aria-label="t('sync.sectionNavigation')"><a href="#sync-sources" @click.prevent="navigateTo('sync-sources')">{{ t('sync.sources') }}</a><a v-if="store.candidate" href="#sync-diff" @click.prevent="navigateTo('sync-diff')">{{ t('sync.viewCurrent') }}</a><a href="#sync-history" @click.prevent="navigateTo('sync-history')">{{ t('sync.history') }}</a><a href="#sync-settings" @click.prevent="navigateTo('sync-settings')">{{ t('sync.settings') }}</a></nav>
      <p v-if="store.error" class="sync-alert" role="alert">{{ reason(store.error) }}</p><p v-if="store.persistenceError" class="sync-alert" role="alert">{{ reason(store.persistenceError) }}</p>
    </header>
    <div ref="scrollArea" class="sync-scroll" style="overflow-y:auto">
      <section id="sync-sources" tabindex="-1">
        <div class="sync-card-head"><h3>{{ t('sync.sources') }}</h3><span class="sync-count">{{ sources.length }}</span>
          <div class="sync-card-actions"><button type="button" :disabled="!can('sync.manage') || savingSource" @click="openSourceEditor('new', $event)">{{ t('sync.newSource') }}</button></div></div>
        <div v-if="!store.sources.length" class="sync-empty"><InboxOutlined class="sync-empty-icon" /><p>{{ t('sync.noSources') }}</p></div>
        <div v-else-if="!sources.length" class="sync-empty"><InboxOutlined class="sync-empty-icon" /><p data-testid="sync-source-empty" role="status">{{ t('sync.noMatchingSources') }}</p></div>
        <ul class="sync-source-list"><li v-for="source in sources" :key="source.id"><button type="button" :aria-pressed="store.sourceId === source.id" :disabled="savingSource" @click="store.selectSource(source.id)"><span class="sync-kind">{{ kindLabel(source) }}</span><span class="sync-source-address sync-mono" :title="sourceAddress(source)">{{ sourceAddress(source) }}</span><span class="sync-source-revision sync-num">{{ t('sync.sourceRevision') }} {{ source.revision }}</span></button></li></ul>
        <template v-if="store.selectedSource">
          <div class="sync-selected">
            <dl class="sync-key-values"><dt>{{ t('sync.sourceId') }}</dt><dd class="sync-mono">{{ store.selectedSource.id }}</dd><dt>{{ t('sync.module') }}</dt><dd>{{ moduleName(store.selectedSource.moduleId) }}</dd></dl>
            <div class="sync-card-actions">
              <button type="button" data-testid="sync-edit-source" :disabled="!can('sync.manage') || savingSource" @click="openSourceEditor('edit', $event)">{{ t('sync.editSource') }}</button>
              <button type="button" class="is-primary" data-testid="sync-check" :disabled="store.busy || !can('sync.check') || store.policy?.status === 'invalid'" @click="requestCheck">{{ t('sync.check') }}</button>
              <button v-if="store.localCheckId || store.checkStatus && ['queued','running','waiting','cancelling'].includes(store.checkStatus.state)" type="button" class="is-danger" @click="action(() => store.cancel())">{{ t('sync.cancel') }}</button>
            </div>
            <div v-if="linked" class="sync-card-actions" data-testid="sync-recovery">
              <span>{{trOps('原失败记录','Failed check')}} {{linked.check}} · {{trOps('修订','Revision')}} {{linked.revision}}</span>
              <button type="button" :disabled="store.busy||store.applying||!!store.decisions.length" @click="closeLocation">{{trOps('关闭定位','Close location')}}</button>
            </div>
            <div v-if="review" class="sync-card-actions">
              <span>{{trOps('重新检查将替换当前差异，不会应用变更。','Recheck replaces the current diff without applying changes.')}}</span>
              <button type="button" data-testid="sync-retry-cancel" @click="review=false">{{trOps('取消','Cancel')}}</button>
              <button type="button" data-testid="sync-retry-confirm" :disabled="store.busy||store.applying||!can('sync.check')||store.policy?.status==='invalid'||!!store.lookup?.current" @click="review=false;store.check()">{{trOps('确认检查','Confirm check')}}</button>
            </div>
            <p v-if="!can('sync.check')" class="sync-note">{{ t('sync.noAccess') }}</p>
          </div>
        </template>
        <SyncSourceForm v-if="editing && store.scope" :key="editing + store.sourceId" :saving-source="savingSource" :source="editing === 'new' ? null : store.selectedSource" :modules="modules ?? []" :scope="store.scope" :materials="store.materials" :api="api" :contract-project-id="contractProjectId" :disabled="!can('sync.manage')" :can-manage-materials="can('credential.manage')" @cancel="closeSourceEditor" @save="saveSource" @material-saved="store.load()" />
        <section v-if="store.checkStatus" class="sync-check-status">
          <div class="sync-card-head"><h4>{{ t('sync.checkState') }}</h4><span class="sync-pill" :class="checkTone">{{ t('sync.' + store.checkStatus.state) }}</span>
            <div class="sync-card-actions"><button type="button" @click="store.readCheck()">{{ t('sync.refresh') }}</button></div></div>
          <p v-if="store.checkStatus.reasonCode" class="sync-reason">{{ reason(store.checkStatus.reasonCode) }}</p>
          <p v-if="store.checkStatus.detailCode" class="sync-reason">{{ reason(store.checkStatus.detailCode) }}</p>
          <dl class="sync-key-values"><dt>{{ t('sync.created') }}</dt><dd><time :title="String(store.checkStatus.createdAtMs)">{{ utcTime(store.checkStatus.createdAtMs) }}</time></dd><dt>{{ t('sync.completed') }}</dt><dd><time :title="String(store.checkStatus.completedAtMs)">{{ utcTime(store.checkStatus.completedAtMs) ?? t('sync.pending') }}</time></dd></dl>
        </section>
        <dl v-if="store.lookup" class="sync-key-values"><dt>{{ t('sync.latestAttempt') }}</dt><dd>{{ utcTime(store.lookup.latestAttempt?.createdAtMs) ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.latestSuccess') }}</dt><dd>{{ utcTime(store.lookup.latestSuccess?.completedAtMs) ?? t('sync.notCollected') }}</dd></dl>
      </section>
      <section id="sync-diff" tabindex="-1">
        <div class="sync-card-head"><h3>{{ t('sync.diff') }}</h3></div>
        <p v-if="store.candidateSuperseded" class="sync-alert" data-testid="sync-apply-reason" role="status">{{ reason('SYNC_CANDIDATE_SUPERSEDED') }}</p>
        <SyncDiffView v-if="store.candidate" :view="store.candidate" :decisions="store.decisions" :search="search" :details="store.fixedDetails" :detail-change-id="store.detailChangeId" :detail-busy="store.detailBusy" :detail-errors="store.detailErrors" @decide="store.decide" @detail="store.loadDetail" @reader="store.selectDetailChange" />
        <div v-else class="sync-empty"><InboxOutlined class="sync-empty-icon" /><p>{{ t('sync.noCandidate') }}</p></div>
        <div class="sync-apply-bar">
          <label v-if="store.decisions.some(d => d.decision === 'keep-current')" class="sync-confirm"><input v-model="store.keepConfirmed" type="checkbox" data-testid="sync-keep-confirm" />{{ t('sync.keepConfirm') }}</label>
          <p v-if="store.blockReason && !store.candidateSuperseded" class="sync-alert" data-testid="sync-apply-reason">{{ reason(store.blockReason) }}</p>
          <button type="button" class="is-primary" data-testid="sync-apply" :disabled="!!store.blockReason || !can('sync.apply')" @click="action(() => store.apply())">{{ t('sync.apply') }}</button>
        </div>
      </section>
      <section v-if="store.intentId">
        <div class="sync-card-head"><h3>{{ t('sync.receipt') }}</h3><span class="sync-pill" :class="store.receipt ? 'is-pass' : 'is-warn'">{{ store.receipt ? t('sync.committed') : t('sync.pending') }}</span></div>
        <dl class="sync-key-values"><dt>{{ t('sync.receiptSource') }}</dt><dd class="sync-mono">{{ store.intentSourceId }}</dd><dt>{{ t('sync.intent') }}</dt><dd class="sync-mono">{{ store.intentId }}</dd><template v-if="store.receipt"><dt>{{ t('sync.actor') }}</dt><dd>{{ store.receipt.actor.name }}</dd><dt>{{ t('sync.completed') }}</dt><dd>{{ utcTime(store.receipt.completedAtMs) }}</dd><dt>{{ t('sync.definition') }}</dt><dd class="sync-mono">{{ shortIdentity(store.receipt.afterStamp.definitionRevision) }}</dd></template></dl>
        <div class="sync-card-actions"><button v-if="!store.receipt" type="button" @click="store.reconcile()">{{ t('sync.reconcile') }}</button></div>
        <p v-if="store.refreshError" class="sync-alert" role="alert">{{ t('sync.refreshFailed') }} {{ reason(store.refreshError) }}</p>
      </section>
      <div id="sync-history" tabindex="-1"><SyncHistory :entries="store.history" :search="search" :disabled="store.applying || !can('sync.apply')" @rollback="entry => action(() => store.rollback(entry))" /></div>
      <section>
        <div class="sync-card-head"><h3>{{ t('sync.schedule') }}</h3></div>
        <p class="sync-note">{{ t('sync.scheduleOnlyChecks') }}</p>
        <p v-if="store.scope?.kind === 'local'" class="sync-note">{{ t('sync.scheduleLocal') }}</p>
        <template v-else-if="store.schedule">
          <div class="sync-schedule-status"><span class="sync-pill" :class="store.schedule.pausedReasonCode ? 'is-warn' : store.schedule.enabled ? 'is-pass' : 'is-muted'">{{ store.schedule.pausedReasonCode ? t('sync.paused') : t(store.schedule.enabled ? 'sync.enabled' : 'sync.disabled') }}</span><span v-if="store.schedule.pausedReasonCode" class="sync-reason">{{ reason(store.schedule.pausedReasonCode) }}</span></div>
          <dl class="sync-key-values"><dt>{{ t('sync.subject') }}</dt><dd>{{ store.schedule.subjectUserId ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.generation') }}</dt><dd class="sync-num">{{ store.schedule.generation }}</dd></dl>
          <p v-if="store.scope?.kind === 'online' && store.schedule.subjectUserId !== store.scope.context.ownerId" class="sync-note">{{ t('sync.authorizeAs', { id: store.scope.context.ownerId }) }}</p>
          <p class="sync-note">{{ t('sync.nextNotCalculated') }}</p>
          <div class="sync-field-grid">
            <label class="sync-field">{{ t('sync.cron') }}<input v-model="rule.expression" /></label>
            <label class="sync-field">{{ t('sync.timeZone') }}<input v-model="rule.timeZone" /></label>
            <label class="sync-field">{{ t('sync.overlap') }}<select v-model="rule.dstOverlap"><option value="first">{{ t('sync.first') }}</option><option value="both">{{ t('sync.both') }}</option></select></label>
          </div>
          <div class="sync-card-actions">
            <button type="button" class="is-primary" :disabled="store.scheduleBusy || !can('sync.manage') || !can('sync.check')" @click="store.saveSchedule(true, { ...rule })">{{ t(store.schedule.enabled ? 'sync.reauthorize' : 'sync.authorize') }}</button>
            <button type="button" :disabled="store.scheduleBusy || !can('sync.manage') || !can('sync.check')" @click="store.saveSchedule(false, { ...rule })">{{ t('sync.disableSchedule') }}</button>
            <button type="button" @click="action(() => store.previewSchedule({ ...rule }))">{{ t('sync.previewSchedule') }}</button>
          </div>
          <p v-if="store.scheduleError" class="sync-alert" role="alert">{{ reason(store.scheduleError) }}</p>
          <ol v-if="store.preview" class="sync-preview"><li v-for="candidate in store.preview.candidates" :key="candidate.plannedAtUtc"><time :title="candidate.plannedAtUtc">{{ utcTime(candidate.plannedAtUtc) }}</time> · {{ candidate.localTime }} {{ candidate.offset }}</li></ol>
          <p v-for="notice in store.preview?.notices ?? []" :key="notice" class="sync-note">{{ reason(notice) }}</p>
          <section v-if="store.schedule.lastOccurrence" class="sync-last-occurrence"><h4>{{ t('sync.lastOccurrence') }}</h4>
            <div class="sync-schedule-status"><span class="sync-pill is-muted">{{ t('sync.' + store.schedule.lastOccurrence.associationState) }}</span><span class="sync-pill" :class="stateTone(store.schedule.lastOccurrence.state)">{{ t('sync.' + store.schedule.lastOccurrence.state) }}</span></div>
            <p><time :title="store.schedule.lastOccurrence.plannedAtUtc">{{ utcTime(store.schedule.lastOccurrence.plannedAtUtc) }}</time></p>
            <dl class="sync-key-values"><dt>{{ t('sync.dueCount') }}</dt><dd class="sync-num">{{ store.schedule.lastOccurrence.coalescedDueCount ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.requestedSubject') }}</dt><dd class="sync-num">{{ store.schedule.lastOccurrence.requestedSubjectUserId ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.executedSubject') }}</dt><dd class="sync-num">{{ store.schedule.lastOccurrence.executedSubjectUserId ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.window') }}</dt><dd>{{ utcTime(store.schedule.lastOccurrence.evaluatedAfterUtc) ?? t('sync.notCollected') }} → {{ utcTime(store.schedule.lastOccurrence.evaluatedThroughUtc) ?? t('sync.notCollected') }}</dd></dl>
            <p v-if="store.schedule.lastOccurrence.missedBeforeWindow" class="sync-note">{{ t('sync.missedWindow') }}</p>
            <div class="sync-card-actions"><button v-if="store.schedule.lastOccurrence.checkId" type="button" @click="store.readCheck(store.schedule!.lastOccurrence!.checkId!)">{{ t('sync.checkState') }}</button></div>
          </section>
        </template>
      </section>
      <section id="sync-settings" tabindex="-1">
        <div class="sync-card-head"><h3>{{ t('sync.settings') }}</h3></div>
        <p class="sync-note">{{ t('sync.nextCheck') }}</p>
        <p v-if="store.policy?.status === 'invalid'" class="sync-alert" role="alert"><WarningOutlined /> {{ t('sync.invalidPolicy') }}</p>
        <template v-if="store.settings">
          <div class="sync-tool-list">
            <div v-if="store.settings.git === 'missing'" class="sync-tool-row"><span class="sync-pill is-warn"><WarningOutlined /> {{ t('sync.gitMissing') }}</span><button type="button" @click="action(() => store.configureTool('git'))">{{ t('sync.selectGit') }}</button></div>
            <div v-if="store.settings.ssh === 'missing'" class="sync-tool-row"><span class="sync-pill is-warn"><WarningOutlined /> {{ t('sync.sshMissing') }}</span><button type="button" @click="action(() => store.configureTool('ssh'))">{{ t('sync.selectSsh') }}</button></div>
          </div>
          <label class="sync-field sync-field-inline">{{ t('sync.maxRedirects') }} (0–20)<input v-model.number="redirects" type="number" min="0" max="20" /></label>
          <p class="sync-note sync-mono">{{ t('sync.revision') }}: {{ store.settings.revision ?? '0' }}</p>
        </template>
        <p v-if="store.policy" class="sync-note sync-mono">{{ t('sync.revision') }}: {{ store.policy.saved.revision }} · {{ t('sync.workspace') }}: {{ store.policy.workspaceRevision }} · RPC {{ store.policy.deploymentLimits.maxWireBytes.toLocaleString() }} {{ t('sync.bytes') }}</p>
        <div class="sync-table-scroll"><table v-if="store.settings || store.policy"><thead><tr><th>{{ t('sync.settings') }}</th><th>{{ t('sync.default') }}</th><th>{{ t('sync.saved') }}</th><th>{{ t('sync.effective') }}</th><th>{{ t('sync.provenance') }}</th><th>{{ t('sync.constraint') }}</th></tr></thead><tbody><tr v-for="field in policyFields" :key="field.key"><th scope="row">{{ t('sync.policyFields.' + field.key) }}</th><td class="sync-num">{{ fieldValue(defaultSyncPolicyValues[field.key], field.unit) }}</td><td><label v-if="store.settings"><span class="sync-sr-only">{{ t('sync.policyFields.' + field.key) }} · {{ t('sync.' + field.unit) }}</span><input v-model.number="policyDraft[field.key]" type="number" :min="field.min" :max="field.max" step="1" /></label><span v-else class="sync-num">{{ fieldValue(store.policy?.saved[field.key], field.unit) }}</span></td><td class="sync-num">{{ store.settings ? fieldValue(store.settings.policy[field.key], field.unit) : store.policy?.effective ? fieldValue(store.policy.effective.policy[field.key], field.unit) : t('sync.unavailable') }}</td><td><span class="sync-pill is-muted">{{ store.settings ? t(store.settings.revision && store.settings.revision !== '0' ? 'sync.local' : 'sync.default') : store.policy?.effective ? t('sync.' + store.policy.effective.sources[field.key]) : t('sync.unavailable') }}</span></td><td class="sync-num">{{ fieldValue(field.min, field.unit) }} – {{ fieldValue(field.max, field.unit) }}<span v-if="store.policy?.deploymentCeilings[field.key] !== undefined"> · {{ t('sync.deployment') }}: {{ fieldValue(store.policy?.deploymentCeilings[field.key], field.unit) }}</span></td></tr></tbody></table></div>
        <div class="sync-card-actions"><button v-if="store.settings" type="button" class="is-primary" :disabled="!!readOnly" @click="action(() => store.saveSettings({ maxRedirects: redirects, policy: { ...policyDraft } }))">{{ t('sync.saveSettings') }}</button></div>
      </section>
    </div>
  </section>
</template>
