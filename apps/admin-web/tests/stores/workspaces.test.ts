// M4-A 任务 3/4：workspaces store 工厂测试——清单/创建/删除 + 通道拆分（error=工作区面清单/选中、
// actionError=创建/删除弹窗内、membersError=成员面，任务 3 审查次要 2 顺修）；选中竞态防护
// （任务 3 审查次要 1 顺修：乱序完成以最新请求为准）；成员 actions（任务 4，裁定 D：清单/
// 改角色/移除/添加 + 行级 busy + 成功后清单与 current 重选联动）。client 用假 fetch 替身。
import { describe, expect, it, vi } from "vitest";
import { createAdminClient } from "../../src/api/client.js";
import { createWorkspacesStore } from "../../src/stores/workspaces.js";
import { member } from '../helpers/collaboration.js';

interface CapturedRequest { url: string; method: string; headers: Record<string, string>; body?: unknown }
type FetchHandler = (req: CapturedRequest) => Response | Promise<Response>;

function fetchStub(handler: FetchHandler) {
  const calls: CapturedRequest[] = [];
  const impl: typeof fetch = async (input, init) => {
    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const req: CapturedRequest = { url: String(input), method: init?.method ?? "GET", headers: rawHeaders, body };
    calls.push(req);
    return handler(req);
  };
  return { calls, impl };
}

const json = (status: number, payload: unknown): Response => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
const noContent = (): Response => new Response(null, { status: 204 });

const BASE = "http://127.0.0.1:8080/api/v1";
const LIST = [
  { id: "ws-1", name: "团队空间", myRole: "OWNER", createdAt: "2026-09-03T00:00:00Z" },
  { id: "ws-2", name: "访客空间", myRole: "VIEWER", createdAt: "2026-09-04T00:00:00Z" },
];
const DETAIL_1 = { id: "ws-1", name: "团队空间", myRole: "OWNER", memberCount: 3 };
const DETAIL_2 = { id: "ws-2", name: "访客空间", myRole: "VIEWER", memberCount: 1 };
const DETAIL_1_AFTER_TRANSFER = { id: "ws-1", name: "团队空间", myRole: "ADMIN", memberCount: 2 };
const MEMBERS = [
  { userId: "u-1", username: "alice", displayName: "Alice", role: "OWNER" },
  { userId: "u-2", username: "bob", displayName: "Bob", role: "EDITOR" },
];

function setupExact(handler: FetchHandler) {
  const stub = fetchStub(handler);
  const client = createAdminClient({ baseUrl: BASE, fetch: stub.impl });
  const store = createWorkspacesStore({ client });
  return { calls: stub.calls, store, client };
}
function setup(handler:FetchHandler){return setupExact(req=>{
  if(req.method==='GET'&&req.url.includes('/access-members/')){const id=req.url.split('/').at(-1)!;return json(200,member(id,{revision:1,workspaceRole:id==='u-1'?'OWNER':'EDITOR'}));}
  return handler(req);
});}

