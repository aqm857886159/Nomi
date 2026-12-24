import { isE2eModeEnabled, isE2eMultiInstanceAllowed } from "./shared/productionRunE2eFixtureGate";
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, protocol, session, shell } from "electron";
import MIN_WINDOW_SIZE from "./shared/mainWindowSize.json";
import { mainWindowWebPreferences } from "./mainWindowWebPreferences";
import { mainWindowChromeOptions, registerMainWindowChromeIpc } from "./mainWindowChrome";
import { startCatalogReconciliation } from "./ai/onboarding/catalogReconciliation";
import type { Rectangle, WebContents } from "electron";
import path from "node:path";
import { setImmediate as yieldToMain } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { createProject, createProjectAsync, deleteProject, diagnoseProject, drainWorkspacePersistenceWrites, listProjects, readProject, readProjectAsync, recoverProject, saveProject } from "./projects/repository";
import { registerProjectsIpc } from "./projects/projectsIpc";
import { registerAssetsIpc } from "./assets/assetsIpc";
import {
  clearModelCatalogVendorApiKey,
  deleteModelCatalogMapping,
  deleteModelCatalogModel,
  deleteModelCatalogModels,
  deleteModelCatalogVendor,
  ensureBuiltinModelSeeds,
  exportModelCatalogPackage,
  getModelCatalogHealth,
  getModelCatalogSnapshot,
  listModelCatalogMappings,
  listModelCatalogModels,
  listModelCatalogVendors,
} from "./catalog/catalogStore";
import { installCatalogBroadcaster } from "./catalog/catalogBroadcast";
import { projectRendererCatalogModel } from "./catalog/catalogModelAvailability";
import { projectRendererCatalogMapping } from "./catalog/catalogSnapshotProjection";
import { importRendererCatalogPackage, upsertRendererCatalogMapping, upsertRendererCatalogModel, upsertRendererCatalogVendor } from "./catalog/rendererCatalogMutation";
import { registerAssetTransportIpc } from "./assetTransportIpc";
import { retypeModelCatalogModel } from "./catalog/modelRetype";
import { registerTaskIpcHandlers } from "./tasks/taskIpcHandlers";
import { registerNotificationIpc } from "./notificationIpc";
import { openWorkspaceFolder, selectWorkspaceFolder } from "./workspace/workspaceIpc";
import { listWorkspaceFiles, resolveWorkspaceFilePath } from "./workspace/workspaceFileIndex";
import { registerWorkspaceFileDeleteIpc } from "./workspace/workspaceFileDelete";
import { registerWorkspaceSyncIpc } from "./workspace/workspaceSyncIpc";
import { installMainProcessLifecycle } from "./mainProcessLifecycle";
import { registerExportJobIpc } from "./export/exportJobIpc";
import { registerTextStreamIpc } from "./ai/textStreamIpc";
import { setEventLogSecretsProvider } from "./events/eventLogRepository";
import { registerEventsIpc } from "./events/eventsIpc";
import { registerPromptLibraryIpc } from "./promptLibrary/promptLibraryIpc";
import { registerBrowserViewIpc } from "./browser/core/browserViews";
import { registerBrowserPromptExtractionIpc } from "./browser/prompt/browserPromptExtractionRun";
import { applyProxyAtBoot, registerProxyIpc } from "./proxyIpc";
import { catalogSecretsProvider } from "./events/secretsProvider";
import { registerOnboardingIpc } from "./ai/onboarding/onboardingIpc";
import { registerProviderAdapterIpc } from "./providerAdapter/ipc";
import { registerExistingConnectionIpc } from "./providerAdapter/existingConnectionIpc";
import { isProductionWorkBusy, registerUpdaterIpc, startAutoUpdateCheck } from "./update/autoUpdater";
import { setRendererTarget } from "./capabilityCore/rendererBridge";
import { readMcpInfo, installMcp, uninstallMcp } from "./capabilityCore/mcpConfig";
import { registerNomiProtocolClient } from "./protocolRegistration";
import { verifyMcp } from "./capabilityCore/mcpVerify";
import { startDesktopMcpHttp, stopDesktopMcpHttp } from "./capabilityCore/mcpHttpDesktop";
import { registerCustomMcpProfileIpc, watchMcpProfiles } from "./capabilityCore/mcpProfiles";
import { registerLocalProtocol } from "./protocol/localProtocol";
import { installMainWindowInteractions } from "./mainWindowInteractions";
import { DEFAULT_DEV_RENDERER_URL, getMainWindow, resolveExplicitRendererUrl } from "./appWindowRegistry";
import { adoptMainWindow, installMainWindowOwner, mainWindowPhase, openMainWindow, rebuildMainWindow, revealMainWindow } from "./mainWindowPresence";
import { assertTrustedFireAndForget, assertTrustedSender, assertTrustedSync, assertTrustedUiSender } from "./ipcSenderGuard";
import { registerDirectorMobileIpc } from "./director/mobileBridgeIpc";
import { registerScreenshotIpc } from "./screenshot/screenshotIpc";
import { registerVideoIpc } from "./video/videoIpc";
import { registerTikhubConnectorIpc } from "./connectors/tikhubConnectorIpc";
import { desktopT, registerI18nIpc, setDesktopLocale } from "./i18n";
import { registerSettingsIpc } from "./settings/registerSettingsIpc";
import { registerIntegrationHandoffIpc } from "./integrationCertification/handoffQueue";
import { registerIntegrationSessionIpc } from "./integrationCertification/integrationSessionIpc";
import { installIntegrationSessionRuntime } from "./integrationCertification/integrationSessionRuntimeInstall";
import { registerProductionRunIpc } from "./productionRun/productionRunIpc";
import { registerProductionActionIpc } from "./productionRun/productionActionIpc";
import { runDesktopLaunchGate } from "./productionRun/productionRunDesktopLifecycle";
import { classifyProcessLaunch } from "./productionRun/desktopLaunchIntent";
import { canvasReadSurfaceRuntime } from "./capabilityCore/canvasReadSurfaceRuntime";
import { registerDesktopCanvasReadRuntime, type CanvasReadExecutionRuntime } from "./capabilityCore/canvasReadMainRuntime";
import { registerAgentLaneIpc, type LaneIpcRegistration } from "./agentLane/laneIpc";
import { registerAcpHostIpc, resolveAcpProjectCwd, type AcpHostIpcRegistration } from "./agentHost/acpHostIpc";
import { ensureAdapterInstalled, PINNED_ACP_ADAPTERS, resolveAdapterLaunchSpec, type AcpAdapterId } from "./agentHost/acpAdapterStore";
import { createDesktopLaneDependencies } from "./agentLane/laneDesktopRuntime";
import { bootResidentSurfaceLifecycle, residentGenerationFactory, residentGenerationUnavailableMessage } from "./capabilityCore/residentSurfaceLifecycle";
import { createDesktopProposalReceiptResolver } from "./capabilityCore/projectAgentReceiptResolver";
import { installContentSecurityPolicy } from "./contentSecurityPolicy";
import { installSessionPermissionPolicy } from "./security/permissionPolicy";
import { resolveDevRemoteDebuggingPort } from "./security/remoteDebugging";
import { registerSkillIpc } from "./skills/skillIpc";
import { logError, logWarn } from "./logging/logger";
import { seedFromStableInstallAtBoot } from "./settings/sideBySideInstallSeed";
import { registerDevDiagnostics } from "./logging/devDiagnostics";
import { registerRendererLogIpc } from "./logging/rendererLog";
import { createProjectInteractionCapture } from "./assets/projectInteractionCapture";
import { issueChildWindowProject } from "./assets/windowProjectCapture";
import { installWindowNavigation } from "./windowNavigation";
import { registerQuitDrain } from "./quitTeardown";
import { installMainQuitOwner } from "./quitOwnerMain";
import { backgroundWindowOptions, disposeBackgroundLifecycle, installBackgroundLifecycle, installBackgroundWindowBehavior, isBackgroundLaunch, touchBackgroundActivity } from "./backgroundLaunch";
// profile 重定向必须排在 installMainProcessLifecycle **之前**：崩溃处理与日志一装上就会写盘，
// 晚一步重定向，这次会话的头几行（含会话表头）会落在被隔离掉的那个目录里。
const configuredUserDataDir = String(process.env.NOMI_ELECTRON_USER_DATA_DIR || "").trim();
if (configuredUserDataDir) {
  // dev-electron.mjs 按 renderer 端口隔离 profile，避免复用旧 Vite chunk/code cache。
  app.setPath("userData", configuredUserDataDir);
  // 日志跟着 profile 走。macOS 的 `logs` 默认是 ~/Library/Logs/<app>，**不随 userData 变**——
  // 于是同一台机器上的每个实例（正装的、dev 的、E2E 的、多 worktree 的）都往同一个文件里写，
  // 日志互相交叉、诊断包也会把别人的会话打包进来（2026-09-06 走查实测：隔离实例的诊断包里
  // 出现了另一个 worktree 的崩溃栈）。profile 被显式隔离时，它的日志也必须被隔离。
  // 正常安装的用户没有这个 env，路径与从前逐字一致（仍是 ~/Library/Logs/Nomi）。
  app.setPath("logs", path.join(configuredUserDataDir, "logs"));
}
const launchMode = classifyProcessLaunch();
const allowE2eMultiInstance = isE2eMultiInstanceAllowed();
// 统一启动守卫（#1629 / #1754）：
//   · unexpected-helper-main（macOS Nomi Helper 无 MCP 参数误入 main.js）：先藏 Dock、写一条脱敏日志，
//     经 quitTeardown#exitBeforeBoot 立刻退出，绝不抢单实例锁、绝不进 app.whenReady 开窗或起能力核；
//   · mcp-stdio：藏 Dock、装生命周期，绝不抢单实例锁，直转无头 MCP stdio/forwarder；
//   · background-desktop / interactive-desktop：正常装生命周期并按启动意图获取单实例锁。
const startupGate = runDesktopLaunchGate({
  launchMode,
  allowE2eMultiInstance,
  appName: process.env.NOMI_APP_NAME,
  installMainLifecycle: () => installMainProcessLifecycle(app),
});
const isUnexpectedHelperMain = startupGate.kind === "exited-unexpected-helper";
const { hasSingleInstanceLock, ensureArtifactPreviewSecret, flushPendingProductionDeepLink } = startupGate;
if (!isUnexpectedHelperMain)
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "nomi-local",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);
const isDev = Boolean(process.env.VITE_DEV_SERVER_URL || process.env.NOMI_DESKTOP_DEV);
const devRemoteDebuggingPort = resolveDevRemoteDebuggingPort({
  isPackaged: app.isPackaged,
  isDev,
  isE2e: isE2eModeEnabled(),
  raw: process.env.NOMI_DESKTOP_REMOTE_DEBUGGING_PORT,
});
const DEV_RENDERER_LOAD_ATTEMPTS = 20;
const DEV_RENDERER_LOAD_RETRY_MS = 500;
const lowMemoryMode = process.env.NOMI_LOW_MEMORY_MODE === "1";
// 「本会话起不起能力核」的判断与记录是同一件事（residentSurfaceLifecycle 是唯一 owner）：
// 不起 = 常驻生成面按配置 disabled，lane 与付费卡读到的是这个相，而不是一个说不出原因的 undefined。
const capabilityCoreDisabled =
  isUnexpectedHelperMain || bootResidentSurfaceLifecycle({ env: process.env, lowMemoryMode }).phase === "disabled";
