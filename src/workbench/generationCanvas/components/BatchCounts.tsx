import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { classifyGenerationScope } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import { WorkbenchButton } from '../../../design'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { scopeFactsOf } from '../runner/generationScopeFacts'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { batchPlacement } from './batchPlacement'
import { canBatchRetryNode, runGroupGenerate } from './groupGenerate'
import { guardConfirmButtonKey } from '../spend/confirmEnter'

type Retry = { count: number; explicit: boolean; run: () => void }

export function BatchCounts({ done, failed, retry }: { done: number; failed: number; retry?: Retry }): JSX.Element {
  const { t } = useTranslation()
  const failure = t('generationCommon.batchPlan.failedCount', { count: failed })
  const label = retry && t('generationCommon.batchPlan.retryFailed', { count: retry.count })
  return (
    <span data-batch-counts className="shrink-0 whitespace-nowrap text-caption tabular-nums text-nomi-ink-60" aria-live="polite">
      <span className={done ? 'text-workbench-success' : undefined}>{t('generationCommon.batchPlan.doneCount', { count: done })}</span>
      {failed > 0 ? <> · {retry ? (
        <WorkbenchButton
          variant="text" size="sm" data-batch-retry aria-label={label} title={label}
          className="font-normal text-workbench-danger underline decoration-dotted underline-offset-2 hover:text-workbench-danger hover:decoration-solid"
          onPointerDown={event => event.stopPropagation()}
          onKeyDown={guardConfirmButtonKey}
          onClick={event => { event.stopPropagation(); retry.run() }}
        >{retry.explicit ? label : failure}</WorkbenchButton>
      ) : <span className="text-workbench-danger">{failure}</span>}</> : null}
    </span>
  )
}

/**
 * 画布分组框 / 列表分区的计数：数的是这组里的「画布卡」（可含任意独立卡、变体、非分镜卡），
 * 不是分镜的「镜」（分镜镜由 `storyboardRowStatus.isShotRowCompleted` 统一判），所以不与分镜口径合并；
 * 底层「有没有可用成品」仍经 `scopeFactsOf` 读同一个 `hasUsableResult`，重出失败不倒退。
 */
export function GroupBatchCounts({ ids, origin }: {
  ids: readonly string[]
  origin: { kind: 'list'; key: string } | { kind: 'frame'; groupId: string }
}): JSX.Element {
  const runs = useProductionCanvasLandingStore(state => state.runs)
  const nodes = useGenerationCanvasStore(useShallow(state => ids.flatMap(id => selectCanvasNodeById(state, id) ?? [])))
  const items = scopeFactsOf({ nodes, edges: [] }, { runs }).items
  const rows = classifyGenerationScope('group', items)
  const hasResultIds = new Set(items.filter(item => item.generatable && item.hasResult).map(item => item.id))
  const doneRows = rows.filter(row => row.reason === 'done')
  const doneCount = rows.filter(row => row.reason === 'done' || hasResultIds.has(row.id)).length
  const failed = rows.filter(row => row.reason === 'failed')
  const failedIds = new Set(failed.map(row => row.id))
  const eligible = nodes.filter(node => failedIds.has(node.id) && canBatchRetryNode(node))
  const retry = eligible.length ? {
    count: eligible.length,
    explicit: eligible.length === failed.length && doneRows.some(row => row.state === 'checked'),
    run: () => runGroupGenerate(ids, batchPlacement(origin), 'retry-failed'),
  } : undefined
  return <BatchCounts done={doneCount} failed={failed.length} retry={retry} />
}
