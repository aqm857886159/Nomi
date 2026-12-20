import React, { type JSX } from 'react'
import { useViewport } from '@xyflow/react'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import type { CanvasFrameInteraction, CanvasGroupBox } from './GroupFrame'
import type { CanvasFrameRect } from '../model/canvasFrameBounds'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import type { FrameContextMenuAction } from './FrameContextMenu'
import { GROUP_VISUAL_CLASS } from './groupVisualContract'
import { cn } from '../../../utils/cn'
import type { CollapsedGroupCardProjection } from '../model/canvasCardStackModel'
import { GroupFrameList } from './GroupFrame'
import { CollapsedGroupCard } from './CollapsedGroupCard'
import { CanvasGroupToolbar, type CanvasGroupToolbarModel } from './CanvasGroupToolbar'
import { GROUP_TOOLBAR_HEIGHT, resolveGroupToolbarPlacement, type GroupToolbarScreenRect } from './groupToolbarPlacement'
import { useCanvasGroupToolbar } from './useCanvasGroupToolbar'
import { useCanvasChromeOcclusionController } from './useCanvasChromeOcclusion'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { composerCanvasPlacement, composerFocusFootprint } from '../nodes/composerCanvasPlacement'
import { useHasNodeAttachedPanel } from '../nodes/nodeAttachedPanel'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { nodeHasGenerationComposer } from '../nodes/resolveRenderKind'
import { nodeHasVersionCards } from '../nodes/versionCards/nodeVersionEntries'
import { sampleRowOf } from '../model/sampleFacts'

export type CanvasGroupToolbarHostProps = {
  selectedGroup: NodeGroup | null
  allNodes: readonly GenerationCanvasNode[]
  visibleNodeIds: ReadonlySet<string>
  stageWidth: number
  stageHeight: number
  readOnly: boolean
  runFrameAction: (groupId: string, action: FrameContextMenuAction) => void
}

function GroupToolbarView({
  toolbar,
  toolbarBox,
  anchorRef,
  avoidRects,
}: {
  toolbar: CanvasGroupToolbarModel
  toolbarBox: CanvasGroupBox
  anchorRef?: React.Ref<HTMLDivElement>
  avoidRects?: readonly GroupToolbarScreenRect[]
}): JSX.Element {
  const [toolbarSize, setToolbarSize] = React.useState({ width: 0, height: GROUP_TOOLBAR_HEIGHT })
  const horizontal = { frameLeft: toolbarBox.left, frameWidth: toolbarBox.width, offsetX: toolbar.canvasOffsetX, stageWidth: toolbar.stageWidth }
  return (
    <div ref={anchorRef} className="pointer-events-none absolute" style={{ left: toolbarBox.left, top: toolbarBox.top, width: toolbarBox.width, height: toolbarBox.height }}>
      <div className="pointer-events-auto">
        <CanvasGroupToolbar
          {...toolbar}
          onSizeChange={setToolbarSize}
          placement={resolveGroupToolbarPlacement({
            ...horizontal,
            frameTop: toolbarBox.top,
            frameHeight: toolbarBox.height,
            zoom: toolbar.canvasZoom,
            offsetY: toolbar.canvasOffsetY,
            stageHeight: toolbar.stageHeight,
            toolbarWidth: toolbarSize.width,
            toolbarHeight: toolbarSize.height,
            avoidRects,
          })}
          horizontal={horizontal}
        />
      </div>
    </div>
  )
}

