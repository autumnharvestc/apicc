import type { CollaborationGrantMetadataSchema } from '@apitern/execution/client/collaboration';

type TrialGrant = Pick<ReturnType<typeof CollaborationGrantMetadataSchema.parse>,
  'baseUrl'|'publicId'|'audience'|'purpose'|'state'|'expiresAt'>;
type Session = { token():string; serverId:string; assertCurrent():void };
const maxBytes = 64 * 1024;
function refused() { return new Error('collaboration-trial-unavailable'); }

// Public Mock calls bypass the authenticated management transport. Only an issued Mock URL
// can be used. A public listener must never redirect the session or one-time key.
export async function tryMock(grant: TrialGrant, key: string, session: Session,
  input: { path:string; method:string }, transport:typeof fetch = fetch) {
  session.assertCurrent();
  if (grant.purpose !== 'call' || !grant.baseUrl || !grant.publicId || !key || grant.state !== 'active' ||
      grant.expiresAt <= Date.now() || !/^[A-Za-z0-9_-]{22}$/.test(grant.publicId) ||
      !/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(input.method) ||
      !/^\/[A-Za-z0-9._~/-]{0,2047}$/.test(input.path) || input.path.includes('//') ||
      input.path.split('/').some(segment => segment === '.' || segment === '..')) throw refused();
  const base = new URL(grant.baseUrl);
  if (base.protocol !== 'https:' || grant.baseUrl !== base.origin + '/mock/' + grant.publicId) throw refused();
  if (grant.audience === 'members' && base.hostname !== new URL(session.serverId).hostname) throw refused();
  const identity = grant.audience === 'members' ? session.token() : '';
  const response = await transport(grant.baseUrl + input.path, {
    method:input.method, redirect:'error', credentials:'omit', cache:'no-store',
    signal:AbortSignal.timeout(15000),
    headers:{ 'X-ApiTern-Mock-Key':key, 'X-Apicc-Mock-Key':key, ...(identity ? { Authorization:'Bearer ' + identity } : {}) },
  });
  const reader = response.body?.getReader();
  let body = '', count = 0;
  const decoder = new TextDecoder();
  if (reader) {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      count += chunk.value.byteLength;
      if (count > maxBytes) { await reader.cancel(); break; }
      body += decoder.decode(chunk.value, {stream:true});
    }
    body += decoder.decode();
  }
  session.assertCurrent();
  for (const secret of [identity,key]) if (secret) body = body.replaceAll(secret, '[…]');
  return { status:response.status, body:count > maxBytes ? '' : body, omitted:count > maxBytes };
}
