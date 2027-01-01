<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ArrowLeftOutlined, CheckCircleOutlined, DeleteOutlined, LinkOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, SlidersOutlined } from "@ant-design/icons-vue";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { effectiveModel, usageOf } from "@apitern/core/ai/config";
import type { AiDirectoryModel } from "../../../../shared/ai/contract.js";
import type { AiStore } from "../../stores/ai.js";
import { supportsModelDiscovery } from "../../../../shared/ai/discovery.js";
import { connectionLabel, hasCredential, modelDefaults, modelDisambiguator, type PublicConnection } from "../../ai/settings.js";
import { aiUses, copyRoutes, routePatch, usageLabel, type AiTask, type AiUse } from "../../ai/routing.js";
import { changeModelId, createModelRow, submittedModel, validateModelRow, type ModelRow, type RowIssue } from "../../ai/modelRows.js";
import AiRowLimit from "./AiRowLimit.vue";
import AiModelLimits from "./AiModelLimits.vue";
import AiProfileFields from "./AiProfileFields.vue";
const props = defineProps<{ ai:AiStore; providerId:string; fixed:boolean; suggestionTask?:AiTask; pendingConnection?:string }>();
const emit = defineEmits<{ cancel: []; saved:[id:string]; edit:[id:string] }>();
const { t, locale } = useI18n();
const tr = (zh:string, en:string) => locale.value.startsWith("en") ? en : zh;
const clone = <T,>(value:T):T => JSON.parse(JSON.stringify(value));
const settings = computed(() => props.ai.settings!);
const id = ref(props.providerId);
const provider = computed(() => settings.value.connections.find(c=>c.id===id.value));
const blocked = computed(() => !provider.value || props.ai.pendingConnectionAudienceId===id.value || props.pendingConnection === id.value);
const ready = computed(() => !blocked.value && !!provider.value && hasCredential(provider.value));
const available = computed(() => !!provider.value && supportsModelDiscovery(provider.value));
const discovery = ref(false), selected = ref<string[]>([]), query=ref(""), hideAdded=ref(false), stale=ref(false);
const rows = ref<ModelRow[]>([]);
const userSelected = ref<string[]>([]), expanded=ref(""), invalidLimits=ref(new Set<string>());
const bulk=ref(false), context=ref(""), output=ref("");
const firstDefault=ref(false), defaultId=ref("");
const customContext=ref(""), customOutput=ref("");
const validCustom = (kind:string, raw:string) => Number.isSafeInteger(Number(raw)) && Number(raw) >= (kind==="context" ? 1 : 16);
const applicable = computed(() => !!(context.value || output.value) &&
  (context.value !== "custom" || validCustom("context",customContext.value)) &&
  (output.value !== "custom" || validCustom("output",customOutput.value)));
