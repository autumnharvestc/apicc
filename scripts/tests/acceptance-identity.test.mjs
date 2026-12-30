import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { requiredKitFiles,requireKit,verifyKit,verifyFiles,getAnchor } from '../acceptance/verify-files.mjs';
import { installCliLaunchers, renameKitEntry } from '../acceptance/wire-online.mjs';
import * as identities from '../acceptance/image-identity.mjs';
import { rowTemplate } from './fixtures/row-template.mjs';
const { imageRoles,checkImages }=identities;
const sample=new Map([...rowTemplate()].map(([file,text])=>['workspace-template/'+file,text]));
const content=name=>sample.get(name)??(name==='apicc-cli.cmd'?'apitern-cli.cmd':name);

const digest=text=>createHash('sha256').update(text).digest('hex');
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'kit 中文-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const write=(name,text)=>writeFileSync(join(root,name),text);
  const rows=['a.txt','b.txt'].map(name=>digest(name)+'  '+name);
  for(const name of ['a.txt','b.txt'])write(name,name);
  const manifest=lines=>{
    const body=lines.join('\r\n')+'\r\n';
    write('SHA256SUMS.txt',body);
    return digest(body);
  };
  return {root,write,rows,manifest,anchor:manifest(rows)};
}

test('ZQ-06 rejects extra files, omitted, repeated and aliased paths even under a trusted list',async t=>{
  const {root,manifest,rows,anchor,write}=fixture(t);
  assert.equal(await verifyFiles(root,{anchor}),2);
  write('extra.txt','extra');
  await assert.rejects(verifyFiles(root,{anchor}),/清单外/);
  rmSync(join(root,'extra.txt'));
  for(const invalid of [[rows[0]],[...rows,rows[0]],[...rows,rows[0].replace('a.txt','A.txt')],
    [...rows,rows[0].replace('a.txt','../a.txt')],[...rows,rows[0].replace('a.txt','a.txt:stream')]]){
    await assert.rejects(verifyFiles(root,{anchor:manifest(invalid)}));
  }
});

test('ZQ-06 fails if required deliverables are absent from both the trusted list and the package',async t=>{
  const {root,manifest,rows,write}=fixture(t);
  const full=[...rows];
  for(const name of requiredKitFiles){
    mkdirSync(dirname(join(root,name)),{recursive:true});
    write(name,content(name));
    full.push(digest(content(name))+'  '+name);
  }
  assert.equal(await verifyKit(root,{anchor:manifest(full)}),full.length);
  const positive=requiredKitFiles.find(name=>name.endsWith('/726f772d63757272656e74.62617365.yaml'));
  assert.ok(positive);
  const unbound=content(positive).replace(/dataDriver:\n  kind: dataset\n  datasetId: [^\n]+\n/,'');
  assert.notEqual(unbound,content(positive));
  write(positive,unbound);
  const wrong=manifest(full.map(line=>line.endsWith('  '+positive)?digest(unbound)+'  '+positive:line));
  assert.equal(await verifyFiles(root,{anchor:wrong}),full.length);
  for(const afterUse of [false,true])await assert.rejects(verifyKit(root,{anchor:wrong,afterUse}),/RC2-15/);
  write(positive,content(positive));
  for(const name of ['online-images.tar','win-unpacked/resources/app.asar','cli-portable/dist/bin.js',
    'workspace-template.mjs',positive,
    'workspace-template/apitern.workspace.yaml','approved-images.json','cli-portable/read-guards.mjs',
    'fixtures/openapi-v1.json','fixtures/openapi-v2.json','fixtures/contract-orders.json','fixtures/sample-curl.txt']){
    rmSync(join(root,name));
    const incomplete=full.filter(row=>!row.endsWith('  '+name));
    const anchor=manifest(incomplete);
    assert.equal(await verifyFiles(root,{anchor}),incomplete.length);
    await assert.rejects(verifyKit(root,{anchor,afterUse:true}),/必需文件/);
    write(name,content(name));
  }
  write('win-unpacked/ApiTern-Desktop.exe','');
  const empty=full.map(row=>row.endsWith('  win-unpacked/ApiTern-Desktop.exe')?digest('')+'  win-unpacked/ApiTern-Desktop.exe':row);
  await assert.rejects(verifyKit(root,{anchor:manifest(empty)}),/必需文件/);
  await assert.rejects(identities.verifyImages(root,()=>assert.fail('查镜像前必须核包'),{},manifest(full)),/摘要|文件/);
});

