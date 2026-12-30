<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AiSourceSummary } from '@apitern/core';
import { aiSourceSections } from '../../ai/presentation.js';
const props = defineProps<{ source: AiSourceSummary }>();
const { t } = useI18n();
const sections = computed(() => aiSourceSections(props.source, t));
</script>
<template>
  <section v-for="(section, index) in sections" :key="index" class="ai-source-card">
    <h4>{{ section.label }}</h4>
    <dl class="ai-kv ai-kv-compact"><template v-for="(row, rowIndex) in section.rows" :key="rowIndex"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></template></dl>
  </section>
</template>