describe('T10 authoritative scope reads before legacy writes',()=>{
  const legacyCas=(store:ReturnType<typeof createWorkspacesStore>,command:string)=>command==='role'?store.changeRole('ws-1','u-2','VIEWER'):command==='add-member'?store.addMember('ws-1','u-2','VIEWER'):command==='remove-member'?store.removeMember('ws-1','u-2'):command==='acl'?store.setAclEntry('ws-1','p-1',{userId:'u-2',role:'NONE'}):command==='add-acl'?store.addAclEntry('ws-1','p-1',{userId:'u-2',role:'NONE'}):store.removeAclEntry('ws-1','p-1','u-2');
  it.each(['role','add-member','remove-member','acl','add-acl','remove-acl'])('final I03 cached %s cannot write through a replacement session',async command=>{
    const {store,client,calls}=setupExact(req=>req.url.includes('/access-members/')?json(200,member('u-2',{revision:8})):req.method==='GET'?json(200,[]):noContent());
    client.setToken('original-session');
    await store.readAccessMember({workspaceId:'ws-1'},'u-2');await store.readAccessMember({workspaceId:'ws-1',projectId:'p-1'},'u-2');
    expect(store.accessMembers['ws-1//u-2']?.revision).toBe(8);expect(store.accessMembers['ws-1/p-1/u-2']?.revision).toBe(8);
    const pending=legacyCas(store,command);store.reset();client.setToken('replacement-session');
    store.memberBusyId='new-owner';store.aclBusyUserId='new-owner';store.memberSubmitting=true;store.aclSubmitting=true;
    expect.soft(await pending).toBe(false);expect.soft(calls.filter(call=>call.method!=='GET')).toEqual([]);
    expect.soft(store.accessMembers).toEqual({});expect.soft(store.memberBusyId).toBe('new-owner');expect.soft(store.aclBusyUserId).toBe('new-owner');
    expect.soft(store.memberSubmitting).toBe(true);expect(store.aclSubmitting).toBe(true);
  });
  it.each(['role-success','role-error','acl-success','acl-error'])('final I03 admitted %s cannot settle state or refresh through replacement session',async command=>{
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});
    const {store,client,calls}=setupExact(req=>req.method==='PUT'?gate:req.url.includes('/access-members/')?json(200,member('u-2',{revision:8})):json(200,[]));
    client.setToken('original-session');await store.readAccessMember({workspaceId:'ws-1',...(command.startsWith('acl')?{projectId:'p-1'}:{})},'u-2');
    const pending=legacyCas(store,command.startsWith('acl')?'acl':'role');
    await vi.waitFor(()=>expect(calls.filter(call=>call.method==='PUT')).toHaveLength(1));
    expect(Object.values(calls.find(call=>call.method==='PUT')!.headers)).toContain('Bearer original-session');
    store.reset();client.setToken('replacement-session');const before=calls.length;
    store.memberBusyId='new-owner';store.aclBusyUserId='new-owner';store.membersError='new error';store.aclError='new error';
    release(command.endsWith('error')?json(409,{code:'access_revision_conflict',message:'old conflict'}):noContent());
    expect.soft(await pending).toBe(false);expect.soft(calls.slice(before)).toEqual([]);expect.soft(store.membersError).toBe('new error');expect.soft(store.aclError).toBe('new error');
    expect.soft(store.memberBusyId).toBe('new-owner');expect(store.aclBusyUserId).toBe('new-owner');
  });
  it.each(['role','acl'])('final I03 %s refresh already in flight cannot restore old rows or read new credentials',async command=>{
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});
    const {store,client,calls}=setupExact(req=>req.url.includes('/access-members/')?json(200,member('u-2',{revision:8})):req.method==='PUT'?noContent():gate);
    client.setToken('original-session');await store.readAccessMember({workspaceId:'ws-1',...(command==='acl'?{projectId:'p-1'}:{})},'u-2');
    const pending=legacyCas(store,command);await vi.waitFor(()=>expect(calls.some(call=>call.method==='GET'&&!call.url.includes('/access-members/'))).toBe(true));
    store.reset();client.setToken('replacement-session');const before=calls.length;
    release(json(200,command==='role'?MEMBERS:[{userId:'u-2',role:'NONE'}]));expect.soft(await pending).toBe(false);
    expect.soft(calls.slice(before)).toEqual([]);expect.soft(store.members).toEqual([]);expect.soft(store.aclEntries).toEqual([]);expect(store.accessMembers).toEqual({});
  });
  it.each(['role','acl'])('final I03 %s final detail refresh cannot restore old selected scope',async command=>{
    const tree={workspaceId:'ws-1',rootVersion:1,files:[],projects:[]};
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});
    const finalUrl=`${BASE}/workspaces/ws-1${command==='acl'?'/tree':''}`;
    const {store,client,calls}=setupExact(req=>req.url===finalUrl?gate:req.url.includes('/access-members/')?json(200,member('u-2',{revision:8})):req.method==='PUT'?noContent():json(200,req.url.endsWith('/members')?MEMBERS:[]));
    client.setToken('original-session');store.current={...DETAIL_1,myRole:'OWNER'};store.tree=tree;
    await store.readAccessMember({workspaceId:'ws-1',...(command==='acl'?{projectId:'p-1'}:{})},'u-2');
    const pending=legacyCas(store,command);await vi.waitFor(()=>expect(calls.some(call=>call.url===finalUrl)).toBe(true));
    store.reset();client.setToken('replacement-session');release(json(200,command==='role'?DETAIL_1:tree));
    expect.soft(await pending).toBe(false);expect.soft(store.current).toBeNull();expect(store.tree).toBeNull();
  });
  it.each(['capabilities','confirmation'] as const)('I1 cached %s prerequisite cannot admit a write after reset',async(command)=>{
    const {store,calls}=setupExact(()=>json(200,member('u-2',{revision:17})));
    await store.readAccessMember({workspaceId:'ws-1',projectId:'p-1'},'u-2');expect(store.accessMembers['ws-1/p-1/u-2']?.revision).toBe(17);
    const pending=command==='capabilities'?store.changeCapabilities({workspaceId:'ws-1',projectId:'p-1'},'u-2',{'history.read':'deny'}):store.confirmAccess('ws-1','p-1','u-2','confirm-inheritance');
    store.reset();expect(await pending).toBe(false);expect(calls.filter(call=>call.method==='PUT')).toHaveLength(0);
  });
  it('T10 explicit refresh cannot restore a prior-session error after reset',async()=>{
    let release!:(value:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});let delayed=false;
    const {store}=setupExact(()=>delayed?gate:json(200,member('u-2')));await store.readAccessMember({workspaceId:'ws-1'},'u-2');expect(Object.keys(store.accessMembers)).toHaveLength(1);
    delayed=true;const pending=store.refreshAccessMember({workspaceId:'ws-1'},'u-2');store.reset();release(json(200,member('u-2')));await pending;
    expect.soft(store.accessMembers).toEqual({});expect(store.membersError).toBeNull();
  });
  it.each(['member','acl'] as const)('T10 failed %s role drafts belong to the edited scope',async(kind)=>{
    const {store}=setupExact(req=>req.url.includes('/access-members/')?json(200,member('u-2')):req.method==='PUT'?json(409,{code:'access_revision_conflict',message:'changed'}):json(200,[]));
    const scope={workspaceId:'ws-1',...(kind==='acl'?{projectId:'p-1'}:{})};await store.readAccessMember(scope,'u-2');
    await(kind==='member'?store.changeRole('ws-1','u-2','ADMIN'):store.setAclEntry('ws-1','p-1',{userId:'u-2',role:'NONE'}));
    const drafts=kind==='member'?store.memberDrafts:store.aclDrafts;
    expect.soft(drafts[`${scope.workspaceId}/${scope.projectId??''}/u-2`]).toBe(kind==='member'?'ADMIN':'NONE');expect(drafts['u-2']).toBeUndefined();
  });
  it.each(['confirm','capabilities'] as const)('T10 reset discards an admitted %s reply without restoring state',async(kind)=>{
    let release!:(value:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});
    const {store,calls}=setupExact(req=>req.method==='PUT'?gate:req.url.includes('/access-members/')?json(200,member('u-2')):json(200,[]));
    const scope={workspaceId:'ws-1',projectId:'p-1'};await store.readAccessMember(scope,'u-2');expect(Object.keys(store.accessMembers)).toHaveLength(1);
    const pending=kind==='confirm'?store.confirmAccess('ws-1','p-1','u-2','confirm-inheritance'):store.changeCapabilities(scope,'u-2',{'history.read':'deny'});
    await vi.waitFor(()=>expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1));const before=calls.length;store.reset();
    release(json(200,member('u-2',{revision:9})));await pending;
    expect.soft(store.accessMembers).toEqual({});expect.soft(store.aclError).toBeNull();expect(calls.slice(before)).toEqual([]);
  });
  it.each(['success','error'] as const)('T10 new management directory drops old-workspace late %s',async(kind)=>{
    let release!:(value:Response)=>void;let delay=false;const wait=new Promise<Response>(resolve=>{release=resolve;});
    const {store}=setupExact(req=>req.url.includes('/ws-1/')?delay?wait:json(200,[{id:'1',name:'A project',contentReadable:false}]):json(200,[{id:'2',name:'B project',contentReadable:true}]));
    await store.loadManagementProjects('ws-1');expect(store.managementProjects[0]?.name).toBe('A project');
    delay=true;const old=store.loadManagementProjects('ws-1');
    const latest=store.loadManagementProjects('ws-2');expect.soft(store.managementProjects).toEqual([]);
    await latest;expect(store.managementProjects[0]?.name).toBe('B project');
    release(kind==='success'?json(200,[{id:'1',name:'A old late project',contentReadable:false}]):json(500,{code:'old_error',message:'A old error'}));await old;
    expect.soft(store.managementProjects[0]?.name).toBe('B project');expect(store.aclError).toBeNull();
  });
  it.each(['member-read','directory-read','before-write'] as const)('T10 session reset discards a late %s',async(kind)=>{
    let release!:(value:Response)=>void;const pendingResponse=new Promise<Response>(resolve=>{release=resolve;});
    let delayed=false;
    const {store,calls}=setupExact(req=>{
      if(delayed&&req.method==='GET')return pendingResponse;
      if(req.url.endsWith('/access-projects'))return json(200,[{id:'2',name:'Former account project',contentReadable:false}]);
      if(req.url.includes('/access-members/'))return json(200,member('u-2'));
      if(req.method!=='GET')return noContent();return json(200,[]);
    });
    if(kind==='directory-read'){await store.loadManagementProjects('ws-1');expect(store.managementProjects).toHaveLength(1);}
    else {await store.readAccessMember({workspaceId:'ws-1'},'u-2');expect(Object.keys(store.accessMembers)).toHaveLength(1);}
    store.reset();delayed=true;
    const pending=kind==='directory-read'?store.loadManagementProjects('ws-1'):kind==='member-read'?store.readAccessMember({workspaceId:'ws-1'},'u-2'):store.changeRole('ws-1','u-2','ADMIN');
    store.reset();delayed=false;release(json(200,kind==='directory-read'?[{id:'2',name:'Former account project',contentReadable:false}]:member('u-2')));
    await pending.catch(()=>undefined);
    expect.soft(store.managementProjects).toEqual([]);expect.soft(store.accessMembers).toEqual({});expect(calls.filter(c=>c.method==='PUT')).toHaveLength(0);
  });
  it('T10 displayed member revision remains the edit base after another administrator writes',async()=>{
    let revision=17;
    const {store,calls}=setupExact(req=>req.url.includes('/access-members/')?json(200,member(req.url.split('/').at(-1),{revision})):req.method==='GET'?json(200,MEMBERS):noContent());
    await store.loadMembers('ws-1');expect(store.members[1]?.role).toBe('EDITOR');
    expect.soft(calls.some(c=>c.url.endsWith('/access-members/u-2'))).toBe(true);
    revision=18;
    await store.changeRole('ws-1','u-2','ADMIN');
    expect(calls.find(c=>c.method==='PUT')?.body).toEqual({role:'ADMIN',expectedRevision:17});
  });
  it('owner transfer sends the current caller revision as well as target revision',async()=>{
    const {store,calls}=setupExact(req=>req.url.includes('/access-members/u-1')?json(200,member('u-1',{revision:6})):req.url.includes('/access-members/u-2')?json(200,member('u-2',{revision:17})):req.method!=='GET'?noContent():json(200,MEMBERS));
    await store.loadMembers('ws-1');expect(store.members[0]?.role).toBe('OWNER');
    expect(await store.changeRole('ws-1','u-2','OWNER')).toBe(true);
    expect(calls.find(c=>c.method==='PUT')?.body).toEqual({role:'OWNER',expectedRevision:17,expectedActorRevision:6});
  });
  it.each(['change','add','remove','acl-set','acl-add','acl-remove'] as const)('%s reads the retained subject revision before one write',async(action)=>{
    const {store,calls}=setupExact(req=>{
      if(req.url.includes('/access-members/'))return json(200,member('u-2',{revision:17}));
      if(req.method!=='GET')return noContent();
      if(req.url.endsWith('/members'))return json(200,MEMBERS);
      if(req.url.endsWith('/acl'))return json(200,[{userId:'u-2',role:'NONE'}]);
      if(req.url.endsWith('/tree'))return json(200,{workspaceId:'ws-1',rootVersion:1,files:[],projects:[]});
      return json(200,DETAIL_1);
    });
    await store.loadMembers('ws-1');
    expect(store.members).toHaveLength(2); // real legacy rows with no revision
    let ok=false;
    if(action==='change')ok=await store.changeRole('ws-1','u-2','ADMIN');
    if(action==='add')ok=await store.addMember('ws-1','u-2','EDITOR');
    if(action==='remove')ok=await store.removeMember('ws-1','u-2');
    if(action==='acl-set')ok=await store.setAclEntry('ws-1','p-2',{userId:'u-2',role:'NONE'});
    if(action==='acl-add')ok=await store.addAclEntry('ws-1','p-2',{userId:'u-2',role:'VIEWER'});
    if(action==='acl-remove')ok=await store.removeAclEntry('ws-1','p-2','u-2');
    expect(ok).toBe(true);
    const writes=calls.filter(c=>c.method!=='GET');
    expect(writes).toHaveLength(1);
    expect.soft(calls.some(c=>c.url.endsWith('/access-members/u-2'))).toBe(true);
    if(writes[0]!.method==='DELETE')expect(writes[0]!.url).toContain('expectedRevision=17');
    else expect(writes[0]!.body).toMatchObject({expectedRevision:17});
  });
  it('CAS refusal keeps user role draft without a read or write replay',async()=>{
    const {store,calls}=setupExact(req=>{
      if(req.url.includes('/access-members/'))return json(200,member('u-2',{revision:17}));
      if(req.method==='PUT')return json(409,{code:'access_revision_conflict',message:'revision changed'});
      return json(200,MEMBERS);
    });
    await store.loadMembers('ws-1');expect(store.members[1]?.role).toBe('EDITOR');
    expect(await store.changeRole('ws-1','u-2','ADMIN')).toBe(false);
    expect.soft(store.memberDrafts?.['ws-1//u-2']).toBe('ADMIN');
    expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1);
    expect(calls.at(-1)?.method).toBe('PUT');
  });
});

