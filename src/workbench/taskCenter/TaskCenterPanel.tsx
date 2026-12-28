// 任务中心面板（D2a 拍板稿：按批分组 + 一镜一行缩略图 + ▾ 折叠历次重试 + 样片直出高清 + 简洁今日账单底栏）。
// 只负责画；分组/排序/可取消性/今日账单判定全在纯函数 taskCenterEntries.ts（可单测）。
import React, { type JSX } from 'react'
import { useGenerationFeedbackClock } from '../observability/useGenerationFeedback'
import { useTranslation } from 'react-i18next'
import { Portal } from '@mantine/core'
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconProgress,
  IconX,
} from '@tabler/icons-react'
import type { ExportJobSnapshot } from '../../../electron/shared/contracts/exportJobManager'
import { loadExportPlayback, runExportJobTaskAction, type ExportPlayback } from './exportJobTaskAction'
import { AssetPreviewDialog } from '../assets/AssetPreviewDialog'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { requestTaskCancel } from '../generationCanvas/runner/localTaskControl'
// 重试与出高清复用既有链路（单发 confirmAndRunNode / 批量 confirmAndRunPlan），不另起一套付费路径。
import { confirmAndRunNode } from '../generationCanvas/runner/generationRunController'
// 重新拉取与节点上那颗按钮同一条路（查询，不花钱），项目身份在点击这一刻签发。
import { recoverNodeResult } from '../generationCanvas/runner/recoverTaskActions'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { retryFailedGenerationRows, splitFailedRetries } from './retryFailedRows'
import { buildTaskCenterView, summarizeTaskCenterRows, type TaskCenterRow, type TaskCenterView } from './taskCenterEntries'
import { formatCreditValue } from '../generationCanvas/spend/sendCostFormat'
import { notify } from '../../ui/notificationPolicy'
import {
  DesignEmptyState,
  DesignProgress,
  ICON_TIERS,
  NOMI_OVERLAY_Z_INDEX,
  NomiLoadingMark,
  NomiSegmented,
  useFloatingOutsideDismiss,
  WorkbenchButton,
  WorkbenchIconButton,
} from '../../design'
import { currentWorkbenchFloatingTopOffset } from '../../ui/app-shell/windowChrome'
import type { ProductionRunSummary } from '../../../electron/shared/contracts/productionRunTypes'
import {
  TASK_CENTER_GROUPS,
  type TaskCenterGroup,
  type TaskCenterHistoryAttempt,
  type TaskCenterProjection,
} from './taskCenterProjection'
import { buildProductionRunTaskRows, productionRunTaskLabels } from './productionRunTaskCenter'
import { buildExportJobTaskRows, exportJobTaskLabels, withPreviewExport } from './exportJobTaskCenter'
import { dismissPreviewExportSuccess } from '../preview/previewExportFeedback'
import { requestPreviewExportCancel, usePreviewExportState } from '../preview/previewExportRequest'
import { ProductionRunTaskCard } from '../production/ProductionRunTaskCard'
import { useProductionStatus } from '../production/useProductionStatus'
import { logRendererError } from '../../desktop/rendererLog'
import { TaskRow } from './TaskCenterRow'
import type { TaskCenterFailureLead } from './taskCenterProjection'
import { focusNodeReferencesWhenReady, openModelAccess, openNodeModelPickerWhenReady, customCallTargetOf, openCustomCallScript } from '../observability/failureActionPorts'
import { viewNodeInCanvas } from '../generation/list/generationListSource'
import { setTaskCenterOverlayRect, useTaskCenterOverlayStore } from './taskCenterOverlayStore'

export { TaskRow }

const PANEL_WIDTH = 380
const RIGHT_OFFSET = 12
const EMPTY_VIEW: TaskCenterView = {
  rows: [],
  summary: { running: 0, queued: 0, attention: 0, failed: 0, cancellable: 0 },
  todayLedger: { spentCredits: 0, refundedCount: 0, hasReceipts: false },
}

