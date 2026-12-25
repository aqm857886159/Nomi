import equal from 'fast-deep-equal'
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
  type TimelineTrack,
  type TimelineTransition,
} from '../timelineTypes'
import { byStart, nearestLegalStart, type Span } from './timelineGeometry'
import { freeId } from './timelineInspect'

// 存盘那份（version 1，轨道类型写旧名 image / video / audio）和内存那份之间只在这里换算。
// 比这一版新的 Nomi 写的东西不丢：读的时候把文件原样挂在每样东西自己身上，存的时候照它写，只改这一版动过的字段；行只用来定先后。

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

type SavedRecord = Record<string, unknown>
type SavedItem = object & { unseen?: SavedRecord }
/** 文件里的一行。before：这一版读成的样子（读不懂就是 null）；key：读成的那份在时间轴上的编号。 */
type SavedRow<T> = { raw: unknown; before: T | null; key: string }
type SavedTrackRow = { raw: unknown; key: string; clips: SavedRow<TimelineClip>[] }

/** 打开时文件的原样，存盘时照它写回。界面只看 unrecognized。 */
export type UnreadTimelineContent = {
  file: SavedRecord
  tracks: SavedTrackRow[]
  textClips: SavedRow<TimelineTextClip>[]
  transitions: SavedRow<TimelineTransition>[]
  /** 这一版认不出的全部内容，排好序连成一串；空串 = 没有。内容不变它就不变，与位置无关。 */
  unrecognized: string
  /** 该是列表、却不是列表的字段（空串 = 整条时间轴不是对象）：读不进来，由项目读取那一层隔离。 */
  malformed: Array<{ field: string; raw: unknown }>
}
type LoadedTimeline = { timeline: Composition & KernelTimeline; unread: UnreadTimelineContent | null }

const DEFAULT_TIMELINE_FPS = 30
const TRANSITION_TYPES: TimelineTransition['type'][] = ['cut', 'dissolve', 'fade', 'match_cut', 'whip_pan']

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

/** 没见过的类型读成硬切：成片画面不变，但它在接缝上占着位子，切、挪、删都跟着走，点加号是改它、不是再加一条。 */
function readTransition(input: unknown): TimelineTransition | null {
  const raw = asRecord(input)
  const fromClipId = trimmed(raw?.fromClipId)
  const toClipId = trimmed(raw?.toClipId)
  const type = trimmed(raw?.type)
  if (!raw || !fromClipId || !toClipId || !type) return null
  const durationFrames = Number.isInteger(raw.durationFrames) && Number(raw.durationFrames) > 0 ? Number(raw.durationFrames) : undefined
  return { fromClipId, toClipId, type: TRANSITION_TYPES.find((known) => known === type) ?? 'cut', ...(durationFrames ? { durationFrames } : {}) }
}

/** 这条轨收的片段。 */
const readOwnClip = (type: TimelineClipType) => (input: unknown): TimelineClip | null => {
  const clip = readClip(input, type)
  return clip?.type === type ? clip : null
}
const idOf = (item: { id: string }) => item.id
const seamOf = (item: TimelineTransition) => `${item.fromClipId} ${item.toClipId}`
/** 读一个列表只走这里：带着认不出的内容的，文件原样都在这一步挂上，读法自己不用记得。 */
const readRows = <T extends SavedItem>(list: unknown[], read: (raw: unknown) => T | null, keyOf: (item: T) => string): SavedRow<T>[] => list.map((raw) => {
  const item = read(raw)
  const before = item && unseenIn(raw, item).length > 0 ? { ...item, unseen: raw as SavedRecord } : item
  return { raw, before, key: before ? keyOf(before) : '' }
})

/** 文件里有、读成的那份里没有或对不上的内容。空值、写成字符串的数、首尾空格、收进范围的数都不算。 */
function unseenIn(raw: unknown, read: unknown): unknown[] {
  const [file, known] = [asRecord(raw), asRecord(read)]
  if (file && known) return Object.entries(file).flatMap(([key, value]) => unseenIn(value, known[key]).map((part) => [key, part]))
  const text = typeof raw === 'string' ? raw.trim() : raw
  const empty = text === null || text === undefined || text === '' || (typeof text === 'object' && Object.keys(text).length === 0)
  return empty || equal(text, read) || (typeof read === 'number' && Number.isFinite(Number(text))) ? [] : [raw]
}

