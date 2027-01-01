<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AiEvidence } from '@apitern/core';
import { aiFactRows, aiFactTitle, aiSafeFact } from '../../ai/presentation.js';

const props = defineProps<{ ids: readonly string[]; facts?: readonly AiEvidence[]; expanded?: boolean }>();
const { t, locale } = useI18n();
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const text = (v: unknown) => typeof v === 'string' ? v : '';

// Use the approved projection only. A later editor or another candidate can
// refer to the same API with different content.
function contractRows(fact: AiEvidence) {
  if (fact.state !== 'collected' || !aiSafeFact(fact)) return aiFactRows(fact, t);
  const value = object(fact.value), request = object(value.request);
  const statuses = Array.isArray(value.responses) ? value.responses.map(r => {
    const item = object(r);
    return text(item.status) || text(object(item.definition).status);
  }).filter(Boolean) : [];
  const rows = [
    { label: t('ai.selectedSource'), value: text(value.name) },
    { label: t('ai.factFields.method'), value: text(request.method) || text(request.protocol) },
    { label: t('ai.path'), value: text(request.path).split(/[?#]/, 1)[0] },
    { label: locale.value.startsWith('en') ? 'Response status' : '响应状态', value: [...new Set(statuses)].join(', ') },
  ].filter(row => row.value);
  return rows;
}

const entries = computed(() => [...new Set(props.ids)].map(id => {
  const fact = props.facts?.find(item => item.id === id);
  if (!fact) return { id, title: t('ai.notCollected'), rows: [] };
  const contract = fact.kind === 'contract';
  const rows = contract ? contractRows(fact) : aiFactRows(fact, t);
  return { id, title: contract ? t('ai.outboundItems.contract') : aiFactTitle(fact, t), rows };
}));
</script>

<template>
  <details v-if="entries.length" :open="expanded" class="suggestion-evidence">
    <summary>{{ t('ai.evidence') }} · {{ entries.length }}</summary>
    <section v-for="entry in entries" :key="entry.id">
      <strong>{{ entry.title }}</strong>
      <dl v-if="entry.rows.length" class="ai-kv ai-kv-compact">
        <template v-for="(field,index) in entry.rows" :key="index">
          <dt>{{ field.label }}</dt><dd>{{ field.value }}</dd>
        </template>
      </dl>
      <small>{{ entry.id }}</small>
    </section>
  </details>
</template>

<style scoped>
.suggestion-evidence section { margin-block: 6px; overflow-wrap: anywhere }
.suggestion-evidence small { color: var(--text-secondary) }
</style>
