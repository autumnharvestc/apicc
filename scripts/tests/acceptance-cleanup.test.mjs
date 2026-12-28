import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createLifecycle,retryCleanup,assertRunning } from '../acceptance/session-cleanup.mjs';
import { wireOnline, wireMapping } from '../acceptance/wire-online.mjs';

test('FC-06 wires both variables in the isolated local and online comparison project',()=>{
  const manual=`writeFileSync(other,readFileSync(other,'utf8').replace('variables: {}','variables: { mappedOrigin: "' + origin + '" }'));`;
  const globals="other.variables={mappedOrigin:mockOrigin,proxyOrigin:'http://workflow-mock:8789'};";
  const online=globals+"other.environments=structuredClone(project.environments).map(e=>({...e,id:randomUUID(),variables:{mappedOrigin:e.variables.fixtureOrigin}}));";
  const output=wireMapping(manual,online);
  assert.match(output.manual,/mappedOrigin:origin, item:'alpha'/);
  assert.match(output.online,/mappedOrigin:mockOrigin,proxyOrigin:.+,item:'alpha'/);
  assert.doesNotMatch(output.online,/mappedOrigin:e.variables/);
  assert.match(output.online,/id:randomUUID\(\),variables:\{\}/);
  assert.throws(()=>wireMapping(manual,globals),/受审模板/);
  assert.throws(()=>wireMapping(manual,online+online),/受审模板/);
  assert.throws(()=>wireMapping('',online),/受审模板/);
});

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'session-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const inventory=new Map(),removed=[];
  const blockers=new Set();
  const docker=args=>{
    const [kind,op]=args;
    if(op==='ls'){
      if(blockers.has('inspect'))throw Error('no daemon');
      const filter=args[args.indexOf('--filter')+1];
      return [...inventory].filter(([name,row])=>kind===row.kind&&(filter.startsWith('name=')?name.startsWith(filter.slice(5)):row.label===filter.slice(6)))
        .map(([name])=>name).join('\n');
    }
    if(op==='inspect')return inventory.get(args.at(-1))?.label;
    if(op==='rm'){
      const name=args.at(-1);
      if(blockers.has(kind))throw Error('in use');
      removed.push(name);inventory.delete(name);return '';
    }
    if(kind==='logs'||op==='stop')return '';
    throw Error('unknown command');
  };
  const scope=createLifecycle({root,docker,closed:async()=>!blockers.has('port')});
  for(const [kind,suffix] of [['container','-control'],['container','-git'],['volume','-control-data'],['network','']]){
    inventory.set(scope.prefix+suffix,{kind,label:scope.label});
  }
  inventory.set('unrelated',{kind:'volume',label:'other'});
  scope.track('https://127.0.0.1:4242');
  return {root,scope,docker,inventory,removed,blockers};
}

test('ZQ-05 finishes only after checking all inventories and owned ports',async t=>{
  const {scope,inventory,root}=fixture(t);
  assertRunning(root);
  await assert.rejects(retryCleanup(root),/重试/);
  await scope.finish();
  assert.deepEqual([...inventory.keys()],['unrelated']);
  assert.throws(()=>assertRunning(root),/已结束/);
  assert.equal(JSON.parse(readFileSync(join(root,'cleanup-state.json'))).status,'stopped');
});

for(const issue of ['container','network','volume','inspect','port','remote']){
  test('ZQ-05 leaves an isolated retry after '+issue+' failure',async t=>{
    const {scope,root,blockers,inventory,docker}=fixture(t);
    blockers.add(issue);
    await assert.rejects(scope.finish({remote:{close:async()=>{if(issue==='remote')throw Error('close');}}}),/未完成/);
    assert.throws(()=>assertRunning(root),/已结束/);
    blockers.clear();
    await retryCleanup(root,{docker,closed:async()=>true});
    assert.deepEqual([...inventory.keys()],['unrelated']);
    await assert.rejects(retryCleanup(root,{docker}),/重试/);
  });
}

test('ZQ-05 never removes an unlabelled object or an unrelated labelled resource',async t=>{
  const {scope,removed,inventory}=fixture(t);
  const unknown=scope.prefix+'-foreign';
  inventory.set(unknown,{kind:'container',label:'another-owner'});
  inventory.set('unrelated',{kind:'volume',label:scope.label});
  await assert.rejects(scope.finish(),/未完成/);
  assert.ok(!removed.includes(unknown)&&!removed.includes('unrelated'));
});

test('ZQ-05 refuses to patch an online launcher with unrecognized operation boundaries',()=>{
  assert.throws(()=>wireOnline('export function launch() {}',''),/入口/);
});

test('ZQ-05 disposable helpers avoid anonymous volumes and register listeners before later startup steps',()=>{
  const template=`export const serverImage = 'sample';
const username = 'sample';
  for (const image of [serverImage, agentImage, collaborationImage, fixtureImage]) {}
  mkdirSync(parent,{recursive:true});
  const prefix = 'apicc-synthetic';
  const control = prefix + '-control';
  const containers = [];
  const volumes = [];
  const tls = join(root,'tls');
  const close = async () => {};
  function volume(suffix) {
    docker(['volume', 'create', name]);
    volumes.push(name);
  }
  function run(name,args) {
    docker(['run', '--detach', '--init', ...args]);
    containers.push(name);
  }
  docker(['network', 'create', prefix]);
  function createTls(tls) {
    docker(['run', '--rm', '--network', 'none', serverImage]);
  }
  createTls(tls);
  async function startGitFixture() {
    await withGitSource(async fixture => { ready(fixture); await stop; });
  }
  git = await startGitFixture();
    const endpoint = base + '/api/v1';
    run(prefix + '-public-relay', ['--entrypoint', 'node', agentImage]);
    const adminOrigin = 'http://127.0.0.1:' + admin.address().port;
    run(mock, ['--network-alias', 'workflow-mock', agentImage]);
    const mockOrigin = 'http://127.0.0.1:' + publishedPort(mock, 8789);
    await readyMock();
    writeFileSync(connectionFile, []);
    console.log('已停止本次在线验证服务。');`;
  const git=`export const fixtureImage = 'sample';
export async function withGitSource(callback) {
  const docker = process.env.APICC_TEST_DOCKER || 'docker';
  container = await command(['create', '--init', fixtureImage]);
  if (container) await command(['rm',container]);
}`;
  const {online}=wireOnline(template,git);
  assert.match(online,/'-tls', '--rm', '--tmpfs', '\/data'/);
  assert.match(online,/'-public-relay', \['--tmpfs', '\/data'/);
  assert.match(online,/lifecycle\.track\(adminOrigin\);\s+run\(mock, \['--tmpfs', '\/data'/);
  assert.match(online,/lifecycle\.track\(mockOrigin\);\s+await readyMock\(\)/);
  assert.match(online,/lifecycle\.track\(remote\.endpoint\)/);
  for(const before of ['-public-relay','workflow-mock','admin.address().port','publishedPort(mock, 8789)']){
    assert.throws(()=>wireOnline(template.replace(before,'different'),git),/受审模板/);
  }
});