describe("workspacesStore 工厂隔离", () => {
  it("两实例清单互不可见", async () => {
    const a = setup((req) => (req.method === "GET" && req.url === `${BASE}/workspaces` ? json(200, LIST) : json(404, { code: "not_found", message: "x" })));
    const b = setup(() => json(500, { code: "boom", message: "boom" }));
    await a.store.refresh();
    await b.store.refresh();
    expect(a.store.list).toHaveLength(2);
    expect(b.store.list).toHaveLength(0);
    expect(b.store.error).toBe("boom");
  });
});

describe("refresh（清单 + loading/error 通道）", () => {
  it("成功：GET /workspaces → list；错误通道清空", async () => {
    const { calls, store } = setup((req) => (req.method === "GET" && req.url === `${BASE}/workspaces` ? json(200, LIST) : json(404, { code: "not_found", message: "x" })));
    await store.refresh();
    expect(calls[0]!.url).toBe(`${BASE}/workspaces`);
    expect(store.list).toEqual(LIST);
    expect(store.error).toBeNull();
    expect(store.loading).toBe(false);
  });

  it("失败：error 上屏且不清旧清单（desktop 错误语义）", async () => {
    let calls = 0;
    const { store } = setup((req) => {
      calls += 1;
      if (calls === 1) return json(200, LIST);
      throw new TypeError("fetch failed");
    });
    await store.refresh();
    await store.refresh();
    expect(store.error).toContain("fetch failed");
    expect(store.list).toEqual(LIST); // 旧清单保留
    expect(store.loading).toBe(false);
  });
});

