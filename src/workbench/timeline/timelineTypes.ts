import type { CaptionLook } from '../../../electron/shared/agentCapabilities/timelineVisuals'
import type { TimelineTransitionType } from '../../../electron/shared/timeline/transitionTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { CompositionAspectAuthority, CompositionQuality, CompositionResolution } from './composition'
import type { ClipFramings } from './clipFraming'

/** 轨道只分画面和声音；哪一行收什么由下面的 trackAccepts 决定。 */
export type TimelineTrackType = 'visual' | 'audio'
export type TimelineAudioRole = 'voiceover' | 'bgm' | 'sfx' | 'other'
export type TimelineClipType = 'image' | 'video' | 'audio'

/** 硬切也写成 `cut`：定过是硬切，和没定过要分得开。 */
export type { TimelineTransitionType }

/**
 * 片段、字幕、转场在文件里的原样，只在带着这一版认不出的内容时有。
 * 它长在东西自己身上，跟着切开、复制、换接缝走；存盘照它写回，界面和 Agent 都看不到。
 */
type FromFile = { unseen?: Record<string, unknown> }

/** Explicit visual transition metadata between adjacent media clips. */
export type TimelineTransition = FromFile & {
  fromClipId: string
  toClipId: string
  type: TimelineTransitionType
  durationFrames?: number
}

/** Clip-local audio processing. Missing means unity gain, audible, and no fades. */
export type TimelineClipAudio = {
  /** Attenuation in decibels. Positive boost is intentionally unsupported until preview uses Web Audio. */
  gainDb?: number
  muted?: boolean
  fadeInFrames?: number
  fadeOutFrames?: number
}

export type TimelineClip = FromFile & {
  id: string
  type: TimelineClipType
  sourceNodeId: string
  label: string
  startFrame: number
  endFrame: number
  frameCount: number
  offsetStartFrame: number
  offsetEndFrame: number
  text?: string
  url?: string
  thumbnailUrl?: string
  /** Intrinsic visual width divided by height, measured when preparing an insertion. */
  sourceAspectRatio?: number
  /** 只有换声时写入。视频与独立音频须互相指向对方，单向记录不代表可替换。 */
  audioPairClipId?: string
  /** Valid for audio clips and the source audio carried by video clips. */
  audio?: TimelineClipAudio
  /**
   * 手调过的黑边、大小、位置，每种画幅各一份；`every` = 几种画幅共用。没有的那种由 resolveClipFraming 按素材算，不写回。
   * 取用只走 clipFraming.ts 的 framingAt；存盘时怎么写在 kernel/timelineSavedForm.ts。
   */
  framings?: ClipFramings
}

export type TimelineTrack = {
  id: string
  type: TimelineTrackType
  label: string
  clips: TimelineClip[]
  audioRole?: TimelineAudioRole
}

// 文字叠加层：字幕 / 标题卡。独立于生成节点（无 sourceNodeId/url），是后期叠加的一等公民。
export type TimelineTextStyle = 'caption' | 'title'

export type TimelineTextClip = FromFile & {
  id: string
  /** Optional provenance for captions materialized from a storyboard shot. */
  sourceNodeId?: string
  /** 同一份素材切开的两段上下叠着时，认具体哪一段；平时不写。 */
  clipId?: string
  /** 从声音里听出来的：sourceNodeId 是说这句话的那份素材，跟着话走（timelineFollow.ts）。 */
  spoken?: true
  text: string
  style: TimelineTextStyle
  /** 缺省为旧版底条。尺寸、位置沿用下方变换，未知预设只在绘制时解析。 */
  look?: CaptionLook
  startFrame: number
  endFrame: number
  // 通用变换（content-agnostic，见 overlayTransform.ts）。缺省 → 用 style 预设位/默认值。
  // 拖动写 position，缩放写 scale，rotation 预留（本期不接把手）。
  position?: { x: number; y: number } // 归一化中心 0~1
  scale?: number
  rotation?: number // 度，预留
  fontFamily?: string // 字体 id（见 textFonts.ts），缺省 = 默认黑体
}

/** 一条片子留着的几种画幅。第一种是主画幅：新镜头、分镜都照它，至少有一种。 */
export type FilmAspects = readonly [PreviewAspectRatio, ...PreviewAspectRatio[]]

export type TimelineState = {
  // Optional for legacy input and edit literals. Normalized timelines carry aspects, authority, resolution and quality.
  aspects?: FilmAspects
  /** 正在看哪种；看着主画幅时没有。看的设置，和缩放、播放头一样不算内容。取用走 composition.ts 的 viewedAspect。 */
  viewAspect?: PreviewAspectRatio
  aspectAuthority?: CompositionAspectAuthority
  resolution?: CompositionResolution
  quality?: CompositionQuality
  version: 1
  // 默认 30，但文件里可以是别的值：时长、导出都按它算。
  fps: number
  scale: number
  playheadFrame: number
  tracks: TimelineTrack[]
  // 文字轨（字幕/标题卡）。独立层，不挂 tracks[]（它没有媒体 clip 心智）。
  textClips: TimelineTextClip[]
  /** Only authored transitions are recorded. Ordinary clip boundaries need no entry. */
  transitions?: TimelineTransition[]
  /** 项目文件里这一版看不到的内容占着的编号：新编号要避开它们。挂在时间轴上才跟着撤销、预览和深拷贝走；不存盘、不进版本号。 */
  unseen?: readonly string[]
}

