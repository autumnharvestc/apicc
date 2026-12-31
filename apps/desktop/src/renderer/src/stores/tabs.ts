import { createPinia, defineStore } from "pinia";
import type { useWorkspaceStore } from "./workspace.js";
import type { useEditorStore } from "./editor.js";
import type { useWorkflowDesignStore } from "./workflowDesign.js";
import type { OnlineStore } from "./online.js";
import type { LocalProjectTreeNodeDTO, LocalRootTreeNodeDTO } from "../../../shared/tree-dto.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { RequestTabsStore } from "./requestTabs.js";
import { ProjectLocatorSchema } from "../../../shared/locations.js";
import { OnlineBaseUrlSchema } from "../../../shared/online/contract.js";
import { normalizeOnlineBaseUrl } from "../onlineWorkspaceActions.js";
import { hasOnlineEditorDrafts } from './assetDrafts.js';

/**
 * 工作区引用（计划 C 任务 3）：签归属的工作区身份——本地目录或在线工作区。
 * 持久化（不变量 5）只记签结构，本形状即落盘形状（草稿绝不落盘）。
 */
export type OnlineWorkspaceRef = { kind: "online"; workspaceId: string; name: string; baseUrl?: string; ownerId?: string };
export type WorkspaceRef = { kind: "local"; dir: string } | OnlineWorkspaceRef;

/** 项目页签：顶栏页签栏的最小结构（渲染层 tabs store，计划 C 任务 3）。 */
interface ProjectTabBase {
  /** tab-<自增>，运行期唯一（重启恢复时重生成，不落盘）。 */
  tabId: string;
  projectName: string;
}

type LocalProjectTab = ProjectTabBase & { workspaceRef: Extract<WorkspaceRef, { kind: "local" }>; projectLocator: ProjectLocator };
type OnlineProjectTab = ProjectTabBase & { workspaceRef: Extract<WorkspaceRef, { kind: "online" }>; projectId: string };
export type ProjectTab = LocalProjectTab | OnlineProjectTab;

export type SelectedPage = { kind: "home" } | { kind: "project"; tabId: string };

type LocalPersistedProjectTab = { workspaceRef: Extract<WorkspaceRef, { kind: "local" }>; projectLocator: ProjectLocator; projectName: string };
type OnlinePersistedProjectTab = { workspaceRef: Extract<WorkspaceRef, { kind: "online" }>; projectId: string; projectName: string };
type PersistedProjectTab = LocalPersistedProjectTab | OnlinePersistedProjectTab;

type ProjectTabRecord = ProjectTab | PersistedProjectTab;

function hasProjectLocator(tab: ProjectTabRecord): tab is LocalProjectTab | LocalPersistedProjectTab {
  return "projectLocator" in tab;
}

function hasOnlineProjectId(tab: ProjectTabRecord): tab is OnlineProjectTab | OnlinePersistedProjectTab {
  return "projectId" in tab;
}

export const STORAGE_KEY = "apicc.projectTabs";

/** localStorage 持久化形状（不变量 5：只记签结构）：签清单 + 活跃位下标。 */
export interface PersistedProjectTabs {
  tabs: PersistedProjectTab[];
  activeIndex: number | null;
}

/** workspaceRef 相等（去重键的一半）：同 kind 同身份即同一工作区。 */
export function sameWorkspaceRef(a: WorkspaceRef, b: WorkspaceRef): boolean {
  if (a.kind === "local" && b.kind === "local") return a.dir === b.dir;
  if (a.kind === "online" && b.kind === "online") {
    return a.workspaceId === b.workspaceId && a.ownerId === b.ownerId && normalizeOnlineBaseUrl(a.baseUrl) === normalizeOnlineBaseUrl(b.baseUrl);
  }
  return false;
}

function sameProjectLocator(a: ProjectLocator, b: ProjectLocator): boolean {
  return a.workspaceId === b.workspaceId && a.groupId === b.groupId && a.projectId === b.projectId;
}

function sameTabIdentity(a: ProjectTabRecord, b: ProjectTabRecord): boolean {
  if (!sameWorkspaceRef(a.workspaceRef, b.workspaceRef)) return false;
  if (hasProjectLocator(a) && hasProjectLocator(b)) return sameProjectLocator(a.projectLocator, b.projectLocator);
  return hasOnlineProjectId(a) && hasOnlineProjectId(b) && a.projectId === b.projectId;
}

/** workspaceRef 形状守卫（逐条过滤损坏条目，先例同 online.ts readPersisted）。 */
function parseWorkspaceRef(value: unknown): WorkspaceRef | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.kind === "local" && typeof v.dir === "string") return { kind: "local", dir: v.dir };
  if (v.kind === "online" && typeof v.workspaceId === "string" && typeof v.name === "string") {
    if (v.baseUrl === undefined) return { kind: "online", workspaceId: v.workspaceId, name: v.name };
    if (typeof v.baseUrl !== "string") return null;
    const baseUrl = normalizeOnlineBaseUrl(v.baseUrl);
    if (!OnlineBaseUrlSchema.safeParse(baseUrl).success) return null;
    if (v.ownerId !== undefined && (typeof v.ownerId !== "string" || !v.ownerId.trim())) return null;
    return { kind: "online", workspaceId: v.workspaceId, name: v.name, baseUrl, ...(v.ownerId ? {ownerId:v.ownerId} : {}) };
  }
  return null;
}

/**
 * 读签表（形状守卫，照 online.ts readPersisted 先例）：非 JSON/形状不符/条目字段缺失 →
 * 过滤丢弃并 warn，不抛——损坏配置降级空签表（引导重新成签，不阻塞启动）。
 * 本地旧 projectId-only 记录无法区分同 ID 的分组归属，因此丢弃；重复 locator 签保留首条。
 * activeIndex 越界复位 null。
 */
