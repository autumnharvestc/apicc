// Source and file checks are intentionally separate from the full CI and release decision.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { createGunzip, createZstdDecompress } from 'node:zlib';
import { createReadStream, readFileSync, readdirSync, writeFileSync, lstatSync, openSync, readSync, closeSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDeliveryEntry, verifyDeliveryLayout } from './release-deployment.mjs';
import { archiveIdentities } from './acceptance/image-identity.mjs';
import { checkImageConfig } from './lib/affected/release-images.mjs';
import { parseNotices, verifyPackage } from '../apps/brand/notices.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = (...path) => readFileSync(join(...path),'utf8');
const normalize = text => text.replaceAll('\r\n','\n');
const manifests = ['packages/cli','packages/core','packages/execution','packages/cli/platform-sdk','packages/plugin-sdk',
  'apps/admin-web','apps/collaboration-runtime','apps/desktop','apps/runner-agent','apps/share-viewer'];
const images = {'apitern-server':'Dockerfile','apitern-runner-agent':'Dockerfile.agent','apitern-collaboration':'Dockerfile.collaboration'};
const notices = ['LICENSE','NOTICE'];
const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
const sorted = items => [...items].sort();
function checkText(name,text) {
  assert.equal(normalize(text),normalize(read(root,name)),name+' differs from repository');
}
export function checkSourceSet() {
  parseNotices(read(root,'NOTICE'));
  const modules=manifests.map(dir=>JSON.parse(read(root,dir,'package.json')));
  const version=modules[0].version;
  assert.match(version,/^\d+\.\d+\.\d+-alpha$/);
  assert.equal(new Set(modules.map(pkg=>pkg.name)).size,modules.length);
  for (const [index,pkg] of modules.entries()) {
    assert.equal(pkg.version,version,pkg.name);
    assert.equal(pkg.license,'MIT',pkg.name);
    if(pkg.private) continue;
    for (const file of notices) {
      assert(pkg.files.includes(file),pkg.name+' missing '+file);
      if (pkg.name!=='@apitern/platform-sdk') checkText(file,read(root,manifests[index],file));
    }
  }
  assert(read(root,'packages/core/src/version.ts').includes('version = "' + version + '"'));
  assert(read(root,'server/pom.xml').includes('<version>'+version+'</version>'));
  for(const file of notices) {
    checkText(file,read(root,'server/src/main/resources/META-INF/apicc',file));
    assert(read(root,'apps/desktop/electron-builder.yml').includes('to: apicc/'+file));
  }
  for(const name of Object.values(images)) {
    const runtime=read(root,name).split(/^FROM /m).at(-1);
    if(name!=='Dockerfile') {
      assert(!/^COPY (?:apps|packages)\/?\s/m.test(read(root,name)),name+' must select build inputs without tests');
      assert(!/^COPY --from=build \/app\/packages\/?\s/m.test(runtime),name+' must select runtime packages');
    }
    assert(runtime.includes('COPY LICENSE NOTICE /app/'),name);
    const role=Object.keys(images).find(key=>images[key]===name);
    assert(runtime.includes('org.opencontainers.image.title="'+role+'"'),name+' image title');
    assert(runtime.includes('org.opencontainers.image.version="'+version+'"'),name);
    assert(runtime.includes('org.opencontainers.image.revision="$'+'{APICC_REVISION}"'),name);
  }
  return {version,packages:modules.filter(pkg=>!pkg.private)};
}

