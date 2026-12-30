/**
 * 迁移的 main 进程文件面（M3-B 任务 3，简报裁定 D）：本地目录扫描与写盘。
 * - 扫描（scanDirFiles）：递归读取文本文件，跳过生成物目录（`.apicc/` 运行历史、`.git/`），
 *   产出 `/` 分隔的相对路径 + sha-256 hash + utf8 内容——与服务端 tree 的 path 口径一致
 *   （§2 D6：服务端目录树与本地工作区完全同构）。选型说明：推送差异直接以目录遍历的
 *   原文为源（服务端只当字节管家），不经 M1 fileStorage 的模型序列化——模型往返会重排
 *   YAML 字段导致同内容 hash 漂移，破坏「同 hash 跳过」语义。
 * - 写盘（writeFiles）：相对路径先过契约 OnlinePathSchema（禁 `..`/绝对路径/反斜杠/空段）
 *   再做包含性校验（resolve 后必须仍位于目标目录内），逐文件 mkdir -p 写入。
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { findWorkspaceFile, isWorkspaceFilePath, selectWorkspaceFile, WorkspaceFileConflictError } from "@apitern/core";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { OnlinePathSchema } from "../../shared/online/contract.js";
import { checkMigrationTargets, parseProjectPrefix, type ProjectDirRef } from "../../shared/online/migrate.js";

/** 生成物隔离目录（规格 §8）：迁移扫描/推送永不触碰。 */
const SKIP_DIRS = new Set([".apicc", ".git"]);

// The synchronization index and rollback store belong to the local sync engine.
// A legacy directory transfer must not publish or replace those files.
function privatePath(path: string): boolean {
  return path.split("/").some(segment => SKIP_DIRS.has(segment.toLowerCase()))
    || /^(?:groups\/[^/]+\/projects\/[^/]+|\d+)\/synchronization(?:\.yaml)?(?:\/|$)/i.test(path);
}

function checkedRoot(root: string) {
  const path = resolve(root);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`目录不存在或不是目录: ${root}`);
  const actual = realpathSync.native(path);
  for (const selected of [path, actual]) {
    const segments = selected.split(sep);
    if (segments.some(segment => SKIP_DIRS.has(segment.toLowerCase()))
      || /(?:^|\/)(?:groups\/[^/]+\/projects\/[^/]+|\d+)\/synchronization(?:\.yaml)?(?:\/|$)/i.test(segments.join("/"))) {
      throw new Error("不能迁移工作区私有目录，请选择工作区根目录");
    }
  }
  return { path: actual, marker: findWorkspaceFile(actual) };
}

function checkFilePath(path: string) {
  if (!OnlinePathSchema.safeParse(path).success || privatePath(path)
    || path.split("/").some(segment => /[:\x00-\x1f]|[. ]$/.test(segment)
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)
      || (isWorkspaceFilePath(segment.toLowerCase()) && !isWorkspaceFilePath(path)))) {
    throw new Error(`迁移路径非法或包含其他工作区: ${path}`);
  }
}

/**
 * 扫描产物行：path/hash/content 之上再带 projectDir（计划 C 任务 2）——
 * `groups/<组>/projects/<名>/` 前缀解析出的目录二元组（映射桥载荷单元）；
 * 根配置与 groups/ 下散文件为 null，不参与项目映射。
 */
export interface ScannedFile { path: string; hash: string; content: string; projectDir: ProjectDirRef | null }

/**
 * 与服务端同口径的内容指纹（§3.4：sha-256 hex utf8）。
 * **main 进程专用**（关键 1 修复备案）：渲染层 sandbox 无 node:crypto，hash 比对在渲染层
 * 一律用上游产出的 hash（服务端 tree 自带 / 本函数扫描产出），绝不在客户端重算。
 */
export function hashContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** 递归扫描目录下的文本文件（utf8）；目录不存在抛可读错误。 */
export function scanDirFiles(root: string): ScannedFile[] {
  const base = checkedRoot(root);
  const files: ScannedFile[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const path = relative(base.path, full).split(sep).join("/");
      if (privatePath(path)) continue;
      checkFilePath(path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1) throw new Error(`迁移不能读取链接或特殊文件: ${path}`);
      const content = readFileSync(full, "utf8");
      files.push({ path, hash: hashContent(content), content, projectDir: parseProjectPrefix(path)?.dir ?? null });
    }
  };
  walk(base.path);
  return files;
}

/** 逐文件写入目标目录（校验全部通过才开始写，避免半途越界写入）。返回写入的相对路径清单。 */
export function writeFiles(root: string, files: ReadonlyArray<{ path: string; content: string }>): string[] {
  const base = checkedRoot(root);
  const incoming = selectWorkspaceFile(files.map(file => file.path));
  if (incoming && base.marker && incoming !== base.marker) throw new WorkspaceFileConflictError();
  checkMigrationTargets(files.map(file => file.path));
  const targets = files.map((file) => {
    checkFilePath(file.path);
    const full = resolve(base.path, file.path);
    if (!full.startsWith(base.path + sep)) throw new Error(`迁移写入路径越出目标目录: ${file.path}`);
    let parent = base.path;
    for (const segment of file.path.split("/").slice(0, -1)) {
      parent = join(parent, segment);
      const stat = lstatSync(parent, { throwIfNoEntry: false });
      if (stat && (!stat.isDirectory() || findWorkspaceFile(parent))) throw new Error(`迁移目标目录不安全或属于其他工作区: ${file.path}`);
    }
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error(`迁移不能写入链接或特殊文件: ${file.path}`);
    return { full, path: file.path, content: file.content };
  });
  const written: string[] = [];
  for (const target of targets) {
    mkdirSync(dirname(target.full), { recursive: true });
    writeFileSync(target.full, target.content, "utf8");
    written.push(target.path);
  }
  return written;
}
