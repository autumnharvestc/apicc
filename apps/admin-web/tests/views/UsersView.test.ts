// @vitest-environment jsdom
// 任务 5：UsersView（控制台「用户管理」，超管专属）测试——清单渲染（username/displayName/平台角色
// tag/状态/createdAt）、创建 a-modal（client 载荷逐字断言 + 本地校验同注册口径 + 409 就近上屏）、
// 行内动作（停用/启用 POST disable|enable、重置密码受控 modal POST { newPassword }）、错误上屏
// 不抛出；LayoutView 菜单显隐（session.role=USER 无「用户管理」入口）与非超管直达 /users 守卫弹回。
// fetch 桩模式与 MembersView 测试同款；antd Modal 恒经传送门渲染于 body → 模态内元素 body 作用域查询。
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
const notFound = (): Response => json(404, { code: "not_found", message: "未匹配的测试路由" });

const BASE = "http://127.0.0.1:8080/api/v1";
const ME_SUPER = { id: "ad", username: "admin", displayName: "管理员", role: "SUPERADMIN" };
const ME_USER = { id: "u1", username: "alice", displayName: "Alice", role: "USER" };
const USERS = [
  { id: "u1", username: "alice", displayName: "Alice", role: "USER", disabled: false, createdAt: "2026-09-01T00:00:00Z",revision:1 },
  { id: "ad", username: "admin", displayName: "管理员", role: "SUPERADMIN", disabled: false, createdAt: "2026-08-01T00:00:00Z",revision:1 },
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

it('looks up one assignment and submits its displayed revision with a selected role',async()=>{
 const fallback=usersHandler();
 const {wrapper,calls}=await mountUsers(req=>{
  if(req.url.includes('/assignments'))return json(200,[{workspaceId:'3',name:'售后',role:'VIEWER'}]);
  if(req.url.includes('/workspace-role'))return req.method==='GET'?json(200,{workspaceId:'3',userId:'u1',role:'VIEWER',revision:41}):noContent();
  return fallback(req);
 });
 await wrapper.get('[data-testid="user-assign-u1"]').trigger('click');await flushPromises();
 await expectBody('assign-workspace-3').trigger('click');await flushPromises();
 const field=expectBody('assignment-role');await field.setValue('EDITOR');
 await expectBody('assignment-save').trigger('click');await flushPromises();
 expect(calls.find(req=>req.method==='PUT'&&req.url.includes('/workspace-role'))?.body).toEqual({workspaceId:'3',role:'EDITOR',expectedRevision:41});
});

it("平台任职和审计可续页，切换栏目或修改筛选后清除旧结果和导出", async () => {
  const fallback=usersHandler();
  const {wrapper,calls,i18n}=await mountUsers(req => {
    const offset=Number(new URL(req.url).searchParams.get("offset"));
    if (req.url.includes("/assignments")) return json(200,Array.from({length:101-offset},(_,i) => ({
      workspaceId:String(offset+i+1),name:"工作区 "+(offset+i+1),role:"EDITOR",
    })));
    if (req.url.includes("/governance-events")) return json(200,Array.from({length:201-offset},(_,i) => ({
      time:"2026-12-19T11:00:00Z",actor:"1",person:"2",workspace:null,project:null,agent:null,
      action:offset+i===200?"provider-logout":"session-revoke",method:offset?"oidc":"emergency",result:"success",
    })));
    return fallback(req);
  });
  await wrapper.get('[data-testid="user-assign-u1"]').trigger("click");
  await flushPromises();
  expect(bodyFind("assign-workspace-100")).toBeTruthy();
  expect(bodyFind("assign-workspace-101")).toBeNull();
  await expectBody("directory-next").trigger("click");
  await flushPromises();
  expect(bodyFind("assign-workspace-101")).toBeTruthy();
  expect(bodyFind("assign-workspace-1")).toBeNull();
  await expectBody("directory-previous").trigger("click");
  await flushPromises();
  expect(bodyFind("assign-workspace-1")).toBeTruthy();
  await expectBody("directory-audit").trigger("click");
  await flushPromises();
  expect(expectBody("directory-events").findAll("article")).toHaveLength(200);
  expect(expectBody("directory-events").get("strong").text()).toBe("撤销会话");
  expect(expectBody("directory-events").get("article").text()).toContain("应急管理员");
  i18n.global.locale.value="en";
  await flushPromises();
  expect(expectBody("directory-events").get("strong").text()).toBe("Revoke session");
  expect(expectBody("directory-events").get("article").text()).toContain("Emergency administrator");
  expect(expectBody("directory-export").text()).toBe("Export current page");
  // Inspect the generated CSV before the browser saves it. The lookahead event belongs on page two.
  const createObjectURL=vi.fn((_file:Blob) => "blob:governance");
  const revokeObjectURL=vi.fn();
  const click=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});
  vi.stubGlobal("URL",Object.assign(class extends URL {},{createObjectURL,revokeObjectURL}));
  try {
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    await expectBody("directory-export").trigger("click");
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:governance");
    const file=createObjectURL.mock.calls[0]![0];
    const csv=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result));
      reader.onerror=()=>reject(reader.error);
      reader.readAsText(file);
    });
    expect(csv.split("\r\n")).toHaveLength(201);
    expect(csv).toContain("session-revoke");
    expect(csv).not.toContain("provider-logout");
  } finally {
    vi.useRealTimers();
    click.mockRestore();
    vi.unstubAllGlobals();
  }
  i18n.global.locale.value="zh-CN";
  await expectBody("directory-next").trigger("click");
  await flushPromises();
  expect(expectBody("directory-events").findAll("article")).toHaveLength(1);
  expect(expectBody("directory-events").get("strong").text()).toBe("退出身份源");
  expect(calls.filter(req=>req.url.includes("/governance-events")).map(req=>{
    const query=new URL(req.url).searchParams;
    return [query.get("person"),query.get("offset")];
  })).toEqual([["u1","0"],["u1","200"]]);
  await expectBody("directory-person").setValue("7");
  expect(expectBody("directory-events").findAll("article")).toHaveLength(0);
  expect(expectBody("directory-export").attributes("disabled")).toBeDefined();
  expect(bodyFind("directory-previous")).toBeNull();
});

