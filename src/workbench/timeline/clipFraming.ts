// 取景（fit / 缩放 / 平移）——预览、WebM canvas、ffmpeg filtergraph 三处渲染共用的单一公式。
//
// 这是 P0-5「所见即所得」的真相源：取景从 `TimelinePreview` 局部 state 提升为 `TimelineClip.framing`
// 的一等数据，导出据此复现预览构图。三处实现数学等价（已用真 ffmpeg 验证几何一致）：
//   - 预览（DOM/CSS）：object-fit contain/cover + transform translate/scale（px = frac × stageSize）。
//   - WebM canvas：computeFramedRect() 数值计算 + drawImage。
//   - filtergraph：ffmpeg 自带的 scale=…:force_original_aspect_ratio + overlay=x='(main_w-overlay_w)/2+ox*main_w'。

import { FRAMING_SCALE_MIN as SCALE_MIN, FRAMING_SCALE_MAX as SCALE_MAX } from '../../../electron/shared/agentCapabilities/timelineVisuals'
import { previewRatioOf } from '../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { TimelineClip } from './timelineTypes'

type ClipFit = 'contain' | 'cover'

export type ClipFraming = {
  /** contain=适应（整画面内缩、留白边）/ cover=填充（铺满、裁边）。基准 fit。 */
  fit: ClipFit
  /** 在基准 fit 之上的额外缩放倍数（1 = 原样）。绕中心缩放。 */
  scale: number
  /** 平移：帧宽的归一化分数（非像素，正=右）。stage 尺寸≠导出分辨率，钉死像素会跨分辨率漂移。 */
  offsetX: number
  /** 平移：帧高的归一化分数（正=下）。 */
  offsetY: number
}

export const DEFAULT_CLIP_FRAMING: ClipFraming = { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 }

export function clampFramingScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(SCALE_MIN, Math.min(SCALE_MAX, value))
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

type FramingSource = Partial<Pick<TimelineClip, 'type' | 'sourceAspectRatio'>> & { framing?: Partial<ClipFraming> }

/** 手选与未设在当前画幅上可能相同，但换画幅、换素材时意义不同。 */
export function usesAutomaticFit(clip: FramingSource | undefined): boolean {
  return (clip?.type === 'video' || clip?.type === 'image') && !clip.framing
}

// 居中铺满至多裁去一个方向的 3%（每边 1.5%）。480×832 放入 9:16、832×480 放入 16:9 都保留 97.5%。只看差多少，横竖、图片视频一样。
const MAX_AUTO_CROP = 0.03

function automaticFit(clip: FramingSource | undefined, aspect: PreviewAspectRatio | undefined): ClipFit {
  const source = finiteOr(clip?.sourceAspectRatio, 0)
  if (!usesAutomaticFit(clip) || !aspect || source <= 0) return 'contain'
  const { width, height } = previewRatioOf(aspect)
  const target = width / height
  if (target === source) return 'contain'
  const retained = Math.min(source, target) / Math.max(source, target)
  return retained + Number.EPSILON >= 1 - MAX_AUTO_CROP ? 'cover' : 'contain'
}

/** 缺省只在读时随成片画幅决定。已有取景（包括显式适应）不随画幅改变。 */
export function resolveClipFraming(clip: FramingSource | undefined, aspect: PreviewAspectRatio | undefined): ClipFraming {
  const framing = clip?.framing
  if (!framing) return { ...DEFAULT_CLIP_FRAMING, fit: automaticFit(clip, aspect) }
  return {
    fit: framing.fit === 'cover' ? 'cover' : 'contain',
    scale: clampFramingScale(finiteOr(framing.scale, DEFAULT_CLIP_FRAMING.scale)),
    offsetX: finiteOr(framing.offsetX, DEFAULT_CLIP_FRAMING.offsetX),
    offsetY: finiteOr(framing.offsetY, DEFAULT_CLIP_FRAMING.offsetY),
  }
}

/** framing 是否等同默认（用于 manifest 仅在非默认时才写 transform，省体积、保旧测试）。 */
export function isDefaultFraming(framing: ClipFraming): boolean {
  return (
    framing.fit === DEFAULT_CLIP_FRAMING.fit &&
    framing.scale === DEFAULT_CLIP_FRAMING.scale &&
    framing.offsetX === DEFAULT_CLIP_FRAMING.offsetX &&
    framing.offsetY === DEFAULT_CLIP_FRAMING.offsetY
  )
}

export type FramedRect = { x: number; y: number; width: number; height: number }

/**
 * 把源 sourceW×sourceH 按 framing 摆进帧 frameW×frameH，返回目标矩形（可超出帧边，由调用方裁切）。
 * factor = (contain? min : max)(frameW/sw, frameH/sh) × scale；居中后加 offset（帧尺寸的分数）。
 * @internal 只给测试用
 */
export function computeFramedRect(
  framing: ClipFraming,
  frameW: number,
  frameH: number,
  sourceW: number,
  sourceH: number,
): FramedRect {
  if (sourceW <= 0 || sourceH <= 0 || frameW <= 0 || frameH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }
  const fitFactor = framing.fit === 'cover'
    ? Math.max(frameW / sourceW, frameH / sourceH)
    : Math.min(frameW / sourceW, frameH / sourceH)
  const factor = fitFactor * framing.scale
  const width = sourceW * factor
  const height = sourceH * factor
  const x = (frameW - width) / 2 + framing.offsetX * frameW
  const y = (frameH - height) / 2 + framing.offsetY * frameH
  return { x, y, width, height }
}
