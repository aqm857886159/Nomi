import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { captionRows } from './kernel/timelineCaptions'
import type { TimelineState, TimelineTextClip } from './timelineTypes'
import { layoutTextBlock, captionPaint, stackCaptions } from './textLayout'

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** 画出来的那一块（带底的连底一起算），单位是画布像素。 */
type DrawnTextBox = { left: number; top: number; width: number; height: number }

/** 用这张画布的尺子排一遍：只量不画。调用方自己负责 save / restore。 */
export function measureTextBlock(ctx: CanvasRenderingContext2D, clip: TimelineTextClip, width: number, height: number) {
  return layoutTextBlock(clip, width, height, (font, letterSpacingPx) => {
    ctx.font = font
    if (letterSpacingPx !== null) ctx.letterSpacing = `${letterSpacingPx}px`
    return (segment) => ctx.measureText(segment).width
  })
}

/** 每条字在这个画幅上真正画在哪：同一刻叠着的已经上下排开。大画面、成片、去剪映和助手看片都从这里拿字。 */
export function drawnTextClips(timeline: Pick<TimelineState, 'tracks' | 'textClips'>, width: number, height: number): readonly TimelineTextClip[] {
  const { count, rowOf } = captionRows(timeline)
  const ctx = count > 1 ? document.createElement('canvas').getContext('2d') : null
  return ctx ? stackCaptions(timeline.textClips, rowOf, height, (clip) => measureTextBlock(ctx, clip, width, height)) : timeline.textClips
}

/** 预览、样式缩略图和导出共用，返回文字或底框的画布像素范围。 */
export function drawTextBox(ctx: CanvasRenderingContext2D, clip: TimelineTextClip, width: number, height: number): DrawnTextBox | null {
  if (!(clip.text || '').trim()) return null

  ctx.save()
  const { box, lines, lineHeightPx, left: boxLeft, top: boxTop, width: boxWidth, height: boxHeight } = measureTextBlock(ctx, clip, width, height)
  const { preset, legacy, fontSizePx: em } = box
  const paintStyle = captionPaint(clip)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  if (box.hasBackdrop) {
    roundRectPath(ctx, boxLeft, boxTop, boxWidth, boxHeight, em * (legacy ? 0.32 : 0.24))
    ctx.fillStyle = paintStyle.backdrop!
    ctx.fill()
    if (legacy) {
      ctx.lineWidth = 1
      ctx.strokeStyle = filmFrame.stroke
      ctx.stroke()
    }
  }

  ctx.fillStyle = paintStyle.color
  const firstLineY = box.centerY - (lines.length * lineHeightPx) / 2 + lineHeightPx / 2
  const paint = (method: 'strokeText' | 'fillText') =>
    lines.forEach((line, i) => ctx[method](line, box.centerX, firstLineY + i * lineHeightPx))
  if (preset.outline) {
    const glow = preset.preset === 'soft-glow-nobg'
    ctx.lineJoin = 'round'
    ctx.lineWidth = em * preset.outline * 2
    ctx.strokeStyle = paintStyle.outline!.color
    ctx.save()
    ctx.shadowBlur = em * (glow ? 0.34 : 0.12)
    ctx.shadowOffsetY = em * (glow ? 0.03 : 0.04)
    ctx.shadowColor = glow ? filmFrame.caption.glow : filmFrame.caption.subtle
    paint('strokeText')
    paint('fillText')
    ctx.restore()
    paint('strokeText')
  }
  paint('fillText')
  ctx.restore()
  return { left: boxLeft, top: boxTop, width: boxWidth, height: boxHeight }
}
