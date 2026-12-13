<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { aggregateFleet } from "../../../../shared/online/stressFleet.js";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import { isFullOnlineJob, type OnlineJob } from "../../../../shared/online/execution.js";

const props = defineProps<{ execution: OnlineExecutionStore; job: OnlineJob }>();
const { t, locale } = useI18n();
const en = computed(()=>locale.value.startsWith("en"));
const tag = computed(()=>isFullOnlineJob(props.job) && props.job.task.target.kind==="stress" ? props.job.task.target.plan.partition : undefined);
const rows = shallowRef<Awaited<ReturnType<OnlineExecutionStore["readStressBatch"]>>>([]);
const busy = ref(false), error = ref(false);
const measured = computed(() => rows.value.filter(row => row.measurement).length);
const group = computed(()=>aggregateFleet(tag.value?.count ?? 0, rows.value.flatMap(r=>r.measurement ? [r.measurement] : [])));
const statusChanges = computed(() => {
  const id = tag.value?.id;
  if (!id) return "";
  return JSON.stringify(props.execution.jobs.filter(job => isFullOnlineJob(job) && job.task.target.kind === "stress"
    && job.task.target.plan.partition?.id === id).map(job => [job.jobId, job.state, job.cancelState, job.executionReleased,
      isFullOnlineJob(job) && job.reportState]));
});
const pending=computed(()=>rows.value.some(r=>r.job.state!=="ended" || !r.job.executionReleased));
const stop=computed(()=>rows.value.find(r=>r.job.canCancel && r.job.state!=="ended" && r.job.cancelState==="none"));
let generation=0;
async function refresh(cancel?: OnlineJob) {
  const token=++generation, id=props.job.jobId;
  busy.value=true; error.value=false;
  try {
    if (cancel) await props.execution.cancel(cancel);
    if(token!==generation) return;
    const data=await props.execution.readStressBatch(id);
    if(token===generation) rows.value=data;
  } catch { if(token===generation) {error.value=true; rows.value=[];} }
  finally { if(token===generation) busy.value=false; }
}
watch([statusChanges,()=>props.job.jobId,()=>props.job.state,()=>isFullOnlineJob(props.job) && props.job.reportState,()=>props.execution.context],()=>{
  ++generation; rows.value=[]; busy.value=false; if(tag.value) void refresh();
},{immediate:true});
</script>
<template>
  <section v-if="tag" class="fleet" data-testid="fleet-status" :aria-busy="busy">
    <header>
      <strong>{{ en ? 'Multi-agent run' : '多机压测' }} · {{ tag.count }} {{ en ? 'agents' : '台代理' }}</strong>
      <span v-if="busy" role="status">{{ en ? "Loading" : "加载中" }}</span>
      <span v-else-if="!error" role="status">{{ pending ? (en ? 'In progress' : '进行中') :
        group.state==='passed' ? (en ? 'Passed' : '通过') : group.state==='failed' ? (en ? 'Failed' : '失败') : (en ? 'Incomplete' : '不完整') }}</span>
      <button type="button" class="btn-secondary" :disabled="busy" @click="refresh()">{{ t("runRecords.refresh") }}</button>
      <button type="button" class="btn-danger" v-if="stop" :disabled="busy" @click="refresh(stop.job)">{{ en ? 'Stop all agents' : '停止整组' }}</button>
    </header>
    <span v-if="error" role="alert">{{ en ? 'Group records unavailable' : '无法读取整组记录' }}</span>
    <template v-if="rows.length">
      <div>{{ en ? 'Reports' : '已取得报告' }} {{ measured }}/{{ tag.count }}</div>
      <div v-if="measured" class="metrics">
        <span>{{ en ? 'Completed iterations' : '完成迭代' }} {{ group.completed }}</span>
        <span>{{ en ? 'Completed HTTP exchanges' : '已完成 HTTP 交互' }} {{ group.requests }}</span>
        <span>{{ en ? 'Failed requests' : '失败请求' }} {{ group.failed }}</span>
        <span v-if="group.spread!==null">{{ en ? 'Reported start spread' : '各机上报启动时间差' }} <bdi>{{ Math.round(group.spread) }}&nbsp;ms</bdi></span>
      </div>
      <div v-if="!pending && group.state==='incomplete'">{{ en ? 'Missing results or non-overlapping clocks' : '分片结果不全或各机上报时间段未重叠' }}</div>
      <div class="agents">
        <button type="button" class="btn-secondary agent" v-for="row of rows" :key="row.job.jobId" :disabled="busy" :aria-current="row.job.jobId===job.jobId"
          @click="execution.inspect(row.job).catch(()=>error=true)">
          {{ row.job.stressMetadata?.executor.name ?? execution.agents?.agents.find(a=>a.id===row.job.agentId)?.name ?? '#'+row.job.agentId }}
          · {{ row.measurement ? 'HTTP '+row.measurement.requests :
            row.job.state === "ended" && row.job.executionReleased ? (en ? 'Report unavailable' : '报告不可用') : t('onlineExecution.states.'+row.job.state) }}
          <span v-if="row.measurement">{{ row.measurement.passed ? (en ? 'Passed' : '通过') : (en ? 'Not passed' : '未通过') }}</span>
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.fleet{margin:10px 0;padding:12px;display:grid;gap:8px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--subtle);font-size:var(--font-size-sm)}
header,.agents{display:flex;align-items:center;gap:8px;flex-wrap:wrap}header strong{margin-right:auto}
.metrics { display:flex; flex-wrap:wrap; gap:4px 14px; font-variant-numeric:tabular-nums }
.metrics span { max-width:100% }
button {
  font:inherit; color:var(--text); background:var(--control-bg); border:1px solid var(--border);
  border-radius:var(--radius-sm, 6px); box-shadow:var(--shadow-xs); min-height:28px; padding:4px 10px; cursor:pointer;
}
button:hover:not(:disabled), button[aria-current=true] { color:var(--accent); border-color:var(--accent-border); background:var(--accent-weak) }
button:focus-visible { outline:2px solid var(--accent); outline-offset:2px }
button:disabled { cursor:default; opacity:.55 }
button.btn-danger { color:var(--fail); border-color:var(--fail-border); background:var(--fail-weak) }
button.agent { height:auto; min-height:30px; max-width:100%; white-space:normal; overflow-wrap:anywhere; text-align:start }
button[aria-current=true] { border-color:currentColor }
</style>
