import { IpcEvent, type AppDirtyReply } from "../shared/channels.js";

/**
 * 退出程序 dirty 拦截（计划 C 任务 6，不变量 6）：main 进程没有渲染层状态，聚合 dirty
 * 只有渲染层知道——采用「关窗时下行询问 + 一次性上行应答」的最简问答（webContents.send +
 * ipcRenderer.on，无预存快照的陈旧风险；取舍记录见 task-6 报告）。
 *
 * 接收侧通道面（2026-09-09 审查关键 1）：渲染层 `ipcRenderer.send` 在主进程只有两个接收面
 * ——`webContents.on("ipc-message", (event, channel, ...args))` 或 per-WebContents 的
 * `webContents.ipc.on(通道, (event, ...args))`；以通道名为 webContents 事件注册不存在、
 * 永不发射（应答永不到达，关窗白等超时）。本模块选
 * `webContents.ipc` 面（通道级注册、免逐事件过滤 channel；preload 的 `ipcRenderer.send`
 * 恰与其配对）。
 *
 * 结构取舍：main.ts 的 whenReady 闭包内联装配不利「窗口 close 事件可控 stub 驱动」的测试，
 * 本模块把拦截编排抽成 electron 仅作 type import 的纯编排（运行时零 electron 依赖，vitest
 * node 环境可直载），main.ts 只保留 attach + 确认对话框/退出标志两行接线。
 */

/** close 事件与 dirty 问答所需的窗口面（BrowserWindow 结构子集；测试传可控 stub）。 */
export interface QuitGuardWindow {
  on(event: string, listener: (event: { preventDefault(): void }) => void): unknown;
  webContents: {
    send(channel: string, ...args: unknown[]): void;
    /** 渲染层 ipcRenderer.send 的主进程接收面（per-WebContents 的 IpcMain 同形子集）。 */
    ipc: {
      on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown;
      removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown;
    };
  };
  destroy(): void;
}

export interface QuitGuardDeps {
  /** 原生确认对话框：true = 确认丢弃退出。 */
  confirmDiscard: (state: "dirty" | "unknown") => Promise<boolean>;
  hasActiveModule?: () => boolean;
  notifyActiveModule?: () => Promise<void> | void;
  hasActiveStress?: () => boolean;
  notifyActiveStress?: () => Promise<void> | void;
  /**
   * 当次 close 是否由 app 退出流程触发（main 传 before-quit 标志位的「读取并复位」）。
   * 取标志位而非 platform 判定：Cmd+Q/app.quit 在任何平台都精确命中；darwin 红点关窗
   * （无 before-quit）不误退，保留 macOS「无窗驻留」习惯。
   */
  shouldQuitAfterClose?: () => boolean;
  /** 标志位命中且窗口被销毁后的收尾（main 传 () => app.quit()）：darwin 销毁后无窗不自动 quit，须补刀。 */
  quit?: () => void;
}

let nextDirtyCheckId = 0;

/** 迟到的旧应答不能代替新询问。渲染层繁忙、尚未初始化或异常时，草稿状态仍未知。 */
export function askRendererDirty(win: QuitGuardWindow, timeoutMs = 3_000): Promise<AppDirtyReply> {
  return new Promise((resolve) => {
    const requestId = ++nextDirtyCheckId;
    let ipc: QuitGuardWindow["webContents"]["ipc"] | undefined;
    let settled = false;
    const listener = (_event: unknown, id: unknown, ...args: unknown[]) => {
      if (id !== requestId) return;
      const value = args.length === 1 ? args[0] : undefined;
      finish(typeof value === "boolean" || value === "reviewing" || value === "still-reviewing"
        || value === "continue-review" || value === "resolved-review" ? value : "unknown");
    };
    const timer = setTimeout(() => finish("unknown"), timeoutMs);
    function finish(dirty: AppDirtyReply): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ipc?.removeListener(IpcEvent.AppDirtyCheckReply, listener);
      resolve(dirty);
    }
    try {
      ipc = win.webContents.ipc;
      ipc.on(IpcEvent.AppDirtyCheckReply, listener);
      win.webContents.send(IpcEvent.AppDirtyCheck, requestId);
    } catch {
      finish("unknown");
    }
  });
}

/**
 * 窗口 close 拦截编排：close 先 preventDefault 扣住窗口（dirty 询问是异步的，无法同步决定
 * 放行）→ 询问渲染层聚合 dirty → 无草稿直接销毁放行；有草稿或状态未知弹确认（confirmDiscard 返回
 * true = 确认丢弃）→ 确认才销毁，取消不关（同时消费并丢弃退出标志，防滞后标志劫持后续
 * 手动关窗）。destroy() 不触发 close 事件，无重入回路；在途守卫防双击关窗的重复询问/对话框。
 * 退出标志命中且窗口被销毁 → 补刀 deps.quit()（Cmd+Q 的既有 quit 流程已被 preventDefault
 * 中止；darwin 销毁后无窗不自动 quit，不补刀则应用无窗僵留）。
 */
export function attachQuitGuard(win: QuitGuardWindow, deps: QuitGuardDeps): void {
  let guarding = false, reviewedQuit = false;
  function blockingTaskNotice() {
    if (deps.hasActiveStress?.()) return () => deps.notifyActiveStress?.();
    if (deps.hasActiveModule?.()) return () => deps.notifyActiveModule?.();
    return undefined;
  }
  win.on("close", (event) => {
    event.preventDefault();
    // Consume even a repeated Cmd+Q so cancelling the current prompt cannot arm the next close.
    const requested = !!deps.shouldQuitAfterClose?.();
    if (guarding) return;
    guarding = true;
    void (async () => {
      try {
        const blocked = !!deps.hasActiveStress?.();
        const dirty = blocked ? "reviewing" : await askRendererDirty(win);
        const continuation = dirty === "continue-review" || dirty === "resolved-review";
        const quit = requested || (continuation && reviewedQuit);
        // A new review replaces any cancelled Cmd+Q. Only another close on the same open review
        // may inherit it (e.g. clicking the window close button twice).
        reviewedQuit = !blocked && (dirty === "reviewing" ? quit : dirty === "still-reviewing" && (quit || reviewedQuit));
        if (dirty === "reviewing" || dirty === "still-reviewing") {
          if (deps.hasActiveStress?.()) await deps.notifyActiveStress?.();
          return;
        }
        // A task can start while the renderer is busy. Do not ask to discard if we cannot close.
        const notice = blockingTaskNotice();
        if (notice) return await notice();
        if (dirty !== false && dirty !== "resolved-review") {
          if (!await deps.confirmDiscard(dirty === "unknown" ? "unknown" : "dirty")) return;
          // Recheck after the native prompt. No await between the final check and destroy.
          const started = blockingTaskNotice();
          if (started) return await started();
        }
        win.destroy();
        if (quit) deps.quit?.();
      } finally {
        guarding = false;
      }
    })();
  });
}
