import { isLookingBack, selectShownAspect, shownTimeline } from '../timeline/timelineCommit'
import { registerPreviewLayoutHistoryShortcut } from '../history/historyMiddleware'
import { AssistantPane } from '../AssistantPane'
import { workspacePanelFrame } from '../WorkspacePanelFrame'
import { useEditingSide } from '../ai/resident/timelineAgentSurface'
import { chooseAgentPlacement, previewCardShown, useAgentFormStore, useAgentNarrow, useShownForm } from '../../ui/app-shell/shell/agentFormStore'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { EditingImportContext } from '../assets/assetEditingImport'
import { EditingDropZone } from '../assets/EditingDropZone'
import { ImportBatchFeedback } from '../assets/ImportBatchFeedback'
import { IconInfoCircle, IconX } from '@tabler/icons-react'
import { Group, Panel, Separator, useGroupRef, usePanelRef, type GroupImperativeHandle, type Layout, type LayoutChangedMeta } from 'react-resizable-panels'
import { useWorkbenchStore } from '../workbenchStore'
import { cn } from '../../utils/cn'
import { WorkbenchButton, WorkbenchIconButton } from '../../design'
import TimelinePanel from '../timeline/TimelinePanel'
import { computeTimelineDuration } from '../timeline/timelineMath'
import { timelineHeightForRows } from '../timeline/timelinePanelBounds'
import TimelineVersionList from '../timeline/versions/timelineVersionList'
import { useVersionsStayWithCard } from '../timeline/versions/timelineVersionCard'
import TimelinePreview from './TimelinePreview'
import PreviewSourcePanel from './PreviewSourcePanel'
import PreviewInspector from './inspector/PreviewInspector'
import { EditingExamples } from './EditingExamples'
import { showEditingExamples } from './editingExamplesModel'
import { selectCanvasShotSourcesFromStore } from './canvasShotSources'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import {
  EDITING_CARD_GAP,
  EDITING_PANEL_BOUNDS,
  editingSourceDragIntent,
  editingTimelineHeightMax,
  resolveEditingStageFrame,
  resolveEditingTimelineHeight,
  rightCardWidthMax,
} from './panelLayout'
import { useTimelinePlaybackClock } from '../timeline/useTimelinePlaybackClock'
import { createPreviewVideoMediaClockBridge, type PlaybackRefresh, resolvePreviewMediaClockStatus } from './previewMediaSync'
import { buildPreviewStageRenderKey } from './previewStageSnapshot'
import { resumePreviewAudioOutput, suspendPreviewAudioOutput } from './previewAudioOutput'

// 剪辑页的骨架：上面一排「片库 · 片子 · 右边那张卡」，下面时间轴铺满，四块各是一张卡，之间一条 8 的缝，把手藏在缝里。
//
// 怎么摆只有一个出处：resolveEditingStageFrame（这一排多宽、人想要什么）派生，不存储；这里照它摆，不自己判断谁让谁。
// 片库开没开、多宽，时间轴多高随项目存；右边那张卡开没开、多宽记在这台机器上（agentFormStore）。
// 右边那张卡里是属性还是对话，只看选中了什么（useEditingSide），由助手面板自己换，这里只给它留地方。
//
// 写回存档只有一个口：人亲手拖完把手（Group.onLayoutChanged 的 isUserInteraction）。窗口变窄、开关右卡、约束重算都不写——
// 它们不是人改主意（docs/design/boards/2026-12-27-editing-layout）。

type PreviewWorkspaceProps = {
  active?: boolean
  agentDockRef?: React.Ref<HTMLDivElement>
  /** 右卡收着时纸人头站的地方。 */
  agentCornerRef?: React.Ref<HTMLDivElement>
}

const STAGE_PANEL = { source: 'editing-surface-source', preview: 'editing-surface-preview' } as const
const COLUMN_PANEL = { stage: 'editing-surface-stage', timeline: 'editing-surface-timeline' } as const
/** 套上去的布局和要求的差多少像素算没套上；没套上就下一帧再套，最多这么多帧（面板库改约束要多渲染一轮才生效）。 */
const APPLY_TOLERANCE_PX = 1
const APPLY_ATTEMPTS = 3

