import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,rmdirSync,openSync,closeSync,existsSync} from 'node:fs';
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

test('parallel admission preserves ready dependencies, mandatory gates, exclusive leases and stable identities',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const steps=[{tool:'pnpm',args:['-C','packages/core','build']},...
    ['a','b','c'].map(f=>({tool:'node',args:['scripts/lib/affected/vitest.mjs','packages/core',f],env:{APICC_BATCH_GROUP:'ordinary',APICC_BATCH_WORKERS:'2'}})),
    {tool:'mvn',args:['-Dtest=SomeTest','test']},{tool:'mvn',args:['-Dtest=OtherTest','test']}];
  const plan={checks:steps,proofPlan:steps.map((_,i)=>({dependencies:i?[0]:[]})),forcedChecks:[0],workerPolicy:{schedule:'auto'}};
  const starts=[],active=new Set();
  let peak=0;
  const lease={cancelled:()=>false,child:id=>({id})};
  const result=await dispatch(steps,plan,async(step,slot)=>{
    const i=steps.indexOf(step);
    assert.equal(slot.id,i);
    assert.equal(active.has(0),false);
    if(i>=4)assert.ok(!active.has(4)&&!active.has(5));
    active.add(i);
    starts.push(i);
    peak=Math.max(peak,active.size);
    await new Promise(resolve=>setTimeout(resolve,i===1?35:10));
    active.delete(i);
    return {status:0};
  },lease,()=>({cpu:8,free:12*2**30,disk:30*2**30,busy:0.2}));
  assert.equal(result,false);
  assert.equal(starts[0],0);
  assert.deepEqual(starts.sort(),[0,1,2,3,4,5]);
  assert.ok(peak>=2&&peak<=3);
  assert.equal(active.size,0);
  assert.equal(plan.scheduling.peak,peak);
});

test('parallel collection drains children before abort and distinguishes failed from incomplete',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  for(const mode of ['collect','stop','gap','abort','signal','throw','cycle']){
    const steps=['a','b','c'].map(f=>({tool:'node',args:['scripts/lib/affected/vitest.mjs','packages/core',f],env:{APICC_BATCH_GROUP:'ordinary',APICC_BATCH_WORKERS:'2'}}));
    const plan={checks:steps,proofPlan:steps.map(()=>({dependencies:mode==='cycle'?[1]:[]})),forcedChecks:[],workerPolicy:{schedule:'auto'},stopOnFailure:mode==='stop'};
    let cancelled=false;
    const done=[],start=[];
    const run=()=>dispatch(steps,plan,async step=>{
      const i=steps.indexOf(step);
      start.push(i);
      await new Promise(resolve=>setTimeout(resolve,i===1?50:5));
      done.push(i);
      if(i)return {status:0};
      if(mode==='throw')throw Error('register');
      if(mode==='abort')cancelled=true;
      if(mode==='signal')return {status:null,signal:'SIGTERM'};
      if(mode==='gap')return {status:0,stop:true};
      return {status:1};
    },{cancelled:()=>cancelled,child:()=>({})},()=>({cpu:6,free:12*2**30,disk:30*2**30,busy:0.2}));
    if(mode==='throw'||mode==='cycle')await assert.rejects(run,mode==='throw'?/register/:/依赖/);
    else assert.equal(await run(),mode!=='gap',mode);
    assert.equal(start.length,mode==='collect'?3:mode==='cycle'?0:2,mode);
    assert.deepEqual(done.sort(),start.sort());
  }
});

test('a zero-exit proof gap blocks final verification of an unstarted build without claiming a failed command',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const checks=[{tool:'node',args:['--test','repair.test.mjs']},{tool:'pnpm',args:['-C','apps/runner-agent','build']}];
  for(const [result,failed,blocked,pending] of [
    [{status:0,stop:true},false,1,[1]],
    [{status:1,stop:true},true,0,[1]],
    [{status:0},false,0,[]],
  ]){
    const plan={checks,forcedChecks:[0],blocked:[],proofPlan:[{dependencies:[]},{dependencies:[],output:'apps/runner-agent/dist'}]};
    const actual=await dispatch(checks,plan,async step=>step===checks[0]?result:{status:0},
      {cancelled:()=>false,child:()=>({})},()=>({cpu:6,free:12*2**30,disk:30*2**30,busy:0.2}));
    assert.equal(actual,failed);
    assert.deepEqual(plan.scheduling.pending,pending);
    assert.equal(plan.blocked.length,blocked);
  }
});

