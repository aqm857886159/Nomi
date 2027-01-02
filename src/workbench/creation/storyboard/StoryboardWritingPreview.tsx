import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiLoadingMark } from '../../../design'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { planDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { frameMediaBox } from './shotRow/shotFrameGeometry'
import StoryboardShotRowPlaceholder from './shotRow/StoryboardShotRowPlaceholder'
import { StoryboardRowsBox } from './shotRow/storyboardRowDensity'
import type { StoryboardBeingWritten } from './storyboardWriting'

/** 写到哪了：「正在写第 2 镜」。分镜表的标题旁和聊天里那条指向说的是同一句。 */
export function StoryboardWritingProgress({ writing, className }: { writing: Pick<StoryboardBeingWritten, 'shots'> & { cards: readonly unknown[] }; className?: string }): JSX.Element {
  const { t } = useTranslation()
  const shot = writing.shots.at(-1)
  return (
    <span role="status" className={`inline-flex shrink-0 items-center gap-1 ${className ?? ''}`} data-storyboard-writing="true">
      <NomiLoadingMark size={11} decorative />
      {shot ? t('storyboardEditor.writing.shot', { index: shot.index })
        : t(writing.cards.length ? 'storyboardEditor.writing.anchors' : 'storyboardEditor.writing.start')}
    </span>
  )
}

/** 标题右侧同一个位置，落笔时展示进度，停笔后展示已有镜头数。 */
export function StoryboardShotCount({ writing, count }: { writing: StoryboardBeingWritten | null; count: number }): JSX.Element {
  const { t } = useTranslation()
  return writing
    ? <StoryboardWritingProgress writing={writing} className="rounded-full bg-nomi-ink-05 px-2 py-0.5 text-micro text-nomi-ink-60" />
    : <span className="shrink-0 text-micro text-nomi-ink-40 bg-nomi-ink-05 px-2 py-0.5 rounded-full">{t('storyboardEditor.shotCount', { count })}</span>
}

/** 正在写的那几镜。和分镜表快速滚动时先挂的是同一种行，只是还不能点。 */
export function StoryboardWritingRows({ writing, plan }: { writing: StoryboardBeingWritten; plan: StoryboardPlan }): JSX.Element | null {
  if (writing.shots.length === 0) return null
  const frameBox = frameMediaBox(writing.aspectRatio ?? planDefaultAspect(plan))
  return (
    <StoryboardRowsBox className="overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-paper" data-storyboard-writing-rows="true" data-streaming="true">
      {writing.shots.map((shot, at) => (
        <div key={shot.index} className={at > 0 ? 'border-t border-nomi-line-soft' : undefined}>
          <StoryboardShotRowPlaceholder shot={shot} frameBox={frameBox} />
        </div>
      ))}
    </StoryboardRowsBox>
  )
}
