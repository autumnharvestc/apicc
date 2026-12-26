import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,rmdirSync,openSync,closeSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import * as scheduler from '../lib/affected/batches.mjs';
import {jobs} from '../lib/affected/plan.mjs';
import {fixture} from './affected-fixture.mjs';
import {spawn} from 'node:child_process';

// The checkouts and synthetic host are shared until the last runner exits.
// A blocked waiter can finish before the owner has reported its original error.
async function collectReports(runners) {
  const results=await Promise.allSettled(runners);
  const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
  if(errors.length) throw new AggregateError(errors,errors.map(e=>e.message).join('\n'));
  return results.map(r=>r.value);
}

test('registered resources and original limits control admission; a verification with no work needs no machine slot',()=>{
  const heavy=(files,all=false)=>scheduler.heavy({tests:Object.fromEntries(files.map(f=>[f,[]])),allAffected:all,
    checks:[{tool:'node',args:['--test',...files]}],reusedChecks:[]});
  for(const [suffix,size] of [['.ts',40],['.java',12]]) {
    const files=Array.from({length:size},(_,i)=>i+suffix);
    assert.equal(heavy(files),false);
    assert.equal(heavy([...files,'more'+suffix]),true);
    assert.equal(heavy(files,true),true);
  }
  assert.equal(heavy(['apps/runner-agent/tests/f7d-acceptance.test.ts']),true);
  assert.equal(scheduler.heavy({allAffected:true,tests:{},checks:[],reusedChecks:[]}),false);
});
test('explicit replacement, ordered waiting, cleanup quarantine and timeout never steal an active slot',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-queue-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const request=(tree,extra={})=>scheduler.acquire({dir,tree,heavy:true,id:randomUUID(),chain:tree,...extra});
  const first=await request('worktree1');
  t.after(()=>first.close());
  const side=await request('worktree2',{heavy:false});
  await side.close();
  await assert.rejects(request('worktree2',{timeout:60}),/超时/);
  const controller=new AbortController();
  const waiting=request('worktree3',{signal:controller.signal});
  controller.abort();
  await assert.rejects(waiting,/取消/);
  const replacement=request('worktree1',{replace:first.id});
  await new Promise(r=>setTimeout(r,150));
  assert.equal(first.cancelled(),'superseded');
  await first.close();
  const winner=await replacement;
  await winner.close({quarantine:true});
  await assert.rejects(request('worktree1',{timeout:50}),/隔离|超时/);
});
test('a child registration waits for the queue reader to release its ticket',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-ticket-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const id=randomUUID(),path=join(dir,id+'.ticket'),gate=join(dir,'gate');
  const lease=await scheduler.acquire({dir,id,tree:'test',heavy:true});
  try {
    await lease.update({starting:true});
    // Model another queue reader. Windows rejects replacement of this open file.
    mkdirSync(gate);
    const fd=openSync(path,'r');
    let update;
    try {
      update=lease.update({starting:false,child:process.pid});
      assert.equal(JSON.parse(readFileSync(path,'utf8')).starting,true);
    } finally {
      closeSync(fd);
      rmdirSync(gate);
    }
    await update;
    const ticket=JSON.parse(readFileSync(path,'utf8'));
    assert.equal(ticket.child,process.pid);
    assert.equal(ticket.sequence,lease.info.sequence);
    await lease.update({child:null});
  } finally {await lease.close();}
});

test('a registration failure drains the live child and fails the batch before the next launch',async()=>{
  let count=0,closed=false,drained,result;
  let starting=false;
  const lease={cancelled:()=>false,dirty:()=>starting,update:async patch=>{
    if(patch.child) throw Error('registration failed');
    if(!patch.starting) assert.equal(closed,true);
    starting=patch.starting;
  }};
  const start=()=>{
    count++;
    const child=spawn(process.execPath,['-e','process.stdin.resume()'],{windowsHide:true});
    drained=new Promise(done=>child.once('close',()=>{closed=true;done();}));
    child.stdin.end();
    return child;
  };
  const step={tool:'node',args:['--test']};
  try {
    const failed=await scheduler.supervisedChecks([step,step],async()=>{
      result=await scheduler.runChild(start,lease);
      assert.equal(closed,true);
      return result;
    },lease);
    assert.equal(failed,true);
    assert.equal(count,1);
    assert.equal(starting,false);
    assert.equal(result.status,0);
    assert.match(result.error.message,/registration failed/);
  } finally {await drained;}
});

