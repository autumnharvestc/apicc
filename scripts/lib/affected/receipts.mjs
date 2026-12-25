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

export function readReport(home,id) {
  const report=sealed(home,id);
  if(!report?.reusedChecks?.length) return report;
  for(const link of report.reusedChecks) {
    const source=link.run!==id && sealed(home,link.run);
    if(!source || !source.isolated || source.quick || source.reusedChecks.length || !complete(source) ||
       !source.results.some(result=>result.commandId===link.commandId && result.endedAt===link.endedAt)) return;
  }
  return report;
}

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
export function sameCandidate(current,candidate,original) {
  const a=candidate.identity,b=original?.candidate;
  return b && ['worktree','repository','base','commit','branch','inputs','runtime'].every(k=>a[k]===b[k]) &&
    (a.head===b.head ? a.index===b.index || original.clean : candidate.clean && ancestor(current.root,b.head,a.head));
}
export function reuseWhole(home,current,frozen,report,previous) {
  if (!report.allAffected || report.quick || report.fresh || report.blocked.length ||
      report.gaps.length || frozen.restrictions.length || !previous?.passed) return [];
  const source=readReport(home,previous.source??previous.id);
  if (!source || source.quick || !complete(source) || !source.isolated || source.reusedChecks.length ||
      !sameCandidate(current,frozen,source) || source.planKey!==report.planKey) return [];
  return source.results.map(({index,commandId,endedAt})=>({index,commandId,run:source.id,endedAt}));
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
