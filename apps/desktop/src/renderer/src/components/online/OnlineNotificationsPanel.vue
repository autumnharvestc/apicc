<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useWorkbenchPosition } from "../../stores/workbenchPosition.js";
import type { NotificationEvent } from '@apitern/execution/contract';
import type { NotificationPosition } from '../../stores/onlineSchedules.js';
import { recordTime, useRecordMessages } from '../../execution/recordMessages.js';
import { useI18n } from 'vue-i18n';
import { BellOutlined } from '@ant-design/icons-vue';
import type { OnlineSchedulesStore } from '../../stores/onlineSchedules.js';
import OnlineDeliveryList from './OnlineDeliveryList.vue';
import {isFullOnlineJob} from "../../../../shared/online/execution.js";
const props = defineProps<{ schedules: OnlineSchedulesStore; jobs?: readonly import("../../../../shared/online/execution.js").OnlineJob[] }>();
const emit = defineEmits<{ navigate: [event: NotificationEvent, dest: 'schedules'|'records', position: NotificationPosition] }>();
const msg = useRecordMessages();
const workbench = useWorkbenchPosition(() => JSON.stringify(props.schedules.context));
const scroll = ref<HTMLElement>(), selected = ref(''), unavailable = ref(false), refreshToken = ref(0);
const finding = ref(false);
const events = computed(() => props.schedules.notifications?.items ?? []);
const current = computed(() => events.value.find(item => item.id === selected.value) ?? (!selected.value && !unavailable.value ? events.value[0] : undefined));
function select(event: NotificationEvent) {
  props.schedules.navigationIntent++;
  props.schedules.returnTo = null;
  unavailable.value = false; selected.value = event.id;
  if (props.schedules.error === "linked-record-unavailable") props.schedules.error = "";
  props.schedules.restorePosition = null;
  workbench.value.notification = { eventId:event.id, scrollTop:scroll.value?.scrollTop ?? 0, pages:props.schedules.notificationPages };
}
function keepScroll() {
  if (current.value) workbench.value.notification = {eventId: current.value.id, scrollTop:scroll.value?.scrollTop ?? 0, pages:props.schedules.notificationPages};
}
function navigate(event: NotificationEvent, dest: 'schedules'|'records') {
  selected.value = event.id;
  const point = { eventId: event.id, scrollTop: scroll.value?.scrollTop ?? 0, pages: props.schedules.notificationPages };
  workbench.value.notification = point; emit('navigate', event, dest, point);
}
const { t, te, locale } = useI18n();
const lookupMessage = computed(() => {
  const zh = locale.value === "zh-CN";
  switch (props.schedules.error) {
    case "notification-cursor-stalled": return zh ? "通知分页未前进，请刷新重试。" : "The notification cursor did not advance. Refresh to retry.";
    case "notification-query-failed": return zh ? "通知读取失败，请刷新重试。" : "Could not load notifications. Refresh to retry.";
    case "notification-access-denied": return zh ? "当前成员无权查看通知，请核对登录和权限后刷新。" : "Access to notifications was denied. Check your session and permissions, then refresh.";
    default: return "";
  }
});
const label = (code: string | null) => !code ? t('onlineExecution.notCollected') : te('scheduleDelivery.' + code) ? t('scheduleDelivery.' + code) : te('scheduleCodes.' + code) ? t('scheduleCodes.' + code) : te('onlineExecution.states.' + code) ? t('onlineExecution.states.' + code) : code;
function executionLabel(value?: string | null) {
  if (!value) return t("onlineExecution.notCollected");
  if (te("onlineExecution.states." + value)) return t("onlineExecution.states." + value);
  if (te("stress.workbench.verdict." + value)) return t("stress.workbench.verdict." + value);
  return value;
}
const reason = (value: string) => { if (value === 'linked-record-unavailable') return msg('unavailable'); const safe = value.match(/(?:^|Error: )([a-z][a-z0-9_-]{0,95})$/)?.[1]; if (!safe) return t('scheduleEditor.requestFailed'); for (const namespace of ['scheduleCodes', 'onlineExecution.reasons', 'startRejectionLabels']) if (te(namespace + '.' + safe)) return t(namespace + '.' + safe); return safe; };
const time = (value: string | null) => value ? new Intl.DateTimeFormat(locale.value, { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23' }).format(new Date(value)) + ' UTC' : t('onlineExecution.notCollected');
/** 状态胶囊语义色：结论成功 / 失败 / 中断或排队 / 未采集。 */
const verdictTone = (value?: string | null) => !value ? 'pill-info' : value === 'passed' ? 'pill-pass'
  : value === 'failed' || value === 'abnormal' ? 'pill-fail' : 'pill-warn';
function eventLabel(event: NotificationEvent) {
  if (event.verdict) return executionLabel(event.verdict);
  if (event.eventKind === 'paused') return t('scheduling.paused');
  if (event.eventKind === 'skipped') return executionLabel('skipped');
  return executionLabel(null);
}
function eventTone(event: NotificationEvent) {
  if (event.verdict) return verdictTone(event.verdict);
  return event.eventKind === 'failed' ? 'pill-fail' : 'pill-info';
}
watch(() => [props.schedules.context, props.schedules.visible, props.schedules.restorePosition, refreshToken.value] as const, async ([context, visible, restore], previous, cleanup) => {
  if (previous?.[0] !== context) { selected.value = ""; unavailable.value = false; }
  if (!context || !visible) return;
  if (!restore && previous?.[2] && previous[0]===context && previous[1]===visible && previous[3] === refreshToken.value) return;
  let live = true; cleanup(() => { live = false; finding.value = false; });
  const intent = props.schedules.navigationIntent;
  const valid = () => live && intent === props.schedules.navigationIntent && (!restore || props.schedules.restorePosition === restore);
  const point = restore ?? workbench.value.notification;
  if (point) { selected.value = point.eventId; unavailable.value = false; }
  finding.value = true;
  try {
    if (!await props.schedules.loadNotifications() || !point || !valid()) return;
    // The server pages by descending event ID, exclusively before the cursor.
    // Newer events can move the source beyond every previously loaded page.
    const seen = new Set<string>();
    while (!events.value.some(item => item.id === point.eventId)) {
      const cursor = props.schedules.notifications?.nextBeforeId;
      if (!cursor || BigInt(cursor) <= BigInt(point.eventId)) break;
      if (seen.has(cursor)) { props.schedules.error = "notification-cursor-stalled"; return; }
      seen.add(cursor);
      if (!await props.schedules.loadNotifications(cursor) || !valid()) return;
    }
  } finally {
    if (live) finding.value = false;
  }
  if (!point || !valid()) return;
  if (!events.value.some(item => item.id === point.eventId)) {
    unavailable.value = true; selected.value = ""; workbench.value.notification = null;
    if (restore) props.schedules.restorePosition = null;
    props.schedules.error = "linked-record-unavailable"; return;
  }
  selected.value = point.eventId; await nextTick();
  if (valid() && scroll.value) {
    scroll.value.scrollTop = point.scrollTop;
    const active = scroll.value.querySelector<HTMLElement>('[aria-current="true"] button');
    active?.focus({ preventScroll: true });
    active?.scrollIntoView?.({ block: "nearest" });
    workbench.value.notification = { ...point, scrollTop: scroll.value.scrollTop, pages: props.schedules.notificationPages };
    if (point.unavailable) props.schedules.error='linked-record-unavailable';
    props.schedules.restorePosition = null;
  }
}, { immediate: true });
const currentReport = computed(()=>{
  const row=current.value;
  if(!row?.jobId || !row.executionId || row.projectId!==props.schedules.context?.scope.projectId) return;
  const job=props.jobs?.find(j=>j.executionId===row.executionId && j.jobId===row.jobId);
  if(job && isFullOnlineJob(job)) return job.reportState;
});
</script>
<template>
  <section class="notifications online-surface" :class="{ 'list-only': !events.length }">
    <aside class="event-list card">
      <header class="card-head">
        <h2>{{ t('runRecords.noticeList') }}</h2>
        <button class="btn-ghost" data-testid="notification-refresh" @click="keepScroll(); refreshToken++">{{ t('runRecords.refresh') }}</button>
      </header>
      <div ref="scroll" class="event-scroll" @scroll="keepScroll">
        <p v-if="!events.length && schedules.error" role="alert" class="notice-error">{{ lookupMessage || reason(schedules.error) }}</p>
        <p v-else-if="!events.length && finding" role="status" class="empty-state">{{ t('onlineExecution.loading') }}</p>
        <div v-else-if="schedules.notifications && !events.length" class="empty-state" role="status">
          <BellOutlined aria-hidden="true" />
          <p>{{ t('scheduleNotifications.empty') }}</p>
        </div>
        <article v-for="event in events" :key="event.id" :aria-current="current?.id === event.id">
          <button class="event-row" type="button" :data-event="event.id" @click="select(event)">
            <span class="read-dot" :class="{read:event.read}" :title="t(event.read ? 'scheduleCenter.read' : 'scheduleCenter.unread')"></span>
            <span class="event-name"><strong>{{ event.scheduleName }}</strong><small>{{ event.projectName }}</small><span class="sr-only">{{ t(event.read ? 'scheduleCenter.read' : 'scheduleCenter.unread') }}</span></span>
            <span class="pill verdict" :class="eventTone(event)" :data-verdict="event.verdict">{{ eventLabel(event) }}</span>
            <time class="num" :title="time(event.createdAtUtc)">{{ event.createdAtUtc ? recordTime(event.createdAtUtc,locale,true) + ' UTC' : t('onlineExecution.notCollected') }}</time>
          </button>
        </article>
      </div>
      <button v-if="schedules.notifications?.nextBeforeId" :disabled="finding" class="more-events btn-ghost" data-testid="notification-more" @click="schedules.loadNotifications(schedules.notifications.nextBeforeId)">{{ t('schedulePagination.notifications') }}</button>
    </aside>
    <main v-if="events.length" class="notice-detail card">
      <p v-if="schedules.error" role="alert" class="notice-error">{{ lookupMessage || reason(schedules.error) }}</p>
      <p v-if="finding" role="status">{{ locale === 'zh-CN' ? '正在查找通知…' : 'Finding notifications…' }}</p>
      <div v-if="!current && !schedules.error && !finding" class="empty-state">
        <BellOutlined aria-hidden="true" />
        <p>{{ t('runRecords.selectEvent') }}</p>
      </div>
      <template v-if="current">
        <header class="card-head">
          <h2>{{ current.scheduleName }}</h2>
          <span class="pill" :class="current.read ? 'pill-info' : 'pill-accent'">{{ current.read ? t('scheduleCenter.read') : t('scheduleCenter.unread') }}</span>
          <button v-if="!current.read" class="btn-secondary" data-testid="notification-read" @click="schedules.markRead(current.id)">{{ t('scheduleCenter.markRead') }}</button>
        </header>
        <h3 class="section-title">{{ t('runImprovements.atNotification') }}</h3>
        <dl class="fact-grid">
          <dt v-if="current.verdict">{{ t('onlineExecution.verdict') }}</dt><dd v-if="current.verdict"><span class="pill verdict" :class="verdictTone(current.verdict)" :data-verdict="current.verdict">{{ executionLabel(current.verdict) }}</span></dd>
          <dt>{{ t("runImprovements.sent") }}</dt><dd><time :title="current.createdAtUtc || undefined">{{ time(current.createdAtUtc) }}</time></dd>
          <dt>{{ locale === 'zh-CN' ? '事件编号' : 'Event ID' }}</dt><dd>#{{ current.id }}</dd>
          <dt>{{ locale === 'zh-CN' ? '来源编号' : 'Source ID' }}</dt><dd>{{ current.sourceId }}</dd>
          <dt>{{ t('scheduleHistory.reason') }}</dt><dd>{{ reason(current.reasonCode) }}</dd>
          <template v-if="current.eventKind!=='paused'"><dt>{{ t('onlineExecution.archive') }}</dt><dd>{{ current.reportState === 'pending' ? t('runRecords.pendingArchive') : executionLabel(current.reportState) }}</dd></template>
          <template v-if="current.plannedAtUtc"><dt>{{ t('scheduleHistory.planned') }}</dt><dd class="num">{{ time(current.plannedAtUtc) }}</dd></template>
          <template v-if="current.startedAtUtc"><dt>{{ t('scheduleHistory.actual') }}</dt><dd class="num">{{ time(current.startedAtUtc) }}</dd></template></dl>
        <p v-if="currentReport" class="archive-current">{{ t("runImprovements.archiveNow") }} · {{currentReport==='pending' ? t('runRecords.pendingArchive') : executionLabel(currentReport)}}</p>
        <div class="links"><button data-testid="notification-plan" @click="navigate(current,'schedules')">{{ msg("plan") }}</button><button data-testid="notification-run" :disabled="!current.jobId || !current.executionId" @click="navigate(current,'records')">{{ msg("run") }}</button></div>
        <p v-if="!current.jobId || !current.executionId" role="status" class="muted note">{{ msg("noRun") }}</p>
        <h3 class="section-title">{{ t('runRecords.delivery') }}</h3><p v-if="!current.deliveries.length" class="muted">{{ label(current.notificationState) }}</p><OnlineDeliveryList :deliveries="current.deliveries" />
      </template>
    </main>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.notifications { min-height: 0; min-width: 0; flex: 1; display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.02fr); gap: 12px; padding: 12px; }
.card { min-width: 0; min-height: 0; display: flex; flex-direction: column; padding: 12px 14px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); }
.card-head { display: flex; align-items: center; gap: 8px; min-height: 28px; margin-bottom: 10px; }
.card-head h2 { margin: 0; flex: 1; min-width: 0; font-size: var(--font-size-lg); font-weight: 600; overflow-wrap: anywhere; }
.notifications.list-only { grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(0,1fr); }
.notice-detail { overflow: auto; }
.notice-detail .section-title { margin: 14px 0 6px; }
.notice-detail h3.section-title:first-of-type { margin-top: 0; }
.event-list { overflow: hidden; }
.event-scroll { overflow: auto; flex: 1; min-height: 0; margin: 0 -6px; }
.event-row { display: grid; width: 100%; min-height: 40px; grid-template-columns: 10px minmax(0,1fr) auto auto; align-items: center; gap: 10px; text-align: start; padding: 6px 8px; border: 0; border-radius: var(--radius-xs); background: var(--bg); }
.event-row:hover { background: var(--hover); }
.event-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
article[aria-current=true] .event-row { box-shadow: inset 3px 0 var(--accent); background: var(--accent-weak); }
.event-name { min-width: 0; }
.event-name strong,.event-name small { display:block; overflow-wrap:anywhere; }
.event-name strong { font-weight: 600; }
.event-row time, .event-name small { color: var(--text-muted); font-size: var(--font-size-xs); }
.event-row time { white-space: nowrap; font-variant-numeric: tabular-nums; }
.read-dot { width: 8px; height: 8px; border: 1px solid var(--accent); background: var(--accent); border-radius:50%; }
.read-dot.read { background: transparent; border-color: var(--text-subtle); }
.sr-only { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow:hidden; }
.more-events { margin: 10px auto 0; }
.notice-error { margin: 0 0 10px; }
.fact-grid { display: grid; grid-template-columns: minmax(max-content,32%) minmax(0,1fr); margin: 0; border-top: 1px solid var(--divider); }
.fact-grid > dt, .fact-grid > dd { margin: 0; padding: 5px 8px; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.fact-grid > dt { color: var(--text-muted); font-size: var(--font-size-sm); }
.fact-grid > dd { font-size: var(--font-size-sm); }
.links { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
.links button { flex: 1; }
.note { margin: 6px 0 0; font-size: var(--font-size-sm); }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 22px 12px; text-align: center; }
.empty-state .anticon { font-size: 20px; color: var(--text-subtle); }
.empty-state p { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }
.btn-secondary { background: var(--control-bg); }
.btn-ghost { background: transparent; border-color: transparent; color: var(--text-muted); }
.btn-ghost:hover:not(:disabled) { background: var(--hover); border-color: transparent; color: var(--text); }
@container (max-width:650px) { .notifications { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(105px,35%) minmax(0,1fr); } .event-row { grid-template-columns:10px minmax(0,1fr) auto; } .event-row time { display:none; } }
</style>