test('runner teardown waits for the owner and retains both the owner and waiter failures',async()=>{
  let rejectOwner;
  const owner=new Promise((_,reject)=>{rejectOwner=reject;});
  const result=collectReports([owner,Promise.reject(Error('blocked waiter'))]);
  const checked=assert.rejects(result,error=>error instanceof AggregateError&&
    error.errors.length===2&&/owner failed/.test(error.message)&&/blocked waiter/.test(error.message));
  await new Promise(resolve=>setImmediate(resolve));
  rejectOwner(Error('owner failed'));
  await checked;
});

test('a cleanup failure does not replace the PID registration error',async()=>{
  const lease={update:async patch=>{
    if(patch.child) throw Error('PID registration');
    if(!patch.starting) throw Error('ticket cleanup');
  }};
  await assert.rejects(scheduler.runChild(()=>spawn(process.execPath,['-e','void 0'],{windowsHide:true}),lease),
    error=>error instanceof AggregateError&&/PID registration.*ticket cleanup/.test(error.message));
});

test('stable risk ordering keeps identical batches and preserves producer order',()=>{
  const files=['packages/plugin-sdk/tests/a.test.ts','apps/desktop/tests/main/online/execution.test.ts'];
  const p={tests:Object.fromEntries(files.map(f=>[f,[]])),changes:files,modules:['packages/plugin-sdk','apps/desktop']};
  const before=jobs(p);
  const after=jobs({...p,orderVersion:1});
  assert.deepEqual(before.filter(x=>!scheduler.isTestBatch(x)),after.filter(x=>!scheduler.isTestBatch(x)));
  assert.deepEqual(after.filter(scheduler.isTestBatch).map(x=>x.args.at(-1)),[files[1],files[0]]);
  assert.deepEqual(before.map(x=>JSON.stringify(x)).sort(),after.map(x=>JSON.stringify(x)).sort());
});
test('two wrappers and a direct runner in two worktrees and another clone serialize real heavy launches', async t=>{
  const {dir,root,file,git,put,install,base}=fixture(t);
  const events=join(dir,'events');
  put(file,"import test from 'node:test'; import {appendFileSync} from 'node:fs'; test('time',async()=>{ const start=Date.now(); await new Promise(r=>setTimeout(r,350)); appendFileSync("+JSON.stringify(events)+",start+','+Date.now()+'\\n') });");
  git('add',file);git('commit','-qm','probe');
  const two=join(dir,'worktree'),three=join(dir,'clone');
  git('worktree','add','--quiet','--detach',two,'HEAD');
  git('clone','--quiet','--no-hardlinks',root,three);
  install(two);install(three);
  const run=(cwd,ps)=>new Promise((ok,no)=>{
    const wrapper=ps&&process.platform==='win32';
    const child=spawn(wrapper?'pwsh':process.execPath,wrapper?['-NoProfile','-File','scripts/test-affected.ps1','-Base',base,'-AllAffected','-Json']:
      ['scripts/test-affected.mjs','--base',base,'--all-affected','--json'],{cwd,env:{...process.env,NODE_TEST_CONTEXT:undefined,APICC_AFFECTED_REUSE:undefined},windowsHide:true});
    let out='',err='';
    child.stdout.on('data',v=>out+=v);child.stderr.on('data',v=>err+=v);
    child.on('error',no);
    child.on('close',status=>{if(status!==0) no(Error(err.slice(-1200)));else ok(out);});
  }).then(JSON.parse);
  const reports=await collectReports([run(root,true),run(two,false),run(three,true)]);
  const spans=readFileSync(events,'utf8').trim().split('\n').map(row=>row.split(',').map(Number)).sort((a,b)=>a[0]-b[0]);
  assert.equal(spans.length,3);
  assert.ok(spans[1][0]>=spans[0][1]&&spans[2][0]>=spans[1][1]);
  assert.ok(reports.every(r=>r.queue.heavy&&r.queue.acquiredAt>=r.queue.queuedAt));
  assert.equal(new Set(reports.map(r=>r.queue.sequence)).size,3);
});

test('ordinary callers with identical extras join a successful in-flight check but Fresh runs independently',async t=>{
  const {dir,root,base,file,code,put,count}=fixture(t);
  put(file,code+"test('hold',()=>new Promise(ok=>setTimeout(ok,1200)));");
  const start=(...flags)=>new Promise((resolve,reject)=>{
    const proc=spawn(process.execPath,['scripts/test-affected.mjs','--base',base,'--json','--extra',file,...flags],
      {cwd:root,windowsHide:true,env:{...process.env,NODE_TEST_CONTEXT:undefined,APICC_AFFECTED_REUSE:undefined}});
    let out='',err='';
    proc.stdout.on('data',v=>out+=v);proc.stderr.on('data',v=>err+=v);
    proc.on('error',reject);
    proc.on('close',status=>status===0?resolve(out):reject(Error(err)));
  }).then(JSON.parse);
  const pair=await collectReports([start(),start()]);
  assert.deepEqual(pair.map(r=>r.status).sort(),['joined','passed']);
  assert.equal(count(),1);
  const joined=pair.find(r=>r.status==='joined');
  assert.equal(joined.queue.id,joined.id);
  assert.equal(joined.reused,pair.find(r=>r.status==='passed').id);
  assert.equal((await start('--fresh')).status,'passed');
  assert.equal(count(),2);
});
test('a superseded job never dispatches its next command, even if the first returned success', async()=>{
  let active=true,calls=0;
  const lease={update(){},cancelled:()=>active?null:'superseded'};
  const task={tool:'node',args:['--test','t.mjs']};
  await scheduler.supervisedChecks([task,task], async()=>{calls++;active=false;return {status:0};},lease);
  assert.equal(calls,1);
});

