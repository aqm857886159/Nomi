import { cancelCanvasInputGestures, workspaceInputAttributes } from '../shortcutSurface'
import { cancelCanvasDraggingWithin } from '../generationCanvas/components/canvasDraggingFlag'
import { AssistantPane } from '../AssistantPane'
import { assistantDockColumnsAnimated, assistantPaneWidth } from '../assistantWidthBounds'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronUp, IconLayoutList } from '@tabler/icons-react'
import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '../../utils/cn'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { useWorkbenchStore } from '../workbenchStore'
import TimelineMiniPreview from '../timeline/TimelineMiniPreview'
import TimelineResizeHandle from '../timeline/TimelineResizeHandle'
import { generationTimelineHeight } from '../timeline/timelinePanelBounds'
import { TimelineStrip } from './TimelineStrip'

const TimelinePanel = lazyWithChunkBoundary(
  'i18n:generationCommon.workspace.timelineChunk',
  () => import('../timeline/TimelinePanel'),
)
import { useGenerationViewStore } from './list/generationViewStore'
import { NodePointerReturnDock } from '../ai/pointer/NodePointerReturnDock'
import { GenerationPageLayerProvider, observeGenerationPageLayerNodes, type GenerationPageLayerState } from './pageLayerContext'
import NodeGenerationComposer from '../generationCanvas/nodes/LazyNodeGenerationComposer'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useRegionCoveredByModalInputLayer } from '../../design/modalInputLayer'

const GenerationListView = lazyWithChunkBoundary('i18n:generationList.aria', () =>
  import('./list/GenerationListView').then((module) => ({ default: module.GenerationListView })))

type GenerationWorkspaceProps = {
  canvas: React.ReactNode
  /**
   * 生成页此刻是不是当前页（外壳槽位的 active，隐藏是外壳自己知道的事）。「页内全屏层」（导演台 / 全景查看器，见 pageLayer.tsx）
   * 靠它决定看不看得见、要不要停键盘监听和 3D 渲染循环——它们自己不许去读 workspaceMode。
   */
  active: boolean
  aiCollapsed?: boolean
  agentDockRef?: React.Ref<HTMLDivElement>
  /**
   * Agent 浮窗的坐标系（10-08 外壳重设计）：画布那一格、不含底边时间轴窄条——
   * 浮窗、加节点条、缩放条都在这一格里，天然给时间轴让位，不靠偏移量兜底。
   */
  agentLayerRef?: React.Ref<HTMLDivElement>
  agentCornerRef?: React.Ref<HTMLDivElement>
}

const ASSISTANT_LAYOUT_SPRING = {
  type: 'spring',
  stiffness: 320,
  damping: 34,
  mass: 0.9,
} as const

/**
 * 生成页（10-08 外壳拍板稿 Main / CanvasAgent）：被外壳底色包住的圆角工作面。
 *
 *   ┌ 画布工作面 ───────────────────────┐┌ Agent（停靠时）┐
 *   │ 画布（加节点条 / 缩放 / 浮窗都在这一格）       ││               │
 *   │ 时间轴窄条（收起时：段数 · 时长 · 缩略图 · ^）  ││               │
 *   └──────────────────────────────┘└───────────────┘
 *   ┌ 时间轴面板（展开时横贯整个工作区，Agent 被它顶上去：09-14 用户拍板）┐
 */
