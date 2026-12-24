import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, expect, it } from "vitest";
import { openMcpProfile, registerMcpProfileCommands, type McpProfileDeps } from "../src/mcp/profiles.js";
import { createMcpSource } from "../src/mcp/source.js";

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
