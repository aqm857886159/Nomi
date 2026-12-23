import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMovie } from '@tabler/icons-react'
import { WorkbenchButton } from '../../design'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useWorkbenchStore } from '../workbenchStore'
import { countArrangeableShots } from './arrangeableShots'

/**
 * 时间轴空着的样子：有出片的镜头，一颗按钮按镜号排好，写几个就排几个；一个都没有，说清缺什么、带去生成页。
 * 已经在生成页（`onCanvas`）就不出「去生成」，镜头也不是从左边拖，是从画布上拖。
 */
export function TimelineEmpty({ onCanvas, onArrange }: { onCanvas: boolean; onArrange: () => void }): JSX.Element {
  const { t } = useTranslation()
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  const setWorkspaceMode = useWorkbenchStore((state) => state.setWorkspaceMode)
  const { count, blocked } = countArrangeableShots({ nodes, edges }, { activeStoryboardId, timeline })
  const unselected = blocked === 'timelineEditor.storyboardScopeRequired'
  return (
    <div
      className="mb-2 ml-[calc(var(--workbench-timeline-label-width)+12px)] mr-3 mt-2 flex flex-1 flex-col items-center justify-center gap-2 rounded-nomi border border-dashed border-nomi-ink-60 px-3 py-2 text-center text-caption text-nomi-ink-60"
      data-timeline-empty={count > 0 ? 'ready' : 'none'}
    >
      {count > 0 ? (
        <WorkbenchButton variant="primary" size="lg" className="gap-1.5 rounded-full px-[18px]" onClick={onArrange}>
          <IconMovie aria-hidden="true" />
          {t('timelineEditor.toolbar.arrange', { count })}
        </WorkbenchButton>
      ) : (
        <>
          <p className="text-body-sm font-semibold text-nomi-ink">{unselected ? t('timelineEditor.storyboardScopeRequired') : t('timelineEditor.empty.title')}</p>
          {onCanvas || unselected ? null : <WorkbenchButton className="rounded-full px-3.5" onClick={() => setWorkspaceMode('generation')}>{t('timelineEditor.empty.generate')}</WorkbenchButton>}
        </>
      )}
      <p>{count === 0 ? t('timelineEditor.empty.dragOwn') : onCanvas ? t('timelineEditor.empty.dragFromCanvas') : t('timelineEditor.empty.dragFromLeft')}</p>
    </div>
  )
}
