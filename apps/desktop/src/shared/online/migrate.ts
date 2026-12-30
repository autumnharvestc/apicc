/**
 * 迁移差异比对纯函数（M3-B 任务 3，简报裁定 D / 规格 §2 D8）：
 * - 拉取（planPull）：服务端 tree 的 files 清单与本地目录 hash 比对——同 path 同 hash 跳过，
 *   新路径 pulled、hash 不同 updated；永不删除本地多出的文件。
 * - 推送（planPush）：本地文件与服务端 tree 比对——新文件 baseVersion=0、已存在且 hash 不同
 *   带服务端 version 作 baseVersion 走 batch、同 hash 跳过——**从不盲目覆盖**（D8）。
 * **渲染层边界（关键 1 修复备案）**：本模块被 stores/online.ts 静态引入生产渲染入口，
 * sandbox 渲染进程拿不到 node 内置模块——因此本模块**禁止 import node:***；
 * hash 一律来自上游产出（服务端 tree 自带 hash；本地侧由 main 进程 scanDirFiles 产出），
 * planPush 直接比对 `remote.hash !== file.hash`，绝不在客户端重算。
 * 分批（chunk）对齐契约 ≤200/批上限。
 */
import type { OnlineTreeFile, OnlineTreeProject } from "./contract.js";
import { selectWorkspaceFile } from "@apitern/core/schema";

/** 本地文件行（scan 产物：/ 相对路径 + sha-256 hex + utf8 内容，结构对齐 main scanDirFiles）。 */
export interface LocalFileRow { path: string; hash: string; content: string }

/** Each existing side keeps its own name. An empty destination restores the source verbatim. */
export function migrationWorkspacePaths(localFiles: readonly LocalFileRow[], serverFiles: readonly OnlineTreeFile[]) {
  const local = selectWorkspaceFile(localFiles.map(file => file.path));
  const server = selectWorkspaceFile(serverFiles.map(file => file.path));
  return { local: local ?? server, server: server ?? local };
}

// —— 迁移映射桥换算（计划 C 任务 2）：本地名称树 ↔ 服务端实体寻址，纯函数（渲染层可引入）——

/** 本地名称树项目目录二元组（groups/<组>/projects/<名>/ 前缀；迁移映射桥的载荷单元）。 */
export interface ProjectDirRef { group: string; project: string }

/**
 * 本地名称路径的项目前缀解析：`groups/<组>/projects/<名>/...` → 目录二元组 + 项目内相对路径；
 * 非项目内路径（工作区根配置、groups/ 下散文件）→ null。
 */
export function parseProjectPrefix(path: string): { dir: ProjectDirRef; rest: string } | null {
  const match = /^groups\/([^/]+)\/projects\/([^/]+)\/(.+)$/.exec(path);
  if (!match) return null;
  return { dir: { group: match[1]!, project: match[2]! }, rest: match[3]! };
}

/**
 * push 换算：本地名称路径 → `<projectId>/<项目内相对路径>`（服务端实体寻址）；
 * 非项目内路径返回 null。调用方只允许已识别的工作区根配置绕过项目映射。
 */
export function toEntityPath(localPath: string, projectId: string): string | null {
  const parsed = parseProjectPrefix(localPath);
  return parsed ? `${projectId}/${parsed.rest}` : null;
}

/** pull 还原逐行产物：localPath = 还原结果；orphan = 项目内文件但项目/组名不可得（退化为实体路径原样落盘）；
 *  conflict = 同组同名项目碰撞的后行者（两个不同 projectId 的同名实体还原出**同一条**本地路径，
 *  按服务端清单顺序后行者标注——调用方计 failed + note，不进取数/落盘清单，保先行者正常还原）。 */
export interface LocalPathRow { serverPath: string; localPath: string; orphan: boolean; conflict?: boolean }

/**
 * pull 还原（服务端实体寻址 → 本地名称树）：`<projectId>/...` 首段查 tree.projects 得项目名、
 * 经 groupId 查 groups 清单得组名 → `groups/<组名>/projects/<项目名>/<项目内相对路径>`；
 * 根级文件（单段路径）原样且非孤儿；项目内文件但项目行缺席 / groupId 缺席 / 组名不在清单
 * （孤儿 projectId）→ 原样保留实体路径 + orphan 标注（调用方落盘退化并在 details 注记）。
 */
