import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { cn } from '../../utils/cn'
import { buildClipFromGenerationNode } from '../generationCanvas/model/buildClipFromGenerationNode'
import { adoptGenerationNode } from '../adoption/adoptGenerationNode'
import { reportAdoptionOutcome } from '../adoption/adoptionReceipt'
import { tryAddAssetFromDragData } from './addAssetToTimeline'
import { ASSET_LIBRARY_DRAG_MIME } from '../assets/assetLibraryDrag'
import { appendFrame, clientXToFrame, frameToPixel, nearestLegalStart } from './kernel/timelineGeometry'
import { decodeTimelineGenerationNodeDragPayload, TIMELINE_GENERATION_NODE_DRAG_MIME, type TimelineIncoming } from './timelineDragPayload'
import TimelineClip from './TimelineClip'
import { TimelineDragHint } from './TimelineClipLayers'
import { TimelineClipOutline } from './TimelineNewRow'
import { TimelineTrackHead } from './TimelineTrackHead'
import { TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { timelineTimecodePrecise } from './timelineTimecode'
import { savedTrackType, trackAccepts, type TimelineClip as TimelineClipData, type TimelineClipType, type TimelineRowRole, type TimelineTrack as TimelineTrackData } from './timelineTypes'
import { notify } from '../../ui/notificationPolicy'
import { TimelineSeams } from './TimelineSeam'
import { TimelineShotGaps } from './TimelineShotGap'
import { useTimelineGestureActive } from './timelineGesture'
import type { TimelineTransitionFeedback } from './timelineVisualFeedback'

type TimelineTrackProps = {
  track: TimelineTrackData
  role: TimelineRowRole
  /** 第几行：画面从主行数，往上是正的、往下是负的；声音从第一行往下数。 */
  layer: number
  /** 这一行里有一段正被拎去别的行：手里那一段还画在这儿（跟着指针走），原位留一个虚框。 */
  held?: { clip: TimelineClipData; from: TimelineClipData } | null
  /** 从别的行拎来、松手就落在这一行的那一段：先画一个框。 */
  landing?: TimelineClipData | null
  transitionFeedback?: readonly TimelineTransitionFeedback[]
  /** 正拖进时间轴、且这条轨收得下的那份素材。 */
  incoming?: TimelineIncoming | null
  /** 没放成、没生成成的原因，还有放好以后的回执：由面板在底下说一条，不占这条轨的地方。 */
  onFeedback: (message: string) => void
}

const TRACK_NAME_KEY: Record<TimelineClipType, string> = {
  image: 'timelineEditor.track.imageLabel',
  video: 'timelineEditor.track.videoLabel',
  audio: 'timelineEditor.track.audioLabel',
}

const showLandingRow = (row: HTMLElement | null) => row?.scrollIntoView?.({ block: 'nearest' })

function TimelineTrack({ track, role, layer, held = null, landing: arriving = null, transitionFeedback = [], incoming = null, onFeedback }: TimelineTrackProps): JSX.Element {
  const { t } = useTranslation()
  const trackType = savedTrackType(track)
  // DOM 顺序按稳定 id、不跟时间顺序走：片段位置本来就是 absolute，而被拖片段正被指针捕获——
  // 时间顺序一变 React 就会挪它的 DOM 节点，浏览器随即丢捕获、手势被当成打断回滚。
  const clipsInDomOrder = React.useMemo(
    () => [...track.clips.filter((clip) => clip.id !== held?.clip.id && clip.id !== arriving?.id), ...(held ? [held.clip] : [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [arriving, held, track.clips],
  )
  // 真起作用的转场画在后一段开头，占多长画多宽。硬切没有长度，不画。
  const entering = new Map(transitionFeedback.flatMap(({ transition, from, durationFrames, reason }) => (
    reason === null && from && durationFrames ? [[transition.toClipId, { frames: durationFrames, from: transition.type === 'dissolve' ? from : undefined }] as const] : []
  )))
  const gestureActive = useTimelineGestureActive()
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)
  // 只订阅渲染真正用到的 scale/fps，**不订阅整条 timeline**：播放推进每帧换 timeline 引用，
  // 订阅整条会让本轨道（连同所有 clip）每帧重渲；playhead 由独立 overlay 订阅 playheadFrame。
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  const fps = useWorkbenchStore((state) => state.timeline.fps)
  const setTimelinePlayhead = useWorkbenchStore((state) => state.setTimelinePlayhead)
  const setTimelineSelection = useWorkbenchStore((state) => state.setTimelineSelection)
  const clipsRef = React.useRef<HTMLDivElement | null>(null)
  const presentFeedback = React.useCallback((message: string) => {
    notify({ identity: `timeline-track:${track.id}`, reason: 'drop', level: 'inline', type: 'error', message, present: onFeedback })
  }, [onFeedback, track.id])
  // 拖着素材停在这条轨上时，松手会落在哪一段。
  const [landing, setLanding] = React.useState<{ start: number; length: number } | null>(null)
  // 平时空着的轨不画，拎着素材进来才亮出来；面板贴着内容高，不滚过去它就在下沿外面。
  const landingRow = Boolean(incoming) && track.clips.length === 0

  const resolveFrame = React.useCallback(
    (clientX: number) => {
      const rect = clipsRef.current?.getBoundingClientRect()
      if (!rect) return 0
      return clientXToFrame(clientX, rect.left, scale)
    },
    [scale],
  )

  // 接受拖入的类型：生成节点或素材库三类媒体。dragover 时只能读 types 不能读 payload，
  // 具体 kind 与轨道匹配在 drop 时校验。
  const acceptsDragTypes = React.useCallback(
    (types: readonly string[]) => {
      if (types.includes(TIMELINE_GENERATION_NODE_DRAG_MIME)) return true
      return types.includes(ASSET_LIBRARY_DRAG_MIME)
    },
    [],
  )

  // 落点语义：第一段素材一律从头开始；之后素材库拖来的落在光标处（拖本身就是精排），
  // 生成好的镜头默认贴尾（免思考串片），按住 ⌥ 才落在光标处。拖动中的预告和松手落位都问这一处。
  const wantedStart = React.useCallback(
    (event: React.DragEvent): number => {
      const { timeline } = useWorkbenchStore.getState()
      if (timeline.tracks.every((candidate) => candidate.clips.length === 0)) return 0
      return event.altKey || event.dataTransfer.types.includes(ASSET_LIBRARY_DRAG_MIME) ? resolveFrame(event.clientX) : appendFrame(timeline, trackType)
    },
    [resolveFrame, trackType],
  )

  const rejectWrongType = React.useCallback(
    (type: TimelineClipType) => presentFeedback(t('timelineEditor.track.wrongType', { track: t(TRACK_NAME_KEY[type]) })),
    [presentFeedback, t],
  )

  // 素材库三类素材：时长探测/clip 构建走统一 action。
  const handleAssetDrop = React.useCallback(
    (event: React.DragEvent<HTMLDivElement>): boolean => {
      const result = tryAddAssetFromDragData(event.dataTransfer.getData(ASSET_LIBRARY_DRAG_MIME), {
        fps,
        startFrame: wantedStart(event),
        targetTrackType: trackType,
        onFailure: (error) => presentFeedback(error instanceof Error ? error.message : t('timelineEditor.adoption.failedRecovered')),
      })
      if (!result) return false
      event.preventDefault()
      if (result.status === 'reject') rejectWrongType(result.expectedTrack)
      return true
    },
    [trackType, wantedStart, fps, presentFeedback, rejectWrongType, t],
  )

  const handleDrop = React.useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      onFeedback('')
      setLanding(null)
      if (handleAssetDrop(event)) return
      const payload = decodeTimelineGenerationNodeDragPayload(event.dataTransfer.getData(TIMELINE_GENERATION_NODE_DRAG_MIME))
      if (!payload) return
      const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === payload.nodeId) || payload.node
      const clip = buildClipFromGenerationNode(node, { fps, resultId: payload.resultId })
      if (!clip) return
      event.preventDefault()
      if (!trackAccepts(track, clip.type)) {
        rejectWrongType(clip.type)
        return
      }
      // P5 E1：把生成产物拖进轨道也是一次**采纳**，必须走桥——这里曾是最后一条直写旁路，
      // 画布拖拽（BaseGenerationNode）和预览来源拖拽（PreviewSourcePanel）都汇到这儿。
      // 收得下就不拒收：想放的位置被占就滑到最近的空位（⌥ 自由落点 / 默认贴尾）。
      const startFrame = nearestLegalStart(track.clips, clip.frameCount, wantedStart(event))
      void adoptGenerationNode(node, { placement: { kind: 'frame', startFrame } }).then((outcome) => {
        // 拖放时用户已经在看着轴了，回执不再展开面板（与画布拖拽路径一致）。
        reportAdoptionOutcome(outcome, { revealTimeline: false, level: 'inline', present: onFeedback })
      }).catch((error: unknown) => presentFeedback(error instanceof Error ? error.message : t('timelineEditor.adoption.failedRecovered')))
    },
    [handleAssetDrop, wantedStart, rejectWrongType, presentFeedback, onFeedback, fps, track, t],
  )

  return (
    <div
      ref={landingRow ? showLandingRow : undefined}
      className={cn('workbench-timeline-track', held && 'relative z-20')}
      data-testid="timeline-track"
      data-row-kind={role === 'sound' ? 'sound' : 'picture'}
      data-row-layer={role === 'backdrop' ? undefined : layer}
      data-row-waiting={track.clips.length === 0 && incoming ? 'true' : undefined}
      data-track-type={trackType}
      data-track-id={track.id}
    >
      <div className="flex bg-workbench-lane" style={{ height: TIMELINE_ROW_HEIGHT[role] }}>
        <TimelineTrackHead kind={layer < 0 ? 'under' : role} track={track} />
        <div
          ref={clipsRef}
          className={cn(
            'workbench-timeline-track__clips group/clips',
            'relative h-full w-[var(--workbench-timeline-content-width)] flex-none cursor-crosshair',
            incoming && 'shadow-[inset_0_0_0_1px_var(--nomi-ink-60)]',
          )}
          data-drag-over={landing ? 'true' : 'false'}
          data-drop-valid={incoming ? 'true' : undefined}
          onClick={(event) => {
            // 剪刀模式：点轨道空白不移 playhead（只有点在 clip 上才分割，由 TimelineClip 处理）
            if (useWorkbenchStore.getState().timelineSplitMode) return
            // 点轨道空白：移动 playhead 并清空多选（点 clip 会 stopPropagation，不触发此处）
            setTimelinePlayhead(resolveFrame(event.clientX))
            if (!event.shiftKey) setTimelineSelection([])
          }}
          onDragEnter={(event) => {
            if (acceptsDragTypes(event.dataTransfer.types)) event.preventDefault()
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) setLanding(null)
          }}
          onDragOver={(event) => {
            if (!acceptsDragTypes(event.dataTransfer.types)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
            if (!incoming) return
            const length = Math.round((incoming.seconds ?? 0) * fps)
            const start = nearestLegalStart(track.clips, length, wantedStart(event))
            setLanding((current) => (current?.start === start && current.length === length ? current : { start, length }))
          }}
          onDrop={handleDrop}
        >
          {landing && incoming ? (
            <div
              className={cn('workbench-timeline-track__drop-caret', 'pointer-events-none absolute inset-y-0 z-[2] min-w-0.5 rounded-nomi-sm bg-nomi-ink-10 shadow-[inset_0_0_0_1px_var(--nomi-ink-60)]')}
              style={{ left: frameToPixel(landing.start, scale), width: frameToPixel(landing.length, scale) }}
            >
              <TimelineDragHint>{t('timelineEditor.track.placeAt', { timecode: timelineTimecodePrecise(landing.start, fps) })}</TimelineDragHint>
            </div>
          ) : null}
          {gestureActive || role === 'sound' || role === 'overlay' ? null : <TimelineShotGaps track={track} height={TIMELINE_ROW_HEIGHT[role]} onFailure={presentFeedback} />}
          {held ? <TimelineClipOutline clip={held.from} scale={scale} home /> : null}
          {arriving ? <TimelineClipOutline clip={arriving} scale={scale} /> : null}
          {clipsInDomOrder.map((clip) => (
            <TimelineClip key={clip.id} clip={clip} role={role} enterFrames={entering.get(clip.id)?.frames} enterFrom={entering.get(clip.id)?.from} />
          ))}
          {role === 'sound' ? null : <TimelineSeams track={track} kind={role} transitions={transitionFeedback} still={!gestureActive && !splitMode} />}
        </div>
      </div>
    </div>
  )
}

// TimelinePanel 为 playhead 线每帧重渲，但 track 引用在播放推进时稳定（immer）；memo 后
// 未变的轨道（连同其 clip 子树）跳过重渲，把每帧重渲范围收窄到「只有 playhead 那根竖线」。
export default React.memo(TimelineTrack)
