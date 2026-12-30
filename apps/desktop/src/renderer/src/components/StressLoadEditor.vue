<script lang="ts">
// Uncommitted form text belongs to a single in-memory draft. Never serialize it into a plan or run.
interface PendingLoadEdit {
  independent: boolean;
  rows: Record<string, { key: string; value: string }[]>;
  maps: Record<string, { source: string; target: string }[]>;
  errors: Record<string, boolean>;
  mode: "count" | "duration" | "either";
  count: string; seconds: string; defaultCount: boolean; automaticPool: boolean;
  switching?: Pick<StressPlan, "load" | "termination">;
}
const pendingLoadEdits = new WeakMap<StressPlan, PendingLoadEdit>();
</script>
<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch, onBeforeUnmount, toRaw } from "vue";
import { useI18n } from "vue-i18n";
import { JsonValueSchema, StressPlanSchema } from "@apitern/core/schema";
import type { JsonValue, StressLifecycleRole, StressPlan } from "@apitern/core";
import { stressLoadMessages } from "./stressLoadMessages.js";

const props = defineProps<{
  plan: StressPlan; disabled: boolean; compact?: boolean; expanded?: boolean; settings?: boolean;
  workflows: Array<{ id: string; name: string }>; envs: Array<{ id: string; name: string }>;
  newPlan?: boolean; vuLimit?: number;
}>();
const emit = defineEmits<{ valid: [valid: boolean]; "editing-invalid": [value: boolean] }>();
const { t } = useI18n();
const { t: local } = useI18n({ useScope: "local", messages: stressLoadMessages });
const roles: StressLifecycleRole[] = ["setup", "vuSetup", "vuTeardown", "teardown"];
type InputRow = { key: string; value: string };
type Mapping = { source: string; target: string };
const rows = reactive<Record<string, InputRow[]>>({});
const maps = reactive<Record<string, Mapping[]>>({});
const errors = reactive<Record<string, boolean>>({});
const toRows = (values: Record<string, JsonValue> | undefined) => Object.entries(values ?? {}).map(([key, value]) => ({ key, value: JSON.stringify(value) }));

// Raw fields keep their unit and focus even while the last valid plan still holds the old value.
type EndMode = "count" | "duration" | "either";
const endMode = ref<EndMode>("count");
const count = ref("");
const seconds = ref("");
const defaultCount = ref(false);
const automaticPool = ref(false);
const switching = shallowRef<Pick<StressPlan, "load" | "termination">>();
const showDuration = computed(() => props.plan.load.kind !== "stages" && endMode.value !== "count");
const invalidCount = computed(() => endMode.value !== "duration" && !(Number.isSafeInteger(Number(count.value)) && Number(count.value) > 0));
const invalidDuration = computed(() => showDuration.value && (!/^\d*(?:\.\d{1,3})?$/.test(seconds.value) || Number(seconds.value) <= 0 || Number(seconds.value) > 604800));

function durationOf(plan: Pick<StressPlan, "load" | "termination">) {
  return plan.load.kind === "stages" ? plan.load.stages.reduce((sum, stage) => sum + stage.durationMs, 0) : plan.termination.durationMs;
}
function readEnd() {
  const max = props.plan.termination.maxIterations, duration = durationOf(props.plan);
  endMode.value = max == null ? "duration" : duration == null ? "count" : "either";
  count.value = String(max ?? 10);
  seconds.value = String((duration ?? 10000) / 1000);
}
function writeEnd() {
  if (props.disabled || invalidCount.value || invalidDuration.value) return;
  const end = props.plan.termination;
  if (endMode.value === "duration") delete end.maxIterations;
  else end.maxIterations = Number(count.value);
  if (!showDuration.value) delete end.durationMs;
  else end.durationMs = Math.round(Number(seconds.value) * 1000);
}
function chooseEnd(mode: EndMode) {
  if (props.disabled) return;
  endMode.value = mode;
  defaultCount.value = false;
  writeEnd();
}
function changeExecutor(executor: "vus" | "arrival") {
  const plan = props.plan;
  if (props.disabled || plan.load.kind !== "stages" || invalidCount.value) return;
  switching.value ??= { load: plan.load, termination: { ...plan.termination } };
  plan.load = { ...plan.load, executor, stages: plan.load.stages.map(stage => ({ ...stage })) };
}
function loadKind(kind: string) {
  if (props.disabled || invalidCount.value || invalidDuration.value) return;
  const plan = props.plan;
  switching.value ??= { load: plan.load, termination: { ...plan.termination } };
  const duration = durationOf(plan) ?? 10000;
  const vus = plan.load.kind === "constant-vus" ? plan.load.vus : 1;
  plan.load = kind === "constant-arrival" ? { kind, rate: 1 }
    : kind === "stages" ? { kind, executor: "vus", startTarget: vus, stages: [{ id: "stage-1", durationMs: duration, target: vus }] }
    : { kind: "constant-vus", vus };
  if (kind === "stages") delete plan.termination.durationMs;
  else plan.termination.durationMs = duration;
  readEnd();
}
function confirmSwitch(release = false) {
  if (props.disabled) return;
  if (release) chooseEnd("duration");
  defaultCount.value = false;
  switching.value = undefined;
}
function cancelSwitch() {
  if (props.disabled || !switching.value) return;
  Object.assign(props.plan, switching.value);
  switching.value = undefined;
  readEnd();
}

