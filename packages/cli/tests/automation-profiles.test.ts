import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, expect, it, vi } from "vitest";
import { openMcpProfile, registerMcpProfileCommands, type McpProfileDeps } from "../src/mcp/profiles.js";
import { createMcpSource } from "../src/mcp/source.js";
import { createDefaultRegistry } from "@apitern/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createScopedMcpServer } from "../src/mcp/server.js";
import { runCli } from "../src/main.js";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function service() {
  const home = mkdtempSync(join(tmpdir(), "apicc-automation-login-")); homes.push(home);
  const vault = new Map<string, string>();
  const logs: string[] = [];
  const user = { id: "7", username: "member", displayName: "小明", role: "USER" };
  const state = { revoked: false, moved: false, expiresAt: "2099-01-01T00:00:00Z" };
  const session = { token: "SESSION_PRIVATE", user, expiresAt: state.expiresAt };
  const deps: McpProfileDeps = {
    mcpHomeDir: home, mcpEnv: {},
    mcpSecretInput: async () => "SECRET_PRIVATE",
    mcpKeyringEntry: (_service, id) => ({
      async getPassword() { return vault.get(id); },
      async setPassword(value) { vault.set(id, value); },
      async deleteCredential() { return vault.delete(id); },
    }),
    mcpFetch: async (url, init) => {
      if (String(url).endsWith("/auth/login")) return Response.json({ ...session, expiresAt: state.expiresAt });
      if (state.revoked || new Headers(init?.headers).get("authorization") !== "Bearer SESSION_PRIVATE") {
        return Response.json({ code: "unauthorized" }, { status: 401 });
      }
      switch (new URL(String(url)).pathname) {
        case "/api/v1/me": return Response.json(user);
        case "/api/v1/workspaces": return Response.json([{ id: "1", name: "团队" }]);
        case "/api/v1/workspaces/1/groups": return Response.json([{ id: "2", name: "商城" }, { id: "3", name: "供应链" }]);
        case "/api/v1/workspaces/1/projects": return Response.json([
          { id: "4", groupId: state.moved ? "3" : "2", name: "订单" },
          { id: "5", groupId: "3", name: "订单" },
          { id: "6", groupId: "3", name: "仅目录可见" },
        ]);
        case "/api/v1/workspaces/1/projects/4/access":
        case "/api/v1/workspaces/1/projects/5/access": return Response.json({ member: true, accountEnabled: true, effectiveRole: "EDITOR" });
        case "/api/v1/workspaces/1/projects/6/access": return Response.json({ member: true, accountEnabled: true, effectiveRole: null });
        case "/api/v1/auth/logout": return new Response(null, { status: 204 });
        default: return Response.json({ code: "not_found" }, { status: 404 });
      }
    },
  };
  const run = async (...args: string[]) => {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
    registerMcpProfileCommands(program, deps, line => logs.push(line));
    await program.parseAsync(["mcp-profile", ...args], { from: "user" });
  };
  const login = (name = "team", ...extra: string[]) =>
    run("login", name, "--server", "https://service.example", "--username", "member", "--password-stdin", ...extra);
  return { home, deps, vault, state, logs, login, run, session, user };
}

it("B06-1 discovers both authorized names without a preselected project and rejects stale group bindings", async () => {
  const f = service();
  await f.login();
  const opened = await openMcpProfile("team", f.deps);
  const signal = new AbortController().signal;
  expect(opened.subjectId).toBe("7");
  expect(await opened.projects(signal)).toEqual([
    { workspaceId: "1", workspaceName: "团队", groupId: "2", groupName: "商城", projectId: "4", name: "订单" },
    { workspaceId: "1", workspaceName: "团队", groupId: "3", groupName: "供应链", projectId: "5", name: "订单" },
  ]);
  const source = await createMcpSource({ onlineProfile: "team", ...f.deps });
  try {
    expect((await source.projects(signal))[0]).toMatchObject({ name: "订单", groupId: "2", groupName: "商城" });
    f.state.moved = true;
    expect((await source.projects(signal))[0]).toMatchObject({ name: "订单", groupId: "3", groupName: "供应链" });
  } finally { await source.close(); }
  await opened.projects(signal);
  expect(() => opened.session.captureExecution({ serverId: "https://service.example/api/v1", ownerId: "7",
    scope: { workspaceId: "1", groupId: "2", projectId: "4" } })).toThrow(/scope|失效/);
  await f.run("status", "team");
  expect(f.logs.join("\n")).toMatch(/小明.*2.*2099/);
  expect(f.logs.join("\n") + readFileSync(join(f.home, ".apicc", "mcp", "profiles.json"), "utf8")).not.toContain("_PRIVATE");
});