enableAutoUnmount(afterEach);

function bodyFind(testid: string): DOMWrapper<Element> | null {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  return el ? new DOMWrapper(el) : null;
}

function expectBody(testid: string): DOMWrapper<Element> {
  const w = bodyFind(testid);
  if (!w) throw new Error(`document.body 中找不到 [data-testid="${testid}"]（Modal 传送门未渲染？）`);
  return w;
}

const isPage = (url: string) => new URL(url).pathname === "/api/v1/admin/users/page";
function page(items: typeof USERS, matched = items.length, offset = 0, total = matched) {
  return json(200, {items, total, matched, offset, pageSize: 50});
}

/** 默认账号管理链路：清单 + 行内动作（可变 list 模拟 disable/enable 后的刷新结果）。 */
function usersHandler(opts?: {
  onCreate?: (req: CapturedRequest) => Response;
  onDisable?: (req: CapturedRequest) => Response;
  onEnable?: (req: CapturedRequest) => Response;
  onReset?: (req: CapturedRequest) => Response;
}): FetchHandler {
  const list = USERS.map((u) => ({ ...u }));
  return (req) => {
    const { method, url } = req;
    if (isPage(url) && method === "GET") return page(list);
    if (url === `${BASE}/admin/users` && method === "GET") return json(200, list);
    if (url === `${BASE}/admin/users` && method === "POST") {
      if (opts?.onCreate) return opts.onCreate(req);
      const body = req.body as { username: string; displayName: string };
      list.push({ id: body.username, username: body.username, displayName: body.displayName, role: "USER", disabled: false, createdAt: "2026-09-06T00:00:00Z",revision:1 });
      return json(201, { ...list[list.length - 1] });
    }
    if (url === `${BASE}/admin/users/u1/disable` && method === "POST") {
      if (opts?.onDisable) return opts.onDisable(req);
      const i = list.findIndex((u) => u.id === "u1");
      list[i] = { ...list[i]!, disabled: true };
      return noContent();
    }
    if (url === `${BASE}/admin/users/u1/enable` && method === "POST") {
      if (opts?.onEnable) return opts.onEnable(req);
      const i = list.findIndex((u) => u.id === "u1");
      list[i] = { ...list[i]!, disabled: false };
      return noContent();
    }
    if (url === `${BASE}/admin/users/u1/password-reset` && method === "POST") {
      return opts?.onReset ? opts.onReset(req) : noContent();
    }
    if (url === `${BASE}/workspaces` && method === "GET") return json(200, []); // 列表页兜底（菜单显隐用例落点）
    return notFound();
  };
}

