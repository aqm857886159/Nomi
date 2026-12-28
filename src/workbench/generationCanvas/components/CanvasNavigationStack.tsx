import { CANVAS_LAYER } from '../reactFlow/canvasLayerOrder'
import { useCanvasChromeOcclusion } from './useCanvasChromeOcclusion'
import { CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM } from '../model/canvasFitBounds'
// 画布左下角导航竖列（navigation-stack）：小地图 + 40px 单排图标工具条（[🗺 地图][⊞ 整理][⌗ 编组][⛶ 适应] | [− 100% +]）+ 相邻 [?] 快捷键钮。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewportStore } from '@xyflow/react'
import { IconFocusCentered, IconFrame, IconLayoutGrid, IconMap, IconMinus, IconPlus } from '../../../vendor/tablerIcons'
import { TooltipProvider } from '../../../design'
import { cn } from '../../../utils/cn'
import { CanvasLiveZoomReader } from '../reactFlow/GenerationCanvasReactFlowViewport'
import { CanvasMinimap, MINIMAP_MIN_NODES } from './CanvasMinimap'
import { CanvasViewOptionsPopover } from './CanvasViewOptionsPopover'
import { CanvasControlsHelpPopover } from './CanvasControlsHelpPopover'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

/**
 * 画布最下面那一排的唯一主人（#222）：只摆位置，不认宽度。
 * 三格网格：左格看画布（导航条 + 帮助），中格加东西，右格空着、至少留 40px。角落按添加条的实际右沿判断纸人能否贴底。
 * 放得下时中格在正中，放不下时浏览器让它贴着左格往右排——没有任何宽度判断，第二排没有地方可写。
 */
export function CanvasBottomRow({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div
      className="absolute inset-x-4 bottom-4 grid grid-cols-[minmax(max-content,1fr)_auto_minmax(40px,1fr)] items-end gap-x-2 pointer-events-none"
      data-canvas-bottom-row="true"
    >
      {children}
    </div>
  )
}

/** 每按一下 − / ＋ 缩放的倍率（乘性，低倍时步子小、高倍时步子大）。 */
const ZOOM_STEP = 1.25
function stepZoom(percent: number, direction: 1 | -1): number {
  const next = direction > 0 ? percent * ZOOM_STEP : percent / ZOOM_STEP
  return Math.min(CANVAS_MAX_ZOOM, Math.max(CANVAS_MIN_ZOOM, next / 100))
}

const ACTION_BUTTON_CLASS = cn(
  'inline-flex h-8 min-h-8 w-7 items-center justify-center p-0 rounded-nomi-sm border-0 bg-transparent text-caption font-medium text-nomi-ink-60',
  'transition-colors hover:bg-nomi-ink-05 hover:text-nomi-ink active:bg-nomi-ink-10',
  'aria-pressed:bg-nomi-ink-10 aria-pressed:text-nomi-ink',
)

const ZOOM_STEP_BUTTON_CLASS = cn(
  'grid h-8 w-7 min-h-8 place-items-center rounded-nomi-sm border-0 bg-transparent p-0 text-nomi-ink-60',
  'transition-colors hover:bg-nomi-ink-05 hover:text-nomi-ink active:bg-nomi-ink-10',
)

type CanvasNavigationStackProps = {
  readOnly: boolean
  nodes: GenerationCanvasNode[]
  selectedIds: Set<string>
  zoom?: number
  zoomPercent?: number
  offset?: { x: number; y: number }
  stageSize: { width: number; height: number }
  minimapVisible: boolean
  onToggleMinimap: () => void
  onJumpToCanvasPoint: (point: { x: number; y: number }) => void
  onFitView: () => void
  onResetView: () => void
  onTidy: () => void
  onZoomTo: (nextZoom: number) => void
  /** 框工具就绪中。 */
  frameToolArmed?: boolean
  onToggleFrameTool?: () => void
}

function LiveCanvasMinimap({
  nodes,
  selectedIds,
  stageSize,
  onJumpToCanvasPoint,
}: {
  nodes: GenerationCanvasNode[]
  selectedIds: Set<string>
  stageSize: { width: number; height: number }
  onJumpToCanvasPoint: (point: { x: number; y: number }) => void
}): JSX.Element {
  const [x, y, zoom] = useViewportStore((state) => state.transform)
  return (
    <CanvasMinimap
      nodes={nodes}
      selectedIds={selectedIds}
      zoom={zoom}
      offset={{ x, y }}
      stageSize={stageSize}
      onJumpToCanvasPoint={onJumpToCanvasPoint}
    />
  )
}

