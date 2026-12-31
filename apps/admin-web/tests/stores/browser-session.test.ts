import {afterEach,expect,it,vi} from 'vitest';
import {createAdminClient} from '../../src/api/client.js';
import {createSessionStore,TOKEN_KEY} from '../../src/stores/session.js';
const user={id:'7',username:'test',displayName:'Test',role:'SUPERADMIN'};
const login={token:'first',expiresAt:'2035-01-01T00:00:00Z',user};
const credentials={username:'test',password:'test-only'};
const ok=(data:unknown)=>Response.json(data);
const marker='apicc.admin.browser';
const pending='apicc.oidc.pending';
const web={sessionId:'winner',csrfToken:'fixture',user,expiresAt:login.expiresAt};
const expiring={...web,accessExpiresAt:'2027-01-01T01:00:00Z',serverTime:'2027-01-01T01:00:00Z'};
const renewed={...expiring,csrfToken:'rotated',accessExpiresAt:'2027-01-01T02:00:00Z'};

it('signs out with a matching browser pair even when short access has expired',async()=>{
 const paths:string[]=[];
 const session=createSessionStore({client:createAdminClient({webSession:true,fetch:async url=>{
   paths.push(String(url));
   return String(url).endsWith('/login')?ok(expiring):new Response(null,{status:204});
 }})});
 await session.login(credentials);
 await session.logout();
 expect(paths).toEqual(['/api/v1/auth/web/login','/api/v1/auth/web/logout']);
 expect(session.notice).toBe('signedOut');
});

it('rechecks the new browser deadline after an administrator tightens the active policy',async()=>{
 const paths:string[]=[];
 const client=createAdminClient({webSession:true,fetch:async url=>{
   paths.push(String(url));
   if(String(url).endsWith('/session'))return ok(expiring);
   if(String(url).endsWith('/me'))return ok(user);
   return ok(renewed);
 }});
 await client.login(credentials);
 await client.request({method:'PUT',path:'/admin/session-policy',body:{}});
 await client.me();
 expect(paths.slice(-3)).toEqual(['/api/v1/auth/web/session','/api/v1/auth/web/refresh','/api/v1/me']);
});

it('coalesces expired browser access before a write, without ever sending a desktop bearer',async()=>{
 const requests:{path:string;headers:Headers;method:string}[]=[];
 const client=createAdminClient({webSession:true,fetch:async(url,init)=>{
   const path=String(url).slice('/api/v1'.length);
   requests.push({path,headers:new Headers(init?.headers),method:init!.method!});
   if(path==='/auth/web/login'||path==='/auth/web/session')return ok(expiring);
   if(path==='/auth/web/refresh')return ok(renewed);
   if(path==='/me')return ok(user);
   return new Response(null,{status:204});
 }});
 await client.login(credentials);
 await Promise.all([client.me(),client.me(),client.request({method:'POST',path:'/publish'})]);
 expect(requests.filter(r=>r.path==='/auth/web/refresh')).toHaveLength(1);
 expect(requests.filter(r=>r.path==='/publish')).toHaveLength(1);
 expect(requests.find(r=>r.path==='/auth/web/refresh')?.headers.get('X-ApiTern-CSRF')).toBe('fixture');
 expect(requests.find(r=>r.path==='/publish')?.headers.get('X-ApiTern-CSRF')).toBe('rotated');
 expect(requests.every(r=>!r.headers.has('Authorization'))).toBe(true);
});

it('keeps the marker on transport errors and never replays a refused write',async()=>{
 let offline=true,writes=0;
 const rejected=vi.fn();
 const client=createAdminClient({webSession:true,onUnauthorized:rejected,fetch:async url=>{
   if(String(url).endsWith('/login')||String(url).endsWith('/session'))return ok(expiring);
   if(String(url).endsWith('/refresh')){
     if(offline)throw new Error('offline');
     return ok(renewed);
   }
   writes++;
   return Response.json({code:'unauthorized',message:'denied'},{status:401});
 }});
 await client.login(credentials);
 await expect(client.request({method:'PUT',path:'/share'})).rejects.toMatchObject({status:0});
 expect(client.token).toBe(web.sessionId);
 expect(rejected).not.toHaveBeenCalled();
 expect(writes).toBe(0);
 offline=false;
 await expect(client.request({method:'PUT',path:'/share'})).rejects.toMatchObject({status:401});
 expect(rejected).toHaveBeenCalledTimes(1);
 expect(writes).toBe(1);
});

