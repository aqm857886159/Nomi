/**
 * 组工具条放哪儿：默认在组框上方（组名标签再往上一格）；组贴着画布顶边放不下就翻到框下方；
 * 上下都放不下（组比视口还高）就贴着舞台顶边浮在框内。生成框占住常规位置时优先避开它。
 *
 * 工具条按屏幕像素定尺寸（随缩放反向缩放），所以这里一半用屏幕 px、一半用画布 px（flow）：
 * 画布 px = 屏幕 px / zoom；screen = flow * zoom + offset。
 */
export const GROUP_TOOLBAR_HEIGHT = 42
/** 工具条与组框 / 舞台边缘之间的最小间隙（屏幕 px）。 */
export const GROUP_TOOLBAR_GAP = 8

export function groupToolbarMaxWidth(stageWidth: number): number {
  return Math.max(0, stageWidth - GROUP_TOOLBAR_GAP * 2)
}

export type GroupToolbarPlacement =
  | { side: 'above'; offset: number }
  | { side: 'below'; offset: number }
  | { side: 'inside'; offset: number }

/** 舞台底部常驻控件（左下导航栏、居中时间轴胶囊）占的高度（屏幕 px）：翻到框下方时不能落进这一条里被盖住。 */
export const GROUP_TOOLBAR_BOTTOM_RESERVE = 72

export type GroupToolbarScreenRect = { left: number; top: number; right: number; bottom: number }

type GroupToolbarGeometry = {
  frameLeft?: number
  frameWidth?: number
  frameTop: number
  frameHeight: number
  zoom: number
  offsetX?: number
  offsetY: number
  stageWidth?: number
  stageHeight: number
  toolbarWidth?: number
  toolbarHeight?: number
}

function screenGeometry(input: GroupToolbarGeometry) {
  const { frameLeft, frameWidth, offsetX = 0, stageWidth = 0, toolbarWidth = 0, toolbarHeight = GROUP_TOOLBAR_HEIGHT } = input
  const zoom = input.zoom || 1
  const frameTop = input.frameTop * zoom + input.offsetY
  const frameBottom = (input.frameTop + input.frameHeight) * zoom + input.offsetY
  // 尚未量到宽度时只按纵向避让，不能假定横向已经错开。
  let left = -Infinity
  let right = Infinity
  if (toolbarWidth > 0 && frameLeft !== undefined && frameWidth !== undefined) {
    const shift = resolveGroupToolbarShiftX({ frameLeft, frameWidth, zoom, offsetX, stageWidth, toolbarWidth })
    const center = (frameLeft + frameWidth / 2 + shift) * zoom + offsetX
    const half = toolbarHalfWidth(stageWidth, toolbarWidth)
    left = center - half
    right = center + half
  }
  return { zoom, frameTop, frameBottom, toolbarHeight, left, right }
}

function screenTop(geometry: ReturnType<typeof screenGeometry>, placement: GroupToolbarPlacement): number {
  const { frameTop, frameBottom, toolbarHeight, zoom } = geometry
  const offset = placement.offset * zoom
  if (placement.side === 'above') return frameTop - offset - toolbarHeight
  return (placement.side === 'below' ? frameBottom : frameTop) + offset
}

/** 与工具条的反向缩放、水平夹取和三个定位原点一致，坐标相对舞台。 @internal 只给测试用 */
export function resolveGroupToolbarScreenRect(input: GroupToolbarGeometry & { placement: GroupToolbarPlacement }): GroupToolbarScreenRect {
  const geometry = screenGeometry(input)
  const top = screenTop(geometry, input.placement)
  return { left: geometry.left, top, right: geometry.right, bottom: top + geometry.toolbarHeight }
}

