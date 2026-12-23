import { isPreviewAspectRatio } from '../../preview/previewAspectRatios'
import { resolveClipAudio } from '../clipAudio'
import { resolveClipFraming, type ClipFraming } from '../clipFraming'
import { resolveCompositionAspect, type Composition } from '../composition'
import { clampScale } from '../overlayTransform'
import { DEFAULT_TIMELINE_PROFILE, toFiniteNonNegativeInteger } from '../timelineMath'
import {
  TIMELINE_TRACK_DEFINITIONS,
  savedTrackType,
  type TimelineClip,
  type TimelineClipAudio,
  type TimelineClipType,
  type TimelineState,
  type TimelineTextClip,
  type TimelineTransition,
} from '../timelineTypes'
import { nearestLegalStart } from './timelineGeometry'

// 存盘那份（version 1，轨道类型写旧名 image / video / audio）和内存那份之间只在这里换算。
// 认不出的内容不丢：读的时候单独留着，存的时候原样放回原位。

declare class KernelStamp { private readonly stampedByKernel: true }
/** 只有 kernel/ 里的几个入口能造出这种时间轴；手拼一个对象、或在别处改一个字段，类型都对不上。 */
export type KernelTimeline = TimelineState & KernelStamp

/** 文件里的一条轨：可能是别的版本写的，所以字段都可能没有。要读内容先过 loadTimeline。 */
type SavedTimelineTrack = { id?: string; type?: string; label?: string; clips?: unknown[] }
export type SavedTimeline = Omit<Composition, 'tracks' | 'textClips' | 'transitions'> & {
  tracks: SavedTimelineTrack[]
  textClips: unknown[]
  transitions?: unknown[]
}

/** 文件里有、现在认不出的内容。界面不显示，只负责存回去还在。 */
export type UnreadTimelineContent = {
  tracks: Array<{ index: number; raw: object }>
  clips: Array<{ trackId: string; raw: object }>
  textClips: object[]
  transitions: object[]
}
type LoadedTimeline = { timeline: Composition & KernelTimeline; unread: UnreadTimelineContent | null }
type SavedRecord = Record<string, unknown>

const DEFAULT_TIMELINE_FPS = 30
const TRANSITION_TYPES = ['cut', 'dissolve', 'fade', 'match_cut', 'whip_pan']

const asRecord = (value: unknown): SavedRecord | null => value && typeof value === 'object' && !Array.isArray(value) ? value as SavedRecord : null
const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const trimmed = (value: unknown): string => typeof value === 'string' ? value.trim() : ''

/** 非正 / 非有限值回退默认 30；其余原样留着（导出维度、时长、adelay 都按它走）。 */
function readFps(value: unknown): number {
  const next = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(next) && next > 0 ? next : DEFAULT_TIMELINE_FPS
}

function readClip(input: unknown, fallbackType: TimelineClipType): TimelineClip | null {
  const raw = asRecord(input)
  const id = trimmed(raw?.id)
  const sourceNodeId = trimmed(raw?.sourceNodeId)
  if (!raw || !id || !sourceNodeId) return null
  const type = raw.type === 'image' || raw.type === 'video' || raw.type === 'audio' ? raw.type : fallbackType
  const startFrame = toFiniteNonNegativeInteger(raw.startFrame, 0)
  const rawFrameCount = toFiniteNonNegativeInteger(raw.frameCount, 0)
  const endFrame = Math.max(startFrame, toFiniteNonNegativeInteger(raw.endFrame, startFrame + rawFrameCount))
  return {
    id,
    type,
    sourceNodeId,
    label: trimmed(raw.label),
    startFrame,
    // video/audio 的 frameCount 是素材全长（可 > 可见窗口），不能用它撑大 endFrame；
    // endFrame 缺省时已由上方 startFrame + rawFrameCount 兜底。
    endFrame,
    frameCount: Math.max(0, rawFrameCount || endFrame - startFrame),
    offsetStartFrame: toFiniteNonNegativeInteger(raw.offsetStartFrame, 0),
    offsetEndFrame: toFiniteNonNegativeInteger(raw.offsetEndFrame, 0),
    ...(trimmed(raw.url) ? { url: trimmed(raw.url) } : {}),
    ...(trimmed(raw.thumbnailUrl) ? { thumbnailUrl: trimmed(raw.thumbnailUrl) } : {}),
    ...(type !== 'audio' && typeof raw.sourceAspectRatio === 'number' &&
      Number.isFinite(raw.sourceAspectRatio) && raw.sourceAspectRatio > 0 ? { sourceAspectRatio: raw.sourceAspectRatio } : {}),
    ...(type !== 'image' && asRecord(raw.audio)
      ? { audio: resolveClipAudio(raw.audio as TimelineClipAudio, endFrame - startFrame) }
      : {}),
    // 取景随时间轴落盘：有才挂，缺省不挂 → 切项目 / 重载不蒸发。
    ...(raw.framing && typeof raw.framing === 'object'
      ? { framing: resolveClipFraming({ framing: raw.framing as Partial<ClipFraming> }) }
      : {}),
  }
}

