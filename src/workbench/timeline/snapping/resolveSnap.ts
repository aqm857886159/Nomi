import { clampTimelineScale } from '../kernel/timelineGeometry'
import { buildSnapPoints, type BuildSnapPointsOptions } from './snapPoints'
import type { SnapPoint, SnapResult } from './snapTypes'

/** 吸附阈值（像素）。用像素定义、按 zoom 换算成帧 → 任意缩放下手感一致。 */
export const SNAP_THRESHOLD_PX = 8

/**
 * 把像素阈值换算成帧。scale = 像素/帧（见 timelineGeometry.frameToPixel）。
 * 至少 1 帧，避免高度缩小时阈值塌成 0。
 */
export function pixelThresholdToFrames(scale: number, thresholdPx: number = SNAP_THRESHOLD_PX): number {
  const safeScale = clampTimelineScale(scale)
  return Math.max(1, Math.round(thresholdPx / safeScale))
}

/**
 * 在阈值内找最近的吸附点。无命中返回 null（→ 不吸附，自由放置）。
 * 这正是"靠近即吸、拖远即脱离"：目标帧远离所有点超过阈值时自然返回 null。
 */
export function resolveSnap(
  targetFrame: number,
  points: readonly SnapPoint[],
  thresholdFrames: number,
): SnapResult | null {
  let best: SnapResult | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const point of points) {
    const distance = Math.abs(point.frame - targetFrame)
    if (distance <= thresholdFrames && distance < bestDistance) {
      bestDistance = distance
      best = { frame: point.frame, point, deltaFrame: point.frame - targetFrame }
    }
  }
  return best
}

/** 一段的头和尾都能吸，吸近的那一头。start = 吸完从第几帧开始。 */
export function snapEnds(start: number, length: number, points: readonly SnapPoint[], thresholdFrames: number): { start: number; snap: SnapResult | null } {
  const head = resolveSnap(start, points, thresholdFrames), tail = resolveSnap(start + length, points, thresholdFrames)
  if (head && (!tail || Math.abs(head.deltaFrame) <= Math.abs(tail.deltaFrame))) return { start: Math.max(0, head.frame), snap: head }
  return tail ? { start: Math.max(0, tail.frame - length), snap: tail } : { start, snap: null }
}

/**
 * 改完以后吸附线还亮不亮、写谁：片段的边真停在那一帧才亮，写的是那一帧上现在是谁。
 * 换了位，后一段的头那里就成了它的尾；那里什么都没有了，就不亮。
 */
export const heldSnap = (snap: SnapResult | null, edges: readonly number[], after: Parameters<typeof buildSnapPoints>[0], options: BuildSnapPointsOptions): SnapResult | null =>
  snap && edges.includes(snap.frame) ? resolveSnap(snap.frame, buildSnapPoints(after, options), 0) : null