it("B06-3/4 isolates a machine subject, project and generation without accepting member credentials", async () => {
  const f = service(); const fallback = f.deps.mcpFetch!;
  const token = "apicc_automation_" + "a".repeat(43);
  const env = { CI_AUTH: token };
  f.deps.mcpEnv = env;
  let subjectId = "automation:b6c8c6f8-d86f-4a4a-b377-bc9c692af153";
  f.deps.mcpFetch = async (url, init) => {
    if (String(url).endsWith("/automation/identity")) {
      if (new Headers(init?.headers).get("authorization") !== "Bearer "+token)
        return Response.json({ code: "forbidden" }, { status: 403 });
      return Response.json({ user: f.user, subjectId, expiresAt: f.state.expiresAt, mode: "cli", actions: ["read"], tools: ["list-assets"],
        project: { workspaceId: "1", workspaceName: "团队", groupId: "2", groupName: "商城", projectId: "4", name: "订单" } });
    }
    return fallback(url, init);
  };
  const login = () => f.run("login", "ci", "--server", "https://service.example", "--delegation-env", "CI_AUTH");
  await login();
  const source = await createMcpSource({ ...f.deps, onlineProfile: "ci" });
  try {
    expect(source.identity.memberIdentity).toBe(subjectId);
    expect((await source.projects(new AbortController().signal)).map(p => p.projectId)).toEqual(["4"]);
    expect(f.vault.size).toBe(0);
    expect(readFileSync(join(f.home, ".apicc", "mcp", "profiles.json"), "utf8") + f.logs.join("")).not.toContain(token);
    subjectId = "automation:76e98b55-9cb6-4779-8353-f98fb7f5a99e";
    await expect(source.projects(new AbortController().signal)).rejects.toThrow(/主体|身份|失效/);
    env.CI_AUTH = f.session.token;
    await expect(login()).rejects.toThrow(/委托/);
  } finally { await source.close(); }
});

it("B06-1 validates the live session on status and removes only the selected identity on logout", async () => {
  const f = service();
  await f.login(); await f.login("another");
  f.state.revoked = true;
  await expect(f.run("status", "team")).rejects.toThrow(/失效|撤销|过期/);
  await f.run("logout", "team");
  f.state.revoked = false;
  expect(f.vault.size).toBe(1);
  await expect(openMcpProfile("team", f.deps)).rejects.toThrow(/不存在/);
  await expect(openMcpProfile("another", f.deps)).resolves.toHaveProperty("subjectId", "7");
});

it("B06-1 refuses partial scopes and expired sessions without replacing a working identity", async () => {
  const f = service();
  await f.login();
  const opened = await openMcpProfile("team", f.deps);
  await expect(f.login("team", "--project", "4")).rejects.toThrow(/完整|同时/);
  f.state.expiresAt = "2000-01-01T00:00:00Z";
  await expect(f.login()).rejects.toThrow(/过期/);
  expect(f.vault.size).toBe(1);
  expect((await openMcpProfile("team", f.deps)).profile.generation).toBe(opened.profile.generation);
});

it("B06-2 supports OTP challenge without putting either secret on argv or in results", async () => {
  const f = service(); const fallback = f.deps.mcpFetch!;
  f.deps.mcpFetch = async (url, init) => {
    if (String(url).endsWith("/auth/login")) {
      const body = JSON.parse(String(init?.body));
      if (body.otp !== "380124" || body.password !== "SECRET_PRIVATE")
        return Response.json({ code: "otp_required", message: "DENIED_PRIVATE" }, { status: 403 });
    }
    return fallback(url, init);
  };
  await expect(f.login()).rejects.toThrow(/--otp-stdin/);
  f.deps.mcpSecretInput = async () => "SECRET_PRIVATE\r\n380124\r\n";
  await f.login("team", "--otp-stdin");
  await f.run("status", "team");
  expect(f.logs.join("")).not.toMatch(/380124|_PRIVATE/);
});

