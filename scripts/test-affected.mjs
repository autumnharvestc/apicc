import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { snapshot, delta, hash } from './lib/affected/git.mjs';
import { runChecks, isTestBatch } from './lib/affected/batches.mjs';
import { plan, jobs, checkJavaReports } from './lib/affected/plan.mjs';
import { bindCandidate, evidence, feedback, historyKey, indexHistory, loadCiRetests, mergeHistory, saveCiFeedback } from './lib/affected/history.mjs';

const root = resolve(import.meta.dirname, '..');
const home = join(root, 'local/affected');
const { values: options } = parseArgs({options:{
  base: {type:'string'}, explain: {type:'boolean'}, fresh: {type:'boolean'}, quick: {type:'boolean'},
  'all-affected': {type:'boolean'}, 'reviewed-infrastructure': {type:'string'},
  extra: {type:'string', multiple:true}, json: {type:'boolean'},
  feedback: {type:'string'}, 'report-id': {type:'string'}, 'link-source': {type:'string', multiple:true},
}});
const log = options.json ? console.error : console.log;
const load = path => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
function save(path, data) {
  const tmp = path + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, path);
}
function run(tool, args, capture = false, env = {}) {
  const shell = process.platform === 'win32' && ['pnpm', 'mvn'].includes(tool);
  if (shell && args.some(a => !/^[a-z0-9_.,/=:.-]+$/i.test(a))) throw Error('命令参数不安全');
  return spawnSync(shell ? 'cmd.exe' : tool === 'node' ? process.execPath : tool, shell ? ['/d','/s','/c', [tool,...args].join(' ')] : args, {
    cwd: root, encoding:'utf8', windowsHide:true, stdio: capture ? 'pipe' : ['ignore', options.json ? 2 : 1, 2],
    env: { ...process.env, ...env, APICC_TEST_NODE: process.execPath, npm_config_verify_deps_before_run:'false' },
  });
}
function tools() {
  const versions = { node: process.version, execPath: process.execPath };
  for (const tool of ['pnpm', 'mvn']) {
    const result = run(tool, ['--version'], true);
    versions[tool] = result.status === 0 ? result.stdout.trim() : '不可用';
  }
  const child = run('pnpm', ['--config.verify-deps-before-run=false', '-C', 'apps/desktop', 'exec', 'node', '--version'], true);
  versions.pnpmNode = child.status === 0 ? child.stdout.trim().split(/\r?\n/).at(-1) : '不可用';
  return versions;
}
const historyPath = join(home, 'history.json');
function importEvidence(current, stored) {
  const observed = evidence(options.feedback, current.files);
  if (observed.heads.length > 1) throw Error('请按提交分别导入 CI 证据');
  const id = options['report-id'];
  if (id && !/^[\da-f-]{36}$/.test(id)) throw Error('无效报告 ID');
  let report = id && load(join(home, 'runs', id + '.json'));
  if (id && !report) throw Error('未找到验证报告');
  if (report && !report.clean) {
    report = bindCandidate(report, snapshot(root, report.base), clean(), observed.heads[0]);
  }
  const info = feedback(observed, report, options['link-source']);
  const empty = !info.coverageFiles && !info.failures.length && !info.typeErrors.length;
  if (!options.explain && !empty) {
    mkdirSync(home, {recursive:true});
    save(historyPath, mergeHistory(stored, observed.coverage, info.corrections, info.priorities));
    saveCiFeedback(home, info, load, save);
  }
  if (options.json) console.log(JSON.stringify(info));
  else {
    log('实际执行覆盖', info.coverageFiles, '个测试文件，CI 提交', info.heads.join(', '));
    for (const error of info.typeErrors) log('类型错误', error);
    if (info.reportStatus === 'incomplete') log('对照快速核查记录，仅用于归因，原报告仍为 incomplete');
    for (const file of info.failures) {
      if (!report) log('未对照验证报告', file);
      else if (info.selected.includes(file)) log('已执行仍失败', file);
      else {
        const link = info.priorities[file] ?? info.corrections[file];
        log(info.pending.includes(file) ? '已列入候选但未执行' : '漏选', file,
          link ? '关联 ' + link.sources.join(', ') : '未确认源码关联，修复时复验。核实来源后可用 -LinkSource');
      }
    }
    for (const item of info.unresolved) log('未识别', item);
    if (empty) log('未找到可用测试证据');
  }
  return empty || info.unresolved.length || info.failures.some(f =>
    !report || (!info.selected.includes(f) && !info.corrections[f] && !info.priorities[f])) ? 2 : 0;
}
function clean() {
  const result = run('git', ['status','--porcelain','--untracked-files=normal'], true);
  return result.status === 0 && !result.stdout.trim();
}
function main() {
  const allAffected = !!options['all-affected'];
  const reviewedInfrastructure = options['reviewed-infrastructure'];
  if (reviewedInfrastructure && !allAffected) throw Error('-ReviewedInfrastructure 需要 -AllAffected');
  if (allAffected && options.feedback) throw Error('-AllAffected 不能与 -Feedback 同用');
  if (!options.feedback && (options['report-id'] || options['link-source'])) throw Error('反馈参数需要 -Feedback');
  const history = mergeHistory(load(historyPath), {}, {});
  const environment = tools();
  const current = snapshot(root, options.feedback ? 'HEAD' : options.base, environment);
  if (options.feedback) return importEvidence(current, history);
  process.env.APICC_AFFECTED_HEAD = current.head;
  const baseline = join(home, hash(current.branch + current.base) + '.json');
  const ciFailures = loadCiRetests(home, current, load);
  const prev = !options.fresh && !allAffected && load(baseline);
  const reusable = prev?.passed && prev.history === historyKey(history, ciFailures) && /^[a-f0-9]{40}$/.test(prev.head)
    && run('git', ['merge-base', '--is-ancestor', prev.head, current.head], true).status === 0;
  const changes = delta(current, prev, reusable);
  const p = plan({...current, changes, ciFailures, reviewedInfrastructure, extra: options.extra, quick:options.quick, allAffected, history:indexHistory(history)});
  const id = randomUUID();
  const checks = jobs({...p, id});
  process.env.APICC_AFFECTED_RUN = id;
  const report = { id, head:current.head, base:current.base, branch:current.branch, environment, ...p, checks,
    clean:clean(), digest:hash(JSON.stringify(current.content)),
    status: 'planned', passed:false, results:[], reused: reusable && prev.environment === current.environment ? prev.id : undefined };
  const count = Object.keys(p.tests).length;
  log('基线', current.base, '→', current.head, '分支', current.branch);
  log('Node', environment.node, 'pnpm', environment.pnpm, 'pnpm 子进程 Node', environment.pnpmNode);
  if (report.reused) log('增量基于已验证快照', report.reused);
  log('变更', changes.length, '个文件，选中', count, '个测试文件。模块', p.modules.join(', '));
  for (const file of changes) log('  ' + file);
  for (const [file, reasons] of Object.entries(p.tests)) {
    log('  →', file);
    for (const reason of reasons) log('    ', reason);
  }
  for (const step of checks) log('  $', step.tool, ...step.args);
  for (const file of Object.keys(p.pending)) log('  待验证', file);
  for (const file of p.deferredPriorities) log('快速核查未覆盖优先项', file);
  for (const gap of p.gaps) log('覆盖缺口', gap);
  if (p.reviewDigest && options.explain && !p.reviewed) log('单独复核配置后可指定 -ReviewedInfrastructure', p.reviewDigest);
  if (p.reviewed) log('已核对基础设施摘要', p.reviewDigest);
  if (Object.keys(p.pending).length) log('请用相同基线 -AllAffected 补齐全部增量');
  for (const message of p.blocked) log('停止', message);
  const print = () => { if (options.json) console.log(JSON.stringify(report)); };
  if (options.explain) {
    print();
    return p.blocked.length || p.gaps.length ? 2 : 0;
  }
  mkdirSync(join(home, 'runs'), {recursive:true});
  const output = join(home, 'runs', id + '.json');
  const finish = (status, code) => {
    report.status = status;
    report.passed = status === 'passed';
    report.failedChecks = report.results.flatMap((r, i) => r.code !== 0 || r.signal || r.error ? [i + 1] : []);
    report.notRunChecks = checks.slice(report.results.length).map((_, i) => report.results.length + i + 1);
    log('命令', checks.length, '尝试执行', report.results.length, '失败序号', report.failedChecks.join(',') || '无',
      '未执行序号', report.notRunChecks.join(',') || '无');
    save(output, report);
    save(join(home, 'latest.json'), report);
    log('结果', status, '报告', output);
    print();
    return code;
  };
  if (p.blocked.length) return finish('blocked', 2);
  if (!checks.length && !p.gaps.length) return finish(changes.length ? 'docs-only' : 'no-changes', 0);
  // Never fall back to an older success after an interrupted or failed recheck.
  save(baseline, {id, passed:false});
  save(output, report);
  const batches = checks.filter(isTestBatch).length;
  let batch = 0;
  const failed = runChecks(checks, step => {
    log('[执行]', report.results.length + 1, isTestBatch(step) ? `[测试批次 ${++batch}/${batches}]` : '', step.tool, ...step.args);
    const start = Date.now();
    const result = run(step.tool, step.args, false, step.env);
    report.results.push({...step, code:result.status, ms:Date.now()-start, error:result.error?.message, signal:result.signal});
    save(output, report);
    if (result.error) log(result.error.message);
    if (result.status === 0 && step.tool === 'mvn') for (const name of checkJavaReports(root, step.args, start)) {
      const message = '没有本轮成功且实际执行的 Surefire 报告 ' + name;
      log(message);
      report.gaps.push(message);
    }
    return result;
  });
  if (failed) return finish('failed', 1);
  const after = snapshot(root, options.base, tools());
  if (hash(JSON.stringify(current)) !== hash(JSON.stringify(after))) return finish('changed-during-run', 2);
  if (p.gaps.length) return finish('incomplete', 2);
  const { files, ...state } = current;
  const observed = join(home, 'observations');
  const local = existsSync(observed) ? evidence(observed, current.files).coverage : {};
  const fresh = Object.fromEntries(Object.entries(local).filter(([f,v]) => v.head === current.head && v.run === id && Object.hasOwn(p.tests,f)));
  report.coverageFiles = Object.keys(fresh);
  for (const f of Object.keys(p.tests)) {
    if (f.endsWith('.test.ts') && !fresh[f]) log('未采集到执行路径，保留静态关联', f);
  }
  const next = mergeHistory(history, fresh, {});
  save(historyPath, next);
  save(baseline, {...state, id, passed:true, history:historyKey(next, ciFailures)});
  return finish('passed', 0);
}
try { process.exitCode = main(); }
catch (e) { console.error(e.message); process.exitCode = 1; }