/** 在屏幕坐标里避让，交给工具条的 offset 仍是相对组框的画布距离。 */
export function resolveGroupToolbarPlacement(input: GroupToolbarGeometry & {
  avoidRects?: readonly GroupToolbarScreenRect[]
}): GroupToolbarPlacement {
  const geometry = screenGeometry(input)
  const { zoom, frameTop, frameBottom, toolbarHeight, left, right } = geometry
  const { avoidRects = [], stageHeight } = input
  const gap = GROUP_TOOLBAR_GAP
  const usableBottom = stageHeight - GROUP_TOOLBAR_BOTTOM_RESERVE
  const collidesAt = (yTop: number, padding: number): boolean => avoidRects.some((rect) =>
    yTop < rect.bottom + padding && yTop + toolbarHeight > rect.top - padding &&
    left < rect.right + padding && right > rect.left - padding,
  )

  const yAbove = frameTop - gap - toolbarHeight
  if (yAbove >= gap && !collidesAt(yAbove, gap)) return { side: 'above', offset: gap / zoom }

  const yBelow = frameBottom + gap
  if (stageHeight > 0 && yBelow + toolbarHeight <= usableBottom && !collidesAt(yBelow, gap)) {
    return { side: 'below', offset: gap / zoom }
  }

  const yInside = Math.min(Math.max(gap, frameTop + gap), Math.max(frameTop, frameBottom - toolbarHeight - gap))
  if (!collidesAt(yInside, gap)) return { side: 'inside', offset: (yInside - frameTop) / zoom }

  // 三个常规位置都被占住。先保留底部控件，再用整块舞台，最后才允许工具条越界。
  const toPlacement = (top: number): GroupToolbarPlacement => {
    if (top + toolbarHeight <= frameTop) return { side: 'above', offset: (frameTop - (top + toolbarHeight)) / zoom }
    if (top >= frameBottom) return { side: 'below', offset: (top - frameBottom) / zoom }
    return { side: 'inside', offset: (top - frameTop) / zoom }
  }
  const usableMax = usableBottom - toolbarHeight
  const stageMax = stageHeight - gap - toolbarHeight
  const candidates = []
  for (const rect of avoidRects) {
    for (const padding of [gap, 0]) {
      const before = rect.top - padding - toolbarHeight
      const after = Math.max(frameBottom, rect.bottom) + padding
      for (const y of [before, after]) {
        const placement = toPlacement(y)
        // 零间隙时，按画布偏移量往返一次再验，避免小数缩放带来的微小交叠。
        const top = screenTop(geometry, placement)
        if (!Number.isFinite(top) || collidesAt(top, 0)) continue
        const tier = top >= gap && top <= usableMax ? 0 : top >= gap && top <= stageMax ? 1 : 2
        const distance = tier === 2 ? Math.max(gap - top, top - usableMax, 0) : Math.abs(top - yInside)
        // 同一可见范围内，只有留不出间隙才贴边。越界时只看离可用区多远。
        candidates.push({ placement, tier, padding: tier === 2 ? 0 : padding, distance })
      }
    }
  }

  // 有限矩形中最上方矩形的上方、最下方矩形的下方必有净空。
  candidates.sort((a, b) => a.tier - b.tier || b.padding - a.padding || a.distance - b.distance)
  return candidates[0].placement
}

// 窗口变窄到 ResizeObserver 回报新尺寸之间，定位和避让都按折行后的上限算。
function toolbarHalfWidth(stageWidth: number, toolbarWidth: number): number {
  return (stageWidth > 0 ? Math.min(toolbarWidth, groupToolbarMaxWidth(stageWidth)) : toolbarWidth) / 2
}

/**
 * 水平方向：工具条默认以组框中线为中心；组框比视口宽、或贴着左右边时中线可能在舞台外，工具条就被裁了。
 * 返回要把工具条往里挪多少（画布 px，正 = 往右）；`toolbarWidth` 是屏幕 px（工具条反向缩放，屏上宽度就是它的 CSS 宽度）。
 */
export function resolveGroupToolbarShiftX(input: {
  /** 组框左沿 / 宽度，画布 px。 */
  frameLeft: number
  frameWidth: number
  zoom: number
  /** 视口平移 x（屏幕 px）与舞台宽度（屏幕 px）。 */
  offsetX: number
  stageWidth: number
  toolbarWidth: number
}): number {
  const zoom = input.zoom || 1
  if (input.stageWidth <= 0 || input.toolbarWidth <= 0) return 0
  const centerScreen = (input.frameLeft + input.frameWidth / 2) * zoom + input.offsetX
  const half = toolbarHalfWidth(input.stageWidth, input.toolbarWidth)
  const inset = Math.min(input.stageWidth / 2, GROUP_TOOLBAR_GAP + half)
  const clamped = Math.min(Math.max(centerScreen, inset), input.stageWidth - inset)
  return (clamped - centerScreen) / zoom
}
