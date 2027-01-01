<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  Button as AButton,
  InputNumber as AInputNumber,
  Radio as ARadio,
  RadioGroup as ARadioGroup,
  Select as ASelect,
} from "ant-design-vue";
import { FileTextOutlined, HistoryOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons-vue";
import type { StressTarget, StressTargetPolicy, SavedStressPlan } from "@apitern/core";
import type { ApiLocator, ProjectLocator } from "../../../shared/locations.js";
import type { StressRunSummaryDTO } from "../../../shared/types.js";
import { archiveReadFailure } from "../execution/archiveReadFailure.js";
import { createStressFormDefaults, type createStressStore } from "../stores/stress.js";
import StressReportView from "./StressReportView.vue";
import StressComparisonSources from "./StressComparisonSources.vue";
import StressPlanSummary from "./StressPlanSummary.vue";
import StressLocalPreview from "./StressLocalPreview.vue";
import { nextTick as afterPlanOpen } from "vue";
import {orderPlans} from "../execution/scenarioLoad.js";
import ActionMenu from "./ActionMenu.vue";
import StressPlanHeading from './StressPlanHeading.vue';
import StressPlanTransfer from "./StressPlanTransfer.vue";
import StressPolicyDialog from "./StressPolicyDialog.vue";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import StressPlanConfig from "./StressPlanConfig.vue";
import StressPreflight from "./StressPreflight.vue";
import { effectiveStressChoices, stressKey, type StressChoice } from "../execution/stressTargets.js";

/**
 * 压测面板（M2-D3 任务 2，裁定 B；front-rebuild 表现层重做）：工作台（计划列表 + 配置 / 报告
 * 两个页签）+ 运行控制条。运行状态用胶囊徽标表达（未运行 / 进行中 / 已完成 / 失败），
 * 「开始」为主操作、「停止」为危险样式，层级清楚。
 * **组件内零工厂调用**：stress store 实例经 props 注入（任务 3 App 装配；组件测试同款）；
 * cases/envs 按「props 直接传列表」契约下发。选择悬空防御与既有面板同款：接口切换后
 * 失效 caseId 回退首个用例、失效环境名复位「无环境」。运行/停止链路拒绝经 reportError
 * 转报组合根错误通道；store.error（debug 错误语义：老报告保留）同步在面板内可见。
 */
const props = defineProps<{
  stress: ReturnType<typeof createStressStore>;
  apiLocator?: ApiLocator | null;
  projectLocator?: ProjectLocator | null;
  projectName?: string;
  targets?: StressChoice[];
  catalogReady?: boolean;
  projectEnvironmentId?: string | null;
  backPane?: string;
  workflows?: Array<{ id: string; name: string }>;
  cases: Array<{ id: string; name: string }>;
  envs: Array<{ id: string; name: string }>;
  reportError: (e: unknown) => void;

  /** 环境选中共享源（M10）：传入则环境下拉读写调试 store 的项目记忆。 */
  debug?: { selectedEnvName: string | null; selectEnv(name: string | null): void };
  policy?: StressTargetPolicy;
  savePolicy?: (policy: StressTargetPolicy) => Promise<void>;
  readOnly?: boolean;
  otherRunning?: boolean;
  ai?: import('../stores/ai.js').AiStore;
}>();
import type { LocalRunRecordTarget } from "../execution/localLaunch.js";
import { useLaunchMessages } from "../execution/launchMessages.js";
import { apiSessionKey, projectSessionKey } from "../stores/localIdentity.js";
import { recordTime } from "../execution/recordMessages.js";
const emit = defineEmits<{ back: []; cases: []; workflow: []; "open-run-record": [target: LocalRunRecordTarget] }>();
const launchLabel = useLaunchMessages();
const { t,te,locale } = useI18n();
const workbenchState=useWorkbenchPosition();
const pane = ref<'configuration' | 'report' | 'settings'>(props.stress.planReport ? 'report' : 'configuration');
function choosePane(section: 'configuration' | 'report' | 'settings') {
  props.stress.cancelSelectionRead();
  pane.value = section;
}
watch(()=>workbenchState.value.stressSection,section=>{pane.value=section;});
watch(pane,section=>{workbenchState.value.stressSection=section;});
const review=ref<'run'|'trial'>();
const en=computed(()=>locale.value.startsWith('en'));
const policyOpen = ref(false);
const filter = ref("");
const planSearch = ref("");
const visiblePlans = computed(() => orderPlans(props.stress.plans).filter(item => item.name.toLocaleLowerCase().includes(planSearch.value.trim().toLocaleLowerCase())));
const targetAvailable = computed(() => {
  const target = props.stress.plan?.target;
  return !activeTargets.value || !!target && activeTargets.value.some(row => stressKey(row.target) === stressKey(target));
});
const effectiveEnvironment = computed(() => props.stress.plan?.environmentId ?? props.projectEnvironmentId);
const activeTargets = computed(() => props.targets && effectiveStressChoices(props.targets, props.envs, effectiveEnvironment.value));
const environmentMissing = computed(() => !!effectiveEnvironment.value && !props.envs.some(env => env.id === effectiveEnvironment.value));
function editTarget(target: StressTarget) {
  if (!props.stress.plan || props.stress.running || props.readOnly) return;
  props.stress.denyPlanTarget();
  if (props.stress.plan.dataPolicy) props.stress.plan.dataPolicy = target.kind === "case" ? "vu-round-robin" : "node-selection";
  props.stress.plan.target = target;
  props.stress.rememberPlan();
}
function editEnvironment(id: string) {
  if (!props.stress.plan || props.stress.running || props.readOnly) return;
  if (id) props.stress.plan.environmentId = id;
  else delete props.stress.plan.environmentId;
}
watch([() => props.stress.plan, effectiveEnvironment, () => props.stress.planDraftKey], () => {
  props.stress.clearPreflight();
  if (props.stress.planPendingOrigin && !props.stress.planConfirmation?.saved) props.stress.denyPlanTarget();
}, { deep: true, flush: "sync" });
const valid = ref(false);
watch(valid, value => { if (!value) props.stress.clearPreflight(); });
watch(() => props.policy, () => props.stress.clearPreflight(), { deep: true });
const unavailable = computed(() => !!props.otherRunning || props.stress.running || props.stress.planSaving || props.stress.planDeleting
  || props.stress.planConflict || !props.stress.plan || !valid.value || !targetAvailable.value || environmentMissing.value || !!props.stress.planPendingOrigin);
const workbench = computed(() => !!props.projectLocator && !!props.stress.planOwner);
const record = computed<LocalRunRecordTarget | undefined>(() => {
  const stress = props.stress, project = props.projectLocator;
  if (!project) return;
  if (workbench.value) {
    const owner = stress.planOwner;
    if (owner && stress.planCurrent() && stress.planFile && projectSessionKey(owner.root, owner.scope) === projectSessionKey(owner.root, project)) {
      return {root: owner.root, project: owner.scope, kind: "archive", id: stress.planFile};
    }
  } else if (stress.file && stress.activeRoot && props.apiLocator && stress.activeSessionKey === apiSessionKey(stress.activeRoot, props.apiLocator)
    && stress.isCurrent(stress.activeRoot, stress.activeSessionKey, stress.generation)) {
    return {root: stress.activeRoot, project: props.apiLocator, kind: "archive", id: stress.file};
  }
});
const historyIssue = computed(() => archiveReadFailure(props.stress.historyFailure, locale.value));
const history = computed(() => props.stress.history.filter(row => [row.file,row.startedAt,row.targetLabel,row.planName,row.runId,row.planId]
  .filter(Boolean).join(" ").toLowerCase().includes(filter.value.toLowerCase())));
const latestSelectedRun = computed(() => props.stress.savedPlanId ? history.value.find(row =>
  !row.trial && !!row.runId && row.planId === props.stress.savedPlanId) : undefined);
function historyName(row: StressRunSummaryDTO) {
  return row.planId && row.planName ? row.planName : [row.targetLabel, t("stressHistory.unbound")].filter(Boolean).join(" · ");
}
function historyDescription(row: StressRunSummaryDTO) {
  return [historyName(row), historyTime(row.startedAt), row.runId || row.file].join(" · ");
}
function targetName(target?: StressTarget): string {
  if (!target) return t('stress.workbench.report');
  const match = activeTargets.value?.find(row => stressKey(row.target) === stressKey(target));
  if (match) return match.label;
  if (target.kind === 'workflow') return props.workflows?.find(item => item.id === target.workflowId)?.name ?? t('localStressDraft.workflowTarget');
  if (props.apiLocator?.apiId !== target.apiId || props.apiLocator.collectionId !== target.collectionId) return t("localStressDraft.caseTarget");
  return props.cases.find(item => item.id === target.caseId)?.name ?? t('localStressDraft.caseTarget');
}
const reportStatus = computed(() => {
  const result = props.stress.planReport?.verdict;
  if (!result) return;
  return "status" in result ? result.status : result.passed ? "passed" : "failed";
});
const displayedRecord = computed(() => {
  const report = props.stress.planReport;
  if (!report) return;
  return props.stress.history.find(row => row.file === props.stress.planFile && (!("runId" in report) || row.runId === report.runId));
});
const displayedReportName = computed(() => displayedRecord.value ? historyName(displayedRecord.value) : t("stressProtection.report"));
const targetTitle = computed(() => targetName(props.stress.plan?.target));
const targetIdentity = computed(() => { const target = props.stress.plan?.target; return target?.kind === 'workflow' ? target.workflowId : target?.caseId; });
const historyTime = (time: string) => recordTime(time, locale.value) ?? t('stress.workbench.notCollected');
const comparisonRows = computed(() => Object.entries(props.stress.comparison?.metrics ?? {}).map(([key,value]) => ({ key, ...value })));
const value = (n: number | null) => n === null ? t('stress.workbench.notComputable') : String(Math.round(n * 10000) / 10000);
const comparisonCode=(code:string)=>code==='environment-definition-not-compared'?t('stressPresentation.environmentNotice'):te(`stressPresentation.coreReasons.${code}`)?t(`stressPresentation.coreReasons.${code}`):code;
const comparisonMetric=(key:string)=>`${t(`stressPresentation.metrics.${key}`)}${key==='rps'?' ('+t('stressPresentation.rpsUnit')+')':key.endsWith('Ms')?' (ms)':key==='errorRate'?' (%)':''}`;
const comparisonValue=(key:string,n:number|null)=>value(key==='errorRate'&&n!==null?n*100:n);
// 运行状态徽标：未运行 / 进行中 / 已完成 / 失败
const planStateTone = computed(() => {
  if (props.stress.error) return 'fail';
  const state = props.stress.planState;
  if (state === 'finished') return 'ok';
  if (state === 'idle') return 'muted';
  if (state === 'stopping') return 'warn';
  return 'info';
});
const verdictTone = (verdict?: string) => verdict === 'passed' ? 'ok' : verdict === 'failed' ? 'fail' : verdict === 'incomplete' ? 'warn' : 'muted';
async function perform(action: () => Promise<unknown>) { try { await action(); } catch (e) { props.reportError(e); } }
function newPlan() {
  if (props.readOnly || props.stress.running || props.stress.planSaving || props.stress.planDeleting) return;
  const target = targetAvailable.value ? props.stress.plan?.target : undefined;
  props.stress.newPlan(target ?? props.targets?.[0]?.target);
  pane.value = "configuration";
}
async function importPlan(name: string, plan: SavedStressPlan["plan"]) {
  const stress = props.stress;
  if (props.readOnly || !stress.planCurrent() || stress.running || stress.planSaving || stress.planDeleting) throw Error();
  const previous = stress.planDraftKey;
  stress.newPlan(plan.target);
  const created = stress.planDraftKey;
  Object.assign(stress.plan!, plan);
  stress.planName = name;
  stress.rememberPlan();
  pane.value = "configuration";
  planSearch.value = "";
  try { await stress.savePlan(); }
  catch (error) {
    if (stress.planDraftKey === created && !stress.savedPlanId) {
      stress.discardPlan();
      if (previous) stress.selectPlanDraft(previous);
    }
    throw error;
  }
}
async function planAction(key:string, saved:SavedStressPlan) {
  if (props.stress.running || props.stress.planSaving || props.stress.planDeleting || props.readOnly) return;
  if(key==="delete") return removePlan(saved);
  const owner=props.stress.planOwner;
  if (!owner) return;
  if(key==="copy"){
    const copy=JSON.parse(JSON.stringify(saved.plan));
    props.stress.newPlan(copy.target);
    if (props.stress.savedPlanId || !props.stress.plan) return;
    Object.assign(props.stress.plan, copy);
    props.stress.planName=saved.name.slice(0,188)+(en.value?" (copy)":" 副本");
    props.stress.rememberPlan();
  } else {
    if (!await props.stress.openPlan(saved.id)) return;
    if (!props.stress.planCurrent(owner) || props.stress.savedPlanId!==saved.id) return;
  }
  pane.value="configuration";
  await afterPlanOpen();
  document.querySelector<HTMLInputElement>('.workbench-main .plan-head input')?.select();
}
async function removePlan(saved: SavedStressPlan) {
  const owner = props.stress.planOwner;
  if (!owner || props.readOnly || props.stress.running || props.stress.planSaving || props.stress.blockedSavedPlan(saved.id)) return;
  const captured = { root: owner.root, scope: { ...owner.scope }, id: saved.id, name: saved.name, plan: JSON.parse(JSON.stringify(saved.plan)) };
  if (!window.confirm(t('tree.deleteConfirm', { name: captured.name }))) return;
  if (!props.stress.planCurrent(captured) || props.stress.blockedSavedPlan(captured.id)) return;
  try {
    await props.stress.removePlan(captured.id, { name: captured.name, plan: captured.plan });
  } catch (error) {
    if (!String(error).includes("stress-plan-conflict")) throw error;
    await props.stress.loadPlans();
    throw new Error(t('stressTrust.deleteConflict'));
  }
}
watch(() => props.stress.planOwner, owner => { if (owner) void perform(() => props.stress.loadStressHistory()); }, { immediate: true });
watch(() => props.stress.planReport, report => { if (report) { pane.value = 'report'; void perform(() => props.stress.loadStressHistory()); } });

// 数字输入清空归一的默认值（与 form 初始默认同一来源，裁定 C①）
const FORM_DEFAULTS = createStressFormDefaults();
const policyDraft = ref<StressTargetPolicy>({ trustedOrigins: [], deniedOrigins: [] });
watch(() => props.policy, (policy) => {
  policyDraft.value = {
    trustedOrigins: [...(policy?.trustedOrigins ?? [])],
    deniedOrigins: [...(policy?.deniedOrigins ?? [])],
    ...(policy?.maxConcurrency !== undefined ? { maxConcurrency: policy.maxConcurrency } : {}),
    ...(policy?.maxRps !== undefined ? { maxRps: policy.maxRps } : {}),
  };
}, { immediate: true, deep: true });

// —— 选项派生 ——
const caseOptions = computed(() => props.cases.map((c) => ({ label: c.name, value: c.id })));
const envOptions = computed(() => [
  { label: t("stress.envNone"), value: "" },
  ...props.envs.map((e) => ({ label: e.name, value: e.name })),
]);

// 悬空回退：form.caseId 不在当前用例列表时回退首个（CasePanel selected 同款语义），
// 环境列表变化后失效环境名复位「无环境」（RunView 切项目重置环境同款）。
watch(
  () => props.cases,
  (cases) => {
    if (!cases.some((c) => c.id === props.stress.form.caseId)) {
      props.stress.form.caseId = cases[0]?.id ?? null;
    }
  },
  { immediate: true },
);
watch(
  () => props.envs,
  (envs) => {
    if (props.stress.form.envName && !envs.some((e) => e.name === props.stress.form.envName)) {
      props.stress.form.envName = null;
    }
  },
  { immediate: true },
);

// —— 开始 / 停止（store 持有 running/report/file/error 状态；拒绝转报组合根通道） ——
async function onStart() {
  if (!props.apiLocator) return;
  try {
    await props.stress.start(props.apiLocator);
  } catch (e) {
    props.reportError(e);
  }
}

async function onStop() {
  if (!props.apiLocator) return;
  try {
    await props.stress.stop(props.apiLocator);
  } catch (e) {
    props.reportError(e);
  }
}
async function saveLegacyPolicy() {
  if (props.readOnly || !props.savePolicy) return;
  await props.savePolicy({
    ...policyDraft.value,
    trustedOrigins: [...new Set(policyDraft.value.trustedOrigins ?? [])].filter((origin) => !(policyDraft.value.deniedOrigins ?? []).includes(origin)),
    deniedOrigins: [...new Set(policyDraft.value.deniedOrigins ?? [])],
  });
}
function setThreshold(key: keyof typeof props.stress.form.thresholds, value: number | null) {
  if (value === null || value === undefined) delete props.stress.form.thresholds[key];
  else props.stress.form.thresholds[key] = value;
}
</script>

<template>
  <section v-if="workbench" class="stress-workbench" data-testid="stress-workbench">
    <StressLocalPreview v-if="review && stress.plan" :trial="review==='trial'" :stress="stress" :targets="activeTargets"
      :environment="envs.find(env=>env.id===effectiveEnvironment)?.name ?? t('onlineExecution.baseEnvironment')" :workflows="workflows"
      :blocked="unavailable" @close="review=undefined" @error="reportError" />
    <StressPolicyDialog v-if="policyOpen && savePolicy" :policy="policy" :save="savePolicy" :read-only="readOnly"
      @saved="stress.denyPlanTarget()" @close="policyOpen = false" />
    <div v-if="historyIssue" class="history-warning">
      <span class="error" role="alert" data-testid="stress-history-error">{{ historyIssue }}</span>
      <button type="button" data-testid="stress-history-refresh" :aria-label="t('stress.workbench.refresh')" @click="perform(() => stress.loadStressHistory())">{{ t('stress.workbench.refresh') }}</button>
    </div>
    <div :class="{expanded:pane==='report' && stress.planReport}" class="workbench-body stress-layout">
      <aside v-show="pane!=='report'||!stress.planReport" class="workbench-nav plan-list">
        <header class="card-head">
          <h2>{{ t('testPresentation.stressPlan') }}</h2>
          <button class="btn-primary" data-testid="stress-plan-new" :disabled="readOnly || stress.running || stress.planSaving || stress.planDeleting || targets?.length === 0" @click="newPlan">
            <PlusOutlined /> {{ t('testAssets.new') }}
          </button>
        </header>
        <StressPlanTransfer mode="local" :project-name="projectName" :revision="JSON.stringify([stress.planOwner, stress.generation])"
          :plans="stress.plans" :selected="stress.savedPlanId" :targets="targets ?? []" :envs="envs" :environment-id="projectEnvironmentId"
          :disabled="!!readOnly || stress.running || stress.planSaving || stress.planDeleting || catalogReady === false"
          :dirty="stress.planDirty || stress.planConflict" :save="importPlan" :refresh="stress.loadPlans" />
        <input class="search" v-model="planSearch" :placeholder="t('testAssets.searchPlans')" :aria-label="t('testAssets.searchPlans')" />
        <p v-if="catalogReady === false" role="status">{{ t('projectTools.loadingAssets') }}</p>
        <template v-else-if="targets?.length === 0">
          <p class="empty-reason" data-testid="stress-no-targets">{{ t('onlineStressDraft.noTargets') }}</p>
          <button type="button" data-testid="stress-to-cases" @click="emit('cases')">{{ t('test.apiCases') }}</button>
        </template>
        <div class="plans">
          <button v-for="draft in stress.unsavedPlans" :key="draft.key" class="plan-row" :aria-current="draft.key === stress.planDraftKey ? 'true' : undefined"
            :disabled="stress.running || stress.planSaving || stress.planDeleting" @click="stress.reopenDraft(draft.key); pane='configuration'">
            <span class="plan-name">{{ draft.name || t('stress.workbench.new') }}</span>
            <span class="save-state">{{ t('localStressDraft.unsaved') }}</span>
          </button>
          <div v-for="saved in visiblePlans" :key="saved.id" class="nav-row" :class="{selected:saved.id === stress.savedPlanId}">
            <button class="name-action" :title="saved.name" :data-plan-id="saved.id" :disabled="stress.running || stress.planDeleting"
              @click="perform(async () => { if (await stress.openPlan(saved.id)) pane = 'configuration'; })">{{ saved.name }}</button>
            <ActionMenu :label="t('requestWorkbench.more')+' · '+saved.name" :test-id="'stress-plan-more-'+saved.id"
              :disabled="readOnly || stress.running || stress.planSaving || stress.planDeleting"
              :items="[{key:'rename',label:t('quality.rename')},{key:'copy',label:t('quality.copy')},
              {key:'delete',label:t('stress.workbench.remove'),testId:'stress-plan-delete-'+saved.id,danger:true,divider:true,disabled:stress.blockedSavedPlan(saved.id)}]"
              @select="key=>perform(()=>planAction(key,saved))">•••</ActionMenu>
          </div>
        </div>
        <div class="nav-title"><span :title="t('stress.workbench.provenHistory')"><HistoryOutlined class="nav-icon" />{{ en?'Recent runs':'最近运行' }}</span><button v-if="!historyIssue" class="icon-action" data-testid="stress-history-refresh" :title="t('stress.workbench.refresh')" :aria-label="t('stress.workbench.refresh')" @click="perform(() => stress.loadStressHistory())"><ReloadOutlined class="nav-icon" /></button></div>
        <input v-model="filter" class="history-filter" :placeholder="t('stress.workbench.filter')" data-testid="stress-history-filter" />
        <button v-if="latestSelectedRun && !filter.trim()" class="history-action" data-testid="latest-plan-run"
          :title="historyDescription(latestSelectedRun)" @click="perform(() => stress.openStressReport(latestSelectedRun!.file))">
          <span>{{ t("stressHistory.latest") }} · {{ historyName(latestSelectedRun) }}</span>
          <small>{{ historyTime(latestSelectedRun.startedAt) }}</small>
        </button>
        <button v-for="row in history" :key="row.file" class="history-action" :class="{selected:row.file === stress.planFile}" :title="historyDescription(row)" @click="perform(async () => { if (await stress.openStressReport(row.file)) pane = 'report'; })"><span><strong v-if="row.trial">{{ t('stressTrust.trial') }} · </strong>{{ historyName(row) }}</span><small>{{ historyTime(row.startedAt) }} · <span class="mini-pill" :class="'tone-' + verdictTone(row.verdict)">{{ row.verdict ? t('stress.workbench.verdict.' + row.verdict) : t('stress.workbench.notCollected') }}</span> · RPS {{ row.rps === null ? '—' : Math.round(row.rps * 100) / 100 }}</small></button>
      </aside>
      <div class="workbench-main asset-detail">
            <StressPlanHeading v-if="stress.plan && pane!=='report'" v-model="stress.planName" :dirty="!stress.savedPlanId || stress.planDirty || stress.planConflict"
              :read-only="readOnly" :disabled="stress.running || stress.planDeleting" :saving="stress.planSaving"
              :can-save="!stress.planConflict && targetAvailable && valid"
              @save="perform(() => stress.savePlan())" @cancel="stress.discardPlan()" />
        <nav class="pane-tabs">
          <button v-if="backPane" type="button" data-testid="test-back-to-cases" @click="stress.cancelSelectionRead(); emit('back')">‹ {{ t(backPane === 'scenario' ? 'test.scenarios' : backPane === 'datasets' ? 'testing.datasets' : backPane === 'suites' ? 'testing.suites' : 'test.apiCases') }}</button>
          <button :class="{selected:pane === 'configuration'}" @click="choosePane('configuration')">{{pane==='report'?(en?'← Back to plan':'← 返回计划'):t('stress.workbench.configuration')}}</button>
          <button :class="{selected:pane === 'report'}" @click="choosePane('report')">{{ t('stress.workbench.report') }}</button>
          <button v-if="stress.plan" data-testid="stress-plan-advanced" :class="{selected:pane==='settings'}" @click="choosePane('settings')">{{ en?'Run settings':'运行设置' }}</button>
          <button v-if="savePolicy" style="margin-inline-start:auto" data-testid="stress-policy-open" @click="policyOpen = true">{{ t('stress.targetPolicy') }}</button>
        </nav>
        <div class="workbench-scroll">
          <div v-if="pane !== 'report' && stress.plan" class="plan-config">

            <p v-if="stress.planConflict" role="alert" class="error">{{ t('stressTrust.changed') }}
              <button v-if="!readOnly" :disabled="stress.planDrafts[stress.planDraftKey]?.incomplete" @click="stress.copyConflict()">{{ t('stressTrust.copy') }}</button>
            </p>
            <StressPlanConfig :pane="pane" :ai="ai" :project="projectLocator" @create="$event==='case'?emit('cases'):emit('workflow')" :key="stress.planDraftKey" :plan="stress.plan" :new-plan="!stress.savedPlanId"
              @editing-invalid="stress.markPlanIncomplete($event)" :targets="activeTargets" :environment-id="projectEnvironmentId" :plan-name="stress.planName" :dirty="stress.planDirty"
              :disabled="!!readOnly || stress.running || stress.planDeleting" :workflows="workflows ?? []" :envs="envs"
              @target="editTarget" @environment="editEnvironment" @valid="valid = $event" />

          </div>
          <div v-else-if="pane === 'configuration'" class="empty-state">
            <FileTextOutlined /><h2>{{ t('testAssets.pickPlan') }}</h2>
            <p v-if="stress.plans.length || targets?.length">{{ t(stress.plans.length || readOnly ? 'testAssets.choosePlan' : 'testAssets.newPlanHint') }}</p>
          </div>
          <template v-else>
            <header v-if="stress.planReport" class="result-title">
              <div><h2>{{ displayedReportName }}</h2>
                <details v-if="displayedRecord?.runId"><summary>{{ t('stressHistory.run') }}</summary>
                  <code>{{ displayedRecord.runId }}</code>
                  <p v-if="displayedRecord.planId">{{ t('stressHistory.saved') }} · <code>{{ displayedRecord.planId }} / {{ displayedRecord.planRevision }}</code></p>
                </details>
              </div>
              <span v-if="reportStatus" :class="'mini-pill tone-' + verdictTone(reportStatus)">{{ t('stress.workbench.verdict.' + reportStatus) }}</span>
            </header>
            <div class="report-toolbar">
              <div class="baseline-tools">
                <label class="baseline-field"><span class="field-label">{{ t('stress.workbench.baseline') }}</span><select :value="stress.baselineFile ?? ''" data-testid="stress-baseline" @change="perform(() => stress.selectBaseline(($event.target as HTMLSelectElement).value || null))"><option value="">{{ t('stress.workbench.noBaseline') }}</option><option v-for="row in stress.history" :key="row.file" :value="row.file">{{ historyDescription(row) }}</option></select></label>
                <button :disabled="!stress.baselineFile" data-testid="stress-baseline-clear" @click="perform(() => stress.selectBaseline(null))">{{ t('stress.workbench.clearBaseline') }}</button>
              </div>
              <div class="export-tools">
                <button :disabled="!stress.planFile" @click="perform(() => stress.exportReport('html'))">{{ t('stress.workbench.exportHtml') }}</button>
                <button :disabled="!stress.planFile" @click="perform(() => stress.exportReport('json'))">{{ t('stress.workbench.exportJson') }}</button>
              </div>
              <button v-if="record" type="button" class="toolbar-action" data-testid="stress-open-record" @click="emit('open-run-record', record)">{{ launchLabel("inspect") }}</button>
            </div>
            <p v-if="stress.comparisonError" class="error" data-testid="stress-comparison-error">{{ stress.comparisonError }}</p>
            <p v-if="stress.baselineFile && (stress.baselineFile === stress.planFile || stress.comparison?.sameRun)" data-testid="stress-baseline-pinned">{{ t("stressPair.pinned") }}</p>
            <section v-else-if="stress.comparison" class="comparison" data-testid="stress-comparison">
              <h4>{{ t('stress.workbench.comparison') }}</h4>
              <StressComparisonSources :sources="stress.comparison.sources" />
              <p v-if="!stress.comparison.directlyComparable" class="comparison-note">{{ t('stress.workbench.notComparable') }}</p>
              <p v-if="!stress.comparison.directlyComparable" class="comparison-note">{{t('stressPresentation.reasons.metadata')}}</p>
              <p v-else class="comparison-note">{{ en ? 'Local reports do not record the executor runtime or resource reservations. Metric differences alone do not establish a performance trend.' : '本地报告未记录执行进程的运行环境和资源预留。仅凭指标差异无法判断性能趋势。' }}</p>
              <p class="comparison-note">{{ [...stress.comparison.mismatches,...stress.comparison.notices].map(comparisonCode).join(' · ') }}</p>
              <div class="comparison-scroll"><table><thead><tr><th>{{ t('stress.metricName') }}</th><th>{{ t('stress.workbench.baseline') }}</th><th>{{ t('stress.workbench.report') }}</th><th>{{ t('stressPair.absolute') }}</th><th>{{ t('stressPair.relative') }} (%)</th></tr></thead><tbody><tr v-for="row in comparisonRows" :key="row.key" :data-metric="row.key"><td>{{comparisonMetric(row.key)}}</td><td>{{ comparisonValue(row.key,row.base) }}</td><td>{{ comparisonValue(row.key,row.candidate) }}</td><td>{{ comparisonValue(row.key,row.absolute) }}{{ row.key==='errorRate' && row.absolute!==null?' '+t('stressPair.points'):'' }}</td><td>{{ row.relative === null ? t('stress.workbench.notComputable') : `${value(row.relative * 100)}%` }}</td></tr></tbody></table></div>
            </section>
            <div v-if="stress.running" class="running-card" data-testid="stress-running-card">
              <span class="running-dot" aria-hidden="true"></span>
              <div>
                <p class="running-title">{{ t('stress.running') }}</p>
                <p class="running-hint">{{ t('stress.workbench.progressOnly') }}</p>
              </div>
            </div>
            <StressReportView :ai="ai" :running="stress.running" :source="stress.planOwner ? { kind: 'local', project: stress.planOwner.scope } : undefined" :report-ref="stress.planFile ? { kind: 'stress', file: stress.planFile.split(/[\\/]/).at(-1)! } : undefined" :baseline-ref="stress.comparison?.directlyComparable && stress.baselineFile ? { kind: 'stress', file: stress.baselineFile.split(/[\\/]/).at(-1)! } : undefined" :report="stress.planReport" />
            <div v-if="!stress.planReport && !stress.running" class="empty-state" data-testid="stress-no-report">
              <FileTextOutlined class="empty-icon" />
              <p>{{ t('stress.workbench.noReport') }}</p>
            </div>
            <p v-if="stress.planFile" class="file-line" :title="stress.planFile">{{ stress.planFile }}</p>
          </template>
        </div>
        <footer v-if="(pane !== 'report' && stress.plan) || stress.running || stress.error || (stress.planPendingOrigin && !stress.planConfirmation?.saved)" class="run-controls">
          <RevisionLink v-if="stress.savedPlanId" kind="stress" :asset-id="stress.savedPlanId" />
          <StressPlanSummary v-if="stress.plan?.scenarios" :plan="stress.plan" :location="t('onlineExecution.local')" :name="stress.planName" />
          <span v-else class="target-name" :title="targetIdentity">{{ targetTitle }} · {{ t("onlineExecution.local") }}</span>
          <span v-show="stress.planState!=='idle' && (stress.running || !!stress.planPendingOrigin)" class="plan-state" :class="'tone-' + planStateTone" data-testid="stress-plan-state">{{ t('stress.workbench.state.' + stress.planState) }}</span>
          <div v-if="stress.running" class="run-information">
            <p v-if="stress.progress" class="run-progress" data-testid="stress-plan-progress">VU {{ stress.progress.activeVus }} · {{ t('stress.workbench.iterations') }} {{ stress.progress.startedIterations }}/{{ stress.progress.completedIterations }} · {{ t('stressPresentation.dropped') }} {{ stress.progress.droppedIterations }}</p>
          </div>
          <StressPreflight v-if="pane !== 'report' && stress.plan && !stress.planPendingOrigin && !stress.running"
            :phased="!!stress.plan.scenarios?.[0]?.keyFlow"
            :disabled="unavailable" :result="review ? null : stress.preflight" :checking="stress.checking" :trial="stress.preflightTrial" :trial-drain-override="stress.plan.gracefulStopMs === 0" :workflows="workflows"
            @check="perform(() => stress.checkPlan())" @trial-run="review='trial'" />
          <div v-show="!stress.planPendingOrigin || stress.running" class="run-actions">
            <button v-show="!stress.running && !stress.planPendingOrigin" class="action-primary" :disabled="unavailable || stress.checking" data-testid="stress-plan-start" @click="review='run'">{{en?'Run preview':'运行预览'}}</button>
            <button v-if="stress.running" class="action-danger" :disabled="stress.planState === 'stopping'" data-testid="stress-plan-stop" @click="perform(() => stress.stopPlan())">{{ t('stress.stop') }}</button>
          </div>
          <div v-if="stress.planPendingOrigin && !stress.planConfirmation?.saved" class="target-confirmation">
            <StressPreflight v-if="stress.planConfirmation?.trial" :phased="!!stress.plan?.scenarios?.[0]?.keyFlow" pending disabled trial :trial-drain-override="stress.plan?.gracefulStopMs === 0" :checking="false" :result="null" />
            <p>{{ t('stress.targetConfirmation',{origin:stress.planPendingOrigin}) }}</p><p>{{ t('stress.targetConfirmationRisk') }}</p>
            <p v-if="stress.preflight?.ok && stress.preflight.dynamic">{{ t('stressTrust.retry') }}</p>
            <button v-if="savePolicy" @click="policyOpen = true">{{ t('stress.targetPolicy') }}</button>
            <p v-if="!readOnly">{{ t('stress.trustScope', { project: projectName || stress.planOwner?.scope.projectId }) }}</p>
            <button data-testid="stress-confirm-once" :disabled="stress.confirmationInFlight" @click="perform(() => stress.confirmPlanTarget(false))">{{ t('stress.confirmOnce') }}</button><button :disabled="readOnly || stress.confirmationInFlight" @click="perform(() => stress.confirmPlanTarget(true))">{{ t('stress.trustProject') }}</button><button data-testid="stress-deny-target" :disabled="stress.confirmationInFlight" @click="stress.denyPlanTarget()">{{ t('stress.denyTarget') }}</button></div>
          <p v-if="stress.error" class="error" role="alert">{{ stress.error === "run-launch-preview-changed" ? launchLabel("preview-changed") : stress.error }}</p>
        </footer>
      </div>
    </div>
  </section>
  <section v-else class="stress-panel" data-testid="stress-panel">
    <h3 class="title">{{ t("stress.title") }}</h3>
    <div class="form" data-testid="stress-form">
      <div v-if="cases.length === 0" class="no-cases" data-testid="stress-no-cases">{{ t("stress.noCases") }}</div>
      <label class="field">
        <span class="field-label">{{ t("stress.case") }}</span>
        <a-select
          class="control"
          :value="stress.form.caseId ?? undefined"
          :options="caseOptions"
          :placeholder="t('stress.casePlaceholder')"
          data-testid="stress-case-select"
          @update:value="(v) => (stress.form.caseId = v as string)"
        />
      </label>
      <label class="field">
        <span class="field-label">{{ t("stress.env") }}</span>
        <a-select
          class="control"
          :value="(debug ? debug.selectedEnvName : stress.form.envName) ?? ''"
          :options="envOptions"
          :placeholder="t('stress.env')"
          data-testid="stress-env-select"
          @update:value="(v) => ((v as string) ? (debug ? debug.selectEnv(v as string) : (stress.form.envName = v as string)) : (debug ? debug.selectEnv(null) : (stress.form.envName = null)))"
        />
      </label>
      <label class="field">
        <span class="field-label">{{ t("stress.concurrency") }}</span>
        <a-input-number
          :value="stress.form.concurrency"
          :min="1"
          class="control"
          data-testid="stress-concurrency"
          @update:value="(v) => (stress.form.concurrency = (v as number | null) ?? FORM_DEFAULTS.concurrency)"
        />
      </label>
      <div class="field">
        <span class="field-label">{{ t("stress.mode") }}</span>
        <a-radio-group
          class="control"
          :value="stress.form.mode"
          data-testid="stress-mode"
          @update:value="(v) => (stress.form.mode = v as 'iterations' | 'duration')"
        >
          <a-radio value="iterations" data-testid="stress-mode-iterations">{{ t("stress.modeIterations") }}</a-radio>
          <a-radio value="duration" data-testid="stress-mode-duration">{{ t("stress.modeDuration") }}</a-radio>
        </a-radio-group>
      </div>
      <label v-if="stress.form.mode === 'iterations'" class="field">
        <span class="field-label">{{ t("stress.iterations") }}</span>
        <a-input-number
          :value="stress.form.iterations"
          :min="1"
          class="control"
          data-testid="stress-iterations"
          @update:value="(v) => (stress.form.iterations = (v as number | null) ?? FORM_DEFAULTS.iterations)"
        />
      </label>
      <label v-else class="field">
        <span class="field-label">{{ t("stress.duration") }}</span>
        <a-input-number
          :value="stress.form.durationSeconds"
          :min="1"
          class="control"
          data-testid="stress-duration"
          @update:value="(v) => (stress.form.durationSeconds = (v as number | null) ?? FORM_DEFAULTS.durationSeconds)"
        />
      </label>
      <details class="advanced" data-testid="stress-thresholds">
        <summary>{{ t("stress.criteria") }}</summary>
        <label class="field"><span class="field-label">{{ t("stress.maxErrorRate") }}</span><a-input-number :value="stress.form.thresholds.maxErrorRate" :min="0" :max="1" :step="0.01" class="control" @update:value="(v) => setThreshold('maxErrorRate', v as number | null)" /></label>
        <label class="field"><span class="field-label">{{ t("stress.maxAssertionFailureRate") }}</span><a-input-number :value="stress.form.thresholds.maxAssertionFailureRate" :min="0" :max="1" :step="0.01" class="control" @update:value="(v) => setThreshold('maxAssertionFailureRate', v as number | null)" /></label>
        <label class="field"><span class="field-label">{{ t("stress.maxP95Ms") }}</span><a-input-number :value="stress.form.thresholds.maxP95Ms" :min="0.001" class="control" @update:value="(v) => setThreshold('maxP95Ms', v as number | null)" /></label>
        <label class="field"><span class="field-label">{{ t("stress.minRps") }}</span><a-input-number :value="stress.form.thresholds.minRps" :min="0.001" class="control" @update:value="(v) => setThreshold('minRps', v as number | null)" /></label>
        <label class="field"><span class="field-label">{{ t("stress.connectionMode") }}</span><a-radio-group :value="stress.form.connectionMode" @update:value="(v) => (stress.form.connectionMode = v as 'pooled' | 'fresh')"><a-radio value="pooled">{{ t("stress.pooled") }}</a-radio><a-radio value="fresh">{{ t("stress.fresh") }}</a-radio></a-radio-group></label>
      </details>
      <details class="advanced" data-testid="stress-policy">
        <summary>{{ t("stress.targetPolicy") }}</summary>
        <p class="risk">{{ t("stress.targetPolicyRisk") }}</p>
        <label class="field"><span class="field-label">{{ t("stress.trustedOrigins") }}</span><textarea class="text-control" :disabled="readOnly" :value="(policyDraft.trustedOrigins ?? []).join('\n')" @change="(e) => { if (!readOnly) { policyDraft.trustedOrigins = (e.target as HTMLTextAreaElement).value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); saveLegacyPolicy(); } }" /></label>
        <label class="field"><span class="field-label">{{ t("stress.deniedOrigins") }}</span><textarea class="text-control" :disabled="readOnly" :value="(policyDraft.deniedOrigins ?? []).join('\n')" @change="(e) => { if (!readOnly) { policyDraft.deniedOrigins = (e.target as HTMLTextAreaElement).value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); saveLegacyPolicy(); } }" /></label>
        <label class="field"><span class="field-label">{{ t("stress.maxConcurrency") }}</span><a-input-number :value="policyDraft.maxConcurrency" :disabled="readOnly" :min="1" class="control" @update:value="(v) => { if (!readOnly) { policyDraft.maxConcurrency = (v as number | null) ?? undefined; saveLegacyPolicy(); } }" /></label>
        <label class="field"><span class="field-label">{{ t("stress.maxRps") }}</span><a-input-number :value="policyDraft.maxRps" :disabled="readOnly" :min="0.001" class="control" @update:value="(v) => { if (!readOnly) { policyDraft.maxRps = (v as number | null) ?? undefined; saveLegacyPolicy(); } }" /></label>
      </details>
      <div v-if="stress.pendingTargetOrigin" class="target-confirmation" data-testid="stress-target-confirmation">
        <p>{{ t("stress.targetConfirmation", { origin: stress.pendingTargetOrigin }) }}</p>
        <p class="risk">{{ t("stress.targetConfirmationRisk") }}</p>
        <p v-if="!readOnly">{{ t('stress.trustScope', { project: projectName || projectLocator?.projectId || apiLocator?.projectId }) }}</p>
        <a-button type="primary" :disabled="stress.confirmationInFlight" data-testid="stress-confirm-once" @click="apiLocator && stress.confirmTarget(apiLocator, false)">{{ t("stress.confirmOnce") }}</a-button>
        <a-button data-testid="stress-trust-project" :disabled="readOnly || stress.confirmationInFlight" @click="apiLocator && stress.confirmTarget(apiLocator, true)">{{ t("stress.trustProject") }}</a-button>
        <a-button :disabled="stress.confirmationInFlight" @click="stress.denyTarget()">{{ t("stress.denyTarget") }}</a-button>
      </div>
      <div class="actions">
        <a-button
          type="primary"
          :loading="stress.running"
          :disabled="stress.running || !stress.form.caseId"
          data-testid="stress-start"
          @click="onStart"
        >
          {{ t("stress.start") }}
        </a-button>
        <a-button danger :disabled="!stress.running" data-testid="stress-stop" @click="onStop">
          {{ t("stress.stop") }}
        </a-button>
        <span v-if="stress.running" class="running" data-testid="stress-running">{{ t("stress.running") }}</span>
      </div>
      <div v-if="stress.error" class="error" data-testid="stress-error">{{ stress.error }}</div>
    </div>
    <StressReportView :ai="ai" :source="projectLocator ? { kind: 'local', project: projectLocator } : undefined" :report-ref="stress.file ? { kind: 'stress', file: stress.file.split(/[\\/]/).at(-1)! } : undefined" :report="stress.report" />
    <div v-if="stress.file" class="file-line" data-testid="stress-file">{{ t("stress.savedTo", { file: stress.file }) }}</div>
    <button v-if="record" type="button" data-testid="stress-open-record" @click="emit('open-run-record', record)">{{ launchLabel("inspect") }}</button>
  </section>
