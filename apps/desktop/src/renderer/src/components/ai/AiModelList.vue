<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ApiOutlined, ArrowLeftOutlined, DatabaseOutlined, EditOutlined, EllipsisOutlined, PlusOutlined, RobotOutlined } from "@ant-design/icons-vue";
import type { AiModelProfile } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";
import { connectionLabel, hasCredential, modelDisambiguator } from "../../ai/settings.js";
import { supportsModelDiscovery } from "../../../../shared/ai/discovery.js";
import { modelImpact, impactLabel } from "../../ai/routing.js";
import { modelName } from "../../../../shared/ai/modelChanges.js";

const props = defineProps<{ ai: AiStore; provider: string; projectKey?: string; pendingConnection?: string; tested?: string; probed?: string; dirty?: boolean; returnBindings?: boolean }>();
const emit = defineEmits<{ back: []; resumeBindings: []; probe:[id:string]; discover:[id:string]; create: [provider?: string]; edit: [id: string, custom?: boolean]; copy: [id: string]; test: [id: string]; remove: [id: string]; bindings: [id: string]; budget: [id: string]; connection: [id?: string]; removeConnection: [id: string]; credential: [id: string] }>();
const { t, locale } = useI18n();
const tr = (zh:string,en:string) => locale.value.startsWith("en") ? en : zh;
const confirmation = ref("");
const shortCapacity = (n?:number) => n ? (n%1024===0 ? n/1024+"K" : n.toLocaleString(locale.value)) : t("aiLibrary.inherited");
const settings = computed(() => props.ai.settings!);
const filter = ref("");
const queries = reactive(new Map<string, string>());
const query = computed({ get: () => queries.get(props.provider) ?? "", set: (value: string) => queries.set(props.provider, value) });
const provider = computed(() => settings.value.connections.find(c => c.id === props.provider));
const scoped = computed(() => settings.value.models.filter(m => !props.provider || m.connectionId === props.provider));
const visible = computed(() => {
  const search = query.value.trim().toLowerCase();
  return scoped.value.filter(m => (props.provider || !filter.value || m.connectionId === filter.value) &&
    (!search || modelName(m).toLowerCase().includes(search) || m.modelId.toLowerCase().includes(search)));
});
const menu = ref("");
const table = ref<HTMLElement>();
const service = (id: string) => settings.value.connections.find(c => c.id === id);
const label = (id: string) => service(id) ? connectionLabel(settings.value, service(id)!) : "";
const ready = (id: string) => !!service(id) && hasCredential(service(id)!) && id !== props.pendingConnection && !props.dirty;
const contextPresets = [32768, 65536, 131072, 262144];
const contextValue = (model: AiModelProfile) => model.limits?.contextWindowTokens;
function contextTitle(model: AiModelProfile) {
  const actual = model.capabilities.status === "confirmed" && model.capabilities.contextWindowTokens;
  return [contextValue(model) ? t("aiLibrary.manualLimit") + " · " + contextValue(model)!.toLocaleString(locale.value) + " Token" : "",
    actual ? t("aiSettings.confirmation.confirmed") + " · " + actual.toLocaleString(locale.value) + " Token" : t("aiLibrary.unknown")].filter(Boolean).join(" / ");
}
function assignments(id: string) {
  return [...new Set(modelImpact(settings.value,id).map(row => impactLabel(row.usage,locale.value.startsWith("en"),!!row.projectKey)))];
}
watch(() => [props.provider, props.ai.settings?.revision],()=>{confirmation.value="";});
function clear() { query.value = ""; if (!props.provider) filter.value = ""; }
async function context(model: AiModelProfile, event: Event) {
  const select = event.target as HTMLSelectElement, value = select.value;
  select.value = String(contextValue(model) ?? "auto");
  if (value === "custom") { emit("edit", model.id, true); return; }
  const limits = { ...model.limits };
  if (value === "auto") delete limits.contextWindowTokens;
  else limits.contextWindowTokens = Number(value);
  const updated = { ...model, limits: Object.keys(limits).length ? limits : undefined };
  const models = settings.value.models.map(m => m.id === model.id ? updated : m);
  if (!await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.value.revision, models })) {
    emit("edit", model.id, true);
  }
}
const scrolls = new Map<string, number>();
watch(() => props.provider, (id, previous) => {
  menu.value = "";
  if (table.value) scrolls.set(previous, table.value.scrollTop);
  void nextTick(() => { if (table.value) table.value.scrollTop = scrolls.get(id) ?? 0; });
});
async function locate(id?: string, created?: boolean) {
  menu.value = "";
  if (created && !visible.value.some(row => row.id === id)) clear();
  await nextTick();
  const row = [...(table.value?.querySelectorAll<HTMLButtonElement>("[data-model]") ?? [])].find(el => el.dataset.model === id);
  row?.focus({ preventScroll: true });
  if (created) row?.scrollIntoView?.({ block: "nearest" });
}
defineExpose({ locate });
</script>
<template>
  <div class="ai-model-library" @keydown.esc="event => { if (menu) { event.stopPropagation(); menu = '' } }">
    <button v-if="returnBindings" type="button" class="ai-btn-ghost ai-list-back" data-testid="ai-resume-bindings" @click="emit('resumeBindings')"><ArrowLeftOutlined/>{{ t('aiSetup.nav.bindings') }}</button>
    <template v-if="provider">
      <button class="ai-btn-ghost ai-list-back" type="button" data-testid="model-provider-back" @click="emit('back')"><ArrowLeftOutlined />{{ t('aiSetup.list') }}</button>
      <div class="ai-provider-detail" data-testid="provider-detail">
        <span class="ai-provider-icon"><DatabaseOutlined /></span>
        <div>
          <div class="ai-inline"><h3>{{ provider.name }}</h3>
            <span class="ai-capsule" :class="hasCredential(provider) ? 'is-pass' : 'is-warn'">{{ t(provider.auth.kind === "none" ? "aiSettings.noAuthentication" : "aiSettings.credential." + provider.credentialState) }}</span>
          </div>
          <small class="ai-mono ai-long">{{ provider.baseUrl }}</small>
        </div>
        <div class="ai-btn-row ai-detail-actions">
          <button type="button" data-testid="provider-probe" :disabled="!supportsModelDiscovery(provider) || !ready(provider.id)"
            :title="supportsModelDiscovery(provider) ? tr('只读目录，不调用模型','Directory check only, no generation') : t('aiSettings.discoveryUnsupported')"
            @click="emit('probe',provider.id)">{{ t("aiLibrary.probe") }}</button>
          <button v-if="supportsModelDiscovery(provider)" type="button" class="ai-btn-primary" data-testid="provider-discover" :disabled="!ready(provider.id)"
            @click="emit('discover',provider.id)">{{t("aiLibrary.discover")}}</button>
          <button type="button" data-testid="provider-edit" @click="emit('connection',provider.id)"><EditOutlined />{{ t("aiSetup.editProvider") }}</button>
          <button type="button" class="ai-btn-ghost" :aria-label="t('aiLibrary.more')" data-testid="provider-more" :aria-expanded="menu === 'provider'" @click="menu = menu === 'provider' ? '' : 'provider'"><EllipsisOutlined /></button>
        </div>
      </div>
      <span v-if="probed===provider.id && ai.testResult==='success'" class="ai-capsule is-pass" role="status" data-testid="provider-ok">
        {{ ai.probeEmpty ? tr("目录可访问，暂无模型","Directory accessible, no models") : tr("目录可访问","Directory accessible") }}
      </span>
      <small v-if="!supportsModelDiscovery(provider)" class="ai-muted">{{t('aiSettings.discoveryUnsupported')}}</small>
      <small v-else-if="!ready(provider.id)" class="ai-muted">{{t(hasCredential(provider)?'aiSetup.pendingConnection':'aiSetup.needKey')}}</small>
      <div v-show="menu === 'provider'" class="ai-btn-row">
        <button v-if="provider.auth.kind !== 'none'" type="button" class="ai-btn-danger" :data-testid="'ai-remove-key-' + provider.id" @click="emit('credential', provider.id)">{{ t('aiMaintenance.credential') }}</button>
        <button type="button" class="ai-btn-danger" data-testid="provider-remove" @click="emit('removeConnection', provider.id)">{{ t('aiLibrary.removeProfile') }}</button>
      </div>
    </template>
    <div class="ai-section-head">
      <h3 id="ai-models-title" tabindex="-1">{{ t(provider ? 'aiLibrary.list' : 'aiSetup.allModels') }}</h3>
      <span class="ai-capsule is-muted" data-testid="model-count">{{ visible.length }}<template v-if="scoped.length !== visible.length"> / {{ scoped.length }}</template></span>
    </div>
    <div v-if="!settings.connections.length" class="ai-blank">
      <span class="ai-provider-icon"><ApiOutlined /></span>
      <strong>{{ t('aiLibrary.needProvider') }}</strong>
      <button type="button" data-testid="model-provider-add" class="ai-btn-primary" @click="emit('connection')"><PlusOutlined />{{ t("aiLibrary.addProvider") }}</button>
    </div>
    <template v-else>
      <div class="ai-model-tools">
        <select v-if="!provider" v-model="filter" data-testid="model-filter" :aria-label="t('aiSetup.serviceName')">
          <option value="">{{ t('aiLibrary.all') }}</option>
          <option v-for="connection in settings.connections" :key="connection.id" :value="connection.id">{{ label(connection.id) }}</option>
        </select>
        <span class="ai-head-spacer"></span>
        <input v-model="query" data-testid="model-search" type="search" :placeholder="t('aiLibrary.search')" :title="t('aiLibrary.search')" :aria-label="t('aiLibrary.search')">
        <button v-if="query || !provider && filter" type="button" class="ai-btn-ghost" data-testid="model-clear" @click="clear">{{ t('aiSetup.clear') }}</button>
        <button type="button" class="ai-btn-primary" data-testid="model-new" @click="emit('create', provider?.id || filter)"><PlusOutlined />{{ t('aiLibrary.add') }}</button>
      </div>
      <div v-if="visible.length" ref="table" class="ai-table-wrap ai-model-table" data-testid="model-list">
        <table>
          <thead><tr><th>{{ t('aiLibrary.name') }} / {{t('aiSettings.modelId')}}</th><th>{{ t('aiLibrary.context') }}</th><th>{{ t('aiLibrary.output') }}</th><th>{{ t('aiSettings.purpose') }}</th><th class="ai-col-action">{{ t('aiSettings.action') }}</th></tr></thead>
          <tbody>
            <template v-for="model in visible" :key="model.id">
              <tr :data-testid="'model-row-' + model.id">
                <td><div class="ai-model-identity"><span class="ai-model-icon"><RobotOutlined /></span><div>
                  <strong>{{ modelName(model) }}</strong>
                  <small v-if="model.displayName" class="ai-mono">{{ model.modelId }}</small>
                  <small v-if="modelDisambiguator(settings.models, model)">{{modelDisambiguator(settings.models, model)}}</small>
                  <small v-if="!provider">{{label(model.connectionId)}}</small>
                  <span v-if="tested === model.id && ai.testResult" class="ai-capsule" :class="ai.testResult === 'success' ? 'is-pass' : 'is-fail'">{{ t(ai.testResult === 'success' ? 'ai.testOk' : 'ai.operationFailed') }}</span>
                </div></div></td>
                <td><select class="ai-context-select" :value="contextValue(model) ?? 'auto'" :data-testid="'model-context-' + model.id" :title="contextTitle(model)"
                  :aria-label="modelName(model) + ' · ' + t('aiLibrary.context') + ' · ' + contextTitle(model)" @change="context(model, $event)">
                  <option value="auto">{{ t('aiLibrary.auto') }}</option>
                  <option v-for="amount in contextPresets" :key="amount" :value="amount">{{ amount / 1024 }}K</option>
                  <option v-if="contextValue(model) && !contextPresets.includes(contextValue(model)!)" :value="contextValue(model)">{{ contextValue(model)?.toLocaleString(locale) }}</option>
                  <option value="custom">{{ t('aiLibrary.custom') }}…</option>
                </select></td>
                <td :title="t('aiLibrary.output')+' · '+shortCapacity(model.limits?.maxOutputTokens)">
                  {{shortCapacity(model.limits?.maxOutputTokens ?? (model.capabilities.status==='confirmed'?model.capabilities.maxOutputTokens:undefined))}}
                </td>
                <td><div class="ai-assignments">
                  <span v-for="purpose in assignments(model.id)" :key="purpose" :class="'is-' + purpose">{{ purpose }}</span>
                  <small v-if="!assignments(model.id).length">{{ t("aiReview.unbound") }}</small>
                </div></td>
                <td class="ai-col-action">
                  <button type="button" class="ai-btn-ghost" :data-testid="'model-test-'+model.id" :title="t('aiLibrary.cost')" :disabled="!ready(model.connectionId)" @click="confirmation=model.id">{{ tr("测试","Test") }}</button>
                  <button type="button" class="ai-btn-ghost" :data-model="model.id" :data-testid="'model-edit-' + model.id" @click="emit('edit', model.id)">{{ t("aiSettings.edit") }}</button>
                  <button type="button" class="ai-btn-ghost" :data-testid="'model-more-' + model.id" :aria-label="modelName(model) + ' · ' + t('aiLibrary.more')" :aria-expanded="menu === model.id" @click="menu = menu === model.id ? '' : model.id"><EllipsisOutlined /></button>
                </td>
              </tr>
              <tr v-if="confirmation===model.id"><td colspan="5"><div class="ai-btn-row">
                <strong class="ai-long">{{label(model.connectionId)}} · {{ model.modelId }} · {{ t('aiOptions.protocol.' + model.protocol) }}</strong>
                <small>{{ t('aiLibrary.cost') }}</small>
                <span class="ai-head-spacer"></span>
                <button type="button" class="ai-btn-ghost" @click="confirmation=''">{{t("common.cancel")}}</button>
                <button type="button" class="ai-btn-primary" data-testid="model-confirm-probe" :disabled="!ready(model.connectionId)" @click="confirmation='';emit('test',model.id)">{{tr("测试模型","Test model")}}</button>
              </div></td></tr>
              <tr v-show="menu === model.id"><td colspan="5"><div class="ai-btn-row">
                <button type="button" :data-testid="'model-copy-' + model.id" @click="emit('copy', model.id)">{{ t('aiLibrary.copy') }}</button>
                <button type="button" :data-testid="'model-bindings-' + model.id" @click="emit('bindings',model.id)">{{ t('aiSetup.nav.bindings') }}</button>
                <button type="button" :data-testid="'model-budget-' + model.id" @click="emit('budget',model.id)">{{ t('aiSetup.nav.budgets') }}</button>
                <button type="button" class="ai-btn-danger" :data-testid="'ai-manage-' + model.id" @click="emit('remove',model.id)">{{ t('aiLibrary.delete') }}</button>
              </div></td></tr>
            </template>
          </tbody>
        </table>
      </div>
      <div v-else class="ai-blank">{{ t(scoped.length ? 'aiLibrary.blank' : 'aiSetup.needModel') }}</div>
    </template>
  </div>
</template>
