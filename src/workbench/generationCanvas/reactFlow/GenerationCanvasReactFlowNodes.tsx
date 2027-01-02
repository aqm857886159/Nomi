import { beginCanvasDragging, CANVAS_DRAGGING_OWNER, type CanvasDragLease } from '../components/canvasDraggingFlag'
import { PointedOnCanvasCard } from '../../ai/pointer/PointedOnCard'
import { usePointing } from '../../ai/pointer/pointedThings'
import { useWhiteboardSession } from '../nodes/whiteboard/whiteboardSession'
import { isCardRenderKind, resolveNodeRenderKind } from '../nodes/resolveRenderKind'
import React, { type JSX } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  NodeResizer,
  Position,
  getBezierPath,
  useConnectionStore,
  useOptionsStore,
  useViewportStore,
  type EdgeProps,
  type NodeProps,
} from '@xyflow/react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design'
import { selectionOutline, selectFlowZoom } from './canvasViewportScale'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { disconnectEdgesWithUndoToast } from '../store/canvasAutoReference'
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
} from './generationFlowNodeContext'
import { useNodeOutsideRowsHidden } from '../nodes/nodeOutsideRows'
import { useCanvasPickNodeState } from '../store/canvasPickMode'
import { readGroupPort } from '../model/groupPort'
import { sameGenerationFlowEdgeRender, sameGenerationFlowNodeRender } from '../nodes/flowNodeRenderGate'
import { resolveGenerationFlowConnectionAffordance } from './generationCanvasReactFlowVisualContract'
import { edgeLabelTransform, useCanvasLiveZoom } from './canvasViewportScale'
import { CanvasNodeBodyBoundary, CanvasNodeOuterBoundary, ReadOnlyEdgeAnchorHandle } from './CanvasNodeErrorBoundary'
import { GenerationFlowConnectionHandle } from './GenerationFlowConnectionHandle'
import type { CanvasPluginNodeState } from '../plugins/canvasPluginTypes'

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
  const ownedByGroupPort = Boolean(data.ownedByGroupPort)
  // 「指一处」按下时卡只接圈和点：连线的「+」和缩放把手都收起来。
  const pointing = usePointing((state) => state.pointing)
  const affordance = (side: 'left' | 'right') => pointing ? 'hidden' : resolveGenerationFlowConnectionAffordance(node, side, primarySelection, pendingConnectionSourceId, ownedByGroupPort)
  const leftAffordance = affordance('left')
  const rightAffordance = affordance('right')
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
        // 多选时每张卡已有深色外框。给正在指向的那一张加浅色内框，缩远仍可分辨。
        selected && data.externalHighlight === 'hover' && 'after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-nomi after:border-4 after:border-nomi-paper',
      )}
      data-mention-source={node.id}
      data-hover-node-id={!data.readOnly && !groupPort ? node.id : undefined}
      data-pick={pickable === null ? undefined : pickable ? 'eligible' : 'ineligible'}
      data-external-highlight={data.externalHighlight ?? undefined}
      onDragStart={blockImplicitNativeDrag}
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
        isVisible={data.primarySelection && !data.readOnly && !pointing && CARD_FIXED_WIDTH[resolveNodeRenderKind(node) ?? ''] === undefined}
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
      {groupPort || data.readOnly || whiteboardOpen ? null : <PointedOnCanvasCard node={node} height={size.height} />}
      {!data.readOnly ? (
        <>
          <GenerationFlowConnectionHandle nodeId={node.id} activeHandleId={activeHandleId} side="left" type="source" affordance={leftAffordance} active={isPendingConnectionSource} label={startConnectionLabel} />
          <GenerationFlowConnectionHandle nodeId={node.id} activeHandleId={activeHandleId} side="right" type="source" affordance={rightAffordance} active={isPendingConnectionSource} label={startConnectionLabel} />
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
          {/* Claude Design 拍板稿 Edges：22px 圆形 × （纸白底、1px 描边 + 轻阴影、灰 12px 图标），悬停变深；上移离开连线正中避免点线手快双击误断。 */}
          <WorkbenchIconButton
            size="sm"
            className="size-[22px] -translate-y-4 rounded-full bg-nomi-paper text-nomi-ink-60 shadow-nomi-sm ring-1 ring-inset ring-nomi-line hover:bg-nomi-paper hover:text-nomi-ink [&>svg]:size-3"
            data-edge-disconnect=""
            icon={<IconX size={12} stroke={2} aria-hidden="true" />}
            label={disconnectLabel}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              if (event.detail > 1 || !edge) return
              disconnectEdgesWithUndoToast([edge.id])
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
