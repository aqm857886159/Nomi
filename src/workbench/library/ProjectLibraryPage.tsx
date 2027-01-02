import { UpdateNotices } from '../../ui/app-shell/UpdateNotices'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconFolderOpen,
  IconPlugConnected,
  IconPlus,
  IconRefresh,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DesignEmptyState, NomiSkeleton } from '../../design'
import { ShellFrame } from '../../ui/app-shell/shell/ShellFrame'
import { ShellTopBar } from '../../ui/app-shell/shell/ShellTopBar'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { notify } from '../../ui/notificationPolicy'
import { useLocalProjects } from './localProjectStore'
import type { RenameProject } from '../project/useProjectRenameInput'
import type { LocalProjectSummary } from './localProjectStore'
import type { ProjectTemplateId } from './projectTemplates'
import { sortByLibraryUsage, useLibraryUsageVersion } from './libraryDiscovery'
import { usePendingContentDeepLink } from './libraryContentDeepLink'
import { filterProjectLibraryItems } from './libraryAdapters'
import { LibraryDiscoveryToolbar } from './LibraryDiscoveryToolbar'
import { FirstFilmScreen } from './firstFilm/FirstFilmScreen'
import { StartElsewhere } from './firstFilm/StartElsewhere'
import { getDesktopBridge } from '../../desktop/bridge'
import { useOnboardingModelAvailability } from '../../ui/onboarding/onboardingModelAvailability'
import { ProjectCard } from './ProjectCard'
import ProjectSyncBadge from './ProjectSyncBadge'
import { PROJECT_WALL_CLASS, PROJECT_WALL_ITEM_CLASS } from './projectWall'
import { syncStatusBlocksOpen } from './projectSyncFace'
import { librarySyncInspect, useLibrarySyncInspections } from './projectSyncInspectStore'
import { useProjectSyncActions } from './useProjectSyncActions'
import { UnsavedProjectsNotice } from '../project/UnsavedProjectsNotice'
import { subscribeUnsavedProjects, unsavedProjects } from '../project/workbenchProjectSession'

const SkillLibraryContent = lazyWithChunkBoundary('i18n:sidebar.skillLibrary', () =>
  import('../skillLibrary/SkillLibraryPanel').then((module) => ({ default: module.SkillLibraryContent })))
const PromptLibraryContent = lazyWithChunkBoundary('i18n:sidebar.promptLibrary', () =>
  import('../promptLibrary/PromptLibraryPanel').then((module) => ({ default: module.PromptLibraryContent })))

/** 项目库左上页签（10-08 外壳拍板稿 Library 板）：项目库不放左栏，Skill / 提示词在这里是页签，进项目后在左栏抽屉里。 */
type LibraryTab = 'projects' | 'skills' | 'prompts'

type Props = {
  projectFeedback?: { projectId: string | null; message: string } | null
  chooseProjectRef?: React.Ref<() => void>
  onOpenProject: (projectId: string) => void
  onDeleteProject: (project: LocalProjectSummary) => void
  onRenameProject?: RenameProject
  onNewProject: (templateId?: ProjectTemplateId) => void
  onOpenFolder?: () => void
  onRevealProjectFolder?: (projectId: string) => void
  onOpenModelCatalog?: () => void
  /** 打开集中设置页（顶栏齿轮）；缺省则不渲染齿轮入口。 */
  onOpenSettings?: () => void
  /** 打开随安装包带的那条片子（没有就建一份）：第一屏的「改这行字」，和有项目以后工具行的「新手引导」。 */
  onOpenFirstFilm: () => void
  /** null = 查询中（不渲染告警）；false 时弱入口隐藏、状态条升权（单一入口互斥） */
  hasTextModel?: boolean | null
}

