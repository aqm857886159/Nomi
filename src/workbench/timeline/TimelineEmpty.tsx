import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMovie } from '@tabler/icons-react'
import { DesignButton, ICON_TIERS } from '../../design'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useWorkbenchStore } from '../workbenchStore'
import { countArrangeableShots } from './arrangeableShots'

/**
 * 时间轴一段都没有的样子：有出片的镜头，一颗按钮按镜号排好，写几个就排几个；一个都没有，说清缺什么、带去生成页。
 * 已经在生成页（`onCanvas`）时，不出「去生成」；左边也没有素材栏，不说「从左边拖」。
 */
export function TimelineEmpty({ onCanvas, onArrange }: { onCanvas: boolean; onArrange: () => void }): JSX.Element {
  const { t } = useTranslation()
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  const setWorkspaceMode = useWorkbenchStore((state) => state.setWorkspaceMode)
  const { count, blocked } = countArrangeableShots({ nodes, edges }, { activeStoryboardId, timeline })
  const unscoped = blocked === 'timelineEditor.storyboardScopeRequired'
  const hint = count === 0 ? 'timelineEditor.empty.dragOwn' : onCanvas ? null : 'timelineEditor.empty.dragFromLeft'
  return (
    <div
      className="my-2 ml-[calc(var(--workbench-timeline-label-width)+12px)] mr-3 flex flex-1 flex-col items-center justify-center gap-2 rounded-nomi border border-dashed border-nomi-ink-60 px-3 py-2 text-center text-caption text-nomi-ink-60"
      data-timeline-empty={count > 0 ? 'ready' : 'none'}
    >
      {count > 0 ? (
        <DesignButton size="md" variant="filled" className="rounded-full px-[18px]" leftSection={<IconMovie {...ICON_TIERS.tool} aria-hidden="true" />} onClick={onArrange}>
          {t('timelineEditor.toolbar.arrange', { count })}
        </DesignButton>
      ) : (
        <p className="text-body-sm font-semibold text-nomi-ink">{t(unscoped ? 'timelineEditor.storyboardScopeRequired' : 'timelineEditor.empty.title')}</p>
      )}
      {count > 0 || onCanvas || unscoped ? null : (
        <DesignButton variant="outline" className="rounded-full" onClick={() => setWorkspaceMode('generation')}>{t('timelineEditor.empty.generate')}</DesignButton>
      )}
      {hint ? <p>{t(hint)}</p> : null}
    </div>
  )
}
