import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeConnectionSides } from '../model/generationNodeKinds'
import { readGroupPort } from '../model/groupPort'

export type GenerationFlowConnectionAffordance = 'magnetic' | 'hover' | 'hidden'

export type ConnectionHandlePlacement = 'outside' | 'straddle'

export type ConnectionHandleLayout = Readonly<{
  /** `outside` = 圈落在卡外 28px；`straddle` = 两卡净距放不下圈，圈骑在自己的卡边上，绝不盖到邻卡。 */
  placement: ConnectionHandlePlacement
  /** 命中带宽度（画布坐标 px，恒 > 0，不再因紧贴邻卡缩成 0）。 */
  hitWidth: number
  /** 命中带向本卡内侧伸入的宽度（`outside` 为 0；`straddle` > 0）。 */
  hitInset: number
  /** 「+」圈静止中心相对本卡外缘的偏移（正 = 卡外，0 = 骑在卡边正中，负 = 贴着卡边向内缩以避让紧贴/重叠的邻卡）。 */
  ringOffset: number
}>

export type MagneticHandleNodeRect = Readonly<{
  id: string
  x: number
  y: number
  width: number
  height: number
}>

/** 开阔空白处磁吸源把手命中带的最大外伸宽度（2026-09-11 用户拍板）。 */
export const MAGNETIC_HANDLE_MAX_HIT_WIDTH = 112
const MAGNETIC_HANDLE_MAX_HEIGHT = 168
const MAGNETIC_HANDLE_HEIGHT_PADDING = 28
/** 悬停态紧凑命中区：只包住「+」圈（中心距卡边 28px、视觉半径约 16.2px）与通向卡边的桥接段，不抢旁边连线（#656）。 */
export const HOVER_HANDLE_HIT_WIDTH = 48
export const HOVER_HANDLE_HIT_HEIGHT = 44
/** 「+」圈在开阔处静止时的中心距卡边距离（29px × 1.12 ≈ 32.5px，外缘落到 44.2px）。 */
export const HANDLE_RING_REST_OFFSET = 28
/** 「+」圈视觉半径向上取整（29 * 1.12 / 2 = 16.24 → 17px）。 */
export const HANDLE_RING_VISUAL_RADIUS = 17
/** 紧邻骑边时的紧凑命中宽度（包住 32.5px 圈且满足 ≥28px 最小点击目标）。 */
export const HANDLE_STRADDLE_HIT_WIDTH = 36
/** 与邻卡边框留出的最小净空（px）：不再有灰圆点，无需 14px 圆点避让，只防擦到邻卡边线。 */
export const HANDLE_NEIGHBOR_EDGE_MARGIN = 2
/** 邻卡顶部的悬停时间轴小钮（bottom-full）与标题区最高上探约 36px，纵向判邻时一并计入。 */
const MAGNETIC_NEIGHBOR_TOP_CHROME_RESERVE = 36

const HANDLE_RING_OUTSIDE_CLEARANCE = HANDLE_RING_REST_OFFSET + HANDLE_RING_VISUAL_RADIUS

/**
 * 统一算出磁吸态（唯一选中）与悬停态（未选中/多选悬停）的把手摆放与命中几何（画布坐标系 px）：
 * - 开阔处（可用净距 ≥ 45px）：`outside`，圈中心在卡外 28px；磁吸态带子最宽 112px（随邻卡收窄），悬停态紧凑 48×44px。
 * - 紧邻处（可用净距 < 45px，如两卡只隔 20px、紧贴或重叠）：`straddle`，圈骑在自己的卡边上
 *   （间距不足半圈时再向本卡内侧收，保证圈与命中区永不盖到邻卡），命中区保持 36×44px，不再缩成 0 导致拉不了线。
 */
