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

/** 方法色徽标：HTTP 方法 → 语义令牌（GET 绿 / POST 琥珀 / PUT 蓝 / PATCH 紫 / DELETE 红）。 */
const METHOD_TONES: Record<string, string> = {
  GET: 'tone-get', POST: 'tone-post', PUT: 'tone-put', PATCH: 'tone-patch', DELETE: 'tone-delete',
};
function methodOf(slot: OnlineEditorBuffer): string {
  const request = slot.api?.contract.request;
  return request && request.protocol === 'http' ? request.method : '';
}
function methodTone(slot: OnlineEditorBuffer): string {
  return METHOD_TONES[methodOf(slot)] ?? 'tone-other';
}
</script>

<template>
  <nav class="request-tabs" data-testid="online-request-tabs" :aria-label="t('requestTabs.title')">
    <div class="request-tab-list" role="tablist">
      <div v-for="[path, slot] in entries" :key="path" class="request-tab-entry" :class="{ active: !showingDraft && online.editorPath === path }">
        <button type="button" role="tab" class="request-tab" :aria-selected="!showingDraft && online.editorPath === path" :title="slot.api!.contract.metadata.name" @click="emit('select', path)">
          <span v-if="methodOf(slot)" class="request-tab-method" :class="methodTone(slot)">{{ methodOf(slot) }}</span><span class="request-tab-name">{{ slot.api!.contract.metadata.name }}</span><EditOutlined v-if="dirty(slot)" class="request-tab-dirty" />
        </button>
        <button type="button" class="request-tab-close" :aria-label="t('common.close') + ' ' + slot.api!.contract.metadata.name" :disabled="online.saving" @click="close(path)"><CloseOutlined /></button>
      </div>
      <div v-for="(item, index) in displayedDrafts" :key="item.id" class="request-tab-entry" :class="{ active: showingDraft && draft?.id === item.id }">
        <button type="button" role="tab" class="request-tab" :aria-selected="showingDraft && draft?.id === item.id" :data-testid="`online-request-draft-${item.id}`" @click="emit('show-draft', item.id, scope)"><span class="request-tab-name">{{ draftTitle(item, index) }}</span><EditOutlined class="request-tab-dirty" /></button>
        <button type="button" class="request-tab-close" :aria-label="t('common.close') + ' ' + draftTitle(item, index)" :disabled="item.busy || !!item.pending" @click="pendingDraftClose = { id: item.id, scope }"><CloseOutlined /></button>
      </div>
    </div>
    <button type="button" class="request-tab-new" :disabled="!writable" @click="emit('new-request')"><PlusOutlined /> {{ t('requestTabs.newFree') }}</button>
    <ConfirmDialog :open="!!pendingClose"
      danger :confirm-text="t('common.discardClose')" :title="t('requestTabs.closeConfirm')" @confirm="confirmClose" @cancel="pendingClose = undefined" />
    <ConfirmDialog :open="!!pendingDraftClose"
      danger :confirm-text="t('common.discardClose')" :title="t('requestTabs.closeConfirm')" @confirm="confirmDraftClose" @cancel="pendingDraftClose = undefined" />
  </nav>
</template>

<style scoped>
.request-tabs { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 38px; flex: none; padding: 4px 10px; border-bottom: 1px solid var(--border); background: var(--workbench-topbar); }
.request-tab-list { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.request-tab-list::-webkit-scrollbar { display: none; }
.request-tab-entry { display: inline-flex; align-items: center; flex: none; min-width: 0; max-width: 240px; border-radius: var(--radius-sm); transition: background var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std); }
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