</template>

<style scoped src="../styles/testing-assets.css"></style>
<style scoped src="../styles/stress-plans.css"></style>
<style scoped>
.result-title{display:flex;align-items:center;gap:10px}.result-title h2{font-size:19px;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stress-workbench { display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;overflow:hidden!important;font-size:13px; }
.target-name { flex:1;min-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-muted); }
.plan-state { flex:none;display:inline-flex;align-items:center;padding:2px 10px;border-radius:var(--radius-full,999px);font-size:11px;font-weight:600;border:1px solid var(--border);background:var(--subtle);color:var(--text-muted); }
.plan-state.tone-ok { background:var(--pass-weak);border-color:var(--pass-border);color:var(--pass); }
.plan-state.tone-fail { background:var(--fail-weak);border-color:var(--fail-border);color:var(--fail); }
.plan-state.tone-warn { background:var(--warn-weak);border-color:var(--warn-border);color:var(--warn); }
.plan-state.tone-info { background:var(--info-weak);border-color:var(--info-border);color:var(--info); }
.workbench-nav { overflow:auto; }
.workbench-nav > * { flex-shrink:0; }
.workbench-nav .plans { flex:0 0 auto; }
.workbench-main.asset-detail { padding:0; gap:0; }
.workbench-main .pane-tabs { overflow:auto; }
.pane-tabs button { flex-shrink:0; }
.nav-title { display:flex;align-items:center;justify-content:space-between;gap:6px;font-weight:600;font-size:11px;color:var(--text-muted);text-transform:none;margin:10px 0 4px; }
.nav-title > span { display:inline-flex;align-items:center;gap:5px; }
.nav-icon { font-size:12px;color:var(--text-subtle); }
.nav-row { display:flex;min-width:0;align-items:center;height:30px;border-radius:var(--radius-sm,6px); }
.nav-row:hover { background:var(--hover); }
.nav-row.selected { background:var(--accent-weak);border:1px solid var(--accent-border);color:var(--accent);font-weight:600; }
.name-action { flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;min-width:0;background:transparent;border:0;box-shadow:none;padding:4px 6px;min-height:24px;border-radius:var(--radius-xs,4px); }
.name-action:hover:not(:disabled) { background:transparent;border:0;color:var(--accent);box-shadow:none; }
.icon-action { width:26px;height:26px;flex:none;opacity:0;display:inline-flex;align-items:center;justify-content:center;padding:0;min-height:26px;background:transparent;border:1px solid transparent;box-shadow:none;color:var(--text-muted); }
.icon-action:hover:not(:disabled) { background:var(--hover);border-color:var(--border);color:var(--text); }
.nav-row:hover .icon-action,.icon-action:focus,.nav-title .icon-action { opacity:1; }
.history-action { display:flex;flex-direction:column;width:100%;text-align:left;min-width:0;padding:6px 8px;border-radius:var(--radius-sm,6px);background:transparent;border:1px solid transparent;box-shadow:none;margin-bottom:2px; }
.history-action:hover { background:var(--hover);border-color:var(--border); }
.history-action.selected { background:var(--accent-weak);border-color:var(--accent-border);color:var(--accent); }
.history-action span,.history-action small { display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.history-action small { font-size:11px;color:var(--text-muted);display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;white-space:normal; }
.mini-pill { flex:none;display:inline-flex;align-items:center;padding:0 6px;border-radius:var(--radius-full,999px);font-size:10px;font-weight:600;background:var(--subtle);border:1px solid var(--border);color:var(--text-muted); }
.mini-pill.tone-ok { background:var(--pass-weak);border-color:var(--pass-border);color:var(--pass); }
.mini-pill.tone-fail { background:var(--fail-weak);border-color:var(--fail-border);color:var(--fail); }
.mini-pill.tone-warn { background:var(--warn-weak);border-color:var(--warn-border);color:var(--warn); }
.history-filter { width:100%;box-sizing:border-box;margin-bottom:6px; }
.history-warning { display:flex;align-items:center;gap:8px;padding:8px 12px;flex:none; }
.history-warning button { flex:none; }
.workbench-main { display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden; }
.pane-tabs { display:flex;gap:4px;flex:none;padding:6px 12px;border-bottom:1px solid var(--border);background:var(--bg); }
.pane-tabs button { background:transparent;border:1px solid transparent;box-shadow:none;border-radius:var(--radius-full,999px);padding:4px 14px;font-size:12px;font-weight:500;color:var(--text-muted);min-height:28px; }
.pane-tabs button:hover:not(:disabled) { background:var(--hover);border-color:transparent;color:var(--text); }
.pane-tabs button.selected { background:var(--bg);border-color:var(--border);box-shadow:var(--shadow-xs);color:var(--accent);font-weight:600; }
.workbench-scroll { flex:1;min-height:0;overflow:auto;padding:12px; }
.plan-config { min-width:0;display:flex;flex-direction:column;gap:12px; }
.field-label { font-size:11px;color:var(--text-muted); }
.save-state { font-size:11px;color:var(--text-muted); }
.report-toolbar { display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--divider); }
.baseline-tools { display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap; }
.baseline-field { display:flex;flex-direction:column;gap:4px; }
.baseline-field select { max-width:270px;min-width:180px; }
.export-tools { display:flex;gap:8px; }
.toolbar-action { margin-left:auto; }
.comparison { border:1px solid var(--border);border-radius:var(--radius-lg,12px);background:var(--bg);padding:12px 14px;margin-bottom:10px; }
.comparison h4 { margin:0 0 6px;font-size:13px;font-weight:600; }
.comparison-note { margin:2px 0;font-size:12px;color:var(--text-muted); }
.comparison-scroll { overflow:auto;margin-top:8px;border:1px solid var(--border);border-radius:var(--radius-sm,6px); }
table { width:100%;border-collapse:separate;border-spacing:0;font-size:12px;font-variant-numeric:tabular-nums; }
td,th { padding:6px 10px;text-align:left;border-bottom:1px solid var(--divider);white-space:nowrap; }
th { background:var(--subtle);color:var(--text-muted);font-weight:600; }
tbody tr:last-child td { border-bottom:0; }
.running-card { display:flex;align-items:flex-start;gap:10px;padding:12px 14px;margin-bottom:10px;border:1px solid var(--info-border);border-radius:var(--radius-lg,12px);background:var(--info-weak); }
.running-dot { flex:none;width:8px;height:8px;margin-top:5px;border-radius:50%;background:var(--info); }
.running-title { margin:0;font-size:13px;font-weight:600; }
.running-hint { margin:2px 0 0;font-size:12px;color:var(--text-muted); }
.empty-state { display:flex;flex-direction:column;align-items:center;gap:6px;padding:28px 16px;border:1px dashed var(--border);border-radius:var(--radius-lg,12px);color:var(--text-muted); }
.empty-icon { font-size:22px;color:var(--text-subtle); }
.empty-state p { margin:0;font-size:12px; }
.run-controls { flex:none;max-height:35%;overflow:auto;border-top:1px solid var(--border);padding:10px 12px;background:var(--bg);display:flex;flex-wrap:wrap;align-items:center;gap:8px; }
.run-controls .target-confirmation, .run-controls .error { flex-basis:100%; }
.run-progress { margin:0;font-size:12px;color:var(--text-secondary);font-variant-numeric:tabular-nums; }
.run-actions { display:flex;align-items:center;gap:8px; }
.action-primary { background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:500;min-height:30px;padding:4px 18px; }
.action-primary:hover:not(:disabled) { background:var(--accent-hover);border-color:var(--accent-hover);color:var(--on-accent); }
.action-danger { color:var(--fail);border-color:var(--fail-border);background:var(--bg);font-weight:500;min-height:30px;padding:4px 18px; }
.action-danger:hover:not(:disabled) { background:var(--fail-weak);border-color:var(--fail);color:var(--fail); }
.target-confirmation { border:1px solid var(--warn-border);background:var(--warn-weak);border-radius:var(--radius-md,8px);padding:10px 12px; }
.target-confirmation p { margin:2px 0;font-size:12px; }
.error { color:var(--fail);font-size:12px;overflow-wrap:anywhere; }
.file-line { color:var(--text-muted);font-size:11px;word-break:break-all;margin:8px 0 0; }
button { color:inherit;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm,6px);min-height:26px;padding:3px 10px;cursor:pointer;transition:background-color var(--dur-fast,110ms) var(--ease-std),border-color var(--dur-fast,110ms) var(--ease-std),color var(--dur-fast,110ms) var(--ease-std); }
button:hover:not(:disabled) { border-color:var(--accent-border);background:var(--accent-weak);color:var(--accent); }
button:disabled { cursor:not-allowed;opacity:.5; }
input,select { color:inherit;background:var(--control-bg);border:1px solid var(--border);border-radius:var(--radius-sm,6px);padding:4px 8px;min-width:0; }
input:focus,select:focus { outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--focus-ring); }
input:disabled,select:disabled { background:var(--subtle);color:var(--text-muted);cursor:not-allowed; }
.stress-panel { padding:8px 10px;font-size:13px;display:flex;flex-direction:column;gap:10px; }
.title { margin:0;font-size:15px;font-weight:600; }
.form { display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px 16px;max-width:760px; }
.form > .advanced, .form > .target-confirmation, .form > .actions, .form > .error, .form > .no-cases { grid-column:1 / -1; }
.field { display:flex;flex-direction:column;align-items:stretch;gap:4px;min-width:0; }
.control { flex:1;width:100%; }
.actions { display:flex;align-items:center;gap:8px; }
.running { color:var(--info);font-size:12px; }
.no-cases { color:var(--text-muted);font-size:12px; }
.advanced { border-top:1px solid var(--divider);padding-top:6px;display:flex;flex-direction:column;gap:10px; }
.advanced summary { cursor:pointer;color:var(--text-muted);font-size:12px;font-weight:600; }
.risk { color:var(--warn);margin:4px 0;font-size:12px; }
.target-confirmation { border:1px solid var(--warn-border);background:var(--warn-weak);border-radius:var(--radius-md,8px);padding:10px 12px; }
.text-control { flex:1;min-height:42px; }
</style>
<style scoped src="../styles/stress-workbench.css"></style>
