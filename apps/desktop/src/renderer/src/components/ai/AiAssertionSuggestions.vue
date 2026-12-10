<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { WarningOutlined } from '@ant-design/icons-vue';
import type { AiStore } from '../../stores/ai.js';
import AiAssertionDetails from './AiAssertionDetails.vue';
defineProps<{ ai: AiStore }>();
const { t } = useI18n();
</script>
<template>
  <section v-if="ai.businessResult?.purpose === 'assertion-suggestion'" class="ai-assertions">
    <article v-for="candidate in ai.businessResult.assertions" :key="candidate.assertion.id" class="ai-candidate" :class="{ 'is-selected': ai.selectedIds.includes(candidate.assertion.id) }">
      <div class="ai-candidate-head">
        <label><input type="checkbox" :checked="ai.selectedIds.includes(candidate.assertion.id)" @change="ai.toggleSelect(candidate.assertion.id)" /> {{ t('ai.selectCandidate') }}</label>
      </div>
      <AiAssertionDetails :assertion="candidate.assertion" />
      <dl class="ai-kv ai-kv-compact">
        <dt>{{ t('ai.basis') }}</dt><dd><span class="ai-capsule is-info">{{ t(`ai.bases.${candidate.basis}`) }}</span></dd>
        <dt>{{ t('ai.reason') }}</dt><dd>{{ candidate.reason }}</dd>
        <dt>{{ t('ai.evidence') }}</dt><dd><ul class="ai-chip-list"><li v-for="id in candidate.evidenceIds" :key="id"><span class="ai-chip">{{ id }}</span></li></ul></dd>
      </dl>
      <p v-if="candidate.requiresUserJudgment" role="note" class="ai-note is-warn"><WarningOutlined />{{ t('ai.judgmentRequired') }}</p>
    </article>
  </section>
</template>