/** 直达 URL 装配：replaceState 到目标路径 → mount（initialize + 初始导航即目标页）。 */
async function mountUsers(
  handler: FetchHandler,
  opts: { me?: typeof ME_SUPER | typeof ME_USER; path?: string; productionTiming?: boolean } = {},
) {
  localStorage.clear();
  localStorage.setItem(TOKEN_KEY, "tok-abc123");
  localStorage.setItem("apicc.admin.locale", "zh-CN"); // 钉住 zh 文案断言（jsdom navigator 为 en-US）
  window.history.replaceState(null, "", opts.path ?? "/users");
  const stub = fetchStub((req) => (req.url === `${BASE}/me` ? json(200, opts.me ?? ME_SUPER) : handler(req)));
  const client = createAdminClient({ baseUrl: BASE, fetch: stub.impl });
  const session = createSessionStore({ client, storage: localStorage });
  const workspaces = createWorkspacesStore({ client });
  const users = createUsersStore({ client });
  const org = createOrgStore({ client });
  // productionTiming=true 模拟 main.ts 真实时序（任务 5 审查重要 1 回归锚点）：initialize 不等待
  // 即装配路由，守卫 await 其收口后再评估 requiresSuperadmin；缺省 = 先 await initialize 再 mount
  // （首航前会话已确定的便捷时序）。
  let sessionReady: Promise<void> | undefined;
  if (opts.productionTiming === true) {
    sessionReady = session.initialize(); // 不等待
  } else {
    await session.initialize(); // 验活落 token + role，守卫首航即见确定态
  }
  const router = createAppRouter({ session, workspaces, users, org, client, sessionReady });
  const { i18n } = createAdminI18n();
  const wrapper: VueWrapper = mount(App, { global: { plugins: [i18n, router] } });
  await router.isReady();
  await flushPromises();
  await flushPromises();
  return { wrapper, router, session, users, calls: stub.calls, i18n };
}

it("combines server filters, navigates both ways and retains the selection when disabling the last match",async()=>{
  const remote={...USERS[0]!,username:"cross-page",displayName:"跨页",revision:37};
  let changed=false;
  const {wrapper,calls,i18n}=await mountUsers(req=>{
    if(req.url.endsWith("/u1/disable") && req.method==="POST"){changed=true;return noContent();}
    if(!isPage(req.url))return notFound();
    const params=new URL(req.url).searchParams;
    if(params.get("search")==="跨页" && params.get("role")==="USER" && params.get("status")==="active")
      return changed?page([],0,0,1000):page([remote],1,0,1000);
    return params.get("offset")==="50"?page([remote],51,50):page([USERS[1]!],51);
  });
  await wrapper.get("[data-testid=users-next]").trigger("click");await flushPromises();
  expect(wrapper.get("[data-testid=users-table]").text()).toContain("cross-page");
  expect(wrapper.get("[data-testid=users-next]").attributes("disabled")).toBeDefined();
  await wrapper.get("[data-testid=users-previous]").trigger("click");await flushPromises();
  await wrapper.get("[data-testid=users-search]").setValue("  跨页 ");
  await wrapper.get("[data-testid=users-role-filter]").setValue("USER");
  await wrapper.get("[data-testid=users-status-filter]").setValue("active");await flushPromises();
  const latest=()=>new URL(calls.filter(c=>isPage(c.url)).at(-1)!.url).searchParams;
  expect(Object.fromEntries(latest())).toMatchObject({search:"跨页",role:"USER",status:"active",offset:"0"});
  expect(wrapper.text()).toContain("1000");
  await wrapper.get("[data-testid=user-disable-u1]").trigger("click");await flushPromises();
  await expectBody("user-disable-confirm").trigger("click");await flushPromises();
  expect(calls.find(c=>c.url.endsWith("/u1/disable"))?.body).toEqual({expectedRevision:37});
  expect(latest().get("search")).toBe("跨页");
  expect(wrapper.find("[data-testid=user-disable-u1]").exists()).toBe(false);
  await wrapper.get("[data-testid=users-filter-clear]").trigger("click");await flushPromises();
  i18n.global.locale.value="en";await flushPromises();
  expect(wrapper.get("[data-testid=users-next]").text()).toContain("Next");
  expect(wrapper.get("[data-testid=users-table]").text()).toContain("admin");
});

