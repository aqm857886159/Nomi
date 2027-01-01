import type { MediaImportRejection } from '../../../../electron/shared/contracts/mediaImportPolicy'
import pLimit from 'p-limit'
import i18n from '../../../i18n'

import {
  hostedAssetCanvasPreview,
  hostedAssetUrl,
  importWorkbenchLocalAssetFile,
  recoverImportedWorkbenchLocalAssetFile,
  type InterruptedUpload,
  type WorkbenchAssetDto,
} from '../../api/assetUploadApi'
import { isProjectImportCancellation, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { surfacePortFailure } from '../../../../electron/shared/surfacePortBinding'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { dropKindFromFile } from '../model/nodeAssetDrop'
import { readImagePixelSize, readVideoDurationSeconds, readVideoMetadata, type VideoMetadata } from '../../../media/videoDurationProbe'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { occupiedSize, type CardBox } from '../store/resolveInsertionPosition'
import { NODE_RENDER_SAFETY } from '../../../../electron/shared/canvas/canvasNodeLayout'
import { placementOrigin, type CanvasPlacementAnchor } from '../model/canvasPlacement'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { StorageCapacity } from '../../../../electron/shared/contracts/mediaImportPolicy'
import { IMPORT_CONCURRENCY, type MediaImportSkip } from '../../assets/uploadClassification'
import { preflightImport } from '../../assets/assetImportPreflight'
import { readStorageCapacitySnapshot } from '../../assets/storageCapacitySnapshot'
import { rememberImportNotice } from '../../assets/importFileNotice'
import { ensureAssetImportProgressBridge, useAssetImportProgressStore } from '../store/assetImportProgressStore'
import { computeMediaMetaPatch, readMediaDimensions } from '../nodes/nodeSizing'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { pushUndoSnapshot } from '../events/canvasPatchHistory'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { WorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { localProcessingError } from '../../observability/localProcessingError'
import { failedLocalImport, ownLocalImports, sharedLegacyOriginal } from '../model/localImportState'
import { AssetImportError, isAssetDecodeRejection } from '../../../../electron/shared/contracts/assetImportResult'
import type { ToastValidity } from '../../../ui/toast'
import type { DesktopAssetsSurface } from '../../../desktop/bridgeAssetsSurface'
import { mediaImportRejectionMessages } from '../../assets/mediaImportMessage'

const DATA_URL_FALLBACK_MAX_BYTES = 512 * 1024

type GenerationAssetImportItem = {
  node: GenerationCanvasNode
  file: File
  kind: 'image' | 'video'
}

export type GenerationAssetImportSkip = MediaImportSkip

export type GenerationAssetImportResult = {
  /** Project replacement is a handled cancellation, never an upload failure or fallback request. */
  cancelled?: true
  created: GenerationAssetImportItem[]
  /** `created` 里**真的导入成功**的节点 id（上传 / 落盘成功，含小图 data-url 兜底）。失败的卡留在画布上成 error（可重试），但不在这里——调用方据此决定要不要接线。 */
  succeededNodeIds: string[]
  skippedDuplicateCount: number
  /** 准入失败和打不开的手机照片不留新卡，普通解码失败保留可换文件的卡。 */
  rejected: GenerationAssetImportSkip[]
  /** 仅属于这批已确认打不开的文件，不能让提示跟到后续的导入尝试。 */
  decodeNotice?: ToastValidity
  /** 上传/落盘失败、最终落 error 态的数量（让调用方提示「N 张导入失败」）。 */
  failedCount: number
}

export type ImportImageFilesOptions = {
  /** 发起导入的那一刻（第一个 await 之前）捕获的原项目生命周期；必传，适配器不再现取当前项目。 */
  projectContext: ProjectExecutionContext
  basePosition: { x: number; y: number }
  categoryId?: string
  createObjectUrl?: (file: File) => string
  revokeObjectUrl?: (url: string) => void
  readImageDimensions?: (url: string) => Promise<ImageDimensions | null>
  /** 一次读出视频的时长和像素大小：摆之前要大小，存好以后要时长，同一个文件只开一次。 */
  readVideoMetadata?: (url: string) => Promise<Pick<VideoMetadata, 'durationSeconds' | 'dimensions'> | null>
  uploadFile?: typeof importWorkbenchLocalAssetFile
  recoverFile?: (file: File) => Promise<WorkbenchAssetDto | null>
  exactPosition?: boolean
  /**
   * basePosition 压在第一张卡的哪一点（比例）。不传 = 左上角。拖入传中心：卡的真实尺寸
   * （图片按像素比例）只有这里读完尺寸才知道，所以锚点在这里换算，不在调用方按默认尺寸猜。
   */
  anchor?: CanvasPlacementAnchor
  /** 磁盘余量（省一次 IPC 时可注入；不传则现取）。 */
  capacity?: StorageCapacity | null
  /**
   * 整次导入本来就是**一个撤销点**。调用方要把导入之后的动作（素材选择器上传后接线）并进同一步时传自己的事务号。
   */
  undoTxn?: string
}

/** 这笔写属于导入事务就压住撤销屏障；不属于就原样执行。 */
function inUndoTxn<T>(undoTxn: string | undefined, fn: () => T): T {
  return undoTxn ? withCanvasGestureContext({ source: 'user', txnId: undoTxn, suppressUndoBarriers: true }, fn) : fn()
}

type ImageDimensions = {
  width: number
  height: number
}

function isValidImageDimensions(value: ImageDimensions | null): value is ImageDimensions {
  return Boolean(
    value &&
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    value.width > 0 &&
    value.height > 0,
  )
}

/** 落点按可见卡面定位，节点足迹还要预留卡下方控件。尺寸和回执都取这一次量到的像素。 */
function initialMediaLayout(kind: 'image' | 'video', dimensions: ImageDimensions | null) {
  if (!isValidImageDimensions(dimensions)) return { visible: getGenerationNodeDefaultSize('asset') }
  const aspectRatio = dimensions.width / dimensions.height
  const width = aspectRatio >= 1.75 ? 420 : aspectRatio <= 0.72 ? 260 : 340
  const previewHeight = Math.min(520, Math.max(120, Math.round(width * (dimensions.height / dimensions.width))))
  return {
    visible: { width, height: previewHeight },
    size: { width, height: previewHeight + 188 },
    meta: {
      ...(computeMediaMetaPatch({ resultType: kind, meta: {}, width: dimensions.width, height: dimensions.height })?.meta || {}),
      previewHeight,
    },
  }
}

function layoutColumns(count: number): number {
  // 近似方阵：几张还是几十张都排成方块，不越排越长。一屏放不下时画布不自己动，由边缘提示说还有几张在外面。
  return Math.max(1, Math.ceil(Math.sqrt(count)))
}

/** 一批卡怎么排开的唯一一份：拖电脑文件、素材库、内置浏览器都问它。 */
export function layoutImportPositions(
  basePosition: { x: number; y: number },
  cards: readonly CardBox[],
): Array<{ x: number; y: number }> {
  const columns = layoutColumns(cards.length)
  const sizes = cards.map(occupiedSize)
  // 批量放进来的卡在通用间距之外再松 36，拖出来一眼分得开。
  const cellWidth = Math.max(...sizes.map((size) => size.width)) + NODE_RENDER_SAFETY + 36
  const cellHeight = Math.max(...sizes.map((size) => size.height)) + NODE_RENDER_SAFETY + 36
  return cards.map((_, index) => ({
    x: Math.round(basePosition.x + (index % columns) * cellWidth),
    y: Math.round(basePosition.y + Math.floor(index / columns) * cellHeight),
  }))
}

function deriveLabelFromFileName(fileName: string): string {
  const cleaned = String(fileName || '').replace(/\.[^.]+$/, '').trim()
  return cleaned || i18n.t('generationCommon.defaultTitles.referenceImage')
}

function readFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      if (result) resolve(result)
      else reject(new Error('failed to read image data url'))
    }
    reader.onerror = () => reject(new Error('failed to read image data url'))
    reader.readAsDataURL(file)
  })
}

