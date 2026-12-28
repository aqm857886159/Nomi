import { useRef, type JSX } from 'react'
import { StarterStage } from '../../common/StarterCards'
import { useElementWidth } from '../../creation/storyboard/shotRow/useElementWidth'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../../workbenchStore'
import { categoryDisplayName, isBuiltinCategoryId } from '../../project/projectCategories'
import CanvasToolbar from './CanvasToolbar'
import { CanvasExamples } from './CanvasExamples'
import { CanvasBottomRow } from './CanvasNavigationStack'
import { resolveCanvasCreationSurface } from './canvasToolbarModel'
import { showCanvasExamples } from './canvasExamplesModel'

type CanvasEmptyStateProps = {
  activeCategoryId: string
  getInsertionPosition: () => { x: number; y: number }
  readOnly?: boolean
  totalNodes?: number
  stageWidth?: number
  navigation?: JSX.Element
  onFitAfterPlacement?: () => void
}

export function CanvasEmptyState({
  activeCategoryId, getInsertionPosition, readOnly = false, totalNodes = 0, stageWidth, navigation, onFitAfterPlacement,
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
        <EmptyCanvasTools activeCategoryId={activeCategoryId} stageWidth={stageWidth} navigation={navigation}
          getInsertionPosition={getInsertionPosition} onFitAfterPlacement={onFitAfterPlacement} show={show} />
      )}
    </>
  )
}

// 示例避让浮窗，底栏只认舞台和实际导航宽度。两块测量都不随「更多」里的项数变化。
function EmptyCanvasTools({
  activeCategoryId, stageWidth, navigation, getInsertionPosition, onFitAfterPlacement, show,
}: CanvasEmptyStateProps & { show: boolean }): JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLDivElement>(null)
  const available = useElementWidth(host) ?? stageWidth
  const navWidth = useElementWidth(nav) ?? 0
  const toolWidth = stageWidth === undefined ? available : Math.min(available ?? stageWidth, stageWidth - navWidth)
  return (
    <CanvasToolbar empty categoryId={activeCategoryId} stageWidth={toolWidth} getInsertionPosition={getInsertionPosition}>
      {(openPicker, toolbar) => (
        <>
          <StarterStage surface="generation">
            <div className="relative size-full" ref={host}>
              {show && (
                <CanvasExamples onImport={openPicker} getInsertionPosition={getInsertionPosition} onFitAfterPlacement={onFitAfterPlacement} />
              )}
            </div>
          </StarterStage>
          <CanvasBottomRow>
            <div ref={nav} className="grid w-max justify-self-start">{navigation}</div>
            {toolbar}
          </CanvasBottomRow>
        </>
      )}
    </CanvasToolbar>
  )
}
