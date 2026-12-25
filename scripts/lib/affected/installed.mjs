import {lstatSync,mkdirSync,readFileSync,realpathSync,readdirSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve} from 'node:path';
import {hash} from './git.mjs';

const slash=s=>s.replaceAll('\\','/');
const pkg=/^(packages|apps)\/[\w-]+$/;
const shim=f=>f.includes('/.bin/');
function rebase(data,root,target) {
  return Buffer.from(data.toString('utf8').replaceAll(root,target).replaceAll(slash(root),slash(target)));
}
// Enumerate pnpm's *physical* dependency graph. Do not traverse junctions as directories,
// import mutable global stores, or copy stale workspace build output.
export function installed(root,packages) {
  const files={},links={},seen=new Set();
  function visit(path) {
    if(seen.has(path)) return;
    seen.add(path);
    const full=join(root,path);
    const st=lstatSync(full);
    if(st.isSymbolicLink()) {
      const to=slash(relative(root,realpathSync.native(full)));
      if(!to.startsWith('node_modules/.pnpm/')&&!pkg.test(to)) throw Error('外部安装链接 '+path);
      links[path]=to;
      if(pkg.test(to)) return;
      const at=to.lastIndexOf('/node_modules/');
      if(at<0) throw Error('未知依赖根');
      visit(to.slice(0,at)+'/node_modules');
    } else if(st.isDirectory()) {
      for(const name of readdirSync(full).sort()) {
        if(['.cache','.vite','.vite-temp'].includes(name) && path.endsWith('/node_modules')) continue;
        visit(path+'/'+name);
      }
    } else if(st.isFile()) {
      const data=readFileSync(full);
      files[path]=[st.mode&0o111,hash(shim(path)?rebase(data,root,'<root>'):data)];
    } else throw Error('非普通依赖文件');
  }
  for(const scope of [...packages].sort()) {
    if(!pkg.test(scope)) throw Error('不支持的作用域');
    visit(scope+'/node_modules');
  }
  return {files,links};
}
export function placeInstalled(root,tree,dependencies) {
  const made=new Set();
  const parent=f=>{
    const dir=dirname(f);
    if(!made.has(dir)) {mkdirSync(dir,{recursive:true});made.add(dir);}
  };
  for (const [path,[x,h]] of Object.entries(dependencies.files)) {
    const source=join(root,path), target=join(tree,path);
    let bytes=readFileSync(source);
    if(hash(shim(path)?rebase(bytes,root,'<root>'):bytes)!==h) throw Error('安装目录在执行前发生变化');
    if(shim(path)) bytes=rebase(bytes,root,tree);
    parent(target);
    writeFileSync(target,bytes,{flag:'wx',mode:x?0o555:0o444});
  }
  for (const [path,to] of Object.entries(dependencies.links)) {
    const target=join(tree,path);
    if(!resolve(tree,to).startsWith(resolve(tree))||!lstatSync(join(tree,to)).isDirectory()) throw Error('缺失的依赖目标');
    parent(target);
    symlinkSync(join(tree,to),target,'junction');
  }
}
