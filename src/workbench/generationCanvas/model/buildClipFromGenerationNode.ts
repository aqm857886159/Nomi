import type { TimelineClip, TimelineClipType } from '../../timeline/timelineTypes'
import type { GenerationCanvasNode, GenerationNodeResult } from './generationCanvasTypes'
import { getGenerationNodeExecutionKind } from './generationNodeKinds'
import { projectPromptForDisplay } from '../../../../electron/shared/storyboard/promptMentions'
import { assetAspectRatioFromMetadata, assetKindOf, generationMediaSource, storedDurationSeconds } from '../../assets/assetTypes'

/**
 * 图片素材的默认停留秒数——时间轴 clip 与分镜表「图片镜停留时长」的**单一真相源**
 * （分镜 v5：`PlanShot.durationSec` 对图片镜生效为停留时长，默认值必须与 clip 落轨一致，
 * 禁止在别处再写字面量 3）。
 */
export const DEFAULT_IMAGE_SECONDS = 3
const DEFAULT_VIDEO_SECONDS = 5

type BuildClipOptions = {
  fps?: number
  startFrame?: number
  resultId?: string
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 与素材库共用媒体源选择。只有静图允许缩略图作为源。 */
function pickClipUrl(result: GenerationNodeResult | null | undefined): string {
  return result ? generationMediaSource(result) : ''
}

function readPositiveNumber(value: unknown): number | null {
  const next = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function normalizeFrame(value: unknown): number {
  const next = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(next) ? Math.max(0, Math.floor(next)) : 0
}

function resolveSelectedResult(node: GenerationCanvasNode, resultId?: string): GenerationNodeResult | null {
  const selectedResultId = readString(resultId)
  if (!selectedResultId) return node.result || null
  return [node.result, ...(node.history || [])].find((result) => result?.id === selectedResultId) || null
}

function resolveClipType(node: GenerationCanvasNode, result: GenerationNodeResult | null): TimelineClipType {
  // 产物自己说是什么就是什么：节点放在哪个分类由创作者定，配乐默认就建在当前分类（多半是镜头）。
  if (result?.type === 'image' || result?.type === 'video' || result?.type === 'audio') return result.type
  if (node.categoryId === 'audio') return 'audio'
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind === 'image') return 'image'
  if (executionKind === 'video') return 'video'
  return 'image'
}

function resolveFrameCount(
  type: TimelineClipType,
  result: GenerationNodeResult | null,
  fps: number,
  metaDurationSeconds?: number | null,
  imageDurationSeconds?: number | null,
): number {
  // 图片停留时长（分镜 v5）：镜行「时长」写进 node.meta.imageDurationSec，落轨/顺播同口径；
  // 无标记（画布手建图片节点等）回落 DEFAULT_IMAGE_SECONDS 单源默认。
  if (type === 'image') return Math.max(1, Math.round((imageDurationSeconds ?? DEFAULT_IMAGE_SECONDS) * fps))
  // 时长真相序：存文件时量好的 result.durationSeconds > 界面量的 meta.videoDuration（老项目的视频
  // 只有这一格）> 默认 5 秒。修「拖入视频一律 5 秒」的根因。
  const seconds = readPositiveNumber(result?.durationSeconds)
    ?? readPositiveNumber(metaDurationSeconds)
    ?? DEFAULT_VIDEO_SECONDS
  return Math.max(1, Math.round(seconds * fps))
}

export function recordedGenerationDuration(node: GenerationCanvasNode, resultId?: string): number | undefined {
  const result = resolveSelectedResult(node, resultId)
  return result ? storedDurationSeconds(node, result) : undefined
}

export function hasRecordedGenerationDuration(node: GenerationCanvasNode, resultId?: string): boolean {
  return recordedGenerationDuration(node, resultId) !== undefined
}

function isBlockedByActiveStatus(node: GenerationCanvasNode, resultId?: string): boolean {
  if (node.status !== 'queued' && node.status !== 'running' && node.status !== 'error') return false
  return !readString(resultId)
}

export function generationTimelineIncoming(
  node: GenerationCanvasNode,
): { kind: TimelineClipType; seconds?: number } | null {
  if (!node?.id || isBlockedByActiveStatus(node)) return null
  const result = resolveSelectedResult(node)
  if (!result || !pickClipUrl(result)) return null
  const kind = resolveClipType(node, result)
  const seconds = kind === 'image'
    ? readPositiveNumber(node.meta?.imageDurationSec) ?? DEFAULT_IMAGE_SECONDS
    : storedDurationSeconds(node, result)
  return { kind, ...(seconds !== undefined ? { seconds } : {}) }
}

export function buildClipFromGenerationNode(node: GenerationCanvasNode, options?: BuildClipOptions): TimelineClip | null {
  if (!node?.id) return null
  if (isBlockedByActiveStatus(node, options?.resultId)) return null

  const result = resolveSelectedResult(node, options?.resultId)
  if (options?.resultId && !result) return null

  const fps = readPositiveNumber(options?.fps) || 30
  const startFrame = normalizeFrame(options?.startFrame)
  const type = resolveClipType(node, result)
  const label = readString(node.title) || projectPromptForDisplay(readString(node.prompt), []).trim() || node.id
  const url = pickClipUrl(result)
  const thumbnailUrl = readString(result?.thumbnailUrl) || (type === 'image' ? url : '')

  // v0.7.1: image / video / audio 都要求有 url（生成或上传后才允许拖）
  if (!url) return null

  const meta = node.meta as Record<string, unknown> | undefined
  const metaDurationSeconds = result ? storedDurationSeconds(node, result) : undefined
  const imageDurationSeconds = readPositiveNumber(meta?.imageDurationSec)
  const frameCount = resolveFrameCount(type, result, fps, metaDurationSeconds, imageDurationSeconds)

  return {
    id: `clip-${crypto.randomUUID()}`,
    type,
    sourceNodeId: node.id,
    label,
    startFrame,
    endFrame: startFrame + frameCount,
    frameCount,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    ...(url ? { url } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  }
}

/**
 * 换版时新版媒体事实契约（两项均必填，避免任一入口漏传比例或时长）：
 * - `sourceAspectRatio`：新版实测宽高比（仅图/视频有效）；未知传 `undefined`，绝不沿用旧片段比例。
 * - `durationSeconds`：新版实测时长秒数（仅音/视频有效）；未知传 `undefined`，由统一换版入口异步探测补齐。
 */
export type TakeReplacementMedia = {
  sourceAspectRatio: number | undefined
  durationSeconds: number | undefined
}

/** 从新产物自身（及可选显式实测尺寸/时长）提取新版媒体事实；不读节点旧 meta，避免上一版宽高/时长串写到新版。 */
export function resolveTakeReplacementMedia(
  result: GenerationNodeResult | null,
  override?: Partial<TakeReplacementMedia> & { dimensions?: { width: number; height: number } | null },
): TakeReplacementMedia {
  const kind = result ? assetKindOf(result.type) ?? undefined : undefined
  const overrideRatio = readPositiveNumber(override?.sourceAspectRatio)
    ?? (override?.dimensions && readPositiveNumber(override.dimensions.width) && readPositiveNumber(override.dimensions.height)
      ? override.dimensions.width / override.dimensions.height
      : undefined)
  const sourceAspectRatio = overrideRatio
    ?? (result ? assetAspectRatioFromMetadata(result, kind) ?? assetAspectRatioFromMetadata(result.raw, kind) : undefined)
  const durationSeconds = readPositiveNumber(override?.durationSeconds)
    ?? readPositiveNumber(result?.durationSeconds)
    ?? undefined
  return { sourceAspectRatio, durationSeconds }
}

/**
 * 把重新生成或切换的新版备成一段，交给内核的「换素材」：只换文件、比例与素材总长，放在哪、露出多长由内核定。
 *  - URL 口径：本地 url > providerUrl > thumbnailUrl（pickClipUrl，不过 vendor 白名单，保 file://）。
 *  - 比例：先剥离旧 `sourceAspectRatio` 再按新版 `media.sourceAspectRatio` 写入，杜绝 16:9 换 9:16 后仍残留旧比例。
 *  - 时长：图片停多久由用户定；音视频有新版 `media.durationSeconds` 即按新长重算 `frameCount`，缺失时同步保原总长并由统一换版入口探测补齐。
 * 无可用产物（url 空）或类型不匹配 → 原样返回（防御，不破坏既有 clip）。
 */
export function applyRegeneratedResultToClip(
  clip: TimelineClip,
  result: GenerationNodeResult | null,
  fps: number,
  media: TakeReplacementMedia,
): TimelineClip {
  const url = pickClipUrl(result)
  if (!url || result?.type !== clip.type) return clip
  const thumbnailUrl = readString(result.thumbnailUrl) || (clip.type === 'image' ? url : '')
  const { thumbnailUrl: _oldPoster, sourceAspectRatio: _oldRatio, ...source } = clip
  const seconds = readPositiveNumber(media.durationSeconds)
  const frameCount = clip.type !== 'image' && seconds
    ? Math.max(1, Math.round(seconds * (readPositiveNumber(fps) || 30)))
    : clip.frameCount
  const aspectRatio = clip.type !== 'audio' ? readPositiveNumber(media.sourceAspectRatio) : null
  return {
    ...source,
    url,
    frameCount,
    ...(aspectRatio ? { sourceAspectRatio: aspectRatio } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  }
}
