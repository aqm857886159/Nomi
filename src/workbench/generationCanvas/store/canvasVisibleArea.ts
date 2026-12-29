import { resolveUsableBottomAboveDocks, type BottomDockRect } from '../../generation/workspaceBottomDocks'
import { useWorkbenchStore } from '../../workbenchStore'
import { composerCanvasPlacement, composerHorizontalOverhang, composerInitialFootprint } from '../nodes/composerCanvasPlacement'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { CANVAS_FOCUS_PADDING } from '../reactFlow/focusViewportRecovery'

/**
 * 「用户此刻在画布上看得见哪一块」——新东西该落在哪、落下后要不要在边缘提示，都读这一份（2026-09-25）。
 *
 * 用户拍板：程序不再主动平移 / 缩放画布；新建和导入尽量直接落在当前可见区域，落不下就在边缘提示。
 * 所以落点不能再是写死的画布坐标（以前 addNode 默认 (120, 360)、素材库上传 (120, 90)、空态新建 (240, 240)
 * ——视口一挪开，新东西就落在屏外，再靠「落地后把画布挪过去」补救，那一挪就是用户说的「闪一下找不到」）。
 *
 * 三个输入各有唯一来源：
 *   - 舞台尺寸 + 空地：画布宿主（`useGenerationCanvasReactFlowHostEffects`）把自己的现量函数登记到这里
 *     （`registerCanvasViewMeasure`），store 层的 addNode 够不到 React 组件，要用时现调它。
 *     「空地」= 舞台扣掉底部停靠条（`data-canvas-bottom-dock`）和浮层后最大的一块，与对焦、「适应」用的是同一个
 *     `editingView`（2026-11-15：以前新建把整个舞台当可见区，下沿其实被加节点条等盖着，节点的底栏就落到它们后面）。
 *     2026-12-17：以前这里存的是宿主尺寸变化时发布的一份值，浮动 Agent 窗打开 / 拖动 / 关上不改宿主尺寸，
 *     那份值就过期了，新卡照样落到浮窗底下。现在落点每次都现量，过期这一类没有了。
 *     两种读法（2026-12-17）：落点、对焦、「适应」这类要准的一次性动作用 `readCanvasView()` 现量；每次 nodes 变化、
 *     每帧都会跑的热路径只许读 `lastCanvasView()`（上一次在屏量到的值，不碰 DOM，任何一次现量都会刷新它）。
 *     现量要 getBoundingClientRect，热路径里调它，nodes 每变一次就多一次 DOM 读；
 *   - 视口：当前分类在屏时优先取 React Flow 实时视口（随 `CanvasView.viewport` 现量带入，不缓存在 `lastOnScreen`），
 *     未挂载、隐藏或跨分类时退回 `workbenchStore.categoryViewports[分类]`（按分类记忆，用户移动结束时写）。
 * 画布从没挂载过（例如一直在「创作」页）时舞台尺寸是 0，没有「可见区」可言，返回 null 由调用方用它自己的布局。
 */
type Size = { width: number; height: number }
export type CanvasRect = { x: number; y: number; width: number; height: number }
/** 舞台坐标系（左上角 = 舞台左上角）里的一块屏幕矩形。 */
export type StageRect = { left: number; top: number; width: number; height: number }
type CanvasLiveViewport = { categoryId: string; zoom: number; offset: { x: number; y: number } }
export type CanvasView = { stage: Size; free: StageRect; overlays?: readonly BottomDockRect[]; viewport?: CanvasLiveViewport }

let measure: (() => CanvasView) | null = null
let lastOnScreen: CanvasView = { stage: { width: 0, height: 0 }, free: { left: 0, top: 0, width: 0, height: 0 } }

/** 画布宿主登记「此刻量一次」的函数；返回注销函数。同一时刻只有一个画布宿主。 */
export function registerCanvasViewMeasure(fn: () => CanvasView): () => void {
  measure = fn
  readCanvasView()
  return () => { if (measure === fn) measure = null }
}

/**
 * 此刻的舞台与空地：画布在屏上就现量。量到 0×0（画布被藏在「创作」页、切页重挂那一帧）时给最后一次在屏上量到的：
 * 那时用户回到画布看到的仍是那么大的一块，Agent 在别的页替他建的卡照样该落进那一块里。
 */
