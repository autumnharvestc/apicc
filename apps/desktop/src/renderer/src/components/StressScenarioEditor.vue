<script lang="ts">
type InputRow = { key: string; value: string };
const drafts = new WeakMap<StressTarget, InputRow[]>();
</script>
<script setup lang="ts">
import { computed, reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressTarget, JsonValue } from "@apicc/core";
import { JsonValueSchema } from "@apicc/core/schema";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { stressScenarioMessages } from "./stressScenarioMessages.js";

const props = defineProps<{ plan: StressPlan; targets: StressChoice[]; disabled: boolean }>();
const emit = defineEmits<{ invalid: [boolean] }>();
const { t } = useI18n();
const { t: local } = useI18n({ useScope: "local", messages: stressScenarioMessages });
const rows = computed(() => props.plan.scenarios ?? []);
const used = computed(() => new Set([props.plan.target, ...rows.value.map(s => s.target)].map(stressKey)));
const next = computed(() => props.targets.find(item => !used.value.has(stressKey(item.target))));
const total = computed(() => rows.value.reduce((sum, s) => sum + Number(s.weight), 0));
const mapped = computed(() => [props.plan.lifecycle?.setup, props.plan.lifecycle?.vuSetup].some(s => Object.keys(s?.outputs ?? {}).length));
const missing = computed(() => rows.value.slice(1).some(s => !props.targets.some(c => stressKey(c.target) === stressKey(s.target))));
const invalid = computed(() => used.value.size !== rows.value.length || new Set(rows.value.map(s => s.name)).size !== rows.value.length ||
  rows.value.some(s => !s.name || s.name.trim() !== s.name || !Number.isInteger(s.weight) || s.weight < 1 || s.weight > 100));

watch(() => props.plan.target, target => {
  if (rows.value[0]) rows.value[0].target = target;
}, { deep: true, flush: "sync" });
function add() {
  if (!next.value || props.disabled || mapped.value || rows.value.length >= 16) return;
  const target = { ...next.value.target };
  delete props.plan.dataPolicy;
  props.plan.scenarios ??= [{ name: local("scenario", { n: 1 }), weight: 1, target: props.plan.target }];
  let n = rows.value.length + 1;
  while (rows.value.some(s => s.name === local("scenario", { n }))) n++;
  props.plan.scenarios.push({ name: local("scenario", { n }), weight: 1, target });
}
function remove(i: number) {
  if (props.disabled || !i) return;
  if (rows.value.length === 2) delete props.plan.scenarios;
  else rows.value.splice(i, 1);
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
watch(() => missing.value || rows.value.slice(1).some(s => s.target.kind === "workflow" && !values(s.target)),
  value => emit("invalid", value), { immediate: true });
</script>
<template>
  <fieldset v-if="rows.length || next" :disabled="disabled" data-testid="stress-scenarios">
    <div v-if="rows.length" class="hint">{{ local("hint") }}</div>
    <div v-for="(s, i) in rows" :key="i" class="scenario">
      <label>{{ local("name") }}<input v-model="s.name" maxlength="80" :data-testid="'stress-scenario-name-' + i" /></label>
      <label>{{ local("weight") }}<input v-model.number="s.weight" type="number" min="1" max="100" :data-testid="'stress-scenario-weight-' + i" /></label>
      <span v-if="total && !invalid">{{ Number((s.weight * 100 / total).toFixed(2)) }}%</span>
      <button v-if="i" type="button" :data-testid="'stress-scenario-remove-' + i" @click="remove(i)">{{ local("remove") }}</button>
      <span v-else>{{ local("primary") }}</span>
      <label v-if="i" class="wide">{{ local("target") }}
        <select :value="stressKey(s.target)" :disabled="!!inputs(s.target).length" :data-testid="'stress-scenario-target-' + i"
          @change="select(i, ($event.target as HTMLSelectElement).value)">
          <option v-for="choice in targets" :key="stressKey(choice.target)" :value="stressKey(choice.target)"
            :disabled="used.has(stressKey(choice.target)) && stressKey(choice.target) !== stressKey(s.target)">{{ choice.label }}</option>
        </select>
      </label>
      <details v-if="i && s.target.kind === 'workflow'" class="wide" :open="!!inputs(s.target).length">
        <summary>{{ t("stress.workbench.targetInputs") }}</summary>
        <div v-for="(row, j) in inputs(s.target)" :key="j" class="input-row">
          <input v-model="row.key" :aria-label="t('stress.workbench.key')" :placeholder="t('stress.workbench.key')" @input="sync(s.target)" />
          <input v-model="row.value" :aria-label="t('stress.workbench.value')" :placeholder="t('stress.workbench.value')" @input="sync(s.target)" />
          <button type="button" :aria-label="t('common.delete')" @click="inputs(s.target).splice(j, 1); sync(s.target)">×</button>
        </div>
        <button type="button" @click="inputs(s.target).push({key: '', value: '&quot;&quot;'}); sync(s.target)">{{ t("stress.workbench.addInput") }}</button>
        <p v-if="!values(s.target)" role="alert">{{ t("stress.workbench.invalidInputs") }}</p>
        <p v-if="inputs(s.target).length">{{ local("clear") }}</p>
      </details>
    </div>
    <p v-if="missing" role="alert">{{ t("testAssets.targetMissing") }}</p>
    <p v-if="rows.length && invalid" role="alert">{{ local("invalid") }}</p>
    <p v-if="mapped" class="hint">{{ local("blocked") }}</p>
    <button v-if="next && rows.length < 16" type="button" data-testid="stress-scenario-add" :disabled="mapped" @click="add">
      + {{ local(plan.dataPolicy ? "defaultPolicy" : "add") }}
    </button>
  </fieldset>
</template>
<style scoped>
fieldset { min-width: 0; padding: 0; border: 0; margin: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.scenario, .input-row { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.scenario { background: var(--subtle); border-radius: var(--radius-sm); margin: 6px 0; padding: 10px; }
label { display: grid; gap: 4px; min-width: 0; flex: 1 1 130px; }
label:nth-child(2) { flex: 0 1 74px; }
.wide { flex: 1 1 100%; min-width: 0; }
.input-row input { flex: 1 1 100px; }
input, select { box-sizing: border-box; min-width: 0; width: 100%; border: 1px solid var(--border); padding: 0 8px; height: 30px; border-radius: var(--radius-sm); background: var(--control-bg); color: var(--text); }
span, button { line-height: 30px; }
button { border: 0; box-shadow: none; background: transparent; padding: 0; color: var(--accent); }
button:disabled { opacity: .55; }
summary, button:enabled { cursor: pointer; }
p { margin: 4px 0; }
[role=alert] { color: var(--fail); }
</style>
