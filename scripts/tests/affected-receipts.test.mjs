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
  const preview=execute([...all,'--explain']);
  assert.deepEqual(Object.keys(preview.tests),[file]);
  assert.equal(preview.status,'planned');
  const second=execute(all);
  assert.equal(count(),1);
  assert.equal(second.status,'covered');
  assert.equal(second.passed,false);
  assert.equal(second.coverageComplete,true);
  assert.deepEqual(second.results,[]);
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
  for(const body of ['void 0;', "import test from 'node:test'; test.skip('nothing',()=>{});"]){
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