/** 只缓存不随视口变换的尺寸。生成框延迟挂载时由 ComposerAnchor 通知，手势结束再补量。 */
function useComposerMeasurements(
  anchorRef: React.RefObject<HTMLDivElement | null>,
  nodeId: string | undefined,
  visualHeight: number,
  hasSampleRow: boolean,
) {
  const controller = useCanvasChromeOcclusionController()
  const [size, setSize] = React.useState<{ nodeId: string; below: number; height: number }>()
  React.useLayoutEffect(() => {
    if (!nodeId) {
      setSize(undefined)
      return
    }
    const stage = anchorRef.current?.closest('[data-shortcut-surface="canvas"]')
    if (!stage) return
    const id = CSS.escape(nodeId)
    const selector = `.generation-canvas-v2-node[data-node-id="${id}"], .generation-canvas-v2-node[data-id="${id}"]`
    let composer: HTMLElement | null = null
    let row: HTMLElement | null = null
    const measure = () => {
      if (controller?.isPaused()) return
      const height = composer?.offsetHeight
      if (!height) {
        setSize(undefined)
        return
      }
      const below = row ? Math.max(0, row.offsetTop + row.offsetHeight - visualHeight) : 0
      setSize((previous) => previous?.nodeId === nodeId && previous.height === height && previous.below === below
        ? previous : { nodeId, height, below })
    }
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    const observeTargets = () => {
      if (controller?.isPaused()) return
      const card = stage.querySelector(selector)
      const nextComposer = card?.querySelector<HTMLElement>('[data-composer-host="canvas"]') ?? null
      const nextRow = hasSampleRow ? card?.querySelector<HTMLElement>('[data-sample-row]') ?? null : null
      if (composer !== nextComposer || row !== nextRow) {
        observer?.disconnect()
        composer = nextComposer
        row = nextRow
        if (composer) observer?.observe(composer)
        if (row) observer?.observe(row)
      }
    }
    // 首次尺寸由 ResizeObserver 报告。延迟挂载和手势结束时重新绑定并读最新值。
    observeTargets()
    const unsubscribe = controller?.subscribe(() => {
      observeTargets()
      measure()
    })
    return () => {
      unsubscribe?.()
      observer?.disconnect()
    }
  }, [anchorRef, controller, nodeId, visualHeight, hasSampleRow])
  return size?.nodeId === nodeId ? size : undefined
}

function LiveGroupToolbarHost({
  boxes,
  host,
}: {
  boxes: readonly CanvasGroupBox[]
  host: CanvasGroupToolbarHostProps & { selectedGroup: NodeGroup }
}): JSX.Element | null {
  const viewport = useViewport()
  const anchorRef = React.useRef<HTMLDivElement>(null)
  const selectedNodeIds = useGenerationCanvasStore((state) => state.selectedNodeIds)
  const { readOnly, allNodes, visibleNodeIds, selectedGroup } = host
  const candidate = React.useMemo(() => {
    if (readOnly || selectedNodeIds.length !== 1) return
    const node = allNodes.find((item) => item.id === selectedNodeIds[0])
    if (!node || !visibleNodeIds.has(node.id) || !selectedGroup.nodeIds.includes(node.id)) return
    if (!nodeHasGenerationComposer(node.kind) || (nodeHasVersionCards(node) && Boolean(node.resultStackOpen))) return
    return { node, visualSize: resolveNodeVisualSize(node), hasSampleRow: Boolean(sampleRowOf(node)) }
  }, [allNodes, readOnly, selectedGroup, selectedNodeIds, visibleNodeIds])
  const attachedPanelOpen = useHasNodeAttachedPanel(candidate?.node.id ?? '')
  const active = attachedPanelOpen ? undefined : candidate
  const measured = useComposerMeasurements(anchorRef, active?.node.id, active?.visualSize.height ?? 0, active?.hasSampleRow ?? false)
  const toolbar = useCanvasGroupToolbar({
    selectedGroup,
    allNodes,
    visibleNodeIds,
    canvasZoom: viewport.zoom,
    canvasOffsetX: viewport.x,
    canvasOffsetY: viewport.y,
    stageWidth: host.stageWidth,
    stageHeight: host.stageHeight,
    readOnly,
    runFrameAction: host.runFrameAction,
  })
  if (!toolbar) return null
  const toolbarBox = boxes.find((box) => box.group.id === toolbar.group.id)
  if (!toolbarBox) return null
  const avoidRects: GroupToolbarScreenRect[] = []
  if (active) {
    const { node, visualSize } = active
    const { zoom, x, y } = viewport
    const anchor = composerCanvasPlacement(visualSize, zoom, node.kind === 'text' ? 'match-node' : 'standard', measured?.below ?? 0)
    const left = (node.position.x + anchor.left) * zoom + x - anchor.width / 2
    const top = (node.position.y + anchor.top) * zoom + y
    const height = measured?.height ?? composerFocusFootprint(node.kind)?.height ?? 0
    avoidRects.push({ left, top, right: left + anchor.width, bottom: top + height })
  }
  return <GroupToolbarView anchorRef={anchorRef} toolbar={toolbar} toolbarBox={toolbarBox} avoidRects={avoidRects} />
}

