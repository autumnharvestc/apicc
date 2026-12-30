<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { MaterialRefSchema } from "@apitern/execution/contract";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import type { createOnlineProjectAdapter } from "../../stores/onlineProjectAdapter.js";
import CredentialEditor from "../CredentialEditor.vue";
import { credentialUsage } from "./materialUsage.js";

const props = defineProps<{ execution: OnlineExecutionStore; adapter: ReturnType<typeof createOnlineProjectAdapter>; readOnly: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const { t } = useI18n();
const rows = computed(() => props.execution.materialMetadata?.credentials ?? []);
const reference = ref("");
const edited = ref<{ refId: string; version: string; status: string }>();
const editor = ref<InstanceType<typeof CredentialEditor>>();
const creating = computed(() => !!props.execution.materialMetadata && MaterialRefSchema.safeParse(reference.value).success && !rows.value.some(row => row.refId === reference.value));
function back() {
  if (!edited.value) return false;
  if (!editor.value?.saving && (!editor.value?.dirty || window.confirm(t("onlineMaterials.discard")))) edited.value = undefined;
  return true;
}
defineExpose({ back, dirty: computed(() => !!editor.value?.dirty), saving: computed(() => !!editor.value?.saving) });
</script>

<template>
  <section class="project-credentials">
    <h3>{{ t("onlineMaterials.credential") }}</h3>
    <p v-if="!edited && (rows.some(row => row.status === 'unavailable') || !readOnly)" role="note">
      {{ t(rows.some(row => row.status === "unavailable") ? "onlineMaterials.serverKeyUnavailable" : "onlineMaterials.serverKey") }}
    </p>
    <template v-if="edited">
      <header><strong>{{ edited.refId }}</strong><button class="ghost" type="button" :disabled="editor?.saving" @click="back">{{ t("onlineMaterials.back") }}</button></header>
      <CredentialEditor ref="editor" :api="adapter.projectCredentials" :locator="adapter.locator()" :project-credential="edited"
        :usage="credentialUsage(execution.project, edited.refId)" :read-only="readOnly" @changed="reference = ''; emit('changed')" />
    </template>
    <template v-else>
      <div v-if="rows.length" class="credential-scroll" tabindex="0">
      <table>
        <thead><tr><th>{{ t('onlineExecution.refId') }}</th><th>{{ t('onlineExecution.version') }}</th><th>{{ t('onlineExecution.materialState') }}</th><th></th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.refId">
          <td>{{ row.refId }}</td><td>{{ row.version }}</td><td>{{ t('contract.credentialStatus.' + row.status) }}</td>
          <td><button class="ghost" type="button" data-testid="material-credential-edit" :disabled="readOnly" @click="edited = { ...row }">{{ t("onlineMaterials.edit") }}</button></td>
        </tr></tbody>
      </table>
      </div>
      <form v-if="!readOnly" @submit.prevent="creating && (edited = { refId: reference, version: '0', status: 'missing' })">
        <label>{{ t("onlineExecution.refId") }} <input v-model.trim="reference" data-testid="material-credential-ref" /></label>
        <button type="submit" class="ghost" :disabled="!creating">{{ t("onlineMaterials.newCredential") }}</button>
      </form>
    </template>
  </section>
</template>

<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.credential-scroll { max-height:165px; overflow:auto; }
.credential-scroll thead { position:sticky; top:0; background:var(--subtle); }
header, form { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-block:8px; }
td, th { padding:6px; text-align:left; }
table { width:100%; }
td:first-child, strong { overflow-wrap:anywhere; }
button, th { white-space:nowrap; }
</style>