const requiredPool = computed(() => {
  const load = props.plan.load;
  if (load.kind === "constant-vus") return load.vus;
  if (load.kind === "stages" && load.executor === "vus") return Math.max(load.startTarget, ...load.stages.map(stage => stage.target));
  return 0;
});
const validVus = (n: number) => Number.isInteger(n) && n > 0 && n <= 1000;
const targetExceedsPool = computed(() => validVus(requiredPool.value) && requiredPool.value > props.plan.maxVus);
const exceedsResource = computed(() => props.vuLimit != null && Math.max(requiredPool.value, props.plan.maxVus) > props.vuLimit);
function setVus(event: Event) {
  const target = (event.target as HTMLInputElement).valueAsNumber;
  if (props.disabled || props.plan.load.kind !== "constant-vus") return;
  props.plan.load.vus = target;
  if (automaticPool.value && props.newPlan && validVus(target) && target <= (props.vuLimit ?? 1000)) props.plan.maxVus = target;
}

// The same draft object survives a mode change, but its old shared-load controls do not.
const independent = computed(() => !!props.plan.scenarios?.[0]?.schedule);
let initialMode = false;
watch(() => props.plan, plan => {
  initialMode = independent.value;
  switching.value = undefined;
  readEnd();
  const fresh = !!props.newPlan && plan.load.kind === "constant-vus" && plan.load.vus === 1;
  automaticPool.value = fresh && plan.maxVus === 1;
  defaultCount.value = fresh && plan.termination.maxIterations === 10 && plan.termination.durationMs == null;
  for (const key of Object.keys(errors)) delete errors[key];
  rows.target = toRows(plan.target.kind === "workflow" ? plan.target.inputs : undefined);
  for (const role of roles) {
    const step = plan.lifecycle?.[role];
    rows[role] = toRows(step?.inputs);
    maps[role] = Object.entries(step && "outputs" in step ? step.outputs ?? {} : {}).map(([source, target]) => ({ source, target }));
  }
  const edit = pendingLoadEdits.get(toRaw(plan));
  if (edit?.independent === initialMode) {
    Object.assign(rows, edit.rows); Object.assign(maps, edit.maps); Object.assign(errors, edit.errors);
    endMode.value = edit.mode; count.value = edit.count; seconds.value = edit.seconds;
    defaultCount.value = edit.defaultCount; automaticPool.value = edit.automaticPool;
    switching.value = edit.switching;
    pendingLoadEdits.delete(toRaw(plan));
  }
}, { immediate: true });
onBeforeUnmount(() => {
  if (initialMode !== independent.value) {
    pendingLoadEdits.delete(toRaw(props.plan));
    return;
  }
  if (unfinished.value || props.newPlan) pendingLoadEdits.set(toRaw(props.plan), {
    independent: initialMode, rows, maps, errors, mode: endMode.value, count: count.value, seconds: seconds.value,
    defaultCount: defaultCount.value, automaticPool: automaticPool.value, switching: switching.value,
  });
});
watch(() => props.plan.target, target => {
  rows.target = toRows(target.kind === "workflow" ? target.inputs : undefined);
  delete errors.target;
});
const referenceValid = computed(() => {
  const { target, lifecycle, environmentId } = props.plan;
  return (target.kind !== "workflow" || props.workflows.some(w => w.id === target.workflowId))
    && roles.every(role => !lifecycle?.[role] || props.workflows.some(w => w.id === lifecycle[role]?.workflowId))
    && (!environmentId || props.envs.some(e => e.id === environmentId));
});
const arrivalLoad = computed(() => independent.value ? props.plan.scenarios!.some(({schedule:s})=>s?.load.kind==='constant-arrival'||(s?.load.kind==='stages'&&s.load.executor==='arrival')) : props.plan.load.kind === "constant-arrival" ||
  (props.plan.load.kind === "stages" && props.plan.load.executor === "arrival"));