let runtimeModulePromise: Promise<typeof import("./runtime")> | null = null;
let capabilityCoreModule: typeof import("./capabilityCore/appIntegration") | null = null;
let capabilityCoreModulePromise: Promise<typeof import("./capabilityCore/appIntegration")> | null = null;
let capabilityPortCache: number | null = null;
let desktopCanvasReadExecutionRuntime: CanvasReadExecutionRuntime | null = null;
function loadRuntimeModule(): Promise<typeof import("./runtime")> {
  runtimeModulePromise ??= import("./runtime");
  return runtimeModulePromise;
}
async function loadCapabilityCoreModule(): Promise<typeof import("./capabilityCore/appIntegration")> {
  if (capabilityCoreDisabled) throw new Error(residentGenerationUnavailableMessage());
  if (capabilityCoreModule) return capabilityCoreModule;
  capabilityCoreModulePromise ??= import("./capabilityCore/appIntegration").then((module) => {
    capabilityCoreModule = module;
    return module;
  });
  return capabilityCoreModulePromise;
}

let desktopLaneIpc: LaneIpcRegistration | undefined;
let desktopAcpHostIpc: AcpHostIpcRegistration | undefined;
async function startDesktopCapabilityCore(): Promise<void> {
  if (!desktopCanvasReadExecutionRuntime) throw new Error("Canvas read execution runtime is unavailable");
  // TypeScript 的 CommonJS 动态 import 仍在一个微任务里同步加载整棵依赖树。首窗先交还事件循环。
  await yieldToMain();
  const core = await loadCapabilityCoreModule();
  await core.startCapabilityCore(
    async (payload, admission, options) => {
      const { runTask } = await loadRuntimeModule();
      return runTask(payload, admission, options);
    },
    async (payload) => {
      const { fetchTaskResult } = await loadRuntimeModule();
      return fetchTaskResult(payload);
    },
    {
      canvasReadExecutionRuntime: desktopCanvasReadExecutionRuntime,
      proposalReceiptFor: createDesktopProposalReceiptResolver(),
      onRpcActivity: touchBackgroundActivity,
    },
  );
  capabilityPortCache = core.getCapabilityPort();
  await startDesktopMcpHttp({
    rpcPort: () => capabilityPortCache,
    onActivity: touchBackgroundActivity,
    askUser: (questions, signal) => desktopAcpHostIpc ? desktopAcpHostIpc.askUser(questions, signal) : Promise.reject(new Error('No active ACP session')),
  }); // MCP 本机 HTTP 直连：领域调用经上面的回环 RPC 进来，必须在它之后起
  await yieldToMain();
  await loadRuntimeModule();
}

