
import type { TimelineTransitionType } from '../../../electron/shared/timeline/transitionTypes'
import type { ExportProfile } from '../../../electron/export/exportTypes'

export type {
  
  
  ExportPreset,
  
  ExportQuality,
  ExportResolution,
  
} from '../../../electron/export/exportTypes'

export type RendererRenderAsset = {
  id: string
  kind: 'image' | 'video' | 'audio'
  url?: string
  durationSeconds?: number
  width?: number
  height?: number
  fps?: number
  videoCodec?: string
  audioCodec?: string
  hasAudio?: boolean
}

/** 取景：填充/适应 + 缩放 + 平移（offset 为帧尺寸的归一化分数）。导出据此复现预览构图。 */
type RendererClipTransform = {
  fit: 'contain' | 'cover'
  scale: number
  offsetX: number
  offsetY: number
}

type RendererClipAudio = {
  gainDb: number
  muted: boolean
  fadeInFrames: number
  fadeOutFrames: number
}

type RendererRenderClip = {
  id: string
  assetId: string
  startFrame: number
  endFrame: number
  sourceStartFrame: number
  sourceEndFrame: number
  /** 取景。缺省 = 默认 contain/1/0/0（仅非默认时携带，省体积）。 */
  transform?: RendererClipTransform
  /** Clip-local source audio processing; omitted for legacy/default behavior. */
  audio?: RendererClipAudio
}

type RendererRenderTrack = {
  id: string
  kind: string
  type: string
  /** 叠在主行上面的画面行：没画面的地方露出下面那行，转场也不铺黑底。 */
  over?: boolean
  clips: RendererRenderClip[]
}

type RendererRenderTransition = {
  fromClipId: string
  toClipId: string
  type: TimelineTransitionType
  durationFrames?: number
}

type RendererTextOverlay = {
  id: string
  startFrame: number
  endFrame: number
  /** 全画幅透明 PNG（已含文字几何）的 base64（不含 data: 前缀）。 */
  pngBase64: string
}

export type RendererRenderManifestRequest = {
  version: 1
  projectId: string
  createdAt: string
  timeline: {
    fps: number
    durationFrames: number
    range: { startFrame: number; endFrame: number }
    tracks: RendererRenderTrack[]
    transitions?: RendererRenderTransition[]
  }
  profile: ExportProfile
  assets: Record<string, RendererRenderAsset>
  /** 字幕/标题卡叠加层（导出主路 filtergraph overlay 用）。无文字时为空/缺省。 */
  textOverlays?: RendererTextOverlay[]
  diagnostics: { warnings: string[] }
}

declare const onThisComputer: unique symbol
/** 每段素材都确认在本机。只有 saveTimelineMedia 给得出；搭清单时原样带过去，开始导出只收带着它的清单。 */
export type OnThisComputer = {
  readonly [onThisComputer]: true
  /** 每段在给创作者看的句子里怎么叫，按片段 id：「0:12 处的「雨夜」」。导出途中主进程点名用的也是它；不进审计清单，不进日志。 */
  readonly clipNames: Readonly<Record<string, string>>
}
export type ExportableManifest = RendererRenderManifestRequest & OnThisComputer
