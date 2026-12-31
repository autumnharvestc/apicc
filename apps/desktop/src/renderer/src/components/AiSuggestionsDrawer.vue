<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { Button as AButton, Checkbox as ACheckbox, Drawer as ADrawer, Tag as ATag } from "ant-design-vue";
import { ExclamationCircleOutlined, InboxOutlined, LoadingOutlined, SettingOutlined, WarningOutlined } from "@ant-design/icons-vue";
import type { createAiStore } from "../stores/ai.js";
import AiOutboundPreview from "./ai/AiOutboundPreview.vue";
import AiAssertionSuggestions from './ai/AiAssertionSuggestions.vue';
import AiReportAnalysis from './ai/AiReportAnalysis.vue';
import AiAssertionDetails from './ai/AiAssertionDetails.vue';
import AiCaseImpact from './ai/AiCaseImpact.vue';
import AiContractChoices from './ai/AiContractChoices.vue';
import { computed } from 'vue';
import { aiFactTitle } from '../ai/presentation.js';
import { modelLabel } from '../ai/settings.js';
import AiGenerationReview from "./ai/AiGenerationReview.vue";
import { scriptKey } from '../ai/adoption.js';
import '../styles/ai-presentation.css';

/**
 * AI 建议抽屉（M6-C 任务 1 组件 / 任务 2 真链路产物，规格 §2 D4，纯展示组件）：props 只收
 * ai store 实例（App 组合根装配，组件内零工厂调用）；建议列表为只读预览——name/scope/
 * 断言数/后置操作数，并恒带「AI 生成」来源标注（裁定④）。勾选写回 store.selectedIds
 * （按 core AiSuggestedCase 本地生成的 id）；「采用」调 store.adopt()（并入
 * editor.api.cases，不自动保存——裁定③）；关闭经 @close 调 dismissSuggestions 丢弃（零落盘）。
 * 组件零 i18n 内联中文。
 */
