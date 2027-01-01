import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import { modeForInputs, modeTakesAllInputs } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { staysOffTail } from '../../../../../electron/shared/visualAnchorKind'
import { mentionUrlsInOrder } from '../../../assets/promptMentions'
import { referenceAssetKindForNode } from '../../agent/referenceEdgeCapability'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { nextEdgeOrderForTarget, sortEdgesByOrder } from '../../model/graphOps'
import { resolveReferencePlacement } from '../../runner/referenceSlots'
import type { ComposerGraph } from '../composerGraphSnapshot'
import { collectModeInputs } from './archetypeMeta'
import { modeDisplayKind } from './modeMenuModel'
import { referenceSlotStorage } from '../../runner/referencePlacementCore'

// Like the outgoing prompt, only array slots can number an @. A frame can coexist with a referenced video.
function keepsMentions(node: GenerationCanvasNode, mode: ArchetypeMode, graph: ComposerGraph) {
  const mentions = mentionUrlsInOrder(node.prompt || '')
  if (!mentions.length) return true
  const arrays = mode.slots.filter(slot => referenceSlotStorage(slot)?.isArray).map(slot => slot.kind)
  if (!arrays.length) return false
  const edges = graph.edges.filter(edge => edge.target === node.id && !edge.targetParamKey)
  const { slots } = resolveReferencePlacement(node, graph.nodes, edges, { layout: mode })
  return mentions.every(url => slots.some(slot => arrays.includes(slot.slotKind) && slot.fills.some(fill => fill.url === url)))
}

function fitsChosenMode(node: GenerationCanvasNode, archetype: ModelArchetype, mode: ArchetypeMode, graph: ComposerGraph) {
  const { inputs, firstFrameEmpty } = collectModeInputs(node, graph)
  const selected = modeForInputs(archetype, inputs, { modeId: mode.id, chosenBy: 'human' }, { firstFrameEmpty })
  return selected.mode.id === mode.id && modeTakesAllInputs(mode, inputs, { firstFrameEmpty })
}

function referencesToFrames(node: GenerationCanvasNode, archetype: ModelArchetype, mode: ArchetypeMode, graph: ComposerGraph) {
  const incoming = graph.edges.filter(edge => edge.target === node.id)
  if (!incoming.some(edge => edge.mode === 'character_ref' && !edge.targetParamKey)) return null
  const visible = resolveReferencePlacement(node, graph.nodes, graph.edges).slots.find(slot => slot.slotKind === 'image_ref')?.fills
  if (visible?.length !== 2 || !visible.some(fill => fill.origin.type === 'edge' && fill.origin.semantic === 'character_ref')) return null

  const mentions = new Set(mentionUrlsInOrder(node.prompt || ''))
  const changes = new Map<string, GenerationCanvasEdge>()
  for (const [index, fill] of visible.entries()) {
    const { origin, url } = fill
    if (origin.type !== 'edge' || (url && mentions.has(url))) return null
    const wires = incoming.filter(edge => edge.source === origin.sourceNodeId)
    const [wire] = wires
    const source = graph.nodes.find(candidate => candidate.id === origin.sourceNodeId)
    // The explicit mode choice supplies a new role for the visible images. Card identity still belongs to the source node.
    if (!source || staysOffTail(source) || referenceAssetKindForNode(source) !== 'image'
      || !wire || wires.length !== 1 || wire.viaGroupId || wire.targetParamKey
      || (wire.mode && wire.mode !== 'reference' && wire.mode !== 'character_ref')) return null
    changes.set(wire.id, { ...wire, mode: index === 0 ? 'first_frame' : 'last_frame' })
  }

  const edges = graph.edges.map(edge => changes.get(edge.id) ?? edge)
  const next = { nodes: graph.nodes, edges }
  if (!fitsChosenMode(node, archetype, mode, next) || !keepsMentions(node, mode, next)) return null
  const placed = resolveReferencePlacement(node, next.nodes, next.edges, { layout: mode }).slots
  if (!Array.from(changes.values()).every(edge => placed.find(slot => slot.slotKind === edge.mode)?.fills.some(fill =>
    fill.origin.type === 'edge' && fill.origin.sourceNodeId === edge.source))) return null
  return { kind: 'convert', edges, changes } as const
}