type AssetUploadDeps = {
  target: 'placeholder' | 'existing'
  uploadFile: typeof importWorkbenchLocalAssetFile
  recoverFile?: ImportImageFilesOptions['recoverFile']
  probeVideoDuration: (url: string) => Promise<number | null>
}

// 上传失败（无 data-url 兜底）的 File 留存——供节点「重试导入」复用（C3：此前失败即死，只能删了重拖）。
// File 不可持久化故只活在内存，重启即清（重启后节点仍是 error 态，文案引导重新导入）。
const pendingRetryImports = new Map<string, { file: File; attempt: unknown; context: ProjectExecutionContext }>()

export function clearPendingRetryImports(): void {
  pendingRetryImports.clear()
}

function hostedPatch(node: GenerationCanvasNode, kind: 'image' | 'video', hosted: WorkbenchAssetDto, videoDuration?: number | null) {
  const nodeId = node.id
  const hostedUrl = hostedAssetUrl(hosted)
  const hostedResult = {
    id: `asset-${nodeId}-${hosted.id}`,
    type: kind,
    url: hostedUrl,
    // 落盘回执的预览两栏：4K 导入图/视频在画布上挂 ≤1024 预览或 poster，源留给编辑/导出；派生不出来就是明确的缺失事实。
    ...hostedAssetCanvasPreview(hosted, kind),
    assetId: hosted.id,
    raw: { asset: hosted },
    createdAt: Date.now(),
  }
  const currentMeta = node.meta ?? {}
  const hostedDimensions = readMediaDimensions(hosted?.data?.width, hosted?.data?.height)
  const hostedMediaMeta = hostedDimensions
    ? computeMediaMetaPatch({ resultType: kind, meta: currentMeta, ...hostedDimensions, durationSeconds: videoDuration || undefined })?.meta
    : undefined
  return {
    result: hostedResult, history: [hostedResult], status: 'success' as const,
    error: undefined, progress: undefined,
    meta: {
      ...(hostedMediaMeta || currentMeta),
      source: 'asset-upload', uploadStatus: 'uploaded', localOnly: false,
      retryableImport: false, interruptedImport: false, serverAssetId: hosted.id,
      ...(videoDuration && videoDuration > 0 ? { videoDuration } : {}),
    },
  }
}

