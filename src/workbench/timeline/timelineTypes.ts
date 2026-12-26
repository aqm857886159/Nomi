import type { CaptionLook } from '../../../electron/shared/agentCapabilities/timelineVisuals'
import type { TimelineTransitionType } from '../../../electron/shared/timeline/transitionTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { CompositionAspectAuthority, CompositionQuality, CompositionResolution } from './composition'
import type { ClipFramings } from './clipFraming'

/** 轨道只分画面和声音；一条轨具体收哪种素材由下面的 TIMELINE_TRACK_DEFINITIONS 决定。 */
export type TimelineTrackType = 'visual' | 'audio'
export type TimelineAudioRole = 'voiceover' | 'bgm' | 'sfx' | 'other'
export type TimelineClipType = 'image' | 'video' | 'audio'

/**
 * `cut` is deliberately explicit metadata, even though it has no blend
 * effect.  A normal hard cut is a valid editorial transition; the contract
 * must distinguish an authored cut from an omitted transition so an Agent
 * cannot claim that arbitrary clip boundaries were planned.
 */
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
  // 帧率：默认 30，但允许持久化/导入携带其它值（导出维度/duration/adelay 都按它 derive）。
  // 钉死字面量 30 会让任何非 30fps 的时间轴在类型层就装不下、在运行时被 normalize 抹平。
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

/**
 * 工作台默认的三条轨。「收什么」和「存盘时叫什么」只写在这一张表里：
 * 存盘格式仍是 version 1，按 savedType 写旧名；轨道收不下的素材在写入时由内核按 trackAccepts 当场拒绝。
 */
export const TIMELINE_TRACK_DEFINITIONS = [
  { id: 'imageTrack', type: 'visual', savedType: 'image', label: '图片轨' },
  { id: 'videoTrack', type: 'visual', savedType: 'video', label: '视频轨' },
  { id: 'audioTrack', type: 'audio', savedType: 'audio', label: '音频轨' },
] as const satisfies ReadonlyArray<Pick<TimelineTrack, 'id' | 'type' | 'label'> & { savedType: TimelineClipType }>

type TrackIdentity = Pick<TimelineTrack, 'id' | 'type'>

const definitionOf = (track: Pick<TimelineTrack, 'id'>) => TIMELINE_TRACK_DEFINITIONS.find((definition) => definition.id === track.id)

/** 表里的轨只收 savedType 那一种；表外的轨（画布剪辑节点那条）按画面 / 声音收。 */
export function trackAccepts(track: TrackIdentity, clipType: TimelineClipType): boolean {
  const definition = definitionOf(track)
  return definition ? definition.savedType === clipType : (track.type === 'audio') === (clipType === 'audio')
}

/** 这条轨对外的旧名：存盘、给模型看的结果、导出清单、界面标记都用它。 */
export function savedTrackType(track: TrackIdentity): TimelineClipType {
  return definitionOf(track)?.savedType ?? (track.type === 'audio' ? 'audio' : 'video')
}

/** 这种素材放哪条轨：第一条收它的轨。 */
export function trackForClipType<T extends TimelineTrack>(timeline: { tracks: readonly T[] }, clipType: TimelineClipType): T | undefined {
  return timeline.tracks.find((track) => trackAccepts(track, clipType))
}
