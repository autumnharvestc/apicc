// 打包冒烟脚本（任务 9 五级冒烟的入库简化版，宽审查修复 4）：
//   1. 存活：spawn release/win-unpacked/ApiTern-Desktop.exe，8 秒后探活（未退出 = 存活）
//   2. 输出：stderr/stdout 扫 FATAL / Cannot find module / ERR_MODULE_NOT_FOUND
//   3. 加载标题：CDP 轮询，断言 renderer 产品标题且 url 指向 asar 内 dist-renderer
// 取舍：原临时脚本的层级 4（Runtime.evaluate 读 window.apicc 桥接频道）与层级 5
// （wsOpen/treeGet E2E IPC）依赖 CDP 长连接驱动，属一次性深检，不入库；
// 本脚本覆盖打包产物「能起、无致命错、renderer 加载成功」三道底线，日常回归够用。
// 前置：先执行 `pnpm -C apps/desktop dist:dir` 产出 release/win-unpacked/。
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { PRODUCT_NAME, waitForRendererReady } from "./smoke-readiness.mjs";
import { createSmokeRoot, trackSmokeProcess } from "./smoke-cleanup.mjs";
import { packagedSourceHostProbe } from './source-host-package-probe.mjs';

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let packageDir;
let explicitExe;
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === "--package-dir" && args[index + 1]) packageDir = args[++index];
  else if (args[index] === "--exe" && args[index + 1]) explicitExe = args[++index];
  else throw new Error(`未知或缺少参数: ${args[index]}`);
}
if (packageDir && explicitExe) throw new Error("--package-dir 与 --exe 不能同时使用");
const exePath = explicitExe
  ? explicitExe
  : packageDir
    ? join(packageDir, "ApiTern-Desktop.exe")
    : join(desktopDir, "release", "win-unpacked", "ApiTern-Desktop.exe");
const ALIVE_WAIT_MS = 8_000;
const CDP_TIMEOUT_MS = 20_000;

const failures = [];
const ok = (msg) => console.log(`[OK]   ${msg}`);
const fail = (msg) => {
  failures.push(msg);
  console.log(`[FAIL] ${msg}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 申请一个临时空闲端口（close 后供 electron 独占，冒烟场景可接受微小竞态）。 */
function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

if (process.platform !== "win32" || !existsSync(exePath)) {
  console.error(`未找到打包产物 ${exePath}——请先执行 Windows Electron 打包命令`);
  process.exit(1);
}

// Load actual packaged pure subpaths in Electron's Node host; never the source tree's node_modules.
const resources = join(dirname(exePath), 'resources');
for (const name of ['index.html','viewer.js','viewer.css']) {
  if (!existsSync(join(resources, 'share-viewer', name))) { console.error(`独立公开 viewer 缺少 ${name}`); process.exit(1); }
}
const pureProbe = `const assert=require('node:assert/strict');const {createRequire}=require('node:module');const path=require('node:path');const local=createRequire(path.join(${JSON.stringify(resources)},'app.asar','package.json'));assert.equal(local('./dist-electron/shared/channels.js').IpcChannel.OnlineCollaboration,'online:collaboration');const safe=local('@apitern/core/collaboration/shared');const view=local('@apitern/core/collaboration/presentation');const client=local('@apitern/execution/client/collaboration');assert.equal(typeof safe.PublicArtifactDtoSchema.parse,'function');assert.equal(typeof view.renderPublicArtifactHtml,'function');assert.equal(typeof client.createMemberCollaborationClient,'function');console.log('PACKAGED_COLLABORATION_PURE_EXPORTS_READY');`;
const pure = spawnSync(exePath, ['-e', pureProbe], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true, timeout: 30000 });
if (pure.status !== 0 || !pure.stdout.includes('PACKAGED_COLLABORATION_PURE_EXPORTS_READY')) { console.error(`打包协作纯入口加载失败（exit ${pure.status}）：${pure.stderr}`); process.exit(1); }
ok('实际包的协作 IPC/Core 纯子路径及独立 viewer 资源可加载');

// The online acceptance launcher verifies physical files from Electron's Node
// host, then loads modules through its virtual ASAR filesystem in that process.
const inventory = createSmokeRoot("apicc-smoke-dir-");
try {
  const archive = join(inventory.path, "app.asar");
  copyFileSync(join(resources, "app.asar"), archive);
  const digest = data => createHash("sha256").update(data).digest("hex");
  const list = digest(readFileSync(archive)) + "  app.asar\n";
  writeFileSync(join(inventory.path, "SHA256SUMS.txt"), list);
  const probe = `
    const assert = require("node:assert/strict");
    const root = ${JSON.stringify(inventory.path)};
    const manifest = require("node:path").join(root, "SHA256SUMS.txt");
    const wrong = "0".repeat(64) + "  app.asar\\n";
    import(${JSON.stringify(new URL("../../../scripts/acceptance/verify-files.mjs", import.meta.url).href)}).then(async ({verifyFiles}) => {
      assert.equal(await verifyFiles(root, {anchor: ${JSON.stringify(digest(list))}}), 1);
      require("node:fs").writeFileSync(manifest, wrong);
      const anchor = require("node:crypto").createHash("sha256").update(wrong).digest("hex");
      await assert.rejects(verifyFiles(root, {anchor}), /文件摘要不符/);
      assert.ok(require(require("node:path").join(root, "app.asar", "package.json")).name);
      console.log("PACKAGED_INVENTORY_READY");
    }).catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const checked = spawnSync(exePath, ["-e", probe], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", windowsHide: true, timeout: 30_000,
  });
  if (checked.status !== 0 || !checked.stdout.includes("PACKAGED_INVENTORY_READY")) {
    throw new Error(`实际包验收文件检查失败（${checked.error?.code ?? checked.status}）${checked.stderr}`);
  }
  ok("实际包可核准归档、拒绝错误摘要并继续加载内部模块");
} finally {
  await inventory.remove();
}

