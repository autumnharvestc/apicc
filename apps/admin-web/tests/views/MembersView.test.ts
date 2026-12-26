// @vitest-environment jsdom
// M4-A 任务 4：MembersView 测试（裁定 A/B/C）——成员清单（displayName/username/role a-tag 色分
// + 操作列）、改角色（a-select 即改、OWNER 行禁用）、移除（popconfirm、OWNER 行禁用）、添加成员
// （规格 2026-09-09：用户名搜索下拉选中 username，提交解析为 id——id 不再手输；§3.2 对非成员
// 即创建）、OWNER 转让受控确认（输入工作区名，文案明示降为 ADMIN 且不可逆）、403 直达回列表
// （原因仅在成员面 membersError 通道呈现）、后端错误码 membersError 上屏、候选搜索失败就地上屏、
// 切换工作区复位添加行输入与候选（终审 Important 2）、输入框 Enter 直提（终审 Important 3）。
// 直达 URL 挂载（history.replaceState 到成员路径）；antd 传送门元素走 body 作用域查询；
// a-select 经组件实例 update:value/change 事件驱动（desktop OnlineLoginDialog.test 先例）。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper, type VueWrapper } from "@vue/test-utils";
import { createAdminI18n } from "../../src/i18n/index.js";
import { createAdminClient } from "../../src/api/client.js";
import { createSessionStore, TOKEN_KEY } from "../../src/stores/session.js";
import { createWorkspacesStore } from "../../src/stores/workspaces.js";
import { createUsersStore } from "../../src/stores/users.js";
import { createOrgStore } from "../../src/stores/org.js";
import { createAppRouter } from "../../src/router/index.js";
import App from "../../src/App.vue";
import {member} from '../helpers/collaboration.js';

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
const USER = { id: "u-1", username: "alice", displayName: "Alice" };
const MEMBERS = [
  { userId: "u-1", username: "alice", displayName: "Alice", role: "OWNER" },
  { userId: "u-2", username: "bob", displayName: "Bob", role: "EDITOR" },
  { userId: "u-3", username: "carol", displayName: "Carol", role: "VIEWER" },
];
const DETAIL_OWNER = { id: "ws-1", name: "团队空间", myRole: "OWNER", memberCount: 3 };
const DETAIL_AFTER_TRANSFER = { id: "ws-1", name: "团队空间", myRole: "ADMIN", memberCount: 3 };

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
  });
});

it('distinguishes namesakes in the access sidebar by username and stable identity',async()=>{
  const base=memberHandler();
  const {wrapper}=await mountMembers(req=>req.url===BASE+'/workspaces/ws-1/members'
    ?json(200,MEMBERS.map(m=>({...m,displayName:'张三'}))):base(req));
  for(const row of MEMBERS.slice(1)){
    await wrapper.get('[data-testid=members-capabilities-'+row.userId+']').trigger('click');await flushPromises();
    expect(wrapper.get('.member-initial').text()).toBe('张');
    expect(wrapper.get('.member-name').text()).toContain('张三 · '+row.username+' · '+row.userId);
  }
});
it('cancelling a role change leaves the open capability draft visible and does not submit',async()=>{
  const {wrapper,calls}=await mountMembers(memberHandler());

  await wrapper.get('[data-testid=members-capabilities-u-2]').trigger('click');await flushPromises();
  const input='[data-testid="capability-input-task.execute"]';
  await wrapper.get(input).setValue('deny');
  antdSelect(wrapper,'members-role-u-2').vm.$emit('change','ADMIN');await flushPromises();
  const cancel=document.querySelector<HTMLButtonElement>('[data-testid="leave-cancel"]');
  expect(cancel).toBeTruthy();
  cancel!.click();await flushPromises();
  await vi.waitFor(()=>expect(document.querySelector('[data-testid="leave-cancel"]')).toBeNull());
  expect(wrapper.get('[data-testid=member-capability-editor] .section-title').text()).toContain('u-2');
  expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
  expect((wrapper.get(input).element as HTMLSelectElement).value).toBe('deny');
});

