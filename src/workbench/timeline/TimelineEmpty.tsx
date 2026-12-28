import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WorkbenchButton } from '../../design'
import { cn } from '../../utils/cn'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { ShotCover } from '../preview/ShotCover'
import { useWorkbenchStore } from '../workbenchStore'
import { arrangeScope, listArrangeableShots, type ArrangeableShotPreview } from './arrangeableShots'
import { frameToPixel } from './kernel/timelineGeometry'
import { shownTimeline } from './timelineCommit'

const GHOST_GAP_PX = 4
const MAX_GHOST_SHOTS = 12
const MIN_GHOST_WIDTH_PX = 64

/** 按当前标尺比例算出能放进可见轨道区里的半透明胶片条，绝不撑出边界。 */
function visibleGhostShots(
  shots: readonly ArrangeableShotPreview[],
  fps: number,
  scale: number,
  viewportWidth: number,
  reservedRightPx = 0,
): Array<{ shot: ArrangeableShotPreview; width: number; frames: number }> {
  const budget = viewportWidth > 0 ? Math.max(MIN_GHOST_WIDTH_PX, viewportWidth - 16 - reservedRightPx) : 960 - reservedRightPx
  const items: Array<{ shot: ArrangeableShotPreview; width: number; frames: number }> = []
  let used = 0
  for (const shot of shots.slice(0, MAX_GHOST_SHOTS)) {
    const raw = Math.max(MIN_GHOST_WIDTH_PX, Math.round(frameToPixel(Math.round(shot.durationSeconds * fps), scale)))
    const gap = items.length > 0 ? GHOST_GAP_PX : 0
    const remaining = budget - used - gap
    if (remaining < MIN_GHOST_WIDTH_PX && items.length > 0) break
    const width = Math.min(raw, Math.max(MIN_GHOST_WIDTH_PX, remaining))
    const frames = Math.max(1, Math.min(3, Math.round(width / 48)))
    items.push({ shot, width, frames })
    used += gap + width
    if (used >= budget) break
  }
  return items
}

/**
 * 时间轴一段都没有的样子（图 30 剪辑第一次）：
 * - 有已出片的镜头：直接在标尺下面半透明排成胶片条，左下写拖入自己的视频音乐，右下放主钮「按顺序排上」。
 * - 一个都没有：只留安静的一行拖入提示（不再重复出「还没有生成好的镜头 / 去画布」）。
 */
export function TimelineEmpty({ onCanvas, onArrange, viewportWidth = 0 }: {
  onCanvas: boolean
  onArrange: () => void
  viewportWidth?: number
}): JSX.Element {
  const { t } = useTranslation()
  const scope = useWorkbenchStore(useShallow(arrangeScope))
  const { fps, scale } = useWorkbenchStore(useShallow((state) => {
    const timeline = shownTimeline(state)
    return { fps: timeline.fps || 30, scale: timeline.scale }
  }))
  const { shots, count, blocked } = useGenerationCanvasStore(useShallow((canvas) => listArrangeableShots(canvas, scope)))
  const unscoped = blocked === 'timelineEditor.storyboardScopeRequired'
  const ghosts = count > 0 ? visibleGhostShots(shots, fps, scale, viewportWidth, onCanvas ? 136 : 0) : []

  if (count > 0) {
    const strip = (
      <div
        aria-hidden="true"
        data-timeline-empty-strip="true"
        className="pointer-events-none flex min-w-0 flex-1 items-stretch gap-1 overflow-hidden"
      >
        {ghosts.map(({ shot, width, frames }) => (
          <div
            key={shot.nodeId}
            data-timeline-empty-ghost={shot.nodeId}
            className={cn(
              'flex flex-none gap-px overflow-hidden rounded-nomi-sm bg-nomi-ink-05 opacity-45',
              onCanvas ? 'h-11' : 'h-[68px]',
            )}
            style={{ width }}
          >
            {Array.from({ length: frames }, (_, frame) => (
              <span key={frame} className="relative block h-full min-w-0 flex-1 overflow-hidden">
                <ShotCover type={shot.mediaType} url={shot.url} thumbnailUrl={shot.thumbnailUrl} fit="cover" />
              </span>
            ))}
          </div>
        ))}
      </div>
    )
    const button = (
      <WorkbenchButton variant="primary" className={cn('ml-auto shrink-0 rounded-pill', onCanvas ? 'h-8 px-4' : 'h-9 px-[18px]')} onClick={onArrange}>
        {t('timelineEditor.empty.arrangeInOrder')}
      </WorkbenchButton>
    )
    return (
      <div
        className={cn(
          'sticky left-[var(--workbench-timeline-label-width)] ml-[var(--workbench-timeline-label-width)] mr-3 flex min-h-0 flex-1 overflow-hidden',
          onCanvas ? 'flex-row items-center gap-3 py-1.5' : 'flex-col justify-between gap-2 py-2',
        )}
        style={viewportWidth > 0 ? { width: Math.max(200, viewportWidth - 12) } : undefined}
        data-timeline-empty="ready"
      >
        {strip}
        {onCanvas ? button : (
          <div className="flex min-w-0 items-center justify-between gap-3">
            <p className="m-0 min-w-0 truncate text-caption text-nomi-ink-60">{t('timelineEditor.empty.dragOwn')}</p>
            {button}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className="sticky left-[var(--workbench-timeline-label-width)] ml-[var(--workbench-timeline-label-width)] mr-3 flex min-h-0 flex-1 items-center justify-center px-3 py-2 text-center text-caption text-nomi-ink-60"
      style={viewportWidth > 0 ? { width: Math.max(200, viewportWidth - 12) } : undefined}
      data-timeline-empty="none"
    >
      <p className="m-0 min-w-0 truncate">{t(unscoped ? 'timelineEditor.storyboardScopeRequired' : 'timelineEditor.empty.dragOwn')}</p>
    </div>
  )
}
