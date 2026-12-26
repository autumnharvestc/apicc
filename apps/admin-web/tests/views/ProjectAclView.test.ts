// @vitest-environment jsdom
// M4-A 任务 5：ProjectAclView 测试（裁定 A/B/C）——项目选择来自 tree.projects（name+path+myRole
// 展示，裁定 C）；NONE 与「删行恢复继承」语义显式区分（NONE 行仍在显示 NONE；DELETE 行消失；
// 页面 noneHint 文案钉住，裁定 B/i18n 审校点）；添加行（任务 6：userPicker 用户名搜索下拉——
// 成员+非成员候选合并，选中 username 提交解析为 userId，id 不再手输，§3.3 可预设）。
// 直达 URL 挂载（replaceState 到 ACL 路径）；antd 传送门走 body 作用域查询 + waitForBody 轮询；
// a-select 经组件实例事件驱动（desktop 先例）；候选 debounce 用 until 真实定时器轮询（同 MembersView）；
// 候选搜索失败 → candidatesError 就地上屏（acl-candidates-error，双通道口径，终审 Important 1）。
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
const USER = { id: "u-1", username: "alice", displayName: "Alice" };
const TREE = {
  workspaceId: "ws-1",
  rootVersion: 7,
  files: [],
  projects: [
    { id: "p-1", name: "订单", path: "groups/后端/projects/订单", myRole: "OWNER" },
    { id: "p-2", name: "库存", path: "groups/后端/projects/库存", myRole: "EDITOR" },
  ],
};
const MEMBERS = [
  { userId: "u-1", username: "alice", displayName: "Alice", role: "OWNER" },
  { userId: "u-2", username: "bob", displayName: "Bob", role: "EDITOR" },
];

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

it('cancelling a role change leaves the open capability draft visible and does not submit',async()=>{
  const {wrapper,calls}=await mountAcl(aclHandler());
  antdSelect(wrapper,'acl-project-select').vm.$emit('update:value','p-2');await flushPromises();
  await wrapper.get('[data-testid=acl-capabilities-u-2]').trigger('click');await flushPromises();
  const input='[data-testid="capability-input-task.execute"]';
  await wrapper.get(input).setValue('deny');
  antdSelect(wrapper,'acl-role-u-2').vm.$emit('change','ADMIN');await flushPromises();
  const cancel=document.querySelector<HTMLButtonElement>('[data-testid="leave-cancel"]');
  expect(cancel).toBeTruthy();
  cancel!.click();await flushPromises();
  await vi.waitFor(()=>expect(document.querySelector('[data-testid="leave-cancel"]')).toBeNull());
  expect(wrapper.get('[data-testid=acl-capability-editor] .section-title').text()).toContain('u-2');
  expect(antdSelect(wrapper,'acl-project-select').props("value")).toBe('p-2');
  expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
  expect((wrapper.get(input).element as HTMLSelectElement).value).toBe('deny');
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

/** 轮询等待传送门元素出现（气泡挂载跨宏任务，先例同 MembersView）。 */
async function waitForBody(testid: string): Promise<DOMWrapper<Element>> {
  for (let i = 0; i < 40; i += 1) {
    const w = bodyFind(testid);
    if (w) return w;
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`document.body 中未出现 [data-testid="${testid}"]（轮询超时）`);
}

/** 轮询等待条件成立（真实定时器，供候选 debounce 落地；120×25ms 上限 3s，同 MembersView）。 */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
    await flushPromises();
  }
  throw new Error("条件未在时限内满足");
}

function antdSelect(wrapper: VueWrapper, testid: string) {
  const found = wrapper.findAllComponents({ name: "ASelect" }).find((c) => c.attributes("data-testid") === testid);
  if (!found) throw new Error(`ASelect 未找到: ${testid}`);
  return found;
}

