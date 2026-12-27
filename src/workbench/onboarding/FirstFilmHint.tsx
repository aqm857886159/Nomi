// 随包片子的下一步：只说一句，贴着画面上那行字。说什么由 firstFilmProgress 从片子此刻的样子算。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlayFilled } from '@tabler/icons-react'
import { FIRST_FILM_ENDING } from '../../../electron/shared/firstFilm'
import { acceptAttrForKinds } from '../../../electron/assets/mediaTypes'
import { isMacPlatform } from '../../design/platformShortcut'
import { requestPreviewTextEdit } from '../preview/previewExportRequest'
import { toggleTimelinePlayback } from '../timeline/useTimelinePlaybackClock'
import { useWorkbenchStore } from '../workbenchStore'
import { FilmHintAction, FilmHintBubble } from './FilmHintBubble'
import { swapPhotos } from './firstFilmPhotoSwap'
import { declineStep, useFilmHint, useFirstFilmProgress, type FilmHint } from './firstFilmProgress'

function watchFromStart(): void {
  const store = useWorkbenchStore.getState()
  store.setTimelineSelection([])
  store.setTimelinePlayhead(0)
  toggleTimelinePlayback()
}

/** 「画面也换成你的」。照片多半在手机里，怎么弄到电脑上点开才说。 */
function PhotosHint({ phone, onPhone, tell }: { phone: boolean; onPhone: () => void; tell: (message: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const trouble = useFirstFilmProgress((state) => state.trouble)
  const importing = useFirstFilmProgress((state) => state.importing)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const pick = (label: string) => <FilmHintAction main loading={importing} onClick={() => inputRef.current?.click()} data-film-photos>{label}</FilmHintAction>
  return <>
    <input
      ref={inputRef} type="file" multiple hidden accept={acceptAttrForKinds(['image'])}
      onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; swapPhotos(files, tell) }}
    />
    {trouble ? <>{t(trouble === 'videos-only' ? 'firstFilm.guide.videosOnly' : 'firstFilm.guide.unreadable')}{pick(t('firstFilm.guide.chooseAgain'))}</> : <>
      {t('firstFilm.guide.photos')}
      {pick(t('firstFilm.guide.choosePhotos'))}
      <FilmHintAction className="text-caption" aria-expanded={phone} onClick={onPhone}>{t('firstFilm.guide.onPhone')}</FilmHintAction>
      <FilmHintAction onClick={() => declineStep('photos')}>{t('firstFilm.guide.notNow')}</FilmHintAction>
    </>}
  </>
}

function PhonePhotos(): JSX.Element {
  const { t } = useTranslation()
  // 隔空投送只能送到苹果电脑。
  const lines = isMacPlatform(navigator.platform) ? [t('firstFilm.guide.iphone'), t('firstFilm.guide.otherPhones')] : [t('firstFilm.guide.anyPhone')]
  return (
    <div className="absolute left-1/2 top-[38%] z-[4] w-max max-w-[min(440px,calc(100%-24px))] -translate-x-1/2 rounded-panel bg-nomi-paper px-3.5 py-2.5 text-body-sm leading-[22px] text-nomi-ink shadow-nomi-lg ring-1 ring-nomi-line" data-film-phone>
      {lines.map((line) => <p key={line} className="m-0">{line}</p>)}
    </div>
  )
}

/** `room`：画面连同四周的那一块。`editing`：正在改哪条字。 */
export function FirstFilmHint({ room, editing, tell }: { room: React.RefObject<HTMLElement | null>; editing: string; tell: (message: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  const hint = useFilmHint()
  React.useEffect(() => {
    useFirstFilmProgress.setState({ editing: editing || null })
    return () => useFirstFilmProgress.setState({ editing: null })
  }, [editing])
  const [phoneFor, setPhoneFor] = React.useState<FilmHint | null>(null)
  const phone = hint !== null && phoneFor === hint
  const spotRef = React.useRef<HTMLSpanElement>(null)
  if (!hint || hint === 'export') return null
  // 正在打的那条、选中的那条、画面上随便哪条，都没有就指着结尾那句该在的地方。
  const anchor = () => ['editing', 'selected', 'shown'].map((state) => room.current?.querySelector(`[data-preview-text="${state}"]`)).find(Boolean) ?? spotRef.current
  const watch = <FilmHintAction className="-mx-1 font-semibold opacity-100" onClick={watchFromStart} data-film-watch><IconPlayerPlayFilled />{t('firstFilm.guide.watch')}</FilmHintAction>
  return <>
    <span ref={spotRef} aria-hidden className="pointer-events-none absolute left-1/2 top-[21%]" />
    {phone ? <PhonePhotos /> : null}
    <FilmHintBubble step={hint} anchor={anchor} within={room}>
      {hint === 'type' ? t('firstFilm.guide.type') : null}
      {hint === 'line' ? <>
        {t('firstFilm.guide.line')}
        <FilmHintAction main onClick={() => requestPreviewTextEdit(FIRST_FILM_ENDING.id)}>{t('firstFilm.screen.open')}</FilmHintAction>
        <FilmHintAction onClick={() => declineStep('line')}>{t('firstFilm.guide.notNow')}</FilmHintAction>
      </> : null}
      {hint === 'photos' ? <PhotosHint phone={phone} onPhone={() => setPhoneFor(phone ? null : hint)} tell={tell} /> : null}
      {hint === 'swapped' ? <SwappedHint watch={watch} /> : null}
      {hint === 'watch' ? watch : null}
    </FilmHintBubble>
  </>
}

/** 换完照片：护手霜那几句跟着去掉了就说一声、给撤销；本来就没有那几句，直接请他看一遍。 */
function SwappedHint({ watch }: { watch: JSX.Element }): JSX.Element {
  const { t } = useTranslation()
  const captionsGone = useFirstFilmProgress((state) => state.swapped?.captionsGone)
  if (!captionsGone) return watch
  return <>
    {t('firstFilm.guide.captionsGone')}
    <FilmHintAction main onClick={() => useWorkbenchStore.getState().undoTimeline()} data-film-undo>{t('firstFilm.guide.undo')}</FilmHintAction>
    <FilmHintAction className="text-caption" onClick={watchFromStart} data-film-watch>{t('firstFilm.guide.watch')}</FilmHintAction>
  </>
}

/** 看完一遍，这一条挪到右上角「导出」底下。 */
export function SaveFilmHint({ anchorRef }: { anchorRef: React.RefObject<HTMLElement | null> }): JSX.Element | null {
  const { t } = useTranslation()
  return useFilmHint() === 'export' ? <FilmHintBubble step="export" side="bottom" anchor={() => anchorRef.current}>{t('firstFilm.guide.save')}</FilmHintBubble> : null
}
