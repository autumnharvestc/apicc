<script setup lang="ts">
/**
 * 通知渠道视图（front-rebuild 表现层重做）：页面骨架 = 标题 + 约束说明 + 主动作（新建渠道）→ 筛选条
 * （名称/渠道 ID 搜索，无筛选时清除按钮禁用）→ 渠道表格（启停/可用状态/签名材料状态用胶囊、原因逐条可读、
 * 版本等宽数字、行内编辑/删除悬停或聚焦才出现）→ 编辑表单 → 删除确认。业务行为与请求契约不变：草稿、
 * 保存/删除时序、错误码映射、离开保护与写时锁定全部沿用既有 store。原始数据不落主视图（本页无 JSON 直出）。
 */
import {watch,onBeforeUnmount,computed,ref,nextTick} from 'vue';
import {useI18n} from 'vue-i18n';
import type {SchedulingStore} from '../stores/scheduling.js';
import type {ChannelTestResult,NotificationChannel} from '../api/scheduling.js';
import {useAdminFormNavigation} from '../composables/adminFormNavigation.js';
import { CloseCircleOutlined, DeleteOutlined, EditOutlined, InboxOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons-vue';
const durationFields=['requestTimeoutMs','retryMinMs','retryMaxMs','deliveryTtlMs'] as const;
const budgetFields=['maxAttempts','jitterRatio','maxPayloadBytes','maxResponseBytes'] as const;
const props=defineProps<{scheduling:SchedulingStore;workspaceId:string}>();const {t,locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
const probe=ref<NotificationChannel>();
const outcome=ref<ChannelTestResult>();
const probeImpact=ref<HTMLElement>();
let trigger:HTMLElement|undefined;
function previewProbe(row:NotificationChannel,event:MouseEvent){
  if(testLocked.value||!row.enabled||row.status!=='available')return;
  trigger=event.currentTarget as HTMLElement;
  probe.value={...row};
  outcome.value=undefined;
  void nextTick(()=>probeImpact.value?.focus());
}
function closeProbe(){
  if(props.scheduling.busy)return;
  probe.value=undefined;
  if(trigger?.isConnected)trigger.focus();
  trigger=undefined;
}
const testLocked=computed(()=>props.scheduling.busy||props.scheduling.conflict||!!props.scheduling.channelDraft||!!props.scheduling.deleteChannelTarget);
const nextStep=computed(()=>({
  acknowledged:tr('接收方已确认。请在接收端核对消息内容。','Receiver acknowledged the test. Verify its content at the destination.'),
  blocked:tr('外发受限。请检查目标地址和服务端出站策略。','Delivery blocked. Check the destination and outbound policy.'),
  changed:tr('渠道已变更。请刷新并核对版本与目标。','The channel changed. Refresh and check the version and destination.'),
  rejected:tr('未获有效确认。请核对接收端日志、签名、响应状态与大小，修复后再试。','No valid acknowledgement. Check receiver logs, signature, response status and size before testing again.'),
  unknown:tr('结果不确定，可能已送达。请先检查接收端记录，再决定是否重新试发。','Delivery is uncertain. Check receiver logs for a possible delivery before trying again.')
}));
watch(()=>[props.workspaceId,props.scheduling.channels,props.scheduling.channelDraft,props.scheduling.deleteChannelTarget],()=>{
  probe.value=undefined;
  outcome.value=undefined;
});
async function confirmTest(){
  const row=probe.value;
  if(!row || testLocked.value || outcome.value)return;
  const result=await props.scheduling.testChannel(props.workspaceId,row);
  if(probe.value!==row)return;
  if(result)outcome.value=result;
  else if(['network_error','protocol_error'].includes(props.scheduling.error)){
    outcome.value={channelId:row.id,version:row.version,acknowledged:false,reason:'unknown'};
  }else probe.value=undefined;
}
const {blocked,mayLeave}=useAdminFormNavigation({dirty:()=>!!props.scheduling.channelDraft,busy:()=>props.scheduling.busy,uncertain:()=>['network_error','protocol_error'].includes(props.scheduling.error),message:key=>t(key)});
function editChannel(row?:Parameters<SchedulingStore['editChannel']>[0]){if(mayLeave())props.scheduling.editChannel(row);}
watch(()=>props.workspaceId,()=>void props.scheduling.loadChannels(props.workspaceId),{immediate:true});
onBeforeUnmount(()=>props.scheduling.reset());

// —— 筛选（纯展示层：不发请求、不改 store；空值时清除按钮禁用）——
const keyword=ref('');
const filtering=computed(()=>keyword.value.trim()!=='');
const visibleChannels=computed(()=>{const q=keyword.value.trim().toLowerCase();if(q==='')return props.scheduling.channels;return props.scheduling.channels.filter(row=>row.name.toLowerCase().includes(q)||row.id.toLowerCase().includes(q));});
function clearFilter(){keyword.value='';}

/** 状态胶囊色调（纯展示；判定与提交仍用原枚举）。 */
function statusTone(status:string){return status==='available'?'pill-pass':status==='unavailable'?'pill-fail':'';}
function keyTone(state:string){return state==='available'?'pill-pass':state==='unavailable'?'pill-fail':'';}
</script>
<template>
  <section class="admin-page channels" data-testid="notification-channels-view">
    <div class="page-head">
      <div class="page-head-text">
        <h2 class="page-title">{{t('scheduling.channelsTitle')}}</h2>
        <p class="page-sub">{{t('scheduling.channelHelp')}}</p>
      </div>
      <div class="page-actions">
        <button v-if="scheduling.channelsReady" type="button" class="primary-action" data-testid="channel-create" :disabled="scheduling.busy" @click="editChannel()">
          <PlusOutlined />
          <span>{{t('scheduling.createChannel')}}</span>
        </button>
      </div>
    </div>

    <p v-if="blocked&&scheduling.busy" class="save-wait" role="status">{{t('common.waitForSave')}}</p>
    <p class="hint">{{t('scheduling.originHelp')}}</p>
    <p class="hint">{{t('scheduling.outboundHelp')}}</p>

    <p v-if="scheduling.error" class="page-alert" role="alert">{{scheduling.error==='channel_unavailable'?t('scheduling.keyStates.unavailable'):t('scheduling.errors.'+(['forbidden','version_conflict','validation_failed','unauthorized','rotation_confirmation_required'].includes(scheduling.error)?scheduling.error:'other'))}} ({{scheduling.error}})<span v-for="field in scheduling.errorFields" :key="field"> · {{t((['name','url','hmacSecret'].includes(field)?'scheduling.channelFields.':'scheduling.fields.')+field)}}: {{t('scheduling.channelValidationHelp')}}</span></p>
    <button v-if="scheduling.conflict" type="button" class="conflict-reload" data-testid="channel-reload" :title="t('scheduling.draftRetained')" @click="scheduling.loadChannels(workspaceId,true)">
      <ReloadOutlined />
      <span>{{t('scheduling.reload')}}</span>
    </button>

    <div v-if="scheduling.channelsReady" class="filter-bar">
      <label class="filter-search">
        <SearchOutlined class="filter-icon" aria-hidden="true" />
        <input v-model="keyword" :placeholder="t('scheduling.channelSearchPlaceholder')" :aria-label="t('scheduling.channelSearchPlaceholder')" data-testid="channel-search" />
      </label>
      <button type="button" class="filter-clear" :disabled="!filtering" data-testid="channel-filter-clear" @click="clearFilter">
        <CloseCircleOutlined />
        <span>{{t('scheduling.clearChannelSearch')}}</span>
      </button>
      <span class="filter-count num">{{t('scheduling.channelCount',{shown:visibleChannels.length,total:scheduling.channels.length})}}</span>
    </div>

    <p v-else-if="!scheduling.error" class="loading-line" role="status">{{t('scheduling.channelsLoading')}}</p>

    <div v-if="scheduling.channelsReady" class="table-scroll">
      <table>
        <thead><tr><th>{{t('scheduling.name')}}</th><th>{{t('scheduling.channelId')}}</th><th>{{t('scheduling.origin')}}</th><th>{{t('scheduling.enabled')}}</th><th>{{t('scheduling.status')}}</th><th>{{t('scheduling.keyStatus')}}</th><th>{{t('scheduling.safeReasons')}}</th><th>{{t('scheduling.version')}}</th><th class="col-actions">{{t('scheduling.actions')}}</th></tr></thead>
        <tbody><tr v-for="row in visibleChannels" :key="row.id" :data-testid="`channel-row-${row.id}`">
          <th scope="row" :title="row.name"><span class="cell-text">{{row.name}}</span></th>
          <td class="mono" :title="row.id">{{row.id}}</td>
          <td :title="row.origin??''"><span v-if="row.origin" class="mono cell-text">{{row.origin}}</span><span v-else class="muted">{{t('scheduling.originUnavailable')}}</span></td>
          <td><span class="pill" :class="row.enabled?'pill-pass':''">{{t(row.enabled?'scheduling.on':'scheduling.off')}}</span></td>
          <td><span class="pill" :class="statusTone(row.status)">{{t(`scheduling.channelStatuses.${row.status}`)}}</span></td>
          <td><span class="pill" :class="keyTone(row.keyState)">{{t(`scheduling.keyStates.${row.keyState}`)}}</span></td>
          <td class="reasons"><ul v-if="row.reasonCodes.length"><li v-for="reason in row.reasonCodes" :key="reason">{{t(`scheduling.channelReasons.${reason}`)}} ({{reason}})</li></ul><span v-else class="muted">{{t('scheduling.noSafeReasons')}}</span></td>
          <td class="num">{{row.version}}</td>
          <td class="col-actions"><div class="row-actions row-actions--reveal"><button type="button" :data-testid="`channel-test-${row.id}`" :disabled="testLocked||!row.enabled||row.status!=='available'" @click="previewProbe(row,$event)">{{tr('试发','Test')}}</button><button type="button" :disabled="scheduling.busy" :data-testid="`channel-edit-${row.id}`" @click="editChannel(row)"><EditOutlined /><span>{{t('scheduling.edit')}}</span></button><button type="button" class="danger-action" :disabled="scheduling.busy" :data-testid="`channel-delete-${row.id}`" @click="scheduling.deleteChannelTarget=row"><DeleteOutlined /><span>{{t('scheduling.delete')}}</span></button></div></td>
        </tr></tbody>
      </table>
      <div v-if="!visibleChannels.length" class="empty-state table-empty">
        <InboxOutlined class="empty-icon" aria-hidden="true" />
        <div class="empty-title">{{filtering?t('scheduling.noChannelResults'):t('scheduling.noChannels')}}</div>
        <div v-if="filtering" class="empty-desc">{{t('scheduling.noChannelResultsHint')}}</div>
        <button v-if="filtering" type="button" @click="clearFilter">{{t('scheduling.clearChannelSearch')}}</button>
        <button v-else type="button" :disabled="scheduling.busy" @click="editChannel()">{{t('scheduling.createChannel')}}</button>
      </div>
    </div>

    <section v-if="probe" class="probe-panel" :aria-label="tr('试发通知','Test notification')" @keydown.esc="closeProbe">
      <div ref="probeImpact" tabindex="-1" data-testid="channel-test-impact">
        <strong>{{probe.name}} · #{{probe.id}} · {{t('scheduling.version')}} {{probe.version}}</strong>
        <p>{{probe.origin}}</p>
        <p>{{tr('向已保存的地址发送一条固定测试消息。消息不含项目内容，此操作不会自动重试。','Send one fixed test message to this saved destination. It contains no project data. Delivery is never retried automatically.')}}</p>
      </div>
      <p v-if="outcome" role="status" data-testid="channel-test-result">
        <strong v-if="outcome.status">HTTP {{outcome.status}} · </strong>{{nextStep[outcome.reason]}}
      </p>
      <p v-else-if="scheduling.busy" role="status">{{tr('等待接收方确认…','Waiting for acknowledgement…')}}</p>
      <div class="form-actions">
        <button v-if="!outcome" class="primary-action" type="button" data-testid="channel-test-confirm" :disabled="testLocked" @click="confirmTest">{{tr('确认试发一次','Send one test')}}</button>
        <button type="button" data-testid="channel-test-cancel" :disabled="scheduling.busy" @click="closeProbe">{{outcome?tr('关闭','Close'):t('scheduling.cancel')}}</button>
      </div>
    </section>
    <form v-if="scheduling.channelDraft" class="channel-form" @submit.prevent="scheduling.saveChannel(workspaceId)">
      <h3 class="form-title">{{t(scheduling.channelDraft.id?'scheduling.edit':'scheduling.createChannel')}}</h3>
      <div class="form-stack">
        <label class="form-field"><span class="form-label">{{t('scheduling.name')}}</span><input v-model="scheduling.channelDraft.name" :disabled="scheduling.busy" data-testid="channel-name" maxlength="128" /></label>
        <label class="form-field"><span class="form-label">{{t('scheduling.channelUrl')}}</span><input v-model="scheduling.channelDraft.url" :disabled="scheduling.busy" data-testid="channel-url" autocomplete="off" :placeholder="t('scheduling.writeOnly')" /></label>
        <label class="form-field"><span class="form-label">{{t('scheduling.channelSecret')}}</span><input v-model="scheduling.channelDraft.hmacSecret" :disabled="scheduling.busy" data-testid="channel-secret" type="password" autocomplete="new-password" :placeholder="t('scheduling.writeOnly')" /></label>
      </div>
      <div class="form-switches">
        <label class="switch"><input v-model="scheduling.channelDraft.enabled" :disabled="scheduling.busy" data-testid="channel-enabled" type="checkbox" /><span>{{t('scheduling.enabled')}}</span></label>
        <label v-if="scheduling.channelDraft.id" class="switch"><input v-model="scheduling.channelDraft.rotationConfirmed" :disabled="scheduling.busy" data-testid="channel-rotation-confirm" type="checkbox" /><span>{{t('scheduling.rotationConfirm')}}</span></label>
      </div>
      <p class="hint">{{t('scheduling.channelWriteHelp')}}</p>
      <fieldset><legend>{{t('scheduling.durations')}}</legend><label v-for="key in durationFields" :key="key" class="form-field"><span class="form-label">{{t(`scheduling.fields.${key}`)}} ({{t('scheduling.units.seconds')}})</span><input v-model="scheduling.channelDraft.limits[key]" :disabled="scheduling.busy" :data-testid="`channel-limit-${key}`" inputmode="decimal" /></label></fieldset>
      <fieldset><legend>{{t('scheduling.budgets')}}</legend><label v-for="key in budgetFields" :key="key" class="form-field"><span class="form-label">{{t(`scheduling.fields.${key}`)}} ({{t(`scheduling.units.${key.endsWith('Bytes')?'kib':key.endsWith('Ratio')?'percent':'count'}`)}})</span><input v-model="scheduling.channelDraft.limits[key]" :disabled="scheduling.busy" :data-testid="`channel-limit-${key}`" inputmode="decimal" /></label></fieldset>
      <p class="hint">{{t('scheduling.deliveryApplies')}}</p>
      <div class="form-actions"><button type="submit" class="primary-action" data-testid="channel-save" :disabled="scheduling.busy||scheduling.conflict">{{t('scheduling.save')}}</button><button type="button" :disabled="scheduling.busy" @click="scheduling.channelDraft=null">{{t('scheduling.cancel')}}</button></div>
    </form>

    <div v-if="scheduling.deleteChannelTarget" class="delete-dialog" role="dialog" :aria-label="t('scheduling.delete')">
      <p class="delete-hint">{{t('scheduling.deleteChannelHelp',{name:scheduling.deleteChannelTarget.name})}}</p>
      <div class="form-actions"><button type="button" class="danger-action" data-testid="channel-delete-confirm" :disabled="scheduling.busy||scheduling.conflict" @click="scheduling.deleteChannel(workspaceId)">{{t('scheduling.delete')}}</button><button type="button" @click="scheduling.deleteChannelTarget=null">{{t('scheduling.cancel')}}</button></div>
    </div>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.channels {
  min-width: 0;
}

.page-head-text {
  min-width: 0;
}

.page-alert {
  margin: 12px 0;
}

.save-wait {
  margin: 12px 0;
}

.hint {
  margin: 0 0 6px;
}

.conflict-reload {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
}

.filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0;
}

.filter-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: min(320px, 100%);
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  background: var(--control-bg);
  transition: border-color var(--dur-fast) var(--ease-std);
}

