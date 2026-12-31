import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { snapshot, delta, hash } from '../lib/affected/git.mjs';
import { plan, jobs, rules, isTest, checkJavaReports, pendingGap } from '../lib/affected/plan.mjs';
import { bindCandidate, ciRetests, evidence, feedback, historyKey, indexHistory, loadCiRetests, mergeHistory, saveCiFeedback } from '../lib/affected/history.mjs';

test('affected Vitest scheduling accepts serial execution without changing the default or allowing extra workers', async () => {
  const { configureWorkers } = await import('../lib/affected/workers.mjs');
  for (const [apicc, inherited, expected] of [
    [undefined, undefined, 2], ['1', '8', 1], [undefined, '1', 1], ['8', '8', 2], ['0', 'unlimited', 2],
  ]) {
    const env = { APICC_AFFECTED_VITEST_WORKERS: apicc, VITEST_MAX_WORKERS: inherited };
    assert.equal(configureWorkers(env), expected);
    assert.equal(env.VITEST_MAX_WORKERS, String(expected));
  }
});

const root = resolve(import.meta.dirname, '../..');
const desktop = 'apps/desktop';
const transfer = desktop + '/tests/renderer/components/stressTransfer.test.ts';
const origin = desktop + '/src/renderer/src/execution/stressTransfer.ts';
const online = desktop + '/tests/renderer/components/OnlineStressTrust.test.ts';
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const analyze = (changes, opts = {}) => plan({ root, files, changes, ...opts });
const commands = p => jobs(p).map(j => [j.tool, ...j.args].join(' '));
function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'apicc-affected-'));
  t.after(() => {
    assert.ok(resolve(dir).startsWith(resolve(tmpdir()) + sep + 'apicc-affected-'));
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('CI131 regression: a test-only edit selects itself and BOTH desktop type checks', () => {
  const p = analyze([transfer]);
  assert.deepEqual(Object.keys(p.tests), [transfer]);
  assert.deepEqual(p.gaps, []);
  const jobs = commands(p);
  assert.ok(jobs.includes('pnpm -C apps/desktop typecheck'));
  assert.ok(jobs.includes('pnpm -C apps/desktop typecheck:vue'));
  assert.ok(jobs.some(c => c.includes('stressTransfer.test.ts')));
  assert.ok(!jobs.some(c => /pnpm -r|test-all|pre-push-ci/.test(c)));
});

for (const [source, label, expected] of [
  ['protocol/controlHeaders', '双名称控制头与外部边界', [
    'server/src/test/java/com/autumnharvestc/server/auth/IdentitySessionTest.java',
    'server/src/test/java/com/autumnharvestc/server/auth/IdentityUnlinkTest.java',
    'apps/collaboration-runtime/tests/server.test.ts', 'packages/execution/tests/sourceHost/gitHttps.test.ts',
    'packages/cli/tests/automation-remote.test.ts', 'apps/desktop/tests/main/online/mockTrial.test.ts',
  ]],
  ['domain/workspaceMetadata', '双名称工作区根与原位写入', [
    'server/src/test/java/com/autumnharvestc/server/content/ContentApiContractTest.java',
    'packages/cli/tests/workspace-paths.test.ts', 'apps/desktop/tests/main/online/migrate.test.ts',
    'apps/desktop/tests/renderer/stores/online-workspace.test.ts',
    'apps/desktop/tests/renderer/components/onlineWorkspace.test.ts',
  ]],
]) {
  test('rename boundary selects cross-process checks from only ' + source, () => {
    const path = 'packages/core/src/' + source + '.ts';
    assert.ok(files.includes(path));
    const single = analyze([path]);
    for (const file of [...expected, 'apps/desktop/tests/renderer/api/bundle-isolation.test.ts']) {
      assert.ok(single.tests[file]?.some(reason => reason.includes(label) && reason.includes(path)), path + ' → ' + file);
    }
  });
}

test('script batches using compiled Core build it before normal dispatch and failure retests', async () => {
  const {proofPlan} = await import('../lib/affected/proof-plan.mjs');
  const {forcedChecks} = await import('../lib/affected/retests.mjs');
  const workspace = 'scripts/tests/acceptance-workspace.test.mjs';
  const practice = 'scripts/tests/ci160-contract-practice.test.mjs';
  for (const path of ['scripts/ci-stage.mjs', '.github/workflows/ci.yml', workspace, practice]) {
    const file = path === practice ? practice : workspace;
    const p = analyze([path]);
    assert.ok(p.tests[file], path);
    for (const overrides of [{}, {localFailures:[file]}, {ciFailures:[file]}]) {
      const checks = jobs({...p, orderVersion:3, workerPolicy:{schedule:'auto',node:2}, ...overrides});
      const consumer = checks.findIndex(s => s.args[0] === '--test' && s.args.includes(file));
      const build = pkg => checks.findIndex(s => s.tool === 'pnpm' && s.args.join(' ') === '-C packages/' + pkg + ' build');
      const sdk = build('plugin-sdk'), core = build('core');
      assert.ok(0 <= sdk && sdk < core && core < consumer, path + ' must build fresh Core before running ' + file);
      const proof = proofPlan({entries:{},identity:{}},checks);
      assert.deepEqual(forcedChecks(checks,proof,[file]),[sdk,core,consumer]);
    }
  }
  assert.ok(!commands(analyze(['scripts/tests/acceptance-selection.test.mjs'])).includes('pnpm -C packages/core build'));
});

test('source-only edit reaches local and online panels and tests through Vue imports and business rules', () => {
  const p = analyze([origin]);
  assert.match(p.tests[transfer].join(' '), /依赖/);
  assert.match(p.tests[online].join(' '), /依赖/);
  assert.match(p.tests[online].join(' '), /规则/);
  assert.ok(p.tests[desktop + '/tests/renderer/components/stressWorkbench.test.ts']);
  assert.deepEqual(p.gaps, []);
  for (const rule of rules) for (const file of rule.tests) assert.ok(files.includes(file) && isTest(file), file);
});

test('CI160: governance HTTP, SQL, identity lifecycle and AI cross-process consumers are discoverable', () => {
  const base = 'server/src/main/java/com/autumnharvestc/server/';
  const serverTests = 'server/src/test/java/com/autumnharvestc/server/';
  for (const [change, expected, consumer] of [
    ['ai/AiGateway', 'ai/AiPolicyApi', 'apps/admin-web/tests/views/AiPolicyView.test.ts'],
    ['ai-policy.sql', 'ai/AiPolicyApi', 'packages/execution/tests/client/ai-policy.test.ts'],
    ['auth/EnterpriseAccounts', 'auth/EnterpriseIdentity', serverTests + 'auth/IdentityUpgradeTest.java'],
    ['admin/AccountTransitionService', 'admin/AccountTransition', serverTests + 'access/AccessAtomicityTest.java'],
    ['admin/AdminController', 'admin/AdminUsersApi', 'apps/admin-web/tests/views/UsersView.test.ts'],
    ['store/UserRepo', 'admin/AccountTransition', 'apps/admin-web/tests/views/AccountTransition.test.ts'],
    ['admin/GovernanceDirectory', 'access/PlatformDirectory', 'apps/admin-web/tests/views/UsersView.test.ts'],
    ['workspace/ProjectMappingService', 'access/ConfidentialDirectory', 'apps/admin-web/tests/views/ProjectAclView.test.ts'],
    ['access/MemberExecutionAccess', 'access/MemberExecutionAccess', 'apps/admin-web/tests/views/MemberExecutionAccess.test.ts'],
    ['execution/agent/AgentImpact', 'execution/AgentImpact', 'apps/admin-web/tests/views/AgentsView.test.ts'],
    ['execution/notifications/NotificationProbeController', 'execution/NotificationProbe', 'apps/admin-web/tests/views/NotificationChannelsView.test.ts'],
  ]) {
    const file = change.endsWith('.sql') ? 'server/src/main/resources/' + change : base + change + '.java';
    const p = analyze([file]);
    assert.ok(p.tests[serverTests + expected + 'Test.java'], change);
    assert.ok(p.tests[consumer], consumer);
    assert.deepEqual(p.gaps, []);
  }
});

test('CI133: quick verification runs the desktop consumers of preflight, report comparability and stop text', () => {
  for (const [file, tests] of [
    [desktop + '/src/main/stressPreflight.ts', ['main/session', 'renderer/App']],
    ['packages/core/src/stress/compare.ts', ['main/ai/report-sources']],
    [desktop + '/src/renderer/src/i18n/zh-CN.json', ['renderer/components/wfDesigner']],
  ]) {
    const p = analyze([file], { quick: true });
    for (const test of tests) {
      const path = desktop + '/tests/' + test + '.test.ts';
      assert.ok(p.tests[path], file + ' should run ' + path);
    }
  }
});

test('CI158: the readiness probe and both seeders reach first-login consumers across HTTP', () => {
  const agentTest = 'apps/runner-agent/tests/e2e-server.test.ts';
  const startupTest = 'server/src/test/java/com/autumnharvestc/server/core/PingReadinessTest.java';
  for (const source of ['core/PingController', 'auth/AdminBootstrap', 'workspace/DefaultWorkspaceSeeder']) {
    const p = analyze(['server/src/main/java/com/autumnharvestc/server/' + source + '.java']);
    assert.deepEqual(p.gaps, [], source);
    for (const path of [startupTest, agentTest, 'apps/runner-agent/tests/f7f-acceptance.test.ts',
      'apps/admin-web/tests/e2e/admin-server-smoke.test.ts', desktop + '/tests/main/online/e2e-server.test.ts']) {
      assert.ok(p.tests[path], source + ' → ' + path);
    }
    const steps = commands(p);
    const build = steps.findIndex(s => s.startsWith('docker build -f Dockerfile.agent '));
    assert.ok(build >= 0 && build < steps.findIndex(s => s.includes(agentTest)));
    const checks = jobs(p);
    const env = checks.find(s => s.args.includes(agentTest)).env;
    assert.equal(env.APICC_RUNNER_E2E_IMAGE, checks[build].args.at(-2));
    assert.equal(env.APICC_RUNNER_E2E_JAR, '');
    assert.equal(checks.find(s => s.args.includes('apps/runner-agent/tests/f7f-acceptance.test.ts')).env.APICC_F7F_JAR, '');
    assert.equal(env.APICC_RUNNER_E2E_HOLD_FOR_UI, '0');
  }
  assert.ok(commands(analyze([agentTest])).some(s => s.startsWith('docker build -f Dockerfile.agent ')));
  assert.ok(!commands(analyze([startupTest])).some(s => s.startsWith('docker ')));
});

test('online execution builds the real Electron stress child before starting the worker tests', () => {
  const worker = desktop + '/tests/main/online/execution.test.ts';
  const steps = commands(analyze([worker]));
  const compile = 'pnpm -C ' + desktop + ' build:electron';
  const at = steps.indexOf(compile);
  assert.ok(at >= 0 && at < steps.findIndex(s => s.includes(worker)));
  assert.equal(steps.filter(s => s === compile).length, 1);
  assert.ok(!commands(analyze([desktop + '/tests/renderer/App.test.ts'])).includes(compile));
});

test('CI164: clean runner probes build their real child processes and use separate private batches', () => {
  const e2e = 'apps/runner-agent/tests/e2e-server.test.ts';
  const f7f = 'apps/runner-agent/tests/f7f-acceptance.test.ts';
  const other = 'apps/runner-agent/tests/public-readiness.test.ts';
  const worker = desktop + '/tests/main/online/execution.test.ts';
  const compile = 'pnpm -C apps/desktop build:electron';
  for (const selected of [[e2e], [f7f], [other, e2e, f7f], [other, e2e, f7f, worker]]) {
    const checks = jobs(analyze(selected));
    const steps = checks.map(job => [job.tool, ...job.args].join(' '));
    assert.equal(steps.filter(step => step === compile).length, 1);
    assert.ok(steps.indexOf('pnpm -C packages/execution build') >= 0);
    assert.ok(steps.indexOf('pnpm -C packages/execution build') < steps.indexOf(compile));
    for (const file of [e2e, f7f].filter(file => selected.includes(file))) {
      const batches = checks.filter(job => job.args.includes(file));
      assert.equal(batches.length, 1);
      assert.deepEqual(batches[0].args.slice(2), [file]);
      assert.ok(steps.indexOf(compile) < checks.indexOf(batches[0]));
      assert.deepEqual(Object.keys(batches[0].env).sort(), file === f7f ? ['APICC_F7F_JAR'] :
        ['APICC_RUNNER_E2E_HOLD_FOR_UI', 'APICC_RUNNER_E2E_IMAGE', 'APICC_RUNNER_E2E_JAR']);
    }
    if (selected.includes(f7f)) {
      for (const pkg of ['apps/runner-agent', 'apps/collaboration-runtime', 'apps/share-viewer']) {
        const build = steps.indexOf('pnpm -C ' + pkg + ' build');
        assert.ok(build >= 0 && build < steps.findIndex(s => s.includes(f7f)), pkg);
      }
    }
    if (!selected.includes(e2e)) assert.ok(!steps.some(s => s.startsWith('docker build ')));
    if (selected.includes(other)) assert.equal(checks.filter(job => job.args.includes(other)).length, 1);
  }
  for (const file of [other, 'apps/runner-agent/tests/f7d-acceptance.test.ts', 'packages/cli/tests/f7e-acceptance.test.ts']) {
    assert.ok(!commands(analyze([file])).includes(compile), file);
  }
});

test('agent subprocess entry points include real IPC stop, task and recovery callers', () => {
  for (const name of ['taskChild','debugWorker']) {
    const plan = analyze([`apps/runner-agent/src/${name}.ts`]);
    for (const spec of ['stress','supervisor','recovery','e2e-server']) {
      assert.ok(plan.tests[`apps/runner-agent/tests/${spec}.test.ts`], name + ' → ' + spec);
    }
  }
});

test('CI158: terminal progress changes select real delivery, receipt and ledger maintenance', () => {
  for (const entry of ['RunnerControlService', 'StressResourceReservations']) {
    const p = analyze(['server/src/main/java/com/autumnharvestc/server/execution/jobs/' + entry + '.java']);
    for (const file of ['e2e-server', 'ledger-compaction', 'recovery']) {
      assert.ok(p.tests['apps/runner-agent/tests/' + file + '.test.ts'], entry + ' → ' + file);
    }
    assert.ok(p.tests['server/src/test/java/com/autumnharvestc/server/execution/RunnerControlTest.java']);
  }
});

test('CI161: normal overflow schedules every file, Quick still lists omissions and full suites stay blocked', () => {
  const ui = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 43);
  const java = files.filter(f => f.endsWith('.java') && isTest(f)).slice(0, 13);
  const paths = [...ui, ...java];
  const p = analyze(paths);
  assert.deepEqual([p.blocked, p.gaps, p.pending], [[], [], {}]);
  assert.deepEqual(jobs(p), jobs(analyze(paths, {allAffected:true})));
  assert.ok(Object.keys(analyze(paths, {quick:true}).pending).length);
  assert.ok(plan({root, files:ui, changes:ui}).blocked.some(b => b.includes('全工作区')));
  assert.ok(analyze(files.filter(f => f.endsWith('.java') && isTest(f))).blocked.some(b => b.includes('Java 全套')));
});

test('CI161: failing test batches retain failure, later independent batches run, prerequisites and signals stop', async () => {
  const {runChecks} = await import('../lib/affected/batches.mjs');
  const files = ['one', 'two', 'three'].map(name => 'scripts/tests/' + name + '.test.mjs');
  const checks = [{tool:'pnpm', args:['-C','packages/core','build']},
    {tool:'node', args:['--test', files[0]]},
    {tool:'node', args:['scripts/lib/affected/vitest.mjs','apps/desktop', files[1]]},
    {tool:'mvn', args:['-Dtest=example.First', 'test']},
    {tool:'node', args:['--test', files[2]]}];
  const execute = (failures, interrupted) => {
    const called = [];
    const failed = runChecks(checks, step => {
      const i = called.push(step) - 1;
      if (i === interrupted) return {status:null, signal:'SIGTERM'};
      return {status:failures.includes(i) ? 1 : 0};
    });
    return [failed, called.length];
  };
  assert.deepEqual(execute([]), [false, 5]);
  assert.deepEqual(execute([1,2,3]), [true, 5]);
  assert.deepEqual(execute([0]), [true, 1]);
  assert.deepEqual(execute([], 1), [true, 2]);
  assert.deepEqual(execute([2], 3), [true, 4]);
  for (const failure of [{error:Error('spawn'), status:null}, {status:2}]) {
    let attempted = 0;
    assert.equal(runChecks(checks.slice(1), () => { attempted++; return failure; }), true);
    assert.equal(attempted, 1);
  }
});

test('review an existing pinned runtime package in a new SDK importer without trusting new resolutions', t => {
  const root = sandbox(t);
  const git = (...args) => execFileSync('git', args, { cwd:root, windowsHide:true, encoding:'utf8' }).trim();
  const manifest='packages/plugin-sdk/package.json', lock='pnpm-lock.yaml';
  const header='lockfileVersion: \'9.0\'\nimporters:\n  packages/plugin-sdk:\n';
  const tail='    devDependencies:\n      vitest:\n        specifier: 4.1.11\n        version: 4.1.11\n\npackages:\n  semver@7.8.5:\n    resolution: {integrity: sha512-fixture}\n\nsnapshots:\n  semver@7.8.5: {}\n';
  const extra='    dependencies:\n      semver:\n        specifier: 7.8.5\n        version: 7.8.5\n';
  mkdirSync(join(root,'packages/plugin-sdk'),{recursive:true});
  writeFileSync(join(root,lock),header+tail);
  const primary={name:'@apicc/plugin-sdk',version:'0.1.0'};
  writeFileSync(join(root,manifest),JSON.stringify(primary));
  git('init','--quiet');git('add','.');
  git('-c','user.name=fixture','-c','user.email=fixture@example.test','commit','-qm','base');
  const base=git('rev-parse','HEAD');
  const inventory='scripts/tests/release-inventory.test.mjs';
  const controls=[inventory,'packages/plugin-sdk/tests/contracts.test.ts','packages/cli/tests/cli-package.test.ts',
    'packages/cli/tests/create-plugin.test.ts','packages/cli/tests/platform-artifact.test.ts','packages/cli/tests/main.test.ts'];
  for(const path of controls){mkdirSync(join(root,path,'..'),{recursive:true});writeFileSync(join(root,path),'');}
  const check=(text=header+extra+tail,version='7.8.5',reviewedInfrastructure,fields={},available=controls)=>{
    const json=JSON.stringify({...primary,dependencies:{semver:version},...fields});
    writeFileSync(join(root,manifest),json);writeFileSync(join(root,lock),text);
    return plan({root,base,changes:[lock,manifest],files:[manifest,lock,...available],allAffected:true,
      content:{[lock]:hash(text),[manifest]:hash(json)},reviewedInfrastructure});
  };
  const first=check();
  assert.ok(first.blocked.length>0 && first.reviewDigest);
  const approved=check(undefined,undefined,first.reviewDigest);
  assert.deepEqual([approved.gaps,approved.blocked],[[],[]]);
  assert.ok(commands(approved).some(line=>line.includes('cli-package.test.ts')));
  assert.ok(commands(approved).some(line=>line.includes('contracts.test.ts')));
  assert.ok(commands(approved).some(line=>line.includes(inventory)));
  // Reviewing a pinned importer does not waive the release checks on its manifest.
  const incomplete=check(undefined,undefined,first.reviewDigest,{},controls.filter(file=>file!==inventory));
  assert.ok(incomplete.gaps.some(gap=>gap.includes(inventory)));
  assert.ok(check(undefined,undefined,first.reviewDigest,{description:'changed'}).blocked.length);
  assert.ok(!check(header+extra+tail.replace('fixture','changed')).reviewDigest);
  assert.ok(!check(header+extra+tail,'^7.8.5').reviewDigest);
  assert.ok(!check(header+extra.replaceAll('7.8.5','7.9.0')+tail,'7.9.0').reviewDigest);
});

test('CI161: deployment review binds to the baseline, exact files and bytes and cannot unblock other infrastructure', () => {
  const changes = ['server/pom.xml','deploy/.env.example','deploy/docker-compose.yml','deploy/k8s/secret.yaml',
    'deploy/k8s/README.md','server/src/main/resources/application.yml'];
  const content = Object.fromEntries(changes.map(f => [f, hash(f)]));
  const opts = {allAffected:true, content, base:'a'.repeat(40)};
  const initial = analyze(changes, opts);
  assert.ok(initial.blocked.length);
  assert.match(initial.reviewDigest, /^[a-f0-9]{64}$/);
  const approved = {...opts, reviewedInfrastructure:initial.reviewDigest};
  const p = analyze(changes, approved);
  assert.deepEqual([p.blocked,p.gaps], [[],[]]);
  assert.ok(commands(p).some(c => c.startsWith('docker compose ') && c.endsWith('config --quiet')));
  assert.ok(commands(p).some(c => c.endsWith('test-compile')));
  assert.ok(commands(p).some(c => c.includes('EnterpriseIdentityTest')));
  for (const diff of [{base:'b'.repeat(40)}, {allAffected:false}, {quick:true}, ...['',null,hash('changed')].map(x =>
    ({content:{...content,'server/pom.xml':x}}))]) {
    assert.ok(analyze(changes, {...approved, ...diff}).blocked.length);
  }
  assert.ok(analyze(changes.slice(1), approved).blocked.length);
  for (const path of ['deploy/other', 'pnpm-lock.yaml', 'Dockerfile']) {
    assert.ok(analyze([...changes, path], approved).blocked.some(b => b.includes(path)));
  }
});

test('deployment review covers only the seven additional templates, with no automatic approval', () => {
  verifyDeploymentReview([]);
});

test('deployment review also binds the cluster workload, Compose preflight and both runtime overlays', () => {
  verifyDeploymentReview(['deploy/k8s/deployment.yaml','deploy/check-compose.mjs',
    'deploy/docker-compose.collaboration.yml','deploy/docker-compose.synchronization.yml']);
});

function verifyDeploymentReview(runtime) {
  const cluster=['configmap.yaml','ingress.yaml','network-policy.yaml','service.yaml'].map(f=>'deploy/k8s/'+f);
  const agent=['agent.env.example','bootstrap.yml','compose.yml'].map(f=>'deploy/runner-agent/'+f);
  const paths=[...cluster,...agent,...runtime], changes=[...paths,'deploy/docker-compose.yml'];
  const content=Object.fromEntries(changes.map(f=>[f,hash('candidate '+f)]));
  const opts={allAffected:true,base:'1'.repeat(40),content};
  const first=analyze(changes,opts);
  assert.ok(!first.reviewed && first.blocked.length);
  assert.equal(first.reviewDigest,hash(JSON.stringify([opts.base,[...changes].sort().map(f=>[f,content[f]])])));
  const approved={...opts,reviewedInfrastructure:first.reviewDigest};
  const full=analyze([...changes].reverse(),approved);
  assert.ok(full.reviewed);assert.deepEqual([full.blocked,full.gaps],[[],[]]);
  const checks=commands(full);
  assert.ok(checks.includes('node scripts/lib/affected/deployment.mjs'));
  assert.ok(checks.some(cmd=>cmd.startsWith('docker compose ') && cmd.endsWith('config --quiet')));
  const render=['normal','bootstrap'].map(mode=>'node scripts/lib/affected/runner-compose.mjs '+mode);
  assert.deepEqual(checks.filter(cmd=>cmd.includes('runner-compose.mjs')),render);
  for(const path of paths) {
    const pre=analyze([path],opts);
    assert.ok(pre.reviewDigest && !pre.reviewed && pre.blocked.some(b=>b.includes(path)));
    const single=analyze([path],{...opts,reviewedInfrastructure:pre.reviewDigest});
    assert.ok(single.reviewed);assert.deepEqual([single.blocked,single.gaps],[[],[]]);
    const expected=['scripts/tests/recovery-layout.test.mjs','scripts/tests/deployment-templates.test.mjs','scripts/tests/release-deployment.test.mjs'];
    if (path==='deploy/check-compose.mjs' || path.startsWith('deploy/docker-compose.')) expected.push('scripts/tests/f7g-acceptance.test.mjs');
    for(const test of expected) {
      assert.ok(single.tests[test]?.some(reason=>reason.includes(path)), path+' must select '+test);
      assert.ok(jobs(single).some(step=>step.tool==='node' && step.args[0]==='--test' && step.args.includes(test)));
    }
    assert.deepEqual(commands(single).filter(cmd=>cmd.includes('runner-compose.mjs')),agent.includes(path)?render:[]);
    for(const digest of [undefined,hash('other')]) {
      const stale=analyze(changes,{...approved,content:{...content,[path]:digest}});
      assert.ok(!stale.reviewed && stale.blocked.length);
    }
  }
  for(const override of [{base:'2'.repeat(40)},{allAffected:false},{quick:true},
    {files:files.filter(f=>f!==agent[0])}]) {
    const stale=analyze(changes,{...approved,...override});
    assert.ok(!stale.reviewed && stale.blocked.length);
  }
  assert.ok(!analyze(paths,approved).reviewed);
  for(const path of ['deploy/k8s/deployment.yml','deploy/k8s/deployment.yaml.bak','deploy/check-compose.js','deploy/docker-compose.collaboration.override.yml',
    'deploy/k8s/service.yml','deploy/k8s/service.yaml.bak',
    'deploy/runner-agent/.env','deploy/runner-agent/compose.override.yml','deploy/runner-agent/private/compose.yml']) {
    const mixed=analyze([...changes,path],{...approved,files:[...files,path],content:{...content,[path]:hash(path)}});
    assert.ok(!mixed.reviewDigest && !mixed.reviewed && mixed.blocked.some(b=>b.includes(path)));
  }
  const absent=analyze(changes,{...approved,files:files.filter(f=>f!=='scripts/tests/deployment-templates.test.mjs')});
  assert.ok(absent.gaps.some(g=>g.includes('deployment-templates.test.mjs')));
}

test('CI161: conditional schedule and CLI files get dedicated real server and image batches', async t => {
  const schedule = 'apps/runner-agent/tests/f7d-acceptance.test.ts', member = 'packages/cli/tests/f7e-acceptance.test.ts';
  const fixtures = [schedule, member], run = '22222222-1111-4000-8000-999999999999';
  for (const selected of [[schedule], [member], [...fixtures, 'apps/runner-agent/tests/e2e-server.test.ts', 'packages/cli/tests/e2e.test.ts']]) {
    const checks = jobs({...analyze(selected), id:run});
    const images = checks.filter(c => c.tool === 'docker' && c.args[0] === 'build');
    const jars = checks.filter(c => c.tool === 'mvn' && c.args.includes('-DskipTests') && c.args.includes('package'));
    assert.equal(images.length, 1);
    assert.equal(jars.length, 1);
    assert.ok(jars[0].args.includes(`-Dapicc.build.directory=../local/affected/acceptance/${run}/maven`));
    for (const file of fixtures.filter(f => selected.includes(f))) {
      const batches = checks.filter(c => c.args.includes(file));
      assert.equal(batches.length, 1);
      assert.deepEqual(batches[0].args.slice(2), [file]);
      assert.ok(checks.indexOf(images[0]) < checks.indexOf(batches[0]) && checks.indexOf(jars[0]) < checks.indexOf(batches[0]));
      assert.equal(batches[0].env.APICC_AFFECTED_ACCEPTANCE_IMAGE, images[0].args.at(-2));
    }
  }
  const service = analyze(['apps/runner-agent/tests/ui-service.mjs']);
  assert.deepEqual(service.gaps, []);
  assert.ok(service.tests[schedule] && service.tests[member]);
  const {acceptanceEnv} = await import('../lib/affected/acceptance.mjs');
  const dir = sandbox(t);
  const target = join(dir, 'local/affected/acceptance', run, 'maven');
  mkdirSync(target, {recursive:true});
  mkdirSync(join(dir, 'server/target'), {recursive:true});
  writeFileSync(join(dir, 'server/target/apitern-server-stale.jar'), 'wrong');
  assert.throws(() => acceptanceEnv(dir, schedule, 'image', run));
  writeFileSync(join(target, 'apitern-server-test.jar'), 'candidate');
  const first = acceptanceEnv(dir, schedule, 'image', run), second = acceptanceEnv(dir, member, 'image', run);
  assert.ok(first.APICC_F7D_ROOT && second.APICC_F7E_ROOT);
  assert.notEqual(first.APICC_F7D_ROOT, second.APICC_F7E_ROOT);
  assert.equal(first.APICC_F7D_HOLD_FOR_UI, '0');
  assert.equal(first.APICC_F7D_FINAL_FIX, '1');
  assert.equal(second.APICC_F7E_HOLD_FOR_UI, '0');
  assert.equal(second.APICC_F7D_RESUME_ROOT, '');
  assert.equal(readFileSync(second.APICC_F7E_JAR, 'utf8'), 'candidate');
  writeFileSync(join(target, 'apitern-server-stale.jar'), 'wrong');
  assert.throws(() => acceptanceEnv(dir, member, 'image', run));
});

test('CI161: standalone application settings require review and deployment docs cannot produce a pass', () => {
  const app = 'server/src/main/resources/application.yml', doc = 'deploy/k8s/README.md', secret = 'deploy/k8s/secret.yaml';
  const opts = {base:'b'.repeat(40), allAffected:true, content:{[app]:hash(app), [doc]:hash(doc), [secret]:hash(secret)}};
  for (const path of [app, secret]) {
    const before = analyze([path], opts);
    assert.ok(before.blocked.length && before.reviewDigest);
    const after = analyze([path], {...opts, reviewedInfrastructure:before.reviewDigest});
    assert.deepEqual(after.blocked, []);
    assert.ok(commands(after).some(c => c.includes('deployment.mjs')));
    assert.ok(!commands(after).some(c => c.includes('docker compose')));
  }
  const docs = analyze([doc], opts);
  assert.deepEqual([docs.blocked, docs.gaps, jobs(docs)], [[],[],[]]);
});

test('CI161: workspace creation policy selects the admin list, including server-only edits', () => {
  const p = analyze(['server/src/main/java/com/autumnharvestc/server/workspace/WorkspaceController.java']);
  assert.ok(p.tests['apps/admin-web/tests/views/WorkspacesView.test.ts']);
  assert.ok(p.tests['server/src/test/java/com/autumnharvestc/server/access/AdminFollowupTest.java']);
});

test('AllAffected covers every selected path once, with bounded commands and no full-suite fallback', () => {
  const ui = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 43);
  const java = files.filter(f => f.endsWith('.java') && isTest(f)).slice(0, 13);
  const paths = [...ui, ...java];
  assert.ok(analyze(paths, {quick:true, allAffected:true}).blocked.length);
  const p = analyze(paths, {allAffected:true});
  assert.deepEqual([p.blocked, p.gaps, p.pending], [[], [], {}]);
  assert.deepEqual(Object.keys(p.tests).sort(), paths.sort());
  const checks = jobs(p);
  const vitest = checks.filter(s => s.args[0] === 'scripts/lib/affected/vitest.mjs');
  assert.deepEqual(vitest.flatMap(s => s.args.slice(2)).sort(), ui.sort());
  assert.ok(vitest.every(s => s.args.length > 2 && s.args.length <= 42));
  const suites = checks.flatMap(s => s.args.filter(a => a.startsWith('-Dtest=')).map(a => a.slice(7).split(',')));
  assert.ok(suites.every(s => s.length && s.length <= 12));
  assert.deepEqual(suites.flat().sort(), java.map(f => f.slice('server/src/test/java/'.length, -5).replaceAll('/', '.')).sort());
  const allJava = files.filter(f => f.endsWith('.java') && isTest(f));
  assert.ok(analyze(allJava, {allAffected:true}).blocked.some(b => b.includes('Java 全套')));
  assert.ok(plan({root, files: ui, changes: ui, allAffected:true}).blocked.some(b => b.includes('全工作区')));
  assert.ok(analyze(['server/pom.xml'], {allAffected:true}).blocked.length);
});

