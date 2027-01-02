import type { AssetLocalizationEvent } from '../../../electron/shared/assets/assetLocalizationEvent'
import { getDesktopBridge, type DesktopAssetDto, type DesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import { reportCanvasFeedback } from '../generationCanvas/components/canvasFeedback'
import type { TaskKind } from './taskApi'
import { notifyWorkspaceFilesChanged } from '../workspace/useWorkspaceFiles'
import type { AssetKind } from '../assets/assetTypes'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { AssetImportError, unwrapAssetImportResult } from '../../../electron/shared/contracts/assetImportResult'
import { formatMediaBytes } from '../../../electron/shared/contracts/mediaImportPolicy'
import i18n from '../../i18n'
import { PROVIDER_MEDIA_BYTE_CAP } from '../../../electron/shared/assets/providerMediaRetrievalBudget'
import { canvasPreviewFieldsFromReceipt, type CanvasPreviewFields } from '../../../electron/shared/canvas/canvasMediaPreview'

export type WorkbenchAssetDto = DesktopAssetDto

export function presentLowImportStorageNotice(projectId: string, freeBytes?: number): void {
  if (freeBytes === undefined || !Number.isSafeInteger(freeBytes) || freeBytes < 0) return
  reportCanvasFeedback(i18n.t('assetLibrary.importLowStorage', { free: formatMediaBytes(freeBytes) }), 'warning', {
    projectId, identity: 'import-low-storage', reason: 'low-storage',
  })
}

/** 从落盘资产 DTO 取可持久化 URL（nomi-local://）；无则空串。单一实现，别在各 adapter 各抄一份（P1）。 */
export function hostedAssetUrl(asset: WorkbenchAssetDto | null | undefined): string {
  return typeof asset?.data?.url === 'string' ? asset.data.url.trim() : ''
}

export function storedImportAssetUrl(asset: WorkbenchAssetDto | null | undefined, projectId: string): string {
  const url = hostedAssetUrl(asset)
  if (!asset?.id?.trim() || !/^nomi-local:\/\/asset\/[^/]+\/.+/.test(url)) return ''
  if (asset.projectId && (asset.projectId !== projectId || !url.startsWith(`nomi-local://asset/${encodeURIComponent(projectId)}/`))) return ''
  return url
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
  importAttemptId?: string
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
    ...(meta.importAttemptId ? { importAttemptId: meta.importAttemptId } : {}),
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
    if (file.size > PROVIDER_MEDIA_BYTE_CAP) throw new LocalFileReselectionRequired()
    const bytes = await file.arrayBuffer().catch((cause: unknown) => {
      meta.signal?.throwIfAborted()
      meta.assertCurrent()
      throw new AssetImportError({ code: 'capability_execution_failed', reason: 'source-unreadable' }, { cause })
    })
    meta.assertCurrent()
    imported = await sendLocalImport(desktop, meta.signal, address =>
      desktop.assets.importFile({ ...request, ...address, bytes }))
    meta.assertCurrent()
  }
  if (imported?.ok) {
    if (!storedImportAssetUrl(imported.asset, request.projectId)) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
    presentLowImportStorageNotice(request.projectId, imported.lowStorageFreeBytes)
  }
  const asset = unwrapAssetImportResult(imported)
  notifyWorkspaceFilesChanged()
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
  if (imported?.ok && !storedImportAssetUrl(imported.asset as WorkbenchAssetDto, meta.projectBinding.projectId)) {
    meta.assertCurrent()
    throw new AssetImportError({ code: 'capability_execution_failed', reason: 'import-failed' })
  }
  meta.assertCurrent()
  const asset = unwrapAssetImportResult(imported) as WorkbenchAssetDto
  notifyWorkspaceFilesChanged()
  return asset
}

export type InterruptedUpload = {
  nodeId: string
  fileName: string
  kind: 'image' | 'video'
  importAttemptId?: string
  sourceBytes?: number
  receiptId?: string
  sharedOriginal?: { nodeId: string; contentHash: string; url: string }
}

function matchesOriginal(row: WorkbenchAssetDto, claim: InterruptedUpload): boolean {
  const data = row.data
  if (data.originalRelativePath || data.kind !== 'upload') return false
  if (claim.importAttemptId) return data.ownerNodeId === claim.nodeId && data.importAttemptId === claim.importAttemptId &&
    (!claim.receiptId || claim.receiptId === row.id)
  // Older drops did not persist the attempt id. A receipt id on that very card is evidence,
  // a unique filename (even a free one) is not.
  return !data.importAttemptId && !!claim.receiptId && claim.receiptId === row.id &&
    (!data.ownerNodeId || data.ownerNodeId === claim.nodeId)
}

