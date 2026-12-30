import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync,readFileSync,rmSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {fixture} from './affected-fixture.mjs';
import * as receipts from '../lib/affected/receipts.mjs';
import {checkDeliveryBaseline,readBaseline,sharedRetests,syncBaseline} from '../lib/affected/baseline.mjs';
import {change,epochs,lineage,recordFailures} from '../lib/affected/lineage.mjs';
import {hash} from '../lib/affected/git.mjs';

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

const former='autumnharvestc/apicc',renamed='autumnharvestc/apitern';
const remoteUrl=project=>'https://github.com/'+project+'.git';
function repositoryActions(project,runs,edit=(path,result)=>result) {
  const repo={id:70,full_name:project,owner:{login:'autumnharvestc'}};
  const records=runs.map(r=>({...r,repository:repo,head_repository:repo}));
  const lookup=actions(records);
  return async(name,path,options)=>{
    if(name!==project) {
      assert.equal(name,project===former?renamed:former);
      assert.equal(path,'');
      assert.equal(options.redirect,'manual');
      return edit('redirect',{status:301,location:'https://api.github.com/repositories/70'});
    }
    if(path==='')return edit('repository',repo);
    if(path==='actions/workflows/ci.yml')
      return edit('workflow',{id:30,name:'CI',path:'.github/workflows/ci.yml',state:'active'});
    return edit(path,await lookup('owner/repo',path));
  };
}

async function renameFixture(t,source='feature') {
  const f=fixture(t);
  const run=push(f.base,8,source);
  f.git('remote','add','origin',remoteUrl(former));
  const old=await syncBaseline(f.root,repositoryActions(former,[run]));
  const home=join(f.root,'local/affected');
  const pin=join(lineage(home),'delivery-'+hash('feature')+'.json');
  f.git('remote','set-url','origin',remoteUrl(renamed));
  return {...f,old,run,home,pin};
}

test('repository rename requires explicit re-verification and keeps branch failure history through a controlled rollback',async t=>{
  const {root,git,file,other,run,old,home,put}=await renameFixture(t);
  git('add',file);git('commit','-qm','pending failure');
  const failed=git('rev-parse','HEAD');
  change(home,db=>recordFailures(db,'feature',failed,[file]));
  const marker=sharedRetests(home,[failed],old)[0][file];
  const receipt={heads:[failed],compared:true,reportStatus:'passed',branch:'feature',failures:[other]};
  put('local/affected/ci-retest-'+failed+'-'+hash('feature')+'.json',JSON.stringify(receipt));
  const newActions=repositoryActions(renamed,[run]);
  assert.throws(()=>readBaseline(root),/基线/);
  await assert.rejects(syncBaseline(root,newActions),/基线/);
  const updated=await syncBaseline(root,newActions,{rename:'forward'});
  assert.deepEqual(updated,{...old,project:renamed});
  assert.deepEqual(readBaseline(root),updated);
  assert.throws(()=>checkDeliveryBaseline(root,{scope:'delivery',base:old.sha,branch:'feature',deliveryBaseline:old},'origin'));
  const obligations=sharedRetests(home,[failed],updated);
  assert.deepEqual(Object.keys(obligations[0]).sort(),[file,other].sort());
  assert.equal(obligations[0][file],marker);
  assert.deepEqual(sharedRetests(home,[failed],{...updated,branch:'another'}),[]);
  git('remote','set-url','origin',remoteUrl(former));
  const oldActions=repositoryActions(former,[run]);
  await assert.rejects(syncBaseline(root,oldActions),/基线/);
  await assert.rejects(syncBaseline(root,oldActions,{rename:'forward'}));
  const restored=await syncBaseline(root,oldActions,{rename:'rollback'});
  assert.deepEqual(restored,old);
  assert.deepEqual(sharedRetests(home,[failed],restored),obligations);
});

test('repository rename re-proves the exact inherited main run and waits for a green branch push',async t=>{
  const {root,git,file,run,old}=await renameFixture(t,'main');
  git('add',file);git('commit','-qm','new work');
  const next=git('rev-parse','HEAD');
  const checked=await syncBaseline(root,repositoryActions(renamed,[push(next,9,'main'),run]),{rename:'forward'});
  assert.deepEqual(checked,{...old,project:renamed});
  const promoted=await syncBaseline(root,repositoryActions(renamed,[push(next,10),run]));
  assert.equal(promoted.sha,next);
  assert.equal(promoted.source,'feature');
});

