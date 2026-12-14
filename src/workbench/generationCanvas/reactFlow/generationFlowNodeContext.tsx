/* eslint-disable react-refresh/only-export-components */
import React, { type JSX } from 'react'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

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

export function GenerationFlowHandleMenuScope({ open, children }: { open: (request: GenerationFlowHandleMenuRequest) => void; children: React.ReactNode }): JSX.Element {
  return <GenerationFlowHandleMenuContext.Provider value={open}>{children}</GenerationFlowHandleMenuContext.Provider>
}

/** 没有宿主（只读预览、缩略图）→ null：点「+」什么都不开。 */
export function useGenerationFlowHandleMenu(): ((request: GenerationFlowHandleMenuRequest) => void) | null {
  return React.useContext(GenerationFlowHandleMenuContext)
}

type CanvasStoreState = ReturnType<typeof useGenerationCanvasStore.getState>

export type CanvasNodeActions = {
  updateNode: CanvasStoreState['updateNode']
  captureHistory: CanvasStoreState['captureHistory']
  selectNode: CanvasStoreState['selectNode']
  commitPersistedChange: CanvasStoreState['commitPersistedChange']
  moveNode: CanvasStoreState['moveNode']
  moveSelectedNodes: CanvasStoreState['moveSelectedNodes']
  disconnectEdge: CanvasStoreState['disconnectEdge']
  writeNodeBody: CanvasStoreState['writeNodeBody']
}

export const canvasNodeActions: CanvasNodeActions = {
  updateNode: (...args) => useGenerationCanvasStore.getState().updateNode(...args),
  captureHistory: (...args) => useGenerationCanvasStore.getState().captureHistory(...args),
  selectNode: (...args) => useGenerationCanvasStore.getState().selectNode(...args),
  commitPersistedChange: (...args) => useGenerationCanvasStore.getState().commitPersistedChange(...args),
  moveNode: (...args) => useGenerationCanvasStore.getState().moveNode(...args),
  moveSelectedNodes: (...args) => useGenerationCanvasStore.getState().moveSelectedNodes(...args),
  disconnectEdge: (...args) => useGenerationCanvasStore.getState().disconnectEdge(...args),
  writeNodeBody: (...args) => useGenerationCanvasStore.getState().writeNodeBody(...args),
}

export function useCanvasNodeActions(): CanvasNodeActions {
  return canvasNodeActions
}
