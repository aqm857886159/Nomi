// 后台写回（自检结论、上游快照、结果地址自愈与回填、拆解进度）：不是谁的一步编辑。
// 经 `applyRunOutcome({ kind: 'writeback' })` 落，和出图落地一样记一笔「落地」，撤销 / 重做按顺序叠回。
// 记的只是这一笔改了哪几项——整份 meta 叠回去会把他刚撤掉的参数一起带回来。
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'

export type WritebackPatch = Partial<Pick<GenerationCanvasNode, 'meta' | 'result' | 'history' | 'size'>>
/** `screenOnly`：只上屏的派生预览，不存盘、不记日志（下次打开还能再要一份）。 */
export type NodeWriteback = Readonly<{ kind: 'writeback'; patch: WritebackPatch; screenOnly?: boolean; transient?: never; runId?: never }>
export type LandedWriteback = Readonly<{
  kind: 'written'
  /** 写回那一刻卡上是哪一版：meta 说的是它，撤回到别的版本不沾。 */
  forResult?: string
  meta?: Record<string, unknown>
  droppedMeta?: string[]
  /** [换掉的版本号, 换上的那一版]；没有版本号 = 原来没有结果。 */
  results?: [string | undefined, GenerationNodeResult][]
  size?: GenerationCanvasNode['size']
}>

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

export function writtenRecord(before: GenerationCanvasNode, after: GenerationCanvasNode): LandedWriteback | undefined {
  const keys = Object.keys({ ...before.meta, ...after.meta }).filter((key) => !same(before.meta?.[key], after.meta?.[key]))
  const meta = Object.fromEntries(keys.filter((key) => after.meta?.[key] !== undefined).map((key) => [key, after.meta![key]]))
  const droppedMeta = keys.filter((key) => after.meta?.[key] === undefined)
  const results: [string | undefined, GenerationNodeResult][] = []
  if (after.result && after.result !== before.result) results.push([before.result?.id, after.result])
  after.history?.forEach((entry, index) => {
    if (before.history?.includes(entry)) return
    const from = before.history?.find((prior) => prior.id === entry.id) ?? before.history?.[index]
    results.push([from?.id, entry])
  })
  const size = same(before.size, after.size) ? undefined : after.size
  if (!keys.length && !results.length && !size) return undefined
  return { kind: 'written', ...(before.result ? { forResult: before.result.id } : {}), ...(size ? { size } : {}),
    ...(Object.keys(meta).length ? { meta } : {}), ...(droppedMeta.length ? { droppedMeta } : {}), ...(results.length ? { results } : {}) }
}

export function writtenPatch(node: GenerationCanvasNode, written: LandedWriteback): WritebackPatch {
  const patch: WritebackPatch = {}
  // 卡上还是写回时那一版，或就是它换上去的那一版。
  const sameVersion = node.result?.id === written.forResult || Boolean(written.results?.some(([, entry]) => entry.id === node.result?.id))
  if ((written.meta || written.droppedMeta) && sameVersion) {
    const meta: Record<string, unknown> = { ...node.meta, ...written.meta }
    for (const key of written.droppedMeta ?? []) delete meta[key]
    patch.meta = meta
  }
  if (written.size && sameVersion) patch.size = written.size
  const swaps = new Map(written.results?.filter(([from]) => from !== undefined))
  const first = written.results?.find(([from]) => from === undefined)?.[1]
  const result = node.result ? swaps.get(node.result.id) : first
  if (result) patch.result = result
  if (node.history?.length) {
    if (node.history.some((entry) => swaps.has(entry.id))) patch.history = node.history.map((entry) => swaps.get(entry.id) ?? entry)
  } else if (first && !node.result) patch.history = [first]
  return patch
}