const emit=defineEmits<{evidence:[id:string, index?:number]}>();
type PolicyScope = "workspace" | "project" | "both";
const props = defineProps<{ ai: ReturnType<typeof createAiStore>; openCaseSettings?: () => void; openAiPolicy?: (source?: PolicyScope) => void }>();
const { t, te, locale } = useI18n();
const missingCaseModel = computed(() => !!props.openCaseSettings && props.ai.businessError === "missing-model");
function reviewScript(event: Event, key: string) {
  if ((event.target as HTMLDetailsElement).open && !props.ai.reviewedScripts.includes(key)) props.ai.reviewedScripts.push(key);
}
const restriction = computed(() => {
  const match = /^ai-policy-(denied|quota)-(workspace|project|both)-(disabled|member|approval|purpose|body|target|multiple|quota)$/.exec(props.ai.businessError ?? "");
  if (!match || (match[1] === "quota") !== (match[3] === "quota")) return;
  return { scope: match[2] as PolicyScope, reason: match[3] };
});
const errorMessage = computed(() => {
  const code = props.ai.businessError;
  if (restriction.value) {
    const { scope, reason } = restriction.value;
    const key = reason === "quota" && scope === "both" ? "sharedQuota" : reason;
    return t(`aiLibrary.restriction.${key}`, { scope: t("aiLibrary.restriction." + scope) });
  }
  if(code==="ai-generation-no-fields")return t("generation.invalid");
  return code ? te(`ai.errors.${code}`) ? t(`ai.errors.${code}`) : te(`aiSettings.errorCodes.${code}`) ? t(`aiSettings.errorCodes.${code}`) : t('ai.operationFailed') : '';
});
const currentTask=computed(()=>props.ai.outboundPreview?.preview.generation?.task??props.ai.businessResult?.generation?.task);
const adoptable = computed(() => !currentTask.value && props.ai.businessPurpose !== 'report-analysis' && props.ai.businessResult?.purpose !== 'report-analysis');
function downloadAnalysis() {
  const file = props.ai.exportAnalysis(); if (!file) return;
  const url = URL.createObjectURL(new Blob([file.content], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.filename;
  try { anchor.click(); } finally { URL.revokeObjectURL(url); }
}

</script>

<template>
  <button v-if="!ai.drawerOpen && ai.businessResult?.purpose === 'report-analysis'" data-testid="ai-return-analysis"
    class="ai-btn-ghost ai-return-analysis" @click="ai.returnToAnalysis()">{{ locale === 'en' ? 'Return to analysis' : '返回 AI 分析' }}</button>
  <a-drawer
    :open="ai.drawerOpen"
    :z-index="1200"
    :root-style="{ zIndex: 1200 }"
    :title="currentTask?t('generation.'+currentTask.kind):t(`ai.drawerTitles.${ai.businessPurpose}`)"
    width="min(680px, 100vw)"
    data-testid="ai-suggestions-drawer"
    @close="ai.dismissSuggestions()"
  >
    <!-- 来源标注恒在（裁定④）：列表内容为 AI 生成，采用前必须可见 -->
    <template #extra>
      <a-button v-if="openCaseSettings && !missingCaseModel && !ai.businessOperationId && !ai.suggestLoading && (ai.outboundPreview || ai.businessError)"
        data-testid="ai-open-settings" @click="openCaseSettings()"><SettingOutlined />{{ t("requestAi.openSettings") }}</a-button>
      <a-tag v-if="!missingCaseModel" color="purple" class="source-tag" data-testid="ai-source-tag">{{ t("ai.sourceTag") }}</a-tag>
    </template>
    <div class="ai-assistance">
    <div v-if="missingCaseModel" class="ai-model-required">
      <div class="ai-alert is-warn"><ExclamationCircleOutlined /><p role="alert">{{ t("aiReview.configure", { purpose: t('aiSettings.purposes.' + ai.businessPurpose) }) }}</p></div>
      <a-button data-testid="ai-open-case-settings" @click="openCaseSettings?.()"><SettingOutlined />{{ t("requestAi.openSettings") }}</a-button>
    </div>
    <div v-else-if="errorMessage" class="ai-alert is-fail"><ExclamationCircleOutlined /><p role="alert">{{ errorMessage }}</p></div>
    <div v-if="ai.businessError?.startsWith('ai-policy-')" class="ai-note is-warn">
      {{ t(restriction ? "aiLibrary.policy" : "aiLibrary.unknownPolicy") }}
      <a-button v-if="openAiPolicy" data-testid="ai-policy-link" @click="openAiPolicy(restriction?.scope)">{{ t("aiLibrary.policyLink") }}</a-button>
    </div>
    <p v-if="ai.canSelectContentEvidence && ai.contentChoices && ai.outboundPreview && ai.contentEvidenceIds !== null && !ai.businessResult"
      class="ai-hint" data-testid="ai-preview-count">{{ t('ai.previewCount', { selected: ai.contentEvidenceIds.length, total: ai.contentChoices.evidence.total }) }}</p>
    <label v-if="!currentTask && ai.contentChoices && ai.settings?.models.length && !ai.businessOperationId && !ai.businessResult" class="ai-invocation-picker">
      {{ t('aiLibrary.invocation') }}
      <select :value="ai.contentChoices.destination.modelProfileId" data-testid="ai-invocation-model" :disabled="ai.suggestLoading"
        @change="ai.selectInvocationModel(($event.target as HTMLSelectElement).value)">
        <option v-for="model in ai.settings.models" :key="model.id" :value="model.id">{{ modelLabel(ai.settings, model) }}</option>
      </select>
    </label>
    <details v-if="!currentTask && ai.contentChoices && !ai.businessOperationId && !ai.businessResult" class="ai-choices" data-testid="ai-content-choices" :open="!ai.outboundPreview">
      <summary>{{ t('ai.contentSelection') }}</summary>
      <p class="ai-hint">{{ t('ai.selectionNotice') }}</p>
      <button v-if="ai.canSelectContentEvidence" type="button" class="ai-btn-ghost" :disabled="ai.suggestLoading" @click="ai.clearContentEvidence()" data-testid="ai-clear-evidence">{{ t('ai.clearEvidence') }}</button>
      <section v-for="section in (ai.canSelectContentEvidence ? ['evidence', 'bodies'] as const : ['bodies'] as const)" :key="section" class="ai-choice-section">
        <h4>{{ t(section === 'evidence' ? 'ai.evidenceSelection' : 'ai.bodySelection') }}</h4>
        <p class="ai-hint ai-num">{{ t('ai.catalogCounts', { total: ai.contentChoices[section].total, selectable: ai.contentChoices[section].selectable, omitted: ai.contentChoices[section].omitted }) }}</p>
        <p v-if="!ai.contentChoices[section].complete" class="ai-note is-warn"><WarningOutlined />{{ t('ai.catalogIncomplete') }}</p>
        <ul class="ai-choice-list">
          <li v-for="item in ai.contentChoices[section].items" :key="item.location + ('id' in item ? item.id : '')">
            <label><input type="checkbox" :data-testid="section === 'evidence' ? 'ai-content-evidence' : 'ai-content-body'"
              :checked="section === 'evidence' && 'id' in item ? ai.contentEvidenceIds === null || ai.contentEvidenceIds.includes(item.id) : ai.contentChoices.bodySelection.includes(item.location)"
              :disabled="ai.suggestLoading"
              @change="section === 'evidence' && 'id' in item ? ai.toggleContentEvidence(item.id) : ai.toggleContentBody(item.location)" />
              {{ section === 'evidence' && 'state' in item ? item.kind === 'contract' ? t('ai.outboundItems.contract') : aiFactTitle({ ...item, purpose: 'report-analysis', value: null }, t) : t('ai.contentBodyLocation') }} · {{ item.location }}
              <span v-if="'state' in item"> · {{ t(`ai.evidenceStates.${item.state}`) }}</span>
            </label>
          </li>
        </ul>
        <div class="ai-btn-row">
          <button type="button" :disabled="ai.suggestLoading" @click="ai.contentPage(section)">{{ t('ai.firstPage') }}</button>
          <button type="button" :disabled="ai.suggestLoading || !ai.contentChoices[section].nextCursor" @click="ai.contentPage(section, true)">{{ t('ai.nextPage') }}</button>
        </div>
      </section>
      <button type="button" class="ai-btn-primary" data-testid="ai-repreview-content" :disabled="ai.suggestLoading" @click="ai.repreviewContent()">{{ t('ai.repreview') }}</button>
    </details>
    <section v-if="ai.businessOperationId" role="status" class="ai-progress">
      <p class="ai-progress-title"><LoadingOutlined /> {{ ai.businessProgress ? t(`ai.phases.${ai.businessProgress.phase}`) : t('ai.waitingForProgress') }}</p>
      <div class="ai-progress-meta">
        <span>{{ t('ai.localElapsed') }}: {{ ai.businessElapsedMs }} ms</span>
        <span v-if="ai.businessProgress">{{ t('ai.attempt') }}: {{ ai.businessProgress.attempt }}</span>
        <span v-if="ai.businessProgress?.receivedBytes !== undefined">{{ t('ai.received') }}: {{ ai.businessProgress.receivedBytes }} {{ t('ai.bytes') }}</span>
      </div>
      <div class="ai-btn-row">
        <button type="button" data-testid="ai-cancel-operation" @click="ai.cancelAssistance()">{{ t('ai.cancelOperation') }}</button>
      </div>
    </section>
    <AiOutboundPreview v-else-if="ai.outboundPreview" :preview="ai.outboundPreview.preview" :connection="ai.outboundConnection"
      @exclude="ai.excludeFields($event)" @confirm="ai.confirmAssistance()" />
    <AiGenerationReview v-else-if="ai.businessResult?.generation" :ai="ai" :info="ai.businessResult.generation" />
    <AiAssertionSuggestions v-else-if="ai.businessResult?.purpose === 'assertion-suggestion'" :ai="ai" />
    <AiReportAnalysis v-else-if="ai.businessResult?.purpose === 'report-analysis'" :result="ai.businessResult" :location="ai.reportLocation"
      :can-locate="ai.canLocateEvidence" :returned-evidence-id="ai.returnedEvidenceId"
      @locate="(id,index)=>{emit('evidence',id,index);ai.locateEvidence(id,index)}" @export="downloadAnalysis" />
    <div v-else-if="!missingCaseModel && !errorMessage && (!ai.suggestions || ai.suggestions.length === 0)" class="ai-empty" data-testid="ai-suggestions-empty">
      <InboxOutlined class="ai-empty-icon" />
      <p>{{ t(ai.businessResult ? "generation.empty" : "ai.empty") }}</p>
      <a-button v-if="!ai.businessResult && openCaseSettings" data-testid="ai-empty-open-settings" @click="openCaseSettings?.()"><SettingOutlined />{{ t("requestAi.openSettings") }}</a-button>
    </div>
    <div v-else-if="ai.suggestions?.length" class="ai-suggest-list">
      <div
        v-for="row in ai.suggestions"
        :key="row.id"
        class="ai-suggest-row"
        :class="{ 'is-selected': ai.selectedIds.includes(row.id) }"
        data-testid="ai-suggest-item"
      >
        <a-checkbox
          :checked="ai.selectedIds.includes(row.id)"
          :disabled="ai.caseOverlap?.[row.id] === 'duplicate'"
          data-testid="ai-suggest-check"
          :aria-label="`${t('ai.selectCandidate')}: ${row.name}`"
          @update:checked="() => ai.toggleSelect(row.id)"
        />
        <div class="ai-suggest-main">
          <span class="ai-suggest-name" data-testid="ai-suggest-name">{{ row.name }}</span>
          <p class="ai-hint">{{ locale === "en" ? "AI suggestion · verify business expectations" : "AI 推断 · 业务预期待人工确认" }}</p>
          <p v-if="ai.caseOverlap?.[row.id]" class="ai-note is-warn">
            {{ ai.caseOverlap[row.id] === "duplicate" ? (locale === "en" ? "Duplicate case" : "已有相同用例") :
              ai.caseOverlap[row.id] === "rule" ? (locale === "en" ? "Shares input with a rule candidate" : "输入与规则候选有重叠") :
              (locale === "en" ? "Same input as another case" : "与其他用例输入相同") }}
          </p>
          <span class="ai-suggest-meta">
            <span data-testid="ai-suggest-scope" :title="row.scope">{{ t("ai.colScope") }}: {{ row.scope === "base" ? t("testWorkbench.baseCase") : row.scope }}</span>
            <span data-testid="ai-suggest-assertions">{{ t("ai.colAssertions") }}: {{ row.assertions.length }}</span>
            <span>{{ t("ai.preOperations") }}: {{ row.preOperations.length }}</span>
            <span data-testid="ai-suggest-postoperations">{{ t("ai.colPostOperations") }}: {{ row.postOperations.length }}</span>
            <span v-if="!ai.ruleSelections?.[row.id]">{{ t("aiReview.request", { count: Object.keys(row.parameters).length }) }}</span>
          </span>
          <AiContractChoices v-if="ai.contractOptions?.length" :ai="ai" :row="row" />
          <AiCaseImpact :parameters="row.parameters" :scripts="[...row.preOperations, ...row.postOperations].map(op => op.content)" />
          <p class="ai-hint">{{ t("aiReview.draft") }}</p>
          <p v-if="row.preOperations.length || row.postOperations.length" class="ai-note is-warn ai-script-warning">
            <WarningOutlined />{{ t(ai.scriptsAllowed ? 'aiReview.scriptRisk' : 'aiReview.noScripts') }}
          </p>
          <details class="ai-details">
            <summary>{{ t('ai.details') }}</summary>
            <h4>{{ t('ai.parameters') }}</h4>
            <dl v-if="Object.keys(row.parameters).length" class="ai-fields">
              <template v-for="(value, name) in row.parameters" :key="name"><dt>{{ name }}</dt><dd>{{ value }}</dd></template>
            </dl>
            <p v-else class="ai-hint">{{ t('ai.none') }}</p>
            <h4>{{ t('ai.conditions') }}</h4>
            <AiAssertionDetails v-for="assertion in row.assertions" :key="assertion.id" :assertion="assertion" />
            <dl v-for="explanation in ai.businessResult?.purpose === 'case-suggestion' ? ai.businessResult.explanations.filter(item => item.caseId === row.id) : []" :key="explanation.caseId" class="ai-fields">
              <dt>{{ t('ai.reason') }}</dt><dd>{{ explanation.reason }}</dd>
              <dt>{{ t('ai.evidence') }}</dt><dd>{{ explanation.evidenceIds.join(' · ') }}</dd>
            </dl>
            <p v-if="!row.assertions.length" class="ai-hint">{{ t('ai.none') }}</p>
            <section v-for="group in [{ key: 'preOperations', label: 'ai.preOperations', items: row.preOperations }, { key: 'postOperations', label: 'ai.postOperations', items: row.postOperations }] as const" :key="group.label">
              <h4>{{ t(group.label) }}</h4>
              <p v-if="!group.items.length" class="ai-hint">{{ t('ai.none') }}</p>
              <details v-for="(operation, index) in group.items" :key="operation.id" class="ai-operation"
                @toggle="reviewScript($event, scriptKey(row, group.key, index))">
                <summary>{{ t('ai.script') }} {{ index + 1 }}</summary>
                <pre class="ai-script-source">{{ operation.content }}</pre>
                <label v-if="ai.scriptsAllowed && ai.reviewedScripts.includes(scriptKey(row, group.key, index))">
                  <input type="checkbox" :data-testid="'ai-include-' + operation.id"
                    v-model="ai.includedScripts" :value="scriptKey(row, group.key, index)" />
                  {{ t('aiReview.include') }}
                </label>
              </details>
            </section>
          </details>
        </div>
      </div>
    </div>
    </div>
    <template #footer>
      <div class="ai-drawer-foot">
        <span v-if="adoptable" class="ai-foot-hint">{{ t('ai.selectedCount', { count: ai.selectedIds.length }) }}</span>
        <a-button data-testid="ai-dismiss-btn" @click="ai.dismissSuggestions()">{{ t('common.close') }}</a-button>
        <a-button
          v-if="adoptable"
          type="primary"
          :disabled="!ai.canAdopt"
          data-testid="ai-adopt-btn"
          @click="ai.adoptReviewed()"
        >
          {{ t("ai.adopt") }}
        </a-button>
      </div>
    </template>
  </a-drawer>
</template>
<style scoped>
.ai-return-analysis { position: fixed; inset: auto 1.5rem 2rem auto; z-index: 1180; background: var(--bg); border: 1px solid var(--border); }
</style>
