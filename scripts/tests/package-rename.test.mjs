import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { hash } from '../lib/affected/git.mjs';
import { plan, jobs } from '../lib/affected/plan.mjs';
import { scopeReview, verifyScopeChange } from '../lib/affected/namespace.mjs';

const root=resolve(import.meta.dirname,'../..');
const read=f=>readFileSync(resolve(root,f),'utf8');
const clean=read('pnpm-lock.yaml');
const original=clean.replaceAll('@apitern/','@apicc/');
const dirs=['packages/cli','packages/core','packages/execution','packages/plugin-sdk',
  'apps/admin-web','apps/desktop','apps/collaboration-runtime','apps/runner-agent','apps/share-viewer'];
const current=Object.fromEntries(dirs.map(dir=>[dir,JSON.parse(read(dir+'/package.json'))]));
const prior=JSON.parse(JSON.stringify(current).replaceAll('@apitern/','@apicc/'));
test('only verified workspace scope substitutions can be submitted for manual review',()=>{
  assert(verifyScopeChange(original,clean,prior,current));
  for(const change of [clean.replace('link:','file:'),clean.replace('sha512-','sha512-0'),
    clean.replace('@apitern/core','@evil/core'),clean.replace('workspace:*','workspace:^'),original,clean+'\n']){
    assert.equal(verifyScopeChange(original,change,prior,current),false);
  }
  for(const bad of [ {name:'@apitern/wrong'}, {dependencies:{'@apitern/core':'*'}},
    {devDependencies:{extra:'1.0.0'}}, {optionalDependencies:{npm:'latest'}} ]){
    const altered=structuredClone(current);
    Object.assign(altered['packages/cli'],bad);
    assert.equal(verifyScopeChange(original,clean,prior,altered),false);
  }
});

test('scope review requires actual versioned inputs and refuses stale hashes or missing history', t => {
  const repo=mkdtempSync(resolve(tmpdir(),'apitern-rename-'));
  t.after(()=>rmSync(repo,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true});
  git('init','-q');
  const files=['pnpm-lock.yaml',...dirs.map(dir=>dir+'/package.json')];
  const write=(lock,manifests)=>{
    writeFileSync(resolve(repo,'pnpm-lock.yaml'),lock);
    for(const dir of dirs){
      mkdirSync(resolve(repo,dir),{recursive:true});
      writeFileSync(resolve(repo,dir,'package.json'),JSON.stringify(manifests[dir]));
    }
  };
  write(original,prior);
  git('-c','core.autocrlf=false','add','.');
  const base=git('write-tree').trim();
  write(clean,current);
  const content=Object.fromEntries(files.map(f=>[f,hash(readFileSync(resolve(repo,f)))]));
  const args={root:repo,base,files,changes:files,content};
  assert.equal(scopeReview(args)?.source,base);
  for(const update of [{base:'1'.repeat(40)},{files:files.slice(0,-1)},{changes:files.slice(1)},
    {content:{...content,'packages/cli/package.json':hash('stale')}}]){
    assert.equal(scopeReview({...args,...update}),undefined);
  }
});
test('renamed dynamic entries and process fixtures select their real consumers',()=>{
  const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
  const changes=['apps/desktop/tests/main/contract-ipc-types.test-d.ts','apps/desktop/tests/main/online/electron-execution-probe.mjs',
    'apps/runner-agent/src/stressWorkerChild.ts','apps/runner-agent/tests/fixtures/observed-coordinator.mjs',
    'apps/runner-agent/tests/runtime-semantics.d.mts','packages/cli/src/bin.ts','packages/execution/tests/sourceHost/git-tls-failure-child.mjs',
    'scripts/smoke-synchronization.mjs',...['oauth-worker-child','stress-diagnostic-cli','v3-exit-worker','v3-native-clock-worker'].map(f=>'packages/cli/tests/fixtures/'+f+'.mjs')];
  const p=plan({root,files,changes});
  assert.deepEqual(p.gaps,[]);
  for (const file of changes)assert(Object.values(p.tests).flat().some(reason=>reason.endsWith(file)),file);
});
test('explicit batch review cannot reuse a delivery approval and never drops the image verification',()=>{
  const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
  const file='Dockerfile.agent';
  const input={root,files,base:'a'.repeat(40),changes:[file],content:{[file]:hash(read(file))},reviewBatch:true};
  const preview=plan(input);
  assert(!preview.reviewed && preview.reviewDigest && preview.blocked.length);
  const approved={...input,reviewedInfrastructure:preview.reviewDigest};
  const batch=plan(approved);
  assert(batch.reviewed && !batch.allAffected && !batch.blocked.length);
  assert(jobs(batch).some(j=>j.args.includes('scripts/lib/affected/release-images.mjs') && j.args.includes(file)));
  for(const update of [{base:'b'.repeat(40)},{allAffected:true,reviewBatch:false},{reviewBatch:false},
    {quick:true},{content:{[file]:hash('other')}},{changes:[file,'deploy/unreviewed.yml']}]){
    const result=plan({...approved,...update});
    assert(!result.reviewed&&result.blocked.length);
  }
});
