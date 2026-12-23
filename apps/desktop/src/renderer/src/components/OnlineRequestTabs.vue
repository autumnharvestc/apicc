<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import ContainerTabs from "./ContainerTabs.vue";
import { settingsKey } from "../stores/containerSettings.js";
import { useI18n } from 'vue-i18n';
import { CloseOutlined, EditOutlined, PlusOutlined, UnorderedListOutlined } from '@ant-design/icons-vue';
import { Button as AButton, Modal as AModal } from 'ant-design-vue';
import type { createOnlineStore, OnlineEditorBuffer } from '../stores/online.js';
import { hasOnlineEditorDrafts } from '../stores/assetDrafts.js';
import ActionMenu from './ActionMenu.vue';

type NewRequestDraft = { id: string; name: string; busy: boolean; pending: unknown; readonly dirty: boolean };
type RequestTab = { key: string; title: string; method: string; dirty: boolean; blocked: boolean } & (
  { kind: 'saved'; source: OnlineEditorBuffer } | { kind: 'draft'; source: NewRequestDraft }
);
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
  draft?: NewRequestDraft;
  drafts?: readonly NewRequestDraft[];
  draftScope?: string;
  showingDraft: boolean;
  writable: boolean;
}>();
const emit = defineEmits<{ select: [path: string]; 'new-request': []; 'show-draft': [id: string, scope: string]; 'close-draft': [id: string, scope: string]; empty: [scope: string] }>();
const { t, locale } = useI18n();
const settings = inject(settingsKey, undefined);
const session = computed(() => props.online.activeWorkspaceId ? props.online.sessions[props.online.activeWorkspaceId] : undefined);
const scope = computed(() => props.draftScope ?? JSON.stringify(props.online.execution.context));
const displayedDrafts = computed(() => props.drafts ?? (props.draft ? [props.draft] : []));
const activeKey = computed(() => props.showingDraft ? props.draft?.id : props.online.editorPath);
const tabs = computed<RequestTab[]>(() => {
  const context = props.online.execution.context;
  const owner = session.value;
  if (!context || !owner || context.scope.workspaceId !== props.online.activeWorkspaceId
    || owner.ownerId && owner.ownerId !== context.ownerId
    || owner.baseUrl && context.serverId !== `${owner.baseUrl.replace(/\/$/, '')}/api/v1`) return [];
  const result: RequestTab[] = [];
  for (const [key, slot] of Object.entries(owner.buffers)) {
    if (!key.startsWith(context.scope.projectId + '/') || slot.kind !== 'api' || !slot.api) continue;
    const { request, metadata } = slot.api.contract;
    result.push({ kind: 'saved', source: slot, key, title: metadata.name, method: request.protocol === 'http' ? request.method : '',
      dirty: hasOnlineEditorDrafts(slot), blocked: props.online.saving || slot.loading || props.online.execution.hasUnresolvedAssetWrite({
        ...context.scope, ownerId: context.ownerId, baseUrl: owner.baseUrl ?? props.online.activeBaseUrl ?? undefined,
      }, key) });
  }
  displayedDrafts.value.forEach((draft, index) => {
    const title = draft.name.trim() || t('requestTabs.freeName') + (displayedDrafts.value.length > 1 ? ` ${index + 1}` : '');
    result.push({ kind: 'draft', source: draft, key: draft.id, title, method: '', dirty: draft.dirty, blocked: draft.busy || !!draft.pending });
  });
  return result;
});
const METHOD_TONES: Record<string, string> = {
  GET: 'tone-get', POST: 'tone-post', PUT: 'tone-put', PATCH: 'tone-patch', DELETE: 'tone-delete',
};
const list = ref<HTMLElement>();
const overflow = ref(false);
const menuItems = computed(() => tabs.value.map(tab => ({
  key: tab.key, checked: activeKey.value === tab.key,
  label: [tab.method, tab.title, tab.dirty ? t('tabs.draft') : ''].filter(Boolean).join(' · '),
})));

function updateStrip() {
  const viewport = list.value;
  if (!viewport) return;
  // The menu occupies space only while the tabs overflow the full strip.
  const menu = viewport.parentElement?.querySelector<HTMLElement>('.menu-trigger');
  const reserved = menu ? menu.offsetWidth + (parseFloat(getComputedStyle(viewport.parentElement!).columnGap) || 0) : 0;
  overflow.value = viewport.scrollWidth > viewport.clientWidth + reserved;
  const active = viewport.querySelector<HTMLElement>('.request-tab-entry.active');
  if (!active || viewport.scrollWidth <= viewport.clientWidth) return;
  const bounds = viewport.getBoundingClientRect();
  const item = active.getBoundingClientRect();
  if (item.left < bounds.left) viewport.scrollLeft += item.left - bounds.left;
  else if (item.right > bounds.right) viewport.scrollLeft += Math.min(item.right - bounds.right, item.left - bounds.left);
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  updateStrip();
  window.addEventListener('resize', updateStrip);
  if (typeof ResizeObserver !== 'undefined' && list.value) {
    observer = new ResizeObserver(updateStrip);
    observer.observe(list.value);
  }
});
onBeforeUnmount(() => {
  observer?.disconnect();
  window.removeEventListener('resize', updateStrip);
});
watch([scope, activeKey, tabs], updateStrip, { flush: 'post' });

