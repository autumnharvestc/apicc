import { strict as assert } from 'node:assert';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { inspect, verifyLayer, verifyImageLayers, checkPortable, stageDeployment } from '../release-inventory.mjs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkSourceSet, hashFiles, compareFiles, assertPackage, readImageIdentity,checkPaths,checkEntrypoints,checkExecutable,checkLayers } from '../release-inventory.mjs';
import { assembleCli } from '../package-cli.mjs';

test('validates both the compressed archive entry and its ordered image diff ID',async t=>{
  const base=mkdtempSync(join(tmpdir(),'apicc-layer-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  mkdirSync(join(base,'blobs/sha256'),{recursive:true});
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const plain=Buffer.from('layer payload'),compressed=gzipSync(plain);
  const blob='blobs/sha256/'+digest(compressed), id='sha256:'+digest(plain);
  const good=join(base,'valid.tar'),bad=join(base,'invalid.tar');
  const archive=(file,data)=>{
    writeFileSync(join(base,blob),data);
    execFileSync('tar',['-cf',file,'-C',base,blob],{windowsHide:true});
  };
  archive(good,compressed);
  archive(bad,gzipSync('substitute'));
  await verifyLayer(good,blob,id);
  await assert.rejects(verifyLayer(good,blob,'sha256:'+digest('another layer')),/Image layer mismatch/);
  await assert.rejects(verifyLayer(bad,blob,id),/Image blob mismatch/);
});

test('ZQ-11 inspects the effective notices in saved layers, including split files and whiteouts',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-notices-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const tar=args=>execFileSync('tar',args,{cwd:dir,windowsHide:true,maxBuffer:2*1024*1024});
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const license=readFileSync(new URL('../../LICENSE',import.meta.url));
  const notice=readFileSync(new URL('../../NOTICE',import.meta.url));
  mkdirSync(join(dir,'blobs/sha256'),{recursive:true});
  mkdirSync(join(dir,'app'));
  const layer=(files,compress=false)=>{
    for(const [path,bytes] of Object.entries(files))writeFileSync(join(dir,path),bytes);
    const data=tar(['-cf','-',...Object.keys(files)]);
    const bytes=compress?gzipSync(data):data;
    const entry='blobs/sha256/'+hash(bytes);
    writeFileSync(join(dir,entry),bytes);
    return {entry,id:'sha256:'+hash(data)};
  };
  const base=layer({'app/LICENSE':license},true);
  const other=layer({'app/unrelated':Buffer.alloc(512*1024)});
  const second=layer({'app/NOTICE':notice});
  const changed=layer({'app/NOTICE':'incorrect notice'});
  const hidden=layer({'app/.wh.LICENSE':''});
  const opaque=layer({'app/.wh..wh..opq':''});
  const both=layer({'app/LICENSE':license,'app/NOTICE':notice},true);
  const replacing=layer({'app/.wh..wh..opq':'','app/LICENSE':license,'app/NOTICE':notice});
  const check=(...layers)=>{
    const entries=layers.map(x=>x.entry);
    tar(['-cf','image.tar',...entries]);
    return verifyImageLayers(join(dir,'image.tar'),entries,layers.map(x=>x.id));
  };
  await check(base,second,other);
  await check(changed,both);
  await check(replacing);
  await assert.rejects(check(base,other),/Missing image notice NOTICE/);
  await assert.rejects(check(both,changed),/Incorrect image notice .*NOTICE/);
  await assert.rejects(check(both,hidden),/Removed image notice .*LICENSE/);
  await assert.rejects(check(both,opaque),/Removed image notice/);
  await assert.rejects(check({...other,id:base.id},both),/Image layer mismatch/);
});

test('inspects the real tar entries for every package up to the last declared entry point',t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-release-read-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const bundle=join(dir,'bundle'), pack=join(dir,'package');
  for(const path of ['npm','images','windows-x64'])mkdirSync(join(bundle,path),{recursive:true});
  stageDeployment(bundle);
  mkdirSync(join(pack,'dist/source-host'),{recursive:true});
  for(const file of ['LICENSE','NOTICE']) {
    const text=readFileSync(new URL('../../'+file,import.meta.url));
    for(const folder of [bundle,pack])writeFileSync(join(folder,file),text);
  }
  writeFileSync(join(bundle,'README.md'),'candidate');
  writeFileSync(join(pack,'index.js'),'export {};');
  mkdirSync(join(pack,'examples'));
  writeFileSync(join(pack,'examples','stdio-project.mjs'),'export {};');
  for(const file of ['owned-process.exe','owned-process.cs','owned-process.resource.json'])
    writeFileSync(join(pack,'dist/source-host',file),'fixture');
  const {packages}=checkSourceSet();
  for(const pkg of packages) {
    const {name,license,version}=pkg;
    const actual=structuredClone(pkg);
    for(const key in actual.dependencies)if(key.startsWith('@apitern/'))actual.dependencies[key]=version;
    checkEntrypoints(actual,{has(path) {
      if(name==='@apitern/plugin-sdk'&&path==='package/dist/httpImport.js')return true;
      const file=join(dir,path);
      mkdirSync(join(file,'..'),{recursive:true});
      writeFileSync(file,'export {};');return true;
    }});
    writeFileSync(join(pack,'package.json'),JSON.stringify(actual));
    const target=join(bundle,'npm',name.slice(1).replace('/','-')+'-'+version+'.tgz');
    execFileSync('tar',['-czf',target,'-C',dir,'package'],{windowsHide:true});
  }
  assert.throws(()=>inspect(bundle,'a'.repeat(40)),/plugin-sdk missing package\/dist\/httpImport\.js/);
});

