import type { TimelineState, TimelineTextClip } from '../timeline/timelineTypes'
import { resolveTextBox } from '../timeline/textLayout'
import { captionRows } from '../timeline/kernel/timelineCaptions'
import { drawnTextClips, drawTextBox } from '../timeline/textOverlayCanvas'

/** row：在字幕行的第几层，0 在最下面。 */
type TextOverlayLayout = { clip: TimelineTextClip; row: number; box: ReturnType<typeof resolveTextBox> }

type RenderedTextOverlay = {
  id: string
  startFrame: number
  endFrame: number
  /** 全画幅透明 PNG（已含文字几何）的 base64（不含 data: 前缀）。 */
  pngBase64: string
}

/** 一条字幕/标题卡画成「导出分辨率的全画幅透明图」。导出和看成片都用这一张。 */
export function drawTextOverlay(clip: TimelineTextClip, width: number, height: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(2, Math.round(width))
  canvas.height = Math.max(2, Math.round(height))
  const ctx = canvas.getContext('2d')
  return ctx && drawTextBox(ctx, clip, canvas.width, canvas.height) ? canvas : null
}

/**
 * 第一步：每条字幕的原文、样式和框（不画任何东西）。成片画 PNG、去剪映写文字轨都从这一份取。
 */
export function layoutTextOverlays(timeline: TimelineState, width: number, height: number): TextOverlayLayout[] {
  const { rowOf } = captionRows(timeline)
  return drawnTextClips(timeline, width, height)
    .filter((clip) => (clip.text || '').trim())
    .map((clip) => ({ clip, row: rowOf(clip.id), box: resolveTextBox(clip, width, height) }))
}

/**
 * 第二步：导出要的全部字幕图。
 * 主进程 filtergraph 用 overlay 在 [start,end] 区间叠到视频上 → 字幕像素与预览同源（canvas drawTextBox）。
 */
export function renderTextOverlays(timeline: TimelineState, width: number, height: number): RenderedTextOverlay[] {
  if (typeof document === 'undefined') return []
  const overlays: RenderedTextOverlay[] = []
  for (const { clip } of layoutTextOverlays(timeline, width, height)) {
    const base64 = (drawTextOverlay(clip, width, height)?.toDataURL('image/png').split(',')[1] || '').trim()
    if (!base64) continue
    overlays.push({ id: clip.id, startFrame: clip.startFrame, endFrame: clip.endFrame, pngBase64: base64 })
  }
  return overlays
}
