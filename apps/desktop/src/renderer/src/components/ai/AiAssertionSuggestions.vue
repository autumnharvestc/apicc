<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { WarningOutlined } from '@ant-design/icons-vue';
import type { AiStore } from '../../stores/ai.js';
import AiAssertionDetails from './AiAssertionDetails.vue';
const props = defineProps<{ ai: AiStore }>();
const { t } = useI18n();
function toggleReplacement(id: string) {
  const { ai } = props;
  if (ai.replacements.includes(id)) ai.replacements = ai.replacements.filter(item => item !== id);
  else ai.replacements.push(id);
  ai.toggleSelect(id);
}
</script>
<template>
  <section v-if="ai.businessResult?.purpose === 'assertion-suggestion'" class="ai-assertions">
    <article v-for="candidate in ai.businessResult.assertions" :key="candidate.assertion.id" class="ai-candidate" :class="{ 'is-selected': ai.selectedIds.includes(candidate.assertion.id) }">
      <div class="ai-candidate-head">
        <span v-if="ai.assertionReviews[candidate.assertion.id]?.duplicate">{{ t('aiReview.duplicate') }}</span>
        <span v-else-if="ai.assertionReviews[candidate.assertion.id]?.blocked">{{ t('aiReview.blocked') }}</span>
        <label v-else-if="ai.assertionReviews[candidate.assertion.id]?.conflicts.length">
          <input type="checkbox" :data-testid="'ai-replace-' + candidate.assertion.id"
            :checked="ai.replacements.includes(candidate.assertion.id)" @change="toggleReplacement(candidate.assertion.id)" />
          {{ t('aiReview.replace') }}
        </label>
        <label v-else><input type="checkbox" :checked="ai.selectedIds.includes(candidate.assertion.id)" @change="ai.toggleSelect(candidate.assertion.id)" /> {{ t('ai.selectCandidate') }}</label>
      </div>
      <section v-if="ai.assertionReviews[candidate.assertion.id]?.conflicts.length">
        <h4>{{ t('aiReview.conflicts') }}</h4>
        <AiAssertionDetails v-for="old in ai.assertionReviews[candidate.assertion.id]!.conflicts" :key="old.id" :assertion="old" />
        <h4>{{ t('aiReview.proposed') }}</h4>
      </section>
      <p v-else-if="ai.assertionReviews[candidate.assertion.id]?.uncertain" role="note" class="ai-note is-warn">{{ t('aiReview.uncertain') }}</p>
      <AiAssertionDetails :assertion="candidate.assertion" />
      <dl class="ai-kv ai-kv-compact">
        <dt>{{ t('ai.basis') }}</dt><dd><span class="ai-capsule is-info">{{ t(`ai.bases.${candidate.basis}`) }}</span></dd>
        <dt>{{ t('ai.reason') }}</dt><dd>{{ candidate.reason }}</dd>
        <dt>{{ t('ai.evidence') }}</dt><dd><ul class="ai-chip-list"><li v-for="id in candidate.evidenceIds" :key="id"><span class="ai-chip">{{ id }}</span></li></ul></dd>
      </dl>
      <p v-if="candidate.requiresUserJudgment" role="note" class="ai-note is-warn"><WarningOutlined />{{ t(candidate.basis === 'observation' ? 'ai.judgmentRequired' : 'ai.contractJudgment') }}</p>
    </article>
  </section>
</template>
