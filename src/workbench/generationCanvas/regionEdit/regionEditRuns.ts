// 「改一块」在运行记录上的事实：全部从 `attempt.editedFrom` 现算，节点上不另存一份。老记录、普通发送没有这一栏 → 都不是。
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { isLiveGenerationStatus, isLiveRun } from '../store/runRecordHelpers'
import { resultIdentity } from '../model/nodeResultLifecycle'

/** 改的那一版已经不是当前图了（途中他换了主图）：新的一版只进版本历史，不顶掉他后来选的。 */
export function editedVersionReplaced(run: GenerationNodeRunRecord | undefined, current: GenerationNodeResult | undefined): boolean {
  const editedFrom = run?.attempt?.editedFrom
  return Boolean(editedFrom && current && resultIdentity(current) !== editedFrom)
}

/** 最近一次运行就是改一块、而且没成：图还在，节点照成功画，原因只由图上那条小条说。 */
export function failedRegionEditOf(runs: readonly GenerationNodeRunRecord[] | undefined): { editedFrom: string; error: string } | null {
  const latest = runs?.[0]
  const editedFrom = latest?.status === 'error' ? latest.attempt?.editedFrom : undefined
  return editedFrom ? { editedFrom, error: latest?.error || '' } : null
}

/** 这次改一块没拿到图、后来又找回来了（等待超时后取回）：那次运行已收成成功。 */
export function regionEditLandedSince(runs: readonly GenerationNodeRunRecord[] | undefined, since: number): boolean {
  return Boolean(runs?.some((run) => run.attempt?.editedFrom && run.status === 'success' && run.startedAt >= since))
}

/** 眼下这次是不是改一块：在路上（准入前只有进度带着它，准入后记录也带着），或最近一次就是它、没成。 */
export function regionEditRunOf(node: Pick<GenerationCanvasNode, 'status' | 'progress' | 'runs'>): { editedFrom: string; phase: 'active' } | { editedFrom: string; phase: 'failed'; error: string } | null {
  if (isLiveGenerationStatus(node.status)) {
    const runId = node.progress?.runId
    const owner = node.runs?.find((run) => runId ? run.id === runId : isLiveRun(run))
    const editedFrom = (runId ? node.progress?.editedFrom : undefined) || owner?.attempt?.editedFrom
    return editedFrom ? { editedFrom, phase: 'active' } : null
  }
  const failed = failedRegionEditOf(node.runs)
  return failed ? { ...failed, phase: 'failed' } : null
}
