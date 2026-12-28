/**
 * LLM clientId -> real canvas node id registry.
 *
 * Kept in a tiny module so session cleanup and conversation swapping do not
 * import the full canvas tool executor (which pulls optional 3D planning code).
 *
 * Resolution rules (single source of truth for prepare, approval card, execute,
 * compensation, and reconciliation):
 * 1. If the canvas already has a live node whose real `node.id === requestedId`,
 *    NEVER rewrite it via a colliding clientId alias.
 * 2. Otherwise inspect registered node ids for `requestedId` intersected with
 *    live canvas nodes:
 *    - exactly 1 live match -> resolved to that node id;
 *    - 2+ live matches -> ambiguous (never guess last-write-wins);
 *    - 0 live matches -> missing (deleted nodes do not collide or mask live ones).
 */
export type CanvasLiveNodeSummary = Readonly<{
  id: string
  title?: string | null
}>

export type CanvasAmbiguousCandidate = Readonly<{
  id: string
  title: string
}>

export type CanvasNodeReferenceResolution =
  | Readonly<{ kind: 'resolved'; nodeId: string }>
  | Readonly<{ kind: 'missing'; requestedId: string }>
  | Readonly<{ kind: 'ambiguous'; requestedId: string; candidates: readonly CanvasAmbiguousCandidate[] }>

export class CanvasAmbiguousNodeReferenceError extends Error {
  readonly code = 'capability_input_invalid' as const
  constructor(
    readonly requestedId: string,
    readonly candidates: readonly CanvasAmbiguousCandidate[],
  ) {
    const names = candidates
      .map((candidate) => (candidate.title ? `"${candidate.title}" (id: ${candidate.id})` : candidate.id))
      .join(', ')
    super(`Canvas reference "${requestedId}" matches ${candidates.length} live cards on the canvas: ${names}.`)
    this.name = 'CanvasAmbiguousNodeReferenceError'
  }
}

const clientIdRegistry = new Map<string, Set<string>>()

export function registerCanvasToolClientId(clientId: string, nodeId: string): void {
  const key = clientId.trim()
  const target = nodeId.trim()
  if (!key || !target) return
  let targets = clientIdRegistry.get(key)
  if (!targets) {
    targets = new Set<string>()
    clientIdRegistry.set(key, targets)
  }
  targets.add(target)
}

export function resetClientIdRegistry(): void {
  clientIdRegistry.clear()
}

export function resolveCanvasNodeReference(
  requestedId: string,
  liveNodes: readonly CanvasLiveNodeSummary[],
): CanvasNodeReferenceResolution {
  const id = requestedId.trim()
  if (!id) return { kind: 'missing', requestedId: '' }
  if (liveNodes.some((node) => node.id === id)) {
    return { kind: 'resolved', nodeId: id }
  }
  const registered = clientIdRegistry.get(id)
  if (!registered || registered.size === 0) {
    return { kind: 'missing', requestedId: id }
  }
  const seen = new Set<string>()
  const matches: CanvasAmbiguousCandidate[] = []
  for (const node of liveNodes) {
    if (!registered.has(node.id) || seen.has(node.id)) continue
    seen.add(node.id)
    matches.push({ id: node.id, title: (node.title ?? '').trim() })
  }
  if (matches.length === 1) {
    return { kind: 'resolved', nodeId: matches[0].id }
  }
  if (matches.length > 1) {
    return { kind: 'ambiguous', requestedId: id, candidates: matches }
  }
  return { kind: 'missing', requestedId: id }
}

export function resolveCanvasToolNodeId(
  id: string,
  liveNodes?: readonly CanvasLiveNodeSummary[],
): string {
  const trimmed = id.trim()
  if (!trimmed) return id
  if (liveNodes) {
    const resolution = resolveCanvasNodeReference(trimmed, liveNodes)
    if (resolution.kind === 'resolved') return resolution.nodeId
    if (resolution.kind === 'ambiguous') {
      throw new CanvasAmbiguousNodeReferenceError(resolution.requestedId, resolution.candidates)
    }
    return trimmed
  }
  const registered = clientIdRegistry.get(trimmed)
  if (!registered || registered.size === 0) return id
  if (registered.size === 1) return [...registered][0]!
  throw new CanvasAmbiguousNodeReferenceError(
    trimmed,
    [...registered].map((nodeId) => ({ id: nodeId, title: '' })),
  )
}