function ZoomControlsBody({
  zoomPercent,
  viewOptionsOpen,
  setViewOptionsOpen,
  zoomAnchorRef,
  nodeCount,
  onFitView,
  onResetView,
  onZoomTo,
}: {
  zoomPercent: number
  viewOptionsOpen: boolean
  setViewOptionsOpen: React.Dispatch<React.SetStateAction<boolean>>
  zoomAnchorRef: React.RefObject<HTMLSpanElement | null>
  nodeCount: number
  onFitView: () => void
  onResetView: () => void
  onZoomTo: (nextZoom: number) => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      <CanvasNavigationTooltipButton
        size="sm"
        iconTier="tool"
        className={ZOOM_STEP_BUTTON_CLASS}
        label={t('generationCommon.navigation.zoomOut')}
        disabled={zoomPercent <= CANVAS_MIN_ZOOM * 100}
        onClick={() => onZoomTo(stepZoom(zoomPercent, -1))}
      >
        <IconMinus aria-hidden="true" />
      </CanvasNavigationTooltipButton>
      <CanvasNavigationTooltipButton
        size="sm"
        iconTier="tool"
        wrapperRef={zoomAnchorRef}
        wrapperDataZoomPercent
        className={cn(
          'inline-flex h-8 min-h-8 min-w-[38px] items-center justify-center rounded-nomi-sm border-0 bg-transparent px-1 text-caption font-medium tabular-nums text-nomi-ink-80',
          'transition-colors hover:bg-nomi-ink-05 hover:text-nomi-ink active:bg-nomi-ink-10',
          'aria-pressed:bg-nomi-ink-10 aria-pressed:text-nomi-ink',
        )}
        label={t('generationCommon.navigation.viewOptions')}
        tooltip={t('generationCommon.navigation.viewOptions')}
        data-canvas-view-trigger="true"
        aria-haspopup="dialog"
        aria-expanded={viewOptionsOpen}
        aria-pressed={viewOptionsOpen}
        aria-live="off"
        onClick={() => setViewOptionsOpen((open) => !open)}
      >
        {Math.round(zoomPercent)}%
      </CanvasNavigationTooltipButton>
      <CanvasNavigationTooltipButton
        size="sm"
        iconTier="tool"
        className={ZOOM_STEP_BUTTON_CLASS}
        label={t('generationCommon.navigation.zoomIn')}
        disabled={zoomPercent >= CANVAS_MAX_ZOOM * 100}
        onClick={() => onZoomTo(stepZoom(zoomPercent, 1))}
      >
        <IconPlus aria-hidden="true" />
      </CanvasNavigationTooltipButton>
      {viewOptionsOpen ? (
        <CanvasViewOptionsPopover
          anchorRef={zoomAnchorRef}
          onClose={() => setViewOptionsOpen(false)}
          zoomPercent={zoomPercent}
          nodeCount={nodeCount}
          onFitView={onFitView}
          onResetView={onResetView}
          onZoomTo={onZoomTo}
        />
      ) : null}
    </>
  )
}

function LiveZoomControls(props: Omit<React.ComponentProps<typeof ZoomControlsBody>, 'zoomPercent'>): JSX.Element {
  return (
    <CanvasLiveZoomReader>
      {(zoomPercent) => <ZoomControlsBody {...props} zoomPercent={zoomPercent} />}
    </CanvasLiveZoomReader>
  )
}

