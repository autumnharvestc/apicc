<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { DownloadOutlined } from '@ant-design/icons-vue';
import type { AiBusinessResultDto } from '../../../../shared/ai/contract.js';
import type { AiEvidence } from '@apicc/core';
import { aiFactRows, aiFactTitle, aiProgramFacts } from '../../ai/presentation.js';
import { computed } from 'vue';
const props = defineProps<{ result: Extract<AiBusinessResultDto, { purpose: 'report-analysis' }>; canLocate?: (id: string) => boolean }>();
const facts = computed(() => aiProgramFacts(props.result.evidence, props.result.analysis.observedFacts));
const { t } = useI18n();
defineEmits<{ locate: [id: string]; export: [] }>();
const factRows = (evidence: AiEvidence) => aiFactRows(evidence, t);
const citedIds = computed(() => props.result.analysis.observedFacts.map(fact => fact.id).join(' · ') || t('ai.none'));
const isComparison = (fact: AiEvidence) => fact.kind === 'comparison';
</script>
<template>
  <section class="analysis ai-analysis" data-testid="ai-report-analysis">
    <div class="ai-analysis-head">
      <h3>{{ t('ai.conclusion') }}</h3>
      <span class="ai-head-spacer"></span>
      <button type="button" class="ai-btn-ghost" data-testid="ai-export-analysis" @click="$emit('export')"><DownloadOutlined />{{ t('ai.exportAnalysis') }}</button>
    </div>
    <div class="ai-conclusion"><p>{{ result.analysis.conclusion }}</p></div>
    <h3>{{ t('ai.observedFacts') }}</h3>
    <div class="ai-fact-list">
      <article v-for="fact in facts" :key="fact.id" class="ai-fact" :class="{ 'is-comparison': isComparison(fact) }">
        <div class="ai-fact-head">
          <h4>{{ aiFactTitle(fact, t) }}</h4>
          <span v-if="isComparison(fact)" class="ai-capsule is-info">{{ t('ai.factKinds.comparison') }}</span>
          <span class="ai-head-spacer"></span>
          <span class="evidence-ref">{{ t('ai.evidence') }}: {{ fact.id }} · {{ fact.location }}</span>
        </div>
        <p v-if="fact.state !== 'collected' || fact.value === null" class="ai-fact-notice">{{ t('ai.notCollected') }}</p>
        <dl v-else class="ai-kv ai-kv-compact"><template v-for="(row, index) in factRows(fact)" :key="index"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></template></dl>
      </article>
    </div>
    <p class="ai-hint">{{ t('ai.modelReferences') }}: <span class="ai-mono">{{ citedIds }}</span></p>
    <h3>{{ t('ai.possibleCauses') }}</h3>
    <ul class="ai-list"><li v-for="(cause, index) in result.analysis.possibleCauses" :key="index">{{ cause.text }}<span class="ai-cause-meta"><span class="ai-capsule is-warn">{{ t('ai.possibleOnly') }}</span> <span class="ai-mono">{{ cause.evidenceIds.join(' · ') }}</span></span></li></ul>
    <h3>{{ t('ai.checks') }}</h3>
    <ul class="ai-list"><li v-for="(check, index) in result.analysis.checks" :key="index">{{ check.text }}<span class="ai-cause-meta ai-mono">{{ check.evidenceIds.join(' · ') }}</span></li></ul>
    <h3>{{ t('ai.evidence') }}</h3>
    <ul class="ai-list ai-evidence-list"><li v-for="evidence in result.evidence" :key="evidence.id"><button v-if="canLocate?.(evidence.id)" type="button" class="ai-btn-ghost ai-mono" @click="$emit('locate', evidence.id)">{{ evidence.id }}</button><span v-else class="ai-mono">{{ evidence.id }} · {{ t('ai.notNavigable') }}</span><span class="ai-muted">· {{ evidence.location }}</span></li></ul>
    <div class="ai-limitations"><h3>{{ t('ai.limitations') }}</h3><ul class="ai-list"><li v-for="limitation in result.analysis.limitations" :key="limitation">{{ limitation }}</li></ul></div>
  </section>
</template>
