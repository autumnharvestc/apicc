<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { projectSessionKey } from "../stores/localIdentity.js";
import { useI18n } from "vue-i18n";
import { Button as AButton, Drawer as ADrawer } from "ant-design-vue";
import { ExclamationCircleOutlined, SearchOutlined, SettingOutlined } from "@ant-design/icons-vue";
import type { ApiccApi } from "../../../shared/types.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import type { createOnlineStore } from "../stores/online.js";
import type { createPluginsStore } from "../stores/plugins.js";
import type { createTabsStore } from "../stores/tabs.js";
import ThemeLanguageToggle from "./ThemeLanguageToggle.vue";
import ProjectTabs from "./ProjectTabs.vue";
import PluginsView from "./PluginsView.vue";
import { useLocale } from "../i18n/bridge";
import { savePreference, themePreference } from "../theme";
import NetworkSettings from "./NetworkSettings.vue";
import OnlineExecutionCacheSettings from "./OnlineExecutionCacheSettings.vue";
import appIcon from "../../../../build/icon.png";

const props = defineProps<{
  workspace: ReturnType<typeof useWorkspaceStore>;
  api: ApiccApi;
  online: ReturnType<typeof createOnlineStore>;
  plugins: ReturnType<typeof createPluginsStore>;
  tabs: ReturnType<typeof createTabsStore>;
  reportError: (e: unknown) => void;
  ai?: import("../stores/ai.js").AiStore;
}>();
const emit = defineEmits<{ "open-palette": []; "network-state":[key:string,dirty:boolean,busy:boolean] }>();
const { t } = useI18n();

const settingsOpen = ref(false);
const {locale,setLocale}=useLocale();
const section=ref("general");
const sections=["general","network","cache","plugins"];
async function revealPluginHome(){
  try{await props.api.openPluginsHome()}catch{props.reportError(new Error(t("quality.openIssue")))}
}
const problemsOpen = ref(false);
const settingsTrigger = ref<HTMLButtonElement>();
const problemsTrigger = ref<HTMLButtonElement>();
const activeLocalProjectTab = computed(() => {
  const tab = props.tabs.activeTab;
  if (!tab || !("projectLocator" in tab) || props.workspace.root !== tab.workspaceRef.dir) return null;
  return tab;
});
const localTabIds = computed(() => (props.tabs.tabs ?? (activeLocalProjectTab.value ? [activeLocalProjectTab.value] : []))
  .filter(tab => "projectLocator" in tab).map(tab => tab.tabId));
const networkReset = ref<Record<string, number>>({});
defineExpose({
  openNetwork() {
    if (!activeLocalProjectTab.value) return false;
    section.value = "network"; settingsOpen.value = true;
    return true;
  },
  discardNetwork() {
    const id = activeLocalProjectTab.value?.tabId;
    if (id) networkReset.value[id] = (networkReset.value[id] ?? 0) + 1;
  },
});
const workspaceContext = ref<"local" | "online">(props.online.activeWorkspace ? "online" : "local");
watch(() => props.workspace.root, () => { workspaceContext.value = "local"; }, { flush: "sync" });
watch(() => props.online.activeWorkspace?.id, (id) => { workspaceContext.value = id ? "online" : "local"; }, { flush: "sync" });
watch(() => props.tabs.activeTab, (tab) => {
  if (tab) workspaceContext.value = tab.workspaceRef.kind;
}, { flush: "sync", immediate: true });
const workspaceName = computed(() => {
  const active = props.tabs.activeTab;
  if (active && "projectLocator" in active) return activeLocalProjectTab.value ? props.workspace.name || active.workspaceRef.dir : active.workspaceRef.dir;
  if (active) return props.online.activeWorkspace?.id === active.workspaceRef.workspaceId ? props.online.activeWorkspace.name : active.workspaceRef.name;
  return (workspaceContext.value === "online" ? props.online.activeWorkspace?.name : props.workspace.name)
    || props.workspace.name || props.online.activeWorkspace?.name || t("topbar.noWorkspace");
});
const showLocalProblems = computed(() => props.workspace.problems.length > 0
  && (activeLocalProjectTab.value !== null || (!props.tabs.activeTab && workspaceContext.value === "local")));
const hasNativeMenu = typeof window.apicc?.showApplicationMenu === "function";
const nativeOverlay = window.apicc?.windowsTitleBarOverlay === true;
let lastEditor: HTMLElement | null = null;
let settingsAiReturnFocus = false;

function rememberEditor(event: FocusEvent) {
  if (event.target instanceof HTMLElement && event.target.matches("input:not([type=button]), textarea, [contenteditable=true]")) {
    lastEditor = event.target;
  }
}

function openAiSettings() {
  if (!props.ai) return;
  settingsAiReturnFocus = true;
  settingsOpen.value = false;
  props.ai.configDialogOpen = true;
}