it("B06-2 signs in through a selected enterprise provider with a single loopback code and PKCE", async () => {
  const f = service(); const fallback = f.deps.mcpFetch!;
  let requestUrl: URL | undefined;
  const code = "S".repeat(43);
  f.deps.mcpOpenBrowser = async raw => {
    requestUrl = new URL(raw);
    const query = requestUrl.searchParams;
    const endpoint = "http://127.0.0.1:" + query.get("port") + "/callback?code=" + code + "&state=";
    expect((await fetch(endpoint + "different")).status).toBe(400);
    expect((await fetch(endpoint + query.get("state"))).status).toBe(200);
  };
  f.deps.mcpFetch = async (url, init) => {
    if (String(url).endsWith("/auth/oidc/exchange")) {
      const { verifier, code: received } = JSON.parse(String(init?.body));
      const { createHash } = await import("node:crypto");
      if (received === code && createHash("sha256").update(verifier).digest("base64url") === requestUrl?.searchParams.get("challenge")) {
        return Response.json(f.session);
      }
    }
    return fallback(url, init);
  };
  await f.run("login", "corporate", "--server", "https://service.example", "--oidc", "--provider", "company");
  expect(requestUrl?.pathname).toBe("/api/v1/auth/oidc/desktop");
  expect(requestUrl?.searchParams.get("provider")).toBe("company");
  expect((await openMcpProfile("corporate", f.deps)).profile.scopes).toHaveLength(2);
  expect(f.logs.join("")).not.toContain(code);
});

it.each(["deny", "abort", "timeout"])("B06-2 %s closes the callback and keeps the previous profile unchanged", async mode => {
  const f = service();
  await f.login();
  const controller = new AbortController();
  f.deps.mcpAuthSignal = controller.signal;
  let endpoint: string | undefined;
  f.deps.mcpOpenBrowser = async raw => {
    const query = new URL(raw).searchParams;
    endpoint = "http://127.0.0.1:" + query.get("port") + "/callback?error=denied&state=" + query.get("state");
    if (mode === "deny") await fetch(endpoint);
    else controller.abort(new DOMException(mode, mode === "abort" ? "AbortError" : "TimeoutError"));
  };
  await expect(f.run("login", "team", "--server", "https://service.example", "--oidc")).rejects.toThrow(/拒绝|取消|超时/);
  expect(endpoint).toBeDefined();
  await expect(fetch(endpoint!)).rejects.toThrow();
  expect(f.vault.size).toBe(1);
});


it("B06-1 checks an injected token before saving and releases the separate bootstrap session", async () => {
  const f = service();
  f.deps.mcpEnv = { EXTERNAL: "SYNTHETIC_EXTERNAL" };
  const fallback = f.deps.mcpFetch!;
  const logout: string[] = [];
  f.deps.mcpFetch = async (url, init) => {
    const token = new Headers(init?.headers).get("authorization");
    if (String(url).endsWith("/auth/logout")) logout.push(token ?? "");
    if (String(url).endsWith("/me") && token === "Bearer SYNTHETIC_EXTERNAL") return Response.json({...f.user,id:"9"});
    return fallback(url, init);
  };
  await expect(f.login("team","--token-env","EXTERNAL")).rejects.toThrow(/身份/);
  expect(logout).toEqual(["Bearer SESSION_PRIVATE"]);
  await expect(openMcpProfile("team", f.deps)).rejects.toThrow(/不存在/);
});

it("B06-1 distinguishes local logout from an unconfirmed server logout without echoing a transport exception", async () => {
  const f = service();
  await f.login();
  f.deps.mcpFetch = async () => { throw new Error("TRANSPORT_PRIVATE"); };
  await expect(f.run("logout","team")).rejects.toThrow(/本地.*服务端.*未确认/);
  await expect(openMcpProfile("team", f.deps)).rejects.toThrow(/不存在/);
  expect(f.vault.size).toBe(0);
});

