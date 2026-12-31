// 画布「一键整理」布局（方案 A，2026-06-19）。纯函数：同点堆叠用 storyboard 网格，已有布局仅解开碰撞。
//
// 为什么需要它：落点系统每处都「局部合理」（螺旋避让/切片紧凑/批量分层），但**没有全局组织**，
// 节点只在诞生那刻摆一次，多批 agent + 手拖 + 切片累积成毛线球，且回不到整齐。整理是按需 action，
// 同点堆叠时收纳成：材料行（顶）→ 镜头网格（按 shotIndex 阅读序，随宽折行）→ 切片贴父镜头成簇。
//
// 散节点和分组框都按实际渲染尺寸排版，间距统一用 NODE_RENDER_SAFETY。
import { NODE_RENDER_SAFETY } from '../../../../electron/shared/canvas/canvasNodeLayout'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { overlaps } from '../../../../electron/shared/canvas/canvasNodeLayout'
import { occupiedSize, partitionCardCollisions } from './resolveInsertionPosition'
import { FRAME_CONTENT_PADDING, FRAME_HEADER_RESERVE, frameBoundsFromMembers, unionFrameBounds, type CanvasFrameRect } from '../model/canvasFrameBounds'

export type TidyNode = Pick<GenerationCanvasNode,
  'id' | 'kind' | 'position' | 'size' | 'shotIndex' | 'derivedFrom' | 'meta' | 'renderKind' | 'categoryId' | 'result'
>
export type TidyEdge = { source: string; target: string }

type Point = { x: number; y: number }
type Size = { width: number; height: number }

const ORIGIN_X = 160
const ORIGIN_Y = 160
const LANE_GAP = 80 // 材料区与镜头区之间的分隔

/** 一张卡加上它右边和下面要留的间距。 */
function footprint(node: TidyNode): Size {
  const size = occupiedSize(node)
  return { width: size.width + NODE_RENDER_SAFETY, height: size.height + NODE_RENDER_SAFETY }
}

// 框按整数平移后，同一行的 y 各自可能差半像素。先按行首归带，避免两两比较容差破坏传递性。
function rowBands(nodes: readonly TidyNode[]): Map<number, number> {
  const bands = new Map<number, number>()
  const ys = [...new Set(nodes.map((node) => node.position.y))].sort((a, b) => a - b)
  let start = ys[0]
  for (const y of ys) {
    if (y - start > 2) start = y
    bands.set(y, start)
  }
  return bands
}

/**
 * 当前分类节点 → 整理后坐标。返回 Map<id, position>（与入参等集）。
 * 结构：材料（纯输入）排顶部网格 → 镜头区（按 shotIndex，每镜紧跟其切片）排下方网格。统一流式折行。
 *
 * `targetAspect` = 屏幕宽高比（stage 宽/高）。整块按此比例铺开（layoutWidth = √(总足迹面积×比例)）——
 * 不按视口宽硬折行（那样大节点只塞 3 个/排 → 高瘦长条），而是反推出「该多宽才接近屏幕横向比例」，
 * 「适应视图」后正好铺满宽屏（用户要的「宽、适配电脑屏幕」）。
 */
