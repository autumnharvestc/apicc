<script setup lang="ts">
import { EllipsisOutlined, FileOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { confirmOnlineStress, runOnlineStress } from '../../execution/launch.js';
import { ZodError } from 'zod';
import { StressPlanSchema } from '@apicc/core/schema';
import type { StressPlan, StressTarget, ContractCollection, ContractFolder } from '@apicc/core';
import type { OnlineExecutionStore } from '../../stores/onlineExecution.js';
import ActionMenu from "../ActionMenu.vue";
import StressLoadEditor from '../StressLoadEditor.vue';
import {resolveStressExecutionConfig} from '@apicc/execution/contract';
import { onlineSessionErrorKey } from '../../i18n/index.js';
const props = defineProps<{ execution: OnlineExecutionStore; readOnly?: boolean; shortcut?: StressTarget }>();
const emit = defineEmits<{ record: [id: string] }>();
const search = ref("");
const showLoadSettings = ref(false), rename = ref(false);
const submitted = computed(() => props.execution.submissions.find(item => item.target.stressPlanId === selected.value));
const submittedId = computed(() => submitted.value?.runId);
const { t } = useI18n();
const selected = ref('');

let contextVersion = 0, selectionVersion = 0, saveRequest = 0;
watch(selected, () => { selectionVersion++; }, { flush: 'sync' });
const plans = computed(() => props.execution.project?.stressPlans ?? []);
const plan = ref<StressPlan | null>(null), name = ref(''), origins = ref(''), error = ref(''), valid = ref(false), saving = ref(false);
watch(origins, () => props.execution.invalidateStressConfirmation(), { flush: 'sync' });
const saved = computed(() => plans.value.find(item => item.id === selected.value));
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
function choosePlan(id: string) {
  if (id && !plans.value.some(item => item.id === id) || !confirmLeave()) return;
  pick(id);
}
function pick(id: string) {
  showLoadSettings.value = false; rename.value = false;
  selected.value = id;
  plan.value = saved.value ? clone(saved.value.plan) : null; name.value = saved.value?.name ?? ''; origins.value = ''; error.value = '';
  props.execution.invalidateStressConfirmation();
}
watch(() => props.execution.context, () => { contextVersion++; saveRequest++; saving.value = false; search.value = ''; selected.value = ''; plan.value = null; name.value = ''; origins.value = ''; error.value = ''; }, { flush: 'sync' });
const targetKey = (target: StressTarget) => target.kind === 'workflow' ? `workflow:${target.workflowId}` : `case:${target.collectionId}:${target.apiId}:${target.caseId}`;
const targets = computed(() => {
  const project = props.execution.latestView?.project ?? props.execution.project;
  const values: Array<{ label: string; target: StressTarget }> = (project?.workflows ?? []).map(workflow => ({ label: `${t('stress.workbench.workflow')} · ${workflow.name}`, target: { kind: 'workflow', workflowId: workflow.id } }));
  for (const collection of project?.collections ?? []) {
    const visit = (container: ContractCollection | ContractFolder) => {
      for (const asset of container.apis) if (asset.contract.request.protocol === 'http') for (const testCase of asset.cases) values.push({ label: `${collection.name} / ${asset.contract.metadata.name} / ${testCase.name}`, target: { kind: 'case', collectionId: collection.id, apiId: asset.contract.id, caseId: testCase.id } });
      for (const folder of container.folders) visit(folder);
    };
    visit(collection);
  }
  return values;
});
const targetAvailable = computed(() => !!plan.value && targets.value.some(item => targetKey(item.target) === targetKey(plan.value!.target)));
function newPlan(shortcut?: StressTarget) {
  if (props.readOnly || props.execution.running || !confirmLeave()) return;
  const target = shortcut ? targets.value.find(row => targetKey(row.target) === targetKey(shortcut))?.target : targets.value[0]?.target; if (!target) { error.value = t('onlineStressDraft.noTargets'); return; }
  showLoadSettings.value = false; rename.value = false;
  selected.value = crypto.randomUUID(); name.value = t('stress.workbench.new'); origins.value = ''; error.value = '';
  plan.value = StressPlanSchema.parse({ formatVersion: 1, target: clone(target), load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 10 } });
}
function target(value: string) { const next = targets.value.find(item => targetKey(item.target) === value); if (plan.value && next && !props.readOnly && !props.execution.running) { plan.value.target = clone(next.target); props.execution.invalidateStressConfirmation(); } }
const dirty = computed(() => !!plan.value && (!saved.value || name.value !== saved.value.name || JSON.stringify(plan.value) !== JSON.stringify(saved.value.plan)));
function confirmLeave() { return !dirty.value || window.confirm(t("testing.discardConfirm")); }
watch(() => props.shortcut, shortcut => { if (shortcut) newPlan(shortcut); }, { immediate: true });
const dirtyStressPlanId = computed(() => dirty.value ? selected.value : null);
defineExpose({ confirmLeave, dirtyStressPlanId });
const agent = computed(() => props.execution.location.kind === 'agent' ? props.execution.agents?.agents.find(row => props.execution.location.kind === 'agent' && row.id === props.execution.location.agentId) : undefined);
const admissionRows=computed(()=>{const configuration=agent.value?.stressConfiguration;if(!configuration||!agent.value)return [];return [
  {label:t('stressPresentation.requestConcurrency'),scope:t('stressPresentation.agent'),value:configuration.agent.maxStressRequestConcurrency,unit:t('stressPresentation.requestUnit'),source:configuration.sources['agent.maxStressRequestConcurrency']},
  {label:t('stressPresentation.rps'),scope:t('stressPresentation.agent'),value:configuration.agent.maxStressRps,unit:t('stressPresentation.rpsUnit'),source:configuration.sources['agent.maxStressRps']},
  {label:t('stressPresentation.requestConcurrency'),scope:t('stressPresentation.project'),value:agent.value.policy.maxStressRequestConcurrency,unit:t('stressPresentation.requestUnit'),source:configuration.sources['policy.maxStressRequestConcurrency']},
  {label:t('stressPresentation.rps'),scope:t('stressPresentation.project'),value:agent.value.policy.maxStressRps,unit:t('stressPresentation.rpsUnit'),source:configuration.sources['policy.maxStressRps']},
];});
const unavailable = computed(() => props.execution.location.kind === 'agent' && (!agent.value || agent.value.availability !== 'available' || agent.value.configuration.status !== 'applied' || !agent.value.runtime?.capabilities.includes('task:stress') || !agent.value.runtime.capabilities.includes('stress:local-workers-v1')));
const workerLimit=computed(()=>{
  if(!plan.value)return undefined;
  if(!agent.value)return Math.min(props.execution.agents?.policy.maxStressWorkers??1000,plan.value.maxVus);
  try{return resolveStressExecutionConfig(plan.value,{workerCount:1},{...agent.value.stressConfiguration,policy:agent.value.policy}).effectiveWorkerLimit;}catch{return 0;}
});
const effectiveEnvironmentId = computed(() => plan.value?.environmentId ?? props.execution.environmentId);
const effectiveEnvironment = computed(() => props.execution.project?.environments.find(env => env.id === effectiveEnvironmentId.value));
const environmentUnavailable = computed(() => !!effectiveEnvironmentId.value && !effectiveEnvironment.value);
const confirmed = computed(() => !!plan.value && props.execution.isStressConfirmed(plan.value));
const canRun = computed(() => !!plan.value && targetAvailable.value && valid.value && (workerLimit.value === undefined || props.execution.stressWorkerCount <= workerLimit.value) && !props.readOnly && !dirty.value && !props.execution.dirty && !props.execution.running && !unavailable.value && !environmentUnavailable.value && !(props.execution.location.kind === 'agent' && props.execution.localOnlyRefIds.length) && confirmed.value);
const errorText = computed(() => {
  const key = onlineSessionErrorKey(error.value);
  if (key) return t(key);
  if (error.value === 'stress-confirmation-required') return t('onlineStress.originsRequired');
  if (error.value === 'version_conflict') return t('onlineStress.conflict');
  return ['stress-local-budget-exceeded','stress-worker-policy-exceeded','stress-capacity-exceeded'].includes(error.value) ? t(`stressFinal.codes.${error.value}`) : error.value;
});
const stopTarget = computed(() => {
  const run = submitted.value;
  if (!run || run.target.kind !== 'stress') return null;
  if (run.location.kind === 'local') return run.runId === props.execution.activeStressLocalRunId ? { kind: 'local' as const } : null;
  const ref = run.agentRef;
  if (!ref || !run.job) return null;
  const job = props.execution.jobs.find(item => item.agentId === ref.agentId && item.jobId === ref.jobId && item.executionId === ref.executionId) ?? run.job;
  return job.canCancel && job.state !== 'ended' && job.cancelState !== 'requested' ? { kind: 'agent' as const, job } : null;
});
const canStop = computed(() => !!stopTarget.value);
async function action(operation: () => Promise<unknown> | void) { const context = contextVersion, selection = selectionVersion; try { await operation(); } catch (cause) { if (context === contextVersion && selection === selectionVersion) error.value = cause instanceof Error ? cause.message : String(cause); } }
async function save() {
  if (saving.value || !plan.value || !props.execution.project || props.readOnly || props.execution.running || !valid.value || !targetAvailable.value || !name.value.trim()) return;
  const draft = JSON.stringify({ name: name.value, plan: plan.value });
  const next = clone(props.execution.project), item = { formatVersion: 1 as const, id: selected.value, name: name.value, updatedAt: Date.now(), plan: StressPlanSchema.parse(clone(plan.value)) };
  next.stressPlans = [...(next.stressPlans ?? []).filter(row => row.id !== item.id), item];
  const owner = contextVersion, selection = selectionVersion, request = ++saveRequest;
  saving.value = true;
  try { await props.execution.saveProject(next); if (owner !== contextVersion || selection !== selectionVersion || request !== saveRequest) return; if (saved.value && draft === JSON.stringify({ name: name.value, plan: plan.value })) { plan.value = clone(saved.value.plan); name.value = saved.value.name; } error.value = ''; }
  finally { if (request === saveRequest) saving.value = false; }
}
function confirm() {
  if (!plan.value || !targetAvailable.value || props.readOnly || dirty.value || !valid.value || props.execution.running) return;
  try { confirmOnlineStress(props.execution, plan.value, origins.value); error.value = ''; }
  catch (cause) { if (cause instanceof ZodError) throw new Error(t('onlineStressDraft.invalidRunConfiguration')); throw cause; }
}
function environment(value: string) { if (!plan.value) return; if (value) plan.value.environmentId = value; else delete plan.value.environmentId; props.execution.invalidateStressConfirmation(); }
async function stop() { const target = stopTarget.value; if (target?.kind === 'local') await props.execution.cancelLocal(); else if (target?.kind === 'agent') await props.execution.cancel(target.job); }
async function run() {
  if (!plan.value || !canRun.value) return;
  await runOnlineStress(props.execution, plan.value, selected.value);
}
</script>
<template>
  <section class="online-stress online-surface" data-testid="online-stress-panel">
    <aside class="plan-list card">
      <header class="card-head">
        <h2>{{ t('testPresentation.stressPlan') }}</h2>
        <button class="btn-primary" data-testid="online-stress-new" :disabled="readOnly || execution.running" @click="newPlan()"><PlusOutlined /> {{ t('testAssets.new') }}</button>
      </header>
      <input class="search" v-model="search" :placeholder="t('testAssets.searchPlans')" :aria-label="t('testAssets.searchPlans')"/>
      <div class="plans">
        <button v-if="plan && !saved" class="plan-row" aria-current="true" :title="name">
          <span class="plan-name">{{ name }}</span>
          <span class="pill pill-warn">{{ t('onlineStressDraft.unsaved') }}</span>
        </button>
        <button v-for="item in plans.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))" :key="item.id" class="plan-row"
          :title="item.name" :data-plan-id="item.id" :aria-current="selected === item.id ? 'true' : undefined" @click="choosePlan(selected === item.id ? '' : item.id)">
          <span class="plan-name">{{ item.name }}</span>
        </button>
      </div>
      <p v-if="!plans.length" class="list-empty muted">{{ t('testAssets.pickPlan') }}</p>
    </aside>
    <article class="asset-detail">
      <div v-if="!plan" class="empty-state">
        <FileOutlined />
        <h2>{{ t('testAssets.pickPlan') }}</h2>
        <p>{{ t(plans.length || readOnly ? 'testAssets.choosePlan' : 'testAssets.newPlanHint') }}</p>
      </div>
      <template v-else>
        <header class="asset-heading"><h2>{{ name }}</h2><span class="saved-state" :data-tone="dirty ? 'dirty' : undefined">{{ t(dirty ? 'testing.unsaved' : 'testAssets.saved') }}</span><div class="asset-actions">
          <button class="btn-primary" :disabled="!valid || !targetAvailable || saving || readOnly || execution.running" data-testid="online-stress-save" @click="action(save)">{{ t('stress.workbench.save') }}</button>
          <ActionMenu test-id="stress-plan-more" :label="t('requestWorkbench.more')" :items="[{ key:'settings', label:t('testAssets.loadSettings') }, { key:'name', label:t('testAssets.editName'), disabled:readOnly }]"
            @select="key => key === 'name' ? rename = !rename : showLoadSettings = !showLoadSettings"><EllipsisOutlined /></ActionMenu>
          </div></header>
        <section class="form-card">
          <div class="section-heading"><h3>{{ t('testAssets.planConfig') }}</h3></div>
          <div class="field-grid">
            <label v-if="!saved || rename" class="field"><span class="field-label">{{ t('stress.workbench.name') }}</span><input v-model="name" :disabled="readOnly || execution.running" data-testid="online-stress-name" /></label>
            <label class="field"><span class="field-label">{{ t('onlineStressDraft.target') }}</span><select :value="targetKey(plan.target)" :disabled="readOnly || execution.running" data-testid="online-stress-target" @change="target(($event.target as HTMLSelectElement).value)"><option v-for="item in targets" :key="targetKey(item.target)" :value="targetKey(item.target)" :title="item.label">{{ item.label }}</option></select></label>
            <p v-if="!targetAvailable" role="alert" class="field-error">{{ t('testAssets.targetMissing') }}</p>
            <label class="field"><span class="field-label">{{ t('projectWorkbench.planEnvironment') }}</span><select :value="plan.environmentId ?? ''" :disabled="execution.running || readOnly" data-testid="online-stress-environment" @change="environment(($event.target as HTMLSelectElement).value)"><option value="">{{ t('testAssets.followEnvironment', {name:execution.project?.environments.find(env => env.id === execution.environmentId)?.name ?? t('onlineExecution.baseEnvironment')}) }}</option><option v-for="env in execution.project?.environments" :key="env.id" :value="env.id">{{ env.name }}</option></select></label>
            <p v-if="environmentUnavailable" role="alert" class="field-error">{{ t('environmentShortcut.unavailable') }}</p>
          </div>
          <StressLoadEditor compact :expanded="showLoadSettings" :plan="plan" :disabled="!!readOnly || execution.running" :workflows="execution.project?.workflows ?? []" :envs="execution.project?.environments ?? []" @valid="valid = $event" />
        </section>
        <section class="form-card">
          <div class="section-heading"><h3>{{ t('testAssets.thisRun') }}</h3></div>
          <div class="fact-grid">
            <div class="fact location-row"><span class="fact-label">{{ t('onlineExecution.location') }}</span><strong>{{ execution.location.kind === 'local' ? t('onlineExecution.local') : agent?.name ?? execution.location.agentId }}</strong></div>
            <div class="fact location-row" data-testid="online-stress-effective-environment"><span class="fact-label">{{ t('onlineExecution.environment') }}</span><strong>{{ effectiveEnvironment?.name ?? (effectiveEnvironmentId ? t('environmentShortcut.unavailable') : t('onlineExecution.baseEnvironment')) }}</strong></div>
          </div>
          <p v-if="unavailable" role="alert" class="field-error">{{ t('onlineStress.agentUnavailable') }}</p>
          <p v-if="execution.location.kind === 'agent' && execution.localOnlyRefIds.length" role="alert" class="field-error">{{ t('onlineStress.localMaterials') }}</p>
          <details v-if="agent?.stressConfiguration" class="admission fold" data-testid="online-stress-admission">
            <summary>{{t('stressPresentation.currentAdmission')}}</summary><p class="muted">{{t('stressPresentation.admissionHint')}}</p>
            <p>{{t('stressPresentation.savedVersion')}} {{agent.configuration.configVersion}} · {{t('stressPresentation.appliedVersion')}} {{agent.configuration.appliedConfigVersion}}</p>
            <div class="table-scroll"><table><thead><tr><th>{{t('stressPresentation.field')}}</th><th>{{t('stressPresentation.bound')}}</th><th>{{t('stressPresentation.source')}}</th></tr></thead><tbody><tr v-for="(row,index) in admissionRows" :key="index"><th>{{row.scope}} · {{row.label}}</th><td class="num">{{row.value}} {{row.unit}}</td><td>{{t(`stressPresentation.${row.source}`)}}</td></tr></tbody></table></div>
            <p>{{t('stressPresentation.agent')}}: {{agent.stressConfiguration.agent.maxConcurrentStressJobs}} {{t('stressPresentation.jobs')}} · {{agent.stressConfiguration.agent.maxStressProcesses}} {{t('stressPresentation.processUnit')}} · {{agent.stressConfiguration.agent.maxStressVus}} VU · {{agent.stressConfiguration.agent.maxStressMetricMemoryBytes/1048576}} MiB</p>
            <p>{{t('stressPresentation.project')}}: {{agent.policy.maxStressWorkers}} worker/{{t('stressPresentation.jobs')}} · {{agent.policy.maxStressVus}} VU · {{agent.policy.stressMetricMemoryBytes/1048576}} MiB/{{t('stressPresentation.processUnit')}} · {{agent.policy.stressEvidenceMaxSamples}} {{t('stressPresentation.samples')}}/{{t('stressPresentation.jobs')}}</p>
            <p>{{t('stressPresentation.budgetHint')}}</p>
          </details>
          <div class="field-grid">
            <label class="field"><span class="field-label">{{ t('testAssets.processes') }}</span><input v-model.number="execution.stressWorkerCount" type="number" min="1" :max="workerLimit" :disabled="execution.running" data-testid="online-stress-workers" /></label>
            <p v-if="workerLimit!==undefined && execution.stressWorkerCount > workerLimit" role="alert" class="field-error">{{t('stressCapacity.workerIntersection',{count:workerLimit})}}</p>
            <label class="field"><span class="field-label">{{ t('testAssets.origins') }}</span><input v-model="origins" :title="t('onlineStress.originsHelp')" aria-required="true" data-testid="online-stress-origins" :disabled="execution.running" /></label>
            <p v-if="errorText" role="alert" class="field-error">{{ errorText }}</p>
          </div>
          <div class="run-actions"><button class="btn-secondary" :disabled="readOnly || dirty || !valid || !targetAvailable || execution.running" data-testid="online-stress-confirm" @click="action(confirm)">{{ t('testAssets.confirmTarget') }}</button>
            <button class="btn-primary" :disabled="!canRun" data-testid="online-stress-run" @click="action(run)">{{ t('testAssets.startStress') }}</button>
            <span v-if="confirmed" role="status" class="pill pill-pass">{{ t('onlineStress.confirmed') }}</span></div>
        </section>
        <footer v-if="submittedId || canStop" class="run-status">
          <button v-if="submittedId" class="btn-secondary" @click="emit('record', submittedId)">{{ t('projectWorkbench.viewRun') }}</button>
          <button v-if="canStop" class="btn-danger" data-testid="online-stress-stop" @click="action(stop)">{{ t('stress.stop') }}</button>
        </footer>
      </template>
    </article>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped src="../../styles/testing-assets.css"></style>
