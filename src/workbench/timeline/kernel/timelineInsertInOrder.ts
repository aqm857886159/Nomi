import type { TimelineClip, TimelineState } from '../timelineTypes'
import { resolveTimelineTransitionFeedback } from '../timelineVisualFeedback'
import { applyTimelineOperation, normalizeKernelTimeline, type TimelineApplyResult } from './timelineKernel'

/**
 * 按序插入：预览页拖动落位的唯一规则（UI 拖动走它；Agent 暂未接，线上契约不变，`move` 压到别的片段仍报 move_overlap）。
 * 只用内核公开的现成操作组合，不另写后推逻辑：
 *  - 落点在空位（不压别的片段、没越过片尾；最后一段向右挪进尾部空地也算）：就是 `move`，原样放下，别的片段不动。
 *  - 落点压到别的片段、或越过片尾：「补上它原来空出的位置」用 `remove(ripple)`、「落点之后整体后推」用 `ripple`，
 *    再把片段放进腾出的位置；只补 / 只推被拖片段自己那段长度，别处已有的空位一帧不动。
 *  - 只动被拖片段所在的轨：别的轨（含文字）不联动，与 `move` 一致。
 *  - 转场跟着接缝走：这次拖动让「原来接着的」转场两端不再首尾相接，就在同一次结果里删掉它（撤销时随整步一起回来）；
 *    原来就不成立的转场不碰。
 */
export function insertInOrder(timeline: TimelineState, clipId: string, startFrame: number): TimelineApplyResult {
  const result = placeClip(timeline, clipId, startFrame)
  const before = timeline.transitions
  if (!result.ok || !before?.length) return result
  const was = resolveTimelineTransitionFeedback(timeline.tracks, before)
  const now = resolveTimelineTransitionFeedback(result.timeline.tracks, before)
  const kept = before.filter((_item, index) => !(was[index].connected && !now[index].connected))
  if (kept.length === before.length) return result
  const next = { ...result.timeline, transitions: kept }
  return { ...result, timeline: next, previewTimeline: next }
}

function placeClip(timeline: TimelineState, clipId: string, startFrame: number): TimelineApplyResult {
  const move = () => applyTimelineOperation(timeline, { kind: 'move', clipId, startFrame })
  const trackIndex = timeline.tracks.findIndex((track) => track.clips.some((clip) => clip.id === clipId))
  // 片段不存在或帧数不合法：交给 move 报同样的错（唯一的校验口），不另写一份
  if (trackIndex < 0 || !Number.isSafeInteger(startFrame) || startFrame < 0) return move()
  const track = timeline.tracks[trackIndex]
  const clip = track.clips.find((item) => item.id === clipId) as TimelineClip
  const duration = clip.endFrame - clip.startFrame
  const others = track.clips.filter((item) => item.id !== clipId)
  const lastEnd = others.reduce((max, item) => Math.max(max, item.endFrame), 0)
  const overlaps = others.some((item) => startFrame < item.endFrame && item.startFrame < startFrame + duration)
  // 被拖的是最后一段时，向右越过片尾只是挪进尾部空地（照旧放下，不往回收）；有别的段排在它后面时，越过片尾才是「接到最后」。
  const sourceIsLast = others.every((item) => item.startFrame < clip.startFrame)
  if (!overlaps && (startFrame <= lastEnd || sourceIsLast)) return move()
  // 插在第几位：被拖片段的中心越过几个邻居的中点（按手势起点的坐标算，补位前）
  const center = startFrame + duration / 2
  const index = others.filter((item) => (item.startFrame + item.endFrame) / 2 < center).length
  const removed = applyTimelineOperation(timeline, { kind: 'remove', clipId, ripple: true })
  if (!removed.ok) return removed
  const ordered = [...removed.timeline.tracks[trackIndex].clips].sort((a, b) => a.startFrame - b.startFrame)
  const at = index < ordered.length ? ordered[index].startFrame : ordered.reduce((max, item) => Math.max(max, item.endFrame), 0)
  const opened = index < ordered.length
    ? applyTimelineOperation(removed.timeline, { kind: 'ripple', fromFrame: at, deltaFrame: duration, trackId: track.id })
    : removed
  if (!opened.ok) return opened
  const placed: TimelineClip = { ...clip, startFrame: at, endFrame: at + duration }
  const tracks = opened.timeline.tracks.map((item, i) => (i === trackIndex ? { ...item, clips: [...item.clips, placed] } : item))
  const next = normalizeKernelTimeline({ ...opened.timeline, tracks, ...(timeline.transitions ? { transitions: timeline.transitions } : {}) })
  return { ...opened, timeline: next, previewTimeline: next }
}