it("loads eligible successors and approvers independently of the visible account page",async()=>{
  const outside={...USERS[0]!,id:"21",username:"outside"};
  const peer={...USERS[1]!,id:"22",username:"reviewer"};
  const {wrapper,calls}=await mountUsers(req=>{
    if(isPage(req.url))return page([USERS[0]!],101);
    if(req.url===BASE+"/admin/users")return json(200,[...USERS,outside,peer]);
    if(req.url.endsWith("/u1/transition"))return json(200,{revision:1,departed:false,approvalRequired:true,
      items:[{kind:"owner",workspaceId:"8",projectId:"0",objectId:"0",amount:1}],pending:[],
      workspaces:[{id:"8",name:"QA",candidates:["21"]}]});
    return notFound();
  });
  expect(calls.some(req=>req.url===BASE+"/admin/users")).toBe(false);
  await wrapper.get("[data-testid=user-handoff-u1]").trigger("click");await flushPromises();
  expect(expectBody("successor").text()).toContain("outside");
  await expectBody("transition-action").setValue("activation");await flushPromises();
  expect(expectBody("transition-approver").text()).toContain("reviewer");
  expect(expectBody("transition-approver").text()).not.toContain("admin");
  expect(wrapper.get("[data-testid=users-table]").text()).not.toContain("outside");
});

