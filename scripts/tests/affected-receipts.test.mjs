import {test} from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixture } from './affected-fixture.mjs';

test('original scope survives a commit, preview and recheck execute nothing, Fresh and lost evidence execute again',t=>{
  const {root,file,other,git,execute,count}=fixture(t);
  const all=['--all-affected'];
  git('add',file);
  const first=execute(all);
  assert.equal(first.status,'passed');
  assert.equal(count(),1);
  git('commit','-qm','candidate');
  const previewStart=performance.now();
  const preview=execute([...all,'--explain']);
  assert.deepEqual(Object.keys(preview.tests),[file]);
  assert.equal(preview.status,'planned');
  const certifyStart=performance.now();
  const second=execute(all);
  const done=performance.now();
  t.diagnostic('commit fixture previewMs='+Math.ceil(certifyStart-previewStart)+' certificationMs='+Math.ceil(done-certifyStart));
  assert.equal(count(),1);
  assert.equal(second.status,'covered');
  assert.equal(second.passed,false);
  assert.equal(second.coverageComplete,true);
  assert.deepEqual(second.results,[]);
  assert.deepEqual(second.executed,[]);
  assert.equal(second.reusedChecks.length,first.checks.length);
  assert.equal(second.reusedChecks[0].run,first.id);
  const saved=join(root,'local/affected/runs',first.id+'.json');
  assert.equal(JSON.parse(readFileSync(saved)).status,'passed');
  rmSync(saved);
  assert.equal(execute(all).status,'passed');
  assert.equal(count(),2);
  const fresh=execute([...all,'--fresh']);
  assert.equal(fresh.status,'passed');
  assert.equal(fresh.decisions[0].reason,'强制刷新');
  assert.equal(count(),3);
  const extra=execute([...all,'--extra',other,'--extra',other]);
  assert.equal(extra.status,'passed');
  assert.equal(count(),5);
});

test('JSON is isolated, PowerShell passes arrays, feedback flags fail before writing, previews have no side effects', t=>{
  const {root,file,other,execute}=fixture(t);
  const preview=execute(['--explain','--extra',file,'--extra',other]);
  if(process.platform==='win32'||process.env.APICC_TEST_PWSH) {
    const ps=execute("-Explain -ExtraTest @('"+file+"','"+other+"')",{ps:true});
    assert.deepEqual(ps.tests,preview.tests);
  }
  for(const bad of [['--link-source',file],['--reviewed-infrastructure','bad'],['--extra','no'],['--feedback','.','--all-affected']]){
    assert.match(execute(bad,{exit:1}),/需要|不能|无效/);
  }
  execute(['--all-affected','--quick'],{exit:2});
  assert.equal(existsSync(join(root,'local/affected/latest.json')),false);
});

test('a zero-test executable or a skipped-only file cannot prove execution', t=>{
  const {file,put,execute}=fixture(t);
  for(const body of ['void 0;', "import test from 'node:test'; test.skip('nothing',()=>{});",
    "import test from 'node:test';test('ok',()=>{});test.skip('unexpected',()=>{})"]){
    put(file,body);
    const r=execute(['--all-affected'],{exit:2});
    assert.equal(r.coverageComplete,false);
    assert.ok(r.gaps.some(g=>g.includes(file)));
  }
});

test('CI failure on a reused test requires real execution, including on empty ordinary delta',t=>{
  const {dir,file,git,execute,count}=fixture(t);
  git('add',file); git('commit','-qm','tested');
  execute(['--all-affected']);
  const report=execute(['--all-affected']);
  const path=join(dir,'job.log');
  writeFileSync(path,'git log -1 --format=%H\n'+git('rev-parse','HEAD')+'\nFAIL '+file);
  const fb=execute(['--feedback',path,'--report-id',report.id]);
  assert.deepEqual(fb.reusedFailures,[file]);
  assert.equal(count(),1);
  const recheck=execute([]);
  assert.equal(recheck.status,'passed');
  assert.equal(recheck.decisions[0].reason,'CI 失败需要复验');
  assert.equal(count(),2);
  assert.equal(execute([]).status,'no-changes');
  execute(['--feedback',path,'--report-id',report.id]);
  assert.equal(execute(['--all-affected']).status,'passed');
  assert.equal(count(),3);
});

