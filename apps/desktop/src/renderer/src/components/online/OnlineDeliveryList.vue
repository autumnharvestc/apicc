<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { InboxOutlined } from '@ant-design/icons-vue';
import type { NotificationDelivery } from '@apitern/execution/contract';
import { collaborationTime as time } from './collaborationPresentation.js';

defineProps<{ deliveries: NotificationDelivery[] }>();
const { t, te, locale } = useI18n();
const label = (code: string) => te('scheduleDelivery.' + code) ? t('scheduleDelivery.' + code) : te('scheduleCodes.' + code) ? t('scheduleCodes.' + code) : code;
const stateTone = (state: string) => state === 'acknowledged' ? 'pill-pass' : state === 'failed' || state === 'rejected' ? 'pill-fail' : state === 'stopped' || state === 'expired' ? 'pill-warn' : 'pill-info';
</script>
<template>
  <ul class="delivery-list">
    <li v-if="!deliveries.length" class="empty-state">
      <InboxOutlined aria-hidden="true" />
      <p>{{ t('collaboration.emptyDeliveries') }}</p>
    </li>
    <li v-for="delivery in deliveries" :key="delivery.id" class="delivery-row">
      <div class="delivery-head">
        <span class="mono delivery-name">Webhook #{{ delivery.channelId }} · {{ delivery.channelVersion }}</span>
      </div>
      <dl class="delivery-facts">
        <dt>{{ t('runRecords.status') }}</dt>
        <dd><span class="pill" :class="stateTone(delivery.state)" :data-state="delivery.state">{{ label(delivery.state) }}</span></dd>
        <dt>{{ t('runRecords.attempts') }}</dt>
        <dd class="num">{{ delivery.attempts }}</dd>
        <template v-if="delivery.status !== null">
          <dt>{{ t('runRecords.httpStatus') }}</dt>
          <dd class="num">HTTP {{ delivery.status }}</dd>
        </template>
        <template v-if="delivery.reasonCode && label(delivery.reasonCode) !== label(delivery.state)">
          <dt>{{ t('scheduleHistory.reason') }}</dt>
          <dd>{{ label(delivery.reasonCode) }}</dd>
        </template>
        <dt>{{ t('scheduleDelivery.next') }}</dt>
        <dd class="num" :title="delivery.nextAttemptAtUtc ?? ''">{{ delivery.nextAttemptAtUtc ? time(delivery.nextAttemptAtUtc, locale) : t('scheduleDelivery.none') }}</dd>
      </dl>
      <details class="raw-data">
        <summary>{{ t('scheduleDelivery.details') }}</summary>
        <dl class="delivery-facts">
          <dt>ID</dt>
          <dd class="mono">{{ delivery.id }}</dd>
          <dt>{{ t('runRecords.channelVersion') }}</dt>
          <dd class="mono">{{ delivery.channelVersion }}</dd>
          <dt>{{ t('scheduleDelivery.deadline') }}</dt>
          <dd class="num" :title="delivery.deadlineUtc">{{ time(delivery.deadlineUtc, locale) }}</dd>
          <dt>{{ t('scheduleDelivery.next') }}</dt>
          <dd class="num" :title="delivery.nextAttemptAtUtc ?? ''">{{ delivery.nextAttemptAtUtc ? time(delivery.nextAttemptAtUtc, locale) : t('scheduleDelivery.none') }}</dd>
        </dl>
      </details>
    </li>
  </ul>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>

.delivery-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px}
.delivery-row{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--bg);transition:border-color var(--dur-fast) var(--ease-std),box-shadow var(--dur-fast) var(--ease-std)}
.delivery-row:hover{border-color:var(--border-strong);box-shadow:var(--shadow-xs)}
.delivery-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.delivery-name{font-size:var(--font-size-sm);overflow-wrap:anywhere}
.delivery-facts{display:grid;grid-template-columns:minmax(96px,26%) minmax(0,1fr);gap:2px 12px;margin:0}
.delivery-facts dt,.delivery-facts dd{margin:0;padding:2px 0;font-size:var(--font-size-sm)}
.delivery-facts dd{min-width:0;overflow-wrap:anywhere}
.num{font-variant-numeric:tabular-nums}
.empty-state{display:flex;flex-direction:column;align-items:center;gap:8px;padding:16px 12px;text-align:center}
.empty-state .anticon{font-size:20px;color:var(--text-subtle)}
.empty-state p{margin:0;color:var(--text-muted);font-size:var(--font-size-sm)}

</style>
