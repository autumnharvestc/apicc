import { mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const privateSuites = new Map([
  ['apps/runner-agent/tests/f7d-acceptance.test.ts', 'F7D'],
  ['packages/cli/tests/f7e-acceptance.test.ts', 'F7E'],
]);

// Both suites start a private database, HTTPS server, Linux agent and synthetic users.
// Pin the artifacts built for this worktree and never resume a manual acceptance session.
export function acceptanceEnv(root, file, image, run) {
  if (typeof run !== 'string' || !/^[a-f0-9-]{36}$/.test(run)) throw Error('缺少本轮验收标识');
  const suite = privateSuites.get(file);
  if (!suite || !image) throw Error('需要独立的验收套件与代理镜像');
  const parent = join(root, 'local/affected/acceptance', run);
  const target = join(parent, 'maven');
  const jars = readdirSync(target).filter(f => /^apicc-server-.+\.jar$/.test(f));
  if (jars.length !== 1) throw Error('无法确认当前构建的服务端 JAR');
  const path = mkdtempSync(join(parent, suite + '-'));
  const jar = join(target, jars[0]);
  return {
    [`APICC_${suite}_ROOT`]:path,
    [`APICC_${suite}_JAR`]:jar,
    [`APICC_${suite}_IMAGE`]:image,
    [`APICC_${suite}_HOLD_FOR_UI`]:'0',
    APICC_F7D_RESUME_ROOT:'', APICC_F7D_READY_FAULT:'0', APICC_F7D_FINAL_FIX:'1',
  };
}