function activate(key: string) {
  const index = tabs.value.findIndex(tab => tab.key === key);
  const tab = tabs.value[index];
  if (!tab) return;
  list.value?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus({ preventScroll: true });
  if (tab.kind === 'draft') emit('show-draft', key, scope.value);
  else emit('select', key);
  void nextTick(updateStrip);
}

function onTabKeydown(event: KeyboardEvent, index: number) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const count = tabs.value.length;
  const tab = tabs.value[index];
  if (!tab) return;
  let next;
  switch (event.key) {
    case 'ArrowLeft': next = (index + count - 1) % count; break;
    case 'ArrowRight': next = (index + 1) % count; break;
    case 'Home': next = 0; break;
    case 'End': next = count - 1; break;
    case 'Delete':
      event.preventDefault();
      if (!event.repeat) requestClose(tab);
      return;
    default: return;
  }
  event.preventDefault();
  activate(tabs.value[next]!.key);
}

const pendingClose = shallowRef<{ tab: RequestTab; version: string; origin: Element | null; afterClose?: () => void }>();
const keepButton = ref<InstanceType<typeof AButton>>();
// Capture only while a dialog is open. An edit, receipt, replacement or navigation invalidates that consent.
watch([scope, session, activeKey, () => props.online.execution.context, () => props.online.execution.view?.assets.version],
  () => { pendingClose.value = undefined; }, { flush: 'sync' });
const confirmationValid = computed(() => {
  const captured = pendingClose.value;
  if (!captured) return false;
  const current = tabs.value.find(tab => tab.key === captured.tab.key);
  return !!current && !current.blocked && current.source === captured.tab.source && JSON.stringify(current.source) === captured.version;
});
watch(confirmationValid, valid => { if (!valid) pendingClose.value = undefined; }, { flush: 'sync' });

function requestClose(rendered: RequestTab, afterClose?: () => void) {
  const tab = tabs.value.find(item => item.key === rendered.key && item.source === rendered.source);
  if (pendingClose.value || !tab || tab.blocked) return;
  if (!tab.dirty) { close(tab, afterClose); return; }
  pendingClose.value = { tab, version: JSON.stringify(tab.source), origin: document.activeElement, afterClose };
  void nextTick(() => keepButton.value?.$el.focus({ preventScroll: true }));
}
function requestActiveDraftClose(afterClose: () => void) {
  const tab = tabs.value.find(item => item.key === activeKey.value);
  if (tab?.kind === 'draft' && tab.source === props.draft) requestClose(tab, afterClose);
}
defineExpose({ requestActiveDraftClose });
function cancelClose() {
  const origin = pendingClose.value?.origin;
  pendingClose.value = undefined;
  void nextTick(() => {
    if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
  });
}
function confirmClose() {
  const captured = pendingClose.value;
  if (!captured || !confirmationValid.value) return;
  pendingClose.value = undefined;
  close(captured.tab, captured.afterClose);
}
function close(tab: RequestTab, afterClose?: () => void) {
  const owner = session.value;
  const current = tabs.value.find(item => item.key === tab.key);
  if (!owner || !current || current.source !== tab.source || current.blocked) return;
  if (tab.kind === 'draft') emit('close-draft', tab.key, scope.value);
  else {
    const saved = tabs.value.filter(item => item.kind === 'saved');
    const index = saved.findIndex(item => item.key === tab.key);
    const next = saved[index + 1] ?? saved[index - 1];
    props.online.execution.discardDraftFeedback(tab.source);
    delete owner.buffers[tab.key];
    if (owner.activeEditorPath === tab.key) {
      owner.activeEditorPath = null;
      if (!props.showingDraft) {
        const draft = props.draft ?? displayedDrafts.value[0];
        if (next) emit('select', next.key);
        else if (draft) emit('show-draft', draft.id, scope.value);
        else emit('empty', scope.value);
      }
    }
  }
  if (afterClose) afterClose();
  else void nextTick(() => {
    const active = list.value?.querySelector<HTMLElement>('[aria-selected="true"]');
    (active ?? list.value?.parentElement?.querySelector<HTMLElement>('.request-tab-new'))?.focus({ preventScroll: true });
  });
}
</script>

