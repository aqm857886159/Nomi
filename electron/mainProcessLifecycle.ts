import fs from "node:fs";
import type { MessageBoxOptions, MessageBoxSyncOptions, MoveToApplicationsFolderOptions } from "electron";
import {
  installCrashHandlers,
  installProcessGoneHandlers,
  installUncaughtExceptionNoiseFilter,
  startNativeCrashCapture,
} from "./crashLog";
import { installStallMonitor } from "./diagnostics/stallMonitor";
import { desktopT } from "./desktopStrings";
import { installMainLogger, logError, markStderrAsDiagnosticSurface } from "./logging/logger";
import { installParentProcessWatchdog } from "./parentProcessWatchdog";
import { installProcessStdioErrorGuards } from "./processStdio";
import { isE2eModeEnabled, setProductionRunE2eFixturePackagedState } from "./shared/productionRunE2eFixtureGate";
import { exitWithoutConfirmation, registerQuitDrain } from "./quitTeardown";
import { isMcpStdioLaunch } from "./productionRun/desktopLaunchIntent";

type ElectronAppLifecycle = {
  readonly isPackaged: boolean;
};

type MainProcessLifecycleDependencies = {
  env?: NodeJS.ProcessEnv;
  argv?: readonly string[];
  execPath?: string;
  installCrashHandlers?: typeof installCrashHandlers;
  installUncaughtExceptionNoiseFilter?: typeof installUncaughtExceptionNoiseFilter;
  installProcessGoneHandlers?: typeof installProcessGoneHandlers;
  installStallMonitor?: typeof installStallMonitor;
  startNativeCrashCapture?: typeof startNativeCrashCapture;
  installParentProcessWatchdog?: typeof installParentProcessWatchdog;
  installProcessStdioErrorGuards?: typeof installProcessStdioErrorGuards;
  installMainLogger?: typeof installMainLogger;
  markStderrAsDiagnosticSurface?: typeof markStderrAsDiagnosticSurface;
};

function readLauncherPid(env: NodeJS.ProcessEnv): number | undefined {
  const launcherPid = Number(env.NOMI_LAUNCHER_PID);
  return Number.isInteger(launcherPid) && launcherPid > 1 ? launcherPid : undefined;
}

export function installMainProcessLifecycle(
  app: ElectronAppLifecycle,
  dependencies: MainProcessLifecycleDependencies = {},
): void {
  setProductionRunE2eFixturePackagedState(app.isPackaged);
  const crashHandlerInstaller = dependencies.installCrashHandlers ?? installCrashHandlers;
  const watchdogInstaller =
    dependencies.installParentProcessWatchdog ?? installParentProcessWatchdog;
  const stdioGuardInstaller =
    dependencies.installProcessStdioErrorGuards ?? installProcessStdioErrorGuards;
  const processGoneInstaller =
    dependencies.installProcessGoneHandlers ?? installProcessGoneHandlers;
  const stallMonitorInstaller = dependencies.installStallMonitor ?? installStallMonitor;
  const nativeCrashCaptureStarter =
    dependencies.startNativeCrashCapture ?? startNativeCrashCapture;
  const noiseFilterInstaller =
    dependencies.installUncaughtExceptionNoiseFilter ?? installUncaughtExceptionNoiseFilter;
  const mainLoggerInstaller = dependencies.installMainLogger ?? installMainLogger;
  const hostSurfaceMarker =
    dependencies.markStderrAsDiagnosticSurface ?? markStderrAsDiagnosticSurface;
  stdioGuardInstaller();
  // MCP stdio 进程（NOMI_MCP_STDIO=1）的 stderr 不是开发者的终端，而是**宿主协议面**：
  // stdout 整条让给了 JSON-RPC，宿主（Claude Code / Codex）唯一看得见我们诊断的地方就是它，
  // 打包版尤其——那正是真实宿主拉起我们的形态。所以这个进程里日志必须无条件镜像过去。
  // 必须排在 mainLoggerInstaller 之前：会话表头是第一行日志，晚一步它就只落盘、进不了宿主视野，
  // 而「这次到底起没起来、是哪个构建」正是宿主排查时要看的第一行。
  const launchEnv = dependencies.env ?? process.env;
  const launchInput = {
    env: launchEnv,
    ...(dependencies.argv ? { argv: dependencies.argv } : {}),
    ...(dependencies.execPath ? { execPath: dependencies.execPath } : {}),
  };
  if (isMcpStdioLaunch(launchInput)) hostSurfaceMarker();
  // 排在崩溃处理之前：日志的第一行就是会话表头（版本/平台/pid）。启动早期崩掉时，
  // 「这次会话到底起没起来、是哪个构建」全靠它——晚装一步就正好丢掉最该有的那一行。
  mainLoggerInstaller();
  crashHandlerInstaller();
  // 装在 crashHandlerInstaller 之后：uncaughtExceptionMonitor 与 uncaughtException 是两条独立通道，
  // monitor 永远先跑、永远落盘（留证不受影响），这条只决定「要不要弹那个原生崩溃框」。
  noiseFilterInstaller();
  // Crashpad 必须在 app ready 前装（本函数由 main.ts 顶层调用），否则原生崩溃拿不到 minidump。
  nativeCrashCaptureStarter();
  // 不传 target：进程死亡事件挂在 Electron 的 app 上（覆盖所有窗口，含辅助窗），由 crashLog 自己绑。
  processGoneInstaller();
  // 卡顿时间线的主进程监视器（诊断包用，只写本机）；非桌面主进程（MCP stdio / 误入的 Helper）自己不装。回滚 = 删这一行。
  stallMonitorInstaller(launchInput);
  const stopParentProcessWatchdog = watchdogInstaller({
    // 正装由操作系统管理；只有开发/测试实例应跟随临时启动器退出。
    enabled: !app.isPackaged,
    // 启动器可能在 Electron 完成模块加载前已被强杀；此时 process.ppid 已经变成 1。
    // 显式传入 spawn 时的 PID，才能封住这段启动竞态。
    parentPid: readLauncherPid(dependencies.env ?? process.env),
    // 启动器没了就没人能回答关窗确认：交给退出 owner 只跑关键排空（中止导出、落盘 Agent 会话）后退出。
    // 看门狗首次检查在 setInterval 一个周期后，main.ts 顶层同步装的 owner 那时必然已就位。
    exit: () => exitWithoutConfirmation("parent-process-exited"),
  });
  registerQuitDrain("parent-process-watchdog", stopParentProcessWatchdog, { required: false, timeoutMs: 100 });
}

