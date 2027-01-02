import { CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM } from '../model/canvasFitBounds'
import { CanvasBatchConnectionLine } from './CanvasBatchConnectionLine'
import React, { type JSX } from 'react'
import {
  ReactFlow,
  SelectionMode,
  ViewportPortal,
  useViewportStore,
  type OnConnect,
  type OnConnectEnd,
  type OnConnectStart,
  type OnEdgesDelete,
  type OnNodeDrag,
  type OnNodesChange,
  type Viewport,
  useReactFlow,
} from '@xyflow/react'
import { useCanvasChromeOcclusionController } from '../components/useCanvasChromeOcclusion'
import { useCanvasGestureScheme } from '../../../utils/canvasGesturePreference'
import { canvasWheelGestureProps } from './canvasViewportGestureProps'
import { CanvasSelectionToolbar } from '../components/CanvasSelectionToolbar'
import { CanvasGroupProjectionLayer, type CanvasGroupToolbarHostProps } from '../components/CanvasGroupProjectionLayer'
import type { CanvasGroupBox } from '../components/GroupFrame'
import type { CollapsedGroupCardProjection } from '../model/canvasCardStackModel'
import type { CanvasFrameInteraction } from '../components/GroupFrame'
import type { CanvasFrameRect } from '../model/canvasFrameBounds'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import { getSelectedBounds } from '../components/generationCanvasGeometry'
import { useGenerationPageLayerActive } from '../../generation/pageLayerContext'
import type { CanvasGroupToolbarModel } from '../components/CanvasGroupToolbar'
import type { GenerationFlowEdge, GenerationFlowNode } from './generationCanvasReactFlowAdapter'
import type { GraphViewport } from '../../workbenchStore'
import { canvasViewportFromFlow, isFiniteFlowViewport } from './generationCanvasReactFlowAdapter'
import { selectFlowZoom } from './canvasViewportScale'
import { edgeTypes, nodeTypes } from './GenerationCanvasReactFlowNodes'
import { expandSelectionBoundsToOwningFrame, resolveSelectionToolbarPlacement } from './selectionToolbarPlacement'
import { useCanvasBottomDockRects } from './useCanvasBottomDockRects'
import { CANVAS_DRAGGING_OWNER, beginCanvasDragging, type CanvasDragLease } from '../components/canvasDraggingFlag'
import { syncCanvasNodeProjection } from './canvasNodeProjectionSync'
import { ProjectOpenFlowProbe } from '../../project/projectOpenFlowProbe'
import { CanvasPickModeDim } from '../components/CanvasPickModeLayer'
import { CANVAS_LAYER_CSS_VARS } from './canvasLayerOrder'
import { reportCanvasKernelError, useCanvasKernelAriaLabels } from './canvasKernelProps'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { stopPointing, usePointing } from '../../ai/pointer/pointedThings'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { selectSelectedContactSheetCount } from '../components/useCanvasGroupActions'
import { useGenerationCanvasReactFlowProjection, type CanvasFlowProjectionInput } from './useGenerationCanvasReactFlowProjection'

// 内核自己接的键只在画布在台前时开着：它挂在 document 上、藏起来照样拦默认动作（剪辑页按空格曾因此放不了）。
// 在台前时空格平移、⌘ 缩放用内核默认值；删除键恒关（deleteKeyCode），归画布自己那套。
const OFF_STAGE_KERNEL_KEYS = { selectionKeyCode: null, multiSelectionKeyCode: null, panActivationKeyCode: null, zoomActivationKeyCode: null }

// 「指一处」按下时，画布上只有卡接手（每张卡外壳上的 PointedOnCanvasCard）。分组框、折叠的编组卡、连线都让开：
// 按在它们上面就是按在空白处，拖是平移、点是退出，不选中也不搬动任何东西。
const POINTING_CLASS_NAME = String.raw`[&_:is([data-group-id],.react-flow\_\_edge,.generation-canvas-v2\_\_edge-control)]:!pointer-events-none [&_:is([data-group-id],.react-flow\_\_edge,.generation-canvas-v2\_\_edge-control)_*]:!pointer-events-none`

