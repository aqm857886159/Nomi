import { NOMI_DURATION_MS, exitDurationMs } from '../../../design/motion'
// 左栏：60px（图标 + 11px 字），创作 / 生成 / 预览三面同一条（10-08 外壳拍板稿 Main / CreationDoc / Chrome 三块板）。
//
//   这个项目的：文稿（创作内容树）· 目录（原「分组」= CategoryTree，能力原样）· 素材 · 流程
//   所有项目共用：Skill · 提示词
//   底部：收起左栏（收起后只剩顶栏里一颗「展开左栏」）
//
// 点一项 = 从左栏右侧浮出一张抽屉卡（浮在内容上、不挤画布；点空白 / 再点同一项 / Esc 收起；右缘可拖宽）。
// 抽屉用 Mantine Drawer（无遮罩，画布照常可点、素材可直接拖进画布）+ design 的 useFloatingOutsideDismiss（点空白收起）。
// 项目库页不放左栏（Skill / 提示词在项目库是左上页签）。左栏不放任何「我在哪」的信息（项目名只在顶栏）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { Drawer } from '@mantine/core'
import { useWindowEvent } from '@mantine/hooks'
import { IconBooks, IconBulb, IconFileText, IconFolder, IconLayoutSidebarLeftCollapse, IconListTree, IconPlus, IconRoute } from '@tabler/icons-react'
import { NOMI_OVERLAY_Z_INDEX, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchIconButton, useFloatingOutsideDismiss } from '../../../design'
import { cn } from '../../../utils/cn'
import { lazyWithChunkBoundary } from '../../chunkBoundary'
import type { CategoryTreeActions } from '../../../workbench/sidebar/CategoryTree'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { createAndOpenCreationDocument, useCreationEditorFocusStore } from '../../../workbench/creation/creationEditorFocus'
import DocumentListSidebar from '../../../workbench/creation/DocumentListSidebar'
import { SHELL_ASSET_DRAWER_WIDTH, SHELL_DRAWER_WIDTH, SHELL_RAIL_WIDTH, SHELL_TOPBAR_HEIGHT } from '../shellGeometry'
import { useShellLayoutStore, type ShellDrawerItem } from './shellLayoutStore'
import { usePendingContentDeepLink } from '../../../workbench/library/libraryContentDeepLink'
import { isImeComposing } from '../../../design/textEntry'

const CategoryTree = lazyWithChunkBoundary('i18n:sidebar.categoryPanel', () => import('../../../workbench/sidebar/CategoryTree'))
const PromptLibraryContent = lazyWithChunkBoundary('i18n:sidebar.promptLibrary', () =>
  import('../../../workbench/promptLibrary/PromptLibraryPanel').then((module) => ({ default: module.PromptLibraryContent })))
const SkillLibraryContent = lazyWithChunkBoundary('i18n:sidebar.skillLibrary', () =>
  import('../../../workbench/skillLibrary/SkillLibraryPanel').then((module) => ({ default: module.SkillLibraryContent })))
const AssetLibraryContent = lazyWithChunkBoundary('i18n:sidebar.assetLibrary', () =>
  import('../../../workbench/assets/AssetLibraryPanel').then((module) => ({ default: module.AssetLibraryContent })))
const PreviewShotGrid = lazyWithChunkBoundary('i18n:previewSource.aria', () =>
  import('../../../workbench/preview/PreviewSourcePanel').then((module) => ({ default: module.ShotGrid })))
const WorkflowLibraryContent = lazyWithChunkBoundary('i18n:sidebar.workflowLibrary', () =>
  import('../../../workbench/library/WorkflowLibraryContent').then((module) => ({ default: module.WorkflowLibraryContent })))

