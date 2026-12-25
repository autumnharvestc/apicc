import {decide,product} from './proof-plan.mjs';
import {tools} from './tools.mjs';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, lstatSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {hash,snapshot} from './git.mjs';
import {digest,ancestor,candidate} from './candidate.mjs';

export const validId = id => typeof id==='string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id);
export const load = f=>existsSync(f)?JSON.parse(readFileSync(f,'utf8')):undefined;
export function save(file,value) {
  mkdirSync(dirname(file),{recursive:true});
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(value,null,2),{flag:'wx',flush:true});
  renameSync(tmp,file);
}
const proofPath=(home,id)=>join(home,'proofs','v1',id,'complete.json');
export const reportPath=(home,id)=>join(home,'runs',id+'.json');
export function seal(home,report) {
  const file=proofPath(home,report.id);
  if (existsSync(file)) throw Error('凭证已存在');
  save(file,{id:report.id,version:1,sha256:digest(report)});
}
function sealed(home,id) {
  if (!validId(id)) return;
  try {
    const file=reportPath(home,id), proof=proofPath(home,id);
    if (!lstatSync(file).isFile() || !lstatSync(proof).isFile()) return;
    const value=load(file), mark=load(proof);
    if (mark?.version===1 && mark.id===id && value?.schemaVersion===2 &&
        value.id===id && digest(value)===mark.sha256) return value;
  } catch { /* An absent or damaged receipt can never supply evidence. */ }
}

export function artifactDir(home,id,index) {
  if (!validId(id) || !Number.isSafeInteger(index) || index<0) throw Error('无效制品标识');
  return join(home,'proofs','v1',id,'outputs',String(index));
}

function filesPresent(home,id,result) {
  if (!result.product) return true;
  try {return digest(product(artifactDir(home,id,result.index),result.product.kind))===digest(result.product);}
  catch {return false;}
}
export function validLink(home,link,results,checkBytes=true) {
  return results.some(r=>r.index===link.sourceIndex && r.commandId===link.commandId && r.endedAt===link.endedAt &&
    r.input===link.input && r.portable && digest(r.product??null)===digest(link.product??null) &&
    (!checkBytes||filesPresent(home,link.run,r)));
}
// A missing output defeats the producer, not the original observation of a
// consumer. That observation is usable only after an identical rebuild.
function resolveProof(home,id,verifyProducts,seen,cache) {
  if(cache.has(id)) return cache.get(id);
  if(seen.has(id)||seen.size>128) return;
  const path=new Set(seen).add(id);
  const report=sealed(home,id);
  if(!report) return;
  if(verifyProducts && !report.results.every(item=>filesPresent(home,id,item))) return;
  for(const link of report.reusedChecks) {
    const source=link.run!==id && resolveProof(home,link.run,false,path,cache);
    if(!source || !source.isolated || source.quick || !complete(source) ||
       !validLink(home,link,source.results,verifyProducts)) return;
  }
  cache.set(id,report);
  return report;
}
export const readReport=(home,id,verifyProducts=true)=>resolveProof(home,id,verifyProducts,new Set(),new Map());

export function members(step) {
  if (step.args[0]==='--test') return step.args.slice(1);
  if (step.args[0]==='scripts/lib/affected/vitest.mjs') return step.args.slice(2);
  const filter=step.args.find(a=>a.startsWith('-Dtest='));
  return filter ? filter.slice(7).split(',').map(s=>'server/src/test/java/'+s.replaceAll('.','/')+'.java') : [];
}
export const commandId = step=>digest([step.tool,step.args,step.env]);
export const success = result=>result?.code===0 && !result.signal && !result.error &&
  Array.isArray(result.problems) && !result.problems.length;
