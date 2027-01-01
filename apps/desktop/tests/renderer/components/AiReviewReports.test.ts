// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { AiEvidence } from '@apitern/core';
import AiReportAnalysis from '../../../src/renderer/src/components/ai/AiReportAnalysis.vue';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { appendReportExport, interpretationWarning, reportKind, type ReportResult } from '../../../src/renderer/src/ai/analysisReading.js';
import { captureReportFocus, focusReportTarget } from '../../../src/renderer/src/ai/evidenceNavigation.js';
import { fixtureBusinessResult } from '../fixtures/aiBusiness.js';
const ui = createI18nInstance();
const fact=(kind:string,value:unknown,location=kind):AiEvidence=>({
  id:location,purpose:'report-analysis',state:'collected',kind,location,value,
});
function result(evidence:AiEvidence[], conclusion:string, observedFacts=evidence):ReportResult{
  const base=fixtureBusinessResult('report-analysis');
  if(base.purpose!=='report-analysis')throw Error();
  return {...base,evidence,evidenceSelection:{selected:evidence.length,omitted:0,total:evidence.length},
    analysis:{conclusion,observedFacts,checks:[],possibleCauses:[],limitations:['Limited to selected rows']}};
}
const endpoint=fact('stress-endpoint',{index:1,endpoint:2,label:'Create',requests:{started:4200,completed:4200,eligibleCompleted:4200,failed:84},
  latency:{availability:'available',value:{p95:860}},errors:[{kind:'http',status:503,count:12,requestFailures:12},{kind:'transport',status:null,count:72,requestFailures:72}],
  caseFailures:84,ungroupedFailures:0,comparison:{baselineIndex:0,metrics:{
    p95Ms:{base:420,candidate:860,absolute:440,relative:440/420},errorRate:{base:.005,candidate:.02,absolute:.015,relative:3},
  }}},'endpoints[1]');
