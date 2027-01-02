import type { ScreenshotPreview } from '../../electron/shared/contracts/screenshotPreview'
import type { ProjectBinding } from '../../electron/shared/projectBinding'
import type { DeconstructionProgress, ShotCutCoverage } from '../../electron/shared/canvas/shotTable'
import type { DeconstructionEstimate, DeconstructionQuote } from '../../electron/shared/contracts/spendQuote'
import type { ListenResult } from '../../electron/shared/localSpeech/listenResult'
import type { VideoDepthMainOwnedPhase } from '../../electron/shared/canvas/videoDepthRun'
/**
 * 媒体类桥口（抽帧 / 胶片条 / 按镜头拆 / 全局截图）的类型。
 * 从 bridge.ts 摘出来：那个文件已经顶到 800 行上限（R9），而这几口本来就自成一族（都走 electron/video、
 * electron/screenshot，与项目/模型/浏览器那几族无关）。
 */

export type ScreenshotHotkeyStatus = {
  enabled: boolean
  accelerator: string
  /** 键真抢到了吗——被别的应用占用时 Electron 的 register 只静默返回 false。 */
  registered: boolean
  /** macOS 屏幕录制权限：granted / denied / restricted / not-determined / unknown。 */
  screenAccess: string
}

export type DesktopMediaBridge = {
  video: {
    /** 视频抽帧（首/尾帧/指定秒）→ 项目素材 nomi-local:// URL。通用基建，见 electron/video/extractVideoFrame.ts。 */
    extractFrame: (payload: {
      videoUrl: string
      which: 'first' | 'last' | number
      projectId: string
      /** 交互动作签发的原项目绑定：主进程据此在落盘前复验，换项目即取消发布。不带 = 明确项目的后台 IO。 */
      projectBinding?: ProjectBinding
      forceRerun?: boolean
    }) => Promise<{ url: string; assetId?: string }>
    /**
     * 直接剪辑：把视频的 [startSeconds, endSeconds] 精确切出来 → 新项目素材 mp4（重编码、保持源分辨率）。
     * 长任务：进度走 onTrimProgress（按 jobId），取消走 cancelTrim。见 electron/video/trimVideo.ts。
     */
    trim: (payload: {
      videoUrl: string
      startSeconds: number
      endSeconds: number
      projectId: string
      projectBinding?: ProjectBinding
      jobId: string
    }) => Promise<{ url: string; assetId?: string; durationSeconds: number }>
    cancelTrim: (payload: { jobId: string }) => Promise<{ ok: boolean }>
    onTrimProgress: (callback: (event: { jobId: string; ratio: number }) => void) => () => void
    /** 胶片缩略图条：16 帧横向拼条 jpg → 项目素材 URL（时间轴 clip 全员真帧渲染用）。 */
    extractFilmstrip: (payload: {
      videoUrl: string
      projectId: string
      forceRerun?: boolean
    }) => Promise<{ url: string; tiles: number; tileHeight: number }>
    /**
     * 按切镜检测：找出视频里的画面切点 + 一张对齐的联系表缩略图。见 electron/video/detectShotCuts.ts。
     * cuts 是**低阈值全集带分数**——灵敏度滑杆在前端按 score 过滤，不重跑 ffmpeg。
     */
    detectShotCuts: (payload: {
      videoUrl: string
      projectId: string
    }) => Promise<{
      /** 第 i 刀恒是联系表第 i 格——联系表按这份清单的 pts 点名拼出来，由构造保证。 */
      cuts: { seconds: number; score: number }[]
      durationSeconds: number
      sheetUrl: string | null
      sheetColumns: number
      /** 联系表行数：主进程算好下发，渲染层**不许自己推**（两份算式会分叉，整张图会压扁）。 */
      sheetRows: number
      sheetTileHeight: number
      /** 这次给全了没有（超上限时按分数抬阈值，全片覆盖不变）。见 ShotCutCoverage。 */
      coverage: ShotCutCoverage
    }>
    /**
     * 视频拆解：切镜 + 每镜多帧读图 + 音轨转写 → 结构化分镜表。见 electron/video/deconstructVideo.ts。
     * 与 detectShotCuts 的区别：那个只找切点（本地 ffmpeg、秒级、零成本），这个**读得懂内容**（要调模型、慢、花钱）。
     * `failedShotIndexes` 是画面分析没成功的镜号——诚实回报，那几镜其余字段（如对白）仍可用。
     */
    onDeconstructionProgress: (callback: (event: DeconstructionProgress) => void) => () => void
    /** 首拆按钮点之前的估价：切镜前只报读一镜、听一遍各用谁、各多少钱。引用随那一下点击交回 `deconstruct`。 */
    estimateDeconstruction: (payload: Pick<Parameters<DesktopMediaBridge['video']['deconstruct']>[0], 'vision' | 'visionPreferred' | 'transcribe'>) => Promise<DeconstructionEstimate>
    quoteDeconstruction: (payload: Omit<Parameters<DesktopMediaBridge['video']['deconstruct']>[0], 'resumeQuoteId'>) => Promise<DeconstructionQuote | null>
    /**
     * `requestId` 与 `projectBinding` 必填（主进程缺了直接拒）：requestId 是取消口 `cancelDeconstruct` 寻址用的，
     * projectBinding 让主进程把这次拆解绑在发起项目的会话上——项目换了 / 窗口没了，主进程自己停。
     * 回 `null` = 这次拆解被停下了（取消、项目换了、窗口没了），不是失败，不写表。
     */
    deconstruct: (payload: {
      /** 他点的那颗按钮上写着的报价（首拆估价，或继续拆那一批）；对不上就一单不发。 */
      resumeQuoteId?: string
      requestId: string
      projectBinding: ProjectBinding
      videoUrl: string
      projectId: string
      /**
       * 这次对白走哪条转写线。不给 = 沿用自动解析（跟着文本大脑那家的音频线走）。
       * `'cloud'` 是本地那条挂了之后用户点「改用云端重试」传进来的显式动作。
       */
      transcribe?: { vendorKey: string; modelKey: string } | 'cloud'
      /** 这次读图用哪个模型：用户在拆解栏选的（显式，解不出就整次拒绝，不悄悄换别家）。缺省走软偏好 / 自动。 */
      vision?: { vendorKey: string; modelKey: string }
      /** 软偏好：Agent 面板里选的脑；主进程判它能读图且可用才采用，否则回自动。 */
      visionPreferred?: { vendorKey: string; modelKey: string }
      threshold?: number
      framesPerShot?: number
      customColumns?: { name: string; hint?: string }[]
      concurrency?: number
      shotIndexes?: number[]
      retryShotRange?: { startSeconds: number; endSeconds: number }
      /** 这次拆解挂在哪个分镜表节点上：账按它记、断了按它接着来，报价卡也按它说是哪张表。 */
      nodeId?: string
    }) => Promise<{
      shots: {
        index: number
        startSeconds: number
        endSeconds: number
        durationSeconds: number
        sourceFrameUrl: string
        shotSize: string
        mood: string
        visual: string
        onScreenText: string
        dialogue: string
        carriedOver: boolean
        imagePrompt: string
        motionPrompt: string
        custom: Record<string, string>
        visionFailed?: boolean
        failureReason?: string
      }[]
      durationSeconds: number
      hasAudio: boolean
      failedShotIndexes: number[]
      /** 整次拆解层面的原因（如「对白没取到」）；UI 顶部一行显示，不摊进每一格。 */
      failureReason?: string
      /** 失败类别（机器可读）。`local-speech` = 本地离线转写那一路挂了，UI 据此给「改用云端重试」。 */
      failureKind?: 'local-speech'
    } & ({ cutCoverage: ShotCutCoverage; retryShot?: never } | { retryShot: true; cutCoverage?: never }) | { declined: true } | null>
    /**
     * 撤回这个窗口发起的那次拆解（按 requestId）。不等回话也行：撤了之后主进程不再起新的一步、不再进付费闸，
     * 那次 `deconstruct` 回 `null`。已经过了付费闸的那一次照常结算（在途断开是第二刀）。
     */
    cancelDeconstruct: (payload: { requestId: string }) => Promise<{ ok: boolean }>
    /** 听时间轴上的一段说了什么（本机、不花钱），听完才回。用 cancelDeconstruct 按 requestId 停；停了、换了项目回 null。 */
    listen: (payload: { requestId: string; projectId: string; projectBinding: ProjectBinding; clipUrl: string; allowDownload?: boolean }) => Promise<ListenResult | null>
    onListenProgress: (callback: (event: { requestId: string; /** 正在下载识别文件：下到哪了。 */ download: string | null }) => void) => () => void
  }
  /**
   * 全局截图热键（默认关，见 electron/screenshot/screenshotHotkey.ts）。
   * `registered=false` 表示这组键**没抢到**（被别的应用占了，Electron 的 register 只静默返回 false）。
   * `screenAccess !== 'granted'` 表示 macOS 屏幕录制没授权——这项**没法程序化申请**，只能指路系统设置。
   */
  screenshot: {
    get: () => Promise<ScreenshotHotkeyStatus>
    set: (payload: { enabled: boolean; accelerator: string }) => Promise<ScreenshotHotkeyStatus>
    openPermissionSettings: () => Promise<{ ok: boolean }>
    /** 走查专用：handler 只在主进程 NOMI_E2E=1 时注册（全局热键是 OS 级按键，Playwright 发不出去）。 */
    e2eCapture?: () => Promise<{ ok: boolean }>
    /** surfaceBinding：主进程抓屏前固定的项目面绑定，渲染层据此判断是否仍是原项目（不当授权用）。 */
    onCaptured: (cb: (payload: ScreenshotPreview) => void) => () => void
    onDenied: (cb: (payload: { screenAccess: string }) => void) => () => void
    onFailed: (cb: (payload: { reason: string }) => void) => () => void
  }
}