/** 垫在最底下的那一行图片。只有老项目里有：能留、能挪走，不能再往里放。 */
export const BACKDROP_TRACK_ID = 'imageTrack'
/** 垫在主行下面的那几行都叫这个（第二行起带号）。文件里它们只能排在主行后面，在上在下就靠这个名字认。 */
export const UNDER_TRACK_ID = 'underTrack'

type TrackIdentity = Pick<TimelineTrack, 'id' | 'type'>
type Rows<T> = { tracks: readonly T[] }

const isBackdrop = (track: Pick<TimelineTrack, 'id'>) => track.id === BACKDROP_TRACK_ID
export const isUnder = (track: Pick<TimelineTrack, 'id'>) => track.id === UNDER_TRACK_ID || track.id.startsWith(`${UNDER_TRACK_ID}-`)

/**
 * 画面有哪几层，只在这里数：第 0 层是主行（一镜接一镜的那一行），往上 1、2……盖住它，往下 -1、-2……垫在它下面。
 * 离主行远近看它在 tracks 里排第几。预览、小窗、导出、助手和落点都问这里，哪里都不写死有几行。
 */
export const pictureRows = <T extends TrackIdentity>({ tracks }: Rows<T>): T[] => tracks.filter((track) => track.type === 'visual' && !isBackdrop(track) && !isUnder(track))
/** 垫在主行下面的，挨着主行的在前。 */
export const underRows = <T extends TrackIdentity>({ tracks }: Rows<T>): T[] => tracks.filter((track) => track.type === 'visual' && isUnder(track))
/** 所有画面行从最底下到最上面，后一行盖住前一行。 */
export const pictureStack = <T extends TrackIdentity>(rows: Rows<T>): T[] => [...tracksOf(backdropRow(rows)), ...underRows(rows).reverse(), ...pictureRows(rows)]
const tracksOf = <T>(track: T | undefined): T[] => track ? [track] : []
export const backdropRow = <T extends TrackIdentity>({ tracks }: Rows<T>): T | undefined => tracks.find(isBackdrop)
/** 声音从上到下有哪几行。 */
export const soundRows = <T extends TrackIdentity>({ tracks }: Rows<T>): T[] => tracks.filter((track) => track.type === 'audio')

/** 这一行是干什么的：行高、画法都照它，不照里面那段是图片还是视频。overlay = 主行以外的画面行，盖在上面的和垫在下面的一个画法。 */
export type TimelineRowRole = 'overlay' | 'main' | 'backdrop' | 'sound'
export type TimelineRow<T = TimelineTrack> = { track: T; role: TimelineRowRole; layer: number }

/** 屏上从上到下画哪几行：叠得越高画得越靠上，垫底的在画面最下面，声音在最下面。空的行不画；主行空着、别的画面行有东西，主行也画。 */
export function drawnRows(timeline: Pick<TimelineState, 'tracks'>, waiting?: TimelineTrack): TimelineRow[] {
  const pictures = [
    ...pictureRows(timeline).map((track, layer): TimelineRow => ({ track, role: layer > 0 ? 'overlay' : 'main', layer })).reverse(),
    ...underRows(timeline).map((track, index): TimelineRow => ({ track, role: 'overlay', layer: -1 - index })),
  ]
  const rows = [...pictures, ...tracksOf(backdropRow(timeline)).map((track): TimelineRow => ({ track, role: 'backdrop', layer: 0 })), ...soundRows(timeline).map((track, layer): TimelineRow => ({ track, role: 'sound', layer }))]
  const stacked = pictures.some(({ track, role }) => role === 'overlay' && track.clips.length > 0)
  return rows.filter(({ track, role }) => track.clips.length > 0 || track === waiting || (role === 'main' && stacked))
}

/** 这一行收不收这种素材。画面行图片和视频都收，声音行只收声音，垫底那行只留着老项目的图片。 */
export const trackAccepts = (track: TrackIdentity, clipType: TimelineClipType): boolean =>
  track.type === 'audio' ? clipType === 'audio' : isBackdrop(track) ? clipType === 'image' : clipType !== 'audio'

/** 这一行对外的旧名：存盘、给模型看的结果、导出清单、界面标记都用它。 */
export const savedTrackType = (track: TrackIdentity): TimelineClipType =>
  track.type === 'audio' ? 'audio' : isBackdrop(track) ? 'image' : 'video'

/** 没说放哪一行时：画面放主行，声音放第一行。 */
export const trackForClipType = <T extends TimelineTrack>(timeline: Rows<T>, clipType: TimelineClipType): T | undefined =>
  (clipType === 'audio' ? soundRows(timeline) : pictureRows(timeline))[0]

export type TimelineRowKind = 'picture' | 'sound'
/** 放到第几行。画面 0 是主行，往上 1、2……，往下 -1、-2……；声音 0 是第一行，往下 1、2……。insert = 在这儿新开一行，原来的往外让。 */
export type TimelineRowTarget = { layer: number; insert?: boolean; rowKind?: TimelineRowKind }
