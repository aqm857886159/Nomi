import type { LaneCanvasReference, LanePart } from '../../../../electron/shared/agentLane/laneContracts'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { listStableNodeMediaResults } from '../../generationCanvas/model/nodeResultLifecycle'
import { canvasImageSourceOf, canvasVideoPosterOf } from '../../generationCanvas/nodes/canvasImageSource'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'

type Canvas = Pick<GenerationCanvasState, 'isReady' | 'projectId' | 'nodes'>
type Media = ReadonlyMap<LaneCanvasReference, string | null>
const EMPTY: Media = new Map()

/**
 * Missing key = no preview (including during project restore). null = confirmed missing card/version.
 * Only the sent result can supply a cover. The live selection, title and current main image never replace it.
 */
export function sentCanvasMediaSelector(parts: readonly LanePart[], projectId?: string): (state: Canvas) => Media {
  const byCard = new Map<string, LaneCanvasReference[]>()
  for (const part of parts) {
    if (part.kind !== 'user') continue
    for (const reference of part.canvasReferences ?? []) {
      const group = byCard.get(reference.targetId)
      if (group) group.push(reference)
      else byCard.set(reference.targetId, [reference])
    }
  }
  if (!projectId || !byCard.size) return () => EMPTY

  let previousNodes: Canvas['nodes'] | undefined
  let previous: Media = EMPTY
  return state => {
    if (!state.isReady || state.projectId !== projectId) return EMPTY
    if (state.nodes === previousNodes) return previous
    const cards = new Map<string, GenerationCanvasNode | null>()
    for (const node of state.nodes) {
      if (byCard.has(node.id)) cards.set(node.id, cards.has(node.id) ? null : node)
    }
    const media = new Map<LaneCanvasReference, string | null>()
    for (const [id, references] of byCard) {
      const card = cards.get(id)
      // Read existing numbers only. Version assignment belongs to the node lifecycle.
      const versions = card ? listStableNodeMediaResults(card) : []
      for (const reference of references) {
        if (!card) {
          media.set(reference, null)
          continue
        }
        const sent = reference.canvasResult
        if (!sent) continue
        const duplicate = (card.history ?? []).filter(entry => entry.id === sent.resultId).length > 1
        const version = !duplicate && versions.find(entry => entry.id === sent.resultId && entry.versionNo === sent.versionNo)
        if (!version) {
          media.set(reference, null)
          continue
        }
        const cover = canvasVideoPosterOf(version) ?? canvasImageSourceOf(version)
        if (cover) media.set(reference, cover)
      }
    }
    previousNodes = state.nodes
    previous = media
    return media
  }
}
