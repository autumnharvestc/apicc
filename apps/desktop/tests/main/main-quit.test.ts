// 退出程序 dirty 拦截（计划 C 任务 6，不变量 6）：
// 1. attachQuitGuard 编排三态（窗口 close 事件以可控 stub 驱动）：无 dirty 直关 / 有 dirty
//    取消不关 / 确认后关；close 先 preventDefault 扣住窗口（dirty 询问异步，无法同步放行）。
// 2. askRendererDirty 问答语义：应答 true 才算脏；非布尔应答/超时/发送失败一律按不脏放行
//    （渲染层崩溃时其未保存态已随之消亡，无数据可丢）。
//    应答接收面按真实 Electron 语义建模（2026-09-09 审查关键 1）：主进程经 per-WebContents
//    的 webContents.ipc.on(通道, (event, ...args)) 接收渲染层 ipcRenderer.send——stub 的
//    ipc.on 维护「通道 → 监听器」注册表，测试按真实事件形态派发应答（listener(event, dirty)）。
// 3. 退出标志收尾（审查次要 2）：before-quit 标志命中且窗口被销毁 → 补刀 quit（darwin
//    Cmd+Q 的既有 quit 已被 preventDefault 中止、无窗不自动 quit）；无标志（darwin 红点
//    关窗）destroy 不 quit；取消路径消费并复位标志，不劫持后续手动关窗。
// 4. main.ts 接线冒烟（electron 全量 mock）：whenReady 后 close 监听已挂，三态与退出标志
//    经真实 main.ts 链路（dialog.showMessageBox / app.quit）走到。
import { describe, expect, it, vi, beforeEach } from "vitest";
import { ContractProjectSchema } from "@apicc/core/schema";
import { createMockConfiguredProject } from "../../../../packages/core/tests/helpers/mockFixtures.js";
import { askRendererDirty, attachQuitGuard, type QuitGuardWindow } from "../../src/main/quitGuard.js";
import { IpcChannel, IpcEvent } from "../../src/shared/channels.js";
import { IDS, makeTempRoot, makeWorkspace, persistWorkspace } from "./helpers/contract-assets.js";

/**
 * 可控窗口 stub：捕获 close 监听；webContents.ipc 按「通道 → 监听器」注册表建模（真实
 * Electron 事件分发形态），reply(...) 以 listener(event, ...args) 派发应答。
 */
function stubWindow() {
  const closeListeners: Array<(event: { preventDefault(): void }) => void> = [];
  const ipcListeners = new Map<string, Array<(event: unknown, ...args: unknown[]) => void>>();
  const raw = {
    on: vi.fn((event: string, listener: (event: { preventDefault(): void }) => void) => {
      if (event === "close") closeListeners.push(listener);
      return raw;
    }),
    webContents: {
      send: vi.fn(),
      ipc: {
        on: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
          const list = ipcListeners.get(channel) ?? [];
          list.push(listener);
          ipcListeners.set(channel, list);
          return raw.webContents.ipc;
        }),
        removeListener: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
          const list = ipcListeners.get(channel) ?? [];
          const index = list.indexOf(listener);
          if (index >= 0) list.splice(index, 1);
          return raw.webContents.ipc;
        }),
      },
    },
    destroy: vi.fn(),
  };
  return {
    win: raw as unknown as QuitGuardWindow,
    closeListeners,
    /** 按真实事件形态派发渲染层应答（webContents.ipc 面：listener(event, dirty)）。 */
    reply(dirty: unknown): void {
      for (const listener of ipcListeners.get(IpcEvent.AppDirtyCheckReply) ?? []) listener({}, dirty);
    },
    replyListenerCount(): number {
      return (ipcListeners.get(IpcEvent.AppDirtyCheckReply) ?? []).length;
    },
  };
}

/** 触发 close 事件（返回 event 供 preventDefault 断言）。 */
function fireClose(closeListeners: Array<(event: { preventDefault(): void }) => void>) {
  const event = { preventDefault: vi.fn() };
  for (const listener of [...closeListeners]) listener(event);
  return event;
}

