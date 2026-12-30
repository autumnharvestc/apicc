// These functions are serialized into the packaged Electron Node host. They
// must not capture imports from the source tree.
export function startProbeDeadline(onTimeout, now = () => performance.now()) {
  const controller = new AbortController();
  const startupMs = 30_000, executionMs = 15_000;
  let phase = 'startup';
  let end = now() + startupMs;
  const expire = () => {
    if (!phase) return;
    const expired = phase;
    phase = null;
    clearTimeout(timer);
    onTimeout(expired);
    controller.abort();
  };
  let timer = setTimeout(expire, startupMs);
  return {
    signal: controller.signal,
    started() {
      if (phase !== 'startup') return;
      // A blocked event loop can deliver pipe data before an overdue timer.
      const observed = now();
      if (observed >= end) return expire();
      clearTimeout(timer);
      phase = 'execution';
      end = observed + executionMs;
      timer = setTimeout(expire, executionMs);
    },
    assertInTime() {
      if (now() >= end) expire();
      if (controller.signal.aborted) throw Object.assign(new Error('SYNC_INTERRUPTED'), { code: 'SYNC_INTERRUPTED' });
    },
    dispose() { phase = null; clearTimeout(timer); },
  };
}

export function verifyDescendantExit(raw, check = pid => process.kill(pid, 0)) {
  const pid = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(pid) || pid > 0x7fffffff) {
    throw new Error('invalid descendant PID');
  }
  try { check(pid); }
  catch (error) {
    if (error.code === 'ESRCH') return pid;
    throw error;
  }
  throw new Error('descendant still alive');
}