export function reconcile(report) {
  const {checks,results,reusedChecks}=report;
  const errors=[], seen=new Set(), paths=new Set();
  for (const result of [...results,...reusedChecks]) {
    const step=checks[result.index];
    if (!step || commandId(step)!==result.commandId || seen.has(result.index) ||
        (!result.run && (!success(result) || commandId(result)!==result.commandId))) {
      errors.push('命令身份重复、结果不符或失败 '+(result.index+1));
      continue;
    }
    seen.add(result.index);
    for (const file of members(step)) {
      if (paths.has(file)||!Object.hasOwn(report.tests,file)) errors.push('重复或计划外测试 '+file);
      paths.add(file);
    }
  }
  for (const [i] of checks.entries()) if (!seen.has(i)) errors.push('未证命令 '+(i+1));
  for (const f of Object.keys(report.tests)) if (!paths.has(f)) errors.push('未证测试 '+f);
  return errors;
}
export function complete(report) {
  return report?.schemaVersion===2 && report.checks?.length>0 &&
    ((report.status==='passed' && report.passed===true && !report.reusedChecks.length) ||
    (report.status==='covered' && report.coverageComplete===true && report.passed===false && report.reusedChecks.length>0)) &&
    !report.blocked.length && !report.gaps.length && !Object.keys(report.pending).length && !reconcile(report).length;
}
// Look through an already checked reference, always recording the original execution.
// No partial proof, guessed input or fallback to an older success after a failure.
export function originalRuns(home,prior) {
  const previous=prior && readReport(home,prior.id,false);
  if(!previous || !complete(previous) || previous.quick) return [];
  return [previous,...previous.sources.map(id=>readReport(home,id,false))].filter(r=>r?.isolated&&complete(r));
}
export function candidatesFor(current,frozen,report,sources) {
  if (!report.allAffected || report.quick || report.fresh || report.blocked.length ||
      report.gaps.length || frozen.restrictions.length || report.ciFailures.length) return [];
  const rows=[];
  const trusted=new Set();
  for(const source of sources) {
    const a=source.candidate,b=frozen.identity;
    if(!source.isolated || source.quick || !complete(source) || !a || a.base!==b.base ||
       a.branch!==b.branch || a.repository!==b.repository || a.commit!==b.commit || a.worktree!==b.worktree ||
       a.runtime!==b.runtime || !ancestor(current.root,a.head,b.head) ||
       (a.head!==b.head && !frozen.clean) || !source.proofPlan || source.reviewDigest!==report.reviewDigest) continue;
    for(const r of source.results) {
      if(!success(r)||!r.input||!r.portable) continue;
      if(!filesPresent(frozen.store,source.id,r)) continue;
      if(!trusted.has(r.input)) rows.push({...r,run:source.id});
      trusted.add(r.input);
    }
  }
  return rows;
}
export function lookup(row,step,observed,available) {
  const command=commandId(step);
  const same=available.filter(r=>r.commandId===command);
  const {state,key,reason,match}=decide(row,observed,same);
  const decision={index:row.index,commandId:command,state,input:key,reason};
  if(match) Object.assign(decision,{run:match.run,sourceIndex:match.index,endedAt:match.endedAt,product:match.product});
  return decision;
}

export function evidenceEpoch(home,head,base) {
  return digest(['history.json','feedback.json',...[head,base].flatMap(h=>['ci-events-'+h+'.json','ci-retest-'+h+'.json'])]
    .map(f=>load(join(home,f))));
}

// Explicitly called by the person doing a delivery. Never pushes or changes refs.
export function delivery(root,id,{remote,branch,expected,after=false}) {
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,stdio:'pipe'}).trim();
  const home=join(root,'local/affected'), r=readReport(home,id);
  if(!r || !r.clean || !r.coverageComplete || !complete(r)) throw Error('没有干净候选的完整增量证据');
  if(!/^[a-zA-Z0-9][\w.-]*$/.test(remote) || !git('remote').split(/\r?\n/).includes(remote) ||
      !branch || branch!==r.branch || branch==='HEAD') throw Error('目标远端或分支不匹配');
  if(expected!==null && !/^[0-9a-f]{40}$/.test(expected)) throw Error('需明确原远端提交或新分支');
  const ref='refs/heads/'+branch;
  const actual=git('ls-remote','--refs',remote,ref).split(/\s+/)[0]||null;
  const now=snapshot(root,r.candidate.ref,tools(root));
  const baseline=load(join(home,hash(branch+now.base)+'.json'));
  if(now.head!==r.head || now.branch!==branch || now.commit!==r.candidate.commit ||
     git('status','--porcelain') || digest(candidate(now,r.checks).identity)!==digest(r.candidate) ||
     evidenceEpoch(home,now.head,now.base)!==r.evidenceEpoch ||
     baseline?.id!==id || !baseline.passed || digest(baseline)!==r.snapshotKey) throw Error('候选或证据已经改变');
  if(actual!==(after?r.head:expected) || (!after&&actual&&!ancestor(root,actual,r.head))) throw Error('远端分支已变化或尚未送达');
  return {status:after?'delivered':'ready',head:r.head,remote,branch,ci:'unknown',id};
}