test('quick is diagnostic, not a reusable full proof, even below the cap', t=>{
  const {execute,count}=fixture(t);
  const quick=execute(['--quick']);
  assert.equal(quick.coverageComplete,false);
  assert.equal(execute(['--all-affected']).status,'passed');
  assert.equal(count(),2);
});
test('an unregistered test gets a real checkout, never an empty git repository or a proof', t=>{
  const {put,execute}=fixture(t);
  put('scripts/tests/read-head.test.mjs',"import test from 'node:test'; import {execFileSync} from 'node:child_process';test('has head',()=>execFileSync('git',['rev-parse','HEAD']));");
  const r=execute(['--all-affected']);
  assert.equal(r.isolated,false);
  assert.ok(r.limitations.length);
  assert.equal(r.decisions[0].reason,r.limitations[0]);
});

test('even an interrupted or failed Quick invalidates older success',t=>{
  const {file,put,execute,code,count,dir}=fixture(t);
  const flag=join(dir,'fail');
  put(file,code+"import {existsSync} from 'node:fs'; test('probe',()=>{if(existsSync("+JSON.stringify(flag)+"))throw Error('probe');});");
  execute(['--all-affected']);
  writeFileSync(flag,'fail');
  execute(['--quick','--fresh'],{exit:1});
  rmSync(flag);
  assert.equal(execute(['--all-affected']).status,'passed');
  assert.equal(count(),3);
});

test('repair journal binds branch and delivery, preserves repeated failures and distinguishes grouped evidence',async t=>{
  const {repairSet,updateRepairs}=await import('../lib/affected/retests.mjs');
  const {dir,file,other}=fixture(t);
  const r={branch:'feature',head:'h1',deliveryBaseline:{sha:'green'},id:'a',
    results:[{index:0,code:1,tool:'node',args:['--test',file,other],problems:[],counts:[
      {file,passed:0,failed:1,failedCases:['failed-case']},{file:other,passed:2,failed:0}]}]};
  updateRepairs(dir,r);
  assert.deepEqual(repairSet(dir,r).required,[file]);
  assert.deepEqual(repairSet(dir,{...r,branch:'else'}).required,[]);
  updateRepairs(dir,{...r,id:'b',results:[{...r.results[0],counts:[]}]});
  assert.deepEqual(repairSet(dir,r).required,[file,other].sort());
  const success={...r.results[0],code:0,args:['--test',file],counts:[{file,passed:1,failed:0,passedCases:['failed-case']}]};
  updateRepairs(dir,{...r,id:'c',status:'passed',quick:true,results:[success]});
  assert.equal(repairSet(dir,r).required.length,2);
  updateRepairs(dir,{...r,id:'d',status:'passed',results:[success]});
  assert.equal(repairSet(dir,r).required.length,2);
  updateRepairs(dir,{...r,id:'e',status:'passed',results:[{...success,args:['--test',file,other],counts:[...success.counts,{file:other,passed:2,failed:0}]}]});
  assert.deepEqual(repairSet(dir,r).required,[]);
});

test('recheck closure includes failed targets and their producers but not siblings',async()=>{
  const {forcedChecks}=await import('../lib/affected/retests.mjs');
  const a='scripts/tests/a.test.mjs',b='scripts/tests/b.test.mjs';
  const steps=[{tool:'pnpm',args:['-C','packages/core','build']},{tool:'node',args:['--test',a]},{tool:'node',args:['--test',b]}];
  const proof=[{dependencies:[]},{dependencies:[0]},{dependencies:[0]}];
  assert.deepEqual(forcedChecks(steps,proof,[a]),[0,1]);
  assert.deepEqual(forcedChecks(steps,proof,['missing']),[0,1,2]);
});


test('CI recheck cannot revoke unrelated independent commands or hide another failure',t=>{
  const {file,execute,code,put,dir,git,count}=fixture(t);
  put('scripts/tests/requirements.test.mjs',code);
  git('add','.');git('commit','-qm','selected two commands');
  const initial=execute(['--all-affected']);
  const path=join(dir,'job.log');
  writeFileSync(path,'git log -1 --format=%H\n'+git('rev-parse','HEAD')+'\nFAIL '+file);
  execute(['--feedback',path,'--report-id',initial.id]);
  const retry=execute(['--all-affected']);
  assert.equal(retry.status,'covered');
  assert.equal(count(),3);
  assert.deepEqual(retry.results.map(row=>row.args[1]),[file]);
  assert.deepEqual(retry.requiredRetests,[file]);
  assert.ok(retry.repair.executed.length);
});

