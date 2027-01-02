// 画布左下缩放百分比点击展开的缩放浮层：缩放预设（适应全部 / 100% / 50% / 200%）+ 缩放滑块。
// 其余视图操作（地图 / 整理 / 编组 / 适应）已直出到主条；快捷键帮助为相邻独立 [?] 按钮。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconFocusCentered, IconRotate, IconZoomIn, IconZoomOut } from '../../../vendor/tablerIcons'
import { AnchoredPopover, Tooltip, TooltipContent, TooltipTrigger } from '../../../design'
import { cn } from '../../../utils/cn'
import { CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM } from '../model/canvasFitBounds'
import { useCanvasChromeOcclusionController } from './useCanvasChromeOcclusion'
import { isImeComposing } from '../../../design/textEntry'

const ROW_CLASS = cn(
  'flex h-8 w-full items-center gap-2 rounded-nomi-sm border-0 bg-transparent px-2 text-left font-[inherit] text-body-sm text-nomi-ink-80 cursor-pointer',
  'hover:bg-nomi-ink-05 active:bg-nomi-ink-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-nomi-ink',
  'aria-pressed:bg-nomi-ink-05 aria-pressed:text-nomi-ink disabled:cursor-not-allowed disabled:opacity-40',
  '[&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-nomi-ink-60',
)

/** 行上的说明走设计系统的 Tooltip（不用原生 title——导航簇一律是样式化 tooltip）。 */
function RowTip({ tip, onEscape, children }: { tip: string; onEscape: (event: KeyboardEvent) => void; children: JSX.Element }): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" onEscapeKeyDown={onEscape}>{tip}</TooltipContent>
    </Tooltip>
  )
}

type Props = {
  anchorRef: React.RefObject<HTMLElement | null>
  onClose: () => void
  zoomPercent: number
  nodeCount: number
  onFitView: () => void
  onResetView: () => void
  onZoomTo: (nextZoom: number) => void
}

export function CanvasViewOptionsPopover({
  anchorRef,
  onClose,
  zoomPercent,
  nodeCount,
  onFitView,
  onResetView,
  onZoomTo,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const occlusion = useCanvasChromeOcclusionController()
  const optionsRef = React.useRef<HTMLDivElement>(null)
  const sliderDraggingRef = React.useRef(false)
  const roundedZoom = Math.round(zoomPercent)

  // 行提示会先消费 Escape。焦点仍在本面板时，同一次按键也收起预设，不接管别的浮层。
  const closeWithTip = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isImeComposing(event) || !(event.target instanceof Node) || !optionsRef.current?.contains(event.target)) return
    event.stopPropagation()
    onClose()
  }

  const endSliderPause = React.useCallback(() => {
    if (!sliderDraggingRef.current) return
    sliderDraggingRef.current = false
    occlusion?.endPause('zoom-slider')
  }, [occlusion])

  React.useEffect(() => () => endSliderPause(), [endSliderPause])

  return (
    <AnchoredPopover anchorRef={anchorRef} align="start" side="top" gap={8} onClose={onClose}>
      <div
        className="grid w-max min-w-[min(12.5rem,calc(100vw-16px))] max-w-[min(22rem,calc(100vw-16px))] gap-0.5 rounded-nomi border border-workbench-border bg-nomi-paper p-1.5 shadow-workbench-pop"
        ref={optionsRef}
        role="group"
        aria-label={t('generationCommon.navigation.viewOptions')}
        data-canvas-view-options="true"
      >
        <RowTip onEscape={closeWithTip} tip={nodeCount === 0 ? t('generationCommon.navigation.emptyCanvas') : t('generationCommon.navigation.fitAll')}>
          <button
            type="button"
            className={ROW_CLASS}
            data-view-option="fit-view"
            aria-label={t('generationCommon.navigation.fitAll')}
            disabled={nodeCount === 0}
            onClick={() => {
              onFitView()
              onClose()
            }}
          >
            <IconFocusCentered size={16} stroke={1.5} aria-hidden="true" />
            <span>{t('generationCommon.navigation.fitAll')}</span>
          </button>
        </RowTip>
        <RowTip onEscape={closeWithTip} tip={t('generationCommon.navigation.resetView')}>
          <button
            type="button"
            className={ROW_CLASS}
            data-view-option="reset-view"
            aria-label={t('generationCommon.navigation.resetView')}
            aria-pressed={roundedZoom === 100}
            onClick={() => {
              onResetView()
              onClose()
            }}
          >
            <IconRotate size={16} stroke={1.5} aria-hidden="true" />
            <span className="tabular-nums">100%</span>
          </button>
        </RowTip>
        <RowTip onEscape={closeWithTip} tip="50%">
          <button
            type="button"
            className={ROW_CLASS}
            data-view-option="zoom-50"
            aria-label="50%"
            aria-pressed={roundedZoom === 50}
            onClick={() => {
              onZoomTo(0.5)
              onClose()
            }}
          >
            <IconZoomOut size={16} stroke={1.5} aria-hidden="true" />
            <span className="tabular-nums">50%</span>
          </button>
        </RowTip>
        <RowTip onEscape={closeWithTip} tip="200%">
          <button
            type="button"
            className={ROW_CLASS}
            data-view-option="zoom-200"
            aria-label="200%"
            aria-pressed={roundedZoom === 200}
            onClick={() => {
              onZoomTo(2)
              onClose()
            }}
          >
            <IconZoomIn size={16} stroke={1.5} aria-hidden="true" />
            <span className="tabular-nums">200%</span>
          </button>
        </RowTip>
        <label className="mt-1 grid gap-1 border-t border-nomi-line px-2 pb-1 pt-1.5 text-micro text-nomi-ink-60">
          <span>{t('generationCommon.navigation.zoomRatio')}</span>
          <input
            className="w-full accent-workbench-accent"
            type="range"
            min={CANVAS_MIN_ZOOM * 100}
            max={CANVAS_MAX_ZOOM * 100}
            value={zoomPercent}
            aria-label={t('generationCommon.navigation.zoomRatio')}
            onPointerDown={() => {
              sliderDraggingRef.current = true
              occlusion?.beginPause('zoom-slider')
            }}
            onPointerUp={endSliderPause}
            onPointerCancel={endSliderPause}
            onLostPointerCapture={endSliderPause}
            onBlur={endSliderPause}
            onChange={(event) => onZoomTo(Number(event.target.value) / 100)}
          />
        </label>
      </div>
    </AnchoredPopover>
  )
}
