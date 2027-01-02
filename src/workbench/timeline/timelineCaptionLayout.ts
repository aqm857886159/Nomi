import { byStart, frameToPixel } from './kernel/timelineGeometry'
import { textWidth } from './timelineClipFace'
import type { TimelineTextClip } from './timelineTypes'

/**
 * 字幕条的真长度几何 + 无遮挡文字外置排版。
 *
 * 条子永远按真实起止帧画宽（不为了装字把短字幕撑胖）；文字独立画在条子之外：
 * 优先从条子开头向右自然伸入空白区；右边紧贴下一句时，如果左边有空就改向左退让；
 * 两侧都紧挨才在安全边界内截断，避免压到邻居的条子或上一句的字。
 */
export type CaptionBarGeometry = {
  id: string
  barLeft: number
  barWidth: number
  labelLeft: number
  labelMaxWidth?: number
}

let cachedMeasureCtx: CanvasRenderingContext2D | null | undefined

function defaultMeasureCaptionWidth(text: string): number {
  if (cachedMeasureCtx === undefined) {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      try {
        const ctx = document.createElement('canvas').getContext('2d')
        if (ctx) {
          ctx.font = '600 12px "Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
        }
        cachedMeasureCtx = ctx
      } catch {
        cachedMeasureCtx = null
      }
    } else {
      cachedMeasureCtx = null
    }
  }
  if (cachedMeasureCtx) {
    const measured = cachedMeasureCtx.measureText(text).width
    if (Number.isFinite(measured) && measured > 0) return Math.ceil(measured) + 1
  }
  return Math.ceil(textWidth(text)) + 1
}

/**
 * 对同一子行内的一组字幕算几何。多行叠放时调用方按 `captionRows().rowOf(id)` 分组后各算各的。
 */
export function layoutCaptionRow(
  clips: readonly TimelineTextClip[],
  options: {
    scale: number
    viewportLeft: number
    selectedIds: ReadonlySet<string>
    emptyText: string
    measureText?: (text: string) => number
  },
): Map<string, CaptionBarGeometry> {
  const { scale, viewportLeft, selectedIds, emptyText, measureText = defaultMeasureCaptionWidth } = options
  const sorted = [...clips].sort(byStart)
  const result = new Map<string, CaptionBarGeometry>()
  let usedRight = -Infinity

  for (let index = 0; index < sorted.length; index += 1) {
    const clip = sorted[index]
    const barLeft = frameToPixel(clip.startFrame, scale)
    const barWidth = Math.max(2, frameToPixel(clip.endFrame - clip.startFrame, scale) - 1)
    const nextClip = sorted[index + 1]
    const nextBarLeft = nextClip ? frameToPixel(nextClip.startFrame, scale) : Infinity
    const selected = selectedIds.has(clip.id)
    const label = clip.text || emptyText
    const measuredWidth = measureText(label)

    // 条子左沿滚出可视区且尾巴还在可视区里时，把字钉在视口左缘。
    const pinnedStart = barLeft < viewportLeft && barLeft + barWidth > viewportLeft ? viewportLeft : barLeft
    const at = pinnedStart + (selected ? 11 : 5)
    const rightLimit = Number.isFinite(nextBarLeft) ? nextBarLeft - 2 : Infinity

    let labelLeft = at
    let labelMaxWidth = Number.isFinite(rightLimit) ? Math.max(0, rightLimit - at) : undefined

    if (at + measuredWidth > rightLimit) {
      const back = barLeft + barWidth - 4 - measuredWidth
      if (back >= usedRight + 6 && back >= viewportLeft) {
        labelLeft = back
        labelMaxWidth = Math.max(0, barLeft + barWidth - 4 - back)
      }
    }

    const occupiedRight = labelMaxWidth !== undefined ? labelLeft + Math.min(measuredWidth, labelMaxWidth) : labelLeft + measuredWidth
    usedRight = Math.max(usedRight, occupiedRight)
    result.set(clip.id, { id: clip.id, barLeft, barWidth, labelLeft, labelMaxWidth })
  }

  return result
}
