import React, { type JSX } from 'react'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { getAppLocale } from '../../i18n'
import { cn } from '../../utils/cn'
import { FilmLine } from '../library/firstFilm/FilmLine'
import { PreviewVideoStage } from '../preview/PreviewVideoStage'
import { previewRatioOf } from '../preview/previewAspectRatios'
import { usePreviewStagePlan } from '../preview/usePreviewVideoPlayheadSync'
import { viewedAspect } from '../timeline/composition'
import { resolveActiveTextClipsAtFrame, timelineHasVisualClips } from '../timeline/timelineMath'
import { usePlayableTimeline } from '../timeline/timelinePlaybackUrl'
import { useWorkbenchStore } from '../workbenchStore'
import { BUNDLED_FIRST_FILM_ASSETS, buildFirstFilmTimeline } from './firstFilmProject'

const ignore = () => undefined

/** 开着的这条片子最后一眼的样子，画面和字都是预览那一套画法；手上还没有片子，就是随包那条。 */
export default function FilmLastFrame({ width, className }: { width: number; className?: string }): JSX.Element {
  const locale = getAppLocale()
  const mine = useWorkbenchStore((state) => state.timeline)
  const film = React.useMemo(() => timelineHasVisualClips(mine) ? mine : buildFirstFilmTimeline(BUNDLED_FIRST_FILM_ASSETS, locale), [mine, locale])
  const timeline = usePlayableTimeline(film)
  const aspect = viewedAspect(film)
  const ratio = previewRatioOf(aspect)
  const size = { width, height: Math.round(width * ratio.height / ratio.width) }
  // 配乐可能比画面长：停在最后一格有画面的地方。
  const last = Math.max(...timeline.tracks.filter((track) => track.type !== 'audio').flatMap((track) => track.clips.map((clip) => clip.endFrame))) - 1
  const { plan } = usePreviewStagePlan(timeline, last, false)
  return (
    <div aria-hidden="true" className={cn('relative overflow-hidden rounded-nomi shadow-nomi-lg', className)} style={{ ...size, backgroundColor: filmFrame.background }} data-film-last-frame>
      <PreviewVideoStage aspectRatio={aspect} plan={plan} fps={timeline.fps} seekEpoch={0} stageSize={size} muted volume={0} onPlaybackStop={ignore} onPlaybackResume={ignore} />
      {resolveActiveTextClipsAtFrame(timeline, last).map((clip) => <FilmLine key={clip.id} clip={clip} size={size} />)}
    </div>
  )
}
