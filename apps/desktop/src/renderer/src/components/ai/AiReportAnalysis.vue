<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ArrowLeftOutlined, DownloadOutlined, ReloadOutlined, RightOutlined, WarningOutlined } from '@ant-design/icons-vue';
import type { AiEvidence } from '@apitern/core';
import { aiFactRows, aiFactTitle, aiProgramFacts, aiTime } from '../../ai/presentation.js';
import { reportLimitations } from '../../ai/reportLimitations.js';
import { stressRows } from '../../ai/evidenceNavigation.js';
import { interpretationWarning, readings, reportKind, requestLabel, titleOf, numeric, numberLabel as num, object, p95, percent, rate, records, type ReportResult } from '../../ai/analysisReading.js';
import AiFindings from './AiFindings.vue';
import AiReportOverview from './AiReportOverview.vue';

const props = defineProps<{ result:ReportResult; canLocate?:(id:string,index?:number)=>boolean; returnedEvidenceId?:string;
  location?:'local'|'agent'; visible?:boolean;canViewReport?:boolean }>();
const emit = defineEmits<{ locate:[id:string,index?:number]; export:[]; regenerate:[]; original:[] }>();
const { t, locale }=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith('zh')?zh:en;
const reportRoot=ref<HTMLElement>(),reading=ref<HTMLElement>(),detail=ref<HTMLElement>();
const facts=computed(()=>aiProgramFacts(props.result.evidence,props.result.analysis.observedFacts));
const data=computed(()=>readings(props.result));
const kind=computed(()=>reportKind(props.result));
const limitations=computed(()=>reportLimitations(props.result.analysis.limitations,props.result.evidence,t));
const warning=computed(()=>interpretationWarning(props.result,t));
const meta=computed(()=>props.result.source.report);
const closedReport=computed(()=>tr('原报告视图已关闭。','The original report view is closed.'));
const reportValid=computed(()=>!props.returnedEvidenceId && props.canViewReport!==false);
const scope=computed(()=>props.result.evidenceSelection);
const selection=ref<{id:string;side?:'base'|'candidate';metric?:string;bucket?:number}>();
const selected=computed(()=>facts.value.find(item=>item.id===selection.value?.id));
const recordRows=computed(()=>{
  const f=selected.value;
  const items:{label:string;value:string}[]=[];
  if(!f || !['debug-exchange','debug-outcome','case-outcome','trace-event'].includes(f.kind))return items;
  const v=object(f.value);
  const put=(label:string,value:unknown)=>{
    if(value!=='' && (typeof value==='string'||typeof value==='number'))items.push({label,value:String(value)});
  };
  const order=numeric(v.order);
  if(order!==undefined)put(tr('交换序号','Exchange'),num(order));
  const position=numeric(v.suiteRow)??numeric(v.row);
  if(position!==undefined)put(tr('数据行','Data row'),num(position+1));
  put(tr('尝试','Attempt'),v.attempt);
  put(tr('请求','Request'),requestLabel(data.value.request(f)));
  const assertion=object(v.statusAssertion);
  const actual=numeric(assertion.actual)??numeric(data.value.status(f));
  if(numeric(assertion.expected)!==undefined)put(tr('预期状态','Expected status'),'HTTP '+assertion.expected);
  if(actual!==undefined)put(tr('实际状态','Observed status'),'HTTP '+actual);
  if(v.passed!==undefined || v.skipped)put(tr('结果','Result'),v.visitRecovered?tr('重试后恢复','Recovered'):v.skipped?tr('跳过','Skipped'):v.passed?tr('通过','Passed'):tr('失败','Failed'));
  if(numeric(v.durationMs)!==undefined)put(tr('耗时','Duration'),num(v.durationMs,' ms'));
  if(f.kind==='debug-exchange')put(tr('传输状态','Transport'),actual===undefined?(v.failureCode??v.failureStage??t('ai.notCollected')):tr('已收到响应','Response received'));
  put(tr('错误','Error'),v.error??v.failureCode);
  put(tr('跳过原因','Skipped because'),v.skipReason??v.message);
  const broken=object(v.failedExtraction);
  if(broken.index || broken.name)put(tr('提取失败','Failed extraction'),[broken.index?'#'+broken.index:'',broken.name,broken.code].filter(Boolean).join(' · '));
  for(const [i,a] of records(v.assertions).entries()){
    put(tr('断言','Assertion')+' #'+(i+1),[(a.pass?tr('通过','Passed'):tr('失败','Failed')),a.message].filter(Boolean).join(' · '));
  }
  return items;
});
const selectedRows=computed(()=>{
  if(!selected.value)return [];
  if(recordRows.value.length)return recordRows.value;
  const all=factRows(selected.value);
  const {bucket,metric}=selection.value??{};
  const label=bucket===undefined?metric:t('ai.factFields.timeBucket')+' '+(bucket+1);
  const focused=label?all.filter(row=>row.label.startsWith(label+' · ')):[];
  return focused.length?focused:all;
});
const tab=ref<'findings'|'evidence'|'limits'>('findings');
const query=ref(''), page=ref(0), pageSize=24;
const term=computed(()=>query.value.trim().toLowerCase());
const filtered=computed(()=>props.result.evidence.filter((item,i)=>!term.value ||
  [titleOf(item,t),aiFactTitle(item,t),String(i+1)].join(' ').toLowerCase().includes(term.value)));
