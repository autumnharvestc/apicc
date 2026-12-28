import { expect, it } from 'vitest';
import {
  createExecutionEvidenceCollector, createPluginRegistry, createProjectSnapshot,
  prepareTestData, resolveSuitePlan, SuiteRunner, suiteToRunResult,
  type SuiteRerun,
} from '../../src/index.js';
import type { RunResult } from '../../src/report/types.js';
import { projectPublication } from '../../src/collaboration/projection.js';
import { PublicationInputSchema, PublicArtifactDtoSchema, RunReportInputWireSchema } from '../../src/collaboration/shared.js';
import type { PublicationInput } from '../../src/collaboration/types.js';
import { createContractExecutionProject, contractExecutionIds as ids } from '../helpers/contractExecutionFixtures.js';
import { archiveInput, policy } from './fixtures.js';

const suiteId = '10000000-0000-4000-8000-000000000091';
const datasetId = '10000000-0000-4000-8000-000000000090';
const entryId = '10000000-0000-4000-8000-000000000092';

async function exercise(axis: 'suite' | 'case') {
  const project = createContractExecutionProject('http://suite.test');
  const folder = project.collections[0]!.folders[0]!.folders[0]!;
  folder.preOperations = []; folder.postOperations = [];
  const asset = folder.apis[0]!;
  asset.contract.request = {
    protocol: 'http', method: 'GET', baseUrl: 'http://suite.test', path: '/{{value}}',
    pathParams: [], query: [], headers: [], cookies: [], auth: { kind: 'none' }, body: { kind: 'none' },
  };
  asset.cases[0]!.preOperations = [];
  if (axis === 'case') asset.cases[0]!.dataDriver = { kind: 'dataset', datasetId };
  project.datasets = [{ formatVersion: 1, id: datasetId, name: 'rows', columns: ['value'], rows: [{ value: 'one' }, { value: 'two' }] }];
  project.suites = [{ formatVersion: 1, id: suiteId, name: 'suite', tags: [], failFast: false,
    reporters: ['json'], ...(axis === 'suite' ? { datasetId } : {}),
    selection: { kind: 'explicit', entries: [{
      kind: 'case', id: entryId, collectionId: ids.collection, folderIds: [ids.outerFolder, ids.innerFolder],
      apiId: ids.contract, caseId: ids.case,
    }] },
  }];
  const snapshot = createProjectSnapshot(project);
  const requests: string[] = [];
  const registry = createPluginRegistry();
  registry.registerProtocol({ name: 'fixture', canHandle: () => true, async execute(request) {
    requests.push(new URL(request.url).pathname);
    return { status: 200, headers: {}, timeMs: 0, bodyText: '' };
  } });
  async function run(rerun?: SuiteRerun) {
    const plan = resolveSuitePlan(snapshot, suiteId, { rerun });
    const preparedTestData = await prepareTestData(snapshot, plan.selections, { workspaceRoot: process.cwd() });
    const collector = createExecutionEvidenceCollector({
      projectId: project.id, definitionRevision: snapshot.definitionRevision, environmentId: plan.environmentId,
      dataDigest: preparedTestData.digest, datasetId: plan.datasetId,
    }, []);
    const result = await new SuiteRunner({ registry }).run({
      snapshot, preparedTestData, credentialBindings: { versions: {}, resolve() { throw new Error('Unexpected credential'); } },
    }, plan, { observeCaseExecution: collector.observe, observeContainerConsole: collector.observeContainerConsole });
    const report = collector.projectRun(suiteToRunResult(result));
    expect(report.suite?.verdict).toBe('passed');
    return report;
  }
  const original = await run(), suite = original.suite!;
  const entry = suite.entries!.find(row => row.suiteRow === (axis === 'suite' ? 1 : undefined))!;
  expect(entry.rerunDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
  const replay = await run({
    sourceRunId: suite.suiteRunId, projectId: project.id, definitionRevision: snapshot.definitionRevision,
    dataDigest: entry.rerunDigest!, environmentId: suite.environmentId, entryId,
    ...(axis === 'suite' ? { suiteRow: 1 } : { rowIndex: 1 }),
  });
  expect(requests).toEqual(['/one', '/two', '/two']);
  expect(replay.suite?.rerun?.sourceRunId).toBe(suite.suiteRunId);
  return { original, replay };
}

function source(report: RunResult, mode: 'local' | 'online' | 'agent'): PublicationInput {
  if (mode === 'local') return { ...archiveInput(report), redaction: 'unavailable' };
  const result = JSON.parse(JSON.stringify(report));
  if (mode === 'online') return { ...archiveInput(result), redaction: 'unavailable' };
  return { ...archiveInput(), report: { format: 'run', body: {
    executionId: 'qa-private-execution', verdict: 'passed', executionFact: 'started', output: { kind: 'suite', result },
  } } };
}

it.each(['suite', 'case'] as const)('CO-06 publishes real %s rows and a single rerun without exposing replay identity', async axis => {
  const { original, replay } = await exercise(axis);
  for (const report of [original, replay]) {
    const wire = RunReportInputWireSchema.safeParse(report);
    expect.soft(wire.success ? [] : wire.error.issues.map(issue => ({ path: issue.path,
      keys: issue.code === 'unrecognized_keys' ? issue.keys : [issue.code] }))).toEqual([]);
  }
  for (const report of [original, replay]) {
    const before = structuredClone(report);
    const expectedRows = report === original ? 2 : 1;
    expect(report.suite!.total).toBe(axis === 'case' ? 1 : expectedRows);
    for (const mode of ['local', 'online', 'agent'] as const) {
      const input = source(report, mode);
      expect(PublicationInputSchema.safeParse(input).success).toBe(true);
      const published = await projectPublication(input, policy);
      expect(PublicArtifactDtoSchema.safeParse(published).success).toBe(true);
      expect(published.report?.sourceCategory).toBe('run');
      // A data-driven case is one suite entry, but each completed row is a reportable unit.
      for (const labelCode of ['case.rows', 'logical.units']) expect(published.report?.counts).toContainEqual({
        labelCode, total: expectedRows, passed: expectedRows, failed: 0, skipped: 0,
      });
      const text = JSON.stringify(published);
      for (const privateValue of ['rerunDigest', 'sourceRunId', 'qa-private-execution', entryId, datasetId,
        original.suite!.suiteRunId, replay.suite!.suiteRunId, ...report.suite!.entries!.map(row => row.rerunDigest!),
        original.suite!.entries!.at(-1)!.rerunDigest!]) expect(text).not.toContain(privateValue);
    }
    expect(report).toEqual(before);
  }
});

it('CO-06 accepts pre-replay reports and still rejects malformed or unrecognized replay fields', async () => {
  const { original, replay } = await exercise('suite');
  for (const row of original.suite!.entries!) delete row.rerunDigest;
  expect((await projectPublication(source(original, 'local'), policy)).kind).toBe('report');
  for (const mutate of [
    (r: RunResult) => { r.suite!.entries![0]!.rerunDigest = 'not-a-digest'; },
    (r: RunResult) => { r.suite!.entries![0]!.kind = 'workflow'; },
    (r: RunResult) => { r.suite!.rerun!.dataDigest = 'invalid'; },
    (r: RunResult) => { r.suite!.rerun!.sourceRunId = 'unknown'; },
    (r: RunResult) => { r.suite!.rerun!.suiteRow = -1; },
    (r: RunResult) => { Object.assign(r.suite!.rerun!, { extra: 'not allowed' }); },
    (r: RunResult) => { Object.assign(r.suite!.entries![0]!, { extra: 'not allowed' }); },
  ]) {
    const invalid = structuredClone(replay);
    mutate(invalid);
    for (const mode of ['local', 'online', 'agent'] as const) {
      await expect(projectPublication(source(invalid, mode), policy)).rejects.toThrow('PUBLICATION_INPUT_INVALID');
    }
  }
});
