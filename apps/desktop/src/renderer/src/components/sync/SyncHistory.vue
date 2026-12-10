<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { AimOutlined, InboxOutlined, RollbackOutlined } from '@ant-design/icons-vue';
import type { SyncHistoryEntry } from '@apicc/core/sync/shared';
import { utcTime, shortIdentity } from './presentation.js';
const props = defineProps<{ entries: SyncHistoryEntry[]; search?: string; disabled?: boolean }>();
const emit = defineEmits<{ rollback: [entry: SyncHistoryEntry]; locate: [entry: SyncHistoryEntry] }>();
const { t, locale } = useI18n(); const confirming = ref('');
const kindFilter = ref<'all' | 'apply' | 'rollback'>('all');
const rows = computed(() => props.entries.filter(h => (kindFilter.value === 'all' || h.operationKind === kindFilter.value) && (!props.search || [h.sourceId, h.actor.name, h.operationKind, h.id].join(' ').toLowerCase().includes(props.search.toLowerCase()))).slice().reverse());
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
    <ol v-else class="sync-history">
      <li v-for="entry in rows" :key="entry.id">
        <div class="sync-history-main">
          <span class="sync-pill" :class="entry.operationKind === 'apply' ? 'is-pass' : 'is-warn'">{{ t(entry.operationKind === 'apply' ? 'sync.applyKind' : 'sync.rollbackKind') }}</span>
          <time class="sync-history-time" :title="String(entry.createdAtMs)">{{ utcTime(entry.createdAtMs) }}</time>
          <span class="sync-history-actor">{{ entry.actor.name }}</span>
          <span class="sync-history-cell" :title="entry.sourceId">{{ t('sync.sourceId') }} <span class="sync-mono">{{ shortIdentity(entry.sourceId) }}</span></span>
          <span class="sync-history-cell" :title="entry.before.definitionRevision + ' → ' + entry.after.definitionRevision">{{ t('sync.definition') }} <span class="sync-mono">{{ shortIdentity(entry.before.definitionRevision) }} → {{ shortIdentity(entry.after.definitionRevision) }}</span></span>
          <span class="sync-history-cell sync-num">{{ t('sync.contentSize') }} {{ count(entry.rollback.beforeContent.bytes) }} → {{ count(entry.rollback.afterContent.bytes) }} {{ t('sync.bytes') }}</span>
        </div>
        <div class="sync-row-actions">
          <button type="button" :disabled="disabled" @click="confirming = entry.id"><RollbackOutlined /> {{ t('sync.rollback') }}</button>
          <button type="button" @click="emit('locate', entry)"><AimOutlined /> {{ t('sync.diff') }}</button>
        </div>
        <details class="sync-advanced"><summary>{{ t('sync.advanced') }}</summary>
          <dl class="sync-key-values">
            <dt>{{ t('sync.history') }}</dt><dd class="sync-mono">{{ entry.id }}</dd>
            <dt>{{ t('sync.intent') }}</dt><dd class="sync-mono">{{ entry.intentId }}</dd>
            <dt>{{ t('sync.definition') }}</dt><dd class="sync-mono">{{ entry.before.definitionRevision }} → {{ entry.after.definitionRevision }}</dd>
          </dl>
        </details>
        <div v-if="confirming === entry.id" class="sync-confirm">
          <p>{{ t('sync.rollbackConfirm') }}</p>
          <div class="sync-confirm-actions">
            <button type="button" class="is-danger" :disabled="disabled" @click="emit('rollback', entry); confirming = ''">{{ t('sync.rollback') }}</button>
            <button type="button" @click="confirming = ''">{{ t('sync.close') }}</button>
          </div>
        </div>
      </li>
    </ol>
  </section>
</template>
