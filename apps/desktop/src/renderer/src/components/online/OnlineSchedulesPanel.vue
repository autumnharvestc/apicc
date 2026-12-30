<script setup lang="ts">
import { computed, nextTick, ref, watch, type Ref } from 'vue';
import OperationsLocator from '../OperationsLocator.vue';
import {parseLocation,type ScheduleLocation} from '../../stores/operationsLocation.js';
import { useWorkbenchPosition } from "../../stores/workbenchPosition.js";
import { useI18n } from 'vue-i18n';
import { ScheduleRuleSchema, SchedulePoliciesSchema, RunConfigSchema, type ScheduleRule, type ScheduleUpdate } from '@apitern/execution/contract';
import type { OnlineExecutionStore } from '../../stores/onlineExecution.js';
import type { OnlineSchedulesStore } from '../../stores/onlineSchedules.js';
import { scheduleOrigin, type OnlineSchedulePreparationInput, type OnlineScheduleReview } from '../../../../shared/online/scheduling.js';
import { resolveExecutionEnvironment } from '@apitern/core/domain/execution-selection';
import OnlineDeliveryList from './OnlineDeliveryList.vue';
import type { ScheduleOccurrence } from '@apitern/execution/contract';
import type { JsonValue } from '@apitern/core';
import { sameProjectSaveValue } from '@apitern/core/collaboration/project-save';
import RunWorkflowInputs from '../RunWorkflowInputs.vue';
import ScheduleAttachments from './ScheduleAttachments.vue';
const emit = defineEmits<{ report: [row: ScheduleOccurrence] }>();
const props = defineProps<{ execution: OnlineExecutionStore; schedules: OnlineSchedulesStore; draftDirty?: boolean }>();
const { t, te, locale } = useI18n();
const position = useWorkbenchPosition(() => JSON.stringify(props.execution.context));
const name = ref(''); const target = ref(''); const agentId = ref(''); const environmentId = ref('');
const workflowInputs = ref<Record<string, JsonValue>>(), workflowInputsValid = ref(false);
const editingWorkflowInputs = ref(false);
const workflowInputText = ref<Record<string, string>>({}), workflowInputSeed = ref<Record<string, string>>();
const workflow = computed(() => props.execution.project?.workflows.find(item => target.value === 'workflow:' + item.id));
const fixedWorkflowInputs = computed(() => !!props.schedules.selected && !editingWorkflowInputs.value && props.schedules.selected.execution.target.kind === 'workflow' && target.value === 'workflow:' + props.schedules.selected.execution.target.workflowId);
const initialWorkflowInputs = computed(() => {
  const saved = props.schedules.selected?.execution.target;
  return saved?.kind === 'workflow' && target.value === 'workflow:' + saved.workflowId ? saved.inputs : undefined;
});
const jobSeconds = ref<number | string>(''); const scriptSeconds = ref<number | string>('');
const credentialModes = ref<Record<string, string>>({}); const fixedVersions = ref<Record<string, string>>({}); const deleteConfirmed = ref(false);
const ruleMode = ref('daily'); const zone = ref('Asia/Shanghai'); const hour = ref(9); const minute = ref(0); const weekday = ref('MON'); const cron = ref('0 0 9 * * *'); const atUtc = ref(''); const dstOverlap = ref<'first' | 'both'>('first');
const late = ref(10); const catchup = ref(300); const queue = ref(300); const misfire = ref<'skip' | 'catch-up-one'>('skip'); const overlap = ref<'skip' | 'queue-one'>('skip');
const inApp = ref(true); const eventKinds = ref<string[]>(['failed', 'abnormal', 'expired', 'paused']); const channelIds = ref<string[]>([]);
const riskConfirmed = ref(false); const subjectConfirmed = ref(false); const ruleTouched = ref(false);
const useProjectAttachments = ref(false), attachmentApproval = ref(false);
type ScheduleMaterials = import('@apitern/execution/contract').ScheduleSave['execution']['materials'];
const attachmentReview = ref<Pick<ScheduleMaterials, 'attachments' | 'attachmentPaths'>>();
const reviewList = ref<HTMLElement>();
const schedulePaths = computed(() => props.schedules.selected && !useProjectAttachments.value
  ? props.schedules.selected.execution.materials.attachmentPaths ?? {}
  : props.execution.materialMetadata?.defaults?.attachmentPaths ?? {});
const formFields = { name, target, agentId, environmentId, workflowInputs, workflowInputsValid, workflowInputText, editingWorkflowInputs,
  jobSeconds, scriptSeconds, credentialModes, fixedVersions, ruleMode, zone, hour, minute, weekday, cron, atUtc, dstOverlap,
  late, catchup, queue, misfire, overlap, inApp, eventKinds, channelIds, ruleTouched, useProjectAttachments };
const baseline = ref(''), draftConflict = ref(false);
let baselineValues: Record<string, unknown> = {};
let initializing = false;
let formOwner: { context: import('../../../../shared/online/execution.js').OnlineExecutionContext; id: string; version: string | null } | null = null;
let submittingOwner: string | null = null;
const copy = <T,>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value));
function values() { return Object.fromEntries(Object.entries(formFields).map(([key, value]) => [key, copy(value.value)])); }
function formSnapshot(fields = values()) {
  const { workflowInputsValid: _, editingWorkflowInputs: __, ruleTouched: ___, workflowInputText: text, ...value } = fields;
  const invalidText = Object.fromEntries(Object.entries(text as Record<string, string>).filter(([, raw]) => { if (!raw.trim()) return false; try { JSON.parse(raw); return false; } catch { return true; } }));
  return JSON.stringify({ ...value, workflowInputs: value.workflowInputs ?? {}, invalidText });
}
const editorDirty = computed(() => !!baseline.value && formSnapshot() !== baseline.value);
watch(formSnapshot, () => {
  riskConfirmed.value = false;
  subjectConfirmed.value = false;
  deleteConfirmed.value = false;
}, { flush: 'sync' });
const fixedTarget = ref<OnlineScheduleReview | null>(null), reviewing = ref(false);
const savedSummary = computed(() => {
  const row = props.schedules.selected;
  if (!row) return;
  const e = row.execution, tx = e.target, project = props.execution.project;
  const name = tx.kind === 'workflow' ? project?.workflows.find(w => w.id === tx.workflowId)?.name :
    tx.kind === 'suite' ? project?.suites?.find(s => s.id === tx.suiteId)?.name : undefined;
  const agent = props.execution.agents?.agents.find(a => a.id === e.agentId)?.name;
  const currentEnv = e.environmentId ?? (tx.kind === 'suite' ? project?.suites?.find(s => s.id === tx.suiteId)?.environmentId : undefined);
  const env = currentEnv ? project?.environments?.find(x => x.id === currentEnv)?.name : t('onlineExecution.baseEnvironment');
  const origins = new Set<string>();
  for (const dest of fixedTarget.value?.destinations ?? []) {
    if (dest.source !== 'environment' || !project || !currentEnv || !env) continue;
    try {
      const origin = scheduleOrigin(resolveExecutionEnvironment(project, dest.collectionId, currentEnv).baseUrl);
      if (origin) origins.add(origin);
    } catch { /* A broken current environment cannot replace the verified snapshot. */ }
  }
  const rule = row.rule.kind === 'once' ? row.rule.atUtc : row.rule.expression;
  return { name, agent, env, origins: [...origins], rule, targetId: tx.kind === 'workflow' ? tx.workflowId : tx.kind === 'suite' ? tx.suiteId : '', zone: row.rule.timeZone, next: row.nextPlannedAtUtc };
});
const reschedulingOnce = computed(() => {
  const old = props.schedules.selected?.rule;
  if (!old || !ruleTouched.value) return false;
  return old.kind === 'once' ? ruleMode.value !== 'once' || old.atUtc !== atUtc.value || old.timeZone !== zone.value
    : ruleMode.value === 'once';
});
const onceDeadline = computed(() => {
  const row = props.schedules.selected;
  return row && !row.enabled && row.rule.kind === 'once' ? Date.parse(row.rule.atUtc) : null;
});
const elapsed = ref(false);
watch(onceDeadline, (deadline, _, cleanup) => {
  let timer: ReturnType<typeof setTimeout>;
  function check() {
    const remaining = deadline === null ? Infinity : deadline - Date.now();
    elapsed.value = remaining <= 0;
    if (deadline !== null && remaining > 0) timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
  }
  check();
  cleanup(() => clearTimeout(timer));
}, { immediate: true });
const noNext = computed(() => elapsed.value || props.schedules.previewResult?.candidates.length === 0 ||
  !!props.schedules.selected && scheduleStatus(props.schedules.selected) === 'ended');
watch(noNext, blocked => { if (blocked) riskConfirmed.value = false; }, { flush: 'sync' });
const canEnable = computed(() => canManage.value && !!fixedTarget.value && !props.schedules.busy && !snapshotChanged.value && !noNext.value &&
  !editorDirty.value && !draftConflict.value && !props.schedules.refreshCandidate && !!props.schedules.selected && !props.schedules.selected.enabled && !!props.schedules.options?.schedulerAvailable);
