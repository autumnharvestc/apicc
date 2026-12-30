import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { runStage } from '../ci-stage.mjs';
const packageTests = 'pnpm -r --workspace-concurrency=1 test --maxWorkers=2 --reporter=default --reporter=../../scripts/lib/affected/reporter.mjs';

const probe = 'const fs=require("node:fs"); fs.appendFileSync(process.argv[1], process.argv[2]+"\\n"); if(process.argv[3]==="fail") process.exit(7)';
function actualRunner(log, failAt = -1) {
  let count = 0;
  return async (file, args) => {
    const line = [file, ...args].join(' ');
    const result = spawnSync(process.execPath, ['-e', probe, log, line, count++ === failAt ? 'fail' : 'pass'], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`probe exit ${result.status}: ${result.stderr}`);
  };
}
async function withLog(run) {
  const dir = await mkdtemp(join(tmpdir(), 'apicc-ci88-stage-'));
  try { await run(join(dir, 'commands.log')); }
  finally {
    const resolved = resolve(dir);
    assert.ok(resolved.startsWith(resolve(tmpdir()) + sep));
    await rm(resolved, { recursive: true, force: true });
  }
}

test('Linux test starts from a frozen install and stops at the first failed command', async () => {
  await withLog(async log => {
    await assert.rejects(runStage('linux-test', { run: actualRunner(log, 1) }), /probe exit 7/);
    const seen = (await readFile(log, 'utf8')).trim().split(/\r?\n/);
    assert.equal(seen[0], 'pnpm install --frozen-lockfile');
    assert.equal(seen.length, 2);
  });
});

test('CI stage plans execute their required observable checks', async () => {
  const expected = {
    'linux-test': ['pnpm install --frozen-lockfile', 'pnpm -C packages/plugin-sdk typecheck', 'node --test scripts/tests/affected.test.mjs', 'node --test scripts/tests/package-rename.test.mjs',
      'node --test scripts/tests/acceptance-cleanup.test.mjs scripts/tests/acceptance-guards.test.mjs scripts/tests/acceptance-identity.test.mjs scripts/tests/acceptance-selection.test.mjs scripts/tests/acceptance-workspace.test.mjs',
      'node --test scripts/tests/deployment-templates.test.mjs scripts/tests/recovery-layout.test.mjs scripts/tests/release-deployment.test.mjs scripts/tests/materials-overlay.test.mjs',
      'node --test scripts/tests/affected-delivery.test.mjs scripts/tests/affected-receipts.test.mjs scripts/tests/affected-scheduling.test.mjs scripts/tests/affected-proofs.test.mjs scripts/tests/affected-metrics.test.mjs', 'docker build --pull -f Dockerfile.agent -t apicc-f7b-t11-agent:candidate .', packageTests],
    'linux-server': ['pnpm install --frozen-lockfile', 'node apps/collaboration-runtime/scripts/generate-java-boundary.mjs --check', 'mvn -s server/.mvn/settings.xml -f server/pom.xml test'],
    brand: ['node scripts/check-brand-neutral.mjs --self-check', 'node scripts/check-brand-neutral.mjs --include-untracked'],
    'windows-package': ['pnpm install --frozen-lockfile', 'node --test scripts/tests/release-inventory.test.mjs', 'node --test scripts/tests/member-links.test.mjs',
      'node --test scripts/tests/brand-assets.test.mjs scripts/tests/distribution-notices.test.mjs',
      'pnpm -C apps/desktop dist:dir',
      'pnpm -C apps/desktop exec vitest run tests/source-host-package-probe.test.ts tests/smoke-dir.test.ts --maxWorkers=2',
      'pnpm -C apps/desktop smoke:dir'],
    deployment: ['docker build --pull -t apitern-server:local .', 'docker build --pull -f Dockerfile.collaboration -t apitern-collaboration:local .', 'docker build --pull -f Dockerfile.agent -t apitern-runner-agent:local .', 'node scripts/smoke-runner-agent.mjs', 'node scripts/smoke-collaboration.mjs'],
  };
  for (const [stage, mustRun] of Object.entries(expected)) {
    await withLog(async log => {
      await runStage(stage, { run: actualRunner(log) });
      const seen = (await readFile(log, 'utf8')).trim().split(/\r?\n/);
      let previous = -1;
      for (const command of mustRun) {
        const index = seen.indexOf(command);
        assert.ok(index > previous, `${stage}: missing or out of order ${command}`);
        previous = index;
      }
    });
  }
});

test('unknown stage cannot pass', async () => {
  await assert.rejects(runStage('unknown'), /Unknown CI stage/);
});

test('fresh Linux consumers each prepare owned Git prerequisites and check the synchronization wire', async () => {
  for (const stage of ['linux-test', 'linux-server']) {
    const seen = [];
    await runStage(stage, { run: async (file, args) => { seen.push([file, ...args].join(' ')); } });
    const wire = seen.indexOf('pnpm -C packages/execution check:java-sync-schema');
    const fixture = seen.indexOf('node scripts/prepare-git-fixture.mjs');
    const tests = seen.findIndex(line => line === packageTests || line.startsWith('mvn '));
    assert.ok(wire >= 0 && wire < tests, `${stage}: synchronization wire must precede tests`);
    assert.ok(fixture >= 0 && fixture < tests, `${stage}: owned fixture preparation must precede tests`);
  }
  const seen = [];
  await runStage('deployment', { run: async (file, args) => { seen.push([file, ...args].join(' ')); } });
  assert.ok(seen.includes('node scripts/smoke-synchronization.mjs'));
});