it('loads bounded roles, previews independent project overrides, and resets confirmation when the template changes',async()=>{
 const base=memberHandler();
 const {wrapper,calls}=await mountMembers(req=>{
   if(req.url.includes('/team?'))return json(200,{total:3,ownerId:'u-1',ownerRevision:3,
     items:MEMBERS.map(row=>({...row,revision:3,managed:false,disabled:false,effectiveRole:req.url.includes('project=42')?null:row.role}))});
   if(req.url.endsWith('/access-projects'))return json(200,[{id:'42',name:'Orders',contentReadable:true}]);
   if(req.url.endsWith('/team-preview'))return json(200,[{
     id:'u-2',username:'bob',displayName:'Bob',role:'EDITOR',overrides:2,restrictions:['task.execute'],
     review:'bob-scope',allowed:['history.read'],denied:['task.execute','audit.read'],removed:['script.edit'],
     projects:[
       {id:'42',name:'Orders',role:null,state:'explicit-none',allowed:[],removed:[]},
       {id:'43',name:'Billing',role:'ADMIN',state:'active',allowed:['history.read'],removed:['credential.manage','audit.read']},
       {id:'44',name:'Receipts',role:'EDITOR',state:'inherited',allowed:['history.read'],removed:['sync.apply']}
     ]
   }]);
   if(req.url.endsWith('/team-batch'))return noContent();
   return base(req);
 });
 expect(calls.filter(r=>r.url.includes('/access-members/'))).toHaveLength(0);
 await wrapper.get('[data-testid=team-project]').setValue('42');await flushPromises();
 expect(wrapper.get('[data-testid=members-table]').text()).toContain('已拒绝');
 await wrapper.get('[data-testid=queue-u-2]').trigger('click');
 await wrapper.get('[data-testid=preview-team]').trigger('click');await flushPromises();
 const review=wrapper.get('[data-testid=assignment-review]').text();
 for(const message of ['Orders','显式无项目权限','Billing','管理员 (ADMIN)','Receipts','继承工作区角色','历史读取','读取审计','管理凭据','应用与回滚同步','保留拒绝','执行任务','编辑脚本']){
   expect(review).toContain(message);
 }
 expect(review).not.toContain('task.execute');
 await wrapper.get('[data-testid=team-preview] select').setValue('runner');
 expect(wrapper.find('[data-testid=assign-team]').exists()).toBe(false);
 expect(calls.filter(r=>r.url.endsWith('/team-batch'))).toHaveLength(0);
 await wrapper.get('[data-testid=preview-team]').trigger('click');await flushPromises();
 await wrapper.get('[data-testid=assign-team]').trigger('click');await flushPromises();
 expect(calls.filter(r=>r.url.endsWith('/team-batch')).map(r=>r.body)).toEqual([{template:'runner',people:[{id:'u-2',revision:3,review:'bob-scope'}]}]);
 expect(wrapper.find('[data-testid=team-preview]').exists()).toBe(false);
 expect(wrapper.get('[data-testid=assignment-result]').text()).toContain('bob');
 expect(calls.filter(r=>r.url.includes('/team?')).at(-1)?.url).toContain('search=bob');
});

it('prevents confirmation when the server preview did not cover exactly the queued members',async()=>{
 const base=memberHandler();
 const {wrapper,calls}=await mountMembers(req=>{
   if(req.url.includes('/team?'))return json(200,{total:3,ownerId:'u-1',ownerRevision:3,
     items:MEMBERS.map(row=>({...row,revision:3,managed:false,disabled:false,effectiveRole:row.role}))});
   if(req.url.endsWith('/access-projects'))return json(200,[]);
   if(req.url.endsWith('/team-preview'))return json(200,[{id:'u-3',username:'carol',displayName:'Carol',role:'VIEWER',
     overrides:0,restrictions:[],review:'other',allowed:[],denied:[],removed:[],projects:[]}]);
   return base(req);
 });
 await wrapper.get('[data-testid=queue-u-2]').trigger('click');
 await wrapper.get('[data-testid=preview-team]').trigger('click');await flushPromises();
 expect(wrapper.find('[data-testid=assign-team]').exists()).toBe(false);
 expect(calls.filter(r=>r.url.endsWith('/team-batch'))).toHaveLength(0);
});

enableAutoUnmount(afterEach);

function bodyFind(testid: string): DOMWrapper<Element> | null {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  return el ? new DOMWrapper(el) : null;
}

function expectBody(testid: string): DOMWrapper<Element> {
  const w = bodyFind(testid);
  if (!w) throw new Error(`document.body 中找不到 [data-testid="${testid}"]（传送门未渲染？）`);
  return w;
}

/** 轮询等待传送门元素出现（气泡/弹层挂载跨宏任务，单次 flush 不保证可见）。 */
async function waitForBody(testid: string): Promise<DOMWrapper<Element>> {
  for (let i = 0; i < 40; i += 1) {
    const w = bodyFind(testid);
    if (w) return w;
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`document.body 中未出现 [data-testid="${testid}"]（轮询超时）`);
}

/** 轮询等待条件成立（真实定时器，供 debounce 落地；120×25ms 上限 3s）。 */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  throw new Error("条件未在时限内满足");
}

/** a-select 非原生控件：按 testid 找组件实例后经事件驱动（desktop 先例）。 */
function antdSelect(wrapper: VueWrapper, testid: string) {
  const found = wrapper.findAllComponents({ name: "ASelect" }).find((c) => c.attributes("data-testid") === testid);
  if (!found) throw new Error(`ASelect 未找到: ${testid}`);
  return found;
}

