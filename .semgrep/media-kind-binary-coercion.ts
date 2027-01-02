// 规则 media-kind-binary-coercion 的测试夹具

declare function dropKindFromFile(file: File): 'image' | 'video' | 'audio' | 'model3d' | null
declare function shotTypeOf(shot: { shotKind?: 'image' | 'video' }): 'image' | 'video'

export function badImport(file: File) {
  // ruleid: media-kind-binary-coercion
  const kind = dropKindFromFile(file) === 'video' ? 'video' : 'image'
  // ruleid: media-kind-binary-coercion
  const kindConst = dropKindFromFile(file) === 'video' ? 'video' as const : 'image' as const
  return [kind, kindConst]
}

export function badImageOrVideo(slot: { mediaKind: string }) {
  // ruleid: media-kind-binary-coercion
  const a = slot.mediaKind === 'image' ? 'image' : 'video'
  // ruleid: media-kind-binary-coercion
  const b = slot.mediaKind !== 'video' ? 'image' : 'video'
  return [a, b]
}

export function goodExplicitKind(file: File): 'image' | 'video' | 'audio' | 'model3d' | null {
  const kind = dropKindFromFile(file)
  // ok: media-kind-binary-coercion
  if (kind === 'video' || kind === 'image' || kind === 'audio' || kind === 'model3d') return kind
  return null
}

export function goodBooleanFlag(isVideo: boolean) {
  // ok: media-kind-binary-coercion
  return isVideo ? 'video' : 'image'
}

export function goodShotKind(shot: { shotKind?: 'image' | 'video' }, shotKind: 'image' | 'video') {
  // ok: media-kind-binary-coercion
  const a = shot.shotKind === 'image' ? 'image' : 'video'
  // ok: media-kind-binary-coercion
  const b = (shot.shotKind ?? 'video') === 'image' ? 'image' : 'video'
  // ok: media-kind-binary-coercion
  const c = shotKind === 'video' ? 'video' : 'image'
  // ok: media-kind-binary-coercion
  const d = shotTypeOf(shot) === 'image' ? 'image' : 'video'
  const derived = shot.shotKind ?? 'video'
  // ok: media-kind-binary-coercion
  const e = derived === 'image' ? 'image' : 'video'
  return [a, b, c, d, e]
}
