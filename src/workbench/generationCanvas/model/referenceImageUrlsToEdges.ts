// 老参考列表只在当前画布卡仍显示同一份素材时迁成连线。历史版本或已删来源仍按保存的引用读取。
import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import { connectNodes } from './graphOps'
import { hasIndexedStoryboardFrames } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { canvasReferenceAssets, nodeReferenceAssetId, type ReferenceAssetId } from '../../../../electron/shared/canvas/canvasReferenceUrl'

function currentSources(nodes: readonly GenerationCanvasNode[]) {
  const assets = canvasReferenceAssets(nodes)
  const byAsset = new Map<ReferenceAssetId, string>()
  for (const node of nodes) {
    const id = nodeReferenceAssetId(node)
    if (id && !byAsset.has(id)) byAsset.set(id, node.id)
  }
  return (address: string) => {
    const id = assets.identify(address)
    return id && byAsset.get(id)
  }
}

export type ReferenceImageUrlsMigration = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  /** 反查到源、建成边的 URL 数。 */
  edgesCreated: number
  /** 查不到源、保留在 meta 的 URL 数。 */
  metaKept: number
}

/**
 * 迁移闸用的预判：是否存在「能反查到画布内源节点」的 meta.referenceImageUrls。
 * 反查口径与 migrateReferenceImageUrlsToEdges 同一套（本文件是唯一 owner）——V51→V60
 * 迁移闸缺了它会把「其余字段干净、只剩数组参考」的记录误判 alreadyMigrated，永不收敛。
 */
export function hasMigratableReferenceImageUrls(nodes: readonly GenerationCanvasNode[]): boolean {
  const sourceFor = currentSources(nodes)
  for (const node of nodes) {
    if (hasIndexedStoryboardFrames(node.meta)) continue
    const raw = node.meta?.referenceImageUrls
    if (!Array.isArray(raw) || raw.length === 0) continue
    for (const value of raw) {
      const url = typeof value === 'string' ? value.trim() : ''
      const sourceId = url ? sourceFor(url) : undefined
      if (sourceId && sourceId !== node.id) return true
    }
  }
  return false
}

/**
 * 把所有节点 meta.referenceImageUrls 里「能反查到源节点」的 URL 还原成有序 character_ref 边。
 * 返回新的 nodes（被迁移节点的 meta.referenceImageUrls 清掉已建边的 URL）+ 新 edges。
 * 无任何可迁移 URL → 原样返回（edgesCreated=0）。
 */
export function migrateReferenceImageUrlsToEdges(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): ReferenceImageUrlsMigration {
  const sourceFor = currentSources(nodes)

  let nextEdges: GenerationCanvasEdge[] = [...edges]
  let edgesCreated = 0
  let metaKept = 0
  let anyNodeChanged = false

  const mappedNodes = nodes.map((node): GenerationCanvasNode => {
    if (hasIndexedStoryboardFrames(node.meta)) return node
    const meta = (node.meta || {}) as Record<string, unknown>
    const raw = meta.referenceImageUrls
    if (!Array.isArray(raw) || raw.length === 0) return node

    const keep: string[] = []
    for (const value of raw) {
      const url = typeof value === 'string' ? value.trim() : ''
      if (!url) continue
      const sourceId = sourceFor(url)
      // 反查不到源（手动上传 / 源已删）→ 保留在 meta，绝不丢已存参考。
      // 源就是自己（理论上不该发生）→ 也保留（connectNodes 会拒自连，避免静默丢）。
      if (!sourceId || sourceId === node.id) {
        keep.push(url)
        metaKept += 1
        continue
      }
      const before = nextEdges
      nextEdges = connectNodes(nextEdges, sourceId, node.id, 'character_ref')
      // connectNodes 去重：已有 (source,target,character_ref) 边 → 引用不变（幂等），URL 已表达为边，丢 meta。
      if (nextEdges !== before) edgesCreated += 1
    }

    if (keep.length === raw.length) return node // 没有任何 URL 被迁走（含全部反查不到）
    anyNodeChanged = true
    const nextMeta: Record<string, unknown> = { ...meta }
    if (keep.length > 0) nextMeta.referenceImageUrls = keep
    else delete nextMeta.referenceImageUrls
    return { ...node, meta: nextMeta }
  })

  // 无任何节点 meta 变更 → 返回原 nodes 引用（调用方据引用相等判幂等，不误写盘）。
  // 同理 edges：无新边 → 返回原 edges 引用。
  return {
    nodes: anyNodeChanged ? mappedNodes : (nodes as GenerationCanvasNode[]),
    edges: edgesCreated > 0 ? nextEdges : (edges as GenerationCanvasEdge[]),
    edgesCreated,
    metaKept,
  }
}
