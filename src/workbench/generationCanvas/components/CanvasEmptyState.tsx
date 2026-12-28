import { useRef, type JSX } from 'react'
import { StarterStage } from '../../common/StarterCards'
import { useElementWidth } from '../../creation/storyboard/shotRow/useElementWidth'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../../workbenchStore'
import { categoryDisplayName, isBuiltinCategoryId } from '../../project/projectCategories'
import CanvasToolbar from './CanvasToolbar'
import { CanvasExamples } from './CanvasExamples'
import { resolveCanvasCreationSurface } from './canvasToolbarModel'
import { showCanvasExamples } from './canvasExamplesModel'

type CanvasEmptyStateProps = {
  activeCategoryId: string
  getInsertionPosition: () => { x: number; y: number }
  readOnly?: boolean
  totalNodes?: number
  stageWidth?: number
  onFitAfterPlacement?: () => void
}

export function CanvasEmptyState({
  activeCategoryId, getInsertionPosition, readOnly = false, totalNodes = 0, stageWidth, onFitAfterPlacement,
}: CanvasEmptyStateProps): JSX.Element {
  const { t } = useTranslation()
  const categories = useWorkbenchStore((state) => state.categories)
  const activeCategory = !isBuiltinCategoryId(activeCategoryId)
    ? categories.find((entry) => entry.id === activeCategoryId)
    : undefined
  const activeCategoryName = isBuiltinCategoryId(activeCategoryId)
    ? t(`generationCommon.canvas.empty.categories.${activeCategoryId}`)
    : activeCategory
      ? categoryDisplayName(activeCategory)
      : t('generationCommon.canvas.empty.categories.fallback')
  const writable = resolveCanvasCreationSurface({ readOnly, nodeCount: 0 }) === 'empty-starter'
  const show = showCanvasExamples(activeCategoryId, totalNodes, !writable)
  return (
    <>
      {!show && (
        <strong className="pointer-events-none absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 text-body font-semibold text-nomi-ink-80">
          {t('generationCommon.canvas.empty.title', { category: activeCategoryName })}
        </strong>
      )}
      {writable && (
        <StarterStage surface="generation">
          <EmptyCanvasTools activeCategoryId={activeCategoryId} stageWidth={stageWidth}
            getInsertionPosition={getInsertionPosition} onFitAfterPlacement={onFitAfterPlacement} show={show} />
        </StarterStage>
      )}
    </>
  )
}

// 卡片与工具条只认同一块可见区域。量外框，按钮收进「更多」时不会改变被测宽度。
function EmptyCanvasTools({
  activeCategoryId, stageWidth, getInsertionPosition, onFitAfterPlacement, show,
}: CanvasEmptyStateProps & { show: boolean }): JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const available = useElementWidth(host)
  return (
    <div className="relative size-full" ref={host}>
      <CanvasToolbar empty categoryId={activeCategoryId} stageWidth={available ?? stageWidth} getInsertionPosition={getInsertionPosition}>
        {show ? openPicker => (
          <CanvasExamples onImport={openPicker} getInsertionPosition={getInsertionPosition} onFitAfterPlacement={onFitAfterPlacement} />
        ) : undefined}
      </CanvasToolbar>
    </div>
  )
}