function readUnitInterval(value: unknown): number | null {
  const next = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : null
}

function readTextClip(input: unknown): TimelineTextClip | null {
  const raw = asRecord(input)
  const id = trimmed(raw?.id)
  if (!raw || !id) return null
  const startFrame = toFiniteNonNegativeInteger(raw.startFrame, 0)
  const clip: TimelineTextClip = {
    id,
    ...(trimmed(raw.sourceNodeId) ? { sourceNodeId: trimmed(raw.sourceNodeId) } : {}),
    text: typeof raw.text === 'string' ? raw.text : '',
    style: raw.style === 'title' ? 'title' : 'caption',
    startFrame,
    endFrame: Math.max(startFrame + 1, toFiniteNonNegativeInteger(raw.endFrame, startFrame + 1)),
  }
  // 通用变换（可选）：旧 clip 没有就不挂，渲染时回退预设位。
  const position = raw.position && typeof raw.position === 'object' ? raw.position as SavedRecord : null
  const x = position && readUnitInterval(position.x)
  const y = position && readUnitInterval(position.y)
  if (x !== null && y !== null) clip.position = { x, y }
  if (Number.isFinite(Number(raw.scale))) clip.scale = clampScale(Number(raw.scale))
  if (Number.isFinite(Number(raw.rotation))) clip.rotation = Number(raw.rotation)
  if (typeof raw.fontFamily === 'string' && raw.fontFamily) clip.fontFamily = raw.fontFamily
  return clip
}

function readTransition(input: unknown): TimelineTransition | null {
  const raw = asRecord(input)
  const fromClipId = trimmed(raw?.fromClipId)
  const toClipId = trimmed(raw?.toClipId)
  if (!raw || !fromClipId || !toClipId || !TRANSITION_TYPES.includes(String(raw.type))) return null
  const durationFrames = Number.isInteger(raw.durationFrames) && Number(raw.durationFrames) > 0 ? Number(raw.durationFrames) : undefined
  return { fromClipId, toClipId, type: raw.type as TimelineTransition['type'], ...(durationFrames ? { durationFrames } : {}) }
}

/** 能读懂的进 known，读不懂但有内容的原样进 unread。 */
function readEach<T>(values: unknown[], read: (value: unknown) => T | null, keep: (raw: object) => void): T[] {
  return values.flatMap((value) => {
    const known = read(value)
    if (known) return [known]
    if (asRecord(value)) keep(value as object)
    return []
  })
}

/**
 * 老项目里重复的编号（旧版每次启动从 1 重数）：先到的不动，后面的接 ~2、~3，跳过已被占用的。
 * 只看文件内容，所以同一份文件读几次编号都一样；转场仍指着先到的那段。
 */
function separateDuplicateIds<T extends { id: string }>(items: T[], seen: Set<string>, taken: Set<string>): T[] {
  return items.map((item) => {
    if (!seen.has(item.id)) { seen.add(item.id); return item }
    let copy = 2
    while (taken.has(`${item.id}~${copy}`)) copy += 1
    const id = `${item.id}~${copy}`
    taken.add(id)
    seen.add(id)
    return { ...item, id }
  })
}

const byStart = (left: { startFrame: number }, right: { startFrame: number }) => left.startFrame - right.startFrame

