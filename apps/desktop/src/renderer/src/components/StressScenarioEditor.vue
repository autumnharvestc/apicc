<script lang="ts">
type InputRow = { key: string; value: string };
const drafts = new WeakMap<StressTarget, InputRow[]>();
</script>
<script setup lang="ts">
import ActionMenu from "./ActionMenu.vue";
import { computed, reactive, watch, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressTarget, JsonValue } from "@apitern/core";
import { JsonValueSchema } from "@apitern/core/schema";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { actionLabel, color, defaultSchedule, durationLabel, editedLanes, endLabel, independent, loadLabel, phased, phaseLabel, phaseName, setLanes, targetName, type Lane } from "../execution/scenarioLoad.js";
import StressPhaseScope from "./StressPhaseScope.vue";
import StressTimeline from "./StressTimeline.vue";
import StressSceneDrawer from "./StressSceneDrawer.vue";
import { PlusOutlined, QuestionCircleOutlined, EllipsisOutlined } from "@ant-design/icons-vue";
import { stressScenarioMessages } from "./stressScenarioMessages.js";

const props = defineProps<{ plan: StressPlan; targets: StressChoice[]; disabled: boolean; locked?: boolean }>();
const emit = defineEmits<{ invalid: [boolean]; create:[type:"case"|"workflow"] }>();
const { t,locale } = useI18n();
const { t: local } = useI18n({ useScope: "local", messages: stressScenarioMessages });
const rows = computed(() => props.plan.scenarios ?? []);
const en=computed(()=>locale.value.startsWith('en'));
const separate=computed(()=>independent(props.plan));
const phases = computed(()=>phased(props.plan));
const lanes=computed(()=>rows.value as Lane[]);
const edit=ref<{index:number;row:Lane}>();
const menu=ref<number>();
const help=ref(false);
const phaseHelp=ref(false);
const hovering=ref(false);
function dismissHelp(){ phaseHelp.value=hovering.value=false; }
function open(index:number) {
  if(props.disabled)return;
  menu.value=undefined;
  const row=lanes.value[index];
  if(row) edit.value={index,row};
  else if(next.value) {
    const target=next.value.target;
    const added:Lane={name:targetName(target,props.targets).trim().slice(0,80).trim(),target,weight:1,schedule:defaultSchedule(props.plan)};
    const first=rows.value[0]?.keyFlow;
    if(first){
      const last=rows.value.at(-1)!.keyFlow!;
      added.name=phaseName("borrow",en.value,rows.value);
      added.keyFlow={action:"borrow",variable:first.variable,phase:last.phase+(last.action==="consume"?0:1)};
    }
    edit.value={index,row:added};
  }
}
function apply(row:Lane) {
  if(props.disabled || !edit.value)return;
  setLanes(props.plan,editedLanes(lanes.value,edit.value.index,row));
  edit.value=undefined;
}
watch([()=>props.plan, phases],()=>{menu.value=undefined;edit.value=undefined;help.value=false;dismissHelp()});
const used = computed(() => new Set([props.plan.target, ...rows.value.map(s => s.target)].map(stressKey)));
const next = computed(() => props.targets.find(item => !used.value.has(stressKey(item.target))));
const total = computed(() => rows.value.reduce((sum, s) => sum + Number(s.weight), 0));
const mapped = computed(() => [props.plan.lifecycle?.setup, props.plan.lifecycle?.vuSetup].some(s => Object.keys(s?.outputs ?? {}).length));
const missing = computed(() => rows.value.slice(1).some(s => !props.targets.some(c => stressKey(c.target) === stressKey(s.target))));
const invalid = computed(() => used.value.size !== rows.value.length || new Set(rows.value.map(s => s.name)).size !== rows.value.length ||
  rows.value.some(s => !s.name || s.name.trim() !== s.name || !Number.isInteger(s.weight) || s.weight < 1 || s.weight > 100));

