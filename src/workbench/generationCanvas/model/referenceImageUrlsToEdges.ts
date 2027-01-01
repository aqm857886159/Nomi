// 老参考列表只在当前画布卡仍显示同一份素材时迁成连线。历史版本或已删来源仍按保存的引用读取。
// 不给已经连着的图补第二条线也归这里：补线前按素材认已经连着，盘上早先补重了的（同一张来源卡）读出来时并掉。
import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import { connectNodes } from './graphOps'
import { hasIndexedStoryboardFrames } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { canvasReferenceAssets, type ReferenceAssetId } from '../../../../electron/shared/canvas/canvasReferenceUrl'

function currentSources(nodes: readonly GenerationCanvasNode[]) {
  const assets = canvasReferenceAssets(nodes)
  const byAsset = new Map<ReferenceAssetId, string>()
  for (const node of nodes) {
    const id = assets.ofNode(node)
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

/** 当参考用的线。首帧、尾帧线是另一种用途；接在指定输入口上的线（targetParamKey）也不算。 */
const REFERENCE_LINE_MODES: ReadonlySet<string> = new Set(['reference', 'character_ref', 'style_ref', 'composition_ref'])
const isReferenceLine = (edge: GenerationCanvasEdge) => !edge.targetParamKey && REFERENCE_LINE_MODES.has(edge.mode ?? 'reference')

/**
 * 早先打开项目时给已经连着「参考」线的卡又补了一条「角色参考」线：只留他自己那条。
 * 只并同一张来源卡到同一张卡的线：两张卡（含复制卡）各连一条是他画的，一条不删，张数由发送那头按素材并。
 * 别的组合（角色 + 风格、首帧 + 参考）是两种用途，也不动。
 */
function withoutRepeatedLines(
  nodes: readonly GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
): GenerationCanvasEdge[] {
  const pairOf = (edge: GenerationCanvasEdge) => JSON.stringify([edge.source, edge.target])
  const indexed = new Set(nodes.filter(node => hasIndexedStoryboardFrames(node.meta)).map(node => node.id))
  const taken = new Set(edges.filter(edge => isReferenceLine(edge) && (edge.mode ?? 'reference') === 'reference').map(pairOf))
  const kept = edges.filter((edge) => {
    if (edge.mode !== 'character_ref' || edge.targetParamKey || indexed.has(edge.target)) return true
    const pair = pairOf(edge)
    if (taken.has(pair)) return false
    taken.add(pair)
    return true
  })
  return kept.length === edges.length ? edges : kept
}

/**
 * 把所有节点 meta.referenceImageUrls 里「能反查到源节点」的 URL 还原成有序 character_ref 边；那张图已经有
 * 参考线连着的（从它自己或它的复制卡），只从列表里清掉。盘上同一张卡的重复线在这里并回一条。打开项目和接上没存完的那几笔都过这一处，只改内存。
 * 没有可改的 → nodes / edges 原样返回（调用方按引用判）。
 */
export function migrateReferenceImageUrlsToEdges(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): ReferenceImageUrlsMigration {
  const sourceFor = currentSources(nodes)
  const { ofNode } = canvasReferenceAssets(nodes)
  const assetOfNode = new Map(nodes.map(node => [node.id, ofNode(node) ?? node.id]))
  const pairOf = (edge: { source: string; target: string }) => JSON.stringify([assetOfNode.get(edge.source) ?? edge.source, edge.target])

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
      // 这张图已经有参考线接到这张卡上（从它自己或它的复制卡）→ URL 已经表达为线，只丢 meta。
      const pair = pairOf({ source: sourceId, target: node.id })
      if (nextEdges.some(edge => isReferenceLine(edge) && pairOf(edge) === pair)) continue
      nextEdges = connectNodes(nextEdges, sourceId, node.id, 'character_ref')
      edgesCreated += 1
    }

    if (keep.length === raw.length) return node // 没有任何 URL 被迁走（含全部反查不到）
    anyNodeChanged = true
    const nextMeta: Record<string, unknown> = { ...meta }
    if (keep.length > 0) nextMeta.referenceImageUrls = keep
    else delete nextMeta.referenceImageUrls
    return { ...node, meta: nextMeta }
  })

  // 无任何节点 meta 变更 → 返回原 nodes 引用（调用方据引用相等判幂等，不误写盘）。
  // 同理 edges：没补也没并 → 返回原 edges 引用。
  const lines = withoutRepeatedLines(nodes, edgesCreated > 0 ? nextEdges : (edges as GenerationCanvasEdge[]))
  return {
    nodes: anyNodeChanged ? mappedNodes : (nodes as GenerationCanvasNode[]),
    edges: lines,
    edgesCreated,
    metaKept,
  }
}
