import { isCanvasResult } from '../../../../electron/shared/agentContextSnapshot'
import { listNodeResultVersions } from '../../generationCanvas/model/nodeResultLifecycle'
import type { DesktopAssetDto } from '../../../desktop/bridge'
import { getDesktopBridge } from '../../../desktop/bridge'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { requireCapabilityProjectId } from '../../capability/capabilityProjectBinding'
import { readWorkbenchTimeline } from '../../adoption/adoptionStorePorts'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { clipSource } from '../clipSource'
import { resolveTimelinePlaybackUrls, useSavedLinks } from '../timelinePlaybackUrl'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { ASSET_SOURCE_USAGE_LIMIT } from '../../../../electron/shared/agentCapabilities/assetRead'
import { MODEL_TOOL_READ_TIMEOUT_MS_VALUE } from '../../../../electron/shared/agentCapabilities/verbDeclaration'

export const WAVEFORM_READ_TIMEOUT_MS = Math.min(26_000, MODEL_TOOL_READ_TIMEOUT_MS_VALUE - 4_000)

type MediaToolCallName = 'get_media' | 'inspect_media' | 'search_media' | 'inspect_source_range' | 'read_waveform'

type JsonRecord = Record<string, unknown>
type MediaKind = 'image' | 'video' | 'audio'
type ProjectMediaAsset = { dto: DesktopAssetDto; id: string; projectId: string; name: string; kind: MediaKind; renderUrl: string; relativePath: string }
type MediaTechnicalMetadata = { durationSeconds?: number; width?: number; height?: number; fps?: number; videoCodec?: string; audioCodec?: string; hasAudio?: boolean; sampleRate?: number; channels?: number }

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function finitePositive(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function finiteNonNegative(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${field} must be a finite non-negative number`)
  return value
}

function positiveInteger(value: unknown, field: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error(`${field} must be an integer between 1 and ${maximum}`)
  return value
}

function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`${field} must be a non-negative safe integer`)
  return value
}

function stringArg(input: JsonRecord, field: string): string {
  const value = typeof input[field] === 'string' ? input[field].trim() : ''
  if (!value) throw new Error(`${field} is required`)
  return value
}

function mediaKind(dto: DesktopAssetDto): MediaKind | null {
  const data = asRecord(dto.data)
  const mediaType = typeof data.mediaType === 'string' ? data.mediaType.toLowerCase() : ''
  if (mediaType === 'image' || mediaType === 'video' || mediaType === 'audio') return mediaType
  const contentType = typeof data.contentType === 'string' ? data.contentType.toLowerCase() : ''
  if (contentType.startsWith('image/')) return 'image'
  if (contentType.startsWith('video/')) return 'video'
  if (contentType.startsWith('audio/')) return 'audio'
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(dto.name)) return 'image'
  if (/\.(mp4|webm|mov|m4v)$/i.test(dto.name)) return 'video'
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(dto.name)) return 'audio'
  return null
}

function toProjectMediaAsset(dto: DesktopAssetDto, projectId: string): ProjectMediaAsset | null {
  const kind = mediaKind(dto)
  const data = asRecord(dto.data)
  const assetProjectId = typeof dto.projectId === 'string' ? dto.projectId.trim() : projectId
  const renderUrl = typeof data.url === 'string' ? data.url.trim() : ''
  const relativePath = typeof data.relativePath === 'string' ? data.relativePath.trim() : ''
  if (!kind || !dto.id || assetProjectId !== projectId) return null
  return { dto, id: dto.id, projectId, name: dto.name || dto.id, kind, renderUrl, relativePath }
}

function compactMedia(asset: ProjectMediaAsset): JsonRecord {
  const data = asRecord(asset.dto.data)
  return {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    createdAt: asset.dto.createdAt,
    updatedAt: asset.dto.updatedAt,
    ...(typeof data.contentType === 'string' && data.contentType.trim() ? { contentType: data.contentType.trim() } : {}),
    ...(finitePositive(data.size) !== undefined ? { sizeBytes: Math.round(finitePositive(data.size)!) } : {}),
    ...(typeof data.ownerNodeId === 'string' && data.ownerNodeId.trim() ? { ownerNodeId: data.ownerNodeId.trim() } : {}),
  }
}

function metadataFromAsset(asset: ProjectMediaAsset): MediaTechnicalMetadata {
  const data = asRecord(asset.dto.data)
  const whole = (value: unknown) => finitePositive(value) === undefined ? undefined : Math.round(finitePositive(value)!)
  const word = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
  return {
    durationSeconds: finitePositive(data.durationSeconds) ?? finitePositive(data.duration),
    width: whole(data.width),
    height: whole(data.height),
    fps: finitePositive(data.fps),
    videoCodec: word(data.videoCodec),
    audioCodec: word(data.audioCodec),
    hasAudio: typeof data.hasAudio === 'boolean' ? data.hasAudio : undefined,
    sampleRate: whole(data.sampleRate),
    channels: whole(data.channels),
  }
}

/** 打开素材量一次。打不开，或 10 秒还没打开，就只说素材库里记着的那些。 */
function loadElementMetadata(asset: ProjectMediaAsset): Promise<MediaTechnicalMetadata> {
  const stored = metadataFromAsset(asset)
  if (!asset.renderUrl || typeof document === 'undefined') return Promise.resolve(stored)
  return new Promise((resolve) => {
    const element = document.createElement(asset.kind === 'image' ? 'img' : asset.kind)
    const finish = (extra: MediaTechnicalMetadata = {}) => {
      window.clearTimeout(timeout)
      element.onload = element.onerror = element.onloadedmetadata = null
      element.removeAttribute('src')
      if (element instanceof HTMLMediaElement) element.load()
      resolve({ ...stored, ...extra })
    }
    const timeout = window.setTimeout(() => finish(), 10_000)
    element.onerror = () => finish()
    if (element instanceof HTMLImageElement) element.onload = () => finish({ width: element.naturalWidth, height: element.naturalHeight })
    else {
      element.preload = 'metadata'
      element.onloadedmetadata = () => finish({
        ...(finitePositive(element.duration) ? { durationSeconds: element.duration } : {}),
        ...(element instanceof HTMLVideoElement && element.videoWidth > 0 ? { width: element.videoWidth, height: element.videoHeight } : {}),
      })
    }
    element.src = asset.renderUrl
  })
}

async function listProjectAssets(projectId: string, signal?: AbortSignal): Promise<DesktopAssetDto[]> {
  const desktop = getDesktopBridge()
  if (!desktop?.assets?.list) throw new Error('Media tools require the Electron desktop runtime')
  const assets: DesktopAssetDto[] = []
  let cursor: string | null = null
  const seenCursors = new Set<string>()
  do {
    signal?.throwIfAborted()
    const page = await desktop.assets.list({ projectId, cursor, limit: 500 })
    signal?.throwIfAborted()
    assets.push(...page.items)
    cursor = page.cursor
    if (assets.length >= 5_000) break
    if (cursor && seenCursors.has(cursor)) throw new Error('Asset pagination returned a repeated cursor')
    if (cursor) seenCursors.add(cursor)
  } while (cursor)
  return assets
}

async function decodeWaveform(
  asset: ProjectMediaAsset,
  range: { startSeconds: number; endSeconds?: number; buckets: number },
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (asset.kind === 'image') throw new Error('read_waveform requires an audio or video asset')
  if (!asset.renderUrl) throw new Error('The selected asset has no readable local media source')
  const size = finitePositive(asRecord(asset.dto.data).size) ?? 0
  if (size > 128 * 1024 * 1024) throw new Error('waveform_asset_too_large: assets over 128 MB require a proxy waveform')

  const AudioContextConstructor = globalThis.AudioContext
    ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextConstructor) throw new Error('Web Audio decoding is unavailable in this runtime')

  const response = await fetch(asset.renderUrl, { signal })
  signal.throwIfAborted()
  if (!response.ok) throw new Error(`Unable to read media for waveform (${response.status})`)
  const contentLength = finitePositive(response.headers.get('content-length')) ?? 0
  if (contentLength > 128 * 1024 * 1024) throw new Error('waveform_asset_too_large: assets over 128 MB require a proxy waveform')
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  if (bytes.byteLength > 128 * 1024 * 1024) throw new Error('waveform_asset_too_large: assets over 128 MB require a proxy waveform')

  const context = new AudioContextConstructor()
  const close = () => { void context.close().catch(() => undefined) }
  let onAbort!: () => void
  try {
    // Web Audio takes ownership of the buffer. The abort handler releases the
    // context immediately, even if Chromium finishes the native decode later.
    const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
      onAbort = () => { close(); reject(signal.reason) }
      signal.addEventListener('abort', onAbort, { once: true })
      context.decodeAudioData(bytes).then(resolve, reject)
    })
    signal.throwIfAborted()
    const durationSeconds = decoded.duration
    const startSeconds = Math.min(range.startSeconds, durationSeconds)
    const endSeconds = Math.min(range.endSeconds ?? durationSeconds, durationSeconds)
    if (endSeconds <= startSeconds) throw new Error('Waveform range is empty or outside the media duration')
    const startSample = Math.floor(startSeconds * decoded.sampleRate)
    const endSample = Math.min(decoded.length, Math.ceil(endSeconds * decoded.sampleRate))
    const samplesPerBucket = Math.max(1, Math.ceil((endSample - startSample) / range.buckets))
    const buckets: { startSeconds: number; endSeconds: number; peak: number; rms: number }[] = []
    for (let index = 0; index < range.buckets; index += 1) {
      const bucketStart = startSample + index * samplesPerBucket
      const bucketEnd = Math.min(endSample, bucketStart + samplesPerBucket)
      if (bucketStart >= bucketEnd) break
      const stride = Math.max(1, Math.floor((bucketEnd - bucketStart) / 2_048))
      let peak = 0
      let sumSquares = 0
      let sampleCount = 0
      for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
        const samples = decoded.getChannelData(channel)
        for (let sample = bucketStart; sample < bucketEnd; sample += stride) {
          const amplitude = Math.abs(samples[sample] ?? 0)
          peak = Math.max(peak, amplitude)
          sumSquares += amplitude * amplitude
          sampleCount += 1
        }
      }
      buckets.push({
        startSeconds: bucketStart / decoded.sampleRate,
        endSeconds: bucketEnd / decoded.sampleRate,
        peak: Number(Math.min(1, peak).toFixed(4)),
        rms: Number(Math.sqrt(sumSquares / Math.max(1, sampleCount)).toFixed(4)),
      })
    }
    return { durationSeconds, sampleRate: decoded.sampleRate, channels: decoded.numberOfChannels, startSeconds, endSeconds, buckets }
  } catch (error) {
    signal.throwIfAborted()
    const wrapped = new Error(`waveform_decode_failed: ${error instanceof Error ? error.message : String(error)}`) as Error & { cause?: unknown }
    wrapped.cause = error
    throw wrapped
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (!signal.aborted) close()
  }
}

const defaultRuntime = {
  listProjectAssets,
  inspectAsset: loadElementMetadata,
  readWaveform: decodeWaveform,
  // 片段上写的可能还是网页链接：先换成正在放的那份，再和素材比。
  readTimeline: () => resolveTimelinePlaybackUrls(readWorkbenchTimeline(), useGenerationCanvasStore.getState().nodes, useSavedLinks.getState().local),
}
export type MediaToolRuntime = typeof defaultRuntime

/**
 * 素材库按 projectId 在主进程寻址——不需要项目正开着。项目只认调用方显式带来的
 * （lease 或 coordinator 按已验证 binding 下发），不回退 GUI 当前项目。解析规则住在 capabilityProjectBinding.ts。
 */
function scopeProjectId(boundProjectId?: unknown): string {
  return requireCapabilityProjectId(boundProjectId, 'project_scope_required: an active project is required for media tools')
}

async function mediaAssets(runtime: Pick<MediaToolRuntime, 'listProjectAssets'>, boundProjectId?: unknown, signal?: AbortSignal): Promise<ProjectMediaAsset[]> {
  const projectId = scopeProjectId(boundProjectId)
  const assets = await runtime.listProjectAssets(projectId, signal)
  signal?.throwIfAborted()
  return assets
    .map((asset) => toProjectMediaAsset(asset, projectId))
    .filter((asset): asset is ProjectMediaAsset => Boolean(asset))
}

/** 项目素材库里能放上时间轴的素材。 */
export const projectMediaAssets = (projectId: string, signal: AbortSignal) => mediaAssets(defaultRuntime, projectId, signal)

const versionsOf = (node: GenerationCanvasNode) => [...(node.result ? [node.result] : []), ...(node.history ?? [])]
const openCanvasNodes = (boundProjectId?: unknown): readonly GenerationCanvasNode[] =>
  withProjectAction((project) => project.binding.projectId === boundProjectId ? useGenerationCanvasStore.getState().nodes : undefined) ?? []
export const assetMatchesVersion = (asset: { id: string; renderUrl: string }, version: { assetId?: string; assetRefId?: string; url?: string }): boolean =>
  version.assetId === asset.id || version.assetRefId === asset.id || Boolean(asset.renderUrl && version.url === asset.renderUrl)
const versionOfCanvasSource = (shot: { node: GenerationCanvasNode; resultId?: string } | undefined) =>
  shot?.resultId ? versionsOf(shot.node).find(({ id }) => id === shot.resultId) : undefined

function canvasMatchesTitle(nodes: readonly GenerationCanvasNode[], query: string): (asset: ProjectMediaAsset) => boolean {
  const matched = nodes.filter((node) => node.title?.toLocaleLowerCase().includes(query))
  const nodeIds = new Set(matched.map((node) => node.id))
  const versions = matched.flatMap(versionsOf)
  return (asset) => {
    const owner = asRecord(asset.dto.data).ownerNodeId
    return (typeof owner === 'string' && nodeIds.has(owner.trim())) || versions.some((version) => assetMatchesVersion(asset, version))
  }
}

/** 认画布给的三种写法：镜头编号、版本编号、`镜头:版本`。 */
export function canvasSource(sourceId: string): { node: GenerationCanvasNode; resultId?: string } | undefined {
  const { nodes } = useGenerationCanvasStore.getState()
  const node = nodes.find((item) => item.id === sourceId)
  if (node) return { node }
  for (const item of nodes) {
    const version = versionsOf(item).find(({ id }) => id && (id === sourceId || `${item.id}:${id}` === sourceId))
    if (version) return { node: item, resultId: version.id }
  }
  return undefined
}

async function requireMedia(assetId: string, runtime: MediaToolRuntime, boundProjectId?: unknown, signal?: AbortSignal): Promise<ProjectMediaAsset> {
  // 画布只有打开着的那个项目的；查别的项目时不拿它来认。
  const shot = withProjectAction((project) => project.binding.projectId === boundProjectId ? canvasSource(assetId) : undefined)
  const assets = await mediaAssets(runtime, boundProjectId, signal)
  const version = versionOfCanvasSource(shot)
  const asset = assets.find((candidate) => candidate.id === assetId) ?? (version && assets.find((candidate) => assetMatchesVersion(candidate, version)))
  if (asset) return asset
  const fields = shot
    ? shot.resultId
      ? `${assetId} is a version of canvas shot ${shot.node.id} "${shot.node.title}", not library media. For the timeline, write ${assetId} as sourceId (no lookup needed). It has no library asset, so it cannot be passed in shot references yet — save or re-import it to the library first, or use a library assetId from look_at_media.`
      : `${assetId} is canvas shot ${shot.node.id} "${shot.node.title}", not library media. For the timeline, write ${assetId} as sourceId (no lookup needed). Shot references only accept library assetIds from look_at_media (or a canvas version id linked to one); to reuse another card's look across shots, pass its id in anchorIds.`
    : `Nothing is called ${assetId}, in the library or on the canvas.`
  throw Object.assign(new Error(`media_not_found: ${fields}`), { code: 'media_not_found', fields })
}

// 先认发出时那张卡的那一版，再在本项目素材里找它。当前选中、标题和主图都不能代替身份。
function selectedImageAsset(nodes: readonly GenerationCanvasNode[], assets: readonly ProjectMediaAsset[], targetId: string, result: unknown) {
  if (!isCanvasResult(result)) return
  const cards = nodes.filter(node => node.id === targetId)
  if (cards.length !== 1) return
  const card = cards[0]!
  if ((card.history ?? []).filter(entry => entry.id === result.resultId).length > 1) return
  const version = listNodeResultVersions(card).find(entry => entry.type === 'image'
    && entry.id === result.resultId && entry.versionNo === result.versionNo)
  if (!version) return
  const pinned = version.assetId || version.assetRefId
  const candidates = assets.filter(asset => asset.kind === 'image'
    && (pinned ? asset.id === pinned : assetMatchesVersion(asset, version)))
  return candidates.length === 1 ? candidates[0]?.id : undefined
}

/** Resolve canvas version/result IDs (including `nodeId:resultId`) in the open project to library asset IDs. */
export async function resolveCanvasAssetIdsOp(
  data: Record<string, unknown>,
  runtime: Pick<MediaToolRuntime, 'listProjectAssets'> = defaultRuntime,
): Promise<{ resolved: Record<string, string>; unhosted: string[]; canvasSourceIds?: Record<string, string> }> {
  const projectId = scopeProjectId(data.projectId)
  const rawIds = Array.isArray(data.ids) ? data.ids : []
  const seen = new Set<string>()
  const matches: Array<{ id: string; nodeId: string; version: NonNullable<ReturnType<typeof versionOfCanvasSource>> }> = []
  for (const raw of rawIds) {
    if (typeof raw !== 'string') continue
    const id = raw.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const shot = withProjectAction((project) => project.binding.projectId === projectId ? canvasSource(id) : undefined)
    const version = versionOfCanvasSource(shot)
    if (shot && version) matches.push({ id, nodeId: shot.node.id, version })
  }
  const subjects = Array.isArray(data.canvasSubjects) ? data.canvasSubjects : []
  if (matches.length === 0 && subjects.length === 0) return { resolved: {}, unhosted: [] }
  const assets = await mediaAssets(runtime, projectId)
  const resolved = new Map<string, string>()
  const unhosted: string[] = []
  for (const { id, version } of matches) {
    const asset = assets.find((candidate) => assetMatchesVersion(candidate, version))
    if (asset) resolved.set(id, asset.id)
    else unhosted.push(id)
  }
  if (subjects.length) {
    // 读库期间可能删版、换主图甚至关闭项目。重新从当前项目取卡，不保留 await 前的结果。
    const nodes = openCanvasNodes(projectId)
    for (const raw of subjects) {
      const { targetId, canvasResult } = asRecord(raw)
      if (typeof targetId !== 'string' || !targetId) continue
      const assetId = selectedImageAsset(nodes, assets, targetId, canvasResult)
      if (assetId) resolved.set(targetId, assetId)
      else unhosted.push(targetId)
    }
  }
  return { resolved: Object.fromEntries(resolved), unhosted,
    ...(data.includeCanvasSourceIds === true ? { canvasSourceIds: Object.fromEntries(matches.map(({ id, nodeId }) => [id, nodeId])) } : {}) }
}

function clipUsesAsset(clip: TimelineClip, asset: ProjectMediaAsset): boolean {
  if (asset.renderUrl && clip.url === asset.renderUrl) return true
  const source = clipSource(clip)
  if (source?.kind === 'asset') return source.assetId === asset.id || source.assetId === asset.relativePath
  return source?.nodeId === asset.id
}

function sourceRangeUsages(timeline: TimelineState, asset: ProjectMediaAsset, startFrame: number, endFrame: number): JsonRecord[] {
  return timeline.tracks.flatMap((track) => track.clips.flatMap((clip) => {
    if (!clipUsesAsset(clip, asset)) return []
    const sourceStartFrame = clip.type === 'image' ? 0 : clip.offsetStartFrame
    const sourceEndFrame = clip.type === 'image' ? clip.frameCount : clip.frameCount - clip.offsetEndFrame
    if (sourceStartFrame >= endFrame || startFrame >= sourceEndFrame) return []
    return [{ clipId: clip.id, timelineRange: { startFrame: clip.startFrame, endFrame: clip.endFrame }, sourceWindow: { startFrame: sourceStartFrame, endFrame: sourceEndFrame } }]
  }))
}

async function withWaveformDeadline<T>(parentSignal: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  parentSignal?.throwIfAborted()
  const startedAt = performance.now()
  const deadline = new AbortController()
  const signal = parentSignal ? AbortSignal.any([parentSignal, deadline.signal]) : deadline.signal
  const timer = setTimeout(() => {
    deadline.abort(new DOMException('Waveform read timed out', 'TimeoutError'))
    logRendererWarn('waveform-read-timed-out', {
      toolName: 'look_at_media', subOperation: 'read_waveform',
      elapsedMs: Math.round(performance.now() - startedAt), timeoutMs: WAVEFORM_READ_TIMEOUT_MS,
    })
  }, WAVEFORM_READ_TIMEOUT_MS)
  let onAbort!: () => void
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([aborted, read(signal)])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
  }
}

