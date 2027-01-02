/**
 * 素材面（列表 / 导入 / 落盘 / 文件夹）的桥面形状。
 *
 * 从 src/desktop/bridge.ts 抽出来（R9）。只搬家、不改形状；bridge.ts 用
 * `assets: DesktopAssetsSurface` 组装。
 */
import type { MediaImportRejection, MediaImportSurfaceId, StorageCapacity } from '../../electron/shared/contracts/mediaImportPolicy'
import type { AssetSound, AssetSoundRequest } from '../../electron/shared/agentCapabilities/assetRead'
import type { AssetLocalizationEvent } from '../../electron/shared/assets/assetLocalizationEvent'
import type { FirstFilmAssets, FirstFilmLocale } from '../../electron/shared/firstFilm'
import type { AutoSaveOutcome, AutoSavePrefs, AutoSaveSettings } from '../../electron/shared/contracts/autoSave'
import type { CharacterLibraryRequest, CharacterLibraryResponse } from '../../electron/shared/contracts/characterLibrary'
import type { DesktopAssetDto, DesktopAssetFoldersState } from './bridgeMedia'

export type DesktopAssetsSurface = {
  characters?: (payload: CharacterLibraryRequest) => Promise<CharacterLibraryResponse>
  list: (payload: {
    projectId: string
    cursor?: string | null
    limit?: number
    kind?: string
  }) => Promise<{ items: DesktopAssetDto[]; cursor: string | null }>
  /** 素材文件夹（素材面收敛 2026-07-22 转正）：per-project 落盘 .nomi/folders.json,归属键=renderUrl。 */
  foldersGet?: (payload: { projectId: string }) => Promise<{
    ok: boolean
    state: DesktopAssetFoldersState
    error?: string
    reason?: 'corrupt' | 'unreadable'
    filePath?: string
  }>
  foldersSave?: (payload: { projectId: string; state: DesktopAssetFoldersState }) => Promise<{ ok: boolean; state: DesktopAssetFoldersState; error?: string }>
  /** 写入层落盘广播（nomi:assets:updated）——素材库面板/素材盒徽章的统一回流信号。 */
  onUpdated?: (cb: (payload: { projectId: string }) => void) => () => void
  /**
   * 单节点的「字节正在进项目」生命周期，一条通道两种用法：
   * 生成结果本地化只发一次（无 bytes）= 开始；本地导入在拷贝流上连发（带 copiedBytes/totalBytes，
   * 首条带 previewUrl）= 进度。订阅方按 projectId+nodeId 认领。
   */
  onLocalizationStarted?: (cb: (payload: AssetLocalizationEvent) => void) => () => void
  importRemoteUrl: (payload: {
    projectId: string
    projectBinding?: import('../../electron/shared/projectBinding').ProjectBinding
    url: string
    surface?: 'agent-composer'
    kind?: string
    fileName?: string
    ownerNodeId?: string | null
  } & (
    /** 生成产物（kind 缺省即是）：该是哪一类（主进程按字节核，对不上不收）、这条链接是新结果还是已有的引用。 */
    | { expectedKind: 'image' | 'video' | 'audio' | 'model3d'; linkOf: import('../../electron/shared/contracts/assetImportResult').RemoteLinkOf }
    | { expectedKind: null; linkOf?: never }
  )) => Promise<import('../../electron/shared/contracts/assetImportResult').AssetImportResult<DesktopAssetDto>>
  importFile: (payload: {
    importAttemptId?: string
    requestId?: string
    projectId: string
    projectBinding?: import('../../electron/shared/projectBinding').ProjectBinding
    fileName: string
    contentType?: string
    bytes: ArrayBuffer
    kind?: string
    surface?: MediaImportSurfaceId
    /** 导入进度广播的收件人：主进程按它把拷贝字节回报给画布上那张卡。 */
    ownerNodeId?: string | null
  }) => Promise<import('../../electron/shared/contracts/assetImportResult').AssetImportResult<DesktopAssetDto>>
  /** Electron 原生 File 直传 preload；路径只在隔离桥内解析，大文件不复制进 renderer 内存。 */
  importNativeFile?: (file: File, payload: {
    ownerNodeId?: string | null
    importAttemptId?: string
    requestId?: string
    projectId: string
    projectBinding?: import('../../electron/shared/projectBinding').ProjectBinding
    fileName: string
    contentType?: string
    kind?: string
    surface?: MediaImportSurfaceId
  }) => Promise<import('../../electron/shared/contracts/assetImportResult').AssetImportResult<DesktopAssetDto> | null>
  /** 只撤回同窗口这一笔本地导入，已落定或匿名的请求不受影响。 */
  cancelImport?: (payload: { requestId: string }) => Promise<boolean>
  copyFiles?: (payload: { projectId: string; paths: string[] }) => Promise<{
    created: DesktopAssetDto[]
    /** 被准入闸挡下的文件，带机器可读原因与数字（渲染层据此说人话）。 */
    rejected: Array<{ fileName: string; rejection: MediaImportRejection }>
    failedCount: number
    lowStorageFreeBytes?: number
  }>
  /** 这批文件进项目实际要新写多少（同盘能直接复用的记 0）；没有本机路径的回 null。 */
  importWriteBytes?: (files: File[], projectId: string) => Promise<(number | null)[]>
  /** 项目盘剩余空间快照：导入上限从磁盘派生，不是常量。量不到 → null。 */
  storageCapacity?: (payload: { projectId: string }) => Promise<StorageCapacity | null>
  /** 本机能解哪些视频 codec：启动时探一次送进主进程，决定导入要不要转码。 */
  reportVideoCodecs?: (payload: { codecs: string[] }) => Promise<void>
  /** 这些地址里，文件确实不在了的那几个；网络地址、没权限、磁盘没响应的不算。 */
  missingFiles?: (payload: { urls: string[]; verifyUploadContent?: { projectId: string } }) => Promise<string[]>
  copyProjectAsset?: (payload: { sourceProjectId: string; targetProjectId: string; relativePath: string }) => Promise<DesktopAssetDto>
  /** 播放懒自愈：nomi-local 视频解不了（HEVC 存量/供应商 HEVC 产物）→ 转码出新 MP4 资产；不适用 → null。 */
  ensurePlayable?: (payload: { url: string }) => Promise<DesktopAssetDto | null>
  /**
   * 补预览：按 nomi-local URL 取（必要时派生）落盘边界的预览与预览事实；不是本项目落盘文件 / 被取消 → null。
   * 带 projectBinding 时，发起项目关了 / 换了主进程就杀掉在途派生；requestId 让渲染层能用 cancelPreview 撤回。
   */
  ensurePreview?: (payload: { url: string; projectBinding?: import('../../electron/shared/projectBinding').ProjectBinding; requestId?: string }) => Promise<{ thumbnailUrl?: string; previewState?: string } | null>
  /** 撤回一个在途的补预览（同一窗口发起的 requestId）：主进程杀子进程、删产物。 */
  cancelPreview?: (payload: { requestId: string }) => Promise<boolean>
  /** 一条素材（或其中一截）哪几段有声；撤回或窗口没了 → null。 */
  readSound?: (payload: AssetSoundRequest & { requestId: string }) => Promise<AssetSound | null>
  cancelReadSound?: (payload: { requestId: string }) => Promise<boolean>
  /**
   * 随包片子 → 这个项目里的素材和对话，回每份素材的 nomi-local 地址。
   * 必须走主进程：渲染侧只有构建产物地址，写进项目文件后换环境 / 重新构建就裂图（2026-07-30 根因修复）。
   */
  seedFirstFilm?: (payload: { projectId: string; locale: FirstFilmLocale }) => Promise<FirstFilmAssets>
  download: (payload: {
    url: string
    suggestedName?: string
  }) => Promise<{ ok: boolean; canceled?: boolean; path?: string }>
  /** 自动另存（集中设置页开启时，生成完成即调；best-effort）+ 设置读写/选目录。 */
  autoSave?: (payload: { url: string; suggestedName?: string }) => Promise<AutoSaveOutcome>
  getAutoSavePrefs?: () => Promise<AutoSaveSettings>
  setAutoSavePrefs?: (payload: AutoSavePrefs) => Promise<AutoSaveSettings>
  pickSaveDir?: () => Promise<{ dir: string }>
}
