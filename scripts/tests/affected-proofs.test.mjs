import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,chmodSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fixture} from './affected-fixture.mjs';
import {reconcile,commandId} from '../lib/affected/receipts.mjs';
import * as proof from '../lib/affected/proof-plan.mjs';
import {snapshot} from '../lib/affected/git.mjs';
import {candidate,isolate,manifest} from '../lib/affected/candidate.mjs';

test('proof keys track complete inputs, worker and test identity without borrowing a differently filtered batch',()=>{
  const cli='packages/cli',core='packages/core';
  const checks=[{tool:'pnpm',args:['-C',core,'build']},{tool:'pnpm',args:['-C',cli,'build']},
    {tool:'node',args:['scripts/lib/affected/vitest.mjs',cli,cli+'/tests/a.test.ts',cli+'/tests/b.test.ts']}];
  const entries=Object.fromEntries([cli+'/src/a.ts',core+'/src/shared.ts',cli+'/tests/a.test.ts',cli+'/tests/setup.ts','fixtures/a.json'].map(f=>[f,'old']));
  const keys=(changes,opts={},jobs=checks)=>proof.proofPlan({entries:{...entries,...changes},identity:{runtime:'1',...opts}},jobs).map(j=>j.key);
  const original=keys({});
  const changed=(patch,...args)=>keys(patch,...args).flatMap((value,i)=>value===original[i]?[]:[i]);
  assert.deepEqual(changed({[cli+'/src/a.ts']:'updated'}),[1,2]);
  assert.deepEqual(changed({[core+'/src/shared.ts']:'updated'}),[0,1,2]);
  assert.deepEqual(changed({[cli+'/tests/a.test.ts']:'different'}),[1,2]);
  assert.deepEqual(changed({[cli+'/tests/setup.ts']:'different'}),[1,2]);
  assert.deepEqual(changed({'fixtures/a.json':'different'}),[0,1,2]);
  assert.deepEqual(changed({},{runtime:'2'}),[0,1,2]);
  assert.deepEqual(changed({},{},[...checks.slice(0,2),{...checks[2],args:checks[2].args.slice(0,-1)}]),[2]);
  assert.deepEqual(changed({},{},[...checks.slice(0,2),{...checks[2],args:[...checks[2].args.slice(0,2),...checks[2].args.slice(2).reverse()]}]),[2]);
});

test('controlled files stay frozen after edits and reversion, mode and linked targets never silently compare equal',t=>{
  const {root,file,put,code,base}=fixture(t);
  const s=snapshot(root,base), frozen=candidate(s,[{tool:'node',args:['--test',file]}]);
  const copy=isolate(s,frozen);
  try {
    put(file,'mutated');
    assert.equal(readFileSync(join(copy.cwd,file),'utf8'),code);
    put(file,code);
    assert.equal(readFileSync(join(copy.cwd,file),'utf8'),code);
    if(process.platform!=='win32'){
      chmodSync(join(root,file),0o755);
      assert.notDeepEqual(manifest(s).entries[file],frozen.entries[file]);
      rmSync(join(root,file));symlinkSync('affected-delivery.test.mjs',join(root,file));
      assert.ok(candidate(s,[]).restrictions.length);
    }
  } finally {copy.close();}
});

test('artifacts are copied independently and rechecked, a second jar or source damage prevents reuse',t=>{
  const {dir}=fixture(t), artifacts=join(dir,'maven'), out=join(dir,'restored');
  mkdirSync(artifacts);
  writeFileSync(join(artifacts,'apitern-server-1.jar'),'first');
  const fact=proof.product(artifacts,'jar');
  proof.restore(artifacts,out,fact);
  assert.equal(readFileSync(join(out,'apitern-server-1.jar'),'utf8'),'first');
  assert.throws(()=>proof.restore(artifacts,out,fact));
  writeFileSync(join(artifacts,'apitern-server-1.jar'),'updated');
  assert.throws(()=>proof.restore(artifacts,join(dir,'invalid'),fact));
  assert.equal(readFileSync(join(out,'apitern-server-1.jar'),'utf8'),'first');
  writeFileSync(join(artifacts,'apitern-server-2.jar'),'second');
  assert.throws(()=>proof.product(artifacts,'jar'));
});

