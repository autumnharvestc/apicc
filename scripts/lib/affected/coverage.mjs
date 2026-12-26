// This file runs inside an isolated Vitest worker. Never persist scripts, test values or URLs.
import { afterAll, expect } from 'vitest';
import { Session } from 'node:inspector';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve, join, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import {threadId} from 'node:worker_threads';
const begin=Date.now();

const root = resolve(process.cwd(), '../..');
function relativePath(file) {
  return relative(root, file).replaceAll('\\', '/');
}
function source(url) {
  if (!url.startsWith('file:') && !isAbsolute(url)) return;
  const absolute = url.startsWith('file:') ? fileURLToPath(url) : url.split('?')[0];
  const file = relativePath(absolute);
  if (!/^(apps|packages)\/[\w-]+\/(?:src|dist|tests)\//.test(file) || /\.test\.[cm]?[jt]s$/.test(file)) return;
  const path = file.replace('/dist/', '/src/').replace(/\.js$/, '.ts');
  if (existsSync(join(root, path))) return path;
  if (!file.includes('/dist/') && existsSync(absolute)) return file;
}

afterAll(async () => {
  const session = new Session();
  try {
    const test = relativePath(expect.getState().testPath);
    const id = createHash('sha256').update(test).digest('hex');
    session.connect();
    const post = method => new Promise((ok, fail) => session.post(method, (e, data) => e ? fail(e) : ok(data)));
    await post('Profiler.enable');
    const {result} = await post('Profiler.getBestEffortCoverage');
    const hits = new Set();
    for (const {url, functions} of result) {
      if (!functions.some(fn => fn.ranges.some(r => r.count > 0))) continue;
      const file = source(url);
      if (file) hits.add(file);
    }
    const out = join(root, 'local/affected/observations');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, id + '.json'), JSON.stringify({
      version:1, head:process.env.APICC_AFFECTED_HEAD, run:process.env.APICC_AFFECTED_RUN,
      node:process.version, pid:process.pid,thread:threadId,begin,end:Date.now(),test,sources:[...hits].sort(),
    }));
  } catch (error) {
    console.warn('[affected] 未取得执行覆盖', error.message);
  } finally { session.disconnect(); }
});
