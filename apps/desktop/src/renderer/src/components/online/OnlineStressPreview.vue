<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan } from "@apitern/core";
import { findProjectApi, workflowCalls } from "@apitern/core/workflow/references";
import { resolveExecutionEnvironment, selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import { StressRunConfigSchema } from "@apitern/execution/contract";
import StressReviewScope from "../StressReviewScope.vue";
import type { StressChoice } from "../../execution/stressTargets.js";
import StressPreflight from "../StressPreflight.vue";
import type { StressPreflightResult } from "../../../../shared/types.js";
import { toStressTrial } from "../../../../shared/stressTrial.js";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import { confirmOnlineStress } from "../../execution/launch.js";
import { onlineStressMessages } from "./onlineStressMessages.js";

const props = defineProps<{
  execution: OnlineExecutionStore; plan: StressPlan; planId: string; blocked: boolean;
  choices?:StressChoice[]; busy?: boolean; draft?: boolean; review?: "run" | "trial"; launch?: boolean;
}>();
const emit = defineEmits<{ run: []; cancel: []; confirmed: [] }>();
const { t, locale } = useI18n();
const en = computed(()=>locale.value.startsWith("en"));
const { t: local } = useI18n({ useScope: "local", messages: onlineStressMessages });
const prefix = computed(() => props.launch ? "launch-stress-" : "online-stress-");
const project = computed(() => props.execution.confirmedProject() ?? props.execution.project);
const environmentId = computed(() => props.plan.environmentId ?? props.execution.environmentId);
const environment = computed(() => project.value?.environments.find(row => row.id === environmentId.value));
const trial = computed(() => props.review === "trial");
const phases = computed(()=>!!props.plan.scenarios?.[0]?.keyFlow);
const workers = computed(() => trial.value ? 1 : props.execution.stressWorkerCount);
const indices=ref<number[]>([]);
const selection=computed(()=>trial.value && indices.value.length?indices.value:undefined);
const executionPlan = computed(() => trial.value ? toStressTrial(props.plan,selection.value) : props.plan);
const limits = computed(() => props.execution.stressLimits(executionPlan.value,trial.value));
const agentIds=computed(()=>props.execution.location.kind==="agent" && !trial.value
  ? [props.execution.location.agentId,...(props.execution.stressPeerIds ?? [])] : []);
const candidates=computed(()=>props.execution.agents?.agents.filter(a=>a.id!==agentIds.value[0]) ?? []);
const fleet=computed(()=> {
  if (agentIds.value.length < 2) return [];
  try { return props.execution.fleetPlans(props.plan); } catch { return []; }
});
function peer(id:string) {
  const e=props.execution;
  e.stressPeerIds=e.stressPeerIds.includes(id) ? e.stressPeerIds.filter(x=>x!==id) : [...e.stressPeerIds,id];
}
const origins = ref("");
const input = ref<HTMLInputElement>();
const token = ref(0);
const busy = computed(() => props.execution.running || props.busy);
const entered = computed(() => origins.value.split(/[\s,]+/).filter(Boolean));

// Use Core's environment and workflow selection rules. Never execute scripts or show paths, query strings or credentials.
const targets = computed(() => {
  const value = project.value;
  const resolved = new Set<string>();
  let dynamic = false, missing = !value;
  if (!value) return { resolved: [], dynamic, missing };
  const visited = new Set<string>();
  function addCase(apiId: string, caseId: string, collectionId?: string) {
    const location = findProjectApi(value!, apiId);
    if (!location || (collectionId && location.collection.id !== collectionId)) { missing = true; return; }
    const env = resolveExecutionEnvironment(value!, location.collection.id, environmentId.value);
    const selected = selectEffectiveCases(location.api.cases, env.chain, caseId)[0];
    if (!selected) { missing = true; return; }
    const request = selected.requestOverride ?? location.api.contract.request;
    if (request.protocol !== "http") { missing = true; return; }
    const base = request.baseUrl || env.baseUrl;
    if (!base) { missing = true; return; }
    if (base.includes("{{")) { dynamic = true; return; }
    const url = new URL(base);
    if (!["http:", "https:"].includes(url.protocol)) { missing = true; return; }
    resolved.add(url.origin);
  }
  function workflow(id: string) {
    if (visited.has(id)) return;
    visited.add(id);
    const flow = value!.workflows.find(item => item.id === id);
    if (!flow || flow.status === "draft") { missing = true; return; }
    for (const node of flow.nodes) {
      if (node.kind === "request") {
        if (node.apiId && node.caseId) addCase(node.apiId, node.caseId);
        else missing = true;
      }
      for (const call of workflowCalls(node)) workflow(call.workflowId);
    }
  }
  try {
    for (const target of executionPlan.value.scenarios?.map(s => s.target) ?? [executionPlan.value.target]) {
      if (target.kind === "workflow") workflow(target.workflowId);
      else addCase(target.apiId, target.caseId, target.collectionId);
    }
    for (const step of Object.values(props.plan.lifecycle ?? {})) workflow(step.workflowId);
  } catch { missing = true; }
  return { resolved: [...resolved], dynamic, missing };
});
const denied = computed(() => {
  try {
    const list = project.value?.stressPolicy.deniedOrigins?.map(entry => new URL(entry).origin) ?? [];
    return [...targets.value.resolved, ...entered.value].some(origin => list.includes(origin));
  } catch { return true; }
});
const issue = computed(() => {
  const e = props.execution;
  const { unavailable, workerLimit, exceeded } = limits.value;
  if(trial.value && !indices.value.length)return en.value?"Select a scenario":"请至少选择一个场景";
  if(agentIds.value.length>1 && props.plan.scenarios?.some(s=>s.schedule))return en.value?"Independent load requires a single agent.":"独立负载仅支持单台代理，请取消其他代理。";
  if (unavailable) return t("onlineStress.agentUnavailable");
  if (e.location.kind === "agent" && e.localOnlyRefIds.length) return t("onlineStress.localMaterials");
  if (environmentId.value && !environment.value) return t("environmentShortcut.unavailable");
  if (targets.value.missing) return local("missing");
  if (denied.value) return local("denied");
  if (agentIds.value.length>1 && !fleet.value.length) {
    const p=props.plan;
    if(p.load.kind!=="constant-vus" || p.lifecycle?.setup || p.lifecycle?.teardown || p.stopPolicy || p.thresholds?.minRps!==undefined)
      return en.value ? "Use constant users without global setup, cleanup, automatic stop or minimum RPS." : "多机需要固定用户数，且不含全局准备、全局清理、自动停发或最低吞吐要求。";
    return en.value ? "Check agent availability and quota. Each agent needs at least one user, one request slot, one iteration and 1 req/s." : "请核对代理状态和资源上限。每台至少需要 1 VU、1 个请求名额、1 次迭代和每秒 1 个请求的额度。";
  }
  if (exceeded) return local("capacity");
  if (workers.value > workerLimit) return local("workerOverflow", { n: workerLimit });
  const result = StressRunConfigSchema.safeParse({ workerCount: workers.value, confirmedTargetOrigins: entered.value });
  if (!result.success) return t("onlineStressDraft.invalidRunConfiguration");
  if (!entered.value.length) return t("onlineStress.originsRequired");
  if (targets.value.resolved.some(origin => !entered.value.includes(origin))) return local("missingOrigins");
  return "";
});
const checking = ref(false);
const checked = ref<StressPreflightResult>();
let checkId = 0;
function forgetCheck() { ++checkId; checking.value = false; checked.value = undefined; }
watch([() => props.planId, () => props.plan, () => props.execution.context, () => props.execution.view?.assets.version,
  environmentId, trial], forgetCheck, { deep: true, flush: "sync" });
onBeforeUnmount(forgetCheck);
async function checkPlan() {
  const id = ++checkId;
  checking.value = true;
  checked.value = undefined;
  try {
    const result = await props.execution.checkStressPlan(executionPlan.value);
    if (id === checkId) checked.value = result;
  } catch {
    if (id === checkId) checked.value = { ok: false, reason: "invalid" };
  } finally {
    if (id === checkId) checking.value = false;
  }
}
const ready = computed(() => !checking.value && checked.value?.ok !== false && !props.blocked && !busy.value && !issue.value);
const ownsConfirmation = () => props.execution.isStressConfirmed(props.plan, props.planId, token.value, trial.value,selection.value);
const confirmed = computed(() => ready.value && ownsConfirmation());
function revoke() {
  if (token.value && ownsConfirmation()) props.execution.invalidateStressConfirmation();
  token.value = 0;
}
watch([trial,phases,()=>props.planId,()=>props.plan.scenarios?.length],()=>{
  indices.value=props.plan.scenarios?.map((_,i)=>i)??[0];
},{immediate:true,flush:"sync"});
watch(indices,()=>{props.execution.invalidateStressConfirmation();token.value=0;origins.value="";forgetCheck();},{flush:"sync"});
watch(origins, revoke, { flush: "sync" });
watch(()=>JSON.stringify(props.execution.stressPeerIds),()=>{ revoke(); origins.value=""; forgetCheck(); },{flush:"sync"});
watch([trial,()=>props.planId],()=>{ props.execution.stressPeerIds=[]; },{flush:"sync"});
onBeforeUnmount(()=>{ props.execution.stressPeerIds=[]; });
watch([trial, () => props.planId, () => props.execution.context, () => props.execution.view?.assets.version,
  environmentId, () => JSON.stringify(props.execution.location), () => props.plan.target, () => JSON.stringify(props.plan.scenarios)], () => {
  revoke(); origins.value = "";
}, { flush: "sync" });
onBeforeUnmount(revoke);
function confirm() {
  if (!ready.value) return;
  token.value = confirmOnlineStress(props.execution, props.plan, origins.value, props.planId, trial.value,selection.value);
  emit("confirmed");

}
function fill() {
  origins.value = [...new Set([...targets.value.resolved, ...entered.value])].join(", ");
  input.value?.focus();
}
defineExpose({ confirmed,selection,checkPlan,checking,checked,reset:()=>{revoke();origins.value="";forgetCheck();},focus: () => input.value?.focus() });
</script>
<template>
  <section class="preview" :data-testid="prefix + 'preview'">
    <StressReviewScope v-if="(!launch || phases) && (trial || !blocked)" v-model="indices" :plan="plan" :targets="choices" :trial="trial" :disabled="busy" />
    <div v-if="trial" class="trial" role="status">
      <strong v-if="phases">{{en?'1 worker':'1 个工作进程'}}</strong>
      <strong v-else>{{ indices.length===1?local("trialLoad"):(en?'1 VU · '+indices.length+' iterations · 1 worker':'1 VU · '+indices.length+' 次迭代 · 1 个工作进程') }}</strong>
      <p v-if="plan.lifecycle && !phases">{{ local("trialHint") }}</p>
      <p v-if="plan.gracefulStopMs === 0" :data-testid="prefix + 'trial-drain'">{{ local("trialDrain", { seconds: executionPlan.gracefulStopMs / 1000 }) }}</p>
    </div>
    <div class="limits">
      <strong>{{ draft ? local("draft") : local("saved", { version: execution.view?.assets.version ?? "—" }) }}</strong>
      <span v-if="!trial">{{ local("limit", { n: limits.workerLimit }) }}</span>
      <span v-if="!trial">{{ t("stress.workbench.maxVus") }} {{ plan.maxVus }} VU</span>
      <span>{{ t("stressPresentation.requestConcurrency") }} ≤ {{ limits.requestLimit }} {{ limits.requestLimit === 1 ? local("requestUnit") : t("stressPresentation.requestUnit") }}</span>
      <span v-if="Number.isFinite(limits.rpsLimit)">{{ t("stressPresentation.rps") }} {{ limits.rpsLimit }} {{ t("stressPresentation.rpsUnit") }}</span>
      <span v-else>{{ t("stressPresentation.noRpsLimit") }}</span>
    </div>
    <div v-if="targets.resolved.length" class="resolved">
      <strong>{{ local("originList") }}</strong>
      <ul><li v-for="item in targets.resolved" :key="item">{{ item }}</li></ul>
      <button type="button" :disabled="busy" :data-testid="prefix + 'use-origins'" @click="fill">{{ local("useOrigins") }}</button>
    </div>
    <p v-else-if="!targets.dynamic && !targets.missing">{{ local("noRequests") }}</p>
    <p v-if="targets.dynamic">{{ local("dynamic") }}</p>
    <p v-if="launch">{{ local("redirects") }}</p>
    <p v-if="review === 'run'" role="status">{{ local("review") }}</p>
    <details v-if="agentIds.length && (agentIds.length>1 || (!plan.scenarios?.[0]?.schedule && candidates.length))" class="fleet" :open="agentIds.length>1">
      <summary>{{ en ? "Multi-agent run" : "多机压测" }} · {{ agentIds.length }} {{ en ? "selected" : "台已选" }}</summary>
      <div class="choices">
        <label v-for="item in candidates" :key="item.id">
          <input type="checkbox" :data-testid="prefix+'peer-'+item.id" :checked="agentIds.includes(item.id)"
            :disabled="busy || (!agentIds.includes(item.id) && (agentIds.length>=8 || item.availability!=='available' || item.configuration.status!=='applied'))"
            @change="peer(item.id)" />{{ item.name }}
        </label>
        <button v-if="agentIds.length>1" type="button" :disabled="busy" @click="execution.stressPeerIds=[]">{{ en ? "Use primary only" : "仅用当前代理" }}</button>
      </div>
      <div v-for="(part,i) in fleet" :key="i" class="share">
        <b>{{ execution.agents?.agents.find(a=>a.id===agentIds[i])?.name }}</b> · {{ part.load.kind==='constant-vus'?part.load.vus:0 }} VU
        <span v-if="part.termination.maxIterations"> · {{ part.termination.maxIterations }} {{ en ? "iterations" : "次迭代" }}</span>
        · {{ en ? "In flight" : "并发上限" }} {{ part.maxRequestConcurrency }} · {{ Number(part.maxRps?.toPrecision(5)) }} {{ t("stressPresentation.rpsUnit") }}
      </div>
    </details>
    <div class="fields" :class="{ single: trial }">
      <label v-if="!trial">{{ agentIds.length>1 ? (en ? "Workers per agent" : "每台进程数") : local("workerCount") }}
        <input v-model.number="execution.stressWorkerCount" type="number" min="1" :max="limits.workerLimit" :disabled="busy" :data-testid="prefix + 'workers'" />
      </label>
      <label>{{ t("testAssets.origins") }}
        <input ref="input" v-model="origins" :title="t('onlineStress.originsHelp')" aria-required="true" :disabled="busy" :data-testid="prefix + 'origins'" />
      </label>
    </div>
    <p v-if="issue && !blocked" role="alert" :class="{ issue: issue !== t('onlineStress.originsRequired') }">{{ issue }}</p>
    <label v-if="!launch" class="consent">
      <input type="checkbox" :checked="confirmed" :disabled="!ready" :data-testid="prefix + 'confirm'"
        @click="confirmed ? revoke() : confirm()" />
      {{ en ? (trial ? 'I confirm the trial targets and location' : 'I confirm these targets and execution location')
        : (trial ? '我确认本次试跑的目标与执行位置' : '我确认本次压测的目标与执行位置') }}
    </label>
    <div class="actions" :class="{ reviewActions: !launch }">
      <StressPreflight check-only :checking="checking" :result="checked ?? null" :trial="trial"
        :phased="phases"
        :disabled="!!busy || (trial && !indices.length)" :workflows="project?.workflows" @check="checkPlan" />
      <button v-if="launch" type="button" :disabled="!ready" :data-testid="prefix + 'confirm'" @click="confirm">{{ t("onlineStress.confirm") }}</button>
      <button v-else-if="review" type="button" class="primary" :disabled="!confirmed"
        :data-testid="prefix + (trial ? 'confirm-trial' : 'confirm-run')" @click="confirmed && emit('run')">
        {{ trial ? (en?'Start trial':'开始试跑') : t('testAssets.startStress') }}
      </button>
      <button v-if="review" type="button" :disabled="busy" :data-testid="prefix + 'cancel-run'" @click="emit('cancel')">{{ local("cancel") }}</button>
      <slot />
      <span v-if="launch && confirmed" role="status" class="pill pill-pass">{{ t("onlineStress.confirmed") }}</span>
    </div>
  </section>
</template>
<style scoped>
.preview, label { display: grid; gap: 7px; min-width: 0; font-size: var(--font-size-sm); overflow-wrap: anywhere; }
label, p { color: var(--text-muted); margin: 0; }
.actions, .limits, .resolved { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; }
.limits { font-size: var(--font-size-xs); }
.fields { display: grid; grid-template-columns: minmax(90px, 1fr) minmax(0, 3fr); align-items: end; gap: 10px; }
.fields.single { grid-template-columns: minmax(0, 1fr); }
.trial { background: var(--subtle); padding: 6px 10px; border-radius: var(--radius-sm); line-height: 1.5; }
ul { margin: 0; padding-inline-start: 18px; max-height: 110px; overflow: auto; }
input, button { box-sizing: border-box; max-width: 100%; min-width: 0; min-height: 30px; padding: 5px 9px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--control-bg); color: var(--text); font: inherit; }
button { cursor: pointer; }
button:disabled, input:disabled { opacity: .55; cursor: not-allowed; }
button:hover:not(:disabled), button:focus-visible, input:focus-visible { border-color: var(--accent); }
.preview{gap:10px;font-size:13px}
.preview .actions{padding-top:12px;border-top:1px solid var(--divider);gap:8px}
.actions button{min-height:32px;border-radius:6px;padding:5px 13px}
.actions .primary,.actions :deep(.btn-primary){order:4;background:var(--accent);color:var(--on-accent);border-color:var(--accent);font-weight:600}
.actions .primary:hover:enabled{background:var(--accent-hover)}
.consent{display:flex;align-items:center;gap:8px;color:var(--text);cursor:pointer}
.consent input{margin:0;min-height:0;width:16px;height:16px;accent-color:var(--accent)}
.consent:has(input:disabled){color:var(--text-muted);cursor:default}
.actions .pill{order:-1}
.actions.reviewActions{justify-content:flex-end}
.reviewActions :deep(.preflight button){margin-inline-end:auto}
.reviewActions :deep(.preflight .result){order:5}
.fields input{font-size:14px}
.issue { color: var(--fail); }
.fleet{padding:7px 10px;border:1px solid var(--border);border-radius:var(--radius-sm)}
summary{cursor:pointer}.share{margin-top:6px;overflow-wrap:anywhere;font-size:var(--font-size-xs)}
.choices,.choices label{display:flex;align-items:center;gap:6px}.choices{flex-wrap:wrap;column-gap:16px}
.choices input{width:15px;min-height:15px;margin:0}
</style>
