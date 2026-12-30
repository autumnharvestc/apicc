<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { DeploymentUnitOutlined, InfoCircleOutlined, WarningOutlined } from "@ant-design/icons-vue";
import type { StressExecutionSummary } from "@apitern/core";
import { stressProcessObservationText, stressContentionHintText } from "@apitern/core/stress/html";

/**
 * 执行摘要（front-rebuild 表现层重做）：执行位置 / 执行器 / 进程预算等事实以可扫读的事实行
 * 呈现，预留向量用表格对比，阶段状态用胶囊徽标；拓扑与预算是预算而非观测的说明保留在位。
 * 竞争提示用告警卡承载可读结论，不直出内部字段名。
 */
const props = defineProps<{ execution: StressExecutionSummary }>();
const { t, te, locale } = useI18n();
const state = (code: string) => te(`stressPresentation.states.${code}`) ? t(`stressPresentation.states.${code}`) : code;
const short = (value: string) => value.length > 12 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
const tone = (value: string) => value === "passed" || value === "complete" || value === "finished" ? "ok"
  : value === "failed" || value === "interrupted" ? "fail"
  : value === "running" || value === "preparing" || value === "pending" || value === "uploading" ? "info" : "muted";
const identityRows = computed(() => [
  { label: "Core", value: props.execution.runtime.coreBuildId },
  { label: t("stressPresentation.scriptApi"), value: props.execution.runtime.scriptApiId },
  { label: t("stressPresentation.compatibility"), value: props.execution.runtime.runtimeCompatibilityId },
]);
const statusRows = computed(() => Object.entries(props.execution.status ?? {}).map(([key, value]) => ({
  key, label: t(`stressPresentation.${key}`), value: state(value), tone: tone(value),
})));
const contentionHints = computed(() => (props.execution.contentionHints ?? []).map(hint => stressContentionHintText(hint, locale.value)));
const reservations = computed(() => ([
  { key: "requested", label: t("stressPresentation.requested"), vector: props.execution.requestedReservation },
  { key: "effective", label: t("stressPresentation.effective"), vector: props.execution.reservation },
] as const).filter(row => !!row.vector).map(row => ({
  key: row.key,
  label: row.label,
  jobs: row.vector!.jobs,
  processes: row.vector!.processes,
  vus: row.vector!.vus,
  requestConcurrency: row.vector!.requestConcurrency,
  maxRps: row.vector!.maxRps,
  memoryMib: row.vector!.metricMemoryBytes / 1048576,
})));
</script>

<template>
  <section class="execution-summary" data-testid="stress-execution-summary">
    <header class="exec-head">
      <h4><DeploymentUnitOutlined class="exec-icon" />{{ t('stressPresentation.executor') }}</h4>
      <div class="status-pills">
        <span v-for="row in statusRows" :key="row.key" class="pill" :class="'tone-' + row.tone">{{ row.label }}: {{ row.value }}</span>
      </div>
    </header>
    <div class="exec-facts">
      <p>{{ t('stressPresentation.location') }}: <strong>{{ t(execution.location === 'local' ? 'onlineExecution.local' : 'onlineExecution.agent') }}</strong></p>
      <p>{{ t('stressPresentation.executor') }}: <strong>{{ execution.executorName || execution.executorId }}</strong></p>
      <p>{{ t('stressPresentation.workers') }}: <strong>{{ execution.workerCount }} {{ locale.startsWith("en") && execution.workerCount !== 1 ? "workers" : "worker" }}</strong></p>
      <p>{{ t('stressPresentation.processBudget') }}: <strong>{{ execution.processBudget }} {{ locale.startsWith('en') && execution.processBudget === 1 ? 'execution process' : t('stressPresentation.processUnit') }}</strong></p>
    </div>
    <p class="exec-observation">{{ stressProcessObservationText(execution.processObservation, locale) }}</p>
    <p class="exec-note"><InfoCircleOutlined class="note-icon" />{{ t('stressPresentation.recordedSources') }}</p>
    <p class="exec-runtime">Node {{ execution.runtime.nodeVersion }} · V8 {{ execution.runtime.v8Version }}</p>
    <details class="exec-identity">
      <summary>{{ t('stressPresentation.runtime') }}</summary>
      <div class="identity-list">
        <details v-for="row in identityRows" :key="row.label" class="identity-row">
          <summary><span class="identity-label">{{ row.label }}</span><span class="identity-value">{{ short(row.value) }}</span></summary>
          <code class="identity-full">{{ row.value }}</code>
        </details>
      </div>
    </details>
    <div v-if="reservations.length" class="table-scroll">
      <table>
        <thead><tr><th>{{ t('stressPresentation.field') }}</th><th>{{ t('stressPresentation.jobs') }}</th><th>{{ t('stressPresentation.processUnit') }}</th><th>VU</th><th>{{ t('stressPresentation.requestConcurrency') }}</th><th>{{ t('stressPresentation.rps') }}</th><th>{{ t('stressPresentation.memory') }}</th></tr></thead>
        <tbody>
          <tr v-for="row in reservations" :key="row.key">
            <th scope="row">{{ row.label }}</th>
            <td>{{ row.jobs }}</td>
            <td>{{ row.processes }}</td>
            <td>{{ row.vus }} VU</td>
            <td>{{ row.requestConcurrency }} {{ locale.startsWith('en') && row.requestConcurrency === 1 ? 'request' : t('stressPresentation.requestUnit') }}</td>
            <td>{{ row.maxRps }} {{ locale.startsWith('en') && row.maxRps === 1 ? 'request/s' : t('stressPresentation.rpsUnit') }}</td>
            <td>{{ row.memoryMib }} MiB</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="exec-note">{{ t('stressPresentation.budgetHint') }}</p>
    <ul v-if="contentionHints.length" class="contention-list">
      <li v-for="(hint,index) in contentionHints" :key="index"><WarningOutlined class="note-icon" />{{ hint }}</li>
    </ul>
  </section>
