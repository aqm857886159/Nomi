// 画布落点布局 · 渲染层与 electron 能力核**共用的唯一布局纯函数**（P1：单插避让 + 批量分层）。
//
// 住 electron/ 的理由同 canvasNodeFactory.ts（rootDir 反向 import 约束）。渲染层的
// store/resolveInsertionPosition.ts 与 agent/trajectoryLayout.ts **改成薄封装**委托到这里
// （注入 registry 足迹），函数名/签名/行为不变——「渲染层继续用同名函数」成立，且两路零分叉。
//
// 铁律：本文件零 import（不碰 registry / React / node builtins）。一张卡占多大由调用方**注入** `measure(整张卡)`，
// 卡与卡的间距只在这里加一次（`NODE_RENDER_SAFETY`）——单插避让与批量布局共用同一把尺，绝不各搞一套
// （那正是「有的路径会重叠」的病根）。

export type Size = { width: number; height: number }
export type Point = { x: number; y: number }
/** 一张卡交给量尺时的样子：整张卡（渲染层还带 meta / result，由量尺自己读）。 */
export type MeasuredCard = { kind: string; size?: Size }
/** 注入的量尺：整张卡 → 它占多大（不含间距）。不收单独的种类名，调用方没法只按默认大小问。 */
export type CardMeasure<C extends MeasuredCard = MeasuredCard> = (card: C) => Size

/** 卡与卡之间留的空（也吸收「画出来比记的高一点」的那几十像素）。只在本文件加。 */
export const NODE_RENDER_SAFETY = 64

function spaced<C extends MeasuredCard>(measure: CardMeasure<C>, card: C): Size {
  const size = measure(card)
  return { width: size.width + NODE_RENDER_SAFETY, height: size.height + NODE_RENDER_SAFETY }
}

export type NodeBox = {
  kind: string
  categoryId?: string
  position: { x: number; y: number }
  size?: { width: number; height: number }
}

// ── 单插碰撞避让（原 store/resolveInsertionPosition.ts 的数学，footprint 注入化）─────────

const GAP = 48

/** 两个轴对齐矩形是否相交。 */
export function overlaps(aPos: Point, aSize: Size, bPos: Point, bSize: Size): boolean {
  return (
    aPos.x < bPos.x + bSize.width &&
    aPos.x + aSize.width > bPos.x &&
    aPos.y < bPos.y + bSize.height &&
    aPos.y + aSize.height > bPos.y
  )
}

type Box = { position: Point; size: Size }

/** 已有的卡每张只量一次，后面的螺旋 / 可见区扫描反复比现成的盒子。 */
function spacedBoxes<C extends NodeBox>(measure: CardMeasure<C>, cards: readonly C[]): Box[] {
  return cards.map((card) => ({ position: card.position, size: spaced(measure, card) }))
}

function collidesAny(pos: Point, size: Size, occupied: readonly Box[]): boolean {
  return occupied.some((box) => overlaps(pos, size, box.position, box.size))
}

/**
 * 在一块区域（用户此刻看得见的那块画布）里找离 base 最近的空位：整张卡都在区域内、且不压任何已有节点。
 * 找不到返回 null，由调用方退回螺旋避让。
 *
 * 为什么不直接用螺旋：螺旋一步跨一整张卡（足迹 + GAP），窄画布上第一圈候选就出了屏——2026-09-25 真机：
 * 重置到 100% 后点「新建图片」，可见区中心被已有卡占着，新卡被推到屏幕下方外面。用户拍板「新建尽量直接落在
 * 当前可见区域」，所以落点本来就在可见区里时，先在可见区里按小步距找空位。
 *
 * 两把尺子各管一件事：「整张卡在不在区域里」按新节点**自己的最终大小**（`newSize`，调用方从造好的节点量出来，必给）；
 * 「压不压别人」按带间距的大小。间距不是卡的一部分，拿它判装不装得下，
 * 一张本来放得下的卡会被判成放不下、挪到离 base 远的地方——2026-11-27 真窗口：1280×800 下图层分离的新节点
 * 本该贴在原图右边（右侧空地比卡宽 7px），被多算的 64px 判成放不下，落到了原图左边（同类：2026-11-15 新建落点借足迹）。
 */
