<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { DownloadOutlined } from '@ant-design/icons-vue';
import type { AiBusinessResultDto } from '../../../../shared/ai/contract.js';
import type { AiEvidence } from '@apitern/core';
import { aiFactRows, aiFactTitle, aiProgramFacts } from '../../ai/presentation.js';
import { reportLimitations } from '../../ai/reportLimitations.js';
import { computed, onMounted, ref } from 'vue';
import AiFindings from './AiFindings.vue';
const props = defineProps<{ result: Extract<AiBusinessResultDto, { purpose: 'report-analysis' }>; canLocate?: (id: string, index?:number) => boolean; returnedEvidenceId?: string; location?: 'local' | 'agent' }>();
const facts = computed(() => aiProgramFacts(props.result.evidence, props.result.analysis.observedFacts));
const { t, locale } = useI18n();
const closedReport = computed(() => locale.value === 'en' ? 'The original report view is closed.' : '原报告视图已关闭。');
const limitations = computed(() => reportLimitations(props.result.analysis.limitations, props.result.evidence, t));
const reportRoot = ref<HTMLElement>();
onMounted(() => reportRoot.value?.focus({ preventScroll: true }));
const emit = defineEmits<{ locate: [id: string, index?: number]; export: [] }>();
const locate = (id:string,index?:number) => index===undefined ? emit("locate",id) : emit("locate",id,index);
const factRows = (evidence: AiEvidence) => aiFactRows(evidence, t);
const citation = (id: string) => {
  const index = props.result.evidence.findIndex(f => f.id === id);
  const fact = props.result.evidence[index];
  if (!fact) return t("ai.notCollected");
  const value = fact.value;
  const exchange = fact.kind === "debug-exchange" && fact.state === "collected" && value && typeof value === "object"
    && "order" in value && typeof value.order === "number" ? " #" + value.order : "";
  return aiFactTitle(fact, t) + exchange + " · " + t("ai.evidence") + " #" + (index + 1);
};
const citedIds = computed(() => props.result.analysis.observedFacts.map(fact => citation(fact.id)).join(' · ') || t('ai.none'));
const isComparison = (fact: AiEvidence) => fact.kind === 'comparison';
</script>
<template>
  <section ref="reportRoot" tabindex="-1" :aria-label="t('ai.drawerTitles.report-analysis')" class="analysis ai-analysis" data-testid="ai-report-analysis">
    <AiFindings :result="result" :limitation="limitations[0]" :can-locate="canLocate" :location="location" @locate="locate" />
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
          <button v-if="canLocate?.(fact.id)" class="ai-btn-ghost" @click="$emit('locate', fact.id)">{{ citation(fact.id) }}</button>
          <button v-else-if="returnedEvidenceId === fact.id" type="button" class="ai-btn-ghost" disabled
            :title="closedReport" :aria-label="citation(fact.id) + ' · ' + closedReport">{{ citation(fact.id) }}</button>
          <details><summary>{{ t('ai.evidence') }}</summary><span class="evidence-ref">{{ fact.id }} · {{ fact.location }}</span></details>
        </div>
        <p v-if="fact.state !== 'collected' || fact.value === null" class="ai-fact-notice">{{ t('ai.notCollected') }}</p>
        <dl v-else class="ai-kv ai-kv-compact"><template v-for="(row, index) in factRows(fact)" :key="index"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></template></dl>
      </article>
    </div>
    <p class="ai-hint">{{ t('ai.modelReferences') }}: <span class="ai-mono">{{ citedIds }}</span></p>
    <h3>{{ t('ai.possibleCauses') }}</h3>
    <ul class="ai-list"><li v-for="(cause, index) in result.analysis.possibleCauses" :key="index">{{ cause.text }}<span class="ai-cause-meta"><span class="ai-capsule is-warn">{{ t('ai.possibleOnly') }}</span> <span class="ai-mono">{{ cause.evidenceIds.map(citation).join(' · ') }}</span></span></li></ul>
    <h3>{{ t('ai.checks') }}</h3>
    <ul class="ai-list"><li v-for="(check, index) in result.analysis.checks" :key="index">{{ check.text }}<span class="ai-cause-meta ai-mono">{{ check.evidenceIds.map(citation).join(' · ') }}</span></li></ul>
    <h3>{{ t('ai.evidence') }}</h3>
    <ul class="ai-list ai-evidence-list"><li v-for="evidence in result.evidence" :key="evidence.id"><button v-if="canLocate?.(evidence.id)" type="button" class="ai-btn-ghost" @click="$emit('locate', evidence.id)">{{ citation(evidence.id) }}</button><span v-else>{{ citation(evidence.id) }} · {{ t('ai.notNavigable') }}</span></li></ul>
    <div class="ai-limitations"><h3>{{ t('ai.limitations') }}</h3><ul class="ai-list"><li v-for="(limitation, index) in limitations" :key="index">{{ limitation }}</li></ul></div>
  </section>
</template>
