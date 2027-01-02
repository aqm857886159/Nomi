import type { ProductionDeepLinkTarget } from '../../electron/shared/contracts/deepLink'
import type { JianyingSendRequest, JianyingSendResult } from '../../electron/shared/contracts/jianyingTypes'
import type { ExportJobEvent, ExportJobSnapshot, ExportJobVerification } from '../../electron/export/exportJobManager'
import type { FilmSheetReply, FilmSheetRequest } from '../../electron/shared/agentCapabilities/filmSheet'
import type { DesktopMp4ExportResult } from '../../electron/shared/contracts/exportTypes'
import type { PausableFeature } from '../../electron/shared/contracts/pausedFeatures'
import type { UpdateEvent, UpdateReminderMemory, UpdateSnapshot } from '../../electron/shared/updateReminder'
import type { WorkspaceFileListResult } from '../../electron/workspace/workspaceFileIndex'
import type { WorkspaceOpenInspection, WorkspaceSyncInspection } from '../../electron/shared/workspaceSyncContracts'
import type { ProjectRenameNotice, ProjectSaveBridge } from '../../electron/shared/contracts/projectSave'
import type { ProjectDeleteIntent } from '../../electron/shared/projectDeleteIntent'
import type { WorkspaceProjectDiagnostic } from '../../electron/shared/contracts/projectDiagnostic'
import type { DesktopMediaBridge, DesktopVideoDepthBridge } from './bridgeMedia'
import type { DeleteAssetResultOutcome } from '../workbench/assets/deleteAssetResult'
import type { ExportableManifest } from '../workbench/export/exportTypes'
import type { DesktopConnectorBridge } from './bridgeConnector'
import type { McpInstallRequest, McpRevokeRequest, McpTarget } from '../../electron/shared/mcpConnectionContract'
import type { McpClientProfile, McpClientUsage, McpInfo, McpInstallResult, McpMigrationResult, McpMigrationState, McpUninstallResult, McpVerifyResult } from './mcpBridgeTypes'
import type { DesktopSettingsBridge } from './settingsBridge'
import type { DesktopOnboardingBridge } from './onboardingBridgeTypes'
import type { DesktopProductionRunBridge } from './productionRunBridgeTypes'
import type { CanvasReadSurfaceBridge } from '../../electron/shared/surfacePortBinding'
import type { CapabilityApplyOutcome } from '../../electron/shared/capabilityApplyReply'
import type { CanvasAdmission } from '../../electron/shared/canvas/canvasResendDecide'
import type { LegacyUploadReceipt } from '../../electron/shared/canvas/canvasLegacyUpload'
import type { CanvasRecoveryEvent } from '../../electron/shared/canvas/canvasRecoveryEvent'
import type { CanvasScopeStamp } from '../../electron/shared/canvas/canvasNodeScopeSnapshot'
import type { ApprovedRequest, ApprovedRequestFill } from '../../electron/shared/canvas/approvedRequest'
import type { LaneBridge } from '../workbench/ai/lane/laneClient'
import type { GenerationResolvePlanEnvelope, GenerationResolvePlanRequest } from '../../electron/shared/videoCapabilities/planResolutionContracts'
import type { UserPromptRestoreSnapshot } from '../../electron/shared/contracts/promptLibrary'
import type { ComfyuiCancelResult } from '../../electron/shared/contracts/comfyuiCancelResult'
import type { CanvasReleasePayload, CanvasResendDecidePayload, CanvasResendDecision } from '../../electron/shared/canvas/canvasResendDecide'
export type { AssetLocalizationEvent } from '../../electron/shared/assets/assetLocalizationEvent'
export type { DesktopAdapterModeResult, DesktopProviderAdapterRun } from './onboardingBridgeTypes'
export type { ScreenshotHotkeyStatus, DesktopAssetDto, DesktopAssetFoldersState } from './bridgeMedia'
export type { DesktopDirectorBridge, DesktopDirectorMobileEvent, DesktopDirectorMobileStatus } from './directorBridgeTypes'
import type { DesktopDirectorBridge } from './directorBridgeTypes'
import type { TimelineVersionsBridge } from '../../electron/shared/contracts/timelineVersions'

/** 代理三态：跟随系统探测 / 只对 Nomi 生效的自定义地址 / 强制直连。 */

export type DesktopProxyMode = 'system' | 'custom' | 'off'

