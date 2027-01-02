import { resolveVisualTracksWithUnderlay } from '../../../electron/shared/timeline/transitionRules'
import { isContinuousClipSplit, movingEndFrame } from '../player/timelinePlayback'
import { collectRenderableTransitionEdges, createTimelineLayerReader, type ResolvedTimelineTransition, type VisualLayer } from '../timeline/timelineTransition'
import { backdropRow, pictureRows, pictureStack, type TimelineClip, type TimelineState } from '../timeline/timelineTypes'

type SegmentClip = {
  segKey: `seg:${string}`
  clip: TimelineClip
  url: string
}

export type PreviewVideoSlot = SegmentClip & {
  playheadFrame: number
} & (
  | { stageRole: 'visible'; playing: boolean; bindMediaClock: boolean; opacity: number }
  | { stageRole: 'standby'; playing: false; bindMediaClock: false; opacity: number }
)

/** 一行画面这一刻放着哪几段。over = 下面压着别的非空画面行：没画面的地方露出下面那行，转场也不铺黑底。 */
export type PreviewStageRow = {
  trackId: string
  over: boolean
  slots: PreviewVideoSlot[]
  transition: ResolvedTimelineTransition | null
  activeSlot: PreviewVideoSlot | null
}

export type PreviewVideoStagePlan = {
  playing: boolean
  backdrops: VisualLayer[]
  /** 从下到上。 */
  rows: PreviewStageRow[]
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
  const renderable = collectRenderableTransitionEdges(timeline)
  const layersAt = createTimelineLayerReader(timeline, renderable)
  const edges = new Map(renderable.map(({ from, to }) => [from.id, to.id]))
  const stack = pictureStack(timeline)
  const tracksWithUnderlay = resolveVisualTracksWithUnderlay(stack)
  const [main] = pictureRows(timeline), backdrop = backdropRow(timeline)
  const rows = stack.filter(track => track !== backdrop).map((track) => {
    const entries: SegmentClip[] = []
    const segmentEnds = new Map<string, number>()
    for (const clip of [...track.clips].sort((a, b) => a.startFrame - b.startFrame)) {
      const url = clip.url && !missingFiles.has(clip.url) ? clip.url : ''
      const previous = entries.at(-1)
      const continuous = previous && previous.clip.type === 'video' && clip.type === 'video' && edges.get(previous.clip.id) !== clip.id
        && (previous.clip.sourceNodeId || '') === (clip.sourceNodeId || '')
        && isContinuousClipSplit(previous.clip, clip, previous.url, url)
      const segKey: SegmentClip['segKey'] = continuous ? previous.segKey : `seg:${clip.id}`
      entries.push({ clip, url, segKey })
      segmentEnds.set(segKey, clip.endFrame)
    }
    return { trackId: track.id, over: tracksWithUnderlay.has(track.id), entries, segmentEnds, byId: new Map(entries.map(entry => [entry.clip.id, entry])) }
  })

  return function plan(playheadFrame: number, playing: boolean): PreviewVideoStagePlan {
    const layers = layersAt(playheadFrame)
    // 播放头跟着主行那段在放的视频走；主行这会儿没有视频，才轮到别的行。
    const moving = layers.filter(({ trackId, clip }) => clip.type === 'video' && playheadFrame < movingEndFrame(clip) && rows.some(row => row.trackId === trackId))
    const clock = (moving.find(({ trackId }) => trackId === main?.id) ?? moving[0])?.clip.id
    const planned = rows.map(({ trackId, over, entries, segmentEnds, byId }): PreviewStageRow => {
      const layer = layers.find(item => item.trackId === trackId)
      const transition = layer?.transition ?? null
      const active = layer && byId.get(layer.clip.id)
      const slots: PreviewVideoSlot[] = []
      if (transition) {
        const from = byId.get(transition.fromClip.id)!
        slots.push(standby(from, Math.max(from.clip.startFrame, from.clip.endFrame - 1), videoStageOverlay(transition).outgoing))
      }
      const activeSlot: PreviewVideoSlot | null = active ? {
        ...active, stageRole: 'visible', playing: playing && playheadFrame < movingEndFrame(active.clip), bindMediaClock: active.clip.id === clock, playheadFrame,
        opacity: over && transition ? transition.incomingOpacity : 1,
      } : null
      if (activeSlot) slots.push(activeSlot)

      // 连续区间内的拆分共用当前元素，只预定位下一段。空隙中保留这个待命元素。
      const segmentEnd = active && segmentEnds.get(active.segKey)
      const next = entries.find(({ clip, segKey }) => segmentEnd === undefined
        ? clip.startFrame > playheadFrame
        : clip.startFrame >= segmentEnd && segKey !== active?.segKey)
      if (next) slots.push(standby(next))
      return { trackId, over, slots, transition, activeSlot }
    })
    return { playing, rows: planned, backdrops: layers.filter(({ trackId }) => !rows.some(row => row.trackId === trackId)) }
  }
}