export function readCanvasView(): CanvasView {
  const now = measure?.()
  if (now && now.stage.width > 0 && now.stage.height > 0) {
    const { viewport, ...geometry } = now
    lastOnScreen = { ...geometry, stage: { ...geometry.stage }, free: { ...geometry.free } }
    return viewport ? { ...lastOnScreen, viewport } : lastOnScreen
  }
  return lastOnScreen
}

/**
 * 上一次在屏上量到的舞台与空地，不碰 DOM。给每次 nodes 变化、每帧都会跑的热路径用（预览回填桥只拿它排先后，旧一点无害）。
 * 2026-12-17：发布值改成现量后，回填桥的 nodes 订阅一度每次都现量 DOM（以前读发布值、不碰 DOM），
 * 热路径从此只读这一份。下一次现量（新建、适应、舞台尺寸变）会刷新这份值。
 */
export function lastCanvasView(): CanvasView {
  return lastOnScreen
}

function viewportFor(categoryId: string, view?: CanvasView): { zoom: number; offset: { x: number; y: number } } {
  const live = view?.viewport
  if (
    live
    && live.categoryId === categoryId
    && Number.isFinite(live.zoom) && live.zoom > 0
    && Number.isFinite(live.offset.x) && Number.isFinite(live.offset.y)
  ) {
    return { zoom: live.zoom, offset: live.offset }
  }
  const stored = useWorkbenchStore.getState().categoryViewports[categoryId]
  return stored && Number.isFinite(stored.zoom) && stored.zoom > 0 ? stored : { zoom: 1, offset: { x: 0, y: 0 } }
}

function toCanvas(categoryId: string, screen: StageRect, view?: CanvasView): CanvasRect {
  const { zoom, offset } = viewportFor(categoryId, view)
  return { x: (screen.left - offset.x) / zoom, y: (screen.top - offset.y) / zoom, width: screen.width / zoom, height: screen.height / zoom }
}

/** 某分类此刻（或上次离开时）看得见且没被停靠条 / 浮层盖住的那块画布矩形（空地），画布坐标。舞台未知时 null。 */
export function visibleCanvasRect(categoryId: string, view: CanvasView = readCanvasView()): CanvasRect | null {
  if (!(view.stage.width > 0 && view.stage.height > 0 && view.free.width > 0 && view.free.height > 0)) return null
  return toCanvas(categoryId, view.free, view)
}

/** 整个画布舞台在画布坐标系下的矩形（与 `useCanvasArrivalHint` 判「看得见」同一把尺）。 */
export function stageCanvasRect(categoryId: string, view: CanvasView = readCanvasView()): CanvasRect | null {
  if (!(view.stage.width > 0 && view.stage.height > 0)) return null
  return toCanvas(categoryId, { left: 0, top: 0, width: view.stage.width, height: view.stage.height }, view)
}

const intersects = (a: CanvasRect, b: CanvasRect, gap: number): boolean =>
  a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y

/**
 * 一整块批量落点（Agent 一次建好几张卡、导入一批素材）尽量整体搬进空地：块的左上角对到空地左上
 * 留一点边，前提是整块装得下、且不压到这个分类里已有的任何节点。装不下或会压到 → 原样返回
 * （落在已有内容下方，由画布边缘提示告诉用户在哪，不去挪用户的视口）。
 * 块内相对位置一格不动：批量布局（参考行在上、镜头折行）是有意义的排法。
 * 横向按「节点 + 选中时居中伸出的生成框」算块宽（`composerHorizontalOverhang`，与 `visibleInsertionBounds` 同一个数）：
 * 以前只算节点本体，Agent 建的卡左沿对到空地左边 6%，600 宽的生成框按节点居中、左段伸出舞台被裁（2026-12-19 付费体检 Mac2 任务 4 第 2 项）。
 */
