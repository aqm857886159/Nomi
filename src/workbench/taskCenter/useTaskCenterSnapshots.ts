import { useEffect, useState } from 'react'
import type { ProductionRunSummary } from '../../../electron/shared/contracts/productionRunTypes'
import { getDesktopBridge, type ExportJobSnapshot } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'

type Snapshots = {
  projectId?: string | null
  productionRuns: ProductionRunSummary[]
  removedRuns: ReadonlySet<string>
  exportJobs: ExportJobSnapshot[]
}

const EMPTY: Snapshots = { productionRuns: [], removedRuns: new Set(), exportJobs: [] }

/** 先订阅，再读一次基线。两个请求独立完成，期间收到的变更立即可见。 */
export function useTaskCenterSnapshots(projectId?: string | null): Snapshots {
  const [snapshots, setSnapshots] = useState(EMPTY)

  useEffect(() => {
    const desktop = getDesktopBridge()
    setSnapshots(EMPTY)
    if (!projectId || !desktop) return
    let active = true
    const runs = new Map<string, ProductionRunSummary>()
    const removed = new Map<string, number>()
    const jobs = new Map<string, ExportJobSnapshot>()
    let productionRuns: ProductionRunSummary[] = []
    let removedRuns = EMPTY.removedRuns
    let exportJobs: ExportJobSnapshot[] = []

    function showRuns() {
      productionRuns = [...runs.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      removedRuns = removed.size ? new Set(removed.keys()) : EMPTY.removedRuns
      setSnapshots({ projectId, productionRuns, removedRuns, exportJobs })
    }
    function showJobs() {
      exportJobs = [...jobs.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      setSnapshots({ projectId, productionRuns, removedRuns, exportJobs })
    }
    function acceptRun(run: ProductionRunSummary) {
      if (run.projectId !== projectId) return false
      if (run.revision <= (runs.get(run.runId)?.revision ?? removed.get(run.runId) ?? -1)) return false
      removed.delete(run.runId)
      runs.set(run.runId, run)
      return true
    }

    const stopRuns = desktop.productionRuns?.onChange(projectId, change => {
      if (!active) return
      if (change.type === 'upsert') {
        if (acceptRun(change.summary)) showRuns()
        return
      }
      if (change.projectId !== projectId) return
      const { runId, revision } = change
      if (revision < (runs.get(runId)?.revision ?? removed.get(runId) ?? -1)) return
      removed.set(runId, revision)
      runs.delete(runId)
      showRuns()
    })
    const stopJobs = desktop.exports?.onEvent(event => {
      const { snapshot } = event
      if (!active || event.projectId !== projectId || snapshot.projectId !== projectId) return
      const previous = jobs.get(snapshot.id)
      if (previous && previous.updatedAt > snapshot.updatedAt) return
      jobs.set(snapshot.id, snapshot)
      showJobs()
    })

    void desktop.productionRuns?.list(projectId).then(rows => {
      if (!active) return
      for (const row of rows) acceptRun(row)
      showRuns()
    }).catch(error => {
      if (active) logRendererWarn('task-center-runs-refresh-failed', { projectId }, error)
    })
    void desktop.exports?.list().then(rows => {
      if (!active) return
      // 导出没有修订号，同毫秒内的多次更新以推送顺序为准。
      for (const row of rows) {
        if (row.projectId === projectId && !jobs.has(row.id)) jobs.set(row.id, row)
      }
      showJobs()
    }).catch(error => {
      if (active) logRendererWarn('task-center-exports-refresh-failed', { projectId }, error)
    })

    return () => {
      active = false
      stopRuns?.()
      stopJobs?.()
    }
  }, [projectId])

  return snapshots.projectId === projectId ? snapshots : EMPTY
}