export function resolveConnectionHandleLayout(
  self: MagneticHandleNodeRect,
  side: 'left' | 'right',
  others: Iterable<MagneticHandleNodeRect>,
  mode: 'magnetic' | 'hover',
): ConnectionHandleLayout {
  const bandHalfHeight = mode === 'magnetic'
    ? Math.min(MAGNETIC_HANDLE_MAX_HEIGHT, self.height + MAGNETIC_HANDLE_HEIGHT_PADDING) / 2
    : HOVER_HANDLE_HIT_HEIGHT / 2
  const bandCenterY = self.y + self.height / 2
  const bandTop = bandCenterY - bandHalfHeight
  const bandBottom = bandCenterY + bandHalfHeight
  const selfRight = self.x + self.width

  let minGap = Infinity
  for (const other of others) {
    if (other.id === self.id) continue
    const otherTop = other.y - MAGNETIC_NEIGHBOR_TOP_CHROME_RESERVE
    const otherBottom = other.y + other.height
    if (otherBottom <= bandTop || otherTop >= bandBottom) continue

    if (side === 'left') {
      if (other.x >= self.x) continue
      const gap = self.x - (other.x + other.width)
      if (gap < minGap) minGap = gap
    } else {
      if (other.x + other.width <= selfRight) continue
      const gap = other.x - selfRight
      if (gap < minGap) minGap = gap
    }
  }

  const available = minGap === Infinity ? Infinity : Math.max(0, Math.floor(minGap - HANDLE_NEIGHBOR_EDGE_MARGIN))
  const maxOutsideWidth = mode === 'magnetic' ? MAGNETIC_HANDLE_MAX_HIT_WIDTH : HOVER_HANDLE_HIT_WIDTH
  if (available >= HANDLE_RING_OUTSIDE_CLEARANCE) {
    return {
      placement: 'outside',
      hitWidth: Math.min(maxOutsideWidth, available),
      hitInset: 0,
      ringOffset: HANDLE_RING_REST_OFFSET,
    }
  }

  const ringOffset = Math.max(-HANDLE_RING_VISUAL_RADIUS, Math.min(0, available - HANDLE_RING_VISUAL_RADIUS))
  const outwardMax = Math.min(available, ringOffset + HANDLE_STRADDLE_HIT_WIDTH / 2)
  return {
    placement: 'straddle',
    hitWidth: HANDLE_STRADDLE_HIT_WIDTH,
    hitInset: Math.max(0, HANDLE_STRADDLE_HIT_WIDTH - outwardMax),
    ringOffset,
  }
}

/**
 * 统一决定节点卡和编组端口每一侧的连线把手档位（只留「+」圈一种形态，2026-12-29 用户拍板删掉灰圆点）。
 *
 * 三档：
 * - `magnetic`：唯一主选中卡片或已选中编组端口，可用侧最大 112×min(168, h+28) 命中带 + 29px「+」圈，常驻可见、跟手。
 * - `hover`：未选中或多选的普通卡片，平时看不见也不接鼠标；指针移到这张卡或它的圈上时才在同一位置浮现同一个 29px「+」圈
 *   （命中区收紧为 48×44px，不遮挡旁边连线 #656）。多选时照常可悬停起线一次连 N 条，但不常驻。
 * - `hidden`：隐藏起线把手，保留旧边锚点（卡片用不上的一侧、未选中的编组端口、已选中展开编组的成员卡、或任一连线进行中）。
 *
 * projectGroupConnectionPorts 保证选区只有一处常驻「+」。展开框只有一个现存成员时，
 * 由该成员按种类显示可用侧的把手；至少两个成员的展开框选中时，由编组端口独占 `magnetic`，成员卡走 `hidden`。
 *
 * **节点可用侧**（2026-10-08）：左「+」添加输入，右「+」引用产出。可用侧由种类定义的
 * `connects`（getGenerationNodeConnectionSides）决定。上传素材只有右环，剪辑卡只有左环。
 * 连线落下后合不合法仍由完成连线那一侧判（completeNodeConnection → validateReferenceEdge）。
 *
 * **连线进行中**：只要有待连线（`pendingConnectionSourceId` 非空），起点卡与其余所有卡、编组端口全部退到 `hidden`——
 * 起点不画任何圈、线直接从卡边出来，且把手 DOM 元素仍挂着，保证正在拖的线不断锚点。
 */
