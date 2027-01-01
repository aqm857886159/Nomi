import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { canvasHistoryHead, recordPrimaryChange } from '../events/canvasPatchHistory'

type Direction = 'undo' | 'redo'
type TimelineReconcilerMedia = {
  dimensions?: { width: number; height: number } | null
  sourceAspectRatio?: number
  durationSeconds?: number
}

type TimelineReconciler = {
  getState(): {
    timelineHistory: { entries: { pastStates: readonly object[]; futureStates: readonly object[] } }
    undoTimeline(): void
    redoTimeline(): void
    reconcileTimelineForUpdatedNodes(nodeId: string, result: GenerationNodeResult, media?: TimelineReconcilerMedia): void
    reconcileTimelineForDeletedNodes(nodeIds: readonly string[]): void
    reconcileTimelineForRestoredNodes(nodeIds: readonly string[]): void
  }
}

// 时间轴所在的工作台 store 建好后把自己登记进来（见 workbenchStore.ts 末尾）。桥不 import 工作台 store：
// 那会形成 canvasTimelineBridge → workbenchStore → generationCanvasStore → … → canvasTimelineBridge 静态循环。
let reconciler: TimelineReconciler | null = null

export function registerTimelineReconciler(next: TimelineReconciler): void {
  reconciler = next
}

// 两个面板共用同一次换镜。只配对这一步，不让一个面板撤掉另一个面板之后的独立编辑。
const primaryChanges = new WeakMap<object, object>()
function timelineHead(direction: Direction) {
  const entries = reconciler?.getState().timelineHistory.entries
  return (direction === 'undo' ? entries?.pastStates : entries?.futureStates)?.at(-1)
}

export function reconcilePrimaryChange(
  nodeId: string,
  result: GenerationNodeResult,
  change:
    | { selected: object | undefined; media?: TimelineReconcilerMedia }
    | { generated: GenerationNodeResult | undefined; priorMeta?: Readonly<Record<string, unknown>>; media?: TimelineReconcilerMedia },
) {
  const previous = timelineHead('undo')
  reconciler?.getState().reconcileTimelineForUpdatedNodes(nodeId, result, change.media)
  const frame = timelineHead('undo')
  if (!frame || frame === previous) return
  const step = 'selected' in change ? change.selected
    : change.generated && change.generated.id !== result.id && recordPrimaryChange(nodeId, change.generated, change.priorMeta)
  if (!step) return
  primaryChanges.set(frame, step)
  return step
}

/** 两边的栈顶仍是同一步才联动。先移动本侧，另一侧回调时就不会再次命中。 */
export function travelPrimaryChange(direction: Direction, travel: () => void, other?: () => void) {
  const frame = timelineHead(direction)
  const step = frame && primaryChanges.get(frame)
  if (!step || step !== canvasHistoryHead(direction)) return travel()
  travel()
  if (other) other()
  else if (direction === 'undo') reconciler?.getState().undoTimeline()
  else reconciler?.getState().redoTimeline()
  // zundo 移动后用新的帧对象保存反向操作。
  const reverse = timelineHead(direction === 'undo' ? 'redo' : 'undo')
  if (reverse) primaryChanges.set(reverse, step)
}

// 画布节点集合变了 → 时间轴对账(数据一致性)。clip 创建时把节点产物 url 快照冻结，主图变化走上面的换镜口：
// 节点被删,时间轴要摘掉引用它的 clip;节点被放回(撤销 / 重做 / 补偿),要把当初摘下的 clip 放回原位。
// 所有「节点集合变了」的入口都过这里,不各写各的——否则删得掉、撤销找不回(分镜删除后撤销丢片段)。
// 跨 store 最小耦合:只在 action 运行时取 getState()(不在模块初始化期触碰,避免
// workbenchStore→genStore→canvasNodeActions→workbenchStore 循环初始化)。无命中是 no-op,绝不影响画布本身。

export function reconcileTimelineForDeletedNodes(nodeIds: readonly string[]): void {
  if (nodeIds.length) reconciler?.getState().reconcileTimelineForDeletedNodes(nodeIds)
}

export function reconcileTimelineForRestoredNodes(nodeIds: readonly string[]): void {
  if (nodeIds.length) reconciler?.getState().reconcileTimelineForRestoredNodes(nodeIds)
}

/** 整张图被换掉(撤销 / 重做 / 外部写)时按前后节点差分:消失的摘 clip,出现的放回。 */
export function reconcileTimelineForNodeSetChange(before: readonly { id: string }[], after: readonly { id: string }[]): void {
  const beforeIds = new Set(before.map((node) => node.id))
  const afterIds = new Set(after.map((node) => node.id))
  reconcileTimelineForDeletedNodes([...beforeIds].filter((id) => !afterIds.has(id)))
  reconcileTimelineForRestoredNodes([...afterIds].filter((id) => !beforeIds.has(id)))
}
