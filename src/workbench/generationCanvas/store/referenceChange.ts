// 提示词框里的一笔改动带着画布参考一起走（Tab 连上、@ 选一张、删掉字里最后一枚头像）：这一笔把这张卡的参考改成了什么样。
//
// 撤销归提示词框那份管：框里按 ⌘Z 退的是这一笔，画布拿着这份记录把线、组连线、跟着线变的设置一起放回去（重做再放过来）。
// 不重新连一遍：重连会拿到新的编号和新的先后，@image1 就指到别的图上了。
//
// 「活值还是这一笔写下的那份」才动：按下 ⌘Z 之前，他可能已经在画布上把线删了、把别的设置改了，那些是他后来的决定。
import equal from 'fast-deep-equal'
import type { Patch } from 'immer'
import { validateReferenceEdge } from '../../../../electron/shared/canvas/edgeAdmission'
import { applyCanvasDocumentPatches, diffCanvasDocument, type CanvasPatchBatch, type PatchDirection } from '../events/canvasDocumentPatches'
import type { CanvasProjection } from '../events/canvasEventReducer'
import { resolveCanvasReferenceConnection } from '../model/canvasReferenceConnection'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

type Meta = GenerationCanvasNode['meta']
type MetaChange = Readonly<{ key: string; before: unknown; after: unknown }>
type CanvasEvent = Readonly<{ type: string; payload: Record<string, unknown> }>

export type ReferenceChange = Readonly<{
  nodeId: string
  /** 线和组连线的前后差。 */
  graph: CanvasPatchBatch
  /** 这张卡上跟着变的设置（比例、上传的参考、「连过没有」的账），逐个键记前后；别的键不在里面。 */
  meta: readonly MetaChange[]
}>

/** 跑一遍 `run`，记下它把这张卡的参考改成了什么样；什么都没改是 null。字归提示词框记，不在这里。 */
export function recordReferenceChange(read: () => CanvasProjection, nodeId: string, run: () => void): ReferenceChange | null {
  const before = read()
  run()
  const after = read()
  const graph = diffCanvasDocument(before, { nodes: before.nodes, edges: after.edges, groups: after.groups })
  const metaOf = ({ nodes }: CanvasProjection) => nodes.find((node) => node.id === nodeId)?.meta ?? {}
  const [old, now] = [metaOf(before), metaOf(after)]
  const meta = [...new Set([...Object.keys(old), ...Object.keys(now)])]
    .filter((key) => !equal(old[key], now[key]))
    .map((key) => ({ key, before: old[key], after: now[key] }))
  return graph.length || meta.length ? { nodeId, graph, meta } : null
}

function replayedMeta(live: Meta, changes: readonly MetaChange[], direction: PatchDirection): Meta {
  const next = { ...live }
  for (const { key, before, after } of changes) {
    const [from, to] = direction === 'inverse' ? [after, before] : [before, after]
    if (!equal(live?.[key], from)) continue
    if (to === undefined) delete next[key]
    else next[key] = to
  }
  return equal(live ?? {}, next) ? live : next
}

const stillAsWritten = (entity: object | undefined, written: readonly Patch[]) => written.every(({ path: [key], op, value }) =>
  key === 'updatedAt' || equal((entity as Record<string, unknown> | undefined)?.[String(key)], op === 'remove' ? undefined : value))

/** 日志里加一条线只会加在末尾：要回到原来的先后，从这张卡第一条对不上的进线起重新放一遍。 */
function edgeEvents(live: readonly GenerationCanvasEdge[], next: readonly GenerationCanvasEdge[]): CanvasEvent[] {
  const [had, wants] = [new Set(live), new Set(next)]
  const gone = live.filter((edge) => !wants.has(edge))
  const back: GenerationCanvasEdge[] = []
  for (const target of new Set([...gone, ...next.filter((edge) => !had.has(edge))].map((edge) => edge.target))) {
    const kept = live.filter((edge) => edge.target === target && wants.has(edge))
    const wanted = next.filter((edge) => edge.target === target)
    let same = 0
    while (same < kept.length && kept[same] === wanted[same]) same += 1
    gone.push(...kept.slice(same))
    back.push(...wanted.slice(same))
  }
  return [
    ...gone.map((edge) => ({ type: 'canvas.edge.removed', payload: { edge } })),
    ...back.map((edge) => ({ type: 'canvas.edge.added', payload: { edge } })),
  ]
}

/** 这一笔放回去（inverse）/ 放过来（forward）要发生的事。画布和日志都从这几件事得到结果，两边不会各算各的。 */
export function referenceReplayEvents(live: CanvasProjection, change: ReferenceChange, direction: PatchDirection): CanvasEvent[] {
  const node = live.nodes.find((candidate) => candidate.id === change.nodeId)
  if (!node) return []
  const written = direction === 'inverse' ? 'forward' : 'inverse'
  const groupsById = new Map(live.groups.map((group) => [group.id, group]))
  const graph = change.graph.map((part) => part.domain === 'groups'
    ? { ...part, updates: part.updates.filter((update) => stillAsWritten(groupsById.get(update.id), update[written])) }
    : part)
  const desired = applyCanvasDocumentPatches(live, [graph], direction)
  const nodesById = new Map(live.nodes.map((candidate) => [candidate.id, candidate]))
  const had = new Set(live.edges)
  const edges: GenerationCanvasEdge[] = []
  for (const edge of desired.edges) {
    if (!had.has(edge)) {
      const [source, target] = [nodesById.get(edge.source), nodesById.get(edge.target)]
      if (!source || !target) continue
      // 放回原来就有的线，只问合不合法；重做是又连一次，和当时一样还要放得下（中间可能已经放了别的图）。
      const admitted = direction === 'inverse'
        ? validateReferenceEdge(source, target, edge.mode)
        : resolveCanvasReferenceConnection(source, target, live.nodes, [...live.edges.filter((item) => desired.edges.includes(item)), ...edges], edge.mode, edge.targetParamKey)
      if (!admitted.ok) continue
    }
    edges.push(edge)
  }
  const meta = replayedMeta(node.meta, change.meta, direction)
  return [
    ...desired.groups.filter((group) => groupsById.get(group.id) !== group).map((group) => ({ type: 'canvas.group.updated', payload: { group } })),
    ...edgeEvents(live.edges, edges),
    ...(meta === node.meta ? [] : [{ type: 'canvas.node.updated', payload: { nodeId: node.id, patch: { meta } } }]),
  ]
}
