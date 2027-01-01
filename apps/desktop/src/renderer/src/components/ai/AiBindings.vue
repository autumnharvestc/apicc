<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AppstoreOutlined, ApiOutlined, CheckCircleOutlined, DatabaseOutlined, DesktopOutlined, ExperimentOutlined, FileSearchOutlined, FolderOutlined, PartitionOutlined, ReloadOutlined, ThunderboltOutlined } from "@ant-design/icons-vue";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { wirePurpose, type AiRouting } from "@apitern/core/ai/config";
import type { AiPurpose } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";
import type { AiSourceRef } from "../../../../shared/ai/contract.js";
import { hasCredential, modelLabel } from "../../ai/settings.js";
import { aiUses, usageLabel, effectiveModel, modelSourceLabel, routePatch, copyRoutes, editScope, type AiTask, type AiUse } from "../../ai/routing.js";

const props = defineProps<{ ai: AiStore; suggestedPurpose?: AiUse; suggestionTask?: AiTask; modelOrigin?: string;
  projectSource?: AiSourceRef; projectName?: string; projectContext?: string; projectKey?: string }>();
const emit = defineEmits<{ model: [id?: string]; unbind: [purpose: AiPurpose]; back: []; connection: [id: string]; budget: [id: string, purpose?: AiPurpose, task?: AiUse, project?: boolean] }>();
const { t, locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const tr = (zh: string, english: string) => en.value ? english : zh;
const scopeLabel = computed(() => {
  const context = props.projectContext;
  if (props.projectSource?.kind === "online") return context?.replace(/ · https?:\/\/\S+$/, "") || tr("在线","Online");
  const folder = context && /[\\/]/.test(context) ? context.split(/[\\/]/).filter(Boolean).at(-1) : undefined;
  return folder ? tr("本地","Local") + " · " + folder : context || tr("本地","Local");
});
const icons = { "case-suggestion": ApiOutlined, "assertion-suggestion": ExperimentOutlined, dataset: DatabaseOutlined, workflow: PartitionOutlined, stress: ThunderboltOutlined, "report-analysis": FileSearchOutlined };
const settings = computed(() => props.ai.settings!);
const project = ref(false);
const key = computed(() => project.value ? props.projectKey : undefined);
const draft = ref<AiRouting>(copyRoutes(settings.value));
const base = ref<AiRouting>(copyRoutes(settings.value));
const stale = ref(false);
const dirty = computed(() => !sameProjectSaveValue(draft.value, base.value));
const current = computed(() => key.value ? draft.value.projects.find(p => p.projectKey === key.value) : draft.value.device);
const preview = computed(() => ({...settings.value, application:{...settings.value.application,routing:draft.value}}));
const inherited = computed(() => project.value && !current.value?.defaultModelProfileId ? tr("继承应用","Inherit app") : tr("跟随默认","Use default"));
const selected = (use: AiUse) => current.value?.assignments[use];
const applied = (task: AiTask) => effectiveModel(preview.value, task, key.value);
const byId = (id?: string) => settings.value.models.find(m => m.id === id);
const connection = (id?: string) => settings.value.connections.find(c => c.id === byId(id)?.connectionId);
const name = (id?: string) => byId(id) ? modelLabel(settings.value, byId(id)!) : t("aiReview.unbound");
const short = (id?: string) => byId(id)?.displayName || byId(id)?.modelId || t("aiReview.unbound");
const active = computed(() => aiUses.map(use => {
  const route = applied(use), c = connection(route.modelProfileId);
  return { use, ...route, missing: c && !hasCredential(c) ? c : undefined, sourceName: modelSourceLabel(route.source,en.value) };
}));
const changed = (use: AiUse) => {
  const old = key.value ? base.value.projects.find(row => row.projectKey === key.value) : base.value.device;
  return old?.assignments[use] !== selected(use);
};
const saveSelector = computed(() => {
  const changedUses = aiUses.filter(changed);
  return changedUses.length === 1 ? (project.value ? "ai-project-save-" : "ai-bind-") + changedUses[0] : "ai-bindings-save";
});
const scope = () => editScope(draft.value, key.value);
function choose(use: AiUse, value?: string) {
  const row = scope();
  if (value) row.assignments[use] = value;
  else delete row.assignments[use];
}
function chooseDefault(value: string) {
  const row = scope();
  if (value) row.defaultModelProfileId = value;
  else delete row.defaultModelProfileId;
}
function resetGroup() {
  const row = scope();
  for (const use of aiUses) if (row.assignments[use] !== null) delete row.assignments[use];
}
function discard() {
  draft.value = copyRoutes(settings.value);
  base.value = copyRoutes(settings.value);
  stale.value = false;
}
watch(settings, value => {
  const routes = copyRoutes(value);
  if (!dirty.value || sameProjectSaveValue(draft.value, routes)) discard();
  else if (!sameProjectSaveValue(routes, base.value)) stale.value = true;
});
watch(() => props.projectKey, (next, old) => {
  if (old && next !== old) {
    if (dirty.value) stale.value = true;
    project.value = false;
  }
});
async function saveDrafts() {
  if (!dirty.value || stale.value) return;
  const submitted = routePatch(settings.value, draft.value);
  if (await props.ai.writeSettings({ operation: "preferences", expectedRevision: settings.value.revision, ...submitted })) {
    discard();
    if (props.modelOrigin) emit("back");
  }
}
const hasDraft = () => dirty.value;
defineExpose({ hasDraft, discard, saveDrafts });
</script>
<template>
  <section class="ai-section ai-route-page" aria-labelledby="ai-bindings-title">
    <div class="ai-section-head">
      <button v-if="modelOrigin" type="button" class="ai-btn-ghost" data-testid="ai-bindings-return" @click="emit('back')">{{ t('aiLibrary.returnModels') }}</button>
      <h3 id="ai-bindings-title" tabindex="-1">{{ t('aiSetup.nav.bindings') }}</h3>
      <span class="ai-head-spacer"></span>
      <div v-if="projectKey" class="ai-scope-switch">
        <button type="button" data-testid="ai-scope-app" :aria-pressed="!project" @click="project=false"><DesktopOutlined />{{ tr('应用默认','App defaults') }}</button>
        <button type="button" data-testid="ai-scope-project" :aria-pressed="project" @click="project=true"><FolderOutlined />{{ tr('当前项目','Current project') }}</button>
      </div>
    </div>
    <div v-if="!settings.models.length" class="ai-blank">
      <p>{{ t(settings.connections.length ? 'aiSetup.needModel' : 'aiSetup.needConnection') }}</p>
      <button type="button" class="ai-btn-primary" data-testid="ai-bindings-models" @click="emit('model')">{{ t(settings.connections.length ? 'aiSettings.newModel' : 'aiSettings.newConnection') }}</button>
    </div>
    <template v-else>
      <div class="ai-route-default">
        <AppstoreOutlined class="ai-route-mark" />
        <div class="ai-route-scope">
          <strong>{{ project ? tr("项目默认模型","Project default") : tr("应用默认模型","App default") }}<span v-if="project" class="ai-scope-personal"> · {{ tr("仅我使用","Personal") }}</span></strong>
          <small v-if="project" class="ai-scope-identity" :title="[projectName,projectContext].filter(Boolean).join(' · ')">
            <span>{{ scopeLabel }}</span>
            <span>{{ projectName }}</span>
          </small>
          <small v-else>{{ tr('个人设置 · 所有项目','Personal · All projects') }}</small>
        </div>
        <select data-testid="ai-scope-default" :aria-label="tr('默认模型','Default model')" :value="current?.defaultModelProfileId ?? ''" @change="chooseDefault(($event.target as HTMLSelectElement).value)">
          <option value="">{{ project ? tr('继承应用设置','Use app settings') : tr('不设默认模型','No default') }}</option>
          <option v-for="item in settings.models" :key="item.id" :value="item.id">{{ name(item.id) }}</option>
        </select>
      </div>
      <p v-if="modelOrigin" class="ai-note is-info">{{ t('aiLibrary.assign') }} · {{ name(modelOrigin) }}</p>
      <p v-if="project && projectSource?.kind === 'online'" class="ai-note">{{ t('aiLibrary.policy') }}</p>
      <p v-if="projectSource && !projectKey" class="ai-note is-warn">{{ t('aiLibrary.projectUnavailable') }}</p>
      <p v-if="stale" class="ai-note is-warn">{{ t("aiLibrary.changed") }}</p>
      <div class="ai-card-head">
        <strong>{{ tr('按用途指定','By feature') }}</strong><span class="ai-head-spacer"></span>
        <button type="button" data-testid="ai-reset-assignments" class="ai-btn-ghost" @click="resetGroup"><ReloadOutlined />{{ project ? tr('全部继承','Reset all') : tr('全部跟随默认','Use default for all') }}</button>
      </div>
      <div class="ai-route-table">
        <div class="ai-route-row ai-route-labels">
          <span>{{ t('aiSettings.purpose') }}</span><span>{{ project ? tr('项目设置','Project assignment') : tr('模型选择','Model selection') }}</span>
          <span>{{ tr('生效模型','Effective model') }}</span>
        </div>
        <div v-for="row in active" :key="row.use" class="ai-route-row ai-binding" :class="{ 'is-target': row.use === suggestedPurpose }">
          <label :for="'use-' + row.use" class="ai-route-label"><component :is="icons[row.use]" />{{ usageLabel(row.use,en) }}</label>
          <div class="ai-route-choice">
            <select :id="'use-' + row.use" :value="selected(row.use) ?? ''" :data-testid="(project ? 'ai-project-' : 'ai-binding-') + row.use"
              :disabled="project && draft.device.assignments[row.use] === null"
              @change="choose(row.use, ($event.target as HTMLSelectElement).value)">
              <option value="">{{ selected(row.use) === null ? tr('已停用','Disabled') : inherited }}</option>
              <option v-for="item in settings.models" :key="item.id" :value="item.id">{{ name(item.id) }}</option>
            </select>
            <button v-if="modelOrigin && selected(row.use)!==modelOrigin" type="button" :data-testid="'ai-assign-'+row.use" @click="choose(row.use,modelOrigin)">{{ t('aiLibrary.assign') }}</button>
          </div>
          <div class="ai-route-actual">
            <div class="ai-route-model" :title="name(row.modelProfileId) + ' · ' + row.sourceName">
              <CheckCircleOutlined v-if="selected(row.use) && !row.disabled" />
              <PartitionOutlined v-else-if="row.modelProfileId" />
              <span>{{ row.disabled ? tr('已停用','Disabled') : short(row.modelProfileId) }}</span>
              <small v-if="row.modelProfileId">{{ row.sourceName }}</small>
            </div>
            <button v-if="row.missing" type="button" class="ai-btn-ghost" :data-testid="'ai-key-'+row.use" @click="emit('connection',row.missing.id)">{{ t('aiSettings.credential.'+row.missing.credentialState) }}</button>
            <details class="ai-route-menu">
              <summary :aria-label="usageLabel(row.use,en)+' · '+t('aiLibrary.more')">•••</summary>
              <div>
                <button v-if="row.modelProfileId" type="button" :data-testid="'ai-go-model-'+row.use" @click="emit('model',row.modelProfileId)">{{ t('aiSetup.viewModel') }}</button>
                <button v-if="row.modelProfileId" type="button" :data-testid="'ai-budget-'+row.use" :disabled="dirty" @click="emit('budget',row.modelProfileId,wirePurpose(row.use),row.use,project)">{{ t('aiSetup.nav.budgets') }}</button>
                <button v-if="selected(row.use)===null" type="button" @click="choose(row.use)">{{ inherited }}</button>
                <button v-else-if="!project && !dirty && row.modelProfileId && wirePurpose(row.use)===row.use" type="button" :data-testid="'ai-unbind-'+row.use" @click="emit('unbind',wirePurpose(row.use))">{{ t("aiMaintenance.unbound") }}</button>
                <button v-else-if="!project && row.modelProfileId" type="button" @click="scope().assignments[row.use]=null">{{ tr('停用','Disable') }}</button>
              </div>
            </details>
          </div>
          <div v-if="row.use==='assertion-suggestion' && current?.extraction" class="ai-route-split">
            {{ tr('响应提取保留旧配置','Previous extraction setting') }} · {{ name(applied('extract').modelProfileId) }}
            <button type="button" class="ai-btn-ghost" data-testid="ai-merge-extraction" @click="delete scope().extraction">{{ tr('改用断言模型','Use assertion model') }}</button>
          </div>
        </div>
      </div>
      <div class="ai-route-footer">
        <span v-if="dirty" class="ai-capsule is-warn">{{ t("ai.unsavedDraft") }}</span>
        <span class="ai-head-spacer"></span>
        <button type="button" class="ai-btn-ghost" data-testid="ai-bindings-models" @click="emit('model')">{{ tr('管理模型','Manage models') }}</button>
        <button v-if="dirty" type="button" data-testid="ai-bindings-cancel" @click="discard">{{ t('common.cancel') }}</button>
        <button v-if="dirty" type="button" class="ai-btn-primary" :data-testid="saveSelector" :disabled="stale" @click="saveDrafts">{{ t('aiSettings.saveModel') }}</button>
      </div>
    </template>
  </section>
</template>