it("B06-4/R01-2 keeps independent read permissions usable after a policy denial, invalidates on identity denial", async () => {
  const f = service(); await f.login();
  const fetch = f.deps.mcpFetch!;
  let revoked = false;
  f.deps.mcpFetch = async (url, opts) => String(url).endsWith("/external") || revoked
    ? Response.json({code: "forbidden"}, {status: 403}) : fetch(url, opts);
  const opened = await openMcpProfile("team", f.deps);
  const signal = new AbortController().signal;
  expect((await opened.fetch("https://service.example/api/v1/automation/publications/1/external")).status).toBe(403);
  expect((await opened.projects(signal)).length).toBe(2);
  revoked = true;
  await expect(opened.authenticate(signal)).rejects.toThrow();
  expect(opened.isInvalid()).toBe(true);
});

it.each(["discovery", "storage", "abort"])("B06-1/2 revokes the new session on %s failure and preserves the existing profile", async mode => {
  const f = service();
  await f.login();
  const current = (await openMcpProfile("team", f.deps)).profile;
  const controller = new AbortController();
  const previousEntry = f.deps.mcpKeyringEntry!;
  const previousFetch = f.deps.mcpFetch!;
  const logouts: string[] = [];
  f.deps.mcpAuthSignal = controller.signal;
  f.deps.mcpFetch = async (url, init) => {
    if (String(url).endsWith("/auth/login")) return Response.json({ ...f.session, token: "RENEWED_PRIVATE" });
    const headers = new Headers(init?.headers);
    if (String(url).endsWith("/auth/logout")) {
      expect(init?.signal?.aborted).toBe(false);
      logouts.push(headers.get("authorization") ?? "");
    }
    if (mode === "discovery" && headers.get("authorization") === "Bearer RENEWED_PRIVATE" &&
      String(url).endsWith("/workspaces")) return new Response(null, { status: 503 });
    if (headers.get("authorization") === "Bearer RENEWED_PRIVATE") headers.set("authorization", "Bearer SESSION_PRIVATE");
    return previousFetch(url, { ...init, headers });
  };
  f.deps.mcpKeyringEntry = (service, id) => {
    const entry = previousEntry(service, id);
    return { ...entry, async setPassword(value) {
      await entry.setPassword(value);
      if (mode === "storage") throw new Error("STORE_PRIVATE");
      if (mode === "abort") controller.abort();
    } };
  };
  await expect(f.login()).rejects.toThrow(/^(?!.*_PRIVATE)/);
  expect(logouts).toEqual(["Bearer RENEWED_PRIVATE"]);
  expect(f.vault.size).toBe(1);
  expect((await openMcpProfile("team", f.deps)).profile.generation).toBe(current.generation);
});

async function readProjects(deps: McpProfileDeps) {
  const lines: string[] = [];
  const previous = process.exitCode;
  try {
    await runCli(["--output", "json", "--online-profile", "team", "projects", "list"],
      createDefaultRegistry(), line => lines.push(line), { ...deps, loadPlugins: false });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/PRIVATE/);
    return JSON.parse(lines[0]!);
  } finally { process.exitCode = previous; }
}

it("B07 distinguishes an unsigned profile from a revoked login without replaying credentials", async () => {
  const f = service();
  expect((await readProjects(f.deps)).error.code).toBe("login-required");
  await f.login();
  f.state.revoked = true;
  expect((await readProjects(f.deps)).error.code).toBe("session-expired");
});

