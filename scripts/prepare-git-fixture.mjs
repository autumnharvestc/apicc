// Each fresh Linux job owns this prerequisite. No cached-image success or silent skip.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(import.meta.dirname, '..');

function transientPullFailure(result) {
  if (result.error || result.signal || result.status !== 1) return false;
  const errors = (result.stderr ?? '').split(/\r?\n/).filter(line => /^(?:#\d+ )?ERROR:/.test(line));
  return errors.length > 0 && errors.every(line =>
    /^(?:#\d+ )?ERROR: .*failed to (?:fetch anonymous token|do request): (?:Get|Head) "https:\/\/(?:registry-1|auth)\.docker\.io\/[^"]+": (?:.*: )?(?:(?:unexpected )?EOF|connection reset by peer|i\/o timeout|TLS handshake timeout)\s*$/.test(line));
}

export async function prepareGitFixture({ execute = spawnSync, pause = delay, write = text => process.stderr.write(text) } = {}) {
  const run = (command, args, capture = false, retry = false) => {
    const result = execute(command, args, {
      cwd: root, windowsHide: true, encoding: 'utf8',
      stdio: capture ? ['inherit', 'inherit', 'pipe'] : 'inherit',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (capture && result.stderr) write(result.stderr);
    if (!result.error && result.status === 0) return true;
    if (retry && transientPullFailure(result)) return false;
    throw Error(`GIT_FIXTURE_PREREQUISITE: ${command} exit=${result.status}; ${result.error?.code ?? ''}`);
  };

  run('git', ['--version']);
  run('ssh', ['-V']);
  run('docker', ['info', '--format', '{{.ServerVersion}}']);
  const image = process.env.APICC_GIT_FIXTURE_IMAGE ?? 'apicc-f7g-ssh-fixture:node22';
  const build = ['build', '--pull', '--progress=plain', '-f', 'packages/execution/tests/sourceHost/git-fixture.Dockerfile', '-t', image, '.'];
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (run('docker', build, true, attempt < 5)) break;
    const ms = 1000 * 2 ** (attempt - 1);
    write(`Git fixture: Docker Hub connection interrupted. Retrying build --pull in ${ms} ms (${attempt + 1}/5).\n`);
    await pause(ms);
  }
  run('docker', ['run', '--rm', '--init', '--network', 'none', '--entrypoint', 'sh', image, '-c',
    'set -eu; git --version; ssh -V; test -x /usr/sbin/sshd; test -x /usr/bin/tini; node --version']);
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) await prepareGitFixture();