export function placeBlockInVisibleArea(
  categoryId: string,
  items: readonly (CanvasRect & { kind?: string })[],
  occupied: readonly CanvasRect[],
  view: CanvasView = readCanvasView(),
): { x: number; y: number }[] {
  const original = items.map((item) => ({ x: item.x, y: item.y }))
  const area = visibleCanvasRect(categoryId, view)
  if (!area || items.length === 0) return original
  const { zoom } = viewportFor(categoryId, view)
  const overhang = items.map((item) => (item.kind ? composerHorizontalOverhang(item.kind, item.width, zoom) : 0))
  const left = Math.min(...items.map((item, index) => item.x - overhang[index]!))
  const top = Math.min(...items.map((item) => item.y))
  const width = Math.max(...items.map((item, index) => item.x + item.width + overhang[index]!)) - left
  const height = Math.max(...items.map((item) => item.y + item.height)) - top
  const margin = { x: area.width * 0.06, y: area.height * 0.08 }
  if (width > area.width - margin.x * 2 || height > area.height - margin.y * 2) return original
  const dx = area.x + margin.x - left
  const dy = area.y + margin.y - top
  const moved = items.map((item) => ({ ...item, x: item.x + dx, y: item.y + dy }))
  if (moved.some((item) => occupied.some((rect) => intersects(item, rect, 24)))) return original
  return moved.map((item) => ({ x: item.x, y: item.y }))
}

/**
 * 新东西的落点。横向：舞台宽 38%（与工具条新建一直以来的落点同一个比例），夹进「空地左右各扣掉居中生成框外伸」那一条
 * （与 `visibleInsertionBounds` 判整块在不在空地里同一条），两侧再留同竖向一样的边：
 *   x = max(条左沿 + 边, min(比例落点, 条右沿 − 边 − 节点宽))，边 = min(留边, max(0, (条宽 − 节点宽) / 2))
 * 条只比节点宽一点、放不下两侧留边时左右边对称收窄（同竖向口径），落点直接稳在条内、不再被留边推出右沿。
 * 2026-12-17：以前横向只取舞台比例、不夹。浮窗被拉宽或挪到中间时，空地还放得下整块，比例落点却落在这一条外面，
 * 「先在空地里找空位」那一趟整趟被跳过，退回螺旋只比节点本体，生成框压进浮窗底下。
 * 竖向：「今天的比例落点」（舞台高 28%）
 * 只往上提，提到「节点真实渲染高 + 间距 + 底栏刚建出来时的高度」整块的下沿不超过空地下沿减留边：
 *   y = max(空地上沿 + 边, min(比例落点, 空地下沿 − 边 − 整块高))，边 = min(留边, 空地比整块多出来的一半)
 * 空地只比整块高一点（1100×720 / 1280×720 图片：空地 576、整块 574）时上下边一起收窄，整块仍完整在空地里、生成框不被停靠条压；
 * 整块比空地还高时边为 0，节点顶贴空地上沿，伸出去的那截由画布边缘提示「生成面板在下方」指路（2026-12-20 #2005 第 3 轮）。
 * 节点高读节点真实视觉尺寸（`resolveNodeVisualSize(node).height`，由 addNode 先造出节点再传进来）：
 * 不再借碰撞避让用的渲染足迹（+NODE_RENDER_SAFETY 64px）估算——那 64px 是避让间距，算进落点会无故把节点往上推 64px。
 * 一条算式管所有种类：不带底栏的种类整块高 = 节点视觉高，装得下就不变。底栏占多高只取 `composerInitialFootprint`
 * （只留刚建出来那一刻的高度，不留对焦用的最坏高度），留边与对焦同源（`CANVAS_FOCUS_PADDING`）；不量 DOM、不挪视口。舞台未知时 null。
 */
export type InsertionSizedNode = Parameters<typeof resolveNodeVisualSize>[0]

export function visibleInsertionPoint(
  categoryId: string,
  node?: InsertionSizedNode,
  view: CanvasView = readCanvasView(),
): { x: number; y: number } | null {
  const points = visibleInsertionPoints(categoryId, node, view)
  return points?.preferred ?? points?.base ?? null
}

