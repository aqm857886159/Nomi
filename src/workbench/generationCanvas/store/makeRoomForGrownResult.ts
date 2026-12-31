/**
 * 结果回来、卡长高以后让下面的卡让开（几何在 model/pushDownGrownCard.ts）。唯一入口：画布 store 的
 * 「结果落地」和「量到媒体尺寸」两处，助手 / 分镜 / 画布发起的生成都从这里过。
 *
 * - 只认这一次打开项目后落地的结果：打开老项目时补量尺寸不许动他摆好的版面。
 * - 不是他的一步编辑：不进撤销栈，也不混进上一步；位置照普通移动存盘、记日志。
 */
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { pushDownForGrownCard } from '../model/pushDownGrownCard'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { absorbIntoCanvasHistory, getUndoJournalGeneration } from '../events/canvasPatchHistory'
import { bumpPersistRevision } from './canvasGuards'
import type { GenerationCanvasState } from './canvasStoreTypes'

type Set_ = (recipe: (state: GenerationCanvasState) => void) => void

const landed = new Set<string>()
let pushed: GenerationCanvasNode[] = []
const key = (nodeId: string): string => `${getUndoJournalGeneration()}:${nodeId}`

export const markResultLanded = (nodeId: string): void => { landed.add(key(nodeId)) }
export const hasLandedResult = (nodeId: string): boolean => landed.has(key(nodeId))

/** 这次被挪开的卡（挪之前的样子）；画布边缘提示取走一次，用来说「被推到屏幕外了」。 */
export function takePushedCards(): GenerationCanvasNode[] {
  const taken = pushed
  pushed = []
  return taken
}

export function makeRoomForGrownResult(set: Set_, get: () => GenerationCanvasState, before: GenerationCanvasNode): void {
  if (!hasLandedResult(before.id)) return
  const { nodes, groups = [] } = get()
  const { positions, frameShifts } = pushDownForGrownCard(nodes, groups, before)
  if (!positions.size && !frameShifts.size) return
  pushed = [...pushed, ...nodes.filter((node) => positions.has(node.id))]
  set((state) => {
    for (const node of state.nodes) {
      const position = positions.get(node.id)
      if (position) node.position = position
    }
    for (const group of state.groups) {
      const shift = frameShifts.get(group.id)
      if (shift && group.frameBounds) group.frameBounds = { ...group.frameBounds, y: group.frameBounds.y + shift }
    }
    bumpPersistRevision(state)
  })
  const live = get()
  const movedNodes = new Map(live.nodes.filter((node) => positions.has(node.id)).map((node) => [node.id, node]))
  const movedGroups = new Map(live.groups.filter((group) => frameShifts.has(group.id)).map((group) => [group.id, group]))
  // 量尺寸那扇门不发事件，长高那张的尺寸也要一起同步，否则这次记账会把它算进上一步。
  const grown = live.nodes.find((node) => node.id === before.id)!
  absorbIntoCanvasHistory((projection) => ({
    ...projection,
    nodes: projection.nodes.map((node) => movedNodes.has(node.id) ? { ...node, position: movedNodes.get(node.id)!.position }
      : node.id === grown.id ? { ...node, meta: grown.meta } : node),
    groups: projection.groups.map((group) => movedGroups.get(group.id)?.frameBounds ? { ...group, frameBounds: movedGroups.get(group.id)!.frameBounds } : group),
  }))
  emitCanvasGesture([
    ...[...movedNodes.values()].map((node) => ({ type: 'canvas.node.moved', payload: { nodeId: node.id, position: node.position } })),
    ...[...movedGroups.values()].map((group) => ({ type: 'canvas.group.updated', payload: { group } })),
  ], { source: 'runtime' })
}
