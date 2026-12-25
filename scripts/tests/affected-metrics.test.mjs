import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {review,verification,profile,volume} from '../lib/affected/metrics.mjs';
import {emitOnce,detail} from '../lib/affected/metrics-store.mjs';

// Tests exercise both modes explicitly inside the isolated test process.
delete process.env.APICC_METRICS;
const minute=60000;
const span=(start,end,phase,owner)=>({start:start*minute,end:end*minute,phase,owner});
const response=(id,amount,kind='work',at=4*minute)=>({id,kind,at,input:amount,cached:0,output:0,thread:1,root:1,model:1,effort:'high'});
test('overlap is counted once, child work, embedded fixes, separate fixes, idle and waits are distinguishable',()=>{
  const tasks=[span(0,10,'dev',1),span(2,7,'review',2),span(4,9,'dev',3)];
  const e=review({tasks,waits:[span(2,6),span(5,9)],responses:[response(1,500)]});
  assert.equal(e.time.active,10*minute);
  assert.equal(e.time.cumulative,20*minute);
  assert.equal(e.time.parallel[3].ms,3*minute);
  assert.equal(e.time.parallel[3].units,500);
  assert.equal(e.time.wait,7*minute);
  const t=review({tasks:[...tasks,span(8,10,'fix',1),span(14,18,'fix',4)]}).time;
  assert.equal(t.cumulative,24*minute);
  assert.equal(t.active,14*minute);
  assert.equal(t.idle,4*minute);
  assert.equal(t.phases.fix,6*minute);
  assert.equal(t.phases.review,5*minute);
});
test('endpoint and commit churn are independent and classification is exclusive',()=>{
  const items=['tests/ab.ts','src/main.ts','docs/intro.md','server/db/migration/V1.sql','ci/app.yml','generated/v.ts'].map(file=>({file,add:4,del:2}));
  const v=volume({net:items,commits:[items.slice(0,3),[...items.slice(2),{file:'src/renamed.ts',rename:true,add:0,del:0}]]});
  assert.equal(v.net.files,6);
  assert.equal(v.churn.files,8);assert.equal(v.churn.renamed,1);
  assert.equal(v.net.add,24);
  assert.deepEqual(Object.values(v.net.categories).map(x=>x.files),[1,1,1,1,1,1]);
});
test('unique usage reconciles cache, reasoning, unknown fields and inherited events',()=>{
  const a={...response(1,100),cached:80,output:12,reasoning:4};
  const {usage:u}=review({responses:[a,{...a,inherited:true},a],cumulative:{input:100,cached:80,output:12}});
  assert.equal(u.units,32);assert.equal(u.cached,80);assert.equal(u.groups[0].units,32);assert.equal(u.reconciled,true);
  assert.equal(review({responses:[a],cumulative:{input:200,cached:80,output:12}}).usage.reconciled,false);
  assert.equal(review({responses:[{...a,input:undefined}]}).usage.units,null);
  assert.equal(review({responses:[a,{...a,output:30}]}).usage.units,null);
  assert.equal(review({responses:[{...a,cached:110}]}).usage.units,null);
  assert.equal(review({}).usage.units,null);
});
test('strict coordination and context thresholds do not double charge the first post-compaction response',()=>{
  const coordination=[...Array.from({length:39},()=>({kind:'message',direction:'out'})),
    {kind:'spawn',started:true},{kind:'followup'},{kind:'followup'},{kind:'list'},{kind:'wait'}];
  const measure=coordination=>review({coordination,responses:[response(1,1e6)]}).coordination;
  assert.equal(measure(coordination).perMillion,44);
  assert.equal(measure(coordination).underTarget,true);
  assert.equal(measure(coordination).started,1);
  assert.equal(measure([...coordination,{kind:'wait'}]).underTarget,false);
  assert.equal(review({coordination,responses:[response(1,0)]}).coordination.perMillion,null);
  const responses=[response(1,930,'work',0),response(2,20,'compact',1),response(3,50,'coordination',2)];
  const c=review({responses}).context;
  assert.equal(c.percent,7);assert.equal(c.restored,50);assert.equal(c.underTarget,true);
  assert.equal(review({responses:[{...responses[0],input:920},{...responses[1],input:30},responses[2]]}).context.underTarget,false);
  assert.equal(review({responses:responses.slice(0,2)}).context.percent,null);
});
test('skills can overlap project reading, only same-condition red/green pairs with real assertions count',()=>{
  const record={root:1,selection:11,condition:22,assertion:33,total:1};
  const a={...record,start:0,end:5,code:1,expectedFailure:true},b={...record,start:8,end:11,code:0};
  const r=review({skills:[{start:0,end:9,mixed:true}],tests:[a,{...b,selection:99},{...b,total:0},b]});
  assert.equal(r.practice.readMs,9);
  assert.equal(r.practice.mixed,1);
  assert.equal(r.practice.pairs,1);
  assert.equal(r.practice.intervals[0],6);
  assert.equal(r.practice.processMs,14);
  assert.equal(r.practice.weak,2);
});
function attempt(start,patch={}) {
  return {start,end:start+100,base:1,candidate:1,complete:false,full:true,heavy:true,queued:5,executed:2,
    failedCommands:2,failedCases:3,notRun:1,firstFailure:start+20,eligible:0,hits:0,...patch};
}
test('validation counters preserve the first failure, queue, supersession, later convergence and explicit refresh',()=>{
  const verified={complete:true,eligible:1,hits:1,failedCommands:0,failedCases:0,notRun:0};
  const stats=verification([attempt(0,{obsoleteAt:75}),attempt(120,{obsoleteAt:180}),attempt(230,verified),
    attempt(350,{...verified,executed:0}),attempt(470,{...verified,fresh:true})]);
  assert.deepEqual(stats.first,{commands:2,cases:3,notRun:1,at:20});
  assert.equal(stats.roundsToCoverage,3);
  assert.equal(stats.obsoleteMs,65);
  assert.equal(stats.waitMs,25);
  assert.equal(stats.peakHeavy,1);
  assert.equal(stats.extraCommands,0);assert.equal(stats.extraRounds,0);assert.equal(stats.forced,1);
  assert.equal(stats.hits,3);assert.equal(stats.eligible,3);
  assert.equal(verification([attempt(0,{failedCases:null})]).first.cases,null);
  assert.equal(verification([attempt(0,verified),attempt(50,verified)]).peakHeavy,2);
});
test('quality, severity, rework, push and CI waits remain separate facts',()=>{
  const d=review({delivery:{request:0,local:40000,remote:55000,transfer:50000,recheck:7000},
    ci:[{kind:'omitted',severity:1,wait:1200,repair:800},{kind:'executed',severity:2,repair:400}]});
  assert.equal(d.push.localMs,40000);assert.equal(d.push.totalMs,55000);
  assert.equal(d.push.ci,'unknown');
  assert.equal(d.quality.repairMs,1200);assert.equal(d.quality.waitMs,1200);
  assert.equal(d.quality.byKind.omitted,1);assert.equal(d.quality.byKind.executed,1);
  assert.equal(d.quality.review,true);
});
test('window deltas and provider charges are separate, recommendations take no action',()=>{
  const data={windows:[{window:1,first:92,last:70,shared:true},{window:2,first:99,last:89}],cost:{currency:'CNY',amount:1.14}};
  const r=profile(data);
  assert.deepEqual(r.points,[22,10]);assert.equal(r.shared,true);
  assert.equal(r.provider.amount,1.14);
  assert.equal(profile({}).provider,null);
  for(const [load,action] of [['low','retain'],['peak','compare'],['ongoing','evaluate'],['night','stagger']])
    assert.equal(profile({load,available:load==='low'?57:5,reserve:12}).action,action);
  assert.equal(profile({task:'mechanical',authorized:true,availableTier:true}).tier,'consider');
  assert.equal(profile({task:'mechanical',authorized:true}).tier,'unchanged');
  assert.equal(profile({task:'review',authorized:true,availableTier:true}).tier,'high');
  assert.equal(profile({task:'process',authorized:true,availableTier:true}).tier,'high');
  assert.equal(profile({task:'mechanical',regressed:true}).tier,'restore');
});