function stopDesktopCapabilityCore(): void {
  stopDesktopMcpHttp();
  capabilityCoreModule?.stopCapabilityCore();
  capabilityPortCache = null;
}

if (!isUnexpectedHelperMain) {
  if (devRemoteDebuggingPort) {
    app.commandLine.appendSwitch("remote-debugging-port", devRemoteDebuggingPort);
  }
  if (
    (lowMemoryMode && process.env.NOMI_KEEP_HARDWARE_ACCELERATION !== "1") ||
    process.env.NOMI_DISABLE_HARDWARE_ACCELERATION === "1"
  ) {
    app.disableHardwareAcceleration();
  }
  if (lowMemoryMode) {
    app.commandLine.appendSwitch("disable-features", "AudioServiceOutOfProcess");
  }
  if ((lowMemoryMode && process.env.NOMI_KEEP_GPU_PROCESS !== "1") || process.env.NOMI_IN_PROCESS_GPU === "1") {
    app.commandLine.appendSwitch("in-process-gpu");
  }
  // Opt-in low-memory mode for constrained machines. V8 --jitless removes the
  // large executable-code reservation that dominates the studio renderer on
  // Windows, but it also disables WebAssembly-backed features such as local
  // background removal. Keep the default on the full-capability path.
  if (lowMemoryMode || process.env.NOMI_DISABLE_V8_JIT === "1") {
    app.commandLine.appendSwitch("js-flags", "--jitless");
  } else if (process.env.NOMI_V8_FLAGS) {
    app.commandLine.appendSwitch("js-flags", process.env.NOMI_V8_FLAGS);
  }
}

