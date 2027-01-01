<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { AiStore } from "../../stores/ai.js";
import { copyRoutes, modelImpact, retireModel, routePatch, impactLabel } from "../../ai/routing.js";
import type { AiPurpose } from "@apitern/core";
import type { AiSettingsWriteInput } from "../../../../shared/ai/contract.js";

const props = defineProps<{ ai: AiStore; active?: boolean; canLeave: () => boolean; projectKey?: string; projectName?: string }>();
const emit = defineEmits<{ changed: []; back: []; manage: [id: string]; bindings: [id: string] }>();
const { t, locale } = useI18n();
const settings = computed(() => props.ai.settings!);
type Action = "unbound" | "model" | "credential" | "connection";
const pending = ref<{ action: Action; id: string; label: string; revision: number } | null>(null);
const destination = ref("");
const linked = (id: string) => settings.value.models.filter(item => item.connectionId === id);
const label = (id: string) => {
  const model = settings.value.models.find(item => item.id === id);
  const connection = settings.value.connections.find(item => item.id === model?.connectionId);
  return [model?.displayName, model?.modelId, model ? t("aiOptions.protocol." + model.protocol) : "", connection?.name, connection?.baseUrl].filter(Boolean).join(" · ");
};
const impact = computed(() => {
  const { bindings, projectOverrides } = settings.value, target = pending.value;
  const affected = (row: { purpose: string; modelProfileId?: string }) => {
    if (!target) return false;
    if (target.action === "unbound") return row.purpose === target.id;
    const model = row.modelProfileId ?? bindings.find(binding => binding.purpose === row.purpose)?.modelProfileId;
    return target.action === "model" ? target.id === model : linked(target.id).some(item => item.id === model);
  };
  const ids = !target ? [] : target.action === "model" ? [target.id] : linked(target.id).map(model => model.id);
  const routes = ids.flatMap(id => modelImpact(settings.value, id)).filter(item =>
    ["default","extract","dataset","workflow","stress"].includes(item.usage));
  return { bindings: bindings.filter(affected), overrides: projectOverrides.filter(affected), routes };
});
function request(action: Action, id: string, label: string) {
  destination.value = "";
  pending.value = { action, id, label, revision: settings.value.revision };
}
const targetConnection = computed(() => settings.value.connections.find(c => c.id === pending.value?.id));
const blocked = computed(() => pending.value?.action === 'connection' && (linked(pending.value.id).length > 0 ||
  !!targetConnection.value && targetConnection.value.credentialState !== 'missing'));
