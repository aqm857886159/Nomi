import { filmFrame } from '../../../electron/shared/filmFrameColors'
import type { TimelineTextClip } from './timelineTypes'
import { resolveTextBox, wrapTextToWidth } from './textLayout'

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

/** 预览、样式缩略图和导出共用，返回文字或底框的画布像素范围。 */
export function drawTextBox(ctx: CanvasRenderingContext2D, clip: TimelineTextClip, width: number, height: number): DrawnTextBox | null {
  const content = (clip.text || '').trim()
  if (!content) return null
  const box = resolveTextBox(clip, width, height)
  const { preset, legacy, fontSizePx: em } = box
  const padX = box.hasBackdrop ? em * (legacy ? 0.7 : 0.62) : 0
  const padY = box.hasBackdrop ? em * (legacy ? 0.32 : 0.26) : 0
  const innerMaxWidth = box.maxWidthPx - padX * 2

  ctx.save()
  ctx.font = `${box.fontWeight} ${box.fontSizePx}px ${box.fontFamily}`
  if (!legacy) ctx.letterSpacing = `${em * preset.spacing}px`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // 折行用 textLayout 单一规范（word-break:break-word 语义），度量注入 canvas 实测宽 → 与预览断行一致。
  const lines = wrapTextToWidth(content, Math.max(1, innerMaxWidth), (segment) => ctx.measureText(segment).width)
  const lineHeightPx = box.fontSizePx * box.lineHeight
  const textBlockHeight = lines.length * lineHeightPx
  const widestLine = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0)

  const boxWidth = Math.min(box.maxWidthPx, widestLine + padX * 2)
  const boxHeight = textBlockHeight + padY * 2

  // 中心锚点：绕 (centerX, centerY) 摆放（rotation 预留：以后在此 translate→rotate→绘制）。
  const boxLeft = box.centerX - boxWidth / 2
  const boxTop = box.centerY - boxHeight / 2

  if (box.hasBackdrop) {
    roundRectPath(ctx, boxLeft, boxTop, boxWidth, boxHeight, em * (legacy ? 0.32 : 0.24))
    ctx.fillStyle = legacy ? filmFrame.pill : filmFrame.caption.box
    ctx.fill()
    if (legacy) {
      ctx.lineWidth = 1
      ctx.strokeStyle = filmFrame.stroke
      ctx.stroke()
    }
  }

  ctx.fillStyle = (clip.style === 'caption' && clip.look?.color) || (legacy ? filmFrame.text : preset.color)
  const firstLineY = box.centerY - textBlockHeight / 2 + lineHeightPx / 2
  const paint = (method: 'strokeText' | 'fillText') =>
    lines.forEach((line, i) => ctx[method](line, box.centerX, firstLineY + i * lineHeightPx))
  if (preset.outline) {
    const glow = preset.preset === 'soft-glow-nobg'
    ctx.lineJoin = 'round'
    ctx.lineWidth = em * preset.outline * 2
    ctx.strokeStyle = preset.preset === 'punch-yellow-stroke' ? filmFrame.caption.punchOutline : filmFrame.caption.outline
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
