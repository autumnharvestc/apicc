import { resetOrgLocations } from "./orgLocations.js";
import { createPinia, defineStore } from "pinia";
import { AdminApiError, AdminProtocolError, type AdminClient } from "../api/client.js";
import type { AdminRegisterInput, AdminUser } from "../api/contract.js";

/** token 持久化键（裁定 B；与语言偏好 `apicc.admin.locale` 同命名空间）。 */
export const TOKEN_KEY = "apicc.admin.token";
const SESSION_ID = 'apicc.admin.browser';
const LOCAL_EXIT = 'apicc.admin.signout';

/** 会话状态：idle=未登录；authenticating=登录/验活在途；authenticated=已登录。 */
export type SessionStatus = "idle" | "authenticating" | "authenticated";

export interface SessionStoreDeps {
  client: AdminClient;
  /** 持久化通道；缺省 localStorage（测试注入内存替身隔离，desktop 先例）。 */
  storage?: Storage;
  /** 会话失效（401 拦截/验活失败）后的跳转回调（注入避免 store 依赖 router）。 */
  onSessionExpired?: () => void;
  /** 登出完成后的回调（终审 Important 2：装配层据此重置工作区上下文，防换账号残留）。 */
  onSignedOut?: () => void;
}

/** 统一错误文案出口：AdminApiError.message 即服务端 message，其余取 Error message。 */
function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createSessionStore(deps: SessionStoreDeps) {
  const client = deps.client;
  const storage = deps.storage ?? localStorage;
  const marker = client.resumeWebSession ? SESSION_ID : TOKEN_KEY;
  const rejectedCallback = () => {
    if (!client.resumeWebSession || !/^\/login\/?$/i.test(location.pathname)) return false;
    const result = new URLSearchParams(location.search).get("identity");
    return result === "denied" || result === "conflict";
  };
  if (client.resumeWebSession) storage.removeItem(TOKEN_KEY);
  let generation = 0;
  let known = storage.getItem(marker);
  const store = defineStore("admin-session", {
    state: () => ({
      /** 当前会话 token（内存态；持久化在 storage）。 */
      token: undefined as string | undefined,
      /** 登录用户；null = 未登录。 */
      user: null as AdminUser | null,
      /**
       * 平台角色（任务 5，规格 2026-09-08 §6：/me 返回 role）——超管菜单显隐与 /users
       * 路由守卫的唯一依据。缺省 USER（服务端未返回 role 的旧口径/登出态一律按非超管）。
       */
      role: "USER" as "USER" | "SUPERADMIN",
      status: "idle" as SessionStatus,
      /** api 失败文案（登录/注册共享一条错误通道；组件上屏）。 */
      error: null as string | null,
      errorCode: undefined as string | undefined,
      notice: null as null | 'retry' | 'localOnly' | 'switched' | 'signedOut',
      /** 提交在途（登录/注册按钮 loading 与防重复提交，desktop 先例）。 */
      submitting: false,
    }),
    getters: {
      /** 已登录判定（守卫与视图统一出口）。 */
      isAuthenticated(state): boolean {
        return state.status === "authenticated" && state.token !== undefined;
      },
    },
    actions: {
      /** 本地会话清空：client 内存 token、storage 存档、state 三处同步（role 复位非超管）。 */
      observeBrowser() {
        const check = () => {
          const current = storage.getItem(marker);
          if (current === known) return;
          // Another tab may finish while the rejection page is still mounting.
          // Keep its error visible. Active and in-flight sessions still retire below.
          if (this.status === "idle" && !this.token && rejectedCallback()) {
            known = current;
            return;
          }
          this.clearSession(false);
          this.notice = 'switched';
          deps.onSessionExpired?.();
        };
        const changed = (event: StorageEvent) => {
          if (event.key === null || event.key === marker) check();
        };
        window.addEventListener('storage', changed);
        window.addEventListener('pageshow', check);
        window.addEventListener('focus', check);
        return () => {
          window.removeEventListener('storage', changed);
          window.removeEventListener('pageshow', check);
          window.removeEventListener('focus', check);
        };
      },
      clearSession(remove = true): void {
        generation++;
        resetOrgLocations();
        client.clearToken();
        if (remove && known !== null && storage.getItem(marker) === known) storage.removeItem(marker);
        known = storage.getItem(marker);
        this.error = null;
        this.notice = null;
        this.token = undefined;
        this.user = null;
        this.role = "USER";
        this.status = "idle";
        this.submitting = false;
      },

      /** 会话失效（401 拦截钩子入口）：清会话 + 通知外层跳转（幂等）。 */
      handleUnauthorized(): void {
        this.clearSession();
        deps.onSessionExpired?.();
      },

      async initialize(): Promise<void> {
        // The HttpOnly cookie is shared. A rejected callback must never resume
        // a sibling's new session, publish its marker, or remove it on a 401.
        if (rejectedCallback()) {
          sessionStorage.removeItem("apicc.oidc.pending");
          this.clearSession(false);
          return;
        }
        const saved = known = storage.getItem(marker);
        const interactive = new URLSearchParams(location.search).get("identity") === "success" && sessionStorage.getItem("apicc.oidc.pending")==="1";
        if (interactive) sessionStorage.removeItem("apicc.oidc.pending");
        if (client.resumeWebSession && storage.getItem(LOCAL_EXIT) && !interactive) {
          this.notice = storage.getItem(LOCAL_EXIT) === 'pending' ? 'localOnly' : null;
          return;
        }
        if (!client.resumeWebSession && !saved) return;
        const owner = ++generation;
        this.status = "authenticating";
        try {
          const resume = client.resumeWebSession
            ? await client.resumeWebSession()
            : await (async () => { client.setToken(saved!); return {token:saved!,user:await client.me()}; })();
          if (owner !== generation) return;
          if (storage.getItem(marker) !== saved ||
              (client.resumeWebSession && !interactive && saved!==null && resume.token!==saved)) {
            this.clearSession(false);
            this.notice = "switched";
            deps.onSessionExpired?.();
            return;
          }
          this.token = resume.token;
          known = resume.token;
          storage.setItem(marker, known);
          storage.removeItem(LOCAL_EXIT);
          this.user = resume.user;
          this.role = resume.user.role ?? "USER";
          this.status = "authenticated";
          this.error = null;
          this.notice = null;
        } catch (e) {
          if (owner !== generation) return;
          const retry = e instanceof AdminProtocolError || e instanceof AdminApiError &&
            (e.status===0 || e.status>=500 || e.status===408 || e.status===429);
          this.clearSession(!retry);
          if (retry) this.notice = 'retry';
          if (saved || retry) deps.onSessionExpired?.();
        }
      },

      /** 登录：成功 → token 入 localStorage + user 态；失败 → error 上屏且不清旧态。 */
      async login(input: { username: string; password: string; otp?:string }): Promise<void> {
        if (this.submitting) return; // 防重复提交（desktop 先例）
        const owner = ++generation;
        const previousStatus = this.status === "authenticating" ? "idle" : this.status;
        this.status = "authenticating";
        this.submitting = true;
        this.error = null;
        try {
          this.errorCode = undefined;
          const result = await client.login(input);
          if (owner !== generation) return;
          if (storage.getItem(marker)!==known) {
            this.clearSession(false);
            this.notice='switched';
            deps.onSessionExpired?.();
            return;
          }
          this.token = result.token;
          known = result.token;
          storage.removeItem(LOCAL_EXIT);
          storage.setItem(marker, known);
          this.notice = null;
          this.user = result.user;
          this.role = result.user.role ?? "USER"; // 任务 5：login 载荷 role 落 state（与 /me 同口径）
          this.status = "authenticated";
        } catch (e) {
          if (owner !== generation) return;
          this.error = errorMessage(e);
          this.errorCode = e instanceof AdminApiError ? e.code : undefined;
          this.status = previousStatus; // 失败不清旧态：有旧会话回到 authenticated，否则 idle
        } finally {
          if (owner === generation) this.submitting = false;
        }
      },

      /**
       * 注册（不建立登录态，契约语义 desktop 同）：成功返回 true（视图提示并引导登录）；
       * 失败返回 false + error 上屏。client 契约校验为第二道防线（视图本地校验先行，裁定 D）。
       */
      async register(input: AdminRegisterInput): Promise<boolean> {
        if (this.submitting) return false;
        const owner = ++generation;
        this.submitting = true;
        this.error = null;
        try {
          await client.register(input);
          return owner === generation;
        } catch (e) {
          if (owner === generation) this.error = errorMessage(e);
          return false;
        } finally {
          if (owner === generation) this.submitting = false;
        }
      },

      /**
       * 登出：先吊销服务端（client.logout 内 204 后自清 client token），失败不阻断——
       * 本地登出照常完成，服务端撤销未确认时提示用户。随后清理本地状态
       * 并触发 onSignedOut（终审 Important 2：装配层重置工作区上下文）。
       */
      async logout(): Promise<void> {
        // Start revocation with the old token, then immediately retire this local
        // session. Its eventual response cannot clear a later login.
        const current = known === storage.getItem(marker);
        const revocation = current && this.token !== undefined ? client.logout() : Promise.resolve();
        if (client.resumeWebSession && current) storage.setItem(LOCAL_EXIT, "pending");
        this.clearSession();
        const owner = generation;
        deps.onSignedOut?.();
        try {
          await revocation;
          if (generation !== owner || storage.getItem(marker) !== null) return;
          if (client.resumeWebSession) storage.setItem(LOCAL_EXIT, "revoked");
          this.notice = 'signedOut';
        } catch {
          if (generation === owner && storage.getItem(marker) === null) this.notice = 'localOnly';
        }
      },
    },
  })(createPinia());

  // 401 拦截钩子接线（裁定 B）：client 401（带 token）→ 清会话 + 外层跳转回调。
  client.setOnUnauthorized(() => store.handleUnauthorized());
  return store;
}

export type SessionStore = ReturnType<typeof createSessionStore>;
