import { shouldProbeSystemLocaleInE2e } from "./shared/productionRunE2eFixtureGate";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import { createCanvasReadSurfacePreloadBridge } from './surfacePortPreloadBridge';
import type { ProductionDeepLinkTarget } from "./shared/contracts/deepLink";
import { getSetChannels, invokeSync } from "./preload/ipcCall";
// 四族桥面各自成模块（R9：preload.ts 是组装层，桥面本身不占它的额度）。形状逐字节不变。
import { creationBridge } from "./preload/creationBridge";
import { mediaBridge } from "./preload/mediaBridge";
import { modelOnboardingBridge } from "./preload/modelOnboardingBridge";
import { runtimeBridge } from "./preload/runtimeBridge";
import type { ProjectRenameNotice, ProjectSaveCommand } from "./shared/contracts/projectSave";
import type { ProjectDeleteIntent } from "./shared/projectDeleteIntent";
import type { UserPromptRestoreSnapshot } from "./shared/contracts/promptLibrary";

let queuedProductionDeepLink: ProductionDeepLinkTarget | null = null;
const productionDeepLinkListeners = new Set<(payload: ProductionDeepLinkTarget) => void>();
ipcRenderer.on("nomi:production-deep-link", (_event, payload: ProductionDeepLinkTarget) => {
  queuedProductionDeepLink = payload;
  for (const listener of productionDeepLinkListeners) listener(payload);
  if (productionDeepLinkListeners.size > 0) queuedProductionDeepLink = null;
});

