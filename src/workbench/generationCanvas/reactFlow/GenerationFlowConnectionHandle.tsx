import React, { type JSX } from 'react'
import { Handle, Position, useNodesStore, type InternalNode } from '@xyflow/react'
import { IconPlus } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { handleMenuAnchor } from '../quickActions/connectionMenuModel'
import { readGroupPort } from '../model/groupPort'
import type { GenerationFlowNode } from './generationCanvasReactFlowAdapter'
import { useGenerationFlowHandleMenu } from './generationFlowNodeContext'
import {
  HANDLE_RING_REST_OFFSET,
  HOVER_HANDLE_HIT_WIDTH,
  MAGNETIC_HANDLE_MAX_HIT_WIDTH,
  resolveConnectionHandleLayout,
  type ConnectionHandleLayout,
  type ConnectionHandlePlacement,
  type GenerationFlowConnectionAffordance,
  type MagneticHandleNodeRect,
} from './generationCanvasReactFlowVisualContract'
import { measuredRectFromInternalNode } from './canvasMeasuredNodeRect'

const MAGNETIC_HANDLE_ICON_RADIUS = 14.5
const HOVER_HANDLE_LEAVE_GRACE_MS = 160

function clampMagneticHandlePosition(value: number, max: number): number {
  return Math.min(
    Math.max(value, MAGNETIC_HANDLE_ICON_RADIUS),
    Math.max(MAGNETIC_HANDLE_ICON_RADIUS, max - MAGNETIC_HANDLE_ICON_RADIUS),
  )
}

function updateMagneticHandlePosition(event: React.PointerEvent<HTMLSpanElement>): void {
  const hitArea = event.currentTarget
  const rect = hitArea.getBoundingClientRect()
  const localWidth = hitArea.offsetWidth || rect.width || 1
  const localHeight = hitArea.offsetHeight || rect.height || 1
  const localX = rect.width > 0 ? (event.clientX - rect.left) * (localWidth / rect.width) : localWidth / 2
  const localY = rect.height > 0 ? (event.clientY - rect.top) * (localHeight / rect.height) : localHeight / 2
  hitArea.style.setProperty('--connection-handle-x', `${clampMagneticHandlePosition(localX, localWidth)}px`)
  hitArea.style.setProperty('--connection-handle-y', `${clampMagneticHandlePosition(localY, localHeight)}px`)
  hitArea.dataset.following = 'true'
}

function resetMagneticHandlePosition(event: React.PointerEvent<HTMLSpanElement>): void {
  const hitArea = event.currentTarget
  hitArea.style.setProperty('--connection-handle-x', hitArea.dataset.homeX || '50%')
  hitArea.style.setProperty('--connection-handle-y', '50%')
  hitArea.removeAttribute('data-following')
}

export type NodeHoverChannel = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => boolean
  enter: () => void
  leave: () => void
  dispose: () => void
}

/**
 * 局部悬停通道（每张卡一份，不进 React state）：
 * 指针进出卡面只通知本卡处于 `hover` 档的把手组件重画，整张卡壳与节点内容零重渲染；
 * 离开后留 160ms 缓冲（同边中点「×」），从卡角斜移到「+」圈中间不断。
 */
export function createNodeHoverChannel(): NodeHoverChannel {
  let hovered = false
  let leaveTimer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => hovered,
    enter: () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer)
        leaveTimer = null
      }
      if (hovered) return
      hovered = true
      emit()
    },
    leave: () => {
      if (leaveTimer) clearTimeout(leaveTimer)
      leaveTimer = setTimeout(() => {
        leaveTimer = null
        if (!hovered) return
        hovered = false
        emit()
      }, HOVER_HANDLE_LEAVE_GRACE_MS)
    },
    dispose: () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer)
        leaveTimer = null
      }
      hovered = false
    },
  }
}

type GenerationFlowConnectionHandleProps = {
  nodeId: string
  side: 'left' | 'right'
  type: 'source' | 'target'
  affordance: GenerationFlowConnectionAffordance
  active: boolean
  /** `null` = 没有连线在进行；`''` = 有连线但端点不在这张卡上；否则是这张卡上被吸住的把手 id。 */
  activeHandleId: string | null
  label: string
  hoverChannel?: NodeHoverChannel
}

function rectFromFlowInternalNode(internalNode: InternalNode<GenerationFlowNode> | undefined): MagneticHandleNodeRect | null {
  if (!internalNode) return null
  const measured = measuredRectFromInternalNode(internalNode)
  if (measured) return { id: internalNode.id, ...measured }
  const width = internalNode.width
  const height = internalNode.height
  const { x, y } = internalNode.internals.positionAbsolute
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null
  }
  return { id: internalNode.id, x, y, width, height }
}