export function CanvasNavigationStack({
  readOnly,
  nodes,
  selectedIds,
  zoom,
  zoomPercent,
  offset,
  stageSize,
  minimapVisible,
  onToggleMinimap,
  onJumpToCanvasPoint,
  onFitView,
  onResetView,
  onTidy,
  onZoomTo,
  frameToolArmed = false,
  onToggleFrameTool,
}: CanvasNavigationStackProps): JSX.Element {
  const { t } = useTranslation()
  const hasMinimapContent = nodes.length >= MINIMAP_MIN_NODES
  const showMinimap = minimapVisible && hasMinimapContent
  const [viewOptionsOpen, setViewOptionsOpen] = React.useState(false)
  const zoomAnchorRef = React.useRef<HTMLSpanElement>(null)
  const dockRef = React.useRef<HTMLDivElement>(null)
  useCanvasChromeOcclusion(dockRef)

  const minimapLabel = showMinimap ? t('generationCommon.navigation.hideMinimap') : t('generationCommon.navigation.showMinimap')
  return (
    <div
      ref={dockRef}
      style={{ zIndex: CANVAS_LAYER.chromeDock }}
      className={cn(
        'generation-canvas-v2__navigation-stack',
        'flex flex-col items-start gap-2 justify-self-start pointer-events-none',
      )}
      // 常驻底部：选择浮条得让开这一块（量法见 reactFlow/useCanvasBottomDockRects.ts）。
      data-canvas-bottom-dock="true"
      aria-label={t('generationCommon.navigation.aria')}
    >
      {showMinimap ? (
        typeof zoom === 'number' && offset ? (
          <CanvasMinimap
            nodes={nodes}
            selectedIds={selectedIds}
            zoom={zoom}
            offset={offset}
            stageSize={stageSize}
            onJumpToCanvasPoint={onJumpToCanvasPoint}
          />
        ) : (
          <LiveCanvasMinimap
            nodes={nodes}
            selectedIds={selectedIds}
            stageSize={stageSize}
            onJumpToCanvasPoint={onJumpToCanvasPoint}
          />
        )
      ) : null}
      <div className="flex items-center gap-2 pointer-events-none">
        <div
          className={cn(
            'generation-canvas-v2__zoom-bar',
            'inline-flex h-10 items-center gap-0.5 pointer-events-auto p-1',
            'border border-workbench-border rounded-nomi',
            'bg-nomi-paper shadow-workbench-md',
          )}
          data-board="u2.canvas.view-nav"
          aria-label={t('generationCommon.navigation.zoomControls')}
        >
          <TooltipProvider delayDuration={250} disableHoverableContent>
            <CanvasNavigationTooltipButton
              size="sm"
              iconTier="tool"
              className={ACTION_BUTTON_CLASS}
              label={minimapLabel}
              tooltip={hasMinimapContent ? minimapLabel : t('generationCommon.navigation.minimapThreshold', { count: MINIMAP_MIN_NODES })}
              data-view-option="minimap"
              aria-pressed={showMinimap}
              onClick={onToggleMinimap}
            >
              <IconMap aria-hidden="true" />
            </CanvasNavigationTooltipButton>
            {!readOnly ? (
              <CanvasNavigationTooltipButton
                size="sm"
                iconTier="tool"
                className={ACTION_BUTTON_CLASS}
                label={t('generationCommon.navigation.tidy')}
                tooltip={t('generationCommon.navigation.tidyHint')}
                data-view-option="tidy"
                onClick={onTidy}
              >
                <IconLayoutGrid aria-hidden="true" />
              </CanvasNavigationTooltipButton>
            ) : null}
            {!readOnly && onToggleFrameTool ? (
              <CanvasNavigationTooltipButton
                size="sm"
                iconTier="tool"
                className={ACTION_BUTTON_CLASS}
                label={t('generationCommon.canvas.group.frameTool')}
                tooltip={frameToolArmed ? t('generationCommon.canvas.group.frameToolArmed') : t('generationCommon.canvas.group.frameToolHint')}
                data-view-option="frame-tool"
                aria-pressed={frameToolArmed}
                onClick={onToggleFrameTool}
              >
                <IconFrame aria-hidden="true" />
              </CanvasNavigationTooltipButton>
            ) : null}
            <CanvasNavigationTooltipButton
              size="sm"
              iconTier="tool"
              className={ACTION_BUTTON_CLASS}
              label={t('generationCommon.navigation.fitView')}
              tooltip={nodes.length === 0 ? t('generationCommon.navigation.emptyCanvas') : t('generationCommon.navigation.fitView')}
              data-view-option="fit-view"
              disabled={nodes.length === 0}
              onClick={onFitView}
            >
              <IconFocusCentered aria-hidden="true" />
            </CanvasNavigationTooltipButton>
            <span className="mx-0.5 h-[18px] w-px shrink-0 bg-nomi-line" aria-hidden="true" />
            {typeof zoomPercent === 'number' ? (
              <ZoomControlsBody
                zoomPercent={zoomPercent}
                viewOptionsOpen={viewOptionsOpen}
                setViewOptionsOpen={setViewOptionsOpen}
                zoomAnchorRef={zoomAnchorRef}
                nodeCount={nodes.length}
                onFitView={onFitView}
                onResetView={onResetView}
                onZoomTo={onZoomTo}
              />
            ) : (
              <LiveZoomControls
                viewOptionsOpen={viewOptionsOpen}
                setViewOptionsOpen={setViewOptionsOpen}
                zoomAnchorRef={zoomAnchorRef}
                nodeCount={nodes.length}
                onFitView={onFitView}
                onResetView={onResetView}
                onZoomTo={onZoomTo}
              />
            )}
          </TooltipProvider>
        </div>
        <CanvasControlsHelpPopover />
      </div>
    </div>
  )
}
