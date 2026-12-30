// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ContractProjectSchema, ContractWorkspaceSchema } from '@apitern/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { createMemoryApi } from '../../../src/renderer/src/api/memory.js';
import { createOnlineStore } from '../../../src/renderer/src/stores/online.js';
import { createOnlineProjectAdapter } from '../../../src/renderer/src/stores/onlineProjectAdapter.js';

describe('online project assets bridge', () => {
  it('creates, edits and reloads a model through the online project boundary', async () => {
    const api = createMemoryApi();
    const online = createOnlineStore({ api, storage: localStorage });
    const context = { serverId: 'https://team.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
    let project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    let revision = 1;
    const view = () => ({ assets: { ...context.scope, format: 'contract-files-v1' as const, contractProjectId: project.id, version: String(revision), manifestHash: 'a'.repeat(64), files: [] }, project: JSON.parse(JSON.stringify(project)), problems: [] });
    vi.spyOn(api, 'onlineExecution').mockImplementation(async input => {
      if (input.operation === 'saveProject') {
        expect(input.context).toEqual(context);
        expect(input.expectedVersion).toBe(String(revision));
        project = ContractProjectSchema.parse(input.project);
        revision += 1;
      }
      return view();
    });
    online.execution.activate(context);
    online.execution.setVisible(true);
    online.execution.acceptDirectoryView(context, view());
    const adapter = createOnlineProjectAdapter(online.execution, api, () => false, () => true);
    const where = adapter.locator();
    try {
      const model = await adapter.bridge.modelCreate(where, { name: 'Order model', description: '', schema: { kind: 'scalar', type: 'string' } });
      expect(project.models.find(item => item.id === model.id)?.name).toBe('Order model');
      const saved = await adapter.bridge.modelSave({ ...where, modelId: model.id }, { ...model, name: 'Renamed model' });
      expect(saved.name).toBe('Renamed model');
      expect((await adapter.bridge.modelList(where)).find(item => item.id === model.id)?.name).toBe('Renamed model');
      await expect(adapter.bridge.modelCreate({ ...where, projectId: crypto.randomUUID() }, { name: 'Wrong project', description: '', schema: { kind: 'scalar', type: 'string' } })).rejects.toThrow('online-session-changed');
      expect(project.models.filter(item => item.name === 'Wrong project')).toHaveLength(0);
    } finally { adapter.stop(); online.execution.setVisible(false); }
  });
});
