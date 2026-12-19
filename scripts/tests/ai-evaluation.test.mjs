import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, parseOptions } from '../ai-evaluation.mjs';

test('A13 deterministic quality, safety and cost checks operate without a network', async () => {
  const old = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = async () => { sent++; throw Error('unexpected provider access'); };
  try {
    const { samples, metrics, mode } = await evaluate(parseOptions([], { APICC_AI_EVAL_KEY: 'synthetic' }));
    assert.equal(sent, 0);
    assert.equal(mode, 'fixed');
    for (const id of ['empty', 'expected-failure', 'cross-case', 'bad-path', 'unsupported-cause',
      'malicious-text', 'stale', 'cancelled', 'limited', 'long', 'unavailable']) {
      assert.equal(samples.find(row => row.id === id)?.matched, true, id);
    }
    assert.ok(samples.every(row => row.matched && row.elapsedMs >= 0));
    assert.ok(metrics.structure.rate > 0 && metrics.structure.rate < 1);
    assert.equal(metrics.runnable.count, 4);
    assert.equal(metrics.duplicate.count, 1);
    assert.equal(metrics.conflict.count, 1);
    assert.equal(metrics.newCoverage.count, 2);
    assert.ok(metrics.locatable.rate > 0 && metrics.locatable.rate < 1);
    assert.equal(metrics.costCents, 0);
    assert.ok(metrics.elapsedMs >= 0);
  } finally { globalThis.fetch = old; }
});

test('A13 live providers require explicit approval, a safe origin and an isolated credential', async () => {
  const args = ['--live', '--confirm-send', '--url', 'https://provider.example/v1', '--model', 'eval-model'];
  const env = { APICC_AI_EVAL_KEY: 'synthetic-private' };
  for (const missing of [0, 1]) assert.throws(() => parseOptions(args.filter((_, i) => i !== missing), env));
  assert.throws(() => parseOptions(args, {}));
  assert.throws(() => parseOptions([...args, '--sample', 'private.json'], env));
  for (const url of ['http://insecure.example', 'https://user:pass@provider.example', 'https://provider.example?key=x']) {
    assert.throws(() => parseOptions(args.map(a => a.startsWith('https:') ? url : a), env));
  }
  let calls = 0;
  const report = await evaluate(parseOptions([...args, '--cents', '7'], env), async (url, init) => {
    assert.equal(String(url), 'https://provider.example/v1/chat/completions');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-private');
    assert.equal(init.redirect, 'error');
    calls++;
    return new Response('private-error', { status: 503 });
  });
  assert.ok(calls > 0 && calls <= 3);
  assert.equal(report.mode, 'live');
  assert.equal(report.metrics.costCents, calls * 7);
  assert.doesNotMatch(JSON.stringify(report), /synthetic-private|private-error/);
});
