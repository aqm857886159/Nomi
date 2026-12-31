import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { queueRunRecordId, useGenerationQueueStore } from './generationQueueStore'
import { stopUnsentTask } from './localTaskControl'

/**
 * 主进程说这几笔停住了：供应商从来没收下，不会再发、没花钱（谁喊的停都从这里回来）。
 * 还没轮到的当场记成取消，不等 worker 轮到它；已经轮到、正等供应商的，叫醒等着的那一次，由它自己收尾。
 * 重开项目以后没有人在等它了，卡上那条「可找回」取不回任何东西，直接拿掉。
 */
export function settleWithdrawnShots(notice: { projectId: string; runRecordIds: readonly string[] }): void {
  const withdrawn = new Set(notice.runRecordIds)
  const { entries, batches, markSettled } = useGenerationQueueStore.getState()
  for (const entry of entries) {
    const batch = batches[entry.batchId]
    const runRecordId = queueRunRecordId(batch, entry)
    if (batch?.projectId !== notice.projectId || !runRecordId || !withdrawn.has(runRecordId)) continue
    if (entry.state === 'queued') markSettled(entry.batchId, entry.nodeId, 'cancelled', { countsTowardBrake: false })
    else if (entry.state === 'running') {
      stopUnsentTask(entry.nodeId, runRecordId)
      withdrawn.delete(runRecordId)
    }
  }
  const canvas = useGenerationCanvasStore.getState()
  if (canvas.projectId !== notice.projectId) return
  for (const node of canvas.nodes) {
    for (const run of node.runs ?? []) {
      if (withdrawn.has(run.id)) canvas.applyRunOutcome(node.id, { kind: 'attempt-refused', runId: run.id })
    }
  }
}