function enableSaved() {
  if (onceDeadline.value !== null && onceDeadline.value <= Date.now()) elapsed.value = true;
  if (!canEnable.value || !riskConfirmed.value) return;
  riskConfirmed.value = false;
  return props.schedules.update({enabled:true});
}
function rememberForm() {
  if (initializing || !formOwner) return;
  const fields = values();
  const defaultsOnly = useProjectAttachments.value && formSnapshot({ ...fields, useProjectAttachments: false }) === baseline.value;
  props.schedules.writeEditorDraft({ ...formOwner, baseline: baseline.value, baselineValues: copy(baselineValues), values: fields, defaultsOnly }, editorDirty.value);
}
watch(Object.values(formFields), rememberForm, { deep: true, flush: 'sync' });
function restoreForm(value: Record<string, unknown>) { for (const [key, field] of Object.entries(formFields)) if (Object.hasOwn(value, key)) (field as Ref<unknown>).value = copy(value[key]); }
function resetRisk() { riskConfirmed.value = false; subjectConfirmed.value = false; deleteConfirmed.value = false; props.schedules.invalidateRefresh(); props.schedules.invalidatePreview(); }
watch(() => props.schedules.options, options => { if (!options?.canManageSchedules) resetRisk(); }, { flush: 'sync' });
function discardForm() {
  if (!formOwner || props.schedules.busy) return;
  props.schedules.discardEditorDraft(formOwner.context, formOwner.id);
  loadForm(props.schedules.selected);
}
const search = computed({get: () => position.value.scheduleSearch, set: value => {position.value.scheduleSearch = value;}});
const filter = computed({get: () => position.value.scheduleFilter, set: value => {position.value.scheduleFilter = value;}});
const planList = ref<HTMLElement>(), planBody = ref<HTMLElement>(), previewPanel = ref<HTMLElement>();
async function previewRule() {
  const owner = props.schedules.context, id = props.schedules.selected?.id;
  await action(() => props.schedules.preview(rule())); await nextTick();
  if (props.schedules.context === owner && props.schedules.selected?.id === id && props.schedules.previewResult) previewPanel.value?.scrollIntoView?.({block:"nearest"});
}
const searchInput = ref<HTMLInputElement>(), historyPanel = ref<HTMLElement>(), riskPanel = ref<HTMLDetailsElement>();
let inspection = 0;
const restoring = ref(false);
function rememberHistory(row?: ScheduleOccurrence) {
  const panel = historyPanel.value, page = props.schedules.history;
  if (!panel || !page || page.scheduleId !== position.value.scheduleId || restoring.value) return;
  const prior = position.value.scheduleHistory;
  position.value.scheduleHistory = {
    ...(prior?.scheduleId === page.scheduleId ? prior : {}),
    scheduleId: page.scheduleId, top: panel.scrollTop, left: panel.scrollLeft, last: page.items.at(-1)?.id,
    ...(row ? { occurrenceId: row.id, jobId: row.jobId, executionId: row.executionId } : {}),
  };
}
function openReport(row: ScheduleOccurrence) {
  rememberHistory(row);
  emit("report", row);
}
const linked=ref<ScheduleLocation>(),priorPlan=ref('');
const locText=(zh:string,en:string)=>locale.value==='en'?en:zh;
watch(()=>[props.schedules.context,props.schedules.selected?.id],()=>{linked.value=undefined;},{flush:'sync'});
async function locatePlan(value:string){
  const context=props.schedules.context;
  if(!context||editorDirty.value||draftConflict.value||props.schedules.busy)return false;
  const target=parseLocation(value,context),previous=props.schedules.selected?.id;
  if(target?.kind!=='schedule'||!await props.schedules.locateOccurrence(target))return false;
  linked.value=target;priorPlan.value=previous||'';position.value.scheduleId=target.id;
  resetRisk();await nextTick();historyPanel.value?.focus({preventScroll:true});historyPanel.value?.scrollIntoView?.({block:'nearest'});
  return true;
}
async function closeLocation(){
  resetRisk();linked.value=undefined;
  if(priorPlan.value)await inspectSchedule(priorPlan.value);else newSchedule();
}
async function openHistory() {
  const visit = inspection, id = props.schedules.selected?.id;
  linked.value=undefined;await props.schedules.loadHistory(); await nextTick();
  if (inspection !== visit || !id || id !== props.schedules.selected?.id) return;
  position.value.scheduleHistory = null;
  rememberHistory();
  historyPanel.value?.scrollIntoView?.({block:"nearest"}); historyPanel.value?.focus({preventScroll:true});
}
function showPlanActions() {
  const panel = riskPanel.value;
  if (!panel) return;
  panel.open = true;
  panel.querySelector("summary")?.focus({ preventScroll: true });
  panel.scrollIntoView?.({ block: "nearest" });
}
function clearSearch() { search.value = ''; searchInput.value?.focus(); }
const code = (value: string | null | undefined) => {
  if (value === 'linked-record-unavailable') return t('workbenchPosition.unavailable');
  if (!value) return t('onlineExecution.notCollected');
  const attachment = value.match(/(?:^|Error: )(?:attachment-version-conflict|undeclared-input-file|attachment-unavailable): (.+)$/);
  if (attachment) return t('onlineExecution.reasons.attachment-unavailable') + ' ' + attachment[1];
  const safe = value.match(/(?:^|Error: )([a-z][a-z0-9_-]{0,95})$/)?.[1];
  if (!safe) return t('scheduleEditor.requestFailed');
  for (const namespace of ['scheduleCodes', 'onlineExecution.reasons', 'startRejectionLabels']) if (te(namespace + '.' + safe)) return t(namespace + '.' + safe);
  return safe;
};
const reasons = computed(() => [
  ...(props.execution.dirty || props.draftDirty ? ['draft'] : []),
  ...(props.execution.localOnlyRefIds.length ? ['local'] : []),
  ...(!agentId.value ? ['agent'] : []),
]);
const snapshotChanged = computed(() => {
  if (props.schedules.selected && useProjectAttachments.value) return true;
  const saved = props.schedules.selected?.execution;
  if (!saved) return false;
  const originalTarget = saved.target.kind === "suite" ? "suite:" + saved.target.suiteId :
    saved.target.kind === "workflow" ? "workflow:" + saved.target.workflowId : "";
  const originals = saved.materials.credentials.filter(item => item.mode === "fixed-version").map(item => [item.refId,item.version]).sort();
  const fixed = Object.entries(credentialModes.value).filter(([,mode]) => mode === "fixed-version").map(([id]) => [id,fixedVersions.value[id] ?? props.schedules.materialOptions?.credentials.find(item => item.refId === id)?.version]).sort();
  return target.value !== originalTarget || agentId.value !== saved.agentId || environmentId.value !== (saved.environmentId ?? "")
    || !!workflow.value && !workflowInputsValid.value
    || saved.target.kind === 'workflow' && !sameProjectSaveValue(workflowInputs.value ?? {}, saved.target.inputs ?? {})
    || (jobSeconds.value === "" ? undefined : Math.round(Number(jobSeconds.value)*1000)) !== saved.runConfig.jobTimeoutMs
    || (scriptSeconds.value === "" ? undefined : Math.round(Number(scriptSeconds.value)*1000)) !== saved.runConfig.scriptTimeoutMs
    || JSON.stringify(originals) !== JSON.stringify(fixed);
});
const canManage = computed(() => !restoring.value && !!props.schedules.options?.canManageSchedules);
const newerPlan = computed(() => {
  const row = props.schedules.selected;
  return !!row && props.schedules.items.some(item => item.id === row.id && BigInt(item.version) > BigInt(row.version));
});
watch(() => [props.schedules.selected, canManage.value, newerPlan.value, props.schedules.context] as const, async ([row, manage, stale], _, cleanup) => {
  fixedTarget.value = null;
  riskConfirmed.value = false;
  reviewing.value = false;
  if (!row || !manage || stale) return;
  let current = true;
  cleanup(() => { current = false; });
  reviewing.value = true;
  try {
    const result = await props.schedules.reviewSaved();
    if (current) fixedTarget.value = result;
  } catch { /* Show a retry action without exposing raw snapshot or transport errors. */ }
  finally { if (current) reviewing.value = false; }
}, { immediate: true, flush: 'sync' });
watch(() => [props.execution.view?.assets.version, props.execution.view?.assets.manifestHash, savedSummary.value] as const,
  () => { riskConfirmed.value = false; }, { flush: 'sync' });
