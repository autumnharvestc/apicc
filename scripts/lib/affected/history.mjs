import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isTest } from './plan.mjs';

const sha = /^[0-9a-f]{40}$/;
const source = f => /^(?:apps|packages)\/[\w-]+\/(?:src|tests)\/|^server\/src\/|^scripts\//.test(f) && !isTest(f);
export function evidence(path, files) {
  const known = new Set(files);
  const failures = new Set(), errors = new Set(), heads = new Set(), unresolved = new Set();
  const hits = new Map(), results = new Map();
  const addFailure = (name, scope) => {
    const f = name.replaceAll('\\','/');
    const match = scope && known.has(scope + '/' + f) ? [scope + '/' + f]
      : known.has(f) ? [f] : files.filter(file => file.endsWith('/' + f) && isTest(file));
    if (match.length === 1 && isTest(match[0])) failures.add(match[0]);
    else unresolved.add(name);
  };
  function readLog(text) {
    let pkg = '';
    const plain = text.replace(/\x1b\[[0-9;]*m/g, '');
    for (const m of plain.matchAll(/git log -1 --format=%H\s*\n(?:\S+Z )?([0-9a-f]{40})\b/g)) heads.add(m[1]);
    for (const line of plain.split(/\r?\n/)) {
      const scope = line.match(/:\s+test\s+((?:apps|packages)\/[\w-]+)/);
      if (scope) pkg = scope[1];
      const fail = line.match(/\bFAIL\s+([^\s:]+\.test\.(?:ts|mjs))\b/);
      if (fail) addFailure(fail[1], pkg);
      const java = line.match(/(?:<<< FAILURE!.*? -- in |\[ERROR\]\s+)(com\.autumnharvestc\.server\.[\w.]*?Tests?)\b/);
      if (java) addFailure(java[1].replaceAll('.', '/') + '.java');
      const ts = line.match(/([\w./-]+\.(?:ts|vue))\(\d+,\d+\): error (TS\d+)/);
      if (ts) errors.add(ts[2] + ' ' + ts[1]);
    }
  }
  const entries = statSync(path).isDirectory()
    ? readdirSync(path, {withFileTypes:true}).filter(e => e.isFile() && /\.(log|json)$/i.test(e.name)).map(e => join(path,e.name))
    : [path];
  for (const entry of entries) {
    const data = readFileSync(entry,'utf8').replace(/^\uFEFF/, '');
    if (!entry.endsWith('.json')) { readLog(data); continue; }
    const item = JSON.parse(data);
    if (item.version == null && item.test == null) continue; // CI job metadata may share the log directory.
    if (item.version !== 1 || !isTest(item.test) || !known.has(item.test) || !sha.test(item.head)) {
      unresolved.add('未识别的历史记录 ' + entry);
      continue;
    }
    heads.add(item.head);
    if (Array.isArray(item.sources)) {
      const sources = item.sources.filter(f => known.has(f) && source(f));
      if (sources.length) hits.set(item.test, {head:item.head, run:item.run, sources:[...new Set(sources)].sort(), node:item.node});
    } else {
      results.set(item.test, item);
      if (item.status === 'failed') failures.add(item.test);
    }
  }
  const coverage = {};
  for (const [test, hit] of hits) {
    const result = results.get(test);
    if (result?.head === hit.head && result.run === hit.run && result.status === 'passed') coverage[test] = hit;
  }
  return {heads:[...heads], failures:[...failures], typeErrors:[...errors], unresolved:[...unresolved], coverage};
}

export function feedback(observed, report, links = []) {
  const {heads, failures, typeErrors, unresolved} = observed;
  const omitted = [], selected = [], corrections = {};
  if (report && (!report.passed || report.status !== 'passed' || heads.length !== 1 || heads[0] !== report.head)) {
    throw Error('CI 与成功验证报告的提交不一致，拒绝归因');
  }
  if (links.length && !report) throw Error('请提供匹配的验证报告');
  if (report) {
    const candidates = report.changes.filter(source);
    if (links.some(f => !candidates.includes(f))) throw Error('反馈来源不在受验证的源码中');
    for (const test of failures) {
      if (Object.hasOwn(report.tests, test)) { selected.push(test); continue; }
      omitted.push(test);
      const sources = links.length ? links : candidates.length === 1 ? candidates : [];
      if (sources.length) corrections[test] = {head:report.head, sources};
    }
  }
  return { heads, failures, typeErrors, unresolved, selected, omitted, corrections,
    coverageFiles:Object.keys(observed.coverage).length, compared:!!report };
}

// Evidence can only add existing tests. It never removes a static edge or supplies a shell command.
export function mergeHistory(stored, coverage, corrections) {
  const next = { coverage:{...stored?.coverage}, corrections:{...stored?.corrections} };
  for (const [test, data] of Object.entries(coverage)) {
    const previous = next.coverage[test];
    const recent = [data.sources, ...(previous?.recent ?? [])]
      .filter((set, i, all) => all.findIndex(s => JSON.stringify(s) === JSON.stringify(set)) === i).slice(0, 3);
    next.coverage[test] = {...data, recent, sources:[...new Set(recent.flat())].sort()};
  }
  for (const [test, data] of Object.entries(corrections)) {
    next.corrections[test] = {...data, sources:[...new Set([...(next.corrections[test]?.sources ?? []), ...data.sources])].sort()};
  }
  return next;
}
export function indexHistory(history) {
  const index = Object.create(null);
  for (const [key, kind] of [['coverage','执行'], ['corrections','CI 漏选']]) {
    for (const [test, entry] of Object.entries(history[key])) {
      for (const file of entry.sources) (index[file] ??= []).push({test,kind});
    }
  }
  return index;
}