test('changing a single independent suite runs only its command and preserves original sources', t=>{
  const {put,execute,file,code,count}=fixture(t);
  const run=()=>execute(['--all-affected']);
  put('scripts/tests/requirements.test.mjs',code);
  const a=run();
  assert.equal(count(),2);
  const check=run();
  assert.equal(check.status,'covered');
  put('scripts/tests/requirements.test.mjs',code+'// change this suite');
  const next=run();
  assert.equal(next.checks.length,2);
  assert.equal(next.status,'covered');
  assert.equal(next.reusedChecks.length,1);
  assert.equal(next.reusedChecks[0].run,a.id);
  assert.equal(next.results.length,1);
  assert.equal(count(),3);
  assert.equal(run().results.length,0);
  assert.equal(run().results.length,0);
  assert.equal(count(),3);
  assert.equal(execute(['--all-affected','--fresh']).results.length,2);
  assert.equal(count(),5);
});

test('the current job must match the required path partition even with two valid-looking rows',()=>{
  const step={tool:'node',args:['--test','scripts/tests/order.test.mjs']};
  const result={...step,code:0,problems:[],index:0,commandId:commandId(step)};
  const value={checks:[step],results:[result],tests:{[step.args[1]]:[]},reusedChecks:[]};
  assert.deepEqual(reconcile(value),[]);
  assert.ok(reconcile({...value,checks:[step,step]}).length);
  assert.ok(reconcile({...value,results:[result,result]}).length);
  assert.ok(reconcile({...value,tests:{}}).length);
});

test('a rebuilt producer defers a consumer until the actual bytes match',()=>{
  const item={key:'consumer',dependencies:[0]};
  const inputs=new Map(),sources=[];
  assert.equal(proof.decide(item,inputs,sources).state,'pending');
  inputs.set(0,{product:{hash:'current'}});
  const delta=proof.decide(item,inputs,sources);
  assert.equal(delta.state,'execute');
  sources.push({input:delta.key});
  assert.equal(proof.decide(item,inputs,sources).state,'reuse');
  inputs.set(0,{product:{hash:'updated'}});
  assert.equal(proof.decide(item,inputs,sources).state,'execute');
});

test('an observed producer without an archived product forces execution without a reusable key',()=>{
  const item={key:'consumer',dependencies:[0,1]};
  const inputs=new Map([[0,{code:0,portable:false}]]);
  const sources=[{input:undefined}];
  assert.equal(proof.decide(item,inputs,sources).state,'pending');
  inputs.set(1,{product:{hash:'current'}});
  const decision=proof.decide(item,inputs,sources);
  assert.equal(decision.state,'execute');
  assert.equal(decision.key,undefined);
  assert.equal(decision.match,undefined);
});

test('installed inputs and executable wrappers are frozen independently, symlinks are remapped within the private root only', t=>{
  const {root,put,base}=fixture(t);
  put('packages/plugin-sdk/package.json','{"name":"@apitern/plugin-sdk","scripts":{"build":"tsc -p tsconfig.build.json"}}');
  put('packages/plugin-sdk/src/a.ts','export const x=1');
  put('node_modules/.pnpm/ts/node_modules/typescript/lib/tsc.js','version-a');
  put('packages/plugin-sdk/node_modules/.bin/tsc','run');
  const target=join(root,'node_modules/.pnpm/ts/node_modules/typescript');
  symlinkSync(target,join(root,'packages/plugin-sdk/node_modules/typescript'),'junction');
  const current=snapshot(root,base),jobs=[{tool:'pnpm',args:['-C','packages/plugin-sdk','build']}];
  const a=candidate(current,jobs);
  assert.deepEqual(a.restrictions,[]);
  const tree=isolate(current,a);
  try{
    put('node_modules/.pnpm/ts/node_modules/typescript/lib/tsc.js','version-b');
    assert.equal(readFileSync(join(tree.cwd,'packages/plugin-sdk/node_modules/typescript/lib/tsc.js'),'utf8'),'version-a');
    const b=candidate(current,jobs);
    assert.notEqual(a.identity.runtime,b.identity.runtime);
    assert.notEqual(proof.proofPlan(a,jobs)[0].key,proof.proofPlan(b,jobs)[0].key);
  }finally{tree.close();}
});
test('temporary Maven directories normalize but arbitrary semantic paths and filters do not',()=>{
  const a='ab000000-0000-4000-8000-000000000001',b=a.slice(0,-1)+'2';
  const command=id=>({tool:'mvn',args:['-Dapicc.build.directory=../local/affected/acceptance/'+id+'/maven','-DskipTests','package']});
  assert.deepEqual(proof.logicalCommand(command(a),a),proof.logicalCommand(command(b),b));
  assert.notDeepEqual(proof.logicalCommand(command(b),a),proof.logicalCommand(command(a),a));
});

