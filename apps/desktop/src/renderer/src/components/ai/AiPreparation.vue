<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { EyeOutlined, SafetyOutlined } from "@ant-design/icons-vue";
import type { AiStore } from "../../stores/ai.js";
import AiInvocationModel from "./AiInvocationModel.vue";
import AiOutboundPreview from "./AiOutboundPreview.vue";
import { aiFactTitle } from "../../ai/presentation.js";
import { bindingColumns } from "../../../../shared/ai/generation.js";

const props = defineProps<{ ai: AiStore; settings: boolean }>();
defineEmits<{ settings: [] }>();
const { t, locale } = useI18n();
const tr = (zh: string, en: string) => locale.value.startsWith("en") ? en : zh;
const preview = computed(() => props.ai.outboundPreview?.preview);
const target = computed(() => preview.value?.destination ?? props.ai.contentChoices?.destination);
const resource = computed(() => preview.value?.outbound?.resource);
const detailed = ref(false);
const current = computed(() => props.ai.requestedTask);
const isReport = computed(() => props.ai.businessPurpose === "report-analysis");
const fields = computed(() => {
  if (!preview.value?.outbound) return [];
  if (preview.value.generation) return preview.value.generation.task.kind === "extract" ? [] : ["path","query","headers"];
  return isReport.value ? ["path","query","headers"] :
    ["path","query","headers","examples","documentation","cases"];
});
const allowed = (field: string) => !preview.value?.outbound?.excludeFields.includes(field);
function toggleField(field: string) {
  const excluded = preview.value?.outbound?.excludeFields ?? [];
  void props.ai.excludeFields(allowed(field) ? [...excluded, field] : excluded.filter(key => key !== field));
}
const bodies = computed(() => props.ai.contentChoices?.bodies);
const offered = computed(() => props.ai.generationDataset ? bindingColumns(props.ai.generationDataset) : []);
const picked = computed(() => preview.value?.generation?.columns ?? []);
function toggleColumn(column: string) {
  const columns = offered.value.filter(name=>name===column ? !picked.value.includes(name) : picked.value.includes(name));
  if (columns.length) void props.ai.restrictBindingColumns(columns);
}
const showBodies = computed(() => !preview.value?.generation && !["request","dataset","extract","bind"].includes(current.value ?? ""));
let timer: ReturnType<typeof setTimeout> | undefined;
function change(value: string) {
  props.ai.updateRequirement(value);
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (props.ai.fieldsDirty && !props.ai.configDialogOpen && props.ai.drawerOpen) void props.ai.refreshPreparation();
  }, 400);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <section class="ai-preparation">
    <div class="ai-context" v-if="resource || ai.reviewApi">
      <strong>{{ resource?.api || ai.reviewApi?.contract.metadata.name || resource?.project }}</strong>
      <span v-if="ai.reviewTarget">{{ ai.reviewTarget.name }}</span>
      <small v-if="preview">{{ t(preview.source.unsaved ? 'ai.unsavedDraft' : 'ai.savedSource') }}</small>
    </div>
    <label class="requirements">{{ isReport ? tr('分析要求','Analysis instructions') : tr('生成要求','Instructions') }}
      <textarea maxlength="4096" rows="3" data-testid="ai-instruction"
        :value="ai.instruction" @input="change(($event.target as HTMLTextAreaElement).value)"
        :placeholder="isReport ? tr('选填，例如定位首次失败及其影响','Optional, e.g. identify the first failure and its impact') : tr('选填，说明希望覆盖的业务场景或约束','Optional scenarios or constraints')" />
    </label>
    <AiInvocationModel :ai="ai" :task="current" :model-value="ai.invocationModel" :inactive="ai.businessError==='ai-purpose-disabled'"
      :resolved-id="target?.modelProfileId" :origin="target?.modelSource" :hide-settings="!settings" :disabled="ai.suggestLoading"
      @update:model-value="ai.selectInvocationModel($event)" @settings="$emit('settings')" />
    <template v-if="ai.contentChoices">
      <div class="section-title">
        <strong>{{tr('发送内容','Content to send')}}</strong>
        <button v-if="preview" class="ai-btn-ghost" type="button" data-testid="ai-show-preview"
          :aria-expanded="detailed" @click="detailed=!detailed"><EyeOutlined/> {{detailed ? tr('收起预览','Hide preview') : tr('查看预览','Preview')}}</button>
      </div>
      <div class="send-items" data-testid="ai-content-choices">
        <template v-if="current==='bind' && offered.length">
          <strong class="column-label">{{tr('仅发送勾选的列名','Only selected column names')}} · {{props.ai.generationDataset?.name}}</strong>
          <label v-for="column in offered" :key="column"><input type="checkbox"
            :data-testid="'ai-send-column-'+column" :checked="picked.includes(column)"
            :disabled="ai.suggestLoading || !preview || (picked.length===1 && picked.includes(column))"
            @change="toggleColumn(column)"/>{{column}}</label>
          <strong class="column-label">{{tr('目标字段','Target fields')}}</strong>
        </template>
        <label v-if="!isReport"><input type="checkbox" checked disabled />
          {{preview?.generation ? t('generation.mapping') : t('ai.outboundItems.contract')}}</label>
        <label v-for="field in fields" :key="field"><input type="checkbox" :data-testid="'ai-send-'+field"
          :disabled="ai.suggestLoading" :checked="allowed(field)" @change="toggleField(field)" />
          {{ t('ai.dispatch.fields.'+field) }}</label>
        <label v-for="(item,i) in showBodies ? bodies?.items : []" :key="item.location" :title="item.location">
          <input type="checkbox" data-testid="ai-content-body"
            :checked="ai.contentChoices.bodySelection.includes(item.location)"
            :disabled="ai.suggestLoading" @change="ai.toggleContentBody(item.location).then(()=>{ if(!isReport && !ai.businessError) ai.repreviewContent() })" />
          {{ item.kind === 'response' ? tr('响应正文','Response body') : tr('请求正文','Request body') }}
          <small v-if="bodies && bodies.total>1">{{i+1}} · {{item.location}}</small>
        </label>
      </div>
      <div v-if="bodies && showBodies && (bodies.nextCursor || bodies.total>bodies.returned)" class="ai-btn-row">
        <button type="button" @click="ai.contentPage('bodies')">{{ t('ai.firstPage') }}</button>
        <button type="button" :disabled="!bodies.nextCursor" @click="ai.contentPage('bodies',true)">{{ t('ai.nextPage') }}</button>
        <span v-if="!bodies.complete">{{ t('ai.catalogIncomplete') }}</span>
      </div>
      <details v-if="ai.canSelectContentEvidence" class="evidence" :open="!preview">
        <summary data-testid="ai-preview-count">{{ t('ai.evidenceSelection') }} ·
          {{ t('ai.previewCount',{selected: ai.contentEvidenceIds?.length ?? ai.contentChoices.evidence.selectable,total:ai.contentChoices.evidence.total}) }}</summary>
        <section v-for="page in [ai.contentChoices.evidence]" :key="page.section">
          <div class="section-title"><small>{{ t('ai.catalogCounts', { total:page.total,selectable:page.selectable,omitted:page.omitted }) }}</small>
            <button type="button" class="ai-btn-ghost" :disabled="ai.suggestLoading" @click="ai.clearContentEvidence()" data-testid="ai-clear-evidence">{{ t('ai.clearEvidence') }}</button></div>
          <p v-if="!page.complete" class="ai-note is-warn">{{ t('ai.catalogIncomplete') }}</p>
          <ul class="ai-choice-list">
            <li v-for="item in page.items" :key="item.id">
              <label><input type="checkbox" data-testid="ai-content-evidence"
                :checked="ai.contentEvidenceIds===null || ai.contentEvidenceIds.includes(item.id)" :disabled="ai.suggestLoading"
                @change="ai.toggleContentEvidence(item.id)" />
                {{ item.kind === 'contract' ? t('ai.outboundItems.contract') : aiFactTitle({ ...item,purpose:'report-analysis',value:null }, t) }}
                · {{ item.location }} · {{ t('ai.evidenceStates.'+item.state) }}</label>
            </li>
          </ul>
          <div class="ai-btn-row" v-if="page.total>page.returned || page.nextCursor">
            <button type="button" :disabled="ai.suggestLoading" @click="ai.contentPage('evidence')">{{ t('ai.firstPage') }}</button>
            <button type="button" :disabled="ai.suggestLoading || !page.nextCursor" @click="ai.contentPage('evidence', true)">{{ t('ai.nextPage') }}</button>
          </div>
          <button class="ai-btn-ghost" type="button" data-testid="ai-refresh-preview" :disabled="ai.suggestLoading" @click="ai.repreviewContent()">{{t("ai.repreview")}}</button>
        </section>
      </details>
      <div class="ai-safety"><SafetyOutlined/> {{tr('已做脱敏，请核对自填内容','Redaction applied. Check your own text.')}}</div>
      <AiOutboundPreview v-if="preview" v-show="detailed" inspect-only :preview="preview" :connection="ai.outboundConnection" :report-location="ai.reportLocation"/>
    </template>
  </section>