/** 读入唯一入口。legacy：旧项目没有画幅字段时用来推断画幅的两份旧数据，只在缺字段时用一次。 */
export function loadTimeline(saved?: unknown, legacy: { previewAspect?: unknown; storyboardAspect?: unknown } = {}): LoadedTimeline {
  const raw: SavedRecord = asRecord(saved) ?? {}
  const unread: UnreadTimelineContent = { tracks: [], clips: [], textClips: [], transitions: [] }

  // 先按编号认轨，再把剩下的同名旧类型认给还空着的轨；认不出的整条留着。
  const savedTracks = asArray(raw.tracks).map(asRecord)
  const claimed = new Map<string, number>()
  for (const matches of [
    (track: SavedRecord, definition: typeof TIMELINE_TRACK_DEFINITIONS[number]) => track.id === definition.id,
    (track: SavedRecord, definition: typeof TIMELINE_TRACK_DEFINITIONS[number]) => track.type === definition.savedType,
  ]) {
    for (const definition of TIMELINE_TRACK_DEFINITIONS) {
      if (claimed.has(definition.id)) continue
      const index = savedTracks.findIndex((track, at) => track && ![...claimed.values()].includes(at) && matches(track, definition))
      if (index >= 0) claimed.set(definition.id, index)
    }
  }
  savedTracks.forEach((track, index) => {
    if (track && ![...claimed.values()].includes(index)) unread.tracks.push({ index, raw: track })
  })

  const readTracks = TIMELINE_TRACK_DEFINITIONS.map(({ savedType, ...track }) => {
    const source = savedTracks[claimed.get(track.id) ?? -1]
    const readOwn = (value: unknown) => {
      const clip = readClip(value, savedType)
      return clip?.type === savedType ? clip : null
    }
    return { ...track, clips: readEach(asArray(source?.clips), readOwn, (clip) => unread.clips.push({ trackId: track.id, raw: clip })).sort(byStart) }
  })
  const readTextClips = readEach(asArray(raw.textClips), readTextClip, (clip) => unread.textClips.push(clip)).sort(byStart)

  const taken = new Set([...readTracks.flatMap((track) => track.clips), ...readTextClips].map((clip) => clip.id))
  const seen = new Set<string>()
  const tracks = readTracks.map((track) => ({ ...track, clips: separateDuplicateIds(track.clips, seen, taken) }))
  const textClips = separateDuplicateIds(readTextClips, seen, taken).reduce<TimelineTextClip[]>((placed, clip) => {
    const duration = Math.max(1, clip.endFrame - clip.startFrame)
    const startFrame = nearestLegalStart(placed, duration, clip.startFrame)
    placed.push({ ...clip, startFrame, endFrame: startFrame + duration })
    return placed
  }, [])
  const transitions = readEach(asArray(raw.transitions), readTransition, (transition) => unread.transitions.push(transition))

  const timeline: Composition = {
    version: 1,
    fps: readFps(raw.fps),
    aspect: isPreviewAspectRatio(raw.aspect) ? raw.aspect : DEFAULT_TIMELINE_PROFILE.aspect,
    aspectAuthority: raw.aspectAuthority === 'explicit' || raw.aspectAuthority === 'storyboard' ||
      raw.aspectAuthority === 'auto-first-visual' ? raw.aspectAuthority : DEFAULT_TIMELINE_PROFILE.aspectAuthority,
    resolution: raw.resolution === '720p' ? '720p' : DEFAULT_TIMELINE_PROFILE.resolution,
    quality: raw.quality === 'small' || raw.quality === 'high' ? raw.quality : DEFAULT_TIMELINE_PROFILE.quality,
    scale: Math.max(0.1, Number.isFinite(Number(raw.scale)) ? Number(raw.scale) : 1),
    playheadFrame: toFiniteNonNegativeInteger(raw.playheadFrame, 0),
    tracks,
    textClips,
    ...(transitions.length ? { transitions } : {}),
  }
  return {
    timeline: (isPreviewAspectRatio(raw.aspect) ? timeline : inferLegacyAspect(timeline, legacy)) as Composition & KernelTimeline,
    unread: Object.values(unread).some((items) => items.length > 0) ? unread : null,
  }
}

/** Only old records need inference. Reopening a saved composition must not replay storyboard edits. */
function inferLegacyAspect(timeline: Composition, legacy: { previewAspect?: unknown; storyboardAspect?: unknown }): Composition {
  const preview = asRecord(legacy.previewAspect)
  if (preview?.source === 'manual' && isPreviewAspectRatio(preview.ratio)) {
    return resolveCompositionAspect({ kind: 'explicit', current: timeline, aspectRatio: preview.ratio })
  }
  if (isPreviewAspectRatio(legacy.storyboardAspect)) {
    return resolveCompositionAspect({ kind: 'storyboard', current: timeline, aspectRatio: legacy.storyboardAspect })
  }
  if (preview?.source === 'auto' && isPreviewAspectRatio(preview.ratio)) {
    return { ...timeline, aspect: preview.ratio, aspectAuthority: 'auto-first-visual' }
  }
  return timeline
}

export const createDefaultTimeline = (): Composition & KernelTimeline => loadTimeline().timeline

/** 写回旧格式。字段名、顺序和以前一样；读的时候留下的内容放回原位。 */
export function saveTimeline(timeline: KernelTimeline, unread: UnreadTimelineContent | null): SavedTimeline {
  const { tracks: _tracks, textClips: _textClips, transitions: _transitions, ...rest } = timeline as Composition & KernelTimeline
  const tracks: SavedTimelineTrack[] = timeline.tracks.map((track) => ({
    id: track.id,
    type: savedTrackType(track),
    label: track.label,
    clips: [...track.clips, ...(unread?.clips ?? []).filter((entry) => entry.trackId === track.id).map((entry) => entry.raw)],
  }))
  for (const { index, raw } of unread?.tracks ?? []) tracks.splice(index, 0, raw)
  const transitions = [...(timeline.transitions ?? []), ...(unread?.transitions ?? [])]
  return {
    ...rest,
    tracks,
    textClips: [...timeline.textClips, ...(unread?.textClips ?? [])],
    ...(timeline.transitions || transitions.length ? { transitions } : {}),
  }
}
