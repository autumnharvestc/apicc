<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { durationLabel, endLabel, loadLabel, phaseLabel, phased, type Scenario } from "../execution/scenarioLoad.js";
import { useI18n } from "vue-i18n";
import type { SavedStressPlan, StressPlan } from "@apitern/core";
import type { TestingEnvironment } from "../../../shared/testing.js";
import { effectiveStressChoices, type StressChoice } from "../execution/stressTargets.js";
import { prepareTransfer, readTransfer, referenceKey, references, resolveTransfer, transferLimit, type StressTransfer } from "../execution/stressTransfer.js";
import { stressTransferMessages } from "./stressTransferMessages.js";
import { useProjectDialog } from "./projectDialog.js";

const props = defineProps<{
  mode: "local" | "online"; projectName?: string; revision: string;
  targets: StressChoice[]; envs: TestingEnvironment[]; environmentId?: string | null;
  plans: SavedStressPlan[]; selected?: string | null; disabled: boolean; dirty?: boolean;
  refresh?: () => Promise<void>;
  save: (name: string, plan: StressPlan) => Promise<void>;
}>();
const { t, locale } = useI18n();
function scenarioLabel(row: Scenario) {
  const en = locale.value.startsWith("en");
  const config = row.schedule;
  if (!config) return row.name + " · " + msg("weight", { n: row.weight });
  const prefix = row.keyFlow ? [phaseLabel(row.keyFlow,en,row.name),row.keyFlow.variable] : [];
  return [...prefix,row.name, loadLabel(config.load, en), (en ? "Delay " : "延迟 ") + durationLabel(config.delayMs, en),
    endLabel(config, en), msg("pool", { n: config.maxVus })].join(" · ");
}
const { t: msg } = useI18n({ useScope: "local", messages: stressTransferMessages });
const picker = ref<HTMLInputElement>();
const dialog = useProjectDialog();
const importing = ref(false), busy = ref(false), error = ref("");
const file = shallowRef<StressTransfer>();
const saved = computed(() => props.plans.find(item => item.id === props.selected));
const name = ref(""), environment = ref(""), selections = ref<string[]>([]);
const collision = computed(() => props.plans.some(item => item.name.trim().toLowerCase() === name.value.trim().toLowerCase()));
const inherited = computed(() => props.envs.find(env => env.id === props.environmentId && env.chain !== null)?.name);
const missingEnvironment = computed(() => !!props.environmentId && !inherited.value);
const boundId = computed(() => environment.value.startsWith("id:") ? environment.value.slice(3) : undefined);
const choices = computed(() => effectiveStressChoices(props.targets, props.envs, boundId.value ?? props.environmentId)
  .map(choice => ({ ...choice, key: referenceKey(choice.target) })));
function dataRows(i: number) { return choices.value.find(choice => choice.key === selections.value[i])?.dataRows; }
const rows = computed(() => file.value ? references(file.value.plan) : []);
const resolution = computed(() => {
  if (!importing.value || !file.value) return;
  return resolveTransfer(file.value, choices.value, selections.value, boundId.value);
});
const blocked = computed(() => props.disabled || props.dirty || busy.value || !file.value || (importing.value
  ? !name.value.trim() || collision.value || !resolution.value?.plan || !environment.value ||
    (environment.value === "follow" ? missingEnvironment.value : !props.envs.some(env => "id:" + env.id === environment.value))
  : !saved.value));
const summary = computed(() => {
  if (!file.value) return "";
  const { load, termination, dataAllocation, dataPolicy, maxVus } = file.value.plan;
  const parts = [phased(file.value.plan) ? (locale.value.startsWith("en") ? "Phased" : "分阶段") :
    file.value.plan.scenarios?.[0]?.schedule ? (locale.value.startsWith("en") ? "Independent load" : "独立负载") : load.kind === "constant-vus" ? load.vus + " VU" :
    load.kind === "constant-arrival" ? msg("rate", { n: load.rate }) : msg("stageCount", { n: load.stages.length }),
    msg("pool", { n: maxVus })];
  const ms = load.kind === "stages" ? load.stages.reduce((n, stage) => n + stage.durationMs, 0) : termination.durationMs;
  if (ms) parts.push(msg("seconds", { n: ms / 1000 }));
  if (termination.maxIterations) parts.push(msg("cap", { n: termination.maxIterations }));
  if (dataAllocation) parts.push(msg(dataAllocation.mode), msg(dataAllocation.exhaustion));
  if (dataPolicy) parts.push(msg(dataPolicy));
  return parts.join(" · ");
});
const mappings = computed(() => (["setup", "vuSetup"] as const).flatMap(role =>
  Object.entries(file.value?.plan.lifecycle?.[role]?.outputs ?? {}).map(([key, value]) => msg(role) + " · " + key + " → " + value)));