/** 微任务 + 宏任务各一拍：覆盖 attach → ask 注册 → 应答后续链的挂载时机。 */
async function settle() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("attachQuitGuard 三态（不变量 6：确认才销毁）", () => {
  it("无 dirty：渲染层应答 false → 直接销毁放行，不弹确认", async () => {
    const { win, closeListeners, reply } = stubWindow();
    const confirmDiscard = vi.fn(async () => true);
    attachQuitGuard(win, { confirmDiscard });
    const event = fireClose(closeListeners);
    expect(event.preventDefault).toHaveBeenCalled(); // 询问期间扣住窗口
    await settle();
    expect(win.webContents.send).toHaveBeenCalledWith(IpcEvent.AppDirtyCheck);
    reply(false);
    await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(confirmDiscard).not.toHaveBeenCalled();
  });

  it("有 dirty 取消：应答 true + 确认对话框取消 → 不销毁", async () => {
    const { win, closeListeners, reply } = stubWindow();
    const confirmDiscard = vi.fn(async () => false);
    attachQuitGuard(win, { confirmDiscard });
    fireClose(closeListeners);
    await settle();
    reply(true);
    await settle();
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  it("有 dirty 确认：应答 true + 确认丢弃 → 销毁", async () => {
    const { win, closeListeners, reply } = stubWindow();
    const confirmDiscard = vi.fn(async () => true);
    attachQuitGuard(win, { confirmDiscard });
    fireClose(closeListeners);
    await settle();
    reply(true);
    await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("在途守卫：确认未完成时再次 close 不重复询问（防双击关窗的重复对话框）", async () => {
    const { win, closeListeners, reply } = stubWindow();
    attachQuitGuard(win, { confirmDiscard: async () => false });
    fireClose(closeListeners);
    fireClose(closeListeners); // 第一次询问在途
    await settle();
    expect(win.webContents.send).toHaveBeenCalledTimes(1);
    reply(false);
    await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });
});

it("holds the window while the renderer reviews drafts, then rechecks on a new close", async () => {
  const {win,closeListeners,reply}=stubWindow();
  const confirmDiscard=vi.fn(async()=>true);
  attachQuitGuard(win,{confirmDiscard});
  fireClose(closeListeners); await settle(); reply("reviewing"); await settle();
  expect(win.destroy).not.toHaveBeenCalled();
  expect(confirmDiscard).not.toHaveBeenCalled();
  fireClose(closeListeners); await settle(); reply(false); await settle();
  expect(win.destroy).toHaveBeenCalledTimes(1);
});

describe("askRendererDirty 问答语义", () => {
  it("应答 true → true；非布尔应答（缺省/坏形状）→ false", async () => {
    const first = stubWindow();
    const p1 = askRendererDirty(first.win);
    await settle();
    first.reply(true);
    await expect(p1).resolves.toBe(true);

    const second = stubWindow();
    const p2 = askRendererDirty(second.win);
    await settle();
    second.reply("yes");
    await expect(p2).resolves.toBe(false);
  });

  it("应答经 webContents.ipc 通道面注册；应答后移除一次性监听（不残留跨次应答器）", async () => {
    const { win, replyListenerCount, reply } = stubWindow();
    const p = askRendererDirty(win);
    await settle();
    expect(win.webContents.ipc.on).toHaveBeenCalledWith(IpcEvent.AppDirtyCheckReply, expect.any(Function));
    expect(replyListenerCount()).toBe(1);
    reply(false);
    await expect(p).resolves.toBe(false);
    expect(win.webContents.ipc.removeListener).toHaveBeenCalledWith(IpcEvent.AppDirtyCheckReply, expect.any(Function));
    expect(replyListenerCount()).toBe(0);
  });

  it("超时无应答 → false（放行：渲染层无响应时无数据可丢）", async () => {
    vi.useFakeTimers();
    try {
      const { win } = stubWindow();
      const p = askRendererDirty(win, 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(p).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("下行发送失败 → false（放行，不悬挂 close 流程）", async () => {
    const { win } = stubWindow();
    (win.webContents.send as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("webContents 已销毁");
    });
    const p = askRendererDirty(win);
    await settle();
    await expect(p).resolves.toBe(false);
  });
});

describe("退出标志收尾（审查次要 2：darwin Cmd+Q 僵留）", () => {
  /** before-quit 标志位夹具（读取并复位语义，与 main.ts 接线同款）。 */
  function makeFlag() {
    let flag = false;
    return {
      fireBeforeQuit: () => {
        flag = true;
      },
      shouldQuitAfterClose: () => {
        const requested = flag;
        flag = false;
        return requested;
      },
    };
  }

  it.each([true,false])("retains Cmd+Q only if the same review is still visible (%s)", async same=>{
    const {win,closeListeners,reply}=stubWindow();
    const {fireBeforeQuit,shouldQuitAfterClose}=makeFlag();
    const quit=vi.fn();
    attachQuitGuard(win,{confirmDiscard:async()=>true,shouldQuitAfterClose,quit});
    fireBeforeQuit(); fireClose(closeListeners); await settle(); reply("reviewing"); await settle();
    fireClose(closeListeners); await settle(); reply(same?"still-reviewing":"reviewing"); await settle();
    expect(win.destroy).not.toHaveBeenCalled();
    fireClose(closeListeners); await settle(); reply("continue-review"); await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(quit).toHaveBeenCalledTimes(same?1:0);
  });

  it("resumes Cmd+Q only on a matching continuation of draft review", async()=>{
    for (const continuing of [true,false]) {
      const {win,closeListeners,reply}=stubWindow();
      const {fireBeforeQuit,shouldQuitAfterClose}=makeFlag();
      const quit=vi.fn();
      attachQuitGuard(win,{confirmDiscard:async()=>true,shouldQuitAfterClose,quit});
      fireBeforeQuit(); fireClose(closeListeners); await settle(); reply("reviewing"); await settle();
      fireClose(closeListeners); await settle(); reply(continuing?"continue-review":true); await settle();
      expect(win.destroy).toHaveBeenCalledTimes(1);
      expect(quit).toHaveBeenCalledTimes(continuing?1:0);
    }
  });

  it("标志命中（Cmd+Q/app.quit）+ 无 dirty：destroy 后补刀 quit", async () => {
    const { win, closeListeners, reply } = stubWindow();
    const { fireBeforeQuit, shouldQuitAfterClose } = makeFlag();
    const quit = vi.fn();
    attachQuitGuard(win, { confirmDiscard: async () => true, shouldQuitAfterClose, quit });
    fireBeforeQuit();
    fireClose(closeListeners);
    await settle();
    reply(false);
    await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it("无标志（darwin 红点关窗）：destroy 不补刀 quit（无窗驻留语义保留）", async () => {
    const { win, closeListeners, reply } = stubWindow();
    const { shouldQuitAfterClose } = makeFlag();
    const quit = vi.fn();
    attachQuitGuard(win, { confirmDiscard: async () => true, shouldQuitAfterClose, quit });
    fireClose(closeListeners);
    await settle();
    reply(false);
    await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(quit).not.toHaveBeenCalled();
  });

  it("标志命中 + 有 dirty 确认：destroy 后补刀 quit；取消：不销毁不补刀且标志被消费复位（不劫持后续手动关窗）", async () => {
    const { win, closeListeners, reply } = stubWindow();
    const { fireBeforeQuit, shouldQuitAfterClose } = makeFlag();
    const quit = vi.fn();
    let allow = false;
    attachQuitGuard(win, { confirmDiscard: async () => allow, shouldQuitAfterClose, quit });
    // —— 取消分支：标志被消费但不补刀 ——
    fireBeforeQuit();
    fireClose(closeListeners);
    await settle();
    reply(true);
    await settle();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
    // 标志已复位：随后手动关窗（确认丢弃）只销毁、不再 quit
    allow = true;
    fireClose(closeListeners);
    await settle();
    reply(true);
    await settle();
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(quit).not.toHaveBeenCalled();
  });
});

// —— main.ts 接线冒烟：electron 全量 mock，走真实 main.ts 的 whenReady → createWindow →
// attachQuitGuard 链路，钉住「close 监听已挂 + 三态经 showMessageBox/destroy 收口 +
// before-quit 标志经 app.quit 补刀」。 ——
const electronState = vi.hoisted(() => ({
  windows: [] as Array<{
    options: Electron.BrowserWindowConstructorOptions;
    closeListeners: Array<(event: { preventDefault(): void }) => void>;
    replyFromRenderer(dirty: unknown): void;
    destroy: () => void;
    webContents: { on: ReturnType<typeof vi.fn>; mainFrame: object; send: ReturnType<typeof vi.fn>; isLoadingMainFrame: ReturnType<typeof vi.fn> };
    setTitleBarOverlay: ReturnType<typeof vi.fn>;
    windowMessages: Map<number, () => void>;
  }>,
  destroyCalls: 0,
  messageBoxCalls: 0,
  messageBoxResponse: 0,
  beforeQuitListeners: [] as Array<(event: { preventDefault(): void }) => void>,
  secondInstance: undefined as undefined | ((argv?: string[]) => void),
  ready: Promise.resolve(),
  claimLock: vi.fn(() => true),
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  quitCalls: 0,
  popup: vi.fn((options: Electron.PopupOptions) => options.callback?.()),
}));

vi.mock("electron", () => {
  class BrowserWindow {
    closeListeners: Array<(event: { preventDefault(): void }) => void> = [];
    ipcListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    webContents = {
      on: vi.fn(),
      isLoadingMainFrame: vi.fn(() => false),
      mainFrame: {},
      send: vi.fn(),
      ipc: {
        on: (channel: string, listener: (...args: unknown[]) => void) => {
          const list = this.ipcListeners.get(channel) ?? [];
          list.push(listener);
          this.ipcListeners.set(channel, list);
          return this.webContents.ipc;
        },
        removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
          const list = this.ipcListeners.get(channel) ?? [];
          const index = list.indexOf(listener);
          if (index >= 0) list.splice(index, 1);
          return this.webContents.ipc;
        },
      },
    };
    setTitleBarOverlay = vi.fn();
    isDestroyed = vi.fn(() => false);
    isMinimized = vi.fn(() => false);
    restore = vi.fn();
    focus = vi.fn();
    show = vi.fn();
    windowMessages = new Map<number, () => void>();
    hookWindowMessage(message: number, handler: () => void) { this.windowMessages.set(message, handler); }
    getContentBounds() { return { x: 50, y: 60 }; }
    constructor(public options: Electron.BrowserWindowConstructorOptions) {
      electronState.windows.push(this);
    }
    static fromWebContents(sender: unknown) {
      return electronState.windows.find((win) => win.webContents === sender);
    }
    static getAllWindows() { return electronState.windows; }
    /** 按真实事件形态派发渲染层应答（webContents.ipc 面）。 */
    replyFromRenderer(dirty: unknown): void {
      for (const listener of this.ipcListeners.get("app:dirty-check:reply") ?? []) listener({}, dirty);
    }
    loadURL() {}
    loadFile() {}
    on(event: string, listener: (event: { preventDefault(): void }) => void) {
      if (event === "close") this.closeListeners.push(listener);
      return this;
    }
    destroy() {
      electronState.destroyCalls += 1;
    }
  }
  return {
    app: {
      whenReady: () => electronState.ready,
      isReady: () => true,
      requestSingleInstanceLock: electronState.claimLock,
      getPath: () => "/tmp/apicc-main-quit-test-userdata",
      on: (event: string, listener: (event: { preventDefault(): void }, argv?: string[]) => void) => {
        if (event === "before-quit") electronState.beforeQuitListeners.push(listener);
        if (event === "second-instance") electronState.secondInstance = argv => listener({ preventDefault() {} }, argv);
      },
      quit: () => {
        electronState.quitCalls += 1;
      },
    },
    BrowserWindow,
    Menu: { getApplicationMenu: () => ({ popup: electronState.popup }) },
    nativeTheme: { shouldUseDarkColors: false, shouldUseHighContrastColors: false },
    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true }),
      showMessageBox: async () => {
        electronState.messageBoxCalls += 1;
        return { response: electronState.messageBoxResponse };
      },
    },
    ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => { electronState.ipcHandlers.set(channel, handler); } },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (text: string) => Buffer.from(text, "utf8"),
      decryptString: (buffer: Buffer) => buffer,
    },
  };
});

describe("main.ts 单实例启动", () => {
  it("锁已被占用时退出，业务 IPC 和窗口没有初始化", async () => {
    electronState.claimLock.mockReturnValueOnce(false);
    vi.resetModules();
    const quitBefore = electronState.quitCalls;
    await import("../../src/main/main.js");
    await settle();
    expect(electronState.quitCalls).toBe(quitBefore + 1);
    expect(electronState.windows).toHaveLength(0);
    expect(electronState.ipcHandlers.size).toBe(0);
  });

  it("主窗口创建前和最小化时收到二次启动，均恢复同一个窗口", async () => {
    let ready!: () => void;
    electronState.ready = new Promise<void>((resolve) => { ready = resolve; });
    vi.resetModules();
    try {
      await import("../../src/main/main.js");
      expect(electronState.claimLock).toHaveBeenCalled();
      expect(electronState.windows).toHaveLength(0);
      expect(electronState.secondInstance).toBeTypeOf("function");
      electronState.secondInstance?.();
      const link = "apicc://member/copy/1/2/3/4/" + "e".repeat(64) + "?server=https%3A%2F%2Fexample.test";
      electronState.secondInstance?.(["apicc.exe", link]);
      ready();
      await settle();
      expect(electronState.windows).toHaveLength(1);
      const window = electronState.windows[0] as (typeof electronState.windows)[number] & {
        isMinimized: ReturnType<typeof vi.fn>; restore: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn>;
      };
      expect(window.focus).toHaveBeenCalledTimes(1);
      const loaded = window.webContents.on.mock.calls.find(([event]) => event === "did-finish-load")?.[1];
      expect(loaded).toBeTypeOf("function");
      expect(window.webContents.send).not.toHaveBeenCalledWith(IpcEvent.MemberTarget, link);
      loaded();
      loaded();
      expect(window.webContents.send).toHaveBeenCalledWith(IpcEvent.MemberTarget, link);
      window.isMinimized.mockReturnValueOnce(true);
      electronState.secondInstance?.(["apicc.exe", "apicc://member/invalid"]);
      expect(window.webContents.send.mock.calls.filter(([channel]) => channel === IpcEvent.MemberTarget)).toHaveLength(1);
      expect(window.restore).toHaveBeenCalledTimes(1);
      expect(window.focus).toHaveBeenCalledTimes(2);
      const immediate = link.replace("/4/", "/5/");
      electronState.secondInstance?.(["apicc.exe", immediate]);
      expect(window.webContents.send).toHaveBeenCalledWith(IpcEvent.MemberTarget, immediate);
      const queued = link.replace("/4/", "/6/");
      window.webContents.isLoadingMainFrame.mockReturnValueOnce(true);
      electronState.secondInstance?.(["apicc.exe", queued]);
      expect(window.webContents.send).not.toHaveBeenCalledWith(IpcEvent.MemberTarget, queued);
      loaded();
      loaded();
      expect(window.webContents.send.mock.calls.filter(([channel]) => channel === IpcEvent.MemberTarget))
        .toEqual([[IpcEvent.MemberTarget, link], [IpcEvent.MemberTarget, immediate], [IpcEvent.MemberTarget, queued]]);
      expect(electronState.windows).toHaveLength(1);
    } finally {
      ready();
    }
  });
});

describe("main.ts 退出拦截接线（electron mock 冒烟）", () => {
  let win: (typeof electronState.windows)[number];

  beforeEach(async () => {
    // 单例模块只执行一次 whenReady 链；用例共享首个窗口、各自触发 close 串行推进。
    if (electronState.windows.length === 0) {
      await import("../../src/main/main.js");
      await settle();
      await settle();
    }
    win = electronState.windows[0]!;
  });

  it("Windows uses native controls and opens the same native menu on standalone Alt or a renderer request", async () => {
    if (process.platform !== "win32") {
      expect(win.options.titleBarOverlay).toBeUndefined();
      return;
    }
    expect(win.options).toMatchObject({ titleBarStyle: "hidden", titleBarOverlay: { height: 46 }, autoHideMenuBar: true });
    const beforeInput = win.webContents.on.mock.calls.find(([event]) => event === "before-input-event")?.[1];
    const event = { preventDefault: vi.fn() };
    beforeInput(event, { type: "keyDown", key: "Alt" });
    win.windowMessages.get(0x0116)!();
    beforeInput(event, { type: "keyUp", key: "Alt" });
    expect(electronState.popup).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    beforeInput(event, { type: "keyDown", key: "Alt" });
    beforeInput(event, { type: "keyUp", key: "Alt" });
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(electronState.popup).toHaveBeenLastCalledWith(expect.objectContaining({ window: win, x: 62, y: 106 }));
    const sender = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
    await electronState.ipcHandlers.get("window-chrome:show-application-menu")!(sender);
    expect(electronState.popup).toHaveBeenCalledTimes(2);
    const update = electronState.ipcHandlers.get("window-chrome:set-theme")!;
    await update(sender, "dark");
    await update(sender, "#123456");
    await update({ ...sender, senderFrame: {} }, "light");
    expect(win.setTitleBarOverlay).toHaveBeenCalledExactlyOnceWith({ color: "#141b27", symbolColor: "#e6edf8", height: 46 });
  });

  it("无 dirty：close 先 preventDefault，应答 false → 直接销毁（不经 showMessageBox）", async () => {
    electronState.messageBoxResponse = 0;
    const event = { preventDefault: vi.fn() };
    for (const listener of [...win.closeListeners]) listener(event);
    expect(event.preventDefault).toHaveBeenCalled(); // 询问期间扣住窗口
    await settle();
    win.replyFromRenderer(false);
    await settle();
    expect(electronState.destroyCalls).toBeGreaterThanOrEqual(1);
    expect(electronState.messageBoxCalls).toBe(0);
  });

  it("有 dirty：应答 true → showMessageBox；取消（response≠0）不销毁；确认后销毁", async () => {
    const destroyedBefore = electronState.destroyCalls;
    // —— 取消分支 ——
    electronState.messageBoxResponse = 1;
    fireClose(win.closeListeners);
    await settle();
    win.replyFromRenderer(true);
    await settle();
    expect(electronState.messageBoxCalls).toBe(1);
    expect(electronState.destroyCalls).toBe(destroyedBefore);
    // —— 确认分支 ——
    electronState.messageBoxResponse = 0;
    fireClose(win.closeListeners);
    await settle();
    win.replyFromRenderer(true);
    await settle();
    expect(electronState.destroyCalls).toBe(destroyedBefore + 1);
  });

  it("取消一次退出后再次退出仍等待期间新启动的 Mock 实例", async () => {
    const temporary = await makeTempRoot("apicc-b3-fix1-quit-");
    const workspace = makeWorkspace();
    workspace.groups[0]!.projects[0] = ContractProjectSchema.parse({ ...createMockConfiguredProject(), id: IDS.projectOne });
    await persistWorkspace(temporary.path, workspace);
    const locator = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
    const invoke = async (channel: string, ...args: unknown[]) => {
      const handler = electronState.ipcHandlers.get(channel);
      if (!handler) throw new Error(`Missing main IPC handler: ${channel}`);
      return handler({}, ...args);
    };
    function fireBeforeQuit() {
      const event = { preventDefault: vi.fn() };
      for (const listener of [...electronState.beforeQuitListeners]) listener(event);
      return event;
    }

    try {
      await invoke(IpcChannel.WsOpen, temporary.path);
      const initial = await invoke(IpcChannel.MockGet, locator) as { sourceProjectRevision: string };
      const first = await invoke(IpcChannel.MockStart, { locator, sourceProjectRevision: initial.sourceProjectRevision, port: 0 }) as { address: { port: number } };

      const firstQuit = fireBeforeQuit();
      expect(firstQuit.preventDefault).toHaveBeenCalled();
      await settle();
      await settle();
      await expect(fetch(`http://127.0.0.1:${first.address.port}/items/item-7`)).rejects.toThrow();
      // Simulate the before-quit pass generated by main's app.quit() continuation.
      expect(fireBeforeQuit().preventDefault).not.toHaveBeenCalled();

      electronState.messageBoxResponse = 1;
      const destroyedBeforeCancel = electronState.destroyCalls;
      fireClose(win.closeListeners);
      await settle();
      win.replyFromRenderer(true);
      await settle();
      expect(electronState.destroyCalls).toBe(destroyedBeforeCancel);

      const current = await invoke(IpcChannel.MockGet, locator) as { sourceProjectRevision: string };
      const second = await invoke(IpcChannel.MockStart, { locator, sourceProjectRevision: current.sourceProjectRevision, port: 0 }) as { address: { port: number } };
      expect((await fetch(`http://127.0.0.1:${second.address.port}/items/item-7`)).status).toBe(200);

      const secondQuit = fireBeforeQuit();
      expect(secondQuit.preventDefault).toHaveBeenCalled();
      await settle();
      await settle();
      await expect(fetch(`http://127.0.0.1:${second.address.port}/items/item-7`)).rejects.toThrow();
    } finally {
      await temporary.dispose();
    }
  });

  it("before-quit 标志（Cmd+Q/app.quit）：销毁后经 app.quit 补刀（退出流程被 preventDefault 中止后的收尾）", async () => {
    const quitCallsBefore = electronState.quitCalls;
    for (const listener of [...electronState.beforeQuitListeners]) listener({ preventDefault: vi.fn() });
    fireClose(win.closeListeners);
    await settle();
    win.replyFromRenderer(false); // 无 dirty：直接放行销毁
    await settle();
    expect(electronState.destroyCalls).toBeGreaterThanOrEqual(1);
    expect(electronState.quitCalls).toBe(quitCallsBefore + 1);
  });
});

it('rechecks active local stress runs after the renderer responds, even without dirty files', async () => {
  const { win, closeListeners, reply } = stubWindow();
  const blocked = vi.fn(), confirmDiscard = vi.fn(async () => true);
  let active = false;
  attachQuitGuard(win, { confirmDiscard, hasActiveStress: () => active, notifyActiveStress: blocked });
  fireClose(closeListeners);
  await settle();
  active = true;
  reply(false);
  await settle();
  expect(blocked).toHaveBeenCalledOnce();
  expect(win.destroy).not.toHaveBeenCalled();
  active = false;
  fireClose(closeListeners);
  await settle();
  reply(false);
  await settle();
  expect(win.destroy).toHaveBeenCalledOnce();
});

it("RA-02 refuses to destroy the window if a module is active after an asynchronous quit check", async () => {
  const { win, closeListeners, reply } = stubWindow();
  const blocked = vi.fn(), confirmDiscard = vi.fn(async () => true);
  let active = false;
  attachQuitGuard(win, { confirmDiscard, hasActiveModule: () => active, notifyActiveModule: blocked });
  fireClose(closeListeners);
  active = true;
  reply(false);
  await settle();
  expect(blocked).toHaveBeenCalledOnce();
  expect(win.destroy).not.toHaveBeenCalled();
  expect(confirmDiscard).not.toHaveBeenCalled();
  active = false;
  fireClose(closeListeners);
  reply(false);
  await settle();
  expect(win.destroy).toHaveBeenCalledOnce();
});
