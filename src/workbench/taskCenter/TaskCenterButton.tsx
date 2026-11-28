// 顶栏「任务」入口。住 40px 合一顶栏右簇（src/ui/app-shell/shell/ShellTopBar.tsx） —— 那是唯一跨创作/生成/预览三区常驻的 chrome，
// 正是「切到创作页就看不见生成跑到哪了」的解药。
// 方案：docs/plan/2026-08-02-task-center-queue.md，样张 2026-08-02 拍板。
//
// 按钮同时表达“任务列表入口”和当前状态（10-08 外壳拍板稿）：图标 + 数字徽标（info 底），有活时徽标转 accent，失败时转提醒色。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconListCheck } from '@tabler/icons-react'
import type { ProductionRunSummary } from '../../../electron/shared/contracts/productionRunTypes'
import type { ExportJobSnapshot } from '../../../electron/shared/contracts/exportJobManager'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { cn } from '../../utils/cn'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useProductionRunStore } from '../production/productionRunStore'
import { useWorkbenchStore } from '../workbenchStore'
import { TaskCenterPanel } from './TaskCenterPanel'
import { pendingTaskCount, resolveTaskButtonTone, summarizeTaskCenterGeneration, summarizeTaskCenterRows } from './taskCenterEntries'
import { buildProductionRunTaskRows, mergeProductionRunSummaries, productionRunTaskLabels } from './productionRunTaskCenter'
import { buildExportJobTaskRows, exportJobTaskLabels } from './exportJobTaskCenter'
import { useBatchFinishNotifier } from './useBatchFinishNotifier'

type Props = {
  projectId?: string | null
  /** 点任务行时把用户带到画布上那个节点。 */
  onRevealNode?: (nodeId: string) => void
}