test('CI157: Windows packaged source host lifecycle crosses the native and Electron script boundary', () => {
  for (const source of [
    'packages/execution/src/source-host/owned-process.cs', 'packages/execution/src/source-host/process.ts', 'packages/execution/src/source-host/tools.ts',
    'packages/execution/scripts/build-source-host-resources.mjs', desktop + '/scripts/smoke-dir.mjs',
    desktop + '/scripts/source-host-package-probe.mjs', desktop + '/scripts/source-host-package-probe.d.mts',
  ]) {
    const p = analyze([source]);
    assert.deepEqual(p.gaps, [], source);
    assert.ok(commands(p).some(cmd => cmd.includes(desktop + '/tests/source-host-package-probe.test.ts')), source);
    if (source.startsWith('packages/execution')) {
      assert.ok(commands(p).some(cmd => cmd.includes('packages/execution/tests/sourceHost/process.test.ts')), source);
    }
  }
});

test('CI156: Windows smoke entry points and cleanup select the lifecycle regression tests', () => {
  for (const script of ['dir.mjs', 'credentials.mjs', 'debug-loop.mjs', 'cleanup.mjs', 'cleanup.d.mts']) {
    const p = analyze([desktop + '/scripts/smoke-' + script]);
    assert.deepEqual(p.gaps, [], script);
    assert.ok(commands(p).some(cmd => cmd.includes(desktop + '/tests/smoke-dir.test.ts')), script);
  }
});

