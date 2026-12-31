import {verifiedHead} from './retests.mjs';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { deferredTests, exceedsLimit, isTest, jobs, pendingGap } from './plan.mjs';
import { complete, members } from './receipts.mjs';
import { hash } from './git.mjs';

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
    let pkg = '', tap = null;
    const plain = text.replace(/\x1b\[[0-9;]*m/g, '');
    for (const m of plain.matchAll(/git log -1 --format=%H\s*\n(?:\S+Z )?([0-9a-f]{40})\b/g)) heads.add(m[1]);
    for (const line of plain.split(/\r?\n/)) {
      // Keep embedded process output in Node TAP diagnostics out of all failure parsers.
      const body = line.replace(/^\S+Z /, '');
      if (tap && !tap.open && body === tap.indent + '---') {
        tap.open = true;
        continue;
      }
      if (tap?.open && body.startsWith(tap.indent)) {
        const field = body.slice(tap.indent.length);
        if (field === '...') tap = null;
        else if (tap.failed && field.startsWith('location:')) {
          const location = field.replace(/\\+/g, '/')
            .match(/^location:\s*['"]?(?:[^'"]*\/)?(scripts\/tests\/[^/:'"]+\.test\.mjs):\d+:\d+['"]?\s*$/);
          if (location) addFailure(location[1]);
          tap.failed = false;
        }
        continue;
      }
      tap = null;
      const result = body.match(/^( *)(not )?ok \d+\b/);
      if (result) {
        tap = {indent:result[1] + '  ', open:false, failed:!!result[2] && !/ # (?:TODO|SKIP)\b/i.test(body)};
        continue;
      }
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
    ? readdirSync(path, {withFileTypes:true}).filter(e => e.isFile() && /\.(log|txt|json)$/i.test(e.name)).map(e => join(path,e.name))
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

// Bind pre-commit evidence to the exact clean CI candidate without modifying the saved receipt.
export {needsBinding} from './git.mjs';
export function bindCandidate(report, candidate, clean, head) {
  if (candidate.head !== head || !clean || candidate.hidden?.length || candidate.base !== report.base ||
      report.digest !== hash(JSON.stringify(candidate.content))) {
    throw Error('提交前报告无法与 CI 候选对应');
  }
  return {...report, head:candidate.head};
}

function completedQuick(report) {
  const ran = Object.keys(report.tests ?? {}), pending = Object.keys(report.pending ?? {});
  const all = [...ran,...pending];
  if (report.status !== 'incomplete' || report.passed !== false || !pending.length ||
      report.blocked?.length !== 0 || !isDeepStrictEqual(report.gaps, [pendingGap(pending.length)]) ||
      !all.every(isTest) || !exceedsLimit(all) || !isDeepStrictEqual(deferredTests(all), pending) ||
      pending.some(t => Object.hasOwn(report.tests,t))) return false;
  // A partial, skipped or interrupted command list is not execution evidence.
  const expected = jobs(report);
  return expected.length > 0 && isDeepStrictEqual(report.checks, expected) &&
    report.results?.length === expected.length && expected.every(({tool,args,env},i) => {
      const result = report.results[i];
      return result?.code === 0 && !result.signal && !result.error && result.tool === tool && isDeepStrictEqual(result.args,args)
        && isDeepStrictEqual(result.env,env);
    });
}

export function feedback(observed, report, links = []) {
  const {heads, failures, typeErrors, unresolved} = observed;
  const omitted = [], selected = [], pending = [], corrections = {}, priorities = {};
  if (report && (heads.length !== 1 || !sha.test(report.head) || heads[0] !== report.head)) {
    throw Error('CI 与验证报告的提交不一致，拒绝归因');
  }
  if (report?.schemaVersion && !complete(report) && !completedQuick(report)) throw Error('验证报告不完整');
  if (report && !complete(report) && !(report.status === 'passed' && report.passed === true && !Object.keys(report.pending ?? {}).length)
      && !completedQuick(report)) {
    throw Error('仅可对照成功报告或仅因快速核查上限而不完整且所选检查全部成功的报告');
  }
  if (links.length && !report) throw Error('请提供匹配的验证报告');
  if (report) {
    const candidates = report.changes.filter(source);
    if (links.some(f => !candidates.includes(f))) throw Error('反馈来源不在受验证的源码中');
    for (const test of failures) {
      if (Object.hasOwn(report.tests, test)) { selected.push(test); continue; }
      const deferred = Object.hasOwn(report.pending ?? {}, test);
      (deferred ? pending : omitted).push(test);
      const sources = links.length ? links : candidates.length === 1 ? candidates : [];
      if (sources.length) (deferred ? priorities : corrections)[test] = {head:report.head, sources};
    }
  }
  const reusedFailures=selected.filter(f=>report.reusedChecks?.some(item=>members(report.checks[item.index]).includes(f)));
  const origins=Object.fromEntries(reusedFailures.map(f=>[f,report.reusedChecks.find(item=>members(report.checks[item.index]).includes(f)).run]));
  return { heads, failures, typeErrors, unresolved, selected, pending, omitted, reusedFailures, origins, corrections, priorities, reportStatus:report?.status,
    coverageFiles:Object.keys(observed.coverage).length, compared:!!report, branch:report?.branch };
}

// A failed file needs a recheck even when there is no verified causal source link.
// A registered delivery also includes failures on its intervening commits.
export function ciRetests({head,base,ciHeads,branch}, receipts) {
  const eligible=new Set(ciHeads??[head,base]);
  const tests = new Set();
  for (const info of receipts) {
    const commit = verifiedHead(info);
    if (commit && eligible.has(commit) && (!info.branch || info.branch===branch))
      for (const file of info.failures) tests.add(file);
  }
  return [...tests].sort();
}

// Keep older unscoped feedback readable without writing new cross-branch obligations.
const retestPath = (home, head, branch) => join(home, 'ci-retest-' + head + (branch ? '-'+hash(branch) : '') + '.json');
export const historyKey = (history, failures) => hash(JSON.stringify([history, failures]));

export function loadCiRetests(home, current, load) {
  const commits = new Set(current.ciHeads??[current.head, current.base]);
  const receipts = [...commits].flatMap(head => [
    load(retestPath(home,head)), current.branch && load(retestPath(home,head,current.branch)),
  ]);
  return ciRetests(current, [load(join(home, 'feedback.json')), ...receipts]);
}

export function saveCiFeedback(home, info, load, save) {
  const incoming=verifiedHead(info);
  if(incoming && info.failures.length) {
    // A later occurrence of the same failure is a new obligation, even for the same commit.
    const path=join(home,'ci-events-'+incoming+'.json');
    const updated={...load(path)};
    for(const f of info.failures) updated[f]=crypto.randomUUID();
    save(path,updated);
  }
  const latest = join(home, 'feedback.json');
  // Migrate pre-upgrade feedback before even a coverage-only import can overwrite it.
  for (const receipt of [load(latest), info]) {
    const head = verifiedHead(receipt);
    if (!head || !receipt.failures.length) continue;
    const {branch}=receipt;
    const path = retestPath(home,head,branch);
    const failures = ciRetests({head,branch}, [load(path), receipt]);
    save(path, {heads:[head], branch, compared:true, reportStatus:receipt.reportStatus, failures});
  }
  save(latest, info);
}

// Evidence can only add existing tests. It never removes a static edge or supplies a shell command.
export function mergeHistory(stored, coverage, corrections, priorities = {}) {
  const next = { coverage:{...stored?.coverage}, corrections:{...stored?.corrections}, priorities:{...stored?.priorities} };
  for (const [test, data] of Object.entries(coverage)) {
    const previous = next.coverage[test];
    const recent = [data.sources, ...(previous?.recent ?? [])]
      .filter((set, i, all) => all.findIndex(s => JSON.stringify(s) === JSON.stringify(set)) === i).slice(0, 3);
    next.coverage[test] = {...data, recent, sources:[...new Set(recent.flat())].sort()};
  }
  for (const [key, entries] of Object.entries({corrections,priorities})) {
    for (const [test, data] of Object.entries(entries)) {
      next[key][test] = {...data, sources:[...new Set([...(next[key][test]?.sources ?? []), ...data.sources])].sort()};
    }
  }
  return next;
}
export function indexHistory(history) {
  const index = Object.create(null);
  for (const [key, kind] of [['coverage','执行'], ['corrections','CI 漏选'], ['priorities','CI 待验证']]) {
    for (const [test, entry] of Object.entries(history[key] ?? {})) {
      for (const file of entry.sources) (index[file] ??= []).push({test,kind});
    }
  }
  return index;
}
