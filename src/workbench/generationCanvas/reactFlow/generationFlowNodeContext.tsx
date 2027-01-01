/* eslint-disable react-refresh/only-export-components */
import React, { type JSX } from 'react'
import { isCanvasSelectionOverlayTarget } from '../components/canvasPointerGestureModel'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeExternalHighlightStore } from '../store/nodeExternalHighlightStore'
import {
  createCanvasHoveredNodeStore,
  resolveHoveredNodeIdFromTarget,
  type CanvasHoveredNodeStore,
} from './generationCanvasReactFlowVisualContract'

// A mounted flow node owns its last decoded image across full/lightweight renderer handoffs.
const GenerationFlowNodeContext = React.createContext<React.RefObject<HTMLImageElement | null> | null>(null)

export function GenerationFlowNodeScope({ children }: { children: React.ReactNode }): JSX.Element {
  const paintedImage = React.useRef<HTMLImageElement>(null)
  return <GenerationFlowNodeContext.Provider value={paintedImage}>{children}</GenerationFlowNodeContext.Provider>
}

export function useGenerationFlowNodeManagedDrag(): boolean {
  return React.useContext(GenerationFlowNodeContext) !== null
}

export function useFlowNodePaintedImage(): React.RefObject<HTMLImageElement | null> | null {
  return React.useContext(GenerationFlowNodeContext)
}

/** 点一下「+」（不拖）要开的菜单：哪张卡、哪一侧、锚在哪（视口坐标）。画布宿主提供，节点外壳的把手调用。 */
export type GenerationFlowHandleMenuRequest = { nodeId: string; side: 'left' | 'right'; clientX: number; clientY: number }

const GenerationFlowHandleMenuContext = React.createContext<((request: GenerationFlowHandleMenuRequest) => void) | null>(null)
const CanvasHoveredNodeContext = React.createContext<CanvasHoveredNodeStore | null>(null)

export function GenerationFlowHandleMenuScope({
  open,
  children,
}: {
  open: (request: GenerationFlowHandleMenuRequest) => void
  children: React.ReactNode
}): JSX.Element {
  const hoverStoreRef = React.useRef<CanvasHoveredNodeStore | null>(null)
  hoverStoreRef.current ??= createCanvasHoveredNodeStore()
  const hoverStore = hoverStoreRef.current
  const owner = React.useId()
  const releaseSelection = React.useCallback(() => useNodeExternalHighlightStore.getState().releaseHover(owner), [owner])
  const handleClear = React.useCallback(() => {
    hoverStore.clear()
    releaseSelection()
  }, [hoverStore, releaseSelection])

  React.useEffect(() => {
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) handleClear()
    }
    // 起线时源把手的命中带会被卸掉，指针落到空白处可能收不到离开事件；起线当场清掉悬停事实。
    const unsubscribeStore = useGenerationCanvasStore.subscribe((state, previous) => {
      if (state.selectedNodeIds !== previous.selectedNodeIds) releaseSelection()
      if (state.pendingConnectionSourceId && state.pendingConnectionSourceId !== previous.pendingConnectionSourceId) {
        handleClear()
      }
    })
    if (typeof window !== 'undefined') window.addEventListener('blur', handleClear)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      unsubscribeStore()
      if (typeof window !== 'undefined') window.removeEventListener('blur', handleClear)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', handleVisibilityChange)
      handleClear()
    }
  }, [handleClear, releaseSelection])

  const handlePointerOver = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const nodeId = resolveHoveredNodeIdFromTarget(event.target)
    if (nodeId) hoverStore.enterNode(nodeId)
    else hoverStore.leaveToBlank()
  }, [hoverStore])

  const handleSelectionMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const { selectedNodeIds } = useGenerationCanvasStore.getState()
    if (event.buttons || !selectedNodeIds.length) return
    // 框选罩子接管了整组拖动。只为附件找它下面的卡，不触发卡面把手，也不改变事件落点。
    const target = isCanvasSelectionOverlayTarget(event.target)
      ? document.elementsFromPoint(event.clientX, event.clientY).find(el => el.hasAttribute('data-hover-node-id'))
      : event.target
    const id = resolveHoveredNodeIdFromTarget(target ?? null)
    if (id && selectedNodeIds.includes(id)) useNodeExternalHighlightStore.getState().claimHover(id, owner, 'canvas')
    else releaseSelection()
  }, [owner, releaseSelection])

  return (
    <GenerationFlowHandleMenuContext.Provider value={open}>
      <CanvasHoveredNodeContext.Provider value={hoverStore}>
        <div
          className="h-full w-full"
          data-canvas-hover-scope="true"
          onPointerOver={handlePointerOver}
          onPointerMove={handleSelectionMove}
          onPointerDownCapture={releaseSelection}
          onPointerLeave={handleClear}
        >
          {children}
        </div>
      </CanvasHoveredNodeContext.Provider>
    </GenerationFlowHandleMenuContext.Provider>
  )
}

/** 没有宿主（只读预览、缩略图）→ null：点「+」什么都不开。 */
export function useGenerationFlowHandleMenu(): ((request: GenerationFlowHandleMenuRequest) => void) | null {
  return React.useContext(GenerationFlowHandleMenuContext)
}

/** 整块画布唯一一份「指针在哪张卡上」的 store；无宿主（只读预览）返回 null。 */
export function useCanvasHoveredNodeStore(): CanvasHoveredNodeStore | null {
  return React.useContext(CanvasHoveredNodeContext)
}

type CanvasStoreState = ReturnType<typeof useGenerationCanvasStore.getState>

export type CanvasNodeActions = {
  updateNode: CanvasStoreState['updateNode']
  captureHistory: CanvasStoreState['captureHistory']
  selectNode: CanvasStoreState['selectNode']
  commitPersistedChange: CanvasStoreState['commitPersistedChange']
  moveNode: CanvasStoreState['moveNode']
  moveSelectedNodes: CanvasStoreState['moveSelectedNodes']
  writeNodeBody: CanvasStoreState['writeNodeBody']
}

const canvasNodeActions: CanvasNodeActions = {
  updateNode: (...args) => useGenerationCanvasStore.getState().updateNode(...args),
  captureHistory: (...args) => useGenerationCanvasStore.getState().captureHistory(...args),
  selectNode: (...args) => useGenerationCanvasStore.getState().selectNode(...args),
  commitPersistedChange: (...args) => useGenerationCanvasStore.getState().commitPersistedChange(...args),
  moveNode: (...args) => useGenerationCanvasStore.getState().moveNode(...args),
  moveSelectedNodes: (...args) => useGenerationCanvasStore.getState().moveSelectedNodes(...args),
  writeNodeBody: (...args) => useGenerationCanvasStore.getState().writeNodeBody(...args),
}

export function useCanvasNodeActions(): CanvasNodeActions {
  return canvasNodeActions
}
