import equal from 'fast-deep-equal'
import { captionLookSchema } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { TRANSITION_TYPES } from '../../../../electron/shared/timeline/transitionTypes'
import {
  asSavedArray as asArray,
  asSavedRecord as asRecord,
  formatUnrecognized,
  idsIn,
  orMalformed,
  patchSaved as patch,
  readRows,
  trimmedText as trimmed,
  unseenIn,
  writeRows,
  type SavedFormMalformed,
  type SavedRecord,
  type SavedRow,
} from '../../project/savedFormMerge'
import { isPreviewAspectRatio } from '../../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import { resolveClipAudio } from '../clipAudio'
import { cleanFraming, type ClipFraming, type ClipFramings } from '../clipFraming'
import { primaryAspect, viewedAspect, type Composition } from '../composition'
import { clampScale } from '../overlayTransform'
import { DEFAULT_TIMELINE_PROFILE, toFiniteNonNegativeInteger } from '../timelineMath'
import {
  TIMELINE_TRACK_DEFINITIONS,
  savedTrackType,
  type TimelineAudioRole,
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
type SavedTimelineTrack = { id?: string; type?: string; label?: string; audioRole?: string; clips?: unknown[] }
type SavedSettings = Omit<Composition, 'aspects' | 'viewAspect' | 'tracks' | 'textClips' | 'transitions' | 'unseen'> & {
  /** 主画幅。老版本只认得这一种。 */
  aspect: PreviewAspectRatio
  /** 另外还留着哪几种，正在看哪种（看着主画幅不写）。只有一种画幅的项目没有这两样，和老版本写的一模一样。 */
  otherAspects?: PreviewAspectRatio[]
  viewAspect?: PreviewAspectRatio
}
/** 文件里的一段。framing 是主画幅里的黑边、大小、位置（老版本认得的那份），framingIn 是别的画幅的。 */
type SavedClip = Omit<TimelineClip, 'framings'> & { framing?: ClipFraming; framingIn?: ClipFramings }
export type SavedTimeline = SavedSettings & {
  tracks: SavedTimelineTrack[]
  textClips: unknown[]
  transitions?: unknown[]
}

type SavedTrackRow = { raw: unknown; key: string; clips: SavedRow<SavedClip>[] }

/** 打开时文件的原样，存盘时照它写回。界面只看 unrecognized。 */
export type UnreadTimelineContent = {
  file: SavedRecord
  tracks: SavedTrackRow[]
  textClips: SavedRow<TimelineTextClip>[]
  transitions: SavedRow<TimelineTransition>[]
  /** 这一版认不出的全部内容，排好序连成一串；空串 = 没有。内容不变它就不变，与位置无关。 */
  unrecognized: string
  /** 该是列表、却不是列表的字段（空串 = 整条时间轴不是对象）：读不进来，由项目读取那一层隔离。 */
  malformed: SavedFormMalformed[]
}
type LoadedTimeline = { timeline: Composition & KernelTimeline; unread: UnreadTimelineContent | null }

const DEFAULT_TIMELINE_FPS = 30
const AUDIO_ROLES: readonly TimelineAudioRole[] = ['voiceover', 'bgm', 'sfx', 'other']
const readAudioRole = (value: unknown): TimelineAudioRole | undefined => AUDIO_ROLES.find((role) => role === value)

/** 非正 / 非有限值回退默认 30；其余原样留着（导出维度、时长、adelay 都按它走）。 */
function readFps(value: unknown): number {
  const next = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(next) && next > 0 ? next : DEFAULT_TIMELINE_FPS
}

const readFraming = (value: unknown): ClipFraming | undefined => value && typeof value === 'object' ? cleanFraming(value as Partial<ClipFraming>) : undefined

function readFramingIn(value: unknown): ClipFramings | undefined {
  const known = Object.entries(asRecord(value) ?? {}).flatMap(([key, saved]) => {
    const framing = key === 'every' || isPreviewAspectRatio(key) ? readFraming(saved) : undefined
    return framing ? [[key, framing]] : []
  })
  return known.length ? Object.fromEntries(known) : undefined
}

/** 主画幅的那份写在老字段里，老版本才看得到；只有几种共用的那份时，老字段也照抄一份。 */
function clipToSaved({ framings, ...clip }: TimelineClip, primary: PreviewAspectRatio): SavedClip {
  const { [primary]: own, ...framingIn } = framings ?? {}
  const framing = own ?? framingIn.every
  return { ...clip, ...(framing ? { framing } : {}), ...(Object.keys(framingIn).length ? { framingIn } : {}) }
}

function clipFromSaved({ framing, framingIn, ...clip }: SavedClip, primary: PreviewAspectRatio): TimelineClip {
  const framings = { ...framingIn, ...(framing && !equal(framing, framingIn?.every) ? { [primary]: framing } : {}) }
  return { ...clip, ...(Object.keys(framings).length ? { framings } : {}) }
}

function readClip(input: unknown, fallbackType: TimelineClipType): SavedClip | null {
  const raw = asRecord(input)
  const id = trimmed(raw?.id)
  const sourceNodeId = trimmed(raw?.sourceNodeId)
  if (!raw || !id || !sourceNodeId) return null
  const type = raw.type === 'image' || raw.type === 'video' || raw.type === 'audio' ? raw.type : fallbackType
  const startFrame = toFiniteNonNegativeInteger(raw.startFrame, 0)
  const rawFrameCount = toFiniteNonNegativeInteger(raw.frameCount, 0)
  const endFrame = Math.max(startFrame, toFiniteNonNegativeInteger(raw.endFrame, startFrame + rawFrameCount))
  const framing = readFraming(raw.framing)
  const framingIn = readFramingIn(raw.framingIn)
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
    ...(framing ? { framing } : {}),
    ...(framingIn ? { framingIn } : {}),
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
    ...(raw.spoken === true ? { spoken: true } : {}),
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
  const look = asRecord(raw.look)
  if (typeof look?.preset === 'string') {
    const parsed = captionLookSchema.safeParse(look)
    clip.look = parsed.success ? parsed.data : { preset: look.preset }
  }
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
const readOwnClip = (type: TimelineClipType) => (input: unknown): SavedClip | null => {
  const clip = readClip(input, type)
  return clip?.type === type ? clip : null
}
const idOf = (item: { id: string }) => item.id
const seamOf = (item: TimelineTransition) => `${item.fromClipId} ${item.toClipId}`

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

/** 读成的字段和次序就是存盘的字段和次序。 */
const readSettings = (raw: SavedRecord): SavedSettings => ({
  version: 1,
  fps: readFps(raw.fps),
  ...readAspects(raw),
  aspectAuthority: raw.aspectAuthority === 'explicit' || raw.aspectAuthority === 'storyboard' ||
    raw.aspectAuthority === 'auto-first-visual' ? raw.aspectAuthority : DEFAULT_TIMELINE_PROFILE.aspectAuthority,
  resolution: raw.resolution === '720p' ? '720p' : DEFAULT_TIMELINE_PROFILE.resolution,
  quality: raw.quality === 'small' || raw.quality === 'high' ? raw.quality : DEFAULT_TIMELINE_PROFILE.quality,
  scale: Math.max(0.1, Number.isFinite(Number(raw.scale)) ? Number(raw.scale) : 1),
  playheadFrame: toFiniteNonNegativeInteger(raw.playheadFrame, 0),
})

function readAspects(raw: SavedRecord): Pick<SavedSettings, 'aspect' | 'otherAspects' | 'viewAspect'> {
  const aspect = isPreviewAspectRatio(raw.aspect) ? raw.aspect : DEFAULT_TIMELINE_PROFILE.aspects[0]
  const others = [...new Set(asArray(raw.otherAspects))].filter(isPreviewAspectRatio).filter((other) => other !== aspect)
  const view = others.find((other) => other === raw.viewAspect)
  return { aspect, ...(others.length ? { otherAspects: others } : {}), ...(view ? { viewAspect: view } : {}) }
}

/** 以后的版本可能有这一版没见过的画幅：改有哪几种的时候也留着。 */
const withUnknownAspects = (settings: SavedSettings, file: SavedRecord): SavedSettings => {
  const unknown = asArray(file.otherAspects).filter((aspect) => !isPreviewAspectRatio(aspect)) as PreviewAspectRatio[]
  return unknown.length ? { ...settings, otherAspects: [...settings.otherAspects ?? [], ...unknown] } : settings
}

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
  const claimedIds = new Set<string>([...claimed.values()].map((definition) => definition.id))
  const trackRows = savedTracks.map((raw, index): SavedTrackRow => {
    const definition = claimed.get(index)
    if (definition) {
      return { raw, key: definition.id, clips: readRows(listAt((raw as SavedRecord).clips, `tracks[${index}].clips`), readOwnClip(definition.savedType), idOf) }
    }
    const record = asRecord(raw)
    const id = trimmed(record?.id)
    if (record && record.type === 'audio' && id && !claimedIds.has(id)) {
      claimedIds.add(id)
      return { raw, key: id, clips: readRows(listAt(record.clips, `tracks[${index}].clips`), readOwnClip('audio'), idOf) }
    }
    return { raw, key: '', clips: [] }
  })
  const textRows = readRows(listAt(file.textClips, 'textClips'), readTextClip, idOf)
  const transitionRows = readRows(listAt(file.transitions, 'transitions'), readTransition, seamOf)

  // 轨的编号、类型和显示名由程序给，版本号不拿来判断：这几样和这一版不同不算认不出。
  const { version: _version, tracks: _tracks, textClips: _textClips, transitions: _transitions, ...fileSettings } = file
  // 先定主画幅，再读片段：老字段里的黑边记的是主画幅的，早年的项目没有画幅字段，要从旧数据里推出来。
  const fileProfile = readSettings(file)
  const { aspect: primary, otherAspects = [], viewAspect, ...settings } = file.aspect === undefined || file.aspect === null ? inferLegacyAspect(fileProfile, legacy) : fileProfile
  const unseen = [
    ...unseenIn(fileSettings, fileProfile),
    ...trackRows.flatMap(({ raw, key, clips }) => {
      if (!key) return unseenIn(raw, null)
      const { id: _id, type: _type, label: _label, audioRole: rawRole, clips: _clips, ...rest } = raw as SavedRecord
      const audioRole = (raw as SavedRecord).type === 'audio' || key === 'audioTrack' ? readAudioRole(rawRole) : undefined
      return [
        ...unseenIn(rest, {}),
        ...(rawRole !== undefined ? unseenIn({ audioRole: rawRole }, audioRole ? { audioRole } : {}) : []),
        ...clips.flatMap((row) => unseenIn(row.raw, row.before)),
      ]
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
  const rowRole = (row?: SavedTrackRow) => {
    const role = readAudioRole(asRecord(row?.raw)?.audioRole)
    return role ? { audioRole: role } : {}
  }
  const builtInIds = new Set<string>(TIMELINE_TRACK_DEFINITIONS.map((definition) => definition.id))
  const tracks: TimelineTrack[] = [
    ...TIMELINE_TRACK_DEFINITIONS.map(({ savedType: _savedType, ...track }) => {
      const row = trackRows.find((item) => item.key === track.id)
      return { ...track, ...(track.type === 'audio' ? rowRole(row) : {}), clips: known(row?.clips ?? []).map((clip) => clipFromSaved(clip, primary)) }
    }),
    ...trackRows
      .filter((row) => row.key && !builtInIds.has(row.key))
      .map((row) => ({
        id: row.key,
        type: 'audio' as const,
        label: trimmed(asRecord(row.raw)?.label) || row.key,
        ...rowRole(row),
        clips: known(row.clips).map((clip) => clipFromSaved(clip, primary)),
      })),
  ]
  const textClips = known(textRows).reduce<TimelineTextClip[]>((placed, clip) => {
    const duration = Math.max(1, clip.endFrame - clip.startFrame)
    const startFrame = nearestLegalStart(placed, duration, clip.startFrame)
    placed.push({ ...clip, startFrame, endFrame: startFrame + duration })
    return placed
  }, [])
  const transitions = transitionRows.flatMap((row) => row.before ?? [])

  const composition: Composition = {
    ...settings,
    aspects: [primary, ...otherAspects],
    ...(viewAspect ? { viewAspect } : {}),
    tracks,
    textClips,
    ...(transitions.length ? { transitions } : {}),
    ...(unseenIds.length ? { unseen: unseenIds } : {}),
  }
  const timeline = composition as Composition & KernelTimeline
  // 文件里现有的每一项，这一版自己写出来都逐字节相同：不用记原样（缺的项照常补上）。
  const ours = Object.fromEntries(Object.entries(saveTimeline(timeline, null)).filter(([key]) => key in file))
  if (malformed.length === 0 && unseen.length === 0 && JSON.stringify(ours) === JSON.stringify(file)) return { timeline, unread: null }
  const unrecognized = formatUnrecognized(unseen)
  return { timeline, unread: { file, tracks: trackRows, textClips: textRows, transitions: transitionRows, unrecognized, malformed } }
}

/** Only old records need inference. Reopening a saved composition must not replay storyboard edits. */
function inferLegacyAspect(settings: SavedSettings, legacy: { previewAspect?: unknown; storyboardAspect?: unknown }): SavedSettings {
  const preview = asRecord(legacy.previewAspect)
  if (preview?.source === 'manual' && isPreviewAspectRatio(preview.ratio)) {
    return { ...settings, aspect: preview.ratio, aspectAuthority: 'explicit' }
  }
  if (isPreviewAspectRatio(legacy.storyboardAspect)) {
    return settings.aspectAuthority === 'explicit' ? settings : { ...settings, aspect: legacy.storyboardAspect, aspectAuthority: 'storyboard' }
  }
  if (preview?.source === 'auto' && isPreviewAspectRatio(preview.ratio)) {
    return { ...settings, aspect: preview.ratio, aspectAuthority: 'auto-first-visual' }
  }
  return settings
}

export const createDefaultTimeline = (): Composition & KernelTimeline => loadTimeline().timeline

/** 写回旧格式。没有认不出的内容时，字段名、顺序和以前一样；有就照文件的行和字段写，轨也按文件里的次序。 */
export function saveTimeline(timeline: KernelTimeline, unread: UnreadTimelineContent | null, scale = (timeline as Composition).scale): SavedTimeline {
  const { fps, aspectAuthority, resolution, quality, playheadFrame, aspects } = timeline as Composition & KernelTimeline
  const primary = primaryAspect(timeline)
  const viewAspect = viewedAspect(timeline)
  const file = unread?.file ?? {}
  const rows = unread?.tracks ?? []
  const writeTrack = (track: TimelineTrack, row?: SavedTrackRow): SavedTimelineTrack => {
    const saved = row ? row.raw as SavedRecord : {
      id: track.id,
      type: savedTrackType(track),
      label: track.label,
      ...(track.audioRole ? { audioRole: track.audioRole } : {}),
    }
    // 换了画面类型的那一段换过轨：文件原样照它原来的类型读，认得的旧设置才去得掉。
    const read = (raw: unknown) => readClip(raw, savedTrackType(track))
    return { ...saved, clips: orMalformed(writeRows(row?.clips ?? [], track.clips.map((clip) => clipToSaved(clip, primary)), read, idOf), saved.clips) }
  }
  const tracks = [
    ...rows.map((row) => {
      const track = timeline.tracks.find((item) => item.id === row.key)
      return track ? writeTrack(track, row) : row.raw
    }),
    ...timeline.tracks.filter((track) => !rows.some((row) => row.key === track.id)).map((track) => writeTrack(track)),
  ]
  const transitions = writeRows(unread?.transitions ?? [], timeline.transitions ?? [], readTransition, seamOf)
  const settings: SavedSettings = {
    version: 1, fps, aspect: primary,
    ...(aspects?.length > 1 ? { otherAspects: aspects.slice(1) } : {}),
    ...(viewAspect === primary ? {} : { viewAspect }),
    aspectAuthority, resolution, quality, scale, playheadFrame,
  }
  const now = {
    ...withUnknownAspects(settings, file),
    tracks: orMalformed(tracks, file.tracks, timeline.tracks.every((track) => track.clips.length === 0)),
    textClips: orMalformed(writeRows(unread?.textClips ?? [], timeline.textClips, readTextClip, idOf), file.textClips),
    ...(timeline.transitions || file.transitions ? { transitions: orMalformed(transitions, file.transitions) } : {}),
  }
  const before = Object.fromEntries(Object.entries(withUnknownAspects(readSettings(file), file)).filter(([key]) => key in file))
  return patch(file, before, now) as SavedTimeline
}
