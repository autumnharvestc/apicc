import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { snapshot, delta, hash, withoutGit } from './lib/affected/git.mjs';
import {hostRoot} from './lib/affected/host.mjs';
import {checkpoint,retestHeads,sharedRetests,verificationSnapshot,readBaseline} from './lib/affected/baseline.mjs';
import { heavy, acquire, runChild, isTestBatch } from './lib/affected/batches.mjs';
import {dispatch,startupAdmission} from './lib/affected/dispatch.mjs';
import {contained} from './lib/affected/descendants.mjs';
import {offlineCommand,reviewed} from './lib/affected/adapters.mjs';
import {safeCompare} from './lib/affected/shadow.mjs';
import {sourceRow,ordinaryFailure,scopeKey} from './lib/affected/receipts.mjs';
import {repairSet,updateRepairs,forcedChecks,repairChecks,repairToken,repairVerified,relatedFailures} from './lib/affected/retests.mjs';
import { candidate, digest, isolate, ancestor } from './lib/affected/candidate.mjs';
import {begin,change,finishEpochs,revoke} from './lib/affected/lineage.mjs';
import { reusePolicy,permittedReceipt,activeLink,externalRuns,retain,validLink,artifactDir,evidenceEpoch, commandId, load, save, seal, readReport, reportPath, complete, reconcile, originalRuns, candidatesFor, lookup, validId } from './lib/affected/receipts.mjs';
import {proofPlan,product,restore,pinImage,builtImage,checkInputs,needsPrivateRoot} from './lib/affected/proof-plan.mjs';
import { observation, runtimeStep } from './lib/affected/execution.mjs';
import { plan, jobs, documentation } from './lib/affected/plan.mjs';
import { bindCandidate, needsBinding, evidence, feedback, historyKey, indexHistory, loadCiRetests, mergeHistory, saveCiFeedback } from './lib/affected/history.mjs';

import {tools} from './lib/affected/tools.mjs';
import {preflight,containerProbe} from './lib/affected/acceptance.mjs';
import {workerPolicy,resourceMonitor} from './lib/affected/workers.mjs';

