import { expect, it, vi } from 'vitest';
import { onlineRevision } from '../../../src/main/online/revisions.js';
import type { OnlineSession } from '../../../src/main/online/session.js';
import { RevisionInputSchema } from '../../../src/shared/revisions.js';

const context = { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
const projectId = '82000000-0000-4000-8000-000000000003';
const manifestHash = 'a'.repeat(64);
const snapshot = { snapshotId: '9', createdByUserId: '7', assets: { ...context.scope, version:'4', format:'contract-files-v1', contractProjectId:projectId, manifestHash, files:[] } };
const input = () => RevisionInputSchema.parse({ operation: 'resolveSnapshot', scope: { kind:'online', context }, snapshotId:'9', manifestHash, contractProjectId:projectId });
function service(data: unknown) {
  const assertCurrent = vi.fn();
  const controlFetch = vi.fn(async () => Response.json(data));
  const session = { captureExecution: () => ({ serverId:context.serverId, token: () => 'synthetic', assertCurrent }), controlFetch } as unknown as OnlineSession;
  return { session, assertCurrent, controlFetch };
}
it('V02-3 resolves only the exact retained execution snapshot and returns no project contents', async () => {
  const f = service(snapshot);
  expect(await onlineRevision(f.session,input())).toEqual({ version:'4' });
  expect(f.controlFetch).toHaveBeenCalledTimes(1);
  expect(f.controlFetch).toHaveBeenCalledWith(expect.stringContaining('/workspaces/11/projects/33/execution-snapshots/9'),expect.objectContaining({ method:'GET' }));
  expect(f.assertCurrent).toHaveBeenCalled();
});
it.each([{projectId:'34'}, {groupId:'21'}, {workspaceId:'1'}, {manifestHash:'b'.repeat(64)}, {contractProjectId:null}])('V02-3 does not substitute assets with a different identity %o', async mismatch => {
  const f=service({...snapshot, assets:{...snapshot.assets, ...mismatch}});
  await expect(onlineRevision(f.session,input())).rejects.toThrow('revision-unavailable');
  expect(f.controlFetch).toHaveBeenCalledTimes(1);
});