function claimOf(node: GenerationCanvasNode): InterruptedUpload | null {
  const { fileName, importAttemptId, sourceBytes, sourceKind } = node.meta || {}
  if (typeof fileName !== 'string' || !fileName) return null
  const kind = sourceKind === 'image' || sourceKind === 'video' ? sourceKind : dropKindFromFile({ name: fileName })
  if (kind !== 'image' && kind !== 'video') return null
  // An inherited serverAssetId can refer to a prior upload. Only this card's own result
  // can provide a legacy receipt when there is no attempt id.
  const receiptId = node.result?.type === kind ? node.result.assetId : undefined
  return { nodeId: node.id, fileName, kind,
    ...(typeof receiptId === 'string' && receiptId ? { receiptId } : {}),
    ...(typeof importAttemptId === 'string' ? { importAttemptId } : {}),
    ...(typeof sourceBytes === 'number' ? { sourceBytes } : {}),
  }
}

async function attachLegacyReceipts(
  projectId: string, saved: WorkbenchProjectPayload, claims: InterruptedUpload[],
  nodes: readonly GenerationCanvasNode[], assertCurrent: () => void,
) {
  const cursor = saved.generationCanvasLastSeq
  const read = getDesktopBridge()?.events?.legacyUploadReceipts
  if (!cursor || !read || saved.pendingAssetDeletions?.length ||
      !claims.some(claim => !claim.importAttemptId && !claim.receiptId)) return
  const proofs = await read(projectId, cursor).catch(() => [])
  assertCurrent()
  for (const proof of proofs) {
    const claim = claims.find(item => item.nodeId === proof.nodeId)
    if (!claim || claim.importAttemptId || claim.receiptId || claim.kind !== proof.kind ||
        claim.fileName !== proof.fileName || claim.sourceBytes != null) continue
    const shared = sharedLegacyOriginal(projectId, saved.generationCanvas.nodes, nodes, proof)
    if (!shared) continue
    claim.receiptId = proof.assetId
    claim.sourceBytes = proof.size
    claim.sharedOriginal = shared
  }
}