/** 直达 URL 装配：replaceState 到成员路径 → mount（initialize + 初始导航即成员页）。 */
async function mountMembers(handler: FetchHandler,scopeRead?:(req:CapturedRequest)=>Response|Promise<Response>) {
  localStorage.clear();
  localStorage.setItem(TOKEN_KEY, "tok-abc123");
  localStorage.setItem("apicc.admin.locale", "zh-CN"); // 钉住 zh 文案断言（jsdom navigator 为 en-US）
  window.history.replaceState(null, "", "/workspaces/ws-1/members");
  const stub = fetchStub((req) => req.url === `${BASE}/me` ? json(200, USER) : req.method==='GET'&&req.url.includes('/access-members/')?scopeRead?.(req)??json(200,member(req.url.split('/').at(-1),{revision:1})):handler(req));
  const client = createAdminClient({ baseUrl: BASE, fetch: stub.impl });
  const session = createSessionStore({ client, storage: localStorage });
  const workspaces = createWorkspacesStore({ client });
  const users = createUsersStore({ client });
  const org = createOrgStore({ client });
  const router = createAppRouter({ session, workspaces, users, org, client });
  const { i18n } = createAdminI18n();
  await session.initialize();
  const wrapper: VueWrapper = mount(App, { global: { plugins: [i18n, router] } });
  await router.isReady();
  await flushPromises();
  await flushPromises();
  return { wrapper, router, session, workspaces, calls: stub.calls };
}

/** 默认成员链路：清单 + 详情（可变 transferred 标记模拟转让后自身降为 ADMIN）。 */
function memberHandler(opts?: { onPut?: (req: CapturedRequest) => Response | Promise<Response>; onDelete?: (req: CapturedRequest) => Response | Promise<Response> }): FetchHandler {
  let transferred = false;
  const members = [...MEMBERS];
  return (req) => {
    const { method, url } = req;
    if(method==='GET'&&url.includes('/access-members/'))return json(200,member(url.split('/').at(-1),{revision:1}));
    if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, members);
    if (url === `${BASE}/workspaces/ws-1/members/u-2` && method === "PUT") {
      if (opts?.onPut) return opts.onPut(req);
      transferred = true;
      return noContent();
    }
    if (url.split('?')[0] === `${BASE}/workspaces/ws-1/members/u-3` && method === "DELETE") {
      if (opts?.onDelete) return opts.onDelete(req);
      members.splice(members.findIndex((m) => m.userId === "u-3"), 1);
      return noContent();
    }
    if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, transferred ? DETAIL_AFTER_TRANSFER : DETAIL_OWNER);
    return json(404, { code: "not_found", message: "未匹配的测试路由" });
  };
}