test('Vitest runs with explicit side effects cannot be isolated or cause an evidence write to disappear',t=>{
  const {root,base}=fixture(t);
  const snap=snapshot(root,base);
  const check={tool:'node',args:['scripts/lib/affected/vitest.mjs','packages/core','packages/core/tests/domain/model.test.ts']};
  const before=process.env.APICC_MCP_STDIO_EVIDENCE;
  try {
    process.env.APICC_MCP_STDIO_EVIDENCE='evidence';
    assert.ok(candidate(snap,[check]).restrictions.some(x=>x.includes('外部')));
  } finally {
    if(before!==undefined) process.env.APICC_MCP_STDIO_EVIDENCE=before;
    else delete process.env.APICC_MCP_STDIO_EVIDENCE;
  }
});

test('typechecks that compile cross-package test imports include desktop and agent sources',()=>{
  const scope={identity:{runtime:'v'},entries:{'apps/desktop/src/main/session.ts':'v1'}};
  const checks=[{tool:'pnpm',args:['-C','packages/cli','typecheck']}];
  const a=proof.proofPlan(scope,checks);
  scope.entries['apps/desktop/src/main/session.ts']='v2';
  assert.notEqual(proof.proofPlan(scope,checks)[0].key,a[0].key);
});

test('pinned image identity is checked again before a consumer receives the immutable id',()=>{
  const built='sha256:'+'f'.repeat(64);
  const consumer={tool:'node',args:['scripts/lib/affected/vitest.mjs'],env:{APICC_RUNNER_E2E_IMAGE:'agent:temporary'}};
  assert.equal(proof.pinImage(consumer,built,built).env.APICC_RUNNER_E2E_IMAGE,built);
  assert.throws(()=>proof.pinImage(consumer,built,'sha256:'+'a'.repeat(64)));
  assert.throws(()=>proof.pinImage(consumer,null,null));
  assert.equal(consumer.env.APICC_RUNNER_E2E_IMAGE,'agent:temporary');
});

test('an image comes from this build even if the tag is replaced before first inspect',async t=>{
  const {dir}=fixture(t);
  const {runtimeStep}=await import('../lib/affected/execution.mjs');
  const run='62bddec3-38e5-424e-89e8-93144b1973b1';
  const s=runtimeStep(dir,dir,run,{tool:'docker',args:['build','-t','alias','.']},1);
  assert.equal(s.args[1],'--iidfile');
  assert.ok(s.args[2].includes(run));
  const id='sha256:'+'a'.repeat(64);
  assert.throws(()=>proof.builtImage(s,'sha256:'+'b'.repeat(64)));
  writeFileSync(s.args[2],id+'\n');
  assert.throws(()=>proof.builtImage(s,'sha256:'+'b'.repeat(64)));
  assert.equal(proof.builtImage(s,id),id);
});
test('a restored output needs its own archived bytes, independently of sibling builds',async t=>{
  const {dir}=fixture(t);
  const {artifactDir,validLink}=await import('../lib/affected/receipts.mjs');
  const run='62bddec3-38e5-424e-89e8-93144b1973b1';
  const out=artifactDir(dir,run,0);
  mkdirSync(out,{recursive:true});
  writeFileSync(join(out,'entry'),'old');
  const p=proof.product(out);
  const link={run,sourceIndex:0,commandId:'a',input:'b',endedAt:44,product:p};
  const results=[{index:0,portable:true,...link},{index:1,product:p}];
  assert.ok(validLink(dir,link,results));
  writeFileSync(join(out,'entry'),'new');
  assert.ok(!validLink(dir,link,results));
});

test('changing controlled side effects must invalidate the ordinary prior as well',t=>{
  const {execute,dir}=fixture(t);
  const result=execute([]);
  assert.equal(result.status,'passed');
  const next=execute(['--explain'],{env:{APICC_MCP_STDIO_EVIDENCE:dir}});
  assert.ok(next.checks.length>0);
});

