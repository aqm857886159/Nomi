// 「改一块」开着时，这张卡此刻处在哪一步。纯函数，全部从节点上的版本和运行记录现算。
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { listNodeResultVersions, resultIdentity } from '../model/nodeResultLifecycle'
import type { RegionRect } from '../../../../electron/shared/imageRegion'
import { regionEditRunOf } from './regionEditRuns'

export type RegionEditView =
  | Readonly<{ kind: 'running'; startedAt: number | undefined }>
  | Readonly<{ kind: 'failed'; error: string }>
  /** 途中他换了主图：改好的那一版在历史里，换不换由他。 */
  | Readonly<{ kind: 'landed'; versionNo: number; identity: string }>
  /** 眼前这一版就是改出来的：能和改之前对比、能退回。 */
  | Readonly<{ kind: 'edited'; before: Readonly<{ identity: string; url: string }> }>
  | Readonly<{ kind: 'draw'; hasRect: boolean }>

const madeBy = (run: GenerationNodeRunRecord, identity: string): boolean =>
  run.resultId === identity || Boolean(run.resultIds?.includes(identity))

export function regionEditView(node: GenerationCanvasNode, since: number, draft: Readonly<{ rect: RegionRect | null }>): RegionEditView {
  const run = regionEditRunOf(node)
  const latest = node.runs?.[0]
  if (run?.phase === 'active') {
    // 准入前只有进度、还没有记录：先不报时间，不拿上一次的顶。
    return { kind: 'running', startedAt: node.runs?.find((entry) => entry.status === 'queued' || entry.status === 'running')?.startedAt }
  }
  const settled = latest?.attempt?.editedFrom && (latest.completedAt ?? latest.updatedAt) >= since ? latest : undefined
  if (settled?.status === 'error') return { kind: 'failed', error: settled.error || '' }

  const versions = listNodeResultVersions(node)
  const current = node.result ? resultIdentity(node.result) : ''
  if (settled?.status === 'success') {
    const landed = versions.find((version) => madeBy(settled, resultIdentity(version)))
    if (landed && resultIdentity(landed) !== current) return { kind: 'landed', versionNo: landed.versionNo, identity: resultIdentity(landed) }
  }
  const editedFrom = node.runs?.find((entry) => entry.status === 'success' && entry.attempt?.editedFrom && madeBy(entry, current))?.attempt?.editedFrom
  const before: GenerationNodeResult | undefined = editedFrom ? versions.find((version) => resultIdentity(version) === editedFrom) : undefined
  if (editedFrom && before?.url) return { kind: 'edited', before: { identity: editedFrom, url: before.url } }
  return { kind: 'draw', hasRect: draft.rect !== null }
}
