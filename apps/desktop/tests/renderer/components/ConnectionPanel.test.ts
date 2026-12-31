// @vitest-environment jsdom
// ConnectionPanel 组件测试（轨三收口）：服务器档案增删改+登录/浏览动作的唯一管理入口。
// 从 OnlineLoginDialog.test.ts 迁入（档案管理自登录对话框收口至主页连接面板）。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore, STORAGE_KEY } from "../../../src/renderer/src/stores/online.js";
import ConnectionPanel from "../../../src/renderer/src/components/ConnectionPanel.vue";

const SERVER_A = "http://127.0.0.1:8080";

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

/** 装配：memory api + 注入 store 实例（组合根约定的测试形态），预置一份档案。 */
function modal(id:string){
  const el=document.querySelector<HTMLElement>('[data-testid="'+id+'"]');
  expect(el,"Missing dialog control "+id).not.toBeNull();
  return new DOMWrapper(el!);
}
async function mountPanel(guard?: (url:string,reason:string)=>Promise<boolean>) {
  const api = createMemoryApi();
  const storage = memStorage();
  const online = createOnlineStore({ api, storage });
  online.addProfile(SERVER_A, "团队服务器");
  const { i18n } = createI18nInstance();
  const browsed: string[] = [];
  const wrapper = mount(ConnectionPanel, {
    props: { online, onBrowse: (baseUrl: string) => browsed.push(baseUrl) },
    attachTo: document.body,
    global: { plugins: [i18n],provide:guard?{connectionGuard:guard}:{} },
  });
  await flushPromises();
  return { wrapper, api, online, storage, browsed, i18n };
}