test('Quick accounts for pending files and real stress workers, without treating the cap as a smaller request',()=>{
  const quick={checks:[{tool:'node',args:['--test']}],reusedChecks:[],tests:{},pending:{}};
  for(let i=0;i<41;i++) (i<16?quick.tests:quick.pending)[i+'.ts']=[];
  assert.equal(scheduler.heavy(quick),true);
  assert.equal(scheduler.heavy({...quick,tests:{'packages/execution/tests/stress.test.ts':[]},pending:{}}),true);
});
test('abnormal exit keeps a quarantine until the owner can prove cleanup',async()=>{
  let child=3;
  const lease={cancelled:()=>false,update:patch=>{if('child' in patch)child=patch.child;}};
  assert.equal(await scheduler.supervisedChecks([{tool:'node',args:['--test']}],async()=>({status:null,signal:'SIGINT'}),lease),true);
  assert.equal(child,3);
});

test('a missing executable fails without quarantining a host that never spawned it', async()=>{
  let starting=false;
  const lease={cancelled:()=>false,update:patch=>{starting=patch.starting;}};
  const failed=await scheduler.supervisedChecks([{tool:'docker',args:[]}],async()=>({status:null,started:false,error:Error('ENOENT')}),lease);
  assert.equal(failed,true);
  assert.equal(starting,false);
});

test('stale heartbeat and PID reuse cannot steal a live lease; dead parents leave child uncertainty quarantined',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-lease-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const id=randomUUID(),tree='repo',path=join(dir,id+'.ticket');
  writeFileSync(join(dir,'sequence'),'1');
  const old={id,tree,state:'running',heavy:true,sequence:1,pid:process.pid,processStart:0,heartbeat:1};
  const put=p=>writeFileSync(path,JSON.stringify({...old,...p}));
  const request=()=>scheduler.acquire({dir,tree,heavy:true,id:randomUUID(),timeout:60});
  put({});
  await assert.rejects(request(),/超时/);
  // A reaped direct child is a real, no-longer-owned process.
  const dead=spawn(process.execPath,['-e','void 0'],{windowsHide:true});
  await new Promise(ok=>dead.once('close',ok));
  put({pid:dead.pid,child:process.pid});
  await assert.rejects(request(),/隔离/);
  put({pid:dead.pid});
  const lease=await request();
  await lease.close();
});
test('a queued replacement stops its predecessor without stealing a different chain',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-replace-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const request=(args={})=>scheduler.acquire({dir,tree:'A',chain:'A',heavy:true,id:randomUUID(),timeout:4000,...args});
  const active=await request({tree:'B',chain:'B'});
  t.after(()=>active.close());
  const queued=randomUUID();
  let ready;
  const pending=new Promise(ok=>ready=ok);
  const wait=request({id:queued,log:ready});
  await pending;
  await assert.rejects(request({replace:active.id}),/替代关系/);
  const winner=request({replace:queued});
  await assert.rejects(wait,e=>e.queueStatus==='superseded');
  assert.equal(active.cancelled(),null);
  await active.close();
  await (await winner).close();
});

test('a rejected artifact before starting a process does not orphan the host lease',async()=>{
  const {supervisedChecks}=await import('../lib/affected/batches.mjs');
  let patch={};
  const lease={cancelled:()=>false,update:v=>Object.assign(patch,v)};
  await assert.rejects(supervisedChecks([{}],async()=>{throw Error('artifact');},lease),/artifact/);
  assert.ok(!patch.starting&&!patch.child);
});

test('repair gate prioritizes last failure over other work and fails closed on a deleted member',async()=>{
  const {orderChecks}=await import('../lib/affected/batches.mjs');
  const {plan}=await import('../lib/affected/plan.mjs');
  const f='scripts/tests/requirements.test.mjs',b='scripts/tests/affected.test.mjs';
  const make=file=>({tool:'node',args:['--test',file]});
  const planned=plan({root:process.cwd(),files:[f,b],changes:[b],localFailures:[f]});
  assert.deepEqual(Object.keys(planned.tests).sort(),[b,f]);
  assert.deepEqual(orderChecks([make(b),make(f)],{...planned,localFailures:[f]}),[make(f),make(b)]);
  assert.ok(plan({root:process.cwd(),files:[b],changes:[],localFailures:[f]}).gaps.some(s=>s.includes(f)));
});