type GenerationCanvasReactFlowViewportProps = {
  /** 投影的结构输入（不含选区）：选区在这一层自己订阅，画布壳不因选中重渲。 */
  projection: CanvasFlowProjectionInput
  /** 本分类的节点（选区外接框用）。 */
  categoryNodes: readonly GenerationCanvasNode[]
  /** 回写给壳：最近一次投影出来的节点（壳的拖动 / 取消回调在事件里读它，不靠订阅）。 */
  projectedFlowNodesRef: React.MutableRefObject<GenerationFlowNode[]>
  viewport: Viewport
  stageSize: { width: number; height: number }
  readOnly: boolean
  onNodesChange: OnNodesChange<GenerationFlowNode>
  onNodeDragStart: OnNodeDrag<GenerationFlowNode>
  onNodeDrag: OnNodeDrag<GenerationFlowNode>
  onNodeDragStop: OnNodeDrag<GenerationFlowNode>
  onSelectionEnd: () => void
  onEdgeClick: (event: React.MouseEvent, edge: GenerationFlowEdge) => void
  onEdgesDelete: OnEdgesDelete<GenerationFlowEdge>
  onNodeContextMenu: (event: React.MouseEvent, node: GenerationFlowNode) => void
  onPaneContextMenu: (event: MouseEvent | React.MouseEvent) => void
  onPaneClick: () => void
  onConnect: OnConnect
  onConnectStart: OnConnectStart
  onConnectEnd: OnConnectEnd
  canvasPointerStartRef: React.MutableRefObject<{ x: number; y: number } | null>
  canvasPanMovedRef: React.MutableRefObject<boolean>
  hostRef: React.RefObject<HTMLDivElement | null>
  onViewportFrame?: (viewport: Viewport) => void
  onViewportSettled: (viewport: Viewport) => void
  activeCategoryId: string
  rememberCategoryViewport: (categoryId: string, viewport: GraphViewport) => void
  healViewport: (broken: Viewport) => void
  /** 我们自己的视口动画此刻是否在逐帧直写（useReactFlowViewportAnimation）。 */
  isViewportAnimating: () => boolean
  /** 已同步的手动操作或由 store 还原视角产生的回声。 */
  isStoreSyncEcho: (viewport: Viewport) => boolean
  cancelViewportAnimation: () => void
  groupBoxes: readonly CanvasGroupBox[]
  frame?: CanvasFrameInteraction
  frameDrawPreview?: CanvasFrameRect | null
  /** 框工具就绪：这次拖动归画框，声明式地把平移与节点拖动让给它（R29 §6.2）。 */
  frameToolArmed?: boolean
  collapsedGroupCards: readonly CollapsedGroupCardProjection[]
  onGroupFramePointerDown: (
    event: React.PointerEvent<HTMLDivElement>,
    groupId: string,
    options?: { selectMembers?: boolean },
  ) => void
  pendingConnection: boolean
  pendingConnectionSourceKind: 'node' | 'group'
  pendingConnectionSide: ConnectionAnchorSide
  onConnectToGroup: (groupId: string) => void
  onSetGroupCollapsed: (groupId: string, collapsed: boolean) => void
  selectedGroupIds: readonly string[]
  onGroupSelectedNodes: () => void
  onBuildContactSheet: () => void
  onSaveWorkflow: () => void
  onClearSelection: () => void
  isNodeDragging: boolean
  groupToolbar?: CanvasGroupToolbarModel
  groupToolbarHost?: CanvasGroupToolbarHostProps
}

export function CanvasLiveZoomReader({ children }: { children: (zoomPercent: number) => JSX.Element }): JSX.Element {
  const zoomPercent = Math.round(useViewportStore(selectFlowZoom) * 100)
  return children(zoomPercent)
}

