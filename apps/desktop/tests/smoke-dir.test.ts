import fs from "node:fs";
import { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { createSmokeRoot, trackSmokeProcess } from "../scripts/smoke-cleanup.mjs";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test.each(["apicc-f1-credentials-", "apicc-f2b-host-"] as const)("removes the isolated %s smoke directory", async prefix => {
  const root = createSmokeRoot(prefix);
  await root.remove();
  expect(fs.existsSync(root.path)).toBe(false);
});

test("shutdown requests one tree kill and waits for the child and its pipes to close", async () => {
  const child = Object.assign(new ChildProcess(), { pid: 456 });
  const kill = vi.fn();
  const stop = trackSmokeProcess(child, kill);
  const done = vi.fn();
  const pending = stop().then(done);
  const repeated = stop();
  child.emit("exit", 1);
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  child.emit("close", 1);
  await Promise.all([pending, repeated]);
  expect(done).toHaveBeenCalledOnce();
  expect(kill).toHaveBeenCalledExactlyOnceWith(456);
});

test("an already closed process is not killed again", async () => {
  const child = Object.assign(new ChildProcess(), { pid: 456, exitCode: 1 });
  const kill = vi.fn();
  const stop = trackSmokeProcess(child, kill);
  child.emit("close", 1);
  await stop();
  expect(kill).not.toHaveBeenCalled();
});

test("kill failures and a timeout waiting for close both fail the smoke", async () => {
  const child = Object.assign(new ChildProcess(), { pid: 456 });
  await expect(trackSmokeProcess(child, () => { throw Error("taskkill failed"); })()).rejects.toThrow("taskkill failed");
  await expect(trackSmokeProcess(child, () => {}, 10)()).rejects.toThrow(/超时/);
});

test.each(["EBUSY", "EPERM", "ENOTEMPTY"])("retries a transient %s until the owned root is gone", async code => {
  const root = createSmokeRoot("apicc-smoke-dir-");
  try {
    fs.writeFileSync(join(root.path, "profile.db"), "fixture");
    const remove = vi.spyOn(fs, "rmSync").mockImplementationOnce(() => { throw Object.assign(Error(code), { code }); });
    await root.remove();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(root.path)).toBe(false);
  } finally {
    vi.restoreAllMocks();
    if (fs.existsSync(root.path)) await root.remove();
  }
});

test.each(["EBUSY", "EIO"])("persistent %s remains a failure and only transient errors are retried", async code => {
  const root = createSmokeRoot("apicc-smoke-dir-");
  try {
    vi.useFakeTimers();
    const remove = vi.spyOn(fs, "rmSync").mockImplementation(() => { throw Object.assign(Error(code), { code }); });
    const result = expect(root.remove()).rejects.toThrow(code);
    await vi.runAllTimersAsync();
    await result;
    expect(remove).toHaveBeenCalledTimes(code === "EBUSY" ? 10 : 1);
    expect(fs.existsSync(root.path)).toBe(true);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await root.remove();
  }
});

test("refuses a replacement at the same path between cleanup attempts", async () => {
  const root = createSmokeRoot("apicc-smoke-dir-");
  const other = createSmokeRoot("apicc-smoke-dir-");
  const original = root.path + ".original";
  try {
    vi.spyOn(fs, "rmSync").mockImplementationOnce(() => {
      fs.renameSync(root.path, original);
      fs.renameSync(other.path, root.path);
      throw Object.assign(Error("locked"), { code: "EBUSY" });
    });
    await expect(root.remove()).rejects.toThrow(/安全检查/);
    expect(fs.existsSync(root.path)).toBe(true);
  } finally {
    vi.restoreAllMocks();
    if (fs.existsSync(original)) {
      if (fs.existsSync(root.path)) fs.renameSync(root.path, other.path);
      fs.renameSync(original, root.path);
    }
    await root.remove();
    if (fs.existsSync(other.path)) await other.remove();
  }
});
