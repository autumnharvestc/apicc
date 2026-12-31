// @vitest-environment jsdom
// 注：pinia/vue 响应式需要 DOM 环境，渲染层 store 测试用文件级 pragma 指定 jsdom（既有先例）。
// M3-B 任务 2：onlineStore 工厂测试——服务器档案增删改持久化（裁定 C：localStorage 先例）、
// 登录成功/失败（失败 → error 且不清旧态）、登出保留档案（档案与登录态分离）、注册双模式、
// 工厂隔离（先例：每调用独立 Pinia 实例）、init/resume 恢复链路（裁定 A 渲染侧）。
// api 用 memory 替身 + 按用例覆写（既有先例）；storage 注入内存替身保证隔离与断言。
import { describe, expect, it } from "vitest";
import { onlineTreeToDto } from "../../../src/shared/online/tree.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore, readPersisted, STORAGE_KEY } from "../../../src/renderer/src/stores/online.js";
import type { OnlineResumeOutput } from "../../../src/shared/online/types.js";

const USER = { id: "u-online-1", username: "alice", displayName: "示例用户" };
const SERVER_A = "http://127.0.0.1:8080";
const SERVER_B = "https://192.168.1.10:8080";

/** 内存 Storage 替身：与 jsdom/localStorage 同形，实例间互不共享（工厂隔离断言用）。 */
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

function setup() {
  const api = createMemoryApi();
  const storage = memStorage();
  const store = createOnlineStore({ api, storage });
  return { api, storage, store };
}

