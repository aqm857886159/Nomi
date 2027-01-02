// 规则 reference-preview-as-separate-ref 的测试夹具

declare function resultUrl(entry: { url?: string; thumbnailUrl?: string }): string
declare function identify(url: string): string
declare function spendReferenceKey(ref: unknown): string

// 1. 手写 thumbnailUrl -> 原图地址映射表
export function badThumbMap(nodes: Array<{ result?: { url?: string; thumbnailUrl?: string } }>) {
  const map = new Map<string, string>()
  for (const node of nodes) {
    const entry = node.result
    if (!entry) continue
    const thumb = typeof entry.thumbnailUrl === 'string' ? entry.thumbnailUrl.trim() : ''
    const full = resultUrl(entry)
    // ruleid: reference-preview-as-separate-ref
    if (thumb && full && thumb !== full) map.set(thumb, full)
  }
  return map
}

// 2. 用 [providerUrl, url, thumbnailUrl] 裸反查源节点
export function badSourceByUrl(node: { id: string; result?: { providerUrl?: string; url?: string; thumbnailUrl?: string } }) {
  const sourceByUrl = new Map<string, string>()
  // ruleid: reference-preview-as-separate-ref
  for (const candidate of [node.result?.providerUrl, node.result?.url, node.result?.thumbnailUrl]) {
    if (candidate) sourceByUrl.set(candidate, node.id)
  }
  return sourceByUrl
}

// 3. 参考统计用裸 fill.url 放 Set 去重
export function badRawUrlSet(fills: Array<{ fill: { url?: string } }>) {
  // ruleid: reference-preview-as-separate-ref
  const seen = new Set(fills.flatMap(({ fill }) => (fill.url ? [fill.url] : [])))
  return seen
}

// 4. 参考上限直接按裸数组长度比
export function badRefLengthCheck(referenceMax: number | undefined, candidate: { references: unknown[] }) {
  // ruleid: reference-preview-as-separate-ref
  if (referenceMax !== undefined && candidate.references.length > referenceMax) {
    throw new Error('too many')
  }
}

// 合法：按素材身份归一去重
export function goodIdentifiedSet(fills: Array<{ fill: { url?: string } }>) {
  const pictureOf = (url: string) => identify(url) ?? url
  // ok: reference-preview-as-separate-ref
  const seen = new Set(fills.flatMap(({ fill }) => (fill.url ? [pictureOf(fill.url)] : [])))
  return seen
}

// 合法：按 spendReferenceKey 计数再比上限
export function goodRefCountCheck(referenceMax: number | undefined, candidate: { references: unknown[] }) {
  const referenceCount = new Set(candidate.references.map(spendReferenceKey)).size
  // ok: reference-preview-as-separate-ref
  if (referenceMax !== undefined && referenceCount > referenceMax) {
    throw new Error('too many')
  }
}

// 合法：界面展示取封面图，不用于参考身份映射
export function goodDisplayCover(result?: { url?: string; thumbnailUrl?: string }) {
  // ok: reference-preview-as-separate-ref
  return result?.thumbnailUrl || result?.url || ''
}