/** ACL 面可变链路：P2 的 ACL 行与 tree.projects[].myRole 随 PUT/DELETE 联动。 */
function aclHandler(opts?: {
  onPut?: (req: CapturedRequest) => Response | Promise<Response>;
  candidates?: Array<{ id: string; username: string; displayName: string }>;
  /** 置位后 member-candidates 返回 500（候选搜索失败用例，同 MembersView candidatesError 口径）。 */
  candidatesError?: string;
}): FetchHandler {
  let p2Denied = false;
  const aclByProject: Record<string, Array<{ userId: string; role: string }>> = { "p-1": [], "p-2": [{ userId: "u-2", role: "VIEWER" }] };
  return (req) => {
    const { method, url } = req;
    if(method==='GET'&&url.includes('/access-members/'))return json(200,member(url.split('/').at(-1),{revision:1}));
    if(method==='GET'&&url.endsWith('/access-projects'))return json(200,[{id:'p-1',name:'订单',contentReadable:true},{id:'p-2',name:'库存',contentReadable:!p2Denied}]);
    if (url === `${BASE}/me`) return json(200, USER);
    if (url === `${BASE}/workspaces/ws-1` && method === "GET") return json(200, { id: "ws-1", name: "团队空间", myRole: "OWNER", memberCount: 2 });
    if (url === `${BASE}/workspaces/ws-1/members` && method === "GET") return json(200, MEMBERS);
    if (url.includes("member-candidates")) {
      if (opts?.candidatesError) return json(500, { code: "server_error", message: opts.candidatesError });
      return json(200, opts?.candidates ?? []);
    }
    if (url === `${BASE}/workspaces/ws-1/tree` && method === "GET") {
      return json(200, {
        ...TREE,
        projects: TREE.projects.map((p) => (p.id === "p-2" ? { ...p, myRole: p2Denied ? "NONE" : p.myRole } : p)),
      });
    }
    if (url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && method === "GET") return json(200, aclByProject["p-1"]!);
    if (url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && method === "PUT") {
      if (opts?.onPut) return opts.onPut(req);
      const body = req.body as { userId: string; role: string };
      const row = aclByProject["p-1"]!.find((r) => r.userId === body.userId);
      if (row) row.role = body.role;
      else aclByProject["p-1"]!.push({ userId: body.userId, role: body.role });
      return noContent();
    }
    if (url === `${BASE}/workspaces/ws-1/projects/p-2/acl` && method === "GET") return json(200, aclByProject["p-2"]!);
    if (url === `${BASE}/workspaces/ws-1/projects/p-2/acl` && method === "PUT") {
      if (opts?.onPut) return opts.onPut(req);
      const body = req.body as { userId: string; role: string };
      const row = aclByProject["p-2"]!.find((r) => r.userId === body.userId);
      if (row) row.role = body.role;
      else aclByProject["p-2"]!.push({ userId: body.userId, role: body.role });
      p2Denied = body.role === "NONE" && body.userId === "u-2";
      return noContent();
    }
    if (url.startsWith(`${BASE}/workspaces/ws-1/projects/p-2/acl`) && method === "DELETE") {
      const userId = new URL(url).searchParams.get("userId");
      const idx = aclByProject["p-2"]!.findIndex((r) => r.userId === userId);
      if (idx >= 0) aclByProject["p-2"]!.splice(idx, 1);
      p2Denied = false;
      return noContent();
    }
    return json(404, { code: "not_found", message: "未匹配的测试路由" });
  };
}

/** 直达 URL 装配：replaceState 到 ACL 路径 → mount（initialize + 初始导航即 ACL 页）。 */
async function mountAcl(handler: FetchHandler = aclHandler()) {
  localStorage.clear();
  localStorage.setItem(TOKEN_KEY, "tok-abc123");
  localStorage.setItem("apicc.admin.locale", "zh-CN"); // 钉住 zh 文案断言（jsdom navigator 为 en-US）
  window.history.replaceState(null, "", "/workspaces/ws-1/acl");
  const stub = fetchStub((req) => (req.url === `${BASE}/me` ? json(200, USER) : handler(req)));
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
  return { wrapper, router, workspaces, calls: stub.calls };
}

