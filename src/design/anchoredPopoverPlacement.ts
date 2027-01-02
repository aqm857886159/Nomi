/**
 * `AnchoredPopover` 的**全部几何**。抽成不含 React 的一文件，理由有两条：
 *   · 这一族的失败长得不像失败——浮层放歪了不抛错、不消失，只被裁掉一角或顶出视口，
 *     DOM 断言全绿而人看不见。所以几何必须是一个能被逐例钉死的纯函数
 *     （见 anchoredPopoverPlacement.test.ts）。
 *   · 组件文件同时导出组件与非组件会破坏 Fast Refresh（react-refresh 那条 lint 警告说的就是它）。
 */

export type AnchoredPopoverAlign = 'start' | 'center' | 'end'

/** 先往哪边放。`top` 给节点浮条用：浮条在节点上方，往下开就压在这张图上。放不下才翻到另一边。 */
export type AnchoredPopoverSide = 'bottom' | 'top'

const MARGIN = 8

/** `maxHeight` 只在「两边都放不下」时给：浮层收到这一边剩下的高度、里面滚动。 */
type Placement = { top: number; left: number; maxHeight?: number }

/**
 * 不变量（2026-10-06 起）：**浮层永远不与锚点相交**。锚点 = 调用方说「不许盖住」的那块
 * （至少是触发钮；节点浮条的下拉还连同它所在的那一排，见 `ToolbarActionMenu`）。
 *
 * 先放偏好的那一边；放不下就翻到另一边；两边都放不下，就放在**剩得多的那一边**并收高度（`maxHeight`），
 * 里面滚动。旧版这里是「夹进视口，宁可盖住锚点」——那正是用户截图里「改图菜单压住宫格」的同一种形状：
 * 盖住触发钮，等于把用户刚点的东西和它旁边的按钮一起藏起来。
 *
 * `size.height` 要传**内容的自然高度**（`scrollHeight`），不是被收过的高度——否则收完一量「放得下了」，
 * 下一帧又放开，来回抖。
 */
export function resolveAnchoredPopoverPlacement(
  anchor: DOMRect,
  size: { width: number; height: number },
  align: AnchoredPopoverAlign,
  gap: number,
  viewport: { width: number; height: number; left?: number; top?: number },
  side: AnchoredPopoverSide = 'bottom',
): Placement {
  const viewportLeft = viewport.left ?? 0
  const viewportTop = viewport.top ?? 0
  const viewportRight = viewportLeft + viewport.width
  const viewportBottom = viewportTop + viewport.height
  const below = anchor.bottom + gap
  const above = anchor.top - gap - size.height
  const roomBelow = viewportBottom - MARGIN - below
  const roomAbove = anchor.top - gap - viewportTop - MARGIN
  const fitsBelow = size.height <= roomBelow
  const fitsAbove = size.height <= roomAbove
  let vertical: Pick<Placement, 'top' | 'maxHeight'>
  if (side === 'top' ? fitsAbove : (fitsAbove && !fitsBelow)) vertical = { top: above }
  else if (fitsBelow) vertical = { top: below }
  else if (roomAbove > roomBelow) vertical = { top: viewportTop + MARGIN, maxHeight: Math.max(0, roomAbove) }
  else vertical = { top: below, maxHeight: Math.max(0, roomBelow) }
  // 锚点自己已经滚出窗口（翻过的边也在窗口外）时没有「不压锚点」可言——把整块夹回窗口里，至少看得见（同旧版）。
  const shown = Math.min(size.height, vertical.maxHeight ?? size.height)
  vertical.top = Math.min(Math.max(viewportTop + MARGIN, vertical.top), Math.max(viewportTop + MARGIN, viewportBottom - MARGIN - shown))

  let left = align === 'center'
    ? anchor.left + anchor.width / 2 - size.width / 2
    : align === 'end'
      ? anchor.right - size.width
      : anchor.left
  if (left + size.width > viewportRight - MARGIN) left = viewportRight - MARGIN - size.width
  left = Math.max(viewportLeft + MARGIN, left)
  return { ...vertical, left }
}

/** 窗口里能放浮层的那一段：整窗宽；高度夹在 `container`（工作区）和窗口的交集里。`windowHeight` 供按下边定位用。 */
export function popoverViewport(container?: Element | null): { width: number; height: number; top: number; windowHeight: number } {
  const work = container?.getBoundingClientRect()
  const top = Math.max(0, work?.top ?? 0)
  const bottom = Math.min(window.innerHeight, work?.bottom ?? window.innerHeight)
  return { width: window.innerWidth, height: bottom - top, top, windowHeight: window.innerHeight }
}

/**
 * NomiSelect 整个露出的菜单的选项区高度：内容多高就多高，但不许被窗口边切掉——
 * 窗口剩余高度（减去小标题、尾行这些滚动区外的部分）放不下时取窗口那一截，在菜单里滚。纯 DOM 量，不猜行高。
 */
export function fittedOptionsHeight(list: HTMLElement, availableHeight: number, wholeRows?: number): number {
  const dropdown = list.parentElement
  const outside = dropdown ? Math.max(0, dropdown.getBoundingClientRect().height - list.getBoundingClientRect().height) : 0
  const fitted = Math.max(0, Math.floor(Math.min(list.scrollHeight, availableHeight - outside)))
  if (!wholeRows) return fitted
  // 首屏只量到最后一整行；说明可换行。两行之差不受列表已滚动距离影响。
  const rows = list.querySelectorAll('[role="option"]')
  const top = rows[0]?.getBoundingClientRect().top
  if (top === undefined) return fitted
  for (let count = Math.min(rows.length, wholeRows); count > 0; count--) {
    const height = Math.ceil(rows[count - 1]!.getBoundingClientRect().bottom - top)
    if (height > 0 && height <= fitted) return height
  }
  return fitted
}