function three(t) {
  const f=fixture(t);
  f.git('add','.');
  f.git('commit','-qm','select evidence');
  const b=join(f.dir,'B'), c=join(f.dir,'C');
  for(const path of [b,c]) { f.git('worktree','add','--quiet','--detach',path,'HEAD');f.install(path); }
  const run=(cwd,...args)=>f.execute(['--all-affected',...args],{cwd});
  return {...f,b,c,run};
}
test('explicit cross-tree receipts require one registered source, equal inputs and complete independent copies',t=>{
  const {root,b,c,execute,run,file,code,git,count}=three(t);
  const a=run(root);
  assert.equal(run(b,'--explain').reusedChecks.length,0);
  const ref=['--source-run',a.id];
  git('-C',b,'switch','-qc','other');
  assert.match(execute(['--all-affected','--explain',...ref],{cwd:b,exit:1}),/不同分支/);
  git('-C',b,'switch','-q','--detach');
  assert.equal(run(b,...ref,'--explain').reusedChecks.length,1);
  const target=run(b,...ref);
  assert.equal(target.status,'covered');
  assert.equal(count(),1);
  const check=run(c,'--source-run',target.id);
  assert.equal(check.status,'covered');
  assert.deepEqual(check.sources,[a.id]);
  assert.equal(count(),1);
  writeFileSync(join(c,file),code+'// changed');
  assert.equal(run(c,...ref,'--explain').reusedChecks.length,0);
  writeFileSync(join(c,file),code);
  git('worktree','remove',b);
  // The primary fixture tree remains registered, but no source material can be read there.
  rmSync(join(root,'local','affected'),{recursive:true});
  assert.equal(run(c).status,'covered');
  rmSync(join(c,'local','affected','proofs','v1',a.id),{recursive:true});
  assert.equal(run(c).status,'passed');
  assert.equal(count(),2);
  for(const args of [ref,['--all-affected',...ref,...ref],['--all-affected',...ref,'--fresh'],
    ['--all-affected','--source-run','../tree'],['--all-affected','--source-run','462a35ee-a096-4fe9-88d6-ce1234567890']]) {
    assert.match(execute(args,{cwd:c,exit:1}),/来源/);
  }
});
test('a newer failed attempt or loss of the shared registry revokes imported evidence even with no source flag',t=>{
  const {root,b,c,execute,run,git,file,code}=three(t);
  const content=code+"test('conditional',()=>{ if(process.env.FIXTURE_BROKEN)throw Error('repro'); });";
  for(const dir of [root,b,c]) writeFileSync(join(dir,file),content);
  for(const dir of [root,b,c]) { git('-C',dir,'add','.');git('-C',dir,'commit','-qm','updated'); }
  const source=run(b);
  assert.equal(run(root,'--source-run',source.id).status,'covered');
  const failed=execute(['--all-affected','--fresh'],{cwd:b,env:{FIXTURE_BROKEN:'1'},exit:1});
  assert.equal(failed.status,'failed');
  git('worktree','remove',b);
  assert.equal(run(root).status,'passed');
  const newer=run(c);
  assert.equal(run(root,'--source-run',newer.id).status,'covered');
  rmSync(join(root,'.git','local','affected','lineage'),{recursive:true});
  assert.equal(run(root).status,'passed');
});
test('explicit ids from unrelated clones or two conflicting source paths cannot be used',t=>{
  const {root,b,execute,git,run,dir,install,base}=three(t);
  const original=run(root),other=join(dir,'independent');
  git('clone','--quiet',root,other);install(other);
  const command=['--all-affected','--source-run',original.id];
  assert.match(execute(command,{cwd:other,exit:1}),/来源/);
  const refusal=execute([...command,'--explain'],{cwd:b});
  assert.equal(refusal.base,base);
  assert.equal(refusal.reusedChecks.length,1);
  if(process.platform==='win32') {
    const ps=execute('-AllAffected -Explain -SourceRun '+original.id,{cwd:b,ps:true});
    assert.deepEqual(ps.requestedSources,[original.id]);
    // PowerShell can prepend its own tools to PATH.
    assert.equal(ps.reusedChecks.length,Number(ps.candidate.runtime===original.candidate.runtime));
  }
});

test('a fresh reservation fences every covered command before spawn without displacing an unrelated checkout',async t=>{
  const {root}=fixture(t);
  const {begin,finishEpochs,change,epochs,live,revoke}=await import('../lib/affected/lineage.mjs');
  const home=join(root,'local/affected');
  function run(tree,id,head=tree) {
    const r={id,head,candidate:{worktree:tree},proofPlan:[{key:'1'},{key:'2'}],results:[],reusedChecks:[],fresh:true};
    const marks=begin(home,r,[0,1]);
    r.results=[0,1].map(i=>({epoch:marks.get(i),index:i,input:'abc'}));
    return r;
  }
  const a=run('a','first'),b=run('b','second');
  change(home,db=>{for(const r of [a,b])finishEpochs(db,{...r,passed:true})});
  const retry=run('a','retry');
  change(home,db=>finishEpochs(db,{...retry,status:'failed',results:retry.results.slice(0,1)}));
  assert.equal(epochs(home).rows[retry.results[1].epoch.key].state,'not-run');
  assert.equal(live(epochs(home),a.id,a.results[1]),false);
  assert.equal(live(epochs(home),b.id,b.results[1]),true);
  revoke(home,undefined,['a']);
  assert.equal(live(epochs(home),b.id,b.results[1]),true);
  revoke(home,undefined,['b']);
  assert.equal(live(epochs(home),b.id,b.results[1]),false);
});
test('a reference can only expand the rows accepted by the intermediate target',async ()=>{
  const {permittedRows}=await import('../lib/affected/receipts.mjs');
  const rows=[{index:0},{index:1}];
  const parent={id:'A',results:rows};
  const child={id:'B',reusedChecks:[{run:'A',sourceIndex:1}]};
  assert.deepEqual(permittedRows(child,parent),[rows[1]]);
  assert.deepEqual(permittedRows(parent,parent),rows);
});

