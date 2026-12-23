// M3-B 任务 2（裁定 A）：online session resume——token 恢复链路。
// 重启语义：login 存档 → 新 session 实例（生产 = 应用重启后 main 进程新建）→ resume →
// GET /me 验活 → 登录态恢复；只有确认的 401 清档，暂时不可达允许重试。
// login/logout 按 baseUrl 存取凭据（tokenStore 已改造为按 baseUrl 索引）。
import { describe, expect, it } from "vitest";
import { createOnlineSession } from "../../../src/main/online/session.js";
import { createOnlineClient } from "../../../src/main/online/client.js";
import type { TokenStore } from "../../../src/main/online/tokenStore.js";

const json = (status: number, payload: unknown): Response => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
const USER = { id: "u-1", username: "alice", displayName: "Alice" };
const SERVER_A = "http://127.0.0.1:8080";
const SERVER_B = "http://192.168.1.10:8080";
const LOGIN_OK = (): Response => json(200, { token: "tok-1", expiresAt: "2026-10-03T00:00:00Z", user: USER });

interface CapturedRequest { url: string; method: string; headers: Record<string, string> }

/** 组合：可切换回包的假 fetch + 内存按 baseUrl 索引 tokenStore（记录 save/clear 供断言）。 */
function setup(initial: (req: CapturedRequest) => Response) {
  let handler = initial;
  const setHandler = (next: (req: CapturedRequest) => Response) => {
    handler = next;
  };
  const calls: CapturedRequest[] = [];
  const impl: typeof fetch = async (input, init) => {
    const req: CapturedRequest = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(req);
    return handler(req);
  };
  const memory = new Map<string, string>();
  const saved: Array<[string, string]> = [];
  const cleared: string[] = [];
  const tokenStore: TokenStore = {
    save: (baseUrl, token) => {
      saved.push([baseUrl, token]);
      memory.set(baseUrl, token);
    },
    load: (baseUrl) => memory.get(baseUrl) ?? null,
    clear: (baseUrl) => {
      cleared.push(baseUrl);
      memory.delete(baseUrl);
    },
  };
  const expirations: string[] = [];
  const makeSession = () =>
    createOnlineSession({
      createClient: (baseUrl, hooks) => createOnlineClient({ baseUrl, fetch: impl, timeoutMs: 5_000, onUnauthorized: hooks.onUnauthorized }),
      tokenStore, fetch: impl, onExpired: event => expirations.push(event.userId),
    });
  return { makeSession, expirations, setHandler, calls, saved, cleared, getSaved: (baseUrl: string) => memory.get(baseUrl) ?? null, getClearedCount: () => cleared.length };
}

const route = (req: CapturedRequest): Response => {
  if (req.url.endsWith("/auth/login")) return LOGIN_OK();
  if (req.url.endsWith("/auth/logout")) return new Response(null, { status: 204 });
  return json(200, USER);
};