watch(() => props.ai?.configDialogOpen, (open, previous) => {
  if (open !== false || !previous || !settingsAiReturnFocus) return;
  settingsAiReturnFocus = false;
  void nextTick(() => settingsTrigger.value?.focus({ preventScroll: true }));
});

if (hasNativeMenu) {
  onMounted(() => document.addEventListener("focusin", rememberEditor));
  onBeforeUnmount(() => document.removeEventListener("focusin", rememberEditor));
}

function openApplicationMenu() {
  // Electron's native Edit roles use the focused renderer control.
  if (lastEditor?.isConnected && lastEditor.getClientRects().length > 0) lastEditor.focus({ preventScroll: true });
  void window.apicc?.showApplicationMenu?.().catch(props.reportError);
}

function restoreDrawerFocus(open: boolean, trigger: HTMLButtonElement | undefined) {
  if (open || props.ai?.configDialogOpen) return;
  const target = trigger?.isConnected ? trigger : document.querySelector<HTMLElement>('[data-testid="project-tabs"] [aria-selected="true"]');
  target?.focus({ preventScroll: true });
}
</script>

<template>
  <header class="topbar" :class="{ 'titlebar-overlay': nativeOverlay }" data-testid="topbar">
    <img class="app-icon" :src="appIcon" alt="" width="28" height="28" draggable="false" />
    <span class="workspace-name" data-testid="workspace-name" tabindex="0" :title="workspaceName">
      {{ workspaceName }}
      <span class="workspace-full-name" aria-hidden="true">{{ workspaceName }}</span>
    </span>
    <slot name="navigation" />
    <ProjectTabs class="project-navigation" :tabs="tabs" />
    <div class="topbar-tools">
      <button
        type="button"
        class="topbar-button topbar-search"
        data-testid="command-palette-open"
        :title="`${t('palette.title')} · Ctrl+K`"
        :aria-label="t('palette.title')"
        @click="emit('open-palette')"
      >
        <SearchOutlined />
        <span class="topbar-search-label">{{ t("palette.title") }}</span>
        <kbd class="topbar-search-kbd">Ctrl K</kbd>
      </button>
      <button
        v-if="showLocalProblems"
        ref="problemsTrigger"
        type="button"
        class="topbar-button workspace-problems"
        data-testid="workspace-problems"
        :title="t('topbar.workspaceProblemCount', { count: workspace.problems.length })"
        :aria-label="t('topbar.workspaceProblemCount', { count: workspace.problems.length })"
        @click="problemsOpen = true"
      >
        <ExclamationCircleOutlined /> {{ workspace.problems.length }}
      </button>
      <ThemeLanguageToggle :show-application-menu="hasNativeMenu" @application-menu="openApplicationMenu" />
      <button ref="settingsTrigger" type="button" class="topbar-button" data-testid="settings-toggle" :title="t('settings.title')" :aria-label="t('settings.title')" @click="settingsOpen = true">
        <SettingOutlined />
      </button>
    </div>
    <a-drawer v-model:open="problemsOpen" :title="t('workspace.problems')" width="min(560px, 100vw)" @after-open-change="restoreDrawerFocus($event, problemsTrigger)">
      <ul class="problem-list">
        <li v-for="(problem, index) in workspace.problems" :key="index">
          <div>{{ problem.message }}</div>
          <small>{{ problem.file }}</small>
        </li>
      </ul>
    </a-drawer>
    <a-drawer v-model:open="settingsOpen" :title="t('settings.title')" width="min(560px, 100vw)" data-testid="settings-drawer" @after-open-change="restoreDrawerFocus($event, settingsTrigger)">
      <nav class="settings-tabs" :aria-label="t('settings.title')">
        <button v-for="item in sections" :key="item" type="button" :data-testid="'settings-'+item" :aria-pressed="item===section" @click="section=item">{{t("quality.tabs."+item)}}</button>
        <button v-if="ai" type="button" data-testid="settings-ai" @click="openAiSettings">{{ t("aiSettings.title") }} ↗</button>
      </nav>
      <section v-show="section==='general'" class="pref-fields">
        <label>{{t("quality.language")}}<select :value="locale" @change="setLocale(($event.target as HTMLSelectElement).value as 'zh-CN'|'en')"><option value="zh-CN">中文</option><option value="en">English</option></select></label>
        <label>{{t('app.theme')}}<select :value="themePreference" @change="savePreference(($event.target as HTMLSelectElement).value as 'system'|'light'|'dark')"><option value="system">{{t('app.themeAuto')}}</option><option value="light">{{t('app.themeLight')}}</option><option value="dark">{{t('app.themeDark')}}</option></select></label>
      </section>
      <section v-show="section==='plugins'">
        <PluginsView :plugins="plugins" />
        <a-button data-testid="plugin-folder" @click="revealPluginHome">{{t("quality.openPlugins")}}</a-button>
        <details class="help"><summary>{{t("quality.pluginHelp")}}</summary>{{t("quality.pluginInstructions")}}</details>
      </section>
      <OnlineExecutionCacheSettings v-show="section==='cache'" v-if="online.execution" :execution="online.execution" :open="settingsOpen" />
      <section v-show="section==='network'">
        <h3 v-if="activeLocalProjectTab">{{ workspace.findProject?.(activeLocalProjectTab.projectLocator)?.label??activeLocalProjectTab.projectLocator.projectId }}</h3>
        <p v-else role="status">{{t("quality.networkScope")}}</p>
        <!-- Evict only the closed project's form. A reopened project starts a new tab lifetime. -->
        <KeepAlive v-for="tabId in localTabIds" :key="tabId + ':' + (networkReset[tabId] ?? 0)"><NetworkSettings
        v-if="activeLocalProjectTab && activeLocalProjectTab.tabId === tabId"
        :key="tabId"
        :project-key="projectSessionKey(activeLocalProjectTab.workspaceRef.dir,activeLocalProjectTab.projectLocator)"
        @network-state="(key,dirty,busy)=>emit('network-state',key,dirty,busy)"
        :api="api"
        :locator="activeLocalProjectTab.projectLocator"
        :read-only="workspace.readOnly"
        :open="settingsOpen"
      /></KeepAlive></section>
    </a-drawer>
  </header>