const permissionChecking = ref(false);
async function reloadPermissions() {
  const context = props.execution.context;
  if (!context || permissionChecking.value) return;
  permissionChecking.value = true;
  try { await props.schedules.load(context); }
  finally { permissionChecking.value = false; }
}
watch(() => props.schedules.options, options => { if (options && !props.schedules.selected && !editorDirty.value) { initializing = true; late.value = options.policy.lateToleranceMs / 1000; catchup.value = options.policy.catchupWindowMs / 1000; queue.value = options.policy.queueTimeoutMs / 1000; misfire.value = options.policy.misfire; overlap.value = options.policy.overlap; baseline.value = formSnapshot(); initializing = false; } }, { immediate: true });
function scheduleStatus(row:NonNullable<OnlineSchedulesStore["selected"]>) {
  const consumed = row.rule.kind==="once" && !row.nextPlannedAtUtc &&
    (row.lastAdmittedPlannedAtUtc && Date.parse(row.lastAdmittedPlannedAtUtc)===Date.parse(row.rule.atUtc)
      || row.evaluatedThroughUtc && Date.parse(row.evaluatedThroughUtc)>=Date.parse(row.rule.atUtc));
  return consumed ? "ended" : row.enabled ? "enabled" : "paused";
}
function scheduleState(row: NonNullable<OnlineSchedulesStore["selected"]>) {
  const status = scheduleStatus(row);
  return t(status === "ended" ? "runImprovements.ended" : "scheduling." + status);
}
const items = computed(() => props.schedules.items.filter(item => (!search.value || item.name.toLowerCase().includes(search.value.toLowerCase())) && (filter.value === 'all' || scheduleStatus(item) === filter.value)));
watch(() => [props.execution.context, props.execution.visible, position.value.scheduleRestore] as const, async ([context, visible, restore], _, cleanup) => {
  if (!context || !visible) return;
  const page = position.value, saved = page.scheduleId, history = page.scheduleHistory;
  const visit = ++inspection, intent = props.schedules.navigationIntent;
  const live = () => inspection === visit && position.value === page && page.scheduleId === saved
    && page.scheduleRestore === restore && intent === props.schedules.navigationIntent;
  cleanup(() => { if (inspection === visit) { inspection++; restoring.value = false; } });
  const listTop = page.scheduleListScroll, detailTop = page.scheduleDetailScroll;
  const external = props.schedules.paneRequest || props.schedules.returnTo;
  const reload = !external && !!saved && (!!restore || saved !== props.schedules.selected?.id || !!history);
  restoring.value = reload;
  if (reload || (!external && !saved && restore)) props.schedules.clearSelection();
  try {
    await props.schedules.load(context);
    if (!live() || external || props.schedules.paneRequest || props.schedules.returnTo) return;
    if (reload) {
      const cursors = new Set<string>();
      while (!props.schedules.items.some(row => row.id === saved) && props.schedules.nextBeforeId && !props.schedules.error) {
        const cursor = props.schedules.nextBeforeId;
        if (cursors.has(cursor)) break;
        cursors.add(cursor);
        await props.schedules.loadMore();
        if (!live()) return;
      }
      await props.schedules.inspect(saved);
      if (!live()) return;
      if (props.schedules.selected?.id !== saved) {
        props.schedules.error ||= "linked-record-unavailable";
        return;
      }
      if (history?.scheduleId === saved) {
        await props.schedules.loadHistory();
        if (!live()) return;
        cursors.clear();
        const target = history.occurrenceId ?? history.last;
        while (target && props.schedules.history?.nextBeforeId && !props.schedules.error
          && !props.schedules.history.items.some(row => row.id === target)) {
          const beforeId = props.schedules.history.nextBeforeId;
          if (cursors.has(beforeId) || BigInt(beforeId) <= BigInt(target)) break;
          cursors.add(beforeId);
          await props.schedules.loadHistory({ beforeId });
          if (!live()) return;
        }
      }
    }
  } finally {
    if (inspection === visit) restoring.value = false;
  }
  await nextTick();
  if (!live()) return;
  if (planList.value) planList.value.scrollTop = listTop;
  if (planBody.value) planBody.value.scrollTop = detailTop;
  if (history?.scheduleId === saved && props.schedules.history?.scheduleId === saved && historyPanel.value) {
    historyPanel.value.scrollTop = history.top;
    historyPanel.value.scrollLeft = history.left;
    const row = props.schedules.history.items.find(item => item.id === history.occurrenceId &&
      item.jobId === history.jobId && item.executionId === history.executionId);
    if (history.occurrenceId && !row) props.schedules.error ||= "linked-record-unavailable";
    const target = row && Array.from(historyPanel.value.querySelectorAll<HTMLElement>('[data-occurrence]')).find(el => el.dataset.occurrence === row.id);
    (target || historyPanel.value).focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  } else if (reload) {
    const active = planList.value?.querySelector<HTMLElement>('[aria-current="true"]');
    active?.focus({ preventScroll: true });
    active?.scrollIntoView?.({ block: "nearest" });
  }
}, { immediate: true });
function loadForm(row: OnlineSchedulesStore['selected']) {
  attachmentReview.value = undefined; attachmentApproval.value = false;
  initializing = true;
  try {
  useProjectAttachments.value = false;
  const context = props.execution.context;
  formOwner = context ? { context: copy(context), id: row?.id ?? '', version: row?.version ?? null } : null;
  riskConfirmed.value = false; subjectConfirmed.value = false; ruleTouched.value = false;
  editingWorkflowInputs.value = false;
  deleteConfirmed.value = false;
  draftConflict.value = false;
  if (!row) { resetForm(); return; }
  position.value.scheduleId = row.id;
  name.value = row.name; const e = row.execution; target.value = e.target.kind === 'suite' ? 'suite:' + e.target.suiteId : e.target.kind === 'workflow' ? 'workflow:' + e.target.workflowId : ''; agentId.value = e.agentId; environmentId.value = e.environmentId ?? '';
  workflowInputs.value = e.target.kind === 'workflow' && e.target.inputs ? JSON.parse(JSON.stringify(e.target.inputs)) : undefined;
  jobSeconds.value = e.runConfig.jobTimeoutMs === undefined ? '' : e.runConfig.jobTimeoutMs / 1000; scriptSeconds.value = e.runConfig.scriptTimeoutMs === undefined ? '' : e.runConfig.scriptTimeoutMs / 1000;
  credentialModes.value = Object.fromEntries(e.materials.credentials.map(binding => [binding.refId, binding.mode])); fixedVersions.value = Object.fromEntries(e.materials.credentials.filter(binding => binding.mode === 'fixed-version').map(binding => [binding.refId, binding.mode === 'fixed-version' ? binding.version : '']));
  zone.value = row.rule.timeZone;
  if (row.rule.kind === 'once') { ruleMode.value = 'once'; atUtc.value = row.rule.atUtc; } else {
    cron.value = row.rule.expression; dstOverlap.value = row.rule.dstOverlap;
    const basic = /^0 (\d|[1-5]\d) (\d|1\d|2[0-3]) \* \* (\*|MON|TUE|WED|THU|FRI|SAT|SUN)$/.exec(row.rule.expression.trim());
    ruleMode.value = basic ? basic[3] === "*" ? "daily" : "weekly" : "cron";
    if (basic) { minute.value = Number(basic[1]); hour.value = Number(basic[2]); if (basic[3] !== "*") weekday.value = basic[3]!; }
  }
  late.value = row.policies.lateToleranceMs / 1000; catchup.value = row.policies.catchupWindowMs / 1000; queue.value = row.policies.queueTimeoutMs / 1000; misfire.value = row.policies.misfire; overlap.value = row.policies.overlap;
  inApp.value = row.notifications.inApp; eventKinds.value = [...row.notifications.eventKinds]; channelIds.value = [...row.notifications.channelIds];
  } finally {
    workflowInputText.value = Object.fromEntries(Object.entries(workflowInputs.value ?? {}).map(([key, value]) => [key, JSON.stringify(value)]));
    baseline.value = formSnapshot();
    baselineValues = values();
    if (formOwner) {
      const ownerKey = JSON.stringify([formOwner.context, formOwner.id]);
      const saved = submittingOwner === ownerKey ? null : props.schedules.readEditorDraft(formOwner.context, formOwner.id);
      if (submittingOwner === ownerKey) props.schedules.discardEditorDraft(formOwner.context, formOwner.id);
      if (saved) {
        if (saved.rebase && saved.baselineValues && saved.version === formOwner.version) {
          const retained = Object.fromEntries(Object.entries(saved.values).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(saved.baselineValues![key])));
          restoreForm(retained);
        } else { restoreForm(saved.values); baseline.value = saved.baseline; baselineValues = saved.baselineValues ?? baselineValues; draftConflict.value = saved.version !== formOwner.version; }
      }
    }
    workflowInputSeed.value = copy(workflowInputText.value);
    initializing = false;
    rememberForm();
    resetRisk();
  }
}
watch(() => [props.schedules.selected, props.execution.context] as const, ([row]) => loadForm(row), { immediate: true, flush: 'sync' });
watch(() => [target.value, agentId.value, environmentId.value, workflowInputs.value, jobSeconds.value, scriptSeconds.value, credentialModes.value, fixedVersions.value], () => { riskConfirmed.value = false; props.schedules.invalidateRefresh(); }, { deep: true });
const clockTime = computed({get: () => [hour.value,minute.value].map(value => String(value).padStart(2,"0")).join(":"),
  set: (value: string) => { const [h,m] = value.split(":").map(Number); hour.value = h!; minute.value = m!; }});