const scenario=fact('stress-scenario',{name:'Flow',started:4200,failed:1,iterationLatency:{availability:'available',value:{p95:3000}}},'scenarios[1]');
const stress=fact('stress-requests',{eligibleCompleted:13800,failed:84});
function reader(report:ReportResult){
  ui.setLocale('zh-CN');
  return mount(AiReportAnalysis,{props:{result:report,canViewReport:true,visible:true,canLocate:(id:string)=>id==='endpoints[1]',location:'agent'},global:{plugins:[ui.i18n]}});
}
it('G1 and X10–X12 use measured populations, retain the selected evidence and leave the report unchanged',async()=>{
  const value=result([stress,scenario,endpoint],'Create P95 = 860 ms',[endpoint]);
  const before=JSON.stringify(value);
  const v=reader(value);
  expect(v.get('.summary-note').text()).toContain('0.61%');
  expect(v.get('[data-testid=ai-group-table]').text()).toContain('迭代 P95');
  expect(v.get('[data-testid=ai-group-table]').text()).toContain('3,000 ms');
  expect(v.get('[data-testid=ai-group-table]').text()).not.toContain('2.00%');
  await v.get('[data-testid=ai-endpoints-tab]').trigger('click');
  expect(v.get('[data-testid=ai-group-table]').text()).toMatch(/Create.*4,200.*84.*2\.00%.*860 ms/);
  await v.get('[data-testid=ai-report-tab-evidence]').trigger('click');
  await v.get('[data-testid=ai-filter-evidence]').setValue('Create');
  expect(v.findAll('.evidence-row')).toHaveLength(1);
  expect(v.get('.evidence-row').text()).toContain('HTTP 503');
  await v.get('.evidence-row .title').trigger('click');
  expect(v.get('[data-testid=ai-report-detail]').text()).toContain('860 ms');
  await v.get('[data-testid=ai-back-to-analysis]').trigger('click');
  await v.get('.evidence-row .jump').trigger('click');
  expect(v.emitted('locate')).toEqual([['endpoints[1]']]);
  await v.setProps({visible:false}); await v.setProps({visible:true});
  expect(v.findAll('.evidence-row')).toHaveLength(1);
  await v.get('[data-testid=ai-report-tab-limits]').trigger('click');
  expect(v.get('.limits').text()).toContain('Limited to selected rows');
  await v.get('[data-testid=ai-original-report]').trigger('click');
  expect(v.emitted('original')).toHaveLength(1);
  expect(v.emitted('regenerate')).toBeUndefined();
  await v.get('[data-testid=ai-reanalyze]').trigger('click');
  expect(v.emitted('regenerate')).toHaveLength(1);
  expect(v.emitted('adopt')).toBeUndefined();
  expect(JSON.stringify(value)).toBe(before);
  v.unmount();
});
it('G2 shows an error-rate regression before the apparent latency improvement from immediate HTTP errors',()=>{
  const comparison=fact('comparison',{directlyComparable:true,metrics:{
    p95Ms:{base:48.889,candidate:7.333,absolute:-41.556,relative:-0.85},
    errorRate:{base:0,candidate:0.5,absolute:0.5,relative:null},
  }});
  const value=result([comparison],'Responses were faster.');
  const meta={reportId:'source',definitionRevision:null,formatVersion:2,startedAt:1,finishedAt:2,summary:{}};
  value.source={...value.source,report:meta,comparison:{candidate:meta,baseline:{...meta,reportId:'old',startedAt:0}}};
  const v=reader(value);
  expect(v.get('[data-testid=ai-primary-fact]').text()).toMatch(/错误率较基线增加 50 个百分点.*P95 较基线降低 41\.556 ms/);
  v.unmount();
});
it('G2 compares only matched measurements and identifies the selected baseline, without redirecting it to the current run',async()=>{
  const value=result([fact('comparison',{directlyComparable:true}),endpoint],'Create P95 下降 440 ms',[endpoint]);
  const meta={reportId:'source',definitionRevision:null,formatVersion:2,startedAt:1,finishedAt:2,summary:{}};
  value.source={...value.source,report:meta,comparison:{candidate:meta,baseline:{...meta,reportId:'old',startedAt:0}}};
  const v=reader(value);
  expect(v.get('[data-testid=ai-interpretation-warning]').text()).toContain('不符');
  await v.get('[data-testid=ai-endpoints-tab]').trigger('click');
  const table=v.get('[data-testid=ai-comparison-table]');
  expect(table.text()).toMatch(/420 ms.*860 ms.*440 ms.*104\.8%/);
  expect(table.text()).toContain('1.50 个百分点');
  await table.get('td button').trigger('click');
  expect(v.get('[data-testid=ai-report-detail]').text()).toContain('基线');
  expect(v.get('[data-testid=ai-report-detail]').text()).toContain('420 ms');
  expect(v.get('[data-testid=ai-report-detail]').text()).not.toContain('1.50 个百分点');
  expect(v.find('.reading-controls .ai-btn-primary').exists()).toBe(false);
  await v.get('[data-testid=ai-back-to-analysis]').trigger('click');
  expect(v.get('[data-testid=ai-comparison-table]').text()).toContain('Create');
  const lines:string[]=[];
  appendReportExport(lines,value,k=>ui.i18n.global.t(k),'agent');
  expect(lines.join(' ')).toContain('1.50 个百分点');
  expect(lines.join(' ')).toContain('860 ms');
  expect(lines.join(' ')).not.toMatch(/undefined|\[object Object\]/);
  expect(lines.join(' ')).toContain('不符');
  v.unmount();
});
it('locates a measured aligned failure interval without attributing it to an endpoint, retaining the scoped observation on return',async()=>{
  const bucket=(n:number,failed:number)=>({startOffsetMs:n*120_000,endOffsetMs:(n+1)*120_000,requests:{failed,eligibleCompleted:4200}});
  const timeline=fact('stress-timeline',{aligned:true,buckets:[bucket(0,6),bucket(1,78)]},'timeline');
  const verdict=fact('stress-verdict',{status:'failed',violations:[{metric:'p95',actual:860,expected:500}]});
  const value=result([timeline,verdict,stress,endpoint],'Check the global measurement window');
  const v=reader(value);
  await v.setProps({canLocate:(id:string,index?:number)=>id==='timeline' && index===1});
  expect(v.get('.signals').text()).toMatch(/860 ms.*500 ms.*全局时间窗.*120–240 s.*78/);
  expect(v.get('.signals').text()).not.toContain('Create');
  await v.get('[data-testid=ai-failure-window]').trigger('click');
  expect(v.get('.detail-values').text()).toContain('78');
  expect(v.get('.detail-values').text()).not.toContain('时间桶 1');
  await v.get('.reading-controls .ai-btn-primary').trigger('click');
  expect(v.emitted('locate')).toEqual([['timeline',1]]);
  await v.setProps({visible:false}); await v.setProps({visible:true});
  expect(v.get('.detail-values').text()).toContain('78');
  await v.get('[data-testid=ai-report-detail]').trigger('keydown',{key:'Escape'});
  expect(v.find('[data-testid=ai-report-detail]').exists()).toBe(false);
  await v.setProps({result:result([{...timeline,value:{aligned:false,buckets:[bucket(1,78)]}},stress],'No alignment')});
  expect(v.find('[data-testid=ai-failure-window]').exists()).toBe(false);
  v.unmount();
});
it.each(['Create P95 = 860 s','Create P95 = 123 ms','Create P95 increased by 999 ms','Create 85 failed requests','Create failure rate = 1.9%','Flow P95 = 3000 ms'])('does not certify prose with a real citation but wrong units, number or scope: %s',claim=>{
  const t=vi.fn((key:string)=>key);
  expect(interpretationWarning(result([endpoint,scenario],claim,[endpoint]),t)).toBe('ai.reportMetrics.scopeMismatch');
});
it('G3 reports an actual business response independently of the transport',async()=>{
  expect(reportKind(result([fact('response-status',409,'exchanges[0].response.status')],'HTTP 409'))).toBe('debug');
  expect(reportKind(result([fact('suite',{}),fact('workflow-units',{})],'Check the suite'))).toBe('suite');
  const v=reader(result([fact('debug-exchange',{order:11,durationMs:162},'exchanges[0]'),fact('response-status',409,'exchanges[0].response.status'),
    fact('request',{method:'POST',url:'https://private.example.test/orders/1/cancel?account=hidden'},'exchanges[0].request')],'Check request'));
  expect(v.get('.measurements').text()).toMatch(/11.*POST.*162 ms.*409/);
  expect(v.get('.measurements').text()).toContain('POST /orders/1/cancel');
  expect(v.get('.evidence-row').text()).not.toMatch(/private\.example|hidden|sourceKind|workspaceId/);
  expect(v.get('.headline').text()).toContain('409');
  ui.setLocale('en');await nextTick();
  expect(v.get('.headline').text()).toContain('Server responded');
  expect(v.get('.measurements').text()).not.toMatch(/[\u4e00-\u9fa5]/);
  await v.setProps({result:result([fact('response-status',409,'exchanges[0].response.status')],'HTTP 200')});
  expect(v.find('[data-testid=ai-interpretation-warning]').exists()).toBe(true);
  v.unmount();
});
it('G4 reads saved case verdicts separately from HTTP status, keeps skip and unknown rows, and retains exchange detail',async()=>{
  const cases=[
    fact('logical-summary',{total:4,failed:1,passed:1,skipped:1}),
    fact('debug-completeness',{exchangeTotal:1}),
    fact('debug-outcome',{apiName:'Orders',caseId:'negative',caseName:'Negative',row:0,passed:true},'outcomes[0]'),
    fact('response-status',409,'outcomes[0].evidence.response.status'),
    fact('debug-outcome',{apiName:'Orders',caseId:'schema',caseName:'Schema',row:1,passed:false,failureKind:'assertion'},'outcomes[1]'),
    fact('response-status',200,'outcomes[1].evidence.response.status'),
    fact('debug-outcome',{apiName:'Orders',caseId:'third',row:2,skipped:true,passed:false},'outcomes[2]'),
    fact('debug-outcome',{apiName:'Orders',caseId:'fourth',row:3},'outcomes[3]'),
    fact('debug-exchange',{order:2,durationMs:10},'exchanges[1]'),
    fact('request',{method:'POST',url:'/orders'},'exchanges[1].request'),
    fact('response-status',200,'exchanges[1].response.status'),
  ];
  const v=reader(result(cases,'HTTP 200'));
  expect(v.text()).toContain('失败行 1 / 4');
  expect(v.text()).not.toContain('逻辑失败 1 / 4');
  expect(v.get('[data-testid=ai-primary-fact]').text()).toMatch(/Schema.*HTTP 200.*断言失败/);
  expect(v.get('[data-testid=ai-case-table]').text()).toMatch(/Negative.*409.*通过.*Schema.*200.*失败.*已跳过.*未判定/);
  await v.get('[data-testid=ai-debug-exchanges-tab]').trigger('click');
  expect(v.get('.measurements').text()).toContain('POST /orders');
  await v.get('[data-testid=ai-debug-case-tab]').trigger('click');
  expect(v.get('[data-testid=ai-case-table]').text()).toContain('Negative');
  await v.setProps({result:result(cases.filter(e=>e.kind!=='debug-completeness'),'Truncated selection')});
  expect(v.text()).toContain('失败行 1 / 4');
  expect(v.text()).not.toContain('逻辑单元 4');
  await v.setProps({result:result([fact('debug-outcome',{caseId:'__debug_request__',passed:true},'outcomes[0]'),...cases.slice(-3)],'HTTP 200')});
  expect(v.find('[data-testid=ai-debug-case-tab]').exists()).toBe(false);
  expect(v.get('.measurements').text()).toContain('POST /orders');
  v.unmount();
});
it('G4 names a multi-row case by its recorded API and confines each resolved URL to its own exchange',async()=>{
  const evidence=[
    fact('debug-outcome',{apiName:'Query items',caseId:'lookup',caseName:'Lookup',row:0,passed:false,failureKind:'assertion'},'outcomes[0]'),
    fact('debug-outcome',{apiName:'Query items',caseId:'lookup',caseName:'Lookup',row:1,passed:true},'outcomes[1]'),
    ...['alpha','beta'].flatMap((name,i)=>[
      fact('debug-exchange',{order:i+1,rowIndex:i,durationMs:14},'exchanges['+i+']'),
      fact('request',{method:'GET',url:'/items/'+name},'exchanges['+i+'].request'),
      fact('response-status',200,'exchanges['+i+'].response.status'),
    ]),
  ];
  const v=reader(result(evidence,'Inspect the first row'));
  expect(v.get('.origin').text()).toContain('单接口用例 · Query items');
  expect(v.get('.origin').text()).not.toContain('/items/');
  expect(v.get('[data-testid=ai-primary-fact]').text()).toContain('断言失败');
  await v.get('[data-testid=ai-debug-exchanges-tab]').trigger('click');
  expect(v.get('.measurements').text()).toMatch(/GET \/items\/alpha.*GET \/items\/beta/);
  expect(v.get('.origin').text()).not.toContain('/items/');
  v.unmount();
});
it('G5 disambiguates repeated child runs with their archived rows after selection',()=>{
  const request={apiName:'Health',attempt:1,passed:true};
  const v=reader(result([fact('workflow',{}),
    fact('case-outcome',{...request,invocationPath:[{},{iteration:1}]},'cases[2]'),
    fact('case-outcome',{...request,invocationPath:[{invocationId:'private-root'},{branchId:'private-branch'}]},'cases[4]')],'Check visits'));
  expect(v.get('[data-testid=ai-case-table]').text()).toMatch(/循环 2.*真实执行行 #3.*并行.*真实执行行 #5/);
  expect(v.text()).not.toContain('private-branch');
  expect(v.text()).not.toContain('private-root');
  expect(v.text()).toContain('运行轨迹并行');
  v.unmount();
});
it('G5 keeps a timeout separate from a later 201 extraction failure and from a new invocation',()=>{
  const call={apiName:'Create',caseId:'base',invocationId:'A',nodeId:'create',nodeVisitId:'v',passed:false};
  const timeout=fact('case-outcome',{...call,attempt:1,failureKind:'transport',error:'Response headers timeout',
    assertions:[{pass:false,message:'misleading status assertion'}]},'cases[0]');
  const failed=fact('case-outcome',{...call,attempt:2,failureKind:'extraction',failedExtraction:{name:'orderId'}},'cases[1]');
  const other=fact('case-outcome',{...call,attempt:3,invocationId:'B',failureKind:'assertion'},'cases[2]');
  const v=reader(result([fact('workflow',{}),timeout,failed,other,fact('response-status',201,'cases[1].evidence.response.status')],'Check ID'));
  expect(v.get('[data-testid=ai-primary-fact]').text()).toMatch(/响应提取失败.*orderId/);
  expect(v.get('[data-testid=ai-case-table]').text()).toMatch(/请求超时.*201.*orderId/);
  expect(v.get('[data-testid=ai-case-table]').text()).not.toContain('misleading status assertion');
  v.unmount();
});
it('G4 and G5 preserve expected status and final extraction impact, without a recovered false positive',async()=>{
  const v=reader(result([fact('suite',{}),fact('case-outcome',{row:2,apiName:'Orders',caseName:'cancel',failed:true,passed:false,statusAssertion:{expected:200,actual:409}},'cases[2]')],'Check status'));
  expect(v.get('[data-testid=ai-case-table]').text()).toMatch(/cancel.*3.*200.*409/);
  await v.get('.measurements tbody th button').trigger('click');
  expect(v.get('.detail-values').text()).toMatch(/数据行3.*HTTP 200.*HTTP 409/);
  await v.get('[data-testid=ai-back-to-analysis]').trigger('click');
  await v.setProps({result: result([fact('workflow',{}),fact('case-outcome',{apiName:'Create',attempt:1,visitRecovered:true,passed:false},'cases[0]'),
    fact('case-outcome',{apiName:'Create',attempt:2,failureKind:'extraction',failedExtraction:{name:'orderId'},passed:false},'cases[1]'),
    fact('response-status',201,'cases[1].evidence.response.status')],'Check ID')});
  expect(v.get('.headline').text()).toContain('orderId');
  expect(v.get('[data-testid=ai-case-table]').text()).toMatch(/恢复.*201.*提取失败.*orderId/);
  expect(v.get('.lead').text()).toContain('清理');
  v.unmount();
});
it('retains the exact report target after a drawer transition and releases it on a keyboard interruption, stale source or removal',()=>{
  const button=document.createElement('button'), target=document.createElement('summary');
  target.tabIndex=-1;
  document.body.append(button,target);
  Object.defineProperty(target,'getClientRects',{value:()=>[{}]});
  try{
    for(const condition of ['same','key','stale','removed']){
      const settle=captureReportFocus();
      focusReportTarget(target);
      button.focus();
      if(condition==='key')document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab'}));
      if(condition==='removed')target.remove();
      settle(condition!=='stale');
      expect(document.activeElement).toBe(condition==='same'?target:button);
    }
  } finally {button.remove();target.remove();}
});
