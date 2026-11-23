<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { CloseOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons-vue';
import type { createOnlineStore, OnlineEditorBuffer } from '../stores/online.js';
import ConfirmDialog from './ConfirmDialog.vue';
import { hasAssetControlDrafts } from '../stores/assetDrafts.js';

type NewRequestDraft = { id: string; name: string; busy: boolean; pending: unknown };
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
  draft?: NewRequestDraft;
  drafts?: readonly NewRequestDraft[];
  draftScope?: string;
  showingDraft: boolean;
  writable: boolean;
}>();
const emit = defineEmits<{ select: [path: string]; 'new-request': []; 'show-draft': [id: string, scope: string]; 'close-draft': [id: string, scope: string]; empty: [scope: string] }>();
const { t } = useI18n();
const session = computed(() => props.online.activeWorkspaceId ? props.online.sessions[props.online.activeWorkspaceId] : undefined);
const entries = computed(() => {
  const context = props.online.execution.context;
  if (!context || session.value?.baseUrl && context.serverId !== `${session.value.baseUrl.replace(/\/$/, '')}/api/v1`) return [];
  return Object.entries(session.value?.buffers ?? {}).filter(([path, slot]) => path.startsWith(context.scope.projectId + '/') && slot.kind === 'api' && slot.api);
});
const dirty = (slot: OnlineEditorBuffer) => (!!slot.api && JSON.stringify(slot.api) !== slot.snapshot) || hasAssetControlDrafts(slot);
const pendingClose = ref<{ path: string; slot: OnlineEditorBuffer; session: NonNullable<typeof session.value> }>();
const scope = computed(() => props.draftScope ?? JSON.stringify(props.online.execution.context));
const displayedDrafts = computed(() => props.drafts ?? (props.draft ? [props.draft] : []));
const draftTitle = (draft: NewRequestDraft, index: number) => draft.name || t('requestTabs.freeName') + (displayedDrafts.value.length > 1 ? ` ${index + 1}` : '');
const pendingDraftClose = ref<{ id: string; scope: string }>();
function confirmDraftClose() {
  const captured = pendingDraftClose.value;
  pendingDraftClose.value = undefined;
  const target = displayedDrafts.value.find(draft => draft.id === captured?.id);
  if (target && captured?.scope === scope.value && !target.busy && !target.pending) emit('close-draft', target.id, captured.scope);
}
function close(path: string, force = false) {
  const owner = session.value, slot = owner?.buffers[path];
  if (!owner || !slot || props.online.saving) return;
  if (!force && dirty(slot)) { pendingClose.value = { path, slot, session: owner }; return; }
  const index = entries.value.findIndex(([key]) => key === path);
  const next = entries.value[index + 1] ?? entries.value[index - 1];
  delete owner.buffers[path];
  if (props.showingDraft) { if (owner.activeEditorPath === path) owner.activeEditorPath = null; return; }
  if (owner.activeEditorPath !== path) return;
  owner.activeEditorPath = null;
  if (next) emit('select', next[0]);
  else {
    const target = props.draft ?? displayedDrafts.value[0];
    if (target) emit('show-draft', target.id, scope.value);
    else emit('empty', scope.value);
  }
}
function confirmClose() {
  const captured = pendingClose.value;
  pendingClose.value = undefined;
  if (captured && captured.session === session.value && captured.session.buffers[captured.path] === captured.slot) close(captured.path, true);
}
</script>

<template>
  <nav class="request-tabs" data-testid="online-request-tabs" :aria-label="t('requestTabs.title')">
    <div class="request-tab-list" role="tablist">
      <div v-for="[path, slot] in entries" :key="path" class="request-tab-entry" :class="{ active: !showingDraft && online.editorPath === path }">
        <button type="button" role="tab" class="request-tab" :aria-selected="!showingDraft && online.editorPath === path" :title="slot.api!.contract.metadata.name" @click="emit('select', path)">
          <span class="request-tab-name">{{ slot.api!.contract.metadata.name }}</span><EditOutlined v-if="dirty(slot)" />
        </button>
        <button type="button" class="request-tab-close" :aria-label="t('common.close') + ' ' + slot.api!.contract.metadata.name" :disabled="online.saving" @click="close(path)"><CloseOutlined /></button>
      </div>
      <div v-for="(item, index) in displayedDrafts" :key="item.id" class="request-tab-entry" :class="{ active: showingDraft && draft?.id === item.id }">
        <button type="button" role="tab" class="request-tab" :aria-selected="showingDraft && draft?.id === item.id" :data-testid="`online-request-draft-${item.id}`" @click="emit('show-draft', item.id, scope)"><span class="request-tab-name">{{ draftTitle(item, index) }}</span><EditOutlined /></button>
        <button type="button" class="request-tab-close" :aria-label="t('common.close') + ' ' + draftTitle(item, index)" :disabled="item.busy || !!item.pending" @click="pendingDraftClose = { id: item.id, scope }"><CloseOutlined /></button>
      </div>
    </div>
    <button type="button" class="request-tab-new" :disabled="!writable" @click="emit('new-request')"><PlusOutlined /> {{ t('requestTabs.newFree') }}</button>
    <ConfirmDialog :open="!!pendingClose" :title="t('requestTabs.closeConfirm')" @confirm="confirmClose" @cancel="pendingClose = undefined" />
    <ConfirmDialog :open="!!pendingDraftClose" :title="t('requestTabs.closeConfirm')" @confirm="confirmDraftClose" @cancel="pendingDraftClose = undefined" />
  </nav>
</template>

<style scoped>
.request-tabs { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 36px; flex: none; padding: 0 8px; border-bottom: 1px solid var(--border); background: var(--workbench-topbar); }
.request-tab-list { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; overflow-x: auto; }
.request-tab-entry { display: inline-flex; align-items: center; flex: none; min-width: 0; max-width: 220px; border: 1px solid transparent; border-radius: 5px; }
.request-tab-entry.active { border-color: var(--border); background: var(--bg); box-shadow: inset 0 2px var(--accent); }
.request-tab { display: flex; align-items: center; gap: 6px; min-width: 0; height: 29px; padding: 4px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--text); cursor: pointer; font: inherit; font-size: 12px; }
.request-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.request-tab-close { flex: none; width: 26px; height: 28px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); cursor: pointer; }
.request-tab-close:hover, .request-tab-new:hover:not(:disabled) { background: var(--active-weak); }
.request-tab:focus-visible, .request-tab-close:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.request-tab-new { flex: none; border: 1px solid var(--border); border-radius: 4px; padding: 4px 8px; background: var(--bg); color: var(--text); cursor: pointer; font: inherit; font-size: 12px; }
button:disabled { opacity: .5; cursor: not-allowed; }
</style>
