/**
 * 「结果回来以后这张卡长高了，下面被压到的卡往下让」的几何（2026-12-31 拍板，乙）。纯函数。
 *
 * - 只让这次长高新压出来的：长高前就叠在一起的是他自己摆的，不动。
 * - 只往下、只让同一列（左右有交叠）的；一张让开后又压到的接着让。
 * - 分组框是一整块：框里的卡在框里让，框跟着长；框长大压到别人、或框整个被压到，整框一起走。
 * - 「一张卡占多大」问 occupiedSize；让开后保持原来的间距，最多到画布避让用的那个数。
 * - 同一列里结果先后回来不影响最后的位置。跨两列挤在一起时先后可以差一点，但都不压住。
 */
import type { GenerationCanvasNode, NodeGroup } from './generationCanvasTypes'
import { resolveGroupFrameRect } from './canvasGroupFrameRect'
import { safeNodePosition } from '../nodes/nodeSizing'
import { occupiedSize } from '../store/resolveInsertionPosition'
import { NODE_RENDER_SAFETY } from '../../../../electron/shared/canvas/canvasNodeLayout'

type Rect = { x: number; y: number; width: number; height: number }
type Item = { id: string; rect: Rect }
export type PushDown = {
  /** 要挪的卡 → 新位置。 */
  positions: Map<string, { x: number; y: number }>
  /** 整框下移的组 → 下移多少。 */
  frameShifts: Map<string, number>
}

const categoryOf = (value: { categoryId?: string }): string => value.categoryId || 'shots'
const bottom = (rect: Rect): number => rect.y + rect.height
const sideBySide = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width
const stacked = (a: Rect, b: Rect): boolean => sideBySide(a, b) && a.y < bottom(b) && b.y < bottom(a)

function cardRect(node: GenerationCanvasNode): Rect {
  return { ...safeNodePosition(node), ...occupiedSize(node) }
}

/** 在同一层里往下让。`grown` = 这次长高的那一块（长高前 / 长高后）；返回挪过的块的新顶边。 */
function settle(items: readonly Item[], grown: { id: string; before: Rect; after: Rect }): Map<string, number> {
  const rects = new Map(items.map((item) => [item.id, item.rect]))
  const moved = new Map<string, number>()
  if (bottom(grown.after) <= bottom(grown.before)) return moved
  // 谁在谁下面、本来隔多少，一律按这一次挪动之前的样子算：挪过一半再量会量出个大间距，先后不同结果就不同。
  const original = new Map(items.map((item) => [item.id, item.rect])).set(grown.id, grown.before)
  rects.set(grown.id, grown.after)
  const queue = [grown.id]
  while (queue.length) {
    const id = queue.shift()!
    const before = original.get(id)!
    const after = rects.get(id)!
    for (const item of items) {
      if (item.id === id || item.id === grown.id) continue
      const rect = rects.get(item.id)!
      const start = original.get(item.id)!
      if (start.y <= before.y || !sideBySide(rect, after) || stacked(start, before)) continue
      // 让开以后留的间距 = 长高前本来的间距，最多一个画布避让间距：手排得紧的只挪长出来的那几个像素。
      // 只舍到百分位（去浮点尾差）：往上取整会让带小数的版面按先后多出 1 像素。
      const top = Math.round((bottom(after) + Math.min(NODE_RENDER_SAFETY, Math.max(0, start.y - bottom(before)))) * 100) / 100
      if (rect.y >= top) continue
      rects.set(item.id, { ...rect, y: top })
      moved.set(item.id, top)
      queue.push(item.id)
    }
  }
  return moved
}

export function pushDownForGrownCard(
  nodes: readonly GenerationCanvasNode[],
  groups: readonly NodeGroup[],
  before: GenerationCanvasNode,
): PushDown {
  const result: PushDown = { positions: new Map(), frameShifts: new Map() }
  const after = nodes.find((node) => node.id === before.id)
  if (!after) return result
  const category = categoryOf(after)
  const sameCategory = nodes.filter((node) => categoryOf(node) === category)
  const nodeById = new Map(sameCategory.map((node) => [node.id, node]))
  // 收起的组里的卡看不见，不参与让位。
  const open = groups.filter((group) => categoryOf(group) === category && !group.collapsed)
  const hidden = new Set(groups.filter((group) => group.collapsed).flatMap((group) => group.nodeIds))
  if (hidden.has(before.id)) return result
  const grouped = new Set(open.flatMap((group) => group.nodeIds))
  const toItem = (node: GenerationCanvasNode): Item => ({ id: node.id, rect: cardRect(node) })
  const moveCard = (node: GenerationCanvasNode, y: number) => result.positions.set(node.id, { x: node.position.x, y })
  const frameRect = (group: NodeGroup, byId: ReadonlyMap<string, GenerationCanvasNode>): Rect | null => {
    const frame = resolveGroupFrameRect(group, byId)
    return frame && { x: frame.rect.x, y: frame.rect.y, width: frame.rect.w, height: frame.rect.h }
  }

  let top = { id: before.id, before: cardRect(before), after: cardRect(after) }
  const own = open.find((group) => group.nodeIds.includes(before.id))
  if (own) {
    const members = sameCategory.filter((node) => own.nodeIds.includes(node.id))
    for (const [id, y] of settle(members.map(toItem), top)) moveCard(nodeById.get(id)!, y)
    const moved = new Map(nodeById)
    for (const [id, position] of result.positions) moved.set(id, { ...nodeById.get(id)!, position })
    const from = frameRect(own, new Map(nodeById).set(before.id, before))
    const to = frameRect(own, moved)
    if (!from || !to) return result
    top = { id: own.id, before: from, after: to }
  }

  const units: Item[] = sameCategory.filter((node) => !grouped.has(node.id) && !hidden.has(node.id)).map(toItem)
  for (const group of open) {
    const rect = group.id === own?.id ? top.after : frameRect(group, nodeById)
    if (rect) units.push({ id: group.id, rect })
  }
  for (const [id, y] of settle(units, top)) {
    const group = open.find((candidate) => candidate.id === id)
    if (!group) {
      moveCard(nodeById.get(id)!, y)
      continue
    }
    const shift = Math.ceil(y - units.find((unit) => unit.id === id)!.rect.y)
    result.frameShifts.set(id, shift)
    for (const nodeId of group.nodeIds) {
      const member = nodeById.get(nodeId)
      if (member) moveCard(member, Math.round(member.position.y + shift))
    }
  }
  return result
}