export function readPersistedTabs(storage: Storage): PersistedProjectTabs {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return { tabs: [], activeIndex: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    console.warn(`项目签表存储损坏，已忽略: ${e instanceof Error ? e.message : String(e)}`);
    return { tabs: [], activeIndex: null };
  }
  if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { tabs: unknown }).tabs)) {
    console.warn("项目签表存储形状不符，已忽略（签将在本次会话中重建）");
    return { tabs: [], activeIndex: null };
  }
  const content = parsed as { tabs: unknown[]; activeIndex?: unknown };
  const tabs: PersistedProjectTabs["tabs"] = [];
  let activeIndex: number | null = null;
  for (const [index, row] of content.tabs.entries()) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    const ref = parseWorkspaceRef(r.workspaceRef);
    if (!ref || typeof r.projectName !== "string") continue;
    let tab: PersistedProjectTab;
    if (ref.kind === "local") {
      const locator = ProjectLocatorSchema.safeParse(r.projectLocator);
      if (!locator.success) {
        if (typeof r.projectId === "string") console.warn("旧本地项目签缺少 groupId locator，无法消歧，已忽略");
        continue;
      }
      tab = { workspaceRef: ref, projectLocator: locator.data, projectName: r.projectName };
    } else {
      if (typeof r.projectId !== "string") continue;
      tab = { workspaceRef: ref, projectId: r.projectId, projectName: r.projectName };
    }
    const existing = tabs.findIndex((candidate) => sameTabIdentity(candidate, tab));
    if (index === content.activeIndex) activeIndex = existing === -1 ? tabs.length : existing;
    if (existing === -1) tabs.push(tab);
  }
  return { tabs, activeIndex };
}

function writePersistedTabs(storage: Storage, state: PersistedProjectTabs): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/**
 * tabs store 依赖（结构化 Pick，组件内零工厂调用——实例由 App 组合根创建后下传）：
 * 测试传内存 stub（可控行为、不发 IPC）即天然隔离。
 */
export interface TabsStoreDeps {
  /** 本地工作区 store（单例即驻留，不变量 4/8）：本地签上下文未就位时兜底重开目录；tree 供 workflowDesign 草稿归属过滤。 */
  workspace: Pick<ReturnType<typeof useWorkspaceStore>, "open" | "opened" | "root"> & Partial<Pick<ReturnType<typeof useWorkspaceStore>, "hasPendingOpen" | "resolveRoot">> & { tree: LocalRootTreeNodeDTO | null };
  /** 本地项目选中传正式树 DTO，保留 workspace/group/project 全身份。 */
  tree: { select: (node: LocalProjectTreeNodeDTO) => void };
  /** 在线 store：会话表存在性（分歧防御）+ 显式激活 + 在线树项目选中 + 缓冲表（关签 dirty 判定）。 */
  online: Pick<OnlineStore, "sessions" | "activeWorkspaceId" | "error" | "activateWorkspace" | "selectNode"> & Partial<Pick<OnlineStore, "activeBaseUrl" | "profiles" | "sessionFor" | "activationIssue" | "lockedOwners" | "prepareWorkspace" | "loggedIn" | "sessionLocked" | "user">>;
  /**
   * 本地编辑器会话表（任务 5 关签 dirty 判定聚合源之一，审查重要 1 改元数据驱动）：按槽
   * 元数据 projectId 过滤后任一脏槽即需确认。App 组合根注入；未注入（store 单测省略）
   * 时跳过该草稿源。
   */
  editor?: Pick<ReturnType<typeof useEditorStore>, "isProjectDirty">;
  /**
   * 工作流设计器单会话（任务 5 关签 dirty 判定聚合源之一，规格勘误口径）：活跃工作流
   * 属于该项目且 dirty 即需确认。App 组合根注入；未注入时跳过该草稿源。
   */
  workflowDesign?: Pick<ReturnType<typeof useWorkflowDesignStore>, "dirty" | "locator"> & { root?: string | null };
  /** Request workbench tabs contribute dirty/running state and are evicted with their project. */
  requestTabs?: Pick<RequestTabsStore, "hasProjectDrafts" | "closeProject" | "projectTabIds">;
  /**
   * 关签驱逐钩子（不变量 3：关签=项目关闭）：驱逐该项目的编辑器会话（本地 editor 会话）
   * 与在线编辑缓冲。计划 C 任务 4 落地：用 createEvictProjectSessions 装配真实实现
   * （App 组合根任务 5 接 ProjectTabs 时传入）。
   */
  evictProjectSessions?: (tab: ProjectTab) => Promise<void | false> | void | false;
  /**
   * 激活尾部钩子（编排第③步）：editor 上下文由活跃项目驱动。
   * 计划 C 任务 4 接线；任务 3 缺省 no-op（留接口）。
   */
  onProjectActivated?: (tab: ProjectTab, isCurrent: () => boolean) => Promise<void> | void;
  /**
   * 切签工作流草稿确认钩子（计划 C 任务 6，规格勘误口径：workflowDesign 单会话的 dirty
   * 确认扩展覆盖「切项目签」）：离开当前签时若活跃工作流属于当前（离开的）项目且 dirty，
   * 由组合根弹既有 ConfirmDialog（App.vue wfSwitchConfirmOpen 先例）——返回 true=确认丢弃
   * （组合根负责卸载设计器会话）放行切换，false=取消不切换。未注入时跳过该草稿源
   * （App 组合根必注入；store 单测可省）。
   */
  confirmWorkflowDraft?: () => Promise<boolean>;
  discardWorkflowDraft?: () => void;
  confirmTestingDraft?: () => boolean;
  onlineProjectSaving?: (tab: OnlineProjectTab) => boolean;
  leaveTestingAfterConfirmation?: () => boolean | Promise<boolean>;
  beginProjectTransition?: () => () => void;
  localProjectSaving?: (root: string, project: ProjectLocator) => boolean;
  testingHasDrafts?: (root: string, project: ProjectLocator) => boolean;
  environmentHasDrafts?: (root: string, project: ProjectLocator, deletedOnly?: boolean) => boolean;
  onlineDirectoryHasDraft?: (tab: OnlineProjectTab) => boolean;
  /** 持久化存储（缺省 localStorage；测试注入内存 Storage 隔离）。 */
  storage?: Storage;
}

/**
 * tabs store 工厂（计划 C 任务 3）：项目签注册表 + 激活编排 + localStorage 持久化。
 * 每次工厂调用绑定独立 Pinia 实例（先例同 createOnlineStore）。
 *
 * 状态契约：激活失败（分歧/激活被拒/本地目录失效）→ 签标记离线（offlineTabIds，运行期
 * 态不落盘）、error 上屏、**不切换**活跃；离线签保留在栏上（禁用态）可再激活，激活成功
 * 即移出离线表。签结构变更（成签/关签/切签成功）自动 persist（不变量 5 只记签结构）。
 */