test('ZQ-06 requires the independent manifest digest, detects changed bytes and separates post-run roots',async t=>{
  const {root,manifest,rows,anchor,write}=fixture(t);
  await assert.rejects(verifyFiles(root,{anchor:''}),/核准/);
  write('a.txt','changed');
  await assert.rejects(verifyFiles(root,{anchor}),/摘要/);
  manifest([digest('changed')+'  a.txt',rows[1]]);
  await assert.rejects(verifyFiles(root,{anchor}),/核准/);
  write('a.txt','a.txt');manifest(rows);
  mkdirSync(join(root,'_online-sessions'));write('_online-sessions/generated','test');
  await assert.rejects(verifyFiles(root,{anchor}),/运行目录/);
  assert.equal(await verifyFiles(root,{anchor,afterUse:true}),2);
  write('_other','test');
  await assert.rejects(verifyFiles(root,{anchor,afterUse:true}),/清单外/);
});

const revision='b'.repeat(40);
test('ZQ-06 checks every existing tag before loading and refuses any uncertain match',()=>{
  const {approved,inspect}=imageFixture();
  const items=Object.values(approved.images);
  const file='online-images.tar';
  function attempt(missing,change){
    const loaded=[],listed=[];
    const docker=args=>{
      if(args[0]==='load'){loaded.push(args);return '';}
      const tag=args.at(-1);
      const image=inspect(tag);
      if(args[1]==='ls'){
        listed.push(tag);
        assert.deepEqual(args,['image','ls','--no-trunc','--quiet',tag]);
        if(tag===items.at(-1).tag&&change==='query')throw Error('query denied');
        if(tag===items.at(-1).tag&&change==='ambiguous')return image.id+'\n'+image.id;
        if(tag===items.at(-1).tag&&change==='wrong')return 'sha256:'+digest('foreign');
        return missing.has(tag)?'':image.id;
      }
      assert.equal(args[1],'inspect');
      if(tag===items.at(-1).tag&&change==='retag')image.id='sha256:'+digest('retagged');
      if(tag===items.at(-1).tag&&change==='platform')image.platform='linux/arm64';
      if(tag===items.at(-1).tag&&change==='revision')image.revision='a'.repeat(40);
      return [image.id,image.platform,image.revision].join('|');
    };
    const load=()=>identities.loadApprovedArchive(approved,{},file,docker);
    if(change)assert.throws(load,/核准|query denied/);else load();
    assert.deepEqual(listed,items.map(item=>item.tag));
    assert.deepEqual(loaded,change||!missing.size?[]:[['load','--input',file]]);
  }
  for(const change of ['wrong','query','retag','platform','revision','ambiguous'])
    attempt(new Set([items[0].tag]),change);
  attempt(new Set());
  attempt(new Set([items[2].tag]));
  attempt(new Set(items.map(item=>item.tag)));
});

function imageFixture(){
  const images=Object.fromEntries(imageRoles.map((role,index)=>[role,{
    tag:'synthetic-'+role+':checked',id:'sha256:'+digest(String(index)),platform:'linux/amd64',source:'label',
  }]));
  const approved={format:1,revision,images};
  const inspect=tag=>{
    const {id,platform}=Object.values(images).find(item=>item.tag===tag);
    return {id,platform,revision};
  };
  return {approved,inspect};
}

