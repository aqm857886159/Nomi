import { create } from 'zustand'
import { declareStoreLifetime } from '../../project/storeLifetime'

type CanvasHoverHighlightState = {
  hoveredNodeId: string | null
  setHoveredNodeId: (nodeId: string | null) => void
}

export const useCanvasHoverHighlightStore = create<CanvasHoverHighlightState>((set) => ({
  hoveredNodeId: null,
  setHoveredNodeId: (hoveredNodeId) => set({ hoveredNodeId }),
}))

declareStoreLifetime({
  store: 'useCanvasHoverHighlightStore',
  fields: { hoveredNodeId: 'project' },
  releaseProject: () => useCanvasHoverHighlightStore.setState({ hoveredNodeId: null }),
})
