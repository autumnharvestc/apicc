import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PendingSharingOperationSchema, type PendingSharingOperation } from '../../shared/online/collaboration.js';
import type { OnlineExecutionContext } from '../../shared/online/execution.js';

const hash = (fields: string[]) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');

// Only metadata is durable. Never serialize a candidate, a credential or the response.
export function sharingJournal(privateRoot: string, { serverId, ownerId, scope }: OnlineExecutionContext) {
  const directory = join(privateRoot, 'pending-sharing', hash([serverId, ownerId, scope.workspaceId, scope.projectId]));
  const name = (entry: PendingSharingOperation) => hash([entry.command, entry.target]) + '.json';
  const read = (file: string) => PendingSharingOperationSchema.parse(JSON.parse(readFileSync(join(directory, file), 'utf8')));
  return {
    list() {
      try {
        return readdirSync(directory).filter(file => file.endsWith('.json')).map(read).sort((a, b) => a.startedAt - b.startedAt);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw new Error('collaboration-journal-unavailable');
      }
    },
    begin(entry: PendingSharingOperation) {
      try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(join(directory, name(entry)), JSON.stringify(PendingSharingOperationSchema.parse(entry)),
          { flag: 'wx', mode: 0o600, flush: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error(entry.command === 'publication' ? 'collaboration-publication-pending' : 'collaboration-grant-pending');
        }
        throw new Error('collaboration-journal-unavailable');
      }
    },
    finish(entry: PendingSharingOperation) {
      try {
        const file = name(entry);
        if (read(file).intentId === entry.intentId) unlinkSync(join(directory, file));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('collaboration-journal-unavailable');
      }
    },
  };
}
