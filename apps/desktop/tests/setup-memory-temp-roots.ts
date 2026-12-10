import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { afterAll } from "vitest";

type OwnedTempRoot = { root: string; readonly pending: Promise<unknown> | null };

/**
 * 渲染层内存 API（createMemoryApi 的默认根）会把种子工作区真实写到临时目录；
 * 这里在每个测试文件结束后删除这些登记过的根，避免 apicc-memory-* 在临时目录里堆积。
 * 先等种子落盘收尾（最多 2 秒）并留出尾随写入时间；仍在写入的根不删，避免打断进行中的写入。
 * 只删临时目录内的路径；清理失败不影响断言。
 */
afterAll(async () => {
  const entries = (globalThis as { __apiccMemoryTempRoots?: OwnedTempRoot[] }).__apiccMemoryTempRoots;
  if (!entries) return;
  const snapshot = entries.splice(0);
  const pending = snapshot.map((entry) => entry.pending).filter((value): value is Promise<unknown> => value !== null);
  if (pending.length) {
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((done) => { setTimeout(done, 2000); }),
    ]);
  }
  await new Promise<void>((done) => { setTimeout(done, 50); });
  for (const entry of snapshot) {
    const writing = entry.pending;
    if (writing) {
      const settled = await Promise.race([
        writing.then(() => true, () => true),
        new Promise<boolean>((done) => { setTimeout(() => done(false), 0); }),
      ]);
      if (!settled) continue;
    }
    if (!resolve(entry.root).startsWith(resolve(tmpdir()) + sep)) continue;
    try { rmSync(entry.root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* 句柄未释放时留给系统清理 */ }
  }
});
