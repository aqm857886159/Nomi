import { splitFailedRetries } from './retryFailedRows'
import type { TaskCenterRow } from './taskCenterEntries'
import type { TaskCenterGroup } from './taskCenterProjection'

type BatchGroupView = {
  batchId: string
  rows: TaskCenterRow[]
  doneCount: number
  totalCount: number
  progressPercent: number
  hasActive: boolean
  cancellableCount: number
  retryableFailedCount: number
  dominantGroup: TaskCenterGroup
}

export function buildBatchGroups(generationRows: readonly TaskCenterRow[]): {
  batchGroups: BatchGroupView[]
  standaloneRows: TaskCenterRow[]
} {
  const byBatch = new Map<string, TaskCenterRow[]>()
  const standaloneRows: TaskCenterRow[] = []
  for (const row of generationRows) {
    if (row.isBatchMember) {
      const list = byBatch.get(row.batchId)
      if (list) list.push(row)
      else byBatch.set(row.batchId, [row])
    } else {
      standaloneRows.push(row)
    }
  }
  const batchGroups: BatchGroupView[] = []
  for (const [batchId, rows] of byBatch.entries()) {
    const doneCount = rows.filter((row) => row.group === 'done').length
    const totalCount = Math.max(rows.length, rows[0]?.batchTotal ?? rows.length)
    let sumPercent = 0
    for (const row of rows) {
      if (row.group === 'done') sumPercent += 100
      else if (row.group === 'running' && typeof row.percent === 'number') {
        sumPercent += Math.max(0, Math.min(100, row.percent))
      }
    }
    const progressPercent = totalCount > 0 ? Math.round(sumPercent / totalCount) : 0
    const hasActive = rows.some((row) => row.group !== 'done')
    const cancellableCount = rows.filter((row) => row.cancel === 'free').length
    const failedRetries = splitFailedRetries(rows)
    const retryableFailedCount = failedRetries.regenerate.length + failedRetries.oneOffs.length
    const dominantGroup: TaskCenterGroup = rows.some((r) => r.group === 'attention')
      ? 'attention'
      : rows.some((r) => r.group === 'running')
        ? 'running'
        : rows.some((r) => r.group === 'queued')
          ? 'queued'
          : 'done'
    batchGroups.push({
      batchId,
      rows,
      doneCount,
      totalCount,
      progressPercent,
      hasActive,
      cancellableCount,
      retryableFailedCount,
      dominantGroup,
    })
  }
  batchGroups.sort((a, b) => Number(b.hasActive) - Number(a.hasActive))
  return { batchGroups, standaloneRows }
}
