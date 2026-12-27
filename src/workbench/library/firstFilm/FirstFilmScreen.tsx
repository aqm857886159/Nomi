import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  FIRST_FILM_CONVERSATION, FIRST_FILM_MEDIA, FIRST_FILM_OPENING_LINES, FIRST_FILM_STILLS, firstFilmRuntimeUrl,
} from '../../../../electron/shared/firstFilm'
import { WorkbenchButton } from '../../../design'
import { NomiImage } from '../../../design/media'
import { getAppLocale } from '../../../i18n'
import { cn } from '../../../utils/cn'
import { FirstFilmStage } from './FirstFilmStage'

const said = (text: string) => <p className="m-0 max-w-full rounded-nomi bg-nomi-ink-05 px-3.5 py-2.5 text-body leading-[22px]">{text}</p>
const got = (images: readonly { file: string; className: string }[], caption: string) => (
  <div className="flex items-end gap-2 self-stretch pb-3 [@container_(max-width:1160px)]:pb-0">
    {images.map(({ file, className }) => (
      <NomiImage key={file} src={firstFilmRuntimeUrl(file)} alt="" eager className={cn('h-28 rounded-nomi-sm object-cover', className)} />
    ))}
    <span className="text-caption leading-[18px] text-nomi-ink-60">{caption}</span>
  </div>
)

/** 他说过的五句话，和前两句各换来了什么。 */
function HowItWasMade({ locale }: { locale: 'zh-CN' | 'en' }): JSX.Element {
  const { t } = useTranslation()
  const [product, film] = FIRST_FILM_OPENING_LINES
  const later = FIRST_FILM_CONVERSATION.filter((turn) => turn.role === 'user')
  return (
    <section
      aria-label={t('firstFilm.screen.how')}
      className="flex min-w-0 flex-col items-end gap-2.5 [@container_(max-width:1160px)]:col-span-2 [@container_(max-width:1160px)]:grid [@container_(max-width:1160px)]:grid-cols-2 [@container_(max-width:1160px)]:items-start [@container_(max-width:1160px)]:gap-x-14 [@container_(max-width:1160px)]:gap-y-3"
      data-first-film-how
    >
      {said(product[locale])}
      {got([{ file: FIRST_FILM_MEDIA.product.file, className: 'w-[84px] border border-nomi-line' }], t('firstFilm.screen.gotProduct'))}
      {said(film[locale])}
      {got(FIRST_FILM_STILLS.shots.map((file) => ({ file, className: 'w-[63px]' })), t('firstFilm.screen.gotShots'))}
      {later.map(({ text }) => <React.Fragment key={text.en}>{said(text[locale])}</React.Fragment>)}
    </section>
  )
}

/**
 * 库里一个项目都没有时的整屏：说什么 | 片子 | 怎么来的。并排放不下时那五句挪到片子下面。
 * connected 还在查（null）时整屏照常出，只把最下面那两行小字的位置留着，查到了再决定说不说，别的不动。
 */
export function FirstFilmScreen({ connected, onOpen }: { connected: boolean | null; onOpen: () => void }): JSX.Element {
  const { t } = useTranslation()
  const locale = getAppLocale()
  return (
    <div className="flex flex-1 flex-col [container-type:inline-size]">
      <section
        className="mx-auto grid w-full max-w-[1480px] flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-[72px] pt-3 text-nomi-ink [@container_(max-width:1160px)]:flex-none [@container_(max-width:1160px)]:grid-cols-[minmax(0,1fr)_auto] [@container_(max-width:1160px)]:gap-x-14 [@container_(max-width:1160px)]:gap-y-7"
        data-library-first-run
      >
        <div className="min-w-0">
          <h1 className="m-0 whitespace-pre-line text-hero font-semibold leading-[56px] tracking-[-0.01em]">{t('firstFilm.screen.title')}</h1>
          <p className="m-0 mt-5 whitespace-pre-line text-lead leading-[30px] text-nomi-ink-80">{t('firstFilm.screen.lead')}</p>
          <WorkbenchButton variant="primary" onClick={onOpen} className="mt-9 h-[52px] rounded-pill px-7 text-lead font-semibold" data-first-film-open>
            {t('firstFilm.screen.open')}
          </WorkbenchButton>
          {connected ? null : (
            <p className={cn('m-0 mt-[18px] whitespace-pre-line text-body leading-[22px] text-nomi-ink-60', connected === null && 'invisible')} data-first-film-no-account>
              {t('firstFilm.screen.noAccount')}
            </p>
          )}
        </div>
        <FirstFilmStage locale={locale} onOpen={onOpen} className="h-[max(360px,calc(100vh-172px))] [@container_(max-width:1160px)]:h-[max(360px,calc(100vh-236px))]" />
        <HowItWasMade locale={locale} />
      </section>
    </div>
  )
}