test('journal adds an unchanged manual failure to the next plan and stops unrelated tests if still failing',t=>{
  const {other,file,execute,put,code,count}=fixture(t);
  const failing='scripts/tests/requirements.test.mjs';
  put(failing,"import test from 'node:test';test('failed',()=>{throw Error('break')})");
  const broken=execute(['--all-affected','--extra',other],{exit:1});
  assert.ok(broken.failedChecks.length);
  const again=execute(['--all-affected'],{exit:1});
  assert.deepEqual(again.repair.required,[failing]);
  assert.equal(again.results.length,1);
  assert.ok(again.notRunChecks.length);
  assert.equal(again.coverageComplete,false);
  put(failing,code);
  const removal=execute(['--all-affected'],{exit:2});
  assert.ok(removal.gaps.some(s=>s.includes('原失败用例')));
  assert.equal(removal.coverageComplete,false);
  put(failing,code.replace("'ok'","'failed'"));
  const next=execute(['--all-affected']);
  assert.deepEqual(next.repair.required,[failing]);
  assert.deepEqual(execute(['--all-affected','--explain']).repair.required,[]);
});


test('failed cohorts require evidence in the same order and cannot be cleared by unrelated skips',async()=>{
  const {repairVerified,relatedFailures}=await import('../lib/affected/retests.mjs');
  const a='scripts/tests/a.test.mjs',b='scripts/tests/b.test.mjs';
  const row={tool:'node',args:['--test',a,b],code:0,problems:[],counts:[a,b].map(file=>({file,passed:1,skipped:0}))};
  assert.equal(repairVerified(row,{grouped:true,files:[a,b]}),true);
  assert.equal(repairVerified(row,{grouped:true,files:[b,a]}),false);
  row.counts[1].skipped=1;
  assert.equal(repairVerified(row,{grouped:true,files:[a,b]}),false);
  assert.equal(relatedFailures(['apps/runner-agent/tests/f7d-acceptance.test.ts']).length,4);
});

test('a partial skip or todo never certifies a mixed command, even during normal execution',async()=>{
  const {caseComplete}=await import('../lib/affected/cases.mjs');
  for(const patch of [{skipped:1},{todo:1},{cancelled:1},{failed:1},{conditional:1},{passed:0}])
    assert.equal(caseComplete({passed:1,skipped:0,...patch}),false);
  assert.equal(caseComplete({passed:1,skipped:1,conditional:1}),true);
});
test('removing a failed title cannot clear a repair with another pass in the same file',async()=>{
  const {repairVerified,updateRepairs,repairSet}=await import('../lib/affected/retests.mjs');
  const {caseId}=await import('../lib/affected/cases.mjs');
  const {mkdtempSync}=await import('node:fs');
  const dir=mkdtempSync(join((await import('node:os')).tmpdir(),'apicc-case-proof-'));
  try {
    const f='scripts/tests/affected.test.mjs';
    const row={index:0,tool:'node',args:['--test',f],problems:[],code:1,counts:[{
      file:f,passed:1,failed:1,passedCases:[caseId('A')],failedCases:[caseId('A')]}]};
    const report={status:'failed',id:'case',base:'b',head:'h',branch:'x',results:[row]};
    updateRepairs(dir,report);
    const [attempt]=repairSet(dir,report).attempts;
    for(const [ids,ok] of [[['A'],false],[['A','B'],false],[['A','A'],true]]){
      assert.equal(repairVerified({...row,code:0,counts:[{file:f,passed:ids.length,failed:0,passedCases:ids.map(caseId)}]},attempt),ok);
    }
  } finally {rmSync(dir,{force:true,recursive:true});}
});

