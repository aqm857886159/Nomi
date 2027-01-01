import { WhatsNewDialog } from '../ui/app-shell/WhatsNewDialog'
import { UpdateDialog } from '../ui/app-shell/UpdateDialog'
import { useHelpTutorialHost } from '../ui/app-shell/shell/ShellHelpTutorials'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { ConfirmDialogHost, confirmDialog, NomiLoadingMark } from '../design'
import ProjectLibraryPage from './library/ProjectLibraryPage'
import { SettingsDialog } from './settings/SettingsDialog'
import { useSettingsDialogController } from './settings/useSettingsDialogController'
import { runProjectDeleteFlow } from './library/projectDeleteFlow'
import {
  createLocalProject,
  deleteLocalProject,
  renameLocalProject,
  useLocalProjects,
  type LocalProjectSummary,
} from './library/localProjectStore'
import type { RenameProject } from './project/useProjectRenameInput'
import { applyListedProjectName, applyRenameReceipt, sameProjectInstance } from './project/projectRename'
import type { WorkbenchProjectPersistenceService } from './project/projectPersistenceService'
import {
  releaseProjectSession, saveBeforeProjectExit, suspendProjectSession, useProjectLeaveAction, useProjectWindowLifecycle,
} from './project/useProjectWindowLifecycle'
import { useWorkspaceEvents } from './useWorkspaceEvents'
import { useWorkbenchStore, type WorkspaceMode } from './workbenchStore'
import {
  clearCommittedProposal,
  hydrateCommittedProposalReceipt,
  recoverPendingProposalReceipt,
} from './generationCanvas/agent/proposalUndo'
import { readCanvasReadSource, readGenerationCanvasSnapshot } from './generationCanvas/agent/generationCanvasTools'
import {
  captureCanvasDeleteRawEvidence,
  captureCanvasWriteRawEvidence,
  captureDirectorWriteRawEvidence,
  executeCanvasWriteTarget,
} from './generationCanvas/agent/canvasWriteTarget'
import { canvasDeleteSemanticInputSchema } from '../../electron/shared/agentCapabilities/canvasDelete'
import { isNodeTargetedWriteOperation } from '../../electron/shared/agentCapabilities/canvasWrite'
import { directorWriteSemanticInputSchema, isDirectorWriteOperation } from '../../electron/shared/agentCapabilities/directorWrite'
import { readTimelineSurface } from './timeline/agent/timelineFilm'
import {
  executeTimelineWriteTarget,
  type TimelineWriteTargetExecution,
} from './timeline/agent/timelineCapabilityTarget'
import {
  executeAssetReadTarget,
  executeExportReadTarget,
  executeExportWriteTarget,
} from './timeline/agent/phase4CapabilityTargets'
import { laneClient } from './ai/lane/laneClient'
import { laneReceiptClient } from './ai/lane/laneReceiptClient'
import { initReviewEventBridge } from './generationCanvas/reviewEventBridge'
import { initComfyuiProgressBridge } from './generationCanvas/comfyuiProgressBridge'
import { initResultMediaBackfillBridge } from './generationCanvas/resultMediaBackfillBridge'
import { initLastFrameCardBridge } from './generationCanvas/lastFrameCardBridge'
import { initStopRemovedCards } from './generationCanvas/runner/stopRemovedCards'
import { setCanvasEventProjectIdProvider } from './generationCanvas/events/canvasEventEmitter'
import { handleCapabilityApply, registerCapabilityApplyHandler } from './capability/capabilityApplyHandler'
import { cn } from '../utils/cn'
import { notify } from '../ui/notificationPolicy'
import { setContentDeepLinkDeferred, useProjectNotificationTarget } from './project/useProjectNotificationTarget'
import { getDesktopBridge } from '../desktop/bridge'
import { toast } from '../ui/toast'
import { logRendererError, logRendererWarn } from '../desktop/rendererLog'
import { LaneCommandFailure, laneFailureText } from './ai/lane/laneCommandFailure'
import { projectNotice, projectOperationFailureText, type UserText } from './project/projectOperationFailureText'
import { TextModelAvailability, useHasTextModel } from './library/useHasTextModel'
import { ApimartConnectPage } from '../ui/onboarding/ApimartConnectPage'
import { openApimartConnect, subscribeApimartConnect } from '../ui/onboarding/apimartConnectRoute'
import type { CanvasConnectShot } from '../ui/onboarding/apimartCanvasConnectShot'
import { ensureTelemetryMigrated } from './onboarding/onboardingState'
import { subscribeCatalogStore } from '../config/modelCatalogCache'
import { buildStudioUrl } from '../utils/appRoutes'
import { openWorkspaceFromLibrary } from './library/openWorkspaceFlow'
import { markLibraryUsed } from './library/libraryDiscovery'
import { lazyWithChunkBoundary } from '../ui/chunkBoundary'
import { releaseWorkbenchProjectRuntimeState } from './project/releaseWorkbenchProjectSession'
import { readDocumentThroughSessionPort, writeDocumentThroughSessionPort } from './project/documentSessionPort'
import { SpendConfirmHost } from './generationCanvas/spend/SpendConfirmDialog'
import { runAssetSurfaceMigrations } from './assets/assetSurfaceMigration'
import { ProductionCanvasLandingHost } from './production/ProductionCanvasLandingHost'
import { ProjectHydrationSupersededError, createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurface, type ProjectHydrationEpoch } from './project/projectCanvasReadSurface'
import { openCreatedProject, shareProjectCreation, type ProjectCreationOutcome } from './project/projectCreationFlight'
import { hydrateWorkbenchProjectWithRecovery } from './project/projectHydrationRecovery'
import { UnsavedProjectsNotice } from './project/UnsavedProjectsNotice'
import { leaveWhenSaved, passForDeletedProject, passToOpen, setAsideUnsaved, type ProjectExitPass } from './project/projectExit'
import { subscribeRecoveredProjects, unsavedProjects } from './project/workbenchProjectSession'
import { createRepeatFailureGate, projectSaveReason } from '../../electron/shared/contracts/projectSaveFailure'
import { markProjectOpenMoment, markProjectOpenStart, measureProjectOpenStage } from './project/projectOpenTimeline'
import { abandonPendingCanvasWrite } from './generationCanvas/events/canvasWriteBoundary'
import { SurfacePortWireError } from '../../electron/shared/surfacePortBinding'
import { FeedbackShareHost } from '../ui/community/FeedbackShareHost'
import { announceSavedCopy, dismissSavedCopy } from './project/workspaceConflictCopies'
import { openProjectAgentLane } from './project/projectAgentLaneOpen'
import { useComposerResidentData } from './generationCanvas/nodes/composerResidentData'
type AppView = 'library' | 'studio'
// 项目创建规格：所有创建入口拼装项目的单一真相源（P1）。
// 各入口各自决定 workspaceMode / 创建+刷新+hydrate 的编排时约定不统一——
// 「落地视图不确定」「新建空白被当 legacy 迁移删默认节点」根子都在分头拼装。
const firstAutosaveFailure = createRepeatFailureGate()
subscribeRecoveredProjects(({ projectId }) => firstAutosaveFailure(projectId, null))

