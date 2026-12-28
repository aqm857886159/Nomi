import type { AssetLocalizationEvent } from '../../../electron/shared/assets/assetLocalizationEvent'
import { getDesktopBridge, type DesktopAssetDto, type DesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import { reportCanvasFeedback } from '../generationCanvas/components/canvasFeedback'
import type { TaskKind } from './taskApi'
import type { AssetKind } from '../assets/assetTypes'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { AssetImportError, unwrapAssetImportResult } from '../../../electron/shared/contracts/assetImportResult'
import { BUFFERED_MEDIA_BYTE_CAP } from '../../../electron/shared/assets/providerMediaRetrievalBudget'
import { canvasPreviewFieldsFromReceipt, type CanvasPreviewFields } from '../../../electron/shared/canvas/canvasMediaPreview'

export type WorkbenchAssetDto = DesktopAssetDto

/** 从落盘资产 DTO 取可持久化 URL（nomi-local://）；无则空串。单一实现，别在各 adapter 各抄一份（P1）。 */
export function hostedAssetUrl(asset: WorkbenchAssetDto | null | undefined): string {
  return typeof asset?.data?.url === 'string' ? asset.data.url.trim() : ''
}

/**
 * 落盘回执 → 画布结果的预览两栏（独立小图 + 预览事实）。渲染层所有「拿到落盘资产就往画布结果里写」的入口
 * 只用这一个，不再各自读 thumbnailUrl、更不许没有小图时把源地址填进去（见 shared/canvas/canvasMediaPreview）。
 */
export function hostedAssetCanvasPreview(
  asset: WorkbenchAssetDto | null | undefined,
  type: string | undefined,
): CanvasPreviewFields {
  return canvasPreviewFieldsFromReceipt(type, asset?.data, hostedAssetUrl(asset))
}

/**
 * 目标项目只能是发起动作签发的完整绑定（withProjectAction 的 context.binding + assertCurrent）。
 * 没有「缺省落当前项目」：后台产物本地化走 resultAssetLocalization，带任务自己的 projectId。
 */
export type UploadWorkbenchAssetMeta = {
  projectBinding: ProjectBinding
  assertCurrent: () => void
  prompt?: string | null
  vendor?: string | null
  modelKey?: string | null
  taskKind?: TaskKind | string | null
  ownerNodeId?: string | null
} & (
  /** 资产分桶：用户上传='upload'（默认）。 */
  | { kind?: 'upload'; expectedKind?: never }
  /**
   * 生成结果补救本地化='generated'（与主进程 localizeTaskAsset 同桶）。必须说清它该是哪一类：主进程落盘关口按字节核，
   * 对不上就不收（V-1213：视频任务落进一张参考图）。
   */
  | { kind: 'generated'; expectedKind: AssetKind }
)

function requireDesktopRuntime(feature: string): DesktopBridge {
  const desktop = getDesktopBridge()
  if (!desktop) throw new Error(`${feature} requires the Electron desktop runtime`)
  return desktop
}

/** 按每次 IPC 签发，不能拿同一文件重试会复用的缓存键或节点号作撤回地址。 */
async function sendLocalImport<T>(
  desktop: DesktopBridge,
  signal: AbortSignal | undefined,
  send: (address: { requestId?: string }) => Promise<T>,
): Promise<T> {
  if (!signal) return send({})
  signal.throwIfAborted()
  const cancelImport = desktop.assets.cancelImport
  if (!cancelImport) throw new Error('Local asset import cancellation is unavailable')
  const requestId = crypto.randomUUID()
  const cancel = () => {
    void cancelImport({ requestId }).catch(error => logRendererWarn('asset-import-cancel-failed', undefined, error))
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await send({ requestId })
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/** 仅渲染层识别的重选提示。原生路径仍可导入同一份文件。 */
export class LocalFileReselectionRequired extends AssetImportError {
  constructor() {
    super({ code: 'capability_execution_failed', reason: 'import-failed' })
    this.name = 'LocalFileReselectionRequired'
  }
}

export type LocalFileProgress = Pick<AssetLocalizationEvent, 'phase' | 'ratio' | 'durationSeconds' | 'previewUrl'>

export async function importWorkbenchLocalAssetFile(
  file: File,
  name: string | undefined,
  meta: UploadWorkbenchAssetMeta & {
    surface?: 'agent-composer'
    signal?: AbortSignal
    onProgress?: (event: LocalFileProgress) => void
  },
): Promise<WorkbenchAssetDto> {
  meta.assertCurrent()
  const desktop = requireDesktopRuntime('local asset import')
  const request = {
    projectId: meta.projectBinding.projectId,
    projectBinding: meta.projectBinding,
    fileName: name || file.name || 'asset',
    contentType: file.type || 'application/octet-stream',
    kind: 'upload' as const,
    ...(meta.surface ? { surface: meta.surface } : {}),
    // 导入进度广播的收件人：主进程按它把「已拷贝字节 / 总字节」回报给画布上那张卡。
    ownerNodeId: meta?.ownerNodeId || null,
  }
  let imported = await sendLocalImport(desktop, meta.signal, async address => {
    const onProgress = meta.onProgress
    let active = true
    const unsubscribe = !request.ownerNodeId && address.requestId && onProgress
      ? desktop.assets.onLocalizationStarted?.(event => {
          if (!active || meta.signal?.aborted || event.nodeId !== '' || event.projectId !== request.projectId ||
            event.requestId !== address.requestId || !event.phase) return
          onProgress(event)
        })
      : undefined
    try {
      return await desktop.assets.importNativeFile?.(file, { ...request, ...address })
    } finally {
      active = false
      unsubscribe?.()
    }
  })
  meta.assertCurrent()
  if (!imported) {
    meta.signal?.throwIfAborted()
    // 只有字节回退需要整份进内存。沿用整段缓冲预算，不能限制原生流式导入。
    if (file.size > BUFFERED_MEDIA_BYTE_CAP) throw new LocalFileReselectionRequired()
    const bytes = await file.arrayBuffer()
    meta.assertCurrent()
    imported = await sendLocalImport(desktop, meta.signal, address =>
      desktop.assets.importFile({ ...request, ...address, bytes }))
    meta.assertCurrent()
  }
  const asset = unwrapAssetImportResult(imported)
  if (asset.warning) reportCanvasFeedback(asset.warning, 'warning', {
    projectId: request.projectId, identity: `asset-import:${asset.id}`, reason: 'video-playback',
    ...(request.ownerNodeId ? { nodeIds: [request.ownerNodeId] } : {}),
  })
  return asset
}

export async function importWorkbenchRemoteAssetUrl(
  url: string,
  name: string | undefined,
  meta: UploadWorkbenchAssetMeta & { surface?: 'agent-composer' },
): Promise<WorkbenchAssetDto> {
  meta.assertCurrent()
  const desktop = requireDesktopRuntime('remote asset import')
  const imported = await desktop.assets.importRemoteUrl({
    projectId: meta.projectBinding.projectId,
    projectBinding: meta.projectBinding,
    url,
    ...(meta.surface ? { surface: meta.surface } : {}),
    kind: meta.kind || 'upload',
    ...(meta.kind === 'generated' ? { expectedKind: meta.expectedKind, linkOf: 'new-result' } : { expectedKind: null }),
    fileName: name,
    ownerNodeId: meta.ownerNodeId || null,
  })
  meta.assertCurrent()
  return unwrapAssetImportResult(imported) as WorkbenchAssetDto
}

export async function recoverImportedWorkbenchLocalAssetFile(_file: File): Promise<WorkbenchAssetDto | null> {
  return null
}