test('legitimate skips are bound to the exact runner, platform, architecture, packaged executable and names',async()=>{
  const {conditionalCases,javaCases,caseId,confirmsCases}=await import('../lib/affected/cases.mjs');
  const e2e='apps/runner-agent/tests/e2e-server.test.ts',ssh='packages/execution/tests/sourceHost/gitSsh.test.ts';
  const processFile='packages/execution/tests/sourceHost/process.test.ts';
  assert.equal(conditionalCases(e2e,{},'linux','x64').size,2);
  assert.equal(conditionalCases(e2e,{},'win32','x64').size,1);
  assert.equal(conditionalCases(e2e,{APICC_RUNNER_E2E_PACKAGED_EXE:'real'},'win32','x64').size,0);
  assert.equal(conditionalCases(ssh,{},'linux','x64').size,7);
  assert.equal(conditionalCases(ssh,{},'win32','x64').size,0);
  assert.equal(conditionalCases(processFile,{},'win32','arm64').size,1);
  assert.equal(conditionalCases('other.test.ts',{},'linux').size,0);
  const cases=javaCases('<testsuite><testcase name="first" classname="A"><error/></testcase>'+
    '<testcase name="second" classname="A"><system-out><![CDATA[<failure>]]></system-out></testcase></testsuite>');
  assert.deepEqual(cases.failedCases,[caseId('["A","first"]')]);
  assert.deepEqual(cases.passedCases,[caseId('["A","second"]')]);
  assert.equal(confirmsCases([{file:'a',...cases}],[{file:'a',ids:cases.failedCases}]),false);
  const boot=javaCases('<testsuite><testcase name="A" classname="p.A"><error/></testcase></testsuite>');
  assert.equal(boot.containerFailures,1);
  assert.equal(boot.failedCases.length,0);
  const {caseObligations}=await import('../lib/affected/cases.mjs');
  const last=caseObligations([{file:'a',...boot,passed:2,failed:1}]);
  assert.ok(confirmsCases([{file:'a',passed:2}],last,true));
  assert.equal(confirmsCases([{file:'a',passed:1}],last,true),false);
  assert.equal(javaCases('<testcase name="m" classname="B"/>','A').passedCases.length,0);
});
test('the Vitest report retains failed identities and rejects a mapped skip twice',async t=>{
  const {default:Reporter}=await import('../lib/affected/reporter.mjs');
  const {hash}=await import('../lib/affected/git.mjs');
  const {caseId}=await import('../lib/affected/cases.mjs');
  const {dir}=fixture(t), reporter=new Reporter();
  const file='apps/runner-agent/tests/f7d-acceptance.test.ts';
  const one=(name,state)=>({name,fullName:'group/'+name,result:()=>({state})});
  const optional='UI context resumes retained identities without replaying prior jobs';
  const items=[one('A','passed'),one('B','failed'),one(optional,'skipped'),one(optional,'skipped')];
  reporter.root=dir;
  reporter.onTestModuleEnd({moduleId:join(dir,file),children:{allTests:()=>items},state:()=> 'failed'});
  const {counts}=JSON.parse(readFileSync(join(dir,'local/affected/observations',hash(file)+'.result.json'),'utf8'));
  assert.deepEqual(counts.failedCases,[caseId('group/B')]);
  assert.deepEqual(counts.passedCases,[caseId('group/A')]);
  assert.equal(counts.skipped,2);
  assert.equal(counts.conditional,process.env.APICC_F7D_RESUME_ROOT?0:1);
});

test('unknown, incomplete and missing case identities require a full cohort and keep every known failure',async t=>{
  const {repairVerified,updateRepairs,repairSet}=await import('../lib/affected/retests.mjs');
  const {dir,file,other}=fixture(t);
  for(const [i,failedCases] of [undefined,[],['known']].entries()){
    const input={index:0,code:1,tool:'node',args:['--test',file,other],problems:[],admission:{workers:2,requested:2},
      counts:[{file,passed:0,failed:2,failedCases},{file:other,passed:1,failed:0}]};
    const r={branch:'test-'+i,base:'b',id:'a'+i,results:[input]};
    updateRepairs(dir,r);
    const [attempt]=repairSet(dir,r).attempts;
    assert.ok(attempt.grouped);assert.deepEqual(attempt.files,[file,other]);
    const fixed={...input,code:0,counts:[{file,passed:2,failed:0,passedCases:['known','second']},input.counts[1]]};
    assert.ok(repairVerified(fixed,attempt));
    assert.equal(repairVerified({...fixed,args:['--test',file]},attempt),false);
    assert.equal(repairVerified({...fixed,counts:[{file,passed:1,failed:0,passedCases:['known']},fixed.counts[1]]},attempt),false);
    if(failedCases?.length)assert.equal(repairVerified({...fixed,counts:[{file,passed:2,failed:0,passedCases:['other','second']},fixed.counts[1]]},attempt),false);
  }
});
