import { resolveVisualTracksWithUnderlay } from '../../../../electron/shared/timeline/transitionRules'
import { previewRatioOf } from '../../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import { resolveClipAudio, type ResolvedClipAudio } from '../clipAudio'
import { resolveClipFraming, type ClipFraming } from '../clipFraming'
import { clipPlayback } from '../clipPlayback'
import { clipSource, type ClipSource } from '../clipSource'
import { selectCompositionResolution, type CompositionResolution } from '../composition'
import { computeTimelineDuration } from '../timelineMath'
import { pictureStack, savedTrackType, type TimelineClip, type TimelineClipType, type TimelineState, type TimelineTextClip, type TimelineTransition } from '../timelineTypes'

const RESOLUTION_SIZE: Record<CompositionResolution, { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
}

export const isPortrait = (aspect: PreviewAspectRatio) => {
  const { width, height } = previewRatioOf(aspect)
  return width < height
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2)
}

export function frameSize(resolution: CompositionResolution, aspectRatio: PreviewAspectRatio): { width: number; height: number } {
  if (aspectRatio === '16:9') return RESOLUTION_SIZE[resolution]
  const base = RESOLUTION_SIZE[resolution].height
  const { width, height } = previewRatioOf(aspectRatio)
  const ratio = width / height
  if (ratio >= 1) return { width: even(base * ratio), height: even(base) }
  return { width: even(base), height: even(base / ratio) }
}

export type ReadAsset = {
  id: string
  type: TimelineClipType
  /** 项目内文件是 `nomi-local://`，主进程凭它换成本机路径；还没落盘的是远程地址。 */
  url?: string
  source: ClipSource | null
  /** 素材全长，放上时间轴那一刻量到的；图片没有全长。 */
  totalFrames: number | null
  hasAudio?: boolean
}

export type ReadClip = {
  id: string
  type: TimelineClipType
  assetId: string
  startFrame: number
  endFrame: number
  /** 用的是素材里的哪一截：[sourceStartFrame, sourceEndFrame)。 */
  sourceStartFrame: number
  sourceEndFrame: number
  /** 素材播放速度。停格时速度指停格前的那一段。 */
  speed: number
  framing: ClipFraming
  audio: ResolvedClipAudio
}

export type TimelineReading = {
  fps: number
  durationFrames: number
  width: number
  height: number
  /** 从下到上：排在后面的画面盖住前面的，字幕永远在最上面。over = 叠在主行上面的画面行，没画面的地方露出下面。 */
  tracks: Array<{ id: string; type: TimelineClipType; clips: ReadClip[]; over: boolean }>
  textClips: readonly TimelineTextClip[]
  transitions: readonly TimelineTransition[]
  assets: Record<string, ReadAsset>
}

/**
 * 每段用的是哪份素材。同一个来源、同一个地址算一份（切开的两段、同一张图放两处）；同一个节点的两版产物
 * 地址不同，各算各的，否则后一镜会放成前一镜的画面。同一份文件一处当声音、一处当图片也各算各的，否则点名会点到好的那段。
 * 第一份用来源原名，之后加 `#2`、`#3`。
 */
function assetIdOf(ids: Map<string, Map<string, string>>, clip: TimelineClip): string {
  const used = ids.get(clip.sourceNodeId) ?? new Map<string, string>()
  ids.set(clip.sourceNodeId, used)
  const as = `${clip.type} ${clip.url ?? ''}`
  const id = used.get(as) ?? (used.size === 0 ? clip.sourceNodeId : `${clip.sourceNodeId}#${used.size + 1}`)
  used.set(as, id)
  return id
}

function readClip(clip: TimelineClip, assetId: string, aspectRatio: PreviewAspectRatio): ReadClip {
  const { sourceFrames, playbackRate } = clipPlayback(clip)
  return {
    id: clip.id,
    type: clip.type,
    assetId,
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
    // offset* 是从两端裁掉的帧数，不是素材里的位置。
    sourceStartFrame: clip.offsetStartFrame,
    sourceEndFrame: clip.offsetStartFrame + sourceFrames,
    speed: playbackRate,
    framing: resolveClipFraming(clip, aspectRatio),
    audio: resolveClipAudio(clip.audio, clip.endFrame - clip.startFrame),
  }
}

/** 给导出器的只读入口：MP4、剪辑软件草稿都从这里拿，不各自去拆时间轴。只算不改，也不进存盘。导的是哪种画幅由要的人说清，不替他挑。 */
export function readTimeline(
  timeline: TimelineState,
  { aspectRatio, resolution = selectCompositionResolution({ timeline }) }: { aspectRatio: PreviewAspectRatio; resolution?: CompositionResolution },
): TimelineReading {
  const ids = new Map<string, Map<string, string>>()
  const assets: Record<string, ReadAsset> = {}
  // 导出器照先后往上叠：画面从最底下排到最上面，声音接在后面。
  const pictures = pictureStack(timeline)
  const tracksWithUnderlay = resolveVisualTracksWithUnderlay(pictures)
  const tracks = [...pictures, ...timeline.tracks.filter((track) => !pictures.includes(track))].map((track) => ({
    id: track.id,
    over: tracksWithUnderlay.has(track.id),
    type: savedTrackType(track),
    clips: track.clips.map((clip) => {
      const assetId = assetIdOf(ids, clip)
      const seen = assets[assetId] ?? { id: assetId, type: clip.type, ...(clip.url ? { url: clip.url } : {}), source: clipSource(clip), totalFrames: null }
      const hasAudio = seen.hasAudio ?? (clip as { hasAudio?: unknown }).hasAudio
      assets[assetId] = {
        ...seen,
        totalFrames: clip.type === 'image' ? null : Math.max(clip.frameCount, seen.totalFrames ?? 0),
        ...(typeof hasAudio === 'boolean' ? { hasAudio } : {}),
      }
      return readClip(clip, assetId, aspectRatio)
    }),
  }))
  return {
    fps: timeline.fps,
    durationFrames: computeTimelineDuration(timeline),
    ...frameSize(resolution, aspectRatio),
    tracks,
    textClips: timeline.textClips,
    transitions: timeline.transitions ?? [],
    assets,
  }
}