/** Run after both snapshot and crash-log tail have settled, before the deletion sweep. */
export async function restoreInterruptedLocalImports(
  projectId: string, assertCurrent: () => void, assets?: Pick<DesktopAssetsSurface, 'list' | 'missingFiles'>,
  saved?: WorkbenchProjectPayload,
): Promise<void> {
  const store = useGenerationCanvasStore.getState()
  const waiting = store.nodes.filter((node) => node.meta?.interruptedImport === true &&
    node.meta.source === 'local-drop' && node.status === 'error' && !node.result?.url)
  if (!waiting.length) return
  const used = new Set<string>()
  const interrupted = new Set(waiting)
  for (const node of store.nodes) {
    if (interrupted.has(node)) continue
    for (const result of [node.result, ...(node.history ?? [])]) {
      if (result?.url) used.add(result.url)
      if (result?.assetId) used.add(result.assetId)
    }
    if (typeof node.meta?.serverAssetId === 'string') used.add(node.meta.serverAssetId)
  }
  const claims = waiting.flatMap((node) => claimOf(node) ?? [])
  if (saved) await attachLegacyReceipts(projectId, saved, claims, store.nodes, assertCurrent)
  const recovered = await recoverImportedWorkbenchLocalAssetFile(projectId, claims, used, assertCurrent, assets)
  assertCurrent()
  const current = useGenerationCanvasStore.getState()
  if (current.projectId !== projectId) return
  const restored = new Map<GenerationCanvasNode, GenerationCanvasNode>()
  for (const claim of claims) {
    const receipt = recovered.get(claim.nodeId)
    const node = current.nodes.find((item) => item.id === claim.nodeId)
    if (!receipt || !node || !interrupted.has(node)) continue
    const sibling = claim.sharedOriginal?.nodeId
    if (sibling && current.nodes.find(item => item.id === sibling) !== store.nodes.find(item => item.id === sibling)) continue
    restored.set(node, { ...node, ...hostedPatch(node, claim.kind, receipt) })
  }
  if (restored.size) current.applyEventTail([], restored)
}
async function uploadAndApplyAssetToNode(
  nodeId: string,
  file: File,
  kind: 'image' | 'video',
  deps: AssetUploadDeps,
  context: ProjectExecutionContext,
  undoTxn?: string,
): Promise<boolean | Extract<MediaImportRejection, { reason: 'decode-failed' | 'unreadable-photo' | 'no-disk-space' }>> {
  context.assertCurrent()
  const store = useGenerationCanvasStore.getState()
  ensureAssetImportProgressBridge()
  const initial = store.nodes.find((candidate) => candidate.id === nodeId)
  if (!initial) return false
  const importAttemptId = initial.meta?.importAttemptId
  const live = () => useGenerationCanvasStore.getState().nodes.find((node) =>
    node.id === nodeId && node.meta?.importAttemptId === importAttemptId && node.meta?.uploadStatus === 'uploading')
  try {
    let hosted: WorkbenchAssetDto | null
    try {
      hosted = await deps.uploadFile(file, deriveLabelFromFileName(file.name), {
        ownerNodeId: nodeId, projectBinding: context.binding, assertCurrent: context.assertCurrent,
        ...(typeof importAttemptId === 'string' ? { importAttemptId } : {}),
      })
    } catch (error) {
      context.assertCurrent()
      if (isAssetDecodeRejection(error) || (error instanceof AssetImportError && error.reason === 'unreadable-photo')) {
        const node = live()
        if (!node) return false
        const unreadable = error.reason === 'unreadable-photo'
        pendingRetryImports.delete(nodeId)
        inUndoTxn(undoTxn, () => {
          if (unreadable && deps.target === 'placeholder') store.deleteNode(nodeId)
          else store.updateNode(nodeId, failedLocalImport(node.meta))
        })
        return { reason: unreadable ? 'unreadable-photo' : 'decode-failed' }
      }
      if (error instanceof AssetImportError && error.reason === 'no-disk-space') {
        const node = live()
        if (!node) return false
        const rejection = { reason: 'no-disk-space' as const, waitingForImports: error.waitingForImports, ...error.diskSpace } as Extract<MediaImportRejection, { reason: 'no-disk-space' }>
        const [message] = mediaImportRejectionMessages([{ fileName: file.name, rejection }])
        pendingRetryImports.set(nodeId, { file, attempt: importAttemptId, context })
        inUndoTxn(undoTxn, () => store.updateNode(nodeId, { ...failedLocalImport(node.meta), error: localProcessingError(message) }))
        return rejection
      }
      if (surfacePortFailure(error).code !== 'capability_execution_failed') throw error
      const claim = claimOf(initial)
      hosted = deps.recoverFile ? await deps.recoverFile(file) : claim
        ? (await recoverImportedWorkbenchLocalAssetFile(context.binding.projectId, [claim], new Set(), context.assertCurrent)).get(nodeId) ?? null
        : null
    }
    context.assertCurrent()
    const hostedUrl = hostedAssetUrl(hosted)
    if (hosted && hostedUrl) {
      const duration = kind === 'video' ? await deps.probeVideoDuration(hostedUrl).catch(() => null) : null
      context.assertCurrent()
      const node = live()
      if (!node) return false
      pendingRetryImports.delete(nodeId)
      inUndoTxn(undoTxn, () => store.updateNode(nodeId, hostedPatch(node, kind, hosted, duration)))
      if (kind === 'video') rememberImportNotice(hosted, context)
      return true
    }
    // Keep the existing small-image fallback for storage failures only. Decode refusals have already returned.
    const url = kind === 'image' && file.size <= DATA_URL_FALLBACK_MAX_BYTES
      ? await readFileDataUrl(file).catch(() => null) : null
    context.assertCurrent()
    const node = live()
    if (!node) return false
    if (url) {
      const result = { id: 'local-' + nodeId + '-' + Date.now(), type: 'image' as const, url, previewState: 'missing' as const, createdAt: Date.now() }
      pendingRetryImports.delete(nodeId)
      inUndoTxn(undoTxn, () => store.updateNode(nodeId, {
        result, history: [result], status: 'success', error: undefined,
        meta: { ...node.meta, uploadStatus: 'local-only', localOnly: true, persistable: true, retryableImport: false, interruptedImport: false },
      }))
      return true
    }
    pendingRetryImports.set(nodeId, { file, attempt: importAttemptId, context })
    inUndoTxn(undoTxn, () => store.updateNode(nodeId, failedLocalImport(node.meta)))
    return false
  } finally {
    if (!context.signal.aborted) useAssetImportProgressStore.getState().clear(nodeId)
  }
}

