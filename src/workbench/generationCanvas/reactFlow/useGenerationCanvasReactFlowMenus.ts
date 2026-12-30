import { canvasLayerMayHandleInput, canvasWindowInput } from '../../shortcutSurface'
import { useModalEscapeHandler } from '../../../design/modalInputLayer'
import React from 'react'
import type { OnConnectEnd, OnConnectStart } from '@xyflow/react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import type { useCanvasFrameActions } from '../components/useCanvasFrameActions'
import type { NodeContextMenuAction } from '../components/NodeContextMenu'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { completeNodeConnection } from '../nodes/completeNodeConnection'
import type { ConnectionCreateVerdict } from '../agent/referenceEdgeCapability'
import type { NodeDeriveKind } from '../quickActions/nodeDeriveMenuModel'
import { connectionMenuVerdicts, resolveRingMenuPlacement, type ConnectionMenuStart } from '../quickActions/connectionMenuModel'
import { addInputAcceptedAssets } from '../quickActions/nodeDeriveMenuModel'
import { pickCanvasInputFor } from '../quickActions/nodeInputActions'
import {
  useCanvasContextNodeMenu,
  type CanvasContextNodeMenu,
} from '../components/useCanvasContextNodeMenu'
import { buildCanvasMenuActions } from '../components/useCanvasMenuActions'
import { isCanvasMenuTarget } from '../components/canvasPointerGestureModel'
import { resolveCanvasDropTargetFromDom } from './canvasConnectionDropTarget'
import { withProjectAction } from '../../project/projectCanvasReadSurface'

type ConnectionSide = 'left' | 'right'

export type CanvasConnectionCreateMenu = {
  sourceNodeId: string
  sourceSide: ConnectionSide
  canvasX: number
  canvasY: number
  /** 这条线接出每一类节点的判定（接不上的带原因，菜单里灰掉；至少一类接得上才会开菜单）。 */
  verdicts: ConnectionCreateVerdict<NodeDeriveKind>[]
  /** 松手 / 点「+」那一下的视口坐标（菜单走 `WorkbenchMenu`，按视口定位）。 */
  clientX: number
  clientY: number
  /** true = 拖线松手（新卡落在松手点）；false = 点「+」出的菜单（新卡落在卡旁边，由 addNode 避让）。 */
  exactPosition: boolean
  /** 线从一张卡起，还是从编组的「+」起（model/groupPort.ts）——新建节点后按哪种起点接上。 */
  sourceKind: 'node' | 'group'
}

type ConnectionStart = ConnectionMenuStart

/** 左「+」「从素材库添加…」打开的素材选择器：接进哪张卡、锚在哪、只列这张卡收得下的种类。 */
export type CanvasAssetInputPicker = { targetNodeId: string; /** 打开选择器那一刻签发的原项目（动作起点签发，不是显示时现读当前项目）。 */ projectId: string | null; clientX: number; clientY: number; accept: ('image' | 'video' | 'audio')[] }