describe("select（选中工作区详情，裁定 C 防闪烁 + 竞态防护）", () => {
  it("成功：GET /workspaces/{id} → current 详情", async () => {
    const { calls, store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET" ? json(200, DETAIL_1) : json(404, { code: "not_found", message: "x" })));
    await store.select("ws-1");
    expect(calls[0]!.url).toBe(`${BASE}/workspaces/ws-1`);
    expect(store.current).toEqual(DETAIL_1);
    expect(store.currentLoading).toBe(false);
  });

  it("失败：current 置 null（入口隐藏防闪烁）+ error 上屏", async () => {
    const { store } = setup(() => json(403, { code: "workspace_forbidden", message: "无权访问" }));
    await store.select("ws-9");
    expect(store.current).toBeNull();
    expect(store.error).toBe("无权访问");
  });

  it("竞态：乱序完成时以最新请求为准，后到的旧结果丢弃（任务 3 审查次要 1 顺修）", async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<Response>((resolve) => {
      releaseSlow = () => resolve(json(200, DETAIL_1));
    });
    const { store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return slowGate; // 先发慢完成
      if (req.url === `${BASE}/workspaces/ws-2` && req.method === "GET") return json(200, DETAIL_2); // 后发先至
      return json(404, { code: "not_found", message: "x" });
    });
    const slow = store.select("ws-1");
    await store.select("ws-2");
    expect(store.current).toEqual(DETAIL_2);
    releaseSlow(); // ws-1 结果此刻才回来
    await slow;
    expect(store.current).toEqual(DETAIL_2); // 旧结果被丢弃
    expect(store.currentLoading).toBe(false);
  });
});

describe("create（成功后刷新清单，裁定 B；错误走 actionError 弹窗通道）", () => {
  it("成功：POST { name } → true + 自动 refresh（清单再拉一次）", async () => {
    const list = [...LIST];
    const { calls, store } = setup((req) => {
      if (req.url === `${BASE}/workspaces` && req.method === "GET") return json(200, list);
      if (req.url === `${BASE}/workspaces` && req.method === "POST") {
        list.push({ id: "ws-3", name: String((req.body as { name: string }).name), myRole: "OWNER", createdAt: "2026-09-05T00:00:00Z" });
        return json(201, { id: "ws-3", name: "新空间", myRole: "OWNER" });
      }
      return json(404, { code: "not_found", message: "x" });
    });
    const ok = await store.create({ name: "新空间" });
    expect(ok).toBe(true);
    const gets = calls.filter((c) => c.method === "GET" && c.url === `${BASE}/workspaces`);
    expect(gets).toHaveLength(1); // create 内部自动 refresh（此前无清单拉取）
    expect(store.list).toHaveLength(3);
    expect(store.error).toBeNull();
    expect(store.actionError).toBeNull();
  });

  it("失败（400）：false + actionError（弹窗内呈现，任务 3 审查次要 2 顺修），清单 error 不受扰", async () => {
    const { calls, store } = setup((req) => (req.method === "POST" ? json(400, { code: "validation_failed", message: "名称不合法" }) : json(200, LIST)));
    await store.refresh(); // 先建立清单错误通道状态（error=null）
    const ok = await store.create({ name: "x".repeat(65) });
    expect(ok).toBe(false);
    expect(store.actionError).toBe("名称不合法");
    expect(store.error).toBeNull(); // 弹窗错误不污染列表页通道
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1); // 失败不触发 refresh
  });
});