contextBridge.exposeInMainWorld("nomiDesktop", {
  platform: process.platform,
  i18n: {
    setLocale: (locale: "zh-CN" | "en") => ipcRenderer.send("nomi:i18n:set-locale", locale),
    // 首启探测系统语言用；拿不到就返回 ""（渲染层据此回落默认语言，绝不抛断首帧）。
    // 测试铁律：E2E/走查默认关探测（否则跟随 CI 机器系统语言 → 全批中文选择器测试崩），
    // 回落默认中文；仅「首启语言探测」专项走查显式 NOMI_TEST_SYSTEM_LOCALE=1 才真探测。
    getSystemLocale: (): string => {
      if (!shouldProbeSystemLocaleInE2e()) return "";
      try {
        return invokeSync<string>("nomi:i18n:get-system-locale");
      } catch {
        return "";
      }
    },
  },
  // 窗口：按钮是系统原生的（Windows titleBarOverlay / macOS 红绿灯）；渲染层只报主题色、接关窗确认。
  window: {
    setTitleBarOverlay: (colors: { color: string; symbolColor: string }) => ipcRenderer.invoke("nomi:window:set-titlebar-overlay", colors),
    confirmClose: (requestId: string) =>
      ipcRenderer.send("nomi:window:close-response", { requestId, confirmed: true }),
    cancelClose: (requestId: string) =>
      ipcRenderer.send("nomi:window:close-response", { requestId, confirmed: false }),
    onCloseRequest: (cb: (payload: { requestId: string; confirmed: boolean }) => void) => {
      const listener = (_: unknown, payload: { requestId: string; confirmed: boolean }) => {
        ipcRenderer.send("nomi:window:close-response", { requestId: payload.requestId, ack: true });
        cb(payload);
      };
      ipcRenderer.on("nomi:window:close-request", listener);
      return () => ipcRenderer.removeListener("nomi:window:close-request", listener);
    },
    // 关机 / 注销：主进程请渲染层静默存一次项目，存完回执（回执就是 ok，抛错回 ok:false）。
    onProjectFlushRequest: (cb: () => Promise<void>) => {
      const listener = async (_: unknown, payload: { requestId: string }) => {
        let ok = true;
        try { await cb(); } catch { ok = false; }
        ipcRenderer.send("nomi:project:shutdown-flush-response", { requestId: payload.requestId, ok });
      };
      ipcRenderer.on("nomi:project:shutdown-flush-request", listener);
      return () => ipcRenderer.removeListener("nomi:project:shutdown-flush-request", listener);
    },
    onZoomShortcut: (cb: (direction: -1 | 1) => void) => {
      const listener = (_: unknown, direction: -1 | 1) => cb(direction);
      ipcRenderer.on("nomi:window:zoom-shortcut", listener);
      return () => ipcRenderer.removeListener("nomi:window:zoom-shortcut", listener);
    },
  },
  // 打不开之后换方式打开的那一次：项目库顶上那一条读它（事实在主进程 `telemetry/sessionExit`）。
  startupRescue: {
    get: (): Promise<{ offerLogs: boolean } | null> => ipcRenderer.invoke("nomi:startup-rescue:get"),
    dismiss: () => ipcRenderer.invoke("nomi:startup-rescue:dismiss"),
    logsAsked: () => ipcRenderer.invoke("nomi:startup-rescue:logs-asked"),
    reopenNormally: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("nomi:startup-rescue:reopen-normally"),
  },
  // 渲染层 → 主进程日志的唯一通道。渲染层只经 src/desktop/rendererLog.ts 调它；形状校验、脱敏、限流在主进程。
  log: {
    report: (entry: unknown) => ipcRenderer.send("nomi:log:renderer", entry),
  },
  // 卡顿时间线：渲染层把 ≥200ms 的长帧和当前场景单向报给主进程（只写本机，不进遥测）。
  diagnostics: {
    reportStall: (report: unknown) => ipcRenderer.send("nomi:diagnostics:stall-report", report),
  },
  app: {
    hardReloadWindow: () => ipcRenderer.send("nomi:app:hard-reload-window"),
    isNetworkOnline: (): Promise<boolean> => ipcRenderer.invoke("nomi:app:is-online"),
    onSystemResume: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on("nomi:app:system-resume", listener);
      return () => ipcRenderer.removeListener("nomi:app:system-resume", listener);
    },
    onProductionDeepLink: (cb: (payload: ProductionDeepLinkTarget) => void) => {
      productionDeepLinkListeners.add(cb);
      if (queuedProductionDeepLink) {
        const pending = queuedProductionDeepLink;
        queueMicrotask(() => cb(pending));
        queuedProductionDeepLink = null;
      }
      return () => productionDeepLinkListeners.delete(cb);
    },
  },
  settings: {
    projectLocation: {
      get: () => ipcRenderer.invoke("nomi:settings:project-location-get"),
      check: () => ipcRenderer.invoke("nomi:settings:project-location-check"),
      pick: () => ipcRenderer.invoke("nomi:settings:project-location-pick"),
      reset: () => ipcRenderer.invoke("nomi:settings:project-location-reset"),
      reveal: () => ipcRenderer.invoke("nomi:settings:project-location-reveal"),
    },
    automationPolicy: getSetChannels("nomi:settings:automation-policy-get", "nomi:settings:automation-policy-set"),
    assetRelay: getSetChannels("nomi:settings:asset-relay-get", "nomi:settings:asset-relay-set"),
    systemPrompts: getSetChannels("nomi:settings:system-prompts-get", "nomi:settings:system-prompts-set"),
    generationModelDefaults: getSetChannels("nomi:settings:generation-model-defaults-get", "nomi:settings:generation-model-defaults-set"),
    attentionSound: {
      get: () => ipcRenderer.invoke("nomi:settings:attention-sound-get"),
      set: (value: unknown) => ipcRenderer.invoke("nomi:settings:attention-sound-set", value),
      pick: () => ipcRenderer.invoke("nomi:settings:attention-sound-pick"),
      reset: () => ipcRenderer.invoke("nomi:settings:attention-sound-reset"),
      preview: () => ipcRenderer.invoke("nomi:settings:attention-sound-preview"),
      stop: () => ipcRenderer.invoke("nomi:settings:attention-sound-stop"),
    },
    vendorPreference: getSetChannels("nomi:settings:vendor-preference-get", "nomi:settings:vendor-preference-set"),
    modelBoxPreference: getSetChannels("nomi:settings:model-box-preference-get", "nomi:settings:model-box-preference-set"),
    canvasMenuPreference: getSetChannels("nomi:settings:canvas-menu-preference-get", "nomi:settings:canvas-menu-preference-set"),
    telemetry: {
      get: () => ipcRenderer.invoke("nomi:settings:telemetry-get"),
      set: (payload: unknown) => ipcRenderer.invoke("nomi:settings:telemetry-set", payload),
      migrate: (legacy: import("./shared/contracts/telemetry").LegacyTelemetryConsent) => ipcRenderer.invoke("nomi:settings:telemetry-migrate", legacy),
      markDisclosed: () => ipcRenderer.invoke("nomi:settings:telemetry-disclosed"),
      summary: () => ipcRenderer.invoke("nomi:settings:telemetry-summary"),
      deleteAll: () => ipcRenderer.invoke("nomi:settings:telemetry-delete"),
      onChanged: (cb: (view: unknown) => void) => {
        const listener = (_event: unknown, payload: unknown) => cb(payload);
        ipcRenderer.on("nomi:settings:telemetry-changed", listener);
        return () => ipcRenderer.removeListener("nomi:settings:telemetry-changed", listener);
      },
    },
    diagnostics: {
      exportBundle: () => ipcRenderer.invoke("nomi:diagnostics:export"),
      openTraceDirectory: (laneName?: string) => ipcRenderer.invoke("nomi:diagnostics:open-agent-trace", laneName),
    },
  },
  telemetry: {
    track: (payload: unknown) => ipcRenderer.invoke("nomi:telemetry:track", payload),
  },
  feedback: {
    preview: (payload: unknown) => ipcRenderer.invoke("nomi:feedback:preview", payload),
    send: (payload: unknown) => ipcRenderer.invoke("nomi:feedback:send", payload),
  },
  browserChromeMenu: {
    select: (id: unknown) => ipcRenderer.send("browser:chrome-menu:select", id),
    cancel: () => ipcRenderer.send("browser:chrome-menu:cancel"),
  },
  proxy: {
    get: () => ipcRenderer.invoke("nomi:proxy:get"),
    set: (payload: unknown) => ipcRenderer.invoke("nomi:proxy:set", payload),
    test: () => ipcRenderer.invoke("nomi:proxy:test"),
  },
  workspace: {
    selectFolder: () => ipcRenderer.invoke("nomi:workspace:select-folder"),
    openFolder: (payload: unknown) => ipcRenderer.invoke("nomi:workspace:open-folder", payload),
    listFiles: (payload: unknown) => ipcRenderer.invoke("nomi:workspace:list-files", payload),
    revealFile: (payload: unknown) => ipcRenderer.invoke("nomi:workspace:reveal-file", payload),
    deleteAssets: (payload: unknown) => ipcRenderer.invoke("nomi:workspace:delete-assets", payload),
    deleteFiles: (payload: unknown) => ipcRenderer.invoke("nomi:workspace:delete-files", payload),
    revealProjectFolder: (payload: unknown) => ipcRenderer.invoke("nomi:workspace:reveal-project-folder", payload),
    syncInspect: (payload: string | { projectId: string; adopt?: boolean }) => ipcRenderer.invoke("nomi:workspace:sync-inspect", payload),
    syncInspectMany: (projectIds: string[]) => ipcRenderer.invoke("nomi:workspace:sync-inspect-many", projectIds),
    syncOpenConflict: (payload: { projectId: string; conflictId: string }) => ipcRenderer.invoke("nomi:workspace:sync-open-conflict", payload),
  },
  // 系统通知：任务跑完且窗口失焦时才发（判失焦在渲染层，主进程只负责发+点击拉回窗口）。
  notifications: {
    show: (payload: unknown) => ipcRenderer.invoke("nomi:notifications:show", payload),
  },
  projects: {
    onChanged: (callback: (change?: ProjectRenameNotice) => void) => {
      const notify = (_event: Electron.IpcRendererEvent, change?: ProjectRenameNotice) =>
        change ? callback({ id: change.id, revision: change.revision }) : callback();
      ipcRenderer.on("nomi:projects:changed", notify);
      return () => { ipcRenderer.removeListener("nomi:projects:changed", notify); };
    },
    listAsync: () => ipcRenderer.invoke("nomi:projects:list-async"),
    create: (record: unknown) => ipcRenderer.invoke("nomi:projects:create", record),
    read: (projectId: string) => invokeSync("nomi:projects:read", projectId),
    readAsync: (projectId: string) => ipcRenderer.invoke("nomi:projects:read-async", projectId),
    quarantineWrite: (projectId: string, items: unknown) => ipcRenderer.invoke("nomi:projects:quarantine-write", projectId, items),
    timelineVersions: {
      keep: (projectId: string, version: unknown) => ipcRenderer.invoke("nomi:projects:timeline-version-keep", projectId, version),
      list: (projectId: string) => ipcRenderer.invoke("nomi:projects:timeline-version-list", projectId),
      read: (projectId: string, id: string) => ipcRenderer.invoke("nomi:projects:timeline-version-read", projectId, id),
    },
    diagnose: (projectId: string) => ipcRenderer.invoke("nomi:projects:diagnose", projectId),
    recover: (projectId: string) => ipcRenderer.invoke("nomi:projects:recover", projectId),
    // Keep the envelope as ordinary data across contextBridge; renderer unwraps it once.
    save: (...args: [projectId: string, command: ProjectSaveCommand]) =>
      ipcRenderer.invoke("nomi:projects:save-async", ...args),
    saveCopy: (projectId: string, name: string, payload: unknown) => ipcRenderer.invoke("nomi:projects:save-copy", projectId, name, payload),
    applyCanvasNodePatch: (input: { projectId: string; nodeId: string; patch: Record<string, unknown>; expectedBinding?: unknown }) =>
      ipcRenderer.invoke("nomi:projects:apply-canvas-node-patch", input),
    delete: (projectId: string, intent: ProjectDeleteIntent) => ipcRenderer.invoke("nomi:projects:delete", projectId, intent),
  },
  clipboard: {
    paste: () => ipcRenderer.invoke("nomi:clipboard:paste") as Promise<void>,
    readFilePaths: () => ipcRenderer.invoke("nomi:clipboard:read-file-paths") as Promise<string[]>,
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
  },
  // `promptLibrary` 这一支**故意**留在组装层，不随各族桥面搬家：它里面的 `textBrain.status`
  // 字面量联合是 check:vocabularies 在册的 debt site，而 debt 的身份含文件路径——搬一次家就被读成
  // 「新开一处 debt」，而真正的收敛（中立合同）是另一件事。
  onboarding: {
    integrationHandoffList: () => ipcRenderer.invoke("nomi:integration-handoff:list"),
    integrationHandoffAck: (requestId: string) => ipcRenderer.invoke("nomi:integration-handoff:ack", requestId),
    integrationHandoffSubscribe: (callback: (entry: unknown) => void) => {
      const listener = (_event: unknown, entry: unknown) => callback(entry)
      ipcRenderer.on("nomi:integration-handoff:changed", listener as never)
      ipcRenderer.send("nomi:integration-handoff:subscribe")
      return () => ipcRenderer.removeListener("nomi:integration-handoff:changed", listener as never)
    },
    integrationSessionSaveCredential: (payload: { sessionId: string; expectedRevision: number; apiKey: string }) =>
      ipcRenderer.invoke("nomi:integration-session:credential", payload),
    integrationSessionPrepareComfy: (payload: {
      vendorKey: string; name: string; workflow: string; binding: unknown; modelKey?: string;
      enumOptions?: unknown; uiWorkflow?: string;
    }) => ipcRenderer.invoke("nomi:integration-session:comfyui:prepare", payload),
    integrationSessionStartSelfCheck: (payload: { sessionId: string; expectedRevision: number }) =>
      ipcRenderer.invoke("nomi:integration-session:start-self-check", payload),
    integrationSessionGet: (sessionId: string) => ipcRenderer.invoke("nomi:integration-session:get", { sessionId }),
    antigravityStatus: () => ipcRenderer.invoke("nomi:antigravity:status"),
    antigravityTest: (payload?: unknown) => ipcRenderer.invoke("nomi:antigravity:test", payload),
    antigravityCancel: () => ipcRenderer.invoke("nomi:antigravity:cancel"),
    httpConnectionConfigure: (payload: unknown) =>
      ipcRenderer.invoke("nomi:integration-certification:http:configure", payload),
    certificationCancel: (payload: unknown) =>
      ipcRenderer.invoke("nomi:integration-certification:cancel", payload),
    certificationList: (payload: unknown) =>
      ipcRenderer.invoke("nomi:integration-certification:list", payload),
    httpConnectionListModels: (payload: unknown) =>
      ipcRenderer.invoke("nomi:integration-certification:http:existing:list-models", payload),
    httpCertificationStartExisting: (payload: unknown) =>
      ipcRenderer.invoke("nomi:integration-certification:http:existing:start", payload),
    httpCertificationRetry: (payload: unknown) =>
      ipcRenderer.invoke("nomi:integration-certification:http:retry", payload),
    guessKinds: (payload: unknown) =>
      ipcRenderer.invoke("nomi:onboarding:guess-kinds", payload) as Promise<{
        kinds: Record<string, "text" | "image" | "video" | "audio">;
      }>,
    listModels: (payload: unknown) =>
      ipcRenderer.invoke("nomi:onboarding:list-models", payload) as Promise<{
        ok: boolean;
        models?: string[];
        status?: number;
        error?: string;
      }>,
    modelAccount: (vendorKey: string, refresh?: boolean) => ipcRenderer.invoke("nomi:onboarding:model-account", vendorKey, refresh) as Promise<import("./shared/contracts/modelSettingsAccount").ModelAccountBalance | null>,
    modelUsage: (vendorKey: string) => ipcRenderer.invoke("nomi:onboarding:model-usage", vendorKey) as Promise<import("./shared/contracts/modelSettingsAccount").ModelUsagePeriods | null>,
    modelChatUsage: (vendorKey: string) => ipcRenderer.invoke("nomi:onboarding:model-chat-usage", vendorKey) as Promise<import("./shared/contracts/modelSettingsAccount").ModelChatUsagePeriods | null>,
    modelUnitPrices: (vendorKey: string) => ipcRenderer.invoke("nomi:onboarding:model-unit-prices", vendorKey) as Promise<import("./shared/contracts/modelSettingsAccount").ModelUnitPrice[]>,
    vendorPricePreview: (payload: import("./shared/contracts/vendorPricePreview").VendorPriceRequest) =>
      ipcRenderer.invoke("nomi:onboarding:vendor-price-preview", payload) as Promise<import("./shared/contracts/vendorPricePreview").VendorPricePreview | null>,
    vendorAccountBalance: (payload: import("./shared/contracts/vendorAccountBalance").VendorAccountBalanceRequest) =>
      ipcRenderer.invoke("nomi:onboarding:vendor-account-balance", payload) as Promise<import("./shared/contracts/vendorAccountBalance").VendorAccountBalance | null>,
  },
  promptLibrary: {
    list: () =>
      ipcRenderer.invoke("nomi:prompt-library:list") as Promise<{ ok: boolean; prompts: unknown[]; error?: string }>,
    textBrain: (preference?: { vendorKey: string; modelKey: string; strict?: boolean }) =>
      ipcRenderer.invoke("nomi:prompt-library:text-brain", preference) as Promise<{
        ok: boolean;
        brain: { vendor: string; modelKey: string } | null;
        status: "ok" | "locked" | "missing";
        preferredUnavailable?: boolean;
      }>,
    userList: () =>
      ipcRenderer.invoke("nomi:prompt-library:user-list") as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
    userAdd: (input: { title?: string; prompt: string; promptType: "image" | "video"; tags?: string[]; referenceImages?: { url: string; title?: string; sourceUrl?: string }[] }) =>
      ipcRenderer.invoke("nomi:prompt-library:user-add", input) as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
    userUpdate: (id: string, patch: { title?: string; prompt?: string; promptType?: "image" | "video" }) =>
      ipcRenderer.invoke("nomi:prompt-library:user-update", { id, patch }) as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
    userDelete: (id: string) =>
      ipcRenderer.invoke("nomi:prompt-library:user-delete", { id }) as Promise<{
        ok: boolean;
        prompts: unknown[];
        deleted?: unknown;
        error?: string;
      }>,
    userRestore: (snapshot: UserPromptRestoreSnapshot) =>
      ipcRenderer.invoke("nomi:prompt-library:user-restore", snapshot) as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
  },
  ...runtimeBridge,
  ...mediaBridge,
  ...creationBridge,
  ...modelOnboardingBridge,
  surface: createCanvasReadSurfacePreloadBridge(
    (channel, payload) => ipcRenderer.invoke(channel, payload),
    {
      subscribe: (channel, listener) => {
        const wrapped = (_event: unknown, payload: unknown) => listener(payload);
        ipcRenderer.on(channel, wrapped);
        return () => ipcRenderer.removeListener(channel, wrapped);
      },
      send: (channel, payload) => ipcRenderer.send(channel, payload),
    },
  ),
});
