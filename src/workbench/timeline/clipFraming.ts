// 取景（fit / 缩放 / 平移）存在 `TimelineClip.framings` 上，每种画幅一份。预览（CSS object-fit + transform）、
// WebM canvas（computeFramedRect）、ffmpeg filtergraph（force_original_aspect_ratio + overlay）三处照同一个公式画，看到的就是导出的。

import equal from 'fast-deep-equal'
import {
  clampFramingScale,
  cleanFraming,
  computeFramedRect,
  DEFAULT_CLIP_FRAMING,
  type ClipFit,
  type ClipFraming,
  type FramedRect,
} from '../../../electron/shared/timeline/clipFraming'
import { previewRatioOf } from '../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { TimelineClip } from './timelineTypes'

export { clampFramingScale, cleanFraming, computeFramedRect, DEFAULT_CLIP_FRAMING, type ClipFraming, type FramedRect }

/** 一镜在各种画幅里手调过的样子。`every`：几种画幅共用的那份，单独调过的那种不听它的。 */
export type ClipFramings = Readonly<Partial<Record<PreviewAspectRatio | 'every', ClipFraming>>>

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function hasMeasuredRatio(ratio: number | undefined): ratio is number {
  return finiteOr(ratio, 0) > 0
}

type FramingSource = Partial<Pick<TimelineClip, 'type' | 'sourceAspectRatio' | 'framings'>>

/** 这一镜在这种画幅里手调过的那份；没调过就是 undefined。 */
export const framingAt = (clip: FramingSource | undefined, aspect: PreviewAspectRatio): ClipFraming | undefined =>
  clip?.framings?.[aspect] ?? clip?.framings?.every

/** 把这一镜在这种画幅里的样子换成 framing；别的画幅不动。 */
export const withFramingAt = <T extends Pick<TimelineClip, 'framings'>>(clip: T, aspect: PreviewAspectRatio, framing: ClipFraming): T =>
  ({ ...clip, framings: { ...clip.framings, [aspect]: framing } })

/** 手选与未设在当前画幅上可能相同，但换画幅、换素材时意义不同。 */
export function usesAutomaticFit(clip: FramingSource | undefined, aspect: PreviewAspectRatio): boolean {
  return (clip?.type === 'video' || clip?.type === 'image') && !framingAt(clip, aspect)
}

// 居中铺满至多裁去一个方向的 3%（每边 1.5%）。480×832 放入 9:16、832×480 放入 16:9 都保留 97.5%。只看差多少，横竖、图片视频一样。
const MAX_AUTO_CROP = 0.03

function retainedRatio(clip: FramingSource | undefined, aspect: PreviewAspectRatio): number | undefined {
  const source = clip?.sourceAspectRatio
  if (!hasMeasuredRatio(source)) return undefined
  const { width, height } = previewRatioOf(aspect)
  const target = width / height
  return Math.min(source, target) / Math.max(source, target)
}

function withinAutoCrop(retained: number): boolean {
  return retained + Number.EPSILON >= 1 - MAX_AUTO_CROP
}

function automaticFit(clip: FramingSource | undefined, aspect: PreviewAspectRatio): ClipFit {
  if (!usesAutomaticFit(clip, aspect)) return 'contain'
  const retained = retainedRatio(clip, aspect)
  return retained !== undefined && retained < 1 && withinAutoCrop(retained)
    ? 'cover'
    : 'contain'
}

// 留边模式下，保留原有的近似同画幅容差。
const SAME_ASPECT_RETAINED = Math.exp(-0.005)

export function hasFramingBarsChoice(clip: FramingSource, aspect: PreviewAspectRatio): boolean {
  const retained = retainedRatio(clip, aspect)
  if (retained === undefined) return true
  return resolveClipFraming(clip, aspect).fit === 'cover'
    ? !withinAutoCrop(retained)
    : retained <= SAME_ASPECT_RETAINED
}

