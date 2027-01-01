<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Modal as AModal } from "ant-design-vue";
import { SettingOutlined, ThunderboltOutlined, DatabaseOutlined, AppstoreOutlined, CloseOutlined } from "@ant-design/icons-vue";
import type { ApiccApi } from "../../../shared/types.js";
import type { AiSourceRef } from "../../../shared/ai/contract.js";
import type { ProjectTab } from "../stores/tabs.js";
import type { createOnlineStore } from "../stores/online.js";
import type { createPluginsStore } from "../stores/plugins.js";
import type { AiStore } from "../stores/ai.js";
import { useLocale } from "../i18n/bridge";
import { savePreference, themePreference } from "../theme";
import AiConfigDialog from "./AiConfigDialog.vue";
import OnlineExecutionCacheSettings from "./OnlineExecutionCacheSettings.vue";
import PluginsView from "./PluginsView.vue";

const props = defineProps<{
  api: ApiccApi;
  online: ReturnType<typeof createOnlineStore>;
  plugins: ReturnType<typeof createPluginsStore>;
  tab?: ProjectTab | null;
  ai?: AiStore;
  forSuggestion?: boolean;
  suggestionTask?: import("../ai/routing.js").AiTask;
  suggestionPurpose?: import("../stores/ai.js").AiStore["businessPurpose"];
}>();
const emit = defineEmits<{ closed: [] }>();
const { t } = useI18n();
const { locale, setLocale } = useLocale();
const icons = {general:SettingOutlined, ai:ThunderboltOutlined, cache:DatabaseOutlined, plugins:AppstoreOutlined};
type Section = keyof typeof icons;
const sections = Object.keys(icons) as Section[];
const label = (id:Section) => t(id === "ai" ? "aiSettings.title" : "quality.tabs." + id);
const section = ref<Section>("general");
const visible = ref(false), confirming = ref(false), closing = ref(false);
const pluginError = ref(false);
const cache = ref<InstanceType<typeof OnlineExecutionCacheSettings>>();
const aiForm = ref<{ dirty:boolean; busy:boolean; saveDrafts:()=>Promise<boolean>; discardDrafts:()=>void }>();
const changed = (id:Section) => (id === "ai" && !!aiForm.value?.dirty) || (id === "cache" && !!cache.value?.dirty);
const modified = computed(() => sections.filter(changed));
const dirty = computed(() => modified.value.length > 0);
const busy = computed(() => !!aiForm.value?.busy || closing.value);
const source = computed<AiSourceRef|undefined>(() => {
  const tab = props.tab;
  if (!tab) return;
  if ("projectLocator" in tab) return {kind:"local",project:{...tab.projectLocator}};
  const context = props.online.execution?.context;
  const ref = tab.workspaceRef;
  if (!context || !ref.baseUrl || !ref.ownerId || props.online.activeBaseUrl!==ref.baseUrl ||
    !props.online.loggedIn || props.online.sessionLocked || props.online.execution.projectAccessLost ||
    props.online.user?.id!==ref.ownerId || context.ownerId!==ref.ownerId ||
    context.serverId!==ref.baseUrl + "/api/v1" || context.scope.projectId!==tab.projectId ||
    context.scope.workspaceId!==ref.workspaceId || props.online.activeWorkspaceId!==ref.workspaceId) return;
  const verified = props.online.executionContext(tab.projectId);
  if (verified && verified.scope.groupId===context.scope.groupId) return {kind:"online",context};
});
const projectContext = computed(() => {
  const ref = props.tab?.workspaceRef;
  if (!ref || !source.value) return;
  const en = locale.value.startsWith("en");
  return ref.kind === "local" ? [en ? "Local" : "本地", ref.dir].join(" · ") :
    [en ? "Online" : "在线", ref.name, ref.baseUrl].filter(Boolean).join(" · ");
});
function choose(id:Section) {
  if (closing.value) return;
  section.value = id;
  if (id === "ai" && props.ai) props.ai.configDialogOpen = true;
}
function open() {
  if (visible.value) return;
  pluginError.value = false;
  visible.value = true;
  choose(props.ai?.configDialogOpen ? "ai" : "general");
}
defineExpose({ open, dirty });
watch(() => props.ai?.configDialogOpen, (active) => {
  if (active) {
    open();
    choose("ai");
  }
});
function done() {
  const returnToOrigin = props.forSuggestion;
  confirming.value = false;
  visible.value = false;
  if (props.ai) props.ai.configDialogOpen = false;
  if (!returnToOrigin) void nextTick(() => emit("closed"));
}
function requestClose() {
  if (closing.value || confirming.value) return;
  if (dirty.value) confirming.value = true;
  else if (!busy.value) done();
}
function discard() {
  if (busy.value) return;
  aiForm.value?.discardDrafts();
  cache.value?.discard();
  done();
}
async function commit() {
  if (busy.value) return;
  confirming.value = false;
  closing.value = true;
  try {
    if (changed("cache")) {
      section.value = "cache";
      if (!cache.value?.commit()) return;
    }
    if (changed("ai")) {
      section.value = "ai";
      await nextTick();
      if (!await aiForm.value?.saveDrafts()) return;
    }
    await nextTick();
    if (!dirty.value) done();
  } finally { closing.value = false; }
}
async function revealPluginHome() {
  pluginError.value = false;
  try { await props.api.openPluginsHome(); } catch { pluginError.value = true; }
}
</script>