const PROJECT_ITEMS: readonly { id: ShellDrawerItem; icon: typeof IconFolder }[] = [
  { id: 'docs', icon: IconFileText },
  { id: 'catalog', icon: IconListTree },
  { id: 'assets', icon: IconFolder },
  { id: 'flows', icon: IconRoute },
]
const SHARED_ITEMS: readonly { id: ShellDrawerItem; icon: typeof IconFolder }[] = [
  { id: 'skills', icon: IconBooks },
  { id: 'prompts', icon: IconBulb },
]

/** 抽屉卡离左栏 4px、离顶栏 4px、离窗口下缘 12px（CreationDoc 板 .drw）。 */
const DRAWER_INSET = { left: SHELL_RAIL_WIDTH + 4, top: SHELL_TOPBAR_HEIGHT + 4, bottom: 12 } as const
/**
 * 抽屉**显示**宽最多到「窗口 − 232」（WindowNarrow 板 drawer.clamp）：232 = 左栏 60 + 抽屉左缝 4 + 右下角 Nomi 胶囊 132
 * + 胶囊离边 16 + 外壳缝 8 + 余量 12——窄窗里抽屉拉到多宽都盖不住右下角的胶囊。只在显示时用 CSS 钳，存的宽一个字节不改，宽回来照旧。
 * 2026-11-22 右下小球 / 胶囊已删（NomiEntryTopbar 板，入口在顶栏），这份余量照旧留着：改它会让窄窗抽屉变宽，是清单外看得见的变化，另记待定。
 */
const DRAWER_VIEWPORT_RESERVE = 232

function drawerDisplayWidth(width: number): string {
  return `calc(min(${width}px, 100vw - ${DRAWER_VIEWPORT_RESERVE}px))`
}

/** 每一项的全名与左栏短字（写成字面键，i18n 键引用门岗看得见）。 */
function railText(t: (key: string) => string, id: ShellDrawerItem): { label: string; short: string } {
  switch (id) {
    case 'docs': return { label: t('appShell.rail.docs'), short: t('appShell.rail.docsShort') }
    case 'catalog': return { label: t('appShell.rail.catalog'), short: t('appShell.rail.catalogShort') }
    case 'assets': return { label: t('appShell.rail.assets'), short: t('appShell.rail.assetsShort') }
    case 'flows': return { label: t('appShell.rail.flows'), short: t('appShell.rail.flowsShort') }
    case 'skills': return { label: t('appShell.rail.skills'), short: t('appShell.rail.skillsShort') }
    case 'prompts': return { label: t('appShell.rail.prompts'), short: t('appShell.rail.promptsShort') }
  }
}

function RailButton({ id, icon: Icon, active, onClick }: { id: ShellDrawerItem; icon: typeof IconFolder; active: boolean; onClick: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { label, short } = railText(t, id)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex size-12 shrink-0 flex-col items-center justify-center gap-[3px] rounded-panel border-0 p-0',
            'cursor-pointer transition-[background,color] duration-nomi-fast ease-nomi-fast',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
            active ? 'bg-nomi-accent-soft text-nomi-ink' : 'bg-transparent text-nomi-ink-60 hover:bg-nomi-ink-10 hover:text-nomi-ink',
          )}
          aria-label={label}
          aria-pressed={active}
          data-shell-rail-item={id}
          onClick={onClick}
        >
          <Icon size={18} stroke={1.5} aria-hidden="true" />
          {/* 英文短字可能比两个汉字宽：一行放不下就省略，全名在 tooltip 与 aria-label 里。 */}
          <span className="max-w-[46px] truncate text-micro leading-[13px]">{short}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

