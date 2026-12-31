/**
 * adminClient（M4-A 任务 1，M4 规格 §2 D4）：浏览器管理控制台 API 客户端——baseUrl + token +
 * 统一错误归一 + 15s 超时。逻辑与桌面端 onlineClient 同构（原生 fetch 封装，零新 HTTP 库）；
 * 包隔离下同构重写，不 import desktop 代码。与桌面端的两处环境差异（裁定③④）：
 * - baseUrl 默认同源相对路径 `/api/v1`（可经 VITE_API_BASE 覆盖供分离部署）——URL 拼装为
 *   字符串拼接（相对地址无法经 new URL 解析，也无跨源校验诉求），查询串经 URLSearchParams；
 * - 管理台访问和续期凭据仅用 HttpOnly Cookie。store 只保存公开会话标识。
 * fetch 以形依赖注入（生产 = globalThis.fetch，测试 = 假 fetch），未传时运行时取全局。
 *
 * 错误归一（裁定④：同 desktop onlineClient 语义）：
 * - HTTP 层按 status + body `{code,message}` → AdminApiError（保留 status/code/message）；
 * - body 非 JSON / 成功体 safeParse 不符 → AdminProtocolError（code=protocol_error）；
 * - 网络层（连接失败/超时）→ AdminApiError(status=0, code=network_error)。
 *
 * 会话失效事件：带 token 的请求收到 401 时触发 onUnauthorized（登录/注册请求自身的 401
 * 不触发——此时无会话可言）；登录成功后 token 注入，后续请求自动带头。
 */
import { z } from "zod";
import {
  AdminAccountSchema,
  AdminAccountPageSchema,
  type AdminAccountPage,
  type AdminAccountQuery,
  AdminAclEntrySchema,
  AdminErrorSchema,
  AdminGroupSchema,
  AdminLoginResultSchema,
  AdminMemberSchema,
  AdminProjectSchema,
  AdminRegisterInputSchema,
  AdminTreeSchema,
  AdminUserCandidateSchema,
  AdminUserSchema,
  AdminWorkspaceCreatedSchema,
  AdminWorkspaceDetailSchema,
  AdminWorkspaceSummarySchema,
  type AdminAccount,
  type AdminAclEntry,
  type AdminAclRole,
  type AdminGroup,
  type AdminLoginResult,
  type AdminMember,
  type AdminProject,
  type AdminRegisterInput,
  type AdminRole,
  type AdminTree,
  type AdminUser,
  type AdminUserCandidate,
  type AdminWorkspaceCreated,
  type AdminWorkspaceDetail,
  type AdminWorkspaceSummary,
} from "./contract.js";

/** 服务端统一错误（HTTP 层）：status=0 且 code=network_error 表示网络层失败（含超时）。 */
export class AdminApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "AdminApiError";
  }
}

/** 契约形状不符（错误体/成功体均可能）：对端不是本规格的服务端。 */
export class AdminProtocolError extends Error {
  readonly code = "protocol_error";
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "AdminProtocolError";
  }
}

/** API 根地址默认值（裁定③）：同源 `/api/v1`，分离部署经 VITE_API_BASE 覆盖。 */
export function defaultApiBaseUrl(): string {
  return import.meta.env.VITE_API_BASE || "/api/v1";
}

export interface AdminClientDeps {
  /** API 根地址（尾随 / 归一掉）；缺省 = defaultApiBaseUrl()。 */
  baseUrl?: string;
  /** 传输层注入（生产=globalThis.fetch；测试=假 fetch）。 */
  fetch?: typeof fetch;
  /** 请求超时毫秒数，默认 15_000（与桌面端同裁定）。 */
  timeoutMs?: number;
  /** 仅传递有限的故障类型，页面消息由当前语言决定。 */
  transportMessage?: (kind: "timeout" | "connection") => string;
  /** 初始 token（恢复登录态用）；后续经 setToken/clearToken 管理。 */
  token?: string;
  /** Browser builds use an HttpOnly session. token is then only the public session ID. */
  webSession?: boolean;
  /** 会话失效事件：带 token 的请求 401 时触发（登录/注册 401 不触发）。 */
  onUnauthorized?: () => void;
}

