import { beforeEach, describe, expect, it, vi } from "vitest";
import { desktopT } from "./desktopStrings";
import { installMainProcessLifecycle, maybePromptMoveToApplicationsFolder } from "./mainProcessLifecycle";
import { installQuitTeardown, resetQuitTeardownForTests } from "./quitTeardown";
import type { ParentProcessWatchdogOptions } from "./parentProcessWatchdog";

/** Lifecycle app plus the real quit owner on a stand-in Electron app. */
function createApp(isPackaged: boolean) {
  const listeners = new Map<string, (event: { preventDefault: () => void }) => void>();
  const owner = { on: (name: string, listener: (...args: never[]) => void) => { listeners.set(name, listener as (event: { preventDefault: () => void }) => void); }, whenReady: () => Promise.resolve(), quit: vi.fn(), exit: vi.fn() };
  const exports = vi.fn(() => 0);
  const lane = vi.fn(async () => undefined);
  const installOwner = () => installQuitTeardown(owner, { disposeBackgroundLifecycle: vi.fn(), stopDesktopCapabilityCore: vi.fn(), abortAllActiveExports: exports, disposeDesktopLaneIpc: lane });
  return { app: { isPackaged }, owner, exports, lane, installOwner, willQuit: () => listeners.get("will-quit")?.({ preventDefault: vi.fn() }) };
}

describe("installMainProcessLifecycle", () => {
  beforeEach(() => resetQuitTeardownForTests());
  it("launcher loss exits through the owner's critical drains instead of a bare app.exit", async () => {
    const { app, owner, exports, lane, installOwner } = createApp(false);
    let options: ParentProcessWatchdogOptions | undefined;
    installMainProcessLifecycle(app, {
      env: { NOMI_LAUNCHER_PID: "42" },
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards: vi.fn(),
      installParentProcessWatchdog: vi.fn((value: ParentProcessWatchdogOptions) => { options = value; return vi.fn(); }),
    });
    installOwner();
    options!.exit(0);
    await vi.waitFor(() => expect(owner.exit).toHaveBeenCalledWith(0));
    expect(exports).toHaveBeenCalledOnce();
    expect(lane).toHaveBeenCalledOnce();
    expect(owner.quit).not.toHaveBeenCalled();
  });

  it("卡顿监视器装在进程死亡处理旁边，并带着 env（MCP stdio 子进程靠它跳过）", () => {
    const { app } = createApp(true);
    const order: string[] = [];
    const env = { NOMI_MCP_STDIO: "1" };
    const installStallMonitor = vi.fn(() => { order.push("stall"); return null; });
    installMainProcessLifecycle(app, {
      env,
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards: vi.fn(),
      installProcessGoneHandlers: vi.fn(() => { order.push("gone"); }),
      installStallMonitor,
      installParentProcessWatchdog: vi.fn(() => vi.fn()),
      markStderrAsDiagnosticSurface: vi.fn(),
    });
    expect(installStallMonitor).toHaveBeenCalledWith({ env });
    expect(order).toEqual(["gone", "stall"]);
  });

  it("使用启动器显式传入的 PID，覆盖安装前已经被重新托管的竞态", async () => {
    const { app, installOwner, willQuit } = createApp(false);
    const stop = vi.fn();
    const installCrashHandlers = vi.fn();
    const installProcessStdioErrorGuards = vi.fn();
    const installParentProcessWatchdog = vi.fn(() => stop);

    installMainProcessLifecycle(app, {
      env: { NOMI_LAUNCHER_PID: "42" },
      installCrashHandlers,
      installProcessStdioErrorGuards,
      installParentProcessWatchdog,
    });

    expect(installProcessStdioErrorGuards).toHaveBeenCalledOnce();
    expect(installCrashHandlers).toHaveBeenCalledOnce();
    expect(installProcessStdioErrorGuards.mock.invocationCallOrder[0]).toBeLessThan(
      installCrashHandlers.mock.invocationCallOrder[0],
    );
    expect(installParentProcessWatchdog).toHaveBeenCalledWith(expect.objectContaining({
      enabled: true,
      parentPid: 42,
    }));

    installOwner();
    willQuit();
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });

  it("装齐三层崩溃证据：JS 异常 / 原生 minidump / 进程死亡，且 Crashpad 挂在 app 上", () => {
    const { app } = createApp(true);
    const installProcessGoneHandlers = vi.fn();
    const startNativeCrashCapture = vi.fn();

    installMainProcessLifecycle(app, {
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards: vi.fn(),
      installParentProcessWatchdog: vi.fn(() => vi.fn()),
      installProcessGoneHandlers,
      startNativeCrashCapture,
    });

    expect(startNativeCrashCapture).toHaveBeenCalledOnce();
    // 进程死亡要挂在 app 上（辅助窗口的渲染进程挂单个 webContents 会漏）——由 crashLog 自绑 app。
    expect(installProcessGoneHandlers).toHaveBeenCalledOnce();
  });

  // MCP stdio 进程的 stderr 是宿主协议面（stdout 整条给了 JSON-RPC，宿主只能从 stderr 看诊断）。
  // 日志收口那次把它当成了 dev 便利：打包版直接不镜像，于是真实宿主拉起的那个形态彻底哑掉。
  // 顺序同样是产品语义——会话表头是第一行日志，晚一步就只落盘、进不了宿主视野。
  it("MCP stdio 进程在装日志之前就把 stderr 标成宿主诊断面", () => {
    const { app } = createApp(true);
    const markStderrAsDiagnosticSurface = vi.fn();
    const installMainLogger = vi.fn();

    installMainProcessLifecycle(app, {
      env: { NOMI_MCP_STDIO: "1" },
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards: vi.fn(),
      installParentProcessWatchdog: vi.fn(() => vi.fn()),
      markStderrAsDiagnosticSurface,
      installMainLogger,
    });

    expect(markStderrAsDiagnosticSurface).toHaveBeenCalledOnce();
    expect(markStderrAsDiagnosticSurface.mock.invocationCallOrder[0]).toBeLessThan(
      installMainLogger.mock.invocationCallOrder[0],
    );
  });

  it("宿主剥离 NOMI_MCP_STDIO 但 argv 指向 mcpNodeLauncher.js 时，同样标成宿主诊断面且透传 argv 给监视器跳过", () => {
    const { app } = createApp(true);
    const markStderrAsDiagnosticSurface = vi.fn();
    const installStallMonitor = vi.fn(() => null);
    const argv = [
      "/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper",
      "/Applications/Nomi.app/Contents/Resources/app.asar/dist-electron/capabilityCore/mcpNodeLauncher.js",
    ];

    installMainProcessLifecycle(app, {
      env: {},
      argv,
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards: vi.fn(),
      installParentProcessWatchdog: vi.fn(() => vi.fn()),
      markStderrAsDiagnosticSurface,
      installMainLogger: vi.fn(),
      installStallMonitor,
    });

    expect(markStderrAsDiagnosticSurface).toHaveBeenCalledOnce();
    expect(installStallMonitor).toHaveBeenCalledWith({ env: {}, argv });
  });

  it("GUI 进程不动 stderr：那里它就是开发者的终端，打包后本就该安静", () => {
    const { app } = createApp(true);
    const markStderrAsDiagnosticSurface = vi.fn();

    installMainProcessLifecycle(app, {
      env: {},
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards: vi.fn(),
      installParentProcessWatchdog: vi.fn(() => vi.fn()),
      markStderrAsDiagnosticSurface,
      installMainLogger: vi.fn(),
    });

    expect(markStderrAsDiagnosticSurface).not.toHaveBeenCalled();
  });

  it("打包实例不启用开发父进程守卫", () => {
    const { app } = createApp(true);
    const installParentProcessWatchdog = vi.fn(() => vi.fn());
    const installProcessStdioErrorGuards = vi.fn();

    installMainProcessLifecycle(app, {
      env: { NOMI_LAUNCHER_PID: "42" },
      installCrashHandlers: vi.fn(),
      installProcessStdioErrorGuards,
      installParentProcessWatchdog,
    });

    expect(installProcessStdioErrorGuards).toHaveBeenCalledOnce();
    expect(installParentProcessWatchdog).toHaveBeenCalledWith(expect.objectContaining({
      enabled: false,
      parentPid: 42,
    }));
  });
});