describe('T10 member recovery editing',()=>{
  it('distinguishes a first invitation from a previously removed member',async()=>{
    const {wrapper,workspaces}=await mountMembers(memberHandler(),req=>json(200,member(req.url.split('/').at(-1),{revision:0,member:false,workspaceRole:null})));
    workspaces.candidates=[{id:'u-9',username:'dave',displayName:'Dave'}];
    await wrapper.get('[data-testid=members-add-user] input').setValue('dave');await flushPromises();
    expect(wrapper.get('[data-testid=members-add-scope]').text()).toContain('尚未加入');
    expect(wrapper.get('[data-testid=members-add-scope]').text()).not.toContain('已移除成员');
  });
  it.each([['inherited','继承工作区角色'],['explicit-none','显式无项目权限'],['future-state','future-state']])('T12 candidate status %s is readable and unknown values are retained',async(state,label)=>{
    const {wrapper,workspaces}=await mountMembers(memberHandler(),req=>json(200,member(req.url.split('/').at(-1),{overrideState:state})));
    workspaces.candidates=[{id:'u-9',username:'dave',displayName:'Dave'}];await wrapper.get('[data-testid=members-add-user] input').setValue('dave');await flushPromises();
    expect(wrapper.get('[data-testid=members-add-scope]').text()).toContain(label);
  });
  it.each(['new-target','new-edit'] as const)('I2 old capability save preserves a %s draft',async(mode)=>{
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});const {wrapper,calls}=await mountMembers(req=>req.method==='PUT'&&req.url.includes('/access-members/')?gate:memberHandler()(req));
    expect(wrapper.text()).toContain('Bob');await wrapper.get('[data-testid=members-capabilities-u-2]').trigger('click');await flushPromises();
    await wrapper.get('[data-testid="capability-input-script.edit"]').setValue('deny');await wrapper.get('[data-testid=capability-save]').trigger('click');await flushPromises();expect(calls.find(call=>call.method==='PUT')?.body).toEqual({expectedRevision:1,capabilities:{'script.edit':'deny'}});
    if(mode==='new-target'){await wrapper.get('[data-testid=members-capabilities-u-3]').trigger('click');await flushPromises();}
    await wrapper.get('[data-testid="capability-input-task.execute"]').setValue('deny');release(json(200,member('u-2',{revision:2})));await flushPromises();
    expect((wrapper.get('[data-testid="capability-input-task.execute"]').element as HTMLSelectElement).value).toBe('deny');
  });
  it('T10 candidate read must finish before the add button admits a write',async()=>{
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});const {wrapper,calls,workspaces}=await mountMembers(memberHandler(),req=>req.url.endsWith('/u-9')?gate:json(200,member(req.url.split('/').at(-1))));
    expect(wrapper.text()).toContain('Bob');workspaces.candidates=[{id:'u-9',username:'dave',displayName:'Dave'}];await wrapper.get('[data-testid=members-add-user] input').setValue('dave');await flushPromises();
    expect.soft((wrapper.get('[data-testid=members-add-submit]').element as HTMLButtonElement).disabled).toBe(true);await wrapper.get('[data-testid=members-add-submit]').trigger('click');await flushPromises();
    release(json(200,member('u-9',{revision:17,member:false,workspaceRole:null})));await flushPromises();expect(calls.filter(c=>c.method==='PUT')).toHaveLength(0);
  });
  it('T10 candidate scope is displayed before add and remains the submitted CAS base',async()=>{
    let revision=17;const {wrapper,calls,workspaces}=await mountMembers(req=>req.method==='PUT'?json(409,{code:'access_revision_conflict',message:'changed'}):memberHandler()(req),req=>json(200,member(req.url.split('/').at(-1),{revision,...(req.url.endsWith('/u-9')?{member:false,workspaceRole:null}:{})})));
    expect(wrapper.text()).toContain('Bob');workspaces.candidates=[{id:'u-9',username:'dave',displayName:'Dave'}];await wrapper.get('[data-testid=members-add-user] input').setValue('dave');await flushPromises();
    expect.soft(calls.some(c=>c.url.endsWith('/access-members/u-9'))).toBe(true);expect.soft(wrapper.text()).toContain('当前修订: 17');expect.soft(wrapper.text()).toContain('已移除成员');
    revision=18;const before=calls.length;await wrapper.get('[data-testid=members-add-submit]').trigger('click');await flushPromises();
    expect.soft(calls.slice(before).filter(c=>c.method==='GET')).toHaveLength(0);expect(calls.find(c=>c.method==='PUT')?.body).toEqual({role:'VIEWER',expectedRevision:17});
  });
  it('keeps the selected member on cancel and saves the old revision before changing targets',async()=>{
    const {wrapper,calls}=await mountMembers(req=>req.method==='PUT'&&req.url.includes('/access-members/')?json(200,member('u-2',{revision:2})):memberHandler()(req));
    const select=async(id:string)=>{await wrapper.get('[data-testid=members-capabilities-'+id+']').trigger('click');await flushPromises()};
    await select('u-2');
    await wrapper.get('[data-testid="capability-input-script.edit"]').setValue('deny');
    await select('u-3');
    expect(wrapper.get('[data-testid=member-capability-editor]').text()).toContain('u-2');
    const choose=async(action:string)=>{document.querySelector<HTMLButtonElement>('[data-testid=leave-'+action+']')!.click();await flushPromises()};
    await choose('cancel');
    expect((wrapper.get('[data-testid="capability-input-script.edit"]').element as HTMLSelectElement).value).toBe('deny');
    await select('u-3');await choose('save');
    expect(calls.filter(c=>c.method==='PUT').map(c=>c.body)).toEqual([{expectedRevision:1,capabilities:{'script.edit':'deny'}}]);
    expect(wrapper.get('[data-testid=member-capability-editor]').text()).toContain('u-3');
  });
  it('requires explicit review after a newer member revision arrives',async()=>{
    const {wrapper,calls,workspaces}=await mountMembers(memberHandler());
    await wrapper.get('[data-testid=members-capabilities-u-2]').trigger('click');await flushPromises();
    await wrapper.get('[data-testid="capability-input-script.edit"]').setValue('deny');
    workspaces.accessMembers['ws-1//u-2']!.revision=3;await flushPromises();
    await wrapper.get('[data-testid=capability-save]').trigger('click');
    await flushPromises();
    expect(calls.filter(c=>c.method==='PUT')).toHaveLength(0);
    await wrapper.get('[data-testid=rebase-member]').trigger('click');
    await wrapper.get('[data-testid=capability-save]').trigger('click');await flushPromises();
    expect(calls.find(c=>c.method==='PUT')?.body).toMatchObject({expectedRevision:3});
  });
  it('workspace selection clears the previous capability editor and preserves a local table scroll structure',async()=>{
    const {wrapper,router}=await mountMembers(req=>req.url===`${BASE}/workspaces/ws-2/members`?json(200,MEMBERS):req.url===`${BASE}/workspaces/ws-2`?json(200,{...DETAIL_OWNER,id:'ws-2'}):memberHandler()(req));
    expect(wrapper.text()).toContain('Bob');await wrapper.get('[data-testid=members-capabilities-u-2]').trigger('click');await flushPromises();
    await wrapper.get('[data-testid="capability-input-script.edit"]').setValue('deny');
    const navigation=router.push('/workspaces/ws-2/members');await flushPromises();
    expect(router.currentRoute.value.params.id).toBe('ws-1');
    document.querySelector<HTMLButtonElement>('[data-testid=leave-discard]')!.click();
    await navigation;await flushPromises();expect(wrapper.text()).toContain('Bob');
    expect.soft(wrapper.find('[data-testid=member-capability-editor]').exists()).toBe(false);
    expect.soft(wrapper.get('[data-testid=members-table] .ant-table-content').attributes('style')).toContain('overflow-x: auto');
  });
  it('edits a member capability with the displayed member-scope revision and no role confirmation',async()=>{
    const {wrapper,calls}=await mountMembers(req=>req.method==='PUT'&&req.url.includes('/access-members/')?json(200,member('u-2',{revision:9})):memberHandler()(req));
    expect(wrapper.text()).toContain('Bob');await wrapper.get('[data-testid=members-capabilities-u-2]').trigger('click');await flushPromises();
    const editor=wrapper.get('[data-testid=member-capability-editor]');expect(editor.text()).toContain('角色下限');
    await editor.get('[data-testid="capability-input-script.edit"]').setValue('deny');
    const save = editor.get('[data-testid=capability-save]');
    expect(save.text()).toBe('保存');
    const request = save.trigger('click');
    await save.trigger('click');
    expect(save.attributes('disabled')).toBeDefined();
    expect(save.text()).toBe('保存中…');
    await request;await flushPromises();
    expect(calls.filter(c=>c.method==='PUT').map(c=>({url:c.url,body:c.body}))).toEqual([{url:`${BASE}/workspaces/ws-1/access-members/u-2`,body:{expectedRevision:1,capabilities:{'script.edit':'deny'}}}]);
  });
  it('preserves failed role draft and explicitly reads a current comparison without replay',async()=>{
    let revision=8;
    const {wrapper,calls}=await mountMembers(memberHandler({onPut:()=>json(409,{code:'access_revision_conflict',message:'revision conflict'})}),req=>json(200,member(req.url.split('/').at(-1),{revision,workspaceRole:revision===8?'EDITOR':'VIEWER'})));
    expect(wrapper.text()).toContain('Bob');
    antdSelect(wrapper,'members-role-u-2').vm.$emit('change','ADMIN');await flushPromises();
    expect(calls.find(c=>c.method==='PUT')?.body).toEqual({role:'ADMIN',expectedRevision:8});
    expect.soft(wrapper.get('[data-testid=members-role-u-2]').text()).toContain('ADMIN');
    revision=9;const before=calls.length;
    await wrapper.get('[data-testid=members-reload-u-2]').trigger('click');await flushPromises();
    expect.soft(calls.slice(before).map(c=>({method:c.method,url:c.url}))).toEqual([{method:'GET',url:`${BASE}/workspaces/ws-1/access-members/u-2`}]);
    expect.soft(wrapper.text()).toContain('当前修订: 9');expect.soft(wrapper.text()).toContain('当前角色: 查看者 (VIEWER)');
    expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1);
  });
  it('removal confirmation explains stale overrides and external links cannot revive',async()=>{
    const {wrapper,calls}=await mountMembers(memberHandler());expect(wrapper.text()).toContain('Carol');
    await wrapper.get('[data-testid=members-remove-u-3]').trigger('click');await waitForBody('members-remove-confirm');
    expect.soft(document.body.textContent).toContain('重入需重新确认');expect.soft(document.body.textContent).toContain('旧链接不会复活');
    expect(calls.filter(c=>c.method==='DELETE')).toHaveLength(0);
  });
});

