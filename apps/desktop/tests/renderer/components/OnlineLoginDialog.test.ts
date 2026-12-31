// @vitest-environment jsdom
// 注：渲染层组件测试用文件级 pragma 指定 jsdom 环境（vitest 4 已移除 environmentMatchGlobs）。
//
// M3-B 任务 2：OnlineLoginDialog 组件测试——表单校验（url 形态/用户名密码必填）、提交调
// store（组件内零工厂调用：store 实例经 props 注入）、api 错误上屏、注册/登录双模式
// （a-tabs）、已登录态与退出登录。档案管理用例迁移至 ConnectionPanel.test.ts（轨三收口）。
// antd 适配沿用 components.test.ts 约定：a-modal 传送门渲染到 document.body → body 作用域
// 查询；a-tabs 页签触发钩子经 #tab slot 的 span。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore, STORAGE_KEY, type OnlineSession } from "../../../src/renderer/src/stores/online.js";
import { createTabsStore } from "../../../src/renderer/src/stores/tabs.js";
import OnlineLoginDialog from "../../../src/renderer/src/components/OnlineLoginDialog.vue";
import type { ApiccApi } from "../../../src/shared/types.js";

const SERVER_A = "http://127.0.0.1:8080";
const SERVER_B = "http://127.0.0.1:8081";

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
  localStorage.setItem("apicc.locale", "zh-CN");
});

enableAutoUnmount(afterEach);
it("returns to sign-in with an expiry notice on device 401",async()=>{
  const {online,api}=await mountDialog({logins:1});
  api.onlineResume=async()=>({outcome:"signed-out"});
  api.onlineIdentity=async()=>{throw Error("identity-session-expired");};
  await expectBody("online-devices").trigger("click");
  await flushPromises();
  expect(online.loggedIn).toBe(false);
  expect(online.sessionLocked).toBe(true);
  expect(expectBody("online-back-home").text()).toContain("回到主页");
  expect(expectBody("online-form-error").text()).toContain("重新登录");
  await expectBody("online-back-home").trigger("click");
  expect(online.dialogOpen).toBe(false);
});
it("reports local sign-out separately when the provider browser cannot open",async()=>{
  const {online,api}=await mountDialog({logins:1,open:false});
  api.authConfig=async()=>({allowRegistration:false,oidcEnabled:true,oidcLogout:true});
  api.onlineIdentity=async input=>{
    if(input.action==="provider")throw Error("identity-provider-open-failed");
    if(input.action!=="devices")return [];
    const now=new Date().toISOString();
    return [{device:"desktop",sessionId:"12345678-1234-4234-8234-123456789012",current:true,
      active:true,method:"oidc",createdAt:now,lastUsedAt:now,expiresAt:now}];
  };
  online.dialogOpen=true;
  await flushPromises();
  await expectBody("online-devices").trigger("click");
  await flushPromises();
  await expectBody("online-device-provider").trigger("click");
  await flushPromises();
  await expectBody("online-device-confirm").trigger("click");
  await flushPromises();
  expect(online.loggedIn).toBe(false);
  expect(expectBody("online-form-error").text()).toContain("当前设备已退出。浏览器未能打开");
});
it('audit repair explains the UTF8 password bound and refuses registration locally', async () => {
  const {api}=await mountDialog();let writes=0;
  api.onlineRegister=async()=>{writes++;throw Error('must-not-submit');};
  await expectBody('online-tab-register').trigger('click');await flushPromises();
  await expectBody('online-reg-username').setValue('synthetic');
  await expectBody('online-reg-password').setValue('界'.repeat(25));
  await expectBody('online-display-name').setValue('Synthetic');
  await expectBody('online-register-submit').trigger('click');await flushPromises();
  expect(writes).toBe(0);
  expect(expectBody('online-form-error').text()).toContain('72');
});

function bodyFind(testid: string): DOMWrapper<Element> | null {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  return el ? new DOMWrapper(el) : null;
}

function expectBody(testid: string): DOMWrapper<Element> {
  const w = bodyFind(testid);
  if (!w) throw new Error(`document.body 中找不到 [data-testid="${testid}"]（Modal 传送门未渲染？）`);
  return w;
}

function bodyHas(testid: string): boolean {
  return bodyFind(testid) !== null;
}

/**
 * 页签内容可见性断言：antd Tabs 的非激活页签内容留在 DOM（仅隐藏，destroyInactiveTabPane
 * 默认 false），bodyHas 判「存在」会误报——此辅助只认位于激活页签内的元素
 * （元素不在页签内时视为可见，如对话框直挂区块）。
 */
function bodyActiveHas(testid: string): boolean {
  const el = bodyFind(testid);
  if (!el) return false;
  const pane = el.element.closest(".ant-tabs-tabpane");
  return !pane || pane.classList.contains("ant-tabs-tabpane-active");
}

