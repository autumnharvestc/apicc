<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { InfoCircleOutlined, SendOutlined, WarningOutlined } from '@ant-design/icons-vue';
import type { AiContextPreviewDto } from '../../../../shared/ai/contract.js';
import AiSourceSummary from './AiSourceSummary.vue';
import type { AiDisplayConnection } from '../../stores/ai.js';
const props = defineProps<{ preview: AiContextPreviewDto; connection?: AiDisplayConnection | null; inspectOnly?: boolean;
  sent?: boolean; reportLocation?: 'local'|'agent' }>();
const emit = defineEmits<{ confirm: []; exclude: [fields:string[]] }>();
const fields=['path','query','headers','examples','documentation','cases','instruction'];
function exclude(field:string) {
  const current=props.preview.outbound?.excludeFields??[];
  emit('exclude',current.includes(field)?current.filter(key=>key!==field):[...current,field]);
}
const { t,locale } = useI18n();
const tr = (zh:string,en:string)=>locale.value.startsWith("en") ? en : zh;
const itemKeys: Record<string, string> = {
  contract: 'contract', scripts: 'scripts', 'dataset-rows': 'datasetRows', 'secrets-attachments-absolute-paths': 'restricted',
  'contract:request-body': 'requestBody', 'related-models-and-components': 'relatedAssets', 'existing-case-names': 'caseNames',
};
const itemLabel = (item: string) => itemKeys[item] ? t('ai.outboundItems.'+itemKeys[item]) : item;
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
    <p v-if="!sent" class="ai-note is-info"><InfoCircleOutlined />{{ t('ai.previewPrepared') }}</p>
    <h3 v-else>{{tr("本次生成 · 已发送","Generation · Sent")}}</h3>
    <dl class="ai-kv" data-testid="ai-outbound-scope">
      <template v-if="preview.purpose==='report-analysis'">
        <dt>{{tr('报告执行位置','Report executed on')}}</dt>
        <dd>{{reportLocation==='local' ? tr("本机","This device") : reportLocation==='agent' ? tr("代理","Agent") : tr("未采集","Unavailable")}}</dd>
      </template>
      <dt>{{ t('ai.baseUrl') }}</dt><dd class="ai-mono ai-long">{{ preview.destination.baseUrl }}</dd>
      <dt>{{ t('ai.model') }}</dt><dd><template v-if="connection?.displayName">{{ connection.displayName }} · </template>{{ preview.destination.modelId }} · {{ t('ai.dispatch.'+(preview.outbound?.mode??'personal')) }} {{ preview.outbound?.target }}</dd>
      <dt>{{ t('ai.selectedSource') }}</dt>
      <dd>{{ preview.outbound?.resource?.project??preview.source.projectId }}
        <template v-if="preview.outbound?.resource?.api"> / {{ preview.outbound.resource.api }}</template>
        <template v-if="preview.source.editor"> · {{ t(preview.source.editor==='case'?'ai.caseEditor':'ai.currentEditor') }}</template>
        · {{ t(preview.source.unsaved?'ai.unsavedDraft':'ai.savedSource') }}
      </dd>
      <dt>{{ t('ai.purpose') }}</dt><dd><span class="ai-capsule is-accent">{{ t(preview.generation?'generation.'+preview.generation.task.kind:'ai.purposes.'+preview.purpose) }}</span></dd>
      <dt>{{ t('ai.dispatch.body') }}</dt>
      <dd>{{ preview.outbound?.bodies.length?preview.outbound.bodies.map(itemLabel).join(' · '):t('ai.dispatch.noBody') }}</dd>
      <dt>{{ sent ? tr('确认时内容大小','Reviewed content size') : t('ai.estimatedBytes') }}</dt><dd class="ai-num">{{ preview.bytes }} {{ t('ai.bytes') }}</dd>
    </dl>
    <p class="ai-hint">{{ t('ai.heuristicRedaction') }}</p>
    <template v-if="preview.outbound">
      <dl v-if="preview.generation" class="ai-kv">
        <dt>{{t('generation.mapping')}}</dt><dd>{{preview.generation.fields.map(f=>f.id).join(' · ')}}</dd>
        <template v-if="preview.generation.columns.length"><dt>{{t('generation.column')}}</dt><dd>{{preview.generation.columns.join(' · ')}}</dd></template>
      </dl>
      <fieldset v-if="!inspectOnly && preview.generation?.task.kind!=='extract'" class="ai-exclusions">
        <legend>{{ t('ai.dispatch.exclude') }}</legend>
        <template v-for="field in preview.generation?fields.slice(0,3):fields" :key="field">
          <label v-if="preview.purpose!=='report-analysis'||!['cases','examples','documentation'].includes(field)">
            <input type="checkbox" :data-testid="'ai-exclude-'+field" :checked="preview.outbound.excludeFields.includes(field)" @change="exclude(field)">
            {{ t('ai.dispatch.fields.'+field) }}
          </label>
        </template>
      </fieldset>
      <details data-testid="ai-content">
        <summary>{{ sent ? tr("已发送的用户内容","Sent user content") : t('ai.dispatch.content') }}</summary>
        <code class="ai-content" tabindex="0">{{ preview.outbound.content }}</code>
      </details>
    </template>
    <details data-testid="ai-advanced">
      <summary>{{ t('ai.dispatch.advanced') }}</summary>
      <dl class="ai-kv">
        <dt>{{ t('ai.connectionIdentity') }}</dt><dd>{{ connection ? `${connection.name} (${connection.id}, ${t('ai.revision')} ${connection.revision})` : t('ai.notCollected') }}<span v-if="connection?.providerId"> · {{ connection.providerId }}</span></dd>
        <dt>{{ t('ai.project') }}</dt><dd class="ai-mono">{{ preview.source.projectId }}</dd>
        <dt>{{ t('ai.tokens') }}</dt><dd><span class="ai-capsule is-warn">{{ t('ai.tokensUnconfirmed') }}</span></dd>
      </dl>
    <AiSourceSummary :source="preview.source" />
    <div class="ai-card">
      <h4>{{ t('aiSettings.effective') }} · {{ t('aiSettings.budgets') }}</h4>
      <p class="ai-capability-line">{{ t('aiSettings.capabilities') }}: <span class="ai-capsule" :class="preview.capabilityStatus === 'confirmed' ? 'is-pass' : 'is-warn'">{{ t(`aiSettings.confirmation.${preview.capabilityStatus}`) }}</span></p>
      <p class="ai-hint">{{ t('aiSettings.budgetNotice') }}<template v-if="preview.budgets.maxInputTokens !== undefined"> {{ t('aiSettings.inputReserve') }}</template></p>
      <div class="ai-table-wrap"><table><thead><tr><th>{{ t('aiSettings.name') }}</th><th>{{ t('aiSettings.effective') }}</th><th>{{ t('aiSettings.source') }}</th></tr></thead>
        <tbody><tr v-for="key in budgetFields" :key="key"><td>{{ t(`aiSettings.fields.${key}`) }}</td><td class="ai-col-num ai-mono">{{ preview.budgets[key] ?? t('aiSettings.unknown') }} {{ unit(key) }}</td>
          <td><span class="ai-capsule is-muted">{{ preview.budgetSources[key] ? t(`aiSettings.sourceLabels.${preview.budgetSources[key].source}`) : t('aiSettings.unknown') }}</span><span v-if="preview.budgetSources[key]?.limitedBy" class="ai-capsule is-warn"> · {{ t('aiSettings.limited') }}</span></td></tr></tbody>
      </table></div>
      <template v-if="!sent">
        <p v-for="warning in preview.warnings" :key="warning" role="note" class="ai-note is-warn"><WarningOutlined />{{ t('aiSettings.requestCostWarning') }}</p>
      </template>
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
    </details>
    <div v-if="!inspectOnly" class="ai-btn-row">
      <button type="button" class="ai-btn-primary" data-testid="ai-confirm-send" @click="$emit('confirm')"><SendOutlined />{{ t('ai.confirmSend') }}</button>
    </div>
  </section>
</template>

<style scoped>
.ai-exclusions { display:flex; flex-wrap:wrap; gap:6px 14px; margin:0; padding:0; border:0; }
.ai-exclusions legend { font-weight:600; margin-bottom:6px; font-size:inherit; }
.ai-exclusions label, summary { cursor:pointer; }
summary { color:var(--text); font-weight:600; }
.ai-content { display:block; max-height:240px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; padding:10px; border:1px solid var(--border); border-radius:var(--radius-md); }
</style>