watch(() => props.plan.target, target => {
  if (!separate.value && rows.value[0]) rows.value[0].target = target;
}, { deep: true, flush: "sync" });
function add() {
  if (!next.value || props.disabled || mapped.value || rows.value.length >= 16) return;
  if(separate.value)return open(rows.value.length);
  const target = { ...next.value.target };
  delete props.plan.dataPolicy;
  props.plan.scenarios ??= [{ name: local("scenario", { n: 1 }), weight: 1, target: props.plan.target }];
  let n = rows.value.length + 1;
  while (rows.value.some(s => s.name === local("scenario", { n }))) n++;
  props.plan.scenarios.push({ name: local("scenario", { n }), weight: 1, target });
}
// Promoting the next row remounts the primary workflow editor. Preserve unfinished arguments.
const promotionBlocked = computed(() => {
  const next = rows.value[1]?.target;
  return !separate.value && (props.locked || (next?.kind === "workflow" && !values(next)));
});
function canRemove(i: number){
  if(!phases.value)return rows.value.length>1;
  const creating=rows.value[i]!.keyFlow!.action==="publish";
  return rows.value.some((row,j)=>i!==j && (row.keyFlow!.action==="publish")===creating);
}
function remove(i: number) {
  if (props.disabled || !canRemove(i) || (!i && promotionBlocked.value)) return;
  menu.value=undefined;
  if(separate.value) setLanes(props.plan,editedLanes(lanes.value,i));
  else {
    const other = rows.value.filter((_,index)=>index!==i);
    if(other.length === 1) delete props.plan.scenarios;
    else props.plan.scenarios=other;
    props.plan.target=other[0]!.target;
  }
}
function select(index: number, key: string) {
  const choice = props.targets.find(c => stressKey(c.target) === key);
  if (index && choice && !props.disabled && !used.value.has(key)) rows.value[index]!.target = { ...choice.target };
}
function inputs(target: StressTarget) {
  if (!drafts.has(target)) drafts.set(target, reactive(Object.entries(target.kind === "workflow" ? target.inputs ?? {} : {})
    .map(([key, value]) => ({ key, value: JSON.stringify(value) }))));
  return drafts.get(target)!;
}
function values(target: StressTarget) {
  const result = new Map<string, JsonValue>();
  for (const row of inputs(target)) {
    if (!row.key.trim() || result.has(row.key)) return;
    try { result.set(row.key, JsonValueSchema.parse(JSON.parse(row.value))); } catch { return; }
  }
  return Object.fromEntries(result);
}
function sync(target: StressTarget) {
  const parsed = values(target);
  if (target.kind === "workflow" && parsed) target.inputs = parsed;
}
watch(() => !!edit.value || missing.value || (rows.value.length>0 && invalid.value) || (!separate.value && rows.value.slice(1).some(s => s.target.kind === "workflow" && !values(s.target))),
  value => emit("invalid", value), { immediate: true });
