<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressTarget } from "@apicc/core";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { independent, modeChange } from "../execution/scenarioLoad.js";
import StressOverlay from "./StressOverlay.vue";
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
  pane?: string;
  online?: boolean;
  newPlan?: boolean;
  vuLimit?: number;
}>();
const expanded = ref(false);
const emit = defineEmits<{ create:[type:'case'|'workflow']; valid: [value: boolean]; "editing-invalid": [value: boolean]; target: [value: StressTarget]; environment: [value: string] }>();
const { t, locale } = useI18n();
const en=computed(()=>locale.value.startsWith("en"));
const settings=computed(()=> props.pane == null ? undefined : props.pane==='settings');
const separate=computed(()=>independent(props.plan));
const switching=ref(false);
const mapped=computed(()=>[props.plan.lifecycle?.setup,props.plan.lifecycle?.vuSetup].some(step=>Object.keys(step?.outputs??{}).length));
function switchMode(confirmed=false){
  if(props.disabled || unfinished.value || scenarioInvalid.value || pendingTarget.value)return;
  if(!confirmed && (props.plan.scenarios || props.plan.dataPolicy)){switching.value=true;return;}
  const updated=modeChange(props.plan,props.targets);
  if(!updated.scenarios)delete props.plan.scenarios;
  if(!updated.dataPolicy)delete props.plan.dataPolicy;
  Object.assign(props.plan,updated);
  previous.value=undefined;
  switching.value=false;
}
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
  switching.value=false;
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
  <section class="config">
    <div v-show="!settings" class="fields">
      <div v-if="targets" class="mode">{{ en?'Load mode':'负载模式' }}
        <div class="switcher"><button v-for="value in [false,true]" :key="String(value)" :aria-pressed="separate===value"
          :data-testid="value?'stress-mode-independent':'stress-mode-weighted'" :disabled="disabled||unfinished||editingInvalid||mapped"
          @click="separate!==value && switchMode()">{{ value?(en?'Independent':'独立负载'):(en?'Weighted':'按权重分配') }}</button></div>
      </div>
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
    <StressOverlay v-if="switching" :title="en?'Switch load mode':'切换负载模式'" @close="switching=false">
      {{ separate ? (en?'Use the first load for all targets, remove delays and reset weights.':'将使用首个场景的负载作为共享负载，移除启动延迟，权重重置为 1。') :
        (en?'Only the first scenario keeps the shared load. Others start at 1 VU each. Weights are reset.':'首个场景沿用原负载，其他场景各从 1 VU 开始，原权重将重置。') }}
      <p v-if="plan.dataPolicy">{{local('changePolicy')}}</p>
      <template #actions><button @click="switching=false">{{local('cancel')}}</button><button class="primary" @click="switchMode(true)">{{local('apply')}}</button></template>
    </StressOverlay>
    <StressScenarioEditor v-if="targets" v-show="!settings" :plan="plan" :targets="targets" :disabled="disabled || !!pendingTarget" :locked="unfinished"
      @create="emit('create',$event)" @invalid="scenarioInvalid = $event">
      <template #primary>
        <select :aria-label="t('onlineStressDraft.target')" :value="pendingTarget ? pendingKey : stressKey(plan.target)" :disabled="disabled || editingInvalid" :data-testid="prefix + 'target'" @change="selectTarget(($event.target as HTMLSelectElement).value)">
          <option v-for="item in targets" :key="stressKey(item.target)" :value="stressKey(item.target)" :title="item.label"
            :disabled="plan.scenarios?.slice(1).some(s => stressKey(s.target) === stressKey(item.target))">{{ item.label }}</option>
          <option v-if="targetMissing" disabled :value="stressKey(plan.target)">{{ t("testAssets.targetMissing") }}</option>
        </select>

      </template>
    </StressScenarioEditor>
    <button v-if="settings==null" class="advanced" type="button" :aria-expanded="expanded" :data-testid="prefix + 'advanced'" @click="expanded = !expanded">{{ t("testAssets.loadSettings") }} {{ expanded ? "▴" : "▾" }}</button>
    <div v-show="settings!==false"><StressDataAllocation :plan="plan" :targets="targets" :disabled="disabled || !!pendingTarget" :prefix="prefix" @invalid="allocationInvalid = $event" /></div>
    <p v-if="environmentMissing || (!plan.environmentId && environmentId && !envs.some(env => env.id === environmentId))" role="alert">{{ t("environmentShortcut.unavailable") }}</p>
    <StressLoadEditor :key="String(separate)" compact :settings="!!settings" :expanded="settings ?? expanded" :plan="plan" :new-plan="newPlan" :vu-limit="vuLimit" :disabled="disabled || !!pendingTarget"
      :workflows="workflows" :envs="envs" @valid="editorValid = $event" @editing-invalid="unfinished = $event" />
  </section>
</template>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
@import "../styles/stress-scenes.css";
.config { display: flex; flex-direction: column; gap: 8px; }
header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.target-change { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; background: var(--warn-weak); border-radius: var(--radius-sm); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.undo { align-self: start; }
.fields,.mode,.fields label{display:flex;align-items:center;gap:12px;min-width:0;color:var(--text-muted);white-space:nowrap;font-size:14px;flex-wrap:wrap}
.fields{justify-content:space-between;margin:2px 0 6px}.fields label{flex:0 1 46%;flex-wrap:nowrap}
.mode .switcher button{min-width:102px}
.advanced{align-self:start}
select { color: var(--text); background: var(--control-bg); min-width: 0; width: 100%; border-radius: var(--radius-sm); border: 1px solid var(--border); height: 30px; padding: 0 8px; }
p { margin: 0; color: var(--fail); font-size: var(--font-size-sm); }
</style>