export function TaskCenterButton({ projectId, onRevealNode }: Props): JSX.Element {
  const { t } = useTranslation()
  const [opened, setOpened] = React.useState(false)
  const entries = useGenerationQueueStore((state) => state.entries)
  const batches = useGenerationQueueStore((state) => state.batches)
  // 任务中心只按 id 取标题/状态/进度合成任务行，不读 position → 位置稳定投影（suspect #1）。
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const [productionRuns, setProductionRuns] = React.useState<ProductionRunSummary[]>([])
  const [exportJobs, setExportJobs] = React.useState<ExportJobSnapshot[]>([])
  const detailedProductionRun = useProductionRunStore((state) => (
    state.projectId === projectId ? state.run : null
  ))
  const resolvedProductionRuns = React.useMemo(
    () => mergeProductionRunSummaries(productionRuns, detailedProductionRun),
    [detailedProductionRun, productionRuns],
  )
  const resolvedExportJobs = React.useMemo(
    () => exportJobs.filter((job) => job.projectId === projectId),
    [exportJobs, projectId],
  )

  const refreshProductionRuns = React.useCallback(async (): Promise<void> => {
    if (!projectId) {
      setProductionRuns([])
      return
    }
    const bridge = getDesktopBridge()?.productionRuns
    if (!bridge) return
    try {
      setProductionRuns(await bridge.list(projectId))
    } catch {
      // Preserve the last durable snapshot while a transient IPC refresh fails.
    }
  }, [projectId])

  const refreshExportJobs = React.useCallback(async (): Promise<void> => {
    if (!projectId) {
      setExportJobs([])
      return
    }
    const bridge = getDesktopBridge()?.exports
    if (!bridge?.list) return
    try {
      const jobs = await bridge.list()
      setExportJobs(jobs.filter((job) => job.projectId === projectId))
    } catch {
      // Preserve the last exact project snapshot while a transient IPC refresh fails.
    }
  }, [projectId])

  React.useEffect(() => {
    setExportJobs([])
    void Promise.all([refreshProductionRuns(), refreshExportJobs()])
    if (!projectId) return
    const id = window.setInterval(() => void Promise.all([refreshProductionRuns(), refreshExportJobs()]), 1_500)
    return () => window.clearInterval(id)
  }, [projectId, refreshExportJobs, refreshProductionRuns])

  // 失焦提醒的订阅住这里：本按钮全程挂载（跟着顶栏），是最稳的宿主。
  useBatchFinishNotifier()

  // 制作深链落点：外部 AI（MCP）深链进来 → 打开任务中心（制作任务的家），
  // 沿用仓内既有的 window CustomEvent 约定（同 'nomi-open-settings'）。
  React.useEffect(() => {
    const handler = () => setOpened(true)
    window.addEventListener('nomi-open-task-center', handler)
    return () => window.removeEventListener('nomi-open-task-center', handler)
  }, [])

  // E2E 专用桥（同 CameraMoveCaptureHost 的既有写法）：仅当 localStorage['__nomiE2E']==='1' 时把队列 store
  // 挂到 window，供 R13 走查在页面上下文里摆出各种队列状态截图取证。生产从不置该标志 → 永不暴露。
  React.useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage?.getItem('__nomiE2E') === '1') {
        ;(window as unknown as { __nomiQueueStore?: unknown }).__nomiQueueStore = useGenerationQueueStore
      }
    } catch {
      // localStorage 不可用 → 跳过
    }
  }, [])

  // 与任务面板同一套汇总口径（常驻顶栏走零分配轻量汇总，避免面板关着时在每帧重排数千条完成历史）。
  const summary = React.useMemo(() => {
    const generation = summarizeTaskCenterGeneration({ projectId, entries, batches, nodes })
    const extra = [
      ...buildProductionRunTaskRows(resolvedProductionRuns, productionRunTaskLabels((key, options) => t(key, options))),
      ...buildExportJobTaskRows(resolvedExportJobs, exportJobTaskLabels((key) => t(key))),
    ]
    if (extra.length === 0) return generation
    const extraSummary = summarizeTaskCenterRows(extra)
    return {
      running: generation.running + extraSummary.running,
      queued: generation.queued + extraSummary.queued,
      attention: generation.attention + extraSummary.attention,
      failed: generation.failed + extraSummary.failed,
      cancellable: generation.cancellable + extraSummary.cancellable,
      ...(generation.pausedBatchId ? { pausedBatchId: generation.pausedBatchId } : {}),
    }
  }, [projectId, entries, batches, nodes, resolvedExportJobs, resolvedProductionRuns, t])
  const tone = resolveTaskButtonTone(summary)
  const pending = pendingTaskCount(summary)

  return (
    <>
      <TooltipProvider delayDuration={250} disableHoverableContent>
        <Tooltip>
          <TooltipTrigger asChild>
            <WorkbenchButton
              className={cn(
                'app-no-drag',
                'inline-flex h-7 items-center gap-1 px-1.5',
                'rounded-nomi-sm border-0 bg-transparent font-inherit text-body-sm',
                'transition-[background,color] duration-nomi-fast ease-nomi-fast',
                'hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
                opened && 'bg-nomi-ink-10',
                tone === 'failed' ? 'text-nomi-danger' : 'text-nomi-ink-60 hover:text-nomi-ink',
              )}
              iconTier="bar"
              data-task-center-tone={tone}
              aria-label={t('taskCenter.title')}
              data-task-center-trigger="true"
              onClick={() => setOpened((value) => !value)}
            >
              <IconListCheck aria-hidden="true" />
              {pending > 0 ? (
                <span
                  className={cn(
                    'inline-flex h-4 min-w-4 items-center justify-center rounded-pill px-1 text-micro font-medium tabular-nums',
                    tone === 'busy' ? 'bg-nomi-accent text-nomi-paper' : tone === 'failed' ? 'bg-nomi-danger-soft text-nomi-danger-ink' : 'bg-nomi-info-soft text-nomi-info-ink',
                  )}
                  data-task-center-count={pending}
                >
                  {pending}
                </span>
              ) : null}
            </WorkbenchButton>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('taskCenter.title')}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <TaskCenterPanel
        projectId={projectId}
        opened={opened}
        onClose={() => setOpened(false)}
        productionRuns={resolvedProductionRuns}
        exportJobs={resolvedExportJobs}
        onRevealProductionRun={(targetProjectId, runId) => {
          useWorkbenchStore.getState().setWorkspaceMode('generation')
          useWorkbenchStore.getState().setProjectAgentDockCollapsed(false)
          void useProductionRunStore.getState().navigateTo(targetProjectId, runId)
        }}
        {...(onRevealNode ? { onRevealNode } : {})}
      />
    </>
  )
}