export function tidyCanvasLayout(
  nodes: readonly TidyNode[],
  edges: readonly TidyEdge[],
  targetAspect: number,
): Map<string, Point> {
  const result = new Map<string, Point>()
  if (nodes.length === 0) return result

  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const idSet = new Set(nodes.map((node) => node.id))
  const incoming = new Map<string, number>()
  const outgoing = new Map<string, number>()
  const incomingIds = new Map<string, string[]>()
  const outgoingIds = new Map<string, string[]>()
  for (const edge of edges) {
    if (!idSet.has(edge.source) || !idSet.has(edge.target)) continue
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1)
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1)
    incomingIds.set(edge.target, [...(incomingIds.get(edge.target) ?? []), edge.source])
    outgoingIds.set(edge.source, [...(outgoingIds.get(edge.source) ?? []), edge.target])
  }
  const connectedNodeIds = new Set<string>()
  for (const [nodeId, count] of incoming) if (count > 0) connectedNodeIds.add(nodeId)
  for (const [nodeId, count] of outgoing) if (count > 0) connectedNodeIds.add(nodeId)

  const graphDepthMemo = new Map<string, number>()
  const graphDepth = (nodeId: string, visiting = new Set<string>()): number => {
    const cached = graphDepthMemo.get(nodeId)
    if (cached !== undefined) return cached
    if (visiting.has(nodeId)) return 0
    visiting.add(nodeId)
    const parents = incomingIds.get(nodeId) ?? []
    const depth = parents.length > 0
      ? Math.max(...parents.map((parentId) => graphDepth(parentId, visiting) + 1))
      : 0
    visiting.delete(nodeId)
    graphDepthMemo.set(nodeId, depth)
    return depth
  }

  const reachableShotIndexMemo = new Map<string, number>()
  const reachableShotIndex = (nodeId: string, visiting = new Set<string>()): number => {
    const cached = reachableShotIndexMemo.get(nodeId)
    if (cached !== undefined) return cached
    const node = nodeById.get(nodeId)
    let best = node?.shotIndex ?? Number.POSITIVE_INFINITY
    if (visiting.has(nodeId)) return best
    visiting.add(nodeId)
    for (const targetId of outgoingIds.get(nodeId) ?? []) {
      best = Math.min(best, reachableShotIndex(targetId, visiting))
    }
    visiting.delete(nodeId)
    reachableShotIndexMemo.set(nodeId, best)
    return best
  }

  // 子节点：切片/裁剪（meta.sourceNodeId 指向集内某节点）。沿 sourceNodeId 链上溯到**根镜头祖先**——
  // 处理嵌套切片（切片的切片）：把整条衍生链都归到那个根镜头的簇，孙切片不掉队（真机根因：旧版只认一层
  // → 父是切片的孙节点永不被摆放，留在老坐标飞出去）。父不在集内则该节点自身降级为镜头。
  const immediateParent = new Map<string, string>()
  for (const node of nodes) {
    const parentId = typeof node.meta?.sourceNodeId === 'string' ? node.meta.sourceNodeId : null
    if (parentId && parentId !== node.id && idSet.has(parentId)) immediateParent.set(node.id, parentId)
  }
  const rootAncestor = (id: string): string => {
    let cur = id
    const seen = new Set<string>()
    while (immediateParent.has(cur) && !seen.has(cur)) {
      seen.add(cur)
      cur = immediateParent.get(cur)!
    }
    return cur
  }
  const childrenByParent = new Map<string, TidyNode[]>()
  const isChild = new Set<string>()
  for (const node of nodes) {
    const root = rootAncestor(node.id)
    if (root === node.id) continue // 自身就是根（非衍生）→ 不是子节点
    const list = childrenByParent.get(root) ?? []
    list.push(node)
    childrenByParent.set(root, list)
    isChild.add(node.id)
  }

  // 材料：纯输入（入边 0 且出边 > 0）。其余非子节点 = 镜头/主节点。
  const materials: TidyNode[] = []
  const mains: TidyNode[] = []
  for (const node of nodes) {
    if (isChild.has(node.id)) continue
    if ((incoming.get(node.id) ?? 0) === 0 && (outgoing.get(node.id) ?? 0) > 0) materials.push(node)
    else mains.push(node)
  }

  // 按目标宽高比反推折行宽度：块面积≈Σ足迹面积，宽=√(面积×比例)，高=√(面积/比例) → 块≈屏幕比例。
  // 至少容下最宽的单个节点（否则它每行独占还溢出）。aspect 夹在合理区间防异常测量产出离谱布局。
  const aspect = Math.min(4, Math.max(0.8, targetAspect || 1.6))
  let totalArea = 0
  let widest = 0
  for (const node of nodes) {
    const fp = footprint(node)
    totalArea += fp.width * fp.height
    widest = Math.max(widest, fp.width)
  }
  const layoutWidth = Math.max(widest, Math.sqrt(totalArea * aspect))
  const rightEdge = ORIGIN_X + layoutWidth

  // 扁平网格流式折行：每项占自身足迹，超宽换行，行高 = 行内最高足迹。返回该段底缘 y。
  // 切片尺寸不可控（常是大图，非小缩略图），故不搞「贴父小簇」（会被大切片撑成超高单列）——
  // 统一当网格项、在流里**紧跟其源镜头**（衍生物相邻、不拉长线），对任意尺寸鲁棒紧凑（Figma tidy 式）。
  const flowGrid = (items: TidyNode[], startY: number): number => {
    let x = ORIGIN_X
    let y = startY
    let rowH = 0
    for (const node of items) {
      const fp = footprint(node)
      if (x > ORIGIN_X && x + fp.width > rightEdge) {
        x = ORIGIN_X
        y += rowH
        rowH = 0
      }
      result.set(node.id, { x: Math.round(x), y: Math.round(y) })
      x += fp.width
      rowH = Math.max(rowH, fp.height)
    }
    return y + rowH
  }

  const withChildren = (anchors: TidyNode[]): TidyNode[] => {
    const out: TidyNode[] = []
    for (const anchor of anchors) {
      out.push(anchor)
      for (const child of childrenByParent.get(anchor.id) ?? []) out.push(child)
    }
    return out
  }

  // 材料区（纯输入，按当前 x 保留左右手感）排顶部；镜头区按 shotIndex、每镜紧跟切片，排材料下方。
  const bands = rowBands(nodes)
  const compareRows = (a: TidyNode, b: TidyNode) => bands.get(a.position.y)! - bands.get(b.position.y)!
  materials.sort((a, b) => {
    const ai = reachableShotIndex(a.id)
    const bi = reachableShotIndex(b.id)
    if (ai !== bi) return ai - bi
    return a.position.x - b.position.x || compareRows(a, b)
  })
  mains.sort((a, b) => {
    const ac = connectedNodeIds.has(a.id)
    const bc = connectedNodeIds.has(b.id)
    if (ac !== bc) return ac ? -1 : 1
    if (ac && bc) {
      const ad = graphDepth(a.id)
      const bd = graphDepth(b.id)
      if (ad !== bd) return ad - bd
      const ai = reachableShotIndex(a.id)
      const bi = reachableShotIndex(b.id)
      if (ai !== bi) return ai - bi
    }
    const ai = a.shotIndex ?? Number.POSITIVE_INFINITY
    const bi = b.shotIndex ?? Number.POSITIVE_INFINITY
    return ai - bi || compareRows(a, b) || a.position.x - b.position.x
  })
  const materialsBottom = materials.length > 0 ? flowGrid(withChildren(materials), ORIGIN_Y) : ORIGIN_Y
  flowGrid(withChildren(mains), materials.length > 0 ? materialsBottom + LANE_GAP : ORIGIN_Y)

  return result
}