const raw=()=>({queue:{waitMs:4},elapsedMs:87,results:[{code:0}],checks:[{}],reusedChecks:[],status:'passed',coverageComplete:true});
function area(t){
  const dir=mkdtempSync(join(tmpdir(),'eff-review-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true,maxRetries:4}));
  return dir;
}
test('one optional summary per project and stable round, not per branch, sha, retry or run',async t=>{
  const dir=area(t), round=randomUUID();
  const key={project:'a'.repeat(64),round};
  const work='import {emitOnce} from '+JSON.stringify(new URL('../lib/affected/metrics-store.mjs',import.meta.url).href)+';console.log(emitOnce('+JSON.stringify(dir)+','+JSON.stringify(key)+','+JSON.stringify(raw())+'))';
  const children=Array.from({length:4},()=>spawn(process.execPath,['--input-type=module','-e',work],
    {env:{...process.env,NODE_TEST_CONTEXT:undefined,APICC_METRICS:undefined},windowsHide:true}));
  const outcomes=await Promise.all(children.map(async p=>{
    let text='';p.stdout.on('data',v=>text+=v);
    assert.equal((await once(p,'close'))[0],0);
    return text.trim();
  }));
  assert.deepEqual(outcomes.sort(),['duplicate','duplicate','duplicate','saved']);
  assert.equal(emitOnce(dir,key,{...raw(),id:randomUUID(),branch:'other'}),'duplicate');
  assert.equal(emitOnce(dir,{...key,project:'b'.repeat(64)},raw()),'saved');
  assert.equal(emitOnce(dir,{project:key.project},raw()),'skipped');
  assert.equal(emitOnce(dir,{...key,round:randomUUID()},{bad:true}),'unavailable');
  const next={...key,round:randomUUID()};
  assert.equal(emitOnce(dir,next,{bad:true}),'unavailable');
  assert.equal(emitOnce(dir,next,raw()),'duplicate');
});
test('strictly bounded local inputs, no detail by default, disabled mode touches nothing and no free text escapes', t=>{
  const root=area(t),name=randomUUID(),key={project:'b'.repeat(64),round:randomUUID()};
  assert.equal(emitOnce(join(root,'missing'),key,raw(),false),'disabled');
  assert.equal(detail(root,{input:name,enabled:false}),null);
  assert.deepEqual(readdirSync(root),[]);
  const folder=join(root,'metrics','input'),file=join(folder,name+'.json');
  mkdirSync(folder,{recursive:true});
  const write=data=>writeFileSync(file,JSON.stringify(data));
  const marker='sensitive-sample';
  write({responses:[response(1,100)],note:marker});
  assert.throws(()=>detail(root,{input:name}),/输入/);
  write({responses:[response(1,100)]});
  assert.equal(detail(root,{input:name}).usage.units,100);
  assert.throws(()=>detail(root,{input:'../'+name}));
  writeFileSync(file,Buffer.alloc(1024*1024+1));
  assert.throws(()=>detail(root,{input:name}));
  rmSync(file);
  if(process.platform!=='win32'){
    writeFileSync(join(root,'other'),'{}');symlinkSync(join(root,'other'),file);
    assert.throws(()=>detail(root,{input:name}));
  }
  assert.equal(emitOnce(root,key,{...raw(),branch:marker,privateText:marker}),'saved');
  const dir=join(root,'metrics','rounds');
  const receipt=readFileSync(join(dir,readdirSync(dir)[0],'summary.json'),'utf8');
  assert.ok(!receipt.includes(marker)&&!receipt.includes('usage'));
  const blocked=join(root,'read-only');
  writeFileSync(blocked,'invalid');
  assert.equal(emitOnce(blocked,key,raw()),'unavailable');
  assert.equal(existsSync(join(root,'metrics','details')),false);
});

test('the same command count distinguishes incomplete results from skips, and keeps a failed module measurement',async t=>{
  const {observation}=await import('../lib/affected/execution.mjs');
  const {hash}=await import('../lib/affected/git.mjs');
  const {observed}=await import('../lib/affected/metrics-store.mjs');
  const dir=area(t),folder=join(dir,'local/affected/observations'),file='packages/core/tests/probe.test.ts';
  mkdirSync(folder,{recursive:true});
  writeFileSync(join(folder,hash(file)+'.result.json'),JSON.stringify({test:file,status:'failed',run:process.env.APICC_AFFECTED_RUN,
    head:process.env.APICC_AFFECTED_HEAD,counts:{passed:2,failed:3,skipped:1}}));
  const step={tool:'node',args:['scripts/lib/affected/vitest.mjs','packages/core',file]};
  const row=observation(dir,step,{},0,0,{status:1});
  assert.equal(row.counts[0]?.failed,3);
  const r=observed({...raw(),schemaVersion:2,id:randomUUID(),startedAt:1,finishedAt:6,decisions:[],results:[row]});
  assert.equal(r.failedCases,3);assert.equal(r.skipped,1);
});
test('missing response totals, evidence fields and inconsistent cumulative records never become a success rate',()=>{
  const event=response(1,10);
  assert.equal(review({responses:[event],coordination:[],cumulative:{input:100,output:0,cached:0}}).coordination.perMillion,null);
  assert.equal(review({responses:[{...event,reasoning:1}]}).usage.units,null);
  assert.equal(review({}).context.underTarget,null);
  assert.equal(review({}).practice.pairs,null);
  assert.equal(verification([]),null);
});

test('a real fractional queue delay remains known and disabled statistics do not change command selection',async t=>{
  const {observed}=await import('../lib/affected/metrics-store.mjs');
  const r={...raw(),queue:{waitMs:6.125},schemaVersion:2,id:randomUUID(),startedAt:0,finishedAt:300,decisions:[]};
  assert.equal(verification([observed(r)]).waitMs,6.125);
  const home=area(t),key={project:'1'.repeat(64),round:randomUUID()};
  const old=process.env.APICC_METRICS;
  try{process.env.APICC_METRICS='off';assert.equal(emitOnce(home,key,r),'disabled');assert.deepEqual(readdirSync(home),[]);}
  finally{if(old===undefined)delete process.env.APICC_METRICS;else process.env.APICC_METRICS=old;}
});

test('keeps unknown compaction and scope private even when given a malformed natural report',async t=>{
  assert.equal(review({responses:[{...response(1,100),kind:undefined}]}).context.underTarget,null);
  const home=area(t),id=randomUUID();
  mkdirSync(join(home,'runs'));
  const r={...raw(),id,schemaVersion:2,startedAt:1,finishedAt:2,decisions:[],allAffected:true,
    notRunChecks:{length:'private-marker'}};
  writeFileSync(join(home,'runs',id+'.json'),JSON.stringify(r));
  assert.throws(()=>detail(home,{runs:[id]}),/输入/);
});
test('legacy pending decisions count as attempted only with a matching result index and command',async()=>{
  const {observed}=await import('../lib/affected/metrics-store.mjs');
  const decisions=['a','b','c'].map((id,index)=>({index,commandId:id.repeat(64),state:'pending',eligible:false}));
  const data={...raw(),id:randomUUID(),schemaVersion:2,startedAt:1,finishedAt:2,decisions,
    limitations:['not isolated'],checks:[{},{},{}],coverageComplete:false,notRunChecks:[3],
    results:[{index:0,commandId:'a'.repeat(64),code:1},{index:1,commandId:'c'.repeat(64),code:0}]};
  const before=structuredClone(data);
  const stat=observed(data);
  assert.equal(stat.pending,2);
  assert.deepEqual(stat.reasons,['unsupported','pending','pending']);
  assert.equal(stat.failedCommands,1);
  assert.equal(stat.hits,null);
  assert.deepEqual(data,before);
});

test('decision-time eligibility, confirmed individual hits and overall status are separate',async()=>{
  const {observed}=await import('../lib/affected/metrics-store.mjs');
  const data={...raw(),id:randomUUID(),schemaVersion:2,startedAt:1,finishedAt:2,
    coverageComplete:false,allAffected:true,confirmedReuse:[0],
    decisions:[{index:0,eligible:true,state:'reuse'},{index:1,eligible:true,state:'execute'}],
    reusedChecks:[{index:0}]};
  const stat=verification([observed(data)]);
  assert.equal(stat.hits,1);assert.equal(stat.eligible,2);assert.equal(stat.hitRate,.5);
  assert.equal(stat.roundsToCoverage,null);
});

test('empty and blocked calls do not count as first full, Java gaps unknown, normalized commands compare by semantic key',async()=>{
  const {observed}=await import('../lib/affected/metrics-store.mjs');
  const r={...raw(),schemaVersion:2,startedAt:1,finishedAt:3,decisions:[],allAffected:true,
    proofPlan:[{key:'stable'}],results:[{code:0,members:1,counts:[]}],id:randomUUID()};
  const empty=observed({...r,checks:[],results:[],status:'docs-only',coverageComplete:false});
  const v=verification([empty,observed({...r,planKey:'transient-1'}),observed({...r,planKey:'transient-2'})]);
  assert.equal(empty.full,false);assert.equal(v.extraCommands,1);
  assert.equal(v.peakHeavy,null);assert.equal(v.skipped,null);
  const v2=volume({net:['scripts/test-affected.mjs','src/testData.ts'].map(file=>({file,add:1,del:0}))});
  assert.equal(v2.net.categories.implementation.files,2);
});

test('an untrusted reuse count cannot exceed the eligible set or borrow an arbitrary slot',async()=>{
  const {observed}=await import('../lib/affected/metrics-store.mjs');
  const r={...raw(),id:randomUUID(),schemaVersion:2,startedAt:1,finishedAt:2,
    decisions:[{index:0,eligible:true,state:'reuse'}],reusedChecks:[{index:0}]};
  for(const confirmedReuse of [[0,0],[1]])assert.throws(()=>observed({...r,confirmedReuse}));
  assert.throws(()=>observed({...r,confirmedReuse:[0],decisions:[{index:0,eligible:false}]}));
});

test('review waits for comparable real cycles; a hard regression stops the affected optimisation before any trend',async()=>{
  const {cycles}=await import('../lib/affected/metrics.mjs');
  const a={id:1,field:5,risk:1,size:2,phase:'dev',mode:3,regression:7,review:true,verified:true,
    ci:'passed',natural:true,missing:0,incorrect:0,peak:1,repair:1200,ms:60000,units:123,workers:1,order:'before',effort:'high',mechanical:true,authorized:true};
  const b={...a,id:2,ms:57000,units:113,workers:2,order:'after',effort:'medium'};
  assert.equal(cycles([a]).action,'wait');
  assert.equal(cycles([a,{...b,id:1}]).action,'wait');
  assert.equal(cycles([a,{...b,field:4}]).action,'seek-match');
  assert.equal(cycles([a,{...b,review:false}]).action,'pause');
  assert.equal(cycles([{...a,incorrect:1}]).action,'pause');
  assert.equal(cycles([a,{...b,ci:'unknown'}]).action,'wait');
  assert.equal(cycles([a,{...b,natural:false}]).action,'wait');
  assert.equal(cycles([a,b]).action,'seek-match');
  const pair=cycles([a,{...a,id:3,workers:2}]);
  assert.equal(pair.action,'review');
  assert.deepEqual(pair.matches,{workers:1,order:0,effort:0});
  assert.equal(cycles([a,{...a,id:4,order:'after'}]).matches.order,1);
  assert.equal(cycles([a,{...a,id:5,effort:'medium',authorized:false}]).matches.effort,0);
  assert.equal(cycles([a,{...a,id:6,effort:'medium'}]).matches.effort,1);
});

test('a pause excludes invented or duplicate cycles and experimental comparisons exclude review or risky work',async()=>{
  const {cycles}=await import('../lib/affected/metrics.mjs');
  const a={id:1,field:5,risk:3,size:2,phase:'dev',mode:3,regression:7,review:true,verified:true,
    ci:'passed',natural:true,missing:0,incorrect:0,peak:1,repair:1200,ms:60000,units:123,workers:1,order:'before',effort:'high',mechanical:true,authorized:true};
  const bad={...a,incorrect:1};
  assert.equal(cycles([bad,bad,{...a,id:3,natural:false}]).samples,1);
  for(const src of [a,{...a,phase:'review',risk:1},{...a,risk:1,authorized:false}]){
    assert.equal(cycles([src,{...src,id:3,order:'after'}]).matches.order,0);
    assert.equal(cycles([src,{...src,id:4,effort:'low'}]).matches.effort,0);
  }
});
