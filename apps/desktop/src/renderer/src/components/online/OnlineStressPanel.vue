<script setup lang="ts">
import RevisionLink from "../RevisionLink.vue";
import { orderPlans } from "../../execution/scenarioLoad.js";
import { FileOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { runOnlineStress } from '../../execution/launch.js';
import { sameProjectSaveValue } from '@apitern/core/collaboration/project-save';
import { StressPlanSchema } from '@apitern/core/schema';
import type { SavedStressPlan, StressPlan, StressTarget } from '@apitern/core';
import type { OnlineExecutionStore } from '../../stores/onlineExecution.js';
import { planEdits } from "../../stores/onlinePlanDrafts.js";
import { useWorkbenchPosition } from '../../stores/workbenchPosition.js';
import StressPlanSummary from "../StressPlanSummary.vue";
import StressPreflight from "../StressPreflight.vue";
import StressOverlay from "../StressOverlay.vue";
import StressPlanHeading from "../StressPlanHeading.vue";
import StressPlanTransfer from "../StressPlanTransfer.vue";
import StressPlanConfig from '../StressPlanConfig.vue';
import { effectiveStressChoices, stressCaseChoices, stressKey as targetKey, type StressChoice } from '../../execution/stressTargets.js';
import { suiteCaseChoices, testingEnvironments } from '../../../../shared/testing.js';
import OnlineStressPreview from './OnlineStressPreview.vue';
import { onlineStressMessages } from './onlineStressMessages.js';
import { onlineSessionErrorKey } from '../../i18n/index.js';
const props = defineProps<{ ai?: import("../../stores/ai.js").AiStore; execution: OnlineExecutionStore; readOnly?: boolean; shortcut?: StressTarget }>();
const emit = defineEmits<{ record: [id: string]; records: []; cases: []; workflow:[] }>();
const search = ref("");
const linkedRecord = ref("");
// An explicit history link must never fall back to a different run when its receipt expires.
const receipt = computed(() => props.execution.submissions.find(item => item.target.stressPlanId === selected.value
  && (!linkedRecord.value || item.runId === linkedRecord.value)));
const { t, locale } = useI18n();
const { t: local } = useI18n({ useScope: 'local', messages: onlineStressMessages });
const preview = ref<InstanceType<typeof OnlineStressPreview>>();
const article = ref<HTMLElement>();
const menu = ref("");
const removing = ref<{ item: SavedStressPlan; version: string }>();
const pane=ref<"configuration"|"settings"|"report">("configuration");
const open=ref(false);
const en=computed(()=>locale.value.startsWith("en"));
const review = ref<"run" | "trial">();
const editingInvalid = ref(false);
const baseline = ref<SavedStressPlan>();
const copy = ref(false);
const version = computed(() => props.execution.view?.assets.version);
const position = useWorkbenchPosition(() => JSON.stringify(props.execution.context));
watch(()=>position.value.stressSection,section=>{ pane.value=section; });
watch(pane,section=>{position.value.stressSection=section;});
const selected = ref('');

let contextVersion = 0, selectionVersion = 0, saveRequest = 0;
watch(selected, () => { selectionVersion++; linkedRecord.value = ''; }, { flush: 'sync' });
const project = computed(() => props.execution.confirmedProject() ?? props.execution.project);
const plans = computed(() => orderPlans(project.value?.stressPlans ?? []));
const plan = ref<StressPlan | null>(null), name = ref(''), error = ref(''), valid = ref(false), saving = ref(false);
const operationBlocked = computed(() => !!props.readOnly || props.execution.running || saving.value);
const writeIssue = computed(() => props.execution.hasProjectUpdates ? local('update')
  : props.execution.dirty || props.execution.directoryDraftConflict ? local('dirty') : '');
const writable = computed(() => !operationBlocked.value && !writeIssue.value && props.execution.visible && !!version.value && !props.execution.projectAccessLost);
const saved = computed(() => plans.value.find(item => item.id === selected.value));
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
function choosePlan(id: string) {
  if (saving.value || (id && !plans.value.some(item => item.id === id)) || !confirmLeave()) return;
  if (id!==selected.value) { park(); pick(id); }
}
const autoFill = ref("");
let currentOwner = position.value;
function park() {
  const id = selected.value;
  if (!id || !plan.value || !dirty.value) return;
  const drafts = planEdits(currentOwner);
  drafts.set(id,{ id,name:name.value,baseline:baseline.value,plan:plan.value,invalid:editingInvalid.value,
    error:error.value,copy:copy.value,autoFill:autoFill.value,pane:pane.value });
  const previews = [...drafts.values()].filter(row=>row.autoFill);
  for (const row of previews.slice(0,-8)) drafts.delete(row.id);
}
function pick(id: string, resume=true) {
  currentOwner=position.value;
  const drafts=planEdits(currentOwner), edit=resume && drafts.get(id);
  drafts.delete(id);
  autoFill.value = "";
  pane.value="configuration"; open.value=false;
  position.value.onlineStressPlanId = id;
  selected.value = id;
  baseline.value = saved.value && clone(saved.value);
  plan.value = saved.value ? clone(saved.value.plan) : null; name.value = saved.value?.name ?? '';
  error.value = ''; editingInvalid.value = false; review.value = undefined; copy.value = false;
  if (edit) {
    baseline.value=edit.baseline; plan.value=edit.plan; name.value=edit.name;
    error.value=edit.error; editingInvalid.value=edit.invalid; copy.value=edit.copy; pane.value=edit.pane; autoFill.value=edit.autoFill;
  }
  menu.value = ''; removing.value = undefined;
  props.execution.invalidateStressConfirmation();
}
watch(() => props.execution.context, () => {
  park();
  contextVersion++; saveRequest++; saving.value = false; search.value = '';
  selected.value = ''; plan.value = null; name.value = ''; error.value = ''; menu.value = '';
  baseline.value = removing.value = undefined; editingInvalid.value = false; review.value = undefined;
}, { flush: 'sync' });
onBeforeUnmount(() => { park(); contextVersion++; saveRequest++; });
watch([version, () => props.readOnly], () => {
  removing.value = undefined; menu.value = ''; review.value = undefined;
  props.execution.invalidateStressConfirmation();
}, { flush: 'sync' });
watch(search, () => { removing.value = undefined; menu.value = ''; });
const transferEnvs = computed(() => project.value ? testingEnvironments(project.value) : []);
const transferTargets = computed(() => {
  const project = props.execution.confirmedProject() ?? props.execution.project;
  const values: StressChoice[] = (project?.workflows ?? []).map(workflow => ({ label: `${en.value ? 'Workflow' : '工作流'} · ${workflow.name}`, target: { kind: 'workflow', workflowId: workflow.id } }));
  if (project && props.execution.context) values.push(...stressCaseChoices(suiteCaseChoices(project, props.execution.context.scope)));
  return values;
});
const targets = computed(() => effectiveStressChoices(transferTargets.value, transferEnvs.value, plan.value?.environmentId ?? props.execution.environmentId));
const targetAvailable = computed(() => !!plan.value && targets.value.some(item => targetKey(item.target) === targetKey(plan.value!.target)));
function newPlan(shortcut?: StressTarget) {
  if (saving.value || props.readOnly || props.execution.running || !confirmLeave()) return;
  const target = shortcut ? targets.value.find(row => targetKey(row.target) === targetKey(shortcut))?.target : targets.value[0]?.target; if (!target) { error.value = t('onlineStressDraft.noTargets'); return; }
  park(); pick('');
  selected.value = crypto.randomUUID();
  position.value.onlineStressPlanId = selected.value;
  plan.value = StressPlanSchema.parse({ formatVersion: 1, target: clone(target), load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 10 } });
  if (shortcut) autoFill.value = JSON.stringify(plan.value);
}
watch([name, editingInvalid, () => JSON.stringify(plan.value)], () => {
  if (autoFill.value && (name.value !== "" || editingInvalid.value || JSON.stringify(plan.value) !== autoFill.value)) autoFill.value = "";
}, { flush: "sync" });
function target(value: StressTarget) {
  if (!plan.value || props.readOnly || props.execution.running) return;
  if (plan.value.dataPolicy) plan.value.dataPolicy = value.kind === 'case' ? 'vu-round-robin' : 'node-selection';
  plan.value.target = value;
}
watch([plan, name, editingInvalid, ()=>props.execution.context,version,()=>props.execution.environmentId,()=>JSON.stringify(props.execution.location),()=>props.readOnly], () => {
  open.value=false; review.value = undefined;
  props.execution.invalidateStressConfirmation();
}, { deep: true, flush: "sync" });
function cancelPlan() {
  if (saving.value || props.execution.running) return;
  pick(saved.value?.id ?? "",false);
}
const dirty = computed(() => !!plan.value && (editingInvalid.value || !baseline.value || name.value !== baseline.value.name
  || !sameProjectSaveValue(plan.value, baseline.value.plan)));