const stopRules = { maxFailureRate: .5, maxP95Ms: 2000, maxDropRate: .2, maxCpuPercent: 95 };
type StopRule = keyof typeof stopRules;
function toggleStop(event: Event) {
  if ((event.target as HTMLInputElement).checked) {
    props.plan.stopPolicy = { windowSeconds: 5, consecutiveWindows: 2, minSamples: 20, maxFailureRate: .5 };
  } else delete props.plan.stopPolicy;
}
function toggleRule(key: StopRule, event: Event) {
  const policy = props.plan.stopPolicy;
  if (!policy) return;
  if ((event.target as HTMLInputElement).checked) policy[key] = stopRules[key];
  else delete policy[key];
}
function updateRule(key: StopRule, event: Event) {
  const field = event.target as HTMLInputElement;
  if (props.plan.stopPolicy) props.plan.stopPolicy[key] = field.valueAsNumber / (key.endsWith("Rate") ? 100 : 1);
}
function stopValue(key: StopRule) {
  const value = props.plan.stopPolicy?.[key];
  return value === undefined || !Number.isFinite(value) ? "" : Number((value * (key.endsWith("Rate") ? 100 : 1)).toPrecision(15));
}
const validation = computed(() => StressPlanSchema.safeParse(props.plan));
const unfinishedRows = computed(() => Object.values(errors).some(Boolean));
const unfinished = computed(() => unfinishedRows.value || (!independent.value && (invalidCount.value || invalidDuration.value)) || !!switching.value || !validation.value.success);
const valid = computed(() => !unfinished.value && referenceValid.value);
watch(unfinished, value => emit("editing-invalid", value), { immediate: true });
watch(valid, value => emit("valid", value), { immediate: true });

const messages = computed(() => {
  if (validation.value.success) return [];
  return validation.value.error.issues.map(issue => {
    const [field, key, , sub] = issue.path.map(String);
    if (props.compact && (field === "scenarios" || (field === "dataAllocation" && issue.message.includes("direct case")))) return "";
    if (field === "load") {
      if (issue.message.includes("Arrival slot integral")) return local("tooMany");
      if (props.plan.load.kind === "constant-vus") return targetExceedsPool.value ? "" : local("range");
      if (props.plan.load.kind === "constant-arrival") return local("positive");
      if (sub === "id" || issue.message.includes("Stage IDs")) return local("stageId");
      if (sub === "durationMs" || issue.message.includes("seven days")) return local("stageTime");
      if (key === "stages" && !sub) return local("stageLimit");
      return targetExceedsPool.value ? "" : local("stageTarget");
    }
    if (field === "maxVus" || field === "maxRequestConcurrency") {
      const label = field === "maxVus" ? "maxVus" : "requestConcurrency";
      return t("stress.workbench." + label) + " · " + local("range");
    }
    if (field === "maxRps") return t("stress.maxRps") + " · " + local("positive");
    if (field === "stopPolicy") return key === "maxDropRate" && !arrivalLoad.value
      ? t("stressProtection.dropOnly") : t("stressProtection.invalid");
    if (field === "thresholds") return t("stress." + key) + " · " + local(key?.endsWith("Rate") ? "percent" : "nonnegative");
    if (field?.endsWith("Ms")) {
      const label = field === "thinkTimeMs" ? "think" : field.slice(0, -2);
      return t("stress.workbench." + label) + " · " + local("delay", { max: field === "gracefulStopMs" ? 300000 : 3600000 });
    }
    return local(field === "dataPolicy" ? "policy" : "badPlan");
  }).filter(Boolean);
});

const emptyRamp = computed(() => {
  const load = props.plan.load;
  return load.kind === "stages" && load.executor === "vus" && load.startTarget === 0
    && load.stages.at(-1)?.target === 1 && load.stages.slice(0, -1).every(stage => stage.target === 0);
});

