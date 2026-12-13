<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { StressTargetPolicy } from "@apicc/core";
const props = defineProps<{ policy?: StressTargetPolicy; readOnly?: boolean; save: (policy: StressTargetPolicy) => Promise<void> }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const { t } = useI18n();
const dialog = ref<HTMLDialogElement>();
const trusted = ref(props.policy?.trustedOrigins?.join("\n") ?? "");
const denied = ref(props.policy?.deniedOrigins?.join("\n") ?? "");
const concurrency = String(props.policy?.maxConcurrency ?? "");
const rps = String(props.policy?.maxRps ?? "");
const baseline = JSON.stringify(props.policy);
const busy = ref(false), error = ref("");
onMounted(() => dialog.value?.showModal?.());
function origins(text: string) {
  return Array.from(new Set(text.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(value => {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  })));
}
async function apply() {
  const form = dialog.value?.querySelector("form");
  if (props.readOnly || busy.value || !form?.reportValidity()) return;
  const fields = new FormData(form);
  if (JSON.stringify(props.policy) !== baseline) { error.value = t("stressTrust.policyChanged"); return; }
  let policy: StressTargetPolicy;
  try {
    const deniedOrigins = origins(String(fields.get("denied") ?? ""));
    policy = { deniedOrigins, trustedOrigins: origins(String(fields.get("trusted") ?? "")).filter(x => !deniedOrigins.includes(x)),
      ...(fields.get("concurrency") ? { maxConcurrency: Number(fields.get("concurrency")) } : {}),
      ...(fields.get("rps") ? { maxRps: Number(fields.get("rps")) } : {}) };
  } catch { error.value = t("stressTrust.policyInvalid"); return; }
  busy.value = true;
  try { await props.save(policy); emit("saved"); emit("close"); }
  catch { error.value = t("stressTrust.policyFailed"); }
  finally { busy.value = false; }
}
</script>
<template>
  <dialog ref="dialog" :aria-label="t('stress.targetPolicy')" @cancel.prevent="!busy && emit('close')">
    <form @submit.prevent="apply">
      <h3>{{ t('stress.targetPolicy') }}</h3>
      <fieldset :disabled="readOnly || busy">
        <label>{{ t("stress.trustedOrigins") }}<textarea name="trusted" :value="trusted" rows="3" :disabled="readOnly" data-testid="stress-policy-trusted" /></label>
        <label>{{ t("stress.deniedOrigins") }}<textarea name="denied" :value="denied" rows="3" /></label>
        <label>{{ t("stress.maxConcurrency") }}<input name="concurrency" :value="concurrency" type="number" min="1" step="1" /></label>
        <label>{{ t("stress.maxRps") }}<input name="rps" :value="rps" type="number" min="0.001" step="any" /></label>
      </fieldset>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" :disabled="busy" data-testid="stress-policy-cancel" @click="emit('close')">{{ t("stressTrust.cancel") }}</button>
        <button v-if="!readOnly" type="button" :disabled="busy" data-testid="stress-policy-save" @click="apply">{{ t("stress.workbench.save") }}</button>
      </footer>
    </form>
  </dialog>
</template>
<style scoped>
dialog { color:var(--text); background:var(--surface, white); border:1px solid var(--border); border-radius:10px; width:min(470px,88vw); padding:20px; }
dialog::backdrop { background:#18233955; }
h3 {margin:0 0 14px}
fieldset { display:grid; grid-template-columns:1fr 1fr; gap:12px; border:none; padding:0; margin:0; min-width:0; }
label { display:grid; gap:5px; min-width:0; }
label:has(textarea) { grid-column:1 / -1; }
input,textarea,button { color:inherit; background:transparent; font:inherit; border:1px solid var(--border); border-radius:6px; padding:6px 10px; min-width:0; }
footer { display:flex; gap:8px; justify-content:flex-end; margin-top:16px; }
button {cursor:pointer} button + button { color:var(--on-accent); background:var(--accent); }
[role=alert] {color:var(--danger)}
</style>