function LiveSelectionToolbarHost({
  selectedBounds,
  groupBoxes,
  selectedNodeIds,
  stageSize,
  hostRef,
  contactSheetCount,
  onGroupSelectedNodes,
  onBuildContactSheet,
  onSaveWorkflow,
  onClearSelection,
}: {
  selectedBounds: NonNullable<ReturnType<typeof getSelectedBounds>>
  groupBoxes: readonly CanvasGroupBox[]
  selectedNodeIds: readonly string[]
  stageSize: { width: number; height: number }
  hostRef: React.RefObject<HTMLDivElement | null>
  contactSheetCount: number
  onGroupSelectedNodes: () => void
  onBuildContactSheet: () => void
  onSaveWorkflow: () => void
  onClearSelection: () => void
}): JSX.Element {
  const [x, y, zoom] = useViewportStore((state) => state.transform)
  const bottomDockRects = useCanvasBottomDockRects(hostRef, true)
  const placement = resolveSelectionToolbarPlacement(
    expandSelectionBoundsToOwningFrame(
      selectedBounds,
      groupBoxes.map((box) => ({ top: box.top, nodeIds: box.group.nodeIds })),
      selectedNodeIds,
    ),
    { x, y, zoom },
    stageSize,
    bottomDockRects,
  )
  return (
    <CanvasSelectionToolbar
      selectedCount={selectedNodeIds.length}
      transform={placement.transform}
      maxWidth={placement.maxWidth}
      contactSheetCount={contactSheetCount}
      onGroupSelectedNodes={onGroupSelectedNodes}
      onBuildContactSheet={onBuildContactSheet}
      onSaveWorkflow={onSaveWorkflow}
      onClearSelection={onClearSelection}
    />
  )
}

function CanvasNodeProjectionSync({
  flowNodes,
  isNodeDragging,
}: {
  flowNodes: readonly GenerationFlowNode[]
  isNodeDragging: boolean
}): null {
  const flow = useReactFlow<GenerationFlowNode, GenerationFlowEdge>()
  const previousProjectionRef = React.useRef<readonly GenerationFlowNode[] | null>(null)
  React.useEffect(() => {
    syncCanvasNodeProjection(flow, flowNodes, previousProjectionRef, isNodeDragging)
  }, [flow, flowNodes, isNodeDragging])
  return null
}

