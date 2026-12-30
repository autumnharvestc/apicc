import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { hash } from '../lib/affected/git.mjs';
import { plan,jobs } from '../lib/affected/plan.mjs';
import { checkRendered } from '../lib/affected/materials-compose.mjs';

const overlay='deploy/docker-compose.materials.yml';
const root=resolve(import.meta.dirname,'../..');
const {parse}=createRequire(new URL('../../packages/core/package.json',import.meta.url))('yaml');

test('restored database must be paired with an explicitly supplied external, read-only key file',()=>{
  const {services}=parse(readFileSync(resolve(root,overlay),'utf8'));
  assert.deepEqual(Object.keys(services),['server']);
  const {environment,volumes}=services.server;
  assert.deepEqual(Object.keys(environment).sort(),['APITERN_EXECUTION_MATERIALS_KEY_ID','APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE']);
  assert.equal(volumes.length,1);
  const [key]=volumes;
  assert.equal(key.type,'bind');
  assert.match(key.source,/^\$\{APITERN_MASTER_KEY_FILE:-\$\{APICC_MASTER_KEY_FILE:-\}\}$/);
  assert.equal(key.read_only,true);
  assert.equal(key.bind.create_host_path,false);
  assert.equal(key.target,'/run/apicc/materials-key');
  assert.equal(environment.APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE,key.target);
  assert.equal(environment.APITERN_EXECUTION_MATERIALS_KEY_ID,'${APITERN_EXECUTION_MATERIALS_KEY_ID:-${APICC_EXECUTION_MATERIALS_KEY_ID:-primary}}');
});

test('merged materials configuration keeps the restore key and user data',()=>{
  const mount={type:'bind',target:'/run/apicc/materials-key',source:'/sample',read_only:true};
  const server={volumes:[mount,{type:'volume',target:'/data',source:'apicc-data'}],environment:{
    APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE:mount.target,APITERN_EXECUTION_MATERIALS_KEY_ID:'secondary'}};
  const check=()=>checkRendered({services:{server}},'secondary','/sample');
  check();
  server.environment.APITERN_EXECUTION_MATERIALS_KEY_ID='primary';assert.throws(check);
  server.environment.APITERN_EXECUTION_MATERIALS_KEY_ID='secondary';
  server.environment.APICC_EXECUTION_MATERIALS_KEY_ID='secondary';
  server.environment.APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE=mount.target;
  check();
  server.environment.APICC_EXECUTION_MATERIALS_KEY_ID='unexpected';assert.throws(check);
  delete server.environment.APICC_EXECUTION_MATERIALS_KEY_ID;
  server.environment.APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE='/different';assert.throws(check);
  delete server.environment.APICC_EXECUTION_MATERIALS_MASTER_KEY_FILE;
  mount.bind={create_host_path:true};assert.throws(check);delete mount.bind;
  mount.source='/different';assert.throws(check);mount.source='/sample';
  mount.read_only=false;assert.throws(check);mount.read_only=true;
  server.volumes[1].source='apitern-data';assert.throws(check);server.volumes[1].source='apicc-data';
  server.volumes.push({type:'volume',target:'/data',source:'apitern-data'});assert.throws(check);server.volumes.pop();
  server.volumes[1].read_only=true;
  assert.throws(check);
  server.volumes.pop();
  assert.throws(check);
});

test('material overlay requires exact review, compose validation and a real materials API test',()=>{
  const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
  const value={root,files,base:'d'.repeat(40),changes:[overlay],content:{[overlay]:hash(readFileSync(resolve(root,overlay)))},allAffected:true};
  const first=plan(value);
  const own=plan({...value,changes:['scripts/tests/materials-overlay.test.mjs']});
  assert.ok(Object.keys(own.tests).some(file=>file.endsWith('/ExecutionMaterialsApiTest.java')));
  assert.ok(first.blocked.length);
  assert.match(first.reviewDigest,/^[a-f0-9]{64}$/);
  const approved={...value,reviewedInfrastructure:first.reviewDigest};
  const current=plan(approved);
  assert.deepEqual([current.blocked,current.gaps],[[],[]]);
  assert.ok(Object.keys(current.tests).some(file=>file.endsWith('/ExecutionMaterialsApiTest.java')));
  for (const file of ['scripts/tests/deployment-templates.test.mjs','scripts/tests/release-deployment.test.mjs']) {
    assert.ok(current.tests[file]?.some(reason => reason.includes(overlay)), file);
    assert.ok(jobs(current).some(job => job.args[0]==='--test' && job.args.includes(file)));
  }
  const step=jobs(current).find(step=>step.tool==='docker'&&step.args.includes(overlay));
  assert.ok(step.args.includes('deploy/docker-compose.yml'));
  assert.deepEqual(step.args.slice(-2),['config','--quiet']);
  assert.equal(step.env.APITERN_SERVER_ENV_FILE,'.env.example');
  assert.equal(step.env.APITERN_MASTER_KEY_FILE,'/review/unused-dummy-path');
  assert.ok(plan({...approved,content:{[overlay]:hash('updated')}}).blocked.length);
  assert.ok(plan({...approved,allAffected:false}).blocked.length);
  for(const file of ['deploy/docker-compose.yml','deploy/.env.example']){
    const input={...value,changes:[file],content:{[file]:hash(readFileSync(resolve(root,file)))}};
    const covered=plan({...input,reviewedInfrastructure:plan(input).reviewDigest});
    assert.ok(covered.tests['scripts/tests/materials-overlay.test.mjs']);
    assert.ok(jobs(covered).some(step=>step.args.includes('scripts/lib/affected/materials-compose.mjs')));
  }
});
