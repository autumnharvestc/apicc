import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDefaultRegistry, createOAuthProfileHost, fileStorage, type Workspace, type SecretStore } from "@apitern/core";
import { afterEach, expect, it, vi } from "vitest";
import { runCli } from "../src/main.js";
import { oid } from "./mcp-online.fixture.js";

const originalCwd = process.cwd();
const disposals: Array<() => void> = [];
afterEach(() => {
  process.chdir(originalCwd);
  for (const dispose of disposals.splice(0).reverse()) dispose();
});

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), "apicc-authorization-"));
  disposals.push(() => rmSync(root, { recursive: true, force: true }));
  const secretRoot = join(root, "private");
  const workspaceRoot = join(root, "workspace");
  mkdirSync(workspaceRoot);
  const workspace: Workspace = {
    formatVersion: 1, id: oid(1), name: "sample", variables: {}, groups: [{
      id: oid(2), name: "same", projects: [3, 4].map(id => ({
        id: oid(id), name: "orders", variables: {}, globals: { query: [], headers: [], cookies: [], body: [] },
        models: [], components: [], workflows: [], stressPolicy: {},
        environments: [5, 6].map(n => ({ id: oid(n), name: "test-" + n, variables: {}, baseUrls: {} })),
        collections: [{ id: oid(id + 10), name: "sample", variables: {}, preOperations: [], postOperations: [], folders: [],
          apis: [{ contract: { formatVersion: 1, id: oid(id + 20),
            metadata: { name: "orders", tags: [], version: "1", status: "published", description: "" },
            request: { protocol: "http", method: "GET", baseUrl: "https://example.invalid", path: "/",
              pathParams: [], query: [], headers: [], cookies: [], body: { kind: "none" },
              auth: { kind: "bearer", token: { id: "key", policy: "test-auto" } } }, responses: [] },
            cases: [], documentation: "" }] }],
      })),
    }],
  };
  await fileStorage.save(workspaceRoot, workspace, { expectedRevision: (await fileStorage.load(workspaceRoot)).revision, deletions: [] });
  process.chdir(workspaceRoot);
  const data = new Map<string, string>();
  const secretStore: SecretStore = {
    async put(scope, ref, value) { data.set(scope.projectId + ref.id, value); },
    async resolve(scope, ref) { return data.get(scope.projectId + ref.id) ?? ""; },
    async version(scope, ref) { return data.has(scope.projectId + ref.id) ? "v1" : ""; },
    async remove(scope, ref) { data.delete(scope.projectId + ref.id); },
    async status(scope, ref) { return data.has(scope.projectId + ref.id) ? "available" : "missing"; },
  };
  let challenge = "", secret = "", deny = false;
  const logs: string[] = [];
  const run = (...args: string[]) => runCli(args, createDefaultRegistry(), line => logs.push(line), {
    loadPlugins: false, secretStore, networkPrivateRoot: secretRoot, oauthPrivateRoot: secretRoot, credentialPrivateRoot: secretRoot,
    secretInput: async () => secret,
    mcpOpenBrowser: async url => {
      const query = new URL(url).searchParams;
      challenge = query.get("code_challenge") ?? "";
      const redirect = new URL(query.get("redirect_uri")!);
      redirect.searchParams.set("state", query.get("state")!);
      redirect.searchParams.set(deny ? "error" : "code", deny ? "denied" : "CODE_PRIVATE");
      await fetch(redirect);
    },
  });
  let calls = 0;
  const server = createServer(async (request, response) => {
    calls++;
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = new URLSearchParams(raw);
    const valid = body.get("grant_type") === "refresh_token" ? body.get("refresh_token") === "REFRESH_PRIVATE" :
      body.get("code") === "CODE_PRIVATE" && createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url") === challenge;
    response.writeHead(valid ? 200 : 400, { "content-type": "application/json" });
    response.end(JSON.stringify(valid ? { access_token: "ACCESS_PRIVATE", token_type: "Bearer", refresh_token: "REFRESH_PRIVATE", expires_in: 3600 } : {}));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  disposals.push(() => { server.close(); server.closeAllConnections(); });
  const url = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  async function profile(project: number, env: number) {
    const environmentId = oid(env);
    const host = await createOAuthProfileHost({ workspaceRoot, privateRoot: secretRoot, secretStore, environmentId,
      project: { workspaceId: oid(1), groupId: oid(2), projectId: oid(project) } });
    expect(await host.saveProfile({
      profileId: "orders", environmentId, flow: "authorization_code", clientAuthentication: "none",
      clientId: "cli", tokenEndpoint: url + "/token", authorizationEndpoint: url + "/authorize",
      bearerRef: { id: "bearer-" + env, policy: "test-auto" }, refreshTokenRef: { id: "refresh-" + env, policy: "test-auto" },
    })).toMatchObject({ status: "success" });
    return host;
  }
  return { run, profile, data, logs, calls: () => calls, setSecret(value: string) { secret = value; }, deny() { deny = true; } };
}

const path = (id: number) => "groups/" + oid(2) + "/projects/" + oid(id);
it("B06-5 rotates one project credential and leaves another same-named project unchanged", async () => {
  const f = await fixture();
  for (const id of [3, 4]) {
    f.setSecret(id + "_PRIVATE");
    expect(await f.run("credentials", "save", path(id), "key")).toBe(0);
  }
  f.setSecret("ROTATED_PRIVATE");
  expect(await f.run("credentials", "rotate", path(3), "key")).toBe(0);
  expect(f.data.get(oid(3) + "key")).toBe("ROTATED_PRIVATE");
  expect(await f.run("credentials", "status", path(3), "key")).toBe(0);
  expect(await f.run("credentials", "remove", path(3), "key")).toBe(0);
  expect(f.data.has(oid(3) + "key")).toBe(false);
  expect(f.data.get(oid(4) + "key")).toBe("4_PRIVATE");
  expect(f.logs.join("")).not.toContain("_PRIVATE");
});

it("B06-6/7 completes and refreshes one PKCE grant, leaving same-named profiles isolated on unlink", async () => {
  const f = await fixture();
  const selected = await f.profile(3, 5), sibling = await f.profile(3, 6), other = await f.profile(4, 5);
  const args = [path(3), "orders", "--env", oid(5)];
  expect(await f.run("oauth", "authorize", ...args)).toBe(0);
  expect((await selected.listProfiles())[0]?.status).toBe("connected");
  expect(await f.run("oauth", "list", path(3), "--env", oid(5))).toBe(0);
  expect(await f.run("oauth", "status", ...args)).toBe(0);
  expect(f.logs.join("")).toContain("connected");
  expect(await f.run("oauth", "refresh", ...args)).toBe(0);
  expect(f.calls()).toBe(2);
  expect(await f.run("oauth", "unlink", ...args)).toBe(0);
  expect(await selected.listProfiles()).toEqual([]);
  expect((await sibling.listProfiles())[0]?.status).toBe("unconfigured");
  expect((await other.listProfiles())[0]?.status).toBe("unconfigured");
  expect(f.logs.join("")).not.toContain("_PRIVATE");
});

it("B06-6 refuses a denied browser grant without a token request or credential write", async () => {
  const f = await fixture();
  await f.profile(3, 5); f.deny();
  await expect(f.run("oauth", "authorize", path(3), "orders", "--env", oid(5))).rejects.toThrow(/拒绝/);
  expect(f.calls()).toBe(0);
  expect(f.data.size).toBe(0);
});

it("B06-7 reports an expired OAuth credential in list and status until it is refreshed",async()=>{
  const f=await fixture();
  await f.profile(3,5);
  const args=[path(3),"orders","--env",oid(5)];
  expect(await f.run("oauth","authorize",...args)).toBe(0);
  const now=Date.now();
  const clock=vi.spyOn(Date,"now").mockReturnValue(now+3601_000);
  try{
    for(const command of [["status",...args],["list",path(3),"--env",oid(5)]]){
      expect(await f.run("oauth",...command)).toBe(0);
      expect(JSON.parse(f.logs.at(-1)!)).toMatchObject({profileId:"orders",status:"expired"});
    }
    expect(await f.run("oauth","refresh",...args)).toBe(0);
    expect(await f.run("oauth","status",...args)).toBe(0);
    expect(JSON.parse(f.logs.at(-1)!)).toMatchObject({status:"connected"});
  }finally{clock.mockRestore();}
});