</script>
<template>
  <div data-testid="stress-scenarios" class="scene-list" @keydown.esc="help=false; menu=undefined;dismissHelp()">
    <header><strong>{{ en?'Scenarios':'压测场景' }} <span>{{ rows.length || 1 }}</span></strong>
      <div v-if="phases" class="relative" @mouseenter="hovering=true" @mouseleave="hovering=false" @focusout="dismissHelp">
        <button class="icon" :aria-label="en?'How phases work':'分阶段说明'" :aria-expanded="phaseHelp || hovering"
          data-testid="stress-phases-help" @click="phaseHelp ? dismissHelp() : phaseHelp=true"><QuestionCircleOutlined /></button>
        <div class="pop phase-help" v-if="phaseHelp || hovering" role="tooltip">
          {{en?'Select a row to edit its load. Phases run in order. Scenarios in a phase may overlap, but each key is exclusive. Deletion only uses available keys from this run, once each.'
            :'点击场景行调整负载。各阶段依次执行，同阶段可并行，同一个 Key 同时只供一次迭代使用。删除仅针对本次运行中可用的 Key，每个最多一次。'}}
        </div>
      </div>
      <button class="plus" data-testid="stress-scenario-add" :disabled="disabled||locked||!next||mapped||rows.length>=16" @click="add"><PlusOutlined /> {{ local(plan.dataPolicy?'defaultPolicy':'add') }}</button>
      <ActionMenu v-if="next && !disabled && !locked && !mapped && rows.length<16" class="icon"
        test-id="stress-target-actions" :label="en?'Target actions':'目标操作'"
        :items="[{key:'case',testId:'stress-target-case',label:en?'Go to cases':'前往用例'},
                 {key:'workflow',testId:'stress-target-workflow',label:en?'New workflow':'新建工作流'}]"
        @select="emit('create',$event==='case'?'case':'workflow')"><EllipsisOutlined /></ActionMenu>
      <div v-if="!next||mapped||rows.length>=16" class="relative" @focusout="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node) && (help=false)">
        <button class="icon" :aria-expanded="help" data-testid="stress-scenario-help" :aria-label="en?'Why unavailable?':'不可用原因'" @click="help=!help"><QuestionCircleOutlined /></button>
        <div v-if="help" class="pop">
          <template v-if="mapped">{{ local('blocked') }}</template>
          <template v-else-if="rows.length>=16">{{ en?'Maximum 16 scenarios':'每个计划最多 16 个场景' }}</template>
          <template v-else>{{ en?'No other available cases or workflows':'暂无其他可用的用例或工作流' }}
            <div v-if="!disabled"><button @click="help=false;emit('create','case')">{{ en?'Go to cases':'前往用例' }}</button>
            <button data-testid="stress-new-workflow" @click="help=false;emit('create','workflow')">{{ en?'New workflow':'新建工作流' }}</button></div>
          </template>
        </div>
      </div>
    </header>
    <StressPhaseScope v-if="phases" :rows="rows" warnings-only />
    <div v-if="separate" class="scene-table" :class="{phased:phases}">
      <div class="tr th"><span>{{phases?(en?'Phase / scenario':'阶段 / 场景'):local('name')}}</span><span>{{phases?(en?'Target / Key':'目标 / Key 变量'):local('target')}}</span><span>{{en?'Load':'负载'}}</span><span>{{phases?(en?'Phase delay':'阶段内延迟'):(en?'Delay':'延迟启动')}}</span><span>{{lanes.some(l=>l.schedule.termination.maxIterations) ? (en?'End by':'结束条件') : (en?'Duration':'持续时间')}}</span></div>
      <div v-for="(r,i) in lanes" :key="i" tabindex="-1" :data-source="r.target.kind==='workflow'?r.target.workflowId:undefined" :data-usage="i" class="tr entry" @click="open(i)">
        <button class="scene-title" :title="r.name" :disabled="disabled" :data-testid="'scene-edit-'+i">
          <b v-if="r.keyFlow">{{phaseLabel(r.keyFlow,en)}}</b><i v-else class="dot" :style="{background:color(i)}"></i>{{r.keyFlow && r.name===actionLabel(r.keyFlow.action,en) ? '' : r.name}}
        </button>
        <span :title="targetName(r.target,targets)"><small class="kind">{{ r.target.kind==='case'?(en?'Case':'用例'):(en?'Workflow':'工作流') }}</small> {{ targetName(r.target,targets) }}<small v-if="r.keyFlow" class="variable" :title="r.keyFlow.variable">{{ r.keyFlow.variable }}</small></span>
        <span :title="loadLabel(r.schedule.load,en)">{{loadLabel(r.schedule.load,en)}}</span><span>{{durationLabel(r.schedule.delayMs,en)}}</span><span :title="endLabel(r.schedule,en)">{{endLabel(r.schedule,en)}}</span>
        <div class="relative" @click.stop @focusout="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node) && (menu=undefined)">
          <button class="icon" :disabled="disabled" :aria-label="r.name+' '+(en?'actions':'操作')" @click="menu=menu===i?undefined:i"><EllipsisOutlined /></button>
          <div class="pop" v-if="menu===i"><button @click="open(i)">{{en?'Edit':'编辑'}}</button>
            <button class="remove" :disabled="!canRemove(i)" :data-testid="'stress-scenario-remove-'+i" @click="remove(i)">{{local('remove')}}</button></div>
        </div>
      </div>
    </div>
    <template v-else>
      <div class="tr weighted th"><span>{{local('name')}}</span><span>{{local('target')}}</span><span>{{local('weight')}}</span><span>{{local('expected')}}</span></div>
      <fieldset v-for="(s,i) in rows.length?rows:[{name:targetName(plan.target,targets),weight:1,target:plan.target}]" :key="i" class="tr weighted" :data-source="s.target.kind==='workflow'?s.target.workflowId:undefined" tabindex="-1" :data-usage="i" :disabled="disabled">
        <label><i class="dot" :style="{background:color(i)}"></i>
          <input v-if="rows.length" v-model="s.name" :aria-label="local('name')" maxlength="80" :data-testid="'stress-scenario-name-'+i" />
          <span v-else :title="s.name">{{ s.name }}</span></label>
        <slot v-if="!i" name="primary" />
        <select v-else :value="stressKey(s.target)" :disabled="!!inputs(s.target).length" :aria-label="local('target')" :data-testid="'stress-scenario-target-'+i" @change="select(i,($event.target as HTMLSelectElement).value)">
          <option v-for="choice in targets" :key="stressKey(choice.target)" :value="stressKey(choice.target)" :disabled="used.has(stressKey(choice.target)) && stressKey(choice.target)!==stressKey(s.target)">{{ choice.label }}</option>
        </select>
        <input v-if="rows.length" v-model.number="s.weight" type="number" :aria-label="local('weight')" min="1" max="100" :data-testid="'stress-scenario-weight-'+i"/>
        <span v-else>1</span><span>{{ !rows.length?'100%':total&&!invalid?Number((s.weight*100/total).toFixed(2))+'%':'—' }}</span>
        <button v-if="rows.length" :disabled="!i && promotionBlocked" class="remove" :data-testid="'stress-scenario-remove-'+i" @click="remove(i)">{{local('remove')}}</button>
        <details v-if="i&&s.target.kind==='workflow'" :open="!!inputs(s.target).length">
          <summary>{{t('stress.workbench.targetInputs')}}</summary>
          <div class="pair" v-for="(r,j) in inputs(s.target)" :key="j"><input v-model="r.key" :aria-label="t('stress.workbench.key')" @input="sync(s.target)" />
            <input v-model="r.value" :aria-label="t('stress.workbench.value')" @input="sync(s.target)" />
            <button :aria-label="t('common.delete')" @click="inputs(s.target).splice(j,1);sync(s.target)">×</button></div>
          <button @click="inputs(s.target).push({key:'',value:'&quot;&quot;'});sync(s.target)">{{t('stress.workbench.addInput')}}</button>
          <p v-if="!values(s.target)" role="alert">{{t('stress.workbench.invalidInputs')}}</p><p v-if="inputs(s.target).length">{{local('clear')}}</p>
        </details>
      </fieldset>
    </template>
    <p v-if="missing" role="alert">{{t('testAssets.targetMissing')}}</p>
    <p v-if="rows.length && invalid" role="alert">{{local('invalid')}}</p>
    <StressTimeline v-if="separate && !phases" :rows="lanes" />
    <StressSceneDrawer v-if="edit" :row="edit.row" :index="edit.index" :plan="plan" :disabled="disabled" :targets="targets" @apply="apply" @close="edit=undefined" />
  </div>