function review(action: Action, id: string) {
  const c = settings.value.connections.find(c => c.id === id);
  request(action, id, c ? c.name + ' · ' + c.baseUrl : action === "unbound" ? t("aiSettings.purposes." + id) : label(id));
}
defineExpose({ review });
watch(() => props.active, active => { if (!active) pending.value = null; });
watch(() => settings.value?.revision, () => { if (pending.value) { pending.value = null; emit("back"); } });
async function confirm() {
  const target = pending.value, { revision, models } = settings.value;
  if (blocked.value || !target || target.revision !== revision || !props.canLeave()) return;
  let patch: AiSettingsWriteInput;
  if (target.action === "credential" || target.action === "connection") {
    patch = { operation: target.action === "credential" ? "remove-credential" : "remove-connection", expectedRevision: revision, connectionId: target.id };
  } else {
    const routes = copyRoutes(settings.value);
    if (target.action === "unbound") {
      routes.device.assignments[target.id as AiPurpose] = null;
      for (const scope of routes.projects) delete scope.assignments[target.id as AiPurpose];
    }
    patch = {
      operation: "preferences", expectedRevision: revision,
      models: models.filter(model => target.action !== "model" || model.id !== target.id),
      ...(target.action === "model" ? retireModel(settings.value, target.id, destination.value)
        : routePatch(settings.value, routes)),
    };
  }
  if (await props.ai.writeSettings(patch)) emit("changed");
}
</script>
<template>
  <section v-if="ai.settings" class="ai-section" aria-labelledby="ai-maintenance-title">
    <h3 v-if="pending" id="ai-maintenance-title" tabindex="-1">{{ t("aiMaintenance." + pending.action) }}</h3>
    <fieldset v-if="pending" class="ai-card" :disabled="ai.savingConfig" data-testid="ai-maintenance">
      <div class="item" aria-live="polite">
        <strong>{{ t('aiMaintenance.impact') }} · {{ pending.label }}</strong>
        <ul>
          <li v-for="(row, n) in impact.routes" :key="n">{{ row.projectKey ? (row.projectKey === projectKey ? projectName : row.projectKey.slice(-8)) + " · " : "" }}{{ impactLabel(row.usage, locale.startsWith("en"), !!row.projectKey) }}</li>
          <li v-for="row in impact.bindings" :key="row.purpose">{{ t('aiSettings.purposes.' + row.purpose) }} · {{ pending.action === 'connection' ? ai.settings.models.find(m => m.id === row.modelProfileId)?.modelId : label(row.modelProfileId) }}</li>
          <li v-for="row in impact.overrides" :key="row.projectKey + row.purpose">{{ row.projectKey === projectKey ? projectName : row.projectKey }} · {{ t('aiSettings.purposes.' + row.purpose) }}</li>
        </ul>
        <p v-if="!impact.bindings.length && !impact.overrides.length && !impact.routes.length">{{ t('aiMaintenance.noLinks') }}</p>
        <p v-if="pending.action === 'model'">{{ t('aiLibrary.modelBudgets') }}</p>
        <button v-if="pending.action === 'model' && (impact.bindings.length || impact.overrides.length || impact.routes.length)" type="button" @click="emit('bindings', pending.id)">{{ t('aiSetup.manageBindings') }}</button>
        <p v-if="pending.action === 'credential'">{{ t('aiMaintenance.revoke') }}</p>
        <template v-else-if="pending.action === 'connection' && blocked">
          <p v-if="linked(pending.id).length">{{ t('aiMaintenance.detach') }} · {{ linked(pending.id).length }}</p>
          <ul><li v-for="m in linked(pending.id)" :key="m.id">{{ m.modelId }}</li></ul>
          <p v-if="targetConnection?.credentialState !== 'missing'">{{ t('aiSettings.errorCodes.credential-attached') }}</p>
        </template>
        <template v-else-if="impact.bindings.length || impact.overrides.length || impact.routes.length">
          <label v-if="pending.action === 'model'">{{ t('aiMaintenance.migrate') }}
            <select v-model="destination" data-testid="ai-migrate-to">
              <option value="">{{ t("aiMaintenance.unbound") }}</option>
              <option v-for="m in ai.settings.models.filter(m => m.id !== pending?.id)" :key="m.id" :value="m.id">{{ label(m.id) }}</option>
            </select>
          </label>
          <p>{{ t(destination ? 'aiMaintenance.keep' : 'aiMaintenance.warning') }}</p>
        </template>
        <div class="ai-btn-row">
          <button type="button" data-testid="ai-maintenance-cancel" @click="pending = null; emit('back')">{{ t("common.cancel") }}</button>
          <button v-if="blocked || ai.settingsIssue?.code === 'credential-attached'" type="button" class="ai-btn-accent" data-testid="ai-maintenance-manage" @click="ai.settingsIssue = null; ai.error = null; emit('manage', pending.id)">{{ t('aiSetup.manageLinks') }}</button>
          <button type="button" :data-testid="'ai-confirm-' + (pending.action === 'unbound' ? 'unbind' : 'delete-' + pending.action)"
            :disabled="blocked" @click="confirm">
            {{ t("aiMaintenance.confirm", { action: t("aiMaintenance." + pending.action) }) }}
          </button>
        </div>
      </div>
    </fieldset>
  </section>
</template>
<style scoped>
.item { display: grid; gap: 10px; overflow-wrap: anywhere; padding-block: .5rem; border-top: 1px solid var(--border); }
.item:first-of-type, .item[aria-live] { border: none; }
.item ul { margin: 0; padding-inline-start: 20px; }
select { max-width: 100%; }
</style>
