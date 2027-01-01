<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { captureReportFocus } from "../ai/evidenceNavigation.js";
import { useI18n } from "vue-i18n";
import { Button as AButton, Drawer as ADrawer } from "ant-design-vue";
import { ExclamationCircleOutlined, LoadingOutlined, FileTextOutlined, ReloadOutlined } from "@ant-design/icons-vue";
import type { createAiStore } from "../stores/ai.js";
import AiOutboundPreview from "./ai/AiOutboundPreview.vue";
import AiAssertionSuggestions from "./ai/AiAssertionSuggestions.vue";
import AiReportAnalysis from "./ai/AiReportAnalysis.vue";
import AiGenerationReview from "./ai/AiGenerationReview.vue";
import AiPreparation from "./ai/AiPreparation.vue";
import { settingsError } from "../ai/settingsErrors.js";
import AiCaseReview from "./ai/AiCaseReview.vue";
import "../styles/ai-presentation.css";
import "../styles/ai-review.css";

const emit=defineEmits<{evidence:[id:string, index?:number]}>();
type PolicyScope = "workspace" | "project" | "both";
const props = defineProps<{ ai: ReturnType<typeof createAiStore>; openCaseSettings?: () => void; openAiPolicy?: (source?: PolicyScope) => void; closeReviewOpen?: boolean }>();
const { t, te, locale } = useI18n();
const missingCaseModel = computed(() => !!props.openCaseSettings && props.ai.businessError === "missing-model");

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
  if(code==="ai-purpose-disabled")return settingsError(code,locale.value.startsWith("en"));
  return code ? te(`ai.errors.${code}`) ? t(`ai.errors.${code}`) : te(`aiSettings.errorCodes.${code}`) ? t(`aiSettings.errorCodes.${code}`) : t('ai.operationFailed') : '';
});

const tr=(zh:string,en:string)=>locale.value.startsWith('en')?en:zh;
const checking=ref(false), details=ref(false), saving=ref(false), notice=ref("");
const report=computed(()=>props.ai.businessPurpose==='report-analysis' || props.ai.businessResult?.purpose==='report-analysis');
const hasResult=computed(()=>!!props.ai.businessResult || props.ai.suggestions!==null);
const task=computed(()=>props.ai.businessResult?.generation?.task.kind ?? props.ai.outboundPreview?.preview.generation?.task.kind ??
  (["dataset","request","extract","bind"].includes(props.ai.requestedTask ?? "") ? props.ai.requestedTask : undefined));
const bundled=computed(()=>hasResult.value && !report.value && !task.value);
const empty=computed(()=>props.ai.businessResult?.purpose==="assertion-suggestion" ? !props.ai.businessResult.assertions.length
  : !report.value && !task.value && !props.ai.suggestions?.length);
const title=computed(()=>task.value?t('generation.'+task.value):hasResult.value?
  t("ai.drawerTitles."+props.ai.businessPurpose):report.value?t('ai.drawerTitles.report-analysis'):
  props.ai.businessPurpose==='case-suggestion'?tr("生成用例","Generate cases"):tr("生成断言","Generate assertions"));
const canPick=computed(()=>!!props.ai.settings?.models.length);
const destination=computed(()=>props.ai.outboundPreview?.preview.destination);
const body=ref<HTMLElement>();
const fieldReview=ref<InstanceType<typeof AiGenerationReview>>();
const reportReview=ref<InstanceType<typeof AiReportAnalysis>>();
const backLabel=computed(()=>checking.value || fieldReview.value?.checking
  ? tr("返回核对","Back to changes") : tr("返回审阅","Back to review"));
