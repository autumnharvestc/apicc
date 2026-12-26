import { affectedWorkers,workerPolicy } from './workers.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const hash = value => createHash('sha256').update(value).digest('hex');
export const indexModes = Symbol('indexModes');
// A clean bit from before the content/index comparison is insufficient.
export const needsBinding=r=>!r?.clean||!Array.isArray(r.hidden)||r.hidden.length!==0;
export const withoutGit = Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, stdio:['ignore','pipe','pipe'], windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
// File copies can preserve the timestamp *and* size on Windows. Neither a
// cached diff nor a clean status then proves the bytes at an indexed path.
// Ask Git once for the actual blobs (including per-path clean/EOL rules).
function missedByDiff(root,index,unstaged) {
  const names=[],hidden=[];
  for(const [file,oid] of index) {
    if(unstaged.has(file))continue;
    const stat=lstatSync(join(root,file),{throwIfNoEntry:false});
    if(!stat?.isFile()){hidden.push(file);continue;}
    names.push(file);
  }
  if(!names.length)return hidden.sort();
  function mismatches(paths,flags) {
    if(!paths.length)return [];
    const input=paths.map(file=>'"'+file.replace(/[\x00-\x1f"\\]/g,c=>
      '\\'+c.charCodeAt(0).toString(8).padStart(3,'0'))+'"\n').join('');
    const blobs=execFileSync('git',['hash-object','--stdin-paths',...flags],{cwd:root,input,
      windowsHide:true,encoding:'utf8',maxBuffer:64*1024*1024,stdio:['pipe','pipe','pipe']}).trim().split(/\r?\n/);
    if(blobs.length!==paths.length||blobs.some(oid=>!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)))
      throw Error('无法核实工作树文件与 Git 索引');
    return paths.filter((name,i)=>index.get(name)!==blobs[i]);
  }
  // A clone with autocrlf=true can inherit committed CRLF. In this case
  // hash-object normalizes a file which Git checkout left byte-identical.
  hidden.push(...mismatches(mismatches(names,[]),['--no-filters']));
  return hidden.sort();
}
export function snapshot(root, ref, tools = {}) {
  const read = (...args) => git(root, ...args).trim();
  const list = (...args) => git(root, ...args).split('\0').filter(Boolean);
  const info=read('rev-parse','--git-common-dir','HEAD','HEAD^{tree}','--abbrev-ref','HEAD','--is-shallow-repository').split(/\r?\n/);
  const [head,tree,branch,shallow]=info.splice(-4);
  const repository=hash(resolve(root,info.join('\n')));
  if (!ref) {
    // A branch tracking itself is not a review base.
    ref = 'origin/main';
    if (shallow === 'true') throw Error('浅克隆请指定可达的 -Base');
    if (branch === 'main' && head === read('rev-parse', '--verify', ref)) ref = 'HEAD';
  }
  if (ref.startsWith('-')) throw Error('无效基线');
  const commit = read('rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
  const base = read('merge-base', commit, head);
  const stage=git(root,'ls-files','-s','-z');
  const staged=new Map(),regular=new Map();
  for(const line of stage.split('\0')) {
    if(!line)continue;
    const nameAt=line.indexOf('\t');
    if(!/^\d{6} [a-f0-9]+ 0$/.test(line.slice(0,nameAt)))throw Error('请先解决 Git 合并冲突');
    staged.set(line.slice(nameAt+1),line.slice(0,6));
    if(line.startsWith('100'))regular.set(line.slice(nameAt+1),line.slice(7,line.indexOf(' ',7)));
  }
  const diff = (...args) => list('diff', '--no-renames', '--name-only', '-z', ...args, base, '--');
  const untracked = list('ls-files', '--others', '--exclude-standard', '-z');
  const unstaged = new Set(list('diff', '--name-only', '--no-renames', '-z', '--'));
  const hidden=missedByDiff(root,regular,unstaged);
  for(const f of hidden)unstaged.add(f);
  const changes = [...new Set([...diff(), ...diff('--cached'), ...untracked, ...hidden])].sort();
  const files = [...new Set([...staged.keys(), ...untracked])].filter(f => existsSync(join(root, f))).sort();
  const digest = f => {
    const path = join(root, f);
    if (!existsSync(path)) return null;
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return 'link-' + hash(readlinkSync(path));
    if (!stat.isFile()) throw Error('无法验证目录或子模块 ' + f);
    return hash(readFileSync(path));
  };
  const modes=Object.fromEntries(changes.map(f=>{
    const st=lstatSync(join(root,f),{throwIfNoEntry:false});
    return [f,[staged.get(f)??null,st?.mode & 0o111]];
  }));
  const content = Object.fromEntries(changes.map(f => [f, digest(f)]));
  const config = files.filter(f => /^(scripts\/(lib\/affected\/|test-affected)|\.github\/workflows\/)|(^|\/)(package\.json|pnpm-.*yaml|\.npmrc|pom\.xml|(?:vite|vitest|tsconfig).*?\.(ts|json))$/.test(f));
  const packaged=process.env.APICC_RUNNER_E2E_PACKAGED_EXE;
  const setup=packaged?[packaged,existsSync(packaged)?hash(readFileSync(packaged)):null]:null;
  const environment = hash(JSON.stringify([process.platform, process.arch, process.execPath, process.version, tools,setup,
    process.env.APICC_AFFECTED_OFFLINE_MAVEN,process.env.MAVEN_HOME,process.env.M2_HOME,
    process.env.NODE_OPTIONS, process.env.JAVA_HOME, process.env.CI, affectedWorkers(process.env),workerPolicy(process.env),
    process.env.APICC_RUNNER_E2E_HOST,config.map(f => [f, digest(f)])]));
  // Staged-only bytes cannot be certified by tests executed against a different worktree.
  const partial = list('diff', '--cached', '--name-only', '--no-renames', '-z', '--').filter(f => unstaged.has(f) || untracked.includes(f));
  const index = hash(stage);
  return { root, repository, head, tree, index, modes, branch, ref, commit, base, changes, files, content, environment, partial,
    hidden, [indexModes]:staged };
}

export function delta(current, previous, ancestor) {
  if (!ancestor || !previous || current.branch === 'HEAD' || current.branch !== previous.branch ||
      current.root !== previous.root || current.commit !== previous.commit || current.repository !== previous.repository ||
      current.base !== previous.base || current.environment !== previous.environment) return current.changes;
  // Reverting a formerly tested change is itself a change.
  return [...new Set([...current.changes, ...previous.changes])]
    .filter(f => previous.content[f] !== current.content[f] || JSON.stringify(previous.modes?.[f])!==JSON.stringify(current.modes?.[f])).sort();
}