</template>
<style scoped>
@import "../styles/stress-scenes.css";
.scene-list{min-width:0;font-size:14px}
header,label,.pair{display:flex;align-items:center;gap:8px;min-width:0}
header{margin:4px 0 10px}strong{font-size:16px;font-weight:600}strong span{margin-left:6px;background:var(--subtle);padding:2px 10px;border-radius:12px;font-size:13px}
.plus{margin-left:auto;color:var(--accent);border-color:var(--accent-border)}
.relative{position:relative}.icon{background:transparent;border:none;box-shadow:none;color:var(--text-muted);font-size:16px;padding:0 4px}
.pop{position:absolute;right:0;top:100%;padding:12px;background:var(--bg);border-radius:8px;border:1px solid var(--border);box-shadow:0 6px 16px #14243e1f;z-index:5;white-space:nowrap}
.pop button,.remove{background:none;border:none;box-shadow:none;color:var(--accent);padding:0 6px}.remove,.pop .remove{color:var(--fail);font-size:12px}
.tr{display:grid;align-items:center;grid-template-columns:minmax(0,1.2fr) minmax(0,1.65fr) minmax(0,1.25fr) minmax(80px,.8fr) minmax(98px,.9fr) 26px;gap:8px;min-height:35px;padding:2px 12px;box-sizing:border-box;border-bottom:1px solid var(--divider);margin:0;line-height:1.45}
.scene-table{border:1px solid var(--border);border-radius:7px}.tr:last-child{border-bottom:none}
.tr span,.scene-title{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.entry{cursor:pointer}.entry:hover{background:var(--hover)}
.th{background:color-mix(in srgb,var(--accent-weak) 50%,var(--subtle));border-radius:6px 6px 0 0;color:var(--text);font-weight:550;min-height:30px}
.scene-title{text-align:left;color:var(--text);background:none;box-shadow:none;padding:0;border:none}.scene-title .dot,.kind{margin-right:6px}
.weighted{grid-template-columns:minmax(100px,1fr) minmax(150px,1.5fr) 68px 72px minmax(68px,auto);border:0;padding:4px 8px;min-width:0}
details{grid-column:2/-1}summary{cursor:pointer;color:var(--text-muted);font-size:12px}
.timeline{margin-top:14px}
.entry .pop{z-index:5}
.tr .scene-title{font-weight:500}
.phased .entry{padding-block:9px}
.phased b,.variable{display:block;overflow:hidden;text-overflow:ellipsis}
.phased b{color:var(--accent);font-weight:600;font-size:13px;margin-bottom:3px}
.variable{font-size:13px;color:var(--text-muted);margin-top:3px}
.phased .entry>span:nth-child(5){white-space:normal;overflow-wrap:anywhere}
.pop{background:var(--control-bg)}
.pop.phase-help{left:-48px;right:auto;width:min(280px,48vw);white-space:normal;line-height:1.6;font-size:13px}
@media(max-width:990px){.tr{grid-template-columns:1fr 1fr 1fr 28px}.tr>span:nth-child(4),.tr>span:nth-child(5){grid-row:2;color:var(--text-muted)}.tr>.relative{grid-area:1/4}.weighted{grid-template-columns:1fr 1.2fr 60px 65px}.weighted .remove{grid-column:1}}
</style>
