import { createStore } from 'zustand/vanilla'
import type { AgentContextHandle } from '../../../../electron/shared/agentContextSnapshot'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { listNodeResultVersions } from '../model/nodeResultLifecycle'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export type CanvasVersionChoice = NonNullable<AgentContextHandle['canvasResult']>

// Closing the preview puts the user back at the composer. Keep the explicit choice
// for that selection only. A new selection (including a second click on this node)
// or project drops it. Never change the primary, the project, or the undo history.
type Focus = Readonly<{ selection: readonly string[]; choices: ReadonlyMap<string, CanvasVersionChoice> }>
export const canvasVersionFocus = createStore<Focus | null>(() => null)
let release: (() => void) | undefined

export function focusCanvasVersion(node: GenerationCanvasNode, entry: { identity: string; versionNo: number }): void {
  const state = useGenerationCanvasStore.getState()
  if (selectCanvasNodeById(state, node.id) !== node) return
  const result = listNodeResultVersions(node).find(item => item.id && item.id === entry.identity && item.versionNo === entry.versionNo)
  if (!result) return
  if (!state.selectedNodeIds.includes(node.id)) state.selectNode(node.id)
  const current = useGenerationCanvasStore.getState()
  const selection = current.selectedNodeIds
  const projectId = current.projectId
  if (state.projectId !== current.projectId || !selection.includes(node.id)) return
  const previous = canvasVersionFocus.getState()
  const choices = new Map(previous?.selection === selection ? previous.choices : undefined)
  choices.set(node.id, { resultId: result.id, versionNo: result.versionNo })
  release?.()
  release = useGenerationCanvasStore.subscribe(next => {
    if (next.projectId === projectId && next.selectedNodeIds === selection) return
    release?.()
    release = undefined
    canvasVersionFocus.setState(null, true)
  })
  canvasVersionFocus.setState({ selection, choices }, true)
}
