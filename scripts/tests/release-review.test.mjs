import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { hash } from '../lib/affected/git.mjs';
import { plan, jobs } from '../lib/affected/plan.mjs';
import { checkImageConfig,workspaceCommentsOnly } from '../lib/affected/release-images.mjs';

const root=resolve(import.meta.dirname,'../..');
const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const images=['Dockerfile','Dockerfile.agent','Dockerfile.collaboration'];
test('real runner entry, plugin files and copied standalone sync fixture keep their consumers',()=>{
  for(const [file,expected] of [
    ['apps/runner-agent/src/main.ts',['registration','bootstrap-tls','e2e-server']],
    ['packages/cli/tests/fixtures/installed-source-sync.mjs',['cli-package']],
    ...['index.js','apicc-plugin.json'].map(name=>['packages/cli/tests/fixtures/sample-plugin/'+name,['stress-worker','automation-history','plugins-cmd']])
  ]){
    const result=plan({root,files,changes:[file]});
    assert.deepEqual(result.gaps,[]);
    for(const name of expected)assert.ok(Object.keys(result.tests).some(x=>x.endsWith('/'+name+'.test.ts')));
  }
});
test('only comment edits that also leave parsed workspace settings unchanged qualify',()=>{
  const before='allowBuilds:\n  # old\n  example: true\n';
  assert.ok(workspaceCommentsOnly(before,before.replace('# old','# new')));
  assert.ok(!workspaceCommentsOnly(before,before.replace('true','false')));
  assert.ok(!workspaceCommentsOnly('setting: |\n  # before\n','setting: |\n  # after\n'));
});
test('private build must prove identity and non-root runtime',()=>{
  const config={Os:'linux',Architecture:'amd64',Config:{User:'apicc',Entrypoint:['java','-jar','/app/app.jar'],
    Labels:{'org.opencontainers.image.title':'apitern-server','org.opencontainers.image.version':'v','org.opencontainers.image.revision':'review','org.opencontainers.image.licenses':'MIT'}}};
  checkImageConfig('Dockerfile',config,'v','review');
  for(const entry of [['java','-jar','/app/app.jar.old'],['java','other','/app/app.jar']])
    assert.throws(()=>checkImageConfig('Dockerfile',{...config,Config:{...config.Config,Entrypoint:entry}},'v','review'));
  const agent={...config,Config:{...config.Config,User:'node',WorkingDir:'/app',
    Labels:{...config.Config.Labels,'org.opencontainers.image.title':'apitern-runner-agent'},
    Entrypoint:['node','apps/runner-agent/dist/main.js'],Cmd:['/run/apicc/deployment.json']}};
  checkImageConfig('Dockerfile.agent',agent,'v','review');
  const collaboration = {...agent,Config:{...agent.Config,Cmd:[],Labels:{...config.Config.Labels,
    'org.opencontainers.image.title':'apitern-collaboration'},Entrypoint:JSON.parse(readFileSync('Dockerfile.collaboration','utf8').split('ENTRYPOINT ').at(-1))}};
  checkImageConfig('Dockerfile.collaboration',collaboration,'v','review');
  for(const [path,input] of [['Dockerfile',config],['Dockerfile.agent',agent],['Dockerfile.collaboration',collaboration]]){
    for(const title of [undefined,'obsolete']){
      const Labels={...input.Config.Labels,'org.opencontainers.image.title':title};
      assert.throws(()=>checkImageConfig(path,{...input,Config:{...input.Config,Labels}},'v','review'));
    }
  }
  for(const patch of [{Cmd:[]},{WorkingDir:'/'},{Entrypoint:['node','other.js','apps/runner-agent/dist/main.js']}])
    assert.throws(()=>checkImageConfig('Dockerfile.agent',{...agent,Config:{...agent.Config,...patch}},'v','review'));
  assert.throws(()=>checkImageConfig('Dockerfile.collaboration',{...agent,Config:{...agent.Config,Cmd:null,
    Entrypoint:['/bin/sh','-c','echo apps/collaboration-runtime/dist/main.js']}},'v','review'));
  assert.throws(()=>checkImageConfig('Dockerfile',{...config,Config:{...config.Config,User:'root'}},'v','review'));
  assert.throws(()=>checkImageConfig('Dockerfile',config,'v','stale'));
  assert.throws(()=>checkImageConfig('Dockerfile.agent',config,'v','review'));
});
const input={root,files,base:'c'.repeat(40),changes:images,allAffected:true,
  content:Object.fromEntries(images.map(path=>[path,hash(readFileSync(join(root,path)))]))};

test('distribution image changes need the exact review, a build and an independent inventory test',()=>{
  const candidate=plan(input);
  assert.equal(candidate.blocked.length,3);
  assert.match(candidate.reviewDigest,/^[0-9a-f]{64}$/);
  const approved={...input,reviewedInfrastructure:candidate.reviewDigest};
  const accepted=plan(approved);
  assert.deepEqual([accepted.gaps,accepted.blocked],[[],[]]);
  assert.ok(accepted.tests['scripts/tests/release-inventory.test.mjs']);
  assert.ok(accepted.tests['scripts/tests/release-review.test.mjs']);
  assert.deepEqual(jobs(accepted).filter(c=>c.args[0]==='scripts/lib/affected/release-images.mjs')
    .map(c=>c.args.slice(1)),[images]);
  for(const change of [{base:'b'.repeat(40)},{allAffected:false},{quick:true},
    {changes:images.slice(1)},{content:{...input.content,Dockerfile:hash('edited')}},
    {files:files.filter(f=>f!=='scripts/tests/release-inventory.test.mjs')},
    {changes:[...images,'Dockerfile.unreviewed'],content:{...input.content,'Dockerfile.unreviewed':hash('x')}}]){
    const wrong=plan({...approved,...change});
    assert.ok(wrong.blocked.length);
    assert.ok(!wrong.reviewed);
  }
});