</template>

<style scoped>
.execution-summary {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.exec-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.exec-head h4 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; font-weight: 600; color: var(--text); }
.exec-icon { color: var(--accent); font-size: 14px; }
.status-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 9px; border-radius: var(--radius-full, 999px);
  font-size: 11px; font-weight: 600; white-space: nowrap;
  background: var(--subtle); border: 1px solid var(--border); color: var(--text-muted);
}
.pill.tone-ok { background: var(--pass-weak); border-color: var(--pass-border); color: var(--pass); }
.pill.tone-fail { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.pill.tone-info { background: var(--info-weak); border-color: var(--info-border); color: var(--info); }
.exec-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 4px 20px; margin: 10px 0 0; }
.exec-facts p { margin: 0; font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere; }
.exec-facts strong { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.exec-observation { margin: 10px 0 0; font-size: 12px; color: var(--text-secondary); overflow-wrap: anywhere; }
.exec-note { display: flex; align-items: flex-start; gap: 6px; margin: 6px 0 0; font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere; }
.note-icon { flex: none; margin-top: 2px; color: var(--text-subtle); }
.exec-runtime { margin: 6px 0 0; font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.exec-identity { margin-top: 8px; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); padding: 8px 12px; }
summary { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--text); }
.identity-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 4px 16px; margin: 8px 0 4px; }
.identity-row { border: 0; padding: 0; font-size: 12px; }
.identity-row > summary { display: flex; align-items: baseline; gap: 6px; font-weight: 500; }
.identity-label { color: var(--text-muted); }
.identity-value { font-family: var(--font-mono); font-size: 11px; color: var(--text); }
.identity-full { display: block; margin: 4px 0 0; padding: 4px 6px; background: var(--subtle); border-radius: var(--radius-xs, 4px); font-size: 11px; overflow-wrap: anywhere; }
.table-scroll { overflow: auto; max-height: 240px; margin-top: 10px; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); }
table { border-collapse: separate; border-spacing: 0; white-space: nowrap; width: 100%; font-size: 12px; font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--divider); }
thead th { background: var(--subtle); color: var(--text-muted); font-weight: 600; }
tbody th { font-weight: 600; color: var(--text); }
tbody tr:last-child td, tbody tr:last-child th { border-bottom: 0; }
tbody tr:hover td, tbody tr:hover th { background: var(--hover); }
.contention-list { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.contention-list li { display: flex; align-items: flex-start; gap: 6px; padding: 8px 10px; border: 1px solid var(--warn-border); border-radius: var(--radius-md, 8px); background: var(--warn-weak); color: var(--warn); font-size: 12px; overflow-wrap: anywhere; }
.contention-list .note-icon { color: var(--warn); }
</style>
