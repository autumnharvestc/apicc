// @vitest-environment jsdom
// M4-A 任务 2：LoginView 组件测试——经 App 装配（router-view + 路由 props 注入 store）驱动：
// 登录成功回跳 redirect 目标或 /、登录失败错误上屏留登录页、本地校验先行（裁定 D：不发请求
// 不经 error 通道）、注册成功提示并回登录页签（不建立登录态，desktop 同语义）、注册失败 409 上屏、
// 提交 loading。antd 适配沿用 desktop 先例：matchMedia 桩、flushPromises 驱动异步表单链。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, type VueWrapper } from "@vue/test-utils";
import { createAdminI18n } from "../../src/i18n/index.js";
import { createAdminClient } from "../../src/api/client.js";
import { createSessionStore } from "../../src/stores/session.js";
import { createWorkspacesStore } from "../../src/stores/workspaces.js";
import { createUsersStore } from "../../src/stores/users.js";
import { createOrgStore } from "../../src/stores/org.js";
import { createAppRouter } from "../../src/router/index.js";
import { loginTarget,rememberMemberTarget,consumeMemberTarget } from "../../src/router/memberPublication.js";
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
const USER = { id: "u-1", username: "alice", displayName: "Alice" };
const LOGIN_OK = { token: "tok-abc123", expiresAt: "2026-10-03T00:00:00Z", user: USER };

/** 默认路由表：登录/me/工作区清单（登录成功落到 /workspaces 时清单拉取不失败）。 */
function defaultHandler(req: CapturedRequest): Response {
  if (req.url.endsWith("/auth/config")) return json(200, { allowRegistration: true });
  if (req.url.endsWith("/auth/login")) return json(200, LOGIN_OK);
  if (req.url.endsWith("/workspaces") && req.method === "GET") return json(200, []);
  return json(200, USER);
}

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

enableAutoUnmount(afterEach);

interface Mounted {
  wrapper: VueWrapper;
  router: ReturnType<typeof createAppRouter>;
  session: ReturnType<typeof createSessionStore>;
  calls: CapturedRequest[];
}

/** 挂装配根 App（真实路由/store/i18n；jsdom 初始 URL = http://localhost/ → 守卫送 /login）。 */
async function mountApp(handler: FetchHandler = defaultHandler): Promise<Mounted> {
  // createWebHistory reads the browser URL before the first navigation, even after unmount.
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
  localStorage.clear();
  const stub = fetchStub(handler);
  const client = createAdminClient({ baseUrl: "http://127.0.0.1:8080/api/v1", fetch: stub.impl });
  const session = createSessionStore({ client, storage: localStorage });
  const workspaces = createWorkspacesStore({ client });
  const users = createUsersStore({ client });
  const org = createOrgStore({ client });
  const router = createAppRouter({ session, workspaces, users, org, client });
  const { i18n } = createAdminI18n();
  const wrapper = mount(App, { global: { plugins: [i18n, router] } });
  await router.isReady();
  await flushPromises();
  return { wrapper, router, session, calls: stub.calls };
}

async function fillLogin(wrapper: VueWrapper, username: string, password: string) {
  await wrapper.find("[data-testid=login-username]").setValue(username);
  await wrapper.find("[data-testid=login-password]").setValue(password);
}

async function fillRegister(wrapper: VueWrapper, username: string, displayName: string, password: string) {
  await wrapper.find("[data-testid=register-tab]").trigger("click");
  await flushPromises();
  await wrapper.find("[data-testid=register-username]").setValue(username);
  await wrapper.find("[data-testid=register-display-name]").setValue(displayName);
  await wrapper.find("[data-testid=register-password]").setValue(password);
}