const idsIn = (value: unknown): string[] => typeof value !== 'object' || !value ? [] : Object.entries(value)
  .flatMap(([key, entry]) => key === 'id' && typeof entry === 'string' ? [entry] : idsIn(entry))

type TrackDefinition = typeof TIMELINE_TRACK_DEFINITIONS[number]

/** 哪一行是哪条轨：先按编号认，再把剩下的同名旧类型认给还空着的轨。 */
function claimTracks(rows: unknown[]): Map<number, TrackDefinition> {
  const claimed = new Map<number, TrackDefinition>()
  for (const matches of [
    (track: SavedRecord, definition: TrackDefinition) => track.id === definition.id,
    (track: SavedRecord, definition: TrackDefinition) => track.type === definition.savedType,
  ]) {
    for (const definition of TIMELINE_TRACK_DEFINITIONS) {
      if ([...claimed.values()].includes(definition)) continue
      const index = rows.map(asRecord).findIndex((track, at) => track && !claimed.has(at) && matches(track, definition))
      if (index >= 0) claimed.set(index, definition)
    }
  }
  return claimed
}

const readSettings = (raw: SavedRecord): Omit<Composition, 'tracks' | 'textClips' | 'transitions' | 'unseen'> => ({
  version: 1,
  fps: readFps(raw.fps),
  aspect: isPreviewAspectRatio(raw.aspect) ? raw.aspect : DEFAULT_TIMELINE_PROFILE.aspect,
  aspectAuthority: raw.aspectAuthority === 'explicit' || raw.aspectAuthority === 'storyboard' ||
    raw.aspectAuthority === 'auto-first-visual' ? raw.aspectAuthority : DEFAULT_TIMELINE_PROFILE.aspectAuthority,
  resolution: raw.resolution === '720p' ? '720p' : DEFAULT_TIMELINE_PROFILE.resolution,
  quality: raw.quality === 'small' || raw.quality === 'high' ? raw.quality : DEFAULT_TIMELINE_PROFILE.quality,
  scale: Math.max(0.1, Number.isFinite(Number(raw.scale)) ? Number(raw.scale) : 1),
  playheadFrame: toFiniteNonNegativeInteger(raw.playheadFrame, 0),
})