test('CI155: keep root snapshot consistency and notification polling in crowded Quick plans', () => {
  const refresh = desktop + '/tests/main/workspace-refresh.test.ts';
  const memory = desktop + '/tests/renderer/api/memory.test.ts';
  const execution = 'server/src/test/java/com/autumnharvestc/server/execution/';
  const notices = execution + 'ScheduleNotificationsTest.java';
  const polling = execution + 'ScheduleNotificationPollingTest.java';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f) && f !== refresh).slice(0, 42);
  for (const [source, targets] of [
    [desktop + '/src/main/ipc.ts', [refresh]],
    [desktop + '/src/main/tree.ts', [refresh, memory]],
    [desktop + '/src/shared/tree-dto.ts', [refresh, memory]],
    [desktop + '/src/renderer/src/api/memory.ts', [memory]],
    ['server/src/main/java/com/autumnharvestc/server/execution/notifications/NotificationTimer.java', [notices, polling]],
    [execution + 'ScheduleOccurrencesTest.java', [notices, polling]],
  ]) {
    const p = analyze([source, ...crowd], { quick:true });
    for (const target of targets) {
      assert.ok(p.tests[target], source + ' should prioritize ' + target);
      const expected = target.endsWith('.java') ? target.slice(execution.length, -5) : target;
      assert.ok(commands(p).some(cmd => cmd.includes(expected)), expected);
    }
    if (source.startsWith(desktop)) assert.ok(!p.tests[polling]);
  }
});