describe("UsersView 清单与行内动作（任务 5）", () => {
  it("清单渲染：username/displayName/平台角色 tag/状态/创建时间", async () => {
    const { wrapper, calls } = await mountUsers(usersHandler());
    expect(calls.some((c) => c.method === "GET" && isPage(c.url))).toBe(true);
    expect(calls.some((c) => c.method === "GET" && c.url === `${BASE}/admin/users`)).toBe(false);
    expect(wrapper.find("[data-testid=users-view]").exists()).toBe(true);
    const rows = wrapper.findAll("tbody tr[data-row-key]");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("alice");
    expect(rows[0]!.text()).toContain("Alice");
    expect(rows[0]!.text()).toContain("USER");
    expect(rows[0]!.text()).toContain("正常");
    expect(rows[1]!.text()).toContain("admin");
    expect(rows[1]!.text()).toContain("SUPERADMIN");
    expect(rows[1]!.get("time").attributes("title")).toBe("2026-08-01T00:00:00Z");
    expect(rows[1]!.get("time").text()).toMatch(/2026.*(GMT|UTC)/);
    expect(rows[1]!.get("time").text()).toContain(".000");
  });

  it("创建账号：空表单本地校验零请求；合法载荷逐字 POST /admin/users + 清单刷新 + 关闭", async () => {
    let posted: unknown;
    const list = USERS.map((u) => ({ ...u }));
    const { wrapper, calls } = await mountUsers((req) => {
      if (isPage(req.url) && req.method === "GET") return page(list);
      if (req.url === `${BASE}/admin/users` && req.method === "POST") {
        posted = req.body;
        const created = { id: "u2", username: "bob", displayName: "Bob", role: "USER", disabled: false, createdAt: "2026-09-06T00:00:00Z",revision:1 };
        list.push(created);
        return json(201, created);
      }
      return notFound();
    });
    await wrapper.find('[data-testid="users-create"]').trigger("click");
    await flushPromises();
    expectBody("users-form-username"); // 模态已开（内层元素判定）
    // 空表单：本地校验拦下，零 POST
    await expectBody("users-form-save").trigger("click");
    await flushPromises();
    expect(expectBody("users-form-error").text()).toContain("请输入用户名");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
    // 合法表单：POST 载荷逐字断言 + 自动刷新 + 关闭
    await expectBody("users-form-username").setValue("bob");
    await expectBody("users-form-password").setValue("password123");
    await expectBody("users-form-display").setValue("Bob");
    await expectBody("users-form-save").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(posted).toEqual({ username: "bob", password: "password123", displayName: "Bob" });
    expect(wrapper.findAll("tbody tr[data-row-key]")).toHaveLength(3);
    expect(bodyFind("users-form-username")).toBeNull(); // 成功关窗
  });

  it("停用 → POST disable + 清单刷新显示已停用（行内动作切换为启用）；启用 → POST enable", async () => {
    const { wrapper, calls } = await mountUsers(usersHandler());
    await wrapper.find('[data-testid="user-disable-u1"]').trigger("click");
    {
      await flushPromises();
      document.querySelector<HTMLElement>('[data-testid="user-disable-cancel"]')!.click();
      await flushPromises();
      expect(wrapper.find('[data-testid="user-disable-u1"]').exists()).toBe(true);
      await wrapper.get('[data-testid="user-disable-u1"]').trigger('click');
      await flushPromises();
      document.querySelector<HTMLElement>('[data-testid="user-disable-confirm"]')!.click();
      await flushPromises();
    }
    await flushPromises();
    await flushPromises();
    expect(calls.some((c) => c.method === "POST" && c.url === `${BASE}/admin/users/u1/disable`)).toBe(true);
    expect(wrapper.findAll("tbody tr[data-row-key]")[0]!.text()).toContain("已停用");
    expect(wrapper.find('[data-testid="user-enable-u1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="user-disable-u1"]').exists()).toBe(false);
    await wrapper.find('[data-testid="user-enable-u1"]').trigger("click");
    await flushPromises();
    await flushPromises();
    expect(calls.some((c) => c.method === "POST" && c.url === `${BASE}/admin/users/u1/enable`)).toBe(true);
    expect(wrapper.findAll("tbody tr[data-row-key]")[0]!.text()).toContain("正常");
  });

  it("重置密码：空新密码本地校验零请求；填新密码 → POST password-reset { newPassword } + 关闭", async () => {
    let resetBody: unknown;
    const { wrapper, calls } = await mountUsers((req) => {
      if (isPage(req.url) && req.method === "GET") return page(USERS);
      if (req.url === `${BASE}/admin/users/u1/password-reset` && req.method === "POST") {
        resetBody = req.body;
        return noContent();
      }
      return notFound();
    });
    await wrapper.find('[data-testid="user-reset-u1"]').trigger("click");
    await flushPromises();
    expectBody("users-reset-password"); // 模态已开
    await expectBody("users-reset-save").trigger("click");
    await flushPromises();
    expect(expectBody("users-reset-error").text()).toContain("密码至少 8 位");
    expect(calls.filter((c) => c.url.endsWith("/password-reset"))).toHaveLength(0);
    await expectBody("users-reset-password").setValue("newpassword8");
    await expectBody("users-reset-save").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(resetBody).toEqual({ newPassword: "newpassword8" });
    expect(bodyFind("users-reset-password")).toBeNull(); // 成功关窗
  });
});