test('repository rename accepts only GitHub HTTPS, SCP and SSH forms and rejects local lookalikes before any lookup',async t=>{
  const {root,git,old,pin}=await renameFixture(t);
  const before=readFileSync(pin);
  for(const prefix of ['https://github.com/','git@github.com:','ssh://git@github.com/']) {
    git('remote','set-url','origin',prefix+former+'.git');
    assert.deepEqual(readBaseline(root),old);
  }
  let calls=0;
  for(const prefix of ['git@github.com/','ssh://git@github.com:','ssh://git@github.com:notaport/',
    ' https://github.com/','https://github.com.evil/','https://github.com@other.test/','https://github.com:']) {
    git('remote','set-url','origin',prefix+renamed+'.git');
    await assert.rejects(syncBaseline(root,async()=>{calls++},{rename:'forward'}),/远端地址/);
    assert.equal(calls,0);
    assert.deepEqual(readFileSync(pin),before);
  }
});

test('repository rename rechecks the original delivery interval for deleted, edited and newly added local CI receipts',async t=>{
  const {root,git,file,other,home,run,pin,old,put}=await renameFixture(t);
  git('add',file);git('commit','-qm','previous failed push');
  const failed=git('rev-parse','HEAD');
  git('commit','--allow-empty','-qm','later green push');
  const next=push(git('rev-parse','HEAD'),9);
  change(home,db=>recordFailures(db,'feature',failed,[file]));
  const before=readFileSync(pin),ledger=epochs(home);
  const contents=JSON.stringify({heads:[failed],compared:true,reportStatus:'passed',branch:'feature',failures:[other]});
  const unscoped='ci-retest-'+failed+'.json',scoped='ci-retest-'+failed+'-'+hash('feature')+'.json';
  for(const [name,initial,after] of [['feedback.json',contents,null],[unscoped,contents,contents.replace(other,file)],
    [scoped,contents,null],['feedback.json',contents,contents+'\n'],[scoped,null,contents]]) {
    const path=join(home,name);
    if(initial!==null)put('local/affected/'+name,initial);
    let edited=false;
    const get=repositoryActions(renamed,[next,run],(key,value)=>{
      if(key==='repository') {
        edited=true;
        if(after===null)rmSync(path);
        else put('local/affected/'+name,after);
      }
      return value;
    });
    await assert.rejects(syncBaseline(root,get,{rename:'forward'}),/失败记录/);
    assert.equal(edited,true);
    assert.deepEqual(readFileSync(pin),before);
    assert.deepEqual(epochs(home),ledger);
    assert.equal(existsSync(path)?readFileSync(path,'utf8'):null,after);
    if(after!==null)rmSync(path);
  }
  put('local/affected/'+unscoped,contents);
  const updated=await syncBaseline(root,repositoryActions(renamed,[next,run]),{rename:'forward'});
  assert.equal(updated.sha,next.head_sha);
  assert.equal(readFileSync(join(home,unscoped),'utf8'),contents);
  const markers=sharedRetests(home,[failed],updated)[0];
  assert.deepEqual(Object.keys(markers).sort(),[file,other].sort());
  assert.equal(markers[file],ledger.ciRetests[hash(old.branch)][failed][file]);
});

test('repository rename rejects occupied or unverified old addresses, changed owners, workflow drift and incomplete jobs without replacing the pin',async t=>{
  const {root,git,file,run,pin}=await renameFixture(t);
  git('add',file);git('commit','-qm','newer green');
  const next=push(git('rev-parse','HEAD'),9);
  const before=readFileSync(pin);
  const reject=async(path,mutate)=>{
    let exercised=false;
    const get=repositoryActions(renamed,[next,run],(name,value)=>{
      if(!name.startsWith(path))return value;
      exercised=true;
      return mutate(value);
    });
    await assert.rejects(syncBaseline(root,get,{rename:'forward'}));
    assert.equal(exercised,true,path);
    assert.deepEqual(readFileSync(pin),before);
  };
  await reject('redirect',()=>({status:200,id:80,full_name:former}));
  await reject('redirect',()=>({status:404}));
  await reject('redirect',r=>({...r,location:'https://example.org/repositories/70'}));
  await reject('redirect',r=>({...r,location:'https://api.github.com/repositories/71'}));
  await reject('repository',r=>({...r,id:71}));
  await reject('repository',r=>({...r,owner:{login:'someone'}}));
  await reject('repository',r=>({...r,full_name:'autumnharvestc/other'}));
  await reject('workflow',r=>({...r,id:31}));
  await reject('workflow',r=>({...r,path:'.github/workflows/other.yml'}));
  await reject('actions/runs/108/jobs',r=>({...r,jobs:r.jobs.slice(1)}));
  await reject('actions/runs/108',r=>r.jobs?r:{...r,head_branch:'main'});
  await reject('actions/runs/108',r=>r.jobs?r:{...r,head_repository:{id:71,full_name:renamed}});
  await reject('actions/runs/109',r=>r.jobs?r:{...r,workflow_id:31});
  await reject('actions/runs/109/jobs',r=>({...r,jobs:r.jobs.map(j=>({...j,conclusion:'skipped'}))}));
  await reject('actions/workflows/ci.yml/runs',()=>{throw Error('offline');});
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[push(next.head_sha,7),run]),{rename:'forward'}));
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[push('a'.repeat(40),9),run]),{rename:'forward'}));
  assert.deepEqual(readFileSync(pin),before);
  assert.equal((await syncBaseline(root,repositoryActions(renamed,[next,run]),{rename:'forward'})).sha,next.head_sha);
});

