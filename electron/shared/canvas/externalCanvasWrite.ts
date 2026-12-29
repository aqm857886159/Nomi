// 外部写画布（MCP / 能力核）落到「当前画布」上的唯一规则——渲染层 store 与盘上项目共用。
//
// 外部写入的形状是「读整张图（base）→ 算出整张新图（next）→ 写回」。读和写之间画布可能已经变了：
// 生成结局落地（钱已经花了）、用户新建 / 改了节点。整张 next 直接覆盖会把这些一起抹掉。
// 所以写回只把 base → next 里**外部自己改了的东西**放到当前画布上（按 id 三方合并）：
// - 外部新增的节点 / 边 / 组：加上（当前已有同 id 的不重复加）；
// - 外部删掉的：从当前删掉；
// - 外部改了的字段：只写那几个字段；当前画布已经没有这个节点（用户删了）就不复活；
// - 外部没碰的、以及读图之后才出现的节点 / 边 / 组：保持当前的样子；
// - 节点上的事实层（landedNodeFields：运行态 / 落地 / 跟主图走的媒体尺寸）外部写入永远改不动：
//   合出来的每个已有节点再过一遍 withLiveNodeFacts，以当前真实值为准（与渲染层统一提交口同一个函数）。
// - 外部新增的边过连线总闸（edgeAdmission）：目标不收这种输入的写不进来，被拒的从 `onRejectedEdges` 报出；已经在画布上的旧边不动；
// 合完把两端已不在的边去掉，免得悬挂。
import { admitNewEdges, type EdgeEndpoint, type RejectedEdge } from './edgeAdmission'
import { withLiveNodeFacts } from './landedNodeFields'

type Keyed = { id: string } & Record<string, unknown>
export type CanvasDocLike = { nodes: readonly unknown[]; edges: readonly unknown[]; groups?: readonly unknown[] }

/** 线上收到的画布文档（外部写入的 base / next）：至少要有 nodes 与 edges 两个数组。 */
export function isCanvasDocument(value: unknown): value is CanvasDocLike {
  const doc = value as Partial<CanvasDocLike> | null
  return Boolean(doc) && typeof doc === 'object' && Array.isArray(doc!.nodes) && Array.isArray(doc!.edges)
}

const isKeyed = (value: unknown): value is Keyed =>
  Boolean(value) && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string'

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

function mergeKeyed(
  base: readonly unknown[],
  next: readonly unknown[],
  current: readonly unknown[],
  keepFacts?: (patched: Keyed, current: Keyed) => Keyed,
): unknown[] {
  const baseById = new Map(base.filter(isKeyed).map((item) => [item.id, item]))
  const nextById = new Map(next.filter(isKeyed).map((item) => [item.id, item]))
  const currentIds = new Set(current.filter(isKeyed).map((item) => item.id))
  const merged: unknown[] = []
  for (const item of current) {
    if (!isKeyed(item)) { merged.push(item); continue }
    const before = baseById.get(item.id)
    const after = nextById.get(item.id)
    if (before && !after) continue // 外部删掉了
    if (!before || !after || same(before, after)) { merged.push(item); continue }
    const patched: Record<string, unknown> = { ...item }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (same(before[key], after[key])) continue
      if (key in after && after[key] !== undefined) patched[key] = after[key]
      else delete patched[key]
    }
    merged.push(keepFacts ? keepFacts(patched as Keyed, item) : patched)
  }
  for (const item of next) {
    if (isKeyed(item) && !baseById.has(item.id) && !currentIds.has(item.id)) merged.push(item) // 外部新增
  }
  return merged
}

type EdgeRecord = { id: string; source: string; target: string; mode?: string }

type Link = { id: string; source?: unknown; target?: unknown; mode?: unknown }

export function sameExternalLink(left: Link | undefined, right: Link): boolean {
  return left !== undefined && left.source === right.source && left.target === right.target && (left.mode ?? 'reference') === (right.mode ?? 'reference')
}

export function mergeExternalCanvasWrite<T extends CanvasDocLike>(input: Readonly<{
  base: CanvasDocLike
  next: CanvasDocLike
  current: T
  /** 外部新增、但过不了连线总闸的边（调用方想告诉用户 / 模型就接这个）。 */
  onRejectedEdges?: (rejected: readonly RejectedEdge[]) => void
  /**
   * 外部新增、且过了连线总闸的边——也就是这次写入里真正「连了线」的那几条（已在画布上没动过的旧边、明确标成「放回」的边都不算）。
   * 渲染层与盘上项目都只对这批边的目标重算视频画幅。
   */
  onAdmittedEdges?: (admitted: readonly EdgeRecord[]) => void
  /** 撤销 / 放回：这些边是把原来就有的边放回来（恢复语义，与 UI 的 restoreGraph 一致），不当「外部新增」过闸。 */
  restoredEdgeIds?: readonly string[]
}>): T {
  const { base, next, current } = input
  const nodes = mergeKeyed(base.nodes, next.nodes, current.nodes, withLiveNodeFacts)
  const nodeIds = new Set(nodes.filter(isKeyed).map((node) => node.id))
  const connected = mergeKeyed(base.edges, next.edges, current.edges).filter((edge) => {
    const { source, target } = edge as { source?: unknown; target?: unknown }
    return typeof source === 'string' && typeof target === 'string' && nodeIds.has(source) && nodeIds.has(target)
  })
  // 「已知旧边」= 当前画布上已有、且端点和语义没被这次外部写入改动的边（老项目里的老非法边不删，只是不再能新建），
  // 加上明确标成「放回」的边。同 id 但端点 / mode 被改了的边是外部新造的连接，必须重新过闸。
  const currentById = new Map(current.edges.filter(isKeyed).map((edge) => [edge.id, edge]))
  const known = new Set<string>(input.restoredEdgeIds ?? [])
  for (const edge of connected) {
    if (!isKeyed(edge)) continue
    const live = currentById.get(edge.id)
    if (sameExternalLink(live, edge)) known.add(edge.id)
  }
  const verdict = admitNewEdges({
    nodes: nodes.filter(isKeyed) as unknown as (EdgeEndpoint & { id: string })[],
    known,
    next: connected as unknown as EdgeRecord[],
  })
  if (verdict.rejected.length) input.onRejectedEdges?.(verdict.rejected)
  const admitted = verdict.edges.filter((edge) => !known.has(edge.id))
  if (admitted.length) input.onAdmittedEdges?.(admitted)
  // 被拒的边若原本就在画布上（外部想把它改成非法），回到画布上的原样，不整条丢掉。
  const edges = verdict.rejected.length
    ? connected.flatMap((edge) => {
        const rejected = verdict.rejected.some((item) => item.edge === (edge as unknown as EdgeRecord))
        if (!rejected) return [edge]
        const live = isKeyed(edge) ? currentById.get(edge.id) : undefined
        return live ? [live] : []
      })
    : connected
  const groups = mergeKeyed(base.groups ?? [], next.groups ?? [], current.groups ?? [])
  return { ...current, nodes, edges, groups }
}
