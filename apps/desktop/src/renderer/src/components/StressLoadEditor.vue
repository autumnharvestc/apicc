<script setup lang="ts">
import { computed, reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import { JsonValueSchema, StressPlanSchema } from "@apicc/core/schema";
import type { JsonValue, StressLifecycleRole, StressPlan } from "@apicc/core";

/**
 * 负载配置编辑器（front-rebuild 表现层重做）：按「阶段 / 并发 / 持续时间 / 断言」分组，
 * 标签在上、控件在下，错误紧贴所属字段；只读（disabled）时控件回到 --subtle 底色。
 * 业务契约不变：仍是同一份 StressPlan，校验与 valid 事件口径保持原样。
 */
const props = defineProps<{ plan: StressPlan; disabled: boolean; compact?: boolean; expanded?: boolean; workflows: Array<{ id: string; name: string }>; envs: Array<{ id: string; name: string }> }>();
const emit = defineEmits<{ valid: [valid: boolean] }>();
const { t } = useI18n();
const roles: StressLifecycleRole[] = ["setup", "vuSetup", "vuTeardown", "teardown"];
type InputRow = { key: string; value: string };
type Mapping = { source: string; target: string };
const rows = reactive<Record<string, InputRow[]>>({});
const maps = reactive<Record<string, Mapping[]>>({});
const errors = reactive<Record<string, boolean>>({});
const toRows = (values: Record<string, JsonValue> | undefined) => Object.entries(values ?? {}).map(([key, value]) => ({ key, value: JSON.stringify(value) }));
watch(() => props.plan, (plan) => {
  for (const key of Object.keys(errors)) delete errors[key];
  rows.target = toRows(plan.target.kind === "workflow" ? plan.target.inputs : undefined);
  for (const role of roles) { rows[role] = toRows(plan.lifecycle?.[role]?.inputs); const step = plan.lifecycle?.[role]; maps[role] = Object.entries(step && 'outputs' in step ? step.outputs ?? {} : {}).map(([source, target]) => ({ source, target })); }
}, { immediate: true });
const referenceValid = computed(() => (props.plan.target.kind !== 'workflow' || props.workflows.some(w => props.plan.target.kind === 'workflow' && w.id === props.plan.target.workflowId)) && roles.every(role => !props.plan.lifecycle?.[role] || props.workflows.some(w => w.id === props.plan.lifecycle?.[role]?.workflowId)) && (!props.plan.environmentId || props.envs.some(e => e.id === props.plan.environmentId)));
watch(() => props.plan.target, target => {
  rows.target = toRows(target.kind === "workflow" ? target.inputs : undefined);
  delete errors.target;
});
const validation = computed(() => StressPlanSchema.safeParse(props.plan));
const valid = computed(() => validation.value.success && referenceValid.value && !Object.values(errors).some(Boolean));
watch(valid, value => emit('valid', value), { immediate: true });

// —— 校验信息按字段分组，紧贴所属控件展示 ——
const KNOWN_PREFIXES = ["load", "maxVus", "maxRequestConcurrency", "maxRps", "termination", "warmupMs", "thinkTimeMs", "pacingMs", "gracefulStopMs", "thresholds", "target", "environmentId", "connectionMode", "lifecycle"];
const schemaIssues = computed(() => validation.value.success ? [] : validation.value.error.issues.map(issue => ({ path: issue.path.map(String), message: issue.message })));
const groupIssues = (prefixes: string[]) => schemaIssues.value.filter(issue => prefixes.includes(issue.path[0] ?? ""));
const otherIssues = computed(() => schemaIssues.value.filter(issue => !KNOWN_PREFIXES.includes(issue.path[0] ?? "")));

function loadKind(kind: string) {
  if (props.disabled) return;
  props.plan.load = kind === 'constant-arrival' ? { kind: 'constant-arrival', rate: 1 } : kind === 'stages' ? { kind: 'stages', executor: 'vus', startTarget: 1, stages: [{ id: 'stage-1', durationMs: 10000, target: 1 }] } : { kind: 'constant-vus', vus: 1 };
  if (kind === 'stages') delete props.plan.termination.durationMs;
  else if (kind === 'constant-arrival') props.plan.termination.durationMs ??= 10000;
  else if (!props.plan.termination.durationMs && !props.plan.termination.maxIterations) props.plan.termination.maxIterations = 10;
}
function optionalNumber(key: 'maxRps' | 'maxRequestConcurrency', event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (!value) delete props.plan[key]; else props.plan[key] = Number(value);
}
function termination(key: 'durationMs' | 'maxIterations', event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (!value) delete props.plan.termination[key]; else props.plan.termination[key] = Number(value);
}
function durationSeconds(event: Event) {
  const text = (event.target as HTMLInputElement).value;
  if (!text) delete props.plan.termination.durationMs;
  else props.plan.termination.durationMs = Math.round(Number(text) * 1000);
}
function lifecycle(role: StressLifecycleRole, id: string) {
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
  const values: Record<string, string> = {}; const names = new Set<string>();
  for (const row of maps[role] ?? []) {
    if (!row.source.trim() || !row.target.trim() || names.has(row.source)) { errors[`${role}-map`] = true; return; }
    names.add(row.source); Object.defineProperty(values, row.source, { value: row.target, enumerable: true });
  }
  const step = props.plan.lifecycle?.[role]; if (step) step.outputs = values;
  errors[`${role}-map`] = false;
}
function addStage() {
  if (props.plan.load.kind !== 'stages' || props.plan.load.stages.length >= 32) return;
  let index = props.plan.load.stages.length + 1; while (props.plan.load.stages.some(s => s.id === `stage-${index}`)) index++;
  props.plan.load.stages.push({ id: `stage-${index}`, durationMs: 10000, target: 1 });
}
function threshold(key: keyof NonNullable<StressPlan['thresholds']>, event: Event) {
  props.plan.thresholds ??= {}; const value = (event.target as HTMLInputElement).value;
  if (!value) delete props.plan.thresholds[key]; else props.plan.thresholds[key] = Number(value);
}
</script>

<template>
  <fieldset class="load-editor" :disabled="disabled" data-testid="stress-load-editor">
    <div v-if="compact && plan.load.kind === 'constant-vus'" class="basic-load">
      <label class="field"><span class="field-label">{{ t('testAssets.virtualUsers') }}</span><input v-model.number="plan.load.vus" type="number" min="1" max="1000" /></label>
      <label v-if="plan.termination.durationMs !== undefined || !plan.termination.maxIterations" class="field"><span class="field-label">{{ t('testAssets.durationSeconds') }}</span><input :value="plan.termination.durationMs === undefined ? '' : plan.termination.durationMs / 1000" type="number" min="0.001" max="604800" step="0.001" @input="durationSeconds" /></label>
      <label v-else class="field"><span class="field-label">{{ t('stress.workbench.maxIterations') }}</span><input :value="plan.termination.maxIterations" type="number" min="1" @input="termination('maxIterations',$event)" /></label>
    </div>
    <div v-show="!compact || expanded" class="load-groups">
      <section class="group">
        <h4 class="group-title">{{ t('stress.workbench.stages') }}</h4>
        <div class="group-body">
          <label class="field">
            <span class="field-label">{{ t('stress.workbench.load') }}</span>
            <select :value="plan.load.kind" data-testid="stress-load-kind" @change="loadKind(($event.target as HTMLSelectElement).value)">
              <option value="constant-vus">{{ t('stress.workbench.constantVus') }}</option>
              <option value="constant-arrival">{{ t('stress.workbench.constantArrival') }}</option>
              <option value="stages">{{ t('stress.workbench.stages') }}</option>
            </select>
          </label>
          <template v-if="plan.load.kind === 'stages'">
            <label class="field"><span class="field-label">{{ t('stress.workbench.executor') }}</span><select v-model="plan.load.executor"><option value="vus">VU</option><option value="arrival">{{ t('stress.workbench.arrivalRate') }}</option></select></label>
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
          </template>
          <p v-for="(issue,index) in groupIssues(['load'])" :key="'load-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stressPresentation.concurrency') }}</h4>
        <div class="group-body">
          <label class="field"><span class="field-label">{{ t('stress.workbench.maxVus') }}</span><input v-model.number="plan.maxVus" type="number" min="1" max="1000" /></label>
          <label v-if="plan.load.kind === 'constant-vus' && !compact" class="field"><span class="field-label">{{ t('stress.workbench.constantVus') }}</span><input v-model.number="plan.load.vus" type="number" min="1" max="1000" /></label>
          <label v-else-if="plan.load.kind === 'constant-arrival'" class="field"><span class="field-label">{{ t('stress.workbench.arrivalRate') }}</span><input v-model.number="plan.load.rate" data-testid="stress-arrival-rate" type="number" min="0.001" step="any" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.requestConcurrency') }}</span><input :value="plan.maxRequestConcurrency" type="number" min="1" max="1000" @input="optionalNumber('maxRequestConcurrency',$event)" /></label>
          <label class="field"><span class="field-label">{{ t('stress.maxRps') }}</span><input :value="plan.maxRps" type="number" min="0.001" step="any" @input="optionalNumber('maxRps',$event)" /></label>
          <label class="field"><span class="field-label">{{ t('stress.connectionMode') }}</span><select v-model="plan.connectionMode"><option value="pooled">{{ t('stress.pooled') }}</option><option value="fresh">{{ t('stress.fresh') }}</option></select></label>
          <p class="hint">{{ t('stress.workbench.arrivalRate') }} ≠ {{ t('stress.workbench.httpRps') }}</p>
          <p v-for="(issue,index) in groupIssues(['maxVus','maxRequestConcurrency','maxRps','connectionMode'])" :key="'conc-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stressPresentation.duration') }}</h4>
        <div class="group-body">
          <label v-if="plan.load.kind !== 'stages' && !(compact && plan.load.kind === 'constant-vus' && (plan.termination.durationMs !== undefined || !plan.termination.maxIterations))" class="field"><span class="field-label">{{ t('stress.workbench.duration') }}</span><input :value="plan.termination.durationMs" type="number" min="1" max="604800000" @input="termination('durationMs',$event)" /></label>
          <label v-if="!(compact && plan.load.kind === 'constant-vus' && plan.termination.durationMs === undefined && plan.termination.maxIterations)" class="field"><span class="field-label">{{ t('stress.workbench.maxIterations') }}</span><input :value="plan.termination.maxIterations" type="number" min="1" max="9007199254740991" @input="termination('maxIterations',$event)" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.warmup') }}</span><input v-model.number="plan.warmupMs" type="number" min="0" max="3600000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.think') }}</span><input v-model.number="plan.thinkTimeMs" type="number" min="0" max="3600000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.pacing') }}</span><input v-model.number="plan.pacingMs" type="number" min="0" max="3600000" /></label>
          <label class="field"><span class="field-label">{{ t('stress.workbench.gracefulStop') }}</span><input v-model.number="plan.gracefulStopMs" type="number" min="0" max="300000" /></label>
          <p v-for="(issue,index) in groupIssues(['termination','warmupMs','thinkTimeMs','pacingMs','gracefulStopMs'])" :key="'dur-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stress.criteria') }}</h4>
        <div class="group-body">
          <label v-for="key in (['maxErrorRate','maxAssertionFailureRate','maxP95Ms','minRps'] as const)" :key="key" class="field">
            <span class="field-label">{{ t(`stress.${key}`) }}</span>
            <input :value="plan.thresholds?.[key]" type="number" min="0" :max="key.endsWith('Rate') ? 1 : undefined" step="any" @input="threshold(key,$event)" />
          </label>
          <p v-for="(issue,index) in groupIssues(['thresholds'])" :key="'thr-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
        </div>
      </section>

      <section class="group">
        <h4 class="group-title">{{ t('stressPresentation.targetAndEnvironment') }}</h4>
        <div class="group-body">
          <label v-if="!compact" class="field"><span class="field-label">{{ t('stress.env') }}</span><select :value="plan.environmentId ?? ''" @change="plan.environmentId = ($event.target as HTMLSelectElement).value || undefined"><option value="">{{ t('stress.envNone') }}</option><option v-for="env in envs" :key="env.id" :value="env.id">{{ env.name }}</option></select></label>
          <p v-if="!referenceValid" class="error" role="alert" data-testid="stress-reference-error">{{ t('stress.workbench.missingReference') }}</p>
          <p v-for="(issue,index) in groupIssues(['target','environmentId'])" :key="'tgt-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
          <details v-if="plan.target.kind === 'workflow'" open>
            <summary>{{ t('stress.workbench.targetInputs') }}</summary>
            <div class="input-row input-head"><span>{{ t('stress.workbench.key') }}</span><span>{{ t('stress.workbench.value') }}</span><span></span></div>
            <div v-for="(row,index) in rows.target" :key="index" class="input-row"><input v-model="row.key" :placeholder="t('stress.workbench.key')" @input="syncInputs('target')" /><input v-model="row.value" :placeholder="t('stress.workbench.value')" @input="syncInputs('target')" /><button type="button" class="icon-action" :title="t('common.delete')" :aria-label="t('common.delete')" @click="rows.target!.splice(index,1);syncInputs('target')">×</button></div>
            <button type="button" class="dashed-button" @click="rows.target!.push({key:'',value:'&quot;&quot;'});syncInputs('target')">{{ t('stress.workbench.addInput') }}</button>
            <p v-if="errors.target" class="error" role="alert">{{ t('stress.workbench.invalidInputs') }}</p>
          </details>
        </div>
      </section>

      <details class="lifecycle">
        <summary>{{ t('stress.workbench.lifecycle') }}</summary>
        <section v-for="role in roles" :key="role" class="lifecycle-step">
              <label class="field"><span class="field-label">{{ role }}</span><select :value="plan.lifecycle?.[role]?.workflowId ?? ''" @change="lifecycle(role,($event.target as HTMLSelectElement).value)"><option value="">{{ t('stress.workbench.none') }}</option><option v-for="flow in workflows" :key="flow.id" :value="flow.id">{{ flow.name }}</option></select></label>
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
                  <p v-if="errors[role + '-map']" class="error" role="alert">{{ t('stress.workbench.invalidInputs') }}</p>
                </template>
              </template>
        </section>
        <p v-for="(issue,index) in groupIssues(['lifecycle'])" :key="'life-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
      </details>

      <p v-for="(issue,index) in otherIssues" :key="'other-' + index" class="error" role="alert">{{ issue.path.join('.') }}: {{ issue.message }}</p>
    </div>
  </fieldset>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.load-editor { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.load-groups { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.group { border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--bg); min-width: 0; }
.group-title { margin: 0; padding: 8px 12px; font-size: 11px; font-weight: 600; color: var(--text-muted); border-bottom: 1px solid var(--divider); background: var(--subtle); }
.group-body { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 16px; padding: 12px; }
.group-body > .error, .group-body > .hint, .group-body > details, .group-body > .stage-list, .group-body > .dashed-button, .group-body > .sub-title { grid-column: 1 / -1; }
.field { display: flex; flex-direction: column; align-items: stretch; gap: 4px; min-width: 0; }
.field-label { font-size: 11px; color: var(--text-muted); }
.field input, .field select { width: 100%; max-width: 100%; }
.stage-list { display: flex; flex-direction: column; gap: 8px; }
.stage { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)) 28px; gap: 8px 12px; align-items: end; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm, 6px); background: var(--subtle); }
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
.basic-load { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.basic-load .field { max-width: 260px; }
</style>
