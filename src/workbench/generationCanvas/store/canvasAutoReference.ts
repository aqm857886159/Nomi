import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { insertAutoMentions, type AutoMentionCandidate } from '../../assets/promptMentions'
import { validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { resolveMentionReference } from '../model/canvasReferenceConnection'
import { buildMentionCandidates, currentReferenceMedia, type MentionCandidate } from '../nodes/mentionCandidates'
import { isStoryboardOriginal } from '../model/storyboardOverrides'
import { isVisualAnchorNode } from '../model/anchorBibleKeys'
import { connectNodes } from '../model/graphOps'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { generationNodeDefaultTitles } from '../model/generationNodeKinds'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

export const CANVAS_AUTO_REFERENCED_META_KEY = 'autoReferenced'

type Node = GenerationCanvasNode
type Edge = GenerationCanvasEdge
type Queue = Pick<ReturnType<typeof useGenerationQueueStore.getState>, 'entries'>

export function isReferenceTargetBusy(queue: Queue, id: string) {
  return queue.entries.some(entry => entry.nodeId === id && (entry.state === 'queued' || entry.state === 'running'))
}

/** Manual choices and the badge see the same unlinked, addressable sources. */
function referenceSources(target: Node, nodes: readonly Node[], edges: readonly Edge[], items: MentionCandidate[]) {
  const linked = new Set(edges.filter(edge => edge.target === target.id).map(edge => edge.source))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const routes = new Map<string, ReturnType<typeof resolveMentionReference>>()
  return items.flatMap(item => {
    const source = item.group === 'canvas' && item.sourceNodeId ? byId.get(item.sourceNodeId) : undefined
    if (!source || linked.has(source.id)) return []
    const kind = item.kind ?? 'image'
    const route = routes.get(kind) ?? resolveMentionReference(target, nodes, edges, kind)
    routes.set(kind, route)
    if (!route.ok || !validateReferenceEdge(source, target, route.edgeMode).ok) return []
    return [{ source, item }]
  })
}

function promptMatches(target: Node, nodes: readonly Node[], sources: ReturnType<typeof referenceSources>) {
  const defaults = generationNodeDefaultTitles()
  const names = new Map<string, string>()
  for (const node of nodes) {
    const title = node.title?.trim()
    if (node.categoryId === target.categoryId && title?.length >= 2 && !defaults.has(title)) names.set(node.id, title)
  }
  const ledger = target.meta?.[CANVAS_AUTO_REFERENCED_META_KEY]
  const applied = Array.isArray(ledger) ? ledger.filter((id): id is string => typeof id === 'string') : []
  const candidates = sources.flatMap(({ source, item }) => {
    const name = names.get(source.id)
    return name ? [{ key: source.id, name, url: item.url }] : []
  })
  const known = [...names.values()]
  const insert = (items: typeof candidates) => insertAutoMentions(target.prompt ?? '', items, applied, known)
  return { result: insert(candidates), insert }
}

export function canvasMentionOptions(target: Node, nodes: readonly Node[], edges: readonly Edge[], items: MentionCandidate[]) {
  const sources = referenceSources(target, nodes, edges, items)
  const mentioned = new Set(promptMatches(target, nodes, sources).result.inserted.map(match => match.key))
  const ranked = sources.map(({ source, item }) => {
    const dx = target.position.x - source.position.x
    const distance = Math.hypot(dx, target.position.y - source.position.y)
    const rank = mentioned.has(source.id) ? 0 : source.kind === 'character' || isVisualAnchorNode(source) ? 1 : dx > 0 ? 2 : 3
    return { item, distance, rank }
  }).filter(entry => entry.rank < 3).sort((a, b) => a.rank - b.rank || a.distance - b.distance)
  const reasons = ['mentionInPrompt', 'mentionAnchor', 'mentionNearby'] as const
  const top = ranked.slice(0, 3).map(({ item, rank }) => ({
    ...item, groupLabelKey: 'assetLibrary.mentionRecommended', reason: reasons[rank],
  }))
  const promoted = new Set(top.map(item => item.key))
  return { options: [...top, ...items.filter(item => !promoted.has(item.key))], sources }
}

function landed(media: ReturnType<typeof currentReferenceMedia>, link: AutoMentionCandidate) {
  return media.some(ref => ref.sourceNodeId === link.key && ref.kind === 'image' && ref.url === link.url)
}

/** Preview the same successive placements as a click, including the last available slot. */
export function planCanvasAutoReference(nodes: readonly Node[], edges: readonly Edge[], targetId: string, busy: boolean) {
  const target = nodes.find(node => node.id === targetId)
  if (!target || busy || target.result || target.meta?.storyboardDesignId || isStoryboardOriginal(target) || !target.prompt?.trim()
    || target.kind !== 'image' && target.kind !== 'video'
    || target.status === 'success' || target.status === 'queued' || target.status === 'running' || target.status === 'recoverable') return null
  const items = buildMentionCandidates({ target, nodes, edges, libraryAssets: [], query: '', currentLabel: String, limit: Infinity })
  const images = items.filter(item => item.group === 'canvas' && (item.kind ?? 'image') === 'image')
  if (!images.length) return null
  const { result, insert } = promptMatches(target, nodes, referenceSources(target, nodes, edges, images))
  let projected = [...edges]
  const links = []
  for (const match of result.inserted) {
    const route = resolveMentionReference(target, nodes, projected, 'image')
    if (!route.ok) break
    const next = connectNodes(projected, match.key, targetId, route.edgeMode)
    if (!landed(currentReferenceMedia(target, nodes, next), match)) continue
    projected = next
    links.push({ ...match, mode: route.edgeMode })
  }
  if (!links.length) return null
  const accepted = links.length === result.inserted.length ? result : insert(links)
  return { target, links, prompt: accepted.prompt, autoReferenced: accepted.applied }
}

/** One user gesture. Publish chips and ledger together only after every new edge landed. */
export function applyCanvasAutoReference(targetId: string): void {
  const read = useGenerationCanvasStore.getState
  const before = read()
  const plan = planCanvasAutoReference(before.nodes, before.edges, targetId, isReferenceTargetBusy(useGenerationQueueStore.getState(), targetId))
  if (!plan) return
  before.captureHistory()
  const edgeIdsBefore = new Set(before.edges.map(edge => edge.id))
  withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true }, () => {
    for (const link of plan.links) read().connectNodes(link.key, targetId, link.mode)
    const after = read()
    const target = after.nodes.find(node => node.id === targetId)
    const media = target ? currentReferenceMedia(target, after.nodes, after.edges) : []
    if (!target || !plan.links.every(link => landed(media, link))) {
      const added = after.edges.filter(edge => !edgeIdsBefore.has(edge.id) && edge.target === targetId)
      for (const edge of added) after.disconnectEdge(edge.id)
      // Disconnect can itself clear a mode preference. Read again after the last edge has gone.
      const restored = read().nodes.find(node => node.id === targetId)
      if (restored && restored.meta !== plan.target.meta) read().updateNode(targetId, { meta: plan.target.meta })
      return
    }
    after.updateNode(targetId, {
      prompt: plan.prompt,
      meta: { ...target.meta, [CANVAS_AUTO_REFERENCED_META_KEY]: plan.autoReferenced },
    })
  })
}