/** 一种媒体类型现在实际走的上传通道（main 侧 describeAssetTransportChannels 的产物）。 */
export type AssetTransportChannelView = {
  kind: 'image' | 'video' | 'audio'
  /** 走哪家；匿名公共托管为 null。 */
  vendorKey: string | null
  /** 真正收文件的主机名；无端点策略为 null。 */
  host: string | null
  visibility: 'provider-private' | 'public-provider' | 'public-anonymous'
  ttlSeconds: number | null
}

/** 用户选了什么 × 实际生效什么。两者不一致时正是用户最需要看见的（如探到 SOCKS 但用不了）。 */
export type DesktopProxyStatus = {
  mode: DesktopProxyMode
  customUrl: string
  /** 实际生效的代理地址；直连时空串。 */
  activeUrl: string
  /** 探到但本版用不了（SOCKS 等）的人话详情；否则空串。 */
  unsupported: string
  source: 'env' | 'system' | 'custom' | ''
  /** 检测到本机跑着 fake-ip 本地代理（TUN 模式下 mode/activeUrl 会显示「直连」，但流量其实走代理）。 */
  localProxyDetected?: boolean
  /** 检测到的合成地址样本（如 `198.18.x.x`）；空串 = 未检测到。 */
  localProxySample?: string
}

export type DesktopProxyProbeAttempt = { target: string; ok: boolean; ms: number; error: string }
/** ok = 上传链里**任一** host 可达（那就送得出图）；tried 逐项留痕，用来看「是不是已经断了一半」。 */
export type DesktopProxyProbe = {
  ok: boolean
  ms: number
  target: string
  error: string
  tried: DesktopProxyProbeAttempt[]
}

export type { DesktopMp4ExportResult }

export type DesktopExportJobStartPayload = {
  projectId: string
  manifest: ExportableManifest
  outputName?: string
}

export type DesktopExportJobStartResult = {
  jobId: string
}

export type { ExportJobEvent, ExportJobSnapshot, ExportJobVerification }

/** 应用信息（功能需求1 查看版本号）。canAutoInstall：未签名 mac 无法就地装，走手动下载兜底（真相源在主进程）。 */
export type DesktopAppInfo = {
  version: string
  platform: string
  arch: string
  canAutoInstall: boolean
  canCheckUpdates: boolean
}

// 浏览器一族的类型住在 ./bridgeBrowserTypes（R9：bridge.ts 是组装层）；原样 re-export，既有 import 面不变。
export type {
  DesktopBrowserViewBounds,
  DesktopBrowserAssetOverlayDockMode,
  DesktopBrowserChromeMenuItem,
  DesktopBrowserAssetOverlayRect,
  DesktopBrowserAssetOverlayCaptureRequest,
  DesktopBrowserAssetOverlayConfig,
  DesktopBrowserViewState,
  DesktopBrowserResourceCaptureEvent,
  DesktopBrowserPromptCaptureEvent,
  DesktopBrowserTextPromptSaveEvent,
} from './bridgeBrowserTypes'
import type { DesktopBrowserSurface } from './bridgeBrowserTypes'
import type { DesktopAssetsSurface } from './bridgeAssetsSurface'
import type { DesktopModelCatalogSurface } from './bridgeModelCatalogSurface'

// DesktopBrowserPromptScreenshotSelection **故意**不跟着搬走：它的 `reason` 字面量联合是
// check:vocabularies 在册的 debt site，而 debt 的身份含文件路径——搬家会被读成「新开一处 debt」。
export type DesktopBrowserPromptScreenshotSelection =
  | {
      ok: true
      rect: {
        left: number
        top: number
        width: number
        height: number
      }
    }
  | {
      ok: false
      reason?: 'cancelled' | 'error'
      message?: string
    }

/** 主进程更新状态广播（功能需求2/3）。形状与 reducer 在 electron/shared/updateReminder.ts，两端共用。 */
export type DesktopUpdateEvent = UpdateEvent