function resetBulk() {
  context.value=output.value=customContext.value=customOutput.value="";
  bulk.value=false;
}
function mixed(kind:string) {
  const key=kind==="context"?"contextWindowTokens":"maxOutputTokens";
  return new Set(rows.value.filter(row=>userSelected.value.includes(idOf(row))).map(row=>row.model.limits?.[key])).size>1;
}
const assignment=ref(false);
const uses=ref<AiUse[]>([]);
const suggested = computed(() => props.suggestionTask ? usageOf(props.suggestionTask) : undefined);
const mark = ref(""), focusId=ref(""), conflict=ref(false), needsReview=ref(false), issueSeen=ref(false);
const directoryRemoved = ref<string[]>([]);
const panel = ref<HTMLElement>();
const firstAddition = computed(() => !settings.value.models.length);
const dirtyValue = () => JSON.stringify([rows.value.map(r=>[r.model,r.initializeReasoning,r.invalidLimit]),firstDefault.value,assignment.value,uses.value,defaultId.value]);
const hasDraft = () => dirtyValue() !== mark.value || !!selected.value.length || !!directoryRemoved.value.length;
const suffix = (index:number) => index ? "-" + index : "";
const plain = (row:ModelRow) => !row.model.modelId.trim() && !row.model.displayName?.trim();
const idOf = (row:ModelRow) => row.model.id;
function reset(c:PublicConnection) {
  id.value=c.id;
  const row = createModelRow(c, modelDefaults(c, props.ai.catalog?.catalog).modelId);
  rows.value=[row];
  selected.value=[]; userSelected.value=[]; expanded.value=""; discovery.value=false;
  query.value=""; hideAdded.value=false; invalidLimits.value.clear();
  issueSeen.value=conflict.value=stale.value=needsReview.value=false; directoryRemoved.value=[];
  const existing = props.suggestionTask ? effectiveModel(settings.value, props.suggestionTask) : undefined;
  firstDefault.value = firstAddition.value && !suggested.value;
  assignment.value = !!suggested.value && !existing?.modelProfileId && !existing?.disabled &&
    !effectiveModel(settings.value,suggested.value).modelProfileId;
  uses.value = assignment.value && suggested.value ? [suggested.value] :
    aiUses.filter(use => !effectiveModel(settings.value, use).disabled && !effectiveModel(settings.value, use).modelProfileId);
  defaultId.value=row.model.id; focusId.value=idOf(row); resetBulk();
  mark.value=dirtyValue();
}
if (provider.value) reset(provider.value);
function switchProvider(event:Event) {
  const el=event.target as HTMLSelectElement;
  if(el.value===id.value)return;
  const next = settings.value.connections.find(c=>c.id===el.value);
  if(!next || (hasDraft() && !window.confirm(t("aiLibrary.confirmDiscard")))) { el.value=id.value; return; }
  void props.ai.cancelAuxiliary();
  props.ai.discovery=null; props.ai.settingsIssue=null; props.ai.error=null;
  reset(next);
}
function setInvalid(row:ModelRow, field:string, invalid:boolean) {
  const key = idOf(row)+field;
  if(invalid) invalidLimits.value.add(key);
  else invalidLimits.value.delete(key);
  if (invalidLimits.value.has(idOf(row)+"context") || invalidLimits.value.has(idOf(row)+"output")) row.invalidLimit = true;
  else delete row.invalidLimit;
}
const reviewed = computed(() => {
  const seen = new Set<string>();
  return rows.value.map((row,index) => {
    const empty=plain(row);
    const issue = empty ? undefined : validateModelRow(row,settings.value,seen);
    return { row,index,empty,issue };
  });
});
const valid = computed(() => reviewed.value.filter(r=>!r.empty && !r.issue).map(r=>r.row));
const pendingProfiles = computed(() => valid.value.map(r => r.model));
function defaultName(row: ModelRow) {
  const model = row.model;
  return [model.displayName, model.modelId, modelDisambiguator(pendingProfiles.value, model)].filter(Boolean).join(" · ");
}
const remaining = computed(() => reviewed.value.filter(r=>r.issue));
const disabled = computed(() => !valid.value.length || !!pending.value.length || conflict.value || stale.value || blocked.value ||
  firstDefault.value && !valid.value.some(r=>idOf(r)===defaultId.value) ||
  assignment.value && uses.value.length>0 && !valid.value.some(r=>idOf(r)===defaultId.value) );
const errors = (issue:RowIssue) => {
  if(issue.category!=="invalid") return t("aiLibrary."+issue.category);
  if(issue.field==="totalOutputTokens") return t("aiLibrary.totalConflict",{range:issue.range});
  if(issue.field==="maxOutputTokens") return t("aiLibrary.outputConflict");
  if(issue.field==="id") return tr("模型 ID 必填，不含控制字符，最多 256 字符","Provide an ID of up to 256 characters without controls");
  if(issue.field==="name") return tr("显示名称不得包含控制字符，最多 256 字符","Use up to 256 characters without controls for the display name");
  if(issue.field==="limit") return t("aiLibrary.autoInvalid");
  return t("aiSettings.invalid")+" · "+(issue.field ?? "");
};
const directory = computed(() => props.ai.discovery?.models ?? []);
const saved = computed(() => new Set(settings.value.models.filter(m=>m.connectionId===id.value && m.protocol===provider.value?.protocols[0]).map(m=>m.modelId)));
const queued = computed(() => new Set(rows.value.filter(r=>r.model.protocol===provider.value?.protocols[0] && !placeholder(r)).map(r=>r.model.modelId.trim())));
const shown = computed(() => directory.value.map((m,index)=>({ m,index, added:saved.value.has(m.id), queued:queued.value.has(m.id) }))
  .filter(r=>(!hideAdded.value||!r.added) && [r.m.name,r.m.id].some(v=>v?.toLowerCase().includes(query.value.trim().toLowerCase()))));