/** 只有原落点正下方的余地可以借用。碰撞后换列，仍在共同空地里找空位。 */
export function visibleInsertionPoints(categoryId: string, node: InsertionSizedNode | undefined, view: CanvasView): {
  base: { x: number; y: number }
  preferred?: { x: number; y: number }
} | null {
  const area = visibleCanvasRect(categoryId, view)
  if (!area) return null
  const { zoom, offset } = viewportFor(categoryId, view)
  const stageRect = toCanvas(categoryId, { left: 0, top: 0, width: view.stage.width, height: view.stage.height }, view)
  const proportional = { x: stageRect.x + stageRect.width * 0.38, y: stageRect.y + stageRect.height * 0.28 }
  const composer = node ? composerInitialFootprint(node.kind) : null
  const visual = node ? resolveNodeVisualSize(node) : { width: 0, height: 0 }
  const blockHeight = visual.height + (composer ? composer.gap + composer.height / zoom : 0)
  const pad = CANVAS_FOCUS_PADDING / zoom
  const strip = (node ? visibleInsertionBounds(categoryId, node, visual, area, view).area : null) ?? area
  const edgeX = Math.min(pad, Math.max(0, (strip.width - visual.width) / 2))
  const x = Math.max(strip.x + edgeX, Math.min(proportional.x, strip.x + strip.width - edgeX - visual.width))
  const atHeight = (height: number) => {
    const edge = Math.min(pad, Math.max(0, (height - blockHeight) / 2))
    return { x, y: Math.max(area.y + edge, Math.min(proportional.y, area.y + height - edge - blockHeight)) }
  }
  const base = atHeight(area.height)
  if (!node || !composer || !view.overlays?.length || base.y >= proportional.y) return { base }

  // 节点跟着画布缩放，生成框按屏幕像素居中。两者横跨的并集必须同时避开浮窗和底部工具。
  const placement = composerCanvasPlacement(visual, zoom, node.kind === 'text' ? 'match-node' : 'standard')
  const center = (x + placement.left) * zoom + offset.x
  const half = Math.max(visual.width * zoom, placement.width) / 2
  const span = { left: center - half, right: center + half }
  if (span.left < view.free.left || span.right > view.free.left + view.free.width) return { base }
  const bottom = resolveUsableBottomAboveDocks({
    viewport: { top: view.free.top, bottom: view.stage.height }, span,
    docks: view.overlays.map(dock => dock.afterInsertTop === undefined ? dock : { ...dock, top: dock.afterInsertTop }),
  })
  const height = (bottom - view.free.top) / zoom
  return height > area.height && height >= blockHeight ? { base, preferred: atHeight(height) } : { base }
}

/**
 * 新建且选中节点在可见区内的占位与安全边界：
 * - `areaSize`：节点占位加上正下方刚建出的生成框与底边留边；
 * - `visibleArea`：在原可见区基础上左右各缩进居中生成框的外伸（防止紧贴左缘时生成框底栏被左侧导航栏盖住）。
 * 没有生成框的种类直接返回原尺寸与原可见区。
 */
export function visibleInsertionBounds(
  categoryId: string,
  node: InsertionSizedNode,
  baseSize: { width: number; height: number },
  area?: CanvasRect | null,
  view?: CanvasView,
): { area: CanvasRect | null; areaSize: { width: number; height: number } } {
  const resolvedView = view ?? (area === undefined ? readCanvasView() : undefined)
  const resolvedArea = area === undefined ? visibleCanvasRect(categoryId, resolvedView) : area
  const composer = composerInitialFootprint(node.kind)
  if (!composer) return { area: resolvedArea, areaSize: baseSize }
  const visual = resolveNodeVisualSize(node)
  const { zoom } = viewportFor(categoryId, resolvedView)
  const pad = CANVAS_FOCUS_PADDING / zoom
  const overhangX = composerHorizontalOverhang(node.kind, visual.width, zoom)
  const paddedArea = resolvedArea && overhangX > 0 && resolvedArea.width > overhangX * 2
    ? { x: resolvedArea.x + overhangX, y: resolvedArea.y, width: resolvedArea.width - overhangX * 2, height: resolvedArea.height }
    : resolvedArea
  return {
    area: paddedArea,
    areaSize: {
      width: Math.ceil(visual.width),
      // 整块（节点 + 刚建出的生成框 + 留边）比空地还高（矮窗口 1100×720 / 1280×800）时按「顶贴上沿、占满空地」算：
      // 竖向放不下是事实，不能让落位按「整块必须在空地里」把每个在屏位置都拒掉、把节点推出可见区（见 visibleInsertionPoint 同一口径）。
      height: Math.min(Math.ceil(visual.height + composer.gap + composer.height / zoom + pad), resolvedArea ? Math.floor(resolvedArea.height - pad) : Infinity),
    },
  }
}

