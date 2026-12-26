import test from 'node:test';
import assert from 'node:assert/strict';
import {rmSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {fixture} from './affected-fixture.mjs';
import * as receipts from '../lib/affected/receipts.mjs';

const jobs=['SDK 与各包 build + test','服务端测试','品牌中立门禁','Windows 打包冒烟','Linux 新镜像与局部 CA 部署冒烟'];
function push(sha,number,branch='feature') {
  const project={id:70,full_name:'owner/repo'};
  return {id:100+number,run_number:number,run_attempt:1,workflow_id:30,name:'CI',path:'.github/workflows/ci.yml',
    head_repository:project,repository:project,head_branch:branch,head_sha:sha,event:'push',status:'completed',conclusion:'success'};
}
const actions=(runs,edit=items=>items)=>async(project,path)=>{
  assert.equal(project,'owner/repo');
  if(path.startsWith('actions/workflows/ci.yml/runs?')) {
    const branch=new URLSearchParams(path.split('?')[1]).get('branch');
    const list=runs.filter(r=>r.head_branch===branch);
    return {workflow_runs:list,total_count:list.length};
  }
  const run=runs.find(r=>path.startsWith('actions/runs/'+r.id));
  assert.ok(run,path);
  if(!path.includes('/jobs'))return run;
  const rows=edit(jobs.map(name=>({name,run_id:run.id,head_sha:run.head_sha,run_attempt:run.run_attempt,status:'completed',conclusion:'success'})));
  return {total_count:rows.length,jobs:rows};
};
function tracked(t) {
  const f=fixture(t);
  f.git('remote','add','origin','https://github.com/owner/repo.git');
  return f;
}

test('delivery covers every change after the green push, independently of a newer developer checkpoint',async t=>{
  const {root,git,file,other,base,put,code,execute}=tracked(t);
  git('add',file);git('commit','-qm','failed push');
  const failed=git('rev-parse','HEAD');
  const {syncBaseline,readBaseline}=await import('../lib/affected/baseline.mjs');
  const good=push(base,164), bad={...push(failed,165),conclusion:'failure'};
  await syncBaseline(root,actions([bad,good]));
  const saved=readBaseline(root);
  assert.equal(saved.sha,base);
  put(other,code+';');
  git('add',other);git('commit','-qm','next change');
  const dev=execute(['--base',failed,'--explain'],{replaceBase:true});
  assert.deepEqual(dev.changes,[other]);
  assert.equal(dev.deliveryBaseline.sha,base);
  const all=['--base',failed,'--all-affected'];
  const plan=execute([...all,'--explain'],{replaceBase:true});
  assert.equal(plan.base,base);
  assert.deepEqual(Object.keys(plan.tests).sort(),[file,other].sort());
  assert.equal(existsSync(join(root,'local/affected/latest.json')),false);
  const passed=execute(all,{replaceBase:true});
  assert.equal(passed.status,'passed');
  assert.deepEqual(readBaseline(root),saved);
  await syncBaseline(root,actions([{...push(git('rev-parse','HEAD'),166),conclusion:'cancelled'},bad,good]));
  assert.deepEqual(readBaseline(root),saved);
  const newer=push(git('rev-parse','HEAD'),167);
  await syncBaseline(root,actions([newer]));
  assert.equal(readBaseline(root).sha,newer.head_sha);
  assert.deepEqual(execute(['--all-affected','--explain'],{replaceBase:true}).changes,[]);
  await assert.rejects(syncBaseline(root,actions([good])));
  assert.equal(readBaseline(root).sha,newer.head_sha);
  git('switch','-qc','separate');
  assert.equal(readBaseline(root),undefined);
  await syncBaseline(root,actions([push(base,160,'main')]));
  assert.equal(readBaseline(root).source,'main');
  await syncBaseline(root,actions([push(newer.head_sha,168,'main')]));
  assert.equal(readBaseline(root).sha,base);
});

test('a wider manual base cannot hide a revert since a green push or make an old report deliverable',async t=>{
  const {root,git,file,other,base,put,code,execute}=tracked(t);
  const {syncBaseline,checkDeliveryBaseline}=await import('../lib/affected/baseline.mjs');
  git('add',file);git('commit','-qm','green');
  const green=git('rev-parse','HEAD');
  await syncBaseline(root,actions([push(green,3)]));
  rmSync(join(root,file));
  put(other,code+';');
  const plan=execute(['--all-affected','--explain'],{exit:2});
  assert.equal(plan.base,green);
  assert.ok(plan.gaps.some(s=>s.includes(file)));
  assert.throws(()=>checkDeliveryBaseline(root,{...plan,base},'origin'),/基线/);
  assert.throws(()=>checkDeliveryBaseline(root,{...plan,deliveryBaseline:undefined},'origin'),/基线/);
  checkDeliveryBaseline(root,plan,'origin');
});

test('a distinct push URL cannot opt out of delivery checks via a local mirror',async t=>{
  const {root,git}=fixture(t);
  const {checkDeliveryBaseline}=await import('../lib/affected/baseline.mjs');
  git('remote','add','origin',join(root,'mirror'));
  git('remote','set-url','--push','origin','https://github.com/owner/repo.git');
  assert.throws(()=>checkDeliveryBaseline(root,{branch:'feature'},'origin'),/远端/);
});

test('a detached GitHub worktree cannot mark a partial scope as a complete delivery',t=>{
  const {git,execute,other}=tracked(t);
  git('switch','--detach','-q');
  const result=execute(['--all-affected','--base','HEAD','--extra',other,'--explain'],{exit:1,replaceBase:true});
  assert.match(result,/交付基线.*分离/);
});

test('no green delivery anchor from an invalid run, partial job list, changed remote or broken network',async t=>{
  const {root,git,base,execute}=tracked(t);
  const {syncBaseline,readBaseline}=await import('../lib/affected/baseline.mjs');
  const good=push(base,10);
  for(const patch of [{event:'pull_request'},{status:'queued'},{conclusion:'failure'},{conclusion:'cancelled'},
    {head_sha:'0'.repeat(40)},{path:'.github/workflows/other.yml'},{head_branch:'different'},
    {head_repository:{id:80,full_name:'other/repo'}}]) {
    await assert.rejects(syncBaseline(root,actions([{...good,...patch}])));
  }
  for(const change of [items=>items.slice(1),...[
    {conclusion:'skipped'},{run_attempt:2},{head_sha:'0'.repeat(40)},
  ].map(patch=>items=>items.map((j,i)=>i?j:{...j,...patch}))])
    await assert.rejects(syncBaseline(root,actions([good],change)));
  assert.equal(readBaseline(root),undefined);
  assert.match(execute(['--all-affected','--explain'],{exit:1}),/基线/);
  await syncBaseline(root,actions([good]));
  await assert.rejects(syncBaseline(root,async()=>{throw Error('offline');}));
  assert.equal(readBaseline(root).sha,base);
  git('remote','set-url','origin','https://github.com/another/repo.git');
  assert.throws(()=>readBaseline(root),/基线/);
});

test('a verified intermediate failure stays in the delivery window after another commit and a local pass',async t=>{
  const {dir,root,file,other,git,execute,base,put,code,install}=tracked(t);
  const {syncBaseline}=await import('../lib/affected/baseline.mjs');
  await syncBaseline(root,actions([push(base,5)]));
  git('add',file);git('commit','-qm','failed');
  const report=execute(['--all-affected']);
  const failed=git('rev-parse','HEAD');
  const path=join(dir,'feedback.log');
  writeFileSync(path,'git log -1 --format=%H\n'+failed+'\nFAIL '+other);
  const info=execute(['--feedback',path,'--report-id',report.id],{exit:2});
  assert.deepEqual(info.omitted,[other]);
  put(file,code+';');
  git('commit','-qam','repair');
  const second=execute(['--all-affected']);
  assert.ok(second.tests[other]);
  assert.ok(execute(['--all-affected','--explain']).tests[other]);
  git('rm','-q',file);git('commit','-qm','back to green bytes');
  const clean=execute(['--all-affected','--explain']);
  assert.deepEqual(clean.changes,[]);
  assert.ok(clean.tests[other]);
  git('switch','-qc','new-area');
  await syncBaseline(root,actions([push(base,4,'main')]));
  assert.equal(execute(['--all-affected','--explain']).tests[other],undefined);
  const next=join(dir,'second');
  git('worktree','add','--quiet',next,'feature');
  install(next);
  assert.ok(execute(['--all-affected','--explain'],{cwd:next}).tests[other]);
  writeFileSync(join(next,file),code+';');git('-C',next,'add',file);git('-C',next,'commit','-qm','new attempt');
  await syncBaseline(next,actions([push(failed,6)]));
  assert.equal(execute(['--all-affected','--explain'],{cwd:next,replaceBase:true}).tests[other],undefined);
});

test('delivery guard binds a clean checked HEAD and a remote observation without publishing it',t=>{
  const policy=process.env.APICC_AFFECTED_REUSE;
  delete process.env.APICC_AFFECTED_REUSE;
  t.after(()=>{if(policy!==undefined)process.env.APICC_AFFECTED_REUSE=policy;});
  const {root,git,file,dir,put,execute,code}=fixture(t);
  const bare=join(dir,'upstream');
  git('init','-q','--bare',bare);
  git('remote','add','upstream',bare);
  git('add',file);git('commit','-qm','clean');
  const first=execute(['--all-affected']);
  const report=execute(['--all-affected']);
  assert.equal(report.status,'covered');
  const target={remote:'upstream',branch:'feature',expected:null};
  const guard=patch=>receipts.delivery(root,report.id,{...target,...patch});
  assert.equal(guard().status,'ready');
  assert.throws(()=>guard({policy:'off'}),/凭证|证据/);
  assert.equal(guard({policy:'candidate'}).status,'ready');
  assert.throws(()=>guard({after:true}),/远端/);
  assert.throws(()=>guard({branch:'another'}),/分支/);
  git('push','-q','upstream','HEAD:refs/heads/feature');
  assert.throws(()=>guard(),/远端/);
  const store=join(root,'.git','local','affected','metrics');
  const round=randomUUID();
  const previous=process.env.APICC_METRICS;
  t.after(()=>{if(previous===undefined)delete process.env.APICC_METRICS;else process.env.APICC_METRICS=previous;});
  process.env.APICC_METRICS='off';
  const disabled=guard({after:true,round});
  delete process.env.APICC_METRICS;
  assert.equal(existsSync(store),false);
  const arrived=guard({after:true,round});
  assert.deepEqual(disabled,arrived);
  assert.equal(readdirSync(join(store,'rounds')).length,1);
  assert.deepEqual(guard({after:true,round}),arrived);
  assert.equal(readdirSync(join(store,'rounds')).length,1);
  rmSync(join(store,'rounds'),{recursive:true});
  writeFileSync(join(store,'rounds'),'unavailable');
  assert.deepEqual(guard({after:true,round:randomUUID()}),arrived);
  assert.equal(arrived.head,git('rev-parse','HEAD'));
  assert.equal(arrived.ci,'unknown');
  const problem=join(dir,'ci.log');
  writeFileSync(problem,'git log -1 --format=%H\n'+arrived.head+'\nFAIL '+file);
  execute(['--feedback',problem,'--report-id',report.id]);
  assert.throws(()=>guard({after:true}),/候选/);
  rmSync(join(root,'local/affected/runs',first.id+'.json'));
  assert.throws(()=>guard({after:true}),/候选/);
  put(file,code+';');
  assert.throws(()=>guard({after:true}),/候选/);
  git('commit','-qam','moved');
  assert.throws(()=>guard({after:true}),/候选/);
});

test('delivery re-proves an independent command across a newer development base but never inherits its scope',async t=>{
  const {root,git,file,base,code,put,execute,count}=tracked(t);
  const {syncBaseline}=await import('../lib/affected/baseline.mjs');
  await syncBaseline(root,actions([push(base,164)]));
  git('add',file);git('commit','-qm','stacked');
  const devBase=git('rev-parse','HEAD');
  put('scripts/tests/requirements.test.mjs',code);
  const dev=execute(['--base',devBase],{replaceBase:true});
  assert.equal(dev.results.length,1);
  git('add','.');git('commit','-qm','next');
  const delivery=execute(['--all-affected']);
  assert.equal(delivery.base,base);
  assert.equal(delivery.checks.length,2);
  assert.equal(delivery.reusedChecks.length,1);
  assert.equal(delivery.reusedChecks[0].run,dev.id);
  assert.equal(count(),2);
  assert.equal(receipts.complete(delivery),true);
});