type Replacement = {
  context: ProjectExecutionContext
  file: File
  uploadFile?: typeof importWorkbenchLocalAssetFile
  reportFeedback?: (message: string) => void
}

export function hasRetainedLocalAssetImport(node: GenerationCanvasNode): boolean {
  const pending = pendingRetryImports.get(node.id)
  return !!pending && !pending.context.signal.aborted && pending.attempt === node.meta?.importAttemptId
}

export async function retryLocalAssetImport(
  nodeId: string, replacement?: Replacement, reportFeedback = replacement?.reportFeedback,
): Promise<boolean> {
  const pending = replacement ?? pendingRetryImports.get(nodeId)
  if (!pending) return false
  const { file, context } = pending
  try {
    context.assertCurrent()
    const store = useGenerationCanvasStore.getState()
    const original = store.nodes.find((node) => node.id === nodeId)
    if (!original?.meta?.retryableImport || original.status !== 'error') return false
    if ('attempt' in pending && pending.attempt !== original.meta.importAttemptId) return false
    const capacity = await readStorageCapacitySnapshot(context.binding.projectId)
    context.assertCurrent()
    if (useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId) !== original) return false
    const admitted = await preflightImport('generation-canvas', [file], context.binding.projectId, capacity)
    context.assertCurrent()
    if (useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId) !== original) return false
    if (!admitted.files.length) {
      for (const message of mediaImportRejectionMessages(admitted.rejected)) reportFeedback?.(message)
      return false
    }
    const kind = dropKindFromFile(file) === 'video' ? 'video' : 'image'
    const txn = 'asset-replace-' + crypto.randomUUID()
    pushUndoSnapshot()
    inUndoTxn(txn, () => store.updateNode(nodeId, {
      status: 'idle', error: undefined, progress: undefined,
      ...(original.title === original.meta?.fileName ? { title: file.name } : {}),
      meta: { ...original.meta, ...localImportMeta(file, kind), retryableImport: false, interruptedImport: false },
    }))
    const current = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
    if (!current) return false
    const release = ownLocalImports([current], context.signal)
    try {
      const outcome = await uploadAndApplyAssetToNode(nodeId, file, kind, {
        target: 'existing', uploadFile: replacement?.uploadFile ?? importWorkbenchLocalAssetFile, probeVideoDuration: readVideoDurationSeconds,
      }, context, txn)
      if (typeof outcome === 'object') {
        // 换文件时原卡是用户的，只报错，保留原位置和连线。
        for (const message of mediaImportRejectionMessages([{ fileName: file.name, rejection: outcome }])) {
          reportFeedback?.(message)
        }
      }
      return outcome === true
    } finally { release() }
  } catch (error) {
    if (!context.signal.aborted && !isProjectImportCancellation(error)) throw error
    return false
  }
}