export async function applyMediaToolCall(
  toolName: string,
  args: unknown,
  runtime: MediaToolRuntime = defaultRuntime,
  signal?: AbortSignal,
): Promise<unknown> {
  const input = asRecord(args)
  switch (toolName as MediaToolCallName) {
    case 'get_media': {
      return { operation: toolName, media: compactMedia(await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId)) }
    }
    case 'inspect_media': {
      const asset = await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId)
      return {
        operation: toolName,
        media: compactMedia(asset),
        technical: await runtime.inspectAsset(asset),
        semanticInspection: 'not_performed',
      }
    }
    case 'search_media': {
      const query = typeof input.query === 'string' ? input.query.trim().toLocaleLowerCase() : ''
      const kinds = Array.isArray(input.kinds)
        ? new Set(input.kinds.filter((kind): kind is MediaKind => kind === 'image' || kind === 'video' || kind === 'audio'))
        : null
      const limit = input.limit === undefined ? 20 : positiveInteger(input.limit, 'limit', 100)
      const assets = await mediaAssets(runtime, input.projectId)
      const matchCanvasTitle = query ? canvasMatchesTitle(openCanvasNodes(input.projectId), query) : () => false
      const results = assets
        .filter((asset) => !kinds || kinds.size === 0 || kinds.has(asset.kind))
        .filter((asset) => !query || asset.name.toLocaleLowerCase().includes(query) || matchCanvasTitle(asset))
        .sort((left, right) => Date.parse(right.dto.updatedAt) - Date.parse(left.dto.updatedAt) || left.id.localeCompare(right.id))
      return { operation: toolName, query, total: results.length, truncated: results.length > limit, media: results.slice(0, limit).map(compactMedia) }
    }
    case 'inspect_source_range': {
      const asset = await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId)
      const startFrame = nonNegativeInteger(input.startFrame, 'startFrame')
      const endFrame = positiveInteger(input.endFrame, 'endFrame', Number.MAX_SAFE_INTEGER)
      if (endFrame <= startFrame) throw new Error('endFrame must be greater than startFrame')
      const timeline = runtime.readTimeline()
      const technical = await runtime.inspectAsset(asset)
      const knownSourceFrames = technical.durationSeconds
        ? Math.max(1, Math.round(technical.durationSeconds * timeline.fps))
        : undefined
      const usages = sourceRangeUsages(timeline, asset, startFrame, endFrame)
      return {
        operation: toolName,
        assetId: asset.id,
        timelineFps: timeline.fps,
        sourceRange: { startFrame, endFrame },
        valid: asset.kind === 'image' ? true : knownSourceFrames !== undefined && endFrame <= knownSourceFrames,
        ...(knownSourceFrames !== undefined ? { knownSourceFrames } : {}),
        totalUsageCount: usages.length,
        truncated: usages.length > ASSET_SOURCE_USAGE_LIMIT,
        usages: usages.slice(0, ASSET_SOURCE_USAGE_LIMIT),
        semanticInspection: 'not_performed',
      }
    }
    case 'read_waveform': return withWaveformDeadline(signal, async (readSignal) => {
      const startSeconds = input.startSeconds === undefined ? 0 : finiteNonNegative(input.startSeconds, 'startSeconds')
      const endSeconds = input.endSeconds === undefined ? undefined : finiteNonNegative(input.endSeconds, 'endSeconds')
      if (endSeconds !== undefined && endSeconds <= startSeconds) throw new Error('endSeconds must be greater than startSeconds')
      const buckets = input.buckets === undefined ? 64 : positiveInteger(input.buckets, 'buckets', 256)
      const asset = await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId, readSignal)
      readSignal.throwIfAborted()
      return {
        operation: toolName,
        assetId: asset.id,
        ...(await runtime.readWaveform(asset, { startSeconds, endSeconds, buckets }, readSignal)),
      }
    })
    default: return null
  }
}