describe("remove（OWNER 删除；成功后刷新；删 current 清选中）", () => {
  it("成功：DELETE /workspaces/{id} → true + 自动 refresh", async () => {
    const list = [...LIST];
    const { calls, store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "DELETE") {
        list.splice(list.findIndex((w) => w.id === "ws-1"), 1);
        return noContent();
      }
      if (req.url === `${BASE}/workspaces` && req.method === "GET") return json(200, list);
      return json(404, { code: "not_found", message: "x" });
    });
    const ok = await store.remove("ws-1");
    expect(ok).toBe(true);
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${BASE}/workspaces/ws-1`)).toBe(true);
    expect(store.list).toHaveLength(1);
  });

  it("删除的是 current → current 置 null（侧栏管理入口随之隐藏）", async () => {
    const { store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "DELETE") return noContent();
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return json(200, DETAIL_1);
      if (req.url === `${BASE}/workspaces` && req.method === "GET") return json(200, LIST);
      return json(404, { code: "not_found", message: "x" });
    });
    await store.select("ws-1");
    expect(store.current).toEqual(DETAIL_1);
    await store.remove("ws-1");
    expect(store.current).toBeNull();
  });

  it("失败（403 非 OWNER）：false + actionError（弹窗内呈现），清单不动", async () => {
    const { store } = setup((req) => (req.url === `${BASE}/workspaces/ws-2` && req.method === "DELETE" ? json(403, { code: "forbidden", message: "仅 OWNER 可删除" }) : json(200, LIST)));
    await store.refresh();
    const ok = await store.remove("ws-2");
    expect(ok).toBe(false);
    expect(store.actionError).toBe("仅 OWNER 可删除");
    expect(store.error).toBeNull();
    expect(store.list).toEqual(LIST);
  });
});

describe("members（任务 4，裁定 D：清单/改角色/移除/添加）", () => {
  it("loadMembers 成功：GET members → members 清单", async () => {
    const { calls, store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1/members` && req.method === "GET" ? json(200, MEMBERS) : json(404, { code: "not_found", message: "x" })));
    const out = await store.loadMembers("ws-1");
    expect(out).toEqual({ ok: true, forbidden: false });
    expect(calls[0]!.url).toBe(`${BASE}/workspaces/ws-1/members`);
    expect(store.members).toEqual(MEMBERS);
    expect(store.membersError).toBeNull();
    expect(store.membersLoading).toBe(false);
  });

  it("loadMembers 403（非 ADMIN 直达）：forbidden=true + membersError（成员面唯一通道，裁定 C）", async () => {
    const { store } = setup(() => json(403, { code: "forbidden", message: "仅 ADMIN 可管理成员" }));
    const out = await store.loadMembers("ws-1");
    expect(out).toEqual({ ok: false, forbidden: true });
    expect(store.membersError).toBe("仅 ADMIN 可管理成员");
  });

  it("loadMembers 其他失败：membersError 上屏，forbidden=false", async () => {
    const { store } = setup(() => {
      throw new TypeError("fetch failed");
    });
    const out = await store.loadMembers("ws-1");
    expect(out).toEqual({ ok: false, forbidden: false });
    expect(store.membersError).toContain("fetch failed");
    expect(store.error).toBeNull(); // 非 403 不外溢到列表页通道
  });

  it("changeRole 成功：PUT { role } + members 刷新 + current 重选（转让后自身角色联动 Layout 显隐）", async () => {
    let transferred = false;
    const { calls, store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/members` && req.method === "GET") return json(200, MEMBERS);
      if (req.url === `${BASE}/workspaces/ws-1/members/u-2` && req.method === "PUT") {
        transferred = true;
        return noContent();
      }
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return json(200, transferred ? DETAIL_1_AFTER_TRANSFER : DETAIL_1);
      return json(404, { code: "not_found", message: "x" });
    });
    await store.select("ws-1");
    const ok = await store.changeRole("ws-1", "u-2", "ADMIN");
    expect(ok).toBe(true);
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/members/u-2`);
    expect(put!.body).toEqual({ role: "ADMIN",expectedRevision:1 });
    expect(store.members).toEqual(MEMBERS); // 清单已刷新
    expect(store.current).toEqual(DETAIL_1_AFTER_TRANSFER); // current 重选，myRole 联动
    expect(store.memberBusyId).toBeNull();
    expect(store.membersError).toBeNull();
  });

  it("changeRole 失败（owner_immutable）：false + membersError，清单与 current 不动", async () => {
    const { store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/members` && req.method === "GET") return json(200, MEMBERS);
      if (req.url === `${BASE}/workspaces/ws-1/members/u-1` && req.method === "PUT") return json(400, { code: "owner_immutable", message: "不能变更 OWNER 的角色" });
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return json(200, DETAIL_1);
      return json(404, { code: "not_found", message: "x" });
    });
    await store.select("ws-1");
    await store.loadMembers("ws-1");
    const ok = await store.changeRole("ws-1", "u-1", "VIEWER");
    expect(ok).toBe(false);
    expect(store.membersError).toBe("不能变更 OWNER 的角色");
    expect(store.members).toEqual(MEMBERS); // 清单不动
    expect(store.current).toEqual(DETAIL_1); // current 不动
    expect(store.memberBusyId).toBeNull();
  });

  it("addMember 成功（§3.2 对非成员即创建）：PUT { role } + members 刷新 + current 重选（memberCount 变化）", async () => {
    const members = [MEMBERS[0]!];
    const { calls, store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/members` && req.method === "GET") return json(200, members);
      if (req.url === `${BASE}/workspaces/ws-1/members/u-2` && req.method === "PUT") {
        members.push({ userId: "u-2", username: "bob", displayName: "Bob", role: "EDITOR" });
        return noContent();
      }
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return json(200, DETAIL_1);
      return json(404, { code: "not_found", message: "x" });
    });
    await store.select("ws-1"); // 预选中：成功后 current 重选（memberCount 联动）
    const ok = await store.addMember("ws-1", "u-2", "EDITOR");
    expect(ok).toBe(true);
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/members/u-2`);
    expect(put!.body).toEqual({ role: "EDITOR",expectedRevision:1 });
    expect(store.members).toHaveLength(2);
    expect(store.current).toEqual(DETAIL_1);
    expect(store.memberSubmitting).toBe(false);
  });

  it("addMember 失败：false + membersError", async () => {
    const { store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1/members/u-9` && req.method === "PUT" ? json(404, { code: "user_not_found", message: "用户不存在" }) : json(200, MEMBERS)));
    const ok = await store.addMember("ws-1", "u-9", "VIEWER");
    expect(ok).toBe(false);
    expect(store.membersError).toBe("用户不存在");
  });

  it("removeMember 成功：DELETE + members 刷新 + current 重选", async () => {
    const members = [...MEMBERS];
    const { calls, store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/members` && req.method === "GET") return json(200, members);
      if (req.url.split('?')[0] === `${BASE}/workspaces/ws-1/members/u-2` && req.method === "DELETE") {
        members.splice(members.findIndex((m) => m.userId === "u-2"), 1);
        return noContent();
      }
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return json(200, DETAIL_1);
      return json(404, { code: "not_found", message: "x" });
    });
    await store.select("ws-1");
    const ok = await store.removeMember("ws-1", "u-2");
    expect(ok).toBe(true);
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${BASE}/workspaces/ws-1/members/u-2?expectedRevision=1`)).toBe(true);
    expect(store.members).toHaveLength(1);
    expect(store.current).toEqual(DETAIL_1);
  });

  it("removeMember 失败（403）：false + membersError，清单不动", async () => {
    const { store } = setup((req) => (req.url.split('?')[0] === `${BASE}/workspaces/ws-1/members/u-1` && req.method === "DELETE" ? json(403, { code: "forbidden", message: "不能移除 OWNER" }) : json(200, MEMBERS)));
    await store.loadMembers("ws-1");
    const ok = await store.removeMember("ws-1", "u-1");
    expect(ok).toBe(false);
    expect(store.membersError).toBe("不能移除 OWNER");
    expect(store.members).toEqual(MEMBERS);
  });
});