/** 管理面端点（裁定⑤子集）：auth 四端点 + §3.2 工作区/成员 + §3.3 ACL（含 DELETE 修订）+ tree + 规格 2026-09-08 §2 账号管理（任务 5）。 */
export interface AdminClient {
  /** Shared authenticated transport for feature clients, including standard error/401 handling. */
  request(opts: { method: string; path: string; query?: Record<string, string>; body?: unknown; anonymous?: boolean; schema?: z.ZodTypeAny }): Promise<unknown>;
  readonly baseUrl: string;
  resumeWebSession?(): Promise<AdminLoginResult>;
  readonly token: string | undefined;
  setToken(token: string): void;
  clearToken(): void;
  /** 运行期接线/覆盖会话失效钩子（组合根先建 client 后建 session store 的装配顺序需要）。 */
  setOnUnauthorized(fn: () => void): void;
  authConfig(): Promise<{ allowRegistration: boolean; oidcEnabled?: boolean; oidcRequired?: boolean; oidcLogout?: boolean; otpEnabled?:boolean; recoveryEnabled?:boolean; oidcProviders?: {id:string;label:string}[] }>;
  register(input: AdminRegisterInput): Promise<AdminUser>;
  login(credentials: { username: string; password: string; otp?:string }): Promise<AdminLoginResult>;
  logout(): Promise<void>;
  me(): Promise<AdminUser>;
  listWorkspaces(): Promise<AdminWorkspaceSummary[]>;
  createWorkspace(input: { name: string }): Promise<AdminWorkspaceCreated>;
  getWorkspace(workspaceId: string): Promise<AdminWorkspaceDetail>;
  deleteWorkspace(workspaceId: string): Promise<void>;
  listMembers(workspaceId: string): Promise<AdminMember[]>;
  /** GET /workspaces/{id}/member-candidates?q=&limit=：非成员候选（ADMIN+；400/403 由服务端裁决）。 */
  searchUserCandidates(workspaceId: string, q: string, limit?: number): Promise<AdminUserCandidate[]>;
  setMemberRole(workspaceId: string, userId: string, role: AdminRole, expectedRevision: number, expectedActorRevision?: number): Promise<void>;
  removeMember(workspaceId: string, userId: string, expectedRevision: number): Promise<void>;
  getTree(workspaceId: string): Promise<AdminTree>;
  listAcl(workspaceId: string, projectId: string): Promise<AdminAclEntry[]>;
  /** PUT ACL 行：NONE=拒之门外（§3.3）。 */
  setAclEntry(workspaceId: string, projectId: string, input: { userId: string; role: AdminAclRole; expectedRevision: number }): Promise<void>;
  /** DELETE ACL 行 ?userId=：删行=恢复工作区角色继承（契约修订 2026-09-04）。 */
  deleteAclEntry(workspaceId: string, projectId: string, userId: string, expectedRevision: number): Promise<void>;
  // —— 平台账号管理（规格 2026-09-08 §2，超管专属；403/401 由服务端裁决）——
  /** GET /admin/users：账号清单（不含 password）。 */
  adminListUsers(): Promise<AdminAccount[]>;
  adminPageUsers(query: AdminAccountQuery): Promise<AdminAccountPage>;
  /** POST /admin/users：创建账号（校验口径同注册；409 username_taken / 400 validation_failed）。 */
  adminCreateUser(input: { username: string; password: string; displayName: string }): Promise<AdminAccount>;
  /** POST /admin/users/{id}/password-reset { newPassword }：重置并踢下线（204）。 */
  adminResetPassword(userId: string, newPassword: string): Promise<void>;
  /** POST /admin/users/{id}/disable | /enable：停用/启用（204；停用同时吊销全部令牌）。 */
  adminSetDisabled(userId: string, disabled: boolean, expectedRevision: number): Promise<void>;
  /** PUT /admin/users/{id}/workspace-role { workspaceId, role }：入区定角色（204）。 */
  adminSetWorkspaceRole(userId: string, workspaceId: string, role: AdminRole, expectedRevision: number): Promise<void>;
  // —— 组织管理（规格 2026-09-08 §4，计划 B 任务 2 端点逐字对齐；清单成员可读，写动作 ADMIN+，
  // 403/400/404/409 由服务端裁决，错误形状 {code,message}）——
  /** GET /workspaces/{id}/groups：分组清单。 */
  orgListGroups(workspaceId: string): Promise<AdminGroup[]>;
  /** POST /workspaces/{id}/groups { name }：建分组（201；409 group_name_taken）。 */
  orgCreateGroup(workspaceId: string, input: { name: string }): Promise<AdminGroup>;
  /** POST /workspaces/{id}/groups/{gid}/rename { name }：分组改名（200；400 default_group_immutable）。 */
  orgRenameGroup(workspaceId: string, groupId: string, name: string): Promise<AdminGroup>;
  /** DELETE /workspaces/{id}/groups/{gid}：删分组（204；400 default_group_immutable / 409 group_not_empty）。 */
  orgDeleteGroup(workspaceId: string, groupId: string): Promise<void>;
  /** GET /workspaces/{id}/projects：项目清单。 */
  orgListProjects(workspaceId: string): Promise<AdminProject[]>;
  /** POST /workspaces/{id}/projects { groupId, name }：建项目（201；同名允许）。 */
  orgCreateProject(workspaceId: string, input: { groupId: string; name: string }): Promise<AdminProject>;
  /** POST /workspaces/{id}/projects/{pid}/rename { name }：项目改名（200；同名允许）。 */
  orgRenameProject(workspaceId: string, projectId: string, name: string): Promise<AdminProject>;
  /** POST /workspaces/{id}/projects/{pid}/move { groupId }：移动项目（204）。 */
  orgMoveProject(workspaceId: string, projectId: string, groupId: string): Promise<void>;
  /** DELETE /workspaces/{id}/projects/{pid}：删项目（204；级联内容版本行与 ACL 行）。 */
  orgDeleteProject(workspaceId: string, projectId: string): Promise<void>;
}