function encodeHandleLayout(layout: ConnectionHandleLayout): string {
  return `${layout.placement}:${layout.hitWidth}:${layout.hitInset}:${layout.ringOffset}`
}

function decodeHandleLayout(encoded: string): ConnectionHandleLayout {
  const [placement, hitWidth, hitInset, ringOffset] = encoded.split(':')
  return {
    placement: placement as ConnectionHandlePlacement,
    hitWidth: Number(hitWidth),
    hitInset: Number(hitInset),
    ringOffset: Number(ringOffset),
  }
}

function resolveConnectionHandleLayoutKeyFromLookup(
  nodeLookup: Map<string, InternalNode>,
  nodeId: string,
  side: 'left' | 'right',
  mode: 'magnetic' | 'hover',
): string {
  const selfNode = nodeLookup.get(nodeId) as InternalNode<GenerationFlowNode> | undefined
  const selfRect = rectFromFlowInternalNode(selfNode)
  if (!selfRect) {
    return encodeHandleLayout({
      placement: 'outside',
      hitWidth: mode === 'magnetic' ? MAGNETIC_HANDLE_MAX_HIT_WIDTH : HOVER_HANDLE_HIT_WIDTH,
      hitInset: 0,
      ringOffset: HANDLE_RING_REST_OFFSET,
    })
  }
  const others: MagneticHandleNodeRect[] = []
  for (const candidate of nodeLookup.values()) {
    if (candidate.id === nodeId || candidate.hidden) continue
    const flowNode = candidate as InternalNode<GenerationFlowNode>
    const generationNode = flowNode.data?.generationNode
    if (!generationNode || readGroupPort(generationNode)) continue
    const rect = rectFromFlowInternalNode(flowNode)
    if (rect) others.push(rect)
  }
  return encodeHandleLayout(resolveConnectionHandleLayout(selfRect, side, others, mode))
}

/**
 * 唯一的「+」圈命中带组件：唯一选中（`magnetic`）与悬停（`hover`）共用同一个组件、同尺寸、同位置。
 * 邻卡净距的 `useNodesStore` 订阅只挂在这里，未悬停且未选中的卡不挂载此组件，500 张卡零多余订阅。
 */
function ConnectionHandleHitArea({
  nodeId,
  side,
  mode,
  onClick,
  onPointerEnter,
  onPointerLeave,
}: {
  nodeId: string
  side: 'left' | 'right'
  mode: 'magnetic' | 'hover'
  onClick: (event: React.MouseEvent<HTMLSpanElement>) => void
  onPointerEnter?: () => void
  onPointerLeave?: () => void
}): JSX.Element {
  const layoutKey = useNodesStore((state) => resolveConnectionHandleLayoutKeyFromLookup(state.nodeLookup, nodeId, side, mode))
  const layout = React.useMemo(() => decodeHandleLayout(layoutKey), [layoutKey])
  const homeX = side === 'left'
    ? `${layout.hitWidth - layout.hitInset - layout.ringOffset}px`
    : `${layout.hitInset + layout.ringOffset}px`
  const followPointer = mode === 'magnetic' && layout.placement === 'outside'
  const edgeStyle = side === 'left' ? { right: `${-layout.hitInset}px` } : { left: `${-layout.hitInset}px` }

  return (
    <span
      className="generation-canvas-react-flow__handle-hit"
      data-home-x={homeX}
      data-side={side}
      data-placement={layout.placement}
      style={{
        ...edgeStyle,
        width: `${layout.hitWidth}px`,
        '--connection-handle-x': homeX,
        '--connection-handle-y': '50%',
      } as React.CSSProperties & Record<'--connection-handle-x' | '--connection-handle-y', string>}
      onPointerEnter={onPointerEnter}
      onPointerMove={followPointer ? updateMagneticHandlePosition : undefined}
      onPointerLeave={(event) => {
        if (followPointer) resetMagneticHandlePosition(event)
        onPointerLeave?.()
      }}
      onPointerCancel={followPointer ? resetMagneticHandlePosition : undefined}
      onClick={onClick}
    >
      <span className="generation-canvas-react-flow__handle-icon" aria-hidden="true">
        <IconPlus size={18} stroke={1.8} />
      </span>
    </span>
  )
}