export function resolveInsertionPositionInAreaWith<C extends NodeBox>(
  measure: CardMeasure<C>,
  card: MeasuredCard,
  base: Point,
  existing: readonly C[],
  area: { x: number; y: number; width: number; height: number },
  /**
   * 判「整块能不能放进可见区」时使用的总边界（默认 = 新卡自己的大小）。
   * 新建且自带生成框的节点在可见区避让时需额外带上刚建出的生成框高度与留边，
   * 否则第 2 / 3 张卡会落到可见区下沿、把生成框吊进底部工具条 / 时间轴后面；
   * 邻接避让间距仍只用节点自身的带间距大小。
   */
  areaSize: Size = measure(card as C),
): Point | null {
  const spacing = spaced(measure, card as C)
  const occupied = spacedBoxes(measure, existing)
  if (areaSize.width > area.width || areaSize.height > area.height) return null
  const inArea = (pos: Point) => pos.x >= area.x && pos.y >= area.y && pos.x + areaSize.width <= area.x + area.width && pos.y + areaSize.height <= area.y + area.height
  if (inArea(base) && !collidesAny(base, spacing, occupied)) return base
  // 步距取足迹的 1/4：够细能钻进卡与卡之间的空当，又不至于在大可见区里算上万个点。
  const step = Math.max(16, Math.round(Math.min(spacing.width, spacing.height) / 4))
  let best: Point | null = null
  let bestDistance = Infinity
  for (let y = area.y; y + areaSize.height <= area.y + area.height; y += step) {
    for (let x = area.x; x + areaSize.width <= area.x + area.width; x += step) {
      const distance = (x - base.x) ** 2 + (y - base.y) ** 2
      if (distance >= bestDistance) continue
      const candidate = { x: Math.round(x), y: Math.round(y) }
      if (collidesAny(candidate, spacing, occupied)) continue
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

// 单卡新建的 8 个避让方向，优先向右、向下。
const SPIRAL_DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: -1, y: -1 },
]

/**
 * 螺旋用尽也没找到空位（极端密集）时的**保底落点**：整张画布所有节点的下方——新盒子顶边在所有已有盒子底边之下，
 * 按构造就不可能相交。旧做法是返回「最后一个候选」，那一格没验过碰撞，密集时就是压在别人身上（派生节点「不压邻居」的最后一道缝）。
 */
function belowEverything(base: Point, occupied: readonly Box[]): Point {
  let bottom = base.y
  for (const box of occupied) bottom = Math.max(bottom, box.position.y + box.size.height)
  return { x: base.x, y: Math.round(bottom + GAP) }
}

/**
 * 从 base 起按螺旋顺序找第一个不与任何已有节点重叠的落点（真 AABB 判重叠，非整数点等值）。
 * 步距 = 新节点带间距的大小 + GAP（一步跨过一张卡）。螺旋用尽（极端密集）→ 落到所有节点下方（`belowEverything`，保证不相交）。
 * `existing` 只应传**同分类**（同屏可见）节点——跨分类不同屏不遮挡，拿它们避让只会无谓推远。
 */
export function resolveInsertionPositionWith<C extends NodeBox>(
  measure: CardMeasure<C>,
  card: MeasuredCard,
  base: Point,
  existing: readonly C[],
  maxRings = 6,
  reject?: (pos: Point) => boolean,
): Point {
  const size = spaced(measure, card as C)
  const occupied = spacedBoxes(measure, existing)
  if (!collidesAny(base, size, occupied) && !reject?.(base)) return base

  const stepX = Math.round(size.width + GAP)
  const stepY = Math.round(size.height + GAP)
  for (let ring = 1; ring <= maxRings; ring += 1) {
    for (const dir of SPIRAL_DIRS) {
      const candidate = {
        x: Math.round(base.x + dir.x * stepX * ring),
        y: Math.round(base.y + dir.y * stepY * ring),
      }
      if (!collidesAny(candidate, size, occupied) && !reject?.(candidate)) return candidate
    }
  }
  return belowEverything(base, occupied)
}

type Rect = Point & Size
type Region = { left: number; right: number; top: number; bottom: number }

export type GroupPlacementView = {
  area: Rect
  visualBounds: Rect
  overhang: number
  pad: number
}

const unrestricted: Region = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity }
const nearestZero = (low: number, high: number) => Math.max(low, Math.min(high, 0))

// Round in translation space, then check the boundary integer in viewport space.
// Subtracting a fractional viewport origin can round a just-infeasible edge to an integer.
function firstInteger(edge: number, allowed: (d: number) => boolean): number {
  const d = Math.ceil(edge)
  if (!allowed(d)) return d + 1
  return allowed(d - 1) ? d - 1 : d
}

function lastInteger(edge: number, allowed: (d: number) => boolean): number {
  const d = Math.floor(edge)
  if (!allowed(d)) return d - 1
  return allowed(d + 1) ? d + 1 : d
}