function getRendererUrl(): string {
  const explicit = resolveExplicitRendererUrl();
  if (explicit) return explicit;
  if (isDev) return DEFAULT_DEV_RENDERER_URL;
  return pathToFileURL(path.join(__dirname, "../dist/index.html")).toString();
}

function getRendererUrlWithRoute(currentUrl?: string): string {
  const rendererUrl = getRendererUrl();
  if (!currentUrl) return rendererUrl;
  try {
    const current = new URL(currentUrl);
    const routeHash = current.hash && current.hash.startsWith("#/") ? current.hash : "";
    const explicitProjectId = current.searchParams.get("projectId")?.trim() || "";
    const next = new URL(rendererUrl);
    if (routeHash) {
      next.hash = routeHash;
    } else if (explicitProjectId) {
      next.hash = `/studio?projectId=${encodeURIComponent(explicitProjectId)}`;
    }
    return next.toString();
  } catch {
    return rendererUrl;
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadRendererWithRetry(mainWindow: BrowserWindow, rendererUrl: string): Promise<void> {
  const attempts = isDev ? DEV_RENDERER_LOAD_ATTEMPTS : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await mainWindow.loadURL(rendererUrl);
      return;
    } catch (error) {
      lastError = error;
      if (!isDev || mainWindow.isDestroyed() || attempt === attempts) break;
      const message = error instanceof Error ? error.message : String(error);
      logWarn("window", "renderer-load-retry", { attempt, attempts, reason: message });
      await wait(DEV_RENDERER_LOAD_RETRY_MS);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function buildMainWindow(
  options: { bounds?: Rectangle; maximize?: boolean; rendererUrl?: string } = {},
): Promise<BrowserWindow> {
  const mainWindow = new BrowserWindow({
    width: options.bounds?.width ?? 1440,
    height: options.bounds?.height ?? 960,
    ...(options.bounds ? { x: options.bounds.x, y: options.bounds.y } : {}),
    ...MIN_WINDOW_SIZE,
    backgroundColor: "#f6f3ee",
    title: "Nomi",
    // 40px 合一顶栏：Windows 原生窗口按钮浮在顶栏右端、macOS 红绿灯落在顶栏左端（见 mainWindowChrome.ts）。
    ...mainWindowChromeOptions(process.platform),
    icon: path.join(__dirname, "../build/icon.png"),
    webPreferences: mainWindowWebPreferences(__dirname),
    ...backgroundWindowOptions(),
  });
  installBackgroundWindowBehavior(mainWindow);
  adoptMainWindow(mainWindow); // 主窗口唯一主人（mainWindowPresence）：登记、关窗、叫回都归它
  installMainWindowInteractions(mainWindow);

  const rendererUrl = options.rendererUrl || getRendererUrl();
  // 纵深防御：setWindowOpenHandler 只拦新窗口，拦不住顶层框架自身被诱导导航
  // （window.location = 'http://evil'）。一旦发生，整个 app 会变成加载远端页面的浏览器。
  // 这里把任何「离开本地渲染入口」的顶层导航一律拦下；外链改走系统浏览器。
  installWindowNavigation(mainWindow, rendererUrl, { externalLinks: "open" });

  // 能力核 A 模式实时桥：登记当前窗口 webContents，让主进程把外部 MCP 的画布改动/付费确认
  // 转发进运行中的渲染层（所见即所得）。窗口销毁即清除，避免向死窗口发送。
  setRendererTarget(mainWindow.webContents);
  mainWindow.webContents.on("destroyed", () => {
    const main = getMainWindow();
    if (!main || main === mainWindow || main.webContents === mainWindow.webContents) setRendererTarget(null);
  });

  registerDevDiagnostics(mainWindow, rendererUrl, { isDev, userDataDir: configuredUserDataDir });
  if (isDev) {
    try {
      await mainWindow.webContents.session.clearCache();
    } catch (error) {
      logWarn("window", "dev-cache-clear-failed", undefined, error);
    }
  }
  await loadRendererWithRetry(mainWindow, rendererUrl);

  if (options.maximize) mainWindow.maximize();

  if (isDev && !isE2eModeEnabled()) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
  return mainWindow;
}
// 主窗口唯一主人：建窗、叫回、关窗决策、维护重建都在 mainWindowPresence；「有活在跑」只认 busyGate 那一份。
installMainWindowOwner({
  build: () => buildMainWindow(),
  onWindowReady: () => flushPendingProductionDeepLink(),
  isBusy: isProductionWorkBusy,
  isBackgroundLaunch,
  allowRelaunch: !isE2eModeEnabled(),
  platform: process.platform,
});

function recreateMainWindowFromSender(sender: WebContents, options: { preserveRoute: boolean; reason: string }): void {
  const oldWindow = BrowserWindow.fromWebContents(sender);
  const bounds = oldWindow && !oldWindow.isDestroyed() ? oldWindow.getBounds() : undefined;
  const maximize = oldWindow && !oldWindow.isDestroyed() ? oldWindow.isMaximized() : false;
  const rendererUrl = options.preserveRoute
    ? getRendererUrlWithRoute(oldWindow && !oldWindow.isDestroyed() ? oldWindow.webContents.getURL() : undefined)
    : getRendererUrl();
  rebuildMainWindow(oldWindow, {
    reason: options.reason,
    prepare: () => Promise.all([
      session.defaultSession.clearCache().catch(() => undefined),
      session.defaultSession.clearCodeCaches({}).catch(() => undefined),
    ]),
    build: () => buildMainWindow({ bounds, maximize, rendererUrl }),
  });
}

function registerSyncIpc<TArgs extends unknown[], TResult>(
  channel: string,
  handler: (...args: TArgs) => TResult,
): void {
  ipcMain.on(channel, (event, ...args: TArgs) => {
    const trusted = assertTrustedSync(event, assertTrustedSender);
    if (!trusted.ok) return void (event.returnValue = trusted);
    try {
      event.returnValue = { ok: true, value: handler(...args) };
    } catch (error) {
      event.returnValue = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
function registerIpc(): void {
  const selectedWorkspaceRoots = new Set<string>();
  // Static app-main Surface authority: registered before createWindow and
  // independent from the delayed/optional external capability core.
  const canvasReadExecutionRuntime = registerDesktopCanvasReadRuntime();
  desktopCanvasReadExecutionRuntime = canvasReadExecutionRuntime;
  const childWindowProject = (sender: WebContents) => issueChildWindowProject(sender, BrowserWindow.fromWebContents);
  const projectInteraction = createProjectInteractionCapture(canvasReadExecutionRuntime.surfaceCapture, childWindowProject);
  desktopLaneIpc = registerAgentLaneIpc(createDesktopLaneDependencies(
    canvasReadExecutionRuntime, residentGenerationFactory,
  ));
  desktopAcpHostIpc = registerAcpHostIpc({
    resolveDefaultCwd: (_event, projectId) => resolveAcpProjectCwd(app.getPath("userData"), projectId),
    resolveAdapterLaunch: async (found, onProgress) => {
      if (!(found.id in PINNED_ACP_ADAPTERS)) return null;
      const adapterId = found.id as AcpAdapterId;
      const installed = await ensureAdapterInstalled(PINNED_ACP_ADAPTERS[adapterId], { userDataDir: app.getPath("userData"), onProgress });
      return resolveAdapterLaunchSpec({ adapterId, entryPath: installed.entryPath, codexPath: found.path });
    },
  });
  registerI18nIpc();
  // 会话式模型接入的可信渲染层交接（凭据保存/确认/handoff 队列）。0b6441c6 移植时这两行被误删，而
  // preload 与 OnboardingWizard/IntegrationSelfCheckPanel 仍调这些通道（No handler registered）；
  // model-integration-trusted-audio.e2e 抓到后按根因恢复注册。
  registerIntegrationHandoffIpc();
  registerIntegrationSessionIpc(installIntegrationSessionRuntime());
  // 渲染层失败与崩溃的唯一日志通道（崩溃另进崩溃日志，P0-8）；注册与 sender 守卫住在 logging/rendererLog（main.ts 巨壳只减不增）。
  registerRendererLogIpc({ onMessage: ipcMain.on.bind(ipcMain), assertTrusted: assertTrustedUiSender });
  // 窗口按钮是系统原生的（titleBarOverlay / 红绿灯）；渲染层只报主题色，作用于发起请求的那个窗口。
  registerMainWindowChromeIpc();
  registerProjectsIpc({
    registerSyncIpc,
    listProjects,
    createProject,
    readProject,
    readProjectAsync,
    saveProject,
    deleteProject,
    diagnoseProject,
    recoverProject,
  });
  ipcMain.on("nomi:app:reopen-library-window", (event) => {
    if (!assertTrustedFireAndForget(event, "nomi:app:reopen-library-window", assertTrustedSender)) return;
    recreateMainWindowFromSender(event.sender, { preserveRoute: false, reason: "reopen library window" });
  });
  ipcMain.on("nomi:app:hard-reload-window", (event) => {
    if (!assertTrustedFireAndForget(event, "nomi:app:hard-reload-window", assertTrustedSender)) return;
    recreateMainWindowFromSender(event.sender, { preserveRoute: true, reason: "hard reload window" });
  });
  // 读目录的 IPC 是**纯读**：种子对账（写盘）只在启动期跑一次。挂在读上时，盘上版本比应用新就会
  // 让每次读都抛 → 设置页全空零报错（判据住 electron/catalogReadChannelsPureRead.test.ts）。
  ipcMain.handle("nomi:model-catalog:vendors:list", (event) => { assertTrustedSender(event); return listModelCatalogVendors(); }); // 目录读一律异步：sendSync 会卡住整个渲染进程
  ipcMain.handle("nomi:model-catalog:models:list", (event, params) => { assertTrustedSender(event); return listModelCatalogModels(params).map(projectRendererCatalogModel); });
  ipcMain.handle("nomi:model-catalog:mappings:list", (event, params) => { assertTrustedSender(event); return listModelCatalogMappings(params).map(projectRendererCatalogMapping); });
  ipcMain.handle("nomi:model-catalog:health", (event) => { assertTrustedSender(event); return getModelCatalogHealth(); });
  ipcMain.handle("nomi:model-catalog:snapshot", (event) => { assertTrustedSender(event); return getModelCatalogSnapshot(); });
  registerSyncIpc("nomi:model-catalog:vendor:upsert", upsertRendererCatalogVendor);
  registerSyncIpc("nomi:model-catalog:vendor:delete", deleteModelCatalogVendor);
  registerSyncIpc("nomi:model-catalog:vendor-api-key:clear", clearModelCatalogVendorApiKey);
  registerSyncIpc("nomi:model-catalog:model:upsert", upsertRendererCatalogModel);
  // 改类型是**领域操作**不是字段 upsert：改 kind 的同时要按新 kind 重建调用通道，否则只是把
  // 「类型错」换成「没有通道」（见 catalog/modelRetype.ts 文件头）。故走自己的 IPC，不复用 upsert。
  registerSyncIpc("nomi:model-catalog:model:retype", retypeModelCatalogModel);
  registerSyncIpc("nomi:model-catalog:model:delete", deleteModelCatalogModel);
  registerSyncIpc("nomi:model-catalog:models:delete", deleteModelCatalogModels);
  registerSyncIpc("nomi:model-catalog:mapping:upsert", upsertRendererCatalogMapping);
  registerSyncIpc("nomi:model-catalog:mapping:delete", deleteModelCatalogMapping);
  registerSyncIpc("nomi:model-catalog:export", exportModelCatalogPackage);
  registerSyncIpc("nomi:model-catalog:import", importRendererCatalogPackage);
  // 域 IPC 各住各的模块（给 main.ts 800 行门腾空间；新通道加到对应模块，别回填这里）。comfy 那棵树重 → 惰性 require；素材通道薄 → 顶部静态 import。
  (require("./comfyuiIpc") as typeof import("./comfyuiIpc")).registerComfyuiIpc(registerSyncIpc);
  registerAssetTransportIpc(registerSyncIpc);
  const { registerCustomCallIpc } = require("./catalog/customCallIpc") as typeof import("./catalog/customCallIpc");
  registerCustomCallIpc(registerSyncIpc);
  // 系统通知（notificationIpc.ts）：静态 import，该文件只依赖 electron 本身，载入零成本，不吃 no-require-imports 配额。
  registerNotificationIpc();
  // Skill / Playbook 域在自己的 IPC 模块；ZIP import 异步流式解析，不能阻塞 renderer。
  registerSkillIpc(registerSyncIpc);

  ipcMain.handle("nomi:model-catalog:docs:fetch", async (event, payload) => {
    assertTrustedSender(event);
    const { fetchModelCatalogDocs } = await import("./catalog/catalogCommit");
    return fetchModelCatalogDocs(payload);
  });
  // 即梦会员（dreamina CLI）：设备码登录/账户检测/安装（异步，spawn 本地 CLI）。
  ipcMain.handle("nomi:dreamina:status", async (event) => {
    assertTrustedSender(event);
    const { dreaminaStatus } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaStatus();
  });
  ipcMain.handle("nomi:dreamina:login-start", async (event) => {
    assertTrustedSender(event);
    const { dreaminaLoginStart } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaLoginStart();
  });
  ipcMain.handle("nomi:dreamina:login-poll", async (event, deviceCode: unknown) => {
    assertTrustedSender(event);
    const { dreaminaLoginPoll } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaLoginPoll(String(deviceCode || ""));
  });
  ipcMain.handle("nomi:dreamina:logout", async (event) => {
    assertTrustedSender(event);
    const { dreaminaLogout } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaLogout();
  });
  ipcMain.handle("nomi:dreamina:install", async (event) => {
    assertTrustedSender(event);
    const { dreaminaInstall } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaInstall();
  });
  ipcMain.handle("nomi:workspace:select-folder", async (event) => {
    assertTrustedSender(event);
    const selection = await selectWorkspaceFolder({ showOpenDialog: (options) => dialog.showOpenDialog(options) });
    if (!selection.canceled) selectedWorkspaceRoots.add(selection.rootPath);
    return selection;
  });
  ipcMain.handle("nomi:workspace:open-folder", (event, payload) => {
    assertTrustedSender(event);
    return openWorkspaceFolder(payload, {
      createProject: createProjectAsync,
      selectedRootPaths: selectedWorkspaceRoots,
      confirmInitialize: async (rootPath) => {
        const result = await dialog.showMessageBox({
          type: "question",
          buttons: [desktopT("common.cancel"), desktopT("common.initialize")],
          defaultId: 1,
          cancelId: 0,
          message: desktopT("workspace.initializeTitle"),
          detail: desktopT("workspace.initializeDetail", { path: rootPath }),
        });
        return result.response === 1;
      },
    });
  });
  ipcMain.handle("nomi:workspace:list-files", async (event, payload) => {
    assertTrustedSender(event);
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const project = (await readProjectAsync(projectId)) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? project.lastKnownRootPath : "";
    if (!rootPath) throw new Error("Project folder is unavailable");
    return listWorkspaceFiles({
      rootPath,
      maxFiles:
        typeof (payload as { limit?: unknown } | null)?.limit === "number"
          ? (payload as { limit: number }).limit
          : undefined,
    });
  });
  ipcMain.handle("nomi:workspace:reveal-file", async (event, payload) => {
    assertTrustedSender(event);
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    const relativePath = String((payload as { relativePath?: unknown } | null)?.relativePath || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const project = (await readProjectAsync(projectId)) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
    if (!rootPath) throw new Error("Project folder is unavailable");
    const absolutePath = resolveWorkspaceFilePath(rootPath, relativePath);
    shell.showItemInFolder(absolutePath);
    return { ok: true };
  });
  registerWorkspaceFileDeleteIpc({ readProject: readProjectAsync, childWindowProject });
  registerWorkspaceSyncIpc({ readProject: readProjectAsync });
  ipcMain.handle("nomi:workspace:reveal-project-folder", async (event, payload) => {
    assertTrustedSender(event);
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const project = (await readProjectAsync(projectId)) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
    if (!rootPath) throw new Error("Project folder is unavailable");
    void shell.openPath(rootPath);
    return { ok: true };
  });
  ipcMain.handle("nomi:model-catalog:mapping:test", async (event, id, payload) => {
    assertTrustedSender(event);
    const { testModelCatalogMapping } = await import("./catalog/catalogCommit");
    return testModelCatalogMapping(id, payload);
  });
  ipcMain.handle("nomi:assets:list", async (event, payload) => {
    assertTrustedUiSender(event); // UI 面：素材盒界面长在浮层窗里，理由见 ipcSenderGuard#assertTrustedUiSender
    const { listProjectAssets } = await loadRuntimeModule();
    return listProjectAssets(payload);
  });
  registerAssetsIpc(projectInteraction);
  registerSettingsIpc();
  registerVideoIpc(projectInteraction);
  registerScreenshotIpc();
  registerTikhubConnectorIpc();
  registerDirectorMobileIpc();
  registerExportJobIpc({
    getActiveProjectSelection: () => canvasReadSurfaceRuntime.getCommittedProjectSelection(),
    subscribeCommittedProject: canvasReadSurfaceRuntime.subscribeCommittedProject,
  });
  registerTaskIpcHandlers(loadRuntimeModule, loadCapabilityCoreModule);
  // 「接入 AI 编程助手」卡：读接入状态/配置片段 + 一键写入/撤销 ~/.claude.json 的 mcpServers.nomi。
  registerSyncIpc("nomi:capability:mcp-info", () => readMcpInfo(capabilityPortCache));
  registerSyncIpc("nomi:capability:mcp-install", installMcp);
  registerSyncIpc("nomi:capability:mcp-uninstall", uninstallMcp);
  registerCustomMcpProfileIpc();
  // 实连验证（异步：真起一次配置里那条命令握手）。「配置里有这行字」≠「还连得上」，见 mcpVerify 头注释。
  ipcMain.handle("nomi:capability:mcp-verify", (event, client: unknown) => (assertTrustedSender(event), verifyMcp(typeof client === "string" ? client : undefined)));
  registerTextStreamIpc();
  registerEventsIpc();
  registerPromptLibraryIpc();
  registerBrowserPromptExtractionIpc(loadRuntimeModule);
  registerProxyIpc();
  registerBrowserViewIpc(getRendererUrl);
  registerOnboardingIpc();
  (require("./localRuntime/localTextEndpointHandlers") as typeof import("./localRuntime/localTextEndpointHandlers")).registerLocalTextEndpointIpc();
  registerProviderAdapterIpc();
  registerExistingConnectionIpc();
  registerProductionRunIpc();
  registerProductionActionIpc({
    getActiveProjectId: () => canvasReadSurfaceRuntime.getCommittedProjectSelection()?.projectId ?? "",
    loadCore: loadCapabilityCoreModule,
  });
  registerUpdaterIpc();
  startAutoUpdateCheck();
  setEventLogSecretsProvider(catalogSecretsProvider);
}
const SKIP_CROSS_ORIGIN_ISOLATION = isE2eModeEnabled();
const SKIP_CROSS_ORIGIN_ISOLATION_FOR_WINDOWS_FRAMELESS = process.platform === "win32";

if (hasSingleInstanceLock)
  app
    .whenReady()
    .then(async () => {
      installCatalogBroadcaster();
      setDesktopLocale(app.getLocale());
      ensureArtifactPreviewSecret();
      watchMcpProfiles();
      registerNomiProtocolClient(app);
      registerLocalProtocol();
      installSessionPermissionPolicy(session.defaultSession, "default");
      installContentSecurityPolicy(session.defaultSession, {
        isDev,
        lowMemoryMode,
        skipCrossOriginIsolation: SKIP_CROSS_ORIGIN_ISOLATION,
        skipCrossOriginIsolationForWindowsFrameless: SKIP_CROSS_ORIGIN_ISOLATION_FOR_WINDOWS_FRAMELESS,
        disableCrossOriginIsolation: process.env.NOMI_DISABLE_CROSS_ORIGIN_ISOLATION === "1",
      });
      // appFetch waits for proxy configuration before sending early requests.
      void applyProxyAtBoot()
        .then(() => import("./vendor/vendorBaseFallbackBoot"))
        .then((m) => m.configureVendorBaseFallbackAtBoot())
        .catch((error) => logError("main", "network-boot-failed", error));
      // Preview/RC 首次启动从稳定版拷一份配置过来（共用 userData 不行，理由在该模块头注释）。
      // 必须排在种子对账与任何一次配置读之前：它判断的正是「自己这份是不是全新的」。
      seedFromStableInstallAtBoot();      // 写入内置模型种子（Seedance 等主流模型档案）；幂等、存在即跳过，不覆盖用户已有记录。
      // sync 且渲染层一进库就读 catalog → 须在 createWindow 前完成。
      try {
        ensureBuiltinModelSeeds();
      } catch (error) {
        logError("catalog", "builtin-model-seeds-failed", error);
      }
      registerIpc(); void import('./telemetry/telemetryLifecycle').then(({ recordAppStarted }) => recordAppStarted());
      await openMainWindow();
      installBackgroundLifecycle({ hasInFlightWork: isProductionWorkBusy, quit: () => app.quit() });
      // 外部 capability RPC 不是首窗依赖，且它一旦 listen 就可能收到会解析凭据的 models/generation 请求。
      // 必须在窗口完成后才暴露；失败显式消化，不能反向拖垮已经可用的首窗。低内存模式仍默认跳过。
      if (!capabilityCoreDisabled) {
        void startDesktopCapabilityCore().catch((error) => {
          logError("capability", "start-failed", error);
        });
      }
      flushPendingProductionDeepLink();
      setTimeout(
        () => {
          // 存量中转模型升级会在真实探测前按需解密凭据；首窗完成后再让出一个后台时段调度，
          // 避免 OS Keychain 阻塞初始窗口或调试握手。动态导入/维护失败均显式消化，不反向拖垮首窗。
          void import("./catalog/relayNativeWireUpgrade")
            .then((m) => m.scheduleRelayNativeWireUpgrade())
            .catch(() => logWarn("catalog", "post-window-maintenance-unavailable"));
          // 全局截图热键：默认关，只有用户在设置里开过才会真注册（见 screenshot/screenshotHotkey.ts）。
          void import("./screenshot/screenshotHotkey")
            .then(({ applyScreenshotHotkey }) => applyScreenshotHotkey())
            .catch((error) => logError("screenshot", "hotkey-boot-failed", error));
        },
        lowMemoryMode ? 15000 : 3000,
      );
      registerQuitDrain("workspace-persistence", drainWorkspacePersistenceWrites, { required: true, timeoutMs: 2_500 });
      registerQuitDrain("workspace-persistence-critical", drainWorkspacePersistenceWrites, { required: true, critical: true, timeoutMs: 400 });
      registerQuitDrain("catalog-reconciliation", startCatalogReconciliation(), { required: false, timeoutMs: 100 });
      app.on("activate", () => revealMainWindow("activate")); // 点 Dock / Finder 再打开：藏着、最小化、没有窗口都叫回
    })
    .catch((error) => {
      logError("main", "start-failed", error);
      app.quit();
    });
if (!isUnexpectedHelperMain) {
  app.on("window-all-closed", () => {
    if (mainWindowPhase() === "creating") return; // 维护重建：旧窗刚销毁、新窗还在建
    if (process.platform !== "darwin") app.quit();
  });
  // 退出唯一 owner：导出 abort → 结束渲染子进程（否则变孤儿）；Agent lane 关闭时落盘会话。
  installMainQuitOwner(app, {
    disposeBackgroundLifecycle,
    stopDesktopCapabilityCore,
    disposeDesktopLaneIpc: () => Promise.all([
      desktopLaneIpc?.dispose() ?? Promise.resolve(),
      desktopAcpHostIpc?.dispose() ?? Promise.resolve(),
    ]).then(() => undefined),
    abortAllActiveExports: () => (require("./export/exportJobs") as typeof import("./export/exportJobs")).abortAllActiveExports(),
    systemSession: { platform: process.platform, powerMonitor: () => powerMonitor }, // Windows 关机/注销不发 will-quit
  });
}