describe("ConnectionPanel", () => {
  it("keeps non-current verified identities separate from saved, unverifiable and expired ones",async()=>{
    const {wrapper,online}=await mountPanel();
    const other="https://two.example";
    Object.assign(online,{connectionStatus:async()=>({secureStorage:true,hasSession:true,
      user:{id:"sibling",displayName:"另一个用户",username:"other"}})});
    online.addProfile(other,"第二个");await flushPromises();
    const previous=wrapper.get('[data-testid="connection-'+SERVER_A+'"]');
    expect(previous.get("[data-testid=connection-login]").text()).toContain("另一个用户");
    Object.assign(online,{connectionStatus:async()=>({secureStorage:true,hasSession:true,remember:true})});
    online.dialogOpen=true;await flushPromises();
    expect(previous.text()).toContain("待验证");
    expect(previous.text()).not.toContain("另一个用户");
    online.resumeRetry=true;
    await flushPromises();
    const current=wrapper.get('[data-testid="connection-'+other+'"]');
    expect(current.text()).toContain("网络异常");
    online.resumeRetry=false;online.error="online-not-signed-in";
    await flushPromises();expect(current.text()).toContain("需重新登录");
  });
  it("keeps a locked inactive server marked for sign-in even if its status snapshot is older",async()=>{
    const {wrapper,online}=await mountPanel();
    Object.assign(online,{connectionStatus:async()=>({secureStorage:true,hasSession:true,
      user:{id:"other",username:"old",displayName:"旧账号"}})});
    online.addProfile("https://active.example","当前连接");await flushPromises();
    const previous=wrapper.get('[data-testid="connection-'+SERVER_A+'"]');
    expect(previous.text()).toContain("旧账号");
    online.lockedOwners[SERVER_A]="other";
    await flushPromises();
    expect(previous.text()).toContain("需重新登录");
    expect(previous.text()).not.toContain("旧账号");
  });
  it("never activates a profile when copying its address or cancelling an approved removal",async()=>{
    const guard=vi.fn(async()=>false);
    const {wrapper,browsed,online}=await mountPanel(guard);
    const writeText=vi.fn(async()=>{});
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
    const row=wrapper.get('[data-testid="connection-'+SERVER_A+'"]');
    expect(row.text()).toContain("移除");
    await row.get('[data-testid=connection-copy]').trigger("click");
    expect(writeText).toHaveBeenCalledWith(SERVER_A);
    await row.get('[data-testid=connection-delete]').trigger("click");
    expect(guard).toHaveBeenCalledWith(SERVER_A,"remove");
    expect(document.querySelector('[data-testid=dialog-confirm]')).toBeNull();
    expect(online.profiles).toHaveLength(1);
    expect(browsed).toEqual([]);
  });

  it("keeps dirty drafts and ignores stale connection tests after a URL edit",async()=>{
    const {wrapper,online}=await mountPanel();
    let finish!:()=>void;
    const test=vi.fn(()=>new Promise(resolve=>{finish=()=>resolve({secureStorage:true,hasSession:false})}));
    Object.assign(online,{testConnection:test});
    await wrapper.get('[data-testid=connection-edit]').trigger("click");
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    await modal("connections-test").trigger("click");
    expect(test).toHaveBeenCalledWith(SERVER_A);
    await modal("connections-url").setValue("https://other.example");
    finish();await flushPromises();
    expect(document.querySelector('[data-testid=connections-test-result]')).toBeNull();
    await modal("connections-cancel").trigger("click");
    await modal("dialog-cancel").trigger("click");
    expect((modal("connections-url").element as HTMLInputElement).value).toBe("https://other.example");
    await modal("connections-cancel").trigger("click");
    await modal("dialog-confirm").trigger("click");
    expect(document.querySelector('[data-testid=connections-form]')).toBeNull();
    expect(online.profiles.map(item=>item.baseUrl)).toEqual([SERVER_A]);
  });

  it("locates normalized duplicates before invoking the destructive address guard",async()=>{
    const guard=vi.fn(async()=>false);
    const {wrapper,online}=await mountPanel(guard);
    const previous=online.profiles[0]!.name;
    await wrapper.get('[data-testid=connections-add]').trigger("click");
    await modal("connections-url").setValue("http://127.0.0.1:8080///");
    await modal("connections-name").setValue("重复");
    await modal("connections-save").trigger("click");
    expect(modal("connections-form-error").text()).toContain("已存在");
    expect(online.profiles[0]?.name).toBe(previous);
    await modal("connections-duplicate").trigger("click");
    await modal("dialog-confirm").trigger("click");
    await modal("connections-url").setValue("https://other.example");
    await modal("connections-save").trigger("click");
    await flushPromises();
    expect(guard).toHaveBeenCalledExactlyOnceWith(SERVER_A,"address");
    expect(online.profiles[0]?.baseUrl).toBe(SERVER_A);
    expect(modal("connections-url").exists()).toBe(true);
  });

  it("empty state opens an isolated editor and saves only after the user confirms",async()=>{
    const {wrapper,online}=await mountPanel();
    online.removeProfile(SERVER_A);await flushPromises();
    await wrapper.get('[data-testid=connections-empty-add]').trigger("click");
    await modal("connections-cancel").trigger("click");
    expect(online.profiles).toEqual([]);
    await wrapper.get('[data-testid=connections-empty-add]').trigger("click");
    await modal("connections-url").setValue("https://New.Example:443/");
    await modal("connections-name").setValue("示例");
    Object.assign(online,{testConnection:vi.fn().mockRejectedValueOnce(new Error("connection")).mockResolvedValue({hasSession:false,secureStorage:true})});
    await modal("connections-test").trigger("click");await flushPromises();
    expect(modal("connections-test-result").text()).toContain("失败");
    await modal("connections-test").trigger("click");await flushPromises();
    expect(modal("connections-test-result").text()).toContain("可用");
    expect(online.profiles).toEqual([]);
    await modal("connections-save").trigger("click");await flushPromises();
    expect(online.profiles).toEqual([{baseUrl:"https://new.example",name:"示例"}]);
  });
  it("distinguishes account authentication from browsing for an already signed-in profile", async () => {
    const { wrapper, api, online, i18n } = await mountPanel();
    await online.login('alice', 'password8');
    const resume = vi.spyOn(api, "onlineResume");
    const user = online.user;
    for (const language of ['zh-CN', 'en'] as const) {
      i18n.global.locale.value = language; await flushPromises();
      const account = wrapper.get('[data-testid="connection-login"]');
      expect.soft(account.text()).toContain(user!.displayName);
      expect.soft(account.attributes('aria-label')).toContain(language === 'zh-CN' ? '账号与安全' : 'Account');
      expect.soft(account.text()).not.toBe(wrapper.get('[data-testid="connection-browse"]').text());
      await account.trigger('click');
      expect(online.dialogOpen).toBe(true);
      expect(online.user).toEqual(user);
      expect(resume).not.toHaveBeenCalled();
      online.dialogOpen = false;
      online.error = "Error invoking remote method 'online:me': Error: online-not-signed-in";
      await flushPromises();
      expect.soft(wrapper.get('[data-testid="connections-error"]').text()).toContain(language === 'zh-CN' ? '请先登录在线服务器' : 'Sign in to the online server first');
      online.error = 'unknown-server-error: original business detail'; await flushPromises();
      expect(wrapper.get('[data-testid="connections-error"]').text()).toContain('unknown-server-error: original business detail');
      online.error = null;
    }
  });
  it("reopens sign-in for an expired session on the selected connection", async () => {
    const { wrapper, api, online } = await mountPanel();
    await online.login("alice", "password8");
    const resume = vi.spyOn(api, "onlineResume").mockResolvedValue({ outcome: "signed-out" });
    online.error = "Error invoking remote method 'online:workspaces': Error: online-not-signed-in";
    await wrapper.get('[data-testid="connection-login"]').trigger("click");
    await flushPromises();
    expect(resume).toHaveBeenCalledExactlyOnceWith({ baseUrl: SERVER_A });
    expect(online.dialogOpen).toBe(true);
    expect(online.loggedIn).toBe(false);
  });
  it("连接列表：档案行（昵称+地址）渲染；未登录无状态标签", async () => {
    const { wrapper } = await mountPanel();
    const row = wrapper.find(`[data-testid="connection-${SERVER_A}"]`);
    expect(row.exists()).toBe(true);
    expect(row.text()).toContain("团队服务器");
    expect(row.text()).toContain(SERVER_A);
    expect(wrapper.find('[data-testid="connection-logged-in"]').exists()).toBe(false);
  });

  it("新增连接：url 形态校验（缺 http(s) → 行内错误不落 store）；合法则保存进列表并持久化", async () => {
    const { wrapper, online, storage } = await mountPanel();
    await wrapper.find('[data-testid="connections-add"]').trigger("click");
    await modal('connections-url').setValue("ftp://bad");
    await modal('connections-save').trigger("click");
    expect(modal('connections-form-error').text()).toContain("https://");
    expect(online.profiles).toHaveLength(1); // 未新增
    await modal('connections-url').setValue("https://10.0.0.8:9000");
    await modal('connections-name').setValue("备用");
    await modal('connections-save').trigger("click");
    expect(online.profiles.map((p) => p.baseUrl)).toEqual([SERVER_A, "https://10.0.0.8:9000"]);
    expect(online.activeBaseUrl).toBe("https://10.0.0.8:9000"); // 新档案即激活
    // 持久化落在注入的 storage（组件测试不写真实 localStorage）
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).servers).toHaveLength(2);
  });

  it("编辑连接：回填既有档案，保存改昵称（同地址语义）", async () => {
    const { wrapper, api, online } = await mountPanel();
    await online.login("alice", "password8");
    const signedInUser = online.user;
    api.onlineResume = async () => ({ outcome: "signed-out" });
    await wrapper.find('[data-testid="connection-edit"]').trigger("click");
    expect((modal('connections-url').element as HTMLInputElement).value).toBe(SERVER_A);
    await modal('connections-name').setValue("新昵称");
    await modal('connections-save').trigger("click");
    await flushPromises();
    expect(online.profiles.map((p) => p.name)).toEqual(["新昵称"]);
    expect(online.profiles).toHaveLength(1); // 同地址改昵称，不新增
    expect(online.activeBaseUrl).toBe(SERVER_A);
    expect(online.loggedIn).toBe(true);
    expect(online.user).toEqual(signedInUser);
  });

  it("editing an address replaces the original profile instead of adding another connection", async () => {
    const { wrapper, api, online, storage } = await mountPanel();
    await online.login("alice", "password8");
    api.onlineResume = async () => ({ outcome: "signed-out" });
    await wrapper.find('[data-testid="connection-edit"]').trigger("click");
    await modal('connections-url').setValue("https://10.0.0.8:9000");
    await modal('connections-name').setValue("新地址");
    await modal('connections-save').trigger("click");
    await modal("dialog-confirm").trigger("click");
    await flushPromises();
    expect(online.profiles).toEqual([{ baseUrl: "https://10.0.0.8:9000", name: "新地址" }]);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toEqual({ active: "https://10.0.0.8:9000", servers: [{ baseUrl: "https://10.0.0.8:9000", name: "新地址" }] });
    expect(wrapper.findAll('[data-testid^="connection-http"]')).toHaveLength(1);
    expect(online.loggedIn).toBe(false);
    expect(online.user).toBeNull();
    expect(wrapper.find('[data-testid="connection-logged-in"]').exists()).toBe(false);
  });

  it("editing to an equivalent existing address rejects the duplicate without changing either connection", async () => {
    const { wrapper, online, storage, i18n } = await mountPanel();
    online.addProfile("https://10.0.0.8:9000/", "备用");
    online.setActive(SERVER_A);
    await flushPromises();
    await online.login("alice", "password8");
    const signedInUser = online.user;
    const persisted = storage.getItem(STORAGE_KEY);
    const profiles = [{ baseUrl: SERVER_A, name: "团队服务器" }, { baseUrl: "https://10.0.0.8:9000", name: "备用" }];
    await wrapper.find(`[data-testid="connection-${SERVER_A}"] [data-testid="connection-edit"]`).trigger("click");
    await modal('connections-url').setValue("  https://10.0.0.8:9000///  ");
    await modal('connections-name').setValue("不可覆盖");
    await modal('connections-save').trigger("click");
    await flushPromises();
    expect.soft(online.profiles).toEqual(profiles);
    expect.soft(storage.getItem(STORAGE_KEY)).toBe(persisted);
    expect.soft(online.activeBaseUrl).toBe(SERVER_A);
    expect.soft(online.loggedIn).toBe(true);
    expect.soft(online.user).toEqual(signedInUser);
    expect.soft(modal('connections-form').exists()).toBe(true);
    expect(modal('connections-form-error').exists(), "the form must explain the duplicate rather than silently saving").toBe(true);
    expect(modal('connections-form-error').text()).toContain("已存在");
    i18n.global.locale.value = "en";
    await modal('connections-save').trigger("click");
    expect(modal('connections-form-error').text()).toContain("already exists");
    expect(online.profiles).toEqual(profiles);
    expect(storage.getItem(STORAGE_KEY)).toBe(persisted);
    i18n.global.locale.value = "zh-CN";
  });

  it("editing an inactive connection keeps the active login and profile order", async () => {
    const { wrapper, api, online, storage } = await mountPanel();
    const other = "https://10.0.0.8:9000";
    online.addProfile(other, "活动连接");
    await flushPromises();
    await online.login("bob", "password8");
    const signedInUser = online.user;
    api.onlineResume = async () => ({ outcome: "signed-out" });
    await wrapper.find(`[data-testid="connection-${SERVER_A}"] [data-testid="connection-edit"]`).trigger("click");
    await modal('connections-url').setValue("https://10.0.0.9:9000");
    await modal('connections-save').trigger("click");
    await modal("dialog-confirm").trigger("click");
    await flushPromises();
    expect(online.profiles).toEqual([{ baseUrl: "https://10.0.0.9:9000", name: "团队服务器" }, { baseUrl: other, name: "活动连接" }]);
    expect(online.activeBaseUrl).toBe(other);
    expect(online.user).toEqual(signedInUser);
    expect(online.loggedIn).toBe(true);
    // An equivalent spelling of the active root is only a rename, not a token-key change.
    await wrapper.find(`[data-testid="connection-${other}"] [data-testid="connection-edit"]`).trigger("click");
    await modal('connections-url').setValue("  https://10.0.0.8:9000/  ");
    await modal('connections-name').setValue("仅改名称");
    await modal('connections-save').trigger("click");
    await flushPromises();
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toEqual({ active: other, servers: [{ baseUrl: "https://10.0.0.9:9000", name: "团队服务器" }, { baseUrl: other, name: "仅改名称" }] });
    expect(online.user).toEqual(signedInUser);
    expect(online.loggedIn).toBe(true);
  });

  it("删除连接：经二次确认后档案从列表消失、激活位回退", async () => {
    const { wrapper, online } = await mountPanel();
    online.addProfile("https://10.0.0.8:9000", "备用");
    await flushPromises();
    // 删除非激活的「备用」：破坏性动作先经既有确认对话框，确认前不动档案
    const backupRow = wrapper
      .findAll('[data-testid^="connection-http"]')
      .find((r) => r.attributes("data-testid") === "connection-https://10.0.0.8:9000")!;
    await backupRow.find('[data-testid="connection-delete"]').trigger("click");
    expect(online.profiles.map((p) => p.baseUrl)).toEqual([SERVER_A, "https://10.0.0.8:9000"]);
    const confirm = document.body.querySelector<HTMLElement>('[data-testid="dialog-confirm"]');
    expect(confirm).not.toBeNull();
    await new DOMWrapper(confirm!).trigger("click");
    await flushPromises();
    expect(online.profiles.map((p) => p.baseUrl)).toEqual([SERVER_A]);
  });

  it("删除连接：取消二次确认时档案保持不变", async () => {
    const { wrapper, online } = await mountPanel();
    await wrapper.find('[data-testid="connection-delete"]').trigger("click");
    const cancel = document.body.querySelector<HTMLElement>('[data-testid="dialog-cancel"]');
    expect(cancel).not.toBeNull();
    await new DOMWrapper(cancel!).trigger("click");
    await flushPromises();
    expect(online.profiles.map((p) => p.baseUrl)).toEqual([SERVER_A]);
  });

  it("登录动作：激活档案 + 打开登录对话框（online.dialogOpen 置位）", async () => {
    const { wrapper, online } = await mountPanel();
    await wrapper.find('[data-testid="connection-login"]').trigger("click");
    expect(online.activeBaseUrl).toBe(SERVER_A);
    expect(online.dialogOpen).toBe(true);
  });

  it("浏览动作只发出一次意图，工作区由主页统一读取", async () => {
    const { api, wrapper, online, browsed } = await mountPanel();
    await api.onlineLogin({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    await online.resume(SERVER_A);
    // 预置一个团队空间（替身初始清单为空）
    await api.onlineWorkspaceCreate({ name: "团队空间甲" });
    const list=vi.spyOn(api,"onlineWorkspaceList");
    const browse=wrapper.get('[data-testid="connection-browse"]');
    expect(browse.element.tagName).toBe("BUTTON");
    expect(browse.text()).not.toContain("浏览");
    await browse.trigger("click");
    await flushPromises();
    expect(online.activeBaseUrl).toBe(SERVER_A);
    expect(browsed).toEqual([SERVER_A]);
    expect(list).not.toHaveBeenCalled();
  });
});
