<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressTarget } from "@apicc/core";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import StressLoadEditor from "./StressLoadEditor.vue";
import StressScenarioEditor from "./StressScenarioEditor.vue";
import StressDataAllocation from "./StressDataAllocation.vue";
import { stressLoadMessages } from "./stressLoadMessages.js";

const props = defineProps<{
  plan: StressPlan;
  targets?: StressChoice[];
  workflows: { id: string; name: string }[];
  envs: { id: string; name: string }[];
  environmentId?: string | null;
  disabled: boolean;
  online?: boolean;
  newPlan?: boolean;
  vuLimit?: number;
}>();
const expanded = ref(false);
const emit = defineEmits<{ valid: [value: boolean]; "editing-invalid": [value: boolean]; target: [value: StressTarget]; environment: [value: string] }>();
const { t } = useI18n();
const { t: local } = useI18n({ useScope: "local", messages: stressLoadMessages });
const prefix = computed(() => props.online ? "online-stress-" : "stress-plan-");
const targetMissing = computed(() => props.targets && !props.targets.some(item => stressKey(item.target) === stressKey(props.plan.target)));
const environmentMissing = computed(() => !!props.plan.environmentId && !props.envs.some(item => item.id === props.plan.environmentId));
const inherited = computed(() => props.envs.find(item => item.id === props.environmentId)?.name
  ?? t(props.environmentId ? "environmentShortcut.unavailable" : "onlineExecution.baseEnvironment"));
const pendingKey = ref("");
const pendingTarget = computed(() => props.targets?.find(item => stressKey(item.target) === pendingKey.value));
const inputNames = computed(() => props.plan.target.kind === "workflow" ? Object.keys(props.plan.target.inputs ?? {}) : []);
const previous = ref<{ target: StressTarget; replacement: StressTarget }>();
const editorValid = ref(false);
const unfinished = ref(false);
const scenarioInvalid = ref(false);
const allocationInvalid = ref(false);
const editingInvalid = computed(() => unfinished.value || !!pendingTarget.value || scenarioInvalid.value);
watch(editingInvalid, value => emit("editing-invalid", value), { immediate: true });
watch(() => editorValid.value && !pendingTarget.value && !scenarioInvalid.value && !allocationInvalid.value, value => emit("valid", value), { immediate: true });
function selectTarget(key: string) {
  const choice = props.targets?.find(item => stressKey(item.target) === key);
  if (!choice || props.disabled || unfinished.value) return;
  if (inputNames.value.length || (props.plan.dataPolicy && props.plan.target.kind !== choice.target.kind)) {
    pendingKey.value = key;
    return;
  }
  previous.value = undefined;
  emit("target", { ...choice.target });
}
function applyTarget() {
  if (props.disabled || unfinished.value || !pendingTarget.value) return;
  const replacement = { ...pendingTarget.value.target };
  previous.value = { target: props.plan.target, replacement };
  pendingKey.value = "";
  emit("target", replacement);
}
function undoTarget() {
  if (props.disabled || editingInvalid.value || !previous.value) return;
  emit("target", previous.value.target);
  previous.value = undefined;
}
watch(() => props.plan, plan => {
  expanded.value = plan.load.kind === "stages";
  pendingKey.value = "";
  previous.value = undefined;
}, { immediate: true });
watch(() => props.plan.target, target => {
  pendingKey.value = "";
  if (previous.value && stressKey(target) !== stressKey(previous.value.replacement)) previous.value = undefined;
}, { deep: true });
watch(() => props.plan.load.kind, kind => { if (kind === "stages") expanded.value = true; });
</script>
<template>
  <section class="form-card config">
    <header>
      <h3>{{ t("testAssets.planConfig") }}</h3>
      <button type="button" :aria-expanded="expanded" :data-testid="prefix + 'advanced'" @click="expanded = !expanded">
        {{ t("testAssets.loadSettings") }} {{ expanded ? "▴" : "▾" }}
      </button>
    </header>
    <div class="fields">
      <label v-if="targets">{{ t("onlineStressDraft.target") }}
        <select :value="pendingTarget ? pendingKey : stressKey(plan.target)" :disabled="disabled || editingInvalid" :data-testid="prefix + 'target'" @change="selectTarget(($event.target as HTMLSelectElement).value)">
          <option v-for="item in targets" :key="stressKey(item.target)" :value="stressKey(item.target)" :title="item.label"
            :disabled="plan.scenarios?.slice(1).some(s => stressKey(s.target) === stressKey(item.target))">{{ item.label }}</option>
          <option v-if="targetMissing" disabled :value="stressKey(plan.target)">{{ t("testAssets.targetMissing") }}</option>
        </select>
      </label>
      <label>{{ t("projectWorkbench.planEnvironment") }}
        <select :value="plan.environmentId ?? ''" :disabled="disabled" :data-testid="prefix + 'environment'" @change="emit('environment', ($event.target as HTMLSelectElement).value)">
          <option value="">{{ t("testAssets.followEnvironment", { name: inherited }) }}</option>
          <option v-if="environmentMissing" disabled :value="plan.environmentId">{{ t("environmentShortcut.unavailable") }}</option>
          <option v-for="env in envs" :key="env.id" :value="env.id">{{ env.name }}</option>
        </select>
      </label>
    </div>
    <div v-if="pendingTarget" class="target-change">
      <strong>{{ local('changeTarget', { name: pendingTarget.label }) }}</strong>
      <span v-if="inputNames.length">{{ local('removeInputs', { names: inputNames.join(', ') }) }}</span>
      <span v-if="plan.dataPolicy && pendingTarget.target.kind !== plan.target.kind">{{ local('changePolicy') }}</span>
      <button type="button" data-testid="stress-target-apply" :disabled="disabled" @click="applyTarget">{{ local('apply') }}</button>
      <button type="button" data-testid="stress-target-cancel" @click="pendingKey = ''">{{ local('cancel') }}</button>
    </div>
    <button v-else-if="previous && !inputNames.length" class="undo" type="button" data-testid="stress-target-undo" :disabled="disabled || editingInvalid" @click="undoTarget">{{ local('undo') }}</button>
    <p v-if="targetMissing" role="alert">{{ t("testAssets.targetMissing") }}</p>
    <StressScenarioEditor v-if="targets" :plan="plan" :targets="targets" :disabled="disabled || !!pendingTarget" @invalid="scenarioInvalid = $event" />
    <StressDataAllocation :plan="plan" :targets="targets" :disabled="disabled || !!pendingTarget" :prefix="prefix" @invalid="allocationInvalid = $event" />
    <p v-if="environmentMissing || (!plan.environmentId && environmentId && !envs.some(env => env.id === environmentId))" role="alert">{{ t("environmentShortcut.unavailable") }}</p>
    <StressLoadEditor compact :expanded="expanded" :plan="plan" :new-plan="newPlan" :vu-limit="vuLimit" :disabled="disabled || !!pendingTarget"
      :workflows="workflows" :envs="envs" @valid="editorValid = $event" @editing-invalid="unfinished = $event" />
  </section>
</template>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.config { display: flex; flex-direction: column; gap: 10px; }
header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.target-change { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; background: var(--warn-weak); border-radius: var(--radius-sm); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.undo { align-self: start; }
h3 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; }
button { color: var(--accent); border: none; background: transparent; box-shadow: none; cursor: pointer; }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 10px 16px; }
.fields label { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
select { color: var(--text); background: var(--control-bg); min-width: 0; width: 100%; border-radius: var(--radius-sm); border: 1px solid var(--border); height: 30px; padding: 0 8px; }
p { margin: 0; color: var(--fail); font-size: var(--font-size-sm); }
</style>
