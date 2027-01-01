import { normalizeOnlineBaseUrl, onlineWorkspaceKey, type OnlineOwner } from "../../../shared/online/ownership.js";
import type { OnlineConnectionStatus } from "../../../shared/online/identity.js";
import { hasAssetBodyEdits, assetBodyRevision, carryBodyDrafts } from "../lib/requestBody.js";
import { addressError } from "../lib/requestAddress.js";
import { createPinia, defineStore } from "pinia";
import { watch } from 'vue';
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
// core 主入口含 native 索引面（better-sqlite3）——渲染层沙箱求值即崩（白屏，2026-09-06 用户报告）。
// 纯 schema 一律走 ./schema 子路径（依赖闭包仅 zod）。
import { ComponentAssetSchema, ModelAssetSchema, ApiAssetSchema, applyEditedContractChoices, isWorkspaceFilePath } from "@apitern/core/schema";
import { createProjectAssetContext } from "@apitern/core/assets/context";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { ApiAsset, ComponentAsset, ContractProject, ModelAsset } from "@apitern/core";
import { OnlineBaseUrlSchema, type OnlineRole, type OnlineTreeProject, type OnlineUser, type OnlineVersionConflict, type OnlineWorkspaceSummary } from "../../../shared/online/contract.js";
import { chunk, migrationWorkspacePaths, planPull, planPush, restoreLocalPaths, toEntityPath, type LocalFileRow, type ProjectDirRef } from "../../../shared/online/migrate.js";
import type { OnlineGroup } from "../../../shared/online/contract.js";
import type { TreeNodeDTO } from "../../../shared/tree-dto.js";
import type { MigrationResult, OnlineServerProfile } from "../../../shared/online/types.js";
import type { ApiccApi } from "../../../shared/types.js";
import type { DirectoryChange } from "../../../shared/directoryChange.js";
import { createOnlineExecutionStore } from "./onlineExecution.js";
import { createOnlineSchedulesStore } from './onlineSchedules.js';
import { OnlineDirectoryResultSchema, OnlineExecutionContextSchema, type OnlineDirectoryWrite, type OnlineExecutionContext } from "../../../shared/online/execution.js";
import { onlineTreeToDto } from "../../../shared/online/tree.js";
import { onlineProjectTree } from "../onlineDirectory.js";
import { acceptOnlineApiBaseline, extendOnlineAssetBaseline, rebaseOnlineApiDraft } from './onlineAssetBaseline.js';
import { apiConflictReview } from "./apiConflictReview.js";
import { clearAssetControlDrafts, hasAssetControlDrafts, hasOnlineEditorDrafts, invalidApiControlDrafts, type AssetControlDraft, type ProtocolDraftOwner } from './assetDrafts.js';

/**
 * 服务器档案存储键（任务 2 裁定 C）：与既有偏好存储同一先例（renderer localStorage——
 * theme `apicc.theme` / 语言 `apicc.locale`）。档案是**非敏感**配置（url + 昵称；token
 * 留在 main 进程 tokenStore 安全存储），无需加密；选 localStorage 使档案随渲染层偏好
 * 同生命周期，且组件测试（jsdom）可直接注入内存 Storage 替身隔离。
 */
type SessionRef = { baseUrl?:string; ownerId?:string; workspaceId:string };
function endpoint(value: string) {
  try { return normalizeOnlineBaseUrl(value); } catch { return ""; }
}
function identity(row?: OnlineSession | null): OnlineOwner | undefined {
  return row?.baseUrl && row.ownerId ? {baseUrl:row.baseUrl,userId:row.ownerId} : undefined;
}
export const STORAGE_KEY = "apicc.onlineServers";

/** localStorage 持久化形状：档案列表 + 上次激活的服务器（重启恢复登录态的目标）。 */
export interface PersistedOnlineServers { active: string | null; servers: OnlineServerProfile[] }

/** 读档案（形状守卫：非 JSON/缺字段/类型不符 → 空白 + warn，不抛——损坏配置引导重新配置）。 */
export function readPersisted(storage: Storage): PersistedOnlineServers {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return { active: null, servers: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.warn("在线服务器档案存储损坏，已忽略");
    return { active: null, servers: [] };
  }
  if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as PersistedOnlineServers).servers)) {
    console.warn("在线服务器档案存储形状不符，已忽略（请重新配置服务器）");
    return { active: null, servers: [] };
  }
  const entries = (parsed as PersistedOnlineServers).servers.filter(
    (s): s is OnlineServerProfile => typeof s === "object" && s !== null && typeof s.baseUrl === "string" && typeof s.name === "string",
  );
  const servers: OnlineServerProfile[] = [];
  for (const item of entries) {
    // Preserve legacy addresses for explicit repair, without sending credentials to them.
    const baseUrl = endpoint(item.baseUrl) || item.baseUrl;
    if (!servers.some(profile => profile.baseUrl === baseUrl)) servers.push({baseUrl, name:item.name});
  }
  const saved = (parsed as PersistedOnlineServers).active;
  const active = typeof saved === "string" ? endpoint(saved) || saved : null;
  // active 必须指向存在的档案，否则复位（悬空激活位无意义）
  return { active: servers.some((s) => s.baseUrl === active) ? active : null, servers };
}

function writePersisted(storage: Storage, state: PersistedOnlineServers): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/**
 * 在线编辑缓冲（计划 C 任务 2 会话表化 → 任务 4 按 editorPath 表化）：随工作区会话驻留
 * 且按文件路径多槽并存——同工作区双项目（乃至同项目多接口）草稿互不污染（任务 3 重要 1
 * 裁定的核心验收），切接口/切项目签零丢失零确认（计划全局不变量 2）。字段与旧单槽扁平态
 * 一一对应（裁定 B：仅 api.yaml 级编辑 + 只读文件原文浏览）。
 */
export interface OnlineEditorBuffer extends ProtocolDraftOwner {
  // Tab-only debug inputs. Never send these as part of the shared API definition.
  debugParameters?: Record<string,string>;
  debugSettings?: import("@apitern/core").RequestSettingsOverride;
  debugDraftId?: string;
  /** Edits made after deleting this path was confirmed. Retain for review, never reuse as an active API. */
  removed?: boolean;
  path: string | null;
  kind: "api" | "file" | null;
  api: ApiAsset | null;
  raw: string;
  problems: string[];
  version: number;
  snapshot: string;
  loading: boolean;
  /** 冲突随提交文件驻留，切换页签时不能把迟到的冲突指向另一个接口。 */
  conflict?: OnlineVersionConflict;
  conflictReloadFailed?: boolean;
  controlDrafts?: Record<string, AssetControlDraft>;
}

function emptyBuffer(): OnlineEditorBuffer {
  return { path: null, kind: null, api: null, raw: "", problems: [], version: 0, snapshot: "", loading: false };
}