describe("ProjectAclView 项目选择（裁定 A/C）", () => {
  it("separates attachment maintenance, material metadata, credentials and task execution", async () => {
    const handler = aclHandler(), row = member("u-2");
    const capabilities = [...row.capabilities, ...["material.read", "attachment.manage"].map(code => ({ ...row.capabilities[0], code }))];
    const { wrapper, calls } = await mountAcl(req => req.url.endsWith("/access-members/u-2") ? json(200, { ...row, capabilities }) : handler(req));
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-2"); await flushPromises();
    await wrapper.get("[data-testid=acl-capabilities-u-2]").trigger("click"); await flushPromises();
    for (const [code, title, mode] of [["material.read","查看材料元数据","allow"],["attachment.manage","维护项目附件","deny"],["credential.manage","管理凭据","deny"],["task.execute","执行任务","allow"]] as const) {
      const input = wrapper.get('[data-testid="capability-input-' + code + '"]');
      expect(input.attributes("aria-label")).toBe(title);
      await input.setValue(mode);
    }
    await wrapper.get("[data-testid=capability-save]").trigger("click"); await flushPromises();
    expect(calls.find(call => call.method === "PUT")?.body).toMatchObject({ capabilities: { "task.execute":"allow", "credential.manage":"deny", "material.read":"allow", "attachment.manage":"deny" } });
  });
  it('I8 pending ACL actions remain in a local scroll table with full long-name access',async()=>{
    const name='非常长的项目名称 / Long project name '.repeat(12);const handler=pendingHandler();const {wrapper}=await mountAcl(req=>req.url.endsWith('/access-projects')?json(200,[{id:'p-1',name,contentReadable:false}]):handler(req));
    expect(wrapper.text()).toContain('待重新确认');expect(wrapper.get('[data-testid=acl-confirm-inheritance-u-2]').text()).toContain('确认恢复继承');
    expect.soft(wrapper.get('[data-testid=acl-table] .ant-table-content').attributes('style')??'').toContain('overflow-x: auto');
    expect.soft(wrapper.get('[data-testid=acl-project-select] .ant-select-selection-item').attributes('title')).toContain(name);
    expect.soft(wrapper.findAll('[data-testid=acl-table] colgroup col').some(col=>(col.attributes('style')??'').includes('900px'))).toBe(true);
  });
  it.each(['new-project','new-edit'] as const)('I2 old project capability save preserves a %s draft',async(mode)=>{
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});const handler=aclHandler();const {wrapper,calls}=await mountAcl(req=>req.method==='PUT'&&req.url.includes('/access-members/')?gate:handler(req));
    antdSelect(wrapper,'acl-project-select').vm.$emit('update:value','p-2');await flushPromises();expect(wrapper.text()).toContain('u-2');await wrapper.get('[data-testid=acl-capabilities-u-2]').trigger('click');await flushPromises();
    await wrapper.get('[data-testid="capability-input-script.edit"]').setValue('deny');await wrapper.get('[data-testid=capability-save]').trigger('click');await flushPromises();expect(calls.find(call=>call.method==='PUT')?.body).toEqual({expectedRevision:1,capabilities:{'script.edit':'deny'}});
    if(mode==='new-project'){antdSelect(wrapper,'acl-project-select').vm.$emit('update:value','p-1');await flushPromises();antdSelect(wrapper,'acl-project-select').vm.$emit('update:value','p-2');await flushPromises();await wrapper.get('[data-testid=acl-capabilities-u-2]').trigger('click');await flushPromises();}
    await wrapper.get('[data-testid="capability-input-task.execute"]').setValue('deny');release(json(200,member('u-2',{revision:2})));await flushPromises();
    expect((wrapper.get('[data-testid="capability-input-task.execute"]').element as HTMLSelectElement).value).toBe('deny');
  });
  it('T10 project member capability edit never confirms a pending role',async()=>{
    const {wrapper,calls}=await mountAcl(pendingHandler());expect(wrapper.text()).toContain('待重新确认');
    await wrapper.get('[data-testid=acl-capabilities-u-2]').trigger('click');await flushPromises();const editor=wrapper.get('[data-testid=acl-capability-editor]');
    await editor.get('[data-testid="capability-input-history.read"]').setValue('deny');
    const save = editor.get('[data-testid=capability-save]');
    expect(save.text()).toBe('保存');
    const request = save.trigger('click');
    await save.trigger('click');
    expect(save.attributes('disabled')).toBeDefined();
    expect(save.text()).toBe('保存中…');
    await request;await flushPromises();
    expect(calls.filter(c=>c.method==='PUT').map(c=>({url:c.url,body:c.body}))).toEqual([{url:`${BASE}/workspaces/ws-1/projects/p-1/access-members/u-2`,body:{expectedRevision:8,capabilities:{'history.read':'deny'}}}]);
  });
  it('T10 a new project requires its own new override choice',async()=>{
    const pending=pendingHandler();const {wrapper,calls}=await mountAcl(req=>req.url.endsWith('/access-projects')?json(200,[{id:'p-1',name:'订单',contentReadable:false},{id:'p-2',name:'库存',contentReadable:false}]):pending(req));
    expect(wrapper.text()).toContain('待重新确认');await wrapper.get('[data-testid=acl-new-role-u-2]').setValue('VIEWER');expect(wrapper.get('[data-testid=acl-confirm-override-u-2]').attributes('disabled')).toBeUndefined();
    antdSelect(wrapper,'acl-project-select').vm.$emit('update:value','p-2');await flushPromises();expect(wrapper.text()).toContain('待重新确认');
    expect(wrapper.get('[data-testid=acl-confirm-override-u-2]').attributes('disabled')).toBeDefined();expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
  });
  it('T10 ACL conflict preserves a chosen role, reloads the actual scope and keeps NONE explicit',async()=>{
    let revision=8;const legacy=aclHandler();
    const {wrapper,calls}=await mountAcl(req=>{
      if(req.url.endsWith('/access-projects'))return json(200,[{id:'p-1',name:'订单',contentReadable:false}]);
      if(req.url.endsWith('/projects/p-1/access-members/u-2'))return json(200,member('u-2',{revision,projectOverride:'NONE',overrideState:'explicit-none',effectiveRole:null}));
      if(req.method==='GET'&&req.url.endsWith('/acl'))return json(200,[{userId:'u-2',role:'NONE'}]);
      if(req.method==='PUT')return json(409,{code:'access_revision_conflict',message:'revision conflict'});
      return legacy(req);
    });
    expect(wrapper.text()).toContain('拒绝访问（NONE）');
    antdSelect(wrapper,'acl-role-u-2').vm.$emit('change','VIEWER');await flushPromises();
    expect(calls.find(c=>c.method==='PUT')?.body).toEqual({userId:'u-2',role:'VIEWER',expectedRevision:8});
    expect.soft(wrapper.get('[data-testid=acl-role-u-2]').text()).toContain('VIEWER');
    const count=calls.length;revision=9;
    await wrapper.get('[data-testid=acl-reload-u-2]').trigger('click');await flushPromises();
    expect.soft(calls.slice(count).map(c=>({method:c.method,url:c.url}))).toEqual([{method:'GET',url:`${BASE}/workspaces/ws-1/projects/p-1/access-members/u-2`}]);
    expect.soft(wrapper.text()).toContain('当前修订: 9');
    expect.soft(wrapper.text()).toContain('当前角色: 拒绝访问（NONE）');expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1);
  });
  function pendingHandler():FetchHandler {
    const legacy=aclHandler();
    return req=>{
      if(req.url.endsWith('/access-projects'))return json(200,[{id:'p-1',name:'订单',contentReadable:false}]);
      if(req.url.includes('/access-members/'))return json(200,member('u-2',{projectOverride:'EDITOR',overrideState:'pending-confirmation',effectiveRole:null}));
      if(req.url.endsWith('/acl')&&req.method==='GET')return json(200,[{userId:'u-2',role:'EDITOR'}]);
      return legacy(req);
    };
  }
  it('T10 pending override requires a newly chosen role before the explicit command',async()=>{
    const {wrapper,calls}=await mountAcl(pendingHandler());
    expect(wrapper.text()).toContain('待重新确认');
    expect(wrapper.get('[data-testid=acl-confirm-override-u-2]').attributes('disabled')).toBeDefined();
    expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
  });
  it('T10 inheritance has its own explicit versioned command',async()=>{
    const {wrapper,calls}=await mountAcl(pendingHandler());
    expect(wrapper.text()).toContain('待重新确认');
    await wrapper.get('[data-testid=acl-confirm-inheritance-u-2]').trigger('click');await flushPromises();
    expect(calls.filter(c=>c.method==='PUT').map(c=>c.body)).toEqual([{expectedRevision:8,action:'confirm-inheritance'}]);
  });
  it('T10 explicit override sends the newly selected role rather than the stored stale role',async()=>{
    const {wrapper,calls}=await mountAcl(pendingHandler());expect(wrapper.text()).toContain('待重新确认');
    await wrapper.get('[data-testid=acl-new-role-u-2]').setValue('VIEWER');
    expect(wrapper.get('[data-testid=acl-confirm-override-u-2]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid=acl-confirm-override-u-2]').trigger('click');await flushPromises();
    expect(calls.filter(c=>c.method==='PUT').map(c=>c.body)).toEqual([{expectedRevision:8,action:'confirm-override',role:'VIEWER'}]);
  });
  it('T10 management directory keeps a NONE project recoverable and pending recovery explicit',async()=>{
    const {wrapper,calls}=await mountAcl(req=>{
      if(req.url.endsWith('/access-projects'))return json(200,[{id:'p-1',name:'订单',contentReadable:false}]);
      if(req.url.includes('/access-members/'))return json(200,member('u-2',{projectOverride:'EDITOR',overrideState:'pending-confirmation',effectiveRole:null}));
      if(req.url.endsWith('/acl')&&req.method==='GET')return json(200,[{userId:'u-2',role:'EDITOR'}]);
      return aclHandler()(req);
    });
    expect(wrapper.find('[data-testid=acl-view]').exists()).toBe(true);
    expect.soft(wrapper.text()).toContain('不可读内容');
    expect.soft(wrapper.text()).toContain('待重新确认');
    expect.soft(wrapper.text()).toContain('确认恢复继承');
    expect.soft(wrapper.text()).toContain('确认新覆盖');
    expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
  });
  it("项目下拉来自 tree.projects：默认选第一个项目，选项含 name/path/myRole；ACL 行表渲染", async () => {
    const { wrapper, workspaces, calls } = await mountAcl();
    expect(wrapper.find("[data-testid=acl-view]").exists()).toBe(true);
    expect(workspaces.tree?.projects).toHaveLength(2);
    const options = antdSelect(wrapper, "acl-project-select").props("options") as Array<{ value: string; label: string }>;
    expect(options.map((o) => o.value)).toEqual(["p-1", "p-2"]);
    expect(options[0]!.label).toContain("订单");
    expect(options[0]!.label).toContain("内容可读"); // directory is not a content tree
    // 默认选中第一个项目 → GET acl → 行渲染
    expect(calls.some((c) => c.method === "GET" && c.url === `${BASE}/workspaces/ws-1/projects/p-1/acl`)).toBe(true);
    // p-1 无 ACL 行 → 空表：antd 渲染「暂无数据」行（zh locale），无数据行
    expect(workspaces.aclEntries).toHaveLength(0);
    expect(wrapper.text()).toContain("暂无数据");
  });

  it("切换项目 → 加载对应 ACL 行（p-2 一行 VIEWER）；添加行输入随切换复位（终审顺手⑦）", async () => {
    const { wrapper } = await mountAcl();
    await wrapper.find("[data-testid=acl-add-userid] input").setValue("u-9"); // 旧项目的添加行输入
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-2");
    await flushPromises();
    await flushPromises();
    expect((wrapper.find("[data-testid=acl-add-userid] input").element as HTMLInputElement).value).toBe(""); // 复位
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("u-2");
    expect(rows[0]!.text()).toContain("VIEWER");
  });
});

