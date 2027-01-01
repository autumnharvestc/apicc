import type { AiEvidence } from '@apitern/core';
import type { AiBusinessResultDto } from '../../../shared/ai/contract.js';
import { aiFactRows, aiFactTitle, aiProgramFacts, reportControlPath } from './presentation.js';
import { reportLimitations } from './reportLimitations.js';

export type ReportResult=Extract<AiBusinessResultDto,{purpose:'report-analysis'}>;
export const object=(v:unknown):Record<string,unknown>=>v && typeof v==='object' && !Array.isArray(v)?v as Record<string,unknown>:{};
export const records=(v:unknown)=>Array.isArray(v)?v.map(object):[];
export const numeric=(value:unknown)=>typeof value==='number' && Number.isFinite(value)?value:undefined;
export const numberLabel=(value:unknown,unit='')=>typeof value==='number' && Number.isFinite(value)?
  value.toLocaleString('en-US',{maximumFractionDigits:3})+unit:'—';
export const rate=(r:Record<string,unknown>)=>{
  const total=numeric(r.eligibleCompleted),bad=numeric(r.failed);
  return total && bad!==undefined?bad/total:undefined;
};
export const percent=(value:unknown)=>typeof value==='number' && Number.isFinite(value)?(100*value).toFixed(2)+'%':'—';
export const p95=(latency:unknown)=>object(latency).availability==='available'?numeric(object(object(latency).value).p95):undefined;
/** The reading surface only needs a method and a path. A captured URL can
 * contain a long query, authority, temporary credentials or a fragment. */