export function resolveGenerationFlowConnectionAffordance(
  node: Pick<GenerationCanvasNode, 'id' | 'kind' | 'meta'>,
  side: 'left' | 'right',
  primarySelection: boolean,
  pendingConnectionSourceId: string,
  ownedByGroupPort = false,
): GenerationFlowConnectionAffordance {
  const groupPort = readGroupPort(node)
  // 起线进行中全部退到 hidden（线从卡边出来，且把手元素不卸载以保住连线起点）。
  if (groupPort) return !groupPort.selected || Boolean(pendingConnectionSourceId) ? 'hidden' : 'magnetic'
  if (!getGenerationNodeConnectionSides(node.kind)[side]) return 'hidden'
  if (Boolean(pendingConnectionSourceId) || ownedByGroupPort) return 'hidden'
  if (primarySelection) return 'magnetic'
  return 'hover'
}

export const HOVER_HANDLE_LEAVE_GRACE_MS = 160

export type CanvasHoveredNodeStore = {
  /** 只订阅「当前悬停的是不是这张卡」：进出只通知新旧两张卡的把手，其余空闲卡零通知、零重渲染。 */
  subscribeNode: (nodeId: string, listener: () => void) => () => void
  getHoveredNodeId: () => string | null
  /** 指针落到某张卡或其「+」圈上：立即切到该卡（旧卡当场熄灭，不等离开事件）。 */
  enterNode: (nodeId: string) => void
  /** 指针落到画布空白或非卡片元素：160ms 缓冲后清掉，供从卡角斜移到圈穿过小段空隙。 */
  leaveToBlank: () => void
  /** 离开画布、窗口失焦或开始连线：立即清掉，不留缓冲。 */
  clear: () => void
}

/**
 * 整块画布唯一一份「指针此刻在哪张卡上」的事实（id 或 null）：
 * 从源头消除「每张卡各自记进出 → 漏一次 pointerleave 就永驻加号圈」的结构性漂移。
 */
export function createCanvasHoveredNodeStore(): CanvasHoveredNodeStore {
  let hoveredNodeId: string | null = null
  let leaveTimer: ReturnType<typeof setTimeout> | null = null
  const listenersByNode = new Map<string, Set<() => void>>()

  const cancelLeaveTimer = () => {
    if (!leaveTimer) return
    clearTimeout(leaveTimer)
    leaveTimer = null
  }

  const notifyNode = (nodeId: string | null) => {
    if (!nodeId) return
    const listeners = listenersByNode.get(nodeId)
    if (!listeners) return
    for (const listener of listeners) listener()
  }

  const setHoveredNodeId = (nextId: string | null) => {
    if (hoveredNodeId === nextId) return
    const prevId = hoveredNodeId
    hoveredNodeId = nextId
    notifyNode(prevId)
    notifyNode(nextId)
  }

  return {
    subscribeNode: (nodeId, listener) => {
      let set = listenersByNode.get(nodeId)
      if (!set) {
        set = new Set()
        listenersByNode.set(nodeId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0) listenersByNode.delete(nodeId)
      }
    },
    getHoveredNodeId: () => hoveredNodeId,
    enterNode: (nodeId) => {
      cancelLeaveTimer()
      setHoveredNodeId(nodeId)
    },
    leaveToBlank: () => {
      if (hoveredNodeId === null || leaveTimer !== null) return
      leaveTimer = setTimeout(() => {
        leaveTimer = null
        setHoveredNodeId(null)
      }, HOVER_HANDLE_LEAVE_GRACE_MS)
    },
    clear: () => {
      cancelLeaveTimer()
      setHoveredNodeId(null)
    },
  }
}

/**
 * 从冒泡到画布容器的 `pointerover` 目标往上找归属卡片 id：
 * 卡面与源把手命中带均在 `.node-shell[data-hover-node-id]` 内；编组端口、只读卡、空白画布与浮层返回 null。
 */
export function resolveHoveredNodeIdFromTarget(target: EventTarget | null): string | null {
  if (!target || typeof target !== 'object' || !('closest' in target)) return null
  const candidate = target as { closest?: unknown }
  if (typeof candidate.closest !== 'function') return null
  const shell = (candidate.closest as (selector: string) => { getAttribute?: (name: string) => string | null } | null)('[data-hover-node-id]')
  return shell?.getAttribute?.('data-hover-node-id') || null
}