describe("LoginView 登录流", () => {
  it("rechecks the original member URL after a sign-in in another tab and reevaluates access", async () => {
    const { wrapper, router, session, calls } = await mountApp(request =>
      request.url.endsWith("/me") ? json(200,{ ...USER,id:"9" }) :
        request.url.includes("/publications/3") ? json(403, { code: "forbidden" }) : defaultHandler(request));
    const path = "/workspaces/1/projects/2/publications/3";
    await router.replace({name:"login",query:{redirect:path}});
    session.notice = "switched";
    localStorage.setItem("apicc.admin.token","other-session");
    await flushPromises(); await wrapper.get('[data-testid="session-notice"] button').trigger("click"); await flushPromises(); await flushPromises();
    expect(session.user?.id).toBe("9");
    expect(router.currentRoute.value.fullPath).toBe(path);
    expect(calls.filter(call=>call.url.includes("/publications/3"))).toHaveLength(1);
    expect(wrapper.find('[data-testid="member-desktop-copy"]').exists()).toBe(false);
  });
  it("rejects invalid member redirects and off-site or duplicate redirect parameters", async () => {
    const {router} = await mountApp(), path = "/workspaces/1/projects/2/publications/3";
    for (const invalid of ["//host/path","/\\host",path+"?secret=value",path+"#fragment",[path,path],"/login",path+"/links/no"])
      expect(loginTarget(router,invalid)).toBe("/");
    expect(loginTarget(router,path+"/links/4")).toBe(path+"/links/4");
  });
  it("登录成功 → 回跳 redirect 目标（守卫带来的原路径）", async () => {
    const { wrapper, router, session, calls } = await mountApp();
    // 根路由先解析到工作区列表，守卫再保留该地址。
    expect(wrapper.get(".login-brand").text()).toContain("ApiTern");
    expect(wrapper.get(".login-brand img").attributes("src")).toBeTruthy();
    expect(router.currentRoute.value.name).toBe("login");
    expect(router.currentRoute.value.query.redirect).toBe("/workspaces");
    await fillLogin(wrapper, "alice", "password8");
    await wrapper.find("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(calls.some((c) => c.url.endsWith("/auth/login"))).toBe(true);
    expect(session.isAuthenticated).toBe(true);
    expect(localStorage.getItem("apicc.admin.token")).toBe("tok-abc123");
    expect(router.currentRoute.value.path).toBe("/workspaces");
    expect(wrapper.find("[data-testid=workspaces-view]").exists()).toBe(true);
  });

  it("登录成功（无 redirect）→ 默认回 /", async () => {
    const { wrapper, router } = await mountApp();
    await router.push("/login");
    await flushPromises();
    await fillLogin(wrapper, "alice", "password8");
    await wrapper.find("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/workspaces");
  });

  it("登录失败 401 → 错误上屏（api 通道）、留在登录页、不落 token", async () => {
    const { wrapper, router, session } = await mountApp(() => json(401, { code: "invalid_credentials", message: "用户名或密码错误" }));
    await fillLogin(wrapper, "alice", "wrong");
    await wrapper.find("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(wrapper.find("[data-testid=login-api-error]").exists()).toBe(true);
    expect(wrapper.find("[data-testid=login-api-error]").text()).toContain("用户名或密码错误");
    expect(session.isAuthenticated).toBe(false);
    expect(localStorage.getItem("apicc.admin.token")).toBeNull();
    expect(router.currentRoute.value.name).toBe("login");
  });

  it("提交在途 → 提交按钮 loading（deferred fetch 钉住中间态）", async () => {
    let release!: () => void;
    const gate = new Promise<Response>((resolve) => {
      release = () => resolve(json(200, LOGIN_OK));
    });
    const { wrapper, session } = await mountApp(() => gate.then(() => json(200, LOGIN_OK)));
    await fillLogin(wrapper, "alice", "password8");
    const click = wrapper.find("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    expect(session.submitting).toBe(true);
    expect(wrapper.find("[data-testid=login-submit]").classes()).toContain("ant-btn-loading");
    release();
    await click;
    await flushPromises();
    expect(session.isAuthenticated).toBe(true);
  });
});

describe("LoginView 本地校验（裁定 D：不经 error 通道、不发请求）", () => {
  it("空用户名提交 → 表单错误上屏，零请求", async () => {
    const { wrapper, calls } = await mountApp();
    await fillLogin(wrapper, "", "");
    await wrapper.find("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-testid=login-form-error]").exists()).toBe(true);
    expect(calls.filter((c) => !c.url.endsWith("/auth/config"))).toHaveLength(0);
  });

  it("注册页签：非法用户名（a.b）→ 表单错误，零请求", async () => {
    const { wrapper, calls } = await mountApp();
    await fillRegister(wrapper, "a.b", "Alice", "password8");
    await wrapper.find("[data-testid=register-submit]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-testid=login-form-error]").exists()).toBe(true);
    expect(calls.filter((c) => !c.url.endsWith("/auth/config"))).toHaveLength(0);
  });

  it("注册页签：密码过短 / 显示名称空白 → 表单错误，零请求", async () => {
    const { wrapper, calls } = await mountApp();
    await fillRegister(wrapper, "alice", "Alice", "short");
    await wrapper.find("[data-testid=register-submit]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-testid=login-form-error]").exists()).toBe(true);
    await fillRegister(wrapper, "alice", "   ", "password8");
    await wrapper.find("[data-testid=register-submit]").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-testid=login-form-error]").exists()).toBe(true);
    expect(calls.filter((c) => !c.url.endsWith("/auth/config"))).toHaveLength(0);
  });
});

