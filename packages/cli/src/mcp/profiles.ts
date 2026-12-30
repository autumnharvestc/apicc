import { createHash, randomUUID } from "node:crypto";
import { ProfileAccessError } from "../automation/accessFailure.js";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { createMemberExecutionRequest, ExecutionHttpError, type MemberSession, type MemberExecutionContext } from "@apitern/execution/client";
import { EntityIdSchema, ServerProjectScopeSchema } from "@apitern/execution/contract";
import type { Command } from "commander";
import { browserGrant, type BrowserGrantOptions } from "./browserGrant.js";

export interface McpOsEntry { getPassword(): Promise<string | null | undefined>; setPassword(value: string): Promise<void>; deleteCredential(): Promise<boolean> }
export interface McpProfileDeps extends BrowserGrantOptions {
  mcpHomeDir?: string;
  mcpEnv?: Record<string, string | undefined>;
  mcpFetch?: typeof fetch;
  mcpKeyringEntry?: (service: string, account: string) => McpOsEntry;
  mcpSecretInput?: (signal?: AbortSignal) => Promise<string>;
  /** Trusted remote broker only. The grant is never stored in the operator's profile directory. */
  mcpRemoteSession?: { profile: McpProfile; token: () => string };
}
const profileSchema = z.object({
  id: z.string().min(1).max(128).regex(/^[^\x00-\x1f\x7f]+$/), server: z.string(), memberId: EntityIdSchema,
  scopes: z.array(ServerProjectScopeSchema).max(10000), discover: z.literal(true).optional(),
  generation: z.string().uuid(), credentialRef: z.string(), tokenEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
  expiresAt: z.string().optional(),
  deviceTag: z.string().regex(/^[0-9a-f]{12}$/).optional(),
  subjectId: z.string().regex(/^automation:[0-9a-f-]{36}$/).optional(),
}).strict();
export type McpProfile = z.infer<typeof profileSchema>;
const documentSchema = z.object({ formatVersion: z.literal(1), profiles: z.array(profileSchema).max(100) }).strict();
const userSchema = z.object({ id: EntityIdSchema, username: z.string(), displayName: z.string(), role: z.string() });
const namedScope = ServerProjectScopeSchema.extend({ name: z.string(), workspaceName: z.string(), groupName: z.string() });
export const automationIdentitySchema = z.object({
  subjectId: z.string().regex(/^automation:[0-9a-f-]{36}$/),
  mode: z.enum(["cli", "remote-member", "remote-machine"]),
  user: userSchema, expiresAt: z.string(), actions: z.array(z.string()), tools: z.array(z.string()),
  project: namedScope, copySource: namedScope.optional(),
});
export type AutomationIdentity = z.infer<typeof automationIdentitySchema>;
function grantedProjects(identity: AutomationIdentity) {
  const {project, copySource} = identity;
  if (copySource && (identity.mode==="cli" || copySource.workspaceId!==project.workspaceId ||
      copySource.projectId===project.projectId)) throw new Error("附加来源项目与当前委托不匹配");
  return copySource ? [project, copySource] : [project];
}
const profilePath = (deps: McpProfileDeps) => join(deps.mcpHomeDir ?? homedir(), ".apicc", "mcp", "profiles.json");
function readDocument(deps: McpProfileDeps) {
  const path = profilePath(deps);
  return existsSync(path) ? documentSchema.parse(JSON.parse(readFileSync(path, "utf8"))) : { formatVersion: 1 as const, profiles: [] as McpProfile[] };
}
function writeDocument(deps: McpProfileDeps, document: z.infer<typeof documentSchema>) {
  const path = profilePath(deps); mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(documentSchema.parse(document)), { flag: "wx", mode: 0o600 }); renameSync(temporary, path);
}
// Perform the final generation check and rename together. Network and keyring work
// happen before taking this local lock, so a concurrent login cannot be overwritten.
function replaceProfile(deps:McpProfileDeps, id:string, previous:McpProfile|undefined, next?:McpProfile) {
  const path=profilePath(deps), lock=path+".lock";
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  try { writeFileSync(lock,String(process.pid),{flag:"wx",mode:0o600}); }
  catch { throw new Error("本机配置正被更新或无法写入，请核对其他登录进程后再试"); }
  try {
    const document=readDocument(deps);
    if(JSON.stringify(document.profiles.find(row=>row.id===id))!==JSON.stringify(previous))
      throw new Error("登录已变更，未覆盖新的身份");
    document.profiles=document.profiles.filter(row=>row.id!==id);
    if(next)document.profiles.push(next);
    writeDocument(deps,document);
  }finally{
    // A cleanup failure must not undo credentials for a profile already committed to disk.
    try{unlinkSync(lock);}catch{ /* A retained lock blocks further writers. */ }
  }
}
async function entryFor(deps: McpProfileDeps, account: string) {
  const service = `apicc.mcp.member.v1:${createHash("sha256").update(profilePath(deps)).digest("hex")}`;
  if (deps.mcpKeyringEntry) return deps.mcpKeyringEntry(service, account);
  try { const { AsyncEntry } = await import("@napi-rs/keyring"); return new AsyncEntry(service, account, { linux: { store: "secret-service" } }); }
  catch { throw new Error("MCP 成员安全存储不可用；可显式注入进程 token 环境变量"); }
}
function canonicalServer(server: string): string {
  const url = new URL(server);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("MCP 成员服务必须使用无内嵌凭据的 HTTPS 地址");
  return url.href.replace(/\/$/, "").replace(/\/api\/v1$/, "");
}
type Project = McpProfile["scopes"][number] & { name: string; groupName?: string; workspaceName?: string };
const named = z.object({ id: EntityIdSchema, name: z.string() });
const projectList = z.array(named.extend({ groupId: EntityIdSchema }));
type MemberRequest = ReturnType<typeof createMemberExecutionRequest>;
async function canReadProject(request: MemberRequest, base: string, projectId: string) {
  const access = await request("GET", base + "/projects/" + projectId + "/access", undefined,
    z.object({ member: z.boolean(), accountEnabled: z.boolean(), effectiveRole: z.string().nullish() }));
  return access.accountEnabled && access.member && ["OWNER", "ADMIN", "EDITOR", "VIEWER"].includes(access.effectiveRole ?? "");
}
async function fixedProjects(request: MemberRequest, scopes: McpProfile["scopes"]): Promise<Project[]> {
  const catalogs = new Map<string, z.infer<typeof projectList>>();
  const result: Project[] = [];
  const ids = new Set<string>();
  for (const scope of profileSchema.shape.scopes.parse(scopes)) {
    const base = "workspaces/" + scope.workspaceId;
    const catalog = catalogs.get(base) ?? await request("GET", base + "/projects", undefined, projectList);
    catalogs.set(base, catalog);
    const matches = catalog.filter(project => project.id === scope.projectId);
    const project = matches[0];
    if (!project || matches.length !== 1 || ids.has(project.id) || project.groupId !== scope.groupId ||
        !await canReadProject(request, base, scope.projectId)) {
      throw new ProfileAccessError("session-changed", "固定项目归属或访问权限无法确认，请核对项目与分组后重新登录");
    }
    ids.add(project.id);
    result.push({ ...scope, name: project.name });
  }
  return result;
}
async function discoverProjects(request: MemberRequest): Promise<Project[]> {
  const result: Project[] = [];
  const ids = new Set<string>();
  for (const ws of await request("GET", "workspaces", undefined, z.array(named))) {
    const base = `workspaces/${ws.id}`;
    const groups = await request("GET", base + "/groups", undefined, z.array(named));
    const names = new Map(groups.map(group => [group.id, group.name]));
    for (const project of await request("GET", base + "/projects", undefined, projectList)) {
      // A non-confidential workspace can list projects for which this account has no read role.
      if (!await canReadProject(request, base, project.id)) continue;
      if (!names.has(project.groupId) || ids.has(project.id)) throw new Error("项目归属已变化，请重新查询");
      ids.add(project.id);
      result.push({ workspaceId: ws.id, workspaceName: ws.name, groupId: project.groupId, groupName: names.get(project.groupId),
        projectId: project.id, name: project.name });
    }
  }
  return result;
}
const scopesOf = (projects: Project[]) => projects.map(({ workspaceId, groupId, projectId }) =>
  Object.freeze({ workspaceId, groupId, projectId }));