<template>
  <nav class="request-tabs" data-testid="online-request-tabs" :aria-label="t('requestTabs.title')">
    <div ref="list" class="request-tab-list" role="tablist" :aria-label="t('requestTabs.title')">
      <div v-for="(tab, index) in tabs" :key="tab.key" class="request-tab-entry" :class="{ active: !settings?.active.value && activeKey === tab.key }">
        <button type="button" role="tab" class="request-tab" :aria-selected="!settings?.active.value && activeKey === tab.key" :tabindex="activeKey === tab.key ? 0 : -1"
          :title="tab.title" :aria-label="menuItems[index]?.label" :data-testid="tab.kind === 'draft' ? `online-request-draft-${tab.key}` : undefined"
          @click="activate(tab.key)" @keydown="onTabKeydown($event, index)">
          <span v-if="tab.method" class="request-tab-method" :class="METHOD_TONES[tab.method] ?? 'tone-other'">{{ tab.method }}</span>
          <span class="request-tab-name">{{ tab.title }}</span><EditOutlined v-if="tab.dirty" class="request-tab-dirty" />
        </button>
        <button type="button" class="request-tab-close" :aria-label="t('common.close') + ' ' + tab.title"
          :tabindex="activeKey === tab.key ? 0 : -1" :disabled="tab.blocked" @click="requestClose(tab)"><CloseOutlined /></button>
      </div>
      <ContainerTabs />
    </div>
    <ActionMenu v-if="overflow" :key="scope" test-id="online-request-list" :label="locale === 'zh-CN' ? '已打开的请求' : 'Open requests'"
      :items="menuItems" @select="activate"><UnorderedListOutlined /></ActionMenu>
    <button type="button" class="request-tab-new" :disabled="!writable" @click="emit('new-request')"><PlusOutlined /> {{ t('requestTabs.newFree') }}</button>
    <a-modal v-if="pendingClose" open :width="400" @cancel="cancelClose">
      <template #title><span class="close-title" data-testid="online-request-close-title">{{ t('common.close') }} {{ pendingClose.tab.title }}</span></template>
      {{ locale === 'zh-CN' ? '关闭后，该请求未保存的修改将丢失。' : 'Closing this request will discard its unsaved changes.' }}
      <template #footer>
        <a-button ref="keepButton" type="primary" autofocus data-testid="dialog-cancel" @click="cancelClose">{{ t('online.conflictDiscard') }}</a-button>
        <a-button danger data-testid="dialog-confirm" @click="confirmClose">{{ t('common.discardClose') }}</a-button>
      </template>
    </a-modal>
  </nav>
</template>

<style scoped>
.close-title { overflow-wrap: anywhere; }
.request-tabs { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 38px; flex: none; padding: 4px 10px; border-bottom: 1px solid var(--border); background: var(--workbench-topbar); }
.request-tab-list { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.request-tab-list::-webkit-scrollbar { display: none; }
.request-tab-entry { display: inline-flex; align-items: center; flex: none; min-width: 0; max-width: min(240px, 100%); border-radius: var(--radius-sm); transition: background var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std); }
.request-tab-entry:hover { background: var(--hover); }
.request-tab-entry.active { background: var(--bg); box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--border); }
.request-tab { display: flex; align-items: center; gap: 6px; min-width: 0; height: 28px; padding: 0 4px 0 8px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--text-muted); cursor: pointer; font: inherit; font-size: 12px; font-weight: 500; transition: color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std); }
.request-tab:hover:not(:disabled) { background: transparent; color: var(--text); }
.request-tab-entry.active .request-tab { color: var(--text); font-weight: 600; }
.request-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.request-tab-method { flex: none; display: inline-flex; align-items: center; height: 16px; padding: 0 5px; border-radius: var(--radius-xs); font-family: var(--font-mono); font-size: 10px; font-weight: 600; line-height: 1; letter-spacing: .02em; }
.tone-get { color: var(--workbench-method-get); background: color-mix(in srgb, var(--workbench-method-get) 14%, var(--bg)); }
.tone-post { color: var(--workbench-method-post); background: color-mix(in srgb, var(--workbench-method-post) 16%, var(--bg)); }
.tone-put { color: var(--workbench-method-put); background: color-mix(in srgb, var(--workbench-method-put) 14%, var(--bg)); }
.tone-patch { color: var(--workbench-method-patch); background: color-mix(in srgb, var(--workbench-method-patch) 16%, var(--bg)); }
.tone-delete { color: var(--workbench-method-delete); background: color-mix(in srgb, var(--workbench-method-delete) 14%, var(--bg)); }
.tone-other { color: var(--text-muted); background: var(--subtle); }
.request-tab-dirty { color: var(--accent); font-size: 11px; }
.request-tab-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; margin-inline-end: 4px; padding: 0; border: 0; border-radius: var(--radius-xs); background: transparent; color: var(--text-muted); cursor: pointer; font-size: 9px; opacity: 0; transition: opacity var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
.request-tab-entry:hover .request-tab-close, .request-tab-entry:focus-within .request-tab-close, .request-tab-entry.active .request-tab-close { opacity: .7; }
.request-tab-close:hover:not(:disabled) { opacity: 1; background: var(--active); color: var(--text); }
.request-tab-close:disabled { opacity: .25; cursor: not-allowed; }
@media (hover: none) { .request-tab-close { opacity: .7; } }
.request-tab:focus-visible, .request-tab-close:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.request-tab-new { flex: none; display: inline-flex; align-items: center; gap: 4px; height: 28px; border: 1px dashed var(--border-strong); border-radius: var(--radius-sm); padding: 0 10px; background: transparent; color: var(--text-muted); cursor: pointer; font: inherit; font-size: 12px; transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std); }
.request-tab-new:hover:not(:disabled) { border-style: solid; border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.request-tab-new:disabled { opacity: .5; cursor: not-allowed; }
</style>