function HoverConnectionHandleHitArea({
  nodeId,
  side,
  hoverChannel,
  onClick,
}: {
  nodeId: string
  side: 'left' | 'right'
  hoverChannel: NodeHoverChannel
  onClick: (event: React.MouseEvent<HTMLSpanElement>) => void
}): JSX.Element | null {
  const hovered = React.useSyncExternalStore(hoverChannel.subscribe, hoverChannel.getSnapshot, hoverChannel.getSnapshot)
  if (!hovered) return null
  return (
    <ConnectionHandleHitArea
      nodeId={nodeId}
      side={side}
      mode="hover"
      onClick={onClick}
      onPointerEnter={hoverChannel.enter}
      onPointerLeave={hoverChannel.leave}
    />
  )
}

export function GenerationFlowConnectionHandle({
  nodeId,
  side,
  type,
  affordance,
  active,
  activeHandleId,
  label,
  hoverChannel,
}: GenerationFlowConnectionHandleProps): JSX.Element {
  const position = side === 'left' ? Position.Left : Position.Right
  const id = `${type}-${side}`
  const connecting = activeHandleId !== null
  // 两件不同的事实，两个不同的属性。`data-active` =「有连线在进行、我是合法候选」——整段拖拽里
  // 每个候选都为真；`data-snapped` =「端点此刻就吸在我身上」——同一时刻只属于一个把手。
  // 它们曾共用 `data-active`，于是吸附不可观测：正向断言对任意候选都过（假绿），反向永远清不掉（真红）。
  const snapped = activeHandleId === id
  const openHandleMenu = useGenerationFlowHandleMenu()
  // 点一下「+」（不拖）：单选 / 未选中时出这一侧的菜单，锚在圈下；多选两张以上时不出菜单，也不把多选点回单选。
  // 拖线照旧归 xyflow：移动过阈值起线后会把 affordance 切到 hidden 卸掉命中带，松手不会误触发 click。
  const handleRingClick = React.useCallback((event: React.MouseEvent<HTMLSpanElement>) => {
    event.stopPropagation()
    if (!openHandleMenu) return
    if (useGenerationCanvasStore.getState().selectedNodeIds.length > 1) return
    const ring = event.currentTarget.querySelector('.generation-canvas-react-flow__handle-icon')?.getBoundingClientRect()
    const anchor = ring ? handleMenuAnchor(ring) : { x: event.clientX, y: event.clientY }
    openHandleMenu({ nodeId, side, clientX: anchor.x, clientY: anchor.y })
  }, [nodeId, openHandleMenu, side])

  return (
    <Handle
      id={id}
      type={type}
      position={position}
      isConnectableStart={type === 'source'}
      isConnectableEnd={type === 'target'}
      aria-label={label}
      // 用不上的那一侧（拉环只出现在用得上的一侧）：把手元素挂着只为画旧边，对读屏也不存在。
      aria-hidden={type === 'source' && affordance === 'hidden' ? true : undefined}
      data-side={side}
      data-affordance={type === 'source' ? affordance : 'target'}
      data-active={active ? 'true' : undefined}
      data-snapped={snapped ? 'true' : undefined}
      // 拖拽中源把手让开：它和目标热区叠在同一条卡片边上，不让它抢走落点。
      // `hidden` 档（用不上的一侧、未选中编组端口、已选中展开编组成员或起线进行中）同样不接指针，只保留旧边锚点。
      style={type === 'source' && (connecting || affordance === 'hidden') ? { pointerEvents: 'none' } : undefined}
      className={cn(
        'generation-canvas-react-flow__handle',
        `generation-canvas-react-flow__handle--${type}`,
        type === 'source' && `generation-canvas-react-flow__handle--${affordance}`,
        // 目标侧外侧热区：伪元素命中返回 Handle 自身（XYHandle 优先 elementFromPoint），
        // 量出来的锚点仍是卡片边上那 1px。只在连线进行时开 pointer-events——空闲时是 none，
        // 于是画在节点层之下的连线照旧随处点得到（常驻带子把边吞掉正是被否掉的那版）。
        type === 'target' && 'after:absolute after:top-0 after:w-[112px] after:h-[min(168px,calc(var(--generation-flow-node-height)+28px))] after:-translate-y-1/2 after:content-[""]',
        type === 'target' && (side === 'left' ? 'after:right-0' : 'after:left-0'),
        type === 'target' && (connecting ? 'after:pointer-events-auto' : 'after:pointer-events-none'),
      )}
    >
      {type === 'source' && affordance === 'magnetic' ? (
        <ConnectionHandleHitArea nodeId={nodeId} side={side} mode="magnetic" onClick={handleRingClick} />
      ) : type === 'source' && affordance === 'hover' && hoverChannel ? (
        <HoverConnectionHandleHitArea nodeId={nodeId} side={side} hoverChannel={hoverChannel} onClick={handleRingClick} />
      ) : null}
    </Handle>
  )
}
