import {afterEach,expect,it,vi} from 'vitest';
import {createAdminClient} from '../../src/api/client.js';
import {createSessionStore,TOKEN_KEY} from '../../src/stores/session.js';
const user={id:'7',username:'test',displayName:'Test',role:'SUPERADMIN'};
const login={token:'first',expiresAt:'2035-01-01T00:00:00Z',user};
const credentials={username:'test',password:'test-only'};
const ok=(data:unknown)=>Response.json(data);
afterEach(()=>localStorage.clear());

it('a stale tab 401 preserves the next identity even before storage events arrive',async()=>{
 const client=createAdminClient({fetch:async url=>String(url).endsWith('/login')?ok(login):Response.json({message:'expired',code:'unauthorized'},{status:401})});
 const session=createSessionStore({client});
 await session.login(credentials);
 localStorage.setItem(TOKEN_KEY,'second');
 await expect(client.me()).rejects.toMatchObject({status:401});
 expect(localStorage.getItem(TOKEN_KEY)).toBe('second');
 expect(session.user).toBeNull();
});

it('a late login in another tab cannot reinstall the previous identity',async()=>{
 let complete!:(response:Response)=>void;
 const client=createAdminClient({fetch:()=>new Promise<Response>(resolve=>{complete=resolve})});
 const session=createSessionStore({client});
 const pending=session.login(credentials);
 localStorage.setItem(TOKEN_KEY,'other-tab');
 complete(ok(login));
 await pending;
 expect(localStorage.getItem(TOKEN_KEY)).toBe('other-tab');
 expect(session.user).toBeNull();
 expect(client.token).toBeUndefined();
});

it('storage replacement retires private views and rejects an old successful response',async()=>{
 let finish!:(res:Response)=>void;
 const client=createAdminClient({fetch:async url=>String(url).endsWith('/login')?ok(login):new Promise<Response>(resolve=>{finish=resolve})});
 const retire=vi.fn(),session=createSessionStore({client,onSessionExpired:retire});
 await session.login(credentials);
 const stop=session.observeBrowser();
 try{
  const old=client.me();
  localStorage.setItem(TOKEN_KEY,'second');
  window.dispatchEvent(new StorageEvent('storage',{key:TOKEN_KEY,newValue:'second'}));
  expect(session.isAuthenticated).toBe(false);
  expect(retire).toHaveBeenCalledTimes(1);
  finish(ok(user));
  await expect(old).rejects.toMatchObject({code:'session_changed'});
  expect(localStorage.getItem(TOKEN_KEY)).toBe('second');
 }finally{stop()}
});

it('session verification can retry after an outage without granting access',async()=>{
 let down=true;
 const client=createAdminClient({fetch:async()=>{if(down)throw Error('offline');return ok(user)}});
 localStorage.setItem(TOKEN_KEY,'first');
 const session=createSessionStore({client});
 await session.initialize();
 expect(session.isAuthenticated).toBe(false);
 expect(session.notice).toBe('retry');
 expect(client.token).toBeUndefined();
 down=false;
 await session.initialize();
 expect(session.user?.id).toBe('7');
});

it('logout shows when only the browser copy could be removed',async()=>{
 const client=createAdminClient({fetch:async url=>{if(String(url).endsWith('/login'))return ok(login);throw Error('offline')}});
 const session=createSessionStore({client});
 await session.login(credentials);
 await session.logout();
 expect(session.notice).toBe('localOnly');
 expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
});

it('Web sessions keep only a public identity marker and enforce session binding and CSRF',async()=>{
 const requests:RequestInit[]=[];
 const client=createAdminClient({webSession:true,fetch:async(url,init)=>{
   requests.push(init!);
   if(String(url).endsWith('/web/login'))return ok({sessionId:'one',csrfToken:'proof',user,expiresAt:login.expiresAt});
   if(String(url).endsWith('/me'))return ok(user);
   return new Response(null,{status:204});
 }});
 const session=createSessionStore({client});
 await session.login(credentials);
 expect(session.user?.id).toBe('7');
 expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
 expect(JSON.stringify(localStorage)).not.toContain('proof');
 await client.me();
 await session.logout();
 const getHeaders=new Headers(requests[1]?.headers),writeHeaders=new Headers(requests[2]?.headers);
 expect(getHeaders.get('Authorization')).toBeNull();
 expect(getHeaders.get('X-APICC-Session')).toBe('one');
 expect(getHeaders.get('X-APICC-CSRF')).toBeNull();
 expect(writeHeaders.get('X-APICC-CSRF')).toBe('proof');
 expect(requests[2]?.credentials).toBe('same-origin');
});
