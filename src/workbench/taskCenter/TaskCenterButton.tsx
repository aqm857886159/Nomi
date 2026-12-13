// 顶栏「任务」入口（D2b 拍板稿）。住 40px 合一顶栏右簇（src/ui/app-shell/shell/ShellTopBar.tsx） —— 唯一跨创作/画布/列表/预览四区常驻的任务入口。
// 形态：图标按钮 + 有活跃任务时的环形进度环（SVG 圆环）+ 有未解决失败/等你处理时的右上小红点；去除了旧纯数字徽标。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconListCheck } from '@tabler/icons-react'
import type { ProductionRunSummary } from '../../../electron/shared/contracts/productionRunTypes'
import type { ExportJobSnapshot } from '../../../electron/shared/contracts/exportJobManager'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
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
import { useTaskCenterOverlayStore } from './taskCenterOverlayStore'

const RING_RADIUS = 13
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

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
    } catch (error) {
      // Preserve the last durable snapshot while a transient IPC refresh fails.
      logRendererWarn('task-center-runs-refresh-failed', { projectId }, error)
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
    } catch (error) {
      // Preserve the last exact project snapshot while a transient IPC refresh fails.
      logRendererWarn('task-center-exports-refresh-failed', { projectId }, error)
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

  const openRequestSeq = useTaskCenterOverlayStore((s) => s.openRequestSeq)

  React.useEffect(() => {
    if (openRequestSeq > 0) setOpened(true)
  }, [openRequestSeq])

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

  // 与任务面板同一套汇总口径（常驻顶栏走轻量汇总，避免面板关着时在每帧重排数千条完成历史）。
  const summary = React.useMemo(() => {
    const generation = summarizeTaskCenterGeneration({ projectId, entries, batches, nodes })
    const extra = [
      ...buildProductionRunTaskRows(resolvedProductionRuns, productionRunTaskLabels((key, options) => t(key, options))),
      ...buildExportJobTaskRows(resolvedExportJobs, exportJobTaskLabels((key) => t(key))),
    ]
    if (extra.length === 0) return generation
    const extraSummary = summarizeTaskCenterRows(extra)
    const totalPending = pendingTaskCount(generation) + pendingTaskCount(extraSummary)
    let overallProgressPercent: number | undefined
    if (totalPending > 0) {
      const weightedGen = (generation.overallProgressPercent ?? 0) * pendingTaskCount(generation)
      const weightedExtra = (extraSummary.overallProgressPercent ?? 0) * pendingTaskCount(extraSummary)
      overallProgressPercent = Math.round((weightedGen + weightedExtra) / totalPending)
    }
    return {
      running: generation.running + extraSummary.running,
      queued: generation.queued + extraSummary.queued,
      attention: generation.attention + extraSummary.attention,
      failed: generation.failed + extraSummary.failed,
      cancellable: generation.cancellable + extraSummary.cancellable,
      ...(overallProgressPercent !== undefined ? { overallProgressPercent } : {}),
      ...(generation.pausedBatchId ? { pausedBatchId: generation.pausedBatchId } : {}),
    }
  }, [projectId, entries, batches, nodes, resolvedExportJobs, resolvedProductionRuns, t])

  const tone = resolveTaskButtonTone(summary)
  const pending = pendingTaskCount(summary)
  const showRing = pending > 0
  const showAlertDot = summary.attention > 0 || summary.failed > 0
  const visualPercent = showRing ? Math.max(12, Math.min(100, summary.overallProgressPercent ?? 12)) : 0
  const ringOffset = RING_CIRCUMFERENCE * (1 - visualPercent / 100)
  const tooltipLabel = showRing && typeof summary.overallProgressPercent === 'number' && summary.overallProgressPercent > 0
    ? `${t('taskCenter.title')} · ${summary.overallProgressPercent}%`
    : t('taskCenter.title')

  return (
    <>
      <TooltipProvider delayDuration={250} disableHoverableContent>
        <Tooltip>
          <TooltipTrigger asChild>
            <WorkbenchButton
              className={cn(
                'app-no-drag relative',
                'inline-flex h-8 w-8 items-center justify-center p-0',
                'rounded-nomi-sm border-0 bg-transparent font-inherit text-body-sm',
                'transition-[background,color] duration-nomi-fast ease-nomi-fast',
                'hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
                opened && 'bg-nomi-ink-10',
                tone === 'busy' ? 'text-nomi-ink' : tone === 'failed' ? 'text-nomi-danger' : 'text-nomi-ink-60 hover:text-nomi-ink',
              )}
              iconTier="bar"
              data-task-center-tone={tone}
              data-task-center-pending={pending}
              data-task-center-progress={showRing ? summary.overallProgressPercent ?? 0 : undefined}
              aria-label={t('taskCenter.title')}
              data-task-center-trigger="true"
              onClick={() => setOpened((value) => !value)}
            >
              {/* 直接子元素保持为 bar 档 IconListCheck，满足顶栏图标档位测量与 D2b 视觉居中。 */}
              <IconListCheck aria-hidden="true" />
              {showRing ? (
                <span
                  aria-hidden="true"
                  data-task-center-ring="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <svg viewBox="0 0 30 30" className="h-[30px] w-[30px] -rotate-90">
                    <circle
                      cx="15"
                      cy="15"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="currentColor"
                      strokeOpacity="0.16"
                      strokeWidth="1.75"
                    />
                    <circle
                      cx="15"
                      cy="15"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="var(--nomi-accent)"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      strokeDashoffset={ringOffset}
                      className="transition-[stroke-dashoffset] duration-nomi-fast ease-nomi-fast"
                    />
                  </svg>
                </span>
              ) : null}
              {showAlertDot ? (
                <span
                  aria-hidden="true"
                  data-task-center-dot="true"
                  className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-nomi-danger ring-[1.5px] ring-nomi-chrome"
                />
              ) : null}
            </WorkbenchButton>
          </TooltipTrigger>
          <TooltipContent side="bottom">{tooltipLabel}</TooltipContent>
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