/** 这一镜在这种画幅里该怎么摆：手调过的照它，没调过的在读时按素材和画幅算，不写回。 */
export function resolveClipFraming(clip: FramingSource | undefined, aspect: PreviewAspectRatio): ClipFraming {
  const framing = framingAt(clip, aspect)
  return framing ? cleanFraming(framing) : { ...DEFAULT_CLIP_FRAMING, fit: automaticFit(clip, aspect) }
}

/** 铺满的画面挪到自己的边上就停，不露黑。缩小到盖不满的那个方向，和「适应」一样随便挪。 */
export function keepFilled(clip: FramingSource | undefined, aspect: PreviewAspectRatio, framing: ClipFraming): ClipFraming {
  const source = clip?.sourceAspectRatio
  if (framing.fit !== 'cover' || !hasMeasuredRatio(source)) return framing
  const { width, height } = previewRatioOf(aspect)
  const wider = source / (width / height)
  const stop = (offset: number, covers: number) => covers < 1 ? offset : Math.max((1 - covers) / 2, Math.min((covers - 1) / 2, offset))
  return {
    ...framing,
    offsetX: stop(framing.offsetX, framing.scale * Math.max(1, wider)),
    offsetY: stop(framing.offsetY, framing.scale * Math.max(1, 1 / wider)),
  }
}

/** framing 是否等同默认（用于 manifest 仅在非默认时才写 transform，省体积、保旧测试）。 */
export const isDefaultFraming = (framing: ClipFraming): boolean => equal(framing, DEFAULT_CLIP_FRAMING)

export type ClipFramingImpact =
  | { kind: 'bars'; edges: 'top-bottom' | 'left-right' | 'both'; barRatio: number }
  | { kind: 'crop'; croppedRatio: number }

// 铺满裁掉超过 10% 画面才在回执里点出来（近比例如 480×832 放进 9:16 只裁 2.5%，不算明显裁切）。
const NOTICEABLE_CROP_RATIO = 0.1

/**
 * 用唯一的 computeFramedRect 公式判断这一镜在目标画幅里会不会露黑边或明显裁切。
 * 没传 sourceRatio 且片段本身没记原比例时返回 undefined，不猜。
 */
export function clipFramingImpact(
  clip: FramingSource,
  aspect: PreviewAspectRatio,
  sourceRatio = clip.sourceAspectRatio,
): ClipFramingImpact | undefined {
  if (clip.type === 'audio' || !hasMeasuredRatio(sourceRatio)) return undefined
  const { width, height } = previewRatioOf(aspect)
  const frameW = width * 120
  const frameH = height * 120
  const sourceW = sourceRatio * 1000
  const sourceH = 1000
  const rect = computeFramedRect(resolveClipFraming(clip, aspect), frameW, frameH, sourceW, sourceH)
  if (rect.width <= 0 || rect.height <= 0) return undefined
  const leftBar = rect.x > 1
  const rightBar = rect.x + rect.width < frameW - 1
  const topBar = rect.y > 1
  const bottomBar = rect.y + rect.height < frameH - 1
  const visibleW = Math.max(0, Math.min(frameW, rect.x + rect.width) - Math.max(0, rect.x))
  const visibleH = Math.max(0, Math.min(frameH, rect.y + rect.height) - Math.max(0, rect.y))
  if (leftBar || rightBar || topBar || bottomBar) {
    const barRatio = 1 - (visibleW * visibleH) / (frameW * frameH)
    const tb = topBar || bottomBar
    const lr = leftBar || rightBar
    return { kind: 'bars', edges: tb && lr ? 'both' : tb ? 'top-bottom' : 'left-right', barRatio }
  }
  const croppedRatio = 1 - (visibleW * visibleH) / (rect.width * rect.height)
  if (croppedRatio > NOTICEABLE_CROP_RATIO) return { kind: 'crop', croppedRatio }
  return undefined
}