type UseGenerationCanvasReactFlowMenusArgs = {
  readOnly: boolean
  hostRef: React.RefObject<HTMLDivElement | null>
  offsetRef: React.MutableRefObject<{ x: number; y: number }>
  zoomRef: React.MutableRefObject<number>
  activeCategoryId: string
  pendingConnectionSourceId: string | null
  nodeById: Map<string, GenerationCanvasNode>
  visibleGroups: readonly { id: string }[]
  getCanvasPointFromClientPoint: (clientX: number, clientY: number) => { x: number; y: number }
  handleConnectToGroup: (groupId: string) => void
  clearSelection: () => void
  cancelConnection: () => void
  addNode: (input: {
    kind: GenerationNodeKind
    position: { x: number; y: number }
    categoryId: string
    exactPosition?: boolean
    select?: boolean
  }) => { id: string }
  startConnection: (nodeId: string, side: ConnectionSide) => void
  copySelectedNodes: () => void
  cutSelectedNodes: () => void
  pasteAtClientPoint: (client: { x: number; y: number }) => void
  groupSelectedNodes: () => void
  deleteSelectedNodes: () => void
  /** 画布指针层（useGenerationCanvasReactFlowPointer）的原始回调，菜单层在它们之前插一脚。 */
  handleCanvasPointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => void
  handleCanvasPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  handleCanvasPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void
  handleCanvasPointerEnd: (event?: React.PointerEvent<HTMLDivElement>) => void
  shouldSuppressContextMenu: () => boolean
  /** 右键落在框体上时改开框菜单（与头部 ⋯ 同一份）；由 useCanvasFrameActions 拥有那份状态。 */
  frameActions?: Pick<ReturnType<typeof useCanvasFrameActions>, 'openFrameMenu' | 'frameMenu'>
  /**
   * 框工具就绪时的画框手势（**冒泡阶段**）；返回 true = 这次 pointerdown 归画框，
   * 画布自己的平移记账就不必再记。就绪期间 React Flow 已被 `panOnDrag={false}` 停用，
   * 所以这里既不需要 capture 阶段，也不需要 stopPropagation（R29 §6.2）。
   */
  onFrameToolPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => boolean
}

/**
 * 画布「弹菜单」这一层：右键菜单（空白 / 节点）与起线落空后的「连线创建」菜单，
 * 连同它们各自的开合时机——stage 指针链、Escape/外部点击关闭、连线 drop 落点解析。
 *
 * 抽出来的是结构不是行为（R9：宿主 GenerationCanvasReactFlow.tsx 已顶到 800 行门岗）：
 * 这两个菜单共享同一批开合条件（同一次 pointerdown 只能开一个、Escape 与外部点击一起关、
 * pendingConnection 消失时创建菜单必须跟着关），放在一起才有单一 owner；散在宿主里时
 * 它们的状态、effect 与落点解析被别的关注点隔开，改一个很容易漏掉另一个。
 */
