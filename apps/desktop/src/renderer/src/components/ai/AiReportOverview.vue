<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AiEvidence } from '@apitern/core';
import { FileTextOutlined } from '@ant-design/icons-vue';
import {
  numberLabel as num, numeric, object, p95, percent, rate, readings, records, reportKind, requestLabel, titleOf, type ReportResult
} from '../../ai/analysisReading.js';
import { aiFactTitle } from '../../ai/presentation.js';

const props=defineProps<{result:ReportResult; canViewReport?:boolean}>();
const emit=defineEmits<{ select:[id:string,side?:'base'|'candidate',metric?:string]; original:[] }>();
const {t,te,locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith('zh')?zh:en;
const data=computed(()=>readings(props.result));
const kind=computed(()=>reportKind(props.result));
const stress=computed(()=>kind.value==='stress'||kind.value==='compare');
const section=ref<'scenario'|'endpoint'|'general'>('general');
const showExchanges=ref(false);
watch(()=>props.result,()=>{showExchanges.value=false;});
watch(()=>props.result,()=>{ section.value=kind.value==='compare'?'general':data.value.scenarios.length?'scenario':data.value.endpoints.length?'endpoint':'general'; },{immediate:true});
const groups=computed(()=>section.value==='scenario'?data.value.scenarios:data.value.endpoints);
const rows=computed(()=>groups.value.map(f=>{
  const v=object(f.value), scene=section.value==='scenario';
  const r=object(scene?object(v.observation).requests:v.requests);
  const latency=p95(scene?v.iterationLatency:v.latency);
  return {id:f.id,label:titleOf(f,t),requests:r,latency,failed:numeric(r.failed),rate:rate(r),iterations:scene?v.started:undefined,failedIterations:scene?v.failed:undefined};
}));
const units:Record<string,string>={rps:' req/s',p95Ms:' ms',iterationP95Ms:' ms'};
const unitLabel=(key:string,n:unknown)=>key==='errorRate'?percent(n):num(n,units[key]??'');
const comparisonRows=computed(()=>{
  const global=data.value.at('comparison');
  const facts=section.value==='general' ? (global?[global]:[]) : groups.value;
  return facts.flatMap(f=>{
    const group=f.kind==='comparison'?object(f.value):object(object(f.value).comparison);
    return Object.entries(object(group.metrics)).map(([key,raw])=>{
      const d=object(raw);
      const label=te('stressPresentation.metrics.'+key)?t('stressPresentation.metrics.'+key):t('ai.reportMetrics.'+key);
      const change=key==='errorRate'&&typeof d.absolute==='number' ? (d.absolute*100).toFixed(2)+' '+t('ai.reportMetrics.deltaPoints'):unitLabel(key,d.absolute);
      return { id:f.id,key,metric:label,label:f.kind==='comparison'?label:titleOf(f,t)+' · '+label, before:unitLabel(key,d.base), after:unitLabel(key,d.candidate),
        change:typeof d.absolute==='number'&&d.absolute>0?'+'+change:change, relative:typeof d.relative==='number'?(d.relative>0?'+':'')+(d.relative*100).toFixed(1)+'%':'—' };
    });
  });
});
const general=computed(()=>{
  const metrics=data.value.value('stress-metrics'), req=data.value.requests, iterations=data.value.value('stress-iterations');
  const legacy=data.value.at('stress-legacy');
  if(legacy){
    const v=object(legacy.value);
    return [{fact:legacy,title:t('ai.factKinds.legacy'),n:num(v.totalRequests),bad:num(v.failed),extra:num(object(v.latency).p95,' ms · P95')}];
  }
  return [
    {fact:data.value.at('stress-requests'),title:t('ai.factFields.eligibleCompleted'),n:num(req.eligibleCompleted),bad:num(req.failed),extra:percent(rate(req))},
    {fact:data.value.at('stress-iterations'),title:t('ai.factKinds.iterations'),n:num(iterations.completed),bad:num(iterations.failed),extra:num(iterations.dropped)+' '+t('ai.factFields.dropped')},
    {fact:data.value.at('stress-metrics'),title:tr('请求 P95','Request P95'),n:num(p95(metrics.latency),' ms'),bad:'—',extra:num(object(metrics.rps).value,' req/s')},
  ].filter(row=>row.fact);
});
const exchanges=computed(()=>data.value.exchanges.map(f=>{
  const v=object(f.value),request=data.value.request(f),status=data.value.status(f);
  return {id:f.id,step:num(v.order),target:requestLabel(request)||t('ai.notCollected'),
    status:typeof status==='number'?'HTTP '+status:String(v.failureCode??v.failureStage??t('ai.notCollected')),duration:num(v.durationMs,' ms')};
}));
const all=ref(false);
const collection=computed(()=>data.value.outcomes.map(f=>{
  const v=object(f.value), row=numeric(v.suiteRow)??numeric(v.row), status=data.value.status(f);
  const bad=records(v.assertions).find(a=>a.pass===false);
  const expected=object(v.statusAssertion).expected;
  const actual=object(v.statusAssertion).actual??status;
  const extraction=object(v.failedExtraction);
  const problem= v.failureKind==='extraction' ? [t('ai.factFields.failedExtraction'),extraction.name].filter(Boolean).join(' · ')
    : v.failureKind==='transport' ? (/\btimeout\b|超时/i.test(String(v.error??''))?tr('请求超时','Request timed out'):tr('传输失败','Transport failure'))
    : v.skipped ? v.skipReason : v.failureKind==='assertion' ? bad?.message??v.error : v.error??bad?.message;
  const retry=v.visitRecovered===true;
  const state=retry?tr('重试后恢复','Recovered'):v.skipped?tr('已跳过','Skipped'):v.passed===true?tr('通过','Passed'):
    v.passed===false?tr('失败','Failed'):tr('未判定','Undetermined');
  return {id:f.id,label:titleOf(f,t),row:row===undefined?'—':num(row+1),attempt:v.attempt?num(v.attempt):'—',bad:v.passed===false&&!v.skipped&&!retry,
    expected:num(expected),actual:actual===undefined?'—':'HTTP '+actual,state,problem:String(problem??'')};
}));
const outcomes=computed(()=>kind.value==='suite' && !all.value && collection.value.some(r=>r.bad)?collection.value.filter(r=>r.bad):collection.value);
const skipped=computed(()=>data.value.traces.filter(f=>object(f.value).type==='node-skipped'));
const groupLabel=(f:AiEvidence)=>{
  const row=object(f.value), id=String(row.nodeId??'');
  return String(row.name??row.label??(id.length>0 && id.length<=28 ? id : aiFactTitle(f,t)+' #'+(data.value.traces.indexOf(f)+1)));
};
const unknown=tr('—','—');
</script>
<template>
  <section class="measurements" data-testid="ai-measurements">
    <header>
      <h3>{{t('ai.reportMetrics.observed')}}</h3>
      <div v-if="kind==='debug' && data.debugCases && exchanges.length" class="toggle">
        <button type="button" data-testid="ai-debug-case-tab" :aria-pressed="!showExchanges" @click="showExchanges=false">{{tr('用例行','Case rows')}}</button>
        <button type="button" data-testid="ai-debug-exchanges-tab" :aria-pressed="showExchanges" @click="showExchanges=true">{{tr('HTTP 交换','HTTP exchanges')}}</button>
      </div>
      <div v-if="stress && (data.scenarios.length || data.endpoints.length)" class="toggle">
        <button v-if="data.scenarios.length" type="button" data-testid="ai-scenarios-tab" :aria-pressed="section==='scenario'" @click="section='scenario'">{{tr('场景','Scenarios')}}</button>
        <button v-if="data.endpoints.length" type="button" data-testid="ai-endpoints-tab" :aria-pressed="section==='endpoint'" @click="section='endpoint'">{{tr('接口','Endpoints')}}</button>
        <button type="button" data-testid="ai-totals-tab" :aria-pressed="section==='general'" @click="section='general'">{{tr('总体','Overall')}}</button>
      </div>
      <button v-if="kind==='suite' && (collection.length>outcomes.length || all)" type="button" @click="all=!all">{{all?tr('仅失败','Failures only'):tr('查看已采集的 ','Show captured rows · ')+collection.length+tr(' 行','')}}</button>
      <button v-if="canViewReport" type="button" class="original" data-testid="ai-original-report" @click="emit('original')"><FileTextOutlined/> {{tr('查看原报告','View original report')}}</button>
    </header>
    <div class="scroll" tabindex="0" role="region" :aria-label="t('ai.reportMetrics.observed')">
      <table v-if="kind==='compare'" data-testid="ai-comparison-table">
        <thead><tr><th>{{tr('指标','Metric')}}</th><th>{{tr('基线','Baseline')}}</th><th>{{tr('本次','Current')}}</th><th>{{tr('变化','Change')}}</th><th>{{tr('相对变化','Relative')}}</th></tr></thead>
        <tbody><tr v-for="row in comparisonRows" :key="row.id+row.key">
          <th><button type="button" @click="emit('select',row.id,undefined,row.metric)">{{row.label}}</button></th>
          <td><button type="button" :disabled="row.before==='—'" @click="emit('select',row.id,'base',row.metric)">{{row.before}}</button></td>
          <td><button type="button" :disabled="row.after==='—'" @click="emit('select',row.id,'candidate',row.metric)">{{row.after}}</button></td>
          <td>{{row.change}}</td><td>{{row.relative}}</td>
        </tr><tr v-if="!comparisonRows.length"><td colspan="5">{{tr('缺少可对齐的两侧观测。','No comparable observations for these groups.')}}</td></tr></tbody>
      </table>
      <table v-else-if="stress && section!=='general'" data-testid="ai-group-table">
        <thead><tr><th>{{section==='scenario'?tr('场景','Scenario'):tr('接口','Endpoint')}}</th>
          <th v-if="section==='scenario'">{{tr('迭代 · 失败 / 启动','Iterations · failed / started')}}</th>
          <th>{{tr('有效完成请求','Eligible requests')}}</th><th>{{tr('请求失败','Failed requests')}}</th>
          <th>{{tr('请求失败率','Request failure rate')}}</th><th>{{section==='scenario'?tr('迭代 P95','Iteration P95'):tr('请求 P95','Request P95')}}</th>
        </tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id" :class="{problem:row.failed || row.failedIterations}">
          <th><button type="button" @click="emit('select',row.id)">{{row.label}}</button></th>
          <td v-if="section==='scenario'">{{num(row.failedIterations)}} / {{num(row.iterations)}}</td>
          <td>{{num(row.requests.eligibleCompleted)}}</td><td>{{num(row.failed)}}</td>
          <td :class="{bad:row.failed}">{{percent(row.rate)}}</td><td>{{num(row.latency,' ms')}}</td>
        </tr></tbody>
      </table>
      <table v-else-if="stress && general.length">
        <thead><tr><th>{{tr('统计范围','Population')}}</th><th>{{tr('观测','Observation')}}</th><th>{{tr('失败','Failures')}}</th><th>{{tr('相关指标','Related metric')}}</th></tr></thead>
        <tbody><tr v-for="row in general" :key="row.fact!.id"><th><button type="button" @click="emit('select',row.fact!.id)">{{row.title}}</button></th>
          <td>{{row.n}}</td><td>{{row.bad}}</td><td>{{row.extra}}</td></tr></tbody>
      </table>
      <table v-else-if="kind==='debug' && exchanges.length && (!data.debugCases || showExchanges)">
        <thead><tr><th>#</th><th>{{tr('请求','Request')}}</th><th>{{tr('耗时','Duration')}}</th><th>{{tr('观测结果','Observed result')}}</th></tr></thead>
        <tbody><tr v-for="row in exchanges" :key="row.id"><td>{{row.step}}</td><th><button type="button" @click="emit('select',row.id)">{{row.target}}</button></th><td>{{row.duration}}</td><td>{{row.status}}</td></tr></tbody>
      </table>
      <table v-else-if="outcomes.length || skipped.length" data-testid="ai-case-table">
        <thead><tr><th>{{kind==='workflow'?tr('节点 · 用例','Node · case'):tr('用例','Case')}}</th><th>{{kind==='workflow'?tr('尝试','Attempt'):tr('数据行','Row')}}</th>
          <th>{{tr('预期状态','Expected status')}}</th><th>{{tr('实际','Actual')}}</th><th>{{tr('结果与影响','Result and impact')}}</th></tr></thead>
        <tbody><tr v-for="row in outcomes" :key="row.id" :class="{problem:row.bad}">
          <th><button type="button" @click="emit('select',row.id)">{{row.label}}</button></th>
          <td>{{kind==='workflow'?row.attempt:row.row}}</td><td>{{row.expected}}</td><td>{{row.actual}}</td>
          <td :class="{bad:row.bad}">{{row.state}}<span v-if="row.problem"> · {{row.problem}}</span></td>
        </tr><tr v-for="row in skipped" :key="row.id"><th><button type="button" @click="emit('select',row.id)">{{groupLabel(row)}}</button></th><td colspan="4">{{tr('跳过','Skipped')}}</td></tr></tbody>
      </table>
      <p v-else>{{tr('所选范围没有可用的明细。','No detail in the selected evidence.')}}</p>
    </div>
    <small v-if="(section==='scenario' && rows.some(row=>row.failed===undefined)) || kind==='compare' && comparisonRows.some(row=>row.change===unknown)">
      {{tr('— 表示缺少对应观测或不能计算。','— means that the observation or calculation is unavailable.')}}
    </small>
  </section>
</template>
<style scoped>
.measurements {min-width:0}
.measurements header,.toggle{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.measurements header{margin-bottom:9px}
.measurements h3{margin:0;font-size:var(--font-size-md)}
.measurements header button,.measurements table button{border:0;background:transparent;color:var(--accent);padding:0;cursor:pointer;font:inherit;text-align:start;white-space:normal;box-shadow:none;min-height:0;overflow-wrap:anywhere}
.measurements button:hover{text-decoration:underline}
.measurements button:disabled{cursor:default;color:var(--text-muted)}
.measurements .original{margin-inline-start:auto;white-space:nowrap}
.toggle{gap:0;background:var(--subtle);border:1px solid var(--border);border-radius:6px;overflow:hidden}
.measurements .toggle button{font-size:var(--font-size-sm);padding:4px 10px;color:var(--text-muted)}
.toggle button[aria-pressed=true]{background:var(--accent-weak);color:var(--accent)}
.scroll{overflow:auto;max-height:242px;border:1px solid var(--border);border-radius:8px}
.scroll p{margin:12px;color:var(--text-muted)}
table{border-collapse:separate;border-spacing:0;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:10px 13px;text-align:start;border-bottom:1px solid var(--border);font-weight:400;white-space:nowrap}
tbody tr:last-child>*{border-bottom:none}
thead th{position:sticky;z-index:1;top:0;background:var(--subtle);color:var(--text-muted);font-size:var(--font-size-sm)}
tbody th,tbody td:last-child{max-width:230px;overflow-wrap:anywhere;white-space:normal}
tbody th{min-width:112px}
tr.problem{background:color-mix(in srgb,var(--warn) 6%,transparent)}
.bad{color:var(--fail);font-weight:600}
small{display:block;color:var(--text-muted);margin-top:4px}
@media (max-width:640px){.measurements .scroll thead th{white-space:normal;min-width:70px}.measurements table :is(th,td){padding:6px}.measurements tbody th{min-width:84px}}
</style>