describe("maybePromptMoveToApplicationsFolder", () => {
  const translocatedExec = "/var/folders/ab/cd/T/AppTranslocation/11111111-2222-3333-4444-555555555555/d/Nomi.app/Contents/MacOS/Nomi";
  const mountedDmgExec = "/Volumes/Nomi 0.25.0/Nomi.app/Contents/MacOS/Nomi";
  const externalDriveExec = "/Volumes/ExternalSSD/Apps/Nomi.app/Contents/MacOS/Nomi";

  function makeDialog(responses: number[] = [0], syncResponses: number[] = [0]) {
    let asyncIndex = 0;
    let syncIndex = 0;
    return {
      showMessageBox: vi.fn(() => Promise.resolve({ response: responses[asyncIndex++] ?? 0 })),
      showMessageBoxSync: vi.fn(() => syncResponses[syncIndex++] ?? 0),
    };
  }

  it("skips non-macOS, unpackaged, E2E, background, already-installed, portable, and writable external drives", async () => {
    const dialog = makeDialog();
    const moveToApplicationsFolder = vi.fn(() => true);
    const app = { isPackaged: true, isInApplicationsFolder: () => false, moveToApplicationsFolder };

    expect(await maybePromptMoveToApplicationsFolder(app, dialog, { platform: "win32", execPath: translocatedExec })).toBe(false);
    expect(await maybePromptMoveToApplicationsFolder({ ...app, isPackaged: false }, dialog, { platform: "darwin", execPath: translocatedExec })).toBe(false);
    expect(await maybePromptMoveToApplicationsFolder(app, dialog, { platform: "darwin", execPath: translocatedExec, env: { NOMI_E2E: "1" } })).toBe(false);
    expect(await maybePromptMoveToApplicationsFolder(app, dialog, { platform: "darwin", execPath: translocatedExec, isInteractiveDesktop: false })).toBe(false);
    expect(await maybePromptMoveToApplicationsFolder({ ...app, isInApplicationsFolder: () => true }, dialog, { platform: "darwin", execPath: translocatedExec })).toBe(false);
    expect(await maybePromptMoveToApplicationsFolder(app, dialog, { platform: "darwin", execPath: "/opt/portable/Nomi.app/Contents/MacOS/Nomi" })).toBe(false);
    expect(await maybePromptMoveToApplicationsFolder(app, dialog, {
      platform: "darwin",
      execPath: externalDriveExec,
      isDirectoryWritable: () => true,
    })).toBe(false);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(moveToApplicationsFolder).not.toHaveBeenCalled();
  });

  it("prompts on App Translocation and read-only mounted DMG, and returns true when moved", async () => {
    for (const execPath of [translocatedExec, mountedDmgExec]) {
      const dialog = makeDialog([0]);
      const moveToApplicationsFolder = vi.fn(() => true);
      const moved = await maybePromptMoveToApplicationsFolder(
        { isPackaged: true, isInApplicationsFolder: () => false, moveToApplicationsFolder },
        dialog,
        { platform: "darwin", execPath, isDirectoryWritable: () => false },
      );
      expect(moved).toBe(true);
      expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
        message: desktopT("macInstall.moveTitle"),
        detail: desktopT("macInstall.moveDetail"),
        buttons: [desktopT("macInstall.moveAction"), desktopT("macInstall.notNow")],
      }));
      expect(moveToApplicationsFolder).toHaveBeenCalledOnce();
    }
  });

  it("continues startup without moving when user selects Not Now", async () => {
    const dialog = makeDialog([1]);
    const moveToApplicationsFolder = vi.fn(() => true);
    const moved = await maybePromptMoveToApplicationsFolder(
      { isPackaged: true, isInApplicationsFolder: () => false, moveToApplicationsFolder },
      dialog,
      { platform: "darwin", execPath: mountedDmgExec, isDirectoryWritable: () => false },
    );
    expect(moved).toBe(false);
    expect(moveToApplicationsFolder).not.toHaveBeenCalled();
  });

  it("handles exists and existsAndRunning conflicts through conflictHandler", async () => {
    const dialog = makeDialog([0], [0, 1, 0]);
    const outcomes: boolean[] = [];
    const moveToApplicationsFolder = vi.fn((options?: { conflictHandler?: (type: "exists" | "existsAndRunning") => boolean }) => {
      outcomes.push(options!.conflictHandler!("exists"));
      outcomes.push(options!.conflictHandler!("exists"));
      outcomes.push(options!.conflictHandler!("existsAndRunning"));
      return false;
    });
    const moved = await maybePromptMoveToApplicationsFolder(
      { isPackaged: true, isInApplicationsFolder: () => false, moveToApplicationsFolder },
      dialog,
      { platform: "darwin", execPath: translocatedExec },
    );
    expect(moved).toBe(false);
    expect(outcomes).toEqual([true, false, false]);
    expect(dialog.showMessageBoxSync).toHaveBeenNthCalledWith(1, expect.objectContaining({
      message: desktopT("macInstall.replaceTitle"),
      buttons: [desktopT("macInstall.replaceAction"), desktopT("common.cancel")],
    }));
    expect(dialog.showMessageBoxSync).toHaveBeenNthCalledWith(3, expect.objectContaining({
      message: desktopT("macInstall.runningTitle"),
      buttons: [desktopT("macInstall.ok")],
    }));
  });

  it("logs move failure, shows manual drag-to-Applications guidance, and continues startup", async () => {
    const dialog = makeDialog([0, 0]);
    const logMoveError = vi.fn();
    const boom = new Error("EACCES");
    const moved = await maybePromptMoveToApplicationsFolder(
      {
        isPackaged: true,
        isInApplicationsFolder: () => false,
        moveToApplicationsFolder: () => { throw boom; },
      },
      dialog,
      { platform: "darwin", execPath: mountedDmgExec, isDirectoryWritable: () => false, logMoveError },
    );
    expect(moved).toBe(false);
    expect(logMoveError).toHaveBeenCalledWith(boom);
    expect(dialog.showMessageBox).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: "warning",
      message: desktopT("macInstall.failedTitle"),
      detail: desktopT("macInstall.failedDetail"),
      buttons: [desktopT("macInstall.ok")],
    }));
  });
});