let generation = 0;
function close() {
  generation++;
  dialog.value?.close?.();
  file.value = undefined;
  error.value = "";
}
watch(() => JSON.stringify([props.revision, props.selected, saved.value?.updatedAt, props.environmentId,
  props.envs.map(({ id, name, chain }) => [id, name, chain]), props.targets]),
  () => {
    generation++;
    if (file.value && !busy.value) { file.value = undefined; error.value = "stale"; }
  });
onBeforeUnmount(() => { generation++; });
function preview(transfer?: StressTransfer, failure = "") {
  error.value = failure;
  file.value = transfer;
  name.value = transfer?.name ?? "";
  selections.value = rows.value.map(({ target }) => {
    const key = referenceKey(target);
    return props.targets.filter(item => referenceKey(item.target) === key).length === 1 ? key : "";
  });
  environment.value = "";
}
function openExport() {
  if (!saved.value || props.disabled || props.dirty || busy.value) return;
  importing.value = false;
  try {
    const source = effectiveStressChoices(props.targets, props.envs, saved.value.plan.environmentId ?? props.environmentId);
    preview(prepareTransfer(props.mode, saved.value, source));
  }
  catch { preview(undefined, "failedExport"); }
}
async function openImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = input.files?.[0];
  input.value = "";
  if (!selected || props.disabled || props.dirty || busy.value) return;
  const request = ++generation;
  importing.value = true;
  try {
    if (selected.size > transferLimit) throw Error();
    const content = await selected.text();
    if (request === generation) preview(readTransfer(content));
  } catch { if (request === generation) preview(undefined, "invalid"); }
}
function download(transfer: StressTransfer) {
  const blob = new Blob([JSON.stringify(transfer)], { type: "application/json" });
  if (blob.size > transferLimit) throw Error();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = transfer.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) + ".apitern-stress.json";
  link.href = url;
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function confirm() {
  if (blocked.value || !file.value) return;
  const request = generation;
  busy.value = true;
  error.value = "";
  try {
    if (importing.value) {
      // Local sidecars can change outside the editor while the preview is open.
      if (props.refresh) {
        await props.refresh();
        await nextTick();
        if (request !== generation || props.disabled || props.dirty) throw Error();
        if (collision.value) return;
      }
      await props.save(name.value.trim(), resolution.value!.plan!);
    } else download(file.value);
    close();
  } catch {
    if (generation !== request) { file.value = undefined; error.value = "stale"; }
    else error.value = importing.value ? "failed" : "failedExport";
  } finally { busy.value = false; }
}
</script>
<template>
  <div class="transfer">
    <input ref="picker" type="file" hidden accept=".json,application/json" data-testid="stress-transfer-file" @change="openImport" />
    <button type="button" data-testid="stress-transfer-import" :disabled="disabled || dirty || busy"
      :title="dirty ? msg('draft') : msg('importPreview')" @click="picker?.click()">{{ msg("import") }}</button>
    <button type="button" data-testid="stress-transfer-export" :disabled="disabled || dirty || busy || !saved"
      :title="dirty ? msg('draft') : msg(saved ? 'exportPreview' : 'exportHint')" @click="openExport">{{ msg("export") }}</button>
    <dialog v-if="file || error" ref="dialog" data-testid="stress-transfer-preview"
      :aria-label="msg(importing ? 'importPreview' : 'exportPreview')" @cancel.prevent="!busy && close()">
      <h3>{{ msg(importing ? "importPreview" : "exportPreview") }}</h3>
      <section v-if="file">
        <strong>{{ msg(file.source) }} · {{ file.name }}</strong>
        <p>{{ summary }}</p>
        <p class="notice">{{ msg("scope") }} <template v-if="importing">{{ msg("review") }}</template></p>
        <template v-if="importing">
          <strong>{{ msg("destination") }} · {{ msg(mode) }}<template v-if="projectName"> · {{ projectName }}</template></strong>
          <label>{{ msg("save") }}<input v-model="name" maxlength="200" data-testid="stress-transfer-name" :disabled="busy" /></label>
          <p v-if="collision" role="alert">{{ msg("collision") }}</p>
          <label>{{ t("projectWorkbench.planEnvironment") }}
            <select v-model="environment" data-testid="stress-transfer-environment" :disabled="busy">
              <option value="" disabled>{{ msg("select") }}</option>
              <option value="follow" :disabled="missingEnvironment">{{ t("testAssets.followEnvironment", { name: inherited ?? t(missingEnvironment ? "environmentShortcut.unavailable" : "onlineExecution.baseEnvironment") }) }}</option>
              <option v-for="env in envs" :key="env.id" :value="'id:' + env.id" :disabled="env.chain === null">{{ env.name }}</option>
            </select>
          </label>
        </template>
        <label v-for="(row, i) in rows" :key="i" class="reference">
          <span>{{ row.role ? msg(row.role) : row.scenario ? scenarioLabel(row.scenario) : msg("target") }}
            · {{ file.hints[i]?.label || msg("unknown") }}</span>
          <span v-if="file.hints[i]?.omitted" class="notice">{{ msg("omitted", { n: file.hints[i]?.omitted }) }}</span>
          <select v-if="importing" v-model="selections[i]" :data-testid="'stress-transfer-target-' + i" :disabled="busy">
            <option disabled value="">{{ msg("select") }}</option>
            <option v-for="choice in choices.filter(item => item.target.kind === row.target.kind)" :key="choice.key" :value="choice.key">{{ choice.label }}</option>
          </select>
          <small v-if="importing && file.plan.dataAllocation && dataRows(i) !== undefined">{{ dataRows(i) === "file" ? msg("file") : msg("rows", { n: dataRows(i) }) }}</small>
        </label>
        <p v-if="mappings.length">{{ msg("mapping") }} · {{ mappings.join(" / ") }}</p>
      </section>
      <p v-if="resolution?.error" role="alert">{{ msg(resolution.error) }}</p>
      <p v-if="error" role="alert">{{ msg(error) }}</p>
      <footer>
        <button type="button" data-testid="stress-transfer-cancel" :disabled="busy" @click="close">{{ msg("close") }}</button>
        <button v-if="file" type="button" class="primary" data-testid="stress-transfer-confirm" :disabled="blocked" @click="confirm">
          {{ msg(busy ? "saving" : importing ? "saveAs" : "download") }}
        </button>
      </footer>
    </dialog>
  </div>
