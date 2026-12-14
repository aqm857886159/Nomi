import type { ModelArchetype } from '../../../../electron/shared/modelArchetypes'
import type { ModelOption } from '../../../config/models'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { getHistoryFlags, pushUndoSnapshot } from '../events/canvasPatchHistory'
import { markStoryboardOverrides } from '../model/storyboardOverrides'
import { buildModeSwitchMeta } from '../nodes/buildNodeModelChangePatch'
import { effectiveArchetypeMode } from '../nodes/controls/archetypeMeta'
import { frameReferenceMode } from '../nodes/controls/frameReferenceMode'
import { bumpPersistRevision } from './canvasGuards'
import type { CanvasGraphActions, CanvasSliceCreator } from './canvasStoreTypes'

type Apply = (id: string, archetype: ModelArchetype, modeId: string, option: ModelOption | null) => boolean
export type FrameReferenceModeAction = { selectVideoGenerationMode: Apply }

/** Re-read at the gesture boundary so a stale menu cannot overwrite a newer graph. */
export const createFrameReferenceModeAction: CanvasSliceCreator<Pick<CanvasGraphActions, 'selectVideoGenerationMode'>> = (set, get) => ({
  selectVideoGenerationMode: (id, archetype, modeId, option) => {
    const graph = get()
    const node = graph.nodes.find(candidate => candidate.id === id)
    const mode = archetype.modes.find(candidate => candidate.id === modeId)
    if (!node || !mode || archetypeForNode(node)?.id !== archetype.id) return false
    const plan = frameReferenceMode(node, archetype, mode, graph)
    if (plan?.kind === 'blocked') return false
    const nextGraph = plan ? { nodes: graph.nodes, edges: plan.edges } : graph
    const meta = buildModeSwitchMeta(node, archetype, mode.id, nextGraph, option)
    if (effectiveArchetypeMode(archetype, { ...node, meta }, nextGraph).mode.id !== mode.id) return false
    if (!plan) {
      graph.updateNode(id, { meta })
      return true
    }
    const patch = markStoryboardOverrides(node, { meta })
    pushUndoSnapshot(graph)
    set(state => {
      Object.assign(state.nodes.find(candidate => candidate.id === id)!, patch)
      for (const edge of state.edges) {
        const change = plan.changes.get(edge.id)
        if (!change) continue
        edge.mode = change.mode
        edge.order = change.order
      }
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([
      ...Array.from(plan.changes.values(), edge => ({ type: 'canvas.edge.mode-changed' as const, payload: { edgeId: edge.id, mode: edge.mode, order: edge.order } })),
      { type: 'canvas.node.updated', payload: { nodeId: id, patch } },
    ])
    return true
  },
})
