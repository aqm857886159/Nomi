import type { DesktopAssetDto } from './desktopAssetDto'
import { requireCapabilityProjectId } from './requireCapabilityProjectId'
import type { TimelineClip, TimelineState } from './timeline/timelineTypes'
import { ASSET_SOURCE_USAGE_LIMIT } from './agentCapabilities/assetRead'
import { MODEL_TOOL_READ_TIMEOUT_MS_VALUE } from './agentCapabilities/verbDeclaration'

export const WAVEFORM_READ_TIMEOUT_MS = Math.min(26_000, MODEL_TOOL_READ_TIMEOUT_MS_VALUE - 4_000)

export type MediaToolCallName =
  | 'get_media'
  | 'inspect_media'
  | 'search_media'
  | 'inspect_source_range'
  | 'read_waveform'

type JsonRecord = Record<string, unknown>
type MediaKind = 'image' | 'video' | 'audio'

export type ProjectMediaAsset = {
  dto: DesktopAssetDto
  id: string
  projectId: string
  name: string
  kind: MediaKind
  renderUrl: string
  relativePath: string
}

export type MediaTechnicalMetadata = {
  durationSeconds?: number
  width?: number
  height?: number
  fps?: number
  videoCodec?: string
  audioCodec?: string
  hasAudio?: boolean
  sampleRate?: number
  channels?: number
}

export type WaveformBucket = {
  startSeconds: number
  endSeconds: number
  peak: number
  rms: number
}

export type MediaToolRuntime = {
  listProjectAssets: (projectId: string, signal?: AbortSignal) => Promise<DesktopAssetDto[]>
  inspectAsset: (asset: ProjectMediaAsset) => Promise<MediaTechnicalMetadata>
  readWaveform: (
    asset: ProjectMediaAsset,
    range: { startSeconds: number; endSeconds?: number; buckets: number },
    signal: AbortSignal,
  ) => Promise<{
    durationSeconds: number
    sampleRate: number
    channels: number
    startSeconds: number
    endSeconds: number
    buckets: WaveformBucket[]
  }>
  onTimeout?: (elapsedMs: number) => void
  readTimeline: () => TimelineState
}

export function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

export function finitePositive(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function finiteNonNegative(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a finite non-negative number`)
  }
  return value
}

function positiveInteger(value: unknown, field: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${field} must be an integer between 1 and ${maximum}`)
  }
  return value
}