async function projectAssetProblems(api: ApiccApi, workspaceId: string, projectId: string, asset: ApiAsset, owner?:OnlineOwner): Promise<string[]> {
  const tree = await api.onlineTreeGet(workspaceId,owner);
  if (tree.workspaceId !== workspaceId || !tree.projects.some((project) => project.id === projectId)) {
    return [`项目资产上下文不可用: ${projectId}`];
  }
  const prefix = `${projectId}/`;
  const relatedPaths = tree.files.map((file) => file.path).filter((path) => {
    if (!path.startsWith(prefix)) return false;
    const relative = path.slice(prefix.length);
    return /^models\/[^/]+\.yaml$/.test(relative)
      || /^components\/(?:parameter|auth|response|example)\/[^/]+\.yaml$/.test(relative);
  });
  const models: ModelAsset[] = [];
  const components: ComponentAsset[] = [];
  const problems: string[] = [];
  for (const paths of chunk(relatedPaths, 200)) {
    const result = await api.onlineFilesGet({ workspaceId, paths, ...owner });
    for (const missing of result.missing) problems.push(`项目资产不可读: ${missing}`);
    for (const file of result.files) {
      try {
        const relative = file.path.slice(prefix.length);
        if (relative.startsWith("models/")) {
          const parsed = ModelAssetSchema.safeParse(parseYaml(file.content));
          if (parsed.success) models.push(parsed.data);
          else problems.push(`项目模型无效: ${file.path}`);
        } else {
          const parsed = ComponentAssetSchema.safeParse(parseYaml(file.content));
          if (parsed.success) components.push(parsed.data);
          else problems.push(`项目组件无效: ${file.path}`);
        }
      } catch {
        problems.push(`项目资产无法解析: ${file.path}`);
      }
    }
  }
  const context = createProjectAssetContext({ projectId, assets: [asset], models, components });
  return [
    ...problems,
    ...context.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.path}${diagnostic.targetId ? ` → ${diagnostic.targetId}` : ""}`),
  ];
}

/** 在线工作区驻留会话（计划 C 任务 2，与 main online session 同构）：工作区态 + 树视图 +
 *  项目角色清单 + 编辑缓冲表（key = editorPath 实体路径；活跃指针 activeEditorPath）。 */
export interface OnlineSession {
  workspace: { id: string; name: string; myRole: OnlineRole };
  baseUrl?: string;
  ownerId?: string;
  tree: TreeNodeDTO | null;
  projects: OnlineTreeProject[];
  recovery?: Array<{ previous: { id: string } & Partial<OnlineTreeProject>; reason: "access" | "moved" | "unverified" }>;
  workspaceUnverified?: boolean;
  buffers: Record<string, OnlineEditorBuffer>;
  activeEditorPath: string | null;
}

function blockedPath(session: OnlineSession, path: string) {
  if (session.workspaceUnverified) return true;
  if (isWorkspaceFilePath(path)) return false;
  const [id] = path.split("/", 1);
  const project = session.projects.find(item => item.id === id);
  return !project || project.myRole === "NONE" || !!session.recovery?.some(({previous}) => previous.id === id);
}

/** 活跃驻留会话定位（getter/action 共用的表语义中枢）；无活跃指针 → null。 */
function activeSessionOf(state: {user?:OnlineUser|null; sessions: Record<string, OnlineSession>; activeWorkspaceId: string | null; activeBaseUrl: string | null }): OnlineSession | null {
  const session = state.activeWorkspaceId !== null ? state.sessions[state.activeWorkspaceId] : undefined;
  if (session?.ownerId && session.ownerId !== state.user?.id) return null;
  return session && (!session.baseUrl || session.baseUrl === state.activeBaseUrl) ? session : null;
}

/** 活跃编辑缓冲定位（任务 4 表语义中枢）：活跃会话的活跃路径槽；无会话/无活跃路径 → null。 */
function activeBufferOf(state: { sessions: Record<string, OnlineSession>; activeWorkspaceId: string | null; activeBaseUrl: string | null }): OnlineEditorBuffer | null {
  const session = activeSessionOf(state);
  if (!session || session.activeEditorPath === null || blockedPath(session, session.activeEditorPath)) return null;
  return session.buffers[session.activeEditorPath] ?? null;
}

export function locateOnlineApi(project: ContractProject, path: string) {
  const segments = path.split("/");
  if (segments[0] !== "collections") return null;
  let container: Pick<ContractProject["collections"][number], "folders" | "apis"> | undefined = project.collections.find(row => row.id === segments[1]);
  const folderIds: string[] = [];
  let index = 2;
  while (segments[index] === "folders" && segments[index + 1]) {
    folderIds.push(segments[index + 1]!);
    container = container?.folders.find(row => row.id === segments[index + 1]); index += 2;
  }
  if (!container || segments[index] !== "apis" || segments[index + 2] !== "api.yaml" || segments.length !== index + 3) return null;
  const assetIndex = container.apis.findIndex(row => row.contract.id === segments[index + 1]);
  return assetIndex < 0 ? null : { target: { collectionId: segments[1]!, folderIds, apiId: segments[index + 1]! }, asset: container.apis[assetIndex]! };
}

type DirectoryMove = Extract<DirectoryChange, { kind: "move" }>;

export function movedApiPath(path: string, move: DirectoryMove): string | undefined {
  const container = (ids: string) => "collections/" + ids.split("/").join("/folders/");
  if (move.parents) {
    for (const [i,parent] of move.parents.entries()) {
      const next = movedApiPath(path,{...move,parent,parents:undefined,ids:[move.ids[i]!]});
      if (next) return next;
    }
    return;
  }
  const source = container(move.parent);
  if (!path.startsWith(source + "/")) return;
  const suffix = path.slice(source.length + 1);
  const [kind, id] = suffix.split("/", 2);
  if (kind !== (move.type === "api" ? "apis" : "folders") || !id || !move.ids.includes(id)) return;
  return container(move.target) + "/" + suffix;
}

/**
 * 在线 store 工厂（M3-B 任务 2）：服务器档案（增删改 + localStorage 持久化）+ 登录态 +
 * 登录/注册/登出 + init/resume 恢复链路（裁定 A）。接受依赖注入（api + storage，测试传
 * 新实例即天然隔离）；每次工厂调用绑定独立 Pinia 实例。组件内零工厂调用：实例由 App
 * 组合根创建后经 props 下传（TopBar/OnlineLoginDialog）。
 *
 * 状态契约：登录失败 → error 上屏且**不清旧登录态**（plan 任务 2 步骤 1③）；登出只清
 * 登录态，服务器档案保留（裁定 C：档案与登录态分离）；档案激活（新增/切换）即对目标
 * 服务器 resume（裁定 A），恢复成功静默进入登录态、失败保持登出态。
 */
export function createOnlineStore(deps: {
  api: ApiccApi;
  storage?: Storage;
  confirmNewSubmission?: (runId: string) => boolean;
  residentProjects?: (session: OnlineSession) => string[];
}) {
  const api = deps.api;
  const storage = deps.storage ?? localStorage;
  const execution = createOnlineExecutionStore(api, {
    storage, confirmNewSubmission: deps.confirmNewSubmission,
    recheckRole: async (context, isCurrent): Promise<boolean> => {
      const active = store.executionContext(context.scope.projectId);
      if (!active || !sameProjectSaveValue(active, context) || store.sessionLocked) return false;
      return store.refreshTreeView(true, isCurrent);
    },
  });
  const formalBaselines = new WeakMap<OnlineEditorBuffer, { context: OnlineExecutionContext; version: string; project: ContractProject }>();
  const schedules = createOnlineSchedulesStore(api);
  watch(() => [execution.context, execution.visible] as const, ([context, visible]) => schedules.activate(context, visible), { flush: 'sync' });
  // Renderer results belong to the authentication attempt that selected their target.
  let authenticationGeneration = 0;
  let resumeFlight: {generation:number; baseUrl:string; request:Promise<void>} | undefined;
  let listFlight: {generation:number; request:Promise<void>} | undefined;
  let workspaceGeneration = 0;
  let directoryTreeGeneration = 0;
  function residentIds(session: OnlineSession) {
    const ids = new Set(deps.residentProjects?.(session) ?? []);
    for (const path of Object.keys(session.buffers)) {
      const [id] = path.split("/", 1);
      if (id && !isWorkspaceFilePath(path)) ids.add(id);
    }
    return ids;
  }
  // Only an open tab or retained editor owns an earlier scope. A directory
  // listing alone cannot pin an unopened project to an old group or role.
  function checkProjectAccess(session: OnlineSession, projects: OnlineTreeProject[], unavailable = false) {
    type Recovery = NonNullable<OnlineSession["recovery"]>;
    const previous = new Map<string, Recovery[number]["previous"]>(session.projects.map(row => [row.id, row]));
    for (const row of session.recovery ?? []) previous.set(row.previous.id, row.previous);
    const latest = new Map(projects.map(row => [row.id, row]));
    const blocked: Recovery = [];
    for (const id of residentIds(session)) {
      const before = previous.get(id);
      const after = latest.get(id);
      if (unavailable || !before?.myRole || before.myRole === "NONE") blocked.push({ previous:before ?? {id}, reason:"unverified" });
      else if (!after || after.myRole === "NONE" || (after.myRole === "VIEWER" && before.myRole !== "VIEWER"))
        blocked.push({ previous:before, reason:"access" });
      else if (after.groupId !== before.groupId) blocked.push({ previous:before, reason:"moved" });
    }
    return blocked;
  }
  function captureMigration(store: { activeWorkspaceId: string | null; activeBaseUrl: string | null; sessions: Record<string, OnlineSession> }) {
    const { activeWorkspaceId: workspaceId, activeBaseUrl } = store;
    if (workspaceId === null) return null;
    const generation = authenticationGeneration;
    const session = store.sessions[workspaceId];
    const isCurrent = () => authenticationGeneration === generation && store.activeBaseUrl === activeBaseUrl
      && store.activeWorkspaceId === workspaceId && store.sessions[workspaceId] === session;
    return { workspaceId, owner: identity(session), isCurrent };
  }
  const store = defineStore("online", {
    state: () => ({
      /** 服务器档案（url + 昵称，多档案并存）。 */
      profiles: [] as OnlineServerProfile[],
      /** 当前激活（登录/恢复的目标）服务器；null = 未选。 */
      activeBaseUrl: null as string | null,
      /** 登录用户（登录态核心）；null = 未登录。 */
      user: null as OnlineUser | null,
      /** 登录结果的服务端过期时间（ISO）；resume 恢复时无存档字段，保持空串。 */
      expiresAt: "",
      loggedIn: false,
      lockedOwners: {} as Record<string,string>,
      /** resume 验活在途（启动/切档案时 UI 可指示）。 */
      restoring: false,
      resumeRetry: false,
      /** 提交在途（登录/注册按钮 loading 与防重复提交）。 */
      submitting: false,
      /** api 失败文案（登录/注册/登出/恢复共享一条错误通道；组件上屏）。 */
      activationIssue: null as string | null,
      error: null as string | null,
      /** 在线工作区列表（refreshWorkspaces 产出；列表 UI 归任务 3）。 */
      workspaces: [] as OnlineWorkspaceSummary[],
      /** 登录/配置对话框显隐（TopBar 打开、对话框关闭双向读写）。 */
      dialogOpen: false,

      // —— 任务 3：在线工作区浏览/编辑/迁移（裁定 A–E）；计划 C 任务 2 会话表化 ——
      // The active table is a view for exactly one principal. Hidden editors must
      // never be reachable by a bare numerical workspace ID from another server.
      parked: new Map<string,OnlineSession>(),
      lastWorkspace: new Map<string,string>(),
      sessions: {} as Record<string, OnlineSession>,
      /** 活跃在线工作区 id；null = 无活跃（在线树/编辑面走本地上下文）。切换只由 activateWorkspace 显式驱动。 */
      activeWorkspaceId: null as string | null,
      /** 保存与冲突（裁定 C：409 → conflict 状态驱动冲突对话框）。 */
      saving: false,
      savingTarget:null as {workspaceId:string;projectId:string;baseUrl?:string;ownerId?:string}|null,
      /** 迁移（裁定 D）：单活动护栏 + 分批进度 + 结果清单。 */
      migrating: false,
      migrationProgress: "",
      migrationResult: null as MigrationResult | null,
      migrateDialogOpen: false,
    }),
    getters: {
      hasActiveProfile(state): boolean {
        return state.activeBaseUrl !== null
          && OnlineBaseUrlSchema.safeParse(state.activeBaseUrl).success
          && state.profiles.some(profile => profile.baseUrl === state.activeBaseUrl);
      },
      execution: () => execution,
      schedules: () => schedules,
      /** 激活档案显示名：昵称为空回退 baseUrl（顶栏/对话框统一出口）。 */
      sessionLocked(state): boolean {
        return !!(state.activeBaseUrl && state.lockedOwners[state.activeBaseUrl]);
      },
      activeName(state): string {
        const profile = state.profiles.find((p) => p.baseUrl === state.activeBaseUrl);
        if (!profile) return state.activeBaseUrl ?? "";
        return profile.name || profile.baseUrl;
      },

      /**
       * 兼容面（计划 C 任务 2：TopBar/视图层零改动）：以下扁平 getter 全部转发活跃驻留
       * 会话的**活跃路径槽**（任务 4 缓冲表化）——activeWorkspace/onlineTree/projects
       * （工作区上下文）与编辑缓冲八字段（editorPath/editorKind/editorApi/editorRaw/
       * editorProblems/editorVersion/editorSnapshot/editorLoading）。无活跃会话/无活跃
       * 路径时回落到旧单槽「空态」形状。
       */
      activeWorkspace(state): OnlineSession["workspace"] | null {
        return activeSessionOf(state)?.workspace ?? null;
      },
      onlineTree(state): TreeNodeDTO | null {
        return activeSessionOf(state)?.tree ?? null;
      },
      projects(state): OnlineTreeProject[] {
        return activeSessionOf(state)?.projects ?? [];
      },
      conflict(state): OnlineVersionConflict | null {
        return activeBufferOf(state)?.conflict ?? null;
      },
      conflictReloadFailed(state): boolean {
        return !!activeBufferOf(state)?.conflictReloadFailed;
      },
      editorPath(state): string | null {
        return activeBufferOf(state)?.path ?? null;
      },
      editorKind(state): "api" | "file" | null {
        return activeBufferOf(state)?.kind ?? null;
      },
      editorApi(state): ApiAsset | null {
        return activeBufferOf(state)?.api ?? null;
      },
      // Test saves cases through a separate editor. Review those confirmed cases
      // without adopting other project edits or changing the resident request tab.
      editorImpactSession(state) {
        const buffer = activeBufferOf(state), context = execution.context, view = execution.view;
        if (!buffer?.api || !buffer.path || !buffer.snapshot || view?.assets.format !== "contract-files-v1"
          || !context || context.scope.workspaceId !== state.activeWorkspaceId || !buffer.path.startsWith(context.scope.projectId + "/")) return buffer;
        const captured = formalBaselines.get(buffer), project = execution.confirmedProject();
        // A newly opened tab may already use a newer, not yet applied project view.
        if (!project || !captured || captured.project.id !== project.id || !sameProjectSaveValue(captured.context, context)
          || BigInt(captured.version) > BigInt(view.assets.version)) return buffer;
        const current = locateOnlineApi(project, buffer.path.slice(context.scope.projectId.length + 1))?.asset;
        const original = JSON.parse(buffer.snapshot) as ApiAsset;
        if (!current || current.contract.id !== original.contract.id || current.contract.id !== buffer.api.contract.id
          || !sameProjectSaveValue(original.cases, buffer.api.cases)) return buffer;
        return { version: buffer.version, sourceApiRevision: view.assets.manifestHash,
          snapshot: JSON.stringify({ ...original, cases: current.cases }), api: { ...buffer.api, cases: current.cases } };
      },
      editorRaw(state): string {
        return activeBufferOf(state)?.raw ?? "";
      },
      editorProblems(state): string[] {
        return activeBufferOf(state)?.problems ?? [];
      },
      editorVersion(state): number {
        return activeBufferOf(state)?.version ?? 0;
      },
      editorSnapshot(state): string {
        return activeBufferOf(state)?.snapshot ?? "";
      },
      editorLoading(state): boolean {
        return activeBufferOf(state)?.loading ?? false;
      },
      editorRemoved(state): boolean {
        return !!activeBufferOf(state)?.removed;
      },

      /**
       * 在线编辑缓冲 dirty（快照比对，先例同本地 editor store）——按活跃会话活跃槽判定。
       */
      editorDirty(state): boolean {
        const buffer = activeBufferOf(state);
        return buffer !== null && buffer.api !== null && (JSON.stringify(buffer.api) !== buffer.snapshot || hasAssetControlDrafts(buffer) || hasAssetBodyEdits(buffer.api));
      },

      /**
       * 可写判定（裁定 B：VIEWER 只读 vs EDITOR 可编辑）：工作区 VIEWER 恒只读；
       * 项目级 ACL 覆盖按 path 首段项目 id 定位文件所属项目（path 实体化修订 2026-09-08：
       * 内容 path = `<projectId>/...`，服务端不再回 projects[].path 目录路径）；
       * VIEWER/NONE 时该项目子树只读；工作区根配置对齐
       * 服务端 ADMIN+ 守卫（计划 C 任务 4 / B-任务 7 遗留④）：仅 ADMIN/OWNER 可编辑，
       * 否则 EDITOR 编辑推送必中途 403。按活跃会话的工作区角色与项目清单判定。
       */
      canEdit(state): (path: string | null) => boolean {
        return (path: string | null): boolean => {
          const session = activeSessionOf(state);
          if (!session || !path || blockedPath(session, path)) return false;
          const buffer = session.buffers[path];
          if (buffer?.kind === "api" && (buffer.removed || buffer.loading || buffer.problems.length > 0)) return false;
          if (isWorkspaceFilePath(path)) {
            return session.workspace.myRole === "ADMIN" || session.workspace.myRole === "OWNER";
          }
          const project = session.projects.find((p) => path === p.id || path.startsWith(`${p.id}/`));
          if (execution.recheckingAccess && execution.context?.scope.projectId === project?.id) return false;
          return !!project && project.myRole !== "VIEWER" && project.myRole !== "NONE";
        };
      },
    },
    actions: {
      sessionFor(ref: SessionRef): OnlineSession | undefined {
        const live = this.sessions[ref.workspaceId];
        const url = ref.baseUrl ? endpoint(ref.baseUrl) : undefined;
        if (ref.baseUrl && !url) return;
        if (live && (!url || live.baseUrl === url) && (!ref.ownerId || ref.ownerId === live.ownerId)) return live;
        if (url && ref.ownerId) return this.parked.get(onlineWorkspaceKey(url,ref.ownerId,ref.workspaceId));
      },
      parkWorkspaces():void {
        for (const ws of Object.values(this.sessions)) {
          if (!ws.baseUrl || !ws.ownerId) continue;
          this.parked.set(onlineWorkspaceKey(ws.baseUrl,ws.ownerId,ws.workspace.id),ws);
          if (ws.workspace.id===this.activeWorkspaceId) this.lastWorkspace.set(JSON.stringify([ws.baseUrl,ws.ownerId]),ws.workspace.id);
        }
        this.activeWorkspaceId=null;
        this.sessions={};
        this.migrationResult=null;
        this.migrationProgress="";
        this.migrateDialogOpen=false;
      },
      restorePrincipal(baseUrl:string, userId:string):void {
        if (Object.values(this.sessions).some(row=>row.ownerId && (row.ownerId!==userId || row.baseUrl!==baseUrl))) this.parkWorkspaces();
        for (const [key,ws] of this.parked) {
          if (ws.baseUrl!==baseUrl || ws.ownerId!==userId) continue;
          this.sessions[ws.workspace.id]=ws;
          this.parked.delete(key);
        }
        const previous=this.lastWorkspace.get(JSON.stringify([baseUrl,userId]));
        if (previous && this.sessions[previous] && !this.activeWorkspaceId) this.activeWorkspaceId=previous;
      },
      async connectionStatus(baseUrl:string):Promise<OnlineConnectionStatus> {
        return api.onlineConnection({action:"status",baseUrl:normalizeOnlineBaseUrl(baseUrl)});
      },
      async testConnection(baseUrl:string):Promise<OnlineConnectionStatus> {
        return api.onlineConnection({action:"test",baseUrl:normalizeOnlineBaseUrl(baseUrl)});
      },
      async ensureServer(url:string):Promise<boolean> {
        const baseUrl=endpoint(url);
        if (!baseUrl || !this.profiles.some(p=>p.baseUrl===baseUrl)) return false;
        if (baseUrl!==this.activeBaseUrl) this.chooseServer(baseUrl);
        else if (this.loggedIn && this.user && !this.sessionLocked) {
          if (!/online-not-signed-in/.test(this.error ?? "")) return true;
          this.parkWorkspaces();
          this.clearLoginState(true);
        }
        if (!this.submitting && !this.sessionLocked) await this.resume(baseUrl);
        return this.activeBaseUrl===baseUrl && this.loggedIn && !!this.user && !this.sessionLocked;
      },
      chooseServer(baseUrl:string) {
        authenticationGeneration++;
        this.submitting=this.restoring=false;
        this.parkWorkspaces();
        this.clearLoginState(true);
        this.activeBaseUrl=baseUrl;
        this.error=null;
        this.persistProfiles();
      },
      async prepareWorkspace(ref:SessionRef, projectId:string, current:()=>boolean, interactive=false):Promise<boolean> {
        if (!ref.baseUrl || !ref.ownerId || !current()) return false;
        const baseUrl=endpoint(ref.baseUrl);
        if (!baseUrl || !this.profiles.some(profile=>profile.baseUrl===baseUrl)) return false;
        this.activationIssue=null;
        const previous=activeSessionOf(this);
        let ready=await this.ensureServer(baseUrl);
        if (!current() || this.activeBaseUrl!==baseUrl) return false;
        // Only a deliberate tab click may ask for credentials. Startup and a
        // failed network probe must not force authentication for every tab.
        if (!ready && interactive && !this.resumeRetry && !this.submitting) {
          this.openConnectionAccount(baseUrl,true);
          await new Promise<void>(resolve=>{
            const stop=watch(()=>[this.dialogOpen,this.activeBaseUrl,current()] as const,
              ([open,url,valid])=>{ if (!open || url!==baseUrl || !valid) {stop();resolve();} },{flush:"post"});
          });
          if (!current() || this.activeBaseUrl!==baseUrl) return false;
          ready=this.loggedIn && !this.sessionLocked;
        }
        if (ready && await this.checkWorkspaceTarget(ref,baseUrl,projectId,current)) return true;
        if (!current() || this.activeBaseUrl!==baseUrl) return false;
        const problem=this.error ?? (this.resumeRetry ? "online-recheck-failed" : "online-not-signed-in");
        // The selected tab has not changed. Restore its verified principal and
        // live tree too, otherwise the tab would look active but lose its editor.
        if (previous?.baseUrl && previous.ownerId && previous.baseUrl!==baseUrl &&
            await this.ensureServer(previous.baseUrl) && current() && this.user?.id===previous.ownerId) {
          await this.refreshWorkspaces();
          if (current() && this.activeBaseUrl===previous.baseUrl && this.user?.id===previous.ownerId) {
            const ws=this.workspaces.find(row=>row.id===previous.workspace.id);
            if (ws && !this.error) await this.openWorkspace(ws);
            else if (this.sessions[previous.workspace.id]) this.sessions[previous.workspace.id]!.workspaceUnverified=true;
          }
        }
        if (current()) this.activationIssue=problem;
        return false;
      },
      async checkWorkspaceTarget(ref:SessionRef, baseUrl:string, projectId:string, current:()=>boolean):Promise<boolean> {
        if (this.user?.id!==ref.ownerId || this.activeBaseUrl!==baseUrl) {
          if(current())this.error="online-owner-mismatch";
          return false;
        }
        const generation=authenticationGeneration;
        const still=()=>current() && generation===authenticationGeneration && this.activeBaseUrl===baseUrl && this.user?.id===ref.ownerId;
        // A parked tree may predate a role or group change. Verify the original
        // identity and its latest read permission before the editor is revealed.
        await this.refreshWorkspaces();
        if (!still() || this.error) return false;
        const ws=this.workspaces.find(item=>item.id===ref.workspaceId);
        if (!ws) { this.error="online-workspace-session-missing";return false; }
        await this.openWorkspace(ws);
        if (!still() || this.error) return false;
        const session=this.sessions[ws.id];
        return this.activeWorkspaceId===ws.id && !!session && !blockedPath(session,projectId);
      },
      executionContext(projectId: string | null) {
        const session = activeSessionOf(this);
        if (session?.ownerId && session.ownerId !== this.user?.id) return null;
        if (!session || !projectId || blockedPath(session, projectId)) return null;
        const row = this.projects.find(project => project.id === projectId);
        const parsed = OnlineExecutionContextSchema.safeParse({ serverId: this.activeBaseUrl ? `${this.activeBaseUrl.replace(/\/$/, '')}/api/v1` : '', ownerId: this.user?.id, scope: { workspaceId: this.activeWorkspaceId, groupId: row?.groupId, projectId: row?.id } });
        return (this.loggedIn || this.sessionLocked) && parsed.success ? parsed.data : null;
      },
      canWriteDirectory(context: OnlineExecutionContext | null): boolean {
        if (!context || execution.recheckingAccess || JSON.stringify(this.executionContext(context.scope.projectId)) !== JSON.stringify(context)) return false;
        const project = this.projects.find(row => row.id === context.scope.projectId && row.groupId === context.scope.groupId);
        return !!project && (project.myRole === "EDITOR" || project.myRole === "ADMIN" || project.myRole === "OWNER");
      },
      appliedProjectTree(context: OnlineExecutionContext) {
        const view = execution.view;
        const row = this.projects.find(project => project.id === context.scope.projectId && project.groupId === context.scope.groupId);
        if (!row || !view || !execution.project || JSON.stringify(execution.context) !== JSON.stringify(context)) return null;
        const files = execution.directoryFiles.map(file => ({ ...file, path: `${row.id}/${file.path}`, version: Number(file.version) }));
        return onlineProjectTree(onlineTreeToDto({ workspaceId: context.scope.workspaceId, rootVersion: 0, projects: [row], files }), row.id);
      },
      directoryCopyDraft(path: string): ApiAsset | null | undefined {
        const context = execution.context, buffer = activeSessionOf(this)?.buffers[path];
        if (!context || !path.startsWith(`${context.scope.projectId}/`) || !this.canWriteDirectory(context)
          || !buffer?.api || !buffer.snapshot) return;
        // An invalid control can be the only edit. Do not auto-duplicate the last valid model.
        if (buffer.removed || invalidApiControlDrafts(buffer, buffer.api.contract.request.protocol)) return null;
        if (JSON.stringify(buffer.api) === buffer.snapshot) return;
        const project = execution.confirmedProject(), captured = formalBaselines.get(buffer);
        if (!project || !captured || captured.project.id !== project.id || !sameProjectSaveValue(captured.context, context)) return;
        const source = locateOnlineApi(project, path.slice(context.scope.projectId.length + 1));
        const baseline = JSON.parse(buffer.snapshot) as ApiAsset;
        if (!source || source.target.apiId !== buffer.api.contract.id || baseline.contract.id !== source.target.apiId) return;
        // The Test view can save cases independently while this request tab stays open.
        return rebaseOnlineApiDraft(project, source.target, baseline, buffer.api);
      },
      refreshAppliedProjectTree(move?: DirectoryMove): void {
        const session = activeSessionOf(this), context = execution.context, view = execution.view;
        const project = execution.confirmedProject();
        if (!session || !context || !project || !view || !this.executionContext(context.scope.projectId)) return;
        const prefix = `${context.scope.projectId}/`;
        for (const [path, buffer] of Object.entries(session.buffers)) {
          if (!path.startsWith(prefix) || buffer.loading || buffer.removed) continue;
          const relative = path.slice(prefix.length), file = view.assets.files.find(row => row.path === relative);
          const destination = locateOnlineApi(project, relative);
          const dirty = buffer.kind === "api" && hasOnlineEditorDrafts(buffer);
          // Only a confirmed move may take a tab's private inputs to a different path.
          if (move && !file && !destination && buffer.kind === "api" && buffer.api) {
            const next = movedApiPath(relative, move);
            const baseline = formalBaselines.get(buffer);
            if (next && !session.buffers[prefix + next] && baseline?.project.id === project.id && sameProjectSaveValue(baseline.context, context)) {
              const previous = locateOnlineApi(baseline.project, relative);
              const moved = locateOnlineApi(project, next);
              const saved = view.assets.files.find(row => row.path === next);
              if (saved && moved && previous?.target.apiId === buffer.api.contract.id && moved.target.apiId === previous.target.apiId
                && (!dirty || sameProjectSaveValue(previous.asset, moved.asset))) {
                buffer.path = prefix + next;
                buffer.version = Number(saved.version);
                buffer.raw = saved.content;
                if (!dirty) {
                  buffer.snapshot = JSON.stringify(moved.asset);
                  buffer.api = JSON.parse(buffer.snapshot) as ApiAsset;
                }
                formalBaselines.set(buffer, { project, context, version: view.assets.version });
                session.buffers[buffer.path] = buffer;
                if (session.activeEditorPath === path) session.activeEditorPath = buffer.path;
                delete session.buffers[path];
                continue;
              }
            }
          }
          if (dirty) {
            if (!destination) buffer.removed = true;
            continue;
          }
          if (!file || buffer.kind === "api" && !destination) {
            delete session.buffers[path];
            if (session.activeEditorPath === path) session.activeEditorPath = null;
            continue;
          }
          buffer.version = Number(file.version); buffer.raw = file.content;
          if (buffer.kind === "api" && destination) {
            delete buffer.protocolBaseline;
            delete buffer.inactiveProtocols;
            buffer.snapshot = JSON.stringify(destination.asset);
            buffer.api = JSON.parse(buffer.snapshot) as ApiAsset;
            formalBaselines.set(buffer, { project, context, version: view.assets.version });
          }
        }
      },
      removeUnavailableProject(workspaceId: string, projectId: string): void {
        const session = this.sessions[workspaceId];
        if (!session) return;
        const remaining = session.projects.filter(project => project.id !== projectId);
        // Preserve the original identity before removing a no-longer-visible row.
        const affected = checkProjectAccess(session, remaining).filter(row => row.previous.id === projectId);
        session.recovery = [...(session.recovery ?? []).filter(row => row.previous.id !== projectId), ...affected];
        session.projects = remaining;
      },
      parkUnavailableProject(): void {
        const session = activeSessionOf(this), context = execution.context;
        if (session && context && session.activeEditorPath?.startsWith(`${context.scope.projectId}/`)) session.activeEditorPath = null;
      },

      async writeDirectory(input: OnlineDirectoryWrite) {
        if (!this.canWriteDirectory(input.context) || !execution.visible || JSON.stringify(execution.context) !== JSON.stringify(input.context)) {
          throw new Error("online-directory-write-forbidden");
        }
        const scope = captureMigration(this);
        const inProject = () => scope?.isCurrent() && execution.visible && JSON.stringify(execution.context) === JSON.stringify(input.context);
        const result = OnlineDirectoryResultSchema.parse(await api.onlineExecution(input));
        if (inProject() && result.view) execution.receiveDirectoryWrite(input, result);
        if (result.status === "saved" && scope?.isCurrent()) {
          const refreshed = await this.refreshTreeView();
          return { result, refreshed, current: inProject() === true };
        }
        return { result, refreshed: false, current: inProject() === true };
      },

      openCreatedDirectoryApi(context: OnlineExecutionContext, path: string): void {
        const session = activeSessionOf(this);
        const view = execution.view;
        const project = execution.confirmedProject();
        if (!session || !view || !project || JSON.stringify(execution.context) !== JSON.stringify(context)
          || JSON.stringify(this.executionContext(context.scope.projectId)) !== JSON.stringify(context)) return;
        const asset = locateOnlineApi(project, path)?.asset;
        const file = execution.directoryFiles.find(row => row.path === path);
        const fullPath = `${context.scope.projectId}/${path}`;
        if (!asset || !file) return;
        if (!session.buffers[fullPath]) session.buffers[fullPath] = { path: fullPath, kind: "api", api: JSON.parse(JSON.stringify(asset)),
          raw: file.content, problems: [], version: Number(file.version), snapshot: JSON.stringify(asset), loading: false };
        formalBaselines.set(session.buffers[fullPath]!, { context, version: view.assets.version, project });
        session.activeEditorPath = fullPath;
      },
      persistProfiles(): void {
        writePersisted(storage, { active: this.activeBaseUrl, servers: this.profiles.map((p) => ({ ...p })) });
      },

      expireSession(event:{baseUrl:string;userId:string}): void {
        if (this.activeBaseUrl!==event.baseUrl) {
          if ([...this.parked.values()].some(ws=>ws.baseUrl===event.baseUrl && ws.ownerId===event.userId)) {
            this.lockedOwners[event.baseUrl]=event.userId;
            schedules.invalidateSession(event.baseUrl+"/api/v1",event.userId);
          }
          return;
        }
        if (!this.loggedIn || this.user?.id !== event.userId || this.sessionLocked) return;
        authenticationGeneration++;
        this.lockedOwners[event.baseUrl] = event.userId;
        this.loggedIn = this.submitting = this.restoring = this.resumeRetry = false;
        this.error = null;
        this.workspaces = [];
        execution.invalidateStressConfirmation();
        execution.invalidateMaterialAccess();
        schedules.invalidateSession(event.baseUrl.replace(/\/$/, '') + '/api/v1', event.userId);
        this.dialogOpen = true;
      },

      /** 本地登录态清空（不动档案）。 */
      clearLoginState(preserveDrafts = false): void {
        schedules.clearEditorDrafts(preserveDrafts);
        this.user = null;
        this.expiresAt = "";
        this.loggedIn = false;
        this.resumeRetry = false;
        this.workspaces = [];
      },

      /** Dismissing authentication abandons renderer results, never moves or revokes saved tokens. */
      dismissAuthentication(): void {
        authenticationGeneration++;
        this.submitting = false;
        this.restoring = false;
        this.error = null;
      },

      /**
       * 启动装配（App 组合根 onMounted 调用，void 之）：载入档案并对激活档案尝试恢复
       * 登录态。全程不抛（存储损坏降级空白、resume 失败返回登出态）。
       */
      async init(preferred?:string): Promise<void> {
        const persisted = readPersisted(storage);
        this.profiles = persisted.servers;
        this.activeBaseUrl = preferred && this.profiles.some(p=>p.baseUrl===preferred) ? preferred : persisted.active;
        if (this.activeBaseUrl) await this.resume(this.activeBaseUrl);
      },

      /** 只接受最后一次目标连接的验活结果。 */
      async resume(baseUrl: string): Promise<void> {
        if (this.lockedOwners[baseUrl] || this.activeBaseUrl!==baseUrl || !endpoint(baseUrl)) return;
        if (resumeFlight?.baseUrl===baseUrl && resumeFlight.generation===authenticationGeneration) return resumeFlight.request;
        const generation=++authenticationGeneration;
        const request=this.resumeIdentity(baseUrl,generation);
        resumeFlight={baseUrl,generation,request};
        try { await request; } finally { if (resumeFlight?.generation===generation) resumeFlight=undefined; }
      },
      async resumeIdentity(baseUrl:string,generation:number):Promise<void> {
        this.restoring = true;
        this.submitting = false;
        try {
          const out = await api.onlineResume({ baseUrl });
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.resumeRetry = false;
          if (out.outcome === "restored") {
            this.restorePrincipal(baseUrl,out.user.id);
            this.user = out.user;
            this.loggedIn = true;
            this.error = null;
          } else {
            this.clearLoginState(true);
            this.resumeRetry = out.outcome === "retry";
            this.error = null;
          }
        } catch {
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.clearLoginState(true);
          this.resumeRetry = true;
        } finally {
          if (generation === authenticationGeneration) this.restoring = false;
        }
      },

      /**
       * 新增或更新档案（同 baseUrl = 改昵称）并激活；url 形态 store 侧再守一次。
       * 换目标（含首次保存）与 setActive 同口径（审查重要 2）：清旧登录态（防止旧服务器的
       * user 以新档案名呈现的假登录态）并对新目标 resume 验活；同 baseUrl 改昵称不动登录态。
       */
      addProfile(baseUrl: string, name: string): boolean {
        const parsed = OnlineBaseUrlSchema.safeParse(baseUrl.trim());
        if (!parsed.success) return false;
        const url = endpoint(parsed.data);
        if(!url) return false;
        const switched = this.activeBaseUrl !== url;
        const existing = this.profiles.find((p) => p.baseUrl === url);
        if (existing) existing.name = name.trim();
        else this.profiles.push({ baseUrl: url, name: name.trim() });
        if (switched) this.setActive(url);
        else this.persistProfiles();
        return true;
      },

      /** Edit in place; URL equivalence is only for comparison, never a token-key migration. */
      updateProfile(originalBaseUrl: string, baseUrl: string, name: string): "updated" | "duplicate" | "invalid" {
        const parsed = OnlineBaseUrlSchema.safeParse(baseUrl.trim());
        const index = this.profiles.findIndex(profile => profile.baseUrl === originalBaseUrl);
        if (!parsed.success || index < 0) return "invalid";
        if (!endpoint(parsed.data)) return "invalid";
        const equivalent = (url:string) => endpoint(url) || url;
        const changed = equivalent(originalBaseUrl) !== equivalent(parsed.data);
        if (changed && this.profiles.some((profile, other) => other !== index && equivalent(profile.baseUrl) === equivalent(parsed.data))) return "duplicate";
        const url = changed ? endpoint(parsed.data) : originalBaseUrl;
        this.profiles[index] = { baseUrl: url, name: name.trim() };
        if (changed) {
          this.releaseConnection(originalBaseUrl);
          if (this.activeBaseUrl === originalBaseUrl) this.setActive(url);
        }
        this.persistProfiles();
        return "updated";
      },

      /**
       * 删除档案；若删除的是当前登录目标：尽力吊销服务端 token + 清本地登录态（档案与
       * 登录态分离的反向操作）。吊销失败静默（网络断时本地态已清，token 30 天自然过期）。
       */
      releaseConnection(baseUrl:string, userId?:string):void {
        for (const [key,session] of this.parked) {
          if (session.baseUrl===baseUrl && (!userId || session.ownerId===userId)) this.parked.delete(key);
        }
        for (const key of this.lastWorkspace.keys()) {
          const [url,owner]=JSON.parse(key);
          if(url===baseUrl && (!userId || owner===userId)) this.lastWorkspace.delete(key);
        }
        if(!userId || this.lockedOwners[baseUrl]===userId) delete this.lockedOwners[baseUrl];
        if(this.activeBaseUrl===baseUrl) {this.activeWorkspaceId=null;this.sessions={};}
      },
      removeProfile(baseUrl: string, revoked=false): void {
        const index = this.profiles.findIndex((p) => p.baseUrl === baseUrl);
        if (index < 0) return;
        this.profiles.splice(index, 1);
        this.releaseConnection(baseUrl);
        if (this.activeBaseUrl === baseUrl) {
          authenticationGeneration++;
          this.restoring = false;
          this.submitting = false;
          this.activeBaseUrl = null;
          this.error = null;
          if (!revoked && this.loggedIn) {
            api.onlineLogout(this.user?{baseUrl,userId:this.user.id}:undefined).catch(() => undefined);
          }
          this.clearLoginState(true);
        }
        this.persistProfiles();
      },

      /** 切换激活档案：先清本地登录态（旧服务器的登录展示不得挂在目标服务器上），再 resume。 */
      setActive(baseUrl: string): void {
        if (!this.profiles.some((p) => p.baseUrl === baseUrl)) return;
        this.chooseServer(baseUrl);
        void this.resume(baseUrl);
      },

      openConnectionAccount(baseUrl: string, checked = false): void {
        if (!this.profiles.some((profile) => profile.baseUrl === baseUrl)) return;
        if (this.activeBaseUrl !== baseUrl) {
          this.setActive(baseUrl);
        } else if (this.loggedIn && /(?:^|Error: )online-not-signed-in(?:['"])?$/.test(this.error ?? "")) {
          this.clearLoginState(true);
          void this.resume(baseUrl);
        } else if (!checked && !this.loggedIn && !this.restoring && !this.submitting) {
          void this.resume(baseUrl);
        }
        this.dialogOpen = true;
      },

      /** 登录（目标 = 激活档案）：成功 → 登录态上屏；失败 → error 且不清旧态。 */
      async login(username: string, password: string, enterprise=false,provider?:string,otp?:string,remember?:boolean): Promise<void> {
        const baseUrl = this.activeBaseUrl;
        if (!baseUrl || !this.hasActiveProfile || this.submitting) return;
        const generation = ++authenticationGeneration;
        this.submitting = true;
        this.restoring = false;
        this.error = null;
        try {
          const preference = remember === undefined ? {} : {remember};
          const out = await api.onlineLogin(enterprise ? {baseUrl, method:"oidc", ...(provider ? {provider} : {}), ...preference} : { baseUrl, username, password,...(otp?{otp}:{}), ...preference });
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          const owner = this.lockedOwners[baseUrl];
          if (owner) {
            if (owner !== out.user.id) throw new Error("online-owner-mismatch");
            // 只读复核，保持原编辑对象和版本。失权时保留隔离，不自动提交或代替用户放弃。
            this.restorePrincipal(baseUrl, owner);
            const owned = Object.values(this.sessions).filter(row => row.ownerId === owner && row.baseUrl === baseUrl);
            if (owned.length) {
              const accessible = await api.onlineWorkspaceList({baseUrl,userId:owner});
              const reviewed = await Promise.all(owned.map(async session => {
                const ws = accessible.find(item => item.id === session.workspace.id);
                const tree = ws ? await api.onlineTreeGet(ws.id,{baseUrl,userId:owner}).catch(() => null) : null;
                const current = ws && tree?.workspaceId === ws.id ? tree : null;
                const recovery = checkProjectAccess(session, current?.projects ?? [], !!ws && !current);
                return { session, ws, current, recovery };
              }));
              if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
              const scope = execution.visible ? execution.context?.scope : undefined;
              const active = scope && reviewed.find(row => row.session.workspace.id === scope.workspaceId);
              let verified = false;
              if (scope && active?.current && !active.recovery.some(row => row.previous.id === scope.projectId)) {
                const project = active.current.projects.find(row => row.id === scope.projectId);
                if (project && project.groupId === scope.groupId) {
                  verified = await execution.checkForUpdates();
                  if (!verified) active.recovery.push({ previous:project, reason:execution.projectAccessLost ? "access" : "unverified" });
                }
              }
              if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
              for (const { session, ws, current, recovery } of reviewed) {
                if (this.sessions[session.workspace.id] !== session) continue;
                const groups = new Map((session.tree?.source === "online" ? session.tree.children ?? [] : []).filter(item => item.id.startsWith("group:"))
                  .map(item => [item.id.slice(6), item.label]));
                if (ws) session.workspace = {id:ws.id, name:ws.name, myRole:ws.myRole};
                session.recovery = recovery;
                session.workspaceUnverified = !current;
                session.projects = current?.projects ?? [];
                session.tree = current ? onlineTreeToDto(current, session.workspace.name, groups) : null;
              }
              if (verified && execution.context?.scope === scope && execution.visible) {
                // A member can lose metadata access without any change to their role or project.
                await execution.reloadMaterials(true).catch(() => { /* Keep the protected list unavailable. */ });
                if (schedules.recheckOptions && schedules.context && schedules.visible) {
                  await schedules.load(schedules.context);
                }
              }
            }
            if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
            delete this.lockedOwners[baseUrl];
          }
          this.restorePrincipal(baseUrl,out.user.id);
          this.user = out.user;
          this.resumeRetry = false;
          this.expiresAt = out.expiresAt;
          this.loggedIn = true;
          this.dialogOpen = false;
        } catch (e) {
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.error = e instanceof Error ? e.message : String(e);
        } finally {
          if (generation === authenticationGeneration) this.submitting = false;
        }
      },

      /** 注册（不建立登录态）：成功返回 true（组件提示后引导登录）；失败返回 false + error。 */
      async register(input: { username: string; password: string; displayName: string }): Promise<boolean> {
        const baseUrl = this.activeBaseUrl;
        if (!baseUrl || !this.hasActiveProfile || this.submitting) return false;
        const generation = ++authenticationGeneration;
        this.submitting = true;
        this.restoring = false;
        this.error = null;
        try {
          await api.onlineRegister({ baseUrl, ...input });
          return generation === authenticationGeneration && this.activeBaseUrl === baseUrl;
        } catch (e) {
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return false;
          this.error = e instanceof Error ? e.message : String(e);
          return false;
        } finally {
          if (generation === authenticationGeneration) this.submitting = false;
        }
      },

      /**
       * 登出：吊销服务端 token（失败记入 error 不阻断）+ 清本地登录态；档案保留（裁定 C）。
       * 驻留会话全清（计划 C 任务 2：main 侧 online:logout 清会话全表，本地随动全清——
       * 不再逐会话 closeWorkspace，出表即弃各会话编辑缓冲）。
       */
      async logout(): Promise<void> {
        const baseUrl=this.activeBaseUrl;
        const userId=this.user?.id ?? (baseUrl ? this.lockedOwners[baseUrl] : undefined);
        if (!baseUrl || !userId) return;
        const generation = ++authenticationGeneration;
        this.restoring = false;
        this.submitting = false;
        try {
          await api.onlineLogout({baseUrl,userId});
        } catch (e) {
          if (generation === authenticationGeneration) this.error = e instanceof Error ? e.message : String(e);
        }
        if (generation !== authenticationGeneration) return;
        this.releaseConnection(baseUrl,userId);
        this.sessions = {};
        this.activeWorkspaceId = null;
        this.migrationResult = null;
        this.migrationProgress = "";
        this.clearLoginState(true);
      },

      /** 在线工作区列表拉取：失败经 error 通道呈现（列表 UI 保留旧清单）。 */
      async refreshWorkspaces(): Promise<void> {
        const generation = authenticationGeneration;
        if (listFlight?.generation === generation) return listFlight.request;
        const request=this.readWorkspaceList(generation);
        listFlight={generation,request};
        try { await request; } finally { if (listFlight?.generation===generation) listFlight=undefined; }
      },
      async readWorkspaceList(generation:number):Promise<void> {
        const baseUrl = this.activeBaseUrl;
        try {
          const workspaces = await api.onlineWorkspaceList(baseUrl && this.user ? {baseUrl,userId:this.user.id} : undefined);
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.workspaces = workspaces;
          this.error = null;
        } catch (e) {
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.error = e instanceof Error ? e.message : String(e);
        }
      },

      // —— 任务 3：在线工作区浏览/编辑/迁移（裁定 A–E）；计划 C 任务 2 会话表化 ——

      /**
       * 显式清场（任务 4 范围控制保留）：清空活跃会话的**整张**缓冲表 + 活跃指针。
       * selectNode 不再调用它（切接口/选容器只切活跃指针，草稿驻留）；工作区级清场由
       * closeWorkspace/logout 出表释放缓冲表，本动作保留给显式丢弃语义。
       */
      clearEditor(): void {
        const session = activeSessionOf(this);
        if (!session) return;
        session.buffers = {};
        const retained = residentIds(session);
        session.recovery = session.recovery?.filter(row => retained.has(row.previous.id));
        session.activeEditorPath = null;
      },

      /**
       * 打开在线工作区（裁定 A；计划 C 任务 2 表语义）：入表不覆盖——已驻留工作区刷新
       * 树/项目角色并**保留其编辑缓冲表**（任务 4：草稿随会话驻留），其他驻留工作区不受
       * 影响；成功后活跃指针切到该工作区。失败 error 上屏且不入表；若 main 侧活跃指针
       * 已被失败的 open 移走（表非空不回滚，任务 1 口径），显式 activate 归还原活跃——
       * 失败不抢活跃。
       */
      async openWorkspace(ws: OnlineWorkspaceSummary): Promise<void> {
        this.error = null;
        const generation = authenticationGeneration;
        const baseUrl = this.activeBaseUrl;
        const existing = this.sessions[ws.id];
        if ((existing?.baseUrl && existing.baseUrl !== baseUrl) || (existing?.ownerId && existing.ownerId !== this.user?.id)) {
          this.error = "online-workspace-server-conflict";
          return;
        }
        const previousActiveId = this.activeWorkspaceId;
        const intent=++workspaceGeneration;
        const owner=baseUrl && this.user ? {baseUrl,userId:this.user.id} : undefined;
        try {
          const view = await api.onlineWorkspaceOpen({ workspaceId: ws.id, name: ws.name, myRole: ws.myRole, ...owner });
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl || workspaceGeneration!==intent) return;
          if (view.workspaceId !== ws.id) throw Error("online-workspace-server-conflict");
          this.sessions[ws.id] = {
            workspace: { id: ws.id, name: ws.name, myRole: ws.myRole },
            baseUrl: baseUrl ?? undefined,
            ownerId: this.user?.id,
            tree: view.tree,
            projects: view.projects,
            recovery: existing ? checkProjectAccess(existing, view.projects) : [],
            buffers: this.sessions[ws.id]?.buffers ?? {},
            activeEditorPath: this.sessions[ws.id]?.activeEditorPath ?? null,
          };
          this.activeWorkspaceId = ws.id;
          this.migrationResult = null;
        } catch (e) {
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl || intent!==workspaceGeneration) return;
          this.error = e instanceof Error ? e.message : String(e);
          if (previousActiveId !== null && previousActiveId !== ws.id && intent===workspaceGeneration) {
            await api.onlineWorkspaceActivate(previousActiveId,owner).catch(() => undefined);
          }
        }
      },

      /**
       * 显式激活驻留工作区（计划 C 任务 2）：调 IPC activate（main 切活跃指针）成功后
       * 本地指针随动——树/项目/编辑缓冲经兼容面自动换挡。未驻留/未登录：error 上屏且
       * 不切换（失败不抢活跃；任务 3 tabs 激活编排据此标记离线签）。
       */
      async activateWorkspace(workspaceId: string): Promise<void> {
        this.error = null;
        const generation = authenticationGeneration;
        const baseUrl = this.activeBaseUrl;
        const owner = this.sessions[workspaceId]?.baseUrl;
        const ownerId=this.sessions[workspaceId]?.ownerId;
        if ((owner && owner !== baseUrl)||(ownerId&&this.user&&ownerId!==this.user.id)) {
          this.error = "online-workspace-server-conflict";
          return;
        }
        const intent=++workspaceGeneration;
        try {
          await api.onlineWorkspaceActivate(workspaceId,identity(this.sessions[workspaceId]));
          if(intent!==workspaceGeneration)return;
          if (generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.activeWorkspaceId = workspaceId;
        } catch (e) {
          if (intent!==workspaceGeneration || generation !== authenticationGeneration || this.activeBaseUrl !== baseUrl) return;
          this.error = e instanceof Error ? e.message : String(e);
        }
      },

      /**
       * 关闭在线工作区（裁定 E 会话清理）：main 会话出表（带 id 关指定驻留工作区、无参
       * 关活跃）+ 本地出表并弃其编辑缓冲；活跃指针指向被关工作区时置 null（不自动切其他
       * 驻留，切换只由 activateWorkspace 显式驱动）。IPC 失败照常清本地（容错收口）。
       * 仅关的是活跃工作区时复位冲突/迁移展示态（非活跃出表不抢全局 UI 态）。
       */
      async closeWorkspace(workspaceId?: string): Promise<void> {
        const target = workspaceId ?? this.activeWorkspaceId;
        if (target === null) return;
        const session = this.sessions[target];
        try {
          await api.onlineWorkspaceClose({ workspaceId: target, ...identity(session) });
        } catch {
          // main 侧已无会话（或在线未配置）——本地照常清理，不阻断退出
        }
        if (this.sessions[target] !== session) return;
        delete this.sessions[target];
        if (this.activeWorkspaceId === target) {
          this.activeWorkspaceId = null;
          this.migrationResult = null;
          this.migrationProgress = "";
        }
      },

      /** 刷新活跃工作区树视图（推送/迁移后调用；main 侧内容变更（put/batch/delete 成功）已使树缓存失效，此处取到的是新树）。 */
      async refreshTreeView(fresh=false, validVisit: () => boolean = () => true): Promise<boolean> {
        const capture = captureMigration(this);
        if (!capture) return false;
        const { workspaceId, isCurrent } = capture;
        const generation = ++directoryTreeGeneration;
        try {
          const view = await api.onlineTreeView(workspaceId, fresh, capture.owner);
          if (!validVisit() || !isCurrent() || generation !== directoryTreeGeneration) return false;
          const session = this.sessions[workspaceId];
          if (!session) return false;
          session.tree = view.tree;
          session.recovery = checkProjectAccess(session, view.projects);
          session.workspaceUnverified = false;
          session.projects = view.projects;
          return true;
        } catch (e) {
          if (validVisit() && isCurrent() && generation === directoryTreeGeneration) {
            this.error = e instanceof Error ? e.message : String(e);
            const session=this.sessions[workspaceId];
            if (fresh && session) {
              session.recovery = checkProjectAccess(session, [], true);
              session.workspaceUnverified = true;
              session.tree = null;
              session.projects = [];
            }
          }
          return false;
        }
      },

      /**
       * 在线侧树选中（App.onSelect 的在线分支 / tabs 激活编排的项目选中，任务 4 表语义）：
       * api/file → 已驻留路径仅切活跃指针（草稿零扰动，不重拉——重拉会以服务端内容覆盖
       * 草稿；强制重取走 conflictPullOverwrite 的 force 分支），未驻留路径建槽拉取；
       * 容器节点（project 等）→ 活跃指针置空（编辑区空白，旧清场 UX 保留）但缓冲表驻留
       * （切项目签草稿零丢失）。坏数据进 problems 展示原文，禁崩。拉取失败/文件缺失不驻留
       * 空槽（重试可重拉）。
       */
      async selectNode(kind: TreeNodeDTO["kind"], id: string, opts?: { force?: boolean }): Promise<void> {
        const wsId = this.activeWorkspaceId;
        if (wsId === null || (kind !== "api" && kind !== "file")) {
          const pending = wsId !== null ? this.sessions[wsId] : undefined;
          if (pending) {
            pending.activeEditorPath = null;
          }
          return;
        }
        const session = activeSessionOf(this);
        if (!session || blockedPath(session, id)) return;
        const existing = session.buffers[id];
        if (existing && (existing.removed || existing.loading || (existing.path !== null && !opts?.force))) {
          session.activeEditorPath = id; // 已驻留：仅切指针
          return;
        }
        if (!existing) session.buffers[id] = emptyBuffer();
        const slot = session.buffers[id]!;
        const capture = captureMigration(this);
        const ownsSlot = () => this.sessions[wsId] === session && session.buffers[id] === slot && !blockedPath(session, id)
          && (!session.ownerId || session.ownerId === this.user?.id) && (!session.baseUrl || session.baseUrl === this.activeBaseUrl);
        session.activeEditorPath = id;
        // 只有完整读取成功后才能放弃原稿，包括尚未写入模型的输入。
        const acceptFile = () => {
          delete slot.protocolBaseline;
          delete slot.inactiveProtocols;
          clearAssetControlDrafts(slot, "request");
          clearAssetControlDrafts(slot, "responses");
          delete slot.conflict;
          delete slot.conflictReloadFailed;
        };
        slot.loading = true;
        this.error = null;
        try {
          const context = execution.context;
          if (context?.scope.workspaceId === wsId && id.startsWith(`${context.scope.projectId}/`) && execution.visible) {
            if (!slot.path || !execution.view) await execution.checkForUpdates();
            if (!ownsSlot() || JSON.stringify(context) !== JSON.stringify(execution.context)) return;
            if (execution.projectAccessLost || !execution.view) return;
            const model = execution.editorProject(!slot.path);
            const project = model?.project;
            const view = model?.view ?? execution.view;
            if (view?.assets.format === "contract-files-v1") {
              const relative = id.slice(context.scope.projectId.length + 1);
              const file = view.assets.files.find(row => row.path === relative);
              const destination = project && locateOnlineApi(project, relative);
              if (!file || kind === "api" && !destination) {
                if (!slot.path) delete session.buffers[id];
                if (session.activeEditorPath === id && !slot.path) session.activeEditorPath = null;
                return;
              }
              acceptFile();
              slot.path = id; slot.kind = kind; slot.raw = file.content; slot.version = Number(file.version);
              slot.problems = []; slot.snapshot = destination && kind === "api" ? JSON.stringify(destination.asset) : "";
              slot.api = slot.snapshot ? JSON.parse(slot.snapshot) as ApiAsset : null;
              if (project && destination && kind === "api") formalBaselines.set(slot, { context, version: view.assets.version, project });
              return;
            }
          }
          const result = await api.onlineFilesGet({ workspaceId: wsId, paths: [id], ...identity(session) });
          if (!ownsSlot()) return;
          const file = result.files[0];
          if (!file) {
            if (slot.path === null) {
              // 全新空槽即弃：避免「空槽短路」让重试永远拉不到内容
              delete session.buffers[id];
              if (session.activeEditorPath === id) session.activeEditorPath = null;
            }
            if (capture?.isCurrent()) this.error = `文件不在可见清单中: ${id}`;
            return;
          }
          // 冲突覆盖时先校验返回的是原文件的可读接口，失败可原地重试。
          const replacement = slot.conflict && kind === "api"
            ? ApiAssetSchema.parse(parseYaml(file.content)) : undefined;
          if (replacement && (file.path !== id || replacement.contract.id !== slot.api?.contract.id)) {
            this.error = "online-project-unavailable";
            return;
          }
          acceptFile();
          slot.path = file.path;
          slot.version = file.version;
          slot.raw = file.content;
          if (kind === "file") {
            slot.kind = "file";
            slot.api = null;
            slot.problems = [];
            slot.snapshot = "";
            return;
          }
          slot.kind = "api";
          try {
            const parsed = replacement ? { success: true, data: replacement } as const : ApiAssetSchema.safeParse(parseYaml(file.content));
            if (parsed.success) {
              slot.api = parsed.data;
              const projectId = id.split("/", 1)[0] ?? "";
              try {
                const problems = await projectAssetProblems(api, wsId, projectId, parsed.data,identity(session));
                if (!ownsSlot()) return;
                slot.problems = problems;
              } catch (e) {
                if (!ownsSlot()) return;
                slot.problems = [`项目资产上下文读取失败: ${e instanceof Error ? e.message : String(e)}`];
              }
              slot.snapshot = JSON.stringify(parsed.data);
            } else {
              slot.api = null;
              slot.snapshot = "";
              slot.problems = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
            }
          } catch (e) {
            // YAML 语法坏损：同走 problems（不崩，原文可读）
            slot.api = null;
            slot.snapshot = "";
            slot.problems = [e instanceof Error ? e.message : String(e)];
          }
        } catch (e) {
          if (!ownsSlot()) return;
          if (capture?.isCurrent()) this.error = e instanceof Error ? e.message : String(e);
          if (slot.path === null) {
            delete session.buffers[id];
            if (session.activeEditorPath === id) session.activeEditorPath = null;
          }
        } finally {
          slot.loading = false;
        }
      },

      /**
       * 保存在线接口定义（裁定 B）：序列化回 YAML 文本 putFile（baseVersion=当前 version）；
       * 成功 → 版本前移 + 快照复位；409 → conflict 入 store（冲突对话框由组合根渲染）。
       * 写活跃会话的活跃路径槽（计划 C 任务 4）。
       */
      async saveApi(boundaryUpdates?: string[], reviewed?: Pick<OnlineEditorBuffer, "snapshot" | "api"> | null): Promise<void> {
        const wsId = this.activeWorkspaceId;
        const session = activeSessionOf(this);
        const buffer = session && session.activeEditorPath !== null ? session.buffers[session.activeEditorPath] : undefined;
        if (wsId === null || !session || !buffer || this.saving) return;
        // IDs alone never authorize rebasing onto a subsequently accepted case list.
        const review = reviewed && boundaryUpdates?.length ? this.editorImpactSession : null;
        if (reviewed && reviewed !== review) return;
        const apiDef = buffer.api;
        const path = buffer.path;
        if (!apiDef || !path || buffer.loading || buffer.problems.length > 0 || !this.canEdit(path)) return;
        if (addressError(apiDef.contract.request)) return;
        if (invalidApiControlDrafts(buffer, apiDef.contract.request.protocol)) { this.error = "design-invalid-json"; return; }
        const bodyVersion = assetBodyRevision(apiDef);
        const submitted = JSON.stringify(apiDef);
        const capture = captureMigration(this);
        const isCurrent = () => capture?.isCurrent() && session.buffers[path] === buffer;
        const accept = (value: ApiAsset) => {
          buffer.snapshot = JSON.stringify(value);
          if (buffer.api && JSON.stringify(buffer.api) === submitted && bodyVersion === assetBodyRevision(buffer.api)) buffer.api = value;
        };
        this.savingTarget={workspaceId:wsId,projectId:path.split("/")[0]!,baseUrl:session.baseUrl,ownerId:session.ownerId};
        this.saving = true;
        this.error = null;
        try {
          const parsed = ApiAssetSchema.safeParse(review?.api ?? apiDef);
          if (!parsed.success) {
            this.error = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("\n");
            return;
          }
          const storedProject = execution.confirmedProject();
          const context = execution.context;
          const scopeMatches = context?.scope.workspaceId === wsId && path.startsWith(`${context.scope.projectId}/`);
          const captured = formalBaselines.get(buffer);
          if (scopeMatches && (!execution.view || execution.projectAccessLost)) return;
          if (captured || scopeMatches && execution.view?.assets.format === "contract-files-v1") {
            if (!scopeMatches || !context || !storedProject || !this.canWriteDirectory(context) || captured && !sameProjectSaveValue(captured.context, context)) return;
            const project = extendOnlineAssetBaseline(captured?.project ?? storedProject, storedProject, parsed.data);
            const destination = locateOnlineApi(project, path.slice(context.scope.projectId.length + 1));
            if (!destination || destination.asset.contract.id !== parsed.data.contract.id) throw new Error("online-project-unavailable");
            const tabBaseline = JSON.parse(buffer.snapshot) as ApiAsset;
            const baseline = review ? JSON.parse(review.snapshot) as ApiAsset : tabBaseline;
            await execution.saveAssetEdit({ kind: "api", target: destination.target, baseline, submitted: parsed.data,
              ...(boundaryUpdates?.length ? { boundaryUpdates: [...boundaryUpdates] } : {}) },
              project, JSON.stringify(["api", destination.target]), baseline.contract.metadata.name, receipt => {
                if (session.buffers[path] !== buffer || this.user?.id !== context.ownerId || session.baseUrl && this.activeBaseUrl !== session.baseUrl) return;
                const actual=receipt.project&&locateOnlineApi(receipt.project,path.slice(context.scope.projectId.length+1))?.asset;
                if(!actual||!receipt.project)throw new Error('online-project-unavailable');
                const draft=buffer.api;
                if(draft) {
                  // Replay edits against the tab as it was when submitted. The
                  // reviewed cases may never have been part of that tab.
                  const merged=rebaseOnlineApiDraft(receipt.project,destination.target,review ? JSON.parse(submitted) : parsed.data,draft);
                  buffer.api=bodyVersion===assetBodyRevision(draft) ? merged : carryBodyDrafts(draft,merged);
                }
                buffer.snapshot=JSON.stringify(actual);
                formalBaselines.set(buffer, { context, project:acceptOnlineApiBaseline(project,destination.target,actual), version: receipt.assets.version });
              }, captured?.version, (view, conflict) => {
                const remote = view.project;
                const current = () => session.buffers[path] === buffer && session.activeEditorPath === path
                  && this.user?.id === context.ownerId && this.canWriteDirectory(context) && !this.saving
                  && !!buffer.api && sameProjectSaveValue(JSON.parse(buffer.snapshot), tabBaseline);
                if (!remote || !buffer.api || !current()) return;
                const latest = locateOnlineApi(remote, path.slice(context.scope.projectId.length + 1))?.asset;
                const draft = JSON.parse(JSON.stringify(buffer.api)) as ApiAsset;
                const dependency = conflict.reason === "dependency-changed";
                return apiConflictReview({ baseline: tabBaseline, latest, draft, scope: "api", dependency, commit: (next, accepted) => {
                  if (!current() || !buffer.api || !sameProjectSaveValue(buffer.api, draft)) return false;
                  buffer.api = carryBodyDrafts(buffer.api, next);
                  buffer.snapshot = JSON.stringify(accepted);
                  formalBaselines.set(buffer, { context, project: acceptOnlineApiBaseline(dependency ? remote : project, destination.target, accepted),
                    version: view.assets.version });
                  return true;
                } });
              }, buffer);
            return;
          }
          const reviewed = boundaryUpdates?.length ? applyEditedContractChoices(JSON.parse(buffer.snapshot), parsed.data,
            { models: [], components: [] }, boundaryUpdates) : parsed.data;
          const content = stringifyYaml(JSON.parse(JSON.stringify(reviewed)) as Record<string, unknown>);
          const outcome = await api.onlineFilePut({
            ...identity(session),
            workspaceId: wsId,
            path,
            content,
            baseVersion: buffer.version,
          });
          if (!isCurrent()) return;
          if (outcome.outcome === "pushed") {
            delete buffer.conflict;
            buffer.version = outcome.result.version;
            accept(reviewed);
          } else {
            buffer.conflict = outcome.conflict;
            delete buffer.conflictReloadFailed;
          }
        } catch (e) {
          if (isCurrent()) this.error = e instanceof Error ? e.message : String(e);
        } finally {
          this.saving = false;
          this.savingTarget = null;
        }
      },

      /** 仅关闭当前接口的冲突提示，保留草稿。 */
      conflictDiscard(): void {
        const buffer = activeBufferOf(this);
        if (buffer && !buffer.loading) {
          delete buffer.conflict;
          delete buffer.conflictReloadFailed;
        }
      },

      /** 明确选择覆盖才重取冲突文件。请求失败继续保留原稿与冲突。 */
      async conflictPullOverwrite(): Promise<void> {
        const buffer = activeBufferOf(this);
        if (!buffer?.conflict || !buffer.path || buffer.loading || buffer.kind !== "api") return;
        delete buffer.conflictReloadFailed;
        await this.selectNode("api", buffer.path, { force: true });
        if (buffer.conflict) buffer.conflictReloadFailed = true;
      },

      /**
       * 关签驱逐（计划 C 任务 4，不变量 3：关签=项目关闭）：按 `<projectId>/` 前缀驱逐
       * 指定驻留工作区缓冲表的该项目槽；根级配置叶无项目前缀不受
       * 牵连；活跃槽被逐则指针复位 null。指定会话不存在时 no-op。
       */
      evictProjectBuffers(workspaceId: string, projectId: string, ref?:SessionRef): void {
        const session = ref ? this.sessionFor(ref) : this.sessions[workspaceId];
        if (!session) return;
        const prefix = `${projectId}/`;
        for (const path of Object.keys(session.buffers)) {
          if (path.startsWith(prefix)) delete session.buffers[path];
        }
        session.recovery = session.recovery?.filter(row => row.previous.id !== projectId);
        if (session.activeEditorPath !== null && session.buffers[session.activeEditorPath] === undefined) {
          session.activeEditorPath = null;
        }
      },

      /**
       * 迁移-拉取到本地目录（裁定 D + 计划 C 任务 2 映射桥）：getTree（实体寻址）+ groups
       * 清单（groupId → 组名反查）→ `<projectId>/...` 还原本地名称树路径（项目名取
       * tree.projects；孤儿 projectId 退化为实体路径原样落盘并在明细注记；同组同名项目碰撞
       * ——两个实体还原同一条本地路径——后行者计 failed + 冲突注记，不进取数/落盘清单，保
       * 先行者）→ 本地扫描 hash 比对（同 hash 跳过）→ 分批（≤200）按实体路径取内容 → 按
       * 本地名称路径落盘 → 结果清单（明细 path 统一本地名称形态）。单活动护栏：进行中二次
       * 调用直接返回。
       */
      async migratePull(dir: string): Promise<void> {
        const target = captureMigration(this);
        if (this.migrating || !target) return;
        const { workspaceId, isCurrent, owner } = target;
        this.migrating = true;
        this.migrationResult = null;
        this.migrationProgress = "";
        this.error = null;
        try {
          const [scan, tree, groups] = await Promise.all([
            api.onlineMigrateScan(dir),
            api.onlineTreeGet(workspaceId,owner),
            api.onlineGroupsList(workspaceId,owner),
          ]);
          if (!isCurrent()) return;
          // 实体路径 → 本地名称路径还原（项目名=tree.projects、组名=groups 清单；双向对照表
          // 同时服务取数（本地→实体）与取回内容落盘行（实体→本地）的路径换算）。
          // 同名碰撞行（conflict，后行者）不进任何对照表与取数清单——否则对照表后行覆盖先行，
          // 两行取数都指到同一实体（先行者内容取不回）且同路径落盘后写覆盖先写（审查发现 1）
          const roots = migrationWorkspacePaths(scan.files, tree.files);
          const rows = restoreLocalPaths(tree.files, tree.projects, new Map(groups.map((g: OnlineGroup) => [g.id, g.name])));
          const usable = rows.filter((r) => !r.conflict);
          const entityByLocal = new Map(usable.map((r) => [r.localPath, r.serverPath]));
          const localByEntity = new Map(usable.map((r) => [r.serverPath, r.localPath]));
          const orphanLocals = new Set(usable.filter((r) => r.orphan).map((r) => r.localPath));
          // 树行与还原行按序一一对应，冲突行从比对/取数面整体剔除（明细单独计 failed）
          const restored = tree.files
            .filter((_, i) => !rows[i]!.conflict)
            .map((file) => ({ ...file, path: localByEntity.get(file.path) ?? file.path }));
          const plan = planPull(restored, scan.files);
          // Fetch the actual remote key, then write the path selected on this disk.
          if (roots.server && roots.local) localByEntity.set(roots.server, roots.local);
          const contents: Array<{ path: string; content: string }> = [];
          let done = 0;
          for (const batch of chunk(plan.toFetch, 200)) {
            const paths = batch.map(p => entityByLocal.get(p) ?? p);
            const expected = new Set(paths);
            const result = await api.onlineFilesGet({ workspaceId, paths, ...owner });
            if (!isCurrent()) return;
            for (const file of result.files) {
              const path = localByEntity.get(file.path);
              if (!path || !expected.delete(file.path)) throw new Error("迁移文件与本批次的请求不匹配");
              contents.push({ path, content: file.content });
            }
            this.migrationProgress = `${(done += batch.length)}/${plan.toFetch.length}`;
          }
          const written: string[] = [];
          for (const batch of chunk(contents, 200)) {
            written.push(...(await api.onlineMigrateWrite({ dir, files: batch })).written);
            if (!isCurrent()) return;
          }
          // 取数批内 missing（权限恰变/文件刚删）按 failed 计，不入落盘清单；
          // 孤儿退化行（按实体路径原样落盘）在明细注记
          const writtenSet = new Set(written);
          const details = plan.details.map((d): MigrationResult["details"][number] => {
            if (d.action === "skipped" || writtenSet.has(d.path)) {
              return orphanLocals.has(d.path)
                ? { ...d, note: `分组/项目名不可得，按服务端实体路径落盘: ${entityByLocal.get(d.path) ?? d.path}` }
                : d;
            }
            return { path: d.path, action: "failed" as const };
          });
          // 同名项目冲突明细（审查发现 1）：后行者计 failed 并注明冲突路径（不计入落盘）
          for (const row of rows) {
            if (row.conflict) details.push({ path: row.localPath, action: "failed", note: `同名项目冲突，路径 ${row.localPath}` });
          }
          this.migrationResult = {
            direction: "pull",
            pulled: details.filter((d) => d.action === "pulled").length,
            updated: details.filter((d) => d.action === "updated").length,
            skipped: details.filter((d) => d.action === "skipped").length,
            pushed: 0,
            conflicts: 0,
            failed: details.filter((d) => d.action === "failed").length,
            details,
          };
        } catch (e) {
          if (isCurrent()) this.error = e instanceof Error ? e.message : String(e);
        } finally {
          this.migrating = false;
          this.migrationProgress = "";
        }
      },

      /**
       * 迁移-推送本地目录（裁定 D + 计划 C 任务 2 映射桥）：本地扫描（名称树）→ 提取去重
       * 项目目录清单 → 映射端点（createIfMissing=true 按需建，≤200/批）→ 项目内文件路径
       * 换算 `<projectId>/<项目内相对路径>`（服务端实体寻址）→ 与服务端 tree 比对（新文件
       * baseVersion=0、变更带服务端 version、同 hash 跳过——从不盲目覆盖）→ 分批 batch →
       * 结果清单。根配置沿用远端已有名称和版本，不参与项目映射。
       * 映射行 missing/forbidden（缺失/无权建）→ 该项目全部文件计 failed（明细 path 统一
       * 本地名称路径——用户可读，服务端实体路径不出 UI）。编排不缓存跨调用状态：同一本地
       * 目录重复迁移映射到同一实体（幂等由服务端同 (组,项目) 解析保证）。
       */
      async migratePush(dir: string): Promise<void> {
        const target = captureMigration(this);
        if (this.migrating || !target) return;
        const { workspaceId, isCurrent, owner } = target;
        this.migrating = true;
        this.migrationResult = null;
        this.migrationProgress = "";
        this.error = null;
        try {
          const [scan, tree] = await Promise.all([api.onlineMigrateScan(dir), api.onlineTreeGet(workspaceId,owner)]);
          if (!isCurrent()) return;
          const roots = migrationWorkspacePaths(scan.files, tree.files);
          // 1. 去重项目目录清单（扫描产物 projectDir；根级文件不参与映射）→ 映射桥（≤200/批）
          const dirs = new Map<string, ProjectDirRef>();
          for (const file of scan.files) {
            if (file.projectDir) dirs.set(`${file.projectDir.group}/${file.projectDir.project}`, file.projectDir);
          }
          const projectIdByDir = new Map<string, string>();
          for (const batch of chunk([...dirs.values()], 200)) {
            const entries = batch.map((d) => ({ group: d.group, project: d.project, createIfMissing: true }));
            const result = await api.onlineProjectMapping({ workspaceId, entries, ...owner });
            if (!isCurrent()) return;
            // 行按**条目位置**关联（服务端 ProjectMappingService 按 entries 顺序逐行产出，任务 1
            // 已核实），映射表 key 取本地目录原名（entries 即 scan 产物）——不按服务端回显名回查：
            // 服务端对名称 trim() 后回显（审查重要 1），本地目录名带首尾空格时按名回查恒 miss →
            // 映射实际成功（且已留建实体副作用）却整项目误计 failed 且重试复现。
            for (let i = 0; i < entries.length; i++) {
              const row = result.mappings[i];
              if (row?.projectId) projectIdByDir.set(`${entries[i]!.group}/${entries[i]!.project}`, row.projectId);
              // missing/forbidden 行（三态之二）与缺行（协议异常防护）不进映射表 → 该项目文件按 failed 呈现
            }
          }
          // 2. 路径换算：项目内文件 → <projectId>/<项目内相对路径>；实体→本地对照表供明细
          //    还原（batch 行 path 与 skipped 均为服务端路径，回显必须转回名称路径）
          const localByEntity = new Map<string, string>();
          if (roots.server && roots.local) localByEntity.set(roots.server, roots.local);
          const failedLocals: string[] = [];
          const converted: LocalFileRow[] = [];
          for (const file of scan.files) {
            const projectId = file.projectDir ? projectIdByDir.get(`${file.projectDir.group}/${file.projectDir.project}`) : undefined;
            const entityPath = projectId !== undefined ? toEntityPath(file.path, projectId) : null;
            if (entityPath === null) {
              // Never transmit arbitrary files merely because a directory was selected.
              if (!file.projectDir && file.path === roots.local) converted.push(file);
              else failedLocals.push(file.path);
              continue;
            }
            converted.push({ path: entityPath, hash: file.hash, content: file.content });
            localByEntity.set(entityPath, file.path);
          }
          // 3. 差异比对 + 分批推送（D8：新文件 baseVersion=0、变更带服务端 version、同 hash 跳过）
          const plan = planPush(converted, tree.files);
          const details: MigrationResult["details"] = plan.skipped.map((entityPath) => ({
            path: localByEntity.get(entityPath) ?? entityPath,
            action: "skipped" as const,
          }));
          for (const path of failedLocals) details.push({ path, action: "failed" });
          let pushed = 0;
          let conflicts = 0;
          let failed = failedLocals.length;
          let done = 0;
          for (const batch of chunk(plan.entries, 200)) {
            const result = await api.onlineFilesBatch({ workspaceId, files: batch, ...owner });
            if (!isCurrent()) return;
            for (const item of result.results) {
              const path = localByEntity.get(item.path) ?? item.path;
              if (item.status === "pushed") {
                pushed += 1;
                details.push({ path, action: "pushed" });
              } else if (item.status === "conflict") {
                conflicts += 1;
                details.push({ path, action: "conflict" });
              } else {
                failed += 1;
                details.push({ path, action: item.status });
              }
            }
            this.migrationProgress = `${(done += batch.length)}/${plan.entries.length}`;
          }
          this.migrationResult = {
            direction: "push",
            pulled: 0,
            updated: 0,
            skipped: plan.skipped.length,
            pushed,
            conflicts,
            failed,
            details,
          };
          await this.refreshTreeView();
        } catch (e) {
          if (isCurrent()) this.error = e instanceof Error ? e.message : String(e);
        } finally {
          this.migrating = false;
          this.migrationProgress = "";
        }
      },
    },
  })(createPinia());
  // Directory buffers have their own baseline and may outlive many project
  // updates before their first save. Preserve references from the view the
  // user actually edited, not the first version received after that edit.
  watch(() => execution.view, (view, before) => {
    const context = execution.context;
    if (!context || !view?.project || !before?.project || view.project.id !== before.project.id || before.problems.length) return;
    const session = store.sessions[context.scope.workspaceId];
    if (!session) return;
    for (const buffer of Object.values(session.buffers)) {
      const baseline = formalBaselines.get(buffer);
      if (!buffer.api || !baseline || !sameProjectSaveValue(context, baseline.context) ||
          baseline.project.id !== before.project.id || BigInt(baseline.version) > BigInt(before.assets.version)) continue;
      baseline.project = extendOnlineAssetBaseline(baseline.project, before.project, buffer.api);
    }
  }, { flush: "sync" });
  return store;
}

export type OnlineStore = ReturnType<typeof createOnlineStore>;
