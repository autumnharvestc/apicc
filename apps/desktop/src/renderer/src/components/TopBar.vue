<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { projectSessionKey } from "../stores/localIdentity.js";
import { useI18n } from "vue-i18n";
import { Drawer as ADrawer } from "ant-design-vue";
import { ExclamationCircleOutlined, SearchOutlined, SettingOutlined } from "@ant-design/icons-vue";
import type { ApiccApi } from "../../../shared/types.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import type { createOnlineStore } from "../stores/online.js";
import type { createPluginsStore } from "../stores/plugins.js";
import type { createTabsStore } from "../stores/tabs.js";
import ThemeLanguageToggle from "./ThemeLanguageToggle.vue";
import ProjectTabs from "./ProjectTabs.vue";
import ApplicationSettings from "./ApplicationSettings.vue";
import NetworkSettings from "./NetworkSettings.vue";
import appIcon from "../../../../build/icon.png";

const props = defineProps<{
  workspace: ReturnType<typeof useWorkspaceStore>;
  api: ApiccApi;
  online: ReturnType<typeof createOnlineStore>;
  plugins: ReturnType<typeof createPluginsStore>;
  tabs: ReturnType<typeof createTabsStore>;
  reportError: (e: unknown) => void;
  forSuggestion?: boolean;
  suggestionPurpose?: import("../stores/ai.js").AiStore["businessPurpose"];
  ai?: import("../stores/ai.js").AiStore;
}>();
const emit = defineEmits<{ "open-palette": []; "network-state":[key:string,dirty:boolean,busy:boolean] }>();
const { t } = useI18n();

const settings = ref<InstanceType<typeof ApplicationSettings>>();
const networkOpen = ref(false);
let networkIntent = 0;
const networkTarget = ref<{ id: string; intent: number }>();
let networkOrigin: HTMLElement | null = null;
function restoreNetworkOrigin(open:boolean) {
  if (!open) {
    const target = networkOrigin?.isConnected ? networkOrigin : document.querySelector<HTMLElement>('[data-testid="project-tools"]');
    target?.focus({preventScroll:true});
    networkOrigin = null;
  }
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
  openNetwork(id = "") {
    if (!activeLocalProjectTab.value) return false;
    networkOrigin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    networkTarget.value = {id, intent:++networkIntent};
    networkOpen.value = true;
    return true;
  },
  settingsDirty: () => !!settings.value?.dirty,
  discardNetwork() {
    const id = activeLocalProjectTab.value?.tabId;
    if (id) networkReset.value[id] = (networkReset.value[id] ?? 0) + 1;
  },
});
watch(() => activeLocalProjectTab.value?.tabId, () => { networkOpen.value = false; networkTarget.value = undefined; }, {flush:"sync"});
const workspaceContext = ref<"local" | "online">(props.online.activeWorkspace ? "online" : "local");
watch(() => props.workspace.root, () => { workspaceContext.value = "local"; }, { flush: "sync" });
watch(() => props.online.activeWorkspace?.id, (id) => { workspaceContext.value = id ? "online" : "local"; }, { flush: "sync" });
watch(() => props.tabs.activeTab, (tab) => {
  if (tab) workspaceContext.value = tab.workspaceRef.kind;
}, { flush: "sync", immediate: true });
const workspaceName = computed(() => {
  const active = props.tabs.activeTab;
  if (active && "projectLocator" in active) return activeLocalProjectTab.value ? props.workspace.name || active.workspaceRef.dir : active.workspaceRef.dir;
  if (active) {
    if (props.tabs.isProtected(active)) return t("tabs.protectedWorkspace");
    const ref=active.workspaceRef;
    return props.online.activeWorkspace?.id===ref.workspaceId && ref.baseUrl===props.online.activeBaseUrl &&
      ref.ownerId===props.online.user?.id && !props.online.sessionLocked ? props.online.activeWorkspace.name : ref.name;
  }
  const onlineName=props.online.activeWorkspace && (props.online.sessionLocked || !props.online.loggedIn)
    ? t("tabs.protectedWorkspace") : props.online.activeWorkspace?.name;
  return (workspaceContext.value==="online" ? onlineName : props.workspace.name)
    || props.workspace.name || onlineName || t("topbar.noWorkspace");
});
const showLocalProblems = computed(() => props.workspace.problems.length > 0
  && (activeLocalProjectTab.value !== null || (!props.tabs.activeTab && workspaceContext.value === "local")));
const hasNativeMenu = typeof window.apicc?.showApplicationMenu === "function";
const nativeOverlay = window.apicc?.windowsTitleBarOverlay === true;
let lastEditor: HTMLElement | null = null;


function rememberEditor(event: FocusEvent) {
  if (event.target instanceof HTMLElement && event.target.matches("input:not([type=button]), textarea, [contenteditable=true]")) {
    lastEditor = event.target;
  }
}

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
    <img class="app-icon" :src="appIcon" alt="ApiTern" width="24" height="24" draggable="false" />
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
      <button ref="settingsTrigger" type="button" class="topbar-button" data-testid="settings-toggle" :title="t('settings.title')" :aria-label="t('settings.title')" @click="settings?.open()">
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
    <ApplicationSettings ref="settings" :api="api" :online="online" :plugins="plugins" :ai="ai" :for-suggestion="forSuggestion" :suggestion-purpose="suggestionPurpose" :suggestion-task="ai?.taskSettings"
      :tab="tabs.activeTab" @closed="settingsTrigger?.focus({preventScroll:true})" />
    <a-drawer v-model:open="networkOpen" :z-index="1250" width="min(840px, 100vw)" :mask-closable="false"
      @after-open-change="restoreNetworkOrigin">
      <template #title>
        <span data-testid="project-network-title">{{t("workbench.projectNetwork")}} · {{activeLocalProjectTab?.projectName}}</span>
        <small class="local-only">{{t("quality.device")}}</small>
      </template>
      <KeepAlive v-for="tabId in localTabIds" :key="tabId + ':' + (networkReset[tabId] ?? 0)">
        <NetworkSettings v-if="activeLocalProjectTab && activeLocalProjectTab.tabId === tabId" :key="tabId"
          :project-key="projectSessionKey(activeLocalProjectTab.workspaceRef.dir,activeLocalProjectTab.projectLocator)"
          @network-state="(key,dirty,busy)=>emit('network-state',key,dirty,busy)"
          :api="api" :locator="activeLocalProjectTab.projectLocator" :target="networkTarget"
          :read-only="workspace.readOnly" :open="networkOpen" />
      </KeepAlive>
    </a-drawer>
  </header>
</template>

<style scoped>
.local-only { color:var(--text-muted); margin-inline-start:10px; font-weight:400; }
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
.app-icon { display: block; flex: none; width: 24px; height: 24px; }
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
