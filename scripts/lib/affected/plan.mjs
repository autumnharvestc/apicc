import {orderChecks,isTestBatch,readsBuiltCore} from './batches.mjs';
import {javaCases} from './cases.mjs';
import {workload,chooseWorkers} from './workers.mjs';
import { privateSuites } from './acceptance.mjs';
import { graph, owner, processMembers } from './graph.mjs';
import { hash } from './git.mjs';
import { posix } from 'node:path';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { rules, deploymentTemplates, runnerTemplates } from './rules.mjs';
import { scopeReview } from './namespace.mjs';
import { sdkImporterReview } from './importer.mjs';
import { imageFiles,releaseReviewFiles } from './release-images.mjs';
export { rules };
export const pendingGap = count => '快速核查未执行 ' + count + ' 个文件，详见 pending';
const fileLimit = 40, javaLimit = 12;
export const exceedsLimit = files => files.length > fileLimit || files.filter(f => f.endsWith('.java')).length > javaLimit;

// Use the same cutoffs when scheduling and when checking an old Quick receipt.
export function deferredTests(ordered) {
  let count = 0, javaCount = 0;
  const pending = [];
  for (const file of ordered) {
    const java = file.endsWith('.java');
    if (count >= 16 || (java && javaCount >= 4)) {
      pending.push(file);
      continue;
    }
    count++;
    if (java) javaCount++;
  }
  return pending;
}

const sdk = 'packages/plugin-sdk', core = 'packages/core', execution = 'packages/execution';
const runtime = 'apps/collaboration-runtime', viewer = 'apps/share-viewer', desktop = 'apps/desktop';
const admin = 'apps/admin-web', cli = 'packages/cli', agent = 'apps/runner-agent';
const runnerE2e = agent + '/tests/e2e-server.test.ts', runnerF7f = agent + '/tests/f7f-acceptance.test.ts';
const isolated = file => privateSuites.has(file) || file === runnerE2e || file === runnerF7f;
const dependencies = new Map([
  [sdk, []], [core, [sdk]], [execution, [core]], [runtime, [execution]], [viewer, [core]],
  [agent, [execution]], [admin, [execution]], [desktop, [execution, viewer]], [cli, [execution]],
  ['server', [runtime, viewer]], ['scripts', []],
]);
export function isTest(file) {
  return /^scripts\/tests\/[^/]+\.test\.mjs$/.test(file) ||
    (/^(?:packages|apps)\/[^/]+\/tests\/.*\.test\.ts$/.test(file) && dependencies.has(owner(file))) ||
    /^server\/src\/test\/java\/.*(?:Test|Tests)\.java$/.test(file);
}

