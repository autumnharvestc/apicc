import { affectedWorkers } from './workers.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

export const hash = value => createHash('sha256').update(value).digest('hex');
function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
export function snapshot(root, ref, tools = {}) {
  const read = (...args) => git(root, ...args).trim();
  const list = (...args) => git(root, ...args).split('\0').filter(Boolean);
  const head = read('rev-parse', 'HEAD');
  const branch = read('rev-parse', '--abbrev-ref', 'HEAD');
  if (!ref) {
    // A branch tracking itself is not a review base.
    ref = 'origin/main';
    if (read('rev-parse', '--is-shallow-repository') === 'true') throw Error('浅克隆请指定可达的 -Base');
    if (branch === 'main' && head === read('rev-parse', '--verify', ref)) ref = 'HEAD';
  }
  if (ref.startsWith('-')) throw Error('无效基线');
  const commit = read('rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
  const base = read('merge-base', commit, head);
  if (list('ls-files', '-u', '-z').length) throw Error('请先解决 Git 合并冲突');
  const diff = (...args) => list('diff', '--no-renames', '--name-only', '-z', ...args, base, '--');
  const untracked = list('ls-files', '--others', '--exclude-standard', '-z');
  const changes = [...new Set([...diff(), ...diff('--cached'), ...untracked])].sort();
  const files = [...new Set([...list('ls-files', '-z'), ...untracked])].filter(f => existsSync(join(root, f))).sort();
  const digest = f => {
    const path = join(root, f);
    if (!existsSync(path)) return null;
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return 'link-' + hash(readlinkSync(path));
    if (!stat.isFile()) throw Error('无法验证目录或子模块 ' + f);
    return hash(readFileSync(path));
  };
  const content = Object.fromEntries(changes.map(f => [f, digest(f)]));
  const config = files.filter(f => /^(scripts\/(lib\/affected\/|test-affected)|\.github\/workflows\/)|(^|\/)(package\.json|pnpm-.*yaml|\.npmrc|pom\.xml|(?:vite|vitest|tsconfig).*?\.(ts|json))$/.test(f));
  const environment = hash(JSON.stringify([process.platform, process.arch, process.execPath, process.version, tools,
    process.env.NODE_OPTIONS, process.env.JAVA_HOME, process.env.CI, affectedWorkers(process.env), config.map(f => [f, digest(f)])]));
  // Staged-only bytes cannot be certified by tests executed against a different worktree.
  const unstaged = new Set(list('diff', '--name-only', '--no-renames', '-z', '--'));
  const partial = list('diff', '--cached', '--name-only', '--no-renames', '-z', '--').filter(f => unstaged.has(f) || untracked.includes(f));
  return { root, head, branch, ref, base, changes, files, content, environment, partial };
}

export function delta(current, previous, ancestor) {
  if (!ancestor || !previous || current.branch === 'HEAD' || current.branch !== previous.branch ||
      current.base !== previous.base || current.environment !== previous.environment) return current.changes;
  // Reverting a formerly tested change is itself a change.
  return [...new Set([...current.changes, ...previous.changes])]
    .filter(f => previous.content[f] !== current.content[f]).sort();
}
