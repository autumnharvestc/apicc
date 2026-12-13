<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressTarget } from "@apicc/core";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import StressLoadEditor from "./StressLoadEditor.vue";

const props = defineProps<{
  plan: StressPlan;
  targets?: StressChoice[];
  workflows: { id: string; name: string }[];
  envs: { id: string; name: string }[];
  environmentId?: string | null;
  disabled: boolean;
  online?: boolean;
}>();
const expanded = ref(false);
const emit = defineEmits<{ valid: [value: boolean]; target: [value: StressTarget]; environment: [value: string] }>();
const { t } = useI18n();
const prefix = computed(() => props.online ? "online-stress-" : "stress-plan-");
const targetMissing = computed(() => props.targets && !props.targets.some(item => stressKey(item.target) === stressKey(props.plan.target)));
const environmentMissing = computed(() => !!props.plan.environmentId && !props.envs.some(item => item.id === props.plan.environmentId));
const inherited = computed(() => props.envs.find(item => item.id === props.environmentId)?.name
  ?? t(props.environmentId ? "environmentShortcut.unavailable" : "onlineExecution.baseEnvironment"));
function selectTarget(key: string) {
  const choice = props.targets?.find(item => stressKey(item.target) === key);
  if (choice && !props.disabled) emit("target", { ...choice.target });
}
watch(() => props.plan, plan => { expanded.value = plan.load.kind !== "constant-vus"; }, { immediate: true });
function validity(value: boolean) {
  if (!value) expanded.value = true;
  emit("valid", value);
}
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
        <select :value="stressKey(plan.target)" :disabled="disabled" :data-testid="prefix + 'target'" @change="selectTarget(($event.target as HTMLSelectElement).value)">
          <option v-for="item in targets" :key="stressKey(item.target)" :value="stressKey(item.target)" :title="item.label">{{ item.label }}</option>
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
    <p v-if="targetMissing" role="alert">{{ t("testAssets.targetMissing") }}</p>
    <p v-if="environmentMissing || (!plan.environmentId && environmentId && !envs.some(env => env.id === environmentId))" role="alert">{{ t("environmentShortcut.unavailable") }}</p>
    <StressLoadEditor compact :expanded="expanded" :plan="plan" :disabled="disabled" :workflows="workflows" :envs="envs" @valid="validity" />
  </section>
</template>
<style scoped src="../styles/testing-assets.css"></style>
<style scoped>
.config { display: flex; flex-direction: column; gap: 10px; }
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
h3 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; }
button { color: var(--accent); border: none; background: transparent; box-shadow: none; cursor: pointer; }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 10px 16px; }
.fields label { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
select { color: var(--text); background: var(--control-bg); min-width: 0; width: 100%; border-radius: var(--radius-sm); border: 1px solid var(--border); height: 30px; padding: 0 8px; }
p { margin: 0; color: var(--fail); font-size: var(--font-size-sm); }
</style>