test('a matching manifest alone cannot admit missing types, a missing layer, private input or a bogus executable', t=>{
  const pkg={name:'example',exports:{'.':{types:'./index.d.ts',default:'./index.js'}}};
  assert.throws(()=>checkEntrypoints(pkg,new Set(['package/index.js'])),/index.d.ts/);
  checkEntrypoints(pkg,new Set(['package/index.js','package/index.d.ts']));
  assert.throws(()=>checkLayers({Layers:['a','b']},{rootfs:{diff_ids:['one','two']}},new Set(['a'])),/Missing layer/);
  for(const file of ['.env.local','.env.production','private.pem','ca.pfx','id_rsa','.npmrc'])
    assert.throws(()=>checkPaths(['package/lib/'+file]),/private file/);
  for(const item of ['package/.git/config','windows-x64/cli/_online-sessions/test/connection.txt','package/workspace-template/project.yaml'])
    assert.throws(()=>checkPaths([item]),/private file/);
  checkPaths(['package/node_modules/vendor/fixtures/example.js']);
  const dir=mkdtempSync(join(tmpdir(),'apicc-pe-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const exe=join(dir,'ApiTern-Desktop.exe');
  writeFileSync(exe,'abc');assert.throws(()=>checkExecutable(exe),/Truncated/);
  const data=Buffer.alloc(128);data.write('MZ');data.writeUInt32LE(64,60);data.write('PE',64);
  data.writeUInt16LE(0xaa64,68);data.writeUInt16LE(0x20b,88);
  writeFileSync(exe,data);assert.throws(()=>checkExecutable(exe),/Windows x64/);
});

test('packed desktop refuses stale renderer trees, obsolete logos and unexpected host files',async()=>{
  const {checkDesktopEntries}=await import('../release-inventory.mjs');
  const expected=['dist-electron/main/main.js','dist-electron/shared/channels.js','dist-electron/preload.cjs',
    'dist-renderer/index.html','dist-renderer/assets/icon-Approved.png','dist-renderer/assets/index-abc.js'];
  checkDesktopEntries(expected, new Set(expected));
  const {default: afterPack}=await import('../../apps/desktop/scripts/check-packed.mjs');
  assert.throws(()=>afterPack({appOutDir:join(tmpdir(),'apitern-missing-archive'),electronPlatformName:'win32'}),/ENOENT/);
  for(const stale of ['dist-electron/old/dist-renderer/index.html','dist-electron/main/secret.json',
    'dist-electron/main/old/dist-renderer/assets/index-a.js','dist-renderer/assets/icon-legacy.png',
    'dist-renderer/old/index.html','dist-electron/main/obsolete.js','prior/dist-renderer/index.html',
    'dist-renderer/assets/select-arrow-legacy.svg','dist-renderer/assets/stale.js','dist-renderer/assets/abc.js','dist-renderer/assets/extra.css']){
    assert.throws(()=>checkDesktopEntries([...expected,stale],new Set(expected)),/unexpected|duplicate|stale/i,stale);
  }
  assert.throws(()=>checkDesktopEntries(expected.filter(f=>!f.endsWith('.png')),new Set(expected)),/icon/i);
});

test('RA-18/ZQ-11 release input versions, image declarations and shipped notices agree', () => {
  const source = checkSourceSet();
  assert.equal(source.version, '0.1.1-alpha');
  assert.deepEqual(source.packages.map(p => p.name).sort(), [
    '@apitern/cli', '@apitern/core', '@apitern/execution', '@apitern/platform-sdk', '@apitern/plugin-sdk'
  ]);
  for (const pkg of source.packages) {
    assert.throws(() => assertPackage({ ...pkg, version: '0.1.0' }, pkg));
    assert.throws(() => assertPackage({ ...pkg, name: '@apitern/wrong' }, pkg));
    assert.throws(() => assertPackage({ ...pkg, dependencies:{ '@apitern/core':'workspace:*' } },pkg));
  }
  const [cli,,,sdk]=source.packages;
  assert.throws(()=>assertPackage({...cli,bin:undefined},cli),/bin/);
  assert.throws(()=>assertPackage({...cli,dependencies:{}},cli),/dependencies/);
  assert.throws(()=>assertPackage({...sdk,exports:{}},sdk),/exports/);
  assert.throws(()=>assertPackage({...sdk,types:undefined},sdk),/types/);
});
test('rejects the wrong platform, source, or image tag even at the expected version', () => {
  const revision='a'.repeat(40), version='0.1.1-alpha', tag='apitern-server:'+version;
  const labels={'org.opencontainers.image.title':'apitern-server','org.opencontainers.image.version':version,'org.opencontainers.image.revision':revision,'org.opencontainers.image.licenses':'MIT'};
  const config={os:'linux',architecture:'amd64',config:{Labels:labels,User:'apicc',Entrypoint:['java','-jar','/app/app.jar']}};
  const identity=readImageIdentity(tag,revision,version,config,[tag]);
  assert.equal(identity.platform,'linux/amd64');
  for(const title of [undefined,'apicc-server','apitern-runner-agent']){
    const Labels={...labels,'org.opencontainers.image.title':title};
    assert.throws(()=>readImageIdentity(tag,revision,version,{...config,config:{...config.config,Labels}},[tag]));
  }
  assert.throws(()=>readImageIdentity(tag,'b'.repeat(40),version,config,[tag]));
  assert.throws(()=>readImageIdentity(tag,revision,version,config,['apitern-server:latest']));
  assert.throws(()=>readImageIdentity(tag,revision,version,{...config,architecture:'arm64'},[tag]));
});

test('Windows CLI keeps the production closure and refuses an incomplete deployment or existing output',
  {skip:process.platform!=='win32'||process.arch!=='x64'||process.versions.node!=='22.19.0'}, t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-cli-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const from=join(dir,'source'), to=join(dir,'out'), license=join(dir,'node-notice');
  const stage=(path,manifest)=>{
    mkdirSync(join(path,'dist'),{recursive:true});
    writeFileSync(join(path,'dist','bin.js'),'export {};');
    writeFileSync(join(path,'package.json'),JSON.stringify(manifest));
  };
  writeFileSync(license,'Node.js is licensed for use (synthetic fixture)');
  const version=checkSourceSet().version;
  stage(from,{name:'@apitern/cli',version,dependencies:{'@apitern/core':'workspace:*'}});
  assert.throws(()=>assembleCli(from,join(dir,'missing'),process.execPath,license),/Missing dependency/);
  stage(join(from,'node_modules/@apitern/core'),{name:'@apitern/core',version});
  writeFileSync(join(from,'manual-check.mjs'),'private test');
  assert.equal(assembleCli(from,to,process.execPath,license).instances,2);
  const desktop=join(dir,'desktop');
  mkdirSync(desktop);
  writeFileSync(join(desktop,'ApiTern-Desktop.exe'),'desktop');
  writeFileSync(join(to,'dist','bin.js'),'console.log(JSON.stringify(process.argv.slice(2)))');
  for(const paths of [[desktop,to],[to,desktop]])for(const name of ['apitern','apicc']){
    const output=execFileSync(join(process.env.SystemRoot,'System32','cmd.exe'),['/d','/c',name,'--output','json','doctor'],{
      cwd:dir,windowsHide:true,encoding:'utf8',env:{PATH:paths.join(';'),PATHEXT:'.EXE;.CMD',SystemRoot:process.env.SystemRoot},
    });
    assert.deepEqual(JSON.parse(output),['--output','json','doctor']);
  }
  const closure=JSON.parse(readFileSync(join(to,'dependencies.json')));
  const expected=['.','node_modules/@apitern/core'].map(folder=>JSON.parse(readFileSync(join(to,folder,'package.json'))));
  for(const pkg of expected)pkg.main='./dist/bin.js';
  for(const [i,folder] of ['.','node_modules/@apitern/core'].entries())writeFileSync(join(to,folder,'package.json'),JSON.stringify(expected[i]));
  checkPortable(to,closure,expected);
  assert.throws(()=>checkPortable(to,{...closure,packages:[closure.packages[0]]},expected),/missing dependency/);
  rmSync(join(to,'node_modules/@apitern/core/dist/bin.js'));
  assert.throws(()=>checkPortable(to,closure,expected),/ENOENT/);
  assert.equal(JSON.parse(readFileSync(join(to,'package.json'))).dependencies['@apitern/core'],version);
  assert(existsSync(join(to,'node_modules/@apitern/core/LICENSE')));
  assert(!existsSync(join(to,'manual-check.mjs')));
  assert.throws(()=>assembleCli(from,to,process.execPath,license),/new output/);
});
test('portable CLI uses the frozen workspace graph offline without root fallbacks or escaping links',
  {skip:process.platform!=='win32'||process.arch!=='x64'||process.versions.node!=='22.19.0'}, t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-frozen-cli-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const ws=join(dir,'clean checkout'), store=join(ws,'node_modules/.pnpm');
  const cli=join(ws,'packages/cli'), core=join(ws,'packages/core');
  const pkg=join(store,'dep@1.0.0/node_modules/dep'), nested=join(store,'leaf@2.0.0/node_modules/leaf');
  const license=join(dir,'license'), {version}=checkSourceSet();
  writeFileSync(license,'Node.js is licensed for use (synthetic fixture)');
  function stage(path,name,deps={},v=version){
    mkdirSync(join(path,'dist'),{recursive:true});
    writeFileSync(join(path,'dist/bin.js'),'export {};');
    writeFileSync(join(path,'package.json'),JSON.stringify({name,version:v,dependencies:deps,devDependencies:{unrelated:'1'}}));
  }
  function link(parent,name,path){
    const modules=join(parent,'node_modules');
    mkdirSync(join(modules,name.startsWith('@')?name.split('/')[0]:''),{recursive:true});
    symlinkSync(path,join(modules,name),'junction');
  }
  const pack=name=>assembleCli(ws,join(dir,name),process.execPath,license,{workspace:true});
  stage(cli,'@apitern/cli',{'@apitern/core':'workspace:*'});
  stage(core,'@apitern/core',{dep:'^1'});
  stage(pkg,'dep',{leaf:'^2'},'1.0.0');stage(nested,'leaf',{},'2.0.0');
  stage(join(ws,'node_modules/leaf'),'leaf',{},'9.0.0');
  stage(join(cli,'node_modules/unrelated'),'unrelated');
  link(cli,'@apitern/core',core);link(core,'dep',pkg);
  assert.throws(()=>pack('missing'),/Missing dependency leaf/);
  link(join(store,'dep@1.0.0'),'leaf',nested);
  assert.equal(pack('ok').instances,4);
  const out=join(dir,'ok'), closure=JSON.parse(readFileSync(join(out,'dependencies.json')));
  assert.deepEqual(closure.packages.map(p=>p.name),['@apitern/cli','@apitern/core','dep','leaf']);
  assert.equal(closure.packages.at(-1).version,'2.0.0');
  for(const pkg of closure.packages)assert(!lstatSync(join(out,pkg.path)).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(join(out,'package.json'))).dependencies['@apitern/core'],version);
  assert(!Object.hasOwn(JSON.parse(readFileSync(join(out,'package.json'))),'devDependencies'));
  assert(!existsSync(join(out,'node_modules/unrelated')));
  symlinkSync(join(cli,'dist'),join(dir,'redirect'),'junction');
  assert.throws(()=>pack('redirect/nested/delivery'),/new output/);
  assert(!existsSync(join(cli,'dist/nested')));
  const foreign=join(dir,'foreign');stage(foreign,'dep');
  const wrong=join(core,'node_modules/dep');
  rmSync(wrong);link(core,'dep',foreign);
  assert.throws(()=>pack('escape'),/outside frozen workspace/);
  rmSync(wrong);link(core,'dep',nested);
  assert.throws(()=>pack('wrong'),/outside frozen workspace|identity/);
  rmSync(wrong);link(core,'dep',pkg);
  writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'other',version:'1.0.0'}));
  assert.throws(()=>pack('manifest'),/identity/);
  const keyring=join(store,'@napi-rs+keyring@2.1.0/node_modules/@napi-rs/keyring');
  stage(core,'@apitern/core',{'@napi-rs/keyring':'2.1.0'});
  stage(keyring,'@napi-rs/keyring',{},'2.1.0');link(core,'@napi-rs/keyring',keyring);
  const binding='@napi-rs/keyring-win32-x64-msvc';
  writeFileSync(join(keyring,'package.json'),JSON.stringify({name:'@napi-rs/keyring',version:'2.1.0',
    optionalDependencies:{'@napi-rs/keyring-darwin-arm64':'2.1.0',[binding]:'2.1.0'}}));
  assert.throws(()=>pack('absent-native'),/Missing dependency @napi-rs\/keyring-win32-x64-msvc/);
  const bin=join(store,'keyring-native/node_modules',binding);
  stage(bin,binding,{},'2.0.0');link(join(store,'@napi-rs+keyring@2.1.0'),binding,bin);
  assert.throws(()=>pack('wrong-native'),/version mismatch/);
  writeFileSync(join(bin,'package.json'),JSON.stringify({name:binding,version:'2.1.0',main:'keyring.win32-x64-msvc.node'}));
  assert.throws(()=>pack('missing-binary'),/native binding/);
  writeFileSync(join(bin,'keyring.win32-x64-msvc.node'),'fixture');
  assert.equal(pack('native').instances,4);
  const assembly=readFileSync(new URL('../assemble-release.ps1',import.meta.url),'utf8');
  assert.match(assembly,/package-cli\.mjs','--workspace'/);
  assert.doesNotMatch(assembly,/'deploy'.*'--legacy'/);
});
test('delivery fingerprints include file names, empty files and bytes, excluding only the inventory itself',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'apicc-distribution-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(join(dir,'a'));
  const file=join(dir,'a','first');
  writeFileSync(file,'alpha');writeFileSync(join(dir,'LICENSE'),'');
  const sealed=await hashFiles(dir);
  assert.deepEqual(Object.keys(sealed),['LICENSE','a/first']);
  writeFileSync(join(dir,'RELEASE.json'),'{}');
  compareFiles(sealed,await hashFiles(dir));
  writeFileSync(file,'beta!');
  const changed=await hashFiles(dir);assert.throws(()=>compareFiles(sealed,changed),/a\/first/);
  writeFileSync(file,'alpha');writeFileSync(join(dir,'demo.mjs'),'');
  const extra=await hashFiles(dir);assert.throws(()=>compareFiles(sealed,extra),/demo.mjs/);
  rmSync(file);assert.throws(()=>compareFiles(sealed,{LICENSE:sealed.LICENSE}),/a\/first/);
});
