import { create } from 'zustand'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { declareStoreLifetime } from '../../../project/storeLifetime'
import { resolveNodeVisualSize } from '../nodeSizing'
import { getCanvasDimensions } from './lib/canvas'
import {
  inferWhiteboardAspectRatio,
  readWhiteboardEditingState,
  readWhiteboardState,
  serializeWhiteboardState,
  whiteboardDraftIdentity,
} from './whiteboardState'
import type { WhiteboardInitialImage, WhiteboardState } from './whiteboardTypes'

export type WhiteboardCancelBaseline = {
  nodeId: string
  position?: { x: number; y: number }
  size?: { width: number; height: number }
  meta?: Record<string, unknown>
  savedRasterBaseline: WhiteboardState | null
  draftIdentity: string
  initialDimensions: { width: number; height: number }
  hostScale: number
  frameInitialized: boolean
}

export type WhiteboardSessionState = {
  nodeId: string | null
  cancelBaseline: WhiteboardCancelBaseline | null
}

/** One active whiteboard, owned by the node rather than its selection-only toolbar. */
export const useWhiteboardSession = create<WhiteboardSessionState>(() => ({
  nodeId: null,
  cancelBaseline: null,
}))

let finishCurrent: (() => Promise<boolean>) | null = null
let opening: { generation: number } | null = null
let projectGeneration = 0
let unwatchCanvas: (() => void) | null = null

export function captureWhiteboardCancelBaseline(
  node: GenerationCanvasNode,
  overrides?: { initialState?: WhiteboardState; initialImage?: WhiteboardInitialImage },
): WhiteboardCancelBaseline {
  const editingState = overrides && 'initialState' in overrides ? overrides.initialState : readWhiteboardEditingState(node)
  const imageAspectRatio = overrides?.initialImage?.aspectRatio
    ?? (node.result?.type === 'image' && node.result.url
      ? inferWhiteboardAspectRatio(node.meta?.imageWidth, node.meta?.imageHeight)
      : undefined)
  const initialDimensions = editingState?.canvasDimensions
    ?? getCanvasDimensions(editingState?.activeRatio ?? imageAspectRatio ?? '16:9', 1280)
  const savedRasterBaseline = node.meta?.whiteboardHasUnsavedChanges === true
    ? readWhiteboardState({
        meta: {
          whiteboardState:
            node.result?.raw && typeof node.result.raw === 'object'
              ? (node.result.raw as Record<string, unknown>).whiteboardState
              : undefined,
        },
      }) ?? null
    : editingState
      ? serializeWhiteboardState(editingState)
      : null
  return {
    nodeId: node.id,
    position: node.position ? { ...node.position } : undefined,
    size: node.size ? { ...node.size } : undefined,
    meta: node.meta ? { ...node.meta } : undefined,
    savedRasterBaseline,
    draftIdentity: whiteboardDraftIdentity(node),
    initialDimensions,
    hostScale: resolveNodeVisualSize(node).width / initialDimensions.width,
    frameInitialized: false,
  }
}

/**
 * Returns the session-owned cancel baseline for `nodeId`.
 * Once captured at session open, remounts after React Flow virtualization read the original
 * pre-session snapshot instead of re-capturing mutated draft/resize state.
 */
export function ensureWhiteboardCancelBaseline(
  nodeId: string,
  node: GenerationCanvasNode | null | undefined,
  overrides?: { initialState?: WhiteboardState; initialImage?: WhiteboardInitialImage },
): WhiteboardCancelBaseline | null {
  const state = useWhiteboardSession.getState()
  if (state.cancelBaseline?.nodeId === nodeId) return state.cancelBaseline
  if (!node) return null
  const captured = captureWhiteboardCancelBaseline(node, overrides)
  if (state.nodeId === nodeId) {
    useWhiteboardSession.setState({ cancelBaseline: captured })
  }
  return captured
}

export function patchWhiteboardCancelBaseline(
  nodeId: string,
  patch: Partial<Omit<WhiteboardCancelBaseline, 'nodeId'>>,
): void {
  const current = useWhiteboardSession.getState().cancelBaseline
  if (!current || current.nodeId !== nodeId) return
  useWhiteboardSession.setState({ cancelBaseline: { ...current, ...patch } })
}

function releaseSession(): void {
  projectGeneration += 1
  opening = null
  finishCurrent = null
  unwatchCanvas?.()
  unwatchCanvas = null
  useWhiteboardSession.setState({ nodeId: null, cancelBaseline: null })
}

/** The document owns invalidation, including while the editor is virtualized away. */
function watchSessionNode(nodeId: string, projectId: string | null): void {
  unwatchCanvas?.()
  unwatchCanvas = useGenerationCanvasStore.subscribe((state, previous) => {
    if (state.projectId === previous.projectId && state.nodes === previous.nodes) return
    if (state.projectId !== projectId || !state.nodes.some(node => node.id === nodeId)) releaseSession()
  })
}
/** @internal 只给测试用 */
export const whiteboardSessionLifetime = declareStoreLifetime({
  store: 'useWhiteboardSession', fields: { nodeId: 'project', cancelBaseline: 'project' },
  releaseProject: releaseSession,
})

export function registerWhiteboardFinish(finish: () => Promise<boolean>): () => void {
  finishCurrent = finish
  return () => { if (finishCurrent === finish) finishCurrent = null }
}

/** Version actions share the same finish transaction as switching editors. */
export async function finishWhiteboard(nodeId: string): Promise<boolean> {
  if (useWhiteboardSession.getState().nodeId !== nodeId) return true
  const generation = projectGeneration
  const finished = finishCurrent ? await finishCurrent() : false
  return finished && generation === projectGeneration
}

export async function openWhiteboard(nodeId: string): Promise<void> {
  if (opening || useWhiteboardSession.getState().nodeId === nodeId) return
  const generation = projectGeneration
  const projectId = useGenerationCanvasStore.getState().projectId
  const lease = { generation }
  opening = lease
  try {
    if (finishCurrent && !await finishCurrent()) return
    const canvas = useGenerationCanvasStore.getState()
    const targetNode = canvas.nodes.find(node => node.id === nodeId)
    if (generation === projectGeneration && canvas.projectId === projectId && targetNode) {
      watchSessionNode(nodeId, projectId)
      useWhiteboardSession.setState({
        nodeId,
        cancelBaseline: captureWhiteboardCancelBaseline(targetNode),
      })
    }
  } finally { if (opening === lease) opening = null }
}

export function closeWhiteboard(nodeId: string): void {
  if (useWhiteboardSession.getState().nodeId !== nodeId) return
  unwatchCanvas?.()
  unwatchCanvas = null
  finishCurrent = null
  useWhiteboardSession.setState({ nodeId: null, cancelBaseline: null })
}