const root = resolve(import.meta.dirname, '..');
const home = join(root, 'local/affected');
const { values: options } = parseArgs({options:{
  'stop-on-failure':{type:'boolean'},
  'reuse-policy':{type:'string'},'source-run':{type:'string',multiple:true},supersede:{type:'string'}, 'wait-seconds':{type:'string'},
  base: {type:'string'}, explain: {type:'boolean'}, fresh: {type:'boolean'}, quick: {type:'boolean'},
  'all-affected': {type:'boolean'}, 'review-batch': {type:'boolean'}, 'reviewed-infrastructure': {type:'string'},
  extra: {type:'string', multiple:true}, json: {type:'boolean'},
  feedback: {type:'string'}, 'report-id': {type:'string'}, 'link-source': {type:'string', multiple:true},
}});
const log = options.json ? console.error : console.log;
function run(tool,args,capture=false,env={},cwd=root,lease) {
  const shell = process.platform === 'win32' && ['pnpm', 'mvn'].includes(tool);
  if (shell && args.some(a => !/^[a-z0-9_.,/=:.-]+$/i.test(a))) throw Error('命令参数不安全');
  const start=lease ? spawn : spawnSync;
  if(tool==='pnpm' && !capture) args=['--config.verify-deps-before-run=false',...args];
  const name=shell?'cmd.exe':tool==='node'?process.execPath:tool;
  const argv=shell?['/d','/s','/c',[tool,...args].join(' ')]:args;
  const child=lease?contained(name,argv,true):{tool:name,args:argv};
  const launch=()=>start(child.tool,child.args, {
    cwd, encoding:'utf8', windowsHide:true, detached:!!lease&&process.platform!=='win32', stdio: capture ? 'pipe' : ['ignore', options.json ? 2 : 1, 2],
    env: { ...(cwd===root?process.env:withoutGit), ...env, APICC_AFFECTED_RUN:process.env.APICC_AFFECTED_RUN, APICC_AFFECTED_HEAD:process.env.APICC_AFFECTED_HEAD, NODE_TEST_CONTEXT:undefined, APICC_TEST_NODE: process.execPath, npm_config_verify_deps_before_run:'false' },
  });
  return lease ? runChild(launch,lease,child) : launch();
}
const historyPath = join(home, 'history.json');
const developmentProof=r=>join(home,'development',digest([r.branch,r.deliveryBaseline?.sha])+'.json');
function importEvidence(current, stored) {
  const observed = evidence(options.feedback, current.files);
  if (observed.heads.length > 1) throw Error('请按提交分别导入 CI 证据');
  const id = options['report-id'];
  if (id && !validId(id)) throw Error('无效报告 ID');
  let report = id && load(join(home, 'runs', id + '.json'));
  if (report?.schemaVersion && !readReport(home,id,false,true)) throw Error('缺少完整凭证');
  if (id && !report) throw Error('未找到验证报告');
  if (report && needsBinding(report)) {
    if(!report.candidate?.inventory)throw Error('旧报告缺少完整内容核证，不能绑定到提交');
    const now=current.base===report.base?current:snapshot(root, report.base);
    if (report.candidate && (report.branch!==now.branch || !ancestor(root,report.head,now.head) ||
        candidate(now,[]).identity.inventory!==report.candidate.inventory)) throw Error('工作树与原报告不一致');
    report = bindCandidate(report, now, clean(), observed.heads[0]);
  }
  const info = feedback(observed, report, options['link-source']);
  const empty = !info.coverageFiles && !info.failures.length && !info.typeErrors.length && !info.unresolved.length;
  if (!options.explain && !empty) {
    mkdirSync(home, {recursive:true});
    if(info.failures.length||info.typeErrors.length||info.unresolved.length) {
      const affected=report?.schemaVersion===3 && !info.unresolved.length && !info.typeErrors.length
        ?forcedChecks(report.checks,report.proofPlan,info.failures):null;
      revoke(home,report,info.heads,info.failures,affected);
    }
    save(historyPath, mergeHistory(stored, observed.coverage, info.corrections, info.priorities));
    saveCiFeedback(home, info, load, save);
  }
  if (options.json) console.log(JSON.stringify(info));
  else {
    log('实际执行覆盖', info.coverageFiles, '个测试文件，CI 提交', info.heads.join(', '));
    for (const error of info.typeErrors) log('类型错误', error);
    if (info.reportStatus === 'incomplete') log('对照快速核查记录，仅用于归因，原报告仍为 incomplete');
    for (const file of info.failures) {
      if (!report) log('未对照验证报告', file);
      else if (info.reusedFailures.includes(file)) log('沿用后失败',file,info.origins[file]);
      else if (info.selected.includes(file)) log('已执行仍失败', file);
      else {
        const link = info.priorities[file] ?? info.corrections[file];
        log(info.pending.includes(file) ? '已列入候选但未执行' : '漏选', file,
          link ? '关联 ' + link.sources.join(', ') : '未确认源码关联，修复时复验。核实来源后可用 -LinkSource');
      }
    }
    for (const item of info.unresolved) log('未识别', item);
    if (empty) log('未找到可用测试证据');
  }
  return empty || info.unresolved.length || info.failures.some(f =>
    !report || (!info.selected.includes(f) && !info.corrections[f] && !info.priorities[f])) ? 2 : 0;
}
function clean() {
  const result = run('git', ['status','--porcelain','--untracked-files=normal'], true);
  return result.status === 0 && !result.stdout.trim();
}
const startedAt=Date.now();
const resources=resourceMonitor(root);
function obligations(current) {
  const pin=options['all-affected']?current.deliveryBaseline:undefined;
  const ciHeads=retestHeads(home,current.head,current.base,pin);
  const shared=sharedRetests(home,ciHeads,pin);
  const list=new Set([...loadCiRetests(home,{...current,ciHeads},load),...shared.flatMap(Object.keys)]);
  const events=[...ciHeads.map(h=>load(join(home,'ci-events-'+h+'.json'))),...shared];
  return Object.fromEntries([...list].sort().map(f=>[f,digest(events.flatMap(e=>e?.[f]?[e[f]]:[]))]));
}
function prepare(current,history,environment,id=randomUUID()) {
  const policy=reusePolicy(options['reuse-policy']);
  const allAffected=!!options['all-affected'], fresh=!!options.fresh||policy==='off', quick=!!options.quick;
  const reviewedInfrastructure=options['reviewed-infrastructure'];
  const baseline=checkpoint(home,{...current,allAffected});
  let prior;
  try { prior=load(baseline); } catch { log('历史快照损坏，按原范围检查'); }
  const receipt=prior?.passed && readReport(home,prior.id,!allAffected);
  const probe=receipt && candidate(current,receipt.checks);
  const verified=receipt?.schemaVersion===3 && !receipt.results.some(x=>x.admission&&x.admission.requested!==x.admission.workers) &&
    permittedReceipt(receipt,policy) && !receipt.quick && probe.identity.runtime===receipt.candidate.runtime &&
    !probe.mandatory && complete(receipt) && receipt.snapshotKey===digest(prior) &&
    ancestor(root,prior.head,current.head) && prior.root===root && prior.environment===current.environment &&
    prior.commit===current.commit && prior.history===historyKey(history,[]);
  const prev=verified && !fresh && !allAffected && !options['review-batch'] && policy!=='candidate' ? prior : undefined;
  const changes=delta(current,prev,!!prev);
  const events=obligations(current);
  const delivery=allAffected&&!!current.deliveryBaseline;
  const relevant=delivery||current.changes.some(f=>!documentation(f));
  const ciFailures=relevant ? relatedFailures(Object.keys(events).filter(f=>!verified || prior.ack?.[f]!==events[f])) : [];
  // A later CI failure can revoke the entire receipt. Its sealed snapshot
  // still identifies which event changed, but can never clear a forced check.
  let newCiFailures=[];
  if(!verified && ciFailures.length>1 && prior?.passed && prior.ack &&
      prior.root===root && prior.branch===current.branch && prior.base===current.base) {
    const historical=receipt||readReport(home,prior.id,false,true);
    if(historical?.schemaVersion===3 && historical.snapshotKey===digest(prior) &&
        complete(historical) && ancestor(root,prior.head,current.head)) {
      const changed=relatedFailures(Object.keys(events).filter(f=>prior.ack[f]!==events[f]));
      if(changed.length<ciFailures.length)newCiFailures=changed;
    }
  }
  const repair=repairSet(home,{...current,environment});
  const input={...current, changes, reviewedInfrastructure,reviewBatch:!!options['review-batch'],extra:options.extra,quick,allAffected,localFailures:repair.required};
  if(ciFailures.length && !changes.some(f=>!documentation(f))) input.changes=current.changes;
  // A local acknowledgement can allow reuse, but must not drop a previously
  // failing file from the next complete delivery plan.
  const requiredRetests=delivery?relatedFailures(Object.keys(events)):ciFailures;
  const p=plan({...input,ciFailures:requiredRetests,history:indexHistory(history)});
  if((repair.required.length||ciFailures.length)&&(input.extra??[]).some(f=>Object.hasOwn(p.pending,f)))
    p.blocked.push('快速核查不能容纳修复时追加的检查，请按原起点补齐');
  if(repair.attempts.some(a=>a.head!==current.head&&!ancestor(root,a.head,current.head)))
    p.blocked.push('上次失败的提交已不在当前历史，请核实复验来源');

  const policyWorkers=workerPolicy(process.env);
  const adapters=reviewed(current,Object.keys(p.tests));
  // Acknowledged interval failures stay in the delivery plan, but cannot
  // delay the outstanding repair behind their own external prerequisites.
  const ordering={earlyGit:true,orderVersion:3,workerPolicy:policyWorkers};
  const checks=jobs({...p,id,repair,ciFailures,newCiFailures,...ordering,adapters});
  const frozen=receipt && digest(receipt.checks)===digest(checks)?probe:candidate(current,checks);
  frozen.clean=!current.hidden.length&&clean();
  frozen.store=home;
  const report={schemaVersion:3,commandProofVersion:1,isolatedIndexes:frozen.isolatedIndexes,...ordering,id,policy,startedAt,head:current.head,base:current.base,branch:current.branch,
    environment,...p,checks,quick,fresh,ciFailures,newCiFailures,requiredRetests,events,extra:options.extra??[],candidate:frozen.identity,
    scope:delivery?'delivery':'development',deliveryBaseline:current.deliveryBaseline,developmentRef:options.base,
    caseProof:1,hidden:current.hidden,limitations:frozen.restrictions,clean:frozen.clean,digest:digest(current.content),
    status:'planned',passed:false,coverageComplete:false,results:[],reused:prev?.id,
    executed:[],sources:[],invalidated:[],reusedChecks:[]};
  report.borrowed=!!prev && !!(receipt.borrowed||receipt.reusedChecks.some(s=>s.origin!==frozen.identity.worktree));
  report.planKey=digest([checks.map(commandId),Object.keys(p.tests).sort(),p.reviewDigest]);
  report.scopeKey=scopeKey(report);
  report.proofPlan=proofPlan(frozen,checks,id);
  report.repair=repair;
  report.adapters=adapters;
  report.shadow=safeCompare(root,current.files,p.tests,checks);
  report.stopOnFailure=!!options['stop-on-failure'];
  report.forcedChecks=repairChecks(report);
  const archive=prior && (verified||!fresh&&allAffected) ? originalRuns(home,prior):[];
  if(delivery&&!fresh) {
    // An independent dev checkpoint can supply signed command candidates,
    // never the delivery scope, an acknowledgement, or a successful receipt.
    for(const path of [checkpoint(home,current),developmentProof(report)]) {
      let dev;
      try {dev=load(path);}catch{log('开发快照损坏，不沿用开发凭证');continue;}
      if(dev?.passed&&validId(dev.id)&&!archive.some(x=>x.source.id===dev.id)&&
        readReport(home,dev.id,false,true)?.snapshotKey===digest(dev))
        archive.push(...originalRuns(home,dev));
    }
  }
  frozen.stores=new Map();
  report.requestedSources=options['source-run']??[];
  const imported=externalRuns(current,report.requestedSources,frozen.stores);
  for(const {source} of archive)frozen.stores.delete(source.id);
  const available=candidatesFor(current,frozen,report,[...archive,...imported]);
  const observed=new Map();
  report.decisions=report.proofPlan.map((row,i)=>{
    const decision=lookup(row,checks[i],observed,available,report);
    if(decision.state==='reuse') observed.set(i,decision);
    return decision;
  });
  report.reusedChecks=report.decisions.filter(d=>d.state==='reuse');
  report.sources=[...new Set(report.reusedChecks.map(r=>r.run))];
  if(allAffected) report.invalidated=report.decisions.filter(d=>d.state!=='reuse');
  return {baseline,available,prior:verified?prior:null,report,frozen,input,history,current};
}
function describe(r) {
  log('复用策略',r.policy);
  for(const f of r.hidden)log('Git 状态未报告内容差异，已补入范围，请重新暂存并核对',f);
  log('基线',r.base,'→',r.head,'分支',r.branch);
  if(r.deliveryBaseline) log(r.scope==='delivery'?'交付全增量':'开发增量','交付基线',r.deliveryBaseline.sha,'CI',r.deliveryBaseline.number,'来源',r.deliveryBaseline.source,'指定起点',r.developmentRef??'默认');
  log('Node',r.environment.node,'pnpm',r.environment.pnpm,'pnpm 子进程 Node',r.environment.pnpmNode);
  if(r.reused) log('增量基于已验证快照',r.reused);
  if(r.forcedChecks.length)log('修复先验命令',r.forcedChecks.map(i=>i+1).join(','),'本地失败',r.repair.required.join(','));
  log('变更',r.changes.length,'个文件，选中',Object.keys(r.tests).length,'个测试文件。模块',r.modules.join(', '));
  if(r.shadow?.mode==='shadow') {
    log('依赖旁查 保留',r.shadow.retained.length,'纯类型待复核',r.shadow.review.length,'移除 0');
    if(options.explain)for(const f of r.shadow.review)log('  纯类型候选，仍执行',f);
  } else if(r.shadow?.reason)log(r.shadow.reason);
  if(options.explain) {
    for (const f of r.changes) log('  '+f);
    for (const [f,reasons] of Object.entries(r.tests)) {
      log('  →',f);
      for(const reason of reasons) log('    ',reason);
    }
    for(const [i,step] of r.checks.entries()) log('  $',step.tool,...step.args,
      r.invalidated.find(x=>x.index===i)?.reason??'');
  }
  if(r.proofConflicts?.length) log('同一输入出现不同制品或用例计数，放弃相关抵扣',r.proofConflicts.length);
  for(const source of r.sources) log('沿用原实跑',source);
  for(const f of Object.keys(r.pending)) log('  待验证',f);
  for(const f of r.deferredPriorities) log('快速核查未覆盖优先项',f);
  for(const gap of r.gaps) log('覆盖缺口',gap);
  if(r.reviewDigest && options.explain && !r.reviewed) log('单独复核配置后可指定 -ReviewedInfrastructure',r.reviewDigest);
  if(r.reviewed) log('已核对基础设施摘要',r.reviewDigest);
  for(const message of r.blocked) log('停止',message);
  for(const message of r.limitations) log('限制',message);
}
async function execute(state,lease) {
  const {current,history,input,frozen,baseline,report:r,prior}=state;
  const {id,checks}=r;
  process.env.APICC_AFFECTED_HEAD=current.head;
  process.env.APICC_AFFECTED_RUN=id;
  const output=reportPath(home,id);
  log('运行号',id);
  r.queue=lease.info;
  let newHistory;
  async function finish(status,code,next) {
    const cancel=lease.cancelled();
    if(cancel) {
      r.abort=cancel;
      delete r.independent;
      if(code!==1) { status=cancel;code=2; }
      next=undefined;
    }
    r.status=status;
    r.results.sort((a,b)=>a.index-b.index);
    r.reusedChecks.sort((a,b)=>a.index-b.index);
    r.passed=status==='passed';
    r.coverageComplete=r.allAffected && (r.passed||status==='covered');
    r.invalidated=r.decisions.filter(d=>d.state!=='reuse');
    r.executed=r.results.map(x=>x.index+1);
    r.failedChecks=r.results.filter(x=>x.code!==0||x.signal||x.error).map(x=>x.index+1);
    const done=new Set([...r.executed,...r.reusedChecks.map(x=>x.index+1)]);
    r.notRunChecks=checks.flatMap((_,i)=>done.has(i+1)?[]:[i+1]);
    r.repair.executed=r.executed.filter(n=>r.forcedChecks.includes(n-1));
    r.repair.remaining=r.notRunChecks.filter(n=>r.forcedChecks.includes(n-1));
    const memberCounts=r.results.flatMap(result=>result.counts);
    r.memberCounts={knownFailed:memberCounts.reduce((n,c)=>n+(c.failed??0),0),
      skipped:memberCounts.reduce((n,c)=>n+(c.skipped??0)+(c.todo??0),0),
      uncountedFailures:r.results.filter(s=>r.failedChecks.includes(s.index+1)&&(!s.counts.length||s.counts.length!==s.members)).length};
    r.finishedAt=Date.now();
    r.elapsedMs=r.finishedAt-r.startedAt;
    if(next) { r.snapshotKey=digest(next); r.evidenceEpoch=evidenceEpoch(home,r.head,r.base,r.deliveryBaseline); }
    const write=()=>{
      if(newHistory && next) {
        save(historyPath,newHistory);
        r.evidenceEpoch=evidenceEpoch(home,r.head,r.base,r.deliveryBaseline);
      }
      updateRepairs(home,r);
      r.repairToken=repairToken(home,r);
      save(output,r);
      seal(home,r);
      if(next) save(baseline,next);
      if(next&&!r.allAffected&&r.deliveryBaseline)save(developmentProof(r),next);
      if(!cancel) save(join(home,'latest.json'),r);
    };
    const guarded=()=>change(home,db=>{
      if(next&&(digest(readBaseline(root,r.branch)??null)!==digest(r.deliveryBaseline??null)||
          digest(obligations(current))!==digest(r.events))) throw Error('发布前交付基线或失败复验已变化');
      finishEpochs(db,r);
      r.confirmedReuse=r.reusedChecks.filter(link=>activeLink(home,link,db)).map(link=>link.index);
      if(next && r.confirmedReuse.length!==r.reusedChecks.length)throw Error('发布前来源失效');
      return write;
    });
    if(cancel) guarded();
    else await lease.publish(guarded);
    log('命令',checks.length,'实跑',r.executed.length,'沿用',r.reusedChecks.length,'失效或缺证',r.invalidated.length,
      '已知失败用例',r.memberCounts.knownFailed,'缺计数失败命令',r.memberCounts.uncountedFailures,'已知跳过',r.memberCounts.skipped,
      '失败序号',r.failedChecks.join(',')||'无','未执行序号',r.notRunChecks.join(',')||'无','缺口',r.gaps.length);
    log('结果',status,'报告',output);
    if(options.json) console.log(JSON.stringify(r));
    return code;
  }
  if(r.blocked.length||[...r.repair.required,...r.requiredRetests].some(f=>!Object.hasOwn(r.tests,f)))return finish('blocked',2);
  if(state.joined) {
    r.reused=state.joined;
    r.sources=[state.joined];
    log('合流核对原实跑',state.joined);
    return finish('joined',0);
  }
  if(!checks.length && !r.gaps.length) return finish(r.changes.length?'docs-only':'no-changes',0);
  const reservations=begin(home,r,r.decisions.filter(d=>d.state==='execute'||r.fresh||r.quick||r.forcedChecks.includes(d.index)).map(d=>d.index));
  save(baseline,{id,passed:false});
  save(output,r);
  const todo=checks.filter((s,i)=>!r.reusedChecks.some(x=>x.index===i));
  const privateSteps=todo.filter(step=>frozen.isolatedIndexes.includes(checks.indexOf(step)));
  let isolated;
  r.isolated=!!privateSteps.length && !frozen.restrictions.length;
  r.initialDecisions=structuredClone(r.decisions);
  let failed=false,observations={},imageId,jar;
  const jarFolder=join(home,'acceptance',id,'maven');
  const imageFor=tag=>{
    const result=run('docker',['image','inspect',tag,'--format','{{.Id}}'],true);
    return result.status===0?result.stdout.trim():null;
  };
  const actual=new Map(r.reusedChecks.map(x=>[x.index,x]));
  try {
    for(const link of r.reusedChecks) retain(home,frozen.stores.get(link.run),link);
    let isolatedRoot=root;
    const materialize=()=>{
      if(isolated)return isolatedRoot;
      const start=Date.now();
      isolated=isolate(current,frozen);
      isolatedRoot=isolated.cwd;
      for(const item of r.reusedChecks.filter(x=>x.product)) {
        const target=join(isolatedRoot,r.proofPlan[item.index].output);
        restore(artifactDir(home,item.run,item.sourceIndex),target,item.product);
      }
      r.materializedAt=Date.now();
      r.materializeMs=r.materializedAt-start;
      return isolatedRoot;
    };
    failed=await dispatch(todo,r,async (step,slot,budget)=>{
      const index=checks.indexOf(step);
      const privateInput=frozen.isolatedIndexes.includes(index);
      const row=r.proofPlan[index];
      const decision=lookup(row,step,actual,state.available,r);
      const cwd=needsPrivateRoot(step,row,frozen,decision.state)?materialize():root;
      if(cwd!==root)for(const dep of row.dependencies){
        if(frozen.isolatedIndexes.includes(dep))continue;
        const output=r.proofPlan[dep].output;
        const target=join(cwd,output);
        const from=join(root,output);
        const fact=product(from);
        if(actual.get(dep)?.builtHash!==fact.hash)throw Error('混合计划制品来源已变化');
        if(!existsSync(target))restore(from,target,fact);
      }
      checkInputs(cwd,row,r.proofPlan,actual);
      decision.decidedAt=Date.now();
      r.decisions[index]=decision;
      if(decision.state==='reuse') {
        retain(home,frozen.stores.get(decision.run),decision);
        if(decision.product) restore(artifactDir(home,decision.run,decision.sourceIndex),join(cwd,row.output),decision.product);
        actual.set(index,decision);
        r.reusedChecks.push(decision);
        if(!r.sources.includes(decision.run)) r.sources.push(decision.run);
        log('前置核对后沿用',index+1,decision.run);
        return {status:0};
      }
      let runtime=runtimeStep(cwd,home,id,step,index);
      if(privateInput&&step.tool==='mvn')runtime=offlineCommand(runtime,frozen,cwd);
      const nodeBudget=step.env?.APICC_NODE_TEST_CONCURRENCY;
      const requested=Number(step.env?.APICC_BATCH_WORKERS??nodeBudget);
      let admission;
      if(requested) {
        admission=await startupAdmission(requested,budget,r.forcedChecks.includes(index),resources(),r.scheduling,lease,resources);
        if(!admission)return {status:0,stop:true};
        decision.admission=admission;
        if(admission.blocked) {
          r.blocked.push(admission.reason);
          return {status:0,stop:true};
        }
        if(!nodeBudget)runtime={...runtime,env:{...runtime.env,APICC_BATCH_WORKERS:String(admission.workers)}};
      }
      const tag=step.env?.APICC_RUNNER_E2E_IMAGE??step.env?.APICC_AFFECTED_ACCEPTANCE_IMAGE;
      if(tag) {
        runtime=pinImage(runtime,imageId,imageFor(tag));
        if(step.env?.APICC_AFFECTED_ACCEPTANCE_IMAGE && (!jar || product(jarFolder,'jar').hash!==jar.hash))
          throw Error('消费前服务制品与本轮记录不符');
      }
      const epoch=reservations.get(index)??begin(home,r,[index]).get(index);
      log('[执行]',index+1,step.tool,...step.args);
      const start=Date.now();
      const script=privateInput&&step.args[0]==='--test'?isolate(current,frozen,step):undefined;
      let result;
      try {
        if(script||nodeBudget)runtime=runtimeStep(script?.cwd??cwd,home,id,step,index,admission?.workers);
        result=await run(runtime.tool,runtime.args,false,runtime.env,script?.cwd??cwd,slot);
      } finally {
        if(slot.dirty())lease.quarantine=true;
        if(!lease.quarantine)try {script?.close();} catch(e) {
          lease.quarantine=true;
          r.blocked.push('隔离脚本目录回收失败 '+e.code);
        }
        if(script&&lease.quarantine)(r.retainedRoots??=[]).push(script.cwd);
      }
      const record=observation(cwd,step,runtime,index,start,result);
      if(runtime.logicalArgs)record.offline={args:runtime.logicalArgs,identity:frozen.java.version};
      try {checkInputs(cwd,row,r.proofPlan,actual);}
      catch(e) {record.problems.push(e.message);record.error=e.message;result.error=e;}
      if(admission)record.admission=admission;
      record.input=decision.input;
      record.epoch=epoch;
      const succeeded=result.status===0&&!result.signal&&!result.error;
      if(tag) record.imageId=imageId;
      try {
      if(succeeded && step.tool==='docker' && step.args[0]==='build') {
        imageId=builtImage(runtime,imageFor(step.args[step.args.indexOf('-t')+1]));
        record.imageId=imageId;
        const host=process.env.APICC_RUNNER_E2E_HOST || (process.platform==='win32'?'host.docker.internal':
          run('docker',['network','inspect','bridge','--format','{{(index .IPAM.Config 0).Gateway}}'],true).stdout.trim());
        try {
          r.runnerProbe=await preflight(imageId,(...args)=>containerProbe(
            argv=>run('docker',argv,false,{},root,slot),...args),host);
        }catch(e) {
          record.problems.push('执行代理前置检查失败 '+e.message);
          result.error=e;
          record.error=e.message;
          if(slot.dirty())lease.quarantine=true;
        }
      }
      if(succeeded && step.tool==='mvn' && step.args.at(-1)==='package') {
        jar=product(jarFolder,'jar');
        record.jarDigest=jar.hash;
      }
      if(succeeded && row.output) {
        const folder=join(cwd,row.output);
        try {
          const built=product(folder);
          record.builtHash=built.hash;
          if(privateInput){
            record.product=built;
            restore(folder,artifactDir(home,id,index),built);
          }
        } catch {
          record.problems.push('不能确认新生成的制品 '+row.output);
          result.error=Error('不能确认本次构建输出');
        }
      }
      } catch(e) {
        record.problems.push('制品后验失败 '+e.message);
        result.error=e;
      }
      if(result.error)record.error=result.error.message;
      if(succeeded&&r.forcedChecks.includes(index)) {
        const files=record.counts.map(c=>c.file);
        if(files.length&&!repairVerified(record,{files}))record.problems.push('复验缺少有效执行或发生未允许的跳过');
        for(const a of r.repair.attempts)if(a.files.some(f=>files.includes(f))&&!repairVerified(record,a))
          record.problems.push('原失败用例未完整通过，请核对改名、删除和执行条件 '+a.run);
      }
      actual.set(index,record);
      record.portable=succeeded && !record.problems.length && privateInput && !!record.input &&
        (!admission||admission.workers===requested)&&!record.counts.some(c=>c.skipped||c.todo)&&
        (step.args[0]!=='scripts/lib/affected/vitest.mjs'||record.counts.every(c=>c.worker));
      r.results.push(record);
      if(result.status!==0||record.problems.length) {
        updateRepairs(home,{...r,results:[record]});
        if(r.forcedChecks.includes(index)||record.problems.length||!ordinaryFailure(record))result.stop=true;
      }
      for(const problem of record.problems) { log(problem); r.gaps.push(problem); }
      save(output,r);
      if(result.error) log(result.error.message);
      return result;
    },lease,resources);
    if(todo.length&&!failed&&!r.blocked.length&&!lease.cancelled()){
      for(const row of r.proofPlan.filter(x=>x.output)){
        const dir=frozen.isolatedIndexes.includes(row.index)?isolatedRoot:root;
        checkInputs(dir,{dependencies:[row.index]},r.proofPlan,actual);
      }
    }
    for(const dir of new Set(r.isolated?[isolatedRoot]:[root,isolatedRoot])) {
      const observed=join(dir,'local/affected/observations');
      if(existsSync(observed)) Object.assign(observations,evidence(observed,current.files).coverage);
    }
  } catch(e) {
    failed=r.results.some(x=>x.code!==0||x.error||x.signal);
    r.blocked.push('派发中断 '+e.message);
  } finally {
    if(lease.dirty())lease.quarantine=true;
    if(!lease.quarantine)try {isolated?.close();} catch(e) {lease.quarantine=true;r.blocked.push('隔离目录回收未确认');}
    if(lease.quarantine){
      r.blocked.push('进程或目录待核实，已保留隔离现场');
      if(isolated)(r.retainedRoots??=[]).push(isolated.cwd);
    }
  }
  if(r.blocked.length)return finish(failed?'failed':'blocked',failed?1:2);
  if(failed) {
    const ordinary=r.results.every(x=>!x.error&&!x.signal&&(x.code===0||isTestBatch(x)&&ordinaryFailure(x)));
    if(ordinary&&!r.quick&&!r.gaps.length&&!lease.cancelled()&&(r.reusedChecks.length||r.results.some(x=>x.portable))) {
      const after=verificationSnapshot(root,options.base,tools(root),r.allAffected);
      r.after=candidate(after,checks).identity;
      if(digest(frozen.identity)===digest(r.after)&&digest(current)===digest(after)&&
          digest(r.events)===digest(obligations(after))) {
        r.independent=r.results.filter(x=>x.portable).map(x=>x.index);
      }
    }
    return finish('failed',1);
  }
  if(lease.cancelled()) return finish(lease.cancelled(),2);
  for(const attempt of r.repair.attempts)if(!r.results.some(row=>repairVerified(row,attempt)))
    r.gaps.push('未完整确认本地失败 '+attempt.run);
  const after=verificationSnapshot(root,options.base,tools(root),r.allAffected);
  r.after=candidate(after,checks).identity;
  if(digest(frozen.identity)!==digest(r.after) || digest(current)!==digest(after) ||
    digest(r.events)!==digest(obligations(after))) return finish('changed-during-run',2);
  for(const link of r.reusedChecks) {
    const source=readReport(home,link.run,false,true);
    if(!source || !sourceRow(source,link.sourceIndex) || !validLink(home,link,source.results))
      r.gaps.push('来源已失效 '+link.run);
  }
  r.gaps.push(...reconcile(r));
  if(r.gaps.length) return finish('incomplete',2);
  const local=observations;
  const fresh=Object.fromEntries(Object.entries(local).filter(([f,v])=>v.head===current.head && v.run===id && Object.hasOwn(r.tests,f)));
  r.coverageFiles=Object.keys(fresh);
  const next=mergeHistory(history,fresh,{});
  newHistory=next;
  const updated=plan({...input,ciFailures:r.requiredRetests,history:indexHistory(next)});
  for(const file of Object.keys(updated.tests)) if(!Object.hasOwn(r.tests,file)) r.gaps.push('历史新增必验 '+file);
  if(r.gaps.length) return finish('incomplete',2);
  const {files,...snapshotState}=current;
  if (r.quick) return finish('passed',0);
  const ack={...prior?.ack};
  for(const f of r.ciFailures) if(Object.hasOwn(r.events,f))ack[f]=r.events[f];
  return finish(r.reusedChecks.length?'covered':'passed',0,{
    ...snapshotState,id,passed:true,ack,history:historyKey(next,[]),source:r.sources[0]??id,
  });
}
async function scheduled(initial,signal) {
  const {report,current}=initial;
  const tree=hash(root);
  const lease=await acquire({
    dir:hostRoot(),tree,heavy:heavy(report),id:report.id,
    chain:digest([tree,current.branch,current.base]),replace:options.supersede,
    signal,log,timeout:options['wait-seconds']?Number(options['wait-seconds'])*1000:undefined,
  });
  try {
    // A waiter can observe a partially changed history or a late failure.
    // Acquire before trusting any success, even on an apparently empty queue.
    const env=tools(root);
    const next=verificationSnapshot(root,options.base,env,report.allAffected);
    if(digest(next.deliveryBaseline??null)!==digest(current.deliveryBaseline??null))
      throw Object.assign(Error('排队期间交付基线发生变化'),{queueStatus:'changed-during-run'});
    const state=prepare(next,mergeHistory(load(historyPath),{},{}),env,report.id);
    const replay=digest(report.checks)===digest(state.report.checks)?state.frozen:candidate(next,report.checks);
    if(digest(replay.identity)!==digest(initial.frozen.identity))
      throw Object.assign(Error('排队期间候选发生变化，请重新预览'),{queueStatus:'changed-during-run'});
    if(heavy(state.report)&&!lease.info.heavy)
      throw Object.assign(Error('等待后需重新排重验证'),{queueStatus:'blocked'});
    const finished=state.prior && readReport(home,state.prior.id);
    if(!report.allAffected && !report.quick && !report.fresh && !state.report.forcedChecks.length && finished &&
        finished.finishedAt>=startedAt && !finished.fresh && !finished.allAffected &&
        !state.report.ciFailures.length && !state.report.gaps.length &&
        finished.planKey===report.planKey && digest(finished.candidate)===digest(report.candidate) &&
        digest(finished.extra)===digest(report.extra) && !state.report.checks.some(c=>!report.checks.some(t=>commandId(c)===commandId(t)))) {
      state.joined=finished.id;
    }
    return await execute(state,lease);
  } finally {await lease.close({quarantine:lease.quarantine||lease.dirty()});}
}
async function main(signal) {
  const ids=options['source-run'];
  if(!options.feedback && reusePolicy(options['reuse-policy'])!=='normal' && ids) throw Error('当前策略不接受跨树来源');
  if(ids && (!options['all-affected']||options.feedback||options.fresh||options.quick||
      ids.some(id=>!validId(id))||new Set(ids).size!==ids.length)) throw Error('无效或重复来源，只能配合 -AllAffected 核证');
  if((options.supersede&&(!validId(options.supersede)||options.feedback||options.explain))||
    (options['wait-seconds']!==undefined&&!/^[1-9][0-9]{0,5}$/.test(options['wait-seconds']))) throw Error('无效的替代标识或排队时限');
  if(options['review-batch']&&(!options.base||options['all-affected']||options.quick||options.feedback))
    throw Error('-ReviewBatch 仅用于指定 -Base 的完整开发增量');
  if(options['reviewed-infrastructure']&&!options['all-affected']&&!options['review-batch']) throw Error('-ReviewedInfrastructure 需要 -AllAffected 或 -ReviewBatch');
  if(options['all-affected']&&options.feedback) throw Error('-AllAffected 不能与 -Feedback 同用');
  if(!options.feedback&&(options['report-id']||options['link-source'])) throw Error('反馈参数需要 -Feedback');
  if(options.feedback&&(options.quick||options.fresh||options.extra||options['reuse-policy']||options['stop-on-failure'])) throw Error('-Feedback 不能与选测同用');
  if(options.quick&&options['all-affected']) {
    const message='-Quick 不能与 -AllAffected 同用';
    log(message);
    if(options.json) console.log(JSON.stringify({status:'blocked',blocked:[message],passed:false,coverageComplete:false}));
    return 2;
  }
  const history=mergeHistory(load(historyPath),{},{});
  const environment=tools(root);
  if(options.feedback) {
    if(options.explain) return importEvidence(snapshot(root,'HEAD',environment),history);
    const lease=await acquire({dir:hostRoot(),tree:hash(root),heavy:false,id:randomUUID(),signal,log});
    try {return importEvidence(snapshot(root,'HEAD',environment),mergeHistory(load(historyPath),{},{}));}
    finally {await lease.close();}
  }
  const current=verificationSnapshot(root,options.base,environment,!!options['all-affected']);
  const state=prepare(current,history,environment);
  describe(state.report);
  if(options.explain) {
    if(options.json) console.log(JSON.stringify(state.report));
    return state.report.blocked.length||state.report.gaps.length?2:0;
  }

  return scheduled(state,signal);
}
const stop=new AbortController();
const abort=()=>{stop.abort(); log('正在取消，等待当前命令释放资源');};
process.on('SIGINT',abort);
process.on('SIGTERM',abort);
try { process.exitCode=await main(stop.signal); }
catch(e) {
  console.error(e.message);
  if(e.queueStatus && options.json) console.log(JSON.stringify({status:e.queueStatus,passed:false,coverageComplete:false,reason:e.message}));
  process.exitCode=e.queueStatus?2:1;
} finally {
  process.off('SIGINT',abort);
  process.off('SIGTERM',abort);
}