export default function ProjectLibraryPage({
  projectFeedback,
  chooseProjectRef,
  onOpenProject,
  onDeleteProject,
  onRenameProject,
  onNewProject,
  onOpenFolder,
  onRevealProjectFolder,
  onOpenModelCatalog,
  onOpenSettings,
  onOpenFirstFilm,
  hasTextModel = null,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const unsaved = React.useSyncExternalStore(subscribeUnsavedProjects, unsavedProjects, unsavedProjects)
  const {
    loading: availabilityLoading,
    hasUsableModelConnection: catalogHasUsableConnection,
  } = useOnboardingModelAvailability()
  // 项目列表由本页自己读：它是这份数据的唯一消费者，外壳不该当数据管道（R9）。
  // `useLocalProjects` 是单一 SWR key，外壳侧的 `refreshProjects` 与这里共享同一份缓存，不是第二个真相源。
  const { projects, projectsError, projectsLoading, refreshProjects: onRetryLoadProjects } = useLocalProjects()
  const [query, setQuery] = React.useState('')
  const [sourceFilter, setSourceFilter] = React.useState<'all' | 'native' | 'folder'>('all')
  const usageVersion = useLibraryUsageVersion()
  const normalizedQuery = query.trim()
  const syncInspectionByProject = useLibrarySyncInspections()
  const [openSyncProjectId, setOpenSyncProjectId] = React.useState<string | null>(null)
  const { openAttempt, recheckSync, syncRecheckFailedId, openConflict } = useProjectSyncActions(onOpenProject, setOpenSyncProjectId)
  const [openCheckFailedId, setOpenCheckFailedId] = React.useState<string | null>(null)
  const searchedProjects = React.useMemo(() => {
    // The usage hook is a renderer invalidation signal; keep it in this memo's
    // dependency list so a just-opened project moves without another action.
    void usageVersion
    const sorted = sortByLibraryUsage(
      projects,
      'project',
      (project) => project.id,
      (project) => project.updatedAt,
    )
    return filterProjectLibraryItems(sorted, query)
  }, [projects, query, usageVersion])
  // 来源筛选是否展示由原始项目列表决定，不按搜索结果计数判断，避免搜索未命中外部目录时筛选条闪隐。
  const hasFolderProjects = React.useMemo(
    () => projects.some((project) => project.source === 'folder'),
    [projects],
  )
  React.useEffect(() => {
    if (!hasFolderProjects && sourceFilter !== 'all') setSourceFilter('all')
  }, [hasFolderProjects, sourceFilter])
  const effectiveSourceFilter = hasFolderProjects ? sourceFilter : 'all'
  const sourceCounts = React.useMemo(
    () => ({
      all: searchedProjects.length,
      native: searchedProjects.filter((project) => project.source !== 'folder').length,
      folder: searchedProjects.filter((project) => project.source === 'folder').length,
    }),
    [searchedProjects],
  )
  const filteredProjects =
    effectiveSourceFilter === 'all'
      ? searchedProjects
      : searchedProjects.filter((project) =>
          effectiveSourceFilter === 'folder' ? project.source === 'folder' : project.source !== 'folder',
        )
  // 卡片上的同步状态在首屏画完之后才在后台查（调度规则见 projectSyncInspectScheduler.ts）：
  // 项目没变就不重查，聚焦也只是重新登记，不再每次全量发。
  React.useEffect(() => {
    const request = (): void => librarySyncInspect.request(projects)
    request()
    window.addEventListener('focus', request)
    return () => window.removeEventListener('focus', request)
  }, [projects])

  const sourceOptions: Array<{ id: 'all' | 'native' | 'folder'; label: string; count: number }> = [
    { id: 'all', label: t('library.all'), count: sourceCounts.all },
    { id: 'native', label: t('library.local'), count: sourceCounts.native },
    { id: 'folder', label: t('library.folders'), count: sourceCounts.folder },
  ]
  const projectsRef = React.useRef(projects)
  projectsRef.current = projects
  const openProject = React.useCallback((projectId: string): void => {
    const attempt = ++openAttempt.current
    setOpenCheckFailedId(null)
    const workspace = getDesktopBridge()?.workspace
    const canChooseCopy = Boolean(workspace?.syncOpenConflict)
    const cached = syncInspectionByProject[projectId]
    const project = projects.find((item) => item.id === projectId)
    // 只有宿主没有单项目实时只读检查口时，才退回看上次缓存的角标。
    if (!workspace?.syncInspect && cached && syncStatusBlocksOpen(cached, canChooseCopy)) {
      setOpenSyncProjectId(projectId)
      return
    }
    // 角标只代表上次检查。点卡时必须拿刚查的只读结果，旧缓存既不放过新变动，也不拦住已就绪的卡。
    // 清单读不下去的卡仍由打开流程提供备份恢复。
    if (project?.rootPath && workspace && (workspace.syncInspect || !cached)) {
      const check = workspace.syncInspect
        ? workspace.syncInspect({ projectId, adopt: false })
        : workspace.syncInspectMany?.([projectId]).then((batch) => batch[projectId])
      if (!check) {
        setOpenCheckFailedId(projectId)
        return
      }
      void check.then((inspection) => {
        if (attempt !== openAttempt.current) return
        const latestProject = projectsRef.current.find((item) => item.id === projectId)
        if (!latestProject || latestProject.rootPath !== project.rootPath || latestProject.missing || latestProject.unreadableReason) return
        if (!inspection) {
          setOpenCheckFailedId(projectId)
          return
        }
        if (inspection.status === 'registration-unknown') {
          // 后台可能在点卡检查期间先发现分叉。未知不能撤掉它，也不能留下就绪徽标。
          const current = librarySyncInspect.snapshot()[projectId]
          if (current && syncStatusBlocksOpen(current, canChooseCopy)) {
            setOpenSyncProjectId(projectId)
            return
          }
          if (inspection.projectId !== projectId || inspection.rootPath !== project.rootPath) {
            setOpenCheckFailedId(projectId)
            return
          }
          onOpenProject(projectId)
          if (inspection.registrationUnavailable && onRevealProjectFolder) {
            notify({
              level: 'background',
              identity: 'sync-registration-' + projectId,
              reason: 'registration-unavailable',
              type: 'warning',
              message: t('library.syncRegistrationUnavailable', { name: project.name }),
              actionLabel: t('library.syncOpenFolder'),
              onAction: () => onRevealProjectFolder(projectId),
            })
          }
          return
        }
        librarySyncInspect.set(latestProject, inspection)
        if (syncStatusBlocksOpen(inspection, canChooseCopy)) setOpenSyncProjectId(projectId)
        else {
          setOpenSyncProjectId((current) => current === projectId ? null : current)
          onOpenProject(projectId)
        }
      }).catch(() => {
        if (attempt === openAttempt.current) setOpenCheckFailedId(projectId)
      })
      return
    }
    onOpenProject(projectId)
  }, [onOpenProject, onRevealProjectFolder, openAttempt, projects, syncInspectionByProject, t])
  // 10-08 外壳重设计：模型接入 / 浏览器 / 设置都在 40px 合一顶栏或设置里；已有项目且未连模型时顶部出一行提示条（O1b-library）。
  const [tab, setTab] = React.useState<LibraryTab>('projects')
  const pendingDeepLink = usePendingContentDeepLink()
  React.useEffect(() => {
    if (pendingDeepLink?.kind === 'skill') setTab('skills')
    else if (pendingDeepLink?.kind === 'prompt') setTab('prompts')
  }, [pendingDeepLink])
  const listFailed = Boolean(projectsError)
  React.useEffect(() => () => { openAttempt.current += 1 }, [openAttempt, tab, listFailed])
  const projectsTab = React.useRef<HTMLButtonElement>(null)
  React.useImperativeHandle(chooseProjectRef, () => () => {
    setTab('projects')
    projectsTab.current?.focus()
  }, [])
  // Skill / 提示词页签的工具（搜索、类型、导入、新建）和页签同一行（拍板图 SkillLibrary / PromptLibrary）：这一格是它们的落点，库内容自己 portal 进来。
  const [libraryToolbar, setLibraryToolbar] = React.useState<HTMLDivElement | null>(null)
  const libraryTab = tab === 'skills' || tab === 'prompts'
  // 库里一个项目都没有（读完了、没读错）= 第一屏：先看一条做好的片子，拿它试手。连没连模型都一样，只差下面那两行小字说不说。
  const firstRun = !projectsError && !projectsLoading && projects.length === 0
  const hasUsableConnection = catalogHasUsableConnection || hasTextModel === true
  const hasCatalogBridge = Boolean(getDesktopBridge()?.modelCatalog)
  const modelUnconnected = hasCatalogBridge
    ? !availabilityLoading && !hasUsableConnection
    : hasTextModel === false
  const showModelBanner = !firstRun && !projectsLoading && !projectsError && modelUnconnected && Boolean(onOpenModelCatalog)
  const tabs: Array<{ id: LibraryTab; label: string }> = [
    { id: 'projects', label: t('appShell.library.tabProjects') },
    { id: 'skills', label: t('appShell.library.tabSkills') },
    { id: 'prompts', label: t('appShell.library.tabPrompts') },
  ]
  // ── 已有项目但未连模型 → 顶部一行提示条（O1b-library；老用户有任一可用连接时不出） ──
  const modelBanner = showModelBanner && onOpenModelCatalog ? (
    <section
      className="flex min-h-11 items-center gap-2.5 rounded-panel bg-nomi-info-soft py-1.5 pl-3.5 pr-2 text-body-sm text-nomi-info-ink ring-1 ring-inset ring-nomi-line"
      aria-label={t('library.modelStatus')}
      data-model-banner="true"
    >
      <IconPlugConnected size={16} stroke={1.5} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{t('library.textModelMissing')}</span>
        <span className="ml-1.5 text-nomi-info-ink/80">{t('library.textModelMissingHint')}</span>
      </span>
      <button
        type="button"
        onClick={onOpenModelCatalog}
        data-testid="open-model-settings"
        className="h-7 shrink-0 rounded-pill border-0 bg-nomi-paper px-3 text-caption font-medium text-nomi-info-ink ring-1 ring-nomi-line transition-colors hover:bg-nomi-info-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
      >
        {t('library.connectTextModel')}
      </button>
    </section>
  ) : null

  const page = (
    <div className="nomi-library-page flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-panel bg-nomi-paper font-nomi-sans text-body-sm leading-normal text-nomi-ink antialiased ring-1 ring-nomi-line-soft" data-library-tab={tab}>
      <main className={cn('nomi-library-page__main flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-8 pt-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', libraryTab ? 'pb-0' : firstRun ? 'pb-8' : 'pb-12')}>
        {/* 通知位（#1135）：热修横幅；没有要出的内容时自己隐藏。 */}
        <UpdateNotices />
        <UnsavedProjectsNotice onOpen={onOpenProject} />
        {projectFeedback?.message && !filteredProjects.some((project) => project.id === projectFeedback.projectId) ? <p role="alert" className="m-0 text-caption text-nomi-danger">{projectFeedback.message}</p> : null}
        {/* ── 页签行：项目 · Skill · 提示词；项目页签有项目时同一行是筛选、搜索与右上两颗按钮 ── */}
        <section className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
          {/* 一个项目都没有的人先看片子，三个标签等他有了项目再露。正停在 Skill / 提示词里时不收，收了就回不来。 */}
          {firstRun && !libraryTab ? null : (
            <div className="flex items-baseline gap-5" role="tablist" aria-label={t('appShell.library.tabsAria')}>
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  ref={item.id === 'projects' ? projectsTab : undefined}
                  data-library-tab-button={item.id}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    'h-8 border-0 bg-transparent p-0 text-title font-semibold transition-colors',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nomi-ink',
                    tab === item.id ? 'text-nomi-ink' : 'text-nomi-ink-40 hover:text-nomi-ink-80',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
          {libraryTab ? <div ref={setLibraryToolbar} className="contents" data-library-toolbar={tab} /> : null}
          {tab === 'projects' && !firstRun ? (
            <>
              {hasFolderProjects ? (
                <div
                  className="ml-1 inline-flex h-7 items-center gap-0.5 rounded-pill bg-nomi-ink-05 p-0.5"
                  aria-label={t('library.sourceFilter')}
                >
                  {sourceOptions.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={effectiveSourceFilter === option.id}
                      onClick={() => setSourceFilter(option.id)}
                      className={cn(
                        'inline-flex h-6 items-center gap-1 rounded-pill border-0 bg-transparent px-2.5 text-caption font-inherit cursor-pointer',
                        'text-nomi-ink-60 transition-[background,color,box-shadow] duration-nomi-micro hover:text-nomi-ink',
                        effectiveSourceFilter === option.id && 'bg-nomi-paper font-medium text-nomi-ink shadow-nomi-sm',
                      )}
                    >
                      {option.label}
                      <span className="tabular-nums text-nomi-ink-40">{option.count}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <LibraryDiscoveryToolbar
                query={query}
                onQueryChange={setQuery}
                placeholder={t('library.searchPlaceholder')}
                ariaLabel={t('library.searchPlaceholder')}
                searchSize="sm"
                className="min-w-0 flex-none"
                searchClassName="w-[200px] max-w-full flex-none"
              />
              <span className="flex-1" />
              <div className="flex shrink-0 items-center gap-2">
                {onOpenFolder ? (
                  // Library 板的文字胶囊 + 控件文案契约「带字 ≤4 字」两条同时满足：「选文件夹」/「Open folder」
                  // （10-08 协调裁决 C12 → B）。
                  <button
                    type="button"
                    onClick={onOpenFolder}
                    className="inline-flex h-7 items-center gap-1.5 rounded-pill border-0 bg-nomi-paper px-3 text-caption font-medium text-nomi-ink-80 ring-1 ring-nomi-line transition-colors hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
                    data-library-open-folder
                  >
                    <IconFolderOpen size={14} stroke={1.5} className="text-nomi-ink-60" aria-hidden="true" />
                    {t('appShell.library.openFolder')}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => onNewProject()}
                  className="inline-flex h-7 items-center gap-1 rounded-pill border-0 bg-nomi-ink pl-2.5 pr-3.5 text-caption font-medium text-nomi-paper transition-colors hover:bg-nomi-ink-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nomi-ink"
                  data-library-new-project
                >
                  <IconPlus size={14} stroke={1.8} aria-hidden="true" />
                  {t('appShell.library.newProject')}
                </button>
              </div>
            </>
          ) : null}
          {tab === 'projects' && firstRun ? <><span className="flex-1" /><StartElsewhere onNewProject={() => onNewProject()} onOpenFolder={onOpenFolder} /></> : null}
        </section>

        {tab === 'skills' ? (
          <React.Suspense fallback={null}>
            <SkillLibraryContent host="page" toolbarHost={libraryToolbar} className="min-h-0 flex-1" />
          </React.Suspense>
        ) : tab === 'prompts' ? (
          <React.Suspense fallback={null}>
            <PromptLibraryContent host="page" toolbarHost={libraryToolbar} className="min-h-0 flex-1" />
          </React.Suspense>
        ) : firstRun ? (
          <FirstFilmScreen connected={availabilityLoading ? null : hasUsableConnection} onOpen={onOpenFirstFilm} />
        ) : (
        <>
          {modelBanner}

          {/* 四态顺序不能变：error → loading → empty。读取失败时 projects 是 fallback []，
              先判空态就会把「读不到」渲染成首启空库引导屏（用户读作「我的项目全没了」）。 */}
          {projectsError ? (
            <div data-testid="library-load-error" role="alert">
            <DesignEmptyState
              density="inline"
              icon={<IconAlertTriangle size={30} stroke={1.6} className="text-nomi-danger" aria-hidden="true" />}
              title={t('library.loadFailedTitle')}
              description={
                <>
                  <div>{t('library.loadFailedDescription')}</div>
                  {projectsError.message ? (
                    // 原文是内部技术串，不当正文：折叠在「技术详情」里（和节点错误卡 / 更新弹窗同一个做法）。
                    <details className="mt-1 text-micro text-nomi-ink-40" data-library-load-error-details>
                      <summary className="cursor-pointer hover:text-nomi-ink-60">{t('generationCommon.error.technicalDetails')}</summary>
                      <pre className="mb-0 mt-1.5 max-h-[88px] select-text overflow-auto whitespace-pre-wrap break-all rounded-nomi-sm bg-nomi-ink-05 p-2 text-left font-nomi-mono text-micro text-nomi-ink-60">{projectsError.message}</pre>
                    </details>
                  ) : null}
                </>
              }
              action={
                onRetryLoadProjects ? (
                  <button
                    type="button"
                    data-testid="library-load-retry"
                    className="inline-flex h-8 items-center gap-1.5 px-4 rounded-pill border-0 bg-nomi-ink text-nomi-paper text-body-sm font-medium font-inherit cursor-pointer transition-colors hover:bg-nomi-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nomi-ink"
                    onClick={onRetryLoadProjects}
                  >
                    <IconRefresh size={14} stroke={1.8} aria-hidden="true" />
                    {t('library.retryLoad')}
                  </button>
                ) : undefined
              }
            />
            </div>
          ) : projectsLoading ? (
            // 首屏读取中：骨架屏占位（统一组件 NomiSkeleton），别拿空态文案顶——
            // 「还没有项目」在数据还没到的时候是一句假话。
            <div className={PROJECT_WALL_CLASS} data-testid="library-loading" aria-label={t('library.loadingProjects')}>
              {[16 / 9, 9 / 16, 1, 16 / 9].map((ratio, slot) => (
                <div key={slot} style={{ '--r': ratio } as React.CSSProperties} className={PROJECT_WALL_ITEM_CLASS}>
                  <NomiSkeleton className="aspect-[var(--r)] h-auto rounded-panel" />
                </div>
              ))}
            </div>
          ) : filteredProjects.length === 0 ? (
            // 审计 A10：库非空但「搜索 × 来源 tab」过滤后为空——给空态与出路（统一空态组件）。
            <DesignEmptyState
              density="inline"
              title={
                normalizedQuery
                  ? t('library.noMatchNamed', { query: query.trim() })
                  : t('library.noProjectsInSource')
              }
              action={
                normalizedQuery ? (
                  <button
                    type="button"
                    className="inline-flex h-7 items-center px-3 rounded-nomi-sm border border-nomi-line bg-nomi-paper text-caption text-nomi-ink-80 cursor-pointer hover:bg-nomi-ink-05"
                    onClick={() => setQuery('')}
                  >
                    {t('library.clearSearch')}
                  </button>
                ) : undefined
              }
            />
          ) : null}
          <div className={PROJECT_WALL_CLASS}>
            {filteredProjects.map((project) => {
              const inspection = syncInspectionByProject[project.id]
              const reveal = onRevealProjectFolder ? () => onRevealProjectFolder(project.id) : undefined
              return (
                <ProjectCard
                  key={project.id}
                  project={project}
                  problem={[
                    projectFeedback?.projectId === project.id ? projectFeedback.message : undefined,
                    openCheckFailedId === project.id ? t('library.syncBeforeOpenFailed') : undefined,
                  ].filter(Boolean).join(' ')}
                  onOpen={() => openProject(project.id)}
                  onRename={onRenameProject}
                  onRevealFolder={reveal}
                  onDelete={() => onDeleteProject(project)}
                  syncBadge={unsaved.some((entry) => entry.projectId === project.id) && (!inspection || inspection.status === 'ready') ? (
                    // 手上还欠着这个项目的改动时，不许说「已就绪」。
                    <span className="shrink-0 whitespace-nowrap text-micro text-nomi-danger">{t('library.syncBadgeUnsaved')}</span>
                  ) : project.rootPath && !project.unreadableReason && inspection ? (
                    <ProjectSyncBadge
                      inspection={inspection}
                      rootPath={project.rootPath}
                      open={openSyncProjectId === project.id}
                      onToggle={() => {
                        openAttempt.current += 1
                        setOpenSyncProjectId((current) => current === project.id ? null : project.id)
                      }}
                      onClose={() => {
                        openAttempt.current += 1
                        setOpenSyncProjectId(current => current === project.id ? null : current)
                      }}
                      onRecheck={() => { void recheckSync(project) }}
                      onOpenConflict={openConflict && ((id) => openConflict(project, id))}
                      onOpenFolder={reveal}
                      recheckFailed={syncRecheckFailedId === project.id}
                    />
                  ) : null}
                />
              )
            })}
          </div>
        </>
        )}
      </main>
    </div>
  )
  // 10-08 外壳重设计：项目库与项目内同一条 40px 顶栏；项目库不放左栏（Skill / 提示词在上面的页签里）。
  return (
    <div className="h-screen w-full bg-nomi-chrome">
      <ShellFrame topBar={<ShellTopBar workspaceMode={null} onOpenSettings={onOpenSettings} />}>
        {page}
      </ShellFrame>
    </div>
  )
}
