import { filmFrame } from '../../../electron/shared/filmFrameColors'
import type { TimelineTextClip } from './timelineTypes'
import { resolveTextBox, wrapTextToWidth, type ResolvedTextBox } from './textLayout'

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

/** 框里能放字的宽（像素）：有底卡时左右各让出内边距。 */
export const textBoxWrapWidthPx = (box: ResolvedTextBox): number =>
  Math.max(1, box.maxWidthPx - (box.hasBackdrop ? box.fontSizePx * 1.4 : 0))

/**
 * 这条字幕在框里断成哪几行（顺手把 ctx.font 设成量字用的那一个）。画字幕和「去剪映」要的断行都从这里出，不许另量一遍。
 */
export function wrapTextBoxLines(ctx: CanvasRenderingContext2D, box: ResolvedTextBox, content: string): string[] {
  ctx.font = `${box.fontWeight} ${box.fontSizePx}px ${box.fontFamily}`
  // 折行用 textLayout 单一规范（word-break:break-word 语义），度量注入 canvas 实测宽 → 与预览断行一致。
  return wrapTextToWidth(content, textBoxWrapWidthPx(box), (segment) => ctx.measureText(segment).width)
}

/** 画出来的那一块（带底的连底一起算），单位是画布像素。 */
type DrawnTextBox = { left: number; top: number; width: number; height: number }

/**
 * 把一条字幕/标题卡画到 ctx，返回画在哪；没有字就不画。与预览 DOM 叠加层共用 textLayout 的几何 → 两端一致。
 * 颜色取自 filmFrame，预览也用这一份。
 */
export function drawTextBox(ctx: CanvasRenderingContext2D, clip: TimelineTextClip, width: number, height: number): DrawnTextBox | null {
  const content = (clip.text || '').trim()
  if (!content) return null
  const box = resolveTextBox(clip, width, height)

  ctx.save()
  const lines = wrapTextBoxLines(ctx, box, content)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const lineHeightPx = box.fontSizePx * box.lineHeight
  const textBlockHeight = lines.length * lineHeightPx
  const widestLine = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0)

  const padX = box.hasBackdrop ? box.fontSizePx * 0.7 : 0
  const padY = box.hasBackdrop ? box.fontSizePx * 0.32 : 0
  const boxWidth = Math.min(box.maxWidthPx, widestLine + padX * 2)
  const boxHeight = textBlockHeight + padY * 2

  // 中心锚点：绕 (centerX, centerY) 摆放（rotation 预留：以后在此 translate→rotate→绘制）。
  const boxLeft = box.centerX - boxWidth / 2
  const boxTop = box.centerY - boxHeight / 2

  if (box.hasBackdrop) {
    roundRectPath(ctx, boxLeft, boxTop, boxWidth, boxHeight, box.fontSizePx * 0.32)
    ctx.fillStyle = filmFrame.pill
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = filmFrame.stroke
    ctx.stroke()
  }

  ctx.fillStyle = filmFrame.text
  const firstLineY = box.centerY - textBlockHeight / 2 + lineHeightPx / 2
  lines.forEach((line, index) => {
    ctx.fillText(line, box.centerX, firstLineY + index * lineHeightPx)
  })
  ctx.restore()
  return { left: boxLeft, top: boxTop, width: boxWidth, height: boxHeight }
}
