// 交互预览入口：挂真工具条（ImageQuickActionsToolbar / NodeResultDownloadButton）与真时间轴
// （TimelineStrip / TimelinePanel），喂内存里的示例节点数据，不落盘、不发主进程写盘。
// 节点卡本体未直接挂 BaseGenerationNode（卡点：画布 React Flow useCanvasNodeActions / useViewportStore）。
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { IconChevronUp, IconLayoutList, IconMoonStars, IconPhoto, IconSun, IconVideo } from '@tabler/icons-react'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '../styles/index.css'
import '../workbench/generationCanvas/styles/generationCanvas.css'
import { NomiAppProviders } from '../NomiAppProviders'
import { NomiWordmark, WorkbenchButton, WorkbenchIconButton } from '../design'
import { NomiColorSchemeProvider } from '../theme/NomiColorSchemeProvider'
import { useNomiColorScheme } from '../theme/colorScheme'
import i18n from '../i18n'
import { LabCanvasViewport } from './designLab/labCanvasViewport'
import ImageQuickActionsToolbar from '../workbench/generationCanvas/quickActions/ImageQuickActionsToolbar'
import { TOOLBAR_ICON } from '../workbench/generationCanvas/nodes/NodeFloatingToolbar'
import NodeResultDownloadButton from '../workbench/generationCanvas/nodes/NodeResultDownloadButton'
import { NodeVideoSessionProvider } from '../workbench/generationCanvas/nodes/NodeVideoSession'
import { useNodeVideoSession } from '../workbench/generationCanvas/nodes/useNodeVideoSession'
import { installCatalogBridge } from '../config/offlineCatalogBridge'
import { useGenerationCanvasStore } from '../workbench/generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../workbench/generationCanvas/model/generationCanvasTypes'
import { useWorkbenchStore } from '../workbench/workbenchStore'
import { TimelineStrip } from '../workbench/generation/TimelineStrip'
import TimelinePanel from '../workbench/timeline/TimelinePanel'
import { createDefaultTimeline } from '../workbench/timeline/kernel/timelineSavedForm'
import { cn } from '../utils/cn'

const IMAGE = '/docs/design-explorations/node-timeline-media/frame.png'
const VIDEO = '/tests/ux/fixtures/real-shot-640x360.mp4'
type Kind = 'image' | 'video'

const nodes: Record<Kind, GenerationCanvasNode> = {
  image: {
    id: 'preview-image',
    kind: 'image',
    title: '画面 01',
    categoryId: 'shots',
    position: { x: 0, y: 0 },
    status: 'success',
    result: { id: 'image-1', type: 'image', url: IMAGE, createdAt: 1 },
  },
  video: {
    id: 'preview-video',
    kind: 'video',
    title: '镜头 02',
    categoryId: 'shots',
    position: { x: 0, y: 0 },
    status: 'success',
    result: { id: 'video-1', type: 'video', url: VIDEO, createdAt: 1, durationSeconds: 5 },
  },
}

const noop = () => undefined
const icon = { size: TOOLBAR_ICON.size, stroke: TOOLBAR_ICON.stroke }

function VideoPreview({ select }: { select: () => void }) {
  const session = useNodeVideoSession()
  return (
    <video
      ref={session.setPlayer}
      src={VIDEO}
      poster={IMAGE}
      controls
      playsInline
      className="h-full w-full object-cover"
      onPointerDown={(event) => { event.stopPropagation(); select() }}
      onFocus={select}
    />
  )
}

