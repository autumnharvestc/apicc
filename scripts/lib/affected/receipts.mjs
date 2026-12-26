import {createRequire} from 'node:module';
import {trees,exact,epochs,live,change,canBorrow,lineage} from './lineage.mjs';
import {decide,product,restore} from './proof-plan.mjs';
import {tools} from './tools.mjs';
import {readdirSync,realpathSync,existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {hash,snapshot,needsBinding} from './git.mjs';
import {caseComplete} from './cases.mjs';
import {digest,ancestor,candidate} from './candidate.mjs';
import {checkDeliveryBaseline,checkpoint,retestHeads,sharedRetests} from './baseline.mjs';
import {repairToken,repairSet} from './retests.mjs';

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
const importPath=(home,id)=>join(home,'proofs','v1',id,'import.json');
function sealed(home,id) {
  if (!validId(id)) return;
  try {
    const file=existsSync(reportPath(home,id))?reportPath(home,id):importPath(home,id), proof=proofPath(home,id);
    if (!exact(file) || !exact(proof)) return;
    const value=load(file), mark=load(proof);
    if (mark?.version===1 && mark.id===id && [2,3].includes(value?.schemaVersion) &&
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
function resolveProof(home,id,verifyProducts,seen,cache,db,replaced=new Map()) {
  if(cache.has(id)) return cache.get(id);
  if(seen.has(id)||seen.size>128) return;
  const path=new Set(seen).add(id);
  const report=sealed(home,id);
  if(!report) return;
  if(db && !seen.size && complete(report) && report.results.some(r=>!live(db,id,r)))return;
  if(report.reused && !report.allAffected && complete(report)) {
    const newer=new Map(replaced);
    for(const r of report.results) {
      if(r.epoch && !newer.has(r.epoch.key) && r.input && db && live(db,id,r))newer.set(r.epoch.key,r.input);
    }
    const prior=resolveProof(home,report.reused,verifyProducts,path,cache,db,newer);
    if(!prior || prior.quick || !complete(prior) || prior.candidate.worktree!==report.candidate.worktree ||
        (db && !prior.results.every(r=>live(db,prior.id,r)||
          r.input && newer.get(r.epoch?.key)===r.input))) return;
  }
  if(verifyProducts && !report.results.every(item=>filesPresent(home,id,item))) return;
  for(const link of report.reusedChecks) {
    const source=link.run!==id && resolveProof(home,link.run,false,path,cache,db);
    if(!source || !sourceRow(source,link.sourceIndex) ||
       !validLink(home,link,source.results,verifyProducts) ||
       (db&&!live(db,link.run,source.results.find(r=>r.index===link.sourceIndex)))) return;
  }
  cache.set(id,report);
  return report;
}
export function readReport(home,id,verifyProducts=true,historical=false) {
  try {return resolveProof(home,id,verifyProducts,new Set(),new Map(),historical?null:epochs(home));}
  catch {return undefined;}
}

export function permittedRows(target,source) {
  if(target.id===source.id) return source.results;
  return source.results.filter(r=>target.reusedChecks.some(s=>s.run===source.id&&s.sourceIndex===r.index));
}
// Only explicit ids can select another tree. No scanning of source histories.
export function externalRuns(current,ids,stores) {
  if(!ids?.length) return [];
  const roots=trees(current.root,current.repository);
  const sources=new Map();
  for(const id of ids) {
    const matches=roots.filter(home=>existsSync(reportPath(home,id)));
    if(matches.length!==1) throw Error('来源未登记或存在重复 '+id);
    const home=matches[0];
    const full=readReport(home,id,false);
    if(needsBinding(full) || !complete(full) || full.quick || full.candidate.repository!==current.repository ||
       full.candidate.worktree!==hash(resolve(home,'../..')) || digest(full.after)!==digest(full.candidate))
      throw Error('来源不完整或无法证明归属 '+id);
    // Keep foreign ancestry strictly complete. A locally salvaged success
    // cannot be laundered through a later delivery or a detached worktree.
    const visited=new Set();
    function checkParent(r) {
      if(!r || !complete(r)||r.schemaVersion!==3||r.quick||needsBinding(r)||
          (r.branch!==current.branch&&r.branch!=='HEAD'&&current.branch!=='HEAD'))
        throw Error('跨树来源含不同分支或不完整证明 '+id);
      if(visited.has(r.id))return;
      visited.add(r.id);
      for(const parent of [...r.sources,...r.reused?[r.reused]:[]])
        checkParent(readReport(home,parent,false,true));
    }
    checkParent(full);
    for(const src of [full,...full.sources.map(run=>readReport(home,run,false,true))]) {
      if(!src?.isolated||!complete(src)||src.quick||needsBinding(src)||src.candidate.repository!==current.repository)continue;
      if(sources.has(src.id) && digest(sources.get(src.id).source)!==digest(src)) throw Error('来源冲突 '+src.id);
      stores.set(src.id,home);
      sources.set(src.id,{source:src,rows:[...(sources.get(src.id)?.rows??[]),...permittedRows(full,src)]});
    }
  }
  return [...sources.values()];
}
// Keep original receipts and only the artifacts actually consumed. A borrowed
// receipt is not a local "run" and never becomes a source by discovery.
export function retain(home,from,link) {
  if(!from || from===home) return;
  const seen=new Set();
  function collect(id) {
    if(seen.has(id))return;
    seen.add(id);
    const r=readReport(from,id,false,true);
    if(!r||!complete(r)) throw Error('来源已改变 '+id);
    if(r.reused)collect(r.reused);
    for(const parent of r.sources) collect(parent);
    const prior=sealed(home,id);
    if(prior && digest(prior)!==digest(r)) throw Error('来源副本冲突');
    if(!prior) {
      if(existsSync(reportPath(home,id)))throw Error('本机运行号冲突');
      save(importPath(home,id),r);
      seal(home,r);
    }
  }
  collect(link.run);
  if(!link.product) return;
  const dest=artifactDir(home,link.run,link.sourceIndex);
  if(!existsSync(dest)) restore(artifactDir(from,link.run,link.sourceIndex),dest,link.product);
  if(digest(product(dest,link.product.kind))!==digest(link.product)) throw Error('本地制品副本失效');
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
  if(report.schemaVersion===3 && report.scopeKey!==scopeKey(report))
    errors.push('原始必验清单或命令成员已改变');
  for(const link of reusedChecks)if(report.forcedChecks?.includes(link.index))
    errors.push('先验命令必须实际执行 '+(link.index+1));
  for (const result of [...results,...reusedChecks]) {
    const step=checks[result.index];
    if (!step || commandId(step)!==result.commandId || seen.has(result.index) ||
        (!result.run && (!success(result) || commandId(result)!==result.commandId))) {
      errors.push('命令身份重复、结果不符或失败 '+(result.index+1));
      continue;
    }
    seen.add(result.index);
    if(!result.run&&report.caseProof===1) {
      const expected=members(step);
      if(!Array.isArray(result.counts)||result.counts.length!==expected.length||
          expected.some(file=>result.counts.filter(c=>c.file===file&&caseComplete(c)).length!==1))
        errors.push('用例计数不完整或非条件跳过 '+(result.index+1));
    }
    for (const file of members(step)) {
      if (paths.has(file)||!Object.hasOwn(report.tests,file)) errors.push('重复或计划外测试 '+file);
      paths.add(file);
    }
  }
  for (const [i] of checks.entries()) if (!seen.has(i)) errors.push('未证命令 '+(i+1));
  for (const f of Object.keys(report.tests)) if (!paths.has(f)) errors.push('未证测试 '+f);
  return errors;
}
export function scopeKey(report) {
  return digest([report.base,report.scope,report.deliveryBaseline,report.extra,report.requiredRetests,
    Object.keys(report.tests).sort(),report.checks.map(step=>[commandId(step),members(step)])]);
}
export function complete(report) {
  return [2,3].includes(report?.schemaVersion) && report.checks?.length>0 &&
    ((report.status==='passed' && report.passed===true && !report.reusedChecks.length) ||
    (report.status==='covered' && report.coverageComplete===true && report.passed===false && report.reusedChecks.length>0)) &&
    !report.blocked.length && !report.gaps.length && !Object.keys(report.pending).length && !reconcile(report).length;
}
export function ordinaryFailure(row) {
  if(row.code!==1||row.error||row.signal||row.problems.length)return false;
  const files=members(row);
  return files.length>0 && row.counts.length===files.length && files.every(file=>{
    const hits=row.counts.filter(c=>c.file===file);
    return hits.length===1&&!hits[0].cancelled&&hits[0].passed+hits[0].failed>0;
  })&&row.counts.some(c=>c.failed>0);
}
// An independent result is never a checkpoint. Only a finalized ordinary
// test failure with a stable snapshot may leave individual commands behind.
export function sourceRow(report,index) {
  if(!report || report.quick || report.abort || report.blocked.length || report.gaps.length) return false;
  if(report.schemaVersion===2)return report.isolated && complete(report);
  if(complete(report))return report.isolated || report.isolatedIndexes?.includes(index);
  if(report.status!=='failed'||report.commandProofVersion!==1||!report.independent?.includes(index)||
      !report.isolatedIndexes.includes(index)||digest(report.after)!==digest(report.candidate)) return false;
  const row=report.results.find(x=>x.index===index);
  return success(row)&&row.portable&&row.input&&row.commandId===commandId(report.checks[index])&&
    row.commandId===commandId(row)&&row.counts.length===row.members&&
    row.counts.every(c=>c.passed>0&&!c.skipped&&!c.todo&&!c.failed&&!c.cancelled);
}
// Look through an already checked reference, always recording the original execution.
// No partial proof, guessed input or fallback to an older success after a failure.
export function originalRuns(home,prior) {
  // A selective revocation makes the old delivery unusable as a whole.
  // Read its sealed inventory, then require a live epoch per original row.
  const previous=prior && readReport(home,prior.id,false,true);
  if(!previous || previous.quick || previous.schemaVersion!==3 || (!complete(previous)&&!previous.independent)) return [];
  return [previous,...previous.sources.map(id=>readReport(home,id,false,true))].filter(Boolean)
    .map(source=>({source,rows:permittedRows(previous,source).filter(r=>sourceRow(source,r.index))}))
    .filter(item=>item.rows.length);
}
// A matching input with inconsistent independently sealed facts is not
// resolved by ordering. A third vote cannot undo an earlier conflict.
export function unambiguous(records,conflicts=new Set()) {
  const seen=new Map();
  for(const row of records) {
    const key=row.input;
    const facts=digest([row.product?.kind,row.product?.hash,row.counts.map(c=>
      [c.file,c.node,c.tests,c.passed,c.failed,c.cancelled,c.skipped,c.todo])]);
    if(seen.has(key) && seen.get(key).facts!==facts)conflicts.add(key);
    if(!seen.has(key))seen.set(key,{facts,row});
  }
  return [...seen.values()].filter(({row})=>!conflicts.has(row.input)).map(({row})=>row);
}
export function candidatesFor(current,frozen,report,sources) {
  if (report.policy==='off' || !report.allAffected || report.quick || report.fresh || report.blocked.length ||
      report.gaps.length || frozen.mandatory) return [];
  const records=[], conflicts=new Set();
  const rank=({source:{candidate:a}})=>a?.worktree!==frozen.identity.worktree?2:
    a.inventory===frozen.identity.inventory?0:1;
  for(const {source,rows:allowed} of [...sources].sort((a,b)=>rank(a)-rank(b))) {
    const a=source.candidate,b=frozen.identity;
    if(source.quick || source.schemaVersion!==3 || !a || a.repository!==b.repository ||
       !a.host || a.host!==b.host || !source.proofPlan || source.reviewDigest!==report.reviewDigest) continue;
    const foreign=a.worktree!==b.worktree;
    if(foreign&&(report.policy!=='normal'||!complete(source)||!source.isolated))continue;
    if(report.policy==='candidate' && !complete(source))continue;
    if(report.policy==='candidate' && (source.planKey!==report.planKey||a.inventory!==b.inventory||
        source.reusedChecks.length||source.results.length!==report.checks.length))continue;
    const dev=!foreign && source.scope==='development' && report.scope==='delivery' &&
      !!report.deliveryBaseline && !!source.deliveryBaseline && digest(source.deliveryBaseline)===digest(report.deliveryBaseline) &&
      ancestor(current.root,b.base,a.base) && ancestor(current.root,a.base,a.head);
    if(foreign ? needsBinding(source) || digest(source.after)!==digest(a) :
       ((!dev&&(a.base!==b.base || a.commit!==b.commit)) || a.branch!==b.branch ||
       !ancestor(current.root,a.head,b.head) || (a.head!==b.head && !frozen.clean)))continue;
    const from=frozen.stores?.get(source.id)??frozen.store;
    let db;
    try {db=epochs(from);}
    catch(e) {
      // The ledger may have been removed since the local copy was sealed.
      // No epoch can then be proven live. A corrupt ledger is still fatal.
      if(e.code==='ENOENT')continue;
      throw e;
    }
    for(const r of allowed) {
      if(!sourceRow(source,r.index)||!success(r)||!r.input||!r.portable) continue;
      if(!live(db,source.id,r)||!filesPresent(from,source.id,r)) continue;
      const i=report.checks.findIndex(step=>commandId(step)===r.commandId);
      if(i<0 || report.forcedChecks?.includes(i) || !frozen.isolatedIndexes.includes(i) || !canBorrow(db,report,i)) continue;
      records.push({...r,run:source.id,origin:a.worktree,inventory:a.inventory,planKey:source.planKey});
    }
  }
  const rows=unambiguous(records,conflicts);
  report.proofConflicts=[...conflicts];
  if(report.policy==='candidate' && (rows.length!==report.checks.length || new Set(rows.map(r=>r.run)).size!==1))return [];
  return rows;
}
export function lookup(row,step,observed,available,report) {
  const command=commandId(step);
  const same=report.forcedChecks?.includes(row.index)?[]:available.filter(r=>r.commandId===command);
  const {state,key,reason,match}=decide(row,observed,same);
  const eligible=!!key && same.some(r=>r.input===key);
  const decision={index:row.index,commandId:command,state,input:key,reason,eligible,previous:same.length>0};
  if(match) Object.assign(decision,{run:match.run,origin:match.origin,planKey:match.planKey,inventory:match.inventory,epoch:match.epoch,sourceIndex:match.index,endedAt:match.endedAt,product:match.product});
  else {
    const forced=report.forcedChecks?.includes(row.index);
    decision.reasons=[...report.fresh?['强制刷新']:[],...forced?[report.ciFailures.length?'CI 失败需要复验':'本地失败需要复验']:[],
      ...report.isolatedIndexes?.includes(row.index)?[]:report.limitations,reason];
    decision.reason=decision.reasons[0];
  }
  return decision;
}

export function evidenceEpoch(home,head,base,deliveryBaseline) {
  const heads=deliveryBaseline?retestHeads(home,head,base,deliveryBaseline):[head,base];
  const records=['history.json','feedback.json',...heads.flatMap(h=>['ci-events-'+h+'.json','ci-retest-'+h+'.json'])]
    .map(f=>load(join(home,f)));
  return digest([...records,...sharedRetests(home,heads,deliveryBaseline)]);
}

// Explicitly called by the person doing a delivery. Never pushes or changes refs.
export function delivery(root,id,{remote,branch,expected,after=false,round,policy}) {
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,stdio:'pipe'}).trim();
  const home=join(root,'local/affected'), r=readReport(home,id);
  if(r?.schemaVersion!==3 || needsBinding(r) ||
     !r.coverageComplete || !complete(r)||!permittedReceipt(r,reusePolicy(policy))) throw Error('没有干净候选的完整增量证据');
  if(!/^[a-zA-Z0-9][\w.-]*$/.test(remote) || !git('remote').split(/\r?\n/).includes(remote) ||
      !branch || branch!==r.branch || branch==='HEAD') throw Error('目标远端或分支不匹配');
  if(expected!==null && !/^[0-9a-f]{40}$/.test(expected)) throw Error('需明确原远端提交或新分支');
  checkDeliveryBaseline(root,r,remote);
  const pending=()=>r.repairToken!==repairToken(home,r)||repairSet(home,r).required.length>0;
  if(pending())throw Error('本地复验状态已经变化');
  const ref='refs/heads/'+branch;
  const actual=git('ls-remote','--refs',remote,ref).split(/\s+/)[0]||null;
  const now=snapshot(root,r.candidate.ref,tools(root));
  const path=checkpoint(home,r);
  const baseline=load(path);
  if(now.hidden.length || now.head!==r.head || now.branch!==branch || now.commit!==r.candidate.commit ||
     git('status','--porcelain') || digest(candidate(now,r.checks).identity)!==digest(r.candidate) ||
     evidenceEpoch(home,now.head,now.base,r.deliveryBaseline)!==r.evidenceEpoch ||
     baseline?.id!==id || !baseline.passed || digest(baseline)!==r.snapshotKey) throw Error('候选或证据已经改变');
  if(actual!==(after?r.head:expected) || (!after&&actual&&!ancestor(root,actual,r.head))) throw Error('远端分支已变化或尚未送达');
  change(home,db=>{
    checkDeliveryBaseline(root,r,remote);
    if(pending()||!r.results.every(item=>live(db,id,item)) || !r.reusedChecks.every(link=>activeLink(home,link,db)) ||
       digest(load(path))!==r.snapshotKey ||
       evidenceEpoch(home,now.head,now.base,r.deliveryBaseline)!==r.evidenceEpoch || !readReport(home,id))
      throw Error('交付复核期间来源已改变');
  },true);
  if(after && validId(round) && !['0','off','false'].includes(process.env.APICC_METRICS?.toLowerCase())) {
    // A malformed optional module or an unwritable statistics store must
    // not change the verified delivery result or its stdout.
    try {
      const {emitOnce}=createRequire(import.meta.url)('./metrics-store.mjs');
      emitOnce(dirname(lineage(home)),{project:r.candidate.repository,round},r);
    } catch { /* Optional and never retried by the verifier. */ }
  }
  return {status:after?'delivered':'ready',head:r.head,remote,branch,ci:'unknown',id};
}

export function activeLink(home,link,db) {
  const source=sealed(home,link.run);
  const result=source?.results.find(r=>r.index===link.sourceIndex);
  return live(db,link.run,result) && validLink(home,link,source.results);
}

// Explicit administrative operation only. Preserve diagnostics and stage
// detached proof folders next to the originals, never delete user files.
export function retire(home,ids,confirmed=false) {
  if(!ids.length || ids.some(id=>!validId(id)) || new Set(ids).size!==ids.length ||
     resolve(home,'../../local/affected')!==home || realpathSync.native(home)!==home) throw Error('无效的凭证回收目标');
  const select=()=>{
    const keep=new Set();
    for(const file of readdirSync(home).filter(f=>f==='latest.json'||/^[a-f0-9]{64}\.json$/.test(f))) {
      const r=load(join(home,file));
      keep.add(r.id);
      if(r.source)keep.add(r.source);
    }
    for(const name of readdirSync(join(home,'runs')).filter(f=>validId(f.slice(0,-5))&&f.endsWith('.json'))) {
      const r=load(join(home,'runs',name));
      if(!r.status||r.status==='planned') throw Error('存在未结束的运行，请先核实');
      if(r.reused)keep.add(r.reused);
      for(const id of r.sources??[])keep.add(id);
    }
    return ids.filter(id=>!keep.has(id)&&sealed(home,id));
  };
  if(!confirmed)return select();
  return change(home,db=>{
    const list=select();
    if(list.length!==ids.length||Object.values(db.rows).some(row=>row.state==='checking'||ids.includes(row.id)&&row.state==='verified'))
      throw Error('运行中或关联凭证不能回收');
    for(const id of list) {
      const from=dirname(proofPath(home,id));
      if(realpathSync.native(from)!==from) throw Error('回收路径越界');
      renameSync(from,from+'.retired-'+randomUUID());
    }
    return list;
  },true);
}
// The process setting is a ceiling. A command can tighten it but cannot
// silently undo an incident response already in effect.
export function reusePolicy(value,environment=process.env.APICC_AFFECTED_REUSE??'normal') {
  const levels=['normal','local','candidate','off'];
  const requested=value??environment;
  if(!levels.includes(environment)||!levels.includes(requested)||levels.indexOf(requested)<levels.indexOf(environment))
    throw Error('无效或放宽了当前复用策略');
  return requested;
}
export function permittedReceipt(r,policy) {
  if(!r)return false;
  if(policy==='normal')return true;
  if(r.borrowed)return false;
  if(!r.reusedChecks.length)return true;
  if(policy==='off'||r.reusedChecks.some(link=>link.origin!==r.candidate.worktree))return false;
  return policy==='local'||(r.sources.length===1 && !r.results.length &&
    r.reusedChecks.every(link=>link.inventory===r.candidate.inventory&&link.planKey===r.planKey));
}
