import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {checkSourceSet, hashFiles, stageDeployment, verifyDeployment} from '../release-inventory.mjs';
import {deployImages} from '../release-deployment.mjs';

const {parse}=createRequire(new URL('../../packages/core/package.json',import.meta.url))('yaml');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const names=['apitern-server','apitern-collaboration','apitern-runner-agent'];
const version=checkSourceSet().version;
const inventory=join(import.meta.dirname,'../release-inventory.mjs');
function scratch(t) {
  const dir=mkdtempSync(join(tmpdir(),'apicc-offline-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  stageDeployment(dir);
  return dir;
}
test('RA-18 stages only public deployment inputs and keeps source builds independent',t=>{
  const dir=scratch(t), root=join(dir,'deploy');
  const yaml=file=>parse(readFileSync(join(root,file),'utf8'));
  const compose=yaml('docker-compose.yml'),runner=yaml('runner-agent/compose.yml');
  assert.equal(compose.services.server.image,'apitern-server:'+version);
  assert.equal(compose.services.collaboration.image,'apitern-collaboration:'+version);
  assert.equal(runner.services.control.image,'${APITERN_SERVER_IMAGE:-${APICC_SERVER_IMAGE:-apitern-server:'+version+'}}');
  assert.equal(runner.services.agent.image,'${APITERN_AGENT_IMAGE:-${APICC_AGENT_IMAGE:-apitern-runner-agent:'+version+'}}');
  assert.equal(runner.services.control.environment.APITERN_EXECUTION_MATERIALS_KEY_ID,'${APITERN_EXECUTION_MATERIALS_KEY_ID:-${APICC_EXECUTION_MATERIALS_KEY_ID:-primary}}');
  assert.match(readFileSync(join(root,'runner-agent/agent.env.example'),'utf8'),/^APITERN_EXECUTION_MATERIALS_KEY_ID=primary$/m);
  for(const service of [...Object.values(compose.services),...Object.values(runner.services)]){
    assert(!Object.hasOwn(service,'build'));
    assert.equal(service.pull_policy,'never');
  }
  const [pod]=yaml('k8s/deployment.yaml').spec.template.spec.containers;
  assert.equal(pod.image,'apitern-server:'+version);
  assert.equal(pod.imagePullPolicy,'Never');
  const local=parse(readFileSync(new URL('../../deploy/docker-compose.yml',import.meta.url),'utf8'));
  assert.equal(local.services.server.image,'apitern-server:local');
  assert.equal(local.services.server.build.dockerfile,'Dockerfile');
  assert.equal(local.services.collaboration.build.dockerfile,'Dockerfile.collaboration');
  assert.equal(verifyDeployment(dir,version),true);
  assert.throws(()=>stageDeployment(dir));
  const forbidden=join(root,'operator.env');
  writeFileSync(forbidden,'private example');
  assert.throws(()=>verifyDeployment(dir,version));
  rmSync(forbidden);
  writeFileSync(join(root,'k8s/deployment.yaml'),'image: apitern-server:local');
  assert.throws(()=>verifyDeployment(dir,version));
});

async function fixture(t) {
  const dir=scratch(t),revision='a'.repeat(40);
  mkdirSync(join(dir,'images'));
  const docker=names.map((name,index)=>{
    const tag=name+':'+version,configId='sha256:'+digest(name);
    writeFileSync(join(dir,'images',name+'.tar'),'fixture '+name);
    return {tag,platform:'linux/amd64',configId,id:configId,...(index===0?{
      descriptorId:'sha256:'+digest('index'),id:'sha256:'+digest('index'),manifestId:'sha256:'+digest('manifest')
    }:{})};
  });
  const manifest={format:1,product:'apitern',version,revision,docker,files:await hashFiles(dir)};
  const seal=()=>{
    const text=JSON.stringify(manifest);
    writeFileSync(join(dir,'RELEASE.json'),text);
    return digest(text);
  };
  const anchor=seal(),staged=new Map(),loads=[];
  const install=(image,id=image.configId)=>staged.set(image.tag,{id,platform:image.platform,revision,version});
  const engine={inspect:tag=>staged.get(tag),load:file=>{
    const index=names.findIndex(name=>join(dir,'images',name+'.tar')===file);
    assert(index>=0);loads.push(names[index]);install(docker[index]);
  }};
  const check=(mode='--load',...args)=>deployImages(dir,mode,anchor,args,engine);
  return {dir,docker,loads,engine,check,install,manifest,seal,anchor};
}

test('RA-18 runs the delivered file check outside the checkout, before contacting Docker',async t=>{
  const f=await fixture(t);
  const text=execFileSync(process.execPath,['deploy/images.mjs','--files',f.anchor],{cwd:f.dir,encoding:'utf8',windowsHide:true});
  for(const item of f.docker)assert(text.includes(item.tag+' '+item.configId));
  writeFileSync(join(f.dir,'deploy/runner-agent/compose.yml'),'tampered');
  await assert.rejects(f.check(),/archive/);
  assert.deepEqual(f.loads,[]);
});

test('RA-18 requires the OCI descriptor before a ctr import and retains legacy Docker support',async t=>{
  const f=await fixture(t);
  assert.deepEqual(await f.check('--descriptor',names[0]),[f.docker[0].descriptorId]);
  await assert.rejects(f.check('--descriptor',names[1]),/OCI descriptor/);
  await assert.rejects(f.check('--descriptor','other'),/OCI descriptor/);
  assert.deepEqual(f.loads,[]);
  await f.check('--id',names[1],f.docker[1].configId);
});

test('RA-18 rejects extra deployment inputs before import but leaves external private files alone',async t=>{
  const f=await fixture(t);
  writeFileSync(join(f.dir,'private.env'),'fixture');
  await f.check('--files');
  f.engine.inspect=()=>assert.fail('Do not contact Docker');
  for(const name of ['deploy/.env','deploy/runner-agent/compose.override.yml','images/extra.tar']){
    const extra=join(f.dir,name);
    writeFileSync(extra,'fixture');
    await assert.rejects(f.check(),/Unexpected deployment entry/);
    rmSync(extra);
  }
  mkdirSync(join(f.dir,'deploy/k8s/extra'));
  assert.throws(()=>verifyDeployment(f.dir,version),/Unexpected deployment entry/);
  await assert.rejects(f.check('--files'),/Unexpected deployment entry/);
});

test('RA-18 rejects a linked release root before creating deploy',t=>{
  const scratch=mkdtempSync(join(tmpdir(),'apicc-stage-link-'));
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  const target=join(scratch,'target'),alias=join(scratch,'alias');
  mkdirSync(target);
  symlinkSync(target,alias,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>stageDeployment(alias),/release root/);
  assert.throws(()=>execFileSync(process.execPath,[inventory,'--stage-deploy',alias],{stdio:'pipe'}),
    error=>error.status===1&&/release root/.test(String(error.stderr)));
  assert.deepEqual(readdirSync(target),[]);
});

test('RA-18 linked inventory commands cannot silently skip verification or staging',t=>{
  const scratch=mkdtempSync(join(tmpdir(),'apicc-inventory-link-'));
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  const target=join(scratch,'target');
  mkdirSync(target);
  let alias=join(scratch,'inventory.mjs');
  try{symlinkSync(inventory,alias,'file');}
  catch(error){
    if(process.platform!=='win32'||error.code!=='EPERM')throw error;
    const dir=join(scratch,'scripts');
    symlinkSync(join(import.meta.dirname,'..'),dir,'junction');
    alias=join(dir,'release-inventory.mjs');
  }
  for(const mode of ['--verify','--stage-deploy']){
    assert.throws(()=>execFileSync(process.execPath,[alias,mode,target],{stdio:'pipe'}),
      error=>error.status===1&&/linked entry/.test(String(error.stderr)));
  }
  assert.deepEqual(readdirSync(target),[]);
  execFileSync(process.execPath,[inventory,'--stage-deploy',target],{stdio:'pipe'});
  assert.equal(verifyDeployment(target,version),true);
});

test('RA-18 refuses a linked CLI entry instead of silently exiting successfully',async t=>{
  const f=await fixture(t);
  const entry=join(f.dir,'deploy/images.mjs');
  let alias=join(f.dir,'linked.mjs');
  try{symlinkSync(entry,alias,'file');}
  catch(error){
    if(process.platform!=='win32'||error.code!=='EPERM')throw error;
    const dir=join(f.dir,'linked');
    symlinkSync(join(f.dir,'deploy'),dir,'junction');
    alias=join(dir,'images.mjs');
  }
  for(const options of [[],['--preserve-symlinks-main']]){
    assert.throws(()=>execFileSync(process.execPath,[...options,alias,'--files',f.anchor],{cwd:f.dir,stdio:'pipe'}),
      error=>error.status===1&&/linked entry/.test(String(error.stderr)));
  }
});

test('RA-18 refuses archive drift and tag drift before any load',async t=>{
  const f=await fixture(t);
  await assert.rejects(deployImages(f.dir,'--load','0'.repeat(64),[],f.engine));
  f.install(f.docker[2],'sha256:'+digest('unrelated'));
  await assert.rejects(f.check(),/identity/);
  assert.deepEqual(f.loads,[]);
  f.install(f.docker[2]);
  writeFileSync(join(f.dir,'images',names[1]+'.tar'),'different bytes');
  await assert.rejects(f.check(),/archive/);
  assert.deepEqual(f.loads,[]);
});

test('RA-18 verifies loaded and running IDs, supports OCI and config IDs, and never replaces matching tags',async t=>{
  const f=await fixture(t);
  f.install(f.docker[0],f.docker[0].descriptorId);
  await f.check('--files');
  await assert.rejects(f.check('--check'));
  assert.deepEqual(f.loads,[]);
  await f.check();
  assert.deepEqual(f.loads,names.slice(1));
  await f.check('--check');
  await f.check();
  assert.deepEqual(f.loads,names.slice(1));
  for(const id of [f.docker[0].configId,f.docker[0].id,'docker.io/library/apitern-server@'+f.docker[0].manifestId])
    await f.check('--id','apitern-server',id);
  await assert.rejects(f.check('--id','apitern-server',f.docker[1].id));
  await assert.rejects(f.check('--id','apitern-server',''));
  f.engine.inspect=tag=>({id:f.docker.find(i=>i.tag===tag).id,platform:'linux/amd64',revision:'c'.repeat(40),version});
  await assert.rejects(f.check('--check'));
  f.engine.inspect=tag=>({id:f.docker.find(i=>i.tag===tag).id,platform:'linux/amd64',revision:f.manifest.revision,version:'different'});
  await assert.rejects(f.check('--check'));
});

test('RA-18 rejects a wrong delivery tag and checks Docker after load',async t=>{
  const f=await fixture(t);
  const tag=f.docker[0].tag;
  f.docker[0].tag='apitern-server:local';
  await assert.rejects(deployImages(f.dir,'--load',f.seal(),[],f.engine));
  f.docker[0].tag=tag;f.seal();
  f.engine.load=()=>{};
  await assert.rejects(f.check(),/missing/);
});