test('ZQ-06 fails closed for a retagged image, a different platform, missing build proof or missing role',()=>{
  const {approved,inspect}=imageFixture();
  checkImages(approved,inspect);
  for(const mismatch of [{id:'sha256:'+digest('replacement')},{platform:'linux/arm64'},{revision:''},{revision:'c'.repeat(40)}]){
    assert.throws(()=>checkImages(approved,tag=>({...inspect(tag),...mismatch})));
  }
  delete approved.images.fixture;
  assert.throws(()=>checkImages(approved,inspect));
});

test('ZQ-06 permits a matching independently supplied build record for an unlabelled image only',()=>{
  const {approved,inspect}=imageFixture();
  const server=approved.images.server;
  server.source='build-record';
  const read=tag=>({...inspect(tag),...(tag===server.tag?{revision:''}:{})});
  const record={revision,role:'server',id:server.id,platform:server.platform,tag:server.tag};
  assert.throws(()=>checkImages(approved,read));
  assert.throws(()=>checkImages(approved,read,{server:{...record,id:'sha256:'+digest('wrong')}}));
  checkImages(approved,read,{server:record});
});

test('ZQ-06 checks the saved archive independently of already present daemon tags',()=>{
  const {approved}=imageFixture();
  const files=new Map();
  const add=(value)=>{
    const bytes=Buffer.from(JSON.stringify(value)),sha=digest(bytes);
    files.set('blobs/sha256/'+sha,bytes);
    return 'sha256:'+sha;
  };
  const manifest=[],index={manifests:[]};
  for(const [role,it] of Object.entries(approved.images)){
    const layer=add({testLayer:role});
    it.id=add({os:'linux',architecture:'amd64',config:{Labels:{'org.opencontainers.image.revision':revision}},role,rootfs:{diff_ids:[layer]}});
    const desc={digest:add({config:{digest:it.id},layers:[{digest:layer}]}),platform:{architecture:'amd64',os:'linux'}};
    manifest.push({Config:'blobs/sha256/'+it.id.slice(7),RepoTags:[it.tag],Layers:['blobs/sha256/'+layer.slice(7)]});
    index.manifests.push({annotations:{'io.containerd.image.name':'docker.io/library/'+it.tag},digest:add({manifests:[desc]})});
  }
  const names=new Set(['manifest.json','index.json',...files.keys()]);
  const verify=(legacy,oci=index)=>identities.checkArchive(approved,path=>
    path==='manifest.json'?Buffer.from(JSON.stringify(legacy)):
    path==='index.json'?Buffer.from(JSON.stringify(oci)):files.get(path),names);
  verify(manifest);
  const mislabeled=structuredClone(index);
  mislabeled.manifests[0].platform={os:'linux',architecture:'arm64'};
  assert.throws(()=>verify(manifest,mislabeled),/平台/);
  names.delete(manifest[0].Layers[0]);
  assert.throws(()=>verify(manifest),/缺少层/);
  names.add(manifest[0].Layers[0]);
  assert.throws(()=>verify([{...manifest[0],Layers:manifest[1].Layers},...manifest.slice(1)]),/分层目录/);
  assert.throws(()=>verify([{...manifest[0],Layers:[]},...manifest.slice(1)]),/缺少层/);
  const original=approved.images.server.id;
  approved.images.server.id=index.manifests[0].digest;
  verify(manifest);
  approved.images.server.id=index.manifests[1].digest;
  assert.throws(()=>verify(manifest));
  approved.images.server.id=original;
  for(const wrong of [manifest.slice(1),[...manifest,manifest[0]],
    [{...manifest[0],Config:manifest[1].Config},...manifest.slice(1)],
    [{...manifest[0],RepoTags:[...manifest[0].RepoTags,'extra:v1']},...manifest.slice(1)]])assert.throws(()=>verify(wrong));
  const wrong=structuredClone(index);
  wrong.manifests[0].digest=wrong.manifests[1].digest;
  assert.throws(()=>verify(manifest,wrong));
  const extra=structuredClone(index);
  extra.manifests.push({digest:index.manifests[0].digest,annotations:{'io.containerd.image.name':'unexpected:tag'}});
  assert.throws(()=>verify(manifest,extra));
  files.set(manifest[0].Config,files.get(manifest[1].Config));
  assert.throws(()=>verify(manifest));
});