describe("acl（任务 5，裁定 A/B：tree/acl/setAclEntry/removeAclEntry）", () => {
  const TREE = {
    workspaceId: "ws-1",
    rootVersion: 7,
    files: [{ path: "groups/后端/projects/订单/collections/订单/apis/a/apicc.api.yaml", hash: "h1", version: 1, size: 10 }],
    projects: [
      { id: "p-1", name: "订单", path: "groups/后端/projects/订单", myRole: "OWNER" },
      { id: "p-2", name: "库存", path: "groups/后端/projects/库存", myRole: "EDITOR" },
    ],
  };
  const ACL_ROWS = [{ userId: "u-2", role: "VIEWER" }];
  const TREE_AFTER = {
    ...TREE,
    projects: [
      { id: "p-1", name: "订单", path: "groups/后端/projects/订单", myRole: "OWNER" },
      { id: "p-2", name: "库存", path: "groups/后端/projects/库存", myRole: "NONE" },
    ],
  };

  function aclHandler(overrides?: { onPut?: (req: CapturedRequest) => Response | Promise<Response>; onDelete?: (req: CapturedRequest) => Response | Promise<Response> }): FetchHandler {
    let p2Denied = false;
    return (req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/tree` && method === "GET") return json(200, p2Denied ? TREE_AFTER : TREE);
      if (url === `${BASE}/workspaces/ws-1/projects/p-2/acl` && method === "GET") return json(200, p2Denied ? [{ userId: "u-2", role: "NONE" }] : ACL_ROWS);
      if (url === `${BASE}/workspaces/ws-1/projects/p-2/acl` && method === "PUT") {
        if (overrides?.onPut) return overrides.onPut(req);
        p2Denied = true;
        return noContent();
      }
      // DELETE 带 ?userId= 查询串 → 前缀匹配（url === 会漏）
      if (url.startsWith(`${BASE}/workspaces/ws-1/projects/p-2/acl`) && method === "DELETE") {
        if (overrides?.onDelete) return overrides.onDelete(req);
        p2Denied = false;
        return noContent();
      }
      if (url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && method === "GET") return json(200, []);
      return json(404, { code: "not_found", message: "x" });
    };
  }

  it("loadTree 成功：GET tree → tree state（projects[].path/myRole 契约形状，裁定 C）", async () => {
    const { calls, store } = setup(aclHandler());
    await store.loadTree("ws-1");
    expect(calls[0]!.url).toBe(`${BASE}/workspaces/ws-1/tree`);
    expect(store.tree).toEqual(TREE);
    expect(store.treeLoading).toBe(false);
  });

  it("loadTree 失败：aclError 上屏，tree 保持 null", async () => {
    const { store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1/tree` ? json(403, { code: "forbidden", message: "无权读取" }) : json(200, {})));
    await store.loadTree("ws-1");
    expect(store.tree).toBeNull();
    expect(store.aclError).toBe("无权读取");
  });

  it("loadTree 竞态：工作区切换乱序完成以最新请求为准（收口顺修，与 aclSeq/selectSeq 同口径）", async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<Response>((resolve) => {
      releaseSlow = () => resolve(json(200, TREE));
    });
    const { store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/tree` && req.method === "GET") return slowGate; // 先发慢完成
      if (req.url === `${BASE}/workspaces/ws-2/tree` && req.method === "GET") {
        return json(200, { workspaceId: "ws-2", rootVersion: 1, files: [], projects: [] });
      } // 后发先至
      return json(404, { code: "not_found", message: "x" });
    });
    const slow = store.loadTree("ws-1");
    await store.loadTree("ws-2");
    expect(store.tree!.workspaceId).toBe("ws-2");
    releaseSlow(); // ws-1 树迟到
    await slow;
    expect(store.tree!.workspaceId).toBe("ws-2"); // 旧结果丢弃
    expect(store.treeLoading).toBe(false);
  });

  it("loadAcl 成功：GET acl → entries + aclProjectId", async () => {
    const { calls, store } = setup(aclHandler());
    await store.loadAcl("ws-1", "p-2");
    expect(calls[0]!.url).toBe(`${BASE}/workspaces/ws-1/projects/p-2/acl`);
    expect(store.aclEntries).toEqual(ACL_ROWS);
    expect(store.aclProjectId).toBe("p-2");
    expect(store.aclLoading).toBe(false);
  });

  it("loadAcl 失败：aclError 上屏", async () => {
    const { store } = setup(() => json(404, { code: "not_found", message: "项目不存在" }));
    await store.loadAcl("ws-1", "p-9");
    expect(store.aclError).toBe("项目不存在");
  });

  it("loadAcl 竞态：乱序完成以最新请求为准（任务 4 审查备案 4：ACL 页同样受项目切换影响）", async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<Response>((resolve) => {
      releaseSlow = () => resolve(json(200, ACL_ROWS));
    });
    const { store } = setup((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && req.method === "GET") return slowGate; // 先发慢完成
      if (req.url === `${BASE}/workspaces/ws-1/projects/p-2/acl` && req.method === "GET") return json(200, [{ userId: "u-3", role: "NONE" }]); // 后发先至
      return json(404, { code: "not_found", message: "x" });
    });
    const slow = store.loadAcl("ws-1", "p-1");
    await store.loadAcl("ws-1", "p-2");
    expect(store.aclProjectId).toBe("p-2");
    releaseSlow();
    await slow;
    expect(store.aclProjectId).toBe("p-2"); // 旧结果丢弃
    expect(store.aclEntries).toEqual([{ userId: "u-3", role: "NONE" }]);
  });

  it("setAclEntry 成功（NONE=拒之门外）：PUT { userId, role } + acl 重载 + tree 重载（myRole 联动，裁定 B）", async () => {
    const { calls, store } = setup(aclHandler());
    await store.loadTree("ws-1"); // 页面挂载即拉树（先例：ProjectAclView watch）
    await store.loadAcl("ws-1", "p-2");
    const ok = await store.setAclEntry("ws-1", "p-2", { userId: "u-2", role: "NONE" });
    expect(ok).toBe(true);
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/projects/p-2/acl`);
    expect(put!.body).toEqual({ userId: "u-2", role: "NONE",expectedRevision:1 });
    expect(store.aclEntries).toEqual([{ userId: "u-2", role: "NONE" }]); // 行仍在，显示 NONE
    expect(store.tree!.projects.find((p) => p.id === "p-2")!.myRole).toBe("NONE"); // tree 重载联动
  });

  it("setAclEntry 失败（403）：false + aclError，行不动", async () => {
    const { store } = setup(aclHandler({ onPut: () => json(403, { code: "forbidden", message: "仅 ADMIN 可管理 ACL" }) }));
    await store.loadAcl("ws-1", "p-2");
    const ok = await store.setAclEntry("ws-1", "p-2", { userId: "u-2", role: "NONE" });
    expect(ok).toBe(false);
    expect(store.aclError).toBe("仅 ADMIN 可管理 ACL");
    expect(store.aclEntries).toEqual(ACL_ROWS);
  });

  it("removeAclEntry 成功（删行=恢复工作区角色继承，契约修订 2026-09-04）：DELETE ?userId= + acl/tree 重载", async () => {
    let p2Denied = true;
    const { calls, store } = setup((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/tree` && method === "GET") return json(200, p2Denied ? TREE_AFTER : TREE);
      // 保真（收口顺修·重要 1）：删行后 listAcl 返回空（冒烟实证 DELETE 后 listAcl=[]）——
      // 恢复继承 = 行消失（回到工作区角色），而非残留一行
      if (url === `${BASE}/workspaces/ws-1/projects/p-2/acl` && method === "GET") return json(200, p2Denied ? [{ userId: "u-2", role: "NONE" }] : []);
      if (url.startsWith(`${BASE}/workspaces/ws-1/projects/p-2/acl`) && method === "DELETE") {
        p2Denied = false;
        return noContent();
      }
      return json(404, { code: "not_found", message: "x" });
    });
    await store.loadTree("ws-1");
    await store.loadAcl("ws-1", "p-2");
    const ok = await store.removeAclEntry("ws-1", "p-2", "u-2");
    expect(ok).toBe(true);
    const del = calls.find((c) => c.method === "DELETE" && c.url === `${BASE}/workspaces/ws-1/projects/p-2/acl?userId=u-2&expectedRevision=1`);
    expect(del!.url).toBe(`${BASE}/workspaces/ws-1/projects/p-2/acl?userId=u-2&expectedRevision=1`);
    expect(store.aclEntries).toEqual([]); // 行消失（删行=恢复工作区角色继承）
    expect(store.tree!.projects.find((p) => p.id === "p-2")!.myRole).toBe("EDITOR");
  });

  it("removeAclEntry 失败：false + aclError", async () => {
    const { store } = setup(aclHandler({ onDelete: () => json(500, { code: "io_error", message: "服务端异常" }) }));
    await store.loadAcl("ws-1", "p-2");
    const ok = await store.removeAclEntry("ws-1", "p-2", "u-2");
    expect(ok).toBe(false);
    expect(store.aclError).toBe("服务端异常");
    expect(store.aclEntries).toEqual(ACL_ROWS);
  });

  it("reset 清空全部工作区上下文（终审 Important 2：装配层在登出/会话失效时调用）", async () => {
    const { store } = setup(aclHandler());
    await store.refresh();
    await store.select("ws-1");
    await store.loadMembers("ws-1");
    await store.loadTree("ws-1");
    await store.loadAcl("ws-1", "p-2");
    store.reset();
    expect(store.list).toEqual([]);
    expect(store.current).toBeNull();
    expect(store.members).toEqual([]);
    expect(store.tree).toBeNull();
    expect(store.aclEntries).toEqual([]);
    expect(store.aclProjectId).toBeNull();
    expect(store.error).toBeNull();
    expect(store.actionError).toBeNull();
    expect(store.membersError).toBeNull();
    expect(store.aclError).toBeNull();
    expect(store.loading).toBe(false);
    expect(store.submitting).toBe(false);
    expect(store.aclSubmitting).toBe(false);
  });

  it("addAclEntry 在途 aclSubmitting=true 且防重复提交，完成复位（收口顺修：添加按钮 loading 生效）", async () => {
    let release!: () => void;
    const gate = new Promise<Response>((resolve) => {
      release = () => resolve(noContent());
    });
    const { calls, store } = setup((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && method === "PUT") return gate;
      if (url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && method === "GET") return json(200, []);
      if (url === `${BASE}/workspaces/ws-1/tree` && method === "GET") return json(200, TREE);
      return json(404, { code: "not_found", message: "x" });
    });
    const first = store.addAclEntry("ws-1", "p-1", { userId: "u-9", role: "VIEWER" });
    await vi.waitFor(() => expect(store.aclSubmitting).toBe(true));
    await store.addAclEntry("ws-1", "p-1", { userId: "u-9", role: "VIEWER" }); // 在途调用应被忽略
    release();
    await first;
    expect(store.aclSubmitting).toBe(false);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });
});

describe("searchCandidates（规格 2026-09-09 成员搜索）", () => {
  it("已筛选的成员页仍远搜其他成员，切换工作区丢弃迟到的目录和非成员候选", async () => {
    let release!: (response: Response) => void;
    const gate = new Promise<Response>(resolve => {release = resolve;});
    const page = {items: [], total: 0, ownerId: "u-1", ownerRevision: 1};
    const { store, calls } = setup(req => {
      if (req.url.includes("member-candidates")) return json(200, [{id:"u-9",username:"tom",displayName:"Tom"}]);
      if (req.url.includes("/team?") && new URL(req.url).searchParams.get("search") === "to") return gate;
      return json(200, page);
    });
    await store.loadMembers("ws-1", {offset: 0, search: "alice"});
    const pending = store.searchCandidates("ws-1", "to");
    await store.loadMembers("ws-2", {offset: 0, search: ""});
    release(json(200, {...page, total: 1, items: [
      {userId:"u-10", username:"tony", displayName:"Tony", role:"EDITOR", effectiveRole:"EDITOR", disabled:false, managed:false, revision:1},
    ]}));
    await pending;
    expect(calls.filter(c => c.url.includes("/ws-1/team?") && new URL(c.url).searchParams.get("search") === "to")).toHaveLength(1);
    expect(store.candidates).toEqual([]);
    expect(store.candidatesLoading).toBe(false);
    expect(store.candidatesError).toBeNull();
  });

  it("关键字搜索落 candidates；空关键字不发请求并清空", async () => {
    const { calls, store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1/member-candidates?q=da&limit=10` && req.method === "GET" ? json(200, [{ id: "u-9", username: "dave", displayName: "Dave" }]) : json(404, { code: "not_found", message: "x" })));
    await store.searchCandidates("ws-1", "da");
    expect(store.candidates).toEqual([{ id: "u-9", username: "dave", displayName: "Dave" }]);
    expect(store.candidatesError).toBeNull();
    expect(store.candidatesLoading).toBe(false);
    calls.length = 0;
    await store.searchCandidates("ws-1", "   ");
    expect(store.candidates).toEqual([]);
    expect(calls.filter((c) => c.url.includes("member-candidates"))).toHaveLength(0);
  });

  it("失败置 candidatesError 并清空候选（下拉场景就地呈现，不入 membersError 通道）", async () => {
    const { store } = setup(() => json(403, { code: "forbidden", message: "无权" }));
    await store.searchCandidates("ws-1", "da");
    expect(store.candidates).toEqual([]);
    expect(store.candidatesError).toBe("无权");
    expect(store.membersError).toBeNull(); // 不污染成员面顶部通道
  });

  it("clearCandidates 复位候选与错误", async () => {
    const { store } = setup((req) => (req.url.startsWith(`${BASE}/workspaces/ws-1/member-candidates`) && req.method === "GET" ? json(200, [{ id: "u-9", username: "dave", displayName: "Dave" }]) : json(404, { code: "not_found", message: "x" })));
    await store.searchCandidates("ws-1", "da");
    store.clearCandidates();
    expect(store.candidates).toEqual([]);
    expect(store.candidatesError).toBeNull();
  });

  it("竞态：在途请求未完成时空关键字调用立即复位 loading，旧请求完成后不落地也不复活 loading（审查重要 1）", async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<Response>((resolve) => {
      releaseSlow = () => resolve(json(200, [{ id: "u-9", username: "dave", displayName: "Dave" }]));
    });
    const { store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1/member-candidates?q=d&limit=10` && req.method === "GET" ? slowGate : json(404, { code: "not_found", message: "x" })));
    const slow = store.searchCandidates("ws-1", "d"); // 防抖输入「d」后立刻删空的场景
    await vi.waitFor(() => expect(store.candidatesLoading).toBe(true));
    await store.searchCandidates("ws-1", "   "); // 空关键字：序号作废在途请求
    expect(store.candidatesLoading).toBe(false); // 立即复位（修复前滞留 true）
    expect(store.candidates).toEqual([]);
    releaseSlow(); // 旧请求此刻才回来
    await slow;
    expect(store.candidates).toEqual([]); // 旧结果不落地
    expect(store.candidatesLoading).toBe(false); // 不复活 loading
  });

  it("复位：在途请求未完成时 clearCandidates 同样立即复位 loading，旧请求完成后不落地（审查重要 1）", async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<Response>((resolve) => {
      releaseSlow = () => resolve(json(200, [{ id: "u-9", username: "dave", displayName: "Dave" }]));
    });
    const { store } = setup((req) => (req.url === `${BASE}/workspaces/ws-1/member-candidates?q=d&limit=10` && req.method === "GET" ? slowGate : json(404, { code: "not_found", message: "x" })));
    const slow = store.searchCandidates("ws-1", "d");
    await vi.waitFor(() => expect(store.candidatesLoading).toBe(true));
    store.clearCandidates(); // 添加成功后的复位路径：序号作废 + loading 亲手复位
    expect(store.candidatesLoading).toBe(false);
    releaseSlow();
    await slow;
    expect(store.candidates).toEqual([]); // 旧结果不落地
    expect(store.candidatesLoading).toBe(false);
  });
});