</template>

<style scoped>
.settings-tabs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:16px;border-bottom:1px solid var(--border)}
.settings-tabs button{padding:8px 10px;background:transparent;border:none;border-bottom:2px solid transparent;font:inherit;color:var(--text-muted);cursor:pointer}
.settings-tabs button[aria-pressed=true]{color:var(--accent);border-color:var(--accent)}
.pref-fields label{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.pref-fields select{width:180px;color:var(--text);background:var(--bg);border:1px solid var(--border);padding:6px;border-radius:6px}
.help{margin-top:10px}.help summary{cursor:pointer}
.topbar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  height: max(48px, env(titlebar-area-height, 0px));
  flex: none;
  box-sizing: border-box;
  padding: 0 10px;
  padding-left: calc(10px + env(titlebar-area-x, 0px));
  padding-right: calc(10px + max(0px, 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)));
  border-bottom: 1px solid var(--border);
  background: var(--workbench-topbar);
  color: var(--text);
}
.topbar.titlebar-overlay { app-region: drag; -webkit-app-region: drag; }
.app-icon { display: block; flex: none; width: 24px; height: 24px; border-radius: 6px; }
.workspace-name {
  flex: 0 1 152px;
  min-width: 0;
  max-width: 200px;
  box-sizing: border-box;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4px 8px;
  border-radius: var(--radius-sm, 6px);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}
.workspace-name:hover { background: var(--hover); }
.workspace-full-name {
  display: none;
  position: fixed;
  z-index: 1100;
  inset: max(48px, env(titlebar-area-height, 0px)) auto auto calc(40px + env(titlebar-area-x, 0px));
  width: max-content;
  max-width: calc(100vw - 50px);
  max-height: calc(100vh - max(48px, env(titlebar-area-height, 0px)) - 8px);
  box-sizing: border-box;
  overflow: auto;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  background: var(--bg);
  color: var(--text);
  font-weight: 400;
  white-space: normal;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.workspace-name:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.workspace-name:focus-visible .workspace-full-name { display: block; }
.project-navigation { flex: 1 1 auto; min-width: 0; }
.topbar-tools { display: flex; align-items: center; gap: 2px; flex: none; app-region: no-drag; -webkit-app-region: no-drag; }
.topbar-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 32px;
  height: 32px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.topbar-button:hover { background: var(--hover); color: var(--text); }
.topbar-button:focus-visible { outline-offset: -2px; }
.topbar-search {
  width: auto;
  min-width: 0;
  height: 30px;
  margin-inline-end: 6px;
  padding: 0 8px 0 10px;
  border-color: var(--border);
  background: var(--bg);
  font-size: 13px;
  box-shadow: var(--shadow-xs);
}
.topbar-search:hover { border-color: var(--border-strong); background: var(--bg); }
.topbar-search-label { color: var(--text-muted); font-size: 12px; }
.topbar-search-kbd {
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-radius: var(--radius-xs, 4px);
  background: var(--subtle);
  color: var(--text-subtle);
  font: 500 10px/1.4 var(--font-mono, monospace);
}
.workspace-problems { color: var(--fail); }
.problem-list { padding-inline-start: 18px; overflow-wrap: anywhere; }
.problem-list li + li { margin-top: 8px; }
@media (max-width: 1023px) {
  .workspace-name { max-width: 132px; }
  .topbar-search-label { display: none; }
}
@media (max-width: 759px) {
  .topbar { gap: 6px; }
  .workspace-name { max-width: 96px; }
  .topbar-search-kbd { display: none; }
}
@media (forced-colors: active) { .topbar-button { border-color: ButtonText; } }
</style>