export function createTabsStore(deps: TabsStoreDeps) {
  const storage = deps.storage ?? localStorage;
  const closingTabs = new Set<string>();
  let localProjectIntent = 0;
  let workspacePickerIntent = 0;
  let homeNavigation = 0;
  let projectCommit: Promise<unknown> | null = null;
  function commitProjectActivation<T>(action: () => Promise<T>): Promise<T> {
    const result = Promise.resolve().then(action).finally(() => {
      if (projectCommit === result) projectCommit = null;
    });
    projectCommit = result;
    return result;
  }
  async function waitForProjectCommit(): Promise<void> {
    while (projectCommit) await projectCommit.catch(() => undefined);
  }
  function onlineWorkspaceError(ref: OnlineWorkspaceRef): string | null {
    const session = deps.online.sessions[ref.workspaceId];
    const activeBaseUrl = normalizeOnlineBaseUrl(deps.online.activeBaseUrl);
    const sessionBaseUrl = normalizeOnlineBaseUrl(session?.baseUrl);
    if (ref.baseUrl && (ref.baseUrl !== activeBaseUrl || (session && ref.baseUrl !== sessionBaseUrl))) {
      return "online-tab-server-mismatch";
    }
    if (ref.ownerId && session && session.ownerId !== ref.ownerId) return "online-owner-mismatch";
    if (ref.ownerId && (deps.online.sessionLocked || deps.online.loggedIn === false)) return "online-not-signed-in";
    if (!ref.baseUrl && (deps.online.profiles?.length ?? 0) > 1) return "online-tab-server-unknown";
    if (sessionBaseUrl && sessionBaseUrl !== activeBaseUrl) return "online-tab-server-mismatch";
    return session ? null : "online-workspace-session-missing";
  }
  return defineStore("projectTabs", {
    state: () => ({
      /** 签注册表（栏上顺序即数组序）。 */
      tabs: [] as ProjectTab[],
      /** 当前页面与唯一高亮来源；主页不是项目签。 */
      selectedPage: { kind: "home" } as SelectedPage,
      /** 主页保留的最近项目上下文；不会控制页面选择或标签高亮。 */
      contextTabId: null as string | null,
      /** 离线签（恢复失败/激活失败）；运行期态不落盘——重启恢复时按重建结果重新推导。 */
      offlineTabIds: [] as string[],
      /** tabId 自增计数（运行期）。 */
      seq: 0,
      /** 每次新的激活/关闭/恢复意图使之前的异步编排失效。 */
      activationEpoch: 0,
      /** 激活失败文案（组件上屏）。 */
      error: null as string | null,
      /** 恢复在途（restore 运行期）：组合根的派生监听（首项目自动选中等）避让，防恢复中途插入成签竞态。 */
      restoring: false,
    }),
    getters: {
      /** 兼容旧导航读口；仅在项目页选中签时返回 id。 */
      activeTabId(state): string | null {
        return state.selectedPage.kind === "project" ? state.selectedPage.tabId : null;
      },
      activeTab(state): ProjectTab | null {
        const selectedPage = state.selectedPage;
        if (selectedPage.kind !== "project") return null;
        return state.tabs.find((t) => t.tabId === selectedPage.tabId) ?? null;
      },
      /** 项目上下文读口：主页期间仍保留，供工作流草稿等上下文消费者使用。 */
      contextTab(state): ProjectTab | null {
        return state.tabs.find((t) => t.tabId === state.contextTabId) ?? null;
      },
      /** 离线判定（任务 5 渲染禁用态）。 */
      isTabOffline(state): (tabId: string) => boolean {
        return (tabId: string) => state.offlineTabIds.includes(tabId);
      },
    },
    actions: {
      /** 标记离线 + error 上屏（不切换；激活失败的统一出口）。 */
      markOffline(tabId: string, message: string): void {
        if (!this.offlineTabIds.includes(tabId)) this.offlineTabIds.push(tabId);
        this.error = message;
      },

      /** 显示主页并使在途项目激活失效；保留签、工作区、编辑器与请求草稿。 */
      activateHome(): void {
        if (this.activeTab && hasOnlineProjectId(this.activeTab) && !deps.online.sessionLocked && deps.confirmTestingDraft?.() === false) return;
        homeNavigation += 1;
        this.activationEpoch += 1;
        this.restoring = false;
        this.selectedPage = { kind: "home" };
        this.error = null;
        this.persist();
      },

      async openLocalWorkspace(dir: string, isCurrent: () => boolean = () => true): Promise<void> {
        const intent = ++workspacePickerIntent;
        const navigation = homeNavigation;
        const root = await deps.workspace.resolveRoot?.(dir) ?? dir;
        if (projectCommit) await waitForProjectCommit();
        if (!isCurrent() || intent !== workspacePickerIntent || navigation !== homeNavigation || this.selectedPage.kind !== "home") return;
        if (deps.workspace.opened && deps.workspace.root === root) {
          await deps.workspace.open(root, isCurrent);
          return;
        }
        const retained = this.contextTab;
        const target = retained && hasProjectLocator(retained) && retained.workspaceRef.dir === root
          ? retained : this.tabs.find((tab) => hasProjectLocator(tab) && tab.workspaceRef.dir === root);
        if (target) await this.activateTab(target.tabId);
        else {
          const epoch = ++this.activationEpoch;
          this.restoring = false;
          await commitProjectActivation(async () => { await deps.workspace.open(root, () => isCurrent() && epoch === this.activationEpoch); });
        }
      },

      /**
       * 确保签的工作区上下文就位（编排第①步，restore 重建与 activateTab 共用）。
       * 在线：先查渲染层会话表存在性（任务 2 审查裁定的分歧防御——main/渲染层分歧悬空
       * 指针在此拦截，online store 本体不改），未活跃再 activateWorkspace（内部 token
       * 验证）；激活被拒/分歧 → 标记离线返回 false。本地：单例已打开同目录则不动（驻留），
       * 否则兜底重开目录；目录失效 → 标记离线返回 false。
       */
      async ensureWorkspaceContext(tab: ProjectTab, isCurrent: () => boolean = () => true): Promise<boolean> {
        const ref = tab.workspaceRef;
        if (ref.kind === "online") {
          if (hasOnlineProjectId(tab) && ref.baseUrl && ref.ownerId && deps.online.prepareWorkspace && onlineWorkspaceError(ref)) {
            const ready = await deps.online.prepareWorkspace(ref,tab.projectId,isCurrent,!this.restoring);
            if (!isCurrent()) return false;
            if (!ready) {
              this.markOffline(tab.tabId, deps.online.activationIssue ?? deps.online.error ?? "online-workspace-session-missing");
              return false;
            }
          }
          const error = onlineWorkspaceError(ref);
          if (error) {
            this.markOffline(tab.tabId, error);
            return false;
          }
          if (deps.online.activeWorkspaceId !== ref.workspaceId) {
            await deps.online.activateWorkspace(ref.workspaceId);
            if (!isCurrent()) return false;
            if (deps.online.activeWorkspaceId !== ref.workspaceId) {
              // activateWorkspace 失败不抛（error 通道），以活跃指针未随动为准
              this.markOffline(tab.tabId, deps.online.error ?? `在线工作区激活失败: ${ref.name}`);
              return false;
            }
          }
          const currentError = onlineWorkspaceError(ref);
          if (currentError) {
            this.markOffline(tab.tabId, currentError);
            return false;
          }
          return true;
        }
        if (!hasProjectLocator(tab)) return false;
        const reviewEnvironment = deps.environmentHasDrafts?.(ref.dir, tab.projectLocator, true);
        let openedRoot: string | void = ref.dir;
        if (!deps.workspace.opened || deps.workspace.root !== ref.dir || deps.workspace.hasPendingOpen?.()) {
          try {
            openedRoot = await deps.workspace.open(ref.dir, isCurrent, reviewEnvironment ? undefined : tab.projectLocator);
          } catch (e) {
            if (!isCurrent()) return false;
            this.markOffline(tab.tabId, e instanceof Error ? e.message : String(e));
            return false;
          }
        }
        if (!isCurrent()) return false;
        if (!deps.workspace.opened || !deps.workspace.root || (openedRoot ?? ref.dir) !== deps.workspace.root) {
          this.markOffline(tab.tabId, `工作区根上下文未就绪: ${ref.dir}`);
          return false;
        }
        if (!findProjectNode(deps.workspace.tree, tab.projectLocator) && !reviewEnvironment) {
          this.markOffline(tab.tabId, `本地项目 locator 在当前树中不存在: ${tab.projectName}`);
          return false;
        }
        // Older entries can be resolved during activation even when the picker
        // or restore path supplied a different spelling.
        tab.workspaceRef = { kind: "local", dir: deps.workspace.root };
        return true;
      },

      /**
       * 项目选中即成签（不变量 1）：同 workspaceRef+projectId 已存在 → 仅激活（已活跃
       * 则 no-op，草稿零扰动）；否则成签置活跃并跑激活编排。
       */
      async openProjectTab(
        ref: WorkspaceRef,
        project: { locator: ProjectLocator; name: string } | { id: string; name: string },
      ): Promise<void> {
        let identity: PersistedProjectTab;
        if (ref.kind === "local") {
          if (!("locator" in project) || !ProjectLocatorSchema.safeParse(project.locator).success) {
            throw new Error("本地项目签必须提供完整 ProjectLocator");
          }
          const epoch = this.activationEpoch;
          const intent = ++localProjectIntent;
          let dir = ref.dir;
          if (dir !== deps.workspace.root && deps.workspace.resolveRoot) {
            try { dir = await deps.workspace.resolveRoot(dir); }
            catch { /* Keep an unavailable project tab available for retry. */ }
            if (epoch !== this.activationEpoch || intent !== localProjectIntent) return;
          }
          identity = { workspaceRef: { kind: "local", dir }, projectLocator: { ...project.locator }, projectName: project.name };
        } else {
          if (!("id" in project)) throw new Error("在线项目签必须提供在线 project id");
          const baseUrl = normalizeOnlineBaseUrl(ref.baseUrl ?? deps.online.sessions[ref.workspaceId]?.baseUrl);
          const live = deps.online.sessions[ref.workspaceId];
          const ownerId = ref.ownerId ?? (baseUrl && baseUrl === normalizeOnlineBaseUrl(live?.baseUrl) ? live?.ownerId : undefined);
          identity = { workspaceRef: { ...ref, ...(baseUrl ? { baseUrl } : {}), ...(ownerId ? {ownerId} : {}) }, projectId: project.id, projectName: project.name };
        }
        const existing = this.tabs.find((t) => sameTabIdentity(t, identity));
        if (existing) {
          if (this.activeTabId !== existing.tabId) await this.activateTab(existing.tabId);
          return;
        }
        if (hasOnlineProjectId(identity) && identity.workspaceRef.baseUrl && !onlineWorkspaceError(identity.workspaceRef)) {
          const legacy = this.tabs.find((tab): tab is OnlineProjectTab => hasOnlineProjectId(tab)
            && !tab.workspaceRef.ownerId && (!tab.workspaceRef.baseUrl || tab.workspaceRef.baseUrl===identity.workspaceRef.baseUrl)
            && tab.workspaceRef.workspaceId === identity.workspaceRef.workspaceId && tab.projectId === identity.projectId);
          if (legacy) {
            legacy.workspaceRef = identity.workspaceRef;
            legacy.projectName = identity.projectName;
            this.persist();
            await this.activateTab(legacy.tabId);
            return;
          }
        }
        const tab: ProjectTab = {
          tabId: `tab-${++this.seq}`,
          ...identity,
        };
        this.tabs.push(tab);
        this.persist(); // 成签即落盘：首激活失败的签（如离线）也驻留持久层，重启可恢复后再激活
        await this.activateTab(tab.tabId);
      },

      /**
       * 激活编排：①工作区上下文就位（在线签先 activateWorkspace，失败标记离线不切换——
       * 见 ensureWorkspaceContext）；②项目选中（本地 tree.select 项目节点 / 在线
       * selectNode 项目节点）；③editor 上下文由活跃项目驱动（任务 4 接线钩子）。
       * 已活跃签 no-op（切签免确认、草稿驻留，不变量 2）。成功后移出离线表并 persist。
       * 编排最前（离开当前项目上下文之前）接工作流草稿确认（任务 6，规格勘误口径）：
       * 活跃工作流属于当前（离开的）项目且 dirty → confirmWorkflowDraft；取消不切换，
       * 草稿与树选中零扰动。closeTab 的相邻激活不经此门（closeTab 先置空活跃，
       * 且该签的 dirty 已由组件层确认）。
       */
      async activateTab(tabId: string): Promise<void> {
        const navigation = homeNavigation;
        if (projectCommit) await waitForProjectCommit();
        if (navigation !== homeNavigation) return;
        this.restoring = false;
        this.error = null;
        const tab = this.tabs.find((t) => t.tabId === tabId);
        if (!tab) return;
        const epoch = ++this.activationEpoch;
        const isCurrent = () => this.activationEpoch === epoch && this.tabs.some((entry) => entry.tabId === tabId);
        if (hasOnlineProjectId(tab)) {
          if (deps.online.prepareWorkspace && this.isTabOffline(tabId) && (!tab.workspaceRef.ownerId || !tab.workspaceRef.baseUrl)) {
            this.markOffline(tabId, "online-tab-server-unknown");
            return;
          }
          const error = onlineWorkspaceError(tab.workspaceRef);
          if (error && !(deps.online.prepareWorkspace && tab.workspaceRef.baseUrl && tab.workspaceRef.ownerId)) {
            this.markOffline(tabId, error);
            return;
          }
        }
        if (this.selectedPage.kind === "project" && this.selectedPage.tabId === tabId
          && !deps.workspace.hasPendingOpen?.() && (!hasOnlineProjectId(tab) || !onlineWorkspaceError(tab.workspaceRef))) return;
        const retainedContextReady = this.contextTabId === tabId && (hasOnlineProjectId(tab)
          ? !onlineWorkspaceError(tab.workspaceRef) && deps.online.activeWorkspaceId === tab.workspaceRef.workspaceId
          : deps.workspace.opened && deps.workspace.root === tab.workspaceRef.dir && !deps.workspace.hasPendingOpen?.());
        const leaving = this.contextTabId === tabId ? null : this.contextTab;
        const endTransition = leaving ? deps.beginProjectTransition?.() : undefined;
        try {
          if (leaving && deps.confirmTestingDraft && (!(await deps.confirmTestingDraft()) || !isCurrent())) return;
          const abandonWorkflow = leaving && this.leavingTabHasWorkflowDraft(leaving);
          if (deps.confirmWorkflowDraft && abandonWorkflow && (!(await deps.confirmWorkflowDraft()) || !isCurrent())) return;

          const selected = await commitProjectActivation(async () => {
            if (!isCurrent() || !(await this.ensureWorkspaceContext(tab, isCurrent)) || !isCurrent()) return false;
            // ② 项目选中（工作区上下文就位后）
            if (!retainedContextReady && hasOnlineProjectId(tab)) {
              await deps.online.selectNode("project", tab.projectId);
              if (!isCurrent() || deps.online.activeWorkspaceId !== tab.workspaceRef.workspaceId || onlineWorkspaceError(tab.workspaceRef)) return false;
            } else if (!retainedContextReady && hasProjectLocator(tab)) {
              if (deps.workspace.root !== tab.workspaceRef.dir) return false;
              const node = findProjectNode(deps.workspace.tree, tab.projectLocator);
              if (!node && !deps.environmentHasDrafts?.(tab.workspaceRef.dir, tab.projectLocator, true)) {
                this.markOffline(tab.tabId, `本地项目 locator 在当前树中不存在: ${tab.projectName}`);
                return false;
              }
              if (node) deps.tree.select(node);
            }
            if (!isCurrent()) return false;
            if (leaving && deps.leaveTestingAfterConfirmation && (!(await deps.leaveTestingAfterConfirmation()) || !isCurrent())) return false;
            if (abandonWorkflow) deps.discardWorkflowDraft?.();
            if (hasOnlineProjectId(tab) && !tab.workspaceRef.baseUrl) {
              const baseUrl = normalizeOnlineBaseUrl(deps.online.sessions[tab.workspaceRef.workspaceId]?.baseUrl);
              if (baseUrl) tab.workspaceRef.baseUrl = baseUrl;
            }
            if (hasOnlineProjectId(tab)) {
              const session = deps.online.sessionFor ? deps.online.sessionFor(tab.workspaceRef) : deps.online.sessions[tab.workspaceRef.workspaceId];
              if (session?.ownerId) tab.workspaceRef.ownerId=session.ownerId;
              const name=session?.projects.find(row=>row.id===tab.projectId)?.name;
              if (name) tab.projectName=name;
            }
            this.contextTabId = tabId;
            this.selectedPage = { kind: "project", tabId };
            this.offlineTabIds = this.offlineTabIds.filter((id) => id !== tabId);
            this.persist();
            return true;
          });
          if (!selected) return;
        } finally {
          endTransition?.();
        }
        // ③ editor 上下文由活跃项目驱动（任务 4 接线点）
        if (!isCurrent() || retainedContextReady || (hasProjectLocator(tab) && !findProjectNode(deps.workspace.tree, tab.projectLocator))) return;
        await deps.onProjectActivated?.(tab, isCurrent);
      },

      /**
       * 离开签的工作流草稿判定（任务 6 切签确认口径，与 projectHasDrafts 的工作流分支
       * 同源）：活跃工作流 dirty 且按树 workflows 摘要属于该签项目才拦截——别的项目的
       * 草稿流不牵连切签。仅本地树可归属（workflowDesign 只在本地上下文装载，在线签的
       * 服务端实体 id 不会命中本地树）。
       */
      leavingTabHasWorkflowDraft(tab: ProjectTab): boolean {
        const wf = deps.workflowDesign;
        if (!wf?.dirty || !wf.locator) return false;
        if (!hasProjectLocator(tab) || (wf.root && wf.root !== tab.workspaceRef.dir)) return false;
        const workflowLocator = wf.locator;
        return sameProjectLocator(tab.projectLocator, workflowLocator);
      },

      /**
       * 关签 dirty 判定（不变量 3 确认口径，任务 5；审查重要 1 改元数据驱动）：聚合该
       * 项目**全部**草稿源——
       * - 本地签：editor 会话槽按建槽时写下的归属元数据（slot.projectId）过滤，任一脏槽
       *   即 true——不依赖当前树（跨目录开工作区后，其他目录项目的草稿签照样拦截）；
       *   projectId=null 的无归属脏槽保守计入任何本地项目签（防漏报）；
       * - 在线签：该驻留会话缓冲表中 `<projectId>/` 前缀槽任一 dirty（先例同 editorDirty）；
       * - 外加 workflowDesign 单会话（规格勘误口径）：活跃工作流属于该项目且 dirty（归属按
       *   树 workflows 摘要过滤——别的项目的草稿流不牵连本项目关签）。
       * editor/workflowDesign 依赖未注入时对应草稿源跳过（App 组合根必注入，store 单测可省）。
       */
      isProtected(tab:ProjectTab):boolean {
        if (!hasOnlineProjectId(tab) || !deps.online.sessionFor) return false;
        const ref=tab.workspaceRef;
        if (!ref.baseUrl || !ref.ownerId || deps.online.lockedOwners?.[ref.baseUrl]===ref.ownerId) return true;
        if (deps.online.activeBaseUrl===ref.baseUrl && (!deps.online.loggedIn || deps.online.user?.id!==ref.ownerId)) return true;
        const session=deps.online.sessionFor(ref);
        return !session || !!session.workspaceUnverified || !!session.recovery?.some(row=>row.previous.id===tab.projectId)
          || !session.projects.some(project=>project.id===tab.projectId && project.myRole!=="NONE");
      },
      projectHasDrafts(tabId: string): boolean {
        const tab = this.tabs.find((t) => t.tabId === tabId);
        if (!tab) return false;
        if (hasProjectLocator(tab) && deps.testingHasDrafts?.(tab.workspaceRef.dir, tab.projectLocator)) return true;
        if (hasProjectLocator(tab) && deps.environmentHasDrafts?.(tab.workspaceRef.dir, tab.projectLocator)) return true;
        if (hasProjectLocator(tab) && deps.requestTabs?.hasProjectDrafts(tab.workspaceRef.dir, tab.projectLocator)) return true;
        const wf = deps.workflowDesign;
        if (wf?.dirty && wf.locator && hasProjectLocator(tab)
          && (!wf.root || wf.root === tab.workspaceRef.dir)
          && sameProjectLocator(tab.projectLocator, wf.locator)) return true;
        if (hasOnlineProjectId(tab)) {
          if (deps.online.sessionFor && (!tab.workspaceRef.ownerId || !tab.workspaceRef.baseUrl)) return false;
          if (deps.onlineDirectoryHasDraft?.(tab)) return true;
          const session = deps.online.sessionFor ? deps.online.sessionFor(tab.workspaceRef) : deps.online.sessions[tab.workspaceRef.workspaceId];
          if (!session || tab.workspaceRef.baseUrl !== normalizeOnlineBaseUrl(session.baseUrl)) return false;
          const prefix = `${tab.projectId}/`;
          for (const path of Object.keys(session.buffers)) {
            if (!path.startsWith(prefix)) continue;
            const buffer = session.buffers[path]!;
            if (hasOnlineEditorDrafts(buffer)) return true;
          }
          return false;
        }
        if (!hasProjectLocator(tab)) return false;
        return deps.editor?.isProjectDirty(tab.projectLocator, tab.workspaceRef.dir) ?? false;
      },

      /**
       * 工作区级关闭（计划 C 任务 6，不变量 4：工作区级关闭唯一入口=退出在线工作区按钮，
       * 且按钮已过确认弹窗——本动作不再做签级 dirty 确认）：关该工作区全部签并逐签驱逐
       * 项目会话（复用 closeTab 的驱逐与相邻激活编排），其他工作区签不受影响。
       */
      async closeWorkspaceTabs(ref: WorkspaceRef): Promise<void | false> {
        const affected = this.tabs.filter(t => sameWorkspaceRef(t.workspaceRef, ref));
        if (affected.some(tab => this.projectSaving(tab.tabId))) return false;
        const requests = (tab: ProjectTab) => hasProjectLocator(tab)
          ? deps.requestTabs?.projectTabIds(tab.workspaceRef.dir, tab.projectLocator) ?? [] : [];
        const approved = affected.map(tab => ({ tab, ids: new Set(requests(tab)) }));
        for (const { tab, ids } of approved) {
          if (requests(tab).some(id => !ids.has(id))) return false;
          if (ref.kind==="online" && this.isProtected(tab)) await this.closeTab(tab.tabId,ref);
          else await this.closeTab(tab.tabId);
          if (this.tabs.some(item => item.tabId === tab.tabId)) return false;
        }
        if (this.tabs.some(tab => sameWorkspaceRef(tab.workspaceRef, ref))) return false;
      },

      projectSaving(tabId: string): boolean {
        const tab = this.tabs.find(item => item.tabId === tabId);
        if (tab && hasProjectLocator(tab)) return !!deps.localProjectSaving?.(tab.workspaceRef.dir,tab.projectLocator);
        return !!tab && hasOnlineProjectId(tab) && !!deps.onlineProjectSaving?.(tab);
      },

      /**
       * 关签（不变量 3：关签=项目关闭；dirty 确认由调用方负责）：驱逐该项目的编辑器
       * 会话（deps.evictProjectSessions，任务 4 落地）→ 签出表；关的是活跃签 → 活跃切
       * 相邻签（右邻优先、尾签回左邻，相邻激活失败保持 null），无签则 null（回主页）。
       */
      async closeTab(tabId: string, confirmedExit?:OnlineWorkspaceRef): Promise<void> {
        const index = this.tabs.findIndex((t) => t.tabId === tabId);
        if (index < 0 || closingTabs.has(tabId) || this.projectSaving(tabId)) return;
        const candidate = this.tabs[index]!;
        if (this.isProtected(candidate) && this.projectHasDrafts(tabId)) {
          // Individual close never discards a locked draft. An explicit exit
          // confirmation is scoped to one owner's exact server and workspace.
          if (!confirmedExit?.baseUrl || !confirmedExit.ownerId || !sameWorkspaceRef(candidate.workspaceRef, confirmedExit)
            || deps.online.activeBaseUrl!==confirmedExit.baseUrl
            || (deps.online.user && deps.online.user.id!==confirmedExit.ownerId)
            || (deps.online.lockedOwners?.[confirmedExit.baseUrl] && deps.online.lockedOwners[confirmedExit.baseUrl]!==confirmedExit.ownerId)) return;
        }
        closingTabs.add(tabId);
        const tab = this.tabs[index]!;
        try {
          this.activationEpoch += 1;
          const eviction = deps.evictProjectSessions?.(tab);
          if (eviction === false || (eviction && await eviction === false)) return;
          if (hasProjectLocator(tab) && deps.requestTabs?.projectTabIds(tab.workspaceRef.dir, tab.projectLocator).length) return;
          const currentIndex = this.tabs.findIndex((entry) => entry.tabId === tabId);
          if (currentIndex < 0) return;
          this.tabs.splice(currentIndex, 1);
          this.offlineTabIds = this.offlineTabIds.filter((id) => id !== tabId);
          if (this.selectedPage.kind === "project" && this.selectedPage.tabId === tabId) {
            this.selectedPage = { kind: "home" };
            this.contextTabId = null;
            const adjacent = this.tabs[Math.min(currentIndex, this.tabs.length - 1)];
            if (adjacent) await this.activateTab(adjacent.tabId);
          } else if (this.selectedPage.kind === "home" && this.contextTabId === tabId) {
            this.contextTabId = null;
          } else if (this.contextTabId && deps.workspace.hasPendingOpen?.()) {
          // Closing a non-active target invalidates its in-flight activation too. Repair the
          // retained workspace context without using activateTab: that public action changes
          // selectedPage before its async editor hook settles, which would flash the project
          // page while the user is on Home.
            const contextTabId = this.contextTabId;
            const contextTab = this.tabs.find((entry) => entry.tabId === contextTabId);
            const repairEpoch = ++this.activationEpoch;
            const isCurrent = () => this.activationEpoch === repairEpoch
              && this.tabs.some((entry) => entry.tabId === contextTabId);
            this.persist();
            if (contextTab && await this.ensureWorkspaceContext(contextTab, isCurrent) && isCurrent()) {
              if (hasOnlineProjectId(contextTab)) {
                await deps.online.selectNode("project", contextTab.projectId);
                if (!isCurrent() || deps.online.activeWorkspaceId !== contextTab.workspaceRef.workspaceId) return;
              } else if (hasProjectLocator(contextTab)) {
                const node = findProjectNode(deps.workspace.tree, contextTab.projectLocator);
                if (!node) {
                  this.markOffline(contextTab.tabId, `本地项目 locator 在当前树中不存在: ${contextTab.projectName}`);
                  return;
                }
                deps.tree.select(node);
              } else return;
              if (!isCurrent()) return;
              this.offlineTabIds = this.offlineTabIds.filter((id) => id !== contextTabId);
              await deps.onProjectActivated?.(contextTab, isCurrent);
            }
          }
          this.persist();
        } finally {
          closingTabs.delete(tabId);
        }
      },

      /** 持久化签结构（不变量 5：只记签结构，草稿/离线态不落盘；成签/关签/切签成功后自动调用）。 */
      persist(): void {
        const selectedTabId = this.selectedPage.kind === "project" ? this.selectedPage.tabId : null;
        const index = selectedTabId !== null ? this.tabs.findIndex((t) => t.tabId === selectedTabId) : -1;
        writePersistedTabs(storage, {
          tabs: this.tabs.map((t) => hasProjectLocator(t)
            ? { workspaceRef: { ...t.workspaceRef }, projectLocator: { ...t.projectLocator }, projectName: t.projectName }
            : { workspaceRef: { ...t.workspaceRef }, projectId: t.projectId, projectName: t.projectName }),
          activeIndex: index >= 0 ? index : null,
        });
      },

      /**
       * 启动按签恢复（不变量 5，App 组合根任务 5 接线）：逐签重建——本地签重开目录、
       * 在线签 activateWorkspace（内部 token 验证），失败签标记离线（禁用态可再激活）；
       * 持久化的活跃签未离线则走完整激活编排（项目选中 + 钩子），离线/无记录 → null 回主页。
       * 全程不抛（存储损坏降级空签表；恢复失败以离线态呈现，不阻塞启动）。
       */
      async restore(): Promise<void> {
        const epoch = ++this.activationEpoch;
        const isCurrent = () => this.activationEpoch === epoch;
        this.restoring = true;
        try {
          const persisted = readPersistedTabs(storage);
          this.tabs = [];
          this.selectedPage = { kind: "home" };
          this.contextTabId = null;
          this.offlineTabIds = [];
          this.seq = 0;
          this.tabs = persisted.tabs.map((row) => ({ tabId: `tab-${++this.seq}`, ...row }));
          let activeId = persisted.activeIndex === null ? undefined : this.tabs[persisted.activeIndex]?.tabId;
          const roots = new Map<string, Promise<string>>();
          const retained: ProjectTab[] = [];
          let changed = false;
          for (const tab of this.tabs) {
            if (!isCurrent()) return;
            if (hasProjectLocator(tab) && deps.workspace.resolveRoot) {
              const previousRoot = tab.workspaceRef.dir;
              let resolved = roots.get(previousRoot);
              if (!resolved) {
                resolved = deps.workspace.resolveRoot(previousRoot);
                roots.set(previousRoot, resolved);
              }
              try {
                const dir = await resolved;
                if (!isCurrent()) return;
                if (dir !== previousRoot) {
                  tab.workspaceRef = { kind: "local", dir };
                  changed = true;
                }
                const duplicate = retained.find((entry) => sameTabIdentity(entry, tab));
                if (duplicate) {
                  if (activeId === tab.tabId) activeId = duplicate.tabId;
                  changed = true;
                  continue;
                }
              } catch (error) {
                if (!isCurrent()) return;
                this.markOffline(tab.tabId, error instanceof Error ? error.message : String(error));
              }
              retained.push(tab);
              continue;
            }
            if (hasOnlineProjectId(tab) && deps.online.prepareWorkspace) {
              if (!tab.workspaceRef.ownerId || !tab.workspaceRef.baseUrl) {
                this.markOffline(tab.tabId,"online-tab-server-unknown");
                retained.push(tab);
                continue;
              }
              if (tab.tabId !== activeId) {
                retained.push(tab);
                continue;
              }
            }
            await this.ensureWorkspaceContext(tab, isCurrent);
            if (!isCurrent()) return;
            if (hasOnlineProjectId(tab) && !tab.workspaceRef.baseUrl && !this.isTabOffline(tab.tabId)) {
              const baseUrl = normalizeOnlineBaseUrl(deps.online.sessions[tab.workspaceRef.workspaceId]?.baseUrl);
              if (baseUrl) {
                tab.workspaceRef = { ...tab.workspaceRef, baseUrl };
                changed = true;
              }
            }
            retained.push(tab);
          }
          this.tabs = retained;
          if (activeId !== undefined && !this.offlineTabIds.includes(activeId)) {
            this.restoring = false;
            await this.activateTab(activeId);
            return;
          }
          this.selectedPage = { kind: "home" }; // 活跃签离线/无活跃记录 → 留在主页
          if (changed) this.persist();
        } finally {
          if (isCurrent()) this.restoring = false;
        }
      },
    },
  })(createPinia());
}