test('runner preflight requires a fresh callback from the pinned container and a local receipt',async()=>{
  const {preflight}=await import('../lib/affected/acceptance.mjs');
  const probe=async (_image,url)=>{const response=await fetch(url);return {status:response.status===204?0:1};};
  const image='sha256:'+'1'.repeat(64);
  const ok=await preflight(image,probe,'127.0.0.1');
  assert.equal(ok.received,2);
  await assert.rejects(preflight(image,async()=>({status:0}),'127.0.0.1'),/未收到/);
  await assert.rejects(preflight(image,async()=>({status:1}),'127.0.0.1'),/互通/);
  await assert.rejects(preflight('moving-tag',probe,'127.0.0.1'),/镜像/);
});


test('resource class partitions ordinary UI, real stress and unknown tests without moving case ownership',async()=>{
  const {workerPolicy,chooseWorkers,workload}=await import('../lib/affected/workers.mjs');
  const ui='apps/desktop/tests/renderer/components/a.test.ts';
  const heavy='apps/desktop/tests/main/online/execution.test.ts';
  const unknown='apps/desktop/tests/future/x.test.ts';
  const files=[ui,heavy,unknown];
  const policy=workerPolicy({});
  const p={modules:['apps/desktop'],changes:files,tests:Object.fromEntries(files.map(f=>[f,[]])),orderVersion:3,workerPolicy:policy};
  const checks=jobs(p).filter(s=>s.args[0]==='scripts/lib/affected/vitest.mjs');
  assert.deepEqual(checks.flatMap(s=>s.args.slice(2)).sort(),files.sort());
  assert.equal(checks.find(s=>s.args.includes(heavy)).env.APICC_BATCH_WORKERS,'1');
  assert.equal(checks.find(s=>s.args.includes(ui)).env.APICC_BATCH_WORKERS,'2');
  assert.equal(checks.find(s=>s.args.includes(unknown)).env.APICC_BATCH_WORKERS,'1');
  assert.equal(workload('packages/cli/tests/stress-subprocess.test.ts'),'exclusive');
  assert.equal(workload('packages/execution/tests/sourceHost/gitSsh.test.ts'),'exclusive');
  for(const env of [{APICC_AFFECTED_VITEST_WORKERS:'1'},{VITEST_MAX_WORKERS:'1'},{APICC_AFFECTED_SCHEDULE:'serial'}])
    assert.equal(chooseWorkers('ordinary',workerPolicy(env)),1);
  const cap=workerPolicy({APICC_AFFECTED_ORDINARY_WORKERS:'4'});
  assert.equal(chooseWorkers('ordinary',cap),4);
  assert.equal(chooseWorkers('exclusive',cap),1);
  assert.throws(()=>workerPolicy({APICC_AFFECTED_ORDINARY_WORKERS:'99'}));
});

test('admission reacts to memory, processor and disk pressure without disabling work',async()=>{
  const {admit}=await import('../lib/affected/workers.mjs');
  const ample={cpu:16,free:12*2**30,disk:50*2**30,busy:0.15};
  assert.equal(admit(4,ample).workers,4);
  for(const patch of [{busy:0.98},{cpu:1},{free:900*2**20},{disk:600*2**20},{free:null}]){
    const result=admit(4,{...ample,...patch});
    assert.ok(result.reason);
    assert.ok(result.workers<=1);
  }
  assert.equal(admit(2,{...ample,disk:0}).blocked,true);
});

test('a downshift cannot close a previous two-worker regression or create a conflicting one-worker record',async()=>{
  const {admit,configureWorkers}=await import('../lib/affected/workers.mjs');
  assert.equal(admit(2,{free:2**30,cpu:8,disk:3*2**30,busy:0.95},true).blocked,true);
  assert.equal(admit(2,{free:12*2**30,cpu:8,disk:3*2**30,busy:0.3},true).workers,2);
  assert.equal(configureWorkers({APICC_AFFECTED_SCHEDULE:'serial'}),1);
  const file='packages/execution/tests/sourceHost/gitHttps.test.ts';
  const subject={checks:[{tool:'node',args:['scripts/lib/affected/vitest.mjs','packages/execution',file],
    env:{APICC_BATCH_GROUP:'exclusive'}}],reusedChecks:[],tests:{[file]:[]}};
  assert.equal(scheduler.heavy(subject),true);
});