</template>
<style scoped>
.transfer, footer { display: flex; flex-wrap: wrap; gap: 6px; }
.transfer > button { flex: 1 1 auto; padding: 2px 4px; }
dialog { box-sizing: border-box; width: min(560px, 94vw); max-height: 90vh; padding: 18px; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-lg); overflow-wrap: anywhere; }
dialog[open] { display: flex; flex-direction: column; gap: 12px; }
dialog::backdrop { background: #18233955; }
section, label { display: grid; min-width: 0; gap: 6px; }
section { overflow: auto; gap: 10px; padding-inline-end: 5px; }
.reference { border-top: 1px solid var(--border); padding-top: 8px; }
h3, p { margin: 0; }
.notice { color: var(--text-muted); background: var(--subtle); padding: 6px; border-radius: var(--radius-sm); }
select, input, button { box-sizing: border-box; min-width: 0; font-size: var(--font-size-sm); font-family: inherit; color: inherit; background: var(--control-bg); border-radius: var(--radius-sm); border: 1px solid var(--border); min-height: 28px; padding: 4px 10px; }
select, input { width: 100%; }
button { cursor: pointer; }
button:disabled { opacity: .55; cursor: not-allowed; }
button:enabled:hover { border-color: var(--accent); }
.primary { color: var(--on-accent); background: var(--accent); border-color: var(--accent); }
[role=alert] { color: var(--fail); }
footer { justify-content: flex-end; }
</style>
