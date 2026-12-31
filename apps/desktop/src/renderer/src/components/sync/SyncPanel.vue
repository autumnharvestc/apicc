<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckCircleOutlined, ClockCircleOutlined, CloseOutlined, CloudServerOutlined, DesktopOutlined, InboxOutlined, LoadingOutlined, SearchOutlined, WarningOutlined } from '@ant-design/icons-vue';
import { presentSyncCandidate, defaultSyncPolicyValues, type SyncSource, type SyncDecisions, type SyncPolicyValues } from '@apitern/core/sync/shared';
import type { ApiccApi } from '../../../../shared/types.js';
import type { createSynchronizationStore } from '../../stores/synchronization.js';
import SyncBindingActions from './SyncBindingActions.vue';
import SyncSourceForm from './SyncSourceForm.vue';
import SyncDiffView from './SyncDiffView.vue';
import SyncHistory from './SyncHistory.vue';
import { syncActor, apiRoute, changeLabel, safeToAccept, matchesChange, utcTime, shortIdentity, readableReason, policyFields } from './presentation.js';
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
  area.scrollTo?.({ top: Math.max(0, target.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 10), behavior: 'smooth' });
}
const { t, te, locale } = useI18n(); const search = ref(''), searchInput = ref<HTMLInputElement>(), editing = ref('');
const savingSource = ref(false), savingMaterial = ref(false), changedMaterial = ref(false);
const draftId = computed(() => editing.value === 'new' ? 'new' : props.store.sourceId);
const diffSearch = ref(''), historySearch = ref(''), allHistory = ref(false);
const bindings = ref<InstanceType<typeof SyncBindingActions>>();
const conflictsOnly = ref(false);
type Choices = SyncDecisions['entries'];
const undoStack = ref<Choices[]>([]);
const revisionIntent = ref('');
const revisionMissing = computed(() => revisionIntent.value && !props.store.busy && !props.store.history.some(row => row.intentId === revisionIntent.value));
function locateRevision(event: Event) {
  const id: unknown = (event as CustomEvent).detail?.intentId;
  if (typeof id !== 'string' || !id) return;
  resetConfirmations();
  historySearch.value = '';
  allHistory.value = true;
  revisionIntent.value = id;
  void nextTick(() => {
    if (revisionMissing.value) navigateTo('sync-history');
    else history.value?.focusIntent();
  });
}
const history = ref<InstanceType<typeof SyncHistory>>();
const confirmApply = ref(false), confirmResolve = ref(false), epoch = ref(0);
const applyButton = ref<HTMLButtonElement>();
const hiddenSource = computed(() => !!props.store.sourceId && !sources.value.some(s => s.id === props.store.sourceId));
const historyRows = computed(() => props.store.history.filter(row => allHistory.value || !props.store.sourceId || row.sourceId === props.store.sourceId));
const changeRows = computed(() => {
  const view = props.store.candidate;
  if (!view) return [];
  const display = presentSyncCandidate(view, locale.value === 'en' ? 'en' : 'zh-CN');
  const decisions = new Map(props.store.decisions.map(entry => [entry.changeId, entry]));
  return view.candidate.changes.map((change, index) => ({
    change, display: changeLabel(change, display.changes[index]!, locale.value), choice: decisions.get(change.changeId),
    visible: (!conflictsOnly.value || view.candidate.conflicts.some(c => c.changeId === change.changeId)) && matchesChange(change, display.changes[index]!, diffSearch.value),
  }));
});
const safe = computed(() => changeRows.value.filter(row => !row.choice && row.visible && safeToAccept(props.store.candidate!.candidate, row.change)));
const undecided = computed(() => changeRows.value.filter(row => row.visible && !row.choice));
function setChoices(next: Choices, remember = true) {
  if (remember) undoStack.value = [...undoStack.value.slice(-19), props.store.decisions];
  props.store.decisions = next;
  props.store.keepConfirmed = false;
}
function acceptSafe() {
  setChoices([...props.store.decisions, ...safe.value.map(({ change }) => ({ changeId: change.changeId, decision: 'take-source' as const }))]);
}
function decide(entry: Choices[number]) {
  const rows = props.store.candidate?.candidate.testImpacts;
  const current = rows?.find(row => row.changeId === entry.changeId);
  const alternatives = current?.replace && entry.decision === "take-source"
    ? rows?.filter(row => row.replace && row.apiId === current.apiId && row.caseId === current.caseId).map(row => row.changeId) : undefined;
  setChoices([...props.store.decisions.filter(item => item.changeId !== entry.changeId && !alternatives?.includes(item.changeId)), entry]);
}
let lastUndecided = '';
function focusNext() {
  const rows = undecided.value;
  const index = rows.findIndex(row => row.change.changeId === lastUndecided);
  const row = rows[(index + 1) % rows.length];
  if (!row) return;
  lastUndecided = row.change.changeId;
  const select = scrollArea.value?.querySelector<HTMLSelectElement>('[data-change="' + lastUndecided + '"]');
  const details = select?.closest('details');
  if (details) details.open = true;
  select?.focus();
}
watch([() => props.store.candidate, () => props.store.sourceId, () => props.store.scope], () => {
  undoStack.value = []; lastUndecided = '';
});
const hidden = computed(() => changeRows.value.filter(row => !row.visible && row.choice).length);
const risk = computed(() => changeRows.value.filter(row => row.change.operation === 'remove' || row.choice?.decision === 'map-existing'
  || props.store.candidate?.candidate.referenceImpacts.some(ref => ref.changeId === row.change.changeId)).length);
