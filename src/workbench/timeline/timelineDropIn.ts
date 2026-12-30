import { adoptGenerationNode } from '../adoption/adoptGenerationNode'
import { reportAdoptionOutcome } from '../adoption/adoptionReceipt'
import { ASSET_LIBRARY_DRAG_MIME } from '../assets/assetLibraryDrag'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { dropAssetsOnTimeline } from './addAssetToTimeline'
import { clientXToFrame } from './kernel/timelineGeometry'
import { buildSnapPoints, heldSnap, pixelThresholdToFrames, resolveSnap, snapEnds, snapLabel } from './snapping'
import { createDragSnapSwitch } from './snapping/dragSnapSwitch'
import { decodeTimelineGenerationNodeDragPayload, TIMELINE_GENERATION_NODE_DRAG_MIME, type TimelineIncoming } from './timelineDragPayload'
import { followEdges, type EdgeScroll } from './timelineEdgeScroll'
import { aimAtRows, landingOf, measureTimelineRows, nextLanding, type TimelineLanding } from './timelineLanding'
import type { TimelineClip, TimelineRowTarget, TimelineState } from './timelineTypes'

// 从时间轴外面拿进来的（素材格、镜头格、画布上的卡片、电脑里的文件），到了时间轴上会落在哪，只在这里答。
// 指针每动一下叫 carryOverTimeline：屏上亮出会落在哪，也把那个位置交回来；拖走叫 leaveTimeline 收干净。
// 松手时拿最后交回来的位置去放（dropOnTimeline），落下的就是亮着的那一处。

/** 从第几帧开始、放在哪一行。原样交给内核的 place。 */
export type TimelineDrop = { startFrame: number } & TimelineRowTarget
type Pointer = { clientX: number; clientY: number; metaKey: boolean; ctrlKey: boolean }

/** 还没放下来的那一段先用这个编号占位，不会进时间轴。 */
const CARRIED_ID = '__carried__'

type Carrying = {
  tracks: HTMLElement
  at: Pointer
  carried: TimelineIncoming
  snaps: ReturnType<typeof createDragSnapSwitch>
  aim: ReturnType<typeof aimAtRows>
  edges: EdgeScroll
  /** 上一回亮的是哪儿：指针没挪出这一帧、这一行，就不用再算再画。 */
  shown?: { timeline: TimelineState; drop: TimelineDrop }
  /** 本次拖动自己腾出的落点，不继承在途落放或上一类素材留下的行。 */
  landing?: TimelineLanding | null
}
let carrying: Carrying | null = null

/** 指针下面的时间轴；没有就是 null。被拖的卡片自己挡在最上面，所以要一层层往下找。 */
export function timelineUnder({ clientX, clientY }: Pick<Pointer, 'clientX' | 'clientY'>): HTMLElement | null {
  for (const element of document.elementsFromPoint(clientX, clientY)) {
    const tracks = element.closest<HTMLElement>('.workbench-timeline__tracks')
    if (tracks) return tracks
  }
  return null
}

function land(now: Carrying): TimelineDrop {
  const store = useWorkbenchStore.getState()
  const { timeline } = store, { fps, scale } = timeline
  // 没存过多长的，松手后读了文件才知道：先按一帧画，只说从哪儿开始。
  const length = Math.max(1, Math.round((now.carried.seconds ?? 0) * fps))
  const targets = { playheadFrame: store.timelinePlayheadFrame }
  const lanes = now.tracks.querySelector('.workbench-timeline__ruler-content')
  // 第一段总是从头开始，不管指针停在哪。
  const empty = timeline.tracks.every((track) => track.clips.length === 0)
  const pointed = empty ? 0 : clientXToFrame(now.at.clientX, lanes?.getBoundingClientRect().left ?? 0, scale)
  const snapping = !empty && now.snaps(now.at)
  const points = snapping ? buildSnapPoints(timeline, targets) : []
  const threshold = pixelThresholdToFrames(scale)
  const head = snapping && now.carried.seconds === undefined
    ? resolveSnap(pointed, points, threshold)
    : null
  const { start, snap } = snapping && now.carried.seconds !== undefined
    ? snapEnds(pointed, length, points, threshold)
    : { start: head?.frame ?? pointed, snap: head }
  const rowKind = now.carried.kind === 'audio' ? 'sound' : 'picture'
  const drop: TimelineDrop = { startFrame: start, ...now.aim(rowKind, now.at.clientY), rowKind }
  const before = now.shown
  if (before?.timeline === timeline && before.drop.startFrame === drop.startFrame && before.drop.layer === drop.layer && before.drop.insert === drop.insert && before.drop.rowKind === drop.rowKind) return before.drop
  now.shown = { timeline, drop }
  const clip: TimelineClip = { id: CARRIED_ID, type: now.carried.kind, sourceNodeId: CARRIED_ID, label: '', startFrame: 0, endFrame: length, frameCount: length, offsetStartFrame: 0, offsetEndFrame: 0 }
  const landing = landingOf(timeline, { kind: 'place', sequence: [{ clip }], ...drop }, CARRIED_ID)
  const next = landing && nextLanding(now.landing ?? null, { clipId: CARRIED_ID, before: timeline, after: landing.after }, true)
  now.landing = next
  store.setTimelineLanding(next)
  const guide = landing && heldSnap(snap, [landing.landed.clip.startFrame, landing.landed.clip.endFrame], landing.after, { ...targets, excludeClipIds: new Set([CARRIED_ID]) })
  store.setTimelineSnapGuide(guide && { frame: guide.frame, label: snapLabel(guide.point) })
  return drop
}