type ProjectCreationSpec = {
  /** 落地视图：必填，每个入口显式声明，杜绝继承上一个项目残留 mode（审计 A11）。*/
  workspaceMode: WorkspaceMode
  /** 交出要打开的项目编号：建一个新的，或者认出他手上已有的那一份。 */
  project: () => string | Promise<string>
}
type ProjectPersistenceModule = typeof import('./project/projectPersistenceService')

// 懒加载点位全部走容错域（审计 A5）：chunk 失败只降级该区域，不再拖死整个 app。
const WorkbenchShell = lazyWithChunkBoundary('工作台', () => import('./WorkbenchShell'))
const HandbookPanel = lazyWithChunkBoundary('上手手册', () =>
  import('./onboarding/HandbookPanel').then((module) => ({
    default: module.HandbookPanel,
  })),
)
const GenerationCanvas = lazyWithChunkBoundary(
  '生成画布',
  () => import('./generationCanvas/components/GenerationCanvas'),
)
const NomiBrowserDialog = lazyWithChunkBoundary('浏览器', () =>
  import('../ui/browser/dialog/NomiBrowserDialog').then((module) => ({
    default: module.NomiBrowserDialog,
  })),
)
function GenerationCanvasLoading(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className={cn('w-full h-full bg-workbench-bg grid place-items-center')}
      aria-label={t('studio.generationCanvasLoading')}
    >
      {/* pending 规范 #1:懒加载占位不再空白,给可见品牌 spinner */}
      <NomiLoadingMark size={28} label={t('studio.generationCanvasLoading')} />
    </div>
  )
}

function readProjectIdFromSearch(search: string): string | null {
  try {
    const value = new URLSearchParams(search).get('projectId')
    return value && value.trim() ? value.trim() : null
  } catch {
    return null
  }
}

