<script setup lang="ts">
import { computed, ref } from 'vue';
import AiSuggestionEvidence from './AiSuggestionEvidence.vue';
import { useI18n } from 'vue-i18n';
import { WarningOutlined } from '@ant-design/icons-vue';
import type { AiStore } from '../../stores/ai.js';
import AiAssertionDetails from './AiAssertionDetails.vue';
const props = defineProps<{ ai: AiStore; checking?:boolean }>();
const { t,locale,te } = useI18n();
function toggleReplacement(id: string) {
  const { ai } = props;
  if (ai.replacements.includes(id)) ai.replacements = ai.replacements.filter(item => item !== id);
  else ai.replacements.push(id);
  ai.toggleSelect(id);
}

const tr = (zh:string,en:string) => locale.value.startsWith('en') ? en : zh;
const focus=ref("");
const rows=computed(()=>props.ai.businessResult?.purpose==='assertion-suggestion' ? props.ai.businessResult.assertions : []);
const active=computed(()=>rows.value.find(c=>c.assertion.id===focus.value)
  ?? rows.value.find(c=>props.ai.assertionReviews[c.assertion.id]?.conflicts.length) ?? rows.value[0]);
function label(key:string) {return te('testPresentation.targets.'+key)?t('testPresentation.targets.'+key):key}
const shown=computed(()=>props.checking?rows.value.filter(c=>props.ai.selectedIds.includes(c.assertion.id)):(active.value?[active.value]:[]));
</script>
<template>
  <div :class="checking?'ar-check':'ar-split'" class="ai-assertions">
    <aside class="ar-list" v-if="!checking">
      <div class="ar-title"><strong>{{tr("建议断言","Assertions")}}</strong>{{rows.length}}</div>
      <div v-for="{assertion:r,requiresUserJudgment} in rows" :key="r.id" class="ar-option" :class="{focus:active?.assertion.id===r.id}">
        <input type="checkbox" :aria-label="r.path || label(r.target)"
          :disabled="ai.assertionReviews[r.id]?.duplicate || ai.assertionReviews[r.id]?.blocked"
          :data-testid="(ai.assertionReviews[r.id]?.conflicts.length?'ai-replace-':'ai-assert-select-')+r.id"
          :checked="ai.selectedIds.includes(r.id)" @change="ai.assertionReviews[r.id]?.conflicts.length ? toggleReplacement(r.id) : ai.toggleSelect(r.id)" />
        <button type="button" @click="focus=r.id" :aria-pressed="active?.assertion.id===r.id">
          <strong>{{r.path || r.headerName || r.cookieName || label(r.target)}}</strong>
          <span>{{t('testAssertionOperators.'+r.op,r.op)}} {{r.expected}}</span>
          <small v-if="ai.assertionReviews[r.id]?.duplicate">{{ t('aiReview.duplicate') }}</small>
          <small v-else-if="ai.assertionReviews[r.id]?.blocked">{{t('aiReview.blocked')}}</small>
          <small v-else-if="ai.assertionReviews[r.id]?.conflicts.length" class="ai-capsule is-warn">{{tr('与现有断言冲突','Conflicts with existing rule')}}</small>
          <small v-else-if="requiresUserJudgment || ai.assertionReviews[r.id]?.uncertain" class="ai-capsule is-warn">{{tr('待核对','Check')}}</small>
          <small v-else class="ai-capsule is-pass">{{tr('新增','Add')}}</small>
        </button>
      </div>
    </aside>
    <h3 v-if="checking">{{tr("核对变更","Review changes")}} · {{ai.reviewTarget?.name}}</h3>
    <article v-for="c in shown" :key="c.assertion.id" class="ar-detail ai-candidate">
      <strong class="ar-main-title">{{c.assertion.path || label(c.assertion.target)}}</strong>
      <div class="rule-compare">
        <section v-if="ai.assertionReviews[c.assertion.id]?.conflicts.length">
          <h4>{{tr('当前断言','Current')}} · {{t('aiReview.conflicts')}}</h4>
          <AiAssertionDetails v-for="old in ai.assertionReviews[c.assertion.id]!.conflicts" :key="old.id" :assertion="old" />
        </section>
        <section><h4>{{t('aiReview.proposed')}}</h4><AiAssertionDetails :assertion="c.assertion"/></section>
      </div>
      <div v-if="ai.assertionReviews[c.assertion.id]?.conflicts.length" class="ai-note is-warn">
        {{ai.replacements.includes(c.assertion.id) ? t("aiReview.replace") : tr("保留原断言。勾选本项后将替换冲突规则","Kept. Selecting this rule will replace the conflicting assertions.")}}
      </div>
      <div v-if="ai.assertionReviews[c.assertion.id]?.uncertain" class="ai-note is-warn">{{t('aiReview.uncertain')}}</div>
      <h4>{{t('ai.reason')}} · {{t('ai.bases.'+c.basis)}}</h4>
      <p>{{c.reason}}</p>
      <AiSuggestionEvidence :ids="c.evidenceIds" :facts="ai.lastPreview?.evidence" expanded/>
      <p v-if="c.requiresUserJudgment" role="note" class="ai-note is-warn"><WarningOutlined/>{{t(c.basis==='observation'?'ai.judgmentRequired':'ai.contractJudgment')}}</p>
    </article>
  </div>
</template>
<style scoped>
.rule-compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,185px),1fr));gap:10px}
.rule-compare section{background:var(--bg);padding:14px;border-radius:8px;min-width:0}
.rule-compare h4{margin-bottom:10px}
</style>