test('six CLI edits, forty-file supplement and archive-only final tree preserve the original partition',async()=>{
  const {jobs}=await import('../lib/affected/plan.mjs');
  const files=Array.from({length:46},(_,i)=>'packages/cli/tests/item'+String(i).padStart(2,'0')+'.test.ts');
  const plan=(selected,version)=>{
    const entries=Object.fromEntries(files.map((f,i)=>[f,version&&i<6?'changed':'same']));
    if(version===2) entries['docs/archives/x/review.md']='record';
    const checks=jobs({modules:['packages/cli'],changes:selected,tests:Object.fromEntries(selected.map(f=>[f,[]])),orderVersion:2});
    const rows=proof.proofPlan({entries,identity:{runtime:'same'}},checks);
    return rows.map((r,i)=>({...r,step:checks[i]}));
  };
  const a=plan(files,0),b=plan(files.slice(6),1),c=plan(files,2);
  const tests=rows=>rows.filter(r=>r.step.args[0]==='scripts/lib/affected/vitest.mjs');
  assert.deepEqual(tests(c).flatMap(r=>r.step.args.slice(2)),files);
  assert.ok(tests(c).every(r=>![...a,...b].some(s=>s.key===r.key)));
  assert.ok(a.some(r=>r.output&&c.some(s=>s.key===r.key)));
  assert.deepEqual(c.map(r=>r.key),plan(files,1).map(r=>r.key));
});

test('a healthy source cannot cover a failed or interrupted equivalent target',async t=>{
  const {root}=fixture(t);
  const {begin,change,finishEpochs,epochs,canBorrow}=await import('../lib/affected/lineage.mjs');
  const home=join(root,'local/affected');
  const r={id:'target',proofPlan:[{key:'same'}],candidate:{worktree:'target'},reusedChecks:[]};
  const e=begin(home,r,[0]).get(0);
  assert.equal(canBorrow(epochs(home),r,0),false);
  change(home,db=>finishEpochs(db,{...r,status:'failed',results:[{epoch:e}]}));
  assert.equal(canBorrow(epochs(home),r,0),false);
  const next=begin(home,r,[0]).get(0);
  change(home,db=>finishEpochs(db,{...r,passed:true,results:[{epoch:next}]}));
  assert.equal(canBorrow(epochs(home),r,0),true);
});

test('retirement protects referenced receipts and only detaches an explicitly reviewed private proof',async t=>{
  const {root}=fixture(t);
  const home=join(root,'local','affected');
  const {seal,reportPath,save,retire}=await import('../lib/affected/receipts.mjs');
  const {randomUUID}=await import('node:crypto');
  const a=randomUUID(),b=randomUUID(),c=randomUUID();
  for(const id of [a,b,c]) {
    const r={schemaVersion:2,status:'passed',id,sources:id===b?[a]:[]};
    save(reportPath(home,id),r);seal(home,r);
  }
  save(join(home,'latest.json'),{id:b});
  assert.deepEqual(retire(home,[a,b,c]),[c]);
  assert.throws(()=>retire(home,['..']));
  assert.throws(()=>retire(home,[a],true));
  assert.deepEqual(retire(home,[c],true),[c]);
  assert.deepEqual(retire(home,[a,b,c]),[]);
  assert.ok(readFileSync(reportPath(home,c),'utf8').includes(c));
});