function ruleChanged() { ruleTouched.value = true; props.schedules.invalidatePreview(); }
function rule(): ScheduleRule {
  // Preserve untouched UTC nanoseconds; presentation never reconstructs an existing rule.
  if (props.schedules.selected && !ruleTouched.value) return props.schedules.selected.rule;
  return ScheduleRuleSchema.parse(ruleMode.value === 'once' ? { kind: 'once', atUtc: atUtc.value, timeZone: zone.value } : { kind: 'cron', expression: ruleMode.value === 'cron' ? cron.value : `0 ${minute.value} ${hour.value} * * ${ruleMode.value === 'weekly' ? weekday.value : '*'}`, timeZone: zone.value, dstOverlap: dstOverlap.value });
}
function policies() { return SchedulePoliciesSchema.parse({ lateToleranceMs: Math.round(late.value * 1000), catchupWindowMs: Math.round(catchup.value * 1000), queueTimeoutMs: Math.round(queue.value * 1000), misfire: misfire.value, overlap: overlap.value }); }
function notifications() { return { inApp: inApp.value, eventKinds: [...eventKinds.value] as Array<'failed' | 'abnormal' | 'expired' | 'paused' | 'succeeded' | 'skipped'>, channelIds: [...channelIds.value] }; }
function preparation(): OnlineSchedulePreparationInput {
  const e = props.execution; if (!e.context || !e.view) throw Error('online-project-unavailable');
  const attachmentPaths = copy(schedulePaths.value);
  const attachments = [...new Map(Object.values(attachmentPaths).map(item => [item.refId, item])).values()];
  const [kind, id] = target.value.split(':');
  const { jobTimeoutMs: _job, scriptTimeoutMs: _script, ...previousSettings } = props.schedules.selected?.execution.runConfig ?? {};
  const runConfig = RunConfigSchema.parse({ ...previousSettings, ...(jobSeconds.value === '' ? {} : { jobTimeoutMs: Math.round(Number(jobSeconds.value) * 1000) }), ...(scriptSeconds.value === '' ? {} : { scriptTimeoutMs: Math.round(Number(scriptSeconds.value) * 1000) }) });
  const credentials = Object.entries(credentialModes.value).filter(([, mode]) => mode === 'fixed-version').map(([refId]) => ({ refId, mode: 'fixed-version' as const, version: fixedVersions.value[refId] ?? props.schedules.materialOptions?.credentials.find(ref => ref.refId === refId)?.version ?? '' }));
  return { context: e.context, expectedVersion: e.view.assets.version, agentId: agentId.value, target: kind === 'suite' ? { kind: 'suite', suiteId: id!, allowDraft: false } : { kind: 'workflow', workflowId: id!, ...(workflowInputs.value && Object.keys(workflowInputs.value).length ? { inputs: JSON.parse(JSON.stringify(workflowInputs.value)) } : {}) }, ...(environmentId.value ? { environmentId: environmentId.value } : {}), runConfig, materials: { projectId: e.context.scope.projectId, attachments, attachmentPaths }, credentialBindings: credentials, localOnlyRefIds: e.localOnlyRefIds, ...(props.schedules.selected?.execution.network ? { network: props.schedules.selected.execution.network } : {}) };
}
async function action(operation: () => Promise<unknown>) { try { await operation(); } catch (e) { props.schedules.error = e instanceof Error ? e.message : String(e); } }
async function refreshSnapshot() {
  resetRisk();
  editingWorkflowInputs.value = true;
  await nextTick();
  if (workflow.value && !workflowInputsValid.value) return;
  await action(() => props.schedules.prepareRefresh(preparation()));
}
async function save() {
  if (props.schedules.requiresPreview || reasons.value.length || !name.value || !target.value || !canManage.value || workflow.value && !workflowInputsValid.value) return;
  const owner = formOwner && JSON.stringify([formOwner.context, formOwner.id]); submittingOwner = owner;
  const before = attachmentContext();
  try { await action(() => props.schedules.create({ name: name.value, rule: rule(), policies: policies(), notifications: notifications() }, preparation(), materials => {
    const actual = { attachmentPaths: materials.attachmentPaths ?? {}, attachments: materials.attachments };
    if (!actual.attachments.length && !attachmentReview.value?.attachments.length) return true;
    if (before !== attachmentContext() || !canManage.value || props.schedules.selected) return false;
    if (attachmentApproval.value && sameProjectSaveValue(actual, attachmentReview.value)) {
      attachmentApproval.value = false;
      return true;
    }
    attachmentReview.value = copy(actual); attachmentApproval.value = false;
    void nextTick(() => {
      const review = reviewList.value;
      if (!review || before !== attachmentContext()) return;
      const policy = review.closest("details");
      if (policy) policy.open = true;
      review.querySelector("input")?.focus({ preventScroll: true });
      review.scrollIntoView?.({ block: "nearest" });
    });
    return false;
  })); }
  finally { if (submittingOwner === owner) submittingOwner = null; }
}
function attachmentContext() {
  return JSON.stringify([props.execution.context,props.execution.view?.assets.version,props.schedules.selected?.id,formSnapshot(),schedulePaths.value]);
}
watch(attachmentContext, () => { attachmentReview.value = undefined; attachmentApproval.value = false; }, {flush:'sync'});
watch(schedulePaths, () => { riskConfirmed.value = false; props.schedules.invalidateRefresh(); }, { deep:true });
async function update() {
  const row = props.schedules.selected; if (!row || props.schedules.requiresPreview || snapshotChanged.value || draftConflict.value) return;
  const patch: Omit<ScheduleUpdate, 'expectedVersion'> = {};
  if (name.value !== row.name) patch.name = name.value;
  if (ruleTouched.value) patch.rule = rule();
  if (reschedulingOnce.value) patch.enabled = false;
  const p = policies(); if (JSON.stringify(p) !== JSON.stringify(row.policies)) patch.policies = p;
  const n = notifications(); if (JSON.stringify(n) !== JSON.stringify(row.notifications)) patch.notifications = n;
  const owner = formOwner && JSON.stringify([formOwner.context, formOwner.id]); submittingOwner = owner;
  try { await action(() => props.schedules.update(patch, true)); }
  finally { if (submittingOwner === owner) submittingOwner = null; }
}
function resetForm() {
  name.value = ''; target.value = ''; agentId.value = ''; environmentId.value = ''; jobSeconds.value = ''; scriptSeconds.value = ''; credentialModes.value = {}; fixedVersions.value = {};
  workflowInputs.value = undefined; workflowInputsValid.value = false;
  workflowInputText.value = {};
  editingWorkflowInputs.value = false;
  ruleMode.value = 'daily'; zone.value = 'Asia/Shanghai'; hour.value = 9; minute.value = 0; weekday.value = 'MON'; cron.value = '0 0 9 * * *'; atUtc.value = ''; dstOverlap.value = 'first'; ruleTouched.value = false;
  const policy = props.schedules.options?.policy; late.value = (policy?.lateToleranceMs ?? 10000) / 1000; catchup.value = (policy?.catchupWindowMs ?? 300000) / 1000; queue.value = (policy?.queueTimeoutMs ?? 300000) / 1000; misfire.value = policy?.misfire ?? 'skip'; overlap.value = policy?.overlap ?? 'skip';
  inApp.value = true; eventKinds.value = ['failed', 'abnormal', 'expired', 'paused']; channelIds.value = []; riskConfirmed.value = false; subjectConfirmed.value = false; deleteConfirmed.value = false;
}
async function inspectSchedule(id: string) {
  inspection++; restoring.value = false; position.value.scheduleHistory = null;
  if (position.value.scheduleId !== id && planBody.value) { position.value.scheduleDetailScroll = 0; planBody.value.scrollTop = 0; }
  position.value.scheduleId = id; await action(() => props.schedules.inspect(id));
}
function newSchedule() {
  inspection++; restoring.value = false; position.value.scheduleHistory = null;
  position.value.scheduleDetailScroll = 0; if (planBody.value) planBody.value.scrollTop = 0;
  position.value.scheduleId = ""; props.schedules.clearSelection(); if (!props.schedules.selected) loadForm(null);
}
function short(value: string) { return value.length > 24 ? value.slice(0, 12) + '…' : value; }
function time(value: string | null) { if (!value) return t('onlineExecution.notCollected'); return new Intl.DateTimeFormat(locale.value, { timeZone: props.schedules.selected?.rule.timeZone ?? 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23' }).format(new Date(value)) + ' ' + (props.schedules.selected?.rule.timeZone ?? 'Asia/Shanghai'); }
</script>
<template>
<section class="schedules online-surface">
  <div class="schedule-columns">
    <nav ref="planList" class="schedule-list" @scroll="position.scheduleListScroll = ($event.currentTarget as HTMLElement).scrollTop" :aria-label="t('scheduling.title')">
      <header class="schedule-actions">
        <OperationsLocator v-if="schedules.context" :scope="JSON.stringify(schedules.context)" :locate="locatePlan" :disabled="schedules.busy||editorDirty||draftConflict||!!schedules.refreshCandidate"/>
        <button class="primary" :disabled="!canManage || schedules.busy" @click="newSchedule">{{ t('scheduleEditor.new') }}</button>
      </header>
      <div class="schedule-toolbar">
        <input ref="searchInput" v-model="search" data-testid="schedule-search" :aria-label="t('scheduleEditor.search')" :placeholder="t('scheduleEditor.search')" />
        <button v-if="search" data-testid="schedule-clear-search" @click="clearSearch">{{ t('scheduleEditor.clearSearch') }}</button>
        <select v-model="filter" data-testid="schedule-filter" :aria-label="t('scheduleEditor.filter')"><option value="all">{{ t('scheduleEditor.all') }}</option><option value="enabled">{{ t('scheduling.enabled') }}</option><option value="paused">{{ t('scheduling.paused') }}</option><option value="ended">{{ t('runImprovements.ended') }}</option></select>
      </div>
      <p v-if="!items.length" class="empty-state">{{ t(search || filter !== 'all' ? 'scheduleEditor.noMatches' : 'scheduleEditor.empty') }}</p><ul><li v-for="item in items" :key="item.id"><button class="plan-row" data-testid="schedule-open" :aria-current="schedules.selected?.id === item.id ? 'true' : undefined" @click="inspectSchedule(item.id)"><strong :title="item.name">{{ item.name }}</strong><span>{{ scheduleState(item) }}</span></button></li></ul><button v-if="schedules.nextBeforeId" data-testid="schedule-list-more" @click="schedules.loadMore()">{{ t('scheduleRun.more') }}</button></nav>
    <main class="schedule-detail">
      <header class="plan-heading"><h2>{{ schedules.selected?.name || t(canManage ? 'scheduleEditor.new' : 'scheduling.title') }}</h2><span v-if="schedules.selected" class="plan-state">{{ scheduleState(schedules.selected) }}</span><button v-if="schedules.selected" data-testid="schedule-history-open" @click="openHistory">{{ t('runRecords.planHistory') }}</button></header>

      <p v-if="restoring" role="status">{{ t('scheduleEditor.loading') }}</p>
      <section v-else-if="!canManage && !schedules.selected" class="permission-empty" data-testid="schedule-permission-empty">
        <p v-if="schedules.options">{{ t('scheduleEditor.permission') }}</p>
        <p v-else-if="!schedules.error" role="status">{{ t('scheduleEditor.loading') }}</p>
        <p v-if="schedules.error" role="alert">{{ code(schedules.error) }}</p>
        <button data-testid="schedule-permission-recheck" :disabled="permissionChecking" @click="reloadPermissions">{{ t('scheduleEditor.recheckPermission') }}</button>
      </section>
      <template v-else>

      <div ref="planBody" class="plan-body" @scroll="position.scheduleDetailScroll = ($event.currentTarget as HTMLElement).scrollTop">
      <p v-if="!schedules.selected">{{ t('scheduling.initialPaused') }}</p><p v-if="!canManage">{{ t('scheduleEditor.permission') }}</p><p v-if="schedules.options && !schedules.options.schedulerAvailable">{{ t('scheduleEditor.unavailable') }}</p>
      <p v-if="schedules.error" role="alert">{{ code(schedules.error) }}</p>

      <fieldset class="plan-form" :disabled="!canManage || schedules.busy">
        <h3>{{ t('runRecords.scheduleConfig') }}</h3>
        <label>{{ t('scheduling.name') }}<input v-model="name" maxlength="128" data-testid="schedule-name" /></label>
        <label>{{ t('scheduling.target') }}<select v-model="target" data-testid="schedule-target"><option value="">{{ t('scheduling.target') }}</option><option v-for="item in execution.project?.suites ?? []" :key="item.id" :value="'suite:' + item.id">{{ item.name }}</option><option v-for="item in execution.project?.workflows ?? []" :key="item.id" :value="'workflow:' + item.id">{{ item.name }}</option></select></label>
        <RunWorkflowInputs v-if="workflow" :key="target" :workflow="workflow" :initial-inputs="initialWorkflowInputs" :initial-draft="workflowInputSeed" :fixed-inputs="fixedWorkflowInputs" @draft-change="workflowInputText = $event" @edit="editingWorkflowInputs = true" @change="(values, valid) => { workflowInputs = values; workflowInputsValid = valid; }" />

        <label>{{ t('scheduleEditor.environment') }}<select v-model="environmentId"><option value="">{{ t('onlineExecution.baseEnvironment') }}</option><option v-for="env in execution.project?.environments ?? []" :key="env.id" :value="env.id">{{ env.name }}</option></select></label>
        <label>{{ t('scheduling.agent') }}<select v-model="agentId" data-testid="schedule-agent"><option value="">{{ t('scheduling.blocked.agent') }}</option><option v-for="agent in execution.agents?.agents ?? []" :key="agent.id" :value="agent.id" :disabled="agent.availability !== 'available' || agent.configuration.status !== 'applied'">{{ agent.name }} · {{ t('onlineExecution.states.' + agent.availability) }}<template v-if="agent.configuration.status !== 'applied'"> · {{ t('scheduleAgentConfig.' + agent.configuration.status) }}</template></option></select></label>
        <details v-if="schedules.selected" :open="snapshotChanged || !!schedules.refreshCandidate" class="plan-options snapshot-options"><summary>{{ t('scheduleEditor.refresh') }}</summary><details class="field-help"><summary>{{ t('editorActions.help') }}</summary><p>{{ t('scheduleRun.refreshHint') }}</p></details>
          <button data-testid="schedule-refresh-snapshot" :disabled="reasons.length > 0 || !target || !!workflow && !workflowInputsValid" @click="refreshSnapshot">{{ t('scheduleEditor.refresh') }}</button>
          <section v-if="schedules.refreshCandidate" data-testid="schedule-snapshot-diff"><h3>{{ t('scheduleEditor.diff') }}</h3><div class="table-scroll"><table><thead><tr><th>{{ t('scheduleEditor.area') }}</th><th>{{ t('scheduleEditor.before') }}</th><th>{{ t('scheduleEditor.after') }}</th></tr></thead><tbody><tr v-for="area in schedules.refreshCandidate.preparation.snapshotDiff.areas" :key="area.area"><th>{{ t('scheduleEditor.areas.' + area.area) }} · {{ t(area.changed ? 'scheduleEditor.changed' : 'scheduleEditor.unchanged') }}</th><td v-for="(value, side) in [area.before, area.after]" :key="side"><template v-if="value"><span v-if="value.name">{{ value.name }}</span><div v-for="(origin, index) in value.origins" :key="index">{{ origin ?? t('scheduleEditor.runtimeOrigin') }}</div><ul v-if="value.ids"><li v-for="id in value.ids" :key="id" :title="id">{{ short(id) }}</li></ul><span v-if="value.count !== undefined">{{ t('scheduleEditor.count') }}: {{ value.count }}</span><span v-if="value.version">{{ t('scheduleDetails.version') }}: {{ value.version }}</span><span v-if="value.fingerprint" :title="value.fingerprint">{{ short(value.fingerprint) }}</span><details v-if="value.fingerprint || value.ids?.some(id => id.length > 24)"><summary>{{ t('scheduleOriginal.comparison') }}</summary><ul><li v-for="id in value.ids ?? []" :key="id"><code>{{ id }}</code></li></ul><code v-if="value.fingerprint">{{ value.fingerprint }}</code></details></template><span v-else>{{ t('scheduleEditor.noPrevious') }}</span></td></tr></tbody></table></div><ScheduleAttachments :materials="schedules.refreshCandidate.preparation.execution.materials" /><button data-testid="schedule-confirm-refresh" @click="schedules.confirmRefresh()">{{ t(schedules.selected.enabled ? 'scheduleEditor.refreshAndPause' : 'scheduleEditor.confirmRefresh') }}</button></section>
        </details>
        <fieldset class="trigger-rule" @input="ruleChanged" @change="ruleChanged"><legend>{{ t('scheduleEditor.rule') }}</legend>
          <select v-model="ruleMode" data-testid="schedule-rule-mode" :aria-label="t('scheduleEditor.rule')"><option value="daily">{{ t('scheduleEditor.daily') }}</option><option value="weekly">{{ t('scheduleEditor.weekly') }}</option><option value="cron">{{ t('scheduleEditor.cron') }}</option><option value="once">{{ t('scheduleEditor.once') }}</option></select>
          <label>{{ t('scheduleEditor.zone') }}<input v-model="zone" data-testid="schedule-zone" /></label>
          <template v-if="ruleMode === 'daily' || ruleMode === 'weekly'"><input v-model="clockTime" data-testid="schedule-time" type="time" :aria-label="t('scheduleHistory.planned')" /><select v-if="ruleMode === 'weekly'" v-model="weekday" data-testid="schedule-weekday" :aria-label="t('scheduleEditor.weekday')"><option v-for="day in ['MON','TUE','WED','THU','FRI','SAT','SUN']" :key="day" :value="day">{{ t('scheduleEditor.days.' + day) }}</option></select></template>
          <label v-if="ruleMode === 'cron'">{{ t('scheduleEditor.cron') }}<input v-model="cron" data-testid="schedule-cron" /></label>
          <label v-if="ruleMode === 'once'" class="once-instant">{{ t('scheduleEditor.atUtc') }}<input v-model="atUtc" data-testid="schedule-at" placeholder="2035-01-01T00:00:00.000Z" /></label>
          <details v-if="ruleMode !== 'once'" class="dst"><summary>{{ t('scheduleEditor.dst') }}</summary><label>{{ t('scheduleEditor.dst') }}<select v-model="dstOverlap"><option value="first">{{ t('scheduleEditor.first') }}</option><option value="both">{{ t('scheduleEditor.both') }}</option></select></label></details>
        </fieldset>
        <p v-if="reschedulingOnce" role="status">{{ t('scheduleEditor.rescheduleHint') }}</p>
        <button data-testid="schedule-preview" @click="previewRule">{{ t('scheduleEditor.preview') }}</button>
        <p v-if="schedules.requiresPreview && canManage" role="status">{{ locText('已保留规则草稿。请重新预览触发时间后再保存。', 'Your rule draft was kept. Preview the run times again before saving.') }}</p>
        <section v-if="schedules.previewResult" ref="previewPanel" class="plan-preview" data-testid="schedule-preview-results">
          <p v-if="!schedules.previewResult.candidates.length" role="status">{{ t('scheduleEditor.previewEmpty') }}</p>
          <ol><li v-for="candidate in schedules.previewResult.candidates.slice(0,2)" :key="candidate.plannedAtUtc"><time :title="candidate.plannedAtUtc">{{ candidate.localTime }} {{ candidate.offset }}</time></li></ol>
          <details v-if="schedules.previewResult.candidates.length > 2"><summary>{{ t('scheduleEditor.previewTitle') }} ({{ schedules.previewResult.candidates.length }})</summary><ol><li v-for="candidate in schedules.previewResult.candidates.slice(2)" :key="candidate.plannedAtUtc"><time :title="candidate.plannedAtUtc">{{ candidate.localTime }} {{ candidate.offset }}</time></li></ol></details>
          <p v-for="notice in schedules.previewResult.notices" :key="notice">{{ code(notice) }}</p></section>
        <details class="plan-options"><summary>{{ t('runRecords.planPolicy') }}</summary>
      <section v-if="schedules.options"><h3>{{ t('schedulePolicy.title') }}</h3><dl><dt>{{ t('schedulePolicy.minInterval') }}</dt><dd>{{ schedules.options.policy.minIntervalMs / 1000 }} {{ t('schedulePolicy.seconds') }} · {{ t('schedulePolicy.sources.' + schedules.options.sources.minIntervalMs) }}</dd><dt>{{ t('schedulePolicy.maxQueue') }}</dt><dd>{{ schedules.options.policy.maxQueueTimeoutMs / 1000 }} {{ t('schedulePolicy.seconds') }} · {{ schedules.options.sources.maxQueueTimeoutMs ? t('schedulePolicy.sources.' + schedules.options.sources.maxQueueTimeoutMs) : t('onlineExecution.notCollected') }}</dd><dt>{{ t('schedulePolicy.maxSchedules') }}</dt><dd>{{ schedules.options.policy.maxSchedules }}</dd><dt>{{ t('schedulePolicy.versions') }}</dt><dd>{{ t('schedulePolicy.sources.workspace') }} {{ schedules.options.policyVersion.workspace }} / {{ t('schedulePolicy.sources.project') }} {{ schedules.options.policyVersion.project }}</dd></dl></section>
        <label>{{ t('scheduleRun.job') }}<input v-model="jobSeconds" type="number" min="0.001" step="0.001" :placeholder="t('scheduleRun.inherit')" data-testid="schedule-job-seconds" /></label><label>{{ t('scheduleRun.script') }}<input v-model="scriptSeconds" type="number" min="0.001" step="0.001" :placeholder="t('scheduleRun.inherit')" data-testid="schedule-script-seconds" /></label>
        <fieldset v-if="canManage" data-testid="schedule-attachment-source">
          <legend>{{ locText('计划附件','Schedule attachments') }}</legend>
          <p>{{ schedules.selected && !useProjectAttachments ? locText('刷新沿用原计划快照中的附件。','Refresh keeps attachments from the original schedule snapshot.') :
            locText('使用项目默认附件，按目标实际依赖筛选。','Use project defaults required by the selected target.') }}</p>
          <p v-if="execution.temporaryBindings">{{ locText('本次手动运行的临时附件不会写入计划。','One-time attachments apply only to the manual run.') }}</p>
          <label v-if="schedules.selected"><input type="checkbox" v-model="useProjectAttachments" data-testid="schedule-use-defaults" />
            {{ locText('刷新时改用项目默认附件','Use project defaults on refresh') }}</label>
          <ScheduleAttachments v-if="schedules.selected" :materials="schedules.selected.execution.materials" />
          <section v-else-if="attachmentReview" ref="reviewList" data-testid="schedule-attachment-review">
            <ScheduleAttachments :materials="attachmentReview" />
            <label><input v-model="attachmentApproval" type="checkbox" data-testid="approve-schedule-attachments" />
              {{ locText('已核对固定附件。启用后，后续定时运行将重复使用这些版本。','I reviewed the fixed attachments. Future scheduled runs will reuse these versions once enabled.') }}</label>
          </section>
        </fieldset>
        <fieldset><legend>{{ t('scheduleRun.materials') }}</legend><button data-testid="schedule-material-options" @click="schedules.loadMaterialOptions()">{{ t('scheduleRun.loadMetadata') }}</button><details class="field-help"><summary>{{ t('editorActions.help') }}</summary><p>{{ t('scheduleRun.materialHint') }}</p></details><label v-for="credential in schedules.materialOptions?.credentials ?? []" :key="credential.refId">{{ credential.refId }}<select :value="credentialModes[credential.refId] ?? 'current-at-trigger'" data-testid="schedule-credential-mode" @change="credentialModes[credential.refId] = ($event.target as HTMLSelectElement).value"><option value="current-at-trigger">{{ t('scheduleRun.current') }}</option><option value="fixed-version">{{ t('scheduleRun.fixed') }}</option></select><input v-if="credentialModes[credential.refId] === 'fixed-version'" :aria-label="t('scheduleDetails.version')" :value="fixedVersions[credential.refId] ?? credential.version" @input="fixedVersions[credential.refId] = ($event.target as HTMLInputElement).value" /></label></fieldset>
        <label>{{ t('scheduleEditor.late') }}<input v-model.number="late" type="number" min="1" step="0.001" /></label>
        <label>{{ t('scheduleEditor.misfire') }}<select v-model="misfire"><option value="skip">{{ t('scheduleEditor.skipMissed') }}</option><option value="catch-up-one">{{ t('scheduleEditor.catchupOne') }}</option></select></label>
        <label>{{ t('scheduleEditor.catchup') }}<input v-model.number="catchup" type="number" min="1" step="0.001" /></label>
        <label>{{ t('scheduleEditor.overlap') }}<select v-model="overlap"><option value="skip">{{ t('scheduleEditor.skipOverlap') }}</option><option value="queue-one">{{ t('scheduleEditor.queueOne') }}</option></select></label>
        <label>{{ t('scheduleEditor.queue') }}<input v-model.number="queue" type="number" min="1" step="0.001" data-testid="schedule-queue-seconds" /></label><details class="field-help"><summary>{{ t('editorActions.help') }}</summary><p>{{ t('scheduleEditor.queueHint') }}</p></details>
        </details>
        <details class="plan-options"><summary>{{ t('scheduleEditor.notifications') }}</summary><label><input v-model="inApp" type="checkbox" data-testid="schedule-inapp" />{{ t('scheduleEditor.inApp') }}</label><label v-for="event in ['failed','abnormal','expired','paused','succeeded','skipped']" :key="event"><input v-model="eventKinds" type="checkbox" :value="event" />{{ t('scheduleEditor.events.' + event) }}</label><label v-for="channel in schedules.options?.channels ?? []" :key="channel.id"><input v-model="channelIds" type="checkbox" :value="channel.id" />Webhook · {{ channel.name }}</label></details>
        <template v-if="!schedules.selected"><p v-for="reason in reasons" :key="reason">{{ t('scheduling.blocked.' + reason) }}</p></template>
        <template v-else>
          <details class="plan-options"><summary>{{ t('runRecords.scheduleMore') }}</summary>
      <dl v-if="schedules.selected"><dt>{{ t('scheduleDetails.version') }}</dt><dd>{{ schedules.selected.version }}</dd><dt>{{ t('scheduleDetails.snapshot') }}</dt><dd>{{ schedules.selected.snapshotVersion }}</dd><dt>{{ t('scheduleDetails.fingerprint') }}</dt><dd><span data-testid="schedule-fingerprint" :title="schedules.selected.manifestHash">{{ short(schedules.selected.manifestHash) }}</span><details data-testid="schedule-full-fingerprint"><summary>{{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ schedules.selected.manifestHash }}</code></details></dd></dl>
          <p v-for="reason in reasons" :key="reason">{{ t('scheduling.blocked.' + reason) }}</p>
          </details>
          <details ref="riskPanel" class="plan-options risk"><summary>{{ t(schedules.selected.enabled ? 'scheduleEditor.manageStatus' : 'scheduleEditor.risk') }}</summary><div v-if="savedSummary" class="saved-schedule">
            <section v-if="fixedTarget" data-testid="schedule-fixed-target" class="fixed-target">
              <strong>{{ t('scheduleEditor.executionSnapshot') }} · {{ fixedTarget.snapshotVersion }} · #{{ fixedTarget.snapshotId }}</strong>
              <div>{{ fixedTarget.targetName || savedSummary.targetId }} · {{ fixedTarget.environment?.name ?? t('onlineExecution.baseEnvironment') }}</div>
              <ul><li v-for="(dest, i) in fixedTarget.destinations" :key="i">
                {{ t(dest.source === 'environment' ? 'scheduleEditor.environmentOrigin' : 'scheduleEditor.requestOrigin') }} · {{ dest.origin ?? t('scheduleEditor.runtimeOrigin') }}
              </li></ul>
              <small>{{ t('scheduleEditor.originLimit') }}</small>
            </section>
            <p v-else-if="reviewing" role="status">{{ t('scheduleEditor.reviewing') }}</p>
            <p v-else-if="canManage" role="alert">{{ t('scheduleEditor.reviewFailed') }}
              <button type="button" @click="inspectSchedule(schedules.selected.id)">{{ t('scheduleEditor.retryReview') }}</button>
            </p>
            <div data-testid="schedule-current-target">
              <small>{{ t('scheduleEditor.currentOnly') }}</small> · {{ savedSummary.name || t('runImprovements.unavailable') }} · {{ savedSummary.env || t('runImprovements.unavailable') }}
              <span v-for="origin in savedSummary.origins" :key="origin"> · {{ origin }}</span>
            </div>
            <div>{{ t('runImprovements.scheduleVersion',{version:schedules.selected.version}) }} · {{ t('scheduling.agent') }} · {{ savedSummary.agent || t('runImprovements.unavailable') }} #{{ schedules.selected.execution.agentId }}</div>
            <details><summary>{{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ savedSummary.targetId }} · {{ schedules.selected.execution.agentId }}</code></details>
            <div>{{ savedSummary.rule }} · {{ savedSummary.zone }}</div>
            <div v-if="savedSummary.next || (!noNext && !editorDirty && schedules.previewResult?.candidates[0])">{{ t('runImprovements.next') }} · {{ savedSummary.next || schedules.previewResult?.candidates[0]?.plannedAtUtc }} UTC</div>
            <button v-if="!noNext && !savedSummary.next && !editorDirty && !draftConflict && !schedules.previewResult" type="button" @click="previewRule">{{ t("runImprovements.previewSaved") }}</button>
            <p v-if="!savedSummary.next && !editorDirty && !draftConflict && noNext" role="status">{{ t("scheduleCodes.schedule-no-future-trigger") }}</p>
          </div>
          <template v-if="!schedules.selected.enabled">
            <p v-if="editorDirty" role="status">{{ t('runImprovements.saveFirst') }}</p><p>{{ t('scheduleEditor.riskHint') }}</p><p>{{ t('scheduleEditor.scriptRisk') }}</p><label><input v-model="riskConfirmed" :disabled="!canEnable" type="checkbox" data-testid="schedule-risk-confirm" />{{ t('scheduleEditor.confirmRisk') }}</label><button data-testid="schedule-enable" :disabled="!canEnable || !riskConfirmed" @click="enableSaved">{{ t('scheduleEditor.enable') }}</button>
          </template>
          <button v-else data-testid="schedule-pause" :disabled="!canManage || schedules.busy" @click="schedules.update({ enabled: false })">{{ t('scheduleEditor.pause') }}</button>
          <section><h3>{{ t('scheduleEditor.reauthorize') }}</h3><p>{{ schedules.selected.subjectUserId }} → {{ execution.context?.ownerId }}</p><p>{{ t('scheduleEditor.subjectHint') }}</p><label><input v-model="subjectConfirmed" type="checkbox" data-testid="schedule-subject-confirm" />{{ t('scheduleEditor.confirmSubject') }}</label><button data-testid="schedule-reauthorize" :disabled="editorDirty || draftConflict || !!schedules.refreshCandidate || !subjectConfirmed" @click="schedules.update({ reauthorize: true, enabled: false })">{{ t('scheduleEditor.reauthorize') }}</button></section>
          <section><p>{{ t('scheduleRun.deleteHint') }}</p><label><input v-model="deleteConfirmed" type="checkbox" data-testid="schedule-delete-confirm" />{{ t('scheduleRun.confirmDelete') }}</label><button data-testid="schedule-delete" :disabled="!deleteConfirmed" @click="schedules.remove()">{{ t('scheduleRun.delete') }}</button></section></details>

        </template>
      </fieldset>
      <button v-if="schedules.selected" data-testid="schedule-notification-history-open" @click="schedules.loadNotificationHistory()">{{ t('scheduleCenter.history') }}</button>
      <section v-if="schedules.notificationHistory" data-testid="schedule-notification-history">
        <h3>{{ t('scheduleCenter.history') }}</h3><h4>{{ t('scheduleCenter.sources') }}</h4>
        <ul><li v-for="source in [...schedules.notificationHistory.sources, ...(schedules.notificationHistory.pauseSource ? [schedules.notificationHistory.pauseSource] : [])]" :key="source.sourceId"><strong v-if="source === schedules.notificationHistory.pauseSource">{{ t('scheduleCenter.pauseSource') }} · </strong>{{ source.sourceId }} · {{ t('scheduleDetails.version') }} {{ source.sourceVersion ?? t('onlineExecution.notCollected') }} · {{ t('scheduleCenter.observations.' + source.observationState) }}<p v-if="source.inApp !== null">{{ t(source.inApp ? 'scheduleCenter.inAppOn' : 'scheduleCenter.inAppOff') }}</p><p v-if="source.eventId">{{ t('scheduleCenter.eventId') }} {{ source.eventId }}</p></li></ul>
        <button v-if="schedules.notificationHistory.nextSourceBeforeId" data-testid="schedule-notification-sources-more" @click="schedules.loadNotificationHistory({ sourceBeforeId: schedules.notificationHistory.nextSourceBeforeId })">{{ t('scheduleCenter.moreSources') }}</button>
        <article v-for="event in schedules.notificationHistory.items" :key="event.eventId"><h4>{{ event.sourceId }} · {{ event.sourceVersion }}</h4><p v-if="event.detailState === 'expired'">{{ t('scheduleCenter.detailExpired') }}</p><p>{{ t(event.inApp ? 'scheduleCenter.inAppOn' : 'scheduleCenter.inAppOff') }}</p><p>{{ t('scheduleDelivery.' + event.notificationState) }}</p><p v-for="reason in event.reasonCodes" :key="reason">{{ code(reason) }}</p><OnlineDeliveryList :deliveries="event.deliveries" /></article>
        <button v-if="schedules.notificationHistory.nextBeforeId" data-testid="schedule-notification-events-more" @click="schedules.loadNotificationHistory({ beforeId: schedules.notificationHistory.nextBeforeId })">{{ t('scheduleCenter.moreEvents') }}</button>
      </section>
      <section v-if="schedules.history" ref="historyPanel" @scroll="rememberHistory()" class="history-scroll" data-testid="schedule-history" role="region" :aria-label="t('scheduleHistory.title')" tabindex="0"><h3>{{ t('scheduleHistory.title') }}</h3><p>{{ t('scheduleHistory.states.' + schedules.history.evaluationStatus) }}<template v-if="schedules.history.pausedReasonCode"> · {{ code(schedules.history.pausedReasonCode) }}</template></p>
        <div v-if="linked&&schedules.selected" class="linked-recovery" data-testid="schedule-recovery">
          <strong>{{locText('执行记录','Occurrence')}} #{{linked.occurrence}}</strong>
          <span>{{locText('原身份','Original identity')}} #{{linked.user}} · {{locText('计划代理','Plan agent')}} #{{schedules.selected.execution.agentId}} · {{locText('调度权限','Schedule access')}} {{canManage?locText('允许','Allowed'):locText('无权限','Denied')}}</span>
          <button type="button" :disabled="schedules.busy||editorDirty" @click="closeLocation">{{locText('关闭定位','Close location')}}</button>
          <button v-if="canManage" type="button" @click="showPlanActions">{{locText('核对恢复操作','Review recovery options')}}</button>
        </div>
        <table><thead><tr><th v-for="column in ['planned','delay','queue','actual','verdict','archive','notification','reason']" :key="column">{{ t('scheduleHistory.' + column) }}</th></tr></thead><tbody><tr v-for="row in schedules.history.items" :key="row.id"><td><time :title="row.plannedAtUtc">{{ time(row.plannedAtUtc) }}</time><p>{{ t('scheduleDetails.version') }} {{ row.revision }}</p></td><td>{{ row.delayMs }} ms</td><td>{{ t('scheduleHistory.states.' + row.state) }}<p><time :title="row.queueDeadlineUtc">{{ time(row.queueDeadlineUtc) }}</time></p></td><td>{{ row.execution.availability === 'available' ? t('onlineExecution.states.' + row.execution.state) : t('scheduleHistory.states.' + row.execution.availability) }}<p>{{ t('onlineExecution.notCollected') }}</p></td><td>{{ row.execution.verdict ? t('onlineExecution.states.' + row.execution.verdict) : t('onlineExecution.notCollected') }}</td><td>{{ row.execution.reportState ? t('onlineExecution.states.' + row.execution.reportState) : t('onlineExecution.notCollected') }}<p>{{ row.execution.released === null ? t('onlineExecution.notCollected') : t(row.execution.released ? 'onlineExecution.states.released' : 'onlineExecution.states.retained') }}</p><button v-if="row.jobId" data-testid="schedule-original-report" :data-occurrence="row.id" @click="openReport(row)">{{ t('scheduleHistory.originalReport') }}</button></td><td>{{ t('scheduleHistory.notificationIndependent') }}</td><td>{{ code(row.reasonCode) }}<details><summary>{{ t('scheduleHistory.identity') }}</summary><dl><dt>ID</dt><dd>{{ row.id }}</dd><dt>Job</dt><dd>{{ row.jobId ?? t('scheduleHistory.notSubmitted') }}</dd><dt>{{ t('scheduleHistory.executionId') }}</dt><dd>{{ row.executionId ?? t('scheduleHistory.notSubmitted') }}</dd><dt>{{ t('scheduleHistory.observed') }}</dt><dd>{{ time(row.observedAtUtc) }}</dd></dl></details></td></tr></tbody></table>
        <h4>{{ t('scheduleHistory.missed') }}</h4><ul><li v-for="window in schedules.history.missedWindows" :key="window.id"><time :title="window.fromUtc">{{ time(window.fromUtc) }}</time> → <time :title="window.throughUtc">{{ time(window.throughUtc) }}</time> · {{ window.missedCount === null ? t('scheduleHistory.countUnknown') : window.missedCount }} · {{ code(window.reasonCode) }}</li></ul>
        <button v-if="schedules.history.nextBeforeId" data-testid="schedule-history-more" @click="schedules.loadHistory({ beforeId: schedules.history.nextBeforeId })">{{ t('schedulePagination.occurrences') }}</button><button v-if="schedules.history.nextMissedBeforeId" data-testid="schedule-missed-more" @click="schedules.loadHistory({ missedBeforeId: schedules.history.nextMissedBeforeId })">{{ t('schedulePagination.missed') }}</button>
      </section>
      </div>
      <footer class="plan-actions">
        <span v-if="editorDirty">{{ t('testing.unsaved') }}</span>
        <span v-if="draftConflict" role="alert">{{ t('scheduleCodes.version_conflict') }}</span>
        <button v-if="editorDirty || draftConflict || schedules.refreshCandidate" data-testid="schedule-discard" :disabled="schedules.busy" @click="discardForm">{{ t('common.cancel') }}</button>
        <button v-if="!schedules.selected" class="primary" data-testid="schedule-save" :disabled="!!attachmentReview && !attachmentApproval || !canManage || schedules.busy || schedules.requiresPreview || reasons.length > 0 || !name || !target || !!workflow && !workflowInputsValid" @click="save">{{ !attachmentReview && Object.keys(schedulePaths).length ? locText('核对计划附件','Review schedule attachments') : t('scheduling.savePaused') }}</button>
        <template v-else><button data-testid="schedule-update" :disabled="!canManage || schedules.busy || schedules.requiresPreview || snapshotChanged || draftConflict" @click="action(update)">{{ t(reschedulingOnce ? 'scheduleEditor.saveAndPause' : 'runRecords.saveSettings') }}</button>
          <button class="primary" :disabled="!canManage || schedules.busy || (!schedules.selected.enabled && snapshotChanged)" data-testid="schedule-action-options" @click="showPlanActions">{{ t(schedules.selected.enabled ? 'scheduleEditor.pauseOptions' : 'scheduleEditor.enableOptions') }}</button></template>
      </footer>
      </template>
    </main>
  </div>
</section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>

.schedules, .schedule-columns { min-width:0; min-height:0; flex:1; display:flex; }
.schedule-columns { display:grid; grid-template-columns:minmax(215px,33%) minmax(0,1fr); gap:8px; padding:9px; }
.linked-recovery{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 0}
.schedule-actions {
  display:grid;
  grid-template-columns:auto minmax(0,1fr) auto;
  gap:7px;
  align-items:center;
  margin-bottom:8px;
}
.schedule-actions .ops-locator { display:contents; }
.schedule-actions .primary { grid-row:1; grid-column:2 / -1; justify-self:end; }
.schedule-actions :deep(.ops-locator input) { grid-column:1 / 3; min-width:0; }
.schedule-actions :deep(.ops-locator span) { grid-column:1 / -1; }
.schedule-list,.schedule-detail { min-width:0; min-height:0; overflow:auto; padding:12px; border:1px solid var(--border); border-radius:7px; background:var(--bg); }
.schedule-toolbar,.plan-heading,.plan-actions { display:flex;align-items:center; gap:7px; flex-wrap:wrap; }
.schedule-toolbar input { flex:1 1 208px; min-width:0; width:100%; }
.schedule-toolbar select { flex:1 0 auto; max-width:100%; }
.schedule-list ul { list-style:none; margin:12px 0; padding:0; }
.schedule-list .plan-row { width:100%; min-height:38px; display:flex; justify-content:space-between; align-items:center; border:0; border-bottom:1px solid var(--border); border-radius:0; padding:5px 9px; text-align:start; }
.plan-row strong { overflow-wrap:anywhere; }.plan-row span,.plan-state { padding:1px 5px; background:var(--subtle); border-radius:4px; white-space:nowrap; }
.plan-row[aria-current] { box-shadow:inset 3px 0 var(--accent); background:var(--active-weak); }
.plan-heading { border-bottom:1px solid var(--border); padding-bottom:10px; }
.plan-heading h2 { margin:0; font-size:18px; }.plan-heading button { margin-left:auto; color:var(--accent); border:0; }
.plan-form { display:block; min-width:0; padding:0; margin:0; border:0; }
.plan-form h3 { margin:10px 0 6px; }.plan-form > label { display:grid; grid-template-columns:minmax(80px,16%) minmax(0,260px); align-items:center; gap:8px; margin:4px 0; }
.plan-form input,.plan-form select { max-width:100%; min-width:0; }
.trigger-rule { display:flex; flex-wrap:wrap; align-items:center; gap:8px; border:0; border-top:1px solid var(--border); padding:8px 0; margin-top:13px; }
.trigger-rule legend { font-weight:600; }.trigger-rule label { display:flex; align-items:center; gap:4px; }.trigger-rule input[type=number] { width:48px; }
.plan-options { border-top:1px solid var(--border); padding:7px 0; }.plan-options summary { cursor:pointer; font-weight:500; }
.plan-options label { display:flex; gap:7px; align-items:center; margin:5px 0; flex-wrap:wrap; }.plan-actions { justify-content:flex-end; padding:10px 0; border-top:1px solid var(--border); }
.primary { color:var(--on-accent); background:var(--accent); border-color:var(--accent); }
.schedule-detail > button { margin:8px 6px 10px 0; }.history-scroll { overflow:auto; max-height:440px; }.history-scroll table { min-width:1280px; } .table-scroll { overflow:auto; max-height:360px; }
dl { display:grid; grid-template-columns:minmax(90px,28%) minmax(0,1fr); gap:5px 12px; } dd { margin:0; overflow-wrap:anywhere; }
@container(max-width:650px){.schedule-columns{grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(100px,30%) minmax(0,1fr);} }
.schedule-detail { display:flex; flex-direction:column; overflow:hidden; }
.permission-empty { margin:auto; max-width:480px; text-align:center; overflow-wrap:anywhere; }
.plan-body { flex:1; min-height:0; overflow:auto; }
.plan-heading,.plan-actions { flex:none; }
.plan-preview ol { display:flex; flex-wrap:wrap; gap:7px 12px; padding-left:0; list-style:none; margin:4px 0; }
.trigger-rule .dst { font-size:12px; color:var(--text-muted); }
.trigger-rule .once-instant { max-width:100%; flex-wrap:wrap; }
.once-instant input { width:34ch; font-family:monospace; }
.saved-schedule { display:grid; gap:6px; overflow-wrap:anywhere; }
.fixed-target { padding:10px; background:var(--subtle); border-radius:5px; }
.fixed-target ul { padding-inline-start:20px; margin:6px 0; max-height:160px; overflow:auto; }
</style>