export function requestLabel(value:unknown){
  const request=object(value), url=typeof request.url==='string'?request.url:object(request.url).text;
  const target=typeof url==='string'?url.split(/[?#]/,1)[0]?.replace(/^(?:[a-z]+:)?\/\/[^/\s]*/i,''):undefined;
  return [request.method,target].filter(x=>typeof x==='string').join(' ');
}
export const titleOf=(fact:AiEvidence,t:(k:string)=>string)=>{
  const v=object(fact.value);
  if(fact.kind==='stress-scenario')return String(v.name || aiFactTitle(fact,t));
  if(fact.kind==='stress-endpoint'){
    const route=object(v.contract);
    return [v.endpoint===null?t('ai.reportMetrics.other'):t('ai.reportMetrics.endpoint')+' #'+v.endpoint,
      v.label,route.method,route.path].filter(Boolean).join(' · ');
  }
  if(fact.kind==='case-outcome' || fact.kind==='debug-outcome'){
    const title=[v.apiName,v.caseId==='__debug_request__'?undefined:v.caseName].filter(Boolean).join(' / ')||aiFactTitle(fact,t);
    const path=reportControlPath(v.invocationPath,t);
    if(!path.length)return title;
    // Use the original archive row, never the display index after trimming.
    // User-provided node and branch identifiers need not be displayed.
    const index=/^cases\[(\d+)\]/.exec(fact.location)?.[1];
    return [title,path.join(' / '),index===undefined?'':t('wf.control.rawRows')+' #'+(Number(index)+1)].filter(Boolean).join(' · ');
  }
  if(fact.kind==='trace-event' && typeof v.nodeId==='string' && v.nodeId.length<=28)return aiFactTitle(fact,t)+' · '+v.nodeId;
  return aiFactTitle(fact,t);
};
export function reportKind(result:ReportResult) {
  const kinds=new Set(result.evidence.map(e=>e.kind));
  if(kinds.has('comparison') && result.source.comparison)return 'compare';
  if([...kinds].some(k=>k.startsWith('stress-')))return 'stress';
  if([...kinds].some(k=>k.startsWith('debug-'))||result.evidence.some(e=>e.location.startsWith('exchanges[')))return 'debug';
  if(kinds.has('suite'))return 'suite';
  if(kinds.has('workflow') || kinds.has('workflow-units') || kinds.has('trace-event') || result.evidence.some(e=> e.kind==='case-outcome' && object(e.value).nodeVisitId))return 'workflow';
  return 'run';
}
export const measuredRows=(result:ReportResult)=>result.evidence.filter(e=>e.state==='collected' && e.value!=null);
export function readings(result:ReportResult){
  const all=measuredRows(result);
  const at=(kind:string)=>all.find(f=>f.kind===kind);
  const value=(kind:string)=>object(at(kind)?.value);
  const outcomes=all.filter(e=>e.kind==='case-outcome'||e.kind==='debug-outcome');
  const debugCases=outcomes.some(e=>{
    const id=object(e.value).caseId;
    return e.kind==='debug-outcome' && typeof id==='string' && !!id && id!=='__debug_request__';
  });
  const traces=all.filter(e=>e.kind==='trace-event');
  const failed=outcomes.filter(e=>{const v=object(e.value);return v.passed===false && !v.skipped && !v.visitRecovered;});
  // A transport failure followed by a completed retry is an earlier attempt.
  // Keep the row visible, but lead with the final observed failure of that
  // same visit only. A loop or parallel branch may reuse the node ID.
  const first=object(failed[0]?.value);
  const terminal=first.nodeVisitId && first.invocationId && first.nodeId
    ? failed.reduce((selected,candidate)=>{
      const row=object(candidate.value);
      return row.nodeVisitId===first.nodeVisitId && row.invocationId===first.invocationId &&
        row.nodeId===first.nodeId && row.caseId===first.caseId &&
        (numeric(row.attempt)??0)>(numeric(object(selected.value).attempt)??0) ? candidate : selected;
    },failed[0]!) : failed[0];
  const primary=terminal??at('debug-failure')??traces.find(e=>object(e.value).type==='node-failure'&&!object(e.value).visitRecovered)
    ??at('stress-verdict')??at('debug-exchange')??at('logical-summary')??all.find(e=>!['body','body-text'].includes(e.kind));
  return { all,at,value,outcomes,traces,failed,terminal,primary,debugCases,
    scenarios:all.filter(e=>e.kind==='stress-scenario'),endpoints:all.filter(e=>e.kind==='stress-endpoint'),
    exchanges:all.filter(e=>e.kind==='debug-exchange'),requests:value('stress-requests'),summary:value('logical-summary'),
    status:(fact:AiEvidence)=>all.find(e=>e.location===fact.location+(fact.kind==='debug-exchange'?'':'.evidence')+'.response.status')?.value,
    request:(fact:AiEvidence)=>object(all.find(e=>e.location===fact.location+(fact.kind==='debug-exchange'?'':'.evidence')+'.request')?.value),
  };
}
type Translate=(key:string)=>string;
/** The prose never supplies a measured value. Check unambiguous claims against
 * the cited dimension only. A partial or ambiguous match stays unverified. */
export function interpretationWarning(result:ReportResult,t:Translate):string {
  const scope=result.evidence.filter(f=>f.state==='collected');
  const cited=new Set(result.analysis.observedFacts.map(f=>f.id));
  const rows=scope.filter(f=>cited.has(f.id));
  const message=result.analysis.conclusion.replace(/(\d),(?=\d{3}\b)/g,'$1');
  if(!rows.length) return t('ai.reportMetrics.scopeUnknown');
  const mismatch=t('ai.reportMetrics.scopeMismatch');
  // Never treat the presence of a real ID as proof of the narrative.
  const named=scope.filter(f=>['stress-endpoint','stress-scenario'].includes(f.kind)
    && [object(f.value).name,object(f.value).label].some(s=>typeof s==='string' && s.length>1 && message.toLowerCase().includes(s.toLowerCase())));
  if(named.length && !named.some(f=>cited.has(f.id)))return mismatch;
  const status=/\bHTTP\s*([1-5]\d{2})\b/i.exec(message);
  const codes=rows.flatMap(f=>[numeric(f.kind==='response-status'?f.value:object(object(f.value).statusAssertion).actual)]
    .filter((n):n is number=>n!==undefined));
  if(status && codes.length && !codes.includes(Number(status[1])))return mismatch;
  const groups=named.length?named.filter(f=>cited.has(f.id)):rows.filter(f=>['stress-endpoint','stress-scenario','stress-metrics','comparison'].includes(f.kind));
  for(const fact of groups.length===1?groups:[]){
    const row=object(fact.value);
    const comparison=object((fact.kind==='comparison'?row:object(row.comparison)).metrics);
    const key=fact.kind==='stress-scenario'?'iterationP95Ms':'p95Ms';
    const p=object(comparison[key]);
    const value=p95(row.latency??row.iterationLatency)??numeric(p.candidate);
    const claim=/\bp95\s*(?:为|是|达到|[:=]|is|was)?\s*(\d+(?:\.\d+)?)\s*(ms|毫秒|秒|s\b|%)/i.exec(message);
    if(claim && value!==undefined){
      const actual=Number(claim[1])*(/^(s|秒)$/i.test(claim[2]!)?1000:1);
      if(claim[2]==='%' || Math.abs(actual-value)>0.5)return mismatch;
    }
    const direction=/\bp95[^\n,，。;；]{0,16}?(增加|升高|上升|下降|减少|降低|increased|decreased|rose|fell)/i.exec(message);
    if(direction && numeric(p.absolute)!==undefined) {
      const up=/^(增加|升高|上升|increased|rose)$/i.test(direction[1]!);
      if(up?Number(p.absolute)<=0:Number(p.absolute)>=0)return mismatch;
      const amount=/^\s*(?:by\s*)?([\d.]+)\s*(ms|毫秒|%|s\b|秒)/i.exec(message.slice(direction.index+direction[0].length));
      if(amount){
        const expected=amount[2]==='%'?(numeric(p.relative)??NaN)*100:Number(p.absolute);
        const change=Number(amount[1])*(/^(秒|s)$/i.test(amount[2]!)?1000:1);
        if(!Number.isFinite(expected)||Math.abs(change-Math.abs(expected))>0.05)return mismatch;
      }
    }
    const requests=object(row.requests??object(row.observation).requests);
    const count=/(\d+)\s*(?:次请求失败|个失败请求|failed requests|request failures)/i.exec(message);
    if(count && numeric(requests.failed)!==undefined && Number(count[1])!==requests.failed)return mismatch;
    const observed=rate(requests)??numeric(object(comparison.errorRate).candidate);
    const errorRate=/(?:请求失败率|失败率|错误率|failure rate|error rate)\s*(?:为|是|[:=]|is|was)?\s*(\d+(?:\.\d+)?)\s*(%|ms|毫秒)/i.exec(message);
    if(errorRate && observed!==undefined && (errorRate[2]!=='%' || Math.abs(Number(errorRate[1])-observed*100)>0.005))return mismatch;
    if(errorRate && observed===undefined || claim && value===undefined)return t('ai.reportMetrics.scopeUnknown');
  }
  if(groups.length!==1 && /(?:\bp95|失败率|错误率|failed requests|failure rate|error rate)[^。\n]{0,21}[\d.]+\s*(?:ms|%|毫秒|秒)/i.test(message))return t('ai.reportMetrics.scopeUnknown');
  return '';
}
export function analysisLimits(result:ReportResult,t:Translate){
  const warnings:string[]=[];
  const warning=interpretationWarning(result,t);
  if(warning)warnings.push(warning);
  if(result.evidenceSelection?.omitted){
    warnings.push(t('ai.evidence')+' · '+result.evidenceSelection.selected+' / '+result.evidenceSelection.total+' · '+t('ai.outboundReasons.notSelected')+' '+result.evidenceSelection.omitted);
  }
  return [...new Set([...warnings,...reportLimitations(result.analysis.limitations,result.evidence,t)])];
}
export function appendReportExport(lines:string[],result:ReportResult,t:Translate,location?:'local'|'agent'){
  const safeFacts=aiProgramFacts(result.evidence,result.analysis.observedFacts);
  const scope=result.evidenceSelection;
  if(location)lines.push(t('ai.reportMetrics.location')+' · '+t('onlineExecution.'+location));
  if(scope)lines.push(t('ai.evidence')+' · '+scope.selected+' / '+scope.total);
  lines.push('',t('ai.conclusion'),t('ai.reportMetrics.scopeNote'));
  const issue=interpretationWarning(result,t);
  if(issue)lines.push(issue);
  lines.push(result.analysis.conclusion,'',t('ai.observedFacts'));
  for(const fact of safeFacts){
    lines.push('',titleOf(fact,t)+' · '+fact.id, ...aiFactRows(fact,t).map(row=>row.label+': '+row.value));
  }
  lines.push(t('ai.modelReferences')+': '+(result.analysis.observedFacts.map(fact=>fact.id).join(', ')||t('ai.none')),
    '',t('ai.possibleCauses'),...result.analysis.possibleCauses.map(cause=>cause.text+' ('+t('ai.possibleOnly')+' · '+cause.evidenceIds.join(', ')+')'),
    '',t('ai.checks'),...result.analysis.checks.map(check=>check.text+' ('+check.evidenceIds.join(', ')+')'),
    '',t('ai.limitations'),...analysisLimits(result,t),t('ai.bodyOmitted'));
}
