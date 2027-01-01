<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressTarget } from "@apitern/core";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { copy, independent, modeChange, phased, setLanes, type Lane } from "../execution/scenarioLoad.js";
import StressPhaseSetup from "./StressPhaseSetup.vue";
import StressOverlay from "./StressOverlay.vue";
import StressLoadEditor from "./StressLoadEditor.vue";
import StressScenarioEditor from "./StressScenarioEditor.vue";
import AiDraftPlans from "./ai/AiDraftPlans.vue";
import AiModelPlan from "./ai/AiModelPlan.vue";
import StressDataAllocation from "./StressDataAllocation.vue";
import { stressLoadMessages } from "./stressLoadMessages.js";

const props = defineProps<{
  plan: StressPlan;
  ai?: import("../stores/ai.js").AiStore;
  project?: import("../../../shared/locations.js").ProjectLocator | null;
  targets?: StressChoice[];
  workflows: { id: string; name: string }[];
  envs: { id: string; name: string }[];
  environmentId?: string | null;
  disabled: boolean;
  pane?: string;
  online?: boolean;
  newPlan?: boolean;
  vuLimit?: number;
  planName?: string;
  locationKey?: string;
  dirty?: boolean;
}>();
const expanded = ref(false);
const emit = defineEmits<{ create:[type:'case'|'workflow']; valid: [value: boolean]; "editing-invalid": [value: boolean]; target: [value: StressTarget]; environment: [value: string] }>();
const { t, locale } = useI18n();
const en=computed(()=>locale.value.startsWith("en"));
const settings=computed(()=> props.pane == null ? undefined : props.pane==='settings');
const separate=computed(()=>independent(props.plan));
const modes = ["weighted", "independent", "phased"] as const;
type Mode = typeof modes[number];
const mode=computed<Mode>(()=>phased(props.plan) ? "phased" : separate.value ? "independent" : "weighted");
const switching=ref<Mode>();
const mapped=computed(()=>[props.plan.lifecycle?.setup,props.plan.lifecycle?.vuSetup].some(step=>Object.keys(step?.outputs??{}).length));
function switchMode(next:Mode){
  if(props.disabled || unfinished.value || scenarioInvalid.value || pendingTarget.value)return;
  if(next==="phased" || props.plan.scenarios || props.plan.dataPolicy){switching.value=next;return;}
  applyMode(modeChange(props.plan,props.targets));
}
function confirmMode(){
  if(mode.value==='phased' && switching.value==="independent"){
    const next = copy(props.plan);
    const lanes = next.scenarios as Lane[];
    lanes.forEach(row=>delete row.keyFlow);
    setLanes(next,lanes);
    applyMode(next);
  } else applyMode(modeChange(props.plan,props.targets));
}
const undoModel = ref<{ before: StressPlan; after: string }>();
function adoptModel(updated: StressPlan) {
  if (props.disabled || editingInvalid.value) return;
  const before = copy(props.plan);
  applyMode(updated);
  undoModel.value = { before, after: JSON.stringify(props.plan) };
}
function restoreModel() {
  if (!undoModel.value || props.disabled || editingInvalid.value || JSON.stringify(props.plan) !== undoModel.value.after) return;
  if (undoModel.value.before.maxRps === undefined) delete props.plan.maxRps;
  applyMode(undoModel.value.before);
  undoModel.value = undefined;
}
watch(() => JSON.stringify(props.plan), current => {
  if (undoModel.value && current !== undoModel.value.after) undoModel.value = undefined;
});
watch(() => props.dirty, dirty => { if (dirty === false) undoModel.value = undefined; });
function applyMode(updated:StressPlan) {
  if(props.disabled || editingInvalid.value)return;
  if(!updated.scenarios)delete props.plan.scenarios;
  if(!updated.dataPolicy)delete props.plan.dataPolicy;
  if(!updated.dataAllocation)delete props.plan.dataAllocation;
  Object.assign(props.plan,updated);
  previous.value=undefined;
  switching.value=undefined;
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
// Child editors restore unfinished fields during setup. An earlier false would mark a
// resumed draft clean and allow a concurrent remote revision to replace it.
onMounted(() => {
  watch(editingInvalid, value => emit("editing-invalid", value), { immediate: true });
});
watch(() => editorValid.value && !pendingTarget.value && !scenarioInvalid.value && (mode.value==="phased" || !allocationInvalid.value), value => emit("valid", value), { immediate: true });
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
  switching.value=undefined;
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
        <div class="switcher"><button v-for="(value,i) in modes" :key="value" :aria-pressed="mode===value"
          :data-testid="'stress-mode-'+value" :disabled="disabled||unfinished||editingInvalid||mapped"
          @click="mode!==value && switchMode(value)">{{ (en?['Weighted','Independent','Phased']:['按权重分配','独立负载','分阶段'])[i] }}</button></div>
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
    <StressPhaseSetup v-if="switching==='phased' && targets" :plan="plan" :targets="targets" :disabled="disabled" @close="switching=undefined" @apply="applyMode" />
    <StressOverlay v-else-if="switching" :title="en?'Switch load mode':'切换负载模式'" @close="switching=undefined">
      <p v-if="mode==='phased'">{{en?'This removes phase ordering and key bindings. Targets may run concurrently without a key.':'将移除阶段顺序和 Key 绑定，目标可能同时执行且不再注入 Key。'}}</p>
      <template v-if="mode!=='phased' || switching==='weighted'">{{ separate ? (en?'Use the first load for all targets, remove delays and reset weights.':'将使用首个场景的负载作为共享负载，移除启动延迟，权重重置为 1。') :
        (en?'Only the first scenario keeps the shared load. Others start at 1 VU each. Weights are reset.':'首个场景沿用原负载，其他场景各从 1 VU 开始，原权重将重置。') }}
      </template>
      <p v-if="plan.dataPolicy">{{local('changePolicy')}}</p>
      <template #actions><button data-testid="stress-mode-cancel" @click="switching=undefined">{{local('cancel')}}</button><button class="primary" data-testid="stress-mode-apply" :disabled="disabled" @click="confirmMode">{{local('apply')}}</button></template>
    </StressOverlay>
    <template v-if="ai?.planContext && targets && !settings">
      <AiModelPlan :ai="ai" :project="project" :plan="plan" :targets="targets" :vu-limit="vuLimit"
          :plan-name="planName" :location-key="locationKey" :environment-id="environmentId"
          :environment-name="envs.find(item=>item.id===(plan.environmentId || environmentId))?.name"
        :disabled="disabled || editingInvalid || !!targetMissing || !!pendingTarget || !!environmentMissing" @stress="adoptModel" />
      <button type="button" v-if="undoModel" data-testid="ai-model-plan-undo" :disabled="disabled || editingInvalid" @click="restoreModel">{{ en ? "Undo AI changes" : "撤销 AI 编排" }}</button>
    </template>
    <AiDraftPlans v-if="targets && !settings && mode === 'weighted' && !mapped && !plan.dataPolicy"
      :plan="plan" :targets="targets" :disabled="disabled || editingInvalid || !!targetMissing" @stress="applyMode" />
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
    <div v-show="settings!==false" v-if="mode!=='phased'"><StressDataAllocation :plan="plan" :targets="targets" :disabled="disabled || !!pendingTarget" :prefix="prefix" @invalid="allocationInvalid = $event" /></div>
    <small v-else-if="settings">{{en?'Phased runs use one agent with no warmup or static data allocation.':'分阶段仅支持单机执行，已关闭预热和静态数据分配。'}}</small>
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
.fields{justify-content:space-between;margin:2px 0 6px}.fields label{flex:1 1 185px;max-width:46%;flex-wrap:nowrap}
.mode .switcher button{min-width:82px}
small{color:var(--text-muted);font-size:13px}
.advanced{align-self:start}
select { color: var(--text); background: var(--control-bg); min-width: 0; width: 100%; border-radius: var(--radius-sm); border: 1px solid var(--border); height: 30px; padding: 0 8px; }
p { margin: 0; color: var(--fail); font-size: var(--font-size-sm); }
</style>
