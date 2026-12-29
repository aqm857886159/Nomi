import React, { type JSX } from 'react'
import { useWorkbenchStore } from '../workbenchStore'
import { isLookingBack, shownTimeline } from './timelineCommit'
import { cn } from '../../utils/cn'
import TimelineClip from './TimelineClip'
import { TimelineClipOutline } from './TimelineNewRow'
import { TimelineTrackHead } from './TimelineTrackHead'
import { TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { savedTrackType, type TimelineClip as TimelineClipData, type TimelineRowRole, type TimelineTrack as TimelineTrackData } from './timelineTypes'
import { notify } from '../../ui/notificationPolicy'
import { TimelineSeams } from './TimelineSeam'
import { TimelineShotGaps } from './TimelineShotGap'
import type { TimelineTransitionFeedback } from './timelineVisualFeedback'

type TimelineTrackProps = {
  track: TimelineTrackData
  role: TimelineRowRole
  /** 第几行：画面从主行数，往上是正的、往下是负的；声音从第一行往下数。 */
  layer: number
  /** 这一行里有几段正被拎去别的行：手里的还画在这儿（跟着指针走），原位各留一个虚框；拎的是副本，原来那段照旧画在原位。 */
  held?: readonly { clip: TimelineClipData; from: TimelineClipData; copy: boolean }[] | null
  /** 从别的行、或者从时间轴外面拿来，松手就落在这一行的：先各画一个框。note = 写在手里那一段的框上。 */
  landing?: { clips: readonly TimelineClipData[]; heldId: string; note?: string } | null
  /** 平时空着不画，等着接手里的东西才画出来。 */
  waiting?: boolean
  /** 手里拿着东西：缝和空位先不亮，免得和落点混在一起。 */
  carrying?: boolean
  transitionFeedback?: readonly TimelineTransitionFeedback[]
  /** 没放成、没生成成的原因，还有放好以后的回执：由面板在底下说一条，不占这条轨的地方。 */
  onFeedback: (message: string) => void
}

const showLandingRow = (row: HTMLElement | null) => row?.scrollIntoView?.({ block: 'nearest' })

function TimelineTrack({ track, role, layer, held = null, landing = null, waiting = false, carrying = false, transitionFeedback = [], onFeedback }: TimelineTrackProps): JSX.Element {
  const trackType = savedTrackType(track)
  // DOM 顺序按稳定 id、不跟时间顺序走：片段位置本来就是 absolute，而被拖片段正被指针捕获——
  // 时间顺序一变 React 就会挪它的 DOM 节点，浏览器随即丢捕获、手势被当成打断回滚。
  const clipsInDomOrder = React.useMemo(
    () => {
      const inHand = held?.map(({ clip }) => clip) ?? [], away = new Set([...inHand, ...(landing?.clips ?? [])].map(({ id }) => id))
      return [...track.clips.filter((clip) => !away.has(clip.id)), ...inHand].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    },
    [landing, held, track.clips],
  )
  // 真起作用的转场画在后一段开头，占多长画多宽。硬切没有长度，不画。
  const entering = new Map(transitionFeedback.flatMap(({ transition, from, durationFrames, reason }) => (
    reason === null && from && durationFrames ? [[transition.toClipId, { frames: durationFrames, from: transition.type === 'dissolve' ? from : undefined }] as const] : []
  )))
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)
  // 只订阅渲染真正用到的 scale，**不订阅整条 timeline**：播放推进每帧换 timeline 引用，
  // 订阅整条会让本轨道（连同所有 clip）每帧重渲；playhead 由独立 overlay 订阅 playheadFrame。
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  const lookingBack = useWorkbenchStore(isLookingBack)
  const presentFeedback = React.useCallback((message: string) => {
    notify({ identity: `timeline-track:${track.id}`, reason: 'drop', level: 'inline', type: 'error', message, present: onFeedback })
  }, [onFeedback, track.id])

  return (
    <div
      ref={waiting && landing ? showLandingRow : undefined}
      className={cn('workbench-timeline-track', held && 'relative z-20')}
      data-testid="timeline-track"
      data-row-kind={role === 'sound' ? 'sound' : 'picture'}
      data-row-layer={role === 'backdrop' ? undefined : layer}
      data-row-waiting={waiting ? 'true' : undefined}
      data-track-type={trackType}
      data-track-id={track.id}
    >
      <div className="flex bg-workbench-lane" style={{ height: TIMELINE_ROW_HEIGHT[role] }}>
        <TimelineTrackHead kind={layer < 0 ? 'under' : role} track={track} />
        <div
          className="workbench-timeline-track__clips group/clips relative h-full w-[var(--workbench-timeline-content-width)] flex-none cursor-crosshair"
          data-drop-valid={landing ? 'true' : undefined}
        >
          {carrying || lookingBack || role === 'sound' || role === 'overlay' ? null : <TimelineShotGaps track={track} height={TIMELINE_ROW_HEIGHT[role]} onFailure={presentFeedback} />}
          {held?.map(({ from, copy }) => copy ? <TimelineClip key={from.id} clip={from} role={role} /> : <TimelineClipOutline key={from.id} clip={from} scale={scale} home />)}
          {landing?.clips.map((clip) => <TimelineClipOutline key={clip.id} clip={clip} scale={scale} note={clip.id === landing.heldId ? landing.note : undefined} />)}
          {clipsInDomOrder.map((clip) => (
            <TimelineClip key={clip.id} clip={clip} role={role} lifted={held?.some((one) => one.clip === clip)} enterFrames={entering.get(clip.id)?.frames} enterFrom={entering.get(clip.id)?.from} />
          ))}
          {role === 'sound' ? null : <TimelineSeams track={track} kind={role} transitions={transitionFeedback} still={!carrying && !splitMode && !lookingBack} />}
        </div>
      </div>
    </div>
  )
}

// TimelinePanel 为 playhead 线每帧重渲，但 track 引用在播放推进时稳定（immer）；memo 后
// 未变的轨道（连同其 clip 子树）跳过重渲，把每帧重渲范围收窄到「只有 playhead 那根竖线」。
export default React.memo(TimelineTrack)