export function GenerationCanvasReactFlowViewport({
  projection,
  categoryNodes,
  projectedFlowNodesRef,
  viewport,
  stageSize,
  readOnly,
  onNodesChange,
  onNodeDragStart,
  onNodeDrag,
  onNodeDragStop,
  onSelectionEnd,
  onEdgeClick,
  onEdgesDelete,
  onNodeContextMenu,
  onPaneContextMenu,
  onPaneClick,
  onConnect,
  onConnectStart,
  onConnectEnd,
  canvasPointerStartRef,
  canvasPanMovedRef,
  hostRef,
  onViewportFrame,
  onViewportSettled,
  activeCategoryId,
  rememberCategoryViewport,
  healViewport,
  isViewportAnimating,
  isStoreSyncEcho,
  cancelViewportAnimation,
  groupBoxes,
  frame,
  frameDrawPreview,
  frameToolArmed = false,
  collapsedGroupCards,
  onGroupFramePointerDown,
  pendingConnection,
  pendingConnectionSourceKind,
  pendingConnectionSide,
  onConnectToGroup,
  onSetGroupCollapsed,
  selectedGroupIds,
  onGroupSelectedNodes,
  onBuildContactSheet,
  onSaveWorkflow,
  onClearSelection,
  isNodeDragging,
  groupToolbar,
  groupToolbarHost,
}: GenerationCanvasReactFlowViewportProps): JSX.Element {
  // 选区只在这一层订阅（React Flow 性能指南：别让画布父层订阅会频繁变的状态）：选中一张卡，重渲的是视口层，不是整个画布壳。
  const selectedNodeIds = useGenerationCanvasStore((state) => state.selectedNodeIds)
  const contactSheetCount = useGenerationCanvasStore(selectSelectedContactSheetCount)
  const { flowNodes, flowEdges } = useGenerationCanvasReactFlowProjection({ ...projection, selectedNodeIds })
  React.useLayoutEffect(() => { projectedFlowNodesRef.current = flowNodes }, [flowNodes, projectedFlowNodesRef])
  // 浮条只在多选时出现，外接框也只在那时算。
  const selectedBounds = React.useMemo(
    () => (selectedNodeIds.length > 1 ? getSelectedBounds(categoryNodes, selectedNodeIds) : null),
    [categoryNodes, selectedNodeIds],
  )
  const viewportGestureCategoryRef = React.useRef<string | null>(null)
  const viewportLeaseRef = React.useRef<CanvasDragLease | null>(null)
  React.useEffect(
    () => () => {
      viewportLeaseRef.current?.release()
      viewportLeaseRef.current = null
      canvasPanMovedRef.current = false
    },
    [activeCategoryId, canvasPanMovedRef, readOnly],
  )
  // 「画布手势」设置（#832）订阅式读：设置页改完，这块画布当场换语义，不用重开。
  // 翻译成内核开关的那一步住在 canvasViewportGestureProps（真值表仍归 resolveWheelIntent）。
  const wheelGestures = canvasWheelGestureProps(useCanvasGestureScheme())
  const occlusion = useCanvasChromeOcclusionController()
  const kernelAriaLabels = useCanvasKernelAriaLabels()
  const onStage = useGenerationPageLayerActive()
  const pointing = usePointing((state) => state.pointing)
  return (
    <ReactFlow
          style={CANVAS_LAYER_CSS_VARS}
          className={pointing ? POINTING_CLASS_NAME : undefined}
          // 内核报错进渲染层日志主人、读屏文案跟界面语言走（canvasKernelProps.ts）。
          // 光暗不传 forceColorMode：13.1.0 内核按 <html data-theme> 跟随主题主人 applyNomiColorScheme（登记 upstream-default）。
          onError={reportCanvasKernelError}
          ariaLabelConfig={kernelAriaLabels}
          defaultNodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultViewport={viewport}
      minZoom={CANVAS_MIN_ZOOM}
      maxZoom={CANVAS_MAX_ZOOM}
      // 框工具就绪期间把这两颗开关关掉，内核**知道**这次拖动不归它——而不是我们在
      // capture 阶段偷它的 pointerdown（R29 §6.2：偷法在框架改事件绑定阶段时会静默失效）。
      // 空格 / 中键 / 右键平移不走 panOnDrag，由 useGenerationCanvasReactFlowPointer 的
      // 辅助平移接管，所以就绪期间画布并没有被这颗工具锁死。
      nodesDraggable={!readOnly && !frameToolArmed && !pointing}
      nodesConnectable={!readOnly}
      elementsSelectable={!readOnly && !pointing}
      elevateNodesOnSelect={false}
      panOnDrag={frameToolArmed ? false : [0, 1]}
      autoPanOnConnect={false}
      connectOnClick={false}
      selectionKeyCode="Shift"
      multiSelectionKeyCode="Shift"
      {...(onStage ? null : OFF_STAGE_KERNEL_KEYS)}
      // 扫到就算选中（2026-06-14 §B2 拍板的 AABB 相交语义）。内核默认是 Full＝必须整张卡
      // 落进框里，用户得把框拉得比卡还大——迁移时漏传这颗，走查还被改写去迁就它。
      selectionMode={SelectionMode.Partial}
      // 旧画布没有「双击空白」这个手势；内核默认 true，误触就突然放大一档。
      zoomOnDoubleClick={false}
      // 滚轮语义二选一（#832）。⌘/Ctrl+滚轮、捏合、Shift+滚轮横向平移都由内核自己兜，
      // 见 canvasViewportGestureProps 的头注释（带 @xyflow/system 的 file:line）。
      zoomOnScroll={wheelGestures.zoomOnScroll}
      panOnScroll={wheelGestures.panOnScroll}
      panOnScrollMode={wheelGestures.panOnScrollMode}
      panOnScrollSpeed={wheelGestures.panOnScrollSpeed}
      noPanClassName="generation-canvas-react-flow__no-pan"
      onlyRenderVisibleElements
      deleteKeyCode={null}
      fitView={false}
      onNodesChange={onNodesChange}
      onNodeDragStart={(event, draggedNode, draggedNodes) => {
        occlusion?.beginPause('node-drag')
        onNodeDragStart(event, draggedNode, draggedNodes)
      }}
      onNodeDrag={onNodeDrag}
      onNodeDragStop={(event, draggedNode, draggedNodes) => {
        occlusion?.endPause('node-drag')
        onNodeDragStop(event, draggedNode, draggedNodes)
      }}
      onSelectionEnd={onSelectionEnd}
      onEdgeClick={onEdgeClick}
      onEdgesDelete={onEdgesDelete}
      onNodeContextMenu={onNodeContextMenu}
      onPaneContextMenu={onPaneContextMenu}
      onPaneClick={() => {
        // 点空白 = 不指了；拖着画布走的那一下不算点。
        if (!canvasPanMovedRef.current) stopPointing()
        onPaneClick()
      }}
      connectionLineComponent={CanvasBatchConnectionLine}
      onConnect={onConnect}
      onConnectStart={onConnectStart}
      onConnectEnd={onConnectEnd}
      onMoveStart={(event) => {
        // 用户自己开始拖 / 滚 / 捏（有来源事件）时，一段还在飞的定位动画必须立刻让位——否则它下一帧把视口盖回去，
        // 手感是「画布在跟我抢」。我们自己逐帧直写的那几帧没有来源事件，不走这里。
        if (event) {
          cancelViewportAnimation()
          occlusion?.beginPause('reactflow-move')
        }
        viewportGestureCategoryRef.current = activeCategoryId
        if (!canvasPointerStartRef.current) canvasPanMovedRef.current = false
      }}
      onMove={(_event, nextViewport) => {
        onViewportFrame?.(nextViewport)
        if (!canvasPanMovedRef.current) return
        viewportLeaseRef.current ??= beginCanvasDragging(hostRef.current, CANVAS_DRAGGING_OWNER.reactFlowViewport, {
          onCancel: () => {
            viewportLeaseRef.current = null
            canvasPanMovedRef.current = false
          },
        })
      }}
      onMoveEnd={(event, nextViewport) => {
        viewportLeaseRef.current?.release()
        viewportLeaseRef.current = null
        canvasPanMovedRef.current = false
        occlusion?.endPause('reactflow-move')
        if (!isFiniteFlowViewport(nextViewport)) {
          healViewport(nextViewport)
          return
        }
        if (!event && isViewportAnimating()) return
        if (isStoreSyncEcho(nextViewport) && !event) {
          viewportGestureCategoryRef.current = null
          return
        }
        onViewportSettled(nextViewport)
        // 记到**这次手势开始时那个分类**头上：被中断、或收尾正好落在切分类之后，都不许写到别人账上。
        const settled = canvasViewportFromFlow(nextViewport)
        rememberCategoryViewport(
          viewportGestureCategoryRef.current ?? activeCategoryId,
          // 手动命令已在发起或动画结束时记过。剩下的无来源移动（如开场适应）仅供本次会话使用。
          event ? settled : { ...settled, automatic: true },
        )
        viewportGestureCategoryRef.current = null
      }}
      proOptions={{ hideAttribution: true }}
    >
      <CanvasNodeProjectionSync flowNodes={flowNodes} isNodeDragging={isNodeDragging} />
      <ProjectOpenFlowProbe />
      <CanvasPickModeDim />
      <ViewportPortal>
        <CanvasGroupProjectionLayer
          boxes={groupBoxes}
          frame={frame}
          drawPreview={frameDrawPreview}
          cards={collapsedGroupCards}
          readOnly={readOnly}
          onPointerDown={onGroupFramePointerDown}
          pendingConnection={pendingConnection}
          pendingConnectionSourceKind={pendingConnectionSourceKind}
          pendingConnectionSide={pendingConnectionSide}
          onConnectToGroup={onConnectToGroup}
          onSetCollapsed={onSetGroupCollapsed}
          toolbar={groupToolbar}
          toolbarHost={groupToolbarHost}
        />
      </ViewportPortal>
      {selectedBounds && selectedNodeIds.length > 1 && selectedGroupIds.length === 0 && !readOnly ? (
        <LiveSelectionToolbarHost
          selectedBounds={selectedBounds}
          groupBoxes={groupBoxes}
          selectedNodeIds={selectedNodeIds}
          stageSize={stageSize}
          hostRef={hostRef}
          contactSheetCount={contactSheetCount}
          onGroupSelectedNodes={onGroupSelectedNodes}
          onBuildContactSheet={onBuildContactSheet}
          onSaveWorkflow={onSaveWorkflow}
          onClearSelection={onClearSelection}
        />
      ) : null}
    </ReactFlow>
  )
}