export function useGenerationCanvasReactFlowMenus({
  readOnly,
  hostRef,
  offsetRef,
  zoomRef,
  activeCategoryId,
  pendingConnectionSourceId,
  nodeById,
  visibleGroups,
  getCanvasPointFromClientPoint,
  handleConnectToGroup,
  clearSelection,
  cancelConnection,
  addNode,
  startConnection,
  copySelectedNodes,
  cutSelectedNodes,
  pasteAtClientPoint,
  groupSelectedNodes,
  deleteSelectedNodes,
  handleCanvasPointerDownCapture,
  handleCanvasPointerDown,
  handleCanvasPointerMove,
  handleCanvasPointerEnd,
  shouldSuppressContextMenu,
  frameActions,
  onFrameToolPointerDown,
}: UseGenerationCanvasReactFlowMenusArgs): {
  contextNodeMenu: CanvasContextNodeMenu | null
  closeContextNodeMenu: () => void
  connectionCreateMenu: CanvasConnectionCreateMenu | null
  closeConnectionCreateMenu: () => void
  handleStageContextMenu: (event: React.MouseEvent<HTMLDivElement>) => void
  handleFlowContextMenu: (event: MouseEvent | React.MouseEvent) => void
  handleStagePointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => void
  handleStagePointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  handleStagePointerMove: (event: React.PointerEvent<HTMLDivElement>) => void
  handleStagePointerEnd: (event: React.PointerEvent<HTMLDivElement>) => void
  handleConnectStart: OnConnectStart
  handleConnectEnd: OnConnectEnd
  handleConnectToGroupFromFlow: (groupId: string) => void
  handleAddContextNode: (kind: GenerationNodeKind) => void
  handleImportContextFiles: (files: File[]) => void
  handleNodeContextAction: (action: NodeContextMenuAction) => void
  handleAddConnectedNode: (kind: GenerationNodeKind) => void
  openAddNodeMenuAt: (clientX: number, clientY: number) => void
  openHandleMenu: (request: { nodeId: string; side: ConnectionSide; clientX: number; clientY: number }) => void
  assetInputPicker: CanvasAssetInputPicker | null
  closeAssetInputPicker: () => void
  handleAddInputFromAssets: () => void
  handleAddInputPickOnCanvas: () => void
} {
  const onCloseFrameMenu = frameActions?.frameMenu?.onClose
  const connectionStartRef = React.useRef<ConnectionStart | null>(null)
  const [connectionCreateMenu, setConnectionCreateMenu] = React.useState<CanvasConnectionCreateMenu | null>(null)
  const [assetInputPicker, setAssetInputPicker] = React.useState<CanvasAssetInputPicker | null>(null)
  const startGroupConnection = useGenerationCanvasStore((state) => state.startGroupConnection)

  const ensureContextNodeSelected = React.useCallback((nodeId: string) => {
    const state = useGenerationCanvasStore.getState()
    if (!state.selectedNodeIds.includes(nodeId)) state.selectNode(nodeId)
  }, [])
  const {
    contextNodeMenu,
    setContextNodeMenu,
    openBlankMenuAt,
    prepareContextMenuPointerDown,
    handleContextMenuPointerMove,
    finishContextMenuPointerUp,
    handleStageContextMenu,
  } = useCanvasContextNodeMenu({
    readOnly,
    stageRef: hostRef,
    offsetRef,
    zoomRef,
    pendingConnectionSourceId,
    clearSelection,
    ensureNodeSelected: ensureContextNodeSelected,
    onFrameMenu: frameActions?.openFrameMenu,
  })

  const closeConnectionCreateMenu = React.useCallback(() => {
    setConnectionCreateMenu(null)
    cancelConnection()
  }, [cancelConnection])

  const handleConnectToGroupFromFlow = React.useCallback((groupId: string) => {
    const state = useGenerationCanvasStore.getState()
    if (state.pendingConnectionSourceKind === 'group') {
      state.connectToNode(groupId)
    } else {
      handleConnectToGroup(groupId)
    }
    setConnectionCreateMenu(null)
  }, [handleConnectToGroup])

  const closeContextNodeMenu = React.useCallback(() => {
    setContextNodeMenu(null)
  }, [setContextNodeMenu])

  const handleFlowContextMenu = React.useCallback((event: MouseEvent | React.MouseEvent) => {
    handleStageContextMenu(event as React.MouseEvent<HTMLDivElement>)
  }, [handleStageContextMenu])

  const handleStagePointerDownCapture = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    // 框体拖动和辅助键平移都会拦住冒泡。只收舞台内的旧菜单，Portal 里的操作交给菜单自身。
    if ((contextNodeMenu || onCloseFrameMenu) && event.target instanceof Element
      && event.currentTarget.contains(event.target) && !isCanvasMenuTarget(event.target)) {
      onCloseFrameMenu?.()
      if (contextNodeMenu) closeContextNodeMenu()
    }
    if (prepareContextMenuPointerDown(event)) {
      event.stopPropagation()
      return
    }
    handleCanvasPointerDownCapture(event)
  }, [closeContextNodeMenu, contextNodeMenu, handleCanvasPointerDownCapture, onCloseFrameMenu, prepareContextMenuPointerDown])

  // 冒泡阶段：画框先过一手。它只在工具就绪时认领空白左键，而那一刻 React Flow 的
  // panOnDrag 已经是 false（GenerationCanvasReactFlowViewport），所以事件走到这里时
  // 内核根本没打算平移——不需要 capture，也不需要 stopPropagation（R29 §6.2）。
  const handleStagePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (onFrameToolPointerDown?.(event)) return
    handleCanvasPointerDown(event)
  }, [handleCanvasPointerDown, onFrameToolPointerDown])

  const handleStagePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    handleContextMenuPointerMove(event)
    handleCanvasPointerMove(event)
  }, [handleCanvasPointerMove, handleContextMenuPointerMove])

  const handleStagePointerEnd = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const suppressContextMenu = event.button === 2 && shouldSuppressContextMenu()
    handleCanvasPointerEnd(event)
    finishContextMenuPointerUp(event, suppressContextMenu)
  }, [finishContextMenuPointerUp, handleCanvasPointerEnd, shouldSuppressContextMenu])

  const closeMenus = React.useCallback(() => {
    setContextNodeMenu(null)
    setConnectionCreateMenu(null)
    cancelConnection()
  }, [cancelConnection, setContextNodeMenu])

  React.useEffect(() => {
    if (!contextNodeMenu && !connectionCreateMenu) return undefined
    canvasWindowInput.addEventListener('pointerdown', closeMenus)
    return () => {
      canvasWindowInput.removeEventListener('pointerdown', closeMenus)
    }
  }, [closeMenus, connectionCreateMenu, contextNodeMenu])

  useModalEscapeHandler(Boolean(contextNodeMenu || connectionCreateMenu), {
    canHandle: () => canvasLayerMayHandleInput(() => true),
    onEscape: closeMenus,
  })

  // 拖线松手出的菜单挂在那条待连的线上：线没了（别处取消）菜单跟着关。点「+」出的菜单不挂线（见 openHandleMenu）。
  React.useEffect(() => {
    if (connectionCreateMenu?.exactPosition && !pendingConnectionSourceId) setConnectionCreateMenu(null)
  }, [connectionCreateMenu, pendingConnectionSourceId])

  const { handleAddContextNode, handleImportContextFiles, handleNodeContextAction, handleAddConnectedNode } = buildCanvasMenuActions({
    activeCategoryId,
    contextNodeMenu,
    setContextNodeMenu,
    connectionCreateMenu,
    setConnectionCreateMenu,
    addNode,
    copySelectedNodes,
    cutSelectedNodes,
    pasteAtClientPoint,
    groupSelectedNodes,
    deleteSelectedNodes,
  })

  const handleConnectStart: OnConnectStart = React.useCallback((_event, params) => {
    if (readOnly || !params.nodeId || params.handleType !== 'source') return
    const side = params.handleId?.endsWith('-left') ? 'left' : 'right'
    // 编组的「+」挂在它的端口节点上（节点 id = 编组 id）：起的是编组线，走 store 现成的编组起线。
    const fromGroup = useGenerationCanvasStore.getState().groups.some((group) => group.id === params.nodeId)
    connectionStartRef.current = { nodeId: params.nodeId, side, sourceKind: fromGroup ? 'group' : 'node' }
    if (fromGroup) startGroupConnection(params.nodeId, side)
    else startConnection(params.nodeId, side)
  }, [readOnly, startConnection, startGroupConnection])

  const handleConnectEnd: OnConnectEnd = React.useCallback((event, connectionState) => {
    const started = connectionStartRef.current
    connectionStartRef.current = null
    if (readOnly || !started || (connectionState.isValid && connectionState.toNode)) return
    const point = 'changedTouches' in event
      ? event.changedTouches[0]
      : event
    if (!point) {
      cancelConnection()
      return
    }
    // 先看落在哪：落在卡上 / 编组上就连，跟「这个源能不能新建节点」无关——
    // 此前先判能不能新建，接不出新节点的源（镜头笔记 / 输出）落到卡身上也被整条取消。
    const targetNodeId = resolveCanvasDropTargetFromDom({ clientX: point.clientX, clientY: point.clientY }, started.nodeId, hostRef.current, '.generation-canvas-v2-node[data-node-id]', 'data-node-id', new Set(nodeById.keys()))
    if (targetNodeId) {
      completeNodeConnection(targetNodeId)
      return
    }
    const targetGroupId = resolveCanvasDropTargetFromDom({ clientX: point.clientX, clientY: point.clientY }, '', hostRef.current, '[data-group-id]', 'data-group-id', new Set(visibleGroups.map((group) => group.id)))
    if (targetGroupId) {
      // 编组连编组没有定义（N×M 条边谁也看不懂），只接卡 → 编组。
      if (started.sourceKind === 'group') cancelConnection()
      else handleConnectToGroup(targetGroupId)
      return
    }
    const verdicts = connectionMenuVerdicts(started)
    if (!verdicts.some((verdict) => verdict.ok)) {
      cancelConnection()
      return
    }
    if (!hostRef.current) {
      cancelConnection()
      return
    }
    const canvasPoint = getCanvasPointFromClientPoint(point.clientX, point.clientY)
    setConnectionCreateMenu({
      sourceNodeId: started.nodeId,
      sourceSide: started.side,
      canvasX: Math.round(canvasPoint.x),
      canvasY: Math.round(canvasPoint.y),
      verdicts,
      clientX: point.clientX,
      clientY: point.clientY,
      exactPosition: true,
      sourceKind: started.sourceKind,
    })
  }, [cancelConnection, getCanvasPointFromClientPoint, handleConnectToGroup, hostRef, nodeById, readOnly, visibleGroups])

  // 点一下「+」（不拖）：出这一侧的菜单，锚在圈下（bug ①：以前只有拖线这一条入口，点了什么都不发生）。
  // 不先起一条待连的线：起了线，卡就会退到 hidden（起线中不出圈），菜单旁的「+」会消失。选一项时由
  // createConnectedNode 自己起线、连上；新卡落在卡旁边（没有松手点）。
  const openHandleMenu = React.useCallback(({ nodeId, side, clientX, clientY }: { nodeId: string; side: ConnectionSide; clientX: number; clientY: number }) => {
    if (readOnly) return
    const state = useGenerationCanvasStore.getState()
    const node = state.nodes.find((candidate) => candidate.id === nodeId)
    if (!node) return
    const verdicts = connectionMenuVerdicts({ nodeId, side, sourceKind: 'node' })
    if (!verdicts.length) return
    const placement = resolveRingMenuPlacement(node, side, 'image')
    setConnectionCreateMenu({
      sourceNodeId: nodeId,
      sourceSide: side,
      canvasX: placement.x,
      canvasY: placement.y,
      verdicts,
      clientX,
      clientY,
      exactPosition: false,
      sourceKind: 'node',
    })
  }, [readOnly])

  // 左「+」菜单底下两项：都先关菜单（取消那条待连的线），再交给素材选择器 / 点选模式去接。
  const handleAddInputFromAssets = React.useCallback(() => {
    if (!connectionCreateMenu) return
    setAssetInputPicker({
      targetNodeId: connectionCreateMenu.sourceNodeId,
      projectId: withProjectAction((project) => project.binding.projectId) ?? null,
      clientX: connectionCreateMenu.clientX,
      clientY: connectionCreateMenu.clientY,
      accept: addInputAcceptedAssets(connectionCreateMenu.verdicts),
    })
    closeConnectionCreateMenu()
  }, [closeConnectionCreateMenu, connectionCreateMenu])
  const handleAddInputPickOnCanvas = React.useCallback(() => {
    if (!connectionCreateMenu) return
    closeConnectionCreateMenu()
    pickCanvasInputFor(connectionCreateMenu.sourceNodeId)
  }, [closeConnectionCreateMenu, connectionCreateMenu])
  const closeAssetInputPicker = React.useCallback(() => setAssetInputPicker(null), [])

  return {
    contextNodeMenu,
    /** 只关节点/添加菜单本身（不碰连线状态）——`WorkbenchMenu` 的 onOpenChange 走这条。 */
    closeContextNodeMenu,
    connectionCreateMenu,
    /** 「用这个节点生成…」菜单自己关（Esc / 点外面）：连带取消这条没落地的线。 */
    closeConnectionCreateMenu,
    handleStageContextMenu,
    handleFlowContextMenu,
    handleStagePointerDownCapture,
    handleStagePointerDown,
    handleStagePointerMove,
    handleStagePointerEnd,
    handleConnectStart,
    handleConnectEnd,
    handleConnectToGroupFromFlow,
    handleAddContextNode,
    handleImportContextFiles,
    handleNodeContextAction,
    handleAddConnectedNode,
    openAddNodeMenuAt: openBlankMenuAt,
    openHandleMenu,
    assetInputPicker,
    closeAssetInputPicker,
    handleAddInputFromAssets,
    handleAddInputPickOnCanvas,
  }
}