function localImportMeta(file: File, kind: 'image' | 'video') {
  return { source: 'local-drop', fileName: file.name, sourceKind: kind, sourceBytes: file.size,
    uploadStatus: 'uploading', importAttemptId: crypto.randomUUID() }
}

export { isProjectImportCancellation }

export async function importLocalMediaFilesToGenerationCanvas(
  inputFiles: File[],
  options: ImportImageFilesOptions,
): Promise<GenerationAssetImportResult> {
  const context = options.projectContext
  try {
    context.assertCurrent()
    return await importFilesInProject(inputFiles, options, context)
  } catch (error) {
    if (!context.signal.aborted && !isProjectImportCancellation(error)) throw error
    return { cancelled: true, created: [], succeededNodeIds: [], skippedDuplicateCount: 0, rejected: [], failedCount: 0 }
  }
}

/** 只保留项目寿命和失败卡的导入轮次，提示不持有文件、URL 或整个导入批次。 */
function decodeNotice(signal: AbortSignal, attempts: ReadonlyMap<string, string>): ToastValidity {
  return {
    isValid: () => {
      if (signal.aborted) return false
      let remaining = attempts.size
      for (const node of useGenerationCanvasStore.getState().nodes) {
        const attempt = attempts.get(node.id)
        if (!attempt) continue
        if (node.meta?.importAttemptId !== attempt || node.meta?.uploadStatus !== 'failed' || node.status !== 'error') return false
        if (--remaining === 0) return true
      }
      return false
    },
    subscribe: (recheck) => {
      const stop = useGenerationCanvasStore.subscribe((state, previous) => {
        if (state.nodes !== previous.nodes) recheck()
      })
      signal.addEventListener('abort', recheck)
      return () => {
        signal.removeEventListener('abort', recheck)
        stop()
      }
    },
  }
}