describe("onlineStore 工厂隔离", () => {
  it("LOGIN-001 refuses login and registration for an address that is not a saved connection", async () => {
    const { store, api } = setup();
    let calls = 0;
    api.onlineLogin = async () => { calls++; throw new Error("unexpected login"); };
    api.onlineRegister = async () => { calls++; throw new Error("unexpected registration"); };
    store.activeBaseUrl = SERVER_A;
    await store.login("alice", "password8");
    await store.register({ username: "alice", password: "password8", displayName: "Alice" });
    expect(calls).toBe(0);
    expect(store.loggedIn).toBe(false);
  });
  it("两实例（各自 storage/api）档案与登录态互不可见", async () => {
    const a = setup();
    const b = setup();
    expect(a.store.profiles).toEqual([]);
    a.store.addProfile(SERVER_A, "甲服务器");
    await a.store.login("alice", "password8");
    expect(b.store.profiles).toEqual([]);
    expect(b.store.loggedIn).toBe(false);
    expect(b.store.user).toBeNull();
    // storage 互不共享：A 的档案不进 B 的存储
    expect(b.storage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("服务器档案（裁定 C：localStorage 持久化，增删改）", () => {
  it("addProfile：url 归一去空格、激活档案、持久化；同 baseUrl 重复保存 = 改昵称", () => {
    const { store, storage } = setup();
    expect(store.addProfile(`  ${SERVER_A}  `, " 团队服务器 ")).toBe(true);
    expect(store.profiles).toEqual([{ baseUrl: SERVER_A, name: "团队服务器" }]);
    expect(store.activeBaseUrl).toBe(SERVER_A);
    // 持久化：storage 里能读回同一状态
    expect(readPersisted(storage)).toEqual({ active: SERVER_A, servers: [{ baseUrl: SERVER_A, name: "团队服务器" }] });
    // 同 baseUrl 再保存 → 更新昵称而非新增
    expect(store.addProfile(SERVER_A, "改名")).toBe(true);
    expect(store.profiles).toHaveLength(1);
    expect(store.profiles[0]!.name).toBe("改名");
  });

  it("does not send credentials to untrusted http or addresses with embedded account data", () => {
    const {store}=setup();
    expect(store.addProfile("http://192.168.1.10:8080","unsafe")).toBe(false);
    expect(store.addProfile("https://account@team.example.test","unsafe")).toBe(false);
    expect(store.addProfile("https://team.example.test/?auth=code","unsafe")).toBe(false);
    expect(store.profiles).toHaveLength(0);
  });
  it("addProfile：非 http(s) 形态拒绝（store 侧护栏，组件已先行校验）", () => {
    const { store } = setup();
    expect(store.addProfile("ftp://x", "n")).toBe(false);
    expect(store.addProfile("", "n")).toBe(false);
    expect(store.profiles).toEqual([]);
    expect(store.activeBaseUrl).toBeNull();
  });

  it("addProfile 换目标与 setActive 同口径：清旧登录态并对新目标 resume（审查重要 2）", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8"); // 登录在 A
    expect(store.loggedIn).toBe(true);
    const resumes: string[] = [];
    // 挂起 resume：观察「换目标即清旧登录态」的中间态，再放行验活结果
    let resolveResume!: (out: OnlineResumeOutput) => void;
    api.onlineResume = async (input): Promise<OnlineResumeOutput> => {
      resumes.push(input.baseUrl);
      return new Promise<OnlineResumeOutput>((resolve) => {
        resolveResume = resolve;
      });
    };
    // 修复前：activeBaseUrl 切到 B 但 loggedIn/user 仍是旧 A 的（假登录态）且不触发 resume
    store.addProfile(SERVER_B, "乙");
    await flush();
    expect(store.activeBaseUrl).toBe(SERVER_B);
    expect(store.loggedIn).toBe(false); // 中间态：旧 A 登录态已清
    expect(store.user).toBeNull();
    // 验活完成（B 存档有效）→ 恢复 B 的登录态（用户来自 B 的验活结果）
    resolveResume({ outcome: "restored", user: { ...USER, username: SERVER_B } });
    await flush();
    expect(resumes).toEqual([SERVER_B]); // 档案激活即 resume
    expect(store.loggedIn).toBe(true);
    expect(store.user!.username).toBe(SERVER_B);
  });

  it("addProfile 同 baseUrl 改昵称：目标未变，不动登录态、不重复 resume（审查重要 2 同口径的反向面）", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8");
    expect(store.loggedIn).toBe(true);
    const resumes: string[] = [];
    api.onlineResume = async (input): Promise<OnlineResumeOutput> => {
      resumes.push(input.baseUrl);
      return { outcome: "restored", user: USER };
    };
    expect(store.addProfile(SERVER_A, "改名")).toBe(true);
    await flush();
    expect(store.profiles[0]!.name).toBe("改名");
    expect(store.loggedIn).toBe(true); // 登录态保留
    expect(store.user).toEqual(USER);
    expect(resumes).toEqual([]); // 目标未变不触发 resume
  });

  it("removeProfile：删除档案并持久化；删除激活档案时清激活位与登录态（档案与登录态分离的反向操作）", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8");
    expect(store.loggedIn).toBe(true);
    // 删除激活档案（登录目标）：档案移除、激活位与本地登录态清除（尽力吊销由 store 发起）
    store.removeProfile(SERVER_A);
    expect(store.profiles).toEqual([]);
    expect(store.activeBaseUrl).toBeNull();
    expect(store.loggedIn).toBe(false);
    // 未激活档案删除不动登录态：重建登录态（B 档案 + 存档有效）后删除旁路档案 A
    store.addProfile(SERVER_A, "甲");
    store.addProfile(SERVER_B, "乙");
    api.onlineResume = async (input): Promise<OnlineResumeOutput> => ({ outcome: "restored", user: { ...USER, username: input.baseUrl } });
    store.setActive(SERVER_B);
    await flush();
    expect(store.loggedIn).toBe(true);
    store.removeProfile(SERVER_A);
    expect(store.loggedIn).toBe(true);
    expect(store.activeBaseUrl).toBe(SERVER_B);
  });

  it("readPersisted：坏 JSON / 形状不符 → 空白状态 + 不抛（缺失/损坏一律降级）", () => {
    const storage = memStorage();
    storage.setItem(STORAGE_KEY, "not-json{");
    expect(readPersisted(storage)).toEqual({ active: null, servers: [] });
    storage.setItem(STORAGE_KEY, JSON.stringify({ servers: "nope", active: 3 }));
    expect(readPersisted(storage)).toEqual({ active: null, servers: [] });
    // 条目形状不全的被过滤，active 指向不存在档案时复位 null
    storage.setItem(STORAGE_KEY, JSON.stringify({ servers: [{ baseUrl: SERVER_A }, { baseUrl: SERVER_B, name: "乙" }], active: SERVER_A }));
    expect(readPersisted(storage)).toEqual({ active: null, servers: [{ baseUrl: SERVER_B, name: "乙" }] });
  });
});

describe("登录 / 登出 / 注册（plan 任务 2 步骤 1③④）", () => {
  it("login 成功 → user/expiresAt/loggedIn 上屏、error 清空", async () => {
    const { store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8");
    expect(store.loggedIn).toBe(true);
    expect(store.user).toEqual(USER);
    expect(new Date(store.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(store.error).toBeNull();
    expect(store.submitting).toBe(false);
  });

  it("login 失败 → error 置位且不清旧态（已登录另一态原样保留）；档案不受影响", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8");
    const beforeUser = store.user;
    const originalLogin = api.onlineLogin.bind(api);
    api.onlineLogin = async () => {
      throw new Error("用户名或密码错误");
    };
    await store.login("alice", "wrong-password");
    expect(store.error).toBe("用户名或密码错误");
    expect(store.loggedIn).toBe(true);
    expect(store.user).toBe(beforeUser);
    expect(store.profiles).toHaveLength(1);
    // 失败后恢复：旧错误被下一次成功清空
    api.onlineLogin = originalLogin;
    await store.login("alice", "password8");
    expect(store.error).toBeNull();
  });

  it("未选激活档案时 login/register 直接返回（组件已禁用提交，store 静默护栏）", async () => {
    const { store } = setup();
    await store.login("alice", "password8");
    expect(store.loggedIn).toBe(false);
    await expect(store.register({ username: "a", password: "password8", displayName: "d" })).resolves.toBe(false);
  });

  it("logout → 登录态清空、档案保留（裁定 C：登出不清档案）", async () => {
    const { store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8");
    await store.logout();
    expect(store.loggedIn).toBe(false);
    expect(store.user).toBeNull();
    expect(store.profiles).toHaveLength(1);
    expect(store.activeBaseUrl).toBe(SERVER_A);
  });

  it("register 成功 → 返回 true 且不建立登录态；失败 → 返回 false + error 上屏", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    const registered: unknown[] = [];
    api.onlineRegister = async (input) => {
      registered.push(input);
      return { id: "u-2", username: input.username, displayName: input.displayName };
    };
    await expect(store.register({ username: "bob", password: "password8", displayName: "Bob" })).resolves.toBe(true);
    expect(registered).toHaveLength(1);
    expect(store.loggedIn).toBe(false);
    api.onlineRegister = async () => {
      throw new Error("用户名已被占用");
    };
    await expect(store.register({ username: "bob", password: "password8", displayName: "Bob" })).resolves.toBe(false);
    expect(store.error).toBe("用户名已被占用");
  });

  it("refreshWorkspaces：登录后拉取工作区列表入 store（列表 UI 归任务 3）", async () => {
    const { store } = setup();
    store.addProfile(SERVER_A, "甲");
    await store.login("alice", "password8");
    await store.refreshWorkspaces();
    expect(store.workspaces.length).toBeGreaterThan(0);
  });
});

describe("init / resume / setActive（裁定 A 渲染侧恢复链路）", () => {
  it.each(["success", "failure"] as const)("LOGIN-001 ignores late workspace %s from the previous target", async (outcome) => {
    const { store, api } = setup();
    store.addProfile(SERVER_A, "A");
    await flush();
    let resolve!: (value: Awaited<ReturnType<typeof api.onlineWorkspaceList>>) => void;
    let reject!: (reason: Error) => void;
    api.onlineWorkspaceList = () => new Promise((done, fail) => { resolve = done; reject = fail; });
    const oldRead = store.refreshWorkspaces();
    store.addProfile(SERVER_B, "B");
    await flush();
    const current = [{ id: "new", name: "New workspace", myRole: "OWNER" as const, createdAt: "2026-11-07T00:00:00Z" }];
    store.workspaces = current;
    if (outcome === "success") resolve([{ ...current[0]!, id: "old", name: "Old workspace" }]);
    else reject(new Error("old workspace failure"));
    await oldRead;
    expect(store.workspaces).toEqual(current);
    expect(store.error).toBeNull();
  });
  it("stale authentication cannot replace the user or error of the newly active address", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    store.addProfile(SERVER_B, "乙");
    await flush();
    let finishOld!: (value: OnlineResumeOutput) => void;
    api.onlineResume = async ({ baseUrl }): Promise<OnlineResumeOutput> => baseUrl === SERVER_A
      ? new Promise(resolve => { finishOld = resolve; })
      : { outcome: "restored", user: { ...USER, username: "new-server-user" } };
    store.setActive(SERVER_A);
    store.setActive(SERVER_B);
    await flush();
    expect(store.activeBaseUrl).toBe(SERVER_B);
    expect(store.user?.username).toBe("new-server-user");
    finishOld({ outcome: "restored", user: { ...USER, username: "old-server-user" } });
    await flush();
    expect(store.activeBaseUrl).toBe(SERVER_B);
    expect(store.user?.username).toBe("new-server-user");
    expect(store.loggedIn).toBe(true);
    expect(store.restoring).toBe(false);
    expect(store.error).toBeNull();
    api.onlineResume = async ({ baseUrl }) => ({ outcome: "restored", user: { ...USER, username: baseUrl === SERVER_B ? "new-server-user" : "old-server-user" } });
    store.setActive(SERVER_A);
    await flush();
    let failOldLogin!: (error: Error) => void;
    api.onlineLogin = async () => new Promise((_, reject) => { failOldLogin = reject; });
    const oldLogin = store.login("old-server-user", "password8");
    store.setActive(SERVER_B);
    await flush();
    expect(store.user?.username).toBe("new-server-user");
    failOldLogin(new Error("old-server-login-failed"));
    await oldLogin;
    expect(store.user?.username).toBe("new-server-user");
    expect(store.error).toBeNull();
    expect(store.submitting).toBe(false);
  });

  it("init：载入档案并对激活档案 resume；存档有效（替身已登录）→ 登录态恢复", async () => {
    const { api, storage } = setup();
    await api.onlineLogin({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    // 预置档案存储（模拟上次会话配置）
    storage.setItem(STORAGE_KEY, JSON.stringify({ active: SERVER_A, servers: [{ baseUrl: SERVER_A, name: "甲" }] }));
    const store = createOnlineStore({ api, storage });
    await store.init();
    expect(store.profiles).toEqual([{ baseUrl: SERVER_A, name: "甲" }]);
    expect(store.loggedIn).toBe(true);
    expect(store.user).toEqual(USER);
    expect(store.restoring).toBe(false);
  });

  it("init：验活失败（替身未登录 → signed-out）→ 保持登出态，档案保留、不抛", async () => {
    const { storage } = setup();
    storage.setItem(STORAGE_KEY, JSON.stringify({ active: SERVER_A, servers: [{ baseUrl: SERVER_A, name: "甲" }] }));
    const store = createOnlineStore({ api: createMemoryApi(), storage });
    await expect(store.init()).resolves.toBeUndefined();
    expect(store.loggedIn).toBe(false);
    expect(store.profiles).toHaveLength(1);
  });

  it("init：无档案/存储损坏 → 空档案不 resume、不抛", async () => {
    const { storage } = setup();
    storage.setItem(STORAGE_KEY, "broken{");
    const store = createOnlineStore({ api: createMemoryApi(), storage });
    await expect(store.init()).resolves.toBeUndefined();
    expect(store.profiles).toEqual([]);
    expect(store.activeBaseUrl).toBeNull();
    expect(store.loggedIn).toBe(false);
  });

  it("setActive：切换档案 → 以新 baseUrl resume（spy 记录），旧登录态先清再恢复", async () => {
    const { api, store } = setup();
    store.addProfile(SERVER_A, "甲");
    store.addProfile(SERVER_B, "乙");
    await store.login("alice", "password8"); // 登录在 A（激活档案 A）
    expect(store.loggedIn).toBe(true);
    const resumes: string[] = [];
    api.onlineResume = async (input: { baseUrl: string }): Promise<OnlineResumeOutput> => {
      resumes.push(input.baseUrl);
      return { outcome: "restored", user: { ...USER, username: input.baseUrl } };
    };
    store.setActive(SERVER_B);
    await flush();
    expect(resumes).toEqual([SERVER_B]);
    expect(store.activeBaseUrl).toBe(SERVER_B);
    expect(store.loggedIn).toBe(true);
    // 恢复的用户来自 B 的验活结果（username 以 baseUrl 区分）
    expect(store.user!.username).toBe(SERVER_B);
  });
});

/** 排空微任务队列（resume/login 的 await 链）。 */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

it("A02-9 expires cached material access, including pending reads, before reopening a same-role project", async () => {
  const { api, store } = setup();
  store.addProfile(SERVER_A, "A");
  await store.login("alice", "password8");
  const id = store.user!.id;
  const active = store.execution;
  active.activate({ serverId: SERVER_A + "/api/v1", ownerId: id, scope: { workspaceId: "1", groupId: "1", projectId: "1" } });
  active.setVisible(true);
  const allowed = { credentials: [], attachments: [], capabilities: ["material.read"] };
  active.materialMetadata = allowed;
  let resolve!: (value: typeof allowed) => void;
  api.onlineExecution = () => new Promise<typeof allowed>(done => { resolve = done; });
  const pending = active.reloadMaterials();
  store.expireSession({ baseUrl: SERVER_A, userId: id });
  resolve(allowed);
  await pending;
  expect(active.materialMetadata).toBeNull();
  active.setVisible(false);
});

it("原地重新登录只接受同一服务器、同一主体，不重复弹窗或发送写请求", async () => {
  const {api,store} = setup();
  store.addProfile(SERVER_A,"A");
  await store.login("alice","password8");
  const id=store.user!.id;
  store.expireSession({baseUrl:SERVER_B,userId:id});
  expect(store.loggedIn).toBe(true);
  store.expireSession({baseUrl:SERVER_A,userId:id});
  expect(store.dialogOpen).toBe(true);
  expect(store.sessionLocked).toBe(true);
  store.dialogOpen=false;
  store.expireSession({baseUrl:SERVER_A,userId:id});
  expect(store.dialogOpen).toBe(false);
  store.openConnectionAccount(SERVER_A);
  api.onlineLogin=async()=>({expiresAt:"",user:{...USER,id:"other"}});
  await store.login("other","password8");
  expect(store.sessionLocked).toBe(true);
  expect(store.user?.id).toBe(id);
  api.onlineLogin=async()=>({expiresAt:"",user:{...USER,id}});
  await store.login("alice","password8");
  expect(store.sessionLocked).toBe(false);
  expect(store.loggedIn).toBe(true);
  expect(store.dialogOpen).toBe(false);
});

it.each(["missing", "moved", "downgraded"] as const)("CO-01 rechecks each project separately when B is %s", async change => {
  const { store, api } = setup();
  const ws = {id:"1", name:"team", myRole:"EDITOR" as const, createdAt:""};
  const a = {id:"2", name:"A", groupId:"4", myRole:"EDITOR" as const};
  const b = {...a, id:"3", name:"B"};
  const makeBuffer = (path:string) => ({path, kind:"file" as const, raw:"draft", snapshot:"saved", version:7, problems:[], api:null, loading:false});
  let writes = 0;
  api.onlineFilePut = async()=>{ writes++; throw new Error('unexpected write'); };
  api.onlineLogin = async()=>({expiresAt:"",user:{...USER,id:"9"}});
  api.onlineWorkspaceList = async()=>[ws];
  api.onlineTreeGet = async()=>({workspaceId:ws.id, projects:[a, ...(change==="missing" ? [] :
    [change==="moved" ? {...b,groupId:"5"} : {...b,myRole:"VIEWER" as const}])], rootVersion:2, files:[]});
  store.addProfile(SERVER_A,"A");
  await store.login("alice","password8");
  store.activeWorkspaceId = ws.id;
  store.sessions[ws.id] = {workspace:ws,baseUrl:SERVER_A,ownerId:"9",projects:[a,b],tree:null,
    buffers:{"2/draft":makeBuffer("2/draft"),"3/draft":makeBuffer("3/draft")}, activeEditorPath:"2/draft"};
  const draft = store.sessions[ws.id]!.buffers["2/draft"];
  store.expireSession({baseUrl:SERVER_A,userId:"9"});
  await store.login("alice","password8");
  expect(store.sessionLocked).toBe(false);
  expect(store.executionContext("2")?.scope.projectId).toBe("2");
  expect(store.canEdit("2/draft")).toBe(true);
  expect(store.sessions[ws.id]!.buffers["2/draft"]).toBe(draft);
  expect(store.editorRaw).toBe("draft");
  expect(store.editorVersion).toBe(7);
  expect(store.executionContext("3")).toBeNull();
  expect(store.canEdit("3/draft")).toBe(false);
  await store.selectNode("file","3/draft");
  expect(store.editorPath).toBe("2/draft");
  expect(store.sessions[ws.id]!.buffers["3/draft"]?.raw).toBe("draft");
  expect(writes).toBe(0);
});

it.each(["unopened", "tab", "buffer", "refresh-failed", "unknown"] as const)("CO-01 retains only resident project origins after loss and a group move · %s", async mode=>{
  const api = createMemoryApi();
  const ws = {id:"1", name:"team", myRole:"EDITOR" as const, createdAt:""};
  const a = {id:"2", name:"A", groupId:"4", myRole:"EDITOR" as const};
  const b = {...a, id:"3", name:"B"};
  const moved = {...b, groupId:"5"};
  const tabs = mode==="tab" ? [a.id,b.id] : [a.id];
  const store = createOnlineStore({ api, storage:memStorage(), residentProjects:()=>tabs });
  const makeBuffer = (path:string) => ({path, kind:"file" as const, raw:"draft", snapshot:"saved", version:7, problems:[], api:null, loading:false});
  const tree = {workspaceId:ws.id, projects:[a,moved], rootVersion:2, files:[]};
  const view = {workspaceId:ws.id, name:ws.name, myRole:ws.myRole, projects:tree.projects, tree:onlineTreeToDto(tree,ws.name)};
  api.onlineLogin = async()=>({expiresAt:"",user:{...USER,id:"9"}});
  api.onlineWorkspaceList = async()=>[ws];
  api.onlineTreeGet = async()=>tree;
  api.onlineWorkspaceOpen = async()=>view;
  api.onlineTreeView = async()=>{
    if(mode==="refresh-failed") throw new Error("offline");
    return {...view,projects:[a]};
  };
  let reads=0;
  api.onlineFilesGet = async({paths})=>{
    reads++;
    return {files:paths.map(path=>({path,version:8,hash:"h",content:"fresh"})),missing:[]};
  };
  store.addProfile(SERVER_A,"A");
  await store.login("alice","password8");
  store.activeWorkspaceId = ws.id;
  store.sessions[ws.id] = {workspace:ws,baseUrl:SERVER_A,ownerId:"9",projects:[a,b],tree:null,
    buffers:{"2/draft":makeBuffer("2/draft")},activeEditorPath:"2/draft"};
  const session=store.sessions[ws.id]!;
  if(mode!=="tab" && mode!=="unopened")session.buffers["3/draft"]=makeBuffer("3/draft");
  if(mode==="tab")store.removeUnavailableProject(ws.id,b.id);
  if(mode==="buffer" || mode==="refresh-failed")await store.refreshTreeView(true);
  if(mode==="unknown")session.projects=[a]; // Legacy buffer with no trusted origin.
  if(mode!=="unopened"){
    expect(store.canEdit("3/draft")).toBe(false);
    await store.selectNode("file","3/draft");
    expect(reads).toBe(0);
    expect(session.activeEditorPath).toBe("2/draft");
  }
  store.expireSession({baseUrl:SERVER_A,userId:"9"});
  await store.login("alice","password8");
  await store.openWorkspace(ws);
  expect(store.canEdit("2/draft")).toBe(true);
  expect(store.canEdit("99/draft")).toBe(false);
  await store.selectNode("file","99/draft");
  expect(reads).toBe(0);
  if(mode!=="unopened"){
    expect(store.sessions[ws.id]!.recovery).toMatchObject([{previous:{id:"3"},reason:mode==="unknown"?"unverified":"moved"}]);
    expect(store.executionContext("3")).toBeNull();
    await store.selectNode("file","3/draft");
    expect(reads).toBe(0);
    expect(store.editorPath).toBe("2/draft");
    if(mode!=="tab")expect(store.sessions[ws.id]!.buffers["3/draft"]?.raw).toBe("draft");
    if(mode==="tab")tabs.pop();
    store.evictProjectBuffers(ws.id,"3");
  }
  expect(store.executionContext("3")?.scope.groupId).toBe("5");
  await store.selectNode("file","3/draft");
  expect(reads).toBe(1);
  expect(store.editorRaw).toBe("fresh");
});

describe("同编号项目切签中的认证边界", () => {
  async function twoServers(){
    const {api,store} = setup();
    for(const baseUrl of [SERVER_A,SERVER_B]){
      store.addProfile(baseUrl,baseUrl);
      await store.login("alice","password8");
      await store.refreshWorkspaces();
      await store.openWorkspace(store.workspaces[0]!);
    }
    const workspaceId=store.activeWorkspaceId!, ownerId=store.user!.id;
    const ref={baseUrl:SERVER_A,workspaceId,ownerId};
    const retained=store.sessionFor(ref)!;
    const projectId=retained.projects[0]!.id;
    return {api,store,ref,projectId,retained};
  }
  it("后台 A 撤销不锁 B，恢复 A 的登录取消后 B 可继续，原稿仍归 A", async()=>{
    const {store,ref,projectId,retained}=await twoServers();
    const b=store.activeWorkspace!;
    store.expireSession({baseUrl:SERVER_A,userId:ref.ownerId});
    expect(store.sessionLocked || store.dialogOpen).toBe(false);
    expect(store.activeWorkspace).toEqual(b);
    expect(store.lockedOwners[SERVER_A]).toBe(ref.ownerId);
    const task=store.prepareWorkspace(ref,projectId,()=>true,true);
    for(let i=0;i<10&&!store.dialogOpen;i++)await Promise.resolve();
    expect(store.dialogOpen).toBe(true);
    store.dialogOpen=false;
    expect(await task).toBe(false);
    expect(store.activeBaseUrl).toBe(SERVER_B);
    expect(store.activeWorkspace).toEqual(b);
    expect(store.sessionFor(ref)?.buffers).toBe(retained.buffers);
    const next=store.prepareWorkspace(ref,projectId,()=>true,true);
    for(let i=0;i<10&&!store.dialogOpen;i++)await Promise.resolve();
    expect(store.dialogOpen).toBe(true);
    await store.login("alice","password8");
    expect(await next).toBe(true);
    expect(store.activeBaseUrl).toBe(SERVER_A);
    expect(store.sessionFor(ref)?.buffers).toBe(retained.buffers);
  });
  it("切至不可用服务器，恢复原身份与工作区，不弹登录或重放写入", async()=>{
    const {store,api,ref,projectId}=await twoServers();
    const resume=api.onlineResume.bind(api);
    api.onlineResume=input=>input.baseUrl===SERVER_A?Promise.resolve({outcome:"retry"}):resume(input);
    expect(await store.prepareWorkspace(ref,projectId,()=>true,true)).toBe(false);
    expect(store.activeBaseUrl).toBe(SERVER_B);
    expect(store.activeWorkspaceId).toBe(ref.workspaceId);
    expect(store.dialogOpen).toBe(false);
    expect(store.loggedIn).toBe(true);
  });
});

it("ignores a delayed activation rejection after a newer workspace has succeeded",async()=>{
  const {store,api}=setup();
  store.addProfile(SERVER_A,"A");
  await store.login("alice","password8");
  let rejectFirst!:(e:Error)=>void;
  api.onlineWorkspaceActivate=async id=>{ if(id==="first") await new Promise<void>((_,reject)=>{ rejectFirst=reject; }); };
  const pending=store.activateWorkspace("first");
  await store.activateWorkspace("second");
  rejectFirst(new Error("old failure"));
  await pending;
  expect(store.activeWorkspaceId).toBe("second");
  expect(store.error).toBeNull();
});