function axisRange(start: number, extent: number, origin: number, size: number, inset: number) {
  const room = extent - size
  const offset = start - origin
  return [
    firstInteger(offset + inset, (d) => origin + d - start >= inset),
    lastInteger(offset + room - inset, (d) => room - (origin + d - start) >= inset),
  ] as const
}

// Endpoints are legal contact translations. Use the same addition order as overlaps()
// when checking a contact, including for fractional positions from existing projects.
function contactRange(origin: number, size: number, obstacle: number, extent: number) {
  const end = obstacle + extent
  return [
    lastInteger(obstacle - size - origin, (d) => origin + d + size <= obstacle),
    firstInteger(end - origin, (d) => origin + d >= end),
  ] as const
}

/** First maximize bilateral padding. Release padding before composer clearance or card visibility. */
function* placementRegions({ area, visualBounds: card, overhang, pad }: GroupPlacementView): Generator<Region> {
  const horizontal = (inset: number) => axisRange(area.x, area.width, card.x, card.width, inset)
  const vertical = (inset: number) => axisRange(area.y, area.height, card.y, card.height, inset)
  const padX = Math.max(0, Math.min(pad, (area.width - card.width - 2 * overhang) / 2))
  const padY = Math.max(0, Math.min(pad, (area.height - card.height) / 2))
  const [paddedLeft, paddedRight] = horizontal(overhang + padX)
  const [paddedTop, paddedBottom] = vertical(padY)
  yield { left: paddedLeft, right: paddedRight, top: paddedTop, bottom: paddedBottom }

  const [top, fullBottom] = vertical(0)
  // If the body itself exceeds the stage height, keep its top edge in view. Horizontal
  // composer and card constraints still apply independently on this shorter stage.
  const visibleBottom = Math.ceil(area.y + area.height - card.y) - 1
  const bottom = fullBottom < top ? visibleBottom : fullBottom
  const [frameLeft, frameRight] = horizontal(overhang)
  yield { left: frameLeft, right: frameRight, top, bottom }
  const [left, right] = horizontal(0)
  if (card.width + 2 * overhang > area.width && left <= right) {
    const middle = area.x - card.x + (area.width - card.width) / 2
    const radius = Math.abs(middle - Math.round(middle))
    yield { left: Math.max(left, middle - radius), right: Math.min(right, middle + radius), top, bottom }
  }
  yield { left, right, top, bottom }
  // Last in-view tier: keep the leading edge on stage even if obstacles preclude
  // a fully visible body. Only then may the whole group land below the existing nodes.
  const visibleRight = Math.ceil(area.x + area.width - card.x) - 1
  yield { left, right: visibleRight, top, bottom }
  if (bottom < visibleBottom) yield { left, right: visibleRight, top, bottom: visibleBottom }
}

/**
 * Each contact x-line splits the plane into slabs with constant forbidden y intervals.
 * In each slab, L2 is minimized at the projection of zero or the nearest outward-rounded
 * edge. Sweep the sorted y edges to evaluate those feet/intersections without materializing
 * their Cartesian product. Touching a footprint edge is legal (strict AABB overlap).
 */
function nearestInRegion(region: Region, forbidden: readonly Region[]): Point | null {
  const left = Math.ceil(region.left), right = Math.floor(region.right)
  const top = Math.ceil(region.top), bottom = Math.floor(region.bottom)
  if (left > right || top > bottom) return null
  const obstacles = forbidden.filter((r) => r.left < right && r.right > left && r.top < bottom && r.bottom > top)
  const collides = (x: number, y: number) => obstacles.some((r) => x > r.left && x < r.right && y > r.top && y < r.bottom)
  const x0 = nearestZero(left, right), y0 = nearestZero(top, bottom)
  if (!collides(x0, y0)) return { x: x0, y: y0 }
  const xs = new Set([x0])
  for (const r of obstacles) {
    xs.add(r.left)
    xs.add(r.right)
  }
  let best: Point | null = null
  let distance = Infinity
  const consider = (x: number, lowY: number, highY: number) => {
    if (lowY > highY) return
    const y = nearestZero(lowY, highY)
    const d = x * x + y * y
    if (d < distance && !collides(x, y)) {
      best = { x, y }
      distance = d
    }
  }
  // x0 already includes the projection onto the viewport edge. All other candidates are
  // obstacle contacts; the far viewport edge cannot be closer within the same free slab.
  for (const x of [...xs].filter((n) => n >= left && n <= right).sort((a, b) => Math.abs(a) - Math.abs(b))) {
    if (x * x + y0 * y0 >= distance) break
    let nextY = top
    for (const r of obstacles) {
      if (x <= r.left || x >= r.right) continue
      consider(x, nextY, Math.min(bottom, r.top))
      nextY = Math.max(nextY, r.bottom)
      if (nextY > bottom) break
    }
    consider(x, nextY, bottom)
  }
  return best
}