<template>
  <a-modal v-if="visible" open :width="1200" :z-index="1250" centered :footer="null" :closable="false"
    :mask-closable="false" :keyboard="!busy && !confirming" :body-style="{padding:0,overflow:'hidden'}" @cancel="requestClose">
    <section class="settings-shell" data-testid="application-settings" :aria-label="t('applicationSettings.title')">
      <header>
        <b>ApiTern</b><span>{{t("applicationSettings.title")}}</span><span aria-hidden="true">›</span>
        <strong>{{label(section)}}</strong>
        <button type="button" class="close" data-testid="settings-close" :aria-label="t('common.close')" :disabled="busy" @click="requestClose"><CloseOutlined /></button>
      </header>
      <nav class="settings-tabs" :aria-label="t('applicationSettings.title')">
        <button v-for="item in sections" :key="item" type="button" :data-testid="'settings-'+item"
          :aria-pressed="item===section" :data-dirty="changed(item)" :disabled="item==='ai' && !ai || closing"
          :title="label(item)" @click="choose(item)">
          <component :is="icons[item]" aria-hidden="true" /><span>{{label(item)}}</span>
          <i v-if="changed(item)" :aria-label="t('applicationSettings.dirty')" />
        </button>
      </nav>
      <section v-show="section==='general'" class="pref-fields panel">
        <h3>{{t("quality.tabs.general")}}</h3>
        <label>{{t("quality.language")}}<select :value="locale" @change="setLocale(($event.target as HTMLSelectElement).value as 'zh-CN'|'en')"><option value="zh-CN">中文</option><option value="en">English</option></select></label>
        <label>{{t('app.theme')}}<select :value="themePreference" @change="savePreference(($event.target as HTMLSelectElement).value as 'system'|'light'|'dark')"><option value="system">{{t('app.themeAuto')}}</option><option value="light">{{t('app.themeLight')}}</option><option value="dark">{{t('app.themeDark')}}</option></select></label>
      </section>
      <div v-if="ai?.configDialogOpen" v-show="section==='ai'" class="ai-panel">
        <AiConfigDialog ref="aiForm" :ai="ai" embedded :for-suggestion="forSuggestion" :suggestion-purpose="suggestionPurpose" :suggestion-task="suggestionTask"
          :project-source="source" :project-context="projectContext" :project-name="source ? tab?.projectName : undefined" @close="requestClose" />
      </div>
      <div v-if="online.execution" v-show="section==='cache'" class="panel">
        <OnlineExecutionCacheSettings ref="cache" :execution="online.execution" :open="visible" />
      </div>
      <section v-show="section==='plugins'" class="panel">
        <PluginsView :plugins="plugins" />
        <a-button data-testid="plugin-folder" @click="revealPluginHome">{{t("quality.openPlugins")}}</a-button>
        <p v-if="pluginError" role="alert">{{t("quality.openIssue")}}</p>
        <details class="help"><summary>{{t("quality.pluginHelp")}}</summary>{{t("quality.pluginInstructions")}}</details>
      </section>
    </section>
    <a-modal v-if="confirming" open :z-index="1400" :mask-closable="false" :title="t('applicationSettings.confirm')" @cancel="confirming=false">
      {{ modified.map(label).join(' · ') }}
      <template #footer>
        <a-button data-testid="settings-keep" @click="confirming=false">{{t("applicationSettings.keep")}}</a-button>
        <a-button data-testid="settings-discard" danger :disabled="busy" @click="discard">{{t('common.discardChanges')}}</a-button>
        <a-button data-testid="settings-save" type="primary" :disabled="busy" @click="commit">{{t('common.save')}}</a-button>
      </template>
    </a-modal>
  </a-modal>
</template>

<style scoped>
.settings-shell { height:min(728px,calc(100dvh - 52px)); display:grid; grid-template-columns:168px minmax(0,1fr); grid-template-rows:50px minmax(0,1fr); color:var(--text); background:var(--bg); border-radius:10px; overflow:hidden; }
.settings-shell>header { grid-column:1/-1; display:flex; align-items:center; gap:12px; padding:0 14px 0 20px; border-bottom:1px solid var(--border); color:var(--text-muted); }
header b,header strong{ color:var(--text); }
header b{font-size:16px;border-right:1px solid var(--border);padding-inline-end:16px}
.close,.settings-tabs button { border:1px solid transparent;border-radius:7px;background:transparent;color:var(--text);cursor:pointer;font:inherit; }
.close{width:30px;height:30px;margin-inline-start:auto}
.close:hover,.settings-tabs button:hover{background:var(--hover)}
.settings-tabs { display:flex; flex-direction:column; gap:3px; background:var(--workbench-directory); padding:14px 9px; border-inline-end:1px solid var(--border); overflow:auto; }
.settings-tabs button { padding:9px; display:flex; align-items:center; gap:9px; text-align:start; line-height:1.4; }
.settings-tabs button[aria-pressed=true]{color:var(--accent);border-color:var(--info-border);background:var(--info-weak);font-weight:600}
.settings-tabs button i{flex:none;width:6px;height:6px;background:var(--accent);border-radius:50%;margin-inline-start:auto}
.panel,.ai-panel{padding:20px;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain}
.ai-panel{padding:0}
.panel h3{margin:0 0 18px}
.pref-fields label{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0;border-bottom:1px solid var(--border);max-width:540px}
.pref-fields select{width:min(208px,60%);color:var(--text);background:var(--bg);border:1px solid var(--border);padding:6px;border-radius:6px}
.help{margin-top:10px}.help summary{cursor:pointer}
@media(max-width:1090px){
  .settings-shell{grid-template-columns:minmax(0,1fr);grid-template-rows:44px auto minmax(0,1fr)}
  .settings-tabs{flex-direction:row;padding:4px 10px;border-bottom:1px solid var(--border);overflow:auto}
  .settings-tabs button{flex:none;padding:6px 9px;gap:5px}
  .panel{padding:14px}
}
</style>