describe("LoginView 注册流（不建立登录态）", () => {
  it("注册成功 → 提示上屏 + 切回登录页签 + 用户名保留 + 会话仍为空", async () => {
    const { wrapper, router, session, calls } = await mountApp((req) => (req.url.endsWith("/auth/config") ? json(200, { allowRegistration: true }) : req.url.endsWith("/auth/register") ? json(201, USER) : json(200, LOGIN_OK)));
    await fillRegister(wrapper, "alice", "Alice", "password8");
    await wrapper.find("[data-testid=register-submit]").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(calls.some((c) => c.url.endsWith("/auth/register"))).toBe(true);
    expect(wrapper.find("[data-testid=register-ok]").exists()).toBe(true);
    // 切回登录页签：激活 class（ant-tabs-tab-active）在页签容器上，不在 #tab slot 的 span 上
    const loginTabContainer = wrapper.find("[data-testid=login-tab]").element.closest(".ant-tabs-tab");
    expect(loginTabContainer?.classList.contains("ant-tabs-tab-active")).toBe(true);
    expect((wrapper.find("[data-testid=login-username]").element as HTMLInputElement).value).toBe("alice");
    expect(session.isAuthenticated).toBe(false);
    expect(localStorage.getItem("apicc.admin.token")).toBeNull();
    expect(router.currentRoute.value.name).toBe("login");
  });

  it("注册开关关闭（auth/config false）→ 注册页签不渲染（独立部署口径）", async () => {
    const { wrapper } = await mountApp((req) => (req.url.endsWith("/auth/config") ? json(200, { allowRegistration: false }) : json(200, LOGIN_OK)));
    await flushPromises();
    expect(wrapper.find("[data-testid=register-tab]").exists()).toBe(false);
  });

  it("注册失败 409 username_taken → api 错误上屏", async () => {
    const { wrapper, session } = await mountApp((req) => (req.url.endsWith("/auth/config") ? json(200, { allowRegistration: true }) : req.url.endsWith("/auth/register") ? json(409, { code: "username_taken", message: "用户名已被占用" }) : json(401, { code: "invalid_credentials", message: "x" })));
    await fillRegister(wrapper, "alice", "Alice", "password8");
    await wrapper.find("[data-testid=register-submit]").trigger("click");
    await flushPromises();
    await flushPromises();
    expect(wrapper.find("[data-testid=login-api-error]").text()).toContain("用户名已被占用");
    expect(session.isAuthenticated).toBe(false);
  });
});