it('rejects a late renewal once per generation and never applies it to a different identity',async()=>{
 let finish!:(r:Response)=>void;
 const denied=vi.fn();
 let next=false;
 const client=createAdminClient({webSession:true,onUnauthorized:denied,fetch:async url=>{
   if(String(url).endsWith('/login'))return ok(next?{...renewed,sessionId:'second'}:expiring);
   if(String(url).endsWith('/session'))return ok(expiring);
   if(String(url).endsWith('/refresh'))return new Promise<Response>(resolve=>{finish=resolve});
   return ok(user);
 }});
 await client.login(credentials);
 const waiting=Promise.allSettled([client.me(),client.me()]);
 await vi.waitFor(()=>expect(finish).toBeDefined());
 client.clearToken();next=true;
 await client.login(credentials);
 finish(Response.json({code:'unauthorized',message:'stale'},{status:401}));
 expect((await waiting).map(item=>item.status)).toEqual(['rejected','rejected']);
 expect(client.token).toBe('second');
 expect(denied).not.toHaveBeenCalled();
});
const initialPath=location.href;
it('a stale cookie cannot replace a newer browser marker during ordinary startup',async()=>{
 localStorage.setItem(marker,'new-account');
 const client=createAdminClient({webSession:true,fetch:async()=>ok(web)});
 const session=createSessionStore({client});
 await session.initialize();
 expect(session.user).toBeNull();
 expect(client.token).toBeUndefined();
 expect(session.notice).toBe('switched');
 expect(localStorage.getItem(marker)).toBe('new-account');
});

it('serializes password login with a rotation already setting cookies in a sibling tab',async()=>{
 let finish!:(r:Response)=>void;
 let tail=Promise.resolve();
 const old=Object.getOwnPropertyDescriptor(navigator,'locks');
 Object.defineProperty(navigator,'locks',{configurable:true,value:{
   request(_name:string,fn:()=>Promise<void>){const turn=tail.then(fn);tail=turn.catch(()=>undefined);return turn;}
 }});
 const order:string[]=[];
 try{
  const first=createAdminClient({webSession:true,fetch:async url=>{
   if(String(url).endsWith('/login')||String(url).endsWith('/session'))return ok(expiring);
   if(String(url).endsWith('/refresh')){
    const reply=await new Promise<Response>(done=>{finish=done});
    order.push('rotate');
    return reply;
   }
   return ok(user);
  }});
  const next=createAdminClient({webSession:true,fetch:async()=>{
   order.push('login');
   return ok({...renewed,sessionId:'new'});
  }});
  await first.login(credentials);
  const read=first.me();
  await vi.waitFor(()=>expect(finish).toBeDefined());
  const login=next.login(credentials);
  finish(ok(renewed));
  await Promise.all([read,login]);
  expect(order).toEqual(['rotate','login']);
 }finally{
   if(old)Object.defineProperty(navigator,'locks',old);
   else Reflect.deleteProperty(navigator,'locks');
 }
});
afterEach(()=>{
 history.replaceState(null,'',initialPath);
 sessionStorage.removeItem(pending);
 localStorage.clear();
});

it.each(['denied','conflict'])('a %s tab cannot publish the shared cookie before its successful sibling',async result=>{
 let finish!:(response:Response)=>void;
 const winner=createSessionStore({client:createAdminClient({webSession:true,fetch:()=>new Promise<Response>(resolve=>{finish=resolve})})});
 const resume=vi.fn(async()=>ok(web)),retire=vi.fn();
 const other=createSessionStore({client:createAdminClient({webSession:true,fetch:resume}),onSessionExpired:retire});
 history.replaceState(null,'','/login?identity=success');
 sessionStorage.setItem(pending,'1');
 const returning=winner.initialize();
 const stop=winner.observeBrowser();
 try{
  history.replaceState(null,'','/login?identity='+result);
  sessionStorage.setItem(pending,'1');
  await other.initialize();
  window.dispatchEvent(new StorageEvent('storage',{key:marker}));
  const stopOther=other.observeBrowser();
  try{
   finish(ok(web));
   await returning;
   window.dispatchEvent(new StorageEvent('storage',{key:marker}));
   expect(winner.isAuthenticated).toBe(true);
   expect(winner.token).toBe(web.sessionId);
   expect(localStorage.getItem(marker)).toBe(web.sessionId);
   expect(resume).not.toHaveBeenCalled();
   expect(other.isAuthenticated).toBe(false);
   expect(other.user).toBeNull();
   expect(retire).not.toHaveBeenCalled();
   expect(sessionStorage.getItem(pending)).toBeNull();
   localStorage.setItem(marker,'a-different-account');
   window.dispatchEvent(new StorageEvent('storage',{key:marker}));
   expect(winner.user).toBeNull();
   expect(winner.notice).toBe('switched');
   expect(localStorage.getItem(marker)).toBe('a-different-account');
  }finally{stopOther()}
 }finally{stop()}
});

