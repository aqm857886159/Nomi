import { app } from "electron";
import path from "node:path";

import { revealMainWindow, sendToMainWindow } from "../mainWindowPresence";
import { exitBeforeBoot, requestQuit } from "../quitTeardown";
import { loadOrCreateArtifactPreviewSecret } from "./artifactProjection";
import {
  classifySecondInstance,
  singleInstanceLockData,
  type DesktopLaunchMode,
  type McpStdioScriptKind,
  type SecondInstanceAdditionalData,
} from "./desktopLaunchIntent";
import { resolveProductionDeepLink, type ProductionDeepLinkTarget } from "./productionDeepLink";
import { createProductionRunRepository } from "./productionRunRepository";
import { logError, logInfo, logWarn } from "../logging/logger";

type InstallArgs = {
  isMcpStdio: boolean;
  allowE2eMultiInstance: boolean;
  hasSingleInstanceLock: boolean;
  /** Optional diagnostic sink for startup failures (kept injectable for tests). */
  log?: (message: string) => void;
};

export function installProductionRunDesktopLifecycle(args: InstallArgs): {
  ensureArtifactPreviewSecret: () => void;
  flushPendingProductionDeepLink: () => void;
} {
  let pendingProductionDeepLink: string | null = null;

  function deliverProductionDeepLink(target: ProductionDeepLinkTarget): void {
    // 叫回只发意图（主窗主人决定建、等还是亮）；主窗不在或在建时先记下，就绪后冲刷（只投递一次）。
    revealMainWindow("deep-link");
    if (!sendToMainWindow("nomi:production-deep-link", target)) {
      // 按目标形状重建（工程级/节点级/Run 级三种，见 ProductionDeepLinkTarget）——
      // 旧版无条件拼 /run/{runId}，工程级目标会拼出 /run/undefined 这种再也解析不回来的链接。
      const project = encodeURIComponent(target.projectId);
      pendingProductionDeepLink = target.runId
        ? `nomi://project/${project}/run/${encodeURIComponent(target.runId)}${target.artifactId ? `?artifact=${encodeURIComponent(target.artifactId)}` : ""}`
        : target.nodeId
          ? `nomi://project/${project}/node/${encodeURIComponent(target.nodeId)}`
          : `nomi://project/${project}`;
    }
  }

  function handleProductionDeepLink(rawUrl: string): void {
    if (!app.isReady()) {
      pendingProductionDeepLink = rawUrl;
      return;
    }
    try {
      const target = resolveProductionDeepLink(rawUrl, createProductionRunRepository());
      deliverProductionDeepLink(target);
    } catch (error) {
      logWarn("production-run", "invalid-deep-link-ignored", undefined, error);
    }
  }

  function flushPendingProductionDeepLink(): void {
    if (!pendingProductionDeepLink) return;
    const rawUrl = pendingProductionDeepLink;
    pendingProductionDeepLink = null;
    handleProductionDeepLink(rawUrl);
  }

  function ensureArtifactPreviewSecret(): void {
    if (String(process.env.NOMI_ARTIFACT_PREVIEW_SECRET || "").trim()) return;
    try {
      process.env.NOMI_ARTIFACT_PREVIEW_SECRET = loadOrCreateArtifactPreviewSecret(
        path.join(app.getPath("userData"), "capability-core", "artifact-preview.key"),
      );
    } catch {
      // Tests and pre-ready lifecycle hooks may not expose app.getPath; the module falls back to a process secret.
    }
  }

  app.on("open-url", (event, rawUrl) => {
    event.preventDefault();
    if (rawUrl.startsWith("nomi://")) handleProductionDeepLink(rawUrl);
  });

  if (!args.isMcpStdio && !args.allowE2eMultiInstance) {
    if (!args.hasSingleInstanceLock) {
      // Electron otherwise exits with code 0 and no window, which looks like a
      // renderer crash when another Nomi instance owns the profile lock.
      (args.log ?? ((message: string) => logError("main", "single-instance-exit", undefined, { reason: message })))(
        "[nomi:desktop] another Nomi instance is already using this profile; this process is exiting. " +
          "Close the running Nomi app, or set NOMI_ELECTRON_USER_DATA_DIR to an isolated directory for development.",
      );
      app.quit();
    } else {
      // 用户再次启动 app（双击图标 / 点任务栏）或打开 nomi:// 深链时，叫回主窗；
      // 后台 MCP / Helper / 后台冷启锁竞争的 second-instance 绝不打断已收起的窗口（#1629）。
      // 零窗口、藏着、最小化、正在建、正在退都由主窗主人处理（issue #62；正在退时退完自动重开一次）。
      app.on("second-instance", (_event, commandLine, _workingDirectory, additionalData) => {
        const decision = classifySecondInstance(commandLine, additionalData);
        if (decision.deepLink) handleProductionDeepLink(decision.deepLink);
        if (!decision.shouldRevealWindow) {
          logInfo("main", "second-instance-background-ignored", { reason: decision.reason });
          return;
        }
        revealMainWindow("second-instance");
      });
    }
  }

  return { ensureArtifactPreviewSecret, flushPendingProductionDeepLink };
}

/**
 * 后台 MCP stdio 主进程就绪后的无头启动入口（#1629）：
 * 再次隐藏 Dock，重定向 console 到 stderr 避免污染 stdout 协议帧，
 * 所有历史入口统一经 mcpHttpForwarder 转发到唯一的活 Nomi 实例；
 * 启动失败则经 quit owner 排空并以 1 退出。
 */