test('CI144: prioritize workflow IPC, live report publication and worker interruption boundaries in Quick', () => {
  const contract = desktop + '/tests/main/contract-ipc.test.ts';
  const publish = desktop + '/tests/main/online/ipc-online.test.ts';
  const sync = 'server/src/test/java/com/autumnharvestc/server/sync/';
  const lifecycle = sync + 'SyncScheduleLifecycleTest.java';
  const interrupt = sync + 'SyncCheckWorkerInterruptionTest.java';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f) && ![contract, publish].includes(f)).slice(0, 42);
  for (const [source, targets] of [
    [desktop + '/src/main/ipc.ts', [contract]],
    ['packages/core/src/report/evidence.ts', [publish]],
    ['server/src/main/java/com/autumnharvestc/server/sync/SyncCheckWorker.java', [interrupt, lifecycle]],
  ]) {
    const p = analyze([source, ...crowd], {quick:true});
    for (const target of targets) {
      assert.ok(p.tests[target], target);
      const expected = target.endsWith('.java') ? target.slice(sync.length, -5) : target;
      assert.ok(commands(p).some(cmd => cmd.includes(expected)), target);
    }
    if (!source.startsWith('server/')) assert.ok(!p.tests[lifecycle]);
  }
});

test('CI142: replay failures from the matched commit without inventing source links or broadening other batches', () => {
  const head = 'a'.repeat(40), other = 'b'.repeat(40);
  const failed = 'packages/cli/tests/mcp-review-fixes.test.ts';
  const observed = {heads:[head], failures:[failed], typeErrors:[], unresolved:[], coverage:{}};
  const info = feedback(observed, {head, status:'passed', passed:true, tests:{}, changes:[transfer, 'scripts/lib/affected/history.mjs', origin]});
  assert.deepEqual(info.omitted, [failed]);
  assert.deepEqual(info.corrections, {});
  const candidate = {head:other, base:head};
  const ciFailures = ciRetests(candidate, [info, info]);
  assert.deepEqual(ciFailures, [failed]);
  assert.deepEqual(ciRetests({head,base:other}, [info]), [failed]);
  assert.deepEqual(ciRetests({head:other,base:other}, [info]), []);
  for (const patch of [{compared:false}, {heads:[head,other]}, {reportStatus:'planned'}]) {
    assert.deepEqual(ciRetests(candidate, [{...info,...patch}]), []);
  }
  const p = analyze([transfer], {ciFailures});
  assert.ok(p.tests[failed].includes('CI 失败复验'));
  assert.ok(commands(p).some(cmd => cmd.includes(failed)));
  assert.ok(p.tests[transfer]);
  for (const changes of [[], ['docs/affected-verification.md']]) {
    assert.deepEqual(analyze(changes, {ciFailures}).tests, {});
  }
  assert.ok(analyze([transfer], {ciFailures:['packages/cli/tests/no-longer-here.test.ts']}).gaps.length);
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  const quick = analyze(crowd, {quick:true, ciFailures});
  assert.ok(quick.tests[failed]);
  assert.equal(Object.keys(quick.tests).length,16);
  const manual = analyze(crowd, {quick:true, ciFailures, extra:crowd.slice(0,16)});
  assert.ok(manual.deferredPriorities.includes(failed));
  assert.ok(manual.pending[failed]);
});

test('CI142: migrate the last matched feedback before any overwrite and invalidate cached success on new failures', t => {
  const home = sandbox(t), head = 'a'.repeat(40), base = 'b'.repeat(40), other = 'c'.repeat(40);
  const first = 'packages/cli/tests/mcp-review-fixes.test.ts';
  const second = 'packages/cli/tests/mcp-attachments.test.ts';
  const info = {heads:[head], compared:true, reportStatus:'passed', failures:[first]};
  const load = file => existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : undefined;
  const save = (file, data) => writeFileSync(file,JSON.stringify(data));
  const current = {head,base};
  const retests = () => loadCiRetests(home,current,load);
  save(join(home,'feedback.json'), info);
  assert.deepEqual(retests(), [first]);
  const key = historyKey({},retests());
  saveCiFeedback(home, {...info, failures:[second], reportStatus:'incomplete'}, load, save);
  assert.deepEqual(retests(), [second,first]);
  assert.notEqual(historyKey({},retests()), key);
  saveCiFeedback(home, {...info, heads:[other], failures:[transfer]}, load, save);
  saveCiFeedback(home, {heads:[head],compared:false,failures:[]}, load, save);
  assert.deepEqual(retests(), [second,first]);
  assert.deepEqual(loadCiRetests(home,{head:other,base},load), [transfer]);
  assert.deepEqual(loadCiRetests(home,{head:other,base:head},load), [transfer,second,first].sort());
});

test('CI142: keep both real upload and cancelled ticket checks for shared fixture and attachment edits in Quick', () => {
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  for (const source of ['packages/cli/tests/mcp-execution.fixture.ts', 'packages/core/src/http/preparedRequestFiles.ts']) {
    const p = analyze([source, ...crowd], {quick:true});
    for (const test of ['mcp-attachments', 'mcp-review-fixes']) {
      const file = 'packages/cli/tests/' + test + '.test.ts';
      assert.ok(p.tests[file]?.some(reason => reason.includes(source)), source + ' → ' + file);
      assert.ok(commands(p).some(cmd => cmd.includes(file)), file);
    }
  }
});

test('CI141: keep workflow publication, disk recovery and saved stress plan references in a crowded Quick', () => {
  const credentials = desktop + '/tests/main/execution-credentials.test.ts';
  const refresh = desktop + '/tests/renderer/stores/diskRefresh.test.ts';
  const scenarios = 'server/src/test/java/com/autumnharvestc/server/execution/StressScenarioAdmissionTest.java';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f) && f !== credentials).slice(0, 42);
  const changes = [
    'packages/core/src/workflow/validate.ts',
    desktop + '/src/renderer/src/stores/workflowDesign.ts',
    'server/src/main/java/com/autumnharvestc/server/access/WorkflowWriteGuard.java',
    ...crowd,
  ];
  const p = analyze(changes, {quick:true});
  for (const file of [credentials, refresh, scenarios]) {
    assert.ok(p.tests[file], file);
    assert.ok(commands(p).some(cmd => cmd.includes(file === scenarios ? 'StressScenarioAdmissionTest' : file)), file);
  }
  assert.equal(Object.keys(p.tests).length, 16);
  assert.ok(Object.keys(p.pending).length);

  // The previous batch filled all 16 slots by hand. Surface the displaced checks separately.
  const extra = crowd.slice(0, 16);
  const forced = analyze(changes, { quick:true, extra });
  assert.deepEqual(Object.keys(forced.tests).sort(), [...extra].sort());
  for (const file of [credentials, refresh, scenarios]) {
    assert.ok(forced.pending[file], file);
    assert.ok(forced.deferredPriorities?.includes(file), file);
  }
  assert.ok(!forced.deferredPriorities.includes(crowd[16]));
});

test('CI141: read GitHub Actions txt job logs from an extracted archive', t => {
  const dir = sandbox(t);
  const head = 'a'.repeat(40);
  writeFileSync(join(dir, '4_服务端测试.txt'), [
    '[command]git log -1 --format=%H', head,
    '[ERROR] Tests run: 7, Failures: 1 <<< FAILURE! -- in com.autumnharvestc.server.execution.StressScenarioAdmissionTest',
  ].join('\n'));
  const observed = evidence(dir, files);
  assert.deepEqual(observed.heads, [head]);
  assert.deepEqual(observed.failures, ['server/src/test/java/com/autumnharvestc/server/execution/StressScenarioAdmissionTest.java']);
});

test('CI173: replay only failing Node TAP locations, including escaped Windows paths in Actions logs', t => {
  const dir = sandbox(t);
  const member = 'scripts/tests/member-links.test.mjs';
  const other = 'scripts/tests/affected.test.mjs';
  const lines = [
    'ok 1 - passed', '  ---', "  location: '/home/repo/scripts/tests/pre-push-ci.test.mjs:4:2'", '  ...',
    'not ok 2 - Windows member links', '  ---', '  duration_ms: 4691', "  type: 'test'",
    "  location: 'D:\\\\a\\\\repo\\\\repo\\\\scripts\\\\tests\\\\member-links.test.mjs:19:1'",
    '  error: |-', "    location: '/home/repo/scripts/tests/pre-push-ci.test.mjs:3:1'",
    '    not ok 1 - copied output', '      ---', "      location: 'scripts/tests/pre-push-ci.test.mjs:3:1'",
    '      ...', '    FAIL scripts/tests/release-inventory.test.mjs', '  ...',
    'not ok 3 - no source', '  ---', '  ...', "  location: 'scripts/tests/pre-push-ci.test.mjs:3:1'",
    'not ok 4 - planned # TODO', '  ---', "  location: 'scripts/tests/pre-push-ci.test.mjs:3:1'", '  ...',
    'not ok 5 - no diagnostics', "  location: 'scripts/tests/pre-push-ci.test.mjs:3:1'",
    'not ok 6 - unrelated', '  ---', '  error: |-', "    location: 'scripts/tests/pre-push-ci.test.mjs:3:1'", '  ...',
  ];
  writeFileSync(join(dir, 'windows.txt'), lines.map(line => '2026-12-31T02:35:58.8781292Z ' + line).join('\r\n'));
  assert.deepEqual(evidence(dir, files).failures, [member]);
  writeFileSync(join(dir, 'linux.log'), [
    'not ok 1 - Linux', '  ---', "  location: 'file:///home/ci/work space/" + other + ":20:2'", '  ...',
    'not ok 2 - copied job', '  ---', "  location: 'scripts/tests/member-links.test.mjs:19:1'", '  ...',
    'not ok 3 - missing', '  ---', "  location: '/home/repo/scripts/tests/missing.test.mjs:5:1'", '  ...',
  ].join('\n'));
  const observed = evidence(dir, files);
  assert.deepEqual(observed.failures.sort(), [other, member]);
  assert.deepEqual(observed.unresolved, ['scripts/tests/missing.test.mjs']);
});