</template>

<style scoped>
.ai-preparation,.requirements{display:grid;gap:18px;min-width:0}
.ai-preparation>*{min-width:0}
.requirements{gap:8px;font-weight:600}
.requirements textarea{box-sizing:border-box;width:100%;color:var(--text);background:var(--control-bg);font:inherit;font-weight:400;resize:vertical;min-height:74px;padding:8px 10px;border:1px solid var(--border-strong);border-radius:6px}
.requirements textarea:focus{border-color:var(--accent);outline:2px solid var(--accent-weak)}
.ai-context,.section-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ai-context{padding-bottom:14px;border-bottom:1px solid var(--border)}
.ai-context small{color:var(--text-secondary);margin-left:auto}
.section-title{justify-content:space-between}
.send-items{display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:14px 8px}
.send-items label{display:flex;align-items:center;gap:6px;overflow-wrap:anywhere}
.column-label{grid-column:1/-1;font-size:12px;color:var(--text-secondary)}
input{accent-color:var(--accent)}
.evidence{border:1px solid var(--border);border-radius:7px;padding:10px}
.evidence summary{cursor:pointer;font-weight:600}
.evidence ul{max-height:235px;overflow:auto}
.ai-safety{font-size:12px;color:var(--text-secondary);display:flex;align-items:center;gap:6px}
.ai-safety :deep(svg){color:var(--pass)}
</style>
