import {describe,expect,it,vi} from 'vitest';
import {createAdminClient,type AdminClient} from '../../src/api/client.js';
import type {AdminAccountPage} from '../../src/api/contract.js';
import {createOrgStore} from '../../src/stores/org.js';
import {createUsersStore} from '../../src/stores/users.js';
import {createWorkspacesStore} from '../../src/stores/workspaces.js';
import {createSessionStore,TOKEN_KEY} from '../../src/stores/session.js';
import type {AccessMember} from '../../src/api/collaboration.js';
function gate<T>(){let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const json=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const user={id:'user-1',username:'synthetic',displayName:'Synthetic'};
const login={token:'synthetic-new',expiresAt:'2035-01-01T00:00:00Z',user};
const member:AccessMember={userId:'7',member:true,accountEnabled:true,workspaceRole:'EDITOR',projectOverride:null,overrideState:'inherited',effectiveRole:'EDITOR',revision:1,membershipEpoch:1,responsibilityEpoch:1,capabilities:[]};
const asClient=(value:object)=>value as AdminClient;
describe('admin scope/session isolation regressions',()=>{
 it('ACL: an old confirm receipt cannot reload its project over the current project',async()=>{
  const put=gate<unknown>();const reads:string[]=[];const store=createWorkspacesStore({client:asClient({listAcl:async(_ws:string,p:string)=>{reads.push(p);return [];},request:async(o:{method:string})=>o.method==='PUT'?put.promise:member})});await store.loadAcl('11','101');const old=store.confirmAccess('11','101','7','confirm-inheritance');for(let i=0;i<8;i++)await Promise.resolve();await store.loadAcl('11','202');put.resolve(member);expect(await old).toBe(false);expect(store.aclProjectId).toBe('202');expect(reads).toEqual(['101','202']);
 });
 it('members: A-B-A activation keeps a newer mutation busy when an obsolete write fails',async()=>{
  const oldWrite=gate<void>(),newWrite=gate<void>();let calls=0;const store=createWorkspacesStore({client:asClient({listMembers:async()=>[],setMemberRole:async()=>++calls===1?oldWrite.promise:newWrite.promise,request:async()=>member})});await store.loadMembers('11');store.accessMembers['11//7']=member;const old=store.changeRole('11','7','EDITOR');for(let i=0;i<8;i++)await Promise.resolve();await store.loadMembers('22');await store.loadMembers('11');store.accessMembers['11//7']=member;const current=store.changeRole('11','7','VIEWER');for(let i=0;i<8;i++)await Promise.resolve();oldWrite.reject(Error('obsolete A failure'));await old;expect(store.memberBusyId).toBe('7');expect(store.membersError).toBeNull();newWrite.resolve();await current;
 });
 it('org: newer scope wins even when the previous read completes last',async()=>{
  const slow=gate<unknown[]>();const store=createOrgStore({client:asClient({orgListGroups:(id:string)=>id==='A'?slow.promise:Promise.resolve([{id:'B-group'}]),orgListProjects:async(id:string)=>[{id:id+'-project'}]})});
  const first=store.refresh('A');await store.refresh('B');slow.resolve([{id:'A-group'}]);await first;expect(store.projects[0]!.id).toBe('B-project');expect(store.groups[0]!.id).toBe('B-group');
 });
 it('org: old failures and finally cannot clear the latest loading state',async()=>{
  const a=gate<unknown[]>(),b=gate<unknown[]>();const store=createOrgStore({client:asClient({orgListGroups:(id:string)=>id==='A'?a.promise:b.promise,orgListProjects:async()=>[]})});
  const first=store.refresh('A'),second=store.refresh('B');a.reject(Error('old failure'));await first;expect(store.error).toBeNull();expect(store.loading).toBe(true);b.resolve([]);await second;
 });
 it('org: old mutations neither refresh their scope nor close a new scope action as success',async()=>{
  const write=gate<void>();const groups=vi.fn(async()=>[]);const store=createOrgStore({client:asClient({orgCreateGroup:()=>write.promise,orgListGroups:groups,orgListProjects:async()=>[]})});
  await store.refresh('A');const action=store.createGroup('A','new');await store.refresh('B');groups.mockClear();write.resolve();expect(await action).toBe(false);expect(groups).not.toHaveBeenCalled();
 });
 it('users: reset invalidates delayed reads and delayed creation refresh',async()=>{
  const list=gate<AdminAccountPage>(),create=gate<void>();const load=vi.fn(()=>list.promise);const store=createUsersStore({client:asClient({adminPageUsers:load,adminCreateUser:()=>create.promise})});
  const reading=store.refresh();const writing=store.create({username:'synthetic',password:'synthetic-password',displayName:'S'});store.reset();
  list.resolve({items:[{id:'7',username:'previous',displayName:'Old user',role:'USER',disabled:false,createdAt:'2026-01-01T00:00:00Z',revision:1}],offset:50,total:100,matched:51,pageSize:50});
  await reading;
  create.resolve();
  expect(await writing).toBe(false);
  expect(store.items).toEqual([]);
  expect([store.offset,store.total,store.matched]).toEqual([0,0,0]);
  expect(load).toHaveBeenCalledTimes(1);
 });
 it('users: only the latest refresh owns its error and list',async()=>{
  const a=gate<unknown>();let count=0;const store=createUsersStore({client:asClient({adminPageUsers:()=>++count===1?a.promise:Promise.resolve({items:[{id:'new'}],offset:50,total:51,matched:51,pageSize:50})})});const old=store.refresh();await store.refresh();a.reject(Error('old'));await old;expect(store.error).toBeNull();expect(store.items[0]!.id).toBe('new');expect(store.offset).toBe(50);
 });
 it('workspaces: reset invalidates legacy list and mutation actions',async()=>{
  const list=gate<unknown[]>(),create=gate<void>();const load=vi.fn(()=>list.promise);const store=createWorkspacesStore({client:asClient({listWorkspaces:load,createWorkspace:()=>create.promise})});const reading=store.refresh(),writing=store.create({name:'old'});store.reset();list.resolve([{id:'old'}]);await reading;create.resolve();expect(await writing).toBe(false);expect(store.list).toEqual([]);expect(load).toHaveBeenCalledTimes(1);
 });
 it('workspaces: member reads are scoped and reset clears pending candidate searches',async()=>{
  const old=gate<unknown[]>(),search=gate<unknown[]>();const store=createWorkspacesStore({client:asClient({listMembers:(id:string)=>id==='A'?old.promise:Promise.resolve([]),searchUserCandidates:()=>search.promise})});const a=store.loadMembers('A');await store.loadMembers('B');old.reject(Error('old A'));await a;expect(store.membersError).toBeNull();const request=store.searchCandidates('A','syn');store.reset();search.resolve([{id:'old-account'}]);await request;expect(store.candidates).toEqual([]);
 });
 it('client: late 401 from previous token cannot invalidate current token',async()=>{
  const response=gate<Response>();const unauthorized=vi.fn();const client=createAdminClient({baseUrl:'https://synthetic.invalid/api/v1',token:'old',fetch:()=>response.promise,onUnauthorized:unauthorized});const old=client.me().catch(e=>e);client.setToken('new');response.resolve(json(401,{code:'unauthorized',message:'old'}));await old;expect(unauthorized).not.toHaveBeenCalled();expect(client.token).toBe('new');
 });
 it('client: late logout cannot erase a newer token',async()=>{
  const response=gate<Response>();const client=createAdminClient({baseUrl:'https://synthetic.invalid/api/v1',token:'old',fetch:()=>response.promise});const out=client.logout();client.setToken('new');response.resolve(new Response(null,{status:204}));await out;expect(client.token).toBe('new');
 });
 it('client: abandoned login cannot restore a cleared token',async()=>{
  const response=gate<Response>();const client=createAdminClient({baseUrl:'https://synthetic.invalid/api/v1',fetch:()=>response.promise});const request=client.login({username:'synthetic',password:'synthetic-password'});client.clearToken();response.resolve(json(200,login));await request;expect(client.token).toBeUndefined();
 });
 it('session: closing a pending login prevents client, storage and state from restoring it',async()=>{
  const response=gate<Response>();const client=createAdminClient({baseUrl:'https://synthetic.invalid/api/v1',fetch:()=>response.promise});localStorage.clear();const session=createSessionStore({client,storage:localStorage});const pending=session.login({username:'synthetic',password:'synthetic-password'});session.clearSession();response.resolve(json(200,login));await pending;expect(session.isAuthenticated).toBe(false);expect(client.token).toBeUndefined();expect(localStorage.getItem(TOKEN_KEY)).toBeNull();expect(session.submitting).toBe(false);
 });
 it('session: stale initialize failure does not sign out a successful newer login',async()=>{
  const response=gate<Response>();const client=createAdminClient({baseUrl:'https://synthetic.invalid/api/v1',fetch:(url)=>String(url).endsWith('/me')?response.promise:Promise.resolve(json(200,login))});localStorage.clear();localStorage.setItem(TOKEN_KEY,'old');const expired=vi.fn();const session=createSessionStore({client,storage:localStorage,onSessionExpired:expired});const resume=session.initialize();await session.login({username:'synthetic',password:'synthetic-password'});response.resolve(json(401,{code:'unauthorized',message:'old'}));await resume;expect(session.isAuthenticated).toBe(true);expect(session.token).toBe(login.token);expect(expired).not.toHaveBeenCalled();
 });
 it('client: failed public login never submits or invalidates an existing token',async()=>{
  const unauthorized=vi.fn();let authorization:unknown;const client=createAdminClient({baseUrl:'https://synthetic.invalid/api/v1',token:'existing',onUnauthorized:unauthorized,fetch:async(_url,init)=>{authorization=(init?.headers as Record<string,string>).Authorization;return json(401,{code:'invalid_credentials',message:'bad credentials'});}});await expect(client.login({username:'synthetic',password:'incorrect'})).rejects.toThrow();expect(authorization).toBeUndefined();expect(unauthorized).not.toHaveBeenCalled();expect(client.token).toBe('existing');
 });
});