test('CI153: production renderer isolation runs for changes to shared Core and desktop entry points', () => {
  const bundle = desktop + '/tests/renderer/api/bundle-isolation.test.ts';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  for (const source of [
    'packages/core/src/domain/envChain.ts', 'packages/core/src/domain/executionSelection.ts',
    'packages/core/src/credentials/privateVariables.ts', 'packages/core/src/shared.ts',
    desktop + '/src/renderer/src/api/index.ts', desktop + '/vite.config.ts',
  ]) {
    const p = analyze([source, ...crowd], {quick:true});
    assert.ok(p.tests[bundle], source + ' did not select renderer isolation');
    assert.ok(commands(p).some(c => c.includes('vitest.mjs apps/desktop ') && c.includes(bundle)));
    assert.equal(Object.keys(p.tests).length, 16);
  }
});

test('CI151: keep workspace owner, summary and plan menu regressions in a crowded Quick', () => {
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f) && !f.endsWith('/collaboration.test.ts')).slice(0, 42);
  for (const [source, suite] of [
    ['main/online/session.ts', 'main/online/collaboration'],
    ['renderer/src/components/RunSummaryView.vue', 'renderer/components/RunView'],
    ['renderer/src/components/StressPanel.vue', 'renderer/components/localStressDraftPresentation'],
  ]) {
    const target = desktop + '/tests/' + suite + '.test.ts';
    const p = analyze([desktop + '/src/' + source, ...crowd], { quick: true });
    assert.ok(p.tests[target], target + ' was not selected');
    assert.ok(commands(p).some(c => c.includes('vitest.mjs apps/desktop ') && c.includes(target)));
    assert.equal(Object.keys(p.tests).length, 16);
    assert.ok(Object.keys(p.pending).length);
  }
});

test('CI149: prioritize the shared run identity projection even when the desktop selection is crowded', () => {
  const facts = desktop + '/tests/renderer/recordFacts.test.ts';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  const p = analyze([desktop + '/src/renderer/src/execution/recordFacts.ts', ...crowd], {quick:true});
  assert.ok(p.tests[facts], 'the projection test must run, not just appear among pending files');
  assert.ok(commands(p).some(c => c.includes('vitest.mjs apps/desktop ') && c.includes(facts)));
  assert.equal(Object.keys(p.tests).length, 16);
  assert.ok(Object.keys(p.pending).length);
});

test('CI139: a crowded Quick still exercises both response hosts when the shared console changes', () => {
  const component = desktop + '/src/renderer/src/components/';
  const workspace = desktop + '/tests/renderer/components/onlineWorkspace.test.ts';
  const app = desktop + '/tests/renderer/App.test.ts';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  for (const file of ['ProjectConsole.vue', 'online/OnlineProjectAssets.vue', 'ResponseViewer.vue']) {
    const p = analyze([component + file, ...crowd], {quick:true});
    assert.ok(p.tests[workspace], file);
    assert.ok(commands(p).some(c => c.includes('vitest.mjs apps/desktop ') && c.includes(workspace)));
    if (!file.startsWith('online/')) assert.ok(p.tests[app]);
    assert.equal(Object.keys(p.tests).length, 16);
    assert.ok(Object.keys(p.pending).length);
  }
});

test('CI146: crowded Quick covers schedule navigation, invalid stress drafts and Free history restoration', () => {
  const component = desktop + '/src/renderer/src/components/';
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  const p = analyze([
    component + 'online/OnlineRunRecordsHost.vue',
    component + 'online/OnlineStressPanel.vue',
    component + 'DebugHistory.vue',
    ...crowd,
  ], {quick: true});
  for (const file of ['App', 'components/OnlineSchedulesPanel', 'components/OnlineStressTrust', 'components/components']) {
    const target = desktop + '/tests/renderer/' + file + '.test.ts';
    assert.ok(p.tests[target], target);
    assert.ok(commands(p).some(c => c.includes('vitest.mjs apps/desktop ') && c.includes(target)), target);
  }
  assert.equal(Object.keys(p.tests).length, 16);
  assert.ok(Object.keys(p.pending).length);
});

test('CI146: shared stress editors keep both local and online draft checks in Quick', () => {
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  for (const editor of ['StressPlanConfig', 'StressLoadEditor']) {
    const p = analyze([desktop + '/src/renderer/src/components/' + editor + '.vue', ...crowd], {quick: true});
    for (const suite of ['OnlineStressTrust', 'localStressDraftPresentation']) {
      assert.ok(p.tests[desktop + '/tests/renderer/components/' + suite + '.test.ts'], editor + ' → ' + suite);
    }
  }
});

test('Quick promotes interactions through Vue owners without privileging unrelated selector strings', t => {
  const dir = sandbox(t);
  const child = desktop + '/src/Widget.vue', host = desktop + '/src/Host.vue';
  const interaction = desktop + '/tests/widgetHost.test.ts', unrelated = desktop + '/tests/another.test.ts';
  const crowd = Array.from({length:41}, (_,i) => desktop + '/tests/direct' + i + '.test.ts');
  const entries = {
    [child]: '<template><button data-testid="toggle"/></template>',
    [host]: '<script setup>import Widget from "./Widget.vue"</script><template><Widget/></template>',
    [interaction]: `import Host from '../src/Host.vue'; await wrapper.get('[data-testid="toggle"]').trigger('click');`,
    [unrelated]: `import Host from '../src/Host.vue'; await wrapper.get('[data-testid="other"]').trigger('click');`,
    ...Object.fromEntries(crowd.map(f => [f,''])),
  };
  for (const [file, body] of Object.entries(entries)) {
    mkdirSync(join(dir, file, '..'), {recursive:true});
    writeFileSync(join(dir,file), body);
  }
  const p = plan({root:dir, files:Object.keys(entries), changes:[child,...crowd], quick:true, extra:[crowd.at(-1)]});
  assert.ok(p.tests[interaction]);
  assert.ok(p.tests[crowd.at(-1)]);
  assert.ok(p.pending[unrelated]);
  assert.equal(Object.keys(p.tests).length, 16);
});

test('CI137: address changes keep the real CLI target-confirmation test in a crowded quick run', () => {
  const cliTarget = 'packages/cli/tests/stress-special-url.test.ts';
  const desktopTests = files.filter(f => f.startsWith(desktop + '/tests/') && isTest(f)).slice(0, 18);
  for (const file of ['request/address', 'request/materialize', 'stress/safety', 'stress/caseSession', 'runner/caseExecutor', 'http/client']) {
    const p = analyze(['packages/core/src/' + file + '.ts', ...desktopTests], { quick: true });
    assert.ok(p.tests[cliTarget], file + ' should run ' + cliTarget);
    assert.ok(commands(p).some(c => c.includes('vitest.mjs packages/cli ') && c.includes(cliTarget)));
    assert.ok(Object.keys(p.tests).length <= 16 && Object.keys(p.pending).length > 0);
  }
  assert.ok(!analyze([transfer]).tests[cliTarget]);
});

test('Core runtime checks include dependent builds and every Java boundary, but test edits do not regenerate', () => {
  const checks = commands(analyze(['packages/core/src/stress/dataAllocation.ts']));
  const index = end => checks.findIndex(c => c.endsWith(end));
  assert.ok(index('packages/core typecheck') >= 0);
  assert.ok(index('packages/core build') < index('packages/execution build'));
  assert.ok(index('packages/execution build') < index('check:java-input-schema'));
  assert.ok(index('check:java-sync-schema') >= 0);
  assert.ok(index('apps/collaboration-runtime build') < index('generate-java-boundary.mjs --check'));
  const test = commands(analyze(['packages/core/tests/stress/dataAllocation.test.ts']));
  assert.ok(test.includes('pnpm -C packages/core typecheck'));
  assert.ok(!test.some(c => c.includes('boundary') || c.includes('schema')));
});

test('Java uses exact test classes, never a bare Maven test invocation', () => {
  const java = files.find(f => f.endsWith('/StressFleetApiTest.java'));
  const checks = commands(analyze([java])).filter(c => c.startsWith('mvn '));
  assert.ok(checks.some(c => c.endsWith('test-compile')));
  assert.ok(checks.some(c => c.includes('-Dtest=com.autumnharvestc.server.execution.StressFleetApiTest')));
  assert.ok(checks.every(c => !c.endsWith(' test') || c.includes('-Dtest=')));
});

test('gaps, removed tests, ambiguous infrastructure and excessive selections fail closed', () => {
  assert.ok(analyze(['unmapped/file.go']).gaps.length);
  assert.ok(analyze(['pnpm-lock.yaml']).gaps.length);
  assert.ok(analyze([transfer], { files: files.filter(f => f !== transfer) }).gaps.length);
  assert.ok(analyze(files.filter(f => f.startsWith('server/') && isTest(f))).blocked.length);
  assert.ok(analyze(['AGENTS.md']).gaps.length === 0);
  assert.throws(() => analyze([transfer], { extra: ['../outside.test.ts'] }));
});

test('commits, staged rename, deletion and untracked names survive NUL parsing and snapshot invalidation', t => {
  const dir = sandbox(t);
  const git = (...args) => execFileSync('git', args, { cwd: dir, windowsHide: true });
  git('init', '-q', '-b', 'feature');
  git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.test');
  git('config', 'commit.gpgsign', 'false');
  for (const file of ['before.ts', 'gone.ts', 'commit.ts']) writeFileSync(join(dir, file), file);
  git('add', '.'); git('commit', '-qm', 'base');
  writeFileSync(join(dir, 'commit.ts'), 'change'); git('commit', '-qam', 'edit');
  renameSync(join(dir, 'before.ts'), join(dir, 'after.ts')); git('add', '-A');
  rmSync(join(dir, 'gone.ts'));
  writeFileSync(join(dir, '新 文件.ts'), '1');
  const a = snapshot(dir, 'HEAD~1');
  assert.deepEqual(a.changes, ['after.ts', 'before.ts', 'commit.ts', 'gone.ts', '新 文件.ts']);
  assert.deepEqual(delta(a, a, true), []);
  writeFileSync(join(dir, '新 文件.ts'), '2');
  const b = snapshot(dir, 'HEAD~1');
  assert.deepEqual(delta(b, a, true), ['新 文件.ts']);
  const before = {...process.env};
  try {
    process.env.VITEST_MAX_WORKERS = '8';
    process.env.APICC_AFFECTED_VITEST_WORKERS = '1';
    const serial = snapshot(dir, 'HEAD~1');
    delete process.env.APICC_AFFECTED_VITEST_WORKERS;
    const normal = snapshot(dir, 'HEAD~1');
    assert.notEqual(serial.environment, normal.environment);
    assert.deepEqual(delta(normal, serial, true), normal.changes);
  } finally {
    for (const name of ['VITEST_MAX_WORKERS', 'APICC_AFFECTED_VITEST_WORKERS']) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  }
  assert.deepEqual(delta(b, { ...a, environment: 'different' }, true), b.changes);
  assert.throws(() => snapshot(dir, '--help'));
});