describe("ProjectAclView NONE 与删行语义（裁定 B：显式区分）", () => {
  it("NONE：改角色选「拒绝访问（NONE）」→ PUT role=NONE → 行仍在且显示 NONE 文案", async () => {
    const { wrapper, calls } = await mountAcl();
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-2");
    await flushPromises();
    await flushPromises();
    antdSelect(wrapper, "acl-role-u-2").vm.$emit("change", "NONE");
    await flushPromises();
    await flushPromises();
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/projects/p-2/acl`);
    expect(put!.body).toEqual({ userId: "u-2", role: "NONE", expectedRevision:1 });
    // 行仍在（NONE 是明确拒绝，非删除）且文案显式
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("拒绝访问（NONE）");
    // 项目 myRole 联动更新（tree 重载后 NONE）
    expect(wrapper.find("[data-testid=acl-project-myrole]").text()).toContain("不可读内容");
  });

  it("删行（popconfirm 确认）→ DELETE ?userId= → 行消失（恢复继承）", async () => {
    const { wrapper, workspaces, calls } = await mountAcl();
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-2");
    await flushPromises();
    await flushPromises();
    await wrapper.find("[data-testid=acl-delete-u-2]").trigger("click");
    await waitForBody("acl-delete-confirm");
    await expectBody("acl-delete-confirm").trigger("click");
    await flushPromises();
    await flushPromises();
    const del = calls.find((c) => c.method === "DELETE" && c.url.startsWith(`${BASE}/workspaces/ws-1/projects/p-2/acl`));
    expect(del!.url).toBe(`${BASE}/workspaces/ws-1/projects/p-2/acl?userId=u-2&expectedRevision=1`);
    expect(workspaces.aclEntries).toHaveLength(0); // 行消失 = 恢复工作区角色继承
    expect(wrapper.text()).toContain("暂无数据");
  });

  it("NONE 与继承的语义区分文案上屏（i18n 审校点，裁定 B）", async () => {
    const { wrapper } = await mountAcl();
    const hint = wrapper.find("[data-testid=acl-none-hint]").text();
    expect(hint).toContain("NONE");
    expect(hint).toContain("明确拒绝");
    expect(hint).toContain("恢复工作区角色继承");
  });
});

describe("ProjectAclView 添加行（任务 6：userPicker 搜索下拉，id 不再手输）", () => {
  it('T10 ACL candidate read must finish before add admits a write',async()=>{
    let release!:(response:Response)=>void;const gate=new Promise<Response>(resolve=>{release=resolve;});const handler=aclHandler();const {wrapper,calls}=await mountAcl(req=>req.method==='GET'&&req.url.endsWith('/projects/p-1/access-members/u-2')?gate:handler(req));
    expect(wrapper.text()).toContain('订单');await wrapper.get('[data-testid=acl-add-userid] input').setValue('bob');await flushPromises();
    expect.soft((wrapper.get('[data-testid=acl-add-submit]').element as HTMLButtonElement).disabled).toBe(true);await wrapper.get('[data-testid=acl-add-submit]').trigger('click');await flushPromises();release(json(200,member('u-2',{revision:17})));await flushPromises();expect(calls.filter(c=>c.method==='PUT')).toHaveLength(0);
  });
  it('T10 chosen ACL candidate displays retained NONE and revision before explicit add',async()=>{
    let revision=17;const handler=aclHandler();const {wrapper,calls}=await mountAcl(req=>req.method==='GET'&&req.url.includes('/projects/p-1/access-members/')?json(200,member('u-2',{revision,projectOverride:'NONE',overrideState:'confirmed'})):req.method==='PUT'?json(409,{code:'access_revision_conflict',message:'changed'}):handler(req));
    expect(wrapper.text()).toContain('订单');await wrapper.get('[data-testid=acl-add-userid] input').setValue('bob');await flushPromises();
    expect.soft(calls.some(c=>c.url.endsWith('/projects/p-1/access-members/u-2'))).toBe(true);expect.soft(wrapper.text()).toContain('当前修订: 17');expect.soft(wrapper.text()).toContain('NONE');
    revision=18;const before=calls.length;await wrapper.get('[data-testid=acl-add-submit]').trigger('click');await flushPromises();
    expect.soft(calls.slice(before).filter(c=>c.method==='GET')).toHaveLength(0);expect(calls.find(c=>c.method==='PUT')?.body).toEqual({userId:'u-2',role:'VIEWER',expectedRevision:17});
  });
  it.each([['inherited','继承工作区角色'],['explicit-none','显式无项目权限'],['future-state','future-state']])('T12 ACL candidate status %s is readable and unknown values are retained',async(state,label)=>{
    const handler=aclHandler();const {wrapper}=await mountAcl(req=>req.method==='GET'&&req.url.includes('/projects/p-1/access-members/')?json(200,member('u-2',{overrideState:state})):handler(req));
    await wrapper.get('[data-testid=acl-add-userid] input').setValue('bob');await flushPromises();
    expect(wrapper.get('[data-testid=acl-add-scope]').text()).toContain(label);
  });
  it("下拉选中现有成员（username 作键）→ PUT 携解析后的 userId → 行出现", async () => {
    const { wrapper, calls } = await mountAcl();
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-1"); // p-1 无行
    await flushPromises();
    await flushPromises();
    await wrapper.find("[data-testid=acl-add-userid] input").setValue("bob"); // 成员选项 value=username
    antdSelect(wrapper, "acl-add-role").vm.$emit("update:value", "EDITOR"); // v-model:value 绑定（emit change 不改模型）
    await flushPromises(); // 等待所选 scope 展示，再由原按钮明确写
    await wrapper.find("[data-testid=acl-add-submit]").trigger("click");
    await flushPromises();
    await flushPromises();
    const put = calls.find((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/projects/p-1/acl`);
    expect(put!.body).toEqual({ userId: "u-2", role: "EDITOR", expectedRevision:1 }); // username=bob 解析回内部 id
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("u-2");
  });

  it("ACL 可搜索首屏以外第 51 名现有成员，读取项目版本后提交，保留原成员页", async () => {
    const base = aclHandler();
    const people = Array.from({ length: 51 }, (_, i) => ({
      userId: "u-" + (i + 1), username: "staff-" + (i + 1), displayName: "职员 " + (i + 1),
      role: "EDITOR", effectiveRole: "EDITOR", managed: false, disabled: false, revision: 7,
    }));
    const { wrapper, calls, workspaces } = await mountAcl(req => {
      if (req.url.includes("/team?")) {
        const query = new URL(req.url).searchParams;
        const results = people.filter(row => row.username.includes(query.get("search") ?? ""));
        return json(200, {total: results.length, items: results.slice(0, 50), ownerId: "u-1", ownerRevision: 1});
      }
      if (req.url.endsWith("/projects/p-1/access-members/u-51")) return json(200, member("u-51", { revision: 12 }));
      return base(req);
    });
    expect(workspaces.members).toHaveLength(50);
    await wrapper.get("[data-testid=acl-add-userid] input").setValue("staff-51");
    await until(() => calls.some(c => c.url.includes("member-candidates")));
    await flushPromises();
    expect(workspaces.candidates).toContainEqual({id:"u-51", username:"staff-51", displayName:"职员 51"});
    expect(workspaces.teamPage).toMatchObject({ offset: 0, total: 51, search: "" });
    expect(workspaces.members).toHaveLength(50);
    expect(calls.filter(c => c.url.includes("/access-members/")).map(c => c.url)).toEqual([
      BASE + "/workspaces/ws-1/projects/p-1/access-members/u-51",
    ]);
    await wrapper.get("[data-testid=acl-add-submit]").trigger("click");
    await flushPromises();
    expect(calls.filter(c => c.method === "PUT").map(c => c.body)).toEqual([
      {userId: "u-51", role: "VIEWER", expectedRevision: 12},
    ]);
  });

  it("ACL 添加行：候选搜索选中非成员 → PUT acl 携解析后的 id", async () => {
    const { wrapper, calls } = await mountAcl(aclHandler({ candidates: [{ id: "u-9", username: "dave", displayName: "Dave" }] }));
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-1");
    await flushPromises();
    await flushPromises();
    const input = wrapper.find('[data-testid="acl-add-userid"] input');
    await input.setValue("dav"); // 触发候选搜索（debounce 300ms 后远搜）
    await until(() => calls.some((c) => c.url.includes("member-candidates")));
    await flushPromises();
    await input.setValue("dave"); // 模拟从下拉选中（v-model=username）
    await flushPromises();
    await wrapper.find('[data-testid="acl-add-submit"]').trigger("click");
    await flushPromises();
    await flushPromises();
    expect(
      calls.some((c) => c.method === "PUT" && c.url === `${BASE}/workspaces/ws-1/projects/p-1/acl` && JSON.stringify(c.body ?? {}).includes("u-9")),
    ).toBe(true);
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("u-9");
  });

  it("手输未命中文本提交 → 校验错误（请从下拉中选择用户）、不发 PUT（id 不再直提）", async () => {
    const { wrapper, calls } = await mountAcl();
    antdSelect(wrapper, "acl-project-select").vm.$emit("update:value", "p-1");
    await flushPromises();
    await flushPromises();
    await wrapper.find("[data-testid=acl-add-userid] input").setValue("u-9"); // 任意手输（非 username）
    await wrapper.find("[data-testid=acl-add-submit]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-testid=acl-add-error]").exists()).toBe(true);
    expect(wrapper.find("[data-testid=acl-add-error]").text()).toContain("请从下拉中选择用户");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("添加行角色选项含 NONE 不含 OWNER（ACL 角色域 NONE/VIEWER/EDITOR/ADMIN）；空选提交本地校验", async () => {
    const { wrapper, calls } = await mountAcl();
    const options = antdSelect(wrapper, "acl-add-role").props("options") as Array<{ value: string }>;
    expect(options.map((o) => o.value)).toEqual(["NONE", "VIEWER", "EDITOR", "ADMIN"]);
    await wrapper.find("[data-testid=acl-add-submit]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-testid=acl-add-error]").exists()).toBe(true);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("候选搜索失败 → candidatesError 就地上屏（acl-candidates-error，与顶部 aclError 双通道）", async () => {
    const { wrapper, calls, workspaces } = await mountAcl(aclHandler({ candidatesError: "候选服务暂不可用" }));
    await wrapper.find('[data-testid="acl-add-userid"] input').setValue("dav");
    await until(() => calls.some((c) => c.url.includes("member-candidates")));
    await flushPromises();
    expect(workspaces.candidatesError).toBe("候选服务暂不可用");
    expect(wrapper.find('[data-testid="acl-candidates-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="acl-candidates-error"]').text()).toContain("候选服务暂不可用");
  });
});

it.each(['zh-CN','en'])('P4a ACL labels keep explicit denial separate from inheritance in %s',async(locale)=>{
 const {wrapper,calls}=await mountAcl();
 await wrapper.get('[data-testid=layout-locale]').setValue(locale);
 antdSelect(wrapper,'acl-project-select').vm.$emit('update:value','p-2');await flushPromises();await flushPromises();
 const options=antdSelect(wrapper,'acl-role-u-2').props('options') as Array<{value:string;label:string}>;
 expect(options.find(o=>o.value==='VIEWER')?.label).toBe(locale==='zh-CN'?'查看者 (VIEWER)':'Viewer (VIEWER)');
 expect(options.map(o=>o.value)).toEqual(['NONE','VIEWER','EDITOR','ADMIN']);
 expect(options[0]!.label).toContain('NONE');
 antdSelect(wrapper,'acl-role-u-2').vm.$emit('change','NONE');await flushPromises();
 expect(calls.find(c=>c.method==='PUT')?.body).toMatchObject({role:'NONE',expectedRevision:1});
 expect(calls.filter(c=>c.method==='DELETE')).toHaveLength(0);
});

it.each(['zh-CN','en'] as const)('P4a candidate ACL summary uses role labels in %s',async(locale)=>{
 const base=aclHandler();const {wrapper,calls}=await mountAcl(req=>req.method==='GET'&&req.url.includes('/projects/p-1/access-members/')?json(200,member('u-2',{workspaceRole:'EDITOR',projectOverride:'NONE',overrideState:'active'})):base(req));
 await wrapper.get('[data-testid=layout-locale]').setValue(locale);await wrapper.get('[data-testid=acl-add-userid] input').setValue('bob');await flushPromises();
 expect(wrapper.get('[data-testid=acl-add-scope]').text()).toContain(locale==='zh-CN'?'编辑者 (EDITOR)':'Editor (EDITOR)');
 expect(wrapper.get('[data-testid=acl-add-scope]').text()).toContain(locale==='zh-CN'?'拒绝访问（NONE）':'Deny access (NONE)');
 expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
});