describe("credential and device controls", () => {
  it("keeps only a recognized governance destination through enterprise sign-in",async()=>{
    const {router}=await mountApp();
    for(const target of ["/workspaces/1/ai-policy?from=desktop","/workspaces/1/projects/7/sync-policy?from=desktop"]){
      expect(loginTarget(router,target)).toBe(target);
      rememberMemberTarget(target);
      expect(consumeMemberTarget()).toBe(target);
      expect(consumeMemberTarget()).toBeNull();
      rememberMemberTarget(target+"&token=secret");
      expect(consumeMemberTarget()).toBeNull();
    }
  });
  it("exits other signed-in devices only after explicit confirmation and hides policy from members",async()=>{
    let active=true;
    const now="2027-01-01T00:00:00Z";
    const item={device:"desktop",method:"password",createdAt:now,lastUsedAt:now,accessExpiresAt:"2027-01-01T01:00:00Z",
      expiresAt:"2027-04-01T00:00:00Z",idleMinutes:43200,remember:true};
    const {wrapper,session,router,calls}=await mountApp(req=>{
      if(req.url.endsWith("/auth/sessions"))return json(200,[{...item,sessionId:"here",current:true,active:true,device:"web",remember:false},
        {...item,sessionId:"other",current:false,active}]);
      if(req.url.endsWith("/auth/logout-others")){active=false;return new Response(null,{status:204});}
      return defaultHandler(req);
    });
    await session.login({username:"alice",password:"password8"});
    await router.push("/security"); await flushPromises();
    const view=wrapper.get("[data-testid=account-security]");
    expect(view.text()).toMatch(/短期访问|Access expires/i);
    expect(view.text()).toMatch(/保持登录|Remembered/);
    expect(view.text()).toMatch(/30\s*天|30 days/);
    expect(calls.some(r=>r.url.includes("session-policy"))).toBe(false);
    await view.get("[data-testid=logout-others]").trigger("click");await flushPromises();
    document.querySelector<HTMLButtonElement>("[data-testid=identity-confirm-cancel]")!.click();await flushPromises();
    expect(active).toBe(true);
    await view.get("[data-testid=logout-others]").trigger("click");await flushPromises();
    document.querySelector<HTMLButtonElement>("[data-testid=identity-confirm-confirm]")!.click();await flushPromises();
    expect(active).toBe(false);
    expect(session.isAuthenticated).toBe(true);
    expect(calls.filter(r=>r.url.endsWith("/auth/logout-others"))).toHaveLength(1);
  });
  it("edits bounded platform session durations without coupling web and desktop",async()=>{
    const short={accessMinutes:60,idleMinutes:60,maxMinutes:720};
    let policy={allowRemember:true,revision:8,remembered:{...short,idleMinutes:43200,maxMinutes:129600},temporary:short,web:short};
    const {wrapper,session,router,calls}=await mountApp(req=>{
      if(req.url.endsWith("/auth/login"))return json(200,{...LOGIN_OK,user:{...USER,role:"SUPERADMIN"}});
      if(req.url.endsWith("/auth/sessions"))return json(200,[]);
      if(req.url.endsWith("/session-policy/limits"))return json(200,{allowRemember:true,idleMinutes:129600,maxMinutes:129600});
      if(req.url.endsWith("/session-policy")){
        if(req.method==="PUT")policy={...req.body as typeof policy,revision:9};
        return json(200,policy);
      }
      return defaultHandler(req);
    });
    await session.login({username:"alice",password:"password8"});
    await router.push("/security");await flushPromises();
    expect(wrapper.text()).toMatch(/登录策略|Sign-in policy/);
    const field=wrapper.get("[data-testid=web-accessMinutes]");
    await field.setValue("3");
    await wrapper.get("[data-testid=session-policy-cancel]").trigger("click");
    expect((field.element as HTMLInputElement).value).toBe("60");
    await field.setValue("0");
    expect(wrapper.get("[data-testid=session-policy-save]").attributes("disabled")).toBeDefined();
    await field.setValue("5");
    await wrapper.get("[data-testid=session-policy-form]").trigger("submit");await flushPromises();
    expect(policy.web.accessMinutes).toBe(5);
    expect(policy.temporary.accessMinutes).toBe(60);
    expect(calls.filter(r=>r.method==="PUT" && r.url.endsWith("/session-policy"))).toHaveLength(1);
    expect(calls.filter(r=>r.method==="GET" && r.url.endsWith("/session-policy"))).toHaveLength(2);
  });
  it("offers enterprise sign-in and requires a new password after an administrator reset", async () => {
    const { wrapper, calls } = await mountApp(req => {
      if (req.url.endsWith("/auth/config")) return json(200, {allowRegistration:false,oidcEnabled:true,oidcProviders:[{id:"default",label:"Main"},{id:"partner",label:"Partner"}]});
      if (req.url.endsWith("/auth/login")) return json(403, {code:"password_change_required",message:"临时密码需要更换"});
      if (req.url.endsWith("/auth/password")) return new Response(null,{status:204});
      return defaultHandler(req);
    });
    expect(wrapper.get("[data-testid=identity-source]").text()).toContain("Partner");
    expect(wrapper.get("[data-testid=identity-login]").text()).toMatch(/企业|organization/i);
    await fillLogin(wrapper,"alice","temporary-pass");
    await wrapper.get("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    await wrapper.get("[data-testid=password-new]").setValue("replacement-pass");
    expect(wrapper.get("[data-testid=password-apply]").attributes("type")).toBe("submit");
    await wrapper.get("form.credential").trigger("submit");
    await flushPromises();
    expect(calls.filter(req=>req.url.endsWith("/auth/password")).map(req=>req.body)).toEqual([
      {username:"alice",password:"temporary-pass",newPassword:"replacement-pass"}
    ]);
    expect(wrapper.get("[data-testid=password-result]").text()).toMatch(/登录|sign in/i);
  });

  it("shows active and revoked devices without exposing a raw token",async () => {
    const { wrapper,router }=await mountApp(req=>req.url.endsWith("/auth/sessions")?json(200,[
      {sessionId:"one",device:"web",method:"password",createdAt:"2026-10-03T00:00:00Z",lastUsedAt:"2026-10-03T00:00:01Z",expiresAt:"2026-11-03T00:00:00Z",active:true,current:true},
      {sessionId:"two",device:"desktop",method:"oidc",createdAt:"2026-10-02T00:00:00Z",lastUsedAt:"2026-10-02T01:00:00Z",expiresAt:"2026-11-02T00:00:00Z",active:false,current:false}
    ]):defaultHandler(req));
    await fillLogin(wrapper,"alice","password8");
    await wrapper.get("[data-testid=login-submit]").trigger("click");
    await flushPromises();
    await router.push("/security");
    await flushPromises();
    const page=wrapper.get("[data-testid=account-security]");
    expect(page.text()).toMatch(/当前设备|Current device/i);
    expect(page.text()).toMatch(/失效|Inactive/i);
    expect(page.text()).toMatch(/桌面|Desktop/i);
    expect(page.text()).not.toContain("tok-abc123");
    expect(page.get("[data-testid=device-tag-two]").text()).toContain("two");
    expect(page.find("[data-testid=revoke-two]").exists()).toBe(false);
  });
});

it("leaves the login form after an authenticated organization callback",async()=>{
  const {wrapper,session,router}=await mountApp();
  await session.login({username:"alice",password:"password8"});
  await router.push("/login?identity=success");
  await flushPromises();
  expect(router.currentRoute.value.name).toBe("workspaces");
  expect(wrapper.find("[data-testid=login-form]").exists()).toBe(false);
});

it("separates provider logout from unlinking and requires confirmation before sending credentials",async()=>{
  const {wrapper,router,session,calls}=await mountApp(req=>{
    if(req.url.endsWith("/auth/config"))return json(200,{allowRegistration:true,oidcEnabled:true});
    if(req.url.endsWith("/auth/sessions"))return json(200,[{sessionId:"one",device:"web",method:"oidc",
      createdAt:"2026-10-03T00:00:00Z",lastUsedAt:"2026-10-03T00:00:01Z",expiresAt:"2026-11-03T00:00:00Z",active:true,current:true}]);
    if(req.url.endsWith("/auth/oidc/binding"))return json(200,{status:"allowed",provider:"default",label:"Main"});
    if(req.url.endsWith("/auth/oidc/unlink"))return new Response(null,{status:204});
    return defaultHandler(req);
  });
  await session.login({username:"alice",password:"password8"});
  await router.push("/security"); await flushPromises();
  await wrapper.get("[data-testid=unlink-open]").trigger("click");
  expect(wrapper.get("[data-testid=unlink-form]").text()).toContain("Main");
  await wrapper.get("[data-testid=unlink-form] input").setValue("password8");
  await wrapper.get("[data-testid=unlink-form]").trigger("submit"); await flushPromises();
  expect(calls.some(call=>call.url.endsWith("/auth/oidc/unlink"))).toBe(false);
  const confirm=document.querySelector<HTMLButtonElement>("[data-testid=unlink-confirm]");
  expect(confirm).toBeTruthy();
  confirm!.click(); await flushPromises();
  expect(calls.filter(call=>call.url.endsWith("/auth/oidc/unlink")).map(call=>call.body)).toEqual([
    {provider:"default",confirmed:true,credentials:{username:"alice",password:"password8"}}
  ]);
});
