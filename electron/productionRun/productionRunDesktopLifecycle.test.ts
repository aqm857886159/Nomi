// 回归钉：再次启动 app 时「必须能看见窗口」。
// issue #62：second-instance 曾只 focus 已存在的窗口，零窗口时什么都不做 —— 而新进程因拿不到
// 单实例锁已经自杀，结果用户怎么点图标都打不开，只能杀进程。这条不变量不许再退化。
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const appHandlers = new Map<string, (...args: unknown[]) => unknown>();
const quit = vi.fn();
const exitBeforeBoot = vi.fn();
const dockHide = vi.fn();
const requestSingleInstanceLock = vi.fn((_data?: unknown) => true);
const setName = vi.fn();
const logWarnMock = vi.fn();
let windows: FakeWindow[] = [];

type FakeWindow = {
  isDestroyed: () => boolean;
  isVisible: () => boolean;
  isMinimized: () => boolean;
  restore: ReturnType<typeof vi.fn>;
  show: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  on: () => void;
  webContents: { send: ReturnType<typeof vi.fn> };
};

vi.mock("electron", () => ({
  app: {
    on: (event: string, handler: (...args: unknown[]) => unknown) => appHandlers.set(event, handler),
    quit: () => quit(),
    isReady: () => true,
    getPath: () => "/tmp/nomi-lifecycle-test",
    dock: { show: vi.fn(), hide: () => dockHide() },
    focus: vi.fn(),
    requestSingleInstanceLock: (data?: unknown) => requestSingleInstanceLock(data),
    setName: (name: string) => setName(name),
  },
  // 叫回不再「从所有窗口里挑一个」：这张表只用来证明辅助窗不会被挑中。
  BrowserWindow: { getAllWindows: () => windows },
}));
vi.mock("../logging/logger", () => ({
  logInfo: vi.fn(),
  logWarn: (...args: unknown[]) => logWarnMock(...args),
  logError: vi.fn(),
}));
vi.mock("../quitTeardown", () => ({
  isQuitRequested: () => false,
  requestQuit: vi.fn(),
  exitWithoutConfirmation: vi.fn(),
  exitBeforeBoot: (...args: unknown[]) => exitBeforeBoot(...args),
  setRelaunchAfterExit: vi.fn(),
}));
vi.mock("./artifactProjection", () => ({ loadOrCreateArtifactPreviewSecret: () => "secret" }));
vi.mock("./productionRunRepository", () => ({ createProductionRunRepository: () => ({}) }));

import { adoptMainWindow, installMainWindowOwner, openMainWindow, resetMainWindowOwnerForTests } from "../mainWindowPresence";
import { classifyProcessLaunch } from "./desktopLaunchIntent";
import { installProductionRunDesktopLifecycle, runDesktopLaunchGate } from "./productionRunDesktopLifecycle";

function fakeWindow(state: { minimized?: boolean; visible?: boolean } = {}): FakeWindow {
  let minimized = state.minimized ?? false;
  let visible = state.visible ?? true;
  return {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
    restore: vi.fn(() => { minimized = false; }),
    show: vi.fn(() => { visible = true; }),
    focus: vi.fn(),
    on: () => undefined,
    webContents: { send: vi.fn() },
  };
}

/** 装上主窗主人；build 建出的就是主窗（辅助窗不经主人，只在 getAllWindows 里）。 */
function installOwner(main: () => FakeWindow = () => fakeWindow()) {
  const built: FakeWindow[] = [];
  const lifecycle: { flush?: () => void } = {};
  const build = vi.fn(async () => {
    const win = main();
    adoptMainWindow(win as never);
    built.push(win);
    windows.push(win);
    return win as never;
  });
  installMainWindowOwner({ build, onWindowReady: () => lifecycle.flush?.(), isBusy: () => false, isBackgroundLaunch: false, allowRelaunch: true, platform: "darwin" });
  return { build, built, lifecycle };
}