test('relative imports, type imports, dynamic literals and deleted sources resolve transitively', t => {
  const dir = sandbox(t);
  const helper = desktop + '/tests/helper.ts';
  const file = desktop + '/tests/sample.test.ts';
  const old = desktop + '/src/old.ts';
  mkdirSync(join(dir, desktop, 'tests'), { recursive: true });
  writeFileSync(join(dir, helper), "import type { Item } from '../src/old.js';");
  writeFileSync(join(dir, file), "void import('./helper.js');");
  const p = plan({root:dir, files:[helper, file], changes:[old]});
  assert.ok(p.tests[file]);
  assert.deepEqual(p.gaps, []);
});

test('workflow asset mutation fixtures select the Java consumers', () => {
  for (const name of ['generate-asset-mutation-fixtures.mjs', 'asset-mutation-fixtures.json']) {
    const plan = analyze(['server/src/test/resources/' + name]);
    assert.ok(Object.keys(plan.tests).some(f => f.endsWith('/ScriptMutationRaceTest.java')));
    assert.ok(Object.keys(plan.tests).some(f => f.endsWith('/CollaborationPolicyTest.java')));
  }
});

test('CI132 regression: a shared Core helper changes both the Vitest producer and the Java consumer', () => {
  const p = analyze(['packages/core/tests/helpers/stressReport.ts']);
  assert.ok(p.tests['apps/collaboration-runtime/tests/parity.test.ts'].some(r => r.includes('collaboration/fixtures.ts')));
  assert.ok(Object.keys(p.tests).some(f => f.endsWith('/CollaborationRuntimeClientTest.java')));
  const q = analyze(['server/src/test/resources/collaboration-runtime-fixtures.json']);
  assert.ok(q.tests['apps/collaboration-runtime/tests/parity.test.ts']);
  assert.ok(commands(q).some(c => c.includes('CollaborationRuntimeClientTest')));
});

test('a broad impact only allows an explicitly incomplete bounded review with every omission recorded', () => {
  const changes = files.filter(f => f.startsWith('server/') && isTest(f));
  const p = analyze(changes, {quick:true,extra:[changes.at(-1)]});
  assert.ok(p.gaps.length && p.tests[changes.at(-1)]);
  assert.equal(Object.keys(p.tests).length, 4);
  assert.equal(Object.keys(p.pending).length, changes.length - 4);
  const mixed = analyze([transfer], {partial:[transfer],quick:true});
  assert.ok(mixed.blocked.length);
});

test('historical execution paths require the same suite, run and commit and only extend static selection', t => {
  const dir = sandbox(t);
  const observed = desktop + '/tests/renderer/stores/tabs.test.ts';
  const item = {version:1, test:observed, run:'run-a', head:'a'.repeat(40)};
  writeFileSync(join(dir,'coverage.json'), JSON.stringify({...item, sources:[origin, '../outside', 'https://example.test/token']}));
  const result = status => writeFileSync(join(dir,'result.json'), JSON.stringify({...item,status}));
  result('failed');
  assert.deepEqual(evidence(dir,files).coverage,{});
  writeFileSync(join(dir,'result.json'), JSON.stringify({...item, status:'passed', run:'stale'}));
  assert.deepEqual(evidence(dir,files).coverage,{});
  result('passed');
  const data = evidence(dir,files);
  assert.deepEqual(data.coverage[observed].sources, [origin]);
  const history = indexHistory(mergeHistory(null,data.coverage,{}));
  const p = analyze([origin],{history});
  assert.ok(p.tests[observed].some(r => r.startsWith('历史执行')));
  assert.ok(p.tests[transfer]);
});

test('CI log replay resolves package-local names, deduplicates TS failures and distinguishes Maven regressions', t => {
  const dir = sandbox(t);
  const head = 'b'.repeat(40);
  const lines = [
    'git log -1 --format=%H', '2026-12-14T01:02:03Z ' + head,
    '##[group]@apicc/collaboration-runtime@0.1.0 : test apps/collaboration-runtime',
    ' FAIL  tests/parity.test.ts > shares exact classes',
    'tests/renderer/components/stressTransfer.test.ts(166,64): error TS7006: Parameter',
    '[ERROR] Tests run: 53, Failures: 1 <<< FAILURE! -- in com.autumnharvestc.server.collaboration.runtime.CollaborationRuntimeClientTest',
  ];
  for (const f of ['linux.log', 'windows.log']) writeFileSync(join(dir,f),lines.join('\n'));
  const data = evidence(dir,files);
  const failed = 'apps/collaboration-runtime/tests/parity.test.ts';
  assert.deepEqual(data.heads,[head]);
  assert.equal(data.typeErrors.length,1);
  assert.equal(data.failures.length,2);
  const java = data.failures.find(f => f.endsWith('.java'));
  const report = {head,status:'passed',passed:true,tests:{[java]:['规则']},changes:[origin]};
  const info = feedback(data,report);
  assert.deepEqual(info.omitted,[failed]);
  assert.deepEqual(info.selected,[java]);
  const history = indexHistory(mergeHistory(null, {},info.corrections));
  assert.ok(analyze([origin], {history}).tests[failed].some(r => r.startsWith('历史CI')));
  assert.throws(() => feedback(data,{...report, head:'c'.repeat(40)}));
  assert.throws(() => feedback(data,{...report, passed:false}));
  const multi = {...report, changes:[origin,desktop+'/src/main/stress.ts']};
  assert.deepEqual(feedback(data,multi).corrections, {});
  assert.ok(feedback(data,multi,[origin]).corrections[failed]);
  assert.throws(() => feedback(data,multi,['unknown']));
});

test('pre-commit evidence needs the exact clean candidate, base and bytes', () => {
  const head = 'a'.repeat(40), base = 'b'.repeat(40), content = {[origin]:hash('original')};
  const report = {head:base, base, digest:hash(JSON.stringify(content))};
  const candidate = {head,base,content};
  assert.equal(bindCandidate(report,candidate,true,head).head,head);
  assert.equal(report.head,base);
  assert.throws(() => bindCandidate(report,candidate,false,head));
  assert.throws(() => bindCandidate(report,candidate,true,base));
  assert.throws(() => bindCandidate(report,{...candidate,base:head},true,head));
  assert.throws(() => bindCandidate(report,{...candidate,content:{[origin]:hash('changed')}},true,head));
});

test('CI139: completed capped Quick can attribute failures without becoming a successful baseline', () => {
  const head = 'b'.repeat(40);
  const crowd = files.filter(f => f.startsWith(desktop + '/tests/main/') && isTest(f)).slice(0, 42);
  const p = analyze([origin,...crowd], {quick:true});
  const checks = jobs(p);
  const report = {...p, head, status:'incomplete', passed:false, checks, results:checks.map(c=>({...c,code:0,signal:null}))};
  const ran = Object.keys(p.tests)[0], deferred = Object.keys(p.pending).at(-1);
  const omitted = 'scripts/tests/affected.test.mjs';
  const ci = {heads:[head], failures:[ran,deferred,omitted], typeErrors:['TS1234'], unresolved:[], coverage:{}};
  const info = feedback(ci,report,[origin]);
  assert.deepEqual(info.selected,[ran]);
  assert.deepEqual(info.pending,[deferred]);
  assert.deepEqual(info.omitted,[omitted]);
  assert.deepEqual(info.typeErrors,ci.typeErrors);
  assert.equal(report.passed,false);
  assert.equal(report.status,'incomplete');
  assert.deepEqual(Object.keys(info.corrections),[omitted]);
  assert.deepEqual(Object.keys(info.priorities),[deferred]);
  const history = indexHistory(mergeHistory(null, {},info.corrections,info.priorities));
  const next = analyze([origin,...crowd], {quick:true,history});
  assert.ok(next.tests[deferred].some(r => r.startsWith('历史CI 待验证')));
  assert.ok(next.tests[omitted].some(r => r.startsWith('历史CI 漏选')));
  assert.equal(Object.keys(next.tests).length,16);
  const multi = {...report,changes:[...report.changes, desktop+'/src/main/stress.ts']};
  assert.deepEqual(feedback(ci,multi).priorities,{});
  assert.deepEqual(feedback(ci,multi,[origin]).priorities,info.priorities);
  assert.throws(() => feedback(ci,multi,['unknown']));
  assert.throws(() => feedback(ci,{...report,head:'c'.repeat(40)}));
  for (const patch of [
    {status:'planned'}, {status:'failed'}, {status:'changed-during-run'}, {passed:true}, {blocked:['blocked']},
    {pending:{}}, {gaps:[...p.gaps,'缺少执行证据']}, {results:[]}, {results:report.results.slice(1)},
    {checks:checks.slice(0,-1), results:report.results.slice(0,-1)},
    ...[{code:1},{signal:'SIGTERM'},{error:'cannot start'},{args:[]}].map(bad=>({results:[{...report.results[0],...bad},...report.results.slice(1)]})),
  ]) assert.throws(() => feedback(ci,{...report,...patch}));
});

test('Quick feedback only accepts an actual limit split, including the smaller Java budget', () => {
  const head = 'a'.repeat(40);
  const ci = {heads:[head], failures:[], typeErrors:[], unresolved:[], coverage:{}};
  const java = files.filter(f => f.endsWith('.java') && isTest(f)).slice(0,13);
  const js = files.filter(f => f.startsWith(desktop+'/tests/') && isTest(f)).slice(0,41);
  const receipt = (all, count) => {
    const entries = all.map(f => [f,['直接修改']]);
    const tests = Object.fromEntries(entries.slice(0,count)), pending = Object.fromEntries(entries.slice(count));
    const p = {changes:all,modules:['server',desktop],tests,pending,blocked:[],gaps:[pendingGap(all.length-count)]};
    const checks = jobs(p);
    return {...p,head,status:'incomplete',passed:false,checks,results:checks.map(c=>({...c,code:0}))};
  };
  assert.throws(() => feedback(ci,receipt(js.slice(0,2),1)));
  assert.throws(() => feedback(ci,receipt(js.slice(0,40),16)));
  assert.throws(() => feedback(ci,receipt(js,15)));
  assert.throws(() => feedback(ci,receipt(java,3)));
  assert.throws(() => feedback(ci,receipt([...java,js[0]],4)));
  assert.equal(feedback(ci,receipt(java,4)).reportStatus,'incomplete');
  assert.equal(feedback(ci,receipt(js,16)).reportStatus,'incomplete');
});

test('real package and runner scripts keep the CI131 checks in effect', () => {
  const {scripts} = JSON.parse(readFileSync(join(root,desktop,'package.json'),'utf8'));
  assert.match(scripts.typecheck,/^tsc /);
  assert.match(scripts['typecheck:vue'],/^vue-tsc /);
  assert.match(scripts.build,/pnpm typecheck && pnpm typecheck:vue/);
  const config = JSON.parse(readFileSync(join(root,desktop,'tsconfig.json'),'utf8'));
  assert.ok(config.include.includes('tests') && config.compilerOptions.strict);
});

test('CI candidate replay covers schema migrations, controller routes and shared Vitest setup without silently running the package', () => {
  const p = analyze(['server/src/main/resources/schema.sql', 'server/src/main/java/com/autumnharvestc/server/execution/jobs/JobController.java']);
  assert.deepEqual(p.gaps, []);
  assert.ok(Object.keys(p.tests).some(f => f.endsWith('/MetadataDurabilityTest.java')));
  assert.ok(Object.keys(p.tests).some(f => f.endsWith('/ExecutionJobsApiTest.java')));
  const quick = analyze([desktop+'/vitest.config.ts'],{quick:true});
  assert.ok(quick.tests[desktop+'/tests/renderer/api/memory.test.ts']);
  assert.ok(Object.keys(quick.pending).length > 0 && quick.gaps.length);
});