function isStoredUpload(asset: WorkbenchAssetDto, claim: InterruptedUpload): boolean {
  const { contentHash, contentType, relativePath, size } = asset.data
  return typeof size === 'number' && Number.isSafeInteger(size) && size > 0 &&
    typeof contentType === 'string' && contentType.startsWith(claim.kind + '/') &&
    typeof contentHash === 'string' && /^[a-f0-9]{64}$/.test(contentHash) &&
    typeof relativePath === 'string' && relativePath === 'assets/imported/sha256/' + contentHash + '/' + asset.name &&
    hostedAssetUrl(asset) === 'nomi-local://asset/' + encodeURIComponent(asset.projectId ?? '') + '/' + relativePath.split('/').map(encodeURIComponent).join('/')
}

// Read the catalogue once per interrupted batch. Only unambiguous candidates need a byte check.
export async function recoverImportedWorkbenchLocalAssetFile(
  projectId: string, claims: readonly InterruptedUpload[], used: ReadonlySet<string>, assertCurrent: () => void,
  assets: Pick<DesktopBridge['assets'], 'list' | 'missingFiles'> | undefined = getDesktopBridge()?.assets,
): Promise<Map<string, WorkbenchAssetDto>> {
  const recovered = new Map<string, WorkbenchAssetDto>()
  if (!claims.some((claim) => claim.importAttemptId || claim.receiptId) || !assets?.missingFiles) return recovered
  const rows: WorkbenchAssetDto[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  try {
    do {
      assertCurrent()
      const page: { items: WorkbenchAssetDto[]; cursor: string | null } = await assets.list({ projectId, kind: 'upload', limit: 500, cursor })
      for (const row of page.items) {
        if (row.projectId !== projectId || seen.has(row.id)) return recovered
        seen.add(row.id)
        rows.push(row)
      }
      const next = page.cursor
      if (next && !(Number(next) > Number(cursor))) return recovered
      cursor = next
    } while (cursor)
    assertCurrent()
    const pending = claims.flatMap((claim) => {
      const originals = rows.filter((row) => matchesOriginal(row, claim))
      if (originals.length !== 1) return []
      const original = originals[0]!
      if (!isStoredUpload(original, claim)) return []
      if ((claim.sharedOriginal || claim.sourceBytes != null) && original.data.size !== claim.sourceBytes) return []
      const copies = rows.filter((row) => row.data.originalRelativePath === original.data.relativePath)
      if (copies.length > 1 || (copies.length && claim.kind !== 'video')) return []
      const files = [original, ...copies]
      if (files.some((file) => !isStoredUpload(file, claim))) return []
      const shared = claim.sharedOriginal
      if (shared) {
        // The v1 proof names a completed sibling, never a playback derivative or another attempt.
        if (files.length !== 1 || original.data.ownerNodeId || claim.importAttemptId ||
            !shared.nodeId || shared.nodeId === claim.nodeId ||
            original.data.contentHash !== shared.contentHash || hostedAssetUrl(original) !== shared.url ||
            !used.has(original.id) || !used.has(shared.url)) return []
      } else if (files.some((file) => used.has(file.id) || used.has(hostedAssetUrl(file)))) return []
      return [{ claim, files }]
    })
    const urls = [...new Set(pending.flatMap(({ files }) => files.map(hostedAssetUrl)))]
    const invalid = new Set<string>()
    for (let offset = 0; offset < urls.length; offset += 500) {
      assertCurrent()
      const result = await assets.missingFiles({ urls: urls.slice(offset, offset + 500), verifyUploadContent: { projectId } })
      if (!Array.isArray(result)) return recovered
      for (const url of result) invalid.add(url)
    }
    assertCurrent()
    for (const candidate of pending) {
      const { claim, files } = candidate
      if (files.some((file) => invalid.has(hostedAssetUrl(file)))) continue
      // One receipt per card. Distinct cards can share bytes only through the same verified v1 sibling.
      const sibling = claim.sharedOriginal?.nodeId
      if (pending.some(other => other !== candidate && (
        other.claim.nodeId === claim.nodeId ||
        (other.files[0]?.id === files[0]?.id && (!sibling || sibling !== other.claim.sharedOriginal?.nodeId))
      ))) continue
      recovered.set(claim.nodeId, files[files.length - 1]!)
    }
  } catch {
    assertCurrent()
    // A catalogue or verification failure never proves that a file is usable.
  }
  return recovered
}
