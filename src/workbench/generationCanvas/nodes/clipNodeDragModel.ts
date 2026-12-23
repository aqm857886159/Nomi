import { clipVisibleFrames } from '../../timeline/kernel/timelineGeometry'
import { editTimeline } from '../../timeline/kernel/timelineKernel'
import { buildSnapPoints, heldSnap, pixelThresholdToFrames, resolveSnap, type SnapResult } from '../../timeline/snapping'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'

type ClipNodeEditTarget = {
  /** 松手后整条轴的样子：别的片段让位也算在内，预览直接画它。 */
  timeline: TimelineState
  snap: SnapResult | null
}

export type ClipNodeDragTarget = ClipNodeEditTarget & {
  /** 吸附后想放的位置：松手就拿它提交。 */
  desiredStartFrame: number
  /** 实际会落在哪一帧。 */
  startFrame: number
}

export type ClipNodeResizeTarget = ClipNodeEditTarget & {
  clip: TimelineClip
  deltaFrame: number
  limited: boolean
}

type ResolveClipNodeDragTargetInput = {
  timeline: TimelineState
  clipId: string
  desiredStartFrame: number
  pxPerFrame: number
  snapping: boolean
}

type ResolveClipNodeResizeTargetInput = {
  timeline: TimelineState
  clipId: string
  edge: 'left' | 'right'
  desiredDeltaFrame: number
  pxPerFrame: number
  snapping: boolean
}

export function clipNodeClientDeltaToFrames(clientDelta: number, pxPerFrame: number, canvasZoom: number): number {
  const screenPxPerFrame = Math.max(0.01, pxPerFrame * Math.max(0.1, canvasZoom))
  return Math.round(clientDelta / screenPxPerFrame)
}

const findClip = (timeline: TimelineState, clipId: string) => timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId)
const snapTargets = (timeline: TimelineState, clipId: string) => ({ excludeClipIds: new Set([clipId]), playheadFrame: timeline.playheadFrame })

/** 拖动预览：吸附后问内核「移到这里会怎样」，与松手提交是同一次计算。 */
export function resolveClipNodeDragTarget({
  timeline,
  clipId,
  desiredStartFrame,
  pxPerFrame,
  snapping,
}: ResolveClipNodeDragTargetInput): ClipNodeDragTarget | null {
  const clip = findClip(timeline, clipId)
  if (!clip) return null

  const visibleFrames = Math.max(1, clipVisibleFrames(clip))
  let desiredStart = Math.max(0, Math.round(desiredStartFrame))
  let snap: SnapResult | null = null
  const targets = snapTargets(timeline, clipId)

  if (snapping) {
    const points = buildSnapPoints(timeline, targets)
    const threshold = pixelThresholdToFrames(pxPerFrame)
    const snapStart = resolveSnap(desiredStart, points, threshold)
    const snapEnd = resolveSnap(desiredStart + visibleFrames, points, threshold)
    if (snapStart && (!snapEnd || Math.abs(snapStart.deltaFrame) <= Math.abs(snapEnd.deltaFrame))) {
      desiredStart = Math.max(0, snapStart.frame)
      snap = snapStart
    } else if (snapEnd) {
      desiredStart = Math.max(0, snapEnd.frame - visibleFrames)
      snap = snapEnd
    }
  }

  const moved = editTimeline(timeline, [{ kind: 'move', clipId, startFrame: desiredStart }]).timeline
  const startFrame = findClip(moved, clipId)?.startFrame ?? clip.startFrame
  return { timeline: moved, desiredStartFrame: desiredStart, startFrame, snap: heldSnap(snap, [startFrame, startFrame + visibleFrames], moved, targets) }
}

/** Resolve a trim preview from the gesture origin; callers can commit the returned total delta once on pointer-up. */
export function resolveClipNodeResizeTarget({
  timeline,
  clipId,
  edge,
  desiredDeltaFrame,
  pxPerFrame,
  snapping,
}: ResolveClipNodeResizeTargetInput): ClipNodeResizeTarget | null {
  const original = findClip(timeline, clipId)
  if (!original) return null

  const originEdge = edge === 'left' ? original.startFrame : original.endFrame
  let deltaFrame = Math.round(desiredDeltaFrame)
  let snap: SnapResult | null = null
  const targets = snapTargets(timeline, clipId)
  if (snapping) {
    snap = resolveSnap(originEdge + deltaFrame, buildSnapPoints(timeline, targets), pixelThresholdToFrames(pxPerFrame))
    if (snap) deltaFrame = snap.frame - originEdge
  }

  const resized = editTimeline(timeline, [{ kind: 'trim', clipId, edge, deltaFrame }]).timeline
  const clip = findClip(resized, clipId) ?? original
  const resolvedEdge = edge === 'left' ? clip.startFrame : clip.endFrame
  const resolvedDelta = resolvedEdge - originEdge
  return {
    timeline: resized,
    clip,
    deltaFrame: resolvedDelta,
    snap: heldSnap(snap, [resolvedEdge], resized, targets),
    limited: resolvedDelta !== deltaFrame,
  }
}