export type TabsStore = ReturnType<typeof createTabsStore>;

/** createEvictProjectSessions 依赖（结构化最小面，测试可传真实 store 或 spy）。 */
export interface EvictProjectSessionsDeps {
  /** 本地编辑器 store：按槽元数据 projectId 驱逐该项目的编辑会话槽（任务 5 审查重要 1）。 */
  editor: Pick<ReturnType<typeof useEditorStore>, "evictProject">;
  /** 在线 store：按 `<projectId>/` 前缀驱逐驻留工作区缓冲槽。 */
  online: Pick<OnlineStore, "evictProjectBuffers"> & Partial<Pick<OnlineStore, "sessions" | "sessionFor">>;
  /** 本地工作流草稿：只卸载其 root 与项目均归属于被关闭签的会话。 */
  workflowDesign?: Pick<ReturnType<typeof useWorkflowDesignStore>, "root" | "locator" | "unload">;
  /** Request tab lifecycle is closed before the owning project sessions are evicted. */
  requestTabs?: Pick<RequestTabsStore, "closeProject">;
  /** Recheck the project after asynchronous cleanup, before removing all its sessions. */
  canEvictLocal?: (root: string, locator: ProjectLocator) => boolean;
  /** Main-process Mock instance owned by this exact physical root and full project locator. */
  mockProjectClose?: (root: string, locator: ProjectLocator) => Promise<void> | void;
}