test('rollback levels prohibit foreign reuse, a partial result or all reuse without narrowing the plan',t=>{
  const {root,b,run,execute,count}=three(t);
  const a=run(root);
  const ref=['--source-run',a.id];
  assert.equal(run(b,...ref).status,'covered');
  for(const policy of ['local','candidate','off']){
    const x=execute(['--all-affected','--explain'],{cwd:b,env:{APICC_AFFECTED_REUSE:policy}});
    assert.equal(x.checks.length,1);assert.equal(x.reusedChecks.length,0);
  }
  assert.match(execute(['--all-affected',...ref,'--reuse-policy','local'],{cwd:b,exit:1}),/来源/);
  const local=run(b,'--reuse-policy','local');
  assert.equal(local.results.length,1);
  assert.equal(run(b,'--reuse-policy','candidate').status,'covered');
  const no=run(b,'--reuse-policy','off');
  assert.equal(no.status,'passed');assert.equal(no.results.length,1);
  assert.equal(count(),3);
  assert.equal(run(b,'--reuse-policy','candidate').reusedChecks.length,1);
  const p=execute(['--all-affected','--explain','--reuse-policy','bad'],{cwd:b,exit:1});
  assert.match(p,/策略/);
  assert.match(execute(['--all-affected','--reuse-policy','normal'],{cwd:b,exit:1,env:{APICC_AFFECTED_REUSE:'off'}}),/策略/);
  if(process.platform==='win32') {
    const ps=execute('-AllAffected -ReusePolicy off -Explain',{cwd:b,ps:true});
    assert.equal(ps.reusedChecks.length,0);assert.equal(ps.policy,'off');
  }
});
test('candidate policy forbids subset reuse even if one whole command still matches',t=>{
  const {execute,put,code}=fixture(t);
  put('scripts/tests/requirements.test.mjs',code);
  execute(['--all-affected']);
  put('scripts/tests/requirements.test.mjs',code+'// edited');
  const partial=execute(['--all-affected','--explain']);
  assert.equal(partial.reusedChecks.length,1);
  const entire=execute(['--all-affected','--reuse-policy','candidate','--explain']);
  assert.deepEqual(entire.checks,partial.checks);
  assert.equal(entire.reusedChecks.length,0);
});

test('ordinary deltas cannot hide borrowed ancestry from a tightened policy or later revocation',t=>{
  const {c,b,git,execute,run,code}=three(t);
  git('-C',b,'switch','-qc','work');
  const a=run(c);
  const borrowed=run(b,'--source-run',a.id);
  assert.equal(borrowed.status,'covered');
  writeFileSync(join(b,'scripts/tests/requirements.test.mjs'),code);
  const delta=execute([],{cwd:b});
  assert.equal(delta.reused,borrowed.id);
  assert.equal(delta.results.length,1);
  assert.equal(execute(['--explain'],{cwd:b}).checks.length,0);
  assert.equal(execute(['--explain','--reuse-policy','local'],{cwd:b}).checks.length,2);
  execute(['--fresh'],{cwd:c});
  assert.equal(execute(['--explain'],{cwd:b}).checks.length,2);
});

test('ordinary rechecks supersede only equivalent slots; borrowed ordinary receipts retain the full parent proof',t=>{
  const {root,b,git,execute,run,code,file}=three(t);
  const first=execute([]);
  const repeated=execute(['--extra',file]);
  assert.equal(repeated.reused,first.id);
  assert.equal(execute(['--explain']).checks.length,0);
  const extra='scripts/tests/requirements.test.mjs';
  writeFileSync(join(root,extra),code);
  git('add',extra);git('commit','-qm','new check');
  const added=execute([]);
  assert.equal(added.reused,repeated.id);
  git('-C',b,'checkout','--quiet','--detach',git('rev-parse','HEAD'));
  const mixed=run(b,'--source-run',added.id);
  assert.equal(mixed.status,'covered');
  assert.equal(mixed.results.length,1);
  assert.equal(mixed.reusedChecks.length,1);
  assert.equal(mixed.reusedChecks[0].run,added.id);
  rmSync(join(root,'local','affected'),{force:true,recursive:true});
  assert.equal(run(b).results.length,0);
});

test('a verified local command wins over equivalent borrowed evidence',t=>{
  const {root,b,run}=three(t);
  const first=run(root),second=run(b);
  const replay=run(root,'--source-run',second.id,'--explain');
  assert.deepEqual(replay.sources,[first.id]);
  assert.equal(replay.checks.length,1);
});
test('an apparent hit with conflicting products or case counts cannot decide by source order',async()=>{
  const {unambiguous}=await import('../lib/affected/receipts.mjs');
  const a={run:'a',input:'i',counts:[],product:{kind:'directory',hash:'x'}};
  const b={...a,run:'b'};
  const other={...a,run:'c',input:'j'};
  assert.deepEqual(unambiguous([a,b,other]),[a,other]);
  assert.deepEqual(unambiguous([a,{...b,product:{...a.product,hash:'y'}},a,other]),[other]);
  assert.deepEqual(unambiguous([a,{...b,counts:[{passed:2}]}]),[]);
});