type Props = {
  projectId?: string | null
  opened: boolean
  onClose: () => void
  productionRuns: readonly ProductionRunSummary[]
  exportJobs: readonly ExportJobSnapshot[]
  onRevealProductionRun?: (projectId: string, runId: string) => void
  /** 点某一行 → 切到生成区并选中该节点。 */
  onRevealNode?: (nodeId: string) => void
}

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

function buildBatchGroups(generationRows: readonly TaskCenterRow[]): {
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
    const retryableFailedCount = failedRetries.regenerate.length + failedRetries.sampleFinals.length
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

export function TaskCenterPanel({ projectId, opened, onClose, productionRuns, exportJobs, onRevealProductionRun, onRevealNode }: Props): JSX.Element | null {
  const { t, i18n } = useTranslation()
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const [panelNode, setPanelNode] = React.useState<HTMLDivElement | null>(null)
  const attachPanelRef = React.useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node
    setPanelNode(node)
  }, [])
  const [actionErrors, setActionErrors] = React.useState<Record<string, string>>({})
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({})
  const [filter, setFilter] = React.useState<'all' | 'failed'>('all')
  // 渲染时现算，别提到模块作用域：模块常量在 import 那一刻定死，拿不到 platform 就悄悄
  // 回落成 mac 的 64px，Windows 上浮卡上移 32px 贴进自绘窗口栏（issue #58 同因）。
  const topOffset = currentWorkbenchFloatingTopOffset()
  const entries = useGenerationQueueStore((state) => state.entries)
  const batches = useGenerationQueueStore((state) => state.batches)
  // 面板全程挂载（关着也订阅，见 TaskCenterButton）；只按 id 取任务行数据、不读 position
  // → 位置稳定投影，拖动期这个常挂订阅者不再每帧重渲（suspect #1）。cancel/retry 处理器仍走
  // getState().nodes 拿真节点，不受投影影响。
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const now = useGenerationFeedbackClock(opened)
  const production = useProductionStatus({ enabled: opened })
  const [playback, setPlayback] = React.useState<ExportPlayback>()
  const pendingPlay = React.useRef(0)
  const invalidatePlayback = React.useCallback(() => { pendingPlay.current++ }, [])
  React.useLayoutEffect(() => {
    setPlayback(undefined)
    return invalidatePlayback
  }, [projectId, opened, invalidatePlayback])
  React.useEffect(() => {
    if (!playback) return
    const close = () => setPlayback(undefined)
    if (playback.signal.aborted) close()
    else playback.signal.addEventListener('abort', close)
    return () => playback.signal.removeEventListener('abort', close)
  }, [playback])

  React.useEffect(() => {
    if (!opened || playback) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [opened, onClose, playback])

  React.useLayoutEffect(() => {
    if (!opened || !panelNode) {
      setTaskCenterOverlayRect(null)
      return undefined
    }
    const syncRect = () => {
      const box = panelNode.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) {
        setTaskCenterOverlayRect(null)
        return
      }
      setTaskCenterOverlayRect({
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        left: Math.round(box.left),
        right: Math.round(box.right),
      })
    }
    syncRect()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncRect) : null
    observer?.observe(panelNode)
    window.addEventListener('resize', syncRect)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', syncRect)
      setTaskCenterOverlayRect(null)
    }
  }, [opened, panelNode])

  const { getFloatingProps } = useFloatingOutsideDismiss({
    open: opened && !playback,
    floating: panelRef,
    isInside: (target) => target instanceof Element && Boolean(target.closest('[data-task-center-trigger]')),
    onDismiss: () => onClose(),
  })

  const view = React.useMemo(
    () => (opened ? buildTaskCenterView({ projectId, entries, batches, nodes, fallbackTitle: t('taskCenter.untitledShot'), now }) : EMPTY_VIEW),
    [opened, projectId, entries, batches, nodes, t, now],
  )
  // 整卡落后时先展示最新摘要，只有当前打开的那一份需要再取详情。
  const { run: detail, requestedRunId, loadRun } = production.production
  const detailId = opened && detail?.projectId === projectId ? detail?.runId : undefined
  const listed = detailId ? productionRuns.find(item => item.runId === detailId) : undefined
  const newerRevision = listed && detail && listed.revision > detail.revision ? listed.revision : undefined
  const navigatingAway = Boolean(requestedRunId && requestedRunId !== detailId)
  React.useEffect(() => {
    if (navigatingAway) return
    if (newerRevision !== undefined && projectId && detailId) void loadRun(projectId, detailId)
  }, [detailId, loadRun, newerRevision, projectId, navigatingAway])
  const openedRunId = production.view && newerRevision === undefined ? listed?.runId : undefined
  const openedGroup = production.view?.group
  const productionRows = React.useMemo(
    () => buildProductionRunTaskRows(
      productionRuns,
      productionRunTaskLabels((key, options) => t(key, options)),
      openedRunId && openedGroup ? { runId: openedRunId, group: openedGroup } : undefined,
    ),
    [productionRuns, t, openedRunId, openedGroup],
  )
  const jobRows = React.useMemo(() => buildExportJobTaskRows(exportJobs, exportJobTaskLabels((key) => t(key))), [exportJobs, t])
  const preview = usePreviewExportState(opened)
  const openRequest = useTaskCenterOverlayStore((state) => state.openRequestSeq)
  const seenRequest = React.useRef(openRequest)
  React.useLayoutEffect(() => {
    if (!opened || !panelNode || seenRequest.current === openRequest) return
    if (filter === 'failed') {
      setFilter('all')
      return
    }
    seenRequest.current = openRequest
    panelNode.querySelector('[data-preview-export]')?.scrollIntoView?.({ block: 'nearest' })
  }, [opened, panelNode, openRequest, filter])

  if (!opened) return null
  if (playback && !playback.signal.aborted) {
    return <AssetPreviewDialog asset={playback.asset} exportMarkers={playback.markers} onClose={() => setPlayback(undefined)} />
  }

  const exportRows = withPreviewExport(jobRows, projectId, preview, t)
  const nonGenerationRows: TaskCenterProjection[] = [...productionRows, ...exportRows]
  const allRows: TaskCenterProjection[] = [...view.rows, ...nonGenerationRows]
  const summary = summarizeTaskCenterRows(allRows, view.summary.pausedBatchId)
  const networkPaused = summary.pausedBatchId && batches[summary.pausedBatchId]?.pauseReason === 'network'
  const isActiveFailedRow = (row: TaskCenterProjection): boolean =>
    row.outcome === 'error' && !row.recoverable && !row.historical
  const activeFilter = summary.failed > 0 ? filter : 'all'
  const visibleGenerationRows = activeFilter === 'failed' ? view.rows.filter(isActiveFailedRow) : view.rows
  const visibleNonGenerationRows = activeFilter === 'failed' ? nonGenerationRows.filter(isActiveFailedRow) : nonGenerationRows
  const doneCount = allRows.filter((row) => row.group === 'done' && !isActiveFailedRow(row)).length
  const summaryParts = [
    summary.attention > 0 ? t('taskCenter.summary.attention', { count: summary.attention }) : '',
    summary.running > 0 ? t('taskCenter.summary.running', { count: summary.running }) : '',
    summary.queued > 0 ? t('taskCenter.summary.queued', { count: summary.queued }) : '',
    summary.failed > 0 ? t('taskCenter.summary.failed', { count: summary.failed }) : '',
    doneCount > 0 ? t('taskCenter.summary.done', { count: doneCount }) : '',
  ].filter(Boolean)

  const { batchGroups, standaloneRows } = buildBatchGroups(visibleGenerationRows)
  const hasActiveBatch = batchGroups.some((group) => group.hasActive)
  const standaloneHasActive = standaloneRows.some((row) => row.group !== 'done')
  const standaloneDefaultCollapsed = hasActiveBatch && !standaloneHasActive
  const isStandaloneCollapsed = collapsedGroups.__standalone ?? standaloneDefaultCollapsed
  const standaloneFailedRetries = splitFailedRetries(standaloneRows)
  const standaloneRetryableFailedCount = standaloneFailedRetries.regenerate.length + standaloneFailedRetries.sampleFinals.length
  const standaloneCancellableCount = standaloneRows.filter((row) => row.cancel === 'free').length
  const standaloneNeedsAttentionRows = standaloneRows.filter((row) => row.group !== 'done' || isActiveFailedRow(row))
  const standaloneCompletedRows = standaloneRows.filter((row) => row.group === 'done' && !isActiveFailedRow(row))

  const toggleGroup = (key: string, defaultCollapsed = false): void => {
    setCollapsedGroups((current) => ({ ...current, [key]: !(current[key] ?? defaultCollapsed) }))
  }

  const cancelQueued = (row: TaskCenterRow) => useGenerationQueueStore.getState().cancelEntry(row.batchId, row.nodeId)
  const interruptRunning = (row: TaskCenterRow) => {
    const node = nodes.find((candidate) => candidate.id === row.nodeId)
    if (node) requestTaskCancel(node, (message) => setActionErrors((previous) => ({ ...previous, [row.id]: message })))
  }
  const cancelGroupQueued = (targetRows: readonly TaskCenterRow[]) => {
    const batchIds = new Set(targetRows.filter((row) => row.cancel === 'free').map((row) => row.batchId))
    batchIds.forEach((batchId) => useGenerationQueueStore.getState().cancelBatchRemaining(batchId))
  }
  const retryFailedGroup = async (targetRows: readonly TaskCenterRow[]): Promise<void> => {
    const failedRetries = splitFailedRetries(targetRows)
    const rowIdByNode = new Map(targetRows.map((row) => [row.nodeId, row.id] as const).reverse())
    const present = (nodeId: string, error: unknown) => {
      logRendererError('task-center-retry-all-failed', error)
      const rowId = rowIdByNode.get(nodeId)
      if (!rowId) return
      notify({
        identity: rowId, reason: 'retry_all', level: 'inline', type: 'error',
        message: `${t('taskCenter.actionFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        present: (message) => setActionErrors((current) => ({ ...current, [rowId]: message })),
      })
    }
    try {
      for (const failure of await retryFailedGenerationRows(targetRows)) present(failure.nodeId, failure.error)
    } catch (error) {
      for (const nodeId of [...failedRetries.regenerate, ...failedRetries.sampleFinals.map((entry) => entry.nodeId)]) present(nodeId, error)
    }
  }

  const reveal = (row: TaskCenterProjection) => {
    onClose()
    if (row.kind === 'generation') {
      onRevealNode?.(row.nodeId)
      return
    }
    if (row.kind === 'production_run') {
      onRevealProductionRun?.(row.projectId, row.runId)
    }
  }

  // 失败行的领头动作：换个模型 = 带人到那颗节点（同「打开」）再打开它的模型下拉；去模型接入 = 原地开设置 › 模型。
  const runLead = (row: TaskCenterProjection, lead: TaskCenterFailureLead): void => {
    if (lead === 'open-model-access') {
      openModelAccess()
      return
    }
    if (row.kind !== 'generation') return
    if (lead === 'open-script') {
      const target = customCallTargetOf(useGenerationCanvasStore.getState().nodes.find((node) => node.id === row.nodeId)?.meta)
      // 节点不在了 / 换成了没有脚本的模型：带人到节点，不留一颗点了没反应的按钮。
      if (target) openCustomCallScript(target)
      else reveal(row)
      return
    }
    reveal(row)
    const open = lead === 'edit-references' ? focusNodeReferencesWhenReady : openNodeModelPickerWhenReady
    void open(row.nodeId, { focus: viewNodeInCanvas })
  }

  const runAction = async (row: TaskCenterProjection, playOutput = false): Promise<void> => {
    const action = row.action
    if (!action) return
    setActionErrors((current) => { const next = { ...current }; delete next[row.id]; return next })
    const ticket = playOutput ? ++pendingPlay.current : undefined
    try {
      // 项目身份在点击这一刻签发（projectActionIssuance 契约：签发前不许有任何 await），所以这一支排最前。
      if (action.kind === 'recover_generation') await withProjectAction((project) => recoverNodeResult(action.nodeId, project))
      else if (action.kind === 'cancel_preview_export') requestPreviewExportCancel(action.signal)
      else if (action.kind === 'cancel_generation_queue') cancelQueued(row as TaskCenterRow)
      else if (action.kind === 'interrupt_generation') interruptRunning(row as TaskCenterRow)
      else if (action.kind === 'retry_generation') await confirmAndRunNode(action.nodeId, { initiator: 'user' })
      else if (action.kind === 'retry_sample_final' || action.kind === 'make_sample_hd') {
        await confirmAndRunNode(action.nodeId, { initiator: 'user', sampleFinal: action.sampleFinal })
      } else if (row.kind === 'export_job') {
        if (playOutput) {
          const next = await loadExportPlayback(row)
          if (ticket !== pendingPlay.current || next === null || next?.signal.aborted) return
          if (!next) throw new Error('Export playback unavailable')
          if (action.kind === 'reveal_export_output') dismissPreviewExportSuccess(action.projectId, action.relativePath)
          setPlayback(next)
          return
        }
        if (!(await runExportJobTaskAction(row.action))) throw new Error('Export destination unavailable')
        if (row.action.kind === 'return_to_export') onClose()
      }
    } catch (error) {
      if (playOutput && ticket !== pendingPlay.current) return
      logRendererError('task-center-action-failed', error)
      notify({
        identity: row.id, reason: action.kind, level: 'inline', type: 'error',
        message: row.kind === 'export_job' ? t('taskCenter.actionFailed')
          : `${t('taskCenter.actionFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        present: (message) => setActionErrors((current) => ({ ...current, [row.id]: message })),
      })
    }
  }

  const runHistoryAction = async (row: TaskCenterRow, attempt: TaskCenterHistoryAttempt): Promise<void> => {
    if (attempt.action?.kind !== 'retry_sample_final') return
    setActionErrors((current) => { const next = { ...current }; delete next[row.id]; return next })
    try {
      await confirmAndRunNode(attempt.action.nodeId, { initiator: 'user', sampleFinal: attempt.action.sampleFinal })
    } catch (error) {
      logRendererError('task-center-history-action-failed', error)
      notify({
        identity: row.id, reason: attempt.action.kind, level: 'inline', type: 'error',
        message: `${t('taskCenter.actionFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        present: (message) => setActionErrors((current) => ({ ...current, [row.id]: message })),
      })
    }
  }

  const renderRow = (row: TaskCenterProjection): JSX.Element => {
    if (row.kind === 'production_run' && production.view && detail && openedRunId === row.runId) {
      const run = detail
      return (
        <div key={row.id} className="px-2.5 pb-1.5">
          <ProductionRunTaskCard
            projectId={run.projectId}
            view={production.view}
            artifacts={run.artifacts}
            focusedArtifactId={production.focusedArtifactId}
            actionError={production.actionError}
            onPrimaryAction={production.onPrimaryAction}
            onControl={production.onControl}
            onOpenPreview={() => reveal(row)}
          />
        </div>
      )
    }
    return (
      <TaskRow
        key={row.kind === 'generation' ? `shot:${row.nodeId}` : row.id}
        row={row}
        actionError={actionErrors[row.id]}
        runningIcon={SECTION_ICONS.running}
        now={now}
        onReveal={reveal}
        onAction={() => void runAction(row)}
        onPlayExport={() => void runAction(row, true)}
        onLead={(lead) => runLead(row, lead)}
        onHistoryAction={row.kind === 'generation' ? (attempt) => void runHistoryAction(row, attempt) : undefined}
      />
    )
  }

  const footerText = view.todayLedger.hasReceipts
    ? [
        t('taskCenter.footer.todaySpent', { amount: formatCreditValue(view.todayLedger.spentCredits, i18n.language) }),
        view.todayLedger.refundedCount > 0
          ? t('taskCenter.footer.todayRefundedCount', { count: view.todayLedger.refundedCount })
          : '',
      ].filter(Boolean).join(' · ')
    : null

  return (
    <Portal>
      <div
        ref={attachPanelRef}
        {...getFloatingProps()}
        role="dialog"
        aria-label={t('taskCenter.title')}
        data-nomi-right-panel="tasks"
        data-board="task-center.compact-non-overlap"
        // app-no-drag：与模型设置浮卡同因同治（issue #58）——Portal 到 body 的浮层不是窗口栏后代，
        // 拿不到窗口栏内的拖拽豁免，压在 Windows 自绘拖拽带上的按钮点击会被系统当拖窗口吞掉。
        className="app-no-drag motion-safe:animate-nomi-panel-pop flex flex-col overflow-hidden border border-nomi-line bg-nomi-paper shadow-nomi-lg"
        style={{
          position: 'fixed',
          top: topOffset,
          right: RIGHT_OFFSET,
          width: PANEL_WIDTH,
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: `min(292px, calc(42vh), calc(100vh - ${topOffset + 16}px))`,
          borderRadius: 'var(--nomi-radius-lg)',
          zIndex: NOMI_OVERLAY_Z_INDEX.floatingPanel,
        }}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-nomi-line px-3">
          <IconProgress size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 text-nomi-ink-80" aria-hidden="true" />
          <span className="shrink-0 text-body-sm font-semibold text-nomi-ink">{t('taskCenter.title')}</span>
          {summaryParts.length > 0 ? (
            <span data-task-header-summary className="min-w-0 flex-1 truncate text-micro tabular-nums text-nomi-ink-60">
              {summaryParts.join(' · ')}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          {summary.failed > 0 ? (
            <NomiSegmented
              density="compact"
              fit="content"
              ariaLabel={t('taskCenter.filter.aria')}
              value={activeFilter}
              onChange={(next) => setFilter(next === 'failed' ? 'failed' : 'all')}
              options={[
                { value: 'all', label: t('taskCenter.filter.all') },
                { value: 'failed', label: t('taskCenter.filter.failed', { count: summary.failed }) },
              ]}
              className="shrink-0"
            />
          ) : null}
          <WorkbenchIconButton
            icon={<IconX />}
            label={t('taskCenter.close')}
            size="sm"
            iconTier="corner"
            onClick={onClose}
          />
        </div>

        {summary.pausedBatchId ? (
          <div className="flex flex-col gap-1 border-b border-nomi-line bg-nomi-ink-05 px-3 py-2">
            <div className="flex items-start gap-1.5 text-caption text-nomi-ink">
              <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-0.5 shrink-0 text-nomi-danger" aria-hidden="true" />
              <span>{networkPaused ? t('taskCenter.networkBrake.title') : t('taskCenter.brake.title')}</span>
            </div>
            <div className="text-micro leading-relaxed text-nomi-ink-60">{networkPaused ? t('taskCenter.networkBrake.hint') : t('taskCenter.brake.hint')}</div>
            <div className="flex gap-1.5">
              <WorkbenchButton size="sm" onClick={() => useGenerationQueueStore.getState().resumeBatch(summary.pausedBatchId!)}>
                {t('taskCenter.brake.resume')}
              </WorkbenchButton>
              <WorkbenchButton size="sm" onClick={() => useGenerationQueueStore.getState().cancelBatchRemaining(summary.pausedBatchId!)}>
                {t('taskCenter.brake.cancelRest')}
              </WorkbenchButton>
            </div>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto py-0.5">
          {TASK_CENTER_GROUPS.map((group) => {
            const groupRows = visibleNonGenerationRows.filter((row) => row.group === group)
            const groupBatches = batchGroups.filter((batch) => batch.dominantGroup === group)
            const showStandaloneAttention = batchGroups.length === 0 && group === 'attention' && standaloneNeedsAttentionRows.length > 0
            const showStandaloneCompleted = batchGroups.length === 0 && group === 'done' && standaloneCompletedRows.length > 0
            const showStandaloneGroup = batchGroups.length > 0 && standaloneRows.length > 0 && (standaloneHasActive ? group === 'running' : group === 'done')

            return (
              <React.Fragment key={`slot-${group}`}>
                {groupRows.length > 0 ? (
                  <section key={`sys-${group}`} data-task-group={group}>
                    <SectionHeader
                      group={group}
                      icon={SECTION_ICONS[group]}
                      label={t(`taskCenter.groups.${group}`)}
                      count={groupRows.length}
                    />
                    {groupRows.map((row) => renderRow(row))}
                  </section>
                ) : null}

                {groupBatches.map((batch) => {
                  const collapsed = collapsedGroups[batch.batchId] ?? false
                  const showBatchBar = batch.hasActive || batch.doneCount < batch.totalCount
                  return (
                    <section
                      key={batch.batchId}
                      data-task-batch-group={batch.batchId}
                      data-task-group={batch.dominantGroup}
                      className="border-b border-nomi-line/60 pb-1 last:border-b-0"
                    >
                      <div
                        data-task-section={batch.dominantGroup}
                        className="flex items-center gap-1 px-2.5 pb-0.5 pt-1.5 text-micro text-nomi-ink-80"
                      >
                        <WorkbenchIconButton
                          icon={collapsed ? <IconChevronRight /> : <IconChevronDown />}
                          label={t('taskCenter.batch.toggle')}
                          size="sm"
                          iconTier="corner"
                          aria-expanded={!collapsed}
                          onClick={() => toggleGroup(batch.batchId, false)}
                        />
                        <span className="truncate font-medium text-nomi-ink">{t('taskCenter.batch.title')}</span>
                        <span className="shrink-0 tabular-nums text-nomi-ink-60">
                          {batch.doneCount} / {batch.totalCount}
                        </span>
                        <span className="flex-1" />
                        {batch.cancellableCount > 0 ? (
                          <WorkbenchButton
                            size="sm"
                            aria-label={t('taskCenter.cancelQueued', { count: batch.cancellableCount })}
                            onClick={() => cancelGroupQueued(batch.rows)}
                            className="shrink-0"
                          >
                            {t('taskCenter.batch.cancelQueued')}
                          </WorkbenchButton>
                        ) : batch.retryableFailedCount >= 2 ? (
                          <WorkbenchButton
                            size="sm"
                            aria-label={t('taskCenter.retryFailed', { count: batch.retryableFailedCount })}
                            data-task-batch-retry-failed={batch.batchId}
                            onClick={() => { void retryFailedGroup(batch.rows) }}
                            className="shrink-0"
                          >
                            {t('taskCenter.batch.retryFailed')}
                          </WorkbenchButton>
                        ) : null}
                      </div>
                      {showBatchBar ? (
                        <div className="px-3.5 pb-1.5">
                          <DesignProgress value={batch.progressPercent} size="xs" color="var(--nomi-accent)" />
                        </div>
                      ) : null}
                      {!collapsed ? batch.rows.map((row) => renderRow(row)) : null}
                    </section>
                  )
                })}

                {showStandaloneAttention ? (
                  <section
                    data-task-standalone-needs-attention="true"
                    data-task-group="attention"
                    className="pb-1"
                  >
                    <div
                      data-task-section="attention"
                      className="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-micro text-nomi-ink-60"
                    >
                      <span className="font-medium text-nomi-ink-80">{t('taskCenter.groups.needsAttention')}</span>
                      <span className="tabular-nums">{standaloneNeedsAttentionRows.length}</span>
                      <span className="flex-1" />
                      {standaloneCancellableCount > 0 ? (
                        <WorkbenchButton
                          size="sm"
                          aria-label={t('taskCenter.cancelQueued', { count: standaloneCancellableCount })}
                          onClick={() => cancelGroupQueued(standaloneRows)}
                          className="shrink-0"
                        >
                          {t('taskCenter.batch.cancelQueued')}
                        </WorkbenchButton>
                      ) : standaloneRetryableFailedCount >= 2 ? (
                        <WorkbenchButton
                          size="sm"
                          aria-label={t('taskCenter.retryFailed', { count: standaloneRetryableFailedCount })}
                          data-task-standalone-retry-failed="true"
                          onClick={() => { void retryFailedGroup(standaloneRows) }}
                          className="shrink-0"
                        >
                          {t('taskCenter.batch.retryFailed')}
                        </WorkbenchButton>
                      ) : null}
                    </div>
                    {standaloneNeedsAttentionRows.map((row) => renderRow(row))}
                  </section>
                ) : null}

                {showStandaloneCompleted ? (
                  <>
                    {standaloneNeedsAttentionRows.length > 0 ? (
                      <div data-task-standalone-divider="true" className="mx-3 my-1 border-t border-nomi-line" />
                    ) : null}
                    <section
                      data-task-standalone-completed="true"
                      data-task-group="done"
                      className="pb-1"
                    >
                      <div
                        data-task-section="done"
                        className="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-micro text-nomi-ink-60"
                      >
                        <span className="font-medium text-nomi-ink-60">
                          {t('taskCenter.groups.done')} ({standaloneCompletedRows.length})
                        </span>
                      </div>
                      {standaloneCompletedRows.map((row) => renderRow(row))}
                    </section>
                  </>
                ) : null}

                {showStandaloneGroup ? (
                  <section
                    data-task-standalone-group="true"
                    data-task-group={standaloneHasActive ? 'running' : 'done'}
                    className="pb-1"
                  >
                    <div
                      data-task-section={standaloneHasActive ? 'running' : 'done'}
                      className="flex items-center gap-1 px-2.5 pb-0.5 pt-1.5 text-micro text-nomi-ink-60"
                    >
                      <WorkbenchIconButton
                        icon={isStandaloneCollapsed ? <IconChevronRight /> : <IconChevronDown />}
                        label={t('taskCenter.batch.toggle')}
                        size="sm"
                        iconTier="corner"
                        data-task-standalone-toggle="true"
                        aria-expanded={!isStandaloneCollapsed}
                        onClick={() => toggleGroup('__standalone', standaloneDefaultCollapsed)}
                      />
                      <span className="truncate font-medium text-nomi-ink-80">{t('taskCenter.batch.standalone')}</span>
                      <span className="shrink-0 tabular-nums text-nomi-ink-60">{standaloneRows.length}</span>
                      <span className="flex-1" />
                      {standaloneCancellableCount > 0 ? (
                        <WorkbenchButton
                          size="sm"
                          aria-label={t('taskCenter.cancelQueued', { count: standaloneCancellableCount })}
                          onClick={() => cancelGroupQueued(standaloneRows)}
                          className="shrink-0"
                        >
                          {t('taskCenter.batch.cancelQueued')}
                        </WorkbenchButton>
                      ) : !standaloneHasActive && standaloneRetryableFailedCount >= 2 ? (
                        <WorkbenchButton
                          size="sm"
                          aria-label={t('taskCenter.retryFailed', { count: standaloneRetryableFailedCount })}
                          data-task-standalone-retry-failed="true"
                          onClick={() => { void retryFailedGroup(standaloneRows) }}
                          className="shrink-0"
                        >
                          {t('taskCenter.batch.retryFailed')}
                        </WorkbenchButton>
                      ) : null}
                    </div>
                    {!isStandaloneCollapsed ? standaloneRows.map((row) => renderRow(row)) : null}
                  </section>
                ) : null}
              </React.Fragment>
            )
          })}

          {allRows.length === 0 ? (
            <DesignEmptyState
              density="inline"
              icon={<IconProgress size={ICON_TIERS.bar.size} stroke={ICON_TIERS.bar.stroke} className="text-nomi-ink-30" />}
              title={t('taskCenter.empty.title')}
              description={t('taskCenter.empty.hint')}
              className="px-3 py-3.5"
            />
          ) : null}
        </div>

        {footerText ? (
          <div
            data-task-ledger-footer="true"
            className="flex items-center gap-2 border-t border-nomi-line px-3 py-1.5 text-micro tabular-nums text-nomi-ink-60"
          >
            <span>{footerText}</span>
          </div>
        ) : null}
      </div>
    </Portal>
  )
}

const SECTION_ICONS: Record<TaskCenterGroup, React.ReactNode> = {
  running: <NomiLoadingMark size={ICON_TIERS.corner.size} />,
  attention: <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />,
  queued: <IconClock size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />,
  done: <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />,
}

function SectionHeader({ group, icon, label, count }: { group: TaskCenterGroup; icon: React.ReactNode; label: string; count: number }): JSX.Element {
  return (
    <div data-task-section={group} className="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-micro text-nomi-ink-60">
      <span className="inline-flex text-nomi-ink-40">{icon}</span>
      <span>{label}</span>
      <span className="tabular-nums">{count}</span>
    </div>
  )
}