describe("UsersView 错误面（上屏不抛出）", () => {
  it('create and password reset reject oversized UTF-8 secrets locally with a readable byte limit',async()=>{
    const {wrapper,calls}=await mountUsers(usersHandler());await wrapper.get('[data-testid="users-create"]').trigger('click');await flushPromises();await expectBody('users-form-username').setValue('synthetic');await expectBody('users-form-password').setValue('界'.repeat(25));await expectBody('users-form-display').setValue('Synthetic');await expectBody('users-form-save').trigger('click');await flushPromises();expect(expectBody('users-form-error').text()).toContain('72');expect(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/admin/users'))).toHaveLength(0);await expectBody('users-form-cancel').trigger('click');await wrapper.get('[data-testid="user-reset-u1"]').trigger('click');await flushPromises();await expectBody('users-reset-password').setValue('界'.repeat(25));await expectBody('users-reset-save').trigger('click');await flushPromises();expect(expectBody('users-reset-error').text()).toContain('72');expect(calls.filter(c=>c.url.endsWith('/password-reset'))).toHaveLength(0);
  });
  it("创建 409 username_taken → modal 内就近上屏、不关窗；取消后可再开", async () => {
    const { wrapper } = await mountUsers(usersHandler({ onCreate: () => json(409, { code: "username_taken", message: "用户名已存在" }) }));
    await wrapper.find('[data-testid="users-create"]').trigger("click");
    await flushPromises();
    await expectBody("users-form-username").setValue("alice");
    await expectBody("users-form-password").setValue("password123");
    await expectBody("users-form-display").setValue("Alice");
    await expectBody("users-form-save").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(expectBody("users-form-api-error").text()).toContain("用户名已存在");
    expect(bodyFind("users-form-username")).not.toBeNull(); // 失败不关窗
    await expectBody("users-form-cancel").trigger("click");
    await flushPromises();
    expect(bodyFind("users-form-username")).toBeNull(); // 取消关窗
  });

  it("停用失败（cannot_disable_self 模拟）→ 页顶 error 通道上屏、清单不动", async () => {
    const { wrapper, users } = await mountUsers(usersHandler({ onDisable: () => json(400, { code: "cannot_disable_self", message: "不能停用自己" }) }));
    await wrapper.find('[data-testid="user-disable-u1"]').trigger("click");
    {
      await flushPromises();
      document.querySelector<HTMLElement>('[data-testid="user-disable-cancel"]')!.click();
      await flushPromises();
      expect(wrapper.find('[data-testid="user-disable-u1"]').exists()).toBe(true);
      await wrapper.get('[data-testid="user-disable-u1"]').trigger('click');
      await flushPromises();
      document.querySelector<HTMLElement>('[data-testid="user-disable-confirm"]')!.click();
      await flushPromises();
    }
    await flushPromises();
    await flushPromises();
    expect(users.error).toBe("不能停用自己");
    expect(wrapper.find('[data-testid="users-error"]').text()).toContain("不能停用自己");
    expect(wrapper.findAll("tbody tr[data-row-key]")).toHaveLength(2); // 清单不动
  });

  it("清单拉取失败 → 页顶 error 上屏", async () => {
    const { wrapper } = await mountUsers(() => json(500, { code: "boom", message: "服务端故障" }));
    await flushPromises();
    expect(wrapper.find('[data-testid="users-error"]').text()).toContain("服务端故障");
  });
});

describe("用户管理入口显隐与守卫（session.role）", () => {
  it("SUPERADMIN：菜单含「用户管理」项，点击进入 /users 视图", async () => {
    const { wrapper, router } = await mountUsers(usersHandler(), { path: "/" });
    expect(wrapper.find('[data-testid="menu-users"]').exists()).toBe(true);
    await wrapper.find('[data-testid="menu-users"]').trigger("click");
    await flushPromises();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/users");
    expect(wrapper.find('[data-testid="users-view"]').exists()).toBe(true);
  });

  it("USER：菜单无「用户管理」项；直达 /users 被守卫弹回工作区列表", async () => {
    const { wrapper, router, session } = await mountUsers(usersHandler(), { me: ME_USER, path: "/" });
    expect(session.role).toBe("USER");
    expect(wrapper.find('[data-testid="menu-users"]').exists()).toBe(false);
    await router.push("/users");
    await flushPromises();
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("workspaces"); // 守卫重定向
    expect(wrapper.find('[data-testid="users-view"]').exists()).toBe(false);
  });

  it("生产装配时序（审查重要 1 回归）：超管深链 /users——守卫等验活收口，稳定落在 /users 不弹回", async () => {
    // mount 前不预先 await initialize（main.ts 真实时序）：首航时 /me 尚未落地
    const { wrapper, router, session } = await mountUsers(usersHandler(), { path: "/users", productionTiming: true });
    expect(session.role).toBe("SUPERADMIN"); // 验活已收口
    expect(router.currentRoute.value.path).toBe("/users"); // 未被弹回工作区列表
    expect(wrapper.find('[data-testid="users-view"]').exists()).toBe(true);
    expect(wrapper.findAll("tbody tr[data-row-key]")).toHaveLength(2); // 清单已渲染
  });

  it("生产装配时序：普通用户深链 /users 验活落地后仍被守卫弹回工作区列表", async () => {
    const { router, session } = await mountUsers(usersHandler(), { me: ME_USER, path: "/users", productionTiming: true });
    expect(session.role).toBe("USER");
    expect(router.currentRoute.value.name).toBe("workspaces"); // role 落地判 USER → 弹回
    expect(router.currentRoute.value.path).toBe("/workspaces");
  });
});

it.each(['zh-CN','en'])('P4a platform role labels change language without account writes in %s',async(locale)=>{
 const {wrapper,calls}=await mountUsers(usersHandler());
 await wrapper.get('[data-testid=layout-locale]').setValue(locale);await flushPromises();
 expect(wrapper.get('[data-testid=users-table]').text()).toContain(locale==='zh-CN'?'平台管理员 (SUPERADMIN)':'Platform administrator (SUPERADMIN)');
 expect(wrapper.get('[data-testid=users-table]').text()).toContain(locale==='zh-CN'?'普通用户 (USER)':'User (USER)');
 expect(calls.filter(c=>c.method!=='GET')).toHaveLength(0);
});

it("keeps platform account actions keyboard reachable with full, localized names", async () => {
  const {wrapper,i18n,calls}=await mountUsers(usersHandler());
  const controls=["handoff","assign","activate","reset","disable"].map(action=>wrapper.get(`[data-testid="user-${action}-u1"]`));
  const names=()=>controls.map(button=>button.attributes("aria-label")).join(" ");
  expect(names()).toMatch(/交接与审批.*工作区任职.*激活码.*重置密码.*停用/);
  i18n.global.locale.value="en";await flushPromises();
  expect(names()).toMatch(/Handoff and approval.*Memberships.*activation code.*Reset password.*Disable/i);
  for (const control of controls) {
    const button=control.element as HTMLButtonElement;
    expect(button.tagName).toBe("BUTTON");
    expect(button.disabled).toBe(false);
    expect(button.tabIndex).toBe(0);
    expect(button.getAttribute("aria-label")).toContain("alice");
    expect(button.getAttribute("aria-label")).toContain(control.text());
  }
  expect(calls.every(req=>req.method==="GET")).toBe(true);
});

it("explains why the current account cannot be disabled and issues a single activation code after confirmation",async()=>{
  const handler=usersHandler();
  const {wrapper,calls}=await mountUsers(req=>req.url.endsWith("/u1/activation")?json(200,{code:"synthetic-single-use",expiresAt:"2026-12-20T00:00:00Z"}):handler(req));
  expect(wrapper.get("[data-testid=user-disable-ad]").attributes("disabled")).toBeDefined();
  expect(wrapper.get("[data-testid=user-disable-ad]").attributes("title")).toMatch(/自己|own/i);
  await wrapper.get("[data-testid=user-activate-u1]").trigger("click");
  await flushPromises();
  expect(calls.filter(req=>req.url.endsWith("/activation"))).toHaveLength(0);
  await expectBody("activation-code-confirm").trigger("click");
  await flushPromises();
  expect(calls.filter(req=>req.url.endsWith("/activation"))).toHaveLength(1);
  expect(expectBody("activation-result").text()).toContain("synthetic-single-use");
});
