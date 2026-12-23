import { parse } from 'yaml';
import { z } from 'zod';

const identity = z.object({
  formatVersion: z.literal(1), id: z.string().uuid(),
  metadata: z.object({ name: z.string(), version: z.string(), status: z.enum(['draft','published','deprecated']) }),
});
type Origin = { id: string } & Partial<z.infer<typeof identity>['metadata']>;

/** Resolve only explicitly selected APIs, with no filename, request data or same-name fallback. */
export function selectedDefinitionOrigins(
  files: readonly {path: string; content: string}[], ids: readonly string[],
): Origin[] {
  const selected = new Set(ids);
  const candidates = new Map<string,string | null>();
  for (const file of files) {
    const parts = file.path.split('/');
    const id = parts.at(-2);
    if (!id || !selected.has(id) || parts.at(-1) !== 'api.yaml' || parts.at(-3) !== 'apis'
        || parts[0] !== 'collections' || !parts[1] || parts.length < 5 || parts.length % 2 !== 1
        || parts.slice(2, -3).some((v, i) => i % 2 ? !v : v !== 'folders')) continue;
    candidates.set(id, candidates.has(id) ? null : file.content);
  }
  return [...selected].map(id => {
    const content = candidates.get(id);
    if (content) {
      try {
        const value = identity.safeParse(parse(content, {maxAliasCount: 0, logLevel: 'silent'}));
        if (value.success && value.data.id === id) return {id, ...value.data.metadata};
      } catch { /* A missing or malformed definition cannot identify a current asset. */ }
    }
    return {id};
  });
}
