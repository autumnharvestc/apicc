<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { AiStore } from "../../stores/ai.js";
import type { AiSettingsWriteInput } from "../../../../shared/ai/contract.js";

const props = defineProps<{ ai: AiStore; canLeave: () => boolean }>();
const emit = defineEmits<{ changed: [] }>();
const { t } = useI18n();
const settings = computed(() => props.ai.settings!);
type Action = "unbound" | "model" | "credential" | "connection";
const pending = ref<{ action: Action; id: string; label: string; revision: number } | null>(null);
const destination = ref("");
const purposes = computed(() => [...new Set([...settings.value.bindings, ...settings.value.projectOverrides].map(row => row.purpose))]);
const linked = (id: string) => settings.value.models.filter(item => item.connectionId === id);
const label = (id: string) => {
  const model = settings.value.models.find(item => item.id === id);
  const connection = settings.value.connections.find(item => item.id === model?.connectionId);
  return [model?.modelId, model?.protocol, connection?.name, connection?.baseUrl].filter(Boolean).join(" · ");
};
const impact = computed(() => {
  const { bindings, projectOverrides } = settings.value, target = pending.value;
  const affected = (row: { purpose: string; modelProfileId?: string }) => {
    if (!target) return false;
    if (target.action === "unbound") return row.purpose === target.id;
    const model = row.modelProfileId ?? bindings.find(binding => binding.purpose === row.purpose)?.modelProfileId;
    return target.action === "model" ? target.id === model : linked(target.id).some(item => item.id === model);
  };
  return { bindings: bindings.filter(affected), overrides: projectOverrides.filter(affected) };
});
function request(action: Action, id: string, label: string) {
  destination.value = "";
  pending.value = { action, id, label, revision: settings.value.revision };
}
watch(() => settings.value?.revision, () => { pending.value = null; });
async function confirm() {
  const target = pending.value, { revision, bindings, projectOverrides, models } = settings.value;
  if (!target || target.revision !== revision || !props.canLeave()) return;
  let patch: AiSettingsWriteInput;
  if (target.action === "credential" || target.action === "connection") {
    patch = { operation: target.action === "credential" ? "remove-credential" : "remove-connection", expectedRevision: revision, connectionId: target.id };
  } else {
    const replacement = target.action === "model" ? destination.value : "";
    const migrate = <T extends { modelProfileId?: string }>(row: T): T =>
      replacement && row.modelProfileId === target.id ? { ...row, modelProfileId: replacement } : row;
    patch = {
      operation: "preferences", expectedRevision: revision,
      models: models.filter(model => target.action !== "model" || model.id !== target.id),
      bindings: bindings.filter(row => replacement || !impact.value.bindings.includes(row)).map(migrate),
      projectOverrides: projectOverrides.filter(row => replacement || !impact.value.overrides.includes(row)).map(migrate),
    };
  }
  if (await props.ai.writeSettings(patch)) emit("changed");
}
</script>
<template>
  <section v-if="ai.settings" class="ai-section" aria-labelledby="ai-maintenance-title">
    <h3 id="ai-maintenance-title" tabindex="-1">{{ t("aiSettings.maintenance") }}</h3>
    <fieldset class="ai-card" :disabled="ai.savingConfig" data-testid="ai-maintenance">
      <div v-for="purpose in purposes" :key="purpose" class="ai-btn-row">
        {{ t('aiSettings.purposes.' + purpose) }}
        <button type="button" :data-testid="'ai-unbind-' + purpose" @click="request('unbound', purpose, t('aiSettings.purposes.' + purpose))">{{ t("aiMaintenance.unbound") }}</button>
      </div>
      <div v-for="c in ai.settings.connections" :key="c.id" class="item">
        <strong>{{ c.name }} · {{ c.baseUrl }}</strong>
        <div v-for="model in linked(c.id)" :key="model.id" class="ai-btn-row">
          {{ model.modelId }} · {{ model.protocol }}
          <button type="button" :data-testid="'ai-manage-' + model.id" @click="request('model', model.id, label(model.id))">{{ t('aiMaintenance.model') }}</button>
        </div>
        <div class="ai-btn-row">
          <span>{{ t("aiSettings.credential." + c.credentialState) }}</span>
          <button type="button" :data-testid="'ai-remove-key-' + c.id" @click="request('credential', c.id, c.name)">{{ t('aiMaintenance.credential') }}</button>
          <button type="button" :data-testid="'ai-remove-connection-' + c.id" @click="request('connection', c.id, c.name)">{{ t('aiMaintenance.connection') }}</button>
        </div>
      </div>
      <div v-if="pending" class="item" aria-live="polite">
        <strong>{{ t('aiMaintenance.impact') }} · {{ pending.label }}</strong>
        <ul>
          <li v-for="row in impact.bindings" :key="row.purpose">{{ t('aiSettings.purposes.' + row.purpose) }} · {{ label(row.modelProfileId) }}</li>
          <li v-for="row in impact.overrides" :key="row.projectKey + row.purpose">{{ row.projectKey }} · {{ t('aiSettings.purposes.' + row.purpose) }}</li>
        </ul>
        <p v-if="!impact.bindings.length && !impact.overrides.length">{{ t('aiMaintenance.noLinks') }}</p>
        <p v-if="pending.action === 'credential'">{{ t('aiMaintenance.revoke') }}</p>
        <p v-else-if="pending.action === 'connection'">{{ t('aiMaintenance.detach') }}</p>
        <template v-else-if="impact.bindings.length || impact.overrides.length">
          <label v-if="pending.action === 'model'">{{ t('aiMaintenance.migrate') }}
            <select v-model="destination" data-testid="ai-migrate-to">
              <option value="">{{ t("aiMaintenance.unbound") }}</option>
              <option v-for="m in ai.settings.models.filter(m => m.id !== pending?.id)" :key="m.id" :value="m.id">{{ label(m.id) }}</option>
            </select>
          </label>
          <p>{{ t(destination ? 'aiMaintenance.keep' : 'aiMaintenance.warning') }}</p>
        </template>
        <div class="ai-btn-row">
          <button type="button" data-testid="ai-maintenance-cancel" @click="pending = null">{{ t("common.cancel") }}</button>
          <button type="button" :data-testid="'ai-confirm-' + (pending.action === 'unbound' ? 'unbind' : 'delete-' + pending.action)"
            :disabled="pending.action === 'connection' && !!linked(pending.id).length" @click="confirm">
            {{ t("aiMaintenance.confirm", { action: t("aiMaintenance." + pending.action) }) }}
          </button>
        </div>
      </div>
    </fieldset>
  </section>
</template>
<style scoped>
.item { overflow-wrap: anywhere; padding-block: .5rem; }
select { max-width: 100%; }
</style>