/** 卡和卡之间那条缝，就是把手。平时看不见，指上去、按着、键盘停在上面时出一根短条。 */
function SplitHandle({ vertical = false, hidden = false }: { vertical?: boolean; hidden?: boolean }): JSX.Element {
  return (
    <Separator
      disabled={hidden}
      aria-hidden={hidden || undefined}
      className={cn(
        'group relative z-10 flex flex-none items-center justify-center outline-none',
        hidden
          ? (vertical ? 'pointer-events-none w-0 overflow-hidden' : 'pointer-events-none h-0 overflow-hidden')
          : (vertical ? 'w-2 cursor-col-resize' : 'h-2 cursor-row-resize'),
      )}
      onPointerDownCapture={() => useWorkbenchStore.getState().editingPanelHistory.activate()}
      onFocusCapture={() => useWorkbenchStore.getState().editingPanelHistory.activate()}
    >
      {hidden ? null : (
        <span
          className={cn(
            'rounded-pill bg-nomi-ink-30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100',
            vertical ? 'h-9 w-1' : 'h-1 w-16',
          )}
        />
      )}
    </Separator>
  )
}

/** 一块地方此刻的宽和高。没量到（页面藏着）是 0。 */
function useBox(element: React.RefObject<HTMLDivElement | null>): { width: number; height: number } {
  const [box, setBox] = React.useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const node = element.current
    if (!node) return undefined
    const measure = () => setBox((before) => (before.width === node.clientWidth && before.height === node.clientHeight ? before : { width: node.clientWidth, height: node.clientHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return box
}

/** 把一组像素长度（按面板顺序）一次交给面板库；`extent` 是这一组此刻真有多长，它变了就再交一次。 */
function useApplyGroupLayout(group: React.RefObject<GroupImperativeHandle | null>, extent: number, sizes: ReadonlyArray<readonly [string, number]> | null): void {
  const latest = React.useRef(sizes)
  latest.current = sizes
  const signature = sizes && extent > 0 ? `${extent}|${sizes.map(([id, pixels]) => `${id}:${pixels}`).join('|')}` : ''
  React.useLayoutEffect(() => {
    const wanted = latest.current
    if (!signature || !wanted) return undefined
    const total = wanted.reduce((sum, [, pixels]) => sum + pixels, 0)
    if (total <= 0) return undefined
    const requested: Layout = Object.fromEntries(wanted.map(([id, pixels]) => [id, (pixels / total) * 100]))
    let frame = 0
    let attempts = APPLY_ATTEMPTS
    const apply = () => {
      const handle = group.current
      if (!handle) return
      const applied = handle.setLayout(requested)
      attempts -= 1
      const missed = wanted.some(([id]) => Math.abs((applied[id] ?? 0) - requested[id]) * total / 100 > APPLY_TOLERANCE_PX)
      if (missed && attempts > 0) frame = requestAnimationFrame(apply)
    }
    apply()
    return () => cancelAnimationFrame(frame)
  }, [group, signature])
}

export function PreviewStagePlayer({
  timeline,
  aspectRatio,
  cornerTaken = false,
  onExpandSource,
  expandSourceButtonRef,
}: {
  timeline: ReturnType<typeof useWorkbenchStore.getState>['timeline']
  aspectRatio: ReturnType<typeof selectShownAspect>
  cornerTaken?: boolean
  onExpandSource?: () => void
  expandSourceButtonRef?: React.Ref<HTMLButtonElement>
}): JSX.Element {
  const playing = useWorkbenchStore((state) => state.timelinePlaying)
  const setTimelinePlaying = useWorkbenchStore((state) => state.setTimelinePlaying)
  const setTimelinePlayhead = useWorkbenchStore((state) => state.setTimelinePlayhead)
  useWorkbenchStore((state) => buildPreviewStageRenderKey({ timeline: shownTimeline(state), playheadFrame: state.timelinePlayheadFrame, seekEpoch: state.timelinePlayheadSeekEpoch, playing: state.timelinePlaying }))
  const { timelinePlayheadFrame: stagePlayheadFrame, timelinePlayheadSeekEpoch: seekEpoch } = useWorkbenchStore.getState()
  // 正裁着一头：看裁到的那一帧，松手回到播放头那一帧。
  const trimFrame = useWorkbenchStore((state) => state.timelinePlaying ? null : state.timelineTrimFrame)
  const mediaClockRef = React.useRef(createPreviewVideoMediaClockBridge())
  const durationFrame = React.useMemo(() => computeTimelineDuration(timeline), [timeline])
  const onPlaybackTick = React.useCallback((frame: number) => {
    setTimelinePlayhead(frame, 'playback')
  }, [setTimelinePlayhead])
  const getPlayheadFrame = React.useCallback(() => useWorkbenchStore.getState().timelinePlayheadFrame, [])
  const readMediaClock = React.useCallback((refresh: PlaybackRefresh) => {
    const state = useWorkbenchStore.getState()
    return resolvePreviewMediaClockStatus({
      bridge: mediaClockRef.current,
      refresh,
      playheadFrame: state.timelinePlayheadFrame,
      seekEpoch: state.timelinePlayheadSeekEpoch,
      fps: timeline.fps,
    })
  }, [timeline.fps])

  useTimelinePlaybackClock({
    playing,
    playheadFrame: stagePlayheadFrame,
    durationFrame,
    fps: timeline.fps,
    onPlayheadChange: onPlaybackTick,
    onPlayingChange: setTimelinePlaying,
    getPlayheadFrame,
    readMediaClock,
  })

  return (
    <TimelinePreview
      aspectRatio={aspectRatio}
      fps={timeline.fps}
      playheadFrame={trimFrame ?? stagePlayheadFrame}
      seekEpoch={seekEpoch}
      mediaClockRef={mediaClockRef}
      timeline={timeline}
      cornerTaken={cornerTaken}
      onExpandSource={onExpandSource}
      expandSourceButtonRef={expandSourceButtonRef}
    />
  )
}

export default function PreviewWorkspace({ active = true, agentDockRef, agentCornerRef }: PreviewWorkspaceProps): JSX.Element {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore(shownTimeline)
  const lookingBack = useWorkbenchStore(isLookingBack)
  const canvasShotCount = useGenerationCanvasStore((state) => selectCanvasShotSourcesFromStore(state).length)
  const hasTimelineContent = timeline.tracks.some((track) => track.clips.length > 0) || timeline.textClips.length > 0
  const showExamples = active && showEditingExamples({ hasTimelineContent, canvasShotCount, lookingBack })
  // 关掉只管这一次打开：重新打开项目读出来的是另一份，会再说一次。
  const unread = useWorkbenchStore((state) => state.unreadTimelineContent)
  const batch = React.useContext(EditingImportContext)
  const sourceTab = useWorkbenchStore((state) => state.previewSourceTab)
  const [dismissedUnread, setDismissedUnread] = React.useState<typeof unread>(null)
  const previewAspectRatio = useWorkbenchStore(selectShownAspect)
  const layout = useWorkbenchStore((state) => state.editingPanelLayout)
  const sourceOpenedNow = useWorkbenchStore((state) => state.editingSourceOpenedNow)
  const syncSize = useWorkbenchStore((state) => state.syncEditingPanelSize)
  const showEditingPanel = useWorkbenchStore((state) => state.showEditingPanel)
  const setRightCardFits = useWorkbenchStore((state) => state.setEditingRightCardFits)
  const cardWidth = useAgentFormStore((state) => state.previewCardWidth)
  const setCardWidth = useAgentFormStore((state) => state.setPreviewCardWidth)
  const agentForm = useShownForm('preview')
  const cardNarrow = useAgentNarrow('preview')
  const cardShown = previewCardShown(agentForm, cardNarrow)
  const side = useEditingSide()
  useVersionsStayWithCard(active && cardShown)
  const inputHostRef = React.useRef<HTMLElement | null>(null)
  const sourcePanelRef = usePanelRef()
  const timelinePanelRef = usePanelRef()
  const stageGroupRef = useGroupRef()
  const columnGroupRef = useGroupRef()
  const rowRef = React.useRef<HTMLDivElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const columnRef = React.useRef<HTMLDivElement | null>(null)
  const expandSourceButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const collapseSourceButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const [sourceFocusTarget, setSourceFocusTarget] = React.useState<'expand' | 'collapse' | null>(null)
  // defaultSize 只是挂载那一帧的初值；之后每一刻的布局都由下面的求解结果整组套上去。
  const initialLayout = React.useRef(layout).current

  const rowWidth = useBox(rowRef).width
  const stageWidth = useBox(stageRef).width
  const columnHeight = Math.max(0, useBox(columnRef).height - EDITING_CARD_GAP)
  const frame = React.useMemo(() => (rowWidth > 0 ? resolveEditingStageFrame({
    rowWidth,
    source: { open: layout.visibility.source, width: layout.sourceWidth, openedNow: sourceOpenedNow },
    rightCard: { shown: cardShown, width: cardWidth },
  }) : null), [cardShown, cardWidth, layout.sourceWidth, layout.visibility.source, rowWidth, sourceOpenedNow])
  const frameRef = React.useRef(frame)
  frameRef.current = frame
  const sourceOpen = frame ? frame.source.open : layout.visibility.source
  const fits = frame?.rightCardFits
  const alignedRef = React.useRef(false)
  React.useLayoutEffect(() => {
    if (fits === undefined) return
    setRightCardFits(fits, !alignedRef.current)
    alignedRef.current = true
  }, [fits, setRightCardFits])
  useApplyGroupLayout(stageGroupRef, stageWidth, frame ? [[STAGE_PANEL.source, frame.source.width], [STAGE_PANEL.preview, frame.preview]] : null)
  const landing = useWorkbenchStore((state) => state.timelineLanding)
  const captionRowsHeld = useWorkbenchStore((state) => state.timelineCaptionRowsHeld)
  const timelineHeight = columnHeight > 0 ? resolveEditingTimelineHeight(columnHeight, layout.timelineHeight, timelineHeightForRows(timeline, landing, captionRowsHeld)) : 0
  useApplyGroupLayout(columnGroupRef, columnHeight, timelineHeight > 0 ? [
    [COLUMN_PANEL.stage, columnHeight - timelineHeight],
    [COLUMN_PANEL.timeline, timelineHeight],
  ] : null)

  React.useEffect(() => {
    if (!sourceFocusTarget) return
    // 切换片库会改变右卡的宽窄档。先等上面的布局对齐，新按钮才会挂上。
    if (active && fits === cardNarrow) return
    if (active) (sourceFocusTarget === 'expand' ? expandSourceButtonRef : collapseSourceButtonRef).current?.focus()
    setSourceFocusTarget(null)
  }, [active, sourceFocusTarget, fits, cardNarrow])
  const collapseSourceFromButton = React.useCallback(() => {
    setSourceFocusTarget('expand')
    showEditingPanel('source', false)
  }, [showEditingPanel])
  const expandSourceFromButton = React.useCallback(() => {
    setSourceFocusTarget('collapse')
    showEditingPanel('source', true)
  }, [showEditingPanel])
  const onStageLayoutChanged = React.useCallback((_layout: Layout, meta: LayoutChangedMeta) => {
    const panel = sourcePanelRef.current
    if (!meta.isUserInteraction || !frameRef.current || !panel) return
    // Enter 收起时新布局已经提交，DOM 仍可能是上一帧的宽度。
    const pixels = panel.isCollapsed() ? 0 : panel.getSize().inPixels
    const { open, width } = editingSourceDragIntent(frameRef.current, pixels)
    if (width !== undefined) syncSize({ sourceWidth: width })
    if (open === false) collapseSourceFromButton()
  }, [collapseSourceFromButton, sourcePanelRef, syncSize])
  const onColumnLayoutChanged = React.useCallback((_layout: Layout, meta: LayoutChangedMeta) => {
    const height = timelinePanelRef.current?.getSize().inPixels
    if (meta.isUserInteraction && height !== undefined) syncSize({ timelineHeight: Math.round(height) })
  }, [syncSize, timelinePanelRef])

  React.useEffect(() => registerPreviewLayoutHistoryShortcut(inputHostRef, useWorkbenchStore.getState), [])
  React.useEffect(() => {
    if (active) return
    // 舞台卸载后已无主时钟，不能让小窗独自继续播放或在切回时自动起播。
    const state = useWorkbenchStore.getState()
    if (state.timelinePlaying) state.setTimelinePlaying(false)
    void suspendPreviewAudioOutput()
  }, [active])
  React.useEffect(() => () => { void suspendPreviewAudioOutput() }, [])

  const resumeOnGesture = () => {
    if (active) void resumePreviewAudioOutput({ createIfMissing: false })
  }

  return (
    <section
      ref={inputHostRef}
      onPointerDownCapture={resumeOnGesture}
      onKeyDownCapture={resumeOnGesture}
      className="workbench-preview relative h-full w-full min-w-0 min-h-0 overflow-hidden bg-nomi-chrome"
      aria-label={t('workspace.preview')}
    >
      {/* 行模板必须写：不写就是隐式 auto 行，行高按内容定。预览页开着时窗口从 900 缩到 720，内容还按上一次的高摆着，
          这一行就留在原来的 852 高，右卡里付费卡的「生成」和时间轴掉出窗外、又没有滚动（实测）
          （2026-11-07 窄窗拍板 F2 / preview.grid-rows；四个工作区根网格同一条，见 workspaceRootGrid.structure.test.ts）。 */}
      <div className="grid h-full w-full min-w-0" id="editing-surface-root" style={{ gridTemplateColumns: 'minmax(0,1fr)', gridTemplateRows: 'minmax(0,1fr)' }}>
        <div className="flex min-h-0 min-w-0 flex-col" id="editing-surface-main">
          {batch?.feedback && (
            <div className="max-h-[25%] min-w-0 shrink-0 overflow-y-auto overscroll-contain">
              <ImportBatchFeedback key={batch.value.batchId} {...batch.feedback} />
            </div>
          )}
          {unread?.unrecognized && unread !== dismissedUnread ? (
            <div
              role="status"
              className="mb-2 flex min-h-11 shrink-0 items-center gap-2.5 rounded-panel bg-nomi-info-soft py-1.5 pl-3.5 pr-2 text-body-sm text-nomi-info-ink ring-1 ring-inset ring-nomi-line"
              data-testid="timeline-newer-content"
            >
              <IconInfoCircle size={16} stroke={1.5} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">{t('timelinePreview.newerContent')}</span>
              <WorkbenchIconButton size="sm" label={t('common.close')} icon={<IconX />} onClick={() => setDismissedUnread(unread)} className="shrink-0 border-0 bg-transparent" />
            </div>
          ) : null}
          <Group orientation="vertical" className="min-h-0 flex-1" id="editing-surface-left" groupRef={columnGroupRef} elementRef={columnRef} onLayoutChanged={onColumnLayoutChanged}>
            <Panel id={COLUMN_PANEL.stage} minSize={EDITING_PANEL_BOUNDS.stage.min}>
              {/* 纸人探头时身子藏在这排下面，不能撑出 Panel 的滚动条挤掉片库的宽度。 */}
              <div ref={rowRef} className="relative flex size-full min-w-0 overflow-clip">
                <Group orientation="horizontal" className="h-full min-w-0 flex-1" id="editing-surface-stage-row" groupRef={stageGroupRef} elementRef={stageRef} onLayoutChanged={onStageLayoutChanged}>
                  <Panel
                    id={STAGE_PANEL.source}
                    panelRef={sourcePanelRef}
                    defaultSize={initialLayout.visibility.source ? initialLayout.sourceWidth : 0}
                    minSize={EDITING_PANEL_BOUNDS.source.min}
                    maxSize={EDITING_PANEL_BOUNDS.source.max}
                    collapsible
                    collapsedSize={0}
                    groupResizeBehavior="preserve-pixel-size"
                  >
                    {sourceOpen ? (
                      <EditingDropZone className={cn('h-full min-w-0', workspacePanelFrame)} region={active && sourceTab === 'shots' ? 'source' : null}>
                        <PreviewSourcePanel
                          onCollapse={collapseSourceFromButton}
                          collapseButtonRef={collapseSourceButtonRef}
                        />
                      </EditingDropZone>
                    ) : null}
                  </Panel>
                  <SplitHandle vertical hidden={!sourceOpen} />
                  <Panel id={STAGE_PANEL.preview} minSize={Math.min(frame?.preview ?? EDITING_PANEL_BOUNDS.preview.min, EDITING_PANEL_BOUNDS.preview.min)}>
                    <EditingDropZone className={cn('relative h-full min-w-0', workspacePanelFrame)} region={active ? 'stage' : null}>
                      {active && (
                        <PreviewStagePlayer
                          timeline={timeline}
                          aspectRatio={previewAspectRatio}
                          cornerTaken={agentForm === 'collapsed'}
                          onExpandSource={sourceOpen ? undefined : expandSourceFromButton}
                          expandSourceButtonRef={expandSourceButtonRef}
                        />
                      )}
                      {showExamples ? <EditingExamples /> : null}
                    </EditingDropZone>
                  </Panel>
                </Group>
                {frame?.rightCard.shown ? (
                  <aside
                    id="editing-surface-assistant"
                    data-testid="editing-surface-assistant"
                    data-editing-side={side}
                    className="relative h-full min-w-0 flex-none"
                    style={{ width: frame.rightCard.width + EDITING_CARD_GAP }}
                    aria-label={t('timelinePreview.rightCard.label')}
                  >
                    <AssistantPane
                      dockRef={agentDockRef}
                      sizing={{ width: frame.rightCard.width, max: rightCardWidthMax(rowWidth, frame.source), onResize: setCardWidth }}
                    >
                      {agentForm === 'float' ? (
                        <div className={cn('flex size-full min-h-0 flex-col', workspacePanelFrame)}>
                          {side === 'chat' || side === 'many' ? (
                            <p className="m-auto flex items-center gap-1 px-4 text-body-sm text-nomi-ink-60" data-editing-chat-floating="true">
                              {t('timelinePreview.rightCard.floating')}
                              <WorkbenchButton className="h-7 px-2 text-body-sm font-semibold" onClick={() => chooseAgentPlacement('preview', 'dock')}>{t('timelinePreview.rightCard.dock')}</WorkbenchButton>
                            </p>
                          ) : side === 'versions' ? <TimelineVersionList /> : <PreviewInspector />}
                        </div>
                      ) : null}
                    </AssistantPane>
                  </aside>
                ) : null}
                <div ref={agentCornerRef} className="absolute bottom-0 right-1 z-10" />
              </div>
            </Panel>
            <SplitHandle />
            <Panel
              id={COLUMN_PANEL.timeline}
              panelRef={timelinePanelRef}
              defaultSize={initialLayout.timelineHeight}
              minSize={EDITING_PANEL_BOUNDS.timeline.min}
              maxSize={columnHeight > 0 ? editingTimelineHeightMax(columnHeight) : EDITING_PANEL_BOUNDS.timeline.max}
              groupResizeBehavior="preserve-pixel-size"
            >
              <div className={cn('relative h-full min-h-0 min-w-0', workspacePanelFrame)} data-editing-import="timeline">
                <TimelinePanel
                  density="full"
                  regionLabel={t('timelinePreview.timelineRegion')}
                  showTextTrack
                />
              </div>
            </Panel>
          </Group>
        </div>
      </div>
    </section>
  )
}