/** 按完整 locator 查找项目节点，避免同 id 跨 group/workspace 的碰撞。 */
export function findProjectNode(root: LocalRootTreeNodeDTO | null, locator: ProjectLocator): LocalProjectTreeNodeDTO | null {
  for (const group of root?.children ?? []) {
    for (const project of group.children ?? []) {
      if (project.kind === "project" && sameProjectLocator(project.locator, locator)) return project;
    }
  }
  return null;
}

/**
 * 关签驱逐真实实现（计划 C 任务 4，不变量 3：关签=项目关闭；任务 5 审查重要 1 改元数据
 * 驱动）——组装出 tabs deps 的 `evictProjectSessions` 钩子（App 组合根接 ProjectTabs 时
 * 传入 createTabsStore）：
 * - 本地签：按完整 locator + 根驱逐 editor 会话，并仅卸载同 root/project 的工作流会话；
 * - 在线签：按 projectId 前缀（`<projectId>/`）驱逐该驻留工作区缓冲表槽（`online.evictProjectBuffers`）。
 * 清理异常沿用警告。请求取消未确认或清理时出现新请求签时返回 false，保留项目。
 */
export function createEvictProjectSessions(
  deps: EvictProjectSessionsDeps,
): (tab: ProjectTab) => Promise<void | false> | void | false {
  return (tab) => {
    try {
      if (hasOnlineProjectId(tab)) {
        const baseUrl = tab.workspaceRef.baseUrl;
        if (deps.online.sessionFor && (!baseUrl || !tab.workspaceRef.ownerId)) return;
        const session = deps.online.sessionFor ? deps.online.sessionFor(tab.workspaceRef) : deps.online.sessions?.[tab.workspaceRef.workspaceId];
        if (baseUrl !== normalizeOnlineBaseUrl(session?.baseUrl)) return;
        if (deps.online.sessionFor) deps.online.evictProjectBuffers(tab.workspaceRef.workspaceId,tab.projectId,tab.workspaceRef);
        else deps.online.evictProjectBuffers(tab.workspaceRef.workspaceId, tab.projectId);
        return;
      }
      if (!hasProjectLocator(tab)) return;
      const evictEditorSessions = () => {
        if (deps.canEvictLocal?.(tab.workspaceRef.dir, tab.projectLocator) === false) return false as const;
        deps.editor.evictProject(tab.projectLocator, tab.workspaceRef.dir);
        const workflow = deps.workflowDesign;
        if (workflow?.root === tab.workspaceRef.dir && workflow.locator
          && sameProjectLocator(tab.projectLocator, workflow.locator)) workflow.unload();
      };
      const stopMock = deps.mockProjectClose?.(tab.workspaceRef.dir, tab.projectLocator);
      if (!deps.requestTabs && !stopMock) {
        return evictEditorSessions();
      }
      const closeProjectResources = async () => {
        if (stopMock && typeof (stopMock as Promise<void>).then === "function") {
          try { await stopMock; }
          catch (e) {
            console.warn(`关闭项目 Mock 失败（project=${JSON.stringify(tab.projectLocator)}）: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        if (deps.requestTabs && !await deps.requestTabs.closeProject(tab.workspaceRef.dir, tab.projectLocator, true)) return false as const;
        return evictEditorSessions();
      };
      return closeProjectResources().catch((e: unknown) => {
        const identity = JSON.stringify(tab.projectLocator);
        console.warn(`关签驱逐项目编辑会话失败（project=${identity}）: ${e instanceof Error ? e.message : String(e)}`);
      });
    } catch (e) {
      const identity = hasProjectLocator(tab) ? JSON.stringify(tab.projectLocator) : tab.projectId;
      console.warn(`关签驱逐项目编辑会话失败（project=${identity}）: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}
