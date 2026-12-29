import { beginCanvasDragging, CANVAS_DRAGGING_OWNER, type CanvasDragLease } from '../components/canvasDraggingFlag'
import { useWhiteboardSession } from '../nodes/whiteboard/whiteboardSession'
import { isCardRenderKind, resolveNodeRenderKind } from '../nodes/resolveRenderKind'
import React, { type JSX } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  NodeResizer,
  Position,
  getBezierPath,
  useConnectionStore,
  useNodesStore,
  useOptionsStore,
  useViewportStore,
  type EdgeProps,
  type InternalNode,
  type NodeProps,
} from '@xyflow/react'
import { useTranslation } from 'react-i18next'
import { IconPlus, IconX } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design'
import { selectionOutline, selectFlowZoom } from './canvasViewportScale'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { disconnectByHand } from '../store/canvasAutoReference'
import { getGenerationNodeComponentForNode } from '../nodes/renderRegistry'
import { NodeEmptyStateProvider } from '../nodes/render/NodeEmptyStateProvider'
import { canvasPluginRegistry } from '../plugins/defaultCanvasPluginRegistry'
import { CARD_FIXED_WIDTH, getNodeResizeBounds, readNodeMediaAspectRatio, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { LightweightGenerationNode } from '../components/LightweightGenerationNode'
import { shouldRenderFullNodeContent } from '../components/canvasNodeLevelOfDetail'
import { generationNodeKindOwnsZoomTiers } from '../model/generationNodeKinds'
import {
  FLOW_SOURCE_LEFT,
  FLOW_SOURCE_RIGHT,
  FLOW_TARGET_LEFT,
  FLOW_TARGET_RIGHT,
  externalHighlightShellClass,
  type GenerationFlowEdge,
  type GenerationFlowNode,
} from './generationCanvasReactFlowAdapter'
import {
  GenerationFlowNodeScope,
  useCanvasNodeActions,
  useGenerationFlowHandleMenu,
} from './generationFlowNodeContext'
import { useNodeOutsideRowsHidden } from '../nodes/nodeOutsideRows'
import { handleMenuAnchor } from '../quickActions/connectionMenuModel'
import { useCanvasPickNodeState } from '../store/canvasPickMode'
import { readGroupPort } from '../model/groupPort'
import { sameGenerationFlowEdgeRender, sameGenerationFlowNodeRender } from '../nodes/flowNodeRenderGate'
import {
  HANDLE_RING_REST_OFFSET,
  HOVER_HANDLE_HIT_WIDTH,
  MAGNETIC_HANDLE_MAX_HIT_WIDTH,
  resolveConnectionHandleLayout,
  resolveGenerationFlowConnectionAffordance,
  type ConnectionHandleLayout,
  type ConnectionHandlePlacement,
  type GenerationFlowConnectionAffordance,
  type MagneticHandleNodeRect,
} from './generationCanvasReactFlowVisualContract'
import { measuredRectFromInternalNode } from './canvasMeasuredNodeRect'
import { edgeLabelTransform, useCanvasLiveZoom } from './canvasViewportScale'
import { CanvasNodeBodyBoundary, CanvasNodeOuterBoundary, ReadOnlyEdgeAnchorHandle } from './CanvasNodeErrorBoundary'
import type { CanvasPluginNodeState } from '../plugins/canvasPluginTypes'

const MAGNETIC_HANDLE_ICON_RADIUS = 14.5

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

const HOVER_HANDLE_LEAVE_GRACE_MS = 160

type NodeHoverChannel = {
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
function createNodeHoverChannel(): NodeHoverChannel {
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

function GenerationFlowConnectionHandle({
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

/**
 * 卡片上只有显式标了 draggable 的元素（拖进时间轴的把手、版本托盘条目）能起原生拖放。文字选区、图片这类隐式拖放
 * 一旦开始，浏览器就不再派发 pointerup / mouseup，React Flow 的节点拖动收不到松手（2026-09-25 粘鼠标实测）。
 */
function blockImplicitNativeDrag(event: React.DragEvent<HTMLDivElement>): void {
  if (event.target instanceof Element && event.target.closest('[draggable="true"]')) return
  event.preventDefault()
}

export function GenerationFlowNodeView({ data, selected }: NodeProps<GenerationFlowNode>): JSX.Element {
  const { t } = useTranslation()
  const node = data.generationNode
  // 每张卡一个标量订阅：同一对把手之间的指针移动不会让它重渲染。
  const activeHandleId = useConnectionStore((state) => {
    const connection = state.connection
    if (!connection.inProgress) return null
    if (connection.fromHandle.nodeId === node.id) return connection.fromHandle.id ?? ''
    return connection.isValid && connection.toHandle?.nodeId === node.id ? connection.toHandle.id ?? '' : ''
  })
  // 编组端口节点（model/groupPort.ts）：不画卡面，只挂把手。左右收 / 发两对把手都要渲染——折叠编组的
  // 聚合边就挂在它们上面，没有把手 React Flow 不画这条边；没选中时源把手只是不可见、不接指针（见下）。
  const groupPort = Boolean(readGroupPort(node))
  const NodeComponent = getGenerationNodeComponentForNode(node)
  const [resizePreview, setResizePreview] = React.useState<{ width: number; height: number } | null>(null)
  const size = resizePreview ?? resolveNodeVisualSize(node)
  const bounds = getNodeResizeBounds(node)
  const whiteboardOpen = useWhiteboardSession(state => state.nodeId === node.id)
  const keepMediaAspect = !whiteboardOpen && Boolean(readNodeMediaAspectRatio(node)) && !isCardRenderKind(resolveNodeRenderKind(node))
  const { updateNode, captureHistory } = useCanvasNodeActions()
  const resizeLease = React.useRef<CanvasDragLease | null>(null)
  React.useEffect(() => () => resizeLease.current?.cancel(), [node.id, data.readOnly])
  const resizeOrigin = React.useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  const pendingConnectionSourceId = useGenerationCanvasStore((state) => state.pendingConnectionSourceId)
  // 选中态刚切到另一张未选中卡并直接拖动时，React Flow 的 `selected` 先变真、投影的 `data.primarySelection`
  // 晚一帧通过 useEffect 回填；用 store 的 selectedNodeIds.length > 1 同步判定多选，避免拖卡首帧误判多选
  // 而把 composer 延后挂载（Canvas Acceptance / Core Flow Smoke crossDrag）。未选中卡短路返回 false。
  const storeMultiSelectActive = useGenerationCanvasStore((state) => selected && state.selectedNodeIds.length > 1)
  const multiSelectionActive = useOptionsStore((state) => state.multiSelectionActive && selected)
  // BaseGenerationNode 的 isMultiSelectActive 只认「真选中了多张卡」（storeMultiSelectActive），
  // 绝不能混入 multiSelectionActive（React Flow 13 的 useKeyPress 默认 actInsideInputWithModifier=true，
  // 在提示词框里按 Shift+方向键或 Shift 打大写也会置真——若当成多选会把 composer 卸掉并把焦点踢回 body）。
  const isMultiSelectActive = storeMultiSelectActive
  // 细节准入（components/canvasNodeLevelOfDetail.ts）：由外层 NodeOutsideRowsViewport 统一订阅缩放阈值，
  // 画布上一共几个节点不是输入——缩远了 60 张图和 600 张图一样都只画轻量卡。
  const outlineZoom = useViewportStore(state => selected && !groupPort ? selectFlowZoom(state) : 1)
  const zoomedOut = useNodeOutsideRowsHidden()
  const singleSelected = selected ? !storeMultiSelectActive : data.primarySelection
  const primarySelection = singleSelected && !multiSelectionActive
  const fullContent = shouldRenderFullNodeContent({
    zoomedOut,
    ownsZoomTiers: generationNodeKindOwnsZoomTiers(node.kind),
    primarySelection: singleSelected,
    focusFlash: data.externalHighlight === 'flash',
  })
  const hoverChannelRef = React.useRef<NodeHoverChannel | null>(null)
  hoverChannelRef.current ??= createNodeHoverChannel()
  const hoverChannel = hoverChannelRef.current
  React.useEffect(() => () => hoverChannel.dispose(), [hoverChannel])
  const ownedByGroupPort = Boolean(data.ownedByGroupPort)
  const leftAffordance = resolveGenerationFlowConnectionAffordance(node, 'left', primarySelection, pendingConnectionSourceId, ownedByGroupPort)
  const rightAffordance = resolveGenerationFlowConnectionAffordance(node, 'right', primarySelection, pendingConnectionSourceId, ownedByGroupPort)
  // 卡面压不压自己的把手看「有没有一侧是磁吸」（见 CSS 同名选择器）。
  const connectionAffordance = leftAffordance === 'magnetic' || rightAffordance === 'magnetic' ? 'magnetic' : leftAffordance === 'hover' || rightAffordance === 'hover' ? 'hover' : 'hidden'
  // 「在画布上点选」进行中：可点的卡描边（悬停加粗）、其余变灰（含正在编辑的那张）——store/canvasPickMode。
  const pickable = useCanvasPickNodeState(node.id) // true 可点 / false 不可点 / null 不在点选里
  const isPendingConnectionSource = pendingConnectionSourceId === node.id
  const isPendingConnectionTarget = Boolean(pendingConnectionSourceId && !isPendingConnectionSource)
  const startConnectionLabel = t('generationCommon.node.startConnection')
  const targetConnectionLabel = t('generationCommon.node.connectHere')
  const pluginManifest = node.pluginState ? canvasPluginRegistry.getManifest(node.pluginState.pluginId) : undefined
  const pluginHost = node.typeId && pluginManifest ? {
    hasPermission: (permission: 'canvas.read' | 'canvas.write' | 'workflow.read' | 'workflow.write') => pluginManifest.permissions.includes(permission),
    requestNodePatch: ({ pluginState }: { pluginState: CanvasPluginNodeState }) => {
      if (
        pluginState.pluginId !== node.pluginState?.pluginId ||
        pluginState.typeId !== node.typeId
      ) return
      updateNode(node.id, { pluginState }, { history: true })
    },
  } : undefined

  return (
    <div
      className={cn(
        // @ 推荐悬停/方向键照亮来源节点：沿用 externalHighlightShellClass('hover') 的中性 ink 描边约定（10-10「蓝色描边都删掉」，门岗白名单为 0）。
        'generation-canvas-react-flow__node-shell data-[mention-hover-highlight]:rounded-nomi data-[mention-hover-highlight]:[box-shadow:0_0_0_1.5px_var(--nomi-ink),var(--nomi-shadow-lg)]',
        pickable === true && 'cursor-pointer rounded-nomi ring-1 ring-nomi-ink-40 ring-offset-2 ring-offset-workbench-bg hover:ring-nomi-ink',
        pickable === false && 'opacity-40 grayscale',
        // 画布外面点名了这张卡（D2 指向元素，2026-10-23）：中性样式，不用强调色描边（10-10「蓝色描边都删掉」）。
        externalHighlightShellClass(data.externalHighlight),
      )}
      data-mention-source={node.id}
      data-pick={pickable === null ? undefined : pickable ? 'eligible' : 'ineligible'}
      data-external-highlight={data.externalHighlight ?? undefined}
      onDragStart={blockImplicitNativeDrag}
      onPointerEnter={!data.readOnly && !groupPort ? hoverChannel.enter : undefined}
      onPointerLeave={!data.readOnly && !groupPort ? hoverChannel.leave : undefined}
      // 卡面与自己把手的上下层由把手档位派生（见 generationCanvasReactFlow.css 的同名选择器）：
      // 磁吸档开阔处卡面抬到带子之上，紧邻骑边（data-placement="straddle"）与悬停档把手压在卡面上。
      data-connection-affordance={connectionAffordance}
      style={{
        width: size.width,
        height: size.height,
        pointerEvents: groupPort ? 'none' : undefined,
        ...selectionOutline(outlineZoom, { halo: !data.externalHighlight }),
        '--generation-flow-node-height': `${size.height}px`,
      } as React.CSSProperties & Record<'--generation-flow-node-height', string>}
      aria-hidden={groupPort || undefined}
    >
      {/* 缩放把手只给「唯一选中」的那张卡：多选时每张卡各挂 8 个把手（全选 180 张 = 1440 个），每个都被浏览器
          提成一个合成层（实测 1137 层，拖动时每帧 Layerize 约 55ms）；多选时拖一张卡的角也只会缩那一张，不是用户要的。 */}
      <NodeResizer
        isVisible={data.primarySelection && !data.readOnly && CARD_FIXED_WIDTH[resolveNodeRenderKind(node) ?? ''] === undefined}
        keepAspectRatio={keepMediaAspect}
        minWidth={bounds.minWidth}
        minHeight={bounds.minHeight}
        maxWidth={bounds.maxWidth}
        maxHeight={bounds.maxHeight}
        lineStyle={{ borderColor: 'transparent' }}
        handleStyle={{
          width: 16,
          height: 16,
          border: 0,
          borderRadius: 0,
          background: 'transparent',
          boxShadow: 'none',
        }}
        onResizeStart={(_event, geometry) => { resizeOrigin.current = { ...geometry } }}
        onResize={(event, geometry) => {
          if (!resizeOrigin.current) return
          if (!resizeLease.current) resizeLease.current = beginCanvasDragging(event.sourceEvent.target as Element | undefined, CANVAS_DRAGGING_OWNER.node, {
            onCancel: () => { resizeOrigin.current = null; resizeLease.current = null; setResizePreview(null) },
          })
          setResizePreview({ width: geometry.width, height: geometry.height })
        }}
        onResizeEnd={(_event, geometry) => {
          resizeLease.current?.release()
          resizeLease.current = null
          const origin = resizeOrigin.current
          resizeOrigin.current = null
          setResizePreview(null)
          if (!origin || (origin.x === geometry.x && origin.y === geometry.y && origin.width === geometry.width && origin.height === geometry.height)) return
          const latest = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === node.id)
          if (!latest) return
          const editingWhiteboard = useWhiteboardSession.getState().nodeId === node.id
          if (!editingWhiteboard) captureHistory()
          updateNode(node.id, {
            position: { x: geometry.x, y: geometry.y },
            size: { width: geometry.width, height: geometry.height },
            meta: { ...latest.meta, userResized: true, previewHeight: geometry.height },
          }, editingWhiteboard ? { history: false, origin: 'runtime' } : { history: false })
        }}
      />
      {!data.readOnly ? (
        <>
          <GenerationFlowConnectionHandle nodeId={node.id} activeHandleId={activeHandleId} side="left" type="target" affordance="hidden" active={isPendingConnectionTarget} label={targetConnectionLabel} />
          <GenerationFlowConnectionHandle nodeId={node.id} activeHandleId={activeHandleId} side="right" type="target" affordance="hidden" active={isPendingConnectionTarget} label={targetConnectionLabel} />
        </>
      ) : (
        <>
          <ReadOnlyEdgeAnchorHandle id={FLOW_TARGET_LEFT} type="target" position={Position.Left} />
          <ReadOnlyEdgeAnchorHandle id={FLOW_TARGET_RIGHT} type="target" position={Position.Right} />
        </>
      )}
      {!groupPort ? (
        <GenerationFlowNodeScope>
          <NodeEmptyStateProvider engaged={primarySelection} readOnly={data.readOnly}>
          <CanvasNodeBodyBoundary node={node} readOnly={data.readOnly} fullContent={fullContent}>
          {fullContent ? (
            // 节点渲染器按种类懒加载（renderRegistry 的 React.lazy）。第一次建某种节点时 chunk 还没到，
            // 若没有就近的 Suspense 边界，React 会把最近那层（NomiStudioApp 包住整个画布的那个）
            // 已提交的内容整体 display:none 直到 chunk 到达：画布闪黑一帧，而且 React Flow 缓存的
            // pane extent 在那一帧被 ResizeObserver 记成 0×0，接下来任何一次 d3 过渡都算出 NaN 视口。
            // 就地兜底成轻量卡（同尺寸壳），让「加载中」只影响这一张卡。
            <React.Suspense
              fallback={
                <LightweightGenerationNode
                  node={node}
                  appear={data.appear}
                  selected={selected}
                  readOnly={data.readOnly}
                  loading
                />
              }
            >
              <NodeComponent
                node={node}
                selected={selected}
                isMultiSelectActive={isMultiSelectActive}
                readOnly={data.readOnly}
                // 节点只需要知道「定位后在闪」（定预览优先级）；悬停样子画在外壳上，不进卡面。
                focusFlash={data.externalHighlight === 'flash'}
                appear={data.appear}
                host={pluginHost}
              />
            </React.Suspense>
          ) : (
            <LightweightGenerationNode
              node={node}
              appear={data.appear}
              selected={selected}
              readOnly={data.readOnly}
            />
          )}
          </CanvasNodeBodyBoundary>
          </NodeEmptyStateProvider>
        </GenerationFlowNodeScope>
      ) : null}
      {!data.readOnly ? (
        <>
          <GenerationFlowConnectionHandle nodeId={node.id} activeHandleId={activeHandleId} side="left" type="source" affordance={leftAffordance} active={isPendingConnectionSource} label={startConnectionLabel} hoverChannel={hoverChannel} />
          <GenerationFlowConnectionHandle nodeId={node.id} activeHandleId={activeHandleId} side="right" type="source" affordance={rightAffordance} active={isPendingConnectionSource} label={startConnectionLabel} hoverChannel={hoverChannel} />
        </>
      ) : (
        <>
          <ReadOnlyEdgeAnchorHandle id={FLOW_SOURCE_LEFT} type="source" position={Position.Left} />
          <ReadOnlyEdgeAnchorHandle id={FLOW_SOURCE_RIGHT} type="source" position={Position.Right} />
        </>
      )}
    </div>
  )
}

/**
 * 连线「×」（断开）的壳：落在贝塞尔中点 + 恒定屏幕尺寸。
 *
 * 连线只表达「谁连到谁」；它的用途（首帧 / 尾帧 / 参考）由目标节点自己的参考槽显示和设置（2026-10-08 用户：
 * 「删掉连线中间的标签吗，没有作用」），所以这里只剩一个断开的小按钮。
 *
 * **尺寸**：`EdgeLabelRenderer` 把内容 portal 进 `.react-flow__edgelabel-renderer`，
 * 那个容器在 `.react-flow__viewport` 里面，**跟着视口一起缩放**——固定尺寸于是
 * 缩到 30% 小得看不清、放到 300% 大得离谱。这里用 `edgeLabelTransform` 反缩放回恒定屏幕尺寸。
 *
 * 订阅收在这一层（而不是提到 `GenerationFlowEdgeView`）是刻意的：
 * 「×」只给选中或悬停的那一条边画，缩放时因此只重渲它，不惊动整张图的边。
 */
function EdgeDisconnectLayer({ id, labelX, labelY, onPointerEnter, onPointerLeave, children }: {
  id: string
  labelX: number
  labelY: number
  onPointerEnter: () => void
  onPointerLeave: () => void
  children: React.ReactNode
}): JSX.Element {
  const zoom = useCanvasLiveZoom()
  return (
    <EdgeLabelRenderer>
      <div
        className="generation-canvas-v2__edge-control absolute z-10 pointer-events-auto"
        style={{ transform: edgeLabelTransform(labelX, labelY, zoom) }}
        data-edge-id={id}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
      >
        {children}
      </div>
    </EdgeLabelRenderer>
  )
}

function GenerationFlowEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected }: EdgeProps<GenerationFlowEdge>): JSX.Element {
  const { t } = useTranslation()
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const edge = data?.generationEdge
  const readOnly = Boolean(data?.readOnly)
  const [hovered, setHovered] = React.useState(false)
  const leaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const source = data?.sourceNode
  const target = data?.targetNode
  const incident = Boolean(data?.incident)
  const mode = edge?.mode || 'reference'
  const sourceLabel = source?.title || edge?.source || ''
  const targetLabel = target?.title || edge?.target || ''
  // 无障碍标签等文案按它们真正依赖的值缓存，拖动时每帧重渲不重新解析（2026-10-06 L-perf）。
  const selectLabel = React.useMemo(
    () => t('generationCommon.canvas.edge.select', { source: sourceLabel, target: targetLabel }),
    [sourceLabel, t, targetLabel],
  )
  const disconnectLabel = data?.aggregateDirection
    ? t('generationCommon.canvas.group.disconnectAggregate')
    : t('generationCommon.canvas.edge.disconnect', { source: sourceLabel, target: targetLabel })
  // 悬停从线移到「×」要穿过一小段空隙：离开延迟一拍再收，「×」自己也算悬停。
  const enter = React.useCallback(() => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current)
    leaveTimer.current = null
    setHovered(true)
  }, [])
  const leave = React.useCallback(() => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => setHovered(false), 160)
  }, [])
  React.useEffect(() => () => { if (leaveTimer.current) clearTimeout(leaveTimer.current) }, [])
  const showDisconnect = !readOnly && Boolean(edge) && (Boolean(selected) || hovered)

  return (
    <g
      className="generation-canvas-v2__edge"
      data-mode={mode}
      data-edge-id={id}
      data-aggregate-group={data?.aggregateGroupId}
      // 编组聚合线的关系只用不可见的方式表达（连线中点不挂任何字）：这两个属性给走查 / 辅助技术读，「×」的 aria-label 说「断开整条编组连接」。
      data-aggregate-direction={data?.aggregateDirection}
      data-active={selected ? 'true' : undefined}
      data-hovered={hovered && !readOnly ? 'true' : undefined}
      data-incident={incident ? 'true' : undefined}
    >
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={30}
        className="generation-canvas-v2__edge-path"
      />
      {!readOnly ? (
        <path
          className="generation-canvas-v2__edge-hit"
          d={path}
          fill="none"
          stroke="rgba(18, 24, 38, 0.001)"
          strokeWidth={30}
          role="button"
          tabIndex={0}
          aria-label={selectLabel}
          onPointerEnter={enter}
          onPointerLeave={leave}
          onPointerDown={(event) => event.stopPropagation()}
          // 点线 = 选中（React Flow 的 onEdgeClick 接住并高亮），不弹任何菜单。
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            event.currentTarget.dispatchEvent(new MouseEvent('click', { bubbles: true }))
          }}
        />
      ) : null}
      <circle className="generation-canvas-v2__edge-dot" cx={targetX} cy={targetY} r={3.2} />
      {showDisconnect ? (
        <EdgeDisconnectLayer id={id} labelX={labelX} labelY={labelY} onPointerEnter={enter} onPointerLeave={leave}>
          {/* Claude Design 拍板稿 Edges：22px 圆形 × （纸白底、1px 描边 + 轻阴影、灰 12px 图标），悬停变深。 */}
          <WorkbenchIconButton
            size="sm"
            className="size-[22px] rounded-full bg-nomi-paper text-nomi-ink-60 shadow-nomi-sm ring-1 ring-inset ring-nomi-line hover:bg-nomi-paper hover:text-nomi-ink [&>svg]:size-3"
            data-edge-disconnect=""
            icon={<IconX size={12} stroke={2} aria-hidden="true" />}
            label={disconnectLabel}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              if (edge) disconnectByHand([edge.id])
            }}
          />
        </EdgeDisconnectLayer>
      ) : null}
    </g>
  )
}

function GuardedGenerationFlowNode(props: NodeProps<GenerationFlowNode>): JSX.Element {
  return (
    <CanvasNodeOuterBoundary nodeProps={props}>
      <GenerationFlowNodeView {...props} />
    </CanvasNodeOuterBoundary>
  )
}

export const nodeTypes = { generation: React.memo(GuardedGenerationFlowNode, sameGenerationFlowNodeRender) }
export const edgeTypes = { generation: React.memo(GenerationFlowEdgeView, sameGenerationFlowEdgeRender) }
