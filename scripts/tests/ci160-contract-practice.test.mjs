import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { CollectionRunner, createProjectSnapshot, createDefaultRegistry, createEventBus, prepareCredentialBindings,
  encodeContractProjectFiles } from '../../packages/core/dist/index.js';
import { createPracticeCollection, revisePracticeCollection } from '../ci160-contract-practice.mjs';

test('QA01 all eight base cases use actual 200 echo responses, and one distinct failure is retained', async () => {
  const requests = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({ method: req.method, path: url.pathname, pageSize: url.searchParams.get('pageSize'),
      header: req.headers['x-qa-header'], cookie: req.headers.cookie, body });
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-QA-Mode': 'first' });
    res.end(JSON.stringify({ ok: true, item: url.pathname.slice(6), bytes: body.length }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const collection = createPracticeCollection();
    const project = { id: randomUUID(), name: 'CI160', variables: { fixtureOrigin: 'http://127.0.0.1:' + server.address().port },
      collections: [collection], models: [], components: [], environments: [], workflows: [], stressPolicy: {},
      globals: { query: [], headers: [], cookies: [], body: [] } };
    const saved = encodeContractProjectFiles(project).files;
    assert.equal(collection.apis.length, 8);
    assert.equal(new Set(collection.apis.map(a => a.cases[0].extractors[0].name)).size, 8);
    const runner = new CollectionRunner({ registry: createDefaultRegistry(), bus: createEventBus(),
      timeouts: { connectTimeoutMs: 2500, totalTimeoutMs: 5000 }, failFast: false });
    const report = await runner.run({ snapshot: createProjectSnapshot(project),
      credentialBindings: await prepareCredentialBindings({}, [], {}) }, collection.id);
    assert.equal(report.total, 9);
    assert.equal(report.passed, 8);
    assert.equal(report.failed, 1);
    assert.equal(report.cases.find(c => c.caseId === 'ci160-expected-failure')?.failureKind, 'assertion');
    assert.equal(requests.length, 9);
    for (const row of requests) {
      assert.equal(row.method, 'POST');
      assert.equal(row.pageSize, '2');
      assert.equal(row.header, '2');
      assert.equal(row.cookie, 'QA-count=qa-lab-count');
    }
    const body = kind => requests.find(r => r.path === '/echo/lab-' + kind + '/3').body;
    assert.equal(body('text').toString(), 'abcde');
    assert.equal(JSON.parse(body('graphql')).operationName, 'Search');
    assert.match(body('xml').toString(), /xmlns:o="urn:q"/);
    assert.equal(body('binary').length, 3);
    assert.match(body('multipart').toString(), /filename="sample.bin"/);
    assert.equal(JSON.parse(body('json')).nested.qty, 3);
    assert.equal(new URLSearchParams(body('urlencoded').toString()).get('amount'), '3');
    assert.equal(body('none').length, 0);
    assert.equal(JSON.parse(requests.find(r => r.path === '/echo/lab-negative/4').body).nested.qty, 4);
    assert.deepEqual(encodeContractProjectFiles(project).files, saved);
    for (const value of ['1', '5']) {
      const variable = structuredClone(project);
      for (const api of variable.collections[0].apis) api.contract.request.pathParams[0].value = value;
      const rerun = await runner.run({ snapshot: createProjectSnapshot(variable),
        credentialBindings: await prepareCredentialBindings({}, [], {}) }, collection.id);
      assert.equal(rerun.passed, 8);
      assert.equal(rerun.failed, 1);
      assert.equal(requests.slice(-9).filter(r => r.path.endsWith('/' + value)).length, 8);
    }
    assert.deepEqual(encodeContractProjectFiles(project).files, saved);
  } finally { server.close(); }
});

test('QA01 upgrade preserves contract IDs and unrelated cases, and is idempotent', () => {
  const fixture = createPracticeCollection();
  const unrelated = { ...fixture.apis[0].cases[0], id: 'user-case' };
  const original = fixture.apis[0];
  original.cases.push(unrelated);
  original.cases[0].assertions[0].expected = '201';
  original.cases[0].extractors = [{ id: 'bad', selector: { path: '$.orderId' } }];
  const upgraded = revisePracticeCollection(fixture);
  assert.deepEqual(upgraded.apis.map(a => a.contract.id), fixture.apis.map(a => a.contract.id));
  assert.equal(upgraded.apis[0].cases[0].assertions[0].expected, '200');
  const path = new RegExp(upgraded.apis[0].cases[0].assertions[1].expected);
  assert(path.test('lab-text/1') && !path.test('lab-text/0') && !path.test('lab-none/1'));
  assert.equal(upgraded.apis[0].cases[0].extractors[0].selector.path, '$.item');
  assert.deepEqual(upgraded.apis[0].cases[1], unrelated);
  assert.deepEqual(revisePracticeCollection(upgraded), upgraded);
  assert.throws(() => revisePracticeCollection({ ...fixture, id: randomUUID() }));
});
