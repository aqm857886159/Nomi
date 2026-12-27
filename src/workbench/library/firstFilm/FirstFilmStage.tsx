import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { FIRST_FILM_ENDING, FIRST_FILM_STILLS, firstFilmRuntimeUrl, type FirstFilmLocale } from '../../../../electron/shared/firstFilm'
import { filmFrame } from '../../../../electron/shared/filmFrameColors'
import { WorkbenchIconButton } from '../../../design'
import { NomiImage } from '../../../design/media'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import { cn } from '../../../utils/cn'
import { IconVolume, IconVolumeOff } from '../../../vendor/tablerIcons'
import { SELECTION_HANDLES, SELECTION_HANDLE_CLASS, SELECTION_OUTLINE_CLASS } from '../../preview/OverlaySelectionBox'
import { FilmLine, type FilmBox, type FilmSize } from './FilmLine'

const FirstFilmPlayer = lazyWithChunkBoundary('i18n:studio.firstFilm', () => import('./FirstFilmPlayer'))

function useSize(ref: React.RefObject<HTMLElement | null>): FilmSize | null {
  const [size, setSize] = React.useState<FilmSize | null>(null)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size?.width && size.height ? size : null
}

/** 第一屏中间那条片子。停在最后那句大字上，句子已经选中；点喇叭从头放一遍，放完回到这里。 */
export function FirstFilmStage({ locale, onOpen, className }: { locale: FirstFilmLocale; onOpen: () => void; className?: string }): JSX.Element {
  const { t } = useTranslation()
  const ref = React.useRef<HTMLDivElement>(null)
  const size = useSize(ref)
  const [playing, setPlaying] = React.useState(false)
  const [box, setBox] = React.useState<FilmBox | null>(null)
  const ending = React.useMemo(() => ({ ...FIRST_FILM_ENDING, text: FIRST_FILM_ENDING.text[locale] }), [locale])
  const stop = React.useCallback(() => setPlaying(false), [])
  const label = t(playing ? 'firstFilm.screen.stop' : 'firstFilm.screen.play')
  return (
    <div
      ref={ref}
      className={cn('relative aspect-[9/16] shrink-0 overflow-hidden rounded-nomi-lg shadow-nomi-lg', className)}
      style={{ backgroundColor: filmFrame.background }}
      data-first-film
    >
      <NomiImage src={firstFilmRuntimeUrl(FIRST_FILM_STILLS.ending)} alt="" eager className="absolute inset-0 h-full w-full object-cover" />
      {!size ? null : playing ? (
        <React.Suspense fallback={null}>
          <FirstFilmPlayer locale={locale} size={size} onDone={stop} />
        </React.Suspense>
      ) : (
        <>
          <FilmLine clip={ending} size={size} onDrawn={setBox} />
          {box ? (
            // 「改这行字」那颗按钮的大靶子：直接点句子也行。读屏和 Tab 只走那颗按钮，不念两遍。
            <div aria-hidden="true" onClick={onOpen} className={cn('absolute cursor-pointer rounded-nomi-sm', SELECTION_OUTLINE_CLASS)} style={box} data-first-film-line>
              {SELECTION_HANDLES.map(({ key, position }) => <span key={key} className={cn(SELECTION_HANDLE_CLASS, position)} />)}
            </div>
          ) : null}
        </>
      )}
      <WorkbenchIconButton
        iconTier="bar" label={label} aria-pressed={playing}
        icon={playing ? <IconVolume aria-hidden="true" /> : <IconVolumeOff aria-hidden="true" />}
        onClick={() => setPlaying((current) => !current)}
        className="absolute bottom-3 right-3 z-[5] size-9 rounded-full bg-nomi-overlay-chip text-nomi-media-ink hover:bg-nomi-overlay-chip-strong hover:text-nomi-media-ink"
        data-first-film-sound
      />
    </div>
  )
}