/** Plan changes to existing wire roles for an explicit selection in the mode menu. */
export function frameReferenceMode(node: GenerationCanvasNode, archetype: ModelArchetype, mode: ArchetypeMode, graph: ComposerGraph) {
  const hasFirstFrame = mode.slots.some(slot => slot.kind === 'first_frame')
  const hasLastFrame = mode.slots.some(slot => slot.kind === 'last_frame')
  const hasFrameSlot = hasFirstFrame || hasLastFrame
  const imageSlot = mode.slots.find(slot => slot.kind === 'image_ref')
  if (hasFrameSlot && !keepsMentions(node, mode, graph)) {
    return { kind: 'blocked', reason: 'editMentionsFirst' } as const
  }
  if (hasFirstFrame && hasLastFrame && modeDisplayKind(archetype, mode) === 'firstLast') return referencesToFrames(node, archetype, mode, graph)
  if (!imageSlot || hasFrameSlot || !['reference', 'multimodal', 'character'].includes(String(mode.intent))) return null
  const incoming = graph.edges.filter(edge => edge.target === node.id && !edge.targetParamKey)
  const frames = sortEdgesByOrder(incoming).filter(edge => edge.mode === 'first_frame' || edge.mode === 'last_frame')
  if (!frames.length) return null
  // A relay video, a group's inherited role, or two simultaneous roles on the same source cannot be
  // reinterpreted as ordinary image references without changing or discarding another user choice.
  const sourceIds = new Set(frames.map(edge => edge.source))
  const sources = new Map(graph.nodes.map(source => [source.id, source]))
  if (incoming.filter(edge => sourceIds.has(edge.source)).length !== sourceIds.size || frames.some(edge => {
    const source = sources.get(edge.source)
    return edge.viaGroupId || !source || referenceAssetKindForNode(source) !== 'image'
  })) return { kind: 'blocked', reason: 'adjustFrameLinks' } as const

  const ordered = [...frames.filter(edge => edge.mode === 'first_frame'), ...frames.filter(edge => edge.mode === 'last_frame')]
  const baseOrder = nextEdgeOrderForTarget(incoming, node.id)
  const changes = new Map(ordered.map((edge, index) => [edge.id, { ...edge, mode: 'reference' as const, order: baseOrder + index }]))
  const edges = graph.edges.map(edge => changes.get(edge.id) ?? edge)
  if (!fitsChosenMode(node, archetype, mode, { nodes: graph.nodes, edges })) return { kind: 'blocked', reason: 'adjustFrameLinks' } as const
  // Frame slots order uploads and wires together. Reference arrays reserve positions for wires
  // first. Compare the actual placements, so an upload-first / wired-last pair cannot silently swap.
  const before = resolveReferencePlacement(node, graph.nodes, graph.edges).slots
  const after = resolveReferencePlacement(node, graph.nodes, edges, { layout: mode }).slots.find(slot => slot.slotKind === 'image_ref')!
  const beforeFrames = ['first_frame', 'last_frame'].flatMap(kind => before.find(slot => slot.slotKind === kind)?.fills ?? [])
  const positions = beforeFrames.map(fill => after.fills.findIndex(candidate => fill.url
    ? candidate.url === fill.url
    : candidate.origin.type === 'edge' && fill.origin.type === 'edge' && candidate.origin.sourceNodeId === fill.origin.sourceNodeId))
  if (positions.some((position, index) => position < 0 || (index > 0 && position <= positions[index - 1]!))) {
    return { kind: 'blocked', reason: 'adjustFrameLinks' } as const
  }
  return { kind: 'convert', edges, changes } as const
}