/**
 * 「提取深度」的主进程原语。
 *
 * 编排在渲染层（推理必须在 WebGPU 所在的渲染进程里跑），所以这五个方法都是渲染层
 * 主动调的单向 invoke；主进程只在 prepare 期间往回推「下载/抽帧」两段进度——那两段
 * 渲染层看不见，其余阶段的进度它自己就有。契约见 electron/video/depthVideoJob.ts。
 */
export type DesktopVideoDepthBridge = {
  videoDepth: {
    prepare: (payload: {
      projectId: string
      nodeId: string
      sourceUrl: string
    }) => Promise<{
      jobId: string
      totalFrames: number
      outWidth: number
      outHeight: number
      depthModelUrl: string
      ortWasmBaseUrl: string
    }>
    readFrames: (payload: { jobId: string; firstIndex: number; count: number }) => Promise<{ frames: Uint8Array[] }>
    writeFrames: (payload: { jobId: string; frames: Uint8Array[] }) => Promise<{ ok: true }>
    finish: (payload: { jobId: string }) => Promise<{ url: string; assetId?: string; frames: number }>
    cancel: (payload: { jobId: string }) => Promise<{ ok: true }>
    onEvent: (
      callback: (event: {
        jobId: string
        nodeId: string
        phase: VideoDepthMainOwnedPhase
        doneBytes?: number
        totalBytes?: number
      }) => void,
    ) => () => void
  }
}

export type DesktopAssetDto = {
  id: string
  name: string
  /** Localized feedback for this import only. The original was kept. */
  warning?: string
  userId: string
  projectId?: string | null
  createdAt: string
  updatedAt: string
  data: Record<string, unknown>
}

export type DesktopAssetFolder = {
  id: string
  label: string
  order: number
}

export type DesktopAssetFoldersState = {
  version: 1
  folders: DesktopAssetFolder[]
  /** 素材 renderUrl → folderId。 */
  assignments: Record<string, string>
}