// The confirmation and the sent-content viewer can be nested. Neither
// should replace the other's return target or the two independent panes.
type ReviewLayer="check"|"details"|"exit";
const panes=[".ar-split .ar-list",".ar-split .ar-detail",".fields-review .wide",".report-reader .reading",".report-reader .detail"];
function captureReview(){
  const drawer=body.value?.closest(".ant-drawer-content");
  const origin=document.activeElement instanceof HTMLElement && drawer?.contains(document.activeElement)
    ? document.activeElement : undefined;
  const selection=(origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement) &&
    origin.selectionStart!==null && origin.selectionEnd!==null
    ? {start:origin.selectionStart,end:origin.selectionEnd,direction:origin.selectionDirection??"none"} as const : undefined;
  // Assertion lists and editable table cells are recreated on leaving the
  // check. Reacquire the same control within the same generation only.
  const label=origin?.getAttribute("aria-label"), id=origin?.dataset.testid;
  const matching=()=>Array.from(drawer?.querySelectorAll<HTMLElement>("input,select,textarea,button")??[]).filter(el=>
    el.tagName===origin?.tagName && el.getAttribute("aria-label")===label && el.dataset.testid===id);
  const ordinal=origin ? matching().indexOf(origin) : -1;
  const positions=[undefined,...panes].flatMap(selector=>{
    const element=selector ? body.value?.querySelector<HTMLElement>(selector) : body.value?.parentElement;
    return element ? [{selector,top:element.scrollTop,left:element.scrollLeft}] : [];
  });
  return ()=>{
    for(const {selector,top,left} of positions){
      const el=selector ? body.value?.querySelector<HTMLElement>(selector) : body.value?.parentElement;
      if(el){el.scrollTop=top;el.scrollLeft=left;}
    }
    const target=origin?.isConnected ? origin : ordinal>=0 ? matching()[ordinal] : undefined;
    (target??body.value)?.focus({preventScroll:true});
    if(selection && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart!==null){
      target.setSelectionRange(selection.start,selection.end,selection.direction);
    }
  };
}
const returns:Partial<Record<ReviewLayer,()=>void>>={};
let navigation=0;
function changeLayer(layer:ReviewLayer,enter:boolean){
  const version=++navigation;
  const restore=returns[layer];
  if(enter)returns[layer]=captureReview();
  else delete returns[layer];
  void nextTick(()=>{
    if(version!==navigation || !props.ai.drawerOpen || props.closeReviewOpen)return;
    if(layer==="exit" && document.activeElement!==document.body &&
        !body.value?.closest(".ant-drawer-content")?.contains(document.activeElement))return;
    if(!enter){restore?.();return;}
    const viewport=body.value?.parentElement;
    if(viewport)viewport.scrollTop=0;
    body.value?.focus({preventScroll:true});
  });
}
function showDetails(){
  details.value=!details.value;
  changeLayer("details",details.value);
}
function confirmStep(){
  checking.value=!checking.value;
  changeLayer("check",checking.value);
  notice.value="";
}
function keepChanges() {
  return !props.ai.userEdited || window.confirm(tr('放弃本次对建议的编辑？原业务草稿将保留。','Discard edits to the suggestions? The original draft will be kept.'));
}
function close(){
  const ai=props.ai;
  if(props.closeReviewOpen || saving.value || ai.checkingScripts || fieldReview.value?.busy) return;
  if(ai.businessOperationId){void ai.stopGeneration(true);return;}
  if(details.value){showDetails();return;}
  if(reportReview.value?.leaveDetail())return;
  if(fieldReview.value?.leaveCheck())return;
  if(checking.value){confirmStep();return;}
  if(!keepChanges())return;
  ai.dismissSuggestions();
}
function regenerate(){
  if(keepChanges())void props.ai.refreshPreparation();
}
async function adopt(){
  if(saving.value || !props.ai.canAdopt)return;
  saving.value=true;
  try{
    const withScripts=props.ai.includedScripts.length>0;
    const count=await props.ai.adoptReviewed();
    if(withScripts && !props.ai.scriptsAllowed && !props.ai.includedScripts.length){notice.value="";return;}
    if(!count && !props.ai.businessError)notice.value=tr("无法采用，请核对来源、重复项或脚本权限。","Check source, duplicates or script permissions before applying.");
  }catch{notice.value=t("ai.operationFailed");}
  finally{saving.value=false;}
}
let finishReveal:((restore:boolean)=>void)|undefined;
function locateReport(id:string,index?:number){
  finishReveal?.(false);
  const source=props.ai.businessResult;
  const finish=captureReportFocus();
  finishReveal=restore=>finish(restore && !props.ai.drawerOpen && source===props.ai.businessResult && props.ai.canReturnAnalysis());
  emit('evidence',id,index);
  props.ai.locateEvidence(id,index);
}
function afterChange(open:boolean){
  if(open)return;
  finishReveal?.(true);
  finishReveal=undefined;
}
onBeforeUnmount(()=>finishReveal?.(false));
function downloadAnalysis(){
  try {
    const file=props.ai.exportAnalysis();
    if(!file)throw new Error("analysis-unavailable");
    const url=URL.createObjectURL(new Blob([file.content],{type:"text/plain;charset=utf-8"}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download=file.filename;
    try{anchor.click();notice.value="";}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  } catch {notice.value=tr("导出失败，请重试。","Could not export. Try again.");}
}
watch(()=>props.ai.businessResult,()=>{
  ++navigation;
  delete returns.check;
  delete returns.details;
  delete returns.exit;
  details.value=false;checking.value=false;notice.value="";
  void nextTick(()=>{if(body.value?.parentElement)body.value.parentElement.scrollTop=0;});
});
// Capture before the blocking confirmation makes this subtree inert. After
// cancellation, restore only if the same drawer still owns the interaction.
watch([()=>props.closeReviewOpen,()=>props.ai.drawerOpen],([covered,open])=>{
  if(!open){delete returns.exit;return;}
  if(covered){
    if(body.value?.closest(".ant-drawer-content")?.contains(document.activeElement))changeLayer("exit",true);
  }else if(returns.exit)changeLayer("exit",false);
});
</script>
<template>
  <button v-if="!ai.configDialogOpen && ai.canResumeStopped" type="button" data-testid="ai-resume-stopped"
    class="ai-btn-ghost ai-global-return" @click="ai.resumeStopped()">{{tr("继续准备 AI 请求","Resume AI setup")}}</button>
  <button v-if="!ai.drawerOpen && !ai.configDialogOpen && ai.reportReturnHost!=='native' && ai.businessResult?.purpose==='report-analysis' && ai.canReturnAnalysis()" type="button"
    data-testid="ai-return-analysis" class="ai-btn-ghost ai-global-return" @click="ai.returnToAnalysis()">{{tr('返回 AI 分析','Return to analysis')}}</button>
  <a-drawer :open="ai.drawerOpen" :z-index="1200" :root-style="{zIndex:1200}" :title="title"
    :width="hasResult ? 'min(1000px, 100vw)' : 'min(552px, 100vw)'" data-testid="ai-suggestions-drawer"
    :body-style="{padding:hasResult?'0':'20px'}" @close="close" @after-open-change="afterChange">
    <template #extra>
      <div class="ar-head">
        <button type="button" v-if="ai.lastPreview && hasResult" class="ar-link" data-testid="ai-generation-detail" @click="showDetails">
          <FileTextOutlined/> {{details?backLabel:tr('生成详情','Generation details')}}
        </button>
        <span v-if="hasResult" data-testid="ai-source-tag">{{ t("ai.sourceTag") }} · {{ai.outboundConnection?.displayName || ai.businessResult?.model?.modelId}}</span>
      </div>
    </template>
    <div class="ai-assistance ar-pane" ref="body" tabindex="-1" :inert="closeReviewOpen || undefined"
      @keydown.esc.capture="closeReviewOpen && $event.stopPropagation()">
      <div v-if="notice" class="ai-note is-warn" role="alert">{{notice}}</div>
      <div v-if="missingCaseModel && !canPick" class="ai-model-required">
        <div class="ai-alert is-warn"><ExclamationCircleOutlined /><p role="alert">{{ t("aiReview.configure", { purpose: t('aiSettings.purposes.' + ai.businessPurpose) }) }}</p></div>
        <a-button data-testid="ai-open-case-settings" @click="openCaseSettings?.()">{{ t("requestAi.openSettings") }}</a-button>
      </div>
      <div v-else-if="errorMessage && !(missingCaseModel && canPick)" class="ai-alert is-fail"><ExclamationCircleOutlined/><p role="alert">{{errorMessage}}</p></div>
      <div v-if="ai.businessError?.startsWith('ai-policy-')" class="ai-note is-warn">
        {{ t(restriction ? "aiLibrary.policy" : "aiLibrary.unknownPolicy") }}
        <a-button v-if="openAiPolicy" data-testid="ai-policy-link" @click="openAiPolicy(restriction?.scope)">{{t("aiLibrary.policyLink")}}</a-button>
      </div>
      <section v-if="ai.lastPreview && details" class="ar-check">
        <AiOutboundPreview :preview="ai.lastPreview" :connection="ai.outboundConnection" sent inspect-only :report-location="ai.reportLocation"/>
      </section>
      <div v-show="!details">
    <section v-if="ai.businessOperationId" role="status" class="ai-progress">
      <p class="ai-progress-title"><LoadingOutlined /> {{ ai.businessProgress ? t(`ai.phases.${ai.businessProgress.phase}`) : t('ai.waitingForProgress') }}</p>
      <div class="ai-progress-meta">
        <span>{{ t('ai.localElapsed') }}: {{ ai.businessElapsedMs }} ms</span>
        <span v-if="ai.businessProgress">{{ t('ai.attempt') }}: {{ ai.businessProgress.attempt }}</span>
        <span v-if="ai.businessProgress?.receivedBytes !== undefined">{{ t('ai.received') }}: {{ ai.businessProgress.receivedBytes }} {{ t('ai.bytes') }}</span>
      </div>

    </section>
    <AiGenerationReview ref="fieldReview" v-else-if="ai.businessResult?.generation" :ai="ai" :info="ai.businessResult.generation" @regenerate="regenerate"
      @checking="changeLayer('check',$event)"/>
    <AiReportAnalysis ref="reportReview" v-else-if="ai.businessResult?.purpose==='report-analysis'" :result="ai.businessResult" :location="ai.reportLocation"
      :can-locate="ai.canLocateEvidence" :visible="ai.drawerOpen" :can-view-report="!ai.returnedEvidenceId" @original="ai.drawerOpen=false" :returned-evidence-id="ai.returnedEvidenceId"
      @regenerate="regenerate" @locate="locateReport" @export="downloadAnalysis" />
    <div v-else-if="hasResult && empty" class="ai-empty" data-testid="ai-suggestions-empty">{{t('generation.empty')}}</div>
    <AiAssertionSuggestions v-else-if="ai.businessResult?.purpose==='assertion-suggestion'" :ai="ai" :checking="checking"/>
    <AiCaseReview v-else-if="ai.suggestions?.length" :ai="ai" :checking="checking"/>
    <AiPreparation v-else-if="(ai.requestedTask || ai.outboundPreview || ai.contentChoices) && !(missingCaseModel && !canPick)"
      :ai="ai" :settings="!!openCaseSettings" @settings="openCaseSettings?.()" />
    <div v-else-if="!ai.businessError && !ai.suggestLoading" class="ai-empty" data-testid="ai-suggestions-empty">
      {{tr('暂无建议','No suggestions')}}<a-button v-if="openCaseSettings" data-testid="ai-empty-open-settings" @click="openCaseSettings()">{{ t("requestAi.openSettings") }}</a-button>
    </div>
      </div>
    </div>
    <template v-if="!hasResult || bundled || details" #footer>
      <div class="ar-foot">
        <template v-if="details">
          <a-button @click="showDetails">{{backLabel}}</a-button>
        </template>
        <template v-else-if="ai.businessOperationId">
          <a-button data-testid="ai-cancel-operation" @click="ai.stopGeneration()">{{report?tr('停止分析','Stop analysis'):tr('停止生成','Stop generating')}}</a-button>
        </template>
        <template v-else-if="bundled">
          <span>{{t("ai.selectedCount",{count:ai.selectedIds.length})}}</span>
          <a-button type="text" v-if="!checking" data-testid="ai-regenerate" @click="regenerate"><ReloadOutlined/>{{tr("重新生成","Regenerate")}}</a-button>
          <a-button v-if="checking" :disabled="saving" @click="confirmStep">{{tr('继续编辑','Keep editing')}}</a-button>
          <a-button v-if="checking" :disabled="saving" @click="keepChanges() && ai.dismissSuggestions()">{{t("common.cancel")}}</a-button>
          <a-button v-if="!empty" type="primary" :disabled="!ai.canAdopt || saving" :loading="saving" :data-testid="checking?'ai-confirm-adopt':'ai-adopt-btn'"
            @click="checking ? adopt() : confirmStep()">{{checking?tr("应用到草稿","Apply to draft"):tr("核对变更 →","Review changes →")}}</a-button>
        </template>
        <template v-else>
          <span v-if="destination" :title="destination.baseUrl">{{tr('发送至','Send to')}} {{ai.outboundPreview?.preview.outbound?.target || ai.outboundConnection?.name || destination.baseUrl}}</span>
          <a-button data-testid="ai-dismiss-btn" @click="close">{{t('common.cancel')}}</a-button>
          <a-button v-if="ai.outboundPreview" type="primary" data-testid="ai-confirm-send" :disabled="ai.suggestLoading" @click="ai.confirmAssistance()">
            {{report?tr("确认发送并分析","Send and analyze"):tr("确认发送并生成","Send and generate")}}
          </a-button>
          <a-button v-else-if="!missingCaseModel && ai.businessError!=='ai-purpose-disabled' && (ai.contentChoices || ai.requestedTask)" type="primary"
            data-testid="ai-repreview-content" :loading="ai.suggestLoading" @click="ai.repreviewContent()">{{t("ai.repreview")}}</a-button>
        </template>
      </div>
    </template>
  </a-drawer>
</template>
