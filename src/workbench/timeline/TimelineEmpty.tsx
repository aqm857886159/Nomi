import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMovie } from '@tabler/icons-react'
import { useShallow } from 'zustand/react/shallow'
import { WorkbenchButton } from '../../design'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { countArrangeableShots } from './arrangeableShots'

/**
 * 时间轴一段都没有的样子：有出片的镜头，一颗按钮按镜号排好，写几个就排几个；一个都没有，说清缺什么、带去生成页。
 * 已经在生成页（`onCanvas`）时，不出「去画布」；左边也没有素材栏，不说「从左边拖」。
 */
export function TimelineEmpty({ onCanvas, onArrange }: { onCanvas: boolean; onArrange: () => void }): JSX.Element {
  const { t } = useTranslation()
  const workbench = useWorkbenchStore(useShallow(({ activeStoryboardId, activeCategoryId, timeline }) => ({ activeStoryboardId, activeCategoryId, timeline })))
  const setWorkspaceMode = useWorkbenchStore((state) => state.setWorkspaceMode)
  const { count, blocked } = useGenerationCanvasStore(useShallow((canvas) => countArrangeableShots(canvas, workbench)))
  const unscoped = blocked === 'timelineEditor.storyboardScopeRequired'
  const hint = count === 0 ? 'timelineEditor.empty.dragOwn' : onCanvas ? null : 'timelineEditor.empty.dragFromLeft'
  return (
    <div
      className="my-2 ml-[calc(var(--workbench-timeline-label-width)+12px)] mr-3 flex flex-1 flex-col items-center justify-center gap-2 rounded-nomi border border-dashed border-nomi-ink-60 px-3 py-2 text-center text-caption text-nomi-ink-60"
      data-timeline-empty={count > 0 ? 'ready' : 'none'}
    >
      {count > 0 ? (
        <WorkbenchButton variant="primary" className="h-9 rounded-full px-[18px]" onClick={onArrange}>
          <IconMovie aria-hidden="true" />
          {t('timelineEditor.toolbar.arrange', { count })}
        </WorkbenchButton>
      ) : (
        <p className="text-body-sm font-semibold text-nomi-ink">{t(unscoped ? 'timelineEditor.storyboardScopeRequired' : 'timelineEditor.empty.title')}</p>
      )}
      {count > 0 || onCanvas || unscoped ? null : (
        <WorkbenchButton className="rounded-full px-[14px]" onClick={() => setWorkspaceMode('generation')}>{t('generationList.openInCanvas')}</WorkbenchButton>
      )}
      {hint ? <p>{t(hint)}</p> : null}
    </div>
  )
}