export function automationProfile(id: string, server: string, identity: AutomationIdentity, tokenEnv?: string): McpProfile {
  if (!(Date.parse(identity.expiresAt) > Date.now())) throw new Error("委托已过期，请联系项目管理员");
  return profileSchema.parse({
    id, server: canonicalServer(server), memberId: identity.user.id, subjectId: identity.subjectId, scopes: scopesOf(grantedProjects(identity)),
    generation: randomUUID(), credentialRef: identity.subjectId, expiresAt: identity.expiresAt, tokenEnv,
  });
}

async function loginAutomation(id: string, server: string, env: string, deps: McpProfileDeps) {
  const token = (deps.mcpEnv ?? process.env)[env];
  if (!token || !/^apicc_automation_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("请通过指定环境变量注入独立的委托凭据");
  const request = createMemberExecutionRequest({ serverId: server + "/api/v1", token: () => token, assertCurrent() {} }, deps.mcpFetch, deps.mcpAuthSignal);
  const identity = await request("GET", "automation/identity", undefined, automationIdentitySchema);
  if (identity.mode !== "cli") throw new Error("请使用 CLI 专用的委托凭据");
  const profile = automationProfile(id, server, identity, env);
  const document = readDocument(deps);
  const previous=document.profiles.find(item=>item.id===id);
  if (previous && !previous.subjectId) throw new Error("不能覆盖个人配置，请选择另一个委托配置名");
  replaceProfile(deps,id,previous,profile);
  return profile;
}

interface LoginTarget { id: string; server: string; scopes?: McpProfile["scopes"]; tokenEnv?: string }
export interface McpLoginInput extends LoginTarget { username: string; password: string; otp?: string }
type LoginRequest = Pick<McpLoginInput, "username" | "password" | "otp"> | { code: string; verifier: string };
async function bootstrapLogin(server: string, body: LoginRequest, deps: McpProfileDeps, parentSignal: AbortSignal) {
  const controller = new AbortController(); const signal = AbortSignal.any([parentSignal, controller.signal]);
  const deadline = setTimeout(() => controller.abort(new Error("MCP login timeout")), 30000);
  try {
    signal.throwIfAborted();
    const endpoint = "code" in body ? "oidc/exchange" : "login";
    const response = await (deps.mcpFetch ?? fetch)(`${server}/api/v1/auth/${endpoint}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal, redirect: "error", cache: "no-store" });
    signal.throwIfAborted();
    const reader = response.body?.getReader();
    if (!reader) throw new Error("MCP 登录响应为空");
    const chunks: Uint8Array[] = []; let bytes = 0;
    const abort = () => { void reader.cancel().catch(() => {}); }; signal.addEventListener("abort", abort, { once: true });
    try {
      while (true) {
        signal.throwIfAborted(); const part = await reader.read(); signal.throwIfAborted(); if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 64 * 1024) { await reader.cancel(); throw new Error("MCP login-response-too-large：登录响应超过预算"); }
        chunks.push(part.value);
      }
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* Never forward parsing details. */ }
      if (!response.ok) {
        if (data?.code === "otp_required") throw new Error("组织要求动态验证码，请使用 --otp-stdin 在密码下一行输入六位验证码");
        if (data?.code === "oidc_required") throw new Error("组织要求企业登录，请使用 --oidc");
        throw new Error(`MCP 成员登录失败：HTTP ${response.status}`);
      }
      const result = z.object({ token: z.string().min(1), user: userSchema, expiresAt: z.string(), deviceTag: profileSchema.shape.deviceTag }).safeParse(data);
      if (!result.success) throw new Error("MCP login-response-invalid：登录响应格式无效；请检查成员服务后重新登录");
      return result.data;
    } finally { signal.removeEventListener("abort", abort); reader.releaseLock(); }
  } finally { clearTimeout(deadline); }
}
async function managedToken(deps:McpProfileDeps,profile:McpProfile) {
  let envelope;
  try { envelope=JSON.parse((await (await entryFor(deps,profile.credentialRef)).getPassword())??"null"); }
  catch { throw new ProfileAccessError("login-required","MCP 成员安全存储不可用，请检查系统凭据存储"); }
  if (!envelope || envelope.server!==profile.server || envelope.memberId!==profile.memberId ||
      envelope.generation!==profile.generation || typeof envelope.token!=="string" || !envelope.token)
    throw new ProfileAccessError("login-required","MCP 成员安全存储 audience/受众不匹配；请重新登录");
  return envelope.token as string;
}
function deviceHint(profile:McpProfile){
  return profile.deviceTag?"，设备编号 "+profile.deviceTag:"";
}
async function retireManaged(profile:McpProfile,deps:McpProfileDeps,replacement?:{server:string;token:string}) {
  if(profile.tokenEnv || profile.subjectId)return;
  const token=await managedToken(deps,profile);
  if(replacement?.server===profile.server && replacement.token===token)return;
  const binding={serverId:canonicalServer(profile.server)+"/api/v1",token:()=>token,assertCurrent(){
    if(readDocument(deps).profiles.find(row=>row.id===profile.id)?.generation!==profile.generation)
      throw new Error("登录已变更");
  }};
  try {
    await createMemberExecutionRequest(binding,deps.mcpFetch,AbortSignal.timeout(10000))("POST","auth/logout",undefined,z.undefined());
  }catch(error){
    if(error instanceof ExecutionHttpError && error.status===401 && ["unauthorized","token_expired"].includes(error.code??""))return;
    throw new Error("服务端注销未确认");
  }
}
export async function loginMcpProfile(input: McpLoginInput, deps: McpProfileDeps = {}, signal = new AbortController().signal): Promise<McpProfile> {
  const server = canonicalServer(input.server);
  const { username, password, otp } = input;
  return saveLogin({ ...input, server }, { username, password, otp }, deps, signal);
}
async function saveLogin(input: LoginTarget, body: LoginRequest, deps: McpProfileDeps, signal: AbortSignal) {
  const { server } = input;
  const login = await bootstrapLogin(server, body, deps, signal);
  const injected = input.tokenEnv ? (deps.mcpEnv ?? process.env)[input.tokenEnv] : undefined;
  const bootstrap = { serverId: server + "/api/v1", token: () => login.token, assertCurrent() {} };
  let entry: McpOsEntry | undefined;
  let previous: McpProfile | undefined;
  let profile: McpProfile;
  let uncommitted = true;
  const release = async () => {
    uncommitted = false;
    try {
      await createMemberExecutionRequest(bootstrap, deps.mcpFetch, AbortSignal.timeout(10000))("POST", "auth/logout", undefined, z.undefined());
    } catch (error) {
      if (!(error instanceof ExecutionHttpError && error.status === 401)) {
        throw new Error("临时登录会话的服务端注销未确认，请在账号安全中核对");
      }
    }
  };
  try {
    if (!(Date.parse(login.expiresAt) > Date.now())) throw new Error("成员授权已过期，请重新登录");
    const user = await createMemberExecutionRequest(bootstrap,deps.mcpFetch,signal)("GET","me",undefined,userSchema);
    if (user.id !== login.user.id) throw new Error("MCP login member identity/身份不匹配");
    const request = createMemberExecutionRequest({ ...bootstrap, token: () => injected ?? login.token }, deps.mcpFetch, signal);
    if (injected !== undefined && injected !== login.token && (await request("GET","me",undefined,userSchema)).id !== user.id)
      throw new Error("注入的成员身份不匹配，请检查环境变量");
    const scopes = scopesOf(input.scopes ? await fixedProjects(request, input.scopes) : await discoverProjects(request));
    if (input.tokenEnv && injected !== login.token) await release();
    profile = profileSchema.parse({ id: input.id, server, memberId: login.user.id, scopes,
      ...(!input.tokenEnv || injected === login.token ? { expiresAt: login.expiresAt, ...(login.deviceTag && {deviceTag:login.deviceTag}) } : {}),
      ...(input.scopes ? {} : { discover: true }), generation: randomUUID(), credentialRef: `member:${randomUUID()}`,
      ...(input.tokenEnv ? { tokenEnv: input.tokenEnv } : {}) });
    signal.throwIfAborted();
    if (!profile.tokenEnv) {
      try {
        entry = await entryFor(deps, profile.credentialRef);
        await entry.setPassword(JSON.stringify({ server, memberId: profile.memberId, generation: profile.generation, token: login.token }));
      } catch { throw new Error("成员安全存储写入失败，请检查系统凭据存储或显式注入成员令牌"); }
    }
    signal.throwIfAborted();
    const document = readDocument(deps);
    previous = document.profiles.find(p => p.id === profile.id);
    if (previous?.subjectId) throw new Error("不能覆盖委托配置，请选择另一个个人配置名");
    if(previous){
      try { await retireManaged(previous,deps,{server,token:injected??login.token}); }
      catch { throw new Error("原设备注销未确认，已保留原配置。请在原账号安全页核对"+deviceHint(previous)); }
    }
    replaceProfile(deps,profile.id,previous,profile);
    uncommitted = false;
  } catch (error) {
    await entry?.deleteCredential().catch(() => false);
    if (uncommitted && injected !== login.token) await release();
    throw error;
  }
  if (previous && !previous.tokenEnv) {
    try{await (await entryFor(deps,previous.credentialRef)).deleteCredential();}
    catch{throw new Error("新配置已保存，旧设备已处理，但本机原凭据清理未确认。请核对系统凭据存储");}
  }
  return profile;
}
export async function openMcpProfile(id: string, deps: McpProfileDeps = {}, signal = new AbortController().signal) {
  const remote = deps.mcpRemoteSession;
  const profile = remote ? profileSchema.parse(remote.profile) : readDocument(deps).profiles.find(p => p.id === id);
  if (!profile) throw new ProfileAccessError("login-required", "MCP 成员 profile 不存在；请先登录");
  if (profile.id !== id || (remote && !profile.subjectId)) throw new Error("远程主体不匹配");
  let scopes = profile.scopes.map(scope => Object.freeze(scope));
  Object.freeze(scopes);
  const current = Object.freeze({ ...profile, get scopes() { return scopes; } });
  let token: unknown;
  if (remote) token = remote.token();
  else if (profile.tokenEnv) token = (deps.mcpEnv ?? process.env)[profile.tokenEnv];
  else token = await managedToken(deps,profile);
  if (typeof token !== "string" || !token) throw new ProfileAccessError("login-required", "MCP 成员 token 不可用；请重新登录");
  canonicalServer(profile.server);
  const signature = JSON.stringify(profile);
  let invalid = false;
  const binding = { serverId: `${profile.server}/api/v1`, userId: profile.memberId, token: () => token, assertCurrent() {
    if (profile.expiresAt && !(Date.parse(profile.expiresAt) > Date.now())) {
      invalid = true;
      throw new ProfileAccessError("session-expired", "成员授权已过期，请重新登录");
    }
    if (invalid || (remote ? remote.token() !== token : profile.tokenEnv && (deps.mcpEnv ?? process.env)[profile.tokenEnv] !== token ||
      JSON.stringify(readDocument(deps).profiles.find(p => p.id === id)) !== signature)) {
      invalid = true;
      throw new ProfileAccessError("session-changed", "MCP profile changed/已失效；请重新登录");
    }
  } };
  const session: MemberSession = { captureExecution(context: MemberExecutionContext) {
    binding.assertCurrent();
    if (context.serverId !== binding.serverId || context.ownerId !== profile.memberId || !scopes.some(scope => scope.workspaceId === context.scope.workspaceId && scope.groupId === context.scope.groupId && scope.projectId === context.scope.projectId)) throw new Error("MCP profile scope/身份不匹配");
    return binding;
  } };
  const authenticatedFetch: typeof fetch = async (input, init) => {
    const response = await (deps.mcpFetch ?? fetch)(input, init);
    // A project policy can forbid one operation while the member still has read access.
    const endpoint = input instanceof Request ? input.url : String(input);
    // Submission denial terminates the issuing source. A report-specific denial
    // must not revoke unrelated project reads by the same member.
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const submission = method.toUpperCase() === "POST" && endpoint.startsWith(binding.serverId + "/") &&
      /^\/workspaces\/\d+\/projects\/\d+\/(?:jobs|stress-batches)$/.test(endpoint.slice(binding.serverId.length));
    if (response.status === 401 || response.status === 403 &&
      (submission || endpoint === binding.serverId + "/me" || endpoint === binding.serverId + "/automation/identity")) invalid = true;
    return response;
  };
  let delegated: AutomationIdentity | undefined;
  const authenticate = async (requestSignal: AbortSignal) => {
    const request = createMemberExecutionRequest(binding, authenticatedFetch, requestSignal);
    if (profile.subjectId) {
      const identity = await request("GET", "automation/identity", undefined, automationIdentitySchema);
      const granted = grantedProjects(identity);
      if (identity.user.id !== profile.memberId || identity.subjectId !== profile.subjectId || (identity.mode === "cli") === Boolean(remote) ||
        !(Date.parse(identity.expiresAt) > Date.now()) || scopes.length !== granted.length || !scopes.every((s,i) =>
          s.workspaceId === granted[i]?.workspaceId && s.groupId === granted[i]?.groupId && s.projectId === granted[i]?.projectId)) {
        invalid = true;
        throw new ProfileAccessError("session-changed", "委托主体、有效期或授权项目已变化，请重新登录");
      }
      delegated = identity;
      return identity.user;
    }
    const user = await request("GET", "me", undefined, userSchema);
    if (user.id !== profile.memberId) { invalid = true; throw new ProfileAccessError("session-changed", "MCP member identity/身份已改变；请重新登录"); }
    return user;
  };
  const refresh = async (requestSignal: AbortSignal): Promise<Project[]> => {
    if (delegated) return grantedProjects(delegated).map(project => ({ ...project }));
    const request = createMemberExecutionRequest(binding, authenticatedFetch, requestSignal);
    if (!profile.discover) {
      try { return await fixedProjects(request, scopes); }
      catch (error) {
        if (error instanceof ProfileAccessError || (error instanceof ExecutionHttpError && [403, 404].includes(error.status))) invalid = true;
        throw error;
      }
    }
    const list = await discoverProjects(request);
    scopes = scopesOf(list);
    Object.freeze(scopes);
    return list;
  };
  const projects = async (requestSignal: AbortSignal) => {
    await authenticate(requestSignal);
    return refresh(requestSignal);
  };
  const user = await authenticate(signal);
  await refresh(signal);
  return { profile: current, user, subjectId: profile.subjectId ?? profile.memberId, projects, session, authenticate, fetch: authenticatedFetch,
    get actions() { return delegated?.actions; },
    get tools() { return delegated?.tools; },
    get copySourceProjectId() { return delegated?.copySource?.projectId; },
    logout: async () => { if (!profile.subjectId && !profile.tokenEnv) await createMemberExecutionRequest(binding, authenticatedFetch)("POST", "auth/logout", undefined, z.undefined()); },
    isInvalid: () => invalid };
}
export async function logoutMcpProfile(id: string, deps: McpProfileDeps = {}): Promise<void> {
  const profile = readDocument(deps).profiles.find(profile => profile.id === id);
  if (!profile) throw new Error("MCP 成员 profile 不存在；请先登录");
  try {
    await retireManaged(profile,deps);
  }catch{
    throw new Error("本地配置已移除，服务端注销未确认，请在账号安全中核对"+deviceHint(profile));
  }finally{
    replaceProfile(deps,id,profile);
    if (!profile.tokenEnv && !profile.subjectId) await (await entryFor(deps,profile.credentialRef)).deleteCredential();
  }
}

async function readMemberPassword(deps: McpProfileDeps): Promise<string> {
  if (deps.mcpSecretInput) return deps.mcpSecretInput();
  if (process.stdin.isTTY) throw new Error("MCP 成员密码须通过独立登录命令的受控 stdin 管道输入");
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    const cleanup = () => { process.stdin.off("data", data); process.stdin.off("end", end); process.stdin.off("error", fail); process.stdin.pause(); };
    const fail = () => { cleanup(); reject(new Error("MCP 成员密码输入失败")); };
    const data = (chunk: Buffer | string) => { const bytes = Buffer.from(chunk); size += bytes.length; if (size > 16384) { fail(); return; } chunks.push(bytes); };
    const end = () => { cleanup(); resolve(Buffer.concat(chunks).toString("utf8")); };
    process.stdin.on("data", data); process.stdin.once("end", end); process.stdin.once("error", fail); process.stdin.resume();
  });
}
export function registerMcpProfileCommands(program: Command, deps: McpProfileDeps, log: (line: string) => void) {
  const command = program.command("mcp-profile").description("独立的在线成员来源登录；与个人 AI 模型配置分开");
  command.command("login").argument("<id>").requiredOption("--server <url>", "HTTPS 服务根地址")
    .option("--username <name>").option("--workspace <id>").option("--group <id>").option("--project <id>")
    .option("--password-stdin", "在启动 MCP 前通过独立受控 stdin 输入密码；不接受密码 argv")
    .option("--otp-stdin", "在密码下一行输入六位动态验证码")
    .option("--oidc", "在系统浏览器完成企业身份授权")
    .option("--provider <id>", "企业身份提供方")
    .option("--delegation-env <name>", "从指定环境变量装配限项目、限动作和有期限的委托身份")
    .option("--token-env <name>", "后续仅从显式进程环境变量注入成员 token，替代 OS 存储")
    .action(async (id: string, opts) => {
      const present = [opts.workspace, opts.group, opts.project].filter(Boolean).length;
      if (present && present !== 3) throw new Error("锁定单项目时须同时指定 --workspace、--group 和 --project");
      const scopes = present ? [ServerProjectScopeSchema.parse({ workspaceId: opts.workspace, groupId: opts.group, projectId: opts.project })] : undefined;
      const server = canonicalServer(opts.server);
      const target = { id, server, scopes };
      let profile: McpProfile;
      if (opts.delegationEnv) {
        if (opts.passwordStdin || opts.username || opts.otpStdin || opts.tokenEnv || opts.oidc || opts.provider || scopes)
          throw new Error("委托身份不能混用个人登录参数或另选项目");
        profile = await loginAutomation(id, server, opts.delegationEnv, deps);
      } else if (opts.oidc) {
        if (opts.passwordStdin || opts.username || opts.otpStdin || opts.tokenEnv) throw new Error("企业登录不能同时使用账号密码或外部令牌");
        if (opts.provider && !/^[a-z][a-z0-9_-]{0,31}$/.test(opts.provider)) throw new Error("企业身份提供方无效");
        profile = await browserGrant(deps, "/callback", 0, ({ port, state, challenge }) => {
          const url = new URL(server + "/api/v1/auth/oidc/desktop");
          url.search = new URLSearchParams({ port: String(port), state, challenge, ...(opts.provider && { provider: opts.provider }) }).toString();
          return url;
        }, ({ code, verifier }, signal) => {
          if (!/^[\w-]{43}$/.test(code)) throw new Error("企业授权码无效，请重新登录");
          return saveLogin(target, { code, verifier }, deps, signal);
        });
      } else {
        if (opts.provider || !opts.username || !opts.passwordStdin) throw new Error("请同时指定 --username、--password-stdin，或选择 --oidc 企业登录");
        if (opts.tokenEnv && !(deps.mcpEnv ?? process.env)[opts.tokenEnv]) throw new Error("指定的进程环境变量未提供成员令牌");
        const lines = (await readMemberPassword(deps)).replace(/\r?\n$/, "").split(/\r?\n/);
        const [password, otp] = lines;
        if (!password || /[\x00-\x1f\x7f]/.test(password) || lines.length !== (opts.otpStdin ? 2 : 1) ||
          (opts.otpStdin && !/^[0-9]{6}$/.test(otp!))) throw new Error("密码或动态验证码输入格式无效");
        profile = await loginMcpProfile({ ...target, username: opts.username, password, otp, tokenEnv: opts.tokenEnv }, deps, deps.mcpAuthSignal);
      }
      log(`已登录 ${profile.id}，成员 ${profile.memberId}，${opts.project ? "固定项目 " + opts.project : "可访问 " + profile.scopes.length + " 个项目"}，密码未保存${deviceHint(profile)}`);
    });
  command.command("status").argument("<id>").action(async (id: string) => {
    try {
      const { profile, user, subjectId, actions } = await openMcpProfile(id, deps);
      log(`${profile.id} 已授权，${user.displayName}（${user.username}），主体 ${subjectId}${deviceHint(profile)}，${profile.scopes.length} 个项目，${profile.expiresAt ? "到期 " + profile.expiresAt : "到期时间未采集"}${actions ? "，委托动作 " + actions.join("、") : ""}`);
    } catch (error) {
      if (error instanceof ExecutionHttpError && [401, 403].includes(error.status)) throw new Error("授权已失效或被撤销，请重新登录");
      throw error;
    }
  });
  command.command("logout").argument("<id>").action(async (id: string) => { const profile=readDocument(deps).profiles.find(item=>item.id===id);
    await logoutMcpProfile(id,deps);
    log(profile?.tokenEnv || profile?.subjectId ? "本地配置已移除。外部凭据或委托请在签发端另行撤销" :
      "MCP 成员来源已注销，旧连接与游标已失效"+(profile?deviceHint(profile):"")); });
}