test('repository rename refuses an unpinned branch, unrelated origin, changed checkout, or damaged failure ledger',async t=>{
  const {root,git,file,home,run,pin,put}=await renameFixture(t);
  const request={rename:'forward'};
  const before=readFileSync(pin);
  git('switch','-qc','unpinned');
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[push(run.head_sha,8,'unpinned')]),request));
  git('switch','-q','feature');
  git('remote','set-url','origin',remoteUrl('someone/apitern'));
  await assert.rejects(syncBaseline(root,repositoryActions('someone/apitern',[run]),request));
  git('remote','set-url','origin',remoteUrl(renamed));
  const forged=JSON.parse(before);
  forged.value.repoId=999;
  writeFileSync(pin,JSON.stringify(forged));
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[run]),request),/基线/);
  writeFileSync(pin,before);
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[run],(path,value)=>{
    if(path==='repository'){git('add',file);git('commit','-qm','concurrent edit');}
    return value;
  }),request));
  assert.deepEqual(readFileSync(pin),before);
  const failed=git('rev-parse','HEAD');
  const receipt='local/affected/ci-retest-'+failed+'-'+hash('feature')+'.json';
  put(receipt,JSON.stringify({heads:[failed],compared:true,reportStatus:'passed',branch:'other',failures:[file]}));
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[run]),request),/失败记录/);
  rmSync(join(root,receipt));
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[run],(path,value)=>{
    if(path==='repository')change(home,db=>recordFailures(db,'feature',failed,[file]));
    return value;
  }),request),/失败记录/);
  const registry=join(lineage(home),'index.json');
  writeFileSync(registry,JSON.stringify({...epochs(home),ciRetests:{[hash('feature')]:{[git('rev-parse','HEAD')]:null}}}));
  await assert.rejects(syncBaseline(root,repositoryActions(renamed,[run]),request));
  assert.deepEqual(readFileSync(pin),before);
});

test('repository rename command accepts the explicit flag and never follows an old-address redirect',async t=>{
  const {root,git,run}=await renameFixture(t);
  copyFileSync(new URL('../affected-baseline.mjs',import.meta.url),join(root,'scripts/affected-baseline.mjs'));
  for (const [project,previous,flag] of [[renamed,former,'--rename'],[former,renamed,'--rollback-rename']]) {
    git('remote','set-url','origin',remoteUrl(project));
    const api=repositoryActions(project,[run]);
    const records={};
    for(const path of ['', 'actions/workflows/ci.yml','actions/runs/108','actions/runs/108/jobs?filter=latest&per_page=100',
      'actions/workflows/ci.yml/runs?branch=feature&event=push&status=success&per_page=100&page=1']) {
      records['https://api.github.com/repos/'+project+(path?'/'+path:'')]=await api(project,path);
    }
    const script=`
    const replies=${JSON.stringify(records)};
    globalThis.fetch=async(url,{redirect})=>{
      if(url==='https://api.github.com/repos/${previous}'&&redirect==='manual')
        return new Response(null,{status:301,headers:{location:'https://api.github.com/repositories/70'}});
      if(!Object.hasOwn(replies,url)||redirect!=='error')throw Error('Unexpected API request');
      return Response.json(replies[url]);
    };
    process.argv=[process.execPath,'scripts/affected-baseline.mjs','--sync','${flag}'];
    await import('./scripts/affected-baseline.mjs');
  `;
    const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('GIT_')&&name!=='GH_TOKEN'));
    const result=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:root,encoding:'utf8',env,windowsHide:true});
    assert.equal(result.status,0,result.stderr);
    assert.equal(JSON.parse(result.stdout).baseline.project,project);
  }
});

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
