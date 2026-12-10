<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { InfoCircleOutlined, SendOutlined, WarningOutlined } from '@ant-design/icons-vue';
import type { AiContextPreviewDto } from '../../../../shared/ai/contract.js';
import AiSourceSummary from './AiSourceSummary.vue';
import type { AiDisplayConnection } from '../../stores/ai.js';
defineProps<{ preview: AiContextPreviewDto; connection?: AiDisplayConnection | null }>();
defineEmits<{ confirm: [] }>();
const { t } = useI18n();
const itemKeys: Record<string, string> = {
  contract: 'contract', scripts: 'scripts', 'dataset-rows': 'datasetRows', 'secrets-attachments-absolute-paths': 'restricted',
  'contract:request-body': 'requestBody', 'related-models-and-components': 'relatedAssets', 'existing-case-names': 'caseNames',
};
const itemLabel = (item: string) => itemKeys[item] ? `${t(`ai.outboundItems.${itemKeys[item]}`)} (${item})` : item;
const reasonKeys: Record<string, string> = { 'default-omitted': 'defaultOmitted', 'not-authorized': 'notAuthorized',
  'not-selected': 'notSelected', truncated: 'truncated', 'not-collected': 'notCollected', 'legacy-not-collected': 'notCollected', 'candidate-count-budget': 'candidateBudget' };
const reasonLabel = (reason: string) => reasonKeys[reason] ? t(`ai.outboundReasons.${reasonKeys[reason]}`) : reason;
const budgetFields = ['maxRequests', 'transportRetries', 'repairAttempts', 'maxOutputTokens', 'totalOutputTokens', 'deadlineMs', 'requestTimeoutMs', 'maxInputTokens',
  'maxInputBytes', 'maxInstructionBytes', 'maxOutputBytes', 'candidateCount', 'evidenceCount', 'maxEventBytes', 'maxStreamBytes'] as const;
const itemUnits: Record<string, string> = { candidateCount: 'items', evidenceCount: 'items' };
const unit = (field: string) => t(`aiSettings.units.${itemUnits[field] ?? (field.endsWith('Ms') ? 'ms' : field.endsWith('Bytes') ? 'bytes' : field.endsWith('Tokens') ? 'tokens' : 'count')}`);
</script>

<template>
  <section data-testid="ai-outbound-preview" class="outbound-preview ai-preview">
    <p class="ai-note is-info"><InfoCircleOutlined />{{ t('ai.previewPrepared') }}</p>
    <dl class="ai-kv">
      <dt>{{ t('ai.baseUrl') }}</dt><dd class="ai-mono ai-long">{{ preview.destination.baseUrl }}</dd>
      <dt>{{ t('ai.connectionIdentity') }}</dt><dd>{{ connection ? `${connection.name} (${connection.id}, ${t('ai.revision')} ${connection.revision})` : t('ai.notCollected') }}<span v-if="connection?.providerId"> · {{ connection.providerId }}</span></dd>
      <dt>{{ t('ai.model') }}</dt><dd class="ai-mono">{{ preview.destination.modelId }}</dd>
      <dt>{{ t('ai.project') }}</dt><dd class="ai-mono">{{ preview.source.projectId }}</dd>
      <dt>{{ t('ai.purpose') }}</dt><dd><span class="ai-capsule is-accent">{{ t(`ai.purposes.${preview.purpose}`) }}</span></dd>
      <dt>{{ t('ai.estimatedBytes') }}</dt><dd class="ai-num">{{ preview.bytes }} {{ t('ai.bytes') }}</dd>
      <dt>{{ t('ai.tokens') }}</dt><dd><span class="ai-capsule is-warn">{{ t('ai.tokensUnconfirmed') }}</span></dd>
    </dl>
    <AiSourceSummary :source="preview.source" />
    <div class="ai-card">
      <h4>{{ t('aiSettings.effective') }} · {{ t('aiSettings.budgets') }}</h4>
      <p class="ai-capability-line">{{ t('aiSettings.capabilities') }}: <span class="ai-capsule" :class="preview.capabilityStatus === 'confirmed' ? 'is-pass' : 'is-warn'">{{ t(`aiSettings.confirmation.${preview.capabilityStatus}`) }}</span></p>
      <p class="ai-hint">{{ t('aiSettings.budgetNotice') }}</p>
      <div class="ai-table-wrap"><table><thead><tr><th>{{ t('aiSettings.name') }}</th><th>{{ t('aiSettings.effective') }}</th><th>{{ t('aiSettings.source') }}</th></tr></thead>
        <tbody><tr v-for="key in budgetFields" :key="key"><td>{{ t(`aiSettings.fields.${key}`) }}</td><td class="ai-col-num ai-mono">{{ preview.budgets[key] ?? t('aiSettings.unknown') }} {{ unit(key) }}</td>
          <td><span class="ai-capsule is-muted">{{ preview.budgetSources[key] ? t(`aiSettings.sourceLabels.${preview.budgetSources[key].source}`) : t('aiSettings.unknown') }}</span><span v-if="preview.budgetSources[key]?.limitedBy" class="ai-capsule is-warn"> · {{ t('aiSettings.limited') }}</span></td></tr></tbody>
      </table></div>
      <p v-for="warning in preview.warnings" :key="warning" role="note" class="ai-note is-warn"><WarningOutlined />{{ t('aiSettings.requestCostWarning') }}</p>
    </div>
    <div class="ai-inclusion">
      <div class="ai-card">
        <h4>{{ t('ai.included') }}</h4>
        <ul class="ai-list"><li v-for="item in preview.included" :key="item">{{ itemLabel(item) }}</li></ul>
      </div>
      <div class="ai-card">
        <h4>{{ t('ai.omitted') }}</h4>
        <ul class="ai-list"><li v-for="item in preview.omitted" :key="item.item">{{ itemLabel(item.item) }} — <span class="ai-capsule is-muted">{{ reasonLabel(item.reason) }}</span></li></ul>
      </div>
    </div>
    <div class="ai-card">
      <h4>{{ t('ai.redaction') }}</h4>
      <p class="ai-hint">{{ t('ai.heuristicRedaction') }}</p>
      <ul class="ai-list"><li v-for="limitation in preview.redaction.limitations" :key="limitation">{{ limitation === '启发式脱敏不能保证发现所有用户自定义秘密。' ? t('ai.heuristicRedaction') : limitation }}</li></ul>
    </div>
    <div class="ai-btn-row">
      <button type="button" class="ai-btn-primary" data-testid="ai-confirm-send" @click="$emit('confirm')"><SendOutlined />{{ t('ai.confirmSend') }}</button>
    </div>
  </section>
</template>
