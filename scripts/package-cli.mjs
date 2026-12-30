import { strict as assert } from 'node:assert';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { realpathSync, mkdirSync, readdirSync, readFileSync, writeFileSync, lstatSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { checkSourceSet, checkPaths } from './release-inventory.mjs';

// Materialise a production dependency graph without retaining junctions to the
// checkout or shipping dev dependencies. Test the resulting CLI outside the checkout.
const inside = (base,path) => {
  const part=relative(base,path);
  return !isAbsolute(part)&&part.split(/[\\/]/)[0]!=='..';
};
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const root=fileURLToPath(new URL('../',import.meta.url));
function physicalOutput(target) {
  const path=resolve(target);
  let parent=path;
  while(!existsSync(parent)) {
    assert(dirname(parent)!==parent,'Invalid output drive');
    parent=dirname(parent);
  }
  return join(realpathSync(parent),relative(parent,path));
}
// pnpm links workspace packages directly and places each registry package
// beside its dependencies in a virtual-store entry. No root/dev fallbacks.
function workspaceResolver(base) {
  const store=join(base,'node_modules','.pnpm');
  const packages=new Map(['cli','core','execution','plugin-sdk'].map(name=>['@apitern/'+name,join(base,'packages',name)]));
  function validate(path,name){
    const dir=realpathSync(path);
    const [entry,modules,...parts]=relative(store,dir).split(/[\\/]/);
    const permitted=packages.has(name) ? dir===packages.get(name) :
      !name.startsWith('@apitern/') && inside(store,dir) && entry && modules==='node_modules' && parts.join('/')===name;
    assert(permitted,'Dependency outside frozen workspace: '+name);
    const manifest=join(dir,'package.json');
    assert(lstatSync(manifest).isFile()&&JSON.parse(readFileSync(manifest,'utf8')).name===name,
      'Invalid package identity: '+name);
    return dir;
  }
  return {
    input:validate(packages.get('@apitern/cli'),'@apitern/cli'),
    locate(from,name){
      const parent=inside(store,from)?join(store,relative(store,from).split(/[\\/]/)[0]):from;
      const link=join(parent,'node_modules',name);
      if(existsSync(link))return validate(link,name);
    }
  };
}
export function assembleCli(deployed, target, runtime, license, {workspace=false}={}) {
  const base=realpathSync(deployed), output=physicalOutput(target);
  const sources=workspace ? [join(base,'packages'),join(base,'node_modules')] : [base];
  assert(!existsSync(output)&&!sources.some(src=>inside(src,output)),'Use a new output directory outside the dependency tree');
  assert.equal(process.platform,'win32');assert.equal(process.arch,'x64');assert.equal(process.versions.node,'22.19.0');
  assert.equal(digest(runtime),digest(process.execPath),'Build with the same Node distribution as the runtime');
  assert(readFileSync(license,'utf8').includes('Node.js is licensed for use'));
  const {version}=checkSourceSet(), records=[];
  const graph=workspace?workspaceResolver(base):undefined;
  const input=graph?.input??base;
  const read=path=>JSON.parse(readFileSync(join(path,'package.json'),'utf8'));
  assert.equal(read(input).name,'@apitern/cli');
  mkdirSync(output,{recursive:true});
  function locate(from,name) {
    if(graph)return graph.locate(from,name);
    for(let dir=from;inside(input,dir);dir=dirname(dir)){
      const p=join(dir,'node_modules',name);
      if(existsSync(join(p,'package.json'))){
        const resolved=realpathSync(p);
        assert(inside(input,resolved),'Dependency outside production deployment: '+name);
        return resolved;
      }
      if(dir===input) break;
    }
  }
  function copyTree(from,to) {
    checkPaths([relative(output,to).replaceAll('\\','/')]);
    const info=lstatSync(from);
    assert(!info.isSymbolicLink(),'Unexpected link: '+from);
    if(info.isFile())return copyFileSync(from,to);
    assert(info.isDirectory());
    mkdirSync(to,{recursive:true});
    for(const name of readdirSync(from)) {
      if(name==='node_modules'||name==='.git') continue;
      copyTree(join(from,name),join(to,name));
    }
  }
  function visit(from,to,inherited) {
    const pkg=read(from), own=pkg.name.startsWith('@apitern/'), dependencies={...pkg.dependencies,...pkg.optionalDependencies};
    const available=new Map(inherited), children=[];
    for(const name of Object.keys(dependencies)){
      assert(/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name),'Unexpected dependency '+name);
      const dir=locate(from,name);
      // npm marks every platform binding optional, including our target.
      const native=pkg.name==='@napi-rs/keyring' && name==='@napi-rs/keyring-win32-x64-msvc';
      if(!dir&&!native&&Object.hasOwn(pkg.optionalDependencies??{},name))continue;
      assert(dir,'Missing dependency '+name);
      const expected=dependencies[name];
      if(/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(expected))
        assert.equal(read(dir).version,expected,'Dependency version mismatch: '+name);
      if(native){
        const file='keyring.win32-x64-msvc.node';
        const info=lstatSync(join(dir,file),{throwIfNoEntry:false});
        assert(read(dir).main===file&&info?.isFile()&&info.size>0,'Missing Windows native binding');
      }
      if(available.get(name)===dir)continue;
      available.set(name,dir);
      children.push([dir,join(to,'node_modules',name)]);
    }
    if(own) {
      assert.equal(pkg.version,version,pkg.name);
      mkdirSync(to,{recursive:true});
      copyTree(join(from,'dist'),join(to,'dist'));
      for(const label of ['LICENSE','NOTICE'])copyFileSync(join(root,label),join(to,label));
      delete pkg.devDependencies;
      for(const name of Object.keys(pkg.dependencies??{})) if(name.startsWith('@apitern/'))pkg.dependencies[name]=version;
      writeFileSync(join(to,'package.json'),JSON.stringify(pkg,null,2)+'\n');
    } else copyTree(from,to);
    records.push({name:pkg.name,version:pkg.version,license:pkg.license,path:relative(output,to).replaceAll('\\','/')||'.'});
    for(const [dir,path] of children)visit(dir,path,available);
  }
  visit(input,output,new Map());
  copyFileSync(runtime,join(output,'node.exe'));
  copyFileSync(license,join(output,'LICENSE.node.txt'));
  const launcher='@echo off\r\n"%~dp0node.exe" "%~dp0dist\\bin.js" %*\r\nexit /b %errorlevel%\r\n';
  for(const name of ['apitern.cmd','apicc.cmd'])writeFileSync(join(output,name),launcher);
  writeFileSync(join(output,'dependencies.json'),JSON.stringify({version,node:process.versions.node,platform:'win32-x64',packages:records},null,2)+'\n');
  return {version,instances:records.length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [from,to,nodeLicense]=process.argv.slice(2);
  if(!from||!to||!nodeLicense)throw Error('Usage: node scripts/package-cli.mjs <--workspace|production-deployment> <new-dir> <node-license>');
  const workspace=from==='--workspace';
  console.log(assembleCli(workspace?root:from,to,process.execPath,nodeLicense,{workspace}));
}
