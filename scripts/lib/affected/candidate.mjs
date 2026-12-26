import {execFileSync} from 'node:child_process';
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {installed,placeInstalled} from './installed.mjs';
import {closedMaven,reviewed,javaInputs,javaStep,mountJava} from './adapters.mjs';
import {hash,withoutGit,indexModes} from './git.mjs';

export const digest = data => hash(JSON.stringify(data));
export const ancestor = (root, parent, head) => {
  if (!/^[0-9a-f]{40}$/.test(parent)) return false;
  try {
    execFileSync('git',['merge-base','--is-ancestor',parent,head],{cwd:root,windowsHide:true,stdio:'ignore'});
    return true;
  } catch { return false; }
};
export function regular(path) {
  const st=lstatSync(path);
  if (!st.isFile() || realpathSync.native(path)!==resolve(path)) throw Error('输入含链接或大小写别名');
  return [st.mode & 0o111,hash(readFileSync(path))];
}
export function inventory(root, prefix='', entries={}) {
  for (const entry of readdirSync(join(root,prefix),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    const name=prefix ? prefix+'/'+entry.name : entry.name;
    if (entry.isDirectory()) inventory(root,name,entries);
    else entries[name]=regular(join(root,name));
  }
  return entries;
}
export function manifest(current) {
  const {root,files}=current;
  const modes=current[indexModes]??new Map(execFileSync('git',['ls-files','-s','-z'],{cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:64*1024*1024})
    .split('\0').map(line=>[line.slice(line.indexOf('\t')+1),line.slice(0,6)]));
  const entries={}, restrictions=[];
  for (const file of files) {
    try {
      if (modes.get(file)==='120000') throw Error('Git 链接');
      const [x,h]=regular(join(root,file));
      entries[file]=[x,h,modes.get(file)??(x?'100755':'100644')];
    } catch {
      restrictions.push('输入无法冻结，须在原树验证 '+file);
    }
  }
  return {entries,restrictions};
}

// Materialize the registered Node adapter dependencies, not pnpm junctions.
export function nodeLibraries(root) {
  const libs=[];
  for (const pkg of ['packages/core/node_modules/typescript','packages/core/node_modules/yaml',
    'packages/core/node_modules/@xmldom/xmldom','apps/desktop/node_modules/yaml']) {
    if (!existsSync(join(root,pkg))) continue;
    const source=realpathSync.native(join(root,pkg));
    libs.push({pkg,source,entries:inventory(source)});
  }
  return libs;
}
export function candidate(current, checks) {
  const {entries,restrictions}=manifest(current);
  const nodeIndexes=checks.flatMap((s,i)=>s.tool==='node'&&s.args[0]==='--test' &&
    s.args.slice(1).every(f=>/^scripts\/tests\/(affected(?:-receipts|-delivery|-scheduling|-proofs|-metrics)?|requirements|ci-stage)\.test\.mjs$/.test(f))?[i]:[]);
  const nodeOnly=nodeIndexes.length>0 && nodeIndexes.length===checks.length;
  let libs=[],packages,java;
  const allowed=new Set(reviewed(current,checks.flatMap(s=>s.args[0]==='scripts/lib/affected/vitest.mjs'?
    s.args.slice(2):javaStep(s)?current.files.filter(closedMaven):[])));
  const closedVitest=f=>allowed.has(f)&&!closedMaven(f);
  const vitestIndexes=checks.flatMap((s,i)=>s.args[0]==='scripts/lib/affected/vitest.mjs'&&
    s.args.length>2&&s.args.slice(2).every(closedVitest)?[i]:[]);
  const javaIndexes=checks.flatMap((s,i)=>javaStep(s)&&[...allowed].some(closedMaven)?[i]:[]);
  const scoped=new Set();
  const packageOnly=checks.length>0 && checks.every(s=>{
    if(s.tool==='pnpm'&&s.args[0]==='-C'&&['build','typecheck','typecheck:vue','build:electron',
        'check:java-input-schema','check:java-sync-schema'].includes(s.args[2])) {
      scoped.add(s.args[1]);return true;
    }
    if(s.tool!=='node') return false;
    if(s.args[0]==='apps/collaboration-runtime/scripts/generate-java-boundary.mjs')return true;
    if(s.args[0]!=='scripts/lib/affected/vitest.mjs'||!s.args.slice(2).every(closedVitest))return false;
    scoped.add(s.args[1]);
    return true;
  });
  if (nodeIndexes.length) {
    try { libs=nodeLibraries(current.root); }
    catch { restrictions.push('不能确认安装依赖'); }
    if(!nodeOnly) restrictions.push('当前命令没有独立输入快照');
  } else if (packageOnly) {
    try { packages=installed(current.root,scoped); }
    catch(e) {restrictions.push('安装目录无法独立冻结，按原树验证');}
  } else if (checks.length) restrictions.push('当前命令没有独立输入快照');
  if(!packageOnly&&vitestIndexes.length) {
    const scopes=new Set(vitestIndexes.map(i=>checks[i].args[1]));
    if(scopes.has('packages/core'))scopes.add('packages/plugin-sdk');
    try { packages=installed(current.root,scopes); } catch { /* Unproven dependencies stay in the real tree. */ }
  }
  if(javaIndexes.length && process.env.APICC_AFFECTED_OFFLINE_MAVEN==='1'){
    try {java=javaInputs();} catch { /* No offline proof without a complete local cache. */ }
  }
  if (process.env.APICC_MCP_STDIO_EVIDENCE || process.env.APICC_WRITE_COLLAB_FIXTURES)
    restrictions.push('外部写入模式必须实跑');
  if (process.env.NODE_PATH || process.env.NODE_OPTIONS) restrictions.push('Node 进程有外部加载配置');
  const inputs=digest(Object.entries(entries).filter(([f])=>!f.startsWith('docs/archives/')));
  const adapters={node:digest(libs.map(({pkg,entries})=>[pkg,entries])),vitest:digest(packages??null),maven:java?.version};
  const dependency=digest(adapters);
  const host=digest([current.environment,process.versions.v8,process.platform,process.arch,regular(realpathSync.native(process.execPath)),
    ['PATH','TEMP','TMP','LANG','TZ','CI','APICC_TEST_PWSH'].map(k=>process.env[k])]);
  const runtime=digest([host,dependency]);
  const identity={inputs,runtime,host,dependency,repository:current.repository, worktree:hash(current.root),
    head:current.head,tree:current.tree,index:current.index,branch:current.branch,base:current.base,
    ref:current.ref,commit:current.commit, inventory:digest(entries)};
  const mandatory=restrictions.some(r=>r!=='当前命令没有独立输入快照');
  const isolatedIndexes=mandatory?[]:packageOnly?checks.map((_,i)=>i):
    [...nodeIndexes,...packages?vitestIndexes:[],...java?javaIndexes:[]].sort((a,b)=>a-b);
  return {entries,libs,packages,java,adapters,restrictions,identity,mandatory,isolatedIndexes};
}
export function deposit(source, target, entries) {
  for (const [file,[x,h]] of Object.entries(entries)) {
    const src=join(source,file),dest=join(target,file);
    const data=readFileSync(src);
    if (hash(data)!==h) throw Error('冻结时文件变化 '+file);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,data,{flag:'wx',mode:x?0o555:0o444});
    chmodSync(dest,x?0o555:0o444);
  }
}
export function scriptInput(step,file) {
  const independent=step.args[0]==='--test' && step.args.slice(1).every(f=>
    /^scripts\/tests\/(?:requirements|affected-[\w-]+)\.test\.mjs$/.test(f));
  return !independent || !file.startsWith('scripts/tests/') || !file.endsWith('.test.mjs') || step.args.includes(file);
}
export function isolate(current, frozen, script) {
  const cwd=mkdtempSync(join(tmpdir(),'apicc-verify-'));
  const close=()=>rmSync(cwd,{recursive:true,force:true,maxRetries:4});
  try {
    const entries=script?Object.fromEntries(Object.entries(frozen.entries).filter(([f])=>scriptInput(script,f))):frozen.entries;
    deposit(current.root,cwd,entries);
    if(!script&&frozen.packages) placeInstalled(current.root,cwd,frozen.packages);
    if(!script&&frozen.java)mountJava(frozen,cwd);
    if(script||!frozen.packages)for (const {pkg,source,entries} of frozen.libs) deposit(source,join(cwd,pkg),entries);
    // Provide the exact file list used by scripts that inspect their own checkout.
    const git=(...args)=>execFileSync('git',args,{cwd,env:withoutGit,windowsHide:true,stdio:'pipe'});
    git('init','-q');
    execFileSync('git',['-c','core.autocrlf=false','add','--all'],
      {cwd,env:withoutGit,windowsHide:true,stdio:'pipe'});
    return {cwd,close};
  } catch (e) { close(); throw e; }
}