const smokeRoot = createSmokeRoot("apicc-smoke-dir-");
const temporaryRoot = smokeRoot.path;
const privateRoots = ["profile", "workspace", "history", "credentials", "user-home"].map((name) => join(temporaryRoot, name));
for (const root of privateRoots) mkdirSync(root, { recursive: true });
// Allow for startup (30s), execution (15s), the owned process's cancellation
// window (9s) and host startup/diagnostics before the outer watchdog intervenes.
const sourceHost = spawnSync(exePath, ['-e', packagedSourceHostProbe(resources, privateRoots[3])], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
if (sourceHost.status !== 0 || !sourceHost.stdout.includes('PACKAGED_SOURCE_HOST_READY')) {
  console.error(`实际打包 source-host/helper 执行失败（${sourceHost.error?.code ?? 'exit ' + sourceHost.status}）：${sourceHost.stdout}\n${sourceHost.stderr}`);
  console.error(`失败现场临时根保留：${temporaryRoot}`);
  process.exit(1);
}
console.log(sourceHost.stdout.trim());
ok('实际包 source-host 物理 helper 已收集真实后代，缺工具诊断有限可读');
const safeTempRoot = realpathSync(temporaryRoot);
const systemTempRoot = realpathSync(tmpdir());
if (dirname(safeTempRoot) !== systemTempRoot || !/^apicc-smoke-dir-[a-z0-9-]+$/i.test(safeTempRoot.slice(systemTempRoot.length + 1))) {
  throw new Error("smoke 临时根不在预期的系统临时目录中");
}
for (const root of privateRoots) {
  const resolved = realpathSync(root);
  if (!resolved.startsWith(`${safeTempRoot}\\`)) throw new Error("smoke 私有根逃逸临时根");
}
const port = await pickFreePort();
const environment = { ...process.env, APICC_SMOKE_DIR: privateRoots[1], APICC_SMOKE_ISOLATED_ROOT: safeTempRoot, APICC_SMOKE_HIDE_WINDOW: "1" };
delete environment.ELECTRON_RUN_AS_NODE;
const memberLink = "apitern://member/copy/1/2/41/5/" + "a".repeat(64) + "?server=https%3A%2F%2Fexample.test";
const child = spawn(exePath, [`--remote-debugging-port=${port}`, `--user-data-dir=${privateRoots[0]}`, memberLink], { windowsHide: true, env: environment });
const stop = trackSmokeProcess(child);
child.once("error", error => fail(`冒烟进程错误：${error.message}`));
const startedAt = Date.now();
let output = "";
child.stdout.on("data", (d) => (output += d));
child.stderr.on("data", (d) => (output += d));

// 退出事件只能同步处理。stop 首次调用会同步结束进程树，正常路径还会等待 close。
const stopOnExit = () => { void stop().catch(error => console.error(error.message)); };
process.once("exit", stopOnExit);
const timeout = setTimeout(() => {
  fail("总超时（60s）未完成冒烟");
  stopOnExit();
}, 60_000);

try {
  // —— 3. 加载标题：CDP /json/list 断言 renderer 页已加载 ——
  if (child.exitCode !== null) {
    fail("进程已退出，跳过 CDP 加载标题检查");
  } else {
    const deadline = Date.now() + CDP_TIMEOUT_MS;
    let targets = null;
    let ws;
    const readinessTimeout = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("CDP 就绪预算已耗尽");
      return Math.min(5000, remaining);
    };
    const documentExpression = `({ url: location.href, readyState: document.readyState,
      title: document.title, children: document.querySelector('#app')?.children.length ?? -1,
      icon: document.querySelector('[data-testid=topbar] img.app-icon')?.naturalWidth,
      memberPending: document.querySelectorAll('[data-testid=member-target]').length === 1 &&
        !document.querySelector('[data-testid=member-open],[data-testid=member-destination]'),
      collaboration: typeof window.apicc?.onlineCollaboration })`;
      // —— 4. 挂载非空：title 只证 index.html，渲染层模块求值崩溃（如 native 面误入渲染
      // bundle）会让 #app 空白而 title 照常——本检查由 2026-09-06 用户白屏报告引入。
      try {
        let mid = 0;
        const pending = new Map();
        const send = (method, params = {}, timeoutMs = 5000) =>
          new Promise((resolve, reject) => {
            const myId = ++mid;
            const timer = setTimeout(() => {
              if (pending.has(myId)) { pending.delete(myId); reject(new Error("CDP evaluate 超时")); }
            }, timeoutMs);
            pending.set(myId, (message) => {
              clearTimeout(timer);
              if (message.error) reject(Object.assign(new Error(JSON.stringify(message.error)), { code: "ERR_CDP_PROTOCOL" }));
              else resolve(message);
            });
            try { ws.send(JSON.stringify({ id: myId, method, params })); }
            catch (error) { clearTimeout(timer); pending.delete(myId); reject(error); }
          });
        await waitForRendererReady({
          deadline,
          requireCollaboration: true,
          isAlive: () => Boolean(child.pid) && child.exitCode === null && child.signalCode === null,
          observe: async (budget) => {
            if (!targets) {
              const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(budget) });
              const list = (await res.json()).filter((t) => t.type === "page");
              targets = list.find((t) => String(t.url).includes("dist-renderer/index.html"));
              if (!targets) return null;
              ok(`CDP 已发现 renderer 页面：url=${targets.url}`);
            }
            if (!ws || ws.readyState !== WebSocket.OPEN) {
              ws?.close();
              const connectionTimeout = readinessTimeout();
              ws = new WebSocket(targets.webSocketDebuggerUrl);
              await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("CDP WebSocket 连接超时")), connectionTimeout);
                ws.onopen = () => { clearTimeout(timer); resolve(); };
                ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP WebSocket 连接失败")); };
              });
              ws.onmessage = (ev) => {
                const message = JSON.parse(ev.data);
                if (message.id && pending.has(message.id)) {
                  pending.get(message.id)(message);
                  pending.delete(message.id);
                }
              };
              await send("Runtime.enable", {}, readinessTimeout());
            }
            const result = await send("Runtime.evaluate", {
              expression: documentExpression,
              returnByValue: true,
            }, readinessTimeout());
            if (result.result?.exceptionDetails) throw new Error(JSON.stringify(result.result.exceptionDetails));
            // Vue can mount before did-stop-loading delivers the cold-start link.
            const state = result.result?.result?.value;
            return state?.memberPending ? state : null;
          },
        });
        await sleep(Math.max(0, ALIVE_WAIT_MS - (Date.now() - startedAt)));
        if (child.exitCode === null && child.signalCode === null && child.pid) ok(`存活至少 ${ALIVE_WAIT_MS / 1000}s（pid=${child.pid}，exitCode=null）`);
        else fail(`进程提前退出（exitCode=${child.exitCode}，signal=${child.signalCode}）`);
        const r = await send("Runtime.evaluate", {
          expression: documentExpression,
          returnByValue: true,
        });
        const finalDocument = r.result?.result?.value;
        if (finalDocument?.icon > 0) ok("窗口品牌图标已加载");
        else fail("窗口品牌图标未加载");
        if (finalDocument?.memberPending) ok("冷启动保留一个成员链接，未连接时不可打开");
        else fail("冷启动成员链接未保留或在未连接时允许打开");
        const documentTitle = finalDocument?.title;
        if (documentTitle === PRODUCT_NAME) {
          ok(`renderer 加载成功：document.title="${documentTitle}" url=${finalDocument.url}`);
        } else {
          fail(`renderer document.title="${String(documentTitle ?? "")}" 应为 "${PRODUCT_NAME}"`);
        }
        const children = finalDocument?.children;
        if (typeof children === "number" && children > 0) {
          ok(`renderer 挂载非空：#app 子元素 ${children} 个`);
        } else {
          fail(`renderer 挂载为空（#app 子元素 ${children}）——渲染层模块求值期崩溃`);
        }
      } catch (e) {
        fail(`挂载非空检查未执行：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        ws?.close();
      }
  }
} finally {
  clearTimeout(timeout);
  try {
    await stop();
  } catch (error) {
    fail(`关闭冒烟进程失败：${error.message}`);
  }
  process.off("exit", stopOnExit);
}

// close 后再检查完整输出，避免刚启动时管道仍为空。
const fatalHit = output.match(/FATAL|Cannot find module|ERR_MODULE_NOT_FOUND/gi);
if (fatalHit) fail(`输出命中致命错误关键字 ${JSON.stringify([...new Set(fatalHit)])}`);
else ok(`无 FATAL/模块缺失错误（输出 ${output.length} 字符）`);

if (failures.length === 0) {
  try {
    await smokeRoot.remove();
  } catch (error) {
    fail(`清理冒烟临时根失败：${error.message}`);
  }
}
if (failures.length) console.error(`失败现场临时根保留：${temporaryRoot}`);
console.log(failures.length === 0 ? "打包冒烟全部通过" : `打包冒烟失败 ${failures.length} 项`);
process.exit(failures.length === 0 ? 0 : 1);