describe("MembersView 清单与权限化操作（裁定 A/D6）", () => {
  it("清单渲染：displayName/username/role；OWNER 行改角色与移除均禁用，非 OWNER 行可用", async () => {
    const { wrapper } = await mountMembers(memberHandler());
    expect(wrapper.find("[data-testid=members-view]").exists()).toBe(true);
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain("Alice");
    expect(rows[0]!.text()).toContain("alice");
    expect(rows[0]!.text()).toContain("OWNER");
    // OWNER 行（u-1）：改角色 select 与移除按钮均禁用
    expect(antdSelect(wrapper, "members-role-u-1").classes()).toContain("ant-select-disabled");
    expect(wrapper.find("[data-testid=members-remove-u-1]").attributes("disabled")).toBeDefined();
    // 非 OWNER 行可用
    expect(antdSelect(wrapper, "members-role-u-2").classes()).not.toContain("ant-select-disabled");
    expect(wrapper.find("[data-testid=members-remove-u-2]").attributes("disabled")).toBeUndefined();
  });

  it("路由参数变化 → 重拉对应工作区成员（终审 Important 1：显示与操作目标不错位）", async () => {
    const { wrapper, router, calls } = await mountMembers((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, MEMBERS);
      if (url === `${BASE}/workspaces/ws-2/members` && method === "GET") {
        return json(200, [{ userId: "u-9", username: "zoe", displayName: "Zoe", role: "ADMIN" }]);
      }
      if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, DETAIL_OWNER);
      if (url === `${BASE}/workspaces/ws-2` && method === "GET") return json(200, { id: "ws-2", name: "另一空间", myRole: "OWNER", memberCount: 1 });
      return json(404, { code: "not_found", message: "x" });
    });
    expect(wrapper.findAll("tbody tr[data-row-key]")[0]!.text()).toContain("Alice"); // ws-1 清单
    await router.push("/workspaces/ws-2/members");
    await flushPromises();
    await flushPromises();
    expect(calls.some((c) => c.method === "GET" && c.url === `${BASE}/workspaces/ws-2/members`)).toBe(true);
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("Zoe"); // 显示切换为 ws-2 成员
  });

  it("改角色（a-select 即改）→ PUT { role } + members 刷新", async () => {
    const { wrapper, workspaces, calls } = await mountMembers(memberHandler());
    antdSelect(wrapper, "members-role-u-2").vm.$emit("change", "ADMIN");
    await flushPromises();
    await flushPromises();
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/members/u-2`);
    expect(put!.body).toEqual({ role: "ADMIN",expectedRevision:1 });
    expect(workspaces.memberBusyId).toBeNull();
    // 刷新后清单仍在（GET members 再次发生）
    expect(calls.filter((c) => c.method === "GET" && c.url === `${BASE}/workspaces/ws-1/members`).length).toBeGreaterThanOrEqual(2);
  });

  it("改角色为 OWNER → 转让受控确认：名字不匹配禁确定；匹配后 PUT role=OWNER 并关闭", async () => {
    const { wrapper, workspaces, calls } = await mountMembers(memberHandler());
    antdSelect(wrapper, "members-role-u-2").vm.$emit("change", "OWNER");
    await flushPromises();
    // 弹窗出现：文案明示降为 ADMIN 且不可逆 + 工作区名
    const hint = expectBody("members-transfer-hint");
    expect(hint.text()).toContain("ADMIN");
    expect(hint.text()).toContain("不可逆");
    expect(hint.text()).toContain("团队空间");
    expect(expectBody("members-transfer-confirm").attributes("disabled")).toBeDefined();
    await expectBody("members-transfer-name").setValue("错误的名称");
    await flushPromises();
    expect(expectBody("members-transfer-confirm").attributes("disabled")).toBeDefined();
    await expectBody("members-transfer-name").setValue("团队空间");
    await flushPromises();
    await expectBody("members-transfer-confirm").trigger("click");
    await flushPromises();
    await flushPromises();
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/members/u-2`);
    expect(put!.body).toEqual({ role: "OWNER",expectedRevision:1,expectedActorRevision:1 });
    expect(bodyFind("members-transfer-name")).toBeNull(); // 成功关闭
    // 自身 myRole 联动：current 重选为 ADMIN（Layout 显隐随之）
    expect(workspaces.current?.myRole).toBe("ADMIN");
  });

  it("移除（popconfirm 确认）→ DELETE + members 刷新", async () => {
    const { wrapper, calls } = await mountMembers(memberHandler());
    await wrapper.find("[data-testid=members-remove-u-3]").trigger("click");
    await waitForBody("members-remove-confirm");
    await expectBody("members-remove-confirm").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${BASE}/workspaces/ws-1/members/u-3?expectedRevision=1`)).toBe(true);
    expect(wrapper.findAll("tbody tr[data-row-key]")).toHaveLength(2);
  });
});

describe("添加成员：用户名搜索下拉（规格 2026-09-09，id 不再手输）", () => {
  it("输入触发候选搜索（debounce 后）；选中 username 提交解析为 id", async () => {
    const members = [...MEMBERS];
    const { wrapper, calls } = await mountMembers((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, members);
      if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, DETAIL_OWNER);
      if (url.includes("member-candidates")) return json(200, [{ id: "u-9", username: "dave", displayName: "Dave" }]);
      if (url === `${BASE}/workspaces/ws-1/members/u-9` && method === "PUT") {
        members.push({ userId: "u-9", username: "dave", displayName: "Dave", role: "VIEWER" });
        return noContent();
      }
      return json(404, { code: "not_found", message: "x" });
    });
    const input = wrapper.find('[data-testid="members-add-user"] input');
    await input.setValue("dav");
    // debounce 300ms（真实定时器，轮询等 fetch 调用出现）
    await until(() => calls.some((c) => c.url.includes("member-candidates")));
    await flushPromises();
    await input.setValue("dave"); // 模拟从下拉选中（v-model=username）
    await flushPromises(); // 候选 scope 已读取并展示，随后明确提交
    await wrapper.find('[data-testid="members-add-submit"]').trigger("click");
    await flushPromises();
    await flushPromises();
    const put = calls.find((c) => c.method === "PUT" && c.url.includes("/members/u-9"));
    expect(put).toBeDefined();
    expect(put!.body).toEqual({ role: "VIEWER",expectedRevision:1 });
    expect(wrapper.findAll("tbody tr[data-row-key]")).toHaveLength(4); // 添加成功刷新清单
    const after = wrapper.find('[data-testid="members-add-user"] input');
    expect((after.element as HTMLInputElement).value).toBe(""); // 成功后输入复位
  });

  it("手输未命中文本提交 → 校验错误、不发 PUT", async () => {
    const { wrapper, calls } = await mountMembers((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, MEMBERS);
      if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, DETAIL_OWNER);
      if (url.includes("member-candidates")) return json(200, []);
      return json(404, { code: "not_found", message: "x" });
    });
    const input = wrapper.find('[data-testid="members-add-user"] input');
    await input.setValue("ghost-name");
    await flushPromises();
    await wrapper.find('[data-testid="members-add-submit"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="members-add-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="members-add-error"]').text()).toContain("请从下拉中选择用户");
    expect(calls.some((c) => c.method === "PUT" && c.url.includes("/members/"))).toBe(false);
  });

  it("候选搜索失败 → candidatesError 就地上屏（members-candidates-error）", async () => {
    const { wrapper, calls, workspaces } = await mountMembers((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, MEMBERS);
      if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, DETAIL_OWNER);
      if (url.includes("member-candidates")) return json(500, { code: "server_error", message: "候选服务暂不可用" });
      return json(404, { code: "not_found", message: "x" });
    });
    await wrapper.find('[data-testid="members-add-user"] input').setValue("dav");
    await until(() => calls.some((c) => c.url.includes("member-candidates")));
    await flushPromises();
    expect(workspaces.candidatesError).toBe("候选服务暂不可用");
    expect(wrapper.find('[data-testid="members-candidates-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="members-candidates-error"]').text()).toContain("候选服务暂不可用");
  });

  it("切换工作区 → 添加行输入复位、旧候选清空（不渗漏新工作区下拉，终审 Important 2）", async () => {
    const { wrapper, router, workspaces, calls } = await mountMembers((req) => {
      const { method, url } = req;
      if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, MEMBERS);
      if (url === `${BASE}/workspaces/ws-2/members` && method === "GET") return json(200, [{ userId: "u-9", username: "zoe", displayName: "Zoe", role: "ADMIN" }]);
      if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, DETAIL_OWNER);
      if (url === `${BASE}/workspaces/ws-2` && method === "GET") return json(200, { id: "ws-2", name: "另一空间", myRole: "OWNER", memberCount: 1 });
      if (url.includes("member-candidates")) return json(200, [{ id: "u-8", username: "dave", displayName: "Dave" }]);
      return json(404, { code: "not_found", message: "x" });
    });
    const input = wrapper.find('[data-testid="members-add-user"] input');
    await input.setValue("dav");
    await until(() => calls.some((c) => c.url.includes("member-candidates")));
    await flushPromises();
    expect(workspaces.candidates.map((c) => c.username)).toEqual(["dave"]); // ws-1 候选已就位
    await router.push("/workspaces/ws-2/members");
    await flushPromises();
    await flushPromises();
    expect((wrapper.find('[data-testid="members-add-user"] input').element as HTMLInputElement).value).toBe(""); // 输入复位
    expect(workspaces.candidates).toHaveLength(0); // 旧工作区候选清空
    const ac = wrapper.findAllComponents({ name: "AAutoComplete" }).find((c) => c.attributes("data-testid") === "members-add-user");
    expect(((ac!.props("options") as Array<{ value: string }>).map((o) => o.value))).not.toContain("dave"); // 下拉不含 ws-1 候选
  });

  it("输入框内按 Enter 直提（a-auto-complete 无 press-enter 事件，经原生 keyup.enter，终审 Important 3）→ 提交解析后的 id", async () => {
    const { wrapper, calls } = await mountMembers(memberHandler());
    const input = wrapper.find('[data-testid="members-add-user"] input');
    await input.setValue("bob"); // 成员选项 value=username（resolveId 解析回 u-2）
    await flushPromises();
    await input.trigger("keyup.enter");
    await flushPromises();
    await flushPromises();
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/members/u-2`);
    expect(put).toBeDefined();
    expect(put!.body).toEqual({ role: "VIEWER",expectedRevision:1 });
    expect((wrapper.find('[data-testid="members-add-user"] input').element as HTMLInputElement).value).toBe(""); // 成功后复位
  });
});