function MediaCard({ kind, selected, select }: { kind: Kind; selected: boolean; select: () => void }) {
  const node = nodes[kind]
  const card = (
    <div
      data-preview-node={kind}
      className="group/node relative w-[340px] max-w-[calc(100vw-48px)] shrink-0"
      onPointerDown={select}
    >
      {selected ? (
        kind === 'image' ? (
          <ImageQuickActionsToolbar
            reportFeedback={noop}
            node={node}
            editGrid={null}
            imageOpBusy={false}
            onGridSplit={noop}
            onCrop={noop}
            onTransform={noop}
            onRemoveBackground={noop}
            onPreview={noop}
            onOpenProvenance={noop}
            regionEdit={{ onSelect: noop }}
            onQuickAction={noop}
          />
        ) : (
          <NodeResultDownloadButton reportFeedback={noop} node={node} selected onPreview={noop} onOpenProvenance={noop} />
        )
      ) : null}
      <div className={cn('relative aspect-video overflow-hidden rounded-nomi bg-nomi-ink-05 shadow-nomi-md ring-1 ring-nomi-line')}>
        {kind === 'image' ? <img src={IMAGE} draggable={false} alt={node.title} className="h-full w-full object-cover" /> : <VideoPreview select={select} />}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-body-sm text-nomi-ink-60">
        {kind === 'image' ? <IconPhoto {...icon} /> : <IconVideo {...icon} />}
        <span>{node.title}</span>
      </div>
    </div>
  )
  return kind === 'video' ? <NodeVideoSessionProvider node={node} writable>{card}</NodeVideoSessionProvider> : card
}

function App() {
  const { t, i18n: i18nextInstance } = useTranslation()
  const { isDark, toggleColorScheme } = useNomiColorScheme()
  const [selected, setSelected] = useState<Kind>('image')
  const timelineCollapsed = useWorkbenchStore((state) => state.timelinePanelCollapsed)
  const setTimelineCollapsed = useWorkbenchStore((state) => state.setTimelinePanelCollapsed)

  useEffect(() => {
    installCatalogBridge()
    useGenerationCanvasStore.setState({ nodes: Object.values(nodes), edges: [], selectedNodeIds: [nodes.image.id] })
    useWorkbenchStore.setState({
      timeline: createDefaultTimeline(),
      selectedTimelineClipIds: [],
      timelinePlayheadFrame: 0,
      timelinePanelCollapsed: true,
    })
    void i18n.changeLanguage('zh-CN')
  }, [])

  return (
    <div className="flex h-screen min-h-[640px] flex-col overflow-hidden bg-nomi-paper font-sans text-nomi-ink">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-nomi-line px-6">
        <div className="flex items-center gap-4">
          <NomiWordmark fontSize={20} className="text-nomi-ink" />
          <span className="text-body-sm text-nomi-ink-60">{t('workspace.generationTab')}</span>
        </div>
        <div className="flex items-center gap-2">
          <WorkbenchButton
            size="sm"
            onClick={() => {
              void i18nextInstance.changeLanguage(i18nextInstance.language === 'en' ? 'zh-CN' : 'en')
            }}
          >
            中 / EN
          </WorkbenchButton>
          <WorkbenchIconButton
            icon={isDark ? <IconSun /> : <IconMoonStars />}
            label={t('settings.general.groupAppearance')}
            onClick={toggleColorScheme}
          />
        </div>
      </header>
      <main
        className="generation-canvas-v2__stage group/canvas relative flex min-h-0 flex-1 items-center justify-center overflow-auto"
        style={{ position: 'relative', inset: 'auto', height: 'auto' }}
      >
        <LabCanvasViewport>
          <div className="flex flex-wrap items-center justify-center gap-x-24 gap-y-32 px-6 pb-8 pt-28">
            {(['image', 'video'] as const).map((kind) => (
              <MediaCard key={kind} kind={kind} selected={selected === kind} select={() => setSelected(kind)} />
            ))}
          </div>
        </LabCanvasViewport>
      </main>
      {timelineCollapsed ? (
        <TimelineStrip
          onExpand={() => setTimelineCollapsed(false)}
          label={t('generationCommon.workspace.timeline')}
          expandLabel={t('generationCommon.workspace.expandTimeline')}
          icon={<IconLayoutList size={16} stroke={1.5} />}
          expandIcon={<IconChevronUp size={16} stroke={1.5} />}
        />
      ) : (
        <div className="h-[240px] shrink-0 border-t border-nomi-line bg-nomi-paper">
          <TimelinePanel
            density="compact"
            regionLabel={t('generationCommon.workspace.timelineChunk')}
            onCollapse={() => setTimelineCollapsed(true)}
          />
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <NomiColorSchemeProvider>
    <NomiAppProviders>
      <App />
    </NomiAppProviders>
  </NomiColorSchemeProvider>,
)
