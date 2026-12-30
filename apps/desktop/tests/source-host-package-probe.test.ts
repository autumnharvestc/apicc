import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readdir, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { buildSourceHostResources } from "../../../packages/execution/scripts/build-source-host-resources.mjs";
import { packagedSourceHostProbe, startProbeDeadline, verifyDescendantExit } from "../scripts/source-host-package-probe.mjs";

const exec = promisify(execFile);
it("allows a late startup batch like CI157, then clears both deadlines after collection", () => {
  vi.useFakeTimers();
  try {
    const expired = vi.fn();
    const clock = startProbeDeadline(expired);
    vi.advanceTimersByTime(15_067);
    clock.started();
    vi.advanceTimersByTime(6);
    clock.assertInTime();
    clock.dispose();
    vi.advanceTimersByTime(60_000);
    expect(clock.signal.aborted).toBe(false);
    expect(expired).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it.each(["startup", "execution"] as const)("rejects a late %s result before queued timers get to run", phase => {
  let now = 0;
  const expired = vi.fn();
  const clock = startProbeDeadline(expired, () => now);
  try {
    if (phase === "execution") {
      now = 100;
      clock.started();
      now += 15_001;
    } else {
      now = 30_001;
      clock.started();
    }
    expect(() => clock.assertInTime()).toThrow("SYNC_INTERRUPTED");
    expect(clock.signal.aborted).toBe(true);
    expect(expired).toHaveBeenCalledExactlyOnceWith(phase);
  } finally { clock.dispose(); }
});

it.each(["startup", "execution"] as const)("keeps a hard %s deadline even with duplicate or late frames", phase => {
  vi.useFakeTimers();
  try {
    const expired = vi.fn();
    const clock = startProbeDeadline(expired);
    if (phase === "execution") {
      vi.advanceTimersByTime(29_999);
      clock.started();
      vi.advanceTimersByTime(14_999);
      clock.started();
    } else vi.advanceTimersByTime(29_999);
    expect(clock.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    clock.started();
    vi.advanceTimersByTime(60_000);
    expect(clock.signal.aborted).toBe(true);
    expect(expired).toHaveBeenCalledExactlyOnceWith(phase);
    clock.dispose();
  } finally { vi.useRealTimers(); }
});

it("only accepts a complete positive PID and explicit ESRCH as evidence of descendant exit", () => {
  const missing = vi.fn(() => { throw Object.assign(Error(), { code: "ESRCH" }); });
  for (const value of ["", "0", "-1", "12x", "1e2", "9007199254740993"]) {
    expect(() => verifyDescendantExit(value, missing)).toThrow();
  }
  expect(missing).not.toHaveBeenCalled();
  expect(() => verifyDescendantExit("123", () => true)).toThrow();
  expect(() => verifyDescendantExit("123", () => { throw Object.assign(Error(), { code: "EPERM" }); })).toThrow();
  expect(verifyDescendantExit("123", missing)).toBe(123);
  expect(missing).toHaveBeenCalledWith(123);
});

let applicationDirectory: string;
let resources: string;
beforeAll(async () => {
  applicationDirectory = await mkdtemp(join(tmpdir(), "apicc-package-probe-"));
  resources = join(applicationDirectory, "resources");
  // Use the real packaged resource paths and native helper without rebuilding a
  // desktop directory package for each failure-path test. Actual ASAR execution
  // remains a separate package smoke check.
  const execution = join(resources, "app.asar/node_modules/@apitern/execution");
  const sourceHost = join(execution, "dist/source-host");
  await mkdir(sourceHost, { recursive: true });
  await writeFile(join(resources, "app.asar/package.json"), '{"type":"module"}');
  await copyFile(fileURLToPath(new URL("../../../packages/execution/package.json", import.meta.url)), join(execution, "package.json"));
  const sourceDirectory = fileURLToPath(new URL("../../../packages/execution/src/source-host/", import.meta.url));
  for (const name of await readdir(sourceDirectory)) if (name.endsWith(".ts")) {
    await writeFile(join(sourceHost, name.slice(0, -3) + ".js"), ts.transpileModule(await readFile(join(sourceDirectory, name), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText);
  }
  await buildSourceHostResources({ outputDirectory: join(resources, "app.asar.unpacked/node_modules/@apitern/execution/dist/source-host"), platform: process.platform });
// The resource builder itself gives the Windows compiler up to 60 seconds.
}, 75_000);
afterAll(async () => {
  if (applicationDirectory) await rm(applicationDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

async function runProbe(privateRoot: string, prefix = "") {
  const script = prefix + packagedSourceHostProbe(resources, privateRoot);
  return exec(process.execPath, ["-e", script], { windowsHide: true, timeout: 60_000 }).then(
    result => ({ code: 0, ...result }),
    error => ({ code: error.code, stdout: String(error.stdout), stderr: String(error.stderr) }),
  );
}
function expectSafeEvents(events: Record<string, unknown>[]) {
  const allowedKeys = new Set(["ms", "kind", "pid", "batch", "pidPublished", "activeZero", "exitCode", "code"]);
  const allowedKinds = new Set(["helper-spawn", "started", "collected-frame", "uncollected-frame", "helper-error", "helper-exit", "helper-close", "kill-requested", "observation-limit", "unexpected-frame", "invalid-frame", "startup-timeout", "execution-timeout"]);
  expect(events.length).toBeGreaterThan(0); expect(events.length).toBeLessThanOrEqual(16);
  for (const event of events) {
    expect(Object.keys(event).every(key => allowedKeys.has(key))).toBe(true);
    expect(allowedKinds.has(event.kind as string)).toBe(true);
    for (const [key, value] of Object.entries(event)) if (key !== "kind") {
      expect(value === null || typeof value === "boolean" || (typeof value === "number" && Number.isSafeInteger(value))).toBe(true);
    }
  }
}

it.runIf(process.platform === "win32")("checks a real descendant and cleans a fixture after proved collection", async () => {
  const privateRoot = join(applicationDirectory, "normal"); await mkdir(privateRoot);
  const result = await runProbe(privateRoot);
  expect(result.code).toBe(0); expect(result.stdout).toContain("PACKAGED_SOURCE_HOST_READY");
  const events = result.stdout.split(/\r?\n/).filter(line => line.startsWith("PACKAGED_SOURCE_HOST_LIFECYCLE ")).map(line => JSON.parse(line.slice("PACKAGED_SOURCE_HOST_LIFECYCLE ".length)));
  expectSafeEvents(events);
  expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "started", batch: expect.any(Number) }), expect.objectContaining({ kind: "collected-frame", batch: expect.any(Number), activeZero: true, exitCode: 0 }), expect.objectContaining({ kind: "helper-close", code: 0 })]));
  expect(await readdir(privateRoot)).toEqual([]);
}, 65_000);

// Breakage caught: an actual helper death without collection proof deletes the
// only fixture and loses bounded lifecycle evidence before reporting failure.
it.runIf(process.platform === "win32")("retains the fixture and only safe lifecycle evidence when the native helper dies without proof", async () => {
  const privateRoot = join(applicationDirectory, "uncollected"); await mkdir(privateRoot);
  const terminateHelper = `(()=>{const cp=require('node:child_process'),spawn=cp.spawn;cp.spawn=function(...args){const child=spawn(...args);if(require('node:path').basename(args[0])==='owned-process.exe')child.once('spawn',()=>child.kill());return child;};require('node:module').syncBuiltinESMExports();})();`;
  const result = await runProbe(privateRoot, terminateHelper);
  expect(result.code).toBe(1); expect(result.stderr).toContain("SYNC_PROCESS_UNCOLLECTED");
  const retained = await readdir(privateRoot);
  expect(retained).toHaveLength(1);
  expect(retained[0]).toMatch(/^packaged-source-/);
  const bytes = await readFile(join(privateRoot, retained[0]!, "source-host-lifecycle.json"), "utf8");
  expect(Buffer.byteLength(bytes)).toBeLessThan(8192);
  const observation = JSON.parse(bytes);
  expect(observation).toMatchObject({ code: "SYNC_PROCESS_UNCOLLECTED", collectionUnknown: true, privateFixtureRetained: true });
  expect(observation.events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "helper-spawn" }), expect.objectContaining({ kind: "helper-close" })]));
  expectSafeEvents(observation.events);
  const allowedKeys = new Set(["code", "stage", "collectionUnknown", "privateFixtureRetained", "events"]);
  expect(Object.keys(observation).every(key => allowedKeys.has(key))).toBe(true);
  expect(bytes).not.toContain(privateRoot);
  expect(bytes).not.toContain("toolPath"); expect(bytes).not.toContain("SystemRoot");
  expect(bytes).not.toContain("stdout"); expect(bytes).not.toContain("stderr");
}, 65_000);

it.runIf(process.platform === "win32")("retains the evidence when Windows denies the descendant liveness check", async () => {
  const privateRoot = join(applicationDirectory, "denied"); await mkdir(privateRoot);
  const deny = `{const kill=process.kill;process.kill=function(pid,signal){if(signal===0)throw Object.assign(Error("private-os-error"),{code:"EPERM"});return kill.apply(this,arguments)};}`;
  const result = await runProbe(privateRoot, deny);
  expect(result.code).toBe(1);
  expect(result.stdout).not.toContain("PACKAGED_SOURCE_HOST_READY");
  expect(result.stderr).not.toContain("private-os-error");
  const retained = await readdir(privateRoot);
  expect(retained).toHaveLength(1);
  const receipt = JSON.parse(await readFile(join(privateRoot, retained[0]!, "source-host-lifecycle.json"), "utf8"));
  expect(receipt).toMatchObject({ code: "EPERM", stage: "descendant-state", collectionUnknown: true, privateFixtureRetained: true });
  expectSafeEvents(receipt.events);
}, 65_000);
