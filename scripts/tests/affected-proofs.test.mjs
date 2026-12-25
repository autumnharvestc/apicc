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
  writeFileSync(join(artifacts,'apicc-server-1.jar'),'first');
  const fact=proof.product(artifacts,'jar');
  proof.restore(artifacts,out,fact);
  assert.equal(readFileSync(join(out,'apicc-server-1.jar'),'utf8'),'first');
  assert.throws(()=>proof.restore(artifacts,out,fact));
  writeFileSync(join(artifacts,'apicc-server-1.jar'),'updated');
  assert.throws(()=>proof.restore(artifacts,join(dir,'invalid'),fact));
  assert.equal(readFileSync(join(out,'apicc-server-1.jar'),'utf8'),'first');
  writeFileSync(join(artifacts,'apicc-server-2.jar'),'second');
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

test('installed inputs and executable wrappers are frozen independently, symlinks are remapped within the private root only', t=>{
  const {root,put,base}=fixture(t);
  put('packages/plugin-sdk/package.json','{"name":"@apicc/plugin-sdk","scripts":{"build":"tsc -p tsconfig.build.json"}}');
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