function DrawerBody({ item, projectId, categoryActions, libraryToolbar, characterRequest }: { item: ShellDrawerItem; projectId: string | null; categoryActions: React.RefObject<CategoryTreeActions | null>; libraryToolbar: HTMLElement | null; characterRequest: number | null }): JSX.Element {
  const { t } = useTranslation()
  const categories = useWorkbenchStore((state) => state.categories)
  // 剪辑页：「目录」抽屉最上面是可拖进时间轴 / 点击追加的已出片镜头（同片库「镜头」那一页的格子），
  // 「素材」带音频、按时间轴用途。协调裁决第 32 项。
  const editing = useWorkbenchStore((state) => state.workspaceMode === 'preview')
  return (
    <React.Suspense fallback={null}>
      {item === 'catalog' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {editing ? (
            <section className="border-b border-nomi-line-soft pb-1" aria-label={t('previewSource.tabs.shots')} data-shell-drawer-shots>
              <div className="px-4 pb-1 text-micro font-medium text-nomi-ink-40">{t('previewSource.tabs.shots')}</div>
              <PreviewShotGrid />
            </section>
          ) : null}
          <CategoryTree key={projectId} actionsRef={categoryActions} categories={categories} />
        </div>
      )
        : item === 'docs' ? <DocumentListSidebar />
          : item === 'assets' ? (editing
            ? <AssetLibraryContent projectId={projectId} compact showHeader={false} includeAudio usageContext="timeline" />
            : <AssetLibraryContent key={characterRequest ?? 'assets'} projectId={projectId} compact showHeader={false}
                initialSource={characterRequest === null ? 'all' : 'characters'} />)
            : item === 'flows' ? <WorkflowLibraryContent projectId={projectId} compact showHeader={false} toolbarHost={libraryToolbar} />
              : item === 'skills' ? <SkillLibraryContent host="drawer" toolbarHost={libraryToolbar} />
                : <PromptLibraryContent host="drawer" toolbarHost={libraryToolbar} />}
    </React.Suspense>
  )
}

/** 抽屉内容区的无障碍名：各库沿用原来的面板名；文稿 / 目录用左栏名。 */
function drawerPanelLabel(t: (key: string) => string, item: ShellDrawerItem): string {
  if (item === 'assets') return t('sidebar.assetLibrary')
  if (item === 'flows') return t('sidebar.workflowLibrary')
  if (item === 'skills') return t('sidebar.skillLibrary')
  if (item === 'prompts') return t('sidebar.promptLibrary')
  return railText(t, item).label
}

/** 抽屉右缘的拖宽把手（沿用旧探索栏的 pointer-capture 写法，搬过来，不另造）。 */
function DrawerResizeHandle({ item, width }: { item: ShellDrawerItem; width: number }): JSX.Element {
  const { t } = useTranslation()
  const setDrawerWidth = useShellLayoutStore((state) => state.setDrawerWidth)
  const drag = React.useRef<{ startX: number; startW: number } | null>(null)
  const [dragging, setDragging] = React.useState(false)
  // 从**看到的**宽开始拖 / 按键（窄窗里显示宽被钳了，按存的宽起步会先跳一下）。
  const shownWidth = (handle: HTMLElement): number => Math.round(handle.parentElement?.getBoundingClientRect().width || width)
  const end = (event: React.PointerEvent<HTMLDivElement>) => {
    drag.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('sidebar.resize')}
      tabIndex={0}
      className="group absolute inset-y-0 right-0 z-10 flex w-2.5 cursor-col-resize touch-none items-center justify-center"
      onPointerDown={(event) => {
        // 按下即认领这次手势：把手跟着指针走，按下那一点很快露出抽屉内容（示例图、链接、选区），
        // 不认领的话浏览器会把它当成原生拖图 / 拖选区，抢走指针、拖宽半截停住（resizeSeparatorGesture.structure.test.ts）。
        event.preventDefault()
        drag.current = { startX: event.clientX, startW: shownWidth(event.currentTarget) }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={(event) => {
        if (drag.current) setDrawerWidth(item, drag.current.startW + (event.clientX - drag.current.startX))
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          setDrawerWidth(item, shownWidth(event.currentTarget) + (event.key === 'ArrowRight' ? 16 : -16))
        }
      }}
      data-shell-drawer-resize
    >
      <span className={cn('h-8 w-[3px] rounded-full transition-colors', dragging ? 'bg-nomi-accent' : 'bg-transparent group-hover:bg-nomi-ink-20 group-focus-visible:bg-nomi-accent')} />
    </div>
  )
}