test('independent acceptance anchors accept either prefix and never reveal conflicting values', async()=>{
  const current='APITERN_APPROVED_MANIFEST_SHA256',old='APICC_APPROVED_MANIFEST_SHA256';
  const prior=[process.env[current],process.env[old]];
  const control=digest('approved'),wrong=digest('other');
  try{
    for(const [one,two] of [[control,undefined],[undefined,control],[control,control],[control,wrong]]){
      for(const [name,value] of [[current,one],[old,two]]){
        if(value===undefined)delete process.env[name];
        else process.env[name]=value;
      }
      if(two===wrong){
        await assert.rejects(getAnchor(),error=>error.message.includes('冲突')&&!error.message.includes(control)&&!error.message.includes(wrong));
      }else assert.equal(await getAnchor(),control);
    }
  }finally{
    [current,old].forEach((name,i)=>{if(prior[i]===undefined)delete process.env[name];else process.env[name]=prior[i]});
  }
});

test('both isolated CLI aliases are identical and the launcher retains its private profile',t=>{
  const {root}=fixture(t);
  installCliLaunchers(root);
  const primary=readFileSync(join(root,'apitern-cli.cmd'),'utf8');
  assert.equal(primary,readFileSync(join(root,'apicc-cli.cmd'),'utf8'));
  assert.match(primary,/cli-portable\\cli-launch\.mjs/);
  assert.match(primary,/%\*/);
  assert.throws(()=>installCliLaunchers(root));
  assert.equal(renameKitEntry("apicc.exe @apicc/core apicc.workspace.yaml .apicc apicc-cli.cmd"),
    "ApiTern-Desktop.exe @apitern/core apitern.workspace.yaml .apicc apitern-cli.cmd");
});

test('a freshly anchored acceptance inventory must include both specialized online launchers',()=>{
  const files=new Map(requiredKitFiles.map(name=>[name,digest(content(name))]));
  for(const path of ['start-online-fleet.cmd','start-online-remote.cmd','apitern-cli.cmd','apicc-cli.cmd']){
    const omitted = new Map(files);
    omitted.delete(path);
    assert.throws(()=>requireKit(omitted), error=>error.message.includes(path));
    omitted.set(path,digest(''));
    assert.throws(()=>requireKit(omitted), error=>error.message.includes(path));
  }
  assert.equal(requireKit(files),files);
  files.set('apicc-cli.cmd',digest('wrong target'));
  assert.throws(()=>requireKit(files),/入口不一致/);
});

test('unlabelled images require a matching independent receipt before docker load',async t=>{
  const {root,write,manifest,rows}=fixture(t),{approved}=imageFixture();
  const server=approved.images.server;
  server.source='build-record';
  const list=[...rows];
  for(const path of requiredKitFiles){
    const data=path==='approved-images.json'?JSON.stringify(approved):content(path);
    mkdirSync(dirname(join(root,path)),{recursive:true});
    write(path,data);list.push(digest(data)+'  '+path);
  }
  const run=async anchor=>{
    await verifyKit(root,{anchor});
    await identities.approvedImages(root,anchor);
  };
  const path='build-receipts/server.json';
  mkdirSync(dirname(join(root,path)));
  await assert.rejects(run(manifest(list)),/server\.json/);
  const receipt=role=>{
    const value=JSON.stringify({...server,role,revision:approved.revision});
    write(path,value);return manifest([...list,digest(value)+'  '+path]);
  };
  await assert.rejects(run(receipt('fixture')),/构建回执/);
  await run(receipt('server'));
});
