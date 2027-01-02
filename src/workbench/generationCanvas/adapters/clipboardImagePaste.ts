import { reportCanvasFeedback } from '../components/canvasFeedback'
import { mediaImportFailureMessage, mediaImportRejectionMessages } from '../../assets/mediaImportMessage'
import type { GenerationAssetImportSkip } from './assetImportAdapter'
import {
  hostedAssetUrl,
  importWorkbenchLocalAssetFile,
  importWorkbenchRemoteAssetUrl,
  storedImportAssetUrl,
  type WorkbenchAssetDto,
} from '../../api/assetUploadApi'
import { dataUrlToFile } from './persistNodeImage'
import {
  importLocalMediaFilesToGenerationCanvas,
  isProjectImportCancellation,
  retainCanvasImport,
  type GenerationAssetImportResult,
  type ImportImageFilesOptions,
} from './assetImportAdapter'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import i18n from '../../../i18n'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { surfacePortFailure } from '../../../../electron/shared/surfacePortBinding'
import { placementOrigin, type CanvasPlacementAnchor } from '../model/canvasPlacement'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { failedLocalImport } from '../model/localImportState'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { isWebPageContentType } from '../../../../electron/shared/contracts/mediaImportPolicy'

const IMAGE_URL_EXTENSION = /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)(?:[?#].*)?$/i
const VIDEO_URL_EXTENSION = /\.(?:mp4|m4v|mov|webm|ogv|ogg|avi)(?:[?#].*)?$/i
const MIME_EXTENSION: Record<string, string> = {
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-m4v': 'm4v',
  'video/x-msvideo': 'avi',
}

type ClipboardTextSource = 'html' | 'uri-list' | 'plain'
type ClipboardMediaKind = 'image' | 'video'

type ClipboardMediaUrlCandidate = {
  url: string
  kind: ClipboardMediaKind | null
  trustAsMedia: boolean
  source: ClipboardTextSource
}

export type ClipboardMediaPasteOptions = {
  /** 粘贴事件那一刻签发的原项目生命周期（必传）：转换、远程下载、落盘、落节点都只认它。 */
  projectContext: ProjectExecutionContext
  basePosition: { x: number; y: number }
  /** basePosition 压在新卡的哪一点（比例）。不传 = 左上角。键盘粘贴传中心（model/canvasPlacement.ts）。 */
  anchor?: CanvasPlacementAnchor
  categoryId?: string
  clipboardData?: DataTransfer | null
  fetchMedia?: typeof fetch
  fetchImage?: typeof fetch
  importRemoteUrl?: (url: string, fileName: string) => Promise<WorkbenchAssetDto | null>
  importOptions?: Partial<Omit<ImportImageFilesOptions, 'projectContext'>>
}

export type ClipboardMediaPasteResult = {
  handled: boolean
  importedCount: number
  failedCount: number
  /** 被准入闸挡下的文件（类型不对 / 硬上限 / 磁盘装不下），带数字。 */
  rejected: GenerationAssetImportSkip[]
  decodeNotice?: GenerationAssetImportResult['decodeNotice']
  usedExternalUrl: boolean
}

function emptyResult(handled = false): ClipboardMediaPasteResult {
  return {
    handled,
    importedCount: 0,
    failedCount: 0,
    rejected: [],
    usedExternalUrl: false,
  }
}

function fileKey(file: File): string {
  return [file.name || '', file.type || '', file.size || 0, file.lastModified || 0].join('|')
}

function mediaKindFromMime(type: string | undefined | null): ClipboardMediaKind | null {
  if (!type) return null
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  return null
}

function isMediaFile(file: File | null | undefined): file is File {
  return Boolean(file && mediaKindFromMime(file.type))
}

export function extractClipboardMediaFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return []
  const files: File[] = []
  const seen = new Set<string>()
  const add = (file: File | null | undefined) => {
    if (!isMediaFile(file)) return
    const key = fileKey(file)
    if (seen.has(key)) return
    seen.add(key)
    files.push(file)
  }
  Array.from(data.files || []).forEach(add)
  Array.from(data.items || []).forEach((item) => {
    if (item.kind !== 'file' || !mediaKindFromMime(item.type)) return
    add(item.getAsFile())
  })
  return files
}

function decodeHtmlAttribute(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function readAttribute(tag: string, attribute: string): string {
  const match = new RegExp(`${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return decodeHtmlAttribute((match?.[1] || match?.[2] || match?.[3] || '').trim())
}

function firstSrcsetUrl(srcset: string): string {
  const first = srcset.split(',').map((item) => item.trim()).find(Boolean) || ''
  return first.split(/\s+/)[0] || ''
}

function normalizeClipboardUrl(value: string): string {
  return value.trim().replace(/^["'<(]+|[>"')]+$/g, '')
}

function isDataImageUrl(url: string): boolean {
  return /^data:image\//i.test(url)
}

function isDataMediaUrl(url: string): boolean {
  return /^data:(?:image|video)\//i.test(url)
}

function isRemoteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

function isFileUrl(url: string): boolean {
  return /^file:\/\//i.test(url)
}

function mediaKindFromUrl(url: string): ClipboardMediaKind | null {
  if (isDataImageUrl(url) || IMAGE_URL_EXTENSION.test(url)) return 'image'
  if (/^data:video\//i.test(url) || VIDEO_URL_EXTENSION.test(url)) return 'video'
  return null
}

function isDirectDisplayMediaUrl(url: string): boolean {
  return (
    isDataMediaUrl(url) ||
    ((/^nomi-local:\/\//i.test(url) || isRemoteUrl(url) || isFileUrl(url)) && Boolean(mediaKindFromUrl(url)))
  )
}

function isSupportedClipboardMediaUrl(url: string): boolean {
  return isDataMediaUrl(url) || /^nomi-local:\/\//i.test(url) || isRemoteUrl(url) || isFileUrl(url)
}

function extractHtmlMediaCandidate(html: string): Pick<ClipboardMediaUrlCandidate, 'kind' | 'url'> | null {
  const imgTags = html.match(/<img\b[^>]*>/gi) || []
  for (const tag of imgTags) {
    const src = normalizeClipboardUrl(readAttribute(tag, 'src'))
    if (src) return { kind: 'image', url: src }
    const srcset = firstSrcsetUrl(readAttribute(tag, 'srcset'))
    if (srcset) return { kind: 'image', url: normalizeClipboardUrl(srcset) }
  }

  const videoTags = html.match(/<video\b[^>]*>/gi) || []
  for (const tag of videoTags) {
    const src = normalizeClipboardUrl(readAttribute(tag, 'src'))
    if (src) return { kind: 'video', url: src }
  }

  const sourceTags = html.match(/<source\b[^>]*>/gi) || []
  for (const tag of sourceTags) {
    const src = normalizeClipboardUrl(readAttribute(tag, 'src'))
    if (!src) continue
    const type = readAttribute(tag, 'type').toLowerCase()
    const kind = mediaKindFromMime(type) || mediaKindFromUrl(src)
    if (kind) return { kind, url: src }
  }

  return null
}

function firstUriListUrl(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#')) || ''
}

export function extractClipboardMediaUrl(data: DataTransfer | null | undefined): ClipboardMediaUrlCandidate | null {
  if (!data) return null
  const htmlCandidate = extractHtmlMediaCandidate(data.getData('text/html') || '')
  const htmlUrl = normalizeClipboardUrl(htmlCandidate?.url || '')
  if (htmlUrl && htmlCandidate && isSupportedClipboardMediaUrl(htmlUrl)) {
    return { url: htmlUrl, kind: htmlCandidate.kind, trustAsMedia: true, source: 'html' }
  }

  const uriListUrl = normalizeClipboardUrl(firstUriListUrl(data.getData('text/uri-list') || ''))
  if (uriListUrl && isDirectDisplayMediaUrl(uriListUrl)) {
    return { url: uriListUrl, kind: mediaKindFromUrl(uriListUrl), trustAsMedia: true, source: 'uri-list' }
  }

  const plainUrl = normalizeClipboardUrl((data.getData('text/plain') || '').split(/\s+/)[0] || '')
  if (!plainUrl) return null
  const kind = mediaKindFromUrl(plainUrl)
  const trustAsMedia = isDirectDisplayMediaUrl(plainUrl)
  if (trustAsMedia || isRemoteUrl(plainUrl)) return { url: plainUrl, kind, trustAsMedia, source: 'plain' }
  return null
}

function extensionForMime(type: string): string {
  return MIME_EXTENSION[type.toLowerCase()] || 'bin'
}

function fallbackMimeForKind(kind: ClipboardMediaKind | null): string {
  if (kind === 'video') return 'video/mp4'
  if (kind === 'image') return 'image/png'
  return 'application/octet-stream'
}

function contentTypeFromDataUrl(url: string): string {
  return (/^data:([^;,]*?)(?:;base64)?,/i.exec(url)?.[1] || '').toLowerCase()
}

function fileNameFromMediaUrl(url: string, type: string, fallbackKind: ClipboardMediaKind | null = null): string {
  try {
    const parsed = new URL(url)
    const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '')
    const clean = segment.replace(/[?#].*$/, '').trim()
    if (clean && /\.[a-z0-9]{2,5}$/i.test(clean)) return clean
  } catch {
    /* fall through */
  }
  const kind = mediaKindFromMime(type) || fallbackKind
  const label = kind || 'media'
  return `clipboard-${label}.${extensionForMime(type)}`
}

async function mediaUrlToFile(
  url: string,
  fetchMedia: typeof fetch,
  fallbackKind: ClipboardMediaKind | null,
): Promise<File | null> {
  if (isDataMediaUrl(url)) {
    const type = contentTypeFromDataUrl(url) || fallbackMimeForKind(fallbackKind)
    const kind = mediaKindFromMime(type) || fallbackKind || mediaKindFromUrl(url)
    if (!kind) return null
    return dataUrlToFile(url, fileNameFromMediaUrl(url, type, kind))
  }
  if (!isRemoteUrl(url)) return null
  const response = await fetchMedia(url)
  if (!response.ok) return null
  if (isWebPageContentType(response.headers.get('content-type'))) {
    throw new AssetImportError({ code: 'capability_execution_failed', reason: 'unsupported-kind' })
  }
  const blob = await response.blob()
  const type = blob.type || response.headers.get('content-type') || ''
  const kind = mediaKindFromMime(type) || fallbackKind
  if (!kind) return null
  return new File([blob], fileNameFromMediaUrl(url, type || fallbackMimeForKind(kind), kind), { type: type || fallbackMimeForKind(kind) })
}

async function importRemoteMediaUrl(
  url: string,
  options: ClipboardMediaPasteOptions,
  fallbackKind: ClipboardMediaKind | null,
): Promise<WorkbenchAssetDto | null> {
  if (!isRemoteUrl(url)) return null
  const kind = mediaKindFromUrl(url) || fallbackKind
  const fileName = fileNameFromMediaUrl(url, fallbackMimeForKind(kind), kind)
  const importRemoteUrl = options.importRemoteUrl ?? ((remoteUrl: string, name: string) =>
    importWorkbenchRemoteAssetUrl(remoteUrl, name, {
      projectBinding: options.projectContext.binding,
      assertCurrent: options.projectContext.assertCurrent,
    }))
  options.projectContext.assertCurrent()
  return importRemoteUrl(url, fileName)
}

function resultFromImport(result: GenerationAssetImportResult): ClipboardMediaPasteResult {
  return {
    handled: true,
    importedCount: result.succeededNodeIds.length,
    failedCount: result.failedCount,
    rejected: result.rejected,
    ...(result.decodeNotice ? { decodeNotice: result.decodeNotice } : {}),
    usedExternalUrl: false,
  }
}

async function importMediaFiles(files: File[], options: ClipboardMediaPasteOptions): Promise<ClipboardMediaPasteResult> {
  options.projectContext.assertCurrent()
  const result = await importLocalMediaFilesToGenerationCanvas(files, {
    basePosition: options.basePosition,
    categoryId: options.categoryId,
    anchor: options.anchor,
    ...options.importOptions,
    projectContext: options.projectContext,
    exactPosition: options.importOptions?.exactPosition ?? true,
  })
  return resultFromImport(result)
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '').replace(/\.[^.]+$/, '')
    return segment.trim() || parsed.hostname || i18n.t('generationCommon.defaultTitles.webMedia')
  } catch {
    return i18n.t('generationCommon.defaultTitles.webMedia')
  }
}

function kindFromAsset(asset: WorkbenchAssetDto | null | undefined, url: string, fallback: ClipboardMediaKind | null): ClipboardMediaKind | null {
  const contentType = typeof asset?.data?.contentType === 'string' ? asset.data.contentType : ''
  return mediaKindFromMime(contentType) || mediaKindFromUrl(url) || mediaKindFromUrl(hostedAssetUrl(asset)) || fallback
}

function createClipboardMediaNodeShell(input: {
  options: ClipboardMediaPasteOptions
  titleUrl: string
}): string {
  const { options, titleUrl } = input
  const store = useGenerationCanvasStore.getState()
  // 链接媒体下载前只有默认卡面尺寸可用；锚点按它换算（与拖入的非系统文件来源同一残留，见结构评审）。
  const origin = options.anchor
    ? placementOrigin({ point: options.basePosition, anchor: options.anchor }, getGenerationNodeDefaultSize('asset'))
    : options.basePosition
  const node = store.addNode({
    kind: 'asset',
    title: titleFromUrl(titleUrl),
    prompt: '',
    position: { x: Math.round(origin.x), y: Math.round(origin.y) },
    categoryId: options.categoryId,
    exactPosition: true,
  })
  return node.id
}

function updateClipboardMediaNodeSuccess(input: {
  nodeId: string
  kind: ClipboardMediaKind
  url: string
  providerUrl?: string
  asset?: WorkbenchAssetDto | null
  usedExternalUrl: boolean
}): void {
  const { asset, kind, nodeId, providerUrl, url, usedExternalUrl } = input
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((candidate) => candidate.id === nodeId)
  const result = {
    id: `clipboard-url-${nodeId}-${Date.now()}`,
    type: kind,
    url,
    providerUrl,
    assetId: asset?.id,
    raw: asset ? { asset } : undefined,
    createdAt: Date.now(),
  }
  store.updateNode(nodeId, {
    error: undefined,
    progress: undefined,
    result,
    history: [result],
    status: 'success',
    meta: {
      ...(node?.meta || {}),
      source: 'clipboard-url',
      uploadStatus: usedExternalUrl ? 'external-url' : 'uploaded',
      localOnly: false,
      ...(asset?.data?.contentType ? { contentType: asset.data.contentType } : {}),
    },
  })
}

function createClipboardMediaNode(input: {
  kind: ClipboardMediaKind
  url: string
  options: ClipboardMediaPasteOptions
  providerUrl?: string
  asset?: WorkbenchAssetDto | null
  usedExternalUrl: boolean
}): ClipboardMediaPasteResult {
  const { options, providerUrl, url } = input
  const nodeId = createClipboardMediaNodeShell({ options, titleUrl: providerUrl || url })
  updateClipboardMediaNodeSuccess({ ...input, nodeId })
  return { ...emptyResult(true), usedExternalUrl: input.usedExternalUrl }
}

function startClipboardMediaAttempt(nodeId: string, candidate: ClipboardMediaUrlCandidate): string {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((item) => item.id === nodeId)
  const attempt = crypto.randomUUID()
  store.updateNode(nodeId, {
    error: undefined,
    progress: {
      report: { phase: 'clipboard-import', message: i18n.t('generationCommon.clipboard.downloading'), updatedAt: Date.now() },
      updatedAt: Date.now(),
    },
    status: 'running',
    meta: {
      ...(node?.meta || {}),
      source: 'clipboard-url',
      sourceUrl: candidate.url,
      fileName: fileNameFromMediaUrl(candidate.url, fallbackMimeForKind(candidate.kind), candidate.kind),
      importAttemptId: attempt,
      uploadStatus: 'uploading',
      retryableImport: false,
      localOnly: false,
    },
  })
  return attempt
}

function createExternalMediaUrlNode(candidate: ClipboardMediaUrlCandidate, options: ClipboardMediaPasteOptions): ClipboardMediaPasteResult {
  const kind = candidate.kind
  if (!kind) return emptyResult(false)
  return createClipboardMediaNode({
    kind,
    url: candidate.url,
    options,
    providerUrl: isRemoteUrl(candidate.url) ? candidate.url : undefined,
    usedExternalUrl: true,
  })
}

async function uploadFetchedMediaFileToNode(
  nodeId: string,
  file: File,
  candidate: ClipboardMediaUrlCandidate,
  options: ClipboardMediaPasteOptions,
  attempt: string,
  stillCurrent: () => boolean,
): Promise<boolean> {
  options.projectContext.assertCurrent()
  const kind = mediaKindFromMime(file.type) || candidate.kind || mediaKindFromUrl(file.name)
  if (!kind) return false
  const uploadFile = options.importOptions?.uploadFile ?? importWorkbenchLocalAssetFile
  let asset: WorkbenchAssetDto | null
  try {
    asset = await uploadFile(file, file.name || titleFromUrl(candidate.url), {
      ownerNodeId: nodeId,
      importAttemptId: attempt,
      projectBinding: options.projectContext.binding, assertCurrent: options.projectContext.assertCurrent,
    })
  } catch (error) {
    options.projectContext.assertCurrent()
    if (surfacePortFailure(error).code !== 'capability_execution_failed' || mediaImportFailureMessage(error, file.name)) throw error
    asset = await options.importOptions?.recoverFile?.(file) ?? null
    if (!storedImportAssetUrl(asset, options.projectContext.binding.projectId)) throw error
  }
  if (!stillCurrent()) return false
  const localUrl = storedImportAssetUrl(asset, options.projectContext.binding.projectId)
  if (!localUrl) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'media-write-failed' })
  updateClipboardMediaNodeSuccess({
    nodeId,
    kind,
    url: localUrl,
    providerUrl: candidate.url,
    asset,
    usedExternalUrl: false,
  })
  return true
}

async function pasteRemoteClipboardMediaUrl(
  candidate: ClipboardMediaUrlCandidate,
  options: ClipboardMediaPasteOptions,
  existingNodeId?: string,
): Promise<ClipboardMediaPasteResult> {
  const context = options.projectContext
  context.assertCurrent()
  const nodeId = existingNodeId ?? createClipboardMediaNodeShell({ options, titleUrl: candidate.url })
  const attempt = startClipboardMediaAttempt(nodeId, candidate)
  const live = () => {
    context.assertCurrent()
    return useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId && node.status === 'running' &&
      node.meta?.importAttemptId === attempt && node.meta.sourceUrl === candidate.url)
  }
  const fail = (message: string, file?: File) => {
    const node = live()
    if (!node) return emptyResult(true)
    retainCanvasImport(nodeId, attempt, context, file ? { file } : {
      retryUrl: async () => (await pasteRemoteClipboardMediaUrl(candidate, options, nodeId)).importedCount === 1,
    })
    const patch = failedLocalImport({ ...node.meta, ...(file ? { fileName: file.name } : {}) }, false, message)
    useGenerationCanvasStore.getState().updateNode(nodeId, patch)
    return { ...emptyResult(true), failedCount: 1 }
  }
  const rejectedWebPage = (error: unknown) => error instanceof AssetImportError && error.reason === 'unsupported-kind'
  const webPageMessage = () => i18n.t('generationCommon.clipboard.webPageIsNotMedia')
  try {
    const asset = await importRemoteMediaUrl(candidate.url, options, candidate.kind)
    if (!live()) return emptyResult(true)
    if (isWebPageContentType(typeof asset?.data?.contentType === 'string' ? asset.data.contentType : undefined)) return fail(webPageMessage())
    const localUrl = storedImportAssetUrl(asset, context.binding.projectId)
    const kind = kindFromAsset(asset, candidate.url, candidate.kind)
    if (localUrl && kind) {
      updateClipboardMediaNodeSuccess({
        nodeId,
        kind,
        url: localUrl,
        providerUrl: candidate.url,
        asset,
        usedExternalUrl: false,
      })
      return { ...emptyResult(true), importedCount: 1 }
    }
  } catch (error) {
    if (!live()) return emptyResult(true)
    if (surfacePortFailure(error).code !== 'capability_execution_failed') throw error
    if (rejectedWebPage(error)) return fail(webPageMessage())
    const message = mediaImportFailureMessage(error, fileNameFromMediaUrl(candidate.url, fallbackMimeForKind(candidate.kind), candidate.kind))
    if (message) return fail(message)
  }

  const fetchMedia = options.fetchMedia ?? options.fetchImage ?? (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null)
  if (fetchMedia) {
    let file: File | null = null
    try {
      file = await mediaUrlToFile(candidate.url, fetchMedia, candidate.kind)
      if (!live()) return emptyResult(true)
      if (file && await uploadFetchedMediaFileToNode(nodeId, file, candidate, options, attempt, () => Boolean(live()))) {
        return { ...emptyResult(true), importedCount: 1 }
      }
    } catch (error) {
      if (!live()) return emptyResult(true)
      if (surfacePortFailure(error).code !== 'capability_execution_failed') throw error
      if (rejectedWebPage(error)) return fail(webPageMessage())
      if (file) return fail(mediaImportFailureMessage(error, file.name) ?? i18n.t('assetLibrary.importWriteFailed'), file)
    }
  }

  return fail(i18n.t('generationCommon.clipboard.webMediaDownloadFailed'))
}

export async function pasteClipboardMediaToGenerationCanvas(
  options: ClipboardMediaPasteOptions,
): Promise<ClipboardMediaPasteResult> {
  const { projectContext } = options
  try {
    projectContext.assertCurrent()
    return await pasteClipboardMediaInProject(options)
  } catch (error) {
    if (!projectContext.signal.aborted && !isProjectImportCancellation(error)) throw error
    return emptyResult(true)
  }
}

async function pasteClipboardMediaInProject(options: ClipboardMediaPasteOptions): Promise<ClipboardMediaPasteResult> {
  const data = options.clipboardData
  const files = extractClipboardMediaFiles(data)
  if (files.length > 0) return importMediaFiles(files, options)

  const candidate = extractClipboardMediaUrl(data)
  if (!candidate) return emptyResult(false)

  if (isRemoteUrl(candidate.url)) return pasteRemoteClipboardMediaUrl(candidate, options)

  const fetchMedia = options.fetchMedia ?? options.fetchImage ?? (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null)
  if (fetchMedia) {
    try {
      const file = await mediaUrlToFile(candidate.url, fetchMedia, candidate.kind)
      options.projectContext.assertCurrent()
      if (file) return importMediaFiles([file], options)
    } catch (error) {
      options.projectContext.assertCurrent()
      if (surfacePortFailure(error).code !== 'capability_execution_failed') throw error
      /* If the browser blocks the request, a trusted media URL can still be displayed directly. */
    }
  }

  options.projectContext.assertCurrent()
  if (candidate.trustAsMedia && /^nomi-local:\/\//i.test(candidate.url)) return createExternalMediaUrlNode(candidate, options)
  if (candidate.trustAsMedia) {
    const nodeId = createClipboardMediaNodeShell({ options, titleUrl: candidate.url })
    useGenerationCanvasStore.getState().updateNode(nodeId, failedLocalImport({
      source: 'clipboard-url', fileName: fileNameFromMediaUrl(candidate.url, fallbackMimeForKind(candidate.kind), candidate.kind),
    }, false, i18n.t('assetLibrary.importSourceUnreadable')))
    return { ...emptyResult(true), failedCount: 1 }
  }
  return emptyResult(false)
}

export function showClipboardMediaPasteNotes(result: ClipboardMediaPasteResult, projectId: string): void {
  if (!result.handled) return
  const notes: string[] = []
  for (const message of mediaImportRejectionMessages(result.rejected)) notes.push(message)
  if (result.failedCount > 0) notes.push(i18n.t('generationCommon.clipboard.importFailed', { count: result.failedCount }))
  if (notes.length) reportCanvasFeedback(notes.join('；'), result.failedCount > 0 ? 'error' : 'warning', { projectId, identity: 'canvas-paste', reason: 'paste-incomplete', validWhile: result.decodeNotice })
}