const pickable = computed(() => shown.value.filter(x=>!x.added&&!x.queued).map(x=>x.m.id));
const checked = computed(() => pickable.value.filter(v=>selected.value.includes(v)).length);
const pending = computed(() => selected.value.filter(v=>!saved.value.has(v)&&!queued.value.has(v)));
function pickAll(event:Event) {
  selected.value=(event.target as HTMLInputElement).checked ? [...new Set([...selected.value,...pickable.value])] : selected.value.filter(v=>!pickable.value.includes(v));
}
function checkRows(event:Event) {
  userSelected.value=(event.target as HTMLInputElement).checked ? rows.value.filter(r=>!plain(r)).map(idOf) : [];
}
const countRows = computed(() => rows.value.filter(r=>!plain(r)).length);
function placeholder(row:ModelRow) {
  return rows.value.length===1 && rows.value[0]===row && dirtyValue()===mark.value;
}
function metadata(m:AiDirectoryModel) {
  return [m.protocols?.join(", "), m.inputs?.length ? tr("输入","In")+ " " +m.inputs.join(", ") : "",
    m.outputs?.length ? tr("输出","Out")+" "+m.outputs.join(", "):"", m.reasoning===undefined ? "" : m.reasoning?tr("支持推理","Reasoning"):tr("不支持推理","No reasoning")].filter(Boolean).join(" · ");
}
function capacity(v?:number) {
  return v ? (v%1024===0 ? (v/1024)+"K" : v.toLocaleString(locale.value)) : t("aiLibrary.unknown");
}
async function discover(refresh=false) {
  if(!available.value || !ready.value || props.ai.testing)return;
  discovery.value=true;
  if (!refresh && props.ai.discovery) return;
  const current = id.value;
  await props.ai.runAuxiliary("discover",current);
  if(current!==id.value || !props.ai.discovery || props.ai.discovery.status!=="available")return;
  const visible = new Set(directory.value.map(m=>m.id));
  directoryRemoved.value=[...new Set([...directoryRemoved.value,...selected.value])].filter(v=>!visible.has(v));
  selected.value=selected.value.filter(v=>visible.has(v));
  needsReview.value=false;
}
function asManual() {
  directoryRemoved.value=[];
  needsReview.value=false;
  enqueue(true);
}
function enqueue(manual=false) {
  if(!provider.value || !pending.value.length || needsReview.value && !manual)return;
  const extra=pending.value.map(value=> createModelRow(provider.value!,value, manual ? undefined : directory.value.find(m=>m.id===value)));
  if (rows.value.length===1 && (plain(rows.value[0]!) || placeholder(rows.value[0]!))) {
    rows.value=[];
    defaultId.value=idOf(extra[0]!);
  }
  rows.value.push(...extra);
  selected.value=[]; discovery.value=false;
  userSelected.value=extra.map(idOf);
  expanded.value="";
  void focus(idOf(extra[0]!));
}
async function focus(key:string) {
  focusId.value=key;
  await nextTick();
  panel.value?.querySelector<HTMLInputElement>('[data-row="'+key+'"] input[data-testid^="model-id"]')?.focus();
}
function add() {
  const row=createModelRow(provider.value!);
  rows.value.push(row);
  void focus(idOf(row));
}
function remove(row:ModelRow) {
  const key=idOf(row), index=rows.value.indexOf(row);
  rows.value.splice(index,1);
  if(expanded.value===key)expanded.value="";
  if(defaultId.value===key){ defaultId.value=""; firstDefault.value=false; assignment.value=false; }
  userSelected.value=userSelected.value.filter(id=>id!==key);
  if(!rows.value.length)add();
  else void focus(idOf(rows.value[Math.min(index,rows.value.length-1)]!));
}
function paste(event:ClipboardEvent,index:number) {
  const raw=event.clipboardData?.getData("text/plain");
  if(!raw || !/[\r\n]/.test(raw))return;
  event.preventDefault();
  const ids=raw.split(/\r\n|\n|\r/).map(line=>line.trim()).filter(Boolean);
  if(!ids.length)return;
  const prior=rows.value[index]!;
  if(plain(prior) || placeholder(prior)) changeModelId(prior,provider.value!,ids.shift()!);
  rows.value.splice(index+1,0,...ids.map(v=>createModelRow(provider.value!,v)));
  issueSeen.value=true;
}
function updateId(row:ModelRow,event:Event) {
  changeModelId(row,provider.value!,(event.target as HTMLInputElement).value);
  row.touched=false;
  if(plain(row))userSelected.value=userSelected.value.filter(id=>id!==idOf(row));
}
function prepareProtocol(row:ModelRow) {
  row.model.capabilities={status:"unconfirmed",source:"manual"};
  row.model.budgets={}; row.model.purposeBudgets={}; delete row.model.limits;
  row.initializeReasoning=false;
  delete row.directory;
}
function applyBulk() {
  if(!applicable.value)return;
  for(const row of rows.value.filter(r=>userSelected.value.includes(idOf(r)))) {
    const limits={...row.model.limits};
    for(const [key,setting] of [["contextWindowTokens",context.value],["maxOutputTokens",output.value]] as const) {
      if(setting==="auto")delete limits[key];
      else if(setting)limits[key]=Number(setting==="custom" ? (key==="contextWindowTokens"?customContext.value:customOutput.value) : setting);
      if(setting) {
        setInvalid(row,key==="contextWindowTokens"?"context":"output",false);
        if (key==="contextWindowTokens") row.contextVersion=(row.contextVersion??0)+1;
        else row.outputVersion=(row.outputVersion??0)+1;
      }
    }
    if(Object.keys(limits).length)row.model.limits=limits;
    else delete row.model.limits;
  }
  resetBulk();
}
function applyChoice(value:boolean) {
  firstDefault.value=value;
  if(value) {
    assignment.value=false;
    if(!valid.value.some(row=>idOf(row)===defaultId.value))defaultId.value=valid.value.length===1?idOf(valid.value[0]!):"";
  }
}
watch(() => props.ai.discovery, value=>{if (!value && !props.ai.testing && selected.value.length) needsReview.value=true;});
const providerSnapshot=ref(provider.value && clone(provider.value));
watch(provider,c=>{
  if(c && !sameProjectSaveValue(c,providerSnapshot.value)){
    if(hasDraft()) stale.value=true;
    else reset(c);
    providerSnapshot.value=clone(c);
  }
});
watch(id,()=>{ if(provider.value)providerSnapshot.value=clone(provider.value); });
async function recheck() {
  const before = provider.value, revision = settings.value.revision;
  await props.ai.init();
  if(props.ai.settingsIssue || !sameProjectSaveValue(before,provider.value)){stale.value=true;return;}
  conflict.value=false;
  if(revision!==settings.value.revision)issueSeen.value=true;
}
async function save() {
  issueSeen.value=true;
  if(discovery.value || pending.value.length) { discovery.value=true; return false; }
  if(disabled.value || props.ai.savingConfig)return false;
  const before=settings.value;
  const additions=valid.value.map(submittedModel);
  const routes=copyRoutes(before);
  if(firstDefault.value)routes.device.defaultModelProfileId=defaultId.value;
  if(assignment.value)for(const use of uses.value){
    routes.device.assignments[use]=defaultId.value;
    if(use==="assertion-suggestion")delete routes.device.extraction;
  }
  const start=dirtyValue();
  const done=await props.ai.writeSettings({operation:"preferences",expectedRevision:before.revision,models:[...before.models,...additions],
    ...(firstDefault.value || assignment.value ? routePatch(before,routes) : {})});
  if(!done){conflict.value=props.ai.settingsIssue?.code==="revision-conflict";return false;}
  if(start!==dirtyValue())return false;
  const ids = new Set(additions.map(m=>m.id));
  const rest=rows.value.filter(row=>!plain(row)&&!ids.has(idOf(row)));
  if(rest.length) {
    rows.value=rest;
    userSelected.value=userSelected.value.filter(id=>!ids.has(id)); firstDefault.value=assignment.value=false;
    defaultId.value="";expanded.value="";
    await focus(idOf(rest[0]!));
    return false;
  }
  emit("saved",additions[0]!.id);
  return true;
}
defineExpose({hasDraft,save,discover,focus,focusId});
</script>
<template>
  <div ref="panel" class="ai-adding" @keydown.esc.stop.prevent="emit('cancel')">
    <div class="ai-section-head">
      <button type="button" class="ai-btn-ghost ai-btn-icon" :aria-label="t('common.cancel')" @click="emit('cancel')"><ArrowLeftOutlined /></button>
      <h3 id="ai-model-editor-title">{{t("aiLibrary.add")}}</h3>
      <span v-if="fixed && provider" class="ai-fixed-provider" :title="connectionLabel(settings,provider)"><LinkOutlined /> {{provider.name}}</span>
      <select v-show="!fixed" :value="id" data-testid="model-connection" :aria-label="t('aiSetup.serviceName')" :disabled="fixed" @change="switchProvider">
        <option v-for="c in settings.connections" :key="c.id" :value="c.id">{{connectionLabel(settings,c)}}</option>
      </select>
      <span class="ai-head-spacer"></span>
      <small v-if="provider" class="ai-muted">{{ t('aiOptions.protocol.'+provider.protocols[0]) }}</small>
      <small v-if="ready" class="ai-capsule is-pass"><CheckCircleOutlined /> {{ t(provider?.auth.kind === 'none' ? 'aiSettings.noAuthentication' : 'aiSettings.credential.' + provider?.credentialState) }}</small>
    </div>
    <div v-if="provider" class="ai-model-methods">
      <button type="button" class="ai-btn-ghost" data-testid="model-manual" :aria-pressed="!discovery" @click="discovery=false">{{tr('待添加','Pending')}} · {{valid.length}}</button>
      <button v-if="available" type="button" class="ai-btn-ghost" data-testid="model-discover" :disabled="!ready || ai.testing" :aria-pressed="discovery"
        @click="discover()"><SearchOutlined />{{t('aiLibrary.discover')}}{{selected.length ? ' · '+selected.length : ''}}</button>
      <small v-else class="ai-muted">{{ t('aiSettings.discoveryUnsupported') }}</small>
    </div>
    <div v-if="provider" class="ai-model-batch-body">
      <p v-if="stale || conflict" class="ai-note is-warn">{{ t(stale?'aiLibrary.stale':'aiLibrary.changed') }}</p>
      <p v-else-if="!ready" class="ai-note is-warn">{{t(blocked?'aiSetup.pendingConnection':'aiSetup.needKey')}}</p>
      <div v-if="needsReview" class="ai-note is-warn" role="alert">
        {{ t('aiLibrary.stale') }} {{ selected.join(' · ') }}
        <button type="button" data-testid="model-review-selection" @click="asManual">{{ t('aiLibrary.reviewManual') }}</button>
      </div>
      <template v-if="discovery">
        <div class="ai-batch-toolbar">
          <input v-model="query" data-testid="model-discovery-search" type="search" :aria-label="t('aiLibrary.search')" :placeholder="t('aiLibrary.search')">
          <label><input v-model="hideAdded" type="checkbox" data-testid="model-hide-added">{{t("aiLibrary.hide")}}</label>
          <span class="ai-head-spacer"></span>
          <button type="button" class="ai-btn-ghost" data-testid="model-refresh" @click="discover(true)"><ReloadOutlined />{{t('aiLibrary.refresh')}}</button>
        </div>
        <p v-if="directoryRemoved.length" class="ai-note is-warn" role="status">{{tr("目录已移除","No longer listed")}} · {{directoryRemoved.join(' · ')}}</p>
        <p v-if="ai.discovery?.incomplete || ai.discovery?.ignored" class="ai-note is-warn" role="status">{{ai.discovery.incomplete?tr("目录未全部读取","Directory truncated"):""}} {{ai.discovery.ignored?tr("已忽略无效条目","Invalid entries omitted")+" "+ai.discovery.ignored:""}}</p>
        <p v-if="ai.discovery?.status==='unsupported'" class="ai-note is-warn">{{ t('aiSettings.discoveryUnsupported') }}</p>
        <p v-else-if="ai.discovery && !shown.length" class="ai-note">{{directory.length ? t("aiLibrary.blank") : tr('该供应商的目录为空','This provider returned an empty directory')}}</p>
        <div v-else-if="shown.length" class="ai-catalog-table">
          <table>
            <thead><tr>
              <th><input type="checkbox" data-testid="model-pick-all" :aria-label="t('aiLibrary.pickAll')" :disabled="!pickable.length"
                :checked="!!pickable.length && checked===pickable.length" :indeterminate="checked>0 && checked<pickable.length" @change="pickAll"></th>
              <th>{{tr("模型","Model")}}</th><th>{{t("aiLibrary.context")}}</th><th>{{t("aiLibrary.output")}}</th><th>{{t("aiLibrary.status")}}</th>
            </tr></thead>
            <tbody>
              <tr v-for="{m,index,added,queued:present} in shown" :key="m.id" :class="{'is-selected':selected.includes(m.id)}">
                <td><input v-model="selected" type="checkbox" :data-testid="'model-pick-'+index" :aria-label="m.id" :value="m.id" :disabled="added || present"></td>
                <td><strong>{{m.name||m.id}}</strong><small v-if="m.name" class="ai-muted ai-mono">{{m.id}}</small>
                  <small v-if="metadata(m)" class="ai-muted">{{metadata(m)}}</small></td>
                <td>{{capacity(m.contextWindowTokens)}}</td><td>{{capacity(m.maxOutputTokens)}}</td>
                <td><span class="ai-capsule" :class="selected.includes(m.id)?'is-info':'is-muted'">{{added?t("aiLibrary.added"):present?tr("已在清单","Pending"):t("aiLibrary."+(selected.includes(m.id)?"picked":"addable"))}}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="ai-batch-toolbar">
          <small>{{tr("来源","Source")}} · {{ provider.name }} {{tr("模型目录","model directory")}}</small>
          <span class="ai-head-spacer"></span>
          <button type="button" class="ai-btn-ghost" @click="discovery=false">{{t("aiLibrary.manual")}}</button>
        </div>
      </template>
      <template v-else>
        <div class="ai-batch-toolbar">
          <button type="button" data-testid="model-bulk" :disabled="!userSelected.length" @click="bulk?resetBulk():bulk=true"><SlidersOutlined />{{tr("批量设置","Bulk edit")}} ({{userSelected.length}})</button>
          <button v-if="userSelected.length" type="button" class="ai-btn-ghost" @click="userSelected=[];resetBulk()">{{tr("取消选择","Clear selection")}}</button>
          <span class="ai-head-spacer"></span><small class="ai-muted">{{tr("支持粘贴多行模型 ID","Paste one model ID per line")}}</small>
        </div>
        <div v-if="bulk && userSelected.length" class="ai-batch-toolbar ai-batch-change">
          <label v-for="kind in ['context','output']" :key="kind">{{ t('aiLibrary.'+kind) }}
            <select :data-testid="'bulk-'+kind" :value="kind==='context'?context:output" @change="kind==='context'?context=($event.target as HTMLSelectElement).value:output=($event.target as HTMLSelectElement).value">
              <option value="">{{mixed(kind)?tr("不同值 · 不修改","Mixed · Keep"):tr("不修改","Keep existing")}}</option>
              <option value="auto">{{t(kind==="context"?'aiLibrary.auto':'aiLibrary.inherited')}}</option>
              <option v-for="n in kind==='context'?[32,64,128,256]:[4,8,16,32]" :key="n" :value="n*1024">{{n}}K</option>
              <option value="custom">{{t('aiLibrary.custom')}}</option>
            </select>
            <input v-if="kind==='context' && context==='custom'" v-model="customContext" type="number" min="1" placeholder="Token" data-testid="bulk-context-custom">
            <input v-if="kind==='output' && output==='custom'" v-model="customOutput" type="number" min="16" placeholder="Token" data-testid="bulk-output-custom">
          </label>
          <button type="button" class="ai-btn-ghost" @click="resetBulk">{{t("common.cancel")}}</button>
          <button type="button" class="ai-btn-primary" :disabled="!applicable" data-testid="bulk-apply" @click="applyBulk">{{tr("应用","Apply")}}</button>
        </div>
        <div class="ai-manual-table">
          <div class="ai-add-row ai-add-head">
            <input type="checkbox" :disabled="!countRows" :aria-label="t('aiLibrary.pickAll')" data-testid="model-select-all" :checked="countRows>0 && userSelected.length===countRows" :indeterminate="userSelected.length>0 && userSelected.length<countRows" @change="checkRows">
            <span>{{t("aiSettings.modelId")}}</span><span>{{t("aiLibrary.name")}}</span>
            <span>{{t("aiLibrary.context")}}</span><span>{{t("aiLibrary.output")}}</span><span>{{t("aiSettings.action")}}</span>
          </div>
          <div v-for="{row,index,issue,empty} in reviewed" :key="row.model.id" class="ai-add-row" :data-row="row.model.id" :class="{'is-selected':userSelected.includes(row.model.id)}">
            <input v-model="userSelected" type="checkbox" :value="row.model.id" :disabled="empty" :aria-label="t('aiLibrary.row',{n:index+1})" :data-testid="'model-select-'+index">
            <input :value="row.model.modelId" :data-testid="'model-id'+suffix(index)" :aria-label="t('aiSettings.modelId')+' '+(index+1)" :aria-invalid="!!issue && issue.field!=='name' && (row.touched || issueSeen)"
              :placeholder="t('aiSetup.modelHint')" spellcheck="false" @input="updateId(row,$event)" @paste="paste($event,index)" @blur="row.touched=!!row.model.modelId">
            <input v-model="row.model.displayName" :data-testid="'model-name'+suffix(index)" :aria-invalid="issue?.field==='name' && (row.touched || issueSeen)" :aria-label="t('aiLibrary.name')+' '+(index+1)"
              :placeholder="row.model.modelId || tr('同模型 ID','Same as ID')" @blur="row.touched=!!row.model.displayName || row.touched">
            <AiRowLimit :key="'context-'+(row.contextVersion??0)" :draft="row.model" field="contextWindowTokens" :index="index" @invalid="setInvalid(row,'context',$event)"/>
            <AiRowLimit :key="'output-'+(row.outputVersion??0)" :draft="row.model" field="maxOutputTokens" :index="index" @invalid="setInvalid(row,'output',$event)"/>
            <div class="ai-batch-tools">
              <button type="button" class="ai-btn-ghost ai-btn-icon" :data-testid="'model-advanced-'+index" :aria-label="t('aiLibrary.advanced')+' '+(index+1)"
                :aria-expanded="expanded===row.model.id" @click="expanded=expanded===row.model.id?'':row.model.id"><SlidersOutlined /></button>
              <button type="button" class="ai-btn-ghost ai-btn-icon" :aria-label="t('aiSettings.remove')+' '+(index+1)" :data-testid="'model-remove-row-'+index" @click="remove(row)"><DeleteOutlined/></button>
            </div>
            <small v-if="row.model.protocol!==provider.protocols[0]" class="ai-row-message ai-muted">{{ t('aiOptions.protocol.'+row.model.protocol) }}</small>
            <div v-if="issue && (row.touched||issueSeen||issue.category!=='invalid'||!!row.model.limits)" class="ai-row-message ai-field-error">
              {{errors(issue)}}
              <button v-if="issue.existingId" type="button" class="ai-btn-ghost" :data-testid="'model-edit-existing-'+index" @click="focusId=row.model.id;emit('edit',issue.existingId)">{{t("aiSettings.edit")}}</button>
              <button v-else-if="issue.field==='totalOutputTokens'" type="button" class="ai-btn-ghost" @click="expanded=row.model.id">{{t("aiLibrary.total")}}</button>
            </div>
            <div v-if="expanded===row.model.id" class="ai-row-options">
              <AiProfileFields v-model:initialize-reasoning="row.initializeReasoning" :draft="row.model" :connection="provider" creating @protocol="prepareProtocol(row)" />
              <AiModelLimits :key="row.model.id" :draft="row.model" :ai="ai" />
            </div>
          </div>
          <button type="button" class="ai-btn-ghost ai-add-more" data-testid="model-add-row" @click="add"><PlusOutlined/>{{tr("添加一行","Add row")}}</button>
        </div>
        <div v-if="firstAddition || suggested" class="ai-batch-toolbar ai-first-default">
          <label><input type="checkbox" data-testid="model-set-default" :checked="firstDefault" @change="applyChoice(($event.target as HTMLInputElement).checked)">{{tr("设为应用默认模型","Set app default")}}</label>
          <select v-if="firstDefault||assignment" v-model="defaultId" :aria-label="tr('选择模型','Select model')" data-testid="model-default-id">
            <option value="" disabled>{{tr("选择模型","Select model")}}</option>
            <option v-for="row in valid" :key="row.model.id" :value="row.model.id">{{ defaultName(row) }}</option>
          </select>
          <button type="button" class="ai-btn-ghost" data-testid="model-choose-uses" @click="assignment=!assignment;firstDefault=false">{{tr('按用途指定','Assign by feature')}}</button>
        </div>
        <div v-if="assignment" class="ai-check-row">
          <label v-for="use in aiUses" :key="use"><input v-model="uses" type="checkbox" :value="use" :data-testid="'model-use-'+use">{{usageLabel(use,locale.startsWith('en'))}}</label>
        </div>
      </template>
    </div>
    <div class="ai-batch-footer">
      <span v-if="discovery">{{t("aiLibrary.selected",{count:pending.length})}}</span>
      <span v-else data-testid="model-batch-counts">{{tr("可添加","Ready")}} {{valid.length}} {{tr('个模型','models')}}
        <span v-if="remaining.length" class="ai-field-error">{{tr("另有","Keep")}} {{remaining.length}} {{tr("项保留修正","to review")}}</span>
      </span>
      <button v-if="!discovery && pending.length" type="button" data-testid="model-pending" class="ai-btn-ghost" @click="discovery=true">{{tr("待加入清单","Not queued")}} · {{pending.length}}</button>
      <span class="ai-head-spacer"></span>
      <button type="button" data-testid="model-cancel" @click="emit('cancel')">{{t("common.cancel")}}</button>
      <button v-if="conflict && !stale" type="button" data-testid="model-recheck" @click="recheck">{{t('aiLibrary.recheck')}}</button>
      <button v-if="discovery" type="button" data-testid="model-enqueue" class="ai-btn-primary" :disabled="!pending.length||needsReview||blocked||!ai.discovery" @click="enqueue()">{{tr("加入待添加清单","Add to pending")}}</button>
      <button v-else type="button" data-testid="model-save" class="ai-btn-primary" :disabled="disabled" @click="save">{{tr("添加","Add")}}</button>
    </div>
  </div>
</template>
