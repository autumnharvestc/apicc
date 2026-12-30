<script setup lang="ts">
import { syncActor } from './presentation.js';
import { computed, ref, watch, shallowRef, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { InboxOutlined, RollbackOutlined } from '@ant-design/icons-vue';
import type { SyncHistoryEntry } from '@apitern/core/sync/shared';
import type { SyncRollbackPreview } from '../../../../shared/synchronization.js';
import { utcTime, shortIdentity, readableReason } from './presentation.js';
const props = defineProps<{
  entries: SyncHistoryEntry[]; intentId?: string; liveSources?: string[]; search?: string; disabled?: boolean; selected?: string;
  label?: (sourceId: string) => string; epoch?: number; preview: (entry: SyncHistoryEntry) => Promise<SyncRollbackPreview>;
}>();
const emit = defineEmits<{ rollback: [entry: SyncHistoryEntry, preview: SyncRollbackPreview]; select: [id: string] }>();
const { t, te, locale } = useI18n(); const confirming = ref('');
const text = (zh: string, en: string) => locale.value === 'en' ? en : zh;
const preview = shallowRef<SyncRollbackPreview>(), error = ref('');
const fields: Record<string, [string,string]> = {
  description: ['描述', 'Description'], name: ['名称', 'Name'], request: ['请求', 'Request'], responses: ['响应', 'Responses'],
  cases: ['用例', 'Cases'], documentation: ['文档', 'Documentation'], schema: ['结构', 'Schema'], definition: ['定义', 'Definition'],
};
const field = (key: string) => fields[key]?.[locale.value === 'en' ? 1 : 0] ?? key;
let generation = 0, trigger: HTMLElement | undefined;
function dismiss(focus = true) {
  generation++; confirming.value = ''; preview.value = undefined; error.value = '';
  if (focus) void nextTick(() => trigger?.isConnected && trigger.focus());
}
async function inspect(entry: SyncHistoryEntry, event: MouseEvent) {
  dismiss(false); const token = generation;
  trigger = event.currentTarget as HTMLElement; confirming.value = entry.id;
  try { const result = await props.preview(entry); if (token === generation) preview.value = result; }
  catch (cause) {
    if (token !== generation) return;
    const code = cause instanceof Error ? cause.message.split('Error: ').at(-1)! : '';
    error.value = ['sync_history_not_found', 'SYNC_HISTORY_NOT_FOUND', 'sync_history_expired', 'SYNC_HISTORY_EXPIRED'].includes(code)
      ? text('历史已过期或已清理，请重新检查来源。', 'History expired or was removed. Check the source again.')
      : readableReason(code, t, te, locale.value);
  }
}
function openRevision(entry: SyncHistoryEntry) {
  window.dispatchEvent(new CustomEvent('apicc:revision', { detail: { sourceRef: entry.intentId } }));
}
function undo(entry: SyncHistoryEntry) {
  if (preview.value && entry.id === confirming.value && !props.disabled) emit('rollback', entry, preview.value);
  dismiss();
}
const list = ref<HTMLElement>();
async function focusIntent() {
  if (!props.intentId) return;
  kindFilter.value = 'all';
  await nextTick();
  const row = list.value?.querySelector<HTMLElement>('li[aria-current="true"]');
  row?.focus({ preventScroll: true });
  row?.scrollIntoView?.({ block: 'center' });
}
watch([() => props.intentId, () => props.entries], focusIntent);
defineExpose({ focusIntent, cancel: () => { if (!confirming.value) return false; dismiss(); return true; } });
const kindFilter = ref<'all' | 'apply' | 'rollback'>('all');
watch([kindFilter, () => props.entries, () => props.search, () => props.epoch, () => props.disabled], () => dismiss(false), { flush: 'sync' });
const rows = computed(() => props.entries.filter(h => (kindFilter.value === 'all' || h.operationKind === kindFilter.value) && (!props.search || [props.label?.(h.sourceId), h.sourceId, syncActor(h.actor,locale.value), h.operationKind, h.id,
      t(h.operationKind === 'apply' ? 'sync.applyKind' : 'sync.rollbackKind'), h.upstream.rawSha256,
      h.upstream.kind === 'git' ? h.upstream.commitOid : ''].join(' ').toLowerCase().includes(props.search.toLowerCase()))).sort((a, b) => b.createdAtMs - a.createdAtMs));
const count = (value: number) => value.toLocaleString(locale.value);
</script>
<template>
  <section class="sync-history-section">
    <div class="sync-card-head">
      <h3>{{ t('sync.history') }}</h3>
      <span class="sync-count">{{ rows.length }}</span>
      <label class="sync-filter">
        <span class="sync-sr-only">{{ t('sync.historyFilter') }}</span>
        <select v-model="kindFilter">
          <option value="all">{{ t('sync.historyAll') }}</option>
          <option value="apply">{{ t('sync.applyKind') }}</option>
          <option value="rollback">{{ t('sync.rollbackKind') }}</option>
        </select>
      </label>
    </div>
    <div v-if="!rows.length" class="sync-empty">
      <InboxOutlined class="sync-empty-icon" />
      <p>{{ t(entries.length ? 'sync.noMatchingHistory' : 'sync.noHistory') }}</p>
    </div>
    <ol v-else ref="list" class="sync-history">
      <li v-for="entry in rows" :key="entry.id" :data-intent="entry.intentId" tabindex="-1" :aria-current="entry.intentId === intentId ? 'true' : undefined">
        <div class="sync-history-main">
          <span class="sync-pill" :class="entry.operationKind === 'apply' ? 'is-pass' : 'is-warn'">{{ t(entry.operationKind === 'apply' ? 'sync.applyKind' : 'sync.rollbackKind') }}</span>
          <time class="sync-history-time" :title="String(entry.createdAtMs)">{{ utcTime(entry.createdAtMs) }}</time>
          <span class="sync-history-actor">{{ syncActor(entry.actor,locale) }}</span>
          <span class="sync-history-cell" :title="entry.sourceId">{{ label?.(entry.sourceId) ?? shortIdentity(entry.sourceId) }}</span>
          <span v-if="entry.beforeStamp.kind === 'online' && entry.afterStamp.kind === 'online'">{{ t('sync.revision') }} {{ entry.beforeStamp.assetVersion }} → {{ entry.afterStamp.assetVersion }}</span>
          <span>{{ t('sync.sourceRevision') }} {{ entry.beforeStamp.sourceRevision }} → {{ entry.afterStamp.sourceRevision }}</span>
          <span>{{ text('同步基线','Sync baseline') }} {{ entry.beforeStamp.baselineRevision }} → {{ entry.afterStamp.baselineRevision }}</span>
          <span class="sync-history-cell" :title="entry.upstream.kind === 'git' ? entry.upstream.commitOid : entry.upstream.rawSha256">
            {{ entry.upstream.kind === 'git' ? text('Git 提交','Git commit') : text('来源摘要','Source digest') }}
            {{ shortIdentity(entry.upstream.kind === 'git' ? entry.upstream.commitOid : entry.upstream.rawSha256) }}
          </span>
          <span class="sync-history-cell" :title="entry.before.definitionRevision + ' → ' + entry.after.definitionRevision">{{ t('sync.definition') }} <span class="sync-mono">{{ shortIdentity(entry.before.definitionRevision) }} → {{ shortIdentity(entry.after.definitionRevision) }}</span></span>
          <span class="sync-history-cell sync-num">{{ t('sync.contentSize') }} {{ count(entry.rollback.beforeContent.bytes) }} → {{ count(entry.rollback.afterContent.bytes) }} {{ t('sync.bytes') }}</span>
        </div>
        <div class="sync-row-actions">
          <span v-if="liveSources && !liveSources.includes(entry.sourceId)" class="sync-pill">{{ text('已解绑，仅供查看', 'Detached, read-only') }}</span>
          <button v-else-if="selected && entry.sourceId !== selected"  type="button" @click="emit('select', entry.sourceId)">{{ text('切到此来源', 'Select this source') }}</button>
          <button v-else type="button" :disabled="disabled" @click="inspect(entry, $event)"><RollbackOutlined /> {{ t('sync.rollback') }}</button>
          <button type="button" data-testid="sync-revision-link" @click="openRevision(entry)">{{ text('查看修订', 'View revision') }}</button>
        </div>
        <details class="sync-advanced"><summary>{{ t('sync.advanced') }}</summary>
          <dl class="sync-key-values">
            <dt>{{ t('sync.history') }}</dt><dd class="sync-mono">{{ entry.id }}</dd>
            <dt>{{ t('sync.intent') }}</dt><dd class="sync-mono">{{ entry.intentId }}</dd>
            <dt>{{ t('sync.definition') }}</dt><dd class="sync-mono">{{ entry.before.definitionRevision }} → {{ entry.after.definitionRevision }}</dd>
          </dl>
        </details>
        <div v-if="confirming === entry.id" class="sync-confirm">
          <p v-if="error" class="sync-alert" role="alert">{{ error }} · {{ text('请重新检查后再预览。', 'Check again before starting a new preview.') }}</p>
          <template v-else-if="preview">
            <p>{{ text('当前修订', 'Current revision') }} {{ preview.stamp.kind === 'online' ? preview.stamp.assetVersion : shortIdentity(preview.stamp.definitionRevision) }} · {{ text('已核对来源、定义和依赖', 'Source, definitions and references checked') }}</p>
            <ul><li v-for="(change, i) in preview.changes" :key="i">
              <strong>{{ change.operation === 'add' ? text('恢复','Restore') : change.operation === 'remove' ? text('删除','Delete') : text('还原','Revert') }}</strong>
              {{ change.current ?? change.restored }}<template v-if="change.current && change.restored && change.current !== change.restored"> → {{ change.restored }}</template>
              <span v-if="change.fields.length"> · {{ change.fields.map(field).join(' / ') }}</span>
            </li></ul>
            <p v-if="!preview.changes.length">{{ text('没有业务定义差异', 'No business definition changes') }}</p>
            <p>{{ t('sync.rollbackConfirm') }}</p>
          </template>
          <p v-else role="status">{{ text('正在核对来源、历史和当前依赖…', 'Checking source, history and references…') }}</p>
          <div class="sync-confirm-actions">
            <button v-if="preview" type="button" class="is-danger" :disabled="disabled" @click="undo(entry)">{{ t('sync.confirmRollback') }}</button>
            <button type="button" @click="dismiss()">{{ t('common.cancel') }}</button>
          </div>
        </div>
      </li>
    </ol>
  </section>
</template>
