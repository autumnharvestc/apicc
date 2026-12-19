import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const prefixes = new Set(["apicc-smoke-dir-", "apicc-f1-credentials-", "apicc-f2b-host-"]);
const retryable = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);

// Keep the identity captured before launch. Never take a deletion target from the child.
export function createSmokeRoot(prefix) {
  if (!prefixes.has(prefix)) throw new Error("未知的冒烟临时目录前缀");
  const parent = fs.realpathSync(tmpdir());
  const path = fs.mkdtempSync(join(parent, prefix));
  const original = fs.lstatSync(path, { bigint: true });
  return {
    path,
    async remove() {
      // Chromium's last profile handle may still be closing after taskkill returns.
      // Bound the wait across the whole tree, including nested directories.
      for (let attempt = 0; ; attempt++) {
        const current = fs.lstatSync(path, { bigint: true });
        if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== original.dev
            || current.ino !== original.ino || dirname(path) !== parent || fs.realpathSync(path) !== path) {
          throw new Error(`安全检查失败，拒绝清理冒烟临时根：${path}`);
        }
        try {
          fs.rmSync(path, { recursive: true, force: false });
          return;
        } catch (error) {
          if (!retryable.has(error.code) || attempt >= 9) throw error;
          await new Promise(resolve => setTimeout(resolve, 125 * (attempt + 1)));
        }
      }
    },
  };
}

function killTree(pid) {
  const result = spawnSync("taskkill.exe", ["/pid", String(pid), "/T", "/F"], {
    windowsHide: true, encoding: "utf8", timeout: 5_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`taskkill 退出码 ${result.status}，PID ${pid}，${result.stderr.trim()}`);
}

// Subscribe immediately so an early close cannot be missed. The watchdog and
// normal completion must join the same shutdown, even if the PID is reused.
export function trackSmokeProcess(child, terminate = killTree, timeoutMs = 5_000) {
  const closed = new Promise(resolve => child.once("close", resolve));
  let stopping;
  async function stop() {
    if (child.pid && child.exitCode === null && child.signalCode === null) terminate(child.pid);
    let timer;
    try {
      await Promise.race([closed, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`等待进程关闭超时，PID ${child.pid}`)), timeoutMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  return () => stopping ??= stop();
}