describe("MembersView 错误面（裁定 C）", () => {
  it("403 直达（非 ADMIN）→ membersError 上屏并弹回 /workspaces（裁定 C）", async () => {
    const { router, workspaces } = await mountMembers((req) => {
      if (req.url === `${BASE}/workspaces/ws-1/members` && req.method === "GET") return json(403, { code: "forbidden", message: "仅 ADMIN 可管理成员" });
      if (req.url === `${BASE}/workspaces/ws-1` && req.method === "GET") return json(200, DETAIL_OWNER);
      if (req.url === `${BASE}/workspaces` && req.method === "GET") return json(200, []);
      return json(404, { code: "not_found", message: "x" });
    });
    await flushPromises();
    await flushPromises();
    expect(workspaces.membersError).toBe("仅 ADMIN 可管理成员");
    expect(router.currentRoute.value.name).toBe("workspaces"); // 已弹回列表
  });

  it("后端错误码（owner_immutable 模拟）→ 顶部 membersError alert 上屏、清单不动", async () => {
    const { wrapper, workspaces } = await mountMembers(memberHandler({ onPut: () => json(400, { code: "owner_immutable", message: "不能变更 OWNER 的角色" }) }));
    antdSelect(wrapper, "members-role-u-2").vm.$emit("change", "VIEWER");
    await flushPromises();
    await flushPromises();
    expect(workspaces.membersError).toBe("不能变更 OWNER 的角色");
    expect(wrapper.find("[data-testid=members-error]").text()).toContain("不能变更 OWNER 的角色");
    expect(wrapper.findAll("tbody tr[data-row-key]")).toHaveLength(3); // 清单不动
  });
});