/** 读入唯一入口。legacy：旧项目没有画幅字段时用来推断画幅的两份旧数据，只在缺字段时用一次。 */
export function loadTimeline(saved?: unknown, legacy: { previewAspect?: unknown; storyboardAspect?: unknown } = {}): LoadedTimeline {
  const file: SavedRecord = asRecord(saved) ?? {}
  const malformed: UnreadTimelineContent['malformed'] = saved === undefined || saved === null || asRecord(saved) ? [] : [{ field: '', raw: saved }]
  const listAt = (value: unknown, field: string) => {
    if (value !== undefined && value !== null && !Array.isArray(value)) malformed.push({ field, raw: value })
    return asArray(value)
  }
  const savedTracks = listAt(file.tracks, 'tracks')
  const claimed = claimTracks(savedTracks)
  const trackRows = savedTracks.map((raw, index): SavedTrackRow => {
    const definition = claimed.get(index)
    return definition
      ? { raw, key: definition.id, clips: readRows(listAt((raw as SavedRecord).clips, `tracks[${index}].clips`), readOwnClip(definition.savedType), idOf) }
      : { raw, key: '', clips: [] }
  })
  const textRows = readRows(listAt(file.textClips, 'textClips'), readTextClip, idOf)
  const transitionRows = readRows(listAt(file.transitions, 'transitions'), readTransition, seamOf)

  // 轨的编号、类型和显示名由程序给，版本号不拿来判断：这几样和这一版不同不算认不出。
  const { version: _version, tracks: _tracks, textClips: _textClips, transitions: _transitions, ...fileSettings } = file
  const settings = readSettings(file)
  const unseen = [
    ...unseenIn(fileSettings, settings),
    ...trackRows.flatMap(({ raw, key, clips }) => {
      if (!key) return unseenIn(raw, null)
      const { id: _id, type: _type, label: _label, clips: _clips, ...rest } = raw as SavedRecord
      return [...unseenIn(rest, {}), ...clips.flatMap((row) => unseenIn(row.raw, row.before))]
    }),
    ...[...textRows, ...transitionRows].flatMap((row) => unseenIn(row.raw, row.before)),
  ]
  const unseenIds = [...new Set(idsIn(unseen))]

  /**
   * 老项目里重复的编号（旧版每次启动从 1 重数）：先到的不动，后面的接 ~2、~3，跳过已被占用的。
   * 只看文件内容，所以同一份文件读几次编号都一样；转场仍指着先到的那段。
   */
  const taken = new Set([...unseenIds, ...[...trackRows.flatMap((track) => track.clips), ...textRows].map((row) => row.key)])
  const seen = new Set<string>()
  const known = <T extends Span & { id: string }>(rows: SavedRow<T>[]): T[] => rows
    .flatMap((row) => row.before ? [{ row, item: row.before }] : [])
    .sort((left, right) => byStart(left.item, right.item))
    .map(({ row, item }) => {
      if (seen.has(item.id)) {
        row.key = freeId(taken, item.id, '~')
        taken.add(row.key)
      }
      seen.add(row.key)
      return row.key === item.id ? item : { ...item, id: row.key }
    })
  const tracks = TIMELINE_TRACK_DEFINITIONS.map(({ savedType: _savedType, ...track }) => (
    { ...track, clips: known(trackRows.find((row) => row.key === track.id)?.clips ?? []) }
  ))
  const textClips = known(textRows).reduce<TimelineTextClip[]>((placed, clip) => {
    const duration = Math.max(1, clip.endFrame - clip.startFrame)
    const startFrame = nearestLegalStart(placed, duration, clip.startFrame)
    placed.push({ ...clip, startFrame, endFrame: startFrame + duration })
    return placed
  }, [])
  const transitions = transitionRows.flatMap((row) => row.before ?? [])

  const composition: Composition = {
    ...settings,
    tracks,
    textClips,
    ...(transitions.length ? { transitions } : {}),
    ...(unseenIds.length ? { unseen: unseenIds } : {}),
  }
  const timeline = (file.aspect === undefined || file.aspect === null ? inferLegacyAspect(composition, legacy) : composition) as Composition & KernelTimeline
  // 文件里现有的每一项，这一版自己写出来都逐字节相同：不用记原样（缺的项照常补上）。
  const ours = Object.fromEntries(Object.entries(saveTimeline(timeline, null)).filter(([key]) => key in file))
  if (malformed.length === 0 && unseen.length === 0 && JSON.stringify(ours) === JSON.stringify(file)) return { timeline, unread: null }
  const unrecognized = [...new Set(unseen.map((part) => JSON.stringify(part)))].sort().join('\n')
  return { timeline, unread: { file, tracks: trackRows, textClips: textRows, transitions: transitionRows, unrecognized, malformed } }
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

/** 三方合并：没改过的照文件原样，改过的写现在的，去掉的去掉，文件里不认识的字段留在原位。force：没改过的也写现在的。 */
function patch(raw: unknown, before: unknown, now: unknown, force = false): unknown {
  if (!force && equal(before, now)) return raw
  const [file, next, was = {}] = [asRecord(raw), asRecord(now), asRecord(before) ?? undefined]
  if (!file || !next) return now
  const kept = Object.entries(file).flatMap(([key, value]) => {
    if (key in next) return [[key, patch(value, was[key], next[key], force)]]
    return key in was ? [] : [[key, value]]
  })
  const added = Object.entries(next).filter(([key, value]) => !(key in file) && (force || !equal(was[key], value)))
  return Object.fromEntries([...kept, ...added])
}

/** 改过的一行。写完读回来要正好是现在这样；对不上（淡出随长度收放）就把认得的字段全写成现在的。 */
function writeItem(raw: unknown, item: SavedItem, read: (raw: unknown) => SavedItem | null): unknown {
  const known = ({ unseen: _unseen, ...rest }: SavedItem) => rest
  const [before, now] = [known(read(raw) ?? {}), known(item)]
  const merged = patch(raw, before, now)
  return equal(known(read(merged) ?? {}), now) ? merged : patch(raw, before, now, true)
}

/**
 * 按文件里的行次序写回：读不懂的整行原样，删掉的不写，新加的接在后面。
 * 每样东西照自己身上的原样写，行只管它排第几个：编号、接缝换了也不会丢；删了又在原处新建的，不捡回旧内容。
 */
function writeRows<T extends SavedItem>(rows: SavedRow<T>[], items: readonly T[], read: (raw: unknown) => T | null, keyOf: (item: T) => string): unknown[] {
  const added = [...items]
  const write = (item: T, raw: unknown = item.unseen) => raw ? writeItem(raw, item, read) : item
  const written = rows.flatMap(({ raw, before, key }) => {
    if (!before) return [raw]
    const own = added.findIndex((item) => keyOf(item) === key)
    const at = own < 0 ? added.findIndex((item) => item.unseen && equal(item.unseen, raw)) : own
    return at < 0 ? [] : added.splice(at, 1).map((item) => write(item, item.unseen ?? (before.unseen ? undefined : raw)))
  })
  return [...written, ...added.map((item) => write(item))]
}

/** 文件里那个字段不是列表，这一版又没往里放东西：照原样。 */
const orMalformed = (written: unknown[], saved: unknown, empty = written.length === 0) => empty && saved && !Array.isArray(saved) ? saved as unknown[] : written

/** 写回旧格式。没有认不出的内容时，字段名、顺序和以前一样；有就照文件的行和字段写，轨也按文件里的次序。 */
export function saveTimeline(timeline: KernelTimeline, unread: UnreadTimelineContent | null, scale = (timeline as Composition).scale): SavedTimeline {
  const { tracks: _tracks, textClips: _textClips, transitions: _transitions, unseen: _unseen, ...settings } = timeline as Composition & KernelTimeline
  const file = unread?.file ?? {}
  const rows = unread?.tracks ?? []
  const writeTrack = (track: TimelineTrack, row?: SavedTrackRow): SavedTimelineTrack => {
    const saved = row ? row.raw as SavedRecord : { id: track.id, type: savedTrackType(track), label: track.label }
    // 换了画面类型的那一段换过轨：文件原样照它原来的类型读，认得的旧设置才去得掉。
    const read = (raw: unknown) => readClip(raw, savedTrackType(track))
    return { ...saved, clips: orMalformed(writeRows(row?.clips ?? [], track.clips, read, idOf), saved.clips) }
  }
  const tracks = [
    ...rows.map((row) => {
      const track = timeline.tracks.find((item) => item.id === row.key)
      return track ? writeTrack(track, row) : row.raw
    }),
    ...timeline.tracks.filter((track) => !rows.some((row) => row.key === track.id)).map((track) => writeTrack(track)),
  ]
  const transitions = writeRows(unread?.transitions ?? [], timeline.transitions ?? [], readTransition, seamOf)
  const now = {
    ...settings,
    scale,
    tracks: orMalformed(tracks, file.tracks, timeline.tracks.every((track) => track.clips.length === 0)),
    textClips: orMalformed(writeRows(unread?.textClips ?? [], timeline.textClips, readTextClip, idOf), file.textClips),
    ...(timeline.transitions || file.transitions ? { transitions: orMalformed(transitions, file.transitions) } : {}),
  }
  const before = Object.fromEntries(Object.entries(readSettings(file)).filter(([key]) => key in file))
  return patch(file, before, now) as SavedTimeline
}
