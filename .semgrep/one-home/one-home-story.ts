// one-home-story 规则测试夹具

declare function isValidShotIndex(n: unknown): boolean
declare function displayTitle(title: string, id: string): string

export function testStoryRules(
  node: { id: string; kind: string; title: string; shotIndex?: number },
  clip: { label: string },
  result: { type: string },
  byId: Map<string, { shotIndex?: number }>,
  identity: { shotIndex?: number } | undefined,
  id: string,
  n: number,
) {
  // ruleid: one-home-number-for-unboarded
  const num = { number: node.shotIndex }
  // ruleid: one-home-canvas-number-as-order
  const ord1 = node.shotIndex ?? Infinity
  // ruleid: one-home-canvas-number-as-order
  const ord2 = isValidShotIndex(node.shotIndex) ? node.shotIndex : 0
  // ruleid: one-home-canvas-number-as-order
  const ord3 = byId.get(id)?.shotIndex ?? null
  // ruleid: one-home-canvas-number-as-order
  const ord4 = identity?.shotIndex ?? null
  // ok: one-home-canvas-number-as-order
  const ordOk = node.shotIndex

  // ruleid: one-home-own-shot-label
  const k1 = 'generationList.shot'
  // ruleid: one-home-own-shot-label
  const k2 = `镜 ${n}`
  // ok: one-home-own-shot-label
  const k3 = 'other.key'

  // ruleid: one-home-stale-saved-name
  const s1 = { label: clip.label }
  // ruleid: one-home-stale-saved-name
  const s2 = clip.label || 'fallback'
  // ruleid: one-home-stale-saved-name
  const s3 = displayTitle(clip.label, id)
  // ok: one-home-stale-saved-name
  const s4 = displayTitle('fresh', id)

  // ruleid: one-home-own-untitled-card-name
  const u1 = 'nodePointer.untitled'
  // ruleid: one-home-own-untitled-card-name
  const u2 = node.title || node.id
  // ok: one-home-own-untitled-card-name
  const u3 = node.title || 'custom'

  return { num, ord1, ord2, ord3, ord4, ordOk, k1, k2, k3, s1, s2, s3, s4, u1, u2, u3 }
}