test('isolated successes survive an unrelated ordinary failure without promoting the failed report',t=>{
  const {execute,put,root,code,file,count}=fixture(t);
  const other='scripts/tests/requirements.test.mjs';
  put(other,"import test from 'node:test';test('broken',()=>{throw Error('unrelated')})");
  const first=execute(['--all-affected'],{exit:1});
  assert.equal(first.status,'failed');
  assert.equal(first.coverageComplete,false);
  assert.equal(count(),1);
  const repeated=execute(['--all-affected'],{exit:1});
  assert.deepEqual(repeated.reusedChecks.map(c=>c.run),[first.id]);
  put(other,code.replace("'ok'","'broken'"));
  const fixed=execute(['--all-affected']);
  assert.equal(fixed.status,'covered');
  assert.deepEqual(fixed.reusedChecks.map(c=>c.run),[first.id]);
  assert.deepEqual(fixed.results.map(r=>r.args[1]),[other]);
  assert.equal(count(),2);
  const read=id=>JSON.parse(readFileSync(join(root,'local/affected/runs',id+'.json')));
  assert.equal(read(first.id).status,'failed');
  assert.equal(execute(['--all-affected']).results.length,0);
  assert.equal(execute(['--all-affected','--fresh']).results.length,2);
  put(file,code+'// modified');
  assert.equal(execute(['--all-affected','--reuse-policy','off']).results.length,2);
});

test('mixed plans retain only commands with controlled isolated inputs',t=>{
  const {root,base,file}=fixture(t);
  const steps=[{tool:'node',args:['--test',file]},{tool:'node',args:['--test','scripts/tests/external.test.mjs']}];
  const frozen=candidate(snapshot(root,base),steps);
  assert.deepEqual(frozen.isolatedIndexes,[0]);
  assert.ok(frozen.restrictions.length);
  assert.equal(frozen.mandatory,false);
});

test('changing a helper remains a runtime input even for an independent script',()=>{
  const step={tool:'node',args:['--test','scripts/tests/requirements.test.mjs']};
  const key=h=>proof.proofPlan({identity:{runtime:'same'},entries:{'scripts/tests/helper.mjs':h}},[step])[0].key;
  assert.notEqual(key('passed'),key('would fail'));
});

test('mixed checkout keeps real HEAD for an unregistered group and freezes its independent sibling',t=>{
  const {put,execute,code}=fixture(t);
  put('scripts/tests/requirements.test.mjs',code);
  put('scripts/tests/read-head.test.mjs',"import test from 'node:test'; import {execFileSync} from 'node:child_process';test('head',()=>execFileSync('git',['rev-parse','HEAD']));");
  const original=execute(['--all-affected']);
  assert.deepEqual(original.isolatedIndexes,[0]);
  const next=execute(['--all-affected']);
  assert.equal(next.reusedChecks.length,1);
  assert.equal(next.reusedChecks[0].index,0);
  assert.equal(next.results[0].index,1);
});


test('one real failure does not conceal missing or cancelled members',async()=>{
  const {ordinaryFailure}=await import('../lib/affected/receipts.mjs');
  const a='scripts/tests/a.test.mjs', b='scripts/tests/b.test.mjs';
  const row={code:1,tool:'node',args:['--test',a,b],problems:[],
    counts:[{file:a,failed:1,passed:0},{file:b,failed:0,passed:2}]};
  assert.ok(ordinaryFailure(row));
  for(const patch of [{counts:row.counts.slice(0,1)},{signal:'SIGINT'}, {error:'EIO'},
    {counts:[row.counts[0],row.counts[0]]},{counts:[row.counts[0],{...row.counts[1],cancelled:1}]},
    {counts:[row.counts[0],{file:b,failed:0,passed:0}]},{problems:['missing evidence']}]){
    assert.equal(ordinaryFailure({...row,...patch}),false);
  }
});

test('only closed Maven and Vitest lists may use registered inputs, not shared processes',async()=>{
  const {closedMaven,closedVitest}=await import('../lib/affected/adapters.mjs');
  assert.ok(closedMaven('server/src/test/java/com/autumnharvestc/server/core/RoleEnumsTest.java'));
  assert.ok(!closedMaven('server/src/test/java/com/autumnharvestc/server/execution/WebhookTransportTest.java'));
  assert.ok(!closedMaven('sample/RoleEnumsTest.java'));
  assert.ok(closedVitest('packages/plugin-sdk/tests/contracts.test.ts'));
  assert.ok(!closedVitest('apps/runner-agent/tests/e2e-server.test.ts'));
});


test('an unreviewed replacement of a qualified suite never receives its proof eligibility',async t=>{
  const {root,put,base}=fixture(t);
  const role='server/src/test/java/com/autumnharvestc/server/core/RoleEnumsTest.java';
  const sdk='packages/plugin-sdk/tests/contracts.test.ts';
  put(role,'class RoleEnumsTest {String value = System.getenv("FEATURE");}');
  put(sdk,"import './external-service';");
  const {reviewed}=await import('../lib/affected/adapters.mjs');
  assert.deepEqual(reviewed(snapshot(root,base),[role,sdk],true),[]);
});