function install(owner = installOwner(), argv?: readonly string[]) {
  const installed = installProductionRunDesktopLifecycle({
    isMcpStdio: false,
    allowE2eMultiInstance: false,
    hasSingleInstanceLock: true,
    argv,
  });
  owner.lifecycle.flush = installed.flushPendingProductionDeepLink;
  const handler = appHandlers.get("second-instance");
  if (!handler) throw new Error("second-instance handler was not registered");
  const openUrlHandler = appHandlers.get("open-url");
  if (!openUrlHandler) throw new Error("open-url handler was not registered");
  return {
    ...owner,
    flush: installed.flushPendingProductionDeepLink,
    secondInstance: (commandLine: string[] = [], additionalData?: unknown) =>
      handler(null, commandLine, "", additionalData),
    openUrl: (rawUrl: string) => {
      const event = { preventDefault: vi.fn() };
      openUrlHandler(event, rawUrl);
      return event;
    },
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("production run desktop lifecycle · 单实例再次启动", () => {
  beforeEach(() => {
    appHandlers.clear();
    quit.mockClear();
    exitBeforeBoot.mockClear();
    dockHide.mockClear();
    requestSingleInstanceLock.mockClear();
    requestSingleInstanceLock.mockReturnValue(true);
    setName.mockClear();
    logWarnMock.mockClear();
    windows = [];
    resetMainWindowOwnerForTests();
  });

  it("零窗口时建回主窗口并显示（否则 app 永远打不开）", async () => {
    const { build, built, secondInstance } = install();
    secondInstance();
    await settle();
    expect(build).toHaveBeenCalledTimes(1);
    expect(built[0]!.show).toHaveBeenCalled();
  });

  it("已有窗口时恢复并聚焦它，不另建窗口", async () => {
    const owner = installOwner(() => fakeWindow({ minimized: true }));
    await openMainWindow();
    const { build, built, secondInstance } = install(owner);
    secondInstance();
    expect(built[0]!.restore).toHaveBeenCalled();
    expect(built[0]!.show).toHaveBeenCalled();
    expect(built[0]!.focus).toHaveBeenCalled();
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("拿不到单实例锁的那个进程仍然直接退出（让位给老实例）", () => {
    const log = vi.fn();
    installProductionRunDesktopLifecycle({
      isMcpStdio: false,
      allowE2eMultiInstance: false,
      hasSingleInstanceLock: false,
      log,
    });
    expect(quit).toHaveBeenCalledTimes(1);
    expect(appHandlers.has("second-instance")).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("another Nomi instance is already using this profile"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("NOMI_ELECTRON_USER_DATA_DIR"));
  });

  it("第一扇窗是辅助窗时，second-instance 亮的是主窗，不是辅助窗（更新后点开没反应）", async () => {
    const helper = fakeWindow({ visible: false });
    windows = [helper];
    const owner = installOwner(() => fakeWindow({ visible: false }));
    await openMainWindow();
    const { built, secondInstance } = install(owner);
    secondInstance();
    expect(helper.show).not.toHaveBeenCalled();
    expect(built[0]!.show).toHaveBeenCalled();
  });

  it("主窗藏着时带深链再次启动：亮出主窗，深链只投递一次（★9 第 11 条）", async () => {
    const owner = installOwner(() => fakeWindow({ visible: false }));
    await openMainWindow();
    const { built, secondInstance } = install(owner);
    secondInstance(["--flag", "nomi://project/p1"]);
    await settle();
    expect(built[0]!.isVisible()).toBe(true);
    expect(built[0]!.webContents.send.mock.calls).toEqual([["nomi:production-deep-link", { projectId: "p1" }]]);
  });

  it("零窗口时带深链再次启动：建好主窗后投递，只投递一次", async () => {
    const { built, secondInstance } = install();
    secondInstance(["nomi://project/p1"]);
    await settle();
    await settle();
    expect(built).toHaveLength(1);
    expect(built[0]!.webContents.send.mock.calls).toEqual([["nomi:production-deep-link", { projectId: "p1" }]]);
  });

  it("零窗口时带内容深链再次启动：保留原始 URL 并在建窗后投递一次 { kind, slug }", async () => {
    const { built, secondInstance } = install();
    secondInstance(["Nomi.exe", "nomi://prompt/evolink-gpt-image-2-1"]);
    await settle();
    await settle();
    expect(built).toHaveLength(1);
    expect(built[0]!.webContents.send.mock.calls).toEqual([
      ["nomi:production-deep-link", { kind: "prompt", slug: "evolink-gpt-image-2-1" }],
    ]);
  });

  it("macOS open-url 投递合法内容深链，并拒绝未知动作或恶意 URL", async () => {
    const owner = installOwner(() => fakeWindow({ visible: true }));
    await openMainWindow();
    const { built, openUrl } = install(owner);

    const validEvent = openUrl("nomi://case/studio-light-2");
    expect(validEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(built[0]!.webContents.send.mock.calls).toEqual([
      ["nomi:production-deep-link", { kind: "case", slug: "studio-light-2" }],
    ]);

    built[0]!.webContents.send.mockClear();
    logWarnMock.mockClear();
    openUrl("nomi://unknown/demo");
    openUrl("nomi://skill/../etc/passwd");
    openUrl("javascript:alert(1)");
    expect(built[0]!.webContents.send).not.toHaveBeenCalled();
    expect(logWarnMock).toHaveBeenCalledTimes(2);
  });

  it("Windows/Linux 冷启 argv 带 nomi://skill/<slug> 时，首窗就绪与重复冲刷仍只投递一次", async () => {
    const owner = installOwner(() => fakeWindow({ visible: true }));
    const { built, flush } = install(owner, ["C:\\Program Files\\Nomi\\Nomi.exe", "nomi://skill/brand-promo"]);
    await openMainWindow();
    flush();
    expect(built[0]!.webContents.send.mock.calls).toEqual([
      ["nomi:production-deep-link", { kind: "skill", slug: "brand-promo" }],
    ]);
  });

  it("Issue #1629 回归：ChatGPT Desktop / Codex 以 Nomi Helper + mcpNodeLauncher.js 触发 second-instance 时，绝不恢复或聚焦已收起的主窗", async () => {
    const owner = installOwner(() => fakeWindow({ minimized: true, visible: false }));
    await openMainWindow();
    const { built, secondInstance } = install(owner);
    secondInstance([
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpNodeLauncher.js",
    ]);
    await settle();
    expect(built[0]!.restore).not.toHaveBeenCalled();
    expect(built[0]!.show).not.toHaveBeenCalled();
    expect(built[0]!.focus).not.toHaveBeenCalled();
  });

  it("同类入口：mcpHttpForwarder.js / --mcp-stdio / 后台冷启锁竞争触发 second-instance 时，均不把收起主窗拉到前台", async () => {
    const owner = installOwner(() => fakeWindow({ minimized: true, visible: false }));
    await openMainWindow();
    const { built, secondInstance } = install(owner);

    secondInstance([
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpHttpForwarder.js",
    ]);
    secondInstance(["/Applications/Nomi.app/Contents/MacOS/Nomi", "--mcp-stdio"]);
    secondInstance(["C:\\Program Files\\Nomi\\Nomi.exe", "C:\\Program Files\\Nomi\\resources\\app.asar\\dist-electron\\capabilityCore\\mcpNodeLauncher.js"]);
    secondInstance(["/Applications/Nomi.app/Contents/MacOS/Nomi", "--nomi-background-launch"]);
    secondInstance(["/Applications/Nomi.app/Contents/MacOS/Nomi"], { launchIntent: "background" });
    await settle();

    expect(built[0]!.restore).not.toHaveBeenCalled();
    expect(built[0]!.show).not.toHaveBeenCalled();
    expect(built[0]!.focus).not.toHaveBeenCalled();
  });

  it("正对照：用户普通再次启动（可执行文件为 Nomi）或带 nomi:// 深链时，仍正常恢复并聚焦主窗", async () => {
    const owner = installOwner(() => fakeWindow({ minimized: true, visible: false }));
    await openMainWindow();
    const { built, secondInstance } = install(owner);

    secondInstance(["/Applications/Nomi.app/Contents/MacOS/Nomi"]);
    expect(built[0]!.restore).toHaveBeenCalledTimes(1);
    expect(built[0]!.show).toHaveBeenCalledTimes(1);
    expect(built[0]!.focus).toHaveBeenCalledTimes(1);
  });
});

describe("production run desktop lifecycle · 启动守卫集成测试（#1754）", () => {
  beforeEach(() => {
    appHandlers.clear();
    quit.mockClear();
    exitBeforeBoot.mockClear();
    dockHide.mockClear();
    requestSingleInstanceLock.mockClear();
    requestSingleInstanceLock.mockReturnValue(true);
    setName.mockClear();
    logWarnMock.mockClear();
    windows = [];
    resetMainWindowOwnerForTests();
  });

  it("Issue #1754 冷启：macOS Nomi Helper 无 env 且无 MCP 脚本时，零锁零窗先藏 Dock 写脱敏日志后立即退出", () => {
    const argv = ["/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper"];
    const launchMode = classifyProcessLaunch({ env: {}, argv, execPath: argv[0] });
    const installMainLifecycle = vi.fn();
    const bootMcpStdio = vi.fn();

    const result = runDesktopLaunchGate({
      launchMode,
      argv,
      allowE2eMultiInstance: false,
      installMainLifecycle,
      bootMcpStdio,
    });

    expect(result.kind).toBe("exited-unexpected-helper");
    expect(result.hasSingleInstanceLock).toBe(false);
    expect(dockHide).toHaveBeenCalledTimes(1);
    expect(logWarnMock).toHaveBeenCalledWith("main", "unexpected-helper-main-exit", {
      reason: "helper-executable",
      argvLength: 1,
      hasMcpScript: false,
    });
    expect(exitBeforeBoot).toHaveBeenCalledTimes(1);
    expect(exitBeforeBoot.mock.calls[0]?.[1]).toBe(0);
    // 严格顺序：先藏 Dock → 记脱敏日志 → 立即退出
    expect(dockHide.mock.invocationCallOrder[0]).toBeLessThan(logWarnMock.mock.invocationCallOrder[0]!);
    expect(logWarnMock.mock.invocationCallOrder[0]).toBeLessThan(exitBeforeBoot.mock.invocationCallOrder[0]!);
    // 绝不装桌面生命周期、绝不抢单实例锁、绝不注册 second-instance、绝不起 MCP、绝不开窗口
    expect(installMainLifecycle).not.toHaveBeenCalled();
    expect(requestSingleInstanceLock).not.toHaveBeenCalled();
    expect(bootMcpStdio).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
    expect(appHandlers.has("second-instance")).toBe(false);
    expect(windows).toHaveLength(0);
  });

  it("Issue #1754 变体：argv[0] 为简写但 execPath 命中 Nomi Helper，同样零锁零窗退出", () => {
    const argv = ["./nomi-helper"];
    const execPath = "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper";
    const launchMode = classifyProcessLaunch({ env: {}, argv, execPath });
    const installMainLifecycle = vi.fn();

    const result = runDesktopLaunchGate({
      launchMode,
      argv,
      allowE2eMultiInstance: false,
      installMainLifecycle,
    });

    expect(result.kind).toBe("exited-unexpected-helper");
    expect(result.hasSingleInstanceLock).toBe(false);
    expect(dockHide).toHaveBeenCalledTimes(1);
    expect(exitBeforeBoot).toHaveBeenCalledTimes(1);
    expect(requestSingleInstanceLock).not.toHaveBeenCalled();
    expect(installMainLifecycle).not.toHaveBeenCalled();
  });

  it("Nomi Helper 带 mcpNodeLauncher.js 时进入 mcp-stdio，绝不抢单实例锁也不触发误退", () => {
    const argv = [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpNodeLauncher.js",
    ];
    const launchMode = classifyProcessLaunch({ env: {}, argv, execPath: argv[0] });
    const installMainLifecycle = vi.fn();
    const bootMcpStdio = vi.fn();

    const result = runDesktopLaunchGate({
      launchMode,
      argv,
      allowE2eMultiInstance: false,
      appName: "Nomi",
      installMainLifecycle,
      bootMcpStdio,
    });

    expect(result.kind).toBe("mcp-stdio");
    expect(result.hasSingleInstanceLock).toBe(false);
    expect(dockHide).toHaveBeenCalledTimes(1);
    expect(installMainLifecycle).toHaveBeenCalledTimes(1);
    expect(setName).toHaveBeenCalledWith("Nomi");
    expect(bootMcpStdio).toHaveBeenCalledWith(expect.objectContaining({ scriptKind: "node-launcher" }));
    expect(requestSingleInstanceLock).not.toHaveBeenCalled();
    expect(exitBeforeBoot).not.toHaveBeenCalled();
  });

  it("单入口回归守卫：bootMcpStdioMainProcess 不再分流到已删除的 mcpStdioServer，全部走 mcpHttpForwarder", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "electron/productionRun/productionRunDesktopLifecycle.ts"), "utf8");
    expect(source).toContain('import("../capabilityCore/mcpHttpForwarder")');
    expect(source).not.toContain("mcpStdioServer");
    expect(source).not.toContain('args.scriptKind === "http-forwarder"');
    expect(fs.existsSync(path.join(process.cwd(), "electron/capabilityCore/mcpStdioServer.ts"))).toBe(false);
  });

  it.each([
    {
      label: "macOS 正常主程序 Nomi.app/Contents/MacOS/Nomi",
      argv: ["/Applications/Nomi.app/Contents/MacOS/Nomi"],
      execPath: "/Applications/Nomi.app/Contents/MacOS/Nomi",
    },
    {
      label: "开发态 Electron 二进制",
      argv: ["/workspace/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", "."],
      execPath: "/workspace/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
    },
  ])("正对照：$label 正常装生命周期并申请单实例锁（绝不误杀）", ({ argv, execPath }) => {
    const launchMode = classifyProcessLaunch({ env: {}, argv, execPath });
    const installMainLifecycle = vi.fn();
    const bootMcpStdio = vi.fn();

    const result = runDesktopLaunchGate({
      launchMode,
      argv,
      allowE2eMultiInstance: false,
      installMainLifecycle,
      bootMcpStdio,
    });

    expect(result.kind).toBe("interactive-desktop");
    expect(result.hasSingleInstanceLock).toBe(true);
    expect(installMainLifecycle).toHaveBeenCalledTimes(1);
    expect(requestSingleInstanceLock).toHaveBeenCalledTimes(1);
    expect(requestSingleInstanceLock).toHaveBeenCalledWith(undefined);
    expect(dockHide).not.toHaveBeenCalled();
    expect(exitBeforeBoot).not.toHaveBeenCalled();
    expect(bootMcpStdio).not.toHaveBeenCalled();
  });

  it("后台桌面冷启（NOMI_LAUNCH_BACKGROUND=1）通过 requestSingleInstanceLock 传递 background 载荷", () => {
    const argv = ["/Applications/Nomi.app/Contents/MacOS/Nomi"];
    const launchMode = classifyProcessLaunch({
      env: { NOMI_LAUNCH_BACKGROUND: "1" },
      argv,
      execPath: argv[0],
    });
    const installMainLifecycle = vi.fn();

    const result = runDesktopLaunchGate({
      launchMode,
      argv,
      allowE2eMultiInstance: false,
      installMainLifecycle,
    });

    expect(result.kind).toBe("background-desktop");
    expect(result.hasSingleInstanceLock).toBe(true);
    expect(requestSingleInstanceLock).toHaveBeenCalledWith({ launchIntent: "background" });
    expect(exitBeforeBoot).not.toHaveBeenCalled();
  });
});