// Every import resolves inside the package. No source node_modules or Docker.
async function probe(resources, privateRoot, createDeadline, verifyExit) {
  const assert = require('node:assert/strict'), path = require('node:path');
  const fs = require('node:fs/promises'), { createRequire, syncBuiltinESMExports } = require('node:module');
  const childProcess = require('node:child_process'), originalSpawn = childProcess.spawn;
  const start = performance.now(), events = [];
  let deadline;
  const record = (kind, facts = {}) => {
    if (events.length >= 16) return;
    const event = { ms: Math.round(performance.now() - start), kind, ...facts }; events.push(event);
    // Only finite lifecycle facts, never descriptors, environment or raw streams.
    console.log('PACKAGED_SOURCE_HOST_LIFECYCLE ' + JSON.stringify(event));
  };
  childProcess.spawn = function (...args) {
    const child = Reflect.apply(originalSpawn, this, args);
    if (path.basename(args[0]) !== 'owned-process.exe') return child;
    record('helper-spawn', { pid: Number.isInteger(child.pid) ? child.pid : null });
    let pending = '', parsing = true, batch = 0;
    child.stdout.on('data', bytes => {
      if (!parsing) return;
      batch++;
      pending += bytes.toString('utf8');
      if (pending.length > 65536) { pending = ''; parsing = false; record('observation-limit'); return; }
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
        try {
          const frame = JSON.parse(line);
          if (frame.kind === 'started') {
            record('started', { batch });
            deadline.started();
          }
          else if (frame.kind === 'collected') record('collected-frame', { batch, activeZero: frame.activeProcesses === 0, exitCode: Number.isInteger(frame.exitCode) ? frame.exitCode : null });
          else if (frame.kind === 'uncollected') record('uncollected-frame');
          else record('unexpected-frame');
        } catch { record('invalid-frame'); }
      }
    });
    child.on('error', () => record('helper-error'));
    child.on('exit', code => record('helper-exit', { code: Number.isInteger(code) ? code : null }));
    child.on('close', code => record('helper-close', { code: Number.isInteger(code) ? code : null }));
    const kill = child.kill;
    child.kill = function (...values) { record('kill-requested'); return Reflect.apply(kill, this, values); };
    return child;
  };
  syncBuiltinESMExports();
  let directory, ready, collectionUnknown = false, stage = 'entry';
  try {
    const local = createRequire(path.join(resources, 'app.asar', 'package.json'));
    const entry = local.resolve('@apitern/execution/source-host');
    assert.ok(entry.includes('app.asar'));
    const { runOwnedProcess } = local(path.join(path.dirname(entry), 'process.js'));
    const { probeSourceGitTools } = local(path.join(path.dirname(entry), 'tools.js'));
    stage = 'fixture'; directory = await fs.mkdtemp(path.join(privateRoot, 'packaged-source-'));
    const pidFile = path.join(directory, 'descendant.pid');
    const descendant = `const fs=require('node:fs'),file=${JSON.stringify(pidFile)};
      fs.writeFileSync(file+'.tmp',String(process.pid),{flag:'wx'});
      fs.renameSync(file+'.tmp',file);
      setInterval(()=>{},1000);`;
    const script = `const fs=require('node:fs'),file=${JSON.stringify(pidFile)};
      const child=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});
      child.once('error',()=>process.exit(1));
      child.once('exit',()=>process.exit(1));
      setInterval(()=>{if(fs.existsSync(file))process.exit(fs.readFileSync(file,'utf8')===String(child.pid)?0:1)},10);`;
    stage = 'owned-process';
    deadline = createDeadline(phase => record(phase + '-timeout', { pidPublished: require('node:fs').existsSync(pidFile) }));
    let result;
    try {
      result = await runOwnedProcess({ toolPath: process.execPath, args: ['-e', script], cwd: directory,
        env: { SystemRoot: process.env.SystemRoot, ELECTRON_RUN_AS_NODE: '1' }, maxOutputBytes: 16384, signal: deadline.signal });
      // Check only a successful return. Never mask a failed collection with a timeout.
      deadline.assertInTime();
    } finally { deadline.dispose(); }
    stage = 'descendant-state';
    assert.equal(result.collected, true); assert.equal(result.exitCode, 0);
    assert.deepEqual(events.filter(event => ['started','collected-frame'].includes(event.kind)).map(event => event.kind), ['started','collected-frame']);
    const pid = verifyExit(await fs.readFile(pidFile, 'utf8'));
    stage = 'missing-tool';
    await assert.rejects(probeSourceGitTools({ gitPath: path.join(directory, 'intentionally-missing-git.exe') }, new AbortController().signal, 'git-https', directory), { code: 'SYNC_TOOL_UNAVAILABLE' });
    ready = { entry, descendantPid: pid, descendantAlive: false, collected: result.collected, missingToolCode: 'SYNC_TOOL_UNAVAILABLE' };
  } catch (error) {
    const allowed = new Set(['SYNC_PROCESS_UNCOLLECTED', 'SYNC_PROCESS_HELPER_INVALID', 'SYNC_PROCESS_HELPER_UNAVAILABLE', 'SYNC_PROCESS_INPUT_LIMIT', 'SYNC_PROCESS_OUTPUT_LIMIT', 'SYNC_PROCESS_START_FAILED', 'SYNC_INTERRUPTED', 'SYNC_DISK_MONITOR_FAILED', 'SYNC_TOOL_UNAVAILABLE', 'ERR_ASSERTION', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ENOENT', 'EACCES', 'EPERM']);
    const code = allowed.has(error?.code) ? error.code : 'PACKAGED_SOURCE_HOST_PROBE_FAILED';
    collectionUnknown = code === 'SYNC_PROCESS_UNCOLLECTED' || stage === 'descendant-state';
    const observation = { code, stage, collectionUnknown, privateFixtureRetained: collectionUnknown && Boolean(directory), events };
    console.error('PACKAGED_SOURCE_HOST_FAILURE ' + JSON.stringify(observation));
    if (collectionUnknown && directory) {
      try { await fs.writeFile(path.join(directory, 'source-host-lifecycle.json'), JSON.stringify(observation) + '\n', { mode: 0o600, flag: 'wx' }); } catch { /* The same bounded evidence remains in the smoke log. */ }
    }
    throw Object.assign(new Error(code), { code });
  } finally {
    childProcess.spawn = originalSpawn; syncBuiltinESMExports();
    // The native helper owns collection. A sampled PID is only an observation;
    // unknown collection retains the fixture and must never guess a PID to kill.
    if (directory && !collectionUnknown) {
      await fs.rm(directory, { recursive: true, force: false, maxRetries: 3, retryDelay: 100 });
    }
  }
  console.log('PACKAGED_SOURCE_HOST_READY ' + JSON.stringify(ready));
}
export const packagedSourceHostProbe = (resources, privateRoot) => `(${probe.toString()})(${JSON.stringify(resources)},${JSON.stringify(privateRoot)},${startProbeDeadline.toString()},${verifyDescendantExit.toString()}).catch(error=>{console.error(error);process.exitCode=1});`;