.filter-search:focus-within {
  border-color: var(--accent);
}

.filter-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
}

.filter-search input:not([class*="ant-"]) {
  min-height: 30px;
  padding: 0;
  border: 0;
}

.filter-search input:not([class*="ant-"]):hover {
  border: 0;
}

.filter-search input:focus-visible {
  outline: none;
}

.filter-icon {
  color: var(--text-subtle);
}

.filter-clear {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.filter-count {
  margin-left: auto;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.loading-line {
  margin: 12px 0;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}

.table-scroll {
  max-width: 100%;
  overflow-x: auto;
  margin: 12px 0;
}

table {
  min-width: 980px;
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.table-scroll th,
.table-scroll td {
  text-align: left;
  white-space: nowrap;
  padding: 6px 12px;
  border-bottom: 1px solid var(--divider);
  vertical-align: middle;
}

thead th {
  position: sticky;
  top: 0;
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
}

tbody tr:hover > :is(th, td) {
  background: var(--hover);
}

tbody th {
  font-weight: 600;
}

.cell-text {
  display: block;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reasons {
  white-space: normal;
  min-width: 260px;
  max-width: 420px;
}

.reasons ul {
  padding-left: 16px;
  margin: 0;
}

.reasons li {
  white-space: normal;
  overflow-wrap: anywhere;
}

.col-actions {
  width: 260px;
}

.row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.row-actions button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.row-actions--reveal {
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-std);
}

tbody tr:hover .row-actions--reveal,
tbody tr:focus-within .row-actions--reveal {
  opacity: 1;
}

@media (hover: none) {
  .row-actions--reveal {
    opacity: 1;
  }
}

.table-empty {
  margin: 12px;
}

.empty-icon {
  font-size: 22px;
  color: var(--text-subtle);
}

.channel-form {
  margin-top: 16px;
  padding: 16px;
  background: var(--subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}

.form-title {
  margin: 0 0 12px;
  font-size: var(--font-size-lg);
}

.form-switches {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 12px 0;
}

.switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.channel-form fieldset {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 12px;
  margin: 12px 0;
}

.channel-form fieldset label {
  margin: 0;
}

.channel-form fieldset input {
  width: 100%;
  min-width: 0;
}

.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.probe-panel {
  margin-top:16px;
  padding:16px;
  overflow-wrap:anywhere;
  border:1px solid var(--divider);
  border-radius:var(--radius-md);
}
.delete-dialog {
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--fail-border);
  border-radius: var(--radius-md);
  background: var(--fail-weak);
}

.delete-hint {
  margin: 0;
  color: var(--text);
}
</style>