export function resolveExactGroupPlacement<C extends NodeBox>(
  measure: CardMeasure<C>,
  boxes: readonly C[],
  existing: readonly C[],
  view?: GroupPlacementView,
): Point {
  if (!boxes.length) return { x: 0, y: 0 }
  const occupied = existing.map((node) => ({ position: node.position, categoryId: node.categoryId, size: spaced(measure, node) }))
  const forbidden: Region[] = []
  for (const box of boxes) {
    const size = spaced(measure, box)
    for (const e of occupied) {
      if (box.categoryId !== e.categoryId) continue
      const [left, right] = contactRange(box.position.x, size.width, e.position.x, e.size.width)
      const [top, bottom] = contactRange(box.position.y, size.height, e.position.y, e.size.height)
      forbidden.push({ left, right, top, bottom })
    }
  }
  forbidden.sort((a, b) => a.top - b.top)
  for (const region of view ? placementRegions(view) : [unrestricted]) {
    const delta = nearestInRegion(region, forbidden)
    if (delta) return delta
  }
  const minY = Math.min(...boxes.map((b) => b.position.y))
  const below = belowEverything({ x: 0, y: minY }, occupied)
  return { x: view ? Math.ceil(view.area.x - view.visualBounds.x) : 0, y: Math.ceil(below.y - minY) }
}

// ── 批量分层布局（原 agent/trajectoryLayout.ts 的数学，footprint 注入化）──────────────

const ORIGIN_X = 160
const ORIGIN_Y = 160
const CLEARANCE_Y = 80
const FALLBACK_SIZE = { width: 340, height: 280 }
// 分镜网格每排镜头数（用户拍板 2026-06-15）。
const STORYBOARD_SHOTS_PER_ROW = 4
/** 参考卡排一行；每镜一张静帧时会有几十张，一行放不下才折。 */
const STORYBOARD_ANCHORS_PER_ROW = 10

export type ExistingNodeLite = MeasuredCard & { position?: { x: number; y: number } }

function layerForKind(kind: string): number | null {
  if (kind === 'character' || kind === 'scene') return 0
  if (kind === 'image') return 1
  if (kind === 'video') return 2
  return null
}

/** 原点：无已有节点用固定原点；有则落到全体包围盒下方（含足迹高 + 间距）。 */
export function trajectoryOriginWith<C extends ExistingNodeLite>(measure: CardMeasure<C>, existing: readonly C[]): Point {
  let maxBottom = -Infinity
  for (const node of existing) {
    if (!node.position) continue
    const height = spaced(measure, node).height
    maxBottom = Math.max(maxBottom, node.position.y + height)
  }
  if (!Number.isFinite(maxBottom)) return { x: ORIGIN_X, y: ORIGIN_Y }
  return { x: ORIGIN_X, y: Math.max(ORIGIN_Y, maxBottom + CLEARANCE_Y) }
}

function plannedCard<C extends MeasuredCard>(measure: CardMeasure<C>, card: C) {
  return { kind: card.kind, size: spaced(measure, card) }
}

/**
 * 为一批计划节点算坐标（数组与入参等长、同序）。
 * 分层形态：列 = 层（参考/关键帧/视频，仅对本批出现的层分配列位），层内按出现顺序竖排；
 * 网格形态：列数 = ceil(sqrt(n))，格子尺寸由批内最大节点足迹 derive。
 * 凑不齐 ≥2 个不同层或混入不可推导 kind → 整批退网格。两形态原点都取已有节点包围盒下方空区。
 */