function cancelReview() { confirmApply.value = false; void nextTick(() => applyButton.value?.focus()); }
function applyReviewed() {
  if (!confirmApply.value || props.store.blockReason || hiddenSource.value || !can('sync.apply')) return;
  cancelReview(); void action(() => props.store.apply());
}
function resetConfirmations() { confirmApply.value = false; confirmResolve.value = false; review.value = false; epoch.value++; }
function leave() {
  if (savingMaterial.value || savingSource.value || props.store.applying) return;
  if (bindings.value?.cancel() || history.value?.cancel()) return;
  if (confirmApply.value) { cancelReview(); return; }
  if (review.value || confirmResolve.value) { resetConfirmations(); return; }
  if (editing.value) { void closeSourceEditor(); return; }
  emit('close');
}
function discardEditor() {
  props.store.sourceDrafts.delete(draftId.value); void closeSourceEditor();
}
function refreshMaterials() {
  changedMaterial.value = true;
  void action(() => props.store.loadMaterials());
}
let sourceSaveOwner: object | null = null;
let sourceTrigger: HTMLElement | null = null;
function openSourceEditor(kind: 'new' | 'edit', event: MouseEvent) { sourceTrigger = event.currentTarget as HTMLElement; editing.value = kind; }
async function closeSourceEditor() { editing.value = ''; await nextTick(); if (sourceTrigger?.isConnected) sourceTrigger.focus(); }
const policyDraft = reactive<SyncPolicyValues>({ ...defaultSyncPolicyValues }), redirects = ref(5);
const rule = reactive<SyncSource['schedule']['rule']>({ kind: 'cron', expression: '0 0 * * * *', timeZone: 'UTC', dstOverlap: 'first' });
watch(() => props.store.settings, value => { if (value) { Object.assign(policyDraft, value.policy); redirects.value = value.maxRedirects; } }, { immediate: true });
const until = ref('');
const presets = computed(() => [
  { expression: '0 0 * * * *', label: trOps('每小时整点', 'Every hour') },
  { expression: '0 0 9 * * *', label: trOps('每天 09:00', 'Daily at 09:00') },
  { expression: '0 0 9 * * MON', label: trOps('每周一 09:00', 'Monday at 09:00') },
]);
const preset = computed({
  get: () => presets.value.find(row => row.expression === rule.expression)?.expression ?? '',
  set: (value: string) => { rule.expression = value; },
});
let loadingRule = false;
watch(() => props.store.schedule, value => {
  if (!value) return;
  const draft = props.store.ruleDrafts.get(value.sourceId);
  loadingRule = true;
  Object.assign(rule, draft?.generation === value.generation ? draft.rule : value.rule);
  until.value = (draft?.generation === value.generation ? draft.until : value.validUntilUtc) ?? '';
  loadingRule = false;
}, { immediate: true });
watch([rule, until], () => {
  if (loadingRule || !props.store.schedule) return;
  props.store.invalidateSchedulePreview();
  props.store.ruleDrafts.set(props.store.sourceId, { generation: props.store.schedule.generation, rule: { ...rule }, until: until.value });
}, { flush: 'sync' });
watch(locale, value => { props.store.locale = value === 'en' ? 'en' : 'zh-CN'; }, { immediate: true });
watch(() => props.store.scope, () => { sourceSaveOwner = null; savingSource.value = false; actionEpoch++; editing.value = ''; savingMaterial.value = false; changedMaterial.value = false; revisionIntent.value = ''; allHistory.value = false; conflictsOnly.value = false; diffSearch.value = ''; historySearch.value = ''; search.value = ''; if (props.store.visible) void props.store.load(); }, { flush: 'sync' });
watch(() => props.store.sourceId, (_, previous) => {
  // Loading the first saved source must not displace a restored new editor.
  if (!previous && editing.value === 'new' && props.store.scope?.kind === 'local') return;
  actionEpoch++; editing.value = ''; changedMaterial.value = false;
});
watch([draftId, () => props.store.sourceDrafts.get(draftId.value)], ([id, draft], [previousId, previous]) => {
  if (id === previousId && previous && !draft && !savingSource.value) editing.value = '';
});
watch([() => props.store.localDraftReveal, () => props.store.selectedSource?.id], ([target, selectedId]) => {
  const store = props.store;
  if (!target || store.scope?.kind !== 'local') return;
  if (target.id !== 'new' && target.id !== selectedId) return;
  store.localDraftReveal = null;
  if (!store.sourceDrafts.has(target.id)) return;
  search.value = '';
  sourceTrigger = null;
  editing.value = target.id === 'new' ? 'new' : 'edit';
  void nextTick(() => {
    const form = scrollArea.value?.querySelector<HTMLElement>('.sync-source-form');
    const alias = form?.querySelector<HTMLInputElement>('[data-testid="sync-alias"]');
    if (alias && !alias.matches(':disabled')) alias.focus();
    else form?.querySelector<HTMLButtonElement>('[data-testid="sync-source-cancel"]')?.focus();
  });
}, { immediate: true, flush: 'post' });
watch(editing, () => { actionEpoch++; });
onMounted(() => { window.addEventListener('apicc:sync-history', locateRevision); props.store.setVisible(true); if (props.store.scope) void props.store.load(); });
onBeforeUnmount(() => { window.removeEventListener('apicc:sync-history', locateRevision); actionEpoch++; props.store.setVisible(false); });
const sources = computed(() => props.store.sources.filter(s => !search.value || [s.id, kindLabel(s), s.kind, sourceLabel(s.id)].join(' ').toLowerCase().includes(search.value.toLowerCase())));
const can = (capability: string) => props.store.scope?.kind === 'local' ? !props.readOnly : !!props.store.capabilities?.includes(capability);
const reason = (code: string) => readableReason(code, t, te, locale.value);
const trOps=(zh:string,en:string)=>locale.value==='en'?en:zh;
const maySchedule = computed(() => can('sync.manage') && can('sync.check'));
const accessMessage = computed(() => {
  if (props.store.scope?.kind !== 'online' || !props.store.capabilities) return '';
  const restricted = [];
  if (!can('sync.manage')) restricted.push(trOps('维护来源', 'manage sources'));
  if (!can('sync.check')) restricted.push(trOps('发起检查', 'run checks'));
  if (!can('sync.apply')) restricted.push(trOps('应用变更和回滚', 'apply changes and roll back'));
  if (!restricted.length) return '';
  const schedule = maySchedule.value ? '' : trOps('调整计划需要同时具备维护来源和检查权限。', 'Editing a schedule requires both management and check permissions. ');
  return trOps(`当前账号无权${restricted.join('、')}。${schedule}请联系项目管理员。`,
    `Your account cannot ${restricted.join(', ')}. ${schedule}Contact the project administrator.`);
});
watch([search, diffSearch, conflictsOnly, historySearch, allHistory, editing, () => props.store.scope, () => props.store.sourceId,
  () => props.store.selectedSource?.revision, () => props.store.candidate, () => props.store.replacementCandidateId,
  () => props.store.assetVersion, () => props.store.confirmationEpoch, () => props.store.capabilities], () => {
  resetConfirmations(); props.store.keepConfirmed = false;
}, { flush: 'sync' });
watch([() => props.store.decisions, () => props.store.keepConfirmed], resetConfirmations, { flush: 'sync' });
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
function sourceLabel(id: string) {
  const source = props.store.sources.find(item => item.id === id) ?? props.store.archivedSources.find(item => item.id === id);
  if (!source) return shortIdentity(id);
  return [source.alias, moduleName(source.moduleId), sourceAddress(source), ...(source.kind === 'url' ? [] : [source.ref, source.filePath])].filter(Boolean).join(' · ');
}
const moduleName = (id: string) => props.modules?.find(module => module.id === id)?.name ?? id;
const checkState = computed(() => props.store.scope?.kind === 'local'
  ? (props.store.localCheckId ? 'running' : props.store.localCheckOutcome)
  : props.store.checkStatus?.state ?? '');