async function importFilesInProject(
  inputFiles: File[],
  options: ImportImageFilesOptions,
  context: ProjectExecutionContext,
): Promise<GenerationAssetImportResult> {
  const createObjectUrl = options.createObjectUrl ?? ((file: File) => URL.createObjectURL(file))
  const revokeObjectUrl = options.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url))
  const readImageDimensions = options.readImageDimensions ?? readImagePixelSize
  const readVideo = options.readVideoMetadata ?? readVideoMetadata
  const capacity = options.capacity !== undefined ? options.capacity : await readStorageCapacitySnapshot(context.binding.projectId)
  context.assertCurrent()
  const { files: accepted, ...admission } = await preflightImport('generation-canvas', inputFiles, context.binding.projectId, capacity)
  context.assertCurrent()
  if (!accepted.length) return { ...admission, created: [], succeededNodeIds: [], failedCount: 0 }

  const limit = pLimit(IMPORT_CONCURRENCY)
  const prepared = await Promise.all(accepted.map((file) => limit(async () => {
    // 排队期间项目可能已经换掉：换掉了就不再开始。
    context.assertCurrent()
    const kind = dropKindFromFile(file) === 'video' ? 'video' as const : 'image' as const
    // 摆之前先读大小：卡一出现就按真实占位排开，不等节点渲染时回填。读不出按默认大小摆，文件照进。
    const objectUrl = createObjectUrl(file)
    let dimensions: ImageDimensions | null
    let durationSeconds: number | null = null
    try {
      if (kind === 'image') dimensions = await readImageDimensions(objectUrl)
      else {
        const video = await readVideo(objectUrl).catch(() => null)
        dimensions = video?.dimensions ?? null
        durationSeconds = video?.durationSeconds ?? null
      }
    } finally { revokeObjectUrl(objectUrl) }
    context.assertCurrent()
    return { file, kind, durationSeconds, ...initialMediaLayout(kind, dimensions) }
  })))
  context.assertCurrent()
  const positions = layoutImportPositions(
    options.anchor
      ? placementOrigin({ point: options.basePosition, anchor: options.anchor }, prepared[0]!.visible)
      : options.basePosition,
    // iPhone 照片进来之前量不出多大：按竖拍的位置留，几张一起放进来不叠。
    prepared.map(({ kind, size, meta }) => ({
      kind: 'asset' as const,
      size: size ?? (kind === 'image' ? initialMediaLayout('image', { width: 3, height: 4 }).size : undefined),
      meta,
    })),
  )

  // 一个撤销点：建第一张卡之前打一个屏障，之后这次导入的每一笔写都压住自己的屏障。
  const undoTxn = options.undoTxn ?? `asset-import-${crypto.randomUUID()}`
  pushUndoSnapshot()
  // 一次发布完整占位。工厂默认 idle，文件导入进度只由 uploadStatus 表达。
  const inputs = prepared.map(({ file, kind, size, meta }, index) => ({
    kind: 'asset' as const,
    title: file.name || i18n.t(kind === 'video'
      ? 'generationCommon.defaultTitles.referenceVideo'
      : 'generationCommon.defaultTitles.referenceImage'),
    position: positions[index],
    categoryId: options.categoryId,
    exactPosition: options.exactPosition,
    size,
    meta: {
      ...localImportMeta(file, kind),
      ...meta,
    },
  }))
  context.assertCurrent()
  const nodes = inUndoTxn(undoTxn, () => useGenerationCanvasStore.getState().addNodes(inputs))
  context.assertCurrent()
  const created = prepared.map(({ file, kind }, index) => ({ node: nodes[index]!, file, kind }))
  // 整批选中（单张本来就选中着）：落点不避让原有卡片，创作者抓一张就能把这批整个挪开。
  useGenerationCanvasStore.getState().selectNodes(nodes.map(node => node.id))

  const deps: AssetUploadDeps = {
    target: 'placeholder',
    // 摆之前没读出时长的，存好以后对项目里那份再问一次。
    probeVideoDuration: async (url) => (await readVideo(url))?.durationSeconds ?? null,
    uploadFile: options.uploadFile ?? importWorkbenchLocalAssetFile,
    recoverFile: options.recoverFile,
  }
  const release = ownLocalImports(nodes, context.signal)
  try {
    const uploaded = await Promise.all(created.map(({ node, file, kind }, index) => {
      const known = prepared[index]!.durationSeconds
      const own = known ? { ...deps, probeVideoDuration: async () => known } : deps
      return limit(() => uploadAndApplyAssetToNode(node.id, file, kind, own, context, undoTxn))
    }))
    context.assertCurrent()
    const succeededNodeIds = nodes.filter((_, index) => uploaded[index] === true).map(node => node.id)
    const rejected = [...admission.rejected]
    const failures = new Map<string, string>()
    uploaded.forEach((outcome, index) => {
      if (typeof outcome !== 'object') return
      const { node, file } = created[index]!
      rejected.push({ fileName: file.name, rejection: outcome })
      const attempt = node.meta?.importAttemptId
      if (outcome.reason === 'decode-failed' && typeof attempt === 'string') failures.set(node.id, attempt)
    })
    return {
      ...admission, rejected, created: created.filter((_, index) => {
        const outcome = uploaded[index]
        return typeof outcome !== 'object' || outcome.reason === 'no-disk-space'
      }),
      succeededNodeIds, failedCount: uploaded.filter((outcome) => outcome === false).length,
      ...(failures.size ? { decodeNotice: decodeNotice(context.signal, failures) } : {}),
    }
  } finally { release() }
}