/** 默认超时 15s（与桌面端 onlineClient 同裁定）。 */
const DEFAULT_TIMEOUT_MS = 15_000;

// Edge 100 does not implement AbortSignal.timeout. Bound older browsers too.
function timeoutSignal(ms:number):AbortSignal{
  if(typeof AbortSignal.timeout==='function')return AbortSignal.timeout(ms);
  const controller=new AbortController();
  setTimeout(()=>controller.abort(),ms);
  return controller.signal;
}

export function createAdminClient(deps: AdminClientDeps = {}): AdminClient {
  const baseUrl = (deps.baseUrl ?? defaultApiBaseUrl()).replace(/\/+$/, "");
  const doFetch = deps.fetch ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  let token: string | undefined = deps.token;
  let authenticationEpoch = 0;
  let rejectedEpoch = -1;
  let loginSequence = 0;
  let csrfToken: string | undefined;
  let accessUntil = Infinity;
  let renewing: { epoch:number; result:Promise<void> } | undefined;
  const webSchema = z.object({
    sessionId: z.string().min(1), csrfToken: z.string().min(1),
    expiresAt: z.string().min(1), user: AdminUserSchema,
    accessExpiresAt: z.string().nullish(), serverTime: z.string().optional(),
  });

  type BrowserSession=z.infer<typeof webSchema>;
  async function withCookieLock<T>(operation:()=>Promise<T>):Promise<T>{
    // A late Set-Cookie can replace a different tab's newer identity before JS sees its response.
    const lock=globalThis.navigator?.locks;
    if(!lock)return operation();
    return await lock.request('apitern.admin.session.cookies',operation);
  }
  function applyBrowserSession(result: BrowserSession) {
    const remaining=result.accessExpiresAt && result.serverTime
      ? Date.parse(result.accessExpiresAt)-Date.parse(result.serverTime) : Infinity;
    if(Number.isNaN(remaining))throw new AdminProtocolError("Invalid session time",200);
    // Same-origin tabs share cookies, but only keep a public ID and a volatile CSRF proof in JS.
    accessUntil=Date.now()+remaining-5000;
    csrfToken=result.csrfToken;
  }

  function renewBrowserSession(epoch:number,owner:string) {
    if(renewing?.epoch===epoch)return renewing.result;
    const ensureOwner=(session?:BrowserSession)=>{
      if(epoch!==authenticationEpoch || owner!==token || (session && session.sessionId!==owner))
        throw new AdminApiError(409,'session_changed','Session changed');
    };
    const rotate=async()=>{
      ensureOwner();
      // Another tab or a response lost in transit may have rotated already. Re-read the
      // HttpOnly pair under the origin lock before exchanging it. Neither call touches idle.
      const current=await request({method:'GET',path:'/auth/web/session',schema:webSchema}) as BrowserSession;
      ensureOwner(current);
      applyBrowserSession(current);
      if(accessUntil>Date.now())return;
      const renewed=await request({method:'POST',path:'/auth/web/refresh',schema:webSchema}) as BrowserSession;
      ensureOwner(renewed);
      applyBrowserSession(renewed);
    };
    const result=withCookieLock(rotate).finally(()=>{if(renewing?.epoch===epoch)renewing=undefined;});
    renewing={epoch,result};
    return result;
  }

  async function webSession(credentials?: {username:string;password:string}): Promise<AdminLoginResult> {
    const epoch = authenticationEpoch, sequence = ++loginSequence;
    const read=()=>{
      if(epoch!==authenticationEpoch || sequence!==loginSequence)
        throw new AdminApiError(409,'session_changed','Session changed');
      return request({
        method: credentials ? 'POST' : 'GET',
        path: credentials ? '/auth/web/login' : '/auth/web/session',
        body: credentials, anonymous: true, schema: webSchema
      }) as Promise<BrowserSession>;
    };
    const result = await (credentials ? withCookieLock(read) : read());
    if (epoch !== authenticationEpoch || sequence !== loginSequence) {
      throw new AdminApiError(409, 'session_changed', 'Session changed');
    }
    applyBrowserSession(result);
    authenticationEpoch++;
    token = result.sessionId;
    return { token, user: result.user, expiresAt: result.expiresAt };
  }
  /** 会话失效钩子：deps.onUnauthorized 为初值，可经 setOnUnauthorized 运行期覆盖（组合根接线）。 */
  let onUnauthorized: (() => void) | undefined = deps.onUnauthorized;

  /** URL 拼装：字符串拼接（baseUrl 可为同源相对路径，裁定③）+ 查询串经 URLSearchParams 编码。 */
  function buildUrl(path: string, query?: Record<string, string>): string {
    let url = `${baseUrl}${path}`;
    if (query !== undefined && Object.keys(query).length > 0) {
      url += `?${new URLSearchParams(query).toString()}`;
    }
    return url;
  }

  async function request(opts: {
    method: string;
    path: string;
    query?: Record<string, string>;
    body?: unknown;
    anonymous?: boolean;
    /** 成功体 schema；省略 = 无内容端点（204）不做出口校验。 */
    schema?: z.ZodTypeAny;
  }): Promise<unknown> {
    const url = buildUrl(opts.path, opts.query);
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const epoch = authenticationEpoch;
    const requestToken = token;
    const tokenAttached = !opts.anonymous && requestToken !== undefined;
    // Refresh before issuing a business operation, never by replaying a failed write.
    if(deps.webSession && tokenAttached && !opts.path.startsWith('/auth/web/') &&
       (renewing?.epoch===epoch || Date.now()>=accessUntil)){
      await renewBrowserSession(epoch,requestToken);
      if(epoch!==authenticationEpoch || token!==requestToken)
        throw new AdminApiError(409,"session_changed","Session changed");
    }
    const proof=csrfToken;
    if (deps.webSession) {
      headers['X-ApiTern-Web'] = headers['X-APICC-Web'] = '1';
      if (tokenAttached) {
        headers['X-ApiTern-Session'] = headers['X-APICC-Session'] = requestToken;
        if (opts.method !== 'GET' && csrfToken) headers['X-ApiTern-CSRF'] = headers['X-APICC-CSRF'] = csrfToken;
      }
    } else if (tokenAttached) headers["Authorization"] = `Bearer ${requestToken}`;

    let response: Response;
    let timeout: AbortSignal | undefined;
    try {
      response = await doFetch(url, {
        method: opts.method,
        credentials: "same-origin",
        redirect: "error",
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: (timeout = timeoutSignal(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
      });
    } catch (e) {
      // 网络层失败（连接拒绝/DNS/超时 abort）统一归一 network_error。
      if(tokenAttached&&epoch===authenticationEpoch)
        console.warn("session",{stage:"request",client:"web",reason:"connection_failed",correlation:globalThis.crypto?.randomUUID?.()??null,serverTime:null});
      const kind = timeout?.aborted ? "timeout" : "connection";
      throw new AdminApiError(0, "network_error", deps.transportMessage?.(kind) ?? (kind === "timeout" ? "timed out" : "network_error"));
    }

    if (!response.ok) {
      const text = await response.text();
      let body: unknown = undefined;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        throw new AdminProtocolError(`错误响应体不是 JSON（HTTP ${response.status}）`, response.status);
      }
      const parsed = AdminErrorSchema.safeParse(body);
      if (!parsed.success) throw new AdminProtocolError(`错误响应缺少 { code, message }（HTTP ${response.status}）`, response.status);
      if (response.status === 401 && tokenAttached && epoch === authenticationEpoch && requestToken === token && proof===csrfToken
          && rejectedEpoch !== epoch && (parsed.data.code === "unauthorized" || parsed.data.code === "token_expired")) {
        rejectedEpoch = epoch;
        onUnauthorized?.();
      }
      throw new AdminApiError(response.status, parsed.data.code, parsed.data.message);
    }

    const text = opts.schema === undefined ? "" : await response.text();
    if (tokenAttached && opts.path!=="/auth/logout" && opts.path!=="/auth/web/logout"
        && (epoch!==authenticationEpoch || token!==requestToken)) {
      throw new AdminApiError(409, "session_changed", "Session changed");
    }
    if (deps.webSession && tokenAttached && opts.path==="/admin/session-policy" && opts.method==="PUT")
      accessUntil=0;
    if (opts.schema === undefined) return undefined;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new AdminProtocolError(`响应体不是 JSON（HTTP ${response.status}）`, response.status);
    }
    const parsed = opts.schema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue ? `${issue.path.join(".") || "(root)"} ${issue.message}` : "未知错误";
      throw new AdminProtocolError(`响应形状不符契约（HTTP ${response.status}）: ${where}`, response.status);
    }
    return parsed.data;
  }

  function requireToken(): string {
    if (token === undefined) throw new Error("尚未登录管理服务器");
    return token;
  }

  /** 端点路径相对 API 根（baseUrl 含 /api/v1 段，裁定③），段内逐个编码。 */
  function workspacePath(workspaceId: string, suffix: string): string {
    return `/workspaces/${encodeURIComponent(workspaceId)}${suffix}`;
  }

  function aclPath(workspaceId: string, projectId: string): string {
    return workspacePath(workspaceId, `/projects/${encodeURIComponent(projectId)}/acl`);
  }

  /** 账号管理子路径（规格 §2，段内逐个编码，同 workspacePath 口径）。 */
  function adminUserPath(userId: string, suffix: string): string {
    return `/admin/users/${encodeURIComponent(userId)}${suffix}`;
  }

  /** 组织面子路径（规格 §4，分组段；段内逐个编码，同 adminUserPath 口径）。 */
  function orgGroupPath(workspaceId: string, groupId: string, suffix: string): string {
    return workspacePath(workspaceId, `/groups/${encodeURIComponent(groupId)}${suffix}`);
  }

  /** 组织面子路径（规格 §4，项目段）。 */
  function orgProjectPath(workspaceId: string, projectId: string, suffix: string): string {
    return workspacePath(workspaceId, `/projects/${encodeURIComponent(projectId)}${suffix}`);
  }

  return {
    request,
    ...(deps.webSession ? { resumeWebSession: () => webSession() } : {}),
    baseUrl,
    get token() {
      return token;
    },
    setToken(next: string) {
      authenticationEpoch++;
      token = next;
    },
    clearToken() {
      authenticationEpoch++;
      loginSequence++;
      accessUntil = Infinity;
      renewing = undefined;
      csrfToken = undefined;
      token = undefined;
    },
    setOnUnauthorized(fn: () => void) {
      onUnauthorized = fn;
    },

    async authConfig() {
      const schema=z.object({allowRegistration:z.boolean(),oidcEnabled:z.boolean().optional(),
        oidcRequired:z.boolean().optional(),oidcLogout:z.boolean().optional(),otpEnabled:z.boolean().optional(),recoveryEnabled:z.boolean().optional(),
        oidcProviders:z.array(z.object({id:z.string(),label:z.string()})).optional()});
      return await request({method:"GET",path:"/auth/config",anonymous:true,schema}) as z.infer<typeof schema>;
    },

    async register(input) {
      AdminRegisterInputSchema.parse(input); // 入参护栏：非法形状不发请求（§3.1 校验前置）
      return (await request({ method: "POST", path: "/auth/register", anonymous: true, body: input, schema: AdminUserSchema })) as AdminUser;
    },

    async login(credentials) {
      if (deps.webSession) return webSession(credentials);
      const epoch = authenticationEpoch, sequence = ++loginSequence;
      const result = (await request({ method: "POST", path: "/auth/login", anonymous: true, body: credentials, schema: AdminLoginResultSchema })) as AdminLoginResult;
      if (epoch === authenticationEpoch && sequence === loginSequence) {
        authenticationEpoch++;
        token = result.token;
      }
      return result;
    },

    async logout() {
      requireToken();
      const epoch = authenticationEpoch;
      await request({ method: "POST", path: deps.webSession && Number.isFinite(accessUntil) ? "/auth/web/logout" : "/auth/logout" });
      if (epoch === authenticationEpoch) { authenticationEpoch++; token = undefined; }
    },

    async me() {
      return (await request({ method: "GET", path: "/me", schema: AdminUserSchema })) as AdminUser;
    },

    async listWorkspaces() {
      return (await request({ method: "GET", path: "/workspaces", schema: z.array(AdminWorkspaceSummarySchema) })) as AdminWorkspaceSummary[];
    },

    async createWorkspace(input) {
      return (await request({ method: "POST", path: "/workspaces", body: input, schema: AdminWorkspaceCreatedSchema })) as AdminWorkspaceCreated;
    },

    async getWorkspace(workspaceId) {
      return (await request({ method: "GET", path: workspacePath(workspaceId, ""), schema: AdminWorkspaceDetailSchema })) as AdminWorkspaceDetail;
    },

    async deleteWorkspace(workspaceId) {
      await request({ method: "DELETE", path: workspacePath(workspaceId, "") });
    },

    async listMembers(workspaceId) {
      return (await request({ method: "GET", path: workspacePath(workspaceId, "/members"), schema: z.array(AdminMemberSchema) })) as AdminMember[];
    },

    async searchUserCandidates(workspaceId, q, limit) {
      const query: Record<string, string> = { q };
      if (limit !== undefined) query["limit"] = String(limit);
      return (await request({
        method: "GET",
        path: workspacePath(workspaceId, "/member-candidates"),
        query,
        schema: z.array(AdminUserCandidateSchema),
      })) as AdminUserCandidate[];
    },

    async setMemberRole(workspaceId, userId, role, expectedRevision, expectedActorRevision) {
      await request({ method: "PUT", path: workspacePath(workspaceId, `/members/${encodeURIComponent(userId)}`), body: { role, expectedRevision, ...(expectedActorRevision === undefined ? {} : {expectedActorRevision}) } });
    },

    async removeMember(workspaceId, userId, expectedRevision) {
      await request({ method: "DELETE", path: workspacePath(workspaceId, `/members/${encodeURIComponent(userId)}`), query: {expectedRevision:String(expectedRevision)} });
    },

    async getTree(workspaceId) {
      return (await request({ method: "GET", path: workspacePath(workspaceId, "/tree"), schema: AdminTreeSchema })) as AdminTree;
    },

    async listAcl(workspaceId, projectId) {
      return (await request({ method: "GET", path: aclPath(workspaceId, projectId), schema: z.array(AdminAclEntrySchema) })) as AdminAclEntry[];
    },

    async setAclEntry(workspaceId, projectId, input) {
      await request({ method: "PUT", path: aclPath(workspaceId, projectId), body: input });
    },

    async deleteAclEntry(workspaceId, projectId, userId, expectedRevision) {
      await request({ method: "DELETE", path: aclPath(workspaceId, projectId), query: { userId, expectedRevision:String(expectedRevision) } });
    },

    // —— 平台账号管理（规格 2026-09-08 §2）——
    async adminListUsers() {
      return (await request({ method: "GET", path: "/admin/users", schema: z.array(AdminAccountSchema) })) as AdminAccount[];
    },
    async adminPageUsers({offset, search, role, status}) {
      return await request({ method: "GET", path: "/admin/users/page", schema: AdminAccountPageSchema,
        query: {offset:String(offset), ...(search && {search}), ...(role && {role}), ...(status && {status})} }) as AdminAccountPage;
    },

    async adminCreateUser(input) {
      AdminRegisterInputSchema.parse(input); // 入参护栏：校验口径同注册（§2「校验同注册」，非法形状不发请求）
      return (await request({ method: "POST", path: "/admin/users", body: input, schema: AdminAccountSchema })) as AdminAccount;
    },

    async adminResetPassword(userId, newPassword) {
      AdminRegisterInputSchema.shape.password.parse(newPassword);
      await request({ method: "POST", path: adminUserPath(userId, "/password-reset"), body: { newPassword } });
    },

    async adminSetDisabled(userId, disabled, expectedRevision) {
      await request({ method: "POST", path: adminUserPath(userId, disabled ? "/disable" : "/enable"), body:{expectedRevision} });
    },

    async adminSetWorkspaceRole(userId, workspaceId, role, expectedRevision) {
      await request({ method: "PUT", path: adminUserPath(userId, "/workspace-role"), body: { workspaceId, role, expectedRevision } });
    },

    // —— 组织管理（规格 2026-09-08 §4，端点逐字对齐计划 B 任务 2）——
    async orgListGroups(workspaceId) {
      return (await request({ method: "GET", path: workspacePath(workspaceId, "/groups"), schema: z.array(AdminGroupSchema) })) as AdminGroup[];
    },

    async orgCreateGroup(workspaceId, input) {
      return (await request({ method: "POST", path: workspacePath(workspaceId, "/groups"), body: input, schema: AdminGroupSchema })) as AdminGroup;
    },

    async orgRenameGroup(workspaceId, groupId, name) {
      return (await request({ method: "POST", path: orgGroupPath(workspaceId, groupId, "/rename"), body: { name }, schema: AdminGroupSchema })) as AdminGroup;
    },

    async orgDeleteGroup(workspaceId, groupId) {
      await request({ method: "DELETE", path: orgGroupPath(workspaceId, groupId, "") });
    },

    async orgListProjects(workspaceId) {
      return (await request({ method: "GET", path: workspacePath(workspaceId, "/projects"), schema: z.array(AdminProjectSchema) })) as AdminProject[];
    },

    async orgCreateProject(workspaceId, input) {
      return (await request({ method: "POST", path: workspacePath(workspaceId, "/projects"), body: input, schema: AdminProjectSchema })) as AdminProject;
    },

    async orgRenameProject(workspaceId, projectId, name) {
      return (await request({ method: "POST", path: orgProjectPath(workspaceId, projectId, "/rename"), body: { name }, schema: AdminProjectSchema })) as AdminProject;
    },

    async orgMoveProject(workspaceId, projectId, groupId) {
      await request({ method: "POST", path: orgProjectPath(workspaceId, projectId, "/move"), body: { groupId } });
    },

    async orgDeleteProject(workspaceId, projectId) {
      await request({ method: "DELETE", path: orgProjectPath(workspaceId, projectId, "") });
    },
  };
}
