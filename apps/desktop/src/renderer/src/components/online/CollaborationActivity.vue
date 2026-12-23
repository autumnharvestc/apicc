<script setup lang="ts">
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CollaborationStore } from '../../stores/collaboration.js';
import { collaborationTime as time, collaborationDuration as duration } from './collaborationPresentation.js';

const props = defineProps<{ collaboration: CollaborationStore }>();
const { t, te, locale } = useI18n();
function reason(code: string) {
  const key = 'collaboration.monitor.reasons.' + code;
  return te(key) ? t(key) : code;
}
const activity = computed(() => {
  const result = props.collaboration.activity;
  if (!result) return;
  const logs = result.stage === 'mock-logs';
  if (!props.collaboration.access?.capabilities.includes(logs ? 'mock.logs.read' : 'audit.read')) return;
  if (!logs || props.collaboration.publications.some(row => row.id === props.collaboration.activityPublicationId && row.kind === 'mock')) return result;
});
watch(activity, value => { if (!value && props.collaboration.activity) props.collaboration.closeActivity(); });
const details = computed(() => activity.value?.stage === 'audit' ? activity.value.page.accessDetails : activity.value?.page);
const visits = computed(() => activity.value?.stage === 'audit' ?
  activity.value.page.collaboration.filter(row => row.action === 'PUBLIC_VIEW' || row.action === 'PUBLIC_DOWNLOAD') : []);
function more() {
  const cursor = activity.value?.page.nextCursor;
  if (cursor) void props.collaboration.readActivity(props.collaboration.activityPublicationId, cursor).catch(() => {});
}
</script>
<template>
  <section v-if="activity" class="collaboration-card card" data-testid="collaboration-activity">
    <div class="card-head">
      <h3>{{ t(activity.stage === 'audit' ? 'collaboration.monitor.visits' : 'collaboration.monitor.logs') }} {{ collaboration.activityPublicationId }}</h3>
      <button @click="collaboration.closeActivity()">{{ t('collaboration.monitor.close') }}</button>
    </div>
    <p>{{ t('collaboration.monitor.' + (details?.state ?? 'observations-missing')) }}
      <span v-if="details?.state !== 'disabled' && details?.retentionMs"> · {{ t('collaboration.monitor.retention') }} {{ duration(details.retentionMs, locale) }}</span>
    </p>
    <template v-if="activity.stage === 'audit' && details?.state !== 'disabled'">
      <p v-if="!visits.length">{{ t('collaboration.monitor.empty') }}</p>
      <ul><li v-for="row in visits" :key="row.id">
        <time>{{ time(row.time, locale) }}</time> · {{ t('collaboration.monitor.' + row.action) }} #{{ row.objectId }} ·
        {{ row.actorId ?? t('collaboration.monitor.anonymous') }} ·
        {{ row.reason === 'SUCCESS' ? t('collaboration.monitor.success') : t('collaboration.monitor.unknown') }}
      </li></ul>
    </template>
    <template v-else-if="activity.stage === 'mock-logs' && details?.state !== 'disabled'">
      <p>{{ t('collaboration.monitor.counts', { count: activity.page.items.length, max: activity.page.maxEntries, discarded: activity.page.discarded }) }}</p>
      <p v-if="!activity.page.items.length">{{ t('collaboration.monitor.empty') }}</p>
      <ul><li v-for="row in activity.page.items" :key="row.id">
        <time>{{ time(row.time, locale) }}</time> · {{ t('collaboration.version') }} {{ row.version }} ·
        <code>{{ row.method }} {{ row.routeTemplate ?? '—' }}</code> · {{ row.status ? 'HTTP ' + row.status : t('collaboration.monitor.noResponse') }} · {{ row.durationMs }} ms
        <span v-if="row.requestId"> · {{ t('collaboration.monitor.request') }} {{ row.requestId }}</span>
        <span v-if="row.ruleId"> · {{ t('collaboration.monitor.rule') }} {{ row.ruleId }}</span>
        <span v-if="row.reason"> · {{ reason(row.reason) }}</span>
      </li></ul>
    </template>
    <button v-if="activity.page.nextCursor" @click="more">{{ t('collaboration.monitor.more') }}</button>
  </section>
</template>
<style scoped>
ul{max-height:35vh;overflow:auto;overflow-wrap:anywhere;padding-inline-start:1.5rem}
li{line-height:1.6;margin-block:.35rem}
</style>