export type DesktopBridge = DesktopMediaBridge &
  DesktopVideoDepthBridge & DesktopConnectorBridge & {
  platform: string
  i18n?: {
    setLocale: (locale: 'zh-CN' | 'en') => void
    /** OS 原生 locale（如 'en-US' / 'zh-CN'）；仅真 Electron 有，jsdom/测试无 → 首启回落默认语言。老 preload 可能无此口。 */
    getSystemLocale?: () => string
  }
  /** 窗口：按钮是系统原生的；渲染层只报主题色（Windows titleBarOverlay）、接关窗确认。老 preload 可能无此口。 */
  window?: {
    setTitleBarOverlay?: (colors: { color: string; symbolColor: string }) => Promise<void>
    confirmClose?: (requestId: string) => void
    cancelClose?: (requestId: string) => void
    /** confirmed = 用户点的就是「重启」，已经答应关了：不再问，存完直接放行。 */
    onCloseRequest?: (cb: (payload: { requestId: string; confirmed?: boolean }) => void) => () => void
    /** 关机 / 注销：主进程请求静默存项目；cb 存完才回执，抛错回执失败。老 preload 可能无此口。 */
    onProjectFlushRequest?: (cb: () => Promise<void>) => () => void
    onZoomShortcut?: (cb: (direction: -1 | 1) => void) => () => void
  }
  app?: {
    hardReloadWindow?: () => void
    /** 主进程 net.isOnline()（唯一主人：只有 false 可信，true 不代表上游真可达）。 */
    isNetworkOnline?: () => Promise<boolean>
    /** 主进程 powerMonitor resume 广播：合盖唤醒后立刻恢复查结果。 */
    onSystemResume?: (cb: () => void) => () => void
    /** 深链形状：工程（projectId / nodeId / runId+artifactId）或内容（kind: skill|prompt|case + slug）。 */
    onProductionDeepLink?: (cb: (payload: ProductionDeepLinkTarget) => void) => () => void
  }
  clipboard?: {
    paste?: () => Promise<void>
    readFilePaths: () => Promise<string[]>
    getPathForFile?: (file: File) => string
  }
  settings?: DesktopSettingsBridge
  telemetry?: {
    track: (payload: unknown) => Promise<{ queued: boolean }>
  }
  /** 上两次没打开、这次换方式打开的那一条（非 null = 要显示）。 */
  startupRescue?: {
    get: () => Promise<{ offerLogs: boolean } | null>
    dismiss: () => Promise<void>
    logsAsked: () => Promise<void>
    reopenNormally: () => Promise<{ ok: boolean }>
  }
  /** 渲染层 → 主进程日志的唯一通道。只许 `src/desktop/rendererLog.ts` 调用（见那里的头注释）。 */
  log?: {
    report: (entry: import('../../electron/shared/contracts/rendererLog').RendererLogEntry) => void
  }
  /** 卡顿时间线：渲染层 → 主进程的单向报文（长帧 + 场景）。只写本机文件，不进遥测。老 preload 可能无此口。 */
  diagnostics?: {
    reportStall: (report: import('../../electron/shared/contracts/stallTimeline').StallReport) => void
  }
  /**
   * 一键反馈。**不受「帮 Nomi 变好」开关管**（用户主动点的那一条）。
   * `preview` 只算清单不发东西；`send` 先落盘再发，最多等几秒就回答，发不出去的主进程接着重试。
   */
  feedback?: {
    preview: (payload: import('../../electron/shared/contracts/feedback').FeedbackReportRequest)
      => Promise<import('../../electron/shared/contracts/feedback').FeedbackReportPreview | null>
    send: (payload: import('../../electron/shared/contracts/feedback').FeedbackReportRequest)
      => Promise<import('../../electron/shared/contracts/feedback').FeedbackSendResult>
  }
  productionRuns?: DesktopProductionRunBridge
  startupProbe?: {
    enabled: boolean
    mark: (label: string, payload?: Record<string, unknown>) => void
  }
  workspace: {
    selectFolder: () => Promise<{ canceled: true } | { canceled: false; rootPath: string }>
    openFolder: (payload: { rootPath: string; initialize?: boolean; name?: string }) => Promise<unknown>
    listFiles: (payload: { projectId: string; limit?: number }) => Promise<WorkspaceFileListResult>
    revealFile: (payload: { projectId: string; relativePath: string }) => Promise<{ ok: boolean }>
    deleteAssets?: (payload: { projectId: string; relativePaths: string[] }) => Promise<DeleteAssetResultOutcome[]>
    deleteFiles?: (payload: {
      projectId: string
      relativePaths: string[]
    }) => Promise<{ ok: boolean; deletedCount: number; failedCount: number }>
    revealProjectFolder: (payload: { projectId: string }) => Promise<{ ok: boolean }>
    syncInspect?: {
      (payload: string | { projectId: string; adopt?: true }): Promise<WorkspaceSyncInspection>
      (payload: string | { projectId: string; adopt?: boolean }): Promise<WorkspaceOpenInspection>
    }
    /** 项目库卡片批量检查：一次一批、主进程限并发；查不了的项目值是 null。 */
    syncInspectMany?: (projectIds: string[]) => Promise<Record<string, WorkspaceSyncInspection | null>>
    syncOpenConflict?: (payload: { projectId: string; conflictId: string }) => Promise<{ id: string; name: string; omitted: number }>
  }
  /** 系统通知（任务中心：跑完且窗口失焦才发）。声音与系统通知偏好由主进程统一判定。 */
  notifications?: {
    show: (payload: { title: string; body?: string; event?: import("../../electron/shared/contracts/attentionSound").AttentionSoundEvent }) => Promise<{ ok: boolean; reason?: string }>
  }
  projects: {
    /** 改名只提示重新核对摘要。未带参数时仍为原来的项目列表变化。 */
    onChanged?: (callback: (change?: ProjectRenameNotice) => void) => () => void
    /** 项目列表摘要：唯一读口，异步（没有同步版）。 */
    listAsync: () => Promise<unknown[]>
    create: (record: unknown) => Promise<unknown>
    read: (projectId: string) => unknown | null
    readAsync?: (projectId: string) => Promise<unknown | null>
    /** 把被隔离那一项的原样内容原子写进项目自己的隔离区（`.nomi/quarantine/`）。写不成回失败包络（只带错误码和第几项），这次保存就不覆盖项目文件。 */
    quarantineWrite?: (projectId: string, items: unknown) => Promise<import("../../electron/shared/contracts/ipcResult").IpcResult<import("../../electron/shared/contracts/projectSaveFailure").QuarantineWriteOutcome, import("../../electron/shared/contracts/projectSaveFailure").QuarantineWriteFailure>>
    /** 片子的每一版，存在项目自己的 `.nomi/timeline-versions/`。 */
    timelineVersions?: TimelineVersionsBridge
    diagnose?: (projectId: string) => Promise<WorkspaceProjectDiagnostic>
    recover?: (projectId: string) => Promise<unknown>
    save: ProjectSaveBridge
    saveCopy?: (projectId: string, name: string, payload: unknown) => Promise<
      | { ok: true; value: { id: string; name: string; omitted: number } }
      | { ok: false; error: string; reason: import("../../electron/shared/contracts/projectSaveFailure").ProjectSaveFailure; missingBytes?: number; neededBytes?: number }>
    applyCanvasNodePatch?: (input: { projectId: string; nodeId: string; patch: Record<string, unknown>; expectedBinding?: unknown }) => Promise<{ applied: boolean }>
    /** intent = 用户在确认框里确认的那一种；主进程只照它执行（electron/shared/projectDeleteIntent.ts）。 */
    delete: (projectId: string, intent: ProjectDeleteIntent) => Promise<{ id: string; deleted: boolean }>
  }
  assets: DesktopAssetsSurface
  browser?: DesktopBrowserSurface
  /** 导演台出片 + 手机虚拟相机。开发页 / 老 preload 没有这座桥 → 对话框明说需要桌面运行时。 */
  director?: DesktopDirectorBridge
  /** Generation strategy resolver GUI 窄 IPC：planning seam 在 main（候选/决策与 agent/MCP 同源），
    渲染层不自构候选。可选（`?`）：旧 preload 没有此口，调用方须兜住 undefined。 */
  generationStrategy?: {
    resolvePlan: (payload: GenerationResolvePlanRequest) => Promise<GenerationResolvePlanEnvelope>
  }
  exports: {
    startJob: (payload: DesktopExportJobStartPayload) => Promise<DesktopExportJobStartResult>
    list: () => Promise<ExportJobSnapshot[]>
    /** 等一个导出的结局；什么时候来等都行，渲染不靠它推动。 */
    waitForResult: (jobId: string) => Promise<DesktopMp4ExportResult>
    status: (jobId: string) => Promise<ExportJobSnapshot>
    verify: (jobId: string) => Promise<ExportJobVerification>
    cancel: (jobId: string) => Promise<{ ok: boolean }>
    onEvent: (callback: (event: ExportJobEvent) => void) => () => void
    showInFolder: (payload: { projectId: string; relativePath: string }) => Promise<{ ok: boolean }>
    /** 去剪映接着改。旧 preload 没有 → 可选。 */
    sendToJianying?: (payload: JianyingSendRequest & { manifest: ExportableManifest }) => Promise<JianyingSendResult>
    cancelJianying?: () => Promise<void>
    openJianying?: () => Promise<void>
    /** 看成片：渲染层备料，主进程用导出那份滤镜图画联系表、逐段量素材。 */
    filmSheet: (request: FilmSheetRequest) => Promise<FilmSheetReply>
    cancelFilmSheet: (requestId: string) => Promise<void>
  }
  tasks: {
    cancel?: (taskId: string) => Promise<{ ok: boolean }>
    run: (payload: unknown) => Promise<unknown>
    result: (payload: unknown) => Promise<unknown>
    /** 画布单节点 ↑ 的唯一付费口（单镜 Run）：交 / 查 / 不再等。旧 preload 没有 → 可选。 */
    canvasSubmit?: (payload: { projectId: string; nodeId: string; runRecordId: string; scopeSnapshot?: string; scopeStamp?: CanvasScopeStamp } & ({ vendor: string; request: unknown; quoteId?: string; resendDecisionId?: string } | { fill: ApprovedRequestFill })) => Promise<unknown>
    canvasPoll?: (payload: { projectId: string; runRecordId: string; transient?: boolean }) => Promise<unknown>
    canvasOpenRuns?: (payload: { projectId: string; nodeId?: string }) => Promise<CanvasAdmission[]>
    /** 「我想再发一次」：要不要问、放行哪几笔由主进程定；渲染层只报意图和身份。 */
    canvasResendDecide?: (payload: CanvasResendDecidePayload) => Promise<CanvasResendDecision>
    canvasRelease?: (payload: CanvasReleasePayload) => Promise<void>
    canvasQuote?: (payload: { projectId: string; rows: import('../../electron/shared/contracts/spendQuote').CanvasQuoteRow[] }) => Promise<import('../../electron/shared/contracts/spendQuote').CanvasQuoteLine[]>
    canvasConsent?: (payload: { projectId: string; shots: Array<{ nodeId: string; runRecordId: string; vendor: string; approved: ApprovedRequest; quoteId?: string; production?: { runId: string; shotId: string } }> }) => Promise<{ runIds: string[] }>
    canvasWithdraw?: (payload: { projectId: string; runRecordIds: string[]; quoteIds?: string[]; by: 'removed' | 'user_closed' | 'stopped' }) => Promise<void>
    runTextStream: (payload: unknown) => Promise<{ streamId: string }>
    cancelTextStream: (streamId: string) => Promise<unknown>
    prewarmTextModel?: () => Promise<{ ok: boolean }>
    onTextEvent: (streamId: string, callback: (event: unknown) => void) => () => void
    /** ComfyUI ws 进度桥（P 轨）。旧 preload 可能没有 → 全部可选。 */
    comfyuiWatch?: (payload: { promptId: string; nodeId: string; projectId?: string; taskKind?: string; modelKey?: string | null; vendorKey?: string }) => Promise<{ ok: boolean }>
    comfyuiUnwatch?: (promptId: string) => Promise<void>
    comfyuiInterrupt?: (promptId: string) => Promise<ComfyuiCancelResult>
    onComfyuiProgress?: (callback: (event: unknown) => void) => () => void
  }
  /** S5-a/b 画布事件 → 单写者日志仓库(seq 与落盘在主进程单点);recoveryTail 供重开项目时接回画布。 */
  events?: {
    append: (projectId: string, events: unknown[]) => Promise<{ ok: boolean; count: number; lastSeq: number }>
    recoveryTail: (projectId: string, afterSeq: number) => Promise<CanvasRecoveryEvent[]>
    legacyUploadReceipts?: (projectId: string, afterSeq: number) => Promise<LegacyUploadReceipt[]>
    generationEtaStats?: (projectId: string) => Promise<{ ok: boolean; stats: unknown[] }>
  }
  /** 提示词库:主进程聚合公开仓库提示词(图/视频)+1h 缓存,renderer 取全量后本地过滤。
   *  textBrain=节点提示词优化用的文本大脑键(不含 apiKey,渲染层据此走现成文本流式)。 */
  promptLibrary?: {
    list: () => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    textBrain: (preference?: { vendorKey: string; modelKey: string; strict?: boolean }) => Promise<{ ok: boolean; brain: { vendor: string; modelKey: string } | null; status: 'ok' | 'missing'; imageInput?: 'supported' | 'unsupported' | 'unknown'; preferredUnavailable?: boolean }>
    /** 我的库(用户级·跨项目):手写攒的提示词 CRUD,返回全量供渲染层本地过滤。 */
    userList: () => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userAdd: (input: {
      title?: string
      prompt: string
      promptType: 'image' | 'video'
      tags?: string[]
      referenceImages?: { url: string; title?: string; sourceUrl?: string }[]
    }) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userUpdate: (
      id: string,
      patch: { title?: string; prompt?: string; promptType?: 'image' | 'video' },
    ) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userDelete: (id: string) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userRestore: (snapshot: UserPromptRestoreSnapshot) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
  }
  /** S4-2b 技术自检结果广播(主进程异步旁路 → 节点 ⚠ 投影)。 */
  review?: {
    onEvent: (callback: (payload: unknown) => void) => () => void
  }
  onboarding: DesktopOnboardingBridge
  /** 版本号 + 检查更新 + 一键更新（功能需求1/2/3）。check/download/install 用户显式触发，进度/状态走 onEvent。 */
  update?: {
    appInfo: () => Promise<DesktopAppInfo>
    check: () => Promise<{ ok: boolean; reason?: string }>
    download: () => Promise<{ ok: boolean }>
    install: () => Promise<{ ok: boolean; reason?: 'busy' | 'superseded' }>
    /** 手动更新兜底：开官网并按主进程提供的平台/架构直接下载安装包。 */
    openDownload: () => Promise<{ ok: boolean }>
    /** 挂载时补上已发生的更新状态 + 跨重启记住的提醒（热修横幅 ✕ 过的版本、「已更新」卡）。 */
    snapshot: () => Promise<UpdateSnapshot>
    /** 渲染层报告画布里排队 / 生成中、导出中的任务数；主进程据此（和它自己知道的任务）判断能不能立刻重启安装。 */
    reportBusy: (count: number) => Promise<{ ok: boolean }>
    /** 热修横幅 / 「已更新」卡 ✕：只记「看过了」，返回最新的记忆。 */
    dismiss: (request: { kind: 'banner'; version: string } | { kind: 'updated-card' }) => Promise<UpdateReminderMemory | null>
    /** 抢先体验：新版发出来不用排队先拿到。返回最新的记忆。 */
    setEarlyAccess: (enabled: boolean) => Promise<UpdateReminderMemory | null>
    /** 退回抢先前的那一版：打开那一版的安装包，并关掉抢先体验。 */
    openRollback: () => Promise<UpdateReminderMemory | null>
    onEvent: (callback: (event: DesktopUpdateEvent) => void) => () => void
  }
  /** 哪几样功能暂时停用。名单由主进程取、主进程执行；界面只拿来把按钮压灰、说那句话。 */
  pausedFeatures?: {
    snapshot: () => Promise<readonly PausableFeature[]>
    onChanged: (callback: () => void) => () => void
  }
  /**
   * 应用内代理设置（见 docs/plan/2026-08-01-in-app-proxy-setting.md）。
   * set 会**即时重装 dispatcher**并返回新状态，调用方直接用返回值刷 UI，不必重新 get。
   */
  proxy?: {
    get: () => Promise<{ ok: boolean; status: DesktopProxyStatus }>
    set: (payload: { mode: DesktopProxyMode; customUrl: string }) => Promise<{ ok: boolean; status: DesktopProxyStatus }>
    test: () => Promise<{ ok: boolean; result: DesktopProxyProbe; status: DesktopProxyStatus }>
  }
  /** 本机素材上传通道的现状描述。优先级规则只住 main（electron/catalog/assetTransportDescribe.ts），
   *  渲染层只显示、不重算——否则状态卡会和真实行为漂移。 */
  assetTransport?: {
    describeChannels: () => AssetTransportChannelView[]
  }
  modelCatalog: DesktopModelCatalogSurface
  skill: {
    /** 目录由 pi 的加载器给（async）：列表与导出是 Promise，导入与删除仍是同步回执。 */
    list: () => Promise<unknown[]>
    exportPackage: (dirName: string) => Promise<unknown>
    importPackage: (payload: unknown) => unknown
    deleteByDir: (dirName: string) => unknown
    /** 技能盘变了（导入/删除/Agent 的 author_skill 写完落盘）。可选：老 preload 无此口。 */
    onChanged?: (callback: () => void) => () => void
  }
  /** 即梦会员（dreamina CLI）：设备码登录/账户检测/安装（可选——老 preload 无此口）。 */
  dreamina?: {
    status: () => Promise<{
      installed: boolean
      loggedIn: boolean
      totalCredit: number | null
      vipLevel: string
      notMaestroVip: boolean
    }>
    loginStart: () => Promise<{ verificationUri: string; userCode: string; deviceCode: string; expiresAt: string }>
    loginPoll: (deviceCode: string) => Promise<{ status: 'success' | 'pending' | 'error'; message: string }>
    logout: () => Promise<{ ok: boolean }>
    install: () => Promise<{ ok: boolean; message: string }>
  }
  /** 能力核：上报当前打开项目，供外部调用的 A/B 守卫（可选——老 preload 无此口）。 */
  capability?: {
    setActiveProject: (projectId: string) => void
    /** 「接入 AI 编程助手」卡：读接入状态 + 各客户端配置片段（类型见 mcpBridgeTypes）。 */
    mcpInfo: () => McpInfo
    /** 一键写入指定客户端配置的 nomi 条目（合并 + 备份）。须有当前行的读取版本。 */
    installMcp: (request: McpInstallRequest) => McpInstallResult
    /** 撤销接入指定客户端：只删确认时看到的 nomi 条目。 */
    uninstallMcp: (request: McpRevokeRequest) => McpUninstallResult
    /** 迁移提示：哪些宿主还写着旧连接方式（只读）；老 preload 无此口。 */
    mcpMigrationState?: () => Promise<McpMigrationState>
    /** 用户点「改过去」后：把名单里的宿主改成本机直连；每个宿主独立返回结果。 */
    migrateMcpHosts?: (targets: McpTarget[]) => Promise<McpMigrationResult[]>
    listCustomMcpProfiles?: () => Promise<McpClientProfile[]>
    registerCustomMcpProfile?: (profile: unknown) => Promise<McpClientProfile | null>
    removeCustomMcpProfile?: (key: string) => Promise<boolean>
    onMcpProfilesChanged?: (cb: () => void) => () => void
    /** 助手使用情况（主进程内存里的账）：初次读取 + 变化订阅；老 preload 无此口。 */
    mcpUsage?: () => Promise<Record<string, McpClientUsage>>
    onMcpUsage?: (cb: (usage: Record<string, McpClientUsage>) => void) => () => void
    /** 实连验证：真起一次配置里那条命令握手（老 preload 无此口）。「配置里有这行字」≠「还连得上」。 */
    verifyMcp?: (client?: string) => Promise<McpVerifyResult>
    /** A 模式实时桥：注册处理器，接主进程转发来的外部 MCP 画布读/写/付费确认。返回反注册函数。 */
    onApply?: (handler: (op: string, payload: unknown) => Promise<CapabilityApplyOutcome>) => () => void
  }
  /** Main-issued read-only project Surface lifecycle; independent from capability.onApply. */
  surface?: CanvasReadSurfaceBridge
  /** The desktop conversation transport. */
  agentLane?: LaneBridge
}

declare global {
  interface Window {
    nomiDesktop?: DesktopBridge
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  return window.nomiDesktop || null
}

export function isDesktopRuntime(): boolean {
  return Boolean(getDesktopBridge())
}

/**
 * 整窗重载：桌面端走主进程的硬重载（连渲染进程一起换新），浏览器里退回 location.reload。
 * 根错误边界与分包错误边界共用这一份——从前两边各抄一份、各自 cast window 绕过这里的类型（2026-09-24 结构评审）。
 */
export function reloadRendererWindow(): void {
  try {
    const hardReloadWindow = getDesktopBridge()?.app?.hardReloadWindow
    if (hardReloadWindow) {
      hardReloadWindow()
      return
    }
  } catch {
    /* fall back to browser reload */
  }
  window.location.reload()
}
