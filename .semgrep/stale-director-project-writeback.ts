// 规则 stale-director-project-writeback 的测试夹具

declare const DIRECTOR_PROJECT_META_KEY: unique symbol
declare function updateNode(id: string, patch: unknown): void
declare function addDirectorOutput(id: string, output: unknown): void

export function badWriteback(nodeId: string, freshMeta: Record<string, unknown>, project: unknown) {
  updateNode(nodeId, {
    // ruleid: stale-director-project-writeback
    meta: { ...freshMeta, [DIRECTOR_PROJECT_META_KEY]: project },
  })
}

export function badDirectAssign(meta: Record<PropertyKey, unknown>, project: unknown) {
  // ruleid: stale-director-project-writeback
  meta[DIRECTOR_PROJECT_META_KEY] = project
}

export function goodRegistryWrite(nodeId: string, assetUrl: string) {
  // ok: stale-director-project-writeback
  addDirectorOutput(nodeId, { kind: 'image', value: { assetUrl } })
}

export function goodReadOnly(meta: Record<PropertyKey, unknown>) {
  // ok: stale-director-project-writeback
  return meta[DIRECTOR_PROJECT_META_KEY]
}