test('one passed Java class cannot hide a missing, stale or wholly skipped sibling', t => {
  const dir = sandbox(t);
  const reports = join(dir, 'server/target/surefire-reports');
  mkdirSync(reports, {recursive:true});
  const write = (name, skipped) => writeFileSync(join(reports, 'TEST-'+name+'.xml'),
    '<testsuite name="'+name+'" tests="2" skipped="'+skipped+'" failures="0" errors="0">'+
    [1,2].map(i=>'<testcase name="m'+i+'" classname="'+name+'">'+(skipped?'<skipped/>':'')+'</testcase>').join('')+'</testsuite>');
  write('OneTest', 0);
  write('TwoTest', 2);
  const args = ['-Dtest=OneTest,TwoTest,ThreeTest'];
  assert.deepEqual(checkJavaReports(dir,args,0),['TwoTest','ThreeTest']);
  assert.equal(checkJavaReports(dir,args,Date.now()+5000).length,3);
});

test('independent stress loads connect the editor, execution deadline and Java admission tests', () => {
  const scene = desktop + '/tests/renderer/components/stressIndependent.test.ts';
  const admission = 'server/src/test/java/com/autumnharvestc/server/execution/StressScenarioAdmissionTest.java';
  for (const file of [
    desktop + '/src/renderer/src/components/StressSceneDrawer.vue',
    'packages/execution/src/host/stressDeadline.ts',
    'server/src/main/java/com/autumnharvestc/server/execution/jobs/StressPlanValidation.java',
  ]) {
    const report = analyze([file]);
    for (const test of [scene, admission, 'packages/execution/tests/stress.test.ts'])
      assert.ok(report.tests[test], file + ' should cover ' + test);
  }
});

test('Key phase changes select the complete lease, wire, desktop, and server path', () => {
  for (const file of ['packages/core/src/stress/keyBinding.ts', 'packages/core/src/stress/loadScheduler.ts',
    'packages/core/src/runner/caseExecutor.ts', 'packages/core/src/workflow/v2Runner.ts',
    'apps/desktop/src/shared/stressTrial.ts', 'packages/execution/src/contract/stress.ts']) {
    const report = analyze([file]);
    for (const hit of ['packages/core/tests/stress/keyPhases.test.ts', 'packages/core/tests/stress/keyBinding.test.ts',
      'packages/execution/tests/stressKeyPhases.test.ts', desktop + '/tests/renderer/components/stressKeyTrial.test.ts',
      'server/src/test/java/com/autumnharvestc/server/execution/StressScenarioAdmissionTest.java'])
      assert.ok(report.tests[hit], file + ' should cover ' + hit);
  }
});

test('script identity changes select runtime admission, Java job and delivered-task checks', () => {
  const p = analyze(['packages/core/src/sandbox/jsEngine.ts']);
  for (const hit of ['packages/execution/tests/contract.test.ts', 'packages/execution/tests/scheduled-jobs-contract.test.ts',
    'apps/desktop/tests/main/onlineScheduling.test.ts', 'server/src/test/java/com/autumnharvestc/server/execution/ExecutionJobsApiTest.java'])
    assert.ok(p.tests[hit], hit);
});

test('executable worker fixtures reach the real multi-process stress suite', () => {
  const p = analyze(['packages/execution/tests/fixtures/stress-worker.mjs']);
  assert.ok(p.tests['packages/execution/tests/stress.test.ts']);
});

test('Core manifest changes check browser exports and the actual OpenAPI consumer', () => {
  const result = analyze(['packages/core/package.json'], {quick:true});
  for (const path of ['packages/core/tests/contract/schemaEntry.test.ts', 'packages/core/tests/export/openapi.test.ts',
    'apps/desktop/tests/renderer/components/apiDesignCapture.test.ts']) {
    assert.ok(result.tests[path], path);
  }
  assert.ok(!result.gaps.some(message => message.includes('packages/core/package.json')));
});

test('select indicator assets cover sync and editor consumers without a JS import', () => {
  const result = analyze(['apps/desktop/src/renderer/src/styles/select-arrow.svg'], {quick:true});
  assert.ok(result.tests['apps/desktop/tests/renderer/components/sync/SyncPanel.test.ts']);
  assert.ok(result.tests['apps/desktop/tests/renderer/components/CasePanel.test.ts']);
});

test('CI163: verify device client exports and the sync write and rollback endpoints', () => {
  for (const [source, expected] of [
    ['packages/execution/package.json','packages/execution/tests/client/sessionActivity.test.ts'],
    ...['Controller','Service'].map(name => ['server/src/main/java/com/autumnharvestc/server/sync/SyncApplication'+name+'.java',
      'server/src/test/java/com/autumnharvestc/server/sync/SyncRollbackTest.java']),
  ]) {
    const p=analyze([source]);
    assert.deepEqual(p.gaps,[]);
    assert.ok(p.tests[expected],source);
  }
});

test('the sync subprocess fixture selects rollback, retention, check and schedule suites', () => {
  const p = analyze(['server/src/test/resources/sync-check-process.mjs']);
  for (const suite of ['SyncRetention', 'SyncRollback', 'SyncChecks', 'SyncScheduleLifecycle']) {
    assert.ok(p.tests['server/src/test/java/com/autumnharvestc/server/sync/' + suite + 'Test.java'], suite);
  }
  assert.deepEqual(p.gaps, []);
});

test('CI167: the test context budget exercises eviction and every failed notification or scheduler class', () => {
  const p = analyze(['server/src/test/resources/spring.properties']);
  const root = 'server/src/test/java/com/autumnharvestc/server/';
  const failed = ['NotificationChannelMetadata', 'ScheduleAdminMetadata', 'WebhookTransport',
    'ScheduleDisabledLifecycle', 'ScheduledRecovery', 'NotificationProbe', 'ExecutionRetention'];
  const group = [root+'TestContextRetentionTest.java',...failed.map(name=>root+'execution/'+name+'Test.java')];
  for (const path of group) assert.ok(p.tests[path],path);
  const scheduler = analyze(['server/src/main/java/com/autumnharvestc/server/execution/scheduling/ScheduleService.java']);
  assert.ok(scheduler.tests[root+'execution/ScheduleAdminMetadataTest.java']);
  assert.deepEqual(p.gaps, []);
  assert.deepEqual(p.blocked, []);
  const batches = jobs({...p,orderVersion:2}).filter(c=>c.tool==='mvn'&&c.args.some(a=>a.startsWith('-Dtest=')));
  assert.equal(batches.length,1);
  const batch=batches[0].args.find(a=>a.startsWith('-Dtest='));
  for(const path of group) assert.ok(batch.includes(path.split('/').at(-1).slice(0,-5)),path);
});

test('CI167: webhook cleanup is coupled to transport, the real channel probe and delivery', () => {
  const root = 'server/src/test/java/com/autumnharvestc/server/execution/';
  const guard = root+'notifications/WebhookCancellationTest.java';
  const transport = 'server/src/main/java/com/autumnharvestc/server/execution/notifications/ApacheWebhookTransport.java';
  for (const change of [transport,guard]) {
    const p = analyze([change]);
    assert.deepEqual(p.gaps, []);
    for (const path of [guard, ...['WebhookTransport','NotificationDelivery','NotificationProbe','ScheduleNotifications']
      .map(name=>root+name+'Test.java')]) assert.ok(p.tests[path],path);
  }
});