const stateTone = (state: string) => state === 'succeeded' ? 'is-pass' : state === 'failed' || state === 'lost' ? 'is-fail' : state === 'cancelled' || !state ? 'is-muted' : 'is-info';
const failedLimit = computed(() => {
  const detail = props.store.checkStatus?.detailCode || props.store.checkStatus?.reasonCode || props.store.error;
  const field = ({
    SYNC_SOURCE_TOO_LARGE: 'maxSourceBytes', SYNC_PROCESS_INPUT_LIMIT: 'maxCompareInputBytes', SYNC_PROCESS_OUTPUT_LIMIT: 'maxCompareOutputBytes',
    SYNC_GIT_DISK_LIMIT: 'gitDiskThresholdBytes', SYNC_CONNECT_TIMEOUT: 'connectTimeoutMs',
    SYNC_DEADLINE: props.store.selectedSource?.kind === 'url' ? 'urlDeadlineMs' : 'gitDeadlineMs',
  } as Record<string, string>)[detail];
  return policyFields.find(row => row.key === field);
});
const checkTone = computed(() => stateTone(checkState.value));
const checkLabel = computed(() => checkState.value ? t('sync.' + checkState.value) : t('sync.notCollected'));
</script>
<template>
  <section class="sync-panel" data-testid="sync-panel" @keydown.esc.stop.prevent="leave" role="region" tabindex="-1" :aria-label="t('sync.title')">
    <header class="sync-fixed">
      <div class="sync-heading">
        <h2>{{ t('sync.title') }}</h2>
        <button type="button" :disabled="savingMaterial || savingSource || store.applying" @click="leave"><CloseOutlined /> {{ t('sync.close') }}</button>
      </div>
      <p v-if="store.receipt?.afterStamp.kind === 'online'" data-testid="sync-version" role="status" class="sync-note">
        {{ trOps('已写入修订 ', 'Committed revision ') }}{{ store.receipt.afterStamp.assetVersion }}
        <template v-if="store.assetVersion !== store.receipt.afterStamp.assetVersion"> · {{ trOps('编辑器修订 ', 'Editor revision ') }}{{ store.assetVersion }}{{ trOps('，请核对更新', ', review changes') }}</template>
        <button type="button" @click="search='';store.selectSource(store.receipt!.sourceId);allHistory=false; historySearch='';navigateTo('sync-history')">{{ trOps('核对历史','Review history') }}</button>
      </p>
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
        <div class="sync-search"><SearchOutlined class="sync-search-icon" /><input ref="searchInput" v-model="search" data-testid="sync-search" :aria-label="trOps('搜索来源','Search sources')" :placeholder="trOps('搜索来源','Search sources')" /></div>
        <button type="button" data-testid="sync-clear" :disabled="!search" @click="clear">{{ t('sync.clear') }}</button>
        <button type="button" data-testid="sync-refresh" :disabled="store.busy || store.applying || savingMaterial || savingSource" @click="store.refresh()"><LoadingOutlined v-if="store.busy" /> {{ t('sync.refresh') }}</button>
      </div>
      <nav :aria-label="t('sync.sectionNavigation')"><a href="#sync-sources" @click.prevent="navigateTo('sync-sources')">{{ t('sync.sources') }}</a><a v-if="store.candidate" href="#sync-diff" @click.prevent="navigateTo('sync-diff')">{{ t('sync.viewCurrent') }}</a><a href="#sync-history" @click.prevent="navigateTo('sync-history')">{{ t('sync.history') }}</a><a href="#sync-settings" @click.prevent="navigateTo('sync-settings')">{{ t('sync.settings') }}</a></nav>
      <p v-if="store.error" class="sync-alert" role="alert">{{ reason(store.error) }}</p><p v-if="store.persistenceError" class="sync-alert" role="alert">{{ reason(store.persistenceError) }}</p>
    </header>
    <div ref="scrollArea" class="sync-scroll" style="overflow-y:auto">
      <section id="sync-sources" tabindex="-1">
        <div class="sync-card-head"><h3>{{ t('sync.sources') }}</h3><span class="sync-count">{{ sources.length }}</span>
          <div class="sync-card-actions"><button type="button" :disabled="!can('sync.manage') || savingSource" @click="openSourceEditor('new', $event)">{{ t('sync.newSource') }}</button></div></div>
        <p v-if="accessMessage" role="status" data-testid="sync-permissions" class="sync-note">{{ accessMessage }}</p>
        <div v-if="!store.sources.length" class="sync-empty"><InboxOutlined class="sync-empty-icon" /><p>{{ t('sync.noSources') }}</p></div>
        <div v-else-if="!sources.length" class="sync-empty"><InboxOutlined class="sync-empty-icon" /><p data-testid="sync-source-empty" role="status">{{ t('sync.noMatchingSources') }}</p></div>
        <p v-if="changedMaterial && !editing" class="sync-note" role="status">{{ trOps('材料变更已保存。放弃来源修改不会撤销材料变更。','Material changes saved independently. Discarding source edits does not undo them.') }}</p>
        <p v-if="hiddenSource" role="status" class="sync-alert">{{ trOps('当前来源被筛选隐藏。清除搜索或选择其他来源。','Selected source is hidden. Clear search or choose another source.') }}</p>
        <ul class="sync-source-list"><li v-for="source in sources" :key="source.id"><button type="button" :aria-pressed="store.sourceId === source.id" :disabled="savingSource || savingMaterial" @click="store.selectSource(source.id)"><span class="sync-kind">{{ kindLabel(source) }}</span><span class="sync-source-address" :title="sourceLabel(source.id)">{{ sourceLabel(source.id) }} {{ source.paused ? ' · ' + t('sync.paused') : '' }}</span><span class="sync-source-revision sync-num">{{ t('sync.sourceRevision') }} {{ source.revision }}</span></button></li></ul>
        <template v-if="store.selectedSource">
          <div class="sync-selected">
            <dl class="sync-key-values"><dt>{{ t('sync.sourceId') }}</dt><dd class="sync-mono">{{ store.selectedSource.id }}</dd><dt>{{ t('sync.module') }}</dt><dd>{{ moduleName(store.selectedSource.moduleId) }}</dd></dl>
            <div class="sync-card-actions">
              <button type="button" data-testid="sync-edit-source" :disabled="hiddenSource || savingMaterial || !can('sync.manage') || savingSource" @click="openSourceEditor('edit', $event)">{{ t('sync.editSource') }}</button>
              <button type="button" class="is-primary" data-testid="sync-check" :disabled="store.selectedSource.paused || store.bindingBusy || hiddenSource || store.applying || store.busy || !!store.localCheckId || !can('sync.check') || store.policy?.status === 'invalid'" @click="requestCheck">{{ t('sync.check') }}</button>
              <button v-if="store.localCheckId || store.checkStatus && ['queued','running','waiting','cancelling'].includes(store.checkStatus.state)" type="button" class="is-danger" :disabled="!can('sync.check')" @click="action(() => store.cancel())">{{ t('sync.cancel') }}</button>
            </div>
            <SyncBindingActions v-if="can('sync.manage')" ref="bindings" :store="store" :modules="modules ?? []" :epoch="epoch" :source-label="sourceLabel(store.sourceId)"
              :disabled="hiddenSource || !!editing || store.applying || store.bindingBusy || store.scheduleBusy || !!store.intentId && !store.receipt" />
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
        <SyncSourceForm v-if="editing && store.scope" :draft="store.sourceDrafts.get(draftId)" :session-epoch="store.sessionEpoch" @draft="value => store.sourceDrafts.set(draftId, value)" @busy="value => savingMaterial = value" :key="draftId" :saving-source="savingSource" :source="editing === 'new' ? null : store.selectedSource" :modules="modules ?? []" :scope="store.scope" :begin-local-write="store.beginLocalWrite" :materials="store.materials" :api="api" :contract-project-id="contractProjectId" :disabled="!can('sync.manage') || editing === 'edit' && hiddenSource" :can-read-materials="can('material.read')" :can-manage-materials="can('material.read') && can('credential.manage') && !hiddenSource" @cancel="discardEditor" @save="saveSource" @material-saved="refreshMaterials" />
        <section v-if="store.checkStatus" class="sync-check-status">
          <div class="sync-card-head"><h4>{{ t('sync.checkState') }}</h4><span class="sync-pill" :class="checkTone">{{ t('sync.' + store.checkStatus.state) }}</span>
            <div class="sync-card-actions"><button type="button" @click="store.readCheck()">{{ t('sync.refresh') }}</button></div></div>
          <p v-if="store.checkStatus.reasonCode" class="sync-reason">{{ reason(store.checkStatus.reasonCode) }}</p>
          <p v-if="store.checkStatus.detailCode" class="sync-reason">{{ reason(store.checkStatus.detailCode) }}</p>
          <dl class="sync-key-values">
            <dt>{{ trOps('检查编号', 'Check ID') }}</dt><dd class="sync-break">{{ store.checkStatus.checkId }}</dd>
            <dt>{{ t('sync.created') }}</dt><dd><time :title="String(store.checkStatus.createdAtMs)">{{ utcTime(store.checkStatus.createdAtMs) }}</time></dd><dt>{{ t('sync.completed') }}</dt><dd><time :title="String(store.checkStatus.completedAtMs)">{{ utcTime(store.checkStatus.completedAtMs) ?? t('sync.pending') }}</time></dd></dl>
        </section>
        <div v-if="store.policy && (failedLimit || checkState === 'failed')" class="sync-note" data-testid="sync-failure-policy">
          <strong v-if="failedLimit && store.policy.effective">{{ t('sync.policyFields.' + failedLimit.key) }} · {{ fieldValue(store.policy.effective.policy[failedLimit.key], failedLimit.unit) }}</strong>
          <button type="button" @click="navigateTo('sync-settings')">{{ t('sync.effective') }}</button>
          <button type="button" v-if="can('sync.manage')" @click="action(() => store.openPolicy())">{{ trOps('管理项目同步策略','Manage project sync policy') }}</button>
          <span v-else>{{ trOps('请联系项目管理员核对同步策略。','Contact the project administrator to review the sync policy.') }}</span>
        </div>
        <dl v-if="store.lookup" class="sync-key-values"><dt>{{ t('sync.latestAttempt') }}</dt><dd>{{ utcTime(store.lookup.latestAttempt?.createdAtMs) ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.latestSuccess') }}</dt><dd>{{ utcTime(store.lookup.latestSuccess?.completedAtMs) ?? t('sync.notCollected') }}</dd></dl>
      </section>
      <section id="sync-diff" tabindex="-1">
        <div class="sync-card-head"><h3>{{ t('sync.diff') }}</h3>
          <input v-model="diffSearch" data-testid="sync-diff-search" :aria-label="trOps('搜索差异','Search changes')" :placeholder="trOps('搜索差异','Search changes')" />
        </div>
        <div v-if="store.candidate" class="sync-card-actions">
          <label><input v-model="conflictsOnly" data-testid="sync-conflicts" type="checkbox" />{{ trOps('仅冲突','Conflicts only') }}</label>
          <button data-testid="sync-next" type="button" :disabled="!undecided.length" @click="focusNext">{{ trOps('下一未决','Next undecided') }} ({{ undecided.length }})</button>
          <button data-testid="sync-bulk" type="button" :disabled="!can('sync.apply') || !safe.length || !store.candidate.applicable || hiddenSource || store.applying" @click="acceptSafe">{{ trOps('采用可见安全项','Accept visible safe changes') }} ({{ safe.length }})</button>
          <button data-testid="sync-undo" type="button" :disabled="!can('sync.apply') || !undoStack.length || store.applying" @click="setChoices(undoStack.pop()!, false)">{{ trOps('撤销选择','Undo choice') }}</button>
        </div>
        <p v-if="store.candidate" class="sync-note sync-range" data-testid="sync-range" role="status">
          {{ sourceLabel(store.sourceId) }} · {{ trOps('命中 ', 'Showing ') }}{{ changeRows.filter(row => row.visible).length }} / {{ changeRows.length }} ·
          {{ trOps('隐藏已选 ', 'Hidden decisions ') }}{{ hidden }} · {{ trOps('删除、映射或引用风险 ', 'Deletion, mapping or reference risks ') }}{{ risk }}
        </p>
        <p v-if="store.candidateSuperseded" class="sync-alert" data-testid="sync-apply-reason" role="status">{{ reason('SYNC_CANDIDATE_SUPERSEDED') }}</p>
        <SyncDiffView v-if="store.candidate" :key="store.candidate.candidate.id" :module-name="store.selectedSource && moduleName(store.selectedSource.moduleId) || undefined" :conflicts-only="conflictsOnly" :view="store.candidate" :read-only="!can('sync.apply') || hiddenSource || store.applying || !store.candidate.applicable" :decisions="store.decisions" :search="diffSearch" :details="store.fixedDetails" :detail-change-id="store.detailChangeId" :detail-busy="store.detailBusy" :detail-errors="store.detailErrors" @decide="decide" @detail="store.loadDetail" @reader="store.selectDetailChange" />
        <div v-else class="sync-empty"><InboxOutlined class="sync-empty-icon" /><p>{{ t('sync.noCandidate') }}</p></div>
        <div class="sync-apply-bar">
          <label v-if="store.decisions.some(d => d.decision === 'keep-current')" class="sync-confirm"><input v-model="store.keepConfirmed" :disabled="!can('sync.apply') || hiddenSource || store.applying" type="checkbox" data-testid="sync-keep-confirm" />{{ t('sync.keepConfirm') }}</label>
          <p v-if="store.candidate && store.blockReason && !store.candidateSuperseded" class="sync-alert" data-testid="sync-apply-reason">{{ reason(store.blockReason) }}</p>
          <button ref="applyButton" type="button" class="is-primary" data-testid="sync-apply" :disabled="hiddenSource || !!store.blockReason || !can('sync.apply') || !!store.intentId && !store.receipt" @click="confirmApply = true">{{ trOps('复核全部变更…','Review all changes…') }}</button>
        </div>
        <div v-if="confirmApply" data-testid="sync-review" class="sync-confirm">
          <h4>{{ sourceLabel(store.sourceId) }} · {{ trOps('完整变更复核', 'Review all changes') }}</h4>
          <ol><li v-for="row in changeRows" :key="row.change.changeId">
            <strong v-if="!row.visible">{{ trOps('筛选隐藏','Hidden by filter') }} · </strong><span v-if="apiRoute(row.change)">{{ apiRoute(row.change) }} · </span>{{ row.display.operation }} · {{ row.display.name }} · {{ row.display.field }} ·
            {{ row.display.current }} → {{ row.choice?.decision === 'keep-current' ? row.display.current : row.display.source }} ·
            <strong>{{ row.choice?.decision === 'take-source' ? t('sync.takeSource') : row.choice?.decision === 'keep-current' ? t('sync.keepCurrent') : t('sync.mapExisting') }}</strong>
            <span v-if="row.choice?.decision === 'map-existing'"> · {{ store.candidate?.candidate.mappingTargets?.find(item => item.id === (row.choice?.decision === 'map-existing' ? row.choice.existingEntityId : ''))?.label }}</span>
          </li></ol>
          <p v-for="item in store.candidate?.candidate.testImpacts?.filter(i => i.changeId && store.decisions.some(d => d.changeId === i.changeId && d.decision === 'take-source'))" :key="item.changeId">{{ item.replace ? trOps('更新生成用例','Update generated case') : trOps('新增用例','Add case') }} · {{ item.apiName }} / {{ item.name }} · {{ item.field }} · {{ item.suggestion }}</p>
          <button data-testid="sync-review-confirm" class="is-primary" type="button" :disabled="hiddenSource || !!store.blockReason || !can('sync.apply')" @click="applyReviewed">{{ t('sync.apply') }}</button>
          <button data-testid="sync-review-cancel" type="button" @click="cancelReview">{{ t('common.cancel') }}</button>
        </div>
      </section>
      <section v-if="store.intentId">
        <div class="sync-card-head"><h3>{{ t('sync.receipt') }}</h3><span class="sync-pill" :class="store.receipt ? 'is-pass' : 'is-warn'">{{ store.receipt ? t('sync.committed') : t('sync.pending') }}</span></div>
        <dl class="sync-key-values"><dt>{{ t('sync.receiptSource') }}</dt><dd class="sync-mono">{{ store.intentSourceId }}</dd><dt>{{ t('sync.intent') }}</dt><dd class="sync-mono">{{ store.intentId }}</dd><template v-if="store.receipt"><dt>{{ t('sync.actor') }}</dt><dd>{{ syncActor(store.receipt.actor,locale) }}</dd><dt>{{ t('sync.completed') }}</dt><dd>{{ utcTime(store.receipt.completedAtMs) }}</dd><dt>{{ t('sync.definition') }}</dt><dd class="sync-mono">{{ shortIdentity(store.receipt.afterStamp.definitionRevision) }}</dd></template></dl>
        <div v-if="!store.receipt" class="sync-card-actions">
          <button type="button" :disabled="store.applying" @click="store.reconcile()">{{ t('sync.reconcile') }}</button>
          <button v-if="store.scope?.kind === 'online' && can('sync.apply')" type="button" :disabled="store.applying" @click="confirmResolve=true">{{ trOps('查证并终止未写入的操作…','Resolve and stop uncommitted request…') }}</button>
        </div>
        <div v-if="confirmResolve && !store.receipt" class="sync-confirm">
          <p>{{ trOps('已提交则读取回执。未提交则阻止原请求以后写入，不会重发。','Return the receipt if committed. Otherwise prevent this request from committing later. No retry.') }}</p>
          <button type="button" @click="confirmResolve=false;action(() => store.resolveIntent())">{{ trOps('查证并终止未写入的操作','Resolve and stop uncommitted request') }}</button>
          <button type="button" @click="confirmResolve=false">{{ t('common.cancel') }}</button>
        </div>
        <p v-if="store.refreshError" class="sync-alert" role="alert">{{ t('sync.refreshFailed') }} {{ reason(store.refreshError) }}</p>
      </section>
      <div id="sync-history" tabindex="-1">
        <div class="sync-card-head">
          <input v-model="historySearch" data-testid="sync-history-search" :placeholder="trOps('搜索历史','Search history')" :aria-label="trOps('搜索历史','Search history')" />
          <label><input v-model="allHistory" type="checkbox" data-testid="sync-history-all" /> {{ trOps('全部来源','All sources') }}</label>
        </div>
        <p v-if="revisionMissing" data-testid="sync-revision-missing" class="sync-note" role="status">{{ trOps('此修订对应的同步记录已过期或无法读取。','The synchronization record for this revision is unavailable or expired.') }}</p>
        <SyncHistory ref="history" :intent-id="revisionIntent" :entries="historyRows" :live-sources="store.sources.map(source => source.id)" :search="historySearch" :label="sourceLabel" :selected="store.sourceId" :epoch="epoch"
          :disabled="hiddenSource || store.applying || !can('sync.apply') || !!store.intentId && !store.receipt" :preview="store.previewRollback"
          @select="id => { search = ''; store.selectSource(id); }" @rollback="(entry, preview) => action(() => store.rollback(entry, preview))" />
      </div>
      <section v-if="store.scope?.kind === 'online' && store.schedule">
        <div class="sync-card-head"><h3>{{ t('sync.schedule') }}</h3></div>
        <p class="sync-note">{{ t('sync.scheduleOnlyChecks') }}</p>
        <fieldset :disabled="!maySchedule || hiddenSource || store.bindingBusy || store.scheduleBusy || !!store.selectedSource?.paused">
          <div class="sync-schedule-status"><span class="sync-pill" :class="store.schedule.pausedReasonCode ? 'is-warn' : store.schedule.enabled ? 'is-pass' : 'is-muted'">{{ store.schedule.pausedReasonCode ? t('sync.paused') : t(store.schedule.enabled ? 'sync.enabled' : 'sync.disabled') }}</span><span v-if="store.schedule.pausedReasonCode" class="sync-reason">{{ reason(store.schedule.pausedReasonCode) }}</span></div>
          <dl class="sync-key-values"><dt>{{ t('sync.subject') }}</dt><dd>{{ store.schedule.subjectUserId ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.generation') }}</dt><dd class="sync-num">{{ store.schedule.generation }}</dd></dl>
          <p v-if="store.scope?.kind === 'online' && store.schedule.subjectUserId !== store.scope.context.ownerId" class="sync-note">{{ t('sync.authorizeAs', { id: store.scope.context.ownerId }) }}</p>
          <p v-if="store.schedule.nextPlannedAtUtc" class="sync-note">{{ trOps('已授权计划下次执行','Next authorized check') }} · {{ utcTime(store.schedule.nextPlannedAtUtc) }} · {{ store.schedule.rule.timeZone }}</p>
          <p v-else class="sync-note">{{ t('sync.nextNotCalculated') }}</p>
          <div class="sync-field-grid">
            <label class="sync-field">{{ trOps('周期','Frequency') }}
              <select v-model="preset" data-testid="sync-period"><option v-for="item in presets" :key="item.expression" :value="item.expression">{{ item.label }}</option><option value="">{{ trOps('自定义','Custom') }}</option></select>
            </label>
            <label class="sync-field">{{ t('sync.cron') }}<input v-model="rule.expression" /></label>
            <label class="sync-field">{{ t('sync.timeZone') }}<input v-model="rule.timeZone" data-testid="sync-timezone" /></label>
            <label class="sync-field">{{ trOps('授权到期时间（可选，UTC）','Authorization expiry (optional, UTC)') }}<input v-model.trim="until" placeholder="2027-01-01T00:00:00Z" data-testid="sync-until" /></label>
            <label class="sync-field">{{ t('sync.overlap') }}<select v-model="rule.dstOverlap"><option value="first">{{ t('sync.first') }}</option><option value="both">{{ t('sync.both') }}</option></select></label>
          </div>
          <div class="sync-card-actions">
            <button type="button" class="is-primary" :disabled="store.scheduleBusy || !can('sync.manage') || !can('sync.check')" @click="store.saveSchedule(true, { ...rule }, until || undefined)">{{ t(store.schedule.enabled ? 'sync.reauthorize' : 'sync.authorize') }}</button>
            <button type="button" :disabled="store.scheduleBusy || !can('sync.manage') || !can('sync.check')" data-testid="sync-disable-saved" @click="store.saveSchedule(false, store.schedule.rule)">{{ t('sync.disableSchedule') }}</button>
            <button v-if="!store.schedule.enabled && store.ruleDrafts.has(store.sourceId)" type="button" data-testid="sync-resume-saved"
              :disabled="store.scheduleBusy || !can('sync.manage') || !can('sync.check') || (!!store.schedule.validUntilUtc && Date.parse(store.schedule.validUntilUtc) <= Date.now())"
              @click="store.saveSchedule(true, store.schedule.rule, store.schedule.validUntilUtc, true)">{{ trOps('按已保存规则重新授权','Reauthorize saved rule') }}
              · {{ store.schedule.validUntilUtc
                ? (Date.parse(store.schedule.validUntilUtc) <= Date.now() ? trOps('已过期，请指定新期限','Expired. Choose a new expiry') : utcTime(store.schedule.validUntilUtc))
                : trOps('无到期时间','No expiry') }}</button>
            <button type="button" data-testid="sync-preview-schedule" @click="action(() => store.previewSchedule({ ...rule }))">{{ t('sync.previewSchedule') }}</button>
          </div>
          <p v-if="store.ruleDrafts.has(store.sourceId)" class="sync-note">
            {{ trOps('停用和按已保存规则重新授权均保留当前编辑，不提交草稿。','Disabling or reauthorizing the saved rule keeps your edits pending.') }}
            {{ store.schedule.rule.expression }} · {{ store.schedule.rule.timeZone }}
          </p>
          <p v-if="store.scheduleError" class="sync-alert" role="alert">{{ store.scheduleError === 'schedule-still-enabled'
            ? trOps('计划未更新，当前仍启用。','Schedule unchanged. It remains enabled.')
            : store.scheduleError === 'schedule-still-disabled' ? trOps('计划未更新，当前仍停用。','Schedule unchanged. It remains disabled.')
            : reason(store.scheduleError) }}</p>
          <ol v-if="store.preview" class="sync-preview"><li v-for="candidate in store.preview.candidates" :key="candidate.plannedAtUtc"><time :title="candidate.plannedAtUtc">{{ utcTime(candidate.plannedAtUtc) }}</time> · {{ candidate.localTime }} {{ candidate.offset }}</li></ol>
          <p v-for="notice in store.preview?.notices ?? []" :key="notice" class="sync-note">{{ reason(notice) }}</p>
          <section v-if="store.schedule.lastOccurrence" class="sync-last-occurrence"><h4>{{ t('sync.lastOccurrence') }}</h4>
            <div class="sync-schedule-status"><span class="sync-pill is-muted">{{ t('sync.' + store.schedule.lastOccurrence.associationState) }}</span><span class="sync-pill" :class="stateTone(store.schedule.lastOccurrence.state)">{{ t('sync.' + store.schedule.lastOccurrence.state) }}</span></div>
            <p><time :title="store.schedule.lastOccurrence.plannedAtUtc">{{ utcTime(store.schedule.lastOccurrence.plannedAtUtc) }}</time></p>
            <dl class="sync-key-values">
              <dt>{{ trOps('调度事件编号', 'Occurrence ID') }}</dt><dd class="sync-break">{{ store.schedule.lastOccurrence.occurrenceId }}</dd>
              <template v-if="store.schedule.lastOccurrence.checkId">
                <dt>{{ trOps('检查编号', 'Check ID') }}</dt><dd class="sync-break">{{ store.schedule.lastOccurrence.checkId }}</dd>
              </template>
              <dt>{{ t('sync.dueCount') }}</dt><dd class="sync-num">{{ store.schedule.lastOccurrence.coalescedDueCount ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.requestedSubject') }}</dt><dd class="sync-num">{{ store.schedule.lastOccurrence.requestedSubjectUserId ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.executedSubject') }}</dt><dd class="sync-num">{{ store.schedule.lastOccurrence.executedSubjectUserId ?? t('sync.notCollected') }}</dd><dt>{{ t('sync.window') }}</dt><dd>{{ utcTime(store.schedule.lastOccurrence.evaluatedAfterUtc) ?? t('sync.notCollected') }} → {{ utcTime(store.schedule.lastOccurrence.evaluatedThroughUtc) ?? t('sync.notCollected') }}</dd></dl>
            <p v-if="store.schedule.lastOccurrence.missedBeforeWindow" class="sync-note">{{ t('sync.missedWindow') }}</p>
            <div class="sync-card-actions"><button v-if="store.schedule.lastOccurrence.checkId" type="button" @click="store.readCheck(store.schedule!.lastOccurrence!.checkId!)">{{ t('sync.checkState') }}</button></div>
          </section>
        </fieldset>
      </section>
      <section id="sync-settings" tabindex="-1">
        <div class="sync-card-head"><h3>{{ t('sync.settings') }}</h3></div>
        <p class="sync-note">{{ t('sync.nextCheck') }}</p>
        <div v-if="store.policy" class="sync-card-actions">
          <button type="button" data-testid="sync-open-policy" v-if="can('sync.manage')" @click="action(() => store.openPolicy())">{{ trOps('管理项目同步策略','Manage project sync policy') }}</button>
          <p v-else>{{ trOps('请联系项目管理员核对同步策略。','Contact the project administrator to review the sync policy.') }}</p>
          <button type="button" :disabled="store.busy || store.applying" @click="store.refresh()">{{ t('sync.refresh') }}</button>
        </div>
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