type GroupPointerDown = (
  event: React.PointerEvent<HTMLDivElement>,
  groupId: string,
  options?: { selectMembers?: boolean },
) => void

export function CanvasGroupProjectionLayer({
  boxes,
  cards,
  readOnly,
  pendingConnection,
  pendingConnectionSourceKind,
  pendingConnectionSide,
  onPointerDown,
  onConnectToGroup,
  onSetCollapsed,
  frame,
  drawPreview,
  toolbar,
  toolbarHost,
}: {
  boxes: readonly CanvasGroupBox[]
  cards: readonly CollapsedGroupCardProjection[]
  readOnly: boolean
  pendingConnection: boolean
  pendingConnectionSourceKind: 'node' | 'group'
  pendingConnectionSide: ConnectionAnchorSide
  onPointerDown: GroupPointerDown
  onConnectToGroup: (groupId: string) => void
  onSetCollapsed: (groupId: string, collapsed: boolean) => void
  frame?: CanvasFrameInteraction
  /** 正在拖出来的那个框（画布坐标）。和框体同一层渲染，所以缩放/平移天然对齐。 */
  drawPreview?: CanvasFrameRect | null
  toolbar?: CanvasGroupToolbarModel
  toolbarHost?: CanvasGroupToolbarHostProps
}): JSX.Element {
  const toolbarBox = toolbar ? boxes.find((box) => box.group.id === toolbar.group.id) : null
  return (
    <>
      {drawPreview ? (
        <div
          className={cn(
            'generation-canvas-v2__frame-draw-preview',
            'pointer-events-none absolute rounded-nomi-lg border-[1.5px] border-dashed',
            GROUP_VISUAL_CLASS.dropTarget,
          )}
          style={{ left: drawPreview.x, top: drawPreview.y, width: drawPreview.w, height: drawPreview.h }}
          data-frame-draw-preview="true"
          aria-hidden="true"
        />
      ) : null}
      <GroupFrameList
        boxes={boxes}
        frame={frame}
        onPointerDown={onPointerDown}
        pendingConnection={pendingConnection && pendingConnectionSourceKind === 'node'}
        pendingConnectionSide={pendingConnectionSide}
        onConnectToGroup={onConnectToGroup}
      />
      {toolbar && toolbarBox ? (
        <GroupToolbarView toolbar={toolbar} toolbarBox={toolbarBox} />
      ) : toolbarHost?.selectedGroup && !toolbarHost.selectedGroup.collapsed && toolbarHost.selectedGroup.nodeIds.length > 0 && !readOnly ? (
        <LiveGroupToolbarHost
          boxes={boxes}
          host={{ ...toolbarHost, selectedGroup: toolbarHost.selectedGroup }}
        />
      ) : null}
      {cards.map((card) => (
        <CollapsedGroupCard
          key={card.groupId}
          card={card}
          readOnly={readOnly}
          selected={frame?.selectedGroupId === card.groupId}
          onPointerDown={(event, groupId) => onPointerDown(event, groupId, { selectMembers: false })}
          onExpand={(groupId) => onSetCollapsed(groupId, false)}
        />
      ))}
    </>
  )
}