export function restoreLocalPaths(
  serverFiles: readonly OnlineTreeFile[],
  projects: readonly OnlineTreeProject[],
  groupNames: ReadonlyMap<string, string>,
): LocalPathRow[] {
  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
  const groupIdByProject = new Map(projects.filter((p) => p.groupId !== undefined).map((p) => [p.id, p.groupId as string]));
  const rows = serverFiles.map((file): LocalPathRow => {
    const [head, ...rest] = file.path.split("/");
    const projectName = rest.length > 0 && head !== undefined ? projectNameById.get(head) : undefined;
    const groupId = rest.length > 0 && head !== undefined ? groupIdByProject.get(head) : undefined;
    const groupName = groupId !== undefined ? groupNames.get(groupId) : undefined;
    if (rest.length === 0 || !projectName || !groupName) {
      // 根级文件（单段）原样合法；多段但名不可得 → 孤儿退化
      return { serverPath: file.path, localPath: file.path, orphan: rest.length > 0 };
    }
    return { serverPath: file.path, localPath: `groups/${groupName}/projects/${projectName}/${rest.join("/")}`, orphan: false };
  });
  // 同组同名项目碰撞护栏（计划 B：服务端允许同名并存；宽范围审查发现 1）：两个实体还原出
  // 同一条本地路径时，若两行都进取数/落盘，取数换算表后行覆盖先行（先行者内容取不回）且
  // 两行同路径落盘后写覆盖先写——静默丢内容。按服务端清单顺序后行者标 conflict，先到者得。
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.localPath)) row.conflict = true;
    else seen.add(row.localPath);
  }
  return rows;
}

export type PullFileAction = "pulled" | "updated" | "skipped";

export interface PullPlan {
  /** 需要取回内容的路径（pulled + updated），按服务端清单顺序。 */
  toFetch: string[];
  /** 逐文件动作明细（含 skipped）。 */
  details: Array<{ path: string; action: PullFileAction }>;
}

// Check the entire destination before chunking. Reject aliases on all hosts
// so a migration remains safe when the same workspace is opened on Windows.
export function checkMigrationTargets(paths: readonly string[], existing: readonly string[] = []): void {
  const files = new Map<string, string>();
  const dirs = new Map<string, string>();
  const pending = new Set<string>();
  function reserve(path: string, write: boolean) {
    const conflict = () => { throw new Error("迁移目标路径冲突，请先处理重名文件或目录：" + path); };
    const key = path.toLowerCase();
    if (dirs.has(key) || (files.has(key) && files.get(key) !== path) || (write && pending.has(key))) conflict();
    let parent = "";
    for (const part of path.split("/").slice(0, -1)) {
      parent = parent ? parent + "/" + part : part;
      const normalized = parent.toLowerCase();
      if (files.has(normalized) || (dirs.has(normalized) && dirs.get(normalized) !== parent)) conflict();
      dirs.set(normalized, parent);
    }
    files.set(key, path);
    if (write) pending.add(key);
  }
  for (const path of existing) reserve(path, false);
  for (const path of paths) reserve(path, true);
}

export function planPull(serverFiles: readonly OnlineTreeFile[], localFiles: readonly LocalFileRow[]): PullPlan {
  const roots = migrationWorkspacePaths(localFiles, serverFiles);
  const localByPath = new Map(localFiles.map((f) => [f.path, f.hash]));
  const toFetch: string[] = [];
  const details: PullPlan["details"] = [];
  for (const file of serverFiles) {
    const path = file.path === roots.server ? roots.local! : file.path;
    const localHash = localByPath.get(path);
    if (localHash === undefined) {
      toFetch.push(file.path);
      details.push({ path, action: "pulled" });
    } else if (localHash !== file.hash) {
      toFetch.push(file.path);
      details.push({ path, action: "updated" });
    } else {
      details.push({ path, action: "skipped" });
    }
  }
  checkMigrationTargets(details.map(row => row.path), localFiles.map(file => file.path));
  return { toFetch, details };
}

export interface PushPlan {
  /** batch push 条目：新文件 baseVersion=0，已存在且 hash 不同带服务端当前 version。 */
  entries: Array<{ path: string; content: string; baseVersion: number }>;
  /** 同 hash 跳过的本地路径。 */
  skipped: string[];
}

export function planPush(localFiles: readonly LocalFileRow[], serverFiles: readonly OnlineTreeFile[]): PushPlan {
  const roots = migrationWorkspacePaths(localFiles, serverFiles);
  const serverByPath = new Map(serverFiles.map((f) => [f.path, f]));
  const entries: PushPlan["entries"] = [];
  const skipped: string[] = [];
  for (const file of localFiles) {
    const path = file.path === roots.local ? roots.server! : file.path;
    const remote = serverByPath.get(path);
    if (!remote) {
      entries.push({ path, content: file.content, baseVersion: 0 });
    } else if (remote.hash !== file.hash) {
      entries.push({ path, content: file.content, baseVersion: remote.version });
    } else {
      skipped.push(path);
    }
  }
  return { entries, skipped };
}

/** 按 size 分批（size < 1 时按 1 处理），保持元素顺序。 */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size));
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += step) batches.push(items.slice(i, i + step));
  return batches;
}