export type TidyGroupBlock = {
  id: string
  rect: CanvasFrameRect
  memberIds: readonly string[]
}

type Box = { position: Point; size: Size }

/** Keep each column and its reading order. Every jump clears at least one obstacle. */
function belowObstacles(start: Point, size: Size, fixed: readonly Box[], gap = NODE_RENDER_SAFETY): Point {
  let position = start
  for (const box of [...fixed].sort((a, b) => a.position.y - b.position.y)) {
    if (overlaps(position, size, box.position, box.size)) {
      position = { x: start.x, y: Math.ceil(box.position.y + box.size.height + gap) }
    }
  }
  return position
}

export function tidyCanvasBlocks(
  nodes: readonly TidyNode[],
  edges: readonly TidyEdge[],
  groups: readonly TidyGroupBlock[],
  targetAspect: number,
) {
  const positions = new Map<string, Point>()
  const frames = new Map<string, CanvasFrameRect>()
  const ordered = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
  const { fixed, pending } = partitionCardCollisions(ordered)
  const obstacles: Box[] = [...fixed]
  const headerSpace = FRAME_CONTENT_PADDING + FRAME_HEADER_RESERVE
  const owner = new Map(groups.flatMap(group => group.memberIds.map(id => [id, group.id] as const)))
  const occupiedFrames = new Map(groups.filter(group => group.memberIds.length).map(group => [group.id, group.rect]))
  const frameBox = (rect: CanvasFrameRect): Box => ({ position: rect, size: { width: rect.w, height: rect.h } })
  // A pile dropped on one point has no row order. Use the graph grid only for that pile.
  const piles = new Map<string, typeof pending>()
  for (const card of pending) {
    const key = JSON.stringify([owner.get(card.node.id), card.position.x, card.position.y])
    const pile = piles.get(key) ?? []
    pile.push(card)
    piles.set(key, pile)
  }
  const grid = new Map<string, Point>()
  for (const pile of piles.values()) {
    if (pile.length < 2) continue
    const origin = pile[0].position
    for (const [id, point] of tidyCanvasLayout(pile.map(({ node }) => node), edges, targetAspect)) {
      grid.set(id, { x: origin.x + point.x - ORIGIN_X, y: origin.y + point.y - ORIGIN_Y })
    }
  }
  for (const card of pending) {
    const { node } = card
    const start = grid.get(node.id) ?? card.position
    const groupId = owner.get(node.id)
    const outside = [...occupiedFrames].flatMap(([id, rect]) => id === groupId ? [] : [frameBox(rect)])
    const gap = groupId ? Math.max(headerSpace, NODE_RENDER_SAFETY) : NODE_RENDER_SAFETY
    const position = belowObstacles(start, card.size, [...obstacles, ...outside], gap)
    obstacles.push({ position, size: card.size })
    if (position.x === card.position.x && position.y === card.position.y) continue
    positions.set(node.id, position)
    if (groupId) {
      // The original rendered frame already includes all stationary members.
      const content = frameBoundsFromMembers([{ ...position, ...card.size }])
      const rect = unionFrameBounds(occupiedFrames.get(groupId), content)!
      frames.set(groupId, rect)
      occupiedFrames.set(groupId, rect)
    }
  }

  // Avoid leaving the old empty header over the references after the first row moved.
  // A stationary member limits the shift, even if it was placed manually in the margin.
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const group of groups) {
    const frame = frames.get(group.id)
    if (!frame) continue
    const top = Math.min(...group.memberIds.map(id => (positions.get(id) ?? byId.get(id)?.position)?.y ?? Infinity)) - headerSpace
    const blocked = fixed.some(card => owner.get(card.node.id) !== group.id
      && card.position.y + card.size.height <= top
      && overlaps(frame, frameBox(frame).size, card.position, card.size))
    if (blocked && top > frame.y) {
      const rect = { ...frame, y: top, h: Math.max(group.rect.h, frame.h - (top - frame.y)) }
      frames.set(group.id, rect)
      occupiedFrames.set(group.id, rect)
    }
  }

  // An empty frame has no member to anchor it. Move the frame itself off occupied space.
  obstacles.push(...Array.from(occupiedFrames.values(), frameBox))
  for (const { id, rect, memberIds } of groups) {
    if (memberIds.length) continue
    const size = { width: rect.w, height: rect.h }
    const position = belowObstacles(rect, size, obstacles)
    if (position.y !== rect.y) frames.set(id, { ...rect, ...position })
    obstacles.push({ position, size })
  }
  return { positions, frames }
}