const shown=computed(()=>filtered.value.slice(page.value*pageSize,(page.value+1)*pageSize));
const tabCap=computed(()=>[
  {id:'findings',label:tr('发现与建议','Findings and checks')},
  {id:'evidence',label:t('ai.evidence')+' · '+props.result.evidence.length},
  {id:'limits',label:tr('分析限制','Analysis limits')},
] as const);
const allById=computed(()=>new Map(props.result.evidence.map((v,index)=>[v.id,{index,item:v}])));
const cited=computed(()=>props.result.analysis.observedFacts.filter(e=>allById.value.has(e.id)));
const accessible=computed(()=>new Set(facts.value.map(v=>v.id)));
const comparison=computed(()=>data.value.at('comparison'));
const origin=computed(()=>{
  const d=data.value;
  const label={stress:tr('压测报告','Stress report'),compare:tr('基线比较','Baseline comparison'),
    debug:d.debugCases?tr('单接口用例','API case'):tr('调试记录','Debug history'),workflow:tr('工作流','Workflow'),suite:tr('测试套件','Suite'),run:tr('执行报告','Run report')}[kind.value];
  // A case can resolve a different URL for every row. The last exchange
  // need not belong to the row that failed or to the row being inspected.
  const name=kind.value==='debug'
    ? d.debugCases ? object(d.terminal?.value??d.outcomes[0]?.value).apiName :
      d.exchanges.length ? requestLabel(d.request(d.exchanges.at(-1)!)) : undefined
    : d.value('stress-plan').name??d.value('workflow').name??d.value('suite').name;
  const time=meta.value?.startedAt;
  return [label,typeof name==='string'?name:undefined,
    props.location?t('onlineExecution.'+props.location):undefined,
    time!=null && Number.isFinite(new Date(time).getTime())?new Date(time).toLocaleString(locale.value,{hour12:false}):undefined].filter(Boolean).join(' · ');
});
const stressed=computed(()=>[...data.value.endpoints,...data.value.scenarios].map(f=>{
  const v=object(f.value), requests=object(v.requests??object(v.observation).requests);
  return {f,n:numeric(requests.failed)??0};
}).filter(row=>row.n>0).sort((a,b)=>b.n-a.n)[0]);
const totalRate=computed(()=>rate(data.value.requests));
const violation=computed(()=>{
  const f=data.value.at('stress-verdict'), rule=records(object(f?.value).violations)[0];
  if(!f||!rule||!['p95','rps','errorRate','assertionFailureRate','businessFailures'].includes(String(rule.metric)))return;
  const unit=rule.metric==='p95'?' ms':rule.metric==='rps'?' req/s':'';
  const display=(n:unknown)=>String(rule.metric).endsWith('Rate')?percent(n):num(n,unit);
  return {id:f.id,label:t('stress.metric.'+rule.metric),actual:display(rule.actual),limit:display(rule.expected)};
});
const worstWindow=computed(()=>{
  const f=data.value.at('stress-timeline');
  if(!f||object(f.value).aligned!==true)return;
  const sorted=stressRows(f).map(b=>({index:b.index,window:b.value,failed:numeric(object(b.value.requests).failed)??0}))
    .filter(b=>b.failed>0).sort((a,b)=>b.failed-a.failed);
  const peak=sorted[0];
  if(!peak)return;
  const start=Number(peak.window.startOffsetMs)/1000,end=Number(peak.window.endOffsetMs)/1000;
  return {id:f.id,index:peak.index,range:num(start)+'–'+num(end,' s'),failed:num(peak.failed)};
});
const toggles=computed(()=>[...new Set(props.result.evidence.map(item=>aiFactTitle(item,t).replace(/ #\d+$/,'')))]);
const summary=computed(()=>{
  const d=data.value, logical=d.summary;
  if(kind.value==='compare')return tr('已核对两次执行的可比性','Comparability checked');
  if(kind.value==='stress'){
    const count=d.requests.eligibleCompleted;
    return [
      d.scenarios.length?d.scenarios.length+tr(' 个场景',' scenarios'):'',
      numeric(count)!==undefined?num(count)+tr(' 个有效请求',' eligible requests'):'',
      numeric(d.requests.failed)!==undefined?num(d.requests.failed)+tr(' 次失败',' failures'):'',
      totalRate.value===undefined?'':percent(totalRate.value),
    ].filter(Boolean).join(' · ');
  }
  const debug=d.value('debug-completeness');
  if(kind.value==='debug')return [
    d.debugCases && numeric(logical.failed)!==undefined && numeric(logical.total)!==undefined
      ? tr('失败行','Failed rows')+' '+num(logical.failed)+' / '+num(logical.total):'',
    numeric(debug.exchangeTotal)!==undefined?tr('HTTP 交换','HTTP exchanges')+' '+num(debug.exchangeTotal):'',
    numeric(debug.omittedExchangeCount)?tr('已省略','Omitted')+' '+num(debug.omittedExchangeCount):'',
  ].filter(Boolean).join(' · ');
  if(kind.value==='workflow'){
    const actual=d.value('request-summary').requestStarted;
    return [actual!==undefined?tr('发起请求','Requests started')+' '+num(actual):'',
      tr('逻辑失败','Logical failures')+' '+num(logical.failed)+' / '+num(logical.total)].filter(Boolean).join(' · ');
  }
  return logical.total!==undefined?[tr('逻辑单元','Logical units')+' '+num(logical.total),tr('通过','Passed')+' '+num(logical.passed),tr('失败','Failed')+' '+num(logical.failed)].join(' · '):'';
});
const headline=computed(()=>{
  const d=data.value;
  if(kind.value==='compare') {
    const metrics=object(d.value('comparison').metrics);
    const delta=numeric(object(metrics.p95Ms).absolute);
    const errorDelta=numeric(object(metrics.errorRate).absolute);
    // An immediate error response can lower latency. Always put the change
    // in measured request failures before the latency change in this case.
    const error=errorDelta===undefined || errorDelta===0 ? '' :
      tr('请求错误率较基线','Request error rate vs. baseline ')+(errorDelta>0?tr('增加 ','increased by '):tr('降低 ','decreased by '))+
      num(Math.abs(errorDelta)*100,tr(' 个百分点',' percentage points'));
    const timing=delta===undefined?'':delta===0?tr('请求 P95 与基线相同','Request P95 is unchanged'):
      tr('请求 P95 较基线','Request P95 vs. baseline ')+(delta>0?tr('增加 ','increased by '):tr('降低 ','decreased by '))+num(Math.abs(delta),' ms');
    return [error,timing].filter(Boolean).join(' · ') || tr('两次压测的实测对照','Measured stress comparison');
  }
  if(kind.value==='stress'){
    const source=stressed.value;
    const verdict=d.value('stress-verdict');
    const state=typeof verdict.status==='string' && ['passed','failed','incomplete','aborted','no-data'].includes(verdict.status)?t('stress.workbench.verdict.'+verdict.status):'';
    if(source)return [state,titleOf(source.f,t)+' · '+num(source.n)+tr(' 次请求失败',' failed requests')].filter(Boolean).join(' · ');
    return [tr('压测报告','Stress report'),state].filter(Boolean).join(' · ');
  }
  if(kind.value==='debug'){
    if(d.terminal){
      // A response is transport evidence. It cannot override a case verdict.
      const row=object(d.terminal.value),code=numeric(d.status(d.terminal));
      const cause=row.failureKind==='assertion'?tr('断言失败','Assertion failed'):
        row.failureKind==='extraction'?tr('提取失败','Extraction failed'):row.failureKind==='transport'?tr('传输失败','Transport failure'):
          tr('执行失败','Execution failed');
      return [titleOf(d.terminal,t),code!==undefined?'HTTP '+code:'',cause].filter(Boolean).join(' · ');
    }
    if(d.debugCases && numeric(d.summary.failed))return tr('用例执行存在失败','One or more case rows failed');
    const last=d.exchanges.at(-1);
    const status=last?d.status(last):undefined;
    if(d.at('debug-failure'))return tr('调试请求失败','Debug request failed');
    if(typeof status==='number')return tr('收到服务端响应','Server responded')+' · HTTP '+status;
  }
  const first=d.terminal;
  if(first){
    const v=object(first.value),fault=object(v.failedExtraction);
    if(v.failureKind==='extraction')return [titleOf(first,t),tr('响应提取失败','Extraction failed'),fault.name].filter(Boolean).join(' · ');
    if(v.failureKind==='transport')return titleOf(first,t)+' · '+tr('传输失败','Transport failure');
    return titleOf(first,t)+' · '+(v.failureKind==='assertion'?tr('断言失败','Assertion failed'):tr('执行失败','Execution failed'));
  }
  if(d.summary.failed===0 && numeric(d.summary.total))return tr('本次未记录逻辑失败','No logical failures recorded');
  if(kind.value==='workflow' && numeric(d.summary.failed))return tr('工作流执行失败，请核对节点与分支记录','Workflow failed. Check the node and branch history.');
  return tr('本次执行记录','Execution record');
});
const leadLimit=computed(()=>{
  if(kind.value==='stress' && !data.value.scenarios.length && !data.value.endpoints.length)return tr('缺少场景与接口实测，不能按计划权重分摊失败。','No group observations. Planned weights cannot attribute failures.');
  if(kind.value==='stress'||kind.value==='compare')return tr('缺少服务端观测时，不能据此确认瓶颈。','Server-side evidence is needed to confirm a bottleneck.');
  if(kind.value==='workflow' && data.value.failed.some(f=>object(f.value).failureKind==='extraction'))return tr('提取失败前的请求可能已生效，请先核对实际结果和清理状态。','Check completed requests and cleanup before replaying this workflow.');
  return limitations.value[0];
});
const bars=computed(()=>{
  const d=data.value, endpoints=d.endpoints.some(e=>p95(object(e.value).latency)!==undefined);
  const values=(endpoints?d.endpoints:d.scenarios).map(e=>({id:e.id,name:titleOf(e,t),
    value:p95(object(e.value)[endpoints?'latency':'iterationLatency'])}));
  const maximum=Math.max(0,...values.map(item=>item.value??0));
  return values.flatMap(v=>v.value===undefined?[]:[{...v,width:maximum?v.value*100/maximum:0,metric:endpoints?tr('请求 P95','Request P95'):tr('迭代 P95','Iteration P95')}]);
});
const primary=computed(()=>{
  const d=data.value;
  if(kind.value==='compare')return comparison.value;
  if(kind.value==='stress' && stressed.value)return stressed.value.f;
  if(kind.value==='debug' && d.terminal)return d.terminal;
  if(kind.value==='debug' && d.exchanges.length)return d.exchanges.at(-1);
  return [...d.endpoints,...d.scenarios].find(f=>{
    const v=object(f.value);
    return !!(numeric(v.failed)||numeric(object(v.requests).failed));
  })??d.primary;
});
const factRows=(f:AiEvidence)=>aiFactRows(f,t);
const title=(f:AiEvidence)=>titleOf(f,t);
const citation=(id:string)=>{
  const entry=allById.value.get(id);
  if(!entry)return t('ai.notCollected');
  const item=entry.item;
  const order=item.kind==='debug-exchange'?numeric(object(item.value).order):undefined;
  return title(item)+(order?' #'+order:'')+' · '+t('ai.evidence')+' #'+(entry.index+1);
};
function compact(f:AiEvidence){
  const v=object(f.value);
  if(!accessible.value.has(f.id))return t('ai.bodyOmitted');
  if(f.state!=='collected' || f.value==null)return t('ai.notCollected');
  if(f.kind==='debug-exchange'){
    const status=data.value.status(f);
    return [requestLabel(data.value.request(f)),typeof status==='number'?'HTTP '+status:v.failureCode,
      num(v.durationMs,' ms')].filter(Boolean).join(' · ');
  }
  if(f.kind==='request')return requestLabel(v)||t('ai.notCollected');
  if(f.kind==='response-status')return 'HTTP '+num(f.value);
  if(f.kind==='response-headers' && Array.isArray(f.value))return tr('响应头','Response headers')+' · '+num(f.value.length);
  if(f.kind==='case-outcome' || f.kind==='debug-outcome'){
    const status=data.value.status(f);
    return [v.visitRecovered?tr('重试后恢复','Recovered'):v.skipped?tr('已跳过','Skipped'):v.passed?tr('通过','Passed'):tr('失败','Failed'),
      v.skipReason,typeof status==='number'?'HTTP '+status:'',v.durationMs==null?'':num(v.durationMs,' ms')].filter(Boolean).join(' · ');
  }
  if(f.kind==='debug-completeness')return tr('已展示','Shown')+' '+num(v.shown)+' / '+num(v.exchangeTotal);
  if(f.kind==='debug-revisions')return tr('来源版本与执行快照','Source revision and execution snapshot');
  if(f.kind==='execution-identity')return t('ai.factKinds.identity');
  if(f.kind==='stress-scenario' || f.kind==='stress-endpoint'){
    const scenario=f.kind==='stress-scenario';
    const req=object(v.requests??object(v.observation).requests);
    const latency=p95(v.latency??v.iterationLatency);
    return [numeric(req.eligibleCompleted)!==undefined?num(req.eligibleCompleted)+tr(' 个有效请求',' eligible requests'):null,
      numeric(req.failed)!==undefined?num(req.failed)+tr(' 次请求失败',' request failures'):null,
      ...records(v.errors).map(row=>num(row.requestFailures)+' × '+(row.status?'HTTP '+row.status:t('stress.failure.'+String(row.kind)))),
      latency===undefined?null:(scenario?tr('迭代 P95 ','Iteration P95 '):tr('请求 P95 ','Request P95 '))+num(latency,' ms')].filter(Boolean).join(' · ');
  }
  if(f.kind==='stress-timeline'||f.kind==='stress-nodes'||f.kind==='stress-lifecycle')return aiFactTitle(f,t);
  return factRows(f).slice(0,3).map(row=>row.label+' '+row.value).join(' · ');
}
let previous:HTMLElement|undefined;
let offset=0;
function remember(){
  const active=document.activeElement;
  previous=active instanceof HTMLElement && reportRoot.value?.contains(active)?active:undefined;
  offset=reading.value?.scrollTop??0;
}
function restore(){
  void nextTick(()=>{
    if(reading.value)reading.value.scrollTop=offset;
    // The action footer is replaced while inspecting one piece of evidence.
    const target=previous?.isConnected ? previous : previous?.dataset.testid==="ai-primary-evidence"
      ? reportRoot.value?.querySelector<HTMLElement>('[data-testid="ai-primary-evidence"]') : undefined;
    (target??reportRoot.value)?.focus({preventScroll:true});
  });
}
function select(id:string,side?:'base'|'candidate',metric?:string,bucket?:number){
  if(!accessible.value.has(id))return;
  remember();
  selection.value={id,side,metric,bucket};
  void nextTick(()=>detail.value?.focus({preventScroll:true}));
}
function back(){
  selection.value=undefined;
  restore();
}
function leaveDetail(){
  if(!selected.value)return false;
  back();
  return true;
}
defineExpose({leaveDetail});
function locate(id:string,index?:number){
  if(!props.canLocate?.(id,index))return;
  if(!selected.value)remember();
  if(index===undefined)emit('locate',id);else emit('locate',id,index);
}
function original(){remember();emit('original');}
function escape(event:KeyboardEvent){
  if(event.key==='Escape' && leaveDetail()){event.preventDefault();event.stopPropagation();}
}
watch(term,()=>{page.value=0;});
watch(()=>props.visible,visible=>{if(visible)selected.value?detail.value?.focus({preventScroll:true}):restore();});
watch(()=>props.result,()=>{tab.value='findings'; selection.value=undefined; query.value='';page.value=0;offset=0;previous=undefined;});
onMounted(()=>reportRoot.value?.focus({preventScroll:true}));
</script>

<template>
  <section ref="reportRoot" tabindex="-1" class="analysis ai-analysis report-reader" data-testid="ai-report-analysis"
    :aria-label="t('ai.drawerTitles.report-analysis')" @keydown.capture="escape">
    <div v-show="!selected" ref="reading" class="reading">
      <div class="origin">{{origin}}</div>
      <div class="result-summary">
        <div class="summary-title">
          <span class="badge">{{ t('ai.conclusion') }}</span>
          <span class="summary-note">{{ summary }}</span>
        </div>
        <h3>
          <button v-if="primary" type="button" class="plain headline" data-testid="ai-primary-fact" @click="select(primary.id)">{{headline}}</button>
          <template v-else>{{headline}}</template>
        </h3>
        <p class="interpretation"><span>{{tr('模型解读','Model interpretation')}}</span> {{ result.analysis.conclusion }}</p>
        <p v-if="warning" class="notice" data-testid="ai-interpretation-warning"><WarningOutlined/> {{warning}}</p>
      </div>
      <AiReportOverview :result="result" :can-view-report="reportValid && canViewReport" @select="select" @original="original"/>
      <div v-if="violation || worstWindow" class="signals">
        <button v-if="violation" type="button" class="plain" @click="select(violation.id)">
          {{tr('触发判定','Triggered')}} · {{violation.label}} {{violation.actual}} · {{tr('阈值','Threshold')}} {{violation.limit}}
        </button>
        <button v-if="worstWindow" type="button" class="plain" data-testid="ai-failure-window"
          @click="select(worstWindow.id,undefined,undefined,worstWindow.index)">
          {{tr('全局时间窗','Overall interval')}} · {{worstWindow.range}} · {{worstWindow.failed}} {{tr('次请求失败','failed requests')}}
        </button>
      </div>
      <nav class="reader-tabs" :aria-label="t('ai.drawerTitles.report-analysis')">
        <button v-for="item in tabCap" type="button" :key="item.id" :aria-pressed="item.id===tab" class="plain"
          :data-testid="'ai-report-tab-'+item.id" @click="tab=item.id">{{item.label}}</button>
      </nav>
      <section v-show="tab==='findings'" class="findings">
        <p v-if="cited.length" class="cited">
          <strong>{{ t('ai.modelReferences') }}</strong>
          <button v-for="item in cited" :key="item.id" type="button" class="plain" @click="select(item.id)" :disabled="!accessible.has(item.id)">
            {{citation(item.id)}}
          </button>
        </p>
        <h4>{{ t('ai.possibleCauses') }} <span v-if="result.analysis.possibleCauses.length" class="badge hypothesis">{{ t('ai.possibleOnly') }}</span></h4>
        <p v-if="!result.analysis.possibleCauses.length" class="muted">{{tr('没有足够依据推断原因。','Insufficient evidence to infer causes.')}}</p>
        <div v-for="(cause,index) in result.analysis.possibleCauses" :key="index" class="prose">
          {{cause.text}}
          <button v-for="id in cause.evidenceIds" type="button" :key="id" class="plain ref" :disabled="!accessible.has(id)" :title="citation(id)" @click="select(id)">{{citation(id)}}</button>
        </div>
        <h4>{{ t('ai.checks') }}</h4>
        <ol v-if="result.analysis.checks.length">
          <li v-for="(check,index) in result.analysis.checks" :key="index" class="prose">
            {{check.text}}
            <button v-for="id in check.evidenceIds" type="button" :key="id" class="plain ref" :disabled="!accessible.has(id)" :title="citation(id)" @click="select(id)">{{citation(id)}}</button>
          </li>
        </ol>
        <p v-else class="muted">{{tr('没有额外核查建议。','No additional checks suggested.')}}</p>
        <p v-if="leadLimit" class="lead"><strong>{{tr('限制','Limit')}}</strong> {{leadLimit}}</p>
        <details class="more" :open="!!returnedEvidenceId">
          <summary>{{ tr('首要证据与执行详情','Primary evidence and execution detail') }}</summary>
          <AiFindings :result="result" :limitation="limitations[0]" :can-locate="canLocate" :location="location" @locate="locate" />
        </details>
      </section>
      <section v-show="tab==='evidence'" class="evidence ai-evidence-list">
        <div v-if="bars.length" class="bars">
          <h4>{{bars[0]?.metric}}</h4>
          <button v-for="bar in bars" type="button" :key="bar.id" class="plain bar" @click="select(bar.id)">
            <span>{{bar.name}}</span><span class="track"><i :style="{width:bar.width+'%'}"></i></span>
            <b>{{num(bar.value,' ms')}}</b>
          </button>
        </div>
        <div class="toolbar">
          <h4>{{t('ai.observedFacts')}}</h4>
          <input type="search" v-model="query" data-testid="ai-filter-evidence" :placeholder="tr('筛选证据','Filter evidence')" :aria-label="tr('筛选证据','Filter evidence')"/>
        </div>
        <p v-if="!shown.length" class="muted">{{tr('没有匹配的证据。','No matching evidence.')}}</p>
        <div v-for="item in shown" :key="item.id" class="evidence-row">
          <div>
            <button type="button" class="plain title" :disabled="!accessible.has(item.id)" @click="select(item.id)">{{citation(item.id)}}</button>
            <p>{{compact(item)}}</p>
          </div>
          <button v-if="canLocate?.(item.id)" class="plain jump" type="button" @click="locate(item.id)">
            <RightOutlined/> {{tr('原位置','Source')}}
          </button>
          <span v-else class="muted">{{ t('ai.notNavigable') }}</span>
        </div>
        <div v-if="filtered.length>pageSize" class="paging">
          <button type="button" :disabled="!page" @click="page--">{{tr('上一页','Previous')}}</button>
          <span>{{page+1}} / {{Math.ceil(filtered.length/pageSize)}}</span>
          <button type="button" :disabled="(page+1)*pageSize>=filtered.length" @click="page++">{{tr('下一页','Next')}}</button>
        </div>
      </section>
      <section v-show="tab==='limits'" class="limits">
        <p v-if="leadLimit" class="notice"><WarningOutlined/> {{leadLimit}}</p>
        <dl class="context">
          <dt>{{tr('已选证据','Selected evidence')}}</dt>
          <dd>{{scope?.selected??result.evidence.length}} / {{scope?.total??result.evidence.length}} · {{toggles.join('、')}}</dd>
          <dt v-if="meta">{{tr('执行时间','Execution time')}}</dt>
          <dd v-if="meta">{{aiTime(meta.startedAt,t)}}</dd>
          <dt v-if="meta">{{t('ai.reportId')}}</dt><dd v-if="meta">{{meta.reportId}}</dd>
          <dt>{{t('ai.reportMetrics.location')}}</dt><dd>{{location?t('onlineExecution.'+location):t('ai.notCollected')}}</dd>
          <dt>{{tr('使用模型','Model')}}</dt><dd>{{result.model.modelId}}</dd>
          <dt>{{tr('未纳入','Not included')}}</dt><dd>{{t('ai.outboundItems.restricted')}} · {{t('ai.bodyOmitted')}}</dd>
        </dl>
        <div v-if="limitations.length" class="ai-limitations"><h4>{{t('ai.limitations')}}</h4>
          <ul><li v-for="(limitation,index) in limitations" :key="index">{{limitation}}</li></ul>
        </div>
      </section>
      <details v-show="tab==='evidence' || !!returnedEvidenceId" class="more ai-fact-list" :open="!!returnedEvidenceId">
        <summary>{{tr('逐项核对来源字段','Review source fields')}}</summary>
        <article v-for="fact in facts" :key="fact.id" class="ai-fact" :class="{'is-comparison':fact.kind==='comparison'}">
          <div class="ai-fact-head">
            <h4>{{title(fact)}}</h4>
            <button v-if="canLocate?.(fact.id)" class="plain" type="button" @click="locate(fact.id)">{{citation(fact.id)}}</button>
            <button v-else-if="returnedEvidenceId===fact.id" type="button" disabled :title="closedReport" :aria-label="citation(fact.id)+' · '+closedReport">{{citation(fact.id)}}</button>
            <details><summary>{{t('ai.evidence')}}</summary><span class="evidence-ref">{{fact.id}} · {{fact.location}}</span></details>
          </div>
          <p v-if="fact.state!=='collected' || fact.value===null" class="ai-fact-notice">{{t('ai.notCollected')}}</p>
          <dl v-else class="ai-kv ai-kv-compact"><template v-for="(row,index) in factRows(fact)" :key="index"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></template></dl>
        </article>
      </details>
    </div>
    <div v-if="selected" ref="detail" tabindex="-1" class="detail" data-testid="ai-report-detail">
      <div class="toolbar"><h3>{{title(selected)}}</h3><span class="badge">{{tr('本次分析引用的记录','Record used by this analysis')}}</span></div>
      <p v-if="selection?.side" class="lead">{{selection.side==='base'?tr('基线','Baseline'):tr('本次','Current')}} ·
        {{aiTime((selection.side==='base'?result.source.comparison?.baseline:result.source.report)?.startedAt??'',t)}}</p>
      <dl class="detail-values">
        <template v-for="(row,index) in selectedRows" :key="index">
          <dt :class="{marked:selection?.side && row.label.endsWith(t('ai.factFields.'+selection.side))}">{{row.label}}</dt>
          <dd :class="{marked:selection?.side && row.label.endsWith(t('ai.factFields.'+selection.side))}">{{row.value}}</dd>
        </template>
      </dl>
      <details v-if="recordRows.length" class="more">
        <summary>{{tr('关联标识与采集字段','Identifiers and captured fields')}}</summary>
        <dl class="detail-values">
          <template v-for="(row,index) in factRows(selected)" :key="index"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></template>
        </dl>
      </details>
      <p v-if="!canLocate?.(selected.id,selection?.bucket)||selection?.side==='base'" class="muted">{{tr('当前仅可核对已采集的证据，无法直接定位到原视图。','Only captured evidence can be reviewed here. The original location is unavailable.')}}</p>
    </div>
    <footer v-if="selected" class="reading-controls">
      <button type="button" class="plain" data-testid="ai-back-to-analysis" @click="back"><ArrowLeftOutlined/>{{tr('返回分析','Back to analysis')}}</button>
      <button v-if="canLocate?.(selected.id,selection?.bucket)&&selection?.side!=='base'" type="button" class="ai-btn-primary" @click="locate(selected.id,selection?.bucket)">{{tr('定位原记录','Show in report')}} <RightOutlined/></button>
    </footer>
    <footer v-else class="reading-controls">
      <button type="button" class="plain" data-testid="ai-export-analysis" @click="emit('export')"><DownloadOutlined/>{{tr('导出分析副本','Export analysis')}}</button>
      <button v-if="reportValid" type="button" class="plain" data-testid="ai-reanalyze" @click="emit('regenerate')"><ReloadOutlined/>{{tr('重新分析','Analyze again')}}</button>
      <button v-if="primary" type="button" class="ai-btn-primary" data-testid="ai-primary-evidence"
        @click="canLocate?.(primary.id)?locate(primary.id):select(primary.id)">{{tr('定位证据','View evidence')}} <RightOutlined/></button>
    </footer>
  </section>
</template>

<style scoped>
.report-reader {height:calc(100vh - 62px);height:calc(100dvh - 62px);min-height:260px;min-width:0;display:flex;flex-direction:column;gap:0;color:var(--text);font-size:var(--font-size-md);overflow-wrap:anywhere}
.report-reader:focus,.detail:focus {outline:none}
.reading,.detail {display:flex; flex-direction:column;gap:14px;min-height:0;overflow:auto;flex:1;padding:16px 18px 18px;scrollbar-gutter:stable}
.origin {font-size:var(--font-size-sm);color:var(--text-muted);line-height:1.45}
.signals {display:flex;flex-wrap:wrap;gap:5px 22px}
.report-reader .signals .plain{font-size:var(--font-size-sm)}
.reading>* {flex-shrink:0}
.result-summary,.bars,.lead,.notice {padding:14px 16px;border-radius:9px}
.result-summary {background:var(--accent-weak);background:color-mix(in srgb,var(--accent) 4%,var(--panel)); border:1px solid var(--accent-border);display:grid;gap:9px;min-width:0}
.summary-title,.reader-tabs,.toolbar,.reading-controls,.paging,.evidence-row,.cited{display:flex;align-items:center;gap:12px}
.summary-title,.toolbar,.reader-tabs,.reading-controls,.cited{flex-wrap:wrap}
.toolbar,.summary-title,.evidence-row{justify-content:space-between}
.result-summary .summary-note,.muted,.detail .muted,.ref{font-size:var(--font-size-sm);color:var(--text-muted)}
.badge{font-size:var(--font-size-sm);color:var(--accent);background:var(--accent-weak);padding:2px 7px;border-radius:5px;font-weight:500}
.interpretation span {color:var(--text-muted);margin-right:6px}
.report-reader button.plain {box-shadow:none;border:none;background:transparent;font:inherit;color:var(--accent);text-align:start;min-height:22px;white-space:normal;padding:0;cursor:pointer;overflow-wrap:anywhere}
.report-reader button.plain:disabled{color:var(--text-muted);cursor:default}
.report-reader button.plain.headline {font-size:var(--font-size-lg);font-weight:650;color:var(--text)}
.report-reader .reader-tabs {border-bottom:1px solid var(--border);gap:22px}
.report-reader .reader-tabs button {min-height:30px;padding-bottom:7px;color:var(--text);border-radius:0;border-bottom:2px solid transparent}
.report-reader .reader-tabs button[aria-pressed=true] {color:var(--accent);border-bottom-color:var(--accent);font-weight:600}
.findings,.evidence,.limits{display:grid;gap:12px}
.findings ol,.limits ul {margin:0;padding-left:21px}
.findings li+li,.limits li+li {margin-top:6px}
.findings h4{display:flex;justify-content:space-between;align-items:center}
.findings .prose {line-height:1.7}
.report-reader .prose .ref,.report-reader .cited button {display:inline;font-size:var(--font-size-sm)}
.report-reader .prose .ref{margin-inline-start:8px}
.lead,.bars,.more{background:var(--subtle);padding:11px 14px}
.lead strong{margin-inline-end:6px}
.more{border:1px solid var(--border);border-radius:8px}
.more summary {cursor:pointer}
.more[open]>summary {margin-bottom:9px}
.more .ai-fact+.ai-fact {margin-top:8px}
.notice,.hypothesis {color:var(--warn);background:var(--warn-weak)}
.bars {display:grid; gap:6px}
.report-reader .bars .bar {width:100%;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) minmax(62px,auto);align-items:center;color:var(--text);font-size:var(--font-size-sm);gap:12px}
.bar .track {border-radius:6px;height:7px;background:var(--border)}
.bar i {display:block;height:100%;border-radius:6px;background:var(--accent)}
.bar:nth-child(2n) i {background:var(--pass,#138d86)}
.evidence-row {border-bottom:1px solid var(--border);padding:4px 0 10px}
.evidence-row>:first-child{min-width:0;display:grid;gap:5px}
.report-reader .evidence-row .title {font-weight:600;color:var(--text);justify-content:start}
.evidence-row .jump,.evidence-row .muted {flex:none;max-width:32%}
.toolbar input {border:1px solid var(--border);padding:5px 9px;background:var(--control-bg);color:var(--text);border-radius:6px;max-width:100%}
.paging {justify-content:flex-end}
.reading-controls {flex:none;border-top:1px solid var(--border);padding:12px 18px 8px}
.reading-controls button.ai-btn-primary {color:var(--on-accent);background:var(--accent);border-color:var(--accent)}
.reading-controls>:first-child{margin-inline-end:auto}
.context,.detail-values{display:grid;grid-template-columns:minmax(80px,32%) minmax(0,1fr);margin:0}
.context>*,.detail-values>*{margin:0;padding:8px 12px;border-bottom:1px solid var(--border)}
.context dt,.detail-values dt{color:var(--text-muted)}
.detail-values .marked {background:var(--accent-weak);font-weight:600}
.detail-values dd {font-variant-numeric:tabular-nums}
@media (max-width:640px){.reading,.detail,.reading-controls{padding-inline:12px}.reading-controls,.reader-tabs{gap:8px}.report-reader{font-size:var(--font-size-sm)}}
</style>