test('default planning leaves the JVM cohort intact until the offline pilot is enabled and reviewed',async()=>{
  const {jobs}=await import('../lib/affected/plan.mjs');
  const role='server/src/test/java/com/autumnharvestc/server/core/RoleEnumsTest.java';
  const other='server/src/test/java/com/autumnharvestc/server/core/GroupTest.java';
  const p={tests:{[role]:[],[other]:[]},changes:[],orderVersion:3,workerPolicy:{schedule:'auto',ordinary:2},
    modules:['server'],ciFailures:[],history:{},priority:{},extra:[],adapters:[]};
  const batches=p=>jobs(p).filter(s=>s.tool==='mvn'&&s.args.at(-1)==='test');
  assert.equal(batches(p).length,1);
  assert.equal(batches({...p,adapters:[role]}).length,2);
});


test('one stage inventory preserves raw names, rename, partial staging and conflict refusal',async t=>{
  const {root,base,git,put}=fixture(t);
  const {indexModes,hash}=await import('../lib/affected/git.mjs');
  const name='名字 with spaces.md';
  put(name,'stage');
  git('add',name);
  put(name,'working');
  const state=snapshot(root,base);
  assert.deepEqual(state.partial,[name]);
  assert.equal(state[indexModes].get(name),'100644');
  assert.equal(state.index,hash(git('ls-files','-s','-z')));
  assert.ok(state.files.includes(name));
  assert.ok(!JSON.stringify(state).includes('indexModes'));
  git('commit','-qam','parent');
  git('checkout','-qb','other');
  put(name,'remote');
  git('commit','-qam','other');
  git('checkout','-q','feature');
  put(name,'different');
  git('commit','-qam','different');
  assert.throws(()=>git('merge','other'));
  assert.throws(()=>snapshot(root,base),/合并冲突/);
});


test('offline eligibility requires the complete four-method report with every successful name exactly once',async()=>{
  const {checkOfflineXML}=await import('../lib/affected/adapters.mjs');
  const name='com.autumnharvestc.server.core.RoleEnumsTest';
  const methods=['roleRoundTripsAllValues','aclRoleRoundTripsAllValues','fromDbNullReturnsNull','fromDbUnknownValueFails'];
  const open='<testsuite name="'+name+'" tests="4" errors="0" skipped="0" failures="0">';
  const tags=methods.map(method=>'<testcase classname="'+name+'" name="'+method+'"/>');
  const valid=open+tags.join('')+'</testsuite>';
  assert.deepEqual(checkOfflineXML(valid),[...methods].sort());
  for(const bad of [open.slice(0,-1)+'/>',valid.slice(0,-1),valid.replace('tests="4"','tests="1"'),
      valid.replace(tags[1],tags[0]),valid.replace(tags[2],''),valid.replace(tags[0],tags[0].replace('/>','><error/></testcase>')),
      valid.replace(tags[1],'<!--'+tags[1]+'-->'),valid.replace(name,'Other'),valid.replace(tags[1],tags[1].replace(name,'Other'))])
    assert.throws(()=>checkOfflineXML(bad));
});

test('the worker side has to confirm the file, runtime and run independently of the configured maximum',async()=>{
  const {workerFact}=await import('../lib/affected/execution.mjs');
  const info={test:'packages/core/tests/a.test.ts',head:'head',run:'one',node:process.version,workerLimit:2,coordinator:100};
  const worker={...info,pid:200,thread:0,begin:50,end:90,sources:[]};
  assert.deepEqual(workerFact(info,worker),{pid:200,thread:0,begin:50,end:90,node:process.version});
  for(const patch of [{run:'old'},{head:'old'},{test:'other'},{node:'v1'},{pid:0},{end:0},{thread:-1},{pid:100},{sources:null}])
    assert.throws(()=>workerFact(info,{...worker,...patch}));
  assert.throws(()=>workerFact(info,undefined));
});


test('a proved mixed consumer checks real upstream bytes without preparing a second installation',async()=>{
  const {needsPrivateRoot}=await import('../lib/affected/proof-plan.mjs');
  const step={tool:'mvn',args:['test']};
  const frozen={isolatedIndexes:[2]};
  const row={index:2,dependencies:[0,1]};
  assert.equal(needsPrivateRoot(step,row,frozen,'reuse'),false);
  assert.equal(needsPrivateRoot(step,row,frozen,'execute'),true);
  assert.equal(needsPrivateRoot(step,row,{isolatedIndexes:[1,2]},'reuse'),true);
  assert.equal(needsPrivateRoot(step,row,{isolatedIndexes:[]},'execute'),false);
  assert.equal(needsPrivateRoot({args:['--test']},row,frozen,'execute'),false);
  assert.equal(needsPrivateRoot(step,{...row,output:'dist'},frozen,'reuse'),true);
});