describe("MembersView 顺修（任务 5 审查）", () => {
  it("添加成员角色下拉排除 OWNER（直接授 OWNER 必须经行内转让确认）", async () => {
    const { wrapper } = await mountMembers(memberHandler());
    const options = antdSelect(wrapper, "members-add-role").props("options") as Array<{ value: string }>;
    expect(options.map((o) => o.value)).toEqual(["ADMIN", "EDITOR", "VIEWER"]);
    expect(options.map((o) => o.value)).not.toContain("OWNER");
  });

  it("popconfirm 受控模式：openChange(false) → 受控状态关闭（点外关闭接线）", async () => {
    const { wrapper } = await mountMembers(memberHandler());
    await wrapper.find("[data-testid=members-remove-u-3]").trigger("click");
    await waitForBody("members-remove-confirm");
    const pc = wrapper.findAllComponents({ name: "APopconfirm" }).find((c) => c.props("open") === true);
    expect(pc).toBeDefined();
    pc!.vm.$emit("openChange", false);
    await flushPromises();
    await flushPromises();
    expect(wrapper.findAllComponents({ name: "APopconfirm" }).every((c) => c.props("open") === false)).toBe(true);
  });

  it("转让失败 → Modal 内就近呈现 membersError（备案顺手项：Modal 遮罩会挡住页面级 alert）", async () => {
    const { wrapper } = await mountMembers(memberHandler({ onPut: () => json(400, { code: "owner_immutable", message: "不能变更 OWNER 的角色" }) }));
    antdSelect(wrapper, "members-role-u-2").vm.$emit("change", "OWNER");
    await flushPromises();
    await expectBody("members-transfer-name").setValue("团队空间");
    await flushPromises();
    await expectBody("members-transfer-confirm").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(expectBody("members-transfer-error").text()).toContain("不能变更 OWNER 的角色");
    expect(bodyFind("members-transfer-name")).not.toBeNull(); // Modal 不关，错误可见
  });
});

