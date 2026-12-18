<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from "vue";
import ContainerTabs from "./ContainerTabs.vue";
import { settingsKey } from "../stores/containerSettings.js";
import { CloseOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { useEditorStore } from "../stores/editor.js";
import type { RequestTabsStore } from "../stores/requestTabs.js";
import { apiSessionKey } from "../stores/localIdentity.js";

const props = defineProps<{
  tabs: RequestTabsStore;
  editor: ReturnType<typeof useEditorStore>;
  root: string;
  project: ProjectLocator | null;
  hasDrafts?: (tabId: string) => boolean;
}>();
const emit = defineEmits<{ (event: "new-free"): void; (event: "activate", tabId: string): void }>();
const { t } = useI18n();
const settings = inject(settingsKey, undefined);
const selected = computed(() => settings?.active.value ? "" : props.tabs.activeId);
const list = ref<HTMLElement>();

function sameProject(left: ProjectLocator, right: ProjectLocator): boolean {
  return left.workspaceId === right.workspaceId && left.groupId === right.groupId && left.projectId === right.projectId;
}

const visibleIds = computed(() => props.project ? props.tabs.order.filter((id) => {
  const tab = props.tabs.tabs[id];
  return !!tab && tab.root === props.root && sameProject(tab.project, props.project!);
}) : []);

function title(tabId: string): string {
  const tab = props.tabs.tabs[tabId];
  if (!tab) return "";
  if (tab.source.kind === "free") return props.editor.freeSessions[tabId]?.copy?.contract.metadata.name ?? t("requestTabs.freeName");
  const key = apiSessionKey(tab.root, tab.source.locator);
  return key ? props.editor.sessions[key]?.api.contract.metadata.name ?? tab.source.locator.apiId : tab.source.locator.apiId;
}

function activate(tabId: string) {
  props.tabs.activate(tabId);
  emit("activate", tabId);
}

async function close(tabId: string) {
  const wasActive = props.tabs.activeId === tabId;
  const closed = await props.tabs.close(tabId);
  if (closed && wasActive && props.tabs.activeId) emit("activate", props.tabs.activeId);
}

watch(() => props.tabs.activeId, async (tabId) => {
  await nextTick();
  const viewport = list.value;
  const active = viewport?.querySelector<HTMLElement>('[aria-selected="true"]')?.parentElement;
  if (!tabId || !active || !viewport || viewport.scrollWidth <= viewport.clientWidth) return;
  const bounds = viewport.getBoundingClientRect();
  const item = active.getBoundingClientRect();
  if (item.left < bounds.left) viewport.scrollLeft += item.left - bounds.left;
  else if (item.right > bounds.right) viewport.scrollLeft += item.right - bounds.right;
});
</script>

<template>
  <nav class="request-tabs" data-testid="request-tabs" :aria-label="t('requestTabs.title')">
    <div ref="list" class="request-tab-list" role="tablist">
      <div v-for="tabId in visibleIds" :key="tabId" class="request-tab-entry" :class="{ active: selected === tabId }">
        <button
          type="button"
          role="tab"
          class="request-tab"
          :class="{ active: selected === tabId }"
          :aria-selected="selected === tabId ? 'true' : 'false'"
          :data-testid="`request-tab-${tabId}`"
          :title="title(tabId)"
          :aria-label="hasDrafts?.(tabId) ? title(tabId) + ' · ' + t('tabs.draft') : title(tabId)"
          @click="activate(tabId)"
        >
          <span class="request-tab-name">{{ title(tabId) }}</span>
          <EditOutlined v-if="hasDrafts?.(tabId)" class="request-tab-draft" />
        </button>
        <button type="button" class="request-tab-close" :aria-label="`${t('common.close')} ${title(tabId)}`" :data-testid="`request-tab-close-${tabId}`" @click.stop="close(tabId)"><CloseOutlined /></button>
      </div>
      <ContainerTabs v-if="project" />
    </div>
    <button type="button" class="request-tab-new" data-testid="request-tab-new-free" :disabled="!project" @click="emit('new-free')"><PlusOutlined /> {{ t("requestTabs.newFree") }}</button>
  </nav>
</template>

<style scoped>
.request-tabs { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 44px; flex: none; padding: 8px 10px 0; background: var(--workbench-background); }
.request-tab-list { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.request-tab-list::-webkit-scrollbar { display: none; }
.request-tab-entry {
  display: inline-flex; align-items: center; flex: none; min-width: 0; max-width: 220px;
  border-radius: var(--radius-sm, 6px);
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-fast, 110ms) var(--ease-std, ease);
}
.request-tab-entry:hover { background: var(--hover); }
.request-tab-entry.active { background: var(--bg); box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--border); }
.request-tab { display: flex; align-items: center; gap: 6px; min-width: 0; height: 30px; padding: 0 4px 0 10px; border: 0; border-radius: var(--radius-sm, 6px); background: transparent; color: var(--text-muted); cursor: pointer; font: inherit; font-size: 12.5px; font-weight: 500; }
.request-tab-entry.active .request-tab { color: var(--text); font-weight: 600; }
.request-tab-draft { color: var(--accent); font-size: 11px; }
.request-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.request-tab-close {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; margin-inline-end: 5px; padding: 0;
  border: 0; border-radius: var(--radius-xs, 4px); background: transparent; color: var(--text-muted);
  cursor: pointer; font-size: 9px; opacity: 0;
  transition: opacity var(--dur-fast, 110ms) var(--ease-std, ease), background var(--dur-fast, 110ms) var(--ease-std, ease);
}
.request-tab-entry:hover .request-tab-close,
.request-tab-entry:focus-within .request-tab-close,
.request-tab-entry.active .request-tab-close { opacity: 0.7; }
.request-tab-close:hover { opacity: 1; background: var(--active); color: var(--text); }
@media (hover: none) { .request-tab-close { opacity: 0.7; } }
.request-tab:focus-visible, .request-tab-close:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.request-tab-new {
  flex: none; display: inline-flex; align-items: center; gap: 4px; height: 30px;
  border: 1px dashed var(--border-strong); border-radius: var(--radius-sm, 6px); padding: 0 10px;
  background: transparent; color: var(--text-muted); cursor: pointer; font: inherit; font-size: 12px;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease), border-color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.request-tab-new:hover:not(:disabled) { border-style: solid; border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.request-tab-new:disabled { opacity: .5; cursor: not-allowed; }
</style>
