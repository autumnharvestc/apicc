<script setup lang="ts">
/**
 * 压测容量（front-rebuild 表现层重做）：
 * 任务 / 执行进程 / VU / 请求并发 / 请求速率 / 数值内存六个维度的「已占 / 总额」做成可扫读小表格，
 * 数值 tabular-nums，占用率与容量状态（未超额 / 超额排空）用胶囊；超额时在表头给出受限原因。
 * 契约只有 used / limits / drainingDimensions，没有来源字段，因此不展示来源胶囊（不编造数据）。
 * props 名与类型、data-testid 不变。
 */
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import {WarningOutlined} from '@ant-design/icons-vue';
import type {ProjectExecutionAgents} from '../api/agents.js';
const props=defineProps<{capacity:NonNullable<ProjectExecutionAgents['agents'][number]['stressCapacity']>}>();
const {t}=useI18n();
const dimensions=['jobs','processes','vus','requestConcurrency','maxRps','metricMemoryBytes'] as const;
type Dimension=(typeof dimensions)[number];
const value=(dimension:string,n:number)=>dimension==='metricMemoryBytes'?Number((n/1048576).toFixed(2)):n;
/** 占用率（纯展示）：总额为 0 时不给百分比，避免把无额度显示成无限占用。 */
function ratio(dimension:Dimension){const limit=props.capacity.limits[dimension];return limit>0?Math.round((props.capacity.used[dimension]/limit)*100):null;}
const draining=computed(()=>props.capacity.drainingDimensions.length>0);
</script>

<template>
  <section data-testid="stress-capacity" class="stress-capacity">
    <header class="capacity-head">
      <h4 class="capacity-title">{{t('stressCapacity.title')}}</h4>
      <span v-if="draining" class="pill pill-warn"><WarningOutlined /> {{t('stressCapacity.draining')}}</span>
      <span v-else class="pill pill-pass">{{t('stressCapacity.within')}}</span>
      <span v-if="draining" class="capacity-note">{{t('stressCapacity.drainHint')}}</span>
    </header>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{{t('stressCapacity.dimension')}}</th>
            <th scope="col">{{t('stressCapacity.quantity')}}</th>
            <th scope="col">{{t('stressCapacity.usage')}}</th>
            <th scope="col">{{t('stressCapacity.state')}}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="dimension in dimensions" :key="dimension" :class="{ 'is-draining': capacity.drainingDimensions.includes(dimension) }">
            <th scope="row">{{t(`stressCapacity.dimensions.${dimension}`)}}</th>
            <td class="num">{{value(dimension,capacity.used[dimension])}} / {{value(dimension,capacity.limits[dimension])}} {{t(`stressCapacity.units.${dimension}`)}}</td>
            <td class="num ratio">
              <template v-if="ratio(dimension)!==null">{{ratio(dimension)}}%</template>
              <span v-else class="muted" title="—">—</span>
            </td>
            <td><span class="pill" :class="capacity.drainingDimensions.includes(dimension)?'pill-warn':'pill-pass'">{{t(capacity.drainingDimensions.includes(dimension)?'stressCapacity.draining':'stressCapacity.within')}}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.stress-capacity { min-width: 0; }
.capacity-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 8px;
}
.capacity-title { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.capacity-note { font-size: var(--font-size-sm); color: var(--text-muted); }
.table-scroll { max-width: 100%; overflow: auto; }
table { width: 100%; min-width: 520px; border-collapse: separate; border-spacing: 0; }
thead th {
  height: 28px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
}
tbody th,
tbody td {
  height: 30px;
  padding: 3px 10px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  vertical-align: middle;
  white-space: nowrap;
}
tbody th[scope="row"] { font-weight: 600; }
tbody tr:hover > th,
tbody tr:hover > td { background: var(--hover); }
tbody tr:last-child > th,
tbody tr:last-child > td { border-bottom: 0; }
tbody tr.is-draining > th { box-shadow: inset 3px 0 0 var(--warn); }
.num { font-variant-numeric: tabular-nums; }
.ratio { color: var(--text-secondary); }
.muted { color: var(--text-muted); }
</style>
