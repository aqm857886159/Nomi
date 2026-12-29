import { getGenerationNodeFootprintSize, getNodeBaseSize } from '../model/generationNodeKinds'
import type { GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { readNodeAspectRatio } from '../nodes/aspectRatio'
import { buildAspectRatioNodePatch, resolveNodeVisualSize } from '../nodes/nodeSizing'
import {
  overlaps,
  resolveInsertionPositionInAreaWith,
  resolveInsertionPositionWith,
  resolveExactGroupPlacement,
  type GroupPlacementView,
  type NodeBox as SharedNodeBox,
} from '../../../../electron/shared/canvas/canvasNodeLayout'

/**
 * 新建节点落点真碰撞避让（审计 A4 根治）——**薄封装**：数学在共享层
 * `electron/shared/canvas/canvasNodeLayout`（与 electron 能力核共用同一份，杜绝两路分叉），
 * 这里只注入渲染层的**渲染足迹**（registry 名义尺寸 + NODE_RENDER_SAFETY，吸收「渲染 > 名义」增量）。
 */

// 注入的足迹解析器：kind（+可选显式 size）→ 含安全余量的包围盒尺寸（单一真相源在 registry）。
const footprint = (kind: string, size?: { width: number; height: number }) =>
  getGenerationNodeFootprintSize(kind as GenerationNodeKind, size)

/**
 * 一个占位盒。除 kind / position / size 外，带上 `meta` / `result` / `renderKind` 等渲染事实就能算出节点**真实渲染尺寸**
 * （竖版图、有结果的视频、固定宽的卡片都比名义 size 大）——传完整节点即可，不用自己挑字段。
 */
export type NodeBox = {
  kind: GenerationNodeKind
  position: { x: number; y: number }
  size?: { width: number; height: number }
} & Partial<Pick<GenerationCanvasNode, 'renderKind' | 'categoryId' | 'meta' | 'result'>>

type Size = { width: number; height: number }

/**
 * 一个盒子在画布上**真正占的地方**：渲染尺寸（`resolveNodeVisualSize`，几何子系统共用的唯一真相源）与名义尺寸取各轴较大者。
 * 避让只认名义 `node.size` 时（旧做法），竖版图 / 有媒体结果的卡渲染出来比名义高一大截，新节点就落进它的下半身里
 * （2026-10-18 走查：视频浮条「拆解 ▾ → 镜头表」建出的表压在旁边一排竖图上）。取较大者 = 永远不比旧版更松。
 */
export function occupiedSize(box: Pick<NodeBox, 'kind' | 'size'> & Partial<NodeBox>): Size {
  const base = getNodeBaseSize(box)
  const visual = resolveNodeVisualSize({ ...box, size: base })
  return { width: Math.max(base.width, Math.ceil(visual.width)), height: Math.max(base.height, Math.ceil(visual.height)) }
}

const withOccupiedSize = (box: NodeBox): NodeBox => ({ ...box, size: occupiedSize(box) })

type Point = { x: number; y: number }

/**
 * 从 base 起按螺旋顺序找第一个不与任何已有节点重叠的落点（真 AABB 判重叠）。
 * `existing` 只应传**同分类**（同屏可见）节点：跨分类不同屏、不遮挡，拿它们避让只会无谓推远。
 */
export function resolveInsertionPosition(
  newKind: GenerationNodeKind,
  base: Point,
  existing: readonly NodeBox[],
  maxRings = 6,
  /**
   * 用户此刻看得见的那块（画布坐标）。给了、且 base 本来就在里面 → 先在这块里找离 base 最近的空位
   * （2026-09-25「新建尽量直接落在当前可见区域」）；找不到才退回螺旋。
   */
  visibleArea?: { x: number; y: number; width: number; height: number } | null,
  /** 新节点的真实占位（`occupiedSize(新节点)`）；不给 = 名义尺寸。 */
  newSize?: Size,
  /** 判可见区内能不能装下时用的整体大小（节点占位 + 刚建出生成框，默认同 `newSize`）。 */
  areaSize?: Size,
  /** 舞台总可见区（与 `useCanvasArrivalHint` 同一把尺）：螺旋回退时若节点中心落在其中（会掩盖到达提示），仍须避免底栏压停靠条及节点左右裁出自由舞台。 */
  stageArea?: { x: number; y: number; width: number; height: number } | null,
  /** 未扣生成框左右外伸的原始空地矩形：螺旋回退时按节点本体左右对齐它，避免 78px 外伸留边把第 3/5 张卡直接推到舞台外被视口裁剪。 */
  spiralArea?: { x: number; y: number; width: number; height: number } | null,
  /** 只在这一列装得下的首选点。按同一足迹判碰撞，不能把这一列的余地放给其他列。 */
  preferred?: Point,
): Point {
  // 已有节点一律按真实占位比：每次调用只算一遍，后面的螺旋 / 可见区扫描反复比的是现成的盒子。
  const occupied = existing.map(withOccupiedSize) as readonly SharedNodeBox[]
  if (preferred) {
    const spacing = footprint(newKind, newSize)
    if (!occupied.some(other => overlaps(preferred, spacing, other.position, footprint(other.kind, other.size)))) return preferred
  }
  const baseInView = visibleArea
    && base.x >= visibleArea.x && base.x <= visibleArea.x + visibleArea.width
    && base.y >= visibleArea.y && base.y <= visibleArea.y + visibleArea.height
  const size = newSize ?? occupiedSize({ kind: newKind })
  if (visibleArea && baseInView) {
    // 判「整张卡在可见区里」要新节点自己的大小：调用方没给就按这一种的名义大小量（不拿带间距的足迹顶替）。
    const inView = resolveInsertionPositionInAreaWith(footprint, newKind, base, occupied, visibleArea, size, areaSize ?? size)
    if (inView) return inView
  }
  const fallbackArea = spiralArea ?? visibleArea
  const straddlesEdge = fallbackArea && areaSize
    ? (pos: Point) => {
      const seenArea = stageArea ?? fallbackArea
      const cx = pos.x + size.width / 2
      const cy = pos.y + size.height / 2
      const seen = cx >= seenArea.x && cx <= seenArea.x + seenArea.width
        && cy >= seenArea.y && cy <= seenArea.y + seenArea.height
      return seen && (
        pos.y + areaSize.height > fallbackArea.y + fallbackArea.height
        || pos.x < fallbackArea.x
        || pos.x + size.width > fallbackArea.x + fallbackArea.width
      )
    }
    : undefined
  return resolveInsertionPositionWith(footprint, newKind, base, occupied, maxRings, newSize, straddlesEdge)
}

/**
 * 整组落点避让（粘贴多节点用）：整簇当刚体求统一位移 delta，使位移后无一张卡压住 existing——
 * 视觉边界约束卡片与生成框，碰撞边界使用含安全余量的占位。
 */
export function resolveGroupInsertionDelta(
  boxes: readonly NodeBox[],
  existing: readonly NodeBox[],
  view?: GroupPlacementView,
): Point {
  const category = (box: NodeBox) => box.categoryId || 'shots'
  const categories = new Set(boxes.map(category))
  const occupied = (box: NodeBox) => ({ ...withOccupiedSize(box), categoryId: category(box) })
  return resolveExactGroupPlacement(footprint, boxes.map(occupied), existing.filter((box) => categories.has(category(box))).map(occupied), view)
}

// Decide eligibility once against original rendered rectangles. A displaced row cannot
// push a clear card, even when the latter occurs later in a batch or another group.
export function partitionCardCollisions<T extends NodeBox>(ordered: readonly T[], stationary: readonly T[] = []) {
  const box = (node: T) => ({ node, position: node.position, size: resolveNodeVisualSize(node) })
  const fixed = stationary.map(box)
  const seen = [...fixed]
  const pending: typeof fixed = []
  for (const node of ordered) {
    const card = box(node)
    const hit = seen.some(other => (other.node.categoryId || 'shots') === (node.categoryId || 'shots')
      && overlaps(card.position, card.size, other.position, other.size))
    if (hit) pending.push(card)
    else fixed.push(card)
    seen.push(card)
  }
  return { fixed, pending }
}

type NodeUpdate = { nodeId: string; patch: Partial<GenerationCanvasNode> }

/** Resolve a whole edit before publishing it. Agent revisions supply only meta, while
 * the parameter control already supplies the bottom-anchored size and position. */
export function resolveAspectUpdates(nodes: readonly GenerationCanvasNode[], updates: readonly NodeUpdate[]): NodeUpdate[] {
  const resized = new Map<string, GenerationCanvasNode>()
  const result = updates.map(update => {
    const { nodeId, patch } = update
    if (!patch.meta) return update
    const before = nodes.find(node => node.id === nodeId)
    if (!before || before.result?.url || (before.kind !== 'image' && before.kind !== 'video')) return update
    const ratio = readNodeAspectRatio({ ...before, ...patch })
    if (!ratio || ratio === readNodeAspectRatio(before)) return update
    const geometry = patch.size ? patch : buildAspectRatioNodePatch(before, patch.meta, ratio)
    const next = { ...before, ...geometry, ...patch }
    const oldSize = resolveNodeVisualSize(before)
    const size = resolveNodeVisualSize(next)
    if (size.width === oldSize.width && size.height === oldSize.height) return update
    resized.set(nodeId, next)
    return { nodeId, patch: { ...geometry, ...patch } }
  })
  if (!resized.size) return result

  // Only the edited cards may move. Settle top to bottom even if the selection was reversed.
  const stationary = nodes.filter(node => !resized.has(node.id))
  const ordered = [...resized.values()].sort((a, b) => a.position.y - b.position.y)
  const { fixed, pending } = partitionCardCollisions(ordered, stationary)
  const settled = fixed.map(box => box.node)
  for (const { node: card } of pending) {
    const delta = resolveGroupInsertionDelta([card], settled)
    card.position = { x: card.position.x + delta.x, y: card.position.y + delta.y }
    const update = result.find(entry => entry.nodeId === card.id)!
    update.patch = { ...update.patch, position: card.position }
    settled.push(card)
  }
  return result
}