export default function NomiStudioApp(): JSX.Element {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  useComposerResidentData() // 生成框要用的目录 / 默认模型 / 提示词库：启动后后台载进内存，点卡只读内存
  const chooseProject = React.useRef<(() => void) | null>(null)
  const [view, setView] = React.useState<AppView>('library')
  const [feedback, setFeedback] = React.useState<{ projectId: string | null; message: string } | null>(null)
  const report = React.useCallback((projectId: string | null, message: UserText) => notify({ identity: `project:${projectId ?? 'library'}`, reason: 'operation', level: 'inline', message, type: 'error', present: (value) => setFeedback({ projectId, message: value }) }), [])
  const { projects, refreshProjects } = useLocalProjects()
  const [activeProject, setActiveProject] = React.useState<LocalProjectSummary | null>(null)
  const settingsDialogController = useSettingsDialogController()
  const [handbookOpened, setHandbookOpened] = React.useState(false)
  const [apimartConnect, setApimartConnect] = React.useState<{ canvasShot?: CanvasConnectShot; focusNonce: number } | null>(null)
  const apimartConnectOpened = apimartConnect !== null
  const [browserOpened, setBrowserOpened] = React.useState(false)
  const [browserMounted, setBrowserMounted] = React.useState(false)
  const { hasTextModel, refresh: refreshModelStatus } = useHasTextModel()
  const hydratingProjectRef = React.useRef(false)
  const hydrationSequenceRef = React.useRef(0)
  const openingProjectIdRef = React.useRef<string | null>(null)
  // 打开被拦下后的「再走一遍」要叫回 openProject，它排在 hydrateProject 后面。
  const openProjectRef = React.useRef<((projectId: string, workspaceMode?: WorkspaceMode) => void) | null>(null)
  const activeProjectIdRef = React.useRef<string | null>(null)
  const initialHydrationAttemptedRef = React.useRef(false)
  const projectPersistenceModuleRef = React.useRef<ProjectPersistenceModule | null>(null)
  const projectPersistenceServiceRef = React.useRef<WorkbenchProjectPersistenceService | null>(null)
  const projectPersistenceUnbindRef = React.useRef<(() => Promise<void>) | null>(null)
  const browserOpenedRef = React.useRef(false)
  const routeProjectId = React.useMemo(() => readProjectIdFromSearch(location.search), [location.search])
  const [bindingEpoch, bindAgain] = React.useReducer((epoch: number) => epoch + 1, 0)
  const projectId = activeProject?.id
  const currentProject = React.useRef(activeProject)
  React.useLayoutEffect(() => { currentProject.current = activeProject }, [activeProject])

  // 桌面通知和聚焦均由项目库的 SWR 订阅复查。显示新名称不能授权旧草稿跨过一次正文写入。
  React.useEffect(() => {
    if (!projectId) return
    const listed = projects.find(item => item.id === projectId)
    if (!listed || listed.missing || listed.unreadableReason) return
    setActiveProject(previous => applyListedProjectName(previous, listed))
  }, [bindingEpoch, projectId, projects])
  const [projectSurface] = React.useState(() =>
    createProjectCanvasReadSurfaceCoordinator({
      getSurfaceBridge: () => getDesktopBridge()?.surface ?? null,
      createSurfaceInstanceId: () => globalThis.crypto.randomUUID(),
    }),
  )

  React.useEffect(() => {
    browserOpenedRef.current = browserOpened
  }, [browserOpened])

  useProjectWindowLifecycle(activeProject?.id)

  // 素材面收敛一次性迁移（幂等）：旧素材盒 localStorage 提示词卡并入主提示词库；同步迁移 0.24 遥测本地标记。
  React.useEffect(() => {
    runAssetSurfaceMigrations()
    void ensureTelemetryMigrated()
  }, [])

  React.useEffect(() => {
    const handleOpenHandbook = () => setHandbookOpened(true)
    window.addEventListener('nomi-open-handbook', handleOpenHandbook)
    return () => window.removeEventListener('nomi-open-handbook', handleOpenHandbook)
  }, [])

  React.useEffect(() => subscribeApimartConnect(canvasShot => {
    settingsDialogController.closeSettings()
    setApimartConnect(previous => ({ canvasShot, focusNonce: (previous?.focusNonce ?? 0) + 1 }))
  }), [settingsDialogController])

  React.useEffect(() => {
    const handleOpenBrowser = () => {
      setBrowserMounted(true)
      setBrowserOpened(true)
    }
    window.addEventListener('nomi-open-browser', handleOpenBrowser)
    return () => window.removeEventListener('nomi-open-browser', handleOpenBrowser)
  }, [])

  React.useEffect(() => {
    if (browserOpened) setBrowserMounted(true)
  }, [browserOpened])

  const ensureProjectPersistenceService = React.useCallback(async () => {
    let module = projectPersistenceModuleRef.current
    if (!module) {
      module = await import('./project/projectPersistenceService')
      projectPersistenceModuleRef.current = module
    }
    let service = projectPersistenceServiceRef.current
    if (!service) {
      service = module.createWorkbenchProjectPersistenceService({
        setActiveProject,
        isActiveProject: (projectId) => activeProjectIdRef.current === projectId,
      })
      projectPersistenceServiceRef.current = service
    }
    return { module, service }
  }, [])

  React.useEffect(() => initReviewEventBridge(), [])
  React.useEffect(() => initComfyuiProgressBridge(), [])
  React.useEffect(() => initResultMediaBackfillBridge(), [])
  React.useEffect(() => initLastFrameCardBridge(), [])
  React.useEffect(() => initStopRemovedCards(), [])
  React.useEffect(() => setCanvasEventProjectIdProvider(() => activeProjectIdRef.current ?? null), [])
  React.useEffect(() => registerCapabilityApplyHandler(), [])
  // B4 只读 Surface 端口复用同一 coordinator binding，不复制项目真相。
  React.useEffect(
    () =>
      registerProjectCanvasReadSurface(
        projectSurface,
        readCanvasReadSource,
        // 文稿读写的 owner 是项目会话层（documentSessionPort）：基线随项目在，编辑器挂载只做增强覆盖。
        readDocumentThroughSessionPort,
        (request) => writeDocumentThroughSessionPort(request as Parameters<typeof writeDocumentThroughSessionPort>[0]),
        ({ operation, input, nodeId }) => {
          try {
            if (operation === 'delete_canvas_nodes') {
              return captureCanvasDeleteRawEvidence(
                readGenerationCanvasSnapshot(),
                canvasDeleteSemanticInputSchema.parse(input),
              )
            }
            // 3D-BOX（director.write）：preload 白名单里有这两个操作。
            if (isDirectorWriteOperation(operation)) {
              return captureDirectorWriteRawEvidence(readGenerationCanvasSnapshot(), directorWriteSemanticInputSchema.parse(input))
            }
            return captureCanvasWriteRawEvidence(
              readGenerationCanvasSnapshot(),
              isNodeTargetedWriteOperation(operation) ? (nodeId ?? '') : { operation, input },
            )
          } catch (error) {
            const code =
              error && typeof error === 'object' && (error as { code?: unknown }).code === 'capability_target_stale'
                ? 'capability_target_stale'
                : 'capability_input_invalid'
            throw new SurfacePortWireError(code)
          }
        },
        (request) => executeCanvasWriteTarget(request, readGenerationCanvasSnapshot),
        readTimelineSurface,
        (request) => executeTimelineWriteTarget(request as TimelineWriteTargetExecution),
        {
          readAsset: executeAssetReadTarget,
          readExport: executeExportReadTarget,
          writeExport: executeExportWriteTarget,
        },
      ),
    [projectSurface],
  )

  // E2E 仅在 __nomiE2E=1 时暴露真实能力 handler；生产不置标志且没有并行实现。
  // R13 由页面上下文用真实 payload 驱动同一条确认管线（花钱确认的桥只在 SpendConfirmHost 一处挂）。
  React.useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage?.getItem('__nomiE2E') === '1') {
        ;(window as unknown as { __nomiCapabilityApply?: unknown }).__nomiCapabilityApply = handleCapabilityApply
      }
    } catch {
      // localStorage 不可用 → 跳过
    }
  }, [])

  const hydrateProject = React.useCallback(
    async (projectId: string, options: { replaceUrl?: boolean; workspaceMode?: WorkspaceMode } = {}) => {
      const leaving = currentProject.current
      const unbindLeaving = projectPersistenceUnbindRef.current
      const pass = await passToOpen({
        leaving, nextProjectId: projectId, unbind: unbindLeaving, save: saveBeforeProjectExit, again: () => openProjectRef.current?.(projectId, options.workspaceMode),
        leaveAnyway: async () => {
          await setAsideUnsaved(unbindLeaving)
          if (projectPersistenceUnbindRef.current === unbindLeaving) projectPersistenceUnbindRef.current = null
          openProjectRef.current?.(projectId, options.workspaceMode)
        },
      })
      if (!pass) return false
      // 拿到条子以后才切页：没存上被拦下时，人留在原来那一页。
      if (options.workspaceMode) useWorkbenchStore.getState().setWorkspaceMode(options.workspaceMode)
      markProjectOpenStart()
      const hydrationSequence = ++hydrationSequenceRef.current
      hydratingProjectRef.current = true
      setContentDeepLinkDeferred(true)
      openingProjectIdRef.current = projectId
      // The old/new Canvas must not accept user writes between disk hydration
      // and receipt recovery. React unmounts the studio before the first await;
      // it is exposed again only after lane open + pending compensation finish.
      setView('library')
      setFeedback(null)
      let opening: ProjectHydrationEpoch | null = null
      try {
        const surfaceEpoch = opening = await suspendProjectSession(projectSurface,
          () => hydrationSequence === hydrationSequenceRef.current, pass, projectPersistenceUnbindRef.current)
        surfaceEpoch.assertCurrent()
        abandonPendingCanvasWrite()
        clearCommittedProposal()
        const { module, service } = await ensureProjectPersistenceService()
        surfaceEpoch.assertCurrent()
        const hydrated = await hydrateWorkbenchProjectWithRecovery({ projectId, service, guard: surfaceEpoch, t, present: (message) => report(projectId, message) })
        if (!hydrated) {
          surfaceEpoch.assertCurrent()
          refreshProjects()
          return false
        }
        surfaceEpoch.assertCurrent()
        const committedBinding = await measureProjectOpenStage('canvas-read-commit', () => surfaceEpoch.commitCanvasRead(hydrated.id))
        surfaceEpoch.assertCurrent()
        const opened = committedBinding ? service.adoptCommittedBinding(hydrated, committedBinding.binding) : hydrated
        activeProjectIdRef.current = opened.id
        setActiveProject(opened)
        bindAgain()
        if (committedBinding) {
          await openProjectAgentLane(committedBinding.binding, {
            open: (binding) => measureProjectOpenStage('agent-lane-open', () => laneClient.open(binding)),
            recoverReceipts: (workspaceId) => measureProjectOpenStage('receipt-recovery', async () => {
              hydrateCommittedProposalReceipt(await laneReceiptClient.readProposalReceipt(workspaceId))
              await recoverPendingProposalReceipt()
            }),
            reportFailure: (failure) => logRendererError('agent-lane-open-failed', failure),
          })
          surfaceEpoch.assertCurrent()
          // The lane projection is the sole conversation display source.
        }
        surfaceEpoch.assertCurrent()
        markLibraryUsed('project', hydrated.id)
        setView('studio')
        markProjectOpenMoment('studio-visible')
        navigate(buildStudioUrl(hydrated.id), { replace: options.replaceUrl ?? false })
        module.consumeCategoryMigrationDiagnostic(surfaceEpoch)
        // 旧版（0.23.1 及更早）画布里的分镜表节点这次被收掉了：只说一句（镜头都还在、在哪看写在文案里），不放按钮：切换只有顶栏那一个图标。
        const retiredTables = module.consumeRetiredStoryboardTableCount(surfaceEpoch)
        if (retiredTables > 0) {
          notify({
            identity: `project:${hydrated.id}:retired-storyboard-tables`,
            reason: 'migration',
            level: 'status',
            message: t('generationList.retiredTables.notice', { count: retiredTables }),
          })
        }
      } catch (error) {
        if (error instanceof ProjectHydrationSupersededError) throw error
        logRendererError('project-restore-failed', error)
        // 主进程的原始串不进这条横幅：它可能是一句内部断言（2026-09-11 面板顶部那行红色英文
        // 就是这么来的）。lane 失败按码取文案，其余一律走这句本地化兜底。
        report(projectId, error instanceof LaneCommandFailure
          ? laneFailureText(error, t) : projectOperationFailureText('restore', error, t))
        return false
      } finally {
        if (hydrationSequenceRef.current === hydrationSequence) {
          hydratingProjectRef.current = false
          openingProjectIdRef.current = null
        }
        setContentDeepLinkDeferred(false)
        await opening?.releaseUnlessCommitted().catch((error: unknown) => logRendererWarn('project-opening-release-failed', undefined, error))
      }
      return true
    },
    [ensureProjectPersistenceService, navigate, projectSurface, refreshProjects, report, t],
  )

  const openProject = React.useCallback(
    (projectId: string, workspaceMode: WorkspaceMode = 'generation') => {
      if (openingProjectIdRef.current === projectId) return
      // 常规打开默认落「生成」画布。显式设，避免继承上一个示例残留的 creation
      // （WorkbenchShell 挂载在 URL 无 step 时会沿用 store 当前模式）。
      void hydrateProject(projectId, { workspaceMode }).catch((error: unknown) => {
        if (!(error instanceof ProjectHydrationSupersededError)) logRendererError('project-hydrate-failed', error)
      })
    },
    [hydrateProject],
  )

  openProjectRef.current = openProject

  useProjectNotificationTarget({ activeProjectId: activeProjectIdRef, isHydrating: hydratingProjectRef, hydrateProject })

  const openWorkspaceFolder = React.useCallback(async () => {
    setFeedback(null)
    try {
      await openWorkspaceFromLibrary({
        bridge: getDesktopBridge(),
        hydrateProject,
        refreshProjects,
        confirmInitialize: async (rootPath) =>
          confirmDialog({
            title: t('studio.initializeTitle'),
            message: t('studio.initializeMessage', { path: rootPath }),
            confirmLabel: t('common.initialize'),
          }),
        showMessage: (message) => report(null, message),
        t,
      })
    } catch (error: unknown) {
      if (!(error instanceof ProjectHydrationSupersededError)) throw error
    }
  }, [hydrateProject, refreshProjects, report, t])

  const revealProjectFolder = React.useCallback(
    (projectId: string) => {
      setFeedback(null)
      const bridge = getDesktopBridge()
      if (!bridge?.workspace?.revealProjectFolder) {
        report(projectId, projectNotice(t, 'studio.folderUnsupported'))
        return
      }
      void bridge.workspace.revealProjectFolder({ projectId }).catch((error: unknown) => {
        logRendererError('project-reveal-folder-failed', error)
        report(projectId, projectOperationFailureText('revealFolder', error, t))
      })
    },
    [report, t],
  )

  // 创建并打开项目的单一编排点（收口创建入口的重复拼装，P1）：
  // 取得项目编号 → 刷新库 → 核对打开顺序 → 落地视图 → hydrate。落地视图是 spec 必填字段，
  // 由调用方显式声明（审计 A11）。
  // 桌面端 createLocalProject 经 IPC 落到 ~/Documents/Nomi Projects 自动文件夹，Web 端落
  // localStorage；要绑定自选目录走「打开文件夹」（openWorkspaceFolder，另一条带 rootPath 的路径）。
  // 单飞 + 「被顶掉不算失败」两条规则住在 projectCreationFlight，所有创建入口经这里得到同一份保证。
  const creationFlightRef = React.useRef<Promise<ProjectCreationOutcome> | null>(null)
  const createAndOpenProject = React.useCallback(
    (spec: ProjectCreationSpec): Promise<ProjectCreationOutcome> =>
      shareProjectCreation(creationFlightRef, async () => {
        const sequence = hydrationSequenceRef.current
        const projectId = await spec.project()
        refreshProjects()
        // 等创建落盘时用户可能已打开别的项目。保留新卡片，不抢回视图。
        if (sequence !== hydrationSequenceRef.current) return { projectId, opened: false }
        const opened = await openCreatedProject(() => hydrateProject(projectId, { workspaceMode: spec.workspaceMode }))
        return { projectId, opened }
      }),
    [hydrateProject, refreshProjects],
  )

  const newProject = React.useCallback(() => {
    // 「新建项目」：默认位置建项目，落「创作」区（CTA「从一段文字或想法开始」）。
    void createAndOpenProject({ workspaceMode: 'creation', project: async () => (await createLocalProject()).id }).catch((error) => {
      logRendererError('project-create-failed', error)
      report(null, projectOperationFailureText('create', error, t))
    })
  }, [createAndOpenProject, report, t])

  // 「冬禾护手霜」与顶栏右上问号六条教程共用同一宿主（零花费，不覆盖已有项目内容）。
  const openFirstFilm = useHelpTutorialHost({
    inProject: view === 'studio' && activeProject !== null,
    isHydrating: hydratingProjectRef,
    creationFlightRef,
    hydrationSequenceRef,
    createAndOpenProject,
    report,
    language: i18n.language,
    t,
  })

  // 接完模型（单一目录仓推送/刷新）→ 状态重查，让缺模型状态条/弱入口即时翻面
  // （面板还开着时也更新，不必等用户关面板）。
  React.useEffect(() => subscribeCatalogStore(() => refreshModelStatus()), [refreshModelStatus])

  const closeBrowser = React.useCallback(() => {
    setBrowserOpened(false)
  }, [])

  const deleteProject = React.useCallback(
    async (project: LocalProjectSummary) => {
      // 应用内确认框（审计 A7）：原生 window.confirm 脱设计系统、E2E 测不到、Electron/macOS 有焦点丢失史。
      // 整条流程（确认文案 → 意图 → 进回收站 / 只移除 → 提示）在 runProjectDeleteFlow，单测 projectDeleteFlow.test.ts。
      setFeedback(null)
      await runProjectDeleteFlow(project, {
        t,
        platform: getDesktopBridge()?.platform,
        confirm: confirmDialog,
        isActive: (projectId) => activeProjectIdRef.current === projectId,
        releaseActive: () => releaseProjectSession(projectSurface, passForDeletedProject()),
        leaveToLibrary: () => {
          activeProjectIdRef.current = null
          setActiveProject(null)
          setView('library')
          navigate(buildStudioUrl(), { replace: true })
        },
        deleteLocalProject,
        onMovedToTrash: (message) => toast(message, 'success'),
        onRemovedWithoutTrash: (message) => toast(message, 'info'),
        onFailed: (projectId, error, trashBin) => {
          logRendererError('project-delete-failed', error)
          report(projectId, projectOperationFailureText('delete', error, t, { trashBin }))
          refreshProjects() // 状态变了 / 没删成：刷新卡片，让用户按此刻的状态再决定
        },
      })
    },
    [navigate, projectSurface, refreshProjects, report, t],
  )

  React.useEffect(() => {
    if (initialHydrationAttemptedRef.current) return
    initialHydrationAttemptedRef.current = true
    if (!routeProjectId) return
    let cancelled = false
    void hydrateProject(routeProjectId, { replaceUrl: true })
      .then((opened) => {
        if (!cancelled && !opened) navigate(buildStudioUrl(), { replace: true })
      })
      .catch((error: unknown) => {
        if (error instanceof ProjectHydrationSupersededError) return
        logRendererError('project-hydrate-failed', error, { trigger: 'route' })
      })
    return () => {
      cancelled = true
    }
  }, [hydrateProject, navigate, routeProjectId])

  React.useEffect(() => {
    if (!initialHydrationAttemptedRef.current || hydratingProjectRef.current) return
    if (!routeProjectId || routeProjectId === activeProjectIdRef.current) return
    void hydrateProject(routeProjectId, { replaceUrl: true })
      .then((ok) => {
        if (!ok) navigate(buildStudioUrl(activeProjectIdRef.current), { replace: true })
      })
      .catch((error: unknown) => {
        if (!(error instanceof ProjectHydrationSupersededError)) logRendererError('project-hydrate-failed', error)
      })
  }, [hydrateProject, navigate, routeProjectId])

  React.useEffect(() => () => { if (projectId) dismissSavedCopy(projectId) }, [projectId])

  // 只随打开实例绑定。标题、列表回执、语言变化都不能触发解绑时的正文冲刷。
  const acceptSaved = React.useEffectEvent((saved: LocalProjectSummary) => {
    const current = currentProject.current
    if (!current || !sameProjectInstance(current, saved) || (current.revision !== undefined
      && (saved.revision === undefined || saved.revision < current.revision ||
        (saved.revision === current.revision && saved.name !== current.name)))) {
      refreshProjects()
      return
    }
    setFeedback(previous => previous?.projectId === saved.id ? null : previous)
    setActiveProject(previous => previous === current ? saved : previous)
    announceSavedCopy(saved, t, project => createAndOpenProject({ workspaceMode: useWorkbenchStore.getState().workspaceMode, project }))
  })
  const onAutosaveError = React.useEffectEvent((error: unknown) => {
    if (firstAutosaveFailure(projectId ?? '', projectSaveReason(error) ?? String(error))) logRendererError('project-save-failed', error, { trigger: 'autosave' })
    // 没存上的红字由保存队列自己出（UnsavedProjectsNotice）；这里只补「订阅根本没接上」那一种。
    if (projectId && !unsavedProjects().some((entry) => entry.projectId === projectId)) report(projectId, projectOperationFailureText('save', error, t))
  })
  React.useEffect(() => {
    const opened = currentProject.current
    if (!opened || opened.id !== projectId) return
    const opening = hydrationSequenceRef.current
    let disposed = false
    const current = () => !disposed && opening === hydrationSequenceRef.current && activeProjectIdRef.current === opened.id
    let unbind: (() => Promise<void>) | undefined
    void ensureProjectPersistenceService().then(({ service }) => {
      if (!current()) return
      const rawUnbind = service.bindProjectPersistence({
        project: opened,
        isHydrating: () => hydratingProjectRef.current,
        canPersist: () => activeProjectIdRef.current === opened.id,
        onSaved: (saved) => {
          if (current()) acceptSaved(saved)
          else refreshProjects()
        },
        onSaveError: (error) => {
          if (current()) onAutosaveError(error)
        },
      })
      let unbound: Promise<void> | undefined
      unbind = () => unbound ??= rawUnbind()
      projectPersistenceUnbindRef.current = unbind
    })
    return () => {
      disposed = true
      if (unbind && projectPersistenceUnbindRef.current === unbind) {
        projectPersistenceUnbindRef.current = null
      }
      void unbind?.().catch(() => undefined) // onSaveError already reports the failure; React cleanup cannot await.
    }
  }, [bindingEpoch, ensureProjectPersistenceService, projectId, refreshProjects])

  useWorkspaceEvents(view === 'studio' ? activeProject?.id : null, (type) => {
    if (type === 'canvas.updated' || type === 'timeline.updated' || type === 'creation.updated') {
      void hydrateProject(activeProject!.id).catch((error: unknown) => {
        if (!(error instanceof ProjectHydrationSupersededError)) logRendererError('project-hydrate-failed', error)
      })
    }
  })

  const leaveProject: () => Promise<void> = React.useCallback(async () => {
    const unbindPersistence = projectPersistenceUnbindRef.current
    const release = async (pass: ProjectExitPass) => {
      if (projectPersistenceUnbindRef.current === unbindPersistence) projectPersistenceUnbindRef.current = null
      try {
        await releaseProjectSession(projectSurface, pass)
      } catch (error: unknown) {
        logRendererError('project-release-failed', error)
        return
      }
      // 持久化解绑已在上方完成：先落盘、await 解绑（等保存锁回执）、引用未变才清空（docs/fixes/2026-09-07-project-save-lock-receipt）。
      // 合并 main 时这里曾被带回「释放后同步解绑」的旧写法，那是本修复替掉的版本，不要再加回来。
      activeProjectIdRef.current = null
      setActiveProject(null)
      setView('library')
      navigate(buildStudioUrl(), { replace: false })
      releaseWorkbenchProjectRuntimeState()
      refreshProjects()
    }
    let unbound = false
    const left = await leaveWhenSaved({
      trigger: 'leave', projectId: currentProject.current?.id ?? '', name: currentProject.current?.name,
      save: () => saveBeforeProjectExit(unbindPersistence && (() => { unbound = true; return unbindPersistence() })),
      proceed: release, again: () => leaveProject(),
      leaveAnyway: async (pass) => { await setAsideUnsaved(unbindPersistence); await release(pass) },
    })
    // 只有订阅已经解掉、后面又失败时才要接回去；没解掉就接第二份，同一个项目会有两个主人。
    if (!left && unbound && projectPersistenceUnbindRef.current === unbindPersistence) bindAgain()
  }, [navigate, projectSurface, refreshProjects])
  const backToLibrary = useProjectLeaveAction(leaveProject)

  const handleRenameProject: RenameProject = async (target, name, undoOf) => {
    const opening = hydrationSequenceRef.current
    const current = () => opening === hydrationSequenceRef.current && !hydratingProjectRef.current
      && activeProjectIdRef.current === target.id && currentProject.current && sameProjectInstance(currentProject.current, target)
    const service = projectPersistenceServiceRef.current
    if (!service || !current()) {
      refreshProjects()
      return null
    }
    const receipt = await service.renameInSession(target, name, undoOf)
    if (!receipt) return null
    const latest = currentProject.current
    if (!current() || !latest || !applyRenameReceipt(latest, receipt)) {
      refreshProjects()
      return null
    }
    setActiveProject(previous => previous ? applyRenameReceipt(previous, receipt) ?? previous : previous)
    return receipt
  }

  const globalBrowserDialog =
    browserOpened || browserMounted ? (
      <React.Suspense key="global-browser-dialog" fallback={null}>
        <NomiBrowserDialog opened={browserOpened} onClose={closeBrowser} />
      </React.Suspense>
    ) : null
  const settingsDialog = settingsDialogController.opened ? (
    <SettingsDialog
      initialTab={settingsDialogController.initialTab}
      initialSection={settingsDialogController.initialSection}
      initialModelPageRequest={settingsDialogController.modelPageRequest}
      onClose={settingsDialogController.closeSettings}
    />
  ) : null
  const projectFeedback = feedback?.message ? <p role="alert" className="m-0 px-4 py-2 text-caption text-nomi-danger">{feedback.message}</p> : null
  const connectOriginLabel =
    view === 'studio'
      ? activeProject?.name || t('appBar.untitledProject')
      : t('appShell.topbar.library')
  const viewContent =
    view === 'library' ? (
      <ProjectLibraryPage
        chooseProjectRef={chooseProject}
        projectFeedback={feedback}
        onOpenProject={openProject}
        onDeleteProject={deleteProject}
        onRenameProject={renameLocalProject}
        onNewProject={() => void newProject()}
        onOpenFolder={() => void openWorkspaceFolder()}
        onRevealProjectFolder={revealProjectFolder}
        onOpenModelCatalog={openApimartConnect}
        onOpenSettings={settingsDialogController.openDefaultSettings}
        onOpenFirstFilm={openFirstFilm}
        hasTextModel={hasTextModel}
      />
    ) : (
      <div className={cn('nomi-studio-app w-full h-screen min-h-0 bg-nomi-bg')} aria-label={t('studio.aria')}>
        <WorkbenchShell
          projectFeedback={<><UnsavedProjectsNotice onOpen={openProject} />{feedback?.projectId === activeProject?.id ? projectFeedback : null}</>}
          generation={
            <React.Suspense fallback={<GenerationCanvasLoading />}>
              {/* relative 包一层:S2b 计划 overlay 与画布同坐标系,且不喂巨壳 */}
              <div className={cn('relative w-full h-full')}>
                <TextModelAvailability value={hasTextModel}><GenerationCanvas /></TextModelAvailability>
                {/* P4 S5 画布落地 host（跟着画布常驻）：poll 活跃多镜 Run 喂占位三态 + 进度通知 + 删节点上报 detach。 */}
                <ProductionCanvasLandingHost projectId={activeProject?.id ?? null} />
                {/* 拆解面板宿主：为占着右槽的源视频渲染就近停靠面板（互斥共占，收起态状态留槽不丢）。 */}
              </div>
            </React.Suspense>
          }
          projectId={activeProject?.id ?? null}
          projectName={activeProject?.name}
          renameTarget={activeProject}
          onBackToLibrary={backToLibrary}
          onOpenSettings={settingsDialogController.openDefaultSettings}
          onRenameProject={handleRenameProject}
          onOpenProject={openProject}
          onNewProject={() => void newProject()}
        />

      </div>
    )

  return (
    <>
      {globalBrowserDialog}
      {apimartConnectOpened ? (
        <ApimartConnectPage
          originLabel={connectOriginLabel}
          {...apimartConnect}
          onBack={() => setApimartConnect(null)}
          onSaved={() => {
            refreshModelStatus()
            setApimartConnect(null)
          }}
          onOpenSettings={settingsDialogController.openDefaultSettings}
        />
      ) : null}
      {apimartConnectOpened && view === 'library' ? null : (
        <div className={apimartConnectOpened ? 'hidden' : 'contents'} aria-hidden={apimartConnectOpened || undefined}>
          {viewContent}
        </div>
      )}
      {settingsDialog}
      {handbookOpened ? (
        <React.Suspense fallback={null}>
          <HandbookPanel opened={handbookOpened} onClose={() => setHandbookOpened(false)} />
        </React.Suspense>
      ) : null}
      <ConfirmDialogHost />
      <FeedbackShareHost />
      <UpdateDialog />
      <WhatsNewDialog {...(view === 'studio' && activeProject
        ? { openCanvas: () => useWorkbenchStore.getState().setWorkspaceMode('generation') }
        : { chooseProject: () => chooseProject.current?.() })} />
      <SpendConfirmHost />
    </>
  )
}