export function assertPackage(actual,expected) {
  for(const key of ['name','version','license','type','main','types','exports','engines'])
    assert.deepEqual(actual[key],expected[key],expected.name+' '+key);
  const bins=p=>Object.fromEntries(Object.entries(p.bin??{}).map(([k,v])=>[k,v.replace(/^\.\//,'')]));
  assert.deepEqual(bins(actual),bins(expected),expected.name+' bin');
  for(const key of ['dependencies','optionalDependencies','peerDependencies']) {
    const wanted=Object.fromEntries(Object.entries(expected[key]??{}).map(([name,range])=>[
      name,range==='workspace:*'&&name.startsWith('@apitern/') ? expected.version : range
    ]));
    assert.deepEqual(actual[key]??{},wanted,expected.name+' '+key);
  }
  for(const [key,range] of Object.entries(actual.dependencies??{})){
    assert(!/^(?:file|link|workspace):/.test(range),key+' requires the source checkout');
    if (key.startsWith('@apitern/')) assert.equal(range,expected.version,key+' dependency version');
  }
}
export function readImageIdentity(tag,revision,version,config,repoTags) {
  assert.deepEqual(repoTags,[tag],tag+' archive tags');
  assert.match(revision,/^[0-9a-f]{40}$/);
  const platform=config.os+'/'+config.architecture;
  assert.equal(platform,'linux/amd64',tag);
  checkImageConfig(images[tag.split(':')[0]],{Os:config.os,Architecture:config.architecture,Config:config.config},version,revision);
  for(const [key,value] of Object.entries({title:tag.split(':')[0],revision,version,licenses:'MIT'})) {
    assert.equal(config.config.Labels['org.opencontainers.image.'+key],value,tag+' '+key);
  }
  return {platform,tag};
}

function files(dir,base='',out=[]) {
  for(const entry of readdirSync(join(dir,base),{withFileTypes:true})){
    const name=base+entry.name;
    if(entry.isDirectory()&&!entry.isSymbolicLink()) files(dir,name+'/',out);
    else {
      assert(entry.isFile()&&!entry.isSymbolicLink(),'Not a regular file '+name);
      if(name!=='RELEASE.json') out.push(name);
    }
  }
  return sorted(out);
}
export async function hashFiles(dir) {
  const result=Object.create(null);
  for(const path of files(dir)) {
    const hash=createHash('sha256');let bytes=0;
    for await(const chunk of createReadStream(join(dir,path))) {bytes+=chunk.length;hash.update(chunk);}
    result[path]={bytes,sha256:hash.digest('hex')};
  }
  return result;
}
export function compareFiles(previous,current) {
  for(const path of new Set([...Object.keys(previous),...Object.keys(current)])) {
    assert(Object.hasOwn(previous,path)&&Object.hasOwn(current,path),'Missing or unexpected file '+path);
    assert.deepEqual(current[path],previous[path],path+' digest or length differs');
  }
}

function tarFile(archive,name) {
  assert(/^[a-zA-Z0-9./_-]+$/.test(name)&&!name.startsWith('-')&&!name.startsWith('/')&&!name.includes('..'));
  return execFileSync('tar',['-xOf',archive,name],{windowsHide:true,maxBuffer:8*1024*1024});
}
// Read package.json without launching an unchecked app or evaluating its JS.
export function checkDesktopEntries(entries, referenced) {
  let icons=0;
  for(const path of entries) {
    assert(!/\/(?:dist-renderer|dist-electron)\//i.test(path),'Unexpected nested desktop output: '+path);
    if(path.startsWith('dist-electron/') && path!=='dist-electron/preload.cjs'){
      const host=/^dist-electron\/((?:main|shared)\/[\w./-]+)\.js$/.exec(path);
      assert(host && !path.includes('..') && lstatSync(join(root,'apps/desktop/src',host[1]+'.ts'),{throwIfNoEntry:false})?.isFile(),
        'Unexpected or stale desktop host file: '+path);
    }
    if(path.startsWith('dist-renderer/') && path!=='dist-renderer/index.html'){
      assert(referenced.has(path),'Unexpected unreferenced renderer asset: '+path);
      assert(/^dist-renderer\/assets\/[\w.-]+\.(?:js|css|svg|png)$/.test(path),'Unexpected renderer asset: '+path);
      if(path.endsWith('.png')) {
        assert(referenced.has(path),'Unexpected unreferenced renderer asset: '+path);
      assert(/^dist-renderer\/assets\/icon-[\w-]+\.png$/.test(path) && ++icons===1,'Unexpected or duplicate icon: '+path);
      }
      if(path.endsWith('.svg')) assert(/^dist-renderer\/assets\/select-arrow-[\w-]+\.svg$/.test(path),'Unexpected SVG: '+path);
    }
  }
  assert.equal(icons,1,'Missing application icon');
  assert(entries.includes('dist-electron/preload.cjs'),'Missing sandboxed preload');
}

export function desktopMetadata(file) {
  const fd=openSync(file,'r');
  function bytes(offset,count) {
    assert(Number.isSafeInteger(count)&&count>0&&count<=32*1024*1024);
    const data=Buffer.alloc(count);
    assert.equal(readSync(fd,data,0,count,offset),count,'truncated app.asar');
    return data;
  }
  try {
    const header=bytes(0,16);
    const start=8+header.readUInt32LE(4);
    const index=JSON.parse(bytes(16,header.readUInt32LE(12))).files;
    const packed=[], renderer=new Map();
    const inspectEntries=(children,prefix='')=>{
      for(const [name,child] of Object.entries(children)){
        const path=prefix+name;
        checkPaths([path]);
        if(child.files)inspectEntries(child.files,path+'/');
        else {
          packed.push(path);
          if(path.startsWith('dist-renderer/')){
            assert(!child.unpacked && /^\d+$/.test(child.offset),'Unexpected unpacked renderer file');
            renderer.set(path,child);
          }
          if(path.startsWith('dist-renderer/') && path.endsWith('.png')){
            assert(bytes(start+Number(child.offset),child.size)
              .equals(readFileSync(join(root,'apps/desktop/build/icon.png'))),'Unexpected renderer icon');
          }
        }
      }
    };
    inspectEntries(index);
    // Only follow assets reachable from this build's HTML and its JS/CSS.
    // Never accept a complete second renderer left by an old test fixture.
    const reached=new Set(['dist-renderer/index.html']);
    for(const path of reached){
      if(!/\.(html|js|css)$/.test(path)) continue;
      const item=renderer.get(path);
      assert(item,'Missing renderer file: '+path);
      const source=bytes(start+Number(item.offset),item.size).toString('utf8');
      for (const [file] of source.matchAll(/[\w.-]+\.(?:css|js|png|svg)\b/g)){
        const target='dist-renderer/assets/'+file;
        if(renderer.has(target)) reached.add(target);
      }
    }
    checkDesktopEntries(packed,reached);
    const entry=index['package.json'];
    assert(entry&&!entry.unpacked&&/^\d+$/.test(entry.offset));
    const pkg=JSON.parse(bytes(start+Number(entry.offset),entry.size));
    assert.equal(pkg.main,'dist-electron/main/main.js');
    assert.equal(pkg.productName,'ApiTern');
    assert(index['dist-electron']?.files.main?.files['main.js']?.size>0);
    assert(index['dist-renderer']?.files['index.html']?.size>0);
    return pkg;
  } finally {closeSync(fd);}
}
const safeName = name => name.slice(1).replace('/','-');
function required(dir,path) {
  const stat=lstatSync(join(dir,path)); assert(stat.isFile()&&stat.size>0,'Empty or missing '+path);
}
export function checkPaths(paths) {
  for(const path of paths) {
    assert(path&&!/[\\\x00-\x1f]/.test(path)&&!path.startsWith('/')&&!path.split('/').includes('..'),'Invalid archive path');
    assert(!/(^|\/)(?:_runs|_online-sessions|workspace-template|server-data|manual-check\.mjs|online-kit\.mjs|\.env(?:\.[^/]*)?|\.npmrc|\.git|id_rsa|id_ed25519|[^/]+\.(?:key|pfx|p12|jks|keystore|pem))(?:\/|$)/i.test(path),
      'Unexpected private file or rehearsal resource '+path);
  }
}
function archiveFiles(archive) {
  const names=execFileSync('tar',['-tf',archive],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024})
    .split(/\r?\n/).filter(path=>path&&!path.endsWith('/'));
  checkPaths(names);
  assert.equal(new Set(names).size,names.length,'Duplicate tar entry');
  return new Set(names);
}
export function checkEntrypoints(pkg,names) {
  const metadata=[pkg.main,pkg.bin,pkg.types,pkg.exports].filter(Boolean);
  assert(metadata.length>0,pkg.name+' lacks entry points');
  const visit=value=>{
    if(typeof value==='string'){
      const file='package/'+value.replace(/^\.\//,'');
      assert(names.has(file),pkg.name+' missing '+file);
    } else if(value) Object.values(value).forEach(visit);
  };
  metadata.forEach(visit);
}
export function checkPortable(dir,closure,packages) {
  const catalog=parseNotices(read(root,'NOTICE'));
  assert.equal(closure.platform,'win32-x64');assert.equal(closure.version,packages[0].version);
  assert.equal(closure.node,'22.19.0');
  const all=new Map();
  for(const item of closure.packages) {
    assert(item.path==='.'||/^(?:node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*)(?:\/node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*)*$/.test(item.path),'Invalid package path');
    assert(!all.has(item.path),'Duplicate package location');
    const folder=join(dir,item.path);
    const pkg=JSON.parse(read(folder,'package.json'));
    assert.equal(pkg.name,item.name,item.path);assert.equal(pkg.version,item.version,item.path);
    if(pkg.name.startsWith('@apitern/')) {
      const expected=packages.find(p=>p.name===pkg.name);
      assert(expected,'Unexpected package '+pkg.name);
      assertPackage(pkg,expected);
      for(const name of notices)checkText(name,read(folder,name));
      checkEntrypoints(pkg,{has:path=>{required(folder,path.slice('package/'.length));return true;}});
    } else {
      assert.equal(item.license,pkg.license,'Dependency license mismatch: '+item.path);
      verifyPackage(catalog,'CLI',pkg,file=>{
        const entry=lstatSync(join(folder,file),{throwIfNoEntry:false});
        return entry?.isFile() && entry.size>0 ? read(folder,file) : undefined;
      });
    }
    all.set(item.path,pkg);
  }
  assert.equal(all.get('.')?.name,'@apitern/cli');
  for(const [location,pkg] of all) {
    for(const name of Object.keys(pkg.dependencies??{})) {
      if(Object.hasOwn(pkg.optionalDependencies??{},name))continue;
      let path=location==='.'?'':location;
      while(!all.has((path?path+'/':'')+'node_modules/'+name)){
        assert(path,pkg.name+' missing dependency '+name);
        path=path.slice(0,Math.max(0,path.lastIndexOf('/node_modules/')));
      }
    }
  }
}
export function checkLayers(manifest,config,names) {
  assert(Array.isArray(manifest.Layers)&&manifest.Layers.length>0,'Empty layer list');
  assert.equal(manifest.Layers.length,config.rootfs?.diff_ids?.length,'Image layer count');
  for(const layer of manifest.Layers) assert(names.has(layer),'Missing layer '+layer);
}
// docker save includes raw, gzip or zstd blobs. A filename by itself does not
// prove that the bytes decode to the layer named at this position in rootfs.
export async function verifyLayer(archive,entry,diffId,inspect) {
  const blob=entry.match(/^blobs\/sha256\/([0-9a-f]{64})$/);
  assert(blob || /^[a-z0-9_-]+\/layer\.tar$/i.test(entry),'Invalid layer name');
  assert.match(diffId,/^sha256:[0-9a-f]{64}$/);
  const tar=spawn('tar',['-xOf',archive,entry],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  const closed=once(tar,'close');
  const compressed=createHash('sha256'), unpacked=createHash('sha256');
  const iterator=tar.stdout[Symbol.asyncIterator]();
  async function* source(head) {
    for(let chunk=head;chunk!==undefined;chunk=(await iterator.next()).value) {
      compressed.update(chunk);
      yield chunk;
    }
  }
  try {
    let head=Buffer.alloc(0);
    while(head.length<4) {
      const next=await iterator.next();
      assert(!next.done,'Empty or truncated layer');
      head=Buffer.concat([head,next.value]);
    }
    const stream=Readable.from(source(head),{objectMode:false});
    const decoded=head.readUInt16LE(0)===0x8b1f ? stream.pipe(createGunzip()) :
      head.readUInt32LE(0)===0xfd2fb528 ? stream.pipe(createZstdDecompress()) : stream;
    if(decoded!==stream)stream.on('error',error=>decoded.destroy(error));
    async function* measured(){
      for await(const chunk of decoded){unpacked.update(chunk);yield chunk;}
    }
    let result;
    if(inspect)result=await inspect(measured());
    else for await(const chunk of decoded)unpacked.update(chunk);
    assert.equal((await closed)[0],0,'Cannot read image layer');
    if(blob)assert.equal(compressed.digest('hex'),blob[1],'Image blob mismatch');
    assert.equal('sha256:'+unpacked.digest('hex'),diffId,'Image layer mismatch');
    return result;
  } finally {
    if(tar.exitCode===null)tar.kill();
    await closed;
  }
}

// Ask the system tar to decode the layer format and extended names. No layer
// is unpacked to disk. Finish hashing even if tar stops at the end marker.
async function layerTar(source,args,consume) {
  const child=spawn('tar',args,{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const closed=once(child,'close');
  let writeError;
  child.stdin.on('error',error=>{writeError=error;});
  async function send(){
    for await(const bytes of source){
      if(!child.stdin.destroyed)await new Promise(done=>child.stdin.write(bytes,done));
    }
    child.stdin.end();
  }
  try {
    const [[code],,output]=await Promise.all([closed,send(),consume(child.stdout)]);
    assert.equal(code,0,'Cannot read image filesystem layer');
    if(writeError && writeError.code!=='EPIPE')throw writeError;
    return output;
  } finally {
    if(child.exitCode===null)child.kill();
    await closed;
  }
}

async function noticeIndex(source) {
  return layerTar(source,['-tf','-'],async output=>{
    const found=new Map(),hidden=new Set();
    for await(const line of createInterface({input:output,crlfDelay:Infinity})){
      const path=line.replace(/^(?:\.\/)+/,'');
      if(['.wh.app','.wh..wh..opq','app/.wh..wh..opq'].includes(path)){
        for(const name of notices)hidden.add(name);
      }
      assert(path!=='app','Non-directory /app in image layer');
      for(const name of notices){
        if(path==='app/.wh.'+name)hidden.add(name);
        assert(!path.startsWith('app/'+name+'/'),'Non-file /app/'+name);
        if(path!=='app/'+name)continue;
        assert(!found.has(name),'Duplicate image entry /app/'+name);
        found.set(name,line);
      }
    }
    return {found,hidden};
  });
}
async function verifyNotice(source,path,name) {
  const expected=normalize(read(root,name));
  await layerTar(source,['-xOf','-',path],async output=>{
    // The candidate may use either LF or CRLF. Bound only the file being checked.
    const chunks=[];
    let length=0;
    for await(const chunk of output){
      length+=chunk.length;
      assert(length<=2*Buffer.byteLength(expected),'Oversize notice /app/'+name);
      chunks.push(chunk);
    }
    assert(normalize(Buffer.concat(chunks).toString('utf8'))===expected,'Incorrect image notice /app/'+name);
  });
}
export async function verifyImageLayers(archive,layers,diffIds) {
  assert.equal(layers.length,diffIds.length,'Image layer count');
  const missing=new Set(notices);
  // Walk from the visible filesystem towards the base. A whiteout only
  // suppresses an older file, never a replacement supplied by the same layer.
  for(let i=layers.length-1;i>=0;i--){
    const verify=inspect=>verifyLayer(archive,layers[i],diffIds[i],inspect);
    const index=await verify(missing.size?noticeIndex:undefined);
    for(const name of missing){
      const path=index.found.get(name);
      if(path){
        await verify(source=>verifyNotice(source,path,name));
        missing.delete(name);
      }else assert(!index.hidden.has(name),'Removed image notice /app/'+name);
    }
  }
  assert(!missing.size,'Missing image notice '+[...missing].join(', '));
}

export function checkExecutable(path) {
  const fd=openSync(path,'r');
  try {
    const head=Buffer.alloc(64);
    assert.equal(readSync(fd,head,0,64,0),64,'Truncated executable');
    assert.equal(head.readUInt16LE(0),0x5a4d,'Invalid executable');
    assert.equal(readSync(fd,head,0,26,head.readUInt32LE(60)),26,'Truncated PE header');
    assert.equal(head.readUInt32LE(0),0x4550,'Invalid PE signature');
    assert.equal(head.readUInt16LE(4),0x8664,'Not Windows x64');
    assert.equal(head.readUInt16LE(24),0x20b,'Not PE32+');
  } finally {closeSync(fd);}
}
// Never recursively package an operator's deploy directory.
function deploymentTemplates(version){
  const paths=['check-compose.mjs','docker-compose.yml','docker-compose.collaboration.yml','docker-compose.materials.yml',
    'runner-agent/compose.yml','runner-agent/bootstrap.yml','runner-agent/agent.env.example','runner-agent/README.md',
    'k8s/configmap.yaml','k8s/deployment.yaml','k8s/ingress.yaml','k8s/network-policy.yaml','k8s/pvc.yaml','k8s/service.yaml','k8s/README.md'];
  const content=new Map(paths.map(name=>[name,normalize(read(root,'deploy',name))]));
  content.set('images.mjs',normalize(read(root,'scripts/release-deployment.mjs')));
  content.set('server.env.example',normalize(read(root,'deploy/.env.example')).replace(/^#.*/, '# Copy to a private file outside the release directory.'));
  const update=(name,from,to)=>{
    const text=content.get(name);
    assert.equal(text.split(from).length,2,'Unexpected deployment template: '+name);
    content.set(name,text.replace(from,()=>to));
  };
  for(const [image,file] of Object.entries(images)){
    const tag=image+':'+version;
    if(image!=='apitern-runner-agent')update('docker-compose.yml',
      '    build:\n      context: ..\n      dockerfile: '+file+'\n    image: '+image+':local',
      '    image: '+tag+'\n    pull_policy: never');
    if(image!=='apitern-collaboration'){
      update('runner-agent/compose.yml',image+':local}}',tag+'}}\n    pull_policy: never');
      update('runner-agent/agent.env.example',image+':local',tag);
    }
  }
  const compose=content.get('docker-compose.yml');
  assert(compose.includes('services:\n'));
  content.set('docker-compose.yml','# Offline release. See ../README.md.\n'+compose.slice(compose.indexOf('services:\n')));
  update('k8s/deployment.yaml','image: apitern-server:local\n          imagePullPolicy: IfNotPresent',
    'image: apitern-server:'+version+'\n          imagePullPolicy: Never');
  for(const name of ['runner-agent/README.md','k8s/README.md']){
    content.set(name,content.get(name)
      .replace(/## 源码构建\n[\s\S]*?(?=\n## )/,'')
      .replace(/\(\.\.\/\.\.\/docs\/(?:runner-agent|deploy)\.md[^)]*\)/g,'(../../README.md#交付镜像)'));
  }
  return content;
}
export function stageDeployment(dir){
  assert(lstatSync(resolve(dir)).isDirectory(),'Invalid release root');
  const files=deploymentTemplates(checkSourceSet().version);
  const dest=join(dir,'deploy');
  mkdirSync(dest);
  for(const folder of ['runner-agent','k8s'])mkdirSync(join(dest,folder));
  for(const [name,text] of files)writeFileSync(join(dest,name),text,{flag:'wx'});
}
export function verifyDeployment(dir,version){
  const expected=deploymentTemplates(version);
  const target=join(dir,'deploy');
  verifyDeliveryLayout(resolve(dir),[...expected.keys()].map(name=>'deploy/'+name));
  for(const [name,text] of expected)assert(read(target,name)===text,'Deployment template differs: '+name);
  return true;
}
export function inspect(dir,revision) {
  const {version,packages}=checkSourceSet();
  const folders=['windows-x64','npm','images','deploy'];
  const allowed=[...folders,...notices,'README.md'];
  assert.deepEqual(sorted(readdirSync(dir).filter(file=>file!=='RELEASE.json')),sorted(allowed));
  for(const file of folders) assert(lstatSync(join(dir,file)).isDirectory());
  required(dir,'README.md');
  verifyDeployment(dir,version);
  for(const file of notices) checkText(file,read(dir,file));
  const archives=packages.map(pkg=>safeName(pkg.name)+'-'+pkg.version+'.tgz');
  assert.deepEqual(sorted(readdirSync(join(dir,'npm'))),sorted(archives));
  for(const [i,pkg] of packages.entries()){
    const file=join(dir,'npm',archives[i]);
    const actual=JSON.parse(tarFile(file,'package/package.json'));
    assertPackage(actual,pkg);
    const names=archiveFiles(file);
    checkEntrypoints(actual,names);
    if(pkg.name==='@apitern/cli')assert(names.has('package/examples/stdio-project.mjs'),'Missing stdio example');
    if(pkg.name==='@apitern/execution') {
      for(const part of ['owned-process.exe','owned-process.cs','owned-process.resource.json'])
        assert(names.has('package/dist/source-host/'+part),'Missing Windows helper '+part);
    }
    for(const notice of notices) checkText(notice,tarFile(file,'package/'+notice).toString());
  }
  const desktop=join(dir,'windows-x64/desktop'),cli=join(dir,'windows-x64/cli');
  assert.deepEqual(sorted(readdirSync(join(dir,'windows-x64'))),['cli','desktop','member-links.ps1']);
  assert.equal(normalize(read(dir,'windows-x64/member-links.ps1')),normalize(read(root,'scripts/member-links.ps1')),'Changed member link registration script');
  required(desktop,'ApiTern-Desktop.exe');required(desktop,'LICENSE.electron.txt');required(desktop,'LICENSES.chromium.html');
  required(cli,'node.exe');required(cli,'dist/bin.js');required(cli,'LICENSE.node.txt');
  required(cli,'apitern.cmd');required(cli,'apicc.cmd');required(cli,'dependencies.json');
  assert.equal(read(cli,'apitern.cmd'),read(cli,'apicc.cmd'),'CLI alias mismatch');
  checkExecutable(join(desktop,'ApiTern-Desktop.exe'));checkExecutable(join(cli,'node.exe'));
  const closure=JSON.parse(read(cli,'dependencies.json'));
  checkPortable(cli,closure,packages);
  const app=desktopMetadata(join(desktop,'resources/app.asar'));
  assert.equal(app.name,'@apitern/desktop');assert.equal(app.version,version);
  for(const name of notices){
    checkText(name,read(desktop,'resources/apicc',name));
    checkText(name,read(cli,name));
  }
  const imageNames=Object.keys(images);
  assert.deepEqual(sorted(readdirSync(join(dir,'images'))),sorted(imageNames.map(name=>name+'.tar')));
  const docker=imageNames.map(name=>{
    const archive=join(dir,'images',name+'.tar');
    const manifest=JSON.parse(tarFile(archive,'manifest.json'));
    assert.equal(manifest.length,1);
    const [{Config,RepoTags}]=manifest;
    const bytes=tarFile(archive,Config);
    const digest=createHash('sha256').update(bytes).digest('hex');
    const members=archiveFiles(archive);
    checkLayers(manifest[0],JSON.parse(bytes),members);
    assert([digest+'.json','blobs/sha256/'+digest].includes(Config),'Image configuration digest mismatch');
    const tag=name+':'+version;
    const identity=readImageIdentity(tag,revision,version,JSON.parse(bytes),RepoTags);
    const chain=archiveIdentities([{tag,platform:'linux/amd64',source:'label'}],
      path=>tarFile(archive,path),revision,members).get(tag);
    return {...identity,...chain,id:chain.descriptorId??chain.configId};
  });
  return {format:1,product:'apitern',version,revision,windows:'win32/x64',npm:archives,docker};
}
export async function inventory(dir,mode) {
  const rootDir=resolve(dir);
  assert(lstatSync(rootDir).isDirectory());
  const destination=join(rootDir,'RELEASE.json');
  const sealing=mode==='--seal';
  assert(sealing||mode==='--verify');
  if(sealing) {
    assert.equal(git('status','--porcelain'),'','Seal from a clean checkout');
  } else assert(lstatSync(destination).isFile());
  const expected=sealing?null:JSON.parse(readFileSync(destination,'utf8'));
  const revision=git('rev-parse','HEAD');
  const entries=await hashFiles(rootDir);
  checkPaths(Object.keys(entries));
  const unexpected=Object.keys(entries).filter(p=>/(^|\/)(?:_runs|_online-sessions|fixtures|workspace-template|server-data|manual-check\.mjs|online-kit\.mjs|\.env|\.npmrc|.*\.(?:p12|key))$/i.test(p));
  assert.deepEqual(unexpected,[],'Acceptance resources or private files in distribution');
  const receipt={...inspect(rootDir,revision),files:entries};
  for(const image of Object.keys(images)) {
    const archive=join(rootDir,'images',image+'.tar');
    const [{Config,Layers}]=JSON.parse(tarFile(archive,'manifest.json'));
    const ids=JSON.parse(tarFile(archive,Config)).rootfs.diff_ids;
    await verifyImageLayers(archive,Layers,ids);
  }
  if(sealing)writeFileSync(destination,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  else { compareFiles(expected.files,entries);assert.deepEqual({...expected,files:null},{...receipt,files:null}); }
  return {revision,version:receipt.version,files:Object.keys(entries).length,
    inventorySha256:createHash('sha256').update(readFileSync(destination)).digest('hex')};
}

if(import.meta.main){
  checkDeliveryEntry();
  const [, , mode,dir]=process.argv;
  if(mode==='--source')console.log('Release sources agree:',checkSourceSet().version);
  else if(mode==='--stage-deploy'&&dir)stageDeployment(resolve(dir));
  else {
    if(!dir||!['--seal','--verify'].includes(mode))throw Error('Usage: --source | --stage-deploy <dir> | --seal <dir> | --verify <dir>');
    console.log(await inventory(dir,mode));
  }
}