export function ShellRail({ projectId }: { projectId: string | null }): JSX.Element | null {
  const { t } = useTranslation()
  const collapsed = useShellLayoutStore((state) => state.railCollapsed)
  const setCollapsed = useShellLayoutStore((state) => state.setRailCollapsed)
  const drawerWidths = useShellLayoutStore((state) => state.drawerWidth)
  const [open, setOpen] = React.useState<ShellDrawerItem | null>(null)
  const [characterRequest, setCharacterRequest] = React.useState<number | null>(null)
  const nextCharacterRequest = React.useRef(0)
  const categoryActions = React.useRef<CategoryTreeActions>(null)
  const [railNode, setRailNode] = React.useState<HTMLElement | null>(null)
  const [drawerNode, setDrawerNode] = React.useState<HTMLElement | null>(null)
  const [libraryToolbar, setLibraryToolbar] = React.useState<HTMLDivElement | null>(null)
  // 点空白收起；左栏自己的点击由「再点同一项」处理，不算外面。
  // 抽屉里点出的菜单 / 弹窗（portal 到 body）不算外面：它们挂着 Radix / Mantine 的弹层属性。
  useFloatingOutsideDismiss({
    open: Boolean(open),
    floating: drawerNode,
    reference: railNode,
    isInside: (target) =>
      target instanceof Element
      && Boolean(target.closest('[role="menu"], [role="dialog"], [data-radix-popper-content-wrapper], .mantine-Popover-dropdown')),
    onDismiss: () => setOpen(null),
  })

  // Esc 收抽屉——但抽屉上面还叠着别的弹层（素材全屏预览、确认卡…）时，这一下 Esc 归那一层，抽屉不跟着关
  // （#1136 复核实测：在素材抽屉里双击开全屏预览，按 Esc 预览和抽屉一起没了）。所以不用 Drawer 自带的 closeOnEscape。
  useWindowEvent('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || isImeComposing(event) || !open) return
    const ownDialog = drawerNode?.closest('[role="dialog"]') ?? null
    const otherLayer = [...document.querySelectorAll('[role="dialog"], [role="menu"]')].some((node) => node !== ownDialog && !ownDialog?.contains(node))
    if (!otherLayer) setOpen(null)
  })

  // 抽屉是浮在内容上的面板：在里面选中了别的文稿 / 方案 = 内容已经换了，抽屉就让开，不盖着刚打开的页面。
  // 判据只读「当前文稿 / 方案 / 工作模式」三个唯一字段（点原稿 = 回创作模式，点方案 = 进分镜模式），文稿行、方案行、新建 / 复制方案和以后加的入口都自动覆盖，不靠各入口自己回调。
  const activeDocumentId = useWorkbenchStore((state) => state.activeDocumentId)
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  const workspaceMode = useWorkbenchStore((state) => state.workspaceMode)
  const editorFocusSeq = useCreationEditorFocusStore((state) => state.request?.seq ?? 0)
  const selectionKey = `${activeDocumentId ?? ''}|${activeStoryboardId ?? ''}|${workspaceMode}`
  const lastSelectionKey = React.useRef(selectionKey)
  React.useEffect(() => {
    if (lastSelectionKey.current === selectionKey) return
    lastSelectionKey.current = selectionKey
    setOpen(null)
  }, [selectionKey])
  const lastEditorFocusSeq = React.useRef(editorFocusSeq)
  React.useEffect(() => {
    if (editorFocusSeq <= 0 || editorFocusSeq === lastEditorFocusSeq.current) return
    lastEditorFocusSeq.current = editorFocusSeq
    setOpen(null)
  }, [editorFocusSeq])

  // 切项目 = 收起抽屉（旧探索栏「切项目收起左栏」那一条的新家）。
  React.useEffect(() => { setOpen(null) }, [projectId])

  // 内容深链（nomi://skill|prompt/{slug}）：展开左栏并显式打开对应抽屉（绝不 toggle 误关），放在切项目收起之后防竞态。
  const pendingDeepLink = usePendingContentDeepLink()
  React.useEffect(() => {
    if (!pendingDeepLink) return
    if (pendingDeepLink.kind === 'skill') {
      setCollapsed(false)
      setOpen('skills')
    } else if (pendingDeepLink.kind === 'prompt') {
      setCollapsed(false)
      setOpen('prompts')
    }
  }, [pendingDeepLink, projectId, setCollapsed])

  // 时间轴要素材（「＋」「从素材库添加…」）：打开「素材」，只列它点名的那几种。放在上面两条「收起」之后，换页和点名同时来时以点名为准。
  // 抽屉一关，点名就作废：下次自己点开，看到的是全部。
  const timelineAssets = useWorkbenchStore((state) => state.previewAssetKinds)
  const askTimelineAssets = useWorkbenchStore((state) => state.askTimelineAssets)
  React.useEffect(() => { if (timelineAssets) { setCollapsed(false); setOpen('assets') } }, [setCollapsed, timelineAssets])
  React.useEffect(() => { if (open !== 'assets') askTimelineAssets(null) }, [askTimelineAssets, open])

  // 现役入口照旧能打开对应抽屉：素材 picker 的「浏览全部 →」、Agent / Skill 选择器的「去 Skill 库」。
  React.useEffect(() => {
    const openAssets = (event: Event) => {
      const fromCharacterButton = event instanceof CustomEvent && event.detail?.source === 'characters'
      setCharacterRequest(fromCharacterButton ? ++nextCharacterRequest.current : null)
      setCollapsed(false)
      setOpen('assets')
    }
    const openSkills = () => { setCollapsed(false); setOpen('skills') }
    window.addEventListener('nomi-open-files-panel', openAssets)
    window.addEventListener('nomi-open-skill-library', openSkills)
    return () => {
      window.removeEventListener('nomi-open-files-panel', openAssets)
      window.removeEventListener('nomi-open-skill-library', openSkills)
    }
  }, [setCollapsed])

  if (collapsed) return null
  const toggle = (item: ShellDrawerItem) => {
    if (item === 'assets') setCharacterRequest(null)
    setOpen((current) => (current === item ? null : item))
  }
  const width = open ? drawerWidths[open] ?? (open === 'assets' ? SHELL_ASSET_DRAWER_WIDTH : SHELL_DRAWER_WIDTH) : SHELL_DRAWER_WIDTH
  const headerAction = open === 'docs'
    ? <WorkbenchIconButton icon={<IconPlus size={16} stroke={1.5} />} label={t('creationAi.documentList.newDocumentAria')} size="sm" onClick={() => createAndOpenCreationDocument()} />
    : open === 'catalog'
      ? <WorkbenchIconButton icon={<IconPlus size={16} stroke={1.5} />} label={t('sidebar.newGroup')} size="sm" onClick={() => categoryActions.current?.startCategory()} />
      : null
  return (
    <>
      <nav
        ref={setRailNode}
        className="flex h-full flex-col items-center bg-nomi-chrome pb-2.5 pt-1.5"
        style={{ width: SHELL_RAIL_WIDTH }}
        aria-label={t('appShell.rail.aria')}
        data-shell-rail
      >
        <TooltipProvider delayDuration={180} skipDelayDuration={80}>
          <div className="flex flex-col items-center gap-1" role="group" aria-label={t('appShell.rail.projectGroup')} data-shell-rail-group="project">
            {PROJECT_ITEMS.map((item) => <RailButton key={item.id} {...item} active={open === item.id} onClick={() => toggle(item.id)} />)}
          </div>
          <div className="my-2 h-px w-6 shrink-0 bg-nomi-line" aria-hidden="true" />
          <div className="flex flex-col items-center gap-1" role="group" aria-label={t('appShell.rail.sharedGroup')} data-shell-rail-group="shared">
            {SHARED_ITEMS.map((item) => <RailButton key={item.id} {...item} active={open === item.id} onClick={() => toggle(item.id)} />)}
          </div>
          <div className="flex-1" />
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="grid size-7 place-items-center rounded-nomi-sm border-0 bg-transparent p-0 text-nomi-ink-60 transition-colors hover:bg-nomi-ink-10 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
                aria-label={t('appShell.rail.collapse')}
                onClick={() => { setOpen(null); setCollapsed(true) }}
                data-shell-rail-collapse
              >
                <IconLayoutSidebarLeftCollapse size={18} stroke={1.5} aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t('appShell.rail.collapse')}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </nav>
      <Drawer
        opened={open !== null}
        onClose={() => setOpen(null)}
        position="left"
        size={drawerDisplayWidth(width)}
        withOverlay={false}
        withCloseButton={false}
        trapFocus={false}
        lockScroll={false}
        closeOnEscape={false}
        // 层级合同（overlayLayers.ts）：抽屉是浮在内容上的面板（floatingPanel 4000），不是对话框——主题给 Drawer 的默认层级是
        // dialog（9100），会把素材全屏预览（applicationModal 9000）和抽屉里点出的菜单压在下面（#1136 复核实测）。
        zIndex={NOMI_OVERLAY_Z_INDEX.floatingPanel}
        transitionProps={{ transition: 'slide-right', duration: NOMI_DURATION_MS.normal, exitDuration: exitDurationMs(NOMI_DURATION_MS.normal), timingFunction: 'var(--nomi-ease-out)' }}
        classNames={{
          inner: 'pointer-events-none',
          content: 'pointer-events-auto relative flex flex-col overflow-hidden rounded-nomi-lg bg-nomi-paper shadow-nomi-lg ring-1 ring-nomi-line-soft',
          body: 'flex min-h-0 flex-1 flex-col p-0',
        }}
        styles={{
          inner: { top: DRAWER_INSET.top, left: DRAWER_INSET.left, bottom: DRAWER_INSET.bottom, height: 'auto' },
          content: { height: '100%', maxHeight: '100%', flex: `0 0 ${drawerDisplayWidth(width)}` },
        }}
        aria-label={open ? railText(t, open).label : undefined}
      >
        <div ref={setDrawerNode} className="flex min-h-0 flex-1 flex-col" data-shell-drawer={open ?? undefined}>
          <header className="flex h-11 shrink-0 items-center gap-1.5 pl-4 pr-2">
            <h2 className="m-0 min-w-0 flex-1 truncate text-body-sm font-semibold text-nomi-ink">{open ? railText(t, open).label : ''}</h2>
            {headerAction}
            {/* 流程 / Skill / 提示词抽屉的导入、新建图标在标题行（拍板图 LibraryDrawers / FlowsDrawer）：库内容自己 portal 进这一格。 */}
            {open === 'flows' || open === 'skills' || open === 'prompts' ? <div ref={setLibraryToolbar} className="contents" data-library-toolbar={open} /> : null}
          </header>
          {/* 内容区沿用各库原来的面板名当无障碍名（素材库 / 流程库…）：外壳只搬容器，不改内容的身份。 */}
          <section className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label={open ? drawerPanelLabel(t, open) : undefined}>
            {open ? <DrawerBody item={open} projectId={projectId} categoryActions={categoryActions} libraryToolbar={libraryToolbar}
              characterRequest={characterRequest} /> : null}
          </section>
          {open ? <DrawerResizeHandle item={open} width={width} /> : null}
        </div>
      </Drawer>
    </>
  )
}