test('dependency shadow distinguishes type edges and value barrels without trimming history or explicit coverage',async t=>{
  const {compareImpact}=await import('../lib/affected/shadow.mjs');
  const root=mkdtempSync(join(tmpdir(),'apicc-impact-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const base='packages/core/tests/',model=base+'model.ts';
  mkdirSync(join(root,base),{recursive:true});
  writeFileSync(join(root,model),'export type Foo={}; export const val=1');
  const sources=[
    ["// @vitest-environment node\nimport type {Foo} from './model'; import {ok} from '@apitern/core';","type-only"],
    ["export type {Foo} from './model'","type-only"],
    ["import {type Foo, val} from './model'","runtime"],
    ["export * from './model'","star"],
    ["export {val as other} from './model'","named-export"],
    ["import type {Foo} from './model'; @Decorate class C {}","uncertain"],
    ["import('./model')","dynamic"],
    ["import './model'","side-effect"],
    ["import type {Foo} from './model'; export * from './model'","star"],
  ];
  const tests={},files=[model];
  for(const [n,[source]] of sources.entries()){
    const f=base+n+'.test.ts';files.push(f);writeFileSync(join(root,f),source);
    tests[f]=['依赖 '+model+' → '+f];
  }
  tests[files[1]].push('历史CI ← '+model,'手工补充');
  const check={tool:'pnpm',args:['-C','packages/core','typecheck']};
  const config='packages/core/tsconfig.json';
  files.push(config);
  writeFileSync(join(root,config),'{"include":["src","tests"]}');
  const shadow=compareImpact(root,files,tests,[check]);
  assert.deepEqual(shadow.retained,Object.keys(tests));
  for(const [i,[,expected]] of sources.entries())assert.equal(shadow.byTest[files[i+1]].paths[0].kind,expected);
  assert.equal(shadow.byTest[files[1]].protected.length,2);
  assert.deepEqual(shadow.review,[files[2]]);
  assert.deepEqual(compareImpact(root,files,tests,[]).review,[]);
  assert.deepEqual(compareImpact(root,files.slice(1),tests,[check]).review,[]);
  writeFileSync(join(root,config),'{"compilerOptions":{"emitDecoratorMetadata":true},"include":["src","tests"]}');
  assert.deepEqual(compareImpact(root,files,tests,[check]).review,[]);
});

test('Java shadow keeps Spring and reflective paths and diagnoses homonyms and comments by package',async t=>{
  const {compareImpact}=await import('../lib/affected/shadow.mjs');
  const root=mkdtempSync(join(tmpdir(),'apicc-java-impact-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const model='One.java';
  writeFileSync(join(root,model),'package a; public class One {}');
  const cases=[
    ['package b; // One','comment'],
    ['package b; import x.One; class T {One target;}','homonym'],
    ['package b; import a.*; class T {One target;}','wildcard'],
    ['package b; class T {Class z=Class.forName("a.One");}','reflective'],
    ['package b; @SpringBootTest class T {One target;}','framework'],
    ['package a; class T {One target;}','runtime'],
    ['package b; import a.One; class T {One target;}','runtime'],
    ['package b; import x.One; class T {a.One target;}','runtime'],
  ];
  const tests={};
  for(const [i,[source]] of cases.entries()){
    const f='C'+i+'Test.java';writeFileSync(join(root,f),source);
    tests[f]=['依赖 '+model+' → '+f];
  }
  const result=compareImpact(root,[model,...Object.keys(tests)],tests,[]);
  assert.deepEqual(result.retained,Object.keys(tests));
  for(const [i,[,expected]] of cases.entries())assert.equal(result.byTest['C'+i+'Test.java'].paths[0].kind,expected);
  assert.deepEqual(result.review,[]);
});


test('a standalone HTTPS fixture schedules the same single image preparation as SSH',()=>{
  for(const protocols of [['Https'],['Ssh'],['Https','Ssh']]){
    const files=protocols.map(s=>'packages/execution/tests/sourceHost/git'+s+'.test.ts');
    const steps=jobs({changes:files,tests:Object.fromEntries(files.map(f=>[f,[]])),modules:['packages/execution']});
    const pre=steps.filter(s=>s.args[0]==='scripts/prepare-git-fixture.mjs');
    assert.equal(pre.length,1);
    for(const file of files)assert.ok(steps.indexOf(pre[0])<steps.findIndex(s=>s.args.includes(file)));
  }
});


test('CI165 through 167 and three repair waves remain independently selectable across a zero source delta',async()=>{
  const {members,lookup,commandId,reconcile}=await import('../lib/affected/receipts.mjs');
  const {relatedFailures,repairChecks}=await import('../lib/affected/retests.mjs');
  const {proofPlan,decide}=await import('../lib/affected/proof-plan.mjs');
  const {safeCompare}=await import('../lib/affected/shadow.mjs');
  const java=name=>'server/src/test/java/com/autumnharvestc/server/'+name+'Test.java';
  const execution=names=>names.split(' ').map(n=>java('execution/'+n));
  const ci=['packages/cli/tests/cli-package.test.ts','apps/desktop/tests/renderer/App.test.ts',
    ...execution('ExecutionRetention NotificationChannelMetadata NotificationProbe ScheduleAdminMetadata ScheduleDisabledLifecycle ScheduledRecovery WebhookTransport')];
  const first=execution('AgentManagementApi AutomationSchedule ExecutionAgentLoad ExecutionConfig ExecutionDeploymentRestart ExecutionJobsApi ExecutionRetention NotificationChannelMetadata NotificationChannels NotificationDelivery NotificationProbe ProjectAssetsApi');
  const second=['store/MetadataDurability','store/ProjectRepo','store/TokenRepo','store/WorkspaceRepo',
    ...'SyncApply SyncCandidateDetail SyncCandidates SyncCheckBlockedPulse SyncCheckCancellation SyncCheckDatabaseClock SyncCheckFixtureTransport SyncCheckOwnershipBoundary'.split(' ').map(n=>'sync/'+n)].map(java);
  const acceptance=['apps/runner-agent/tests/e2e-server.test.ts','apps/runner-agent/tests/f7d-acceptance.test.ts',
    'apps/runner-agent/tests/f7f-acceptance.test.ts','packages/cli/tests/f7e-acceptance.test.ts'];
  const initial=[first,...acceptance.map(f=>[f]),second];
  const cli='packages/cli/tests/stress-subprocess.test.ts';
  const files=[...new Set([...ci,...initial.flat(),cli,java('core/Other'),'packages/core/tests/extra.test.ts'])];
  const input={root:process.cwd(),allAffected:true,files,changes:[],deliveryBaseline:{sha:'base'},ciFailures:ci};
  const direct=plan({...input,ciFailures:[],deliveryBaseline:undefined,allAffected:false,changes:[cli]});
  assert.deepEqual(Object.keys(direct.tests),[cli]);
  assert.deepEqual(relatedFailures([acceptance[1]]),[...acceptance].sort());
  for(const groups of [[],initial,[[cli]],[[acceptance[0]]]]){
    const localFailures=relatedFailures(groups.flat());
    const p=plan({...input,localFailures});
    const expected=[...new Set([...ci,...groups.flat(),...groups.some(g=>g.includes(acceptance[0]))?acceptance:[]])].sort();
    assert.deepEqual(Object.keys(p.tests).sort(),expected);
    assert.deepEqual(p.gaps,[]);
    const checks=jobs({...p,ciFailures:ci,orderVersion:3,workerPolicy:{schedule:'auto',ordinary:2},
      repair:{attempts:groups.map(files=>({grouped:true,files}))}});
    assert.deepEqual(checks.flatMap(members).sort(),expected);
    if(groups===initial)for(const batch of [first,second])assert.ok(checks.some(s=>members(s).join()===batch.join()));
    const keys=proofPlan({entries:{},identity:{}},checks);
    const report={checks,proofPlan:keys,ciFailures:ci,repair:{required:localFailures},limitations:[],
      tests:p.tests,results:[],reusedChecks:[]};
    const forced=report.forcedChecks=repairChecks(report);
    for(const f of expected)assert.equal(forced.filter(i=>members(checks[i]).includes(f)).length,1);
    const outputs=new Map(keys.map(k=>[k.index,{builtHash:'verified'}]));
    for(const i of forced){
      const eligible=decide(keys[i],outputs,[]);
      const reference={input:eligible.key,index:i,run:'historical',commandId:commandId(checks[i])};
      assert.equal(lookup(keys[i],checks[i],outputs,[reference],report).state,'execute');
      report.reusedChecks.push(reference);
    }
    assert.ok(reconcile(report).some(e=>e.includes('先验')));
    assert.ok(reconcile({...report,reusedChecks:[]}).some(e=>e.startsWith('未证测试')));
    const quick=plan({...input,localFailures,allAffected:false,quick:true,changes:[cli]});
    for(const f of expected)assert.ok(Object.hasOwn(quick.tests,f)||Object.hasOwn(quick.pending,f));
    assert.deepEqual(safeCompare(input.root,files,p.tests,checks).retained,expected);
    const missing=plan({...input,files:files.filter(f=>f!==ci[0])});
    assert.ok(missing.gaps.some(g=>g.includes(ci[0])));
  }
});


test('a shorter type-only edge cannot hide value propagation through an alias export',async t=>{
  const {compareImpact}=await import('../lib/affected/shadow.mjs');
  const root=mkdtempSync(join(tmpdir(),'apicc-impact-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const base='packages/core/tests/',model=base+'model.ts',barrel=base+'barrel.ts',file=base+'consumer.test.ts';
  const config='packages/core/tsconfig.json';
  mkdirSync(join(root,base),{recursive:true});
  writeFileSync(join(root,config),'{"include":["src","tests"]}');
  writeFileSync(join(root,model),'export type Foo={}; export const val=1;');
  writeFileSync(join(root,barrel),"export {val as alias} from './model';");
  writeFileSync(join(root,file),"import type {Foo} from './model';import {alias} from './barrel';");
  const files=[model,barrel,file,config];
  const result=compareImpact(root,files,{[file]:['依赖 '+model+' → '+file]},
    [{tool:'pnpm',args:['-C','packages/core','typecheck']}]);
  assert.deepEqual(result.review,[]);
  assert.deepEqual(result.byTest[file].alternate,[model,barrel,file]);
  assert.deepEqual(result.retained,[file]);
  const foreign='packages/bridge/reexport.ts';
  mkdirSync(join(root,'packages/bridge'));
  writeFileSync(join(root,foreign),"export {val as alias} from '../core/tests/model';");
  writeFileSync(join(root,file),"import type {Foo} from './model';import {alias} from '../../bridge/reexport';");
  const crossing=compareImpact(root,[...files,foreign],{[file]:['依赖 '+model+' → '+file]},
    [{tool:'pnpm',args:['-C','packages/core','typecheck']}]);
  assert.deepEqual(crossing.review,[]);
  assert.deepEqual(crossing.byTest[file].alternate,[model,foreign,file]);
});


test('conditional entry points retain browser, default, nested import, declarations and a deleted target together',async t=>{
  const {graph}=await import('../lib/affected/graph.mjs');
  const root=mkdtempSync(join(tmpdir(),'apicc-exports-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const pkg='packages/core', manifest=pkg+'/package.json',consumer='packages/cli/tests/consumer.test.ts';
  mkdirSync(join(root,pkg,'src'),{recursive:true});
  mkdirSync(join(root,'packages/cli/tests'),{recursive:true});
  writeFileSync(join(root,manifest),JSON.stringify({name:'@example/test',exports:{'.':{
    types:'./dist/contract.d.ts',node:{import:['./dist/node.js','./dist/removed.js']},
    browser:{default:'./dist/browser.js'},default:'./dist/default.js'}}}));
  writeFileSync(join(root,consumer),"const load=()=>import('@example/test');");
  const targets=['default','browser','contract','node','removed'].map(name=>pkg+'/src/'+name+'.ts');
  for(const file of targets.slice(0,-1))writeFileSync(join(root,file),'export const n=1;');
  const trace=graph(root,[...targets.slice(0,-1),manifest,consumer],targets);
  for(const file of targets)assert.ok(trace(file).has(consumer),file);
});


test('explicit additions enter the forced repair phase only while a failure is open',async()=>{
  const {repairChecks}=await import('../lib/affected/retests.mjs');
  const first='scripts/tests/affected.test.mjs',added='scripts/tests/requirements.test.mjs';
  const checks=[first,added].map(f=>({tool:'node',args:['--test',f]}));
  const report={checks,proofPlan:checks.map(()=>({dependencies:[]})),extra:[added],ciFailures:[],repair:{required:[]}};
  assert.deepEqual(repairChecks(report),[]);
  assert.deepEqual(repairChecks({...report,ciFailures:[first]}),[0,1]);
  assert.deepEqual(repairChecks({...report,repair:{required:[first]}}),[0,1]);
});


test('a stat-cache miss never hides working content, a partial index or an unclean delivery',async t=>{
  const {needsBinding}=await import('../lib/affected/history.mjs');
  assert.ok(needsBinding({schemaVersion:3,clean:true}));
  assert.ok(needsBinding({schemaVersion:2,clean:true}));
  assert.ok(needsBinding({clean:true,hidden:['x']}));
  assert.ok(needsBinding({clean:false,hidden:[]}));
  assert.equal(needsBinding({clean:true,hidden:[]}),false);
  const {fixture}=await import('./affected-fixture.mjs');
  const {root,other,file,code,git,put,execute}=fixture(t);
  const odd='docs/快照 有空格.md';
  const verbatim='docs/windows.raw';
  put(verbatim,'unmodified\r\n');
  put('.gitattributes','*.md text eol=crlf\n');
  put(odd,'a\n');
  git('add','.');git('commit','-qm','real file');
  git('config','core.autocrlf','true');
  put(odd,'a\r\n');
  assert.deepEqual(snapshot(root,'HEAD').changes,[]);
  // Force the same omission on filesystems which track subsecond time or
  // ctime. The verifier must not trust the stat cache even if status is empty.
  git('update-index','--assume-unchanged',other,odd);
  put(other,code.replace("'ok'","'no'"));
  put(odd,'b\r\n');
  assert.equal(git('status','--porcelain'),'');
  const snap=snapshot(root,'HEAD');
  assert.deepEqual(snap.changes,[other,odd].sort());
  assert.deepEqual(snap.hidden,[other,odd].sort());
  assert.throws(()=>bindCandidate({base:snap.base,digest:hash(JSON.stringify(snap.content))},
    snap,true,snap.head),/CI 候选/);
  const delivery=execute(['--base','HEAD','--all-affected','--explain'],{replaceBase:true});
  assert.equal(delivery.clean,false);
  assert.ok(delivery.tests[other]);
  rmSync(join(root,odd));
  assert.ok(snapshot(root,'HEAD').changes.includes(odd));
  put(odd,'b\r\n');
  git('update-index','--no-assume-unchanged',other,odd);
  put(file,code+'// staged');git('add',file);
  git('update-index','--assume-unchanged',file);
  put(file,code+'// edited');
  const partial=snapshot(root,'HEAD');
  assert.ok(partial.partial.includes(file));
  assert.ok(plan(partial).blocked.some(s=>s.includes(file)));
});