it.each(['zh-CN','en'])('P4a member role labels preserve original role writes in %s',async(locale)=>{
 const {wrapper,calls}=await mountMembers(memberHandler());
 await wrapper.get('[data-testid=layout-locale]').setValue(locale);await flushPromises();
 expect(wrapper.get('[data-testid=members-table]').text()).toContain(locale==='zh-CN'?'所有者 (OWNER)':'Owner (OWNER)');
 const options=antdSelect(wrapper,'members-role-u-2').props('options') as Array<{value:string;label:string}>;
 expect(options.find(o=>o.value==='ADMIN')?.label).toBe(locale==='zh-CN'?'管理员 (ADMIN)':'Administrator (ADMIN)');
 expect(antdSelect(wrapper,'members-role-u-1').props('disabled')).toBe(true);
 antdSelect(wrapper,'members-role-u-2').vm.$emit('change','ADMIN');await flushPromises();
 expect(calls.find(c=>c.method==='PUT')?.body).toMatchObject({role:'ADMIN',expectedRevision:1});
});

it.each(['zh-CN','en'] as const)('P4a candidate member summary uses role labels in %s',async(locale)=>{
 const {wrapper,workspaces,calls}=await mountMembers(memberHandler(),()=>json(200,member('u-9',{workspaceRole:'EDITOR',projectOverride:null,overrideState:'inherited'})));
 await wrapper.get('[data-testid=layout-locale]').setValue(locale);workspaces.candidates=[{id:'u-9',username:'dave',displayName:'Dave'}];
 await wrapper.get('[data-testid=members-add-user] input').setValue('dave');await flushPromises();
 expect(wrapper.get('[data-testid=members-add-scope]').text()).toContain(locale==='zh-CN'?'编辑者 (EDITOR)':'Editor (EDITOR)');
 expect(wrapper.get('[data-testid=members-add-scope]').text()).toContain(locale==='zh-CN'?'继承':'Inherit');
 expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
});
