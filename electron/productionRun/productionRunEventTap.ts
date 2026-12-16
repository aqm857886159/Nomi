import type { ProductionRunListChange } from '../shared/contracts/productionRunTypes'
import { productionJobOpenAs } from '../shared/productionJobOpenAs'
import { isCanvasRunId } from './canvasShotRunIndex'
import type { ProductionRunRepository } from './productionRunRepository'
import type { ProductionRun, ProductionRunSummary, RunEvent } from './productionRunTypes'

/** 普通单镜由画布队列展示，只有待核对时才进入制作列表。首读和增量共用。 */
export function inProductionRunList(run: ProductionRun): boolean {
  return !isCanvasRunId(run.runId) || run.jobs.some(job => productionJobOpenAs(job.status) === 'needs_reconcile')
}

/** 每个仓库实例独立持有。只从成功写入的路径发布，命令重放不重发旧版摘要。 */
export function createRunListPublisher(summarize: (run: ProductionRun) => ProductionRunSummary) {
  const listeners = new Set<(change: ProductionRunListChange) => void>()
  function onListChange(listener: (change: ProductionRunListChange) => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  function publish(run: ProductionRun, previous?: ProductionRun) {
    if (!listeners.size) return
    const visible = inProductionRunList(run)
    if (!visible && !(previous && inProductionRunList(previous))) return
    const change: ProductionRunListChange = visible
      ? { type: 'upsert', summary: summarize(run) }
      : { type: 'deleted', projectId: run.projectId, runId: run.runId, revision: run.revision }
    for (const listener of listeners) {
      try { listener(change) } catch { /* 窗口关闭不能让已落盘的命令变成失败，其他窗口仍需收到。 */ }
    }
  }
  return { onListChange, publish }
}

/** 系统通知及驱动消费逐条命令的完整事件，保留原有命令回调契约。 */
export function withEventTap(
  repository: ProductionRunRepository,
  onEvents?: (events: RunEvent[], run: ProductionRun) => void,
): ProductionRunRepository {
  if (!onEvents) return repository
  return {
    ...repository,
    execute: (projectId, runId, runCommand) => {
      const result = repository.execute(projectId, runId, runCommand)
      try { onEvents(result.events, result.run) } catch { /* 通知钩子不许影响制作 */ }
      return result
    },
    // 一次落盘的一串命令：每一条的事件照样按顺序广播，监听者看到的与逐条执行相同。
    executeBatch: (projectId, runId, expectedRevision, commands) => {
      const results = repository.executeBatch(projectId, runId, expectedRevision, commands)
      for (const result of results) {
        try { onEvents(result.events, result.run) } catch { /* 通知钩子不许影响制作 */ }
      }
      return results
    },
  }
}