type MacApplicationsApp = {
  readonly isPackaged: boolean;
  isInApplicationsFolder?: () => boolean;
  moveToApplicationsFolder?: (options?: MoveToApplicationsFolderOptions) => boolean;
};

type MacApplicationsDialog = {
  showMessageBox: (options: MessageBoxOptions) => Promise<{ response: number }>;
  showMessageBoxSync: (options: MessageBoxSyncOptions) => number;
};

type MacApplicationsPromptDependencies = {
  platform?: NodeJS.Platform;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
  isInteractiveDesktop?: boolean;
  isDirectoryWritable?: (dirPath: string) => boolean;
  logMoveError?: (error: unknown) => void;
};

function mountedVolumeRoot(targetPath: string): string | null {
  const normalized = targetPath.replaceAll("\\", "/");
  const match = /^(\/Volumes\/[^/]+)(?:\/|$)/.exec(normalized);
  return match ? match[1] : null;
}

function isWritableDirectory(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function isLaunchedFromMacDiskImage(
  execPath: string,
  isWritable: (dirPath: string) => boolean = isWritableDirectory,
): boolean {
  const normalized = execPath.replaceAll("\\", "/");
  // Unsigned macOS apps opened directly from a DMG run under Gatekeeper App Translocation
  // or directly from a read-only mounted /Volumes/<disk> image (never a writable external drive).
  if (normalized.includes("/AppTranslocation/")) return true;
  const volumeRoot = mountedVolumeRoot(normalized);
  if (!volumeRoot) return false;
  return !isWritable(volumeRoot);
}

/**
 * When a packaged macOS interactive launch runs directly from a DMG or Gatekeeper App Translocation,
 * offer to move Nomi into /Applications via Electron's native app.moveToApplicationsFolder().
 * Returns true when Electron accepted the move and is relaunching from /Applications.
 */
export async function maybePromptMoveToApplicationsFolder(
  app: MacApplicationsApp,
  dialog: MacApplicationsDialog,
  dependencies: MacApplicationsPromptDependencies = {},
): Promise<boolean> {
  const platform = dependencies.platform ?? process.platform;
  const env = dependencies.env ?? process.env;
  if (
    platform !== "darwin"
    || !app.isPackaged
    || dependencies.isInteractiveDesktop === false
    || isE2eModeEnabled(env)
    || typeof app.isInApplicationsFolder !== "function"
    || typeof app.moveToApplicationsFolder !== "function"
    || app.isInApplicationsFolder()
  ) {
    return false;
  }
  const execPath = dependencies.execPath ?? process.execPath;
  if (!isLaunchedFromMacDiskImage(execPath, dependencies.isDirectoryWritable)) {
    return false;
  }
  const choice = await dialog.showMessageBox({
    type: "question",
    message: desktopT("macInstall.moveTitle"),
    detail: desktopT("macInstall.moveDetail"),
    buttons: [desktopT("macInstall.moveAction"), desktopT("macInstall.notNow")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (choice.response !== 0) return false;
  try {
    return app.moveToApplicationsFolder({
      conflictHandler: (conflictType) => {
        if (conflictType === "existsAndRunning") {
          dialog.showMessageBoxSync({
            type: "warning",
            message: desktopT("macInstall.runningTitle"),
            detail: desktopT("macInstall.runningDetail"),
            buttons: [desktopT("macInstall.ok")],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          });
          return false;
        }
        const replaceChoice = dialog.showMessageBoxSync({
          type: "question",
          message: desktopT("macInstall.replaceTitle"),
          detail: desktopT("macInstall.replaceDetail"),
          buttons: [desktopT("macInstall.replaceAction"), desktopT("common.cancel")],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        return replaceChoice === 0;
      },
    });
  } catch (error) {
    (dependencies.logMoveError ?? ((err) => logError("main", "move-to-applications-failed", err)))(error);
    await dialog.showMessageBox({
      type: "warning",
      message: desktopT("macInstall.failedTitle"),
      detail: desktopT("macInstall.failedDetail"),
      buttons: [desktopT("macInstall.ok")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return false;
  }
}