test('one exited command cannot clear another registered child in the same machine ticket',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-members-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const id=randomUUID();
  const lease=await scheduler.acquire({dir,id,heavy:true,tree:'project'});
  try {
    const a=lease.child(2),b=lease.child(5);
    await Promise.all([a.update({starting:true}),b.update({starting:true})]);
    await a.update({starting:false,child:process.pid});
    await b.update({starting:false,child:process.pid});
    await b.update({starting:false,child:null});
    assert.equal(lease.dirty(),true);
    assert.equal(a.dirty(),true);
    assert.equal(b.dirty(),false);
    assert.equal(JSON.parse(readFileSync(join(dir,id+'.ticket'),'utf8')).children[2].child,process.pid);
    await a.update({starting:false,child:null});
    assert.equal(lease.dirty(),false);
  } finally {await lease.close();}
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

test('mutating a mounted product after admission fails the consumer check',async t=>{
  const {product,checkInputs}=await import('../lib/affected/proof-plan.mjs');
  const root=mkdtempSync(join(tmpdir(),'apicc-mount-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'dist'));
  const path=join(root,'dist','main.js');
  writeFileSync(path,'expected');
  const commands=[{output:'dist'},{dependencies:[0]}];
  const rows=new Map([[0,{builtHash:product(join(root,'dist')).hash}]]);
  checkInputs(root,commands[1],commands,rows);
  writeFileSync(path,'different');
  assert.throws(()=>checkInputs(root,commands[1],commands,rows),/制品/);
});

test('first admission cannot exceed capacity and known failures start ahead of unrelated work',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const steps=['unrelated','required'].map(f=>({tool:'node',args:['scripts/lib/affected/vitest.mjs','packages/core',f],env:{APICC_BATCH_GROUP:'ordinary',APICC_BATCH_WORKERS:'2'}}));
  const plan={checks:steps,proofPlan:steps.map(()=>({dependencies:[]})),forcedChecks:[1],workerPolicy:{schedule:'auto'},blocked:[]};
  const seen=[];
  const run=cpu=>dispatch(steps,plan,async step=>{seen.push(steps.indexOf(step));return {status:0};},
    {cancelled:()=>false,child:()=>({})},()=>({cpu,free:12*2**30,disk:30*2**30,busy:0.2}));
  await run(2);
  assert.equal(plan.blocked.length,1);
  assert.deepEqual(seen,[]);
  plan.blocked=[];
  await run(6);
  assert.deepEqual(seen,[1,0]);
});

test('descendant observation tracks a child tree until physical exit without killing unrelated processes',async()=>{
  const {childrenOf}=await import('../lib/affected/descendants.mjs');
  const p=spawn(process.execPath,['-e','process.stdin.resume()'],{windowsHide:true,stdio:['pipe','ignore','ignore']});
  const closed=new Promise(resolve=>p.once('close',resolve));
  try {assert.ok((await childrenOf([process.pid])).includes(p.pid));}
  finally {p.stdin.end();await closed;}
  assert.ok(!(await childrenOf([process.pid])).includes(p.pid));
});

test('short-lived launcher cannot release the job before an independent grandchild exits',async t=>{
  const {contained}=await import('../lib/affected/descendants.mjs');
  if(!['win32','linux'].includes(process.platform)) {
    assert.throws(()=>contained(process.execPath,[]),/不能核实/);
    return;
  }
  const dir=mkdtempSync(join(tmpdir(),'apicc-family-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const marker=join(dir,'done');
  const child="setTimeout(()=>require('node:fs').writeFileSync("+JSON.stringify(marker)+",'done'),400)";
  const script="require('node:child_process').spawn(process.execPath,['-e',"+JSON.stringify(child)+"],{detached:true,windowsHide:true,stdio:'ignore'}).unref()";
  const family=contained(process.execPath,['-e',script],true);
  const proc=spawn(family.tool,family.args,{windowsHide:true,stdio:['ignore','inherit','inherit']});
  assert.equal(await new Promise(resolve=>proc.once('close',resolve)),0);
  if(process.platform==='win32'){
    const {settledFamily}=await import('../lib/affected/descendants.mjs');
    const info=settledFamily(family.receipt,proc.pid,0);
    assert.ok(info.total>=3&&info.active===1);
  }
  assert.equal(readFileSync(marker,'utf8'),'done');
});

test('both runner probes bind the desktop output and collaboration binds its runtime and viewer',async()=>{
  const {proofPlan}=await import('../lib/affected/proof-plan.mjs');
  const build=(pkg,task='build')=>({tool:'pnpm',args:['-C','apps/'+pkg,task]});
  const probe=file=>({tool:'node',args:['scripts/lib/affected/vitest.mjs','apps/runner-agent','apps/runner-agent/tests/'+file+'.test.ts']});
  const steps=[build('desktop','build:electron'),build('share-viewer'),build('collaboration-runtime'),probe('e2e-server'),probe('f7f-acceptance')];
  const keys=proofPlan({entries:{},identity:{}},steps);
  assert.ok(keys[3].dependencies.includes(0));
  assert.deepEqual(keys[4].dependencies,[0,1,2]);
});

test('independent verified build outputs are ready together, consumers wait and unknown producers remain barriers',async()=>{
  const {dependencyGraph}=await import('../lib/affected/dispatch.mjs');
  const {proofPlan}=await import('../lib/affected/proof-plan.mjs');
  const build=(pkg,task='build')=>({tool:'pnpm',args:['-C',pkg,task]});
  const checks=[build('packages/plugin-sdk'),build('packages/core'),build('packages/execution'),
    build('apps/share-viewer'),build('apps/runner-agent'),build('apps/runner-agent','typecheck'),
    build('packages/new-package'),build('packages/cli')];
  const p={checks,proofPlan:proofPlan({identity:{},entries:{}},checks),workerPolicy:{schedule:'auto'}};
  const graph=dependencyGraph(checks,p);
  assert.deepEqual([...graph.get(3).deps],[0,1]);
  assert.deepEqual([...graph.get(4).deps],[0,1,2]);
  assert.ok(graph.get(5).deps.has(4));
  assert.ok(graph.get(6).exclusive);
  assert.ok(graph.get(7).deps.has(6));
  assert.ok(!graph.get(4).locks.some(k=>graph.get(3).locks.includes(k)));
  assert.ok(graph.get(5).locks.some(k=>graph.get(4).locks.includes(k)));
  p.workerPolicy.schedule='serial';
  assert.ok([...dependencyGraph(checks,p).values()].every(s=>s.exclusive));
});


test('one desktop test with concurrent build prerequisites reserves the heavy host and cannot downsize a compiler',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const steps=['packages/execution','apps/share-viewer'].map(pkg=>({tool:'pnpm',args:['-C',pkg,'build']}));
  const plan={checks:steps,proofPlan:steps.map(()=>({dependencies:[]})),forcedChecks:[],workerPolicy:{schedule:'auto'},blocked:[],
    tests:{'apps/desktop/tests/renderer/components/a.test.ts':[]},reusedChecks:[]};
  assert.equal(scheduler.heavy(plan),true);
  let started=0;
  await dispatch(steps,plan,async()=>{started++;return {status:0};},{cancelled:()=>false,child:()=>({})},
    ()=>({cpu:8,free:20*2**30,disk:8*2**30,busy:.98}),async()=>{});
  assert.equal(plan.scheduling.capacitySamples,60);
  assert.equal(started,0);
  assert.equal(plan.blocked.length,1);
});


test('a renderer or API helper that starts real processes cannot borrow the ordinary group',async t=>{
  const root=mkdtempSync(join(tmpdir(),'apicc-workloads-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {mkdirSync}=await import('node:fs');
  const dir='apps/admin-web/tests';
  mkdirSync(join(root,dir),{recursive:true});
  const caller=dir+'/client.test.ts',helper=dir+'/transport.ts',other=dir+'/pure.test.ts';
  writeFileSync(join(root,caller),"import './transport.js'");
  writeFileSync(join(root,helper),"import {createServer} from 'node:http'");
  writeFileSync(join(root,other),'export const value=1');
  const {processMembers}=await import('../lib/affected/graph.mjs');
  assert.deepEqual(processMembers(root,[caller,helper,other],[caller,other]),[caller]);
});


test('heartbeat boundary and queue conflicts have an exhaustive deterministic matrix',async()=>{
  const {leaseDecision,conflicts}=await import('../lib/affected/coordinator.mjs');
  for(const delta of [-1,0,29999,30000,30001])
    for(const running of [false,true])
      for(const state of ['running','waiting','publishing','quarantine'])
        for(const refs of [{},{starting:true},{child:10},{children:{9:{child:23}}}]){
          const old=delta>30000&&!running&&state!=='quarantine';
          const expected=old?(Object.keys(refs).length?'quarantine':'abandon'):'keep';
          assert.equal(leaseDecision({state,...refs,heartbeat:101},101+delta,()=>running),expected);
        }
  for(const same of [false,true])for(const a of [false,true])for(const b of [false,true])
    assert.equal(conflicts({tree:'left',heavy:a},{tree:same?'left':'right',heavy:b}),same||a&&b);
});


test('native job accounting survives PID recycling and missing or conflicting proof stays quarantined',async t=>{
  const {settledFamily}=await import('../lib/affected/descendants.mjs');
  const path=mkdtempSync(join(tmpdir(),'apicc-accounting-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  const receipt=join(path,'status');
  const proof={active:1,total:73,launcher:101,child:102,code:0,pids:[102,process.pid]};
  assert.throws(()=>settledFamily(receipt,101,0));
  for(const patch of [{active:2},{launcher:103},{code:1},{child:0},{total:0},{pids:[]}]){
    writeFileSync(receipt,JSON.stringify({...proof,...patch}));
    assert.throws(()=>settledFamily(receipt,101,0));
  }
  writeFileSync(receipt,JSON.stringify(proof));
  assert.deepEqual(settledFamily(receipt,101,0),proof);
  assert.equal(existsSync(receipt),false);
});


test('supervision retains the owner when runChild exits zero but cannot prove job cleanup',async()=>{
  let paused=false,dirty=false;
  const slot={cancelled:()=>false,dirty:()=>dirty,pause:()=>{paused=true;},
    update:async mark=>{dirty=!!(mark.starting||mark.child);}};
  const never=join(tmpdir(),'apicc-absent-'+randomUUID());
  const result=await scheduler.runChild(
    ()=>spawn(process.execPath,['-e','process.exitCode=0'],{windowsHide:true}),slot,{receipt:never});
  assert.equal(result.status,0);
  assert.ok(paused&&dirty&&result.unconfirmed);
  assert.equal(await scheduler.supervisedChecks([{}],()=>result,slot),true);
  assert.equal(dirty,true);
});


test('Node file concurrency is reserved, reduced on pressure, pinned in the command, and one in serial mode',async()=>{
  const {runtimeStep}=await import('../lib/affected/execution.mjs');
  const {workerPolicy}=await import('../lib/affected/workers.mjs');
  const {commandId,members}=await import('../lib/affected/receipts.mjs');
  const {dependencyGraph}=await import('../lib/affected/dispatch.mjs');
  const files=['affected','affected-delivery','affected-metrics'].map(f=>'scripts/tests/'+f+'.test.mjs');
  const plan=(policy,attempts=[])=>{
    const p={modules:['scripts'],changes:files,tests:Object.fromEntries(files.map(f=>[f,[]])),
      blocked:[],repair:{attempts},orderVersion:3,workerPolicy:policy};
    p.checks=jobs(p);
    p.proofPlan=p.checks.map(()=>({dependencies:[]}));
    return p;
  };
  const parallel=plan({schedule:'auto',node:6});
  const serial=plan(workerPolicy({APICC_AFFECTED_SCHEDULE:'serial'}));
  const a=parallel.checks[0],b=serial.checks[0];
  assert.equal(a.env?.APICC_NODE_TEST_CONCURRENCY,'3');
  assert.equal(b.env?.APICC_NODE_TEST_CONCURRENCY,'1');
  assert.notEqual(commandId(a),commandId(b));
  assert.deepEqual(members(a).sort(),files.sort());
  assert.equal(dependencyGraph([a],parallel).get(0).cost,3);
  assert.equal(scheduler.heavy({...parallel,reusedChecks:[]}),true);
  assert.equal(scheduler.heavy({...parallel,reusedChecks:[{index:0}]}),false);
  assert.equal(dependencyGraph([b],serial).get(0).cost,1);
  assert.ok(runtimeStep('.',tmpdir(),'trial',a,0,2).args.includes('--test-concurrency=2'));
  assert.ok(runtimeStep('.',tmpdir(),'trial',b,0).args.includes('--test-concurrency=1'));
  const attempt={grouped:true,files,workers:2};
  const known={grouped:false,files:files.slice(0,2),workers:1};
  assert.equal(plan({schedule:'auto',node:6},[known]).checks[0].env.APICC_NODE_TEST_CONCURRENCY,'1');
  const single=plan({schedule:'auto',node:6},[{...known,files:[files[0]],workers:3}]);
  assert.equal(single.checks[0].env.APICC_NODE_TEST_CONCURRENCY,'1');
  assert.deepEqual(single.blocked,[]);
  assert.equal(plan({schedule:'auto',node:6},[attempt]).checks[0].env.APICC_NODE_TEST_CONCURRENCY,'2');
  assert.ok(plan({schedule:'serial',node:1},[attempt]).blocked.length);
});

test('independent Git preflight fails before unrelated compilation and never replaces a repair',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const git='packages/execution/tests/sourceHost/gitHttps.test.ts',cli='packages/cli/tests/stress-subprocess.test.ts';
  const p={modules:['packages/cli','packages/execution'],changes:[git,cli],tests:{[git]:[],[cli]:[]},
    orderVersion:3,workerPolicy:{schedule:'auto',ordinary:2},blocked:[],forcedChecks:[]};
  const original=jobs(p),checks=jobs({...p,earlyGit:true});
  const pre=s=>s.args[0]==='scripts/prepare-git-fixture.mjs';
  assert.ok(original.findIndex(pre)>0);
  assert.equal(checks.findIndex(pre),0);
  assert.equal(checks.filter(pre).length,1);
  assert.deepEqual(checks.filter(s=>!pre(s)),original.filter(s=>!pre(s)));
  const repairs=jobs({...p,earlyGit:true,ciFailures:[cli]});
  assert.ok(repairs.findIndex(s=>s.args.includes(cli))<repairs.findIndex(pre));
  const seen=[];
  const plan={...p,checks,proofPlan:checks.map(()=>({dependencies:[]}))};
  const failed=await dispatch(checks,plan,async s=>{seen.push(s);return {status:pre(s)?1:0};},
    {cancelled:()=>false,child:()=>({})},()=>({cpu:8,free:12*2**30,disk:30*2**30,busy:.3}));
  assert.equal(failed,true);
  assert.deepEqual(seen,[checks[0]]);
  assert.equal(plan.scheduling.pending.length,original.length-1);
});

test('each indirect consumer prepares its own Git image on a clean host, once per plan',()=>{
  const added=['packages/execution/tests/sourceHost/process.test.ts',
    'packages/execution/tests/sourceHost/fixtureTopology.test.ts','apps/collaboration-runtime/tests/sync-runtime.test.ts'];
  for(const selected of [...added.map(f=>[f]),added]){
    const p={modules:['packages/execution','apps/collaboration-runtime'],changes:selected,
      tests:Object.fromEntries(selected.map(f=>[f,[]])),orderVersion:3,workerPolicy:{schedule:'auto',ordinary:2},blocked:[]};
    const pre=s=>s.args[0]==='scripts/prepare-git-fixture.mjs';
    assert.equal(jobs(p).filter(pre).length,0);
    const steps=jobs({...p,earlyGit:true});
    assert.equal(steps.filter(pre).length,1);
    assert.equal(steps.findIndex(pre),0);
    for(const name of selected)assert.equal(steps.filter(s=>s.args.includes(name)).length,1);
  }
});

test('optional file groups only recover after two stable idle samples within the shared budget',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  for(const env of [{APICC_NODE_TEST_CONCURRENCY:'6'},{APICC_BATCH_GROUP:'ordinary',APICC_BATCH_WORKERS:'2'}]){
    const cost=Number(env.APICC_NODE_TEST_CONCURRENCY??env.APICC_BATCH_WORKERS);
    for(const mode of ['recover','sustained','last','cancel','disk','memory','missing']){
      const checks=[{tool:'node',args:cost===6?['--test','suite']:['scripts/lib/affected/vitest.mjs','pkg','file'],env}];
      const p={checks,proofPlan:[{dependencies:[]}],forcedChecks:[],workerPolicy:{schedule:'auto'},blocked:[]};
      let waits=0;const seen=[];
      const sample=()=>({cpu:16,free:(mode==='memory'?2.5:20)*2**30,disk:(mode==='disk'?0:12)*2**30,
        busy:mode==='missing'?undefined:((mode==='recover'&&waits>0)||(mode==='last'&&waits===3)) ? 0.3 : 0.99});
      await dispatch(checks,p,async(s,slot,limit)=>{seen.push(limit);return {status:0};},
        {cancelled:()=>mode==='cancel'&&waits>0,child:()=>({})},sample,async ms=>{assert.ok(ms>0&&ms<=1000);waits++;});
      assert.deepEqual(seen,mode==='cancel'||mode==='disk'?[]:[mode==='recover'?cost:1],mode);
      assert.equal(p.scheduling.capacitySamples,waits);
      assert.equal(waits,({recover:2,sustained:3,last:3,cancel:1,disk:0,memory:0,missing:0})[mode],mode);
    }
  }
});

test('startup admission cannot restore a single spike past an assigned budget or a hard limit',async()=>{
  const {startupAdmission}=await import('../lib/affected/dispatch.mjs');
  const low={busy:.99,free:20*2**30,disk:6*2**30,cpu:16};
  for(const mode of ['recover','busy','memory','disk','forced','limited','parallel','cancel','expired','exhausted','choppy','late']){
    const info={capacitySamples:mode==='exhausted'?60:0,capacityWaitMs:mode==='expired'?120000:0,dispatches:mode==='parallel'?[{},{}]:[{}]};
    let wait=0;
    const sample=()=>({...low,free:mode==='memory' ? 0.1*2**30 : low.free,disk:mode==='disk'?0:low.disk,
      busy:mode==='busy'||mode==='late'&&wait<3||mode==='choppy'&&wait===2 ? 0.98 : 0.16});
    const x=await startupAdmission(6,mode==='limited'?1:6,mode==='forced',low,info,
      {cancelled:()=>mode==='cancel'&&wait>0},sample,async()=>{wait++;});
    if(mode==='cancel'){assert.equal(x,null);continue;}
    assert.equal(x.requested,6);
    assert.equal(x.blocked,['memory','disk','forced'].includes(mode),mode);
    if(!x.blocked)assert.equal(x.workers,mode==='recover'?6:1,mode);
    if(['limited','forced','parallel','expired','exhausted'].includes(mode))assert.equal(wait,0,mode);
    if(mode==='recover')assert.equal(info.capacitySamples,2);
    if(['late','busy','choppy'].includes(mode))assert.equal(wait,3);
  }
});


test('an unrelated CPU burst delays admission without losing work or lowering the reservation',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const checks=[{tool:'pnpm',args:['-C','packages/execution','build']}];
  const sample=busy=>({cpu:8,free:20*2**30,disk:8*2**30,busy});
  for(const kind of ['resume','cancel','lowDisk','unknown','quarantine']) {
    let pauses=0,started=0;
    const p={checks,proofPlan:[{dependencies:[]}],forcedChecks:[],workerPolicy:{schedule:'auto'},blocked:[]};
    const slot={cancelled:()=>kind==='cancel'&&pauses>0,child:()=>({})};
    await dispatch(checks,p,async(s,child,cost)=>{assert.equal(cost,2);started++;return {status:0};},slot,
      ()=>kind==='lowDisk'?{...sample(.99),disk:0}:kind==='unknown'?sample(undefined):sample(pauses ? .25 : .99),
      async ms=>{assert.ok(ms>0);pauses++;if(kind==='quarantine')slot.quarantine=true;});
    assert.equal(pauses,['lowDisk','unknown'].includes(kind)?0:1);
    assert.equal(started,kind==='resume'?1:0);
    assert.equal(p.scheduling.pending.length,1-started);
  }
});

test('the CPU resampling allowance is shared by consecutive commands, never reset by a successful launch',async()=>{
  const {dispatch}=await import('../lib/affected/dispatch.mjs');
  const checks=['a','b'].map(name=>({tool:'mvn',args:[name]}));
  const p={checks,proofPlan:checks.map(()=>({dependencies:[]})),forcedChecks:[],workerPolicy:{schedule:'auto'},blocked:[]};
  let attempts=0,started=0;
  await dispatch(checks,p,async()=>{started++;return {status:0};},{cancelled:()=>false,child:()=>({})},
    ()=>({cpu:8,free:20*2**30,disk:8*2**30,busy:attempts===50&&!started ? .20 : .98}),async()=>{attempts++});
  assert.equal(started,1);
  assert.equal(attempts,60);
  assert.equal(p.blocked.length,1);
  assert.deepEqual(p.scheduling.pending,[1]);
});

test('CLI repair runs after its builds but before an unrelated database, image, probe or desktop preparation',()=>{
  const cli='packages/cli/tests/stress-subprocess.test.ts',agent='apps/runner-agent/tests/f7d-acceptance.test.ts';
  const p={modules:['packages/cli','apps/runner-agent'],changes:[cli,agent],tests:{[cli]:[],[agent]:[]},
    orderVersion:3,workerPolicy:{schedule:'auto',ordinary:2},ciFailures:[cli],requiredRetests:[agent,cli],blocked:[]};
  const checks=jobs(p);
  const ix=checks.findIndex(s=>s.args.includes(cli));
  assert.ok(ix>0&&checks.slice(0,ix).some(s=>s.args.includes('packages/cli')&&s.args.includes('build')));
  assert.ok(checks.findIndex(s=>s.tool==='docker')>ix);
  assert.ok(checks.findIndex(s=>s.tool==='mvn')>ix);
  assert.ok(checks.findIndex(s=>s.args.includes(agent))>checks.findIndex(s=>s.tool==='docker'));
  assert.deepEqual(p.requiredRetests,[agent,cli]);
  assert.equal(checks.filter(s=>s.args.includes(agent)).length,1);
  const revoked=jobs({...p,ciFailures:[agent,cli],newCiFailures:[cli]});
  assert.deepEqual(revoked,checks,'rechecking the prior failure cannot move its Docker setup before the new failure');
});

test('new CI feedback precedes an older confirmation even when revocation forces both groups to run again',t=>{
  const {dir,file,git,put,code,execute,count}=fixture(t);
  const earlier='scripts/tests/requirements.test.mjs';
  put(earlier,code);
  git('add','.');git('commit','-qm','two independent checks');
  const head=git('rev-parse','HEAD'),log=join(dir,'ci.log');
  const feedback=(report,failed)=>{
    writeFileSync(log,'git log -1 --format=%H\n'+head+'\nFAIL '+failed);
    assert.deepEqual(execute(['--feedback',log,'--report-id',report.id]).selected,[failed]);
  };
  const args=['--all-affected'];
  feedback(execute(args),earlier);
  const confirmation=execute(args);
  assert.deepEqual(confirmation.ciFailures,[earlier]);
  assert.ok(confirmation.checks[0].args.includes(earlier));
  feedback(confirmation,file);
  const before=count(),check=execute(args);
  assert.deepEqual(check.ciFailures.slice().sort(),[earlier,file].sort());
  assert.deepEqual(check.newCiFailures,[file]);
  assert.deepEqual(check.forcedChecks,[0,1]);
  assert.equal(count()-before,2);
  assert.equal(check.reusedChecks.length,0);
  assert.ok(check.checks[0].args.includes(file),'new failure must precede the invalidated older check');
  assert.ok(check.checks[1].args.includes(earlier));
  assert.deepEqual(check.scheduling.dispatches.map(d=>d.index),[0,1]);
});

test('an imported CI failure of one acceptance path forces the whole private environment group before unrelated work',t=>{
  const {put,git,execute}=fixture(t);
  const files=['apps/runner-agent/tests/e2e-server.test.ts','apps/runner-agent/tests/f7d-acceptance.test.ts',
    'apps/runner-agent/tests/f7f-acceptance.test.ts','packages/cli/tests/f7e-acceptance.test.ts'];
  for(const f of [...files,'packages/cli/tests/not-selected.test.ts'])put(f,'export {};');
  git('add','.');git('commit','-qm','fixture');
  const head=git('rev-parse','HEAD');
  put('local/affected/ci-retest-'+head+'.json',JSON.stringify({compared:true,heads:[head],failures:files.slice(0,1),reportStatus:'passed'}));
  put('scripts/tests/affected-receipts.test.mjs',"import test from 'node:test'; test('other',()=>{});");
  const p=execute(['--base','HEAD','--explain','--all-affected'],{replaceBase:true});
  assert.deepEqual(p.requiredRetests,[...files].sort());
  for(const f of files)assert.ok(p.forcedChecks.some(i=>p.checks[i].args.includes(f)),f);
  assert.equal(p.forcedChecks.some(i=>p.checks[i].args.includes('scripts/tests/affected-receipts.test.mjs')),false);
});