it.each([
  [401, "unauthorized", "session-expired"],
  [403, "project_forbidden", "forbidden"],
  [403, "script_mode_denied", "policy-denied"],
  [404, "project_not_found", "not-found"],
  [429, "automation_quota", "quota-exceeded"],
  [503, "unexpected", "service-unavailable"],
  [0, "network", "offline"]
] as const)("B07 member reads classify %i %s for CLI and MCP, ignoring upstream detail", async (status, code, expected) => {
  const f = service();
  await f.login();
  const original = f.deps.mcpFetch!;
  let fail = false;
  f.deps.mcpFetch = async (url, init) => {
    if (!fail) return original(url, init);
    if (!status) throw new TypeError("fetch failed", {cause: new Error("PRIVATE_ADDRESS")});
    return Response.json({code, message: "PRIVATE_ERROR"}, {status});
  };
  const source = await createMcpSource({onlineProfile:"team", ...f.deps});
  const server = createScopedMcpServer(source);
  const client = new Client({name:"session-test", version:"1"});
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    fail = true;
    const answer = await client.callTool({name:"list-assets", arguments:{}});
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer)).not.toMatch(/PRIVATE/);
    expect.soft(answer.structuredContent).toMatchObject({data:{code:expected}});
    expect((await readProjects(f.deps)).error.code).toBe(expected);
  } finally { await client.close(); await server.close(); await source.close(); }
});

it("B07 a response arriving after a profile replacement cannot update the active account", async () => {
  const f = service();
  await f.login();
  const original = f.deps.mcpFetch!;
  let release!: () => void, ready!: () => void;
  const requestStarted = new Promise<void>(resolve => { ready = resolve; });
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let hold = false;
  f.deps.mcpFetch = async (url, init) => {
    if (hold && String(url).endsWith("/me")) { hold = false; ready(); await delayed; }
    return original(url, init);
  };
  const old = await openMcpProfile("team",f.deps);
  hold = true;
  const active = old.projects(new AbortController().signal);
  await requestStarted;
  await f.login();
  const current = await openMcpProfile("team",f.deps);
  expect(current.profile.generation).not.toBe(old.profile.generation);
  release();
  await expect(active).rejects.toThrow(/changed/);
  expect(await current.projects(new AbortController().signal)).toHaveLength(2);
});

it("ZQ-01 retires the previous managed device and logs out without project discovery",async()=>{
  const f=service();
  const original=f.deps.mcpFetch!;
  const logouts:string[]=[];
  let generation=0,offline=false;
  f.deps.mcpFetch=async(url,init)=>{
    if(String(url).endsWith("/auth/login"))return Response.json({...f.session,
      deviceTag:(++generation).toString().padStart(12,"0"),token:"MANAGED_PRIVATE_"+generation});
    const headers=new Headers(init?.headers);
    if(String(url).endsWith("/auth/logout")) {
      logouts.push(headers.get("authorization")!);
      return new Response(null,{status:204});
    }
    if(offline)throw Error("discovery offline");
    headers.set("authorization","Bearer SESSION_PRIVATE");
    return original(url,{...init,headers});
  };
  await f.login();await f.login();
  expect(logouts).toEqual(["Bearer MANAGED_PRIVATE_1"]);
  expect(f.vault.size).toBe(1);
  expect(f.logs.join("\n")).toContain("000000000002");
  expect(f.logs.join("\n")).not.toContain("_PRIVATE");
  offline=true;
  await f.run("logout","team");
  expect(logouts).toEqual(["Bearer MANAGED_PRIVATE_1","Bearer MANAGED_PRIVATE_2"]);
  expect(f.vault.size).toBe(0);
});

it("ZQ-01 keeps the managed profile if the old logout cannot be verified and releases only the new login",async()=>{
  const f=service();await f.login();
  const before=(await openMcpProfile("team",f.deps)).profile.generation;
  const original=f.deps.mcpFetch!;
  const logouts:string[]=[];
  f.deps.mcpFetch=async(url,init)=>{
    if(String(url).endsWith("/auth/login"))return Response.json({...f.session,token:"NEW_PRIVATE"});
    const headers=new Headers(init?.headers);
    if(String(url).endsWith("/auth/logout")){
      logouts.push(headers.get("authorization")!);
      if(headers.get("authorization")==="Bearer SESSION_PRIVATE")throw Error("NETWORK_PRIVATE");
      return new Response(null,{status:204});
    }
    headers.set("authorization","Bearer SESSION_PRIVATE");
    return original(url,{...init,headers});
  };
  await expect(f.login()).rejects.toThrow(/未确认.*保留/);
  expect(logouts).toEqual(["Bearer SESSION_PRIVATE","Bearer NEW_PRIVATE"]);
  expect((await openMcpProfile("team",f.deps)).profile.generation).toBe(before);
  expect(f.vault.size).toBe(1);
});