// Integrate linear rates in O(stage count). The scheduler places slot n at area n - 0.5,
// with an exclusive final deadline. Dropped slots consume the same iteration budget.
const summary = computed(() => {
  const plan = props.plan, { load } = plan, duration = durationOf(plan);
  const max = plan.termination.maxIterations;
  const facts: string[] = [], warnings: string[] = [];
  const policy = plan.stopPolicy;
  let opportunities = max ?? Infinity;
  if (load.kind === "constant-arrival") facts.push(local("rate", { n: load.rate }));
  if (load.kind === "stages") facts.push(local("stageCount", { n: load.stages.length }));
  if (duration != null) facts.push(local("seconds", { n: duration / 1000 }));
  if (max != null) facts.push(local("cap", { n: max }));
  facts.push(local("pool", { n: plan.maxVus }));
  if (plan.lifecycle?.vuSetup) facts.push(local("setupCount", { n: plan.maxVus }));
  if (load.kind === "constant-arrival" || (load.kind === "stages" && load.executor === "arrival")) {
    let from = load.kind === "stages" ? load.startTarget : load.rate;
    const stages = load.kind === "stages" ? load.stages : [{ id: "", target: from, durationMs: duration! }];
    let elapsed = 0, area = 0, cutoff: number | undefined;
    const skipped: string[] = [];
    for (const stage of stages) {
      const length = stage.durationMs / 1000;
      const end = area + (from + stage.target) / 2 * length;
      if (max && cutoff == null && end >= max - 0.5) {
        const amount = max - 0.5 - area, slope = (stage.target - from) / length;
        const rate = Math.sqrt(Math.max(0, from * from + 2 * slope * amount));
        cutoff = elapsed + (end === max - 0.5 ? length : 2 * amount / (from + rate));
      }
      if (cutoff != null && elapsed > cutoff) skipped.push(stage.id);
      elapsed += length;
      area = end;
      from = stage.target;
    }
    // A trailing zero-rate plateau moves an exact half-slot inside the window.
    const plateau = stages.at(-1)?.target === 0 && stages.at(-2)?.target === 0;
    const slots = plateau ? Math.floor(area + 0.5) : Math.ceil(area - 0.5);
    opportunities = Math.min(opportunities, slots);
    facts.push(local("slots", { n: slots }));
    if (!slots) warnings.push(local("noSlots"));
    if (max && max <= slots && cutoff != null) warnings.push(local("cutoff", { n: Number(cutoff.toFixed(3)) }));
    if (skipped.length) warnings.push(local("skipped", { ids: skipped.join(", ") }));
  } else if (load.kind === "stages" && load.stages.length > 1 && max) warnings.push(local("partial"));
  if (policy) {
    const seconds = policy.windowSeconds * policy.consecutiveWindows;
    const required = policy.minSamples * policy.consecutiveWindows;
    if (duration != null && duration <= seconds * 1000) warnings.push(t("stressProtection.tooShort", { seconds }));
    else if (opportunities < required && (policy.maxFailureRate != null || policy.maxP95Ms != null || policy.maxDropRate != null))
      warnings.push(t("stressProtection.tooFew", { n: required }));
  }
  if (emptyRamp.value) warnings.push(local("emptyRamp"));
  return { facts: facts.join(" · "), warnings };
});
function optionalNumber(key: 'maxRps' | 'maxRequestConcurrency', event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (!value) delete props.plan[key]; else props.plan[key] = Number(value);
}
function lifecycle(role: StressLifecycleRole, id: string) {
  if (props.disabled || errors[role] || errors[role + '-map']) return;
  props.plan.lifecycle ??= {};
  if (id) props.plan.lifecycle[role] = { workflowId: id };
  else delete props.plan.lifecycle[role];
  rows[role] = []; maps[role] = []; errors[role] = false; errors[`${role}-map`] = false;
}
function syncInputs(key: string) {
  if (props.disabled) return;
  const values: Record<string, JsonValue> = {}; const names = new Set<string>();
  try {
    for (const row of rows[key] ?? []) {
      if (!row.key.trim() || names.has(row.key)) throw new Error();
      names.add(row.key); Object.defineProperty(values, row.key, { value: JsonValueSchema.parse(JSON.parse(row.value)), enumerable: true });
    }
    errors[key] = false;
    if (key === 'target' && props.plan.target.kind === 'workflow') props.plan.target.inputs = values;
    else { const step = props.plan.lifecycle?.[key as StressLifecycleRole]; if (step) step.inputs = values; }
  } catch { errors[key] = true; }
}
function syncMappings(role: StressLifecycleRole) {
  if (props.disabled || role !== 'setup' && role !== 'vuSetup') return;
  const values: Record<string, string> = {}; const names = new Set<string>(), targets = new Set<string>();
  for (const row of maps[role] ?? []) {
    if (!row.source.trim() || !row.target.trim() || names.has(row.source) || targets.has(row.target)) { errors[`${role}-map`] = true; return; }
    names.add(row.source); targets.add(row.target); Object.defineProperty(values, row.source, { value: row.target, enumerable: true });
  }
  const step = props.plan.lifecycle?.[role]; if (step) step.outputs = values;
  errors[`${role}-map`] = false;
}
function addStage() {
  if (props.disabled || props.plan.load.kind !== 'stages' || props.plan.load.stages.length >= 32) return;
  let index = props.plan.load.stages.length + 1; while (props.plan.load.stages.some(s => s.id === `stage-${index}`)) index++;
  props.plan.load.stages.push({ id: `stage-${index}`, durationMs: 10000, target: props.plan.load.stages.at(-1)?.target ?? 1 });
}
function threshold(key: keyof NonNullable<StressPlan['thresholds']>, event: Event) {
  props.plan.thresholds ??= {}; const value = (event.target as HTMLInputElement).value;
  if (!value) delete props.plan.thresholds[key]; else props.plan.thresholds[key] = Number(value) / (key.endsWith('Rate') ? 100 : 1);
}
function thresholdValue(key: keyof NonNullable<StressPlan["thresholds"]>) {
  const value = props.plan.thresholds?.[key];
  return value == null || !key.endsWith("Rate") ? value : Number((value * 100).toPrecision(15));
}
</script>