function bootMcpStdioMainProcess(args: {
  scriptKind?: McpStdioScriptKind;
  ensureArtifactPreviewSecret: () => void;
}): void {
  void args;
  void app
    .whenReady()
    .then(async () => {
      app.dock?.hide?.();
      const toErr = (...parts: unknown[]) =>
        process.stderr.write(`${parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ")}\n`);
      console.log = toErr;
      console.info = toErr;
      console.warn = toErr;
      console.debug = toErr;
      if (!String(process.env.NOMI_MCP_APP_COMMAND || "").trim()) {
        const { resolveDefaultAppCommand } = await import("../capabilityCore/mcpInstanceBoot");
        const fallback = resolveDefaultAppCommand();
        if (fallback) process.env.NOMI_MCP_APP_COMMAND = fallback;
      }
      await import("../capabilityCore/mcpHttpForwarder");
    })
    .catch((error) => {
      process.stderr.write(`[nomi:mcp-stdio] 启动失败: ${error instanceof Error ? error.message : String(error)}\n`);
      requestQuit({ exitCode: 1 });
    });
}

export type DesktopLaunchGateArgs = {
  launchMode: DesktopLaunchMode;
  argv?: readonly string[];
  allowE2eMultiInstance: boolean;
  appName?: string;
  installMainLifecycle: () => void;
  hideDock?: () => void;
  setAppName?: (name: string) => void;
  requestSingleInstanceLock?: (data?: SecondInstanceAdditionalData) => boolean;
  exitImmediate?: (code: number) => void;
  installLifecycle?: typeof installProductionRunDesktopLifecycle;
  bootMcpStdio?: typeof bootMcpStdioMainProcess;
  logUnexpectedHelper?: typeof logWarn;
};

export type DesktopLaunchGateResult = {
  kind: "exited-unexpected-helper" | "mcp-stdio" | "background-desktop" | "interactive-desktop";
  hasSingleInstanceLock: boolean;
  ensureArtifactPreviewSecret: () => void;
  flushPendingProductionDeepLink: () => void;
};

const noop = (): void => undefined;

/**
 * 桌面主进程启动唯一守卫（#1629 / #1754）：
 *   · `unexpected-helper-main`：macOS 上 Nomi Helper 绝不允许以交互/后台桌面主进程启动。先藏 Dock、
 *     写一条脱敏诊断日志（仅含 reason/argvLength/hasMcpScript），经 quitTeardown#exitBeforeBoot 立即以 0 退出，
 *     绝不装桌面生命周期、绝不碰 requestSingleInstanceLock、绝不进 app.whenReady 开窗或起能力核；
 *   · `mcp-stdio`：先藏 Dock、装主进程生命周期，绝不抢单实例锁，走无头 MCP stdio/forwarder；
 *   · `background-desktop` / `interactive-desktop`：正常装生命周期并按启动意图获取单实例锁。
 */
export function runDesktopLaunchGate(args: DesktopLaunchGateArgs): DesktopLaunchGateResult {
  const { launchMode } = args;
  if (launchMode.kind === "unexpected-helper-main") {
    const argv = args.argv ?? process.argv;
    if (args.hideDock) args.hideDock();
    else app.dock?.hide?.();
    (args.logUnexpectedHelper ?? logWarn)("main", "unexpected-helper-main-exit", {
      reason: launchMode.reason,
      argvLength: argv.length,
      hasMcpScript: false,
    });
    if (args.exitImmediate) args.exitImmediate(0);
    else exitBeforeBoot(app, 0);
    return {
      kind: "exited-unexpected-helper",
      hasSingleInstanceLock: false,
      ensureArtifactPreviewSecret: noop,
      flushPendingProductionDeepLink: noop,
    };
  }

  const installLifecycle = args.installLifecycle ?? installProductionRunDesktopLifecycle;
  if (launchMode.kind === "mcp-stdio") {
    if (args.hideDock) args.hideDock();
    else app.dock?.hide?.();
    args.installMainLifecycle();
    if (args.appName) {
      if (args.setAppName) args.setAppName(args.appName);
      else app.setName(args.appName);
    }
    const lifecycle = installLifecycle({
      isMcpStdio: true,
      allowE2eMultiInstance: args.allowE2eMultiInstance,
      hasSingleInstanceLock: false,
    });
    (args.bootMcpStdio ?? bootMcpStdioMainProcess)({
      scriptKind: launchMode.scriptKind,
      ensureArtifactPreviewSecret: lifecycle.ensureArtifactPreviewSecret,
    });
    return {
      kind: "mcp-stdio",
      hasSingleInstanceLock: false,
      ...lifecycle,
    };
  }

  args.installMainLifecycle();
  const singleInstanceData = singleInstanceLockData(launchMode);
  const requestLock =
    args.requestSingleInstanceLock ??
    ((data?: SecondInstanceAdditionalData) =>
      data ? app.requestSingleInstanceLock(data) : app.requestSingleInstanceLock());
  const hasSingleInstanceLock = args.allowE2eMultiInstance ? true : requestLock(singleInstanceData);
  const lifecycle = installLifecycle({
    isMcpStdio: false,
    allowE2eMultiInstance: args.allowE2eMultiInstance,
    hasSingleInstanceLock,
  });
  return {
    kind: launchMode.kind,
    hasSingleInstanceLock,
    ...lifecycle,
  };
}
