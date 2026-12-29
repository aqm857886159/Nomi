import React, { type JSX } from 'react'
import { FIRST_FILM_ASPECT, FIRST_FILM_FRAMES, type FirstFilmLocale } from '../../../../electron/shared/firstFilm'
import { BUNDLED_FIRST_FILM_ASSETS, buildFirstFilmTimeline } from '../../onboarding/firstFilmProject'
import { PreviewAudioHost } from '../../preview/PreviewMediaHost'
import { PreviewVideoStage } from '../../preview/PreviewVideoStage'
import { resumePreviewAudioOutput } from '../../preview/previewAudioOutput'
import { usePreviewBgmPlayback } from '../../preview/usePreviewBgmPlayback'
import { usePreviewStagePlan } from '../../preview/usePreviewVideoPlayheadSync'
import { resolveActiveTextClipsAtFrame, shownFrameAt } from '../../timeline/timelineMath'
import { useExplicitSeekPlayhead, useTimelinePlaybackClock } from '../../timeline/useTimelinePlaybackClock'
import { FilmLine, type FilmSize } from './FilmLine'

const ignore = () => undefined

/** 从头放一遍就完：和预览用同一套播放件，时间轴也和点进去以后那份同一个做法。 */
export default function FirstFilmPlayer({ locale, size, onDone }: { locale: FirstFilmLocale; size: FilmSize; onDone: () => void }): JSX.Element {
  const timeline = React.useMemo(() => buildFirstFilmTimeline(BUNDLED_FIRST_FILM_ASSETS, locale), [locale])
  const { playheadFrame, seekEpoch, setPlaybackFrame } = useExplicitSeekPlayhead(FIRST_FILM_FRAMES)
  const shown = shownFrameAt(timeline, playheadFrame)
  const { plan } = usePreviewStagePlan(timeline, shown, true)
  const music = timeline.tracks.find((track) => track.type === 'audio')?.clips[0] ?? null
  const { audioRef, audioUrl } = usePreviewBgmPlayback(music, { playing: true, playheadFrame, fps: timeline.fps, seekEpoch })
  React.useEffect(() => { void resumePreviewAudioOutput() }, [])
  useTimelinePlaybackClock({
    playing: true, playheadFrame, durationFrame: FIRST_FILM_FRAMES, fps: timeline.fps,
    onPlayheadChange: setPlaybackFrame,
    onPlayingChange: (playing) => { if (!playing) onDone() },
  })
  return (
    <div className="absolute inset-0" data-first-film-playing>
      <PreviewVideoStage
        aspectRatio={FIRST_FILM_ASPECT}
        plan={plan}
        fps={timeline.fps}
        seekEpoch={seekEpoch}
        stageSize={size}
        muted={false}
        volume={1}
        onPlaybackStop={onDone}
        onPlaybackResume={ignore}
      />
      {music ? (
        <PreviewAudioHost
          ref={audioRef} stageRole="visible" clip={music} playing playheadFrame={playheadFrame}
          volume={1} muted={false} src={audioUrl} preload="auto" className="hidden" aria-hidden="true"
        />
      ) : null}
      {resolveActiveTextClipsAtFrame(timeline, shown).map((clip) => <FilmLine key={clip.id} clip={clip} size={size} />)}
    </div>
  )
}