// A new sibling control can change what a host test clicks even if that test was not edited.
// This heuristic only reorders existing Vue dependency edges in a capped run.
function interactionPriorities(root, hosts, reserved) {
  const markers = new Map();
  const controls = file => {
    if (!markers.has(file)) {
      const text = readFileSync(join(root,file), 'utf8');
      const ids = [...text.matchAll(/\bdata-testid=["']([\w-]+)["']/g)].map(m => m[1]);
      markers.set(file, file.endsWith('.vue') || /\.(trigger|click|setValue)\s*\(/.test(text) ? new Set(ids) : new Set());
    }
    return markers.get(file);
  };
  const scores = [];
  for (const [test, views] of hosts) {
    if (reserved.has(test)) continue;
    const matched = [...controls(test)].filter(id => [...views].some(view => controls(view).has(id)));
    if (matched.length) scores.push({test, count:matched.length});
  }
  return scores.sort((a,b) => b.count - a.count || a.test.localeCompare(b.test, 'en')).slice(0,2);
}

const infrastructure = /^(?:pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|Dockerfile.*|server\/pom\.xml|deploy\/)/;
const deployment = new Set(['server/pom.xml', 'deploy/.env.example', 'deploy/docker-compose.yml','deploy/docker-compose.materials.yml',
  'deploy/k8s/secret.yaml', 'server/src/main/resources/application.yml', ...deploymentTemplates]);

// Project documentation can be read by packaged examples. Keep it in the plan.
export const documentation = f => /^(?:docs\/|LICENSE$|(?:[^/]+|deploy\/[^/]+\/README|server\/README)\.md$)/i.test(f);

export function plan({root, files, changes, base, content = {}, reviewedInfrastructure, extra = [], history = {}, ciFailures = [], localFailures=[], partial = [], quick = false, allAffected = false,reviewBatch = false,deliveryBaseline}) {
  const present = new Set(files);
  const importerTests = [sdk+'/tests/contracts.test.ts',cli+'/tests/cli-package.test.ts'];
  const importer = allAffected && !quick && base && importerTests.every(f=>present.has(f)) &&
    sdkImporterReview({root,base,changes,content});
  const batchReview=reviewBatch && !allAffected && !quick;
  const scopedTests=[...importerTests,'scripts/tests/package-rename.test.mjs','scripts/tests/release-inventory.test.mjs',
    cli+'/tests/platform-artifact.test.ts'];
  const migration=(allAffected||batchReview) && !quick && !importer && scopedTests.every(f=>present.has(f))
    && scopeReview({root,base,changes,content,files,allAffected});
  const tests = {};
  const quickPriority = new Set();
  const hosts = new Map();
  const modules = new Set();
  const gaps = [], blocked = partial.map(f => '暂存内容与工作区不一致 ' + f);
  if (allAffected && quick) blocked.push('-AllAffected 不能与 -Quick 同用');
  const skipped = [];
  const trace = graph(root, files, changes.filter(f => !isTest(f)));
  const add = (file, reason) => {
    if (!isTest(file) || !present.has(file)) throw Error('无效测试路径 ' + file);
    if (!/^[\w./-]+$/.test(file)) throw Error('不支持的测试路径 ' + file);
    (tests[file] ??= []).push(reason);
    modules.add(owner(file));
  };
  for (const file of changes) {
    if (documentation(file)) { skipped.push(file); continue; }
    const scope = owner(file);
    if (dependencies.has(scope)) modules.add(scope);
    if (isTest(file)) {
      if (present.has(file)) add(file, '直接修改');
      else gaps.push('测试已删除或改名，需核对替代覆盖 ' + file);
    }
    let hit = isTest(file);
    if (migration && file===migration.lock) {
      for (const test of scopedTests) add(test,'工作区改名保留依赖，复核起点 '+migration.source+' ← '+file);
      hit=true;
    }
    if (importer && (file === importer.lock || file === importer.manifest)) {
      for (const test of importerTests)
        add(test,'SDK 新增已锁定的 semver@'+importer.version+' 直接依赖 ← '+file);
      hit=true;
    }
    if (/\/(?:vitest\.config\.[cm]?ts|tests\/setup-memory-temp-roots\.ts)$/.test(file)) {
      for (const test of files) if (owner(test) === scope && isTest(test)) {
        add(test, '包级测试配置 ← ' + file);
        hit = true;
      }
    }
    if (!isTest(file)) for (const [test, chain] of trace(file)) if (isTest(test) && present.has(test)) {
      add(test, '依赖 ' + chain.join(' → '));
      if (quick && test.endsWith('.test.ts') && chain.length <= 3 && chain.slice(0,-1).every(f => f.endsWith('.vue'))) {
        if (!hosts.has(test)) hosts.set(test, new Set());
        for (const view of chain.slice(0,-1)) if (present.has(view)) hosts.get(test).add(view);
      }
      hit = true;
    }
    if (!isTest(file) && /\.(?:ts|vue|java|mjs)$/.test(file)) {
      const stem = posix.parse(file).name;
      const target = file.endsWith('.java') ? stem + 'Test.java' : stem + '.test.' + (scope === 'scripts' ? 'mjs' : 'ts');
      for (const test of files) if (owner(test) === scope && posix.basename(test) === target && isTest(test)) {
        add(test, '同名候选 ← ' + file);
        hit = true;
      }
    }
    for (const rule of rules) if ((!isTest(file) || rule.includeTest) && rule.pattern.test(file)) for (const test of rule.tests) {
      if (!present.has(test)) {
        gaps.push('规则缺少测试 ' + rule.name + ' → ' + test);
        continue;
      }
      add(test, '规则 ' + rule.name + ' ← ' + file);
      if (rule.quickPriority) quickPriority.add(test);
      hit = true;
    }
    for (const {test, kind} of history[file] ?? []) {
      if (present.has(test) && isTest(test)) {
        add(test, '历史' + kind + ' ← ' + file);
        hit = true;
      }
    }
    if (!hit) gaps.push('未识别关联测试 ' + file);
  }
  if (changes.length > skipped.length || (allAffected&&deliveryBaseline)) for (const file of ciFailures) {
    if (!present.has(file) || !isTest(file)) gaps.push('CI 失败用例已删除或改名，需核对替代覆盖 ' + file);
    else add(file, 'CI 失败复验');
  }
  for(const file of localFailures) {
    if(!present.has(file)||!isTest(file)) gaps.push('本地失败用例已删除或改名，需核对替代覆盖 '+file);
    else add(file,'本地失败复验');
  }
  for (const file of extra) add(file, '手工补充');
  const selected = Object.keys(tests).sort();
  const pending = {};
  const deferredPriorities = [];
  if (quick && !allAffected && exceedsLimit(selected)) {
    // Keep the full selection in the report. Do not turn a partial check into a reusable baseline.
    const reserved = new Set([...extra, ...ciFailures,...localFailures, ...quickPriority, ...selected.filter(f => tests[f].some(r => r.startsWith('历史CI')))]);
    for (const {test, count} of interactionPriorities(root, hosts, reserved)) {
      tests[test].push('交互优先 · 与变更组件或宿主共用 ' + count + ' 个控件标识');
    }
    const rank = file => Math.min(...tests[file].map(reason => {
      if (reason==='本地失败复验') return -1;
      if (/^手工/.test(reason)) return 0;
      if (reason === 'CI 失败复验') return 0.25;
      if (quickPriority.has(file)) return 0.5;
      if (/^历史CI/.test(reason)) return 0.6;
      if (/^交互优先/.test(reason)) return 0.75;
      if (/^直接/.test(reason)) return 1;
      if (/^同名/.test(reason)) return 2;
      if (/^规则/.test(reason)) return 3;
      if (/^包级/.test(reason)) return 20;
      if (/^历史/.test(reason)) return 5;
      return 1 + reason.split(' → ').length;
    }));
    for (const file of deferredTests(selected.sort((a,b) => rank(a) - rank(b)))) {
      if (reserved.has(file)) deferredPriorities.push(file);
      pending[file] = tests[file];
      delete tests[file];
    }
    gaps.push(pendingGap(Object.keys(pending).length));
  }
  const java = Object.keys(tests).filter(f => f.endsWith('.java'));
  if (java.length && java.length === files.filter(f => isTest(f) && f.endsWith('.java')).length) blocked.push('禁止自动运行 Java 全套');
  if (selected.length) {
    const workspace = files.filter(f => isTest(f) && f.endsWith('.test.ts'));
    if (workspace.length && workspace.every(f => Object.hasOwn(tests, f))) blocked.push('禁止自动运行全工作区测试');
  }
  const infra = changes.filter(f => deployment.has(f) || (infrastructure.test(f) && !skipped.includes(f))).sort();
  const reviewSet = importer ? [...infra,importer.manifest] : migration ? [...infra,...migration.manifests] : infra;
  const releaseInputs=(allAffected||batchReview)&&!quick&&base ? releaseReviewFiles(root,base,changes,present,content) : new Set();
  const reviewDigest = (allAffected||batchReview) && !quick && base && infra.length && infra.every(f => deployment.has(f) || f===importer?.lock || f===migration?.lock || releaseInputs.has(f)) &&
    reviewSet.every(f => present.has(f) && /^[a-f0-9]{64}$/.test(content[f]))
    ? hash(JSON.stringify([...(batchReview?['development']:[]),base, reviewSet.map(f => [f, content[f]])])) : undefined;
  const reviewed = !!reviewDigest && reviewedInfrastructure === reviewDigest;
  if (reviewedInfrastructure && !reviewed) blocked.push('基础设施复核摘要无效或不适用，请重新核对 '+(batchReview?'-Base '+base+' -ReviewBatch':'-AllAffected')+' -Explain');
  if (!reviewed) for (const file of infra) blocked.push('基础设施变更需单独评估 ' + file);
  return { changes, reviewDigest, reviewed, reviewBatch, modules: [...modules].sort(), tests, skipped, pending, deferredPriorities, gaps, blocked, allAffected, localFailures,
    processTests:processMembers(root,files,Object.keys(tests).filter(f=>workload(f)==='ordinary')) };
}

export function jobs(p,preparationOnly=false) {
  const category=file=>p.processTests?.includes(file)?'exclusive':workload(file);
  const result = [];
  const step = (tool, ...args) => result.push({ tool, args });
  const pnpm = (pkg, cmd) => step('pnpm', '-C', pkg, cmd);
  const changedImages=imageFiles.filter(name=>p.changes.includes(name));
  if(p.reviewed&&changedImages.length)step('node','scripts/lib/affected/release-images.mjs',...changedImages);
  if (p.reviewed && p.changes.some(f => deployment.has(f) && f !== 'server/pom.xml')) {
    step('node', 'scripts/lib/affected/deployment.mjs');
    if(p.changes.some(file=>['deploy/docker-compose.materials.yml','deploy/docker-compose.yml','deploy/.env.example'].includes(file))){
      result.push({tool:'docker',args:['compose','--env-file','deploy/.env.example','-f','deploy/docker-compose.yml',
        '-f','deploy/docker-compose.materials.yml','config','--quiet'],
        env:{APITERN_SERVER_ENV_FILE:'.env.example',APITERN_MASTER_KEY_FILE:'/review/unused-dummy-path'}});
      step('node','scripts/lib/affected/materials-compose.mjs');
    }
    if (p.changes.some(f => f === 'deploy/.env.example' || f === 'deploy/docker-compose.yml')) {
      result.push({tool:'docker', args:['compose','--env-file','deploy/.env.example','-f','deploy/docker-compose.yml','config','--quiet'],
        env:{APITERN_SERVER_ENV_FILE:'.env.example'}});
    }
    if (p.changes.some(f => runnerTemplates.includes(f))) {
      for (const mode of ['normal', 'bootstrap']) step('node', 'scripts/lib/affected/runner-compose.mjs', mode);
    }
  }
  const selected = Object.keys(p.tests).sort();
  const needsServer = selected.some(f => privateSuites.has(f));
  const collaborationProbe = selected.includes(runnerF7f);
  const touched = new Set(p.modules);
  if (needsServer) touched.add('server');
  const runtimeChange = p.changes.some(f => /^(packages\/(?:plugin-sdk|core|execution)|apps\/collaboration-runtime)\/(?!tests\/)/.test(f));
  const boundary = runtimeChange || touched.has('server') || collaborationProbe || p.changes.some(f => /-boundary\.json$/.test(f));
  const build = new Set();
  function need(pkg) {
    if (build.has(pkg)) return;
    for (const dep of dependencies.get(pkg)) need(dep);
    build.add(pkg);
  }
  for (const pkg of touched) {
    for (const dep of dependencies.get(pkg)) need(dep);
    if ([cli, admin, agent, viewer, runtime, execution, core].includes(pkg)) need(pkg);
  }
  if (readsBuiltCore(selected)) need(core);
  if (boundary) need(runtime);
  if (collaborationProbe) need(viewer);
  const gitFixture=selected.some(f =>
    (/(?:gitHttps|gitSsh|f7g-acceptance|SyncCheckFixtureTransportTest)\./.test(f) && !f.startsWith('scripts/')) ||
    (p.earlyGit && (f==='apps/collaboration-runtime/tests/sync-runtime.test.ts' ||
      /^packages\/execution\/tests\/sourceHost\/(?:fixtureTopology|process)\.test\.ts$/.test(f))));
  // The fixture pulls its own image, independent of all workspace outputs.
  // Retain the old position for historical reports reconstructed by feedback.
  if (gitFixture && p.earlyGit) step('node','scripts/prepare-git-fixture.mjs');
  for (const pkg of dependencies.keys()) {
    if (build.has(pkg)) pnpm(pkg, 'build');
    if (touched.has(pkg) && !['scripts', 'server', admin, viewer].includes(pkg)) pnpm(pkg, 'typecheck');
    if (touched.has(pkg) && pkg === desktop) pnpm(pkg, 'typecheck:vue');
    if (boundary && pkg === execution) {
      pnpm(pkg, 'check:java-input-schema');
      pnpm(pkg, 'check:java-sync-schema');
    }
    if (boundary && pkg === runtime) step('node', 'apps/collaboration-runtime/scripts/generate-java-boundary.mjs', '--check');
  }
  // Both runner probes import dist-electron in a child outside Vitest's TS loader.
  if (selected.includes(desktop + '/tests/main/online/execution.test.ts') ||
      selected.includes(runnerE2e) || collaborationProbe) pnpm(desktop, 'build:electron');
  const mvn = ['-s', 'server/.mvn/settings.xml', '-f', 'server/pom.xml'];
  if (needsServer) step('mvn', ...mvn, `-Dapicc.build.directory=../local/affected/acceptance/${p.id ?? 'preview'}/maven`, '-DskipTests', 'package');
  else if (touched.has('server')) step('mvn', ...mvn, 'test-compile');
  if (gitFixture && !p.earlyGit) {
    step('node', 'scripts/prepare-git-fixture.mjs');
  }
  // Keep each worktree's candidate separate from CI and manual acceptance images.
  const image = 'apitern-runner-agent:affected-' + hash(import.meta.dirname).slice(0, 12);
  if (needsServer || selected.includes(runnerE2e)) {
    step('docker', 'build', '-f', 'Dockerfile.agent', '-t', image, '.');
  }
  if(preparationOnly)return result;
  function testBatch(pkg, tests, originalWorkers) {
    if (pkg === 'scripts') {
      if(![2,3].includes(p.orderVersion)) step('node','--test',...tests);
      else {
        for(const group of [tests.filter(f=>f.endsWith('/requirements.test.mjs')), tests.filter(f=>!f.endsWith('/requirements.test.mjs'))]) {
          if(!group.length)continue;
          step('node','--test',...group);
          // Reports without a Node budget predate admission of inner file
          // processes. Reconstruct those commands without upgrading their key.
          if(p.orderVersion===3&&p.workerPolicy?.node) {
            const max=Math.min(group.length,p.workerPolicy.node);
            if(originalWorkers>max)p.blocked.push('原失败并发度高于当前限制，请按原运行条件复核');
            result.at(-1).env={APICC_NODE_TEST_CONCURRENCY:String(originalWorkers||max)};
          }
        }
      }
    }
    else if (pkg === 'server') {
      const classes = tests.map(t => t.slice('server/src/test/java/'.length, -5).replaceAll('/', '.'));
      step('mvn', ...mvn, '-Dtest=' + classes.join(','), '-Dsurefire.failIfNoSpecifiedTests=true', 'test');
    } else {
      const env = {};
      if(p.orderVersion===3) {
        const groups=new Set(tests.map(category));
        const group=groups.size===1?category(tests[0]):'exclusive';
        const max=chooseWorkers(group,p.workerPolicy);
        if(originalWorkers>max)p.blocked.push('原失败并发度高于当前限制，请按原运行条件复核');
        env.APICC_BATCH_WORKERS=String(originalWorkers||max);
        env.APICC_BATCH_GROUP=group;
      }
      if (tests.includes(runnerE2e)) {
        env.APICC_RUNNER_E2E_IMAGE = image;
        env.APICC_RUNNER_E2E_JAR = '';
        env.APICC_RUNNER_E2E_HOLD_FOR_UI = '0';
      }
      if (privateSuites.has(tests[0])) env.APICC_AFFECTED_ACCEPTANCE_IMAGE = image;
      if (tests.includes(runnerF7f)) env.APICC_F7F_JAR = '';
      const args = ['scripts/lib/affected/vitest.mjs', pkg, ...tests];
      if (Object.keys(env).length) result.push({ tool: 'node', args, env });
      else step('node', ...args);
    }
  }
  for (const pkg of dependencies.keys()) {
    const tests = selected.filter(f => owner(f) === pkg && !isolated(f));
    const limit = pkg === 'server' ? javaLimit : fileLimit;
    // An ordinary failure may be localized to a single file. Unknown
    // failures (including JVM cohorts) retain the original batch and order.
    const repairs=p.repair?.attempts??[];
    const remaining=new Set(tests);
    for(const a of [...repairs].sort((a,b)=>Number(b.grouped)-Number(a.grouped))) {
      const files=a.files.filter(f=>remaining.has(f));
      if(!files.length)continue;
      if(a.grouped&&files.length!==a.files.length)
        p.blocked.push('复验组成员缺失或相互重叠，请核对原批次 '+a.run);
      // A localized Node failure may contain fewer files than the original
      // allocation. Keep opaque cohorts and every other runner intact.
      const known=pkg==='scripts'&&!a.grouped&&p.workerPolicy?.node;
      testBatch(pkg,files,known?Math.min(files.length,a.workers??1,p.workerPolicy.node):a.workers);
      for(const f of files)remaining.delete(f);
    }
    const rest=[...remaining];
    const groups=new Map();
    for(const f of rest) {
      const group=Array.isArray(p.adapters)&&p.adapters.includes(f)&&p.workerPolicy.schedule!=='serial'?'closed':
        p.orderVersion===3&&p.workerPolicy.schedule!=='serial'&&f.endsWith('.test.ts')?category(f):'default';
      if(!groups.has(group))groups.set(group,[]);
      groups.get(group).push(f);
    }
    for(const batch of groups.values())
      for(let i=0;i<batch.length;i+=limit)testBatch(pkg,batch.slice(i,i+limit));
    for (const file of selected) if (owner(file) === pkg && isolated(file)) testBatch(pkg, [file]);
  }
  if(![1,2,3].includes(p.orderVersion))return result;
  const ordered=orderChecks(result,p);
  if(p.orderVersion!==3||!(p.localFailures?.length||p.ciFailures?.length))return ordered;
  // Reuse the real prerequisite builder for each repair batch. Do not turn
  // every preceding exclusive setup (Docker, JAR, git) into a dependency.
  const selectedFirst=new Set([...(p.localFailures??[]),...(p.ciFailures??[])]);
  const front=new Set();
  for(const step of ordered.filter(isTestBatch)){
    const java=step.args.find(a=>a.startsWith('-Dtest='));
    const files=java?java.slice(7).split(',').map(n=>'server/src/test/java/'+n.replaceAll('.','/')+'.java'):
      step.args.slice(step.args[0]==='--test'?1:2);
    if(!files.some(f=>selectedFirst.has(f)||p.tests[f]?.includes('手工补充')))continue;
    const module=owner(files[0]);
    if(module==='scripts' && readsBuiltCore(files)) {
      for (const prerequisite of ordered) {
        const [flag, pkg, target] = prerequisite.args;
        if (prerequisite.tool==='pnpm' && flag==='-C' && [sdk,core].includes(pkg) && target==='build') front.add(prerequisite);
      }
    } else if(module!=='scripts') {
      const needs=jobs({...p,modules:[module],tests:Object.fromEntries(files.map(f=>[f,[]]))},true);
      for(const req of needs) {
        const match=ordered.find(s=>!isTestBatch(s)&&s.tool===req.tool&&
          (JSON.stringify(s.args)===JSON.stringify(req.args)||
            s.tool==='mvn'&&req.args.at(-1)==='test-compile'&&s.args.at(-1)==='package'));
        // A changed setup convention must fail conservatively, never lose a gate.
        if(!match)return ordered;
        front.add(match);
      }
    }
    front.add(step);
  }
  return [...front,...ordered.filter(s=>!front.has(s))];
}

// Surefire's failIfNoSpecifiedTests does not catch one unresolved class in a list of several.
export function checkJavaReports(root, args, started, counts=[], exit=0) {
  const classes = args.find(a => a.startsWith('-Dtest='))?.slice(7).split(',') ?? [];
  return classes.filter(name => {
    const path = join(root, 'server/target/surefire-reports', 'TEST-' + name + '.xml');
    const stat = statSync(path, {throwIfNoEntry:false});
    if (!stat || stat.mtimeMs < started) return true;
    const xml=readFileSync(path,'utf8');
    const tag = xml.match(/<testsuite\b[^>]+>/)?.[0] ?? '';
    const count = attr => Number(tag.match(new RegExp('\\b' + attr + '="(\\d+)"'))?.[1]);
    const tests=count('tests'),skipped=count('skipped'),failed=count('errors')+count('failures');
    if(!tag.includes('name="' + name + '"') || !(tests>skipped) || !(failed>=0&&failed<=tests-skipped))return true;
    const cases=javaCases(xml,name);
    if(cases.failedCases.length+cases.containerFailures!==failed||cases.passedCases.length!==tests-skipped-failed)return true;
    counts.push({file:'server/src/test/java/'+name.replaceAll('.','/')+'.java',tests,passed:tests-skipped-failed,skipped,failed,...cases});
    return failed!==0&&exit!==1;
  });
}