it("ZQ-01 never revokes an externally injected token on replacement or local removal",async()=>{
  const f=service();
  f.deps.mcpEnv={EXTERNAL:"EXTERNAL_PRIVATE"};
  const original=f.deps.mcpFetch!;
  const logouts:string[]=[];
  f.deps.mcpFetch=async(url,init)=>{
    const headers=new Headers(init?.headers);
    if(String(url).endsWith("/auth/logout"))logouts.push(headers.get("authorization")!);
    if(headers.get("authorization")==="Bearer EXTERNAL_PRIVATE")headers.set("authorization","Bearer SESSION_PRIVATE");
    return original(url,{...init,headers});
  };
  await f.login("team","--token-env","EXTERNAL");
  await f.login("team","--token-env","EXTERNAL");
  await f.run("logout","team");
  expect(logouts).toEqual(["Bearer SESSION_PRIVATE","Bearer SESSION_PRIVATE"]);
  expect(f.vault.size).toBe(0);
});

it("ZQ-01 attempts actual server logout even if the local clock says both sessions expired",async()=>{
  const f=service();
  await f.login();
  const original=f.deps.mcpFetch!;
  const logouts:string[]=[];
  f.deps.mcpFetch=async(url,init)=>{
    if(String(url).endsWith("/auth/login"))return Response.json({...f.session,token:"NEW_PRIVATE"});
    if(String(url).endsWith("/auth/logout")){
      logouts.push(new Headers(init?.headers).get("authorization")!);
      return new Response(null,{status:204});
    }
    throw Error("unexpected discovery");
  };
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2100-01-01T00:00:00Z"));
  try{
    await expect(f.login()).rejects.toThrow(/已过期/);
    expect(logouts).toEqual(["Bearer NEW_PRIVATE"]);
    expect(f.vault.size).toBe(1);
    await f.run("logout","team");
    expect(logouts).toEqual(["Bearer NEW_PRIVATE","Bearer SESSION_PRIVATE"]);
    expect(f.vault.size).toBe(0);
  }finally{clock.mockRestore();f.deps.mcpFetch=original;}
});

it.each(["moved","no-role","missing"])("ZQ-01 verifies fixed project membership before replacement and status (%s)",async mode=>{
  const f=service();
  const fixed=["--workspace","1","--group","2","--project","4"];
  await f.login("team",...fixed);
  await f.run("status","team");
  expect(f.logs.at(-1)).toContain("1 个项目");
  const path=join(f.home,".apicc","mcp","profiles.json");
  const before=readFileSync(path,"utf8");
  const original=f.deps.mcpFetch!;
  const logouts:string[]=[];
  f.state.moved=mode==="moved";
  f.deps.mcpFetch=async(url,init)=>{
    if(String(url).endsWith("/auth/login"))return Response.json({...f.session,token:"NEW_PRIVATE"});
    const headers=new Headers(init?.headers);
    if(String(url).endsWith("/auth/logout")){
      logouts.push(headers.get("authorization")!);
      return new Response(null,{status:204});
    }
    if(String(url).endsWith("/projects") && mode==="missing")return Response.json([]);
    if(String(url).endsWith("/projects/4/access") && mode==="no-role")
      return Response.json({member:true,accountEnabled:true,effectiveRole:null});
    headers.set("authorization","Bearer SESSION_PRIVATE");
    return original(url,{...init,headers});
  };
  const count=f.logs.length;
  await expect(f.login("team",...fixed)).rejects.toThrow(/项目/);
  await expect(f.run("status","team")).rejects.toThrow(/项目/);
  expect(f.logs).toHaveLength(count);
  expect(readFileSync(path,"utf8")).toBe(before);
  expect(f.vault.size).toBe(1);
  expect(logouts).toEqual(["Bearer NEW_PRIVATE"]);
  await f.run("logout","team");
  expect(logouts).toEqual(["Bearer NEW_PRIVATE","Bearer SESSION_PRIVATE"]);
});