function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative safe integer`)
  }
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
  return {
    dto,
    id: dto.id,
    projectId,
    name: dto.name || dto.id,
    kind,
    renderUrl,
    relativePath,
  }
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

export function metadataFromAsset(asset: ProjectMediaAsset): MediaTechnicalMetadata {
  const data = asRecord(asset.dto.data)
  const metadata: MediaTechnicalMetadata = {}
  const durationSeconds = finitePositive(data.durationSeconds) ?? finitePositive(data.duration)
  const width = finitePositive(data.width)
  const height = finitePositive(data.height)
  const fps = finitePositive(data.fps)
  const sampleRate = finitePositive(data.sampleRate)
  const channels = finitePositive(data.channels)
  if (durationSeconds !== undefined) metadata.durationSeconds = durationSeconds
  if (width !== undefined) metadata.width = Math.round(width)
  if (height !== undefined) metadata.height = Math.round(height)
  if (fps !== undefined) metadata.fps = fps
  if (sampleRate !== undefined) metadata.sampleRate = Math.round(sampleRate)
  if (channels !== undefined) metadata.channels = Math.round(channels)
  if (typeof data.videoCodec === 'string' && data.videoCodec.trim()) metadata.videoCodec = data.videoCodec.trim()
  if (typeof data.audioCodec === 'string' && data.audioCodec.trim()) metadata.audioCodec = data.audioCodec.trim()
  if (typeof data.hasAudio === 'boolean') metadata.hasAudio = data.hasAudio
  return metadata
}

export async function listMediaPages(projectId: string, list: (request: { projectId: string; cursor: string | null; limit: number }) => Promise<{items: DesktopAssetDto[]; cursor: string | null}>, signal?: AbortSignal): Promise<DesktopAssetDto[]> {
  const assets: DesktopAssetDto[] = []
  let cursor: string | null = null
  const seenCursors = new Set<string>()
  do {
    signal?.throwIfAborted()
    const page: {items: DesktopAssetDto[]; cursor: string | null} = await list({ projectId, cursor, limit: 500 })
    signal?.throwIfAborted()
    assets.push(...page.items)
    cursor = page.cursor
    if (assets.length >= 5_000) break
    if (cursor && seenCursors.has(cursor)) throw new Error('Asset pagination returned a repeated cursor')
    if (cursor) seenCursors.add(cursor)
  } while (cursor)
  return assets
}

/**
 * 素材库按 projectId 在主进程寻址——不需要项目正开着。项目只认调用方显式带来的
 * （lease 或 coordinator 按已验证 binding 下发），不回退 GUI 当前项目。解析规则住在 capabilityProjectBinding.ts。
 */
function scopeProjectId(boundProjectId?: unknown): string {
  return requireCapabilityProjectId(boundProjectId, 'project_scope_required: an active project is required for media tools')
}

async function mediaAssets(runtime: MediaToolRuntime, boundProjectId?: unknown, signal?: AbortSignal): Promise<ProjectMediaAsset[]> {
  const projectId = scopeProjectId(boundProjectId)
  const assets = await runtime.listProjectAssets(projectId, signal)
  signal?.throwIfAborted()
  return assets
    .map((asset) => toProjectMediaAsset(asset, projectId))
    .filter((asset): asset is ProjectMediaAsset => Boolean(asset))
}

async function requireMedia(assetId: string, runtime: MediaToolRuntime, boundProjectId?: unknown, signal?: AbortSignal): Promise<ProjectMediaAsset> {
  const asset = (await mediaAssets(runtime, boundProjectId, signal)).find((candidate) => candidate.id === assetId)
  if (!asset) throw new Error(`media_not_found: ${assetId}`)
  return asset
}

function clipUsesAsset(clip: TimelineClip, asset: ProjectMediaAsset): boolean {
  if (asset.renderUrl && clip.url === asset.renderUrl) return true
  if (clip.sourceNodeId === asset.id || clip.sourceNodeId === `asset:${asset.id}`) return true
  return Boolean(asset.relativePath && clip.sourceNodeId === `asset:${asset.relativePath}`)
}

function sourceRangeUsages(timeline: TimelineState, asset: ProjectMediaAsset, startFrame: number, endFrame: number): JsonRecord[] {
  return timeline.tracks.flatMap((track) => track.clips.flatMap((clip) => {
    if (!clipUsesAsset(clip, asset)) return []
    const sourceStartFrame = clip.type === 'image' ? 0 : clip.offsetStartFrame
    const sourceEndFrame = clip.type === 'image' ? clip.frameCount : clip.frameCount - clip.offsetEndFrame
    if (sourceStartFrame >= endFrame || startFrame >= sourceEndFrame) return []
    return [{
      clipId: clip.id,
      trackId: track.id,
      timelineRange: { startFrame: clip.startFrame, endFrame: clip.endFrame },
      sourceWindow: { startFrame: sourceStartFrame, endFrame: sourceEndFrame },
    }]
  }))
}

async function withWaveformDeadline<T>(runtime: MediaToolRuntime, parentSignal: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  parentSignal?.throwIfAborted()
  const startedAt = performance.now()
  const deadline = new AbortController()
  const signal = parentSignal ? AbortSignal.any([parentSignal, deadline.signal]) : deadline.signal
  const timer = setTimeout(() => {
    deadline.abort(new DOMException('Waveform read timed out', 'TimeoutError'))
    runtime.onTimeout?.(Math.round(performance.now() - startedAt))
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

export async function queryProjectMedia(
  toolName: string,
  args: unknown,
  runtime: MediaToolRuntime,
  signal?: AbortSignal,
): Promise<unknown> {
  const input = asRecord(args)
  switch (toolName as MediaToolCallName) {
    case 'get_media': {
      return { operation: toolName, media: compactMedia(await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId, signal)) }
    }
    case 'inspect_media': {
      const asset = await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId, signal)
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
      const results = (await mediaAssets(runtime, input.projectId, signal))
        .filter((asset) => !kinds || kinds.size === 0 || kinds.has(asset.kind))
        .filter((asset) => !query || asset.name.toLocaleLowerCase().includes(query))
        .sort((left, right) => Date.parse(right.dto.updatedAt) - Date.parse(left.dto.updatedAt) || left.id.localeCompare(right.id))
      return {
        operation: toolName,
        query,
        total: results.length,
        truncated: results.length > limit,
        media: results.slice(0, limit).map(compactMedia),
      }
    }
    case 'inspect_source_range': {
      const asset = await requireMedia(stringArg(input, 'assetId'), runtime, input.projectId, signal)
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
        valid: knownSourceFrames === undefined || endFrame <= knownSourceFrames,
        ...(knownSourceFrames !== undefined ? { knownSourceFrames } : {}),
        totalUsageCount: usages.length,
        truncated: usages.length > ASSET_SOURCE_USAGE_LIMIT,
        usages: usages.slice(0, ASSET_SOURCE_USAGE_LIMIT),
        semanticInspection: 'not_performed',
      }
    }
    case 'read_waveform': return withWaveformDeadline(runtime, signal, async (readSignal) => {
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