describe("online session resume（任务 2 裁定 A）", () => {
  it("reports stable sign-in and workspace codes rather than Chinese main-process prose", async () => {
    const { makeSession } = setup(route); const session = makeSession();
    await expect.soft(session.me()).rejects.toThrow('online-not-signed-in');
    await expect.soft(session.getTreeView('missing')).rejects.toThrow('online-workspace-not-open');
  });
  it("重启语义：存档 → 新 session 实例 → resume → 登录态恢复（me 验活带头，后续请求可用）", async () => {
    const { makeSession, calls } = setup(route);
    await makeSession().login({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    // 全新 session 实例（同一 tokenStore 存档）
    const fresh = makeSession();
    expect(fresh.current).toBeNull();
    const out = await fresh.resume(SERVER_A);
    expect(out.outcome).toBe("restored");
    if (out.outcome === "restored") expect(out.user).toEqual(USER);
    expect(fresh.current).toEqual({ baseUrl: SERVER_A });
    // 恢复后的会话可用：me 自动带恢复的 token（验活请求即带头）
    const meCall = calls.find((c) => c.url.endsWith("/me"))!;
    expect(meCall.headers["Authorization"]).toBe("Bearer tok-1");
    expect(await fresh.me()).toEqual(USER);
  });

  it("过期 token（resume 验活 401）→ 清档登出：tokenStore.clear(baseUrl)、current 为 null、后续调用抛「尚未登录」", async () => {
    const { makeSession, setHandler, cleared, getSaved } = setup(route);
    await makeSession().login({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    // 重启后服务端 token 已过期：/me 401
    setHandler((req) => (req.url.endsWith("/me") ? json(401, { code: "token_expired", message: "登录已过期" }) : route(req)));
    const fresh = makeSession();
    const out = await fresh.resume(SERVER_A);
    expect(out).toEqual({ outcome: "signed-out" });
    // 401 钩子只清理一次：A 的凭据不再被持有
    expect(cleared).toEqual([SERVER_A]);
    expect(getSaved(SERVER_A)).toBeNull();
    expect(fresh.current).toBeNull();
    await expect(fresh.me()).rejects.toThrow('online-not-signed-in');
  });

  it("resume 验活 401 只清目标服务器存档，不串档清当前会话存档（审查重要 1）", async () => {
    const { makeSession, setHandler, cleared, getSaved } = setup(route);
    const session = makeSession();
    await session.login({ baseUrl: SERVER_A, username: "alice", password: "password8" }); // A 存档 + current=A
    await makeSession().login({ baseUrl: SERVER_B, username: "alice", password: "password8" }); // B 存档（此前登录过）
    // B 的 token 已过期：仅对 B 的 /me 回 401
    setHandler((req) => (req.url === `${SERVER_B}/api/v1/me` ? json(401, { code: "token_expired", message: "登录已过期" }) : route(req)));
    // 修复前：resume 的 onUnauthorized 经 current 反查 → 把 A 的有效存档误清
    await expect(session.resume(SERVER_B)).resolves.toEqual({ outcome: "signed-out" });
    expect(getSaved(SERVER_B)).toBeNull(); // B 存档已清
    expect(getSaved(SERVER_A)).toBe("tok-1"); // A 存档仍在
    expect(cleared.every((b) => b === SERVER_B)).toBe(true); // 清档只落在目标 baseUrl
    await expect(session.me()).rejects.toThrow("online-not-signed-in");
    setHandler(route);
    expect((await session.resume(SERVER_A)).outcome).toBe("restored");
  });

  it.each([
    ["network", () => { throw new TypeError("fetch failed"); }],
    ["timeout", () => { throw new DOMException("timeout", "TimeoutError"); }],
    ["unavailable", () => json(503, { code: "unavailable", message: "offline" })],
    ["forbidden", () => json(403, { code: "forbidden", message: "no" })],
    ["invalid", () => json(200, {})],
    ["proxy", () => new Response("proxy", { status: 401 })],
  ] as const)("验活 %s 保留凭据，重试前不可调用业务接口", async (_, respond) => {
    const { makeSession, setHandler, cleared } = setup(route);
    const session = makeSession();
    await session.login({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    setHandler(respond);
    await expect(session.resume(SERVER_A)).resolves.toEqual({ outcome: "retry" });
    expect(cleared).toEqual([]);
    expect(session.current).toBeNull();
    setHandler(route);
    await expect(session.resume(SERVER_A)).resolves.toEqual({ outcome: "restored", user: USER });
  });

  it("新账号已登录后同服务器旧请求的 401 不撤销新会话", async () => {
    const { makeSession, setHandler, cleared } = setup(route);
    const session = makeSession();
    await session.login({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    setHandler(() => json(401,{code:"unauthorized", message:"expired"}));
    const old = session.me();
    setHandler(route);
    await session.login({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    await expect(old).rejects.toMatchObject({status:401});
    expect(cleared).toEqual([]);
    expect(await session.me()).toEqual(USER);
  });

  it("无存档（该 baseUrl 从未登录）→ signed-out 且不清档（无凭据可清）", async () => {
    const { makeSession, cleared } = setup(route);
    const fresh = makeSession();
    await expect(fresh.resume(SERVER_A)).resolves.toEqual({ outcome: "signed-out" });
    expect(cleared).toEqual([]);
    expect(fresh.current).toBeNull();
  });

  it("login 按 baseUrl 存档、logout 只清对应 baseUrl（多服务器凭据互不影响）", async () => {
    const { makeSession, saved, cleared, calls } = setup(route);
    const session = makeSession();
    await session.login({ baseUrl: SERVER_A, username: "alice", password: "password8" });
    expect(saved).toEqual([[SERVER_A, "tok-1"]]);
    // 直接向 tokenStore 注入 B 的存档（模拟此前登录过 B）
    await makeSession().login({ baseUrl: SERVER_B, username: "alice", password: "password8" });
    await session.resume(SERVER_B);
    await session.logout();
    // logout 清当前激活 baseUrl（B），A 的存档保留
    expect(cleared).toEqual([SERVER_B]);
    expect(calls.at(-1)!.url).toBe(`${SERVER_B}/api/v1/auth/logout`);
  });
});

it("只处理控制端上携带本会话令牌的 401，同批失败只通知一次", async () => {
  const { makeSession, expirations, cleared, setHandler } = setup(route);
  const session = makeSession();
  await session.login({baseUrl:SERVER_A, username:"alice",password:"password8"});
  const signed = {headers:{Authorization:"Bearer tok-1"}};
  setHandler(()=>json(401,{code:"unauthorized",message:"expired"}));
  await session.controlFetch(SERVER_B+"/api/v1/other",signed);
  await session.controlFetch(SERVER_A+"/api/v1/other");
  await session.controlFetch(SERVER_A+"/api/v1/other",{headers:{Authorization:"Bearer other"}});
  expect(expirations).toEqual([]);
  const requests = [1,2,3].map(() => session.controlFetch(SERVER_A+"/api/v1/projects/1/assets",signed));
  expect((await Promise.all(requests)).every(res => res.status === 401)).toBe(true);
  expect(expirations).toEqual([USER.id]);
  expect(cleared).toEqual([SERVER_A]);
  expect(session.current).toBeNull();
});

it("rechecking the tree after reauthentication cannot transfer workspace ownership",async()=>{
  const {makeSession,setHandler,getSaved}=setup(route);
  const session=makeSession();
  const login={baseUrl:SERVER_A, username:"alice",password:"password8"};
  await session.login(login);
  session.openWorkspace({workspaceId:"1", name:"ws", myRole:"OWNER"});
  setHandler(()=>json(401,{code:"unauthorized",message:"expired"}));
  await session.controlFetch(SERVER_A+"/api/v1/projects/1/assets",{headers:{Authorization:"Bearer tok-1"}});
  setHandler(route);
  await session.login(login);
  setHandler(()=>json(200,{token:"other",expiresAt:"2026-10-03T00:00:00Z",user:{...USER,id:"u-2"}}));
  await expect(session.login(login)).rejects.toThrow("online-owner-mismatch");
  expect(getSaved(SERVER_A)).toBe("tok-1");
});
