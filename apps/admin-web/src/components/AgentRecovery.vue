<script setup lang="ts">
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import type {ProjectExecutionAgents} from '../api/agents.js';
const props=defineProps<{node:ProjectExecutionAgents['agents'][number]}>();
const {locale,t}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
const constrained=computed(()=>{
  const c=props.node.stressCapacity;
  if(!c)return [];
  const dims=['jobs','processes','vus','requestConcurrency','maxRps','metricMemoryBytes'] as const;
  return dims.filter(k=>c.used[k]>=c.limits[k]||c.drainingDimensions.includes(k));
});
</script>
<template>
  <div class="agent-recovery">
    <p v-if="node.availability!=='available'||!node.acceptingJobs" class="warning">
      {{tr('暂停向此代理派发任务。检查进程、网络、身份和接单开关，等待新心跳。切换默认代理前请核对计划、资源与脚本授权。','Pause assignments. Check the process, network, identity and job acceptance. Wait for a heartbeat. Review schedules, capacity and script grants before changing the default agent.')}}
    </p>
    <p v-if="constrained.length" class="warning">
      {{tr('容量瓶颈','Capacity limits reached')}} · {{constrained.map(k=>t('stressCapacity.dimensions.'+k)).join(' / ')}}
      {{tr('请等待占用释放或降低负载后重新评估。','Wait for capacity or reduce the load and recheck.')}}
    </p>
    <p v-else-if="!node.stressCapacity">{{tr('未采集压测容量，不能据此判断可承载负载。','Load-test capacity was not reported. Check capacity before assigning load.')}}</p>
  </div>
</template>
<style scoped>
.agent-recovery p { margin:6px 0; line-height:1.6; }
.warning { font-weight:500; }
</style>