export function layoutPlannedNodesWith<C extends ExistingNodeLite>(
  measure: CardMeasure<C>,
  planned: readonly C[],
  existing: readonly C[],
): Point[] {
  const origin = trajectoryOriginWith(measure, existing)
  const cards = planned.map(node => plannedCard(measure, node))
  const layers = cards.map(card => layerForKind(card.kind))
  const distinctLayers = new Set(layers.filter((layer) => layer !== null))
  const layered = !layers.includes(null) && distinctLayers.size >= 2

  if (!layered) {
    let cellWidth = 0
    let cellHeight = 0
    for (const { size } of cards) {
      cellWidth = Math.max(cellWidth, size.width)
      cellHeight = Math.max(cellHeight, size.height)
    }
    cellWidth = cellWidth || FALLBACK_SIZE.width
    cellHeight = cellHeight || FALLBACK_SIZE.height
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, cards.length))))
    return cards.map((_, index) => ({
      x: origin.x + (index % cols) * cellWidth,
      y: origin.y + Math.floor(index / cols) * cellHeight,
    }))
  }

  const presentLayers = Array.from(distinctLayers).sort((a, b) => (a as number) - (b as number)) as number[]
  const columnWidth = new Map<number, number>()
  cards.forEach(({ size }, index) => {
    const layer = layers[index] as number
    columnWidth.set(layer, Math.max(columnWidth.get(layer) ?? 0, size.width))
  })
  const columnX = new Map<number, number>()
  let x = origin.x
  for (const layer of presentLayers) {
    columnX.set(layer, x)
    x += columnWidth.get(layer) ?? FALLBACK_SIZE.width
  }

  const columnY = new Map<number, number>()
  return cards.map(({ size }, index) => {
    const layer = layers[index] as number
    const y = columnY.get(layer) ?? origin.y
    columnY.set(layer, y + size.height)
    return { x: columnX.get(layer) ?? origin.x, y }
  })
}

/**
 * 分镜方案专用布局（用户拍板 2026-06-15）：前 anchorCount 个参考卡顶部一排横排，其余镜头下方
 * 按阅读序每排 STORYBOARD_SHOTS_PER_ROW 个折行成网格。角色判定靠 anchorCount（道具锚 kind 也是
 * image，无法靠 kind 区分）。原点走 trajectoryOrigin 避让已有内容。间距一律用足迹。
 */
export function layoutStoryboardNodesWith<C extends ExistingNodeLite>(
  measure: CardMeasure<C>,
  planned: readonly C[],
  anchorCount: number,
  existing: readonly C[],
): Point[] {
  const origin = trajectoryOriginWith(measure, existing)
  const cards = planned.map(node => plannedCard(measure, node))
  const anchors = Math.max(0, Math.min(anchorCount, cards.length))
  const positions: Point[] = []

  let anchorX = origin.x
  let anchorTop = origin.y
  let anchorMaxHeight = 0
  for (let i = 0; i < anchors; i += 1) {
    const size = cards[i].size
    if (i > 0 && i % STORYBOARD_ANCHORS_PER_ROW === 0) {
      anchorX = origin.x
      anchorTop += anchorMaxHeight
      anchorMaxHeight = 0
    }
    positions.push({ x: anchorX, y: anchorTop })
    anchorX += size.width
    anchorMaxHeight = Math.max(anchorMaxHeight, size.height)
  }

  const shotTop = anchors > 0 ? anchorTop + anchorMaxHeight + CLEARANCE_Y : origin.y
  let cellWidth = 0
  let cellHeight = 0
  for (let i = anchors; i < cards.length; i += 1) {
    const size = cards[i].size
    cellWidth = Math.max(cellWidth, size.width)
    cellHeight = Math.max(cellHeight, size.height)
  }
  cellWidth = cellWidth || FALLBACK_SIZE.width
  cellHeight = cellHeight || FALLBACK_SIZE.height
  const shotCount = cards.length - anchors
  const perRow = Math.max(1, Math.min(STORYBOARD_SHOTS_PER_ROW, shotCount || 1))
  for (let j = 0; j < shotCount; j += 1) {
    const row = Math.floor(j / perRow)
    const col = j % perRow
    positions.push({ x: origin.x + col * cellWidth, y: shotTop + row * cellHeight })
  }
  return positions
}

/**
 * MCP 批量加节点的落点编排（能力核用）：≥2 节点走分层布局（层由 kind 推，凑不齐退网格），
 * 单节点走碰撞避让（对已有节点默认落点螺旋避让）。显式 x/y 由工厂在 spec 层优先，这里只管缺省落点。
 * base 默认落点：单节点用已有内容下方（trajectoryOrigin），与批量同口径、不压旧内容。
 */
export function layoutBatchWith(
  measure: CardMeasure,
  planned: readonly MeasuredCard[],
  existing: readonly NodeBox[],
): Point[] {
  if (planned.length === 0) return []
  if (planned.length === 1) {
    const base = trajectoryOriginWith(measure, existing)
    return [resolveInsertionPositionWith(measure, planned[0], base, existing)]
  }
  return layoutPlannedNodesWith<MeasuredCard>(measure, planned, existing)
}