export default function GenerationWorkspace({
  canvas,
  active,
  aiCollapsed = false,
  agentDockRef,
  agentLayerRef,
  agentCornerRef,
}: GenerationWorkspaceProps): JSX.Element {
  const { t } = useTranslation()
  const width = useWorkbenchStore((s) => s.editingPanelLayout.assistantWidth)
  const reduceMotion = useReducedMotion()
  const timelineCollapsed = useWorkbenchStore((state) => state.timelinePanelCollapsed)
  const timelineHeight = useWorkbenchStore(generationTimelineHeight)
  const setTimelineCollapsed = useWorkbenchStore((state) => state.setTimelinePanelCollapsed)
  const assistantTargetWidth = `${assistantPaneWidth(width)}px`
  const hasAssistant = Boolean(agentDockRef)
  // 「画布 | 列表」：画布始终挂着（落地宿主跟着它常驻、视口不重算），列表开着时画布只是不可见、不可交互。
  const generationView = useGenerationViewStore((state) => state.view)
  const listOpen = generationView === 'list'
  // 页内全屏层的挂载点 = 画布那一格里「会被灯箱盖住的那一层」（下面 data-generation-canvas-content）。「看得见」= 生成页是当前页 && 画布视图：
  // 列表开着时画布那一格是被藏起来的，挂在它里面的导演台跟着藏（切回画布还在），不留第二个「出不去」。
  const [pageLayerHost, setPageLayerHost] = React.useState<HTMLDivElement | null>(null)
  // 灯箱（大图 / 切镜 / 截图裁剪）portal 进画布那一格、登记盖住它；格子里其余东西点不点得动只在这里算一次（2026-12-17 根因：
  // 灯箱自己记下再写回 inert，从列表开、在画布关，把画布写死成点不动）。
  const [canvasCell, setCanvasCell] = React.useState<HTMLDivElement | null>(null)
  const canvasCovered = useRegionCoveredByModalInputLayer(canvasCell)
  const pageLayer = React.useMemo<GenerationPageLayerState>(
    () => ({ host: pageLayerHost, active: active && !listOpen }),
    [active, listOpen, pageLayerHost],
  )
  React.useEffect(() => {
    if (!active || listOpen) {
      cancelCanvasDraggingWithin(pageLayerHost)
      cancelCanvasInputGestures()
    }
  }, [active, listOpen, pageLayerHost])
  React.useEffect(() => observeGenerationPageLayerNodes(useGenerationCanvasStore), [])
  // 列表和编辑框两块在生成页挂好后趁空闲先拉：第一次点「列表」、第一次点卡片都不先出骨架。
  // 编辑框晚到，画布就晚挪，正好滑走创作者在点的下一张。
  React.useEffect(() => {
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void })
    if (typeof idle.requestIdleCallback !== 'function') return undefined
    const handle = idle.requestIdleCallback(() => {
      for (const block of [GenerationListView, NodeGenerationComposer]) block.preload().catch(() => undefined)
    }, { timeout: 4000 })
    return () => idle.cancelIdleCallback?.(handle)
  }, [])
  const assistantColumnWidth = hasAssistant ? (aiCollapsed ? '0px' : assistantTargetWidth) : '0px'
  const isDockedAssistant = hasAssistant
  const workspaceStyle = {
    '--generation-assistant-width': assistantColumnWidth,
    '--generation-assistant-target-width': assistantTargetWidth,
    // 停靠栏那一轨的最宽由会动画的变量给（收起 / 展开逐帧插值），放不下时 Grid 按容器真实宽度让到 308，不写存档。
    gridTemplateColumns: isDockedAssistant ? assistantDockColumnsAnimated('var(--generation-assistant-width)') : 'minmax(0,1fr)',
    gridTemplateRows: `minmax(0,1fr) ${timelineCollapsed ? '0px' : `${timelineHeight}px`}`,
    '--workbench-timeline-height': `${timelineHeight}px`,
  } as React.CSSProperties & {
    '--generation-assistant-width': string
    '--generation-assistant-target-width': string
    '--workbench-timeline-height': string
  }

  return (
    <GenerationPageLayerProvider value={pageLayer}>
    <motion.section
      className={cn(
        'workbench-generation',
        'relative',
        'grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_var(--workbench-timeline-height)]',
        'w-full h-full overflow-hidden bg-nomi-chrome',
      )}
      style={workspaceStyle}
      initial={false}
      animate={{ '--generation-assistant-width': assistantColumnWidth } as Record<string, string>}
      transition={reduceMotion ? { duration: 0 } : ASSISTANT_LAYOUT_SPRING}
      data-has-ai={hasAssistant ? 'true' : 'false'}
      data-ai-layout={hasAssistant ? (aiCollapsed ? 'overlay' : 'sidebar') : 'none'}
      aria-label={t('generationCommon.workspace.aria')}
    >
      {/* 画布工作面：圆角、外壳底色包住，层次靠底色不靠线。 */}
      <div
        className={cn(
          'workbench-generation__surface',
          'row-start-1 row-end-2 col-start-1 col-end-2',
          'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-panel bg-[var(--workbench-bg)] ring-1 ring-nomi-line-soft',
        )}
      >
        {/* 和内层舞台一样只裁切。hidden 仍能被聚焦或 scrollIntoView 悄悄滚动，连整张卡和底排都会一起错位。 */}
        <div ref={setCanvasCell} className={cn('workbench-generation__canvas', 'relative min-h-0 min-w-0 flex-1 overflow-clip')}>
          {/* 格子里除灯箱以外的一切都住这一层（不占盒子，布局与命中照旧以格子为准）；灯箱 portal 到格子本身、在它外面，所以盖着时只有它能点。 */}
          <div ref={setPageLayerHost} className="contents" inert={canvasCovered} data-generation-canvas-content>
            {/* 「画布 | 列表」：画布始终挂着（落地宿主跟着它常驻、视口不重算），列表开着时画布只是不可见、不可交互。 */}
            <div {...workspaceInputAttributes(active && !listOpen)} className={cn('absolute inset-0', !listOpen && '[&_.generation-canvas-v2-toolbar]:[anchor-name:--canvas-add]', listOpen && 'invisible [content-visibility:hidden]')} inert={listOpen} data-generation-canvas-surface>
              {canvas}
            </div>
            {listOpen ? (
              <div className="absolute inset-0 z-[8]" data-shortcut-surface="generation-list">
                <React.Suspense fallback={null}>
                  <GenerationListView />
                </React.Suspense>
              </div>
            ) : null}
            {/* 只把加节点条右边的空当给纸人。小画面窗始终在上面，宽度不跟空当一起缩。 */}
            <div className="pointer-events-none absolute right-3 bottom-0 z-[8] left-[anchor(--canvas-add_right,0px)] flex flex-col items-end gap-2 [&>button]:w-max" data-generation-corner-column>
              {active && !timelineCollapsed ? <TimelineMiniPreview active={active} /> : null}
              {/* 底边保留工具条的 16 + 40 高和 8 间隙。纸人连同状态文字放不下时整体往上让，工具条不动。 */}
              <div ref={agentCornerRef} className="flex w-full flex-wrap-reverse items-start justify-end gap-y-2 before:h-14 before:w-2 before:flex-none before:content-[''] [&>button]:w-max [&>button]:flex-none" data-generation-agent-corner-slot />
            </div>
            {/* Agent 浮窗挂在独立层，收起后由顶栏或右下角纸人叫回。 */}
            <div ref={agentLayerRef} className="pointer-events-none absolute inset-0 z-[60]" data-generation-agent-layer />
            {/* 窄窗口里点了聊天里的指向元素、对话收起之后：底部正中「回到对话」（NodePointer 板 pointer.narrow.back）。 */}
            <NodePointerReturnDock surface="generation" />
          </div>
        </div>
        {/* 时间轴收起 = 贴工作面底边的窄条（段数 · 时长 · 每段小缩略图 · ^ 展开），不再是一颗浮在画布上的胶囊。 */}
        {timelineCollapsed ? (
          <TimelineStrip
            onExpand={() => setTimelineCollapsed(false)}
            label={t('generationCommon.workspace.timeline')}
            expandLabel={t('generationCommon.workspace.expandTimeline')}
            icon={<IconLayoutList size={16} stroke={1.5} />}
            expandIcon={<IconChevronUp size={16} stroke={1.5} />}
          />
        ) : null}
      </div>
      {/* 面板的落位由外壳给，两态都写明（停靠 = 内容行第 2 列；收起 = 内容行横跨两列的空壳，浮窗不住这里）。 */}
      {hasAssistant ? (
        <AssistantPane
          dockRef={agentDockRef}
          collapsed={aiCollapsed}
          className={aiCollapsed ? 'row-start-1 row-end-2 col-span-full' : 'row-start-1 row-end-2 col-start-2'}
        />
      ) : null}
      {/* 时间轴展开时横贯整个工作区（`grid-column: 1 / -1`），面板被它顶上去（09-14 用户拍板）。
          容器关系由 generationWorkspaceLayout.structure.test.ts 锁住。 */}
      <div className={cn('workbench-generation__timeline', 'relative col-span-full min-w-0 min-h-0', !timelineCollapsed && 'pt-2')}>
        {timelineCollapsed ? null : (
          <div className="relative h-full min-h-0 overflow-hidden rounded-panel bg-nomi-paper ring-1 ring-nomi-line-soft">
            <TimelineResizeHandle />
            <React.Suspense fallback={null}>
              <TimelinePanel
                density="compact"
                regionLabel={t('generationCommon.workspace.timelineChunk')}
                onCollapse={() => setTimelineCollapsed(true)}
              />
            </React.Suspense>
          </div>
        )}
      </div>
    </motion.section>
    </GenerationPageLayerProvider>
  )
}