/** 拿着东西到了时间轴上面。tracks 用 timelineUnder 问。 */
export function carryOverTimeline(tracks: HTMLElement, at: Pointer, carried: TimelineIncoming): TimelineDrop {
  if (carrying?.tracks !== tracks) {
    leaveTimeline()
    const next: Carrying = { tracks, at, carried, snaps: createDragSnapSwitch(at), aim: aimAtRows(() => measureTimelineRows(tracks)), edges: followEdges(tracks, at, () => { land(next) }) }
    carrying = next
  }
  const now = carrying!
  if ((now.carried.kind === 'audio') !== (carried.kind === 'audio')) now.landing = null
  if (now.carried.kind !== carried.kind || now.carried.seconds !== carried.seconds) now.shown = undefined
  now.at = at
  now.carried = carried
  now.edges.move(at)
  return land(now)
}

/** 拖走了。没拿着东西时什么都不做。 */
export function leaveTimeline(): void {
  if (!carrying) return
  carrying.edges.stop()
  carrying = null
  useWorkbenchStore.getState().setTimelineLanding(null)
  useWorkbenchStore.getState().setTimelineSnapGuide(null)
}

/** 松手了，placing 是正在放。要读文件、要先复制进项目的得等一下：亮着的那一处留到真放下，中间不空一下。 */
export function dropOnTimeline(placing: Promise<unknown>): void {
  const held = useWorkbenchStore.getState().timelineLanding
  leaveTimeline()
  useWorkbenchStore.getState().setTimelineLanding(held)
  const settled = () => { if (useWorkbenchStore.getState().timelineLanding === held) useWorkbenchStore.getState().setTimelineLanding(null) }
  void placing.then(settled, settled)
}

/** 出好片的镜头放到这儿。他正看着时间轴，回执不再把面板展开。 */
export function dropNodeOnTimeline(node: GenerationCanvasNode, drop: TimelineDrop, receipt: { level: 'inline'; present: (message: string) => void } | { level?: undefined } = {}): Promise<void> {
  const placing = adoptGenerationNode(node, { placement: { kind: 'frame', ...drop } }).then((outcome) => reportAdoptionOutcome(outcome, { revealTimeline: false, ...receipt }))
  dropOnTimeline(placing)
  return placing
}

/** 松手时带着的那份数据：素材（可以是好几份）或者一个镜头。present 说放好了，onFailure 说没放成。 */
export function dropDataOnTimeline(data: Pick<DataTransfer, 'getData'>, drop: TimelineDrop, present: (message: string) => void, onFailure: (error: unknown) => void): void {
  const placing = dropAssetsOnTimeline(data.getData(ASSET_LIBRARY_DRAG_MIME), drop, onFailure)
  if (placing) return dropOnTimeline(placing)
  const payload = decodeTimelineGenerationNodeDragPayload(data.getData(TIMELINE_GENERATION_NODE_DRAG_MIME))
  if (!payload) return leaveTimeline()
  const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === payload.nodeId) || payload.node
  void dropNodeOnTimeline(node, drop, { level: 'inline', present }).catch(onFailure)
}