<style scoped>
.online-stress { padding: 12px; min-height: 0; min-width: 0; display: grid; grid-template-columns: minmax(200px, 26%) minmax(0, 1fr); gap: 12px; overflow: hidden; height: 100%; }
.plan-list { display: flex; flex-direction: column; min-height: 0; min-width: 0; gap: 8px; padding: 12px 14px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.card-head h2 { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.plan-list .search { width: 100%; }
.plans { overflow: auto; flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 2px; }
.plan-row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 30px; padding: 4px 8px; text-align: start; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; overflow: hidden; }
.plan-row:hover { background: var(--hover); }
.plan-row[aria-current] { background: var(--accent-weak); border-color: var(--accent-border); color: var(--accent); font-weight: 600; }
.plan-name { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.list-empty { margin: 0; padding: 8px 2px; font-size: var(--font-size-sm); }
.asset-detail { overflow: auto; min-height: 0; }
.asset-heading h2 { margin: 0; }
.form-card { display: flex; flex-direction: column; gap: 10px; }
.section-heading h3 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; color: var(--text); }
.field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 16px; align-items: start; }
.field-grid > .field-error { grid-column: 1 / -1; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field-label { color: var(--text-muted); font-size: var(--font-size-sm); }
.field input, .field select { width: 100%; max-width: 100%; min-width: 0; }
.field-error { margin: 0; color: var(--fail); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.fact-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px 16px; }
.fact { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 6px 10px; border-radius: var(--radius-sm); background: var(--subtle); }
.fact-label { color: var(--text-muted); font-size: var(--font-size-sm); }
.fact strong { font-weight: 600; overflow-wrap: anywhere; }
.run-actions { display: flex; gap: 8px; align-items: center; margin-top: 2px; flex-wrap: wrap; }
.run-status { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; border-top: 1px solid var(--divider); padding-top: 10px; }
.admission { margin: 0; }
.admission .table-scroll { max-height: 220px; }
.admission p { margin: 4px 0; font-size: var(--font-size-sm); }
.btn-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); color: var(--on-accent); }
.btn-primary:disabled { background: var(--accent); border-color: var(--accent); color: var(--on-accent); opacity: .5; }
.btn-secondary { background: var(--control-bg); }
.btn-danger { color: var(--fail); border-color: var(--fail-border); background: var(--fail-weak); }
.btn-danger:hover:not(:disabled) { color: var(--fail); border-color: var(--fail); background: var(--fail-weak); }
.plan-fields :deep(.load-editor) { margin: 0; padding: 0; border: 0; background: transparent; }
.plan-fields :deep(.basic-load label), .form-card :deep(.basic-load label) { display: flex; flex-direction: column; gap: 4px; }
.form-card :deep(.basic-load) { grid-column: 1 / -1; }
.form-card :deep(.load-editor) { gap: 0; }
.form-card :deep(.advanced) { margin: 0; }
.empty-state { border: 0; background: transparent; }
.empty-state .anticon { font-size: 30px; color: var(--text-subtle); }
@container (max-width: 650px) { .online-stress { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(120px, 38%) minmax(0, 1fr); } }
</style>