<template>
  <fieldset class="load-editor" :disabled="disabled" data-testid="stress-load-editor">
    <div v-if="!independent && !settings" class="basic-load">
      <label class="field">
        <span class="field-label">{{ t('stress.workbench.load') }}</span>
        <select :value="plan.load.kind" data-testid="stress-load-kind" :disabled="invalidCount || invalidDuration" @change="loadKind(($event.target as HTMLSelectElement).value)">
          <option value="constant-vus">{{ t('stress.workbench.constantVus') }}</option>
          <option value="constant-arrival">{{ t('stress.workbench.constantArrival') }}</option>
          <option value="stages">{{ t('stress.workbench.stages') }}</option>
        </select>
      </label>
      <label v-if="plan.load.kind === 'constant-vus'" class="field">
        <span class="field-label">{{ t('testAssets.virtualUsers') }}</span>
        <input :value="plan.load.vus" data-testid="stress-vus" type="number" min="1" max="1000" @input="setVus" />
      </label>
      <label v-else-if="plan.load.kind === 'constant-arrival'" class="field">
        <span class="field-label">{{ t('stress.workbench.arrivalRate') }}</span>
        <input v-model.number="plan.load.rate" data-testid="stress-arrival-rate" type="number" min="0" step="any" />
      </label>
      <label class="field">
        <span class="field-label">{{ local('end') }}</span>
        <select :value="endMode" data-testid="stress-end-mode" :disabled="!!switching" @change="chooseEnd(($event.target as HTMLSelectElement).value as EndMode)">
          <option v-if="plan.load.kind === 'constant-vus'" value="count">{{ local('count') }}</option>
          <option value="duration">{{ local('duration') }}</option>
          <option value="either">{{ local('either') }}</option>
        </select>
      </label>
      <label v-if="endMode !== 'duration'" class="field">
        <span class="field-label">{{ local('iterations') }}</span>
        <input :value="count" data-testid="stress-iterations" type="number" min="1" max="9007199254740991" :aria-invalid="invalidCount"
          @input="count = ($event.target as HTMLInputElement).value; defaultCount = false; writeEnd()" />
        <span v-if="invalidCount" class="error" role="alert">{{ local('invalidCount') }}</span>
      </label>
      <label v-if="showDuration" class="field">
        <span class="field-label">{{ t('testAssets.durationSeconds') }}</span>
        <input :value="seconds" data-testid="stress-duration" type="number" min="0.001" max="604800" step="0.001" :aria-invalid="invalidDuration"
          @input="seconds = ($event.target as HTMLInputElement).value; writeEnd()" />
        <span v-if="invalidDuration" class="error" role="alert">{{ local('invalidDuration') }}</span>
      </label>
    </div>
    <div v-if="targetExceedsPool || exceedsResource" class="inline-actions error" role="alert" data-testid="stress-pool-error">
      <span v-if="targetExceedsPool">{{ local('overPool', { target: requiredPool, pool: plan.maxVus }) }}</span>
      <span v-if="exceedsResource">{{ local('resource', { n: vuLimit }) }}</span>
      <button v-else type="button" data-testid="stress-adjust-pool" @click="plan.maxVus = requiredPool; automaticPool = false">{{ local('adjust', { n: requiredPool }) }}</button>
    </div>
    <p v-for="(message,index) in messages" :key="index" class="error" role="alert">{{ message }}</p>
    <p v-if="compact && !expanded && unfinishedRows" class="error" role="alert">{{ local('incomplete') }}</p>
    <div v-if="!independent && !settings && !invalidCount && !invalidDuration && validation.success" class="summary" data-testid="stress-load-summary" aria-live="polite">
      <span>{{ summary.facts }}</span>
      <span v-if="plan.stopPolicy">{{ t("stressProtection.enabled", { n: plan.stopPolicy.consecutiveWindows, s: plan.stopPolicy.windowSeconds }) }}</span>
      <span v-for="warning in summary.warnings" :key="warning" class="warning">{{ warning }}</span>
      <button v-if="emptyRamp && plan.load.kind === 'stages' && plan.load.stages.length < 32" type="button" data-testid="stress-add-steady" @click="addStage">{{ local('steady') }}</button>
    </div>
    <div v-if="switching" class="inline-actions switch">
      <strong>{{ local('change') }}</strong>
      <button type="button" data-testid="stress-keep-limit" :disabled="invalidCount || invalidDuration" @click="confirmSwitch()">
        {{ plan.termination.maxIterations ? local(newPlan && defaultCount ? 'retainDefault' : 'retain', { n: plan.termination.maxIterations }) : local('apply') }}
      </button>
      <button v-if="plan.termination.maxIterations" type="button" :disabled="invalidDuration" data-testid="stress-release-limit" @click="confirmSwitch(true)">{{ local('release') }}</button>
      <button type="button" data-testid="stress-cancel-switch" @click="cancelSwitch">{{ local('cancel') }}</button>
    </div>
    <div v-show="!compact || expanded" class="load-groups">
      <section v-if="plan.load.kind === 'stages'" class="group">
        <h4 class="group-title">{{ t('stress.workbench.stages') }}</h4>
        <div class="group-body">
          <label class="field"><span class="field-label">{{ t('stress.workbench.executor') }}</span>
            <select :value="plan.load.executor" :disabled="invalidCount" @change="changeExecutor(($event.target as HTMLSelectElement).value as 'vus' | 'arrival')">
              <option value="vus">VU</option><option value="arrival">{{ t('stress.workbench.arrivalRate') }}</option>
            </select>
          </label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.startTarget') }}</span><input v-model.number="plan.load.startTarget" type="number" min="0" :step="plan.load.executor === 'vus' ? 1 : 'any'" /></label>
          <div class="stage-list">
            <div v-for="(stage,index) in plan.load.stages" :key="index" class="stage" data-testid="stress-stage">
              <label class="field"><span class="field-label">{{ t('stress.workbench.stageId') }}</span><input v-model="stage.id" /></label>
              <label class="field"><span class="field-label">{{ t('stress.workbench.stageDuration') }}</span><input v-model.number="stage.durationMs" type="number" min="1" max="604800000" /></label>
              <label class="field"><span class="field-label">{{ t('stress.workbench.stageTarget') }} ({{ plan.load.executor === 'vus' ? 'VU' : t('stress.workbench.arrivalRate') }})</span><input v-model.number="stage.target" type="number" min="0" :step="plan.load.executor === 'vus' ? 1 : 'any'" /></label>
              <button type="button" class="icon-action" :title="t('common.delete')" :aria-label="t('common.delete')" @click="plan.load.stages.splice(index,1)">×</button>
            </div>
          </div>
          <button type="button" class="dashed-button" :disabled="plan.load.stages.length >= 32" data-testid="stress-add-stage" @click="addStage">{{ t('stress.workbench.addStage') }}</button>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stressPresentation.concurrency') }}</h4>
        <div class="group-body">
          <label v-if="!independent" class="field"><span class="field-label">{{ t('stress.workbench.maxVus') }}</span><input v-model.number="plan.maxVus" data-testid="stress-pool" @input="automaticPool = false" type="number" min="1" max="1000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.requestConcurrency') }}</span><input :value="plan.maxRequestConcurrency" type="number" min="1" max="1000" @input="optionalNumber('maxRequestConcurrency',$event)" /></label>
          <label class="field"><span class="field-label">{{ t('stress.maxRps') }}</span><input :value="plan.maxRps" type="number" min="0.001" step="any" @input="optionalNumber('maxRps',$event)" /></label>
          <label class="field"><span class="field-label">{{ t('stress.connectionMode') }}</span><select v-model="plan.connectionMode"><option value="pooled">{{ t('stress.pooled') }}</option><option value="fresh">{{ t('stress.fresh') }}</option></select></label>
          <p v-if="plan.load.kind === 'constant-arrival' || (plan.load.kind === 'stages' && plan.load.executor === 'arrival')" class="hint">{{ t('stress.workbench.arrivalRate') }} ≠ {{ t('stress.workbench.httpRps') }}</p>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stressPresentation.duration') }}</h4>
        <div class="group-body">
          <label v-if="!plan.scenarios?.[0]?.keyFlow" class="field"><span class="field-label">{{ t('stress.workbench.warmup') }}</span><input v-model.number="plan.warmupMs" type="number" min="0" max="3600000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.think') }}</span><input v-model.number="plan.thinkTimeMs" type="number" min="0" max="3600000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.pacing') }}</span><input v-model.number="plan.pacingMs" type="number" min="0" max="3600000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.gracefulStop') }}</span><input v-model.number="plan.gracefulStopMs" type="number" min="0" max="300000" /></label>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stress.criteria') }}</h4>
        <div class="group-body">
          <label v-for="key in (['maxErrorRate','maxAssertionFailureRate','maxP95Ms','minRps'] as const)" :key="key" class="field">
            <span class="field-label">{{ t(`stress.${key}`) }}{{ key.endsWith("Rate") ? " (%)" : "" }}</span>
            <input :data-testid="'stress-' + key" :value="thresholdValue(key)" type="number" min="0" :max="key.endsWith('Rate') ? 100 : undefined" step="any" @input="threshold(key,$event)" />
          </label>
          <p class="hint">{{ local('threshold') }}</p>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">
          <label class="stop-toggle"><input type="checkbox" data-testid="stress-stop-enable" :checked="!!plan.stopPolicy" @change="toggleStop" />{{ t("stressProtection.title") }}</label>
        </h4>
        <div v-if="plan.stopPolicy" class="group-body">
          <div class="stop-fields">
            <label v-for="key in (['windowSeconds','consecutiveWindows','minSamples'] as const)" :key="key" class="field">
              <span class="field-label">{{ t('stressProtection.' + key) }}</span>
              <input v-model.number="plan.stopPolicy[key]" :data-testid="'stress-stop-' + key" type="number" min="1"
                :max="key === 'windowSeconds' ? 300 : key === 'consecutiveWindows' ? 30 : 1000000" />
            </label>
          </div>
          <div class="stop-fields">
            <div v-for="(_,key) in stopRules" :key="key" class="field">
              <label class="stop-toggle field-label">
                <input type="checkbox" :checked="plan.stopPolicy[key] !== undefined" :data-testid="'stress-enable-' + key"
                  :disabled="key === 'maxDropRate' && !arrivalLoad && plan.stopPolicy[key] === undefined" @change="toggleRule(key, $event)" />
                {{ t("stressProtection." + key) }}
              </label>
              <input v-if="plan.stopPolicy[key] !== undefined" :aria-label="t('stressProtection.' + key)"
                :data-testid="'stress-stop-' + key" type="number" :value="stopValue(key)" step="any" min="0"
                :max="key.endsWith('Rate') ? 100 : key === 'maxCpuPercent' ? 10000 : 604800000" @input="updateRule(key, $event)" />
            </div>
          </div>
        </div>
      </section>

      <section v-if="!compact || !referenceValid || (!independent && plan.target.kind === 'workflow')" class="group">
        <h4 class="group-title">{{ t('stressPresentation.targetAndEnvironment') }}</h4>
        <div class="group-body">
          <label v-if="!compact" class="field"><span class="field-label">{{ t('stress.env') }}</span><select :value="plan.environmentId ?? ''" @change="plan.environmentId = ($event.target as HTMLSelectElement).value || undefined"><option value="">{{ t('stress.envNone') }}</option><option v-for="env in envs" :key="env.id" :value="env.id">{{ env.name }}</option></select></label>
          <p v-if="!referenceValid" class="error" role="alert" data-testid="stress-reference-error">{{ t('stress.workbench.missingReference') }}</p>
          <details v-if="!independent && plan.target.kind === 'workflow'" open>
            <summary>{{ t('stress.workbench.targetInputs') }}</summary>
            <div class="input-row input-head"><span>{{ t('stress.workbench.key') }}</span><span>{{ t('stress.workbench.value') }}</span><span></span></div>
            <div v-for="(row,index) in rows.target" :key="index" class="input-row"><input v-model="row.key" :placeholder="t('stress.workbench.key')" @input="syncInputs('target')" /><input v-model="row.value" :placeholder="t('stress.workbench.value')" @input="syncInputs('target')" /><button type="button" class="icon-action" :title="t('common.delete')" :aria-label="t('common.delete')" @click="rows.target!.splice(index,1);syncInputs('target')">×</button></div>
            <button type="button" class="dashed-button" data-testid="stress-add-input" @click="rows.target!.push({key:'',value:'&quot;&quot;'});syncInputs('target')">{{ t('stress.workbench.addInput') }}</button>
            <p v-if="errors.target" class="error" role="alert">{{ t('stress.workbench.invalidInputs') }}</p>
          </details>
        </div>
      </section>

      <details class="lifecycle">
        <summary>{{ t('stress.workbench.lifecycle') }}</summary>
        <section v-for="role in roles" :key="role" tabindex="-1" :data-source="plan.lifecycle?.[role]?.workflowId" :data-usage="role" class="lifecycle-step">
              <label class="field"><span class="field-label">{{ local(role) }}</span><select :disabled="errors[role] || errors[role + '-map']" :value="plan.lifecycle?.[role]?.workflowId ?? ''" @change="lifecycle(role,($event.target as HTMLSelectElement).value)"><option value="">{{ t('stress.workbench.none') }}</option><option v-for="flow in workflows" :key="flow.id" :value="flow.id">{{ flow.name }}</option></select></label>
              <template v-if="plan.lifecycle?.[role]">
                <div class="input-row input-head"><span>{{ t('stress.workbench.key') }}</span><span>{{ t('stress.workbench.value') }}</span><span></span></div>
                <div v-for="(row,index) in rows[role]" :key="index" class="input-row"><input v-model="row.key" :placeholder="t('stress.workbench.key')" @input="syncInputs(role)" /><input v-model="row.value" :placeholder="t('stress.workbench.value')" @input="syncInputs(role)" /><button type="button" class="icon-action" :title="t('common.delete')" :aria-label="t('common.delete')" @click="rows[role]!.splice(index,1);syncInputs(role)">×</button></div>
                <button type="button" class="dashed-button" @click="rows[role]!.push({key:'',value:'&quot;&quot;'});syncInputs(role)">{{ t('stress.workbench.addInput') }}</button>
                <p v-if="errors[role]" class="error" role="alert">{{ t('stress.workbench.invalidInputs') }}</p>
                <template v-if="role === 'setup' || role === 'vuSetup'">
                  <p class="sub-title">{{ t('stress.workbench.outputs') }}</p>
                  <div class="input-row input-head"><span>{{ t('stress.workbench.sourceOutput') }}</span><span>{{ t('stress.workbench.targetInput') }}</span><span></span></div>
                  <div v-for="(row,index) in maps[role]" :key="index" class="input-row"><input v-model="row.source" :placeholder="t('stress.workbench.sourceOutput')" @input="syncMappings(role)" /><input v-model="row.target" :placeholder="t('stress.workbench.targetInput')" @input="syncMappings(role)" /><button type="button" class="icon-action" :title="t('common.delete')" :aria-label="t('common.delete')" @click="maps[role]!.splice(index,1);syncMappings(role)">×</button></div>
                  <button type="button" class="dashed-button" @click="maps[role]!.push({source:'',target:''});syncMappings(role)">{{ t('stress.workbench.addMapping') }}</button>
                  <p v-if="errors[role + '-map']" class="error" role="alert">{{ local('badMap') }}</p>
                </template>
              </template>
        </section>
      </details>

    </div>
  </fieldset>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.load-editor { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.load-groups { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.group { border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--bg); min-width: 0; }
.group-title { margin: 0; padding: 8px 12px; font-size: 11px; font-weight: 600; color: var(--text-muted); border-bottom: 1px solid var(--divider); background: var(--subtle); }
.group-body { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr)); gap: 10px 16px; padding: 12px; }
.group-body > .error, .group-body > .hint, .group-body > details, .group-body > .stage-list, .group-body > .dashed-button, .group-body > .sub-title { grid-column: 1 / -1; }
.field { display: flex; flex-direction: column; align-items: stretch; gap: 4px; min-width: 0; }
.stop-fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:10px;grid-column:1/-1; }
.stop-toggle { display:inline-flex; gap:6px; align-items:center; }
.stop-toggle input[type="checkbox"] { width:14px; height:14px; margin:0; accent-color:var(--accent); }
.field-label { font-size: 11px; color: var(--text-muted); }
.field input, .field select { width: 100%; max-width: 100%; }
.stage-list { display: flex; flex-direction: column; gap: 8px; }
.stage { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 135px), 1fr)); gap: 8px 12px; align-items: end; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm, 6px); background: var(--subtle); }
button.icon-action { width: 26px; height: 26px; flex: none; align-self: end; display: inline-flex; align-items: center; justify-content: center; padding: 0; min-height: 26px; color: var(--text-muted); }
button.icon-action:hover:not(:disabled) { color: var(--fail); border-color: var(--fail-border); background: var(--fail-weak); }
button.dashed-button { width: fit-content; min-height: 28px; border-style: dashed; color: var(--accent); background: transparent; box-shadow: none; }
button.dashed-button:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.hint { margin: 0; font-size: 12px; color: var(--text-muted); }
.sub-title { margin: 4px 0 0; font-size: 11px; color: var(--text-muted); }
.error { margin: 0; color: var(--fail); font-size: 12px; overflow-wrap: anywhere; }
details { border: 0; padding: 0; margin: 0; min-width: 0; }
details > summary { font-size: 12px; font-weight: 600; }
.input-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 26px; gap: 6px; align-items: center; margin: 6px 0; }
.input-head { margin: 6px 0 2px; font-size: 11px; color: var(--text-muted); }
.input-row input { width: 100%; max-width: 100%; min-width: 0; }
details.lifecycle { border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--bg); padding: 10px 12px; }
.lifecycle-step { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm, 6px); background: var(--subtle); }
.lifecycle-step .field { max-width: 320px; }
.basic-load { display: grid; gap: 10px 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }
.inline-actions, .summary { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.summary, .switch { border-radius: var(--radius-sm); padding: 8px 10px; background: var(--subtle); color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.switch { background: var(--warn-weak); }
.warning { color: var(--warn); }
.switch strong { flex-basis: 100%; }
.inline-actions button, .summary button { min-height: 28px; padding: 4px 8px; }
.field input[aria-invalid=true] { border-color: var(--fail); }
</style>
