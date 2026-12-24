import { isContinuousClipSplit } from '../player/timelinePlayback'
import { collectRenderableTransitionEdges, type ResolvedTimelineTransition } from '../timeline/timelineTransition'
import { savedTrackType, type TimelineClip, type TimelineState } from '../timeline/timelineTypes'

type SegmentClip = {
  segKey: `seg:${string}`
  clip: TimelineClip
  url: string
}

export type PreviewVideoSlot = SegmentClip & {
  playheadFrame: number
} & (
  | { stageRole: 'visible'; playing: boolean; bindMediaClock: true; opacity: 1 }
  | { stageRole: 'standby'; playing: false; bindMediaClock: false; opacity: number }
)

export type PreviewVideoStagePlan = {
  slots: PreviewVideoSlot[]
  transition: ResolvedTimelineTransition | null
  activeVideoSlot: PreviewVideoSlot | null
}

function standby(entry: SegmentClip, playheadFrame = entry.clip.startFrame, opacity = 0): PreviewVideoSlot {
  return { ...entry, stageRole: 'standby', playing: false, bindMediaClock: false, playheadFrame, opacity }
}

// 把原先入片盖在出片上的混合权重，投影到不透明入片上方的停帧和黑幕。
// 叠化只淡出停帧；过黑先让停帧露出黑幕，再让黑幕露出入片。
export function videoStageOverlay(blend: Pick<ResolvedTimelineTransition, 'incomingOpacity' | 'outgoingOpacity' | 'backdrop'>) {
  const covered = 1 - blend.incomingOpacity
  return { outgoing: blend.outgoingOpacity * covered, black: blend.backdrop === 'black' ? covered : 0 }
}

// 只在时间轴或素材解析结果变化时分段。转场边沿用时间轴的时长、邻接与冲突判定。
// 文件不在了就当没有地址：不去放一个放不出来的，放回来会重新开一个。
export function createPreviewVideoStagePlanner(timeline: TimelineState, missingFiles: ReadonlySet<string> = new Set()) {
  const clips = timeline.tracks.find(track => savedTrackType(track) === 'video')?.clips ?? []
  const edges = new Map(collectRenderableTransitionEdges(timeline).map(({ from, to }) => [from.id, to.id]))
  const entries: SegmentClip[] = []
  const segmentEnds = new Map<string, number>()
  for (const clip of [...clips].sort((a, b) => a.startFrame - b.startFrame)) {
    const url = clip.url && !missingFiles.has(clip.url) ? clip.url : ''
    const previous = entries.at(-1)
    const continuous = previous && edges.get(previous.clip.id) !== clip.id
      && (previous.clip.sourceNodeId || '') === (clip.sourceNodeId || '')
      && isContinuousClipSplit(previous.clip, clip, previous.url, url)
    const segKey: SegmentClip['segKey'] = continuous ? previous.segKey : `seg:${clip.id}`
    entries.push({ clip, url, segKey })
    segmentEnds.set(segKey, clip.endFrame)
  }

  return function plan(
    playheadFrame: number,
    transition: ResolvedTimelineTransition | null,
    playing: boolean,
  ): PreviewVideoStagePlan {
    const active = transition
      ? entries.find(({ clip }) => clip.id === transition.toClip.id)
      : entries.find(({ clip }) => clip.startFrame <= playheadFrame && playheadFrame < clip.endFrame)
    const slots: PreviewVideoSlot[] = []
    if (transition) {
      const from = entries.find(({ clip }) => clip.id === transition.fromClip.id)!
      slots.push(standby(from, Math.max(from.clip.startFrame, from.clip.endFrame - 1), videoStageOverlay(transition).outgoing))
    }
    const activeVideoSlot: PreviewVideoSlot | null = active ? {
      ...active, stageRole: 'visible', playing, bindMediaClock: true, playheadFrame,
      opacity: 1,
    } : null
    if (activeVideoSlot) slots.push(activeVideoSlot)

    // 连续区间内的拆分共用当前元素，只预定位下一段。空隙中保留这个待命元素。
    const segmentEnd = active && segmentEnds.get(active.segKey)
    const next = entries.find(({ clip, segKey }) => segmentEnd === undefined
      ? clip.startFrame > playheadFrame
      : clip.startFrame >= segmentEnd && segKey !== active?.segKey)
    if (next) slots.push(standby(next))
    return { slots, transition, activeVideoSlot }
  }
}