const conflict = computed(() => dirty.value && !sameProjectSaveValue(saved.value, baseline.value));
const saveReady = computed(() => writable.value && dirty.value && valid.value && !editingInvalid.value && targetAvailable.value && !!name.value.trim());
function confirmLeave() {
  return !saving.value;
}
watch(() => props.shortcut, shortcut => { if (shortcut) newPlan(shortcut); }, { immediate: true });
const dirtyStressPlanId = computed(() => dirty.value && !autoFill.value ? selected.value : null);
watch([position, plans, dirty, saving], ([memory, items]) => {
  if (saving.value || !project.value) return;
  const id = memory.onlineStressPlanId;
  if (!plan.value && id && (planEdits(memory).has(id) || items.some(item => item.id === id))) pick(id);
  else if (plan.value && !dirty.value && !sameProjectSaveValue(saved.value, baseline.value)) pick(saved.value?.id ?? '');
}, { immediate: true });
function reveal(id: string, runId: string) {
  if (!plans.value.some(item => item.id === id) || !props.execution.submissions.some(item => item.runId === runId && item.target.stressPlanId === id)) return false;
  if (id !== selected.value) choosePlan(id);
  if (id !== selected.value) return false;
  linkedRecord.value = runId;
  pane.value = "report";
  return true;
}
function restorePlan(id:string) {
  props.execution.invalidateStressConfirmation();
  if (!id && !saving.value) { park(); pick(""); return true; }
  if (id === selected.value) return !!plan.value;
  if (saving.value || (!planEdits(position.value).has(id) && !plans.value.some(row => row.id === id))) return false;
  park(); pick(id);
  return true;
}
const stressDraft = computed(() => dirtyStressPlanId.value ? {
  id:dirtyStressPlanId.value, name:name.value, plan:plan.value, saving:saving.value, conflict:conflict.value, error:error.value,
  discardState: () => [plan.value, baseline.value, editingInvalid.value],
} : null);
defineExpose({ stressDraft, restorePlan, confirmLeave, cancelPlan, reveal, dirtyStressPlanId, saving, displayedError: error });
const agent = computed(() => props.execution.location.kind === 'agent' ? props.execution.agents?.agents.find(row => props.execution.location.kind === 'agent' && row.id === props.execution.location.agentId) : undefined);
const admissionRows=computed(()=>{const configuration=agent.value?.stressConfiguration;if(!configuration||!agent.value)return [];return [
  {label:t('stressPresentation.requestConcurrency'),scope:t('stressPresentation.agent'),value:configuration.agent.maxStressRequestConcurrency,unit:t('stressPresentation.requestUnit'),source:configuration.sources['agent.maxStressRequestConcurrency']},
  {label:t('stressPresentation.rps'),scope:t('stressPresentation.agent'),value:configuration.agent.maxStressRps,unit:t('stressPresentation.rpsUnit'),source:configuration.sources['agent.maxStressRps']},
  {label:t('stressPresentation.requestConcurrency'),scope:t('stressPresentation.project'),value:agent.value.policy.maxStressRequestConcurrency,unit:t('stressPresentation.requestUnit'),source:configuration.sources['policy.maxStressRequestConcurrency']},
  {label:t('stressPresentation.rps'),scope:t('stressPresentation.project'),value:agent.value.policy.maxStressRps,unit:t('stressPresentation.rpsUnit'),source:configuration.sources['policy.maxStressRps']},
];});
const vuLimit = computed(() => plan.value ? props.execution.stressLimits(plan.value).vuLimit : undefined);
const effectiveEnvironmentId = computed(() => plan.value?.environmentId ?? props.execution.environmentId);
const effectiveEnvironment = computed(() => project.value?.environments.find(env => env.id === effectiveEnvironmentId.value));
const blocked = computed(() => !writable.value || !valid.value || !targetAvailable.value || dirty.value || !!removing.value);
const canRun = computed(() => !blocked.value && !!preview.value?.confirmed);
const cancelled = computed(() => {
  if (error.value) return error.value.split('Error: ').at(-1)?.trim() === 'local-run-cancelled';
  const current = receipt.value;
  return current?.location.kind === 'local' && (current.localReport?.verdict === "cancelled"
    || current.result?.output.kind === "stress" && current.result.output.result.verdict.status === "aborted");
});
const errorText = computed(() => {
  if (cancelled.value) return t('runRecords.cancelledLocal');
  const key = onlineSessionErrorKey(error.value);
  if (key) return t(key);
  if (error.value === 'stress-confirmation-required') return t('onlineStress.originsRequired');
  if (/version_conflict/.test(error.value)) return t('onlineStress.conflict');
  return ['stress-local-budget-exceeded','stress-worker-policy-exceeded','stress-capacity-exceeded'].includes(error.value) ? t(`stressFinal.codes.${error.value}`) : error.value;
});
const stopTarget = computed(() => {
  const run = receipt.value;
  if (!run || run.target.kind !== 'stress') return null;
  if (run.location.kind === 'local') return run.runId === props.execution.activeStressLocalRunId ? { kind: 'local' as const } : null;
  const job = props.execution.cancellableStressJob(run);
  return job ? { kind: 'agent' as const, job } : null;
});
const canStop = computed(() => !!stopTarget.value);
// An authentication failure describes a missing receipt, not the verdict.
// Clear it only when that same run has an authoritative result.
const interrupted = ref<{id:string; message:string}>();
watch([receipt,error,interrupted,()=>receipt.value?.result,()=>receipt.value?.job,()=>receipt.value?.localReport],()=>{
  const pending = interrupted.value, current = receipt.value;
  if (!pending || pending.message!==error.value || !current || current.runId!==pending.id || current.error) return;
  if (current.result || current.job || (current.localReport && current.localReport.executionFact!=="uncertain")) {
    error.value="";
    interrupted.value=undefined;
  }
});
async function action(operation: () => Promise<unknown> | void) {
  const context = contextVersion, selection = selectionVersion;
  const previous=receipt.value?.runId;
  try { await operation(); }
  catch (cause) {
    if (context!==contextVersion || selection!==selectionVersion) return;
    error.value=cause instanceof Error ? cause.message : String(cause);
    const id=receipt.value?.runId;
    interrupted.value=operation===run && id && previous!==id && /\bonline-(session-changed|not-signed-in)\b/.test(error.value)
      ? {id,message:error.value}:undefined;
  }
}
async function save(mode: 'save' | 'copy' | 'run' = 'save') {
  if (!saveReady.value || !plan.value || (mode !== 'copy' && conflict.value)) return;
  const duplicate = mode === 'copy';
  const item: SavedStressPlan = { formatVersion: 1, id: duplicate ? crypto.randomUUID() : selected.value,
    name: name.value.trim(), updatedAt: Date.now(), plan: StressPlanSchema.parse(clone(plan.value)) };
  const owner = contextVersion, selection = selectionVersion, request = ++saveRequest;
  saving.value = true; error.value = '';
  try {
    await props.execution.writeStressPlan(duplicate ? undefined : baseline.value, item);
    if (owner !== contextVersion || selection !== selectionVersion || request !== saveRequest) return;
    selected.value = item.id;
    position.value.onlineStressPlanId = item.id;
    baseline.value = clone(item);
    if (!editingInvalid.value && item.name === name.value.trim() && sameProjectSaveValue(item.plan, plan.value)) {
      pick(item.id);
      if (mode === 'run') reviewRun('run');
    }
  } finally { if (request === saveRequest) saving.value = false; }
}
async function importPlan(name: string, plan: StressPlan) {
  if (!writable.value || dirty.value) throw Error();
  const request = ++saveRequest;
  const item: SavedStressPlan = { formatVersion: 1, id: crypto.randomUUID(), name, updatedAt: Date.now(), plan };
  saving.value = true;
  try {
    await props.execution.writeStressPlan(undefined, item);
    if (request === saveRequest) { search.value = ""; pick(item.id); }
  } finally { if (request === saveRequest) saving.value = false; }
}
function editItem(item: SavedStressPlan, duplicate: boolean) {
  if (operationBlocked.value || ((duplicate || item.id !== selected.value) && !confirmLeave())) return;
  menu.value = '';
  if (duplicate) {
    park(); pick('');
    copy.value = true;
    selected.value = crypto.randomUUID();
    position.value.onlineStressPlanId=selected.value;
    name.value = local("copyName", { name: item.name }).slice(0, 200);
    plan.value = clone(item.plan);
  } else if (item.id !== selected.value) choosePlan(item.id);
  void nextTick(() => {
    const input = article.value?.querySelector<HTMLInputElement>('[data-testid="online-stress-name"]');
    input?.focus(); input?.select();
  });
}
function edited(id:string) {
  const parked = planEdits(position.value).get(id);
  return dirtyStressPlanId.value===id || !!parked && !parked.autoFill;
}
function requestDelete(item: SavedStressPlan) {
  if (!writable.value || !version.value || props.execution.stressPlanActive(item) || edited(item.id)) return;
  menu.value = '';
  review.value = undefined;
  removing.value = { item: clone(item), version: version.value };
  props.execution.invalidateStressConfirmation();
}
async function remove() {
  const target = removing.value;
  if (!target || !writable.value || target.version !== version.value || edited(target.item.id)
    || props.execution.stressPlanActive(target.item)) return;
  const request = ++saveRequest;
  saving.value = true;
  try {
    await props.execution.writeStressPlan(target.item, undefined, target.version);
    if (request === saveRequest) { removing.value = undefined; error.value = ''; }
  } finally { if (request === saveRequest) saving.value = false; }
}
function environment(value: string) { if (!plan.value) return; if (value) plan.value.environmentId = value; else delete plan.value.environmentId; props.execution.invalidateStressConfirmation(); }
async function stop() { const target = stopTarget.value; if (target?.kind === 'local') await props.execution.cancelLocal(); else if (target?.kind === 'agent') await props.execution.cancel(target.job); }
function reviewRun(mode?: "run" | "trial" | "preview") {
  props.execution.invalidateStressConfirmation();
  preview.value?.reset();
  open.value=!!mode;
  review.value = mode==="preview"?undefined:mode;
  if (mode) void nextTick(() => preview.value?.focus());
}
async function run() {
  if (!plan.value || !canRun.value) return;
  linkedRecord.value = '';
  // Keep trials in their own review until dismissed, including after a failed submission.
  const pending = runOnlineStress(props.execution, plan.value, selected.value, review.value === 'trial',preview.value?.selection);
  if (review.value !== 'trial') {review.value=undefined;open.value=false;}
  await pending;
}
</script>
<template>
  <section class="online-stress stress-layout online-surface" data-testid="online-stress-panel">
    <aside class="plan-list card">
      <header class="card-head">
        <h2>{{ t('testPresentation.stressPlan') }}</h2>
        <button class="btn-primary" data-testid="online-stress-new" :disabled="readOnly || saving || execution.running || !targets.length" @click="newPlan()"><PlusOutlined /> {{ t('testAssets.new') }}</button>
      </header>
      <StressPlanTransfer mode="online" :project-name="project?.name" :revision="JSON.stringify([execution.context, version])"
        :plans="plans" :selected="selected" :targets="transferTargets" :envs="transferEnvs" :environment-id="execution.environmentId"
        :disabled="!writable" :dirty="dirty" :save="importPlan" />
      <input class="search" v-model="search" :placeholder="t('testAssets.searchPlans')" :aria-label="t('testAssets.searchPlans')"/>
      <div class="plans">
        <div v-if="plan && !saved" class="plan-row" aria-current="true" :title="name">
          <span class="plan-name">{{ name || t('stress.workbench.new') }}</span>
          <span class="pill pill-warn">{{ t('onlineStressDraft.unsaved') }}</span>
        </div>
        <div v-for="item in plans.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))" :key="item.id" class="plan-entry" @keydown.esc="menu = ''; removing = undefined">
          <div class="plan-buttons">
            <button class="plan-row" :disabled="saving" :title="item.name" :data-plan-id="item.id" :aria-current="selected === item.id ? 'true' : undefined"
              @click="choosePlan(selected === item.id ? '' : item.id)">
              <span class="plan-name">{{ item.name }}</span>
            </button>
            <button type="button" :data-more-id="item.id" :aria-expanded="menu === item.id" :aria-label="local('more', { name: item.name })"
              :disabled="operationBlocked" @click="removing = undefined; menu = menu === item.id ? '' : item.id">•••</button>
          </div>
          <div v-if="menu === item.id" class="plan-tools">
            <button data-testid="online-stress-rename" :disabled="operationBlocked" @click="editItem(item, false)">{{ local("rename") }}</button>
            <button data-testid="online-stress-copy" :disabled="operationBlocked" @click="editItem(item, true)">{{ local("copy") }}</button>
            <button data-testid="online-stress-delete" class="btn-danger" :disabled="!writable || edited(item.id) || execution.stressPlanActive(item)" @click="requestDelete(item)">{{ local("remove") }}</button>
            <span v-if="execution.stressPlanActive(item)">{{ local("active") }}</span>
          </div>
          <div v-if="removing?.item.id === item.id" class="plan-tools" data-testid="online-stress-delete-prompt">
            <span>{{ local("removeTitle", { name: removing.item.name }) }}</span>
            <button data-testid="online-stress-keep" :disabled="saving" @click="removing = undefined">{{ local("cancel") }}</button>
            <button data-testid="online-stress-delete-confirm" class="btn-danger" :disabled="!writable || edited(item.id) || execution.stressPlanActive(item)" @click="action(remove)">{{ local("remove") }}</button>
          </div>
        </div>
      </div>
      <section v-if="execution.submissions.some(r=>r.target.stressPlanId)" class="recent">
        <h3>{{ en?'Recent reports':'最近运行' }}</h3>
        <button v-for="item in execution.submissions.filter(r=>r.target.stressPlanId).slice(0,5)" :key="item.runId"
          class="history-action" @click="emit('record',item.runId)">
          <span>{{ item.target.stressTrial ? (en?'Trial · ':'试跑 · ') : '' }}{{ item.restoredStress ? t('runRecords.currentName',{name:item.targetName}) : item.targetName }}</span>
          <small>{{ item.locationName }} · {{ new Date(item.submittedAt).toLocaleTimeString(locale) }}</small>
        </button>
      </section>
      <p v-if="!targets.length" class="empty-reason" data-testid="stress-no-targets">{{ t('onlineStressDraft.noTargets') }}</p>
      <button v-if="!targets.length" type="button" class="btn-secondary" data-testid="stress-to-cases" @click="emit('cases')">{{ t('test.apiCases') }}</button>
    </aside>
    <article ref="article" class="asset-detail workbench-main">
      <div v-if="!plan" class="empty-state">
        <FileOutlined />
        <h2>{{ t('testAssets.pickPlan') }}</h2>
        <p v-if="errorText" :role="cancelled ? 'status' : 'alert'" :class="cancelled ? 'muted' : 'field-error'">{{ errorText }}</p>
        <p v-else-if="plans.length || targets.length">{{ t(plans.length || readOnly ? 'testAssets.choosePlan' : 'testAssets.newPlanHint') }}</p>
      </div>
      <template v-else>
        <StressPlanHeading online v-model="name" :dirty="dirty" :saving="saving" :read-only="readOnly"
          :disabled="execution.running" :can-save="saveReady && !conflict" @save="action(() => save())" @cancel="cancelPlan" />
        <nav class="pane-tabs">
          <button :class="{selected:pane==='configuration'}" @click="pane='configuration'">{{t('stress.workbench.configuration')}}</button>
          <button :class="{selected:pane==='report'}" @click="pane='report'">{{t('stress.workbench.report')}}</button>
          <button :class="{selected:pane==='settings'}" data-testid="online-stress-advanced" @click="pane='settings'">{{en?'Run settings':'运行设置'}}</button>
        </nav>
        <div class="workbench-scroll">
        <div v-if="conflict" role="alert" class="plan-tools" data-testid="online-stress-conflict">
          <span>{{ local(saved ? "changed" : "deleted") }}</span>
          <button data-testid="online-stress-save-as" class="btn-primary" :disabled="!saveReady" @click="action(() => save('copy'))">{{ local("saveAs") }}</button>
        </div>
        <p v-if="writeIssue" role="alert" class="field-error">{{ writeIssue }}</p>
        <StressPlanConfig :ai="ai" :key="selected" online v-show="pane!=='report'" :pane="pane" @create="$event==='case'?emit('cases'):emit('workflow')" :plan="plan" :targets="targets" :disabled="!!readOnly || execution.running" :new-plan="!saved && !baseline && !copy" :vu-limit="vuLimit"
          :environment-id="execution.environmentId" :workflows="project?.workflows ?? []" :envs="project?.environments ?? []"
          :plan-name="name" :location-key="JSON.stringify(execution.location)" :dirty="dirty"
          @target="target" @environment="environment" @valid="valid = $event" @editing-invalid="editingInvalid = $event" />
        <template v-if="pane==='report'">
          <p>{{ t("stressHistory.receipts") }} <button class="btn-quiet" data-testid="all-stress-records" @click="emit('records')">{{ t("stressHistory.records") }}</button></p>
          <p v-if="!execution.submissions.some(item=>item.target.stressPlanId===selected)">{{ t('stress.workbench.noReport') }}</p>
          <button class="record-row" v-for="item in execution.submissions.filter(r=>r.target.stressPlanId===selected)" :key="item.runId"
            :aria-current="linkedRecord === item.runId || undefined" @click="emit('record',item.runId)">
            {{ item.target.stressTrial ? local('trialRecord') : item.restoredStress ? t('runRecords.currentName',{name:item.targetName}) : item.targetName }}
            <template v-if="item.target.stressVersion"> · {{ local('saved',{version:item.target.stressVersion}) }}</template>
            <template v-if="item.agentRef"> · #{{ item.agentRef.jobId }}</template>
            · {{item.locationName}} · {{new Date(item.submittedAt).toLocaleString(locale)}}
          </button>
        </template>
        <div v-show="pane==='settings'">
          <div class="fact location-row"><span class="fact-label">{{ t('onlineExecution.location') }}</span><strong>{{execution.location.kind==='local'?t('onlineExecution.local'):agent?.name??execution.location.agentId}}</strong></div>
          <div class="fact location-row" data-testid="online-stress-effective-environment"><span class="fact-label">{{t('onlineExecution.environment')}}</span><strong>{{effectiveEnvironment?.name ?? (effectiveEnvironmentId?t('environmentShortcut.unavailable'):t('onlineExecution.baseEnvironment'))}}</strong></div>
          <details v-if="agent?.stressConfiguration" class="admission fold" data-testid="online-stress-admission">
            <summary>{{t('stressPresentation.currentAdmission')}}</summary><p class="muted">{{t('stressPresentation.admissionHint')}}</p>
            <p>{{t('stressPresentation.savedVersion')}} {{agent.configuration.configVersion}} · {{t('stressPresentation.appliedVersion')}} {{agent.configuration.appliedConfigVersion}}</p>
            <div class="table-scroll"><table><thead><tr><th>{{t('stressPresentation.field')}}</th><th>{{t('stressPresentation.bound')}}</th><th>{{t('stressPresentation.source')}}</th></tr></thead><tbody><tr v-for="(row,index) in admissionRows" :key="index"><th>{{row.scope}} · {{row.label}}</th><td class="num">{{row.value}} {{row.unit}}</td><td>{{t(`stressPresentation.${row.source}`)}}</td></tr></tbody></table></div>
            <p>{{t('stressPresentation.agent')}}: {{agent.stressConfiguration.agent.maxConcurrentStressJobs}} {{t('stressPresentation.jobs')}} · {{agent.stressConfiguration.agent.maxStressProcesses}} {{t('stressPresentation.processUnit')}} · {{agent.stressConfiguration.agent.maxStressVus}} VU · {{agent.stressConfiguration.agent.maxStressMetricMemoryBytes/1048576}} MiB</p>
            <p>{{t('stressPresentation.project')}}: {{agent.policy.maxStressWorkers}} worker/{{t('stressPresentation.jobs')}} · {{agent.policy.maxStressVus}} VU · {{agent.policy.stressMetricMemoryBytes/1048576}} MiB/{{t('stressPresentation.processUnit')}} · {{agent.policy.stressEvidenceMaxSamples}} {{t('stressPresentation.samples')}}/{{t('stressPresentation.jobs')}}</p>
            <p>{{t('stressPresentation.budgetHint')}}</p>
          </details>
        </div>
        <p v-if="errorText && !open" :role="cancelled ? 'status' : 'alert'" :class="cancelled ? 'muted' : 'field-error'">{{ errorText }}</p>
        <div v-if="!open&&preview?.checked" class="status-note" role="status">
          <StressPreflight check-only :phased="!!plan.scenarios?.[0]?.keyFlow" :result="preview.checked" :checking="false" :disabled="blocked" :trial="false" :workflows="project?.workflows" @check="preview.checkPlan()"/>
        </div>
        </div>
        <footer class="run-controls">
          <RevisionLink v-if="saved" kind="stress" :asset-id="saved.id" />
          <StressPlanSummary :plan="plan" :name="name" :location="execution.location.kind==='local'?t('onlineExecution.local'):agent?.name??execution.location.agentId" />
          <button v-if="receipt&&!open" data-testid="online-stress-record" @click="emit('record',receipt.runId)">{{receipt.target.stressTrial?local('trialRecord'):t('projectWorkbench.viewRun')}}</button>
          <button v-if="canStop&&!open" data-testid="online-stress-stop" class="btn-danger" @click="action(stop)">{{receipt?.fleetJobs?.length?(en?'Stop group':'停止整组'):t('stress.stop')}}</button>
          <template v-if="!canStop">
            <button v-if="!open" :disabled="!valid||!!preview?.checking||saving||execution.running" data-testid="online-stress-check" @click="preview?.checkPlan()">{{en?'Offline check':'无网络预检'}}</button>
            <button v-if="!review" type="button" :disabled="blocked" :title="dirty?local('saveBeforeTrial'):undefined" data-testid="online-stress-trial" @click="reviewRun('trial')">{{en?'Trial':'试跑'}}</button>
            <button v-if="dirty && !conflict" class="btn-primary" :disabled="!saveReady" data-testid="online-stress-save-run" @click="action(() => save('run'))">{{ t("quality.savePreview") }}</button>
            <button v-else class="btn-primary" :disabled="blocked" data-testid="online-stress-review" @click="reviewRun('preview')">{{en?'Run preview':'运行预览'}}</button>
          </template>
        </footer>
        <StressOverlay :visible="open" :title="review==='trial'?(en?'Trial':'试跑'):(en?'Run preview':'运行预览')" @close="reviewRun()">
          <div class="context">{{ name }}　/　{{effectiveEnvironment?.name ?? t('onlineExecution.baseEnvironment')}}　/　{{execution.location.kind==='local'?t('onlineExecution.local'):agent?.name??execution.location.agentId}}</div>
          <p v-if="errorText" role="alert">{{errorText}}</p>
          <OnlineStressPreview :choices="targets" ref="preview" :execution="execution" :plan="plan" :plan-id="selected" :blocked="blocked" :busy="saving"
            :draft="dirty" :review="review" @confirmed="error = ''" @run="action(run)" @cancel="reviewRun()">
            <button v-if="!review" class="btn-primary" :disabled="!canRun" data-testid="online-stress-run" @click="action(run)">{{ t('testAssets.startStress') }}</button>
            <button v-if="receipt && open && (review==='trial' ? receipt.target.stressTrial : !receipt.target.stressTrial)" data-testid="online-stress-record" class="btn-secondary" @click="reviewRun();emit('record', receipt.runId)">{{ receipt.target.stressTrial ? local('trialRecord') : t('projectWorkbench.viewRun') }}</button>
            <button v-if="canStop && open" class="btn-danger" data-testid="online-stress-stop" @click="action(stop)">{{ receipt?.job && 'task' in receipt.job && receipt.job.task.target.kind==='stress' && receipt.job.task.target.plan.partition ? (locale.startsWith('en') ? 'Stop group' : '停止整组') : t('stress.stop') }}</button>
            <button v-if="!review" data-testid="online-stress-close" @click="reviewRun()">{{en?'Cancel':'取消'}}</button>
          </OnlineStressPreview>
        </StressOverlay>
      </template>
    </article>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped src="../../styles/testing-assets.css"></style>
<style scoped src="../../styles/stress-plans.css"></style>
<style scoped>
.recent{border-top:1px solid var(--divider);padding-top:9px;overflow:auto;max-height:38%}
.recent h3{font-size:14px;margin:0 0 6px}
.recent .history-action{display:grid;text-align:left;gap:3px;width:100%;background:transparent;padding:7px;border:none;cursor:pointer}
.recent .history-action:hover{background:var(--accent-weak)}.recent small{color:var(--text-muted)}
.context{font-size:14px;color:var(--text-muted);margin-bottom:12px}.record-row{display:block;width:100%;text-align:left;margin-bottom:8px}
.plan-entry { flex: none; min-width: 0; }
.plan-buttons { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px; }
.plan-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: var(--font-size-sm); padding: 8px; border-radius: var(--radius-sm); background: var(--subtle); overflow-wrap: anywhere; }
.plan-tools[role="alert"] { background: var(--warn-weak); }
</style>
<style scoped src="../../styles/stress-workbench.css"></style>