function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

/**
 * 装配：memory api + 注入 store 实例（组合根约定的测试形态），对话框默认开启并预置一份档案。
 * 终审 Important 2：登出前草稿确认需要签表（受影响签聚合 + 逐工作区关签）——真实构造
 * tabs store（deps 全内存 stub，与 online store 同一实例）经 props 注入。
 */
async function mountDialog({ open = true, logins = 0 }: { open?: boolean; logins?: number } = {}) {
  const api = createMemoryApi();
  for (let i = 0; i < logins; i += 1) {
    await api.onlineLogin({ baseUrl: SERVER_A, username: "alice", password: "password8" });
  }
  const storage = memStorage();
  const online = createOnlineStore({ api, storage });
  online.addProfile(SERVER_A, "团队服务器");
  if (logins > 0) await online.resume(SERVER_A); // 替身已登录 → store 恢复登录态（裁定 A 链路）
  const tabs = createTabsStore({
    workspace: { open: async () => {}, opened: false, root: "", tree: null },
    tree: { select: async () => {} },
    online,
    storage: memStorage(),
  });
  online.dialogOpen = open;
  const { i18n } = createI18nInstance();
  const wrapper = mount(OnlineLoginDialog, {
    props: { online, apicc: api, tabs },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  return { wrapper, api: api as ApiccApi, online, tabs, storage };
}

describe("OnlineLoginDialog", () => {
  it("BROW-2 leaves server validation to the initiating store, including a signed-out result",async()=>{
    const {api,online}=await mountDialog({open:false});
    const checked=vi.spyOn(api,"onlineResume").mockResolvedValue({outcome:"signed-out"});
    await online.resume(SERVER_A);
    online.dialogOpen=true;
    await flushPromises();
    expect(checked).toHaveBeenCalledTimes(1);
    expect(bodyHas("online-login-form")).toBe(true);
  });
  const temporary={accessMinutes:60,idleMinutes:60,maxMinutes:720};
  const sessionPolicy={allowRemember:true,remembered:{accessMinutes:60,idleMinutes:43200,maxMinutes:129600},temporary,web:temporary};
  const device=(current=true)=>({device:"desktop" as const,method:"password" as const,current,active:true,remember:true,
    sessionId:current?"55555555-3333-4000-9111-777777777777":"88888888-3333-4000-9111-777777777777",
    serverTime:"2027-01-05T18:20:12.001Z",idleMinutes:43200,
    createdAt:"2027-01-04T18:20:12.001Z",lastUsedAt:"2027-01-05T18:20:12.001Z",
    accessExpiresAt:"2027-01-05T19:20:12.001Z",expiresAt:"2027-04-04T18:20:12.001Z"});

  it("AUTH-1/2/4 remembers the editable account and method but never a previous password",async()=>{
    const {api,online}=await mountDialog({open:false});
    api.authConfig=async()=>({allowRegistration:true,sessionPolicy});
    api.onlineConnection=async()=>({username:"last-account",method:"password",secureStorage:true,hasSession:false});
    const sent=vi.spyOn(api,"onlineLogin");
    online.dialogOpen=true;
    await flushPromises();
    expect(document.body.querySelector(".ant-modal-title")?.textContent).toContain("团队服务器");
    expect((expectBody("online-username").element as HTMLInputElement).value).toBe("last-account");
    expect((expectBody("online-password").element as HTMLInputElement).value).toBe("");
    expect(expectBody("online-login-form").text()).toContain("上次使用密码登录");
    await expectBody("online-username").setValue("edited");
    await expectBody("online-password").setValue("ephemeral");
    await expectBody("online-remember").setValue(true);
    await expectBody("online-login-submit").trigger("click");
    await flushPromises();
    expect(sent).toHaveBeenCalledWith({baseUrl:SERVER_A,username:"edited",password:"ephemeral",remember:true});
    expect(JSON.stringify(online.$state)).not.toContain("ephemeral");
  });

  it.each([true,false])("AUTH-7 explains temporary sign-in when policy or protection is unavailable (storage %s)",async secureStorage=>{
    const {api,online}=await mountDialog({open:false});
    api.authConfig=async()=>({allowRegistration:false,sessionPolicy:{...sessionPolicy,allowRemember:!secureStorage}});
    api.onlineConnection=async()=>({secureStorage,hasSession:false});
    online.dialogOpen=true;
    await flushPromises();
    expect((expectBody("online-remember").element as HTMLInputElement).disabled).toBe(true);
    expect(expectBody("online-remember-note").text()).toContain(secureStorage?"服务器":"系统安全存储");
    expect(expectBody("online-remember-note").text()).toContain("临时登录");
  });

  it("AUTH-4 clears sensitive fields when moving between registration, recovery and login",async()=>{
    await mountDialog();
    await expectBody("online-password").setValue("only-in-login");
    await expectBody("online-tab-register").trigger("click");await flushPromises();
    expect((expectBody("online-reg-password").element as HTMLInputElement).value).toBe("");
    await expectBody("online-reg-password").setValue("only-in-registration");
    await expectBody("online-tab-login").trigger("click");await flushPromises();
    expect((expectBody("online-password").element as HTMLInputElement).value).toBe("");
    await expectBody("online-recover").trigger("click");
    await expectBody("online-recovery").get("input").setValue("transient-activation");
    await expectBody("online-password-cancel").trigger("click");
    await expectBody("online-recover").trigger("click");
    expect((expectBody("online-recovery").get("input").element as HTMLInputElement).value).toBe("");
  });

  it("BROW-9/11 DEV-1 shows a scoped account with service times, device identity and protected password change",async()=>{
    const {api,online,wrapper}=await mountDialog({logins:1,open:false});
    const leave=vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await wrapper.setProps({beforeLogout:leave});
    const received:Parameters<ApiccApi["onlineIdentity"]>[0][]=[];
    api.onlineIdentity=async input=>{received.push(input);return input.action==="devices"?[device()]:[];};
    online.dialogOpen=true;await flushPromises();
    expect(document.body.querySelector(".ant-modal-title")?.textContent).toContain("账号与安全");
    expect(document.body.querySelector(".ant-modal-footer")).toBeNull();
    expect(expectBody("online-user").text()).toContain("alice");
    expect(expectBody("online-signed-in").text()).toContain("55555555");
    expect(expectBody("online-signed-in").text()).toContain("闲置上限");
    expect(expectBody("online-signed-in").text()).toContain("短期访问");
    expect(expectBody("online-signed-in").text()).toContain("最长授权");
    const stamp=expectBody("online-signed-in").get("time");
    expect(stamp.text()).toMatch(/\.001/);
    expect(stamp.text()).toMatch(/UTC|GMT|时/);
    expect(stamp.attributes("datetime")).toBe("2027-01-05T18:20:12.001Z");
    await expectBody("online-change-password").trigger("click");
    await expectBody("online-current-password").setValue("old-synthetic");
    await expectBody("online-new-password").setValue("new-synthetic");
    await expectBody("online-recovery").trigger("submit");await flushPromises();
    expect(received.map(x=>x.action)).toEqual(["devices"]);
    expect(online.loggedIn).toBe(true);
    await expectBody("online-recovery").trigger("submit");await flushPromises();
    expect(received.at(-1)).toMatchObject({action:"change",baseUrl:SERVER_A,username:"alice"});
    expect(online.loggedIn).toBe(false);
    expect(expectBody("online-body").text()).toContain("密码已更新");
  });

  it.each(["others","forget","revoke"] as const)("DEV-2/3/4 requires targeted confirmation without signing out current for %s",async kind=>{
    const {api,online}=await mountDialog({logins:1,open:false});
    api.authConfig=async()=>({allowRegistration:false,sessionPolicy});
    const rows=[device(),device(false)];
    const writes:Parameters<ApiccApi["onlineIdentity"]>[0][]=[];
    api.onlineIdentity=async input=>{
      if(input.action==="devices")return rows;
      writes.push(input);
      if(input.action==="forget")rows[0]!.remember=false;
      else rows[1]!.active=false;
      return [];
    };
    online.dialogOpen=true;await flushPromises();
    await expectBody("online-device-"+kind).trigger("click");
    await expectBody("online-device-cancel").trigger("click");
    expect(writes).toHaveLength(0);
    await expectBody("online-device-"+kind).trigger("click");
    expect(expectBody("online-device-confirm").text().trim()).not.toBe("确认");
    await expectBody("online-device-confirm").trigger("click");await flushPromises();
    expect(writes).toEqual([{action:kind,baseUrl:SERVER_A,userId:"u-online-1",...(kind==="revoke"?{sessionId:device(false).sessionId}:{})}]);
    expect(online.loggedIn).toBe(true);
    if(kind==="forget")expect(expectBody("online-body").text()).toContain("临时登录");
  });

  it("BROW-13 waits for the current owner's leave guard before logout",async()=>{
    const {online,wrapper}=await mountDialog({logins:1});
    const guard=vi.fn().mockResolvedValue(false);
    await wrapper.setProps({beforeLogout:guard});
    await expectBody("online-logout").trigger("click");await flushPromises();
    expect(guard).toHaveBeenCalledTimes(1);
    expect(online.loggedIn).toBe(true);
  });
  it("连接失败后可直接重试验活，不重复提交密码", async () => {
    const { online, api } = await mountDialog({open:false});
    const resume = vi.spyOn(api, "onlineResume").mockResolvedValueOnce({outcome:"retry"})
      .mockResolvedValue({outcome:"restored",user:{id:"u",username:"alice",displayName:"Alice"}});
    online.openConnectionAccount(SERVER_A);
    await flushPromises();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(expectBody("online-reconnect").text().replace(/\s/g,"")).toContain("重试");
    await expectBody("online-reconnect").trigger("click"); await flushPromises();
    expect(online.loggedIn).toBe(true);
    expect(resume).toHaveBeenCalledTimes(2);
    expect(bodyHas("online-reconnect")).toBe(false);
  });

  it.each([
    ['reopen', false], ['switch', false], ['reopen', true], ['switch', true],
  ] as const)("G10 registration fields and prior local notice clear on %s (success: %s)", async (change, succeeded) => {
    const { online } = await mountDialog();
    await expectBody('online-tab-register').trigger('click'); await flushPromises();
    await expectBody('online-reg-username').setValue('synthetic-registration');
    await expectBody('online-reg-password').setValue(succeeded ? 'synthetic-password8' : 'short');
    await expectBody('online-display-name').setValue('Synthetic private display name');
    await expectBody('online-register-submit').trigger('click'); await flushPromises();
    expect(bodyHas(succeeded ? 'online-register-ok' : 'online-form-error')).toBe(true);
    if (change === 'reopen') { await expectBody('online-close').trigger('click'); await flushPromises(); online.dialogOpen = true; }
    else online.addProfile(SERVER_B, 'Second synthetic connection');
    await flushPromises();
    expect(bodyHas('online-register-ok')).toBe(false); expect(bodyHas('online-form-error')).toBe(false);
    expect((expectBody('online-username').element as HTMLInputElement).value).toBe('');
    expect((expectBody('online-password').element as HTMLInputElement).value).toBe('');
    await expectBody('online-tab-register').trigger('click'); await flushPromises();
    for (const id of ['online-reg-username', 'online-reg-password', 'online-display-name']) expect((expectBody(id).element as HTMLInputElement).value).toBe('');
  });
  it("keeps the HTTP capability limit visible after login and clears it for an HTTPS profile",async()=>{
    const {online}=await mountDialog({logins:1});
    expect(expectBody("online-http-limits").text()).toMatch(/HTTPS/);
    expect(expectBody("online-http-limits").text()).toContain("修订");
    online.addProfile("https://control.example.test","HTTPS");
    await flushPromises();
    expect(bodyHas("online-http-limits")).toBe(false);
  });
  it.each(["reopen", "switch"] as const)("LOGIN-001 clears credentials and errors on %s", async (change) => {
    const { online } = await mountDialog();
    await expectBody("online-username").setValue("private-alice");
    await expectBody("online-password").setValue("private-password8");
    online.error = "old target error";
    if (change === "reopen") {
      await expectBody("online-close").trigger("click");
      await flushPromises();
      online.dialogOpen = true;
    } else online.addProfile(SERVER_B, "Second connection");
    await flushPromises();
    expect((expectBody("online-username").element as HTMLInputElement).value).toBe("");
    expect((expectBody("online-password").element as HTMLInputElement).value).toBe("");
    expect(bodyHas("online-error")).toBe(false);
    expect(expectBody("online-target").text()).toContain(change === "switch" ? "Second connection" : "团队服务器");
    expect(expectBody("online-target").text()).toContain(change === "switch" ? SERVER_B : SERVER_A);
    expect(JSON.stringify(online.$state)).not.toContain("private-password8");
  });

  it("LOGIN-001 deleting the target removes credential inputs and offers connection management", async () => {
    const { online } = await mountDialog();
    await expectBody("online-username").setValue("private-alice");
    await expectBody("online-password").setValue("private-password8");
    online.error = "old target error";
    online.removeProfile(SERVER_A);
    await flushPromises();
    expect(bodyHas("online-login-form")).toBe(false);
    expect(bodyHas("online-register-form")).toBe(false);
    expect(bodyHas("online-manage-connections")).toBe(true);
    expect(JSON.stringify(online.$state)).not.toContain("private-password8");
    expect(bodyHas("online-error")).toBe(false);
  });

  it("LOGIN-001 switching a signed-in target never refreshes workspaces using its old session", async () => {
    const { online, api } = await mountDialog({ logins: 1 });
    let oldSessionReads = 0;
    api.onlineWorkspaceList = async () => { oldSessionReads++; return []; };
    api.onlineResume = async () => ({ outcome: "signed-out" });
    online.addProfile(SERVER_B, "Second connection");
    await flushPromises();
    expect(oldSessionReads).toBe(0);
    expect(online.loggedIn).toBe(false);
    expect(bodyHas("online-login-form")).toBe(true);
  });

  it.each(["login", "resume"] as const)("BROW-9 shows the authenticated account without fetching workspace lists when %s completes", async (operation) => {
    const { online, api } = await mountDialog({ open: false });
    const workspaceReads=vi.spyOn(api,"onlineWorkspaceList");
    let restore!: (value: Awaited<ReturnType<ApiccApi["onlineResume"]>>) => void;
    if (operation === "resume") api.onlineResume = () => new Promise(resolve => { restore = resolve; });
    online.openConnectionAccount(SERVER_A);
    await flushPromises();
    if (operation === "login") {
      await expectBody("online-username").setValue("alice");
      await expectBody("online-password").setValue("password8");
      await expectBody("online-login-submit").trigger("click");
    } else restore({ outcome: "restored", user: { id: "1", username: "alice", displayName: "Alice" } });
    await flushPromises();
    expect(online.user?.username).toBe("alice");
    if (operation==="login") {
      expect(online.dialogOpen).toBe(false);
      online.openConnectionAccount(SERVER_A);
      await flushPromises();
    }
    expect(expectBody("online-user").text()).toContain("alice");
    expect(bodyHas("online-ws-list")).toBe(false);
    expect(workspaceReads).not.toHaveBeenCalled();
  });

  it.each(["login", "register", "resume"] as const)("LOGIN-001 ignores a late %s failure after closing and reopening the same target", async (operation) => {
    const { online, api } = await mountDialog();
    let reject!: (reason: Error) => void;
    const pending = new Promise<never>((_resolve, fail) => { reject = fail; });
    let action: Promise<unknown>;
    if (operation === "login") {
      api.onlineLogin = () => pending;
      action = online.login("old-user", "old-password8");
    } else if (operation === "register") {
      api.onlineRegister = () => pending;
      action = online.register({ username: "old-user", password: "old-password8", displayName: "Old" });
    } else {
      api.onlineResume = () => pending;
      action = online.resume(SERVER_A);
    }
    await expectBody("online-close").trigger("click");
    await flushPromises();
    api.onlineResume = async () => ({ outcome: "signed-out" });
    online.dialogOpen = true;
    await flushPromises();
    await expectBody("online-username").setValue("new-user");
    await expectBody("online-password").setValue("new-password8");
    reject(new Error("late-old-target-error"));
    await action;
    await flushPromises();
    expect(online.error).toBeNull();
    expect(online.submitting).toBe(false);
    expect(online.restoring).toBe(false);
    expect((expectBody("online-username").element as HTMLInputElement).value).toBe("new-user");
    expect((expectBody("online-password").element as HTMLInputElement).value).toBe("new-password8");
  });

  it.each(["login", "resume"] as const)("LOGIN-001 late %s success cannot replace the reopened target session", async (operation) => {
    const { online, api } = await mountDialog();
    const oldUser = { id: "old", username: "old-user", displayName: "Old user" };
    let complete!: (value: any) => void;
    const pending = new Promise<any>(resolve => { complete = resolve; });
    let action: Promise<unknown>;
    if (operation === "login") { api.onlineLogin = () => pending; action = online.login("old-user", "password8"); }
    else { api.onlineResume = () => pending; action = online.resume(SERVER_A); }
    await expectBody("online-close").trigger("click");
    await flushPromises();
    api.onlineResume = async () => ({ outcome: "restored", user: { id: "new", username: "current-user", displayName: "Current user" } });
    online.openConnectionAccount(SERVER_A);
    await flushPromises();
    complete(operation === "login" ? { user: oldUser, expiresAt: "2099-01-01T00:00:00Z" } : { outcome: "restored", user: oldUser });
    await action;
    await flushPromises();
    expect(online.user?.username).toBe("current-user");
    expect(expectBody("online-user").text()).toContain("Current user");
    expect(expectBody("online-user").text()).not.toContain("Old user");
    expect(online.submitting).toBe(false);
    expect(online.restoring).toBe(false);
  });

  it("LOGIN-001 does not show late registration success in another connection", async () => {
    const { online, api } = await mountDialog();
    let complete!: (value: Awaited<ReturnType<ApiccApi["onlineRegister"]>>) => void;
    api.onlineRegister = () => new Promise(resolve => { complete = resolve; });
    await expectBody("online-tab-register").trigger("click");
    await flushPromises();
    await expectBody("online-reg-username").setValue("old-user");
    await expectBody("online-reg-password").setValue("old-password8");
    await expectBody("online-display-name").setValue("Old name");
    await expectBody("online-register-submit").trigger("click");
    online.addProfile(SERVER_B, "Second connection");
    await flushPromises();
    complete({ id: "99", username: "old-user", displayName: "Old name" });
    await flushPromises();
    expect(bodyHas("online-register-ok")).toBe(false);
    expect(online.submitting).toBe(false);
    expect((expectBody("online-username").element as HTMLInputElement).value).toBe("");
  });

  it("LOGIN-001 without a saved target offers connection management, never authentication", async () => {
    const { online, wrapper, api } = await mountDialog();
    online.removeProfile(SERVER_A);
    await flushPromises();
    expect(bodyHas("online-login-form")).toBe(false);
    expect(bodyHas("online-register-form")).toBe(false);
    await expectBody("online-manage-connections").trigger("click");
    expect(wrapper.emitted("manage-connections")).toHaveLength(1);
  });

  it("dialogOpen=false 不渲染；true 经传送门渲染（登录页签默认；档案区已收口至主页管理连接）", async () => {
    const { online } = await mountDialog({ open: false });
    // a-modal 不透传 data-testid（components.test.ts 既有备案），挂载判据用对话框内层 online-body
    expect(bodyHas("online-body")).toBe(false);
    online.dialogOpen = true;
    await flushPromises();
    // 模态标题在 a-modal 头部（不在 body 插槽内），登录页签在内层 body
    expect(document.body.querySelector(".ant-modal-title")?.textContent).toContain("团队服务器");
    // 轨三收口：档案增删改不在对话框内（唯一入口 = 主页管理连接面板）
    expect(bodyHas("online-server-select")).toBe(false);
    expect(bodyHas("online-server-url")).toBe(false);
    expect(bodyHas("online-login-form")).toBe(true);
    expect(bodyActiveHas("online-register-form")).toBe(false); // 注册页签未激活（懒渲染且未触达）
  });

  it("登录校验：用户名/密码必填 → online-form-error 且登录未发起", async () => {
    let loginCalls = 0;
    const { api, online } = await mountDialog();
    api.onlineLogin = async () => {
      loginCalls += 1;
      throw new Error("不应发起登录");
    };
    await expectBody("online-login-submit").trigger("click");
    expect(expectBody("online-form-error").text()).toContain("用户名");
    await expectBody("online-username").setValue("alice");
    await expectBody("online-login-submit").trigger("click");
    expect(expectBody("online-form-error").text()).toContain("密码");
    expect(loginCalls).toBe(0);
    expect(online.loggedIn).toBe(false);
  });

  it("提交登录调 store：成功后收起登录窗，重开账号页显示对应用户", async () => {
    const sent: Parameters<ApiccApi["onlineLogin"]>[0][] = [];
    const { api,online } = await mountDialog();
    const original = api.onlineLogin.bind(api);
    api.onlineLogin = async (input) => {
      sent.push(input);
      return original(input);
    };
    await expectBody("online-username").setValue("alice");
    await expectBody("online-password").setValue("password8");
    await expectBody("online-login-submit").trigger("click");
    await flushPromises();
    expect(sent).toEqual([{ baseUrl: SERVER_A, username: "alice", password: "password8", remember:false }]);
    expect(online.dialogOpen).toBe(false);
    online.openConnectionAccount(SERVER_A);
    await flushPromises();
    expect(bodyHas("online-signed-in")).toBe(true);
    expect(expectBody("online-user").text()).toContain("示例用户");
    expect(expectBody("online-user").text()).toContain("团队服务器");
  });

  it("登录失败：api 错误上屏（online-error），登录态不建立", async () => {
    const { api, online } = await mountDialog();
    api.onlineLogin = async () => {
      throw new Error("用户名或密码错误");
    };
    await expectBody("online-username").setValue("alice");
    await expectBody("online-password").setValue("password8");
    await expectBody("online-login-submit").trigger("click");
    await flushPromises();
    expect(expectBody("online-error").text()).toContain("用户名或密码错误");
    expect(online.loggedIn).toBe(false);
    expect(bodyHas("online-signed-in")).toBe(false);
  });

  it("注册双模式：切注册页签 → 显示名称输入出现；成功 → 成功提示并回登录页签（不建立登录态）", async () => {
    const { online } = await mountDialog();
    await expectBody("online-tab-register").trigger("click");
    await flushPromises();
    expect(bodyActiveHas("online-register-form")).toBe(true);
    expect(bodyActiveHas("online-login-form")).toBe(false);
    await expectBody("online-reg-username").setValue("bob");
    await expectBody("online-reg-password").setValue("password8");
    await expectBody("online-display-name").setValue("Bob");
    await expectBody("online-register-submit").trigger("click");
    await flushPromises();
    expect(expectBody("online-register-ok").text()).toContain("注册成功");
    expect(online.loggedIn).toBe(false);
    // 回登录页签，注册填的用户名保留可直接登录
    expect(bodyActiveHas("online-login-form")).toBe(true);
    expect(bodyActiveHas("online-register-form")).toBe(false);
    expect((expectBody("online-username").element as HTMLInputElement).value).toBe("bob");
  });

  it("注册校验：密码至少 8 位、显示名称必填", async () => {
    const { online } = await mountDialog();
    await expectBody("online-tab-register").trigger("click");
    await flushPromises();
    await expectBody("online-reg-username").setValue("bob");
    await expectBody("online-reg-password").setValue("short");
    await expectBody("online-register-submit").trigger("click");
    expect(expectBody("online-form-error").text()).toContain("8");
    await expectBody("online-reg-password").setValue("password8");
    await expectBody("online-register-submit").trigger("click");
    expect(expectBody("online-form-error").text()).toContain("显示名称");
    expect(online.loggedIn).toBe(false);
  });

  it("注册开关关闭（auth/config false）→ 注册页签不渲染（独立部署口径）", async () => {
    const api = createMemoryApi();
    api.authConfig = async () => ({ allowRegistration: false });
    const storage = memStorage();
    const online = createOnlineStore({ api, storage });
    online.addProfile(SERVER_A, "团队服务器");
    online.dialogOpen = true;
    const { i18n } = createI18nInstance();
    const tabs = createTabsStore({
      workspace: { open: async () => {}, opened: false, root: "", tree: null },
      tree: { select: async () => {} },
      online,
      storage: memStorage(),
    });
    const wrapper = mount(OnlineLoginDialog, { props: { online, apicc: api, tabs }, global: { plugins: [i18n] } });
    await flushPromises();
    expect(bodyHas("online-tab-register")).toBe(false);
    expect(bodyHas("online-login-form")).toBe(true);
  });

  it("在打开和服务器切换时探测注册能力，并忽略关闭/换服后的迟到结果", async () => {
    type AuthConfig = Awaited<ReturnType<ApiccApi["authConfig"]>>;
    const deferred = () => {
      let resolve!: (value: AuthConfig) => void;
      const promise = new Promise<AuthConfig>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const firstServer = deferred();
    const switchedServer = deferred();
    const reopenedServer = deferred();
    const pending = [firstServer.promise, switchedServer.promise, reopenedServer.promise];
    const calls: string[] = [];
    const api = createMemoryApi();
    api.authConfig = async (baseUrl) => {
      calls.push(baseUrl);
      return pending.shift() ?? { allowRegistration: false };
    };
    const online = createOnlineStore({ api, storage: memStorage() });
    online.addProfile(SERVER_A, "A");
    online.addProfile(SERVER_B, "B");
    online.setActive(SERVER_A);
    const tabs = createTabsStore({
      workspace: { open: async () => {}, opened: false, root: "", tree: null },
      tree: { select: async () => {} },
      online,
      storage: memStorage(),
    });
    online.dialogOpen = true;
    const { i18n } = createI18nInstance();
    mount(OnlineLoginDialog, { props: { online, apicc: api, tabs }, global: { plugins: [i18n] } });
    await flushPromises();
    expect(calls).toEqual([SERVER_A]);

    online.setActive(SERVER_B);
    await flushPromises();
    expect(calls).toEqual([SERVER_A, SERVER_B]);
    online.dialogOpen = false;
    await flushPromises();
    online.dialogOpen = true;
    await flushPromises();
    expect(calls).toEqual([SERVER_A, SERVER_B, SERVER_B]);

    switchedServer.resolve({ allowRegistration: true });
    await flushPromises();
    expect(bodyHas("online-tab-register")).toBe(false);
    reopenedServer.resolve({ allowRegistration: false });
    await flushPromises();
    firstServer.resolve({ allowRegistration: true });
    await flushPromises();
    expect(bodyHas("online-tab-register")).toBe(false);
  });

  it("已登录态：退出登录按钮 → store.logout（档案保留），回到登录表单", async () => {
    const { online } = await mountDialog({ logins: 1 });
    expect(online.loggedIn).toBe(true);
    expect(bodyHas("online-signed-in")).toBe(true);
    await expectBody("online-logout").trigger("click");
    await flushPromises();
    expect(online.loggedIn).toBe(false);
    expect(online.profiles).toHaveLength(1); // 登出不清档案（裁定 C）
    expect(bodyHas("online-login-form")).toBe(true);
  });

  it("关闭按钮：置 dialogOpen=false 卸载对话框", async () => {
    const { online } = await mountDialog();
    await expectBody("online-close").trigger("click");
    await flushPromises();
    expect(online.dialogOpen).toBe(false);
    expect(bodyHas("online-body")).toBe(false);
  });
});

// —— 终审 Important 2：登出绕过签表同步——logout 一次清全部在线会话，指向在线工作区的
// 签的编辑缓冲草稿被静默丢弃。修复后：登出前聚合在线签草稿态（tabs.projectHasDrafts），
// 有草稿先确认（列出有草稿的签），确认后逐工作区 tabs.closeWorkspaceTabs（签表同步 +
// 逐签驱逐会话）再登出；无草稿直接登出（现状保持）。
describe("OnlineLoginDialog 登出前草稿确认（终审 Important 2）", () => {
  /** 脏缓冲槽：api 相对快照有未保存修改（判定先例同 topBar.test.ts / online editorDirty）。 */
  function dirtyBuffer(path: string): OnlineSession["buffers"][string] {
    return {
      path,
      kind: "api",
      api: { id: "a-1", name: "改过的接口" } as never,
      raw: "",
      problems: [],
      version: 2,
      snapshot: JSON.stringify({ id: "a-1", name: "原接口" }),
      loading: false,
    };
  }

  /** 装配：已登录 + 已驻留在线工作区 + 一个在线项目签（draft=true 时该签含脏缓冲）。 */
  async function mountWithOnlineTab(draft: boolean) {
    const ctx = await mountDialog({ logins: 1 });
    await ctx.online.refreshWorkspaces();
    await ctx.online.openWorkspace(ctx.online.workspaces[0]!);
    const wsId = ctx.online.activeWorkspace!.id;
    await ctx.tabs.openProjectTab(
      { kind: "online", workspaceId: wsId, name: ctx.online.workspaces[0]!.name },
      { id: "p-1", name: "项目甲" },
    );
    await flushPromises();
    if (draft) {
      ctx.online.sessions[wsId]!.buffers["p-1/collections/c/apis/a/api.yaml"] =
        dirtyBuffer("p-1/collections/c/apis/a/api.yaml");
    }
    return { ...ctx, wsId };
  }

  it("有草稿在线签：登出先弹确认并列出有草稿的签；取消 → 登出不发生、会话与签原样", async () => {
    const { online, tabs, wsId } = await mountWithOnlineTab(true);
    await expectBody("online-logout").trigger("click");
    await flushPromises();
    // 确认弹窗先行（TopBar 退出在线确认同形态）：登出未发生，列出有草稿的签（工作区 / 项目）
    expect(expectBody("online-logout-impact").exists()).toBe(true);
    expect(expectBody("online-logout-tab-0").text()).toContain("项目甲");
    expect(online.loggedIn).toBe(true);
    expect(tabs.tabs).toHaveLength(1);
    // 取消：弹窗关闭，登录态/驻留会话/签表原样
    await expectBody("dialog-cancel").trigger("click");
    await flushPromises();
    expect(online.loggedIn).toBe(true);
    expect(tabs.tabs).toHaveLength(1);
    expect(tabs.tabs[0]!.workspaceRef).toEqual({ kind: "online", workspaceId: wsId, name: "示例在线空间", baseUrl: online.activeBaseUrl, ownerId:"u-online-1" });
    expect(online.sessions[wsId]).toBeDefined();
    expect(bodyFind("online-logout-impact")).toBeNull();
  });

  it("确认登出：先逐工作区关签（签清空 + 缓冲驱逐）再登出（会话清空、登录态清除）", async () => {
    const { online, tabs, wsId } = await mountWithOnlineTab(true);
    await expectBody("online-logout").trigger("click");
    await flushPromises();
    await expectBody("dialog-confirm").trigger("click");
    await flushPromises();
    // 登出完成：会话全表清空（渲染层），登录态清除
    expect(online.loggedIn).toBe(false);
    expect(online.sessions).toEqual({});
    expect(online.activeWorkspaceId).toBeNull();
    // 签表同步：指向在线工作区的签已随登出关闭，不再残留正常态死签
    expect(tabs.tabs).toHaveLength(0);
    expect(bodyFind("online-logout-impact")).toBeNull();
  });

  it("无草稿在线签：直接登出不弹确认（现状保持）", async () => {
    const { online, tabs } = await mountWithOnlineTab(false);
    await expectBody("online-logout").trigger("click");
    await flushPromises();
    expect(bodyHas("online-logout-impact")).toBe(false);
    expect(online.loggedIn).toBe(false);
    expect(tabs.tabs).toHaveLength(0); // 无草稿也关签：登出牵连全部在线工作区，签表同步
    expect(online.sessions).toEqual({});
  });
});

it("offers organization sign-in for a configured profile and shows activation recovery",async()=>{
  const {api,online}=await mountDialog({open:false});
  api.authConfig=async()=>({allowRegistration:false,oidcEnabled:true,oidcRequired:true,oidcProviders:[{id:"default",label:"Main"},{id:"partner",label:"Partner"}]});
  online.dialogOpen=true;
  await flushPromises();
  expect(expectBody("identity-source").text()).toContain("Partner");
  expect(expectBody("online-oidc").text()).toMatch(/企业|organization/i);
  await expectBody("online-recover").trigger("click");
  await flushPromises();
  expect(expectBody("online-recovery").text()).toMatch(/激活码|activation code/i);
  online.dialogOpen=false;
  await flushPromises();
  expect(bodyHas("online-recovery")).toBe(false);
});
