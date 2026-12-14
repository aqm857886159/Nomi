import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeConnectionSides } from '../model/generationNodeKinds'
import { readGroupPort } from '../model/groupPort'

export type GenerationFlowConnectionAffordance = 'dot' | 'magnetic' | 'hidden'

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
/** 未选中邻卡的小圆点把手宽 28px、骑在卡边正中，向外伸出 14px；磁吸带停在它外侧不抢邻卡与圆点。 */
export const MAGNETIC_NEIGHBOR_DOT_RESERVE = 14
/** 邻卡顶部的悬停时间轴小钮（bottom-full）与标题区最高上探约 36px，纵向判邻时一并计入。 */
const MAGNETIC_NEIGHBOR_TOP_CHROME_RESERVE = 36

/**
 * 选中节点磁吸源把手命中带的实得宽度（画布坐标系 px）：
 * 开阔处维持 112px；同侧纵向重叠处有其它节点卡时，自动收窄至「两卡净间距 - 14px」以内，
 * 避免 `z-index: 5` 选中节点的透明 `.handle-hit` 跨过卡间缝隙盖住相邻未选中卡片及其圆点/悬停钮。
 */
export function resolveMagneticHandleHitWidth(
  self: MagneticHandleNodeRect,
  side: 'left' | 'right',
  others: Iterable<MagneticHandleNodeRect>,
): number {
  const bandHalfHeight = Math.min(MAGNETIC_HANDLE_MAX_HEIGHT, self.height + MAGNETIC_HANDLE_HEIGHT_PADDING) / 2
  const bandCenterY = self.y + self.height / 2
  const bandTop = bandCenterY - bandHalfHeight
  const bandBottom = bandCenterY + bandHalfHeight
  const selfRight = self.x + self.width

  let maxWidth = MAGNETIC_HANDLE_MAX_HIT_WIDTH
  for (const other of others) {
    if (other.id === self.id) continue
    const otherTop = other.y - MAGNETIC_NEIGHBOR_TOP_CHROME_RESERVE
    const otherBottom = other.y + other.height
    if (otherBottom <= bandTop || otherTop >= bandBottom) continue

    if (side === 'left') {
      if (other.x >= self.x) continue
      const gap = self.x - (other.x + other.width)
      const allowed = Math.max(0, Math.floor(gap - MAGNETIC_NEIGHBOR_DOT_RESERVE))
      if (allowed < maxWidth) maxWidth = allowed
    } else {
      if (other.x + other.width <= selfRight) continue
      const gap = other.x - selfRight
      const allowed = Math.max(0, Math.floor(gap - MAGNETIC_NEIGHBOR_DOT_RESERVE))
      if (allowed < maxWidth) maxWidth = allowed
    }
    if (maxWidth === 0) return 0
  }
  return maxWidth
}

/**
 * 统一决定节点卡和编组端口每一侧的连线把手样式。
 *
 * 三档：
 * - `magnetic`：可用侧最大 112×min(168, h+28) 命中带 + 29px「+」圈，常驻可见、跟手。
 * - `dot`：28px 命中 + 14px 可见圆点（逐字同迁移前 `BaseGenerationNode.tsx` 的 w-7 h-7 按钮 + 14px 点）。
 * - `hidden`：隐藏起线把手，保留旧边锚点（未选中的编组端口或卡片用不上的一侧）。
 *
 * projectGroupConnectionPorts 保证选区只有一处显示「+」。展开框只有一个现存成员时，
 * 由该成员按种类显示可用侧的把手。至少两个成员的展开框和折叠卡由编组端口在选中时显示左右两圈。
 *
 * **节点可用侧**（2026-10-08）：左「+」添加输入，右「+」引用产出。可用侧由种类定义的
 * `connects`（getGenerationNodeConnectionSides）决定。上传素材只有右环，剪辑卡只有左环。
 * 用不上的一侧为 `hidden`，把手仍挂着以绘制已有的边，但不显示、不接指针。
 * 连线落下后合不合法（例如音频接不进图片参考槽）仍由完成连线那一侧判（completeNodeConnection → validateReferenceEdge）。
 *
 * **节点卡只给唯一主选中**（2026-09-11 拍板，迁移等价审计 §③ 行 8）：多选时成员卡退回小圆点。
 * 多张卡同时显示磁吸带会遮挡选区和相邻连线。需要从某一张卡起线时，先切回单选。
 * 未选中卡的可用侧保留小圆点，确保相邻连线仍可点击（#656，走查 canvas-handles-alt-drag）。
 * 起线进行中，起点那张卡退回小圆点（带子会和目标热区叠在同一条边上抢落点）。
 */
export function resolveGenerationFlowConnectionAffordance(
  node: Pick<GenerationCanvasNode, 'id' | 'kind' | 'meta'>,
  side: 'left' | 'right',
  primarySelection: boolean,
  pendingConnectionSourceId: string,
): GenerationFlowConnectionAffordance {
  const groupPort = readGroupPort(node)
  // 起线进行中的起点编组与卡片同理退回小圆点（带子别和目标热区抢落点）；把手本身不能卸载，否则正在拖的线没了起点。
  if (groupPort) return !groupPort.selected ? 'hidden' : pendingConnectionSourceId === node.id ? 'dot' : 'magnetic'
  if (!getGenerationNodeConnectionSides(node.kind)[side]) return 'hidden'
  if (!primarySelection || pendingConnectionSourceId === node.id) return 'dot'
  return 'magnetic'
}