it('a rejected callback cannot remove a prior browser marker on a failed resume',async()=>{
 const resume=vi.fn(async()=>Response.json({message:'expired',code:'unauthorized'},{status:401}));
 history.replaceState(null,'','/login?identity=denied');
 localStorage.setItem(marker,'existing');
 const session=createSessionStore({client:createAdminClient({webSession:true,fetch:resume})});
 await session.initialize();
 expect(localStorage.getItem(marker)).toBe('existing');
 expect(resume).not.toHaveBeenCalled();
 expect(session.token).toBeUndefined();
});

it('a genuine account switch still blocks a successful callback before storage notification',async()=>{
 const session=createSessionStore({client:createAdminClient({webSession:true,fetch:async()=>ok(web)})});
 history.replaceState(null,'','/login?identity=success');
 sessionStorage.setItem(pending,'1');
 const returning=session.initialize();
 localStorage.setItem(marker,'other');
 await returning;
 expect(session.notice).toBe('switched');
 expect(session.user).toBeNull();
 expect(localStorage.getItem(marker)).toBe('other');
});

it('a password retry from the rejected tab still retires on an account switch',async()=>{
 history.replaceState(null,'','/login?identity=conflict');
 let finish!:(response:Response)=>void;
 const client=createAdminClient({webSession:true,fetch:async url=>{
  if(!String(url).endsWith('/web/login'))throw Error('Unexpected resume');
  return new Promise<Response>(resolve=>{finish=resolve});
 }});
 const retire=vi.fn(),session=createSessionStore({client,onSessionExpired:retire});
 await session.initialize();
 const stop=session.observeBrowser();
 try{
  const retry=session.login(credentials);
  localStorage.setItem(marker,'other');
  window.dispatchEvent(new StorageEvent('storage',{key:marker}));
  finish(ok(web));
  await retry;
  expect(retire).toHaveBeenCalledOnce();
  expect(session.notice).toBe('switched');
  expect(session.user).toBeNull();
  expect(client.token).toBeUndefined();
  expect(localStorage.getItem(marker)).toBe('other');
 }finally{stop()}
});

it('an unrelated page query does not suppress browser session verification',async()=>{
 history.replaceState(null,'','/workspaces?identity=denied');
 const session=createSessionStore({client:createAdminClient({webSession:true,fetch:async()=>ok(web)})});
 await session.initialize();
 expect(session.isAuthenticated).toBe(true);
});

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
 for (const request of requests) {
   expect(request.redirect).toBe('error');
   const headers = new Headers(request.headers);
   expect(headers.get('X-ApiTern-Web')).toBe('1');
   expect(headers.get('X-Apicc-Web')).toBe('1');
   for (const suffix of ['Session','CSRF']) {
     expect(headers.get('X-ApiTern-' + suffix)).toBe(headers.get('X-Apicc-' + suffix));
   }
 }
 expect(new Headers(requests[0]?.headers).get('X-ApiTern-Session')).toBeNull();
 expect(new Headers(requests[0]?.headers).get('X-ApiTern-CSRF')).toBeNull();
 expect(getHeaders.get('Authorization')).toBeNull();
 expect(getHeaders.get('X-APICC-Session')).toBe('one');
 expect(getHeaders.get('X-APICC-CSRF')).toBeNull();
 expect(writeHeaders.get('X-APICC-CSRF')).toBe('proof');
 expect(requests[2]?.credentials).toBe('same-origin');
});
